"""SQLite 저장소(단독 예제용). 표준 라이브러리만 쓴다.

- 금액은 원 단위 정수, 날짜는 'YYYY-MM-DD' 문자열(Rent3와 같은 규칙).
- 가져온 행은 (entity_id, source_id) 로 유일하다. 다시 가져오면 갱신된다(중복 생성 없음).
- 외래키는 켠다. 수납은 계약 레코드가 없어도 저장된다(전임차인 계약이 정리된 실제 사례) — contract_source_id 는 문자열로만 둔다.
"""
import hashlib
import json
import sqlite3
from typing import Any, Dict, Iterable, List, Optional, Tuple

SCHEMA = """
CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, corporate_no TEXT, business_no TEXT, rep_name TEXT,
  hq_address TEXT, biz_type TEXT NOT NULL DEFAULT '', biz_item TEXT NOT NULL DEFAULT '', contact_email TEXT NOT NULL DEFAULT '',
  fiscal_year_end_month INTEGER NOT NULL DEFAULT 12,
  authorized_shares INTEGER NOT NULL, par_value INTEGER NOT NULL, initial_shares INTEGER NOT NULL,
  capital INTEGER NOT NULL, purposes_json TEXT NOT NULL DEFAULT '[]',
  shareholder_approval_threshold INTEGER NOT NULL DEFAULT 100000000,
  source_ref TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS shareholders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  name TEXT NOT NULL, shares INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS directors (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('REP','DIRECTOR','AUDITOR')),
  term_start TEXT, term_end TEXT);
CREATE TABLE IF NOT EXISTS resolutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, resolved_on TEXT NOT NULL, title TEXT NOT NULL, amount INTEGER NOT NULL DEFAULT 0,
  evidence_ref TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS properties (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL,
  name TEXT, address TEXT, valuation INTEGER, is_multifamily INTEGER NOT NULL DEFAULT 0, source_hash TEXT,
  PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS contracts (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL,
  building_source_id TEXT, unit_no TEXT, tenant_name TEXT, tenant_biz_no TEXT, tenant_company TEXT, tenant_ceo TEXT, tenant_email TEXT, lease_type TEXT, pay_timing TEXT,
  start_date TEXT, end_date TEXT, moved_out_date TEXT, deposit INTEGER, monthly_rent INTEGER, maintenance_fee INTEGER,
  vat_target INTEGER, vat_separate INTEGER, status TEXT, source_hash TEXT,
  PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS payments (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL,
  contract_source_id TEXT, building_source_id TEXT, unit_no TEXT, billing_month TEXT, paid_date TEXT,
  rent_amount INTEGER, maintenance_amount INTEGER, vat_amount INTEGER, total_amount INTEGER,
  kind TEXT, is_carryover INTEGER, source_hash TEXT, PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS expenses (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL,
  building_source_id TEXT, unit_no TEXT, expense_date TEXT, category TEXT, title TEXT, amount INTEGER, vendor TEXT,
  vendor_tax_type TEXT, evidence_type TEXT, usage_scope TEXT, vat_deductible INTEGER, reference_only INTEGER,
  source_hash TEXT, PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS charges (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL,
  contract_source_id TEXT NOT NULL, ym TEXT NOT NULL, rent INTEGER, maintenance INTEGER, vat INTEGER, due INTEGER,
  rule_state TEXT, due_date TEXT, source_hash TEXT, PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  contract_source_id TEXT NOT NULL, ym TEXT NOT NULL, write_date TEXT NOT NULL, issue_deadline TEXT NOT NULL,
  rent_supply INTEGER NOT NULL, maint_supply INTEGER NOT NULL, rent_tax INTEGER NOT NULL DEFAULT 0, maint_tax INTEGER NOT NULL DEFAULT 0, supply_amount INTEGER NOT NULL, tax_amount INTEGER NOT NULL,
  total_amount INTEGER NOT NULL, buyer_biz_no TEXT, buyer_name TEXT, buyer_ceo TEXT, buyer_email TEXT,
  status TEXT NOT NULL CHECK (status IN ('BLOCKED','READY','ISSUED','CANCELLED')),
  reasons_json TEXT NOT NULL DEFAULT '[]', nts_confirm_no TEXT NOT NULL DEFAULT '', issued_at TEXT NOT NULL DEFAULT '',
  changed_after_issue INTEGER NOT NULL DEFAULT 0, UNIQUE (entity_id, contract_source_id, ym));
CREATE TABLE IF NOT EXISTS assets (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL, property_source_id TEXT, name TEXT,
  kind TEXT NOT NULL, acquired_on TEXT NOT NULL, cost INTEGER NOT NULL, life_years INTEGER, method TEXT, salvage_value INTEGER NOT NULL DEFAULT 0,
  first_month_included INTEGER NOT NULL DEFAULT 1, disposed_on TEXT, rules_snapshot TEXT, source_hash TEXT, PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS depreciation (
  entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, source_id TEXT NOT NULL, asset_source_id TEXT NOT NULL,
  fy_end TEXT NOT NULL, months INTEGER, amount INTEGER, accumulated INTEGER, book_value INTEGER, source_hash TEXT, PRIMARY KEY (entity_id, source_id));
CREATE TABLE IF NOT EXISTS attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  ref_table TEXT NOT NULL, ref_source_id TEXT NOT NULL, filename TEXT NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL,
  size INTEGER NOT NULL, added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (entity_id, ref_table, ref_source_id, sha256));
CREATE TABLE IF NOT EXISTS approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, ref_table TEXT NOT NULL DEFAULT '', ref_source_id TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL DEFAULT 0, requester TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('DRAFT','REQUESTED','APPROVED','REJECTED','CONFIRMED','CANCELLED')),
  steps INTEGER NOT NULL DEFAULT 0, current_step INTEGER NOT NULL DEFAULT 0, approvers_json TEXT NOT NULL DEFAULT '[]',
  resolution_id INTEGER, supersedes_id INTEGER, reject_reason TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS approval_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, approval_id INTEGER NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  step INTEGER NOT NULL, actor TEXT NOT NULL, role TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '', before_json TEXT NOT NULL DEFAULT 'null', after_json TEXT NOT NULL DEFAULT 'null',
  prev_hash TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE, role TEXT NOT NULL,
  pw_salt TEXT NOT NULL, pw_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS external_links (
  provider TEXT NOT NULL, external_user TEXT NOT NULL, username TEXT NOT NULL REFERENCES users(username) ON DELETE CASCADE,
  linked_by TEXT NOT NULL, linked_at TEXT NOT NULL, PRIMARY KEY (provider, external_user));
CREATE TABLE IF NOT EXISTS login_failures (username TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS manual_links (
  approval_id INTEGER PRIMARY KEY REFERENCES approvals(id), entity_id TEXT NOT NULL, ref_table TEXT NOT NULL, ref_source_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS manual_seq (entity_id TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS import_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, as_of TEXT, range_start TEXT, range_end TEXT, summary_json TEXT);
CREATE TABLE IF NOT EXISTS import_issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL REFERENCES import_runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, detail_json TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_payments_entity_contract ON payments(entity_id, contract_source_id);
CREATE INDEX IF NOT EXISTS idx_payments_entity_paid ON payments(entity_id, paid_date);
CREATE INDEX IF NOT EXISTS idx_charges_entity_ym ON charges(entity_id, ym);
CREATE INDEX IF NOT EXISTS idx_expenses_entity_date ON expenses(entity_id, expense_date);
CREATE INDEX IF NOT EXISTS idx_invoices_entity_status ON invoices(entity_id, status, issue_deadline);
CREATE INDEX IF NOT EXISTS idx_audit_entity_seq ON audit_log(entity_id, seq);
CREATE INDEX IF NOT EXISTS idx_sessions_username ON sessions(username);
"""

# 가져오기 대상 테이블: (이름, ports 필드 → 컬럼 순서)
IMPORT_TABLES = {
    "properties": ["name", "address", "valuation", "is_multifamily"],
    "contracts": ["building_source_id", "unit_no", "tenant_name", "tenant_biz_no", "tenant_company", "tenant_ceo", "tenant_email", "lease_type", "pay_timing", "start_date",
                  "end_date", "moved_out_date", "deposit", "monthly_rent", "maintenance_fee", "vat_target", "vat_separate", "status"],
    "payments": ["contract_source_id", "building_source_id", "unit_no", "billing_month", "paid_date", "rent_amount",
                 "maintenance_amount", "vat_amount", "total_amount", "kind", "is_carryover"],
    "charges": ["contract_source_id", "ym", "rent", "maintenance", "vat", "due", "rule_state", "due_date"],
    "assets": ["property_source_id", "name", "kind", "acquired_on", "cost", "life_years", "method", "salvage_value",
               "first_month_included", "disposed_on", "rules_snapshot"],
    "depreciation": ["asset_source_id", "fy_end", "months", "amount", "accumulated", "book_value"],
    "expenses": ["building_source_id", "unit_no", "expense_date", "category", "title", "amount", "vendor", "vendor_tax_type",
                 "evidence_type", "usage_scope", "vat_deductible", "reference_only"],
}


def _hash(values: Iterable[Any]) -> str:
    return hashlib.sha256(json.dumps(list(values), ensure_ascii=False, default=str).encode()).hexdigest()[:16]


class SqliteStore:
    def __init__(self, path: str = ":memory:"):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.execute("PRAGMA busy_timeout = 5000")
        if path != ":memory:":
            self.db.execute("PRAGMA journal_mode = WAL")
        self.db.executescript(SCHEMA)
        # 이전 버전 DB 호환: 세션이 어떤 외부 로그인(SSO)에서 왔는지 기록하는 열
        if "via" not in {r["name"] for r in self.db.execute("PRAGMA table_info(sessions)")}:
            self.db.execute("ALTER TABLE sessions ADD COLUMN via TEXT")
            self.db.commit()

    def close(self) -> None:
        self.db.close()

    # ---- 법인 ----
    def add_entity(self, e: Dict[str, Any]) -> str:
        self.db.execute(
            "INSERT INTO entities (id,name,corporate_no,business_no,rep_name,hq_address,biz_type,biz_item,contact_email,fiscal_year_end_month,authorized_shares,"
            "par_value,initial_shares,capital,purposes_json,shareholder_approval_threshold,source_ref) "
            "VALUES (:id,:name,:corporate_no,:business_no,:rep_name,:hq_address,:biz_type,:biz_item,:contact_email,:fiscal_year_end_month,:authorized_shares,"
            ":par_value,:initial_shares,:capital,:purposes_json,:shareholder_approval_threshold,:source_ref)",
            {"corporate_no": "", "business_no": "", "rep_name": "", "hq_address": "", "biz_type": "", "biz_item": "", "contact_email": "", "fiscal_year_end_month": 12,
             "purposes_json": "[]", "shareholder_approval_threshold": 100_000_000, "source_ref": "", **e})
        self.db.commit()
        return e["id"]

    def get_entity(self, entity_id: str) -> Optional[sqlite3.Row]:
        return self.db.execute("SELECT * FROM entities WHERE id=?", (entity_id,)).fetchone()

    def add_shareholder(self, entity_id: str, name: str, shares: int) -> None:
        self.db.execute("INSERT INTO shareholders (entity_id,name,shares) VALUES (?,?,?)", (entity_id, name, shares))
        self.db.commit()

    def add_director(self, entity_id: str, name: str, role: str, term_start: str = "", term_end: str = "") -> None:
        self.db.execute("INSERT INTO directors (entity_id,name,role,term_start,term_end) VALUES (?,?,?,?,?)",
                        (entity_id, name, role, term_start, term_end))
        self.db.commit()

    def add_resolution(self, entity_id: str, kind: str, resolved_on: str, title: str, amount: int = 0, evidence_ref: str = "") -> None:
        self.db.execute("INSERT INTO resolutions (entity_id,kind,resolved_on,title,amount,evidence_ref) VALUES (?,?,?,?,?,?)",
                        (entity_id, kind, resolved_on, title, amount, evidence_ref))
        self.db.commit()

    def rows(self, table: str, entity_id: str) -> List[sqlite3.Row]:
        assert table in ("shareholders", "directors", "resolutions", "attachments", *IMPORT_TABLES), table
        return self.db.execute(f"SELECT * FROM {table} WHERE entity_id=?", (entity_id,)).fetchall()

    # ---- 가져오기(멱등) ----
    def upsert(self, table: str, entity_id: str, source_id: str, values: Dict[str, Any]) -> str:
        """'inserted' | 'updated' | 'unchanged' 를 돌려준다."""
        cols = IMPORT_TABLES[table]
        vals = [int(v) if isinstance(v, bool) else v for v in (values.get(c) for c in cols)]
        h = _hash(vals)
        cur = self.db.execute(f"SELECT source_hash FROM {table} WHERE entity_id=? AND source_id=?", (entity_id, source_id)).fetchone()
        if cur is None:
            self.db.execute(f"INSERT INTO {table} (entity_id,source_id,{','.join(cols)},source_hash) VALUES (?,?,{','.join('?' * len(cols))},?)",
                            (entity_id, source_id, *vals, h))
            return "inserted"
        if cur["source_hash"] == h:
            return "unchanged"
        sets = ",".join(f"{c}=?" for c in cols)
        self.db.execute(f"UPDATE {table} SET {sets}, source_hash=? WHERE entity_id=? AND source_id=?", (*vals, h, entity_id, source_id))
        return "updated"

    def start_run(self, entity_id: str, as_of: str, start: str, end: str) -> int:
        cur = self.db.execute("INSERT INTO import_runs (entity_id,as_of,range_start,range_end) VALUES (?,?,?,?)",
                              (entity_id, as_of, start, end))
        return int(cur.lastrowid)

    def finish_run(self, run_id: int, summary: Dict[str, Any], issues: Iterable[Dict[str, Any]]) -> None:
        self.db.execute("UPDATE import_runs SET summary_json=? WHERE id=?", (json.dumps(summary, ensure_ascii=False), run_id))
        for i in issues:
            kind = i.get("kind", "unknown")
            self.db.execute("INSERT INTO import_issues (run_id,kind,detail_json) VALUES (?,?,?)",
                            (run_id, kind, json.dumps(i, ensure_ascii=False)))
        self.db.commit()

    def issues(self, run_id: int) -> List[sqlite3.Row]:
        return self.db.execute("SELECT * FROM import_issues WHERE run_id=? ORDER BY id", (run_id,)).fetchall()

    def sums(self, entity_id: str) -> Tuple[int, int, int]:
        """(수납 건수, 수납 합계, 지출 합계) — 원본 대조용. 화면에서 직접 입력한 건(manual:)은 제외."""
        p = self.db.execute("SELECT COUNT(*) n, COALESCE(SUM(total_amount),0) s FROM payments WHERE entity_id=? AND source_id NOT LIKE 'manual:%'", (entity_id,)).fetchone()
        e = self.db.execute("SELECT COALESCE(SUM(amount),0) s FROM expenses WHERE entity_id=? AND source_id NOT LIKE 'manual:%'", (entity_id,)).fetchone()
        return p["n"], p["s"], e["s"]
