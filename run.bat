@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"

REM -----------------------------------------------------------
REM BaseSaasApp PC Test Server Launcher
REM - Pulls a fresh read-only copy from Ubuntu live server (192.168.219.200)
REM - Runs against isolated PC copy: data\private\coolify_live
REM - Never modifies Ubuntu production server (rent3.chicvill.store)
REM - Pass --nosync to skip pulling from Ubuntu server
REM -----------------------------------------------------------

set "PORT=8080"
set "SYNC_ARG=-SyncServer"
set "EXTRA_ARG="

:parse_args
if "%~1"=="" goto args_done
if /i "%~1"=="--port" (
    if not "%~2"=="" (
        set "PORT=%~2"
        shift
    )
) else if /i "%~1"=="--nosync" (
    set "SYNC_ARG="
) else if /i "%~1"=="-NoSync" (
    set "SYNC_ARG="
) else if /i "%~1"=="--sync-only" (
    set "EXTRA_ARG=-RestoreOnly"
) else (
    echo %~1| findstr /r "^[0-9][0-9]*$" >nul && set "PORT=%~1"
)
shift
goto parse_args
:args_done

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\run_coolify_backup.ps1" -Port %PORT% %SYNC_ARG% %EXTRA_ARG%
set "RC=%ERRORLEVEL%"

if not "%RC%"=="0" (
    echo.
    echo [Notice] Server exited with error code %RC%.
    pause
)
exit /b %RC%
