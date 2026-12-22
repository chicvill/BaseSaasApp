"""
apps/photos/backend/services/pc_bridge.py
내 PC(C:\\Users\\USER\\Pictures) 연결 상태 확인 및 클라우드→내 PC 실시간 프록시 브릿지.

- Windows PC에서 직접 실행 시: C:\\Users\\USER\\Pictures 로컬 접근 확인
- 클라우드(Linux/Coolify) 실행 시:
  - PHOTOS_PC_BRIDGE_URL 설정 + PC 응답 시: 내 PC의 사진 API로 요청 중계(저장·조회 모두 내 PC에서 수행)
  - PC 꺼짐 / 연결 불가 / 미설정 시: HTTP 503 + {"pc_offline": True, "message": "..."} 반환
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import HTTPException, Request, Response

from apps.photos.backend.config import settings

_STATUS_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}
_STATUS_TTL_SEC = 3.0


def offline_detail(custom_msg: str = "") -> Dict[str, Any]:
    path = settings.PC_PICTURES_DISPLAY_PATH
    msg = custom_msg or (
        f"내 PC가 현재 꺼져 있어 사진 보관함({path})에 연결할 수 없습니다. "
        "내 PC의 전원을 켠 뒤 다시 시도해 주세요."
    )
    return {
        "pc_offline": True,
        "online": False,
        "path": path,
        "message": msg,
    }


def _bridge_headers(extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    hdrs: Dict[str, str] = {"User-Agent": "BaseSaasApp-PhotosBridge/1.0"}
    if settings.PC_BRIDGE_TOKEN:
        hdrs["X-Photos-Bridge-Token"] = settings.PC_BRIDGE_TOKEN
    if extra:
        hdrs.update(extra)
    return hdrs


def check_pc_status(force: bool = False) -> Dict[str, Any]:
    """내 PC 사진 보관함 연결 상태를 반환한다."""
    now = time.time()
    if not force and _STATUS_CACHE["data"] is not None and (now - float(_STATUS_CACHE["ts"])) < _STATUS_TTL_SEC:
        return dict(_STATUS_CACHE["data"])

    # 1) Windows PC 로컬 실행 모드
    if settings.is_local_windows_pc:
        p = Path(settings.PHOTOS_DIR)
        ok = p.exists() and p.is_dir()
        res = (
            {
                "online": True,
                "pc_offline": False,
                "mode": "local_pc",
                "path": str(p),
                "message": f"내 PC 사진 보관함({p})에 연결되어 있습니다.",
            }
            if ok
            else {
                **offline_detail(f"내 PC 사진 폴더({p})를 찾을 수 없습니다. 폴더 경로를 확인해 주세요."),
                "mode": "local_pc_missing",
            }
        )
        _STATUS_CACHE["ts"] = now
        _STATUS_CACHE["data"] = res
        return dict(res)

    # 2) 클라우드/Linux 서버에서 PC 브릿지 URL이 설정된 경우 -> 실시간 연결 확인
    if settings.PC_BRIDGE_URL:
        probe_url = f"{settings.PC_BRIDGE_URL}/api/photos/pc-status"
        try:
            req = urllib.request.Request(probe_url, headers=_bridge_headers(), method="GET")
            with urllib.request.urlopen(req, timeout=2.5) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                data = json.loads(raw) if raw.strip().startswith("{") else {}
            if data.get("online"):
                res = {
                    "online": True,
                    "pc_offline": False,
                    "mode": "pc_bridge",
                    "path": data.get("path") or settings.PC_PICTURES_DISPLAY_PATH,
                    "message": f"내 PC가 켜져 있어 사진 보관함({data.get('path') or settings.PC_PICTURES_DISPLAY_PATH})에 실시간 연결되었습니다.",
                }
            else:
                res = {**offline_detail(), "mode": "pc_offline"}
        except Exception:
            res = {**offline_detail(), "mode": "pc_offline"}
        _STATUS_CACHE["ts"] = now
        _STATUS_CACHE["data"] = res
        return dict(res)

    # 3) 클라우드/Linux 서버에서 PC_ONLY_MODE=True인데 PC 브릿지가 연결되지 않은 경우
    if settings.PC_ONLY_MODE:
        res = {
            **offline_detail(
                f"내 PC가 현재 꺼져 있거나 PC 사진 브릿지가 연결되지 않았습니다. "
                f"내 PC를 켜고 START_PC_PHOTOS_BRIDGE.bat을 실행하면 {settings.PC_PICTURES_DISPLAY_PATH}에 사진을 저장하고 볼 수 있습니다."
            ),
            "mode": "pc_offline",
        }
        _STATUS_CACHE["ts"] = now
        _STATUS_CACHE["data"] = res
        return dict(res)

    # 4) 명시적으로 PC_ONLY_MODE=0 인 경우에만 서버 로컬 디스크 허용
    res = {
        "online": True,
        "pc_offline": False,
        "mode": "server_local",
        "path": settings.PHOTOS_DIR,
        "message": "서버 로컬 사진 보관함 모드로 동작 중입니다.",
    }
    _STATUS_CACHE["ts"] = now
    _STATUS_CACHE["data"] = res
    return dict(res)


def verify_incoming_bridge_token(request: Request) -> None:
    """PC/스토리지 호스트에서 실행 중일 때 외부 프록시·터널 브릿지 요청 토큰을 강제 검증한다."""
    from shared.core.media_guard import enforce_incoming_bridge_token
    enforce_incoming_bridge_token(request, settings.PC_BRIDGE_TOKEN)


async def forward_or_guard(request: Request, sub_path: str) -> Optional[Response]:
    """
    클라우드 서버에서 실행 중일 때:
    - PC가 켜져 있으면(PC_BRIDGE_URL 응답) 해당 요청을 내 PC로 투명하게 중계해 Response를 반환한다.
    - PC가 꺼져 있으면 HTTP 503 (pc_offline=True)을 발생시킨다.
    - Windows PC 또는 스토리지 브릿지 로컬 실행(PC_ONLY_MODE=0)이면 None을 반환해 로컬 핸들러가 처리하도록 한다.
    """
    if settings.is_local_storage_host:
        verify_incoming_bridge_token(request)
        if not Path(settings.PHOTOS_DIR).exists():
            raise HTTPException(status_code=503, detail=offline_detail())
        return None

    if not settings.PC_BRIDGE_URL:
        if settings.PC_ONLY_MODE:
            raise HTTPException(status_code=503, detail=offline_detail(
                f"내 PC가 현재 꺼져 있거나 PC 사진 브릿지가 연결되지 않았습니다. "
                f"내 PC를 켜고 START_PC_PHOTOS_BRIDGE.bat을 실행하면 {settings.PC_PICTURES_DISPLAY_PATH}에 사진을 저장하고 볼 수 있습니다."
            ))
        return None

    # 내 PC 브릿지로 투명 프록시 (한글/공백 경로 UTF-8 percent-encoding 보장)
    qs = request.url.query
    encoded_sub = urllib.parse.quote(sub_path.lstrip("/"), safe="/%")
    target_url = f"{settings.PC_BRIDGE_URL}/api/photos/{encoded_sub}"
    if qs:
        target_url = f"{target_url}?{qs}"

    fwd_headers = _bridge_headers()
    for hk in ("content-type", "authorization", "x-session-id", "range", "accept"):
        hv = request.headers.get(hk)
        if hv:
            fwd_headers[hk] = hv
    # <img>·<video>·다운로드 요청은 Authorization 헤더 없이 로그인 쿠키(bass_media_token)만 싣고 온다.
    # 쿠키는 중계되지 않으므로 같은 토큰을 Authorization 으로 바꿔 브릿지에 전달한다.
    if "authorization" not in fwd_headers:
        _ck = (request.cookies.get("bass_media_token") or "").strip()
        if _ck:
            fwd_headers["authorization"] = f"Bearer {_ck}"

    body = await request.body() if request.method.upper() in ("POST", "PUT", "PATCH", "DELETE") else None
    timeout = 30.0 if request.method.upper() == "POST" else 8.0
    try:
        req = urllib.request.Request(target_url, data=body, headers=fwd_headers, method=request.method.upper())
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            content = resp.read()
            media_type = resp.headers.get("Content-Type", "application/octet-stream")
            out_headers: Dict[str, str] = {}
            for rk in ("Content-Disposition", "Cache-Control", "Accept-Ranges", "Content-Range"):
                rv = resp.headers.get(rk)
                if rv:
                    out_headers[rk] = rv
            return Response(content=content, status_code=resp.status, media_type=media_type, headers=out_headers)
    except urllib.error.HTTPError as he:
        err_body = he.read()
        return Response(
            content=err_body,
            status_code=he.code,
            media_type=he.headers.get("Content-Type", "application/json"),
        )
    except Exception:
        _STATUS_CACHE["ts"] = 0.0
        raise HTTPException(status_code=503, detail=offline_detail())
