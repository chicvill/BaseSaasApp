@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"

set "PY_CMD="
py -3.14 --version >nul 2>&1
if not errorlevel 1 (
    set "PY_CMD=py -3.14"
    goto RUN
)
py --version >nul 2>&1
if not errorlevel 1 (
    set "PY_CMD=py"
    goto RUN
)
python --version >nul 2>&1
if not errorlevel 1 (
    set "PY_CMD=python"
    goto RUN
)

echo [ERROR] Python not found. Please install Python 3.13 or 3.14.
pause
exit /b 1

:RUN
%PY_CMD% scripts\rent3_sync_tool.py restore-coolify %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
