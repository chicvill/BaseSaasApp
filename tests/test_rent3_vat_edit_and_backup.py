"""
tests/test_rent3_vat_edit_and_backup.py
 - 계약내용 수정: 부가세 과세 대상(vat_target)과 부가세 별도(vat_separate)를 세금계산서 요청과 따로 저장한다.
 - 풀 백업: 풀 안의 `_backups` 폴더(이전 백업 보관함)는 새 백업에 넣지 않는다.
"""
import os
import shutil
import tarfile
import tempfile
import unittest
from unittest import mock

from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestRent3VatEditAndBackup(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.mkdtemp(prefix="rent3_vat_edit_")
        cls._ext = tempfile.mkdtemp(prefix="rent3_vat_edit_bk_")   # 풀 밖 백업 폴더(서버 운영 방식과 같음)
        cls._env_patch = mock.patch.dict(os.environ, {"RENT3_POOL_DIR": cls._tmp, "RENT3_BACKUP_DIR": cls._ext})
        cls._env_patch.start()
        from core.gateway import create_gateway
        from apps.rent_dist._rent3_core import ensure_pool_seeded, use_pool_dir
        use_pool_dir(cls._tmp)
        ensure_pool_seeded(force=True)
        cls.app = create_gateway(apps_root=os.path.join(ROOT, "apps"), db_path=":memory:")
        cls.client = TestClient(cls.app)

    @classmethod
    def tearDownClass(cls):
        cls._env_patch.stop()
        shutil.rmtree(cls._tmp, ignore_errors=True)
        shutil.rmtree(cls._ext, ignore_errors=True)

    def _lessor_headers(self, username: str) -> dict:
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import lessor_token
        lsr = Lessor.first(username=username)
        assert lsr is not None
        return {"Authorization": f"Bearer {lessor_token(lsr)}"}

    def _edit(self, ct, **extra):
        body = {"branch": "main", "contract_id": ct.id, "deposit": ct.deposit, "monthly_rent": ct.monthly_rent,
                "maintenance_fee": ct.maintenance_fee, "tenant_phone": ct.tenant_phone or ""}
        body.update(extra)
        r = self.client.post("/api/rent3_lessor/contracts/edit", headers=self._lessor_headers("chic"), json=body)
        self.assertEqual(r.status_code, 200, r.text)

    def test_01_vat_target_and_separate_are_saved_independently(self):
        from apps.rent_dist._rent3_core import Contract, Room
        rm = Room.first(branch="main", room_no="201")
        ct = Contract.require(rm.active_contract_id)
        orig = (ct.vat_target, ct.vat_separate, ct.tax_invoice_requested)
        base = ct.monthly_rent + ct.maintenance_fee
        try:
            # 과세 대상 + 별도 청구(세금계산서 요청은 하지 않음) → 10% 가산
            self._edit(ct, vat_target=True, vat_separate=True, tax_invoice_requested=False)
            c = Contract.require(ct.id)
            self.assertTrue(c.vat_target)
            self.assertTrue(c.vat_separate)
            self.assertFalse(c.tax_invoice_requested)
            self.assertEqual(c.vat, round(base * 0.1))
            # 별도 해제 → 입력 금액에 부가세 포함(추가 청구 없음)
            self._edit(ct, vat_target=True, vat_separate=False, tax_invoice_requested=False)
            c = Contract.require(ct.id)
            self.assertTrue(c.vat_target)
            self.assertFalse(c.vat_separate)
            self.assertEqual(c.vat, round(base - (base / 1.1)))
            self.assertEqual(c.total_monthly_due() if hasattr(c, "total_monthly_due") else base, base)
            # vat_separate 를 보내지 않으면 기존 값 유지(구버전 화면 호환)
            self._edit(ct, vat_target=True, tax_invoice_requested=False)
            self.assertFalse(Contract.require(ct.id).vat_separate)
            # 과세 대상 해제
            self._edit(ct, vat_target=False, vat_separate=True, tax_invoice_requested=False)
            c = Contract.require(ct.id)
            self.assertFalse(c.vat_target)
            self.assertEqual(c.vat, 0)
        finally:
            self._edit(ct, vat_target=orig[0], vat_separate=orig[1], tax_invoice_requested=orig[2])

    def test_02_contract_modal_has_vat_checkboxes(self):
        p = os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js")
        with open(p, encoding="utf-8") as fp:
            js = fp.read()
        for needle in ('name="cmVatMode" value="none"', 'name="cmVatMode" value="separate"', 'name="cmVatMode" value="included"',
                       'vat_target: vatModeVal() !== "none" || reqInv',
                       'vat_separate: vatModeVal() === "none" ? ct.vat_separate !== false : vatModeVal() === "separate"'):
            self.assertIn(needle, js, needle)
        self.assertNotIn('id="cmVatTarget"', js)
        self.assertNotIn("vat_target: reqInv,", js)   # 세금계산서 요청만으로 과세 여부가 덮어써지지 않는다

    def test_03_pool_backup_excludes_internal_backups_folder(self):
        from apps.rent_dist._rent3_core import backup as bk
        pool_dir = bk.pool().pool_dir
        os.makedirs(os.path.join(pool_dir, "_backups"), exist_ok=True)
        with open(os.path.join(pool_dir, "_backups", "rent3_pool_19990101_000000.tar.gz"), "wb") as fp:
            fp.write(b"x" * 2048)
        os.makedirs(os.path.join(pool_dir, "uploads"), exist_ok=True)
        with open(os.path.join(pool_dir, "uploads", "keep.txt"), "wb") as fp:
            fp.write(b"keep")
        info = bk.create()
        with tarfile.open(bk.path_for(info["name"]), "r:gz") as tf:
            names = [m.name for m in tf.getmembers()]
        self.assertFalse([n for n in names if n.split("/")[0] == "_backups"], names)
        self.assertIn("uploads/keep.txt", names)
        self.assertIn("users.json", names)
        self.assertTrue(bk.verify(bk.path_for(info["name"]))["ok"])


if __name__ == "__main__":
    unittest.main()
