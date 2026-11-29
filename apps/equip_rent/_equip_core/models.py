"""
apps/equip_rent/_equip_core/models.py — EquipRent 도메인 객체.

LessorCompany(임대 회사) 1 : Equipment N
LesseeCompany(임차 회사) 1 : WorkSite N : EquipContract N (장비 1대당 1계약)
EquipContract 1 : OperationLog N / EquipBill N(월별 청구) / EquipPayment N(입금)
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any, ClassVar, Dict, List, Optional

from pydantic import Field

from core.errors import Conflict, DomainError, Mismatch

from .pool import PoolObj, now_iso

MAX_EQUIP_PHOTOS = 8
EQUIP_PHOTO_DIR = "equip_photos"
_UNSPLASH = "https://images.unsplash.com/photo-{}?w=800&q=80"
# 임대사가 사진을 올리기 전까지 포털·콘솔에 보여줄 유형별 대표 예시 사진 (Unsplash 무료 라이선스).
TYPE_SAMPLE_PHOTOS = {k: _UNSPLASH.format(v) for k, v in {
    "크레인": "1770149683239-e22145da01ab", "굴착기": "1580901369227-308f6f40bdeb", "지게차": "1620388640785-892616248ec8",
    "콘크리트펌프": "1779518084451-f9a3386015f9", "고소작업대": "1756402664856-91a90f90b70b", "덤프트럭": "1760568787655-247d67618f37",
    "로더": "1751054786365-4b02b690d301", "롤러": "1782442002533-1aec0cf5a9d8", "항타기": "1575281923032-f40d94ef6160",
    "기타": "1575281923032-f40d94ef6160"}.items()}


def equip_photo_url(file: str) -> str:
    """임대사가 올린 매물 사진의 공개 URL (포털 API 가 서빙)."""
    return "/api/equip_portal/photos/" + file.split("/")[-1]


EQUIPMENT_TYPES = ("크레인", "굴착기", "지게차", "콘크리트펌프", "고소작업대", "덤프트럭", "로더", "롤러", "항타기", "기타")
EQUIP_STATUSES = ("AVAILABLE", "RESERVED", "DEPLOYED", "MAINTENANCE")
BILLING_UNITS = ("MONTHLY", "DAILY")
CONTRACT_STATUSES = ("ACTIVE", "RETURN_PENDING", "ENDED")
IDLE_REASONS = ("", "우천", "강풍", "현장대기", "장비점검", "공휴일", "기타")

# 상태 전이표: 현재 상태 → 허용되는 다음 상태
_EQUIP_TRANSITIONS: Dict[str, tuple] = {
    "AVAILABLE": ("RESERVED", "DEPLOYED", "MAINTENANCE"),
    "RESERVED": ("AVAILABLE", "DEPLOYED"),
    "DEPLOYED": ("AVAILABLE", "MAINTENANCE"),
    "MAINTENANCE": ("AVAILABLE",),
}

BIZ_NO_RE = re.compile(r"^\d{3}-\d{2}-\d{5}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def norm_biz_no(v: str) -> str:
    digits = re.sub(r"\D", "", v or "")
    if len(digits) != 10:
        raise Mismatch("사업자등록번호는 숫자 10자리여야 합니다.", hint="예: 123-45-67890")
    return f"{digits[:3]}-{digits[3:5]}-{digits[5:]}"


def parse_date(v: str, label: str = "날짜") -> date:
    if not v or not DATE_RE.match(v):
        raise Mismatch(f"{label} 형식이 올바르지 않습니다.", hint="YYYY-MM-DD 형식으로 입력해 주세요.")
    try:
        return date.fromisoformat(v)
    except ValueError:
        raise Mismatch(f"{label} '{v}' 은(는) 존재하지 않는 날짜입니다.", hint="YYYY-MM-DD 형식으로 입력해 주세요.")


class CompanyBase(PoolObj):
    biz_no: str = ""
    company_name: str = ""
    ceo_name: str = ""
    address: str = ""
    tax_email: str = ""
    manager_name: str = ""
    manager_phone: str = ""
    pin_hash: str = ""

    def public(self) -> Dict[str, Any]:
        d = self.model_dump(mode="json")
        d.pop("pin_hash", None)
        return d


class LessorCompany(CompanyBase):
    collection: ClassVar[str] = "lessors"
    id_prefix: ClassVar[str] = "lsr"
    bank_account: str = ""


class LesseeCompany(CompanyBase):
    collection: ClassVar[str] = "lessees"
    id_prefix: ClassVar[str] = "lse"


class Equipment(PoolObj):
    collection: ClassVar[str] = "equipment"
    id_prefix: ClassVar[str] = "eq"

    lessor_id: str = ""
    equipment_type: str = "기타"
    equipment_name: str = ""
    reg_no: str = ""
    model_spec: str = ""
    tonnage: float = 0.0
    region: str = ""
    year_made: int = 0
    inspection_until: str = ""
    insurance_info: Dict[str, Any] = Field(default_factory=lambda: {"provider": "", "policy_no": "", "valid_until": ""})
    registry: Dict[str, Any] = Field(default_factory=lambda: {"owner_name": "", "lien": False, "seizure": False})
    rate_daily: int = 0
    rate_monthly: int = 0
    overtime_rate_hr: int = 0
    std_hours_day: int = 8
    std_hours_month: int = 174
    cost_terms: Dict[str, Any] = Field(default_factory=lambda: {
        "operator_included": True, "fuel_payer": "임차인(건설사)",
        "transport_payer": "임차인(건설사)", "lodging_payer": "현장 제공"})
    payment_guarantee_required: bool = True
    payment_due_days: int = 15
    custom_clauses: str = ""
    status: str = "AVAILABLE"
    spec_pdf_url: str = ""
    published: bool = True
    photos: List[Dict[str, Any]] = Field(default_factory=list)  # 매물 사진 [{sha256, file, size, at, label}] · 0번이 대표

    def validate_fields(self) -> "Equipment":
        if self.equipment_type not in EQUIPMENT_TYPES:
            raise Mismatch(f"장비 유형 '{self.equipment_type}' 은(는) 지원하지 않습니다.", hint="목록에서 선택해 주세요.")
        if not self.equipment_name.strip() or not self.reg_no.strip():
            raise Mismatch("장비명과 건설기계 등록번호는 필수입니다.", hint="예: 25톤 카고크레인 / 경기04바2580")
        if self.rate_daily < 0 or self.rate_monthly < 0 or self.overtime_rate_hr < 0:
            raise Mismatch("단가는 0원 이상이어야 합니다.")
        if self.rate_daily == 0 and self.rate_monthly == 0:
            raise Mismatch("일대 또는 월대 단가 중 하나는 입력해야 합니다.")
        if self.std_hours_day <= 0 or self.std_hours_month <= 0:
            raise Mismatch("기준 가동시간은 0보다 커야 합니다.", hint="표준: 1일 8시간 / 월 174시간")
        if self.inspection_until:
            parse_date(self.inspection_until, "정기검사 유효기간")
        if self.insurance_info.get("valid_until"):
            parse_date(str(self.insurance_info["valid_until"]), "보험 만료일")
        dup = [e for e in Equipment.find(reg_no=self.reg_no) if e.id != self.id]
        if dup:
            raise Conflict(f"등록번호 {self.reg_no} 장비가 이미 등록되어 있습니다.")
        return self

    def set_status(self, new_status: str) -> "Equipment":
        if new_status not in EQUIP_STATUSES:
            raise Mismatch(f"알 수 없는 장비 상태 '{new_status}'")
        if new_status == self.status:
            return self
        if new_status not in _EQUIP_TRANSITIONS.get(self.status, ()):
            raise Conflict(f"장비 상태를 {self.status} → {new_status} 로 바꿀 수 없습니다.",
                           hint="투입 중(DEPLOYED) 장비는 반납 확인 후 변경할 수 있습니다.")
        self.status = new_status
        return self

    def inspection_valid(self, on: Optional[date] = None) -> bool:
        if not self.inspection_until:
            return False
        return date.fromisoformat(self.inspection_until) >= (on or date.today())

    def insurance_valid(self, on: Optional[date] = None) -> bool:
        vu = str(self.insurance_info.get("valid_until") or "")
        if not vu or not self.insurance_info.get("provider"):
            return False
        return date.fromisoformat(vu) >= (on or date.today())

    def public_view(self) -> Dict[str, Any]:
        d = self.model_dump(mode="json")
        d["insurance_info"] = {k: v for k, v in self.insurance_info.items() if k != "policy_no"}
        d["inspection_ok"] = self.inspection_valid()
        d["insurance_ok"] = self.insurance_valid()
        lessor = LessorCompany.get(self.lessor_id)
        d["lessor_name"] = lessor.company_name if lessor else ""
        d["photos"] = [{**x, "url": equip_photo_url(x["file"])} for x in self.photos]
        d["cover_url"] = d["photos"][0]["url"] if self.photos else TYPE_SAMPLE_PHOTOS.get(self.equipment_type, TYPE_SAMPLE_PHOTOS["기타"])
        d["cover_is_sample"] = not self.photos
        return d


class WorkSite(PoolObj):
    collection: ClassVar[str] = "sites"
    id_prefix: ClassVar[str] = "site"

    lessee_id: str = ""
    site_name: str = ""
    site_address: str = ""
    prime_contractor: str = ""
    payment_guarantee_no: str = ""
    guarantee_issuer: str = ""

    def validate_fields(self) -> "WorkSite":
        if not self.site_name.strip() or not self.site_address.strip():
            raise Mismatch("현장명과 현장 소재지는 필수입니다.")
        return self


class EquipContract(PoolObj):
    collection: ClassVar[str] = "contracts"
    id_prefix: ClassVar[str] = "ctr"

    lessor_id: str = ""
    lessee_id: str = ""
    site_id: str = ""
    equipment_id: str = ""
    session_id: str = ""
    billing_unit: str = "MONTHLY"
    unit_rate: int = 0
    vat_separate: bool = True
    start_date: str = ""
    end_date: str = ""
    std_hours_day: int = 8
    std_hours_month: int = 174
    overtime_rate_hr: int = 0
    cost_terms: Dict[str, Any] = Field(default_factory=dict)
    transport_fee: int = 0
    extras: List[Dict[str, Any]] = Field(default_factory=list)   # [{ym, label, amount}]
    payment_due_days: int = 15
    delay_interest_pct: float = 15.0
    payment_guarantee_no: str = ""
    dispatch_checklist: Dict[str, Any] = Field(default_factory=dict)
    dispatch_hour_meter: float = 0.0
    dispatch_photos: List[Dict[str, Any]] = Field(default_factory=list)
    return_checklist: Dict[str, Any] = Field(default_factory=dict)
    return_hour_meter: float = 0.0
    return_photos: List[Dict[str, Any]] = Field(default_factory=list)
    return_note: str = ""
    standard_terms: Dict[str, Any] = Field(default_factory=dict)
    signatures: Dict[str, Any] = Field(default_factory=dict)
    integrity_hash: str = ""
    status: str = "ACTIVE"
    delivered_at: str = ""
    return_requested_at: str = ""
    returned_at: str = ""

    def validate_terms(self) -> "EquipContract":
        if self.billing_unit not in BILLING_UNITS:
            raise Mismatch("청구 단위는 MONTHLY(월대) 또는 DAILY(일대)여야 합니다.")
        if self.unit_rate <= 0:
            raise Mismatch("약정 단가는 0원보다 커야 합니다.")
        s = parse_date(self.start_date, "사용 시작일")
        e = parse_date(self.end_date, "사용 종료일")
        if e < s:
            raise Mismatch("사용 종료일이 시작일보다 빠릅니다.")
        if not (0 <= self.delay_interest_pct <= 40):
            raise Mismatch("지연이자율은 0~40% 범위여야 합니다.")
        if not (0 <= self.payment_due_days <= 60):
            raise Mismatch("지급 기한은 0~60일 범위여야 합니다.", hint="하도급법상 60일 이내 지급")
        return self

    def add_extra(self, ym: str, label: str, amount: int) -> "EquipContract":
        if not re.match(r"^\d{4}-\d{2}$", ym or ""):
            raise Mismatch("청구월은 YYYY-MM 형식이어야 합니다.")
        if amount <= 0 or not label.strip():
            raise Mismatch("부대비 항목명과 0원보다 큰 금액을 입력해 주세요.")
        self.extras.append({"ym": ym, "label": label.strip(), "amount": int(amount), "at": now_iso()})
        return self


class OperationLog(PoolObj):
    collection: ClassVar[str] = "oplogs"
    id_prefix: ClassVar[str] = "op"

    contract_id: str = ""
    work_date: str = ""
    hours_worked: float = 0.0
    overtime_hours: float = 0.0
    idle_reason: str = ""
    operator_ok: bool = False
    site_mgr_ok: bool = False
    memo: str = ""

    def validate_fields(self, contract: EquipContract) -> "OperationLog":
        d = parse_date(self.work_date, "작업일")
        if not (date.fromisoformat(contract.start_date) <= d <= date.fromisoformat(contract.end_date)):
            raise Mismatch("작업일이 계약 사용기간 밖입니다.", hint=f"{contract.start_date} ~ {contract.end_date}")
        if not (0 <= self.hours_worked <= 24) or self.overtime_hours < 0:
            raise Mismatch("가동시간은 0~24시간 범위여야 합니다.")
        if self.idle_reason not in IDLE_REASONS:
            raise Mismatch(f"대기 사유는 {', '.join(r for r in IDLE_REASONS if r)} 중 하나여야 합니다.")
        if self.hours_worked == 0 and not self.idle_reason:
            raise Mismatch("가동시간이 0이면 대기 사유를 선택해 주세요.")
        dup = [o for o in OperationLog.find(contract_id=self.contract_id, work_date=self.work_date) if o.id != self.id]
        if dup:
            raise Conflict(f"{self.work_date} 가동일지가 이미 있습니다.", hint="기존 일지를 수정해 주세요.")
        if self.overtime_hours == 0:
            self.overtime_hours = max(0.0, self.hours_worked - contract.std_hours_day)
        return self


class EquipBill(PoolObj):
    """장비 계약 1건의 월별 청구서 (월 마감 시 생성·갱신)."""
    collection: ClassVar[str] = "bills"
    id_prefix: ClassVar[str] = "bill"

    contract_id: str = ""
    lessor_id: str = ""
    lessee_id: str = ""
    site_id: str = ""
    equipment_id: str = ""
    ym: str = ""
    period_start: str = ""
    period_end: str = ""
    billing_unit: str = "MONTHLY"
    work_days: int = 0
    total_hours: float = 0.0
    overtime_hours: float = 0.0
    base_amount: int = 0
    overtime_amount: int = 0
    extras_amount: int = 0
    supply_amount: int = 0
    vat: int = 0
    total: int = 0
    due_date: str = ""
    detail: List[str] = Field(default_factory=list)
    tax_invoice_exported_at: str = ""


class EquipPayment(PoolObj):
    collection: ClassVar[str] = "payments"
    id_prefix: ClassVar[str] = "pay"

    lessor_id: str = ""
    lessee_id: str = ""
    contract_id: str = ""      # 비우면 해당 건설사 전체 청구서에 FIFO 배분
    amount: int = 0
    paid_date: str = ""
    memo: str = ""

    def validate_fields(self) -> "EquipPayment":
        if self.amount <= 0:
            raise Mismatch("입금액은 0원보다 커야 합니다.")
        parse_date(self.paid_date, "입금일")
        if not self.lessee_id:
            raise DomainError("입금한 건설사를 선택해 주세요.")
        return self
