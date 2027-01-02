"""
apps/rent_dist/_rent3_core/franchise.py — 가맹 신청: 휴대폰 본인인증 + 등기부 소유자 대조.

흐름
  1) 임대인 본인인증(휴대폰) → 실명·생년월일 확보
  2) 건물 기본정보(실제 주소) 입력
  3) 등기부 업로드 → (Gemini 로 읽기) → 본인인증 값과 코드로 대조
  4) 신청 제출 → 관리자 심사 (자동 대조는 '심사 우선' 표시일 뿐, 최종 승인은 관리자)

본인인증 업체:
  - `fake`: 개발·시연용. 인증번호 000000. 서버 자신(loopback) 또는 RENT3_FAKE_IDENTITY=1 에서만 허용.
  - 실제 업체(PASS/NICE/카카오 등)는 `IdentityProvider` 를 구현해 PROVIDERS 에 등록하고
    환경변수 RENT3_IDENTITY_PROVIDER 로 고른다. 지금은 연동 전이라 'none' 이면 인증이 막힌다.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from core.errors import DomainError

from .broker import ALLOWED_MIME_TO_EXT, MAX_PHOTO_BYTES
from .pool import pool

FAKE_CODE = "000000"
CORP_RE = re.compile(r"(주식회사|\(주\)|㈜|유한회사|합자회사|법인|재단|사단|조합|협회|공사|공단)")


def _digits(s: Any) -> str:
    return re.sub(r"\D", "", str(s or ""))


def normalize_birth(raw: str) -> str:
    """생년월일 → 앞 6자리(YYMMDD). 8자리(YYYYMMDD)도 받는다."""
    d = _digits(raw)
    if len(d) == 8:
        return d[2:]
    if len(d) == 6:
        return d
    raise DomainError("생년월일을 6자리(예: 650312) 또는 8자리(예: 19650312)로 입력해 주세요.")


# ── 본인인증 업체 ──
class IdentityProvider:
    name = "none"

    def start(self, name: str, phone: str, birth6: str) -> Dict[str, Any]:
        raise DomainError("본인인증 업체가 아직 연동되지 않았습니다.", hint="본사에 문의해 주세요.")

    def confirm(self, name: str, phone: str, birth6: str, code: str) -> Dict[str, Any]:
        raise DomainError("본인인증 업체가 아직 연동되지 않았습니다.")


class FakeProvider(IdentityProvider):
    """개발·시연용 가짜 인증. 실제 본인 확인이 아니다."""
    name = "fake"

    def start(self, name: str, phone: str, birth6: str) -> Dict[str, Any]:
        return {"sent": True, "fake": True, "hint": f"시연용 인증번호는 {FAKE_CODE} 입니다."}

    def confirm(self, name: str, phone: str, birth6: str, code: str) -> Dict[str, Any]:
        if code.strip() != FAKE_CODE:
            raise DomainError("인증번호가 올바르지 않습니다.", hint=f"시연용 인증번호는 {FAKE_CODE} 입니다.")
        return {"name": name, "phone": phone, "birth6": birth6, "provider": "fake", "fake": True}


def _solapi_credentials() -> tuple[str, str, str]:
    """Solapi 인증키 조회: RENT3_SMS_* 우선, 없으면 .env 의 SOLAPI_* 폴백."""
    key = (os.getenv("RENT3_SMS_API_KEY") or os.getenv("SOLAPI_API_KEY") or "").strip()
    secret = (os.getenv("RENT3_SMS_API_SECRET") or os.getenv("SOLAPI_API_SECRET") or "").strip()
    sender_no = (os.getenv("RENT3_SMS_FROM") or os.getenv("SOLAPI_SENDER") or "").strip()
    return key, secret, sender_no


def allowed_sms_branches() -> set[str]:
    """Solapi 문자 발송 허용 건물(branch) 목록. 기본값은 시크빌('main') 단독 허용."""
    raw = os.getenv("RENT3_SMS_ALLOWED_BRANCHES", "main").strip().lower()
    if not raw or raw in ("none", "off", "0", "false"):
        return set()
    return {b.strip() for b in raw.split(",") if b.strip()}


def is_local_dev_env(host: str = "") -> bool:
    """Windows PC 또는 localhost/127.0.0.1 테스트 환경이면 True (기본 Solapi 차단).
    명시적으로 RENT3_SMS_ALLOW_LOCAL=1 을 준 경우에만 예외 허용."""
    if os.getenv("RENT3_SMS_ALLOW_LOCAL", "").strip().lower() in ("1", "true", "yes"):
        return False
    if os.name == "nt":
        return True
    h = (host or "").strip().lower()
    if h.startswith("["):
        h = h.split("]", 1)[0].lstrip("[")
    elif h.count(":") == 1:
        h = h.split(":", 1)[0]
    if h in ("localhost", "127.0.0.1", "0.0.0.0", "::1") or h.endswith(".local"):
        return True
    return False


def is_virtual_phone(phone: str) -> bool:
    """가상·테스트 번호(010-99xx, 010-0000, 010-1234 등)는 실제 발송 금지."""
    d = _digits(phone)
    return len(d) < 10 or d.startswith(("01099", "0100000", "0101234"))


def solapi_send_guard(phone: str = "", branch: str = "", host: str = "") -> tuple[bool, str]:
    """Solapi 실제 발송 전 4중 안전장치:
    1) PC(Windows) / localhost 차단
    2) 허용 건물(기본: 시크빌 'main'만 허용, chictest/sunho/sinbi 등 전체 차단)
    3) 가상·테스트 전화번호 차단
    4) API 키/시크릿/발신번호 설정 여부"""
    if is_local_dev_env(host):
        return False, "local_dev_blocked"
    br = (branch or "").strip().lower()
    if not br or br not in allowed_sms_branches():
        return False, f"branch_not_allowed:{br or 'none'}"
    if phone and is_virtual_phone(phone):
        return False, "virtual_phone_blocked"
    key, secret, sender_no = _solapi_credentials()
    if not (key and secret and sender_no):
        return False, "missing_credentials"
    return True, "ok"


def send_rent3_sms(phone: str, text: str, *, branch: str = "", host: str = "") -> Dict[str, Any]:
    """Rent3 공용 Solapi 문자 발송 래퍼.
    시크빌(main) 외 모든 건물·PC/localhost 테스트 환경에서는 과금·오발송 없이 안전하게 건너뛴다."""
    ok, reason = solapi_send_guard(phone=phone, branch=branch, host=host)
    if not ok:
        return {"sent": False, "skipped": True, "reason": reason, "branch": branch or ""}
    SmsProvider._send_solapi(phone, text, branch=branch, host=host)
    return {"sent": True, "skipped": False, "reason": "ok", "branch": branch}


class SmsProvider(IdentityProvider):
    """문자(SMS) 인증번호 확인. **휴대폰 소유만 확인**한다 — 실명·생년월일은 본인이 입력한 값이라 검증되지 않는다(assurance=phone_only).
    그래서 등기부 자동 대조는 '심사 우선'을 주지 않고 항상 관리자가 확인한다. 실명 확인(PASS 등)이 필요하면 별도 제공자로 교체한다.

    발송 업체는 RENT3_SMS_SENDER 로 고른다(현재 solapi). 키는 RENT3_SMS_API_KEY/SOLAPI_API_KEY 등.
    기본적으로 시크빌(branch='main') 운영 서버(Linux)에서만 발송되며 PC/localhost·타 건물은 차단된다.
    인증번호는 해시로만 보관하고 5분 유효, 5회 틀리면 폐기, 같은 번호는 60초 안에 재발송할 수 없다."""
    name = "sms"
    TTL = 300
    MAX_TRIES = 5
    RESEND_GAP = 60

    def __init__(self) -> None:
        self._pending: Dict[str, Dict[str, Any]] = {}
        self._lock = threading.Lock()

    def _send(self, phone: str, text: str, *, branch: str = "main", host: str = "") -> None:
        sender = os.getenv("RENT3_SMS_SENDER", "").strip().lower()
        if not sender and all(_solapi_credentials()):
            sender = "solapi"
        if sender == "solapi":
            self._send_solapi(phone, text, branch=branch, host=host)
        else:
            raise DomainError("문자 발송 업체가 설정되지 않았습니다.", hint="서버에 RENT3_SMS_SENDER 와 업체 키를 설정해 주세요.")

    @staticmethod
    def _send_solapi(phone: str, text: str, *, branch: str = "main", host: str = "") -> None:
        import hmac as _hmac
        import json as _json
        import urllib.request
        ok, reason = solapi_send_guard(phone=phone, branch=branch, host=host)
        if not ok:
            if reason == "missing_credentials":
                raise DomainError("문자 발송 키가 설정되지 않았습니다.", hint="SOLAPI_API_KEY / SOLAPI_API_SECRET / SOLAPI_SENDER")
            raise DomainError(
                "현재 환경 또는 건물에서는 Solapi 문자 발송이 비활성화되어 있습니다.",
                hint=f"사유: {reason} (기본 허용: 시크빌 main 운영서버 전용)",
            )
        key, secret, sender_no = _solapi_credentials()
        date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        salt = secrets.token_hex(16)
        sig = _hmac.new(secret.encode(), (date + salt).encode(), hashlib.sha256).hexdigest()
        body = _json.dumps({"message": {"to": _digits(phone), "from": _digits(sender_no), "text": text}}).encode()
        req = urllib.request.Request("https://api.solapi.com/messages/v4/send", data=body, method="POST", headers={
            "Content-Type": "application/json",
            "Authorization": f"HMAC-SHA256 apiKey={key}, date={date}, salt={salt}, signature={sig}"})
        try:
            urllib.request.urlopen(req, timeout=10).read()
        except Exception as exc:  # 네트워크·인증 실패 — 상세는 숨기고 안내만
            raise DomainError("문자를 보내지 못했습니다.", hint=f"잠시 뒤 다시 시도해 주세요. ({type(exc).__name__})")

    def start(self, name: str, phone: str, birth6: str) -> Dict[str, Any]:
        ph = _digits(phone)
        now = time.time()
        with self._lock:
            cur = self._pending.get(ph)
            if cur and now - cur["sent"] < self.RESEND_GAP:
                raise DomainError("인증번호를 방금 보냈습니다. 잠시 뒤 다시 요청해 주세요.")
            code = f"{secrets.randbelow(1_000_000):06d}"
            self._pending[ph] = {"h": hashlib.sha256((ph + code).encode()).hexdigest(), "sent": now, "tries": 0}
        try:
            self._send(phone, f"[Rent3] 인증번호 {code} (5분 안에 입력하세요. 타인에게 알려주지 마세요)")
        except DomainError:
            with self._lock:
                self._pending.pop(ph, None)
            raise
        return {"sent": True}

    def confirm(self, name: str, phone: str, birth6: str, code: str) -> Dict[str, Any]:
        ph = _digits(phone)
        now = time.time()
        with self._lock:
            cur = self._pending.get(ph)
            if not cur or now - cur["sent"] > self.TTL:
                self._pending.pop(ph, None)
                raise DomainError("인증번호가 만료되었거나 요청 기록이 없습니다.", hint="인증번호를 다시 받아 주세요.")
            cur["tries"] += 1
            if cur["tries"] > self.MAX_TRIES:
                self._pending.pop(ph, None)
                raise DomainError("인증번호를 너무 많이 틀렸습니다.", hint="인증번호를 다시 받아 주세요.")
            ok = hmac.compare_digest(cur["h"], hashlib.sha256((ph + (code or "").strip()).encode()).hexdigest())
            if ok:
                self._pending.pop(ph, None)
        if not ok:
            raise DomainError("인증번호가 올바르지 않습니다.")
        return {"name": name, "phone": phone, "birth6": birth6, "provider": "sms", "assurance": "phone_only"}


PROVIDERS: Dict[str, IdentityProvider] = {"none": IdentityProvider(), "fake": FakeProvider(), "sms": SmsProvider()}


def fake_allowed(is_loopback: bool) -> bool:
    env = os.getenv("RENT3_FAKE_IDENTITY", "").strip().lower()
    if env in ("1", "true", "yes"):
        return True
    if env in ("0", "false", "no"):
        return False
    return is_loopback


def provider(is_loopback: bool) -> IdentityProvider:
    chosen = os.getenv("RENT3_IDENTITY_PROVIDER", "").strip().lower()
    if chosen and chosen in PROVIDERS:
        p = PROVIDERS[chosen]
    else:
        p = PROVIDERS["fake"] if fake_allowed(is_loopback) else PROVIDERS["none"]
    if p.name == "fake" and not fake_allowed(is_loopback):
        return PROVIDERS["none"]  # 배포 환경에서 가짜 인증이 켜지는 일을 막는다
    return p


def verify_identity_record(res: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "verified": True,
        "name": res["name"],
        "phone": res["phone"],
        "birth6": res["birth6"],
        "provider": res["provider"],
        "fake": bool(res.get("fake")),
        "assurance": res.get("assurance", "verified_name"),  # phone_only = 휴대폰 소유만 확인(실명·생년월일은 자기 입력)
        "verified_at": datetime.now().isoformat(timespec="seconds"),
    }


def invite_identity_record(t: Any, assurance: str = "invite_link") -> Dict[str, Any]:
    """입주 안내 링크(+호실·이름·전화·임대인 이름 4칸 확인)로 가입한 임차인의 본인 확인 기록.
    '링크를 받은 이 호실 사람'이라는 보증이며 실명·생년월일 확인(통신사·네이버)은 아니므로 assurance 로 구분한다(invite_link / test)."""
    return {
        "verified": True, "name": t.name, "phone": t.phone, "birth6": "", "provider": "invite", "fake": False,
        "assurance": assurance, "verified_at": datetime.now().isoformat(timespec="seconds"),
    }


def invite_identity_allowed() -> bool:
    """계약 시작·응답·서명에 invite_link 수준 본인 확인을 인정할지(환경변수 RENT3_INVITE_IDENTITY_OK, 기본 인정). 0 이면 문자·네이버 등 실명 확인이 필요하다."""
    return os.getenv("RENT3_INVITE_IDENTITY_OK", "1").strip().lower() not in ("0", "false", "no", "off")


def mask_identity(idn: Dict[str, Any]) -> Dict[str, Any]:
    """임대인 화면에 돌려줄 값. 생년월일은 가린다."""
    if not idn or not idn.get("verified"):
        return {"verified": False}
    n = idn.get("name", "")
    return {
        "verified": True,
        "name": n,
        "phone": idn.get("phone", ""),
        "birth6": (idn.get("birth6", "")[:2] + "****") if idn.get("birth6") else "",
        "provider": idn.get("provider", ""),
        "fake": bool(idn.get("fake")),
        "assurance": idn.get("assurance", "verified_name"),
        "verified_at": idn.get("verified_at", ""),
    }


# ── 등기부 ↔ 본인 대조 ──
def _norm_name(v: Any) -> str:
    return re.sub(r"[\s]+", "", re.sub(r"\([^)]*\)", "", str(v or "")))


def _address_tokens(addr: str) -> List[str]:
    return re.findall(r"\d+(?:-\d+)*", addr or "")


def address_matches(building_address: str, registry_address: str) -> Optional[bool]:
    """건물 주소의 번지(숫자) 표기가 등기부 소재지에 모두 있는가. 번지가 없으면 판단 불가(None)."""
    want = _address_tokens(building_address)
    if not want:
        return None
    have = set(_address_tokens(registry_address))
    return all(t in have for t in want)


def check_ownership(identity: Dict[str, Any], extracted: Optional[Dict[str, Any]], building_address: str) -> Dict[str, Any]:
    """본인인증 값(실명·생년월일)과 등기부 소유자·소재지를 코드로 대조한다. 자동 통과는 '심사 우선'일 뿐 승인이 아니다."""
    def out(code: str, msg: str, level: str, **kw: Any) -> Dict[str, Any]:
        return {"code": code, "message": msg, "level": level, "auto_pass": code == "AUTO_MATCH", **kw}

    if not identity or not identity.get("verified"):
        return out("NO_IDENTITY", "본인인증을 먼저 해 주세요.", "high")
    if not extracted:
        return out("NO_REGISTRY", "등기부를 읽지 못했습니다. 관리자가 원본을 직접 확인합니다.", "caution")
    if extracted.get("document_type") != "registry" or not extracted.get("readable", True):
        return out("NOT_REGISTRY", "등기사항증명서로 읽히지 않았습니다. 관리자가 원본을 직접 확인합니다.", "high")

    idn_phone_only = identity.get("assurance") == "phone_only"
    me = _norm_name(identity.get("name"))
    birth6 = identity.get("birth6", "")
    owners = extracted.get("owners") or []
    addr_ok = address_matches(building_address, extracted.get("property_address", ""))

    matched = [o for o in owners if _norm_name(o.get("name")) == me]
    person_owner_present = any(not CORP_RE.search(str(o.get("name") or "")) for o in owners)
    if not matched:
        if owners and not person_owner_present:
            return out("CORPORATE", "소유자가 법인입니다. 사업자등록증과 대표자 확인이 필요합니다.", "caution", address_ok=addr_ok)
        return out("NOT_OWNER", "본인 이름이 등기부 소유자에 없습니다. 위임장 등 대리 권한 확인이 필요합니다.", "high", address_ok=addr_ok)

    m = matched[0]
    owner_birth = _digits(m.get("id_front"))[:6]
    birth_state = "unknown" if len(owner_birth) < 6 else ("ok" if owner_birth == birth6 else "mismatch")
    shared = len(owners) > 1
    info = {"address_ok": addr_ok, "birth_check": birth_state, "owner_count": len(owners), "share": m.get("share", "")}

    if idn_phone_only and birth_state != "mismatch":
        return out("PHONE_ONLY", "휴대폰 소유만 확인된 신원입니다(실명·생년월일은 본인 입력). 이름이 등기부와 같아도 관리자가 신분증 등으로 확인해야 합니다.", "caution", **info)
    if birth_state == "mismatch":
        return out("BIRTH_MISMATCH", "이름은 같지만 생년월일이 등기부와 다릅니다(동명이인 가능). 관리자가 확인합니다.", "high", **info)
    if shared:
        return out("SHARED_OWNER", "공동 소유입니다. 다른 공유자의 위임·동의 확인이 필요합니다.", "caution", **info)
    if addr_ok is False:
        return out("ADDRESS_MISMATCH", "등기부 소재지가 입력한 건물 주소와 다릅니다.", "high", **info)
    if addr_ok is None:
        return out("ADDRESS_UNKNOWN", "건물 주소에 번지가 없어 등기부와 대조하지 못했습니다. 실제 주소를 입력해 주세요.", "caution", **info)
    if birth_state == "unknown":
        return out("NAME_ONLY", "이름·주소는 맞지만 생년월일을 확인하지 못했습니다. 관리자가 확인합니다.", "caution", **info)
    return out("AUTO_MATCH", "본인(이름·생년월일)이 단독 소유자이고 소재지가 일치합니다. 관리자 심사 우선 대상입니다.", "ok", **info)


# ── 서류 파일 ──
def save_registry_file(lessor_id: str, data_url: str) -> Dict[str, str]:
    m = re.match(r"^data:([a-zA-Z0-9.+/-]+);base64,(.+)$", (data_url or "").strip(), re.DOTALL)
    if not m or m.group(1).lower() not in ALLOWED_MIME_TO_EXT:
        raise DomainError("첨부 형식이 올바르지 않습니다.", hint="허용 형식: JPG, PNG, WEBP, GIF, PDF")
    try:
        binary = base64.b64decode(m.group(2), validate=False)
    except Exception:
        raise DomainError("첨부 파일을 읽지 못했습니다. 다시 선택해 주세요.")
    if not binary:
        raise DomainError("비어 있는 첨부 파일입니다.")
    if len(binary) > MAX_PHOTO_BYTES:
        raise DomainError("첨부 파일은 최대 10MB 이하만 허용됩니다.")
    ext = ALLOWED_MIME_TO_EXT[m.group(1).lower()][0]
    abs_dir = os.path.join(pool().pool_dir, "uploads", "franchise")
    os.makedirs(abs_dir, exist_ok=True)
    filename = f"{lessor_id}.{ext}"
    target = os.path.join(abs_dir, filename)
    tmp = f"{target}.{os.getpid()}.tmp"
    with open(tmp, "wb") as fp:
        fp.write(binary)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(tmp, target)
    return {"file": f"uploads/franchise/{filename}", "sha256": hashlib.sha256(binary).hexdigest(), "mime": m.group(1).lower(), "binary_len": str(len(binary))}


def registry_file_path(lessor: Any):
    from .broker import EXT_TO_MIME
    rel = (lessor.franchise_docs or {}).get("registry_file", "")
    if not rel:
        raise DomainError("제출된 등기부가 없습니다.")
    root = os.path.abspath(os.path.join(pool().pool_dir, "uploads", "franchise"))
    cand = os.path.abspath(os.path.join(pool().pool_dir, rel))
    if not cand.startswith(root + os.sep) or not os.path.isfile(cand):
        raise DomainError("제출된 등기부 파일을 찾을 수 없습니다.")
    return cand, EXT_TO_MIME.get(os.path.splitext(cand.lower())[1], "application/octet-stream")


def save_bizreg_file(lessor_id: str, data_url: str) -> Dict[str, str]:      # lessor_id 자리에 임차인 id 도 쓴다(파일명 접두사)
    """임대인이 촬영·선택한 사업자등록증 파일을 저장한다 (관리자 홈택스 대조·승인용)."""
    m = re.match(r"^data:([a-zA-Z0-9.+/-]+);base64,(.+)$", (data_url or "").strip(), re.DOTALL)
    if not m or m.group(1).lower() not in ALLOWED_MIME_TO_EXT:
        raise DomainError("첨부 형식이 올바르지 않습니다.", hint="허용 형식: JPG, PNG, WEBP, GIF, PDF")
    try:
        binary = base64.b64decode(m.group(2), validate=False)
    except Exception:
        raise DomainError("첨부 파일을 읽지 못했습니다. 다시 촬영하거나 선택해 주세요.")
    if not binary:
        raise DomainError("비어 있는 첨부 파일입니다.")
    if len(binary) > MAX_PHOTO_BYTES:
        raise DomainError("첨부 파일은 최대 10MB 이하만 허용됩니다.")
    ext = ALLOWED_MIME_TO_EXT[m.group(1).lower()][0]
    abs_dir = os.path.join(pool().pool_dir, "uploads", "franchise")
    os.makedirs(abs_dir, exist_ok=True)
    filename = f"{lessor_id}_bizreg.{ext}"
    target = os.path.join(abs_dir, filename)
    tmp = f"{target}.{os.getpid()}.tmp"
    with open(tmp, "wb") as fp:
        fp.write(binary)
        fp.flush()
        os.fsync(fp.fileno())
    os.replace(tmp, target)
    return {"file": f"uploads/franchise/{filename}", "sha256": hashlib.sha256(binary).hexdigest(), "mime": m.group(1).lower(), "binary_len": str(len(binary))}


def bizreg_file_path(lessor: Any):
    from .broker import EXT_TO_MIME
    biz = (lessor.franchise_docs or {}).get("bizreg") or {}
    rel = biz.get("file", "")
    if not rel:
        raise DomainError("제출된 사업자등록증이 없습니다.")
    root = os.path.abspath(os.path.join(pool().pool_dir, "uploads", "franchise"))
    cand = os.path.abspath(os.path.join(pool().pool_dir, rel))
    if not cand.startswith(root + os.sep) or not os.path.isfile(cand):
        raise DomainError("제출된 사업자등록증 파일을 찾을 수 없습니다.")
    return cand, EXT_TO_MIME.get(os.path.splitext(cand.lower())[1], "application/octet-stream")


def check_bizreg(
    lessor: Any,
    extracted: Optional[Dict[str, Any]],
    manual_biz_no: str = "",
    manual_rep_name: str = "",
    manual_company: str = "",
    manual_opening_date: str = "",
    building_address: str = "",
) -> Dict[str, Any]:
    """사업자등록증 추출값(또는 수동 입력값)의 국세청 10자리 체크섬·대표자명·소재지를 코드로 대조한다.
    최종 승인은 관리인이 홈택스에서 사업자 상태를 확인한 뒤 기록한다."""
    from .billing import validate_kr_business_number

    ex = extracted or {}
    raw_biz = (manual_biz_no or ex.get("business_number") or "").strip()
    rep_doc = str(ex.get("representative_name") or "").strip()       # 문서에서 읽은 대표자(자동 대조에 쓴다)
    rep_name = rep_doc or (manual_rep_name or "").strip()            # 직접 입력한 대표자는 표시·불일치 경고에만 쓰고, 자동 일치 근거로는 쓰지 않는다
    comp_name = (manual_company or ex.get("company_name") or "").strip()
    open_dt = (manual_opening_date or ex.get("opening_date") or "").strip()
    biz_addr = str(ex.get("business_address") or "").strip()
    tax_type = str(ex.get("tax_type") or "").strip()

    def out(code: str, msg: str, level: str, **kw: Any) -> Dict[str, Any]:
        return {
            "code": code,
            "message": msg,
            "level": level,
            "auto_pass": code == "AUTO_MATCH",
            "business_number": kw.pop("business_number", raw_biz),
            "representative_name": rep_name,
            "company_name": comp_name,
            "opening_date": open_dt,
            "business_address": biz_addr,
            "tax_type": tax_type,
            **kw,
        }

    if ex and ex.get("document_type") == "other" and not manual_biz_no:
        return out("NOT_BIZREG", "사업자등록증으로 읽히지 않았습니다. 사업자등록번호를 입력하거나 관리자가 원본을 직접 확인합니다.", "high")

    if not raw_biz:
        return out("NO_BIZ_NO", "사업자등록번호를 읽지 못했습니다. 사업자등록번호 10자리를 함께 입력하거나 관리자가 사진 원본을 확인합니다.", "caution")

    val = validate_kr_business_number(raw_biz, strict_checksum=True)
    d = val["digits"]
    fmt_no = f"{d[:3]}-{d[3:5]}-{d[5:10]}" if len(d) == 10 else raw_biz
    if not val["valid"]:
        return out("INVALID_BIZ_NO", f"사업자등록번호({raw_biz}) 형식이 올바르지 않습니다: {val['reason']}", "high",
                   business_number=fmt_no, checksum_ok=False)

    expected_name = _norm_name((lessor.identity or {}).get("name") or lessor.name)
    rep_norm = _norm_name(rep_name)
    rep_ok = bool(rep_norm and expected_name and (rep_norm == expected_name or (min(len(rep_norm), len(expected_name)) >= 2 and (expected_name in rep_norm or rep_norm in expected_name))))
    addr_ok = address_matches(building_address, biz_addr) if biz_addr else None

    if rep_norm and not rep_ok:
        return out("REP_MISMATCH", f"사업자등록증 대표자({rep_name})가 임대인 성명({lessor.name})과 다릅니다. 공동대표·법인 여부와 홈택스 상태를 관리자가 확인합니다.", "high",
                   business_number=fmt_no, checksum_ok=True, rep_ok=False, address_ok=addr_ok)
    if addr_ok is False:
        return out("ADDRESS_DIFF", f"사업자등록증 번호({fmt_no})와 대표자는 맞지만 사업장 소재지가 건물 주소와 다릅니다. 관리자가 홈택스에서 확인 후 승인합니다.", "caution",
                   business_number=fmt_no, checksum_ok=True, rep_ok=rep_ok, address_ok=False)
    if not rep_norm or not rep_doc:
        return out("BIZ_NO_ONLY", f"사업자등록번호({fmt_no}) 10자리 유효성 검사를 통과했습니다. 관리자가 사진 원본과 홈택스 사업자 상태를 확인한 뒤 승인합니다.", "caution",
                   business_number=fmt_no, checksum_ok=True, rep_ok=None, address_ok=addr_ok)
    return out("AUTO_MATCH", f"사업자등록번호({fmt_no}) 10자리 검증 및 대표자({rep_name}) 대조가 일치합니다. 관리자가 국세청 홈택스에서 확인 후 최종 승인합니다.", "ok",
               business_number=fmt_no, checksum_ok=True, rep_ok=True, address_ok=addr_ok)


def application_summary(lessor: Any, building: Any) -> Dict[str, Any]:
    """임대인·관리자 화면에 보여 줄 가맹 신청 진행 상태 (개인정보는 가린다)."""
    docs = lessor.franchise_docs or {}
    idn = lessor.identity or {}
    addr = getattr(building, "address", "") if building else ""
    has_real_address = bool(_address_tokens(addr))
    biz = docs.get("bizreg") or {}
    biz_chk = biz.get("check") or {}
    biz_ver = biz.get("admin_verification") or None
    steps = {
        "identity": bool(idn.get("verified")),
        "building": has_real_address,
        "registry": bool(docs.get("registry_file")),
        "bizreg": bool(biz.get("file")),
        "submitted": bool(lessor.applied_at),
    }
    return {
        "steps": steps,
        "identity": mask_identity(idn),
        "building": {
            "building_name": getattr(building, "building_name", "") if building else "",
            "address": addr,
            "property_value": getattr(building, "property_value", 0) if building else 0,
            "is_multifamily": bool(getattr(building, "is_multifamily", False)) if building else False,
            "address_has_lot_number": has_real_address,
        },
        "registry": {
            "uploaded": steps["registry"],
            "sha256": docs.get("registry_sha256", ""),
            "ai_status": (docs.get("ai") or {}).get("status", ""),
            "issue_number": ((docs.get("ai") or {}).get("extracted") or {}).get("issue_number") or "",
            "verification": docs.get("admin_verification") or None,
            "check": docs.get("check") or None,
            "uploaded_at": docs.get("uploaded_at", ""),
        },
        "bizreg": {
            "uploaded": steps["bizreg"],
            "sha256": biz.get("sha256", ""),
            "ai_status": (biz.get("ai") or {}).get("status", ""),
            "business_number": biz_chk.get("business_number") or lessor.business_number or "",
            "representative_name": biz_chk.get("representative_name", ""),
            "company_name": biz_chk.get("company_name", ""),
            "opening_date": biz_chk.get("opening_date", ""),
            "tax_type": biz_chk.get("tax_type", ""),
            "check": biz_chk or None,
            "verification": biz_ver,
            "uploaded_at": biz.get("uploaded_at", ""),
            "approved_business_number": lessor.business_number or "",
            "email": lessor.email or "",
            "business_type": getattr(building, "biz_type", "") if building else "",
            "business_item": getattr(building, "biz_item", "") if building else "",
        },
        "applied_at": lessor.applied_at,
        "ready_to_submit": steps["identity"] and steps["building"] and steps["registry"],
    }
