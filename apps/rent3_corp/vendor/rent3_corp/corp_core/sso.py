"""Rent3 게이트웨이 토큰 → 법인 앱 세션 교환(SSO).

원칙
- 권한은 Rent3 역할에서 가져오지 않는다. Rent3 의 admin/superadmin 이라고 법인 앱의 대표가 되지 않는다.
  법인 앱의 사용자(역할 포함)에 Rent3 아이디를 **대표가 명시적으로 연결**해 둔 경우에만 로그인된다. 연결이 없으면 거부.
- 토큰 검증은 밖에서 주입한다(`verifier`). Rent3 안에서는 core.auth.verify_token 을 그대로 넘기면 서명 비밀을 따로 다루지 않는다.
  이 모듈은 Rent3 코드를 import 하지 않는다.
- Rent3 토큰에 지점(b)이 있으면 법인의 source_ref(지점)와 같아야 한다. 지점이 없는 토큰(총괄)은 연결만으로 통과하므로 연결을 신중히 만든다.
- 교환 결과는 기존 법인 세션 토큰이다. 그 뒤 모든 API·권한·감사는 지금과 같다. 세션 만료는 법인 12시간과 Rent3 토큰 남은 시간 중 짧은 쪽.
"""
import hashlib
import secrets
import time
from datetime import datetime, timedelta
from typing import Any, Callable, Dict, List, Optional

from . import audit
from .auth import AuthError, SESSION_H

PROVIDER = "rent3"
Verifier = Callable[[str], Optional[Dict[str, Any]]]


def link(store, entity_id: str, external_user: str, username: str, actor: str, now: str) -> None:
    """Rent3 아이디를 같은 법인의 법인 앱 사용자에 연결한다(대표 권한은 호출하는 쪽에서 확인)."""
    ext = (external_user or "").strip()
    if not ext:
        raise AuthError("Rent3 아이디를 입력하세요.")
    u = store.db.execute("SELECT entity_id, active FROM users WHERE username=?", (username,)).fetchone()
    if u is None or u["entity_id"] != entity_id:
        raise AuthError("같은 법인의 사용자만 연결할 수 있습니다.")
    cur = store.db.execute("SELECT username FROM external_links WHERE provider=? AND external_user=?", (PROVIDER, ext)).fetchone()
    if cur is not None:
        raise AuthError(f"이미 연결된 Rent3 아이디입니다({cur['username']}). 먼저 연결을 해제하세요.")
    store.db.execute("INSERT INTO external_links (provider,external_user,username,linked_by,linked_at) VALUES (?,?,?,?,?)",
                     (PROVIDER, ext, username, actor, now))
    audit.append(store, entity_id, now, actor, "SSO_LINK", f"users:{username}", None, {"rent3_user": ext}, commit=False)
    store.db.commit()


def unlink(store, entity_id: str, external_user: str, actor: str, now: str) -> None:
    r = store.db.execute("SELECT l.username, u.entity_id FROM external_links l JOIN users u ON u.username=l.username "
                         "WHERE l.provider=? AND l.external_user=?", (PROVIDER, external_user)).fetchone()
    if r is None or r["entity_id"] != entity_id:
        raise AuthError("연결을 찾을 수 없습니다.")
    store.db.execute("DELETE FROM external_links WHERE provider=? AND external_user=?", (PROVIDER, external_user))
    # 이 연결로 만든 세션은 끊는다(연결을 풀었는데 이미 열린 세션이 남지 않게)
    store.db.execute("DELETE FROM sessions WHERE username=? AND via=?", (r["username"], f"{PROVIDER}:{external_user}"))
    audit.append(store, entity_id, now, actor, "SSO_UNLINK", f"users:{r['username']}", {"rent3_user": external_user}, None, commit=False)
    store.db.commit()


def links(store, entity_id: str) -> List[Dict[str, Any]]:
    return [dict(r) for r in store.db.execute(
        "SELECT l.external_user AS rent3_user, l.username, l.linked_by, l.linked_at FROM external_links l "
        "JOIN users u ON u.username=l.username WHERE u.entity_id=? AND l.provider=? ORDER BY l.external_user", (entity_id, PROVIDER))]


def exchange(store, rent3_token: str, now: str, verifier: Verifier, remaining_fn: Callable[[], float] = time.time) -> str:
    """검증된 Rent3 토큰으로 법인 세션 토큰을 발급한다. 실패는 AuthError."""
    claims = verifier(rent3_token or "") if rent3_token else None
    ext = (claims or {}).get("u")
    if not claims or not ext:
        raise AuthError("Rent3 로그인이 필요합니다(토큰이 없거나 만료됨).")
    row = store.db.execute("SELECT u.*, e.source_ref FROM external_links l JOIN users u ON u.username=l.username "
                           "JOIN entities e ON e.id=u.entity_id WHERE l.provider=? AND l.external_user=?", (PROVIDER, ext)).fetchone()
    if row is None:
        raise AuthError("이 Rent3 계정은 법인 앱에 연결되어 있지 않습니다. 법인 대표에게 연결을 요청하세요.")
    if not row["active"]:
        raise AuthError("연결된 법인 앱 계정이 중지되었습니다.")
    if row["must_change"]:
        raise AuthError("연결된 법인 앱 계정이 임시 비밀번호 상태입니다. 먼저 법인 앱 로그인으로 비밀번호를 바꾸세요.")
    branch = claims.get("b")
    if branch and (row["source_ref"] or "") != branch:
        raise AuthError("Rent3 지점과 법인의 연결 지점이 다릅니다.")
    n = datetime.fromisoformat(now)
    ttl = timedelta(hours=SESSION_H)
    if claims.get("exp"):
        ttl = min(ttl, timedelta(seconds=max(0.0, claims["exp"] - remaining_fn())))
    if ttl.total_seconds() <= 0:
        raise AuthError("Rent3 로그인이 만료되었습니다.")
    token = secrets.token_urlsafe(32)
    store.db.execute("INSERT INTO sessions (token_hash,username,expires_at,via) VALUES (?,?,?,?)",
                     (hashlib.sha256(token.encode()).hexdigest(), row["username"], (n + ttl).isoformat(), f"{PROVIDER}:{ext}"))
    audit.append(store, row["entity_id"], now, row["username"], "SSO_LOGIN", "", None, {"rent3_user": ext, "rent3_role": claims.get("r")}, commit=False)
    store.db.commit()
    return token
