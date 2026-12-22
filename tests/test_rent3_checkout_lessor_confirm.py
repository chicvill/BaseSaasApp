"""
tests/test_rent3_checkout_lessor_confirm.py
 - 임차인이 앱을 쓰지 않을 때: 게시한 전출 정산서를 임대인이 환불 사실을 적어 직접 확정한다(계약 종료·퇴실·공실).
"""
import os
import shutil
import tempfile
import unittest
from datetime import date, timedelta
from unittest import mock

from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LS = "/api/rent3_lessor"


class TestRent3CheckoutLessorConfirm(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.mkdtemp(prefix="rent3_lc_")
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

    def _headers(self):
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import lessor_token
        return {"Authorization": f"Bearer {lessor_token(Lessor.first(username='chic'))}"}

    def _post(self, co_id, headers=None, **extra):
        body = {"branch": "main", "refunded_on": date.today().isoformat(), "method": "전화 통화", "note": "", **extra}
        return self.client.post(f"{LS}/checkout/{co_id}/lessor-confirm",
                                headers=self._headers() if headers is None else headers, json=body)

    def test_lessor_confirms_without_tenant_consent(self):
        from apps.rent_dist._rent3_core import CheckOutSettlement, Contract, Room, Tenant
        room = Room.first(branch="main", room_no="201")
        ct_id, tenant_id = room.active_contract_id, room.id_tenant

        def publish(flag):
            r = self.client.post(f"{LS}/checkout/calculate", headers=self._headers(),
                                 json={"branch": "main", "room_no": "201", "publish": flag})
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()["settlement"]

        co = publish(False)                                                                    # 임시 저장
        self.assertEqual(self._post(co["id"], refunded_amount=co["refund_amount"]).status_code, 400)
        co = publish(True)
        ok = {"refunded_amount": co["refund_amount"]}
        self.assertIn(self._post(co["id"], headers={}, **ok).status_code, (401, 403))          # 로그인 없음
        self.assertIn(self._post(co["id"], branch="sinbi", **ok).status_code, (401, 403))      # 다른 지점
        self.assertEqual(self._post(co["id"], method="", **ok).status_code, 400)
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        self.assertEqual(self._post(co["id"], refunded_on=tomorrow, **ok).status_code, 400)
        self.assertEqual(self._post(co["id"], refunded_amount=co["refund_amount"] + 1).status_code, 400)   # 다른 금액은 이유 필수
        self.assertTrue(Room.require(room.id).is_occupied)                                     # 거절된 요청은 아무것도 바꾸지 않는다

        r = self._post(co["id"], **ok)
        self.assertEqual(r.status_code, 200, r.text)
        done = CheckOutSettlement.require(co["id"])
        self.assertEqual((done.status, done.lessor_confirmed, done.received_at, done.confirm_method),
                         ("COMPLETED", True, "", "전화 통화"))
        self.assertEqual(done.refunded_amount, co["refund_amount"])
        self.assertFalse(Room.require(room.id).is_occupied)
        self.assertEqual(Contract.require(ct_id).status, "TERMINATED")
        self.assertEqual(Tenant.get(tenant_id).status, "MOVED_OUT")
        self.assertEqual(self._post(co["id"], **ok).status_code, 400)                          # 두 번 확정 불가
