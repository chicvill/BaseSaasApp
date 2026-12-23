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
        """건물정보 부가세대상 호실(비주거용=포함, 주거용=면세) × 세금계산서 요청(=10% 별도) 완전 자동 규칙 검증."""
        from apps.rent_dist._rent3_core import Building, Contract, Room
        bldg = Building.first(branch="main")
        orig_vat_rooms = list(bldg.vat_rooms or [])
        rm = Room.first(branch="main", room_no="201")
        ct = Contract.require(rm.active_contract_id)
        orig_inv = ct.tax_invoice_requested
        base = ct.monthly_rent + ct.maintenance_fee
        try:
            # 1) 비주거용(vat_rooms 포함) + 세금계산서 미요청 → 부가세 포함 (1/11)
            self._edit(ct, tax_invoice_requested=False)
            c = Contract.require(ct.id)
            self.assertTrue(c.vat_target)
            self.assertFalse(c.vat_separate)
            self.assertFalse(c.tax_invoice_requested)
            self.assertEqual(c.vat, round(base - (base / 1.1)))

            # 2) 비주거용 + 세금계산서 요청 → 부가세 10% 별도
            self._edit(ct, tax_invoice_requested=True)
            c = Contract.require(ct.id)
            self.assertTrue(c.vat_target)
            self.assertTrue(c.vat_separate)
            self.assertTrue(c.tax_invoice_requested)
            self.assertEqual(c.vat, round(base * 0.1))

            # 3) 건물정보에서 201호를 부가세대상에서 제거(주거용 전환) → 미요청 시 자동 면세(vat=0)
            r_b = self.client.post(
                "/api/rent3_lessor/building/edit",
                headers=self._lessor_headers("chic"),
                json={"branch": "main", "building_name": bldg.building_name, "address": bldg.address,
                      "vat_rooms": [x for x in orig_vat_rooms if x != "201"]},
            )
            self.assertEqual(r_b.status_code, 200, r_b.text)
            self.assertFalse(Room.require(rm.id).vat_applicable)
            self._edit(ct, tax_invoice_requested=False)
            c = Contract.require(ct.id)
            self.assertFalse(c.vat_target)
            self.assertEqual(c.vat, 0)

            # 4) 주거용이라도 세금계산서 요청 체크 시 → 부가세 10% 별도 자동 전환
            self._edit(ct, tax_invoice_requested=True)
            c = Contract.require(ct.id)
            self.assertTrue(c.vat_target)
            self.assertTrue(c.vat_separate)
            self.assertEqual(c.vat, round(base * 0.1))
        finally:
            self.client.post(
                "/api/rent3_lessor/building/edit",
                headers=self._lessor_headers("chic"),
                json={"branch": "main", "building_name": bldg.building_name, "address": bldg.address,
                      "vat_rooms": orig_vat_rooms},
            )
            self._edit(ct, tax_invoice_requested=orig_inv)

    def test_02_contract_modal_has_vat_checkboxes(self):
        """계약 화면에서 부가세 수동 라디오 버튼을 전면 삭제하고 자동 판정 배지 + 세금계산서 체크박스만 노출하는지 검증."""
        p = os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js")
        with open(p, encoding="utf-8") as fp:
            js = fp.read()
        for needle in ("autoVatState", "isVatRoomNo", 'id="cmVatAutoBadge"', 'id="cmTaxInvReq"',
                       'id="brkVatAutoBadge"', 'id="brkTaxInvReq"', "bindVatTaxPair"):
            self.assertIn(needle, js, needle)
        for forbidden in ('name="cmVatMode"', 'name="brkVatMode"', 'name="exVatMode"', 'name="rnVatMode"', 'id="cmVatTarget"'):
            self.assertNotIn(forbidden, js, forbidden)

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
