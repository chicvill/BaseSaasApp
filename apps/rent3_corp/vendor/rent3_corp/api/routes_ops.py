"""Rent3 Corp 업무·대시보드·보고서·결재·직접 입력·세무사 패키지 라우트."""
import shutil
import tempfile
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from corp_core import approvals as ap, assets, audit, billing, entry, reports

from .deps import ApiCtx
from .schemas import ApprovalIn, AssetIn, AttachIn, DisposeIn, ExpenseIn, IssuedIn, PaymentIn, ReasonIn


def register_ops_routes(router: APIRouter, ctx: ApiCtx) -> None:
    user = ctx.user_dep()
    store = ctx.store
    rules = ctx.rules

    @router.get("/dashboard")
    async def dashboard(u=Depends(user)):
        eid, today = u["entity_id"], ctx.today()
        ag = reports.aging(store, eid, today, rules)
        vc = reports.vacancy(store, eid, today)
        inv = {
            r["status"]: r["c"]
            for r in store.db.execute("SELECT status, COUNT(*) c FROM invoices WHERE entity_id=? GROUP BY status", (eid,))
        }
        out = {
            "unpaid_total": ag["total"],
            "no_payment_records": len(ag["excluded_no_payment_records"]),
            "vacant": len(vc["vacant"]),
            "occupied": len(vc["occupied"]),
            "invoices": inv,
            "pending_approvals": len(ap.pending_for(store, eid, u["role"], u["username"])),
            "audit_ok": audit.verify(store, eid)["ok"],
        }
        return ctx.mask(u, out, {"unpaid_total"})

    @router.get("/ledger")
    async def ledger(u=Depends(user)):
        eid, today = u["entity_id"], ctx.today()
        out = []
        for c, L, _ in billing.iter_ledgers(store, eid, today.strftime("%Y-%m"), today, rules):
            out.append(ctx.mask(
                u,
                {
                    "contract_id": c["contract_id"],
                    "unit_no": c["unit_no"],
                    "tenant": c["tenant_name"],
                    "total_due": L["total_due"],
                    "total_paid": L["total_paid"],
                    "total_unpaid": L["total_unpaid"],
                    "oldest_unpaid_ym": L["oldest_unpaid_ym"],
                    "no_payment_records": L["no_payment_records"],
                },
                {"total_due", "total_paid", "total_unpaid"},
            ))
        return out

    @router.get("/invoices")
    async def invoices_(u=Depends(user)):
        ctx.need(u, "view_amount")
        return [
            dict(r)
            for r in store.db.execute(
                "SELECT id,contract_source_id,ym,write_date,issue_deadline,supply_amount,tax_amount,total_amount,"
                "buyer_name,status,reasons_json,changed_after_issue FROM invoices WHERE entity_id=? ORDER BY ym DESC, contract_source_id",
                (u["entity_id"],),
            )
        ]

    @router.get("/expenses")
    async def expenses_(u=Depends(user)):
        ctx.need(u, "view_amount")
        return [
            dict(r)
            for r in store.db.execute(
                "SELECT source_id,expense_date,category,title,amount,vendor,evidence_type FROM expenses "
                "WHERE entity_id=? ORDER BY expense_date DESC LIMIT 300",
                (u["entity_id"],),
            )
        ]

    @router.get("/assets")
    async def assets_(u=Depends(user)):
        ctx.need(u, "view_amount")
        return assets.ledger(store, u["entity_id"], f"{ctx.today().year}-12")

    @router.get("/governance")
    async def governance(u=Depends(user)):
        ctx.need(u, "view_amount")
        eid = u["entity_id"]
        e = dict(store.get_entity(eid))
        return {
            "entity": {k: e[k] for k in ("name", "capital", "authorized_shares", "par_value", "initial_shares", "shareholder_approval_threshold")},
            "shareholders": [dict(r) for r in store.rows("shareholders", eid)],
            "directors": [dict(r) for r in store.rows("directors", eid)],
            "resolutions": [dict(r) for r in store.rows("resolutions", eid)],
        }

    @router.get("/reports/pnl")
    async def pnl(year: Optional[int] = None, u=Depends(user)):
        ctx.need(u, "view_amount")
        y = year or ctx.today().year
        return reports.pnl(store, u["entity_id"], f"{y}-01", f"{y}-12", rules)

    @router.get("/reports/aging")
    async def aging_(u=Depends(user)):
        ctx.need(u, "view_amount")
        return reports.aging(store, u["entity_id"], ctx.today(), rules)

    # ---- 결재 ----
    @router.get("/approvals")
    async def approvals_list(u=Depends(user)):
        rows = [dict(r) for r in store.db.execute("SELECT * FROM approvals WHERE entity_id=? ORDER BY id DESC", (u["entity_id"],))]
        return [ctx.mask(u, r, {"amount"}) for r in rows]

    def _own(aid: int, u) -> None:
        r = store.db.execute("SELECT entity_id FROM approvals WHERE id=?", (aid,)).fetchone()
        if not r or r["entity_id"] != u["entity_id"]:
            raise HTTPException(404, "결재 건 없음")

    @router.post("/approvals")
    async def approvals_create(b: ApprovalIn, u=Depends(user)):
        aid = ctx.approval_call(
            ap.create, store, u["entity_id"], b.kind, b.title, b.amount, u["username"], u["role"], ctx.now(), resolution_id=b.resolution_id
        )
        return {"id": aid}

    @router.post("/approvals/{aid}/request")
    async def a_request(aid: int, u=Depends(user)):
        _own(aid, u)
        return {"status": ctx.approval_call(ap.request, store, aid, u["username"], u["role"], ctx.now())}

    @router.post("/approvals/{aid}/approve")
    async def a_approve(aid: int, u=Depends(user)):
        _own(aid, u)
        return {"status": ctx.approval_call(ap.approve, store, aid, u["username"], u["role"], ctx.now())}

    @router.post("/approvals/{aid}/reject")
    async def a_reject(aid: int, b: ReasonIn, u=Depends(user)):
        _own(aid, u)
        ctx.approval_call(ap.reject, store, aid, u["username"], u["role"], ctx.now(), b.reason)
        return {"status": "REJECTED"}

    @router.post("/approvals/{aid}/confirm")
    async def a_confirm(aid: int, u=Depends(user)):
        _own(aid, u)
        ctx.approval_call(ap.confirm, store, aid, u["username"], u["role"], ctx.now())
        return {"status": "CONFIRMED"}

    # ---- 직접 입력 (수납·지출·자산·발행표시) ----
    @router.get("/contracts")
    async def contracts_(u=Depends(user)):
        return [{"id": r["source_id"], "unit_no": r["unit_no"], "tenant": r["tenant_name"], "status": r["status"]} for r in store.rows("contracts", u["entity_id"])]

    @router.post("/payments")
    async def pay_add(b: PaymentIn, u=Depends(user)):
        return {
            "id": ctx.entry_call(
                entry.record_payment,
                store, u["entity_id"], b.contract_id, b.billing_month, b.paid_date,
                b.rent, b.maintenance, b.vat, u["username"], u["role"], ctx.now(), ctx.today(), b.allow_duplicate,
            )
        }

    @router.get("/payments")
    async def pay_list(u=Depends(user)):
        ctx.need(u, "view_amount")
        return [
            dict(r)
            for r in store.db.execute(
                "SELECT source_id,contract_source_id,unit_no,billing_month,paid_date,total_amount FROM payments "
                "WHERE entity_id=? ORDER BY paid_date DESC LIMIT 300",
                (u["entity_id"],),
            )
        ]

    @router.post("/payments/void")
    async def pay_void(sid: str, b: ReasonIn, u=Depends(user)):
        ctx.entry_call(entry.void_payment, store, u["entity_id"], sid, b.reason, u["username"], u["role"], ctx.now())
        return {"ok": True}

    @router.post("/expenses")
    async def exp_add(b: ExpenseIn, u=Depends(user)):
        return ctx.entry_call(
            entry.add_expense,
            store, u["entity_id"], b.expense_date, b.category, b.title, b.amount, b.vendor, b.evidence_type,
            u["username"], u["role"], ctx.now(), ctx.today(),
            vendor_tax_type=b.vendor_tax_type, usage_scope=b.usage_scope, reference_only=b.reference_only, approval_id=b.approval_id,
        )

    @router.post("/expenses/attachment")
    async def exp_attach(sid: str, b: AttachIn, u=Depends(user)):
        return {"result": ctx.entry_call(entry.add_attachment, store, u["entity_id"], sid, b.filename, b.content_b64, ctx.attach_dir, u["username"], u["role"], ctx.now())}

    @router.post("/assets")
    async def asset_add(b: AssetIn, u=Depends(user)):
        return {"id": ctx.entry_call(entry.add_asset, store, u["entity_id"], b.name, b.kind, b.acquired_on, b.cost, rules, u["username"], u["role"], ctx.now(), ctx.today(), b.life_years)}

    @router.post("/assets/dispose")
    async def asset_dispose(sid: str, b: DisposeIn, u=Depends(user)):
        ctx.entry_call(entry.dispose_asset, store, u["entity_id"], sid, b.disposed_on, u["username"], u["role"], ctx.now())
        return {"ok": True}

    @router.post("/invoices/mark-issued")
    async def inv_issued(b: IssuedIn, u=Depends(user)):
        ctx.entry_call(entry.mark_invoice_issued, store, u["entity_id"], b.contract_id, b.ym, b.nts_no, b.issued_date, u["username"], u["role"], ctx.now())
        return {"ok": True}

    @router.get("/package")
    async def package(start: str, end: str, u=Depends(user)):
        ctx.need(u, "download")
        ps, pe = billing.parse_ym(start or ""), billing.parse_ym(end or "")
        if not ps or not pe or len(start) != 7 or len(end) != 7 or start > end:
            raise HTTPException(400, "기간 형식은 YYYY-MM 이어야 하며 시작월이 종료월보다 뒤일 수 없습니다.")
        d = tempfile.mkdtemp(prefix="rent3_corp_pkg_")
        p = str(Path(d) / f"accountant_{start}_{end}.zip")
        try:
            reports.accountant_package(store, u["entity_id"], start, end, ctx.today(), rules, p, u["username"], ctx.now())
        except Exception:
            shutil.rmtree(d, ignore_errors=True)
            raise
        return FileResponse(p, media_type="application/zip", filename=Path(p).name, background=BackgroundTask(shutil.rmtree, d, ignore_errors=True))
