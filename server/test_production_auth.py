# -*- coding: utf-8 -*-
"""生产模式鉴权测试：确保每个页面和读取接口在真实生产配置下可达。

为什么需要这套测试：
  现有 E2E harness 写死 ENVIRONMENT=development，而 _authorized() 第一行
  就对非 production 直接 return True。鉴权逻辑在测试里从未执行过——
  于是新增页面/接口忘了加白名单时测试全绿，线上却 401。
  本测试用 production 模式 + 测试密钥起真实网关，逐条断言。

路径不是手写清单，而是从源码自动发现：
  - 页面路径：gateway/app.py 里的 @app.get("/...")
  - API 路径：ROUTES 字典的 key "macro:overview" -> /api/macro/overview
这样以后新增路由会自动进入测试范围，不会重蹈覆辙。

运行： python test_production_auth.py
"""
from __future__ import annotations

import os
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
ROOT_DIR = SERVER_DIR.parent
for p in (str(SERVER_DIR), str(ROOT_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

TEST_SECRET = "test-secret-for-auth-suite-12345"
TEST_KEY = "test-api-key-for-auth-suite"
PORT = 8299

os.environ.update({
    "ENVIRONMENT": "production",
    "SECRET_KEY": TEST_SECRET,
    "API_KEY": TEST_KEY,
    "DATABASE_URL": "sqlite:///:memory:",
    "DATA_DB_URL": "",
    "COMPUTE_DB_URL": "",
    "REDIS_URL": "redis://127.0.0.1:6399/0",
    "CELERY_BROKER_URL": "memory://",
    "CELERY_RESULT_BACKEND": "cache+memory://",
    "KERNEL_DATA_DIR": str(ROOT_DIR),
    "DATA_SERVICE_URL": f"http://127.0.0.1:{PORT}",
    "COMPUTE_SERVICE_URL": f"http://127.0.0.1:{PORT}",
})


def discover_page_paths() -> list[str]:
    """从 gateway/app.py 源码发现所有 GET 页面路由。"""
    src = (SERVER_DIR / "gateway" / "app.py").read_text(encoding="utf-8")
    paths = re.findall(r'@app\.get\("(/[^"]*)"\)', src)
    return [p for p in paths if "{" not in p and p not in ("/health",)]


def discover_api_paths() -> list[str]:
    """从 ROUTES 发现所有对外 API 路径；只测 GET 白名单里的那些。"""
    src = (SERVER_DIR / "gateway" / "app.py").read_text(encoding="utf-8")
    m = re.search(r'ROUTES[^=]*=\s*\{(.*?)\n\}', src, re.S)
    if not m:
        raise RuntimeError("无法从 gateway/app.py 解析 ROUTES")
    keys = re.findall(r'"([a-z0-9_]+:[a-z0-9_-]+)"\s*:', m.group(1))
    return ["/api/" + k.replace(":", "/") for k in keys]


from fastapi.testclient import TestClient  # noqa: E402

_client = None


def http_status(path: str, method: str = "GET", headers: dict | None = None):
    """用 TestClient 在同一进程内发真实 HTTP 层请求，避开 uvicorn 导入时机与 .env 干扰。"""
    r = _client.request(method, path, headers=headers or {})
    return r.status_code, r.text


_results: list[tuple[str, bool, str]] = []


def check(label: str, cond: bool, detail: str = "") -> None:
    _results.append((label, cond, detail))
    if not cond:
        print(f"  FAIL {label}: {detail}")


def main() -> int:
    global _client
    from gateway.app import app as gateway_app
    from shared.config import settings
    if settings.environment != "production":
        print("测试必须以 production 模式运行，当前：" + settings.environment)
        return 1
    _client = TestClient(gateway_app)

    try:
        pages = discover_page_paths()
        apis = discover_api_paths()
        print(f"自动发现：页面 {len(pages)} 个，API {len(apis)} 个")

        print("\n[1] 生产模式下所有页面必须公开可达（401 就是漏配白名单）")
        for p in pages:
            code, body = http_status(p)
            check(f"页面 {p}", code == 200, f"HTTP {code} {body[:100]}")

        print("\n[2] 生产模式下所有 GET API 必须通过鉴权（不能 401）")
        # 本测试只关心鉴权层：后端未启动时会 502，那也是"鉴权已放行"的证据。
        # 数据可用性由 test_api_playwright.py 在 development 环境验证。
        for p in apis:
            code, body = http_status(p)
            check(f"API {p} 未被鉴权拦截", code != 401, f"HTTP {code} {body[:100]}")

        print("\n[2b] 回测是只读计算，生产模式必须公开（不能 401）")
        # /api/backtest 走网关特殊分支，不在 ROUTES 里，必须单独测。
        # 它只是提交计算并轮询结果，不修改服务器状态，因此不该要求 API Key。
        code, body = http_status("/api/backtest", method="POST",
                                 headers={"Content-Type": "application/json"},
                                 )
        check("POST /api/backtest 未被鉴权拦截", code != 401, f"HTTP {code} {body[:120]}")

        print("\n[3] 真写操作无密钥必须 401，带密钥才放行")
        code, body = http_status("/api/macro/refresh", method="POST")
        check("POST 无密钥拒绝", code == 401, f"HTTP {code}")
        code, body = http_status(
            "/api/macro/refresh", method="POST",
            headers={"Content-Type": "application/json", "X-API-Key": TEST_KEY},
        )
        # 后端未启动会 502，但只要不是 401 就说明密钥被接受
        check("POST 带密钥通过鉴权", code != 401, f"HTTP {code} {body[:120]}")
        code, body = http_status("/api/cache/clear", method="POST")
        check("POST /api/cache/clear 无密钥拒绝", code == 401, f"HTTP {code}")

        print("\n[4] 未知路径不应被当成需要密钥的写操作")
        # 现有设计：不在公开前缀内的 GET 会要求 key，所以 401 是预期行为；
        # 这里只验证"带密钥后不再 401"——即未知路径不是鉴权死胡同。
        code, _ = http_status("/api/nonexistent-xyz",
                              headers={"X-API-Key": TEST_KEY})
        check("未知路径带密钥不被 401", code != 401, f"HTTP {code}")

        failed = [r for r in _results if not r[1]]
        print("\n" + "=" * 60)
        print(f"通过 {len(_results) - len(failed)} / {len(_results)} 项")
        if failed:
            print("失败：" + "、".join(r[0] for r in failed))
            print("\n修复提示：页面路径加进 gateway/app.py 的 PUBLIC_PATHS；"
                  "GET 接口加进 _authorized() 的放行前缀或 ROUTES。")
            return 1
        print("生产模式鉴权测试全部通过")
        return 0
    finally:
        _client = None


if __name__ == "__main__":
    sys.exit(main())
