"""worker 入口：python -m worker.tasks 启动 Celery worker。"""
from .celery_app import celery_app

if __name__ == "__main__":
    celery_app.worker_main(["worker", "--loglevel=info", "--concurrency=2"])
