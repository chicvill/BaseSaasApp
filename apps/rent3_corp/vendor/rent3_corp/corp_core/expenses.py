"""비용 기록: 계정과목 매핑, 증빙 검증, 첨부 해시, 결재 필요 단계 판정(기준표 조회만; 결재 상태 머신은 P5)."""
import hashlib
import json
from pathlib import Path
from typing import Any, Dict, List, Optional

CONFIG = Path(__file__).resolve().parents[1] / "config"
EVIDENCE = {"TAX_INVOICE", "INVOICE", "CARD", "CASH_RECEIPT", "RECEIPT", "NONE"}
NEEDS_DOC = EVIDENCE - {"NONE"}


def load_account_map(path: Optional[Path] = None) -> Dict[str, Any]:
    return json.loads(Path(path or CONFIG / "account_map.json").read_text(encoding="utf-8"))


def account_of(category: str, amap: Dict[str, Any]) -> Dict[str, Any]:
    """Rent3 지출 분류 → 계정과목. 모르는 분류는 추측하지 않고 '미분류'로 돌려 검토 대상으로 표시한다."""
    code = amap.get("rent3_category_map", {}).get(category)
    if code is None or code not in amap["map"]:
        return {"code": None, "name": "미분류", "review": True, "note": f"분류 '{category}' 매핑 없음"}
    note = amap.get("category_review_notes", {}).get(category, "")
    return {"code": code, "name": amap["map"][code]["name"], "review": bool(note), "note": note}


def validate_expense(e: Dict[str, Any], attachments: int = 0) -> List[Dict[str, str]]:
    """문제 목록 [{level, code, msg}]. error 가 있으면 확정 불가."""
    out = []
    def add(level, code, msg): out.append({"level": level, "code": code, "msg": msg})
    if e["amount"] <= 0:
        add("error", "AMOUNT", "금액은 0보다 커야 합니다.")
    if e["evidence_type"] not in EVIDENCE:
        add("error", "EVIDENCE_TYPE", f"알 수 없는 증빙 종류: {e['evidence_type']}")
    elif e["evidence_type"] == "NONE" and not e.get("reference_only"):
        add("warn", "NO_EVIDENCE", "증빙 없음 — 비용 인정이 어려울 수 있습니다(세무사 확인).")
    elif e["evidence_type"] in NEEDS_DOC and attachments == 0 and not e.get("reference_only"):
        add("warn", "NO_ATTACHMENT", "증빙 파일이 첨부되지 않았습니다.")
    if not e.get("vendor"):
        add("warn", "NO_VENDOR", "거래처가 없습니다.")
    return out


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def attach(store, entity_id: str, ref_table: str, ref_source_id: str, path: str, filename: str = "") -> str:
    """첨부 등록: 파일 해시·크기 저장. 같은 파일(같은 해시) 재등록은 무시('duplicate')."""
    p = Path(path)
    sha = sha256_file(str(p))
    cur = store.db.execute("SELECT 1 FROM attachments WHERE entity_id=? AND ref_table=? AND ref_source_id=? AND sha256=?",
                           (entity_id, ref_table, ref_source_id, sha)).fetchone()
    if cur:
        return "duplicate"
    store.db.execute("INSERT INTO attachments (entity_id,ref_table,ref_source_id,filename,path,sha256,size) VALUES (?,?,?,?,?,?,?)",
                     (entity_id, ref_table, ref_source_id, filename or p.name, str(p), sha, p.stat().st_size))
    store.db.commit()
    return "added"


def verify_attachments(store, entity_id: str) -> List[Dict[str, str]]:
    """저장된 해시와 현재 파일을 비교. 바뀌었거나 없어진 첨부 목록."""
    bad = []
    for r in store.rows("attachments", entity_id):
        p = Path(r["path"])
        if not p.exists():
            bad.append({"id": r["id"], "path": r["path"], "problem": "MISSING"})
        elif sha256_file(str(p)) != r["sha256"]:
            bad.append({"id": r["id"], "path": r["path"], "problem": "CHANGED"})
    return bad


def approval_steps(amount: int, kind: str = "EXPENSE", rules: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """금액·종류로 필요한 결재 단계. 반환 {steps, approvers:[[역할…],…]}. needs_review 기준표."""
    r = rules or json.loads((CONFIG / "approval_rules.json").read_text(encoding="utf-8"))
    if kind != "EXPENSE":
        if kind in r["always_one_step"]:
            return {"steps": 1, "approvers": r["one_step_approvers"]}
        raise ValueError(f"알 수 없는 결재 종류: {kind}")
    for t in r["expense_tiers"]:
        if amount >= t["min"] and (t["max"] is None or amount < t["max"]):
            return {"steps": t["steps"], "approvers": t["approvers"]}
    raise ValueError("금액이 기준표 범위 밖입니다.")


def monthly_totals(store, entity_id: str, amap: Dict[str, Any]) -> Dict[str, Dict[str, int]]:
    """월 × 계정과목 합계(참고용 제외)."""
    out: Dict[str, Dict[str, int]] = {}
    for x in store.rows("expenses", entity_id):
        if x["reference_only"]:
            continue
        acc = account_of(x["category"], amap)["name"]
        ym = x["expense_date"][:7]
        out.setdefault(ym, {})
        out[ym][acc] = out[ym].get(acc, 0) + x["amount"]
    return out
