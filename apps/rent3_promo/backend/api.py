"""
apps/rent3_promo/backend/api.py — 임대차 안심 허브 REST API 라우터.

모든 엔드포인트는 /api/rent3_promo 아래로 자동 마운트됩니다.
바이럴 유입 목적이므로 비로그인 상태에서 바로 사용할 수 있습니다.
"""
from typing import Any, Dict
from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from . import domain

router = APIRouter(tags=["Rent3Promo"])


class Renewal5PctReq(BaseModel):
    deposit: int = Field(0, ge=0, description="현재 보증금 (원)")
    monthly_rent: int = Field(0, ge=0, description="현재 월세 (원)")
    conversion_rate_pct: float = Field(4.5, ge=0.5, le=15.0, description="전월세 전환율 (%)")


class ConversionReq(BaseModel):
    mode: str = Field(..., description="deposit_to_rent 또는 rent_to_deposit")
    amount_won: int = Field(..., gt=0, description="전환할 보증금 또는 월세 금액 (원)")
    rate_pct: float = Field(4.5, ge=0.5, le=15.0, description="전월세 전환율 (%)")


class TaxCreditReq(BaseModel):
    annual_salary: int = Field(..., ge=0, description="연 총급여 (원)")
    monthly_rent: int = Field(..., ge=0, description="월세 (원)")
    months: int = Field(12, ge=1, le=12, description="연간 월세 납부 개월 수")
    is_homeless_head: bool = Field(True, description="무주택 세대주 여부")


class RegistryDiagnoseReq(BaseModel):
    data_url: str = Field(..., description="base64 data URL (PDF/JPG/PNG/WEBP)")
    deposit: int = Field(0, ge=0, description="예정 보증금 (원)")
    property_value: int = Field(0, ge=0, description="건물 추정 시세/가치 (원)")
    lessor_name: str = Field("", description="계약 예정 임대인 성명(선택)")
    agreed_disclaimer: bool = Field(False, description="참고용 안내 및 파일 비저장 동의")


class BuildingDiagnoseReq(BaseModel):
    data_url: str = Field(..., description="base64 data URL (PDF/JPG/PNG/WEBP)")
    lessor_name: str = Field("", description="계약 예정 임대인 성명(선택)")
    intended_use: str = Field("residential", description="residential | commercial")
    agreed_disclaimer: bool = Field(False, description="참고용 안내 및 파일 비저장 동의")


class StatEventReq(BaseModel):
    event: str = Field(..., description="통계 이벤트 키")


def _client_ip(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        return xff.split(",")[0].strip()
    return (request.client.host if request.client else "") or "anon"


@router.get("/guides")
def get_guides() -> Dict[str, Any]:
    """체크리스트·임대차보호법·입주가이드·퀴즈·시현 데이터를 반환한다."""
    return domain.get_guides_payload()


@router.post("/calc/renewal-5pct")
def post_calc_renewal_5pct(req: Renewal5PctReq) -> Dict[str, Any]:
    res = domain.calc_renewal_5pct(req.deposit, req.monthly_rent, req.conversion_rate_pct)
    domain.increment_stat("calc_use")
    return res


@router.post("/calc/conversion")
def post_calc_conversion(req: ConversionReq) -> Dict[str, Any]:
    res = domain.calc_jeonse_monthly_conversion(req.mode, req.amount_won, req.rate_pct)
    domain.increment_stat("calc_use")
    return res


@router.post("/calc/tax-credit")
def post_calc_tax_credit(req: TaxCreditReq) -> Dict[str, Any]:
    res = domain.calc_rent_tax_credit(req.annual_salary, req.monthly_rent, req.months, req.is_homeless_head)
    domain.increment_stat("calc_use")
    return res


@router.post("/ai-registry-diagnose")
def post_ai_registry_diagnose(req: RegistryDiagnoseReq, request: Request) -> Dict[str, Any]:
    """무료 AI 등기부등본 위험 진단 (동기 def 라우트: registry_ai.read_registry 의 asyncio.run 호환)."""
    return domain.diagnose_registry_free(
        req.data_url,
        deposit=req.deposit,
        property_value=req.property_value,
        lessor_name=req.lessor_name,
        agreed_disclaimer=req.agreed_disclaimer,
        client_key=_client_ip(request),
    )


@router.post("/ai-building-diagnose")
def post_ai_building_diagnose(req: BuildingDiagnoseReq, request: Request) -> Dict[str, Any]:
    """무료 AI 건축물대장 위험 진단 (동기 def 라우트: asyncio.run 호환)."""
    return domain.diagnose_building_ledger_free(
        req.data_url,
        lessor_name=req.lessor_name,
        intended_use=req.intended_use,
        agreed_disclaimer=req.agreed_disclaimer,
        client_key=_client_ip(request),
    )


@router.post("/stats/event")
def post_stat_event(req: StatEventReq) -> Dict[str, Any]:
    count = domain.increment_stat(req.event)
    return {"success": True, "event": req.event, "count": count}
