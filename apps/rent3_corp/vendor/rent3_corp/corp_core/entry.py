"""화면에서 직접 입력하는 기록: 수납, 지출(+증빙 파일), 자산, 세금계산서 발행 표시.
직접 입력한 행의 source_id 는 'manual:<법인내 일련번호>' 이다(Rent3 에서 가져온 행과 구분, 원본 대조에서 제외).
Rent3 와 결합한 뒤에는 같은 거래가 두 번 들어가지 않도록 직접 입력을 끄거나 중복 점검을 한다.
모든 쓰기는 'enter' 권한이 필요하고 감사 로그에 전후 값이 남는다. 가져온 행은 고치지 않는다."""
import base64
import hashlib
import re
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import assets, audit, billing, expenses as ex, invoices
from .approvals import ApprovalError, can


class EntryError(Exception):
    pass


def _need(role: str, manager_sees: bool = False):
    if not can(role, "enter", manager_sees):
        raise EntryError(f"{role} 은(는) 입력 권한이 없습니다.")


def _next_id(store, entity_id: str) -> str:
    store.db.execute("INSERT INTO manual_seq (entity_id,n) VALUES (?,1) ON CONFLICT(entity_id) DO UPDATE SET n=n+1", (entity_id,))
    return f"manual:{store.db.execute('SELECT n FROM manual_seq WHERE entity_id=?', (entity_id,)).fetchone()['n']}"


def _date(s: str, label: str) -> date:
    try:
        return date.fromisoformat(s)
    except (TypeError, ValueError):
        raise EntryError(f"{label} 날짜 형식이 올바르지 않습니다(YYYY-MM-DD).")


def _int(v: Any, label: str) -> int:
    if isinstance(v, bool) or not isinstance(v, int) or v < 0:
        raise EntryError(f"{label} 은(는) 0 이상의 정수여야 합니다.")
    return v


# ---------- 수납 ----------
def record_payment(store, entity_id: str, contract_id: str, billing_month: str, paid_date: str, rent: int, maintenance: int, vat: int,
                   actor: str, role: str, at: str, today: date, allow_duplicate: bool = False) -> str:
    _need(role)
    c = next((r for r in store.rows("contracts", entity_id) if r["source_id"] == contract_id), None)
    if c is None:
        raise EntryError("계약을 찾을 수 없습니다.")
    if not billing.parse_ym(billing_month or ""):
        raise EntryError("귀속월 형식이 올바르지 않습니다(YYYY-MM).")
    pd = _date(paid_date, "입금일")
    if pd > today:
        raise EntryError("입금일이 오늘보다 미래입니다.")
    rent, maintenance, vat = _int(rent, "임대료"), _int(maintenance, "관리비"), _int(vat, "부가세")
    total = rent + maintenance + vat
    if total <= 0:
        raise EntryError("수납 합계가 0원입니다.")
    dup = store.db.execute("SELECT source_id FROM payments WHERE entity_id=? AND contract_source_id=? AND paid_date=? AND total_amount=?",
                           (entity_id, contract_id, paid_date, total)).fetchone()
    if dup and not allow_duplicate:
        raise EntryError(f"같은 계약·날짜·금액의 수납({dup['source_id']})이 이미 있습니다. 정말 별개라면 중복 허용으로 다시 입력하세요.")
    sid = _next_id(store, entity_id)
    vals = {"contract_source_id": contract_id, "building_source_id": c["building_source_id"], "unit_no": c["unit_no"], "billing_month": billing_month,
            "paid_date": paid_date, "rent_amount": rent, "maintenance_amount": maintenance, "vat_amount": vat, "total_amount": total,
            "kind": "MONTHLY_RENT", "is_carryover": 0}
    store.upsert("payments", entity_id, sid, vals)
    audit.append(store, entity_id, at, actor, "PAYMENT_ADD", f"payments:{sid}", None, vals, commit=False)
    store.db.commit()
    return sid


def void_payment(store, entity_id: str, source_id: str, reason: str, actor: str, role: str, at: str) -> None:
    """직접 입력한 수납만 취소(삭제)할 수 있다. 내용은 감사 로그에 남는다. 가져온 수납은 원본(Rent3)에서 고친다."""
    _need(role)
    if not source_id.startswith("manual:"):
        raise EntryError("가져온 수납은 여기서 취소할 수 없습니다(원본에서 수정).")
    if not (reason or "").strip():
        raise EntryError("취소 사유는 필수입니다.")
    row = store.db.execute("SELECT * FROM payments WHERE entity_id=? AND source_id=?", (entity_id, source_id)).fetchone()
    if row is None:
        raise EntryError("수납 건 없음")
    store.db.execute("DELETE FROM payments WHERE entity_id=? AND source_id=?", (entity_id, source_id))
    audit.append(store, entity_id, at, actor, "PAYMENT_VOID", f"payments:{source_id}", {k: row[k] for k in row.keys() if k != "source_hash"}, {"reason": reason.strip()}, commit=False)
    store.db.commit()


# ---------- 지출 ----------
def add_expense(store, entity_id: str, expense_date: str, category: str, title: str, amount: int, vendor: str, evidence_type: str,
                actor: str, role: str, at: str, today: date, building_id: str = "", unit_no: str = "", vendor_tax_type: str = "GENERAL",
                usage_scope: str = "COMMON", vat_deductible: Optional[bool] = None, reference_only: bool = False,
                approval_id: Optional[int] = None) -> Dict[str, Any]:
    """지출 입력. 결재가 필요한 금액이면 같은 금액의 '확정'된 지출 결재 건(approval_id)이 있어야 한다. 반환: {id, issues}."""
    _need(role)
    _date(expense_date, "지출일")
    amt = _int(amount, "금액")
    am = ex.load_account_map()
    if category not in am["rent3_category_map"]:
        raise EntryError(f"알 수 없는 분류: {category}")
    if not (title or "").strip():
        raise EntryError("내용을 입력하세요.")
    issues = ex.validate_expense({"amount": amt, "evidence_type": evidence_type, "vendor": vendor, "reference_only": reference_only})
    if any(i["level"] == "error" for i in issues):
        raise EntryError("; ".join(i["msg"] for i in issues if i["level"] == "error"))
    need = ex.approval_steps(amt)["steps"] if not reference_only else 0
    if need:
        a = store.db.execute("SELECT * FROM approvals WHERE id=? AND entity_id=?", (approval_id, entity_id)).fetchone() if approval_id else None
        if a is None or a["kind"] != "EXPENSE" or a["status"] != "CONFIRMED" or a["amount"] != amt:
            raise EntryError(f"{amt:,}원은 결재가 필요합니다. 같은 금액으로 확정된 지출 결재 건 번호를 입력하세요.")
        if store.db.execute("SELECT 1 FROM manual_links WHERE approval_id=?", (approval_id,)).fetchone():
            raise EntryError("이미 다른 지출에 사용된 결재 건입니다.")
    sid = _next_id(store, entity_id)
    vals = {"building_source_id": building_id, "unit_no": unit_no, "expense_date": expense_date, "category": category, "title": title.strip(), "amount": amt,
            "vendor": vendor, "vendor_tax_type": vendor_tax_type, "evidence_type": evidence_type, "usage_scope": usage_scope,
            "vat_deductible": None if vat_deductible is None else int(vat_deductible), "reference_only": int(reference_only)}
    store.upsert("expenses", entity_id, sid, vals)
    if need:
        store.db.execute("INSERT INTO manual_links (approval_id,entity_id,ref_table,ref_source_id) VALUES (?,?,?,?)", (approval_id, entity_id, "expenses", sid))
    audit.append(store, entity_id, at, actor, "EXPENSE_ADD", f"expenses:{sid}", None, {**vals, "approval_id": approval_id}, commit=False)
    store.db.commit()
    return {"id": sid, "issues": issues}


MAX_UPLOAD = 10 * 1024 * 1024
ALLOWED = {".pdf", ".jpg", ".jpeg", ".png"}
MAGIC = {".pdf": b"%PDF", ".png": b"\x89PNG", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff"}


def add_attachment(store, entity_id: str, expense_id: str, filename: str, content_b64: str, base_dir: Path, actor: str, role: str, at: str) -> str:
    """증빙 파일 저장: 확장자·실제 파일 머리(매직 바이트)·크기 검사, 저장 이름은 해시로 새로 만든다(경로 조작 방지)."""
    _need(role)
    if not store.db.execute("SELECT 1 FROM expenses WHERE entity_id=? AND source_id=?", (entity_id, expense_id)).fetchone():
        raise EntryError("지출 건 없음")
    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED:
        raise EntryError("pdf, jpg, png 파일만 올릴 수 있습니다.")
    try:
        raw = base64.b64decode(content_b64, validate=True)
    except Exception:
        raise EntryError("파일 내용을 읽을 수 없습니다.")
    if not raw or len(raw) > MAX_UPLOAD:
        raise EntryError("파일이 비었거나 10MB 를 넘습니다.")
    if not raw.startswith(MAGIC[ext]):
        raise EntryError("파일 내용이 확장자와 다릅니다.")
    sha = hashlib.sha256(raw).hexdigest()
    d = Path(base_dir) / re.sub(r"[^A-Za-z0-9_.-]", "_", entity_id)
    d.mkdir(parents=True, exist_ok=True)
    path = d / f"{sha[:24]}{ext}"
    path.write_bytes(raw)
    res = ex.attach(store, entity_id, "expenses", expense_id, str(path), re.sub(r"[\\/:*?\"<>|]", "_", Path(filename).name))
    audit.append(store, entity_id, at, actor, "ATTACHMENT_ADD", f"expenses:{expense_id}", None, {"sha256": sha, "size": len(raw), "result": res})
    return res


# ---------- 자산 ----------
def add_asset(store, entity_id: str, name: str, kind: str, acquired_on: str, cost: int, rules, actor: str, role: str, at: str, today: date,
              life_years: Optional[int] = None) -> str:
    _need(role)
    if not billing.parse_ym(acquired_on or ""):
        raise EntryError("취득월 형식이 올바르지 않습니다(YYYY-MM).")
    if not (name or "").strip():
        raise EntryError("자산 이름을 입력하세요.")
    if life_years is not None and not (1 <= life_years <= 100):
        raise EntryError("내용연수는 1~100년이어야 합니다.")
    sid = _next_id(store, entity_id)
    try:
        assets.register_asset(store, entity_id, sid, name.strip(), kind, acquired_on, _int(cost, "취득가"), rules, today.isoformat(), life_years)
    except (ValueError, KeyError) as e:
        raise EntryError(str(e))
    row = store.db.execute("SELECT * FROM assets WHERE entity_id=? AND source_id=?", (entity_id, sid)).fetchone()
    audit.append(store, entity_id, at, actor, "ASSET_ADD", f"assets:{sid}", None, {k: row[k] for k in row.keys() if k != "source_hash"})
    return sid


def dispose_asset(store, entity_id: str, source_id: str, disposed_on: str, actor: str, role: str, at: str) -> None:
    _need(role)
    row = store.db.execute("SELECT * FROM assets WHERE entity_id=? AND source_id=?", (entity_id, source_id)).fetchone()
    if row is None:
        raise EntryError("자산 없음")
    if not billing.parse_ym(disposed_on or "") or disposed_on < row["acquired_on"]:
        raise EntryError("처분월이 올바르지 않습니다(취득월 이후, YYYY-MM).")
    store.db.execute("UPDATE assets SET disposed_on=? WHERE entity_id=? AND source_id=?", (disposed_on, entity_id, source_id))
    store.db.execute("DELETE FROM depreciation WHERE entity_id=? AND asset_source_id=?", (entity_id, source_id))     # 상각표는 다시 생성
    audit.append(store, entity_id, at, actor, "ASSET_DISPOSE", f"assets:{source_id}", {"disposed_on": row["disposed_on"]}, {"disposed_on": disposed_on}, commit=False)
    store.db.commit()


# ---------- 세금계산서 발행 표시 ----------
def mark_invoice_issued(store, entity_id: str, contract_id: str, ym: str, nts_no: str, issued_at_date: str, actor: str, role: str, at: str) -> None:
    _need(role)
    _date(issued_at_date, "발행일")
    try:
        invoices.mark_issued(store, entity_id, contract_id, ym, nts_no, issued_at_date)
    except (ValueError, LookupError) as e:
        raise EntryError(str(e))
    audit.append(store, entity_id, at, actor, "INVOICE_MARK_ISSUED", f"invoices:{contract_id}:{ym}", {"status": "READY"}, {"status": "ISSUED", "nts_confirm_no": nts_no})
