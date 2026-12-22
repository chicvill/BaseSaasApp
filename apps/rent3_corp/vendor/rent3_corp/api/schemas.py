"""Rent3 Corp API 요청 스키마 (Pydantic v2 / Python 3.11 호환)."""
from typing import Optional
from pydantic import BaseModel


class LoginIn(BaseModel):
    username: str
    password: str


class ApprovalIn(BaseModel):
    kind: str
    title: str
    amount: int
    resolution_id: Optional[int] = None


class PasswordIn(BaseModel):
    current: str
    new: str


class UserCreateIn(BaseModel):
    username: str
    role: str
    temp_password: Optional[str] = None      # 비우면 서버가 임시 비밀번호를 만들어 한 번만 보여준다


class UserUpdateIn(BaseModel):
    role: Optional[str] = None
    active: Optional[bool] = None


class TempPwIn(BaseModel):
    temp_password: Optional[str] = None


class ReasonIn(BaseModel):
    reason: str = ""


class PaymentIn(BaseModel):
    contract_id: str
    billing_month: str
    paid_date: str
    rent: int = 0
    maintenance: int = 0
    vat: int = 0
    allow_duplicate: bool = False


class ExpenseIn(BaseModel):
    expense_date: str
    category: str
    title: str
    amount: int
    vendor: str = ""
    evidence_type: str = "TAX_INVOICE"
    vendor_tax_type: str = "GENERAL"
    usage_scope: str = "COMMON"
    reference_only: bool = False
    approval_id: Optional[int] = None


class AttachIn(BaseModel):
    filename: str
    content_b64: str


class AssetIn(BaseModel):
    name: str
    kind: str
    acquired_on: str
    cost: int
    life_years: Optional[int] = None


class DisposeIn(BaseModel):
    disposed_on: str


class SsoLinkIn(BaseModel):
    rent3_user: str
    username: str


class SsoUnlinkIn(BaseModel):
    rent3_user: str


class IssuedIn(BaseModel):
    contract_id: str
    ym: str
    nts_no: str
    issued_date: str
