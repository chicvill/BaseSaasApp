"""Rent3 Corp API. 모든 요청은 로그인 토큰(Authorization: Bearer)이 필요하고, 사용자는 자기 법인의 데이터만 본다.
현장 관리인은 금액이 가려진다(설정으로 허용 가능). 쓰기 행위는 감사 로그에 남는다."""
import json
import os
import re
import sqlite3
import tempfile
from datetime import date, datetime
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse
from pydantic import BaseModel

from corp_core import approvals as ap, audit, auth, billing, entry, rent3_sync, reports, sso, taxrules

WEB = Path(__file__).resolve().parents[1] / "web" / "index.html"


class LoginIn(BaseModel):
    username: str
    password: str


class ApprovalIn(BaseModel):
    kind: str
    title: str
    amount: int
    resolution_id: Optional[int] = None


class PasswordIn(BaseModel):
    current: str
    new: str


class UserCreateIn(BaseModel):
    username: str
    role: str
    temp_password: Optional[str] = None      # 비우면 서버가 임시 비밀번호를 만들어 한 번만 보여준다


class UserUpdateIn(BaseModel):
    role: Optional[str] = None
    active: Optional[bool] = None


class TempPwIn(BaseModel):
    temp_password: Optional[str] = None


USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,29}$")
MUST_CHANGE_OK = ("/me", "/password", "/logout")      # 비밀번호를 바꾸기 전에도 허용되는 경로


class ReasonIn(BaseModel):
    reason: str = ""


class PaymentIn(BaseModel):
    contract_id: str
    billing_month: str
    paid_date: str
    rent: int = 0
    maintenance: int = 0
    vat: int = 0
    allow_duplicate: bool = False


class ExpenseIn(BaseModel):
    expense_date: str
    category: str
    title: str
    amount: int
    vendor: str = ""
    evidence_type: str = "TAX_INVOICE"
    vendor_tax_type: str = "GENERAL"
    usage_scope: str = "COMMON"
    reference_only: bool = False
    approval_id: Optional[int] = None


class AttachIn(BaseModel):
    filename: str
    content_b64: str


class AssetIn(BaseModel):
    name: str
    kind: str
    acquired_on: str
    cost: int
    life_years: Optional[int] = None


class DisposeIn(BaseModel):
    disposed_on: str


class SsoLinkIn(BaseModel):
    rent3_user: str
    username: str


class SsoUnlinkIn(BaseModel):
    rent3_user: str


class IssuedIn(BaseModel):
    contract_id: str
    ym: str
    nts_no: str
    issued_date: str


def create_router(store, rules=None, manager_sees_amount: bool = False, now_fn=None, attach_dir=None, token_verifier=None, rent3_pool=None) -> APIRouter:
    """API 라우터(경로는 접두어 없이 /login, /me …). 단독 실행은 /api, Rent3 게이트웨이에서는 /api/rent3_corp 접두어로 마운트한다.
    token_verifier: Rent3 토큰 검증 함수(core.auth.verify_token). 주면 /sso/* 가 열린다. 없으면 SSO 는 꺼진 상태(404).
    rent3_pool: 가져올 Rent3 데이터 폴더. 없으면 환경변수 RENT3_CORP_POOL. 둘 다 없으면 가져오기는 꺼진 상태다."""
    router = APIRouter()
    rules = rules or taxrules.load_rules()
    attach_dir = Path(attach_dir or "data/attachments")
    pool_dir = rent3_pool or os.environ.get("RENT3_CORP_POOL") or ""
    now = now_fn or (lambda: datetime.now().replace(microsecond=0).isoformat())

    def user(request: Request, authorization: str = Header(default="")) -> Dict[str, Any]:
        tok = authorization[7:] if authorization.startswith("Bearer ") else ""
        u = auth.whoami(store, tok, now())
        if not u:
            raise HTTPException(401, "로그인이 필요합니다.")
        if u["must_change"] and not request.url.path.endswith(MUST_CHANGE_OK):
            raise HTTPException(403, "임시 비밀번호입니다. 먼저 비밀번호를 바꿔 주세요.")
        return u

    def need(u, perm):
        if not ap.can(u["role"], perm, manager_sees_amount):
            raise HTTPException(403, f"{u['role']} 은(는) 이 작업 권한이 없습니다.")

    def mask(u, d: Dict[str, Any], keys) -> Dict[str, Any]:
        if ap.can(u["role"], "view_amount", manager_sees_amount):
            return d
        return {k: (None if k in keys else v) for k, v in d.items()}

    @router.get("/health")
    async def health():
        return {"ok": True}          # 데이터 없음, 로그인 불필요(서비스 확인용)

    @router.post("/login")
    async def login(b: LoginIn):
        try:
            tok = auth.login(store, b.username, b.password, now())
            return {"token": tok, "must_change": bool(auth.whoami(store, tok, now())["must_change"])}
        except auth.AuthError as e:
            raise HTTPException(401, str(e))

    @router.post("/logout")
    async def logout(authorization: str = Header(default=""), u=Depends(user)):
        auth.logout(store, authorization[7:]); return {"ok": True}

    @router.get("/me")
    async def me(u=Depends(user)):
        e = store.get_entity(u["entity_id"])
        return {**u, "entity_name": e["name"], "sso": token_verifier is not None, "can": {p: ap.can(u["role"], p, manager_sees_amount) for p in ("view_amount", "draft", "approve", "confirm", "download", "view_audit", "enter", "manage_users")}}

    @router.post("/password")
    async def change_pw(b: PasswordIn, authorization: str = Header(default=""), u=Depends(user)):
        try:
            auth.change_password(store, u["username"], b.current, b.new, now(), keep_token=authorization[7:])
        except auth.AuthError as e:
            raise HTTPException(400, str(e))
        return {"ok": True}

    # ---- Rent3 가져오기 ----
    @router.get("/rent3")
    async def rent3_status(u=Depends(user)):
        need(u, "enter")
        last = store.db.execute("SELECT id, as_of, summary_json FROM import_runs WHERE entity_id=? ORDER BY id DESC LIMIT 1", (u["entity_id"],)).fetchone()
        issues = [json.loads(r["detail_json"]) for r in store.issues(last["id"])] if last else []
        return {"enabled": bool(pool_dir), "branch": store.get_entity(u["entity_id"])["source_ref"] or "",
                "last": {"as_of": last["as_of"], "summary": json.loads(last["summary_json"] or "{}"), "issues": issues[:100]} if last else None}

    @router.post("/rent3/import")
    async def rent3_import(u=Depends(user)):
        need(u, "enter")
        if not pool_dir:
            raise HTTPException(404, "Rent3 데이터 폴더가 설정되지 않았습니다(RENT3_CORP_POOL).")
        try:
            return rent3_sync.sync(store, u["entity_id"], pool_dir, u["username"], now())
        except ValueError as e:
            raise HTTPException(400, str(e))

    # ---- 사용자 관리 (대표 전용, 자기 법인 사용자만) ----
    def _target(name: str, u):
        r = store.db.execute("SELECT * FROM users WHERE username=? AND entity_id=?", (name, u["entity_id"])).fetchone()
        if r is None:
            raise HTTPException(404, "사용자를 찾을 수 없습니다.")
        return r

    def _auth_call(fn, *a, **k):
        try:
            return fn(*a, **k)
        except auth.AuthError as e:
            raise HTTPException(400, str(e))

    @router.get("/users")
    async def users_list(u=Depends(user)):
        need(u, "manage_users")
        return [dict(r) for r in store.db.execute("SELECT username, role, active, must_change FROM users WHERE entity_id=? ORDER BY username", (u["entity_id"],))]

    # ---- Rent3 로그인 연동 (token_verifier 가 있을 때만) ----
    @router.post("/sso/exchange")
    async def sso_exchange(authorization: str = Header(default="")):
        """Authorization: Bearer <Rent3 토큰> → 법인 앱 세션 토큰. 이후는 일반 로그인과 같다."""
        if token_verifier is None:
            raise HTTPException(404, "Rent3 로그인 연동이 꺼져 있습니다.")
        try:
            tok = sso.exchange(store, authorization[7:] if authorization.startswith("Bearer ") else "", now(), token_verifier)
        except auth.AuthError as e:
            raise HTTPException(403, str(e))
        return {"token": tok, "must_change": False}

    @router.get("/sso/links")
    async def sso_links(u=Depends(user)):
        need(u, "manage_users")
        if token_verifier is None:
            raise HTTPException(404, "Rent3 로그인 연동이 꺼져 있습니다.")
        return sso.links(store, u["entity_id"])

    @router.post("/sso/links")
    async def sso_link(b: SsoLinkIn, u=Depends(user)):
        need(u, "manage_users")
        if token_verifier is None:
            raise HTTPException(404, "Rent3 로그인 연동이 꺼져 있습니다.")
        _auth_call(sso.link, store, u["entity_id"], b.rent3_user, b.username, u["username"], now())
        return {"ok": True}

    @router.post("/sso/links/delete")
    async def sso_unlink(b: SsoUnlinkIn, u=Depends(user)):
        need(u, "manage_users")
        if token_verifier is None:
            raise HTTPException(404, "Rent3 로그인 연동이 꺼져 있습니다.")
        _auth_call(sso.unlink, store, u["entity_id"], b.rent3_user, u["username"], now())
        return {"ok": True}

    @router.post("/users")
    async def users_create(b: UserCreateIn, u=Depends(user)):
        need(u, "manage_users")
        name = (b.username or "").strip().lower()
        if not USERNAME_RE.match(name):
            raise HTTPException(400, "아이디는 영문 소문자·숫자·._- 로 3~30자여야 합니다(예: kim).")
        if b.role not in ap.ROLES:
            raise HTTPException(400, f"알 수 없는 역할: {b.role}")
        temp = b.temp_password or auth.generate_temp_password()
        try:
            _auth_call(auth.create_user, store, name, u["entity_id"], b.role, temp, True, u["username"], now())
        except sqlite3.IntegrityError:
            raise HTTPException(400, "이미 있는 아이디입니다.")
        return {"username": name, "role": b.role, "temp_password": temp}

    @router.post("/users/{name}/update")
    async def users_update(name: str, b: UserUpdateIn, u=Depends(user)):
        need(u, "manage_users")
        t = _target(name, u)
        if name == u["username"]:
            raise HTTPException(400, "본인의 역할·사용 여부는 바꿀 수 없습니다(다른 대표가 바꿔야 합니다).")
        new_role = b.role or t["role"]
        new_active = t["active"] if b.active is None else int(b.active)
        if t["role"] == "대표" and t["active"] and (new_role != "대표" or not new_active) and auth.active_ceo_count(store, u["entity_id"], excluding=name) == 0:
            raise HTTPException(400, "활동 중인 대표가 한 명도 없게 될 수 있어 바꿀 수 없습니다.")
        r = _auth_call(auth.update_user, store, name, role=b.role, active=b.active, now=now(), actor=u["username"])
        return r["after"]

    @router.post("/users/{name}/reset-password")
    async def users_reset(name: str, b: TempPwIn, u=Depends(user)):
        need(u, "manage_users")
        _target(name, u)
        if name == u["username"]:
            raise HTTPException(400, "본인 비밀번호는 '내 비밀번호'에서 바꾸세요.")
        temp = b.temp_password or auth.generate_temp_password()
        _auth_call(auth.reset_password, store, name, temp, now(), True, u["username"], False)
        return {"username": name, "temp_password": temp}

    @router.get("/dashboard")
    async def dashboard(u=Depends(user)):
        eid, today = u["entity_id"], date.fromisoformat(now()[:10])
        ag = reports.aging(store, eid, today, rules)
        vc = reports.vacancy(store, eid, today)
        inv = {r["status"]: r["c"] for r in store.db.execute("SELECT status, COUNT(*) c FROM invoices WHERE entity_id=? GROUP BY status", (eid,))}
        out = {"unpaid_total": ag["total"], "no_payment_records": len(ag["excluded_no_payment_records"]), "vacant": len(vc["vacant"]), "occupied": len(vc["occupied"]),
               "invoices": inv, "pending_approvals": len(ap.pending_for(store, eid, u["role"], u["username"])), "audit_ok": audit.verify(store, eid)["ok"]}
        return mask(u, out, {"unpaid_total"})

    @router.get("/ledger")
    async def ledger(u=Depends(user)):
        eid, today = u["entity_id"], date.fromisoformat(now()[:10])
        out = []
        for c in store.rows("contracts", eid):
            if c["status"] in ("TERMINATED", "CANCELLED") and not c["moved_out_date"]:
                continue
            L = billing.ledger_for_contract(store, eid, c["source_id"], today.strftime("%Y-%m"), today, rules)
            out.append(mask(u, {"contract_id": c["source_id"], "unit_no": c["unit_no"], "tenant": c["tenant_name"], "total_due": L["total_due"], "total_paid": L["total_paid"],
                                "total_unpaid": L["total_unpaid"], "oldest_unpaid_ym": L["oldest_unpaid_ym"], "no_payment_records": L["no_payment_records"]},
                            {"total_due", "total_paid", "total_unpaid"}))
        return out

    @router.get("/invoices")
    async def invoices_(u=Depends(user)):
        need(u, "view_amount")
        return [dict(r) for r in store.db.execute("SELECT id,contract_source_id,ym,write_date,issue_deadline,supply_amount,tax_amount,total_amount,buyer_name,status,reasons_json,changed_after_issue FROM invoices WHERE entity_id=? ORDER BY ym DESC, contract_source_id", (u["entity_id"],))]

    @router.get("/expenses")
    async def expenses_(u=Depends(user)):
        need(u, "view_amount")
        return [dict(r) for r in store.db.execute("SELECT source_id,expense_date,category,title,amount,vendor,evidence_type FROM expenses WHERE entity_id=? ORDER BY expense_date DESC LIMIT 300", (u["entity_id"],))]

    @router.get("/assets")
    async def assets_(u=Depends(user)):
        need(u, "view_amount")
        from corp_core import assets as A
        return A.ledger(store, u["entity_id"], f"{date.fromisoformat(now()[:10]).year}-12")

    @router.get("/governance")
    async def governance(u=Depends(user)):
        need(u, "view_amount")
        eid = u["entity_id"]
        e = dict(store.get_entity(eid))
        return {"entity": {k: e[k] for k in ("name", "capital", "authorized_shares", "par_value", "initial_shares", "shareholder_approval_threshold")},
                "shareholders": [dict(r) for r in store.rows("shareholders", eid)], "directors": [dict(r) for r in store.rows("directors", eid)],
                "resolutions": [dict(r) for r in store.rows("resolutions", eid)]}

    @router.get("/reports/pnl")
    async def pnl(year: Optional[int] = None, u=Depends(user)):
        need(u, "view_amount")
        y = year or date.fromisoformat(now()[:10]).year
        return reports.pnl(store, u["entity_id"], f"{y}-01", f"{y}-12", rules)

    @router.get("/reports/aging")
    async def aging_(u=Depends(user)):
        need(u, "view_amount")
        return reports.aging(store, u["entity_id"], date.fromisoformat(now()[:10]), rules)

    @router.get("/approvals")
    async def approvals_list(u=Depends(user)):
        rows = [dict(r) for r in store.db.execute("SELECT * FROM approvals WHERE entity_id=? ORDER BY id DESC", (u["entity_id"],))]
        return [mask(u, r, {"amount"}) for r in rows]

    def _own(aid, u):
        r = store.db.execute("SELECT entity_id FROM approvals WHERE id=?", (aid,)).fetchone()
        if not r or r["entity_id"] != u["entity_id"]:
            raise HTTPException(404, "결재 건 없음")

    def _do(fn, *a, **k):
        try:
            return fn(*a, **k)
        except (ap.ApprovalError, ValueError) as e:
            raise HTTPException(400, str(e))

    @router.post("/approvals")
    async def approvals_create(b: ApprovalIn, u=Depends(user)):
        aid = _do(ap.create, store, u["entity_id"], b.kind, b.title, b.amount, u["username"], u["role"], now(), resolution_id=b.resolution_id)
        return {"id": aid}

    @router.post("/approvals/{aid}/request")
    async def a_request(aid: int, u=Depends(user)):
        _own(aid, u); return {"status": _do(ap.request, store, aid, u["username"], u["role"], now())}

    @router.post("/approvals/{aid}/approve")
    async def a_approve(aid: int, u=Depends(user)):
        _own(aid, u); return {"status": _do(ap.approve, store, aid, u["username"], u["role"], now())}

    @router.post("/approvals/{aid}/reject")
    async def a_reject(aid: int, b: ReasonIn, u=Depends(user)):
        _own(aid, u); _do(ap.reject, store, aid, u["username"], u["role"], now(), b.reason); return {"status": "REJECTED"}

    @router.post("/approvals/{aid}/confirm")
    async def a_confirm(aid: int, u=Depends(user)):
        _own(aid, u); _do(ap.confirm, store, aid, u["username"], u["role"], now()); return {"status": "CONFIRMED"}

    def _entry(fn, *a, **k):
        try:
            return fn(*a, **k)
        except (entry.EntryError, ap.ApprovalError) as e:
            raise HTTPException(400, str(e))

    def _today():
        return date.fromisoformat(now()[:10])

    @router.get("/contracts")
    async def contracts_(u=Depends(user)):
        return [{"id": r["source_id"], "unit_no": r["unit_no"], "tenant": r["tenant_name"], "status": r["status"]} for r in store.rows("contracts", u["entity_id"])]

    @router.post("/payments")
    async def pay_add(b: PaymentIn, u=Depends(user)):
        return {"id": _entry(entry.record_payment, store, u["entity_id"], b.contract_id, b.billing_month, b.paid_date, b.rent, b.maintenance, b.vat,
                             u["username"], u["role"], now(), _today(), b.allow_duplicate)}

    @router.get("/payments")
    async def pay_list(u=Depends(user)):
        need(u, "view_amount")
        return [dict(r) for r in store.db.execute("SELECT source_id,contract_source_id,unit_no,billing_month,paid_date,total_amount FROM payments WHERE entity_id=? ORDER BY paid_date DESC LIMIT 300", (u["entity_id"],))]

    @router.post("/payments/void")
    async def pay_void(sid: str, b: ReasonIn, u=Depends(user)):
        _entry(entry.void_payment, store, u["entity_id"], sid, b.reason, u["username"], u["role"], now()); return {"ok": True}

    @router.post("/expenses")
    async def exp_add(b: ExpenseIn, u=Depends(user)):
        return _entry(entry.add_expense, store, u["entity_id"], b.expense_date, b.category, b.title, b.amount, b.vendor, b.evidence_type, u["username"], u["role"],
                      now(), _today(), vendor_tax_type=b.vendor_tax_type, usage_scope=b.usage_scope, reference_only=b.reference_only, approval_id=b.approval_id)

    @router.post("/expenses/attachment")
    async def exp_attach(sid: str, b: AttachIn, u=Depends(user)):
        return {"result": _entry(entry.add_attachment, store, u["entity_id"], sid, b.filename, b.content_b64, attach_dir, u["username"], u["role"], now())}

    @router.post("/assets")
    async def asset_add(b: AssetIn, u=Depends(user)):
        return {"id": _entry(entry.add_asset, store, u["entity_id"], b.name, b.kind, b.acquired_on, b.cost, rules, u["username"], u["role"], now(), _today(), b.life_years)}

    @router.post("/assets/dispose")
    async def asset_dispose(sid: str, b: DisposeIn, u=Depends(user)):
        _entry(entry.dispose_asset, store, u["entity_id"], sid, b.disposed_on, u["username"], u["role"], now()); return {"ok": True}

    @router.post("/invoices/mark-issued")
    async def inv_issued(b: IssuedIn, u=Depends(user)):
        _entry(entry.mark_invoice_issued, store, u["entity_id"], b.contract_id, b.ym, b.nts_no, b.issued_date, u["username"], u["role"], now()); return {"ok": True}

    @router.get("/audit")
    async def audit_(u=Depends(user)):
        need(u, "view_audit")
        v = audit.verify(store, u["entity_id"])
        return {"verify": v, "entries": audit.entries(store, u["entity_id"])[-200:][::-1]}

    @router.get("/package")
    async def package(start: str, end: str, u=Depends(user)):
        need(u, "download")
        d = tempfile.mkdtemp()
        p = str(Path(d) / f"accountant_{start}_{end}.zip")
        reports.accountant_package(store, u["entity_id"], start, end, date.fromisoformat(now()[:10]), rules, p, u["username"], now())
        return FileResponse(p, media_type="application/zip", filename=Path(p).name)

    return router


def create_app(store, rules=None, manager_sees_amount: bool = False, now_fn=None, attach_dir=None, token_verifier=None, rent3_pool=None) -> FastAPI:
    """단독 실행용: 라우터를 /api 에 붙이고 화면(/)을 서빙한다."""
    app = FastAPI(title="Rent3 Corp", docs_url=None, redoc_url=None)
    app.include_router(create_router(store, rules, manager_sees_amount, now_fn, attach_dir, token_verifier, rent3_pool), prefix="/api")

    @app.get("/", response_class=HTMLResponse)
    async def index():
        return WEB.read_text(encoding="utf-8")

    return app
