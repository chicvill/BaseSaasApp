"""포트(읽기 전용 원본)에서 SQLite 저장소로 가져온다. 순수 로직: 저장소는 upsert/start_run/finish_run 만 쓴다.

- 멱등: 같은 원본을 두 번 가져와도 행이 늘지 않는다(두 번째는 모두 unchanged).
- 가져온 뒤 원본 합계와 저장소 합계를 대조해 summary 에 넣는다. 다르면 reconciled=False.
- 원본의 이상 징후는 버리지 않고 import_issues 에 남긴다(예외로 처리하거나 숨기지 않는다).
"""
from collections import Counter
from typing import Any, Dict, List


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
    for p in pays:
        stats["payments"][store.upsert("payments", entity_id, p["payment_id"], {
            **p, "contract_source_id": p.get("contract_id", ""), "building_source_id": p.get("building_id", "")})] += 1
    for x in exps:
        stats["expenses"][store.upsert("expenses", entity_id, x["expense_id"], {
            **x, "building_source_id": x.get("building_id", ""), "expense_date": x["date"]})] += 1

    # 대조: 원본에서 읽은 합계 == 저장소 합계 (이 법인에 지금까지 가져온 전체 기준이므로 범위가 같을 때만 의미가 있다)
    n, total_paid, total_exp = store.sums(entity_id)
    src_n, src_paid, src_exp = len(pays), sum(p["total_amount"] for p in pays), sum(x["amount"] for x in exps)
    reconciled = (n, total_paid, total_exp) == (src_n, src_paid, src_exp)

    issues = list(source.data_quality(as_of)) if hasattr(source, "data_quality") else []
    if not reconciled:
        issues.append({"kind": "reconcile_mismatch", "store": [n, total_paid, total_exp], "source": [src_n, src_paid, src_exp],
                       "hint": "다른 기간을 먼저 가져온 적이 있으면 정상일 수 있다"})
    summary = {"run_id": run_id, "counts": {t: dict(c) for t, c in stats.items()}, "reconciled": reconciled,
               "payments_total": src_paid, "expenses_total": src_exp}
    store.finish_run(run_id, summary, issues)
    return summary
