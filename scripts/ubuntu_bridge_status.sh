#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="${HOME}/.config/basesaasapp-bridge.env"
BRIDGE_PORT=8006
if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  BRIDGE_PORT="${PORT:-8006}"
fi

echo "=================================================================="
echo " 📊 BaseSaasApp Ubuntu 스토리지 브릿지 상태"
echo "=================================================================="
echo " - bridge 서비스 : $(systemctl is-active basesaasapp-bridge.service 2>/dev/null || echo inactive)"
echo " - tunnel 서비스 : $(systemctl is-active basesaasapp-tunnel.service 2>/dev/null || echo inactive)"
echo " - Rent3 타이머  : $(systemctl is-active basesaasapp-rent3-backup.timer 2>/dev/null || echo inactive) (매일 12:00)"
echo " - 사진 폴더     : ${PHOTOS_DIR:-미설정}"
echo " - 파일 폴더     : ${FILES_DIR:-미설정}"
echo " - Rent3 백업    : ${RENT3_BACKUP_DIR:-미설정}"
echo ""
echo -n " - Photos API    : "
curl -fsS "http://127.0.0.1:${BRIDGE_PORT}/api/photos/pc-status" 2>/dev/null || echo "응답 없음"
echo ""
echo -n " - Files  API    : "
curl -fsS "http://127.0.0.1:${BRIDGE_PORT}/api/files/pc-status" 2>/dev/null || echo "응답 없음"
echo ""

TUNNEL_URL="$(journalctl -u basesaasapp-tunnel.service -b --no-pager 2>/dev/null | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n 1 || true)"
if [[ -z "${TUNNEL_URL}" ]]; then
  TUNNEL_URL="$(sudo journalctl -u basesaasapp-tunnel.service -b --no-pager 2>/dev/null | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n 1 || true)"
fi
if [[ -n "${TUNNEL_URL}" ]]; then
  echo ""
  echo " 🌐 현재 Cloudflare 터널 주소 (Coolify 환경변수):"
  echo "    PHOTOS_PC_BRIDGE_URL=${TUNNEL_URL}"
else
  echo ""
  echo " ⚠️  Quick Tunnel 주소가 로그에서 보이지 않습니다."
  echo "     확인: sudo journalctl -u basesaasapp-tunnel.service -n 25 --no-pager"
fi
echo "=================================================================="
