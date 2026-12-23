"""
tests/test_rent3_vat_jeonse_and_included.py
 - 전세 과세 계약도 관리비에는 부가세가 있다.
 - '부가세 포함' 계약의 수납(부가세 0 으로 저장)은 세무 집계에서 부가세를 떼어 낸다. 저장된 수납은 바꾸지 않는다.
"""
import os
import shutil
import tempfile
import unittest
from unittest import mock


class TestVatJeonseAndIncluded(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.mkdtemp(prefix="rent3_vat_inc_")
        self._env = mock.patch.dict(os.environ, {"RENT3_POOL_DIR": self._tmp, "RENT3_DEMO_SEED": "0"})
        self._env.start()
        from apps.rent_dist._rent3_core import use_pool_dir
        use_pool_dir(self._tmp)

    def tearDown(self):
        self._env.stop()
        shutil.rmtree(self._tmp, ignore_errors=True)

    def test_jeonse_maintenance_has_vat(self):
        from apps.rent_dist._rent3_core.models import Contract
        ct = Contract(lease_type="전세", monthly_rent=0, maintenance_fee=150_000, vat_target=True, vat_separate=False)
        self.assertEqual(ct.compute_vat(), 13_636)
        ct.vat_separate = True
        self.assertEqual(ct.compute_vat(), 15_000)
        ct.vat_target = False
        self.assertEqual(ct.compute_vat(), 0)

    def test_included_vat_counts_in_summary_without_rewriting_payments(self):
        from apps.rent_dist._rent3_core.models import Contract, Pay
        from apps.rent_dist._rent3_core.domains.billing_tax import TaxSummaryMixin as _M
        ct = Contract(vat_target=True, vat_separate=False, monthly_rent=390_000, maintenance_fee=50_000)
        p = Pay(total_amount=440_000, rent_amount=390_000, maintenance_amount=50_000, vat_amount=0)
        seen = _M.with_included_vat(p, ct)
        self.assertEqual((seen.vat_amount, seen.rent_amount + seen.maintenance_amount), (40_000, 400_000))
        self.assertEqual(p.vat_amount, 0)
        ct.vat_separate = True
        self.assertIs(_M.with_included_vat(p, ct), p)

    def test_expected_amounts_respects_included_vat_and_jeonse(self):
        from apps.rent_dist._rent3_core.models import Contract
        from apps.rent_dist._rent3_core.domains.billing_fifo import FifoPaymentEngine

        # 부가세 포함(vat_separate=False): 290,000 + 150,000 = 440,000원 (480,000원으로 중복 가산되면 안 됨)
        ct_inc = Contract(
            branch="main", room_no="203", move_in_date="2024-08-01", pay_timing="후불",
            monthly_rent=290_000, maintenance_fee=150_000, vat_target=True, vat_separate=False,
        )
        exp_inc = FifoPaymentEngine._expected_amounts(ct_inc, "2026-12")
        self.assertEqual(exp_inc["monthly"], 440_000)

        # 부가세 별도(vat_separate=True): 290,000 + 150,000 + 44,000 = 484,000원
        ct_sep = Contract(
            branch="main", room_no="203", move_in_date="2024-08-01", pay_timing="후불",
            monthly_rent=290_000, maintenance_fee=150_000, vat_target=True, vat_separate=True,
        )
        exp_sep = FifoPaymentEngine._expected_amounts(ct_sep, "2026-12")
        self.assertEqual(exp_sep["monthly"], 484_000)

        # 전세 + 부가세 포함 관리비: monthly_rent 무시, 150,000원만
        ct_js = Contract(
            branch="main", room_no="204", move_in_date="2024-08-01", pay_timing="후불",
            lease_type="전세", monthly_rent=290_000, maintenance_fee=150_000, vat_target=True, vat_separate=False,
        )
        self.assertEqual(FifoPaymentEngine._expected_amounts(ct_js, "2026-12")["monthly"], 150_000)


if __name__ == "__main__":
    unittest.main()
