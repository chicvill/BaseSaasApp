#!/usr/bin/env bash
set -euo pipefail
sudo systemctl start basesaasapp-bridge.service basesaasapp-tunnel.service
echo "✅ BaseSaasApp Ubuntu 스토리지 브릿지 + Cloudflare Tunnel을 시작했습니다."
sleep 3
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "${SCRIPT_DIR}/ubuntu_bridge_status.sh"
