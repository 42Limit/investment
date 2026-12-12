@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PY=C:\Users\17305\AppData\Local\Programs\Python\Python313\python.exe
set ENVIRONMENT=development
set DATABASE_URL=sqlite:///./research_local.db
set DATA_DB_URL=sqlite:///./data_local.db
set COMPUTE_DB_URL=sqlite:///./compute_local.db
set CELERY_BROKER_URL=memory://
set CELERY_RESULT_BACKEND=cache+memory://
set DATA_SERVICE_URL=http://127.0.0.1:8001
set COMPUTE_SERVICE_URL=http://127.0.0.1:8002
set KERNEL_DATA_DIR=%~dp0..

echo Starting data-service :8001
start "data-service" "%PY%" -m uvicorn data_service.app:app --host 127.0.0.1 --port 8001
echo Starting compute-service :8002
start "compute-service" "%PY%" -m uvicorn compute_service.app:app --host 127.0.0.1 --port 8002
timeout /t 3 >nul
echo Starting gateway :8000
start "gateway" "%PY%" -m uvicorn gateway.app:app --host 127.0.0.1 --port 8000
echo.
echo All services started. Open http://127.0.0.1:8000/
pause
