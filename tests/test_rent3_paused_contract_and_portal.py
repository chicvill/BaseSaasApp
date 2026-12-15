"""
tests/test_rent3_paused_contract_and_portal.py — 포털 스마트계약 배너 제거 및 중단 계약(PAUSED) 알림/모달 노출 검증.
"""
import os
import shutil
import sys
import tempfile
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
os.environ.setdefault("BASS_SEED_PASSWORD", "seed-test-pw")

from fastapi.testclient import TestClient

from core.gateway import create_gateway
from apps.rent_dist._rent3_core import CoSignSession, Lessor, Room, Tenant, ensure_pool_seeded, use_pool_dir
from apps.rent_dist._rent3_core.authz import lessor_token, tenant_token


class TestRent3PausedContractAndPortal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_pool = tempfile.mkdtemp(prefix="rent3_paused_test_")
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

    def test_portal_removed_standalone_cosign_banner_and_versions(self):
        r = self.client.get("/rent3/")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn('id="rentNowSection"', r.text)
        self.assertNotIn('id="quickCosignPanel"', r.text)
        self.assertNotIn('data-bnav="cosign"', r.text)
        self.assertIn('id="listingsGrid"', r.text)
        self.assertIn("/rent3_promo/", r.text)

        rl = self.client.get("/rent3_lessor/")
        self.assertEqual(rl.status_code, 200)
        self.assertIn("ledger.js?v=20261215b", rl.text)
        self.assertIn("contracts.js?v=20261215b", rl.text)

        rt = self.client.get("/rent3_tenant/")
        self.assertEqual(rt.status_code, 200)
        self.assertIn("myhome.js?v=20261215b", rt.text)

    def test_paused_contract_visible_on_lessor_and_tenant_apis(self):
        lsr = Lessor.first(branch="main")
        t = Tenant.first(branch="main", status="ACTIVE")
        r = Room.first(branch="main")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(t)
        self.assertIsNotNone(r)

        sess = CoSignSession(
            branch="main",
            id_building=r.id_building,
            building_name="시크빌",
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            mode="NEW",
            status="PAUSED",
            current_step=2,
            terms={"tenant_name": t.name, "tenant_phone": t.phone},
        ).save(action="test_paused_seed", app_source="test")

        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        d_res = self.client.get("/api/rent3_lessor/dashboard?branch=main", headers=lsr_hdr)
        self.assertEqual(d_res.status_code, 200, d_res.text)
        l_sessions = d_res.json().get("cosign_sessions", [])
        self.assertTrue(
            any(s["id"] == sess.id and s["status"] == "PAUSED" for s in l_sessions),
            l_sessions,
        )

        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}
        m_res = self.client.get(f"/api/rent3_tenant/myhome/{t.id}", headers=tn_hdr)
        self.assertEqual(m_res.status_code, 200, m_res.text)
        active_cs = m_res.json().get("active_cosign_sessions", [])
        self.assertTrue(
            any(
                s["id"] == sess.id
                and s["status"] == "PAUSED"
                and f"/rent3_contract/?session={sess.id}&role=tenant" in s["resume_url"]
                for s in active_cs
            ),
            active_cs,
        )

        l_res = self.client.get("/api/rent3_tenant/listings", headers=tn_hdr)
        self.assertEqual(l_res.status_code, 200, l_res.text)
        my_open = l_res.json().get("my_open_sessions", [])
        self.assertTrue(
            any(s["id"] == sess.id and s["status"] == "PAUSED" for s in my_open),
            my_open,
        )


if __name__ == "__main__":
    unittest.main()
