"""
apps/equip_rent/_equip_core/seed.py — 데모 시드 (풀이 비어 있을 때 1회).

데모 계정 PIN 은 환경변수 EQUIP_SEED_PIN (기본 1234).
- 임대사: 한빛중기(123-45-67890), 대성크레인(220-81-12345)
- 건설사: 미래건설(301-86-55555) — 2개 현장에 장비 2대 투입 중 / 동해토건(412-81-77777)
"""
from __future__ import annotations

import os
import threading
from datetime import date, timedelta

from .auth import hash_pin
from .models import EquipContract, Equipment, LesseeCompany, LessorCompany, OperationLog, WorkSite

_LOCK = threading.Lock()


def seed_pin() -> str:
    return os.getenv("EQUIP_SEED_PIN", "1234")


def ensure_seeded() -> bool:
    with _LOCK:
        if LessorCompany.count() > 0:
            return False
        pin = hash_pin(seed_pin())
        today = date.today()
        far = (today + timedelta(days=400)).isoformat()
        hanbit = LessorCompany(biz_no="123-45-67890", company_name="한빛중기(주)", ceo_name="김한빛", address="경기도 화성시 동탄산단로 10",
                               tax_email="tax@hanbit-heavy.example", manager_name="이배차", manager_phone="010-1111-2222",
                               bank_account="기업은행 000-000000-00-000", pin_hash=pin).save()
        daesung = LessorCompany(biz_no="220-81-12345", company_name="대성크레인", ceo_name="박대성", address="인천광역시 서구 북항로 55",
                                tax_email="account@daesung-crane.example", manager_name="최현장", manager_phone="010-3333-4444",
                                pin_hash=pin).save()
        mirae = LesseeCompany(biz_no="301-86-55555", company_name="미래건설(주)", ceo_name="정미래", address="서울특별시 강남구 테헤란로 200",
                              tax_email="ap@mirae-const.example", manager_name="한공무", manager_phone="010-5555-6666", pin_hash=pin).save()
        LesseeCompany(biz_no="412-81-77777", company_name="동해토건", ceo_name="오동해", address="강원특별자치도 강릉시 경강로 300",
                      tax_email="tax@donghae.example", manager_name="윤소장", manager_phone="010-7777-8888", pin_hash=pin).save()

        def eq(lessor, etype, name, reg, spec, ton, region, year, rm, rd, ot, **kw):
            return Equipment(lessor_id=lessor.id, equipment_type=etype, equipment_name=name, reg_no=reg, model_spec=spec, tonnage=ton,
                             region=region, year_made=year, inspection_until=kw.pop("insp", far),
                             insurance_info={"provider": "건설기계공제조합", "policy_no": f"P-{reg[-4:]}", "valid_until": kw.pop("ins", far)},
                             registry={"owner_name": lessor.company_name, "lien": False, "seizure": False},
                             rate_monthly=rm, rate_daily=rd, overtime_rate_hr=ot, **kw).validate_fields().save()

        crane = eq(hanbit, "크레인", "25톤 카고크레인", "경기04바2580", "25톤 / 최대 붐 32m / 아웃트리거 포함", 25, "경기 화성", 2023, 8500000, 450000, 65000,
                   custom_clauses="우천·강풍(풍속 10m/s 이상) 시 안전 규정에 따라 작업을 중지하며 대기 기준은 상호 협의한다.")
        exc = eq(hanbit, "굴착기", "06W 휠굴착기", "경기06가1234", "0.6㎥ 버킷 / 휠타입 / 브레이커 장착 가능", 14, "경기 화성", 2022, 6200000, 350000, 45000)
        eq(hanbit, "지게차", "5톤 디젤 지게차", "경기03다4321", "5톤 / 마스트 4.5m", 5, "경기 평택", 2021, 2800000, 160000, 25000)
        eq(hanbit, "고소작업대", "시저형 고소작업대 12m", "경기09라5678", "작업높이 12m / 적재 320kg / 전동", 3, "경기 수원", 2024, 1900000, 110000, 18000,
           payment_guarantee_required=False)
        eq(daesung, "크레인", "50톤 하이드로크레인", "인천04마7777", "50톤 / 붐 42m / 지브 포함", 50, "인천 서구", 2020, 14500000, 780000, 110000)
        eq(daesung, "콘크리트펌프", "42m 콘크리트펌프카", "인천05바8888", "붐 42m / 토출량 150㎥/h", 30, "인천 서구", 2022, 0, 950000, 120000)
        eq(daesung, "굴착기", "30톤 크롤러굴착기", "인천06사9999", "1.3㎥ 버킷 / 크롤러", 30, "인천 남동", 2019, 9800000, 520000, 70000,
           status="MAINTENANCE")

        s1 = WorkSite(lessee_id=mirae.id, site_name="판교 제2테크노밸리 A동 신축", site_address="경기도 성남시 수정구 시흥동 293",
                      prime_contractor="경기주택도시공사", payment_guarantee_no="GB-2026-001122", guarantee_issuer="건설공제조합").save()
        s2 = WorkSite(lessee_id=mirae.id, site_name="동탄 물류센터 증축", site_address="경기도 화성시 동탄면 영천리 100",
                      prime_contractor="(주)동탄로지스", payment_guarantee_no="GB-2026-003344", guarantee_issuer="전문건설공제조합").save()

        first = today.replace(day=1)
        prev_first = (first - timedelta(days=1)).replace(day=1)
        c1 = EquipContract(lessor_id=hanbit.id, lessee_id=mirae.id, site_id=s1.id, equipment_id=crane.id, billing_unit="MONTHLY",
                           unit_rate=8500000, start_date=prev_first.isoformat(), end_date=(today + timedelta(days=90)).isoformat(),
                           overtime_rate_hr=65000, cost_terms=dict(crane.cost_terms), transport_fee=600000, payment_due_days=15,
                           delay_interest_pct=15.5, payment_guarantee_no=s1.payment_guarantee_no, status="ACTIVE",
                           delivered_at=prev_first.isoformat() + "T08:00:00",
                           standard_terms={"special": crane.custom_clauses, "note": "데모 시드 계약"}).validate_terms().save()
        c2 = EquipContract(lessor_id=hanbit.id, lessee_id=mirae.id, site_id=s2.id, equipment_id=exc.id, billing_unit="DAILY",
                           unit_rate=350000, start_date=prev_first.isoformat(), end_date=(today + timedelta(days=60)).isoformat(),
                           overtime_rate_hr=45000, cost_terms=dict(exc.cost_terms), payment_due_days=15, delay_interest_pct=15.5,
                           payment_guarantee_no=s2.payment_guarantee_no, status="ACTIVE",
                           delivered_at=prev_first.isoformat() + "T08:00:00",
                           standard_terms={"note": "데모 시드 계약"}).validate_terms().save()
        for e in (crane, exc):
            e.set_status("DEPLOYED").save()
        d = prev_first
        while d < today:
            if d.weekday() < 6:  # 월~토 가동
                rain = d.day % 11 == 0
                OperationLog(contract_id=c1.id, work_date=d.isoformat(), hours_worked=0 if rain else (10 if d.day % 5 == 0 else 8),
                             idle_reason="우천" if rain else "", operator_ok=True, site_mgr_ok=True).validate_fields(c1).save()
                OperationLog(contract_id=c2.id, work_date=d.isoformat(), hours_worked=0 if rain else (9 if d.day % 4 == 0 else 8),
                             idle_reason="우천" if rain else "", operator_ok=True, site_mgr_ok=True).validate_fields(c2).save()
            d += timedelta(days=1)
        return True
