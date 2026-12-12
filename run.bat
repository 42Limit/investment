@echo off
chcp 65001 >nul
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python not found in PATH. Install Python and add it to PATH first.
    pause
    exit /b 1
)

echo Running permanent portfolio backtest...
echo.
python permanent_portfolio.py --pause %*
exit /b %errorlevel%
