"""
apps/rent_dist/rent3_lessor/routers/rooms.py — 대시보드 · 호실 등록/공개/다음조건/예약취소 · 등기부 · 출입교부/도어락 · 건물 수정.
"""
import re
from typing import Any, Dict, List, Optional
from urllib.parse import quote
from fastapi import APIRouter, Request
from fastapi.responses import Response
from pydantic import BaseModel

from core.errors import DomainError, Forbidden
from apps.rent_dist._rent3_core import (
    Building,
    CheckOutSettlement,
    CoSignSession,
    Contract,
    DirectChat,
    EXPENSE_CATEGORIES,
    ExpiryRenewalCheck,
    Lessor,
    MaintenanceTicket,
    Outlay,
    Pay,
    RentBillingNotice,
    Room,
    TaxAndCertificateService,
    Tenant,
    connect,
    date_today,
    ensure_pool_seeded,
    listing_pdf,
    mailpay,
    normalize_branch_id,
    pool,
)
from apps.rent_dist._rent3_core.authz import claims_from
from apps.rent_dist._rent3_core.ops import TransferNotice
from apps.rent_dist._rent3_core.pool import now_iso
from ._deps import APP_SRC, _my_lessor, _parse_room_list, _pin_info, _reservation_summary

router = APIRouter()


class RoomCreateReq(BaseModel):
    branch: str = "main"
    room_no: str
    name: str = ""
    floor: int = 2
    area_sqm: float = 23.0
    room_category: str = "주거용 원룸"
    vat_applicable: bool = False
    deposit: int = 5000000
    monthly_rent: int = 500000
    maintenance_fee: int = 50000
    cleaning_fee: int = 0
    pay_timing: str = "후불"
    status_description: str = "신규 등록 풀옵션 호실"
    total_floors: int = 0
    direction: str = ""
    available_from: str = "즉시입주"
    is_published: bool = True
    pre_moveout_notice: Optional[bool] = None
    registry_accuracy_confirmed: bool = False
    require_registry: bool = False
    option_list: Optional[List[Any]] = None
    listing_spec: Optional[Dict[str, Any]] = None


class PublishToggleReq(BaseModel):
    is_published: bool


class DoorlockReq(BaseModel):
    new_pwd: str


class RoomVehicleReq(BaseModel):
    car_number: str = ""


class ReservationCancelReq(BaseModel):
    reason: str = ""


class NextTermsReq(BaseModel):
    deposit: Optional[int] = None
    monthly_rent: Optional[int] = None
    maintenance_fee: Optional[int] = None
    cleaning_fee: Optional[int] = None
    pay_timing: Optional[str] = None           # 후불 / 선불
    enforce_renewal_cap: bool = False           # 연장 계약 시작 창에서 저장 시 법정 5% 상한 검증
    clear: bool = False                         # 저장해 둔 다음 계약 조건 초안을 지운다


class RoomRegistryReadReq(BaseModel):
    attachment_data_url: str
    consent: bool = False


class RoomRegistryConfirmReq(BaseModel):
    checked_original: bool = False     # 인터넷등기소 원본과 직접 대조했음
    all_rooms: bool = False            # 같은 건물(지점)의 모든 호실에 같은 등기부를 적용


class ReleaseKeysReq(BaseModel):
    balance_checked: bool = False   # 임대인이 본인 계좌의 실제 입금 내역에서 잔금을 직접 확인함


class BuildingEditReq(BaseModel):
    branch: str = "main"
    building_name: str
    address: str = ""
    building_type: Optional[str] = None
    taxpayer_type: Optional[str] = None
    corp_roles: Optional[list[str]] = None
    owner_name: Optional[str] = None
    owner_phone: Optional[str] = None
    owner_account: Optional[str] = None
    owner_email: Optional[str] = None
    owner_business_number: Optional[str] = None
    biz_company_name: Optional[str] = None
    biz_type: Optional[str] = None
    biz_item: Optional[str] = None
    common_entrance_pwd: Optional[str] = None
    default_doorlock_pwd: Optional[str] = None
    wifi_info: Optional[str] = None
    manager_phone: Optional[str] = None
    property_value: Optional[int] = None
    vat_rooms: Optional[Any] = None
    income_tax_rooms: Optional[Any] = None
    is_multifamily: Optional[bool] = None
    is_registered_rental: Optional[bool] = None
    rental_reg_type: Optional[str] = None
    rental_reg_number: Optional[str] = None
    rental_obligation_start: Optional[str] = None
    rental_obligation_end: Optional[str] = None
    registered_rental_rooms: Optional[Any] = None
    rental_region: Optional[str] = None
    rental_boki_registered: Optional[str] = None
    operating_modules: Optional[list[str]] = None
    operating_profile: Optional[Dict[str, Any]] = None


@router.get("/dashboard")
def get_dashboard(request: Request, branch: str = "main", up_to_ym: Optional[str] = None, as_of_date: Optional[str] = None):
    ExpiryRenewalCheck.activate_due()           # 공개일이 된 사전 매물을 올린다(스케줄러가 없어 조회 때 확인)
    ensure_pool_seeded()
    from apps.rent_dist._rent3_core import feebilling as _fb, registered_rental as _rr_mod
    _fb.ensure_notices(branch=normalize_branch_id(branch))      # 이번 달 가맹비 청구·통보가 아직 없으면 만든다(여러 번 불러도 한 번만)
    b_id = normalize_branch_id(branch)
    ref_dt = RentBillingNotice._parse_ref_date(as_of_date)
    buildings = Building.all()
    bldg = Building.first(branch=b_id) or (buildings[0] if buildings else None)
    lessor = Lessor.get(bldg.id_lessor) if (bldg and bldg.id_lessor) else Lessor.first(branch=b_id)

    rooms = sorted(Room.find(branch=b_id), key=lambda r: r.room_no)
    tenants_by_id = {t.id: t for t in Tenant.find(branch=b_id)}

    room_cards: List[Dict[str, Any]] = []
    expiry_notice_rooms: List[Dict[str, Any]] = []
    target_ym = up_to_ym or date_today().isoformat()[:7]
    total_unpaid_branch = 0
    total_overdue_branch = 0     # 납입일이 지난 미납(연체)
    monthly_target = 0
    monthly_collected = 0
    monthly_unpaid = 0
    monthly_due_soon = 0
    monthly_overdue = 0
    for r in rooms:
        ct = Contract.get(r.active_contract_id) if r.active_contract_id else None
        ledger = ct.ledger(up_to_ym=up_to_ym) if ct else None
        if ledger:
            total_unpaid_branch += int(ledger["total_unpaid"])
            total_overdue_branch += int(ledger.get("overdue_unpaid", 0))
            cur_row = next((m for m in ledger.get("months", []) if m.get("ym") == target_ym), None)
            if cur_row:
                cur_unpaid = int(cur_row.get("unpaid", 0))
                monthly_target += int(cur_row.get("due", 0))
                monthly_collected += int(cur_row.get("paid", 0))
                monthly_unpaid += cur_unpaid
                if cur_row.get("phase") == "DUE_SOON":
                    monthly_due_soon += cur_unpaid
                else:
                    monthly_overdue += cur_unpaid
        tenant = tenants_by_id.get(r.id_tenant) if r.id_tenant else None
        exp_win = ct.expiry_window_status() if ct else None
        exp_chk = ExpiryRenewalCheck.for_contract(ct.id) if ct else None
        bill_sched = ct.billing_notice_schedule(as_of=ref_dt) if ct else None
        bill_notices = [bn.model_dump() for bn in RentBillingNotice.for_contract(ct.id, limit=5)] if ct else []
        pays = []
        if ct:
            pays = sorted(
                (x for x in Pay.find(id_contract=ct.id) if x.payment_kind == "MONTHLY_RENT"),
                key=lambda x: (x.paid_date, x.created_at),
                reverse=True,
            )[:60]
        card = {
            **r.model_dump(),
            "pays": [
                {
                    "id": x.id,
                    "paid_date": x.paid_date,
                    "billing_month": x.billing_month,
                    "rent": x.rent_amount,
                    "fee": x.maintenance_amount,
                    "total": x.total_amount,
                    "method": x.method or "TRANSFER",
                    "cash_receipt_no": "" if (not x.cash_receipt_no or str(x.cash_receipt_no).startswith("CASH-")) else str(x.cash_receipt_no),
                    "grp": x.deposit_group_id,
                    "grp_n": len([y for y in pays if x.deposit_group_id and y.deposit_group_id == x.deposit_group_id]),
                }
                for x in pays
            ],
            "is_occupied": r.is_occupied,
            "tenant": tenant.safe_dump() if tenant else None,
            "tenant_activated": bool(connect.activated(tenant)) if tenant else False,
            "contract": ct.model_dump() if ct else None,
            "ledger": ledger,
            "expiry_window": exp_win,
            "expiry_check": exp_chk.model_dump() if exp_chk else None,
            "reservation": _reservation_summary(r),
            "checkout_liability": ct.checkout_liability(r) if ct else None,       # 만기 전 퇴실 시 만기일(또는 새 임차인 입주 전)까지 이전 임차인이 부담할 월세
            "billing_schedule": bill_sched,
            "billing_notices": bill_notices,
            "terms_pdf_url": listing_pdf.listing_pdf_url(r.id),
            "registered_rental_cap": _rr_mod.cap_summary(r, bldg=bldg),
        }
        room_cards.append(card)
        if ct and ((exp_win and exp_win["in_6_to_2_months_window"]) or exp_chk is not None):
            expiry_notice_rooms.append({
                "room_no": r.room_no,
                "tenant_name": ct.tenant_name,
                "expiry_date": ct.expiry_date,
                "days_to_expiry": exp_win["days_to_expiry"] if exp_win else None,
                "notice_deadline_date": exp_win["notice_deadline_date"] if exp_win else "",
                "check_status": exp_chk.status if exp_chk else "UNREQUESTED",
            })

    payments = sorted(Pay.find(branch=b_id), key=lambda p: (p.paid_date, p.created_at), reverse=True)
    outlays = sorted((o for o in Outlay.find(branch=b_id) if not o.reference_only), key=lambda o: o.expense_date, reverse=True)
    tickets = sorted(MaintenanceTicket.find(branch=b_id), key=lambda t: t.updated_at, reverse=True)
    CheckOutSettlement.auto_confirm_due(branch=b_id)      # 송금 표시 뒤 7일 동안 이의가 없으면 자동 확정
    checkouts = sorted(CheckOutSettlement.find(branch=b_id), key=lambda c: c.updated_at, reverse=True)
    chats = sorted((c for c in DirectChat.find(branch=b_id) if not c.session_id), key=lambda c: c.created_at, reverse=True)[:30]   # 계약방 대화는 계약 화면에서
    cosign_sessions = sorted(CoSignSession.find(branch=b_id), key=lambda s: s.updated_at, reverse=True)
    recent_billing_notices = sorted(
        RentBillingNotice.find(branch=b_id), key=lambda x: x.created_at, reverse=True
    )[:15]
    fin = TaxAndCertificateService.branch_financial_summary(b_id)

    monthly_rate = round(monthly_collected * 100 / monthly_target) if monthly_target > 0 else 0

    return {
        "success": True,
        "today": date_today().isoformat(),
        "as_of_date": ref_dt.isoformat(),
        "pool_revision": pool().overview()["total_revision"],
        "branch": b_id,
        "branches": [{"branch": b.branch, "building_name": b.building_name} for b in buildings],
        "building": bldg.model_dump() if bldg else None,
        "lessor": lessor.safe_dump() if lessor else None,
        "features": {"mail": mailpay.feature_enabled()},
        "target_ym": target_ym,
        "monthly_target": monthly_target,
        "monthly_collected": monthly_collected,
        "monthly_unpaid": monthly_unpaid,
        "monthly_due_soon": monthly_due_soon,
        "monthly_overdue": monthly_overdue,
        "monthly_collection_rate": monthly_rate,
        "total_unpaid_branch": total_unpaid_branch,
        "total_overdue_branch": total_overdue_branch,
        "total_due_soon_branch": total_unpaid_branch - total_overdue_branch,
        "rooms": room_cards,
        "transfer_notices": [n.model_dump() for n in sorted(TransferNotice.find(branch=b_id), key=lambda x: x.created_at) if n.status == "PENDING"],
        "pin": _pin_info(request),
        "connect_requests": connect.pending_for_branch(b_id),
        "expiry_notice_rooms": expiry_notice_rooms,
        "listing_alerts": ExpiryRenewalCheck.lessor_listing_alerts(b_id),
        "renthome_reports": _rr_mod.pending_renthome_reports(b_id, as_of=ref_dt),
        "registered_contracts": _rr_mod.registered_contracts_overview(b_id, as_of=ref_dt),
        "obligation_tracker": _rr_mod.obligation_tracker(b_id, as_of=ref_dt),
        "guarantee_regions": [{"code": k, "label": v, "limit": _rr_mod.PRIORITY_REPAYMENT_LIMITS[k]} for k, v in _rr_mod.GUARANTEE_REGIONS.items()],
        "recent_billing_notices": [bn.model_dump() for bn in recent_billing_notices],
        "payments": [p.model_dump() for p in payments[:30]],
        "outlays": [{**o.model_dump(), "category_label": o.category_label} for o in outlays],
        "expense_categories": EXPENSE_CATEGORIES,
        "tickets": [t.model_dump() for t in tickets],
        "checkouts": [c.model_dump() for c in checkouts],
        "chats": [c.model_dump() for c in chats],
        "cosign_sessions": [s.model_dump() for s in cosign_sessions[:10]],
        "financial_summary": fin,
    }


def _sync_room_listing_draft(
    room: Room,
    req: RoomCreateReq,
    clean_fee: int,
    spec_norm: Optional[Dict[str, Any]],
    opts_norm: Optional[List[Dict[str, Any]]],
) -> None:
    """매물 공개 시 기존 계약/호실을 복제한 임시 계약 객체(LISTING_DRAFT)를 생성·갱신한다."""
    if not req.is_published:
        return
    spec_terms_str = "\n".join(listing_pdf.build_special_terms_from_spec(spec_norm, cleaning_fee=clean_fee)) if spec_norm else ""
    room.upsert_listing_draft_contract(
        deposit=req.deposit,
        monthly_rent=req.monthly_rent,
        maintenance_fee=req.maintenance_fee,
        cleaning_fee=clean_fee,
        pay_timing=req.pay_timing,
        move_in_date=req.available_from if re.match(r"^\d{4}-\d{2}-\d{2}$", str(req.available_from or "")) else "",
        vat_target=req.vat_applicable,
        option_snapshot=opts_norm,
        special_terms=spec_terms_str,
        app_source=APP_SRC,
    )


@router.post("/rooms")
def create_or_update_room(req: RoomCreateReq):
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    bldg = Building.first(branch=b_id)
    existing = Room.first(branch=b_id, room_no=req.room_no)
    # 승인된 가맹점만 매물을 공개할 수 있다. 심사 중에는 호실을 미리 준비(비공개)만 가능.
    lsr = Lessor.for_branch(b_id)
    if not Lessor.franchise_open(b_id):
        req.is_published = False
    if not existing and lsr and Room.count(branch=b_id) >= lsr.room_limit:
        raise DomainError(
            f"가맹점당 등록 가능 호실 수({lsr.room_limit}실)를 넘었습니다.",
            hint="더 등록하려면 관리자에게 한도 상향을 요청해 주세요.",
        )
    clean_fee = max(0, int(req.cleaning_fee or 0))
    spec_norm: Optional[Dict[str, Any]] = None
    opts_norm: Optional[List[Dict[str, Any]]] = None
    if req.listing_spec is not None:
        base_opts = existing.option_list if existing else None
        spec_norm = listing_pdf.normalize_listing_spec(req.listing_spec, base_opts)
        opts_norm = listing_pdf.options_to_room_list(spec_norm["options"])
    elif req.option_list is not None:
        opts_norm = listing_pdf.options_to_room_list(listing_pdf._clean_str_list(req.option_list))

    if existing:
        if req.is_published and bldg is not None and bldg.is_registered_rental_room(existing.room_no):
            from apps.rent_dist._rent3_core import registered_rental as _rr_cap
            _rr_cap.validate_new_lease_cap(existing, req.deposit, req.monthly_rent, bldg=bldg)
        if req.is_published and req.require_registry and not (existing.registry_checked and existing.registry_info):
            raise DomainError(
                "확정된 등기부등본이 없어 매물을 등록(공개)할 수 없습니다.",
                hint="먼저 [📜 등기부등본 등재]에서 호실 등기부등본을 확정 등록한 뒤 현황 일치·책임 확인을 체크해 주세요.",
            )
        if req.is_published and existing.registry_checked and existing.registry_info:
            if not req.registry_accuracy_confirmed:
                raise DomainError(
                    "업로드한 등기부등본이 현재 상태와 다름없음을 확인 체크해 주세요.",
                    hint="매물 공개 전 등재된 등기부등본의 권리관계(소유자·근저당·압류 등)가 현재 상태와 동일함을 임대인이 직접 확인해야 합니다.",
                )
            reg_info = dict(existing.registry_info or {})
            reg_info["lessor_accuracy_confirmed"] = True
            reg_info["lessor_accuracy_confirmed_at"] = now_iso()
            if lsr and lsr.name:
                reg_info["lessor_accuracy_confirmed_by"] = lsr.name
            existing.registry_info = reg_info
        if existing.is_occupied:
            if req.is_published:
                if not (req.pre_moveout_notice is True or existing.pre_moveout_notice):
                    raise DomainError(
                        "입주 중인 호실은 중도 퇴실 또는 만기 전출 확인 후 사전 매물로 등록할 수 있습니다.",
                        hint="세입자의 중도 퇴실 또는 전출 계획이 확인되었는지 체크하고 입주가능일을 지정해 주세요.",
                    )
                avail_clean = (req.available_from or "").strip()
                if not avail_clean or avail_clean == "즉시입주":
                    raise DomainError(
                        "입주 중인 호실은 '즉시입주'로 등록할 수 없습니다.",
                        hint="세입자 퇴실(전출) 예정일 이후의 입주가능일을 지정해 주세요.",
                    )
                existing.pre_moveout_notice = True
            elif req.pre_moveout_notice is False:
                existing.pre_moveout_notice = False
        if existing.is_occupied:
            # 입주 중: 현재 계약·방 값은 그대로 두고 '다음 세입자용 조건'만 임시로 저장한다(퇴실 확정 때 반영, 새 계약 체결 때 삭제)
            if req.is_published:
                prev_nl = dict(existing.next_listing or {})
                nl_doc: Dict[str, Any] = {
                    "name": req.name or existing.name,
                    "room_category": req.room_category,
                    "floor": req.floor,
                    "area_sqm": req.area_sqm,
                    "total_floors": req.total_floors,
                    "direction": req.direction,
                    "deposit": req.deposit,
                    "monthly_rent": req.monthly_rent,
                    "maintenance_fee": req.maintenance_fee,
                    "cleaning_fee": clean_fee,
                    "pay_timing": req.pay_timing,
                    "vat_applicable": req.vat_applicable,
                    "available_from": req.available_from,
                    "status_description": req.status_description,
                }
                if spec_norm is not None:
                    nl_doc["listing_spec"] = spec_norm
                    nl_doc["option_list"] = opts_norm
                else:
                    if prev_nl.get("listing_spec"):
                        nl_doc["listing_spec"] = prev_nl["listing_spec"]
                    if opts_norm is not None:
                        nl_doc["option_list"] = opts_norm
                    elif prev_nl.get("option_list"):
                        nl_doc["option_list"] = prev_nl["option_list"]
                existing.next_listing = nl_doc
                if existing.reservation() is None:
                    nt_sync = dict(existing.next_terms or {})
                    nt_sync.update({
                        "deposit": req.deposit,
                        "monthly_rent": req.monthly_rent,
                        "maintenance_fee": req.maintenance_fee,
                        "cleaning_fee": clean_fee,
                        "pay_timing": req.pay_timing,
                    })
                    if spec_norm is not None:
                        nt_sync["lease_term_months"] = spec_norm["lease_term_months"]
                    existing.next_terms = nt_sync
            else:
                existing.next_listing = {}
            _sync_room_listing_draft(existing, req, clean_fee, spec_norm, opts_norm)
            existing.is_published = req.is_published
            existing.save(action="room_prelisting_saved", app_source=APP_SRC)
            if req.is_published:
                listing_pdf.save_listing_pdf(existing, building=bldg, lessor=lsr)
                if existing.active_contract_id:
                    ExpiryRenewalCheck.cancel_pending_prelist(existing.active_contract_id, app_source=APP_SRC)
            msg = (
                f"{req.room_no}호가 전출 예정 사전 매물로 등록되었습니다. (현재 계약·방 값은 그대로이며, 퇴실이 확정되면 이 조건이 적용됩니다)"
                if existing.pre_moveout_notice
                else f"{req.room_no}호 정보가 저장되었습니다."
            )
            return {
                "success": True,
                "message": msg,
                "room": existing.model_dump(),
                "terms_pdf_url": listing_pdf.listing_pdf_url(existing.id),
            }
        existing.name = req.name or existing.name
        existing.floor = req.floor
        existing.area_sqm = req.area_sqm
        existing.total_floors = req.total_floors
        existing.direction = req.direction
        existing.available_from = req.available_from or "즉시입주"
        existing.room_category = req.room_category
        existing.vat_applicable = req.vat_applicable
        existing.deposit = req.deposit
        existing.monthly_rent = req.monthly_rent
        existing.maintenance_fee = req.maintenance_fee
        existing.cleaning_fee = clean_fee
        existing.pay_timing = req.pay_timing
        existing.status_description = req.status_description
        if spec_norm is not None:
            existing.listing_spec = spec_norm
            existing.option_list = opts_norm or []
        elif opts_norm is not None:
            existing.option_list = opts_norm
        existing.is_published = req.is_published
        _sync_room_listing_draft(existing, req, clean_fee, spec_norm, opts_norm)
        existing.save(action="room_updated", app_source=APP_SRC)
        listing_pdf.save_listing_pdf(existing, building=bldg, lessor=lsr)
        msg = (
            f"{req.room_no}호가 전출 예정 사전 매물로 등록되었습니다."
            if existing.is_occupied and existing.pre_moveout_notice
            else f"{req.room_no}호 정보가 저장되었습니다."
        )
        return {
            "success": True,
            "message": msg,
            "room": existing.model_dump(),
            "terms_pdf_url": listing_pdf.listing_pdf_url(existing.id),
        }

    room = Room(
        id=f"room_{b_id}_{req.room_no}",
        branch=b_id,
        id_building=bldg.id if bldg else "",
        room_no=req.room_no,
        name=req.name or f"{req.room_no}호 ({req.room_category})",
        floor=req.floor,
        area_sqm=req.area_sqm,
        total_floors=req.total_floors,
        direction=req.direction,
        available_from=req.available_from or "즉시입주",
        room_category=req.room_category,
        vat_applicable=req.vat_applicable,
        deposit=req.deposit,
        monthly_rent=req.monthly_rent,
        maintenance_fee=req.maintenance_fee,
        cleaning_fee=clean_fee,
        pay_timing=req.pay_timing,
        status_description=req.status_description,
        option_list=opts_norm or [],
        listing_spec=spec_norm or {},
        is_published=req.is_published,
    ).save(action="room_created", app_source=APP_SRC)
    listing_pdf.save_listing_pdf(room, building=bldg, lessor=lsr)
    return {
        "success": True,
        "message": f"신규 {room.room_no}호가 등록되었습니다.",
        "room": room.model_dump(),
        "terms_pdf_url": listing_pdf.listing_pdf_url(room.id),
    }


@router.post("/rooms/{room_id}/next-terms")
def save_room_next_terms(room_id: str, req: NextTermsReq):
    """입주 중인 호실의 '다음 계약 조건'을 저장한다(임대인). 지금 계약 조건은 만기(퇴실)까지 그대로이고,
    신규 임차인 입주 또는 연장 적용 시 현재 계약 조건을 대체한다. 공개되거나 임차인에게 보이지 않는다."""
    room = Room.require(room_id)
    if not room.is_occupied:
        raise DomainError("입주 중인 호실의 다음 계약 조건만 임시 저장할 수 있습니다.", hint="빈 호실은 임대매물 등록 화면에서 조건을 바로 고치세요.")
    if room.reservation() is not None:
        raise DomainError("이미 다음 계약(연장 또는 예약)이 체결되어 조건을 바꿀 수 없습니다.", hint="체결된 예약 계약을 취소한 뒤 다시 저장해 주세요.")
    if req.clear:
        room.next_terms = {}
        room.save(action="room_next_terms_cleared", app_source=APP_SRC)
        return {"success": True, "level": "success", "message": f"{room.room_no}호 다음 계약 조건 초안을 지웠습니다.", "room": room.model_dump()}
    draft = dict(room.next_terms or {})
    for k in ("deposit", "monthly_rent", "maintenance_fee", "cleaning_fee"):
        v = getattr(req, k)
        if v is None:
            continue
        if int(v) < 0:
            raise DomainError("금액은 0 이상이어야 합니다.")
        draft[k] = int(v)
    if req.pay_timing is not None:
        if req.pay_timing not in ("후불", "선불"):
            raise DomainError("월세 납부 시기는 후불 또는 선불이어야 합니다.")
        draft["pay_timing"] = req.pay_timing
    if not draft:
        raise DomainError("저장할 조건을 입력해 주세요.")
    if req.enforce_renewal_cap and room.active_contract_id:
        ct = Contract.get(room.active_contract_id)
        if ct is not None:
            ct.validate_renewal_cap(
                new_deposit=int(draft.get("deposit", ct.deposit)),
                new_rent=int(draft.get("monthly_rent", ct.monthly_rent)),
            )
    room.next_terms = draft
    if room.pre_moveout_notice and room.next_listing:
        nl = dict(room.next_listing)
        for k in ("deposit", "monthly_rent", "maintenance_fee", "cleaning_fee", "pay_timing"):
            if k in draft:
                nl[k] = draft[k]
        room.next_listing = nl
    room.save(action="room_next_terms_saved", app_source=APP_SRC)
    return {
        "success": True,
        "level": "success",
        "message": f"{room.room_no}호 다음 계약 조건을 저장했습니다. 현재 계약은 전출·만기까지 유지되며 신규 입주·연장 시 자동 대체됩니다.",
        "hint": "신규 입주자 계약·연장 재계약·사전 매물 공개에 이 조건이 자동 적용됩니다.",
        "room": room.model_dump(),
    }


@router.post("/rooms/{room_id}/reservation/cancel")
def cancel_room_reservation(room_id: str, req: ReservationCancelReq):
    """퇴실 전에 미리 체결한 예약 계약을 취소한다(임대인). 호실은 전출 예정 사전 매물로 다시 공개된다. 받은 계약금 반환은 당사자가 직접 처리한다."""
    room = Room.require(room_id)
    ct = room.cancel_reservation(reason=req.reason, app_source=APP_SRC)
    if ct.renews_contract_id:
        return {
            "success": True,
            "level": "success",
            "message": f"{room.room_no}호 연장 재계약 예약({ct.tenant_name}님)을 취소했습니다. 만기까지는 현재 계약 조건이 그대로 적용됩니다.",
            "hint": "연장을 다시 진행하려면 만기통보에서 연장 예고를 새로 보내 주세요.",
            "room": room.model_dump(),
        }
    return {
        "success": True,
        "level": "success",
        "message": f"{room.room_no}호 예약 계약({ct.tenant_name}님)을 취소했습니다. 호실은 전출 예정 사전 매물로 다시 공개됩니다.",
        "hint": f"이미 받은 계약금({ct.contract_deposit:,}원)이 있으면 임차인에게 직접 반환해 주세요.",
        "room": room.model_dump(),
    }


@router.post("/rooms/{room_id}/publish")
def toggle_room_publish(room_id: str, req: PublishToggleReq):
    room = Room.require(room_id)
    if req.is_published and not Lessor.franchise_open(room.branch):
        raise Forbidden(
            "가맹 승인 후에 매물을 공개할 수 있습니다.",
            hint="관리자의 가맹 심사가 끝나면 공개할 수 있어요. 심사 상태는 임대인 화면 상단에서 확인하세요.",
        )
    if req.is_published and room.is_occupied and not room.pre_moveout_notice:
        raise DomainError(
            "입주 중인 호실은 전출 예정 확인과 입주가능일을 지정해 임대매물 등록 화면에서 사전 공개해 주세요.",
        )
    room.is_published = req.is_published
    if not req.is_published and room.is_occupied:
        room.pre_moveout_notice = False
        room.next_listing = {}
        if room.active_contract_id:
            ExpiryRenewalCheck.cancel_pending_prelist(room.active_contract_id, app_source=APP_SRC)
    room.save(action="room_publish_toggled", app_source=APP_SRC)
    state_label = "직거래 매물 공개" if room.is_published else "매물 비공개"
    return {
        "success": True,
        "message": f"{room.room_no}호가 '{state_label}' 상태로 전환되었습니다 (임차인 앱 즉시 반영).",
        "room": room.model_dump(),
    }


@router.get("/rooms/{room_id}/promo")
def get_room_promo(room_id: str, request: Request):
    """호실의 5대 채널(당근, 피터팬, 에타, 블로그, 카톡) 멀티채널 원클릭 홍보 텍스트 생성."""
    room = Room.require(room_id)
    lsr = _my_lessor(room.branch)
    bldg = Building.get(room.id_building) if room.id_building else Building.first(branch=room.branch)

    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme or "https"
    base_url = f"{proto}://{host}" if host else ""

    from apps.rent_dist._rent3_core import promo
    data = promo.generate_promo(room, building=bldg, lessor=lsr, base_url=base_url)
    return {"success": True, "promo": data, "terms_pdf_url": listing_pdf.listing_pdf_url(room.id)}


@router.get("/rooms/{room_id}/terms.pdf")
def get_lessor_room_terms_pdf(room_id: str, download: int = 0):
    """임대인이 본인 호실의 표준 임대조건 안내서 PDF 를 미리보기/다운로드한다(비공개 호실도 허용)."""
    ensure_pool_seeded()
    room = Room.require(room_id)
    bldg = Building.get(room.id_building) if room.id_building else Building.first(branch=room.branch)
    lsr = _my_lessor(room.branch)
    pdf_bytes = listing_pdf.build_listing_terms_pdf(room, building=bldg, lessor=lsr)
    disp = "attachment" if download else "inline"
    fname_ascii = f"rent3_terms_{room.room_no}.pdf"
    fname_utf8 = quote(f"{(bldg.building_name if bldg else room.branch)}_{room.room_no}호_표준임대조건서.pdf")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'{disp}; filename="{fname_ascii}"; filename*=UTF-8\'\'{fname_utf8}',
            "X-Frame-Options": "SAMEORIGIN",
        },
    )


@router.post("/rooms/{room_id}/registry/read")
def room_registry_read(room_id: str, req: RoomRegistryReadReq):
    """등기사항증명서(PDF·사진)를 올리면 보관하고 AI 로 읽어 '확인 대기'로 저장한다(확정은 /registry/confirm)."""
    from apps.rent_dist._rent3_core import roomregistry as rr
    room = Room.require(room_id)
    info = rr.read(room, req.attachment_data_url, req.consent)
    return {"success": True, "message": "등기부를 읽었습니다. 아래 내용을 원본과 대조한 뒤 [확인 완료]를 눌러 주세요.", "registry": info}


@router.post("/rooms/{room_id}/registry/confirm")
def room_registry_confirm(room_id: str, req: RoomRegistryConfirmReq):
    from apps.rent_dist._rent3_core import roomregistry as rr
    room = Room.require(room_id)
    if not req.checked_original:
        raise DomainError("원본과 대조했는지 확인해 주세요.", hint="인터넷등기소 원본과 AI 가 읽은 값을 비교한 뒤 체크해 주세요.")
    res = rr.confirm(room, all_rooms=req.all_rooms)
    return {
        "success": True,
        "message": f"{room.room_no}호 등기부를 확인 완료로 기록했습니다" + (f" (같은 건물 {res['shared']}개 호실에도 적용)." if res["shared"] else "."),
        **res,
    }


@router.get("/rooms/{room_id}/registry/doc")
def get_lessor_room_registry_doc(room_id: str, download: int = 0):
    """임대인이 자기 호실에 올려 둔 등기부등본 파일(PDF·사진)을 미리보기/다운로드한다."""
    from apps.rent_dist._rent3_core import roomregistry as rr
    room = Room.require(room_id)
    doc = rr.doc_path(room, allow_pending=True)
    if not doc:
        raise DomainError("등록된 등기부등본 파일이 없습니다.", hint="먼저 등기부등본(PDF·사진)을 올려서 읽어 주세요.")
    path, mime, fname = doc
    with open(path, "rb") as fp:
        raw = fp.read()
    disp = "attachment" if download else "inline"
    fname_utf8 = quote(f"등기부등본_{room.room_no}호{fname[fname.rfind('.'):] if '.' in fname else '.pdf'}")
    return Response(
        content=raw,
        media_type=mime,
        headers={
            "Content-Disposition": f'{disp}; filename="{fname}"; filename*=UTF-8\'\'{fname_utf8}',
            "X-Frame-Options": "SAMEORIGIN",
            "Cache-Control": "no-store, max-age=0",
        },
    )


@router.post("/rooms/{room_id}/building-ledger/read")
def room_building_ledger_read(room_id: str, req: RoomRegistryReadReq):
    """건축물대장(PDF·사진)을 올리면 보관하고 AI 로 읽어 '확인 대기'로 저장한다(확정은 /building-ledger/confirm)."""
    from apps.rent_dist._rent3_core import roomregistry as rr
    room = Room.require(room_id)
    info = rr.read_building_ledger(room, req.attachment_data_url, req.consent)
    return {
        "success": True,
        "message": "건축물대장을 읽었습니다. 아래 내용을 확인한 뒤 [완료]를 눌러 주세요.",
        "building_ledger": info,
    }


@router.post("/rooms/{room_id}/building-ledger/confirm")
def room_building_ledger_confirm(room_id: str, req: RoomRegistryConfirmReq):
    from apps.rent_dist._rent3_core import roomregistry as rr
    room = Room.require(room_id)
    if not req.checked_original:
        raise DomainError("이상 없음을 확인했는지 체크해 주세요.", hint="정부24 원본과 AI 가 읽은 값을 비교한 뒤 체크해 주세요.")
    res = rr.confirm_building_ledger(room, all_rooms=req.all_rooms)
    return {
        "success": True,
        "message": f"{room.room_no}호 건축물대장을 확인 완료로 기록했습니다" + (f" (같은 건물 {res['shared']}개 호실에도 적용)." if res["shared"] else "."),
        **res,
    }


@router.get("/rooms/{room_id}/building-ledger/doc")
def get_lessor_room_building_doc(room_id: str, download: int = 0):
    """임대인이 자기 호실에 올려 둔 건축물대장 파일(PDF·사진)을 미리보기/다운로드한다."""
    from apps.rent_dist._rent3_core import roomregistry as rr
    room = Room.require(room_id)
    doc = rr.building_doc_path(room, allow_pending=True)
    if not doc:
        raise DomainError("등록된 건축물대장 파일이 없습니다.", hint="먼저 건축물대장(PDF·사진)을 올려서 읽어 주세요.")
    path, mime, fname = doc
    with open(path, "rb") as fp:
        raw = fp.read()
    disp = "attachment" if download else "inline"
    fname_utf8 = quote(f"건축물대장_{room.room_no}호{fname[fname.rfind('.'):] if '.' in fname else '.pdf'}")
    return Response(
        content=raw,
        media_type=mime,
        headers={
            "Content-Disposition": f'{disp}; filename="{fname}"; filename*=UTF-8\'\'{fname_utf8}',
            "X-Frame-Options": "SAMEORIGIN",
            "Cache-Control": "no-store, max-age=0",
        },
    )


@router.post("/rooms/{room_id}/release-keys")
def release_keys(room_id: str, req: ReleaseKeysReq, request: Request):
    """입주일 잔금 입금을 확인하고 도어락·공동현관 정보를 임차인에게 교부한다 (임차인 화면에서 즉시 열림)."""
    room = Room.require(room_id)
    ct = Contract.get(room.active_contract_id) if room.active_contract_id else None
    if (ct is None or ct.keys_released is not False) and getattr(room, "reserved_contract_id", ""):
        res_ct = Contract.get(room.reserved_contract_id)
        if res_ct is not None and res_ct.keys_released is False:
            ct = res_ct
    if ct is None or ct.keys_released is not False:
        raise DomainError("교부 대기 중인 계약이 없습니다.", hint="이미 교부했거나 잠금 대상이 아닌 계약입니다.")
    br = ct.balance_registry or {}
    if br.get("changed"):
        raise DomainError(
            "임차인이 잔금일 등기부에서 변동을 신고했습니다. 교부할 수 없습니다.",
            hint="등기부를 함께 확인해 변동이 해소되거나 합의된 뒤 임차인이 다시 '변동 없음'으로 확인해야 합니다. 필요하면 본사에 문의하세요.",
        )
    if ct.mortgage_cleanup_required and not br.get("mortgage_cleared"):
        raise DomainError(
            "잔금 시 근저당 말소 특약이 있는 계약입니다. 근저당 말소가 확인되지 않았습니다.",
            hint="선순위 근저당을 말소하고, 임차인이 말소된 등기부를 확인한 뒤에 교부할 수 있습니다.",
        )
    if ct.insurance_proof_required and not (ct.insurance_proof or {}).get("policy_no"):
        raise DomainError(
            "임차인이 '보증보험 가입 예정'으로 계약했고, 가입 증빙이 아직 제출되지 않았습니다.",
            hint="임차인이 보증기관·증권번호를 제출해야 교부할 수 있습니다. 가입이 거절되면 계약서의 특약에 따라 계약은 무효이고 계약금은 반환됩니다.",
        )
    if not br.get("checked_at"):
        raise DomainError(
            "임차인의 잔금일 등기부 확인이 아직 없습니다.",
            hint="잔금일에 임차인이 인터넷등기소에서 직접 등기부를 열람하고 변동 없음을 확인해야 합니다.",
        )
    if not req.balance_checked:
        raise DomainError(
            "본인 계좌의 실제 입금 내역에서 잔금을 직접 확인해야 교부할 수 있습니다.",
            hint="임차인이 보여 주는 이체 완료 화면은 위조될 수 있습니다.",
        )
    who = (claims_from(request) or {}).get("u", "")
    ct.keys_released, ct.keys_released_at, ct.keys_released_by = True, now_iso(), who
    ev = dict((br.get("evidence") or {}))
    if not ev.get("room_registry_updated") and (br.get("read") or {}).get("file"):
        from apps.rent_dist._rent3_core import roomregistry as rr
        if rr.overwrite_from_balance(room, ct, br.get("read") or {}, app_source=APP_SRC):
            ev["room_registry_updated"] = True
            ev["room_registry_updated_at"] = now_iso()
            ct.balance_registry = {**br, "evidence": ev}
    ct.save(action="keys_released", app_source=APP_SRC)
    try:
        from apps.rent_dist._rent3_core import contract_pdf
        contract_pdf.save_contract_pdf(ct)
    except Exception:
        pass
    try:
        from apps.rent_dist._rent3_core import webpush
        if ct.id_tenant:
            webpush.notify_tenant(
                ct.id_tenant,
                title=f"🔑 {room.room_no}호 도어락 · 최종 계약서 도착",
                body="잔금 입금이 확인되었습니다. 내 집 앱에서 도어락 번호와 잔금 포함 최종 계약서 PDF를 확인하세요.",
                url=f"/rent3_tenant/?tenant={ct.id_tenant}&svc=door",
                tag=f"keys-released-{ct.id}",
            )
    except Exception:
        pass
    return {
        "success": True,
        "message": f"{room.room_no}호 도어락·공동현관 정보를 임차인에게 교부했습니다 (임차인 화면에 즉시 열립니다).",
        "contract": ct.model_dump(),
    }


@router.post("/rooms/{room_id}/doorlock")
def change_doorlock(room_id: str, req: DoorlockReq):
    room = Room.require(room_id)
    room.update_doorlock(req.new_pwd, app_source=APP_SRC)
    return {
        "success": True,
        "message": f"{room.room_no}호 도어락 비밀번호가 변경되어 입주자 정보에도 반영되었습니다.",
        "room": room.model_dump(),
    }


@router.post("/rooms/{room_id}/vehicle")
def update_room_vehicle(room_id: str, req: RoomVehicleReq):
    """임대인이 호실 입주자의 등록 차량(주차) 번호를 직접 등록·수정·해제한다."""
    room = Room.require(room_id)
    tenant = Tenant.get(room.id_tenant) if room.id_tenant else None
    if tenant is None:
        raise DomainError("입주 중인 임차인이 없어 차량 번호를 등록할 수 없습니다.", hint="공실은 입주 후 등록해 주세요.")
    car = req.car_number.strip()
    tenant.car_number = car
    tenant.save(action="room_vehicle_updated", app_source=APP_SRC)
    return {
        "success": True,
        "message": f"{room.room_no}호 등록 차량을 '{car}'(으)로 저장했습니다." if car else f"{room.room_no}호 등록 차량 정보를 해제했습니다.",
        "car_number": car,
    }


@router.post("/building/edit")
def edit_building(req: BuildingEditReq):
    """건물 기본·부동산 종류·건물주/사업자·지자체 등록 임대사업자·과세 호실·공용정보 일괄 수정."""
    ensure_pool_seeded()
    from apps.rent_dist._rent3_core.domains.models_property import (
        BUILDING_TYPES,
        SINGLE_REGISTRY_BUILDING_TYPES,
        TAXPAYER_TYPES,
        UNIT_REGISTRY_BUILDING_TYPES,
        normalize_operating_profile,
        resolve_auto_vat,
    )
    name = req.building_name.strip()
    if not name:
        raise DomainError("건물 이름을 입력해 주세요.")
    b = Building.first(branch=normalize_branch_id(req.branch))
    if not b:
        raise DomainError("건물 정보를 찾을 수 없습니다.")
    b.building_name, b.address = name, req.address.strip()
    if req.building_type is not None:
        bt = str(req.building_type or "").strip().upper()
        if bt and bt not in BUILDING_TYPES:
            raise DomainError("부동산 종류 값이 올바르지 않습니다.")
        b.building_type = bt
        if bt in SINGLE_REGISTRY_BUILDING_TYPES:
            b.is_multifamily = True
        elif bt in UNIT_REGISTRY_BUILDING_TYPES:
            b.is_multifamily = False
    if req.is_multifamily is not None:
        bt_now = str(b.building_type or "").upper()
        if bt_now in SINGLE_REGISTRY_BUILDING_TYPES:
            b.is_multifamily = True
        elif bt_now in UNIT_REGISTRY_BUILDING_TYPES:
            b.is_multifamily = False
        else:
            b.is_multifamily = bool(req.is_multifamily)
    if req.taxpayer_type is not None:
        tp = str(req.taxpayer_type or "").strip().upper()
        if tp and tp not in TAXPAYER_TYPES:
            raise DomainError("임대인 사업자 유형 값이 올바르지 않습니다.")
        b.taxpayer_type = tp
    if req.corp_roles is not None:
        allowed = ("대표", "임원", "경리", "현장 관리인", "세무사")
        if any(r not in allowed for r in req.corp_roles):
            raise DomainError("법인 구성원 역할 값이 올바르지 않습니다.")
        # 대표는 법인에 반드시 있다
        b.corp_roles = [r for r in allowed if r == "대표" or r in req.corp_roles] if req.corp_roles else []
    if req.biz_company_name is not None:
        b.biz_company_name = req.biz_company_name.strip()[:80]
    if req.biz_type is not None:
        b.biz_type = req.biz_type.strip()[:60]
    if req.biz_item is not None:
        b.biz_item = req.biz_item.strip()[:80]
    if req.common_entrance_pwd is not None:
        b.common_entrance_pwd = req.common_entrance_pwd.strip()[:40]
    if req.default_doorlock_pwd is not None:
        b.default_doorlock_pwd = req.default_doorlock_pwd.strip()[:40]
    if req.wifi_info is not None:
        b.wifi_info = req.wifi_info.strip()[:120]
    if req.manager_phone is not None:
        b.manager_phone = req.manager_phone.strip()[:40]
    if req.property_value is not None and int(req.property_value) >= 0:
        b.property_value = int(req.property_value)
    if req.vat_rooms is not None:
        b.vat_rooms = _parse_room_list(req.vat_rooms)
    if req.income_tax_rooms is not None:
        b.income_tax_rooms = _parse_room_list(req.income_tax_rooms)
    if req.is_registered_rental is not None:
        b.is_registered_rental = bool(req.is_registered_rental)
    if req.rental_reg_type is not None:
        from apps.rent_dist._rent3_core import registered_rental as _rr_mod
        b.rental_reg_type = _rr_mod.normalize_reg_type(req.rental_reg_type)
    if req.rental_reg_number is not None:
        b.rental_reg_number = str(req.rental_reg_number or "").strip()[:60]
    if req.rental_obligation_start is not None:
        b.rental_obligation_start = str(req.rental_obligation_start or "").strip()[:10]
    if req.rental_obligation_end is not None:
        b.rental_obligation_end = str(req.rental_obligation_end or "").strip()[:10]
    if req.registered_rental_rooms is not None:
        b.registered_rental_rooms = _parse_room_list(req.registered_rental_rooms)
    if req.rental_region is not None:
        from apps.rent_dist._rent3_core import registered_rental as _rr_reg
        rg = str(req.rental_region or "").strip().upper()
        if rg and rg not in _rr_reg.GUARANTEE_REGIONS:
            raise DomainError("보증 판정 지역 값이 올바르지 않습니다.")
        b.rental_region = rg
    if req.rental_boki_registered is not None:
        bk = str(req.rental_boki_registered or "").strip().upper()
        if bk not in ("", "Y", "N"):
            raise DomainError("부기등기 여부 값이 올바르지 않습니다.")
        b.rental_boki_registered = bk
    if req.operating_profile is not None or req.operating_modules is not None:
        cur_prof = {**(b.operating_profile or {}), **(req.operating_profile or {})}
        cur_prof["taxpayer_type"] = b.taxpayer_type or cur_prof.get("taxpayer_type") or "UNREGISTERED"
        own_list = list(cur_prof.get("ownership_options") or [])
        if b.is_registered_rental:
            if "registered_rental" not in own_list:
                own_list.append("registered_rental")
            cur_prof["rental_reg_type"] = b.rental_reg_type or cur_prof.get("rental_reg_type") or "LONG_10Y"
        else:
            own_list = [x for x in own_list if x != "registered_rental"]
        cur_prof["ownership_options"] = own_list
        if b.corp_roles:
            cur_prof["corp_roles"] = list(b.corp_roles)
        if req.operating_modules is not None:
            cur_prof["modules"] = list(req.operating_modules)
        b.operating_profile = normalize_operating_profile(cur_prof)
    b.save(action="building_edited", app_source=APP_SRC)

    lsr = Lessor.get(b.id_lessor) if b.id_lessor else Lessor.first(branch=b.branch)
    if lsr is not None and any(
        x is not None for x in (req.owner_name, req.owner_phone, req.owner_account, req.owner_email, req.owner_business_number)
    ):
        lsr_changed = False
        if req.owner_name is not None and req.owner_name.strip() and req.owner_name.strip() != lsr.name:
            lsr.name = req.owner_name.strip()[:60]
            lsr_changed = True
        if req.owner_phone is not None and req.owner_phone.strip() != (lsr.phone or ""):
            lsr.phone = req.owner_phone.strip()[:40]
            lsr_changed = True
        if req.owner_account is not None and req.owner_account.strip() != (lsr.account_number or ""):
            lsr.account_number = req.owner_account.strip()[:80]
            lsr_changed = True
        if req.owner_email is not None and req.owner_email.strip() != (lsr.email or ""):
            lsr.email = req.owner_email.strip()[:120]
            lsr_changed = True
        if req.owner_business_number is not None and req.owner_business_number.strip() != (lsr.business_number or ""):
            lsr.business_number = req.owner_business_number.strip()[:40]
            lsr_changed = True
        if lsr_changed:
            lsr.save(action="lessor_edited_from_building", app_source=APP_SRC)

    if req.vat_rooms is not None:
        for rm in Room.find(branch=b.branch):
            is_vr = b.is_vat_room(rm.room_no)
            if bool(rm.vat_applicable) != is_vr:
                rm.vat_applicable = is_vr
                rm.save(action="room_vat_synced_from_building", app_source=APP_SRC)
        for ct_cur in Contract.find(branch=b.branch):
            if ct_cur.status not in ("ACTIVE", "SCHEDULED"):
                continue
            is_vr = b.is_vat_room(ct_cur.room_no)
            req_inv = bool(ct_cur.tax_invoice_requested or ct_cur.tenant_business_number)
            vt, vs = resolve_auto_vat(is_vr, req_inv)
            new_vat = ct_cur.compute_vat() if (ct_cur.vat_target == vt and ct_cur.vat_separate == vs) else None
            if ct_cur.vat_target != vt or ct_cur.vat_separate != vs or (new_vat is not None and ct_cur.vat != new_vat):
                ct_cur.vat_target = vt
                ct_cur.vat_separate = vs
                ct_cur.vat = ct_cur.compute_vat()
                ct_cur.save(action="contract_vat_synced_from_building", app_source=APP_SRC)
    return {
        "success": True,
        "message": f"건물 정보를 저장했습니다 ({b.building_name}).",
        "building": b.model_dump(),
        "lessor": lsr.safe_dump() if lsr else None,
    }


@router.get("/rooms/{room_id}/history")
def get_room_contract_history(room_id: str):
    """한 호실에 기간별로 이어진 계약 객체(ENDED → ACTIVE → SCHEDULED)와 수납 합계 타임라인을 반환한다."""
    ensure_pool_seeded()
    room = Room.require(room_id)
    return {
        "success": True,
        "room_id": room.id,
        "room_no": room.room_no,
        "draft_contract_id": room.draft_contract_id or "",
        "history": room.room_contract_history(),
    }


@router.get("/public-data/building-ledger")
def lookup_lessor_building_ledger(
    room_id: str = "",
    address: str = "",
    room_no: str = "",
    branch: str = "",
):
    """임대인 매물 등록·호실 관리용 국토부 건축물대장 자동 조회 (면적·층수·주용도·위반건축물 여부)."""
    ensure_pool_seeded()
    room = Room.get(room_id) if room_id else None
    b_id = normalize_branch_id(branch or (room.branch if room else ""))
    b = Building.first(branch=b_id) if b_id else None
    addr = (address or (b.address if b else "")).strip()
    rno = (room_no or (room.room_no if room else "")).strip()
    from apps.rent_dist._rent3_core import public_data
    ledger = public_data.fetch_building_ledger(
        address=addr,
        room_no=rno,
        branch=b_id,
        fallback_area=float(room.area_sqm or 0) if room else 0.0,
        fallback_floors=int(room.total_floors or 0) if room else 0,
    )
    return {"success": True, "ledger": ledger}
