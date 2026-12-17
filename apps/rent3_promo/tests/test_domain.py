"""
apps/rent3_promo/tests/test_domain.py — 임대차 안심 허브 도메인·AI·게이트웨이 통합 테스트.
"""
import base64
import os
import sys
import unittest
from unittest.mock import patch

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
os.environ.setdefault("BASS_SEED_PASSWORD", "seed-test-pw")

from fastapi.testclient import TestClient

from core.errors import DomainError
from core.gateway import create_gateway
from core.kernel import use_store
from apps.rent3_promo.backend import domain


SAMPLE_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
SAMPLE_DATA_URL = f"data:image/png;base64,{SAMPLE_PNG_B64}"


def _fake_analyze_safe(binary: bytes, mime: str, *, lessor_names, deposit: int, property_value: int):
    return {
        "status": "ok",
        "message": "",
        "extracted": {
            "document_type": "registry",
            "readable": True,
            "owner_name": "김임대",
            "owners": [{"name": "김임대", "share": "", "id_front": "800101"}],
            "property_address": "서울시 강남구 테헤란로 100",
            "mortgage_count": 1,
            "mortgage_total": 50_000_000,
            "seizure_or_trust": "없음",
            "viewed_at": "2026-12-15T10:00",
        },
        "risks": [{"level": "info", "code": "LTV_OK", "text": "양호한 담보 비율입니다."}],
        "plain_summary": "소유자는 김임대이며 압류·신탁은 없습니다.",
        "analyzed_at": "2026-12-15T10:00:00",
    }


class TestRent3PromoDomain(unittest.TestCase):
    def setUp(self):
        use_store(":memory:")
        domain.reset_rate_limit_for_test()
        domain.seed()

    def test_calc_renewal_5pct_variants(self):
        res = domain.calc_renewal_5pct(100_000_000, 600_000, conversion_rate_pct=4.5)
        self.assertEqual(res["option_proportional"]["deposit"], 105_000_000)
        self.assertEqual(res["option_proportional"]["monthly_rent"], 630_000)
        self.assertEqual(res["option_rent_only"]["deposit"], 100_000_000)
        # 보증금 500만 원 인상분 * 4.5% / 12 = 18,750 -> 630,000 + 18,750 = 648,750
        self.assertEqual(res["option_rent_only"]["monthly_rent"], 648_750)
        self.assertEqual(res["option_deposit_only"]["monthly_rent"], 600_000)
        # 월세 3만 원 인상분 * 12 / 4.5% = 8,000,000 -> 105,000,000 + 8,000,000 = 113,000,000
        self.assertEqual(res["option_deposit_only"]["deposit"], 113_000_000)

        res_dep_only = domain.calc_renewal_5pct(200_000_000, 0)
        self.assertEqual(res_dep_only["option_proportional"]["deposit"], 210_000_000)

        with self.assertRaises(DomainError):
            domain.calc_renewal_5pct(0, 0)

    def test_calc_jeonse_monthly_conversion(self):
        r1 = domain.calc_jeonse_monthly_conversion("deposit_to_rent", 12_000_000, rate_pct=4.5)
        self.assertEqual(r1["converted_won"], 45_000)
        r2 = domain.calc_jeonse_monthly_conversion("rent_to_deposit", 150_000, rate_pct=4.5)
        self.assertEqual(r2["converted_won"], 40_000_000)

        with self.assertRaises(DomainError):
            domain.calc_jeonse_monthly_conversion("invalid_mode", 10_000_000)

    def test_calc_rent_tax_credit(self):
        # 5,500만 이하 -> 17%
        t1 = domain.calc_rent_tax_credit(50_000_000, 600_000, months=12, is_homeless_head=True)
        self.assertTrue(t1["eligible"])
        self.assertEqual(t1["credit_rate_pct"], 17)
        self.assertEqual(t1["estimated_refund"], round(7_200_000 * 0.17))

        # 연 1,000만 원 한도 + 6,500만 -> 15%
        t2 = domain.calc_rent_tax_credit(65_000_000, 1_000_000, months=12, is_homeless_head=True)
        self.assertTrue(t2["eligible"])
        self.assertEqual(t2["recognized_rent"], 10_000_000)
        self.assertEqual(t2["credit_rate_pct"], 15)
        self.assertEqual(t2["estimated_refund"], 1_500_000)

        # 8,000만 초과 -> 제외
        t3 = domain.calc_rent_tax_credit(85_000_000, 600_000, months=12, is_homeless_head=True)
        self.assertFalse(t3["eligible"])
        self.assertEqual(t3["estimated_refund"], 0)

        # 유주택자 -> 제외
        t4 = domain.calc_rent_tax_credit(40_000_000, 600_000, months=12, is_homeless_head=False)
        self.assertFalse(t4["eligible"])

    def test_diagnose_registry_free_grades_and_rate_limit(self):
        with self.assertRaises(DomainError):
            domain.diagnose_registry_free(SAMPLE_DATA_URL, agreed_disclaimer=False)

        with patch("apps.rent_dist._rent3_core.registry_ai.analyze", side_effect=_fake_analyze_safe):
            res_safe = domain.diagnose_registry_free(
                SAMPLE_DATA_URL,
                deposit=100_000_000,
                property_value=300_000_000,
                lessor_name="김임대",
                agreed_disclaimer=True,
                client_key="1.2.3.4",
            )
            self.assertEqual(res_safe["grade"], "SAFE")
            self.assertEqual(res_safe["ltv_pct"], 50.0)

        def _fake_caution(*args, **kwargs):
            r = _fake_analyze_safe(*args, **kwargs)
            r["risks"] = [{"level": "caution", "code": "LTV_CAUTION", "text": "여유가 크지 않습니다."}]
            return r

        def _fake_danger(*args, **kwargs):
            r = _fake_analyze_safe(*args, **kwargs)
            r["risks"] = [{"level": "high", "code": "RESTRICTION", "text": "압류 등기가 있습니다."}]
            return r

        with patch("apps.rent_dist._rent3_core.registry_ai.analyze", side_effect=_fake_caution):
            res_caution = domain.diagnose_registry_free(
                SAMPLE_DATA_URL, deposit=100_000_000, property_value=200_000_000,
                agreed_disclaimer=True, client_key="5.6.7.8",
            )
            self.assertEqual(res_caution["grade"], "CAUTION")

        with patch("apps.rent_dist._rent3_core.registry_ai.analyze", side_effect=_fake_danger):
            res_danger = domain.diagnose_registry_free(
                SAMPLE_DATA_URL, deposit=100_000_000, property_value=200_000_000,
                agreed_disclaimer=True, client_key="5.6.7.9",
            )
            self.assertEqual(res_danger["grade"], "DANGER")

        # 시간당 제한 테스트 (limit=2 로 오버라이드)
        domain.reset_rate_limit_for_test()
        with patch.dict(os.environ, {"RENT3_PROMO_AI_HOURLY_LIMIT": "2"}), \
             patch("apps.rent_dist._rent3_core.registry_ai.analyze", side_effect=_fake_analyze_safe):
            r1 = domain.diagnose_registry_free(SAMPLE_DATA_URL, agreed_disclaimer=True, client_key="9.9.9.9")
            r2 = domain.diagnose_registry_free(SAMPLE_DATA_URL, agreed_disclaimer=True, client_key="9.9.9.9")
            self.assertEqual(r1["remaining_quota"], 1)
            self.assertEqual(r2["remaining_quota"], 0)
            with self.assertRaises(DomainError):
                domain.diagnose_registry_free(SAMPLE_DATA_URL, agreed_disclaimer=True, client_key="9.9.9.9")

    def test_diagnose_building_ledger_free(self):
        with self.assertRaises(DomainError):
            domain.diagnose_building_ledger_free(SAMPLE_DATA_URL, agreed_disclaimer=False)

        safe_raw = {
            "document_type": "building_ledger",
            "readable": True,
            "ledger_kind": "집합건축물대장(전유부)",
            "property_address": "서울시 강남구 역삼동 100",
            "ho_name": "403호",
            "is_violating_building": False,
            "main_use": "공동주택(다세대주택)",
            "unit_use": "다세대주택",
            "housing_type": "다세대주택",
            "exclusive_area_sqm": 33.058,
            "approval_date": "2020-05-10",
            "owner_name": "김임대",
        }
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": safe_raw, "message": ""}):
            res_safe = domain.diagnose_building_ledger_free(
                SAMPLE_DATA_URL, lessor_name="김임대", intended_use="residential",
                agreed_disclaimer=True, client_key="10.0.0.1",
            )
            self.assertEqual(res_safe["grade"], "SAFE")
            self.assertEqual(res_safe["extracted"]["exclusive_area_pyeong"], 10.0)

        violating_raw = dict(safe_raw, is_violating_building=True, violation_detail="무단 증축 12㎡")
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": violating_raw, "message": ""}):
            res_viol = domain.diagnose_building_ledger_free(
                SAMPLE_DATA_URL, agreed_disclaimer=True, client_key="10.0.0.2",
            )
            self.assertEqual(res_viol["grade"], "DANGER")
            self.assertTrue(any(r["code"] == "VIOLATING_BUILDING" for r in res_viol["risks"]))

        geunsaeng_raw = dict(safe_raw, main_use="제2종근린생활시설", unit_use="근린생활시설(사무소)", housing_type="근린생활시설")
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": geunsaeng_raw, "message": ""}):
            res_gs = domain.diagnose_building_ledger_free(
                SAMPLE_DATA_URL, intended_use="residential", agreed_disclaimer=True, client_key="10.0.0.3",
            )
            self.assertEqual(res_gs["grade"], "DANGER")
            self.assertTrue(any(r["code"] == "NON_RESIDENTIAL_USE" for r in res_gs["risks"]))

        dagagu_raw = dict(safe_raw, ledger_kind="일반건축물대장", main_use="단독주택(다가구주택)", unit_use="다가구주택", housing_type="다가구주택")
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": dagagu_raw, "message": ""}):
            res_dg = domain.diagnose_building_ledger_free(
                SAMPLE_DATA_URL, intended_use="residential", agreed_disclaimer=True, client_key="10.0.0.4",
            )
            self.assertEqual(res_dg["grade"], "CAUTION")
            self.assertTrue(any(r["code"] == "DAGAGU_WARNING" for r in res_dg["risks"]))

    def test_diagnose_land_ledger_and_error_diagnostics(self):
        land_safe_raw = {
            "document_type": "land_ledger",
            "readable": True,
            "ledger_kind": "토지대장",
            "property_address": "서울시 송파구 잠실동 10",
            "land_category": "대",
            "land_area_sqm": 330.58,
            "official_land_price_per_sqm": 5_000_000,
            "official_price_year": "2026",
            "owner_name": "김임대",
            "owner_share": "단독소유",
            "last_change_date": "2020-01-15",
            "last_change_cause": "매매",
        }
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": land_safe_raw, "message": ""}):
            res_land = domain.diagnose_building_ledger_free(
                SAMPLE_DATA_URL, lessor_name="김임대", intended_use="residential",
                agreed_disclaimer=True, client_key="10.0.0.5",
            )
            self.assertEqual(res_land["grade"], "SAFE")
            self.assertEqual(res_land["extracted"]["land_area_pyeong"], 100.0)
            self.assertEqual(res_land["extracted"]["estimated_land_value"], round(330.58 * 5_000_000))
            self.assertIn("토지대장", res_land["plain_summary"])

        land_field_raw = dict(land_safe_raw, land_category="전")
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": land_field_raw, "message": ""}):
            res_field = domain.diagnose_building_ledger_free(
                SAMPLE_DATA_URL, intended_use="residential",
                agreed_disclaimer=True, client_key="10.0.0.6",
            )
            self.assertEqual(res_field["grade"], "CAUTION")
            self.assertTrue(any(r["code"] == "NON_RESIDENTIAL_LAND" for r in res_field["risks"]))

        # 암호화된 PDF (b'/Encrypt') + Gemini 400 실패 시 보안 PDF 안내 반환
        class _FakeEncryptGemini:
            is_available = True
            last_error = "Gemini API 호출 실패: 400 INVALID_ARGUMENT The document has no pages"
            async def generate_with_image(self, prompt, b64, mime_type="application/pdf"):
                return '{"mock": true, "error_message": "Gemini API 호출 실패: 400 INVALID_ARGUMENT"}'

        encrypted_pdf_url = "data:application/pdf;base64," + base64.b64encode(b"%PDF-1.4\n1 0 obj<</Encrypt 2 0 R>>endobj").decode()
        with patch("apps.rent3_promo.backend.domain._gemini_client", return_value=_FakeEncryptGemini()):
            with self.assertRaises(DomainError) as cm:
                domain.diagnose_building_ledger_free(
                    encrypted_pdf_url, agreed_disclaimer=True, client_key="10.0.0.7",
                )
            self.assertIn("보안(암호화) 처리된 PDF", cm.exception.message)
            self.assertIn("화면 캡처", cm.exception.hint)

        # 일반 Gemini API 오류 (429 등) 원문 노출 확인
        class _FakeQuotaGemini:
            is_available = True
            last_error = "Gemini API 요청 한도(Quota)를 초과했습니다. (429 RESOURCE_EXHAUSTED)"
            async def generate_with_image(self, prompt, b64, mime_type="image/png"):
                return '{"mock": true, "error_message": "429 RESOURCE_EXHAUSTED"}'

        with patch("apps.rent3_promo.backend.domain._gemini_client", return_value=_FakeQuotaGemini()):
            with self.assertRaises(DomainError) as cm2:
                domain.diagnose_building_ledger_free(
                    SAMPLE_DATA_URL, agreed_disclaimer=True, client_key="10.0.0.8",
                )
            self.assertIn("429 RESOURCE_EXHAUSTED", cm2.exception.message)


class TestRent3PromoGateway(unittest.TestCase):
    def setUp(self):
        domain.reset_rate_limit_for_test()
        self.app = create_gateway(db_path=":memory:")
        self.client = TestClient(self.app)

    def test_frontend_and_pwa_assets_served(self):
        r_index = self.client.get("/rent3_promo/")
        self.assertEqual(r_index.status_code, 200)
        self.assertIn("임대차 안심 허브", r_index.text)
        self.assertIn("등기부등본 AI 진단", r_index.text)
        self.assertIn("건축물대장 AI 진단", r_index.text)
        self.assertIn("토지대장 AI 진단", r_index.text)

        r_manual = self.client.get("/rent3_promo/manual.html")
        self.assertEqual(r_manual.status_code, 200)
        self.assertIn("@media print", r_manual.text)

        r_manifest = self.client.get("/rent3_promo/manifest.json")
        self.assertEqual(r_manifest.status_code, 200)
        self.assertEqual(r_manifest.json()["short_name"], "임대차안심")

        self.assertIn('id="btnAudioGuide"', r_index.text)
        self.assertIn('id="audioGuideBar"', r_index.text)
        self.assertIn("/rent3_promo/audio_guide.js", r_index.text)
        r_audio = self.client.get("/rent3_promo/audio_guide.js")
        self.assertEqual(r_audio.status_code, 200)
        for needle in ("window.Rent3PromoAudio", "AudioContext", "speechSynthesis", "registry:", "calc:", "guide:", "fun:", "demo:"):
            self.assertIn(needle, r_audio.text, needle)

    def test_public_apis_work_without_login(self):
        g = self.client.get("/api/rent3_promo/guides")
        self.assertEqual(g.status_code, 200)
        gj = g.json()
        for key in ("checklist", "law_guide", "post_movein", "quiz", "rent3_demos"):
            self.assertIn(key, gj)

        c5 = self.client.post("/api/rent3_promo/calc/renewal-5pct", json={
            "deposit": 50_000_000, "monthly_rent": 500_000, "conversion_rate_pct": 4.5,
        })
        self.assertEqual(c5.status_code, 200)
        self.assertEqual(c5.json()["option_proportional"]["deposit"], 52_500_000)

        cc = self.client.post("/api/rent3_promo/calc/conversion", json={
            "mode": "deposit_to_rent", "amount_won": 12_000_000, "rate_pct": 4.5,
        })
        self.assertEqual(cc.status_code, 200)
        self.assertEqual(cc.json()["converted_won"], 45_000)

        ct = self.client.post("/api/rent3_promo/calc/tax-credit", json={
            "annual_salary": 50_000_000, "monthly_rent": 500_000, "months": 12, "is_homeless_head": True,
        })
        self.assertEqual(ct.status_code, 200)
        self.assertEqual(ct.json()["estimated_refund"], 1_020_000)

        with patch("apps.rent_dist._rent3_core.registry_ai.analyze", side_effect=_fake_analyze_safe):
            diag = self.client.post("/api/rent3_promo/ai-registry-diagnose", json={
                "data_url": SAMPLE_DATA_URL,
                "deposit": 100_000_000,
                "property_value": 250_000_000,
                "lessor_name": "김임대",
                "agreed_disclaimer": True,
            })
            self.assertEqual(diag.status_code, 200)
            self.assertEqual(diag.json()["grade"], "SAFE")

        bld_raw = {
            "document_type": "building_ledger",
            "readable": True,
            "ledger_kind": "집합건축물대장(전유부)",
            "is_violating_building": False,
            "main_use": "공동주택(다세대주택)",
            "unit_use": "다세대주택",
            "housing_type": "다세대주택",
            "exclusive_area_sqm": 42.5,
            "approval_date": "2021-03-15",
            "owner_name": "김임대",
        }
        with patch("apps.rent3_promo.backend.domain.read_building_ledger",
                   return_value={"status": "ok", "raw": bld_raw, "message": ""}):
            bdiag = self.client.post("/api/rent3_promo/ai-building-diagnose", json={
                "data_url": SAMPLE_DATA_URL,
                "lessor_name": "김임대",
                "intended_use": "residential",
                "agreed_disclaimer": True,
            })
            self.assertEqual(bdiag.status_code, 200)
            self.assertEqual(bdiag.json()["grade"], "SAFE")

        with patch.dict(os.environ, {"PUBLIC_BASE_URL": "https://mqnet.example.com/"}):
            gp = self.client.get("/api/rent3_promo/guides")
            self.assertEqual(gp.status_code, 200)
            self.assertEqual(gp.json()["public_base_url"], "https://mqnet.example.com")


if __name__ == "__main__":
    unittest.main()
