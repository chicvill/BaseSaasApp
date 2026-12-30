"""
apps/rent3_corp/corp_ext.py — 법인 임대 관리 확장 모듈:
  4) 임대 외 매출(SW·PC·용역) 원장
  5) 임차보증금 수납·반환 원장 & 상가 간주임대료 자동 계산
  6) 법인 4분기 부가세 요약 (임대 + 임대 외 매출 + 간주임대료)
  7) 월/분기 마감 잠금 & 세무사 전달 체크리스트 & 영수증 포함 세무사 패키지 ZIP
  8) 법인 필수 세무·지배구조 일정 D-day 캘린더
"""
from __future__ import annotations

import calendar
import csv
import hashlib
import io
import json
import os
import re
import zipfile
from datetime import date, datetime, timedelta
from fractions import Fraction
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import HTTPException

from apps.rent_dist._rent3_core.domains.models_utils import compute_deemed_rent_for_year
from corp_core import approvals as ap, audit, billing, reports, taxrules, vat
from corp_core.expenses import approval_steps

OTHER_REV_CATEGORIES = {
    "SW_SUBSCRIPTION": "SW·프로그램 이용료",
    "HARDWARE_SALES": "PC·장비 판매",
    "IT_SERVICE": "개발·유지보수 용역",
    "OTHER_REVENUE": "기타 매출",
}

DEPOSIT_EVENTS = {
    "RECEIVE": "보증금 수납(입금)",
    "REFUND": "보증금 반환(출금)",
    "ADJUST": "보증금 조정(증감)",
}


def ensure_ext_tables(store) -> None:
    store.db.executescript(
        """
        CREATE TABLE IF NOT EXISTS other_revenues (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_id TEXT NOT NULL,
            revenue_date TEXT NOT NULL,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            customer TEXT NOT NULL DEFAULT '',
            supply_amount INTEGER NOT NULL,
            vat_amount INTEGER NOT NULL DEFAULT 0,
            total_amount INTEGER NOT NULL,
            tax_type TEXT NOT NULL DEFAULT 'TAXABLE',
            evidence_type TEXT NOT NULL DEFAULT 'TAX_INVOICE',
            memo TEXT NOT NULL DEFAULT '',
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS deposit_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_id TEXT NOT NULL,
            contract_source_id TEXT NOT NULL DEFAULT '',
            unit_no TEXT NOT NULL DEFAULT '',
            tenant_name TEXT NOT NULL DEFAULT '',
            event_type TEXT NOT NULL,
            event_date TEXT NOT NULL,
            amount INTEGER NOT NULL,
            bank_account TEXT NOT NULL DEFAULT '',
            memo TEXT NOT NULL DEFAULT '',
            approval_id INTEGER,
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS period_locks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_id TEXT NOT NULL,
            ym TEXT NOT NULL,
            locked_by TEXT NOT NULL,
            locked_at TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            UNIQUE(entity_id, ym)
        );
        CREATE TABLE IF NOT EXISTS sync_runs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_id TEXT NOT NULL,
            trigger TEXT NOT NULL DEFAULT 'auto-sync',
            started_at TEXT NOT NULL,
            finished_at TEXT NOT NULL,
            status TEXT NOT NULL,
            pool_hash TEXT NOT NULL DEFAULT '',
            payments_total INTEGER NOT NULL DEFAULT 0,
            reconciled INTEGER NOT NULL DEFAULT 1,
            issues_count INTEGER NOT NULL DEFAULT 0,
            error_message TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS ix_sync_runs_entity ON sync_runs(entity_id, id DESC);
        """
    )
    store.db.commit()


def record_sync_run(
    store,
    entity_id: str,
    trigger: str,
    started_at: str,
    status: str,
    pool_hash: str = "",
    summary: Optional[Dict[str, Any]] = None,
    issues_count: int = 0,
    error_message: str = "",
) -> None:
    """Rent3 JSON Pool -> 법인 SQLite 동기화 실행 이력을 기록한다."""
    finished_at = datetime.now().isoformat(timespec="seconds")
    s = summary or {}
    try:
        store.db.execute(
            "INSERT INTO sync_runs (entity_id,trigger,started_at,finished_at,status,pool_hash,payments_total,reconciled,issues_count,error_message) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                entity_id,
                (trigger or "auto-sync")[:30],
                started_at,
                finished_at,
                status[:20],
                (pool_hash or "")[:32],
                int(s.get("payments_total") or 0),
                1 if s.get("reconciled", True) else 0,
                int(issues_count or 0),
                (error_message or "")[:300],
            ),
        )
        # 법인당 최근 100건만 보존해 장기 운영 시 DB 비대화 방지
        store.db.execute(
            "DELETE FROM sync_runs WHERE entity_id=? AND id NOT IN "
            "(SELECT id FROM sync_runs WHERE entity_id=? ORDER BY id DESC LIMIT 100)",
            (entity_id, entity_id),
        )
        store.db.commit()
    except Exception:
        pass


def list_sync_runs(store, entity_id: str, limit: int = 10) -> List[Dict[str, Any]]:
    """해당 법인의 최근 동기화 실행 이력(최신순)을 반환한다."""
    try:
        rows = store.db.execute(
            "SELECT id, trigger, started_at, finished_at, status, pool_hash, payments_total, reconciled, issues_count, error_message "
            "FROM sync_runs WHERE entity_id=? ORDER BY id DESC LIMIT ?",
            (entity_id, max(1, min(int(limit), 50))),
        ).fetchall()
        return [
            {
                "id": r["id"],
                "trigger": r["trigger"],
                "started_at": r["started_at"],
                "finished_at": r["finished_at"],
                "status": r["status"],
                "pool_hash": r["pool_hash"],
                "payments_total": r["payments_total"],
                "reconciled": bool(r["reconciled"]),
                "issues_count": r["issues_count"],
                "error_message": r["error_message"],
            }
            for r in rows
        ]
    except Exception:
        return []


def _valid_date(s: str, label: str = "일자") -> str:
    v = (s or "").strip()[:10]
    try:
        date.fromisoformat(v)
    except ValueError:
        raise HTTPException(400, f"{label} 형식이 올바르지 않습니다 (YYYY-MM-DD).")
    return v


def _valid_ym(s: str) -> str:
    v = (s or "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}", v) or not (1 <= int(v[5:7]) <= 12):
        raise HTTPException(400, f"연월 형식이 올바르지 않습니다: {s} (YYYY-MM)")
    return v


def _iter_yms(start_ym: str, end_ym: str) -> List[str]:
    sy, sm = int(start_ym[:4]), int(start_ym[5:7])
    ey, em = int(end_ym[:4]), int(end_ym[5:7])
    out: List[str] = []
    y, m = sy, sm
    while (y, m) <= (ey, em):
        out.append(f"{y:04d}-{m:02d}")
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


# ---------- 7) 월/분기 마감 잠금 ----------
def check_not_locked(store, entity_id: str, date_or_ym: str) -> None:
    ym = (date_or_ym or "").strip()[:7]
    if len(ym) != 7:
        return
    row = store.db.execute(
        "SELECT locked_by, locked_at, note FROM period_locks WHERE entity_id=? AND ym=?",
        (entity_id, ym),
    ).fetchone()
    if row is not None:
        raise HTTPException(409, f"{ym}월은 세무 마감 잠금 상태입니다. 수정하려면 대표가 마감을 먼저 해제해 주세요.")


def list_period_locks(store, entity_id: str, year: Optional[int] = None) -> List[Dict[str, Any]]:
    if year:
        rows = store.db.execute(
            "SELECT ym, locked_by, locked_at, note FROM period_locks WHERE entity_id=? AND ym LIKE ? ORDER BY ym",
            (entity_id, f"{year:04d}-%"),
        ).fetchall()
    else:
        rows = store.db.execute(
            "SELECT ym, locked_by, locked_at, note FROM period_locks WHERE entity_id=? ORDER BY ym DESC",
            (entity_id,),
        ).fetchall()
    return [dict(r) for r in rows]


def lock_periods(store, entity_id: str, yms: List[str], user: Dict[str, Any], note: str = "") -> Dict[str, Any]:
    if user["role"] not in ("대표", "임원", "경리"):
        raise HTTPException(403, "마감 잠금은 대표·임원·경리만 할 수 있습니다.")
    clean = sorted({_valid_ym(y) for y in (yms or [])})
    if not clean:
        raise HTTPException(400, "마감할 월을 1개 이상 선택해 주세요.")
    now = datetime.now().isoformat(timespec="seconds")
    locked: List[str] = []
    for ym in clean:
        cur = store.db.execute("SELECT 1 FROM period_locks WHERE entity_id=? AND ym=?", (entity_id, ym)).fetchone()
        if cur:
            continue
        store.db.execute(
            "INSERT INTO period_locks (entity_id, ym, locked_by, locked_at, note) VALUES (?,?,?,?,?)",
            (entity_id, ym, user["username"], now, (note or "").strip()[:120]),
        )
        locked.append(ym)
    if locked:
        audit.append(store, entity_id, now, user["username"], "PERIOD_LOCK", f"period_locks:{','.join(locked)}",
                     None, {"yms": locked, "note": (note or "").strip()}, commit=False)
        store.db.commit()
    return {"locked": locked, "already_locked": [y for y in clean if y not in locked]}


def unlock_period(store, entity_id: str, ym: str, user: Dict[str, Any], reason: str) -> Dict[str, Any]:
    if not ap.can(user["role"], "manage_users"):
        raise HTTPException(403, "마감 해제는 대표 계정에서만 할 수 있습니다.")
    ym_c = _valid_ym(ym)
    why = (reason or "").strip()
    if not why:
        raise HTTPException(400, "마감 해제 사유를 입력해 주세요.")
    row = store.db.execute("SELECT * FROM period_locks WHERE entity_id=? AND ym=?", (entity_id, ym_c)).fetchone()
    if row is None:
        raise HTTPException(404, f"{ym_c}월은 마감 잠금 상태가 아닙니다.")
    now = datetime.now().isoformat(timespec="seconds")
    store.db.execute("DELETE FROM period_locks WHERE entity_id=? AND ym=?", (entity_id, ym_c))
    audit.append(store, entity_id, now, user["username"], "PERIOD_UNLOCK", f"period_locks:{ym_c}",
                 dict(row), {"reason": why}, commit=False)
    store.db.commit()
    return {"unlocked": ym_c}


# ---------- 4) 임대 외 매출 (SW · PC 판매 · 용역) ----------
def list_other_revenues(store, entity_id: str, year: Optional[int] = None) -> Dict[str, Any]:
    if year:
        rows = [
            dict(r)
            for r in store.db.execute(
                "SELECT * FROM other_revenues WHERE entity_id=? AND revenue_date LIKE ? ORDER BY revenue_date DESC, id DESC",
                (entity_id, f"{year:04d}-%"),
            )
        ]
    else:
        rows = [
            dict(r)
            for r in store.db.execute(
                "SELECT * FROM other_revenues WHERE entity_id=? ORDER BY revenue_date DESC, id DESC LIMIT 300",
                (entity_id,),
            )
        ]
    for r in rows:
        r["category_label"] = OTHER_REV_CATEGORIES.get(r["category"], r["category"])
    taxable_supply = sum(r["supply_amount"] for r in rows if r["tax_type"] == "TAXABLE")
    taxable_vat = sum(r["vat_amount"] for r in rows if r["tax_type"] == "TAXABLE")
    exempt_supply = sum(r["supply_amount"] for r in rows if r["tax_type"] != "TAXABLE")
    return {
        "categories": OTHER_REV_CATEGORIES,
        "items": rows,
        "summary": {
            "count": len(rows),
            "taxable_supply": taxable_supply,
            "taxable_vat": taxable_vat,
            "exempt_supply": exempt_supply,
            "total_supply": taxable_supply + exempt_supply,
            "total_amount": sum(r["total_amount"] for r in rows),
        },
    }


def add_other_revenue(store, entity_id: str, b: Any, user: Dict[str, Any]) -> Dict[str, Any]:
    if not ap.can(user["role"], "enter"):
        raise HTTPException(403, "권한이 없습니다.")
    dt = _valid_date(b.revenue_date, "매출일")
    check_not_locked(store, entity_id, dt)
    cat = (b.category or "OTHER_REVENUE").strip()
    if cat not in OTHER_REV_CATEGORIES:
        raise HTTPException(400, f"알 수 없는 매출 분류입니다: {cat}")
    title = (b.title or "").strip()
    if not title:
        raise HTTPException(400, "매출 내용을 입력해 주세요.")
    tax_type = (b.tax_type or "TAXABLE").strip().upper()
    if tax_type not in ("TAXABLE", "EXEMPT"):
        raise HTTPException(400, "과세 구분은 TAXABLE(과세) 또는 EXEMPT(면세)여야 합니다.")
    supply = int(b.supply_amount or 0)
    if supply <= 0:
        raise HTTPException(400, "공급가액은 0원보다 커야 합니다.")
    if tax_type == "EXEMPT":
        vat_amt = 0
    else:
        vat_amt = int(b.vat_amount) if b.vat_amount is not None and int(b.vat_amount) >= 0 else round(supply * 0.1)
    total = supply + vat_amt
    now = datetime.now().isoformat(timespec="seconds")
    cur = store.db.execute(
        "INSERT INTO other_revenues (entity_id, revenue_date, category, title, customer, supply_amount, vat_amount, total_amount, tax_type, evidence_type, memo, created_by, created_at) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (entity_id, dt, cat, title[:100], (b.customer or "").strip()[:80], supply, vat_amt, total,
         tax_type, (b.evidence_type or "TAX_INVOICE").strip().upper(), (b.memo or "").strip()[:160], user["username"], now),
    )
    rid = cur.lastrowid
    audit.append(store, entity_id, now, user["username"], "OTHER_REVENUE_ADD", f"other_revenues:{rid}", None,
                 {"revenue_date": dt, "category": cat, "title": title, "supply_amount": supply, "vat_amount": vat_amt, "tax_type": tax_type}, commit=False)
    store.db.commit()
    return {"id": rid, "supply_amount": supply, "vat_amount": vat_amt, "total_amount": total}


def delete_other_revenue(store, entity_id: str, row_id: int, user: Dict[str, Any]) -> Dict[str, Any]:
    if not ap.can(user["role"], "enter"):
        raise HTTPException(403, "권한이 없습니다.")
    row = store.db.execute("SELECT * FROM other_revenues WHERE id=? AND entity_id=?", (row_id, entity_id)).fetchone()
    if row is None:
        raise HTTPException(404, "매출 내역을 찾지 못했습니다.")
    check_not_locked(store, entity_id, row["revenue_date"])
    now = datetime.now().isoformat(timespec="seconds")
    store.db.execute("DELETE FROM other_revenues WHERE id=? AND entity_id=?", (row_id, entity_id))
    audit.append(store, entity_id, now, user["username"], "OTHER_REVENUE_DELETE", f"other_revenues:{row_id}", dict(row), None, commit=False)
    store.db.commit()
    return {"ok": True}


# ---------- 5) 임차보증금 원장 & 간주임대료 ----------
def deposit_summary(store, entity_id: str, year: int) -> Dict[str, Any]:
    contracts = [dict(r) for r in store.rows("contracts", entity_id)]
    events = [
        dict(r)
        for r in store.db.execute(
            "SELECT * FROM deposit_ledger WHERE entity_id=? ORDER BY event_date DESC, id DESC",
            (entity_id,),
        )
    ]
    for ev in events:
        ev["event_label"] = DEPOSIT_EVENTS.get(ev["event_type"], ev["event_type"])

    by_ct: Dict[str, List[Dict[str, Any]]] = {}
    for ev in events:
        key = ev["contract_source_id"] or f"unit:{ev['unit_no']}"
        by_ct.setdefault(key, []).append(ev)

    balances: List[Dict[str, Any]] = []
    seen_keys = set()
    for c in sorted(contracts, key=lambda x: (str(x.get("unit_no") or ""), str(x.get("start_date") or ""))):
        cid = c["source_id"]
        seen_keys.add(cid)
        evs = by_ct.get(cid, [])
        received = sum(e["amount"] for e in evs if e["event_type"] == "RECEIVE")
        refunded = sum(e["amount"] for e in evs if e["event_type"] == "REFUND")
        adjusted = sum(e["amount"] for e in evs if e["event_type"] == "ADJUST")
        bal = received - refunded + adjusted
        c_dep = int(c.get("deposit") or 0)
        if c_dep == 0 and not evs:
            continue
        is_active = str(c.get("status") or "").upper() == "ACTIVE"
        balances.append({
            "contract_id": cid,
            "unit_no": c.get("unit_no") or "",
            "tenant_name": c.get("tenant_name") or "",
            "status": c.get("status") or "",
            "vat_target": bool(c.get("vat_target")),
            "start_date": c.get("start_date") or "",
            "end_date": c.get("moved_out_date") or c.get("end_date") or "",
            "contract_deposit": c_dep,
            "received": received,
            "refunded": refunded,
            "adjusted": adjusted,
            "balance": bal,
            "expected_balance": c_dep if is_active else 0,
            "unrecorded": is_active and c_dep > 0 and received == 0,
        })

    # 계약 미연결(수기) 보증금 이벤트도 누락 없이 집계
    for key, evs in by_ct.items():
        if key in seen_keys:
            continue
        received = sum(e["amount"] for e in evs if e["event_type"] == "RECEIVE")
        refunded = sum(e["amount"] for e in evs if e["event_type"] == "REFUND")
        adjusted = sum(e["amount"] for e in evs if e["event_type"] == "ADJUST")
        bal = received - refunded + adjusted
        sample = evs[0]
        balances.append({
            "contract_id": sample["contract_source_id"],
            "unit_no": sample["unit_no"],
            "tenant_name": sample["tenant_name"],
            "status": "MANUAL",
            "vat_target": False,
            "start_date": "",
            "end_date": "",
            "contract_deposit": 0,
            "received": received,
            "refunded": refunded,
            "adjusted": adjusted,
            "balance": bal,
            "expected_balance": bal,
            "unrecorded": False,
        })

    deemed = compute_deemed_rent_for_year(
        [
            {
                "room_no": c.get("unit_no") or "",
                "tenant_name": c.get("tenant_name") or "",
                "deposit": int(c.get("deposit") or 0),
                "start_date": c.get("start_date") or "",
                "end_date": c.get("end_date") or "",
                "moved_out_date": c.get("moved_out_date") or "",
                "vat_target": bool(c.get("vat_target")),
                "status": c.get("status") or "",
            }
            for c in contracts
        ],
        year,
    )
    return {
        "year": year,
        "event_types": DEPOSIT_EVENTS,
        "balances": balances,
        "events": events,
        "totals": {
            "active_contract_deposit": sum(b["contract_deposit"] for b in balances if b["status"] == "ACTIVE"),
            "ledger_balance": sum(b["balance"] for b in balances),
            "unrecorded_count": sum(1 for b in balances if b["unrecorded"]),
            "total_received": sum(e["amount"] for e in events if e["event_type"] == "RECEIVE"),
            "total_refunded": sum(e["amount"] for e in events if e["event_type"] == "REFUND"),
        },
        "deemed_rent": deemed,
    }


def add_deposit_event(store, entity_id: str, b: Any, user: Dict[str, Any]) -> Dict[str, Any]:
    if not ap.can(user["role"], "enter"):
        raise HTTPException(403, "권한이 없습니다.")
    ev_type = (b.event_type or "RECEIVE").strip().upper()
    if ev_type not in DEPOSIT_EVENTS:
        raise HTTPException(400, f"알 수 없는 보증금 구분입니다: {ev_type}")
    dt = _valid_date(b.event_date, "거래일")
    check_not_locked(store, entity_id, dt)
    amt = int(b.amount or 0)
    if ev_type != "ADJUST" and amt <= 0:
        raise HTTPException(400, "금액은 0원보다 커야 합니다.")
    if ev_type == "ADJUST" and amt == 0:
        raise HTTPException(400, "조정 금액을 입력해 주세요.")
    cid = (b.contract_source_id or "").strip()
    unit_no = (b.unit_no or "").strip()
    tenant_name = (b.tenant_name or "").strip()
    if cid:
        ct = store.db.execute(
            "SELECT unit_no, tenant_name FROM contracts WHERE entity_id=? AND source_id=?",
            (entity_id, cid),
        ).fetchone()
        if ct is not None:
            unit_no = unit_no or ct["unit_no"]
            tenant_name = tenant_name or ct["tenant_name"]
    now = datetime.now().isoformat(timespec="seconds")
    cur = store.db.execute(
        "INSERT INTO deposit_ledger (entity_id, contract_source_id, unit_no, tenant_name, event_type, event_date, amount, bank_account, memo, approval_id, created_by, created_at) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (entity_id, cid, unit_no, tenant_name, ev_type, dt, amt, (b.bank_account or "").strip()[:80],
         (b.memo or "").strip()[:160], b.approval_id, user["username"], now),
    )
    rid = cur.lastrowid
    audit.append(store, entity_id, now, user["username"], "DEPOSIT_EVENT_ADD", f"deposit_ledger:{rid}", None,
                 {"contract_source_id": cid, "unit_no": unit_no, "event_type": ev_type, "event_date": dt, "amount": amt}, commit=False)
    store.db.commit()
    return {"id": rid}


def sync_deposits_from_contracts(store, entity_id: str, user: Dict[str, Any]) -> Dict[str, Any]:
    """현재 활성 계약 중 보증금 수납 기록이 없는 계약의 계약서 보증금을 일괄 초기 기입한다."""
    if not ap.can(user["role"], "enter"):
        raise HTTPException(403, "권한이 없습니다.")
    existing = {
        r["contract_source_id"]
        for r in store.db.execute("SELECT DISTINCT contract_source_id FROM deposit_ledger WHERE entity_id=?", (entity_id,))
        if r["contract_source_id"]
    }
    locked = {r["ym"] for r in store.db.execute("SELECT ym FROM period_locks WHERE entity_id=?", (entity_id,))}
    now = datetime.now().isoformat(timespec="seconds")
    added = 0
    skipped_locked = 0
    for c in store.rows("contracts", entity_id):
        if str(c["status"] or "").upper() != "ACTIVE":
            continue
        dep = int(c["deposit"] or 0)
        cid = c["source_id"]
        if dep <= 0 or cid in existing:
            continue
        ev_date = (c["start_date"] or date.today().isoformat())[:10]
        if ev_date[:7] in locked:
            skipped_locked += 1
            continue
        store.db.execute(
            "INSERT INTO deposit_ledger (entity_id, contract_source_id, unit_no, tenant_name, event_type, event_date, amount, bank_account, memo, approval_id, created_by, created_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (entity_id, cid, c["unit_no"], c["tenant_name"], "RECEIVE", ev_date, dep, "",
             "계약서 기준 초기 보증금 수납 일괄 반영", None, user["username"], now),
        )
        added += 1
    if added:
        audit.append(store, entity_id, now, user["username"], "DEPOSIT_SYNC_FROM_CONTRACTS", "deposit_ledger",
                     None, {"added": added, "skipped_locked": skipped_locked}, commit=False)
        store.db.commit()
    return {"added": added, "skipped_locked": skipped_locked}


def delete_deposit_event(store, entity_id: str, row_id: int, user: Dict[str, Any]) -> Dict[str, Any]:
    if not ap.can(user["role"], "enter"):
        raise HTTPException(403, "권한이 없습니다.")
    row = store.db.execute("SELECT * FROM deposit_ledger WHERE id=? AND entity_id=?", (row_id, entity_id)).fetchone()
    if row is None:
        raise HTTPException(404, "보증금 내역을 찾지 못했습니다.")
    check_not_locked(store, entity_id, row["event_date"])
    now = datetime.now().isoformat(timespec="seconds")
    store.db.execute("DELETE FROM deposit_ledger WHERE id=? AND entity_id=?", (row_id, entity_id))
    audit.append(store, entity_id, now, user["username"], "DEPOSIT_EVENT_DELETE", f"deposit_ledger:{row_id}", dict(row), None, commit=False)
    store.db.commit()
    return {"ok": True}


# ---------- 6) 법인 4분기 부가세 요약 (임대 + 임대 외 매출 + 간주임대료) ----------
def quarterly_vat_report(store, entity_id: str, year: int, rules) -> Dict[str, Any]:
    charges = [dict(c) for c in store.rows("charges", entity_id) if str(c["ym"]).startswith(f"{year:04d}")]
    split_charges = reports._split_included_vat(store, entity_id, charges, rules)
    exps = [dict(x) for x in store.rows("expenses", entity_id) if str(x["expense_date"]).startswith(f"{year:04d}")]
    other_revs = list_other_revenues(store, entity_id, year)["items"]
    deemed = deposit_summary(store, entity_id, year)["deemed_rent"]

    q_defs = [
        ("1기 예정 (1~3월)", f"{year:04d}-01", f"{year:04d}-03", f"{year:04d}-04-25"),
        ("1기 확정 (4~6월)", f"{year:04d}-04", f"{year:04d}-06", f"{year:04d}-07-25"),
        ("2기 예정 (7~9월)", f"{year:04d}-07", f"{year:04d}-09", f"{year:04d}-10-25"),
        ("2기 확정 (10~12월)", f"{year:04d}-10", f"{year:04d}-12", f"{year + 1:04d}-01-25"),
    ]
    quarters: List[Dict[str, Any]] = []
    for idx, (label, s_ym, e_ym, due) in enumerate(q_defs):
        q_charges = [c for c in split_charges if s_ym <= c["ym"] <= e_ym]
        q_exps = [
            {**x, "date": x["expense_date"], "vat_deductible": None if x["vat_deductible"] is None else bool(x["vat_deductible"]),
             "reference_only": bool(x["reference_only"])}
            for x in exps if s_ym <= x["expense_date"][:7] <= e_ym
        ]
        q_other = [r for r in other_revs if s_ym <= r["revenue_date"][:7] <= e_ym]
        other_tax_sup = sum(r["supply_amount"] for r in q_other if r["tax_type"] == "TAXABLE")
        other_tax_vat = sum(r["vat_amount"] for r in q_other if r["tax_type"] == "TAXABLE")
        other_ex_sup = sum(r["supply_amount"] for r in q_other if r["tax_type"] != "TAXABLE")

        # 과세공급비율에 임대 외 매출도 함께 반영
        rent_tax = sum(c["rent"] + c["maintenance"] for c in q_charges if c["rule_state"] == "BILLABLE" and c["vat"] > 0)
        rent_ex = sum(c["rent"] + c["maintenance"] for c in q_charges if c["rule_state"] == "BILLABLE" and c["vat"] == 0)
        tot_sup = rent_tax + rent_ex + other_tax_sup + other_ex_sup
        ratio = Fraction(rent_tax + other_tax_sup, tot_sup) if tot_sup > 0 else Fraction(0)

        vs = vat.period_summary(q_charges, q_exps, s_ym, e_ym, rules, taxable_ratio=ratio)
        dq = deemed["quarters"][idx] if idx < len(deemed["quarters"]) else {"supply": 0, "vat": 0}
        out_vat_rent = int(vs["sales_vat"])
        out_vat = out_vat_rent + other_tax_vat + int(dq["vat"])
        in_vat = int(vs["purchase_vat_deductible"])
        quarters.append({
            "label": label,
            "start_ym": s_ym,
            "end_ym": e_ym,
            "due_date": due,
            "rent_taxable_supply": rent_tax,
            "other_taxable_supply": other_tax_sup,
            "deemed_rent_supply": int(dq["supply"]),
            "output_vat_rent": out_vat_rent,
            "output_vat_other": other_tax_vat,
            "output_vat_deemed": int(dq["vat"]),
            "output_vat_total": out_vat,
            "input_vat_deductible": in_vat,
            "taxable_ratio_pct": round(float(ratio) * 100, 1),
            "net_vat_payable": out_vat - in_vat,
        })
    return {"year": year, "quarters": quarters, "deemed_rent": deemed}


# ---------- Rent3 영수증 첨부 연동 조회 ----------
def rent3_receipt_map(store, entity_id: str, pool_dir: str) -> Dict[str, List[Dict[str, Any]]]:
    """법인에 연결된 Rent3 지점 outlays.json의 receipt_files와 corp.db attachments를 지출 source_id별로 묶는다."""
    out: Dict[str, List[Dict[str, Any]]] = {}
    for r in store.db.execute(
        "SELECT id, ref_source_id, filename, path FROM attachments WHERE entity_id=? AND ref_table='expenses' ORDER BY id",
        (entity_id,),
    ):
        out.setdefault(r["ref_source_id"], []).append({
            "source": "corp",
            "id": str(r["id"]),
            "filename": r["filename"],
            "path": r["path"],
        })
    ent = store.get_entity(entity_id)
    branch = (ent["source_ref"] or "").strip() if ent else ""
    if not branch or not pool_dir:
        return out
    outlays_path = Path(pool_dir) / "outlays.json"
    if not outlays_path.is_file():
        return out
    try:
        raw = json.loads(outlays_path.read_text(encoding="utf-8"))
        rows = raw.get("items", []) if isinstance(raw, dict) and "items" in raw else (list(raw.values()) if isinstance(raw, dict) else raw)
    except Exception:
        return out
    for o in rows:
        if not isinstance(o, dict) or (o.get("branch") or "") != branch:
            continue
        oid = str(o.get("id") or "")
        for f in (o.get("receipt_files") or []):
            stored = os.path.basename(str(f.get("stored_name") or ""))
            fpath = Path(pool_dir) / "uploads" / "outlays" / branch / stored
            if stored and fpath.is_file():
                out.setdefault(oid, []).append({
                    "source": "rent3",
                    "id": str(f.get("id") or ""),
                    "outlay_id": oid,
                    "filename": str(f.get("filename") or stored),
                    "path": str(fpath),
                })
    return out


# ---------- 7) 세무사 전달 체크리스트 ----------
def closing_checklist(store, entity_id: str, start_ym: str, end_ym: str, pool_dir: str = "") -> Dict[str, Any]:
    s_ym, e_ym = _valid_ym(start_ym), _valid_ym(end_ym)
    if s_ym > e_ym:
        raise HTTPException(400, "시작월이 종료월보다 뒤일 수 없습니다.")
    exps = [dict(x) for x in store.rows("expenses", entity_id) if not x["reference_only"] and s_ym <= x["expense_date"][:7] <= e_ym]
    rmap = rent3_receipt_map(store, entity_id, pool_dir)

    no_evid = [x for x in exps if (x.get("evidence_type") or "NONE").upper() == "NONE"]
    no_file = [x for x in exps if not rmap.get(x["source_id"])]

    links = {
        r["ref_source_id"]: r["approval_id"]
        for r in store.db.execute("SELECT ref_source_id, approval_id FROM manual_links WHERE entity_id=? AND ref_table='expenses'", (entity_id,))
    }
    unapproved_high = []
    for x in exps:
        if approval_steps(x["amount"])["steps"] > 0:
            aid = links.get(x["source_id"])
            a = store.db.execute("SELECT status, amount FROM approvals WHERE id=?", (aid,)).fetchone() if aid else None
            if a is None or a["status"] not in ("APPROVED", "CONFIRMED") or a["amount"] != x["amount"]:
                unapproved_high.append(x["source_id"])

    pending_aps = store.db.execute(
        "SELECT COUNT(*) c FROM approvals WHERE entity_id=? AND status IN ('DRAFT','REQUESTED')",
        (entity_id,),
    ).fetchone()["c"]
    unissued_invs = store.db.execute(
        "SELECT COUNT(*) c FROM invoices WHERE entity_id=? AND ym>=? AND ym<=? AND status!='ISSUED'",
        (entity_id, s_ym, e_ym),
    ).fetchone()["c"]
    audit_res = audit.verify(store, entity_id)

    locks_by_ym = {
        r["ym"]: dict(r)
        for r in store.db.execute("SELECT ym, locked_by, locked_at, note FROM period_locks WHERE entity_id=?", (entity_id,))
    }
    months = [
        {"ym": ym, "locked": ym in locks_by_ym, **(locks_by_ym.get(ym) or {"locked_by": "", "locked_at": "", "note": ""})}
        for ym in _iter_yms(s_ym, e_ym)
    ]

    checks = [
        {"key": "evidence", "label": "증빙유형 '없음' 지출", "count": len(no_evid), "ok": len(no_evid) == 0,
         "hint": "적격증빙 없는 지출은 세무사 확인 필요"},
        {"key": "receipt_files", "label": "영수증 파일 미첨부 지출", "count": len(no_file), "ok": len(no_file) == 0,
         "hint": "지출 내역에서 사진/PDF 첨부 시 세무사 ZIP에 자동 포함"},
        {"key": "high_approval", "label": "결재 미완료 고액 지출", "count": len(unapproved_high), "ok": len(unapproved_high) == 0,
         "hint": "100만 원 이상 지출은 결재 승인 필요"},
        {"key": "pending_approvals", "label": "진행 중 결재 건", "count": int(pending_aps), "ok": int(pending_aps) == 0,
         "hint": "작성·요청 중인 결재 건 처리 확인"},
        {"key": "unissued_invoices", "label": "미발행 세금계산서", "count": int(unissued_invs), "ok": int(unissued_invs) == 0,
         "hint": "홈택스 발행 완료 후 발행 표시 기록"},
        {"key": "audit_chain", "label": "감사 로그 해시 체인", "count": 0 if audit_res["ok"] else 1, "ok": bool(audit_res["ok"]),
         "hint": "정상" if audit_res["ok"] else "변조 의심 구간 점검 필요"},
    ]
    return {
        "period": [s_ym, e_ym],
        "expenses_count": len(exps),
        "ready": all(c["ok"] for c in checks if c["key"] in ("high_approval", "audit_chain")),
        "all_clear": all(c["ok"] for c in checks),
        "checks": checks,
        "months": months,
    }


# ---------- 7) 영수증·임대외매출·보증금·체크리스트 포함 세무사 패키지 ZIP ----------
def build_enhanced_package(
    store,
    entity_id: str,
    start_ym: str,
    end_ym: str,
    as_of: date,
    rules,
    path: str,
    actor: str,
    at: str,
    pool_dir: str = "",
) -> Dict[str, Any]:
    base = reports.accountant_package(store, entity_id, start_ym, end_ym, as_of, rules, path, actor, at)
    extra: Dict[str, bytes] = {}

    def put_csv(name: str, rows: List[Dict[str, Any]], cols: List[str]) -> None:
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(cols)
        for r in rows:
            w.writerow([r.get(c, "") for c in cols])
        extra[name] = ("\ufeff" + buf.getvalue()).encode("utf-8")

    # 임대 외 매출 CSV
    other_rows = [
        dict(r)
        for r in store.db.execute(
            "SELECT revenue_date, category, title, customer, supply_amount, vat_amount, total_amount, tax_type, evidence_type, memo "
            "FROM other_revenues WHERE entity_id=? AND substr(revenue_date,1,7)>=? AND substr(revenue_date,1,7)<=? ORDER BY revenue_date",
            (entity_id, start_ym, end_ym),
        )
    ]
    put_csv(
        "02b_임대외매출.csv",
        other_rows,
        ["revenue_date", "category", "title", "customer", "supply_amount", "vat_amount", "total_amount", "tax_type", "evidence_type", "memo"],
    )

    # 보증금 원장(계약별 잔액표 + 건별 거래이력) CSV & 간주임대료 추정 JSON
    yr = int(start_ym[:4])
    dep_data = deposit_summary(store, entity_id, yr)
    put_csv(
        "04b_보증금원장.csv",
        dep_data["balances"],
        ["unit_no", "tenant_name", "status", "vat_target", "start_date", "end_date", "contract_deposit", "received", "refunded", "adjusted", "balance", "unrecorded"],
    )
    put_csv(
        "04c_보증금_거래이력.csv",
        dep_data["events"],
        ["event_date", "unit_no", "tenant_name", "event_type", "amount", "bank_account", "memo"],
    )
    extra["05b_간주임대료_추정.json"] = json.dumps(dep_data["deemed_rent"], ensure_ascii=False, indent=2).encode("utf-8")
    extra["05c_분기부가세_요약.json"] = json.dumps(
        quarterly_vat_report(store, entity_id, yr, rules),
        ensure_ascii=False,
        indent=2,
    ).encode("utf-8")
    extra["08_마감체크리스트.json"] = json.dumps(
        closing_checklist(store, entity_id, start_ym, end_ym, pool_dir=pool_dir),
        ensure_ascii=False,
        indent=2,
    ).encode("utf-8")

    # 해당 기간 지출의 첨부 영수증 파일 묶기 (corp.db attachments + Rent3 outlays.receipt_files)
    exps = [dict(x) for x in store.rows("expenses", entity_id) if start_ym <= x["expense_date"][:7] <= end_ym]
    rmap = rent3_receipt_map(store, entity_id, pool_dir)
    used_names: set = set()
    for x in exps:
        sid = x["source_id"]
        for idx, rf in enumerate(rmap.get(sid, []), start=1):
            p = Path(rf["path"])
            if not p.is_file():
                continue
            safe_fn = re.sub(r'[\\/:*?"<>|]', "_", rf["filename"])
            zname = f"receipts/{x['expense_date']}_{sid}_{idx}_{safe_fn}"
            while zname in used_names:
                zname = f"receipts/{x['expense_date']}_{sid}_{idx}_{len(used_names)}_{safe_fn}"
            used_names.add(zname)
            extra[zname] = p.read_bytes()

    # 기존 ZIP의 파일 + 추가 파일로 새 ZIP 및 갱신된 MANIFEST_sha256.json 작성
    existing_files: Dict[str, bytes] = {}
    with zipfile.ZipFile(path, "r") as zin:
        for n in zin.namelist():
            if n != "MANIFEST_sha256.json":
                existing_files[n] = zin.read(n)
    all_files = {**existing_files, **extra}
    manifest = {n: hashlib.sha256(b).hexdigest() for n, b in sorted(all_files.items())}
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zout:
        for n, b in sorted(all_files.items()):
            zout.writestr(n, b)
        zout.writestr("MANIFEST_sha256.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    return {**base, "files": sorted(all_files), "manifest": manifest, "receipt_count": len(used_names)}


# ---------- 8) 법인 필수 세무·지배구조 일정 D-day 캘린더 ----------
def tax_calendar(store, entity_id: str, today: date) -> Dict[str, Any]:
    items: List[Dict[str, Any]] = []

    def add_item(due: date, category: str, title: str, detail: str) -> None:
        dday = (due - today).days
        if dday < -14 or dday > 120:
            return
        urgency = "OVERDUE" if dday < 0 else "URGENT" if dday <= 7 else "SOON" if dday <= 30 else "UPCOMING"
        items.append({
            "due_date": due.isoformat(),
            "dday": dday,
            "dday_label": f"D+{abs(dday)} 경과" if dday < 0 else ("D-DAY" if dday == 0 else f"D-{dday}"),
            "urgency": urgency,
            "category": category,
            "title": title,
            "detail": detail,
        })

    # 1) 매월 10일 원천세 신고·납부 (현재달 ~ +3개월)
    for m_off in range(-1, 4):
        y = today.year + (today.month - 1 + m_off) // 12
        m = (today.month - 1 + m_off) % 12 + 1
        prev_m = 12 if m == 1 else m - 1
        add_item(date(y, m, 10), "원천세", f"{prev_m}월분 원천세 신고·납부", "임직원 급여·상여 지급 시 매월 10일까지 신고·납부")

    # 2) 연간 법인 고정 세무·지배구조 일정 (올해·내년)
    for yr in (today.year, today.year + 1):
        add_item(date(yr, 1, 25), "부가세", f"{yr - 1}년 2기 확정 부가세 신고·납부", "10~12월분 법인 부가세 확정신고 및 납부")
        add_item(date(yr, 2, 10), "면세신고", f"{yr - 1}년 면세 사업장현황신고 (참고)", "주거용 주택임대 호실 보유 시 수입금액 검토표 확인")
        add_item(date(yr, 3, 31), "지배구조", f"{yr - 1}기 정기주주총회 개최 기한", "12월 결산법인 결산 승인·임원 보수 한도 의결(의사록 보관)")
        add_item(date(yr, 3, 31), "법인세", f"{yr - 1}사업연도 법인세 신고·납부", "세무조정계산서 제출 및 법인세 납부")
        add_item(date(yr, 4, 25), "부가세", f"{yr}년 1기 예정 부가세 신고·납부", "1~3월분 예정신고 (소규모 법인은 예정고지 납부)")
        add_item(date(yr, 4, 30), "지방세", f"{yr - 1}년 귀속 법인지방소득세 신고·납부", "위택스(지자체) 법인지방소득세 신고·납부")
        add_item(date(yr, 7, 25), "부가세", f"{yr}년 1기 확정 부가세 신고·납부", "4~6월분(1~6월 정산) 부가세 확정신고")
        add_item(date(yr, 8, 31), "법인세", f"{yr}년 법인세 중간예납", "직전 사업연도 법인세의 50% 또는 가결산 납부")
        add_item(date(yr, 10, 25), "부가세", f"{yr}년 2기 예정 부가세 신고·납부", "7~9월분 예정신고 (소규모 법인은 예정고지 납부)")

    # 3) 임원 임기 만료 (D-90 이내 또는 만료)
    dir_role_ko = {"REP": "대표이사", "DIRECTOR": "이사", "AUDITOR": "감사"}
    for d in store.rows("directors", entity_id):
        end_s = str(d["term_end"] or "").strip()[:10]
        if not end_s:
            continue
        try:
            end_dt = date.fromisoformat(end_s)
        except ValueError:
            continue
        dday = (end_dt - today).days
        if dday <= 90:
            role_ko = dir_role_ko.get(d["role"], d["role"])
            urgency = "OVERDUE" if dday < 0 else "URGENT" if dday <= 14 else "SOON"
            items.append({
                "due_date": end_dt.isoformat(),
                "dday": dday,
                "dday_label": f"만료 {abs(dday)}일 경과" if dday < 0 else ("오늘 만료" if dday == 0 else f"D-{dday}"),
                "urgency": urgency,
                "category": "임원임기",
                "title": f"{d['name']} ({role_ko}) 임기 만료",
                "detail": "만료 후 2주 이내 중임·퇴임 등기 필수 (지연 시 과태료 발생)",
            })

    items.sort(key=lambda x: (x["dday"], x["category"]))
    return {"today": today.isoformat(), "items": items}


# ---------- 9) 이사회 · 주주총회 회의록(의사록) 직접 작성 → A4 PDF 자동 생성 ----------
MEETING_TYPES = {
    "WRITTEN": "주주 전원 서면결의서",
    "AGM": "정기주주총회 의사록",
    "EGM": "임시주주총회 의사록",
    "BOARD": "이사회 의사록",
}


def generate_minutes_pdf(entity: Dict[str, Any], payload: Dict[str, Any]) -> bytes:
    """입력한 회의록(의사록) 양식으로 정식 한국어 A4 PDF 바이트를 생성한다."""
    from xml.sax.saxutils import escape as xml_escape
    from reportlab.lib import colors  # type: ignore[import-untyped]
    from reportlab.lib.pagesizes import A4  # type: ignore[import-untyped]
    from reportlab.lib.styles import ParagraphStyle  # type: ignore[import-untyped]
    from reportlab.lib.units import mm  # type: ignore[import-untyped]
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # type: ignore[import-untyped]
    from apps.rent_dist._rent3_core.listing_pdf import _ensure_korean_fonts

    reg_font, bold_font = _ensure_korean_fonts()
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=20 * mm,
        bottomMargin=18 * mm,
        title=str(payload.get("title") or "의사록"),
    )

    st_title = ParagraphStyle("mTitle", fontName=bold_font, fontSize=18, leading=24, alignment=1, spaceAfter=4)
    st_sub = ParagraphStyle("mSub", fontName=reg_font, fontSize=10, leading=14, alignment=1, textColor=colors.HexColor("#475569"), spaceAfter=12)
    st_h = ParagraphStyle("mHead", fontName=bold_font, fontSize=11, leading=16, spaceBefore=10, spaceAfter=4, textColor=colors.HexColor("#1f3a5f"))
    st_body = ParagraphStyle("mBody", fontName=reg_font, fontSize=10, leading=16, spaceAfter=6)
    st_cell_k = ParagraphStyle("mCk", fontName=bold_font, fontSize=9.5, leading=13, textColor=colors.HexColor("#1e293b"))
    st_cell_v = ParagraphStyle("mCv", fontName=reg_font, fontSize=9.5, leading=14, textColor=colors.HexColor("#0f172a"))
    st_foot = ParagraphStyle("mFoot", fontName=reg_font, fontSize=8.5, leading=12, textColor=colors.HexColor("#64748b"))

    meeting_type = str(payload.get("meeting_type") or "BOARD").upper()
    is_written = meeting_type == "WRITTEN"
    doc_heading = MEETING_TYPES.get(meeting_type, "이사회 의사록")
    doc_no = str(payload.get("doc_no") or "").strip()
    ent_name = str(entity.get("name") or "법인")
    resolved_on = str(payload.get("resolved_on") or "")
    meeting_time = str(payload.get("meeting_time") or "").strip()
    location = str(payload.get("location") or entity.get("hq_address") or "본점 회의실").strip()
    attendance = str(payload.get("attendance") or "").strip()
    agenda_title = str(payload.get("title") or "").strip()
    body_text = str(payload.get("body") or "").strip()
    amount = int(payload.get("amount") or 0)
    signers_raw = str(payload.get("signers") or "").strip()
    signers = [s.strip() for s in re.split(r"[\n,;]+", signers_raw) if s.strip()]
    if not signers:
        rep = str(entity.get("rep_name") or "대표이사").strip()
        signers = [f"주주(대표이사) {rep}" if is_written else f"의장 대표이사 {rep}"]

    dt_display = resolved_on
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", resolved_on):
        y, m, d = resolved_on.split("-")
        dt_display = f"{int(y)}년 {int(m)}월 {int(d)}일"
    if meeting_time and not is_written:
        dt_display = f"{dt_display} {meeting_time}"

    sub_parts = [ent_name]
    if doc_no:
        sub_parts.append(f"문서번호 {doc_no}")
    if is_written:
        sub_parts.append("상법 제363조 제4항 · 자본금 10억 원 미만 소규모 법인 특례")
    story: List[Any] = [
        Paragraph(xml_escape(doc_heading), st_title),
        Paragraph(xml_escape(" · ".join(sub_parts)), st_sub),
    ]

    info_rows = [
        [Paragraph("법인명", st_cell_k), Paragraph(xml_escape(ent_name), st_cell_v)],
        [Paragraph("결의일" if is_written else "일 시", st_cell_k), Paragraph(xml_escape(dt_display), st_cell_v)],
    ]
    if not is_written:
        info_rows.append([Paragraph("장 소", st_cell_k), Paragraph(xml_escape(location), st_cell_v)])
    if attendance:
        info_rows.append([Paragraph("동의 주주" if is_written else "출석 현황", st_cell_k), Paragraph(xml_escape(attendance).replace("\n", "<br/>"), st_cell_v)])
    if amount > 0:
        info_rows.append([Paragraph("결의 금액", st_cell_k), Paragraph(f"{amount:,}원", st_cell_v)])

    t_info = Table(info_rows, colWidths=[30 * mm, 140 * mm])
    t_info.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(t_info)
    story.append(Spacer(1, 8 * mm))

    story.append(Paragraph("1. 결의 안건" if is_written else "1. 부의 안건", st_h))
    story.append(Paragraph(xml_escape(agenda_title), st_body))

    story.append(Paragraph("2. 서면 결의 내용" if is_written else "2. 의안 심의 경과 및 결의 내용", st_h))
    default_body = "상법 제363조 제4항에 따라 주주 전원 서면 동의로 원안대로 가결하다." if is_written else "출석자 전원 찬성으로 원안대로 가결하다."
    for para in (body_text or default_body).split("\n"):
        line = para.strip()
        if line:
            story.append(Paragraph(xml_escape(line), st_body))
        else:
            story.append(Spacer(1, 3 * mm))

    story.append(Spacer(1, 8 * mm))
    if is_written:
        closing_line = "위 안건에 대하여 상법 제363조 제4항에 따라 주주 전원이 서면으로 동의하였음을 증명하기 위하여 이 서면결의서를 작성하고 아래에 기명날인한다."
    else:
        closing_who = "의장과 출석한 이사" if meeting_type != "BOARD" else "출석한 이사와 감사"
        closing_line = f"위 결의를 명확히 하기 위하여 이 의사록을 작성하고 {closing_who}가 아래에 기명날인한다."
    story.append(Paragraph(closing_line, st_body))
    story.append(Spacer(1, 4 * mm))

    date_only = dt_display.split(" ")[0] if "년" not in dt_display else re.sub(r"\s+\d.*$", "", dt_display)
    story.append(Paragraph(xml_escape(date_only), ParagraphStyle("mDt", fontName=bold_font, fontSize=10.5, alignment=1, spaceAfter=4)))
    story.append(Paragraph(xml_escape(ent_name), ParagraphStyle("mCo", fontName=bold_font, fontSize=11, alignment=1, spaceAfter=8)))

    sig_rows = [
        [Paragraph(xml_escape(s), st_cell_v), Paragraph("(인)", ParagraphStyle("mSeal", fontName=reg_font, fontSize=10, alignment=2))]
        for s in signers
    ]
    t_sig = Table(sig_rows, colWidths=[125 * mm, 45 * mm])
    t_sig.setStyle(TableStyle([
        ("LINEBELOW", (0, 0), (-1, -1), 0.4, colors.HexColor("#cbd5e1")),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(t_sig)
    story.append(Spacer(1, 10 * mm))
    story.append(Paragraph("※ 본 문서는 법인 임대 관리 앱에서 작성된 의사록입니다. 등기·세무 제출 시 출력 후 인감 날인(필요 시 공증)하여 보관하세요.", st_foot))

    doc.build(story)
    return buf.getvalue()

