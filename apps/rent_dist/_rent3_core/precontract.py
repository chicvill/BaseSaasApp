"""
apps/rent_dist/_rent3_core/precontract.py — 은행 비대면 개설식 체크리스트 가계약·본계약 엔진.

핵심 규칙:
1. 온라인 가계약(PRE_BOOKED)은 로그인 없이 '본인 정보 + 필수 약관 3종 + 등기부·임대조건·가계약서 체크 + 방문일정'으로 접수한다.
2. 가계약 단계에서는 호실을 잠그지 않으며, 2명 이상 중복 신청을 허용한다(노쇼 방지).
3. 며칠 뒤 현장 방문 시 '휴대폰 번호 + 4자리 비밀번호'로 로그인 없이 재접속해 시설·옵션 확인 체크 및 전자서명을 진행한다(ONSITE_READY).
4. 동일 호실 중복 신청 시 '계약금(보증금 10%) 선착순 입금 확인 + 임대인 최종 승인' 1명으로 본계약을 확정(COMPLETED)하고,
   정식 Contract 생성 + 임차인 자동 회원가입 + 타 신청건 자동 마감(CLOSED_BY_OTHER)을 원자적으로 처리한다.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
from datetime import date, timedelta
from typing import Any, ClassVar, Dict, List, Optional
from uuid import uuid4

from pydantic import Field

from core.auth import Unauthorized
from core.errors import Conflict, DomainError, NotFound
from . import consent as cs
from . import franchise as fr
from . import passwords as pwd
from . import quicklogin as ql
from .models import Building, Contract, Lessor, Room, Tenant, date_today, normalize_branch_id, resolve_auto_vat, room_is_vat_target
from .pool import PoolObj, now_iso


def _digits(v: Any) -> str:
    return re.sub(r"\D", "", str(v or ""))


def _pc_secret() -> bytes:
    return (os.getenv("BASS_SECRET") or os.getenv("SECRET_KEY") or "rent3_precontract_dev_secret").encode("utf-8")


def issue_pc_token(pc_id: str, phone: str) -> str:
    """가계약 신청자가 로그인 없이 본인 가계약 건을 이어서 진행하기 위한 HMAC 토큰."""
    msg = f"{pc_id}:{_digits(phone)}".encode("utf-8")
    sig = hmac.new(_pc_secret(), msg, hashlib.sha256).hexdigest()[:32]
    return f"{pc_id}.{sig}"


def verify_pc_token(token: str, pc: "PreContract") -> bool:
    if not token or "." not in token:
        return False
    expected = issue_pc_token(pc.id, pc.applicant_phone)
    return hmac.compare_digest(str(token).strip(), expected)


class PreContract(PoolObj):
    COLLECTION: ClassVar[str] = "precontracts"
    PREFIX: ClassVar[str] = "pc"
    SECRET_FIELDS: ClassVar[tuple] = ("pin_hash", "pending_password_hash")

    code: str = ""
    branch: str = "main"
    id_building: str = ""
    building_name: str = ""
    room_no: str = ""

    applicant_name: str = ""
    applicant_phone: str = ""
    pin_hash: str = ""
    pending_password_hash: str = ""

    deposit: int = 0
    monthly_rent: int = 0
    maintenance_fee: int = 0
    cleaning_fee: int = 0
    contract_deposit: int = 0
    pay_timing: str = "후불"
    lease_term_months: int = 12
    move_in_date: str = ""

    visit_date: str = ""
    visit_time: str = ""
    applicant_memo: str = ""
    lessor_visit_reply: str = ""
    lessor_visit_replied_at: str = ""

    checks: Dict[str, Any] = Field(default_factory=dict)
    status: str = "PRE_BOOKED"  # PRE_BOOKED | ONSITE_READY | COMPLETED | CANCELLED | CLOSED_BY_OTHER
    close_reason: str = ""

    tenant_signature: str = ""
    tenant_signed_at: str = ""
    lessor_onsite_id_checked: bool = False
    lessor_onsite_terms_checked: bool = False
    lessor_onsite_approved_at: str = ""
    lessor_onsite_memo: str = ""
    lessor_signature: str = ""
    lessor_approved_at: str = ""
    deposit_sent_at: str = ""
    deposit_confirmed_at: str = ""
    created_contract_id: str = ""
    created_tenant_id: str = ""
    integrity_hash: str = ""

    def public_view(self, mask_phone: bool = False) -> Dict[str, Any]:
        d = self.model_dump()
        for k in self.SECRET_FIELDS:
            d.pop(k, None)
        if mask_phone and d.get("applicant_phone"):
            dig = _digits(d["applicant_phone"])
            if len(dig) >= 8:
                d["applicant_phone"] = f"{dig[:3]}-****-{dig[-4:]}"
        acct, acct_raw = _lessor_bank_info(self.branch)
        d["lessor_account"] = acct
        d["lessor_account_raw"] = acct_raw
        return d


def _lessor_bank_info(branch: str) -> tuple[str, str]:
    try:
        lsr = Lessor.for_branch(normalize_branch_id(branch))
        raw = str(getattr(lsr, "account_number", "") or "").strip() if lsr else ""
        name = str(getattr(lsr, "name", "") or "").strip() if lsr else ""
        disp = f"{raw} ({name})".strip() if raw and name else (raw or name)
        return disp, raw
    except Exception:
        return "", ""


def create_precontract(
    branch: str,
    room_no: str,
    applicant_name: str,
    applicant_phone: str,
    pin: str,
    visit_date: str,
    visit_time: str,
    applicant_memo: str = "",
    move_in_date: str = "",
    lease_term_months: int = 12,
    checks: Optional[Dict[str, Any]] = None,
) -> PreContract:
    b_id = normalize_branch_id(branch)
    room = Room.first(branch=b_id, room_no=str(room_no).strip())
    if room is None:
        raise NotFound(f"{room_no}호 정보를 찾을 수 없습니다.")
    if room.is_occupied and not room.pre_moveout_notice:
        raise Conflict(f"{room_no}호는 현재 입주 중이며 사전 매물로 공개되지 않았습니다.")
    if room.reservation():
        raise Conflict(f"{room_no}호는 이미 다음 입주자 본계약이 확정되어 마감되었습니다.")

    name = (applicant_name or "").strip()
    phone = (applicant_phone or "").strip()
    dig = _digits(phone)
    if len(name) < 2:
        raise DomainError("본인 이름을 2자 이상 입력해 주세요.")
    if len(dig) < 9:
        raise DomainError("휴대폰 번호를 정확히 입력해 주세요.")
    pin_s = str(pin or "").strip()
    if not (pin_s.isdigit() and len(pin_s) == 4):
        raise DomainError("재방문 확인용 4자리 숫자 비밀번호를 입력해 주세요.")
    if not (visit_date or "").strip():
        raise DomainError("방문 희망 날짜를 선택해 주세요.")

    chk = dict(checks or {})
    required_keys = [
        ("consent_privacy", "개인정보 수집·이용에 동의해 주세요."),
        ("consent_precontract", "가계약(선착순 계약금 우선) 안내에 동의해 주세요."),
        ("consent_direct", "직거래 전자계약 이용 고지에 동의해 주세요."),
        ("registry_checked", "등기부등본 확인 체크를 완료해 주세요."),
        ("terms_checked", "임대조건 확인 체크를 완료해 주세요."),
        ("precontract_checked", "가계약서 확인 체크를 완료해 주세요."),
    ]
    for k, msg in required_keys:
        if not chk.get(k):
            raise DomainError(msg)

    b = Building.get(room.id_building) if room.id_building else Building.first(branch=b_id)
    nt = room.next_terms or {}
    dep = int(nt.get("deposit") if nt.get("deposit") is not None else (room.deposit or 0))
    rent = int(nt.get("monthly_rent") if nt.get("monthly_rent") is not None else (room.monthly_rent or 0))
    fee = int(nt.get("maintenance_fee") if nt.get("maintenance_fee") is not None else (room.maintenance_fee or 0))
    clean = int(nt.get("cleaning_fee") if nt.get("cleaning_fee") is not None else (room.cleaning_fee or 0))
    pay_t = str(nt.get("pay_timing") or room.pay_timing or "후불")
    c_dep = int(round(dep * 0.1)) if dep > 0 else 0

    existing = [
        x for x in PreContract.find(branch=b_id, room_no=room.room_no)
        if _digits(x.applicant_phone) == dig and x.status in ("PRE_BOOKED", "ONSITE_READY")
    ]
    existing.sort(key=lambda x: x.updated_at or x.created_at or "", reverse=True)
    if existing:
        pc = existing[0]
        pc.applicant_name = name
        pc.applicant_phone = phone
        pc.pin_hash = pwd.hash_password(pin_s)
        pc.deposit = dep
        pc.monthly_rent = rent
        pc.maintenance_fee = fee
        pc.cleaning_fee = clean
        pc.contract_deposit = c_dep
        pc.pay_timing = pay_t
        pc.lease_term_months = max(1, int(lease_term_months or 12))
        pc.move_in_date = (move_in_date or "").strip() or visit_date
        pc.visit_date = visit_date.strip()
        pc.visit_time = (visit_time or "").strip() or "협의"
        pc.applicant_memo = (applicant_memo or "").strip()[:300]
        pc.checks = {**chk, "precontract_checked_at": now_iso()}
        pc.status = "PRE_BOOKED"
        pc.lessor_visit_reply = ""
        pc.lessor_visit_replied_at = ""
        pc.tenant_signature = ""
        pc.tenant_signed_at = ""
        pc.lessor_onsite_id_checked = False
        pc.lessor_onsite_terms_checked = False
        pc.lessor_onsite_approved_at = ""
        pc.lessor_onsite_memo = ""
        pc.deposit_sent_at = ""
        pc.save(action="precontract_updated", app_source="rent3_precontract")
        for dup in existing[1:]:
            dup.status = "CANCELLED"
            dup.close_reason = "동일 신청인 재신청으로 최신 건에 통합됨"
            dup.save(action="precontract_deduped", app_source="rent3_precontract")
        try:
            from . import webpush
            webpush.notify_lessor(
                b_id,
                title=f"📝 {room.room_no}호 온라인 가계약 재접수",
                body=f"{name}님 방문 예약 ({pc.visit_date} {pc.visit_time})",
                url=f"/rent3_lessor/?branch={b_id}&precontract={room.room_no}",
                tag=f"precontract-{pc.id}",
            )
        except Exception:
            pass
        return pc

    code = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(6))
    pc = PreContract(
        code=code,
        branch=b_id,
        id_building=b.id if b else room.id_building,
        building_name=b.building_name if b else b_id,
        room_no=room.room_no,
        applicant_name=name,
        applicant_phone=phone,
        pin_hash=pwd.hash_password(pin_s),
        deposit=dep,
        monthly_rent=rent,
        maintenance_fee=fee,
        cleaning_fee=clean,
        contract_deposit=c_dep,
        pay_timing=pay_t,
        lease_term_months=max(1, int(lease_term_months or 12)),
        move_in_date=(move_in_date or "").strip() or visit_date,
        visit_date=visit_date.strip(),
        visit_time=(visit_time or "").strip() or "협의",
        applicant_memo=(applicant_memo or "").strip()[:300],
        checks={
            **chk,
            "precontract_checked_at": now_iso(),
        },
        status="PRE_BOOKED",
    )
    pc.save(action="precontract_created", app_source="rent3_precontract")
    try:
        from . import webpush
        webpush.notify_lessor(
            b_id,
            title=f"📝 {room.room_no}호 온라인 가계약 접수",
            body=f"{name}님 방문 예약 ({pc.visit_date} {pc.visit_time})",
            url=f"/rent3_lessor/?branch={b_id}&precontract={room.room_no}",
            tag=f"precontract-{pc.id}",
        )
    except Exception:
        pass
    return pc


def lookup_precontract(phone: str, pin: str, pc_id: str = "") -> PreContract:
    dig = _digits(phone)
    pin_s = str(pin or "").strip()
    if len(dig) < 9 or not (pin_s.isdigit() and len(pin_s) == 4):
        raise Unauthorized("휴대폰 번호 또는 4자리 번호가 맞지 않습니다.")

    if pc_id:
        pc = PreContract.get(pc_id)
        if pc and _digits(pc.applicant_phone) == dig and pc.pin_hash and pwd.verify(pc.pin_hash, pin_s):
            return pc
        raise Unauthorized("휴대폰 번호 또는 4자리 번호가 맞지 않습니다.")

    rows = [
        x for x in PreContract.all()
        if _digits(x.applicant_phone) == dig and x.pin_hash and pwd.verify(x.pin_hash, pin_s)
    ]
    if not rows:
        raise Unauthorized("일치하는 가계약 내역을 찾을 수 없습니다.", hint="가계약 시 입력한 휴대폰 번호와 4자리 숫자를 확인해 주세요.")
    rows.sort(key=lambda x: x.created_at or "", reverse=True)
    return rows[0]


def submit_onsite_sign(
    pc: PreContract,
    onsite_facility_checked: bool,
    onsite_id_checked: bool,
    signature_name: str,
    facility_memo: str = "",
    new_password: str = "",
    signature_image: str = "",
) -> PreContract:
    from .contract_pdf import validate_signature_image

    if pc.status == "COMPLETED":
        raise Conflict("이미 본계약이 완료된 건입니다.")
    if pc.status in ("CANCELLED", "CLOSED_BY_OTHER"):
        raise Conflict("이미 마감되었거나 취소된 가계약 건입니다.")
    if not pc.lessor_visit_replied_at:
        raise DomainError("임대인의 방문(입장) 확인 응답이 완료된 후 현장 확인·서명을 진행할 수 있습니다.")
    if not onsite_facility_checked:
        raise DomainError("방문 후 시설·옵션 상태 확인에 체크해 주세요.")
    if not onsite_id_checked:
        raise DomainError("현장 상호 신분증 확인에 체크해 주세요.")
    sig = (signature_name or "").strip()
    sig_img = validate_signature_image(signature_image)
    if not sig_img and len(sig) < 2:
        raise DomainError("자필 서명을 그리거나 본인 성명을 입력해 주세요.")

    pw = (new_password or "").strip()
    if pw:
        pwd.validate_new_password(pw)
        pc.pending_password_hash = pwd.hash_password(pw)

    chk = dict(pc.checks or {})
    chk["onsite_facility_checked"] = True
    chk["onsite_id_checked"] = True
    chk["facility_memo"] = (facility_memo or "").strip()[:300]
    chk["onsite_checked_at"] = now_iso()
    if sig and not sig.startswith("data:image/"):
        chk["tenant_signature_name"] = sig
    pc.checks = chk
    pc.tenant_signature = sig_img or sig
    pc.tenant_signed_at = now_iso()
    pc.status = "ONSITE_READY"
    pc.save(action="precontract_onsite_signed", app_source="rent3_precontract")
    try:
        from . import webpush
        webpush.notify_lessor(
            pc.branch,
            title=f"🤝 {pc.room_no}호 현장 서명 완료 · 신분증·조건 승인 요청",
            body=f"{pc.applicant_name}님 현장 확인·서명 완료! 신분증과 제시 조건을 확인·승인해 주세요.",
            url=f"/rent3_lessor/?branch={pc.branch}&precontract={pc.room_no}",
            tag=f"precontract-sign-{pc.id}",
        )
    except Exception:
        pass
    return pc


def reply_visit(pc: PreContract, message: str = "") -> PreContract:
    """임대인이 가계약 방문 예약에 대해 간단한 확인 응답(예: '알겠습니다...')을 남긴다."""
    if pc.status not in ("PRE_BOOKED", "ONSITE_READY"):
        raise DomainError("진행 중인 가계약에만 응답할 수 있습니다.")
    msg = (message or "").strip() or "알겠습니다. 예약하신 일정에 현장에서 뵙겠습니다."
    pc.lessor_visit_reply = msg[:300]
    pc.lessor_visit_replied_at = now_iso()
    pc.save(action="precontract_lessor_reply", app_source="rent3_lessor")
    return pc


def lessor_approve_onsite(
    pc: PreContract,
    lessor: Lessor,
    id_checked: bool,
    terms_checked: bool,
    lessor_memo: str = "",
    signature_name: str = "",
    signature_image: str = "",
) -> PreContract:
    """임대인이 현장에서 임차인 신분증과 제시 조건(도배·시설 상태 등)을 확인·승인한다."""
    if pc.branch != normalize_branch_id(lessor.branch):
        raise Unauthorized("본인 건물(지점)의 가계약 건만 승인할 수 있습니다.")
    if pc.status != "ONSITE_READY":
        raise DomainError("임차인이 현장 확인 및 전자서명을 먼저 제출해야 합니다.")
    if not id_checked:
        raise DomainError("임차인 신분증 확인에 체크해 주세요.")
    if not terms_checked:
        raise DomainError("임차인이 제시한 시설·도배 조건 승인에 체크해 주세요.")
    from .contract_pdf import validate_signature_image

    now = now_iso()
    memo = (lessor_memo or "").strip()[:300]
    lsr_sig_img = validate_signature_image(signature_image)
    pc.lessor_onsite_id_checked = True
    pc.lessor_onsite_terms_checked = True
    pc.lessor_onsite_approved_at = now
    pc.lessor_onsite_memo = memo
    if lsr_sig_img:
        pc.lessor_signature = lsr_sig_img
    elif (signature_name or "").strip():
        pc.lessor_signature = signature_name.strip()
    chk = dict(pc.checks or {})
    chk["lessor_onsite_approved_at"] = now
    chk["lessor_onsite_memo"] = memo
    pc.checks = chk
    pc.save(action="precontract_lessor_onsite_approved", app_source="rent3_lessor")
    return pc


def mark_deposit_sent(pc: PreContract) -> PreContract:
    """임차인이 계약금(10%) 송금 완료를 알리면 기록하고 임대인에게 알림을 보낸다."""
    if pc.status == "COMPLETED":
        return pc
    if pc.status != "ONSITE_READY":
        raise DomainError("현장 확인 및 전자서명 완료 후 계약금 송금을 알릴 수 있습니다.")
    if not pc.lessor_onsite_approved_at:
        raise DomainError("임대인의 신분증 및 시설·조건 확인 승인이 완료된 후 계약금을 송금할 수 있습니다.")
    pc.deposit_sent_at = now_iso()
    pc.save(action="precontract_deposit_sent", app_source="rent3_precontract")
    try:
        from . import webpush
        webpush.notify_lessor(
            pc.branch,
            title=f"💸 {pc.room_no}호 계약금 송금 완료",
            body=f"{pc.applicant_name}님이 계약금 {pc.contract_deposit:,}원을 송금했습니다. 입금 확인 후 승인해 주세요.",
            url=f"/rent3_lessor/?branch={pc.branch}&precontract={pc.room_no}",
            tag=f"precontract-dep-{pc.id}",
        )
    except Exception:
        pass
    return pc


def lessor_complete_precontract(
    pc: PreContract,
    lessor: Lessor,
    lessor_signature: str,
    deposit_confirmed: bool,
) -> Dict[str, Any]:
    if pc.branch != normalize_branch_id(lessor.branch):
        raise Unauthorized("본인 건물(지점)의 가계약 건만 승인할 수 있습니다.")
    if pc.status == "COMPLETED":
        raise Conflict("이미 본계약이 완료된 건입니다.")
    if pc.status in ("CANCELLED", "CLOSED_BY_OTHER"):
        raise Conflict("취소되었거나 타 신청으로 마감된 건입니다.")
    if pc.status != "ONSITE_READY":
        raise DomainError("임차인이 방문 후 시설·옵션 확인 및 전자서명을 먼저 완료해야 합니다.")
    if not pc.lessor_onsite_approved_at:
        raise DomainError("임대인의 신분증 및 시설·조건 확인 승인을 먼저 완료해 주세요.")
    if not deposit_confirmed:
        raise DomainError("계약금(보증금 10%) 실제 입금을 확인한 뒤 체크해 주세요.")

    room = Room.first(branch=pc.branch, room_no=pc.room_no)
    if room is None:
        raise NotFound(f"{pc.room_no}호를 찾을 수 없습니다.")
    if room.is_occupied and room.reservation():
        raise Conflict(f"{pc.room_no}호는 이미 다른 예약 계약이 확정되어 있습니다.")
    if room.is_occupied and not room.pre_moveout_notice:
        raise Conflict(f"{pc.room_no}호는 이미 입주 완료된 호실입니다.")

    is_reserved = bool(room.is_occupied and room.pre_moveout_notice)

    # 1. 임차인 자동 회원가입 / 기존 계정 연결
    dig = _digits(pc.applicant_phone)
    tenant = next(
        (t for t in Tenant.all() if _digits(t.phone) == dig and t.branch == pc.branch),
        None,
    )
    now = now_iso()
    if tenant is None:
        tenant = Tenant(
            branch=pc.branch,
            id_building=pc.id_building,
            room_no=room.room_no,
            current_room_id="" if is_reserved else room.id,
            name=pc.applicant_name,
            phone=pc.applicant_phone,
            password=pc.pending_password_hash or pc.pin_hash,
            pin_hash=pc.pin_hash,
            status="ACTIVE",
            activated_at=now,
            password_changed_at=now,
            identity={
                "verified": True,
                "provider": "onsite_id",
                "name": pc.applicant_name,
                "phone": pc.applicant_phone,
                "verified_at": now,
            },
        )
    else:
        tenant.room_no = room.room_no
        tenant.id_building = pc.id_building or tenant.id_building
        if not is_reserved:
            tenant.current_room_id = room.id
        tenant.status = "ACTIVE"
        if pc.pending_password_hash:
            tenant.password = pc.pending_password_hash
            tenant.password_changed_at = now
        if pc.pin_hash:
            tenant.pin_hash = pc.pin_hash
        if not tenant.activated_at:
            tenant.activated_at = now
        if not (tenant.identity or {}).get("verified"):
            tenant.identity = {
                "verified": True,
                "provider": "onsite_id",
                "name": pc.applicant_name,
                "phone": pc.applicant_phone,
                "verified_at": now,
            }
    tenant.save(action="precontract_auto_signup", app_source="rent3_precontract")
    cs.record_consent(tenant, True, False)

    # 2. 정식 Contract 생성 + SHA-256 무결성 봉인
    move_in: str = (pc.move_in_date or "").strip() or date_today().isoformat()
    try:
        mi_d = date.fromisoformat(move_in[:10])
    except ValueError:
        mi_d = date.today()
        move_in = mi_d.isoformat()
    exp_d = (mi_d + timedelta(days=30 * max(1, int(pc.lease_term_months or 12)))).isoformat()

    ct_payload = json.dumps({
        "branch": pc.branch,
        "room_no": room.room_no,
        "tenant": tenant.name,
        "lessor": lessor.name,
        "deposit": pc.deposit,
        "monthly_rent": pc.monthly_rent,
        "maintenance_fee": pc.maintenance_fee,
        "move_in_date": move_in,
        "expiry_date": exp_d,
        "signed_at": now,
    }, sort_keys=True, ensure_ascii=False)
    seal_hash = hashlib.sha256(ct_payload.encode("utf-8")).hexdigest()

    fac_memo = str((pc.checks or {}).get("facility_memo") or "").strip()
    lsr_onsite_memo = str(pc.lessor_onsite_memo or "").strip()
    term_parts = []
    if fac_memo:
        term_parts.append(f"임차인 제시: {fac_memo}")
    if lsr_onsite_memo:
        term_parts.append(f"임대인 확인: {lsr_onsite_memo}")
    agreed_terms = f"[현장 합의 조건] {' / '.join(term_parts)}" if term_parts else ""

    lsr_sig = (lessor_signature or pc.lessor_signature or lessor.name or "임대인").strip()
    is_vr = room_is_vat_target(room)
    auto_vt, auto_vs = resolve_auto_vat(is_vr, False)
    ct = Contract(
        branch=pc.branch,
        id_building=pc.id_building,
        id_room=room.id,
        room_no=room.room_no,
        id_tenant=tenant.id,
        tenant_name=tenant.name,
        tenant_phone=tenant.phone,
        lessor_name=lessor.name,
        tenant_signature=pc.tenant_signature or tenant.name,
        lessor_signature=lsr_sig,
        deposit=pc.deposit,
        contract_deposit=pc.contract_deposit,
        monthly_rent=pc.monthly_rent,
        maintenance_fee=pc.maintenance_fee,
        cleaning_fee=pc.cleaning_fee,
        pay_timing=pc.pay_timing,
        lease_type="전세" if pc.monthly_rent == 0 else "월세",
        lease_term_months=max(1, int(pc.lease_term_months or 12)),
        vat_target=auto_vt,
        vat_separate=auto_vs,
        contract_date=str(date_today()),
        move_in_date=move_in,
        expiry_date=exp_d,
        status="SCHEDULED" if is_reserved else "ACTIVE",
        keys_released=False,
        fixed_date_no=f"FIX-{str(date_today()).replace('-', '')}-{uuid4().hex[:6].upper()}",
        integrity_hash=seal_hash,
        special_terms=agreed_terms,
        registry_snapshot={
            "lessor_checked_tenant_id": True,
            "tenant_checked_lessor_id": True,
            "precontract_code": pc.code,
            "deposit_confirmed_at": now,
            "lessor_onsite_approved_at": pc.lessor_onsite_approved_at or "",
            "facility_memo": fac_memo,
            "lessor_onsite_memo": lsr_onsite_memo,
        },
        lessor_memo=f"비대면 체크리스트 계약 완료 (예약번호 {pc.code})",
    )
    ct.vat = ct.compute_vat()
    from . import registered_rental as _rr
    _rr.apply_renthome_requirement(ct, room=room)
    ct.save(action="precontract_sealed", app_source="rent3_precontract")
    try:
        from . import contract_pdf
        contract_pdf.save_contract_pdf(ct)
    except Exception:
        pass

    if is_reserved:
        room.reserved_contract_id = ct.id
        room.is_published = False
        room.pre_moveout_notice = False
        room.save(action="room_reserved_by_precontract", app_source="rent3_precontract")
    else:
        room.deposit = pc.deposit
        room.monthly_rent = pc.monthly_rent
        room.maintenance_fee = pc.maintenance_fee
        room.cleaning_fee = pc.cleaning_fee
        room.pay_timing = pc.pay_timing
        room.id_tenant = tenant.id
        room.move_in_date = move_in
        room.is_published = False
        room.active_contract_id = ct.id
        room.next_terms = {}
        room.save(action="room_occupied_by_precontract", app_source="rent3_precontract")

    # 3. 현재 PreContract 완료 + 동일 호실 타 가계약 자동 마감(선착순 계약금 원칙)
    pc.lessor_signature = lsr_sig
    pc.lessor_approved_at = now
    pc.deposit_confirmed_at = now
    pc.created_contract_id = ct.id
    pc.created_tenant_id = tenant.id
    pc.integrity_hash = seal_hash
    pc.status = "COMPLETED"
    pc.save(action="precontract_completed", app_source="rent3_precontract")

    closed_others = 0
    for other in PreContract.find(branch=pc.branch, room_no=pc.room_no):
        if other.id != pc.id and other.status in ("PRE_BOOKED", "ONSITE_READY"):
            other.status = "CLOSED_BY_OTHER"
            other.close_reason = "해당 호실은 선착순 계약금 입금 확인으로 계약이 마감되었습니다."
            other.save(action="precontract_closed_by_other", app_source="rent3_precontract")
            closed_others += 1

    return {
        "precontract": pc.public_view(),
        "contract_id": ct.id,
        "tenant_id": tenant.id,
        "closed_others": closed_others,
        "reserved": is_reserved,
    }


def cancel_all_in_progress(
    branch: str,
    room_no: str = "",
    reason: str = "임대인 일괄 취소(초기화)",
) -> Dict[str, Any]:
    """지정 건물(또는 특정 호실)의 진행 중·보류 중인 모든 계약 세션·가계약·임시 초안을 안전하게 취소한다.

    이미 체결 확정된 본계약(ACTIVE / SCHEDULED / ENDED) 및 COMPLETED 세션은 절대 건드리지 않는다.
    """
    from . import CoSignSession

    b_id = normalize_branch_id(branch)
    target_room = str(room_no or "").strip()
    memo = (reason or "임대인 일괄 취소(초기화)").strip()[:200]

    cancelled_sessions = 0
    for s in CoSignSession.find(branch=b_id):
        if target_room and str(s.room_no or "").strip() != target_room:
            continue
        if s.status in ("COMPLETED", "CANCELLED"):
            continue
        s.status = "CANCELLED"
        if hasattr(s, "call_status"):
            s.call_status = "CANCELLED"
        if hasattr(s, "pause_reason"):
            s.pause_reason = memo
        s.save(action="cosign_bulk_cancelled", app_source="rent3_precontract")
        cancelled_sessions += 1

    cancelled_precontracts = 0
    for pc in PreContract.find(branch=b_id):
        if target_room and str(pc.room_no or "").strip() != target_room:
            continue
        if pc.status not in ("PRE_BOOKED", "ONSITE_READY"):
            continue
        pc.status = "CANCELLED"
        pc.close_reason = memo
        pc.save(action="precontract_bulk_cancelled", app_source="rent3_precontract")
        cancelled_precontracts += 1

    cleared_drafts = 0
    for r in Room.find(branch=b_id):
        if target_room and str(r.room_no or "").strip() != target_room:
            continue
        if getattr(r, "draft_contract_id", ""):
            r.draft_contract_id = ""
            r.save(action="room_draft_cleared", app_source="rent3_precontract")
            cleared_drafts += 1

    cancelled_draft_contracts = 0
    for ct in Contract.find(branch=b_id):
        if target_room and str(ct.room_no or "").strip() != target_room:
            continue
        if ct.status == "DRAFT":
            ct.status = "CANCELLED"
            ct.save(action="draft_contract_cancelled", app_source="rent3_precontract")
            cancelled_draft_contracts += 1

    total = cancelled_sessions + cancelled_precontracts + cancelled_draft_contracts
    return {
        "branch": b_id,
        "room_no": target_room,
        "cancelled_sessions": cancelled_sessions,
        "cancelled_precontracts": cancelled_precontracts,
        "cleared_drafts": cleared_drafts,
        "cancelled_draft_contracts": cancelled_draft_contracts,
        "total_cancelled": total,
    }
