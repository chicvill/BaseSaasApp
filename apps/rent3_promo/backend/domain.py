"""
apps/rent3_promo/backend/domain.py — 임대차 안심 허브 · Rent3 홍보/유틸 도메인 엔진.

포함 기능:
  1. 임대차 3종 계산기 (5% 상한제, 전·월세 전환율, 연말정산 월세 세액공제)
  2. 무료 AI 등기부등본 위험 진단 래퍼 (기존 apps/rent_dist/_rent3_core/registry_ai.py 재사용 + IP 시간당 제한 + 디스크 비저장)
  3. 임대차 계약 체크리스트 / 주택임대차보호법 핵심 7조 / 입주 후 행정조치 / OX 퀴즈 / Rent3 체험 시현 시나리오
  4. 익명 이용 통계 카운터 (Kernel Obj 기반)
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import threading
import time
from datetime import date, datetime
from typing import Any, Dict, List, Optional

from core import DomainError, Obj
from shared.ai.gemini_client import GeminiClient, clean_json_markdown
from apps.rent_dist._rent3_core import registry_ai

ALLOWED_STAT_KEYS = {
    "ai_diagnose",
    "ai_building_diagnose",
    "calc_use",
    "quiz_complete",
    "game_play",
    "demo_step",
    "share_click",
    "rent3_click",
}

_RATE_LOCK = threading.Lock()
_AI_CALL_LOG: Dict[str, List[float]] = {}
_RATE_WINDOW_SECONDS = 3600


class PromoStat(Obj):
    """홍보 허브 익명 사용 통계(개인정보/문서 미저장)."""
    namespace = "rent3_promo"
    label = "홍보 허브 통계"

    stat_name: str = ""
    hits: int = 0
    updated_at: str = ""


def _hourly_limit() -> int:
    try:
        return max(1, int(os.getenv("RENT3_PROMO_AI_HOURLY_LIMIT", "5")))
    except ValueError:
        return 5


def reset_rate_limit_for_test() -> None:
    """테스트 격리를 위해 메모리 레이트 제한 기록을 비운다."""
    with _RATE_LOCK:
        _AI_CALL_LOG.clear()


def increment_stat(key: str, amount: int = 1) -> int:
    """허용된 통계 키 카운터를 1 증가시키고 누적값을 반환한다."""
    if key not in ALLOWED_STAT_KEYS:
        raise DomainError(f"지원하지 않는 통계 항목입니다: {key}")
    step = max(1, int(amount))
    now_iso = datetime.now().isoformat(timespec="seconds")
    for item in PromoStat.all():
        if item.stat_name == key:
            item.hits = int(item.hits or 0) + step
            item.updated_at = now_iso
            item.save("increment")
            return item.hits
    created = PromoStat(stat_name=key, hits=step, updated_at=now_iso).save("created")
    return created.hits


def seed() -> None:
    """기본 통계 엔트리가 없으면 초기화한다."""
    existing = {s.stat_name for s in PromoStat.all()}
    now_iso = datetime.now().isoformat(timespec="seconds")
    for k in sorted(ALLOWED_STAT_KEYS):
        if k not in existing:
            PromoStat(stat_name=k, hits=0, updated_at=now_iso).save("seed")


def get_stats_summary() -> Dict[str, int]:
    """모든 통계 카운터를 dict 로 반환한다."""
    summary = {k: 0 for k in sorted(ALLOWED_STAT_KEYS)}
    for item in PromoStat.all():
        if item.stat_name in summary:
            summary[item.stat_name] = int(item.hits or 0)
    return summary


# ── 1. 임대차 3종 계산기 ──────────────────────────────────────────────────────────

def _validate_rate(rate_pct: float) -> float:
    try:
        r = float(rate_pct)
    except (TypeError, ValueError):
        raise DomainError("전환율은 숫자로 입력해 주세요.")
    if r < 0.5 or r > 15.0:
        raise DomainError("전월세 전환율은 0.5% ~ 15.0% 사이로 입력해 주세요.")
    return round(r, 2)


def calc_renewal_5pct(
    deposit: int,
    monthly_rent: int,
    conversion_rate_pct: float = 4.5,
) -> Dict[str, Any]:
    """계약갱신청구권 행사 시 보증금·월세 5% 상한 및 보증금↔월세 조정 대안을 계산한다."""
    dep = int(deposit or 0)
    rent = int(monthly_rent or 0)
    if dep < 0 or rent < 0:
        raise DomainError("보증금과 월세는 0원 이상이어야 합니다.")
    if dep == 0 and rent == 0:
        raise DomainError("현재 보증금 또는 월세 중 하나 이상을 0원보다 크게 입력해 주세요.")
    rate = _validate_rate(conversion_rate_pct)
    rate_dec = rate / 100.0

    max_dep = int(dep * 1.05)
    max_rent = int(rent * 1.05)
    dep_inc = max_dep - dep
    rent_inc = max_rent - rent

    # 대안 B: 보증금 동결, 보증금 5% 인상분을 법정 전환율로 월세에 가산
    rent_only_monthly = rent + rent_inc + round(dep_inc * rate_dec / 12.0)
    # 대안 C: 월세 동결, 월세 5% 인상분을 보증금으로 환산 가산
    dep_only_deposit = dep + dep_inc + round(rent_inc * 12.0 / rate_dec)

    return {
        "input": {"deposit": dep, "monthly_rent": rent, "conversion_rate_pct": rate},
        "option_proportional": {
            "label": "각각 5%씩 인상",
            "deposit": max_dep,
            "monthly_rent": max_rent,
            "deposit_increase": dep_inc,
            "monthly_rent_increase": rent_inc,
        },
        "option_rent_only": {
            "label": "보증금 동결 · 월세로만 5% 반영",
            "deposit": dep,
            "monthly_rent": rent_only_monthly,
            "monthly_rent_increase": rent_only_monthly - rent,
        },
        "option_deposit_only": {
            "label": "월세 동결 · 보증금으로만 5% 반영",
            "deposit": dep_only_deposit,
            "monthly_rent": rent,
            "deposit_increase": dep_only_deposit - dep,
        },
        "legal_note": (
            f"주택임대차보호법 제7조(차임 등의 증감청구권)에 따라 갱신 시 증액은 5%를 초과할 수 없으며, "
            f"증액 후 1년 이내에는 재증액할 수 없습니다. (적용 전환율 연 {rate:.2f}%)"
        ),
    }


def calc_jeonse_monthly_conversion(
    mode: str,
    amount_won: int,
    rate_pct: float = 4.5,
) -> Dict[str, Any]:
    """보증금 증감액과 월세 증감액을 전환율 기준으로 상호 환산한다."""
    if mode not in ("deposit_to_rent", "rent_to_deposit"):
        raise DomainError("전환 방식(mode)은 'deposit_to_rent' 또는 'rent_to_deposit' 이어야 합니다.")
    amt = int(amount_won or 0)
    if amt <= 0:
        raise DomainError("전환할 금액은 1원 이상 입력해 주세요.")
    rate = _validate_rate(rate_pct)
    rate_dec = rate / 100.0

    if mode == "deposit_to_rent":
        converted = round(amt * rate_dec / 12.0)
        summary = f"보증금 {amt:,}원을 줄이면 월세 약 {converted:,}원 인상 수준입니다 (연 {rate:.2f}% 기준)."
    else:
        converted = round(amt * 12.0 / rate_dec)
        summary = f"월세 {amt:,}원을 줄이려면 보증금 약 {converted:,}원 증액 수준입니다 (연 {rate:.2f}% 기준)."

    return {
        "mode": mode,
        "amount_won": amt,
        "rate_pct": rate,
        "converted_won": converted,
        "summary": summary,
        "legal_note": "주택임대차보호법 시행령상 법정 전월세 전환율 상한은 '연 10%'와 '한국은행 기준금리 + 2%p' 중 낮은 비율입니다.",
    }


def calc_rent_tax_credit(
    annual_salary: int,
    monthly_rent: int,
    months: int = 12,
    is_homeless_head: bool = True,
) -> Dict[str, Any]:
    """연말정산 월세 세액공제 예상 환급액을 계산한다 (총급여 8,000만 원 이하, 연 1,000만 원 한도)."""
    salary = int(annual_salary or 0)
    rent = int(monthly_rent or 0)
    m = int(months or 0)
    if salary < 0 or rent < 0:
        raise DomainError("총급여와 월세는 0원 이상이어야 합니다.")
    if m < 1 or m > 12:
        raise DomainError("납부 개월 수는 1~12개월 사이로 입력해 주세요.")

    annual_paid = rent * m
    recognized = min(annual_paid, 10_000_000)

    if not is_homeless_head:
        eligible = False
        rate_pct = 0
        reason = "무주택 세대주(또는 일정 요건의 세대원)만 월세 세액공제를 받을 수 있습니다."
    elif salary > 80_000_000:
        eligible = False
        rate_pct = 0
        reason = "총급여 8,000만 원 초과는 세액공제 대상에서 제외됩니다. 대신 국세청 현금영수증 소득공제를 신청할 수 있습니다."
    elif salary <= 55_000_000:
        eligible = True
        rate_pct = 17
        reason = "총급여 5,500만 원 이하 구간이므로 17% 세액공제율이 적용됩니다."
    else:
        eligible = True
        rate_pct = 15
        reason = "총급여 5,500만 원 초과 ~ 8,000만 원 이하 구간이므로 15% 세액공제율이 적용됩니다."

    estimated_refund = round(recognized * (rate_pct / 100.0)) if eligible else 0

    return {
        "eligible": eligible,
        "annual_salary": salary,
        "monthly_rent": rent,
        "months": m,
        "is_homeless_head": bool(is_homeless_head),
        "annual_rent_paid": annual_paid,
        "recognized_rent": recognized,
        "credit_rate_pct": rate_pct,
        "estimated_refund": estimated_refund,
        "reason": reason,
        "requirements_note": "국민주택규모(85㎡ 이하) 또는 기준시가 4억 원 이하 주택 + 전입신고 완료 + 임대차계약서·계좌이체 증빙이 필요합니다.",
    }


# ── 2. 무료 AI 등기부등본 위험 진단기 ──────────────────────────────────────────────

def _consume_ai_quota(client_key: str) -> int:
    limit = _hourly_limit()
    now = time.time()
    cutoff = now - _RATE_WINDOW_SECONDS
    with _RATE_LOCK:
        stamps = [t for t in _AI_CALL_LOG.get(client_key, []) if t > cutoff]
        if len(stamps) >= limit:
            raise DomainError(
                f"무료 AI 등기부 진단은 시간당 최대 {limit}회까지 이용할 수 있습니다.",
                hint="잠시 후 다시 시도하시거나 Rent3 매물 상세 페이지의 등기 클린을 이용해 주세요.",
            )
        stamps.append(now)
        _AI_CALL_LOG[client_key] = stamps
        return max(0, limit - len(stamps))


def diagnose_registry_free(
    data_url: str,
    *,
    deposit: int = 0,
    property_value: int = 0,
    lessor_name: str = "",
    agreed_disclaimer: bool = False,
    client_key: str = "anon",
    bypass_rate_limit: bool = False,
) -> Dict[str, Any]:
    """업로드된 등기부등본을 메모리에서만 디코딩해 AI 위험도를 진단하고 즉시 폐기한다."""
    if not agreed_disclaimer:
        raise DomainError(
            "참고용 안내 및 개인정보 비저장 동의에 체크해 주세요.",
            hint="업로드한 파일은 서버에 저장되지 않고 분석 직후 메모리에서 즉시 폐기됩니다.",
        )

    binary, mime = registry_ai.decode_data_url(data_url)

    if bypass_rate_limit:
        remaining = _hourly_limit()
    else:
        remaining = _consume_ai_quota(client_key or "anon")

    dep = max(0, int(deposit or 0))
    val = max(0, int(property_value or 0))
    lessors = [lessor_name.strip()] if (lessor_name or "").strip() else []

    res = registry_ai.analyze(
        binary,
        mime,
        lessor_names=lessors,
        deposit=dep,
        property_value=val,
    )
    if res.get("status") != "ok":
        raise DomainError(
            res.get("message") or "AI 등기부 분석을 완료하지 못했습니다.",
            hint="글자가 선명한 인터넷등기소 PDF 원본이나 고해상도 사진으로 다시 시도해 주세요.",
        )

    ex = res["extracted"] or {}
    risks = res["risks"] or []

    levels = {r.get("level") for r in risks}
    if "high" in levels:
        grade = "DANGER"
        grade_label = "위험 신호 감지 — 계약 보류 및 정밀 확인 필요"
    elif "caution" in levels:
        grade = "CAUTION"
        grade_label = "주의 항목 있음 — 특약 및 원본 대조 필수"
    else:
        grade = "SAFE"
        grade_label = "특이 위험 없음 — 잔금 당일 재확인 권장"

    ltv_pct = None
    if val > 0:
        ltv_pct = round(((int(ex.get("mortgage_total") or 0) + dep) / val) * 100.0, 1)

    increment_stat("ai_diagnose")

    return {
        "status": "ok",
        "grade": grade,
        "grade_label": grade_label,
        "ltv_pct": ltv_pct,
        "deposit": dep,
        "property_value": val,
        "extracted": ex,
        "risks": risks,
        "plain_summary": res.get("plain_summary") or "",
        "analyzed_at": res.get("analyzed_at") or datetime.now().isoformat(timespec="seconds"),
        "remaining_quota": remaining,
        "privacy_notice": "업로드하신 등기부등본 파일은 서버에 저장되지 않으며, AI 분석 완료 즉시 메모리에서 폐기되었습니다.",
        "rent3_cta": {
            "title": "등기 클린 · 직거래 계약은 Rent3에서 0원으로",
            "subtitle": "당일 등기부 검증 + 표준 특약 + 비대면 전자계약 + 수납 관제까지 무료로 시작하세요.",
            "portal_url": "/rent3/",
            "lessor_url": "/rent3_lessor/",
        },
    }


# ── 2-B. 무료 AI 건축물대장 · 토지대장 위험 진단기 ──────────────────────────────────

BUILDING_LEDGER_PROMPT = """당신은 한국 건축물대장(총괄표제부, 일반건축물대장, 집합건축물대장 표제부·전유부) 및 토지대장(지적공부) 문서를 읽어 항목을 추출하는 도구입니다.
첨부된 문서를 읽고 아래 JSON 스키마로만 답하세요. 설명이나 마크다운 없이 순수 JSON만 출력합니다.

규칙:
- 문서에 적힌 내용만 옮기세요. 읽을 수 없거나 없는 값은 null 또는 빈 문자열로 두세요.
- 건축물대장이면 "document_type": "building_ledger", 토지대장(지목·면적·개별공시지가·토지소유자 표기)이면 "document_type": "land_ledger", 둘 다 아니면 "other"로 하세요.
- 건축물대장 상단·우측·변동사항란에 '위반건축물' 표기 또는 시정명령·무단증축·불법용도변경 등 위반 내역이 있으면 "is_violating_building": true 로 표시하세요.
- 면적과 공시지가 금액은 숫자만(콤마·원·㎡ 글자 제외). 평수로 환산하지 마세요.
- 날짜는 YYYY-MM-DD.

스키마:
{
  "document_type": "building_ledger" 또는 "land_ledger" 또는 "other",
  "readable": true 또는 false,
  "ledger_kind": "집합건축물대장(전유부)|집합건축물대장(표제부)|일반건축물대장|총괄표제부|토지대장|기타",
  "property_address": "소재지 / 대지위치 / 도로명주소",
  "building_name": "건물명(없으면 null)",
  "ho_name": "호명칭(예: 403호, 없으면 null)",
  "is_violating_building": true 또는 false,
  "violation_detail": "위반건축물 표기 또는 위반 내용 요약(없으면 null)",
  "main_use": "주용도(예: 단독주택(다가구주택), 공동주택(다세대주택), 업무시설(오피스텔), 제2종근린생활시설)",
  "unit_use": "전유부/해당 호실 용도(예: 다세대주택, 사무소, 근린생활시설, 없으면 null)",
  "housing_type": "다가구주택|다세대주택|연립주택|아파트|오피스텔|단독주택|근린생활시설|기타",
  "exclusive_area_sqm": 전유면적 숫자(㎡, 없으면 null),
  "approval_date": "사용승인일 YYYY-MM-DD(없으면 null)",
  "land_category": "토지대장 지목(예: 대, 전, 답, 임야, 잡종지, 없으면 null)",
  "land_area_sqm": 토지면적 숫자(㎡, 없으면 null),
  "official_land_price_per_sqm": 최신 개별공시지가 숫자(원/㎡, 없으면 null),
  "official_price_year": "개별공시지가 기준 연도(예: 2026, 없으면 null)",
  "owner_name": "소유자 성명(복수면 쉼표 구분, 없으면 null)",
  "owner_share": "소유자 지분(예: 1/2, 단독소유, 없으면 null)",
  "last_change_date": "최근 소유권 변동일자 YYYY-MM-DD(없으면 null)",
  "last_change_cause": "최근 변동원인(예: 매매, 소유권이전, 없으면 null)",
  "notes": "읽기 어려웠던 부분이나 특이사항(없으면 null)"
}"""


def _public_base_url() -> str:
    return os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")


def _gemini_client() -> GeminiClient:
    """테스트에서 가짜 클라이언트로 바꿔 끼울 수 있게 분리했다."""
    return GeminiClient()


def read_building_ledger(binary: bytes, mime: str) -> Dict[str, Any]:
    """Gemini 에 건축물대장/토지대장 문서를 보내 항목을 추출한다."""
    client = _gemini_client()
    if not client.is_available:
        return {
            "status": "unavailable",
            "raw": None,
            "message": client.last_error or "서버에 GEMINI_API_KEY가 설정되어 있지 않아 AI 문서 읽기를 쓸 수 없습니다.",
            "hint": "서버 환경변수(GEMINI_API_KEY)를 확인해 주세요.",
        }
    b64 = base64.b64encode(binary).decode("ascii")
    try:
        text = asyncio.run(client.generate_with_image(BUILDING_LEDGER_PROMPT, b64, mime_type=mime))
    except Exception as exc:
        return {
            "status": "failed",
            "raw": None,
            "message": f"AI 호출에 실패했습니다: {type(exc).__name__}",
            "hint": "잠시 후 다시 시도해 주세요.",
        }
    try:
        raw = json.loads(clean_json_markdown(text))
    except Exception:
        return {
            "status": "failed",
            "raw": None,
            "message": "AI 응답을 해석하지 못했습니다. 선명한 파일로 다시 시도해 주세요.",
            "hint": "글자가 선명한 사진이나 PDF로 다시 올려 주세요.",
        }
    if not isinstance(raw, dict) or raw.get("mock"):
        detail = (client.last_error or (raw.get("error_message") if isinstance(raw, dict) else "") or "").strip()
        lower = detail.lower()
        is_encrypted_or_bad_pdf = (mime == "application/pdf" and b"/Encrypt" in binary) or any(
            k in lower for k in ("400", "invalid_argument", "password", "encrypt", "document has no pages")
        )
        if is_encrypted_or_bad_pdf:
            return {
                "status": "failed",
                "raw": None,
                "message": "보안(암호화) 처리된 PDF 문서여서 AI가 직접 읽지 못했습니다.",
                "hint": "정부24·인터넷등기소 보안 PDF는 화면 캡처(JPG/PNG 사진)로 올리거나 크롬에서 [인쇄 → PDF로 저장]한 파일로 올려 주세요.",
            }
        return {
            "status": "unavailable",
            "raw": None,
            "message": detail or "AI 서비스를 쓸 수 없는 상태입니다(키 또는 쿼터). 잠시 후 다시 시도해 주세요.",
            "hint": "서버(Coolify)의 GEMINI_API_KEY 설정 또는 일일 무료 쿼터를 확인해 주세요.",
        }
    return {"status": "ok", "raw": raw, "message": "", "hint": ""}


def _to_float(val: Any) -> Optional[float]:
    if val in (None, ""):
        return None
    m = re.search(r"\d+(?:\.\d+)?", str(val).replace(",", ""))
    if not m:
        return None
    try:
        return round(float(m.group(0)), 2)
    except ValueError:
        return None


def _norm_owner_name(val: Any) -> str:
    return re.sub(r"\s+", "", re.sub(r"\([^)]*\)", "", str(val or "")))


def _parse_ymd(val: Any) -> Optional[date]:
    m = re.match(r"^\s*(\d{4})[-./](\d{1,2})[-./](\d{1,2})", str(val or ""))
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def _to_int_price(val: Any) -> Optional[int]:
    if val in (None, ""):
        return None
    cleaned = re.sub(r"[^\d.]", "", str(val).replace(",", ""))
    if not cleaned:
        return None
    try:
        num = int(round(float(cleaned)))
        return num if num > 0 else None
    except ValueError:
        return None


def normalize_building_ledger(raw: Dict[str, Any]) -> Dict[str, Any]:
    """AI 추출 건축물대장·토지대장 응답을 정규화하고 ㎡→평 및 공시지가 가액을 계산한다."""
    raw_type = str(raw.get("document_type") or "").strip()
    doc_type = raw_type if raw_type in ("building_ledger", "land_ledger") else "other"

    sqm = _to_float(raw.get("exclusive_area_sqm"))
    pyeong = round(sqm / 3.3058, 1) if sqm and sqm > 0 else None
    approval = _parse_ymd(raw.get("approval_date"))

    land_sqm = _to_float(raw.get("land_area_sqm"))
    land_pyeong = round(land_sqm / 3.3058, 1) if land_sqm and land_sqm > 0 else None
    land_price = _to_int_price(raw.get("official_land_price_per_sqm"))
    est_land_value = round(land_sqm * land_price) if (land_sqm and land_price) else None
    last_change = _parse_ymd(raw.get("last_change_date"))

    return {
        "document_type": doc_type,
        "readable": bool(raw.get("readable", True)),
        "ledger_kind": str(raw.get("ledger_kind") or "").strip(),
        "property_address": str(raw.get("property_address") or "").strip(),
        "building_name": str(raw.get("building_name") or "").strip(),
        "ho_name": str(raw.get("ho_name") or "").strip(),
        "is_violating_building": bool(raw.get("is_violating_building")),
        "violation_detail": str(raw.get("violation_detail") or "").strip(),
        "main_use": str(raw.get("main_use") or "").strip(),
        "unit_use": str(raw.get("unit_use") or "").strip(),
        "housing_type": str(raw.get("housing_type") or "").strip(),
        "exclusive_area_sqm": sqm,
        "exclusive_area_pyeong": pyeong,
        "approval_date": approval.isoformat() if approval else str(raw.get("approval_date") or "").strip(),
        "land_category": str(raw.get("land_category") or "").strip(),
        "land_area_sqm": land_sqm,
        "land_area_pyeong": land_pyeong,
        "official_land_price_per_sqm": land_price,
        "official_price_year": str(raw.get("official_price_year") or "").strip(),
        "estimated_land_value": est_land_value,
        "owner_name": str(raw.get("owner_name") or "").strip(),
        "owner_share": str(raw.get("owner_share") or "").strip(),
        "last_change_date": last_change.isoformat() if last_change else str(raw.get("last_change_date") or "").strip(),
        "last_change_cause": str(raw.get("last_change_cause") or "").strip(),
        "notes": str(raw.get("notes") or "").strip(),
    }


def _assess_land_risks(
    ex: Dict[str, Any],
    *,
    lessor_name: str,
    intended_use: str,
    today: date,
) -> List[Dict[str, str]]:
    risks: List[Dict[str, str]] = []
    if not ex["readable"]:
        risks.append({
            "level": "caution",
            "code": "UNREADABLE",
            "text": "일부 글자가 흐려 정확도가 떨어질 수 있습니다. 원본과 대조해 주세요.",
        })

    land_cat = ex["land_category"]
    if intended_use == "residential" and land_cat and land_cat not in ("대", "대지"):
        risks.append({
            "level": "caution",
            "code": "NON_RESIDENTIAL_LAND",
            "text": (
                f"지목이 '대(대지)'가 아닌 '{land_cat}'입니다. "
                "주거용 건물이 올라가 있다면 불법 용도변경·무허가 건물 여부를 건축물대장으로 반드시 확인하세요."
            ),
        })

    if ("/" in ex["owner_share"]) or ("," in ex["owner_name"]) or ("외" in ex["owner_name"]):
        risks.append({
            "level": "caution",
            "code": "SHARED_LAND_OWNER",
            "text": "토지가 공동소유(공유지분)로 보입니다. 계약 시 공유자 전원의 동의 여부를 확인하세요.",
        })

    if lessor_name.strip() and ex["owner_name"]:
        target = _norm_owner_name(lessor_name)
        owners = [_norm_owner_name(o) for o in ex["owner_name"].split(",") if o.strip()]
        if owners and target not in owners:
            risks.append({
                "level": "high",
                "code": "OWNER_MISMATCH",
                "text": f"토지대장 소유자({ex['owner_name']})가 입력하신 임대인({lessor_name})과 다릅니다. 건물 등기부등본과 소유자 일치 여부를 확인하세요.",
            })

    chg = _parse_ymd(ex["last_change_date"])
    if chg and 0 <= (today - chg).days <= 180:
        risks.append({
            "level": "caution",
            "code": "RECENT_LAND_TRANSFER",
            "text": f"최근 180일 이내({chg.isoformat()})에 토지 소유권 변동 이력이 있습니다. 계약 당사자와 실제 소유자 일치 여부를 확인하세요.",
        })

    risks.append({
        "level": "info",
        "code": "LAND_LEDGER_TIP",
        "text": "토지대장에는 '위반건축물' 여부와 호실 용도가 표시되지 않습니다. 주택 계약 시 정부24에서 '건축물대장'도 함께 무료 발급해 확인하세요.",
    })
    return risks


def assess_building_risks(
    ex: Dict[str, Any],
    *,
    lessor_name: str = "",
    intended_use: str = "residential",
    today: Optional[date] = None,
) -> List[Dict[str, str]]:
    """건축물대장·토지대장 추출 결과를 코드 기반 규칙으로 판정한다."""
    today = today or date.today()
    if ex["document_type"] == "land_ledger":
        return _assess_land_risks(ex, lessor_name=lessor_name, intended_use=intended_use, today=today)

    risks: List[Dict[str, str]] = []

    if ex["document_type"] != "building_ledger":
        risks.append({
            "level": "high",
            "code": "NOT_BUILDING_LEDGER",
            "text": "건축물대장 또는 토지대장이 아닌 문서로 보입니다. 정부24/세움터에서 발급한 문서를 올려 주세요.",
        })
        return risks

    if not ex["readable"]:
        risks.append({
            "level": "caution",
            "code": "UNREADABLE",
            "text": "일부 글자가 흐려 정확도가 떨어질 수 있습니다. 원본과 대조해 주세요.",
        })

    if ex["is_violating_building"]:
        detail = f" ({ex['violation_detail']})" if ex["violation_detail"] else ""
        risks.append({
            "level": "high",
            "code": "VIOLATING_BUILDING",
            "text": f"위반건축물 표기가 감지되었습니다{detail}. 전세대출과 전세보증금 반환보증 가입이 거절될 수 있으므로 계약을 보류하고 상세 원인을 확인하세요.",
        })

    combined_use = f"{ex['main_use']} {ex['unit_use']} {ex['housing_type']}"
    residential_keywords = ("주택", "아파트", "다세대", "다가구", "연립", "도시형")
    commercial_keywords = ("근린생활", "근생", "사무소", "소매점", "점포", "상가", "업무시설")

    if intended_use == "residential":
        unit_text = ex["unit_use"] or ex["main_use"]
        has_commercial = any(k in unit_text for k in commercial_keywords)
        has_residential = any(k in unit_text for k in residential_keywords)
        if has_commercial and not has_residential and "오피스텔" not in combined_use:
            risks.append({
                "level": "high",
                "code": "NON_RESIDENTIAL_USE",
                "text": (
                    f"호실/주용도가 '{unit_text}'(비주거용 근린생활시설 등)로 표기되어 있습니다. "
                    "실제 주거용으로 개조된 '불법 근생빌라'일 가능성이 있으며 전세대출·보증보험 거절 및 이행강제금 분쟁 위험이 큽니다."
                ),
            })

    if "다가구" in combined_use:
        risks.append({
            "level": "caution",
            "code": "DAGAGU_WARNING",
            "text": "다가구주택(단독주택 구분 미등기)으로 확인됩니다. 경매 시 건물 내 다른 모든 세입자의 선순위 보증금 합계가 내 보증금보다 앞설 수 있으므로 전입세대열람내역과 확정일자 현황을 반드시 확인하세요.",
        })

    if "오피스텔" in combined_use and intended_use == "residential":
        risks.append({
            "level": "caution",
            "code": "OFFICETEL_CHECK",
            "text": "오피스텔은 업무시설로 분류되지만 실제 주거 시 주택임대차보호법 적용을 받습니다. 계약 전 '주거용 전입신고 가능 및 보증보험 가입 협조' 특약을 꼭 확인하세요.",
        })

    if lessor_name.strip() and ex["owner_name"]:
        target = _norm_owner_name(lessor_name)
        owners = [_norm_owner_name(o) for o in ex["owner_name"].split(",") if o.strip()]
        if owners and target not in owners:
            risks.append({
                "level": "high",
                "code": "OWNER_MISMATCH",
                "text": f"건축물대장 소유자({ex['owner_name']})가 입력하신 임대인({lessor_name})과 다릅니다. 등기부등본과 위임장을 반드시 대조하세요.",
            })

    app_date = _parse_ymd(ex["approval_date"])
    if app_date and (today - app_date).days >= 365 * 30:
        years = (today - app_date).days // 365
        risks.append({
            "level": "info",
            "code": "OLD_BUILDING",
            "text": f"사용승인일({app_date.isoformat()}) 기준 약 {years}년 경과된 노후 건물입니다. 누수·배관·단열 및 수선책임 특약을 꼼꼼히 기재하세요.",
        })

    if not any(r["level"] in ("high", "caution") for r in risks):
        risks.append({
            "level": "info",
            "code": "NO_FLAG",
            "text": "AI가 읽은 범위에서 위반건축물이나 용도 위반 위험이 보이지 않습니다. 최종 계약 전 정부24 원본과 등기부등본을 함께 확인하세요.",
        })

    return risks


def _plain_building_summary(ex: Dict[str, Any], risks: List[Dict[str, str]]) -> str:
    if ex["document_type"] == "land_ledger":
        lines = [
            f"• 문서 종류: 토지대장 / 지목: {ex['land_category'] or '미확인'} / 소재지: {ex['property_address'] or '미확인'}",
        ]
        if ex["land_area_sqm"]:
            py = f" (약 {ex['land_area_pyeong']}평)" if ex["land_area_pyeong"] else ""
            lines.append(f"• 토지 면적: {ex['land_area_sqm']}㎡{py}")
        if ex["official_land_price_per_sqm"]:
            yr = f" ({ex['official_price_year']}년)" if ex["official_price_year"] else ""
            est = f" / 공시지가 기준 가액 약 {ex['estimated_land_value']:,}원" if ex["estimated_land_value"] else ""
            lines.append(f"• 개별공시지가{yr}: {ex['official_land_price_per_sqm']:,}원/㎡{est}")
        if ex["owner_name"]:
            sh = f" ({ex['owner_share']})" if ex["owner_share"] else ""
            lines.append(f"• 토지 소유자: {ex['owner_name']}{sh}")
        high_caution = [r["text"] for r in risks if r["level"] in ("high", "caution")]
        if high_caution:
            lines.append("• 핵심 점검 사항: " + " / ".join(high_caution))
        return "\n".join(lines)

    lines = [
        f"• 대장 종류: {ex['ledger_kind'] or '건축물대장'} / 용도: {ex['unit_use'] or ex['main_use'] or '미확인'}",
        f"• 위반건축물 표기: {'⚠️ 있음' if ex['is_violating_building'] else '✅ 없음'}",
    ]
    if ex["exclusive_area_sqm"]:
        py = f" (약 {ex['exclusive_area_pyeong']}평)" if ex["exclusive_area_pyeong"] else ""
        lines.append(f"• 전용면적: {ex['exclusive_area_sqm']}㎡{py}")
    if ex["approval_date"]:
        lines.append(f"• 사용승인일: {ex['approval_date']}")
    high_caution = [r["text"] for r in risks if r["level"] in ("high", "caution")]
    if high_caution:
        lines.append("• 핵심 점검 사항: " + " / ".join(high_caution))
    else:
        lines.append("• 특이 위반 신호가 발견되지 않았습니다.")
    return "\n".join(lines)


def diagnose_building_ledger_free(
    data_url: str,
    *,
    lessor_name: str = "",
    intended_use: str = "residential",
    agreed_disclaimer: bool = False,
    client_key: str = "anon",
    bypass_rate_limit: bool = False,
) -> Dict[str, Any]:
    """업로드된 건축물대장·토지대장을 메모리에서만 디코딩해 AI 위험도를 진단하고 즉시 폐기한다."""
    if not agreed_disclaimer:
        raise DomainError(
            "참고용 안내 및 개인정보 비저장 동의에 체크해 주세요.",
            hint="업로드한 파일은 서버에 저장되지 않고 분석 직후 메모리에서 즉시 폐기됩니다.",
        )

    use_kind = (intended_use or "residential").strip().lower()
    if use_kind not in ("residential", "commercial"):
        raise DomainError("계약 용도는 'residential'(주거용) 또는 'commercial'(상가·업무용) 이어야 합니다.")

    binary, mime = registry_ai.decode_data_url(data_url)

    if bypass_rate_limit:
        remaining = _hourly_limit()
    else:
        remaining = _consume_ai_quota(client_key or "anon")

    res = read_building_ledger(binary, mime)
    if res.get("status") != "ok":
        raise DomainError(
            res.get("message") or "AI 대장 분석을 완료하지 못했습니다.",
            hint=res.get("hint") or "정부24/세움터에서 발급한 선명한 PDF 또는 고해상도 사진으로 다시 시도해 주세요.",
        )

    ex = normalize_building_ledger(res["raw"] or {})
    risks = assess_building_risks(ex, lessor_name=lessor_name, intended_use=use_kind)

    levels = {r.get("level") for r in risks}
    if "high" in levels:
        grade = "DANGER"
        grade_label = "위반·용도·소유권 위험 감지 — 계약 전 정밀 확인 필수"
    elif "caution" in levels:
        grade = "CAUTION"
        grade_label = "주의 항목 있음 — 선순위·지목·특약 확인 권장"
    else:
        grade = "SAFE"
        grade_label = (
            "토지대장 특이 위험 없음 — 건축물대장·등기부 병행 확인 권장"
            if ex["document_type"] == "land_ledger"
            else "위반건축물·용도 이상 없음"
        )

    increment_stat("ai_building_diagnose")

    return {
        "status": "ok",
        "grade": grade,
        "grade_label": grade_label,
        "intended_use": use_kind,
        "extracted": ex,
        "risks": risks,
        "plain_summary": _plain_building_summary(ex, risks),
        "analyzed_at": datetime.now().isoformat(timespec="seconds"),
        "remaining_quota": remaining,
        "privacy_notice": "업로드하신 대장 파일은 서버에 저장되지 않으며, AI 분석 완료 즉시 메모리에서 폐기되었습니다.",
        "rent3_cta": {
            "title": "등기·대장 안심 계약은 Rent3에서 복비 0원으로",
            "subtitle": "당일 등기부 검증 + 표준 특약 + 비대면 전자계약 + 수납 관제까지 무료로 시작하세요.",
            "portal_url": "/rent3/",
            "lessor_url": "/rent3_lessor/",
        },
    }


# ── 3. 정적 법령·체크리스트·입주가이드·퀴즈·시현 데이터 ──────────────────────────────

CHECKLIST_STAGES: List[Dict[str, Any]] = [
    {
        "stage": "1단계 · 계약 전 권리분석",
        "items": [
            {"id": "pre_reg", "title": "등기부등본 직접 발급(열람)", "desc": "표제부(주소·면적), 갑구(소유자·압류·가압류·신탁), 을구(근저당 채권최고액) 확인"},
            {"id": "pre_ltv", "title": "선순위 채권 + 내 보증금 합계 계산", "desc": "(선순위 근저당 채권최고액 + 선순위 보증금 + 내 보증금)이 매매 시세의 70~80% 이하인지 점검"},
            {"id": "pre_bld", "title": "건축물대장 위반건축물 여부 확인", "desc": "근린생활시설(불법 용도변경)이나 위반건축물 표기가 있으면 전세대출·보증보험 거절 위험"},
            {"id": "pre_tax", "title": "임대인 미납 국세·지방세 열람 동의", "desc": "보증금 1,000만 원 초과 시 임대인 동의 하에 세무서·홈택스에서 체납 내역 확인 가능"},
        ],
    },
    {
        "stage": "2단계 · 현장 방문 시설 점검",
        "items": [
            {"id": "site_water", "title": "수압·배수·온수·보일러 작동 확인", "desc": "싱크대·세면대·샤워기 동시 틀어 수압과 배수 속도, 보일러 가동 상태 점검"},
            {"id": "site_mold", "title": "결로·누수·곰팡이 흔적 확인", "desc": "창틀 주변, 붙박이장 뒤, 천장 모서리 얼룩이나 도배 덧방 흔적 확인"},
            {"id": "site_opt", "title": "옵션 가전·도어락·창호 상태 기록", "desc": "에어컨·세탁기·냉장고 연식과 정상 작동 여부, 방충망·잠금장치 확인"},
            {"id": "site_env", "title": "채광·소음·주차·보안(CCTV) 확인", "desc": "낮과 밤 시간대 소음, 현관 공동비밀번호, 택배 보관 환경 점검"},
        ],
    },
    {
        "stage": "3단계 · 계약서 작성 및 특약",
        "items": [
            {"id": "ctr_id", "title": "등기부 소유자 = 신분증 = 계좌 예금주 일치 확인", "desc": "반드시 소유자 본인 명의 계좌로 계약금·잔금 이체(대리인 계약 시 위임장·인감증명서 필수)"},
            {"id": "ctr_loan", "title": "전세대출·보증보험 불가 시 계약금 반환 특약", "desc": "임대인·목적물 하자로 대출 또는 보증보험 거절 시 계약 해지 및 계약금 전액 반환 명시"},
            {"id": "ctr_ban", "title": "잔금 익일까지 권리변동 금지 특약", "desc": "임대인이 잔금일 다음 날까지 추가 근저당 설정·소유권 이전을 금지하고 위반 시 해지·배상 명시"},
            {"id": "ctr_fix", "title": "시설 수선·원상복구·관리비 포함 내역 명시", "desc": "노후 설비(보일러·누수 등) 임대인 부담, 소모품 임차인 부담 기준과 관리비 세부 항목 기재"},
        ],
    },
    {
        "stage": "4단계 · 잔금 송금 직전 최종 점검",
        "items": [
            {"id": "bal_reg", "title": "잔금 송금 10분 전 등기부등본 재발급", "desc": "계약일~잔금일 사이 신규 근저당·압류·신탁 설정 여부를 당일 열람본으로 최종 검증"},
            {"id": "bal_clear", "title": "기존 세입자 퇴거 및 말소 특약 이행 확인", "desc": "잔금과 동시에 선순위 대출 상환 시 영수증 수령 및 말소 접수 확인"},
            {"id": "bal_receipt", "title": "잔금 영수증 수령 및 도어락·열쇠 인수", "desc": "이체확인증 보관, 관리사무소 계량기 검침 정산, 도어락 비밀번호 즉시 변경"},
            {"id": "bal_move", "title": "당일 전입신고 + 확정일자 즉시 접수", "desc": "이사 당일 정부24 또는 주민센터에서 전입신고와 확정일자 동시 완료"},
        ],
    },
]

LAW_GUIDE_ARTICLES: List[Dict[str, str]] = [
    {
        "id": "art_1",
        "title": "1. 대항력 (제3조)",
        "badge": "전입신고 + 실제 거주",
        "summary": "주택의 인도와 주민등록(전입신고)을 마치면 그 다음 날 0시부터 제3자(새 집주인·경매 낙찰자)에게 임차권을 주장할 수 있습니다.",
        "tip": "잔금일 당일 오전/오후 중 전입신고를 마치더라도 효력은 '익일 0시'에 발생하므로, 잔금 익일까지 근저당 금지 특약이 필수입니다.",
    },
    {
        "id": "art_2",
        "title": "2. 확정일자 & 우선변제권 (제3조의2)",
        "badge": "경매 시 후순위보다 먼저 배당",
        "summary": "대항력 요건(전입신고+거주)에 더해 임대차계약서에 확정일자를 받으면 경매·공매 시 후순위 권리자보다 먼저 보증금을 배당받습니다.",
        "tip": "온라인 임대차 신고(전월세신고제)를 하면 확정일자가 자동으로 무료 부여되며, 주민센터·인터넷등기소에서도 즉시 받을 수 있습니다.",
    },
    {
        "id": "art_3",
        "title": "3. 최우선변제권 · 소액임차인 보호 (제8조)",
        "badge": "선순위 담보가 있어도 일정액 최우선 배당",
        "summary": "보증금이 지역별 소액임차인 기준 이하이고 경매개시결정 등기 전까지 대항력을 갖추면, 선순위 근저당보다 먼저 일정 금액을 보호받습니다.",
        "tip": "최우선변제 기준일은 '내 계약일'이 아니라 '최선순위 담보물권(근저당 등) 설정일' 기준이므로 구 버전 기준표까지 확인해야 안전합니다.",
    },
    {
        "id": "art_4",
        "title": "4. 계약갱신청구권 2+2년 (제6조의3)",
        "badge": "임차인 1회 연장 요구권",
        "summary": "임차인은 계약 만기 6개월 전~2개월 전 사이에 1회에 한하여 2년 계약 연장을 요구할 수 있으며, 임대인은 정당한 사유(실거주 등) 없이 거절할 수 없습니다.",
        "tip": "갱신 후 임차인은 중도 해지를 원할 때 언제든 통지할 수 있으며, 임대인이 통지를 받은 날부터 3개월이 지나면 효력이 발생합니다.",
    },
    {
        "id": "art_5",
        "title": "5. 묵시적 갱신 (제6조)",
        "badge": "쌍방 통지 없으면 동일 조건 2년 연장",
        "summary": "임대인은 만기 6~2개월 전, 임차인은 만기 2개월 전까지 조건 변경이나 해지 통지를 하지 않으면 기존 조건 그대로 2년 자동 연장됩니다.",
        "tip": "묵시적 갱신 상태에서는 임차인이 언제든 해지를 통지하고 3개월 뒤 보증금을 돌려받을 수 있습니다.",
    },
    {
        "id": "art_6",
        "title": "6. 임대료 5% 증액 상한 & 1년 제한 (제7조)",
        "badge": "증액은 5% 이내",
        "summary": "계약 존속 중이나 갱신청구권 행사 시 보증금·월세 증액은 약정 금액의 5%(1/20)를 넘을 수 없고, 증액 후 1년 안에는 다시 올릴 수 없습니다.",
        "tip": "보증금을 월세로 바꾸거나 월세를 보증금으로 바꿀 때는 시행령이 정한 법정 전환율 상한 이내로 환산해야 합니다.",
    },
    {
        "id": "art_7",
        "title": "7. 주택 임대차 계약 신고제 (부동산거래신고법)",
        "badge": "계약일로부터 30일 이내 의무",
        "summary": "보증금 6,000만 원 초과 또는 월세 30만 원 초과 주택 임대차 신규·변경·해제 계약은 체결일로부터 30일 이내 신고해야 합니다. 공인중개사 개입 없이 임대인·임차인 직거래 당사자가 직접(어느 한쪽이 계약서를 첨부해 단독 신고 가능) 신청할 수 있습니다.",
        "tip": "계약서 PDF·이미지를 첨부해 온라인 신고(rtms.molit.go.kr)하면 별도 수수료 없이 확정일자가 자동으로 부여됩니다.",
    },
]

POST_MOVEIN_STEPS: List[Dict[str, str]] = [
    {
        "timing": "D-Day (이사 당일)",
        "title": "1. 전입신고 & 확정일자",
        "desc": "정부24(gov.kr) 온라인 또는 관할 주민센터 방문. 전입신고 완료 후 다음 날 0시부터 대항력이 생깁니다.",
        "link_label": "정부24 전입신고 안내",
        "link_url": "https://www.gov.kr",
    },
    {
        "timing": "D-Day (이사 당일)",
        "title": "2. 입주 시설·계량기 사진 촬영 및 공유",
        "desc": "기존 흠집·결로·옵션 작동 상태와 전기·가스·수도 계량기 숫자를 날짜가 보이게 촬영해 임대인에게 문자로 공유해 두면 퇴실 시 분쟁을 예방합니다.",
        "link_label": "Rent3 입주 점검 시연 보기",
        "link_url": "#demo",
    },
    {
        "timing": "D-Day ~ D+3",
        "title": "3. 전기·도시가스·수도 명의변경 및 자동이체",
        "desc": "한전(국번없이 123), 지역 도시가스 고객센터, 상수도사업본부에서 전입 검침 정산 후 본인 명의로 변경하세요.",
        "link_label": "한전 사이버지점",
        "link_url": "https://online.kepco.co.kr",
    },
    {
        "timing": "D+30 이내",
        "title": "4. 주택 임대차 계약 신고 (전월세신고제 · 확정일자 자동 부여)",
        "desc": "보증금 6,000만 원 초과 또는 월세 30만 원 초과 계약은 체결일로부터 30일 이내 부동산거래관리시스템에서 신고하세요. 공인중개사 개입 없이 임대인·임차인 당사자가 직접(어느 한쪽이 계약서 첨부해 단독 신고 가능) 신고하면 확정일자가 무료로 자동 부여됩니다.",
        "link_label": "부동산거래관리시스템(RTMS) 신고",
        "link_url": "https://rtms.molit.go.kr",
    },
    {
        "timing": "계약기간 1/2 경과 전",
        "title": "5. 전세보증금 반환보증 가입 (HUG · HF · SGI)",
        "desc": "전입신고·확정일자 완료 후 반환보증 가입이 가능한 매물인지 확인하고 보증기간 절반이 지나기 전에 가입하면 보증금 미반환 리스크를 막을 수 있습니다.",
        "link_label": "HUG 주택도시보증공사",
        "link_url": "https://www.khug.or.kr",
    },
    {
        "timing": "매월 · 연말정산",
        "title": "6. 월세 현금영수증 / 연말정산 세액공제 챙기기",
        "desc": "계좌이체 내역과 임대차계약서를 모아두면 총급여 8,000만 원 이하 무주택 세대주(요건 충족 시)는 연 최대 1,000만 원 한도 15~17% 세액공제를 받습니다.",
        "link_label": "홈택스 현금영수증",
        "link_url": "https://www.hometax.go.kr",
    },
]

OX_QUIZ_ITEMS: List[Dict[str, Any]] = [
    {
        "q": "잔금 당일 오후에 전입신고를 마치면, 바로 그날 오후 2시부터 대항력이 발생한다.",
        "answer": False,
        "explain": "X! 전입신고와 주택 인도를 모두 마친 '다음 날 0시'부터 대항력이 발생합니다. 그래서 잔금 익일까지 근저당 설정 금지 특약이 중요합니다.",
    },
    {
        "q": "계약갱신청구권을 행사할 때 보증금이나 월세 증액은 직전 금액의 5%를 넘을 수 없다.",
        "answer": True,
        "explain": "O! 주택임대차보호법상 갱신청구권 행사 시 증액 상한은 5%이며, 증액 후 1년 이내에는 재증액이 불가합니다.",
    },
    {
        "q": "집주인 대신 공인중개사나 관리인 개인 계좌로 계약금을 보내도 등기부 소유자에게 법적 효력이 똑같다.",
        "answer": False,
        "explain": "X! 반드시 등기부상 소유자 본인 명의 계좌로 입금해야 안전하며, 부득이한 대리 계약 시 공증/인감증명서와 위임장 대조가 필수입니다.",
    },
    {
        "q": "주택 임대차 신고(전월세신고제)를 온라인으로 완료하면 확정일자도 자동으로 부여된다.",
        "answer": True,
        "explain": "O! 계약서 파일을 첨부해 임대차 신고를 완료하면 별도 수수료 없이 확정일자가 의제(자동) 부여됩니다.",
    },
    {
        "q": "총급여 5,000만 원인 무주택 세대주가 요건을 충족한 월세를 내면 연말정산 시 17% 세액공제를 받을 수 있다.",
        "answer": True,
        "explain": "O! 총급여 5,500만 원 이하 무주택 세대주는 연간 1,000만 원 한도로 17% 세액공제 대상이 됩니다.",
    },
    {
        "q": "묵시적 갱신으로 2년 연장된 경우, 임차인은 2년을 다 채우기 전에는 중도 해지를 요구할 수 없다.",
        "answer": False,
        "explain": "X! 묵시적 갱신 중에는 임차인이 언제든 해지 통지를 할 수 있고, 임대인이 통지를 받은 날부터 3개월 뒤 계약이 종료됩니다.",
    },
    {
        "q": "잔금 전 등기부등본에 '신탁' 등기가 되어 있다면 소유자가 아닌 신탁회사의 처분 동의나 원부 확인이 필요하다.",
        "answer": True,
        "explain": "O! 신탁 부동산은 소유권이 신탁사에 있으므로 수탁자(신탁사) 동의 없는 집주인 단독 계약은 무효가 되어 보증금을 잃을 수 있습니다.",
    },
    {
        "q": "소액임차인 최우선변제권 기준일은 내가 이사해 전입신고한 날짜만으로 결정된다.",
        "answer": False,
        "explain": "X! 건물에 설정된 최선순위 담보물권(근저당 등)의 설정 시점 기준표가 적용됩니다.",
    },
]

RENT3_DEMOS: Dict[str, Any] = {
    "new_contract": {
        "title": "신규 직거래 스마트 계약 (중개보수 0원)",
        "steps": [
            {"step": 1, "actor": "임차인", "title": "등기 클린 확인", "desc": "빈집 매물 상세에서 임대인이 올린 최신 등기부등본과 AI 요약(소유자·근저당)을 로그인 없이 즉시 확인합니다."},
            {"step": 2, "actor": "임차인", "title": "1분 간편 가계약 · 희망조건 제시", "desc": "입주 희망일과 시설 요청사항을 입력하고 표준 특약에 동의해 계약금 계좌를 안내받습니다."},
            {"step": 3, "actor": "임대인", "title": "입장 · 신분증·요청사항 승인", "desc": "임대인 관제 모달에서 임차인 신분증과 희망 조건을 확인하고 '수락 + 계약금 입금 확인'으로 세션을 활성화합니다."},
            {"step": 4, "actor": "임차인", "title": "잔금 당일 등기부 AI 재검증", "desc": "잔금 송금 직전 인터넷등기소 당일 등기부를 업로드하면 AI가 변동사항과 위험 여부를 자동 판독합니다."},
            {"step": 5, "actor": "쌍방", "title": "모바일 전자서명 & 자동 입주 개시", "desc": "서명 즉시 원본 계약서 PDF가 발급되고, 입주 안내 카드와 월세 자동 수납 장부가 열립니다."},
        ],
    },
    "renewal_contract": {
        "title": "비대면 연장 재계약 (카톡/문자 원클릭)",
        "steps": [
            {"step": 1, "actor": "임대인", "title": "만기 6~2개월 전 재계약 세션 개설", "desc": "호실 관리에서 기존 보증금·월세를 바탕으로 연장 조건(5% 이내)을 설정하고 비대면 연장 링크를 발송합니다."},
            {"step": 2, "actor": "임차인", "title": "비회원도 로그인 없이 링크 접속", "desc": "문자로 받은 전용 링크를 터치하면 바로 재계약 조건(임대조건·시설옵션)과 특약 화면이 열립니다."},
            {"step": 3, "actor": "임차인", "title": "신규 매물조건 확인 & 옵션 의견 작성", "desc": "도배·장판·시설 수리 요청사항과 재계약 조건 확인 체크를 남기고 다음 단계로 넘어갑니다."},
            {"step": 4, "actor": "임차인", "title": "재계약 직전 당일 등기부 AI 재확인", "desc": "기존 계약 중 집주인의 추가 근저당·압류로 내 보증금 순위가 밀리지 않았는지 당일 등기부 AI 검증으로 확인합니다."},
            {"step": 5, "actor": "임대인", "title": "최종 승인 모달 · 쌍방 전자서명", "desc": "임대인이 임차인의 등기 확인 및 시설 요청 의견을 검토 후 최종 승인하면 쌍방 서명·확정 PDF가 생성됩니다."},
            {"step": 6, "actor": "쌍방", "title": "선택적 회원가입 & 계약 자동 연장", "desc": "기존 비회원 임차인도 계약 완료 후 원하면 비밀번호만 설정해 가입할 수 있으며(미가입 시에도 계약 효력 유지) 장부가 자동 갱신됩니다."},
        ],
    },
}


def get_guides_payload() -> Dict[str, Any]:
    """프론트엔드 렌더링용 가이드·법령·퀴즈·시현 데이터와 통계를 반환한다."""
    return {
        "checklist": CHECKLIST_STAGES,
        "law_guide": LAW_GUIDE_ARTICLES,
        "post_movein": POST_MOVEIN_STEPS,
        "quiz": OX_QUIZ_ITEMS,
        "rent3_demos": RENT3_DEMOS,
        "stats": get_stats_summary(),
        "ai_hourly_limit": _hourly_limit(),
        "public_base_url": _public_base_url(),
    }
