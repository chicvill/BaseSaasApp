"""해시 체인 감사 로그. 각 기록의 해시 = SHA-256(직전 해시 + 이 기록의 내용). 중간 기록을 고치거나 지우면 이후 해시가 어긋난다.
한계: DB 파일 전체를 다시 쓰는 사람은 체인을 새로 만들 수 있다. 마지막 해시를 따로(메일·출력 등) 보관해야 그것도 잡을 수 있다."""
import hashlib
import json
from typing import Any, Dict, List, Optional

GENESIS = "0" * 64


def _digest(prev: str, entity_id, at, actor, action, target, before, after) -> str:
    body = json.dumps([entity_id, at, actor, action, target, before, after], ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256((prev + body).encode("utf-8")).hexdigest()


def append(store, entity_id: str, at: str, actor: str, action: str, target: str = "", before: Any = None, after: Any = None, commit: bool = True) -> str:
    row = store.db.execute("SELECT hash FROM audit_log WHERE entity_id=? ORDER BY seq DESC LIMIT 1", (entity_id,)).fetchone()
    prev = row["hash"] if row else GENESIS
    b = json.dumps(before, ensure_ascii=False, sort_keys=True)
    a = json.dumps(after, ensure_ascii=False, sort_keys=True)
    h = _digest(prev, entity_id, at, actor, action, target, b, a)
    store.db.execute("INSERT INTO audit_log (entity_id,at,actor,action,target,before_json,after_json,prev_hash,hash) VALUES (?,?,?,?,?,?,?,?,?)",
                     (entity_id, at, actor, action, target, b, a, prev, h))
    if commit:
        store.db.commit()
    return h


def verify(store, entity_id: str, expected_last_hash: Optional[str] = None) -> Dict[str, Any]:
    """체인 검증. {ok, count, broken_seq, last_hash}. expected_last_hash 를 주면 끝부분 삭제도 잡는다."""
    prev, n = GENESIS, 0
    for r in store.db.execute("SELECT * FROM audit_log WHERE entity_id=? ORDER BY seq", (entity_id,)):
        h = _digest(prev, r["entity_id"], r["at"], r["actor"], r["action"], r["target"], r["before_json"], r["after_json"])
        if r["prev_hash"] != prev or r["hash"] != h:
            return {"ok": False, "count": n, "broken_seq": r["seq"], "last_hash": prev}
        prev, n = h, n + 1
    if expected_last_hash is not None and expected_last_hash != prev:
        return {"ok": False, "count": n, "broken_seq": None, "last_hash": prev, "note": "마지막 해시 불일치(끝부분 삭제 가능)"}
    return {"ok": True, "count": n, "broken_seq": None, "last_hash": prev}


def entries(store, entity_id: str, target: str = "") -> List[Dict[str, Any]]:
    q, args = "SELECT * FROM audit_log WHERE entity_id=?", [entity_id]
    if target:
        q += " AND target=?"; args.append(target)
    return [dict(r) for r in store.db.execute(q + " ORDER BY seq", args)]
