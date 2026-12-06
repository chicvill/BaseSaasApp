#!/usr/bin/env bash
# ==============================================================================
# BaseSaasApp — Rent3 매일 12:00 자동 원격 백업 스크립트 (Ubuntu용)
# - Coolify 운영 서버에서 읽기 전용으로 Rent3 Data Pool을 백업·무결성 검증 후
#   전용 폴더(RENT3_BACKUP_DIR, 기본 ~/rent3_backup)에 보관합니다.
# ==============================================================================
set -euo pipefail

ENV_FILE="${HOME}/.config/basesaasapp-bridge.env"
if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
  set +a
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
BACKUP_DIR="${RENT3_BACKUP_DIR:-${HOME}/rent3_backup}"
REMOTE_URL="${RENT3_REMOTE_URL:-https://saas.34.31.10.12.sslip.io}"
BACKUP_KEY="${RENT3_BACKUP_KEY:-}"
BACKUP_KEEP="${RENT3_BACKUP_KEEP:-90}"

mkdir -p "${BACKUP_DIR}"
LOG_FILE="${BACKUP_DIR}/backup.log"
NOW_STR="$(date '+%Y-%m-%d %H:%M:%S')"

if [[ -z "${BACKUP_KEY}" ]]; then
  echo "[${NOW_STR}] SKIP: RENT3_BACKUP_KEY가 비어 있습니다. ~/.config/basesaasapp-bridge.env 에 설정해 주세요." | tee -a "${LOG_FILE}"
  exit 0
fi

echo "[${NOW_STR}] START: Rent3 원격 백업 시작 (${REMOTE_URL} -> ${BACKUP_DIR})" | tee -a "${LOG_FILE}"

export RENT3_BACKUP_DIR="${BACKUP_DIR}"
export RENT3_BACKUP_KEEP="${BACKUP_KEEP}"
export RENT3_REMOTE_URL="${REMOTE_URL}"
export RENT3_BACKUP_KEY="${BACKUP_KEY}"
export PYTHONPATH="${INSTALL_DIR}"

if "${INSTALL_DIR}/.venv/bin/python" -c "
import os
from apps.rent_dist._rent3_core.backup import pull_backup_from_remote
res = pull_backup_from_remote(
    target_url=os.environ['RENT3_REMOTE_URL'],
    backup_key=os.environ['RENT3_BACKUP_KEY'],
)
b = res.get('backup') or {}
print('OK:', b.get('name'), f\"({b.get('size_kb', '?')} KB)\", res.get('message', ''))
" >> "${LOG_FILE}" 2>&1; then
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] DONE: 백업 및 무결성 검증 완료 (보관 한도: 최근 ${BACKUP_KEEP}개)" | tee -a "${LOG_FILE}"
else
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] ERROR: 백업 실패 — 위 로그를 확인하세요." | tee -a "${LOG_FILE}"
  exit 1
fi
