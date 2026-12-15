"""
apps/mqnet_promo/backend/api.py — MQnet 스마트 SaaS 쇼케이스 REST API 라우터.

모든 엔드포인트는 /api/mqnet_promo 아래로 자동 마운트됩니다.
"""
from typing import Any, Dict
from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, Field

from . import domain

router = APIRouter(tags=["MQnetPromo"])


class RecommendReq(BaseModel):
    persona: str = Field(..., description="tenant | landlord | shop_owner | general")
    goal: str = Field("safe_contract", description="safe_contract | asset_automation | unmanned_store | ai_fun")


class InquiryReq(BaseModel):
    name: str = Field(..., description="문의자 성명 또는 상호")
    contact: str = Field(..., description="회신 연락처")
    interest_category: str = Field("rent3", description="관심 분야")
    message: str = Field(..., description="문의 내용")


class StatEventReq(BaseModel):
    event: str = Field(..., description="통계 이벤트 키")


def _client_ip(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        return xff.split(",")[0].strip()
    return (request.client.host if request.client else "") or "anon"


@router.get("/showcase")
def get_showcase(category: str = Query("all")) -> Dict[str, Any]:
    """Rent3 대표 주력 하이라이트 및 MQnet 합법 SaaS 쇼케이스 카탈로그를 반환한다."""
    return domain.get_showcase_payload(category)


@router.post("/recommend")
def post_recommend(req: RecommendReq) -> Dict[str, Any]:
    """방문자 유형/목적에 맞는 MQnet 앱 조합을 추천한다."""
    res = domain.recommend_apps(req.persona, req.goal)
    domain.increment_stat("recommend_use")
    return res


@router.post("/inquiry")
def post_inquiry(req: InquiryReq, request: Request) -> Dict[str, Any]:
    """도입 및 제휴 문의를 접수한다."""
    return domain.submit_inquiry(
        req.name,
        req.contact,
        req.interest_category,
        req.message,
        client_key=_client_ip(request),
    )


@router.post("/stats/event")
def post_stat_event(req: StatEventReq) -> Dict[str, Any]:
    count = domain.increment_stat(req.event)
    return {"success": True, "event": req.event, "count": count}
