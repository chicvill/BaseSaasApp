"""
apps/rent3_corp/app.py — 법인 임대 관리 (Rent3 Corp) 결합 어댑터 (`BaseSaaSApp`).

법인 앱 코드는 별도 저장소(rent3_corp)에 있고, 이미지에는 빌드 시 복사본(vendor/rent3_corp)을 넣는다.
  복사: rent3_corp 저장소에서 `python tools/pack_for_gateway.py` (Dockerfile 의 `COPY . .` 가 vendor 를 함께 가져간다)
  RENT3_CORP_HOME  법인 앱 코드 경로. 없으면 apps/rent3_corp/vendor/rent3_corp, 그것도 없으면 이 저장소 옆의 ../rent3_corp (개발용)
  RENT3_CORP_DATA  법인 DB·첨부 저장 폴더. 기본은 기존 data/rent3_corp, 없으면 Rent3 풀 안 `_corp`. Rent3 백업에 함께 담긴다
- 법인 DB 는 Rent3 JSON 풀과 분리된 자체 SQLite(corp.db). Rent3 에 쓰는 것은 승인된 지출 요청의 '지급 완료' 때 지출경비 한 건뿐이다.
- Rent3 데이터가 바뀌면 법인 화면을 열 때 자동으로 가져온다. 지점이 연결된 법인은 수납·지출을 Rent3 에서만 입력한다
  (법인에서 직접 넣었던 수납의 취소만 법인 화면에서 한다).
- 결재 기준 금액 이상은 '지출 요청' → 승인 → '지급 완료' 순서이고, 지급 완료 때 지출경비에 등록한다(반려하면 등록하지 않는다).
  이미 돈이 나간 건은 먼저 저장하고 사후 결재를 올린다. 승인 차례인 사람에게 알림(임대인 알림함·웹 푸시)을 보낸다. 승인·반려는 비밀번호를 다시 확인한다.
- 요청자 말고 승인할 사람이 없는 단계는 뺀다. 남는 단계가 없고 요청자가 대표면 '대표 직접 지출'로 완료한다.
  건물 설정에서 구성원 역할을 체크했으면 그 체크가 기준이다(체크한 사람이 아직 가입 전이면 결재 대기로 남는다).
  체크하지 않은 역할의 계정은 만들 수 없다.
- 로그인: Rent3 토큰을 `core.auth.verify_token` 으로 검증하고, 대표가 연결해 둔 법인 사용자로만 들어온다(권한은 법인 역할).
- 법인 앱 코드를 찾지 못하거나 import 에 실패하면 이 앱만 격리(503)되고 나머지 앱은 정상이다.
"""
import base64
import hashlib
import hmac
import json
import logging
import os
import re
import shutil
import sys
import tempfile
import threading
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from core import BaseSaaSApp
from core.auth import verify_token

HERE = Path(__file__).resolve().parent
def _find_corp_home() -> Path:
    if os.getenv("RENT3_CORP_HOME"):
        return Path(os.environ["RENT3_CORP_HOME"]).resolve()
    vendored = HERE / "vendor" / "rent3_corp"
    return (vendored if (vendored / "corp_core").is_dir() else HERE.parents[1].parent / "rent3_corp").resolve()


CORP_HOME = _find_corp_home()
if not (CORP_HOME / "corp_core").is_dir():
    raise ImportError(f"법인 앱 저장소를 찾을 수 없습니다: {CORP_HOME} (환경변수 RENT3_CORP_HOME 으로 지정)")
if str(CORP_HOME) not in sys.path:
    sys.path.append(str(CORP_HOME))          # 뒤에 붙여 BaseSasApp 쪽 모듈명을 가리지 않는다

from adapters.sqlite_store import SqliteStore      # noqa: E402
from api.app import create_router                  # noqa: E402
from apps.rent_dist._rent3_core.backup import corp_dir   # noqa: E402
from corp_core import approvals as ap, audit, auth, billing, entry, governance, rent3_sync, taxrules  # noqa: E402
from corp_core import expenses as corp_expenses    # noqa: E402
from corp_core.expenses import approval_steps       # noqa: E402
from . import corp_ext                              # noqa: E402

API_BASE = "/api/rent3_corp"
# 가져오기에 쓰는 Rent3 파일. 하나라도 바뀌면 다시 가져온다.
POOL_FILES = ("buildings.json", "rooms.json", "tenants.json", "contracts.json", "payments.json", "outlays.json")
ENTER_IN_RENT3 = "수납·지출은 임대인 화면에서 입력해 주세요. 법인 장부에는 자동으로 들어옵니다."
# 사용자는 'Rent3' 라는 이름을 모른다. 법인 화면의 문구를 바꾼다(순서대로 적용).
SCREEN_WORDS = (("Rent3 Corp", "법인 임대 관리"), ("Rent3 가져오기", "자료 가져오기"), ("Rent3 에", "임대 관리에"), ("Rent3", "임대 관리"))
log = logging.getLogger("rent3_corp")


class ExpenseApprovalIn(BaseModel):
    expense_id: str
    approval_id: int | None = None             # 미리 받은 결재 건을 연결할 때. 없으면 새로 만들어 요청한다
    auto: bool = False                         # 저장 직후 자동 요청. 같은 금액의 미연결 결재가 있으면 사람이 고르게 둔다


class ExpenseRequestIn(BaseModel):
    category: str
    title: str
    amount: int
    expense_date: str = ""                     # 지급 예정일
    vendor: str = ""
    vendor_business_number: str = ""
    vendor_tax_type: str = "GENERAL"
    evidence_type: str = "TAX_INVOICE"
    usage_scope: str = "COMMON"
    memo: str = ""


class PaidIn(BaseModel):
    paid_date: str
    evidence_type: str = ""


class FileIn(BaseModel):
    filename: str
    content_b64: str


class DecideIn(BaseModel):
    password: str
    approve: bool
    reason: str = ""


class GovernanceEntityIn(BaseModel):
    capital: int
    shareholder_approval_threshold: int


class ShareholderIn(BaseModel):
    name: str
    shares: int


class DirectorIn(BaseModel):
    name: str
    role: str
    term_start: str = ""
    term_end: str = ""


class ResolutionIn(BaseModel):
    kind: str
    resolved_on: str
    title: str
    amount: int = 0
    evidence_ref: str = ""


class MinutesComposeIn(BaseModel):
    meeting_type: str = "BOARD"   # AGM(정기주총) | EGM(임시주총) | BOARD(이사회)
    kind: str = "OTHER"
    resolved_on: str
    meeting_time: str = ""
    location: str = ""
    doc_no: str = ""
    title: str
    amount: int = 0
    attendance: str = ""
    body: str
    signers: str = ""


class OtherRevenueIn(BaseModel):
    revenue_date: str
    category: str = "OTHER_REVENUE"
    title: str
    customer: str = ""
    supply_amount: int
    vat_amount: int | None = None
    tax_type: str = "TAXABLE"
    evidence_type: str = "TAX_INVOICE"
    memo: str = ""


class DepositEventIn(BaseModel):
    contract_source_id: str = ""
    unit_no: str = ""
    tenant_name: str = ""
    event_type: str = "RECEIVE"
    event_date: str
    amount: int
    bank_account: str = ""
    memo: str = ""
    approval_id: int | None = None


class PeriodLockIn(BaseModel):
    yms: list[str]
    note: str = ""


class PeriodUnlockIn(BaseModel):
    ym: str
    reason: str


class Rent3CorpApp(BaseSaaSApp):
    app_id = "rent3_corp"
    app_name = "법인 임대 관리"
    icon = "🏛️"
    category = "business"
    description = "법인 임대업자용 결재·감사로그·정관 반영·자산/감가상각·부가세 초안·홈택스 일괄발급 엑셀·세무사 패키지."
    version = "0.1.0"
    features = ["역할별 결재", "해시 연결 감사 로그", "자산·감가상각", "홈택스 일괄발급 엑셀", "세무사 패키지"]
    order = 17

    def __init__(self, base_dir=None):
        super().__init__(base_dir)
        self.data_dir = corp_dir()
        self.web_dir = os.path.join(self.data_dir, "frontend")
        self.store: Any = None
        self._synced = {}                       # 법인ID → 마지막으로 가져온 Rent3 파일 상태
        self._pay_lock = threading.Lock()       # '지급 완료'를 두 번 눌러도 지출은 한 건
        self._tiers_cache: list | None = None   # approval_rules.json 메모리 캐시

    def on_startup(self) -> None:
        if self.store is not None:             # get_router 가 먼저 불렀으면 다시 하지 않는다
            return
        os.makedirs(os.path.join(self.data_dir, "attachments"), exist_ok=True)
        os.makedirs(self.web_dir, exist_ok=True)
        self.store = SqliteStore(os.path.join(self.data_dir, "corp.db"))
        self.store.db.execute(
            "CREATE TABLE IF NOT EXISTS expense_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL, "
            "approval_id INTEGER NOT NULL, requester TEXT NOT NULL, payload_json TEXT NOT NULL, created_at TEXT NOT NULL, "
            "outlay_id TEXT NOT NULL DEFAULT '')")
        self.store.db.commit()
        corp_ext.ensure_ext_tables(self.store)
        # 법인 화면에 Rent3 연동 설정 + 공통 디자인 토큰·현대화 CSS·동기화 UI 모듈을 주입해 내보낸다.
        fe_dir = HERE / "frontend"
        theme_src = fe_dir / "corp_theme.css"
        if not theme_src.is_file():
            theme_src = HERE / "corp_theme.css"
        if theme_src.is_file():
            shutil.copyfile(theme_src, Path(self.web_dir) / "corp_theme.css")
        sync_ui_src = fe_dir / "corp_sync_ui.js"
        if sync_ui_src.is_file():
            shutil.copyfile(sync_ui_src, Path(self.web_dir) / "corp_sync_ui.js")
        html = (CORP_HOME / "web" / "index.html").read_text(encoding="utf-8")
        for old, new in SCREEN_WORDS:
            html = html.replace(old, new)
        flags = (
            '<link rel="stylesheet" href="/shared/ui/r3_tokens.css">'
            '<link rel="stylesheet" href="/rent3_corp/corp_theme.css">'
            f"<script>window.RENT3_CORP_API='{API_BASE}';window.RENT3_CORP_SSO=true;</script>"
        )
        sync_ui_tag = '<script src="/rent3_corp/corp_sync_ui.js"></script>' if sync_ui_src.is_file() else ""
        handoff = sync_ui_tag + "<script>" + (HERE / "handoff.js").read_text(encoding="utf-8") + "</script>"
        html = html.replace("<head>", "<head>" + flags, 1).replace("</body>", handoff + "</body>", 1)
        (Path(self.web_dir) / "index.html").write_text(html, encoding="utf-8")

    def on_shutdown(self) -> None:
        if self.store is not None:
            self.store.close()

    def _rent3_pool_dir(self) -> str:
        return (os.getenv("RENT3_CORP_POOL") or os.getenv("RENT3_POOL_DIR") or "").strip()

    def _linked_entities(self):
        return self.store.db.execute("SELECT id, source_ref FROM entities").fetchall()

    def _pool_stamp_and_hash(self, pool_dir: str) -> tuple[tuple, str]:
        stamp = tuple((p.stat().st_mtime_ns, p.stat().st_size) if p.is_file() else None
                      for p in (Path(pool_dir) / n for n in POOL_FILES))
        pool_hash = hashlib.sha256(repr(stamp).encode("utf-8")).hexdigest()[:12]
        return stamp, pool_hash

    def _run_sync_one(self, eid: str, source_ref: str, pool_dir: str, trigger: str = "auto-sync") -> dict:
        stamp, pool_hash = self._pool_stamp_and_hash(pool_dir)
        started_at = datetime.now().isoformat(timespec="seconds")
        try:
            res = rent3_sync.sync(self.store, eid, pool_dir, trigger, started_at)
            self._synced[eid] = stamp
            summary = res.get("summary") if isinstance(res, dict) else {}
            issues = res.get("issues") if isinstance(res, dict) else []
            corp_ext.record_sync_run(
                self.store, eid, trigger, started_at, "OK",
                pool_hash=pool_hash, summary=summary, issues_count=len(issues or []),
            )
            return {"status": "OK", "pool_hash": pool_hash, "summary": summary, "issues_count": len(issues or [])}
        except ValueError as exc:
            if "계약이 없습니다" in str(exc):
                self._synced[eid] = stamp
                log.info("Rent3 자동 가져오기 대기(계약 없음): %s (%s)", eid, source_ref)
                corp_ext.record_sync_run(
                    self.store, eid, trigger, started_at, "WAITING",
                    pool_hash=pool_hash, error_message=str(exc),
                )
                return {"status": "WAITING", "pool_hash": pool_hash, "error_message": str(exc)}
            log.exception("Rent3 자동 가져오기 실패: %s", eid)
            corp_ext.record_sync_run(
                self.store, eid, trigger, started_at, "ERROR",
                pool_hash=pool_hash, error_message=str(exc),
            )
            return {"status": "ERROR", "pool_hash": pool_hash, "error_message": str(exc)}
        except Exception as exc:
            log.exception("Rent3 자동 가져오기 실패: %s", eid)
            corp_ext.record_sync_run(
                self.store, eid, trigger, started_at, "ERROR",
                pool_hash=pool_hash, error_message=f"{type(exc).__name__}: {exc}",
            )
            return {"status": "ERROR", "pool_hash": pool_hash, "error_message": str(exc)}

    def auto_sync(self) -> None:
        pool_dir = self._rent3_pool_dir()
        if not pool_dir:
            return
        stamp, _ = self._pool_stamp_and_hash(pool_dir)
        for e in self._linked_entities():
            if not (e["source_ref"] or "").strip() or self._synced.get(e["id"]) == stamp:
                continue
            self._run_sync_one(e["id"], e["source_ref"], pool_dir, trigger="auto-sync")

    def sync_status_for(self, eid: str) -> dict:
        pool_dir = self._rent3_pool_dir()
        ent = self.store.db.execute("SELECT source_ref FROM entities WHERE id=?", (eid,)).fetchone()
        branch = str((ent["source_ref"] if ent else "") or "").strip()
        runs = corp_ext.list_sync_runs(self.store, eid, limit=10)
        cur_hash = self._pool_stamp_and_hash(pool_dir)[1] if pool_dir else ""
        last_run = runs[0] if runs else None
        return {
            "enabled": bool(pool_dir),
            "branch": branch,
            "current_pool_hash": cur_hash,
            "up_to_date": bool(last_run and cur_hash and last_run.get("pool_hash") == cur_hash and last_run.get("status") == "OK"),
            "last_run": last_run,
            "history": runs,
        }

    async def _rent3_gate(self, request: Request) -> None:
        auth_hdr = request.headers.get("authorization", "")
        if not auth_hdr.startswith("Bearer "):
            return                             # 로그인 확인은 법인 앱이 한다
        if request.method == "POST" and re.search(r"/users(/[^/]+/update)?$", request.url.path):
            await self._check_member_role(request)
        if request.method == "POST" and re.search(r"/approvals/\d+/(approve|reject)$", request.url.path) and "/expense-approvals" not in request.url.path:
            raise HTTPException(409, "승인·반려는 결재 확인 화면에서 비밀번호를 확인한 뒤 해 주세요.")
        if request.method == "GET":
            self.auto_sync()
            return
        if request.method != "POST" or not self._rent3_pool_dir():
            return
        # 전체 법인 중 미연동 샘플이 섞여 있어도, 요청 사용자의 법인이 지점에 연결돼 있으면 단일 입력을 강제한다
        u = auth.whoami(self.store, auth_hdr[7:], datetime.now().isoformat(timespec="seconds"))
        if u is None:
            return                             # 유효하지 않은 토큰은 법인 앱이 401 처리한다
        ent = self.store.db.execute("SELECT source_ref FROM entities WHERE id=?", (u["entity_id"],)).fetchone()
        if not ent or not (ent["source_ref"] or "").strip():
            return
        path = request.url.path[len(API_BASE):] if request.url.path.startswith(API_BASE) else request.url.path
        blocked = path in ("/payments", "/expenses")
        if path == "/payments/void":
            blocked = not request.query_params.get("sid", "").startswith("manual:")
        if blocked:
            raise HTTPException(409, ENTER_IN_RENT3)

    def expense_approvals(self, user) -> dict:
        """결재 기준 금액 이상인 지출과 연결된 결재의 상태."""
        eid = user["entity_id"]
        links = {r["ref_source_id"]: r["approval_id"] for r in self.store.db.execute(
            "SELECT ref_source_id, approval_id FROM manual_links WHERE entity_id=? AND ref_table='expenses' ORDER BY approval_id", (eid,))}
        see = ap.can(user["role"], "view_amount")
        items = []
        for x in self.store.rows("expenses", eid):
            steps = 0 if x["reference_only"] else approval_steps(x["amount"])["steps"]
            if not steps:
                continue
            aid = links.get(x["source_id"])
            a = self.store.db.execute("SELECT status, amount, steps FROM approvals WHERE id=?", (aid,)).fetchone() if aid else None
            status = "NONE" if a is None else "AMOUNT_CHANGED" if a["amount"] != x["amount"] else a["status"]
            if status in ("APPROVED", "CONFIRMED") and a is not None and a["steps"] == 0:
                status = "SELF"
            items.append({"expense_id": x["source_id"], "expense_date": x["expense_date"], "title": x["title"],
                          "amount": x["amount"] if see else None, "steps": steps, "approval_id": aid, "status": status})
        items.sort(key=lambda i: str(i["expense_date"] or ""), reverse=True)
        threshold = next((t["min"] for t in self._tiers() if t["steps"]), None)
        return {"threshold": threshold, "items": items}

    def _tiers(self):
        if self._tiers_cache is None:
            self._tiers_cache = json.loads((CORP_HOME / "config" / "approval_rules.json").read_text(encoding="utf-8"))["expense_tiers"]
        return self._tiers_cache

    def link_expense_approval(self, user, expense_id: str, approval_id=None, auto: bool = False) -> dict:
        eid, name, role = user["entity_id"], user["username"], user["role"]
        now = datetime.now().isoformat(timespec="seconds")
        item = next((i for i in self.expense_approvals(user)["items"] if i["expense_id"] == expense_id), None)
        if item is None:
            raise HTTPException(404, "결재가 필요한 지출을 찾지 못했습니다.")
        if item["status"] not in ("NONE", "REJECTED", "CANCELLED", "AMOUNT_CHANGED"):
            raise HTTPException(409, "이미 결재가 연결된 지출입니다.")
        if not ap.can(role, "draft"):
            raise HTTPException(403, f"{role} 은(는) 결재를 올릴 수 없습니다.")
        amount = next(x["amount"] for x in self.store.rows("expenses", eid) if x["source_id"] == expense_id)
        if approval_id is None and auto and self.store.db.execute(
                "SELECT 1 FROM approvals WHERE entity_id=? AND kind='EXPENSE' AND amount=? AND status NOT IN ('REJECTED','CANCELLED') "
                "AND ref_table<>'expense_requests' AND id NOT IN (SELECT approval_id FROM manual_links)", (eid, amount)).fetchone():
            raise HTTPException(409, "같은 금액으로 미리 올린 결재가 있습니다. 법인 화면에서 그 번호를 연결하거나 새로 요청하세요.")
        new_request = approval_id is None
        try:
            if approval_id is None:
                approval_id = ap.create(self.store, eid, "EXPENSE", item["title"], amount, name, role, now,
                                        ref_table="expenses", ref_source_id=expense_id)
                self.fit_steps(eid, approval_id, name, role, now)
                ap.request(self.store, approval_id, name, role, now)
            else:
                a = self.store.db.execute("SELECT * FROM approvals WHERE id=? AND entity_id=?", (approval_id, eid)).fetchone()
                if a is None or a["kind"] != "EXPENSE" or a["ref_table"] == "expense_requests" or a["status"] in ("REJECTED", "CANCELLED") or a["amount"] != amount:
                    raise HTTPException(400, "같은 금액의 지출 결재 건 번호를 입력하세요.")
                if self.store.db.execute("SELECT 1 FROM manual_links WHERE approval_id=?", (approval_id,)).fetchone():
                    raise HTTPException(409, "이미 다른 지출에 사용된 결재 건입니다.")
        except ap.ApprovalError as e:
            raise HTTPException(400, str(e))
        self.store.db.execute("INSERT INTO manual_links (approval_id,entity_id,ref_table,ref_source_id) VALUES (?,?,?,?)",
                              (approval_id, eid, "expenses", expense_id))
        audit.append(self.store, eid, now, name, "EXPENSE_APPROVAL_LINK", f"expenses:{expense_id}", None, {"approval_id": approval_id})
        done = self.store.db.execute("SELECT steps FROM approvals WHERE id=?", (approval_id,)).fetchone()["steps"] == 0
        return {"approval_id": approval_id, "self_approved": new_request and done,
                "approvers": self.notify_approvers(eid, approval_id) if new_request else []}

    def corp_roles(self, eid: str) -> list:
        """건물 설정에서 체크한 구성원 역할. 설정하지 않았으면 빈 목록(기존처럼 모든 역할)."""
        row = self.store.db.execute("SELECT source_ref FROM entities WHERE id=?", (eid,)).fetchone()
        if not row or not (row["source_ref"] or "").strip():
            return []
        try:
            from apps.rent_dist._rent3_core import Building
            b = Building.first(branch=row["source_ref"])
        except Exception:
            log.exception("건물 설정 읽기 실패: %s", eid)
            return []
        return list(getattr(b, "corp_roles", None) or [])

    def member_roles(self, user) -> dict:
        eid = user["entity_id"]
        checked = self.corp_roles(eid)
        joined = {r["role"] for r in self.store.db.execute("SELECT role FROM users WHERE entity_id=? AND active=1", (eid,))}
        return {"checked": checked, "missing": [r for r in checked if r not in joined]}

    def fit_steps(self, eid: str, approval_id: int, requester: str, role: str, now: str) -> None:
        """요청자 말고 승인할 사람이 없는 단계를 뺀다(임원이 없는 법인, 대표가 올린 지출 등).
        모두 빠지는데 요청자가 대표가 아니면 그대로 둔다(대표 계정을 만들어 승인해야 한다)."""
        a = self.store.db.execute("SELECT approvers_json FROM approvals WHERE id=?", (approval_id,)).fetchone()
        planned = json.loads(a["approvers_json"])
        roles = {u["role"] for u in self.store.db.execute(
            "SELECT role FROM users WHERE entity_id=? AND active=1 AND username<>?", (eid, requester))}
        checked = self.corp_roles(eid)
        if checked:                             # 설정이 기준: 체크한 역할은 미가입이어도 단계를 유지한다(계정을 꺼서 건너뛸 수 없게)
            roles = {r for r in checked if r != role or r in roles}
        kept = [step for step in planned if roles.intersection(step)]
        if kept == planned or (not kept and role != "대표"):
            return
        self.store.db.execute("UPDATE approvals SET steps=?, approvers_json=? WHERE id=?",
                              (len(kept), json.dumps(kept, ensure_ascii=False), approval_id))
        audit.append(self.store, eid, now, requester, "APPROVAL_STEPS_FIT", f"approval:{approval_id}",
                     {"approvers": planned}, {"approvers": kept, "reason": "승인할 사람 없음" if kept else "대표 직접 지출", "corp_roles": checked})

    # ---- 지출 요청(선결재) ----
    def policy(self, authorization: str, branch: str = "") -> dict:
        """임대인 화면용: 이 지점이 법인으로 등록됐는지, 결재 기준 금액, 내 계정이 연결됐는지."""
        claims = self._verify(authorization[7:]) if authorization.startswith("Bearer ") else None
        role = str((claims or {}).get("r") or "").lower()
        if not claims or role not in ("lessor", "branch_admin", "admin", "superadmin"):
            raise HTTPException(403, "임대인 로그인이 필요합니다.")      # 401 은 임대인 화면을 로그아웃시킨다
        req_branch = (branch or "").strip()
        if role in ("admin", "superadmin"):
            target_branch = req_branch or str(claims.get("b") or "").strip()
        else:
            target_branch = str(claims.get("b") or req_branch).strip()
        ent = self.store.db.execute("SELECT id FROM entities WHERE source_ref=?", (target_branch,)).fetchone() if target_branch else None
        linked = self.store.db.execute("SELECT 1 FROM external_links l JOIN users u ON u.username=l.username WHERE l.provider='rent3' "
                                       "AND l.external_user=? AND u.entity_id=? AND u.active=1",
                                       (claims.get("u"), ent["id"] if ent else "")).fetchone()
        threshold = next((t["min"] for t in self._tiers() if t["steps"]), None)
        sync_summary = None
        if ent:
            runs = corp_ext.list_sync_runs(self.store, ent["id"], limit=1)
            if runs:
                r0 = runs[0]
                sync_summary = {
                    "last_sync_at": r0["finished_at"],
                    "status": r0["status"],
                    "reconciled": r0["reconciled"],
                    "issues_count": r0["issues_count"],
                }
        return {"registered": bool(ent), "linked": bool(linked), "threshold": threshold, "sync_summary": sync_summary}

    def _request_row(self, user, request_id: int):
        r = self.store.db.execute("SELECT q.*, a.status, a.reject_reason FROM expense_requests q JOIN approvals a ON a.id=q.approval_id "
                                  "WHERE q.id=? AND q.entity_id=?", (request_id, user["entity_id"])).fetchone()
        if r is None:
            raise HTTPException(404, "지출 요청이 없습니다.")
        return r

    def _own_request(self, user, request_id: int):
        r = self._request_row(user, request_id)
        if user["username"] != r["requester"] and user["role"] not in ("대표", "경리"):
            raise HTTPException(403, "요청한 사람이나 대표·경리만 처리할 수 있습니다.")
        if r["outlay_id"]:
            raise HTTPException(409, "이미 지급 완료한 요청입니다.")
        return r

    @staticmethod
    def _request_status(row) -> str:
        if row["outlay_id"]:
            return "PAID"
        return "TO_PAY" if row["status"] in ("APPROVED", "CONFIRMED") else row["status"]

    def create_request(self, user, b: ExpenseRequestIn) -> dict:
        eid, name, role = user["entity_id"], user["username"], user["role"]
        if not ap.can(role, "draft"):
            raise HTTPException(403, f"{role} 은(는) 지출을 요청할 수 없습니다.")
        if b.amount <= 0 or not b.title.strip():
            raise HTTPException(400, "내용과 금액을 입력해 주세요.")
        if not approval_steps(b.amount)["steps"]:
            raise HTTPException(400, "결재가 필요 없는 금액입니다. 지출경비에 바로 저장해 주세요.")
        now = datetime.now().isoformat(timespec="seconds")
        try:
            aid = ap.create(self.store, eid, "EXPENSE", b.title.strip(), b.amount, name, role, now, ref_table="expense_requests")
            self.fit_steps(eid, aid, name, role, now)
            ap.request(self.store, aid, name, role, now)
        except ap.ApprovalError as e:
            raise HTTPException(400, str(e))
        rid = self.store.db.execute("INSERT INTO expense_requests (entity_id,approval_id,requester,payload_json,created_at) VALUES (?,?,?,?,?)",
                                    (eid, aid, name, json.dumps(b.model_dump(), ensure_ascii=False), now)).lastrowid
        audit.append(self.store, eid, now, name, "EXPENSE_REQUEST", f"expense_requests:{rid}", None, {"approval_id": aid, "amount": b.amount})
        done = self.store.db.execute("SELECT steps FROM approvals WHERE id=?", (aid,)).fetchone()["steps"] == 0
        return {"id": rid, "approval_id": aid, "self_approved": done, "approvers": self.notify_approvers(eid, aid)}

    def list_requests(self, user) -> dict:
        see = ap.can(user["role"], "view_amount")
        items = []
        for r in self.store.db.execute("SELECT q.*, a.status, a.reject_reason FROM expense_requests q JOIN approvals a ON a.id=q.approval_id "
                                       "WHERE q.entity_id=? AND q.outlay_id='' AND a.status<>'CANCELLED' ORDER BY q.id DESC", (user["entity_id"],)):
            p = json.loads(r["payload_json"])
            items.append({"id": r["id"], "approval_id": r["approval_id"], "title": p["title"], "amount": p["amount"] if see else None,
                          "expense_date": p["expense_date"], "evidence_type": p["evidence_type"], "status": self._request_status(r),
                          "reject_reason": r["reject_reason"]})
        return {"items": items}

    def attach_to_request(self, user, request_id: int, b: FileIn) -> dict:
        """지급 전에 올리는 견적서 등. 지급 완료 때 지출의 증빙으로 옮긴다."""
        self._own_request(user, request_id)
        ext = Path(b.filename).suffix.lower()
        try:
            raw = base64.b64decode(b.content_b64, validate=True)
        except ValueError:
            raise HTTPException(400, "파일 내용을 읽을 수 없습니다.")
        if ext not in entry.ALLOWED or not raw or len(raw) > entry.MAX_UPLOAD or not raw.startswith(entry.MAGIC[ext]):
            raise HTTPException(400, "10MB 이하의 pdf, jpg, png 파일만 올릴 수 있습니다.")
        folder = Path(self.data_dir) / "attachments" / re.sub(r"[^A-Za-z0-9_.-]", "_", user["entity_id"])
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{hashlib.sha256(raw).hexdigest()[:24]}{ext}"
        path.write_bytes(raw)
        name = re.sub(r'[\\/:*?"<>|]', "_", Path(b.filename).name)
        return {"result": corp_expenses.attach(self.store, user["entity_id"], "expense_requests", str(request_id), str(path), name)}

    def pay_request(self, user, request_id: int, b: PaidIn) -> dict:
        try:
            paid = datetime.strptime(b.paid_date, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(400, "지급일 형식이 올바르지 않습니다.")
        if paid > datetime.now().date():
            raise HTTPException(400, "지급일은 오늘 이후일 수 없습니다.")
        with self._pay_lock:
            r = self._own_request(user, request_id)
            if r["status"] not in ("APPROVED", "CONFIRMED"):
                raise HTTPException(409, "승인된 요청만 지급 완료할 수 있습니다.")
            from apps.rent_dist._rent3_core import Building, Outlay
            eid = user["entity_id"]
            corp_ext.check_not_locked(self.store, eid, b.paid_date)
            ent_row = self.store.db.execute("SELECT source_ref FROM entities WHERE id=?", (eid,)).fetchone()
            branch = str((ent_row["source_ref"] if ent_row else "") or "").strip()
            if not branch:
                raise HTTPException(409, "임대 관리 지점이 연결된 법인에서만 지급 완료로 지출경비를 등록할 수 있습니다.")
            p = json.loads(r["payload_json"])
            p.update(expense_date=b.paid_date, evidence_type=b.evidence_type or p["evidence_type"])
            bldg = Building.first(branch=branch)
            outlay = Outlay(branch=branch, id_building=bldg.id if bldg else "", **p).save(action="outlay_recorded", app_source="rent3_corp")
            try:
                self.store.db.execute("UPDATE expense_requests SET outlay_id=? WHERE id=?", (outlay.id, request_id))
                self.store.db.execute("INSERT INTO manual_links (approval_id,entity_id,ref_table,ref_source_id) VALUES (?,?,?,?)",
                                      (r["approval_id"], eid, "expenses", outlay.id))
                self.store.db.execute("UPDATE attachments SET ref_table='expenses', ref_source_id=? WHERE entity_id=? AND ref_table='expense_requests' AND ref_source_id=?",
                                      (outlay.id, eid, str(request_id)))
                audit.append(self.store, eid, datetime.now().isoformat(timespec="seconds"), user["username"], "EXPENSE_PAID",
                             f"expense_requests:{request_id}", None, {"outlay_id": outlay.id, "paid_date": b.paid_date})
            except Exception:
                self.store.db.rollback()
                try:
                    outlay.delete(action="outlay_rollback_corp_pay", app_source="rent3_corp")
                except Exception:
                    log.exception("지급 완료 롤백 중 Outlay 삭제 실패: %s", outlay.id)
                raise
        self.auto_sync()
        return {"outlay_id": outlay.id}

    def cancel_request(self, user, request_id: int) -> dict:
        with self._pay_lock:
            r = self._own_request(user, request_id)
            now = datetime.now().isoformat(timespec="seconds")
            self.store.db.execute("UPDATE approvals SET status='CANCELLED' WHERE id=?", (r["approval_id"],))
            audit.append(self.store, user["entity_id"], now, user["username"], "EXPENSE_REQUEST_CANCEL",
                         f"expense_requests:{request_id}", {"status": r["status"]}, {"status": "CANCELLED"})
        return {"ok": True}

    def to_pay_of(self, rent3_ids) -> int:
        """내가 요청해 승인된, 아직 지급 완료하지 않은 건수."""
        n = 0
        for ext in rent3_ids:
            n += self.store.db.execute(
                "SELECT COUNT(*) c FROM expense_requests q JOIN approvals a ON a.id=q.approval_id JOIN external_links l ON l.username=q.requester "
                "WHERE l.provider='rent3' AND l.external_user=? AND q.outlay_id='' AND a.status IN ('APPROVED','CONFIRMED')", (ext,)).fetchone()["c"]
        return n

    # ---- 알림 ----
    def _rent3_ids(self, username: str) -> list:
        return [r["external_user"] for r in self.store.db.execute(
            "SELECT external_user FROM external_links WHERE provider='rent3' AND username=?", (username,))]

    def _push(self, username: str, title: str, body: str, approval_id: int) -> None:
        try:
            from apps.rent_dist._rent3_core import webpush
            from apps.rent_dist._rent3_core import Lessor
            for ext in self._rent3_ids(username):
                lessor = Lessor.first(username=ext)        # 푸시 구독은 내부ID 로 저장돼 있다
                webpush.push_to(user_id=lessor.id if lessor else ext.split(":")[-1], title=title, body=body,
                                url=f"/rent3_corp/?approval={approval_id}", tag=f"approval-{approval_id}")
        except Exception:                      # 알림이 실패해도 결재는 남는다
            log.exception("결재 알림 실패: %s", approval_id)

    def approvers_of(self, eid: str, approval_id: int) -> list:
        """지금 단계를 승인할 수 있는 사람(요청자 본인과 이미 승인한 사람은 뺀다)."""
        users = self.store.db.execute("SELECT username, role FROM users WHERE entity_id=? AND active=1", (eid,)).fetchall()
        return [u["username"] for u in users
                if any(a["id"] == approval_id for a in ap.pending_for(self.store, eid, u["role"], u["username"]))
                and not self.store.db.execute("SELECT 1 FROM approval_actions WHERE approval_id=? AND actor=? AND action='APPROVE'",
                                              (approval_id, u["username"])).fetchone()]

    def notify_approvers(self, eid: str, approval_id: int) -> list:
        a = self.store.db.execute("SELECT title, amount FROM approvals WHERE id=?", (approval_id,)).fetchone()
        names = self.approvers_of(eid, approval_id)
        for name in names:
            self._push(name, "결재 요청", f"{a['title']} · {a['amount']:,}원", approval_id)
        return names

    def notices_for(self, rent3_ids) -> list:
        """임대인 알림함에 넣을 결재 대기 건수."""
        out = []
        for ext in rent3_ids:
            u = self.store.db.execute("SELECT u.username, u.role, u.entity_id FROM external_links l JOIN users u ON u.username=l.username "
                                      "WHERE l.provider='rent3' AND l.external_user=? AND u.active=1", (ext,)).fetchone()
            if u:
                out += [a["id"] for a in ap.pending_for(self.store, u["entity_id"], u["role"], u["username"])
                        if u["username"] in self.approvers_of(u["entity_id"], a["id"])]
        return out

    def register_notices(self) -> None:
        try:
            from apps.rent_dist._rent3_core import notifications as nf
        except Exception:
            return

        def mine(lessor):
            return {x for x in (getattr(lessor, "id", ""), getattr(lessor, "username", "")) if x}

        def collect(lessor):
            ids = self.notices_for(mine(lessor))
            if not ids:
                return None
            return nf._item("corp_approval", "법인 지출 결재 대기 — 확인·승인", len(ids), f"/rent3_corp/?approval={ids[0]}", "urgent")

        def collect_pay(lessor):
            n = self.to_pay_of(mine(lessor))
            if not n:
                return None
            return nf._item("corp_to_pay", "승인된 지출 — 지급 후 '지급 완료'", n, f"/rent3_lessor/?tab=tax&view=expense&branch={lessor.branch}", "normal")

        nf.LESSOR_COLLECTORS[:] = [f for f in nf.LESSOR_COLLECTORS if not getattr(f, "__name__", "").startswith("collect_corp")]
        collect.__name__, collect_pay.__name__ = "collect_corp", "collect_corp_pay"
        nf.LESSOR_COLLECTORS.extend([collect, collect_pay])

    # ---- 확인·승인 ----
    def _approval(self, user, approval_id: int):
        a = self.store.db.execute("SELECT * FROM approvals WHERE id=? AND entity_id=?", (approval_id, user["entity_id"])).fetchone()
        if a is None:
            raise HTTPException(404, "결재 건 없음")
        if not ap.can(user["role"], "view_amount"):
            raise HTTPException(403, f"{user['role']} 은(는) 결재 내용을 볼 수 없습니다.")
        return a

    def review(self, user, approval_id: int) -> dict:
        a = self._approval(user, approval_id)
        eid = user["entity_id"]
        link = self.store.db.execute("SELECT ref_source_id FROM manual_links WHERE approval_id=? AND ref_table='expenses'", (approval_id,)).fetchone()
        sid = link["ref_source_id"] if link else ""
        x = next((r for r in self.store.rows("expenses", eid) if r["source_id"] == sid), None) if sid else None
        ref, key, paid = "expenses", sid, True
        q = self.store.db.execute("SELECT id, payload_json, outlay_id FROM expense_requests WHERE approval_id=? AND entity_id=?", (approval_id, eid)).fetchone()
        if q is not None and not q["outlay_id"]:            # 아직 지급 전인 요청
            x, ref, key, paid = json.loads(q["payload_json"]), "expense_requests", str(q["id"]), False
        files = self.store.db.execute("SELECT id, filename FROM attachments WHERE entity_id=? AND ref_table=? AND ref_source_id=? ORDER BY id",
                                      (eid, ref, key)).fetchall() if key else []
        return {"id": approval_id, "title": a["title"], "amount": a["amount"], "requester": a["requester"], "status": a["status"],
                "step": a["current_step"], "steps": a["steps"], "reject_reason": a["reject_reason"],
                "can_decide": user["username"] in self.approvers_of(eid, approval_id),
                "approvers": self.approvers_of(eid, approval_id),
                "expense": {**{k: x[k] for k in ("expense_date", "vendor", "evidence_type", "amount")}, "paid": paid} if x else None,
                "files": [dict(f) for f in files]}

    def _verify_decide_password(self, username: str, password: str, now: str) -> None:
        """결재 승인·반려 시 비밀번호를 직접 검증한다(불필요한 LOGIN 감사로그·임시 세션을 만들지 않고 잠금 상태를 구분한다)."""
        since = (datetime.fromisoformat(now) - timedelta(minutes=auth.LOCK_MIN)).isoformat()
        fails = self.store.db.execute(
            "SELECT COUNT(*) c FROM login_failures WHERE username=? AND at>?", (username, since)
        ).fetchone()["c"]
        if fails >= auth.MAX_FAILS:
            raise HTTPException(429, "비밀번호 오입력 횟수를 초과해 일시 잠겼습니다. 잠시 후 다시 시도하세요.")
        u = self.store.db.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
        ok = bool(u and u["active"] and hmac.compare_digest(auth._hash(password, bytes.fromhex(u["pw_salt"])), u["pw_hash"]))
        if not ok:
            self.store.db.execute("INSERT INTO login_failures (username,at) VALUES (?,?)", (username, now))
            if u:
                audit.append(self.store, u["entity_id"], now, username, "APPROVAL_PW_FAIL", commit=False)
            self.store.db.commit()
            raise HTTPException(403, "비밀번호가 맞지 않습니다(법인 화면 비밀번호).")
        self.store.db.execute("DELETE FROM login_failures WHERE username=?", (username,))
        self.store.db.commit()

    def decide(self, user, approval_id: int, password: str, approve: bool, reason: str) -> dict:
        self._approval(user, approval_id)
        now = datetime.now().isoformat(timespec="seconds")
        self._verify_decide_password(user["username"], password, now)
        try:
            if approve:
                ap.approve(self.store, approval_id, user["username"], user["role"], now)
            else:
                ap.reject(self.store, approval_id, user["username"], user["role"], now, reason)
        except ap.ApprovalError as e:
            raise HTTPException(400, str(e))
        a = self.store.db.execute("SELECT * FROM approvals WHERE id=?", (approval_id,)).fetchone()
        if a["status"] == "REQUESTED":
            self.notify_approvers(user["entity_id"], approval_id)
        else:
            waiting = approve and a["ref_table"] == "expense_requests"
            self._push(a["requester"], "승인 — 지급 후 '지급 완료'를 눌러 주세요" if waiting else "결재 완료" if approve else "결재 반려",
                       f"{a['title']} · {a['amount']:,}원", approval_id)
        return {"status": a["status"]}

    def attachment(self, user, file_id: int) -> FileResponse:
        if not ap.can(user["role"], "view_amount"):
            raise HTTPException(403, "증빙을 볼 권한이 없습니다.")
        f = self.store.db.execute("SELECT filename, path FROM attachments WHERE id=? AND entity_id=?", (file_id, user["entity_id"])).fetchone()
        if f is None or not os.path.isfile(f["path"]):
            raise HTTPException(404, "파일 없음")
        return FileResponse(f["path"], filename=f["filename"])

    # ---- 지배구조(주주 · 임원 · 이사회/주주총회 결의서) 등록·삭제 (대표 전용) ----
    @staticmethod
    def _need_rep(user) -> None:
        if not ap.can(user["role"], "manage_users"):
            raise HTTPException(403, "지배구조(주주·임원·결의서) 등록·삭제는 대표만 할 수 있습니다.")

    @staticmethod
    def _opt_date(val: str, label: str) -> str:
        s = (val or "").strip()
        if not s:
            return ""
        try:
            datetime.strptime(s, "%Y-%m-%d")
        except ValueError:
            raise HTTPException(400, f"{label} 날짜 형식이 올바르지 않습니다(YYYY-MM-DD).")
        return s

    def update_governance_entity(self, user, b: GovernanceEntityIn) -> dict:
        self._need_rep(user)
        if b.capital < 0 or b.shareholder_approval_threshold < 0:
            raise HTTPException(400, "금액은 0 이상으로 입력해 주세요.")
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        before = dict(self.store.get_entity(eid))
        self.store.db.execute(
            "UPDATE entities SET capital=?, shareholder_approval_threshold=? WHERE id=?",
            (b.capital, b.shareholder_approval_threshold, eid),
        )
        audit.append(
            self.store, eid, now, user["username"], "GOVERNANCE_ENTITY_UPDATE", f"entities:{eid}",
            {"capital": before["capital"], "shareholder_approval_threshold": before["shareholder_approval_threshold"]},
            {"capital": b.capital, "shareholder_approval_threshold": b.shareholder_approval_threshold},
        )
        return {"ok": True}

    def add_shareholder(self, user, b: ShareholderIn) -> dict:
        self._need_rep(user)
        name = (b.name or "").strip()[:80]
        if not name or b.shares <= 0:
            raise HTTPException(400, "주주 이름과 1주 이상의 주식수를 입력해 주세요.")
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        rid = self.store.db.execute(
            "INSERT INTO shareholders (entity_id,name,shares) VALUES (?,?,?)", (eid, name, b.shares)
        ).lastrowid
        audit.append(self.store, eid, now, user["username"], "SHAREHOLDER_ADD", f"shareholders:{rid}", None, {"name": name, "shares": b.shares})
        return {"id": rid}

    def delete_shareholder(self, user, row_id: int) -> dict:
        self._need_rep(user)
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        row = self.store.db.execute("SELECT * FROM shareholders WHERE id=? AND entity_id=?", (row_id, eid)).fetchone()
        if row is None:
            raise HTTPException(404, "주주 정보를 찾지 못했습니다.")
        self.store.db.execute("DELETE FROM shareholders WHERE id=? AND entity_id=?", (row_id, eid))
        audit.append(self.store, eid, now, user["username"], "SHAREHOLDER_DELETE", f"shareholders:{row_id}", dict(row), None)
        return {"ok": True}

    def add_director(self, user, b: DirectorIn) -> dict:
        self._need_rep(user)
        name = (b.name or "").strip()[:80]
        role = (b.role or "").strip().upper()
        if not name:
            raise HTTPException(400, "임원 이름을 입력해 주세요.")
        if role not in ("REP", "DIRECTOR", "AUDITOR"):
            raise HTTPException(400, "임원 직책은 REP(대표이사), DIRECTOR(이사), AUDITOR(감사) 중 하나여야 합니다.")
        ts = self._opt_date(b.term_start, "임기 시작일")
        te = self._opt_date(b.term_end, "임기 종료일")
        if ts and te and te < ts:
            raise HTTPException(400, "임기 종료일은 시작일보다 빠를 수 없습니다.")
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        rid = self.store.db.execute(
            "INSERT INTO directors (entity_id,name,role,term_start,term_end) VALUES (?,?,?,?,?)",
            (eid, name, role, ts, te),
        ).lastrowid
        audit.append(self.store, eid, now, user["username"], "DIRECTOR_ADD", f"directors:{rid}", None,
                     {"name": name, "role": role, "term_start": ts, "term_end": te})
        return {"id": rid}

    def delete_director(self, user, row_id: int) -> dict:
        self._need_rep(user)
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        row = self.store.db.execute("SELECT * FROM directors WHERE id=? AND entity_id=?", (row_id, eid)).fetchone()
        if row is None:
            raise HTTPException(404, "임원 정보를 찾지 못했습니다.")
        self.store.db.execute("DELETE FROM directors WHERE id=? AND entity_id=?", (row_id, eid))
        audit.append(self.store, eid, now, user["username"], "DIRECTOR_DELETE", f"directors:{row_id}", dict(row), None)
        return {"ok": True}

    def add_resolution(self, user, b: ResolutionIn) -> dict:
        self._need_rep(user)
        kind = (b.kind or "").strip().upper()
        title = (b.title or "").strip()[:120]
        if kind not in governance.RESOLUTION_KINDS:
            raise HTTPException(400, "올바른 결의 종류를 선택해 주세요.")
        if not title:
            raise HTTPException(400, "결의 제목을 입력해 주세요.")
        if b.amount < 0:
            raise HTTPException(400, "금액은 0 이상으로 입력해 주세요.")
        rd = self._opt_date(b.resolved_on, "결의일")
        if not rd:
            raise HTTPException(400, "결의일(YYYY-MM-DD)을 입력해 주세요.")
        ev = (b.evidence_ref or "").strip()[:120]
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        rid = self.store.db.execute(
            "INSERT INTO resolutions (entity_id,kind,resolved_on,title,amount,evidence_ref) VALUES (?,?,?,?,?,?)",
            (eid, kind, rd, title, b.amount, ev),
        ).lastrowid
        audit.append(self.store, eid, now, user["username"], "RESOLUTION_ADD", f"resolutions:{rid}", None,
                     {"kind": kind, "resolved_on": rd, "title": title, "amount": b.amount, "evidence_ref": ev})
        return {"id": rid}

    def delete_resolution(self, user, row_id: int) -> dict:
        self._need_rep(user)
        eid, now = user["entity_id"], datetime.now().isoformat(timespec="seconds")
        row = self.store.db.execute("SELECT * FROM resolutions WHERE id=? AND entity_id=?", (row_id, eid)).fetchone()
        if row is None:
            raise HTTPException(404, "결의서를 찾지 못했습니다.")
        if self.store.db.execute("SELECT 1 FROM approvals WHERE entity_id=? AND resolution_id=?", (eid, row_id)).fetchone():
            raise HTTPException(409, "이미 결재 건에 연결된 결의서는 삭제할 수 없습니다.")
        self.store.db.execute("DELETE FROM attachments WHERE entity_id=? AND ref_table='resolutions' AND ref_source_id=?", (eid, str(row_id)))
        self.store.db.execute("DELETE FROM resolutions WHERE id=? AND entity_id=?", (row_id, eid))
        audit.append(self.store, eid, now, user["username"], "RESOLUTION_DELETE", f"resolutions:{row_id}", dict(row), None)
        return {"ok": True}

    def list_resolution_files(self, user) -> dict:
        if not ap.can(user["role"], "view_amount"):
            raise HTTPException(403, "증빙을 볼 권한이 없습니다.")
        eid = user["entity_id"]
        by_res: dict[str, list] = {}
        for r in self.store.db.execute(
            "SELECT id, ref_source_id, filename, size, added_at FROM attachments "
            "WHERE entity_id=? AND ref_table='resolutions' ORDER BY id",
            (eid,),
        ):
            by_res.setdefault(str(r["ref_source_id"]), []).append(
                {"id": r["id"], "filename": r["filename"], "size": r["size"], "added_at": r["added_at"]}
            )
        return {"files": by_res}

    def attach_to_resolution(self, user, res_id: int, b: FileIn) -> dict:
        self._need_rep(user)
        eid = user["entity_id"]
        res_row = self.store.db.execute("SELECT id, evidence_ref FROM resolutions WHERE id=? AND entity_id=?", (res_id, eid)).fetchone()
        if res_row is None:
            raise HTTPException(404, "결의서를 찾지 못했습니다.")
        ext = Path(b.filename).suffix.lower()
        try:
            raw = base64.b64decode(b.content_b64, validate=True)
        except ValueError:
            raise HTTPException(400, "파일 내용을 읽을 수 없습니다.")
        if ext not in entry.ALLOWED or not raw or len(raw) > entry.MAX_UPLOAD or not raw.startswith(entry.MAGIC[ext]):
            raise HTTPException(400, "10MB 이하의 pdf, jpg, png 파일만 올릴 수 있습니다.")
        folder = Path(self.data_dir) / "attachments" / re.sub(r"[^A-Za-z0-9_.-]", "_", eid)
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{hashlib.sha256(raw).hexdigest()[:24]}{ext}"
        path.write_bytes(raw)
        name = re.sub(r'[\\/:*?"<>|]', "_", Path(b.filename).name)
        result = corp_expenses.attach(self.store, eid, "resolutions", str(res_id), str(path), name)
        if not (res_row["evidence_ref"] or "").strip():
            self.store.db.execute("UPDATE resolutions SET evidence_ref=? WHERE id=? AND entity_id=?", (name[:120], res_id, eid))
        audit.append(self.store, eid, datetime.now().isoformat(timespec="seconds"), user["username"],
                     "RESOLUTION_FILE_ADD", f"resolutions:{res_id}", None, {"filename": name, "result": result})
        return {"result": result, "filename": name}

    def delete_resolution_file(self, user, file_id: int) -> dict:
        self._need_rep(user)
        eid = user["entity_id"]
        row = self.store.db.execute(
            "SELECT id, ref_source_id, filename FROM attachments WHERE id=? AND entity_id=? AND ref_table='resolutions'",
            (file_id, eid),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "첨부 파일을 찾지 못했습니다.")
        self.store.db.execute("DELETE FROM attachments WHERE id=? AND entity_id=?", (file_id, eid))
        audit.append(self.store, eid, datetime.now().isoformat(timespec="seconds"), user["username"],
                     "RESOLUTION_FILE_DELETE", f"resolutions:{row['ref_source_id']}", dict(row), None)
        return {"ok": True}

    def compose_resolution_minutes(self, user, b: MinutesComposeIn) -> dict:
        """회의록 양식을 받아 결의서를 등록하고 정식 A4 PDF를 자동 생성·첨부한다(대표 전용)."""
        self._need_rep(user)
        eid = user["entity_id"]
        title = (b.title or "").strip()
        body = (b.body or "").strip()
        resolved_on = self._opt_date(b.resolved_on, "결의일")
        if not title or not resolved_on or not body:
            raise HTTPException(400, "결의일, 안건 제목, 회의 내용을 모두 입력해 주세요.")
        if b.kind not in governance.RESOLUTION_KINDS:
            raise HTTPException(400, f"알 수 없는 결의 종류입니다: {b.kind}")
        if b.amount < 0:
            raise HTTPException(400, "금액은 0 이상이어야 합니다.")

        ent = dict(self.store.get_entity(eid))
        meeting_label = corp_ext.MEETING_TYPES.get((b.meeting_type or "BOARD").upper(), "이사회 의사록")
        doc_no = (b.doc_no or "").strip()
        ev_ref = f"{meeting_label} {doc_no}".strip() if doc_no else meeting_label
        now = datetime.now().isoformat(timespec="seconds")

        pdf_bytes = corp_ext.generate_minutes_pdf(ent, b.model_dump())
        rid = self.store.db.execute(
            "INSERT INTO resolutions (entity_id,kind,resolved_on,title,amount,evidence_ref) VALUES (?,?,?,?,?,?)",
            (eid, b.kind, resolved_on, title[:120], b.amount, ev_ref[:120]),
        ).lastrowid
        folder = Path(self.data_dir) / "attachments" / re.sub(r"[^A-Za-z0-9_.-]", "_", eid)
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{hashlib.sha256(pdf_bytes).hexdigest()[:24]}.pdf"
        path.write_bytes(pdf_bytes)
        safe_title = re.sub(r'[\\/:*?"<>|\s]+', "_", f"{meeting_label}_{doc_no or resolved_on}").strip("_")
        filename = f"{safe_title}.pdf"
        corp_expenses.attach(self.store, eid, "resolutions", str(rid), str(path), filename)
        file_row = self.store.db.execute(
            "SELECT id FROM attachments WHERE entity_id=? AND ref_table='resolutions' AND ref_source_id=? ORDER BY id DESC LIMIT 1",
            (eid, str(rid)),
        ).fetchone()
        audit.append(self.store, eid, now, user["username"], "RESOLUTION_MINUTES_COMPOSE", f"resolutions:{rid}", None,
                     {"meeting_type": b.meeting_type, "kind": b.kind, "resolved_on": resolved_on, "title": title, "filename": filename})
        return {"id": rid, "file_id": int(file_row["id"]) if file_row else None, "filename": filename}

    def _user(self, authorization: str = Header(default="")):
        token = authorization[7:] if authorization.startswith("Bearer ") else ""
        u = auth.whoami(self.store, token, datetime.now().isoformat(timespec="seconds"))
        if not u:
            raise HTTPException(401, "로그인이 필요합니다.")
        if u["must_change"]:
            raise HTTPException(403, "임시 비밀번호입니다. 먼저 비밀번호를 바꿔 주세요.")
        return u

    # 임대인 토큰의 식별자는 'lessor:<내부ID>' 다. 대표는 로그인 아이디로 연결하므로 아이디로 바꿔 준다.
    def _verify(self, token):
        claims = verify_token(token)
        if not claims:
            return claims
        ext = str(claims.get("u") or "")
        if ext.startswith("lessor:"):
            from apps.rent_dist._rent3_core import Lessor
            lessor = Lessor.get(ext.split(":", 1)[1])
            if lessor is not None and getattr(lessor, "username", ""):
                claims = {**claims, "u": lessor.username}
        return claims

    async def _check_member_role(self, request: Request) -> None:
        """건물 설정에서 체크한 역할의 계정만 만들거나 바꿀 수 있다."""
        user = self._user(request.headers.get("authorization", ""))
        checked = self.corp_roles(user["entity_id"])
        try:
            role = (await request.json()).get("role")
        except (ValueError, AttributeError):
            return                             # 형식 오류는 법인 앱이 알려 준다
        if checked and role and role not in checked:
            raise HTTPException(409, f"'{role}' 은(는) 건물 설정에서 체크되지 않았습니다. 건물 정보 ▸ 법인 구성원에서 먼저 체크해 주세요.")

    def get_router(self) -> APIRouter:
        if self.store is None:                 # 로더는 라우터를 on_startup 보다 먼저 요청한다
            self.on_startup()
        router = APIRouter()
        router.include_router(create_router(
            self.store,
            attach_dir=os.path.join(self.data_dir, "attachments"),
            token_verifier=self._verify,
            rent3_pool=self._rent3_pool_dir(),
        ), dependencies=[Depends(self._rent3_gate)])

        @router.get("/expense-approvals", dependencies=[Depends(self._rent3_gate)])
        async def list_expense_approvals(u=Depends(self._user)):
            return self.expense_approvals(u)

        @router.post("/expense-approvals")
        async def add_expense_approval(b: ExpenseApprovalIn, u=Depends(self._user)):
            self.auto_sync()
            return self.link_expense_approval(u, b.expense_id, b.approval_id, b.auto)

        @router.get("/expense-policy")
        async def expense_policy(branch: str = "", authorization: str = Header(default="")):
            return self.policy(authorization, branch=branch)

        @router.get("/expense-requests")
        async def get_requests(u=Depends(self._user)):
            return self.list_requests(u)

        @router.post("/expense-requests")
        async def add_request(b: ExpenseRequestIn, u=Depends(self._user)):
            return self.create_request(u, b)

        @router.post("/expense-requests/{request_id}/file")
        async def request_file(request_id: int, b: FileIn, u=Depends(self._user)):
            return self.attach_to_request(u, request_id, b)

        @router.post("/expense-requests/{request_id}/paid")
        async def request_paid(request_id: int, b: PaidIn, u=Depends(self._user)):
            return self.pay_request(u, request_id, b)

        @router.post("/expense-requests/{request_id}/cancel")
        async def request_cancel(request_id: int, u=Depends(self._user)):
            return self.cancel_request(u, request_id)

        @router.get("/member-roles")
        async def member_roles(u=Depends(self._user)):
            return self.member_roles(u)

        @router.get("/expense-approvals/review/{approval_id}")
        async def review_approval(approval_id: int, u=Depends(self._user)):
            return self.review(u, approval_id)

        @router.post("/expense-approvals/review/{approval_id}")
        async def decide_approval(approval_id: int, b: DecideIn, u=Depends(self._user)):
            return self.decide(u, approval_id, b.password, b.approve, b.reason)

        @router.get("/expense-approvals/file/{file_id}")
        async def approval_file(file_id: int, u=Depends(self._user)):
            return self.attachment(u, file_id)

        @router.post("/governance/entity")
        async def gov_entity(b: GovernanceEntityIn, u=Depends(self._user)):
            return self.update_governance_entity(u, b)

        @router.post("/governance/shareholders")
        async def gov_add_sh(b: ShareholderIn, u=Depends(self._user)):
            return self.add_shareholder(u, b)

        @router.delete("/governance/shareholders/{row_id}")
        async def gov_del_sh(row_id: int, u=Depends(self._user)):
            return self.delete_shareholder(u, row_id)

        @router.post("/governance/directors")
        async def gov_add_dir(b: DirectorIn, u=Depends(self._user)):
            return self.add_director(u, b)

        @router.delete("/governance/directors/{row_id}")
        async def gov_del_dir(row_id: int, u=Depends(self._user)):
            return self.delete_director(u, row_id)

        @router.post("/governance/resolutions")
        async def gov_add_res(b: ResolutionIn, u=Depends(self._user)):
            return self.add_resolution(u, b)

        @router.delete("/governance/resolutions/{row_id}")
        async def gov_del_res(row_id: int, u=Depends(self._user)):
            return self.delete_resolution(u, row_id)

        @router.get("/governance/resolutions/files")
        async def gov_res_files(u=Depends(self._user)):
            return self.list_resolution_files(u)

        @router.post("/governance/resolutions/{res_id}/file")
        async def gov_res_file_add(res_id: int, b: FileIn, u=Depends(self._user)):
            return self.attach_to_resolution(u, res_id, b)

        @router.get("/governance/resolutions/file/{file_id}")
        async def gov_res_file_get(file_id: int, u=Depends(self._user)):
            return self.attachment(u, file_id)

        @router.delete("/governance/resolutions/file/{file_id}")
        async def gov_res_file_del(file_id: int, u=Depends(self._user)):
            return self.delete_resolution_file(u, file_id)

        @router.post("/governance/resolutions/compose")
        async def gov_res_compose(b: MinutesComposeIn, u=Depends(self._user)):
            return self.compose_resolution_minutes(u, b)

        # ---- 4) 임대 외 매출 (SW·PC·용역) ----
        @router.get("/other-revenues")
        async def other_rev_list(year: int | None = None, u=Depends(self._user)):
            if not ap.can(u["role"], "view_amount"):
                raise HTTPException(403, "권한이 없습니다.")
            return corp_ext.list_other_revenues(self.store, u["entity_id"], year=year)

        @router.post("/other-revenues")
        async def other_rev_add(b: OtherRevenueIn, u=Depends(self._user)):
            return corp_ext.add_other_revenue(self.store, u["entity_id"], b, u)

        @router.delete("/other-revenues/{row_id}")
        async def other_rev_del(row_id: int, u=Depends(self._user)):
            return corp_ext.delete_other_revenue(self.store, u["entity_id"], row_id, u)

        # ---- 5) 임차보증금 원장 & 간주임대료 ----
        @router.get("/deposits", dependencies=[Depends(self._rent3_gate)])
        async def deposits_list(year: int | None = None, u=Depends(self._user)):
            if not ap.can(u["role"], "view_amount"):
                raise HTTPException(403, "권한이 없습니다.")
            return corp_ext.deposit_summary(self.store, u["entity_id"], year or datetime.now().year)

        @router.post("/deposits")
        async def deposits_add(b: DepositEventIn, u=Depends(self._user)):
            return corp_ext.add_deposit_event(self.store, u["entity_id"], b, u)

        @router.post("/deposits/sync-from-contracts")
        async def deposits_sync(u=Depends(self._user)):
            self.auto_sync()
            return corp_ext.sync_deposits_from_contracts(self.store, u["entity_id"], u)

        @router.delete("/deposits/{row_id}")
        async def deposits_del(row_id: int, u=Depends(self._user)):
            return corp_ext.delete_deposit_event(self.store, u["entity_id"], row_id, u)

        # ---- 6) 법인 4분기 부가세 요약 ----
        @router.get("/reports/vat-quarters", dependencies=[Depends(self._rent3_gate)])
        async def vat_quarters(year: int | None = None, u=Depends(self._user)):
            if not ap.can(u["role"], "view_amount"):
                raise HTTPException(403, "권한이 없습니다.")
            return corp_ext.quarterly_vat_report(self.store, u["entity_id"], year or datetime.now().year, taxrules.load_rules())

        # ---- 7) 월/분기 마감 잠금 & 체크리스트 & 영수증 포함 세무사 패키지 ----
        @router.get("/closing/checklist", dependencies=[Depends(self._rent3_gate)])
        async def closing_check(start: str = "", end: str = "", u=Depends(self._user)):
            if not ap.can(u["role"], "view_amount"):
                raise HTTPException(403, "권한이 없습니다.")
            yr = datetime.now().year
            return corp_ext.closing_checklist(self.store, u["entity_id"], start or f"{yr}-01", end or f"{yr}-12", pool_dir=self._rent3_pool_dir())

        @router.post("/closing/lock")
        async def closing_lock(b: PeriodLockIn, u=Depends(self._user)):
            return corp_ext.lock_periods(self.store, u["entity_id"], b.yms, u, b.note)

        @router.post("/closing/unlock")
        async def closing_unlock(b: PeriodUnlockIn, u=Depends(self._user)):
            return corp_ext.unlock_period(self.store, u["entity_id"], b.ym, u, b.reason)

        @router.get("/package-full", dependencies=[Depends(self._rent3_gate)])
        async def package_full(start: str, end: str, u=Depends(self._user)):
            if not ap.can(u["role"], "download"):
                raise HTTPException(403, "권한이 없습니다.")
            ps, pe = billing.parse_ym(start or ""), billing.parse_ym(end or "")
            if not ps or not pe or len(start) != 7 or len(end) != 7 or start > end:
                raise HTTPException(400, "기간 형식은 YYYY-MM 이어야 하며 시작월이 종료월보다 뒤일 수 없습니다.")
            d = tempfile.mkdtemp(prefix="rent3_corp_pkg_")
            p = str(Path(d) / f"accountant_{start}_{end}.zip")
            try:
                corp_ext.build_enhanced_package(
                    self.store, u["entity_id"], start, end, date.today(), taxrules.load_rules(),
                    p, u["username"], datetime.now().isoformat(timespec="seconds"), pool_dir=self._rent3_pool_dir(),
                )
            except Exception:
                shutil.rmtree(d, ignore_errors=True)
                raise
            return FileResponse(p, media_type="application/zip", filename=Path(p).name, background=BackgroundTask(shutil.rmtree, d, ignore_errors=True))

        # ---- 3) 지출 영수증 목록 & Rent3 첨부 영수증 열람 ----
        @router.get("/expense-receipts", dependencies=[Depends(self._rent3_gate)])
        async def expense_receipts(u=Depends(self._user)):
            if not ap.can(u["role"], "view_amount"):
                raise HTTPException(403, "권한이 없습니다.")
            rmap = corp_ext.rent3_receipt_map(self.store, u["entity_id"], self._rent3_pool_dir())
            safe = {k: [{"source": f["source"], "id": f["id"], "outlay_id": f.get("outlay_id", k), "filename": f["filename"]} for f in v] for k, v in rmap.items()}
            return {"receipts": safe}

        @router.get("/expense-receipts/rent3/{outlay_id}/{file_id}")
        async def expense_receipt_rent3_file(outlay_id: str, file_id: str, u=Depends(self._user)):
            if not ap.can(u["role"], "view_amount"):
                raise HTTPException(403, "권한이 없습니다.")
            rmap = corp_ext.rent3_receipt_map(self.store, u["entity_id"], self._rent3_pool_dir())
            hit = next((f for f in rmap.get(outlay_id, []) if f["source"] == "rent3" and f["id"] == file_id), None)
            if not hit or not Path(hit["path"]).is_file():
                raise HTTPException(404, "첨부 파일을 찾지 못했습니다.")
            return FileResponse(hit["path"], filename=hit["filename"])

        # ---- 8) 법인 필수 세무·지배구조 일정 D-day 캘린더 ----
        @router.get("/tax-calendar", dependencies=[Depends(self._rent3_gate)])
        async def corp_tax_calendar(u=Depends(self._user)):
            return corp_ext.tax_calendar(self.store, u["entity_id"], date.today())

        # ---- 9) Rent3 ↔ 법인 동기화 상태·이력 및 수동 재시도 ----
        @router.get("/sync/status")
        async def corp_sync_status(u=Depends(self._user)):
            return self.sync_status_for(u["entity_id"])

        @router.post("/sync/retry")
        async def corp_sync_retry(u=Depends(self._user)):
            pool_dir = self._rent3_pool_dir()
            if not pool_dir:
                raise HTTPException(409, "서버에 임대 관리 데이터 폴더가 설정되지 않았습니다.")
            eid = u["entity_id"]
            ent = self.store.db.execute("SELECT source_ref FROM entities WHERE id=?", (eid,)).fetchone()
            branch = str((ent["source_ref"] if ent else "") or "").strip()
            if not branch:
                raise HTTPException(409, "이 법인에 연결된 임대 관리 지점이 없습니다.")
            self._synced.pop(eid, None)
            res = self._run_sync_one(eid, branch, pool_dir, trigger=f"manual:{u['username']}")
            return {**res, "sync": self.sync_status_for(eid)}

        self.register_notices()

        return router

    def get_static_dir(self):
        return self.web_dir

    def health_check(self):
        n = self.store.db.execute("SELECT COUNT(*) c FROM entities").fetchone()["c"] if self.store else 0
        return {
            "engine": "Rent3 Corp (SQLite, 별도 DB)",
            "entities": n,
            "corp_home": str(CORP_HOME),
            "rent3_sync_enabled": bool(self._rent3_pool_dir()),
        }


app_instance = Rent3CorpApp()
