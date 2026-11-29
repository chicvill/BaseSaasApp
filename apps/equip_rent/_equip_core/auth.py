"""
apps/equip_rent/_equip_core/auth.py — 임대사·건설사 회사 계정 로그인 (사업자번호 + PIN) 및 서명 토큰.

- PIN 은 PBKDF2-SHA256(무작위 salt, 200,000회) 해시로만 저장한다.
- 토큰 = base64url(JSON{role, cid, exp}) + "." + HMAC-SHA256. 비밀키는 환경변수 EQUIP_SECRET 또는
  `data/equip_rent_pool/_secret.key`(최초 기동 시 자동 생성)를 사용한다.
- 요청 헤더 `X-Equip-Token` 으로 전달한다(플랫폼 공통 Authorization 헤더와 충돌하지 않도록 분리).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Any, Dict, Optional

from fastapi import Header

from core.errors import DomainError, Forbidden

from .models import LesseeCompany, LessorCompany, norm_biz_no
from .pool import pool

TOKEN_TTL = 12 * 3600
ROLES = ("lessor", "lessee")


def hash_pin(pin: str) -> str:
    if not pin or len(pin) < 4:
        raise DomainError("PIN 은 4자리 이상이어야 합니다.", level="diff")
    salt = secrets.token_hex(8)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode(), salt.encode(), 200_000).hex()
    return f"pbkdf2${salt}${dk}"


def check_pin(pin: str, stored: str) -> bool:
    try:
        _, salt, dk = stored.split("$")
    except ValueError:
        return False
    cand = hashlib.pbkdf2_hmac("sha256", (pin or "").encode(), salt.encode(), 200_000).hex()
    return hmac.compare_digest(cand, dk)


def _secret() -> bytes:
    env = os.getenv("EQUIP_SECRET", "").strip()
    if env:
        return env.encode()
    path = os.path.join(pool().pool_dir, "_secret.key")
    if not os.path.exists(path):
        with open(path, "w", encoding="utf-8") as fp:
            fp.write(secrets.token_hex(32))
    with open(path, "r", encoding="utf-8") as fp:
        return fp.read().strip().encode()


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).decode().rstrip("=")


def issue_token(role: str, company_id: str) -> str:
    body = _b64(json.dumps({"role": role, "cid": company_id, "exp": int(time.time()) + TOKEN_TTL}).encode())
    sig = _b64(hmac.new(_secret(), body.encode(), hashlib.sha256).digest())
    return f"{body}.{sig}"


def read_token(token: str) -> Optional[Dict[str, Any]]:
    try:
        body, sig = token.split(".")
        good = _b64(hmac.new(_secret(), body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, good):
            return None
        data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if data.get("exp", 0) < time.time() or data.get("role") not in ROLES:
            return None
        return data
    except Exception:
        return None


def login(role: str, biz_no: str, pin: str) -> Dict[str, Any]:
    if role not in ROLES:
        raise DomainError("역할은 lessor(임대사) 또는 lessee(건설사)여야 합니다.")
    cls = LessorCompany if role == "lessor" else LesseeCompany
    company = cls.first(biz_no=norm_biz_no(biz_no))
    if company is None or not check_pin(pin, company.pin_hash):
        raise Forbidden("사업자등록번호 또는 PIN 이 올바르지 않습니다.", hint="회사 계정이 없다면 먼저 회사 등록을 해 주세요.")
    return {"success": True, "token": issue_token(role, company.id), "role": role, "company": company.public()}


class Principal:
    def __init__(self, role: str, company_id: str) -> None:
        self.role = role
        self.company_id = company_id

    def company(self):
        cls = LessorCompany if self.role == "lessor" else LesseeCompany
        return cls.must(self.company_id)


def _principal(token: str) -> Principal:
    data = read_token(token or "")
    if not data:
        raise Forbidden("로그인이 필요합니다.", hint="회사 계정(사업자번호 + PIN)으로 다시 로그인해 주세요.", status_code=401)
    return Principal(data["role"], data["cid"])


def any_company(x_equip_token: str = Header(default="")) -> Principal:
    return _principal(x_equip_token)


def lessor_only(x_equip_token: str = Header(default="")) -> Principal:
    p = _principal(x_equip_token)
    if p.role != "lessor":
        raise Forbidden("임대사(장비 보유사) 계정 전용 기능입니다.")
    return p


def lessee_only(x_equip_token: str = Header(default="")) -> Principal:
    p = _principal(x_equip_token)
    if p.role != "lessee":
        raise Forbidden("임차사(건설사) 계정 전용 기능입니다.")
    return p
