"""
apps/equip_rent/equip_portal/app.py — EquipRent 공개 장비 탐색 포털 (`BaseSaaSApp`).

장비 유형·톤수·지역 검색, 사양·표준 임대조건서 PDF, 회사 계정(임대사/건설사) 로그인·등록, Network-First PWA.
"""
from fastapi import APIRouter

from core import BaseSaaSApp
from apps.equip_rent._equip_core import EquipContract, Equipment, ensure_seeded, pool
from .api import router


class EquipPortalApp(BaseSaaSApp):
    app_id = "equip_portal"
    app_name = "EquipRent 건설장비 직거래 포털"
    icon = "🏗️"
    category = "business"
    description = "임대인과 직접, 수수료 없이 계약하세요 — 크레인·굴착기·지게차·펌프카·고소작업대 등 건설장비 탐색과 표준 임대조건서 PDF."
    version = "1.0.0"
    features = [
        "장비 유형·톤수·지역 검색 필터",
        "건설기계 사양·보험·검사·단가 표준 임대조건서 PDF",
        "임대사·건설사 회사 계정(사업자번호 + PIN)",
        "Network-First PWA/TWA",
    ]
    order = 30

    def get_router(self) -> APIRouter:
        return router

    def on_startup(self) -> None:
        ensure_seeded()

    def health_check(self):
        return {"engine": f"JSON Data Pool ({pool().pool_dir})", "equipment": Equipment.count(),
                "available": Equipment.count(status="AVAILABLE"), "active_contracts": EquipContract.count(status="ACTIVE")}


app_instance = EquipPortalApp()
