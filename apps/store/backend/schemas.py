import datetime
from typing import Optional, List
from pydantic import BaseModel

class ProductBase(BaseModel):
    name: str
    category: str = "BEVERAGE"
    price: float
    stock_quantity: int = 100

class ProductCreate(ProductBase):
    pass

class ProductResponse(ProductBase):
    id: int
    is_active: bool

    class Config:
        from_attributes = True

class OrderItemCreate(BaseModel):
    product_name: str
    quantity: int
    price: float


class OrderItemResponse(BaseModel):
    id: int
    product_name: str
    quantity: int
    price: float

    class Config:
        from_attributes = True


class OrderCreate(BaseModel):
    items: List[OrderItemCreate]
    table_name: str = "테이블 1"
    payment_method: str = "CARD"
    payment_status: str = "UNPAID"


class OrderResponse(BaseModel):
    id: int
    order_number: str
    table_name: Optional[str] = "테이블 1"
    total_amount: float
    payment_method: str
    payment_status: Optional[str] = "UNPAID"
    status: str
    created_at: datetime.datetime
    items: List[OrderItemResponse] = []

    class Config:
        from_attributes = True

class SituationLogResponse(BaseModel):
    id: int
    event_type: str
    severity: str
    message: str
    timestamp: datetime.datetime

    class Config:
        from_attributes = True
