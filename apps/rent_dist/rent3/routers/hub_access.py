"""
apps/rent_dist/rent3/routers/hub_access.py — 지원 채팅 · 스마트폰 바로가기/PIN · 1회용 초대 링크 · 기존 임차인 내 페이지 연결.
"""
from __future__ import annotations

import hashlib
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from core.auth import Unauthorized, User as CoreUser
from core.errors import DomainError, Forbidden, NotFound
from apps.rent_dist._rent3_core import (
    Admin,
    Building,
    Contract,
    DirectChat,
    Lessor,
    Room,
    Tenant,
    chatsessions as chat_sessions,
    connect as cn,
    consent as cs,
    devicebind as dbind,
    ensure_pool_seeded,
    franchise as fr,
    invite as inv,
    normalize_branch_id,
    passwords as pwd,
    quicklogin as ql,
    ratelimit,
    refresh_sessions as rfs,
    room_messages,
    support as sup,
)
from apps.rent_dist._rent3_core.authz import LESSOR_ROLES, is_admin, lessor_token, need_claims, tenant_token, unrevoke_token
from apps.rent_dist._rent3_core.pool import now_iso
from ._hub_deps import _client_ip, demo_login_allowed

router = APIRouter()


class SupportPostReq(BaseModel):
    body: str


class PinSetReq(BaseModel):
    pin: str


class DeviceReq(BaseModel):
    label: str = ""


class PayAllowReq(BaseModel):
    allow: bool
    password: str = ""


class PinLoginReq(BaseModel):
    qk: str
    pin: str


class InviteAcceptReq(BaseModel):
    token: str
    password: str
    pin: str = ""
    agree_privacy: bool = False
    room_no: str = ""
    building_name: str = ""
    name: str = ""
    phone: str = ""
    lessor_name: str = ""
    proof: str = ""
    device_id: str = ""


class InviteVerifyReq(BaseModel):
    token: str
    room_no: str = ""
    building_name: str = ""
    name: str = ""
    phone: str = ""
    lessor_name: str = ""
    proof: str = ""


class ConnectReq(BaseModel):
    building_name: str = ""
    branch: str = ""          # 임대인이 보낸 링크의 지점 코드(있으면 건물명 대신 이것으로 건물을 정한다)
    room_no: str
    name: str
    phone: str


class ConnectStatusReq(BaseModel):
    request_id: str
    secret: str


# ── 관리인 지원 채팅(임대인·임차인용) ──
def _support_user(request: Request) -> Any:
    user = cs.user_from_claims(need_claims(request))
    if user is None:
        raise DomainError("임대인·임차인 계정으로 로그인해야 합니다.", hint="관리인은 관리인 앱의 원격 지원 화면을 쓰세요.")
    return user


def _admin_phone() -> str:
    """사용자가 관리인에게 전화할 번호: 지원 전화번호(SUPPORT_PHONE), 없으면 번호가 있는 총괄 관리인(superadmin) 계정의 연락처."""
    if sup.SUPPORT_PHONE:
        return sup.SUPPORT_PHONE
    admins = sorted(Admin.all(), key=lambda a: (a.role != "superadmin", a.created_at))
    return next(((a.phone or "").strip() for a in admins if (a.phone or "").strip()), "")


@router.get("/support/thread")
def support_my_thread(request: Request) -> Dict[str, Any]:
    """내 지원 채팅(관리인과의 대화). 읽으면 관리인 글이 읽음 처리된다."""
    user = _support_user(request)
    sup.purge_expired()
    key = sup.thread_key(user)
    sup.mark_read(key, "user")
    chat_sessions.touch(key, "support", key, "관리인", getattr(user, "branch", "main"))   # 채팅 세션(제목·시작 시각만 기록)
    return {
        "success": True,
        "messages": [sup.public_message(m) for m in sup.thread_messages(key)],
        "support_access": cs.support_allowed(user),
        "retention_days": sup.SUPPORT_CHAT_DAYS,
        "admin_phone": _admin_phone(),          # '관리인에게 전화' 단추용(본인이 문의하는 상대의 연락처)
    }


@router.post("/support/messages")
def support_my_post(req: SupportPostReq, request: Request) -> Dict[str, Any]:
    user = _support_user(request)
    m = sup.post_user_message(user, req.body)
    try:
        from apps.rent_dist._rent3_core import webpush
        uname = getattr(user, "name", "") or "사용자"
        preview = (req.body or "").strip().replace("\n", " ")[:50]
        webpush.notify_admin(
            title=f"💬 {uname}님 문의 채팅",
            body=preview or "새 문의 메시지가 도착했습니다.",
            url="/rent3_admin/?tab=support",
            tag=f"rent3-support-{getattr(user, 'id', 'user')}",
        )
    except Exception:
        pass
    return {"success": True, "message": "관리인에게 보냈습니다.", "item": sup.public_message(m)}


@router.get("/support/summary")
def support_my_summary(request: Request) -> Dict[str, Any]:
    """앱이 주기적으로 확인하는 가벼운 상태: 안 읽은 관리인 글 수, 관리인 접속 중 여부."""
    user = _support_user(request)
    key = sup.thread_key(user)
    return {"success": True, "unread": sup.unread_count(key, "user"), "admin_viewing": sup.admin_viewing(key)}


# ── 스마트폰 바로가기 + 간편 비밀번호(PIN) 로그인 ──
def _me_tenant(request: Request) -> Any:
    """아이디·비밀번호로 로그인한 본인(입주 임차인, 또는 스위치가 켜진 임대인). PIN 토큰은 need_claims 에서 이미 막힌다."""
    c = need_claims(request)
    t = ql.load_account(c)
    if t is None:
        raise DomainError("입주 임차인 계정에서만 쓸 수 있습니다.", hint="바로가기·간편 비밀번호는 입주한 임차인 전용입니다.")
    if not ql.eligible(t):
        if ql.kind_of(t) == "lessor":
            raise DomainError("임대인 간편 비밀번호는 아직 열리지 않았습니다.", hint="임차인 사용 검증이 끝난 뒤 열립니다.")
        raise DomainError("입주 중인 호실이 있어야 쓸 수 있습니다.")
    return t


def _lessor_pw_ok(lsr: Any, pw: str, demo: bool) -> bool:
    """임대인 비밀번호 재확인(로그인과 같은 규칙). 수납 허용을 켤 때만 쓴다."""
    core_u = CoreUser.by_username(lsr.username) if lsr.username else None
    custom = lsr.password
    stored_ok = bool(custom) and custom != "1212" and (demo or pw.lower() not in pwd.WEAK) and pwd.verify(custom, pw)
    return bool(
        (core_u.check_password(pw) if core_u else False)
        or stored_ok
        or (demo and (pw == "1212" or (bool(custom) and not pwd.is_hashed(custom) and pw == custom)))
    )


def _start_url(t: Any, qk: str, extra: str = "") -> str:
    return f"/rent3_lessor/?qk={qk}{extra}" if ql.kind_of(t) == "lessor" else f"/rent3_tenant/?tenant={t.id}&qk={qk}{extra}"


def _qk_lookup(qk: str, request: Request) -> Any:
    keys = [f"ip:{_client_ip(request)}"]
    ratelimit.check("quickkey", keys)
    found = ql.find_by_qk(qk)
    if found is None:
        ratelimit.fail("quickkey", keys)
        raise NotFound("등록되지 않았거나 해제된 바로가기입니다.", hint="아이디·비밀번호로 로그인한 뒤 바로가기를 다시 만들어 주세요.")
    return found


@router.post("/shortcut/devices/{device_id}/pay-allow")
def shortcut_pay_allow(device_id: str, req: PayAllowReq, request: Request) -> Dict[str, Any]:
    """임대인: 이 기기에서 간편 비밀번호로도 수납(문자·직접·이체 확인)할 수 있게 켜고 끈다. 켤 때는 비밀번호를 다시 확인한다.
    수정·삭제는 어떤 경우에도 비밀번호 로그인에서만 된다. 하루 한도(25건·1,000만 원)가 적용된다."""
    t = _me_tenant(request)
    if ql.kind_of(t) != "lessor":
        raise DomainError("임대인 전용 설정입니다.")
    if req.allow:
        keys = [f"u:{t.id}", f"ip:{_client_ip(request)}"]
        ratelimit.check("payallow", keys)
        if not _lessor_pw_ok(t, req.password or "", demo_login_allowed(request)):
            ratelimit.fail("payallow", keys)
            raise Unauthorized("비밀번호가 맞지 않습니다.", hint="수납 허용은 아이디·비밀번호를 다시 확인한 뒤 켤 수 있습니다.")
        ratelimit.clear("payallow", keys)
    if not ql.set_pay_ok(t, device_id, req.allow):
        raise NotFound("등록된 기기를 찾을 수 없습니다.")
    return {
        "success": True,
        "devices": ql.public_devices(t),
        "message": "이 기기에서 간편 비밀번호로 수납할 수 있게 했습니다(하루 25건·1,000만 원까지)." if req.allow else "이 기기의 간편 비밀번호 수납을 껐습니다.",
    }


@router.get("/shortcut/status")
def shortcut_status(request: Request) -> Dict[str, Any]:
    c = need_claims(request)
    t = ql.load_account(c)
    if t is None:
        return {"success": True, "applicable": False}
    return {
        "success": True,
        "kind": ql.kind_of(t),
        "applicable": ql.eligible(t),
        "has_pin": bool(t.pin_hash),
        "via_pin": c.get("m") == "pin",
        "devices": ql.public_devices(t),
        "max_devices": ql.max_devices(t),
        "pin_len": ql.PIN_LEN,
    }


@router.post("/shortcut/pin")
def shortcut_set_pin(req: PinSetReq, request: Request) -> Dict[str, Any]:
    t = _me_tenant(request)
    why = ql.weak_pin_reason(req.pin, t)
    if why:
        raise DomainError(why, hint="다른 4자리 숫자를 입력해 주세요.")
    ql.set_pin(t, req.pin)
    return {"success": True, "has_pin": True, "message": "간편 비밀번호를 저장했습니다."}


@router.post("/shortcut/devices")
def shortcut_add_device(req: DeviceReq, request: Request) -> Dict[str, Any]:
    """이 기기용 바로가기 키를 발급한다. 키 원문은 이 응답에서만 볼 수 있다(서버에는 해시만 남는다)."""
    t = _me_tenant(request)
    if not t.pin_hash:
        raise DomainError("먼저 간편 비밀번호를 정해 주세요.")
    if len(ql.devices_of(t)) >= ql.max_devices(t):
        raise DomainError(f"바로가기 기기는 {ql.max_devices(t)}대까지 등록할 수 있습니다.", hint="쓰지 않는 기기를 먼저 해제해 주세요.")
    dev, qk = ql.new_device(t, req.label)
    return {
        "success": True,
        "device": {"id": dev["id"], "label": dev["label"]},
        "qk": qk,
        "start_url": _start_url(t, qk),
        "manifest_url": f"/api/rent3/pool/shortcut/manifest.json?qk={qk}",
    }


@router.post("/shortcut/devices/{device_id}/revoke")
def shortcut_revoke_device(device_id: str, request: Request) -> Dict[str, Any]:
    t = _me_tenant(request)
    if not ql.revoke_device(t, device_id):
        raise NotFound("등록된 기기를 찾을 수 없습니다.")
    return {"success": True, "devices": ql.public_devices(t), "message": "그 기기의 바로가기를 해제했습니다."}


@router.get("/shortcut/identify")
def shortcut_identify(qk: str, request: Request) -> Dict[str, Any]:
    """PIN 입력 화면에 보일 최소 정보(이름은 가린다)."""
    t, d = _qk_lookup(qk, request)
    if ql.kind_of(t) == "lessor":      # 임대인은 PIN 을 넣기 전에는 건물 이름도 보여 주지 않는다
        return {
            "success": True,
            "kind": "lessor",
            "masked_name": ql.mask_name(t.name),
            "room_no": "",
            "building_name": "",
            "eligible": ql.eligible(t),
            "locked": bool(d.get("locked")),
            "has_pin": bool(t.pin_hash),
            "pin_len": ql.PIN_LEN,
        }
    b = Building.get(t.id_building) if t.id_building else None
    return {
        "success": True,
        "kind": "tenant",
        "masked_name": ql.mask_name(t.name),
        "room_no": t.room_no,
        "building_name": (b.building_name if b else ""),
        "eligible": ql.eligible(t),
        "locked": bool(d.get("locked")),
        "has_pin": bool(t.pin_hash),
        "pin_len": ql.PIN_LEN,
    }


@router.get("/shortcut/manifest.json")
def shortcut_manifest(qk: str, request: Request):
    """홈 화면에 추가할 때 쓰는 매니페스트. start_url 에 qk 가 들어가므로 홈 화면에서 열면 이 기기의 PIN 화면으로 곧장 온다."""
    t, _d = _qk_lookup(qk, request)
    lessor = ql.kind_of(t) == "lessor"
    b = Building.get(t.id_building) if (not lessor and t.id_building) else None
    label = "집주인 바로가기" if lessor else f"{(b.building_name if b else '내 집')} {t.room_no}호".strip()
    ver = "?v=1"
    icons = [
        {"src": f"/rent3_tenant/icons/icon-192.png{ver}", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": f"/rent3_tenant/icons/icon-512.png{ver}", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": f"/rent3_tenant/icons/icon-maskable-512.png{ver}", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
    ]
    body = {
        "name": label,
        "short_name": label[:12],
        "start_url": _start_url(t, qk),
        "scope": "/rent3_lessor/" if lessor else "/rent3_tenant/",
        "display": "standalone",
        "background_color": "#ffffff",
        "theme_color": "#2563eb",
        "lang": "ko",
        "icons": icons,
    }
    return JSONResponse(body, media_type="application/manifest+json", headers={"Cache-Control": "no-store"})


@router.post("/auth/pin-login")
def pin_login(req: PinLoginReq, request: Request) -> Dict[str, Any]:
    """간편 비밀번호 로그인. 기기별 연속 5회 실패면 그 기기는 영구 잠금(아이디·비밀번호 로그인 시 해제)."""
    keys = [f"ip:{_client_ip(request)}"]
    ratelimit.check("pinlogin", keys)
    found = ql.find_by_qk(req.qk)
    if found is None:
        ratelimit.fail("pinlogin", keys)
        raise Unauthorized("등록되지 않았거나 해제된 바로가기입니다.", hint="아이디·비밀번호로 로그인한 뒤 바로가기를 다시 만들어 주세요.")
    t, d = found
    if d.get("locked"):
        raise Unauthorized("간편 비밀번호를 5번 틀려 이 바로가기가 잠겼습니다.", hint="아이디·비밀번호로 한 번 로그인하면 다시 쓸 수 있습니다.")
    lessor = ql.kind_of(t) == "lessor"
    if not ql.eligible(t):
        if lessor:
            raise Unauthorized("지금은 임대인 바로가기를 쓸 수 없습니다.", hint="아이디·비밀번호로 로그인해 주세요.")
        raise Unauthorized("현재 입주 중인 계정이 아니어서 바로가기를 쓸 수 없습니다.", hint="입주 중인 호실이 있을 때만 쓸 수 있습니다.")
    if not t.pin_hash or not pwd.verify(t.pin_hash, req.pin or ""):
        ratelimit.fail("pinlogin", keys)
        info = ql.record_failure(t, d["id"])
        if info["locked"]:
            raise Unauthorized("간편 비밀번호를 5번 틀려 이 바로가기가 잠겼습니다.", hint="아이디·비밀번호로 한 번 로그인하면 다시 쓸 수 있습니다.")
        raise Unauthorized(f"간편 비밀번호가 맞지 않습니다. (남은 시도 {info['remaining']}회)", hint="5번 틀리면 잠깁니다.")
    if cs.consent_required() and not cs.has_valid_consent(t):
        raise Unauthorized("개인정보 동의가 필요합니다.", hint="아이디·비밀번호로 한 번 로그인해 동의를 마친 뒤 이용해 주세요.")
    ratelimit.clear("pinlogin", keys)
    ql.record_success(t, d["id"])
    if lessor:
        tok = lessor_token(t, via_pin=True, device_id=d["id"])
        unrevoke_token(tok)
        url = f"/rent3_lessor/?branch={t.branch}"
        lbl = f"임대인 ({t.branch})"
        return {
            "success": True,
            "role": "lessor",
            "role_label": lbl,
            "redirect_url": url,
            "token": tok,
            "via_pin": True,
            "user": {
                "id": t.id,
                "username": t.username or t.id,
                "name": t.name,
                "phone": t.phone,
                "role": "lessor",
                "role_label": lbl,
                "branch": t.branch,
                "login_auth_verified": True,
                "via_pin": True,
                "redirect_url": url,
            },
            "message": f"{ql.mask_name(t.name)}님 환영합니다.",
        }
    tok = tenant_token(t, via_pin=True, device_id=d["id"])
    unrevoke_token(tok)
    url = f"/rent3_tenant/?tenant={t.id}"
    return {
        "success": True,
        "role": "tenant",
        "role_label": f"입주 임차인 ({t.room_no}호)",
        "redirect_url": url,
        "token": tok,
        "via_pin": True,
        "user": {
            "id": t.id,
            "username": t.id,
            "name": t.name,
            "phone": t.phone,
            "role": "tenant",
            "role_label": f"입주 임차인 ({t.room_no}호)",
            "branch": t.branch,
            "room_no": t.room_no,
            "tenant_id": t.id,
            "login_auth_verified": True,
            "via_pin": True,
            "redirect_url": url,
        },
        "message": f"{ql.mask_name(t.name)}님 환영합니다.",
    }


# ── 입주 안내 카드 / 임대인 암호 설정 링크(1회용 링크) ──
def _invite_lookup(token: str, request: Request) -> Any:
    keys = [f"ip:{_client_ip(request)}"]
    ratelimit.check("invite", keys)
    t = inv.find_any(token)
    if t is None:
        ratelimit.fail("invite", keys)
        raise NotFound("사용할 수 없는 입주 안내 링크입니다.", hint="이미 사용했거나 기간(7일)이 지났습니다. 새 안내 링크를 요청해 주세요.")
    if isinstance(t, Lessor):
        if t.status != "ACTIVE":
            raise DomainError("가맹 승인된 임대인 계정만 쓸 수 있는 링크입니다.")
        return t
    if not ql.eligible(t):
        raise DomainError("입주 중인 호실이 있어야 쓸 수 있는 링크입니다.")
    return t


def _invite_verify(t: Any, req: Any) -> None:
    """임차인(호실·이름·전화번호·임대인 이름) 또는 임대인(건물명·이름·전화번호·사업자/계좌 끝 4자리) 대조. 한 링크에서 5번 틀리면 15분 잠긴다."""
    keys = [f"tok:{hashlib.sha256(str(req.token).encode()).hexdigest()[:16]}"]
    ratelimit.check("invite", keys)
    if isinstance(t, Lessor):
        ok = cn.verify_lessor_identity(t, req.building_name or req.room_no, req.name, req.phone, req.proof or req.lessor_name)
        if not ok:
            ratelimit.fail("invite", keys)
            raise DomainError(
                "입력한 정보가 장부와 맞지 않습니다.",
                hint="건물명·본인 이름·본인 전화번호·사업자번호(또는 계좌번호) 끝 4자리를 다시 확인해 주세요(5번 틀리면 15분 동안 잠깁니다).",
            )
        ratelimit.clear("invite", keys)
        return
    if not cn.verify_identity(t, req.room_no, req.name, req.phone, req.lessor_name):
        ratelimit.fail("invite", keys)
        raise DomainError(
            "입력한 정보가 장부와 맞지 않습니다.",
            hint="호실·본인 이름·본인 전화번호·임대인 이름을 다시 확인해 주세요. 계속 안 되면 임대인에게 문의해 주세요(5번 틀리면 15분 동안 잠깁니다).",
        )
    ratelimit.clear("invite", keys)


@router.get("/invite/identify")
def invite_identify(token: str, request: Request) -> Dict[str, Any]:
    t = _invite_lookup(token, request)
    if isinstance(t, Lessor):
        b = Building.first(branch=normalize_branch_id(t.branch))
        return {
            "success": True,
            "kind": "lessor",
            "masked_name": ql.mask_name(t.name),
            "room_no": "",
            "building_name": (b.building_name if b else ""),
            "expires": t.invite_expires,
            "consent_required": cs.consent_required(),
        }
    b = Building.get(t.id_building) if t.id_building else None
    return {
        "success": True,
        "kind": "tenant",
        "masked_name": ql.mask_name(t.name),
        "room_no": t.room_no,
        "building_name": (b.building_name if b else ""),
        "expires": t.invite_expires,
        "consent_required": cs.consent_required(),
    }


@router.post("/invite/verify")
def invite_verify(req: InviteVerifyReq, request: Request) -> Dict[str, Any]:
    """비밀번호를 정하기 전 단계: 본인 확인만 한다(저장·로그인 없음)."""
    t = _invite_lookup(req.token, request)
    _invite_verify(t, req)
    return {"success": True, "verified": True, "message": "본인 확인이 되었습니다."}


@router.post("/auth/invite-accept")
def invite_accept(req: InviteAcceptReq, request: Request) -> Dict[str, Any]:
    """안내 링크로 비밀번호(필수)·PIN(선택)을 정하고 로그인한다. 링크는 한 번만 쓸 수 있다(권유 링크로 변경 시 기존 등록 기기 유지)."""
    t = _invite_lookup(req.token, request)
    _invite_verify(t, req)       # 서버에서도 다시 대조한다(앞 단계를 건너뛰고 바로 호출해도 통과 못 함)
    pwd.validate_new_password(req.password)
    if cs.consent_required() and not req.agree_privacy:
        raise DomainError("개인정보 수집·이용에 동의해야 이용할 수 있습니다.", hint="동의는 필수입니다.")
    pin = (req.pin or "").strip()
    if pin:
        why = ql.weak_pin_reason(pin, t)
        if why:
            raise DomainError(why, hint="다른 4자리 숫자를 입력해 주세요(간편 비밀번호는 비워 두고 나중에 정해도 됩니다).")
    now = now_iso()
    t.password = pwd.hash_password(req.password.strip())
    if not t.activated_at:
        t.activated_at = now
    t.password_changed_at = now
    if not (t.identity or {}).get("verified"):      # 문자·네이버 등 더 강한 인증이 이미 있으면 덮어쓰지 않는다
        t.identity = fr.invite_identity_record(t)
    t.save(action="password_set_by_invite", app_source="rent3_invite")
    dbind.register(t, req.device_id)      # 이 기기를 등록한다(권유 링크는 기존 등록 기기를 유지한 채 현재 기기를 추가)
    if req.agree_privacy:
        cs.record_consent(t, True, bool((t.consents or {}).get("support_access")))
    inv.consume(t)
    ql.unlock_all(t)
    if isinstance(t, Lessor):
        extra_lsr: Dict[str, Any] = {}
        if pin and ql.eligible(t):
            ql.set_pin(t, pin)
            dev, qk = ql.new_device(t, "내 휴대폰")
            extra_lsr = {"qk": qk, "start_url": f"/rent3_lessor/?branch={t.branch}&qk={qk}&welcome=1", "device": {"id": dev["id"]}}
        tok = lessor_token(t)
        unrevoke_token(tok)
        rfs.revoke_all_for_user("lessor", t.id)
        rt_lsr = rfs.issue_refresh("lessor", t.id, username=t.username or t.id, branch=t.branch, device_id=req.device_id)
        url = f"/rent3_lessor/?branch={t.branch}"
        lbl = f"임대인 ({t.branch})"
        return {
            "success": True,
            "role": "lessor",
            "role_label": lbl,
            "redirect_url": url,
            "token": tok,
            "refresh_token": rt_lsr,
            "user": {
                "id": t.id,
                "username": t.username or t.id,
                "name": t.name,
                "phone": t.phone,
                "role": "lessor",
                "role_label": lbl,
                "branch": t.branch,
                "login_auth_verified": True,
                "redirect_url": url,
            },
            "message": f"{t.name}님, 비밀번호 설정을 마쳤습니다.",
            **extra_lsr,
        }
    extra: Dict[str, Any] = {}
    if pin:
        ql.set_pin(t, pin)
        dev, qk = ql.new_device(t, "내 휴대폰")
        extra = {"qk": qk, "start_url": f"/rent3_tenant/?tenant={t.id}&qk={qk}&welcome=1", "device": {"id": dev["id"]}}
    tok = tenant_token(t)
    unrevoke_token(tok)
    rfs.revoke_all_for_user("tenant", t.id)
    rt_t = rfs.issue_refresh("tenant", t.id, username=t.id, branch=t.branch or "", device_id=req.device_id)
    url = f"/rent3_tenant/?tenant={t.id}"
    return {
        "success": True,
        "role": "tenant",
        "role_label": f"입주 임차인 ({t.room_no}호)",
        "redirect_url": url,
        "token": tok,
        "refresh_token": rt_t,
        "user": {
            "id": t.id,
            "username": t.id,
            "name": t.name,
            "phone": t.phone,
            "role": "tenant",
            "role_label": f"입주 임차인 ({t.room_no}호)",
            "branch": t.branch,
            "room_no": t.room_no,
            "tenant_id": t.id,
            "login_auth_verified": True,
            "redirect_url": url,
        },
        "message": f"{t.name}님, 가입을 마쳤습니다.",
        **extra,
    }


# ── 기존 임차인 '내 페이지 연결' (문자 인증 없이: 4가지 대조 → 임대인이 통화로 확인번호 확인 → 승인) ──
@router.post("/connect/request")
def connect_request(req: ConnectReq, request: Request) -> Dict[str, Any]:
    """기존 임차인이 건물·호실·성명·휴대폰을 입력해 연결을 요청한다. 맞으면 4자리 확인번호를 보여 주고(임대인에게 전화로 불러 준다),
    임대인이 승인하면 비밀번호를 정하는 입주 안내 화면으로 이어진다. 이미 가입한 호실은 덮어쓸 수 없다."""
    ensure_pool_seeded()
    keys = [f"ip:{_client_ip(request)}", f"u:room{cn._room(req.room_no)}"]
    ratelimit.check("connect", keys)
    t = cn.find_tenant(req.building_name, req.room_no, req.name, req.phone, branch=req.branch)
    if t is None:
        ratelimit.fail("connect", keys)
        raise DomainError(
            "입력한 정보가 입주자 정보와 일치하지 않습니다.",
            hint="건물명·호실·성함·휴대폰 번호를 다시 확인해 주세요. 계속 안 되면 임대인에게 문의하세요.",
        )
    if cn.activated(t):
        raise DomainError(
            "이미 가입이 끝난 호실입니다.",
            hint="로그인하거나, 비밀번호를 잊었다면 '비밀번호를 잊으셨나요? 본인 확인으로 내 페이지 찾기'(문자 인증)를 이용해 주세요.",
        )
    ratelimit.fail("connect", keys)   # 성공한 요청도 횟수로 센다(같은 주소에서 요청을 반복해 임대인을 괴롭히지 못하게)
    r, secret, code = cn.create(t)
    return {
        "success": True,
        "request_id": r.id,
        "secret": secret,
        "code": code,
        "room_no": t.room_no,
        "message": "연결을 요청했습니다. 임대인에게 전화해 아래 4자리 확인번호를 불러 주세요.",
        "hint": "임대인이 번호를 확인해 승인하면 이 화면에서 비밀번호를 정할 수 있습니다.",
    }


@router.get("/connect/info")
def connect_info(branch: str, request: Request) -> Dict[str, Any]:
    """연결 화면 머리(건물명·임대인 전화번호). 임대인이 보낸 링크의 지점 코드로 조회한다."""
    keys = [f"ip:{_client_ip(request)}"]
    ratelimit.check("connectinfo", keys)
    info = cn.public_info(branch)
    if info is None:
        ratelimit.fail("connectinfo", keys)
        raise NotFound("건물을 찾을 수 없습니다.", hint="임대인이 보낸 링크를 다시 확인해 주세요.")
    return {"success": True, **info}


@router.post("/connect/status")
def connect_status(req: ConnectStatusReq, request: Request) -> Dict[str, Any]:
    keys = [f"ip:{_client_ip(request)}"]
    ratelimit.check("connectstatus", keys)
    try:
        out = cn.check_status(req.request_id, req.secret)
    except DomainError:
        ratelimit.fail("connectstatus", keys)
        raise
    return {"success": True, **out}


# ── 백그라운드 웹 푸시(Web Push · VAPID) 구독 관리 ──
class PushKeysReq(BaseModel):
    p256dh: str
    auth: str


class PushSubscribeReq(BaseModel):
    endpoint: str
    keys: PushKeysReq


class PushUnsubscribeReq(BaseModel):
    endpoint: str = ""


def _push_identity(request: Request) -> Dict[str, str]:
    c = need_claims(request)
    role = str(c.get("r") or c.get("role") or "")
    raw_u = str(c.get("u") or c.get("sub") or "")
    uid = raw_u.split(":", 1)[1] if ":" in raw_u else raw_u
    branch = str(c.get("b") or c.get("branch") or "")
    if role == "lessor" and not branch:
        lsr = Lessor.get(uid)
        if lsr:
            branch = lsr.branch
    elif role == "tenant" and not branch:
        t = Tenant.get(uid)
        if t:
            branch = t.branch
    return {"role": role, "user_id": uid, "branch": branch}


@router.get("/push/vapid-public-key")
def push_vapid_public_key() -> Dict[str, Any]:
    from apps.rent_dist._rent3_core import webpush
    return {"success": True, "public_key": webpush.public_vapid_key()}


@router.get("/push/status")
def push_status(request: Request) -> Dict[str, Any]:
    from apps.rent_dist._rent3_core import webpush
    ident = _push_identity(request)
    subs = webpush.list_subscriptions(
        role=ident["role"],
        user_id=ident["user_id"] if ident["role"] != "admin" else "",
        branch=ident["branch"] if ident["role"] == "lessor" else "",
    )
    return {
        "success": True,
        "public_key": webpush.public_vapid_key(),
        "subscribed_count": len(subs),
        "endpoints": [s.get("endpoint", "") for s in subs],
    }


@router.post("/push/subscribe")
def push_subscribe(req: PushSubscribeReq, request: Request) -> Dict[str, Any]:
    from apps.rent_dist._rent3_core import webpush
    ident = _push_identity(request)
    try:
        item = webpush.subscribe(
            role=ident["role"],
            user_id=ident["user_id"],
            branch=ident["branch"],
            endpoint=req.endpoint,
            p256dh=req.keys.p256dh,
            auth=req.keys.auth,
            user_agent=request.headers.get("user-agent", ""),
        )
    except ValueError as err:
        raise DomainError(str(err))
    return {"success": True, "message": "휴대폰 백그라운드 팝업 알림이 켜졌습니다.", "endpoint": item["endpoint"]}


@router.post("/push/unsubscribe")
def push_unsubscribe(req: PushUnsubscribeReq, request: Request) -> Dict[str, Any]:
    from apps.rent_dist._rent3_core import webpush
    ident = _push_identity(request)
    removed = webpush.unsubscribe(req.endpoint, role=ident["role"], user_id=ident["user_id"])
    return {"success": True, "removed": removed, "message": "휴대폰 백그라운드 팝업 알림을 껐습니다."}


@router.post("/push/test")
def push_test(request: Request) -> Dict[str, Any]:
    from apps.rent_dist._rent3_core import webpush
    ident = _push_identity(request)
    target_url = "/rent3_lessor/" if ident["role"] == "lessor" else ("/rent3_admin/" if ident["role"] == "admin" else "/rent3_tenant/")
    n = webpush.push_to(
        role=ident["role"],
        user_id=ident["user_id"] if ident["role"] != "admin" else "",
        branch=ident["branch"] if ident["role"] == "lessor" else "",
        title="🔔 Rent3 팝업 알림 테스트",
        body="정상 연결되었습니다! 계약 요청·입금 이체 알림·1:1 채팅이 오면 이렇게 팝업이 뜹니다.",
        url=target_url,
        tag="rent3-push-test",
    )
    if n == 0:
        raise DomainError("이 계정에 등록된 알림 기기가 없습니다.", hint="먼저 [🔔 팝업 알림 켜기] 버튼을 눌러 알림을 허용해 주세요.")
    return {"success": True, "sent": n, "message": f"등록된 기기 {n}대로 테스트 팝업 알림을 보냈습니다."}


# ── Data Pool 기반 3자 통합 채팅 허브 (임차인↔임대인 · 임차인↔관리인 · 임대인↔관리인) ──
CLOSE_PREFIX = "[대화종료]"


class ChatHubSendReq(BaseModel):
    tid: str
    body: str


class ChatHubCloseReq(BaseModel):
    tid: str


def _fmt_ymdh(iso: Any) -> str:
    s = str(iso or "")
    if len(s) >= 16:
        return f"{s[:4]}.{s[5:7]}.{s[8:10]} {s[11:16]}"
    return s


def _chat_actor(request: Request) -> Dict[str, Any]:
    ensure_pool_seeded()
    c = need_claims(request)
    role = str(c.get("r") or "")
    if is_admin(c):
        admins = sorted(Admin.all(), key=lambda a: (a.role != "superadmin", a.created_at))
        adm_name = (admins[0].name if admins and admins[0].name else "관리인")
        return {"role": "admin", "claims": c, "user": None, "name": adm_name, "branch": ""}
    if role in LESSOR_ROLES:
        b_id = normalize_branch_id(c.get("b"))
        uid = str(c.get("u") or "").removeprefix("lessor:")
        lsr = Lessor.get(uid) or Lessor.for_branch(b_id)
        if not lsr:
            raise NotFound("임대인 계정을 찾을 수 없습니다.")
        return {"role": "lessor", "claims": c, "user": lsr, "name": lsr.name or "임대인", "branch": normalize_branch_id(lsr.branch)}
    if role == "tenant":
        uid = str(c.get("u") or "").removeprefix("tenant:")
        t = Tenant.get(uid)
        if not t:
            raise NotFound("임차인 계정을 찾을 수 없습니다.")
        return {"role": "tenant", "claims": c, "user": t, "name": t.name or "임차인", "branch": normalize_branch_id(t.branch)}
    raise Forbidden("채팅 권한이 없습니다.")


def _bldg_name(branch: str) -> str:
    b_id = normalize_branch_id(branch)
    b = Building.first(branch=b_id) if b_id else None
    return (b.building_name if b and b.building_name else b_id) or "건물"


def _room_ctx_for_tenant(room: Room, t: Optional[Tenant]) -> tuple[List[DirectChat], Optional[Contract]]:
    ct = Contract.get(room.active_contract_id) if room.active_contract_id else None
    since = ct.created_at if ct else ""
    msgs = room_messages.room_messages(room.branch, room.room_no, t, since) if t is not None else room_messages.room_messages(room.branch, room.room_no)
    return msgs, ct


def _support_label(user: Any) -> tuple[str, str]:
    b_name = _bldg_name(getattr(user, "branch", ""))
    if isinstance(user, Lessor):
        return f"{b_name}[임대인]", (user.name or "임대인")
    room_no = str(getattr(user, "room_no", "") or "").strip()
    label = f"{b_name}[{room_no}호]" if room_no else f"{b_name}[임차인]"
    return label, (getattr(user, "name", "") or "임차인")


def _resolve_chat_thread(actor: Dict[str, Any], tid: str) -> Dict[str, Any]:
    raw = str(tid or "").strip()
    if not raw:
        raise DomainError("채팅 대상을 선택해 주세요.")

    if raw.startswith("room:"):
        if actor["role"] == "admin":
            raise Forbidden("관리인은 호실 1:1 채팅방에 직접 참여할 수 없습니다.")
        parts = raw.split(":", 2)
        if len(parts) != 3 or not parts[2].strip():
            raise DomainError("올바른 호실 채팅 주소가 아닙니다.")
        b_id = normalize_branch_id(parts[1])
        room_no = parts[2].strip()
        room = Room.first(branch=b_id, room_no=room_no)
        if not room:
            raise NotFound(f"{room_no}호를 찾을 수 없습니다.")
        if actor["role"] == "lessor":
            if actor["branch"] != b_id:
                raise Forbidden("다른 건물 호실의 대화에는 접근할 수 없습니다.")
            tenant = Tenant.get(room.id_tenant) if room.id_tenant else None
            b_name = _bldg_name(b_id)
            return {
                "kind": "room",
                "id": f"room:{b_id}:{room_no}",
                "branch": b_id,
                "room": room,
                "tenant": tenant,
                "label": f"{b_name}[{room_no}호]",
                "sub": (tenant.name if tenant else "공실"),
                "channel_label": "호실 채팅",
            }
        me: Tenant = actor["user"]
        if normalize_branch_id(me.branch) != b_id or (str(me.room_no or "").strip() != room_no and room.id_tenant != me.id):
            raise Forbidden("본인 호실의 임대인 채팅만 열 수 있습니다.")
        b_name = _bldg_name(b_id)
        lsr = Lessor.for_branch(b_id)
        return {
            "kind": "room",
            "id": f"room:{b_id}:{room_no}",
            "branch": b_id,
            "room": room,
            "tenant": me,
            "label": f"{b_name}[임대인]",
            "sub": (lsr.name if lsr else "임대인"),
            "channel_label": "호실 채팅",
        }

    if raw == "support:me":
        if actor["role"] == "admin":
            raise DomainError("관리인은 대화 상대를 선택해 주세요.")
        t_user = actor["user"]
        t_key = sup.thread_key(t_user)
        return {
            "kind": "support",
            "id": f"support:{t_key}",
            "target_user": t_user,
            "thread_user": t_key,
            "label": "관리자",
            "sub": "원격 지원 · 운영 문의",
            "channel_label": "관리인 채팅",
        }

    if raw.startswith("support:branch:"):
        b_id = normalize_branch_id(raw.split(":", 2)[2])
        if actor["role"] != "admin" and actor["branch"] != b_id:
            raise Forbidden("해당 건물 임대인 지원 채팅 권한이 없습니다.")
        lsr = Lessor.for_branch(b_id)
        if not lsr:
            raise NotFound(f"{b_id} 건물의 임대인을 찾을 수 없습니다.")
        t_key = sup.thread_key(lsr)
        if actor["role"] == "admin":
            lbl, sub = _support_label(lsr)
        else:
            lbl, sub = "관리자", "원격 지원 · 운영 문의"
        return {
            "kind": "support",
            "id": f"support:{t_key}",
            "target_user": lsr,
            "thread_user": t_key,
            "label": lbl,
            "sub": sub,
            "channel_label": "관리인 채팅",
        }

    if raw.startswith("support:"):
        t_key = raw.split(":", 1)[1].strip()
        target_user = sup.user_by_thread(t_key)
        if actor["role"] != "admin":
            if sup.thread_key(actor["user"]) != t_key:
                raise Forbidden("본인의 관리인 지원 채팅만 열 수 있습니다.")
            lbl, sub = "관리자", "원격 지원 · 운영 문의"
        else:
            lbl, sub = _support_label(target_user)
        return {
            "kind": "support",
            "id": f"support:{t_key}",
            "target_user": target_user,
            "thread_user": t_key,
            "label": lbl,
            "sub": sub,
            "channel_label": "관리인 채팅",
        }

    raise DomainError("알 수 없는 채팅 스레드 형식입니다.")


def _first_topic(msgs: List[Any], is_support: bool = False) -> str:
    for m in msgs:
        if is_support:
            if getattr(m, "sender_role", "") == "system":
                continue
            raw = str(getattr(m, "body", "") or "")
        else:
            if getattr(m, "kind", "") == "system":
                continue
            raw = str(getattr(m, "message", "") or "")
        if raw.startswith(CLOSE_PREFIX):
            continue
        cleaned = " ".join(raw.split()).strip()
        if cleaned:
            return cleaned[:34] + ("…" if len(cleaned) > 34 else "")
    return "새 대화"


def _room_thread_summary(room: Room, role: str, b_name: str, tenant_me: Optional[Tenant] = None) -> Dict[str, Any]:
    if role == "lessor":
        msgs = room_messages.room_messages(room.branch, room.room_no)
        unread_msgs = [m for m in msgs if room_messages._unread(m, "lessor")]
        t = Tenant.get(room.id_tenant) if room.id_tenant else None
        lbl = f"{b_name}[{room.room_no}호]"
        sub = (t.name if t else "공실")
        peer_phone = ((t.phone if t else "") or "").strip()
    else:
        msgs, _ = _room_ctx_for_tenant(room, tenant_me)
        unread_msgs = [m for m in msgs if room_messages._unread(m, "tenant")]
        lsr = Lessor.for_branch(room.branch)
        lbl = f"{b_name}[임대인]"
        sub = (lsr.name if lsr else "임대인")
        peer_phone = ((lsr.phone if lsr else "") or "").strip()
    last_m = msgs[-1] if msgs else None
    closed = bool(last_m and last_m.kind == "system" and str(last_m.message or "").startswith(CLOSE_PREFIX))
    return {
        "id": f"room:{normalize_branch_id(room.branch)}:{room.room_no}",
        "kind": "room",
        "label": lbl,
        "sub": sub,
        "first_topic": _first_topic(msgs, is_support=False),
        "channel_label": "호실 채팅",
        "room_no": room.room_no,
        "branch": normalize_branch_id(room.branch),
        "phone": peer_phone,
        "support_access": None,
        "unread": len(unread_msgs),
        "closed": closed,
        "last_at": last_m.created_at if last_m else "",
        "display_last_at": _fmt_ymdh(last_m.created_at) if last_m else "",
        "first_unread_at": unread_msgs[0].created_at if unread_msgs else "",
        "count": len(msgs),
    }


def _support_thread_summary(target_user: Any, viewer_role: str) -> Dict[str, Any]:
    t_key = sup.thread_key(target_user)
    msgs = sup.thread_messages(t_key)
    by = "admin" if viewer_role == "admin" else "user"
    if by == "admin":
        unread_msgs = [m for m in msgs if m.sender_role == "user" and not m.read_by_admin]
        lbl, sub = _support_label(target_user)
        peer_phone = (getattr(target_user, "phone", "") or "").strip()
    else:
        unread_msgs = [m for m in msgs if m.sender_role != "user" and not m.read_by_user]
        lbl, sub = "관리자", "원격 지원 · 운영 문의"
        peer_phone = _admin_phone()
    sup_access = cs.support_allowed(target_user)
    last_m = msgs[-1] if msgs else None
    closed = bool(last_m and last_m.sender_role == "system" and str(last_m.body or "").startswith(CLOSE_PREFIX))
    return {
        "id": f"support:{t_key}",
        "kind": "support",
        "label": lbl,
        "sub": sub,
        "first_topic": _first_topic(msgs, is_support=True),
        "channel_label": "관리인 채팅",
        "room_no": str(getattr(target_user, "room_no", "") or ""),
        "branch": normalize_branch_id(getattr(target_user, "branch", "")),
        "phone": peer_phone,
        "support_access": sup_access,
        "unread": len(unread_msgs),
        "closed": closed,
        "last_at": last_m.created_at if last_m else "",
        "display_last_at": _fmt_ymdh(last_m.created_at) if last_m else "",
        "first_unread_at": unread_msgs[0].created_at if unread_msgs else "",
        "count": len(msgs),
    }


def _sort_threads(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    # unread 우선(0<1), 미종료 우선(0<1), last_at 내림차순
    items.sort(key=lambda x: str(x.get("last_at") or ""), reverse=True)
    items.sort(key=lambda x: (0 if x["unread"] > 0 else 1, 0 if not x["closed"] else 1))
    return items


@router.get("/chat/threads")
def chat_hub_threads(request: Request) -> Dict[str, Any]:
    """역할별 통합 채팅자 목록 (안 읽음 우선 · 최근순, Data Pool 기반)."""
    actor = _chat_actor(request)
    sup.purge_expired()
    role = actor["role"]
    threads: List[Dict[str, Any]] = []

    if role == "lessor":
        b_id = actor["branch"]
        b_name = _bldg_name(b_id)
        for room in Room.find(branch=b_id):
            s = _room_thread_summary(room, "lessor", b_name)
            if s["count"] > 0 or room.is_occupied:
                threads.append(s)
        threads.append(_support_thread_summary(actor["user"], "lessor"))
    elif role == "tenant":
        me: Tenant = actor["user"]
        if me.room_no:
            room = Room.first(branch=normalize_branch_id(me.branch), room_no=me.room_no)
            if room is not None:
                threads.append(_room_thread_summary(room, "tenant", _bldg_name(me.branch), tenant_me=me))
        threads.append(_support_thread_summary(me, "tenant"))
    else:
        seen_keys = set()
        for m in sorted(sup.SupportMessage.all(), key=lambda x: str(x.created_at or ""), reverse=True):
            if not m.thread_user or m.thread_user in seen_keys:
                continue
            try:
                u = sup.user_by_thread(m.thread_user)
            except Exception:
                continue
            seen_keys.add(m.thread_user)
            threads.append(_support_thread_summary(u, "admin"))
        for lsr in Lessor.all():
            tk = sup.thread_key(lsr)
            if tk not in seen_keys:
                seen_keys.add(tk)
                threads.append(_support_thread_summary(lsr, "admin"))

    _sort_threads(threads)
    return {
        "success": True,
        "role": role,
        "threads": threads,
        "total_unread": sum(int(t.get("unread") or 0) for t in threads),
    }


@router.get("/chat/thread")
def chat_hub_thread(request: Request, tid: str, mark_read: bool = True) -> Dict[str, Any]:
    """선택한 채팅 상대의 Data Pool 전체 히스토리 반환 (YYYY.MM.DD HH:MM)."""
    actor = _chat_actor(request)
    sup.purge_expired()
    ctx = _resolve_chat_thread(actor, tid)
    role = actor["role"]

    if ctx["kind"] == "room":
        room: Room = ctx["room"]
        tenant: Optional[Tenant] = ctx["tenant"]
        if role == "lessor":
            msgs = room_messages.room_messages(room.branch, room.room_no)
            if mark_read:
                room_messages.mark_read(msgs, "lessor")
                chat_sessions.touch(f"lessor:{actor['user'].id}", "room", room.room_no, f"{room.room_no}호 임차인", room.branch)
            peer_phone = ((tenant.phone if tenant else "") or "").strip()
        else:
            msgs, _ = _room_ctx_for_tenant(room, tenant)
            if mark_read:
                room_messages.mark_read(msgs, "tenant")
                if tenant is not None:
                    chat_sessions.touch(f"tenant:{tenant.id}", "room", room.room_no, f"{_bldg_name(room.branch)} 임대인", room.branch)
            lsr = Lessor.for_branch(room.branch)
            peer_phone = ((lsr.phone if lsr else "") or "").strip()

        out_msgs = []
        for m in msgs:
            pub = room_messages.public(m)
            pub["display_at"] = _fmt_ymdh(m.created_at)
            pub["mine"] = (m.sender_role == role)
            pub["closed_notice"] = (m.kind == "system" and str(m.message or "").startswith(CLOSE_PREFIX))
            out_msgs.append(pub)
        closed = bool(msgs and msgs[-1].kind == "system" and str(msgs[-1].message or "").startswith(CLOSE_PREFIX))
        return {
            "success": True,
            "thread": {
                "id": ctx["id"],
                "kind": "room",
                "label": ctx["label"],
                "sub": ctx["sub"],
                "first_topic": _first_topic(msgs, is_support=False),
                "channel_label": ctx["channel_label"],
                "closed": closed,
                "phone": peer_phone,
                "support_access": None,
            },
            "messages": out_msgs,
        }

    target_user = ctx["target_user"]
    t_key = ctx["thread_user"]
    msgs = sup.thread_messages(t_key)
    if mark_read:
        if role == "admin":
            sup.mark_read(t_key, "admin")
            chat_sessions.touch("admin", "support", t_key, ctx["label"], getattr(target_user, "branch", "main"))
        else:
            sup.mark_read(t_key, "user")
            chat_sessions.touch(t_key, "support", t_key, "관리인", getattr(target_user, "branch", "main"))

    if role == "admin":
        peer_phone = (getattr(target_user, "phone", "") or "").strip()
        sup_access = cs.support_allowed(target_user)
    else:
        peer_phone = _admin_phone()
        sup_access = cs.support_allowed(actor["user"])

    out_msgs = []
    for m in msgs:
        pub = sup.public_message(m)
        pub["display_at"] = _fmt_ymdh(m.created_at)
        pub["mine"] = (m.sender_role == "admin") if role == "admin" else (m.sender_role == "user")
        pub["closed_notice"] = (m.sender_role == "system" and str(m.body or "").startswith(CLOSE_PREFIX))
        out_msgs.append(pub)
    closed = bool(msgs and msgs[-1].sender_role == "system" and str(msgs[-1].body or "").startswith(CLOSE_PREFIX))
    return {
        "success": True,
        "thread": {
            "id": ctx["id"],
            "kind": "support",
            "label": ctx["label"],
            "sub": ctx["sub"],
            "first_topic": _first_topic(msgs, is_support=True),
            "channel_label": ctx["channel_label"],
            "closed": closed,
            "phone": peer_phone,
            "support_access": sup_access,
            "retention_days": sup.SUPPORT_CHAT_DAYS,
        },
        "messages": out_msgs,
    }


@router.post("/chat/send")
def chat_hub_send(req: ChatHubSendReq, request: Request) -> Dict[str, Any]:
    """통합 채팅 모달에서 Data Pool로 메시지 전송 및 웹푸시 발송."""
    actor = _chat_actor(request)
    ctx = _resolve_chat_thread(actor, req.tid)
    role = actor["role"]

    if ctx["kind"] == "room":
        room: Room = ctx["room"]
        tenant: Optional[Tenant] = ctx["tenant"]
        msg = room_messages.post(
            room.branch,
            room.room_no,
            role,
            actor["name"],
            req.body,
            tenant_id=(tenant.id if tenant else (room.id_tenant or "")),
        )
        try:
            from apps.rent_dist._rent3_core import webpush
            preview = (req.body or "").strip().replace("\n", " ")[:50] or "새 채팅이 도착했습니다."
            if role == "lessor" and (tenant or room.id_tenant):
                tid_target = tenant.id if tenant else room.id_tenant
                webpush.notify_tenant(
                    tid_target,
                    title=f"💬 {room.room_no}호 임대인 채팅",
                    body=f"{actor['name']}: {preview}",
                    url=f"/rent3_tenant/?tenant={tid_target}",
                    tag=f"rent3-chat-{room.branch}-{room.room_no}",
                )
            elif role == "tenant":
                webpush.notify_lessor(
                    room.branch,
                    title=f"💬 {room.room_no}호 임차인 채팅",
                    body=f"{actor['name']}: {preview}",
                    url=f"/rent3_lessor/?branch={room.branch}&tab=messages&room={room.room_no}",
                    tag=f"rent3-chat-{room.branch}-{room.room_no}",
                )
        except Exception:
            pass
        pub = room_messages.public(msg)
        pub["display_at"] = _fmt_ymdh(msg.created_at)
        pub["mine"] = True
        return {"success": True, "item": pub}

    target_user = ctx["target_user"]
    if role == "admin":
        msg = sup.post_admin_message(target_user, actor["name"], req.body)
        try:
            from apps.rent_dist._rent3_core import webpush
            preview = (req.body or "").strip().replace("\n", " ")[:50] or "관리인 답변이 도착했습니다."
            if isinstance(target_user, Lessor):
                webpush.notify_lessor(
                    target_user.branch,
                    title="💬 관리인 답변 도착",
                    body=preview,
                    url=f"/rent3_lessor/?branch={target_user.branch}",
                    tag=f"rent3-support-{target_user.id}",
                )
            else:
                webpush.notify_tenant(
                    target_user.id,
                    title="💬 관리인 답변 도착",
                    body=preview,
                    url=f"/rent3_tenant/?tenant={target_user.id}",
                    tag=f"rent3-support-{target_user.id}",
                )
        except Exception:
            pass
    else:
        msg = sup.post_user_message(actor["user"], req.body)
        try:
            from apps.rent_dist._rent3_core import webpush
            preview = (req.body or "").strip().replace("\n", " ")[:50] or "새 문의 메시지가 도착했습니다."
            webpush.notify_admin(
                title=f"💬 {actor['name']}님 문의 채팅",
                body=preview,
                url="/rent3_admin/?tab=support",
                tag=f"rent3-support-{actor['user'].id}",
            )
        except Exception:
            pass

    pub = sup.public_message(msg)
    pub["display_at"] = _fmt_ymdh(msg.created_at)
    pub["mine"] = True
    return {"success": True, "item": pub}


@router.post("/chat/close")
def chat_hub_close(req: ChatHubCloseReq, request: Request) -> Dict[str, Any]:
    """대화 당사자 중 한 명이 대화를 종료 처리한다(기록 보존, 새 글 시 자동 재오픈)."""
    actor = _chat_actor(request)
    ctx = _resolve_chat_thread(actor, req.tid)
    role = actor["role"]
    who_ko = {"admin": "관리인", "lessor": "임대인", "tenant": "임차인"}.get(role, "사용자")
    notice_body = f"{CLOSE_PREFIX} {who_ko}님이 대화를 종료했습니다. 추가 문의가 있으면 메시지를 보내 다시 시작할 수 있습니다."

    if ctx["kind"] == "room":
        room: Room = ctx["room"]
        tenant: Optional[Tenant] = ctx["tenant"]
        m = DirectChat(
            branch=room.branch,
            id_room=room.id,
            room_no=room.room_no,
            tenant_id=(tenant.id if tenant else (room.id_tenant or "")),
            sender_role="system",
            sender_name="안내",
            message=notice_body,
            kind="system",
            read_by_lessor=True,
            read_by_tenant=True,
        ).save(action="room_chat_closed", app_source="rent3_messages")
        return {"success": True, "closed": True, "item": {**room_messages.public(m), "display_at": _fmt_ymdh(m.created_at)}}

    target_user = ctx["target_user"]
    m = sup.post_admin_message(target_user, "안내", notice_body, kind="message", sender_role="system")
    m.read_by_user = True
    m.read_by_admin = True
    m.save(action="support_chat_closed", app_source="rent3_support")
    return {"success": True, "closed": True, "item": {**sup.public_message(m), "display_at": _fmt_ymdh(m.created_at)}}
