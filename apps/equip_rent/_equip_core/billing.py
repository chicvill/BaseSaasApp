"""
apps/equip_rent/_equip_core/billing.py — 장비별 월대/일대/초과가동 정산 엔진 + 회사·현장 합산 청구 & 세금계산서.

장비별 청구액 = 기본료(월대 일할 또는 가동일수 × 일대) + 초과가동 할증 + 운반비/부대비 + 부가세(10%)
- MONTHLY : 기본료 = 월대 × (사용일수 / 해당월 일수), 초과가동 = max(0, 월 가동시간 − 174h × 일할비율)
- DAILY   : 기본료 = 가동일수(가동시간 > 0) × 일대,  초과가동 = Σ 일별 초과시간(기본 8h 초과분)
- 지급기한 = 청구기간 종료일 + payment_due_days (1개월 초과 계약은 매월 말일, 1개월 이하는 종료일 기준)
- 수납 매칭 : 입금일 순서대로 지급기한이 빠른 청구서부터 FIFO 상계 (contract_id 지정 입금은 해당 장비 청구서 우선)
- 지연이자 : 지급기한 다음날부터 실제 상계일까지, 미납 잔액 × 연이율 × 일수 / 365 (원 미만 절사)
"""
from __future__ import annotations

import calendar
import csv
import io
from collections import defaultdict
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

from core.errors import Mismatch

from .models import (EquipBill, EquipContract, EquipPayment, Equipment, LesseeCompany, LessorCompany,
                     OperationLog, WorkSite)
from .pool import now_iso

VAT_RATE = 10


def month_bounds(ym: str) -> Tuple[date, date]:
    try:
        y, m = int(ym[:4]), int(ym[5:7])
        if len(ym) != 7 or ym[4] != "-":
            raise ValueError
        return date(y, m, 1), date(y, m, calendar.monthrange(y, m)[1])
    except (ValueError, IndexError):
        raise Mismatch(f"청구월 '{ym}' 형식이 올바르지 않습니다.", hint="YYYY-MM 형식 (예: 2026-11)")


def effective_end(c: EquipContract) -> date:
    end = date.fromisoformat(c.end_date)
    if c.status == "ENDED" and c.returned_at:
        end = min(end, date.fromisoformat(c.returned_at[:10]))
    return end


def compute_bill(c: EquipContract, ym: str) -> Optional[EquipBill]:
    m_first, m_last = month_bounds(ym)
    start = max(date.fromisoformat(c.start_date), m_first)
    end = min(effective_end(c), m_last)
    if end < start:
        return None
    logs = [o for o in OperationLog.find(contract_id=c.id)
            if start.isoformat() <= o.work_date <= end.isoformat()]
    total_hours = round(sum(o.hours_worked for o in logs), 2)
    work_days = sum(1 for o in logs if o.hours_worked > 0)
    detail: List[str] = []

    if c.billing_unit == "MONTHLY":
        days_in_month = m_last.day
        covered = (end - start).days + 1
        ratio = covered / days_in_month
        base = c.unit_rate if covered == days_in_month else int(round(c.unit_rate * ratio))
        std = c.std_hours_month * ratio
        overtime = round(max(0.0, total_hours - std), 2)
        detail.append(f"월대 {c.unit_rate:,}원 × {covered}/{days_in_month}일 = {base:,}원")
        detail.append(f"월 가동 {total_hours}h / 기준 {round(std, 1)}h → 초과 {overtime}h")
    else:
        base = work_days * c.unit_rate
        overtime = round(sum(o.overtime_hours for o in logs), 2)
        detail.append(f"일대 {c.unit_rate:,}원 × 가동 {work_days}일 = {base:,}원")
        detail.append(f"일별 기준 {c.std_hours_day}h 초과 합계 {overtime}h")
    ot_amount = int(round(overtime * c.overtime_rate_hr))
    if ot_amount:
        detail.append(f"초과가동 할증 {overtime}h × {c.overtime_rate_hr:,}원 = {ot_amount:,}원")

    extras = 0
    if c.transport_fee and start == date.fromisoformat(c.start_date):
        extras += c.transport_fee
        detail.append(f"운반(회송)비 {c.transport_fee:,}원")
    for x in c.extras:
        if x.get("ym") == ym:
            extras += int(x.get("amount", 0))
            detail.append(f"{x.get('label')} {int(x.get('amount', 0)):,}원")

    gross = base + ot_amount + extras
    if c.vat_separate:
        supply, vat = gross, gross * VAT_RATE // 100
    else:  # 부가세 포함 단가
        vat = int(round(gross / 11))
        supply = gross - vat
    due = end + timedelta(days=c.payment_due_days)
    existing = EquipBill.first(contract_id=c.id, ym=ym)
    bill = existing or EquipBill(contract_id=c.id, ym=ym)
    bill.lessor_id, bill.lessee_id, bill.site_id, bill.equipment_id = c.lessor_id, c.lessee_id, c.site_id, c.equipment_id
    bill.period_start, bill.period_end, bill.billing_unit = start.isoformat(), end.isoformat(), c.billing_unit
    bill.work_days, bill.total_hours, bill.overtime_hours = work_days, total_hours, overtime
    bill.base_amount, bill.overtime_amount, bill.extras_amount = base, ot_amount, extras
    bill.supply_amount, bill.vat, bill.total = supply, vat, supply + vat
    bill.due_date, bill.detail = due.isoformat(), detail
    return bill


def close_month(ym: str, lessor_id: str = "", lessee_id: str = "") -> List[EquipBill]:
    """해당 월의 장비별 청구서를 생성·재계산하여 저장한다(가동일지 수정 후 다시 마감해도 안전)."""
    month_bounds(ym)
    out = []
    for c in EquipContract.all():
        if (lessor_id and c.lessor_id != lessor_id) or (lessee_id and c.lessee_id != lessee_id):
            continue
        bill = compute_bill(c, ym)
        if bill is not None:
            out.append(bill.save())
    return out


# ── FIFO 수납 매칭 & 체불 경보 ──
def _interest(total: int, due: date, allocations: List[Tuple[date, int]], as_of: date, pct: float) -> int:
    """지급기한 이후 잔액에 대해 상계 시점까지 구간별 지연이자를 합산한다."""
    if pct <= 0:
        return 0
    balance, cursor, acc = total, due, 0.0
    for paid_on, amt in sorted(allocations):
        if paid_on > cursor and balance > 0:
            acc += balance * pct / 100 * (paid_on - cursor).days / 365
            cursor = paid_on
        balance -= amt
    if balance > 0 and as_of > cursor:
        acc += balance * pct / 100 * (as_of - cursor).days / 365
    return int(acc)


def ledger(lessor_id: str = "", lessee_id: str = "", as_of: Optional[date] = None) -> Dict[str, Any]:
    as_of = as_of or date.today()
    bills = [b for b in EquipBill.all()
             if (not lessor_id or b.lessor_id == lessor_id) and (not lessee_id or b.lessee_id == lessee_id)]
    pays = [p for p in EquipPayment.all()
            if (not lessor_id or p.lessor_id == lessor_id) and (not lessee_id or p.lessee_id == lessee_id)]
    contracts = {c.id: c for c in EquipContract.all()}
    remaining = {b.id: b.total for b in bills}
    allocs: Dict[str, List[Tuple[date, int]]] = defaultdict(list)
    credits: Dict[Tuple[str, str], int] = defaultdict(int)
    order = sorted(bills, key=lambda b: (b.due_date, b.ym, b.id))

    for p in sorted(pays, key=lambda p: (p.paid_date, p.created_at)):
        left = p.amount
        pool_bills = [b for b in order if b.lessor_id == p.lessor_id and b.lessee_id == p.lessee_id]
        targets = ([b for b in pool_bills if b.contract_id == p.contract_id] if p.contract_id else []) + \
                  [b for b in pool_bills if not p.contract_id or b.contract_id != p.contract_id]
        for b in targets:
            if left <= 0:
                break
            take = min(left, remaining[b.id])
            if take > 0:
                remaining[b.id] -= take
                allocs[b.id].append((date.fromisoformat(p.paid_date), take))
                left -= take
        if left > 0:
            credits[(p.lessor_id, p.lessee_id)] += left

    rows, alerts = [], []
    for b in order:
        c = contracts.get(b.contract_id)
        pct = c.delay_interest_pct if c else 0.0
        due = date.fromisoformat(b.due_date)
        outstanding = remaining[b.id]
        paid = b.total - outstanding
        overdue_days = (as_of - due).days if outstanding > 0 and as_of > due else 0
        interest = _interest(b.total, due, allocs[b.id], as_of, pct)
        status = "PAID" if outstanding == 0 else ("OVERDUE" if overdue_days else ("PARTIAL" if paid else "UNPAID"))
        row = {**b.model_dump(mode="json"), "paid": paid, "outstanding": outstanding, "status_label": status,
               "overdue_days": overdue_days, "delay_interest": interest, "delay_interest_pct": pct,
               **_names(b)}
        rows.append(row)
        if status == "OVERDUE":
            alerts.append({"bill_id": b.id, "ym": b.ym, "lessee_name": row["lessee_name"], "site_name": row["site_name"],
                           "equipment_name": row["equipment_name"], "outstanding": outstanding,
                           "overdue_days": overdue_days, "delay_interest": interest,
                           "message": f"{row['lessee_name']} · {row['equipment_name']} {b.ym} 청구분 "
                                      f"{outstanding:,}원이 지급기한({b.due_date})을 {overdue_days}일 초과했습니다."})
    totals = {"billed": sum(b.total for b in bills), "paid": sum(r["paid"] for r in rows),
              "outstanding": sum(r["outstanding"] for r in rows),
              "overdue": sum(r["outstanding"] for r in rows if r["status_label"] == "OVERDUE"),
              "delay_interest": sum(r["delay_interest"] for r in rows),
              "credit": sum(credits.values())}
    return {"as_of": as_of.isoformat(), "bills": rows, "alerts": alerts, "totals": totals,
            "credits": [{"lessor_id": k[0], "lessee_id": k[1], "amount": v} for k, v in credits.items()]}


def _names(b: EquipBill) -> Dict[str, str]:
    eq = Equipment.get(b.equipment_id)
    site = WorkSite.get(b.site_id)
    lse = LesseeCompany.get(b.lessee_id)
    lsr = LessorCompany.get(b.lessor_id)
    return {"equipment_name": f"{eq.equipment_name} ({eq.reg_no})" if eq else b.equipment_id,
            "equipment_type": eq.equipment_type if eq else "",
            "site_name": site.site_name if site else "", "lessee_name": lse.company_name if lse else "",
            "lessor_name": lsr.company_name if lsr else ""}


def company_summary(lessee_id: str, ym: str, lessor_id: str = "") -> Dict[str, Any]:
    """임차 회사(건설사) 기준 월별 합산 청구서: 현장 → 장비별 라인."""
    month_bounds(ym)
    led = ledger(lessor_id=lessor_id, lessee_id=lessee_id)
    rows = [r for r in led["bills"] if r["ym"] == ym]
    sites: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        s = sites.setdefault(r["site_id"], {"site_id": r["site_id"], "site_name": r["site_name"], "lines": [],
                                            "supply_amount": 0, "vat": 0, "total": 0, "outstanding": 0})
        s["lines"].append(r)
        for k in ("supply_amount", "vat", "total", "outstanding"):
            s[k] += r[k]
    lessee = LesseeCompany.get(lessee_id)
    return {"lessee_id": lessee_id, "lessee_name": lessee.company_name if lessee else "", "ym": ym,
            "sites": list(sites.values()), "equipment_count": len(rows),
            "supply_amount": sum(r["supply_amount"] for r in rows), "vat": sum(r["vat"] for r in rows),
            "total": sum(r["total"] for r in rows), "outstanding": sum(r["outstanding"] for r in rows),
            "delay_interest": sum(r["delay_interest"] for r in rows)}


# ── 홈택스 전자세금계산서 일괄발행 CSV (회사 단위 합산) ──
HOMETAX_HEADERS = [
    "전자(세금)계산서 종류", "작성일자",
    "공급자 등록번호", "공급자 종사업장번호", "공급자 상호", "공급자 성명", "공급자 사업장주소", "공급자 업태", "공급자 종목", "공급자 이메일",
    "공급받는자 등록번호", "공급받는자 종사업장번호", "공급받는자 상호", "공급받는자 성명", "공급받는자 사업장주소",
    "공급받는자 업태", "공급받는자 종목", "공급받는자 이메일1", "공급받는자 이메일2",
    "공급가액", "세액", "비고",
]
for _i in range(1, 5):
    HOMETAX_HEADERS += [f"일자{_i}", f"품목{_i}", f"규격{_i}", f"수량{_i}", f"단가{_i}", f"공급가액{_i}", f"세액{_i}", f"품목비고{_i}"]
HOMETAX_HEADERS += ["현금", "수표", "어음", "외상미수금", "영수(01)/청구(02)"]


def hometax_csv(lessor_id: str, ym: str, mark: bool = True) -> Tuple[str, int]:
    """임대사의 해당 월 청구서를 건설사별로 합산해 1장씩 발행할 홈택스 일괄발행 CSV를 만든다."""
    _, m_last = month_bounds(ym)
    lessor = LessorCompany.must(lessor_id)
    bills = [b for b in EquipBill.find(lessor_id=lessor_id, ym=ym) if b.total > 0]
    by_lessee: Dict[str, List[EquipBill]] = defaultdict(list)
    for b in bills:
        by_lessee[b.lessee_id].append(b)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(HOMETAX_HEADERS)
    day = m_last.strftime("%Y%m%d")
    for lessee_id, group in by_lessee.items():
        lessee = LesseeCompany.get(lessee_id)
        items = _invoice_items(group)
        row = ["01", day,
               lessor.biz_no.replace("-", ""), "", lessor.company_name, lessor.ceo_name, lessor.address, "임대업", "건설기계대여", lessor.tax_email,
               (lessee.biz_no if lessee else "").replace("-", ""), "", lessee.company_name if lessee else "",
               lessee.ceo_name if lessee else "", lessee.address if lessee else "", "건설업", "", lessee.tax_email if lessee else "", "",
               sum(b.supply_amount for b in group), sum(b.vat for b in group), f"{ym} 건설기계 임대료 (장비 {len(group)}대 합산)"]
        for it in items + [None] * (4 - len(items)):
            row += ([m_last.strftime("%d"), it["name"], it["spec"], 1, it["supply"], it["supply"], it["vat"], it["note"]]
                    if it else [""] * 8)
        row += ["", "", "", "", "02"]
        w.writerow(row)
    if mark:
        for b in bills:
            b.tax_invoice_exported_at = now_iso()
            b.save()
    return "﻿" + buf.getvalue(), len(by_lessee)


def _invoice_items(group: List[EquipBill]) -> List[Dict[str, Any]]:
    def item(name: str, spec: str, bs: List[EquipBill], note: str) -> Dict[str, Any]:
        return {"name": name[:100], "spec": spec[:60], "supply": sum(b.supply_amount for b in bs),
                "vat": sum(b.vat for b in bs), "note": note[:100]}

    if len(group) <= 4:
        out = []
        for b in group:
            eq = Equipment.get(b.equipment_id)
            site = WorkSite.get(b.site_id)
            out.append(item(f"{eq.equipment_name if eq else '장비'} 임대료", eq.reg_no if eq else "", [b],
                            f"{site.site_name if site else ''} {b.period_start}~{b.period_end}"))
        return out
    by_site: Dict[str, List[EquipBill]] = defaultdict(list)
    for b in group:
        by_site[b.site_id].append(b)
    out = []
    for sid, bs in by_site.items():
        site = WorkSite.get(sid)
        out.append(item(f"{site.site_name if site else '현장'} 건설기계 임대료", f"장비 {len(bs)}대", bs, ""))
    if len(out) > 4:
        rest = out[3:]
        out = out[:3] + [{"name": f"기타 현장 외 {len(rest)}건 임대료", "spec": "", "note": "",
                          "supply": sum(r["supply"] for r in rest), "vat": sum(r["vat"] for r in rest)}]
    return out
