"""API 网关：统一入口 + 鉴权 + 限流 + 反向代理 + 静态托管。

前端仍用原来的 /api/macro/* 路径，无需改动；
网关把请求转发到 data-service / compute-service。
"""
from __future__ import annotations

import json
import sys
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Any

SERVER_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = SERVER_DIR.parent
for p in (str(SERVER_DIR), str(ROOT_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import httpx  # noqa: E402
from fastapi import FastAPI, Request  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402

from shared.config import settings  # noqa: E402

app = FastAPI(title="Research Gateway", version="1.0.0")

if settings.environment == "production":
    unsafe = ("change-this", "dev-only")
    if any(x in settings.secret_key for x in unsafe) or any(x in settings.api_key for x in unsafe):
        raise RuntimeError("生产环境必须替换 .env 中的 SECRET_KEY 与 API_KEY")

# ---- 鉴权：API Key（生产改用 JWT / OAuth2 也可在此替换） -------------------
# 研究台的所有接口对登录用户只读，前端不带 API Key，
# 因此 GET 类接口公开；写操作（回测提交、缓存清除）才要求鉴权。
PUBLIC_PATHS = {"/", "/health", "/index.html", "/macro_ui.html", "/backtest", "/portfolio", "/china", "/factor"}


def _authorized(request: Request) -> bool:
    if settings.environment != "production":
        return True
    path = request.url.path
    if path in PUBLIC_PATHS or path.startswith("/static/"):
        return True
    # 静态资源在根路径（/macro.css、/app.js 等），必须公开，否则页面没样式
    if path.endswith((".css", ".js", ".ico", ".png", ".svg", ".woff", ".woff2")):
        return True
    # 读取类接口公开（宏观、指数、任务查询、元数据）
    if request.method == "GET" and (
        path.startswith("/api/macro/") or path.startswith("/api/index/") or path.startswith("/api/gold/")
        or path.startswith("/api/data/") or path.startswith("/api/compute/tasks")
        or path in ("/api/meta", "/api/health")
    ):
        return True
    # 回测只是提交计算并轮询结果，不修改任何服务器状态，属只读计算，公开。
    # 真正会改变状态的写操作（刷新数据、清缓存）才要求 API Key。
    if path == "/api/backtest":
        return True
    # 写操作要 API Key
    key = request.headers.get("X-API-Key") or request.query_params.get("api_key")
    return bool(key and key == settings.api_key)


@app.middleware("http")
async def auth_and_rate_limit(request: Request, call_next):
    if not _authorized(request):
        return JSONResponse({"ok": False, "error": "未授权：缺少或错误的 API Key"}, status_code=401)

    # 令牌桶简化版：按客户端 IP 记录最近 N 秒请求数
    now = time.time()
    window = 60
    ip = request.client.host if request.client else "unknown"
    bucket = _buckets[ip]
    while bucket and bucket[0] < now - window:
        bucket.popleft()
    if len(bucket) >= settings.rate_limit_per_minute:
        return JSONResponse({"ok": False, "error": "请求过快，请稍后再试"}, status_code=429)
    bucket.append(now)

    response = await call_next(request)
    response.headers["X-Service"] = "gateway"
    return response


_buckets: dict[str, deque[float]] = defaultdict(deque)


# ---- 路由表：旧路径 -> 后端服务 ---------------------------------------------
ROUTES: dict[str, tuple[str, str]] = {
    # data-service
    "macro:catalog": ("GET", "data"),
    "macro:refresh": ("POST", "data"),
    "macro:overview": ("GET", "data"),
    "macro:cycle": ("GET", "data"),
    "macro:dashboard": ("GET", "data"),
    "macro:signals": ("GET", "data"),
    "macro:compare": ("GET", "data"),
    "macro:series": ("GET", "data"),
    "macro:china": ("GET", "data"),
    "gold:factors": ("GET", "data"),
    "index:catalog": ("GET", "data"),
    "index:compare": ("GET", "data"),
    # compute-service
    "macro:regimes": ("GET", "compute"),
    "macro:asset-quadrant": ("GET", "compute"),
}


def _target(service: str) -> str:
    return settings.data_service_url if service == "data" else settings.compute_service_url


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "gateway", "data_url": settings.data_service_url,
            "compute_url": settings.compute_service_url,
            "python": sys.version.split()[0],
            "numpy": __import__("numpy").__version__,
            "pandas": __import__("pandas").__version__}


@app.get("/api/health")
async def api_health() -> dict[str, Any]:
    """前端 env 标签用的健康检查，与 /health 同结构。"""
    return await health()


@app.get("/api/meta")
async def api_meta() -> dict[str, Any]:
    """前端数据源/预设下拉的元数据，直接读内核定义。"""
    import permanent_portfolio as pp
    sources = {k: {"label": v.get("label", k), "org": v.get("org", ""),
                   "detail": v.get("detail", ""), "tier": v.get("tier", "一手")}
               for k, v in pp.SOURCE_META.items()}
    return {"sources": sources,
            "presets": {k: {"symbols": v, "n_legs": len(v)} for k, v in pp.PRESETS.items()}}


@app.api_route("/api/{path:path}", methods=["GET", "POST"])
async def proxy_all(path: str, request: Request):
    """同时兼容旧路径 /api/macro/overview 与新路径 /api/data/overview。"""
    # 旧路径：/api/macro/overview -> key = macro:overview
    key = path.replace("/", ":")
    if key == "backtest":
        submitted = await _forward("POST", "compute", "/backtest", request)
        try:
            payload = json.loads(submitted.body)
        except Exception:
            return submitted
        task_id = payload.get("task_id")
        if not task_id:
            return submitted
        # 旧前端期待同步返回结果，这里代为轮询（最长 300 秒）
        import asyncio
        for _ in range(150):
            status = await _forward("GET", "compute", f"/tasks/{task_id}", request)
            info = json.loads(status.body)
            if info.get("status") == "SUCCESS":
                return JSONResponse(info.get("result") or {"ok": False, "error": "结果为空"}, 200)
            if info.get("status") == "FAILURE":
                return JSONResponse({"ok": False, "error": info.get("error", "回测失败")}, 400)
            await asyncio.sleep(2)
        return JSONResponse({"ok": False, "error": "回测超时，请用 task_id 查询结果",
                             "task_id": task_id}, 504)
    entry = ROUTES.get(key)
    if entry:
        _, service = entry
        # 后端服务的路径就是 /macro/overview、/index/compare 这种
        return await _forward(request.method, service, "/" + path, request)

    # 新路径：/api/data/overview 或 /api/compute/tasks/xxx
    parts = path.split("/", 1)
    if len(parts) != 2:
        return JSONResponse({"ok": False, "error": "路径格式应为 /api/{service}/{endpoint}"}, status_code=400)
    service, endpoint = parts
    if service not in ("data", "compute"):
        return JSONResponse({"ok": False, "error": f"未知服务：{service}"}, status_code=404)
    # 后端服务的宏观接口实际挂在 /macro/*、指数在 /index/*。
    # 新路径给的是裸名（/api/data/overview），按 ROUTES 表查到对应的后端路径；
    # 查不到时再按服务归类补前缀，避免凭猜。
    bare = endpoint.split("/", 1)[0]
    if service == "data":
        if bare.startswith("index"):
            pass  # /index/catalog、/index/compare 原样转发
        elif ("macro:" + bare) in ROUTES or bare in (
                "overview", "cycle", "signals", "dashboard", "compare", "series", "catalog"):
            endpoint = "macro/" + endpoint
    elif service == "compute" and ("macro:" + bare) in ROUTES:
        endpoint = "macro/" + endpoint
    return await _forward(request.method, service, f"/{endpoint}", request)


async def _forward(method: str, service: str, endpoint: str, request: Request):
    url = f"{_target(service)}{endpoint}"
    try:
        async with httpx.AsyncClient(timeout=300) as client:
            if method == "POST":
                body = await request.body() if request is not None else b"{}"
                resp = await client.post(url, content=body, headers={"content-type": "application/json"})
            else:
                params = dict(request.query_params) if request is not None else None
                resp = await client.get(url, params=params)
        return JSONResponse(resp.json(), status_code=resp.status_code)
    except Exception as exc:
        return JSONResponse({"ok": False, "error": f"后端服务不可达：{type(exc).__name__}: {exc}"},
                            status_code=502)


# ---- 静态前端：React 构建产物优先，旧页面兜底 --------------------------------
WEB_DIST = ROOT_DIR / "web" / "dist"


NO_STORE = {"Cache-Control": "no-store, no-cache, must-revalidate"}


@app.get("/")
async def root():
    react_index = WEB_DIST / "index.html"
    p = react_index if react_index.exists() else ROOT_DIR / "macro_ui.html"
    return FileResponse(p, headers=NO_STORE) if p.exists() else JSONResponse({"ok": False, "error": "前端文件缺失"}, 404)


@app.get("/assets/{path:path}")
async def web_asset(path: str):
    """React（Vite）构建产物：js/css 等哈希文件。"""
    base = (WEB_DIST / "assets").resolve()
    p = (base / path).resolve()
    if not str(p).startswith(str(base)) or not p.is_file():
        return JSONResponse({"ok": False, "error": "Not found"}, 404)
    return FileResponse(p)


@app.get("/backtest")
async def backtest_page():
    react_index = WEB_DIST / "index.html"
    p = react_index if react_index.exists() else ROOT_DIR / "backtest_ui.html"
    return FileResponse(p, headers=NO_STORE) if p.exists() else JSONResponse({"ok": False, "error": "前端文件缺失"}, 404)


@app.get("/portfolio")
async def portfolio_page():
    react_index = WEB_DIST / "index.html"
    p = react_index if react_index.exists() else ROOT_DIR / "index.html"
    return FileResponse(p, headers=NO_STORE) if p.exists() else JSONResponse({"ok": False, "error": "前端文件缺失"}, 404)


@app.get("/china")
async def china_page():
    react_index = WEB_DIST / "index.html"
    p = react_index if react_index.exists() else ROOT_DIR / "index.html"
    return FileResponse(p, headers=NO_STORE) if p.exists() else JSONResponse({"ok": False, "error": "前端文件缺失"}, 404)


@app.get("/factor")
async def factor_page():
    react_index = WEB_DIST / "index.html"
    p = react_index if react_index.exists() else ROOT_DIR / "index.html"
    return FileResponse(p, headers=NO_STORE) if p.exists() else JSONResponse({"ok": False, "error": "前端文件缺失"}, 404)


@app.get("/{filename}")
async def static_file(filename: str):
    """css/js 等静态文件，白名单防目录穿越。"""
    allowed = {"macro.css", "macro.js", "styles.css", "app.js", "learn.js", "backtest-data.js"}
    if filename not in allowed:
        return JSONResponse({"ok": False, "error": "Not found"}, 404)
    p = ROOT_DIR / filename
    return FileResponse(p) if p.exists() else JSONResponse({"ok": False, "error": "文件缺失"}, 404)
