"""Rent3 Corp API 공용 의존성·권한·마스킹·오류 변환 컨텍스트."""
import os
import re
from datetime import date, datetime
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, Optional

from fastapi import Header, HTTPException, Request

from corp_core import approvals as ap, auth, entry, taxrules

USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,29}$")
MUST_CHANGE_OK = ("/me", "/password", "/logout")      # 비밀번호를 바꾸기 전에도 허용되는 경로


class ApiCtx:
    """라우터 모듈들이 공유하는 설정·인증·권한·예외 변환 헬퍼."""

    def __init__(
        self,
        store,
        rules=None,
        manager_sees_amount: bool = False,
        now_fn: Optional[Callable[[], str]] = None,
        attach_dir=None,
        token_verifier=None,
        rent3_pool: Optional[str] = None,
    ):
        self.store = store
        self.rules = rules or taxrules.load_rules()
        self.manager_sees_amount = manager_sees_amount
        self.now = now_fn or (lambda: datetime.now().replace(microsecond=0).isoformat())
        self.attach_dir = Path(attach_dir or "data/attachments")
        self.token_verifier = token_verifier
        self.pool_dir = rent3_pool or os.environ.get("RENT3_CORP_POOL") or ""

    def today(self) -> date:
        return date.fromisoformat(self.now()[:10])

    def user_dep(self):
        ctx = self

        def _user(request: Request, authorization: str = Header(default="")) -> Dict[str, Any]:
            tok = authorization[7:] if authorization.startswith("Bearer ") else ""
            u = auth.whoami(ctx.store, tok, ctx.now())
            if not u:
                raise HTTPException(401, "로그인이 필요합니다.")
            if u["must_change"] and not request.url.path.endswith(MUST_CHANGE_OK):
                raise HTTPException(403, "임시 비밀번호입니다. 먼저 비밀번호를 바꿔 주세요.")
            return u

        return _user

    def need(self, u: Dict[str, Any], perm: str) -> None:
        if not ap.can(u["role"], perm, self.manager_sees_amount):
            raise HTTPException(403, f"{u['role']} 은(는) 이 작업 권한이 없습니다.")

    def mask(self, u: Dict[str, Any], d: Dict[str, Any], keys: Iterable[str]) -> Dict[str, Any]:
        if ap.can(u["role"], "view_amount", self.manager_sees_amount):
            return d
        key_set = set(keys)
        return {k: (None if k in key_set else v) for k, v in d.items()}

    def auth_call(self, fn, *a, **k):
        try:
            return fn(*a, **k)
        except auth.AuthError as e:
            raise HTTPException(400, str(e))

    def approval_call(self, fn, *a, **k):
        try:
            return fn(*a, **k)
        except (ap.ApprovalError, ValueError) as e:
            raise HTTPException(400, str(e))

    def entry_call(self, fn, *a, **k):
        try:
            return fn(*a, **k)
        except (entry.EntryError, ap.ApprovalError) as e:
            raise HTTPException(400, str(e))
