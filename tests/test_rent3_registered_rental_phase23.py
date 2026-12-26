"""
tests/test_rent3_registered_rental_phase23.py — 주택임대사업자(등록 민간임대주택) 2·3단계 검증.

 4) 임대보증금 보증: 최우선변제금 이하 → 임차인 미가입 동의(전자서명, 계약서 PDF 별첨) / 초과 → 가입 증권 등록·만료 알림
 5) 표준임대차계약서(별지 제24호) 확인 항목(선순위 담보권·체납·부기등기)이 계약서 PDF에 자동 기재
 6) 세무: 등록 호실(필요경비율 60%·기본공제 400만)과 미등록 호실(50%·200만) 구분 + 임대의무기간 트래커
"""
import os
import re
import shutil
import sys
import tempfile
import unittest
from datetime import timedelta

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
os.environ.setdefault("BASS_SEED_PASSWORD", "seed-test-pw")

from fastapi.testclient import TestClient

from core.gateway import create_gateway
from apps.rent_dist._rent3_core import (
    Building,
    Contract,
    Lessor,
    Pay,
    Room,
    contract_pdf,
    ensure_pool_seeded,
    use_pool_dir,
)
from apps.rent_dist._rent3_core import notifications as notif_mod
from apps.rent_dist._rent3_core import registered_rental as rr
from apps.rent_dist._rent3_core.authz import lessor_token
from apps.rent_dist._rent3_core.models import date_today

# 1x1 PNG (자필 서명 대용)
SIG_PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)


def _pages(pdf: bytes) -> int:
    return len(re.findall(rb"/Type\s*/Page(?![s\w])", pdf))


class TestRegisteredRentalPhase23(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_pool = tempfile.mkdtemp(prefix="rent3_rr23_test_")
        cls._prev_pool_dir = os.environ.get("RENT3_POOL_DIR")
        os.environ["RENT3_ADMIN_PROXY_STRICT"] = "0"
        use_pool_dir(cls.temp_pool)
        ensure_pool_seeded(force=True)
        cls.app = create_gateway(apps_root=os.path.join(ROOT, "apps"), db_path=":memory:")
        cls.client = TestClient(cls.app)

    @classmethod
    def tearDownClass(cls):
        if cls._prev_pool_dir:
            use_pool_dir(cls._prev_pool_dir)
        else:
            os.environ.pop("RENT3_POOL_DIR", None)
        os.environ.pop("RENT3_ADMIN_PROXY_STRICT", None)
        if os.path.exists(cls.temp_pool):
            shutil.rmtree(cls.temp_pool, ignore_errors=True)

    # ── 공통 도우미 ────────────────────────────────────────────────
    def _hdr(self):
        lsr = Lessor.first(branch="main")
        return lsr, {"Authorization": f"Bearer {lessor_token(lsr)}"}

    def _edit_building(self, **extra):
        lsr, hdr = self._hdr()
        b = Building.first(branch="main")
        body = {
            "branch": "main",
            "building_name": b.building_name or "시크빌",
            "address": extra.pop("address", "서울 강남구 테스트로 1"),
            "is_registered_rental": True,
            "rental_reg_type": "SHORT_6Y",
            "rental_reg_number": "제2026-서울강남-0001호",
            "rental_obligation_start": "2026-01-01",
            "rental_obligation_end": "2032-01-01",
            "registered_rental_rooms": "996,997,998,999",
            "rental_region": "SEOUL",
            "rental_boki_registered": "Y",
        }
        body.update(extra)
        r = self.client.post("/api/rent3_lessor/building/edit", headers=hdr, json=body)
        self.assertEqual(r.status_code, 200, r.text)
        return lsr, hdr, Building.first(branch="main")

    def _contract(self, room_no, deposit, tenant="임차인", bldg=None, lsr=None):
        lsr = lsr or Lessor.first(branch="main")
        b = bldg or Building.first(branch="main")
        rm = Room.first(branch="main", room_no=room_no)
        if rm is None:
            rm = Room(
                branch="main", id_building=b.id, room_no=room_no, deposit=deposit, monthly_rent=400_000,
                maintenance_fee=50_000, is_published=False,
                registry_info={"owner_name": lsr.name, "mortgage_amount": 0, "seizure_or_trust": "없음", "verified_at": "2026-12-17"},
            ).save(action="test_rr23_room", app_source="test")
        ct = Contract(
            branch="main", id_building=b.id, id_room=rm.id, room_no=room_no, id_lessor=lsr.id, lessor_name=lsr.name,
            tenant_name=tenant, tenant_phone="010-0000-0000", deposit=deposit, monthly_rent=400_000, maintenance_fee=50_000,
            contract_date="2026-12-17", move_in_date="2026-12-20", expiry_date="2027-12-20", status="ACTIVE",
        )
        self.assertTrue(rr.apply_renthome_requirement(ct, room=rm, bldg=b))
        ct.save(action="test_rr23_ct", app_source="test")
        return rm, Contract.get(ct.id)

    def _row(self, dash_json, ct_id):
        return next((x for x in dash_json.get("registered_contracts", []) if x["contract_id"] == ct_id), None)

    # ── 지역·한도 ─────────────────────────────────────────────────
    def test_region_inference_and_limits(self):
        self.assertEqual(rr.infer_region("서울 강남구")[0], "SEOUL")
        self.assertEqual(rr.infer_region("경기도 수원시 팔달구")[0], "OVERCROWDED")
        self.assertEqual(rr.infer_region("부산 해운대구")[0], "METRO")
        self.assertEqual(rr.infer_region("충남 천안시")[0], "OTHER")
        # 일부만 과밀억제권역인 곳은 낮은 한도로 보수적으로 추정하고 확인 안내를 준다
        code, note = rr.infer_region("인천 서구 가정동")
        self.assertEqual(code, "OTHER")
        self.assertIn("확정할 수 없어", note)
        self.assertEqual(rr.PRIORITY_REPAYMENT_LIMITS, {"SEOUL": 55_000_000, "OVERCROWDED": 48_000_000, "METRO": 28_000_000, "OTHER": 25_000_000})

        b = Building(branch="zz", address="인천 서구")
        self.assertFalse(rr.resolve_region(b)["confirmed"])
        b.rental_region = "OVERCROWDED"
        reg = rr.resolve_region(b)
        self.assertTrue(reg["confirmed"])
        self.assertEqual(reg["limit"], 48_000_000)

    # ── 4) 최우선변제금 이하: 미가입 동의 + 계약서 별첨 ──────────────────
    def test_guarantee_waiver_consent_pdf_and_deposit_increase(self):
        lsr, hdr, b = self._edit_building()
        rm, ct = self._contract("996", 40_000_000, tenant="동의임차인", bldg=b, lsr=lsr)
        self.assertTrue(ct.is_registered_rental)
        self.assertEqual(ct.deposit_guarantee_status, "PENDING")
        self.assertEqual(ct.deposit_guarantee_limit, 55_000_000)

        a = rr.guarantee_assessment(ct, b)
        self.assertEqual(a["action"], "SIGN_CONSENT")
        self.assertTrue(a["under_limit"])
        self.assertTrue(a["region"]["confirmed"])

        d = self.client.get("/api/rent3_lessor/dashboard?branch=main", headers=hdr)
        self.assertEqual(d.status_code, 200)
        row = self._row(d.json(), ct.id)
        self.assertIsNotNone(row)
        self.assertEqual(row["guarantee"]["action"], "SIGN_CONSENT")
        self.assertTrue(row["needs_action"])
        self.assertIsNotNone(d.json().get("obligation_tracker"))
        self.assertTrue(any(g["code"] == "SEOUL" for g in d.json().get("guarantee_regions", [])))

        pages_before = _pages(contract_pdf.build_contract_pdf(ct))

        url = f"/api/rent3_lessor/contracts/{ct.id}/deposit-guarantee/consent"
        r_nosig = self.client.post(url, headers=hdr, json={"branch": "main", "method": "E_SIGN", "signature_image": ""})
        self.assertEqual(r_nosig.status_code, 400, r_nosig.text)
        r_paper = self.client.post(url, headers=hdr, json={"branch": "main", "method": "PAPER", "memo": ""})
        self.assertEqual(r_paper.status_code, 400, r_paper.text)
        self.assertEqual(Contract.get(ct.id).deposit_guarantee_status, "PENDING")

        r_ok = self.client.post(url, headers=hdr, json={"branch": "main", "method": "E_SIGN", "signature_image": SIG_PNG})
        self.assertEqual(r_ok.status_code, 200, r_ok.text)
        ct2 = Contract.get(ct.id)
        self.assertEqual(ct2.deposit_guarantee_status, "WAIVED_CONSENT")
        self.assertEqual(ct2.deposit_guarantee_consent_by, "동의임차인")
        self.assertEqual(len(ct2.deposit_guarantee_consent_sha256), 64)
        self.assertEqual(rr.guarantee_assessment(ct2, b)["action"], "NONE")
        # 별첨 동의서 1페이지가 추가된다
        self.assertEqual(_pages(contract_pdf.build_contract_pdf(ct2)), pages_before + 1)

        d2 = self.client.get("/api/rent3_lessor/dashboard?branch=main", headers=hdr)
        self.assertEqual(self._row(d2.json(), ct.id)["guarantee"]["action"], "NONE")

        # 보증금이 최우선변제금을 넘도록 올리면 이전 동의는 효력을 잃고 가입이 필요해진다
        ct2.deposit = 60_000_000
        rr.attach_registered_info(ct2, b)
        ct2.save(action="test_rr23_deposit_up", app_source="test")
        ct3 = Contract.get(ct.id)
        self.assertEqual(ct3.deposit_guarantee_status, "PENDING")
        self.assertEqual(ct3.deposit_guarantee_consent_signature, "")
        self.assertIn("효력을 잃음", ct3.deposit_guarantee_consent_memo)
        self.assertEqual(rr.guarantee_assessment(ct3, b)["action"], "ENROLL")
        r_late = self.client.post(url, headers=hdr, json={"branch": "main", "method": "E_SIGN", "signature_image": SIG_PNG})
        self.assertEqual(r_late.status_code, 400, r_late.text)
        self.assertIn("최우선변제금", r_late.text)

    # ── 4) 초과: 가입 증권 등록 · 만료 알림 ─────────────────────────────
    def test_guarantee_enrollment_renewal_alert_and_notification(self):
        lsr, hdr, b = self._edit_building()
        rm, ct = self._contract("997", 60_000_000, tenant="가입임차인", bldg=b, lsr=lsr)
        a = rr.guarantee_assessment(ct, b)
        self.assertEqual(a["action"], "ENROLL")
        self.assertFalse(a["under_limit"])
        self.assertIn("75%", a["guide"])
        self.assertIn("25%", a["guide"])

        url = f"/api/rent3_lessor/contracts/{ct.id}/deposit-guarantee/enroll"
        today = date_today()
        base = {"branch": "main", "insurer": "주택도시보증공사(HUG)", "policy_no": "HUG-2026-0001", "coverage_amount": 60_000_000,
                "start": today.isoformat(), "end": (today + timedelta(days=30)).isoformat()}
        self.assertEqual(self.client.post(url, headers=hdr, json={**base, "policy_no": ""}).status_code, 400)
        self.assertEqual(self.client.post(url, headers=hdr, json={**base, "end": "2020-01-01"}).status_code, 400)
        self.assertEqual(self.client.post(url, headers=hdr, json={**base, "end": ""}).status_code, 400)

        r_ok = self.client.post(url, headers=hdr, json=base)
        self.assertEqual(r_ok.status_code, 200, r_ok.text)
        ct2 = Contract.get(ct.id)
        self.assertEqual(ct2.deposit_guarantee_status, "ENROLLED")
        self.assertEqual(ct2.deposit_guarantee_policy_no, "HUG-2026-0001")

        # 만료 30일 전 → 재가입 알림(대시보드 + 알림 센터)
        a2 = rr.guarantee_assessment(ct2, b)
        self.assertEqual(a2["action"], "RENEW")
        self.assertEqual(a2["days_left"], 30)
        nf = notif_mod.summary("lessor", lsr, key=f"lessor:{lsr.id}", use_cache=False)
        self.assertTrue(any(str(it.get("kind", "")).startswith(f"guarantee:{ct.id}") for it in nf.get("items", [])), nf)

        # 보증기간이 지나면 EXPIRED
        ct2.deposit_guarantee_end = (today - timedelta(days=5)).isoformat()
        ct2.save(action="test_rr23_expired", app_source="test")
        self.assertEqual(rr.guarantee_assessment(Contract.get(ct.id), b)["action"], "EXPIRED")

        # 재가입 등록 → 조치 해소
        r_re = self.client.post(url, headers=hdr, json={**base, "policy_no": "HUG-2027-0002", "end": (today + timedelta(days=365)).isoformat()})
        self.assertEqual(r_re.status_code, 200, r_re.text)
        self.assertEqual(rr.guarantee_assessment(Contract.get(ct.id), b)["action"], "NONE")

        # 기타 사유 면제는 사유가 필요하다
        rm2, ct_o = self._contract("998", 60_000_000, tenant="기타면제", bldg=b, lsr=lsr)
        url_o = f"/api/rent3_lessor/contracts/{ct_o.id}/deposit-guarantee/waive-other"
        self.assertEqual(self.client.post(url_o, headers=hdr, json={"branch": "main", "reason": "x"}).status_code, 400)
        self.assertEqual(self.client.post(url_o, headers=hdr, json={"branch": "main", "reason": "선순위 담보권+보증금이 주택가격 60% 미만"}).status_code, 200)
        self.assertEqual(Contract.get(ct_o.id).deposit_guarantee_status, "WAIVED_OTHER")

    # ── 5) 표준임대차계약서 확인 항목 ───────────────────────────────────
    def test_disclosure_and_standard_form_rows(self):
        lsr, hdr, b = self._edit_building()
        rm, ct = self._contract("999", 30_000_000, tenant="권리관계", bldg=b, lsr=lsr)

        # 입력 전: 등기 확인값(근저당 0원·압류 없음)으로 선순위 담보권 '없음' 추정, 체납은 미확인
        d0 = rr.derive_disclosure(ct, b)
        self.assertEqual(d0["senior_lien"], "NONE")
        self.assertEqual(d0["source"], "등기부 확인값")
        self.assertEqual(d0["tax_arrears"], "")
        self.assertFalse(d0["confirmed"])

        url = f"/api/rent3_lessor/contracts/{ct.id}/rental-disclosure"
        self.assertEqual(self.client.post(url, headers=hdr, json={"branch": "main", "senior_lien": "", "tax_arrears": "NONE"}).status_code, 400)
        self.assertEqual(self.client.post(url, headers=hdr, json={"branch": "main", "senior_lien": "NONE", "tax_arrears": ""}).status_code, 400)
        r = self.client.post(url, headers=hdr, json={
            "branch": "main", "senior_lien": "EXISTS", "lien_type": "근저당권", "lien_amount": 30_000_000,
            "lien_date": "2025-03-02", "tax_arrears": "NONE",
        })
        self.assertEqual(r.status_code, 200, r.text)
        ct2 = Contract.get(ct.id)
        d1 = rr.derive_disclosure(ct2, b)
        self.assertTrue(d1["confirmed"])
        self.assertEqual(d1["lien_amount"], 30_000_000)

        rows = dict(rr.standard_form_rows(ct2, b))
        self.assertEqual(rows["임대사업자 등록번호"], "제2026-서울강남-0001호")
        self.assertIn("2026-01-01 ~ 2032-01-01", rows["임대의무기간"])
        self.assertEqual(rows["부기등기 여부"], "부기등기 완료")
        self.assertIn("[v] 있음", rows["선순위 담보권 등 권리관계"])
        self.assertIn("근저당권", rows["선순위 담보권 등 권리관계"])
        self.assertIn("[v] 없음", rows["국세·지방세 체납사실"])
        self.assertIn("75%", rows["보증수수료 분담"])
        self.assertIn("5%", rows["임대료 증액 제한"])

        pdf = contract_pdf.build_contract_pdf(ct2)
        self.assertTrue(pdf.startswith(b"%PDF"))
        # 미등록 호실(시드 201호)의 계약은 일반 계약서(별첨·확인 항목 없음)
        plain = Contract(branch="main", room_no="201", tenant_name="일반", deposit=1_000_000, status="ACTIVE")
        self.assertFalse(plain.is_registered_rental)
        self.assertEqual(_pages(contract_pdf.build_contract_pdf(plain)), 1)

    # ── 6) 임대의무기간 트래커 ─────────────────────────────────────────
    def test_obligation_tracker(self):
        today = date_today()
        self._edit_building(rental_obligation_start="2026-01-01", rental_obligation_end=(today + timedelta(days=90)).isoformat())
        t = rr.obligation_tracker("main", as_of=today)
        self.assertEqual(t["status"], "EXPIRING")
        self.assertEqual(t["days_left"], 90)
        self.assertEqual(t["auto_cancel_date"], (today + timedelta(days=90)).isoformat())
        self.assertFalse(t["end_estimated"])
        self.assertIn("D-90", t["label"])

        self._edit_building(rental_obligation_start="2026-01-01", rental_obligation_end=(today - timedelta(days=10)).isoformat())
        self.assertEqual(rr.obligation_tracker("main", as_of=today)["status"], "EXPIRED")

        # 만료일이 비어 있으면 유형으로 계산(10년 장기)
        self._edit_building(rental_reg_type="LONG_10Y", rental_obligation_start="2026-01-01", rental_obligation_end="")
        t3 = rr.obligation_tracker("main", as_of=today)
        self.assertEqual(t3["end"], "2036-01-01")
        self.assertTrue(t3["end_estimated"])
        self.assertEqual(t3["status"], "ACTIVE")

        # 날짜가 전혀 없으면 입력 안내
        self._edit_building(rental_obligation_start="", rental_obligation_end="")
        t4 = rr.obligation_tracker("main", as_of=today)
        self.assertFalse(t4["has_dates"])
        self.assertEqual(t4["status"], "UNSET")

        # 등록 해제하면 트래커·알림 대상에서 빠진다
        lsr, hdr = self._hdr()
        b = Building.first(branch="main")
        self.client.post("/api/rent3_lessor/building/edit", headers=hdr, json={
            "branch": "main", "building_name": b.building_name or "시크빌", "address": b.address or "서울", "is_registered_rental": False})
        self.assertIsNone(rr.obligation_tracker("main", as_of=today))

    # ── 6) 세무: 등록/미등록 호실 구분 ──────────────────────────────────
    def test_tax_registered_split(self):
        from apps.rent_dist._rent3_core import TaxAndCertificateService

        lsr, hdr, b = self._edit_building(registered_rental_rooms="996")
        b = Building.first(branch="main")
        b.vat_rooms, b.income_tax_rooms = [], []
        b.save(action="test_rr23_tax_scope", app_source="test")
        for room_no in ("996", "997"):
            if Room.first(branch="main", room_no=room_no) is None:
                Room(branch="main", id_building=b.id, room_no=room_no, deposit=1_000_000, monthly_rent=500_000).save(action="test_rr23_tax_room", app_source="test")

        def pay(room_no, month, amt, key):
            Pay(branch="main", room_no=room_no, payer_name="세무", billing_month=f"2031-{month:02d}", paid_date=f"2031-{month:02d}-10",
                rent_amount=amt, total_amount=amt, vat_amount=0, payment_kind="MONTHLY_RENT", idempotency_key=key,
                ).save(action="test_rr23_pay", app_source="test")

        for m in range(1, 13):
            pay("996", m, 1_000_000, f"rr23:996:{m}")   # 등록 호실 연 1,200만
            pay("997", m, 500_000, f"rr23:997:{m}")     # 미등록 호실 연 600만

        fin = TaxAndCertificateService.branch_financial_summary("main", 2031)
        self.assertTrue(fin["has_registered_rental"])
        self.assertEqual(fin["housing_revenue"], 18_000_000)
        self.assertEqual(fin["housing_registered_revenue"], 12_000_000)
        self.assertEqual(fin["housing_unregistered_revenue"], 6_000_000)
        self.assertTrue(fin["housing_separate_eligible"])
        self.assertEqual(fin["housing_registered_taxable"], 800_000)      # 1,200만×40% − 400만
        self.assertEqual(fin["housing_unregistered_taxable"], 1_000_000)  # 600만×50% − 200만
        self.assertEqual(fin["housing_taxable_mixed"], 1_800_000)
        self.assertEqual(fin["housing_separate_tax_mixed"], 277_200)      # 180만 × 15.4%
        self.assertEqual(fin["estimated_separate_tax"], 277_200)
        # 기존 비교용 값(전부 미등록 가정)은 그대로 유지된다
        self.assertEqual(fin["housing_separate_tax_general"], 1_078_000)

        # 등록 해제 시에는 일반(50%·200만) 계산과 같아진다
        b2 = Building.first(branch="main")
        b2.is_registered_rental = False
        b2.save(action="test_rr23_unreg", app_source="test")
        fin2 = TaxAndCertificateService.branch_financial_summary("main", 2031)
        self.assertFalse(fin2["has_registered_rental"])
        self.assertEqual(fin2["estimated_separate_tax"], fin2["housing_separate_tax_general"])

        csv_text = TaxAndCertificateService.export_annual_tax_csv("main", 2031)
        self.assertIn("분리과세", csv_text)

    # ── 권한·검증 ──────────────────────────────────────────────────
    def test_branch_guard_and_non_registered_contract(self):
        lsr, hdr, b = self._edit_building()
        rm, ct = self._contract("996", 20_000_000, tenant="가드", bldg=b, lsr=lsr)
        r = self.client.post(f"/api/rent3_lessor/contracts/{ct.id}/deposit-guarantee/consent", headers=hdr,
                             json={"branch": "other_branch", "method": "E_SIGN", "signature_image": SIG_PNG})
        self.assertIn(r.status_code, (400, 403), r.text)
        self.assertEqual(Contract.get(ct.id).deposit_guarantee_status, "PENDING")

        # 등록 호실이 아닌 계약은 처리할 수 없다
        other = Contract(branch="main", room_no="201", tenant_name="일반", deposit=1_000_000, status="ACTIVE").save(action="test_rr23_plain", app_source="test")
        r2 = self.client.post(f"/api/rent3_lessor/contracts/{other.id}/deposit-guarantee/enroll", headers=hdr,
                              json={"branch": "main", "insurer": "HUG", "policy_no": "ABC-1", "end": "2030-01-01"})
        self.assertEqual(r2.status_code, 400, r2.text)
        self.assertIn("등록 민간임대주택", r2.text)

        # 건물 설정 값 검증
        bad = self.client.post("/api/rent3_lessor/building/edit", headers=hdr,
                               json={"branch": "main", "building_name": "시크빌", "rental_region": "MARS"})
        self.assertEqual(bad.status_code, 400, bad.text)
        bad2 = self.client.post("/api/rent3_lessor/building/edit", headers=hdr,
                                json={"branch": "main", "building_name": "시크빌", "rental_boki_registered": "X"})
        self.assertEqual(bad2.status_code, 400, bad2.text)

    # ── 프런트엔드 훅 ───────────────────────────────────────────────
    def test_frontend_hooks(self):
        fe = os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend")

        def rd(name):
            with open(os.path.join(fe, name), encoding="utf-8") as f:
                return f.read()

        ledger, rooms, tax = rd("ledger.js"), rd("rooms.js"), rd("tax.js")
        for needle in ("registeredContractsCard", "obligationTrackerCard", "btn-gr-consent", "btn-gr-enroll", "btn-gr-disc",
                       "/deposit-guarantee/consent", "/deposit-guarantee/enroll", "/rental-disclosure", "R3SigPad"):
            self.assertIn(needle, ledger, needle)
        for needle in ("bdRegRegion", "bdRegBoki", "rental_region", "rental_boki_registered"):
            self.assertIn(needle, rooms, needle)
        self.assertIn("housing_separate_tax_mixed", tax)
        r = self.client.get("/rent3_lessor/")
        self.assertEqual(r.status_code, 200)
        for v in ("ledger.js?v=20261225a", "rooms.js?v=20261225a", "tax.js?v=20261226a"):
            self.assertIn(v, r.text)

    def test_registered_cards_move_to_quick_menu_modals(self):
        """등록 임대주택 카드·의무기간 트래커는 수납 현황이 아닌 퀵 메뉴 모달에서 처리한다."""
        fe = os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend")
        rd = lambda n: open(os.path.join(fe, n), encoding="utf-8").read()
        core, app, ledger = rd("core.js"), rd("app.js"), rd("ledger.js")
        for needle in ('id: "btnRegContracts"', 'id: "btnObligation"'):
            self.assertIn(needle, core, needle)
        for needle in ('bind("btnRegContracts"', 'bind("btnObligation"'):
            self.assertIn(needle, app, needle)
        for needle in ("showRegisteredContractsModal", "showObligationModal", "registeredBlocks"):
            self.assertIn(needle, ledger, needle)
        # 수납 현황 본문에는 카드 전체가 아니라 조치 필요 배너만 남는다
        self.assertNotIn("${regContractsHtml}", ledger)
        self.assertNotIn("${obligationHtml}", ledger)
        self.assertIn("${regBannerHtml}", ledger)

    def test_files_frontend_prompts_login_on_401(self):
        """files 화면도 photos 와 같이 미로그인(401)이면 로그인 창을 띄운다."""
        fe = os.path.join(ROOT, "apps", "files", "frontend")
        rd = lambda *p: open(os.path.join(fe, *p), encoding="utf-8").read()
        auth, api = rd("js", "auth_compat.js"), rd("js", "api.js")
        self.assertIn("promptLogin", auth)
        self.assertIn("filesLoginModal", auth)
        self.assertNotIn("photosLogin", auth)
        self.assertIn("handleUnauthorized", api)
        self.assertIn("promptLogin", api)

    def test_bridge_forward_passes_media_cookie_as_authorization(self):
        """img/video 요청(쿠키만 있음)도 브릿지로 중계될 때 인증이 따라가야 한다."""
        for app in ("photos", "files"):
            src = open(os.path.join(ROOT, "apps", app, "backend", "services", "pc_bridge.py"), encoding="utf-8").read()
            self.assertIn('request.cookies.get("bass_media_token")', src, app)
            self.assertIn('fwd_headers["authorization"]', src, app)


if __name__ == "__main__":
    unittest.main()
