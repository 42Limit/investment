@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PY=%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
if not exist "%PY%" set "PY=python"

"%PY%" -c "import numpy,pandas" >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python lacks numpy / pandas: %PY%
  echo Install deps: "%PY%" -m pip install numpy pandas akshare
  echo Or edit PY in this .bat to point at a Python that has them.
  pause
  exit /b 1
)

echo ============================================================
echo  Macro Research Terminal  /  宏观经济研究工作台
echo ------------------------------------------------------------
echo  Research   http://127.0.0.1:8765/
echo  Backtest   http://127.0.0.1:8765/backtest
echo  Portfolio  http://127.0.0.1:8765/portfolio
echo ------------------------------------------------------------
echo  Browser opens automatically. Press Ctrl+C to stop.
echo ============================================================
echo.
"%PY%" webui_server.py
echo.
echo Server stopped.
pause
