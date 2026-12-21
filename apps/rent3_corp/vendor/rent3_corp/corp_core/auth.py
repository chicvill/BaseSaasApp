"""로그인·세션. 비밀번호는 PBKDF2-SHA256(무작위 salt, 반복 6만 회)으로만 저장하고, 세션 토큰은 해시로만 저장한다.
기본 계정·기본 비밀번호는 없다(tools/create_user.py 로 만든다). 연속 5회 실패하면 15분간 잠근다.
한계: 2단계 인증·비밀번호 만료·IP 제한은 없다. 운영 노출 전 Cloudflare Access 같은 앞단 보호를 권한다."""
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from . import audit
from .approvals import ROLES

ITER = 60_000
MAX_FAILS, LOCK_MIN, SESSION_H, MIN_PW = 5, 15, 12, 10


class AuthError(Exception):
    pass


COMMON = {"password12", "password123", "password1234", "1234567890", "12345678910", "qwertyuiop", "1q2w3e4r5t", "administrator", "iloveyou123", "abcdefghij"}


def check_password_policy(password: str, username: str, current: str = "") -> None:
    """새 비밀번호 규칙: 10~128자, 아이디와 다름, 글자 종류 2가지 이상(영소문자·영대문자·숫자·기호/한글), 서로 다른 글자 5개 이상, 흔한 비밀번호 금지, 현재 비밀번호와 다름."""
    if not isinstance(password, str) or len(password) < MIN_PW:
        raise AuthError(f"비밀번호는 {MIN_PW}자 이상이어야 합니다.")
    if len(password) > 128:
        raise AuthError("비밀번호는 128자 이하여야 합니다.")
    if password.lower() == username.lower():
        raise AuthError("비밀번호가 아이디와 같습니다.")
    classes = sum([any(c.islower() and c.isascii() for c in password), any(c.isupper() and c.isascii() for c in password),
                   any(c.isdigit() for c in password), any(not (c.isascii() and c.isalnum()) for c in password)])
    if classes < 2:
        raise AuthError("비밀번호에 영문, 숫자, 기호 중 2가지 이상을 섞어 주세요.")
    if len(set(password)) < 5:
        raise AuthError("같은 글자가 너무 많이 반복됩니다.")
    if password.lower() in COMMON:
        raise AuthError("너무 흔한 비밀번호입니다.")
    if current and password == current:
        raise AuthError("현재 비밀번호와 다른 비밀번호를 정해 주세요.")


def generate_temp_password(n: int = 12) -> str:
    """임시 비밀번호: 헷갈리는 글자(0 O 1 l I)를 뺀 영대·소문자와 숫자, 각각 최소 1개. 사용자는 첫 로그인에서 바꿔야 한다."""
    lo, up, di = "abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"
    chars = [secrets.choice(lo), secrets.choice(up), secrets.choice(di)] + [secrets.choice(lo + up + di) for _ in range(n - 3)]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def _hash(pw: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac("sha256", pw.encode("utf-8"), salt, ITER).hex()


def _t(s: str) -> datetime:
    return datetime.fromisoformat(s)


def create_user(store, username: str, entity_id: str, role: str, password: str, must_change: bool = False, actor: str = None, now: str = "") -> None:
    """사용자 만들기. must_change=True 면 첫 로그인 때 비밀번호를 바꿔야 쓸 수 있다(관리자가 정한 임시 비밀번호). actor 를 주면 감사 로그에 남긴다."""
    if role not in ROLES:
        raise AuthError(f"알 수 없는 역할: {role}")
    check_password_policy(password, username)
    salt = secrets.token_bytes(16)
    store.db.execute("INSERT INTO users (username,entity_id,role,pw_salt,pw_hash,must_change) VALUES (?,?,?,?,?,?)",
                     (username, entity_id, role, salt.hex(), _hash(password, salt), int(must_change)))
    if actor:
        audit.append(store, entity_id, now or "create", actor, "USER_CREATE", f"users:{username}", None, {"role": role, "must_change": must_change}, commit=False)
    store.db.commit()


def login(store, username: str, password: str, now: str) -> str:
    """성공하면 세션 토큰. 실패 사유는 아이디 존재 여부를 드러내지 않는 같은 메시지로 돌려준다."""
    n = _t(now)
    since = (n - timedelta(minutes=LOCK_MIN)).isoformat()
    fails = store.db.execute("SELECT COUNT(*) c FROM login_failures WHERE username=? AND at>?", (username, since)).fetchone()["c"]
    if fails >= MAX_FAILS:
        raise AuthError("로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.")
    u = store.db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    ok = False
    if u and u["active"]:
        ok = hmac.compare_digest(_hash(password, bytes.fromhex(u["pw_salt"])), u["pw_hash"])
    else:
        _hash(password, b"\0" * 16)                  # 존재 여부로 응답 시간이 갈리지 않게
    if not ok:
        store.db.execute("INSERT INTO login_failures (username,at) VALUES (?,?)", (username, now))
        if u:
            audit.append(store, u["entity_id"], now, username, "LOGIN_FAIL", commit=False)
        store.db.commit()
        raise AuthError("아이디 또는 비밀번호가 올바르지 않습니다.")
    store.db.execute("DELETE FROM login_failures WHERE username=?", (username,))
    token = secrets.token_urlsafe(32)
    store.db.execute("INSERT INTO sessions (token_hash,username,expires_at) VALUES (?,?,?)",
                     (hashlib.sha256(token.encode()).hexdigest(), username, (n + timedelta(hours=SESSION_H)).isoformat()))
    audit.append(store, u["entity_id"], now, username, "LOGIN", commit=False)
    store.db.commit()
    return token


def whoami(store, token: str, now: str) -> Optional[Dict[str, Any]]:
    h = hashlib.sha256((token or "").encode()).hexdigest()
    r = store.db.execute("SELECT s.expires_at, u.* FROM sessions s JOIN users u ON u.username=s.username WHERE s.token_hash=?", (h,)).fetchone()
    if not r or not r["active"] or _t(r["expires_at"]) < _t(now):
        return None
    return {"username": r["username"], "entity_id": r["entity_id"], "role": r["role"], "must_change": bool(r["must_change"])}


def logout(store, token: str) -> None:
    store.db.execute("DELETE FROM sessions WHERE token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),))
    store.db.commit()


def reset_password(store, username: str, password: str, now: str = "", must_change: bool = True, actor: str = "admin-cli", reactivate: bool = True) -> None:
    """관리자가 비밀번호를 다시 정한다(임시 비밀번호). 기본적으로 사용자가 첫 로그인에서 바꾸도록 강제한다. 기존 세션은 모두 끊고 로그인 실패 기록을 지운다."""
    u = store.db.execute("SELECT entity_id FROM users WHERE username=?", (username,)).fetchone()
    if u is None:
        raise AuthError("없는 사용자입니다.")
    check_password_policy(password, username)
    salt = secrets.token_bytes(16)
    store.db.execute("UPDATE users SET pw_salt=?, pw_hash=?, must_change=?, active=CASE WHEN ? THEN 1 ELSE active END WHERE username=?", (salt.hex(), _hash(password, salt), int(must_change), int(reactivate), username))
    store.db.execute("DELETE FROM sessions WHERE username=?", (username,))
    store.db.execute("DELETE FROM login_failures WHERE username=?", (username,))
    audit.append(store, u["entity_id"], now or "reset", actor, "PASSWORD_RESET", f"users:{username}", None, {"must_change": must_change}, commit=False)
    store.db.commit()


def change_password(store, username: str, current: str, new: str, now: str, keep_token: str = None) -> None:
    """본인이 비밀번호 변경. 현재 비밀번호를 확인하고(틀리면 로그인 실패와 같은 횟수로 계산해 잠금), 성공하면 강제 변경 표시를 풀고 다른 세션은 끊는다."""
    n = _t(now)
    since = (n - timedelta(minutes=LOCK_MIN)).isoformat()
    if store.db.execute("SELECT COUNT(*) c FROM login_failures WHERE username=? AND at>?", (username, since)).fetchone()["c"] >= MAX_FAILS:
        raise AuthError("시도가 너무 많습니다. 잠시 후 다시 시도하세요.")
    u = store.db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    if u is None or not hmac.compare_digest(_hash(current or "", bytes.fromhex(u["pw_salt"])), u["pw_hash"]):
        store.db.execute("INSERT INTO login_failures (username,at) VALUES (?,?)", (username, now))
        store.db.commit()
        raise AuthError("현재 비밀번호가 올바르지 않습니다.")
    check_password_policy(new, username, current)
    salt = secrets.token_bytes(16)
    store.db.execute("UPDATE users SET pw_salt=?, pw_hash=?, must_change=0 WHERE username=?", (salt.hex(), _hash(new, salt), username))
    keep = hashlib.sha256(keep_token.encode()).hexdigest() if keep_token else ""
    store.db.execute("DELETE FROM sessions WHERE username=? AND token_hash<>?", (username, keep))
    store.db.execute("DELETE FROM login_failures WHERE username=?", (username,))
    audit.append(store, u["entity_id"], now, username, "PASSWORD_CHANGE", f"users:{username}", None, {"must_change": False}, commit=False)
    store.db.commit()


def active_ceo_count(store, entity_id: str, excluding: str = "") -> int:
    return store.db.execute("SELECT COUNT(*) c FROM users WHERE entity_id=? AND role='대표' AND active=1 AND username<>?", (entity_id, excluding)).fetchone()["c"]


def update_user(store, username: str, role: str = None, entity_id: str = None, active: bool = None, now: str = "", actor: str = "admin-cli") -> Dict[str, Any]:
    """사용자 정보 수정(역할·소속 법인·사용 여부). 바꾼 값이 있으면 그 사용자의 로그인 세션을 모두 끊어 다시 로그인하게 한다.
    비밀번호는 reset_password 로 따로 바꾼다. 변경 전후는 감사 로그에 남는다(비밀번호는 남기지 않음).
    반환: {"before": {...}, "after": {...}}"""
    u = store.db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
    if u is None:
        raise AuthError("없는 사용자입니다.")
    if role is not None and role not in ROLES:
        raise AuthError(f"알 수 없는 역할: {role}")
    if entity_id is not None and store.get_entity(entity_id) is None:
        raise AuthError(f"없는 법인 ID: {entity_id}")
    before = {"role": u["role"], "entity_id": u["entity_id"], "active": bool(u["active"])}
    after = {"role": role or u["role"], "entity_id": entity_id or u["entity_id"], "active": before["active"] if active is None else bool(active)}
    if after == before:
        return {"before": before, "after": after}
    store.db.execute("UPDATE users SET role=?, entity_id=?, active=? WHERE username=?", (after["role"], after["entity_id"], int(after["active"]), username))
    store.db.execute("DELETE FROM sessions WHERE username=?", (username,))
    audit.append(store, before["entity_id"], now or "update", actor, "USER_UPDATE", f"users:{username}", before, after, commit=False)
    if after["entity_id"] != before["entity_id"]:
        audit.append(store, after["entity_id"], now or "update", actor, "USER_UPDATE", f"users:{username}", before, after, commit=False)
    store.db.commit()
    return {"before": before, "after": after}
