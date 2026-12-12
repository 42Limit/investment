"""compute-service：回测与研究计算服务。

- 宏观研究类接口：同步计算，结果可缓存
- 回测：POST /backtest 提交 Celery 任务，返回 task_id；GET /tasks/{id} 轮询
"""
from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path
from typing import Any

SERVER_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = SERVER_DIR.parent
for p in (str(SERVER_DIR), str(ROOT_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from fastapi import FastAPI, HTTPException  # noqa: E402

from shared.cache import cache  # noqa: E402
from shared.config import settings  # noqa: E402
from shared.db import TaskRecord, get_session, init_db  # noqa: E402
from shared.kernel import load_macro  # noqa: E402

# 本地开发各服务独立 DB 文件
if settings.compute_db_url:
    settings.database_url = settings.compute_db_url

app = FastAPI(title="Compute Service", version="1.0.0")
load_macro()


@app.on_event("startup")
def on_startup() -> None:
    init_db()


@app.get("/health")
def health() -> dict[str, Any]:
    return {"ok": True, "service": "compute"}


@app.get("/macro/regimes")
def regimes() -> dict[str, Any]:
    key = "compute:regimes"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().regime_returns()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.get("/macro/asset-quadrant")
def asset_quadrant() -> dict[str, Any]:
    key = "compute:asset-quadrant"
    hit = cache.get(key)
    if hit:
        return hit
    data = load_macro().asset_by_quadrant()
    cache.set(key, data, settings.cache_ttl_macro)
    return data


@app.post("/backtest")
def submit_backtest(params: dict[str, Any]) -> dict[str, Any]:
    """提交异步回测任务，立即返回 task_id。"""
    # 提交时做基础校验：明显的错误参数当场返回 400，
    # 不要让任务进队列后才知道失败。
    from webui_server import ALLOWED_SOURCES
    source = str(params.get("source") or "classic")
    if source not in ALLOWED_SOURCES:
        raise HTTPException(400, f"不支持的数据源：{source!r}")
    for field in ("capital", "band", "fee", "risk_free"):
        val = params.get(field)
        if val not in (None, ""):
            try:
                float(val)
            except (TypeError, ValueError):
                raise HTTPException(400, f"{field} 必须是数字")

    task_id = str(uuid.uuid4())
    init_db()
    s = get_session()
    try:
        s.add(TaskRecord(
            id=task_id, kind="backtest", status="PENDING",
            params_json=json.dumps(params, ensure_ascii=False, default=str),
        ))
        s.commit()
    finally:
        s.close()

    try:
        from worker.celery_app import run_backtest_task
        celery_id = None
        # 开发环境没有 Redis/Celery worker，直接同步执行；
        # 生产环境才投递任务队列。
        use_celery = settings.environment == "production" and settings.celery_broker_url.startswith("redis://")
        if use_celery:
            try:
                async_res = run_backtest_task.delay(params, task_id=task_id)
                celery_id = async_res.id
            except Exception:
                use_celery = False
        if not use_celery:
            payload = run_backtest_task.run(params, task_id=task_id)
            set_result(task_id, payload)
        return {"ok": True, "task_id": task_id, "celery_id": celery_id, "status": "PENDING"}
    except Exception as exc:
        raise HTTPException(400, f"{type(exc).__name__}: {exc}")


def set_result(task_id: str, payload: dict[str, Any]) -> None:
    s = get_session()
    try:
        rec = s.query(TaskRecord).filter(TaskRecord.id == task_id).first()
        if rec:
            rec.status = "SUCCESS" if payload.get("ok") else "FAILURE"
            rec.result_json = json.dumps(payload, ensure_ascii=False, default=str)
            rec.error = payload.get("error")
            s.commit()
    finally:
        s.close()


@app.get("/tasks/{task_id}")
def get_task(task_id: str) -> dict[str, Any]:
    """查询任务状态与结果。前端按状态轮询。"""
    s = get_session()
    try:
        rec = s.query(TaskRecord).filter(TaskRecord.id == task_id).first()
        if not rec:
            raise HTTPException(404, "任务不存在")
        result = json.loads(rec.result_json) if rec.result_json else None
        return {
            "ok": True, "task_id": rec.id, "kind": rec.kind,
            "status": rec.status, "result": result, "error": rec.error,
        }
    finally:
        s.close()


@app.get("/tasks")
def list_tasks(limit: int = 20) -> dict[str, Any]:
    s = get_session()
    try:
        rows = s.query(TaskRecord).order_by(TaskRecord.created_at.desc()).limit(limit).all()
        return {
            "ok": True,
            "items": [
                {"id": r.id, "kind": r.kind, "status": r.status,
                 "created_at": str(r.created_at)}
                for r in rows
            ],
        }
    finally:
        s.close()
