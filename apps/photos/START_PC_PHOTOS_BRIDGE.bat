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

echo ===================================================================
echo  📸 BaseSaasApp 내 PC 사진·파일 보관함 + Cloudflare Tunnel 시작
echo  - 사진 경로 : %PHOTOS_DIR%
echo  - 문서 경로 : %FILES_DIR%
echo  - 로컬 포트 : http://127.0.0.1:%PORT%/photos/
echo ===================================================================
echo.

REM 1) 8006 포트에 로컬 브릿지 서버가 아직 없으면 새 창으로 실행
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
    echo [2/2] 고정 Cloudflare Tunnel을 시작합니다...
    cloudflared tunnel run --token "%CLOUDFLARE_PHOTOS_TUNNEL_TOKEN%"
) else (
    echo [2/2] Cloudflare Quick Tunnel을 시작합니다...
    echo -------------------------------------------------------------------
    echo  아래에 출력되는 https://xxxx.trycloudflare.com 주소를 복사해
    echo  Coolify 환경변수 PHOTOS_PC_BRIDGE_URL 에 입력 후 재시작하세요.
    echo  (이 창을 닫거나 PC를 끄면 Coolify에 '내 PC 꺼짐' 안내가 뜹니다)
    echo -------------------------------------------------------------------
    echo.
    cloudflared tunnel --url http://127.0.0.1:%PORT%
)

pause
