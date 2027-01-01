"""
scripts/setup_chictest_corp.py — 시크빌(main) 데이터를 격리된 법인 테스트 지점(chictest)으로 안전 복제·초기화·삭제.

사용법:
  생성/재생성: python scripts/setup_chictest_corp.py --setup
  완전 삭제  : python scripts/setup_chictest_corp.py --cleanup

안전장치:
  - 모든 복제 호실은 is_published=False, pre_moveout_notice=False (포털 매물 비노출)
  - 모든 복제 임차인 휴대폰 번호는 가상 번호(010-99xx-xxxx)로 치환 (실제 입주자 로그인/문자 충돌 차단)
  - 별도 임대인 계정(chictest) + 별도 법인(entity_id='chictest')으로 시크빌(main)과 완전 격리
"""
from __future__ import annotations

import argparse
import os
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

# 서버(.env.key / .env.encrypted / .env)의 암호화 키(MASTER_CRYPTO_KEY · RENT3_CRYPTO_KEY) 자동 로드
try:
    _key_file = ROOT / ".env.key"
    if not os.getenv("MASTER_CRYPTO_KEY") and _key_file.is_file():
        os.environ["MASTER_CRYPTO_KEY"] = _key_file.read_text(encoding="utf-8").strip()
    from shared.core.vault import load_encrypted_env
    load_encrypted_env(str(ROOT / ".env.encrypted"))
except Exception:
    pass
try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env", override=False)
except Exception:
    pass

BRANCH = "chictest"
ENTITY_ID = "chictest"
LESSOR_USER = "chictest"
LESSOR_PW = "chictest1234"
CORP_USERS = [
    ("ct_boss", "대표", "ChicBoss2026!"),
    ("ct_dir", "임원", "ChicDir2026!"),
    ("ct_acc", "경리", "ChicAcc2026!"),
    ("ct_tax", "세무사", "ChicTax2026!"),
]


def _get_corp_app():
    from apps.rent3_corp.app import Rent3CorpApp
    app = Rent3CorpApp()
    app.on_startup()
    return app


def _bulk_replace_branch(collection: str, branch: str, new_objs: list) -> int:
    """컬렉션 단위로 branch 레코드를 한 번에 교체 저장(수백 건도 0.1초 이내 완료)."""
    from apps.rent_dist._rent3_core import fieldcrypto, pool
    from apps.rent_dist._rent3_core.pool import now_iso
    p = pool()
    ts = now_iso()
    with p._lock:
        items = list(p._load_collection_unlocked(collection))
        kept = [it for it in items if it.get("branch") != branch]
        sealed = [
            {**fieldcrypto.seal(obj.model_dump()), "_kind": obj.kind_name(), "updated_at": ts}
            for obj in new_objs
        ]
        p._save_collection_unlocked(collection, kept + sealed)
        if collection == "rooms":
            for it in items:
                if it.get("branch") == branch and hasattr(p, "delete_room_partition"):
                    p.delete_room_partition(it)
            if hasattr(p, "save_room_partition"):
                for doc in sealed:
                    p.save_room_partition(doc)
    return len(sealed)


def cleanup_chictest(verbose: bool = True) -> None:
    from apps.rent_dist._rent3_core import pool
    p = pool()
    removed = {}
    for col in ("payments", "outlays", "tax_invoices", "cosign_sessions", "ops", "contracts", "rooms", "users", "buildings"):
        with p._lock:
            items = list(p._load_collection_unlocked(col))
            kept = [it for it in items if it.get("branch") != BRANCH]
            diff = len(items) - len(kept)
            if diff > 0:
                p._save_collection_unlocked(col, kept)
                if col == "rooms" and hasattr(p, "delete_room_partition"):
                    for it in items:
                        if it.get("branch") == BRANCH:
                            p.delete_room_partition(it)
                removed[col] = diff

    corp = _get_corp_app()
    try:
        db = corp.store.db
        usernames = [r["username"] for r in db.execute("SELECT username FROM users WHERE entity_id=?", (ENTITY_ID,))]
        for u in usernames:
            db.execute("DELETE FROM sessions WHERE username=?", (u,))
            db.execute("DELETE FROM login_failures WHERE username=?", (u,))
            db.execute("DELETE FROM external_links WHERE username=?", (u,))
        db.execute("DELETE FROM external_links WHERE provider='rent3' AND external_user=?", (LESSOR_USER,))
        for tbl in (
            "expense_requests", "manual_links", "attachments", "approval_actions",
            "approvals", "payments", "expenses", "contracts", "import_runs",
            "audit_log", "users",
        ):
            try:
                db.execute(f"DELETE FROM {tbl} WHERE entity_id=?", (ENTITY_ID,))
            except Exception:
                pass
        db.execute("DELETE FROM entities WHERE id=?", (ENTITY_ID,))
        db.commit()
    finally:
        corp.on_shutdown()

    if verbose:
        print(f"[CLEANUP] branch={BRANCH} 삭제 완료: {removed or '기존 데이터 없음'}")


def _sync_live_lessor_defaults() -> None:
    """운영 coolify_live 에 초기 샘플 이름·계좌가 아직 남아 있으면 실제 값으로 보정한다."""
    from apps.rent_dist._rent3_core import Lessor

    name_fixes = {
        "main": ("김임대", "김종심"),
        "sinbi": ("최신비", "김영남"),
        "sunho": ("박선호", "민선식"),
    }
    for br, (old_prefix, real_name) in name_fixes.items():
        lsr = Lessor.first(branch=br)
        if not lsr:
            continue
        changed = False
        if (lsr.name or "").startswith(old_prefix):
            old_n = lsr.name
            lsr.name = real_name
            changed = True
            print(f"[FIX-MAIN] {br} 임대인명 보정: {old_n!r} -> {real_name!r}")
        if br == "main" and "110-482-998877" in (lsr.account_number or ""):
            old_a = lsr.account_number
            lsr.account_number = "농협 3511102915293 김종심"
            changed = True
            print(f"[FIX-MAIN] main 수납계좌 보정: {old_a!r} -> {lsr.account_number!r}")
        if changed:
            lsr.save(action="sync_real_lessor_info", app_source="setup_chictest_corp")


def setup_chictest() -> None:
    from apps.rent_dist._rent3_core import (
        Building, Contract, Lessor, Outlay, Pay, Room, TaxInvoiceRecord, Tenant, backup,
    )
    from apps.rent_dist._rent3_core import passwords as pwd

    print("[1/4] 기존 chictest 정리 중...", flush=True)
    _sync_live_lessor_defaults()
    cleanup_chictest(verbose=False)

    src_bldg = Building.first(branch="main")
    src_lessor = Lessor.first(branch="main")
    if not src_bldg or not src_lessor:
        raise RuntimeError("시크빌(main) 건물 또는 임대인 데이터를 찾을 수 없습니다.")

    print("[2/4] 시크빌(main) 데이터 메모리 복제 중...", flush=True)
    # 1) 건물 복제 (법인사업자 + 구성원 역할 체크)
    b_data = src_bldg.model_dump()
    b_data.update({
        "id": "bldg_chictest",
        "branch": BRANCH,
        "building_name": "시크테스트 (법인)",
        "taxpayer_type": "CORPORATION",
        "biz_company_name": "(주)시크테스트",
        "corp_roles": ["대표", "임원", "경리"],
    })
    new_bldg = Building(**b_data)

    # 2) 임대인 복제 (별도 아이디·비밀번호·가상 연락처)
    l_data = src_lessor.model_dump()
    l_data.update({
        "id": "lessor_chictest",
        "branch": BRANCH,
        "username": LESSOR_USER,
        "password": pwd.hash_password(LESSOR_PW),
        "name": f"{src_lessor.name or '김종심'} (테스트 대표)",
        "phone": "010-9900-0001",
        "email": "chictest@example.invalid",
        "account_number": src_lessor.account_number or "농협 3511102915293 김종심",
        "pin_hash": "",
        "mfa_enabled": False,
        "mfa_secret": "",
    })
    new_lessor = Lessor(**l_data)

    # 3) 호실·임차인·계약 매핑 생성
    src_rooms = Room.find(branch="main")
    room_id_map = {r.id: f"room_chictest_{r.room_no}" for r in src_rooms}

    src_tenants = Tenant.find(branch="main")
    tenant_id_map = {t.id: f"tn_chictest_{i:03d}" for i, t in enumerate(src_tenants, 1)}
    tenant_phone_map = {t.id: f"010-99{(i // 100):02d}-{1000 + (i % 9000):04d}" for i, t in enumerate(src_tenants, 1)}

    new_users: list = [new_lessor]
    for t in src_tenants:
        td = t.model_dump()
        td.update({
            "id": tenant_id_map[t.id],
            "branch": BRANCH,
            "id_building": new_bldg.id,
            "current_room_id": room_id_map.get(t.current_room_id, ""),
            "phone": tenant_phone_map[t.id],
            "email": "",
            "password": "",
            "pin_hash": "",
        })
        new_users.append(Tenant(**td))

    src_contracts = Contract.find(branch="main")
    ct_id_map = {c.id: f"ct_chictest_{i:04d}" for i, c in enumerate(src_contracts, 1)}
    new_contracts = []
    for c in src_contracts:
        cd = c.model_dump()
        cd.update({
            "id": ct_id_map[c.id],
            "branch": BRANCH,
            "id_building": new_bldg.id,
            "id_room": room_id_map.get(c.id_room, ""),
            "id_lessor": new_lessor.id,
            "lessor_name": new_lessor.name,
            "lessor_account": new_lessor.account_number,
            "id_tenant": tenant_id_map.get(c.id_tenant, ""),
            "tenant_phone": tenant_phone_map.get(c.id_tenant, "010-9999-0000"),
            "fixed_date_no": "",
        })
        new_contracts.append(Contract(**cd))

    new_rooms = []
    for r in src_rooms:
        rd = r.model_dump()
        rd.update({
            "id": room_id_map[r.id],
            "branch": BRANCH,
            "id_building": new_bldg.id,
            "id_tenant": tenant_id_map.get(r.id_tenant, ""),
            "active_contract_id": ct_id_map.get(r.active_contract_id, ""),
            "reserved_contract_id": ct_id_map.get(r.reserved_contract_id, ""),
            "is_published": False,
            "pre_moveout_notice": False,
        })
        new_rooms.append(Room(**rd))

    src_pays = Pay.find(branch="main")
    new_pays = []
    for i, p in enumerate(src_pays, 1):
        pd = p.model_dump()
        pd.update({
            "id": f"pay_chictest_{i:05d}",
            "branch": BRANCH,
            "id_building": new_bldg.id,
            "id_room": room_id_map.get(p.id_room, ""),
            "id_contract": ct_id_map.get(p.id_contract, ""),
            "id_tenant": tenant_id_map.get(p.id_tenant, ""),
        })
        new_pays.append(Pay(**pd))

    src_outlays = Outlay.find(branch="main")
    new_outlays = []
    for i, o in enumerate(src_outlays, 1):
        od = o.model_dump()
        od.update({
            "id": f"out_chictest_{i:05d}",
            "branch": BRANCH,
            "id_building": new_bldg.id,
        })
        new_outlays.append(Outlay(**od))

    src_tax_invs = TaxInvoiceRecord.find(branch="main")
    new_tax_invs = []
    for i, ti in enumerate(src_tax_invs, 1):
        tid = ti.model_dump()
        tid.update({
            "id": f"ti_chictest_{i:05d}",
            "branch": BRANCH,
        })
        new_tax_invs.append(TaxInvoiceRecord(**tid))

    print("[3/4] 컬렉션별 일괄 저장 중...", flush=True)
    _bulk_replace_branch("buildings", BRANCH, [new_bldg])
    _bulk_replace_branch("users", BRANCH, new_users)
    _bulk_replace_branch("rooms", BRANCH, new_rooms)
    _bulk_replace_branch("contracts", BRANCH, new_contracts)
    _bulk_replace_branch("payments", BRANCH, new_pays)
    _bulk_replace_branch("outlays", BRANCH, new_outlays)
    if new_tax_invs:
        _bulk_replace_branch("tax_invoices", BRANCH, new_tax_invs)

    print("[4/4] 법인 DB(corp.db) 동기화 중...", flush=True)
    now = datetime.now().isoformat(timespec="seconds")
    corp = _get_corp_app()
    from corp_core import auth, rent3_sync, sso
    try:
        store = corp.store
        store.add_entity({
            "id": ENTITY_ID,
            "name": "(주)시크테스트",
            "authorized_shares": 10000,
            "par_value": 5000,
            "initial_shares": 2000,
            "capital": 10_000_000,
            "corporate_no": "110111-0000001",
            "business_no": src_lessor.business_number or "123-81-00001",
            "rep_name": src_lessor.name or "김종심",
            "hq_address": src_bldg.address or "",
            "fiscal_year_end_month": 12,
            "source_ref": BRANCH,
        })
        for uname, role, pw in CORP_USERS:
            auth.create_user(store, uname, ENTITY_ID, role, pw, must_change=False, actor="setup_chictest", now=now)
        sso.link(store, ENTITY_ID, LESSOR_USER, "ct_boss", "setup_chictest", now)
        sync_res = rent3_sync.sync(store, ENTITY_ID, backup.pool().pool_dir, "setup_chictest", now)
    finally:
        corp.on_shutdown()

    print(
        f"[SETUP OK] branch={BRANCH} 복제 완료 — "
        f"호실 {len(src_rooms)}개(비공개), 임차인 {len(src_tenants)}명(가상번호), "
        f"계약 {len(src_contracts)}건, 수납 {len(src_pays)}건, 지출 {len(src_outlays)}건"
    )
    print(f"[CORP SYNC] {sync_res}")
    print(f"[LOGIN] 임대인: {LESSOR_USER} / {LESSOR_PW}  (SSO -> ct_boss 대표 자동 연결)")
    for uname, role, pw in CORP_USERS:
        print(f"[CORP USER] {role}: {uname} / {pw}")


def main() -> None:
    ap = argparse.ArgumentParser(description="시크빌(main) -> chictest 법인 테스트 지점 복제/삭제")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--setup", action="store_true", help="chictest 법인 테스트 지점 복제·생성")
    g.add_argument("--cleanup", action="store_true", help="chictest 법인 테스트 지점 완전 삭제")
    args = ap.parse_args()
    if args.setup:
        setup_chictest()
    else:
        cleanup_chictest()


if __name__ == "__main__":
    main()
