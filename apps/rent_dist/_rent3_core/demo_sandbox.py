"""
apps/rent_dist/_rent3_core/demo_sandbox.py — 회원가입 없는 포털 무료 체험용 방문자별 격리 샌드박스(branch='demo_<sid>').

실제 운영 건물(main, sinbi, sunho 등)과 완전히 분리된 방문자 전용 '샘플빌 (체험용)'을 생성하며,
- 체험용 임차인 1명(이임차, 201호 입주 · 만기 D-45 · 최근 2개월 완납 + 당월 미납)
- 체험용 공실 공개 매물 1개(301호, 즉시입주 · 스마트 전자계약용)
로 최소화해 1클릭 체험을 지원하고, 체험 종료 시 즉시 삭제 / 2시간 미사용 시 자동 정리한다.
"""
from __future__ import annotations

import os
import re
import uuid
from datetime import datetime, timedelta
from typing import Optional, Set, Tuple

from .models import Building, Contract, Lessor, Pay, Room, Tenant, date_today
from .pool import pool
from . import contract_pdf, franchise as fr, listing_pdf, passwords as pwd

DEMO_BRANCH = "demo"
DEMO_TTL_HOURS = 2.0
_DEMO_PDF_RE = re.compile(r"^(?:ct|room)_(demo(?:_[a-z0-9]+)?)(?:_|\.)")


def is_demo_branch(branch: str) -> bool:
    """무료 체험 전용 격리 지점(demo 또는 demo_<id>) 여부."""
    b = str(branch or "").strip().lower()
    return b == DEMO_BRANCH or b.startswith(f"{DEMO_BRANCH}_")


def normalize_demo_branch(demo_id: str = "") -> str:
    """방문자별 고유 체험 지점 ID를 'demo_<토큰>' 형식으로 정규화한다."""
    raw = str(demo_id or "").strip().lower()
    if raw == DEMO_BRANCH:
        return DEMO_BRANCH
    if raw.startswith(f"{DEMO_BRANCH}_"):
        raw = raw[len(DEMO_BRANCH) + 1 :]
    token = re.sub(r"[^a-z0-9]", "", raw)[:12]
    if not token:
        token = uuid.uuid4().hex[:6]
    return f"{DEMO_BRANCH}_{token}"


def _ym_shift(base_y: int, base_m: int, delta: int) -> Tuple[int, int]:
    total = (base_y * 12 + (base_m - 1)) + delta
    return total // 12, (total % 12) + 1


def _demo_identity(name: str, phone: str, birth6: str) -> dict:
    """체험 계정이 휴대폰 본인인증 없이 바로 스마트 계약으로 진입할 수 있는 체험용 인증 레코드."""
    return fr.verify_identity_record({
        "name": name,
        "phone": phone,
        "birth6": birth6,
        "provider": "demo",
        "fake": True,
        "assurance": "verified_name",
    })


def _safe_remove_upload_file(uploads_root: str, target_path: str) -> bool:
    """uploads 폴더 내부 파일만 안전하게 삭제한다(경로 탈출 방지)."""
    try:
        real_root = os.path.realpath(uploads_root)
        real_target = os.path.realpath(target_path)
        if not (real_target.startswith(real_root + os.sep) and os.path.isfile(real_target)):
            return False
        os.remove(real_target)
        return True
    except OSError:
        return False


def _remove_demo_upload_files(
    branch: str,
    contract_ids: Set[str],
    room_ids: Set[str],
    rel_paths: Set[str],
) -> int:
    """특정 demo_* 지점에 속한 계약서·매물안내서 PDF 및 업로드 첨부 파일을 삭제한다."""
    if not is_demo_branch(branch):
        return 0
    pool_dir = pool().pool_dir
    uploads_root = os.path.join(pool_dir, "uploads")
    if not os.path.isdir(uploads_root):
        return 0
    removed = 0
    candidates: Set[str] = set()
    for cid in contract_ids:
        candidates.add(os.path.join(uploads_root, "contracts", f"{cid}.pdf"))
    for rid in room_ids:
        candidates.add(os.path.join(uploads_root, "listing_pdfs", f"{rid}.pdf"))
    for rel in rel_paths:
        clean = str(rel or "").strip().replace("\\", "/").lstrip("/")
        if clean.startswith("uploads/"):
            candidates.add(os.path.join(pool_dir, clean))
    prefix_re = re.compile(rf"^(?:ct|room)_{re.escape(branch)}(?:_|\.)")
    for sub in ("contracts", "listing_pdfs"):
        sub_dir = os.path.join(uploads_root, sub)
        if not os.path.isdir(sub_dir):
            continue
        try:
            for fname in os.listdir(sub_dir):
                if prefix_re.match(fname):
                    candidates.add(os.path.join(sub_dir, fname))
        except OSError:
            continue
    for path in candidates:
        if _safe_remove_upload_file(uploads_root, path):
            removed += 1
    return removed


def purge_orphan_demo_uploads(live_branches: Optional[Set[str]] = None) -> int:
    """JSON 레코드가 이미 사라진 만료 체험(demo_*)의 잔여 PDF 파일까지 정리한다(실제 운영 파일 절대 미접촉)."""
    pool_dir = pool().pool_dir
    uploads_root = os.path.join(pool_dir, "uploads")
    if not os.path.isdir(uploads_root):
        return 0
    active = live_branches if live_branches is not None else {b.branch for b in Building.all() if is_demo_branch(b.branch)}
    removed = 0
    for sub in ("contracts", "listing_pdfs"):
        sub_dir = os.path.join(uploads_root, sub)
        if not os.path.isdir(sub_dir):
            continue
        try:
            for fname in os.listdir(sub_dir):
                m = _DEMO_PDF_RE.match(fname)
                if not m:
                    continue
                if any(
                    fname.startswith((f"ct_{act}_", f"ct_{act}.", f"room_{act}_", f"room_{act}."))
                    for act in active
                ):
                    continue
                br = m.group(1)
                if is_demo_branch(br):
                    if _safe_remove_upload_file(uploads_root, os.path.join(sub_dir, fname)):
                        removed += 1
        except OSError:
            continue
    return removed


def cleanup_demo_sandbox(branch: str) -> int:
    """특정 체험 지점(demo 또는 demo_<id>)의 모든 데이터와 PDF 파일을 안전하게 삭제한다. 실제 운영 지점은 절대 건드리지 않는다."""
    if not is_demo_branch(branch):
        return 0
    from .cosign import CoSignSession
    from .ops import DirectChat, ExpiryRenewalCheck, MaintenanceTicket, RentBillingNotice

    contract_ids: Set[str] = set()
    room_ids: Set[str] = set()
    rel_paths: Set[str] = set()
    removed = 0
    for model_cls in (
        Pay,
        CoSignSession,
        DirectChat,
        MaintenanceTicket,
        ExpiryRenewalCheck,
        RentBillingNotice,
        Contract,
        Room,
        Tenant,
        Building,
        Lessor,
    ):
        try:
            items = list(model_cls.find(branch=branch))
        except Exception:
            try:
                items = [x for x in model_cls.all() if getattr(x, "branch", "") == branch]
            except Exception:
                # 암호화 키가 없는 백업 프로세스 등에서는 복호화 불가 모델만 건너뛰고 PDF 정리는 계속 진행
                items = []
        for obj in items:
            if model_cls is Contract and getattr(obj, "id", ""):
                contract_ids.add(obj.id)
                if getattr(obj, "contract_photo_file", ""):
                    rel_paths.add(obj.contract_photo_file)
            elif model_cls is Room and getattr(obj, "id", ""):
                room_ids.add(obj.id)
                for attr in ("registry_info", "building_ledger_info"):
                    info = getattr(obj, attr, None)
                    if isinstance(info, dict) and info.get("file"):
                        rel_paths.add(str(info["file"]))
            elif model_cls is CoSignSession:
                for ph in (getattr(obj, "facility_photos", None) or []):
                    if isinstance(ph, dict) and ph.get("file"):
                        rel_paths.add(str(ph["file"]))
                rr = getattr(obj, "renewal_registry_read", None)
                if isinstance(rr, dict) and rr.get("file"):
                    rel_paths.add(str(rr["file"]))
            try:
                obj.delete(action="demo_cleanup", app_source="rent3_portal")
                removed += 1
            except Exception:
                pass
    removed += _remove_demo_upload_files(branch, contract_ids, room_ids, rel_paths)
    return removed


def _parse_iso(ts: str):
    if not ts:
        return None
    try:
        return datetime.fromisoformat(str(ts).replace("Z", "+00:00")).replace(tzinfo=None)
    except Exception:
        return None


def purge_expired_demo_sandboxes(ttl_hours: float = DEMO_TTL_HOURS, exclude_branch: str = "") -> int:
    """미사용 상태로 ttl_hours 이상 경과한 체험 지점(demo_*)을 자동 정리한다.
    암호화 키가 없는 백업 프로세스에서도 동작하도록 평문 메타데이터(branch/created_at/updated_at)만 안전하게 조회한다.
    """
    cutoff = datetime.now() - timedelta(hours=ttl_hours)
    demo_branches: Set[str] = set()
    p = pool()

    raw_buildings = p.find(Building.collection, Building.kind_name())
    live_bldg_branches: Set[str] = set()
    for b in raw_buildings:
        br = str(b.get("branch") or "").strip()
        if not is_demo_branch(br):
            continue
        live_bldg_branches.add(br)
        if br == exclude_branch:
            continue
        ts = _parse_iso(b.get("updated_at") or b.get("created_at") or "")
        if ts is None or ts < cutoff:
            demo_branches.add(br)

    # 건물 없이 고아로 남은 demo_* 임대인도 정리 (복호화 불필요: raw JSON의 평문 branch 사용)
    for u in p.find(Lessor.collection, Lessor.kind_name()):
        br = str(u.get("branch") or "").strip()
        if is_demo_branch(br) and br != exclude_branch and br not in live_bldg_branches:
            demo_branches.add(br)

    total = 0
    for br in demo_branches:
        total += cleanup_demo_sandbox(br)

    live_after = {
        str(b.get("branch") or "").strip()
        for b in p.find(Building.collection, Building.kind_name())
        if is_demo_branch(str(b.get("branch") or "").strip())
    }
    if exclude_branch and is_demo_branch(exclude_branch):
        live_after.add(exclude_branch)
    total += purge_orphan_demo_uploads(live_branches=live_after)
    return total


def ensure_demo_sandbox(reset: bool = False, demo_branch: str = "") -> Tuple[Lessor, Tenant]:
    """방문자 전용 '샘플빌'(branch='demo_<id>') 데이터를 멱등적으로 준비한다.
    reset=True면 해당 체험 지점을 초기 상태로 리셋한다.
    """
    br = normalize_demo_branch(demo_branch)
    try:
        purge_expired_demo_sandboxes(ttl_hours=DEMO_TTL_HOURS, exclude_branch=br)
    except Exception:
        pass

    if reset:
        cleanup_demo_sandbox(br)

    lessor_id = f"lessor_{br}"
    bldg_id = f"bldg_{br}"
    t201_id = f"tenant_{br}_201"
    tpro_id = f"tenant_{br}_prospect"
    r201_id = f"room_{br}_201"
    r301_id = f"room_{br}_301"
    ct201_id = f"ct_{br}_201"

    today = date_today()
    exp_201_dt = today + timedelta(days=45)
    y3, m3 = _ym_shift(today.year, today.month, -3)
    move_in_201 = f"{y3:04d}-{m3:02d}-05"
    exp_201 = exp_201_dt.isoformat()

    lessor = Lessor.get(lessor_id)
    if lessor is None:
        lessor = Lessor(
            id=lessor_id,
            username=f"demo_lessor_{br}",
            password=pwd.hash_password("demo1234!"),
            name="김임대",
            phone="010-0000-1000",
            account_number="농협 302-0000-1000-00",
            business_number="123-45-67890",
            email=f"{br}_lessor@example.com",
            branch=br,
            app_fee=0,
            app_fee_status="PAID",
            status="ACTIVE",
            room_limit=10,
            identity=_demo_identity("김임대", "010-0000-1000", "750101"),
        ).save(action="demo_lessor_seeded", app_source="rent3_portal")
    elif not (lessor.identity and lessor.identity.get("verified")):
        lessor.identity = _demo_identity(lessor.name, lessor.phone, "750101")
        lessor.save(action="demo_lessor_identity_seeded", app_source="rent3_portal")

    bldg = Building.get(bldg_id)
    if bldg is None:
        bldg = Building(
            id=bldg_id,
            branch=br,
            building_name="샘플빌 (체험용)",
            address="서울 강남구 역삼동 123-45",
            id_lessor=lessor.id,
            common_entrance_pwd="#1234*",
            wifi_info="SampleVill_5G / 12345678",
        ).save(action="demo_building_seeded", app_source="rent3_portal")

    default_opts = ["시스템 에어컨", "드럼 세탁기", "빌트인 냉장고", "인덕션", "디지털 도어락"]
    opts_list = listing_pdf.options_to_room_list(default_opts)
    default_spec = listing_pdf.normalize_listing_spec({
        "options": default_opts,
        "cable_tv": "설치됨",
        "internet": "설치됨",
        "elevator": "설치됨",
        "parking": "가능",
        "maintenance_includes": ["수도료", "인터넷", "케이블TV", "공용전기"],
        "lease_term_months": 12,
    }, opts_list)

    # 체험 임차인 1명 (이임차 — 201호 거주 · 마이홈/A/S/만기통보/스마트계약 모두 겸용)
    t201 = Tenant.get(t201_id)
    if t201 is None:
        t201 = Tenant(
            id=t201_id,
            name="이임차",
            phone="010-0000-2010",
            email=f"{br}_tenant@example.com",
            password=pwd.hash_password("demo1234!"),
            branch=br,
            id_building=bldg.id,
            current_room_id=r201_id,
            room_no="201",
            doorlock_pwd="2010*",
            car_number="12가 3456",
            status="ACTIVE",
            identity=_demo_identity("이임차", "010-0000-2010", "920315"),
        ).save(action="demo_tenant_seeded", app_source="rent3_portal")
    elif not (t201.identity and t201.identity.get("verified")):
        t201.identity = _demo_identity(t201.name, t201.phone, "920315")
        t201.save(action="demo_tenant_identity_seeded", app_source="rent3_portal")

    # 예비 임차인 1명 (홍길동 — 임대인 신규 스마트 계약 '계약할 임차인 선택' 드롭다운용)
    tpro = Tenant.get(tpro_id)
    if tpro is None:
        tpro = Tenant(
            id=tpro_id,
            name="홍길동",
            phone="010-0000-3010",
            email=f"{br}_prospect@example.com",
            password=pwd.hash_password("demo1234!"),
            branch=br,
            id_building=bldg.id,
            status="PROSPECT",
            identity=_demo_identity("홍길동", "010-0000-3010", "900505"),
        ).save(action="demo_prospect_seeded", app_source="rent3_portal")
    elif not (tpro.identity and tpro.identity.get("verified")):
        tpro.identity = _demo_identity(tpro.name, tpro.phone, "900505")
        tpro.save(action="demo_prospect_identity_seeded", app_source="rent3_portal")

    # 201호 (입주 중 — 최근 2개월 완납 + 당월 미납 + 만기 D-45 통보 구간 체험용)
    r201 = Room.get(r201_id)
    if r201 is None:
        r201 = Room(
            id=r201_id,
            branch=br,
            id_building=bldg.id,
            building_name=bldg.building_name,
            room_no="201",
            name="201호",
            floor=2,
            total_floors=4,
            area_sqm=23.0,
            direction="남향",
            room_category="주거용 원룸",
            id_tenant=t201.id,
            active_contract_id=ct201_id,
            doorlock_pwd="2010*",
            option_list=list(opts_list),
            listing_spec=dict(default_spec),
            deposit=5_000_000,
            monthly_rent=450_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            is_published=False,
        ).save(action="demo_room_seeded", app_source="rent3_portal")

    ct201 = Contract.get(ct201_id)
    if ct201 is None:
        ct201 = Contract(
            id=ct201_id,
            branch=br,
            id_building=bldg.id,
            id_room=r201.id,
            room_no="201",
            id_tenant=t201.id,
            tenant_name=t201.name,
            tenant_phone=t201.phone,
            lease_type="월세",
            pay_timing="후불",
            deposit=5_000_000,
            contract_deposit=500_000,
            monthly_rent=450_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            contract_date=move_in_201,
            move_in_date=move_in_201,
            expiry_date=exp_201,
            option_snapshot=list(opts_list),
            special_terms="1. 체험용 샘플 임대차 계약입니다.\n2. 자연 마모에 의한 시설 고장은 임대인이 무상 수리합니다.",
            status="ACTIVE",
        ).save(action="demo_contract_seeded", app_source="rent3_portal")
        for delta in (-2, -1):
            py, pm = _ym_shift(today.year, today.month, delta)
            ym = f"{py:04d}-{pm:02d}"
            Pay(
                branch=br,
                id_building=bldg.id,
                id_room=r201.id,
                room_no="201",
                id_contract=ct201.id,
                id_tenant=t201.id,
                payer_name=t201.name,
                billing_month=ym,
                paid_date=f"{ym}-05",
                rent_amount=450_000,
                maintenance_amount=60_000,
                vat_amount=0,
                total_amount=510_000,
                payment_kind="MONTHLY_RENT",
                method="TRANSFER",
                idempotency_key=f"demo:{ct201.id}:{ym}",
                status="ACTIVE",
            ).save(action="demo_pay_seeded", app_source="rent3_portal")
        try:
            contract_pdf.ensure_contract_pdf(ct201.id)
        except Exception:
            pass

    # 301호 (체험용 공실 공개 매물 1개 — 빈집 찾기 · 1클릭 스마트 계약 체험용)
    r301 = Room.get(r301_id)
    if r301 is None:
        r301 = Room(
            id=r301_id,
            branch=br,
            id_building=bldg.id,
            building_name=bldg.building_name,
            room_no="301",
            name="301호 (체험용 공실)",
            floor=3,
            total_floors=4,
            area_sqm=24.0,
            direction="남향",
            room_category="주거용 원룸",
            doorlock_pwd="3010*",
            option_list=list(opts_list),
            listing_spec=dict(default_spec),
            deposit=5_000_000,
            monthly_rent=480_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            available_from="즉시입주",
            status_description="채광 좋은 남향 풀옵션 원룸 (무료 체험용 샘플 매물)",
            is_published=True,
        ).save(action="demo_room_seeded", app_source="rent3_portal")
        spec_terms = "\n".join(listing_pdf.build_special_terms_from_spec(default_spec, cleaning_fee=70_000))
        r301.upsert_listing_draft_contract(
            deposit=5_000_000,
            monthly_rent=480_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            pay_timing="후불",
            option_snapshot=opts_list,
            special_terms=spec_terms,
            app_source="rent3_portal",
        )
        r301.save(action="demo_room_draft_linked", app_source="rent3_portal")
        try:
            listing_pdf.save_listing_pdf(r301, building=bldg, lessor=lessor)
        except Exception:
            pass
    elif r301.active_contract_id or not r301.is_published:
        from .cosign import CoSignSession
        has_live = any(
            s.branch == br and s.room_no == "301" and s.status == "IN_PROGRESS"
            for s in CoSignSession.all()
        )
        if not has_live:
            r301.active_contract_id = ""
            r301.id_tenant = ""
            r301.is_published = True
            r301.available_from = "즉시입주"
            spec_terms = "\n".join(listing_pdf.build_special_terms_from_spec(default_spec, cleaning_fee=70_000))
            r301.upsert_listing_draft_contract(
                deposit=5_000_000,
                monthly_rent=480_000,
                maintenance_fee=60_000,
                cleaning_fee=70_000,
                pay_timing="후불",
                option_snapshot=opts_list,
                special_terms=spec_terms,
                app_source="rent3_portal",
            )
            r301.save(action="demo_room_301_reopened", app_source="rent3_portal")

    return lessor, t201
