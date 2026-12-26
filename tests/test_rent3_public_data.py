import os
import unittest
from unittest.mock import patch

from apps.rent_dist._rent3_core import public_data


class TestRent3PublicData(unittest.TestCase):
    def test_01_resolve_address_codes_seoul(self):
        codes = public_data.resolve_address_codes("서울특별시 강남구 역삼동 123-45 301호")
        self.assertEqual(codes["sigunguCd"], "11680")
        self.assertEqual(codes["bjdongCd"], "10100")
        self.assertEqual(codes["bun"], "0123")
        self.assertEqual(codes["ji"], "0045")
        self.assertEqual(codes["umdNm"], "역삼동")

    def test_01b_resolve_incheon_and_admin_dong_normalization(self):
        # 시크빌(인천 서해구 석남동 507-34) — 2026-07 개편 법정동코드 28275 + 10800
        c1 = public_data.resolve_address_codes("인천 서해구 석남동 507-34")
        self.assertEqual(c1["sigunguCd"], "28275")
        self.assertEqual(c1["bjdongCd"], "10800")
        self.assertEqual(c1["bun"], "0507")
        self.assertEqual(c1["ji"], "0034")

        # 행정동(석남1동) 입력 시 법정동(석남동)으로 자동 정규화
        c2 = public_data.resolve_address_codes("인천광역시 서해구 석남1동 507-34")
        self.assertEqual(c2["sigunguCd"], "28275")
        self.assertEqual(c2["bjdongCd"], "10800")
        self.assertEqual(c2["umdNm"], "석남동")
        self.assertEqual(c2["bun"], "0507")
        self.assertEqual(c2["ji"], "0034")

        # 신비주택(인천 계양구 작전동 868-1) & 선호아트빌(인천 남동구 서창동 734-6)
        c3 = public_data.resolve_address_codes("인천 계양구 작전동 868-1")
        self.assertEqual((c3["sigunguCd"], c3["bjdongCd"], c3["bun"], c3["ji"]), ("28245", "10300", "0868", "0001"))
        c4 = public_data.resolve_address_codes("인천 남동구 서창동 734-6")
        self.assertEqual((c4["sigunguCd"], c4["bjdongCd"], c4["bun"], c4["ji"]), ("28200", "10500", "0734", "0006"))

    def test_02_demo_branch_returns_sample_insight(self):
        res = public_data.listing_public_insight(
            address="서울 강남구 역삼동 123-45",
            room_no="301",
            deposit=10_000_000,
            monthly_rent=550_000,
            branch="demo_abc123",
            fallback_area=24.5,
            fallback_floors=5,
        )
        self.assertEqual(res["building_ledger"]["status"], "demo_sample")
        self.assertTrue(res["building_ledger"]["available"])
        self.assertFalse(res["building_ledger"]["is_violation"])
        self.assertEqual(res["market_price"]["status"], "demo_sample")
        self.assertTrue(res["market_price"]["available"])
        self.assertEqual(res["market_price"]["risk_level"], "safe")

    def test_03_pending_key_graceful_fallback(self):
        with patch.dict(os.environ, {"DATA_GO_KR_API_KEY": ""}, clear=False):
            res = public_data.listing_public_insight(
                address="서울 강남구 역삼동 123-45",
                room_no="301",
                deposit=10_000_000,
                monthly_rent=550_000,
                branch="main",
            )
        self.assertEqual(res["building_ledger"]["status"], "pending_key")
        self.assertFalse(res["building_ledger"]["available"])
        self.assertEqual(res["market_price"]["status"], "pending_key")
        self.assertFalse(res["market_price"]["available"])
        self.assertFalse(res["api_configured"])

    def test_04_xml_and_json_item_parsers(self):
        xml_sample = """<response><body><items>
            <item><보증금액>5,000</보증금액><월세금액>50</월세금액><법정동>역삼동</법정동></item>
            <item><보증금액>10,000</보증금액><월세금액>40</월세금액><법정동>역삼동</법정동></item>
        </items></body></response>"""
        items = public_data._parse_items(xml_sample)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["보증금액"], "5,000")

        json_sample = '{"response":{"body":{"items":{"item":{"mainPurpsCdNm":"공동주택","grndFlrCnt":"5"}}}}}'
        j_items = public_data._parse_items(json_sample)
        self.assertEqual(len(j_items), 1)
        self.assertEqual(j_items[0]["mainPurpsCdNm"], "공동주택")

    def test_05_market_risk_levels(self):
        trades = [
            {"deal_ym": "2026-11", "deposit": 100_000_000, "monthly_rent": 0, "area_m2": 30.0, "floor": 3, "type": "연립다세대"},
            {"deal_ym": "2026-10", "deposit": 110_000_000, "monthly_rent": 0, "area_m2": 31.0, "floor": 2, "type": "연립다세대"},
        ]
        # 보증금 + 선순위 근저당이 인근 중위(1.05억)의 1.4배 초과 -> danger
        danger = public_data._summarize_market_trades(trades, deposit=100_000_000, monthly_rent=0, prior_mortgage=80_000_000)
        self.assertEqual(danger["risk_level"], "danger")

        # 적정 범위 -> safe
        safe = public_data._summarize_market_trades(trades, deposit=100_000_000, monthly_rent=0, prior_mortgage=0)
        self.assertEqual(safe["risk_level"], "safe")


if __name__ == "__main__":
    unittest.main()
