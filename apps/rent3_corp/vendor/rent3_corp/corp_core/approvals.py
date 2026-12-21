"""역할 권한과 결재 상태 머신.

상태: DRAFT(작성) → REQUESTED(요청) → [단계별 승인] → APPROVED → CONFIRMED(확정). 반려(REJECTED)는 사유 필수, 되돌리면 DRAFT.
확정된 건은 고치지 않는다: 정정은 supersedes 로 연결된 새 결재 건으로 한다.
요청자는 자기 건을 승인할 수 없고, 한 사람이 같은 건의 두 단계를 모두 승인할 수 없다.
주주총회 결의서가 필요한 거래(정관 기준)는 결의서가 연결되어야 요청할 수 있다. 결재 단계와 결의서는 별개이며 둘 다 충족해야 한다.
모든 변화는 감사 로그에 남는다. 금액 기준·역할 구성은 임시 시작값이다(config/approval_rules.json)."""
import json
from typing import Any, Dict, List, Optional

from . import audit, governance
from .expenses import approval_steps

ROLES = ("대표", "임원", "경리", "현장 관리인", "세무사")
# 역할별 가능한 행위 (임시 시작값)
PERMS = {
    "대표": {"view_amount", "draft", "approve", "confirm", "view_audit", "download", "enter", "manage_users"},
    "임원": {"view_amount", "draft", "approve", "view_audit"},
    "경리": {"view_amount", "draft", "confirm", "download", "enter"},
    "현장 관리인": {"draft"},                       # 금액은 기본 숨김(설정으로 허용)
    "세무사": {"view_amount", "download", "view_audit"},   # 읽기·내려받기 전용
}
# 결의서가 필요한 결재 종류 → 결의 종류
RESOLUTION_FOR = {"DEPOSIT_REFUND": "DEPOSIT_BULK_REFUND"}


class ApprovalError(Exception):
    pass


def can(role: str, perm: str, manager_sees_amount: bool = False) -> bool:
    if role not in PERMS:
        raise ApprovalError(f"알 수 없는 역할: {role}")
    if role == "현장 관리인" and perm == "view_amount":
        return manager_sees_amount
    return perm in PERMS[role]


def mask_amount(role: str, amount: int, manager_sees_amount: bool = False) -> Optional[int]:
    return amount if can(role, "view_amount", manager_sees_amount) else None


def _get(store, aid: int):
    r = store.db.execute("SELECT * FROM approvals WHERE id=?", (aid,)).fetchone()
    if r is None:
        raise ApprovalError(f"결재 건 {aid} 없음")
    return r


def _snap(r) -> Dict[str, Any]:
    return {k: r[k] for k in ("status", "current_step", "steps", "amount", "reject_reason")}


def _act(store, aid, step, actor, role, action, at, reason=""):
    store.db.execute("INSERT INTO approval_actions (approval_id,step,actor,role,action,reason,at) VALUES (?,?,?,?,?,?,?)",
                     (aid, step, actor, role, action, reason, at))


def create(store, entity_id: str, kind: str, title: str, amount: int, actor: str, role: str, at: str,
           ref_table: str = "", ref_source_id: str = "", resolution_id: Optional[int] = None,
           supersedes_id: Optional[int] = None, rules: Optional[Dict[str, Any]] = None) -> int:
    if not can(role, "draft"):
        raise ApprovalError(f"{role} 은(는) 결재 건을 작성할 수 없습니다.")
    if amount < 0:
        raise ApprovalError("금액은 음수일 수 없습니다.")
    plan = approval_steps(amount, kind, rules)
    if supersedes_id is not None and _get(store, supersedes_id)["status"] != "CONFIRMED":
        raise ApprovalError("정정 대상은 확정된 건이어야 합니다.")
    cur = store.db.execute(
        "INSERT INTO approvals (entity_id,kind,ref_table,ref_source_id,title,amount,requester,status,steps,approvers_json,resolution_id,supersedes_id) "
        "VALUES (?,?,?,?,?,?,?,'DRAFT',?,?,?,?)",
        (entity_id, kind, ref_table, ref_source_id, title, amount, actor, plan["steps"], json.dumps(plan["approvers"], ensure_ascii=False), resolution_id, supersedes_id))
    aid = cur.lastrowid
    audit.append(store, entity_id, at, actor, "APPROVAL_CREATE", f"approval:{aid}", None, _snap(_get(store, aid)), commit=False)
    store.db.commit()
    return aid


def _check_resolution(store, a) -> None:
    rkind = RESOLUTION_FOR.get(a["kind"])
    if rkind is None:
        return
    ent = store.get_entity(a["entity_id"])
    if not governance.requires_resolution(rkind, a["amount"], ent["shareholder_approval_threshold"]):
        return
    res = store.db.execute("SELECT * FROM resolutions WHERE id=? AND entity_id=?", (a["resolution_id"], a["entity_id"])).fetchone() if a["resolution_id"] else None
    if res is None or res["kind"] != rkind:
        raise ApprovalError("정관 기준상 주주총회 결의서가 필요합니다. 결의서를 연결하세요.")
    if not res["evidence_ref"]:
        raise ApprovalError("연결된 결의서에 증빙(결의서 파일 등) 참조가 없습니다.")


def request(store, aid: int, actor: str, role: str, at: str) -> str:
    a = _get(store, aid)
    if a["status"] != "DRAFT":
        raise ApprovalError(f"작성 상태에서만 요청할 수 있습니다(현재 {a['status']}).")
    if actor != a["requester"]:
        raise ApprovalError("작성자만 요청할 수 있습니다.")
    _check_resolution(store, a)
    new = "APPROVED" if a["steps"] == 0 else "REQUESTED"       # 결재 불필요 금액은 바로 승인 상태
    store.db.execute("UPDATE approvals SET status=?, current_step=? WHERE id=?", (new, 1 if new == "REQUESTED" else 0, aid))
    _act(store, aid, 0, actor, role, "REQUEST", at)
    audit.append(store, a["entity_id"], at, actor, "APPROVAL_REQUEST", f"approval:{aid}", _snap(a), _snap(_get(store, aid)), commit=False)
    store.db.commit()
    return new


def approve(store, aid: int, actor: str, role: str, at: str, manager_sees_amount: bool = False) -> str:
    a = _get(store, aid)
    if a["status"] != "REQUESTED":
        raise ApprovalError(f"요청 상태에서만 승인할 수 있습니다(현재 {a['status']}).")
    if not can(role, "approve"):
        raise ApprovalError(f"{role} 은(는) 승인 권한이 없습니다.")
    if actor == a["requester"]:
        raise ApprovalError("본인이 요청한 건은 승인할 수 없습니다.")
    step = a["current_step"]
    if role not in json.loads(a["approvers_json"])[step - 1]:
        raise ApprovalError(f"{step}단계 승인자는 {'/'.join(json.loads(a['approvers_json'])[step - 1])} 입니다.")
    if store.db.execute("SELECT 1 FROM approval_actions WHERE approval_id=? AND actor=? AND action='APPROVE'", (aid, actor)).fetchone():
        raise ApprovalError("같은 사람이 한 건의 여러 단계를 승인할 수 없습니다.")
    _act(store, aid, step, actor, role, "APPROVE", at)
    if step >= a["steps"]:
        store.db.execute("UPDATE approvals SET status='APPROVED' WHERE id=?", (aid,))
    else:
        store.db.execute("UPDATE approvals SET current_step=? WHERE id=?", (step + 1, aid))
    audit.append(store, a["entity_id"], at, actor, "APPROVAL_APPROVE", f"approval:{aid}", _snap(a), _snap(_get(store, aid)), commit=False)
    store.db.commit()
    return _get(store, aid)["status"]


def reject(store, aid: int, actor: str, role: str, at: str, reason: str) -> None:
    a = _get(store, aid)
    if a["status"] != "REQUESTED":
        raise ApprovalError("요청 상태에서만 반려할 수 있습니다.")
    if not can(role, "approve") or actor == a["requester"]:
        raise ApprovalError("반려 권한이 없습니다(승인 권한자이며 요청자가 아니어야 함).")
    if not reason.strip():
        raise ApprovalError("반려 사유는 필수입니다.")
    store.db.execute("UPDATE approvals SET status='REJECTED', reject_reason=? WHERE id=?", (reason.strip(), aid))
    _act(store, aid, a["current_step"], actor, role, "REJECT", at, reason.strip())
    audit.append(store, a["entity_id"], at, actor, "APPROVAL_REJECT", f"approval:{aid}", _snap(a), _snap(_get(store, aid)), commit=False)
    store.db.commit()


def reopen(store, aid: int, actor: str, role: str, at: str, amount: Optional[int] = None) -> None:
    """반려된 건을 작성 상태로 되돌려 고친다(금액을 바꾸면 결재 단계도 다시 계산). 승인 기록은 처음부터 다시 받는다."""
    a = _get(store, aid)
    if a["status"] != "REJECTED" or actor != a["requester"]:
        raise ApprovalError("반려된 본인 건만 다시 작성할 수 있습니다.")
    amt = a["amount"] if amount is None else amount
    plan = approval_steps(amt, a["kind"])
    store.db.execute("UPDATE approvals SET status='DRAFT', amount=?, steps=?, approvers_json=?, current_step=0 WHERE id=?",
                     (amt, plan["steps"], json.dumps(plan["approvers"], ensure_ascii=False), aid))
    store.db.execute("DELETE FROM approval_actions WHERE approval_id=? AND action='APPROVE'", (aid,))
    audit.append(store, a["entity_id"], at, actor, "APPROVAL_REOPEN", f"approval:{aid}", _snap(a), _snap(_get(store, aid)), commit=False)
    store.db.commit()


def confirm(store, aid: int, actor: str, role: str, at: str) -> None:
    a = _get(store, aid)
    if a["status"] != "APPROVED":
        raise ApprovalError("승인 완료된 건만 확정할 수 있습니다.")
    if not can(role, "confirm"):
        raise ApprovalError(f"{role} 은(는) 확정 권한이 없습니다.")
    store.db.execute("UPDATE approvals SET status='CONFIRMED' WHERE id=?", (aid,))
    _act(store, aid, 0, actor, role, "CONFIRM", at)
    audit.append(store, a["entity_id"], at, actor, "APPROVAL_CONFIRM", f"approval:{aid}", _snap(a), _snap(_get(store, aid)), commit=False)
    store.db.commit()


def modify(store, aid: int, **_: Any) -> None:
    """확정 건 수정은 허용하지 않는다(정정은 create(..., supersedes_id=)로)."""
    if _get(store, aid)["status"] == "CONFIRMED":
        raise ApprovalError("확정된 건은 수정할 수 없습니다. 정정 건을 새로 만드세요.")
    raise ApprovalError("직접 수정은 지원하지 않습니다. 반려 후 reopen 을 쓰세요.")


def pending_for(store, entity_id: str, role: str, actor: str) -> List[Dict[str, Any]]:
    """내가 지금 승인할 수 있는 건."""
    out = []
    for a in store.db.execute("SELECT * FROM approvals WHERE entity_id=? AND status='REQUESTED'", (entity_id,)):
        if a["requester"] != actor and role in json.loads(a["approvers_json"])[a["current_step"] - 1]:
            out.append(dict(a))
    return out
