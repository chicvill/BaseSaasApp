"""
apps/rent_dist/_rent3_core/webpush.py — Rent3 백그라운드 웹 푸시(Web Push · RFC 8291/8292) 엔진.

설계 원칙:
  - 추가 외부 패키지 없음: requirements.txt 의 cryptography + httpx 만으로 표준 aes128gcm 암호화와 VAPID ES256 서명을 수행한다.
  - 무설정 자동 동작: RENT3_VAPID_PUBLIC_KEY / RENT3_VAPID_PRIVATE_KEY 환경변수가 없으면
    Data Pool 디렉토리(_vapid.json)에 P-256 키쌍을 최초 1회 자동 생성·보관한다.
  - 비차단 발송: 푸시 전송은 데몬 스레드에서 비동기 실행되어 본 API 응답을 절대 지연시키지 않는다.
  - 개인정보 보호: 비밀번호·계좌번호·도어락 번호는 절대 푸시 본문에 싣지 않는다.
"""
from __future__ import annotations

import base64
import json
import os
import struct
import threading
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional
from urllib.parse import urlparse

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, utils
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

from .pool import pool

_LOCK = threading.RLock()
_HTTP_SENDER: Optional[Callable[[str, bytes, Dict[str, str]], int]] = None


def _b64u_enc(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64u_dec(text: str) -> bytes:
    s = (text or "").strip()
    pad = "=" * ((4 - len(s) % 4) % 4)
    return base64.urlsafe_b64decode(s + pad)


def _vapid_file() -> str:
    return os.path.join(pool().pool_dir, "_vapid.json")


def _subs_file() -> str:
    return os.path.join(pool().pool_dir, "_push_subs.json")


def _atomic_write_json(path: str, data: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    with open(tmp, "w", encoding="utf-8") as fp:
        json.dump(data, fp, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def _generate_vapid_keys() -> Dict[str, str]:
    priv = ec.generate_private_key(ec.SECP256R1())
    priv_num = priv.private_numbers().private_value.to_bytes(32, "big")
    pub_bytes = priv.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    return {
        "public_key": _b64u_enc(pub_bytes),
        "private_key": _b64u_enc(priv_num),
        "subject": os.getenv("RENT3_VAPID_SUBJECT", "mailto:admin@rent3.local").strip() or "mailto:admin@rent3.local",
        "created_at": datetime.now(timezone.utc).isoformat()[:19],
    }


def _load_vapid() -> Dict[str, str]:
    env_pub = (os.getenv("RENT3_VAPID_PUBLIC_KEY") or "").strip()
    env_priv = (os.getenv("RENT3_VAPID_PRIVATE_KEY") or "").strip()
    if env_pub and env_priv:
        return {
            "public_key": env_pub,
            "private_key": env_priv,
            "subject": (os.getenv("RENT3_VAPID_SUBJECT") or "mailto:admin@rent3.local").strip(),
        }
    with _LOCK:
        path = _vapid_file()
        if os.path.exists(path):
            try:
                with open(path, encoding="utf-8") as fp:
                    d = json.load(fp)
                if d.get("public_key") and d.get("private_key"):
                    return d
            except Exception:
                pass
        d = _generate_vapid_keys()
        _atomic_write_json(path, d)
        return d


def public_vapid_key() -> str:
    return _load_vapid()["public_key"]


def _private_key_from_b64u(raw_b64: str) -> ec.EllipticCurvePrivateKey:
    raw = _b64u_dec(raw_b64)
    if len(raw) == 32:
        val = int.from_bytes(raw, "big")
        return ec.derive_private_key(val, ec.SECP256R1())
    return serialization.load_pem_private_key(raw, password=None)


def build_vapid_auth_header(endpoint: str) -> str:
    """RFC 8292 VAPID Authorization 헤더 생성 (ES256 JWT)."""
    v = _load_vapid()
    parsed = urlparse(endpoint)
    aud = f"{parsed.scheme}://{parsed.netloc}"
    header_b64 = _b64u_enc(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64u_enc(
        json.dumps(
            {
                "aud": aud,
                "exp": int(time.time()) + 12 * 3600,
                "sub": v.get("subject") or "mailto:admin@rent3.local",
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    priv = _private_key_from_b64u(v["private_key"])
    sig_der = priv.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r, s = utils.decode_dss_signature(sig_der)
    raw_sig = r.to_bytes(32, "big") + s.to_bytes(32, "big")
    jwt_token = f"{header_b64}.{payload_b64}.{_b64u_enc(raw_sig)}"
    return f"vapid t={jwt_token}, k={v['public_key']}"


def encrypt_payload(plaintext: bytes, ua_p256dh_b64: str, ua_auth_b64: str) -> bytes:
    """RFC 8291 (aes128gcm) Web Push 페이로드 암호화."""
    ua_pub_bytes = _b64u_dec(ua_p256dh_b64)
    ua_auth = _b64u_dec(ua_auth_b64)
    ua_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub_bytes)

    as_priv = ec.generate_private_key(ec.SECP256R1())
    as_pub_bytes = as_priv.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    ecdh_secret = as_priv.exchange(ec.ECDH(), ua_pub)

    salt = os.urandom(16)
    key_info = b"WebPush: info\x00" + ua_pub_bytes + as_pub_bytes
    ikm = HKDF(algorithm=hashes.SHA256(), length=32, salt=ua_auth, info=key_info).derive(ecdh_secret)
    cek = HKDF(algorithm=hashes.SHA256(), length=16, salt=salt, info=b"Content-Encoding: aes128gcm\x00").derive(ikm)
    nonce = HKDF(algorithm=hashes.SHA256(), length=12, salt=salt, info=b"Content-Encoding: nonce\x00").derive(ikm)

    # RFC 8188 last-record delimiter (0x02)
    ciphertext = AESGCM(cek).encrypt(nonce, plaintext + b"\x02", None)
    header = salt + struct.pack("!I", 4096) + bytes([len(as_pub_bytes)]) + as_pub_bytes
    return header + ciphertext


def _load_subs() -> List[Dict[str, Any]]:
    with _LOCK:
        path = _subs_file()
        if not os.path.exists(path):
            return []
        try:
            with open(path, encoding="utf-8") as fp:
                d = json.load(fp)
            return d if isinstance(d, list) else []
        except Exception:
            return []


def _save_subs(subs: List[Dict[str, Any]]) -> None:
    with _LOCK:
        _atomic_write_json(_subs_file(), subs)


def subscribe(
    *,
    role: str,
    user_id: str,
    branch: str,
    endpoint: str,
    p256dh: str,
    auth: str,
    user_agent: str = "",
) -> Dict[str, Any]:
    ep = (endpoint or "").strip()
    if not ep.startswith("https://"):
        raise ValueError("유효한 HTTPS 푸시 엔드포인트가 필요합니다.")
    if not p256dh or not auth:
        raise ValueError("푸시 암호화 키(p256dh/auth)가 누락되었습니다.")
    # 키 형식 사전 검증
    ua_pub = _b64u_dec(p256dh)
    ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub)
    if len(_b64u_dec(auth)) < 8:
        raise ValueError("푸시 인증 키(auth)가 올바르지 않습니다.")

    now = datetime.now(timezone.utc).isoformat()[:19]
    item = {
        "endpoint": ep,
        "keys": {"p256dh": p256dh.strip(), "auth": auth.strip()},
        "role": role,
        "user_id": str(user_id or ""),
        "branch": str(branch or ""),
        "user_agent": (user_agent or "")[:120],
        "updated_at": now,
    }
    with _LOCK:
        subs = [s for s in _load_subs() if s.get("endpoint") != ep]
        subs.append(item)
        _save_subs(subs)
    return item


def unsubscribe(endpoint: str, *, role: str = "", user_id: str = "") -> bool:
    ep = (endpoint or "").strip()
    with _LOCK:
        subs = _load_subs()
        kept = []
        removed = False
        for s in subs:
            if ep and s.get("endpoint") == ep:
                removed = True
                continue
            if not ep and role and s.get("role") == role and (not user_id or s.get("user_id") == user_id):
                removed = True
                continue
            kept.append(s)
        if removed:
            _save_subs(kept)
    return removed


def list_subscriptions(*, role: str = "", user_id: str = "", branch: str = "") -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for s in _load_subs():
        if role and s.get("role") != role:
            continue
        if user_id and s.get("user_id") != str(user_id):
            continue
        if branch and s.get("branch") != str(branch):
            continue
        out.append(s)
    return out


def _default_http_post(endpoint: str, body: bytes, headers: Dict[str, str]) -> int:
    with httpx.Client(timeout=8.0) as client:
        resp = client.post(endpoint, content=body, headers=headers)
        return resp.status_code


def _send_one(sub: Dict[str, Any], payload: Dict[str, Any]) -> int:
    endpoint = str(sub.get("endpoint") or "")
    keys = sub.get("keys") or {}
    plaintext = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    encrypted = encrypt_payload(plaintext, str(keys.get("p256dh") or ""), str(keys.get("auth") or ""))
    headers = {
        "TTL": "86400",
        "Urgency": "high",
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "Authorization": build_vapid_auth_header(endpoint),
    }
    sender = _HTTP_SENDER or _default_http_post
    status = sender(endpoint, encrypted, headers)
    if status in (404, 410):
        unsubscribe(endpoint)
    return status


def _dispatch(targets: List[Dict[str, Any]], payload: Dict[str, Any], *, sync: bool = False) -> int:
    if not targets:
        return 0
    if os.getenv("RENT3_PUSH_DISABLE_NETWORK") == "1" and _HTTP_SENDER is None:
        return 0

    def _worker() -> int:
        sent = 0
        for sub in targets:
            try:
                code = _send_one(sub, payload)
                if 200 <= code < 300:
                    sent += 1
            except Exception:
                pass
        return sent

    if sync:
        return _worker()
    threading.Thread(target=_worker, daemon=True).start()
    return len(targets)


def push_to(
    *,
    title: str,
    body: str,
    url: str = "/rent3/",
    tag: str = "rent3-alert",
    role: str = "",
    user_id: str = "",
    branch: str = "",
    sync: bool = False,
) -> int:
    """대상 사용자(역할·ID·지점)의 모든 구독 기기로 백그라운드 웹 푸시를 발송한다."""
    try:
        targets = list_subscriptions(role=role, user_id=user_id, branch=branch)
        if not targets:
            return 0
        payload = {
            "title": str(title or "Rent3 알림")[:80],
            "body": str(body or "")[:180],
            "url": str(url or "/rent3/"),
            "tag": str(tag or "rent3-alert")[:60],
        }
        return _dispatch(targets, payload, sync=sync)
    except Exception:
        return 0


def notify_lessor(branch: str, *, title: str, body: str, url: str = "/rent3_lessor/", tag: str = "rent3-lessor", sync: bool = False) -> int:
    return push_to(role="lessor", branch=branch, title=title, body=body, url=url, tag=tag, sync=sync)


def notify_tenant(tenant_id: str, *, title: str, body: str, url: str = "/rent3_tenant/", tag: str = "rent3-tenant", sync: bool = False) -> int:
    if not tenant_id:
        return 0
    return push_to(role="tenant", user_id=tenant_id, title=title, body=body, url=url, tag=tag, sync=sync)


def notify_admin(*, title: str, body: str, url: str = "/rent3_admin/", tag: str = "rent3-admin", sync: bool = False) -> int:
    return push_to(role="admin", title=title, body=body, url=url, tag=tag, sync=sync)
