@echo off
setlocal

echo ===================================================================
echo  Stopping BaseSaasApp PC Photos/Files Bridge + Cloudflare Tunnel
echo ===================================================================

taskkill /F /IM cloudflared.exe >nul 2>&1

for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8006 " ^| findstr "LISTENING"') do (
    echo Stopping port 8006 process ^(PID %%a^)...
    taskkill /F /PID %%a >nul 2>&1
)

echo Done! Coolify /photos/ and /files/ will now show PC offline notice.
timeout /t 2 /nobreak >nul
