"""
apps/equip_rent/equip_lessee/api.py — 건설사 콘솔 API (건설사 토큰 전용).
"""
from __future__ import annotations

from datetime import date
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from core.errors import Conflict, Forbidden, Mismatch
from apps.equip_rent._equip_core import (CHECK_ITEMS, EquipBill, EquipContract, IDLE_REASONS, OperationLog, Principal,
                                         WorkSite, lessee_only, now_iso)
from apps.equip_rent._equip_core import billing
from apps.equip_rent._equip_core.cosign import MAX_PHOTOS, decode_data_url, store_image
from apps.equip_rent._equip_core.web import contract_view, contracts_for, files_router

router = APIRouter(dependencies=[Depends(lessee_only)])


def _mine(cid: str, p: Principal) -> EquipContract:
    c = EquipContract.must(cid)
    if c.lessee_id != p.company_id:
        raise Forbidden("자사 계약이 아닙니다.")
    return c


@router.get("/dashboard")
def dashboard(ym: str = "", p: Principal = Depends(lessee_only)):
    ym = ym or date.today().strftime("%Y-%m")
    sites = WorkSite.find(lessee_id=p.company_id)
    contracts = contracts_for("lessee_id", p.company_id)
    led = billing.ledger(lessee_id=p.company_id)
    by_site = []
    for s in sites:
        cs = [c for c in contracts if c["site_id"] == s.id]
        by_site.append({**s.model_dump(mode="json"), "contracts": cs,
                        "active": sum(c["status"] == "ACTIVE" for c in cs)})
    return {"success": True, "company": p.company().public(), "ym": ym, "sites": by_site,
            "active_equipment": sum(c["status"] == "ACTIVE" for c in contracts),
            "estimate": estimate(ym, p)["estimate"], "totals": led["totals"], "alerts": led["alerts"]}


# ── 현장 ──
class SiteIn(BaseModel):
    site_name: str
    site_address: str
    prime_contractor: str = ""
    payment_guarantee_no: str = ""
    guarantee_issuer: str = ""


@router.get("/sites")
def list_sites(p: Principal = Depends(lessee_only)):
    return {"success": True, "items": [s.model_dump(mode="json") for s in WorkSite.find(lessee_id=p.company_id)]}


@router.post("/sites")
def add_site(body: SiteIn, p: Principal = Depends(lessee_only)):
    s = WorkSite(lessee_id=p.company_id, **body.model_dump()).validate_fields().save()
    return {"success": True, "message": f"현장 '{s.site_name}' 이(가) 등록되었습니다.", "item": s.model_dump(mode="json")}


@router.put("/sites/{sid}")
def edit_site(sid: str, body: SiteIn, p: Principal = Depends(lessee_only)):
    s = WorkSite.must(sid)
    if s.lessee_id != p.company_id:
        raise Forbidden("자사 현장이 아닙니다.")
    s = WorkSite(**{**s.model_dump(), **body.model_dump()}).validate_fields().save()
    return {"success": True, "message": "현장 정보가 저장되었습니다.", "item": s.model_dump(mode="json")}


# ── 계약 · 가동일지 ──
@router.get("/contracts")
def list_contracts(site_id: str = "", status: str = "", p: Principal = Depends(lessee_only)):
    return {"success": True, "items": contracts_for("lessee_id", p.company_id, site_id=site_id, status=status)}


@router.get("/contracts/{cid}")
def contract_detail(cid: str, p: Principal = Depends(lessee_only)):
    return {"success": True, "item": contract_view(_mine(cid, p), with_logs=True), "check_items": list(CHECK_ITEMS),
            "idle_reasons": [r for r in IDLE_REASONS if r]}


class LogIn(BaseModel):
    work_date: str
    hours_worked: float
    overtime_hours: float = 0.0
    idle_reason: str = ""
    memo: str = ""


def _locked(c: EquipContract, work_date: str) -> None:
    b = EquipBill.first(contract_id=c.id, ym=work_date[:7])
    if b and b.tax_invoice_exported_at:
        raise Conflict(f"{work_date[:7]} 청구분은 세금계산서가 이미 발행되어 가동일지를 바꿀 수 없습니다.",
                       hint="임대사에 수정세금계산서 발행을 요청해 주세요.")


@router.post("/contracts/{cid}/logs")
def add_log(cid: str, body: LogIn, p: Principal = Depends(lessee_only)):
    c = _mine(cid, p)
    if c.status == "ENDED":
        raise Conflict("종료된 계약에는 가동일지를 추가할 수 없습니다.")
    _locked(c, body.work_date)
    o = OperationLog(contract_id=c.id, site_mgr_ok=True, **body.model_dump()).validate_fields(c).save()
    return {"success": True, "message": f"{o.work_date} 가동일지 {o.hours_worked}h (초과 {o.overtime_hours}h) 기록", "item": o.model_dump(mode="json")}


@router.put("/logs/{oid}")
def edit_log(oid: str, body: LogIn, p: Principal = Depends(lessee_only)):
    o = OperationLog.must(oid)
    c = _mine(o.contract_id, p)
    _locked(c, o.work_date)
    _locked(c, body.work_date)
    o = OperationLog(**{**o.model_dump(), **body.model_dump(), "operator_ok": False}).validate_fields(c).save()
    return {"success": True, "message": "가동일지를 수정했습니다. 기사 확인이 다시 필요합니다.", "item": o.model_dump(mode="json")}


@router.delete("/logs/{oid}")
def delete_log(oid: str, p: Principal = Depends(lessee_only)):
    o = OperationLog.must(oid)
    c = _mine(o.contract_id, p)
    _locked(c, o.work_date)
    o.delete()
    return {"success": True, "message": "가동일지를 삭제했습니다."}


# ── 반납 정산 ──
class ReturnIn(BaseModel):
    return_hour_meter: float
    checklist: Dict[str, Any] = {}
    note: str = ""


class PhotoIn(BaseModel):
    data_url: str
    label: str = ""


@router.post("/contracts/{cid}/return/photo")
def return_photo(cid: str, body: PhotoIn, p: Principal = Depends(lessee_only)):
    c = _mine(cid, p)
    if c.status == "ENDED":
        raise Conflict("이미 반납이 확인된 계약입니다.")
    if len(c.return_photos) >= MAX_PHOTOS:
        raise Conflict(f"반납 사진은 최대 {MAX_PHOTOS}장까지 봉인할 수 있습니다.")
    raw, ext = decode_data_url(body.data_url)
    meta = store_image(raw, ext)
    if any(x["sha256"] == meta["sha256"] for x in c.return_photos):
        raise Conflict("같은 사진이 이미 봉인되어 있습니다.")
    if any(x["sha256"] == meta["sha256"] for x in c.dispatch_photos):
        raise Mismatch("출고 전 사진과 동일한 파일입니다.", hint="반납 시점에 새로 촬영한 사진을 올려 주세요.")
    meta.update(label=body.label[:40], by="lessee")
    c.return_photos.append(meta)
    c.save()
    return {"success": True, "message": f"반납 사진 SHA-256 봉인 ({meta['sha256'][:12]}…)", "photo": meta}


@router.post("/contracts/{cid}/return")
def request_return(cid: str, body: ReturnIn, p: Principal = Depends(lessee_only)):
    c = _mine(cid, p)
    if c.status != "ACTIVE":
        raise Conflict("진행 중(ACTIVE) 계약만 반납 요청할 수 있습니다.")
    if not c.return_photos:
        raise Mismatch("반납 사진을 1장 이상 봉인해 주세요.", hint="출고 전 사진과 같은 부위(외관·유압·와이어·계기판)를 촬영하면 비교가 쉽습니다.")
    if body.return_hour_meter < c.dispatch_hour_meter:
        raise Mismatch("반납 가동시간계 값이 출고 시보다 작습니다.", hint=f"출고 시 {c.dispatch_hour_meter}h")
    c.return_hour_meter = body.return_hour_meter
    c.return_checklist = {k: v for k, v in body.checklist.items() if k in CHECK_ITEMS}
    c.return_note = body.note[:500]
    c.status = "RETURN_PENDING"
    c.return_requested_at = now_iso()
    c.save()
    return {"success": True, "message": "반납 요청이 접수되었습니다. 임대사가 사진 비교 후 반납을 확인합니다.",
            "item": contract_view(c), "compare": compare(cid, p)["compare"]}


@router.get("/contracts/{cid}/compare")
def compare(cid: str, p: Principal = Depends(lessee_only)):
    c = _mine(cid, p)
    rows = []
    for k in CHECK_ITEMS:
        before = c.dispatch_checklist.get(k) or {}
        after = c.return_checklist.get(k) or {}
        rows.append({"item": k, "dispatch": before, "return": after,
                     "changed": bool(before) and bool(after) and before.get("ok") != after.get("ok")})
    return {"success": True, "compare": {
        "rows": rows, "dispatch_photos": c.dispatch_photos, "return_photos": c.return_photos,
        "dispatch_hour_meter": c.dispatch_hour_meter, "return_hour_meter": c.return_hour_meter,
        "meter_hours_used": round(max(0.0, c.return_hour_meter - c.dispatch_hour_meter), 1) if c.return_hour_meter else None,
        "logged_hours": round(sum(o.hours_worked for o in OperationLog.find(contract_id=c.id)), 1)}}


# ── 정산 ──
@router.get("/estimate")
def estimate(ym: str, p: Principal = Depends(lessee_only)):
    """월 마감 전 미리보기: 저장하지 않고 현재 가동일지 기준 예상 청구액을 계산한다."""
    billing.month_bounds(ym)
    lines = []
    for c in EquipContract.find(lessee_id=p.company_id):
        b = billing.compute_bill(c, ym)
        if b is None:
            continue
        v = contract_view(c)
        lines.append({"contract_id": c.id, "site_id": c.site_id, "site_name": (v["site"] or {}).get("site_name", ""),
                      "lessor_name": v["lessor_name"], "equipment_name": (v["equipment"] or {}).get("equipment_name", ""),
                      "billing_unit": c.billing_unit, "work_days": b.work_days, "total_hours": b.total_hours,
                      "overtime_hours": b.overtime_hours, "supply_amount": b.supply_amount, "vat": b.vat, "total": b.total,
                      "detail": b.detail, "closed": bool(b.id)})
    return {"success": True, "estimate": {"ym": ym, "lines": lines, "supply_amount": sum(x["supply_amount"] for x in lines),
                                          "vat": sum(x["vat"] for x in lines), "total": sum(x["total"] for x in lines)}}


@router.get("/summary")
def summary(ym: str, lessor_id: Optional[str] = "", p: Principal = Depends(lessee_only)):
    return {"success": True, "summary": billing.company_summary(p.company_id, ym, lessor_id=lessor_id or "")}


@router.get("/ledger")
def ledger(p: Principal = Depends(lessee_only)):
    return {"success": True, **billing.ledger(lessee_id=p.company_id)}


# 봉인 사진 열람(<img> 태그용 ?t= 토큰)은 헤더 인증 라우터 밖에 둔다 — 파일 라우트가 자체적으로 토큰·당사자 여부를 검사한다.
api_router = APIRouter()
api_router.include_router(files_router())
api_router.include_router(router)
