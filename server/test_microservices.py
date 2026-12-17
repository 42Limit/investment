# -*- coding: utf-8 -*-
"""server/ 微服务的本地单元测试（不依赖 Docker / Redis / PostgreSQL）。

运行： python test_microservices.py
也可用 pytest： pytest -q test_microservices.py

设计原则：
- 环境变量在 import 各 app 之前设置好，使服务走 SQLite + 内存缓存的本地降级路径；
- 回测用 offline=True 走现有 .pp_cache，不联网；
- 测试之间不互相污染：每个测试自己建 client，gateway 限流桶单独清空。
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
ROOT_DIR = SERVER_DIR.parent
for p in (str(SERVER_DIR), str(ROOT_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

# 必须在 import 服务之前设置：走本地降级路径
os.environ.update({
    "ENVIRONMENT": "development",
    "DATABASE_URL": "sqlite:///./test_microservices.db",
    "DATA_DB_URL": "",
    "COMPUTE_DB_URL": "",
    "REDIS_URL": "redis://127.0.0.1:6399/0",
    "CELERY_BROKER_URL": "memory://",
    "CELERY_RESULT_BACKEND": "cache+memory://",
    "KERNEL_DATA_DIR": str(ROOT_DIR),
    "DATA_SERVICE_URL": "http://127.0.0.1:8001",
    "COMPUTE_SERVICE_URL": "http://127.0.0.1:8002",
})

from fastapi.testclient import TestClient  # noqa: E402

from shared.cache import cache  # noqa: E402
from shared.config import kernel_base, settings  # noqa: E402
from shared.db import TaskRecord, get_session, init_db  # noqa: E402

import data_service.app as data_app  # noqa: E402
import compute_service.app as compute_app  # noqa: E402
import gateway.app as gateway_app  # noqa: E402


# --------------------------------------------------------------------------- #
# 1. 共享层
# --------------------------------------------------------------------------- #
def test_settings_local_fallback():
    assert settings.environment == "development"
    assert settings.database_url.startswith("sqlite")
    assert settings.celery_broker_url.startswith("memory")


def test_cache_memory_fallback_and_ttl():
    assert cache.backend == "memory", "本地无 Redis 时应降级到内存缓存"
    cache.set("test:key", {"a": 1}, ttl=60)
    assert cache.get("test:key") == {"a": 1}
    cache.set("test:short", "v", ttl=1)
    import time
    time.sleep(1.1)
    assert cache.get("test:short") is None
    cache.delete("test:key")
    assert cache.get("test:key") is None


def test_db_crud():
    init_db()
    s = get_session()
    try:
        tid = "test-task-001"
        s.query(TaskRecord).filter(TaskRecord.id == tid).delete()
        s.commit()
        s.add(TaskRecord(id=tid, kind="backtest", status="PENDING", params_json="{}"))
        s.commit()
        rec = s.query(TaskRecord).filter(TaskRecord.id == tid).first()
        assert rec and rec.status == "PENDING"
        rec.status = "SUCCESS"
        rec.result_json = '{"ok": true}'
        s.commit()
        rec = s.query(TaskRecord).filter(TaskRecord.id == tid).first()
        assert rec.status == "SUCCESS" and '"ok"' in rec.result_json
        s.delete(rec)
        s.commit()
        assert s.query(TaskRecord).filter(TaskRecord.id == tid).first() is None
    finally:
        s.close()


def test_kernel_base_redirect():
    assert kernel_base() == ROOT_DIR
    from shared.kernel import load_macro, load_portfolio
    import macro_data, webui_server
    load_macro()
    load_portfolio()
    assert macro_data.BASE == ROOT_DIR
    # webui_server.BASE 决定 build_call 里 cache_dir 的绝对路径，容器里必须指向挂载目录
    assert webui_server.BASE == ROOT_DIR


# --------------------------------------------------------------------------- #
# 2. data-service
# --------------------------------------------------------------------------- #
def test_data_service_health():
    r = TestClient(data_app.app).get("/health")
    assert r.status_code == 200
    assert r.json()["service"] == "data"


def test_data_service_macro_endpoints():
    c = TestClient(data_app.app)
    for path in ("/macro/catalog", "/macro/overview", "/macro/cycle",
                 "/macro/signals", "/macro/regimes", "/macro/compare"):
        r = c.get(path)
        assert r.status_code == 200, (path, r.status_code)
        body = r.json()
        assert body.get("ok") is not False, (path, body.get("error"))


def test_data_service_index_endpoints():
    c = TestClient(data_app.app)
    assert c.get("/index/catalog").status_code == 200
    r = c.get("/index/compare", params={"ids": ".IXIC,sh000001", "years": 1})
    assert r.status_code == 200
    assert len(r.json()["rows"]) == 2


def test_data_service_bad_series_returns_400():
    r = TestClient(data_app.app).get("/macro/series", params={"id": "NOT_EXIST_SERIES"})
    assert r.status_code == 400


def test_data_service_cache_clear():
    cache.set("macro:unit-test", 1, ttl=60)
    r = TestClient(data_app.app).post("/cache/clear", params={"prefix": "macro:unit-test"})
    assert r.status_code == 200
    assert cache.get("macro:unit-test") is None


def test_data_macro_refresh_forces_fetch_and_reports_failures():
    """刷新接口应强制重拉全部指标，单个失败不阻断，且清掉派生缓存。"""
    import pandas as pd
    import macro_data as md

    called: list[tuple[str, bool]] = []

    def fake_fetch(sid, *, refresh=False):
        called.append((sid, refresh))
        if sid == "BADID":
            raise RuntimeError("stub failure")
        idx = pd.date_range("2026-01-01", periods=3, freq="D")
        return pd.Series([1.0, 2.0, 3.0], index=idx, name=sid)

    original_fetch = md.fetch
    original_indicators = md.INDICATORS
    md.fetch = fake_fetch
    md.INDICATORS = {"GOOD": {}, "BADID": {}}
    cache.set("macro:overview", {"stale": True}, ttl=60)
    try:
        r = TestClient(data_app.app).post("/macro/refresh")
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["refreshed"] == 1
        assert body["failed"][0]["id"] == "BADID"
        assert all(refresh is True for _, refresh in called)
        assert cache.get("macro:overview") is None, "刷新后派生缓存应清除"
    finally:
        md.fetch = original_fetch
        md.INDICATORS = original_indicators


# --------------------------------------------------------------------------- #
# 3. compute-service
# --------------------------------------------------------------------------- #
def test_compute_service_health():
    r = TestClient(compute_app.app).get("/health")
    assert r.status_code == 200 and r.json()["service"] == "compute"


def test_compute_service_research_endpoints():
    c = TestClient(compute_app.app)
    for path in ("/macro/regimes", "/macro/asset-quadrant"):
        r = c.get(path)
        assert r.status_code == 200 and r.json().get("ok") is True, path


def test_compute_backtest_task_lifecycle():
    """提交 → SUCCESS → 结果可取 → 任务列表可见。"""
    c = TestClient(compute_app.app)
    payload = {
        "source": "sina", "preset": "cn_etf",
        "start": "2026-10-31", "end": "2026-11-20",
        "capital": "1000000", "rebalance": "none", "offline": True,
    }
    sub = c.post("/backtest", json=payload)
    assert sub.status_code == 200, sub.text
    task_id = sub.json()["task_id"]
    assert task_id

    got = c.get(f"/tasks/{task_id}")
    assert got.status_code == 200
    detail = got.json()
    assert detail["status"] == "SUCCESS", detail.get("error")
    assert detail["result"]["ok"] is True
    assert "summary" in detail["result"]

    listed = c.get("/tasks", params={"limit": 5}).json()
    assert any(x["id"] == task_id for x in listed["items"])


def test_compute_backtest_bad_params_returns_400():
    r = TestClient(compute_app.app).post("/backtest", json={"source": "unknown_source"})
    assert r.status_code == 400


def test_compute_task_not_found():
    assert TestClient(compute_app.app).get("/tasks/no-such-task").status_code == 404


# --------------------------------------------------------------------------- #
# 4. gateway
# --------------------------------------------------------------------------- #
def _clear_buckets():
    gateway_app._buckets.clear()


def test_gateway_health_and_static_pages():
    c = TestClient(gateway_app.app)
    assert c.get("/health").json()["service"] == "gateway"
    for path in ("/", "/backtest", "/portfolio"):
        r = c.get(path)
        assert r.status_code == 200, path
        assert len(r.content) > 1000, path


def test_gateway_static_whitelist():
    _clear_buckets()
    c = TestClient(gateway_app.app)
    assert c.get("/macro.js").status_code == 200
    assert c.get("/../../etc/passwd").status_code == 404


def test_gateway_proxies_legacy_paths():
    """旧 /api/macro/* 路径要转发到正确后端。不依赖真实后端服务。"""
    _clear_buckets()
    calls: list[tuple[str, str, str]] = []

    async def fake_forward(method, service, endpoint, request):
        calls.append((method, service, endpoint))
        from fastapi.responses import JSONResponse
        return JSONResponse({"ok": True})

    orig = gateway_app._forward
    gateway_app._forward = fake_forward
    try:
        c = TestClient(gateway_app.app)
        assert c.get("/api/macro/overview").status_code == 200
        assert calls[-1] == ("GET", "data", "/macro/overview")
        assert c.get("/api/macro/regimes").status_code == 200
        assert calls[-1] == ("GET", "compute", "/macro/regimes")
        assert c.get("/api/index/compare", params={"ids": ".IXIC"}).status_code == 200
        assert calls[-1] == ("GET", "data", "/index/compare")
    finally:
        gateway_app._forward = orig


def test_gateway_proxies_new_paths():
    _clear_buckets()
    calls: list[tuple[str, str, str]] = []

    async def fake_forward(method, service, endpoint, request):
        calls.append((method, service, endpoint))
        from fastapi.responses import JSONResponse
        return JSONResponse({"ok": True})

    orig = gateway_app._forward
    gateway_app._forward = fake_forward
    try:
        c = TestClient(gateway_app.app)
        assert c.get("/api/data/overview").status_code == 200
        # 网关会给裸 endpoint 补上后端实际前缀
        assert calls[-1] == ("GET", "data", "/macro/overview")
        assert c.get("/api/compute/tasks/abc").status_code == 200
        assert calls[-1] == ("GET", "compute", "/tasks/abc")
        assert c.get("/api/unknown/x").status_code == 404
    finally:
        gateway_app._forward = orig


def test_gateway_auth_required_in_production():
    _clear_buckets()
    old_env, old_key = settings.environment, settings.api_key
    settings.environment = "production"
    settings.api_key = "unit-test-key"
    try:
        c = TestClient(gateway_app.app)
        # 读取接口公开（前端 GET 不带 key）
        assert c.get("/api/macro/overview").status_code != 401
        # 回测是只读计算（提交后轮询结果，不改服务器状态），生产模式公开
        assert c.post("/api/backtest", json={}).status_code != 401
        # 真正会改状态的写操作才要求 key
        assert c.post("/api/macro/refresh", json={}).status_code == 401
        assert c.post("/api/cache/clear", json={}).status_code == 401
        assert c.post("/api/macro/refresh", json={}, headers={"X-API-Key": "unit-test-key"}).status_code != 401
        assert c.get("/").status_code == 200, "静态页应无需鉴权"
        # 样式与脚本必须公开，否则浏览器拿到 HTML 却渲染成纯文字
        for asset in ("/macro.css", "/macro.js", "/app.js", "/styles.css"):
            resp = c.get(asset)
            assert resp.status_code != 401, f"{asset} 不该要求鉴权"
            assert resp.status_code == 200, f"{asset} 应能取到"
    finally:
        settings.environment, settings.api_key = old_env, old_key


def test_gateway_rate_limit():
    _clear_buckets()
    old = settings.rate_limit_per_minute
    settings.rate_limit_per_minute = 2
    try:
        c = TestClient(gateway_app.app)
        assert c.get("/health").status_code == 200
        assert c.get("/health").status_code == 200
        assert c.get("/health").status_code == 429
    finally:
        settings.rate_limit_per_minute = old
        _clear_buckets()


def test_gateway_backtest_sync_wrapper():
    """旧前端 POST /api/backtest 期待同步结果，网关要代为轮询。"""
    _clear_buckets()
    import json as _json

    async def fake_forward(method, service, endpoint, request):
        from fastapi.responses import JSONResponse
        if method == "POST":
            return JSONResponse({"ok": True, "task_id": "wrap-task", "status": "PENDING"})
        return JSONResponse({
            "ok": True, "task_id": "wrap-task", "status": "SUCCESS",
            "result": {"ok": True, "summary": "总收益率 +1.00%"},
        })

    orig = gateway_app._forward
    gateway_app._forward = fake_forward
    try:
        c = TestClient(gateway_app.app)
        r = c.post("/api/backtest", json={"source": "classic"})
        assert r.status_code == 200
        assert r.json()["ok"] is True
        assert "+1.00%" in r.json()["summary"]
    finally:
        gateway_app._forward = orig


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    failed = []
    for fn in fns:
        try:
            fn()
            print(f"PASS  {fn.__name__}")
        except Exception as exc:
            failed.append((fn.__name__, exc))
            print(f"FAIL  {fn.__name__}: {type(exc).__name__}: {exc}")
    print(f"\n{len(fns) - len(failed)}/{len(fns)} 项通过")
    # 清理本地测试数据库
    try:
        from shared.db import get_engine
        get_engine().dispose()
    except Exception:
        pass
    for db in SERVER_DIR.glob("test_microservices.db*"):
        try:
            db.unlink()
        except OSError:
            pass
    if failed:
        sys.exit(1)
