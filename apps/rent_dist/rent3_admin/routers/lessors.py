"""
apps/rent_dist/rent3_admin/routers/lessors.py — 상태 · 통합 개요 · 임대인 가맹 등재/심사/등기부·홈택스 대조/한도 관리.
"""
import csv
import io
import re
from typing import Any, Dict, List
from fastapi import APIRouter, Depends, File, Query, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from core.auth import require_role
from core.errors import DomainError
from apps.rent_dist._rent3_core import (
    Admin,
    Building,
    Contract,
    Lessor,
    Room,
    RtmsReport,
    TaxAndCertificateService,
    Tenant,
    ensure_pool_seeded,
    franchise as fr,
    normalize_branch_id,
    passwords as pwd,
    pool,
    support as sup,
)
from apps.rent_dist._rent3_core.domains.models_property import normalize_operating_profile
from apps.rent_dist._rent3_core.authz import not_revoked
from apps.rent_dist._rent3_core.billing import validate_kr_business_number
from apps.rent_dist._rent3_core.pool import now_iso
from ._deps import ADMIN_ONLY, APP_SRC

router = APIRouter()


class DecisionReq(BaseModel):
    decision: str                 # approve | reject | suspend
    note: str = ""
    force: bool = False           # 신청 서류가 미비해도 관리자 책임으로 승인(사유 필수·기록됨)


class RegistryVerifyReq(BaseModel):
    verified: bool = True
    issue_number: str = ""      # 관리자가 인터넷등기소에서 실제로 조회한 발급확인번호
    note: str = ""


class BizRegVerifyReq(BaseModel):
    verified: bool = True
    business_number: str = ""   # 관리자가 국세청 홈택스에서 조회·확인한 10자리 사업자등록번호
    hometax_status: str = "계속사업자"   # 계속사업자(일반/면세/간이) | 휴업자 | 폐업자
    note: str = ""


class RoomLimitReq(BaseModel):
    room_limit: int


class AiLimitReq(BaseModel):
    ai_monthly_limit: int


class AdminBuildingProfileEditReq(BaseModel):
    building_name: str = ""
    address: str = ""
    building_type: str = ""
    is_multifamily: bool = False
    taxpayer_type: str = ""
    corp_roles: List[str] = Field(default_factory=list)
    owner_name: str = ""
    owner_phone: str = ""
    owner_account: str = ""
    owner_email: str = ""
    owner_business_number: str = ""
    biz_company_name: str = ""
    biz_type: str = ""
    biz_item: str = ""
    is_registered_rental: bool = False
    rental_reg_type: str = ""
    rental_reg_number: str = ""
    rental_obligation_start: str = ""
    rental_obligation_end: str = ""
    registered_rental_rooms: Any = None
    rental_region: str = ""
    rental_boki_registered: str = ""
    vat_rooms: Any = None
    income_tax_rooms: Any = None
    operating_profile: Dict[str, Any] = Field(default_factory=dict)
    sync_contracts: bool = True


class LessorRegisterReq(BaseModel):
    username: str
    password: str = ""
    name: str
    phone: str
    account_number: str = ""
    business_number: str = ""
    email: str = ""
    branch: str
    building_name: str
    address: str = ""
    app_fee: int = 33000
    operating_profile: Dict[str, Any] = Field(default_factory=dict)


class AutoGenRoomsReq(BaseModel):
    floor_start: int = 2
    floor_end: int = 5
    rooms_per_floor: int = 4
    total_floors: int = 0
    area_sqm: float = 23.0
    direction: str = "남향"
    room_category: str = "주거용 원룸"
    deposit: int = 5000000
    monthly_rent: int = 450000
    maintenance_fee: int = 60000
    cleaning_fee: int = 70000
    options_csv: str = "시스템 에어컨,드럼 세탁기,빌트인 냉장고,인덕션 쿡탑,디지털 도어락"
    is_published: bool = False


@router.get("/status")
def get_status():
    ensure_pool_seeded()
    meta = pool().overview()
    return {
        "success": True,
        "app_id": "rent3_admin",
        "status": "HEALTHY",
        "pool_revision": meta["total_revision"],
        "total_objects": meta["total_objects"],
        "lessors": Lessor.count(),
        "buildings": Building.count(),
        "rooms": Room.count(),
    }


@router.get("/overview", dependencies=ADMIN_ONLY)
def get_admin_overview():
    ensure_pool_seeded()
    p = pool()
    meta = p.overview()

    lessors = Lessor.all()
    buildings = Building.all()
    rooms = Room.all()
    contracts = Contract.find(status="ACTIVE")
    rtms_list = RtmsReport.all()

    branch_summaries: List[Dict[str, Any]] = []
    portfolio_gross = 0
    portfolio_expense = 0
    portfolio_noi = 0

    for b in buildings:
        fin = TaxAndCertificateService.branch_financial_summary(b.branch)
        portfolio_gross += fin["gross_revenue"]
        portfolio_expense += fin["total_operating_expense"]
        portfolio_noi += fin["noi"]
        branch_summaries.append({
            **b.model_dump(),
            **fin,
        })

    monthly_saas_mrr = sum(l.app_fee for l in lessors if l.status == "ACTIVE")
    pending_fee_lessors = [l for l in lessors if l.app_fee_status != "PAID"]

    return {
        "success": True,
        "pool_meta": meta,
        "admins": [a.model_dump() for a in Admin.all()],
        "kpi": {
            "total_buildings": len(buildings),
            "total_rooms": len(rooms),
            "occupied_rooms": sum(1 for r in rooms if r.is_occupied),
            "active_contracts": len(contracts),
            "active_tenants": Tenant.count(status="ACTIVE"),
            "monthly_saas_mrr": monthly_saas_mrr,
            "pending_fee_count": len(pending_fee_lessors),
            "portfolio_gross_revenue": portfolio_gross,
            "portfolio_operating_expense": portfolio_expense,
            "portfolio_noi": portfolio_noi,
        },
        "lessors": [
            {
                **{k: v for k, v in l.safe_dump().items() if k not in ("identity", "franchise_docs", "password")},
                "application": fr.application_summary(l, Building.first(branch=l.branch)),
                "building_profile": (lambda _b: {
                    "taxpayer_type": (_b.taxpayer_type if _b else ""),
                    "is_registered_rental": bool(_b.is_registered_rental) if _b else False,
                    "is_multifamily": bool(_b.is_multifamily) if _b else False,
                    "operating_profile": (_b.operating_profile if _b else {}),
                })(Building.first(branch=l.branch)),
                "room_count": Room.count(branch=l.branch),
                "published_count": len([r for r in Room.find(branch=l.branch) if r.is_published]),
            }
            for l in lessors
        ],
        "branches": branch_summaries,
        "rtms_reports": [
            {**r.model_dump(), "days_left": r.days_left()}
            for r in sorted(rtms_list, key=lambda x: x.updated_at, reverse=True)
        ],
        "recent_events": p.recent_events(limit=40),
    }


@router.post("/lessors", dependencies=ADMIN_ONLY)
def register_lessor_and_building(req: LessorRegisterReq):
    ensure_pool_seeded()
    b_id = normalize_branch_id(req.branch)
    uname = req.username.strip() or b_id
    if Lessor.first(username=uname):
        raise DomainError(f"이미 사용 중인 임대인 로그인 아이디('{uname}')입니다.")
    raw_pw = req.password.strip() or pwd.temp_password()
    lessor = Lessor(
        username=uname,
        password=pwd.hash_password(raw_pw),
        name=req.name.strip(),
        phone=req.phone.strip(),
        account_number=req.account_number.strip(),
        business_number=req.business_number.strip(),
        email=req.email.strip(),
        branch=b_id,
        app_fee=req.app_fee,
        app_fee_status="PENDING",
        status="ACTIVE",
    ).save(action="lessor_onboarded", app_source=APP_SRC)

    bldg = Building.first(branch=b_id)
    if not bldg:
        prof = normalize_operating_profile(req.operating_profile)
        tp = prof.get("taxpayer_type", "")
        props = prof.get("property_types") or []
        is_multi = "multifamily_single_reg" in props
        has_res = "residential_housing" in props or is_multi
        has_com = "commercial_basic" in props
        bldg_type = ""
        if has_res and has_com:
            bldg_type = "MIXED"
        elif has_com:
            bldg_type = "COMMERCIAL"
        elif is_multi:
            bldg_type = "MULTIFAMILY"
        elif has_res:
            bldg_type = "ROW_VILLA"
        bldg = Building(
            id=f"bldg_{b_id}",
            branch=b_id,
            building_name=req.building_name.strip(),
            address=req.address.strip(),
            id_lessor=lessor.id,
            building_type=bldg_type,
            taxpayer_type=tp,
            corp_roles=prof.get("corp_roles") or [],
            is_multifamily=is_multi,
            is_registered_rental="registered_rental" in (prof.get("ownership_options") or []),
            rental_reg_type=prof.get("rental_reg_type", ""),
            operating_profile=prof,
        ).save(action="building_onboarded", app_source=APP_SRC)

    return {
        "success": True,
        "message": f"임대인 '{lessor.name}'(ID: {lessor.username}) 및 건물 '{bldg.building_name}'이 등재되었습니다. 로그인 후 호실을 수정·보완할 수 있습니다.",
        "login_id": lessor.username,
        "initial_password": raw_pw,
        "lessor": lessor.safe_dump(),
        "building": bldg.model_dump(),
    }


def _parse_int(val: Any, default: int = 0) -> int:
    s = re.sub(r"[^\d-]", "", str(val or "").strip())
    if not s or s == "-":
        return default
    try:
        return int(s)
    except ValueError:
        return default


def _parse_float(val: Any, default: float = 23.0) -> float:
    s = re.sub(r"[^\d.]", "", str(val or "").strip())
    if not s:
        return default
    try:
        return float(s)
    except ValueError:
        return default


def _options_from_csv(raw: str) -> List[Dict[str, Any]]:
    items = [x.strip() for x in re.split(r"[,/|;]+", str(raw or "")) if x.strip()]
    return [{"item": x, "quantity": 1, "condition": "정상"} for x in items]


def _ensure_lessor_room_limit(b_id: str, target_total: int) -> None:
    lessor = Lessor.first(branch=b_id)
    if lessor and target_total > int(lessor.room_limit or 0):
        lessor.room_limit = target_total
        lessor.save(action="room_limit_auto_expanded", app_source=APP_SRC)


@router.post("/branches/{branch}/rooms/auto-generate", dependencies=ADMIN_ONLY)
def auto_generate_rooms(branch: str, req: AutoGenRoomsReq):
    """신축·공실 건물용 층×호실 자동 일괄 생성. 기존 호실은 건너뛰고 새 호실만 생성한다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    bldg = Building.first(branch=b_id)
    if not bldg:
        raise DomainError(f"건물(지점 '{b_id}')을 먼저 등록해 주세요.")
    if req.floor_start < 1 or req.floor_end < req.floor_start or req.floor_end > 50:
        raise DomainError("층수 범위가 올바르지 않습니다 (1~50층, 시작층 ≤ 종료층).")
    if req.rooms_per_floor < 1 or req.rooms_per_floor > 50:
        raise DomainError("층당 호실 수는 1~50 사이로 입력해 주세요.")
    total_to_try = (req.floor_end - req.floor_start + 1) * req.rooms_per_floor
    if total_to_try > 200:
        raise DomainError("한 번에 최대 200호실까지 자동 생성할 수 있습니다.")

    existing_nos = {str(r.room_no).strip() for r in Room.find(branch=b_id)}
    opts = _options_from_csv(req.options_csv)
    t_floors = req.total_floors if req.total_floors >= req.floor_end else req.floor_end
    created: List[str] = []
    skipped: List[str] = []

    for fl in range(req.floor_start, req.floor_end + 1):
        for idx in range(1, req.rooms_per_floor + 1):
            rno = f"{fl}{idx:02d}"
            if rno in existing_nos:
                skipped.append(rno)
                continue
            Room(
                branch=b_id,
                id_building=bldg.id,
                building_name=bldg.building_name,
                room_no=rno,
                name=f"{rno}호",
                floor=fl,
                total_floors=t_floors,
                area_sqm=float(req.area_sqm or 23.0),
                direction=req.direction.strip(),
                room_category=req.room_category.strip() or "주거용 원룸",
                vat_applicable=(req.room_category.strip() == "상가/사무실"),
                deposit=max(0, int(req.deposit)),
                monthly_rent=max(0, int(req.monthly_rent)),
                maintenance_fee=max(0, int(req.maintenance_fee)),
                cleaning_fee=max(0, int(req.cleaning_fee)),
                option_list=list(opts),
                available_from="즉시입주",
                is_published=bool(req.is_published),
            ).save(action="room_auto_generated", app_source=APP_SRC)
            existing_nos.add(rno)
            created.append(rno)

    _ensure_lessor_room_limit(b_id, len(existing_nos))
    return {
        "success": True,
        "created_count": len(created),
        "skipped_count": len(skipped),
        "created_rooms": created,
        "message": (
            f"'{bldg.building_name}'에 {len(created)}개 호실을 자동 생성했습니다"
            + (f" (기존 중복 {len(skipped)}실 건너뜀)" if skipped else "")
            + ". 임대인이 로그인 후 호실별 상세 조건·사진을 수정·보완할 수 있습니다."
        ),
    }


@router.get("/rooms/template.csv", dependencies=ADMIN_ONLY)
def download_rooms_template_csv():
    """엑셀에서 바로 열어 편집할 수 있는 호실 일괄 등록 표준 양식(UTF-8 BOM CSV)."""
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["호실", "층", "전용면적(㎡)", "방향", "보증금", "월세", "관리비", "청소비", "옵션(쉼표구분)", "유형", "비고"])
    w.writerow(["201", "2", "23.0", "남향", "5000000", "450000", "60000", "70000", "시스템 에어컨,드럼 세탁기,빌트인 냉장고,인덕션 쿡탑,디지털 도어락", "주거용 원룸", "채광 우수"])
    w.writerow(["202", "2", "23.0", "동향", "5000000", "430000", "60000", "70000", "시스템 에어컨,드럼 세탁기,빌트인 냉장고,인덕션 쿡탑,디지털 도어락", "주거용 원룸", ""])
    w.writerow(["301", "3", "26.5", "남향", "10000000", "500000", "70000", "70000", "시스템 에어컨,드럼 세탁기,빌트인 냉장고,인덕션 쿡탑,디지털 도어락,전자레인지", "주거용 원룸", "코너 넓은 방"])
    body = ("\ufeff" + buf.getvalue()).encode("utf-8")
    return Response(
        content=body,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="rent3_rooms_template.csv"'},
    )


def _read_tabular_rows(filename: str, raw_bytes: bytes) -> List[Dict[str, str]]:
    low = (filename or "").lower()
    if low.endswith(".xlsx"):
        try:
            import openpyxl  # type: ignore[import-untyped]
        except ImportError:
            raise DomainError("서버에 openpyxl이 설치되어 있지 않습니다. 엑셀에서 'CSV UTF-8(.csv)'로 저장해 올려 주세요.")
        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
        ws = wb.active
        if ws is None:
            return []
        rows_iter = list(ws.iter_rows(values_only=True))
        if not rows_iter:
            return []
        headers = [str(c or "").strip() for c in rows_iter[0]]
        out: List[Dict[str, str]] = []
        for row in rows_iter[1:]:
            if not any(c is not None and str(c).strip() for c in row):
                continue
            out.append({headers[i]: ("" if i >= len(row) or row[i] is None else str(row[i]).strip()) for i in range(len(headers)) if headers[i]})
        return out

    # CSV (UTF-8-SIG / UTF-8 / CP949)
    text = ""
    for enc in ("utf-8-sig", "utf-8", "cp949", "euc-kr"):
        try:
            text = raw_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    if not text:
        raise DomainError("CSV 파일 인코딩을 읽을 수 없습니다. UTF-8 또는 엑셀 CSV로 저장해 주세요.")
    reader = csv.DictReader(io.StringIO(text))
    return [{str(k or "").strip(): str(v or "").strip() for k, v in r.items() if k} for r in reader if any(str(v or "").strip() for v in r.values())]


@router.post("/branches/{branch}/rooms/import-excel", dependencies=ADMIN_ONLY)
async def import_rooms_excel(
    branch: str,
    file: UploadFile = File(...),
    overwrite: int = Query(0, description="1이면 기존 공실 호실 정보를 엑셀 내용으로 덮어씀"),
    is_published: int = Query(0, description="1이면 즉시 공개, 0이면 임대인 보완 후 공개"),
):
    """엑셀(.xlsx) 또는 CSV 파일로 호실 정보를 일괄 생성한다."""
    ensure_pool_seeded()
    b_id = normalize_branch_id(branch)
    bldg = Building.first(branch=b_id)
    if not bldg:
        raise DomainError(f"건물(지점 '{b_id}')을 먼저 등록해 주세요.")
    raw = await file.read()
    if not raw:
        raise DomainError("업로드된 파일이 비어 있습니다.")
    if len(raw) > 5 * 1024 * 1024:
        raise DomainError("파일 크기는 5MB 이하만 업로드할 수 있습니다.")

    rows = _read_tabular_rows(file.filename or "", raw)
    if not rows:
        raise DomainError("파일에서 호실 데이터를 찾지 못했습니다. 표준 양식 헤더(호실, 층, 보증금, 월세 등)를 확인해 주세요.")

    existing_map = {str(r.room_no).strip(): r for r in Room.find(branch=b_id)}
    created = 0
    updated = 0
    skipped = 0
    errors: List[str] = []

    def _pick(row: Dict[str, str], *keys: str) -> str:
        for k in keys:
            if k in row and row[k] != "":
                return row[k]
        return ""

    for idx, row in enumerate(rows, start=2):
        raw_rno = _pick(row, "호실", "호수", "room_no", "호실번호")
        rno = re.sub(r"호$", "", raw_rno).strip()
        if not rno:
            skipped += 1
            continue
        m_fl = re.match(r"^(\d+)\d{2}$", rno)
        floor_guess = _parse_int(m_fl.group(1), 2) if m_fl else 2
        fl = _parse_int(_pick(row, "층", "floor"), floor_guess)
        area = _parse_float(_pick(row, "전용면적(㎡)", "전용면적", "면적", "area_sqm"), 23.0)
        direction = _pick(row, "방향", "향", "direction")
        deposit = max(0, _parse_int(_pick(row, "보증금", "deposit"), 5000000))
        rent = max(0, _parse_int(_pick(row, "월세", "monthly_rent"), 450000))
        maint = max(0, _parse_int(_pick(row, "관리비", "maintenance_fee"), 60000))
        clean = max(0, _parse_int(_pick(row, "청소비", "퇴실청소비", "cleaning_fee"), 70000))
        opts = _options_from_csv(_pick(row, "옵션(쉼표구분)", "옵션", "options"))
        cat = _pick(row, "유형", "매물유형", "room_category") or "주거용 원룸"
        desc = _pick(row, "비고", "설명", "메모", "status_description")

        ex = existing_map.get(rno)
        if ex:
            if not overwrite or ex.is_occupied:
                skipped += 1
                continue
            ex.floor = fl
            ex.area_sqm = area
            if direction:
                ex.direction = direction
            ex.deposit = deposit
            ex.monthly_rent = rent
            ex.maintenance_fee = maint
            ex.cleaning_fee = clean
            ex.room_category = cat
            ex.vat_applicable = (cat == "상가/사무실")
            if opts:
                ex.option_list = opts
            if desc:
                ex.status_description = desc
            ex.save(action="room_excel_updated", app_source=APP_SRC)
            updated += 1
        else:
            nr = Room(
                branch=b_id,
                id_building=bldg.id,
                building_name=bldg.building_name,
                room_no=rno,
                name=f"{rno}호",
                floor=fl,
                area_sqm=area,
                direction=direction,
                room_category=cat,
                vat_applicable=(cat == "상가/사무실"),
                deposit=deposit,
                monthly_rent=rent,
                maintenance_fee=maint,
                cleaning_fee=clean,
                option_list=opts,
                status_description=desc,
                available_from="즉시입주",
                is_published=bool(is_published),
            ).save(action="room_excel_imported", app_source=APP_SRC)
            existing_map[rno] = nr
            created += 1

    _ensure_lessor_room_limit(b_id, len(existing_map))
    return {
        "success": True,
        "created_count": created,
        "updated_count": updated,
        "skipped_count": skipped,
        "errors": errors,
        "message": (
            f"'{bldg.building_name}' 엑셀 일괄 반영 완료 — 신규 {created}실"
            + (f", 수정 {updated}실" if updated else "")
            + (f", 건너뜀 {skipped}실" if skipped else "")
            + ". 임대인이 로그인 후 호실 정보를 추가 보완할 수 있습니다."
        ),
    }


@router.post("/lessors/{lessor_id}/approve", dependencies=ADMIN_ONLY)
def approve_lessor(lessor_id: str):
    lessor = Lessor.require(lessor_id)
    lessor.approve(app_source=APP_SRC)
    return {"success": True, "message": f"임대인 '{lessor.name}' 가맹 승인이 완료되었습니다.", "lessor": lessor.safe_dump()}


@router.post("/lessors/{lessor_id}/decision", dependencies=ADMIN_ONLY)
def decide_lessor(lessor_id: str, req: DecisionReq):
    """가맹 심사 결과: 승인 / 반려 / 정지. 반려·정지는 사유 필수, 해당 지점의 공개 매물이 모두 내려간다."""
    lessor = Lessor.require(lessor_id)
    if req.decision == "approve" and lessor.status == "PENDING_APPROVAL":
        summ = fr.application_summary(lessor, Building.first(branch=lessor.branch))
        ver = (summ["registry"] or {}).get("verification") or {}
        if not (summ["steps"]["submitted"] and summ["ready_to_submit"] and ver.get("verified")):
            if not req.force:
                raise DomainError(
                    "가맹 신청이 완료되지 않았거나 등기부 원본 대조(발급확인번호)가 기록되지 않았습니다.",
                    hint="인터넷등기소에서 발급확인번호를 조회해 '원본 대조 완료'를 기록하세요. 건너뛰려면 '강제 승인'과 사유가 필요합니다(기록됨).",
                )
            if not req.note.strip():
                raise DomainError("서류 미비 상태로 승인하려면 사유를 입력해 주세요.")
    lessor.decide(req.decision, req.note, app_source=APP_SRC)
    label = Lessor.STATUS_LABELS.get(lessor.status, lessor.status)
    return {"success": True, "message": f"임대인 '{lessor.name}' → {label}", "lessor": lessor.safe_dump()}


@router.post("/lessors/{lessor_id}/registry-verify")
def verify_franchise_registry(lessor_id: str, req: RegistryVerifyReq, admin=Depends(require_role("superadmin", "admin")), _nr=Depends(not_revoked)):
    """관리자가 인터넷등기소에서 발급확인번호로 원본을 대조했음을 기록한다 (누가·언제·어떤 번호로). 승인의 근거가 된다."""
    lessor = Lessor.require(lessor_id)
    docs = lessor.franchise_docs or {}
    if not docs.get("registry_file"):
        raise DomainError("제출된 등기부가 없습니다.")
    num = req.issue_number.strip()
    if req.verified and not num:
        raise DomainError("조회한 발급확인번호를 입력해 주세요.", hint="서류에 적힌 번호를 인터넷등기소에서 조회한 뒤 기록합니다.")
    if req.verified and not req.note.strip():
        raise DomainError("대조 결과 메모를 남겨 주세요.", hint="예: 소유자·소재지·발급일시 모두 제출 서류와 일치")
    ai_num = ((docs.get("ai") or {}).get("extracted") or {}).get("issue_number") or ""
    lessor.franchise_docs = {
        **docs,
        "admin_verification": {
            "verified": req.verified,
            "issue_number": num,
            "matches_ai_number": bool(ai_num) and re.sub(r"\D", "", ai_num) == re.sub(r"\D", "", num),
            "note": req.note.strip(),
            "verified_by": getattr(admin, "username", ""),
            "verified_at": now_iso(),
            "file_sha256": docs.get("registry_sha256", ""),
        },
    }
    lessor.save(action="franchise_registry_verified" if req.verified else "franchise_registry_rejected", app_source=APP_SRC)
    return {
        "success": True,
        "message": "등기부 원본 대조 결과를 기록했습니다." if req.verified else "원본과 다름으로 기록했습니다.",
        "application": fr.application_summary(lessor, Building.first(branch=lessor.branch)),
    }


@router.get("/lessors/{lessor_id}/registry-attachment", dependencies=ADMIN_ONLY)
def get_franchise_registry(lessor_id: str):
    """가맹 신청 때 제출된 등기부 원본 (본사 관리자만)."""
    path, mime = fr.registry_file_path(Lessor.require(lessor_id))
    return FileResponse(path, media_type=mime)


@router.post("/lessors/{lessor_id}/bizreg-verify")
def verify_franchise_bizreg(lessor_id: str, req: BizRegVerifyReq, admin=Depends(require_role("superadmin", "admin")), _nr=Depends(not_revoked)):
    """관리자가 국세청 홈택스에서 임대인 사업자등록증(사업자상태·대표자·과세유형)을 확인한 뒤 승인 또는 반려를 기록한다.
    승인(verified=True)되면 임대인 장부의 business_number 에 공식 반영된다."""
    lessor = Lessor.require(lessor_id)
    docs = dict(lessor.franchise_docs or {})
    biz = dict(docs.get("bizreg") or {})
    if not biz.get("file"):
        raise DomainError("제출된 사업자등록증이 없습니다.")
    chk = biz.get("check") or {}
    raw_no = (req.business_number or chk.get("business_number") or "").strip()
    ht_status = (req.hometax_status or "계속사업자").strip()
    note = (req.note or "").strip()
    if not note:
        raise DomainError("홈택스 확인 결과 메모를 남겨 주세요.", hint="예: 홈택스 사업자상태 계속사업자(면세/일반) 및 대표자 일치 확인")
    fmt_no = raw_no
    if req.verified:
        if not raw_no:
            raise DomainError("홈택스에서 확인한 사업자등록번호 10자리를 입력해 주세요.")
        val = validate_kr_business_number(raw_no, strict_checksum=True)
        if not val["valid"]:
            raise DomainError(f"사업자등록번호({raw_no})가 유효하지 않아 승인할 수 없습니다: {val['reason']}")
        if any(bad in ht_status for bad in ("폐업", "휴업", "미등록")):
            raise DomainError(
                f"홈택스 조회 상태가 '{ht_status}'인 사업자등록증은 승인할 수 없습니다.",
                hint="계속사업자 상태인 사업자등록증만 승인할 수 있습니다.",
            )
        d = val["digits"]
        fmt_no = f"{d[:3]}-{d[3:5]}-{d[5:10]}"
        dup = next((o for o in Lessor.all() if o.id != lessor.id and re.sub(r"\D", "", o.business_number or "") == d), None)
        if dup is not None:      # 같은 사업자번호를 다른 임대인이 이미 쓰고 있으면 승인하지 않는다(남의 등록증 도용 방지)
            raise DomainError(
                f"이 사업자등록번호({fmt_no})는 이미 다른 임대인({dup.name})에게 승인되어 있습니다.",
                hint="동일 사업자의 다른 지점이라면 관리인이 직접 확인한 뒤 한쪽을 정리해 주세요.",
            )
        lessor.business_number = fmt_no

    ext_no = str(chk.get("business_number") or "")
    biz["admin_verification"] = {
        "verified": req.verified,
        "business_number": fmt_no,
        "hometax_status": ht_status,
        "matches_extracted_number": bool(ext_no) and re.sub(r"\D", "", ext_no) == re.sub(r"\D", "", fmt_no),
        "note": note,
        "verified_by": getattr(admin, "username", "") or "admin",
        "verified_at": now_iso(),
        "file_sha256": biz.get("sha256", ""),
    }
    docs["bizreg"] = biz
    lessor.franchise_docs = docs
    lessor.save(action="franchise_bizreg_verified" if req.verified else "franchise_bizreg_rejected", app_source=APP_SRC)
    sup.post_admin_message(
        lessor,
        getattr(admin, "username", "") or "관리인",
        (
            f"[✅ 사업자등록증 홈택스 확인·승인 완료] 사업자등록번호 {fmt_no} ({ht_status}) 확인이 완료되어 장부에 반영되었습니다. 메모: {note}"
            if req.verified
            else f"[⚠️ 사업자등록증 반려] 홈택스 확인 결과 보완이 필요합니다. 사유: {note}"
        ),
        category="사업자등록증 확인 결과",
    )
    return {
        "success": True,
        "message": f"홈택스 확인 완료: 사업자등록번호({fmt_no})를 승인하고 장부에 반영했습니다." if req.verified else "사업자등록증 반려 사유를 기록했습니다.",
        "application": fr.application_summary(lessor, Building.first(branch=lessor.branch)),
    }


@router.get("/lessors/{lessor_id}/bizreg-attachment", dependencies=ADMIN_ONLY)
def get_franchise_bizreg(lessor_id: str):
    """임대인이 촬영·제출한 사업자등록증 원본 (본사 관리자만)."""
    path, mime = fr.bizreg_file_path(Lessor.require(lessor_id))
    return FileResponse(path, media_type=mime)


@router.post("/lessors/{lessor_id}/room-limit", dependencies=ADMIN_ONLY)
def set_room_limit(lessor_id: str, req: RoomLimitReq):
    """가맹점당 등록 가능 호실 수 상한 변경 (가맹 상태는 바꾸지 않는다)."""
    if req.room_limit < 1:
        raise DomainError("호실 한도는 1 이상이어야 합니다.")
    lessor = Lessor.require(lessor_id)
    lessor.room_limit = req.room_limit
    lessor.save(action="lessor_room_limit_changed", app_source=APP_SRC)
    return {"success": True, "message": f"호실 한도를 {req.room_limit}실로 바꿨습니다.", "lessor": lessor.safe_dump()}


@router.post("/lessors/{lessor_id}/ai-limit", dependencies=ADMIN_ONLY)
def set_ai_limit(lessor_id: str, req: AiLimitReq):
    """가맹점당 월 AI(Gemini) 등기부 읽기 호출 상한 변경."""
    if req.ai_monthly_limit < 0:
        raise DomainError("AI 호출 한도는 0 이상이어야 합니다.")
    lessor = Lessor.require(lessor_id)
    lessor.ai_monthly_limit = req.ai_monthly_limit
    lessor.save(action="lessor_ai_limit_changed", app_source=APP_SRC)
    return {"success": True, "message": f"월 AI 읽기 한도를 {req.ai_monthly_limit}회로 바꿨습니다.", "lessor": lessor.safe_dump()}


@router.post("/lessors/{lessor_id}/settle-fee", dependencies=ADMIN_ONLY)
def settle_lessor_fee(lessor_id: str):
    lessor = Lessor.require(lessor_id)
    lessor.settle_app_fee(app_source=APP_SRC)
    return {
        "success": True,
        "message": f"임대인 '{lessor.name}' 월 SaaS 이용료({lessor.app_fee:,}원) 완납 정산이 users.json에 반영되었습니다.",
        "lessor": lessor.safe_dump(),
    }


def _parse_room_tokens(raw: Any) -> List[str]:
    if raw is None:
        return []
    if isinstance(raw, list):
        toks = [str(x).strip().replace("호", "") for x in raw]
    else:
        toks = [t.strip().replace("호", "") for t in re.split(r"[,，、\s]+", str(raw))]
    out: List[str] = []
    for t in toks:
        if t and t not in out:
            out.append(t)
    return out


@router.get("/lessors/{lessor_id}/building-profile", dependencies=ADMIN_ONLY)
def get_admin_building_profile(lessor_id: str):
    """관리인 전용: 임대인·건물 기본·계좌·사업자·과세 호실·확장 임대 유형 일괄 조회."""
    ensure_pool_seeded()
    lessor = Lessor.require(lessor_id)
    b = Building.first(branch=lessor.branch)
    if not b:
        raise DomainError("해당 임대인의 건물 정보를 찾을 수 없습니다.")
    rooms = sorted([r.room_no for r in Room.find(branch=b.branch)])
    return {
        "success": True,
        "lessor": lessor.safe_dump(),
        "building": b.model_dump(),
        "room_nos": rooms,
    }


@router.post("/lessors/{lessor_id}/building-profile", dependencies=ADMIN_ONLY)
def update_admin_building_profile(lessor_id: str, req: AdminBuildingProfileEditReq):
    """관리인 전용: 임대인 화면에서 비활성화된 건물 기본·수납계좌·사업자·등록임대·과세 호실·확장 임대 유형을 수정한다."""
    ensure_pool_seeded()
    from apps.rent_dist._rent3_core import registered_rental as _rr_mod
    from apps.rent_dist._rent3_core.domains.models_property import (
        BUILDING_TYPES,
        SINGLE_REGISTRY_BUILDING_TYPES,
        TAXPAYER_TYPES,
        UNIT_REGISTRY_BUILDING_TYPES,
        resolve_auto_vat,
    )

    lessor = Lessor.require(lessor_id)
    b = Building.first(branch=lessor.branch)
    if not b:
        raise DomainError("해당 임대인의 건물 정보를 찾을 수 없습니다.")

    bname = req.building_name.strip()
    if not bname:
        raise DomainError("건물 이름을 입력해 주세요.")
    b.building_name = bname[:80]
    b.address = req.address.strip()[:200]

    bt = req.building_type.strip().upper()
    if bt and bt not in BUILDING_TYPES:
        raise DomainError("부동산 종류 값이 올바르지 않습니다.")
    b.building_type = bt
    if bt in SINGLE_REGISTRY_BUILDING_TYPES:
        b.is_multifamily = True
    elif bt in UNIT_REGISTRY_BUILDING_TYPES:
        b.is_multifamily = False
    else:
        b.is_multifamily = bool(req.is_multifamily)

    tp = req.taxpayer_type.strip().upper()
    if tp and tp not in TAXPAYER_TYPES:
        raise DomainError("세무서 사업자 유형 값이 올바르지 않습니다.")
    if tp:
        b.taxpayer_type = tp
    if tp == "CORPORATION":
        allowed = ("대표", "임원", "경리", "현장 관리인", "세무사")
        b.corp_roles = [r for r in allowed if r == "대표" or r in (req.corp_roles or [])]
    b.biz_company_name = req.biz_company_name.strip()[:80]
    b.biz_type = req.biz_type.strip()[:60]
    b.biz_item = req.biz_item.strip()[:80]

    b.is_registered_rental = bool(req.is_registered_rental)
    b.rental_reg_type = _rr_mod.normalize_reg_type(req.rental_reg_type) if b.is_registered_rental else ""
    b.rental_reg_number = req.rental_reg_number.strip()[:60]
    b.rental_obligation_start = req.rental_obligation_start.strip()[:10]
    b.rental_obligation_end = req.rental_obligation_end.strip()[:10]
    if req.registered_rental_rooms is not None:
        b.registered_rental_rooms = _parse_room_tokens(req.registered_rental_rooms)
    rg = req.rental_region.strip().upper()
    if rg and rg not in _rr_mod.GUARANTEE_REGIONS:
        raise DomainError("보증 판정 지역 값이 올바르지 않습니다.")
    b.rental_region = rg
    bk = req.rental_boki_registered.strip().upper()
    if bk not in ("", "Y", "N"):
        raise DomainError("부기등기 여부 값이 올바르지 않습니다.")
    b.rental_boki_registered = bk

    if req.vat_rooms is not None:
        b.vat_rooms = _parse_room_tokens(req.vat_rooms)
    if req.income_tax_rooms is not None:
        b.income_tax_rooms = _parse_room_tokens(req.income_tax_rooms)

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
    b.operating_profile = normalize_operating_profile(cur_prof)
    b.save(action="admin_building_profile_edited", app_source=APP_SRC)

    if req.owner_name.strip():
        lessor.name = req.owner_name.strip()[:60]
    lessor.phone = req.owner_phone.strip()[:40]
    lessor.account_number = req.owner_account.strip()[:80]
    lessor.email = req.owner_email.strip()[:120]
    lessor.business_number = req.owner_business_number.strip()[:40]
    lessor.save(action="admin_lessor_profile_edited", app_source=APP_SRC)

    if req.vat_rooms is not None:
        for rm in Room.find(branch=b.branch):
            is_vr = b.is_vat_room(rm.room_no)
            if bool(rm.vat_applicable) != is_vr:
                rm.vat_applicable = is_vr
                rm.save(action="room_vat_synced_by_admin", app_source=APP_SRC)
        if req.sync_contracts:
            for ct_cur in Contract.find(branch=b.branch):
                if ct_cur.status not in ("ACTIVE", "SCHEDULED"):
                    continue
                is_vr = b.is_vat_room(ct_cur.room_no)
                req_inv = bool(ct_cur.tax_invoice_requested or ct_cur.tenant_business_number)
                vt, vs = resolve_auto_vat(is_vr, req_inv)
                if ct_cur.vat_target != vt or ct_cur.vat_separate != vs:
                    ct_cur.vat_target = vt
                    ct_cur.vat_separate = vs
                    ct_cur.vat = ct_cur.compute_vat()
                    ct_cur.save(action="contract_vat_synced_by_admin", app_source=APP_SRC)

    return {
        "success": True,
        "message": f"관리인 권한으로 '{b.building_name}'({lessor.name}) 건물·계좌·과세·임대유형 설정을 저장했습니다.",
        "building": b.model_dump(),
        "lessor": lessor.safe_dump(),
    }
