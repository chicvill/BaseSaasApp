@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0..\.."

REM -------------------------------------------------------------------
REM 내 PC 사진·문서 보관함 + Cloudflare Tunnel 1클릭 실행기
REM -------------------------------------------------------------------

set "PHOTOS_DIR=C:\Users\USER\Pictures"
set "PHOTOS_PC_DISPLAY_PATH=C:\Users\USER\Pictures"
set "FILES_DIR=C:\Users\USER\Documents"
set "FILES_PC_DISPLAY_PATH=C:\Users\USER\Documents"
set "PORT=8006"

REM 이미 8080 포트(.\run)가 실행 중이면 중복 서버를 띄우지 않고 8080을 바로 연결
netstat -ano | findstr ":8080 " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 set "PORT=8080"

REM 고정 터널 토큰 파일(apps\photos\.tunnel_token)이 있으면 자동 로드
if "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" if exist "%~dp0.tunnel_token" (
    set /p CLOUDFLARE_PHOTOS_TUNNEL_TOKEN=<"%~dp0.tunnel_token"
)

echo ===================================================================
echo  BaseSaasApp PC Photos/Files Bridge + Cloudflare Tunnel
echo  - Photos : %PHOTOS_DIR%
echo  - Files  : %FILES_DIR%
echo  - Local  : http://127.0.0.1:%PORT%/photos/
echo ===================================================================
echo.

REM 1) 로컬 브릿지 서버 확인 및 시작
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
if not "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" goto RUN_NAMED

echo [2/2] Starting Cloudflare Quick Tunnel...
echo -------------------------------------------------------------------
echo  Copy the https://xxxx.trycloudflare.com URL shown below and set:
echo    PHOTOS_PC_BRIDGE_URL=https://xxxx.trycloudflare.com
echo  in Coolify Environment Variables, then Restart.
echo -------------------------------------------------------------------
echo.
cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:%PORT%
if errorlevel 1 (
    echo.
    echo [INFO] Cloudflare Quick Tunnel failed or hit 429 rate limit.
    echo        Retry in 1-2 minutes, or put a permanent token in apps\photos\.tunnel_token
)
pause
exit /b 0

:RUN_NAMED
echo [2/2] Starting Named Cloudflare Tunnel...
cloudflared tunnel --no-autoupdate run --token "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"
pause
exit /b 0
