"""
tests/test_rent3_renewal_cleaning_fee.py
 - 연장 계약에서 퇴실 청소비를 정하면 다음 계약 조건에 저장되고, 청소비만 바꿔도 '종전과 동일'로 안내하지 않는다.
"""
import os
import shutil
import tempfile
import unittest
from unittest import mock

from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestRent3RenewalCleaningFee(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.mkdtemp(prefix="rent3_rnclean_")
        cls._env_patch = mock.patch.dict(os.environ, {"RENT3_POOL_DIR": cls._tmp})
        cls._env_patch.start()
        from core.gateway import create_gateway
        from apps.rent_dist._rent3_core import ensure_pool_seeded, use_pool_dir
        use_pool_dir(cls._tmp)
        ensure_pool_seeded(force=True)
        cls.client = TestClient(create_gateway(apps_root=os.path.join(ROOT, "apps"), db_path=":memory:"))

    @classmethod
    def tearDownClass(cls):
        cls._env_patch.stop()
        shutil.rmtree(cls._tmp, ignore_errors=True)

    def test_cleaning_fee_is_kept_for_the_renewal(self):
        from apps.rent_dist._rent3_core import Contract, Lessor, Room
        from apps.rent_dist._rent3_core.authz import lessor_token
        headers = {"Authorization": f"Bearer {lessor_token(Lessor.first(username='chic'))}"}
        room = Room.first(branch="main", room_no="201")
        ct = Contract.require(room.active_contract_id)
        fee = (ct.cleaning_fee or 0) + 30000
        r = self.client.post("/api/rent3_lessor/expiry/preview-renewal", headers=headers, json={
            "branch": "main", "room_no": "201", "proposed_deposit": ct.deposit, "proposed_monthly_rent": ct.monthly_rent,
            "proposed_maintenance_fee": ct.maintenance_fee, "proposed_cleaning_fee": fee, "open_cosign_session": False})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(Room.require(room.id).next_terms["cleaning_fee"], fee)
        self.assertEqual(r.json()["check"]["renewal_type"], "ADJUSTED_WITHIN_5PCT")
