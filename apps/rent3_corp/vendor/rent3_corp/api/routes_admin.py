"""Rent3 Corp 관리·인증·SSO·Rent3 동기화·감사 라우트."""
import json
import sqlite3

from fastapi import APIRouter, Depends, Header, HTTPException

from corp_core import approvals as ap, audit, auth, rent3_sync, sso

from .deps import ApiCtx, USERNAME_RE
from .schemas import LoginIn, PasswordIn, SsoLinkIn, SsoUnlinkIn, TempPwIn, UserCreateIn, UserUpdateIn


def register_admin_routes(router: APIRouter, ctx: ApiCtx) -> None:
    user = ctx.user_dep()
    store = ctx.store

    @router.get("/health")
    async def health():
        return {"ok": True}          # 데이터 없음, 로그인 불필요(서비스 확인용)

    @router.post("/login")
    async def login(b: LoginIn):
        try:
            now_s = ctx.now()
            tok = auth.login(store, b.username, b.password, now_s)
            return {"token": tok, "must_change": bool(auth.whoami(store, tok, now_s)["must_change"])}
        except auth.AuthError as e:
            raise HTTPException(401, str(e))

    @router.post("/logout")
    async def logout(authorization: str = Header(default=""), u=Depends(user)):
        auth.logout(store, authorization[7:])
        return {"ok": True}

    @router.get("/me")
    async def me(u=Depends(user)):
        e = store.get_entity(u["entity_id"])
        perms = ("view_amount", "draft", "approve", "confirm", "download", "view_audit", "enter", "manage_users")
        return {
            **u,
            "entity_name": e["name"],
            "sso": ctx.token_verifier is not None,
            "can": {p: ap.can(u["role"], p, ctx.manager_sees_amount) for p in perms},
        }

    @router.post("/password")
    async def change_pw(b: PasswordIn, authorization: str = Header(default=""), u=Depends(user)):
        ctx.auth_call(auth.change_password, store, u["username"], b.current, b.new, ctx.now(), keep_token=authorization[7:])
        return {"ok": True}

    # ---- Rent3 가져오기 ----
    @router.get("/rent3")
    async def rent3_status(u=Depends(user)):
        ctx.need(u, "enter")
        last = store.db.execute(
            "SELECT id, as_of, summary_json FROM import_runs WHERE entity_id=? ORDER BY id DESC LIMIT 1",
            (u["entity_id"],),
        ).fetchone()
        issues = [json.loads(r["detail_json"]) for r in store.issues(last["id"])] if last else []
        return {
            "enabled": bool(ctx.pool_dir),
            "branch": store.get_entity(u["entity_id"])["source_ref"] or "",
            "last": {"as_of": last["as_of"], "summary": json.loads(last["summary_json"] or "{}"), "issues": issues[:100]} if last else None,
        }

    @router.post("/rent3/import")
    async def rent3_import(u=Depends(user)):
        ctx.need(u, "enter")
        if not ctx.pool_dir:
            raise HTTPException(404, "Rent3 데이터 폴더가 설정되지 않았습니다(RENT3_CORP_POOL).")
        try:
            return rent3_sync.sync(store, u["entity_id"], ctx.pool_dir, u["username"], ctx.now(), rules=ctx.rules)
        except ValueError as e:
            raise HTTPException(400, str(e))

    # ---- 사용자 관리 (대표 전용, 자기 법인 사용자만) ----
    def _target(name: str, u):
        r = store.db.execute("SELECT * FROM users WHERE username=? AND entity_id=?", (name, u["entity_id"])).fetchone()
        if r is None:
            raise HTTPException(404, "사용자를 찾을 수 없습니다.")
        return r

    @router.get("/users")
    async def users_list(u=Depends(user)):
        ctx.need(u, "manage_users")
        return [
            dict(r)
            for r in store.db.execute(
                "SELECT username, role, active, must_change FROM users WHERE entity_id=? ORDER BY username",
                (u["entity_id"],),
            )
        ]

    @router.post("/users")
    async def users_create(b: UserCreateIn, u=Depends(user)):
        ctx.need(u, "manage_users")
        name = (b.username or "").strip().lower()
        if not USERNAME_RE.match(name):
            raise HTTPException(400, "아이디는 영문 소문자·숫자·._- 로 3~30자여야 합니다(예: kim).")
        if b.role not in ap.ROLES:
            raise HTTPException(400, f"알 수 없는 역할: {b.role}")
        temp = b.temp_password or auth.generate_temp_password()
        try:
            ctx.auth_call(auth.create_user, store, name, u["entity_id"], b.role, temp, True, u["username"], ctx.now())
        except sqlite3.IntegrityError:
            raise HTTPException(400, "이미 있는 아이디입니다.")
        return {"username": name, "role": b.role, "temp_password": temp}

    @router.post("/users/{name}/update")
    async def users_update(name: str, b: UserUpdateIn, u=Depends(user)):
        ctx.need(u, "manage_users")
        t = _target(name, u)
        if name == u["username"]:
            raise HTTPException(400, "본인의 역할·사용 여부는 바꿀 수 없습니다(다른 대표가 바꿔야 합니다).")
        new_role = b.role or t["role"]
        new_active = t["active"] if b.active is None else int(b.active)
        if (
            t["role"] == "대표"
            and t["active"]
            and (new_role != "대표" or not new_active)
            and auth.active_ceo_count(store, u["entity_id"], excluding=name) == 0
        ):
            raise HTTPException(400, "활동 중인 대표가 한 명도 없게 될 수 있어 바꿀 수 없습니다.")
        r = ctx.auth_call(auth.update_user, store, name, role=b.role, active=b.active, now=ctx.now(), actor=u["username"])
        return r["after"]

    @router.post("/users/{name}/reset-password")
    async def users_reset(name: str, b: TempPwIn, u=Depends(user)):
        ctx.need(u, "manage_users")
        _target(name, u)
        if name == u["username"]:
            raise HTTPException(400, "본인 비밀번호는 '내 비밀번호'에서 바꾸세요.")
        temp = b.temp_password or auth.generate_temp_password()
        ctx.auth_call(auth.reset_password, store, name, temp, ctx.now(), True, u["username"], False)
        return {"username": name, "temp_password": temp}

    # ---- Rent3 로그인 연동 (token_verifier 가 있을 때만) ----
    def _require_sso() -> None:
        if ctx.token_verifier is None:
            raise HTTPException(404, "Rent3 로그인 연동이 꺼져 있습니다.")

    @router.post("/sso/exchange")
    async def sso_exchange(authorization: str = Header(default="")):
        """Authorization: Bearer <Rent3 토큰> -> 법인 앱 세션 토큰. 이후는 일반 로그인과 같다."""
        _require_sso()
        try:
            tok = sso.exchange(store, authorization[7:] if authorization.startswith("Bearer ") else "", ctx.now(), ctx.token_verifier)
        except auth.AuthError as e:
            raise HTTPException(403, str(e))
        return {"token": tok, "must_change": False}

    @router.get("/sso/links")
    async def sso_links(u=Depends(user)):
        ctx.need(u, "manage_users")
        _require_sso()
        return sso.links(store, u["entity_id"])

    @router.post("/sso/links")
    async def sso_link(b: SsoLinkIn, u=Depends(user)):
        ctx.need(u, "manage_users")
        _require_sso()
        ctx.auth_call(sso.link, store, u["entity_id"], b.rent3_user, b.username, u["username"], ctx.now())
        return {"ok": True}

    @router.post("/sso/links/delete")
    async def sso_unlink(b: SsoUnlinkIn, u=Depends(user)):
        ctx.need(u, "manage_users")
        _require_sso()
        ctx.auth_call(sso.unlink, store, u["entity_id"], b.rent3_user, u["username"], ctx.now())
        return {"ok": True}

    @router.get("/audit")
    async def audit_(u=Depends(user)):
        ctx.need(u, "view_audit")
        v = audit.verify(store, u["entity_id"])
        return {"verify": v, "entries": audit.entries(store, u["entity_id"])[-200:][::-1]}
