@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0..\.."

REM -------------------------------------------------------------------
REM 내 PC 사진 보관함(C:\Users\USER\Pictures) + Cloudflare Tunnel 1클릭 실행기
REM - 내 PC가 켜져 있을 때만 C:\Users\USER\Pictures 사진을 조회·저장합니다.
REM - 이 창을 닫거나 PC를 끄면 Coolify 화면이 자동으로 '내 PC 꺼짐' 안내로 전환됩니다.
REM -------------------------------------------------------------------

set "PHOTOS_DIR=C:\Users\USER\Pictures"
set "PHOTOS_PC_DISPLAY_PATH=C:\Users\USER\Pictures"
set "FILES_DIR=C:\Users\USER\Documents"
set "FILES_PC_DISPLAY_PATH=C:\Users\USER\Documents"
set "PORT=8006"

REM 이미 8080 포트(.\run)가 실행 중이면 중복 서버를 띄우지 않고 8080을 바로 연결
netstat -ano | findstr ":8080 " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 (
    set "PORT=8080"
)

REM 고정 터널 토큰 파일(apps\photos\.tunnel_token)이 있으면 자동 로드
if "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" (
    if exist "%~dp0.tunnel_token" (
        set /p CLOUDFLARE_PHOTOS_TUNNEL_TOKEN=<"%~dp0.tunnel_token"
    )
)

echo ===================================================================
echo  📸 BaseSaasApp 내 PC 사진·파일 보관함 + Cloudflare Tunnel 시작
echo  - 사진 경로 : %PHOTOS_DIR%
echo  - 문서 경로 : %FILES_DIR%
echo  - 로컬 포트 : http://127.0.0.1:%PORT%/photos/
echo ===================================================================
echo.

REM 1) 로컬 브릿지 서버가 아직 없으면 새 창으로 실행
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>&1
if errorlevel 1 (
    echo [1/2] 내 PC 브릿지 서버(포트 %PORT%)를 시작합니다...
    start "BaseSaasApp PC Bridge Server (%PORT%)" /D "%CD%" cmd /k py run.py --port %PORT%
    timeout /t 5 /nobreak >nul
) else (
    echo [1/2] 내 PC 브릿지 서버(포트 %PORT%)가 이미 실행 중입니다.
)

REM 2) Cloudflare Tunnel 실행 (고정 토큰이 있으면 고정 터널, 없으면 무료 Quick Tunnel)
where cloudflared >nul 2>&1
if errorlevel 1 (
    echo [오류] cloudflared를 찾을 수 없습니다. 설치 경로를 확인해 주세요.
    pause
    exit /b 1
)

echo.
if not "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"=="" (
    echo [2/2] 고정 Cloudflare Tunnel을 시작합니다 (429 제한 없음 / 고정 주소)...
    cloudflared tunnel --no-autoupdate run --token "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"
) else (
    echo [2/2] Cloudflare Quick Tunnel을 시작합니다...
    echo -------------------------------------------------------------------
    echo  아래에 출력되는 https://xxxx.trycloudflare.com 주소를 복사해
    echo  Coolify 환경변수 PHOTOS_PC_BRIDGE_URL 에 입력 후 재시작하세요.
    echo  (※ 429 제한이 뜨면 잠시 후 재시도하거나, apps\photos\.tunnel_token
    echo   파일에 Cloudflare 무료 고정 터널 토큰을 1줄 저장해 두세요)
    echo -------------------------------------------------------------------
    echo.
    cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:%PORT%
    if errorlevel 1 (
        echo.
        echo [안내] Cloudflare 무료 임시 터널(trycloudflare.com)이 일시적 요청 제한(429) 상태입니다.
        echo        1~2분 뒤 다시 실행하거나, Cloudflare Zero Trust 무료 고정 터널 토큰을
        echo        apps\photos\.tunnel_token 파일에 넣어 두면 제한 없이 영구 주소로 연결됩니다.
    )
)

pause
