"""
shared/core/sqlite_tuning.py
Ubuntu 네이티브 SSD 및 멀티 요청 환경에 최적화된 SQLite PRAGMA 단일 원천(SSOT).

- WAL 모드 (단, SQLITE_JOURNAL_MODE=DELETE 지정 시 Docker NFS 호환 유지)
- busy_timeout=5000ms (동시 쓰기 시 'database is locked' 방지)
- synchronous=NORMAL + temp_store=MEMORY + 16MB page cache (읽기·쓰기 지연 단축)
"""
from __future__ import annotations

import os
from typing import Any


def apply_sqlite_pragmas(conn: Any, is_memory: bool = False, foreign_keys: bool = True) -> None:
    """sqlite3.Connection 또는 DBAPI connection에 표준 성능/안정성 PRAGMA를 적용합니다."""
    journal = (os.getenv("SQLITE_JOURNAL_MODE") or "WAL").strip().upper()
    if journal not in ("WAL", "DELETE", "TRUNCATE", "MEMORY"):
        journal = "WAL"

    cur = None
    try:
        cur = conn.cursor()
        if not is_memory:
            cur.execute(f"PRAGMA journal_mode={journal}")
        cur.execute("PRAGMA synchronous=NORMAL")
        cur.execute("PRAGMA busy_timeout=5000")
        cur.execute("PRAGMA temp_store=MEMORY")
        cur.execute("PRAGMA cache_size=-16000")
        if foreign_keys:
            cur.execute("PRAGMA foreign_keys=ON")
    except Exception:
        pass
    finally:
        if cur is not None:
            try:
                cur.close()
            except Exception:
                pass
