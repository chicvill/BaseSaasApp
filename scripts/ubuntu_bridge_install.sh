#!/usr/bin/env bash
# ==============================================================================
# BaseSaasApp — Ubuntu 원격 스토리지 브릿지 (Photos + Files) 원샷 자동 설치기
# ------------------------------------------------------------------------------
# Windows의 START_PC_PHOTOS_BRIDGE.bat 역할을 Ubuntu 서버에서 24시간 자동 실행
# (systemd 서비스 + Cloudflare Tunnel) 하도록 한 번에 설치·구동합니다.
#
# 사용 예시 (원격 Ubuntu SSH에서 한 줄 실행):
#   curl -fsSL https://raw.githubusercontent.com/chicvill/BaseSaasApp/main/scripts/ubuntu_bridge_install.sh | bash
#
# 옵션 환경변수 (필요 시 앞에 붙여서 실행):
#   PHOTOS_DIR=/data/photos
#   FILES_DIR=/data/files
#   BRIDGE_PORT=8006
#   CLOUDFLARE_PHOTOS_TUNNEL_TOKEN=<고정 터널 토큰>
#   PHOTOS_PC_BRIDGE_TOKEN=<보안 토큰>
# ==============================================================================
set -euo pipefail

RUN_USER="${SUDO_USER:-$USER}"
RUN_HOME="$(eval echo "~${RUN_USER}")"

INSTALL_DIR="${INSTALL_DIR:-${RUN_HOME}/BaseSaasApp}"
REPO_URL="${REPO_URL:-https://github.com/chicvill/BaseSaasApp.git}"
PHOTOS_DIR="${PHOTOS_DIR:-${RUN_HOME}/Pictures}"
FILES_DIR="${FILES_DIR:-${RUN_HOME}/Documents}"
RENT3_BACKUP_DIR="${RENT3_BACKUP_DIR:-${RUN_HOME}/rent3_backup}"
RENT3_REMOTE_URL="${RENT3_REMOTE_URL:-https://saas.34.31.10.12.sslip.io}"
RENT3_BACKUP_KEY="${RENT3_BACKUP_KEY:-}"
RENT3_BACKUP_KEEP="${RENT3_BACKUP_KEEP:-90}"
BRIDGE_PORT="${BRIDGE_PORT:-8006}"
BRIDGE_TOKEN="${PHOTOS_PC_BRIDGE_TOKEN:-}"
TUNNEL_TOKEN="${CLOUDFLARE_PHOTOS_TUNNEL_TOKEN:-}"
ENV_FILE="${RUN_HOME}/.config/basesaasapp-bridge.env"

if [[ "$(id -u)" -eq 0 ]]; then
  SUDO=""
else
  SUDO="sudo"
fi

echo "=================================================================="
echo " 📸 BaseSaasApp Ubuntu 스토리지 브릿지 (Photos + Files) 원샷 설치"
echo "------------------------------------------------------------------"
echo " - 실행 사용자  : ${RUN_USER}"
echo " - 설치 경로    : ${INSTALL_DIR}"
echo " - 사진 저장소  : ${PHOTOS_DIR}"
echo " - 파일 저장소  : ${FILES_DIR}"
echo " - Rent3 백업   : ${RENT3_BACKUP_DIR} (매일 12:00 자동)"
echo " - 로컬 포트    : ${BRIDGE_PORT}"
if [[ -n "${TUNNEL_TOKEN}" ]]; then
  echo " - 터널 방식    : Cloudflare 고정 터널 (Named Tunnel)"
else
  echo " - 터널 방식    : Cloudflare 무료 Quick Tunnel"
fi
echo "=================================================================="
echo ""

# 1) 필수 패키지 설치
echo "[1/6] 시스템 필수 패키지 설치 (git, python3, venv, curl, ffmpeg)..."
${SUDO} apt-get update -y -qq
${SUDO} apt-get install -y -qq git curl ca-certificates python3 python3-venv python3-pip ffmpeg

# 2) cloudflared 설치 (amd64 / arm64 자동 판별)
if ! command -v cloudflared >/dev/null 2>&1; then
  echo "[2/6] cloudflared 설치 중..."
  ARCH="$(dpkg --print-architecture)"
  case "${ARCH}" in
    amd64|arm64|armhf)
      CF_DEB="/tmp/cloudflared-linux-${ARCH}.deb"
      curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o "${CF_DEB}"
      ${SUDO} dpkg -i "${CF_DEB}" || ${SUDO} apt-get install -f -y -qq
      rm -f "${CF_DEB}"
      ;;
    *)
      echo "[오류] 지원하지 않는 CPU 아키텍처입니다: ${ARCH}"
      exit 1
      ;;
  esac
else
  echo "[2/6] cloudflared가 이미 설치되어 있습니다 ($(cloudflared --version | head -n 1))."
fi

# 3) 저장소 클론 또는 최신화
echo "[3/6] BaseSaasApp 소스 준비 중 (${INSTALL_DIR})..."
if [[ -d "${INSTALL_DIR}/.git" ]]; then
  git -C "${INSTALL_DIR}" fetch origin main
  git -C "${INSTALL_DIR}" reset --hard origin/main
else
  git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
fi

# 저장소 폴더 생성 (사진 / 파일 / Rent3 백업 전용 폴더 분리)
mkdir -p "${PHOTOS_DIR}" "${FILES_DIR}" "${RENT3_BACKUP_DIR}" "$(dirname "${ENV_FILE}")"

# 4) Python 가상환경 및 의존성 설치
echo "[4/6] Python 가상환경(.venv) 및 패키지 설치 중..."
if [[ ! -d "${INSTALL_DIR}/.venv" ]]; then
  python3 -m venv "${INSTALL_DIR}/.venv"
fi
"${INSTALL_DIR}/.venv/bin/pip" install --upgrade pip -q
if [[ -f "${INSTALL_DIR}/requirements.txt" ]]; then
  "${INSTALL_DIR}/.venv/bin/pip" install -r "${INSTALL_DIR}/requirements.txt" -q
else
  "${INSTALL_DIR}/.venv/bin/pip" install fastapi uvicorn python-multipart pillow pydantic python-dotenv -q
fi

# 실행 권한 부여
chmod +x "${INSTALL_DIR}/scripts/ubuntu_bridge_"*.sh "${INSTALL_DIR}/scripts/ubuntu_rent3_backup.sh" 2>/dev/null || true

# 5) 브릿지 환경변수 파일 생성
echo "[5/6] 환경설정 파일 생성 (${ENV_FILE})..."
HOST_LABEL="$(hostname)"
cat > "${ENV_FILE}" <<EOF
PORT=${BRIDGE_PORT}
PHOTOS_DIR=${PHOTOS_DIR}
PHOTOS_PC_DISPLAY_PATH=${HOST_LABEL}:${PHOTOS_DIR}
PHOTOS_PC_ONLY_MODE=0
FILES_DIR=${FILES_DIR}
FILES_PC_DISPLAY_PATH=${HOST_LABEL}:${FILES_DIR}
FILES_PC_ONLY_MODE=0
PHOTOS_PC_BRIDGE_TOKEN=${BRIDGE_TOKEN}
CLOUDFLARE_PHOTOS_TUNNEL_TOKEN=${TUNNEL_TOKEN}
RENT3_BACKUP_DIR=${RENT3_BACKUP_DIR}
RENT3_BACKUP_KEEP=${RENT3_BACKUP_KEEP}
RENT3_REMOTE_URL=${RENT3_REMOTE_URL}
RENT3_BACKUP_KEY=${RENT3_BACKUP_KEY}
EOF
chmod 600 "${ENV_FILE}"
# sudo bash로 실행한 경우에도 RUN_USER가 파일/폴더를 안전하게 읽고 쓸 수 있도록 소유권 정리
${SUDO} chown -R "${RUN_USER}:${RUN_USER}" "${INSTALL_DIR}" "${PHOTOS_DIR}" "${FILES_DIR}" "${RENT3_BACKUP_DIR}" "$(dirname "${ENV_FILE}")" 2>/dev/null || true

# 6) systemd 서비스 2종 등록 (서버 + Cloudflare Tunnel)
echo "[6/6] systemd 서비스 등록 및 자동 시작 설정..."

${SUDO} tee /etc/systemd/system/basesaasapp-bridge.service >/dev/null <<EOF
[Unit]
Description=BaseSaasApp Ubuntu Storage Bridge (Photos & Files)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${INSTALL_DIR}/.venv/bin/python ${INSTALL_DIR}/run.py --port ${BRIDGE_PORT}
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

if [[ -n "${TUNNEL_TOKEN}" ]]; then
  TUNNEL_EXEC="$(command -v cloudflared) tunnel --no-autoupdate --protocol http2 run --token ${TUNNEL_TOKEN}"
else
  TUNNEL_EXEC="$(command -v cloudflared) tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:${BRIDGE_PORT}"
fi

${SUDO} tee /etc/systemd/system/basesaasapp-tunnel.service >/dev/null <<EOF
[Unit]
Description=BaseSaasApp Cloudflare Tunnel for Ubuntu Storage Bridge
After=network-online.target basesaasapp-bridge.service
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=${TUNNEL_EXEC}
Restart=always
RestartSec=20

[Install]
WantedBy=multi-user.target
EOF

${SUDO} tee /etc/systemd/system/basesaasapp-rent3-backup.service >/dev/null <<EOF
[Unit]
Description=BaseSaasApp Rent3 Daily Remote Backup
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=${RUN_USER}
WorkingDirectory=${INSTALL_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/env bash ${INSTALL_DIR}/scripts/ubuntu_rent3_backup.sh
EOF

${SUDO} tee /etc/systemd/system/basesaasapp-rent3-backup.timer >/dev/null <<EOF
[Unit]
Description=Run BaseSaasApp Rent3 Backup daily at 12:00

[Timer]
OnCalendar=*-*-* 12:00:00
Persistent=true
Unit=basesaasapp-rent3-backup.service

[Install]
WantedBy=timers.target
EOF

${SUDO} systemctl daemon-reload
${SUDO} systemctl enable --now basesaasapp-bridge.service
${SUDO} systemctl enable --now basesaasapp-tunnel.service
${SUDO} systemctl enable --now basesaasapp-rent3-backup.timer

echo ""
echo "⏳ 서비스 부팅 및 터널 연결 확인 중 (최대 15초)..."
for _i in 1 2 3 4 5; do
  sleep 3
  if curl -fsS "http://127.0.0.1:${BRIDGE_PORT}/api/photos/pc-status" >/dev/null 2>&1; then
    break
  fi
done

echo ""
echo "=================================================================="
echo " ✅ 설치 및 실행 완료!"
echo "=================================================================="
echo -n " - Photos 브릿지 상태 : "
curl -fsS "http://127.0.0.1:${BRIDGE_PORT}/api/photos/pc-status" || echo "(부팅 중 — 잠시 후 상태 확인 스크립트 실행)"
echo ""
echo -n " - Files  브릿지 상태 : "
curl -fsS "http://127.0.0.1:${BRIDGE_PORT}/api/files/pc-status" || echo "(부팅 중 — 잠시 후 상태 확인 스크립트 실행)"
echo ""

if [[ -z "${TUNNEL_TOKEN}" ]]; then
  TUNNEL_URL="$(${SUDO} journalctl -u basesaasapp-tunnel.service -n 120 --no-pager 2>/dev/null | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n 1 || true)"
  echo ""
  echo "------------------------------------------------------------------"
  if [[ -n "${TUNNEL_URL}" ]]; then
    echo " 🌐 Cloudflare 터널 주소 (Coolify에 입력):"
    echo "    PHOTOS_PC_BRIDGE_URL=${TUNNEL_URL}"
  else
    echo " 🌐 터널 주소가 아직 생성 중입니다. 5초 후 아래 명령으로 확인하세요:"
    echo "    bash ${INSTALL_DIR}/scripts/ubuntu_bridge_status.sh"
  fi
  echo "------------------------------------------------------------------"
else
  echo " 🌐 Cloudflare 고정 터널이 활성화되었습니다. 설정해 둔 도메인을"
  echo "    Coolify 환경변수 PHOTOS_PC_BRIDGE_URL 에 입력해 주세요."
fi

echo ""
echo "📌 관리 명령어:"
echo "  상태 & 주소 확인 : bash ${INSTALL_DIR}/scripts/ubuntu_bridge_status.sh"
echo "  브릿지 시작      : bash ${INSTALL_DIR}/scripts/ubuntu_bridge_start.sh"
echo "  브릿지 중지      : bash ${INSTALL_DIR}/scripts/ubuntu_bridge_stop.sh"
echo "=================================================================="
