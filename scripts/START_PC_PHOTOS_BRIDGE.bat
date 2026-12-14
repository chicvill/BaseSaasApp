@echo off
setlocal
cd /d "%~dp0.."

set "PHOTOS_DIR=%USERPROFILE%\Pictures"
set "PHOTOS_PC_DISPLAY_PATH=%USERPROFILE%\Pictures"
set "FILES_DIR=%USERPROFILE%\Documents"
set "FILES_PC_DISPLAY_PATH=%USERPROFILE%\Documents"
set "PORT=8006"

netstat -ano | findstr ":8080 " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 set "PORT=8080"

if "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" if exist "%~dp0.tunnel_token" (
    set /p CLOUDFLARE_PHOTOS_TUNNEL_TOKEN=<"%~dp0.tunnel_token"
)
if "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" if exist "apps\photos\.tunnel_token" (
    set /p CLOUDFLARE_PHOTOS_TUNNEL_TOKEN=<"apps\photos\.tunnel_token"
)

echo ===================================================================
echo  BaseSaasApp PC Photos/Files Bridge + Cloudflare Tunnel
echo  - Photos : %PHOTOS_DIR%
echo  - Files  : %FILES_DIR%
echo  - Local  : http://127.0.0.1:%PORT%/photos/
echo ===================================================================
echo.

netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto SERVER_READY

echo [1/2] Starting local PC bridge server on port %PORT%...
start "BaseSaasApp PC Bridge Server (%PORT%)" /D "%CD%" cmd /k py run.py --port %PORT%
timeout /t 5 /nobreak >nul
goto CHECK_CF

:SERVER_READY
echo [1/2] Local PC bridge server on port %PORT% is already running.

:CHECK_CF
where cloudflared >nul 2>&1
if errorlevel 1 (
    echo [ERROR] cloudflared not found. Please install cloudflared.
    pause
    exit /b 1
)

echo.
if "%PHOTOS_PC_BRIDGE_TOKEN%"=="" (
    echo [SECURITY WARNING] PHOTOS_PC_BRIDGE_TOKEN is NOT set!
    echo External Cloudflare Tunnel requests will be blocked ^(403^) until the same
    echo PHOTOS_PC_BRIDGE_TOKEN is set on both Coolify and this PC.
    echo.
)
if not "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" goto RUN_NAMED

:RETRY_QUICK
echo [2/2] Starting Cloudflare Quick Tunnel to http://127.0.0.1:%PORT% ...
echo -------------------------------------------------------------------
echo  Copy the https://xxxx.trycloudflare.com URL shown below and set:
echo    PHOTOS_PC_BRIDGE_URL=https://xxxx.trycloudflare.com
echo  in Coolify Environment Variables, then Restart.
echo -------------------------------------------------------------------
echo.
cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:%PORT%
if errorlevel 1 (
    echo.
    echo [INFO] Cloudflare Quick Tunnel hit temporary 429 rate limit.
    echo        Auto-retrying in 20 seconds... Press Ctrl+C to stop.
    timeout /t 20 /nobreak >nul
    goto RETRY_QUICK
)
pause
exit /b 0

:RUN_NAMED
echo [2/2] Starting Named Cloudflare Tunnel...
cloudflared tunnel --no-autoupdate run --token "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"
pause
exit /b 0
