"""
apps/equip_rent/equip_lessor/app.py — 임대 회사(장비 보유사) 콘솔 (`BaseSaaSApp`).

보유 장비 관리 · 가동 현황 · 현장/건설사별 필터 · 장비별 월 마감 청구 · FIFO 수납 · 체불 경보·지연이자 · 홈택스 CSV.
"""
from fastapi import APIRouter

from core import BaseSaaSApp
from apps.equip_rent._equip_core import EquipBill, Equipment, LessorCompany, ensure_seeded
from .api import api_router as router


class EquipLessorApp(BaseSaaSApp):
    app_id = "equip_lessor"
    app_name = "EquipRent 임대사 콘솔"
    icon = "🚜"
    category = "business"
    description = "장비 보유사 전용: 보유 장비 가동 현황, 다중 현장 수납장부(FIFO), 지급기한 초과 체불 경보·지연이자, 회사별 합산 전자세금계산서."
    version = "1.0.0"
    features = [
        "보유 장비 등록·상태 관리 (AVAILABLE·RESERVED·DEPLOYED·MAINTENANCE)",
        "건설사·현장별 계약 필터",
        "월대/일대/초과가동 월 마감 청구",
        "FIFO 수납 매칭 · 체불 경보 · 지연이자 자동 계산",
        "회사별 합산 홈택스 일괄발행 CSV",
    ]
    order = 32

    def get_router(self) -> APIRouter:
        return router

    def on_startup(self) -> None:
        ensure_seeded()

    def health_check(self):
        return {"lessors": LessorCompany.count(), "equipment": Equipment.count(), "bills": EquipBill.count()}


app_instance = EquipLessorApp()
