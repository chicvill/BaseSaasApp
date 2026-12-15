"""
tests/test_rent3_building_ledger.py — Rent3 호실 건축물대장 등재·확정·공개 열람 검증 테스트.
"""
import os
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
os.environ.setdefault("BASS_SEED_PASSWORD", "seed-test-pw")

from fastapi.testclient import TestClient

from core.errors import DomainError
from core.gateway import create_gateway
from apps.rent_dist._rent3_core import Room, ensure_pool_seeded, roomregistry, use_pool_dir


SAMPLE_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
SAMPLE_DATA_URL = f"data:image/png;base64,{SAMPLE_PNG_B64}"


def _clean_building_raw():
    return {
        "document_type": "building_ledger",
        "readable": True,
        "ledger_kind": "집합건축물대장(전유부)",
        "property_address": "서울시 강남구 테헤란로 100",
        "building_name": "시크빌",
        "ho_name": "403호",
        "is_violating_building": False,
        "violation_detail": None,
        "main_use": "공동주택(다세대주택)",
        "unit_use": "다세대주택",
        "housing_type": "다세대주택",
        "exclusive_area_sqm": 33.058,
        "approval_date": "2020-05-10",
        "owner_name": "김임대",
    }


def _violating_building_raw():
    d = _clean_building_raw()
    d["is_violating_building"] = True
    d["violation_detail"] = "옥탑 무단 증축 10㎡"
    return d


class TestRent3BuildingLedger(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_pool = tempfile.mkdtemp(prefix="rent3_bld_test_")
        cls._prev_pool_dir = os.environ.get("RENT3_POOL_DIR")
        os.environ["RENT3_ADMIN_PROXY_STRICT"] = "0"
        use_pool_dir(cls.temp_pool)
        ensure_pool_seeded(force=True)
        cls.app = create_gateway(apps_root=os.path.join(ROOT, "apps"), db_path=":memory:")
        cls.client = TestClient(cls.app)
        login_res = cls.client.post(
            "/api/rent3/pool/auth/login",
            json={"login_mode": "account", "identifier": "admin", "password": "1212"},
        )
        cls.token = login_res.json()["token"]

    @classmethod
    def tearDownClass(cls):
        if cls._prev_pool_dir:
            use_pool_dir(cls._prev_pool_dir)
        else:
            os.environ.pop("RENT3_POOL_DIR", None)
        os.environ.pop("RENT3_ADMIN_PROXY_STRICT", None)
        if os.path.exists(cls.temp_pool):
            shutil.rmtree(cls.temp_pool, ignore_errors=True)

    def test_roomregistry_read_confirm_share_and_violating(self):
        rooms = Room.find(branch="main")
        self.assertGreaterEqual(len(rooms), 2)
        r0 = rooms[0]
        r1 = rooms[1]

        with patch("apps.rent_dist._rent3_core.registry_ai.read_building_ledger",
                   return_value={"status": "ok", "raw": _violating_building_raw(), "message": ""}):
            info_viol = roomregistry.read_building_ledger(r0, SAMPLE_DATA_URL, consent=True)
            self.assertEqual(info_viol["status"], "pending")
            self.assertTrue(info_viol["is_violating_building"])
            self.assertFalse(info_viol["clean_building"])

        with patch("apps.rent_dist._rent3_core.registry_ai.read_building_ledger",
                   return_value={"status": "ok", "raw": _clean_building_raw(), "message": ""}):
            info_ok = roomregistry.read_building_ledger(r0, SAMPLE_DATA_URL, consent=True)
            self.assertEqual(info_ok["status"], "pending")
            self.assertFalse(info_ok["is_violating_building"])
            self.assertTrue(info_ok["clean_building"])
            self.assertEqual(info_ok["exclusive_area_pyeong"], 10.0)

        res_conf = roomregistry.confirm_building_ledger(r0, all_rooms=True)
        self.assertGreaterEqual(res_conf["shared"], 1)

        r0_reloaded = Room.get(r0.id)
        r1_reloaded = Room.get(r1.id)
        self.assertTrue(r0_reloaded.building_ledger_checked)
        self.assertTrue(r1_reloaded.building_ledger_checked)
        self.assertIsNotNone(roomregistry.building_doc_path(r0_reloaded))
        pub = roomregistry.public_building_summary(r0_reloaded)
        self.assertTrue(pub["has_file"])
        self.assertTrue(pub["clean_building"])

        with self.assertRaises(DomainError):
            roomregistry.read_building_ledger(r0_reloaded, SAMPLE_DATA_URL, consent=False)

    def test_lessor_and_public_portal_endpoints(self):
        target = next((r for r in Room.find(branch="main") if not r.is_occupied), None)
        if target is None:
            target = Room.find(branch="main")[0]
            target.id_tenant = ""
            target.active_contract_id = ""
        target.is_published = True
        target.save(action="test_publish_vacant")

        auth_headers = {"Authorization": f"Bearer {self.token}"}
        with patch("apps.rent_dist._rent3_core.registry_ai.read_building_ledger",
                   return_value={"status": "ok", "raw": _clean_building_raw(), "message": ""}):
            r_read = self.client.post(
                f"/api/rent3_lessor/rooms/{target.id}/building-ledger/read",
                json={"attachment_data_url": SAMPLE_DATA_URL, "consent": True},
                headers=auth_headers,
            )
            self.assertEqual(r_read.status_code, 200)
            self.assertEqual(r_read.json()["building_ledger"]["status"], "pending")

        r_conf = self.client.post(
            f"/api/rent3_lessor/rooms/{target.id}/building-ledger/confirm",
            json={"checked_original": True, "all_rooms": False},
            headers=auth_headers,
        )
        self.assertEqual(r_conf.status_code, 200)

        r_lessor_doc = self.client.get(
            f"/api/rent3_lessor/rooms/{target.id}/building-ledger/doc",
            headers=auth_headers,
        )
        self.assertEqual(r_lessor_doc.status_code, 200)
        self.assertEqual(r_lessor_doc.headers["content-type"], "image/png")

        # 포털 공개 랜딩 및 매물 건축물대장 문서 조회 (비로그인)
        landing = self.client.get("/api/rent3/pool/landing")
        self.assertEqual(landing.status_code, 200)
        matched = [x for x in landing.json()["listings"] if x["id"] == target.id]
        self.assertEqual(len(matched), 1)
        bld_pv = matched[0]["lessor_building_preview"]
        self.assertIsNotNone(bld_pv)
        self.assertTrue(bld_pv["clean_building"])
        self.assertTrue(bld_pv["has_file"])

        r_pub_doc = self.client.get(f"/api/rent3/pool/listings/{target.id}/building-doc")
        self.assertEqual(r_pub_doc.status_code, 200)
        self.assertEqual(r_pub_doc.headers["content-type"], "image/png")


if __name__ == "__main__":
    unittest.main()
