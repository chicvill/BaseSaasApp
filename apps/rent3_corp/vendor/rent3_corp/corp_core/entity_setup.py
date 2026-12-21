"""정관 값·주주 명부·이사/감사 입력 (관리 도구용). 검증은 governance 의 순수 함수를 그대로 쓰고, 변경은 모두 감사 로그에 남긴다.

규칙: error 는 저장을 막고(값이 모순), warn/info 는 저장하되 돌려준다(법적 판단은 사람 몫). 자본금은 입력받지 않고 액면가 × 설립 시 발행 주식 수로 계산한다."""
import json
from datetime import date
from typing import Any, Dict, List, Optional, Sequence, Tuple

from . import audit, governance as gv, taxrules

ROLE_ALIASES = {"rep": "REP", "대표이사": "REP", "대표": "REP", "director": "DIRECTOR", "이사": "DIRECTOR", "auditor": "AUDITOR", "감사": "AUDITOR"}
ROLE_LABEL = {"REP": "대표이사", "DIRECTOR": "이사", "AUDITOR": "감사"}


def normalize_director_role(text: str) -> str:
    key = (text or "").strip().lower().replace(" ", "")
    if key not in ROLE_ALIASES:
        raise ValueError("알 수 없는 직책: %r (대표이사/이사/감사 또는 REP/DIRECTOR/AUDITOR)" % text)
    return ROLE_ALIASES[key]


def _limit(rules, on: str) -> int:
    return int(taxrules.value(rules, "capital_small_company_limit", on))


def _entity(store, entity_id: str):
    e = store.get_entity(entity_id)
    if e is None:
        raise ValueError("없는 법인ID 입니다: %s" % entity_id)
    return e


def _articles(e, **over) -> gv.Articles:
    d = {"name": e["name"], "authorized_shares": e["authorized_shares"], "par_value": e["par_value"], "initial_shares": e["initial_shares"],
         "fiscal_year_end_month": e["fiscal_year_end_month"], "purposes": tuple(json.loads(e["purposes_json"] or "[]"))}
    d.update(over)
    return gv.Articles(**d)


def _holders(store, entity_id: str) -> List[gv.Shareholder]:
    return [gv.Shareholder(r["name"], r["shares"]) for r in store.rows("shareholders", entity_id)]


def _errors(issues: Sequence[gv.Issue]) -> List[gv.Issue]:
    return [i for i in issues if i.level == "error"]


def _raise_if_errors(issues):
    errs = _errors(issues)
    if errs:
        raise ValueError(" / ".join(i.message for i in errs))


def set_articles(store, entity_id: str, rules, now: str, actor: str = "admin-cli", *, authorized_shares: int, par_value: int,
                 initial_shares: int, purposes: Optional[Sequence[str]] = None, fiscal_year_end_month: Optional[int] = None,
                 shareholder_approval_threshold: Optional[int] = None) -> List[gv.Issue]:
    """정관 값을 저장한다. 자본금은 계산. 기존 주주 명부와 모순되면(합계 > 발행예정 총수 등) 저장하지 않는다."""
    e = _entity(store, entity_id)
    a = _articles(e, authorized_shares=int(authorized_shares), par_value=int(par_value), initial_shares=int(initial_shares),
                  fiscal_year_end_month=int(fiscal_year_end_month or e["fiscal_year_end_month"]),
                  purposes=tuple(p.strip() for p in (purposes if purposes is not None else json.loads(e["purposes_json"] or "[]")) if p.strip()))
    thr = int(shareholder_approval_threshold if shareholder_approval_threshold is not None else e["shareholder_approval_threshold"])
    if thr < 0:
        raise ValueError("결의 필요 금액 기준은 0 이상이어야 합니다.")
    limit = _limit(rules, now[:10])
    issues = gv.validate_articles(a, limit) + gv.validate_shareholders(a, _holders(store, entity_id))
    _raise_if_errors(issues)
    before = {k: e[k] for k in ("authorized_shares", "par_value", "initial_shares", "capital", "fiscal_year_end_month", "purposes_json", "shareholder_approval_threshold")}
    after = {"authorized_shares": a.authorized_shares, "par_value": a.par_value, "initial_shares": a.initial_shares, "capital": gv.capital(a),
             "fiscal_year_end_month": a.fiscal_year_end_month, "purposes_json": json.dumps(list(a.purposes), ensure_ascii=False),
             "shareholder_approval_threshold": thr}
    store.db.execute("UPDATE entities SET authorized_shares=?, par_value=?, initial_shares=?, capital=?, fiscal_year_end_month=?, purposes_json=?, "
                     "shareholder_approval_threshold=? WHERE id=?", (*after.values(), entity_id))
    audit.append(store, entity_id, now, actor, "ARTICLES_SET", "entities:" + entity_id, before, after, commit=False)
    store.db.commit()
    return [i for i in issues if i.level != "error"]


def add_shareholder(store, entity_id: str, name: str, shares: int, now: str, actor: str = "admin-cli") -> List[gv.Issue]:
    e = _entity(store, entity_id)
    name = (name or "").strip()
    if not name:
        raise ValueError("주주 이름을 입력하세요.")
    shares = int(shares)
    cur = _holders(store, entity_id)
    if any(h.name == name for h in cur):
        raise ValueError("이미 명부에 있는 주주입니다: %s (바꾸려면 먼저 삭제 후 다시 추가)" % name)
    issues = gv.validate_shareholders(_articles(e), cur + [gv.Shareholder(name, shares)])
    _raise_if_errors(issues)
    store.db.execute("INSERT INTO shareholders (entity_id,name,shares) VALUES (?,?,?)", (entity_id, name, shares))
    audit.append(store, entity_id, now, actor, "SHAREHOLDER_ADD", "shareholders:" + name, None, {"shares": shares}, commit=False)
    store.db.commit()
    return issues


def remove_shareholder(store, entity_id: str, name: str, now: str, actor: str = "admin-cli") -> None:
    _entity(store, entity_id)
    r = store.db.execute("SELECT id, shares FROM shareholders WHERE entity_id=? AND name=?", (entity_id, name)).fetchall()
    if len(r) != 1:
        raise ValueError("명부에서 '%s' 를 찾을 수 없습니다." % name if not r else "같은 이름이 여러 명입니다. 이름을 구분해 입력하세요.")
    store.db.execute("DELETE FROM shareholders WHERE id=?", (r[0]["id"],))
    audit.append(store, entity_id, now, actor, "SHAREHOLDER_REMOVE", "shareholders:" + name, {"shares": r[0]["shares"]}, None, commit=False)
    store.db.commit()


def add_director(store, entity_id: str, name: str, role: str, term_start: str, term_end: str, rules, now: str, actor: str = "admin-cli") -> List[gv.Issue]:
    e = _entity(store, entity_id)
    name, role = (name or "").strip(), normalize_director_role(role)
    if not name:
        raise ValueError("이름을 입력하세요.")
    for label, v in (("임기 시작일", term_start), ("임기 만료일", term_end)):
        if v:
            try:
                date.fromisoformat(v)
            except ValueError:
                raise ValueError("%s 형식이 올바르지 않습니다(예: 2026-03-31)." % label)
    if term_start and term_end and term_end < term_start:
        raise ValueError("임기 만료일이 시작일보다 앞섭니다.")
    if store.db.execute("SELECT 1 FROM directors WHERE entity_id=? AND name=? AND role=?", (entity_id, name, role)).fetchone():
        raise ValueError("이미 등록된 %s 입니다: %s" % (ROLE_LABEL[role], name))
    store.db.execute("INSERT INTO directors (entity_id,name,role,term_start,term_end) VALUES (?,?,?,?,?)", (entity_id, name, role, term_start or "", term_end or ""))
    audit.append(store, entity_id, now, actor, "DIRECTOR_ADD", "directors:" + name, None, {"role": role, "term_start": term_start, "term_end": term_end}, commit=False)
    store.db.commit()
    return directors_check(store, entity_id, rules, now)


def remove_director(store, entity_id: str, name: str, role: str, now: str, actor: str = "admin-cli") -> None:
    _entity(store, entity_id)
    role = normalize_director_role(role)
    r = store.db.execute("SELECT id, term_start, term_end FROM directors WHERE entity_id=? AND name=? AND role=?", (entity_id, name, role)).fetchone()
    if r is None:
        raise ValueError("%s '%s' 를 찾을 수 없습니다." % (ROLE_LABEL[role], name))
    store.db.execute("DELETE FROM directors WHERE id=?", (r["id"],))
    audit.append(store, entity_id, now, actor, "DIRECTOR_REMOVE", "directors:" + name, {"role": role, "term_start": r["term_start"], "term_end": r["term_end"]}, None, commit=False)
    store.db.commit()


def directors_check(store, entity_id: str, rules, now: str) -> List[gv.Issue]:
    e = _entity(store, entity_id)
    ds = [gv.Director(r["name"], r["role"], r["term_start"] or "", r["term_end"] or "") for r in store.rows("directors", entity_id)]
    return gv.validate_directors(_articles(e), ds, date.fromisoformat(now[:10]), _limit(rules, now[:10]))


def summary(store, entity_id: str, rules, now: str) -> Dict[str, Any]:
    e = _entity(store, entity_id)
    a = _articles(e)
    holders = _holders(store, entity_id)
    return {"entity": {"id": e["id"], "name": e["name"], "authorized_shares": a.authorized_shares, "par_value": a.par_value, "initial_shares": a.initial_shares,
                       "capital": e["capital"], "fiscal_year_end_month": a.fiscal_year_end_month, "purposes": list(a.purposes),
                       "shareholder_approval_threshold": e["shareholder_approval_threshold"]},
            "shareholders": [{"name": h.name, "shares": h.shares} for h in holders],
            "directors": [dict(name=r["name"], role=r["role"], term_start=r["term_start"], term_end=r["term_end"]) for r in store.rows("directors", entity_id)],
            "issues": gv.validate_articles(a, _limit(rules, now[:10])) + gv.validate_shareholders(a, holders) + directors_check(store, entity_id, rules, now)}
