"""전자세금계산서 발행 대상 산출·검증·상태 관리. 홈택스 양식과 무관한 순수 로직(저장소는 덕 타이핑).

- 대상: 과세 계약(vat_target)의 BILLABLE 월 청구. 전세 계약은 관리비만 대상(보증금 간주임대료는 미구현).
- 작성일자(공급시기)는 Rent3 처럼 약정 납입일을 쓴다. 이 기준과 발급 기한(익월 10일)은 일반 지식이라 세무사 확인 필요(규칙 파일에 needs_review).
- 발행 상태: BLOCKED(필수값 부족·검증 실패) → READY → ISSUED. 이미 ISSUED 인 건은 금액을 덮어쓰지 않고 changed_after_issue 로 표시한다.
- 앱은 홈택스에 발행하지 않는다. 사용자가 홈택스에서 발행한 뒤 승인번호를 기록(mark_issued)한다.
"""
import json
import re
from datetime import date
from fractions import Fraction
from typing import Any, Dict, List, Optional

from . import billing, taxrules, vat
from .parties import is_valid_business_number

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]{2,}$")
NTS_NO_RE = re.compile(r"^\d{8}-?\d{8}-?\d{8}$")        # 예: 20261001-41000000-12345678 (Rent3 코드 주석의 24자리 형식)


def _deadline(write_date: str, day: int) -> str:
    y, m = int(write_date[:4]), int(write_date[5:7])
    y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return date(y, m, min(day, 28)).isoformat()


def build_invoice(contract: Dict[str, Any], charge: Dict[str, Any], rules: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """월 청구 1건 → 세금계산서 초안(dict). 대상이 아니면 None."""
    if not contract.get("vat_target") or charge["rule_state"] != "BILLABLE" or not (charge["rent"] + charge["maintenance"]):
        return None
    on = charge["ym"] + "-28"
    mode, rate = taxrules.value(rules, "vat_rounding", on), taxrules.value(rules, "vat_rate", on)
    rent, maint = charge["rent"], charge["maintenance"]
    if contract.get("vat_separate", True):
        tax, rent_supply, maint_supply = charge["vat"], rent, maint
        rent_tax = vat.vat_exclusive(rent, rate, mode) if maint else tax
    else:                                           # 부가세 포함 계약: 합계에서 부가세를 떼어 공급가액을 만든다
        tax = vat.vat_inclusive(rent + maint, rate, mode)
        rent_tax = vat.vat_inclusive(rent, rate, mode) if maint else tax
        rent_supply = rent - rent_tax
        maint_supply = (rent + maint - tax) - rent_supply
    maint_tax = tax - rent_tax                      # 품목 세액의 합이 세액 합계와 항상 같도록 나머지를 관리비 품목에 둔다
    write_date = (billing.due_date(contract, charge["ym"]) or date(1900, 1, 1)).isoformat()
    return {
        "contract_source_id": contract["contract_id"], "ym": charge["ym"], "write_date": write_date,
        "issue_deadline": _deadline(write_date, taxrules.value(rules, "invoice_issue_deadline_day", on)),
        "rent_supply": rent_supply, "maint_supply": maint_supply, "rent_tax": rent_tax, "maint_tax": maint_tax, "supply_amount": rent_supply + maint_supply,
        "tax_amount": tax, "total_amount": rent_supply + maint_supply + tax,
        "buyer_biz_no": re.sub(r"\D", "", contract.get("tenant_biz_no") or ""), "buyer_name": contract.get("tenant_company") or "",
        "buyer_ceo": contract.get("tenant_ceo") or "", "buyer_email": contract.get("tenant_email") or "",
        "_rate": str(rate), "_mode": mode,
    }


def kbytes(s: str) -> int:
    """홈택스 양식의 길이 기준(byte): 영문·숫자 1, 한글 등 2."""
    return sum(2 if ord(ch) > 127 else 1 for ch in s or "")


# 양식 '항목설명' 시트의 길이 제한(byte). 넘으면 업로드 오류가 나므로 출력 전에 막는다
LIMITS = {"supplier_name": 70, "supplier_ceo": 30, "supplier_address": 150, "supplier_biz_type": 40, "supplier_biz_item": 60,
          "supplier_email": 40, "buyer_name": 70, "buyer_ceo": 30, "buyer_email": 40}


def validate_invoice(inv: Dict[str, Any], supplier: Dict[str, Any]) -> List[Dict[str, str]]:
    """[{'level': 'error'|'warn', 'code': ..., 'message': ...}]. error 가 하나라도 있으면 BLOCKED."""
    r: List[Dict[str, str]] = []

    def err(code, msg): r.append({"level": "error", "code": code, "message": msg})

    sup_vals = {"supplier_name": supplier.get("name"), "supplier_ceo": supplier.get("rep_name"), "supplier_address": supplier.get("hq_address"),
                "supplier_biz_type": supplier.get("biz_type"), "supplier_biz_item": supplier.get("biz_item"), "supplier_email": supplier.get("contact_email")}
    for k, v in {**sup_vals, "buyer_name": inv["buyer_name"], "buyer_ceo": inv["buyer_ceo"], "buyer_email": inv["buyer_email"]}.items():
        if kbytes(v or "") > LIMITS[k]:
            err("TOO_LONG_" + k.upper(), f"{k} 가 양식 길이 제한({LIMITS[k]}byte, 한글 2byte)을 넘습니다.")

    if not is_valid_business_number(supplier.get("business_no", "")):
        err("SUPPLIER_BIZ_NO", "공급자(법인) 사업자등록번호가 없거나 형식(체크섬)이 올바르지 않습니다.")
    for k, label in (("name", "상호"), ("rep_name", "대표자"), ("hq_address", "주소")):
        if not (supplier.get(k) or "").strip():
            err("SUPPLIER_" + k.upper(), f"공급자 {label}가 비어 있습니다.")
    if not is_valid_business_number(inv["buyer_biz_no"]):
        err("BUYER_BIZ_NO", "공급받는자 사업자등록번호가 없거나 형식(체크섬)이 올바르지 않습니다. 사업자가 아닌 임차인이면 세금계산서 대상이 아닐 수 있습니다.")
    if not inv["buyer_name"].strip():
        err("BUYER_NAME", "공급받는자 상호가 비어 있습니다.")
    if not inv["buyer_ceo"].strip():
        err("BUYER_CEO", "공급받는자 성명(대표자)이 비어 있습니다. 양식의 필수 항목입니다.")
    if not EMAIL_RE.match(inv["buyer_email"] or ""):
        r.append({"level": "warn", "code": "BUYER_EMAIL", "message": "공급받는자 이메일이 없거나 형식이 올바르지 않습니다. 양식상 필수는 아니지만 발급 내역 수신에 필요합니다."})
    if inv["rent_supply"] + inv["maint_supply"] != inv["supply_amount"] or inv["rent_tax"] + inv["maint_tax"] != inv["tax_amount"]:
        err("ITEM_SUM", "품목별 금액의 합이 합계와 다릅니다.")
    if inv["supply_amount"] <= 0 or inv["tax_amount"] <= 0:
        err("AMOUNT", "공급가액·세액이 0 이하입니다.")
    delta = abs(Fraction(inv["tax_amount"]) - Fraction(inv["supply_amount"]) * Fraction(inv["_rate"]))
    if delta >= 1:
        err("TAX_RATIO", "세액이 공급가액의 법정 비율과 1원 이상 다릅니다.")
    elif delta > 0:
        r.append({"level": "warn", "code": "TAX_ROUNDING",
                  "message": f"세액이 공급가액×세율과 {float(delta):.2f}원 차이가 납니다(반올림 방식: {inv['_mode']}). 홈택스가 절사 기준으로 검증하는지 확인이 필요합니다."})
    return r


def plan_invoices(store, entity_id: str, up_to_ym: str, rules: List[Dict[str, Any]]) -> Dict[str, int]:
    """저장소의 청구에서 발행 대상을 만들고 invoices 테이블에 반영한다(멱등)."""
    ent = dict(store.get_entity(entity_id))
    supplier = {k: ent[k] for k in ("business_no", "name", "rep_name", "hq_address", "biz_type", "biz_item", "contact_email")}
    counts = {"inserted": 0, "updated": 0, "unchanged": 0, "changed_after_issue": 0, "skipped_cancelled": 0}
    contracts = {r["source_id"]: billing.contract_from_row(r) for r in store.rows("contracts", entity_id)}
    for ch in store.rows("charges", entity_id):
        ch = dict(ch)
        if ch["ym"] > up_to_ym or ch["contract_source_id"] not in contracts:
            continue
        inv = build_invoice(contracts[ch["contract_source_id"]], ch, rules)
        if inv is None:
            continue
        reasons = validate_invoice(inv, supplier)
        status = "BLOCKED" if any(x["level"] == "error" for x in reasons) else "READY"
        cols = ["write_date", "issue_deadline", "rent_supply", "maint_supply", "rent_tax", "maint_tax", "supply_amount", "tax_amount", "total_amount",
                "buyer_biz_no", "buyer_name", "buyer_ceo", "buyer_email"]
        old = store.db.execute("SELECT * FROM invoices WHERE entity_id=? AND contract_source_id=? AND ym=?",
                               (entity_id, inv["contract_source_id"], inv["ym"])).fetchone()
        if old is None:
            store.db.execute(f"INSERT INTO invoices (entity_id,contract_source_id,ym,{','.join(cols)},status,reasons_json) VALUES (?,?,?,{','.join('?' * len(cols))},?,?)",
                             (entity_id, inv["contract_source_id"], inv["ym"], *[inv[c] for c in cols], status, json.dumps(reasons, ensure_ascii=False)))
            counts["inserted"] += 1
        elif old["status"] == "CANCELLED":
            counts["skipped_cancelled"] += 1
        elif old["status"] == "ISSUED":
            if any(old[c] != inv[c] for c in ("supply_amount", "tax_amount", "total_amount", "buyer_biz_no")):
                store.db.execute("UPDATE invoices SET changed_after_issue=1 WHERE id=?", (old["id"],))
                counts["changed_after_issue"] += 1
            else:
                counts["unchanged"] += 1
        else:
            same = all(old[c] == inv[c] for c in cols) and old["status"] == status and old["reasons_json"] == json.dumps(reasons, ensure_ascii=False)
            if same:
                counts["unchanged"] += 1
            else:
                sets = ",".join(f"{c}=?" for c in cols)
                store.db.execute(f"UPDATE invoices SET {sets},status=?,reasons_json=? WHERE id=?",
                                 (*[inv[c] for c in cols], status, json.dumps(reasons, ensure_ascii=False), old["id"]))
                counts["updated"] += 1
    store.db.commit()
    return counts


def mark_issued(store, entity_id: str, contract_source_id: str, ym: str, nts_confirm_no: str, issued_at: str) -> None:
    """홈택스에서 발행한 뒤 국세청 승인번호를 기록한다. READY 인 건만 가능하다."""
    if not NTS_NO_RE.match(nts_confirm_no or ""):
        raise ValueError("국세청 승인번호 형식(숫자 24자리, 8-8-8)이 아닙니다.")
    row = store.db.execute("SELECT id,status FROM invoices WHERE entity_id=? AND contract_source_id=? AND ym=?",
                           (entity_id, contract_source_id, ym)).fetchone()
    if row is None:
        raise LookupError("해당 세금계산서 대상이 없습니다.")
    if row["status"] != "READY":
        raise ValueError(f"발행 가능 상태(READY)가 아닙니다: {row['status']}")
    dup = store.db.execute("SELECT 1 FROM invoices WHERE nts_confirm_no=? AND nts_confirm_no<>''", (nts_confirm_no,)).fetchone()
    if dup:
        raise ValueError("이미 다른 세금계산서에 기록된 승인번호입니다.")
    store.db.execute("UPDATE invoices SET status='ISSUED', nts_confirm_no=?, issued_at=? WHERE id=?", (nts_confirm_no, issued_at, row["id"]))
    store.db.commit()


def overdue_invoices(store, entity_id: str, today: date) -> List[Dict[str, Any]]:
    """발급 기한이 지났는데 ISSUED 가 아닌 건(BLOCKED·READY). 기한 규칙은 미검토 가정이다."""
    rows = store.db.execute("SELECT * FROM invoices WHERE entity_id=? AND status IN ('BLOCKED','READY') AND issue_deadline < ? ORDER BY issue_deadline",
                            (entity_id, today.isoformat())).fetchall()
    return [dict(r) for r in rows]


def supplier_of(store, entity_id: str) -> Dict[str, Any]:
    e = dict(store.get_entity(entity_id))
    return {k: e[k] for k in ("business_no", "name", "rep_name", "hq_address", "biz_type", "biz_item", "contact_email")}


def export_rows(store, entity_id: str, ym: Optional[str] = None) -> List[Dict[str, Any]]:
    """홈택스 출력 대상(READY). 영수/청구 구분을 붙인다: 해당 귀속월 수납이 합계 이상이면 영수(01), 아니면 청구(02)."""
    q = "SELECT * FROM invoices WHERE entity_id=? AND status='READY'" + (" AND ym=?" if ym else "") + " ORDER BY ym, contract_source_id"
    rows = store.db.execute(q, (entity_id, ym) if ym else (entity_id,)).fetchall()
    if not rows:
        return []
    pq = ("SELECT contract_source_id, billing_month, COALESCE(SUM(total_amount),0) s FROM payments "
          "WHERE entity_id=? AND kind='MONTHLY_RENT'" + (" AND billing_month=?" if ym else "") +
          " GROUP BY contract_source_id, billing_month")
    paid_map = {(r["contract_source_id"], r["billing_month"]): r["s"]
                for r in store.db.execute(pq, (entity_id, ym) if ym else (entity_id,)).fetchall()}
    out = []
    for r in rows:
        d = dict(r)
        paid = paid_map.get((d["contract_source_id"], d["ym"]), 0)
        d["receipt_kind"] = "01" if paid >= d["total_amount"] else "02"
        out.append(d)
    return out
