"""
apps/rent3_promo/app.py — 임대차 안심 허브 · Rent3 홍보 및 무료 유틸리티 앱 정의서.
게이트웨이가 이 파일 하나만 보고 /rent3_promo/ 및 /api/rent3_promo/ 로 자동 마운트합니다.
"""
from fastapi import APIRouter
from core import BaseSaaSApp
from .backend import domain
from .backend.api import router


class Rent3PromoApp(BaseSaaSApp):
    app_id = "rent3_promo"
    app_name = "임대차 안심 허브 · Rent3"
    icon = "🛡️"
    category = "business"
    description = (
        "무료 AI 등기부 위험 진단, 임대차 3종 계산기, 임대차보호법·입주 가이드, "
        "전세사기 예방 게임·AI 관상/얼굴분석 연결 및 Rent3 직거래 체험을 한곳에서 제공합니다."
    )
    version = "1.0.0"
    features = [
        "무료 AI 등기부등본 위험 진단",
        "임대차 3종 계산기 (5%·전월세·월세환급)",
        "계약 체크리스트 · 임대차보호법 · 입주 가이드",
        "OX 퀴즈 · 미니게임 · AI 관상/얼굴분석",
        "Rent3 직거래 · 비대면 연장계약 시현",
    ]
    subdomains = ["guide.localhost", "promo.localhost"]
    order = 15

    def get_router(self) -> APIRouter:
        return router

    def on_startup(self) -> None:
        domain.seed()

    def health_check(self):
        return {
            "status": "HEALTHY",
            "stats": domain.get_stats_summary(),
        }


app_instance = Rent3PromoApp()
