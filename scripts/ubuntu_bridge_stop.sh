#!/usr/bin/env bash
set -euo pipefail
sudo systemctl stop basesaasapp-tunnel.service basesaasapp-bridge.service
echo "🛑 BaseSaasApp Ubuntu 스토리지 브릿지 + Cloudflare Tunnel을 종료했습니다."
echo "   이제 Coolify /photos/ 및 /files/ 화면에 '내 PC 꺼짐' 안내가 표시됩니다."
