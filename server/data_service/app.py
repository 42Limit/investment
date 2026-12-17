"""data-service：行情与宏观数据服务。

职责：取数、缓存、数据新鲜度；不跑回测。
现有 macro_data.py / index_data.py 作为内核原样复用。
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

# 支持从任意工作目录启动：把 server/ 与项目根都加入 sys.path
SERVER_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = SERVER_DIR.parent
for p in (str(SERVER_DIR), str(ROOT_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from fastapi import FastAPI, HTTPException, Query  # noqa: E402

from shared.cache import cache  # noqa: E402
from shared.config import settings, kernel_base  # noqa: E402
from shared.db import PricePoint, get_session, init_db  # noqa: E402
from shared.kernel import load_index, load_macro  # noqa: E402

# 本地开发各服务独立 DB 文件
if settings.data_db_url:
    settings.database_url = settings.data_db_url

app = FastAPI(title="Data Service", version="1.0.0")
load_macro()  # 触发内核基址重定向
load_index()


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    # 启动先清一次派生缓存，避免新代码读到旧结构/旧快照的 Redis 缓存
    clear_macro_cache()
    # 后台自动刷新宏观数据：部署包带的是旧快照，启动即从 FRED 拉最新。
    # 非阻塞，不拖慢服务启动；失败不影响服务可用。
    import threading
    threading.Thread(target=_background_refresh, daemon=True, name="macro-refresh").start()


def _background_refresh() -> None:
    """启动时后台刷新。uvicorn 多 worker 时用文件锁保证只有一个进程执行。"""
    import os
    import tempfile
    import time

    lock_file = None
    try:
        import fcntl
        lock_path = os.path.join(tempfile.gettempdir(), "macro_refresh.lock")
        lock_file = open(lock_path, "w")
        fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except ImportError:
        lock_file = None  # 非 Linux（如本地 Windows 测试）不做锁
    except OSError:
        if lock_file:
            lock_file.close()
        return  # 另一个 worker 已在刷新

    try:
        # 稍等片刻，等服务完全就绪再拉
        time.sleep(3)
        result = refresh_macro()
        print(f"[macro-refresh] 完成：{result['refreshed']} 成功，{len(result['failed'])} 失败",
              flush=True)
    except Exception as exc:
        print(f"[macro-refresh] 失败：{type(exc).__name__}: {exc}", flush=True)
    finally:
        if lock_file:
            try:
                import fcntl
                fcntl.flock(lock_file, fcntl.LOCK_UN)
            except Exception:
                pass
            lock_file.close()


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True, "service": "data",
        "cache": cache.backend, "data_dir": str(kernel_base()),
    }


@app.get("/macro/catalog")
def macro_catalog() -> dict[str, Any]:
    key = "macro:catalog"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().catalog()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/overview")
def macro_overview(force: bool = False) -> dict[str, Any]:
    key = "macro:overview"
    if not force:
        hit = cache.get(key)
        if hit:
            return hit
    data = load_macro().overview()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/cycle")
def macro_cycle(force: bool = False) -> dict[str, Any]:
    key = "macro:cycle"
    if not force:
        hit = cache.get(key)
        if hit:
            return hit
    data = load_macro().cycle_snapshot()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/dashboard")
def macro_dashboard(years: int = Query(15, ge=1, le=50),
                    start: str | None = Query(None), end: str | None = Query(None)) -> dict[str, Any]:
    key = f"macro:dashboard:{years}:{start or ''}:{end or ''}"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().dashboard_series(years, start=start, end=end)
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/signals")
def macro_signals(force: bool = False) -> dict[str, Any]:
    key = "macro:signals"
    if not force:
        hit = cache.get(key)
        if hit:
            return hit
    data = load_macro().signals()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/regimes")
def macro_regimes() -> dict[str, Any]:
    key = "macro:regimes"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().regime_returns()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/asset-quadrant")
def macro_asset_quadrant() -> dict[str, Any]:
    key = "macro:asset-quadrant"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().asset_by_quadrant()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/compare")
def macro_compare() -> dict[str, Any]:
    key = "macro:compare"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().macro_asset_compare()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/gold/factors")
def gold_factors() -> dict[str, Any]:
    """黄金驱动因子：上海金 × 宏观因子的实证关系。"""
    key = "gold:factors"
    hit = cache.get(key)
    if hit:
        return hit
    import gold_data as gd
    data = gd.gold_factor_payload()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/china")
def macro_china(force: bool = False) -> dict[str, Any]:
    """中国宏观序列：国债收益率 / 汇率 / PMI。走独立缓存，取数失败按条降级。"""
    key = "macro:china"
    if not force:
        hit = cache.get(key)
        if hit:
            return hit
    import china_data as cd
    data = cd.china_payload(refresh=force)
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/series")
def macro_series(id: str = Query(..., min_length=1), start: str | None = None,
                 end: str | None = None) -> dict[str, Any]:
    try:
        return load_macro().series_payload(id, start=start, end=end)
    except Exception as exc:
        raise HTTPException(400, f"{type(exc).__name__}: {exc}")


@app.get("/index/catalog")
def index_catalog() -> dict[str, Any]:
    key = "index:catalog"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_index().catalog()
    cache.set(key, data, settings.cache_ttl_market)
    return data


@app.get("/index/compare")
def index_compare(ids: str = Query(..., min_length=1), years: float = Query(1.0, gt=0, le=60)) -> dict[str, Any]:
    parsed = [x.strip() for x in ids.split(",") if x.strip()]
    key = f"index:compare:{','.join(parsed)}:{years}"
    hit = cache.get(key)
    if hit:
        return hit
    try:
        data = load_index().compare(parsed, years=years)
    except Exception as exc:
        raise HTTPException(400, f"{type(exc).__name__}: {exc}")
    cache.set(key, data, settings.cache_ttl_market)
    return data


@app.post("/macro/refresh")
def refresh_macro() -> dict[str, Any]:
    """强制从 FRED 重新拉取全部宏观序列，覆盖本地缓存。

    部署后默认用的是打包时带的旧缓存，调用本接口刷成最新。
    单个指标失败不阻断整体，失败项单独列出。
    """
    import macro_data as md
    from concurrent.futures import ThreadPoolExecutor, as_completed

    def pull(sid: str):
        try:
            s = md.fetch(sid, refresh=True)
            return {"id": sid, "rows": len(s), "end": str(s.index[-1].date())}, None
        except Exception as exc:
            return None, {"id": sid, "error": f"{type(exc).__name__}: {exc}"}

    ok, failed = [], []
    # 并发拉取：串行 23 个指标可能要十几分钟，并发压到几十秒。
    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(pull, sid) for sid in md.INDICATORS]
        for fut in as_completed(futures):
            item, err = fut.result()
            if item:
                ok.append(item)
            if err:
                failed.append(err)
    # 数据文件变了，内存与 Redis 里的派生缓存都要清掉（否则 6 小时内仍返回旧快照）
    clear_macro_cache()
    return {"ok": True, "refreshed": len(ok), "failed": failed, "items": ok}


def clear_macro_cache() -> None:
    """清掉所有 macro:* 派生缓存（进程内 + Redis）。"""
    try:
        if cache._client:
            keys = cache._client.keys("macro:*")
            if keys:
                cache._client.delete(*keys)
    except Exception:
        pass
    for k in [k for k in cache._local if k.startswith("macro:")]:
        cache._local.pop(k, None)


@app.post("/cache/clear")
def clear_cache(prefix: str = "") -> dict[str, Any]:
    """按前缀清缓存。生产应加鉴权（由网关统一处理）。"""
    if cache._client and prefix:
        try:
            keys = cache._client.keys(f"{prefix}*")
            if keys:
                cache._client.delete(*keys)
        except Exception:
            pass
    for k in [k for k in cache._local if not prefix or k.startswith(prefix)]:
        cache._local.pop(k, None)
    return {"ok": True, "cleared": prefix or "all"}
