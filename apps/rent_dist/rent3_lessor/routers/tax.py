"""
apps/rent_dist/rent3_lessor/routers/tax.py — 세무(부가세·종소세·세금계산서·현금영수증·면세신고·공용경비·관리비 산출근거).
"""
from datetime import date
import base64
import re
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from core.errors import DomainError, Forbidden
from apps.rent_dist._rent3_core import (
    Building,
    Contract,
    EXPENSE_CATEGORIES,
    Outlay,
    Pay,
    Room,
    TaxAndCertificateService,
    Tenant,
    date_today,
    ensure_pool_seeded,
    normalize_branch_id,
)
from apps.rent_dist._rent3_core.domains.models_utils import compute_deemed_rent_for_year
from apps.rent_dist._rent3_core.expense_import import (
    delete_outlay_receipt,
    is_corp_period_locked,
    ocr_expense_document,
    parse_expense_statement,
    resolve_outlay_receipt_path,
    save_outlay_receipt,
)
from ._deps import APP_SRC, _parse_room_list

router = APIRouter()

# 관리비 산출근거에서 기본으로 빼는 항목(건물 공용 운영비가 아니라 가맹비·법인/일반 사업경비)
MGMT_FEE_EXCLUDED = (
    "platform_fee",
    "congrat_condol",
    "salary",
    "welfare",
    "interest_expense",
    "taxes_dues",
    "tax_accounting",
    "vehicle",
    "it_software",
    "goods_cost",
    "office_admin",
    "advertising",
)


class BuildingTaxRoomsReq(BaseModel):
    branch: str = "main"
    vat_rooms: Any = None
    income_tax_rooms: Any = None
    biz_company_name: Optional[str] = None
    biz_type: Optional[str] = None
    biz_item: Optional[str] = None
    sync_contracts: bool = False


class TenantTaxBizReq(BaseModel):
    branch: str = "main"
    room_no: str
    business_number: str = ""
    company_name: str = ""
    ceo_name: str = ""
    email: str = ""
    business_address: Optional[str] = None
    vat_target: Optional[bool] = None
    vat_separate: Optional[bool] = None
    tax_invoice_requested: Optional[bool] = None
    cash_receipt_requested: Optional[bool] = None
    cash_receipt_phone: Optional[str] = None


class OutlayCreateReq(BaseModel):
    branch: str = "main"
    category: str = "cleaning"
    title: str
    amount: int
    vendor: str = ""
    vendor_business_number: str = ""
    vendor_tax_type: str = "GENERAL"  # GENERAL | SIMPLIFIED | EXEMPT
    expense_date: Optional[str] = None
    memo: str = ""
    vat_deductible: Optional[bool] = None
    evidence_type: str = "TAX_INVOICE"
    usage_scope: str = "COMMON"  # COMMON | TAXABLE_ONLY | EXEMPT_ONLY
    reference_only: bool = False  # 관리비 산출근거용 참고 항목: 세무 경비 집계에 넣지 않음


class OutlayEditReq(BaseModel):
    branch: str = "main"
    outlay_id: str
    category: str
    title: str
    amount: int
    vendor: str = ""
    vendor_business_number: Optional[str] = None
    vendor_tax_type: Optional[str] = None
    expense_date: str
    memo: str = ""
    vat_deductible: Optional[bool] = None
    evidence_type: Optional[str] = None
    usage_scope: Optional[str] = None


class OutlayDeleteReq(BaseModel):
    branch: str = "main"
    outlay_id: str


class OutlayReceiptUploadReq(BaseModel):
    branch: str = "main"
    filename: str
    content_b64: str


class OutlayOcrReq(BaseModel):
    branch: str = "main"
    filename: str = ""
    data_url: str


class OutlayImportPreviewReq(BaseModel):
    branch: str = "main"
    filename: str
    content_b64: str


class OutlayBulkCreateReq(BaseModel):
    branch: str = "main"
    items: list[OutlayCreateReq]
    attach_filename: str = ""
    attach_b64: str = ""


class TaxInvoiceStatusReq(BaseModel):
    branch: str = "main"
    room_no: str
    billing_month: str
    status: str = "ISSUED"  # DRAFT | ISSUED | MODIFIED | CANCELLED
    nts_confirm_no: str = ""
    memo: str = ""
    write_date: str = ""
    supply_amount: Optional[int] = None
    tax_amount: Optional[int] = None


class TaxInvoiceBulkMarkReq(BaseModel):
    branch: str = "main"
    year: Optional[int] = None
    up_to_date: Optional[str] = None
    memo: str = "기존 홈택스 발행분 일괄 정리"


class CashReceiptReq(BaseModel):
    branch: str = "main"
    room_no: str
    billing_month: str
    approval_no: str


class TaxMatrixRoomItem(BaseModel):
    room_no: str
    usage: str = "원룸"                      # 원룸 | 상가 | 사무실
    income_tax_target: bool = True           # 종소세(과세신고) 대상 — False면 모든 과세자료에서 제외
    vat_target: bool = False                 # 부가세 대상
    tax_invoice_requested: bool = False      # 세금계산서 요청
    cash_receipt_requested: bool = False     # 현금영수증 요청


class TaxMatrixSaveReq(BaseModel):
    branch: str = "main"
    rooms: List[TaxMatrixRoomItem] = Field(default_factory=list)
    sync_contracts: bool = True
    update_tax_scope: bool = True            # 임대인(비관리인)은 False로 용도·증빙 요청만 저장 가능


def _normalize_room_usage(raw_cat: str, is_vat: bool = False) -> str:
    s = str(raw_cat or "").strip()
    if "상가" in s and "사무실" not in s:
        return "상가"
    if "사무실" in s or "업무" in s:
        return "사무실"
    if "원룸" in s or "주거" in s:
        return "원룸"
    return "사무실" if is_vat else "원룸"


def _usage_to_room_category(usage: str) -> str:
    u = str(usage or "").strip()
    if u == "상가":
        return "상가"
    if u == "사무실":
        return "사무실"
    return "주거용 원룸"


@router.get("/building/tax-matrix")
def get_building_tax_matrix(branch: str = "main"):
    """호실별 용도(원룸/상가/사무실)·종소세(과세신고)·부가세·세금계산서·현금영수증 일괄 설정 현황 조회."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    bldg = Building.first(branch=b_id)
    if not bldg:
        raise DomainError("건물 정보를 찾을 수 없습니다.")
    rooms = sorted(Room.find(branch=b_id), key=lambda r: r.room_no)
    active_ct = {c.room_no: c for c in Contract.find(branch=b_id) if c.status == "ACTIVE"}
    inc_set = set(bldg.tax_included_rooms(rooms))
    vat_set = set(bldg.clean_vat_rooms()) if bldg.vat_rooms else {r.room_no for r in rooms if r.vat_applicable}

    rows: List[Dict[str, Any]] = []
    for r in rooms:
        ct = active_ct.get(r.room_no)
        inc_on = r.room_no in inc_set
        vat_on = inc_on and (r.room_no in vat_set or bool(r.vat_applicable))
        usage = _normalize_room_usage(r.room_category, is_vat=vat_on)
        ti_req = inc_on and bool(r.tax_invoice_requested or (ct and ct.tax_invoice_requested))
        cr_req = inc_on and bool(r.cash_receipt_requested or (ct and ct.cash_receipt_requested))
        rows.append({
            "room_no": r.room_no,
            "is_occupied": bool(r.is_occupied),
            "tenant_name": (ct.tenant_name if ct else "") or "",
            "usage": usage,
            "income_tax_target": inc_on,
            "vat_target": vat_on,
            "tax_invoice_requested": ti_req,
            "cash_receipt_requested": cr_req,
            "has_biz_no": bool(ct and (ct.tenant_business_number or "").strip()),
        })

    return {
        "success": True,
        "branch": b_id,
        "building_name": bldg.building_name,
        "taxpayer_type": bldg.taxpayer_type,
        "income_tax_rooms_configured": bool(bldg.income_tax_rooms_configured or bldg.income_tax_rooms),
        "summary": {
            "total": len(rows),
            "income_tax_count": sum(1 for x in rows if x["income_tax_target"]),
            "excluded_count": sum(1 for x in rows if not x["income_tax_target"]),
            "vat_count": sum(1 for x in rows if x["vat_target"]),
            "tax_invoice_count": sum(1 for x in rows if x["tax_invoice_requested"]),
            "cash_receipt_count": sum(1 for x in rows if x["cash_receipt_requested"]),
        },
        "rooms": rows,
    }


@router.post("/building/tax-matrix")
def save_building_tax_matrix(req: TaxMatrixSaveReq):
    """호실별 용도(원룸/상가/사무실)·종소세(과세신고)·부가세·세금계산서·현금영수증 일괄 저장."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    bldg = Building.first(branch=b_id)
    if not bldg:
        raise DomainError("건물 정보를 찾을 수 없습니다.")
    room_map = {r.room_no: r for r in Room.find(branch=b_id)}
    active_ct = {c.room_no: c for c in Contract.find(branch=b_id) if c.status == "ACTIVE"}
    item_by_no = {bldg._clean_room_tok(it.room_no): it for it in (req.rooms or [])}

    existing_inc = set(bldg.tax_included_rooms(list(room_map.values())))
    existing_vat = set(bldg.clean_vat_rooms()) if bldg.vat_rooms else {rn for rn, r in room_map.items() if r.vat_applicable}

    new_inc: List[str] = []
    new_vat: List[str] = []

    for r_no in sorted(room_map.keys()):
        r = room_map[r_no]
        it = item_by_no.get(r_no)
        if not it:
            if r_no in existing_inc:
                new_inc.append(r_no)
                if r_no in existing_vat:
                    new_vat.append(r_no)
            continue

        inc_on = bool(it.income_tax_target) if req.update_tax_scope else (r_no in existing_inc)
        vat_on = (inc_on and bool(it.vat_target)) if req.update_tax_scope else (inc_on and (r_no in existing_vat))
        ti_req = inc_on and bool(it.tax_invoice_requested)
        cr_req = inc_on and bool(it.cash_receipt_requested)

        if inc_on:
            new_inc.append(r_no)
        if vat_on:
            new_vat.append(r_no)

        r.room_category = _usage_to_room_category(it.usage)
        r.vat_applicable = vat_on
        r.tax_invoice_requested = ti_req
        r.cash_receipt_requested = cr_req
        r.save(action="room_tax_matrix_updated", app_source=APP_SRC)

        ct = active_ct.get(r_no)
        if ct and req.sync_contracts:
            ct.tax_invoice_requested = ti_req
            ct.cash_receipt_requested = cr_req
            if not inc_on:
                ct.vat_target = False
                ct.vat_separate = False
            else:
                from apps.rent_dist._rent3_core.domains.models_property import resolve_auto_vat
                vt, vs = resolve_auto_vat(vat_on, ti_req)
                ct.vat_target = vt
                ct.vat_separate = vs
            ct.vat = ct.compute_vat()
            ct.save(action="contract_tax_matrix_synced", app_source=APP_SRC)

    if req.update_tax_scope:
        bldg.income_tax_rooms = new_inc
        bldg.income_tax_rooms_configured = True
        bldg.vat_rooms = new_vat
        bldg.save(action="building_tax_matrix_updated", app_source=APP_SRC)

    excluded_cnt = len(room_map) - len(new_inc)
    return {
        "success": True,
        "message": (
            f"호실별 과세·증빙 설정을 저장했습니다 "
            f"(과세신고 {len(new_inc)}실 · 제외 {excluded_cnt}실 · 부가세 {len(new_vat)}실)."
        ),
        "building": bldg.model_dump(),
    }


@router.post("/building/tax-rooms")
def update_building_tax_rooms(req: BuildingTaxRoomsReq):
    """건물의 부가가치세 납부 대상 호실 리스트 및 종합소득세 신고 대상 호실 리스트를 저장하고 호실 속성에 동기화한다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    bldg = Building.first(branch=b_id)
    if not bldg:
        raise DomainError("건물 정보를 찾을 수 없습니다.")
    if req.vat_rooms is not None:
        bldg.vat_rooms = _parse_room_list(req.vat_rooms)
    if req.income_tax_rooms is not None:
        bldg.income_tax_rooms = _parse_room_list(req.income_tax_rooms)
        bldg.income_tax_rooms_configured = True
    if req.biz_company_name is not None:
        bldg.biz_company_name = req.biz_company_name.strip()
    if req.biz_type is not None and req.biz_type.strip():
        bldg.biz_type = req.biz_type.strip()
    if req.biz_item is not None and req.biz_item.strip():
        bldg.biz_item = req.biz_item.strip()
    bldg.save(action="building_tax_rooms_updated", app_source=APP_SRC)

    from apps.rent_dist._rent3_core.operating_profile import sync_building_vat_targets
    sync_building_vat_targets(
        bldg,
        app_source=APP_SRC,
        sync_contracts=bool(req.sync_contracts),
        sync_room_category=True,
    )

    return {
        "success": True,
        "message": (
            f"과세·종소세 대상 호실이 저장되었습니다 "
            f"(부가세 {len(bldg.vat_rooms)}개 호실 / 종소세 {len(bldg.income_tax_rooms)}개 호실)."
        ),
        "building": bldg.model_dump(),
    }


@router.post("/tax/tenant-biz")
def upsert_tenant_tax_biz(req: TenantTaxBizReq):
    """과세 호실 임차인의 세금계산서 발행용 사업자 정보(사업자등록번호, 상호, 대표자명, 이메일) 입력·수정."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    r_no = req.room_no.strip().replace("호", "")
    room = Room.first(branch=b_id, room_no=r_no)
    if not room:
        raise DomainError(f"{b_id} 지점에서 '{r_no}호'를 찾을 수 없습니다.")

    ct = Contract.get(room.active_contract_id) if room.active_contract_id else Contract.first(branch=b_id, room_no=r_no, status="ACTIVE")
    tenant = (
        (Tenant.get(ct.id_tenant) if (ct and ct.id_tenant) else None)
        or (Tenant.get(room.id_tenant) if room.id_tenant else None)
        or Tenant.first(branch=b_id, room_no=r_no)
    )

    biz_no = req.business_number.strip()
    comp_name = req.company_name.strip()
    ceo_name = req.ceo_name.strip()
    email = req.email.strip()
    biz_addr = req.business_address.strip() if req.business_address is not None else None
    cr_phone = req.cash_receipt_phone.strip() if req.cash_receipt_phone is not None else None

    if req.tax_invoice_requested is not None:
        room.tax_invoice_requested = bool(req.tax_invoice_requested)
    if req.cash_receipt_requested is not None:
        room.cash_receipt_requested = bool(req.cash_receipt_requested)
    if req.tax_invoice_requested is not None or req.cash_receipt_requested is not None:
        room.save(action="room_tax_receipt_pref_updated", app_source=APP_SRC)

    if ct:
        ct.tenant_business_number = biz_no
        ct.tenant_company_name = comp_name
        ct.tenant_ceo_name = ceo_name
        ct.tenant_email = email
        if biz_addr is not None:
            ct.tenant_business_address = biz_addr
        if cr_phone:
            ct.tenant_phone = cr_phone
        ct.tax_invoice_requested = req.tax_invoice_requested if req.tax_invoice_requested is not None else bool(biz_no or comp_name or req.vat_target)
        if req.cash_receipt_requested is not None:
            ct.cash_receipt_requested = bool(req.cash_receipt_requested)
        if req.vat_target is not None:
            ct.vat_target = req.vat_target
        elif ct.tax_invoice_requested:
            ct.vat_target = True
        if req.vat_separate is not None:
            ct.vat_separate = req.vat_separate
        ct.vat = ct.compute_vat()
        ct.save(action="contract_tenant_biz_updated", app_source=APP_SRC)

    if tenant:
        tenant.business_number = biz_no
        tenant.company_name = comp_name
        tenant.ceo_name = ceo_name
        if email:
            tenant.email = email
        if biz_addr is not None:
            tenant.business_address = biz_addr
        if cr_phone:
            tenant.phone = cr_phone
        tenant.save(action="tenant_biz_updated", app_source=APP_SRC)
    elif ct:
        tenant = Tenant(
            name=ct.tenant_name or ceo_name or f"{r_no}호 임차인",
            phone=ct.tenant_phone,
            email=email,
            business_number=biz_no,
            company_name=comp_name,
            ceo_name=ceo_name,
            branch=b_id,
            id_building=room.id_building,
            current_room_id=room.id,
            room_no=r_no,
            status="ACTIVE",
        ).save(action="tenant_created_for_tax_biz", app_source=APP_SRC)
        ct.id_tenant = tenant.id
        ct.save(action="contract_linked_tenant_biz", app_source=APP_SRC)
    else:
        tenant = Tenant(
            name=ceo_name or comp_name or f"{r_no}호 임차사업자",
            email=email,
            business_number=biz_no,
            company_name=comp_name,
            ceo_name=ceo_name,
            branch=b_id,
            id_building=room.id_building,
            current_room_id=room.id,
            room_no=r_no,
            status="ACTIVE",
        ).save(action="tenant_created_for_tax_biz", app_source=APP_SRC)
        room.id_tenant = tenant.id

    if req.vat_target is not None:
        room.vat_applicable = req.vat_target
        room.save(action="room_vat_updated", app_source=APP_SRC)

    return {
        "success": True,
        "message": f"{r_no}호 세금계산서 사업자 정보({comp_name or biz_no})가 저장되었습니다.",
        "contract": ct.model_dump() if ct else None,
        "tenant": tenant.safe_dump() if tenant else None,
    }


def _ensure_not_period_locked(branch: str, exp_date: Optional[str]) -> None:
    dt = (exp_date or date_today().isoformat()).strip()
    locked_msg = is_corp_period_locked(branch, dt[:7])
    if locked_msg:
        raise HTTPException(status_code=409, detail=locked_msg)


@router.post("/outlays")
def create_outlay(req: OutlayCreateReq):
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    _ensure_not_period_locked(b_id, req.expense_date)
    bldg = Building.first(branch=b_id)
    item = Outlay(
        branch=b_id,
        id_building=bldg.id if bldg else "",
        category=req.category,
        title=req.title,
        amount=req.amount,
        vendor=req.vendor,
        vendor_business_number=req.vendor_business_number.strip(),
        vendor_tax_type=(req.vendor_tax_type or "GENERAL").strip().upper(),
        memo=req.memo,
        vat_deductible=req.vat_deductible,
        evidence_type=req.evidence_type or "TAX_INVOICE",
        usage_scope=(req.usage_scope or "COMMON").strip().upper(),
        reference_only=req.reference_only,
        expense_date=req.expense_date or date_today().isoformat(),
    ).save(action="outlay_recorded", app_source=APP_SRC)
    return {
        "success": True,
        "message": f"공용 운영비 '{item.title}' ({item.amount:,}원)가 등록되었습니다.",
        "outlay": {
            **item.model_dump(),
            "category_label": item.category_label,
            "is_vat_deductible": item.is_vat_deductible,
            "input_vat": item.input_vat,
            "supply_amount": item.supply_amount,
        },
    }


@router.post("/outlays/{outlay_id}/receipt")
def upload_outlay_receipt(outlay_id: str, req: OutlayReceiptUploadReq):
    """소액 지출 포함 모든 지출경비 1건에 영수증·증빙 파일(PDF/JPG/PNG/WEBP)을 첨부한다."""
    ensure_pool_seeded()
    o = Outlay.require(outlay_id)
    if normalize_branch_id(o.branch) != normalize_branch_id(req.branch):
        raise Forbidden("다른 지점의 지출에는 영수증을 첨부할 수 없습니다.")
    _ensure_not_period_locked(o.branch, o.expense_date)
    meta = save_outlay_receipt(o, req.filename, req.content_b64)
    return {"success": True, "message": f"영수증 '{meta['filename']}'을 첨부했습니다.", "file": meta, "receipt_files": o.receipt_files}


@router.get("/outlays/{outlay_id}/receipt/{file_id}")
def get_outlay_receipt(outlay_id: str, file_id: str, branch: str = "main"):
    """첨부된 영수증 파일 열람·내려받기."""
    ensure_pool_seeded()
    o = Outlay.require(outlay_id)
    if normalize_branch_id(o.branch) != normalize_branch_id(branch):
        raise Forbidden("다른 지점의 영수증은 볼 수 없습니다.")
    path, meta = resolve_outlay_receipt_path(o, file_id)
    return FileResponse(str(path), media_type=meta.get("mime") or "application/octet-stream", filename=meta.get("filename") or path.name)


@router.delete("/outlays/{outlay_id}/receipt/{file_id}")
def remove_outlay_receipt(outlay_id: str, file_id: str, branch: str = "main"):
    """첨부된 영수증 파일 삭제."""
    ensure_pool_seeded()
    o = Outlay.require(outlay_id)
    if normalize_branch_id(o.branch) != normalize_branch_id(branch):
        raise Forbidden("다른 지점의 영수증은 삭제할 수 없습니다.")
    _ensure_not_period_locked(o.branch, o.expense_date)
    removed = delete_outlay_receipt(o, file_id)
    return {"success": True, "message": f"영수증 '{removed['filename']}'을 삭제했습니다.", "receipt_files": o.receipt_files}


@router.post("/outlays/ocr")
def ocr_outlay_receipt(req: OutlayOcrReq):
    """영수증 사진·PDF 또는 월별/연간 납부내역서를 AI(Gemini)로 판독해 지출 후보 목록을 반환한다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    res = ocr_expense_document(req.data_url, req.filename, b_id)
    return {"success": res.get("status") == "ok", **res}


@router.post("/outlays/import-preview")
def preview_outlay_statement(req: OutlayImportPreviewReq):
    """법인카드·법인통장 CSV/XLSX 거래내역을 파싱해 일괄 등록 미리보기를 반환한다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    b64 = (req.content_b64 or "").strip()
    if "," in b64 and b64.lower().startswith("data:"):
        b64 = b64.split(",", 1)[1]
    try:
        raw = base64.b64decode(b64, validate=False)
    except Exception as exc:
        raise DomainError("파일 데이터를 해석할 수 없습니다.") from exc
    parsed = parse_expense_statement(raw, req.filename, b_id)
    return {"success": True, **parsed}


@router.post("/outlays/bulk")
def create_outlays_bulk(req: OutlayBulkCreateReq):
    """AI 판독 또는 CSV/엑셀 미리보기에서 선택한 지출 항목들을 한 번에 등록한다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    if not req.items:
        raise DomainError("등록할 지출 항목을 1건 이상 선택해 주세요.")
    bldg = Building.first(branch=b_id)
    for it in req.items:
        if it.category not in EXPENSE_CATEGORIES:
            raise DomainError(f"알 수 없는 지출 분류입니다: {it.category}")
        if int(it.amount or 0) <= 0:
            raise DomainError("금액은 0원보다 커야 합니다.")
        _ensure_not_period_locked(b_id, it.expense_date)
    created: list[dict[str, Any]] = []
    for it in req.items:
        item = Outlay(
            branch=b_id,
            id_building=bldg.id if bldg else "",
            category=it.category,
            title=(it.title or "경비 지출").strip(),
            amount=int(it.amount),
            vendor=(it.vendor or "").strip(),
            vendor_business_number=(it.vendor_business_number or "").strip(),
            vendor_tax_type=(it.vendor_tax_type or "GENERAL").strip().upper(),
            memo=(it.memo or "").strip(),
            vat_deductible=it.vat_deductible,
            evidence_type=it.evidence_type or "CARD",
            usage_scope=(it.usage_scope or "COMMON").strip().upper(),
            reference_only=bool(it.reference_only),
            expense_date=it.expense_date or date_today().isoformat(),
        ).save(action="outlay_bulk_recorded", app_source=APP_SRC)
        if req.attach_filename and req.attach_b64:
            try:
                save_outlay_receipt(item, req.attach_filename, req.attach_b64)
            except DomainError:
                pass
        created.append({
            **item.model_dump(),
            "category_label": item.category_label,
            "is_vat_deductible": item.is_vat_deductible,
            "input_vat": item.input_vat,
            "supply_amount": item.supply_amount,
        })
    return {
        "success": True,
        "count": len(created),
        "total_amount": sum(int(c["amount"]) for c in created),
        "message": f"지출 {len(created)}건 (합계 {sum(int(c['amount']) for c in created):,}원)을 일괄 등록했습니다.",
        "outlays": created,
    }


@router.get("/mgmt-fee/basis")
def mgmt_fee_basis(branch: str = "main", year: Optional[int] = None, exclude: str = ""):
    """건물별 관리비 산출근거: 연간 공용 비용(감가상각·수리·공동 전기·수도·승강기·청소 등) 항목별 합계 ÷ 종합소득세 적용 호실 수 = 호실당 금액.
    exclude(쉼표로 구분한 항목 코드)로 뺀 항목은 합계에 넣지 않는다. 기본은 가맹비·경조사비만 뺀다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    yr = year or date_today().year
    bldg = Building.first(branch=b_id)
    excluded = {x.strip() for x in (exclude or "").split(",") if x.strip()} if exclude else set(MGMT_FEE_EXCLUDED)
    outs = [o for o in Outlay.find(branch=b_id) if o.expense_date.startswith(f"{yr:04d}")]
    items: list[dict[str, Any]] = []
    for code, label in EXPENSE_CATEGORIES.items():
        rows = [o for o in outs if o.category == code]
        items.append({"category": code, "label": label, "amount": sum(o.amount or 0 for o in rows), "count": len(rows), "included": code not in excluded})
    total = sum(int(i["amount"]) for i in items if i["included"])
    all_rooms = [r for r in (bldg.rooms() if bldg else [])]
    tax_rooms = [r for r in all_rooms if bldg and bldg.is_income_tax_room(r.room_no)]
    n = len(tax_rooms)
    per_year = round(total / n) if n else 0
    fees = [r.maintenance_fee or 0 for r in tax_rooms]
    return {
        "success": True,
        "year": yr,
        "items": items,
        "total": total,
        "rooms": [r.room_no for r in tax_rooms],
        "room_count": n,
        "all_room_count": len(all_rooms),
        "tax_rooms_configured": bool(bldg and bldg.clean_income_tax_rooms()),
        "per_room_year": per_year,
        "per_room_month": round(per_year / 12),
        "charged_fee_avg": round(sum(fees) / len(fees)) if fees else 0,
        "note": "계산식: 포함한 항목의 연 합계 ÷ 종합소득세 적용 호실 수 = 호실당 연 금액, 그것을 12로 나누면 월 금액입니다. 참고용 자료이며 세무 신고는 세무사와 확인하세요.",
    }


@router.get("/tax/summary")
def tax_summary(branch: str = "main", year: Optional[int] = None, month: Optional[int] = None):
    """부가세·종합소득세·면세사업장현황신고 자료, 세금계산서 발행 대장 및 경비 지출 목록 (더보기 ▸ 부가세·종소세·경비)."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    yr = year or date_today().year
    fin = TaxAndCertificateService.branch_financial_summary(b_id, yr)
    ratio = float(fin.get("taxable_supply_ratio", 1.0))
    bldg = Building.first(branch=b_id)
    all_rooms = Room.find(branch=b_id)
    tax_room_set = set(bldg.tax_included_rooms(all_rooms)) if bldg else {r.room_no for r in all_rooms}
    contracts = {c.id: c for c in Contract.find(branch=b_id)}
    pays = [
        p
        for p in (TaxAndCertificateService.with_included_vat(x, contracts.get(x.id_contract)) for x in Pay.find(branch=b_id))
        if p.payment_kind == "MONTHLY_RENT"
        and p.room_no in tax_room_set
        and not TaxAndCertificateService.is_carryover_payment(p)
        and TaxAndCertificateService.payment_tax_ym(p).startswith(f"{yr:04d}")
    ]
    outlays = sorted(
        (o for o in Outlay.find(branch=b_id) if o.expense_date.startswith(f"{yr:04d}") and not o.reference_only),
        key=lambda o: o.expense_date,
        reverse=True,
    )
    def _period_row(label: str, months) -> dict[str, Any]:
        ps = [p for p in pays if int(TaxAndCertificateService.payment_tax_ym(p)[5:7]) in months]
        os_period = [o for o in outlays if int(o.expense_date[5:7]) in months]
        out_vat = sum(p.vat_amount for p in ps)
        in_vat = sum(o.effective_input_vat(ratio) for o in os_period)
        ded_exp = sum(o.amount for o in os_period if o.is_vat_deductible)
        non_ded_exp = sum(o.amount for o in os_period if not o.is_vat_deductible)
        return {
            "label": label,
            "supply": sum(max(0, p.total_amount - p.vat_amount) for p in ps),
            "vat": out_vat,
            "output_vat": out_vat,
            "input_vat": in_vat,
            "deductible_expense": ded_exp,
            "non_deductible_expense": non_ded_exp,
            "net_vat_payable": out_vat - in_vat,
            "taxable_count": sum(1 for p in ps if p.vat_amount > 0),
        }

    periods = [_period_row(lbl, ms) for lbl, ms in (("1기 (1~6월)", range(1, 7)), ("2기 (7~12월)", range(7, 13)))]
    vat_quarters = [
        _period_row(lbl, ms)
        for lbl, ms in (
            ("1기 예정 (1~3월)", range(1, 4)),
            ("1기 확정 (4~6월)", range(4, 7)),
            ("2기 예정 (7~9월)", range(7, 10)),
            ("2기 확정 (10~12월)", range(10, 13)),
        )
    ]
    deemed_contracts = [
        {
            "room_no": c.room_no,
            "tenant_name": c.tenant_name,
            "deposit": c.deposit,
            "start_date": c.move_in_date,
            "end_date": c.expiry_date,
            "moved_out_date": c.move_out_date,
            "vat_target": bool(c.vat_target),
            "status": c.status,
        }
        for c in contracts.values()
        if c.room_no in tax_room_set
    ]
    deemed_rent_summary = compute_deemed_rent_for_year(deemed_contracts, yr)
    invoice_reg = TaxAndCertificateService.build_tax_invoice_register(b_id, year=yr, month=month)
    exempt_report = TaxAndCertificateService.build_exempt_housing_report(b_id, year=yr)
    from apps.rent_dist._rent3_core import rental_modes as _rm
    b_prof = (bldg.operating_profile if bldg else None) or {}
    co_owner_tax_split = (
        _rm.calc_co_owner_tax_split(fin.get("gross_revenue", 0), fin.get("total_operating_expense", 0), b_prof.get("co_owners") or [])
        if "co_ownership" in (b_prof.get("ownership_options") or [])
        else None
    )
    nonprofit_accounting = (
        _rm.calc_nonprofit_accounting(
            fin.get("gross_revenue", 0),
            fin.get("total_operating_expense", 0),
            unique_no=str((b_prof.get("nonprofit_config") or {}).get("unique_no") or ""),
            profit_biz_started=bool((b_prof.get("nonprofit_config") or {}).get("profit_biz_started", True)),
            reserve_rate_pct=float((b_prof.get("nonprofit_config") or {}).get("reserve_rate_pct") or 50.0),
        )
        if bldg and str(bldg.taxpayer_type or "").upper() == "NONPROFIT_CLAN"
        else None
    )
    return {
        "success": True,
        "year": yr,
        "month": month,
        "tax_disclaimer": TaxAndCertificateService.TAX_DISCLAIMER,
        "summary": fin,
        "co_owner_tax_split": co_owner_tax_split,
        "nonprofit_accounting": nonprofit_accounting,
        "building_tax_config": {
            "building_name": bldg.building_name if bldg else b_id,
            "taxpayer_type": bldg.taxpayer_type if bldg else "INDIVIDUAL",
            "biz_company_name": (bldg.biz_company_name if bldg and bldg.biz_company_name else (bldg.building_name if bldg else b_id)),
            "biz_type": bldg.biz_type if bldg else "부동산업",
            "biz_item": bldg.biz_item if bldg else "비주거용 건물 임대업",
            "vat_rooms": bldg.clean_vat_rooms() if bldg else [],
            "income_tax_rooms": bldg.clean_income_tax_rooms() if bldg else [],
        },
        "vat_periods": periods,
        "vat_quarters": vat_quarters,
        "deemed_rent_summary": deemed_rent_summary,
        "tax_invoice_register": invoice_reg,
        "exempt_housing_report": exempt_report,
        "outlays": [
            {
                **o.model_dump(),
                "category_label": o.category_label,
                "is_vat_deductible": o.is_vat_deductible,
                "input_vat": o.input_vat,
                "effective_input_vat": o.effective_input_vat(ratio),
                "supply_amount": o.supply_amount,
            }
            for o in outlays
        ],
        "expense_categories": EXPENSE_CATEGORIES,
    }


@router.post("/outlays/edit")
def edit_outlay(req: OutlayEditReq):
    ensure_pool_seeded()
    o = Outlay.require(req.outlay_id)
    if normalize_branch_id(o.branch) != normalize_branch_id(req.branch):
        raise Forbidden("다른 지점의 지출은 고칠 수 없습니다.")
    if req.category not in EXPENSE_CATEGORIES:
        raise DomainError("분류가 올바르지 않습니다.")
    if req.amount <= 0:
        raise DomainError("금액은 0원보다 커야 합니다.")
    try:
        date.fromisoformat(req.expense_date)
    except ValueError:
        raise DomainError("지출일 형식이 올바르지 않습니다 (예: 2026-03-15).")
    _ensure_not_period_locked(o.branch, o.expense_date)
    _ensure_not_period_locked(o.branch, req.expense_date)
    o.category, o.title, o.amount = req.category, req.title.strip() or o.title, req.amount
    o.vendor, o.expense_date, o.memo = req.vendor.strip(), req.expense_date, req.memo.strip()
    if req.vendor_business_number is not None:
        o.vendor_business_number = req.vendor_business_number.strip()
    if req.vendor_tax_type is not None:
        o.vendor_tax_type = req.vendor_tax_type.strip().upper()
    if req.vat_deductible is not None:
        o.vat_deductible = req.vat_deductible
    if req.evidence_type is not None:
        o.evidence_type = req.evidence_type
    if req.usage_scope is not None:
        o.usage_scope = req.usage_scope.strip().upper()
    o.save(action="outlay_edited", app_source=APP_SRC)
    return {
        "success": True,
        "message": f"지출 '{o.title}'을 고쳤습니다.",
        "outlay": {
            **o.model_dump(),
            "category_label": o.category_label,
            "is_vat_deductible": o.is_vat_deductible,
            "input_vat": o.input_vat,
            "supply_amount": o.supply_amount,
        },
    }


@router.post("/outlays/delete")
def delete_outlay(req: OutlayDeleteReq):
    ensure_pool_seeded()
    o = Outlay.require(req.outlay_id)
    if normalize_branch_id(o.branch) != normalize_branch_id(req.branch):
        raise Forbidden("다른 지점의 지출은 지울 수 없습니다.")
    _ensure_not_period_locked(o.branch, o.expense_date)
    title = o.title
    o.delete(action="outlay_deleted", app_source=APP_SRC)
    return {"success": True, "message": f"지출 '{title}'을 지웠습니다."}


@router.post("/tax/cash-receipt")
def record_rent_cash_receipt(req: CashReceiptReq):
    """홈택스에서 발급한 월세 현금영수증 승인번호를 그 호실·청구월의 납부 건에 기록한다(임차인 연말정산 납부확인서에 표시)."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    no = re.sub(r"\D", "", req.approval_no or "")
    if not 6 <= len(no) <= 12:
        raise DomainError("현금영수증 승인번호는 숫자 6~12자리로 입력해 주세요.")
    pays = [p for p in Pay.find(branch=b_id, room_no=req.room_no) if p.payment_kind == "MONTHLY_RENT" and TaxAndCertificateService.payment_tax_ym(p) == req.billing_month]
    if not pays:
        raise DomainError(f"{req.room_no}호 {req.billing_month} 월세 납부 내역이 없어 기록할 수 없습니다.")
    for p in pays:
        p.cash_receipt_no = no
        p.save(action="rent_cash_receipt_recorded", app_source=APP_SRC)
    return {"success": True, "message": f"{req.room_no}호 {req.billing_month} 월세 {len(pays)}건에 현금영수증 승인번호({no})를 기록했습니다."}


@router.post("/tax/invoices/status")
def update_tax_invoice_status(req: TaxInvoiceStatusReq):
    """월별 전자세금계산서 발행 완료·국세청 승인번호·수정·취소 이력 저장."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    rec = TaxAndCertificateService.update_tax_invoice_status(
        branch=b_id,
        room_no=req.room_no,
        billing_month=req.billing_month,
        status=req.status,
        nts_confirm_no=req.nts_confirm_no,
        memo=req.memo,
        write_date=req.write_date,
        supply_amount=req.supply_amount,
        tax_amount=req.tax_amount,
        app_source=APP_SRC,
    )
    status_ko = {
        "DRAFT": "미발행(작성대기)",
        "ISSUED": "발행완료",
        "MODIFIED": "수정발행",
        "CANCELLED": "발행취소",
    }.get(rec.status, rec.status)
    return {
        "success": True,
        "message": f"{rec.room_no}호 {rec.billing_month} 귀속 세금계산서 상태가 '{status_ko}'로 저장되었습니다.",
        "record": rec.model_dump(),
    }


@router.post("/tax/invoices/bulk-mark-issued")
def bulk_mark_tax_invoices_issued(req: TaxInvoiceBulkMarkReq):
    """기준일(기본: 오늘) 이전의 기존 미발행·정보미비 세금계산서를 일괄 '발행완료(ISSUED)' 처리."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    cutoff = (req.up_to_date or date_today().isoformat()).strip()[:10]
    cutoff_ymd = cutoff.replace("-", "")
    yr = req.year or int(cutoff[:4])
    reg = TaxAndCertificateService.build_tax_invoice_register(branch=b_id, year=yr)
    marked = 0
    memo_txt = (req.memo or "기존 홈택스 발행분 일괄 정리").strip()
    for inv in reg.get("invoices") or []:
        st = str(inv.get("status") or "DRAFT").upper()
        if st in ("ISSUED", "MODIFIED", "CANCELLED"):
            continue
        wd = str(inv.get("write_date") or "").replace("-", "")[:8]
        if not wd:
            bm = str(inv.get("billing_month") or "").replace("-", "")
            wd = (bm + "01")[:8] if len(bm) >= 6 else ""
        if wd and len(cutoff_ymd) == 8 and wd > cutoff_ymd:
            continue
        TaxAndCertificateService.update_tax_invoice_status(
            branch=b_id,
            room_no=inv["room_no"],
            billing_month=inv["billing_month"],
            status="ISSUED",
            memo=memo_txt,
            write_date=str(inv.get("write_date") or ""),
            supply_amount=inv.get("supply_amount"),
            tax_amount=inv.get("tax_amount"),
            app_source=APP_SRC,
        )
        marked += 1
    msg = (
        f"{cutoff} 이전 미발행 세금계산서 {marked}건을 '발행완료'로 일괄 처리했습니다."
        if marked
        else f"{cutoff} 이전 처리할 미발행 세금계산서가 없습니다."
    )
    return {"success": True, "marked_count": marked, "up_to_date": cutoff, "year": yr, "message": msg}


@router.get("/tax/export-csv")
def export_tax_csv(branch: str = "main", year: Optional[int] = None):
    ensure_pool_seeded()
    yr = year or date_today().year
    csv_body = TaxAndCertificateService.export_annual_tax_csv(branch=branch, year=yr)
    b_id = normalize_branch_id(branch)
    filename = f"rent3_tax_statement_{b_id}_{yr}.csv"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/tax/export-exempt-csv")
def export_exempt_housing_csv(branch: str = "main", year: Optional[int] = None):
    """주거용(면세) 주택임대 사업장현황신고(매년 2월 10일) 호실별 수입금액 명세 CSV 다운로드."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    yr = year or date_today().year
    csv_body = TaxAndCertificateService.export_exempt_housing_csv(branch=b_id, year=yr)
    filename = f"exempt_housing_status_{b_id}_{yr}.csv"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/tax/invoice-register")
def get_tax_invoice_register(branch: str = "main", year: Optional[int] = None, month: Optional[int] = None):
    """과세 호실 임차인 사업자 현황 및 월별/연간 세금계산서 발행 대장 조회."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    reg = TaxAndCertificateService.build_tax_invoice_register(branch=b_id, year=year, month=month)
    return {"success": True, **reg}


@router.get("/tax/export-hometax-csv")
def export_hometax_tax_invoice_csv(branch: str = "main", year: Optional[int] = None, month: Optional[int] = None):
    """국세청 홈택스 전자세금계산서 일괄발급 포맷(CSV) 다운로드."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    yr = year or date_today().year
    csv_body = TaxAndCertificateService.export_hometax_tax_invoice_csv(branch=b_id, year=yr, month=month)
    mo_suffix = f"_{month:02d}" if month else ""
    filename = f"hometax_tax_invoice_{b_id}_{yr}{mo_suffix}.csv"
    return Response(
        content=csv_body.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
