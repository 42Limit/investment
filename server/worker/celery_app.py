"""Celery 任务定义：长回测放到 worker 里跑，避免 HTTP 请求阻塞。"""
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

from celery import Celery  # noqa: E402

from shared.config import settings  # noqa: E402
from shared.db import TaskRecord, get_session, init_db  # noqa: E402
from shared.kernel import load_portfolio  # noqa: E402

celery_app = Celery(
    "compute",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
    include=["worker.tasks"],
)
celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="Asia/Shanghai",
    enable_utc=True,
    task_track_started=True,
    task_time_limit=1800,
    worker_prefetch_multiplier=1,
)


def set_status(task_id: str, status: str, result: Any = None, error: str | None = None) -> None:
    """把任务状态写进数据库，供前端轮询。"""
    try:
        init_db()
        s = get_session()
        try:
            rec = s.query(TaskRecord).filter(TaskRecord.id == task_id).first()
            if rec:
                rec.status = status
                if result is not None:
                    rec.result_json = json.dumps(result, ensure_ascii=False, default=str)
                if error:
                    rec.error = error
                s.commit()
        finally:
            s.close()
    except Exception:
        pass


@celery_app.task(bind=True, name="compute.backtest")
def run_backtest_task(self, params: dict[str, Any], task_id: str | None = None) -> dict[str, Any]:
    """后台执行回测。params 来自 webui_server.build_call 的入参形态。

    task_id 由 API 层预生成并写入数据库；Celery 调用时传入以保证状态对应。
    直接 .run() 同步降级时也必须传，否则前端查不到结果。
    """
    task_id = task_id or self.request.id or str(uuid.uuid4())
    set_status(task_id, "RUNNING")
    try:
        pp = load_portfolio()
        from webui_server import build_call, run_backtest  # 复用现有参数映射与结果组装
        kwargs = build_call(params)
        payload = run_backtest(params)
        if not payload.get("ok"):
            raise RuntimeError(payload.get("error", "回测失败"))
        set_status(task_id, "SUCCESS", result=payload)
        return {"ok": True, "task_id": task_id, **payload}
    except Exception as exc:
        msg = f"{type(exc).__name__}: {exc}"
        set_status(task_id, "FAILURE", error=msg)
        return {"ok": False, "error": msg, "task_id": task_id}
