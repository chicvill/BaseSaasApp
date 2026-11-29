"""
apps/equip_rent/equip_lessor/api.py — 임대사 콘솔 API (임대사 토큰 전용).
"""
from __future__ import annotations

from datetime import date
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel

from core.errors import Conflict, Forbidden, NotFound
from apps.equip_rent._equip_core import (EquipContract, EquipPayment, Equipment, LesseeCompany, OperationLog, Principal,
                                         WorkSite, lessor_only)
from apps.equip_rent._equip_core import billing
from apps.equip_rent._equip_core.cosign import decode_data_url, store_image
from apps.equip_rent._equip_core.models import EQUIP_PHOTO_DIR, MAX_EQUIP_PHOTOS
from apps.equip_rent._equip_core.web import contract_view, contracts_for, files_router

router = APIRouter(dependencies=[Depends(lessor_only)])

EDITABLE = ("equipment_type", "equipment_name", "reg_no", "model_spec", "tonnage", "region", "year_made", "inspection_until",
            "insurance_info", "registry", "rate_daily", "rate_monthly", "overtime_rate_hr", "std_hours_day", "std_hours_month",
            "cost_terms", "payment_guarantee_required", "payment_due_days", "custom_clauses", "published")


def _mine_eq(eid: str, p: Principal) -> Equipment:
    e = Equipment.must(eid)
    if e.lessor_id != p.company_id:
        raise Forbidden("자사 보유 장비가 아닙니다.")
    return e


def _mine_contract(cid: str, p: Principal) -> EquipContract:
    c = EquipContract.must(cid)
    if c.lessor_id != p.company_id:
        raise Forbidden("자사 계약이 아닙니다.")
    return c


@router.get("/dashboard")
def dashboard(p: Principal = Depends(lessor_only)):
    eqs = Equipment.find(lessor_id=p.company_id)
    led = billing.ledger(lessor_id=p.company_id)
    contracts = EquipContract.find(lessor_id=p.company_id)
    by_status: Dict[str, int] = {}
    for e in eqs:
        by_status[e.status] = by_status.get(e.status, 0) + 1
    warn = []
    today = date.today()
    for e in eqs:
        for label, ok, until in (("정기검사", e.inspection_valid(), e.inspection_until),
                                 ("의무보험", e.insurance_valid(), str(e.insurance_info.get("valid_until") or ""))):
            if not ok:
                warn.append(f"{e.equipment_name}({e.reg_no}) {label} 만료/미등록")
            elif until and (date.fromisoformat(until) - today).days <= 30:
                warn.append(f"{e.equipment_name}({e.reg_no}) {label} {until} 만료 예정 (30일 이내)")
    return {"success": True, "company": p.company().public(), "equipment_total": len(eqs), "by_status": by_status,
            "active_contracts": sum(c.status == "ACTIVE" for c in contracts),
            "return_pending": sum(c.status == "RETURN_PENDING" for c in contracts),
            "totals": led["totals"], "alerts": led["alerts"], "compliance_warnings": warn,
            "utilization_pct": round(by_status.get("DEPLOYED", 0) / len(eqs) * 100, 1) if eqs else 0.0}


@router.get("/equipment")
def list_equipment(p: Principal = Depends(lessor_only)):
    out = []
    for e in sorted(Equipment.find(lessor_id=p.company_id), key=lambda x: (x.equipment_type, x.equipment_name)):
        v = e.public_view()
        v["insurance_info"] = e.insurance_info
        c = next((c for c in EquipContract.find(equipment_id=e.id) if c.status != "ENDED"), None)
        v["current_contract"] = contract_view(c) if c else None
        out.append(v)
    return {"success": True, "items": out}


@router.post("/equipment")
def add_equipment(body: Dict[str, Any], p: Principal = Depends(lessor_only)):
    data = {k: v for k, v in body.items() if k in EDITABLE}
    e = Equipment(lessor_id=p.company_id, **data).validate_fields().save()
    return {"success": True, "message": f"{e.equipment_name} 장비가 등록되었습니다.", "item": e.public_view()}


@router.put("/equipment/{eid}")
def edit_equipment(eid: str, body: Dict[str, Any], p: Principal = Depends(lessor_only)):
    e = _mine_eq(eid, p)
    merged = {**e.model_dump(), **{k: v for k, v in body.items() if k in EDITABLE}}
    e = Equipment(**merged).validate_fields().save()
    return {"success": True, "message": "장비 정보가 저장되었습니다. 사양 PDF 는 다음 열람 시 자동 갱신됩니다.", "item": e.public_view()}


class EquipPhotoIn(BaseModel):
    data_url: str
    label: str = ""


@router.post("/equipment/{eid}/photos")
def add_equipment_photo(eid: str, body: EquipPhotoIn, p: Principal = Depends(lessor_only)):
    e = _mine_eq(eid, p)
    if len(e.photos) >= MAX_EQUIP_PHOTOS:
        raise Conflict(f"매물 사진은 장비당 최대 {MAX_EQUIP_PHOTOS}장까지 등록할 수 있습니다.", hint="기존 사진을 삭제한 뒤 다시 올려 주세요.")
    raw, ext = decode_data_url(body.data_url)
    meta = store_image(raw, ext, folder=EQUIP_PHOTO_DIR)
    if any(x["sha256"] == meta["sha256"] for x in e.photos):
        raise Conflict("같은 사진이 이미 등록되어 있습니다.")
    meta["label"] = body.label.strip()[:40]
    e.photos.append(meta)
    e.save()
    return {"success": True, "message": f"매물 사진을 등록했습니다 ({len(e.photos)}/{MAX_EQUIP_PHOTOS}).", "item": e.public_view()}


def _photo_index(e: Equipment, sha: str) -> int:
    i = next((i for i, x in enumerate(e.photos) if x["sha256"] == sha), -1)
    if i < 0:
        raise NotFound("해당 사진이 이 장비에 없습니다.")
    return i


@router.post("/equipment/{eid}/photos/{sha}/cover")
def set_cover_photo(eid: str, sha: str, p: Principal = Depends(lessor_only)):
    e = _mine_eq(eid, p)
    e.photos.insert(0, e.photos.pop(_photo_index(e, sha)))
    e.save()
    return {"success": True, "message": "대표 사진으로 지정했습니다.", "item": e.public_view()}


@router.delete("/equipment/{eid}/photos/{sha}")
def delete_equipment_photo(eid: str, sha: str, p: Principal = Depends(lessor_only)):
    e = _mine_eq(eid, p)
    e.photos.pop(_photo_index(e, sha))
    e.save()
    return {"success": True, "message": "매물 사진을 삭제했습니다.", "item": e.public_view()}


class StatusIn(BaseModel):
    status: str


@router.post("/equipment/{eid}/status")
def set_status(eid: str, body: StatusIn, p: Principal = Depends(lessor_only)):
    e = _mine_eq(eid, p)
    if body.status in ("DEPLOYED", "RESERVED"):
        raise Conflict("투입·예약 상태는 스마트 계약 진행으로만 바뀝니다.", hint="정비(MAINTENANCE) ↔ 임대 가능(AVAILABLE)만 직접 바꿀 수 있습니다.")
    e.set_status(body.status).save()
    return {"success": True, "message": f"상태를 {body.status} 로 변경했습니다.", "item": e.public_view()}


@router.delete("/equipment/{eid}")
def delete_equipment(eid: str, p: Principal = Depends(lessor_only)):
    e = _mine_eq(eid, p)
    if EquipContract.find(equipment_id=e.id):
        raise Conflict("계약 이력이 있는 장비는 삭제할 수 없습니다.", hint="대신 '포털 비공개'로 바꿔 주세요.")
    e.delete()
    return {"success": True, "message": "장비를 삭제했습니다."}


@router.get("/lessees")
def lessees(p: Principal = Depends(lessor_only)):
    ids = {c.lessee_id for c in EquipContract.find(lessor_id=p.company_id)}
    out = []
    for lid in ids:
        lse = LesseeCompany.get(lid)
        if lse:
            sites = {c.site_id for c in EquipContract.find(lessor_id=p.company_id, lessee_id=lid)}
            out.append({**lse.public(), "sites": [s.model_dump(mode="json") for s in (WorkSite.get(x) for x in sites) if s]})
    return {"success": True, "items": sorted(out, key=lambda x: x["company_name"])}


@router.get("/contracts")
def contracts(lessee_id: str = "", site_id: str = "", status: str = "", p: Principal = Depends(lessor_only)):
    return {"success": True, "items": contracts_for("lessor_id", p.company_id, lessee_id=lessee_id, site_id=site_id, status=status)}


@router.get("/contracts/{cid}")
def contract_detail(cid: str, p: Principal = Depends(lessor_only)):
    return {"success": True, "item": contract_view(_mine_contract(cid, p), with_logs=True)}


class ExtraIn(BaseModel):
    ym: str
    label: str
    amount: int


@router.post("/contracts/{cid}/extras")
def add_extra(cid: str, body: ExtraIn, p: Principal = Depends(lessor_only)):
    c = _mine_contract(cid, p).add_extra(body.ym, body.label, body.amount).save()
    return {"success": True, "message": "부대비가 추가되었습니다. 해당 월을 다시 마감하면 청구서에 반영됩니다.", "item": contract_view(c)}


class ReturnConfirmIn(BaseModel):
    note: str = ""


@router.post("/contracts/{cid}/return/confirm")
def confirm_return(cid: str, body: ReturnConfirmIn, p: Principal = Depends(lessor_only)):
    c = _mine_contract(cid, p)
    if c.status != "RETURN_PENDING":
        raise Conflict("건설사의 반납 요청(반납 사진·가동시간 기록)이 먼저 필요합니다.")
    c.status = "ENDED"
    c.returned_at = date.today().isoformat()
    if body.note:
        c.return_note = (c.return_note + "\n[임대사] " + body.note).strip()
    c.save()
    eq = Equipment.get(c.equipment_id)
    if eq and eq.status == "DEPLOYED":
        eq.set_status("AVAILABLE").save()
    billing.close_month(c.returned_at[:7], lessor_id=p.company_id)
    return {"success": True, "message": "반납이 확인되어 계약이 종료되었고 장비가 임대 가능 상태로 전환되었습니다.", "item": contract_view(c)}


@router.post("/oplogs/{oid}/operator-ok")
def operator_ok(oid: str, p: Principal = Depends(lessor_only)):
    o = OperationLog.must(oid)
    _mine_contract(o.contract_id, p)
    o.operator_ok = True
    o.save()
    return {"success": True, "message": "조종사(기사) 확인이 기록되었습니다."}


class CloseIn(BaseModel):
    ym: str


@router.post("/billing/close")
def close(body: CloseIn, p: Principal = Depends(lessor_only)):
    bills = billing.close_month(body.ym, lessor_id=p.company_id)
    return {"success": True, "message": f"{body.ym} 월 마감: 장비 {len(bills)}건 청구서를 생성·재계산했습니다.",
            "count": len(bills), "total": sum(b.total for b in bills)}


@router.get("/ledger")
def ledger(lessee_id: str = "", site_id: str = "", ym: str = "", p: Principal = Depends(lessor_only)):
    led = billing.ledger(lessor_id=p.company_id, lessee_id=lessee_id)
    if site_id or ym:
        led["bills"] = [b for b in led["bills"] if (not site_id or b["site_id"] == site_id) and (not ym or b["ym"] == ym)]
    return {"success": True, **led}


class PaymentIn(BaseModel):
    lessee_id: str
    amount: int
    paid_date: str
    contract_id: str = ""
    memo: str = ""


@router.post("/payments")
def add_payment(body: PaymentIn, p: Principal = Depends(lessor_only)):
    if body.contract_id:
        c = _mine_contract(body.contract_id, p)
        if c.lessee_id != body.lessee_id:
            raise Conflict("선택한 계약의 건설사와 입금 건설사가 다릅니다.")
    LesseeCompany.must(body.lessee_id)
    pay = EquipPayment(lessor_id=p.company_id, **body.model_dump()).validate_fields().save()
    return {"success": True, "message": f"{pay.amount:,}원 입금이 등록되어 FIFO 로 상계되었습니다.", "item": pay.model_dump(mode="json")}


@router.get("/payments")
def list_payments(lessee_id: str = "", p: Principal = Depends(lessor_only)):
    items = [x for x in EquipPayment.find(lessor_id=p.company_id) if not lessee_id or x.lessee_id == lessee_id]
    out = []
    for x in sorted(items, key=lambda x: x.paid_date, reverse=True):
        lse = LesseeCompany.get(x.lessee_id)
        out.append({**x.model_dump(mode="json"), "lessee_name": lse.company_name if lse else ""})
    return {"success": True, "items": out}


@router.delete("/payments/{pid}")
def delete_payment(pid: str, p: Principal = Depends(lessor_only)):
    pay = EquipPayment.must(pid)
    if pay.lessor_id != p.company_id:
        raise Forbidden("자사 입금 기록이 아닙니다.")
    pay.delete()
    return {"success": True, "message": "입금 기록을 삭제하고 FIFO 상계를 다시 계산했습니다."}


@router.get("/company-summary")
def company_summary(lessee_id: str, ym: str, p: Principal = Depends(lessor_only)):
    return {"success": True, "summary": billing.company_summary(lessee_id, ym, lessor_id=p.company_id)}


@router.get("/hometax.csv")
def hometax(ym: str, mark: Optional[bool] = True, p: Principal = Depends(lessor_only)):
    text, n = billing.hometax_csv(p.company_id, ym, mark=bool(mark))
    return Response(text.encode("utf-8"), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f"attachment; filename=hometax_{ym}.csv", "X-Invoice-Count": str(n)})


# 봉인 사진 열람(<img> 태그용 ?t= 토큰)은 헤더 인증 라우터 밖에 둔다 — 파일 라우트가 자체적으로 토큰·당사자 여부를 검사한다.
api_router = APIRouter()
api_router.include_router(files_router())
api_router.include_router(router)
