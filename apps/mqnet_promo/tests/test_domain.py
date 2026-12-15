"""
apps/mqnet_promo/tests/test_domain.py — MQnet 스마트 SaaS 쇼케이스 도메인 및 게이트웨이 통합 테스트.
"""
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
from apps.mqnet_promo.backend import domain


class TestMqnetPromoDomain(unittest.TestCase):
    def setUp(self):
        use_store(":memory:")
        domain.reset_rate_limit_for_test()
        domain.seed()

    def test_showcase_includes_rent3_and_excludes_ytdownloader(self):
        payload = domain.get_showcase_payload("all")
        app_ids = [a["app_id"] for a in payload["apps"]]
        for required in ("rent3", "rent3_promo", "rent3_lessor", "tax", "laundry", "equip_portal", "ai_gwansang", "face_analy"):
            self.assertIn(required, app_ids)
        for excluded in domain.EXCLUDED_APP_IDS:
            self.assertNotIn(excluded, app_ids)
        self.assertNotIn("ytdownloader", app_ids)

        re_payload = domain.get_showcase_payload("realestate")
        self.assertTrue(all(a["category"] == "realestate" for a in re_payload["apps"]))

        with self.assertRaises(DomainError):
            domain.get_showcase_payload("unknown_cat")

    def test_recommend_apps_all_personas(self):
        r_tenant = domain.recommend_apps("tenant", "safe_contract")
        self.assertIn("rent3_promo", [a["app_id"] for a in r_tenant["apps"]])
        self.assertIn("rent3", [a["app_id"] for a in r_tenant["apps"]])

        r_landlord = domain.recommend_apps("landlord", "asset_automation")
        self.assertIn("rent3_lessor", [a["app_id"] for a in r_landlord["apps"]])
        self.assertIn("tax", [a["app_id"] for a in r_landlord["apps"]])

        r_shop = domain.recommend_apps("shop_owner", "unmanned_store")
        self.assertIn("laundry", [a["app_id"] for a in r_shop["apps"]])

        r_gen = domain.recommend_apps("general", "ai_fun")
        self.assertIn("ai_gwansang", [a["app_id"] for a in r_gen["apps"]])
        self.assertIn("face_analy", [a["app_id"] for a in r_gen["apps"]])

    def test_inquiry_validation_and_rate_limit(self):
        with self.assertRaises(DomainError):
            domain.submit_inquiry("A", "01012345678", "rent3", "문의 내용입니다.")

        with patch.dict(os.environ, {"MQNET_PROMO_INQUIRY_HOURLY_LIMIT": "2"}):
            res1 = domain.submit_inquiry("홍길동", "010-1234-5678", "rent3", "10호실 임대 관리 도입 문의합니다.", client_key="1.1.1.1")
            res2 = domain.submit_inquiry("김철수", "010-2222-3333", "tax", "부가세 연동 확인 요청드립니다.", client_key="1.1.1.1")
            self.assertTrue(res1["success"])
            self.assertEqual(res1["remaining_quota"], 1)
            self.assertEqual(res2["remaining_quota"], 0)
            self.assertEqual(domain.MqnetInquiry.count(), 2)
            with self.assertRaises(DomainError):
                domain.submit_inquiry("이영희", "010-3333-4444", "partnership", "세 번째 연속 문의입니다.", client_key="1.1.1.1")


class TestMqnetPromoGateway(unittest.TestCase):
    def setUp(self):
        domain.reset_rate_limit_for_test()
        self.app = create_gateway(db_path=":memory:")
        self.client = TestClient(self.app)

    def test_all_showcase_urls_match_mounted_apps(self):
        mounted_ids = {a["app_id"] for a in self.app.state.manager.catalog()["apps"]}
        payload = domain.get_showcase_payload("all")
        for item in payload["apps"]:
            self.assertIn(item["app_id"], mounted_ids, f"{item['app_id']} is not mounted")
            self.assertTrue(item["url"].startswith(f"/{item['app_id']}/"))
        self.assertIn("ytdownloader", mounted_ids)
        self.assertNotIn("ytdownloader", [a["app_id"] for a in payload["apps"]])

    def test_frontend_cross_links_and_public_apis(self):
        r_idx = self.client.get("/mqnet_promo/")
        self.assertEqual(r_idx.status_code, 200)
        self.assertIn("MQnet 스마트 SaaS 쇼케이스", r_idx.text)

        r_man = self.client.get("/mqnet_promo/manual.html")
        self.assertEqual(r_man.status_code, 200)
        self.assertIn("@media print", r_man.text)

        r_m = self.client.get("/mqnet_promo/manifest.json")
        self.assertEqual(r_m.status_code, 200)
        self.assertEqual(r_m.json()["short_name"], "MQnet허브")

        r_rent3_promo = self.client.get("/rent3_promo/")
        self.assertEqual(r_rent3_promo.status_code, 200)
        self.assertIn("/mqnet_promo/", r_rent3_promo.text)

        gs = self.client.get("/api/mqnet_promo/showcase")
        self.assertEqual(gs.status_code, 200)
        self.assertNotIn("ytdownloader", [a["app_id"] for a in gs.json()["apps"]])

        gr = self.client.post("/api/mqnet_promo/recommend", json={"persona": "tenant", "goal": "safe_contract"})
        self.assertEqual(gr.status_code, 200)
        self.assertTrue(any(a["app_id"] == "rent3" for a in gr.json()["apps"]))

        gi = self.client.post("/api/mqnet_promo/inquiry", json={
            "name": "박임대",
            "contact": "010-5555-6666",
            "interest_category": "rent3",
            "message": "오피스텔 15세대 Rent3 도입 상담 요청합니다.",
        })
        self.assertEqual(gi.status_code, 200)
        self.assertTrue(gi.json()["success"])

        with patch.dict(os.environ, {"PUBLIC_BASE_URL": "https://mqnet.example.com/"}):
            sp = self.client.get("/api/mqnet_promo/showcase")
            self.assertEqual(sp.status_code, 200)
            self.assertEqual(sp.json()["public_base_url"], "https://mqnet.example.com")


if __name__ == "__main__":
    unittest.main()
