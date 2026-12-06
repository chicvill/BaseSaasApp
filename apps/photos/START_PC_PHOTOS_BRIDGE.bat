@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0..\.."

REM -------------------------------------------------------------------
REM 내 PC 사진 보관함(C:\Users\USER\Pictures) 브릿지 서버 실행기
REM - 내 PC가 켜져 있을 때만 C:\Users\USER\Pictures의 사진을 조회·저장합니다.
REM - Coolify 클라우드 서버와 연결하려면 Cloudflare Tunnel(cloudflared) URL을
REM   Coolify 환경변수 PHOTOS_PC_BRIDGE_URL에 등록하세요.
REM -------------------------------------------------------------------

set "PHOTOS_DIR=C:\Users\USER\Pictures"
set "PHOTOS_PC_DISPLAY_PATH=C:\Users\USER\Pictures"
set "PORT=8006"

echo ===================================================================
echo  📸 BaseSaasApp 내 PC 사진 보관함 브릿지 서버 시작
echo  - 저장 경로 : %PHOTOS_DIR%
echo  - 로컬 주소 : http://localhost:%PORT%/photos/
echo  - 상태 확인 : http://localhost:%PORT%/api/photos/pc-status
echo ===================================================================
echo.
echo [안내] Coolify 클라우드에서 내 PC 사진을 보려면 다른 터미널에서
echo        cloudflared tunnel --url http://localhost:%PORT%
echo        실행 후 발급된 https://... 주소를 Coolify 환경변수
echo        PHOTOS_PC_BRIDGE_URL 에 등록하세요. (PC 종료 시 자동 오프라인 안내)
echo.

py run.py --port %PORT%
pause
