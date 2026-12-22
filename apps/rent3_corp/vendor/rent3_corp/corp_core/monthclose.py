"""월 마감 리허설: 가져오기 → 청구 → 발행 대상 → 입금 매칭 → 감가상각 → 보고 → 세무사 자료까지 한 사이클.
각 단계는 OK / WARN / BLOCK 과 사유를 돌려준다. 세금계산서 발행 처리나 수납 기록은 하지 않는다(사람이 하는 단계)."""
import calendar
from datetime import date
from typing import Any, Dict, List, Optional

from . import assets, audit, billing, invoices, reports
from .importer import import_from_rent3


def _fy_end(ym: str, fye: int) -> str:
    y, m = int(ym[:4]), int(ym[5:7])
    return f"{y if m <= fye else y + 1:04d}-{fye:02d}"


def run(store, entity_id: str, ym: str, source, rules, as_of: date, actor: str, at: str,
        range_start: str = "2000-01-01", bank_csv: Optional[str] = None, package_path: Optional[str] = None) -> Dict[str, Any]:
    steps: List[Dict[str, Any]] = []
    def add(name, status, detail, **extra): steps.append({"step": name, "status": status, "detail": detail, **extra})

    ent = store.get_entity(entity_id)
    # 마감일 = 마감월 말일. 마감 이후(당월 말 뒤)에 들어온 수납·일자는 이번 마감에 넣지 않는다.
    last_day = date(int(ym[:4]), int(ym[5:7]), calendar.monthrange(int(ym[:4]), int(ym[5:7]))[1])
    as_of = min(as_of, last_day)
    imp = import_from_rent3(store, entity_id, source, as_of.isoformat(), range_start, last_day.isoformat())
    unack = [i for i in store.issues(store.db.execute("SELECT MAX(id) m FROM import_runs WHERE entity_id=?", (entity_id,)).fetchone()["m"]) if not i["acknowledged"]]
    add("1 가져오기", "OK" if imp["reconciled"] and not unack else "WARN",
        f"합계 대조 {'일치' if imp['reconciled'] else '불일치'}, 확인 안 한 이슈 {len(unack)}건", issues=len(unack))
    if not imp["reconciled"]:
        add("중단", "BLOCK", "가져온 합계가 원본과 달라 이후 단계를 진행하지 않습니다.")
        return _finish(store, entity_id, steps, actor, at)

    ch = billing.generate_charges(store, entity_id, ym, rules)
    add("2 청구 생성", "OK", f"신규 {ch['inserted']} · 변경 {ch['updated']} · 동일 {ch['unchanged']}")

    inv = invoices.plan_invoices(store, entity_id, ym, rules)
    blocked = [r for r in store.db.execute("SELECT contract_source_id, ym FROM invoices WHERE entity_id=? AND ym=? AND status='BLOCKED'", (entity_id, ym))]
    ready = store.db.execute("SELECT COUNT(*) c FROM invoices WHERE entity_id=? AND ym=? AND status='READY'", (entity_id, ym)).fetchone()["c"]
    add("3 세금계산서 대상", "WARN" if blocked or inv["changed_after_issue"] else "OK",
        f"발행 가능 {ready}건, 보류 {len(blocked)}건, 발행 후 변경 {inv['changed_after_issue']}건", blocked=[dict(b) for b in blocked])

    if bank_csv is None:
        add("4 입금 매칭", "WARN", "은행 CSV가 제공되지 않아 건너뜀")
    else:
        parsed = reports.parse_bank_csv(bank_csv)
        m = reports.match_deposits(parsed["deposits"], store, entity_id, as_of, rules)
        cnt = {k: sum(1 for x in m if x["status"] == k) for k in ("MATCHED", "CANDIDATE", "UNMATCHED", "DUPLICATE_IN_FILE", "ALREADY_RECORDED")}
        add("4 입금 매칭", "WARN" if cnt["CANDIDATE"] or cnt["UNMATCHED"] or cnt["DUPLICATE_IN_FILE"] else "OK", f"{cnt} (수납 기록은 사람이 확인 후 입력)", matches=m)

    if store.rows("assets", entity_id):
        d = assets.generate_depreciation(store, entity_id, _fy_end(ym, ent["fiscal_year_end_month"]))
        add("5 감가상각", "OK", f"상각표 {sum(d.values())}행 (신규 {d['inserted']})")
    else:
        add("5 감가상각", "WARN", "등록된 자산이 없음")

    ag = reports.aging(store, entity_id, as_of, rules)
    s = "WARN" if ag["total"] or ag["excluded_no_payment_records"] else "OK"
    add("6 미수금", s, f"미수 합계 {ag['total']:,}원, 수납 기록 없는 계약 {len(ag['excluded_no_payment_records'])}건(기록 누락 확인)")
    pl = reports.pnl(store, entity_id, f"{ym[:4]}-01", ym, rules)
    add("7 손익(연초~마감월)", "WARN" if pl["needs_review_accounts"] else "OK", f"수익 {pl['revenue']['계']:,} · 비용 {pl['total_expenses']:,} · 영업이익 {pl['operating_profit']:,}")
    vc = reports.vacancy(store, entity_id, as_of)
    add("8 공실", "OK", f"공실 {len(vc['vacant'])}호 / 입주 {len(vc['occupied'])}호")

    if package_path:
        pk = reports.accountant_package(store, entity_id, f"{ym[:4]}-01", ym, as_of, rules, package_path, actor, at)
        add("9 세무사 자료", "OK", f"파일 {len(pk['files'])}개 + 목록", path=package_path)
    v = audit.verify(store, entity_id)
    add("10 감사 로그 검증", "OK" if v["ok"] else "BLOCK", f"{v['count']}건, 마지막 해시 {v['last_hash'][:12]} (월말마다 별도 보관 권장)", last_hash=v["last_hash"])
    return _finish(store, entity_id, steps, actor, at)


def _finish(store, entity_id, steps, actor, at):
    worst = "BLOCK" if any(s["status"] == "BLOCK" for s in steps) else "WARN" if any(s["status"] == "WARN" for s in steps) else "OK"
    audit.append(store, entity_id, at, actor, "MONTH_CLOSE_REHEARSAL", "", None, {"result": worst, "steps": len(steps)})
    return {"result": worst, "steps": steps}
