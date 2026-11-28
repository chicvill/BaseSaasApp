@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"

set "PORT=%~1"
if "%PORT%"=="" set "PORT=8080"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run_coolify_backup.ps1" -Port %PORT%
set "RC=%ERRORLEVEL%"

if not "%RC%"=="0" (
    echo.
    echo [ERROR] Server exited with error code %RC%.
    pause
)
exit /b %RC%
