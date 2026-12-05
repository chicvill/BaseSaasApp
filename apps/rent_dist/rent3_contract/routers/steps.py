"""
apps/rent_dist/rent3_contract/routers/steps.py — Step 2 시설점검/사진 · 취소/사전작성 · Step 3 조건/합의 · Step 4 서명 · Step 5 체결 · 진위확인.
"""
import os
import re
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from core.errors import Conflict, DomainError
from apps.rent_dist._rent3_core import Building, CoSignSession, Contract, Room, contract_chat, ensure_pool_seeded
from apps.rent_dist._rent3_core.authz import claims_from
from ._deps import APP_SRC, _session_view

router = APIRouter()

FIELD_KO = {
    "deposit": "보증금",
    "contract_deposit": "계약금",
    "monthly_rent": "월세",
    "maintenance_fee": "관리비",
    "cleaning_fee": "퇴실 청소비",
    "move_in_date": "입주일",
    "lease_term_months": "계약기간",
}


def terms_lock_enabled() -> bool:
    """RENT3_TERMS_LOCK: 기본 켜짐. '0' 이면 예전처럼 /terms 로 모든 조건을 바로 고칠 수 있다(비상·시연용)."""
    return os.environ.get("RENT3_TERMS_LOCK", "1").strip() != "0"


class Step2ConfirmReq(BaseModel):
    role: str = "tenant"
    option_checks: Optional[List[Dict[str, Any]]] = None
    facility_notes: Optional[str] = None


class CancelReq(BaseModel):
    role: str = "tenant"
    reason: str = ""


class PrefillReq(BaseModel):
    role: str = "lessor"
    updates: Dict[str, Any] = Field(default_factory=dict)


class FacilityPhotoReq(BaseModel):
    role: str = "tenant"
    photo_data_url: str
    caption: str = ""


class FacilityPhotoDeleteReq(BaseModel):
    role: str = "tenant"


class ReopenTermsReq(BaseModel):
    role: str = "lessor"
    confirm: bool = False


class TermsUpdateReq(BaseModel):
    role: str = "lessor"
    updates: Dict[str, Any] = Field(default_factory=dict)
    expected_revision: Optional[int] = None      # 화면이 근거로 삼은 리비전. 그 사이 상대가 조건을 바꿨으면 덮어쓰지 않고 거절한다


class LessorDirectTermsReq(BaseModel):
    role: str = "lessor"
    updates: Dict[str, Any] = Field(default_factory=dict)
    option_checks: Optional[List[Dict[str, Any]]] = None
    facility_notes: Optional[str] = None
    expected_revision: Optional[int] = None


class Step3AgreeReq(BaseModel):
    role: str = "tenant"
    expected_revision: Optional[int] = None


class Step4SignReq(BaseModel):
    role: str = "tenant"
    signature: str
    expected_revision: Optional[int] = None


class Step5CompleteReq(BaseModel):
    payment_method: str = "TRANSFER"
    own_account_checked: bool = False   # 임대인이 본인 계좌의 실제 거래내역에서 입금을 직접 확인함


@router.post("/sessions/{session_id}/step2")
def confirm_step2(session_id: str, req: Step2ConfirmReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    s.confirm_step2(
        role=req.role,
        option_checks=req.option_checks,
        facility_notes=req.facility_notes,
        app_source=APP_SRC,
    )
    return {
        "success": True,
        "message": "Step 2 호실 옵션 및 시설 점검표 상태가 실시간 반영되었습니다.",
        "session": _session_view(s, request, req.role),
    }


@router.post("/sessions/{session_id}/cancel")
def cancel_session(session_id: str, req: CancelReq, request: Request):
    """체결 전 계약 취소(당사자만). 사유가 상대방 화면에 그대로 전달되고 호실이 다시 열린다."""
    s = CoSignSession.by_code_or_id(session_id)
    s.cancel(req.role, req.reason, app_source=APP_SRC)
    return {"success": True, "message": "계약을 취소했습니다. 호실이 다시 열렸습니다.", "session": _session_view(s, request, req.role)}


@router.post("/sessions/{session_id}/prefill")
def prefill_session(session_id: str, req: PrefillReq, request: Request):
    """대면 전 사전 작성: 임대인은 계약 조건, 임차인은 이메일·차량번호. 상대가 연결하기 전에만 가능하며 만난 뒤 ③단계에서 다시 합의한다."""
    s = CoSignSession.by_code_or_id(session_id)
    s.prefill(req.role, req.updates, app_source=APP_SRC)
    return {"success": True, "message": "사전 작성 내용을 저장했습니다. 만나서 ③단계에서 양쪽이 다시 확인합니다.", "session": _session_view(s, request, req.role)}


@router.post("/sessions/{session_id}/facility-photos")
def add_facility_photo(session_id: str, req: FacilityPhotoReq, request: Request):
    """시설 점검 사진 업로드(모바일 카메라). 당사자만, 점검 단계에서만."""
    s = CoSignSession.by_code_or_id(session_id)
    rec = s.add_facility_photo(req.role, req.photo_data_url, req.caption, app_source=APP_SRC)
    return {"success": True, "message": "점검 사진이 기록되었습니다.", "photo": rec, "session": _session_view(s, request, req.role)}


@router.get("/sessions/{session_id}/facility-photos/{photo_id}")
def get_facility_photo(session_id: str, photo_id: str):
    s = CoSignSession.by_code_or_id(session_id)
    path, mime = s.facility_photo_path(photo_id)
    return FileResponse(path, media_type=mime)


@router.post("/sessions/{session_id}/facility-photos/{photo_id}/delete")
def delete_facility_photo(session_id: str, photo_id: str, req: FacilityPhotoDeleteReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    s.remove_facility_photo(req.role, photo_id, app_source=APP_SRC)
    return {"success": True, "message": "사진을 지웠습니다.", "session": _session_view(s, request, req.role)}


@router.post("/sessions/{session_id}/reopen-facility")
def reopen_facility(session_id: str, req: ReopenTermsReq, request: Request):
    """서명 전 단계에서 옵션·시설 점검(2단계)을 다시 열어 수정·재합의한다."""
    s = CoSignSession.by_code_or_id(session_id)
    s.reopen_facility(role=req.role, app_source=APP_SRC)
    return {
        "success": True,
        "message": "옵션·시설 점검 단계를 다시 열었습니다. 수정 후 양측 확인을 다시 진행해 주세요.",
        "session": _session_view(s, request, req.role),
    }


@router.post("/sessions/{session_id}/reopen-terms")
def reopen_terms(session_id: str, req: ReopenTermsReq, request: Request):
    """서명 이후 조건 변경: 경고를 확인(confirm)하면 양측 서명·동의가 지워지고 3단계로 돌아간다."""
    s = CoSignSession.by_code_or_id(session_id)
    if not req.confirm:
        raise DomainError(
            "조건을 다시 열면 양측 서명과 3단계 동의가 초기화되고 3단계로 돌아갑니다.",
            hint="그래도 진행하려면 확인 후 다시 요청해 주세요(confirm=true).",
        )
    s.reopen_terms(role=req.role, app_source=APP_SRC)
    who = "임대인" if req.role == "lessor" else "임차인"
    contract_chat.system_note(s, f"{who}이(가) 조건을 다시 열었습니다. 양측 서명·동의가 초기화되고 3단계로 돌아갔습니다 (리비전 v{s.revision}).", step=3)
    return {
        "success": True,
        "level": "diff",
        "message": f"조건을 다시 열었습니다. 서명이 초기화되고 3단계로 돌아갑니다 (리비전 v{s.revision}).",
        "session": _session_view(s, request, req.role),
    }


@router.post("/sessions/{session_id}/terms")
def update_terms(session_id: str, req: TermsUpdateReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    if req.expected_revision is not None and req.expected_revision != s.revision and s.terms_changes(req.updates):
        raise Conflict(
            "그 사이 상대방이 계약 조건을 바꿨습니다. 화면을 새로 불러왔으니 확인한 뒤 다시 진행해 주세요.",
            hint="내가 고치던 값이 있다면 최신 조건과 비교해서 다시 입력하세요.",
        )
    if terms_lock_enabled() and s.call_status != "CALLING" and s.status == "IN_PROGRESS":
        changed_keys = s.terms_changes(req.updates)      # 지금 값과 같게 넘어온 항목은 그대로 통과한다
        if changed_keys and s.current_step >= 4:
            raise Conflict(
                "서명 단계 이후에는 조건을 바로 고칠 수 없습니다.",
                hint="'조건 다시 열기'를 쓰세요. 양측 서명과 3단계 동의가 초기화되고 3단계로 돌아갑니다.",
            )
        locked = [FIELD_KO[k] for k in changed_keys if k in CoSignSession.TERMS_LOCKED_FIELDS]
        if locked:
            raise Conflict(
                f"{', '.join(locked)}은(는) 직접 고칠 수 없습니다. 상대에게 제안하고 수락을 받아야 바뀝니다.",
                hint="계약방 채팅(💬)에서 '제안'을 보내세요. 인적사항·납부 시점·세금계산서 정보·특약은 직접 고칠 수 있습니다.",
            )
    prev_rev = s.revision
    s.update_terms(role=req.role, updates=req.updates, app_source=APP_SRC)
    changed = s.revision != prev_rev
    return {
        "success": True,
        "changed": changed,
        "level": "diff" if changed else "success",
        "message": (
            f"계약 조건이 수정되어 리비전(v{s.revision})이 갱신되었으며, 양측 동의 잠금이 재확인 대기로 초기화되었습니다."
            if changed
            else "변경된 조건이 없습니다."
        ),
        "session": _session_view(s, request, req.role),
    }


@router.post("/sessions/{session_id}/lessor-terms")
def lessor_direct_update_terms(session_id: str, req: LessorDirectTermsReq, request: Request):
    """임대인이 표준계약서 화면에서 임대조건과 옵션·설비 상태를 직접 조율·저장한다 (임차인은 읽기 전용 확인 후 동의)."""
    s = CoSignSession.by_code_or_id(session_id)
    if req.role != "lessor":
        raise DomainError("임대인만 계약 조건과 옵션 상태를 직접 수정할 수 있습니다.")
    if s.status != "IN_PROGRESS":
        raise Conflict("진행 중인 스마트 계약에서만 조건을 수정할 수 있습니다.")
    if s.current_step >= 4:
        raise Conflict(
            "서명 단계 이후에는 조건을 바로 고칠 수 없습니다.",
            hint="'조건 다시 열기'를 쓰세요. 양측 서명과 3단계 동의가 초기화되고 3단계로 돌아갑니다.",
        )
    if req.expected_revision is not None and req.expected_revision != s.revision and s.terms_changes(req.updates):
        raise Conflict("최신 계약 조건으로 화면을 새로 불러왔습니다. 확인 후 다시 저장해 주세요.")

    merged = {**(s.terms or {}), **(req.updates or {})}
    dep = int(merged.get("deposit") or 0)
    cdep = int(merged.get("contract_deposit") or 0)
    clean = int(merged.get("cleaning_fee") or 0)
    months = int(merged.get("lease_term_months") or 12)
    if dep < 0 or cdep < 0 or int(merged.get("monthly_rent") or 0) < 0 or int(merged.get("maintenance_fee") or 0) < 0:
        raise DomainError("금액은 0원 이상으로 입력해 주세요.")
    if cdep > dep:
        raise DomainError("계약금은 보증금을 넘을 수 없습니다.")
    if clean > dep:
        raise DomainError("퇴실 청소비는 보증금을 넘을 수 없습니다.")
    if months < 1 or months > 60:
        raise DomainError("계약기간은 1~60개월 사이로 입력해 주세요.")

    # 기존 미응답 제안/일괄제시가 남아 있으면 자동 정리하여 동의 차단을 방지한다
    from apps.rent_dist._rent3_core.pool import now_iso
    for prev_msg in contract_chat.open_items(s.id):
        prev_msg.status = "withdrawn"
        prev_msg.resolved_by = "system"
        prev_msg.resolved_at = now_iso()
        prev_msg.save(action="contract_proposal_cleared_by_lessor_direct", app_source=APP_SRC)

    opt_changed = False
    if req.option_checks is not None:
        s.option_checks = list(req.option_checks)
        opt_changed = True
    if req.facility_notes is not None and req.facility_notes != (s.facility_notes or ""):
        s.facility_notes = req.facility_notes
        opt_changed = True
    if opt_changed:
        s.save(action="lessor_direct_options_updated", app_source=APP_SRC)

    prev_rev = s.revision
    if req.updates:
        s.update_terms(role="lessor", updates=req.updates, app_source=APP_SRC)
    Room.sync_listing_draft_from_cosign(s.draft_contract_id, s.terms, req.option_checks, app_source=APP_SRC)
    changed = (s.revision != prev_rev) or opt_changed
    return {
        "success": True,
        "changed": changed,
        "level": "diff" if changed else "success",
        "message": (
            f"임대조건·옵션이 저장되었습니다 (v{s.revision}). 임차인이 내용을 확인하고 동의하면 전자서명으로 진행됩니다."
            if changed
            else "변경된 내용이 없습니다."
        ),
        "session": _session_view(s, request, "lessor"),
    }


@router.post("/sessions/{session_id}/step3/agree")
def agree_step3(session_id: str, req: Step3AgreeReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    s.agree_step3(role=req.role, expected_revision=req.expected_revision, app_source=APP_SRC)
    return {
        "success": True,
        "message": f"{'임대인' if req.role == 'lessor' else '임차인'} 계약 조건 합의 잠금이 완료되었습니다 (v{s.revision}).",
        "session": _session_view(s, request, req.role),
    }


class DemoPeerStepReq(BaseModel):
    my_role: str = "lessor"   # 체험 중인 내 역할(lessor | tenant) → 반대쪽(peer)이 다음 단계를 1회 자동 응답한다


@router.post("/sessions/{session_id}/demo-peer-step")
def demo_peer_auto_respond(session_id: str, req: DemoPeerStepReq, request: Request):
    """체험용 샘플빌(branch='demo') 계약방 전용: 혼자 체험하는 사용자를 위해 상대방의 다음 응답 1단계를 자동 처리한다."""
    from apps.rent_dist._rent3_core.demo_sandbox import is_demo_branch
    from apps.rent_dist._rent3_core.pool import now_iso
    s = CoSignSession.by_code_or_id(session_id)
    if not is_demo_branch(s.branch):
        raise DomainError("상대방 체험 자동 응답은 무료 체험용 샘플빌(demo) 계약방에서만 사용할 수 있습니다.")
    if s.status != "IN_PROGRESS":
        if s.status == "COMPLETED" and s.created_contract_id:
            ct = Contract.get(s.created_contract_id)
            if ct is not None and ct.keys_released is False:
                my_role = "tenant" if req.my_role == "tenant" else "lessor"
                peer = "tenant" if my_role == "lessor" else "lessor"
                peer_ko = "임차인" if peer == "tenant" else "임대인"
                peer_name = (s.terms or {}).get("tenant_name") or "이임차" if peer == "tenant" else (s.lessor_name or "김임대")
                br = dict(ct.balance_registry or {})
                if peer == "tenant" and not br.get("checked_at"):
                    ct.balance_registry = {**br, "checked_at": now_iso(), "changed": False, "issue_number": "DEMO-RECHECK-OK"}
                    ct.balance_sent_at = now_iso()
                    ct.save(action="demo_peer_balance_reg_and_sent", app_source=APP_SRC)
                    msg = f"{peer_ko}({peer_name})이 잔금 전 등기부등본 재확인(변동 없음) 및 잔금 송금을 완료했습니다."
                elif peer == "tenant" and not ct.balance_sent_at:
                    ct.balance_sent_at = now_iso()
                    ct.save(action="demo_peer_balance_sent", app_source=APP_SRC)
                    msg = f"{peer_ko}({peer_name})이 잔금 송금을 완료했습니다."
                elif peer == "lessor":
                    if not br.get("checked_at"):
                        msg = "먼저 임차인(나)이 ⑪ 잔금 전 등기부 재확인을 완료해 주세요."
                    else:
                        room = Room.get(ct.id_room)
                        bldg = Building.get(ct.id_building)
                        ct.keys_released = True
                        ct.keys_released_at = now_iso()
                        ct.keys_released_by = peer_name
                        ct.movein_guide = {
                            "doorlock_pwd": (room.doorlock_pwd if room and room.doorlock_pwd else "3010*"),
                            "common_entrance_pwd": (bldg.common_entrance_pwd if bldg and bldg.common_entrance_pwd else "#1234*"),
                            "wifi_info": (bldg.wifi_info if bldg and bldg.wifi_info else "SampleVill_5G / 12345678"),
                            "electric_guide": "한국전력공사 ☎ 123 또는 '한전:ON' 앱 → [이사정산·명의변경] → 입주일 계량기 지침 입력 후 사용자 등록",
                            "gas_guide": "관할 도시가스 고객센터(서울도시가스 ☎ 1588-5788 등) 전화·앱 → [전입·가스 연결 예약] → 입주 당일 계량기 확인 후 사용자 등록",
                            "extra_note": "분리수거는 1층 지정 구역에 배출해 주시고, 입주 당일 전입신고·확정일자도 꼭 진행해 주세요.",
                            "released_at": now_iso(),
                        }
                        ct.save(action="demo_peer_balance_keys_released", app_source=APP_SRC)
                        try:
                            from apps.rent_dist._rent3_core import contract_pdf
                            contract_pdf.save_contract_pdf(ct, building=bldg, session=s)
                        except Exception:
                            pass
                        msg = f"{peer_ko}({peer_name})이 잔금 입금을 확인하고 출입문 비밀번호와 전기·가스 사용자 등록 안내를 교부했습니다!"
                else:
                    msg = f"{peer_ko}({peer_name})은 현재 단계 응답을 이미 마쳤습니다."
                return {"success": True, "action_done": msg, "message": msg, "session": _session_view(s, request, my_role)}
        return {"success": True, "action_done": "이미 완료되었거나 중단된 계약방입니다.", "session": _session_view(s, request, req.my_role)}

    my_role = "tenant" if req.my_role == "tenant" else "lessor"
    peer = "tenant" if my_role == "lessor" else "lessor"
    peer_ko = "임차인" if peer == "tenant" else "임대인"
    peer_name = (s.terms or {}).get("tenant_name") or "이임차" if peer == "tenant" else (s.lessor_name or "김임대")

    if s.call_status == "CALLING":
        s.respond_to_call(responder_role=peer, app_source=APP_SRC)
        if peer == "lessor" and not s.step1_lessor_confirmed:
            s.step1_lessor_confirmed = True
            s.save(action="demo_peer_lessor_reg_ready", app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 계약방에 입장했습니다."
    elif (peer == "tenant" and not s.tenant_checked_lessor_id) or (peer == "lessor" and not s.lessor_checked_tenant_id):
        if peer == "tenant":
            s.tenant_checked_lessor_id = True
            s.tenant_id_checked_at = now_iso()
        else:
            s.lessor_checked_tenant_id = True
            s.lessor_id_checked_at = now_iso()
        s.save(action="demo_peer_id_checked", app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 실물 신분증을 확인 완료했습니다."
    elif s.bank_verify_mode == "REQUIRED" and not (
        (peer == "tenant" and (s.bank_verify or {}).get("skip_tenant_agreed"))
        or (peer == "lessor" and (s.bank_verify or {}).get("skip_lessor_agreed"))
    ):
        bv = dict(s.bank_verify or {})
        if peer == "tenant":
            bv["skip_tenant_agreed"] = True
            bv["tenant_bank"] = bv.get("tenant_bank") or "카카오뱅크"
            bv["tenant_account_no"] = bv.get("tenant_account_no") or "3333-00-0000000"
        else:
            bv["skip_lessor_agreed"] = True
            bv["lessor_bank"] = bv.get("lessor_bank") or "농협"
            bv["lessor_account_no"] = bv.get("lessor_account_no") or "302-0000-1000-00"
        s.bank_verify = bv
        if bv.get("skip_lessor_agreed") and bv.get("skip_tenant_agreed"):
            s.bank_verify_mode = "SKIPPED_MUTUAL"
        s.save(action="demo_peer_bank_skip", app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 계좌 등록 및 1원 확인(대면 생략)에 합의했습니다."
    elif peer == "tenant" and not s.step1_tenant_locked and s.registry_check_mode != "SKIPPED_BY_TENANT":
        s.step1_lessor_confirmed = True
        s.step1_tenant_locked = True
        s.registry_check_mode = "SKIPPED_BY_TENANT"
        s.current_step = max(int(s.current_step or 1), 2)
        s.save(action="demo_peer_registry_ok", app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 등기부등본 확인을 완료했습니다."
    elif peer == "lessor" and not s.step1_lessor_confirmed:
        s.step1_lessor_confirmed = True
        if s.step1_tenant_locked or s.registry_check_mode == "SKIPPED_BY_TENANT":
            s.current_step = max(int(s.current_step or 1), 2)
        s.save(action="demo_peer_lessor_reg_ready", app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 등기부등본 제시를 확인했습니다."
    elif int(s.current_step or 1) <= 2 and ((peer == "lessor" and not s.step2_lessor_confirmed) or (peer == "tenant" and not s.step2_tenant_locked)):
        if peer == "tenant" and not s.step2_lessor_confirmed:
            msg = "임대인이 먼저 [옵션·설비 체크 열기]를 완료해야 임차인이 확인할 수 있습니다."
        elif peer == "lessor" and not (s.step1_tenant_locked or s.registry_check_mode == "SKIPPED_BY_TENANT"):
            msg = "먼저 임차인(나)이 ④ 등기부 확인(또는 생략)을 완료해 주세요."
        else:
            if peer == "lessor" and int(s.current_step or 1) < 2:
                s.current_step = 2
                s.save(action="demo_peer_advance_step2", app_source=APP_SRC)
            s.confirm_step2(role=peer, option_checks=s.option_checks, facility_notes=s.facility_notes or "체험 정상 확인", app_source=APP_SRC)
            msg = f"{peer_ko}({peer_name})이 옵션·시설설비 확인을 완료했습니다."
    elif int(s.current_step or 1) == 3 and ((peer == "lessor" and not s.step3_lessor_agreed) or (peer == "tenant" and not s.step3_tenant_agreed)):
        s.agree_step3(role=peer, expected_revision=s.revision, app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 표준계약서 내용에 동의했습니다 (v{s.revision})."
    elif int(s.current_step or 1) == 4 and ((peer == "lessor" and not s.lessor_signature) or (peer == "tenant" and not s.tenant_signature)):
        s.sign_step4(role=peer, signature=f"{peer_name} (체험 서명)", expected_revision=s.revision, app_source=APP_SRC)
        msg = f"{peer_ko}({peer_name})이 자필 전자서명을 완료했습니다."
    elif int(s.current_step or 1) == 5:
        if peer == "tenant" and (not s.deposit_sent_at or not s.tenant_recheck_at):
            now_s = now_iso()
            if not s.deposit_sent_at:
                s.deposit_sent_at = now_s
            if not s.tenant_recheck_at:
                s.tenant_recheck_at = now_s
            s.save(action="demo_peer_deposit_and_recheck", app_source=APP_SRC)
            msg = f"{peer_ko}({peer_name})이 체결 직전 등기부 재열람 확인 및 계약금 송금을 완료했습니다."
        elif peer == "lessor":
            now_s = now_iso()
            if not s.deposit_sent_at:
                s.deposit_sent_at = now_s
            if not s.tenant_recheck_at:
                s.tenant_recheck_at = now_s
            s.complete_step5_and_seal(payment_method="TRANSFER", app_source=APP_SRC)
            msg = f"{peer_ko}({peer_name})이 계약금 입금을 확인하고 계약을 최종 체결했습니다!"
        else:
            msg = f"{peer_ko}({peer_name})은 현재 단계 응답을 이미 마쳤습니다. 이제 내 차례를 진행해 주세요."
    else:
        msg = f"{peer_ko}({peer_name})은 현재 단계 응답을 이미 마쳤습니다. 이제 내 차례를 진행해 주세요."

    return {
        "success": True,
        "action_done": msg,
        "message": msg,
        "session": _session_view(s, request, my_role),
    }


@router.post("/sessions/{session_id}/step4/sign")
def sign_step4(session_id: str, req: Step4SignReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    s.sign_step4(
        role=req.role,
        signature=req.signature,
        expected_revision=req.expected_revision,
        app_source=APP_SRC,
    )
    ct_dump = None
    if s.status == "COMPLETED" and s.created_contract_id:
        ct_obj = Contract.get(s.created_contract_id)
        if ct_obj:
            ct_dump = ct_obj.model_dump()
    return {
        "success": True,
        "message": (
            f"🎉 비대면 재계약 체결 완료! 계약서({s.created_contract_id})가 봉인되었습니다."
            if s.status == "COMPLETED"
            else (
                "상호 신분증·계좌·등기 확인 기반 양측 전자서명 및 SHA-256 계약원본 무결성 봉인이 완료되었습니다!"
                if s.integrity_hash
                else f"{'임대인' if req.role == 'lessor' else '임차인'} 전자서명이 날인되었습니다."
            )
        ),
        "session": _session_view(s, request, req.role),
        **({"contract": ct_dump} if ct_dump is not None else {}),
    }


@router.post("/sessions/{session_id}/step5/complete")
def complete_step5(session_id: str, req: Step5CompleteReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    if not req.own_account_checked:
        raise DomainError(
            "본인 계좌의 실제 거래내역에서 입금을 직접 확인해야 체결할 수 있습니다.",
            hint="임차인이 보여 주는 이체 완료 화면·캡처는 위조될 수 있습니다. 은행 앱의 입금 내역을 확인해 주세요.",
        )
    from apps.rent_dist._rent3_core.demo_sandbox import is_demo_branch
    if is_demo_branch(s.branch) and not s.tenant_recheck_at:
        from apps.rent_dist._rent3_core.pool import now_iso
        s.tenant_recheck_at = now_iso()
        s.save(action="demo_auto_tenant_recheck", app_source=APP_SRC)
    result = s.complete_step5_and_seal(payment_method=req.payment_method, app_source=APP_SRC)
    result["session"] = _session_view(s, request)
    return {
        "success": True,
        "message": (
            f"계약 체결 완료! 계약·호실·입주자·수납 정보가 "
            f"즉시 업데이트되었습니다. 계약 접수번호는 {result['contract']['fixed_date_no']} 입니다 (법적 확정일자는 주민센터·등기소에서 별도로 받아야 합니다)."
        ),
        **result,
    }


def _ledger_diffs(ct: Contract, sess: CoSignSession) -> List[Dict[str, Any]]:
    """계약서에 표시되는 원장(contracts.json)이 서명 당시 세션 내용과 같은지 비교한다.

    서명 해시는 세션 데이터로만 계산되므로, 원장만 따로 고치면 해시 검사로는 걸리지 않는다.
    """
    t = sess.terms or {}
    checks = [
        ("deposit", "보증금", int(t.get("deposit", ct.deposit)), ct.deposit),
        ("monthly_rent", "월 임차료", int(t.get("monthly_rent", ct.monthly_rent)), ct.monthly_rent),
        ("maintenance_fee", "월 관리비", int(t.get("maintenance_fee", ct.maintenance_fee)), ct.maintenance_fee),
        ("contract_deposit", "계약금", int(t.get("contract_deposit", ct.contract_deposit)), ct.contract_deposit),
        ("lease_term_months", "임대차 개월 수", int(t.get("lease_term_months", ct.lease_term_months)), ct.lease_term_months),
        ("lease_type", "임대 유형", t.get("lease_type", ct.lease_type), ct.lease_type),
        ("pay_timing", "납부 시기", t.get("pay_timing", ct.pay_timing), ct.pay_timing),
        ("move_in_date", "입주일", t.get("move_in_date") or ct.move_in_date, ct.move_in_date),
        ("special_terms", "특약사항", t.get("special_terms", ct.special_terms), ct.special_terms),
        ("tenant_name", "임차인 성명", t.get("tenant_name", ct.tenant_name), ct.tenant_name),
        ("tenant_phone", "임차인 연락처", t.get("tenant_phone", ct.tenant_phone), ct.tenant_phone),
        ("lessor_account", "임차료 수납 계좌", sess.lessor_account, ct.lessor_account) if ct.lessor_account else None,
        ("tenant_refund_account", "보증금 환불 계좌", sess.tenant_refund_account, ct.tenant_refund_account) if ct.tenant_refund_account else None,
        ("room_no", "호실", sess.room_no, ct.room_no),
        ("lessor_signature", "임대인 서명", sess.lessor_signature, ct.lessor_signature),
        ("tenant_signature", "임차인 서명", sess.tenant_signature, ct.tenant_signature),
        ("integrity_hash", "무결성 해시", sess.integrity_hash, ct.integrity_hash),
    ]
    diffs: List[Dict[str, Any]] = []
    for item in checks:
        if item is None:
            continue
        key, label, signed, ledger = item
        if str(signed) != str(ledger):
            # 서명·해시·개인정보는 값을 그대로 보이지 않고 '다름'만 알린다.
            hide = key in ("lessor_signature", "tenant_signature", "integrity_hash", "tenant_name", "tenant_phone", "special_terms", "lessor_account", "tenant_refund_account")
            diffs.append({
                "field": key,
                "label": label,
                "signed": "" if hide else signed,
                "ledger": "" if hide else ledger,
            })
    return diffs


@router.get("/verify")
def verify_contract_integrity(hash: str = "", no: str = ""):
    """계약서 진위 확인 (공개). 인쇄본의 무결성 해시(SHA-256)와 계약번호로 서버 기록과 대조한다.

    개인정보(성명·연락처)는 응답에 넣지 않고, 확인에 필요한 최소 정보만 돌려준다.
    """
    ensure_pool_seeded()
    h = re.sub(r"[^0-9a-fA-F]", "", hash or "").lower()
    contract_no = (no or "").strip()
    if len(h) != 64:
        return {
            "success": True,
            "result": "INVALID_INPUT",
            "message": "무결성 해시는 64자리(0-9, a-f)입니다. 계약서에 적힌 값을 그대로 입력해 주세요.",
        }

    ct = next((c for c in Contract.all() if (c.integrity_hash or "").lower() == h), None)
    if ct is None and contract_no:
        by_no = Contract.get(contract_no)
        if by_no:
            return {
                "success": True,
                "result": "MISMATCH",
                "message": "입력한 계약번호는 존재하지만 서버에 기록된 해시와 다릅니다. 인쇄본이 변조되었거나 다른 계약서일 수 있습니다.",
                "contract_no": by_no.id,
            }
    if ct is None:
        return {
            "success": True,
            "result": "NOT_FOUND",
            "message": "이 해시로 체결된 계약이 서버에 없습니다. 인쇄본이 변조되었거나 이 시스템에서 만든 계약서가 아닐 수 있습니다.",
        }
    if contract_no and contract_no != ct.id:
        return {
            "success": True,
            "result": "MISMATCH",
            "message": "해시는 서버에 있지만 입력한 계약번호와 다른 계약의 것입니다. 인쇄본의 계약번호가 바뀌었을 수 있습니다.",
        }

    bldg_obj = Building.get(ct.id_building) if ct.id_building else None
    summary = {
        "contract_no": ct.id,
        "building_name": bldg_obj.building_name if bldg_obj else "",
        "room_no": ct.room_no,
        "contract_date": ct.contract_date,
        "lease_type": ct.lease_type,
        "fixed_date_no": getattr(ct, "fixed_date_no", "") or "",
        "status": ct.status,
    }
    sess = CoSignSession.get(ct.cosign_session_id) if ct.cosign_session_id else None
    if sess is None:
        return {
            "success": True,
            "result": "MATCHED_NO_SOURCE",
            "message": "서버에 기록된 해시와 일치합니다. 다만 원본 계약 데이터가 없어 내용 변경 여부까지는 다시 계산할 수 없습니다.",
            "summary": summary,
        }
    recomputed = sess.compute_integrity_hash()
    if recomputed != (ct.integrity_hash or "").lower():
        return {
            "success": True,
            "result": "ALTERED",
            "message": "서버에 저장된 계약 데이터가 서명 이후 바뀌었습니다. 이 계약서는 신뢰할 수 없습니다. 관리자에게 문의하세요.",
            "summary": summary,
        }
    diffs = _ledger_diffs(ct, sess)
    if diffs:
        return {
            "success": True,
            "result": "LEDGER_MISMATCH",
            "message": "서명 당시 내용은 그대로지만, 계약서에 표시되는 계약 원장이 서명 내용과 다릅니다. 원장이 서명 뒤에 수정되었을 수 있어 이 계약서는 신뢰할 수 없습니다.",
            "summary": summary,
            "diffs": diffs,
        }
    return {
        "success": True,
        "result": "INTACT",
        "message": "인쇄본의 해시가 서버 기록과 일치하고, 서명 이후 계약 내용과 계약 원장이 바뀌지 않았습니다.",
        "summary": summary,
    }


DEFAULT_ELECTRIC_GUIDE = "한국전력공사 ☎ 123 또는 '한전:ON' 앱 → [이사정산·명의변경] → 입주일 계량기 지침 입력 후 사용자 등록"
DEFAULT_GAS_GUIDE = "관할 도시가스 고객센터 전화·앱 → [전입(가스 연결) 예약] → 입주 당일 계량기 지침 확인 후 사용자 등록"


class BalanceSentReq(BaseModel):
    role: str = "tenant"


class BalanceConfirmReq(BaseModel):
    role: str = "lessor"
    own_account_checked: bool = True
    doorlock_pwd: str = ""
    common_entrance_pwd: str = ""
    wifi_info: str = ""
    electric_guide: str = ""
    gas_guide: str = ""
    extra_note: str = ""


class DemoMoveinReadyReq(BaseModel):
    branch: str = ""


@router.post("/demo/movein-ready")
def prepare_demo_movein_session(req: DemoMoveinReadyReq, request: Request):
    """임대인 체험 전용: 1~10단계를 건너뛰고 바로 ⑪ 등기부2 → ⑫ 잔금 확인 → ⑬ 비밀번호·전기·가스 교부 체험이 가능한 체결 완료 세션을 준비한다."""
    ensure_pool_seeded()
    from apps.rent_dist._rent3_core.demo_sandbox import ensure_demo_sandbox, is_demo_branch
    from apps.rent_dist._rent3_core.pool import now_iso

    c = claims_from(request) or {}
    br = (req.branch or c.get("b") or "").strip().lower()
    if not is_demo_branch(br):
        raise DomainError("입주 마무리 체험 세션은 무료 체험 공간(demo)에서만 생성할 수 있습니다.")

    lessor, tenant = ensure_demo_sandbox(reset=False, demo_branch=br)
    view_role = "tenant" if c.get("r") == "tenant" else "lessor"
    # 이미 체결 완료 + 출입정보 교부 대기 중인 301호 세션이 있으면 재사용
    for existing in CoSignSession.all():
        if existing.branch == br and existing.room_no == "301" and existing.status == "COMPLETED" and existing.created_contract_id:
            ct0 = Contract.get(existing.created_contract_id)
            if ct0 is not None and ct0.keys_released is False:
                return {"success": True, "session": _session_view(existing, request, view_role)}

    # 기존 진행 중 301호 세션이 있으면 정리 후 체결 완료 샘플 세션 생성
    for live in list(CoSignSession.all()):
        if live.branch == br and live.room_no == "301" and live.status in ("IN_PROGRESS", "PAUSED"):
            live.status = "CANCELLED"
            live.cancel_reason = "입주 마무리 체험 시작"
            live.save(action="demo_movein_replace", app_source=APP_SRC)

    room = Room.first(branch=br, room_no="301")
    if room is None:
        raise DomainError("체험용 301호 정보를 찾을 수 없습니다.")
    if room.active_contract_id:
        room.active_contract_id = ""
        room.id_tenant = ""
        room.is_published = True
        room.save(action="demo_movein_reopen_301", app_source=APP_SRC)

    s = CoSignSession.open_session(
        branch=br,
        room_no="301",
        tenant_name=tenant.name,
        tenant_phone=tenant.phone,
        mode="NEW",
        initiated_by_role="lessor",
        call_status="CONNECTED",
        lessor_login_verified=True,
        tenant_login_verified=True,
        id_tenant=tenant.id,
        app_source=APP_SRC,
    )
    now_s = now_iso()
    s.lessor_checked_tenant_id = True
    s.tenant_checked_lessor_id = True
    s.lessor_id_checked_at = now_s
    s.tenant_id_checked_at = now_s
    s.bank_verify = {
        **(s.bank_verify or {}),
        "skip_lessor_agreed": True,
        "skip_tenant_agreed": True,
        "lessor_bank": "농협",
        "lessor_account_no": "302-0000-1000-00",
        "tenant_bank": "카카오뱅크",
        "tenant_account_no": "3333-00-0000000",
    }
    s.bank_verify_mode = "SKIPPED_MUTUAL"
    s.step1_lessor_confirmed = True
    s.step1_tenant_locked = True
    s.registry_check_mode = "SKIPPED_BY_TENANT"
    s.current_step = 2
    s.save(action="demo_movein_fast_forward_step1", app_source=APP_SRC)
    s.confirm_step2(role="lessor", option_checks=s.option_checks, facility_notes="체험 정상 확인", app_source=APP_SRC)
    s.confirm_step2(role="tenant", option_checks=s.option_checks, facility_notes="체험 정상 확인", app_source=APP_SRC)
    s.agree_step3(role="lessor", expected_revision=s.revision, app_source=APP_SRC)
    s.agree_step3(role="tenant", expected_revision=s.revision, app_source=APP_SRC)
    s.sign_step4(role="lessor", signature=f"{lessor.name} (체험 서명)", expected_revision=s.revision, app_source=APP_SRC)
    s.sign_step4(role="tenant", signature=f"{tenant.name} (체험 서명)", expected_revision=s.revision, app_source=APP_SRC)
    s.deposit_sent_at = now_s
    s.tenant_recheck_at = now_s
    s.save(action="demo_movein_ready_seal", app_source=APP_SRC)
    s.complete_step5_and_seal(payment_method="TRANSFER", app_source=APP_SRC)

    return {
        "success": True,
        "message": "301호 체결 완료 상태로 입주 마무리 체험(⑪ 등기부2 → ⑫ 잔금 → ⑬ 출입·공과금 안내)을 시작합니다.",
        "session": _session_view(s, request, "lessor"),
    }


@router.post("/sessions/{session_id}/balance-sent")
def mark_balance_sent(session_id: str, req: BalanceSentReq, request: Request):
    """잔금 전 등기부 재확인(변동 없음)을 마친 임차인이 잔금 송금 완료를 임대인에게 알린다."""
    ensure_pool_seeded()
    s = CoSignSession.by_code_or_id(session_id)
    ct = Contract.get(s.created_contract_id) if (s.status == "COMPLETED" and s.created_contract_id) else None
    if ct is None or ct.keys_released is True:
        raise DomainError("잔금 송금을 알릴 계약이 없거나 이미 잔금 확인이 끝났습니다.")
    br = ct.balance_registry or {}
    if not br.get("checked_at") or br.get("changed"):
        raise DomainError(
            "잔금을 보내기 전에 먼저 등기부등본을 재확인해 주세요.",
            hint="⑪ 등기부2 탭에서 '변동 없음' 확인을 완료해야 안전하게 잔금을 송금할 수 있습니다.",
        )
    from apps.rent_dist._rent3_core.pool import now_iso
    ct.balance_sent_at = now_iso()
    ct.save(action="balance_sent_by_tenant", app_source=APP_SRC)
    return {
        "success": True,
        "message": "잔금 송금을 임대인에게 알렸습니다. 임대인이 입금을 확인하면 출입문 비밀번호와 전기·가스 등록 안내가 공개됩니다.",
        "contract": ct.model_dump(),
        "session": _session_view(s, request, "tenant"),
    }


@router.post("/sessions/{session_id}/balance-confirm")
def confirm_balance_and_release_guide(session_id: str, req: BalanceConfirmReq, request: Request):
    """임대인이 잔금 입금을 확인하고 출입문·공동현관 비밀번호 및 전기·가스 사용자 등록 안내를 임차인에게 교부한다."""
    ensure_pool_seeded()
    if not req.own_account_checked:
        raise DomainError("본인 계좌에서 잔금 입금을 확인한 뒤 체크해 주세요.")
    s = CoSignSession.by_code_or_id(session_id)
    ct = Contract.get(s.created_contract_id) if (s.status == "COMPLETED" and s.created_contract_id) else None
    if ct is None or ct.keys_released is not False:
        raise DomainError("잔금 확인 대기 중인 계약이 없습니다.", hint="이미 출입 정보 교부가 완료되었거나 대상 계약이 아닙니다.")
    br = ct.balance_registry or {}
    if not br.get("checked_at"):
        raise DomainError(
            "임차인의 잔금 전 등기부등본 재확인이 아직 완료되지 않았습니다.",
            hint="임차인이 ⑪ 등기부2 탭에서 변동 없음 확인을 마친 뒤 잔금 입금 확인을 진행해 주세요.",
        )
    if br.get("changed"):
        raise DomainError(
            "임차인이 잔금 전 등기부 변동을 신고해 교부가 잠겨 있습니다.",
            hint="등기부 변동 사항을 해소한 뒤 임차인이 다시 '변동 없음'으로 확인해야 교부할 수 있습니다.",
        )
    if ct.mortgage_cleanup_required and not br.get("mortgage_cleared"):
        raise DomainError("근저당 말소 특약이 있어 말소 확인 후 교부할 수 있습니다.")

    from apps.rent_dist._rent3_core.pool import now_iso
    room = Room.get(ct.id_room)
    bldg = Building.get(ct.id_building)
    door_pwd = (req.doorlock_pwd or (room.doorlock_pwd if room else "") or "").strip()
    ent_pwd = (req.common_entrance_pwd or (bldg.common_entrance_pwd if bldg else "") or "").strip()
    wifi = (req.wifi_info or (bldg.wifi_info if bldg else "") or "").strip()
    elec = (req.electric_guide or DEFAULT_ELECTRIC_GUIDE).strip()
    gas = (req.gas_guide or DEFAULT_GAS_GUIDE).strip()
    extra = (req.extra_note or "").strip()

    if room is not None and door_pwd and room.doorlock_pwd != door_pwd:
        room.update_doorlock(door_pwd, app_source=APP_SRC)

    who = (claims_from(request) or {}).get("u", "") or s.lessor_name or "lessor"
    now_s = now_iso()
    ct.keys_released = True
    ct.keys_released_at = now_s
    ct.keys_released_by = who
    ct.movein_guide = {
        "doorlock_pwd": door_pwd,
        "common_entrance_pwd": ent_pwd,
        "wifi_info": wifi,
        "electric_guide": elec,
        "gas_guide": gas,
        "extra_note": extra,
        "released_at": now_s,
    }
    ct.save(action="balance_confirmed_and_guide_released", app_source=APP_SRC)
    try:
        from apps.rent_dist._rent3_core import contract_pdf
        contract_pdf.save_contract_pdf(ct, building=bldg, session=s)
    except Exception:
        pass
    return {
        "success": True,
        "message": "잔금 입금을 확인하고 계약서 PDF에 잔금 영수 내역을 반영했으며, 출입문 비밀번호와 전기·가스 사용자 등록 안내를 교부했습니다.",
        "contract": ct.model_dump(),
        "session": _session_view(s, request, "lessor"),
    }


@router.get("/contracts/{contract_id}")
def get_sealed_contract(contract_id: str, request: Request):
    ensure_pool_seeded()
    ct = Contract.require(contract_id)
    bldg = Building.get(ct.id_building)
    room = Room.get(ct.id_room)
    c = claims_from(request) or {}
    can_see_access = (c.get("r") in ("lessor", "admin", "branch_admin")) or (ct.keys_released is True)
    access_defaults = {
        "doorlock_pwd": (ct.movein_guide.get("doorlock_pwd") or (room.doorlock_pwd if room else "")) if can_see_access else "",
        "common_entrance_pwd": (ct.movein_guide.get("common_entrance_pwd") or (bldg.common_entrance_pwd if bldg else "")) if can_see_access else "",
        "wifi_info": (ct.movein_guide.get("wifi_info") or (bldg.wifi_info if bldg else "")) if can_see_access else "",
        "electric_guide": ct.movein_guide.get("electric_guide") or DEFAULT_ELECTRIC_GUIDE,
        "gas_guide": ct.movein_guide.get("gas_guide") or DEFAULT_GAS_GUIDE,
        "extra_note": ct.movein_guide.get("extra_note") or "",
    }
    return {
        "success": True,
        "contract": ct.model_dump(),
        "building": bldg.model_dump() if bldg else None,
        "access_defaults": access_defaults,
    }
