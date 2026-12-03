"""
apps/rent_dist/_rent3_core/contract_chat.py — 계약방 채팅(문의 · 제안 · 수정 요청 · 시스템 안내).

기존 DirectChat 을 확장해 쓴다(session_id 가 있는 글이 계약방 채팅). 관리인 지원 채팅(SupportMessage)과는 완전히 별개다.

종류
  question        자유 문의. 계약이 진행 중인 동안(체결·취소 전) 언제나 가능.
  proposal        숫자·날짜 6개 항목(보증금·계약금·월세·관리비·입주일·계약기간)의 직접 제안. 상대가 수락하면 그 값으로 조건이 바뀐다.
  change_request  문구 협의가 필요한 항목(특약 등). 상대가 직접 조건을 고친 뒤 '확인·반영'으로 닫는다. 자동 반영은 없다.
  system          자동 기록.

규칙
  - 제안·수정 요청은 단계 ③까지만 만든다. 단계 ④(서명) 이후에는 문의만 가능하다.
  - 제안을 수락하면 반드시 CoSignSession.update_terms() 를 호출한다(리비전 증가, 양측 동의·서명 초기화, 재계약 5% 상한 검증 …).
  - 답하지 않은 제안·수정 요청이 있으면 단계 ③ 최종 동의(agree_step3)를 할 수 없다.
  - 체결(COMPLETED)·취소(CANCELLED)된 계약방에는 새 글을 남길 수 없다(읽기 전용).
"""
from __future__ import annotations

from datetime import date
from typing import Any, Dict, List, Optional

from core.errors import Conflict, DomainError, Forbidden, NotFound

from .ops import DirectChat
from .pool import now_iso

# 제안 가능한 항목: 필드 → (표시 이름, 형식)
PROPOSAL_FIELDS: Dict[str, tuple] = {
    "deposit": ("보증금", "won"),
    "contract_deposit": ("계약금", "won"),
    "monthly_rent": ("월세", "won"),
    "maintenance_fee": ("관리비", "won"),
    "cleaning_fee": ("퇴실 청소비(보증금에서 공제)", "won"),
    "move_in_date": ("입주일", "date"),
    "lease_term_months": ("계약기간(개월)", "months"),
}
# 수정 요청(문구 협의) 항목
REQUEST_FIELDS: Dict[str, str] = {"special_terms": "특약사항", "other": "기타 조건"}
CONTRACT_KINDS = ("question", "proposal", "bundle", "change_request", "system")
MAX_BODY = 1000
LAST_NEGOTIATION_STEP = 3
CANCELLED_RETENTION_DAYS = 90        # 체결되지 못하고 취소된 계약방 채팅: 취소 후 90일
CONCLUDED_RETENTION_DAYS = 1825      # 체결된 계약의 협상 대화: 계약 종료(퇴실·해지·재계약 마감) 후 5년
PURGED_NOTE = "보관 기간(계약 종료 후 5년)이 지나 삭제되었습니다. 체결 당시 기록한 해시만 남아 있습니다."
_last_purge = 0.0


def _won(n: Any) -> str:
    try:
        return f"{int(n):,}원"
    except (TypeError, ValueError):
        return str(n)


def _show(field: str, value: Any) -> str:
    kind = PROPOSAL_FIELDS[field][1]
    if kind == "won":
        return _won(value)
    if kind == "months":
        return f"{value}개월"
    return str(value)


def _clean_body(body: str, required: bool) -> str:
    b = (body or "").strip()
    if required and not b:
        raise DomainError("내용을 입력해 주세요.")
    if len(b) > MAX_BODY:
        raise DomainError(f"한 번에 {MAX_BODY}자까지 보낼 수 있습니다.")
    return b


def _ensure_open_session(s: Any, *, allow_paused: bool = False) -> None:
    ok = ("IN_PROGRESS", "PAUSED") if allow_paused else ("IN_PROGRESS",)
    if s.status not in ok:
        if s.status == "PAUSED":
            raise Conflict(
                "보류 중인 스마트 계약에서는 조건 제안·수락을 할 수 없습니다.",
                hint="먼저 [▶️ 스마트 계약 재개하기]를 눌러 진행 상태로 전환한 뒤 처리해 주세요. 일반 채팅 문의는 보류 중에도 가능합니다.",
            )
        raise Conflict(
            "체결되었거나 취소된 계약방에는 새 글을 남길 수 없습니다.",
            hint="지난 채팅은 읽을 수만 있습니다.",
        )


def _parse_value(field: str, raw: Any) -> Any:
    kind = PROPOSAL_FIELDS[field][1]
    text = str(raw if raw is not None else "").strip().replace(",", "")
    if kind == "date":
        try:
            return date.fromisoformat(text).isoformat()
        except ValueError:
            raise DomainError("입주일 형식이 올바르지 않습니다 (예: 2026-12-05).")
    if not text.lstrip("-").isdigit():
        raise DomainError(f"{PROPOSAL_FIELDS[field][0]}은(는) 숫자로 입력해 주세요.")
    n = int(text)
    if kind == "months":
        if not 1 <= n <= 120:
            raise DomainError("계약기간은 1~120개월이어야 합니다.")
    elif n < 0:
        raise DomainError("금액은 0원 이상이어야 합니다.")
    return n


def _check_consistent(s: Any, field: str, new: Any, extra: Optional[Dict[str, Any]] = None) -> None:
    """제안값을 반영했을 때 계약금이 보증금을 넘지 않는지 등 최소한의 일관성 확인(일괄 제시는 extra 로 함께 바뀌는 값을 같이 반영)."""
    merged = {**(s.terms or {}), **(extra or {}), field: new}
    if int(merged.get("contract_deposit") or 0) > int(merged.get("deposit") or 0):
        raise DomainError("계약금이 보증금보다 클 수 없습니다.", hint="보증금과 계약금을 함께 확인해 주세요.")
    if int(merged.get("cleaning_fee") or 0) > int(merged.get("deposit") or 0):
        raise DomainError("퇴실 청소비가 보증금보다 클 수 없습니다.", hint="청소비는 퇴실 때 보증금에서 공제하는 금액입니다.")


def _check_renewal_bundle_cap(s: Any, parsed: Dict[str, Any]) -> None:
    """재계약 일괄 조건 제시(bundle)는 게시 시점에 법정 5% 상한을 즉시 검증한다."""
    if getattr(s, "mode", "") != "RENEWAL" or not getattr(s, "prev_contract_id", ""):
        return
    from .models import Contract
    prev_ct = Contract.get(s.prev_contract_id)
    if prev_ct is not None:
        merged = {**(s.terms or {}), **parsed}
        prev_ct.validate_renewal_cap(
            new_deposit=int(merged.get("deposit") or 0),
            new_rent=int(merged.get("monthly_rent") or 0),
        )


def _sys(s: Any, text: str, step: Optional[int] = None) -> DirectChat:
    return DirectChat(
        branch=s.branch, id_room=getattr(s, "id_room", "") or "", room_no=s.room_no, session_id=s.id, tenant_id=s.id_tenant or "",
        sender_role="system", sender_name="안내", message=text, kind="system", step=step if step is not None else s.current_step,
        read_by_lessor=False, read_by_tenant=False,
    ).save(action="contract_chat_system", app_source="rent3_contract")


def system_note(session: Any, text: str, step: Optional[int] = None) -> DirectChat:
    """계약방 채팅에 자동 안내 글을 남긴다(조건 다시 열기 등)."""
    return _sys(session, text, step)


def _day(iso: str) -> Optional[date]:
    try:
        return date.fromisoformat((iso or "")[:10])
    except ValueError:
        return None


def purge_expired(force: bool = False) -> Dict[str, int]:
    """보관 기간이 지난 계약방 채팅를 지운다(지연 삭제: 로그인·목록 조회 때 호출, 스케줄러 없음).
    - 취소된 계약방: 취소 시각(cancelled_at, 없으면 updated_at)으로부터 90일이 지나면 삭제.
    - 체결된 계약: 계약이 ACTIVE 인 동안에는 절대 지우지 않고, 종료(ended_at → move_out_date → updated_at) 후 5년이 지나면 삭제.
      이때 Contract.chat_purged_at 을 남겨, 해시가 달라진 것(변조)과 기간 만료로 지운 것을 구분한다.
    조회가 잦아 10분에 한 번만 실제로 훑는다(force=True 는 항상)."""
    import time
    from .cosign import CoSignSession
    from .models import Contract, date_today
    global _last_purge
    now_t = time.time()
    if not force and now_t - _last_purge < 600:
        return {"cancelled_sessions": 0, "contracts": 0, "messages": 0}
    _last_purge = now_t
    today = date_today()
    n_msg = n_sess = n_ct = 0

    def wipe(session_id: str) -> int:
        n = 0
        for m in messages_of(session_id):
            m.delete(action="contract_chat_expired", app_source="rent3_contract")
            n += 1
        return n

    for s in CoSignSession.all():
        if s.status != "CANCELLED" or getattr(s, "chat_purged_at", ""):
            continue
        d = _day(s.cancelled_at or s.updated_at)
        if d is not None and (today - d).days > CANCELLED_RETENTION_DAYS:
            n_msg += wipe(s.id)
            s.chat_purged_at = now_iso()
            s.save(action="contract_chat_purged", app_source="rent3_contract")
            n_sess += 1
    for ct in Contract.all():
        if ct.status in ("ACTIVE", "SCHEDULED") or not ct.cosign_session_id or ct.chat_purged_at:
            continue                                   # 유효한 계약의 대화는 지우지 않는다
        d = _day(ct.ended_at or ct.move_out_date or ct.updated_at)
        if d is not None and (today - d).days > CONCLUDED_RETENTION_DAYS:
            n_msg += wipe(ct.cosign_session_id)
            ct.chat_purged_at = now_iso()
            ct.save(action="contract_chat_purged", app_source="rent3_contract")
            sess = CoSignSession.get(ct.cosign_session_id)      # 계약방 화면도 '삭제됨'을 알 수 있게 표시
            if sess is not None and not sess.chat_purged_at:
                sess.chat_purged_at = ct.chat_purged_at
                sess.save(action="contract_chat_purged", app_source="rent3_contract")
            n_ct += 1
    return {"cancelled_sessions": n_sess, "contracts": n_ct, "messages": n_msg}


def messages_of(session_id: str) -> List[DirectChat]:
    return sorted((m for m in DirectChat.find(session_id=session_id) if m.kind in CONTRACT_KINDS), key=lambda m: (m.created_at, m.id))


def _is_unchanged_bundle(m: DirectChat) -> bool:
    """일괄 조건 제시(bundle) 중 기존 조건과 달라진 항목이 하나도 없는 경우."""
    if m.kind != "bundle":
        return False
    items = (m.proposal or {}).get("items") or []
    if not items:
        return True
    return all(str(it.get("old")) == str(it.get("new")) for it in items)


def open_items(session_id: str) -> List[DirectChat]:
    return [
        m for m in messages_of(session_id)
        if m.kind in ("proposal", "bundle", "change_request")
        and m.status == "open"
        and not _is_unchanged_bundle(m)
    ]


def _describe_open_item(m: DirectChat) -> str:
    """답하지 않은 제안·수정 요청 1건을 사람이 바로 알아보는 요약 문자열로 만든다."""
    who = "임대인" if m.sender_role == "lessor" else ("임차인" if m.sender_role == "tenant" else "상대")
    if m.kind == "proposal":
        label = PROPOSAL_FIELDS.get(m.field, (m.field or "조건", ""))[0]
        p = m.proposal or {}
        val = p.get("new", p.get("to"))
        if val is not None and m.field in PROPOSAL_FIELDS:
            return f"[{who} 제안] {label} → {_show(m.field, val)}"
        return f"[{who} 제안] {label}"
    if m.kind == "bundle":
        items = (m.proposal or {}).get("items") or []
        changed = [it for it in items if str(it.get("old")) != str(it.get("new"))]
        show_items = changed or items
        labels = []
        for it in show_items[:4]:
            f = str(it.get("field") or "")
            lbl = it.get("label") or PROPOSAL_FIELDS.get(f, (f or "조건", ""))[0]
            if it.get("new_text"):
                labels.append(f"{lbl} {it['new_text']}")
            elif f in PROPOSAL_FIELDS and ("new" in it or "to" in it):
                labels.append(f"{lbl} {_show(f, it.get('new', it.get('to')))}")
            else:
                labels.append(lbl)
        more = f" 외 {len(show_items) - 4}건" if len(show_items) > 4 else ""
        detail = ", ".join(labels) + more if labels else "조건 변경"
        return f"[{who} 일괄 조건 제시] {detail}"
    label = REQUEST_FIELDS.get(m.field, m.field or "기타 조건")
    body = (m.message or "").strip().replace("\n", " ")
    if len(body) > 30:
        body = body[:30] + "…"
    return f"[{who} 수정 요청] {label}" + (f" ({body})" if body else "")


def open_item_summaries(session_id: str) -> List[str]:
    return [_describe_open_item(m) for m in open_items(session_id)]


# 해시 입력에는 불변 내용 필드만 쓴다. 읽음 표시(read_by_*)·updated_at 같은 열람 상태는 넣지 않아, 체결 뒤 당사자가 읽어도 값이 바뀌지 않는다.
DIGEST_FIELDS = ("id", "kind", "sender_role", "message", "step", "field", "proposal", "status", "resolved_by", "resolved_at", "created_at")


def compute_digest(session_id: str) -> tuple:
    """계약방 채팅의 (SHA-256 16진수, 글 수). 같은 내용이면 언제 계산해도 같다."""
    import hashlib
    import json
    rows = [{k: getattr(m, k) for k in DIGEST_FIELDS} for m in messages_of(session_id)]
    blob = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest(), len(rows)


def public_item(m: DirectChat) -> Dict[str, Any]:
    return {
        "id": m.id, "kind": m.kind, "sender_role": m.sender_role, "sender_name": m.sender_name, "body": m.message, "step": m.step,
        "field": m.field, "proposal": m.proposal or {}, "status": m.status, "resolved_by": m.resolved_by, "resolved_at": m.resolved_at,
        "created_at": m.created_at,
    }


def summary_for(session: Any, role: Optional[str]) -> Dict[str, Any]:
    """읽음 처리 없이 세는 요약(화면이 주기적으로 확인하는 값): 안 읽은 글 수, 답하지 않은 제안·수정 요청 수 및 항목 요약."""
    unread = 0
    if role in ("lessor", "tenant"):
        unread = sum(1 for m in messages_of(session.id) if m.sender_role != role and not getattr(m, f"read_by_{role}"))
    opens = open_items(session.id)
    return {
        "unread": unread,
        "open_count": len(opens),
        "open_items": [_describe_open_item(m) for m in opens],
    }


def list_for(session: Any, role: Optional[str], mark_read: bool = True) -> Dict[str, Any]:
    """대화 목록. mark_read 이고 role 이 있으면 그 사람이 읽은 것으로 표시한다.
    주기적 확인(폴링)은 mark_read=False 로 부르거나 summary_for 만 쓴다 — 대화창을 열기 전에 배지가 사라지면 안 된다.
    관리인 열람은 role=None 이라 읽음 처리하지 않는다."""
    items = messages_of(session.id)
    unread = 0
    if role in ("lessor", "tenant"):
        attr = f"read_by_{role}"
        for m in items:
            if m.sender_role != role and not getattr(m, attr):
                unread += 1                       # 이번에 처음 읽는 글 수(읽음 처리 전에 센다)
                if mark_read:
                    setattr(m, attr, True)
                    m.save(action="contract_chat_read", app_source="rent3_contract")
    opens = open_items(session.id)
    return {
        "messages": [public_item(m) for m in items],
        "open_count": len(opens),
        "open_items": [_describe_open_item(m) for m in opens],
        "can_negotiate": session.status == "IN_PROGRESS" and session.current_step <= LAST_NEGOTIATION_STEP,
        "read_only": session.status not in ("IN_PROGRESS", "PAUSED"),
        "purged": bool(getattr(session, "chat_purged_at", "")),
        "purged_note": "보관 기간이 지나 삭제되었습니다." if getattr(session, "chat_purged_at", "") else "",
        "negotiable_fields": {k: v[0] for k, v in PROPOSAL_FIELDS.items()},
        "request_fields": REQUEST_FIELDS,
        "unread": unread,
    }


def post(session: Any, role: str, sender_name: str, kind: str, body: str = "", field: str = "", new_value: Any = None, bundle: Optional[Dict[str, Any]] = None) -> DirectChat:
    if role not in ("lessor", "tenant"):
        raise Forbidden("계약 당사자만 글을 남길 수 있습니다.")
    if kind not in ("question", "proposal", "bundle", "change_request"):
        raise DomainError("글 종류가 올바르지 않습니다.", hint="question / proposal / bundle / change_request")
    _ensure_open_session(session, allow_paused=(kind == "question"))
    base = dict(
        branch=session.branch, id_room=getattr(session, "id_room", "") or "", room_no=session.room_no, session_id=session.id,
        tenant_id=session.id_tenant or "", sender_role=role, sender_name=sender_name or ("임대인" if role == "lessor" else "임차인"),
        step=session.current_step, read_by_lessor=(role == "lessor"), read_by_tenant=(role == "tenant"),
    )
    if kind == "question":
        return DirectChat(kind="question", message=_clean_body(body, True), **base).save(action="contract_question", app_source="rent3_contract")

    if session.current_step > LAST_NEGOTIATION_STEP:
        raise DomainError(
            "단계 ④(서명) 이후에는 문의만 남길 수 있습니다.",
            hint="조건을 바꿔야 하면 '조건 수정'을 쓰세요. 서명이 초기화됩니다.",
        )
    if kind == "change_request":
        f = field or "special_terms"
        if f not in REQUEST_FIELDS:
            raise DomainError("수정 요청 항목이 올바르지 않습니다.", hint=" / ".join(REQUEST_FIELDS))
        return DirectChat(kind="change_request", status="open", field=f, message=_clean_body(body, True), **base).save(
            action="contract_change_request", app_source="rent3_contract")

    if kind == "bundle":
        raw_bundle = dict(bundle or {})
        items = []
        parsed: Dict[str, Any] = {}
        for k in PROPOSAL_FIELDS:
            if k not in raw_bundle:
                continue
            new = _parse_value(k, raw_bundle[k])
            old = (session.terms or {}).get(k)
            parsed[k] = new
            items.append({
                "field": k,
                "label": PROPOSAL_FIELDS[k][0],
                "old": old,
                "new": new,
                "old_text": _show(k, old),
                "new_text": _show(k, new),
            })
        if not items:
            raise DomainError("제시할 계약 조건이 없습니다.")
        if not any(str(it["old"]) != str(it["new"]) for it in items):
            raise DomainError("현재 계약 조건과 달라진 항목이 없습니다.", hint="변경할 항목을 수정한 뒤 다시 제시해 주세요.")
        _check_consistent(session, str(items[0]["field"]), items[0]["new"], parsed)       # 함께 바뀌는 값 기준으로 한 번에 검사
        _check_renewal_bundle_cap(session, parsed)
        for prev in open_items(session.id):
            if prev.kind == "bundle" and prev.sender_role == role:
                prev.status, prev.resolved_by, prev.resolved_at = "withdrawn", "system", now_iso()
                prev.save(action="contract_bundle_replaced", app_source="rent3_contract")
        summary = " · ".join(f"{it['label']} {it['new_text']}" for it in items[:4])
        text = _clean_body(body, False) or f"계약 조건을 일괄 제시합니다 ({summary})."
        return DirectChat(kind="bundle", status="open", field="bundle", proposal={"items": items}, message=text, **base).save(
            action="contract_bundle_proposal", app_source="rent3_contract"
        )

    # proposal
    if field not in PROPOSAL_FIELDS:
        raise DomainError("제안할 수 없는 항목입니다.", hint=" / ".join(f"{k}({v[0]})" for k, v in PROPOSAL_FIELDS.items()))
    new = _parse_value(field, new_value)
    old = (session.terms or {}).get(field)
    if str(old) == str(new):
        raise DomainError("현재 조건과 같은 값입니다.")
    _check_consistent(session, field, new)
    for prev in open_items(session.id):   # 같은 사람이 같은 항목에 올린 이전 제안은 새 제안으로 대체한다
        if prev.kind == "proposal" and prev.sender_role == role and prev.field == field:
            prev.status, prev.resolved_by, prev.resolved_at = "withdrawn", "system", now_iso()
            prev.save(action="contract_proposal_replaced", app_source="rent3_contract")
    label = PROPOSAL_FIELDS[field][0]
    text = _clean_body(body, False) or f"{label}을(를) {_show(field, old)} → {_show(field, new)}(으)로 제안합니다."
    return DirectChat(kind="proposal", status="open", field=field, proposal={"field": field, "label": label, "old": old, "new": new},
                      message=text, **base).save(action="contract_proposal", app_source="rent3_contract")


def respond(session: Any, msg_id: str, role: str, action: str) -> Dict[str, Any]:
    if role not in ("lessor", "tenant"):
        raise Forbidden("계약 당사자만 답할 수 있습니다.")
    if action not in ("accept", "decline", "withdraw"):
        raise DomainError("처리 방식이 올바르지 않습니다.", hint="accept / decline / withdraw")
    m = DirectChat.get(msg_id)
    if m is None or m.session_id != session.id or m.kind not in ("proposal", "bundle", "change_request"):
        raise NotFound("해당 제안·수정 요청을 찾을 수 없습니다.")
    if m.status != "open":
        raise Conflict("이미 처리된 글입니다.")
    _ensure_open_session(session)
    mine = m.sender_role == role
    if action == "withdraw":
        if not mine:
            raise Forbidden("내가 올린 글만 철회할 수 있습니다.")
    elif mine:
        raise Forbidden("내가 올린 글은 철회만 할 수 있습니다.", hint="수락·거절은 상대방이 합니다.")

    who = "임대인" if role == "lessor" else "임차인"
    result: Dict[str, Any] = {}
    if action == "accept":
        if m.kind == "bundle":
            if session.current_step > LAST_NEGOTIATION_STEP:
                raise DomainError("단계 ④(서명) 이후에는 제안을 수락할 수 없습니다.", hint="조건 수정 경로를 쓰세요. 서명이 초기화됩니다.")
            items = (m.proposal or {}).get("items") or []
            updates: Dict[str, Any] = {}
            allnew = {it.get("field"): it.get("new") for it in items if it.get("field") in PROPOSAL_FIELDS}
            for f, nv in allnew.items():
                if str((session.terms or {}).get(f)) != str(nv):
                    updates[f] = nv
            if allnew:
                f0 = next(iter(allnew))
                _check_consistent(session, f0, allnew[f0], allnew)
            before_rev = session.revision
            if updates:
                session.update_terms(role=role, updates=updates, app_source="rent3_contract")
            _sys(session, f"{who}이(가) 일괄 제시된 계약 조건을 수락했습니다 (리비전 v{session.revision}).", step=min(session.current_step, 3))
            result["revision"] = session.revision
            result["revision_changed"] = session.revision != before_rev
        elif m.kind == "proposal":
            if session.current_step > LAST_NEGOTIATION_STEP:
                raise DomainError("단계 ④(서명) 이후에는 제안을 수락할 수 없습니다.", hint="조건 수정 경로를 쓰세요. 서명이 초기화됩니다.")
            field, new = m.proposal["field"], m.proposal["new"]
            _check_consistent(session, field, new)
            before_rev = session.revision
            # 반드시 기존 조건 변경 함수를 거친다 — 리비전·동의·서명 초기화, 재계약 5% 상한 검증이 함께 일어난다
            session.update_terms(role=role, updates={field: new}, app_source="rent3_contract")
            _sys(session, f"{who}이(가) {m.proposal['label']} 제안을 수락했습니다: {_show(field, m.proposal['old'])} → {_show(field, new)} "
                          f"(리비전 v{session.revision}, 양측 동의·서명이 초기화되었습니다).", step=min(session.current_step, 3))
            result["revision"] = session.revision
            result["revision_changed"] = session.revision != before_rev
            for other in open_items(session.id):   # 같은 항목에 남아 있던 다른 제안은 값이 달라져 자동 종료
                if other.id != m.id and other.kind == "proposal" and other.field == field:
                    other.status, other.resolved_by, other.resolved_at = "declined", "system", now_iso()
                    other.save(action="contract_proposal_expired", app_source="rent3_contract")
        else:
            _sys(session, f"{who}이(가) 수정 요청을 확인·반영했다고 표시했습니다.")
        m.status = "accepted"
    elif action == "decline":
        m.status = "declined"
        kind_ko = {"proposal": "제안", "bundle": "일괄 조건 제시", "change_request": "수정 요청"}[m.kind]
        _sys(session, f"{who}이(가) {kind_ko}을(를) 거절했습니다.")
    else:
        m.status = "withdrawn"
        kind_ko = {"proposal": "제안", "bundle": "일괄 조건 제시", "change_request": "수정 요청"}[m.kind]
        _sys(session, f"{who}이(가) 올린 {kind_ko}을(를) 철회했습니다.")
    m.resolved_by, m.resolved_at = role, now_iso()
    m.save(action=f"contract_chat_{action}", app_source="rent3_contract")
    result["item"] = public_item(m)
    return result


def ensure_no_open_requests(session_id: str) -> None:
    """agree_step3 에서 호출: 답하지 않은 제안·수정 요청이 있으면 구체적 항목을 담아 최종 동의를 막는다."""
    opens = open_items(session_id)
    if opens:
        details = " / ".join(_describe_open_item(m) for m in opens)
        raise Conflict(
            f"아직 답하지 않은 제안·수정 요청이 {len(opens)}건 있습니다: {details}",
            hint="계약방 채팅에서 위 항목을 수락·거절·철회(또는 확인·반영)한 뒤 동의해 주세요.",
        )
