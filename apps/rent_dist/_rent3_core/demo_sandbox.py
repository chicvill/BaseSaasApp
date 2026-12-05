"""
apps/rent_dist/_rent3_core/demo_sandbox.py — 회원가입 없는 포털 무료 체험용 격리 샌드박스(branch='demo').

실제 운영 건물(main, sinbi, sunho 등)과 완전히 분리된 '샘플빌 (체험용)' 건물·임대인·호실 3개·계약·수납 샘플을
멱등적으로 생성하거나 초기화한다.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Tuple

from .models import Building, Contract, Lessor, Pay, Room, Tenant, date_today
from . import contract_pdf, franchise as fr, listing_pdf, passwords as pwd

DEMO_BRANCH = "demo"
DEMO_BLDG_ID = "bldg_demo"
DEMO_LESSOR_ID = "lessor_demo"
DEMO_TENANT_201_ID = "tenant_demo_201"
DEMO_TENANT_202_ID = "tenant_demo_202"
DEMO_TENANT_NEW_ID = "tenant_demo_new"
DEMO_ROOM_201_ID = "room_demo_201"
DEMO_ROOM_202_ID = "room_demo_202"
DEMO_ROOM_301_ID = "room_demo_301"
DEMO_ROOM_302_ID = "room_demo_302"
DEMO_CT_201_ID = "ct_demo_201"
DEMO_CT_202_ID = "ct_demo_202"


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


def ensure_demo_sandbox(reset: bool = False) -> Tuple[Lessor, Tenant]:
    """체험용 '샘플빌'(branch='demo') 데이터를 멱등적으로 준비한다. reset=True면 체험 데이터를 초기 상태로 리셋한다."""
    if reset:
        for p in list(Pay.find(branch=DEMO_BRANCH)):
            p.delete(action="demo_reset", app_source="rent3_portal")
        for c in list(Contract.find(branch=DEMO_BRANCH)):
            c.delete(action="demo_reset", app_source="rent3_portal")
        for r in list(Room.find(branch=DEMO_BRANCH)):
            r.delete(action="demo_reset", app_source="rent3_portal")
        for t in list(Tenant.find(branch=DEMO_BRANCH)):
            t.delete(action="demo_reset", app_source="rent3_portal")

    today = date_today()
    y3, m3 = _ym_shift(today.year, today.month, -3)
    move_in_201 = f"{y3:04d}-{m3:02d}-05"
    exp_201 = f"{y3 + 1:04d}-{m3:02d}-04"

    exp_202_dt = today + timedelta(days=45)
    move_in_202 = f"{exp_202_dt.year - 1:04d}-{exp_202_dt.month:02d}-{min(exp_202_dt.day, 28):02d}"
    exp_202 = exp_202_dt.isoformat()

    lessor = Lessor.get(DEMO_LESSOR_ID)
    if lessor is None:
        lessor = Lessor(
            id=DEMO_LESSOR_ID,
            username="demo_lessor",
            password=pwd.hash_password("demo1234!"),
            name="김체험",
            phone="010-0000-1000",
            account_number="농협 302-0000-1000-00",
            business_number="123-45-67890",
            email="demo_lessor@example.com",
            branch=DEMO_BRANCH,
            app_fee=0,
            app_fee_status="PAID",
            status="ACTIVE",
            room_limit=10,
            identity=_demo_identity("김체험", "010-0000-1000", "750101"),
        ).save(action="demo_lessor_seeded", app_source="rent3_portal")
    elif not (lessor.identity and lessor.identity.get("verified")):
        lessor.identity = _demo_identity(lessor.name, lessor.phone, "750101")
        lessor.save(action="demo_lessor_identity_seeded", app_source="rent3_portal")

    bldg = Building.get(DEMO_BLDG_ID)
    if bldg is None:
        bldg = Building(
            id=DEMO_BLDG_ID,
            branch=DEMO_BRANCH,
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

    t201 = Tenant.get(DEMO_TENANT_201_ID)
    if t201 is None:
        t201 = Tenant(
            id=DEMO_TENANT_201_ID,
            name="이체험",
            phone="010-0000-2010",
            email="demo_tenant@example.com",
            password=pwd.hash_password("demo1234!"),
            branch=DEMO_BRANCH,
            id_building=bldg.id,
            current_room_id=DEMO_ROOM_201_ID,
            room_no="201",
            doorlock_pwd="2010*",
            car_number="12가 3456",
            status="ACTIVE",
            identity=_demo_identity("이체험", "010-0000-2010", "920315"),
        ).save(action="demo_tenant_seeded", app_source="rent3_portal")
    elif not (t201.identity and t201.identity.get("verified")):
        t201.identity = _demo_identity(t201.name, t201.phone, "920315")
        t201.save(action="demo_tenant_identity_seeded", app_source="rent3_portal")

    t202 = Tenant.get(DEMO_TENANT_202_ID)
    if t202 is None:
        t202 = Tenant(
            id=DEMO_TENANT_202_ID,
            name="박체험",
            phone="010-0000-2020",
            email="demo_tenant2@example.com",
            password=pwd.hash_password("demo1234!"),
            branch=DEMO_BRANCH,
            id_building=bldg.id,
            current_room_id=DEMO_ROOM_202_ID,
            room_no="202",
            doorlock_pwd="2020*",
            status="ACTIVE",
            identity=_demo_identity("박체험", "010-0000-2020", "940820"),
        ).save(action="demo_tenant_seeded", app_source="rent3_portal")
    elif not (t202.identity and t202.identity.get("verified")):
        t202.identity = _demo_identity(t202.name, t202.phone, "940820")
        t202.save(action="demo_tenant_identity_seeded", app_source="rent3_portal")

    t_new = Tenant.get(DEMO_TENANT_NEW_ID)
    if t_new is None:
        t_new = Tenant(
            id=DEMO_TENANT_NEW_ID,
            name="최체험",
            phone="010-0000-2030",
            email="demo_tenant_new@example.com",
            password=pwd.hash_password("demo1234!"),
            branch=DEMO_BRANCH,
            id_building=bldg.id,
            status="PROSPECT",
            identity=_demo_identity("최체험", "010-0000-2030", "960510"),
        ).save(action="demo_tenant_seeded", app_source="rent3_portal")
    elif not (t_new.identity and t_new.identity.get("verified")):
        t_new.identity = _demo_identity(t_new.name, t_new.phone, "960510")
        t_new.save(action="demo_tenant_identity_seeded", app_source="rent3_portal")

    # 201호 (입주 중 — 최근 2개월 완납 + 당월 미납 샘플)
    r201 = Room.get(DEMO_ROOM_201_ID)
    if r201 is None:
        r201 = Room(
            id=DEMO_ROOM_201_ID,
            branch=DEMO_BRANCH,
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
            active_contract_id=DEMO_CT_201_ID,
            doorlock_pwd="2010*",
            option_list=list(opts_list),
            listing_spec=dict(default_spec),
            deposit=5_000_000,
            monthly_rent=450_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            is_published=False,
        ).save(action="demo_room_seeded", app_source="rent3_portal")

    ct201 = Contract.get(DEMO_CT_201_ID)
    if ct201 is None:
        ct201 = Contract(
            id=DEMO_CT_201_ID,
            branch=DEMO_BRANCH,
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
        # 2개월 납부 샘플 기록 (가장 최근 1개월은 미납으로 남겨 수납 체험 가능)
        for delta in (-2, -1):
            py, pm = _ym_shift(today.year, today.month, delta)
            ym = f"{py:04d}-{pm:02d}"
            Pay(
                branch=DEMO_BRANCH,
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

    # 202호 (입주 중 — 만기 D-45 통보 구간 체험용)
    r202 = Room.get(DEMO_ROOM_202_ID)
    if r202 is None:
        r202 = Room(
            id=DEMO_ROOM_202_ID,
            branch=DEMO_BRANCH,
            id_building=bldg.id,
            building_name=bldg.building_name,
            room_no="202",
            name="202호",
            floor=2,
            total_floors=4,
            area_sqm=26.5,
            direction="남동향",
            room_category="주거용 원룸",
            id_tenant=t202.id,
            active_contract_id=DEMO_CT_202_ID,
            doorlock_pwd="2020*",
            option_list=list(opts_list),
            listing_spec=dict(default_spec),
            deposit=10_000_000,
            monthly_rent=550_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            is_published=False,
        ).save(action="demo_room_seeded", app_source="rent3_portal")

    ct202 = Contract.get(DEMO_CT_202_ID)
    if ct202 is None:
        ct202 = Contract(
            id=DEMO_CT_202_ID,
            branch=DEMO_BRANCH,
            id_building=bldg.id,
            id_room=r202.id,
            room_no="202",
            id_tenant=t202.id,
            tenant_name=t202.name,
            tenant_phone=t202.phone,
            lease_type="월세",
            pay_timing="후불",
            deposit=10_000_000,
            contract_deposit=1_000_000,
            monthly_rent=550_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            contract_date=move_in_202,
            move_in_date=move_in_202,
            expiry_date=exp_202,
            option_snapshot=list(opts_list),
            special_terms="1. 체험용 샘플 임대차 계약(만기 통보 구간)입니다.",
            status="ACTIVE",
        ).save(action="demo_contract_seeded", app_source="rent3_portal")

    # 301호 (공실 공개 매물 — 빈집 찾기 · 스마트 계약 체험용)
    r301 = Room.get(DEMO_ROOM_301_ID)
    if r301 is None:
        r301 = Room(
            id=DEMO_ROOM_301_ID,
            branch=DEMO_BRANCH,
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
        # 이전 체험에서 301호 계약이 체결되어 공실이 아니게 된 경우, 진행 중인 계약방이 없으면 다음 체험자를 위해 공실 공개 매물로 자동 복구한다.
        from .cosign import CoSignSession
        has_live_session = any(
            s.branch == DEMO_BRANCH and s.room_no == "301" and s.status == "IN_PROGRESS"
            for s in CoSignSession.all()
        )
        if not has_live_session:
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

    # 302호 (공실 공개 매물 2 — 넓은 채광 원룸, 임차인 매물 선택 체험용)
    r302 = Room.get(DEMO_ROOM_302_ID)
    if r302 is None:
        r302 = Room(
            id=DEMO_ROOM_302_ID,
            branch=DEMO_BRANCH,
            id_building=bldg.id,
            building_name=bldg.building_name,
            room_no="302",
            name="302호 (체험용 공실 · 넓은형)",
            floor=3,
            total_floors=4,
            area_sqm=29.5,
            direction="남동향",
            room_category="주거용 원룸",
            doorlock_pwd="3020*",
            option_list=list(opts_list),
            listing_spec=dict(default_spec),
            deposit=10_000_000,
            monthly_rent=580_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            available_from="즉시입주",
            status_description="여유 있는 남동향 풀옵션 넓은 원룸 (무료 체험용 샘플 매물)",
            is_published=True,
        ).save(action="demo_room_seeded", app_source="rent3_portal")
        spec_terms2 = "\n".join(listing_pdf.build_special_terms_from_spec(default_spec, cleaning_fee=70_000))
        r302.upsert_listing_draft_contract(
            deposit=10_000_000,
            monthly_rent=580_000,
            maintenance_fee=60_000,
            cleaning_fee=70_000,
            pay_timing="후불",
            option_snapshot=opts_list,
            special_terms=spec_terms2,
            app_source="rent3_portal",
        )
        r302.save(action="demo_room_draft_linked", app_source="rent3_portal")
        try:
            listing_pdf.save_listing_pdf(r302, building=bldg, lessor=lessor)
        except Exception:
            pass
    elif r302.active_contract_id or not r302.is_published:
        from .cosign import CoSignSession
        has_live_302 = any(
            s.branch == DEMO_BRANCH and s.room_no == "302" and s.status == "IN_PROGRESS"
            for s in CoSignSession.all()
        )
        if not has_live_302:
            r302.active_contract_id = ""
            r302.id_tenant = ""
            r302.is_published = True
            r302.available_from = "즉시입주"
            spec_terms2 = "\n".join(listing_pdf.build_special_terms_from_spec(default_spec, cleaning_fee=70_000))
            r302.upsert_listing_draft_contract(
                deposit=10_000_000,
                monthly_rent=580_000,
                maintenance_fee=60_000,
                cleaning_fee=70_000,
                pay_timing="후불",
                option_snapshot=opts_list,
                special_terms=spec_terms2,
                app_source="rent3_portal",
            )
            r302.save(action="demo_room_302_reopened", app_source="rent3_portal")

    # 이전 체험에서 실수로 실제 운영 건물(non-demo)에 생성된 체험 임차인 진행 중 계약방이 있으면 정리한다.
    from .cosign import CoSignSession
    for stray in list(CoSignSession.all()):
        if stray.branch != DEMO_BRANCH and stray.status in ("IN_PROGRESS", "PAUSED") and stray.id_tenant in (DEMO_TENANT_201_ID, DEMO_TENANT_202_ID, DEMO_TENANT_NEW_ID):
            stray.status = "CANCELLED"
            stray.cancel_reason = "체험 계정(demo) 전용 정리"
            stray.save(action="demo_stray_session_cancelled", app_source="rent3_portal")

    return lessor, t201


def demo_catalog() -> dict:
    """임차인 무료 체험 진입용: 샘플빌 공개 매물 목록 + 선택 가능한 체험 임차인 목록을 반환한다."""
    ensure_demo_sandbox(reset=False)
    bldg = Building.get(DEMO_BLDG_ID)
    listings = []
    for rid in (DEMO_ROOM_301_ID, DEMO_ROOM_302_ID):
        r = Room.get(rid)
        if not r or not r.is_published:
            continue
        spec = listing_pdf.normalize_listing_spec(r.listing_spec, r.option_list)
        opts = spec["options"] or [str(o.get("item", "")) for o in (r.option_list or []) if o.get("item")]
        listings.append({
            "id": r.id,
            "branch": r.branch,
            "building_name": bldg.building_name if bldg else "샘플빌 (체험용)",
            "address": bldg.address if bldg else "서울 강남구 역삼동 123-45",
            "room_no": r.room_no,
            "name": r.name or f"{r.room_no}호",
            "floor": r.floor,
            "total_floors": r.total_floors,
            "area_sqm": r.area_sqm,
            "direction": r.direction,
            "deposit": r.deposit,
            "monthly_rent": r.monthly_rent,
            "maintenance_fee": r.maintenance_fee,
            "available_from": r.available_from or "즉시입주",
            "status_description": r.status_description,
            "options": opts,
        })

    tenant_meta = [
        (DEMO_TENANT_NEW_ID, "예비 임차인 (미입주)", "처음 계약하는 예비 세입자 입장에서 스마트 전자계약을 체험합니다."),
        (DEMO_TENANT_201_ID, "샘플빌 201호 거주 중", "마이홈·월별 납부내역(미납 1개월)·A/S 접수·이사 계약을 체험합니다."),
        (DEMO_TENANT_202_ID, "샘플빌 202호 거주 중", "만기 D-45 통보 구간 임차인 입장에서 연장·이사 계약을 체험합니다."),
    ]
    tenants = []
    for tid, badge, desc in tenant_meta:
        t = Tenant.get(tid)
        if not t:
            continue
        tenants.append({
            "id": t.id,
            "name": t.name,
            "phone": t.phone,
            "room_no": t.room_no or "",
            "status": t.status,
            "badge": badge,
            "desc": desc,
        })
    return {"building_name": bldg.building_name if bldg else "샘플빌 (체험용)", "listings": listings, "tenants": tenants}
