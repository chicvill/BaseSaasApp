"""
tests/test_rent3_chat_script.py — 대화형 스마트 계약 대본 엔진(Phase 1) 검증.

rent3_contract/CHAT_FLOW_PLAN.md §7: 대본 순서 · 차례(my_turn) · 부드러운 단계 건너뜀 · 재계약 축약 대본 ·
조건 재오픈 시 되돌림 · 폴링용 rev · 당사자 아닌 사람 차단.
"""
import os
import shutil
import tempfile
import unittest
from datetime import datetime
from unittest import mock

from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API = "/api/rent3_contract"


class TestRent3ChatScript(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.mkdtemp(prefix="rent3_chat_script_")
        cls._env_patch = mock.patch.dict(
            os.environ, {"RENT3_POOL_DIR": cls._tmp, "RENT3_BACKUP_DIR": os.path.join(cls._tmp, "backups")})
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

    # ── 헬퍼 ──
    def _lh(self) -> dict:
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import lessor_token
        lsr = Lessor.for_branch("main")
        lsr.room_limit = max(lsr.room_limit, 99)
        lsr.save(action="t")
        return {"Authorization": f"Bearer {lessor_token(lsr)}"}

    def _room(self, lh: dict, room_no: str) -> None:
        r = self.client.post("/api/rent3_lessor/rooms", headers=lh, json={
            "branch": "main", "room_no": room_no, "deposit": 10000000, "monthly_rent": 550000,
            "maintenance_fee": 70000, "cleaning_fee": 100000, "is_published": True})
        self.assertEqual(r.status_code, 200, r.text)

    def _prospect(self, name: str, phone: str) -> tuple:
        from apps.rent_dist._rent3_core import Tenant
        from apps.rent_dist._rent3_core.authz import tenant_token
        reg = self.client.post("/api/rent3/pool/auth/register",
                               json={"role": "prospect", "name": name, "phone": phone, "password": "Pw123456!"})
        self.assertEqual(reg.status_code, 200, reg.text)
        tid = reg.json()["user"]["id"]
        th = {"Authorization": f"Bearer {tenant_token(Tenant.require(tid))}"}
        who = {"name": name, "phone": phone, "birth": "950101"}
        self.assertEqual(self.client.post(f"{API}/identity/start", headers=th, json=who).status_code, 200)
        self.assertEqual(self.client.post(f"{API}/identity/confirm", headers=th, json={**who, "code": "000000"}).status_code, 200)
        return tid, th

    def _ok(self, r, code=200):
        self.assertEqual(r.status_code, code, r.text)
        return r.json()

    def _script(self, sid: str, h: dict) -> dict:
        return self._ok(self.client.get(f"{API}/sessions/{sid}/script", headers=h))["script"]

    def _cur(self, sid: str, lh: dict, th: dict) -> tuple:
        """(현재 단계 키, 임대인 차례?, 임차인 차례?)"""
        sl, st = self._script(sid, lh), self._script(sid, th)
        self.assertEqual((sl["current"] or {}).get("key"), (st["current"] or {}).get("key"))
        key = (sl["current"] or {}).get("key")
        return key, bool(sl["current"] and sl["current"]["my_turn"]), bool(st["current"] and st["current"]["my_turn"])

    def _cleanup(self, room_no: str, tid: str = "") -> None:
        from apps.rent_dist._rent3_core import CoSignSession, Contract, Room, Tenant
        for ct in Contract.find(room_no=room_no):
            ct.delete(action="t")
        for s in CoSignSession.all():
            if s.room_no == room_no:
                s.delete(action="t")
        r = Room.first(branch="main", room_no=room_no)
        if r:
            r.delete(action="t")
        t = Tenant.get(tid) if tid else None
        if t:
            t.delete(action="t")

    # ── 테스트 ──
    def test_01_new_contract_script_follows_conversation_order(self):
        """임차인 입장 → 임대인 입장 → 신분증 → 계좌(임대인→임차인) → 1원 → 등기부 → 점검 → 동의 → 서명 → 재열람 → 체결."""
        from apps.rent_dist._rent3_core import CoSignSession
        lh = self._lh()
        self._room(lh, "931")
        tid, th = self._prospect("홍길동", "010-9310-9310")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=th, json={
                "caller_role": "tenant", "branch": "main", "room_no": "931", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "홍길동", "tenant_phone": "010-9310-9310"}))["session"]["id"]

            # 0~1) 먼저 입장한 임차인은 대기, 임대인 차례(입장)
            self.assertEqual(self._cur(sid, lh, th), ("join", True, False))
            sc = self._script(sid, th)
            self.assertIn("임대인 입장을 기다리고 있습니다", sc["current"]["ask"])
            self.assertEqual(sc["transcript"][0]["by"], "tenant")
            self.assertIn("홍길동", sc["transcript"][0]["text"])
            self.assertIn("931호 계약 요청합니다", sc["transcript"][0]["text"])
            self.assertEqual(sc["current"]["widget"], {"type": "wait"})
            self.assertTrue(sc["current"]["wait_text"])
            self.assertEqual(self._script(sid, lh)["current"]["widget"]["type"], "buttons")

            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=lh, json={"responder_role": "lessor"}))

            # 2) 신분증: 두 사람 모두 차례 → 한 명씩
            self.assertEqual(self._cur(sid, lh, th), ("id_check", True, True))
            self._ok(self.client.post(f"{API}/sessions/{sid}/verify-id", headers=th, json={"role": "tenant", "checked": True}))
            self.assertEqual(self._cur(sid, lh, th), ("id_check", True, False))
            self.assertEqual(self._script(sid, th)["current"]["waiting_on"], ["lessor"])
            self._ok(self.client.post(f"{API}/sessions/{sid}/verify-id", headers=lh, json={"role": "lessor", "checked": True}))

            # 3~4) 임대인 수납 계좌(프로필에 등록해 둔 계좌가 있으면 이미 완료) → 임차인 환불 계좌
            key, l_turn, t_turn = self._cur(sid, lh, th)
            if key == "lessor_account":
                self.assertEqual((l_turn, t_turn), (True, False))
                self.assertEqual(self._script(sid, lh)["current"]["widget"]["type"], "account")
            else:
                self.assertEqual(key, "tenant_account")
                self.assertTrue(any("등록해 둔 수납 계좌" in m["text"] for m in self._script(sid, th)["transcript"]))
            self._ok(self.client.post(f"{API}/sessions/{sid}/bank-account", headers=lh,
                                      json={"role": "lessor", "bank_name": "농협", "account_no": "123-4567-4567"}))
            self.assertEqual(self._cur(sid, lh, th), ("tenant_account", False, True))
            self._ok(self.client.post(f"{API}/sessions/{sid}/bank-account", headers=th,
                                      json={"role": "tenant", "bank_name": "국민", "account_no": "34545-5675"}))
            tr = self._script(sid, th)["transcript"]
            self.assertTrue(any(m["by"] == "lessor" and "농협" in m["text"] for m in tr))
            self.assertTrue(any(m["by"] == "tenant" and "국민" in m["text"] for m in tr))

            # 5) 1원 확인: 보내기 → 받은 코드 입력
            self.assertEqual(self._cur(sid, lh, th), ("one_won", True, True))
            self.assertEqual(self._script(sid, th)["current"]["widget"]["type"], "one_won_send")
            self._ok(self.client.post(f"{API}/sessions/{sid}/bank-verify/sent", headers=th, json={"role": "tenant"}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/bank-verify/sent", headers=lh, json={"role": "lessor"}))
            self.assertEqual(self._script(sid, lh)["current"]["widget"]["type"], "code4")
            bv = CoSignSession.require(sid).bank_verify
            self._ok(self.client.post(f"{API}/sessions/{sid}/bank-verify/confirm", headers=lh, json={"role": "lessor", "code": bv["to_lessor_code"]}))
            self.assertEqual(self._cur(sid, lh, th), ("one_won", False, True))
            self._ok(self.client.post(f"{API}/sessions/{sid}/bank-verify/confirm", headers=th, json={"role": "tenant", "code": bv["to_tenant_code"]}))

            # 6~7) 등기부: (임대인 제시가 끝났으면 건너뛰고) 임차인 직접 열람
            key = self._cur(sid, lh, th)[0]
            if key == "registry_lessor":
                self._ok(self.client.post(f"{API}/sessions/{sid}/step1", headers=lh, json={"role": "lessor"}))
            self.assertEqual(self._cur(sid, lh, th), ("registry_tenant", False, True))
            w = self._script(sid, th)["current"]["widget"]
            self.assertEqual(w["type"], "registry")
            self.assertTrue(w["skip"]["confirm_required"])
            owner = CoSignSession.require(sid).registry_data.get("owner_name") or CoSignSession.require(sid).lessor_name
            self._ok(self.client.post(f"{API}/sessions/{sid}/tenant-registry", headers=th, json={"registry": {
                "viewed_directly": True, "viewed_at": datetime.now().strftime("%Y-%m-%dT%H:%M"),
                "owner_name": owner, "mortgage_amount": 0, "seizure_or_trust": "없음"}}))
            self.assertEqual(self._script(sid, th)["current"]["my_task"], "confirm")
            self._ok(self.client.post(f"{API}/sessions/{sid}/step1", headers=th, json={"role": "tenant", "checked_counterparty_id": True}))

            # 8) 옵션·시설 점검: 임대인 먼저, 임차인은 대기
            self.assertEqual(self._cur(sid, lh, th), ("facility", True, False))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=lh, json={"role": "lessor", "facility_notes": "도배 양호"}))
            self.assertEqual(self._cur(sid, lh, th), ("facility", False, True))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=th, json={"role": "tenant"}))

            # 9) 조건·표준계약서 동의
            self.assertEqual(self._cur(sid, lh, th), ("agree", True, True))
            ask = self._script(sid, th)["current"]["ask"]
            self.assertIn("1,000만 원", ask)
            self.assertIn("55만 원", ask)
            rev = CoSignSession.require(sid).revision
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step3/agree", headers=h, json={"role": role, "expected_revision": rev}))

            # 10) 서명
            self.assertEqual(self._cur(sid, lh, th), ("sign", True, True))
            for h, role, name in ((lh, "lessor", "김임대"), (th, "tenant", "홍길동")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step4/sign", headers=h, json={"role": role, "signature": name, "expected_revision": rev}))

            # 11~13) 재열람 → (송금했어요: Phase 2) → 입금 확인
            self.assertEqual(self._cur(sid, lh, th), ("recheck", False, True))
            self._ok(self.client.post(f"{API}/sessions/{sid}/recheck", headers=th, json={"changed": False}))
            self.assertEqual(self._cur(sid, lh, th), ("deposit_pay", False, True))
            dw = self._script(sid, th)["current"]["widget"]
            self.assertEqual(dw["type"], "deposit_send")
            self.assertIn("농협", dw["account"])
            self._ok(self.client.post(f"{API}/sessions/{sid}/step5/complete", headers=lh,
                                      json={"payment_method": "TRANSFER", "own_account_checked": True}))

            done = self._script(sid, th)
            self.assertIsNone(done["current"])
            self.assertEqual(done["status"], "COMPLETED")
            self.assertEqual(done["done_count"], done["total"])
            states = {p["key"]: p["state"] for p in done["progress"]}
            self.assertEqual(states["deposit_pay"], "skipped")      # 송금했어요 없이 체결 → 건너뜀으로 기록
            self.assertEqual(states["one_won"], "done")
            self.assertIn("체결", done["transcript"][-1]["text"])
            ats = [m["at"] for m in done["transcript"]]
            self.assertEqual(ats, sorted(ats))                     # 기록은 시각순
        finally:
            self._cleanup("931", tid)

    def test_02_soft_stages_skipped_when_old_flow_moved_on(self):
        """계좌·1원을 거치지 않고 진행한 기존 계약방은 해당 단계가 '건너뜀'이 되고 지금 단계가 맞게 나온다."""
        lh = self._lh()
        self._room(lh, "932")
        tid, th = self._prospect("박기존", "010-9320-9320")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "932", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "박기존", "tenant_phone": "010-9320-9320"}))["session"]["id"]
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=th, json={
                "responder_role": "tenant", "id_tenant": tid, "responder_name": "박기존", "responder_phone": "010-9320-9320"}))
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/verify-id", headers=h, json={"role": role, "checked": True}))
            # 기존 화면처럼 계좌 없이 등기부 생략(본인 선택) → 점검까지 진행
            self.assertIn(self._script(sid, th)["current"]["key"], ("lessor_account", "tenant_account"))
            self._ok(self.client.post(f"{API}/sessions/{sid}/registry-preference", headers=th,
                                      json={"role": "tenant", "want_check": False, "skip_acknowledged": True}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=lh, json={"role": "lessor"}))
            sc = self._script(sid, th)
            states = {p["key"]: p["state"] for p in sc["progress"]}
            self.assertIn(states["lessor_account"], ("skipped", "done"))   # 프로필 계좌가 있으면 완료
            self.assertEqual(states["tenant_account"], "skipped")
            self.assertEqual(states["one_won"], "skipped")
            self.assertEqual(states["registry_tenant"], "done")
            self.assertEqual(states["recheck"], "done")             # 등기부 생략 → 재열람도 생략으로 완료
            self.assertEqual(sc["current"]["key"], "facility")
            self.assertTrue(sc["current"]["my_turn"])
            self.assertTrue(any("생략" in m["text"] for m in sc["transcript"] if m["stage"] == "registry_tenant"))
        finally:
            self._cleanup("932", tid)

    def test_03_reopen_terms_rolls_script_back_to_agree(self):
        """양측 동의 후 임대인이 조건을 다시 열면 대본이 '동의' 단계로 돌아간다."""
        lh = self._lh()
        self._room(lh, "933")
        tid, th = self._prospect("최되돌", "010-9330-9330")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "933", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "최되돌", "tenant_phone": "010-9330-9330"}))["session"]["id"]
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=th, json={
                "responder_role": "tenant", "id_tenant": tid, "responder_name": "최되돌", "responder_phone": "010-9330-9330"}))
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/verify-id", headers=h, json={"role": role, "checked": True}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/registry-preference", headers=th,
                                      json={"role": "tenant", "want_check": False, "skip_acknowledged": True}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=th, json={"role": "tenant"}))
            from apps.rent_dist._rent3_core import CoSignSession
            rev = CoSignSession.require(sid).revision
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step3/agree", headers=h, json={"role": role, "expected_revision": rev}))
            self.assertEqual(self._script(sid, th)["current"]["key"], "sign")
            before = self._script(sid, th)["rev"]
            self._ok(self.client.post(f"{API}/sessions/{sid}/reopen-terms", headers=lh, json={"role": "lessor", "confirm": True}))
            sc = self._script(sid, th)
            self.assertEqual(sc["current"]["key"], "agree")
            self.assertNotEqual(sc["rev"], before)
        finally:
            self._cleanup("933", tid)

    def test_04_renewal_uses_short_script(self):
        """연장 재계약은 신분증·계좌·등기부·점검 없이 동의 → 서명 대본만 쓴다."""
        from apps.rent_dist._rent3_core import CoSignSession, Room, Tenant
        lh = self._lh()
        room = next(r for r in Room.find(branch="main") if r.is_occupied)
        t = Tenant.first(current_room_id=room.id, status="ACTIVE")
        call = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
            "caller_role": "lessor", "branch": "main", "room_no": room.room_no, "mode": "RENEWAL",
            "tenant_name": t.name, "tenant_phone": t.phone, "id_tenant": t.id}))
        sid = call["session"]["id"]
        try:
            sc = self._script(sid, lh)
            keys = [p["key"] for p in sc["progress"]]
            self.assertEqual(keys, ["enter", "join", "agree", "sign"])
            self.assertIn(sc["current"]["key"], ("join", "agree"))
        finally:
            CoSignSession.require(sid).delete(action="t")

    def test_05_polling_rev_session_payload_and_party_guard(self):
        """since_rev 가 같으면 changed=false, 세션 조회 응답에도 대본이 실리고, 당사자가 아니면 막힌다."""
        lh = self._lh()
        self._room(lh, "934")
        tid, th = self._prospect("정폴링", "010-9340-9340")
        oid, oh = self._prospect("남의사람", "010-9341-9341")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "934", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "정폴링", "tenant_phone": "010-9340-9340"}))["session"]["id"]
            first = self._script(sid, lh)
            same = self._ok(self.client.get(f"{API}/sessions/{sid}/script", headers=lh, params={"since_rev": first["rev"]}))
            self.assertEqual(same, {"success": True, "changed": False, "rev": first["rev"]})
            payload = self._ok(self.client.get(f"{API}/sessions/{sid}", headers=th))
            self.assertEqual(payload["script"]["current"]["key"], "join")
            self.assertTrue(payload["script"]["current"]["my_turn"])          # 임대인이 호출 → 임차인이 입장할 차례
            self.assertEqual(self.client.get(f"{API}/sessions/{sid}/script", headers=oh).status_code, 403)
            self.assertEqual(self.client.get(f"{API}/sessions/{sid}/script").status_code, 401)
        finally:
            self._cleanup("934", tid)
            from apps.rent_dist._rent3_core import Tenant
            o = Tenant.get(oid)
            if o:
                o.delete(action="t")

    # ── Phase 2: 답변 연결 ──
    def _answer(self, sid: str, h: dict, stage: str, action: str, value: dict | None = None, code: int = 200) -> dict:
        r = self.client.post(f"{API}/sessions/{sid}/script/answer", headers=h,
                             json={"stage": stage, "action": action, "value": value or {}})
        self.assertEqual(r.status_code, code, r.text)
        return r.json()

    def _parse(self, sid: str, h: dict, text: str) -> dict:
        return self._ok(self.client.post(f"{API}/sessions/{sid}/script/parse", headers=h, json={"text": text}))

    def test_06_conversation_e2e_through_answer_api(self):
        """입장(/respond)·서명(/step4/sign)·등기부 열람 결과(/tenant-registry)만 전용 API, 나머지는 모두 script/answer 로 체결까지 간다."""
        from apps.rent_dist._rent3_core import CoSignSession, Contract
        lh = self._lh()
        self._room(lh, "935")
        tid, th = self._prospect("홍길동", "010-9350-9350")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=th, json={
                "caller_role": "tenant", "branch": "main", "room_no": "935", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "홍길동", "tenant_phone": "010-9350-9350"}))["session"]["id"]
            # 입장은 전용 엔드포인트
            self._answer(sid, lh, "join", "join", code=400)
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=lh, json={"responder_role": "lessor"}))

            # 신분증: 글자 "확인 완료" → 해석 → 답변
            p = self._parse(sid, th, "확인 완료")
            self.assertEqual((p["ok"], p["action"]), (True, "confirm"))
            self._answer(sid, th, p["stage"], p["action"], p["value"])
            self._answer(sid, th, "id_check", "confirm", code=409)              # 이미 답함
            self._answer(sid, lh, "id_check", "confirm")

            # 계좌: 임대인(프로필 계좌가 없을 때만) → 임차인은 글자로 "국민 34545-5675"
            if self._script(sid, lh)["current"]["key"] == "lessor_account":
                pl = self._parse(sid, lh, "농협 123-4567-4567")
                self._answer(sid, lh, "lessor_account", pl["action"], pl["value"])
            self._answer(sid, lh, "tenant_account", "account", {"bank_name": "농협", "account_no": "1234567890"}, code=403)
            pt = self._parse(sid, th, "국민 34545-5675")
            self.assertTrue(pt["ok"] and pt["needs_confirm"])
            self.assertIn("국민 34545-5675", pt["confirm_text"])
            self._answer(sid, th, "tenant_account", pt["action"], pt["value"])

            # 1원: 보내기 → 코드(글자로 "코드는 1 2 3 4" 형태도 해석)
            self._answer(sid, th, "one_won", "send")
            self._answer(sid, lh, "one_won", "send")
            bv = CoSignSession.require(sid).bank_verify
            self._answer(sid, lh, "one_won", "code", {"code": bv["to_lessor_code"]})
            pc = self._parse(sid, th, f"코드 {' '.join(bv['to_tenant_code'])}")
            self.assertEqual(pc["value"]["code"], bv["to_tenant_code"])
            self._answer(sid, th, "one_won", "code", pc["value"])

            # 등기부: (임대인 제시) → 임차인 열람 결과 기록(전용) → 확인
            if self._script(sid, lh)["current"]["key"] == "registry_lessor":
                self._answer(sid, lh, "registry_lessor", "present")
            s0 = CoSignSession.require(sid)
            self._ok(self.client.post(f"{API}/sessions/{sid}/tenant-registry", headers=th, json={"registry": {
                "viewed_directly": True, "viewed_at": datetime.now().strftime("%Y-%m-%dT%H:%M"),
                "owner_name": s0.registry_data.get("owner_name") or s0.lessor_name, "mortgage_amount": 0, "seizure_or_trust": "없음"}}))
            self._answer(sid, th, "registry_tenant", "confirm")

            # 점검 → 동의(rev 맞지 않으면 409) → 서명(전용)
            self._answer(sid, lh, "facility", "inspect", {"facility_notes": "도배·장판 양호"})
            self._answer(sid, th, "facility", "confirm")
            stale = self._script(sid, th)["rev"]
            rev = CoSignSession.require(sid).revision
            self._answer(sid, lh, "agree", "agree", {"revision": rev})
            r = self.client.post(f"{API}/sessions/{sid}/script/answer", headers=th,
                                 json={"stage": "agree", "action": "agree", "value": {"revision": rev}, "rev": stale})
            self.assertEqual(r.status_code, 409, r.text)                         # 그 사이 상대방이 진행
            self._answer(sid, th, "agree", "agree", {"revision": rev})
            self._answer(sid, th, "sign", "sign", code=400)
            for h, role, name in ((lh, "lessor", "김임대"), (th, "tenant", "홍길동")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step4/sign", headers=h,
                                          json={"role": role, "signature": name, "expected_revision": rev}))

            # 재열람 변동 있음은 한 번 더 확인해야 → 변동 없음 → 송금했어요 → 입금 확인(본인 계좌 확인 체크 필수)
            self._answer(sid, th, "recheck", "recheck", {"changed": True}, code=400)
            self.assertEqual(CoSignSession.require(sid).status, "IN_PROGRESS")
            self._answer(sid, th, "recheck", "recheck", {"changed": False})
            self._answer(sid, lh, "deposit_pay", "sent", code=403)
            ps = self._parse(sid, th, "계약금 송금했어요")
            self._answer(sid, th, "deposit_pay", ps["action"])
            self.assertTrue(CoSignSession.require(sid).deposit_sent_at)
            self._answer(sid, lh, "deposit_confirm", "complete", {}, code=400)
            done = self._answer(sid, lh, "deposit_confirm", "complete", {"own_account_checked": True})
            self.assertEqual(done["script"]["status"], "COMPLETED")
            self.assertIsNone(done["script"]["current"])
            states = {p["key"]: p["state"] for p in done["script"]["progress"]}
            self.assertEqual(states["deposit_pay"], "done")
            self.assertTrue(Contract.find(room_no="935"))
            self._answer(sid, lh, "deposit_confirm", "complete", {"own_account_checked": True}, code=409)
        finally:
            self._cleanup("935", tid)

    def test_07_answer_guards_parse_and_nudge(self):
        """단계 불일치 409 · 남의 차례 403 · 등기부 생략은 위험 확인 필수 · 글자 해석 실패는 일반 대화 · 알림은 1분에 한 번."""
        lh = self._lh()
        self._room(lh, "936")
        tid, th = self._prospect("오가드", "010-9360-9360")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "936", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "오가드", "tenant_phone": "010-9360-9360"}))["session"]["id"]
            # 호출 중(CALLING): 기다리는 임대인이 알림을 보낼 수 있고, 1분 안에 다시 보내면 409
            self._ok(self.client.post(f"{API}/sessions/{sid}/nudge", headers=lh))
            self.assertEqual(self.client.post(f"{API}/sessions/{sid}/nudge", headers=lh).status_code, 409)
            self.assertEqual(self.client.post(f"{API}/sessions/{sid}/nudge", headers=th).status_code, 409)   # 내 차례인 사람은 알림 불가
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=th, json={
                "responder_role": "tenant", "id_tenant": tid, "responder_name": "오가드", "responder_phone": "010-9360-9360"}))
            self._answer(sid, th, "agree", "agree", code=409)                      # 지금은 신분증 단계
            self._answer(sid, th, "id_check", "present", code=403)                 # 허용되지 않는 동작
            for h in (lh, th):
                self._answer(sid, h, "id_check", "confirm")
            if self._script(sid, lh)["current"]["key"] == "lessor_account":
                self._answer(sid, lh, "lessor_account", "account", {"text": "신한 110-123-456789"})
            bad = self._parse(sid, th, "계좌는 나중에 알려드릴게요")
            self.assertFalse(bad["ok"])
            self.assertIn("계좌번호 형식", bad["hint"])
            self.assertFalse(self._parse(sid, lh, "안녕하세요")["ok"])               # 내 차례가 아니면 해석 안 함
            self._answer(sid, th, "tenant_account", "account", {"bank_name": "카카오뱅크", "account_no": "3333-01-1234567"})
            # 1원 생략은 양측 합의 → 다음 단계
            self._answer(sid, th, "one_won", "skip", {"reason": "타행 이체 제한"})
            self._answer(sid, lh, "one_won", "skip")
            key = self._script(sid, th)["current"]["key"]
            if key == "registry_lessor":
                self._answer(sid, lh, "registry_lessor", "present")
            self.assertEqual(self._script(sid, th)["current"]["widget"]["type"], "registry")
            self._answer(sid, th, "registry_tenant", "skip", {}, code=400)          # 위험 안내 확인 없이 생략 불가
            self._answer(sid, th, "registry_tenant", "skip", {"acknowledged": True})
            sc = self._script(sid, th)
            self.assertEqual(sc["current"]["key"], "facility")
            self.assertTrue(any("생략" in m["text"] for m in sc["transcript"] if m["stage"] == "registry_tenant"))
            # 보류 중에는 답할 수 없다
            self._ok(self.client.post(f"{API}/sessions/{sid}/pause", headers=lh, json={"role": "lessor", "reason": "가족 상의"}))
            self._answer(sid, lh, "facility", "inspect", code=409)
        finally:
            self._cleanup("936", tid)

    # ── Phase 3: 대화형 화면 ──
    def test_08_conversation_frontend_wiring(self):
        """대화형 화면(convo.js)이 실리고, 기존 채팅 갱신을 넘겨받으며, ?ui=cards 롤백과 안전 규칙(alert 금지·12px 이상)을 지킨다."""
        fe = os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend")
        read = lambda n: open(os.path.join(fe, n), encoding="utf-8").read()  # noqa: E731
        html, convo, chat, app = read("index.html"), read("convo.js"), read("chat.js"), read("app.js")
        self.assertLess(html.index('src="chat.js"'), html.index('src="convo.js"'))
        self.assertLess(html.index('src="convo.js"'), html.index('src="app.js"'))
        self.assertIn("if (C.convoMode && C.convoRefresh) return C.convoRefresh(markRead);", chat)
        self.assertIn("S.script = res.script", app)
        for needle in ('"cards"', "/script/answer", "/script/parse", "/nudge", "cvDock", "riskSkipModal", "own_account_checked",
                       "NO_TEXT_STAGES", "\\uffff"):
            self.assertIn(needle, convo)
        self.assertNotIn("alert(", convo)
        self.assertNotIn("confirm(", convo.replace("pendingConfirm", "").replace("confirmModal", "").replace("confirm_cancel", "")
                         .replace("confirm_text", "").replace("needs_confirm", ""))
        import re as _re
        css = html[html.index("대화형 스마트 계약 (convo.js"):]
        css = css[:css.index("</style>")]
        sizes = [float(x) for x in _re.findall(r"font-size:\s*([\d.]+)px", css)]
        self.assertTrue(sizes and min(sizes) >= 12, sizes)
        self.assertIn("position: sticky; bottom: 0", css)

    def test_09_option_list_and_same_day_recheck_metadata(self):
        """시설 점검 위젯은 임대인·임차인 모두에게 옵션 리스트를 노출하고, 당일 등기부 열람 시 recheck.viewed_today=True를 반환한다."""
        from apps.rent_dist._rent3_core import CoSignSession
        lh = self._lh()
        self._room(lh, "937")
        tid, th = self._prospect("최옵션", "010-9370-9370")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "937", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "최옵션", "tenant_phone": "010-9370-9370"}))["session"]["id"]
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=th, json={"role": "tenant"}))
            for h in (lh, th):
                self._answer(sid, h, "id_check", "confirm")
            if self._script(sid, lh)["current"]["key"] == "lessor_account":
                self._answer(sid, lh, "lessor_account", "account", {"text": "농협 123-4567-8901"})
            self._answer(sid, th, "tenant_account", "account", {"text": "국민 987-6543-2109"})
            self._answer(sid, th, "one_won", "skip", {"reason": "대면 확인"})
            self._answer(sid, lh, "one_won", "skip")
            if self._script(sid, lh)["current"]["key"] == "registry_lessor":
                self._answer(sid, lh, "registry_lessor", "present")
            # 당일 임차인 직접 열람
            s = CoSignSession.require(sid)
            s.option_checks = [
                {"item": "에어컨", "quantity": 1, "condition": "정상", "checked": True},
                {"item": "냉장고", "quantity": 1, "condition": "정상", "checked": True},
            ]
            s.save()
            owner = s.registry_data.get("owner_name") or s.lessor_name
            self._ok(self.client.post(f"{API}/sessions/{sid}/tenant-registry", headers=th, json={"registry": {
                "viewed_directly": True, "viewed_at": datetime.now().strftime("%Y-%m-%dT%H:%M"),
                "owner_name": owner, "mortgage_amount": 0, "seizure_or_trust": "없음"}}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step1", headers=th, json={"role": "tenant", "checked_counterparty_id": True}))

            # 시설 점검: 임대인·임차인 모두 option_items 확인
            sc_l = self._script(sid, lh)
            self.assertEqual(sc_l["current"]["key"], "facility")
            self.assertIn("에어컨", sc_l["current"]["ask"])
            wl = sc_l["current"]["widget"]
            self.assertEqual([o["item"] for o in wl["option_items"]], ["에어컨", "냉장고"])
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=lh, json={"role": "lessor", "facility_notes": "에어컨 정상 작동"}))
            sc_t = self._script(sid, th)
            wt = sc_t["current"]["widget"]
            self.assertEqual([o["item"] for o in wt["option_items"]], ["에어컨", "냉장고"])
            self.assertEqual(wt["facility_notes"], "에어컨 정상 작동")
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=th, json={"role": "tenant"}))

            # 동의·서명 후 recheck 위젯의 viewed_today 확인
            rev = CoSignSession.require(sid).revision
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step3/agree", headers=h, json={"role": role, "expected_revision": rev}))
            for h, role, name in ((lh, "lessor", "김임대"), (th, "tenant", "최옵션")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step4/sign", headers=h, json={"role": role, "signature": name, "expected_revision": rev}))
            rc_w = self._script(sid, th)["current"]["widget"]
            self.assertEqual(rc_w["type"], "recheck")
            self.assertTrue(rc_w["viewed_today"])

            # 전날 열람한 경우에는 viewed_today=False로 재열람을 요구한다
            s = CoSignSession.require(sid)
            s.tenant_registry["viewed_at"] = "2020-01-01T10:00"
            s.tenant_registry["submitted_at"] = "2020-01-01T10:00"
            s.save()
            self.assertFalse(self._script(sid, th)["current"]["widget"]["viewed_today"])
        finally:
            self._cleanup("937", tid)

    def test_10_sealed_contract_pdf_stored_and_downloadable_by_parties(self):
        """체결 봉인 시 계약서 PDF가 서버에 자동 저장되고, 임대인·임차인·퇴실 후 연말정산 아카이브에서 다운로드 가능하다."""
        from urllib.parse import unquote
        from apps.rent_dist._rent3_core import CoSignSession, Tenant, contract_pdf
        lh = self._lh()
        self._room(lh, "938")
        tid, th = self._prospect("정피디", "010-9380-9380")
        other_tid, other_th = self._prospect("타인임차", "010-9381-9381")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "938", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "정피디", "tenant_phone": "010-9380-9380"}))["session"]["id"]
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=th, json={"role": "tenant"}))
            for h in (lh, th):
                self._answer(sid, h, "id_check", "confirm")
            if self._script(sid, lh)["current"]["key"] == "lessor_account":
                self._answer(sid, lh, "lessor_account", "account", {"text": "농협 123-4567-8901"})
            self._answer(sid, th, "tenant_account", "account", {"text": "국민 987-6543-2109"})
            self._answer(sid, th, "one_won", "skip", {"reason": "대면 확인"})
            self._answer(sid, lh, "one_won", "skip")
            if self._script(sid, lh)["current"]["key"] == "registry_lessor":
                self._answer(sid, lh, "registry_lessor", "present")
            self._answer(sid, th, "registry_tenant", "skip", {"acknowledged": True})
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=lh, json={"role": "lessor", "facility_notes": "양호"}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=th, json={"role": "tenant"}))
            rev = CoSignSession.require(sid).revision
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step3/agree", headers=h, json={"role": role, "expected_revision": rev}))
            for h, role, name in ((lh, "lessor", "김임대"), (th, "tenant", "정피디")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step4/sign", headers=h, json={"role": role, "signature": name, "expected_revision": rev}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/recheck", headers=th, json={"changed": False}))
            sealed = self._ok(self.client.post(f"{API}/sessions/{sid}/step5/complete", headers=lh, json={
                "payment_method": "TRANSFER", "own_account_checked": True}))
            cid = sealed["contract"]["id"]

            # 1) 서버 디스크에 자동 저장됨
            pdf_path = contract_pdf.contract_pdf_path(cid)
            self.assertTrue(os.path.isfile(pdf_path))

            # 2) 계약 앱 · 임대인 앱 · 임차인 앱 모두 PDF 다운로드 가능 + 한글 파일명 확인
            for url, hdr in (
                (f"{API}/sessions/{sid}/contract.pdf", lh),
                (f"{API}/sessions/{sid}/contract.pdf", th),
                (f"/api/rent3_lessor/contracts/{cid}/contract.pdf", lh),
                (f"/api/rent3_tenant/myhome/{tid}/contracts/{cid}/contract.pdf", th),
            ):
                r = self.client.get(url, headers=hdr)
                self.assertEqual(r.status_code, 200, (url, r.text))
                self.assertTrue(r.content.startswith(b"%PDF-"))
                cd = unquote(r.headers.get("content-disposition", ""))
                self.assertIn("스마트계약서_", cd)
                self.assertIn("938호", cd)
                self.assertIn(".pdf", cd)

            # 3) 타 임차인 접근 차단(403)
            r_bad = self.client.get(f"/api/rent3_tenant/myhome/{tid}/contracts/{cid}/contract.pdf", headers=other_th)
            self.assertEqual(r_bad.status_code, 403)

            # 4) 전출 후 연말정산 보관함(archive)에서도 계약서 PDF 목록 노출 및 다운로드 가능
            t = Tenant.require(tid)
            t.status = "MOVED_OUT"
            t.readonly_until = "2099-02-28"
            t.save(action="test_moveout")
            ar = self._ok(self.client.get(f"/api/rent3_tenant/myhome/{tid}/archive", headers=th))
            self.assertTrue(ar["contracts"])
            self.assertEqual(ar["contracts"][0]["id"], cid)
            self.assertIn("스마트계약서_", ar["contracts"][0]["pdf_filename"])
            r_mo = self.client.get(ar["contracts"][0]["pdf_url"], headers=th)
            self.assertEqual(r_mo.status_code, 200)
            self.assertTrue(r_mo.content.startswith(b"%PDF-"))
        finally:
            self._cleanup("938", tid)
            try:
                Tenant.require(other_tid).delete()
            except Exception:
                pass

    def test_11_wizard_ui_and_reopen_facility(self):
        """서명 전 옵션·시설 점검을 다시 열 수 있고(reopen-facility), wizard.js 13단계 탭 + 3컬럼 테이블이 정상 연결되어 있다."""
        from apps.rent_dist._rent3_core import CoSignSession
        lh = self._lh()
        self._room(lh, "939")
        tid, th = self._prospect("위저드임차", "010-9390-9390")
        try:
            sid = self._ok(self.client.post(f"{API}/sessions/call", headers=lh, json={
                "caller_role": "lessor", "branch": "main", "room_no": "939", "mode": "NEW",
                "id_tenant": tid, "tenant_name": "위저드임차", "tenant_phone": "010-9390-9390"}))["session"]["id"]
            self._ok(self.client.post(f"{API}/sessions/{sid}/respond", headers=th, json={"role": "tenant"}))
            for h in (lh, th):
                self._answer(sid, h, "id_check", "confirm")
            if self._script(sid, lh)["current"]["key"] == "lessor_account":
                self._answer(sid, lh, "lessor_account", "account", {"text": "농협 123-4567-8901"})
            self._answer(sid, th, "tenant_account", "account", {"text": "국민 987-6543-2109"})
            self._answer(sid, th, "one_won", "skip", {"reason": "대면"})
            self._answer(sid, lh, "one_won", "skip")
            if self._script(sid, lh)["current"]["key"] == "registry_lessor":
                self._answer(sid, lh, "registry_lessor", "present")
            self._answer(sid, th, "registry_tenant", "skip", {"acknowledged": True})
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=lh, json={"role": "lessor", "facility_notes": "초기 메모"}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=th, json={"role": "tenant"}))
            self.assertEqual(CoSignSession.require(sid).current_step, 3)

            # 3단계(서명 전)에서 옵션·시설 점검 다시 열기 성공 → 2단계로 복귀
            re = self._ok(self.client.post(f"{API}/sessions/{sid}/reopen-facility", headers=lh, json={"role": "lessor", "confirm": True}))
            self.assertEqual(re["session"]["current_step"], 2)
            self.assertFalse(re["session"]["step2_lessor_confirmed"])
            self.assertFalse(re["session"]["step2_tenant_locked"])

            # 다시 완료 후 4단계(서명) 진입 시에는 reopen-facility 차단(400)
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=lh, json={"role": "lessor", "facility_notes": "수정 메모"}))
            self._ok(self.client.post(f"{API}/sessions/{sid}/step2", headers=th, json={"role": "tenant"}))
            rev = CoSignSession.require(sid).revision
            for h, role in ((lh, "lessor"), (th, "tenant")):
                self._ok(self.client.post(f"{API}/sessions/{sid}/step3/agree", headers=h, json={"role": role, "expected_revision": rev}))
            r_blk = self.client.post(f"{API}/sessions/{sid}/reopen-facility", headers=lh, json={"role": "lessor", "confirm": True})
            self.assertEqual(r_blk.status_code, 400)
        finally:
            self._cleanup("939", tid)

        fe = os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend")
        with open(os.path.join(fe, "index.html"), encoding="utf-8") as fp:
            html = fp.read()
        with open(os.path.join(fe, "wizard.js"), encoding="utf-8") as fp:
            wz = fp.read()
        self.assertIn('src="wizard.js"', html)
        self.assertIn("body.wz-mode", html)
        for label in ("① 입장", "② 신분 확인", "③ 계좌·1원", "④ 등기부1", "⑤ 옵션 확인", "⑥ 상태 확인",
                      "⑦ 표준계약서", "⑧ 전자서명", "⑨ 계약금", "⑩ 계약 완료", "⑪ 등기부2", "⑫ 잔금 송금", "⑬ 입주·인도",
                      "합의 사항", "openOptionsModal", "/reopen-facility"):
            self.assertIn(label, wz, label)


if __name__ == "__main__":
    unittest.main()
