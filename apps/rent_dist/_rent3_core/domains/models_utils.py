"""
apps/_rent3_core/domains/models_utils.py — Rent3 공통 상수·지점 정규화·날짜/년월 유틸·사업자/이메일 검증기.
"""
from __future__ import annotations

import calendar
import os
import re
from datetime import date
from typing import Any, Dict, Optional, Tuple

BRANCH_ALIASES = {
    "main": "main",
    "chic": "main",
    "chicvill": "main",
    "imsi": "main",
    "시크빌": "main",
    "sunho": "sunho",
    "선호": "sunho",
    "선호아트빌": "sunho",
    "sinbi": "sinbi",
    "신비": "sinbi",
    "신비주택": "sinbi",
}

EXPENSE_CATEGORIES = {
    "depreciation": "건물·기물 감가상각비",
    "electric_common": "공동 전기료",
    "water_common": "공동 수도료",
    "cleaning": "계단·공용부 정기 청소비",
    "elevator": "승강기(엘리베이터) 유지관리",
    "utility_common": "공용 전기·수도·가스료",
    "safety_fire": "소방·전기안전관리 대행료",
    "insurance": "건물 화재보험·배상책임",
    "repair_maint": "공용시설 수선 및 소모품",
    "internet_tv": "건물 인터넷·IPTV 단체선",
    "platform_fee": "플랫폼 가맹비(이용료)",
    "salary": "급여·상여·4대보험 (부가세 불공제)",
    "welfare": "복리후생비 (식대·회식·건강검진)",
    "congrat_condol": "경조사비·업무추진비 (접대비·부가세 불공제)",
    "interest_expense": "대출 이자비용 (부가세 불공제)",
    "taxes_dues": "세금과공과 (재산세·종부세·부가세 불공제)",
    "tax_accounting": "세무기장·법무·중개수수료",
    "vehicle": "업무용 차량유지비 (유류·보험·정비)",
    "it_software": "서버·SW·도메인·클라우드 이용료",
    "goods_cost": "상품·부품 매입원가 (PC·장비 등)",
    "office_admin": "사무실 임차·비품·소모품·택배비",
    "advertising": "광고선전비 (홍보·전단지·마케팅)",
    "other": "기타 일반 잡비",
}

VAT_NON_DEDUCTIBLE_CATEGORIES = {
    "insurance",
    "congrat_condol",
    "salary",
    "interest_expense",
    "taxes_dues",
}


def normalize_branch_id(raw: Optional[str]) -> str:
    """단일 진입점 지점 ID 정규화 (Single Source of Truth)."""
    if not raw:
        return "main"
    key = raw.strip().lower()
    return BRANCH_ALIASES.get(key, key)


def current_ym() -> str:
    env_today = date_today()
    return f"{env_today.year:04d}-{env_today.month:02d}"


def date_today() -> date:
    v = os.getenv("RENT3_TODAY") or os.getenv("RENT2_TODAY")
    if v:
        try:
            return date.fromisoformat(v[:10])
        except ValueError:
            pass
    return date.today()


# 부가가치세법 시행규칙 정기예금 이자율 참고치 (매년 기재부 고시 변경 — 최종 신고 시 세무사 확인)
DEEMED_RENT_INTEREST_RATE = 0.031


def compute_deemed_rent_for_year(
    contracts_data: list[Dict[str, Any]],
    year: int,
    rate: float = DEEMED_RENT_INTEREST_RATE,
) -> Dict[str, Any]:
    """과세(상가·사무실 등) 임대차 계약의 보증금 간주임대료(분기별·연간) 추정 산출.
    공식: 보증금 × 정기예금이자율 × (해당 기간 보유일수 / 연간 일수), 부가세 = 간주임대료 × 10%.
    contracts_data 각 원소: {room_no, tenant_name, deposit, start_date, end_date, vat_target, status}
    """
    yr_days = 366 if calendar.isleap(year) else 365
    quarters_def = [
        ("1기 예정 (1~3월)", date(year, 1, 1), date(year, 3, 31)),
        ("1기 확정 (4~6월)", date(year, 4, 1), date(year, 6, 30)),
        ("2기 예정 (7~9월)", date(year, 7, 1), date(year, 9, 30)),
        ("2기 확정 (10~12월)", date(year, 10, 1), date(year, 12, 31)),
    ]
    q_totals = [
        {"label": lbl, "supply": 0, "vat": 0, "deposit_sum": 0, "contract_count": 0}
        for lbl, _, _ in quarters_def
    ]
    rows: list[Dict[str, Any]] = []
    yr_start, yr_end = date(year, 1, 1), date(year, 12, 31)

    for c in contracts_data:
        if not c.get("vat_target"):
            continue
        dep = int(c.get("deposit") or 0)
        if dep <= 0:
            continue
        if str(c.get("status") or "").upper() == "CANCELLED":
            continue
        try:
            s_dt = date.fromisoformat(str(c.get("start_date") or "")[:10])
        except ValueError:
            continue
        end_raw = str(c.get("moved_out_date") or c.get("end_date") or "")[:10]
        try:
            e_dt = date.fromisoformat(end_raw) if end_raw else yr_end
        except ValueError:
            e_dt = yr_end
        if e_dt < yr_start or s_dt > yr_end:
            continue
        eff_s = max(s_dt, yr_start)
        eff_e = min(e_dt, yr_end)
        annual_days = (eff_e - eff_s).days + 1
        if annual_days <= 0:
            continue
        q_supplies: list[int] = []
        for idx, (_, qs, qe) in enumerate(quarters_def):
            ov_s = max(s_dt, qs)
            ov_e = min(e_dt, qe)
            days = (ov_e - ov_s).days + 1 if ov_e >= ov_s else 0
            sup = round(dep * rate * days / yr_days) if days > 0 else 0
            q_supplies.append(sup)
            if days > 0:
                q_totals[idx]["supply"] += sup
                q_totals[idx]["deposit_sum"] += dep
                q_totals[idx]["contract_count"] += 1
        ann_sup = sum(q_supplies)
        ann_vat = round(ann_sup * 0.1)
        rows.append({
            "room_no": str(c.get("room_no") or ""),
            "tenant_name": str(c.get("tenant_name") or ""),
            "deposit": dep,
            "period": f"{eff_s.isoformat()} ~ {eff_e.isoformat()}",
            "days": annual_days,
            "q_supplies": q_supplies,
            "deemed_supply": ann_sup,
            "deemed_vat": ann_vat,
        })

    for qt in q_totals:
        qt["vat"] = round(qt["supply"] * 0.1)
    total_supply = sum(r["deemed_supply"] for r in rows)
    return {
        "year": year,
        "rate_pct": round(rate * 100, 2),
        "year_days": yr_days,
        "total_deposit": sum(r["deposit"] for r in rows),
        "total_deemed_supply": total_supply,
        "total_deemed_vat": round(total_supply * 0.1),
        "quarters": q_totals,
        "rows": sorted(rows, key=lambda r: r["room_no"]),
        "note": f"과세 호실(상가·사무실) 보증금 × 정기예금 이자율({round(rate * 100, 2)}% 참고치) × 보유일수 ÷ {yr_days}일 기준 추정입니다. 실제 신고 시 당해 고시 이자율을 세무사와 확인하세요.",
    }


def parse_ym(value: str) -> Optional[Tuple[int, int]]:
    s = (value or "").strip()
    m = re.search(r"(\d{4})\s*[-./]\s*(\d{1,2})", s)
    if not m:
        return None
    y, mo = int(m.group(1)), int(m.group(2))
    if 1 <= mo <= 12:
        return (y, mo)
    return None


def ym_index(y: int, m: int) -> int:
    return y * 12 + m


def index_to_ym(idx: int) -> str:
    y = (idx - 1) // 12
    m = (idx - 1) % 12 + 1
    return f"{y:04d}-{m:02d}"


def add_months_str(start_date: str, months: int) -> str:
    ym = parse_ym(start_date)
    if not ym:
        return start_date
    day = 1
    m_day = re.search(r"\d{4}[-./]\d{1,2}[-./](\d{1,2})", start_date)
    if m_day:
        day = int(m_day.group(1))
    end_idx = ym_index(ym[0], ym[1]) + months
    ey = (end_idx - 1) // 12
    em = (end_idx - 1) % 12 + 1
    last_day = calendar.monthrange(ey, em)[1]
    return f"{ey:04d}-{em:02d}-{min(day, last_day):02d}"


def validate_kr_business_number(raw: str, *, strict_checksum: bool = False) -> Dict[str, Any]:
    """사업자등록번호(10자리) 형식 및 국세청 가중치 체크섬 검증."""
    cleaned = re.sub(r"\D", "", raw or "")
    if not cleaned:
        return {"valid": False, "digits": "", "checksum_ok": False, "reason": "미입력"}
    if len(cleaned) != 10:
        return {"valid": False, "digits": cleaned, "checksum_ok": False, "reason": "10자리 숫자가 아님"}
    if len(set(cleaned)) == 1 or cleaned.endswith("00000"):
        return {"valid": False, "digits": cleaned, "checksum_ok": False, "reason": "유효하지 않은 번호(가짜/연속 번호)"}
    weights = [1, 3, 7, 1, 3, 7, 1, 3, 5]
    total = sum(int(cleaned[i]) * weights[i] for i in range(9))
    total += (int(cleaned[8]) * 5) // 10
    check_digit = (10 - (total % 10)) % 10
    checksum_ok = check_digit == int(cleaned[9])
    if strict_checksum and not checksum_ok:
        return {"valid": False, "digits": cleaned, "checksum_ok": False, "reason": "체크섬 불일치"}
    return {
        "valid": True,
        "digits": cleaned,
        "formatted": f"{cleaned[:3]}-{cleaned[3:5]}-{cleaned[5:]}",
        "checksum_ok": checksum_ok,
        "reason": "정상" if checksum_ok else "형식유효(체크섬주의)",
    }


def validate_email_format(raw: str) -> bool:
    """전자세금계산서 수신 이메일 형식 검증."""
    s = (raw or "").strip()
    if not s:
        return False
    return bool(re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$", s))
