@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"

REM -----------------------------------------------------------
REM BaseSaasApp Local Test Server Launcher
REM - Runs against isolated Coolify backup copy: data\private\coolify_live
REM - Never creates dev sample data (RENT3_DEMO_SEED=0)
REM - Never modifies Coolify production server
REM -----------------------------------------------------------

set "PORT=8080"
if /i "%~1"=="--port" (
    if not "%~2"=="" set "PORT=%~2"
) else if not "%~1"=="" (
    echo %~1| findstr /r "^[0-9][0-9]*$" >nul && set "PORT=%~1"
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run_coolify_backup.ps1" -Port %PORT%
set "RC=%ERRORLEVEL%"

if not "%RC%"=="0" (
    echo.
    echo [Notice] Server exited with error code %RC%.
    pause
)
exit /b %RC%
