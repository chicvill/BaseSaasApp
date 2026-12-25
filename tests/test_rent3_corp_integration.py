"""법인 앱 결합: Rent3 데이터 자동 가져오기와 수납·지출의 입력 창구 단일화."""
import importlib
import os
import shutil
import sys
import tempfile
from unittest import mock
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
        self.assertEqual({i["expense_id"]: i["status"] for i in self.c.get(url, headers=self.h).json()["items"]}[big.id], "SELF")      # 이 시점에는 대표 혼자다
        self.assertEqual(self.c.post(url, headers=self.h, json={"expense_id": big.id}).status_code, 409)
        big.amount = 1_600_000
        big.save(action="t", app_source="test")
        self.assertEqual({i["expense_id"]: i["status"] for i in self.c.get(url, headers=self.h).json()["items"]}[big.id], "AMOUNT_CHANGED")
        self.assertEqual(self.c.get(url).status_code, 401)

    def test_5_auto_request_notify_and_decide_with_password(self):
        from corp_core import auth, sso
        store = self.corp.store
        auth.create_user(store, "dir1", "e1", "임원", "Dir-test-13579", must_change=False, actor="test", now="2026-01-01T00:00:00")
        sso.link(store, "e1", "lessor_dir", "dir1", "test", "2026-01-01T00:00:00")
        url = "/api/rent3_corp/expense-approvals"
        o = Outlay(branch="main", title="배관 교체", amount=2_200_000, expense_date="2026-10-03", category="repair_maint").save(action="t", app_source="test")
        r = self.c.post(url, headers=self.h, json={"expense_id": o.id, "auto": True}).json()
        self.assertEqual(r["approvers"], ["dir1"])
        aid = r["approval_id"]
        self.assertIn(aid, self.corp.notices_for({"lessor_dir"}))
        self.assertEqual(self.c.post(f"/api/rent3_corp/approvals/{aid}/approve", headers=self.h).status_code, 409)
        h = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "dir1", "password": "Dir-test-13579"}).json()["token"]}
        self.assertTrue(self.c.get(f"{url}/review/{aid}", headers=h).json()["can_decide"])
        self.assertFalse(self.c.get(f"{url}/review/{aid}", headers=self.h).json()["can_decide"])      # 요청자 본인
        self.assertEqual(self.c.post(f"{url}/review/{aid}", headers=h, json={"password": "wrong-pass-1", "approve": True}).status_code, 403)
        ok = self.c.post(f"{url}/review/{aid}", headers=h, json={"password": "Dir-test-13579", "approve": True})
        self.assertEqual(ok.json()["status"], "APPROVED", ok.text)
        self.assertNotIn(aid, self.corp.notices_for({"lessor_dir"}))

    def test_6_lessor_token_links_by_login_id(self):
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import issue_claims_token
        lessor = Lessor.first(branch="main")
        token = issue_claims_token(f"lessor:{lessor.id}", "lessor", "main")
        self.assertEqual(self.corp._verify(token)["u"], lessor.username)

        # 승인자가 임대인이면 알림함에 결재 대기가 뜬다
        from corp_core import auth, sso
        from apps.rent_dist._rent3_core import notifications as nf
        store = self.corp.store
        auth.create_user(store, "dir2", "e1", "임원", "Dir-test-24680", must_change=False, actor="test", now="2026-01-01T00:00:00")
        sso.link(store, "e1", lessor.username, "dir2", "test", "2026-01-01T00:00:00")
        o = Outlay(branch="main", title="전기 공사", amount=3_100_000, expense_date="2026-10-04", category="repair_maint").save(action="t", app_source="test")
        self.c.post("/api/rent3_corp/expense-approvals", headers=self.h, json={"expense_id": o.id, "auto": True})
        items = nf.summary("lessor", lessor, lessor.branch, use_cache=False)["items"]
        self.assertTrue(any(i["kind"] == "corp_approval" and i["link"].startswith("/rent3_corp/?approval=") for i in items))

    def test_7_steps_fit_each_member_setup(self):
        from corp_core import auth
        store = self.corp.store
        cases = [   # (구성원 역할, 요청자 역할, 1,000만 원 이상에서 남는 승인 단계)
            (["대표"], "대표", []),
            (["대표", "임원"], "대표", [["임원"]]),
            (["대표", "경리"], "경리", [["대표"]]),
            (["대표", "임원", "경리"], "경리", [["임원"], ["대표"]]),
            (["대표", "임원"], "임원", [["대표"]]),
            (["대표", "대표", "임원"], "대표", [["임원"], ["대표"]]),
            (["경리"], "경리", [["임원"], ["대표"]]),          # 승인자가 아무도 없고 대표도 아니면 그대로
        ]
        for n, (roles, requester, expected) in enumerate(cases):
            eid = f"case{n}"
            store.add_entity({"id": eid, "name": eid, "authorized_shares": 0, "par_value": 5000, "initial_shares": 0, "capital": 0,
                              "corporate_no": "", "business_no": "", "rep_name": "", "hq_address": "", "fiscal_year_end_month": 12, "source_ref": eid})
            names = []
            for i, role in enumerate(roles):
                auth.create_user(store, f"{eid}u{i}", eid, role, "Case-test-112233", must_change=False, actor="test", now="2026-01-01T00:00:00")
                names.append(f"{eid}u{i}")
            who = names[roles.index(requester)]
            aid = store.db.execute("INSERT INTO approvals (entity_id,kind,title,amount,requester,status,steps,approvers_json) "
                                   "VALUES (?,'EXPENSE','t',20000000,?,'DRAFT',2,?)",
                                   (eid, who, '[["임원"],["대표"]]')).lastrowid
            self.corp.fit_steps(eid, aid, who, requester, "2026-01-01T00:00:00")
            row = store.db.execute("SELECT steps, approvers_json FROM approvals WHERE id=?", (aid,)).fetchone()
            self.assertEqual(__import__("json").loads(row["approvers_json"]), expected, (roles, requester))
            self.assertEqual(row["steps"], len(expected), (roles, requester))

    def test_8_sole_representative_spend_is_recorded_as_done(self):
        url = "/api/rent3_corp/expense-approvals"
        store = self.corp.store
        store.db.execute("UPDATE users SET active=0 WHERE entity_id='e1' AND role='임원'")
        store.db.commit()
        try:
            o = Outlay(branch="main", title="대표 단독", amount=12_000_000, expense_date="2026-10-05", category="repair_maint").save(action="t", app_source="test")
            r = self.c.post(url, headers=self.h, json={"expense_id": o.id, "auto": True}).json()
            self.assertTrue(r["self_approved"], r)
            self.assertEqual(r["approvers"], [])
            self.assertEqual({i["expense_id"]: i["status"] for i in self.c.get(url, headers=self.h).json()["items"]}[o.id], "SELF")
        finally:
            store.db.execute("UPDATE users SET active=1 WHERE entity_id='e1' AND role='임원'")
            store.db.commit()

    def test_9_checked_roles_set_the_range_and_invitations(self):
        from corp_core import auth
        from apps.rent_dist._rent3_core import Building
        store = self.corp.store
        store.add_entity({"id": "r1", "name": "역할시험", "authorized_shares": 0, "par_value": 5000, "initial_shares": 0, "capital": 0,
                          "corporate_no": "", "business_no": "", "rep_name": "", "hq_address": "", "fiscal_year_end_month": 12, "source_ref": "br_roles"})
        auth.create_user(store, "r1boss", "r1", "대표", "Role-test-998877", must_change=False, actor="test", now="2026-01-01T00:00:00")
        b = Building(branch="br_roles", building_name="역할빌딩", corp_roles=["대표", "임원"]).save(action="t", app_source="test")

        def fit():
            aid = store.db.execute("INSERT INTO approvals (entity_id,kind,title,amount,requester,status,steps,approvers_json) "
                                   "VALUES ('r1','EXPENSE','t',20000000,'r1boss','DRAFT',2,?)", ('[["임원"],["대표"]]',)).lastrowid
            self.corp.fit_steps("r1", aid, "r1boss", "대표", "2026-01-01T00:00:00")
            return store.db.execute("SELECT steps FROM approvals WHERE id=?", (aid,)).fetchone()["steps"]

        self.assertEqual(fit(), 1)          # 임원을 체크했으니 가입 전이어도 임원 승인은 남는다
        b.corp_roles = ["대표"]
        b.save(action="t", app_source="test")
        self.assertEqual(fit(), 0)          # 대표만 있는 법인
        h = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "r1boss", "password": "Role-test-998877"}).json()["token"]}
        r = self.c.post("/api/rent3_corp/users", headers=h, json={"username": "r1acc", "role": "경리"})
        self.assertEqual(r.status_code, 409, r.text)
        b.corp_roles = ["대표", "경리"]
        b.save(action="t", app_source="test")
        self.assertEqual(self.c.get("/api/rent3_corp/member-roles", headers=h).json()["missing"], ["경리"])
        r = self.c.post("/api/rent3_corp/users", headers=h, json={"username": "r1acc", "role": "경리"})
        self.assertEqual(r.status_code, 200, r.text)

    def test_z10_request_approve_then_pay_registers_the_expense(self):
        from corp_core import auth, sso
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import issue_claims_token
        url, store = "/api/rent3_corp/expense-requests", self.corp.store
        auth.create_user(store, "dir3", "e1", "임원", "Dir-test-55555", must_change=False, actor="test", now="2026-01-01T00:00:00")
        h = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "dir3", "password": "Dir-test-55555"}).json()["token"]}
        body = {"category": "repair_maint", "title": "방수 공사", "amount": 4_000_000, "expense_date": "2026-10-10"}
        before = len(Outlay.find(branch="main"))
        r = self.c.post(url, headers=self.h, json=body).json()
        rid = r["id"]
        self.assertEqual(len(Outlay.find(branch="main")), before)                      # 요청만으로는 지출이 아니다
        self.assertEqual(self.c.post(f"{url}/{rid}/paid", headers=self.h, json={"paid_date": "2026-10-11"}).status_code, 409)
        rv = self.c.get(f"/api/rent3_corp/expense-approvals/review/{r['approval_id']}", headers=h).json()
        self.assertFalse(rv["expense"]["paid"])
        pdf = "JVBERi0x"
        self.assertEqual(self.c.post(f"{url}/{rid}/file", headers=self.h, json={"filename": "q.pdf", "content_b64": pdf}).status_code, 200)
        ok = self.c.post(f"/api/rent3_corp/expense-approvals/review/{r['approval_id']}", headers=h, json={"password": "Dir-test-55555", "approve": True})
        self.assertEqual(ok.json()["status"], "APPROVED", ok.text)
        self.assertEqual({i["id"]: i["status"] for i in self.c.get(url, headers=self.h).json()["items"]}[rid], "TO_PAY")
        paid = self.c.post(f"{url}/{rid}/paid", headers=self.h, json={"paid_date": "2026-10-11"})
        self.assertEqual(paid.status_code, 200, paid.text)
        self.assertEqual(len(Outlay.find(branch="main")), before + 1)
        self.assertEqual(self.c.post(f"{url}/{rid}/paid", headers=self.h, json={"paid_date": "2026-10-11"}).status_code, 409)
        oid = paid.json()["outlay_id"]
        items = {i["expense_id"]: i["status"] for i in self.c.get("/api/rent3_corp/expense-approvals", headers=self.h).json()["items"]}
        self.assertEqual(items[oid], "APPROVED")
        self.assertEqual(len(self.c.get(f"/api/rent3_corp/expense-approvals/review/{r['approval_id']}", headers=h).json()["files"]), 1)
        # 반려하면 등록되지 않는다
        r2 = self.c.post(url, headers=self.h, json={**body, "title": "반려 건"}).json()
        self.c.post(f"/api/rent3_corp/expense-approvals/review/{r2['approval_id']}", headers=h, json={"password": "Dir-test-55555", "approve": False, "reason": "견적 과다"})
        self.assertEqual(self.c.post(f"{url}/{r2['id']}/paid", headers=self.h, json={"paid_date": "2026-10-11"}).status_code, 409)
        self.assertEqual(self.c.post(f"{url}/{r2['id']}/cancel", headers=self.h).status_code, 200)
        self.assertEqual(len(Outlay.find(branch="main")), before + 1)
        token = issue_claims_token(f"lessor:{Lessor.first(branch='main').id}", "lessor", "main")
        policy = self.c.get("/api/rent3_corp/expense-policy", headers={"Authorization": f"Bearer {token}"}).json()
        self.assertEqual((policy["registered"], policy["threshold"]), (True, 1_000_000))
        self.assertEqual(self.c.get("/api/rent3_corp/expense-policy").status_code, 403)

    def test_z11_rent3_backup_carries_the_corp_db(self):
        import sqlite3, tarfile
        from apps.rent_dist._rent3_core import backup
        with mock.patch.dict(os.environ, {"RENT3_CORP_DATA": self.corp.data_dir, "RENT3_BACKUP_DIR": tempfile.mkdtemp()}):
            made = backup.create()
            path = backup.path_for(made["name"])
            self.assertTrue(backup.verify(path)["ok"])
            out = tempfile.mkdtemp()
            backup.restore(path, out)
        db = sqlite3.connect(os.path.join(out, "_corp", "corp.db"))
        self.assertGreater(db.execute("SELECT COUNT(*) FROM users").fetchone()[0], 0)
        db.close()


if __name__ == "__main__":
    unittest.main()
