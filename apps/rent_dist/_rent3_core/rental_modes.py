"""
apps/rent_dist/_rent3_core/rental_modes.py — 7가지 확장 임대·관리 유형 도메인 계산·정산 엔진.

지원 7종:
  1) 공동명의(부부·가족) 지분별 종합소득세 자동 안분 (calc_co_owner_tax_split)
  2) 상가·사무실 전용 상가임대차보호법 (3기 연체 · 10년 갱신권 · 환산보증금 5% · 권리금 보호 · 계량기 검침)
  3) 위탁관리 소유자 월 정산서(총수납 - 관리수수료 - 수선비) & 전대차(서브리스) 동의 관리
  4) 단기임대·고시원·원룸텔(일/주/월 선불 계산 · 체크인/아웃 현황판)
  5) 비주거 특수자산(월정기 주차장·창고·지식산업센터·토지) 대장 관리
  6) 공공지원 3자 계약(LH·SH 전세임대/사회주택 — 공사 보증금 vs 입주자 월세 분리 원장)
  7) 종중·종교단체·비영리법인(고유번호증 수익사업 vs 고유목적사업 회계 분리 · 준비금 추정)
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional


# 상가건물 임대차보호법 시행령 환산보증금 기준액 (2026년 기준 참고치, 원)
COMMERCIAL_CONV_LIMITS: Dict[str, Dict[str, Any]] = {
    "SEOUL": {"label": "서울특별시", "limit": 900_000_000},
    "OVERCROWDED": {"label": "수도권 과밀억제권역 · 부산", "limit": 690_000_000},
    "METRO": {"label": "광역시 · 세종 · 파주 · 화성 · 안산 · 용인 · 김포 · 광주", "limit": 540_000_000},
    "OTHER": {"label": "그 밖의 지역", "limit": 370_000_000},
}

SPECIAL_ASSET_KINDS: Dict[str, str] = {
    "PARKING": "월정기 주차장 (차량번호 · 구획)",
    "STORAGE": "공유창고 · 셀프스토리지 · 물류창고",
    "KNOWLEDGE_CENTER": "지식산업센터 · 소형 공장 (업종 · 전력)",
    "LAND": "토지 · 나대지 · 농지 (지번 · 용도)",
}


def _today() -> date:
    return date.today()


def _parse_date(s: Any) -> Optional[date]:
    txt = str(s or "").strip()[:10]
    if not txt:
        return None
    for fmt in ("%Y-%m-%d", "%Y.%m.%d", "%Y/%m/%d"):
        try:
            return datetime.strptime(txt, fmt).date()
        except ValueError:
            continue
    return None


def _progressive_income_tax(net_income: int, basic_deduction: int = 1_500_000) -> Dict[str, Any]:
    """대한민국 종합소득세 기본 누진세율표(지방소득세 10% 포함) 참고 산출."""
    base = max(0, int(net_income) - int(basic_deduction))
    brackets = [
        (14_000_000, 0.06, 0, "6% (1,400만 이하)"),
        (50_000_000, 0.15, 1_260_000, "15% (1,400~5,000만)"),
        (88_000_000, 0.24, 5_760_000, "24% (5,000~8,800만)"),
        (150_000_000, 0.35, 15_440_000, "35% (8,800만~1.5억)"),
        (300_000_000, 0.38, 19_940_000, "38% (1.5억~3억)"),
        (500_000_000, 0.40, 25_940_000, "40% (3억~5억)"),
        (1_000_000_000, 0.42, 35_940_000, "42% (5억~10억)"),
        (10**15, 0.45, 65_940_000, "45% (10억 초과)"),
    ]
    tax = 0
    label = "비과세/0원"
    for limit, rate, deduct, lbl in brackets:
        if base <= limit:
            tax = max(0, int(round(base * rate - deduct)))
            label = lbl
            break
    local_tax = int(round(tax * 0.10))
    return {
        "net_income": int(net_income),
        "basic_deduction": int(basic_deduction),
        "taxable_base": base,
        "bracket_label": label,
        "income_tax": tax,
        "local_income_tax": local_tax,
        "total_tax_inc_local": tax + local_tax,
    }


# ── 1) 공동명의(부부·가족) 지분별 세무 안분 ───────────────────────────────────────
def normalize_co_owners(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()[:40]
        if not name:
            continue
        try:
            pct = float(item.get("share_pct") or 0)
        except (TypeError, ValueError):
            pct = 0.0
        if pct <= 0:
            continue
        out.append({
            "name": name,
            "share_pct": round(min(100.0, pct), 2),
            "is_representative": bool(item.get("is_representative")) if "is_representative" in item else (idx == 0),
            "phone": str(item.get("phone") or "").strip()[:30],
        })
    if out and not any(x["is_representative"] for x in out):
        out[0]["is_representative"] = True
    return out


def calc_co_owner_tax_split(
    gross_revenue: int,
    total_expense: int,
    co_owners: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """공동소유자 지분율(%)에 따라 연간 총수입·필요경비·순소득·예상 종소세를 자동 안분한다."""
    owners = normalize_co_owners(co_owners)
    if not owners:
        owners = [
            {"name": "대표 소유자", "share_pct": 50.0, "is_representative": True, "phone": ""},
            {"name": "공동 소유자", "share_pct": 50.0, "is_representative": False, "phone": ""},
        ]
    total_pct = round(sum(o["share_pct"] for o in owners), 2)
    noi_total = max(0, int(gross_revenue) - int(total_expense))
    sole_est = _progressive_income_tax(noi_total)

    rows: List[Dict[str, Any]] = []
    sum_tax = 0
    for o in owners:
        ratio = (o["share_pct"] / total_pct) if total_pct > 0 else (1.0 / len(owners))
        rev = int(round(int(gross_revenue) * ratio))
        exp = int(round(int(total_expense) * ratio))
        noi = max(0, rev - exp)
        est = _progressive_income_tax(noi)
        sum_tax += est["total_tax_inc_local"]
        rows.append({
            "name": o["name"],
            "share_pct": o["share_pct"],
            "is_representative": o["is_representative"],
            "gross_revenue": rev,
            "operating_expense": exp,
            "noi": noi,
            "bracket_label": est["bracket_label"],
            "estimated_tax": est["total_tax_inc_local"],
        })

    saving = max(0, sole_est["total_tax_inc_local"] - sum_tax)
    return {
        "owners": rows,
        "share_total_pct": total_pct,
        "share_valid": abs(total_pct - 100.0) <= 0.05,
        "sole_tax_estimate": sole_est["total_tax_inc_local"],
        "split_tax_total": sum_tax,
        "estimated_tax_saving": saving,
        "note": "타 소득 미합산 단독 임대소득 기준 참고용 추정치입니다. 공동사업자 손익분배명세서는 지분율대로 세무서에 신고합니다.",
    }


# ── 2) 상가임대차보호법 특화 (3기 연체 · 10년 갱신 · 환산보증금 5% · 권리금 · 계량기) ──
def infer_commercial_region(address: str, configured: str = "") -> str:
    c = str(configured or "").strip().upper()
    if c in COMMERCIAL_CONV_LIMITS:
        return c
    a = str(address or "")
    if "서울" in a:
        return "SEOUL"
    if any(k in a for k in ("인천", "부산", "수원", "성남", "안양", "부천", "광명", "과천", "의왕", "군포", "시흥", "하남", "고양", "구리", "남양주", "의정부")):
        return "OVERCROWDED"
    if any(k in a for k in ("대구", "대전", "광주", "울산", "세종", "용인", "화성", "안산", "김포", "파주")):
        return "METRO"
    return "OTHER"


def calc_commercial_lease_rules(
    deposit: int,
    monthly_rent: int,
    unpaid_amount: int = 0,
    move_in_date: str = "",
    contract_end_date: str = "",
    address: str = "",
    region: str = "",
    today: Optional[date] = None,
) -> Dict[str, Any]:
    """상가임대차보호법 핵심 지표(환산보증금·5% 상한·3기 연체 해지 기준·10년 갱신권·권리금 회수기간) 계산."""
    t = today or _today()
    dep = max(0, int(deposit or 0))
    rent = max(0, int(monthly_rent or 0))
    unpaid = max(0, int(unpaid_amount or 0))
    reg_code = infer_commercial_region(address, region)
    reg_info = COMMERCIAL_CONV_LIMITS[reg_code]

    conv_deposit = dep + rent * 100
    within_conv = conv_deposit <= reg_info["limit"]
    # 상가임대차보호법 제10조의8: 3기 차임액 이상 연체 시 해지 사유
    three_term_threshold = rent * 3
    unpaid_terms = round(unpaid / rent, 2) if rent > 0 else 0.0
    can_terminate_3terms = rent > 0 and unpaid >= three_term_threshold

    # 10년 계약갱신요구권 (최초 임대차기간 포함 10년)
    start_d = _parse_date(move_in_date)
    end_d = _parse_date(contract_end_date)
    renewal_10y_limit = ""
    renewal_10y_remaining_days = None
    if start_d:
        try:
            lim = start_d.replace(year=start_d.year + 10)
        except ValueError:
            lim = start_d + timedelta(days=3652)
        renewal_10y_limit = lim.isoformat()
        renewal_10y_remaining_days = (lim - t).days

    # 권리금 회수기회 보호 기간: 임대차 종료 6개월 전 ~ 종료 시 (상임법 제10조의4)
    premium_start = ""
    premium_active = False
    days_to_end = None
    if end_d:
        days_to_end = (end_d - t).days
        p_start = end_d - timedelta(days=183)
        premium_start = p_start.isoformat()
        premium_active = p_start <= t <= end_d

    return {
        "region_code": reg_code,
        "region_label": reg_info["label"],
        "conversion_limit": reg_info["limit"],
        "conversion_deposit": conv_deposit,
        "within_conversion_limit": within_conv,
        "cap_5pct_applies": within_conv,
        "max_deposit_5pct": int(dep * 1.05),
        "max_rent_5pct": int(rent * 1.05),
        "cap_note": (
            "환산보증금 기준 이내 — 법정 5% 증액 상한 적용"
            if within_conv
            else "환산보증금 기준 초과 — 5% 법정 상한 미적용(당사자 협의·단, 10년 갱신요구권과 3기 연체·권리금 보호는 동일 적용)"
        ),
        "three_term_threshold": three_term_threshold,
        "unpaid_terms": unpaid_terms,
        "can_terminate_3terms": can_terminate_3terms,
        "renewal_10y_limit": renewal_10y_limit,
        "renewal_10y_remaining_days": renewal_10y_remaining_days,
        "premium_window_start": premium_start,
        "premium_window_active": premium_active,
        "days_to_end": days_to_end,
    }


def calc_meter_settlement(items: List[Dict[str, Any]]) -> Dict[str, Any]:
    """상가·호실 계량기(전기·수도·가스) 전월/당월 검침 사용량 및 정산액 계산."""
    rows: List[Dict[str, Any]] = []
    total = 0
    for it in (items or []):
        if not isinstance(it, dict):
            continue
        kind = str(it.get("kind") or "전기").strip()
        prev_v = float(it.get("prev_reading") or 0)
        curr_v = float(it.get("curr_reading") or 0)
        unit_price = float(it.get("unit_price") or 0)
        base_fee = int(it.get("base_fee") or 0)
        usage = max(0.0, round(curr_v - prev_v, 2))
        amount = max(0, int(round(usage * unit_price)) + base_fee)
        total += amount
        rows.append({
            "kind": kind,
            "prev_reading": prev_v,
            "curr_reading": curr_v,
            "usage": usage,
            "unit_price": unit_price,
            "base_fee": base_fee,
            "amount": amount,
        })
    return {"items": rows, "total_amount": total}


# ── 3) 위탁관리 소유자 월 정산서 & 전대차 ──────────────────────────────────────────
def calc_entrusted_statement(
    ym: str,
    collected_total: int,
    expense_total: int,
    fee_rate_pct: float = 5.0,
    fee_vat_included: bool = False,
    owner_name: str = "",
    owner_account: str = "",
) -> Dict[str, Any]:
    """위탁관리 월 정산서: 총수납액 - 위탁수수료(부가세 포함) - 수선/공용경비 = 소유자 송금액."""
    col = max(0, int(collected_total or 0))
    exp = max(0, int(expense_total or 0))
    rate = max(0.0, min(50.0, float(fee_rate_pct or 0.0)))
    raw_fee = int(round(col * (rate / 100.0)))
    if fee_vat_included:
        fee_supply = int(round(raw_fee / 1.1))
        fee_vat = raw_fee - fee_supply
        fee_total = raw_fee
    else:
        fee_supply = raw_fee
        fee_vat = int(round(fee_supply * 0.10))
        fee_total = fee_supply + fee_vat
    owner_payout = col - fee_total - exp
    return {
        "ym": ym,
        "owner_name": owner_name,
        "owner_account": owner_account,
        "collected_total": col,
        "fee_rate_pct": rate,
        "fee_supply": fee_supply,
        "fee_vat": fee_vat,
        "fee_total": fee_total,
        "expense_total": exp,
        "owner_payout": owner_payout,
        "formula": "소유자 송금액 = 당월 총수납액 − 위탁 관리수수료(VAT포함) − 건물 수선·공용경비",
    }


# ── 4) 단기임대 · 고시원 · 원룸텔 선불 정산 ────────────────────────────────────────
def calc_short_term_quote(
    check_in: str,
    check_out: str,
    rate_amount: int,
    billing_unit: str = "MONTHLY",
    security_deposit: int = 0,
    cleaning_fee: int = 0,
) -> Dict[str, Any]:
    """단기임대·고시원 일/주/월 선불 요금 및 총 입실 납부액 계산."""
    d1 = _parse_date(check_in)
    d2 = _parse_date(check_out)
    days = max(1, (d2 - d1).days) if (d1 and d2 and d2 > d1) else 30
    unit = str(billing_unit or "MONTHLY").strip().upper()
    rate = max(0, int(rate_amount or 0))
    if unit == "DAILY":
        rent_total = rate * days
        unit_label = "일 단위"
    elif unit == "WEEKLY":
        rent_total = int(round((rate / 7.0) * days))
        unit_label = "주 단위(7일)"
    else:
        rent_total = int(round((rate / 30.0) * days))
        unit_label = "월 단위(30일 일할)"
    dep = max(0, int(security_deposit or 0))
    clean = max(0, int(cleaning_fee or 0))
    return {
        "check_in": check_in,
        "check_out": check_out,
        "stay_days": days,
        "billing_unit": unit,
        "unit_label": unit_label,
        "rate_amount": rate,
        "rent_total": rent_total,
        "security_deposit": dep,
        "cleaning_fee": clean,
        "total_upfront": rent_total + dep + clean,
    }


# ── 5) 비주거 특수자산(주차장·창고·지산·토지) 대장 정규화 ──────────────────────────
def normalize_special_assets(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for it in raw:
        if not isinstance(it, dict):
            continue
        code = str(it.get("slot_code") or "").strip()[:30]
        if not code:
            continue
        kind = str(it.get("asset_kind") or "PARKING").strip().upper()
        if kind not in SPECIAL_ASSET_KINDS:
            kind = "PARKING"
        out.append({
            "id": str(it.get("id") or f"sa_{code}")[:40],
            "slot_code": code,
            "asset_kind": kind,
            "tenant_name": str(it.get("tenant_name") or "").strip()[:40],
            "phone": str(it.get("phone") or "").strip()[:30],
            "vehicle_or_detail": str(it.get("vehicle_or_detail") or "").strip()[:80],
            "monthly_fee": max(0, int(it.get("monthly_fee") or 0)),
            "start_date": str(it.get("start_date") or "").strip()[:10],
            "end_date": str(it.get("end_date") or "").strip()[:10],
            "status": str(it.get("status") or "ACTIVE").strip().upper(),
        })
    return out


# ── 6) 공공지원 3자 계약(LH·SH 전세임대 / 사회주택) 분리 원장 ─────────────────────
def normalize_public_three_party(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for it in raw:
        if not isinstance(it, dict):
            continue
        room_no = str(it.get("room_no") or "").strip()[:20]
        if not room_no:
            continue
        ag_dep = max(0, int(it.get("agency_deposit") or 0))
        tn_dep = max(0, int(it.get("tenant_deposit") or 0))
        out.append({
            "id": str(it.get("id") or f"pub3_{room_no}")[:40],
            "room_no": room_no,
            "agency": str(it.get("agency") or "LH").strip()[:20],
            "tenant_name": str(it.get("tenant_name") or "").strip()[:40],
            "agency_deposit": ag_dep,
            "tenant_deposit": tn_dep,
            "total_deposit": ag_dep + tn_dep,
            "tenant_monthly_rent": max(0, int(it.get("tenant_monthly_rent") or 0)),
            "support_end_date": str(it.get("support_end_date") or "").strip()[:10],
            "memo": str(it.get("memo") or "").strip()[:120],
        })
    return out


def summarize_public_three_party(records: List[Dict[str, Any]], today: Optional[date] = None) -> Dict[str, Any]:
    t = today or _today()
    items = normalize_public_three_party(records)
    enriched: List[Dict[str, Any]] = []
    for it in items:
        ed = _parse_date(it["support_end_date"])
        dleft = (ed - t).days if ed else None
        enriched.append({**it, "days_left": dleft})
    return {
        "items": enriched,
        "count": len(enriched),
        "agency_deposit_total": sum(x["agency_deposit"] for x in enriched),
        "tenant_deposit_total": sum(x["tenant_deposit"] for x in enriched),
        "total_deposit": sum(x["total_deposit"] for x in enriched),
        "monthly_rent_total": sum(x["tenant_monthly_rent"] for x in enriched),
    }


# ── 7) 종중 · 종교단체 · 비영리법인 수익사업 회계 분리 ─────────────────────────────
def calc_nonprofit_accounting(
    gross_revenue: int,
    total_expense: int,
    unique_no: str = "",
    profit_biz_started: bool = True,
    reserve_rate_pct: float = 50.0,
) -> Dict[str, Any]:
    """비영리법인·종중·종교단체 수익사업(부동산 임대) 회계 분리 및 고유목적사업준비금 참고 산출."""
    rev = max(0, int(gross_revenue or 0))
    exp = max(0, int(total_expense or 0))
    profit_income = max(0, rev - exp)
    rate = max(0.0, min(100.0, float(reserve_rate_pct if reserve_rate_pct is not None else 50.0)))
    reserve_est = int(round(profit_income * (rate / 100.0)))
    taxable_est = max(0, profit_income - reserve_est)
    # 법인세율 참고: 2억 이하 9%(지방소득세 포함 9.9%)
    corp_tax = int(round(taxable_est * 0.09)) if taxable_est <= 200_000_000 else int(round(18_000_000 + (taxable_est - 200_000_000) * 0.19))
    local_tax = int(round(corp_tax * 0.10))
    return {
        "unique_no": str(unique_no or "").strip(),
        "profit_biz_started": bool(profit_biz_started),
        "profit_revenue": rev,
        "profit_expense": exp,
        "profit_income": profit_income,
        "reserve_rate_pct": rate,
        "reserve_estimate": reserve_est,
        "taxable_base_estimate": taxable_est,
        "corp_tax_estimate": corp_tax + local_tax,
        "guide": "비영리법인·종중·종교단체는 고유번호증 외에 수익사업(부동산 임대) 개시신고 후 수익사업 회계와 고유목적사업 회계를 구분 경리해야 합니다. 준비금 손금산입 한도(50% 등)는 정관·세법 요건에 따라 세무사 확인이 필요합니다.",
    }
