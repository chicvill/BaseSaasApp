"""
apps/equip_rent/equip_contract/app.py — 채팅 기반 건설기계 스마트 전자계약 앱 (`BaseSaaSApp`).

Step 0~5: 연결 → 적격·안전 확인 → 출고 전 점검(사진 SHA-256) → 공정위 제10059호 표준계약서(4방향 스크롤 모달) 동의
→ 전자서명 → 현장 인도. 체결 시 EquipContract 원장 생성 + Equipment.status = DEPLOYED.
"""
from fastapi import APIRouter

from core import BaseSaaSApp
from apps.equip_rent._equip_core import EquipCoSignSession, EquipContract, ensure_seeded
from .api import router


class EquipContractApp(BaseSaaSApp):
    app_id = "equip_contract"
    app_name = "EquipRent 건설기계 스마트 전자계약"
    icon = "🤝"
    category = "business"
    description = "임대사·건설사가 채팅창에서 건설기계 적격 확인, 출고 점검 사진 봉인, 공정위 제10059호 표준계약서 동의, 전자서명, 현장 인도까지 완결."
    version = "1.0.0"
    features = [
        "6자리 초대 코드 · 실시간 채팅 미러링",
        "등록원부·정기검사·의무보험·지급보증 적격 확인",
        "출고 전 사진 최대 12장 SHA-256 봉인",
        "공정위 제10059호 4방향 스크롤 표준계약서 · 조건 변경 시 재동의 잠금",
        "자필 전자서명 SHA-256 봉인 · 체결 즉시 장부 개설",
    ]
    order = 31

    def get_router(self) -> APIRouter:
        return router

    def on_startup(self) -> None:
        ensure_seeded()

    def health_check(self):
        return {"active_sessions": EquipCoSignSession.count(status="IN_PROGRESS"), "contracts": EquipContract.count()}


app_instance = EquipContractApp()
