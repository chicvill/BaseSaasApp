"""월 청구 생성과 수납 원장. Rent3 의 청구 불변식을 그대로 따른다(Rent3 Contract.due_for_month / ledger).

불변식:
- 입주월 이전은 청구하지 않는다.  - 후불이면 입주월은 0원, 익월부터 청구한다.
- 퇴실월 다음 달부터 청구하지 않는다.  - 전세는 임대료 0원(관리비는 청구).
- 부가세 = 과세 계약이고 별도 청구일 때만 청구서에 붙는다. 포함 계약은 합계에 이미 들어 있어 별도 금액이 0이다.
다른 점(의도적): 반올림은 규칙 파일(vat_rounding) 기준이다. Rent3 는 파이썬 round() 를 쓴다.
원장은 '기록된 수납' 기준이다. 수납 기록이 하나도 없는 계약은 미납이 아니라 기록 누락일 수 있어 따로 표시한다.
"""
import calendar
import re
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from . import taxrules, vat


def parse_ym(s: str) -> Optional[Tuple[int, int]]:
    m = re.search(r"(\d{4})\s*[-./]\s*(\d{1,2})", s or "")
    if not m:
        return None
    y, mo = int(m.group(1)), int(m.group(2))
    return (y, mo) if 1 <= mo <= 12 else None


def ym_index(y: int, m: int) -> int:
    return y * 12 + m


def index_to_ym(i: int) -> str:
    return f"{(i - 1) // 12:04d}-{(i - 1) % 12 + 1:02d}"


def payment_day(c: Dict[str, Any]) -> int:
    m = re.search(r"\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*(\d{1,2})", c.get("start_date") or "")
    d = int(m.group(1)) if m else 1
    return d if 1 <= d <= 31 else 1


def due_date(c: Dict[str, Any], ym: str) -> Optional[date]:
    p = parse_ym(ym)
    if not p:
        return None
    return date(p[0], p[1], min(payment_day(c), calendar.monthrange(*p)[1]))


def vat_for(c: Dict[str, Any], rules: List[Dict[str, Any]], on: str) -> int:
    """월 부가세(별도 청구 여부와 무관하게 '이 계약이 내야 하는 부가세')."""
    if not c.get("vat_target"):
        return 0
    rent = 0 if c.get("lease_type") == "전세" else c["monthly_rent"]   # 전세는 임대료가 없어도 관리비는 과세
    base = rent + c["maintenance_fee"]                                  # 보증금 간주임대료는 아직 계산하지 않는다
    rate = taxrules.value(rules, "vat_rate", on)
    calc = vat.vat_exclusive if c.get("vat_separate", True) else vat.vat_inclusive
    down, up = calc(base, rate, "floor"), calc(base, rate, "ceil")
    if down == up:                                  # 원 단위로 떨어지면 반올림 규칙이 필요 없다(규칙 시행 전 과거 월도 계산된다)
        return down
    return calc(base, rate, taxrules.value(rules, "vat_rounding", on))


def is_billable_contract(c: Dict[str, Any]) -> bool:
    """종료일(퇴실일·만기일)을 알 수 없는 종료/취소 계약은 청구·원장 집계에서 제외한다."""
    if c.get("status") in ("TERMINATED", "CANCELLED") and not c.get("moved_out_date"):
        return False
    return True


def _effective_end_ym(c: Dict[str, Any]) -> Tuple[Optional[Tuple[int, int]], bool]:
    """(마지막 청구 가능 월 (y, m), 경계월 제외 여부).
    - moved_out_date 가 있으면 그 달까지 청구(기존 불변식).
    - moved_out_date 없이 연장(RENEWED)·만기종료(ENDED)된 계약은 end_date 까지만 청구해 새 연장 계약과의 영구 중복 청구를 막는다.
      단, 선불 계약이 1일자로 갱신(RENEWED, 예: 2027-02-01)되면 그 달은 새 계약 선불 청구월이므로 제외한다."""
    out = parse_ym(c.get("moved_out_date", ""))
    if out:
        return out, False
    if c.get("status") in ("RENEWED", "ENDED"):
        end_str = str(c.get("end_date") or "")
        end_ym = parse_ym(end_str)
        if end_ym:
            m = re.search(r"\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*(\d{1,2})", end_str)
            day = int(m.group(1)) if m else 0
            exclude_boundary = (c.get("status") == "RENEWED" and c.get("pay_timing") == "선불" and day == 1)
            return end_ym, exclude_boundary
    return None, False


def due_for_month(c: Dict[str, Any], ym: str, rules: List[Dict[str, Any]]) -> Dict[str, Any]:
    zero = {"ym": ym, "due": 0, "rent": 0, "maintenance": 0, "vat": 0}
    target, move_in = parse_ym(ym), parse_ym(c.get("start_date", ""))
    if not target or not move_in:
        return {**zero, "rule_state": "INVALID_DATE"}
    t, i = ym_index(*target), ym_index(*move_in)
    if t < i:
        return {**zero, "rule_state": "BEFORE_MOVE_IN"}
    end_ym, exclude_boundary = _effective_end_ym(c)
    if end_ym and (t >= ym_index(*end_ym) if exclude_boundary else t > ym_index(*end_ym)):
        return {**zero, "rule_state": "AFTER_MOVE_OUT"}
    if c.get("pay_timing") == "후불" and t == i:
        return {**zero, "rule_state": "POSTPAID_MOVE_IN_EXEMPT"}
    rent = 0 if c.get("lease_type") == "전세" else c["monthly_rent"]
    maint = c["maintenance_fee"]
    on = ym + "-28"
    vat_amt = vat_for(c, rules, on) if (c.get("vat_target") and c.get("vat_separate", True)) else 0
    return {"ym": ym, "due": rent + maint + vat_amt, "rent": rent, "maintenance": maint, "vat": vat_amt, "rule_state": "BILLABLE"}


def schedule(c: Dict[str, Any], up_to_ym: str, rules: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    move_in, end = parse_ym(c.get("start_date", "")), parse_ym(up_to_ym)
    if not move_in or not end:
        return []
    return [due_for_month(c, index_to_ym(i), rules) for i in range(ym_index(*move_in), max(ym_index(*move_in), ym_index(*end)) + 1)]


def ledger(c: Dict[str, Any], payments: List[Dict[str, Any]], up_to_ym: str, today: date, rules: List[Dict[str, Any]]) -> Dict[str, Any]:
    """수납 상계: ① 각 납부는 먼저 자기 귀속월 청구를 채우고 ② 남는 금액은 가장 오래된 미납 달부터 채운다(Rent3 와 같은 순서)."""
    pays = [p for p in payments if p.get("kind", "MONTHLY_RENT") == "MONTHLY_RENT"]
    specs = schedule(c, up_to_ym, rules)
    total_paid = sum(p["total_amount"] for p in pays)
    labelled: Dict[str, int] = {}
    for p in pays:
        ym = (p.get("billing_month") or "")[:7]
        if parse_ym(ym):
            labelled[ym] = labelled.get(ym, 0) + p["total_amount"]
    first = {s["ym"]: min(s["due"], labelled.get(s["ym"], 0)) for s in specs if s["rule_state"] == "BILLABLE" and s["due"] > 0}
    credit = total_paid - sum(first.values())
    rows = []
    for s in specs:
        if s["rule_state"] != "BILLABLE" or s["due"] == 0:
            rows.append({**s, "paid": 0, "unpaid": 0, "status": "NO_CHARGE", "phase": "NONE"})
            continue
        direct = first.get(s["ym"], 0)
        extra = min(s["due"] - direct, credit)
        credit -= extra
        paid = direct + extra
        unpaid = s["due"] - paid
        dd = due_date(c, s["ym"])
        phase = "PAID" if unpaid == 0 else ("DUE_SOON" if dd is None or today <= dd else "OVERDUE")
        rows.append({**s, "paid": paid, "unpaid": unpaid, "status": "PAID" if unpaid == 0 else ("PARTIAL" if paid else "UNPAID"), "phase": phase})
    return {
        "contract_id": c.get("contract_id", ""), "months": rows, "total_due": sum(r["due"] for r in rows), "total_paid": total_paid,
        "advance_credit": credit, "total_unpaid": sum(r["unpaid"] for r in rows),
        "overdue_unpaid": sum(r["unpaid"] for r in rows if r["phase"] == "OVERDUE"),
        "oldest_unpaid_ym": next((r["ym"] for r in rows if r["unpaid"] > 0), None),
        # 수납 기록이 한 건도 없으면 '미납'이 아니라 기록 누락일 수 있다. 연체 알림·독촉에 쓰기 전에 확인이 필요하다
        "no_payment_records": len(pays) == 0 and any(r["due"] > 0 for r in rows),
    }


def contract_from_row(row: Any) -> Dict[str, Any]:
    """저장소의 contracts 행(sqlite3.Row 또는 dict) → billing 이 쓰는 계약 dict."""
    d = dict(row)
    d["contract_id"] = d.get("source_id", d.get("contract_id", ""))
    for k in ("vat_target", "vat_separate"):
        d[k] = bool(d.get(k))
    return d


def generate_charges(store, entity_id: str, up_to_ym: str, rules: List[Dict[str, Any]]) -> Dict[str, int]:
    """저장소의 계약마다 up_to_ym 까지의 월 청구를 만든다. 멱등이며, 청구가 없는 달(입주 전·후불 입주월 등)도 기록해 이유를 남긴다."""
    counts = {"inserted": 0, "updated": 0, "unchanged": 0}
    for row in store.rows("contracts", entity_id):
        c = contract_from_row(row)
        if not is_billable_contract(c):
            continue                       # 종료일을 알 수 없는 종료 계약은 청구 범위를 추측하지 않는다
        for s in schedule(c, up_to_ym, rules):
            dd = due_date(c, s["ym"])
            r = store.upsert("charges", entity_id, f"{c['contract_id']}:{s['ym']}", {
                "contract_source_id": c["contract_id"], "ym": s["ym"], "rent": s["rent"], "maintenance": s["maintenance"],
                "vat": s["vat"], "due": s["due"], "rule_state": s["rule_state"], "due_date": dd.isoformat() if dd else ""})
            counts[r] += 1
    store.db.commit()
    return counts


def payments_by_contract(store, entity_id: str) -> Dict[str, List[Dict[str, Any]]]:
    """법인 전체 수납을 1회 조회해 contract_source_id 별로 묶는다(N+1 풀스캔 제거)."""
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for r in store.rows("payments", entity_id):
        d = dict(r)
        grouped.setdefault(d.get("contract_source_id", ""), []).append(d)
    return grouped


def iter_ledgers(store, entity_id: str, up_to_ym: str, today: date, rules: List[Dict[str, Any]]) -> List[Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]]]]:
    """유효 계약 전체의 원장을 O(N+M)으로 한 번에 산출한다."""
    by_ct = payments_by_contract(store, entity_id)
    out: List[Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]]]] = []
    for row in store.rows("contracts", entity_id):
        c = contract_from_row(row)
        if not is_billable_contract(c):
            continue
        pays = by_ct.get(c["contract_id"], [])
        out.append((c, ledger(c, pays, up_to_ym, today, rules), pays))
    return out


def ledger_for_contract(store, entity_id: str, contract_source_id: str, up_to_ym: str, today: date, rules: List[Dict[str, Any]]) -> Dict[str, Any]:
    crow = store.db.execute("SELECT * FROM contracts WHERE entity_id=? AND source_id=?", (entity_id, contract_source_id)).fetchone()
    if crow is None:
        raise StopIteration(contract_source_id)
    pays = [dict(r) for r in store.db.execute("SELECT * FROM payments WHERE entity_id=? AND contract_source_id=?", (entity_id, contract_source_id))]
    return ledger(contract_from_row(crow), pays, up_to_ym, today, rules)
