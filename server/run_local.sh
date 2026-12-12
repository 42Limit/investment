#!/usr/bin/env bash
# 本地开发启动：不需要 Docker、PostgreSQL、Redis。
# 用 SQLite + 进程内缓存，都能直接跑通。
# 用法： cd server && bash run_local.sh
set -e
cd "$(dirname "$0")"
PY="${PYTHON:-python}"

export ENVIRONMENT=development
export DATABASE_URL="sqlite:///./research_local.db"
export DATA_DB="sqlite:///./data_local.db"      # data-service 独占，避免并发建表冲突
export COMPUTE_DB="sqlite:///./compute_local.db"  # compute-service + worker 共用
export REDIS_URL="redis://127.0.0.1:6379/0"
export CELERY_BROKER_URL="memory://"
export CELERY_RESULT_BACKEND="cache+memory://"
export DATA_SERVICE_URL="http://127.0.0.1:8001"
export COMPUTE_SERVICE_URL="http://127.0.0.1:8002"
export KERNEL_DATA_DIR="$(cd .. && pwd)"

mkdir -p "$KERNEL_DATA_DIR/.pp_cache"
echo "启动 data-service :8001"
"$PY" -m uvicorn data_service.app:app --host 127.0.0.1 --port 8001 &
DATA_PID=$!
echo "启动 compute-service :8002"
"$PY" -m uvicorn compute_service.app:app --host 127.0.0.1 --port 8002 &
COMPUTE_PID=$!
sleep 2
echo "启动 gateway :8000"
"$PY" -m uvicorn gateway.app:app --host 127.0.0.1 --port 8000 &
GW_PID=$!

trap 'kill $DATA_PID $COMPUTE_PID $GW_PID 2>/dev/null || true' EXIT
wait
