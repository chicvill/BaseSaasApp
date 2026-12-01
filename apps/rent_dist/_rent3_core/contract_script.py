"""
apps/rent_dist/_rent3_core/contract_script.py — 대화형 스마트 계약 대본 엔진 (한 번에 한 질문).

계약방 화면이 "AI 진행자가 한 가지를 묻고 → 차례인 사람이 답하는" 대화로 진행되도록,
`CoSignSession` 상태에서 **지금 물어볼 질문 · 누구 차례인지 · 지나간 대화 기록**을 매번 계산한다.

원칙 (rent3_contract/CHAT_FLOW_PLAN.md §2)
  - 대본 상태는 저장하지 않는다. 세션 필드에서 계산하므로 기존 진행 중 계약방·되돌림(조건 재수정)도 자동으로 맞는다.
  - 도메인 규칙(동의·서명 조건, 리비전, 위험 차단)은 여기서 바꾸지 않는다. 읽기 전용 계산만 한다.
  - 서명 조건이 아닌 단계(계좌·1원)는 계약이 이미 그 뒤(2단계 이상)로 넘어갔고 1원 확인이 시작되지 않았으면
    '건너뜀'으로 기록하고 붙잡지 않는다. 체결된 계약에서 거치지 않은 단계(송금했어요 등)도 '건너뜀'이다.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple

ROLES = ("lessor", "tenant")
ROLE_KO = {"lessor": "임대인", "tenant": "임차인"}

# 역할별 할 일 코드: "" = 완료, "wait" = 상대가 먼저 해야 함, 그 밖 = 지금 할 수 있는 일
DONE = ""
WAIT = "wait"


# ───────────────────────── 공통 헬퍼 ─────────────────────────
def _bv(s: Any) -> Dict[str, Any]:
    return s.bank_verify or {}


def _tenant_name(s: Any) -> str:
    return str((s.terms or {}).get("tenant_name") or "임차인")


def _lessor_name(s: Any) -> str:
    return s.lessor_name or "임대인"


def name_of(s: Any, role: str) -> str:
    return _lessor_name(s) if role == "lessor" else _tenant_name(s)


def _won(n: Any) -> str:
    try:
        v = int(n or 0)
    except (TypeError, ValueError):
        return str(n)
    return f"{v // 10000:,}만 원" if v and v % 10000 == 0 else f"{v:,}원"


def _split(raw: str) -> Tuple[str, str]:
    from .domains.cosign_bank import split_account
    return split_account(raw or "")


def lessor_account_label(s: Any) -> str:
    bv = _bv(s)
    bank, no = bv.get("lessor_bank") or "", bv.get("lessor_account_no") or ""
    if not no:
        bank, no = _split(s.lessor_account)
    return f"{bank} {no}".strip()


def tenant_account_label(s: Any) -> str:
    bv = _bv(s)
    bank, no = bv.get("tenant_bank") or "", bv.get("tenant_account_no") or ""
    if not no:
        bank, no = _split(s.tenant_refund_account)
    return f"{bank} {no}".strip()


def _is_new(s: Any) -> bool:
    return s.mode != "RENEWAL"


def _completed(s: Any) -> bool:
    return s.status == "COMPLETED"


def _registry_skipped(s: Any) -> bool:
    return s.registry_check_mode == "SKIPPED_BY_TENANT"


def _tenant_viewed_registry_today(s: Any) -> bool:
    """계약 진행 당일(오늘) 임차인이 이미 등기부등본을 직접 열람·확인했는지 여부."""
    tr = s.tenant_registry or {}
    if not tr.get("submitted"):
        return False
    from datetime import date
    today = date.today().isoformat()
    viewed = str(tr.get("viewed_at") or tr.get("submitted_at") or "")[:10]
    return bool(viewed and viewed == today)


def _option_items(s: Any) -> List[Dict[str, Any]]:
    """세션(없으면 매물 호실)에 등록된 옵션 목록을 표시용 표준 리스트로 반환한다."""
    raw = list(s.option_checks or [])
    if not raw and getattr(s, "id_room", ""):
        try:
            from .domains.building import Room
            room = Room.get(s.id_room)
            if room is not None:
                raw = list(room.option_list or [])
        except Exception:
            raw = []
    out: List[Dict[str, Any]] = []
    for o in raw:
        if isinstance(o, dict):
            out.append({
                "item": str(o.get("item") or o.get("name") or "옵션"),
                "quantity": int(o.get("quantity") or 1),
                "condition": str(o.get("condition") or o.get("status") or "정상"),
                "checked": bool(o.get("checked", True)),
            })
        elif isinstance(o, str) and o.strip():
            out.append({"item": o.strip(), "quantity": 1, "condition": "정상", "checked": True})
    return out


def _facility_ask(s: Any) -> str:
    opts = _option_items(s)
    opt_names = ", ".join(
        f"{o['item']}({o['quantity']}개)" if o["quantity"] > 1 else o["item"]
        for o in opts
    )
    opt_part = f" [옵션: {opt_names}]" if opt_names else ""
    return (
        f"{_lessor_name(s)}님, 옵션과 시설(도배·장판·수압·배수·도어락) 상태를 함께 점검해 기록해 주세요.{opt_part} "
        f"{_tenant_name(s)}님은 내용이 맞으면 확인해 주세요."
    )


def _place(s: Any) -> str:
    return f"{s.building_name} {s.room_no}호".strip()


# ───────────────────────── 단계 정의 ─────────────────────────
@dataclass(frozen=True)
class Stage:
    key: str
    title: str
    actors: Tuple[str, ...]
    task: Callable[[Any, str], str]                     # 역할별 할 일 코드 (DONE / WAIT / 코드)
    ask: Callable[[Any], str]                           # AI 진행자 질문 (양쪽 화면에 같은 문장)
    answer: Callable[[Any, str], str]                   # 완료 후 그 역할의 답변 말풍선 문장
    at: Callable[[Any, str], str]                       # 역할별 완료 시각(없으면 "")
    applies: Callable[[Any], bool] = lambda s: True
    skip_when: Callable[[Any], bool] = lambda s: False  # 이 조건이면 '건너뜀'(기존 화면에서 이 단계 없이 진행한 계약방)
    title_done: str = ""


def _t_enter(s: Any, role: str) -> str:
    return DONE


def _t_join(s: Any, role: str) -> str:
    return "join" if s.call_status == "CALLING" else DONE


def _t_id(s: Any, role: str) -> str:
    ok = s.lessor_checked_tenant_id if role == "lessor" else s.tenant_checked_lessor_id
    return DONE if ok else "confirm"


def _t_lessor_account(s: Any, role: str) -> str:
    return DONE if (_bv(s).get("lessor_account_no") or _split(s.lessor_account)[1]) else "account"


def _t_tenant_account(s: Any, role: str) -> str:
    return DONE if (_bv(s).get("tenant_account_no") or _split(s.tenant_refund_account)[1]) else "account"


def _one_won_applies(s: Any) -> bool:
    return _is_new(s) and s.bank_verify_mode != "NOT_REQUIRED"


def _t_one_won(s: Any, role: str) -> str:
    if s.is_bank_verify_done():
        return DONE
    bv = _bv(s)
    # 임대인: 임차인 계좌로 1원 보내기(to_tenant) → 임차인이 보낸 1원의 코드 입력(to_lessor)
    send_key, recv_key = ("to_tenant", "to_lessor") if role == "lessor" else ("to_lessor", "to_tenant")
    if not bv.get(f"{send_key}_sent_at"):
        return "send"
    if not bv.get(f"{recv_key}_verified"):
        return "code" if bv.get(f"{recv_key}_sent_at") else WAIT
    return DONE


def _bank_skippable(s: Any) -> bool:
    """기존 카드 화면에서 계좌·1원 없이 2단계 이상으로 넘어간 계약방(1원 확인을 시작하지 않아 서명 조건도 아님)."""
    return s.current_step >= 2 and not s.is_bank_verify_enforced()


def _t_registry_lessor(s: Any, role: str) -> str:
    return DONE if (s.step1_lessor_confirmed or _registry_skipped(s)) else "present"


def _t_registry_tenant(s: Any, role: str) -> str:
    if _registry_skipped(s) or s.step1_tenant_locked:
        return DONE
    if not s.step1_lessor_confirmed:
        return WAIT
    return "confirm" if (s.tenant_registry or {}).get("submitted") else "upload"


def _t_facility(s: Any, role: str) -> str:
    if role == "lessor":
        return DONE if s.step2_lessor_confirmed else "inspect"
    if s.step2_tenant_locked:
        return DONE
    return "confirm" if s.step2_lessor_confirmed else WAIT


def _t_agree(s: Any, role: str) -> str:
    return DONE if (s.step3_lessor_agreed if role == "lessor" else s.step3_tenant_agreed) else "agree"


def _t_sign(s: Any, role: str) -> str:
    return DONE if (s.lessor_signature if role == "lessor" else s.tenant_signature) else "sign"


def _t_recheck(s: Any, role: str) -> str:
    return DONE if s.tenant_recheck_at else "recheck"


def _t_deposit_pay(s: Any, role: str) -> str:
    return DONE if getattr(s, "deposit_sent_at", "") else "sent"


def _t_deposit_confirm(s: Any, role: str) -> str:
    return DONE if _completed(s) else "complete"


def _ask_one_won(s: Any) -> str:
    return (f"서로 1원씩 보내 계좌 주인을 확인합니다. {_lessor_name(s)}님은 {_tenant_name(s)}님 계좌({tenant_account_label(s)})로, "
            f"{_tenant_name(s)}님은 {_lessor_name(s)}님 계좌({lessor_account_label(s)})로 화면에 보이는 4자리 숫자를 받는 분 통장 표시에 적어 1원을 보내 주세요. "
            "받은 분은 통장 입금 내역의 4자리 숫자를 입력해 주세요.")


def _ans_one_won(s: Any, role: str) -> str:
    if s.bank_verify_mode == "SKIPPED_MUTUAL":
        return "양측 합의로 1원 확인을 생략했습니다."
    return "1원 확인 완료 ✓"


def _ans_registry_tenant(s: Any, role: str) -> str:
    if _registry_skipped(s):
        return "등기부등본 직접 열람을 생략합니다 (본인 선택)."
    tr = s.tenant_registry or {}
    owner = tr.get("owner_name") or ""
    return f"등기부등본을 직접 열람해 확인했습니다{f' · 소유자 {owner}' if owner else ''}."


def _ans_sign(s: Any, role: str) -> str:
    return "✍️ 자필 서명 완료"


def _ans_recheck(s: Any, role: str) -> str:
    if str(s.tenant_recheck_at or "").startswith("SKIPPED_BY_TENANT:"):
        return "등기부 열람을 생략해 재열람도 생략합니다."
    if _tenant_viewed_registry_today(s):
        return "당일 계약 중 확인한 등기부로 체결 직전 확인 완료 (3차 확인은 잔금 처리 전 진행)"
    return "체결 직전 다시 열람했고 변동이 없습니다."


def _at_bv(key: str) -> Callable[[Any, str], str]:
    return lambda s, role: str(_bv(s).get(key) or "")


def _at_one_won(s: Any, role: str) -> str:
    bv = _bv(s)
    return str(bv.get("to_lessor_verified_at" if role == "lessor" else "to_tenant_verified_at") or bv.get("skip_lessor_at" if role == "lessor" else "skip_tenant_at") or "")


def _at_recheck(s: Any, role: str) -> str:
    v = str(s.tenant_recheck_at or "")
    return v.split(":", 1)[1] if v.startswith("SKIPPED_BY_TENANT:") else v


def _no_time(s: Any, role: str) -> str:
    return ""


STAGES: List[Stage] = [
    Stage("enter", "입장", ("lessor", "tenant"), _t_enter,
          ask=lambda s: "",
          answer=lambda s, role: f"{name_of(s, role)}, {_place(s)} 계약 요청합니다.",
          at=lambda s, role: s.called_at or ""),
    Stage("join", "상대방 입장", ("lessor", "tenant"), _t_join,
          ask=lambda s: f"{ROLE_KO['tenant' if s.initiated_by_role == 'lessor' else 'lessor']} 입장을 기다리고 있습니다. (입장 코드 {s.session_code})",
          answer=lambda s, role: f"{ROLE_KO[role]} {name_of(s, role)}입니다.",
          at=lambda s, role: s.responded_at or ""),
    Stage("id_check", "신분증 확인", ("lessor", "tenant"), _t_id,
          ask=lambda s: "두 분이 모두 입장했습니다. 서로 실물 신분증을 보여 주고 이름·사진을 확인해 주세요.",
          answer=lambda s, role: "신분증 확인 완료",
          at=lambda s, role: (s.lessor_id_checked_at if role == "lessor" else s.tenant_id_checked_at) or "",
          applies=_is_new),
    Stage("lessor_account", "임대인 수납 계좌", ("lessor",), _t_lessor_account,
          ask=lambda s: f"{_lessor_name(s)}님, 보증금과 월세를 받을 계좌번호를 알려 주세요. (예: 농협 123-4567-4567)",
          answer=lambda s, role: (lessor_account_label(s) if _bv(s).get("lessor_account_registered_at")
                                  else f"등록해 둔 수납 계좌를 씁니다: {lessor_account_label(s)}"),
          at=_at_bv("lessor_account_registered_at"), applies=_is_new, skip_when=_bank_skippable),
    Stage("tenant_account", "보증금 환불 계좌", ("tenant",), _t_tenant_account,
          ask=lambda s: f"{_tenant_name(s)}님, 퇴실할 때 보증금을 돌려받을 계좌번호를 입력해 주세요.",
          answer=lambda s, role: tenant_account_label(s),
          at=_at_bv("tenant_account_registered_at"), applies=_is_new, skip_when=_bank_skippable),
    Stage("one_won", "1원 계좌 확인", ("lessor", "tenant"), _t_one_won,
          ask=_ask_one_won, answer=_ans_one_won, at=_at_one_won, applies=_one_won_applies, skip_when=_bank_skippable),
    Stage("registry_lessor", "등기부 제시", ("lessor",), _t_registry_lessor,
          ask=lambda s: f"{_lessor_name(s)}님, 소유자 본인임을 보여 줄 등기부등본(또는 등기권리증)을 제시해 주세요.",
          answer=lambda s, role: "등기부등본을 제시했습니다.",
          at=_no_time, applies=_is_new),
    Stage("registry_tenant", "등기부 직접 열람", ("tenant",), _t_registry_tenant,
          ask=lambda s: (f"{_tenant_name(s)}님, {s.building_address or s.building_name} {s.room_no}호의 등기부등본을 "
                         "인터넷등기소에서 직접 열람해 PDF로 올려 주세요. 소유자가 임대인과 같은지, 근저당·압류가 있는지 확인합니다."),
          answer=_ans_registry_tenant,
          at=lambda s, role: str((s.tenant_registry or {}).get("submitted_at") or (s.tenant_registry or {}).get("skipped_at") or ""),
          applies=_is_new),
    Stage("facility", "옵션·시설 점검", ("lessor", "tenant"), _t_facility,
          ask=_facility_ask,
          answer=lambda s, role: "점검 내용을 기록했습니다." if role == "lessor" else "점검 내용 확인했습니다.",
          at=_no_time, applies=_is_new),
    Stage("agree", "계약 조건·표준계약서 동의", ("lessor", "tenant"), _t_agree,
          ask=lambda s: (f"계약 조건을 확인해 주세요: 보증금 {_won((s.terms or {}).get('deposit'))} · 월세 {_won((s.terms or {}).get('monthly_rent'))} · "
                         f"관리비 {_won((s.terms or {}).get('maintenance_fee'))} · 입주 {(s.terms or {}).get('move_in_date') or '-'} · "
                         f"{(s.terms or {}).get('lease_term_months') or '-'}개월. 표준계약서 전문과 특약을 끝까지 읽고 동의하거나, 바꿀 조건은 수정 제안해 주세요."),
          answer=lambda s, role: f"계약 조건과 표준계약서에 동의합니다 (v{s.revision}).",
          at=_no_time),
    Stage("sign", "전자서명", ("lessor", "tenant"), _t_sign,
          ask=lambda s: "두 분 모두 자필 서명을 해 주세요. 서명하면 계약 내용이 SHA-256으로 봉인됩니다.",
          answer=_ans_sign,
          at=lambda s, role: (s.lessor_signed_at if role == "lessor" else s.tenant_signed_at) or ""),
    Stage("recheck", "체결 직전 등기부 확인", ("tenant",), _t_recheck,
          ask=lambda s: (
              f"{_tenant_name(s)}님, 오늘 계약 중 직접 확인하신 등기부등본으로 체결 직전 확인을 이어갑니다. (3차 확인은 잔금 처리 전에 진행합니다.)"
              if _tenant_viewed_registry_today(s)
              else f"{_tenant_name(s)}님, 체결 직전에 등기부등본을 한 번 더 열람해 그 사이 근저당·압류·소유자 변동이 없는지 확인해 주세요."
          ),
          answer=_ans_recheck, at=_at_recheck, applies=_is_new),
    Stage("deposit_pay", "계약금 송금", ("tenant",), _t_deposit_pay,
          ask=lambda s: f"{_tenant_name(s)}님, 계약금 {_won((s.terms or {}).get('contract_deposit'))}을 {lessor_account_label(s) or '임대인 계좌'} ({_lessor_name(s)})으로 보내 주세요.",
          answer=lambda s, role: f"계약금 {_won((s.terms or {}).get('contract_deposit'))} 송금했습니다.",
          at=lambda s, role: str(getattr(s, "deposit_sent_at", "") or ""), applies=_is_new),
    Stage("deposit_confirm", "입금 확인 · 체결", ("lessor",), _t_deposit_confirm,
          ask=lambda s: f"{_lessor_name(s)}님, 계약금 입금을 확인하면 계약이 체결됩니다.",
          answer=lambda s, role: "입금 확인했습니다. 계약을 체결합니다.",
          at=lambda s, role: s.completed_at or "", applies=_is_new),
]
STAGE_KEYS = tuple(st.key for st in STAGES)


# ───────────────────────── 계산 ─────────────────────────
def _actor_roles(s: Any, st: Stage) -> Tuple[str, ...]:
    if st.key == "enter":
        return (s.initiated_by_role if s.initiated_by_role in ROLES else "lessor",)
    if st.key == "join":
        return ("tenant" if s.initiated_by_role == "lessor" else "lessor",)
    return st.actors


def _tasks(s: Any, st: Stage) -> Dict[str, str]:
    return {r: st.task(s, r) for r in _actor_roles(s, st)}


def _is_done(tasks: Dict[str, str]) -> bool:
    return all(v == DONE for v in tasks.values())


def stage_states(s: Any) -> List[Dict[str, Any]]:
    """적용되는 단계마다 {stage, tasks, state} 를 돌려준다. state: done | skipped | current | pending."""
    rows = [{"stage": st, "tasks": _tasks(s, st)} for st in STAGES if st.applies(s)]
    final = _completed(s)
    for row in rows:
        if _is_done(row["tasks"]):
            row["state"] = "done"
        elif final or row["stage"].skip_when(s):
            row["state"] = "skipped"
        else:
            row["state"] = "pending"
    if s.status in ("IN_PROGRESS", "PAUSED"):
        cur = next((r for r in rows if r["state"] == "pending"), None)
        if cur is not None:
            cur["state"] = "current"
    return rows


def _widget(s: Any, st: Stage, role: str, task: str) -> Dict[str, Any]:
    """액션 독(하단 고정 입력 영역)에 그릴 입력 위젯 정의."""
    if task == WAIT or not task:
        return {"type": "wait"}
    k = st.key
    if k == "join":
        # 입장·서명·파일 업로드는 본인인증 관문이 걸린 기존 엔드포인트로 직접 보낸다(endpoint).
        return {"type": "buttons", "buttons": [{"action": "join", "label": "🤝 입장하기", "endpoint": "respond"}]}
    if k == "id_check":
        return {"type": "buttons", "buttons": [{"action": "confirm", "label": "✅ 신분증 확인 완료"}],
                "links": [{"label": "☎️ 주민등록증 진위확인 1382", "href": "tel:1382"},
                          {"label": "🏛️ 정부24 진위확인", "href": "https://www.gov.kr"}]}
    if k in ("lessor_account", "tenant_account"):
        return {"type": "account", "placeholder": "예: 농협 123-4567-4567", "holder": name_of(s, role)}
    if k == "one_won":
        to_label = tenant_account_label(s) if role == "lessor" else lessor_account_label(s)
        base = {"skip": {"action": "skip", "label": "양측 합의로 1원 확인 생략"}}
        if task == "send":
            return {"type": "one_won_send", "to_account": to_label, "to_name": name_of(s, "tenant" if role == "lessor" else "lessor"), **base}
        return {"type": "code4", **base}
    if k == "registry_lessor":
        return {"type": "buttons", "buttons": [{"action": "present", "label": "📄 등기부등본 제시 완료"}]}
    if k == "registry_tenant":
        if task == "upload":
            return {"type": "registry", "address": s.building_address or s.building_name, "room_no": s.room_no,
                    "endpoint": "tenant-registry", "ai_endpoint": "registry-ai",
                    "skip": {"action": "skip", "label": "열람 생략 (본인 선택)", "confirm_required": True}}
        return {"type": "buttons", "buttons": [{"action": "confirm", "label": "✅ 열람 결과 확인 완료"}]}
    if k == "facility":
        opt_items = _option_items(s)
        notes = str(getattr(s, "facility_notes", "") or "")
        photos = len(s.facility_photos or [])
        if role == "lessor":
            return {"type": "facility", "options": len(opt_items), "option_items": opt_items,
                    "facility_notes": notes, "photos": photos, "photo_endpoint": "facility-photos"}
        return {"type": "buttons", "buttons": [{"action": "confirm", "label": "✅ 점검 내용 확인"}],
                "detail": {"action": "open_facility", "label": "🛋️ 점검표·사진 보기"},
                "options": len(opt_items), "option_items": opt_items,
                "facility_notes": notes, "photos": photos}
    if k == "agree":
        from . import contract_chat
        return {"type": "agree", "revision": s.revision, "open_requests": len(contract_chat.open_items(s.id))}
    if k == "sign":
        return {"type": "sign", "revision": s.revision, "endpoint": "step4/sign"}
    if k == "recheck":
        return {"type": "recheck", "address": s.building_address or s.building_name, "room_no": s.room_no,
                "viewed_today": _tenant_viewed_registry_today(s)}
    if k == "deposit_pay":
        return {"type": "deposit_send", "amount": int((s.terms or {}).get("contract_deposit") or 0),
                "account": lessor_account_label(s), "holder": _lessor_name(s)}
    if k == "deposit_confirm":
        return {"type": "buttons", "buttons": [{"action": "complete", "label": "💰 입금 확인 · 계약 체결"}]}
    return {"type": "buttons", "buttons": []}


def _wait_text(s: Any, st: Stage, waiting_on: List[str]) -> str:
    if not waiting_on:
        return ""
    names = " · ".join(f"{name_of(s, r)}님" for r in waiting_on)
    return f"{names} 차례예요 · {st.title}"


def transcript(s: Any, rows: Optional[List[Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
    """지나간 단계의 대화 기록(AI 질문 → 역할별 답변). 시각이 없는 단계는 앞 기록 시각을 이어 쓴다."""
    rows = rows if rows is not None else stage_states(s)
    out: List[Dict[str, Any]] = []
    last = s.called_at or ""
    for row in rows:
        st, state = row["stage"], row["state"]
        if state == "pending":
            break
        if st.ask(s) and st.key != "enter":
            out.append({"stage": st.key, "by": "ai", "text": st.ask(s), "at": last})
        if state == "skipped":
            out.append({"stage": st.key, "by": "system", "text": f"{st.title} 단계는 건너뛰었습니다.", "at": last})
            continue
        for role, task in row["tasks"].items():
            if task != DONE:
                continue
            at = st.at(s, role) or last
            if at < last:
                at = last
            out.append({"stage": st.key, "by": role, "name": name_of(s, role), "text": st.answer(s, role), "at": at})
            last = at
        if state == "current":
            break
    if s.status == "COMPLETED":
        out.append({"stage": "done", "by": "ai", "text": "🎉 계약이 체결되었습니다. 계약서와 확정일자·전입신고 안내를 확인해 주세요.",
                    "at": s.completed_at or last})
    elif s.status == "CANCELLED":
        out.append({"stage": "cancelled", "by": "ai", "text": f"⛔ 계약이 중단되었습니다. {s.cancel_reason or ''}".strip(),
                    "at": s.cancelled_at or last})
    for i, m in enumerate(out):
        m["seq"] = i
    return out


def script_view(s: Any, role: str = "") -> Dict[str, Any]:
    """계약방 화면용 대본: 진행 막대 · 지금 할 일 · 대화 기록. role 은 조회자('lessor'|'tenant'|'' = 관리인)."""
    rows = stage_states(s)
    progress = [{"key": r["stage"].key, "title": r["stage"].title, "state": r["state"]} for r in rows]
    cur_row = next((r for r in rows if r["state"] == "current"), None)
    current: Optional[Dict[str, Any]] = None
    if cur_row is not None:
        st, tasks = cur_row["stage"], cur_row["tasks"]
        my_task = tasks.get(role, DONE) if role in ROLES else DONE
        actionable = [r for r, t in tasks.items() if t not in (DONE, WAIT)]
        waiting_on = [r for r in actionable if r != role]
        my_turn = s.status == "IN_PROGRESS" and my_task not in (DONE, WAIT)
        current = {
            "key": st.key,
            "title": st.title,
            "ask": st.ask(s),
            "actors": list(tasks.keys()),
            "tasks": tasks,
            "my_task": my_task,
            "my_turn": my_turn,
            "waiting_on": waiting_on,
            "wait_text": _wait_text(s, st, waiting_on) if not my_turn else "",
            "widget": _widget(s, st, role, my_task) if my_turn else {"type": "wait"},
        }
    done_n = sum(r["state"] in ("done", "skipped") for r in rows)
    view = {
        "version": 1,
        "mode": s.mode,
        "status": s.status,
        "revision": s.revision,
        "progress": progress,
        "done_count": done_n,
        "total": len(rows),
        "current": current,
        "paused": s.status == "PAUSED",
        "transcript": transcript(s, rows),
    }
    view["rev"] = script_rev(s, rows)
    return view


def script_rev(s: Any, rows: Optional[List[Dict[str, Any]]] = None) -> str:
    """대본이 바뀌었는지 빠르게 비교하는 짧은 해시(폴링용)."""
    rows = rows if rows is not None else stage_states(s)
    sig = [s.status, s.revision, [(r["stage"].key, r["state"], r["tasks"]) for r in rows]]
    return hashlib.sha256(json.dumps(sig, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]


# ───────────────────────── 글자로 답하기 (자연어 해석) ─────────────────────────
_YES_WORDS = ("확인", "완료", "네", "예", "넵", "맞아", "맞습니다", "좋아", "좋습니다", "동의")
_SENT_WORDS = ("송금", "보냈", "이체")
# 글자 답으로 바로 처리해도 되는 (단계, 할 일) → 동작. 체결(입금 확인)·생략·변동 신고처럼 무거운 동작은 버튼으로만 한다.
_TEXT_CONFIRMABLE = {
    ("id_check", "confirm"): "confirm",
    ("registry_lessor", "present"): "present",
    ("registry_tenant", "confirm"): "confirm",
    ("facility", "confirm"): "confirm",
    ("agree", "agree"): "agree",
    ("recheck", "recheck"): "recheck",
}


def parse_answer(s: Any, role: str, text: str) -> Dict[str, Any]:
    """내 차례 질문에 글자로 답한 내용을 해석한다(저장하지 않음).
    돌려주는 값: {ok, stage, action, value, confirm_text?, needs_confirm, hint?}. ok=False 면 일반 대화로 보내면 된다."""
    import re as _re
    view = script_view(s, role)
    cur = view["current"]
    t = (text or "").strip()
    if not cur or not cur["my_turn"] or not t:
        return {"ok": False, "hint": "지금은 답할 질문이 없어 일반 대화로 보냅니다."}
    key, task = cur["key"], cur["my_task"]
    base = {"stage": key, "rev": view["rev"]}
    if task == "account":
        bank, no = _split(t)
        digits = _re.sub(r"\D", "", no)
        if len(bank) < 2 or not (8 <= len(digits) <= 20):
            return {"ok": False, **base, "hint": "계좌번호 형식이 아니에요. 은행명과 숫자를 함께 적어 주세요. (예: 농협 123-4567-4567)"}
        no = _re.sub(r"[^\d\-]", "", no.replace(" ", "-")).strip("-")
        return {"ok": True, **base, "action": "account", "value": {"bank_name": bank, "account_no": no}, "needs_confirm": True,
                "confirm_text": f"{bank} {no} (예금주 {name_of(s, role)}) 으로 등록할까요?"}
    if task == "code":
        m = _re.fullmatch(r"\D*(\d)\D*(\d)\D*(\d)\D*(\d)\D*", t)
        if not m:
            return {"ok": False, **base, "hint": "통장 입금 내역에 찍힌 숫자 4자리만 입력해 주세요. (예: 4821)"}
        return {"ok": True, **base, "action": "code", "value": {"code": "".join(m.groups())}, "needs_confirm": False}
    if task == "sent" and any(w in t for w in _SENT_WORDS):
        return {"ok": True, **base, "action": "sent", "value": {}, "needs_confirm": False}
    act = _TEXT_CONFIRMABLE.get((key, task))
    compact = t.replace(" ", "")
    if act and any(w in compact for w in _YES_WORDS) and not any(n in compact for n in ("안", "아니", "못", "변동있")):
        value = {"revision": s.revision} if act == "agree" else ({"changed": False} if act == "recheck" else {})
        return {"ok": True, **base, "action": act, "value": value, "needs_confirm": act in ("agree", "recheck"),
                "confirm_text": {"agree": f"계약 조건과 표준계약서(v{s.revision})에 동의할까요?",
                                 "recheck": "다시 열람한 등기부에 변동이 없다고 기록할까요?"}.get(act, "")}
    return {"ok": False, **base, "hint": "질문에 대한 답으로 알아듣지 못해 일반 대화로 보냅니다. 아래 버튼으로도 답할 수 있어요."}
