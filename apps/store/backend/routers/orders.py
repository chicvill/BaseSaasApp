import uuid
import datetime
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session, joinedload
from apps.store.backend.db.database import get_db, engine
from apps.store.backend.db import models
from apps.store.backend.schemas import OrderCreate, OrderResponse
from apps.store.backend.services.mqtt_handler import mqtt_handler

router = APIRouter(prefix="/api/orders", tags=["POS Orders"])

ALLOWED_ORDER_STATUSES = {"WAITING", "COOKING", "READY", "PICKED_UP"}


# 기존 SQLite DB에도 table_name / payment_status 컬럼이 안전하게 추가되도록 자동 마이그레이션
try:
    with engine.connect() as _conn:
        for _col, _ddl in [
            ("table_name", "VARCHAR(40) DEFAULT '테이블 1'"),
            ("payment_status", "VARCHAR(20) DEFAULT 'UNPAID'"),
        ]:
            try:
                _conn.execute(text(f"ALTER TABLE orders ADD COLUMN {_col} {_ddl}"))
                _conn.commit()
            except Exception:
                pass
except Exception:
    pass


class OrderStatusUpdate(BaseModel):
    status: str


class TablePayRequest(BaseModel):
    payment_method: str = "CARD"
    pg_provider: str = "토스페이먼츠"


@router.post("/", response_model=OrderResponse)
def create_order(payload: OrderCreate, db: Session = Depends(get_db)):
    if not payload.items:
        raise HTTPException(status_code=400, detail="주문 품목이 없습니다.")

    total = sum(item.price * item.quantity for item in payload.items)
    order_num = f"ORD-{datetime.datetime.now().strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
    table_label = (payload.table_name or "테이블 1").strip() or "테이블 1"
    pay_status = "PAID" if (payload.payment_status or "").upper() == "PAID" else "UNPAID"

    order = models.Order(
        order_number=order_num,
        table_name=table_label,
        total_amount=total,
        payment_method=payload.payment_method,
        payment_status=pay_status,
        status="WAITING"
    )
    db.add(order)
    db.commit()
    db.refresh(order)

    for item in payload.items:
        db_item = models.OrderItem(
            order_id=order.id,
            product_name=item.product_name,
            quantity=item.quantity,
            price=item.price
        )
        db.add(db_item)
        # Deduct stock if product exists
        prod = db.query(models.Product).filter(models.Product.name == item.product_name).first()
        if prod:
            prod.stock_quantity = max(0, prod.stock_quantity - item.quantity)

    db.commit()
    order = (
        db.query(models.Order)
        .options(joinedload(models.Order.items))
        .filter(models.Order.id == order.id)
        .first()
    )
    mqtt_handler.trigger_pos_receipt_print(order_num)
    return order


@router.get("/", response_model=list[OrderResponse])
def list_orders(db: Session = Depends(get_db)):
    return (
        db.query(models.Order)
        .options(joinedload(models.Order.items))
        .order_by(models.Order.created_at.desc())
        .limit(80)
        .all()
    )


@router.patch("/{order_id}/status", response_model=OrderResponse)
def update_order_status(order_id: int, payload: OrderStatusUpdate, db: Session = Depends(get_db)):
    new_status = (payload.status or "").strip().upper()
    if new_status not in ALLOWED_ORDER_STATUSES:
        raise HTTPException(status_code=400, detail=f"허용되지 않는 상태입니다: {new_status}")
    order = (
        db.query(models.Order)
        .options(joinedload(models.Order.items))
        .filter(models.Order.id == order_id)
        .first()
    )
    if not order:
        raise HTTPException(status_code=404, detail="주문을 찾을 수 없습니다.")
    order.status = new_status
    db.commit()
    db.refresh(order)
    return order


@router.post("/table/{table_name}/pay")
def pay_table_orders(table_name: str, payload: TablePayRequest, db: Session = Depends(get_db)):
    """특정 테이블의 미결제(UNPAID) 주문을 일괄 정산(PAID) 처리"""
    target_table = (table_name or "").strip()
    unpaid = (
        db.query(models.Order)
        .filter(
            models.Order.table_name == target_table,
            (models.Order.payment_status == "UNPAID") | (models.Order.payment_status == None)
        )
        .all()
    )
    if not unpaid:
        raise HTTPException(status_code=404, detail=f"'{target_table}'에 결제 대기 중인 주문이 없습니다.")

    total_paid = 0.0
    order_numbers = []
    for o in unpaid:
        o.payment_status = "PAID"
        o.payment_method = payload.payment_method or "CARD"
        total_paid += float(o.total_amount or 0)
        order_numbers.append(o.order_number)
    db.commit()

    return {
        "success": True,
        "table_name": target_table,
        "paid_count": len(unpaid),
        "total_amount": total_paid,
        "payment_method": payload.payment_method,
        "pg_provider": payload.pg_provider,
        "order_numbers": order_numbers,
        "message": f"{target_table} 총 {total_paid:,.0f}원 ({payload.pg_provider}) 정산 완료!",
    }
