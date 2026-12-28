"""
apps/rent_dist/rent3_lessor/routers/modes.py — 7가지 확장 임대·관리 유형 전용 REST API.

  - GET  /modes/overview              : 활성화된 7가지 유형별 실시간 요약(공동명의·상가임대차·위탁정산·단기현황·특수자산·공공3자·비영리)
  - POST /modes/profile-config        : 공동명의 지분·위탁관리 수수료·전대동의·단기설정·비영리 고유번호증·3축 프로필 저장
  - POST /modes/meter-calc            : 상가·호실 계량기(전기·수도·가스) 검침 정산 계산
  - POST /modes/short-term-quote      : 단기임대·고시원 일/주/월 선불 요금 계산
  - POST /modes/special-assets        : 주차장·창고·지산·토지 특수자산 대장 항목 등록/수정
  - DELETE /modes/special-assets/{id} : 특수자산 대장 항목 삭제
  - POST /modes/public-leases         : LH·SH 공공지원 3자 계약(보증금 분리) 등록/수정
  - DELETE /modes/public-leases/{id}  : 공공 3자 계약 항목 삭제
"""
from __future__ import annotations

from datetime import date
from typing import Any, Dict, List, Optional
from uuid import uuid4

from fastapi import APIRouter
from pydantic import BaseModel, Field

from core.errors import DomainError
from apps.rent_dist._rent3_core import (
    Building,
    Contract,
    Outlay,
    Pay,
    Room,
    TaxAndCertificateService,
    ensure_pool_seeded,
    normalize_branch_id,
    rental_modes as rm,
)
from apps.rent_dist._rent3_core.domains.models_property import normalize_operating_profile
from ._deps import APP_SRC

router = APIRouter(prefix="/modes")


class ProfileConfigReq(BaseModel):
    branch: str = "main"
    operating_profile: Dict[str, Any] = Field(default_factory=dict)


class MeterCalcReq(BaseModel):
    items: List[Dict[str, Any]] = Field(default_factory=list)


class ShortTermQuoteReq(BaseModel):
    check_in: str
    check_out: str
    rate_amount: int
    billing_unit: str = "MONTHLY"
    security_deposit: int = 0
    cleaning_fee: int = 0


class SpecialAssetReq(BaseModel):
    branch: str = "main"
    id: str = ""
    slot_code: str
    asset_kind: str = "PARKING"
    tenant_name: str = ""
    phone: str = ""
    vehicle_or_detail: str = ""
    monthly_fee: int = 0
    start_date: str = ""
    end_date: str = ""
    status: str = "ACTIVE"


class PublicLeaseReq(BaseModel):
    branch: str = "main"
    id: str = ""
    room_no: str
    agency: str = "LH"
    tenant_name: str = ""
    agency_deposit: int = 0
    tenant_deposit: int = 0
    tenant_monthly_rent: int = 0
    support_end_date: str = ""
    memo: str = ""


def _require_bldg(branch: str) -> Building:
    ensure_pool_seeded()
    b = Building.first(branch=normalize_branch_id(branch))
    if not b:
        raise DomainError("건물 정보를 찾을 수 없습니다.")
    return b


@router.get("/overview")
def modes_overview(
    branch: str = "main",
    ym: Optional[str] = None,
    year: Optional[int] = None,
    mode: str = "all",
) -> Dict[str, Any]:
    """7가지 확장 유형 실시간 요약. `mode`를 지정하면 해당 유형만 지연 계산해 I/O와 응답 시간을 최소화한다."""
    b = _require_bldg(branch)
    b_id = b.branch
    prof = b.operating_profile or {}
    today = date.today()
    target_ym = (ym or "").strip()[:7] or f"{today.year:04d}-{today.month:02d}"
    yr = int(year or target_ym[:4])
    req_mode = (mode or "all").strip().lower()
    want = lambda key: req_mode in ("all", "", key)

    out: Dict[str, Any] = {
        "success": True,
        "branch": b_id,
        "ym": target_ym,
        "year": yr,
        "mode": req_mode or "all",
        "operating_profile": prof,
    }

    fin: Optional[Dict[str, Any]] = None
    if want("co_ownership") or want("nonprofit"):
        fin = TaxAndCertificateService.branch_financial_summary(b_id, year=yr)

    rooms: Optional[List[Room]] = None
    contracts: Optional[List[Contract]] = None
    if want("commercial") or want("short_term"):
        rooms = Room.find(branch=b_id)
        contracts = Contract.find(branch=b_id, status="ACTIVE")

    # 1) 공동명의 지분별 종소세 분배
    if want("co_ownership") and fin is not None:
        out["co_ownership"] = rm.calc_co_owner_tax_split(
            fin.get("gross_revenue", 0),
            fin.get("total_operating_expense", 0),
            prof.get("co_owners") or [],
        )

    # 2) 상가임대차 보호법 지표 (호실별 · N+1 제거 + 실제 c.ledger() 연체액 반영)
    if want("commercial") and rooms is not None and contracts is not None:
        room_by_no = {str(r.room_no): r for r in rooms}
        comm_rows: List[Dict[str, Any]] = []
        for c in sorted(contracts, key=lambda x: str(x.room_no)):
            rm_obj = room_by_no.get(str(c.room_no))
            is_comm = bool(c.vat_target) or b.is_vat_room(c.room_no) or (rm_obj is not None and "상가" in str(rm_obj.room_category or ""))
            led = c.ledger() if hasattr(c, "ledger") else {}
            unpaid_amt = int(led.get("overdue_unpaid") if led.get("overdue_unpaid") is not None else (led.get("total_unpaid") or 0))
            rules = rm.calc_commercial_lease_rules(
                deposit=c.deposit,
                monthly_rent=c.monthly_rent,
                unpaid_amount=unpaid_amt,
                move_in_date=c.move_in_date,
                contract_end_date=c.expiry_date,
                address=b.address,
                region=b.rental_region,
                today=today,
            )
            comm_rows.append({
                "room_no": c.room_no,
                "tenant_name": c.tenant_name,
                "is_commercial": is_comm,
                "deposit": c.deposit,
                "monthly_rent": c.monthly_rent,
                "unpaid_amount": unpaid_amt,
                "move_in_date": c.move_in_date,
                "expiry_date": c.expiry_date,
                **rules,
            })
        out["commercial"] = {
            "rooms": comm_rows,
            "arrears_3term_count": sum(1 for x in comm_rows if x["can_terminate_3terms"]),
            "premium_active_count": sum(1 for x in comm_rows if x["premium_window_active"]),
        }

    # 3) 위탁관리 소유자 월 정산서
    if want("entrusted"):
        pays = [p for p in Pay.find(branch=b_id) if p.status == "ACTIVE"]
        outlays = [o for o in Outlay.find(branch=b_id) if not o.reference_only]
        ec = prof.get("entrust_config") or {}
        month_col = sum(int(p.total_amount or 0) for p in pays if str(p.paid_date or "").startswith(target_ym) and not p.is_carryover)
        month_exp = sum(int(o.amount or 0) for o in outlays if str(o.expense_date or "").startswith(target_ym))
        entrusted_stmt = rm.calc_entrusted_statement(
            ym=target_ym,
            collected_total=month_col,
            expense_total=month_exp,
            fee_rate_pct=float(ec.get("fee_rate_pct") if ec.get("fee_rate_pct") not in (None, "") else 5.0),
            fee_vat_included=bool(ec.get("fee_vat_included")),
            owner_name=str(ec.get("owner_name") or ""),
            owner_account=str(ec.get("owner_account") or ""),
        )
        entrusted_stmt["sublease_consent_note"] = str(ec.get("sublease_consent_note") or "")
        out["entrusted"] = entrusted_stmt

    # 4) 단기임대 · 고시원 입퇴실 현황판
    if want("short_term") and rooms is not None and contracts is not None:
        ct_by_room = {str(c.room_no): c for c in contracts}
        st_board: List[Dict[str, Any]] = []
        for r in sorted(rooms, key=lambda x: str(x.room_no)):
            c = ct_by_room.get(str(r.room_no))
            ed = rm._parse_date(c.expiry_date) if c else None
            dleft = (ed - today).days if ed else None
            st_status = "VACANT" if not r.is_occupied else ("ENDING_SOON" if (dleft is not None and dleft <= 7) else "OCCUPIED")
            st_board.append({
                "room_no": r.room_no,
                "status": st_status,
                "tenant_name": c.tenant_name if c else "",
                "check_in": c.move_in_date if c else "",
                "check_out": c.expiry_date if c else "",
                "days_left": dleft,
                "monthly_rent": c.monthly_rent if c else r.monthly_rent,
                "deposit": c.deposit if c else r.deposit,
            })
        out["short_term"] = {
            "config": prof.get("short_term_config") or {"billing_unit": "MONTHLY", "default_deposit": 0, "default_cleaning_fee": 50000},
            "rooms": st_board,
            "vacant_count": sum(1 for x in st_board if x["status"] == "VACANT"),
            "ending_soon_count": sum(1 for x in st_board if x["status"] == "ENDING_SOON"),
        }

    # 5) 특수자산 대장
    if want("special_assets"):
        special_assets = rm.normalize_special_assets(prof.get("special_assets") or [])
        out["special_assets"] = {
            "kind": prof.get("special_asset_kind") or "PARKING",
            "kinds": rm.SPECIAL_ASSET_KINDS,
            "items": special_assets,
            "monthly_total": sum(x["monthly_fee"] for x in special_assets if x["status"] == "ACTIVE"),
        }

    # 6) 공공 3자 계약 원장
    if want("public_three_party"):
        out["public_three_party"] = rm.summarize_public_three_party(prof.get("public_leases") or [], today=today)

    # 7) 비영리·종중 수익사업 회계 분리
    if want("nonprofit") and fin is not None:
        np_cfg = prof.get("nonprofit_config") or {}
        out["nonprofit"] = rm.calc_nonprofit_accounting(
            gross_revenue=fin.get("gross_revenue", 0),
            total_expense=fin.get("total_operating_expense", 0),
            unique_no=str(np_cfg.get("unique_no") or ""),
            profit_biz_started=bool(np_cfg.get("profit_biz_started", True)),
            reserve_rate_pct=float(np_cfg.get("reserve_rate_pct") if np_cfg.get("reserve_rate_pct") not in (None, "") else 50.0),
        )

    return out


@router.post("/profile-config")
def save_profile_config(req: ProfileConfigReq) -> Dict[str, Any]:
    b = _require_bldg(req.branch)
    merged = {**(b.operating_profile or {}), **(req.operating_profile or {})}
    prof = normalize_operating_profile(merged)
    b.operating_profile = prof
    if prof.get("taxpayer_type"):
        b.taxpayer_type = prof["taxpayer_type"]
    b.is_registered_rental = "registered_rental" in (prof.get("ownership_options") or [])
    if b.is_registered_rental and prof.get("rental_reg_type"):
        b.rental_reg_type = prof["rental_reg_type"]
    b.is_multifamily = "multifamily_single_reg" in (prof.get("property_types") or [])
    if prof.get("corp_roles"):
        b.corp_roles = prof["corp_roles"]
    b.save(action="operating_profile_updated", app_source=APP_SRC)
    return {"success": True, "message": "임대·관리 유형 설정을 저장했습니다.", "operating_profile": prof}


@router.post("/meter-calc")
def meter_calc(req: MeterCalcReq) -> Dict[str, Any]:
    return {"success": True, **rm.calc_meter_settlement(req.items)}


@router.post("/short-term-quote")
def short_term_quote(req: ShortTermQuoteReq) -> Dict[str, Any]:
    return {
        "success": True,
        **rm.calc_short_term_quote(
            check_in=req.check_in,
            check_out=req.check_out,
            rate_amount=req.rate_amount,
            billing_unit=req.billing_unit,
            security_deposit=req.security_deposit,
            cleaning_fee=req.cleaning_fee,
        ),
    }


@router.post("/special-assets")
def upsert_special_asset(req: SpecialAssetReq) -> Dict[str, Any]:
    b = _require_bldg(req.branch)
    code = req.slot_code.strip()
    if not code:
        raise DomainError("구획·자산 코드를 입력해 주세요. (예: P-01, A동-창고3)")
    prof = dict(b.operating_profile or {})
    props = list(prof.get("property_types") or ["residential_housing"])
    if "special_nonres" not in props:
        props.append("special_nonres")
    prof["property_types"] = props
    cur = rm.normalize_special_assets(prof.get("special_assets") or [])
    aid = req.id.strip() or f"sa_{uuid4().hex[:8]}"
    entry = {
        "id": aid,
        "slot_code": code,
        "asset_kind": req.asset_kind,
        "tenant_name": req.tenant_name,
        "phone": req.phone,
        "vehicle_or_detail": req.vehicle_or_detail,
        "monthly_fee": req.monthly_fee,
        "start_date": req.start_date,
        "end_date": req.end_date,
        "status": req.status,
    }
    cur = [x for x in cur if x["id"] != aid] + [entry]
    prof["special_assets"] = cur
    prof["special_asset_kind"] = req.asset_kind
    b.operating_profile = normalize_operating_profile(prof)
    b.save(action="special_asset_saved", app_source=APP_SRC)
    return {"success": True, "message": f"특수자산 '{code}'을(를) 저장했습니다.", "items": b.operating_profile.get("special_assets", [])}


@router.delete("/special-assets/{slot_id}")
def delete_special_asset(slot_id: str, branch: str = "main") -> Dict[str, Any]:
    b = _require_bldg(branch)
    prof = dict(b.operating_profile or {})
    cur = rm.normalize_special_assets(prof.get("special_assets") or [])
    prof["special_assets"] = [x for x in cur if x["id"] != slot_id]
    b.operating_profile = normalize_operating_profile(prof)
    b.save(action="special_asset_deleted", app_source=APP_SRC)
    return {"success": True, "message": "특수자산 항목을 삭제했습니다.", "items": b.operating_profile.get("special_assets", [])}


@router.post("/public-leases")
def upsert_public_lease(req: PublicLeaseReq) -> Dict[str, Any]:
    b = _require_bldg(req.branch)
    rn = req.room_no.strip()
    if not rn:
        raise DomainError("호실 번호를 입력해 주세요.")
    prof = dict(b.operating_profile or {})
    ctrs = list(prof.get("contract_modes") or ["direct_two_party"])
    if "public_three_party" not in ctrs:
        ctrs.append("public_three_party")
    prof["contract_modes"] = ctrs
    cur = rm.normalize_public_three_party(prof.get("public_leases") or [])
    lid = req.id.strip() or f"pub3_{uuid4().hex[:8]}"
    entry = {
        "id": lid,
        "room_no": rn,
        "agency": req.agency,
        "tenant_name": req.tenant_name,
        "agency_deposit": req.agency_deposit,
        "tenant_deposit": req.tenant_deposit,
        "tenant_monthly_rent": req.tenant_monthly_rent,
        "support_end_date": req.support_end_date,
        "memo": req.memo,
    }
    cur = [x for x in cur if x["id"] != lid] + [entry]
    prof["public_leases"] = cur
    b.operating_profile = normalize_operating_profile(prof)
    b.save(action="public_lease_saved", app_source=APP_SRC)
    return {"success": True, "message": f"{rn}호 공공 3자 계약({req.agency})을 저장했습니다.", "summary": rm.summarize_public_three_party(b.operating_profile.get("public_leases", []))}


@router.delete("/public-leases/{lease_id}")
def delete_public_lease(lease_id: str, branch: str = "main") -> Dict[str, Any]:
    b = _require_bldg(branch)
    prof = dict(b.operating_profile or {})
    cur = rm.normalize_public_three_party(prof.get("public_leases") or [])
    prof["public_leases"] = [x for x in cur if x["id"] != lease_id]
    b.operating_profile = normalize_operating_profile(prof)
    b.save(action="public_lease_deleted", app_source=APP_SRC)
    return {"success": True, "message": "공공 3자 계약 항목을 삭제했습니다.", "summary": rm.summarize_public_three_party(b.operating_profile.get("public_leases", []))}
