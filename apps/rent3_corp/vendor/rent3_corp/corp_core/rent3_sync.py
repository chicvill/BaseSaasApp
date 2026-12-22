"""법인에 연결된 Rent3 지점의 데이터를 지금 가져온다(화면 단추·명령줄 공용).

가져온 결과는 감사 로그에 남긴다. 원본 폴더는 서버 설정으로만 정하고 화면에서 받지 않는다.
"""
from collections import Counter
from pathlib import Path
from typing import Any, Dict

from adapters.rent3_json import Rent3JsonSource

from . import audit
from .importer import import_from_rent3

FIRST_DAY = "2000-01-01"
REQUIRED = ("buildings.json", "contracts.json", "payments.json")


def sync(store, entity_id: str, pool_dir: str, actor: str, at: str) -> Dict[str, Any]:
    entity = store.get_entity(entity_id)
    if entity is None:
        raise ValueError("법인을 찾을 수 없습니다: %s" % entity_id)
    branch = (entity["source_ref"] or "").strip()
    if not branch:
        raise ValueError("이 법인에 연결된 Rent3 지점이 없습니다. 법인을 만들 때 --branch 로 지점을 정해야 합니다.")
    missing = [n for n in REQUIRED if not (Path(pool_dir) / n).is_file()]
    if missing:
        raise ValueError("Rent3 데이터 폴더에 파일이 없습니다: " + ", ".join(missing))
    source = Rent3JsonSource(str(pool_dir), branch)
    if not source.contract_ids(entity_id):
        raise ValueError("Rent3 지점 '%s' 에 계약이 없습니다. 지점 코드를 확인하세요." % branch)
    as_of = at[:10]
    try:
        summary = import_from_rent3(store, entity_id, source, as_of, FIRST_DAY, "%d-12-31" % (int(as_of[:4]) + 1))
        issues = Counter(r["kind"] for r in store.issues(summary["run_id"]))
        summary = {**summary, "branch": branch, "issues": dict(issues)}
        audit.append(store, entity_id, at, actor, "RENT3_IMPORT", "import_runs:%d" % summary["run_id"], None,
                     {"branch": branch, "counts": summary["counts"], "payments_total": summary["payments_total"],
                      "reconciled": summary["reconciled"], "issues": dict(issues)})
    except Exception:
        store.db.rollback()
        raise
    return summary
