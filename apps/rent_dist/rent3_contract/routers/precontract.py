"""
apps/rent_dist/rent3_contract/routers/precontract.py — 로그인 없는 은행식 체크리스트 가계약·현장 본계약 API.

- 공개(로그인 불필요):
  * GET  /precontract/room-info?branch=...&room_no=...
  * POST /precontract/submit
  * POST /precontract/lookup (휴대폰 번호 + 4자리 재방문 비밀번호)
  * POST /precontract/{pc_id}/onsite-sign (방문 후 시설·옵션 확인 + 전자서명 + 회원 비밀번호 설정)
  * POST /precontract/{pc_id}/cancel
- 임대인 전용(인증 필수):
  * GET  /precontract/lessor-list?branch=...
  * POST /precontract/{pc_id}/lessor-complete (계약금 10% 선착순 확인 + 최종 승인 + 자동 회원가입 + 타 신청 자동 마감)
"""
from __future__ import annotations

import hashlib
from typing import Any, Dict, Optional

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

from core.auth import Unauthorized
from core.errors import DomainError, NotFound
from apps.rent_dist._rent3_core import (
    Building,
    Lessor,
    Room,
    ensure_pool_seeded,
    normalize_branch_id,
    ratelimit,
)
from apps.rent_dist._rent3_core import precontract as pc_mod
from apps.rent_dist._rent3_core import roomregistry as room_registry
from apps.rent_dist._rent3_core.authz import LESSOR_ROLES, is_admin, need_claims, public_room

router = APIRouter(prefix="/precontract", tags=["Rent3 Checklist PreContract"])


def _client_ip(request: Request) -> str:
    return (request.client.host if request.client else "") or "unknown"


class PreContractSubmitReq(BaseModel):
    branch: str = "main"
    room_no: str
    applicant_name: str
    applicant_phone: str
    pin: str
    visit_date: str
    visit_time: str = "협의"
    move_in_date: str = ""
    lease_term_months: int = 12
    applicant_memo: str = ""
    checks: Dict[str, Any] = {}


class PreContractLookupReq(BaseModel):
    phone: str
    pin: str
    pc_id: str = ""


class OnsiteSignReq(BaseModel):
    pc_token: str = ""
    phone: str = ""
    pin: str = ""
    onsite_facility_checked: bool = False
    onsite_id_checked: bool = False
    signature_name: str = ""
    signature_image: str = ""
    facility_memo: str = ""
    new_password: str = ""


class LessorCompleteReq(BaseModel):
    lessor_signature: str = ""
    deposit_confirmed: bool = False


class LessorReplyReq(BaseModel):
    message: str = "알겠습니다. 예약하신 일정에 현장에서 뵙겠습니다."


class LessorOnsiteApproveReq(BaseModel):
    id_checked: bool = False
    terms_checked: bool = False
    lessor_memo: str = ""
    signature_name: str = ""
    signature_image: str = ""


class DepositSentReq(BaseModel):
    pc_token: str = ""
    phone: str = ""
    pin: str = ""


class CancelReq(BaseModel):
    pc_token: str = ""
    reason: str = ""


class CancelAllReq(BaseModel):
    branch: str = ""
    room_no: str = ""
    reason: str = "임대인 일괄 취소(초기화)"


def _require_lessor(request: Request, branch: str = "") -> Lessor:
    c = need_claims(request)
    if c.get("r") not in LESSOR_ROLES and not is_admin(c):
        raise Unauthorized("임대인 계정으로 로그인해야 합니다.")
    b = normalize_branch_id(branch or str(c.get("b") or "main"))
    if not is_admin(c) and normalize_branch_id(str(c.get("b") or "")) != b:
        raise Unauthorized("본인 건물(지점)만 조회·승인할 수 있습니다.")
    lsr = Lessor.for_branch(b)
    if lsr is None:
        raise NotFound("임대인 정보를 찾을 수 없습니다.")
    return lsr


@router.get("/room-info")
def precontract_room_info(branch: str = "main", room_no: str = "") -> Dict[str, Any]:
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    room = Room.first(branch=b_id, room_no=str(room_no).strip())
    if room is None:
        raise NotFound(f"{room_no}호 매물 정보를 찾을 수 없습니다.")
    b = Building.get(room.id_building) if room.id_building else Building.first(branch=b_id)
    nt = room.next_terms or {}
    dep = int(nt.get("deposit") if nt.get("deposit") is not None else (room.deposit or 0))
    rent = int(nt.get("monthly_rent") if nt.get("monthly_rent") is not None else (room.monthly_rent or 0))
    fee = int(nt.get("maintenance_fee") if nt.get("maintenance_fee") is not None else (room.maintenance_fee or 0))
    clean = int(nt.get("cleaning_fee") if nt.get("cleaning_fee") is not None else (room.cleaning_fee or 0))
    pay_t = str(nt.get("pay_timing") or room.pay_timing or "후불")
    c_dep = int(round(dep * 0.1)) if dep > 0 else 0
    active_cnt = sum(
        1 for x in pc_mod.PreContract.find(branch=b_id, room_no=room.room_no)
        if x.status in ("PRE_BOOKED", "ONSITE_READY")
    )
    pub = public_room(room.model_dump())
    return {
        "success": True,
        "room": {
            "branch": b_id,
            "room_no": room.room_no,
            "building_name": b.building_name if b else b_id,
            "address": (b.address if b else "") or "",
            "deposit": dep,
            "contract_deposit": c_dep,
            "monthly_rent": rent,
            "maintenance_fee": fee,
            "cleaning_fee": clean,
            "pay_timing": pay_t,
            "is_occupied": bool(room.is_occupied),
            "pre_moveout_notice": bool(room.pre_moveout_notice),
            "available_for_precontract": (not room.is_occupied) or bool(room.pre_moveout_notice),
            "options": pub.get("options") or [],
            "area_m2": pub.get("area_m2") or "",
            "registry_verified": bool(getattr(room, "registry_info", None)),
            "lessor_registry_preview": room_registry.public_summary(room),
            "active_precontract_count": active_cnt,
        },
    }


@router.post("/submit")
def precontract_submit(req: PreContractSubmitReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    keys = [f"ip:{_client_ip(request)}"]
    ratelimit.check("precontract", keys)
    pc = pc_mod.create_precontract(
        branch=req.branch,
        room_no=req.room_no,
        applicant_name=req.applicant_name,
        applicant_phone=req.applicant_phone,
        pin=req.pin,
        visit_date=req.visit_date,
        visit_time=req.visit_time,
        applicant_memo=req.applicant_memo,
        move_in_date=req.move_in_date,
        lease_term_months=req.lease_term_months,
        checks=req.checks,
    )
    tok = pc_mod.issue_pc_token(pc.id, pc.applicant_phone)
    return {
        "success": True,
        "precontract": pc.public_view(),
        "pc_token": tok,
        "resume_url": f"/rent3_contract/easy.html?id={pc.id}",
        "message": f"{pc.building_name} {pc.room_no}호 가계약(방문 예약)이 접수되었습니다. 예약번호: {pc.code}",
    }


@router.post("/lookup")
def precontract_lookup(req: PreContractLookupReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    dig = pc_mod._digits(req.phone)
    keys = [f"ip:{_client_ip(request)}", f"pc:{hashlib.sha256(dig.encode()).hexdigest()[:16]}"]
    ratelimit.check("pclookup", keys)
    try:
        pc = pc_mod.lookup_precontract(req.phone, req.pin, req.pc_id)
    except Unauthorized:
        ratelimit.fail("pclookup", keys)
        raise
    ratelimit.clear("pclookup", keys)
    tok = pc_mod.issue_pc_token(pc.id, pc.applicant_phone)
    return {
        "success": True,
        "precontract": pc.public_view(),
        "pc_token": tok,
    }


@router.post("/{pc_id}/onsite-sign")
def precontract_onsite_sign(pc_id: str, req: OnsiteSignReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    ok_tok = bool(req.pc_token and pc_mod.verify_pc_token(req.pc_token, pc))
    if not ok_tok:
        pc_mod.lookup_precontract(req.phone, req.pin, pc.id)
    updated = pc_mod.submit_onsite_sign(
        pc=pc,
        onsite_facility_checked=req.onsite_facility_checked,
        onsite_id_checked=req.onsite_id_checked,
        signature_name=req.signature_name,
        signature_image=req.signature_image,
        facility_memo=req.facility_memo,
        new_password=req.new_password,
    )
    return {
        "success": True,
        "precontract": updated.public_view(),
        "message": "현장 확인 및 전자서명이 제출되었습니다. 임대인이 신분증과 제시 조건을 확인·승인하면 계약금 송금 단계로 넘어갑니다.",
    }


@router.get("/lessor-list")
def precontract_lessor_list(request: Request, branch: str = "main", room_no: str = "") -> Dict[str, Any]:
    ensure_pool_seeded()
    from apps.rent_dist._rent3_core import Contract
    lsr = _require_lessor(request, branch)
    rows = pc_mod.PreContract.find(branch=normalize_branch_id(lsr.branch))
    if room_no:
        rows = [x for x in rows if str(x.room_no) == str(room_no).strip()]
    rows.sort(key=lambda x: x.created_at or "", reverse=True)
    out = []
    for x in rows:
        item = x.public_view()
        if x.created_contract_id:
            ct = Contract.get(x.created_contract_id)
            if ct is not None:
                br = ct.balance_registry or {}
                item["contract_progress"] = {
                    "contract_id": ct.id,
                    "room_id": ct.id_room,
                    "status": ct.status,
                    "keys_released": ct.keys_released,
                    "keys_released_at": ct.keys_released_at or "",
                    "balance_amount": max(int(ct.deposit or 0) - int(ct.contract_deposit or 0), 0),
                    "balance_registry_checked": bool(br.get("checked_at")),
                    "balance_registry_changed": bool(br.get("changed")),
                    "balance_sent": bool(ct.balance_sent_at),
                    "balance_sent_at": ct.balance_sent_at or "",
                }
        out.append(item)
    return {
        "success": True,
        "branch": lsr.branch,
        "items": out,
    }


@router.post("/{pc_id}/deposit-sent")
def precontract_deposit_sent(pc_id: str, req: DepositSentReq) -> Dict[str, Any]:
    """임차인이 계약금(10%) 송금 완료를 알린다."""
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    ok_tok = bool(req.pc_token and pc_mod.verify_pc_token(req.pc_token, pc))
    if not ok_tok:
        pc_mod.lookup_precontract(req.phone, req.pin, pc.id)
    updated = pc_mod.mark_deposit_sent(pc)
    return {
        "success": True,
        "precontract": updated.public_view(),
        "message": "계약금 송금 완료 알림을 임대인에게 전달했습니다.",
    }


@router.post("/{pc_id}/lessor-complete")
def precontract_lessor_complete(pc_id: str, req: LessorCompleteReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    lsr = _require_lessor(request, pc.branch)
    res = pc_mod.lessor_complete_precontract(
        pc=pc,
        lessor=lsr,
        lessor_signature=req.lessor_signature or pc.lessor_signature or lsr.name,
        deposit_confirmed=req.deposit_confirmed,
    )
    extra = f" (타 가계약 {res['closed_others']}건 자동 마감)" if res["closed_others"] else ""
    return {
        "success": True,
        **res,
        "message": f"{pc.room_no}호 본계약 체결 및 임차인 자동 회원가입이 완료되었습니다.{extra}",
    }


@router.post("/{pc_id}/lessor-reply")
def precontract_lessor_reply(pc_id: str, req: LessorReplyReq, request: Request) -> Dict[str, Any]:
    """임대인이 가계약 방문 예약 건에 간단한 확인 응답('알겠습니다...' 등)을 남긴다."""
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    _require_lessor(request, pc.branch)
    updated = pc_mod.reply_visit(pc, req.message)
    return {
        "success": True,
        "precontract": updated.public_view(),
        "message": "임차인에게 방문 확인 응답을 전달했습니다.",
    }


@router.post("/{pc_id}/lessor-onsite-approve")
def precontract_lessor_onsite_approve(pc_id: str, req: LessorOnsiteApproveReq, request: Request) -> Dict[str, Any]:
    """임대인이 임차인 신분증 확인 및 제시 조건(도배·시설 등)을 승인해 계약금 송금을 연다."""
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    lsr = _require_lessor(request, pc.branch)
    updated = pc_mod.lessor_approve_onsite(
        pc=pc,
        lessor=lsr,
        id_checked=req.id_checked,
        terms_checked=req.terms_checked,
        lessor_memo=req.lessor_memo,
        signature_name=req.signature_name,
        signature_image=req.signature_image,
    )
    return {
        "success": True,
        "precontract": updated.public_view(),
        "message": "신분증 및 임차인 제시 조건 승인을 완료했습니다. 임차인 화면에 계약금 송금 안내가 열립니다.",
    }


@router.post("/{pc_id}/cancel")
def precontract_cancel(pc_id: str, req: CancelReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    if pc.status == "COMPLETED":
        raise DomainError("이미 본계약이 완료된 건은 취소할 수 없습니다.")
    ok_tok = bool(req.pc_token and pc_mod.verify_pc_token(req.pc_token, pc))
    if not ok_tok:
        _require_lessor(request, pc.branch)
    pc.status = "CANCELLED"
    pc.close_reason = (req.reason or "신청 취소").strip()[:200]
    pc.save(action="precontract_cancelled", app_source="rent3_precontract")
    return {"success": True, "precontract": pc.public_view(), "message": "가계약 신청이 취소되었습니다."}


@router.post("/cancel-all-in-progress")
def precontract_cancel_all_in_progress(req: CancelAllReq, request: Request) -> Dict[str, Any]:
    """임대인/관리자: 본인 건물(또는 특정 호실)의 진행 중·보류 중인 모든 계약(세션·가계약·초안)을 일괄 취소."""
    ensure_pool_seeded()
    lsr = _require_lessor(request, req.branch)
    b_id = normalize_branch_id(req.branch or lsr.branch)
    res = pc_mod.cancel_all_in_progress(
        branch=b_id,
        room_no=req.room_no,
        reason=req.reason or "임대인 일괄 취소(초기화)",
    )
    scope = f"{res['room_no']}호" if res["room_no"] else "건물 전체"
    if res["total_cancelled"] == 0 and res["cleared_drafts"] == 0:
        msg = f"{scope}에 진행 중인 계약이 없습니다. 바로 새 계약을 시작할 수 있습니다."
    else:
        parts = []
        if res["cancelled_sessions"]:
            parts.append(f"진행 계약방 {res['cancelled_sessions']}건")
        if res["cancelled_precontracts"]:
            parts.append(f"가계약 {res['cancelled_precontracts']}건")
        if res["cancelled_draft_contracts"]:
            parts.append(f"임시 계약서 {res['cancelled_draft_contracts']}건")
        if res["cleared_drafts"]:
            parts.append(f"호실 초안잠금 {res['cleared_drafts']}건")
        msg = f"{scope} 진행 중 계약 일괄 취소 완료 ({', '.join(parts)}). 처음부터 다시 시작할 수 있습니다."
    return {"success": True, **res, "message": msg}


@router.get("/{pc_id}/contract.pdf")
def precontract_contract_pdf(pc_id: str, request: Request, pc_token: str = "", inline: int = 0):
    """체결 완료된 가계약 건의 최신 A4 전자계약서(계약금·잔금 영수증 포함) PDF를 내려준다."""
    ensure_pool_seeded()
    pc = pc_mod.PreContract.get(pc_id)
    if pc is None:
        raise NotFound("가계약 내역을 찾을 수 없습니다.")
    ok_tok = bool(pc_token and pc_mod.verify_pc_token(pc_token, pc))
    if not ok_tok:
        _require_lessor(request, pc.branch)
    if pc.status != "COMPLETED" or not pc.created_contract_id:
        raise DomainError("아직 본계약 승인이 완료되지 않았습니다.")
    from apps.rent_dist._rent3_core import contract_pdf
    abs_path, filename = contract_pdf.ensure_contract_pdf(pc.created_contract_id)
    return FileResponse(
        path=abs_path,
        media_type="application/pdf",
        headers={"Content-Disposition": contract_pdf.content_disposition_attachment(filename, inline=bool(inline))},
    )
