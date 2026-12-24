"""
apps/rent_dist/rent3_contract/routers/registry.py — Step 1 등기부 확인 · AI 읽기 · 체결 직전 재열람 · 입주(잔금) 전 재확인.
"""
import re
from datetime import date, timedelta
from typing import Any, Dict, Optional
from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from core.auth import Forbidden, Unauthorized
from core.errors import DomainError
from apps.rent_dist._rent3_core import (
    Building,
    CoSignSession,
    Contract,
    Lessor,
    Room,
    Tenant,
    balancecheck as bc,
    connect,
    consent,
    contract_pdf,
    ensure_pool_seeded,
    normalize_branch_id,
    passwords,
    registry_ai,
    roomregistry as rr,
)
from apps.rent_dist._rent3_core.authz import LESSOR_ROLES, claims_from, is_admin, need_claims, tenant_token
from apps.rent_dist._rent3_core.domains.cosign_registry import (
    issue_renewal_guest_token,
    verify_renewal_guest_token,
)
from apps.rent_dist._rent3_core.pool import now_iso
from ._deps import APP_SRC, REGISTRY_AI_MAX_CALLS, _session_view, build_renewal_diff

router = APIRouter()
guest_router = APIRouter()


class Step1ConfirmReq(BaseModel):
    role: str = "tenant"  # lessor / tenant
    registry_updates: Optional[Dict[str, Any]] = None
    checked_counterparty_id: Optional[bool] = None


class TenantRegistryReq(BaseModel):
    registry: Dict[str, Any] = Field(default_factory=dict)
    attachment_data_url: str = ""
    attachment_name: str = ""


class RegistryAiReq(BaseModel):
    attachment_data_url: str
    consent: bool = False


class RegistryPrefReq(BaseModel):
    role: str = "tenant"
    want_check: bool = True
    skip_acknowledged: bool = False


class RecheckReq(BaseModel):
    changed: bool = False


class RenewalRegistryCheckReq(BaseModel):
    role: str = "tenant"
    ok: bool = False
    auction_risk: bool = False
    note: str = ""


class GuestRenewalPhoneReq(BaseModel):
    rtok: str
    phone: str


class GuestRenewalRegistryReq(BaseModel):
    rtok: str
    phone: str
    ok: bool = False
    auction_risk: bool = False
    note: str = ""


class GuestRenewalSignReq(BaseModel):
    rtok: str
    phone: str = ""
    signature_name: str = ""
    signature_image: str = ""
    option_checked: bool = False
    option_opinion: str = ""
    tenant_refund_account: Optional[str] = None


class GuestRenewalAiReq(BaseModel):
    rtok: str
    phone: str = ""
    attachment_data_url: str
    consent: bool = False


class LessorRenewalApproveReq(BaseModel):
    registry_checked: bool = False
    opinion_checked: bool = False
    lessor_memo: str = ""
    signature_name: str = ""
    signature_image: str = ""
    lessor_account: Optional[str] = None
    tenant_refund_account: Optional[str] = None


class LessorRenewalReturnReq(BaseModel):
    reason: str


class GuestRenewalSignupReq(BaseModel):
    rtok: str
    phone: str
    password: str
    agree_privacy: bool = True


def _digits(v: Any) -> str:
    return re.sub(r"\D", "", str(v or ""))


def _request_tenant_matches(request: Optional[Request], s: CoSignSession) -> bool:
    if request is None:
        return False
    c = claims_from(request)
    if not c or c.get("r") != "tenant":
        return False
    tid = str(c.get("u", "")).removeprefix("tenant:")
    if tid and s.id_tenant and tid == s.id_tenant:
        return True
    t = Tenant.get(tid) if tid else None
    reg_dig = _digits((s.terms or {}).get("tenant_phone"))
    return bool(t and reg_dig and _digits(t.phone) == reg_dig)


def _load_guest_renewal(
    session_id: str,
    rtok: str,
    phone: str = "",
    require_phone: bool = False,
    request: Optional[Request] = None,
) -> CoSignSession:
    ensure_pool_seeded()
    s = CoSignSession.by_code_or_id(session_id)
    if s.mode != "RENEWAL" or not verify_renewal_guest_token(rtok, s):
        raise Unauthorized("유효하지 않은 연장 계약 링크입니다.")
    if require_phone:
        if _request_tenant_matches(request, s):
            return s
        in_dig = _digits(phone)
        reg_dig = _digits((s.terms or {}).get("tenant_phone"))
        ok = bool(reg_dig and (in_dig == reg_dig or (len(in_dig) == 4 and reg_dig.endswith(in_dig))))
        if not ok:
            raise Unauthorized("계약에 등록된 임차인 휴대폰 번호와 일치하지 않습니다.")
    return s


def _mask_name(n: str) -> str:
    s = (n or "").strip()
    if len(s) <= 1:
        return s or "임차인"
    if len(s) == 2:
        return s[0] + "*"
    return s[0] + "*" * (len(s) - 2) + s[-1]


def _resolve_renewal_tenant(s: CoSignSession, prev_ct: Optional[Contract] = None) -> Optional[Tenant]:
    """연장 세션의 임차인 계정을 일관된 규칙으로 조회한다(id_tenant -> 이전 계약 id_tenant -> 지점+전화번호)."""
    t_obj = Tenant.get(s.id_tenant) if s.id_tenant else None
    if t_obj is None and prev_ct is not None and prev_ct.id_tenant:
        t_obj = Tenant.get(prev_ct.id_tenant)
    if t_obj is None:
        dig = _digits((s.terms or {}).get("tenant_phone") or (prev_ct.tenant_phone if prev_ct else ""))
        if dig:
            t_obj = next((x for x in Tenant.all() if x.branch == s.branch and _digits(x.phone) == dig), None)
    return t_obj


def _find_superseded_renewal(s: CoSignSession) -> tuple[str, str]:
    """취소된 연장 계약 링크로 재접속했을 때 같은 호실·같은 임차인의 새로 열린 연장 세션이 있으면 이동 링크를 반환한다."""
    if s.status != "CANCELLED" or s.mode != "RENEWAL":
        return "", ""
    s_tid = str(s.id_tenant or "").strip()
    s_phone = re.sub(r"\D+", "", str((s.terms or {}).get("tenant_phone") or ""))
    candidates = []
    for cand in CoSignSession.find(branch=s.branch, room_no=s.room_no):
        if cand.id == s.id or cand.mode != "RENEWAL" or cand.status not in ("IN_PROGRESS", "PAUSED"):
            continue
        c_tid = str(cand.id_tenant or "").strip()
        c_phone = re.sub(r"\D+", "", str((cand.terms or {}).get("tenant_phone") or ""))
        same_tenant = (bool(s_tid and c_tid) and s_tid == c_tid) or (bool(s_phone and c_phone) and s_phone == c_phone)
        if not same_tenant:
            continue
        candidates.append(cand)
    if not candidates:
        return "", ""
    candidates.sort(key=lambda x: (x.created_at or "", x.updated_at or ""), reverse=True)
    newer = candidates[0]
    new_phone = str((newer.terms or {}).get("tenant_phone") or "")
    if not new_phone and newer.id_tenant:
        t_obj = Tenant.get(newer.id_tenant)
        if t_obj:
            new_phone = t_obj.phone or ""
    new_rtok = issue_renewal_guest_token(newer.id, new_phone)
    return newer.id, f"/rent3_contract/renewal.html?t={newer.id}.{new_rtok}"


def _guest_renewal_view(s: CoSignSession, rtok: str, verified: bool = False) -> Dict[str, Any]:
    t_info = dict(s.terms or {})
    prev_ct = Contract.get(s.prev_contract_id) if s.prev_contract_id else None
    t_obj = _resolve_renewal_tenant(s, prev_ct)
    room = Room.get(s.id_room) if s.id_room else None
    tenant_activated = bool(t_obj and connect.activated(t_obj))
    raw_name = str(t_info.get("tenant_name") or (prev_ct.tenant_name if prev_ct else "") or "")
    raw_phone = str(t_info.get("tenant_phone") or (prev_ct.tenant_phone if prev_ct else "") or "")
    dig = _digits(raw_phone)
    masked_phone = f"{dig[:3]}-****-{dig[-4:]}" if len(dig) >= 8 else raw_phone
    mi = str(t_info.get("move_in_date") or (prev_ct.expiry_date if prev_ct else "") or "")
    months = max(1, int(t_info.get("lease_term_months") or 12))
    from apps.rent_dist._rent3_core import balancecheck as _bc
    from apps.rent_dist._rent3_core.models import add_months_str
    exp_est = add_months_str(mi[:10], months) if mi else ""

    lsnap = dict(s.lessor_registry_snapshot or {})
    if not lsnap and room and room.registry_checked and room.registry_info:
        lsnap = dict(rr.public_summary(room) or {})
    has_lessor_doc = bool(room and rr.doc_path(room) is not None)
    lessor_reg_view = {
        "attested_at": s.lessor_registry_attested_at or "",
        "owner_name": _bc.resolve_owner_name(lsnap.get("owner_name"), s.lessor_name),
        "mortgage_amount": int(lsnap.get("mortgage_amount") or 0),
        "mortgage_count": int(lsnap.get("mortgage_count") or 0),
        "seizure_or_trust": str(lsnap.get("seizure_or_trust") or "없음"),
        "verified_at": str(lsnap.get("verified_at") or ""),
        "has_file": has_lessor_doc,
        "doc_url": f"/api/rent3_contract/guest-renewal/{s.id}/lessor-registry-doc?rtok={rtok}" if (verified and has_lessor_doc) else "",
    }

    opts: list = []
    src_opts = s.option_checks or (getattr(room, "option_list", None) if room else None) or (prev_ct.option_snapshot if prev_ct else None) or []
    for o in src_opts:
        if isinstance(o, dict) and o.get("item"):
            qty = int(o.get("quantity") or 1)
            opts.append(f"{o.get('item')}" + (f"×{qty}" if qty > 1 else ""))
        elif isinstance(o, str) and o.strip():
            opts.append(o.strip())

    rd = dict(s.renewal_registry_read or {})
    rd_view = None
    if rd:
        rd_view = {
            "status": str(rd.get("status") or ""),
            "read_at": str(rd.get("read_at") or ""),
            "viewed_at": str(rd.get("viewed_at") or ""),
            "recent": bool(rd.get("recent")),
            "owner_name": str(rd.get("owner_name") or ""),
            "mortgage_total": int(rd.get("mortgage_total") or 0),
            "mortgage_count": int(rd.get("mortgage_count") or 0),
            "seizure_or_trust": str(rd.get("seizure_or_trust") or "없음"),
            "issue_number": str(rd.get("issue_number") or ""),
            "differences": list(rd.get("differences") or []),
            "auction_risk_detected": bool(rd.get("auction_risk_detected")),
            "plain_summary": str(rd.get("plain_summary") or ""),
            "risks": list(rd.get("risks") or []),
            "has_file": bool(rd.get("file")),
        }

    renewal_diff = build_renewal_diff(prev_ct, {
        **t_info,
        "move_in_date": mi,
        "expiry_date": exp_est,
        "lease_term_months": months,
        "special_terms": str(t_info.get("special_terms") or "") if verified else "",
        **({"lessor_account": s.lessor_account or "", "tenant_refund_account": s.tenant_refund_account or ""} if verified else {}),
    })

    sup_id, sup_url = _find_superseded_renewal(s)
    return {
        "id": s.id,
        "session_code": s.session_code,
        "status": s.status,
        "building_name": s.building_name,
        "building_address": s.building_address,
        "room_no": s.room_no,
        "lessor_name": s.lessor_name,
        "lessor_account": (s.lessor_account or "") if verified else "",
        "tenant_refund_account": (s.tenant_refund_account or "") if verified else "",
        "tenant_name": raw_name if verified else _mask_name(raw_name),
        "tenant_phone": raw_phone if verified else masked_phone,
        "tenant_activated": tenant_activated,
        "verified": verified,
        "terms": {
            "deposit": int(t_info.get("deposit") or 0),
            "monthly_rent": int(t_info.get("monthly_rent") or 0),
            "maintenance_fee": int(t_info.get("maintenance_fee") or 0),
            "cleaning_fee": int(t_info.get("cleaning_fee") or 0),
            "move_in_date": mi,
            "expiry_est": renewal_diff.get("new_end") or exp_est,
            "lease_term_months": months,
            "pay_timing": str(t_info.get("pay_timing") or "후불"),
            "special_terms": str(t_info.get("special_terms") or "") if verified else "",
        },
        "prev_contract": {
            "deposit": int(prev_ct.deposit) if prev_ct else 0,
            "monthly_rent": int(prev_ct.monthly_rent) if prev_ct else 0,
            "maintenance_fee": int(prev_ct.maintenance_fee) if prev_ct else 0,
            "cleaning_fee": int(prev_ct.cleaning_fee) if prev_ct else 0,
            "move_in_date": (prev_ct.move_in_date or "") if prev_ct else "",
            "expiry_date": (prev_ct.expiry_date or "") if prev_ct else "",
            "pay_timing": (prev_ct.pay_timing or "후불") if prev_ct else "후불",
            "special_terms": (prev_ct.special_terms or "") if (prev_ct and verified) else "",
        },
        "renewal_diff": renewal_diff,
        "lessor_registry_attested_at": s.lessor_registry_attested_at or "",
        "lessor_registry": lessor_reg_view if verified else None,
        "options": opts if verified else [],
        "renewal_registry_read": rd_view if verified else None,
        "renewal_registry_checked_at": s.renewal_registry_checked_at or "",
        "renewal_auction_risk": bool((s.tenant_registry or {}).get("renewal_auction_risk")),
        "tenant_option_checked_at": s.tenant_option_checked_at or "",
        "tenant_option_opinion": s.tenant_option_opinion or "",
        "tenant_signed_at": s.tenant_signed_at or "",
        "awaiting_lessor_approval": bool(s.status == "IN_PROGRESS" and s.tenant_signature and not s.lessor_opinion_approved_at),
        "lessor_opinion_approved_at": s.lessor_opinion_approved_at or "",
        "lessor_opinion_memo": s.lessor_opinion_memo or "",
        "lessor_return_reason": s.lessor_return_reason or "",
        "cancel_reason": s.cancel_reason or "",
        "superseded_session_id": sup_id,
        "superseded_url": sup_url,
        "created_contract_id": s.created_contract_id or "",
        "pdf_url": (
            f"/api/rent3_contract/guest-renewal/{s.id}/contract.pdf?rtok={rtok}"
            if s.status == "COMPLETED" and s.created_contract_id
            else ""
        ),
    }


@guest_router.get("/guest-renewal/{session_id}")
def guest_renewal_info(session_id: str, request: Request, rtok: str = "") -> Dict[str, Any]:
    s = _load_guest_renewal(session_id, rtok, require_phone=False)
    auto_v = _request_tenant_matches(request, s)
    if auto_v and s.status == "IN_PROGRESS":
        s.ensure_renewal_ready()
    return {"success": True, "auto_verified": auto_v, "renewal": _guest_renewal_view(s, rtok, verified=auto_v)}


@guest_router.post("/guest-renewal/{session_id}/verify-phone")
def guest_renewal_verify_phone(session_id: str, req: GuestRenewalPhoneReq, request: Request) -> Dict[str, Any]:
    s = _load_guest_renewal(session_id, req.rtok, phone=req.phone, require_phone=True, request=request)
    if s.status == "IN_PROGRESS":
        s.ensure_renewal_ready()
    return {"success": True, "renewal": _guest_renewal_view(s, req.rtok, verified=True)}


@guest_router.get("/guest-renewal/{session_id}/lessor-registry-doc")
def guest_renewal_lessor_registry_doc(session_id: str, rtok: str = ""):
    s = _load_guest_renewal(session_id, rtok, require_phone=False)
    room = Room.get(s.id_room) if s.id_room else None
    doc = rr.doc_path(room) if room else None
    if not doc:
        raise DomainError("호실에 등록된 등기부등본 원본 파일이 없습니다.")
    path, mime, fname = doc
    return FileResponse(path, media_type=mime, filename=fname, headers={"X-Frame-Options": "SAMEORIGIN"})


@guest_router.post("/guest-renewal/{session_id}/registry-ai")
def guest_renewal_registry_ai(session_id: str, req: GuestRenewalAiReq, request: Request) -> Dict[str, Any]:
    s = _load_guest_renewal(session_id, req.rtok, phone=req.phone, require_phone=True, request=request)
    res = s.read_renewal_registry_ai(req.attachment_data_url, consent=req.consent, app_source=APP_SRC)
    if res["status"] == "unavailable":
        return {
            "success": False,
            "available": False,
            "level": "warning",
            "message": res["message"] + " 인터넷등기소에서 직접 확인한 뒤 '이상 없음' 체크로 진행해 주세요.",
            "read": res["read"],
            "renewal": _guest_renewal_view(s, req.rtok, verified=True),
        }
    rd = res["read"]
    if rd.get("differences") or rd.get("seizure_or_trust") == "있음":
        detail = " / ".join(rd.get("differences") or ["압류·가압류·신탁 등 위험 등기가 발견되었습니다"])
        msg = f"⚠️ 경매 순위 변동 위험 발견: {detail} — 연장을 중단하고 만기 전출 계획을 세우세요."
        lvl = "warning"
    elif not rd.get("recent"):
        msg = f"⚠️ 열람 일시({rd.get('viewed_at') or '미확인'})가 오래되었거나 당일 기준과 다릅니다. 법원 인터넷등기소에서 당일 등기부등본을 새로 열람해 올려 주세요."
        lvl = "warning"
    else:
        msg = "✅ AI 검토 결과 당일 등기부등본 이상 없음(소유자 일치 · 변동 없음)을 확인했습니다. 아래 '이상 없음' 체크 후 완료를 눌러 주세요."
        lvl = "success"
    return {
        "success": True,
        "available": True,
        "level": lvl,
        "message": msg,
        "read": rd,
        "renewal": _guest_renewal_view(s, req.rtok, verified=True),
    }


def _require_renewal_member_activated(s: CoSignSession) -> None:
    """연장 계약자는 연말정산·계약서 보관을 위해 입주 회원가입(비밀번호 설정)을 먼저 마쳐야 한다."""
    prev_ct = Contract.get(s.prev_contract_id) if s.prev_contract_id else None
    t_obj = _resolve_renewal_tenant(s, prev_ct)
    if t_obj is not None and not connect.activated(t_obj):
        raise DomainError(
            "연장 계약은 먼저 입주 회원가입(비밀번호 설정)을 완료해야 진행할 수 있습니다.",
            hint="연말정산 납부확인서 및 계약서 보관을 위해 영문+숫자 8자 이상 비밀번호로 회원가입 후 이어서 진행해 주세요.",
        )


@guest_router.post("/guest-renewal/{session_id}/registry-check")
def guest_renewal_registry_check(session_id: str, req: GuestRenewalRegistryReq, request: Request) -> Dict[str, Any]:
    s = _load_guest_renewal(session_id, req.rtok, phone=req.phone, require_phone=True, request=request)
    _require_renewal_member_activated(s)
    s.confirm_renewal_registry(
        role="tenant",
        ok=req.ok,
        auction_risk=req.auction_risk,
        note=req.note,
        app_source=APP_SRC,
    )
    msg = (
        "⛔ 경매 순위 변동 위험으로 연장 계약을 중단하고 만기 전출 계획으로 전환했습니다."
        if s.status == "CANCELLED"
        else "✅ 당일 등기부등본 AI 검토 및 이상 없음 확인이 완료되었습니다. 아래 옵션·의견 확인 후 전자서명을 제출해 주세요."
    )
    return {
        "success": True,
        "cancelled": s.status == "CANCELLED",
        "message": msg,
        "renewal": _guest_renewal_view(s, req.rtok, verified=True),
    }


@guest_router.post("/guest-renewal/{session_id}/sign")
def guest_renewal_sign(session_id: str, req: GuestRenewalSignReq, request: Request) -> Dict[str, Any]:
    s = _load_guest_renewal(session_id, req.rtok, phone=req.phone, require_phone=True, request=request)
    _require_renewal_member_activated(s)
    s.submit_renewal_tenant_sign(
        signature_name=req.signature_name,
        signature_image=req.signature_image,
        option_checked=req.option_checked,
        option_opinion=req.option_opinion,
        tenant_refund_account=req.tenant_refund_account,
        app_source=APP_SRC,
    )
    return {
        "success": True,
        "message": "✍️ 서명 및 옵션·의견 제출이 완료되었습니다! 임대인이 확인·승인하면 연장 계약이 최종 체결됩니다.",
        "renewal": _guest_renewal_view(s, req.rtok, verified=True),
    }


@guest_router.post("/guest-renewal/{session_id}/signup")
@guest_router.post("/guest-renewal/{session_id}/optional-signup")
def guest_renewal_signup(session_id: str, req: GuestRenewalSignupReq, request: Request) -> Dict[str, Any]:
    """연장 계약 입주자 회원가입(비밀번호 설정) — 계약 진행 전·후 언제든 가입 및 즉시 로그인 토큰을 발급한다."""
    s = _load_guest_renewal(session_id, req.rtok, phone=req.phone, require_phone=True, request=request)
    if s.status == "CANCELLED":
        raise DomainError("중단된 연장 계약에서는 회원가입을 진행할 수 없습니다.")
    if not req.agree_privacy:
        raise DomainError("개인정보 수집·이용에 동의해 주세요.")
    pw = (req.password or "").strip()
    passwords.validate_new_password(pw)

    prev_ct = Contract.get(s.prev_contract_id) if s.prev_contract_id else None
    t = _resolve_renewal_tenant(s, prev_ct)
    if t is None:
        raise DomainError("임차인 정보를 찾을 수 없습니다.")
    if connect.activated(t):
        if passwords.verify(t.password, pw):
            if s.status == "IN_PROGRESS":
                s.ensure_renewal_ready()
            tok = tenant_token(t)
            return {
                "success": True,
                "already_member": True,
                "token": tok,
                "user": {
                    "id": t.id,
                    "username": t.id,
                    "name": t.name,
                    "phone": t.phone,
                    "role": "tenant",
                    "branch": t.branch,
                    "room_no": t.room_no,
                    "tenant_id": t.id,
                },
                "message": "이미 가입된 회원으로 확인되어 바로 로그인했습니다. 연장 계약을 이어서 진행합니다.",
                "renewal": _guest_renewal_view(s, req.rtok, verified=True),
            }
        raise DomainError(
            "이미 회원가입이 완료된 계정입니다.",
            hint="기존에 설정하신 비밀번호로 로그인하여 연장 계약을 이어서 진행해 주세요.",
        )

    now = now_iso()
    t.password = passwords.hash_password(pw)
    t.activated_at = now
    t.password_changed_at = now
    t.status = "ACTIVE"
    t.save(action="renewal_member_signup", app_source=APP_SRC)
    consent.record_consent(t, True, False)
    if s.status == "IN_PROGRESS":
        s.ensure_renewal_ready()
    tok = tenant_token(t)
    return {
        "success": True,
        "token": tok,
        "user": {
            "id": t.id,
            "username": t.id,
            "name": t.name,
            "phone": t.phone,
            "role": "tenant",
            "branch": t.branch,
            "room_no": t.room_no,
            "tenant_id": t.id,
        },
        "message": "🎉 입주 회원가입이 완료되었습니다! 이제 로그인 상태로 연장 계약을 바로 이어서 진행합니다.",
        "renewal": _guest_renewal_view(s, req.rtok, verified=True),
    }


@guest_router.get("/guest-renewal/{session_id}/contract.pdf")
def guest_renewal_contract_pdf(session_id: str, rtok: str = "", inline: int = 0):
    s = _load_guest_renewal(session_id, rtok, require_phone=False)
    if s.status != "COMPLETED" or not s.created_contract_id:
        raise DomainError("아직 연장 계약 체결이 완료되지 않았습니다.")
    abs_path, filename = contract_pdf.ensure_contract_pdf(s.created_contract_id)
    return FileResponse(
        path=abs_path,
        media_type="application/pdf",
        headers={"Content-Disposition": contract_pdf.content_disposition_attachment(filename, inline=bool(inline))},
    )


class BalanceReadReq(BaseModel):
    role: str = "tenant"
    attachment_data_url: str
    consent: bool = False


class BalanceCheckReq(BaseModel):
    role: str = "tenant"
    changed: bool = False
    checked: bool = False          # '변동 없음'일 때: 원본과 대조해 확인했음(체크 없으면 진행 불가)
    issue_number: str = ""
    mortgage_cleared: bool = False


def _balance_contract_of(session_id: str, role: str):
    """입주(잔금) 전 등기부 재확인 대상 계약: 체결이 끝났고 아직 출입 정보를 교부하지 않은 계약. 임차인만."""
    if role != "tenant":
        raise DomainError("입주 전 등기부 재확인은 임차인이 합니다.", hint="임차인 계정으로 진행해 주세요.")
    s = CoSignSession.by_code_or_id(session_id)
    ct = Contract.get(s.created_contract_id) if (s.status == "COMPLETED" and s.created_contract_id) else None
    if ct is None or ct.keys_released is not False:
        raise DomainError("입주 전 등기부 재확인 대상 계약이 아닙니다.", hint="계약이 체결된 뒤, 출입 정보를 받기 전까지만 사용합니다.")
    return s, ct


@router.post("/sessions/{session_id}/step1")
def confirm_step1(session_id: str, req: Step1ConfirmReq, request: Request):
    s = CoSignSession.by_code_or_id(session_id)
    s.confirm_step1(
        role=req.role,
        registry_updates=req.registry_updates,
        checked_counterparty_id=req.checked_counterparty_id,
        app_source=APP_SRC,
    )
    msg = (
        "상호 신분증 본인 확인 및 등기부등본 권리 확인이 모두 완료되어 Step 2로 이동합니다!"
        if s.is_step1_fully_verified()
        else "등기부등본 권리 확인 상태가 실시간 반영되었습니다. (양측 신분증 확인 체크 및 등기 확인 완료 시 다음 단계로 진행)"
    )
    return {"success": True, "message": msg, "session": _session_view(s, request, req.role)}


@router.post("/sessions/{session_id}/tenant-registry")
def submit_tenant_registry(session_id: str, req: TenantRegistryReq, request: Request):
    """임차인이 인터넷등기소에서 직접 열람한 결과(+선택 첨부)를 기록한다."""
    s = CoSignSession.by_code_or_id(session_id)
    s.submit_tenant_registry(
        req.registry,
        attachment_data_url=req.attachment_data_url,
        attachment_name=req.attachment_name,
        app_source=APP_SRC,
    )
    return {
        "success": True,
        "message": "직접 열람한 등기부 확인 내용이 기록되었습니다.",
        "session": _session_view(s, request, "tenant"),
    }


@router.post("/sessions/{session_id}/registry-preference")
def set_registry_preference(session_id: str, req: RegistryPrefReq, request: Request):
    """임차인이 등기부등본 캡처·AI 검토 진행 여부를 직접 선택한다(원할 때만 진행)."""
    s = CoSignSession.by_code_or_id(session_id)
    s.set_registry_preference(
        role=req.role,
        want_check=req.want_check,
        skip_acknowledged=req.skip_acknowledged,
        app_source=APP_SRC,
    )
    msg = (
        "등기부등본 캡처·AI 검토를 진행하도록 설정했습니다."
        if req.want_check
        else "임차인의 선택으로 등기부등본 확인을 생략했습니다. 원하시면 서명 전 언제든 다시 켤 수 있습니다."
    )
    return {"success": True, "message": msg, "session": _session_view(s, request, req.role)}


@router.post("/sessions/{session_id}/registry-ai")
def read_registry_with_ai(session_id: str, req: RegistryAiReq, request: Request):
    """임차인이 올린 등기사항증명서를 Gemini 로 읽어 항목을 추출하고, 위험 신호는 코드로 계산한다.

    - 전송 동의가 있어야 한다. 올린 파일은 분석에 쓰고 서버에 저장하지 않는다.
    - 결과는 참고용이다. AI 는 서류의 진위를 가리지 못한다.
    """
    s = CoSignSession.by_code_or_id(session_id)
    s._ensure_ready_for_steps()
    if not req.consent:
        raise DomainError(
            "등기부 내용이 Google Gemini 로 전송되는 것에 동의해야 합니다.",
            hint="동의하지 않으면 AI 읽기 없이 직접 입력해 주세요.",
        )
    if s.registry_ai_calls >= REGISTRY_AI_MAX_CALLS:
        raise DomainError(
            f"이 계약의 AI 읽기 횟수({REGISTRY_AI_MAX_CALLS}회)를 모두 썼습니다.",
            hint="직접 입력해 주세요.",
        )
    lsr = Lessor.for_branch(s.branch)
    if lsr and CoSignSession.ai_calls_this_month(s.branch) >= lsr.ai_monthly_limit:
        raise DomainError(
            f"이 건물의 이번 달 AI 읽기 한도({lsr.ai_monthly_limit}회)를 모두 썼습니다.",
            hint="직접 입력해 주세요. 한도는 본사 관리자에게 문의할 수 있습니다.",
        )
    binary, mime = registry_ai.decode_data_url(req.attachment_data_url)
    bldg = Building.get(s.id_building)
    t = s.terms or {}
    result = registry_ai.analyze(
        binary,
        mime,
        lessor_names=[n for n in (s.lessor_name, (s.registry_data or {}).get("owner_name")) if n],
        deposit=int(t.get("deposit") or 0),
        property_value=int(getattr(bldg, "property_value", 0) or 0) if bldg else 0,
    )
    if result["status"] == "ok":
        s.registry_ai_calls += 1
        s.registry_ai_times = [*s.registry_ai_times, now_iso()]
        s.registry_ai_result = result
        s.save(action="registry_ai_read", app_source=APP_SRC)
    return {
        "success": result["status"] == "ok",
        "level": "success" if result["status"] == "ok" else "warning",
        "message": (
            "AI가 등기부를 읽었습니다. 참고용이니 원본과 꼭 대조하세요."
            if result["status"] == "ok"
            else result["message"]
        ),
        "available": result["status"] != "unavailable",
        "result": result,
        "calls_left": max(REGISTRY_AI_MAX_CALLS - s.registry_ai_calls, 0),
        "session": _session_view(s, request, "tenant"),
    }


@router.post("/sessions/{session_id}/recheck")
def recheck_registry(session_id: str, req: RecheckReq, request: Request):
    """체결 직전 임차인의 등기부 재열람 결과. 변동이 있으면 계약을 중단한다."""
    s = CoSignSession.by_code_or_id(session_id)
    s.recheck_registry(changed=req.changed, app_source=APP_SRC)
    return {
        "success": True,
        "message": (
            "등기부에 변동이 확인되어 계약이 중단되었습니다."
            if req.changed
            else "체결 직전 재열람 확인이 기록되었습니다."
        ),
        "session": _session_view(s, request, "tenant"),
    }


@router.post("/sessions/{session_id}/balance-registry/read")
def balance_registry_read(session_id: str, req: BalanceReadReq):
    """입주(잔금) 전에 임차인이 인터넷등기소에서 다시 열람한 등기부를 올리면 AI 가 읽고 계약 때 값과 코드로 비교한다."""
    _s, ct = _balance_contract_of(session_id, req.role)
    res = bc.read(ct, req.attachment_data_url, req.consent, app_source=APP_SRC)
    if res["status"] == "unavailable":
        return {
            "success": False,
            "available": False,
            "message": res["message"] + " 인터넷등기소에서 직접 확인한 뒤 '확인했음'에 체크해 기록하세요.",
            "read": res["read"],
        }
    rd = res["read"]
    msg = (
        "계약 때(임대인 확인본)와 달라진 점이 있습니다. 잔금을 보내지 말고 확인하세요. (원본 파일은 증빙으로 서버에 보관됨)"
        if (rd.get("differences") or rd.get("lessor_differences"))
        else "열람 일시가 오래되었거나 읽지 못했습니다. 잔금 직전에 새로 열람해 다시 올려 주세요."
        if not rd["recent"]
        else "AI 분석 결과 임대인 확인본·계약 시점과 변동이 없으며 원본 파일을 서버에 보관했습니다. 원본과 대조 후 '확인했음'에 체크해 주세요."
    )
    return {
        "success": True,
        "available": True,
        "level": "warning" if (rd.get("differences") or rd.get("lessor_differences") or not rd["recent"]) else "success",
        "message": msg,
        "read": rd,
    }


@router.get("/sessions/{session_id}/balance-registry/attachment")
def get_balance_registry_attachment(session_id: str):
    """잔금 처리 시 임차인이 직접 열람해 업로드·서버 보관한 등기부등본 원본(PDF·사진)을 계약 당사자에게 반환한다."""
    s = CoSignSession.by_code_or_id(session_id)
    ct = Contract.get(s.created_contract_id) if s.created_contract_id else None
    if ct is None:
        raise DomainError("체결된 계약이 없습니다.")
    doc = bc.doc_path(ct)
    if not doc:
        raise DomainError("서버에 보관된 잔금 시 등기부등본 파일이 없습니다.", hint="잔금 전 등기부 재확인에서 PDF 또는 사진을 먼저 올려 주세요.")
    path, mime, name = doc
    return FileResponse(path, media_type=mime, filename=name, headers={"X-Frame-Options": "SAMEORIGIN"})


@router.post("/sessions/{session_id}/balance-registry/check")
def balance_registry_check(session_id: str, req: BalanceCheckReq):
    _s, ct = _balance_contract_of(session_id, req.role)
    br = bc.record(ct, req.changed, req.checked, req.issue_number, req.mortgage_cleared, app_source=APP_SRC)
    return {
        "success": True,
        "balance_registry": br,
        "contract": ct.model_dump(),
        "message": (
            "등기부 변동을 신고했습니다. 임대인·본사 확인 전까지 잔금 납부를 보류하세요."
            if req.changed
            else "입주 전 등기부 확인을 기록했습니다. 잔금 입금 후 임대인이 확인하면 출입 정보가 열립니다."
        ),
    }


@router.get("/sessions/{session_id}/registry-attachment")
def get_registry_attachment(session_id: str):
    s = CoSignSession.by_code_or_id(session_id)
    path, mime, name = s.registry_attachment_path()
    return FileResponse(path, media_type=mime, filename=name)


@router.post("/sessions/{session_id}/renewal-registry-check")
def confirm_renewal_registry_route(session_id: str, req: RenewalRegistryCheckReq, request: Request):
    """연장 계약 시 임차인이 최신 등기부등본을 열람해 이상 없음을 체크하거나 경매 순위 변동 위험 시 연장을 중단한다."""
    s = CoSignSession.by_code_or_id(session_id)
    s.confirm_renewal_registry(
        role=req.role,
        ok=req.ok,
        auction_risk=req.auction_risk,
        note=req.note,
        app_source=APP_SRC,
    )
    msg = (
        "⛔ 경매 순위 변동 위험으로 연장 계약을 중단하고 만기 전출 계획으로 전환했습니다."
        if s.status == "CANCELLED"
        else "✅ 최신 등기부등본 이상 없음 확인이 완료되어 계약서에 기록되었습니다. 이제 조건 승인·서명을 진행하세요."
    )
    return {
        "success": True,
        "cancelled": s.status == "CANCELLED",
        "message": msg,
        "session": _session_view(s, request, req.role),
    }


def _require_lessor_claims(request: Request, branch: str = "") -> Dict[str, Any]:
    c = need_claims(request)
    if not (is_admin(c) or c.get("r") in LESSOR_ROLES):
        raise Forbidden("임대인 계정으로 로그인해야 이용할 수 있습니다.")
    if branch and not is_admin(c):
        b = normalize_branch_id(branch)
        if c.get("b") and normalize_branch_id(str(c.get("b"))) != b:
            raise Forbidden("해당 건물 임대인만 접근할 수 있습니다.")
    return c


@router.get("/renewal-approvals/pending")
def pending_renewal_approvals(request: Request, branch: str = "main") -> Dict[str, Any]:
    ensure_pool_seeded()
    _require_lessor_claims(request, branch)
    b_id = normalize_branch_id(branch)
    items = []
    for s in sorted(CoSignSession.find(branch=b_id, status="IN_PROGRESS"), key=lambda x: x.updated_at, reverse=True):
        if s.mode != "RENEWAL" or not s.tenant_signature or s.lessor_opinion_approved_at:
            continue
        t_info = dict(s.terms or {})
        rd = dict(s.renewal_registry_read or {})
        items.append({
            "id": s.id,
            "room_no": s.room_no,
            "building_name": s.building_name,
            "tenant_name": str(t_info.get("tenant_name") or ""),
            "tenant_phone": str(t_info.get("tenant_phone") or ""),
            "deposit": int(t_info.get("deposit") or 0),
            "monthly_rent": int(t_info.get("monthly_rent") or 0),
            "maintenance_fee": int(t_info.get("maintenance_fee") or 0),
            "lease_term_months": int(t_info.get("lease_term_months") or 12),
            "move_in_date": str(t_info.get("move_in_date") or ""),
            "lessor_name": s.lessor_name,
            "lessor_account": s.lessor_account or "",
            "tenant_refund_account": s.tenant_refund_account or "",
            "lessor_registry_attested_at": s.lessor_registry_attested_at or "",
            "renewal_registry_checked_at": s.renewal_registry_checked_at or "",
            "renewal_registry_ai": {
                "status": str(rd.get("status") or ""),
                "viewed_at": str(rd.get("viewed_at") or ""),
                "owner_name": str(rd.get("owner_name") or ""),
                "mortgage_total": int(rd.get("mortgage_total") or 0),
                "seizure_or_trust": str(rd.get("seizure_or_trust") or "없음"),
                "has_file": bool(rd.get("file")),
            } if rd else None,
            "tenant_option_checked_at": s.tenant_option_checked_at or "",
            "tenant_option_opinion": s.tenant_option_opinion or "",
            "tenant_signature": s.tenant_signature or "",
            "tenant_signed_at": s.tenant_signed_at or "",
            "options": [str(o.get("item") or "") for o in (s.option_checks or []) if isinstance(o, dict) and o.get("item")],
        })
    return {"success": True, "items": items}


@router.get("/sessions/{session_id}/renewal-registry-doc")
def get_renewal_registry_doc(session_id: str, request: Request):
    ensure_pool_seeded()
    s = CoSignSession.by_code_or_id(session_id)
    path, mime, fname = s.renewal_registry_doc_path()
    return FileResponse(path, media_type=mime, filename=fname, headers={"X-Frame-Options": "SAMEORIGIN"})


@router.post("/sessions/{session_id}/lessor-renewal-approve")
def lessor_renewal_approve(session_id: str, req: LessorRenewalApproveReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    _require_lessor_claims(request)
    s = CoSignSession.by_code_or_id(session_id)
    res = s.approve_renewal_by_lessor(
        registry_checked=req.registry_checked,
        opinion_checked=req.opinion_checked,
        lessor_memo=req.lessor_memo,
        signature_name=req.signature_name,
        signature_image=req.signature_image,
        lessor_account=req.lessor_account,
        tenant_refund_account=req.tenant_refund_account,
        app_source=APP_SRC,
    )
    ct = res.get("contract") or {}
    return {
        "success": True,
        "message": f"🎉 {s.room_no}호 연장 계약을 최종 승인하고 계약서 PDF({ct.get('id', '')})를 봉인했습니다.",
        **res,
    }


@router.post("/sessions/{session_id}/lessor-renewal-return")
def lessor_renewal_return(session_id: str, req: LessorRenewalReturnReq, request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    _require_lessor_claims(request)
    s = CoSignSession.by_code_or_id(session_id)
    s.return_renewal_by_lessor(reason=req.reason, app_source=APP_SRC)
    return {
        "success": True,
        "message": f"↩️ {s.room_no}호 임차인에게 옵션·의견 재협의를 요청했습니다.",
        "session": _session_view(s, request, "lessor"),
    }
