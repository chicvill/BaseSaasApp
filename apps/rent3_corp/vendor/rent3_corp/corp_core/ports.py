"""도메인이 아는 유일한 외부 접점. 단독 예제는 SQLite, 결합 시 Rent3 어댑터가 구현한다.

필드는 Rent3 `_rent3_core/domains/models_*.py` 를 읽고 맞췄다(docs/RENT3_FIELD_MAPPING.md 참조).
원칙:
- ID는 문자열이다(Rent3: "ct_ab12cd34", "pay_...", "bldg_...").
- 금액은 원 단위 정수, 날짜는 "YYYY-MM-DD", 귀속월은 "YYYY-MM" 문자열이다.
- 어댑터는 읽기 전용이다. Rent3 데이터를 이 앱이 고치지 않는다.
- 도메인은 Rent3 원본 필드명을 모른다. 어댑터가 아래 이름으로 바꿔서 넘긴다.
"""
from typing import Iterable, Optional, Protocol, TypedDict


class PartyRepo(Protocol):
    def get_party(self, party_id: str) -> Optional[dict]: ...
    def save_party(self, data: dict) -> str: ...


class ContractRow(TypedDict, total=False):
    """ContractSource 가 돌려주는 한 건. 원본 Rent3 Contract 필드 → 이름 매핑은 문서 3장."""
    contract_id: str
    building_id: str
    unit_no: str              # Rent3 room_no
    tenant_name: str
    tenant_biz_no: str        # 세금계산서 공급받는자 사업자번호(없으면 "")
    tenant_company: str
    tenant_ceo: str
    tenant_email: str
    lease_type: str           # "월세" | "전세" (Rent3 원문 그대로)
    pay_timing: str           # "선불" | "후불"
    start_date: str           # Rent3 move_in_date
    end_date: str             # Rent3 expiry_date
    moved_out_date: str       # Rent3 move_out_date
    deposit: int
    monthly_rent: int
    maintenance_fee: int
    vat_target: bool          # 과세 대상 계약 여부
    vat_separate: bool        # 부가세 별도 청구 여부
    status: str               # ACTIVE | TERMINATED | RENEWED | SCHEDULED | CANCELLED


class PaymentRow(TypedDict, total=False):
    """PaymentSource 가 돌려주는 한 건(무효 처리된 건은 어댑터가 제외한다)."""
    payment_id: str
    contract_id: str
    building_id: str
    unit_no: str
    billing_month: str        # "YYYY-MM"
    paid_date: str
    rent_amount: int
    maintenance_amount: int
    vat_amount: int
    total_amount: int
    kind: str                 # MONTHLY_RENT | CONTRACT_DEPOSIT
    is_carryover: bool        # 과년도 이월 정산 수납
    cash_receipt_no: str


class BuildingRow(TypedDict, total=False):
    """BuildingSource 가 돌려주는 한 건. Rent3 Building."""
    building_id: str
    name: str
    address: str
    valuation: int            # Rent3 property_value (평가액). 취득가액이 아니다
    is_multifamily: bool


class ExpenseRow(TypedDict, total=False):
    """ExpenseSource 가 돌려주는 한 건. Rent3 Outlay."""
    expense_id: str
    building_id: str
    unit_no: str              # Rent3 id_room (공용 지출이면 "")
    date: str
    category: str             # Rent3 13개 코드(account_map.json 에서 계정과목으로 변환)
    title: str
    amount: int               # 부가세 포함 금액
    vendor: str
    vendor_tax_type: str      # GENERAL | SIMPLIFIED | EXEMPT
    evidence_type: str        # TAX_INVOICE | CARD | EXEMPT_RECEIPT | NONE
    usage_scope: str          # COMMON | TAXABLE_ONLY | EXEMPT_ONLY
    vat_deductible: Optional[bool]
    reference_only: bool


class BuildingSource(Protocol):
    def buildings(self, entity_id: str) -> Iterable[BuildingRow]: ...


class ContractSource(Protocol):
    def contracts(self, entity_id: str, as_of: str) -> Iterable[ContractRow]: ...


class PaymentSource(Protocol):
    def payments(self, entity_id: str, start: str, end: str) -> Iterable[PaymentRow]: ...


class ExpenseSource(Protocol):
    def expenses(self, entity_id: str, start: str, end: str) -> Iterable[ExpenseRow]: ...


class AuditSink(Protocol):
    def append(self, entity_id: str, user: str, action: str, target: str,
               before: Optional[dict], after: Optional[dict]) -> None: ...
