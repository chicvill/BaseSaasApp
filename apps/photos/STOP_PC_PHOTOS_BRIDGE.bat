@echo off
setlocal
chcp 65001 >nul

echo ===================================================================
echo  🛑 내 PC 사진 보관함 브릿지 + Cloudflare Tunnel 종료
echo ===================================================================

taskkill /F /IM cloudflared.exe >nul 2>&1

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8006 " ^| findstr "LISTENING"') do (
    echo 포트 8006 프로세스(PID %%a) 종료 중...
    taskkill /F /PID %%a >nul 2>&1
)

echo 완료! 이제 Coolify /photos/ 화면에 '내 PC 꺼짐' 안내가 표시됩니다.
timeout /t 2 /nobreak >nul
