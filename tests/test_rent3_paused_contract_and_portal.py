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
from apps.rent_dist._rent3_core import Building, Contract, CoSignSession, DirectChat, Lessor, Room, Tenant, contract_pdf, ensure_pool_seeded, precontract, use_pool_dir
from apps.rent_dist._rent3_core.authz import issue_claims_token, lessor_token, tenant_token
from apps.rent_dist._rent3_core.domains.cosign_registry import issue_renewal_guest_token
from apps.rent_dist.rent3_contract.routers._deps import build_renewal_diff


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
        self.assertIn("ledger.js?v=20261228a", rl.text)
        self.assertIn("hamburger.js?v=20261222a", rl.text)
        self.assertIn("core.js?v=20261228b", rl.text)
        self.assertIn("rooms.js?v=20261228d", rl.text)
        self.assertIn("r3_modes_meta.js?v=20261228a", rl.text)
        self.assertIn("r3_sigpad.js?v=20261217a", rl.text)
        self.assertIn("r3_voice_guide.js?v=20261222a", rl.text)
        self.assertIn("contracts.js?v=20261224a", rl.text)
        self.assertIn("r3_notify.js?v=20261216a", rl.text)
        self.assertIn("r3_chat_hub.js?v=20261216e", rl.text)
        self.assertIn("rental_modes_ui.js?v=20261228b", rl.text)
        self.assertIn("app.js?v=20261228c", rl.text)

        rt = self.client.get("/rent3_tenant/")
        self.assertEqual(rt.status_code, 200)
        self.assertIn("core.js?v=20261216a", rt.text)
        self.assertIn("chat.js?v=20261222a", rt.text)
        self.assertIn("r3_renewal_diff.js?v=20261217a", rt.text)
        self.assertIn("r3_voice_guide.js?v=20261222a", rt.text)
        self.assertIn("myhome.js?v=20261224a", rt.text)
        self.assertIn("r3_notify.js?v=20261216a", rt.text)
        self.assertIn("r3_chat_hub.js?v=20261216e", rt.text)
        self.assertIn("app.js?v=20261216a", rt.text)

        ra = self.client.get("/rent3_admin/")
        self.assertEqual(ra.status_code, 200)
        self.assertIn("r3_notify.js?v=20261216a", ra.text)
        self.assertIn("r3_chat_hub.js?v=20261216e", ra.text)
        self.assertIn("r3_modes_meta.js?v=20261228a", ra.text)
        self.assertIn("lessors.js?v=20261228e", ra.text)
        self.assertIn("app.js?v=20261228b", ra.text)
        self.assertIn('data-tab="onboard"', ra.text)
        self.assertIn("btnAdminFeedback", ra.text)
        self.assertNotIn("btnGoDataPool", ra.text)
        self.assertNotIn("/rent3/pool.html", ra.text)

        rc = self.client.get("/rent3_contract/")
        self.assertEqual(rc.status_code, 200)
        self.assertIn("r3_notify.js?v=20261215c", rc.text)
        self.assertIn("r3_sigpad.js?v=20261217a", rc.text)
        self.assertIn("r3_renewal_diff.js?v=20261217a", rc.text)
        self.assertIn("r3_voice_guide.js?v=20261222a", rc.text)
        self.assertIn("wizard.js?v=20261217b", rc.text)
        self.assertIn("steps.js?v=20261223b", rc.text)
        reasy = self.client.get("/rent3_contract/easy.html")
        self.assertEqual(reasy.status_code, 200)
        self.assertIn("r3_sigpad.js?v=20261217a", reasy.text)
        self.assertIn("r3_renewal_diff.js?v=20261217a", reasy.text)
        self.assertIn("r3_voice_guide.js?v=20261222a", reasy.text)
        self.assertIn("easy.js?v=1.29", reasy.text)
        self.assertIn("position: fixed;", reasy.text)
        self.assertIn("bottom: calc(18px", reasy.text)
        rren = self.client.get("/rent3_contract/renewal.html")
        self.assertEqual(rren.status_code, 200)
        for needle in ("r3_sigpad.js?v=20261217a", "r3_renewal_diff.js?v=20261217a", "r3_voice_guide.js?v=20261222a", "easy.js?v=1.29", "bottom: calc(18px"):
            self.assertIn(needle, rren.text, needle)
        base_css = self.client.get("/shared/ui/base.css").text
        self.assertIn("bottom: calc(74px", base_css)
        self.assertIn("window.R3SigPad", self.client.get("/shared/ui/r3_sigpad.js").text)
        self.assertIn("window.R3RenewalDiff", self.client.get("/shared/ui/r3_renewal_diff.js").text)
        self.assertIn("window.R3VoiceGuide", self.client.get("/shared/ui/r3_voice_guide.js").text)
        self.assertIn("r3_voice_guide.js?v=20261222a", r.text)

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

    def test_renewal_diff_exposed_across_apis_and_frontends(self):
        """연장(재계약) 시 이전 계약 대비 변경 내역(diff)이 백엔드 API와 임차인/계약 화면 전반에 노출되는지 검증."""
        t = Tenant.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(t)
        r = Room.first(branch="main", room_no=t.room_no)
        self.assertIsNotNone(r)

        prev_ct = Contract(
            branch="main",
            id_building=r.id_building,
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            tenant_name=t.name,
            tenant_phone=t.phone,
            deposit=5_000_000,
            monthly_rent=450_000,
            maintenance_fee=50_000,
            cleaning_fee=100_000,
            move_in_date="2025-12-17",
            expiry_date="2026-12-16",
            pay_timing="후불",
            special_terms="반려동물 사육 금지",
            status="ACTIVE",
        ).save(action="test_renewal_prev_ct", app_source="test")

        # 1) 금액·특약 변동 없는 경우: condition_changed_count == 0
        same_diff = build_renewal_diff(
            prev_ct,
            {
                "deposit": 5_000_000,
                "monthly_rent": 450_000,
                "maintenance_fee": 50_000,
                "cleaning_fee": 100_000,
                "move_in_date": "2026-12-17",
                "lease_term_months": 12,
                "pay_timing": "후불",
                "special_terms": "반려동물 사육 금지",
            },
        )
        self.assertEqual(same_diff["condition_changed_count"], 0)
        self.assertTrue(any(it["field"] == "period" and it["changed"] for it in same_diff["items"]))

        # 2) 월세 인상 + 특약 변경 연장 세션 생성 후 두 API 모두 diff 반환 확인
        ren_sess = CoSignSession(
            branch="main",
            id_building=r.id_building,
            building_name="시크빌",
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            mode="RENEWAL",
            prev_contract_id=prev_ct.id,
            status="IN_PROGRESS",
            current_step=2,
            terms={
                "tenant_name": t.name,
                "tenant_phone": t.phone,
                "deposit": 5_000_000,
                "monthly_rent": 500_000,
                "maintenance_fee": 50_000,
                "cleaning_fee": 100_000,
                "move_in_date": "2026-12-17",
                "lease_term_months": 12,
                "pay_timing": "후불",
                "special_terms": "반려동물 사육 금지, 주차 1대 무료",
            },
        ).save(action="test_renewal_sess_diff", app_source="test")

        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}
        s_res = self.client.get(f"/api/rent3_contract/sessions/{ren_sess.id}", headers=tn_hdr)
        self.assertEqual(s_res.status_code, 200, s_res.text)
        rc = s_res.json().get("renewal_context") or {}
        self.assertIn("diff", rc)
        diff = rc["diff"]
        self.assertEqual(diff["condition_changed_count"], 2)
        by_field = {it["field"]: it for it in diff["items"]}
        self.assertFalse(by_field["deposit"]["changed"])
        self.assertEqual(by_field["deposit"]["diff_text"], "동일")
        self.assertTrue(by_field["monthly_rent"]["changed"])
        self.assertIn("+50,000원", by_field["monthly_rent"]["diff_text"])
        self.assertTrue(by_field["special_terms"]["changed"])
        self.assertEqual(by_field["special_terms"]["diff_text"], "변경됨")

        rtok = issue_renewal_guest_token(ren_sess.id, t.phone)
        g_res = self.client.get(
            f"/api/rent3_contract/guest-renewal/{ren_sess.id}?rtok={rtok}",
            headers=tn_hdr,
        )
        self.assertEqual(g_res.status_code, 200, g_res.text)
        g_body = g_res.json().get("renewal") or {}
        self.assertIn("renewal_diff", g_body)
        self.assertEqual(g_body["renewal_diff"]["condition_changed_count"], 2)
        self.assertEqual(g_body["prev_contract"]["monthly_rent"], 450_000)
        self.assertEqual(g_body["prev_contract"]["special_terms"], "반려동물 사육 금지")

        # 3) 공용 비교 모듈 및 프론트엔드 4곳 연동 검증
        checks = [
            ("shared_ui/r3_renewal_diff.js", ("window.R3RenewalDiff", "이전 계약 대비 변경 비교", "재계약 (변경 후)")),
            ("apps/rent_dist/rent3_contract/frontend/easy.js", ("renderRenewalComparisonCard", "R3RenewalDiff.renderCard")),
            ("apps/rent_dist/rent3_contract/frontend/wizard.js", ("buildRenewalDiffHtml", "R3RenewalDiff.renderCard")),
            ("apps/rent_dist/rent3_contract/frontend/steps.js", ("R3RenewalDiff.renderCard", "rc.diff")),
            ("apps/rent_dist/rent3_tenant/frontend/myhome.js", ("R3RenewalDiff.renderCard", "연장 재계약 도착")),
        ]
        for rel, needles in checks:
            with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
                txt = fh.read()
            for needle in needles:
                self.assertIn(needle, txt, f"{rel} missing {needle}")

    def test_renewal_handwritten_signature_pad_and_pdf_sealing(self):
        """연장(재계약) 시 임차인·임대인 자필 서명(PNG data URL) 저장·채팅 누출 방지·PDF 봉인 검증."""
        lsr = Lessor.first(branch="main")
        t = Tenant.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(t)
        r = Room.first(branch="main", room_no=t.room_no)
        self.assertIsNotNone(r)

        # 1x1 유효 PNG data URL
        tiny_png = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        )
        prev_ct = Contract(
            branch="main",
            id_building=r.id_building,
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            tenant_name=t.name,
            tenant_phone=t.phone,
            deposit=5_000_000,
            monthly_rent=450_000,
            maintenance_fee=50_000,
            move_in_date="2025-12-17",
            expiry_date="2026-12-16",
            pay_timing="후불",
            status="ACTIVE",
        ).save(action="test_hand_sig_prev_ct", app_source="test")

        ren_sess = CoSignSession(
            branch="main",
            id_building=r.id_building,
            building_name="시크빌",
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            lessor_name=lsr.name,
            mode="RENEWAL",
            prev_contract_id=prev_ct.id,
            status="IN_PROGRESS",
            current_step=3,
            renewal_registry_checked_at="2026-12-17T08:00:00+09:00",
            terms={
                "tenant_name": t.name,
                "tenant_phone": t.phone,
                "deposit": 5_000_000,
                "monthly_rent": 450_000,
                "maintenance_fee": 50_000,
                "move_in_date": "2026-12-17",
                "lease_term_months": 12,
                "pay_timing": "후불",
            },
        ).save(action="test_hand_sig_sess", app_source="test")

        rtok = issue_renewal_guest_token(ren_sess.id, t.phone)
        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}

        # 0) 미가입 입주자는 연장 서명 전 먼저 입주 회원가입 필수 (차단 → /signup 완료 → 서명 가능)
        if not t.activated_at:
            r_blk = self.client.post(
                f"/api/rent3_contract/guest-renewal/{ren_sess.id}/sign",
                headers=tn_hdr,
                json={
                    "rtok": rtok,
                    "phone": t.phone,
                    "signature_name": t.name,
                    "signature_image": tiny_png,
                    "option_checked": True,
                    "option_opinion": "에어컨 정상 확인",
                },
            )
            self.assertEqual(r_blk.status_code, 400, r_blk.text)
            self.assertIn("입주 회원가입", r_blk.text)

            r_bad_login = self.client.post(
                "/api/rent3/pool/auth/login",
                json={"login_mode": "account", "identifier": t.phone, "password": "1111"},
            )
            self.assertEqual(r_bad_login.status_code, 401)
            self.assertIn("회원가입이 완료되지 않은 연장 계약 대상자", r_bad_login.text)

            r_su = self.client.post(
                f"/api/rent3_contract/guest-renewal/{ren_sess.id}/signup",
                json={"rtok": rtok, "phone": t.phone, "password": "renew1234", "agree_privacy": True},
            )
            self.assertEqual(r_su.status_code, 200, r_su.text)
            self.assertTrue(r_su.json().get("token"))
            self.assertTrue(r_su.json()["renewal"]["tenant_activated"])

            # 이미 가입된 회원이 동일 비밀번호로 재요청 시 막히지 않고 즉시 로그인 통과
            r_su_again = self.client.post(
                f"/api/rent3_contract/guest-renewal/{ren_sess.id}/signup",
                json={"rtok": rtok, "phone": t.phone, "password": "renew1234", "agree_privacy": True},
            )
            self.assertEqual(r_su_again.status_code, 200, r_su_again.text)
            self.assertTrue(r_su_again.json().get("already_member"))
            self.assertTrue(r_su_again.json().get("token"))

        # 1) 임차인 자필 서명 제출
        r_sign = self.client.post(
            f"/api/rent3_contract/guest-renewal/{ren_sess.id}/sign",
            headers=tn_hdr,
            json={
                "rtok": rtok,
                "phone": t.phone,
                "signature_name": t.name,
                "signature_image": tiny_png,
                "option_checked": True,
                "option_opinion": "에어컨 정상 확인",
            },
        )
        self.assertEqual(r_sign.status_code, 200, r_sign.text)
        updated = CoSignSession.get(ren_sess.id)
        self.assertEqual(updated.tenant_signature, tiny_png)

        # 채팅 기록에 base64 문자열이 노출되지 않고 실명이 기록되어야 함
        chats = DirectChat.find(branch="main", room_no=r.room_no)
        self.assertTrue(any(c.sender_name == t.name and "data:image/" not in c.message for c in chats))

        # 2) 임대인 대기 목록에 자필 이미지 전달 확인 + 임대인 자필 서명 최종 승인 → PDF 봉인
        r_pend = self.client.get("/api/rent3_contract/renewal-approvals/pending?branch=main", headers=lsr_hdr)
        self.assertEqual(r_pend.status_code, 200, r_pend.text)
        row = next(x for x in r_pend.json()["items"] if x["id"] == ren_sess.id)
        self.assertEqual(row["tenant_signature"], tiny_png)

        r_app = self.client.post(
            f"/api/rent3_contract/sessions/{ren_sess.id}/lessor-renewal-approve",
            headers=lsr_hdr,
            json={
                "registry_checked": True,
                "opinion_checked": True,
                "lessor_memo": "확인 완료",
                "signature_name": lsr.name,
                "signature_image": tiny_png,
            },
        )
        self.assertEqual(r_app.status_code, 200, r_app.text)
        ct_id = r_app.json()["contract"]["id"]
        ct = Contract.get(ct_id)
        self.assertEqual(ct.tenant_signature, tiny_png)
        self.assertEqual(ct.lessor_signature, tiny_png)

        pdf_bytes = contract_pdf.build_contract_pdf(ct)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertGreater(len(pdf_bytes), 2000)

        # 3) 프론트엔드 자필 서명 패드 및 회원가입 우선 연장 UI 확인
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "easy.js"), encoding="utf-8") as ef:
            easy_js = ef.read()
        for needle in ("rnSigCanvas", "btnRnClearSig", "signature_image", "자필 전자서명", "btnRnPreSignup", "btnRnMemberLogin", 'modeTabs.style.display = "none"'):
            self.assertIn(needle, easy_js, needle)
        self.assertNotIn("btnRnDeclineSignup", easy_js)
        self.assertNotIn("임대인 게시 등기부등본", easy_js)
        self.assertNotIn("임대인 등기부 책임 확인", easy_js)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js"), encoding="utf-8") as cf:
            contracts_js = cf.read()
        for needle in ("raSigCanvas", "raClearSigBtn", "임차인 자필 서명", "signature_image"):
            self.assertIn(needle, contracts_js, needle)
        self.assertNotIn("rnRegRespChk", contracts_js)
        self.assertNotIn("exRegRespChk", contracts_js)

    def test_onsite_precontract_and_step4_handwritten_signatures_and_pdf(self):
        """신규 간편 대면 계약(임차인·임대인 자필 서명)과 Step 4 자필 필수 검증 및 RGBA PNG PDF 날인 확인."""
        import base64
        import io
        from PIL import Image, ImageDraw
        from reportlab.lib.styles import ParagraphStyle  # type: ignore[import-untyped]

        # 1) 투명 배경 RGBA 캔버스 서명 PNG 생성 후 _sig_flowable 변환 확인
        im = Image.new("RGBA", (600, 130), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.line([(40, 80), (220, 40), (420, 90), (540, 50)], fill=(15, 23, 42, 255), width=4)
        buf = io.BytesIO()
        im.save(buf, format="PNG")
        canvas_png = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

        fl = contract_pdf._sig_flowable(canvas_png, ParagraphStyle("sigtest"))
        self.assertEqual(type(fl).__name__, "Image")

        # 2) 간편 대면 신규 계약 전체 흐름: 임차인 자필 서명 → 임대인 현장 승인 자필 서명 → 계약금 확정 → Contract/PDF 반영
        lsr = Lessor.first(branch="main")
        self.assertIsNotNone(lsr)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        vacant = next((rm for rm in Room.find(branch="main") if not rm.is_occupied), None)
        if vacant is None:
            vacant = Room(
                branch="main",
                id_building=Building.first(branch="main").id,
                room_no="998",
                deposit=5_000_000,
                monthly_rent=450_000,
                maintenance_fee=50_000,
                is_published=True,
            ).save(action="test_sig_vacant", app_source="test")

        pc = precontract.create_precontract(
            branch="main",
            room_no=vacant.room_no,
            applicant_name="서명테스트",
            applicant_phone="010-7788-9900",
            pin="1234",
            visit_date="2026-12-20",
            visit_time="14:00",
            move_in_date="2026-12-25",
            lease_term_months=12,
            checks={
                "consent_privacy": True,
                "consent_precontract": True,
                "consent_direct": True,
                "registry_checked": True,
                "terms_checked": True,
                "precontract_checked": True,
            },
        )
        pc_tok = precontract.issue_pc_token(pc.id, pc.applicant_phone)
        precontract.reply_visit(pc, "현장에서 뵙겠습니다.")

        r_os = self.client.post(
            f"/api/rent3_contract/precontract/{pc.id}/onsite-sign",
            json={
                "pc_token": pc_tok,
                "onsite_id_checked": True,
                "onsite_facility_checked": True,
                "signature_name": "서명테스트",
                "signature_image": canvas_png,
                "facility_memo": "시설 정상",
            },
        )
        self.assertEqual(r_os.status_code, 200, r_os.text)
        self.assertEqual(r_os.json()["precontract"]["tenant_signature"], canvas_png)

        r_oa = self.client.post(
            f"/api/rent3_contract/precontract/{pc.id}/lessor-onsite-approve",
            headers=lsr_hdr,
            json={
                "id_checked": True,
                "terms_checked": True,
                "lessor_memo": "확인 완료",
                "signature_image": canvas_png,
            },
        )
        self.assertEqual(r_oa.status_code, 200, r_oa.text)
        self.assertEqual(r_oa.json()["precontract"]["lessor_signature"], canvas_png)

        r_comp = self.client.post(
            f"/api/rent3_contract/precontract/{pc.id}/lessor-complete",
            headers=lsr_hdr,
            json={"deposit_confirmed": True},
        )
        self.assertEqual(r_comp.status_code, 200, r_comp.text)
        ct_id = r_comp.json()["contract_id"]
        ct = Contract.get(ct_id)
        self.assertEqual(ct.tenant_signature, canvas_png)
        self.assertEqual(ct.lessor_signature, canvas_png)

        pdf_bytes = contract_pdf.build_contract_pdf(ct)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
        self.assertIn(b"/Subtype /Image", pdf_bytes)

        # 3) 공용 자필 서명 모듈 및 프론트엔드 자필 필수 검증 확인
        with open(os.path.join(ROOT, "shared_ui", "r3_sigpad.js"), encoding="utf-8") as spf:
            sigpad_js = spf.read()
        for needle in ("window.R3SigPad", "fieldHtml", "previewHtml", "hasStroke", "destroy"):
            self.assertIn(needle, sigpad_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "easy.js"), encoding="utf-8") as ef:
            easy_js = ef.read()
        for needle in ("onSigCanvas", "btnOnClearSig", "onSigPad.hasStroke()", "R3SigPad.bind"):
            self.assertIn(needle, easy_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js"), encoding="utf-8") as cf:
            contracts_js = cf.read()
        for needle in ("oaSigCanvas", "oaClearSigBtn", "oaPad.hasStroke()", "R3SigPad.previewHtml"):
            self.assertIn(needle, contracts_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "steps.js"), encoding="utf-8") as sf:
            steps_js = sf.read()
        self.assertIn("activeSigPad.hasStroke()", steps_js)
        self.assertIn("sigCanvasHint", steps_js)

    def test_voice_guide_catalog_and_all_app_hooks(self):
        """외부 JSON 음성 안내 카탈로그(ko.json) 서빙 및 매물·임차인·임대인·계약방 키 정합성 검증."""
        import re

        r_cat = self.client.get("/shared/ui/voice_guides/ko.json")
        self.assertEqual(r_cat.status_code, 200, r_cat.text)
        cat = r_cat.json()
        self.assertEqual(cat.get("lang"), "ko-KR")
        msgs = cat.get("messages") or {}
        self.assertGreaterEqual(len(msgs), 30)

        for req_key in (
            "listing.detail", "listing.registry",
            "tenant.myhome", "tenant.listings", "tenant.movein_modal", "tenant.renewal_modal",
            "lessor.tab_ledger", "lessor.tab_rooms", "lessor.tab_expiry",
            "lessor.modal_smart_contract", "lessor.modal_onsite_approve", "lessor.modal_renewal_approve",
            "easy.new_form", "easy.onsite_sign", "easy.renewal_reg", "easy.renewal_sign",
            "wizard.enter", "wizard.id_check", "wizard.terms", "wizard.sign", "wizard.completed",
        ):
            self.assertIn(req_key, msgs, req_key)
            self.assertTrue(str(msgs[req_key]).strip(), req_key)

        # 정적 코드에서 호출하는 모든 고정 키가 ko.json에 존재하는지 교차 검증
        targets = [
            "apps/rent_dist/rent3/frontend/listing_modal.js",
            "apps/rent_dist/rent3_tenant/frontend/myhome.js",
            "apps/rent_dist/rent3_lessor/frontend/contracts.js",
            "apps/rent_dist/rent3_contract/frontend/easy.js",
        ]
        for rel in targets:
            with open(os.path.join(ROOT, rel), encoding="utf-8") as fh:
                src = fh.read()
            for m in re.finditer(r'R3VoiceGuide\.say\(\s*"([a-z0-9_.]+)"', src):
                k = m.group(1)
                self.assertIn(k, msgs, f"{rel} references missing voice key: {k}")

    def test_listing_publish_requires_registry_and_accuracy_confirmation(self):
        """매물 등록(공개) 시 등기부등본 등재 및 임대인 현황 일치·책임 확인 필수 차단 검증."""
        lsr = Lessor.first(branch="main")
        self.assertIsNotNone(lsr)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        bldg = Building.first(branch="main")
        rm = Room(
            branch="main",
            id_building=bldg.id,
            room_no="997",
            deposit=5_000_000,
            monthly_rent=450_000,
            maintenance_fee=50_000,
            is_published=False,
            registry_checked=False,
            registry_info={},
        ).save(action="test_listing_reg_seed", app_source="test")

        # 1) 등기부 미등재 상태에서 매물 공개(require_registry=True) → 400 차단
        r_no_reg = self.client.post(
            "/api/rent3_lessor/rooms",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": "997",
                "deposit": 5_000_000,
                "monthly_rent": 450_000,
                "is_published": True,
                "require_registry": True,
                "registry_accuracy_confirmed": False,
            },
        )
        self.assertEqual(r_no_reg.status_code, 400, r_no_reg.text)
        self.assertIn("등기부등본", r_no_reg.text)

        # 2) 등기부 등재 후 책임 확인 체크 미체크 → 400 차단
        rm.registry_checked = True
        rm.registry_info = {"owner_name": lsr.name, "mortgage_amount": 0, "seizure_or_trust": "없음", "verified_at": "2026-12-17"}
        rm.save(action="test_listing_reg_set", app_source="test")

        r_no_chk = self.client.post(
            "/api/rent3_lessor/rooms",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": "997",
                "deposit": 5_000_000,
                "monthly_rent": 450_000,
                "is_published": True,
                "require_registry": True,
                "registry_accuracy_confirmed": False,
            },
        )
        self.assertEqual(r_no_chk.status_code, 400, r_no_chk.text)

        # 3) 등기부 등재 + 책임 확인 체크 → 200 공개 성공 및 확인 시각 기록
        r_ok = self.client.post(
            "/api/rent3_lessor/rooms",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": "997",
                "deposit": 5_000_000,
                "monthly_rent": 450_000,
                "is_published": True,
                "require_registry": True,
                "registry_accuracy_confirmed": True,
            },
        )
        self.assertEqual(r_ok.status_code, 200, r_ok.text)
        rm_after = Room.get(rm.id)
        self.assertTrue(rm_after.is_published)
        self.assertTrue((rm_after.registry_info or {}).get("lessor_accuracy_confirmed"))

        # 4) 프론트엔드 rooms.js / ledger.js 필수 차단 가드 확인
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "rooms.js"), encoding="utf-8") as rf:
            rooms_js = rf.read()
        for needle in ("nrRegAccuracyChk", "require_registry", "매물 공개 불가", "등기부등본 먼저 등재하기"):
            self.assertIn(needle, rooms_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "ledger.js"), encoding="utf-8") as lf:
            ledger_js = lf.read()
        self.assertIn("openRoomRegistryModal", ledger_js)
        self.assertIn("현황 일치·책임 확인", ledger_js)

    def test_building_multifamily_setting_and_registry_propagation(self):
        """건물 기초자료 다가구주택 체크 설정, 포털 노출 및 임차인 등기부 최신화 시 타 호실 자동 반영 분기 검증."""
        from apps.rent_dist._rent3_core import roomregistry as rr

        lsr = Lessor.first(branch="main")
        bldg = Building.first(branch="main")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(bldg)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}

        # 1) 건물 기초자료 수정 API로 다가구주택(is_multifamily=True) 저장
        r_ed = self.client.post(
            "/api/rent3_lessor/building/edit",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "building_name": bldg.building_name or "시크빌",
                "address": bldg.address or "인천 서구",
                "is_multifamily": True,
            },
        )
        self.assertEqual(r_ed.status_code, 200, r_ed.text)
        self.assertTrue(r_ed.json()["building"]["is_multifamily"])
        self.assertTrue(Building.first(branch="main").is_multifamily)

        # 2) 공개 매물 목록에도 is_multifamily=True 노출 확인
        rooms = Room.find(branch="main")
        self.assertGreaterEqual(len(rooms), 2)
        rm_a = next((x for x in rooms if not x.is_occupied), None)
        if rm_a is None:
            rm_a = Room(
                branch="main",
                id_building=bldg.id,
                room_no="996",
                deposit=5_000_000,
                monthly_rent=450_000,
                maintenance_fee=50_000,
                is_published=True,
            ).save(action="test_mf_vacant", app_source="test")
        else:
            rm_a.is_published = True
            rm_a.save(action="test_mf_pub", app_source="test")
        rm_b = next(x for x in Room.find(branch="main") if x.id != rm_a.id)
        r_pub = self.client.get("/api/rent3/pool/landing")
        self.assertEqual(r_pub.status_code, 200)
        item_a = next((x for x in r_pub.json().get("listings", []) if x["id"] == rm_a.id), None)
        self.assertIsNotNone(item_a)
        self.assertTrue(item_a["is_multifamily"])
        r_tpub = self.client.get("/api/rent3_tenant/listings?branch=main")
        self.assertEqual(r_tpub.status_code, 200)
        t_item_a = next((x for x in r_tpub.json().get("listings", []) if x["id"] == rm_a.id), None)
        self.assertIsNotNone(t_item_a)
        self.assertTrue(t_item_a["is_multifamily"])

        # 3) 다가구주택(True) 상태에서 한 호실 등기부 최신화 → 같은 건물 타 호실에도 자동 전파
        ok = rr.overwrite_from_verified_read(
            rm_a,
            "ct_mf_1",
            {
                "status": "ok",
                "owner_name": lsr.name,
                "mortgage_total": 0,
                "mortgage_count": 0,
                "seizure_or_trust": "없음",
                "issue_number": "MF-SHARED-001",
                "viewed_at": "2026-12-17",
            },
            source="tenant_renewal",
        )
        self.assertTrue(ok)
        rm_b_after = Room.get(rm_b.id)
        self.assertTrue(rm_b_after.registry_checked)
        self.assertEqual((rm_b_after.registry_info or {}).get("issue_number"), "MF-SHARED-001")
        self.assertEqual((rm_b_after.registry_info or {}).get("shared_from"), rm_a.id)

        # 4) 다가구주택 해제(False, 구분등기) 후 한 호실 최신화 → 타 호실은 변경되지 않음
        r_ed2 = self.client.post(
            "/api/rent3_lessor/building/edit",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "building_name": bldg.building_name or "시크빌",
                "address": bldg.address or "인천 서구",
                "is_multifamily": False,
            },
        )
        self.assertEqual(r_ed2.status_code, 200, r_ed2.text)
        rr.overwrite_from_verified_read(
            rm_a,
            "ct_mf_2",
            {
                "status": "ok",
                "owner_name": lsr.name,
                "mortgage_total": 0,
                "mortgage_count": 0,
                "seizure_or_trust": "없음",
                "issue_number": "UNIT-ONLY-002",
                "viewed_at": "2026-12-17",
            },
            source="tenant_renewal",
        )
        self.assertEqual((Room.get(rm_a.id).registry_info or {}).get("issue_number"), "UNIT-ONLY-002")
        self.assertEqual((Room.get(rm_b.id).registry_info or {}).get("issue_number"), "MF-SHARED-001")

        # 5) 프론트엔드 체크박스 및 포털 표시 확인
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "rooms.js"), encoding="utf-8") as rf:
            rooms_js = rf.read()
        for needle in ("bdMultifamily", "fbMultifamily", "is_multifamily"):
            self.assertIn(needle, rooms_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3", "frontend", "listing_modal.js"), encoding="utf-8") as lm:
            lm_js = lm.read()
        self.assertIn("listing.is_multifamily", lm_js)

    def test_registered_rental_phase1_cap_and_renthome_alerts(self):
        """주택임대사업자(등록 민간임대주택) 1단계: 건물/호실 설정, 신규 교체 5% 상한 검증, 렌트홈 3개월 신고 D-Day 알림·완료 처리."""
        from apps.rent_dist._rent3_core import notifications as notif_mod, registered_rental as rr_mod

        lsr = Lessor.first(branch="main")
        bldg = Building.first(branch="main")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(bldg)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}

        # 1) 건물 기초자료에 6년 단기 민간임대 + 특정 호실(995) 지정 저장
        r_ed = self.client.post(
            "/api/rent3_lessor/building/edit",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "building_name": bldg.building_name or "시크빌",
                "address": bldg.address or "인천 서구",
                "is_registered_rental": True,
                "rental_reg_type": "SHORT_6Y",
                "rental_reg_number": "제2026-인천서구-0123호",
                "rental_obligation_start": "2026-01-01",
                "rental_obligation_end": "2032-01-01",
                "registered_rental_rooms": "995",
            },
        )
        self.assertEqual(r_ed.status_code, 200, r_ed.text)
        b_now = Building.first(branch="main")
        self.assertTrue(b_now.is_registered_rental)
        self.assertTrue(b_now.is_registered_rental_room("995"))
        self.assertFalse(b_now.is_registered_rental_room("201"))

        # 2) 등록 호실 995 + 직전 종료 계약(보증금 500만 / 월세 40만 → 5% 상한 525만 / 42만) 시드
        rm = Room(
            branch="main",
            id_building=b_now.id,
            room_no="995",
            deposit=5_000_000,
            monthly_rent=400_000,
            maintenance_fee=50_000,
            is_published=False,
            registry_checked=True,
            registry_info={"owner_name": lsr.name, "mortgage_amount": 0, "seizure_or_trust": "없음", "verified_at": "2026-12-17"},
        ).save(action="test_rr_room", app_source="test")
        Contract(
            branch="main",
            id_building=b_now.id,
            id_room=rm.id,
            room_no="995",
            id_lessor=lsr.id,
            lessor_name=lsr.name,
            tenant_name="이전세입자",
            deposit=5_000_000,
            monthly_rent=400_000,
            maintenance_fee=50_000,
            contract_date="2025-12-01",
            move_in_date="2025-12-10",
            expiry_date="2026-12-10",
            ended_at="2026-12-10",
            status="ENDED",
        ).save(action="test_rr_prev_ct", app_source="test")

        # 3) 신규 세입자용 매물 등록 시 5% 초과(43만 원) → 400 차단, 5% 이내(42만 원) → 200 통과
        r_over = self.client.post(
            "/api/rent3_lessor/rooms",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": "995",
                "deposit": 5_000_000,
                "monthly_rent": 430_000,
                "maintenance_fee": 50_000,
                "is_published": True,
                "require_registry": True,
                "registry_accuracy_confirmed": True,
            },
        )
        self.assertEqual(r_over.status_code, 400, r_over.text)
        self.assertIn("5% 상한", r_over.text)

        r_ok = self.client.post(
            "/api/rent3_lessor/rooms",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": "995",
                "deposit": 5_250_000,
                "monthly_rent": 420_000,
                "maintenance_fee": 50_000,
                "is_published": True,
                "require_registry": True,
                "registry_accuracy_confirmed": True,
            },
        )
        self.assertEqual(r_ok.status_code, 200, r_ok.text)

        # 4) 포털 매물 목록에 등록 민간임대주택 배지 필드 노출 확인
        r_land = self.client.get("/api/rent3/pool/landing")
        self.assertEqual(r_land.status_code, 200)
        pub_995 = next((x for x in r_land.json().get("listings", []) if x["id"] == rm.id), None)
        self.assertIsNotNone(pub_995)
        self.assertTrue(pub_995["is_registered_rental"])
        self.assertEqual(pub_995["rental_reg_label"], "6년 단기 민간임대")

        # 5) 신규 계약 체결 시 렌트홈 3개월 신고 의무 자동 생성 → 대시보드/알림 노출 → 완료 처리 후 해소
        ct_new = Contract(
            branch="main",
            id_building=b_now.id,
            id_room=rm.id,
            room_no="995",
            id_lessor=lsr.id,
            lessor_name=lsr.name,
            tenant_name="신규임차인",
            tenant_phone="010-9955-0011",
            deposit=5_250_000,
            monthly_rent=420_000,
            maintenance_fee=50_000,
            contract_date="2026-12-17",
            move_in_date="2026-12-20",
            expiry_date="2027-12-20",
            status="ACTIVE",
        )
        self.assertTrue(rr_mod.apply_renthome_requirement(ct_new, room=rm, bldg=b_now))
        self.assertEqual(ct_new.renthome_report_due_date, "2027-03-17")
        ct_new.save(action="test_rr_new_ct", app_source="test")

        d_res = self.client.get("/api/rent3_lessor/dashboard?branch=main", headers=lsr_hdr)
        self.assertEqual(d_res.status_code, 200)
        rh_list = d_res.json().get("renthome_reports", [])
        self.assertTrue(any(x["contract_id"] == ct_new.id and x["due_date"] == "2027-03-17" for x in rh_list), rh_list)

        nf = notif_mod.summary("lessor", lsr, key=f"lessor:{lsr.id}", use_cache=False)
        self.assertTrue(any(it.get("kind") == f"renthome:{ct_new.id}" for it in nf.get("items", [])), nf)

        r_done = self.client.post(
            f"/api/rent3_lessor/contracts/{ct_new.id}/renthome-report",
            headers=lsr_hdr,
            json={"branch": "main", "memo": "렌트홈-2026-12345"},
        )
        self.assertEqual(r_done.status_code, 200, r_done.text)
        ct_after = Contract.get(ct_new.id)
        self.assertTrue(bool(ct_after.renthome_reported_at))
        self.assertEqual(ct_after.renthome_report_memo, "렌트홈-2026-12345")

        d_res2 = self.client.get("/api/rent3_lessor/dashboard?branch=main", headers=lsr_hdr)
        self.assertFalse(any(x["contract_id"] == ct_new.id for x in d_res2.json().get("renthome_reports", [])))

        # 6) 프론트엔드 UI 훅 확인
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "rooms.js"), encoding="utf-8") as rf:
            rooms_js = rf.read()
        for needle in ("bdRegRental", "bdRegType", "bdRegNumber", "registered_rental_cap", "5% 상한 의무 적용 호실"):
            self.assertIn(needle, rooms_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "ledger.js"), encoding="utf-8") as lf:
            ledger_js = lf.read()
        for needle in ("renthomeAlertCard", "btn-rh-copy", "btn-rh-done", "/renthome-report"):
            self.assertIn(needle, ledger_js, needle)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3", "frontend", "listing_modal.js"), encoding="utf-8") as lmf:
            lm_js = lmf.read()
        self.assertIn("listing.is_registered_rental", lm_js)

    def test_demo_sandbox_cleanup_and_backup_purge_demo_pdfs(self):
        """체험(demo_*) 종료·만료 정리 및 백업 시 체험용 PDF가 삭제되고 실제 운영 PDF는 보존되는지 검증."""
        import tarfile
        from apps.rent_dist._rent3_core import backup as backup_mod
        from apps.rent_dist._rent3_core import demo_sandbox
        from apps.rent_dist._rent3_core.pool import pool

        pool_dir = pool().pool_dir
        contracts_dir = os.path.join(pool_dir, "uploads", "contracts")
        listings_dir = os.path.join(pool_dir, "uploads", "listing_pdfs")
        os.makedirs(contracts_dir, exist_ok=True)
        os.makedirs(listings_dir, exist_ok=True)

        real_pdf = os.path.join(contracts_dir, "ct_main_keep_test.pdf")
        orphan_ct_pdf = os.path.join(contracts_dir, "ct_demo_old999_201.pdf")
        orphan_room_pdf = os.path.join(listings_dir, "room_demo_old999_301.pdf")
        demo_br = "demo_pdf99"
        demo_ct_pdf = os.path.join(contracts_dir, f"ct_{demo_br}_201.pdf")
        demo_room_pdf = os.path.join(listings_dir, f"room_{demo_br}_301.pdf")
        created_backup_path = None

        try:
            with open(real_pdf, "wb") as f:
                f.write(b"%PDF-1.4\nreal-keep\n")
            with open(orphan_ct_pdf, "wb") as f:
                f.write(b"%PDF-1.4\norphan-ct\n")
            with open(orphan_room_pdf, "wb") as f:
                f.write(b"%PDF-1.4\norphan-room\n")

            # 1) 체험 샌드박스 생성 시 계약서/매물안내서 PDF 생성 및 고아 체험 PDF 정리 확인
            demo_sandbox.ensure_demo_sandbox(reset=True, demo_branch=demo_br)
            self.assertTrue(os.path.isfile(demo_ct_pdf))
            self.assertTrue(os.path.isfile(demo_room_pdf))
            self.assertFalse(os.path.exists(orphan_ct_pdf))
            self.assertFalse(os.path.exists(orphan_room_pdf))
            self.assertTrue(os.path.isfile(real_pdf))

            # 2) 체험 종료(cleanup_demo_sandbox) 시 해당 체험 PDF 즉시 삭제, 실제 운영 PDF는 보존
            demo_sandbox.cleanup_demo_sandbox(demo_br)
            self.assertFalse(os.path.exists(demo_ct_pdf))
            self.assertFalse(os.path.exists(demo_room_pdf))
            self.assertTrue(os.path.isfile(real_pdf))

            # 3) 백업 생성(backup.create) 전 고아 체험 PDF 자동 정리 및 아카이브 제외 확인
            #    (암호화 키가 없어 Lessor.all()이 실패하는 백업 서비스 환경에서도 정상 정리되어야 함)
            from unittest.mock import patch
            with open(orphan_ct_pdf, "wb") as f:
                f.write(b"%PDF-1.4\norphan-before-backup\n")
            with patch.object(Lessor, "all", side_effect=RuntimeError("no crypto key")):
                info = backup_mod.create()
            created_backup_path = backup_mod.path_for(info["name"])
            self.assertFalse(os.path.exists(orphan_ct_pdf))
            self.assertTrue(os.path.isfile(real_pdf))
            with tarfile.open(created_backup_path, "r:gz") as tf:
                names = tf.getnames()
            self.assertTrue(any(n.endswith("uploads/contracts/ct_main_keep_test.pdf") for n in names), names)
            self.assertFalse(any("demo_old999" in n or demo_br in n for n in names), names)
        finally:
            demo_sandbox.cleanup_demo_sandbox(demo_br)
            for p in (real_pdf, orphan_ct_pdf, orphan_room_pdf, created_backup_path):
                if p and os.path.isfile(p):
                    try:
                        os.remove(p)
                    except OSError:
                        pass

    def test_quick_menu_category_accordion_and_rent3_corp_entry(self):
        """임대인 퀵 메뉴에 법인 임대 관리(/rent3_corp/)가 추가되고, 접기 버튼 제거 + 대분류 아코디언으로 동작하는지 검증."""
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "core.js"), encoding="utf-8") as cf:
            core_js = cf.read()
        self.assertIn('href: "/rent3_corp/"', core_js)
        self.assertIn("법인 임대 관리", core_js)
        self.assertNotIn("more: true", core_js)
        self.assertNotIn('id: "btnMgmtFee"', core_js)
        self.assertNotIn('tab: "bldgtax"', core_js)
        self.assertIn("registeredOnly: true", core_js)

        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "tax.js"), encoding="utf-8") as tf:
            tax_js = tf.read()
        self.assertIn('id="btnMgmtFee"', tax_js)
        self.assertIn('on("btnMgmtFee", "click"', tax_js)

        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3", "frontend", "hamburger.js"), encoding="utf-8") as hf:
            hb_js = hf.read()
        for needle in ("bindCategoryToggle", "r3-grp-caret", "r3-drawer__section:not(.is-open)>.r3-drawer__grid{display:none}"):
            self.assertIn(needle, hb_js, needle)
        for obsolete in ("r3-more-toggle", "r3-more-sec", "더 많은 기능 보기"):
            self.assertNotIn(obsolete, hb_js, obsolete)

        with open(os.path.join(ROOT, "apps", "rent3_corp", "app.py"), encoding="utf-8") as apf:
            corp_app_py = apf.read()
        self.assertIn('os.getenv("RENT3_CORP_POOL") or os.getenv("RENT3_POOL_DIR")', corp_app_py)

        # 사업자등록증 업로드·확인 후 저장 시 모달이 다시 열리지 않고 자동으로 닫히는지 검증
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "rooms.js"), encoding="utf-8") as rf:
            rooms_js = rf.read()
        mbiz_block = rooms_js[rooms_js.index('$m("mbizSubmit")'):rooms_js.index("async function showTenantBizRegModal")]
        self.assertIn("closeModal();", mbiz_block)
        self.assertNotIn("await showBizRegModal();", mbiz_block)
        tbiz_block = rooms_js[rooms_js.index('$m("tbizSubmit")'):rooms_js.index("async function openLessorTermsPdf")]
        self.assertIn("closeModal();", tbiz_block)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_tenant", "frontend", "chat.js"), encoding="utf-8") as tcf:
            tchat_js = tcf.read()
        self.assertIn("R3.closeModal();", tchat_js[tchat_js.index('body.querySelector("#tbSubmit")'):])

    def test_broker_photo_ai_ocr_and_replace_photo_only(self):
        """중개계약서 사진 Gemini AI OCR 자동 추출, 기존 계약 사진 단독 교체(계약·수납 유지 + 타지점 차단), 샘플 버튼 체험전용 숨김 검증."""
        import base64
        import io
        from PIL import Image
        from apps.rent_dist._rent3_core.pool import pool

        lsr = Lessor.first(branch="main")
        other_lsr = Lessor.first(branch="sunho")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(other_lsr)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        other_hdr = {"Authorization": f"Bearer {lessor_token(other_lsr)}"}

        buf_png = io.BytesIO()
        Image.new("RGB", (60, 40), (240, 244, 248)).save(buf_png, format="PNG")
        png_url = "data:image/png;base64," + base64.b64encode(buf_png.getvalue()).decode("ascii")

        buf_jpg = io.BytesIO()
        Image.new("RGB", (60, 40), (255, 250, 240)).save(buf_jpg, format="JPEG")
        jpg_url = "data:image/jpeg;base64," + base64.b64encode(buf_jpg.getvalue()).decode("ascii")

        # 1) AI 사진 OCR 추출 API 검증 (Gemini 응답 모킹)
        fake_raw = {
            "document_type": "lease_contract",
            "readable": True,
            "room_no": "403호",
            "lease_type": "월세",
            "pay_timing": "후불",
            "deposit": 5000000,
            "monthly_rent": 300000,
            "maintenance_fee": 150000,
            "contract_deposit": 500000,
            "contract_date": "2026-12-23",
            "move_in_date": "2026-12-31",
            "expiry_date": "2027-12-30",
            "tenant_name": "김임차",
            "tenant_phone": "010-1234-5678",
            "broker_agency_name": "우리공인중개사사무소",
            "broker_agent_name": "이재호",
            "broker_phone": "032-582-7070",
            "special_terms": "퇴실 청소비 10만원",
        }
        with patch("apps.rent_dist._rent3_core.registry_ai.read_broker_contract", return_value={"status": "ok", "raw": fake_raw, "message": ""}):
            r_ai = self.client.post(
                "/api/rent3_lessor/contracts/analyze-broker-photo",
                headers=lsr_hdr,
                json={"branch": "main", "photo_data_url": png_url, "photo_filename": "403_paper.png"},
            )
        self.assertEqual(r_ai.status_code, 200, r_ai.text)
        body_ai = r_ai.json()
        self.assertTrue(body_ai["success"])
        self.assertEqual(body_ai["status"], "ok")
        p = body_ai["parsed"]
        self.assertEqual(p["room_no"], "403")
        self.assertEqual(p["deposit"], 5000000)
        self.assertEqual(p["monthly_rent"], 300000)
        self.assertEqual(p["lease_term_months"], 12)
        self.assertEqual(p["broker_agency_name"], "우리공인중개사사무소")

        # 2) 기존 계약 사진 단독 교체 (계약 조건 유지, 구 확장자 삭제, 타 지점 403 차단)
        ct = Contract.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(ct)
        orig_deposit, orig_rent, orig_move_in = ct.deposit, ct.monthly_rent, ct.move_in_date
        r_png = self.client.post(
            f"/api/rent3_lessor/contracts/{ct.id}/photo",
            headers=lsr_hdr,
            json={"branch": "main", "photo_data_url": png_url, "photo_filename": "old_sample.png"},
        )
        self.assertEqual(r_png.status_code, 200, r_png.text)
        old_abs = os.path.join(pool().pool_dir, r_png.json()["photo_file"])
        self.assertTrue(os.path.isfile(old_abs))

        r_forbid = self.client.post(
            f"/api/rent3_lessor/contracts/{ct.id}/photo",
            headers=other_hdr,
            json={"branch": "sunho", "photo_data_url": jpg_url, "photo_filename": "hijack.jpg"},
        )
        self.assertEqual(r_forbid.status_code, 403)

        r_jpg = self.client.post(
            f"/api/rent3_lessor/contracts/{ct.id}/photo",
            headers=lsr_hdr,
            json={"branch": "main", "photo_data_url": jpg_url, "photo_filename": "real_403.jpg"},
        )
        self.assertEqual(r_jpg.status_code, 200, r_jpg.text)
        new_abs = os.path.join(pool().pool_dir, r_jpg.json()["photo_file"])
        self.assertTrue(os.path.isfile(new_abs))
        self.assertFalse(os.path.exists(old_abs))
        ct_after = Contract.get(ct.id)
        self.assertEqual(ct_after.deposit, orig_deposit)
        self.assertEqual(ct_after.monthly_rent, orig_rent)
        self.assertEqual(ct_after.move_in_date, orig_move_in)
        self.assertEqual(ct_after.contract_photo_name, "real_403.jpg")

        # 3) 프론트엔드 UI 훅 및 샘플 버튼 체험전용 숨김 검증
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js"), encoding="utf-8") as cf:
            cjs = cf.read()
        for needle in ("btnAnalyzeBrokerPhoto", "/contracts/analyze-broker-photo", "showContractPhotoModal", "showReplaceContractPhotoModal", "isDemoBranch"):
            self.assertIn(needle, cjs, needle)

    def test_cancelled_renewal_link_redirects_to_newer_active_renewal(self):
        """취소된 이전 연장 링크로 임차인이 재접속해도 같은 호실·같은 임차인의 새 연장 계약(superseded_url)으로 자동 연결되는지 검증."""
        from apps.rent_dist._rent3_core.domains.cosign_registry import issue_renewal_guest_token

        t = Tenant.first(branch="main", status="ACTIVE")
        r = Room.get(t.current_room_id) if (t and t.current_room_id) else Room.first(branch="main")
        self.assertIsNotNone(t)
        self.assertIsNotNone(r)

        old_s = CoSignSession(
            branch="main",
            id_building=r.id_building,
            building_name="시크빌",
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            mode="RENEWAL",
            status="CANCELLED",
            current_step=3,
            terms={"tenant_name": t.name, "tenant_phone": t.phone},
        ).save(action="test_old_cancelled_renewal", app_source="test")
        new_s = CoSignSession(
            branch="main",
            id_building=r.id_building,
            building_name="시크빌",
            id_room=r.id,
            room_no=r.room_no,
            id_tenant=t.id,
            mode="RENEWAL",
            status="IN_PROGRESS",
            current_step=3,
            terms={"tenant_name": t.name, "tenant_phone": t.phone},
        ).save(action="test_new_active_renewal", app_source="test")
        try:
            old_tok = issue_renewal_guest_token(old_s.id, t.phone or "")
            res = self.client.get(f"/api/rent3_contract/guest-renewal/{old_s.id}?rtok={old_tok}")
            self.assertEqual(res.status_code, 200, res.text)
            ren = res.json()["renewal"]
            self.assertEqual(ren["status"], "CANCELLED")
            self.assertEqual(ren["superseded_session_id"], new_s.id)
            self.assertIn(f"/rent3_contract/renewal.html?t={new_s.id}.", ren["superseded_url"])

            # 리다이렉트된 새 링크도 실제 정상 조회 가능해야 함
            new_tok = ren["superseded_url"].rsplit(".", 1)[1]
            res2 = self.client.get(f"/api/rent3_contract/guest-renewal/{new_s.id}?rtok={new_tok}")
            self.assertEqual(res2.status_code, 200, res2.text)
            self.assertEqual(res2.json()["renewal"]["status"], "IN_PROGRESS")

            with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "easy.js"), encoding="utf-8") as ef:
                easy_js = ef.read()
            self.assertIn("r.superseded_url", easy_js)
            self.assertIn("window.location.replace(r.superseded_url)", easy_js)
        finally:
            old_s.delete(action="test_cleanup", app_source="test")
            new_s.delete(action="test_cleanup", app_source="test")

    def test_tenant_tax_certificate_real_pdf_download(self):
        """임차인 연말정산 납부확인서 정식 서버 A4 PDF 다운로드 및 타 임차인 403 차단 검증."""
        tenants = [x for x in Tenant.find(branch="main") if x.status == "ACTIVE"]
        self.assertGreaterEqual(len(tenants), 2)
        t1, t2 = tenants[0], tenants[1]
        hdr1 = {"Authorization": f"Bearer {tenant_token(t1)}"}
        hdr2 = {"Authorization": f"Bearer {tenant_token(t2)}"}

        res = self.client.get(f"/api/rent3_tenant/myhome/{t1.id}/certificate.pdf", headers=hdr1)
        self.assertEqual(res.status_code, 200, res.text)
        self.assertIn("application/pdf", res.headers.get("content-type", ""))
        self.assertTrue(res.content.startswith(b"%PDF-"), res.content[:32])
        self.assertGreater(len(res.content), 2000)
        self.assertIn("filename*=UTF-8''", res.headers.get("content-disposition", ""))

        forbid = self.client.get(f"/api/rent3_tenant/myhome/{t1.id}/certificate.pdf", headers=hdr2)
        self.assertEqual(forbid.status_code, 403)

        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_tenant", "frontend", "myhome.js"), encoding="utf-8") as mf:
            mh_js = mf.read()
        self.assertIn("downloadTenantCertificatePdf", mh_js)
        self.assertIn("/certificate.pdf", mh_js)
        self.assertIn("btnDownloadCertPdf", mh_js)
        self.assertNotIn("납부수단", mh_js)
        self.assertNotIn("현금영수증 승인번호", mh_js)
        with open(os.path.join(ROOT, "apps", "rent_dist", "_rent3_core", "contract_pdf.py"), encoding="utf-8") as pf:
            pdf_py = pf.read()
        self.assertNotIn('th("납부수단")', pdf_py)
        self.assertNotIn('th("현금영수증 승인번호")', pdf_py)

    def test_new_and_renewal_contracts_vat_tax_invoice_controls_and_pdf(self):
        """신규·연장 계약서 완전 자동 부가세 규칙(비주거=포함, 주거=면세, 세금계산서 요청=10% 별도)·비교표·PDF 검증."""
        lsr = Lessor.first(branch="main")
        ct = Contract.first(branch="main", status="ACTIVE")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(ct)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}

        # 1) 비주거용(201호, vat_rooms 포함) 연장 예고: 세금계산서 미요청 → 자동 부가세 포함
        r_inc = self.client.post(
            "/api/rent3_lessor/expiry/preview-renewal",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": ct.room_no,
                "contract_id": ct.id,
                "deposit": ct.deposit,
                "monthly_rent": ct.monthly_rent,
                "maintenance_fee": ct.maintenance_fee,
                "lease_term_months": 12,
                "tax_invoice_requested": False,
                "special_terms": "부가세 포함 자동 테스트",
            },
        )
        self.assertEqual(r_inc.status_code, 200, r_inc.text)
        rm = Room.get(ct.id_room)
        self.assertTrue(rm.next_terms.get("vat_target"))
        self.assertFalse(rm.next_terms.get("vat_separate"))
        self.assertFalse(rm.next_terms.get("tax_invoice_requested"))

        # 2) 연장 재계약 비교표(build_renewal_diff)에 부가세·세금계산서 항목 포함 확인
        diff = build_renewal_diff(ct, rm.next_terms)
        by_field = {it["field"]: it for it in diff["items"]}
        self.assertIn("vat_mode", by_field)
        self.assertIn("tax_invoice_requested", by_field)
        self.assertEqual(by_field["vat_mode"]["next"], "포함 (임대료 내)")
        self.assertEqual(by_field["tax_invoice_requested"]["next"], "요청 안 함")

        # 3) 세금계산서 요청 체크 → 자동 부가세 10% 별도 전환 확인
        r_sep = self.client.post(
            "/api/rent3_lessor/expiry/preview-renewal",
            headers=lsr_hdr,
            json={
                "branch": "main",
                "room_no": ct.room_no,
                "contract_id": ct.id,
                "deposit": ct.deposit,
                "monthly_rent": ct.monthly_rent,
                "maintenance_fee": ct.maintenance_fee,
                "lease_term_months": 12,
                "tax_invoice_requested": True,
                "special_terms": "세금계산서 요청 별도 자동 테스트",
            },
        )
        self.assertEqual(r_sep.status_code, 200, r_sep.text)
        rm2 = Room.get(ct.id_room)
        self.assertTrue(rm2.next_terms.get("vat_target"))
        self.assertTrue(rm2.next_terms.get("vat_separate"))
        self.assertTrue(rm2.next_terms.get("tax_invoice_requested"))
        diff2 = build_renewal_diff(ct, rm2.next_terms)
        by_field2 = {it["field"]: it for it in diff2["items"]}
        self.assertEqual(by_field2["vat_mode"]["next"], "별도 (10%)")
        self.assertEqual(by_field2["tax_invoice_requested"]["next"], "요청함")

        # 4) A4 계약서 PDF 생성이 부가세 없음 / 별도 / 포함 + 세금계산서 요청 조합 모두 정상 생성되는지 검증
        orig = (ct.vat_target, ct.vat_separate, ct.tax_invoice_requested)
        try:
            for vt, vs, inv in [(False, True, False), (True, True, True), (True, False, False)]:
                ct.vat_target = vt
                ct.vat_separate = vs
                ct.tax_invoice_requested = inv
                pdf_bytes = contract_pdf.build_contract_pdf(ct)
                self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
                self.assertGreater(len(pdf_bytes), 2000)
        finally:
            ct.vat_target, ct.vat_separate, ct.tax_invoice_requested = orig

        # 5) 프론트엔드 신규/연장 계약 화면: 부가세 라디오 전면 제거 & 자동 적용 배지·세금계산서 체크박스 확인
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js"), encoding="utf-8") as cf:
            cjs = cf.read()
        for needle in (
            "autoVatState",
            "isVatRoomNo",
            "vatTaxBoxHtml",
            "bindVatTaxPair",
            'vatTaxBoxHtml("ex"',
            'bindVatTaxPair("ex"',
            'id="brkVatAutoBadge"',
            'id="brkTaxInvReq"',
            'bindVatTaxPair("brk"',
            'vatTaxBoxHtml("rn"',
            'bindVatTaxPair("rn"',
        ):
            self.assertIn(needle, cjs, needle)
        for forbidden in ('name="cmVatMode"', 'name="brkVatMode"', 'VatMode"'):
            self.assertNotIn(forbidden, cjs, forbidden)
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "steps.js"), encoding="utf-8") as sf:
            sjs = sf.read()
        for needle in ("autoVatInfo", "pfVatAutoBadge", "pfTaxInvReq", "tVatAutoBadge", "tTaxInvReq"):
            self.assertIn(needle, sjs, needle)
        for forbidden in ('name="pfVatMode"', 'name="tVatMode"'):
            self.assertNotIn(forbidden, sjs, forbidden)

    def test_building_info_structured_fields_and_owner_sync(self):
        """건물 정보 통합 관리: 부동산 종류→단일/구분등기 자동연동, 건물주/사업자 유형 저장, 호실 칩 UI 훅 검증."""
        lsr = Lessor.first(branch="main")
        bldg = Building.first(branch="main")
        self.assertIsNotNone(lsr)
        self.assertIsNotNone(bldg)
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}

        orig_b = (bldg.building_name, bldg.address, bldg.building_type, bldg.is_multifamily,
                  bldg.taxpayer_type, bldg.biz_company_name, bldg.common_entrance_pwd, bldg.wifi_info)
        orig_l = (lsr.name, lsr.phone, lsr.account_number, lsr.email, lsr.business_number)
        try:
            # 1) 다가구주택(MULTIFAMILY) 선택 시 is_multifamily 자동 True
            r1 = self.client.post(
                "/api/rent3_lessor/building/edit",
                headers=lsr_hdr,
                json={"branch": "main", "building_name": bldg.building_name or "시크빌", "address": bldg.address or "",
                      "building_type": "MULTIFAMILY", "is_multifamily": False},
            )
            self.assertEqual(r1.status_code, 200, r1.text)
            self.assertTrue(r1.json()["building"]["is_multifamily"])

            # 2) 다세대·빌라(ROW_VILLA) 선택 시 is_multifamily 자동 False
            r2 = self.client.post(
                "/api/rent3_lessor/building/edit",
                headers=lsr_hdr,
                json={"branch": "main", "building_name": bldg.building_name or "시크빌", "address": bldg.address or "",
                      "building_type": "ROW_VILLA", "is_multifamily": True},
            )
            self.assertEqual(r2.status_code, 200, r2.text)
            self.assertFalse(r2.json()["building"]["is_multifamily"])

            # 3) 상가주택·복합(MIXED) + 법인 임대사업자 + 건물주·공용정보 일괄 저장
            r3 = self.client.post(
                "/api/rent3_lessor/building/edit",
                headers=lsr_hdr,
                json={
                    "branch": "main",
                    "building_name": "시크빌",
                    "address": "인천 서구 테스트로 1",
                    "building_type": "MIXED",
                    "is_multifamily": False,
                    "taxpayer_type": "CORPORATION",
                    "owner_name": "김건물주",
                    "owner_phone": "010-2222-3333",
                    "owner_account": "국민 111-22-333444",
                    "owner_email": "owner@chic.kr",
                    "owner_business_number": "123-45-67890",
                    "biz_company_name": "(주)시크임대",
                    "common_entrance_pwd": "#9999*",
                    "wifi_info": "ChicWiFi / 5678",
                },
            )
            self.assertEqual(r3.status_code, 200, r3.text)
            b_now = Building.first(branch="main")
            l_now = Lessor.get(lsr.id)
            self.assertEqual(b_now.building_type, "MIXED")
            self.assertEqual(b_now.taxpayer_type, "CORPORATION")
            self.assertEqual(b_now.biz_company_name, "(주)시크임대")
            self.assertEqual(b_now.common_entrance_pwd, "#9999*")
            self.assertEqual(b_now.wifi_info, "ChicWiFi / 5678")
            self.assertEqual(l_now.name, "김건물주")
            self.assertEqual(l_now.account_number, "국민 111-22-333444")
            self.assertEqual(l_now.business_number, "123-45-67890")

            # 4) 프론트엔드 4개 섹션 UI 훅 확인
            with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "rooms.js"), encoding="utf-8") as rf:
                rjs = rf.read()
            for needle in ("bdBuildingType", "bdTaxpayerType", "bdOwnerName", "bdOwnerAccount", "bdBizDetailWrap", "bdCorpNotice", "bdVatChips", "bdCommonPwd", "bdOpenBizReg"):
                self.assertIn(needle, rjs, needle)
        finally:
            b_fix = Building.first(branch="main")
            b_fix.building_name, b_fix.address, b_fix.building_type, b_fix.is_multifamily, b_fix.taxpayer_type, b_fix.biz_company_name, b_fix.common_entrance_pwd, b_fix.wifi_info = orig_b
            b_fix.save(action="test_restore_bldg", app_source="test")
            l_fix = Lessor.get(lsr.id)
            l_fix.name, l_fix.phone, l_fix.account_number, l_fix.email, l_fix.business_number = orig_l
            l_fix.save(action="test_restore_lessor", app_source="test")

    def test_pc_test_mode_runtime_endpoint_and_banner(self):
        """PC 테스트 모드(RENT3_PC_TEST_MODE=1) API 응답 및 운영 모드(미설정) 비노출 검증."""
        with patch.dict(os.environ, {"RENT3_PC_TEST_MODE": "", "RENT3_PC_TEST_SYNCED_AT": ""}):
            r_off = self.client.get("/api/rent3/pool/runtime-mode")
            self.assertEqual(r_off.status_code, 200)
            self.assertFalse(r_off.json()["pc_test_mode"])
            self.assertEqual(r_off.json()["synced_at"], "")
        with patch.dict(os.environ, {"RENT3_PC_TEST_MODE": "1", "RENT3_PC_TEST_SYNCED_AT": "2026-12-23 23:15"}):
            r_on = self.client.get("/api/rent3/pool/runtime-mode")
            self.assertEqual(r_on.status_code, 200)
            self.assertTrue(r_on.json()["pc_test_mode"])
            self.assertEqual(r_on.json()["synced_at"], "2026-12-23 23:15")
        with open(os.path.join(ROOT, "shared_ui", "bass.js"), encoding="utf-8") as bf:
            bjs = bf.read()
        self.assertIn("bassPcTestBanner", bjs)
        self.assertIn("/api/rent3/pool/runtime-mode", bjs)
        for rel in ("easy.html", "renewal.html"):
            with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", rel), encoding="utf-8") as hf:
                self.assertIn("/shared/ui/bass.js", hf.read(), rel)

    def test_placeholder_owner_name_resolved_and_calendar_12m_expiry(self):
        """구 샘플 기본값 '김임대'가 호실 등기부에 남아 있어도 실제 임대인 성명으로 보정되고, 12개월 만기일이 달력 기준으로 계산되는지 검증."""
        from apps.rent_dist._rent3_core import balancecheck as bc
        from apps.rent_dist._rent3_core.models import add_months_str

        self.assertEqual(bc.resolve_owner_name("김임대", "김종심"), "김종심")
        self.assertEqual(bc.resolve_owner_name("임대인", "김종심"), "김종심")
        self.assertEqual(bc.resolve_owner_name("김종심", "김종심"), "김종심")
        self.assertEqual(bc.resolve_owner_name("박타인", "김종심"), "박타인")
        self.assertEqual(bc.resolve_owner_name("김임대", "김임대"), "김임대")
        self.assertEqual(add_months_str("2027-04-09", 12), "2028-04-09")
        self.assertEqual(add_months_str("2026-12-31", 12), "2027-12-31")
        self.assertEqual(add_months_str("2027-01-31", 1), "2027-02-28")

    def test_renewal_lessor_and_tenant_refund_accounts_flow(self):
        """연장계약 전 과정(임대인 예고/시작 → 임차인 확인·수정 서명 → 임대인 최종 승인·PDF)에서 임차료 수납 계좌와 보증금 환불 계좌 확인·수정 검증."""
        lsr = Lessor.first(branch="main")
        self.assertIsNotNone(lsr)
        # 기존 입주 호실 중 활성 계약이 있는 호실 선택
        r = next(
            (x for x in Room.find(branch="main") if x.is_occupied and x.active_contract_id and x.id_tenant),
            None,
        )
        self.assertIsNotNone(r)
        t = Tenant.get(r.id_tenant)
        self.assertIsNotNone(t)
        prev_ct = Contract.get(r.active_contract_id)
        self.assertIsNotNone(prev_ct)

        orig_lessor_acct = lsr.account_number
        orig_tenant_acct = t.account_number
        orig_next_terms = dict(r.next_terms or {})
        orig_active_ct_id = r.active_contract_id
        orig_reserved_ct_id = r.reserved_contract_id
        tiny_png = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        )
        lsr_hdr = {"Authorization": f"Bearer {lessor_token(lsr)}"}
        tn_hdr = {"Authorization": f"Bearer {tenant_token(t)}"}

        created_ct_id = ""
        created_sid = ""
        try:
            # 1) 임대인이 연장 계약 예고/세션 생성 시 수납 계좌 + 환불 계좌 지정
            r_prev = self.client.post(
                "/api/rent3_lessor/expiry/preview-renewal",
                headers=lsr_hdr,
                json={
                    "branch": "main",
                    "room_no": r.room_no,
                    "proposed_deposit": prev_ct.deposit,
                    "proposed_monthly_rent": prev_ct.monthly_rent,
                    "proposed_maintenance_fee": prev_ct.maintenance_fee,
                    "proposed_term_months": 12,
                    "lessor_account": "국민 111-222-333444 김종심",
                    "tenant_refund_account": "우리 1002-111-222333",
                    "open_cosign_session": True,
                },
            )
            self.assertEqual(r_prev.status_code, 200, r_prev.text)
            created_sid = (r_prev.json().get("check") or {}).get("cosign_session_id", "")
            self.assertTrue(created_sid, r_prev.json())

            sess = CoSignSession.get(created_sid)
            self.assertEqual(sess.lessor_account, "국민 111-222-333444 김종심")
            self.assertEqual(sess.tenant_refund_account, "우리 1002-111-222333")
            self.assertEqual(Lessor.get(lsr.id).account_number, "국민 111-222-333444 김종심")
            r_now = Room.get(r.id)
            self.assertEqual((r_now.next_terms or {}).get("lessor_account"), "국민 111-222-333444 김종심")
            self.assertEqual((r_now.next_terms or {}).get("tenant_refund_account"), "우리 1002-111-222333")

            # 2) 임차인 연장 화면 조회(guest-renewal)에서 수납/환불 계좌 및 변경 비교표 확인
            rtok = issue_renewal_guest_token(sess.id, t.phone)
            r_view = self.client.get(
                f"/api/rent3_contract/guest-renewal/{created_sid}?rtok={rtok}",
                headers=tn_hdr,
            )
            self.assertEqual(r_view.status_code, 200, r_view.text)
            ren_view = r_view.json()["renewal"]
            self.assertEqual(ren_view.get("lessor_account"), "국민 111-222-333444 김종심")
            self.assertEqual(ren_view.get("tenant_refund_account"), "우리 1002-111-222333")
            diff_rows = (ren_view.get("renewal_diff") or {}).get("items") or []
            diff_labels = [row.get("label") for row in diff_rows]
            self.assertIn("임차료 수납 계좌", diff_labels)
            self.assertIn("보증금 환불 계좌", diff_labels)

            # 3) 당일 등기부 확인 완료 처리 후 임차인이 보증금 환불 계좌를 수정하여 서명 제출
            sess.renewal_registry_checked_at = "2026-12-24T12:00:00"
            sess.renewal_registry_read = {"status": "ok", "has_file": True, "recent": True}
            sess.save(action="test_reg_ok", app_source="test")

            r_sign = self.client.post(
                f"/api/rent3_contract/guest-renewal/{created_sid}/sign",
                headers=tn_hdr,
                json={
                    "rtok": rtok,
                    "phone": t.phone,
                    "signature_name": t.name,
                    "signature_image": tiny_png,
                    "option_checked": True,
                    "option_opinion": "이상 없음",
                    "tenant_refund_account": "카카오뱅크 3333-01-9876543",
                },
            )
            self.assertEqual(r_sign.status_code, 200, r_sign.text)
            self.assertEqual(r_sign.json()["renewal"].get("tenant_refund_account"), "카카오뱅크 3333-01-9876543")

            # 4) 임대인 승인 대기 목록에서 임차인이 수정한 환불 계좌 확인
            r_pend = self.client.get("/api/rent3_contract/renewal-approvals/pending?branch=main", headers=lsr_hdr)
            self.assertEqual(r_pend.status_code, 200, r_pend.text)
            pend_row = next(x for x in r_pend.json()["items"] if x["id"] == created_sid)
            self.assertEqual(pend_row.get("lessor_account"), "국민 111-222-333444 김종심")
            self.assertEqual(pend_row.get("tenant_refund_account"), "카카오뱅크 3333-01-9876543")

            # 5) 임대인 최종 승인 시 수납 계좌 최종 수정 후 계약서 봉인 및 PDF 생성 확인
            r_app = self.client.post(
                f"/api/rent3_contract/sessions/{created_sid}/lessor-renewal-approve",
                headers=lsr_hdr,
                json={
                    "registry_checked": True,
                    "opinion_checked": True,
                    "lessor_memo": "계좌 확인 완료",
                    "lessor_account": "신한 110-999-888777 김종심",
                    "tenant_refund_account": "카카오뱅크 3333-01-9876543",
                    "signature_name": lsr.name,
                    "signature_image": tiny_png,
                },
            )
            self.assertEqual(r_app.status_code, 200, r_app.text)
            created_ct_id = r_app.json()["contract"]["id"]
            sealed_ct = Contract.get(created_ct_id)
            self.assertEqual(sealed_ct.lessor_account, "신한 110-999-888777 김종심")
            self.assertEqual(sealed_ct.tenant_refund_account, "카카오뱅크 3333-01-9876543")
            self.assertEqual(Lessor.get(lsr.id).account_number, "신한 110-999-888777 김종심")
            self.assertEqual(Tenant.get(t.id).account_number, "카카오뱅크 3333-01-9876543")

            pdf_bytes = contract_pdf.build_contract_pdf(sealed_ct)
            self.assertTrue(pdf_bytes.startswith(b"%PDF-"))
            self.assertGreater(len(pdf_bytes), 2000)

            # 6) 프론트엔드 계좌 확인/수정 UI 훅 존재 확인
            with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "contracts.js"), encoding="utf-8") as cf:
                cjs = cf.read()
            for needle in ("rnLessorAcct", "rnRefundAcct", "exLessorAcct", "exRefundAcct", "raLessorAcct", "raRefundAcct"):
                self.assertIn(needle, cjs, needle)
            with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend", "easy.js"), encoding="utf-8") as ef:
                ejs = ef.read()
            for needle in ("fRnRefundAcct", "r.lessor_account", "r.tenant_refund_account", "tenant_refund_account: refundAcct"):
                self.assertIn(needle, ejs, needle)
        finally:
            l_fix = Lessor.get(lsr.id)
            l_fix.account_number = orig_lessor_acct
            l_fix.save(action="test_restore_lessor_acct", app_source="test")
            t_fix = Tenant.get(t.id)
            t_fix.account_number = orig_tenant_acct
            t_fix.save(action="test_restore_tenant_acct", app_source="test")
            r_fix = Room.get(r.id)
            r_fix.next_terms = orig_next_terms
            r_fix.active_contract_id = orig_active_ct_id
            r_fix.reserved_contract_id = orig_reserved_ct_id
            r_fix.save(action="test_restore_room", app_source="test")
            if created_ct_id:
                c_del = Contract.get(created_ct_id)
                if c_del:
                    c_del.delete()
            if created_sid:
                s_del = CoSignSession.get(created_sid)
                if s_del:
                    s_del.delete()


if __name__ == "__main__":
    unittest.main()


def test_voice_guide_defaults_on_and_respects_saved_off():
    from pathlib import Path
    js = (Path(__file__).resolve().parents[1] / "shared_ui" / "r3_voice_guide.js").read_text(encoding="utf-8")
    assert 'localStorage.getItem(ON_KEY) !== "0"' in js
    assert "let enabled = true;" in js
