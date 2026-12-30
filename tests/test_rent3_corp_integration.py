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

    def test_z12_audit_hardening_restore_gate_policy_password_and_rollback(self):
        """검토 보완 7종: 기존 corp.db 덮어쓰기 복원, 법인별 단일입력 차단, 지점별 policy, 비밀번호 잠금/감사로그, 지급 롤백, r3_back/tax 프론트 방어."""
        import sqlite3
        from corp_core import auth
        from apps.rent_dist._rent3_core import backup
        from apps.rent_dist._rent3_core.authz import issue_claims_token

        store = self.corp.store

        # 1) 미연동 단독 법인이 추가돼도 지점 연동 법인(e1)의 단일 입력 차단(409)은 유지되어야 한다
        store.add_entity({"id": "solo_e", "name": "단독법인", "authorized_shares": 0, "par_value": 5000, "initial_shares": 0, "capital": 0,
                          "corporate_no": "", "business_no": "", "rep_name": "", "hq_address": "", "fiscal_year_end_month": 12, "source_ref": ""})
        auth.create_user(store, "soloboss", "solo_e", "대표", "Solo-test-99999", must_change=False, actor="test", now="2026-01-01T00:00:00")
        self.assertEqual(self.c.post("/api/rent3_corp/expenses", headers=self.h, json={"title": "blocked"}).status_code, 409)
        self.assertEqual(self.c.post("/api/rent3_corp/payments", headers=self.h, json={}).status_code, 409)

        # 2) expense-policy: 관리인 원격지원 토큰도 ?branch= 기준으로 법인 등록 여부를 정확히 반환한다
        adm_tok = issue_claims_token("admin", "admin", None)
        p_main = self.c.get("/api/rent3_corp/expense-policy?branch=main", headers={"Authorization": f"Bearer {adm_tok}"}).json()
        p_none = self.c.get("/api/rent3_corp/expense-policy?branch=no_such_branch", headers={"Authorization": f"Bearer {adm_tok}"}).json()
        self.assertTrue(p_main["registered"])
        self.assertFalse(p_none["registered"])

        # 3) decide(): 승인 시 가짜 LOGIN 감사로그를 쌓지 않고, MAX_FAILS 오입력 시 429 잠금 메시지를 반환한다
        auth.create_user(store, "dir_lock", "e1", "임원", "Lock-test-24680", must_change=False, actor="test", now="2026-01-01T00:00:00")
        h_lock = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "dir_lock", "password": "Lock-test-24680"}).json()["token"]}
        o_dec = Outlay(branch="main", title="승인감사검증", amount=1_200_000, expense_date="2026-10-08", category="repair_maint").save(action="t", app_source="test")
        aid_dec = self.c.post("/api/rent3_corp/expense-approvals", headers=self.h, json={"expense_id": o_dec.id}).json()["approval_id"]
        login_logs_before = store.db.execute("SELECT COUNT(*) c FROM audit_log WHERE actor='dir_lock' AND action='LOGIN'").fetchone()["c"]
        ok_dec = self.c.post(f"/api/rent3_corp/expense-approvals/review/{aid_dec}", headers=h_lock, json={"password": "Lock-test-24680", "approve": True})
        self.assertEqual(ok_dec.status_code, 200, ok_dec.text)
        login_logs_after = store.db.execute("SELECT COUNT(*) c FROM audit_log WHERE actor='dir_lock' AND action='LOGIN'").fetchone()["c"]
        self.assertEqual(login_logs_after, login_logs_before)

        o_lock = Outlay(branch="main", title="잠금검증", amount=1_300_000, expense_date="2026-10-09", category="repair_maint").save(action="t", app_source="test")
        aid_lock = self.c.post("/api/rent3_corp/expense-approvals", headers=self.h, json={"expense_id": o_lock.id}).json()["approval_id"]
        for _ in range(auth.MAX_FAILS):
            r_bad = self.c.post(f"/api/rent3_corp/expense-approvals/review/{aid_lock}", headers=h_lock, json={"password": "wrong-pw", "approve": True})
            self.assertEqual(r_bad.status_code, 403)
        r_429 = self.c.post(f"/api/rent3_corp/expense-approvals/review/{aid_lock}", headers=h_lock, json={"password": "Lock-test-24680", "approve": True})
        self.assertEqual(r_429.status_code, 429, r_429.text)
        self.assertIn("잠겼습니다", r_429.json()["detail"])

        # 4) 미연동 법인(source_ref="")의 선결재 지급 완료는 409 로 차단해 고아 Outlay 생성을 막는다
        h_solo = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "soloboss", "password": "Solo-test-99999"}).json()["token"]}
        sr = self.c.post("/api/rent3_corp/expense-requests", headers=h_solo, json={"category": "repair_maint", "title": "단독지출", "amount": 2_000_000, "expense_date": "2026-10-12"}).json()
        before_empty = len(Outlay.find(branch=""))
        r_solo_pay = self.c.post(f"/api/rent3_corp/expense-requests/{sr['id']}/paid", headers=h_solo, json={"paid_date": "2026-10-12"})
        self.assertEqual(r_solo_pay.status_code, 409, r_solo_pay.text)
        self.assertEqual(len(Outlay.find(branch="")), before_empty)

        # 5) restore_live: 기존 corp.db 가 이미 존재해도 백업 시점의 corp.db 로 정상 덮어쓰고, pre_backup 에는 복원 직전 상태를 보존한다
        bk_dir = tempfile.mkdtemp(prefix="corp_restore_bk_")
        try:
            with mock.patch.dict(os.environ, {"RENT3_CORP_DATA": self.corp.data_dir, "RENT3_BACKUP_DIR": bk_dir}):
                snap = backup.create()
                snap_path = backup.path_for(snap["name"])
                # 백업 이후에 추가된 사용자
                auth.create_user(store, "after_bk_user", "e1", "경리", "After-bk-12345", must_change=False, actor="test", now="2026-01-01T00:00:00")
                self.assertIsNotNone(store.db.execute("SELECT 1 FROM users WHERE username='after_bk_user'").fetchone())
                res = backup.restore_live(snap_path, create_pre_backup=True)
                # 복원 후에는 백업 이후 추가됐던 사용자가 사라져야 한다
                self.assertIsNone(store.db.execute("SELECT 1 FROM users WHERE username='after_bk_user'").fetchone())
                # 복원 직전 안전 백업(pre_backup) 안에는 복원 전 사용자(after_bk_user)가 보존돼 있어야 한다
                pre_out = tempfile.mkdtemp(prefix="corp_pre_out_")
                try:
                    backup.restore(backup.path_for(res["pre_backup"]), pre_out)
                    pre_db = sqlite3.connect(os.path.join(pre_out, "_corp", "corp.db"))
                    self.assertIsNotNone(pre_db.execute("SELECT 1 FROM users WHERE username='after_bk_user'").fetchone())
                    pre_db.close()
                finally:
                    shutil.rmtree(pre_out, ignore_errors=True)
        finally:
            shutil.rmtree(bk_dir, ignore_errors=True)

        # 6) 프론트엔드 방어 훅 검증
        root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
        with open(os.path.join(root, "shared_ui", "r3_back.js"), encoding="utf-8") as bf:
            bjs = bf.read()
        for needle in ("goingTimer", "leaving: leaving", "pagehide"):
            self.assertIn(needle, bjs, needle)
        with open(os.path.join(root, "apps", "rent_dist", "rent3_lessor", "frontend", "tax.js"), encoding="utf-8") as tf:
            tjs = tf.read()
        self.assertIn("policy.threshold != null", tjs)
        self.assertIn("/api/rent3_corp/expense-policy?branch=", tjs)
        with open(os.path.join(root, "apps", "rent_dist", "rent3_lessor", "frontend", "app.js"), encoding="utf-8") as af:
            ajs = af.read()
        self.assertIn("e.status === 403", ajs)
        self.assertIn("R3Back.leaving()", ajs)

    def test_z13_governance_crud_rep_only_and_audit_chain(self):
        """지배구조 탭: 대표 전용 자본금/결의기준 수정, 주주·임원(임기)·결의서 등록/삭제, 비대표 403 차단, 감사로그 검증."""
        from corp_core import audit, auth

        store = self.corp.store
        auth.create_user(store, "gov_dir", "e1", "임원", "Gov-dir-12345", must_change=False, actor="test", now="2026-01-01T00:00:00")
        h_dir = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "gov_dir", "password": "Gov-dir-12345"}).json()["token"]}

        # 1) 비대표(임원)는 등록·수정·삭제 모두 403 차단, 조회(GET)는 허용
        self.assertEqual(self.c.get("/api/rent3_corp/governance", headers=h_dir).status_code, 200)
        self.assertEqual(self.c.post("/api/rent3_corp/governance/entity", headers=h_dir, json={"capital": 10_000_000, "shareholder_approval_threshold": 50_000_000}).status_code, 403)
        self.assertEqual(self.c.post("/api/rent3_corp/governance/shareholders", headers=h_dir, json={"name": "김주주", "shares": 100}).status_code, 403)
        self.assertEqual(self.c.post("/api/rent3_corp/governance/directors", headers=h_dir, json={"name": "이이사", "role": "DIRECTOR"}).status_code, 403)
        self.assertEqual(self.c.post("/api/rent3_corp/governance/resolutions", headers=h_dir, json={"kind": "OTHER", "resolved_on": "2026-12-25", "title": "t"}).status_code, 403)

        # 2) 대표: 자본금·결의 기준 수정 + 주주·임원(임기 검증)·결의서 등록
        r_ent = self.c.post("/api/rent3_corp/governance/entity", headers=self.h, json={"capital": 50_000_000, "shareholder_approval_threshold": 30_000_000})
        self.assertEqual(r_ent.status_code, 200, r_ent.text)

        sh1 = self.c.post("/api/rent3_corp/governance/shareholders", headers=self.h, json={"name": "김종심", "shares": 1000})
        self.assertEqual(sh1.status_code, 200, sh1.text)
        sh_id = sh1.json()["id"]

        # 임기 종료일이 시작일보다 빠르면 400
        self.assertEqual(
            self.c.post("/api/rent3_corp/governance/directors", headers=self.h, json={"name": "김종심", "role": "REP", "term_start": "2026-01-01", "term_end": "2025-12-31"}).status_code,
            400,
        )
        d1 = self.c.post("/api/rent3_corp/governance/directors", headers=self.h, json={"name": "김종심", "role": "REP", "term_start": "2026-01-01", "term_end": "2029-01-01"})
        self.assertEqual(d1.status_code, 200, d1.text)
        dir_id = d1.json()["id"]

        res1 = self.c.post("/api/rent3_corp/governance/resolutions", headers=self.h, json={
            "kind": "PROPERTY_DEAL", "resolved_on": "2026-12-25", "title": "건물 리모델링 승인", "amount": 40_000_000, "evidence_ref": "이사회 의사록 2026-01호",
        })
        self.assertEqual(res1.status_code, 200, res1.text)
        res_id = res1.json()["id"]

        g = self.c.get("/api/rent3_corp/governance", headers=self.h).json()
        self.assertEqual(g["entity"]["capital"], 50_000_000)
        self.assertEqual(g["entity"]["shareholder_approval_threshold"], 30_000_000)
        self.assertTrue(any(x["id"] == sh_id and x["name"] == "김종심" for x in g["shareholders"]))
        self.assertTrue(any(x["id"] == dir_id and x["term_end"] == "2029-01-01" for x in g["directors"]))
        self.assertTrue(any(x["id"] == res_id and x["evidence_ref"] == "이사회 의사록 2026-01호" for x in g["resolutions"]))

        # 3) 결의서 의사록 PDF 파일 첨부 · 열람 · 권한 검증 · 삭제
        pdf_b64 = "JVBERi0xLjQK"  # %PDF-1.4\n
        self.assertEqual(self.c.post(f"/api/rent3_corp/governance/resolutions/{res_id}/file", headers=h_dir, json={"filename": "m.pdf", "content_b64": pdf_b64}).status_code, 403)
        self.assertEqual(self.c.post(f"/api/rent3_corp/governance/resolutions/{res_id}/file", headers=self.h, json={"filename": "bad.txt", "content_b64": pdf_b64}).status_code, 400)
        up = self.c.post(f"/api/rent3_corp/governance/resolutions/{res_id}/file", headers=self.h, json={"filename": "minutes_2026_01.pdf", "content_b64": pdf_b64})
        self.assertEqual(up.status_code, 200, up.text)
        fl = self.c.get("/api/rent3_corp/governance/resolutions/files", headers=h_dir).json()["files"]
        self.assertEqual(len(fl[str(res_id)]), 1)
        fid = fl[str(res_id)][0]["id"]
        dl = self.c.get(f"/api/rent3_corp/governance/resolutions/file/{fid}", headers=h_dir)
        self.assertEqual(dl.status_code, 200)
        self.assertTrue(dl.content.startswith(b"%PDF-"))
        self.assertEqual(self.c.delete(f"/api/rent3_corp/governance/resolutions/file/{fid}", headers=h_dir).status_code, 403)
        self.assertEqual(self.c.delete(f"/api/rent3_corp/governance/resolutions/file/{fid}", headers=self.h).status_code, 200)

        # 4) 삭제 및 감사로그 해시 체인 무결성 확인
        self.assertEqual(self.c.delete(f"/api/rent3_corp/governance/shareholders/{sh_id}", headers=self.h).status_code, 200)
        self.assertEqual(self.c.delete(f"/api/rent3_corp/governance/directors/{dir_id}", headers=self.h).status_code, 200)
        self.assertEqual(self.c.delete(f"/api/rent3_corp/governance/resolutions/{res_id}", headers=self.h).status_code, 200)
        self.assertTrue(audit.verify(store, "e1")["ok"])

        # 5) UI 훅 확인
        with open(os.path.join(self.corp.web_dir, "index.html"), encoding="utf-8") as f:
            html = f.read()
        for needle in ("r3GovSaveEnt", "r3GovAddSh", "r3GovAddDir", "r3GovAddRes", "r3GovUploadResFile", "r3GovOpenResFile", "r3GovDelResFile", "gvResFile", "gvDirStart", "gvDirEnd", "이사회 · 주주총회 결의서", "일반 지출 (경비)", "보증금 반환", "<select id=ak onchange='r3ApKindNote()'>", "akNote", "주주총회 결의서(증빙 포함) 필수"):
            self.assertIn(needle, html, needle)

    def test_z14_corporate_expense_categories_mapped_and_vat_rules(self):
        """법인 일반경비 분류가 Rent3·법인 계정과목·부가세 불공제·관리비 산출근거 제외 규칙과 모두 일치한다."""
        from apps.rent_dist._rent3_core import EXPENSE_CATEGORIES, Outlay
        from apps.rent_dist.rent3_lessor.routers.tax import MGMT_FEE_EXCLUDED
        from corp_core import expenses as ex

        amap = ex.load_account_map()
        for code in EXPENSE_CATEGORIES:
            acc = ex.account_of(code, amap)
            self.assertIsNotNone(acc["code"], f"account_map.json 누락: {code}")
            self.assertNotEqual(acc["name"], "미분류", f"미분류: {code}")

        # 부가세 불공제 항목 (급여·이자·세금과공과) vs 공제 가능 항목 (전산·세무기장)
        for non_vat in ("salary", "interest_expense", "taxes_dues"):
            o = Outlay(branch="main", category=non_vat, title="t", amount=110_000, evidence_type="TAX_INVOICE")
            self.assertFalse(o.is_vat_deductible, non_vat)
            self.assertIn(non_vat, MGMT_FEE_EXCLUDED)
        for vat_ok in ("it_software", "tax_accounting", "goods_cost", "office_admin", "advertising"):
            o = Outlay(branch="main", category=vat_ok, title="t", amount=110_000, evidence_type="TAX_INVOICE")
            self.assertTrue(o.is_vat_deductible, vat_ok)
            self.assertIn(vat_ok, MGMT_FEE_EXCLUDED)

        with open("apps/rent_dist/rent3_lessor/frontend/tax.js", encoding="utf-8") as f:
            tjs = f.read()
        self.assertIn("건물·임대 공용경비", tjs)
        self.assertIn("법인·일반 사업경비", tjs)

    def test_z15_all_8_corporate_and_expense_features(self):
        """8종 통합 검증: 영수증 첨부·AI OCR·CSV/엑셀 일괄·임대외매출·보증금/간주임대료·4분기 부가세·마감잠금/체크리스트/ZIP·세무일정."""
        import base64
        import io
        import zipfile
        import openpyxl  # type: ignore[import-untyped]
        from fastapi.responses import JSONResponse
        from core.errors import DomainError, Forbidden
        from apps.rent_dist._rent3_core import expense_import
        from apps.rent_dist.rent3_lessor.routers import tax as lessor_tax
        from corp_core import audit, auth

        lapp = FastAPI()
        lapp.include_router(lessor_tax.router, prefix="/api/rent3_lessor")
        @lapp.exception_handler(DomainError)
        async def _de(_req, exc): return JSONResponse(status_code=400, content={"detail": str(exc)})
        @lapp.exception_handler(Forbidden)
        async def _fe(_req, exc): return JSONResponse(status_code=403, content={"detail": str(exc)})
        lc = TestClient(lapp)

        store = self.corp.store
        pdf_bytes = b"%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF"
        pdf_b64 = base64.b64encode(pdf_bytes).decode("ascii")

        # 1) Feature 3: 소액 지출(55,000원) 등록 + 영수증 PDF 첨부/열람 + 잘못된 파일 차단 + rent3_corp 연동 열람
        r_out = lc.post("/api/rent3_lessor/outlays", json={
            "branch": "main", "category": "it_software", "title": "클라우드 월 이용료",
            "amount": 55_000, "vendor": "AWS Korea", "expense_date": "2026-08-10", "evidence_type": "CARD",
        })
        self.assertEqual(r_out.status_code, 200, r_out.text)
        oid = r_out.json()["outlay"]["id"]
        self.assertEqual(
            lc.post(f"/api/rent3_lessor/outlays/{oid}/receipt", json={
                "branch": "main", "filename": "bad.pdf", "content_b64": base64.b64encode(b"NOT_A_PDF").decode("ascii"),
            }).status_code,
            400,
        )
        r_up = lc.post(f"/api/rent3_lessor/outlays/{oid}/receipt", json={
            "branch": "main", "filename": "aws_2026_08.pdf", "content_b64": pdf_b64,
        })
        self.assertEqual(r_up.status_code, 200, r_up.text)
        fid = r_up.json()["file"]["id"]
        r_dl = lc.get(f"/api/rent3_lessor/outlays/{oid}/receipt/{fid}?branch=main")
        self.assertEqual(r_dl.status_code, 200)
        self.assertTrue(r_dl.content.startswith(b"%PDF-"))

        # 법인 앱에서도 Rent3 영수증 목록·열람 확인
        rc_list = self.c.get("/api/rent3_corp/expense-receipts", headers=self.h)
        self.assertEqual(rc_list.status_code, 200, rc_list.text)
        self.assertIn(oid, rc_list.json()["receipts"])
        rc_dl = self.c.get(f"/api/rent3_corp/expense-receipts/rent3/{oid}/{fid}", headers=self.h)
        self.assertEqual(rc_dl.status_code, 200)
        self.assertTrue(rc_dl.content.startswith(b"%PDF-"))

        # 2) Feature 1: AI OCR 정규화(월별 공동전기 2건 + 중복 감지) & 일괄 등록 + 영수증 첨부
        ocr_norm = expense_import._normalize_ocr_items([
            {"expense_date": "2026-01-25", "title": "2026년 1월 공동전기료", "amount": 142_000, "category": "electric_common", "vendor": "한국전력공사", "evidence_type": "TAX_INVOICE"},
            {"expense_date": "2026-02-25", "title": "2026년 2월 공동전기료", "amount": 138_500, "category": "unknown_cat", "vendor": "한국전력공사", "evidence_type": "TAX_INVOICE"},
            {"expense_date": "2026-08-10", "title": "클라우드 중복", "amount": 55_000, "category": "it_software", "vendor": "AWS", "evidence_type": "CARD"},
        ], "main")
        self.assertEqual(len(ocr_norm), 3)
        self.assertEqual(ocr_norm[1]["category"], "electric_common")
        self.assertTrue(ocr_norm[2]["duplicate"])
        r_bulk = lc.post("/api/rent3_lessor/outlays/bulk", json={
            "branch": "main",
            "items": [
                {"category": "electric_common", "title": "2026년 1월 공동전기료", "amount": 142_000, "vendor": "한국전력공사", "expense_date": "2026-01-25", "evidence_type": "TAX_INVOICE"},
                {"category": "electric_common", "title": "2026년 2월 공동전기료", "amount": 138_500, "vendor": "한국전력공사", "expense_date": "2026-02-25", "evidence_type": "TAX_INVOICE"},
            ],
            "attach_filename": "kepco_2026.pdf",
            "attach_b64": pdf_b64,
        })
        self.assertEqual(r_bulk.status_code, 200, r_bulk.text)
        self.assertEqual(r_bulk.json()["count"], 2)
        self.assertEqual(len(r_bulk.json()["outlays"][0]["receipt_files"]), 1)

        # 3) Feature 2: 법인카드 CSV + 은행통장 XLSX 파싱 미리보기 (취소·입금 제외, 자동분류, 중복표시)
        csv_body = "승인일자,가맹점명,이용금액,승인구분,업종\n2026-03-05,GS칼텍스 강남주유소,28000,정상,주유소\n2026-03-06,취소테스트,50000,승인취소,기타\n2026-08-10,AWS Korea,55000,정상,클라우드\n"
        r_csv = lc.post("/api/rent3_lessor/outlays/import-preview", json={
            "branch": "main", "filename": "corp_card_202603.csv",
            "content_b64": base64.b64encode(csv_body.encode("utf-8-sig")).decode("ascii"),
        })
        self.assertEqual(r_csv.status_code, 200, r_csv.text)
        cj = r_csv.json()
        self.assertEqual(cj["detected_source"], "CARD")
        self.assertEqual(len(cj["items"]), 2)
        self.assertEqual(cj["items"][0]["category"], "vehicle")
        self.assertTrue(cj["items"][1]["duplicate"])

        wb = openpyxl.Workbook()
        ws = wb.active
        assert ws is not None
        ws.append(["거래일자", "기재내용", "입금액", "출금액", "비고"])
        ws.append(["2026-04-10", "한빛세무회계 기장료", 0, 220000, "세무기장"])
        ws.append(["2026-04-11", "임차료 입금", 500000, 0, "수입"])
        xbuf = io.BytesIO()
        wb.save(xbuf)
        r_xlsx = lc.post("/api/rent3_lessor/outlays/import-preview", json={
            "branch": "main", "filename": "bank_202604.xlsx",
            "content_b64": base64.b64encode(xbuf.getvalue()).decode("ascii"),
        })
        self.assertEqual(r_xlsx.status_code, 200, r_xlsx.text)
        xj = r_xlsx.json()
        self.assertEqual(xj["detected_source"], "BANK")
        self.assertEqual(len(xj["items"]), 1)
        self.assertEqual(xj["items"][0]["category"], "tax_accounting")

        # 4) Feature 4: 임대 외 매출 (SW 이용료 과세 + 면세) → 손익계산서 합산 검증
        r_or1 = self.c.post("/api/rent3_corp/other-revenues", headers=self.h, json={
            "revenue_date": "2026-05-15", "category": "SW_SUBSCRIPTION", "title": "SaaS 연간 구독료",
            "customer": "에이비씨상사", "supply_amount": 1_000_000, "tax_type": "TAXABLE",
        })
        self.assertEqual(r_or1.status_code, 200, r_or1.text)
        self.assertEqual(r_or1.json()["vat_amount"], 100_000)
        r_or2 = self.c.post("/api/rent3_corp/other-revenues", headers=self.h, json={
            "revenue_date": "2026-05-20", "category": "OTHER_REVENUE", "title": "도서 출판 면세매출",
            "customer": "서점", "supply_amount": 200_000, "tax_type": "EXEMPT",
        })
        self.assertEqual(r_or2.status_code, 200, r_or2.text)
        pnl = self.c.get("/api/rent3_corp/reports/pnl?year=2026", headers=self.h).json()
        self.assertEqual(pnl["revenue"]["임대 외 매출"], 1_200_000)

        # 5) Feature 5: 임차보증금 원장 동기화 + 반환 기록 + 간주임대료 계산
        r_dsync = self.c.post("/api/rent3_corp/deposits/sync-from-contracts", headers=self.h, json={})
        self.assertEqual(r_dsync.status_code, 200, r_dsync.text)
        r_dadd = self.c.post("/api/rent3_corp/deposits", headers=self.h, json={
            "unit_no": "101", "tenant_name": "테스트상가", "event_type": "RECEIVE",
            "event_date": "2026-03-01", "amount": 20_000_000, "memo": "상가 보증금 수납",
        })
        self.assertEqual(r_dadd.status_code, 200, r_dadd.text)
        dep = self.c.get("/api/rent3_corp/deposits?year=2026", headers=self.h).json()
        self.assertGreaterEqual(dep["totals"]["ledger_balance"], 20_000_000)
        self.assertIn("quarters", dep["deemed_rent"])

        # 6) Feature 6: Rent3 & 법인 4분기 부가세 요약 검증
        tsum = lc.get("/api/rent3_lessor/tax/summary?branch=main&year=2026").json()
        self.assertEqual(len(tsum["vat_quarters"]), 4)
        self.assertIn("deemed_rent_summary", tsum)
        vq = self.c.get("/api/rent3_corp/reports/vat-quarters?year=2026", headers=self.h).json()
        self.assertEqual(len(vq["quarters"]), 4)
        # 2분기(4~6월)에 SW 과세 매출세액 100,000원이 반영돼야 한다
        self.assertEqual(vq["quarters"][1]["output_vat_other"], 100_000)

        # 7) Feature 7: 마감 체크리스트 + 월 잠금(Rent3 & Corp 쓰기 차단) + 대표 전용 해제 + 영수증 포함 세무사 ZIP
        chk = self.c.get("/api/rent3_corp/closing/checklist?start=2026-01&end=2026-12", headers=self.h).json()
        self.assertEqual(len(chk["checks"]), 6)
        self.assertEqual(len(chk["months"]), 12)

        r_lock = self.c.post("/api/rent3_corp/closing/lock", headers=self.h, json={"yms": ["2026-09"], "note": "9월 세무사 마감"})
        self.assertEqual(r_lock.status_code, 200, r_lock.text)
        self.assertEqual(r_lock.json()["locked"], ["2026-09"])

        # 잠긴 2026-09월은 법인 임대외매출·보증금·Rent3 지출 모두 409 차단
        self.assertEqual(self.c.post("/api/rent3_corp/other-revenues", headers=self.h, json={
            "revenue_date": "2026-09-10", "category": "HARDWARE_SALES", "title": "잠김테스트", "supply_amount": 100_000,
        }).status_code, 409)
        self.assertEqual(self.c.post("/api/rent3_corp/deposits", headers=self.h, json={
            "event_type": "RECEIVE", "event_date": "2026-09-10", "amount": 1_000_000,
        }).status_code, 409)
        self.assertEqual(lc.post("/api/rent3_lessor/outlays", json={
            "branch": "main", "category": "other", "title": "잠긴월 지출", "amount": 10_000, "expense_date": "2026-09-10",
        }).status_code, 409)

        # 비대표(경리)는 마감 해제 불가(403), 대표는 사유 입력 후 해제(200)
        auth.create_user(store, "cls_acc", "e1", "경리", "Cls-acc-12345", must_change=False, actor="test", now="2026-01-01T00:00:00")
        h_acc = {"Authorization": "Bearer " + self.c.post("/api/rent3_corp/login", json={"username": "cls_acc", "password": "Cls-acc-12345"}).json()["token"]}
        self.assertEqual(self.c.post("/api/rent3_corp/closing/unlock", headers=h_acc, json={"ym": "2026-09", "reason": "수정"}).status_code, 403)
        self.assertEqual(self.c.post("/api/rent3_corp/closing/unlock", headers=self.h, json={"ym": "2026-09", "reason": "누락 영수증 추가"}).status_code, 200)

        # 자산 1건 등록(감가상각 대상) → 04_감가상각.csv와 04b_보증금원장.csv에 실제 데이터 행이 담겨야 한다
        r_ast = self.c.post("/api/rent3_corp/assets", headers=self.h, json={
            "name": "시험 본관 건물", "kind": "BUILDING", "acquired_on": "2020-01", "cost": 400_000_000, "life_years": 40,
        })
        self.assertEqual(r_ast.status_code, 200, r_ast.text)

        # 영수증 포함 세무사 패키지 ZIP 검증
        r_pkg = self.c.get("/api/rent3_corp/package-full?start=2026-01&end=2026-12", headers=self.h)
        self.assertEqual(r_pkg.status_code, 200, r_pkg.text)
        with zipfile.ZipFile(io.BytesIO(r_pkg.content), "r") as zf:
            names = zf.namelist()
            for req_name in ("02b_임대외매출.csv", "04_감가상각.csv", "04b_보증금원장.csv", "04c_보증금_거래이력.csv", "05b_간주임대료_추정.json", "05c_분기부가세_요약.json", "08_마감체크리스트.json", "MANIFEST_sha256.json"):
                self.assertIn(req_name, names)
            dep_csv = zf.read("04_감가상각.csv").decode("utf-8-sig")
            self.assertIn("시험 본관 건물", dep_csv)
            self.assertIn("10000000", dep_csv)  # 연 1,000만 원 상각
            dep_ledger_csv = zf.read("04b_보증금원장.csv").decode("utf-8-sig")
            self.assertGreaterEqual(len([ln for ln in dep_ledger_csv.splitlines() if ln.strip()]), 2)
            receipt_entries = [n for n in names if n.startswith("receipts/") and n.endswith(".pdf")]
            self.assertGreaterEqual(len(receipt_entries), 1, names)

        # 9) 회의록(의사록) 직접 작성 → A4 PDF 자동 생성 및 결의서 자동 첨부 (대표 전용)
        self.assertEqual(self.c.post("/api/rent3_corp/governance/resolutions/compose", headers=h_acc, json={
            "meeting_type": "AGM", "kind": "OTHER", "resolved_on": "2026-03-25",
            "title": "비대표 차단", "body": "테스트",
        }).status_code, 403)
        r_mn = self.c.post("/api/rent3_corp/governance/resolutions/compose", headers=self.h, json={
            "meeting_type": "AGM", "kind": "OTHER", "resolved_on": "2026-03-25",
            "meeting_time": "14:00 ~ 15:00", "location": "본점 회의실", "doc_no": "제2026-01호",
            "title": "제1호 의안: 2026년도 임원 보수 한도 승인의 건", "amount": 50_000_000,
            "attendance": "발행주식총수 10,000주 중 10,000주 출석(100%)",
            "body": "출석 주주 전원 찬성으로 이사 보수 한도 연 5,000만 원을 원안대로 가결하다.",
            "signers": "의장 대표이사 김종심, 이사 김영남, 감사 민선식",
        })
        self.assertEqual(r_mn.status_code, 200, r_mn.text)
        mn_fid = r_mn.json()["file_id"]
        self.assertIsNotNone(mn_fid)
        r_mndl = self.c.get(f"/api/rent3_corp/governance/resolutions/file/{mn_fid}", headers=h_acc)
        self.assertEqual(r_mndl.status_code, 200)
        self.assertTrue(r_mndl.content.startswith(b"%PDF-"))
        self.assertGreater(len(r_mndl.content), 1000)

        # 소규모·1인 법인 주주 전원 서면결의서(WRITTEN) PDF 생성 검증
        r_wr = self.c.post("/api/rent3_corp/governance/resolutions/compose", headers=self.h, json={
            "meeting_type": "WRITTEN", "kind": "OTHER", "resolved_on": "2026-03-26",
            "doc_no": "서면-2026-01호", "title": "1인 주주 서면결의(임원 보수 승인)",
            "attendance": "발행주식총수 10,000주 중 10,000주 전원 서면 동의",
            "body": "상법 제363조 제4항에 따라 주주 전원 서면 동의로 가결한다.",
            "signers": "주주 김종심 (10,000주)",
        })
        self.assertEqual(r_wr.status_code, 200, r_wr.text)
        self.assertIn("주주_전원_서면결의서", r_wr.json()["filename"])
        r_wrdl = self.c.get(f"/api/rent3_corp/governance/resolutions/file/{r_wr.json()['file_id']}", headers=h_acc)
        self.assertEqual(r_wrdl.status_code, 200)
        self.assertTrue(r_wrdl.content.startswith(b"%PDF-"))

        # 8) Feature 8: 법인 세무·지배구조 D-day 캘린더 + 감사로그 무결성 + UI 훅 검증
        cal = self.c.get("/api/rent3_corp/tax-calendar", headers=self.h).json()
        self.assertGreater(len(cal["items"]), 0)
        self.assertTrue(any(it["category"] in ("부가세", "원천세", "법인세") for it in cal["items"]))
        self.assertTrue(audit.verify(store, "e1")["ok"])

        with open(os.path.join(self.corp.web_dir, "index.html"), encoding="utf-8") as f:
            html = f.read()
        for needle in ("기타매출", "보증금", "법인 필수 세무 · 지배구조 일정", "세무사 전달 전 마감 체크리스트", "월별 마감 잠금 상태", "r3DlFullPkg", "r3OpenExpReceipt", "r3GovComposeMinutes", "주주 전원 서면결의서"):
            self.assertIn(needle, html, needle)

    def test_z16_income_tax_rooms_filter_prunes_corp_ledger_and_deposits(self):
        """건물 설정의 법인세/종소세 신고 대상 호실(income_tax_rooms) 지정 시 청구·수납·보증금 원장·ZIP에서 제외 호실이 모두 빠진다."""
        import io
        import zipfile
        from apps.rent_dist._rent3_core import Building

        bldg = Building.first(branch="main")
        assert bldg is not None
        orig_rooms = list(bldg.income_tax_rooms or [])
        all_led = self.c.get("/api/rent3_corp/ledger", headers=self.h).json()
        all_units = sorted({str(r["unit_no"]) for r in all_led})
        self.assertGreater(len(all_units), 1)
        keep_unit = all_units[0]

        try:
            bldg.income_tax_rooms = [keep_unit]
            bldg.save(action="test_filter_rooms", app_source="test")
            # auto_sync 트리거: buildings.json 변경 감지 → 제외 호실 정리
            led = self.c.get("/api/rent3_corp/ledger", headers=self.h).json()
            self.assertTrue(len(led) >= 1)
            self.assertTrue(all(str(r["unit_no"]) == keep_unit for r in led), led)

            dep = self.c.get("/api/rent3_corp/deposits?year=2026", headers=self.h).json()
            synced_bals = [b for b in dep["balances"] if b["status"] != "MANUAL"]
            self.assertTrue(all(str(b["unit_no"]) == keep_unit for b in synced_bals), synced_bals)

            pays = self.c.get("/api/rent3_corp/payments", headers=self.h).json()
            synced_pays = [p for p in pays if not str(p["source_id"]).startswith("manual:")]
            self.assertTrue(all(str(p["unit_no"]) == keep_unit for p in synced_pays), synced_pays)

            r_pkg = self.c.get("/api/rent3_corp/package-full?start=2026-01&end=2026-12", headers=self.h)
            self.assertEqual(r_pkg.status_code, 200)
            with zipfile.ZipFile(io.BytesIO(r_pkg.content), "r") as zf:
                dep_csv = zf.read("04b_보증금원장.csv").decode("utf-8-sig")
                for u in all_units[1:]:
                    self.assertNotIn(f"\n{u},", dep_csv)
        finally:
            bldg.income_tax_rooms = orig_rooms
            bldg.save(action="test_restore_rooms", app_source="test")
            self.c.get("/api/rent3_corp/ledger", headers=self.h)

    def test_z17_usability_polish_and_contest_plan_sync(self):
        """법인·임대인 UX 개선(한글화·절차가이드·자산등록·부가세미리보기·지출힌트)과 공모전 계획서 동기화를 검증한다."""
        with open(os.path.join(self.corp.web_dir, "index.html"), encoding="utf-8") as f:
            corp_html = f.read()
        for needle in (
            "r3GoLessor",
            "임대인 화면",
            "r3ToggleCalStep",
            "CAL_PROCEDURES",
            "r3AddAsset",
            "r3PreviewOtherRev",
            "EVID_KO",
            "INV_ST_KO",
            "ASSET_KIND_KO",
        ):
            self.assertIn(needle, corp_html, needle)

        with open("apps/rent_dist/rent3_lessor/frontend/tax.js", encoding="utf-8") as f:
            tax_js = f.read()
        for needle in ("outCatHint", "CAT_HINTS", "DEFAULT_CAT_HINT"):
            self.assertIn(needle, tax_js, needle)

        with open("docs/공모전/rent3_공모전출품계획.md", encoding="utf-8") as f:
            md = f.read()
        with open("apps/rent_dist/rent3/frontend/contest-plan.html", encoding="utf-8") as f:
            c_html = f.read()
        for needle in ("2026-12-26", "rent3_corp", "주택임대사업자", "주주 전원 서면결의서"):
            self.assertIn(needle, md, f"md missing {needle}")
            self.assertIn(needle, c_html, f"contest-plan.html missing {needle}")

    def test_z18_admin_operating_profile_3axis_selector_and_sanitizer(self):
        """관리인 신규 임대인 등록의 3축 유형 선택 UI(7가지 확장 유형 전원 활성)와 operating_profile 정규화·저장을 검증한다."""
        from apps.rent_dist._rent3_core.domains.models_property import normalize_operating_profile

        # 7가지 확장 유형 모두 정상 수용·정규화된다
        prof = normalize_operating_profile({
            "preset": "corporation",
            "taxpayer_type": "CORPORATION",
            "ownership_options": ["registered_rental", "co_ownership", "entrusted_mgmt"],
            "rental_reg_type": "SHORT_6Y",
            "property_types": ["residential_housing", "multifamily_single_reg", "commercial_basic", "commercial_law_pro", "short_term_goshiwon", "special_nonres"],
            "contract_modes": ["direct_two_party", "sublease", "public_three_party"],
            "modules": ["tenant_chat", "direct_contract", "non_rental_sales"],
            "corp_roles": ["임원", "경리", "세무사"],
            "co_owners": [{"name": "홍길동", "share_pct": 60, "is_representative": True}, {"name": "김영희", "share_pct": 40}],
            "entrust_config": {"fee_rate_pct": 6.5, "owner_name": "원소유자", "owner_account": "국민 123-45"},
            "short_term_config": {"billing_unit": "WEEKLY", "default_deposit": 100000, "default_cleaning_fee": 40000},
            "special_asset_kind": "STORAGE",
        })
        self.assertEqual(prof["taxpayer_type"], "CORPORATION")
        self.assertEqual(prof["ownership_options"], ["registered_rental", "co_ownership", "entrusted_mgmt"])
        self.assertEqual(prof["rental_reg_type"], "SHORT_6Y")
        self.assertEqual(
            prof["property_types"],
            ["residential_housing", "multifamily_single_reg", "commercial_basic", "commercial_law_pro", "short_term_goshiwon", "special_nonres"],
        )
        self.assertEqual(prof["contract_modes"], ["direct_two_party", "sublease", "public_three_party"])
        self.assertIn("ledger_billing", prof["modules"])
        self.assertIn("non_rental_sales", prof["modules"])
        self.assertIn("대표", prof["corp_roles"])
        self.assertEqual(len(prof["co_owners"]), 2)
        self.assertEqual(prof["entrust_config"]["fee_rate_pct"], 6.5)
        self.assertEqual(prof["short_term_config"]["billing_unit"], "WEEKLY")
        self.assertEqual(prof["special_asset_kind"], "STORAGE")

        # NONPROFIT_CLAN(종중·비영리법인)이 정상 과세유형으로 인정되며 비법인 전용 겸업매출은 제외된다
        prof2 = normalize_operating_profile({
            "taxpayer_type": "NONPROFIT_CLAN",
            "modules": ["ledger_billing", "non_rental_sales"],
            "nonprofit_config": {"unique_no": "123-82-00001", "profit_biz_started": True, "reserve_rate_pct": 50},
        })
        self.assertEqual(prof2["taxpayer_type"], "NONPROFIT_CLAN")
        self.assertNotIn("non_rental_sales", prof2["modules"])
        self.assertEqual(prof2["nonprofit_config"]["unique_no"], "123-82-00001")

        with open("apps/rent_dist/rent3_admin/frontend/lessors.js", encoding="utf-8") as f:
            ljs = f.read()
        for needle in (
            "nlProfilePanel",
            "nlPresets",
            "nlProfilePreview",
            'value="co_ownership"',
            'value="entrusted_mgmt"',
            'value="commercial_law_pro"',
            'value="short_term_goshiwon"',
            'value="special_nonres"',
            'value="sublease"',
            'value="public_three_party"',
            'value="NONPROFIT_CLAN"',
            "nlCoOwnerBox",
            "nlEntrustBox",
            "nlNonprofitBox",
            "operating_profile",
        ):
            self.assertIn(needle, ljs, needle)
        for bad in (
            'value="co_ownership" disabled',
            'value="entrusted_mgmt" disabled',
            'value="commercial_law_pro" disabled',
            'value="short_term_goshiwon" disabled',
            'value="special_nonres" disabled',
            'value="sublease" disabled',
            'value="public_three_party" disabled',
            'value="NONPROFIT_CLAN" disabled',
        ):
            self.assertNotIn(bad, ljs, bad)

    def test_z19_lessor_operating_modules_edit_and_ui_gating(self):
        """축 ③ 업무 모듈 ON/OFF가 임대인 건물 수정 API(/building/edit)와 프론트 메뉴·하단바·SMS·관리비에 정상 연결됐는지 검증한다."""
        from apps.rent_dist._rent3_core import Building
        from apps.rent_dist.rent3_lessor.routers import rooms as lessor_rooms

        lapp = FastAPI()
        lapp.include_router(lessor_rooms.router, prefix="/api/rent3_lessor")
        lc = TestClient(lapp)

        bldg = Building.first(branch="main")
        assert bldg is not None
        orig_prof = dict(bldg.operating_profile or {})
        try:
            r = lc.post("/api/rent3_lessor/building/edit", json={
                "branch": "main",
                "building_name": bldg.building_name or "본관",
                "address": bldg.address or "",
                "operating_modules": ["tenant_chat", "sms_auto_match"],
            })
            self.assertEqual(r.status_code, 200, r.text)
            saved_mods = r.json()["building"]["operating_profile"]["modules"]
            self.assertEqual(saved_mods, ["ledger_billing", "tenant_chat", "sms_auto_match"])
            self.assertNotIn("expenses_ai", saved_mods)
            self.assertNotIn("direct_contract", saved_mods)
        finally:
            bldg2 = Building.first(branch="main")
            if bldg2 is not None:
                bldg2.operating_profile = orig_prof
                bldg2.save(action="test_restore_prof", app_source="test")

        fe = os.path.join("apps", "rent_dist", "rent3_lessor", "frontend")

        def rd(n: str) -> str:
            with open(os.path.join(fe, n), encoding="utf-8") as f:
                return f.read()
        self.assertIn("modOn", rd("core.js"))
        self.assertIn('module: "expenses_ai"', rd("core.js"))
        self.assertIn('module: "tenant_chat"', rd("core.js"))
        self.assertIn('module: "direct_contract"', rd("core.js"))
        self.assertIn('L.modOn("expenses_ai")', rd("app.js"))
        self.assertIn('L.modOn("tenant_chat")', rd("app.js"))
        self.assertIn('L.modOn("sms_auto_match")', rd("ledger.js"))
        self.assertIn('L.modOn("mgmt_fee_basis")', rd("tax.js"))
        self.assertIn("operating_modules", rd("rooms.js"))
        self.assertIn("bd-op-mod", rd("rooms.js"))

    def test_z20_all_7_rental_modes_end_to_end(self):
        """7가지 확장 임대·관리 유형 계산 엔진, REST API(/modes/*, /tax/summary) 및 임대인 전용 모달 UI를 종합 검증한다."""
        from datetime import date
        from apps.rent_dist._rent3_core import Building, rental_modes as rm
        from apps.rent_dist.rent3_lessor.routers import modes as lessor_modes, tax as lessor_tax

        # 1) 공동명의 종소세 안분 (단독 대비 누진세 절세 확인)
        co = rm.calc_co_owner_tax_split(
            gross_revenue=100_000_000,
            total_expense=20_000_000,
            co_owners=[
                {"name": "남편", "share_pct": 50, "is_representative": True},
                {"name": "아내", "share_pct": 50},
            ],
        )
        self.assertTrue(co["share_valid"])
        self.assertEqual(len(co["owners"]), 2)
        self.assertGreater(co["sole_tax_estimate"], co["split_tax_total"])
        self.assertGreater(co["estimated_tax_saving"], 0)

        # 2) 상가임대차보호법 (3기 연체 · 환산보증금 · 5% 상한 · 10년 갱신권 · 권리금 · 계량기)
        cm = rm.calc_commercial_lease_rules(
            deposit=50_000_000,
            monthly_rent=2_000_000,
            unpaid_amount=6_000_000,
            move_in_date="2024-01-01",
            contract_end_date="2026-12-31",
            address="인천광역시 서구 석남동",
            today=date(2026, 9, 1),
        )
        self.assertEqual(cm["conversion_deposit"], 250_000_000)
        self.assertTrue(cm["within_conversion_limit"])
        self.assertTrue(cm["cap_5pct_applies"])
        self.assertTrue(cm["can_terminate_3terms"])
        self.assertEqual(cm["renewal_10y_limit"], "2034-01-01")
        self.assertTrue(cm["premium_window_active"])

        mt = rm.calc_meter_settlement([
            {"kind": "전기", "prev_reading": 100, "curr_reading": 250, "unit_price": 200, "base_fee": 5000},
            {"kind": "수도", "prev_reading": 10, "curr_reading": 20, "unit_price": 1200, "base_fee": 0},
        ])
        self.assertEqual(mt["total_amount"], 47_000)

        # 3) 위탁관리 월 정산서
        es = rm.calc_entrusted_statement(
            ym="2026-12",
            collected_total=10_000_000,
            expense_total=500_000,
            fee_rate_pct=5.0,
            fee_vat_included=False,
            owner_name="건물주",
            owner_account="신한 110-123",
        )
        self.assertEqual(es["fee_supply"], 500_000)
        self.assertEqual(es["fee_vat"], 50_000)
        self.assertEqual(es["fee_total"], 550_000)
        self.assertEqual(es["owner_payout"], 8_950_000)

        # 4) 단기임대·고시원 선불 요금 계산
        sq = rm.calc_short_term_quote("2026-12-01", "2026-12-15", 210_000, "WEEKLY", 100_000, 30_000)
        self.assertEqual(sq["stay_days"], 14)
        self.assertEqual(sq["rent_total"], 420_000)
        self.assertEqual(sq["total_upfront"], 550_000)

        # 7) 비영리·종중 수익사업 회계 분리
        np_s = rm.calc_nonprofit_accounting(60_000_000, 10_000_000, unique_no="101-82-12345", reserve_rate_pct=50.0)
        self.assertEqual(np_s["profit_income"], 50_000_000)
        self.assertEqual(np_s["reserve_estimate"], 25_000_000)
        self.assertEqual(np_s["taxable_base_estimate"], 25_000_000)
        self.assertGreater(np_s["corp_tax_estimate"], 0)

        # REST API 엔드포인트 통합 검증 (/modes/* + /tax/summary)
        lapp = FastAPI()
        lapp.include_router(lessor_modes.router, prefix="/api/rent3_lessor")
        lapp.include_router(lessor_tax.router, prefix="/api/rent3_lessor")
        lc = TestClient(lapp)

        bldg = Building.first(branch="main")
        assert bldg is not None
        orig_prof = dict(bldg.operating_profile or {})
        orig_tp = bldg.taxpayer_type
        try:
            r_cfg = lc.post("/api/rent3_lessor/modes/profile-config", json={
                "branch": "main",
                "operating_profile": {
                    "taxpayer_type": "NONPROFIT_CLAN",
                    "ownership_options": ["co_ownership", "entrusted_mgmt"],
                    "property_types": ["residential_housing", "commercial_law_pro", "short_term_goshiwon", "special_nonres"],
                    "contract_modes": ["direct_two_party", "sublease", "public_three_party"],
                    "co_owners": [{"name": "갑", "share_pct": 60}, {"name": "을", "share_pct": 40}],
                    "entrust_config": {"fee_rate_pct": 7.0, "owner_name": "갑", "sublease_consent_note": "서면동의 완료"},
                    "nonprofit_config": {"unique_no": "123-82-99999", "profit_biz_started": True, "reserve_rate_pct": 50},
                },
            })
            self.assertEqual(r_cfg.status_code, 200, r_cfg.text)

            # 5) 특수자산 등록·조회·삭제
            r_sa = lc.post("/api/rent3_lessor/modes/special-assets", json={
                "branch": "main",
                "slot_code": "P-01",
                "asset_kind": "PARKING",
                "tenant_name": "박주차",
                "vehicle_or_detail": "12가 3456",
                "monthly_fee": 150_000,
            })
            self.assertEqual(r_sa.status_code, 200, r_sa.text)
            sa_id = r_sa.json()["items"][-1]["id"]

            # 6) 공공 3자 계약 등록·조회·삭제
            r_pl = lc.post("/api/rent3_lessor/modes/public-leases", json={
                "branch": "main",
                "room_no": "201",
                "agency": "LH",
                "tenant_name": "이공공",
                "agency_deposit": 80_000_000,
                "tenant_deposit": 5_000_000,
                "tenant_monthly_rent": 150_000,
                "support_end_date": "2028-12-31",
            })
            self.assertEqual(r_pl.status_code, 200, r_pl.text)
            self.assertEqual(r_pl.json()["summary"]["total_deposit"], 85_000_000)
            pl_id = r_pl.json()["summary"]["items"][-1]["id"]

            # 계량기·단기견적 API
            r_mt = lc.post("/api/rent3_lessor/modes/meter-calc", json={"items": [{"kind": "전기", "prev_reading": 10, "curr_reading": 60, "unit_price": 100}]})
            self.assertEqual(r_mt.status_code, 200)
            self.assertEqual(r_mt.json()["total_amount"], 5000)

            r_sq = lc.post("/api/rent3_lessor/modes/short-term-quote", json={"check_in": "2026-12-01", "check_out": "2026-12-11", "rate_amount": 30_000, "billing_unit": "DAILY"})
            self.assertEqual(r_sq.status_code, 200)
            self.assertEqual(r_sq.json()["total_upfront"], 300_000)

            # overview & tax/summary 검증
            r_ov = lc.get("/api/rent3_lessor/modes/overview?branch=main")
            self.assertEqual(r_ov.status_code, 200, r_ov.text)
            ov = r_ov.json()
            self.assertEqual(ov["special_assets"]["monthly_total"], 150_000)
            self.assertEqual(ov["public_three_party"]["agency_deposit_total"], 80_000_000)
            self.assertEqual(ov["nonprofit"]["unique_no"], "123-82-99999")
            self.assertEqual(ov["entrusted"]["sublease_consent_note"], "서면동의 완료")

            r_tx = lc.get("/api/rent3_lessor/tax/summary?branch=main")
            self.assertEqual(r_tx.status_code, 200, r_tx.text)
            tx = r_tx.json()
            self.assertIsNotNone(tx.get("co_owner_tax_split"))
            self.assertIsNotNone(tx.get("nonprofit_accounting"))

            # 삭제 정리
            self.assertEqual(lc.delete(f"/api/rent3_lessor/modes/special-assets/{sa_id}?branch=main").status_code, 200)
            self.assertEqual(lc.delete(f"/api/rent3_lessor/modes/public-leases/{pl_id}?branch=main").status_code, 200)
        finally:
            bldg2 = Building.first(branch="main")
            if bldg2 is not None:
                bldg2.operating_profile = orig_prof
                bldg2.taxpayer_type = orig_tp
                bldg2.save(action="test_restore_modes", app_source="test")

        # 프론트엔드 7개 전용 모달·퀵메뉴 훅 확인
        fe = os.path.join("apps", "rent_dist", "rent3_lessor", "frontend")

        def rd(n: str) -> str:
            with open(os.path.join(fe, n), encoding="utf-8") as f:
                return f.read()
        rm_ui = rd("rental_modes_ui.js")
        for fn in (
            "showCoOwnerModal",
            "showCommercialModal",
            "showEntrustedModal",
            "showShortTermModal",
            "showSpecialAssetsModal",
            "showPublicThreePartyModal",
            "showNonprofitModal",
        ):
            self.assertIn(fn, rm_ui, fn)
        self.assertIn("modeFlag", rd("core.js"))
        self.assertIn("MODE_FLAGS", rd("core.js"))
        self.assertIn("맞춤 임대 관리", rd("core.js"))
        self.assertIn("co_owner_tax_split", rd("tax.js"))
        self.assertIn("nonprofit_accounting", rd("tax.js"))
        self.assertIn("NONPROFIT_CLAN", rd("rooms.js"))

    def test_z21_lessor_disabled_admin_fields_and_admin_edit_api(self):
        """임대인 화면에서 건물기본·수납계좌·과세호실·임대유형이 비활성화+관리인 협의 안내로 잠기고, 관리인 앱에서 수정 API가 동작함을 검증한다."""
        from apps.rent_dist._rent3_core import Building, Lessor
        from apps.rent_dist.rent3_admin.routers import lessors as admin_lessors
        from apps.rent_dist._rent3_core.authz import issue_claims_token
        from core.auth import User, current_user

        aapp = FastAPI()
        aapp.include_router(admin_lessors.router, prefix="/api/rent3_admin")
        aapp.dependency_overrides[current_user] = lambda: User(username="admin", name="관리인", role="superadmin")
        ac = TestClient(aapp)
        ah = {"Authorization": f"Bearer {issue_claims_token('admin', 'superadmin', None)}"}

        lsr = Lessor.first(branch="main")
        bldg = Building.first(branch="main")
        assert lsr is not None and bldg is not None
        orig_acc = lsr.account_number
        orig_vat = list(bldg.vat_rooms or [])
        orig_inc = list(bldg.income_tax_rooms or [])
        orig_prof = dict(bldg.operating_profile or {})
        try:
            r_get = ac.get(f"/api/rent3_admin/lessors/{lsr.id}/building-profile", headers=ah)
            self.assertEqual(r_get.status_code, 200, r_get.text)
            self.assertEqual(r_get.json()["building"]["branch"], "main")

            r_post = ac.post(f"/api/rent3_admin/lessors/{lsr.id}/building-profile", headers=ah, json={
                "building_name": bldg.building_name or "시크빌",
                "address": bldg.address or "",
                "building_type": bldg.building_type or "",
                "is_multifamily": bool(bldg.is_multifamily),
                "taxpayer_type": bldg.taxpayer_type or "INDIVIDUAL_TAXABLE",
                "owner_name": lsr.name,
                "owner_phone": lsr.phone,
                "owner_account": "국민 999-88-777666",
                "owner_email": lsr.email,
                "owner_business_number": lsr.business_number,
                "vat_rooms": "201, 202",
                "income_tax_rooms": "101, 102, 201, 202",
                "sync_contracts": False,
                "operating_profile": {**orig_prof, "ownership_options": ["co_ownership"]},
            })
            self.assertEqual(r_post.status_code, 200, r_post.text)
            self.assertEqual(r_post.json()["lessor"]["account_number"], "국민 999-88-777666")
            self.assertEqual(r_post.json()["building"]["vat_rooms"], ["201", "202"])
            self.assertEqual(r_post.json()["building"]["income_tax_rooms"], ["101", "102", "201", "202"])
        finally:
            lsr2 = Lessor.get(lsr.id)
            if lsr2 is not None:
                lsr2.account_number = orig_acc
                lsr2.save(action="test_restore_acc", app_source="test")
            bldg2 = Building.first(branch="main")
            if bldg2 is not None:
                bldg2.vat_rooms = orig_vat
                bldg2.income_tax_rooms = orig_inc
                bldg2.operating_profile = orig_prof
                bldg2.save(action="test_restore_bldg_adm", app_source="test")

        with open("apps/rent_dist/rent3_lessor/frontend/rooms.js", encoding="utf-8") as f:
            rjs = f.read()
        with open("apps/rent_dist/rent3_lessor/frontend/tax.js", encoding="utf-8") as f:
            tjs = f.read()
        with open("apps/rent_dist/rent3_admin/frontend/lessors.js", encoding="utf-8") as f:
            aljs = f.read()

        for needle in ("bdAdminConsultNotice", "bdConsultAdminBtn", "관리인과 협의", "adminLocked"):
            self.assertIn(needle, rjs, needle)
        for needle in ("txAdminConsultNotice", "btnTxConsultAdmin", "관리인과 협의"):
            self.assertIn(needle, tjs, needle)
        for needle in ("btn-edit-bldg-prof", "openAdminBuildingProfileModal", "/building-profile"):
            self.assertIn(needle, aljs, needle)

    def test_z22_operating_profile_ssot_and_lazy_mode_overview(self):
        """운영 유형 단일 원천(operating_profile.py · r3_modes_meta.js) 모듈화 및 /modes/overview?mode= 지연 계산 최적화를 검증한다."""
        from apps.rent_dist._rent3_core import Building
        from apps.rent_dist._rent3_core.operating_profile import resolve_operating_flags
        from apps.rent_dist.rent3_lessor.routers import modes as lessor_modes

        bldg = Building.first(branch="main")
        assert bldg is not None
        flags = resolve_operating_flags(bldg)
        self.assertIn("mode_flags", flags)
        self.assertEqual(
            set(flags["mode_flags"].keys()),
            {
                "co_ownership",
                "commercial_law_pro",
                "entrusted_or_sublease",
                "short_term_goshiwon",
                "special_nonres",
                "public_three_party",
                "nonprofit_clan",
            },
        )

        # ?mode=special_assets 지연 조회: 필요한 섹션만 계산·반환하여 I/O 최소화
        lapp = FastAPI()
        lapp.include_router(lessor_modes.router, prefix="/api/rent3_lessor")
        lc = TestClient(lapp)

        r_lazy = lc.get("/api/rent3_lessor/modes/overview?branch=main&mode=special_assets")
        self.assertEqual(r_lazy.status_code, 200, r_lazy.text)
        body = r_lazy.json()
        self.assertIn("special_assets", body)
        for skipped in ("co_ownership", "commercial", "entrusted", "short_term", "public_three_party", "nonprofit"):
            self.assertNotIn(skipped, body)

        r_comm = lc.get("/api/rent3_lessor/modes/overview?branch=main&mode=commercial")
        self.assertEqual(r_comm.status_code, 200, r_comm.text)
        self.assertIn("commercial", r_comm.json())
        self.assertNotIn("special_assets", r_comm.json())

        # 공용 JS 메타데이터 SSOT + 동적 N명 공동명의 + 단기 기본 퇴실일 검증
        with open("apps/rent_dist/rent3/frontend/r3_modes_meta.js", encoding="utf-8") as f:
            meta_js = f.read()
        for needle in ("window.R3ModesMeta", "EXTENDED_MODES", "computeModeFlags", "renderExtendedModeCheckboxes", "collectExtendedProfile"):
            self.assertIn(needle, meta_js, needle)
        with open("apps/rent_dist/rent3_lessor/frontend/rental_modes_ui.js", encoding="utf-8") as f:
            ui_js = f.read()
        for needle in ('fetchModesOverview("co_ownership")', 'fetchModesOverview("commercial")', "btnCoAdd", "addDaysIso"):
            self.assertIn(needle, ui_js, needle)

    def test_z23_unified_ui_tokens_corp_theme_and_sync_history(self):
        """Phase 1~4: 공통 토큰(r3_tokens.css), 법인 현대화 테마/동기화 UI 모듈 분리, 동기화 이력·재시도 API 검증."""
        # 1) 정적 CSS·JS 모듈이 web_dir에 배치되고 index.html에 링크됨
        self.assertTrue(os.path.isfile(os.path.join(self.corp.web_dir, "corp_theme.css")))
        self.assertTrue(os.path.isfile(os.path.join(self.corp.web_dir, "corp_sync_ui.js")))
        with open(os.path.join(self.corp.web_dir, "index.html"), encoding="utf-8") as f:
            html = f.read()
        self.assertIn("/shared/ui/r3_tokens.css", html)
        self.assertIn("/rent3_corp/corp_theme.css", html)
        self.assertIn("/rent3_corp/corp_sync_ui.js", html)

        # 2) 3개 앱 패밀리(rent_dist · rent3_corp · rent3_promo) 모두 공통 토큰 링크
        for rel in (
            "apps/rent3_promo/frontend/index.html",
            "apps/rent_dist/rent3_lessor/frontend/index.html",
            "apps/rent_dist/rent3_tenant/frontend/index.html",
            "apps/rent_dist/rent3_contract/frontend/index.html",
        ):
            with open(rel, encoding="utf-8") as f:
                self.assertIn("/shared/ui/r3_tokens.css", f.read(), rel)

        # 3) 동기화 상태 조회 및 수동 재시도 API + sync_runs 이력 누적
        st0 = self.c.get("/api/rent3_corp/sync/status", headers=self.h)
        self.assertEqual(st0.status_code, 200, st0.text)
        body0 = st0.json()
        self.assertTrue(body0["enabled"])
        self.assertEqual(body0["branch"], "main")
        self.assertTrue(bool(body0["current_pool_hash"]))

        rt = self.c.post("/api/rent3_corp/sync/retry", headers=self.h)
        self.assertEqual(rt.status_code, 200, rt.text)
        rt_body = rt.json()
        self.assertEqual(rt_body["status"], "OK")
        self.assertGreaterEqual(len(rt_body["sync"]["history"]), 1)
        self.assertEqual(rt_body["sync"]["last_run"]["trigger"], "manual:boss")
        self.assertTrue(rt_body["sync"]["up_to_date"])

        # 4) 임대인 세무 탭용 expense-policy에 sync_summary 포함 확인
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import issue_claims_token

        lessor = Lessor.first(branch="main")
        ltok = issue_claims_token(f"lessor:{lessor.id}", "lessor", "main")
        pol = self.c.get("/api/rent3_corp/expense-policy?branch=main", headers={"Authorization": f"Bearer {ltok}"})
        self.assertEqual(pol.status_code, 200, pol.text)
        pdata = pol.json()
        self.assertTrue(pdata["registered"])
        self.assertIsNotNone(pdata.get("sync_summary"))
        self.assertEqual(pdata["sync_summary"]["status"], "OK")

    def test_z24_building_tax_matrix_and_excluded_room_filtering(self):
        """호실별 용도(원룸/상가/사무실)·종소세(과세신고)·부가세·세금계산서·현금영수증 일괄 설정 및 미대상 호실 전체 과세자료 제외를 검증한다."""
        from apps.rent_dist._rent3_core import Building, Contract, Room
        from apps.rent_dist.rent3_lessor.routers import tax as lessor_tax

        bldg = Building.first(branch="main")
        assert bldg is not None
        orig_vat = list(bldg.vat_rooms)
        orig_inc = list(bldg.income_tax_rooms)
        orig_cfg = bool(bldg.income_tax_rooms_configured)
        orig_rooms = {
            r.room_no: (r.room_category, r.vat_applicable, r.tax_invoice_requested, r.cash_receipt_requested)
            for r in Room.find(branch="main")
        }
        orig_cts = {
            c.id: (c.vat_target, c.vat_separate, c.vat, c.tax_invoice_requested, c.cash_receipt_requested)
            for c in Contract.find(branch="main")
            if c.status == "ACTIVE"
        }
        try:
            m0 = lessor_tax.get_building_tax_matrix(branch="main")
            self.assertTrue(m0["success"])
            self.assertGreaterEqual(len(m0["rooms"]), 2)
            # 첫 번째 호실은 과세신고 제외(False), 두 번째 호실은 상가+부가세+세금계산서+현금영수증 요청
            excl_rn = m0["rooms"][0]["room_no"]
            comm_rn = m0["rooms"][1]["room_no"]
            payload_rooms = []
            for row in m0["rooms"]:
                rn = row["room_no"]
                if rn == excl_rn:
                    payload_rooms.append(lessor_tax.TaxMatrixRoomItem(
                        room_no=rn, usage="원룸",
                        income_tax_target=False, vat_target=True,
                        tax_invoice_requested=True, cash_receipt_requested=True,
                    ))
                elif rn == comm_rn:
                    payload_rooms.append(lessor_tax.TaxMatrixRoomItem(
                        room_no=rn, usage="상가",
                        income_tax_target=True, vat_target=True,
                        tax_invoice_requested=True, cash_receipt_requested=True,
                    ))
                else:
                    payload_rooms.append(lessor_tax.TaxMatrixRoomItem(
                        room_no=rn, usage=row["usage"],
                        income_tax_target=row["income_tax_target"], vat_target=row["vat_target"],
                        tax_invoice_requested=row["tax_invoice_requested"], cash_receipt_requested=row["cash_receipt_requested"],
                    ))

            sv = lessor_tax.save_building_tax_matrix(lessor_tax.TaxMatrixSaveReq(
                branch="main", rooms=payload_rooms, sync_contracts=True, update_tax_scope=True,
            ))
            self.assertTrue(sv["success"])

            # 제외된 호실은 부가세·종소세·면세현황·세금계산서 모든 과세자료에서 빠져야 한다
            td = lessor_tax.tax_summary(branch="main", year=2026)
            self.assertNotIn(excl_rn, td["building_tax_config"]["vat_rooms"])
            self.assertNotIn(excl_rn, td["building_tax_config"]["income_tax_rooms"])
            self.assertNotIn(excl_rn, [x["room_no"] for x in td["summary"]["vat_room_breakdown"]])
            self.assertNotIn(excl_rn, [x["room_no"] for x in td["summary"]["income_tax_room_breakdown"]])
            self.assertNotIn(excl_rn, [x["room_no"] for x in td["exempt_housing_report"]["rooms"]])
            self.assertNotIn(excl_rn, [x["room_no"] for x in td["tax_invoice_register"]["invoices"]])
            self.assertIn(comm_rn, td["building_tax_config"]["vat_rooms"])

            # 저장된 용도·현금영수증·세금계산서 요청 상태 재조회 확인
            r1 = lessor_tax.get_building_tax_matrix(branch="main")
            by_rn = {x["room_no"]: x for x in r1["rooms"]}
            self.assertFalse(by_rn[excl_rn]["income_tax_target"])
            self.assertFalse(by_rn[excl_rn]["vat_target"])
            self.assertEqual(by_rn[comm_rn]["usage"], "상가")
            self.assertTrue(by_rn[comm_rn]["tax_invoice_requested"])
            self.assertTrue(by_rn[comm_rn]["cash_receipt_requested"])
        finally:
            b2 = Building.first(branch="main")
            if b2:
                b2.vat_rooms = orig_vat
                b2.income_tax_rooms = orig_inc
                b2.income_tax_rooms_configured = orig_cfg
                b2.save(action="test_restore_matrix_bldg", app_source="test")
            for rm in Room.find(branch="main"):
                if rm.room_no in orig_rooms:
                    rm.room_category, rm.vat_applicable, rm.tax_invoice_requested, rm.cash_receipt_requested = orig_rooms[rm.room_no]
                    rm.save(action="test_restore_matrix_room", app_source="test")
            for ct in Contract.find(branch="main"):
                if ct.id in orig_cts:
                    ct.vat_target, ct.vat_separate, ct.vat, ct.tax_invoice_requested, ct.cash_receipt_requested = orig_cts[ct.id]
                    ct.save(action="test_restore_matrix_ct", app_source="test")


if __name__ == "__main__":
    unittest.main()
