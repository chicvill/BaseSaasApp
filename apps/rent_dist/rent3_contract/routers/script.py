"""
apps/rent_dist/rent3_contract/routers/script.py — 대화형 계약 답변 연결 (CHAT_FLOW_PLAN.md Phase 2).

  POST /sessions/{id}/script/answer  지금 질문에 답한다 → 기존 단계 라우트 함수를 그대로 불러 같은 규칙·안내를 지킨다.
  POST /sessions/{id}/script/parse   글자 답 해석(저장하지 않음): "농협 123-4567-4567" → 계좌 등록 제안
  POST /sessions/{id}/nudge          상대방에게 "지금 ○○님 차례입니다" 알림(계약방 안내 글 · 1분에 한 번)

입장(/respond)·서명(/step4/sign)·파일 업로드(등기부·시설 사진)는 본인인증 관문과 큰 본문 때문에 기존 엔드포인트를 그대로 쓴다.
"""
from datetime import datetime, timedelta
from typing import Any, Dict

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from core.errors import Conflict, DomainError, Forbidden
from apps.rent_dist._rent3_core import CoSignSession, contract_chat, contract_script
from apps.rent_dist._rent3_core.contract_script import DONE, WAIT, name_of
from ._deps import _chat_actor
from . import bank, registry, sessions, steps

router = APIRouter()

NUDGE_PREFIX = "🔔 "
NUDGE_GAP = timedelta(seconds=60)

# (단계, 내 할 일) → 허용 동작
_ALLOWED = {
    ("id_check", "confirm"): {"confirm"},
    ("lessor_account", "account"): {"account"},
    ("tenant_account", "account"): {"account"},
    ("one_won", "send"): {"send", "skip"},
    ("one_won", "code"): {"code", "skip"},
    ("one_won", WAIT): {"skip"},
    ("registry_lessor", "present"): {"present"},
    ("registry_tenant", "upload"): {"skip"},
    ("registry_tenant", "confirm"): {"confirm", "skip"},
    ("facility", "inspect"): {"inspect"},
    ("facility", "confirm"): {"confirm"},
    ("agree", "agree"): {"agree"},
    ("recheck", "recheck"): {"recheck"},
    ("deposit_pay", "sent"): {"sent"},
    ("deposit_confirm", "complete"): {"complete"},
}
# 본인인증 관문·큰 본문 때문에 전용 엔드포인트로만 하는 동작
_ENDPOINT_ONLY = {"join": "/respond", "sign": "/step4/sign", "upload": "/tenant-registry", "photo": "/facility-photos"}


class AnswerReq(BaseModel):
    stage: str
    action: str
    value: Dict[str, Any] = Field(default_factory=dict)
    rev: str = ""            # 화면이 근거로 삼은 대본 해시(선택). 다르면 그 사이 상대가 진행한 것 → 409


class ParseReq(BaseModel):
    text: str


def _call(session_id: str, request: Request, role: str, stage: str, action: str, v: Dict[str, Any]) -> Dict[str, Any]:
    """동작 하나를 기존 단계 라우트 함수로 실행한다(같은 검증·안내 문구·시스템 기록)."""
    if stage == "id_check":
        return sessions.verify_counterparty_id(session_id, sessions.VerifyIdReq(role=role, checked=True), request)
    if action == "account":
        bank_name, account_no = str(v.get("bank_name") or ""), str(v.get("account_no") or "")
        if not account_no and v.get("text"):
            bank_name, account_no = contract_script._split(str(v["text"]))
        return bank.register_bank_account_route(
            session_id, bank.BankAccountReq(role=role, bank_name=bank_name, account_no=account_no), request)
    if action == "send":
        return bank.mark_one_won_sent_route(
            session_id, bank.OneWonSentReq(role=role, holder_name_checked=bool(v.get("holder_name_checked", True))), request)
    if action == "code":
        return bank.confirm_one_won_code_route(session_id, bank.OneWonConfirmReq(role=role, code=str(v.get("code") or "")), request)
    if stage == "one_won" and action == "skip":
        return bank.toggle_bank_verify_skip_route(
            session_id, bank.OneWonSkipReq(role=role, agree=True, reason=str(v.get("reason") or "")[:200]), request)
    if stage == "registry_tenant" and action == "skip":
        if not v.get("acknowledged"):
            raise DomainError("등기부 열람을 생략하려면 위험 안내를 읽고 '이해했으며 생략합니다'를 눌러 주세요.",
                              hint="등기부를 보지 않으면 근저당·압류·실소유자 불일치를 확인할 수 없어 보증금을 잃을 위험이 커집니다.")
        return registry.set_registry_preference(
            session_id, registry.RegistryPrefReq(role=role, want_check=False, skip_acknowledged=True), request)
    if action == "present":
        return registry.confirm_step1(session_id, registry.Step1ConfirmReq(role=role), request)
    if stage == "registry_tenant" and action == "confirm":
        return registry.confirm_step1(session_id, registry.Step1ConfirmReq(role=role, checked_counterparty_id=True), request)
    if action == "inspect":
        return steps.confirm_step2(session_id, steps.Step2ConfirmReq(
            role=role, option_checks=v.get("option_checks"), facility_notes=v.get("facility_notes")), request)
    if stage == "facility" and action == "confirm":
        return steps.confirm_step2(session_id, steps.Step2ConfirmReq(role=role), request)
    if action == "agree":
        rev = v.get("revision")
        return steps.agree_step3(
            session_id, steps.Step3AgreeReq(role=role, expected_revision=int(rev) if rev is not None else None), request)
    if action == "recheck":
        changed = bool(v.get("changed"))
        if changed and not v.get("confirm_cancel"):
            raise DomainError("등기부에 변동이 있으면 계약이 중단됩니다. 정말 변동이 있나요?",
                              hint="근저당·압류·소유자 변경이 맞으면 '변동 있음 · 계약 중단'을 한 번 더 눌러 주세요.")
        return registry.recheck_registry(session_id, registry.RecheckReq(changed=changed), request)
    if action == "sent":
        CoSignSession.by_code_or_id(session_id).mark_deposit_sent(role=role)
        return {"success": True, "message": "계약금을 보냈다고 임대인에게 알렸습니다. 임대인이 입금을 확인하면 체결됩니다."}
    if action == "complete":
        return steps.complete_step5(session_id, steps.Step5CompleteReq(
            payment_method=str(v.get("payment_method") or "TRANSFER"), own_account_checked=bool(v.get("own_account_checked"))), request)
    raise DomainError("지원하지 않는 답변입니다.")


@router.post("/sessions/{session_id}/script/answer")
def script_answer(session_id: str, req: AnswerReq, request: Request):
    """지금 질문에 답한다. 지금 단계·내 차례·허용 동작을 확인한 뒤 기존 단계 처리를 그대로 부른다."""
    s = CoSignSession.by_code_or_id(session_id)
    role = _chat_actor(request, s)["role"]
    if not role:
        raise Forbidden("관리인은 계약 당사자 대신 답할 수 없습니다.")
    if req.action in _ENDPOINT_ONLY:
        raise DomainError("이 동작은 전용 화면에서 진행합니다.", hint=f"{_ENDPOINT_ONLY[req.action]} 엔드포인트를 사용해 주세요.")
    if s.status == "PAUSED":
        raise Conflict("스마트 계약이 보류 중입니다.", hint="[재개하기]를 누른 뒤 이어서 진행해 주세요.")
    view = contract_script.script_view(s, role)
    cur = view["current"]
    if cur is None:
        raise Conflict("지금은 답할 질문이 없습니다.", hint="계약이 이미 체결되었거나 중단되었습니다.")
    if req.rev and req.rev != view["rev"]:
        raise Conflict("그 사이 상대방이 진행해 질문이 바뀌었습니다.", hint="화면을 새로 고친 뒤 다시 답해 주세요.")
    if req.stage != cur["key"]:
        raise Conflict(f"지금은 '{cur['title']}' 단계입니다.", hint="화면을 새로 고친 뒤 지금 질문에 답해 주세요.")
    task = cur["tasks"].get(role)
    if task is None:
        who = " · ".join(f"{name_of(s, r)}님" for r in cur["actors"])
        raise Forbidden(f"이 질문은 {who}이 답할 차례입니다.")
    if task == DONE:
        raise Conflict("이미 답했습니다. 상대방을 기다리는 중입니다.")
    if req.action not in _ALLOWED.get((cur["key"], task), set()):
        raise Forbidden("지금 이 답은 할 수 없습니다.", hint=cur.get("wait_text") or "상대방이 먼저 진행해야 합니다.")
    res = _call(session_id, request, role, cur["key"], req.action, dict(req.value))
    out = {k: v for k, v in (res or {}).items() if k != "session"}
    s2 = CoSignSession.by_code_or_id(session_id)
    return {**out, "success": True, "script": contract_script.script_view(s2, role)}


@router.post("/sessions/{session_id}/script/parse")
def script_parse(session_id: str, req: ParseReq, request: Request):
    """글자로 쓴 답을 지금 질문의 답으로 해석해 본다(저장하지 않음)."""
    s = CoSignSession.by_code_or_id(session_id)
    role = _chat_actor(request, s)["role"]
    if not role:
        return {"success": True, "ok": False, "hint": "관리인은 보기 전용입니다."}
    return {"success": True, **contract_script.parse_answer(s, role, req.text[:200])}


@router.post("/sessions/{session_id}/nudge")
def script_nudge(session_id: str, request: Request):
    """상대방 차례일 때 계약방에 '지금 ○○님 차례입니다' 안내를 남긴다(1분에 한 번)."""
    s = CoSignSession.by_code_or_id(session_id)
    role = _chat_actor(request, s)["role"]
    if not role:
        raise Forbidden("관리인은 알림을 보낼 수 없습니다.")
    cur = contract_script.script_view(s, role)["current"]
    if not cur or not cur["waiting_on"]:
        raise Conflict("지금은 상대방을 기다리는 단계가 아닙니다.")
    now = datetime.now()
    last = next((m for m in reversed(contract_chat.messages_of(s.id))
                 if m.kind == "system" and m.message.startswith(NUDGE_PREFIX)), None)
    if last is not None:
        try:
            if now - datetime.fromisoformat(str(last.created_at)[:19]) < NUDGE_GAP:
                raise Conflict("방금 알림을 보냈습니다.", hint="1분 뒤에 다시 보낼 수 있습니다.")
        except ValueError:
            pass
    names = " · ".join(f"{name_of(s, r)}님" for r in cur["waiting_on"])
    contract_chat.system_note(s, f"{NUDGE_PREFIX}{names}, 지금 '{cur['title']}' 차례입니다. {cur['ask']}".strip())
    return {"success": True, "message": f"{names}에게 차례를 알렸습니다."}
