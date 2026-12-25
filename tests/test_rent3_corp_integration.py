"""법인 앱 결합: Rent3 데이터 자동 가져오기와 수납·지출의 입력 창구 단일화."""
import importlib
import os
import shutil
import sys
import tempfile
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.rent_dist._rent3_core import Outlay, ensure_pool_seeded, use_pool_dir


class TestRent3CorpIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.saved = {k: os.environ.get(k) for k in ("RENT3_POOL_DIR", "RENT3_CORP_DATA", "RENT3_CORP_POOL")}
        cls.pool_dir = tempfile.mkdtemp(prefix="corp_pool_")
        cls.data_dir = tempfile.mkdtemp(prefix="corp_data_")
        os.environ["RENT3_CORP_DATA"] = cls.data_dir
        os.environ.pop("RENT3_CORP_POOL", None)
        use_pool_dir(cls.pool_dir)
        ensure_pool_seeded(force=True)
        sys.modules.pop("apps.rent3_corp.app", None)
        mod = importlib.import_module("apps.rent3_corp.app")
        cls.corp = mod.Rent3CorpApp()
        app = FastAPI()
        app.include_router(cls.corp.get_router(), prefix=mod.API_BASE)
        from corp_core import auth
        store = cls.corp.store
        store.add_entity({"id": "e1", "name": "시험법인", "authorized_shares": 0, "par_value": 5000, "initial_shares": 0, "capital": 0,
                          "corporate_no": "", "business_no": "", "rep_name": "", "hq_address": "", "fiscal_year_end_month": 12,
                          "source_ref": "main"})
        auth.create_user(store, "boss", "e1", "대표", "Corp-test-2468", must_change=False, actor="test", now="2026-01-01T00:00:00")
        cls.c = TestClient(app)
        r = cls.c.post("/api/rent3_corp/login", json={"username": "boss", "password": "Corp-test-2468"})
        cls.h = {"Authorization": f"Bearer {r.json()['token']}"}

    @classmethod
    def tearDownClass(cls):
        cls.corp.on_shutdown()
        for k, v in cls.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        shutil.rmtree(cls.pool_dir, ignore_errors=True)
        shutil.rmtree(cls.data_dir, ignore_errors=True)

    def _count(self, table):
        return self.corp.store.db.execute(f"SELECT COUNT(*) c FROM {table}").fetchone()["c"]

    def test_1_auto_sync_on_open_and_only_when_changed(self):
        self.assertEqual(self.c.get("/api/rent3_corp/dashboard", headers=self.h).status_code, 200)
        self.assertGreater(self._count("payments"), 0)
        runs, exps = self._count("import_runs"), self._count("expenses")
        self.c.get("/api/rent3_corp/dashboard", headers=self.h)
        self.assertEqual(self._count("import_runs"), runs)          # 바뀐 것이 없으면 다시 가져오지 않는다
        Outlay(branch="main", title="자동 가져오기 확인", amount=33000, expense_date="2026-10-01", category="repair").save(action="t", app_source="test")
        self.c.get("/api/rent3_corp/dashboard", headers=self.h)
        self.assertEqual(self._count("expenses"), exps + 1)

    def test_2_payments_and_expenses_are_entered_in_rent3_only(self):
        url = "/api/rent3_corp"
        for path, body in (("/payments", {}), ("/expenses", {"title": "x"}), ("/payments/void?sid=abc", {"reason": "x"})):
            r = self.c.post(url + path, headers=self.h, json=body)
            self.assertEqual(r.status_code, 409, path)
            self.assertIn("임대인 화면", r.json()["detail"])
        # 결재 번호가 있어도 지출은 임대인 화면에서 넣고, 결재는 나중에 연결한다
        self.assertEqual(self.c.post(url + "/expenses", headers=self.h, json={"approval_id": 1}).status_code, 409)
        self.assertEqual(self.c.post(url + "/payments", json={}).status_code, 401)   # 로그인 전에는 법인 앱의 인증이 먼저

    def test_3_screen_hides_product_name_and_hands_off_input(self):
        with open(os.path.join(self.corp.web_dir, "index.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertNotIn("Rent3 ", html)
        self.assertNotIn("Rent3에", html)
        self.assertIn("r3_corp_task", html)
        self.assertIn("'자료 가져오기'", html)

    def test_4_spend_first_then_request_approval(self):
        url = "/api/rent3_corp/expense-approvals"
        big = Outlay(branch="main", title="옥상 방수", amount=1_500_000, expense_date="2026-10-02", category="repair_maint").save(action="t", app_source="test")
        small = Outlay(branch="main", title="전구", amount=9000, expense_date="2026-10-02", category="other").save(action="t", app_source="test")
        d = self.c.get(url, headers=self.h).json()
        items = {i["expense_id"]: i for i in d["items"]}
        self.assertEqual(d["threshold"], 1_000_000)
        self.assertEqual(items[big.id]["status"], "NONE")
        self.assertNotIn(small.id, items)
        r = self.c.post(url, headers=self.h, json={"expense_id": big.id})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual({i["expense_id"]: i["status"] for i in self.c.get(url, headers=self.h).json()["items"]}[big.id], "REQUESTED")
        self.assertEqual(self.c.post(url, headers=self.h, json={"expense_id": big.id}).status_code, 409)
        big.amount = 1_600_000
        big.save(action="t", app_source="test")
        self.assertEqual({i["expense_id"]: i["status"] for i in self.c.get(url, headers=self.h).json()["items"]}[big.id], "AMOUNT_CHANGED")
        self.assertEqual(self.c.get(url).status_code, 401)


if __name__ == "__main__":
    unittest.main()
