"""
shared/core/media_guard.py — Photos · Files 앱 공통 인증 및 PC 브릿지 보안 가드.

원칙:
1) /api/photos/* · /api/files/* 는 로그인한 관리자 또는 임대인 계정만 접근할 수 있다(미인증 시 401).
2) Cloudflare Tunnel 등 외부 프록시를 거쳐 로컬 PC/스토리지 브릿지로 들어오는 요청은
   client.host가 127.0.0.1로 보여도 프록시 헤더로 판별해 반드시 X-Photos-Bridge-Token을 검증한다.
3) Authorization 헤더로 인증이 통과하면 SameSite=Lax HttpOnly 쿠키(bass_media_token)를 심어
   후속 <img> / <video> / 다운로드 요청도 로그인 세션으로 보호한다.
"""
from __future__ import annotations

import hmac
from typing import Any, Callable, Dict, Optional

from fastapi import HTTPException, Request, Response
from fastapi.routing import APIRoute

MEDIA_COOKIE_NAME = "bass_media_token"
ALLOWED_MEDIA_ROLES = {"superadmin", "admin", "branch_admin", "lessor"}
PROXY_HEADERS = ("cf-connecting-ip", "cf-ray", "x-forwarded-for", "x-real-ip", "forwarded")


def is_proxied_or_remote(request: Request) -> bool:
    """외부 프록시/터널 경유 또는 원격 IP 요청이면 True."""
    for h in PROXY_HEADERS:
        if (request.headers.get(h) or "").strip():
            return True
    client_host = (request.client.host if request.client else "") or ""
    return client_host not in ("127.0.0.1", "::1", "localhost")


def verify_bridge_token(request: Request, expected_token: str) -> bool:
    """설정된 PC_BRIDGE_TOKEN과 요청의 X-Photos-Bridge-Token이 정확히 일치할 때만 True."""
    expected = (expected_token or "").strip()
    if not expected:
        return False
    got = (request.headers.get("x-photos-bridge-token") or "").strip()
    return bool(got) and hmac.compare_digest(got, expected)


def enforce_incoming_bridge_token(request: Request, expected_token: str) -> None:
    """로컬 PC/스토리지 호스트로 들어오는 외부/터널 브릿지 요청에 대해 비밀 토큰을 강제 검증한다."""
    if not is_proxied_or_remote(request):
        return
    expected = (expected_token or "").strip()
    if not expected:
        raise HTTPException(
            status_code=403,
            detail="외부 터널 접근이 차단되었습니다. PHOTOS_PC_BRIDGE_TOKEN을 설정해 주세요.",
        )
    if not verify_bridge_token(request, expected):
        raise HTTPException(status_code=403, detail="Invalid PC bridge token")


def _validate_user_token(tok: str) -> Optional[Dict[str, Any]]:
    """코어 auth 또는 Rent3 임대인/관리자 토큰을 검증하고 허용 역할이면 클레임을 반환한다."""
    raw = (tok or "").strip()
    if not raw:
        return None

    try:
        from core.auth import verify_token as core_verify
        data = core_verify(raw)
        if data and str(data.get("r") or "").lower() in ALLOWED_MEDIA_ROLES:
            return data
    except Exception:
        pass

    try:
        from apps.rent_dist._rent3_core.authz import (
            LESSOR_ROLES,
            is_admin,
            is_revoked,
            verify_token as rent3_verify,
        )
        if not is_revoked(raw):
            c = rent3_verify(raw)
            if c and (is_admin(c) or c.get("r") in LESSOR_ROLES):
                return c
    except Exception:
        pass

    return None


def _extract_token(request: Request) -> tuple[str, bool]:
    auth_hdr = (request.headers.get("authorization") or "").strip()
    if auth_hdr.lower().startswith("bearer "):
        tok = auth_hdr[7:].strip()
        if tok:
            return tok, True
    cookie_tok = (request.cookies.get(MEDIA_COOKIE_NAME) or "").strip()
    if cookie_tok:
        return cookie_tok, False
    q_tok = (request.query_params.get("token") or "").strip()
    if q_tok:
        return q_tok, False
    return "", False


def make_media_auth_dependency(get_settings_fn: Callable[[], Any]) -> Callable[..., Dict[str, Any]]:
    """Photos/Files 라우터 전체에 적용할 로그인·브릿지 인증 FastAPI 의존성을 생성한다."""

    def require_media_access(request: Request, response: Response) -> Dict[str, Any]:
        st = get_settings_fn()
        if getattr(st, "is_local_storage_host", False):
            expected = getattr(st, "PC_BRIDGE_TOKEN", "")
            enforce_incoming_bridge_token(request, expected)
            if is_proxied_or_remote(request) and verify_bridge_token(request, expected):
                return {"via": "bridge"}

        tok, from_header = _extract_token(request)
        claims = _validate_user_token(tok)
        if claims is None:
            raise HTTPException(
                status_code=401,
                detail={"auth_required": True, "message": "관리자 또는 임대인 로그인이 필요합니다."},
            )

        if from_header and request.cookies.get(MEDIA_COOKIE_NAME) != tok:
            is_https = (
                request.url.scheme == "https"
                or (request.headers.get("x-forwarded-proto") or "").lower() == "https"
            )
            request.state._media_cookie = (tok, is_https)
            response.set_cookie(
                key=MEDIA_COOKIE_NAME,
                value=tok,
                max_age=60 * 60 * 12,
                httponly=True,
                samesite="lax",
                secure=is_https,
                path="/api",
            )
        return claims

    return require_media_access


class MediaAuthRoute(APIRoute):
    """JSONResponse/StreamingResponse/프록시 Response를 직접 반환하는 라우트에도 인증 쿠키를 일관 적용한다."""

    def get_route_handler(self):
        original_handler = super().get_route_handler()

        async def custom_handler(request: Request) -> Response:
            resp = await original_handler(request)
            ck = getattr(request.state, "_media_cookie", None)
            if ck and "bass_media_token=" not in (resp.headers.get("set-cookie") or ""):
                tok, is_https = ck
                resp.set_cookie(
                    key=MEDIA_COOKIE_NAME,
                    value=tok,
                    max_age=60 * 60 * 12,
                    httponly=True,
                    samesite="lax",
                    secure=is_https,
                    path="/api",
                )
            return resp

        return custom_handler
