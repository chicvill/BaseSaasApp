"""
apps/mqnet_promo/app.py — MQnet 스마트 SaaS 쇼케이스 & 홍보 허브 앱 정의서.
게이트웨이가 이 파일 하나만 보고 /mqnet_promo/ 및 /api/mqnet_promo/ 로 자동 마운트합니다.
"""
from fastapi import APIRouter
from core import BaseSaaSApp
from .backend import domain
from .backend.api import router


class MQnetPromoApp(BaseSaaSApp):
    app_id = "mqnet_promo"
    app_name = "MQnet 스마트 SaaS 쇼케이스"
    icon = "🌐"
    category = "portal"
    description = (
        "Rent3 스마트 직거래 임대차를 대표 주력으로 부동산 세무, 무인매장 운영 SaaS, "
        "생활 AI 관상·얼굴분석까지 MQnet 통합 플랫폼을 한눈에 체험하는 공식 쇼케이스입니다."
    )
    version = "1.0.0"
    features = [
        "Rent3 대표 주력 체험관",
        "맞춤형 앱 5초 추천 위저드",
        "부동산·무인매장·AI 쇼케이스",
        "도입·제휴 간편 문의",
        "PWA 설치 & 카톡 공유",
    ]
    subdomains = ["mqnet.localhost", "showcase.localhost"]
    order = 12

    def get_router(self) -> APIRouter:
        return router

    def on_startup(self) -> None:
        domain.seed()

    def health_check(self):
        return {
            "status": "HEALTHY",
            "showcase_count": len(domain.get_showcase_payload()["apps"]),
            "stats": domain.get_stats_summary(),
        }


app_instance = MQnetPromoApp()
