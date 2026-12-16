"""
tests/test_rent3_paused_contract_and_portal.py — 포털 스마트계약 배너 제거 및 중단 계약(PAUSED) 알림/모달 노출 검증.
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

from core.gateway import create_gateway
from apps.rent_dist._rent3_core import Building, CoSignSession, Lessor, Room, Tenant, ensure_pool_seeded, precontract, use_pool_dir
from apps.rent_dist._rent3_core.authz import issue_claims_token, lessor_token, tenant_token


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
        self.assertIn("ledger.js?v=20261216a", rl.text)
        self.assertIn("contracts.js?v=20261215c", rl.text)
        self.assertIn("r3_notify.js?v=20261216a", rl.text)
        self.assertIn("r3_chat_hub.js?v=20261216e", rl.text)
        self.assertIn("app.js?v=20261216a", rl.text)

        rt = self.client.get("/rent3_tenant/")
        self.assertEqual(rt.status_code, 200)
        self.assertIn("core.js?v=20261216a", rt.text)
        self.assertIn("myhome.js?v=20261216d", rt.text)
        self.assertIn("r3_notify.js?v=20261216a", rt.text)
        self.assertIn("r3_chat_hub.js?v=20261216e", rt.text)
        self.assertIn("app.js?v=20261216a", rt.text)

        ra = self.client.get("/rent3_admin/")
        self.assertEqual(ra.status_code, 200)
        self.assertIn("r3_notify.js?v=20261216a", ra.text)
        self.assertIn("r3_chat_hub.js?v=20261216e", ra.text)
        self.assertIn("lessors.js?v=20261216a", ra.text)
        self.assertIn("app.js?v=20261216a", ra.text)

        rc = self.client.get("/rent3_contract/")
        self.assertEqual(rc.status_code, 200)
        self.assertIn("r3_notify.js?v=20261215c", rc.text)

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

    def test_precontract_reapply_resets_reply_and_notifies_lessor(self):
        lsr = Lessor.first(branch="main")
        r = next((x for x in Room.find(branch="main") if not x.is_occupied), None) or Room.first(branch="main")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(r)
        if r.is_occupied:
            r.id_tenant = ""
            r.active_contract_id = ""
        r.is_published = True
        r.save(action="test_publish", app_source="test")

        checks = {
            "consent_privacy": True,
            "consent_precontract": True,
            "consent_direct": True,
            "registry_checked": True,
            "terms_checked": True,
            "precontract_checked": True,
        }
        with patch("apps.rent_dist._rent3_core.webpush.notify_lessor") as mock_push:
            pc1 = precontract.create_precontract(
                branch="main",
                room_no=r.room_no,
                applicant_name="테스트임차인",
                applicant_phone="010-7777-8888",
                pin="1234",
                visit_date="2026-12-20",
                visit_time="14:00",
                move_in_date="2026-12-21",
                lease_term_months=12,
                checks=checks,
            )
            self.assertEqual(mock_push.call_count, 1)

        pc1.lessor_visit_reply = "방문 확인"
        pc1.lessor_visit_replied_at = "2026-12-15T22:00:00"
        pc1.save(action="test_visit_reply", app_source="test")

        with patch("apps.rent_dist._rent3_core.webpush.notify_lessor") as mock_push2:
            pc2 = precontract.create_precontract(
                branch="main",
                room_no=r.room_no,
                applicant_name="테스트임차인",
                applicant_phone="010-7777-8888",
                pin="5678",
                visit_date="2026-12-23",
                visit_time="16:00",
                move_in_date="2026-12-24",
                lease_term_months=12,
                checks=checks,
            )
            self.assertEqual(pc2.id, pc1.id)
            self.assertEqual(pc2.status, "PRE_BOOKED")
            self.assertEqual(pc2.lessor_visit_replied_at, "")
            self.assertEqual(pc2.lessor_visit_reply, "")
            mock_push2.assert_called_once()
            self.assertIn("재접수", mock_push2.call_args.kwargs.get("title", ""))

        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        n_res = self.client.get("/api/rent3_lessor/notifications?branch=main", headers=lsr_hdr)
        self.assertEqual(n_res.status_code, 200, n_res.text)
        items = n_res.json().get("items", [])
        self.assertTrue(
            any(it.get("kind") == f"precontract_book:{pc2.id}" for it in items),
            items,
        )

    def test_chat_notifications_all_roles_and_modal_support(self):
        lsr = Lessor.first(branch="main")
        t = Tenant.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(t)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}
        adm_hdr = {"Authorization": f"Bearer {issue_claims_token('admin', 'admin', None)}"}

        secret_tn = "비공개_임차인_메시지_123"
        r1 = self.client.post(f"/api/rent3_tenant/myhome/{t.id}/messages", headers=tn_hdr, json={"body": secret_tn})
        self.assertEqual(r1.status_code, 200, r1.text)
        n_lsr = self.client.get("/api/rent3_lessor/notifications?branch=main", headers=lsr_hdr)
        self.assertEqual(n_lsr.status_code, 200, n_lsr.text)
        self.assertTrue(
            any(it.get("kind") == f"messages:{t.room_no}" and it.get("count", 0) >= 1 for it in n_lsr.json().get("items", [])),
            n_lsr.json(),
        )
        self.assertNotIn(secret_tn, n_lsr.text)

        secret_lsr = "비공개_임대인_답변_456"
        r2 = self.client.post(
            "/api/rent3_lessor/chats",
            headers=lsr_hdr,
            json={"branch": "main", "room_no": t.room_no, "message": secret_lsr},
        )
        self.assertEqual(r2.status_code, 200, r2.text)
        n_tn = self.client.get(f"/api/rent3_tenant/myhome/{t.id}/notifications", headers=tn_hdr)
        self.assertEqual(n_tn.status_code, 200, n_tn.text)
        self.assertTrue(
            any(it.get("kind") == "messages" and it.get("count", 0) >= 1 for it in n_tn.json().get("items", [])),
            n_tn.json(),
        )
        self.assertNotIn(secret_lsr, n_tn.text)

        secret_sup = "비공개_관리인_문의_789"
        r3 = self.client.post("/api/rent3/pool/support/messages", headers=tn_hdr, json={"body": secret_sup})
        self.assertEqual(r3.status_code, 200, r3.text)
        n_adm = self.client.get("/api/rent3_admin/notifications", headers=adm_hdr)
        self.assertEqual(n_adm.status_code, 200, n_adm.text)
        sup_items = [it for it in n_adm.json().get("items", []) if it.get("kind") == "support"]
        self.assertTrue(sup_items, n_adm.json())
        self.assertIn(f"tab=support&user=tenant%3A{t.id}", sup_items[0].get("link", ""))
        self.assertTrue(sup_items[0].get("detail"), sup_items[0])
        self.assertNotIn(secret_sup, n_adm.text)

        r4 = self.client.post(
            "/api/rent3_admin/support/messages",
            headers=adm_hdr,
            json={"user": f"lessor:{lsr.id}", "body": "관리인_안내_답변"},
        )
        self.assertEqual(r4.status_code, 200, r4.text)
        n_lsr2 = self.client.get("/api/rent3_lessor/notifications?branch=main", headers=lsr_hdr)
        self.assertEqual(n_lsr2.status_code, 200, n_lsr2.text)
        self.assertTrue(
            any(it.get("kind") == "support" and it.get("action") == "support" and it.get("count", 0) >= 1 for it in n_lsr2.json().get("items", [])),
            n_lsr2.json(),
        )

        with open(os.path.join(ROOT, "shared_ui", "r3_notify.js"), encoding="utf-8") as nf:
            notify_js = nf.read()
        for needle in (
            "r3ChatAlertModal",
            "maybeOpenChatModal",
            "openChat",
            "isViewingChat",
            "최근 대화",
            "recent_chats",
            "bindChats",
            "openFresh",
            "r3-nitem--unread",
            "이력을 남기지 않습니다",
        ):
            self.assertIn(needle, notify_js, needle)

    def test_unified_chat_hub_threads_history_close_and_authz(self):
        lsr = Lessor.first(branch="main")
        other_lsr = Lessor.first(branch="sinbi")
        t = Tenant.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(other_lsr)
        self.assertIsNotNone(t)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        other_lsr_hdr = {"Authorization": f"Bearer {lessor_token(other_lsr)}"}
        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}
        adm_hdr = {"Authorization": f"Bearer {issue_claims_token('admin', 'admin', None)}"}

        # 1) 임차인 → 임대인 메시지 전송 후 각자 목록 라벨·안읽음·일시 포맷 확인
        room_tid = f"room:main:{t.room_no}"
        s1 = self.client.post("/api/rent3/pool/chat/send", headers=tn_hdr, json={"tid": room_tid, "body": "통합채팅 테스트 1"})
        self.assertEqual(s1.status_code, 200, s1.text)
        self.assertRegex(s1.json()["item"]["display_at"], r"^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}$")

        b_main = Building.first(branch="main")
        b_name = b_main.building_name if b_main else "main"

        lt = self.client.get("/api/rent3/pool/chat/threads", headers=lsr_hdr).json()
        l_labels = [x["label"] for x in lt["threads"]]
        self.assertIn(f"{b_name}[{t.room_no}호]", l_labels)
        self.assertIn("관리자", l_labels)
        room_row = next(x for x in lt["threads"] if x["id"] == room_tid)
        self.assertGreaterEqual(room_row["unread"], 1)
        self.assertTrue(room_row["first_topic"])
        self.assertEqual(room_row.get("phone"), (t.phone or "").strip())
        lsr_sup_row = next(x for x in lt["threads"] if x["kind"] == "support")
        self.assertIn("phone", lsr_sup_row)
        self.assertIn("support_access", lsr_sup_row)

        tt = self.client.get("/api/rent3/pool/chat/threads", headers=tn_hdr).json()
        t_labels = [x["label"] for x in tt["threads"]]
        self.assertIn(f"{b_name}[임대인]", t_labels)
        self.assertIn("관리자", t_labels)
        t_room_row = next(x for x in tt["threads"] if x["id"] == room_tid)
        self.assertEqual(t_room_row.get("phone"), (lsr.phone or "").strip())
        t_sup_row = next(x for x in tt["threads"] if x["kind"] == "support")
        self.assertIn("phone", t_sup_row)
        self.assertIn("support_access", t_sup_row)

        # 2) 임대인이 히스토리 조회(mark_read) → 종료 → 재메시지로 자동 재오픈
        hist = self.client.get(f"/api/rent3/pool/chat/thread?tid={room_tid}", headers=lsr_hdr)
        self.assertEqual(hist.status_code, 200, hist.text)
        self.assertEqual(hist.json()["thread"]["first_topic"], room_row["first_topic"])
        self.assertIn(room_row["first_topic"], [m["body"] for m in hist.json()["messages"]])
        self.assertTrue(any(m["body"] == "통합채팅 테스트 1" for m in hist.json()["messages"]))
        self.assertRegex(hist.json()["messages"][-1]["display_at"], r"^\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}$")

        cl = self.client.post("/api/rent3/pool/chat/close", headers=lsr_hdr, json={"tid": room_tid})
        self.assertEqual(cl.status_code, 200, cl.text)
        self.assertTrue(cl.json()["closed"])
        hist_closed = self.client.get(f"/api/rent3/pool/chat/thread?tid={room_tid}", headers=tn_hdr)
        self.assertTrue(hist_closed.json()["thread"]["closed"])

        self.client.post("/api/rent3/pool/chat/send", headers=tn_hdr, json={"tid": room_tid, "body": "추가 문의로 재오픈"})
        hist_reopen = self.client.get(f"/api/rent3/pool/chat/thread?tid={room_tid}", headers=lsr_hdr)
        self.assertFalse(hist_reopen.json()["thread"]["closed"])

        # 3) 관리인 건물별 임대인 직통 시작(support:branch:main) & 목록 라벨 확인
        adm_b = self.client.get("/api/rent3/pool/chat/thread?tid=support:branch:main", headers=adm_hdr)
        self.assertEqual(adm_b.status_code, 200, adm_b.text)
        self.assertEqual(adm_b.json()["thread"]["label"], f"{b_name}[임대인]")
        s_adm = self.client.post("/api/rent3/pool/chat/send", headers=adm_hdr, json={"tid": "support:branch:main", "body": "관리인 건물지원 확인"})
        self.assertEqual(s_adm.status_code, 200, s_adm.text)

        at = self.client.get("/api/rent3/pool/chat/threads", headers=adm_hdr).json()
        self.assertTrue(any(x["label"] == f"{b_name}[임대인]" for x in at["threads"]), at["threads"])

        # 4) 타 지점/타 호실 무단 접근 차단(403)
        self.assertEqual(self.client.get(f"/api/rent3/pool/chat/thread?tid={room_tid}", headers=other_lsr_hdr).status_code, 403)
        self.assertEqual(self.client.get(f"/api/rent3/pool/chat/thread?tid=support:lessor:{lsr.id}", headers=tn_hdr).status_code, 403)
        self.assertEqual(self.client.get(f"/api/rent3/pool/chat/thread?tid={room_tid}", headers=adm_hdr).status_code, 403)

        with open(os.path.join(ROOT, "shared_ui", "r3_chat_hub.js"), encoding="utf-8") as cf:
            hub_js = cf.read()
        for needle in ("채팅방 (총 ", "▲ 닫고 리스트 보기", "📋 리스트만", "r3-chub-acc", "r3-chub-phone", "position:sticky", "phoneCache", "prefetchMissingPhones"):
            self.assertIn(needle, hub_js, needle)

        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_tenant", "frontend", "core.js"), encoding="utf-8") as tf:
            t_core = tf.read()
        first_grp = t_core[t_core.index("const TENANT_MENU"):t_core.index('title: "계약 · 증빙 서류"')]
        for item_id in ("btnSvcHome", "btnSvcMsg", "btnSupportChat"):
            self.assertIn(item_id, first_grp, item_id)

    def test_feedback_board_crud_replies_roles_and_acl(self):
        """댓글·개선사항 소통함: 방문자/임차인/임대인/관리자 작성·댓글·공감·관리자 상태변경·권한 분리 검증."""
        lsr = Lessor.first(branch="main")
        t = Tenant.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(t)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}
        adm_hdr = {"Authorization": f"Bearer {issue_claims_token('admin', 'admin', None)}"}

        # 1) 비로그인 방문자 글 작성 · 목록 조회 · 공감
        r_vis = self.client.post(
            "/api/rent3/feedback",
            json={"category": "개선 제안", "body": "월세 알림을 하루 전에도 받고 싶어요", "author_name": "예비세입자", "source_app": "rent3_promo"},
        )
        self.assertEqual(r_vis.status_code, 200, r_vis.text)
        pid = r_vis.json()["item"]["id"]
        self.assertEqual(r_vis.json()["item"]["author_role"], "visitor")
        self.assertEqual(r_vis.json()["item"]["author_name"], "예비세입자")
        self.assertEqual(r_vis.json()["item"]["status"], "접수됨")

        r_like = self.client.post(f"/api/rent3/feedback/{pid}/like")
        self.assertEqual(r_like.status_code, 200, r_like.text)
        self.assertEqual(r_like.json()["likes"], 1)

        # 2) 임차인 글 작성 → 자동 표시명({건물명}[{호실}호])
        r_tn = self.client.post(
            "/api/rent3/feedback",
            headers=tn_hdr,
            json={"category": "이용 후기", "body": "퀵 메뉴가 훨씬 보기 편해졌습니다", "source_app": "rent3_tenant"},
        )
        self.assertEqual(r_tn.status_code, 200, r_tn.text)
        tn_pid = r_tn.json()["item"]["id"]
        self.assertEqual(r_tn.json()["item"]["author_role"], "tenant")
        self.assertIn(f"[{t.room_no}호]", r_tn.json()["item"]["author_name"])

        # 3) 관리자 댓글 → 상태 자동 '검토 중' + 상태 '반영 완료' 변경 (비관리자는 403)
        r_rp = self.client.post(
            f"/api/rent3/feedback/{pid}/replies",
            headers=adm_hdr,
            json={"body": "좋은 제안 감사합니다! 다음 업데이트에 반영 검토하겠습니다."},
        )
        self.assertEqual(r_rp.status_code, 200, r_rp.text)
        self.assertEqual(r_rp.json()["item"]["status"], "검토 중")
        self.assertEqual(r_rp.json()["item"]["reply_count"], 1)
        self.assertEqual(r_rp.json()["item"]["replies"][0]["author_role"], "admin")

        self.assertEqual(
            self.client.patch(f"/api/rent3/feedback/{pid}/status", headers=tn_hdr, json={"status": "반영 완료"}).status_code,
            403,
        )
        r_st = self.client.patch(f"/api/rent3/feedback/{pid}/status", headers=adm_hdr, json={"status": "반영 완료"})
        self.assertEqual(r_st.status_code, 200, r_st.text)
        self.assertEqual(r_st.json()["item"]["status"], "반영 완료")

        # 4) 삭제 권한: 타인(임대인)이 임차인 글 삭제 시 403, 본인(임차인)은 200, 관리자는 방문자 글 200
        self.assertEqual(self.client.delete(f"/api/rent3/feedback/{tn_pid}", headers=lsr_hdr).status_code, 403)
        self.assertEqual(self.client.delete(f"/api/rent3/feedback/{tn_pid}", headers=tn_hdr).status_code, 200)
        self.assertEqual(self.client.delete(f"/api/rent3/feedback/{pid}", headers=adm_hdr).status_code, 200)

        # 5) 공용 스크립트 서빙 및 퀵 메뉴·홍보 허브 연결 확인
        r_js = self.client.get("/shared/ui/r3_feedback.js")
        self.assertEqual(r_js.status_code, 200)
        self.assertIn("window.R3Feedback", r_js.text)
        r_hb = self.client.get("/rent3/hamburger.js")
        self.assertEqual(r_hb.status_code, 200)
        self.assertIn("btnQuickFeedback", r_hb.text)
        self.assertIn("댓글 · 개선 사항 접수", r_hb.text)
        r_pr = self.client.get("/rent3_promo/")
        self.assertEqual(r_pr.status_code, 200)
        self.assertIn("btnOpenFeedbackHub", r_pr.text)

        # 6) 입주 안내 모달 최종 계약서 PDF 경로·알림 읽음·RTMS 안내 회귀 검증
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_tenant", "frontend", "myhome.js"), encoding="utf-8") as mf:
            myhome_js = mf.read()
        self.assertNotIn("/contracts/${encodeURIComponent(ct.id)}/contract.pdf", myhome_js)
        self.assertIn("await openTenantContractPdf(tid, ct.id);", myhome_js)
        self.assertIn('body: { kind: "keys_released" }', myhome_js)
        self.assertIn("https://rtms.molit.go.kr", myhome_js)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "easy.js"), encoding="utf-8") as ef:
            easy_js = ef.read()
        self.assertIn("https://rtms.molit.go.kr", easy_js)
        self.assertIn("공인중개사 개입 없이", easy_js)


if __name__ == "__main__":
    unittest.main()
