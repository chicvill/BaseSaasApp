"""
apps/store/backend/db/database.py
Shared database connection with automatic safe SQLite fallback & schema column migration for Store POS.
"""
from sqlalchemy import text
from shared.core.base_database import Base, get_db, init_database, get_database_service

db_service = get_database_service()
engine = db_service.engine
SessionLocal = db_service.SessionLocal


def ensure_store_columns() -> None:
    """기존 운영 SQLite DB에 누락된 Store 컬럼을 무중단 자동 보강합니다."""
    migrations = [
        ("orders", "order_type", "VARCHAR(30) DEFAULT 'QR_TABLE'"),
        ("orders", "kitchen_status", "VARCHAR(20) DEFAULT 'WAITING'"),
        ("orders", "served_by", "VARCHAR(50)"),
        ("store_users", "is_active", "BOOLEAN DEFAULT 1"),
        ("store_menu_items", "description", "TEXT"),
        ("store_menu_items", "image_url", "VARCHAR(300)"),
        ("store_kitchen_tickets", "order_number", "VARCHAR(50)"),
        ("store_kitchen_tickets", "order_type", "VARCHAR(30) DEFAULT 'QR_TABLE'"),
        ("store_kitchen_tickets", "note", "TEXT"),
        ("store_kitchen_tickets", "completed_at", "DATETIME"),
    ]
    try:
        with engine.connect() as conn:
            for tbl, col, col_type in migrations:
                try:
                    conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN {col} {col_type}"))
                    conn.commit()
                except Exception:
                    pass
    except Exception:
        pass
