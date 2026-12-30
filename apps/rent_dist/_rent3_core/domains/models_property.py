"""
apps/_rent3_core/domains/models_property.py — 부동산 자산 객체군(Building, Room) 도메인 정의 (`buildings.json`, `rooms.json`).
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any, ClassVar, Dict, List, Optional, Tuple
from uuid import uuid4

from pydantic import Field

from core.errors import DomainError
from .. import fieldcrypto
from ..pool import PoolObj, pool
from .models_contract import Contract
from .models_users import Tenant
from .models_utils import add_months_str, date_today, normalize_branch_id


BUILDING_TYPES: Dict[str, str] = {
    "MULTIFAMILY": "다가구주택 (단일등기)",
    "DETACHED": "단독주택 (단일등기)",
    "ROW_VILLA": "다세대·연립(빌라 · 구분등기)",
    "APARTMENT": "아파트 (구분등기)",
    "OFFICETEL": "오피스텔 (구분등기)",
    "COMMERCIAL": "상가·사무실 (근린생활시설)",
    "MIXED": "상가주택·복합건물",
}

TAXPAYER_TYPES: Dict[str, str] = {
    "UNREGISTERED": "개인 (사업자 미등록)",
    "INDIVIDUAL_EXEMPT": "개인 면세사업자 (세무서 주택임대)",
    "INDIVIDUAL_TAXABLE": "개인 과세·겸영사업자 (일반·간이)",
    "CORPORATION": "법인 임대사업자",
    "NONPROFIT_CLAN": "종중 · 종교단체 · 비영리법인 (고유번호증)",
}

# 3축 임대·관리 유형 체크 프로필 — 7가지 확장 유형 전체 활성화
ACTIVE_OWNERSHIP_OPTIONS = ("registered_rental", "co_ownership", "entrusted_mgmt")
ACTIVE_PROPERTY_TYPES = (
    "residential_housing",
    "multifamily_single_reg",
    "commercial_basic",
    "commercial_law_pro",
    "short_term_goshiwon",
    "special_nonres",
)
ACTIVE_CONTRACT_MODES = ("direct_two_party", "sublease", "public_three_party")
ACTIVE_WORK_MODULES = (
    "ledger_billing",
    "tenant_chat",
    "direct_contract",
    "sms_auto_match",
    "expenses_ai",
    "mgmt_fee_basis",
    "non_rental_sales",
)
VALID_CORP_ROLES = ("대표", "임원", "경리", "현장 관리인", "세무사")


def normalize_operating_profile(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """3축 임대·관리 유형 체크 데이터(7가지 확장 유형 전체 포함)를 정규화한다."""
    if not isinstance(raw, dict) or not raw:
        return {}
    from .. import rental_modes as rm

    tp = str(raw.get("taxpayer_type") or "").strip().upper()
    if tp not in TAXPAYER_TYPES:
        tp = "UNREGISTERED"

    own_in = raw.get("ownership_options") or []
    ownership = [str(x) for x in own_in if str(x) in ACTIVE_OWNERSHIP_OPTIONS]

    reg_type = str(raw.get("rental_reg_type") or "").strip().upper()
    if "registered_rental" in ownership:
        if reg_type not in ("SHORT_6Y", "LONG_10Y"):
            reg_type = "LONG_10Y"
    else:
        reg_type = ""

    prop_in = raw.get("property_types") or []
    properties = [str(x) for x in prop_in if str(x) in ACTIVE_PROPERTY_TYPES]
    if not properties:
        properties = ["residential_housing"]

    contract_in = raw.get("contract_modes") or []
    contracts = [str(x) for x in contract_in if str(x) in ACTIVE_CONTRACT_MODES]
    if not contracts:
        contracts = ["direct_two_party"]

    mod_in = raw.get("modules") or []
    modules = [str(x) for x in mod_in if str(x) in ACTIVE_WORK_MODULES]
    if "ledger_billing" not in modules:
        modules.insert(0, "ledger_billing")
    if tp != "CORPORATION" and "non_rental_sales" in modules:
        modules = [m for m in modules if m != "non_rental_sales"]

    corp_roles: List[str] = []
    if tp == "CORPORATION":
        cr_in = raw.get("corp_roles") or []
        corp_roles = [str(x) for x in cr_in if str(x) in VALID_CORP_ROLES]
        if "대표" not in corp_roles:
            corp_roles.insert(0, "대표")

    co_owners = rm.normalize_co_owners(raw.get("co_owners")) if "co_ownership" in ownership else []
    ec_raw = raw.get("entrust_config") if isinstance(raw.get("entrust_config"), dict) else {}
    entrust_config = {
        "owner_name": str(ec_raw.get("owner_name") or "").strip()[:40],
        "owner_account": str(ec_raw.get("owner_account") or "").strip()[:80],
        "fee_rate_pct": max(0.0, min(50.0, float(ec_raw.get("fee_rate_pct") if ec_raw.get("fee_rate_pct") not in (None, "") else 5.0))),
        "fee_vat_included": bool(ec_raw.get("fee_vat_included")),
        "sublease_consent_note": str(ec_raw.get("sublease_consent_note") or "").strip()[:120],
    } if ("entrusted_mgmt" in ownership or "sublease" in contracts) else {}

    st_raw = raw.get("short_term_config") if isinstance(raw.get("short_term_config"), dict) else {}
    st_unit = str(st_raw.get("billing_unit") or "MONTHLY").strip().upper()
    if st_unit not in ("DAILY", "WEEKLY", "MONTHLY"):
        st_unit = "MONTHLY"
    short_term_config = {
        "billing_unit": st_unit,
        "default_deposit": max(0, int(st_raw.get("default_deposit") or 0)),
        "default_cleaning_fee": max(0, int(st_raw.get("default_cleaning_fee") or 50000)),
    } if "short_term_goshiwon" in properties else {}

    np_raw = raw.get("nonprofit_config") if isinstance(raw.get("nonprofit_config"), dict) else {}
    nonprofit_config = {
        "unique_no": str(np_raw.get("unique_no") or "").strip()[:30],
        "profit_biz_started": bool(np_raw.get("profit_biz_started", True)),
        "reserve_rate_pct": max(0.0, min(100.0, float(np_raw.get("reserve_rate_pct") if np_raw.get("reserve_rate_pct") not in (None, "") else 50.0))),
    } if tp == "NONPROFIT_CLAN" else {}

    special_asset_kind = str(raw.get("special_asset_kind") or "PARKING").strip().upper()
    if special_asset_kind not in rm.SPECIAL_ASSET_KINDS:
        special_asset_kind = "PARKING"

    return {
        "preset": str(raw.get("preset") or "").strip()[:40],
        "taxpayer_type": tp,
        "ownership_options": ownership,
        "rental_reg_type": reg_type,
        "property_types": properties,
        "contract_modes": contracts,
        "modules": modules,
        "corp_roles": corp_roles,
        "co_owners": co_owners,
        "entrust_config": entrust_config,
        "short_term_config": short_term_config,
        "nonprofit_config": nonprofit_config,
        "special_asset_kind": special_asset_kind if "special_nonres" in properties else "",
        "special_assets": rm.normalize_special_assets(raw.get("special_assets")) if "special_nonres" in properties else [],
        "public_leases": rm.normalize_public_three_party(raw.get("public_leases")) if "public_three_party" in contracts else [],
    }

SINGLE_REGISTRY_BUILDING_TYPES = {"MULTIFAMILY", "DETACHED"}
UNIT_REGISTRY_BUILDING_TYPES = {"ROW_VILLA", "APARTMENT", "OFFICETEL"}


def resolve_auto_vat(is_vat_room: bool, tax_invoice_requested: bool) -> Tuple[bool, bool]:
    """건물정보 부가세대상 호실(비주거용) 여부와 세금계산서 요청 여부로 (vat_target, vat_separate)를 자동 결정한다.

    - 세금계산서 요청함(True)             → (True, True)  [부가세 10% 별도]
    - 세금계산서 미요청 + 비주거용 호실   → (True, False) [부가세 포함]
    - 세금계산서 미요청 + 주거용 호실     → (False, True) [부가세 없음 (면세)]
    """
    if tax_invoice_requested:
        return True, True
    if is_vat_room:
        return True, False
    return False, True


def room_is_vat_target(
    room: Optional["Room"],
    bldg: Optional["Building"] = None,
    room_no: str = "",
    branch: str = "",
) -> bool:
    """건물정보의 부가세 납부 대상 호실(vat_rooms) 설정을 기준으로 비주거용(부가세 대상) 여부를 판별한다."""
    rn = room_no or (room.room_no if room else "")
    br = branch or (room.branch if room else (bldg.branch if bldg else ""))
    b = bldg
    if b is None and room is not None and room.id_building:
        b = Building.get(room.id_building)
    if b is None and br:
        b = Building.first(branch=normalize_branch_id(br))
    if b is not None and rn:
        return b.is_vat_room(rn)
    return bool(room.vat_applicable) if room is not None else False


class Building(PoolObj):
    """건물 객체."""
    collection: ClassVar[str] = "buildings"
    label: ClassVar[str] = "건물"

    id: str = Field(default_factory=lambda: f"bldg_{uuid4().hex[:6]}")
    branch: str = "main"
    building_name: str = ""
    address: str = ""
    id_lessor: str = ""
    default_maintenance_fee: int = 50000
    common_entrance_pwd: str = "#1004*"
    default_doorlock_pwd: str = "*1234*"     # 호실 도어락 비밀번호가 비어 있을 때 자동 안내하는 초기 비밀번호
    wifi_info: str = "Rent3_Giga_WiFi / pass1234"
    property_value: int = 1200000000         # 자산 평가액 (세무/수익률 산출용)
    manager_phone: str = "010-1212-3434"
    vat_rooms: List[str] = Field(default_factory=list)         # 부가가치세 납부 대상 호실 리스트 (예: ["201", "202", ...])
    income_tax_rooms: List[str] = Field(default_factory=list)  # 종합소득세(과세신고) 대상 호실 리스트 (미포함 호실은 모든 과세자료 제외)
    income_tax_rooms_configured: bool = False                  # 과세신고 대상 호실 명시 설정 여부(전부 해제해도 빈 목록 유지)
    biz_company_name: str = ""               # 공급자 상호(미입력 시 building_name 사용)
    biz_type: str = "부동산업"               # 공급자 업태
    biz_item: str = "비주거용 건물 임대업"   # 공급자 종목
    building_type: str = ""                  # 부동산 종류: MULTIFAMILY | DETACHED | ROW_VILLA | APARTMENT | OFFICETEL | COMMERCIAL | MIXED
    taxpayer_type: str = ""                  # 세무서 사업자 유형: UNREGISTERED | INDIVIDUAL_EXEMPT | INDIVIDUAL_TAXABLE | CORPORATION
    corp_roles: List[str] = Field(default_factory=list)  # 법인 구성원 역할(비우면 미설정): 대표·임원·경리·현장 관리인·세무사
    is_multifamily: bool = False             # 다가구주택 여부 (단일 등기부 건물 — 한 호실 등기부 최신화 시 전 호실 자동 반영)
    is_registered_rental: bool = False       # 지자체 등록 주택임대사업자(민간임대주택) 여부
    rental_reg_type: str = ""                # "" | "SHORT_6Y" (6년 단기) | "LONG_10Y" (10년 장기)
    rental_reg_number: str = ""              # 지자체 임대사업자 등록번호
    rental_obligation_start: str = ""        # 임대의무기간 시작일 (YYYY-MM-DD)
    rental_obligation_end: str = ""          # 임대의무기간 만료일 (YYYY-MM-DD)
    registered_rental_rooms: List[str] = Field(default_factory=list)  # 등록 대상 호실 리스트 (비우면 건물 전체 등록)
    rental_region: str = ""                  # 임대보증금 보증 면제 판정(최우선변제금) 지역: ""(주소로 추정) | SEOUL | OVERCROWDED | METRO | OTHER
    rental_boki_registered: str = ""        # 임대사업자 등록 부기등기 여부: ""(미확인) | "Y"(완료) | "N"(미완료)
    operating_profile: Dict[str, Any] = Field(default_factory=dict)  # 3축 임대·관리 유형 체크 프로필(소유·사업자 / 물건·법령 / 계약·업무 모듈)

    @staticmethod
    def _clean_room_tok(x: Any) -> str:
        return re.sub(r"[\"'`\[\]\s]|호$", "", str(x or "").strip())

    def clean_vat_rooms(self) -> List[str]:
        out: List[str] = []
        for x in (self.vat_rooms or []):
            t = self._clean_room_tok(x)
            if t and t not in out:
                out.append(t)
        return out

    def clean_income_tax_rooms(self) -> List[str]:
        out: List[str] = []
        for x in (self.income_tax_rooms or []):
            t = self._clean_room_tok(x)
            if t and t not in out:
                out.append(t)
        return out

    def is_vat_room(self, room_no: str) -> bool:
        rn = self._clean_room_tok(room_no)
        return rn in self.clean_vat_rooms()

    def tax_included_rooms(self, all_rooms: List[Any]) -> List[str]:
        """종합소득세(과세신고) 대상 호실 목록. 미설정 시 전체 호실, 설정 시 지정 호실만 포함."""
        cleaned = self.clean_income_tax_rooms()
        if cleaned or self.income_tax_rooms_configured:
            return cleaned
        return [r.room_no for r in all_rooms]

    def is_income_tax_room(self, room_no: str) -> bool:
        rn = self._clean_room_tok(room_no)
        cleaned = self.clean_income_tax_rooms()
        if not cleaned and not self.income_tax_rooms_configured:
            return True
        return rn in cleaned

    def clean_registered_rental_rooms(self) -> List[str]:
        out: List[str] = []
        for x in (self.registered_rental_rooms or []):
            t = self._clean_room_tok(x)
            if t and t not in out:
                out.append(t)
        return out

    def is_registered_rental_room(self, room_no: str) -> bool:
        if not self.is_registered_rental:
            return False
        cleaned = self.clean_registered_rental_rooms()
        if not cleaned:
            return True
        rn = self._clean_room_tok(room_no)
        return rn in cleaned

    def rental_reg_label(self) -> str:
        t = str(self.rental_reg_type or "").strip().upper()
        if t == "SHORT_6Y":
            return "6년 단기 민간임대"
        if t == "LONG_10Y":
            return "10년 장기 민간임대"
        return "등록 민간임대주택"

    def building_type_label(self) -> str:
        code = str(self.building_type or "").strip().upper()
        if code in BUILDING_TYPES:
            return BUILDING_TYPES[code]
        return BUILDING_TYPES["MULTIFAMILY"] if self.is_multifamily else ""

    def taxpayer_type_label(self) -> str:
        code = str(self.taxpayer_type or "").strip().upper()
        return TAXPAYER_TYPES.get(code, "")

    def summary(self) -> str:
        return f"건물 {self.building_name} ({self.branch})"

    def rooms(self) -> List["Room"]:
        return sorted(Room.find(id_building=self.id), key=lambda r: r.room_no)

    def occupancy_stats(self) -> Dict[str, Any]:
        rms = self.rooms()
        total = len(rms)
        occupied = sum(1 for r in rms if r.is_occupied)
        vacant = total - occupied
        rate = round((occupied / total) * 100, 1) if total else 0.0
        return {
            "total_rooms": total,
            "occupied_rooms": occupied,
            "vacant_rooms": vacant,
            "occupancy_rate": rate,
        }


class Room(PoolObj):
    """호실 / 임대상세 / 공실 매물 객체."""
    collection: ClassVar[str] = "rooms"
    label: ClassVar[str] = "호실"

    id: str = Field(default_factory=lambda: f"room_{uuid4().hex[:6]}")
    branch: str = "main"
    id_building: str = ""
    building_name: Optional[str] = ""
    room_no: str = ""
    move_in_date: Optional[str] = ""
    payments: Optional[List[Any]] = Field(default_factory=list)
    name: str = ""
    floor: int = 2
    area_sqm: float = 23.0                   # 전용면적(㎡)
    total_floors: int = 0                    # 건물 전체 층수 (0 = 미입력)
    direction: str = ""                      # 향 (남향·동향 등)
    room_category: str = "주거용 원룸"        # 주거용 원룸(원룸) / 상가 / 사무실
    vat_applicable: bool = False             # 상가/업무용 시 True
    tax_invoice_requested: bool = False      # 호실 기본 세금계산서 요청 여부
    cash_receipt_requested: bool = False     # 호실 기본 현금영수증 요청 여부
    id_tenant: str = ""
    active_contract_id: str = ""
    # 아래 값들은 '실제로 입력·확인된 값'만 담는다 — 샘플 기본값을 넣지 않는다(예전에는 가짜 등기부·가전 옵션·도어락 번호가 모든 방에 자동으로 들어가 공개 매물에 나올 수 있었다)
    doorlock_pwd: str = ""
    registry_checked: bool = False
    registry_info: Dict[str, Any] = Field(default_factory=dict)
    building_ledger_checked: bool = False
    building_ledger_info: Dict[str, Any] = Field(default_factory=dict)
    status_description: str = ""
    option_list: List[Dict[str, Any]] = Field(default_factory=list)
    listing_spec: Dict[str, Any] = Field(default_factory=dict)  # 표준임대차계약서 참조 매물 세부조건(케이블TV·인터넷·엘리베이터·관리비포함·특약 등)
    lease_type: str = "월세"
    pay_timing: str = "후불"
    deposit: int = 5000000
    monthly_rent: int = 500000
    maintenance_fee: int = 50000
    cleaning_fee: int = 0
    available_from: str = "즉시입주"
    pre_moveout_notice: bool = False         # 만기 전출예정 회신 시 사전 공실 매물 예고 플래그
    # 입주 중인 호실을 사전 매물로 등록할 때 '다음 세입자용 조건'을 여기에 따로 둔다(현재 계약과 방 값은 건드리지 않는다).
    # 퇴실이 확정돼 호실이 비면(vacate) 방 값에 반영하고 곧바로 비운다. 새 계약이 체결되면 계약 값으로 덮이고 이 값도 비워진다.
    next_listing: Dict[str, Any] = Field(default_factory=dict)
    draft_contract_id: str = ""              # 매물 등록 시 기존 계약/호실을 복사해 만든 임시 계약 객체(status=LISTING_DRAFT). 스마트 계약 체결 시 그대로 정식 계약(ACTIVE/SCHEDULED)으로 승격된다
    reserved_contract_id: str = ""           # 입주 중인 전출 예정 호실에 미리 체결한 '예약 계약'(status=SCHEDULED). 퇴실 확정(vacate) 때 새 입주자로 바뀐다
    next_terms: Dict[str, Any] = Field(default_factory=dict)   # 임대인이 저장해 둔 '다음 계약 조건'(보증금·월세·관리비·청소비·납부시기). 지금 계약은 만기까지 그대로이고, 신규 입주·연장 적용 시 현재 계약 조건을 대체한다
    TERMS_FIELDS: ClassVar[tuple] = ("deposit", "monthly_rent", "maintenance_fee", "cleaning_fee", "pay_timing")
    is_published: bool = True
    images: List[str] = Field(default_factory=list)

    @property
    def is_occupied(self) -> bool:
        return bool(self.id_tenant and self.active_contract_id)

    def summary(self) -> str:
        state = "입주중" if self.is_occupied else ("공실게시" if self.is_published else "공실비공개")
        return f"호실 {self.branch}:{self.room_no}호 ({state})"

    def update_doorlock(self, new_pwd: str, app_source: str = "rent3_lessor") -> "Room":
        if not new_pwd or len(new_pwd.strip()) < 4:
            raise DomainError("도어락 비밀번호는 4자리 이상이어야 합니다.", hint="예: 4860*")
        self.doorlock_pwd = new_pwd.strip()
        if self.id_tenant:
            t = Tenant.get(self.id_tenant)
            if t:
                t.doorlock_pwd = self.doorlock_pwd
                t.save(action="doorlock_synced", app_source=app_source)
        return self.save(action="doorlock_updated", app_source=app_source)

    LISTING_FIELDS: ClassVar[tuple] = (
        "name", "room_category", "floor", "area_sqm", "total_floors", "direction",
        "deposit", "monthly_rent", "maintenance_fee", "cleaning_fee", "pay_timing",
        "vat_applicable", "available_from", "status_description", "option_list", "listing_spec",
    )

    def as_listing(self) -> "Room":
        """공개 목록·홍보글이 읽는 값: 입주 중이고 다음 세입자용 조건이 있으면 그 조건을 덮어쓴 복사본(저장하지 않는다)."""
        if self.is_occupied and (self.next_listing or self.next_terms):
            merged = {**{k: v for k, v in (self.next_terms or {}).items() if k in self.TERMS_FIELDS}, **(self.next_listing or {})}
            return self.model_copy(update={k: v for k, v in merged.items() if k in self.LISTING_FIELDS})
        return self

    def seed_listing_from_terms(self) -> None:
        """사전 매물로 공개할 때 매물 조건(next_listing)이 비어 있으면 임대인이 저장해 둔 '다음 계약 조건'을 매물 조건으로 쓴다."""
        if not self.next_listing and self.next_terms:
            self.next_listing = {k: v for k, v in self.next_terms.items() if k in self.TERMS_FIELDS}

    def reservation(self) -> Optional["Contract"]:
        """이 호실에 미리 체결해 둔 예약 계약(SCHEDULED). 없으면 None."""
        ct = Contract.get(self.reserved_contract_id) if self.reserved_contract_id else None
        return ct if (ct is not None and ct.status == "SCHEDULED") else None

    def listing_draft_contract(self) -> Optional["Contract"]:
        """매물 등록 시 복제·보관된 임시 계약 객체(status=LISTING_DRAFT). 없으면 None."""
        ct = Contract.get(self.draft_contract_id) if self.draft_contract_id else None
        if ct is not None and ct.status == "LISTING_DRAFT":
            return ct
        ct2 = Contract.first(id_room=self.id, status="LISTING_DRAFT")
        return ct2

    def upsert_listing_draft_contract(
        self,
        *,
        deposit: int,
        monthly_rent: int,
        maintenance_fee: int,
        cleaning_fee: int = 0,
        pay_timing: str = "후불",
        move_in_date: str = "",
        vat_target: bool = False,
        option_snapshot: Optional[List[Dict[str, Any]]] = None,
        special_terms: str = "",
        app_source: str = "rent3_lessor",
    ) -> "Contract":
        """기존 계약/호실 객체를 복사해 새 임시 계약 객체(LISTING_DRAFT)를 생성하거나 갱신한다. 현재 입주자 계약은 건드리지 않는다."""
        draft = self.listing_draft_contract()
        src_ct = Contract.get(self.active_contract_id) if self.active_contract_id else None
        if draft is None:
            draft = Contract(
                branch=self.branch,
                id_building=self.id_building,
                id_room=self.id,
                room_no=self.room_no,
                id_tenant="",
                tenant_name="",
                tenant_phone="",
                lease_type=(src_ct.lease_type if src_ct else self.lease_type) or "월세",
                pay_timing=pay_timing or (src_ct.pay_timing if src_ct else self.pay_timing) or "후불",
                vat_target=bool(vat_target),
                deposit=int(deposit),
                contract_deposit=max(0, int(deposit) // 10),
                monthly_rent=int(monthly_rent),
                maintenance_fee=int(maintenance_fee),
                cleaning_fee=int(cleaning_fee or 0),
                move_in_date=move_in_date or "",
                option_snapshot=list(option_snapshot if option_snapshot is not None else (src_ct.option_snapshot if src_ct else self.option_list)),
                special_terms=special_terms or (src_ct.special_terms if src_ct else ""),
                status="LISTING_DRAFT",
            )
            action = "listing_draft_contract_cloned"
        else:
            draft.pay_timing = pay_timing or draft.pay_timing or "후불"
            draft.vat_target = bool(vat_target)
            draft.deposit = int(deposit)
            draft.contract_deposit = max(0, int(deposit) // 10)
            draft.monthly_rent = int(monthly_rent)
            draft.maintenance_fee = int(maintenance_fee)
            draft.cleaning_fee = int(cleaning_fee or 0)
            if move_in_date:
                draft.move_in_date = move_in_date
            if option_snapshot is not None:
                draft.option_snapshot = list(option_snapshot)
            if special_terms:
                draft.special_terms = special_terms
            action = "listing_draft_contract_updated"
        draft.vat = draft.compute_vat()
        draft.save(action=action, app_source=app_source)
        self.draft_contract_id = draft.id
        return draft

    @staticmethod
    def sync_listing_draft_from_cosign(
        draft_contract_id: str,
        terms: Optional[Dict[str, Any]] = None,
        option_checks: Optional[List[Dict[str, Any]]] = None,
        app_source: str = "rent3_contract",
    ) -> Optional["Contract"]:
        """스마트 계약 3단계 조율 내용을 매물 등록 임시 계약 객체(LISTING_DRAFT)에 동기화한다."""
        if not draft_contract_id:
            return None
        draft_ct = Contract.get(draft_contract_id)
        if draft_ct is None or draft_ct.status != "LISTING_DRAFT":
            return None
        tm = terms or {}
        draft_ct.deposit = int(tm.get("deposit", draft_ct.deposit) or 0)
        draft_ct.contract_deposit = int(tm.get("contract_deposit", draft_ct.contract_deposit) or 0)
        draft_ct.monthly_rent = int(tm.get("monthly_rent", draft_ct.monthly_rent) or 0)
        draft_ct.maintenance_fee = int(tm.get("maintenance_fee", draft_ct.maintenance_fee) or 0)
        draft_ct.cleaning_fee = int(tm.get("cleaning_fee", draft_ct.cleaning_fee) or 0)
        draft_ct.pay_timing = str(tm.get("pay_timing") or draft_ct.pay_timing or "후불")
        if tm.get("move_in_date"):
            draft_ct.move_in_date = str(tm["move_in_date"])
        if tm.get("special_terms") is not None:
            draft_ct.special_terms = str(tm["special_terms"])
        if option_checks is not None:
            draft_ct.option_snapshot = list(option_checks)
        draft_ct.vat = draft_ct.compute_vat()
        draft_ct.save(action="listing_draft_synced_from_cosign", app_source=app_source)
        return draft_ct

    def room_contract_history(self) -> List[Dict[str, Any]]:
        """한 호실에 기간별로 이어진 계약 객체(ENDED → ACTIVE → SCHEDULED)와 각 기간별 수납 합계를 시간순으로 반환한다."""
        from ..models import Pay
        cts = [c for c in Contract.find(id_room=self.id) if c.status != "LISTING_DRAFT"]
        cts.sort(key=lambda c: (c.move_in_date or c.contract_date or c.created_at or "", c.id))
        pays_by_ct: Dict[str, List[Any]] = {}
        for p in Pay.find(id_room=self.id):
            if p.status != "ACTIVE" or p.payment_kind == "CONTRACT_DEPOSIT":
                continue
            pays_by_ct.setdefault(p.id_contract, []).append(p)
        out: List[Dict[str, Any]] = []
        for c in cts:
            ps = sorted(pays_by_ct.get(c.id, []), key=lambda x: (x.billing_month or x.paid_date or "", x.id))
            out.append({
                "contract_id": c.id,
                "status": c.status,
                "tenant_name": c.tenant_name or "(미정)",
                "move_in_date": c.move_in_date or "-",
                "expiry_date": c.expiry_date or "-",
                "ended_at": (c.ended_at or "")[:10],
                "deposit": int(c.deposit or 0),
                "monthly_rent": int(c.monthly_rent or 0),
                "maintenance_fee": int(c.maintenance_fee or 0),
                "pay_count": len(ps),
                "total_paid": sum(int(x.total_amount or 0) for x in ps),
                "first_ym": ps[0].billing_month if ps else "",
                "last_ym": ps[-1].billing_month if ps else "",
            })
        return out

    def expected_vacate_date(self) -> str:
        """입주 중인 호실의 예상 퇴실일(YYYY-MM-DD): 임차인이 회신한 전출 예정일 → 입주가능일에 적은 날짜 → 현재 계약 만기일. 모르면 ''."""
        if not self.active_contract_id:
            return ""
        try:
            from ..ops import ExpiryRenewalCheck
            chk = ExpiryRenewalCheck.for_contract(self.active_contract_id)
            if chk and re.match(r"^\d{4}-\d{2}-\d{2}$", chk.planned_move_out_date or ""):
                return chk.planned_move_out_date
        except Exception:
            pass
        m = re.search(r"\d{4}-\d{2}-\d{2}", self.available_from or "")
        if m:
            return m.group(0)
        ct = Contract.get(self.active_contract_id)
        return (ct.expiry_date or "") if ct else ""

    PRELIST_ALERT_DAYS: ClassVar[int] = 30      # 만기 전출 예정 호실은 퇴실 기준일(만기) 30일 전에 임대인에게 매물(PDF) 등록 알림을 보낸다

    def prelist_open_date(self, planned: str = "") -> str:
        """만기 전출 예정 호실의 매물(PDF) 등록 알림 기준일(YYYY-MM-DD) = 퇴실 기준일(만기)의 30일 전.
        퇴실 기준일은 임차인이 회신한 전출 예정일(planned 로 직접 줄 수도 있음), 없으면 현재 계약 만기일. 모르면 ''."""
        ref = (planned or "").strip()
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", ref):
            ref = ""
            if self.active_contract_id:
                try:
                    from ..ops import ExpiryRenewalCheck
                    chk = ExpiryRenewalCheck.for_contract(self.active_contract_id)
                    if chk and re.match(r"^\d{4}-\d{2}-\d{2}$", chk.planned_move_out_date or ""):
                        ref = chk.planned_move_out_date
                except Exception:
                    pass
        if not ref and self.active_contract_id:
            ct = Contract.get(self.active_contract_id)
            ref = (ct.expiry_date or "") if ct else ""
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", ref):
            return ""
        try:
            return (date.fromisoformat(ref) - timedelta(days=self.PRELIST_ALERT_DAYS)).isoformat()
        except ValueError:
            return add_months_str(ref, -1)

    def cancel_reservation(self, reason: str = "", app_source: str = "rent3_lessor") -> "Contract":
        """예약 계약을 취소한다(체결 후 아직 입주 전). 계약은 CANCELLED, 호실은 전출 예정 사전 매물로 다시 공개한다.
        이미 받은 계약금 반환은 당사자가 직접 처리한다(수납 기록은 지우지 않는다)."""
        ct = self.reservation()
        if ct is None:
            raise DomainError("취소할 예약 계약이 없습니다.")
        ct.status = "CANCELLED"
        ct.ended_at = date_today().isoformat()
        ct.special_terms = (ct.special_terms or "") + (f"\n[예약 취소 사유] {reason.strip()}" if reason.strip() else "\n[예약 취소]")
        ct.save(action="reserved_contract_cancelled", app_source=app_source)
        self.reserved_contract_id = ""
        if not ct.renews_contract_id:           # 새 입주자 예약이었다면 전출 예정 사전 매물로 다시 공개(연장 예약은 매물이 아니다)
            self.is_published = True
        self.save(action="room_reservation_cancelled", app_source=app_source)
        return ct

    def reservation_is_renewal(self) -> bool:
        ct = self.reservation()
        return bool(ct is not None and ct.renews_contract_id)

    def activate_renewal(self, ct: "Contract", app_source: str = "rent3_system") -> "Room":
        """미리 체결한 연장 재계약의 시작일이 되면: 이전 계약을 RENEWED 로 닫고 새 계약을 ACTIVE 로 올리며 호실의 조건을 새 조건으로 바꾼다.
        그 전까지는 이전 계약 조건으로 청구한다. 임차인·입주 상태는 그대로다."""
        old = Contract.get(ct.renews_contract_id)
        if old is not None and old.status == "ACTIVE":
            old.status = "RENEWED"
            old.ended_at = ct.move_in_date or date_today().isoformat()
            old.save(action="contract_renewed_replaced", app_source=app_source)
        ct.status = "ACTIVE"
        ct.save(action="renewal_contract_activated", app_source=app_source)
        self.active_contract_id = ct.id
        self.deposit, self.monthly_rent, self.maintenance_fee = ct.deposit, ct.monthly_rent, ct.maintenance_fee
        self.cleaning_fee = ct.cleaning_fee or 0
        self.lease_type, self.pay_timing = ct.lease_type, ct.pay_timing
        self.pre_moveout_notice = False
        self.next_listing = {}
        self.next_terms = {}
        self.reserved_contract_id = ""
        self.available_from = "즉시입주"
        self.is_published = False
        return self.save(action="room_renewal_applied", app_source=app_source)

    def _activate_reservation(self, ct: "Contract", app_source: str) -> "Room":
        """퇴실이 확정되어 방이 비는 순간, 미리 체결한 예약 계약이 입주 계약(ACTIVE)이 되고 임차인이 입주한다."""
        ct.status = "ACTIVE"
        ct.save(action="reserved_contract_activated", app_source=app_source)
        self.id_tenant = ct.id_tenant
        self.active_contract_id = ct.id
        self.deposit, self.monthly_rent, self.maintenance_fee = ct.deposit, ct.monthly_rent, ct.maintenance_fee
        self.cleaning_fee = ct.cleaning_fee or 0
        self.lease_type, self.pay_timing = ct.lease_type, ct.pay_timing
        self.pre_moveout_notice = False
        self.next_listing = {}
        self.next_terms = {}
        self.reserved_contract_id = ""
        self.available_from = "즉시입주"
        self.is_published = False
        t = Tenant.get(ct.id_tenant)
        if t is not None:
            t.status = "ACTIVE"
            t.current_room_id, t.room_no, t.branch, t.id_building = self.id, self.room_no, self.branch, self.id_building
            t.doorlock_pwd = self.doorlock_pwd
            t.save(action="tenant_activated_from_reservation", app_source=app_source)
        return self.save(action="room_assigned_from_reservation", app_source=app_source)

    def vacate(self, app_source: str = "rent3_lessor") -> "Room":
        """퇴실 정산 완료 시 공실 전환 및 직거래 매물 자동 재노출. 다음 세입자용 조건(next_listing)이 있으면 방 값으로 반영하고 비운다.
        미리 체결한 예약 계약이 있으면 공실로 내놓지 않고 곧바로 그 계약의 임차인이 입주한다."""
        reserved = self.reservation()
        if reserved is not None and reserved.renews_contract_id:
            # 지금 임차인의 연장 재계약 예약인데 퇴실이 확정됐다 → 연장은 효력이 없으니 취소하고 보통의 퇴실 처리로 이어 간다
            reserved.status = "CANCELLED"
            reserved.ended_at = date_today().isoformat()
            reserved.special_terms = (reserved.special_terms or "") + "\n[연장 예약 자동 취소] 만기 전에 퇴실이 확정되어 연장 재계약이 취소되었습니다."
            reserved.save(action="renewal_reservation_cancelled_on_vacate", app_source=app_source)
            self.reserved_contract_id = ""
            reserved = None
        if reserved is not None:
            self.id_tenant = ""
            self.active_contract_id = ""
            return self._activate_reservation(reserved, app_source)
        nl = {k: v for k, v in (self.next_listing or {}).items() if k in self.LISTING_FIELDS}
        for k, v in nl.items():
            setattr(self, k, v)
        for k, v in (self.next_terms or {}).items():            # 임대인이 저장해 둔 다음 계약 조건(매물 조건이 따로 없는 항목만)
            if k in self.TERMS_FIELDS and k not in nl:
                setattr(self, k, v)
        self.next_listing = {}
        self.next_terms = {}
        self.id_tenant = ""
        self.active_contract_id = ""
        self.pre_moveout_notice = False
        self.is_published = True
        if not str(nl.get("available_from") or "").strip():
            self.available_from = "즉시입주"
        return self.save(action="room_vacated_and_relisted", app_source=app_source)

    def save(self, action: str = "updated", app_source: str = "rent3") -> "Room":
        res = super().save(action=action, app_source=app_source)
        try:
            pool().save_room_partition(fieldcrypto.seal(self.model_dump()))
        except Exception:
            pass
        return res
