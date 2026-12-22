"""부가세 계산. 반올림은 규칙 파일의 vat_rounding 을 따른다(정수·분수 연산, 부동소수점 사용 안 함).

미구현(세무사 확인 후 추가): 간주임대료, 과세·면세 겸영 안분 비율 산정, 신고서 서식 값.
"""
from fractions import Fraction
from math import ceil, floor
from typing import Any, Dict, Iterable, List, Sequence

from . import taxrules


def round_money(x: Fraction, mode: str) -> int:
    if mode == "half_up":
        return floor(x + Fraction(1, 2)) if x >= 0 else -floor(-x + Fraction(1, 2))
    if mode == "half_even":
        return round(x)                      # Fraction 의 round 는 정확한 은행가 반올림
    if mode == "floor":
        return floor(x)
    if mode == "ceil":
        return ceil(x)
    raise ValueError(f"알 수 없는 반올림 방식: {mode}")


def _rate(rate: Any) -> Fraction:
    return Fraction(str(rate))               # 0.10 → 1/10 (float 오차 없음)


def vat_exclusive(supply: int, rate: Any, mode: str) -> int:
    """공급가액에 별도로 붙는 부가세."""
    return round_money(Fraction(supply) * _rate(rate), mode)


def vat_inclusive(total: int, rate: Any, mode: str) -> int:
    """부가세가 포함된 금액에서 부가세만 떼어 낸 값. total * r / (1 + r)."""
    r = _rate(rate)
    return round_money(Fraction(total) * r / (1 + r), mode)


def input_vat(e: Dict[str, Any], taxable_ratio: Fraction, non_deductible: Sequence[str], mode: str, rate: Any) -> int:
    """지출 1건의 공제 가능 매입세액. Rent3 Outlay.effective_input_vat 규칙을 옮긴 것(법령 근거 미검토).

    - 증빙이 세금계산서·카드가 아니거나, 거래처가 간이·면세이거나, 주거면세 전용이면 0
    - vat_deductible 이 명시되면 그 값을 따른다(False → 0)
    - 명시가 없으면 카테고리가 불공제 목록이면 0
    - COMMON 은 과세 비율로 안분, TAXABLE_ONLY 는 전액
    """
    if e.get("reference_only") or e["amount"] <= 0:
        return 0
    if e.get("vat_deductible") is False:
        return 0
    if e.get("evidence_type", "TAX_INVOICE") not in ("TAX_INVOICE", "CARD"):
        return 0
    if e.get("vendor_tax_type", "GENERAL") in ("SIMPLIFIED", "EXEMPT"):
        return 0
    scope = e.get("usage_scope", "COMMON")
    if scope == "EXEMPT_ONLY":
        return 0
    if e.get("vat_deductible") is not True and e.get("category") in non_deductible:
        return 0
    base = Fraction(e["amount"]) * _rate(rate) / (1 + _rate(rate))
    if scope == "COMMON":
        base *= max(Fraction(0), min(Fraction(1), taxable_ratio))
    return round_money(base, mode)


def taxable_ratio_from_charges(charges: Iterable[Dict[str, Any]], start: str, end: str) -> Fraction:
    """기간(start~end) 청구 공급가액 기준 과세·면세 겸영 안분 비율 = 과세 공급가액 / 전체 공급가액.
    전체 공급가액이 0이면 0을 돌려준다(면세 전용·매출 0일 때 공용 매입세액 과다 공제 방지)."""
    out = [c for c in charges if start <= c["ym"] <= end and c["rule_state"] == "BILLABLE"]
    taxable = sum(c["rent"] + c["maintenance"] for c in out if c["vat"] > 0)
    exempt = sum(c["rent"] + c["maintenance"] for c in out if c["vat"] == 0)
    total = taxable + exempt
    return Fraction(taxable, total) if total > 0 else Fraction(0)


def period_summary(charges: Iterable[Dict[str, Any]], expenses: Iterable[Dict[str, Any]], start: str, end: str,
                   rules: List[Dict[str, Any]], taxable_ratio: Fraction = Fraction(1)) -> Dict[str, Any]:
    """기간(귀속월 start~end, 'YYYY-MM')의 매출세액·매입세액 집계. 신고 자료가 아니라 검토용 초안이다."""
    on = end + "-28"
    mode = taxrules.value(rules, "vat_rounding", on)
    rate = taxrules.value(rules, "vat_rate", on)
    non_ded = taxrules.value(rules, "vat_non_deductible_categories", on)
    out = [c for c in charges if start <= c["ym"] <= end and c["rule_state"] == "BILLABLE"]
    sales_supply = sum(c["rent"] + c["maintenance"] for c in out if c["vat"] > 0)
    sales_vat = sum(c["vat"] for c in out)
    exempt_supply = sum(c["rent"] + c["maintenance"] for c in out if c["vat"] == 0)
    ex = [e for e in expenses if start <= e["date"][:7] <= end]
    purchase_vat = sum(input_vat(e, taxable_ratio, non_ded, mode, rate) for e in ex)
    return {
        "period": [start, end], "sales_supply": sales_supply, "sales_vat": sales_vat,
        "exempt_supply": exempt_supply, "taxable_ratio": round(float(taxable_ratio), 4),
        "purchase_vat_deductible": purchase_vat, "net_vat": sales_vat - purchase_vat,
        "assumptions_unreviewed": taxrules.unreviewed(rules, ["vat_rate", "vat_rounding", "vat_non_deductible_categories"], on),
        "not_implemented": ["간주임대료", "신고서 서식 값"],
    }
