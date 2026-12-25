"""포트(읽기 전용 원본)에서 SQLite 저장소로 가져온다. 순수 로직: 저장소는 upsert/start_run/finish_run 만 쓴다.

- 멱등: 같은 원본을 두 번 가져와도 행이 늘지 않는다(두 번째는 모두 unchanged).
- 가져온 뒤 원본 합계와 저장소 합계를 대조해 summary 에 넣는다. 다르면 reconciled=False.
- 원본에서 취소(VOIDED)한 수납이 이미 들어와 있으면 저장소에서 빼고, 감사 로그와 import_issues 에 남긴다.
  원본에 행이 아예 없는 경우는 지우지 않는다(일부만 읽은 원본일 수 있다).
  지출은 Rent3 가 취소 표시 없이 지우므로, 원본에서 사라진 지출은 지우지 않고 import_issues 로 알리기만 한다.
- 원본의 이상 징후는 버리지 않고 import_issues 에 남긴다(예외로 처리하거나 숨기지 않는다).
"""
from collections import Counter
from datetime import datetime
import re
from typing import Any, Dict, List

from . import audit


def import_from_rent3(store, entity_id: str, source, as_of: str, start: str, end: str) -> Dict[str, Any]:
    run_id = store.start_run(entity_id, as_of, start, end)
    stats: Dict[str, Counter] = {t: Counter() for t in ("properties", "contracts", "payments", "expenses")}

    pays: List[Dict[str, Any]] = list(source.payments(entity_id, start, end))
    exps: List[Dict[str, Any]] = list(source.expenses(entity_id, start, end))

    for b in source.buildings(entity_id):
        stats["properties"][store.upsert("properties", entity_id, b["building_id"], b)] += 1
    for c in source.contracts(entity_id, as_of):
        stats["contracts"][store.upsert("contracts", entity_id, c["contract_id"], {
            **c, "building_source_id": c.get("building_id", "")})] += 1
    # 퇴실·취소로 끝난 계약: 이미 가져온 것만 상태를 갱신한다(과거 계약을 새로 들이지 않는다)
    known = {r["source_id"] for r in store.rows("contracts", entity_id)}
    if hasattr(source, "closed_contracts"):
        for c in source.closed_contracts(entity_id, as_of):
            if c["contract_id"] in known:
                stats["contracts"][store.upsert("contracts", entity_id, c["contract_id"], {
                    **c, "building_source_id": c.get("building_id", "")})] += 1
    for p in pays:
        stats["payments"][store.upsert("payments", entity_id, p["payment_id"], {
            **p, "contract_source_id": p.get("contract_id", ""), "building_source_id": p.get("building_id", "")})] += 1
    for x in exps:
        stats["expenses"][store.upsert("expenses", entity_id, x["expense_id"], {
            **x, "building_source_id": x.get("building_id", ""), "expense_date": x["date"]})] += 1

    removed: List[Dict[str, Any]] = []
    for sid in (source.voided_payment_ids(entity_id) if hasattr(source, "voided_payment_ids") else []):
        row = store.db.execute("SELECT * FROM payments WHERE entity_id=? AND source_id=?", (entity_id, sid)).fetchone()
        if row is None or sid.startswith("manual:"):
            continue
        before = {k: row[k] for k in row.keys() if k != "source_hash"}
        store.db.execute("DELETE FROM payments WHERE entity_id=? AND source_id=?", (entity_id, sid))
        audit.append(store, entity_id, datetime.now().isoformat(timespec="seconds"), "import", "PAYMENT_VOID_SYNC",
                     f"payments:{sid}", before, {"reason": "원본(Rent3)에서 취소됨", "import_run": run_id}, commit=False)
        removed.append({"kind": "voided_payment_removed", "payment_id": sid, "unit_no": before.get("unit_no", ""),
                        "billing_month": before.get("billing_month", ""), "total_amount": before.get("total_amount", 0)})
    if removed:
        stats["payments"]["voided_removed"] = len(removed)

    # 건물 설정의 신고 대상 호실(income_tax_rooms)에서 제외된 호실의 기존 동기화 데이터(계약·청구·수납·미발행 계산서·자동 보증금)를 정리한다
    allowed_rooms = source.included_rooms() if hasattr(source, "included_rooms") else None
    if allowed_rooms is not None:
        def _clean_rn(v: Any) -> str:
            return re.sub(r"\s+", "", str(v or "")).rstrip("호")

        excl_cids = [
            r["source_id"]
            for r in store.rows("contracts", entity_id)
            if not str(r["source_id"]).startswith("manual:") and _clean_rn(r["unit_no"]) not in allowed_rooms
        ]
        excl_pids = [
            r["source_id"]
            for r in store.rows("payments", entity_id)
            if not str(r["source_id"]).startswith("manual:") and _clean_rn(r["unit_no"]) not in allowed_rooms
        ]
        if excl_cids or excl_pids:
            for cid in excl_cids:
                store.db.execute("DELETE FROM charges WHERE entity_id=? AND contract_source_id=?", (entity_id, cid))
                store.db.execute("DELETE FROM invoices WHERE entity_id=? AND contract_source_id=? AND status!='ISSUED'", (entity_id, cid))
                if store.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='deposit_ledger'").fetchone():
                    store.db.execute(
                        "DELETE FROM deposit_ledger WHERE entity_id=? AND contract_source_id=? AND memo='계약서 기준 초기 보증금 수납 일괄 반영'",
                        (entity_id, cid),
                    )
                store.db.execute("DELETE FROM contracts WHERE entity_id=? AND source_id=?", (entity_id, cid))
            for pid in excl_pids:
                store.db.execute("DELETE FROM payments WHERE entity_id=? AND source_id=?", (entity_id, pid))
            audit.append(
                store, entity_id, datetime.now().isoformat(timespec="seconds"), "import", "ROOM_FILTER_SYNC",
                "income_tax_rooms", None,
                {"included_rooms": sorted(allowed_rooms), "removed_contracts": len(excl_cids), "removed_payments": len(excl_pids), "import_run": run_id},
                commit=False,
            )

    present = source.expense_ids(entity_id) if hasattr(source, "expense_ids") else None
    gone: List[Dict[str, Any]] = []
    if present is not None:
        present_set = set(present)
        for row in store.rows("expenses", entity_id):
            sid = row["source_id"]
            if sid in present_set or sid.startswith("manual:"):
                continue
            gone.append({"kind": "expense_missing_in_source", "expense_id": sid, "expense_date": row["expense_date"],
                         "title": row["title"], "amount": row["amount"],
                         "hint": "원본(Rent3)에서 없어졌다. 법인 장부에는 남아 있으니 확인해서 정리한다"})

    there = source.contract_ids(entity_id) if hasattr(source, "contract_ids") else None
    if there is not None:
        there_set = set(there)
        for row in store.rows("contracts", entity_id):
            if row["source_id"] not in there_set:
                gone.append({"kind": "contract_missing_in_source", "contract_id": row["source_id"], "unit_no": row["unit_no"],
                             "hint": "원본(Rent3)에서 계약이 없어졌다. 법인 장부에는 남아 있어 청구가 계속될 수 있다"})

    # 대조: 원본에서 읽은 합계 == 저장소 합계 (이 법인에 지금까지 가져온 전체 기준이므로 범위가 같을 때만 의미가 있다)
    n, total_paid, total_exp = store.sums(entity_id)
    src_n, src_paid, src_exp = len(pays), sum(p["total_amount"] for p in pays), sum(x["amount"] for x in exps)
    reconciled = (n, total_paid, total_exp) == (src_n, src_paid, src_exp)

    issues = list(source.data_quality(as_of)) if hasattr(source, "data_quality") else []
    issues.extend(removed)
    issues.extend(gone)
    if not reconciled:
        issues.append({"kind": "reconcile_mismatch", "store": [n, total_paid, total_exp], "source": [src_n, src_paid, src_exp],
                       "hint": "다른 기간을 먼저 가져온 적이 있으면 정상일 수 있다"})
    summary = {"run_id": run_id, "counts": {t: dict(c) for t, c in stats.items()}, "reconciled": reconciled,
               "payments_total": src_paid, "expenses_total": src_exp}
    store.finish_run(run_id, summary, issues)
    return summary
