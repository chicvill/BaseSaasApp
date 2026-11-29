"""
apps/equip_rent/equip_lessee/app.py — 임차 회사(건설사) 콘솔 (`BaseSaaSApp`).

한 건설사 계정에서 여러 현장·여러 장비의 계약·가동일지·월별 합산 청구액을 한눈에 확인하고,
반납 정산(출고 vs 반납 사진 비교)을 처리한다.
"""
from fastapi import APIRouter

from core import BaseSaaSApp
from apps.equip_rent._equip_core import LesseeCompany, OperationLog, WorkSite, ensure_seeded
from .api import api_router as router


class EquipLesseeApp(BaseSaaSApp):
    app_id = "equip_lessee"
    app_name = "EquipRent 건설사 콘솔"
    icon = "👷"
    category = "business"
    description = "건설사 전용: 현장별 다중 임차 장비 대시보드, 가동일지, 월별 합산 청구액, 반납 정산(출고 vs 반납 사진 비교)."
    version = "1.0.0"
    features = [
        "복수 현장 · 복수 장비 동시 임차 대시보드",
        "장비별 가동일지 (우천·현장대기 사유)",
        "회사·현장 단위 월별 합산 청구액",
        "반납 정산: 출고 vs 반납 사진 SHA-256 비교",
    ]
    order = 33

    def get_router(self) -> APIRouter:
        return router

    def on_startup(self) -> None:
        ensure_seeded()

    def health_check(self):
        return {"lessees": LesseeCompany.count(), "sites": WorkSite.count(), "oplogs": OperationLog.count()}


app_instance = EquipLesseeApp()
