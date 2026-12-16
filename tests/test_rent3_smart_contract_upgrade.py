"""
tests/test_rent3_smart_contract_upgrade.py — 스마트 계약 통합 업그레이드 검증.

검증 범위:
1. 4대 진입 경로(임대인 연장 요청 / 포털 신규 가입자 / 기존 임차인 이사 신규 / 보류↔재개)
   - 기존 입주 임차인이 미래 입주일로 다른 호실에 이사 계약 체결 시 현재 호실 유지 + 새 호실 SCHEDULED 예약 체결
2. 진행 중 스마트 계약 잠시 보류(PAUSED, 7일 보관) ↔ 재개(RESUME), 보류 중 문의 채팅 허용 & 단계 변경 차단
3. 임차인 선택형 등기부등본 캡처·AI 검토 토글(기본 REQUIRED 유지, 임차인만 생략/재활성화 가능, 생략 시 1·5단계 통과)
4. 스마트 계약 AI 도우미(쉬운 계약서 요약 / 자연어→표준 특약 다듬기 / 메모 사진 OCR / 등기부 AI 쉬운 요약 plain_summary)
5. 프론트엔드 전역 '스마트 계약' 용어 통일 및 신규 UI 요소·폰트 크기 무결성
"""
import base64
import json
import os
import re
import shutil
import tempfile
import unittest
from datetime import date, timedelta
from unittest import mock

from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 1x1 PNG 더미 이미지 (base64 data URL)
TINY_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
)
TINY_PNG_DATA_URL = f"data:image/png;base64,{TINY_PNG_B64}"


class _FakeGeminiClient:
    """테스트용 목(Mock) GeminiClient."""

    def __init__(self, payload: dict):
        self._payload = payload

    @property
    def is_available(self) -> bool:
        return True

    async def generate_text(self, prompt: str) -> str:
        return json.dumps(self._payload, ensure_ascii=False)

    async def generate_with_image(self, prompt: str, b64: str, mime_type: str = "image/png") -> str:
        return json.dumps(self._payload, ensure_ascii=False)


class TestRent3SmartContractUpgrade(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.mkdtemp(prefix="rent3_smart_upgrade_")
        cls._env_patch = mock.patch.dict(
            os.environ,
            {
                "RENT3_POOL_DIR": cls._tmp,
                "RENT3_BACKUP_DIR": os.path.join(cls._tmp, "backups"),
            },
        )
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

    def _lessor_headers(self, username: str = "chic") -> dict:
        from apps.rent_dist._rent3_core import Lessor
        from apps.rent_dist._rent3_core.authz import lessor_token

        lsr = Lessor.first(username=username)
        assert lsr is not None
        lsr.room_limit = max(lsr.room_limit, 99)
        lsr.save(action="test_limit")
        return {"Authorization": f"Bearer {lessor_token(lsr)}"}

    def _create_vacant_room(self, lh: dict, room_no: str, deposit: int = 5000000, rent: int = 380000) -> str:
        r = self.client.post(
            "/api/rent3_lessor/rooms",
            headers=lh,
            json={
                "branch": "main",
                "room_no": room_no,
                "deposit": deposit,
                "monthly_rent": rent,
                "maintenance_fee": 50000,
                "cleaning_fee": 100000,
                "is_published": True,
            },
        )
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["room"]["id"]

    def _register_verified_prospect(self, name: str, phone: str, birth: str) -> tuple[str, dict]:
        from apps.rent_dist._rent3_core import Tenant
        from apps.rent_dist._rent3_core.authz import tenant_token

        reg = self.client.post(
            "/api/rent3/pool/auth/register",
            json={"role": "prospect", "name": name, "phone": phone, "password": "Pw123456!"},
        )
        self.assertEqual(reg.status_code, 200, reg.text)
        tid = reg.json()["user"]["id"]
        th = {"Authorization": f"Bearer {tenant_token(Tenant.require(tid))}"}
        st = self.client.post(
            "/api/rent3_contract/identity/start",
            headers=th,
            json={"name": name, "phone": phone, "birth": birth},
        )
        self.assertEqual(st.status_code, 200, st.text)
        cf = self.client.post(
            "/api/rent3_contract/identity/confirm",
            headers=th,
            json={"name": name, "phone": phone, "birth": birth, "code": "000000"},
        )
        self.assertEqual(cf.status_code, 200, cf.text)
        return tid, th

    def _cleanup_room_sessions(self, room_no: str):
        from apps.rent_dist._rent3_core import CoSignSession, Contract, Room

        for s in list(CoSignSession.all()):
            if s.room_no == room_no:
                s.delete(action="test_cleanup")
        for c in list(Contract.all()):
            if c.room_no == room_no:
                c.delete(action="test_cleanup")
        r = Room.first(branch="main", room_no=room_no)
        if r:
            r.delete(action="test_cleanup")

    def test_01_four_entry_channels_and_existing_tenant_move_preserves_current_room(self):
        """임대인 연장(LESSOR_RENEWAL), 포털 신규(PORTAL_NEW), 기존 임차인 이사(EXISTING_TENANT_MOVE) 진입과 미래 이사 예약 체결을 검증한다."""
        from apps.rent_dist._rent3_core import CoSignSession, Contract, Room, Tenant
        from apps.rent_dist._rent3_core.authz import tenant_token

        lh = self._lessor_headers("chic")

        # (A) 임대인 → 기존 임차인 연장 계약 (LESSOR_RENEWAL)
        occ_room = next((r for r in Room.find(branch="main") if r.is_occupied), None)
        assert occ_room is not None
        active_tenant = Tenant.first(current_room_id=occ_room.id, status="ACTIVE")
        assert active_tenant is not None

        # 기존 입주 임차인이 본인인증이 안 되어 있다면 시연용 인증 부여
        if not (active_tenant.identity or {}).get("verified"):
            active_tenant.identity = {"verified": True, "name": active_tenant.name, "birth6": "900101"}
            active_tenant.save(action="test_id")
        ath = {"Authorization": f"Bearer {tenant_token(active_tenant)}"}

        ren_call = self.client.post(
            "/api/rent3_contract/sessions/call",
            headers=lh,
            json={
                "caller_role": "lessor",
                "branch": "main",
                "room_no": occ_room.room_no,
                "mode": "RENEWAL",
                "tenant_name": active_tenant.name,
                "tenant_phone": active_tenant.phone,
                "id_tenant": active_tenant.id,
            },
        )
        self.assertEqual(ren_call.status_code, 200, ren_call.text)
        ren_s = ren_call.json()["session"]
        self.assertEqual(ren_s["mode"], "RENEWAL")
        self.assertEqual(ren_s["entry_channel"], "LESSOR_RENEWAL")
        # 정리
        CoSignSession.require(ren_s["id"]).delete(action="test_cleanup")

        # (B) 포털 신규 가입자(예비임차인) → 신규 계약 (PORTAL_NEW)
        self._create_vacant_room(lh, "901")
        self._create_vacant_room(lh, "902")
        try:
            pid, pth = self._register_verified_prospect("포털신규자", "010-9010-9010", "960303")
            p_call = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=pth,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "901",
                    "mode": "NEW",
                    "tenant_name": "포털신규자",
                    "tenant_phone": "010-9010-9010",
                    "id_tenant": pid,
                },
            )
            self.assertEqual(p_call.status_code, 200, p_call.text)
            self.assertEqual(p_call.json()["session"]["entry_channel"], "PORTAL_NEW")
            self.assertEqual(p_call.json()["session"]["mode"], "NEW")

            # (C) 기존 입주 임차인(ACTIVE) → 더 좋은 호실(902호)로 이사 신규 계약 (EXISTING_TENANT_MOVE)
            orig_room_id = active_tenant.current_room_id
            orig_room_no = active_tenant.room_no
            m_call = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=ath,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "902",
                    "mode": "NEW",
                    "tenant_name": active_tenant.name,
                    "tenant_phone": active_tenant.phone,
                    "id_tenant": active_tenant.id,
                },
            )
            self.assertEqual(m_call.status_code, 200, m_call.text)
            ms = m_call.json()["session"]
            sid = ms["id"]
            self.assertEqual(ms["entry_channel"], "EXISTING_TENANT_MOVE")
            self.assertEqual(ms["moving_from_room_id"], orig_room_id)
            self.assertEqual(ms["moving_from_room_no"], orig_room_no)

            # 임대인 응답 → Step 1(임차인 등기부 생략 선택 + 상호 신원확인) → Step 2 → Step 3(미래 입주일) → Step 4 → Step 5 체결
            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/respond",
                    headers=lh,
                    json={"responder_role": "lessor"},
                ).status_code,
                200,
            )
            # 임차인이 등기부 검토 생략 선택 + 신분 확인
            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/registry-preference",
                    headers=ath,
                    json={"role": "tenant", "want_check": False, "skip_acknowledged": True},
                ).status_code,
                200,
            )
            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/verify-id",
                    headers=ath,
                    json={"role": "tenant", "checked": True},
                ).status_code,
                200,
            )
            r_s1 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step1",
                headers=lh,
                json={"role": "lessor", "checked_counterparty_id": True},
            )
            self.assertEqual(r_s1.status_code, 200, r_s1.text)
            self.assertEqual(r_s1.json()["session"]["current_step"], 2)

            # Step 2 양측 확인
            opts = r_s1.json()["session"]["option_checks"]
            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/step2",
                    headers=lh,
                    json={"role": "lessor", "option_checks": opts, "facility_notes": "이사 예정 호실 양호"},
                ).status_code,
                200,
            )
            r_s2 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step2",
                headers=ath,
                json={"role": "tenant", "option_checks": opts, "facility_notes": "이사 예정 호실 양호"},
            )
            self.assertEqual(r_s2.status_code, 200, r_s2.text)
            self.assertEqual(r_s2.json()["session"]["current_step"], 3)

            # 미래 입주일(+45일) 제안·수락
            future_move = (date.today() + timedelta(days=45)).isoformat()
            prop = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/messages",
                headers=lh,
                json={"kind": "proposal", "field": "move_in_date", "new_value": future_move, "body": "이사일 지정"},
            )
            self.assertEqual(prop.status_code, 200, prop.text)
            mid = prop.json()["item"]["id"]
            acc = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/messages/{mid}/respond",
                headers=ath,
                json={"action": "accept"},
            )
            self.assertEqual(acc.status_code, 200, acc.text)
            rev = acc.json()["session"]["revision"]

            # Step 3 양측 동의
            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/step3/agree",
                    headers=lh,
                    json={"role": "lessor", "expected_revision": rev},
                ).status_code,
                200,
            )
            r_s3 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step3/agree",
                headers=ath,
                json={"role": "tenant", "expected_revision": rev},
            )
            self.assertEqual(r_s3.status_code, 200, r_s3.text)
            self.assertEqual(r_s3.json()["session"]["current_step"], 4)

            # Step 4 양측 서명
            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/step4/sign",
                    headers=lh,
                    json={"role": "lessor", "signature": "임대인서명", "expected_revision": rev},
                ).status_code,
                200,
            )
            r_s4 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step4/sign",
                headers=ath,
                json={"role": "tenant", "signature": f"{active_tenant.name}서명", "expected_revision": rev},
            )
            self.assertEqual(r_s4.status_code, 200, r_s4.text)
            self.assertEqual(r_s4.json()["session"]["current_step"], 5)

            # Step 5 체결: 등기부 생략 선택했으므로 recheck 없이 바로 체결 가능 + 미래 이사 예약(SCHEDULED)
            r_s5 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step5/complete",
                headers=lh,
                json={"payment_method": "TRANSFER", "own_account_checked": True},
            )
            self.assertEqual(r_s5.status_code, 200, r_s5.text)
            ct = r_s5.json()["contract"]
            self.assertEqual(ct["status"], "SCHEDULED")
            self.assertEqual(ct["registry_snapshot"]["registry_check_mode"], "SKIPPED_BY_TENANT")

            # 기존 임차인의 현재 거주 호실은 그대로 유지되고, 새 호실(902)은 예약됨!
            t_after = Tenant.require(active_tenant.id)
            self.assertEqual(t_after.current_room_id, orig_room_id)
            self.assertEqual(t_after.room_no, orig_room_no)
            r902 = Room.first(branch="main", room_no="902")
            assert r902 is not None
            self.assertEqual(r902.reserved_contract_id, ct["id"])
            self.assertFalse(r902.is_published)
            self.assertFalse(r902.is_occupied)
        finally:
            self._cleanup_room_sessions("901")
            self._cleanup_room_sessions("902")

    def test_02_pause_and_resume_preserves_step_and_allows_chat(self):
        """진행 중 보류(PAUSED) 시 단계가 보존되고 문의 채팅은 허용되며, 단계 진행·타인 가로채기는 차단되고 재개 시 복원된다."""
        lh = self._lessor_headers("chic")
        self._create_vacant_room(lh, "903")
        try:
            pid, pth = self._register_verified_prospect("보류임차인", "010-9030-9030", "940404")
            pid2, pth2 = self._register_verified_prospect("가로채기시도", "010-9031-9031", "930303")
            call = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=pth,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "903",
                    "mode": "NEW",
                    "tenant_name": "보류임차인",
                    "tenant_phone": "010-9030-9030",
                    "id_tenant": pid,
                },
            )
            self.assertEqual(call.status_code, 200, call.text)
            sid = call.json()["session"]["id"]

            self.assertEqual(
                self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/respond",
                    headers=lh,
                    json={"responder_role": "lessor"},
                ).status_code,
                200,
            )

            # 임차인이 보류 요청
            p_res = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/pause",
                headers=pth,
                json={"role": "tenant", "reason": "가족 상의 후 저녁에 재개"},
            )
            self.assertEqual(p_res.status_code, 200, p_res.text)
            ps = p_res.json()["session"]
            self.assertEqual(ps["status"], "PAUSED")
            self.assertEqual(ps["paused_by"], "tenant")
            self.assertEqual(ps["pause_reason"], "가족 상의 후 저녁에 재개")
            self.assertTrue(bool(ps["pause_expires_at"]))

            # /status 에 paused_sessions 노출
            st_res = self.client.get("/api/rent3_contract/status")
            self.assertEqual(st_res.status_code, 200)
            self.assertGreaterEqual(st_res.json()["paused_sessions"], 1)

            # 보류 중 타인이 같은 방을 가로챌 수 없음
            hijack = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=pth2,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "903",
                    "mode": "NEW",
                    "tenant_name": "가로채기시도",
                    "tenant_phone": "010-9031-9031",
                    "id_tenant": pid2,
                },
            )
            self.assertGreaterEqual(hijack.status_code, 400)

            # 보류 중 단계 진행(step1)은 차단되지만 문의(question) 채팅은 가능!
            blocked = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step1",
                headers=lh,
                json={"role": "lessor", "checked_counterparty_id": True},
            )
            self.assertGreaterEqual(blocked.status_code, 400)
            self.assertIn("보류", blocked.text)

            q_ok = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/messages",
                headers=pth,
                json={"kind": "question", "body": "저녁 7시에 다시 재개할게요!"},
            )
            self.assertEqual(q_ok.status_code, 200, q_ok.text)

            # 보류 중 조건 제안(proposal)은 차단됨
            prop_blocked = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/messages",
                headers=lh,
                json={"kind": "proposal", "field": "monthly_rent", "new_value": 360000},
            )
            self.assertGreaterEqual(prop_blocked.status_code, 400)

            # 재개(RESUME) → IN_PROGRESS 복원 & 단계 진행 다시 허용
            r_res = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/resume",
                headers=lh,
                json={"role": "lessor"},
            )
            self.assertEqual(r_res.status_code, 200, r_res.text)
            rs = r_res.json()["session"]
            self.assertEqual(rs["status"], "IN_PROGRESS")
            self.assertEqual(rs["current_step"], 1)
            self.assertEqual(rs["paused_at"], "")

            unblocked = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step1",
                headers=lh,
                json={"role": "lessor", "checked_counterparty_id": True},
            )
            self.assertEqual(unblocked.status_code, 200, unblocked.text)
        finally:
            self._cleanup_room_sessions("903")

    def test_03_tenant_opt_in_registry_toggle_guards_and_reenable(self):
        """임차인 등기부 검토 선택 버튼의 보안 가드(기본 REQUIRED 유지, 임대인 조작 금지, 확인 체크 필수, 재활성화 복원)를 검증한다."""
        lh = self._lessor_headers("chic")
        self._create_vacant_room(lh, "904")
        try:
            pid, pth = self._register_verified_prospect("선택등기임차인", "010-9040-9040", "970505")
            call = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=pth,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "904",
                    "mode": "NEW",
                    "tenant_name": "선택등기임차인",
                    "tenant_phone": "010-9040-9040",
                    "id_tenant": pid,
                },
            )
            sid = call.json()["session"]["id"]
            self.assertEqual(call.json()["session"]["registry_check_mode"], "REQUIRED")
            self.client.post(
                f"/api/rent3_contract/sessions/{sid}/respond",
                headers=lh,
                json={"responder_role": "lessor"},
            )

            # 1) 기본값 REQUIRED: 등기부 미제출 상태에서 tenant step1 차단 (test_10 불변식)
            r_no_reg = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/step1",
                headers=pth,
                json={"role": "tenant", "checked_counterparty_id": True},
            )
            self.assertEqual(r_no_reg.status_code, 400)

            # 2) 임대인은 등기부 생략을 강제할 수 없음
            r_lessor_skip = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/registry-preference",
                headers=lh,
                json={"role": "lessor", "want_check": False, "skip_acknowledged": True},
            )
            self.assertGreaterEqual(r_lessor_skip.status_code, 400)

            # 3) 임차인이라도 skip_acknowledged=False 이면 생략 거부
            r_no_ack = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/registry-preference",
                headers=pth,
                json={"role": "tenant", "want_check": False, "skip_acknowledged": False},
            )
            self.assertEqual(r_no_ack.status_code, 400)

            # 4) 임차인이 명시 확인 후 생략 → SKIPPED_BY_TENANT
            r_skip = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/registry-preference",
                headers=pth,
                json={"role": "tenant", "want_check": False, "skip_acknowledged": True},
            )
            self.assertEqual(r_skip.status_code, 200, r_skip.text)
            s_skip = r_skip.json()["session"]
            self.assertEqual(s_skip["registry_check_mode"], "SKIPPED_BY_TENANT")
            self.assertTrue(s_skip["step1_tenant_locked"])
            self.assertTrue(str(s_skip["tenant_recheck_at"]).startswith("SKIPPED_BY_TENANT:"))

            # 5) 임차인이 마음을 바꿔 다시 검토를 켜면 REQUIRED 로 복원
            r_on = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/registry-preference",
                headers=pth,
                json={"role": "tenant", "want_check": True, "skip_acknowledged": False},
            )
            self.assertEqual(r_on.status_code, 200, r_on.text)
            s_on = r_on.json()["session"]
            self.assertEqual(s_on["registry_check_mode"], "REQUIRED")
            self.assertFalse(s_on["step1_tenant_locked"])
            self.assertEqual(s_on["tenant_recheck_at"], "")
        finally:
            self._cleanup_room_sessions("904")

    def test_04_ai_assist_explain_clause_ocr_and_registry_plain_summary(self):
        """AI 쉬운 계약 요약, 자연어→표준 특약 다듬기, 메모 사진 OCR, 등기부 OCR plain_summary 를 검증한다."""
        lh = self._lessor_headers("chic")
        self._create_vacant_room(lh, "905")
        try:
            pid, pth = self._register_verified_prospect("에이아이임차인", "010-9050-9050", "980606")
            call = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=pth,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "905",
                    "mode": "NEW",
                    "tenant_name": "에이아이임차인",
                    "tenant_phone": "010-9050-9050",
                    "id_tenant": pid,
                },
            )
            sid = call.json()["session"]["id"]
            self.client.post(
                f"/api/rent3_contract/sessions/{sid}/respond",
                headers=lh,
                json={"responder_role": "lessor"},
            )

            # 1) explain_contract (API 키 없이도 결정론적 쉬운 요약 동작)
            with mock.patch("apps.rent_dist._rent3_core.contract_ai._client") as m_cli:
                m_cli.return_value = mock.MagicMock(is_available=False)
                ex_res = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/ai-assist",
                    headers=pth,
                    json={"action": "explain_contract"},
                )
            self.assertEqual(ex_res.status_code, 200, ex_res.text)
            ex_data = ex_res.json()["result"]
            self.assertIn("905호", ex_data["summary"])
            self.assertGreaterEqual(len(ex_data["bullets"]), 3)
            self.assertFalse(ex_data["ai_enhanced"])

            # 2) draft_clause (모킹된 Gemini 응답)
            fake_clause = _FakeGeminiClient({
                "clause": "임차인은 소형 반려묘 1마리를 사육할 수 있으며, 반려동물로 인한 벽지·장판 훼손 시 실비로 원상복구한다.",
                "explanation": "반려동물 허용 범위와 원상복구 책임을 명확히 정리했습니다.",
                "caution": "입주 전 벽지 사진을 남겨 두면 분쟁을 예방할 수 있습니다.",
            })
            with mock.patch("apps.rent_dist._rent3_core.contract_ai._client", return_value=fake_clause):
                cl_res = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/ai-assist",
                    headers=pth,
                    json={"action": "draft_clause", "text": "고양이 1마리 키우고 벽지 긁으면 원상복구"},
                )
            self.assertEqual(cl_res.status_code, 200, cl_res.text)
            cl_data = cl_res.json()["result"]
            self.assertIn("반려묘", cl_data["clause"])
            self.assertTrue(cl_data["ai_enhanced"])

            # 3) ocr_memo (동의 없으면 400, 동의 + 모킹 Gemini OCR 성공)
            no_consent = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/ai-assist",
                headers=lh,
                json={"action": "ocr_memo", "image_data_url": TINY_PNG_DATA_URL, "consent": False},
            )
            self.assertEqual(no_consent.status_code, 400)

            fake_ocr = _FakeGeminiClient({
                "deposit": 7000000,
                "contract_deposit": 700000,
                "monthly_rent": 420000,
                "maintenance_fee": 50000,
                "cleaning_fee": 90000,
                "move_in_date": "2026-12-15",
                "lease_term_months": 12,
                "special_terms": "입주 전 에어컨 청소 완료 조건",
                "facility_notes": "거실 벽지 미세 스크래치 1곳",
                "summary": "보증금 700만, 월세 42만, 입주일 2026-12-15 메모",
            })
            with mock.patch("apps.rent_dist._rent3_core.contract_ai._client", return_value=fake_ocr):
                ocr_res = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/ai-assist",
                    headers=lh,
                    json={"action": "ocr_memo", "image_data_url": TINY_PNG_DATA_URL, "consent": True},
                )
            self.assertEqual(ocr_res.status_code, 200, ocr_res.text)
            ocr_ex = ocr_res.json()["result"]["extracted"]
            self.assertEqual(ocr_ex["deposit"], 7000000)
            self.assertEqual(ocr_ex["monthly_rent"], 420000)
            self.assertEqual(ocr_ex["move_in_date"], "2026-12-15")
            self.assertIn("에어컨", ocr_ex["special_terms"])

            # 4) registry-ai 가 plain_summary(쉬운 3줄 요약)를 함께 반환한다
            fake_reg = _FakeGeminiClient({
                "document_type": "registry",
                "issue_number": "1234-5678-9012",
                "viewed_at": "2026-11-27 10:00",
                "owners": [{"name": "홍임대", "share": "단독"}],
                "last_transfer_date": "2021-05-01",
                "mortgages": [],
                "restrictions": [],
                "notes": "",
            })
            with mock.patch("apps.rent_dist._rent3_core.registry_ai.GeminiClient", return_value=fake_reg):
                reg_ai = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/registry-ai",
                    headers=pth,
                    json={"attachment_data_url": TINY_PNG_DATA_URL, "consent": True},
                )
            self.assertEqual(reg_ai.status_code, 200, reg_ai.text)
            self.assertTrue(reg_ai.json()["success"])
            plain = reg_ai.json()["result"].get("plain_summary", "")
            self.assertTrue(len(plain) >= 15, plain)
            self.assertIn("홍임대", plain)
        finally:
            self._cleanup_room_sessions("905")

    def test_05_frontend_smart_contract_unification_and_ui_invariants(self):
        """전역 '스마트 계약' 용어 통일, 보류/재개·등기부 선택 체크·AI 도우미 UI 요소, 본문 폰트 12px 이상 불변식을 검증한다."""
        def read_fe(*rel):
            with open(os.path.join(ROOT, "apps", "rent_dist", *rel), encoding="utf-8") as fp:
                return fp.read()

        c_html = read_fe("rent3_contract", "frontend", "index.html")
        c_js = "\n".join(
            read_fe("rent3_contract", "frontend", f)
            for f in ("core.js", "home.js", "chat.js", "registry.js", "steps.js", "app.js")
        )
        # 핵심 신규 UI 요소 존재 확인
        for needle in (
            'id="btnPauseContract"',
            'id="wsAiExplain"',
            'id="wsAiClause"',
            'id="wsAiOcr"',
            "cg-pause-banner",
            "cg-reg-opt-box",
            "cg-ocr-box",
            "js-cg-reg-opt",
            "js-cg-reg-file",
            "js-cg-reg-ai-apply",
            "js-cg-resume",
            "smartFlowGuideHtml",
            "EXISTING_TENANT_MOVE",
            "registry-preference",
            "ai-assist",
            "plain_summary",
        ):
            self.assertIn(needle, c_html + "\n" + c_js, f"누락된 스마트 계약 UI 요소: {needle}")

        # 전역 '스마트 계약' 통일 확인
        self.assertIn("🤝 스마트 계약", read_fe("rent3_lessor", "frontend", "core.js"))
        self.assertIn("🤝 스마트 계약", read_fe("rent3_tenant", "frontend", "core.js"))
        self.assertIn("🤝 스마트 계약 시작", read_fe("rent3_tenant", "frontend", "myhome.js"))
        p_html = read_fe("rent3", "frontend", "index.html")
        self.assertIn("🤝 스마트 계약하기", p_html)
        self.assertIn("<span>스마트 계약</span>", p_html)
        self.assertNotIn("🤝 직거래 계약하기", p_html)
        self.assertIn("스마트 계약 요청", read_fe("rent3", "frontend", "listings.js"))
        self.assertIn("스마트 계약 호출", read_fe("rent3", "frontend", "session-bar.js"))

        # 임대인 안내 페이지 및 오프라인 리플릿: AI 스마트 계약 + 초기 장부 무료 세팅 반영 확인
        intro_html = read_fe("rent3", "frontend", "lessor-intro.html")
        leaflet_html = read_fe("rent3", "frontend", "leaflet.html")
        for needle in ("AI 스마트 계약", "등기부 캡처", "표준 특약 문구", "초기 호실·장부 무료 세팅 지원"):
            self.assertIn(needle, intro_html, f"lessor-intro.html 누락: {needle}")
        for needle in ("AI 스마트 계약", "등기부 캡처 AI OCR", "AI 특약 다듬기", "초기 호실·장부 무료 세팅 지원"):
            self.assertIn(needle, leaflet_html, f"leaflet.html 누락: {needle}")

        # 인쇄(@media print) 제외 모든 CSS 폰트 크기 >= 12px
        non_print_html = c_html.split("@media print")[0]
        for m in re.finditer(r"font-size\s*:\s*([0-9.]+)px", non_print_html):
            self.assertGreaterEqual(float(m.group(1)), 12.0, f"12px 미만 폰트: {m.group(0)}")

        # 임차인 매물 목록 → 스마트 계약 호실 직접 연결(call_branch/call_room → openTenantCallDialog) 확인
        t_myhome = read_fe("rent3_tenant", "frontend", "myhome.js")
        self.assertIn("call_branch=", t_myhome)
        self.assertIn("call_room=", t_myhome)
        self.assertIn("openTenantCallDialog", c_js)

    def test_06_prospect_listings_do_not_leak_other_session_and_expire_idle(self):
        """임차인 매물 목록(/api/rent3_tenant/listings)은 만료 세션을 정리하고 타인의 세션을 active_cosign_session 으로 노출하지 않는다."""
        from datetime import datetime, timedelta
        from apps.rent_dist._rent3_core import CoSignSession

        lh = self._lessor_headers("chic")
        self._create_vacant_room(lh, "906")
        try:
            pid1, pth1 = self._register_verified_prospect("선점임차인", "010-9060-9060", "950101")
            pid2, pth2 = self._register_verified_prospect("후발임차인", "010-9061-9061", "960202")

            call = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=pth1,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "906",
                    "mode": "NEW",
                    "tenant_name": "선점임차인",
                    "tenant_phone": "010-9060-9060",
                    "id_tenant": pid1,
                },
            )
            self.assertEqual(call.status_code, 200, call.text)
            sid = call.json()["session"]["id"]

            # 당사자(pid1)에게는 본인 세션(active_cosign_session)이 보이고, contract_in_progress=False
            l1 = self.client.get("/api/rent3_tenant/listings", headers=pth1).json()["listings"]
            r1 = next(x for x in l1 if x["room_no"] == "906")
            self.assertIsNotNone(r1["active_cosign_session"])
            self.assertEqual(r1["active_cosign_session"]["id"], sid)
            self.assertFalse(r1["contract_in_progress"])

            # 타인(pid2)에게는 남의 세션 id 를 절대 노출하지 않고 contract_in_progress=True 로 표시
            l2 = self.client.get("/api/rent3_tenant/listings", headers=pth2).json()["listings"]
            r2 = next(x for x in l2 if x["room_no"] == "906")
            self.assertIsNone(r2["active_cosign_session"])
            self.assertTrue(r2["contract_in_progress"])

            # /api/rent3_contract/rooms 도 타인에게 contract_in_progress=True
            cr2 = self.client.get("/api/rent3_contract/rooms", headers=pth2).json()["rooms"]
            rc2 = next(x for x in cr2 if x["room_no"] == "906")
            self.assertTrue(rc2["contract_in_progress"])

            # 25시간 지난 미응답 세션은 /listings 조회 시 자동 만료되어 후발임차인도 바로 계약 가능
            from apps.rent_dist._rent3_core import pool as _pool
            old_ts = (datetime.now() - timedelta(hours=25)).isoformat(timespec="seconds")
            cs_path = os.path.join(_pool().pool_dir, "cosign_sessions.json")
            with open(cs_path, encoding="utf-8") as fp:
                cs_doc = json.load(fp)
            for it in cs_doc.get("items", []):
                if it.get("id") == sid:
                    it["called_at"] = old_ts
                    it["updated_at"] = old_ts
            with open(cs_path, "w", encoding="utf-8") as fp:
                json.dump(cs_doc, fp, ensure_ascii=False, indent=2)
            _pool()._cache.pop("cosign_sessions", None)

            l2_after = self.client.get("/api/rent3_tenant/listings", headers=pth2).json()["listings"]
            r2_after = next(x for x in l2_after if x["room_no"] == "906")
            self.assertIsNone(r2_after["active_cosign_session"])
            self.assertFalse(r2_after["contract_in_progress"])
        finally:
            self._cleanup_room_sessions("906")

    def test_07_mutual_1won_account_flow_and_prod_identity_promotion(self):
        """배포 환경(provider=none)에서 미인증 임차인이 계좌 등록·상호 1원 난수 4자리 확인으로 본인인증을 확정하고 체결·진위확인까지 통과한다."""
        from apps.rent_dist._rent3_core import Tenant
        from apps.rent_dist._rent3_core.authz import tenant_token

        lh = self._lessor_headers("chic")
        self._create_vacant_room(lh, "907")
        with mock.patch.dict(os.environ, {"RENT3_FAKE_IDENTITY": "0"}):
            try:
                reg = self.client.post(
                    "/api/rent3/pool/auth/register",
                    json={"role": "prospect", "name": "일원임차인", "phone": "010-9070-9070", "password": "Pw123456!"},
                )
                self.assertEqual(reg.status_code, 200, reg.text)
                tid = reg.json()["user"]["id"]
                th = {"Authorization": f"Bearer {tenant_token(Tenant.require(tid))}"}

                # 1) provider=none 이면 in_contract_verify_only=True, 계약방 호출(/sessions/call) 즉시 허용
                id_info = self.client.get("/api/rent3_contract/identity", headers=th).json()
                self.assertFalse(id_info["identity"]["verified"])
                self.assertTrue(id_info["in_contract_verify_only"])
                self.assertTrue(id_info["bank_1won_available"])

                call = self.client.post(
                    "/api/rent3_contract/sessions/call",
                    headers=th,
                    json={
                        "caller_role": "tenant",
                        "branch": "main",
                        "room_no": "907",
                        "mode": "NEW",
                        "tenant_name": "일원임차인",
                        "tenant_phone": "010-9070-9070",
                        "id_tenant": tid,
                    },
                )
                self.assertEqual(call.status_code, 200, call.text)
                sid = call.json()["session"]["id"]

                self.assertEqual(
                    self.client.post(
                        f"/api/rent3_contract/sessions/{sid}/respond",
                        headers=lh,
                        json={"responder_role": "lessor"},
                    ).status_code,
                    200,
                )

                # 2) 대면 실물 신분증 확인 체크
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/verify-id", headers=lh, json={"role": "lessor", "checked": True}).status_code,
                    200,
                )
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/verify-id", headers=th, json={"role": "tenant", "checked": True}).status_code,
                    200,
                )

                # 3) 수납 계좌(임대인) · 보증금 환불 계좌(임차인) 등록
                r_la = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/bank-account",
                    headers=lh,
                    json={"role": "lessor", "bank_name": "국민은행", "account_no": "123-456-789012"},
                )
                self.assertEqual(r_la.status_code, 200, r_la.text)
                r_ta = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/bank-account",
                    headers=th,
                    json={"role": "tenant", "bank_name": "카카오뱅크", "account_no": "3333-01-9070907"},
                )
                self.assertEqual(r_ta.status_code, 200, r_ta.text)

                # 보안 핵심: 각자 보내야 할 코드만 보이고, 본인이 통장에서 읽어 입력할 코드는 절대 노출되지 않는다!
                s_for_lessor = self.client.get(f"/api/rent3_contract/sessions/{sid}", headers=lh).json()["session"]
                s_for_tenant = self.client.get(f"/api/rent3_contract/sessions/{sid}", headers=th).json()["session"]
                bv_l = s_for_lessor["bank_verify"]
                bv_t = s_for_tenant["bank_verify"]
                self.assertEqual(bv_l["to_lessor_code"], "")
                self.assertEqual(len(bv_l["to_tenant_code"]), 4)
                self.assertEqual(bv_t["to_tenant_code"], "")
                self.assertEqual(len(bv_t["to_lessor_code"]), 4)

                # 4) 등기부 생략·옵션·조건 동의까지 먼저 끝내도, 1원 확인 전에는 서명 차단(400/403)!
                self.assertEqual(
                    self.client.post(
                        f"/api/rent3_contract/sessions/{sid}/registry-preference",
                        headers=th,
                        json={"role": "tenant", "want_check": False, "skip_acknowledged": True},
                    ).status_code,
                    200,
                )
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step2", headers=lh, json={"role": "lessor"}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step2", headers=th, json={"role": "tenant"}).status_code, 200)
                rev = self.client.get(f"/api/rent3_contract/sessions/{sid}", headers=lh).json()["session"]["revision"]
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step3/agree", headers=lh, json={"role": "lessor", "expected_revision": rev}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step3/agree", headers=th, json={"role": "tenant", "expected_revision": rev}).status_code, 200)

                r_block_t = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/step4/sign",
                    headers=th,
                    json={"role": "tenant", "signature": "일원임차인서명", "expected_revision": rev},
                )
                self.assertEqual(r_block_t.status_code, 403)
                r_block_l = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/step4/sign",
                    headers=lh,
                    json={"role": "lessor", "signature": "임대인서명", "expected_revision": rev},
                )
                self.assertEqual(r_block_l.status_code, 400)

                # 5) 예금주 확인 미체크 시 송금 표시 거부(400), 체크 후 양측 1원 송금 표시
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/sent", headers=th, json={"role": "tenant", "holder_name_checked": False}).status_code,
                    400,
                )
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/sent", headers=th, json={"role": "tenant", "holder_name_checked": True}).status_code,
                    200,
                )
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/sent", headers=lh, json={"role": "lessor", "holder_name_checked": True}).status_code,
                    200,
                )

                # 6) 틀린 4자리 코드 거부(400), 재발급 후 올바른 코드 양측 입력 -> 임차인 본인인증(bank_1won) 자동 확정!
                wrong_code = "0000" if bv_t["to_lessor_code"] != "0000" else "9999"
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/confirm", headers=lh, json={"role": "lessor", "code": wrong_code}).status_code,
                    400,
                )
                reiss = self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/reissue", headers=th, json={"role": "tenant"})
                self.assertEqual(reiss.status_code, 200)
                new_to_lessor = reiss.json()["session"]["bank_verify"]["to_lessor_code"]
                self.assertEqual(len(new_to_lessor), 4)

                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/confirm", headers=lh, json={"role": "lessor", "code": new_to_lessor}).status_code,
                    200,
                )
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/confirm", headers=th, json={"role": "tenant", "code": bv_l["to_tenant_code"]}).status_code,
                    200,
                )

                # 임차인 계정이 bank_1won 으로 자동 본인인증 완료됨
                t_after_id = Tenant.require(tid)
                self.assertTrue((t_after_id.identity or {}).get("verified"))
                self.assertEqual((t_after_id.identity or {}).get("provider"), "bank_1won")
                self.assertEqual(t_after_id.account_number, "카카오뱅크 3333-01-9070907")

                # 7) 이제 양측 서명 + 최종 체결 + 진위 확인(INTACT) 모두 통과!
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/step4/sign", headers=lh, json={"role": "lessor", "signature": "임대인서명", "expected_revision": rev}).status_code,
                    200,
                )
                r_ts = self.client.post(f"/api/rent3_contract/sessions/{sid}/step4/sign", headers=th, json={"role": "tenant", "signature": "일원임차인서명", "expected_revision": rev})
                self.assertEqual(r_ts.status_code, 200, r_ts.text)
                r_seal = self.client.post(
                    f"/api/rent3_contract/sessions/{sid}/step5/complete",
                    headers=lh,
                    json={"payment_method": "TRANSFER", "own_account_checked": True},
                )
                self.assertEqual(r_seal.status_code, 200, r_seal.text)
                ct = r_seal.json()["contract"]
                self.assertEqual(ct["lessor_account"], "국민은행 123-456-789012")
                self.assertEqual(ct["tenant_refund_account"], "카카오뱅크 3333-01-9070907")
                self.assertTrue(ct["registry_snapshot"]["bank_verification"]["to_lessor_verified"])
                self.assertTrue(ct["registry_snapshot"]["bank_verification"]["to_tenant_verified"])

                ver = self.client.get(f"/api/rent3_contract/verify?no={ct['id']}&hash={ct['integrity_hash']}")
                self.assertEqual(ver.status_code, 200)
                self.assertEqual(ver.json()["result"], "INTACT")
            finally:
                self._cleanup_room_sessions("907")

    def test_08_bank_1won_mutual_skip_and_ui_flow_cards(self):
        """1원 확인 불가 예외 시 양측 모두 합의해야 생략되며, 프론트엔드 채팅 카드가 ①~⑦ 흐름과 환불 계좌를 렌더링한다."""
        from apps.rent_dist._rent3_core import Tenant
        from apps.rent_dist._rent3_core.authz import tenant_token

        lh = self._lessor_headers("chic")
        self._create_vacant_room(lh, "908")
        with mock.patch.dict(os.environ, {"RENT3_FAKE_IDENTITY": "0"}):
            try:
                reg = self.client.post(
                    "/api/rent3/pool/auth/register",
                    json={"role": "prospect", "name": "생략합의임차", "phone": "010-9080-9080", "password": "Pw123456!"},
                )
                self.assertEqual(reg.status_code, 200, reg.text)
                tid = reg.json()["user"]["id"]
                th = {"Authorization": f"Bearer {tenant_token(Tenant.require(tid))}"}

                sid = self.client.post(
                    "/api/rent3_contract/sessions/call",
                    headers=th,
                    json={
                        "caller_role": "tenant",
                        "branch": "main",
                        "room_no": "908",
                        "mode": "NEW",
                        "tenant_name": "생략합의임차",
                        "tenant_phone": "010-9080-9080",
                        "id_tenant": tid,
                    },
                ).json()["session"]["id"]
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/respond", headers=lh, json={"responder_role": "lessor"}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/verify-id", headers=lh, json={"role": "lessor", "checked": True}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/verify-id", headers=th, json={"role": "tenant", "checked": True}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/registry-preference", headers=th, json={"role": "tenant", "want_check": False, "skip_acknowledged": True}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step2", headers=lh, json={"role": "lessor"}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step2", headers=th, json={"role": "tenant"}).status_code, 200)
                rev = self.client.get(f"/api/rent3_contract/sessions/{sid}", headers=lh).json()["session"]["revision"]
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step3/agree", headers=lh, json={"role": "lessor", "expected_revision": rev}).status_code, 200)
                self.assertEqual(self.client.post(f"/api/rent3_contract/sessions/{sid}/step3/agree", headers=th, json={"role": "tenant", "expected_revision": rev}).status_code, 200)

                # 한쪽만 생략 동의하면 여전히 서명 불가
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/skip", headers=lh, json={"role": "lessor", "agree": True, "reason": "외국인 계좌"}).status_code,
                    200,
                )
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/step4/sign", headers=th, json={"role": "tenant", "signature": "서명", "expected_revision": rev}).status_code,
                    403,
                )

                # 양측 모두 생략 동의하면 대면 신분증 확인과 함께 서명 허용!
                sk2 = self.client.post(f"/api/rent3_contract/sessions/{sid}/bank-verify/skip", headers=th, json={"role": "tenant", "agree": True, "reason": "외국인 계좌"})
                self.assertEqual(sk2.status_code, 200, sk2.text)
                self.assertEqual(sk2.json()["session"]["bank_verify_mode"], "SKIPPED_MUTUAL")
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/step4/sign", headers=lh, json={"role": "lessor", "signature": "임대인서명", "expected_revision": rev}).status_code,
                    200,
                )
                self.assertEqual(
                    self.client.post(f"/api/rent3_contract/sessions/{sid}/step4/sign", headers=th, json={"role": "tenant", "signature": "임차인서명", "expected_revision": rev}).status_code,
                    200,
                )
            finally:
                self._cleanup_room_sessions("908")

        # 프론트엔드 흐름 카드 & 환불 계좌 마크업 확인
        fe = os.path.join(ROOT, "apps", "rent_dist", "rent3_contract", "frontend")
        with open(os.path.join(fe, "chat.js"), encoding="utf-8") as fp:
            chat_js = fp.read()
        with open(os.path.join(fe, "steps.js"), encoding="utf-8") as fp:
            steps_js = fp.read()
        for needle in ("① 대면 · 신분증 확인", "② 계좌번호 등록 (수납·환불용)", "③ 1원 송수금 확인 (난수 4자리)", "④ 등기부등본 확인 (임대인 신분 재확인)", "⑤ 표준계약서 내용 확인", "⑥ 전자서명"):
            self.assertIn(needle, chat_js, needle)
        self.assertIn("보증금 환불 계좌", steps_js)

    def test_09_pool_refuses_empty_overwrite_if_loaded_file_vanishes(self):
        """실행 중인 서버의 Data Pool 파일이 외부(백업 복구 등)에서 사라져도 빈 JSON([])으로 덮어쓰지 않고 안전하게 차단한다."""
        from apps.rent_dist._rent3_core.pool import JsonDataPool
        tmp_dir = tempfile.mkdtemp(prefix="rent3_pool_guard_")
        try:
            p = JsonDataPool(tmp_dir)
            p.ensure_all_files_initialized()
            p.put("users", "lessor", "lessor_x", {"id": "lessor_x", "username": "x"}, action="t")
            users_file = p.file_path("users")
            self.assertTrue(os.path.exists(users_file))

            # 실행 중 외부에서 파일이 삭제된 상황을 재현
            os.remove(users_file)
            with self.assertRaises(RuntimeError):
                p.ensure_all_files_initialized()
            # 빈 파일로 덮어쓰지 않았음을 검증
            self.assertFalse(os.path.exists(users_file))
            with self.assertRaises(RuntimeError):
                p.find("users")
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    def test_10_lessor_room_row_context_menu_markup(self):
        """임대인 호실 목록 각 행 끝의 '⋯' 버튼과 우클릭/터치 컨텍스트 서브메뉴 항목이 올바르게 구성되어 있다."""
        fe = os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend")
        with open(os.path.join(fe, "core.js"), encoding="utf-8") as fp:
            core_js = fp.read()
        with open(os.path.join(fe, "ledger.js"), encoding="utf-8") as fp:
            ledger_js = fp.read()
        for css_cls in (".rl-wrap", ".rl-more", ".rl-ctx-menu", ".rl-ctx-item", ".rl-ctx-item--pink", ".rl-ctx-badge--pink"):
            self.assertIn(css_cls, core_js, css_cls)
        for needle in (
            "function openRoomContextMenu",
            "rl-more",
            "contextmenu",
            "💰 수납내역",
            "📄 계약내용",
            "⚖️ 만기통보",
            "📦 전출정산",
            "🤝 스마트 계약",
            "📜 등기부등본 등재",
            "🔑 도어락 · 주차",
            "rl-ctx-item--pink",
            "openRoomRegistryModal",
            "openRoomDoorlockParkingModal",
            "📲 입주안내 카드",
            "📵 분실폰 해제",
            "💬 임차인과 채팅",
        ):
            self.assertIn(needle, ledger_js, needle)
        # 기존 test_75 금지 문자열 위반 없음
        self.assertNotIn('data-act="pay"', ledger_js)

    def test_11_lessor_registry_iros_links(self):
        """임대인·매물·계약·잔금 등기부/건축물대장 확인 UI가 호실 ⋮ 서브메뉴 모달, 공용 안내 모듈(R3RegistryGuide), 정부24 직링크, 매물 하단 '등기부 확인' 버튼, 잔금 시 비교·서버보관 UI를 모두 포함한다."""
        def rd(*rel):
            with open(os.path.join(ROOT, "apps", "rent_dist", *rel), encoding="utf-8") as fp:
                return fp.read()

        rooms_js = rd("rent3_lessor", "frontend", "rooms.js")
        ledger_js = rd("rent3_lessor", "frontend", "ledger.js")
        for needle in (
            "function irosUrl",
            "https://m.iros.go.kr",
            "https://www.iros.go.kr",
            "function roomAddressForIros",
            "function copyAddressSync",
            "function openRegistryGuideModal",
            "function openLessorRegistryDoc",
            "function openRoomRegistryModal",
            "function openRoomBuildingLedgerModal",
            "R3RegistryGuide",
            "CappBizCD=15000000098",
            "📄 등기부등본 발급 받기",
            "btnFrIros",
        ):
            self.assertIn(needle, rooms_js, needle)
        self.assertIn("L.openRoomRegistryModal", ledger_js)
        self.assertIn("L.openRoomBuildingLedgerModal", ledger_js)

        lm_js = rd("rent3", "frontend", "listing_modal.js")
        listings_js = rd("rent3", "frontend", "listings.js")
        myhome_js = rd("rent3_tenant", "frontend", "myhome.js")
        for needle in ("openRegistryPreview", "임대인이 제시한 등기부등본 원본", "r3LmRegistry", "r3RegLiveSlot", "CappBizCD=15000000098"):
            self.assertIn(needle, lm_js, needle)
        self.assertIn("js-open-registry", listings_js)
        self.assertIn("js-tn-registry", myhome_js)

        c_reg = rd("rent3_contract", "frontend", "registry.js")
        c_chat = rd("rent3_contract", "frontend", "chat.js")
        for needle in (
            "function openIrosGuideModal",
            "function openBalanceRegistryFile",
            "임대인 확인본 (계약 시)",
            "서버 증빙 보관 완료",
            "balViewSaved",
            "PDF로 저장",
        ):
            self.assertIn(needle, c_reg, needle)
        self.assertIn("openIrosGuideModal", c_chat)

        # admin 로그인 시 중간 선택창 없이 바로 총괄 관리인 앱(/rent3_admin/)으로 직행하고, 총괄 관리인 창에서 '통합 Data Pool' 버튼으로 이동한다
        p_idx = rd("rent3", "frontend", "index.html")
        p_auth = rd("rent3", "frontend", "auth.js")
        a_idx = rd("rent3_admin", "frontend", "index.html")
        self.assertNotIn("chkAdminPoolHub", p_idx)
        self.assertNotIn("chkAdminPoolHub", p_auth)
        self.assertNotIn("adminDestChooser", p_idx)
        self.assertNotIn("showAdminDestChooser", p_auth)
        self.assertIn("function finishLoginRedirect", p_auth)
        self.assertIn('id="btnGoDataPool"', a_idx)
        self.assertIn('href="/rent3/pool.html"', a_idx)

    def test_12_registry_lifecycle_listing_preview_and_balance_archive(self):
        """매물 하단 임대인 제시본 공개(민감키 비노출) → 잔금 시 임차인 직접 열람 AI 분석·임대인 확인본 비교·서버 원본 보관을 end-to-end 검증한다."""
        from datetime import datetime
        from apps.rent_dist._rent3_core import Contract, Lessor, Room, balancecheck as bc, registry_ai, roomregistry as rr

        lh = self._lessor_headers("chic")
        # 테스트용 공개 공실 호실 준비
        lsr = Lessor.for_branch("main")
        owner_name = lsr.name if lsr else "김임대"
        room = Room(
            id="room_reg_e2e_912",
            branch="main",
            id_building="bldg_main",
            room_no="912",
            name="912호",
            is_occupied=False,
            is_published=True,
            deposit=5000000,
            monthly_rent=450000,
            maintenance_fee=50000,
        ).save(action="t_e2e")
        fake_clean = _FakeGeminiClient({
            "document_type": "registry",
            "readable": True,
            "issue_number": "1101-2026-912",
            "viewed_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            "property_address": "인천 서해구 석남동 507-34 912호",
            "owners": [{"name": owner_name, "share": "단독"}],
            "mortgages": [],
            "restrictions": [],
            "ownership_transfers": [],
        })
        ct_tmp = None
        sess_tmp = None
        try:
            # 1) 임대인이 등기부등본을 올려 AI 읽기 + 확인 완료
            with mock.patch("apps.rent_dist._rent3_core.registry_ai._client", return_value=fake_clean):
                r_read = self.client.post(
                    f"/api/rent3_lessor/rooms/{room.id}/registry/read",
                    headers=lh,
                    json={"attachment_data_url": TINY_PNG_DATA_URL, "consent": True},
                )
            self.assertEqual(r_read.status_code, 200, r_read.text)
            r_conf = self.client.post(
                f"/api/rent3_lessor/rooms/{room.id}/registry/confirm",
                headers=lh,
                json={"checked_original": True, "all_rooms": False},
            )
            self.assertEqual(r_conf.status_code, 200, r_conf.text)

            # 임대인 전용 미리보기 엔드포인트
            lessor_doc = self.client.get(f"/api/rent3_lessor/rooms/{room.id}/registry/doc", headers=lh)
            self.assertEqual(lessor_doc.status_code, 200)
            self.assertEqual(lessor_doc.headers.get("content-type"), "image/png")

            # 2) 공개 매물 목록 & 임차인 매물 목록에 안전한 lessor_registry_preview 노출(registry_info 원문 비노출)
            ov = self.client.get("/api/rent3/pool/landing").json()
            hit = next((x for x in ov["listings"] if x["id"] == room.id), None)
            self.assertIsNotNone(hit)
            self.assertNotIn("registry_info", hit)
            pv = hit["lessor_registry_preview"]
            self.assertTrue(pv["has_file"])
            self.assertEqual(pv["owner_name"], owner_name)
            self.assertEqual(pv["doc_url"], f"/api/rent3/pool/listings/{room.id}/registry-doc")

            pub_doc = self.client.get(pv["doc_url"])
            self.assertEqual(pub_doc.status_code, 200)
            self.assertEqual(pub_doc.headers.get("x-frame-options"), "SAMEORIGIN")
            self.assertGreater(len(pub_doc.content), 20)

            tn_list = self.client.get("/api/rent3_tenant/listings").json()["listings"]
            thit = next((x for x in tn_list if x["id"] == room.id), None)
            self.assertIsNotNone(thit)
            self.assertNotIn("registry_info", thit)
            self.assertTrue(thit["lessor_registry_preview"]["has_file"])

            # 3) 잔금 처리 시: 임차인이 직접 열람해 올리면 AI 분석 + 임대인 확인본 비교 + 서버에 파일 보관
            ct_tmp = Contract(
                id="ct_reg_e2e_912",
                branch="main",
                id_building="bldg_main",
                id_room=room.id,
                room_no="912",
                lessor_name=owner_name,
                tenant_name="이임차",
                deposit=5000000,
                contract_deposit=500000,
                monthly_rent=450000,
                maintenance_fee=50000,
                keys_released=False,
                registry_snapshot={
                    "owner_name": owner_name,
                    "mortgage_amount": 0,
                    "seizure_or_trust": "없음",
                    "issue_number": "1101-2026-912",
                    "checked_date": datetime.now().strftime("%Y-%m-%d"),
                },
            ).save(action="t_e2e")

            # 변동 케이스(근저당 신규 발생) → 임대인 확인본과 차이 감지 + 파일 보관
            fake_mort = _FakeGeminiClient({
                "document_type": "registry",
                "readable": True,
                "issue_number": "1101-2026-912-BAL",
                "viewed_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "owners": [{"name": owner_name, "share": "단독"}],
                "mortgages": [{"creditor": "신규은행", "amount": 250000000, "cancelled": False}],
                "restrictions": [],
                "ownership_transfers": [],
            })
            with mock.patch("apps.rent_dist._rent3_core.registry_ai._client", return_value=fake_mort):
                res_bad = bc.read(ct_tmp, TINY_PNG_DATA_URL, consent=True)
            self.assertEqual(res_bad["status"], "ok")
            self.assertTrue(res_bad["read"]["lessor_differences"])
            self.assertEqual(res_bad["read"]["lessor_baseline"]["owner_name"], owner_name)
            self.assertTrue(res_bad["read"]["file"].startswith("uploads/balance_registry/"))

            # 정상 케이스 → 변동 없음 + 서버에 실제 파일 존재 + 호실 등기부등본이 임차인 최신본으로 자동 덮어쓰기 + 계약 당사자 다운로드 API 통과
            fake_fresh = _FakeGeminiClient({
                "document_type": "registry",
                "readable": True,
                "issue_number": "1101-2026-912-FRESH",
                "viewed_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
                "property_address": "인천 서해구 석남동 507-34 912호",
                "owners": [{"name": owner_name, "share": "단독"}],
                "mortgages": [],
                "restrictions": [],
                "ownership_transfers": [],
            })
            with mock.patch("apps.rent_dist._rent3_core.registry_ai._client", return_value=fake_fresh):
                res_ok = bc.read(ct_tmp, TINY_PNG_DATA_URL, consent=True)
            self.assertEqual(res_ok["status"], "ok")
            self.assertEqual(res_ok["read"]["differences"], [])
            self.assertEqual(res_ok["read"]["lessor_differences"], [])
            saved_doc = bc.doc_path(Contract.get(ct_tmp.id))
            self.assertIsNotNone(saved_doc)
            self.assertTrue(os.path.isfile(saved_doc[0]))

            br = bc.record(Contract.get(ct_tmp.id), changed=False, checked=True)
            self.assertTrue(br["evidence"]["file"].startswith("uploads/balance_registry/"))
            self.assertTrue(br["evidence"].get("room_registry_updated"))
            # 호실 등기부가 잔금 시 임차인 등재본으로 최신 덮어씌워졌는지 검증
            refreshed_room = Room.get(room.id)
            self.assertTrue(refreshed_room.registry_checked)
            self.assertEqual(refreshed_room.registry_info.get("source"), "tenant_balance")
            self.assertEqual(refreshed_room.registry_info.get("issue_number"), "1101-2026-912-FRESH")
            self.assertEqual(refreshed_room.registry_info.get("updated_from_contract_id"), ct_tmp.id)
            self.assertIsNotNone(rr.doc_path(refreshed_room))

            # 도어락 · 주차 API 검증: 공실은 차량 등록 불가(400), 입주 호실은 차량 번호 저장·해제 가능
            self.assertEqual(
                self.client.post(f"/api/rent3_lessor/rooms/{room.id}/vehicle", headers=lh, json={"car_number": "12가 3456"}).status_code,
                400,
            )
            occ_room = next((x for x in Room.find(branch="main") if x.is_occupied and x.id_tenant), None)
            if occ_room:
                from apps.rent_dist._rent3_core import Tenant
                prev_car = Tenant.get(occ_room.id_tenant).car_number
                try:
                    v_res = self.client.post(f"/api/rent3_lessor/rooms/{occ_room.id}/vehicle", headers=lh, json={"car_number": "34나 5678"})
                    self.assertEqual(v_res.status_code, 200, v_res.text)
                    self.assertEqual(Tenant.get(occ_room.id_tenant).car_number, "34나 5678")
                finally:
                    t_restore = Tenant.get(occ_room.id_tenant)
                    t_restore.car_number = prev_car
                    t_restore.save(action="t_restore")

            from apps.rent_dist._rent3_core import CoSignSession
            sess_tmp = CoSignSession(
                id="sess_reg_e2e_912",
                session_code="E2E912",
                branch="main",
                id_building="bldg_main",
                id_room=room.id,
                room_no="912",
                lessor_name=owner_name,
                status="COMPLETED",
                created_contract_id=ct_tmp.id,
            ).save(action="t_e2e")
            # 비인증 차단(401), 임대인 당사자 조회 허용(200)
            self.assertEqual(
                self.client.get(f"/api/rent3_contract/sessions/{sess_tmp.id}/balance-registry/attachment").status_code,
                401,
            )
            att = self.client.get(
                f"/api/rent3_contract/sessions/{sess_tmp.id}/balance-registry/attachment",
                headers=lh,
            )
            self.assertEqual(att.status_code, 200, att.text)
            self.assertEqual(att.headers.get("x-frame-options"), "SAMEORIGIN")
            self.assertGreater(len(att.content), 20)
        finally:
            if sess_tmp:
                sess_tmp.delete(action="cleanup")
            if ct_tmp:
                ct_live = Contract.get(ct_tmp.id)
                saved = bc.doc_path(ct_live) if ct_live else None
                if saved and os.path.isfile(saved[0]):
                    os.remove(saved[0])
                if ct_live:
                    ct_live.delete(action="cleanup")
            r_live = Room.get(room.id)
            r_doc = rr.doc_path(r_live, allow_pending=True) if r_live else None
            if r_doc and os.path.isfile(r_doc[0]):
                os.remove(r_doc[0])
            if r_live:
                r_live.delete(action="cleanup")

    def test_13_prospect_listing_card_and_visit_chat_to_smart_contract_flow(self):
        """비로그인 매물 카드 정리(풀 옵션·엘리베이터 설치·초역세권, 입주예정일 포맷, 클릭 가능한 등기클린) 및
        스마트 계약 → 로그인 → 1:1 방문 협의 채팅 → 임대인 알림 확인 → 채팅 협의 → 대면 → 스마트 계약 개시 전체 흐름을 검증한다."""
        def rd(*rel):
            with open(os.path.join(ROOT, "apps", "rent_dist", *rel), encoding="utf-8") as fp:
                return fp.read()

        listings_js = rd("rent3", "frontend", "listings.js")
        for needle in (
            "function formatMoveInBadge",
            "입주예정일 : ",
            "function listingHighlightTags",
            '"풀 옵션"',
            '"엘리베이터 설치"',
            '"초역세권"',
            'class="or-pill or-pill--navy js-open-registry"',
            "🛡️ 등기클린",
            "P.navigateToCoSignOrLogin(l.branch, l.room_no)",
            "isLoggedIn && l.lessor_name",
        ):
            self.assertIn(needle, listings_js, needle)
        self.assertNotIn("만기전출 사전공개", listings_js)

        c_home = rd("rent3_contract", "frontend", "home.js")
        c_chat = rd("rent3_contract", "frontend", "chat.js")
        l_ledger = rd("rent3_lessor", "frontend", "ledger.js")
        for needle in ("dlgFirstMsg", "1:1 방문 협의"):
            self.assertIn(needle, c_home, needle)
        for needle in ("js-cg-respond-now", "wsBtnRespondNow", "대면 완료 · 스마트 계약 개시"):
            self.assertIn(needle, c_chat, needle)
        self.assertIn("예비 임차인 1:1 방문 협의 · 스마트 계약 요청", l_ledger)

        # 백엔드 E2E: 예비 임차인 채팅 개시(CALLING) → 임대인 알림(호출 + 채팅) → 양측 방문 협의 채팅 → 대면 후 스마트 계약 개시(CONNECTED)
        lh = self._lessor_headers("chic")
        room_id = self._create_vacant_room(lh, "913")
        from apps.rent_dist._rent3_core import Room, Tenant
        from apps.rent_dist._rent3_core.authz import tenant_token
        t_pro = Tenant(
            id="t_visit_chat_913",
            branch="main",
            name="박방문",
            phone="010-7777-0913",
            status="PROSPECT",
            identity={"verified": True, "provider": "fake", "name": "박방문", "phone": "010-7777-0913"},
        ).save(action="t_e2e")
        th = {"Authorization": f"Bearer {tenant_token(t_pro)}"}
        sid = None
        try:
            call_r = self.client.post(
                "/api/rent3_contract/sessions/call",
                headers=th,
                json={
                    "caller_role": "tenant",
                    "branch": "main",
                    "room_no": "913",
                    "mode": "NEW",
                    "tenant_name": "박방문",
                    "tenant_phone": "010-7777-0913",
                    "id_tenant": t_pro.id,
                },
            )
            self.assertEqual(call_r.status_code, 200, call_r.text)
            sid = call_r.json()["session"]["id"]
            self.assertEqual(call_r.json()["session"]["call_status"], "CALLING")

            # CALLING 상태에서 임차인이 1:1 방문 협의 첫 메시지 전송
            m1 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/messages",
                headers=th,
                json={"kind": "question", "body": "안녕하세요! 내일 오후 3시에 방문 가능할까요?"},
            )
            self.assertEqual(m1.status_code, 200, m1.text)

            # 임대인 알림에 방문 협의 요청 + 안 읽은 채팅 모두 표시
            nf = self.client.get("/api/rent3_lessor/notifications?branch=main", headers=lh).json()
            kinds = [it["kind"] for it in nf.get("items", [])]
            self.assertIn(f"contract_call:{sid}", kinds)
            self.assertIn(f"contract_chat:{sid}", kinds)

            # 임대인도 CALLING 상태에서 채팅으로 방문 협의 응답 가능
            m2 = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/messages",
                headers=lh,
                json={"kind": "question", "body": "네, 내일 오후 3시에 913호 앞에서 뵙겠습니다!"},
            )
            self.assertEqual(m2.status_code, 200, m2.text)

            # 현장 대면 완료 후 임대인이 응답 → 스마트 계약 개시(CONNECTED, Step 1)
            resp = self.client.post(
                f"/api/rent3_contract/sessions/{sid}/respond",
                headers=lh,
                json={"responder_role": "lessor"},
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(resp.json()["session"]["call_status"], "CONNECTED")
            self.assertEqual(resp.json()["session"]["current_step"], 1)
        finally:
            self._cleanup_room_sessions("913")
            t_live = Tenant.get(t_pro.id)
            if t_live:
                t_live.delete(action="cleanup")
            r_live = Room.get(room_id)
            if r_live:
                r_live.delete(action="cleanup")

    def test_14_backup_restore_live_api_and_sync_tool(self):
        """관리인 전용 운영 백업 복원 API(POST /api/rent3_admin/backups/restore)와 로컬 동기화 도구(.bat / rent3_sync_tool)를 검증한다."""
        import io
        import tarfile
        from datetime import datetime
        from apps.rent_dist._rent3_core import Room, backup as bk
        from apps.rent_dist._rent3_core.authz import issue_claims_token
        import scripts.rent3_sync_tool as sync_tool

        admin_h = {"Authorization": f"Bearer {issue_claims_token('admin', 'admin', 'all', extra={'mfa': 1})}"}
        lh = self._lessor_headers("chic")

        # 1) 현재 상태의 정상 백업을 생성(다운로드 대상 시뮬레이션)
        snap = bk.create()
        snap_path = bk.path_for(snap["name"])
        with open(snap_path, "rb") as fp:
            valid_tar_bytes = fp.read()

        # 2) 권한·확인·무결성 차단 검증
        r_unauth = self.client.post(
            "/api/rent3_admin/backups/restore",
            data={"confirm": "true"},
            files={"file": ("rent3_backup_20261130_06-00.tar.gz", valid_tar_bytes, "application/gzip")},
        )
        self.assertEqual(r_unauth.status_code, 401)

        r_forbid = self.client.post(
            "/api/rent3_admin/backups/restore",
            headers=lh,
            data={"confirm": "true"},
            files={"file": ("rent3_backup_20261130_06-00.tar.gz", valid_tar_bytes, "application/gzip")},
        )
        self.assertIn(r_forbid.status_code, (401, 403))

        r_noconfirm = self.client.post(
            "/api/rent3_admin/backups/restore",
            headers=admin_h,
            data={"confirm": "false"},
            files={"file": ("rent3_backup_20261130_06-00.tar.gz", valid_tar_bytes, "application/gzip")},
        )
        self.assertEqual(r_noconfirm.status_code, 400)

        r_badtar = self.client.post(
            "/api/rent3_admin/backups/restore",
            headers=admin_h,
            data={"confirm": "true"},
            files={"file": ("broken.tar.gz", b"not-a-gzip-archive", "application/gzip")},
        )
        self.assertEqual(r_badtar.status_code, 400)

        # Rent3 핵심 JSON 이 없는 임의 tar.gz 도 거부
        buf = io.BytesIO()
        with tarfile.open(fileobj=buf, mode="w:gz") as tf:
            ti = tarfile.TarInfo(name="random.txt")
            ti.size = 5
            tf.addfile(ti, io.BytesIO(b"hello"))
        r_nonpool = self.client.post(
            "/api/rent3_admin/backups/restore",
            headers=admin_h,
            data={"confirm": "true"},
            files={"file": ("random.tar.gz", buf.getvalue(), "application/gzip")},
        )
        self.assertEqual(r_nonpool.status_code, 400)

        # 3) 복원 전 임시 호실(914)을 추가한 뒤, 이전 스냅샷으로 복원하면 914호가 사라지고 복원 직전 안전 백업이 남는다
        tmp_room_id = self._create_vacant_room(lh, "914")
        self.assertIsNotNone(Room.get(tmp_room_id))

        r_ok = self.client.post(
            "/api/rent3_admin/backups/restore",
            headers=admin_h,
            data={"confirm": "true"},
            files={"file": ("rent3_backup_20261130_06-00.tar.gz", valid_tar_bytes, "application/gzip")},
        )
        self.assertEqual(r_ok.status_code, 200, r_ok.text)
        body = r_ok.json()
        self.assertTrue(body["success"])
        self.assertTrue(body["pre_backup"].startswith("rent3_pool_"))
        self.assertIsNone(Room.get(tmp_room_id))  # 스냅샷 시점으로 깔끔히 복원됨
        # 복원 후에도 빈 파일 덮어쓰기 가드 오류 없이 정상 조회·쓰기 가능
        self.assertGreater(len(Room.all()), 0)
        self.assertTrue(os.path.isfile(bk.path_for(body["pre_backup"])))

        # 4) rent3_sync_tool 파일명 규칙(rent3_backup_YYYYMMDD_HH-MM.tar.gz, 충돌 시 초 추가) & 로컬 백업·검색 검증
        dl_tmp = tempfile.mkdtemp(prefix="rent3_dl_test_")
        try:
            dt = datetime(2026, 11, 30, 6, 0, 25)
            p1 = sync_tool.make_backup_filename(dl_tmp, now=dt)
            self.assertEqual(os.path.basename(p1), "rent3_backup_20261130_06-00.tar.gz")
            res_pack = sync_tool.pack_local_pool(self._tmp, p1)
            self.assertTrue(res_pack["verify"]["ok"])
            self.assertGreater(res_pack["counts"].get("rooms", 0), 0)

            # 같은 분에 두 번째 백업하면 기존 파일 덮어쓰지 않고 초(-25)를 붙인다
            p2 = sync_tool.make_backup_filename(dl_tmp, now=dt)
            self.assertEqual(os.path.basename(p2), "rent3_backup_20261130_06-00-25.tar.gz")
            with open(p2, "wb") as fp:
                fp.write(valid_tar_bytes)
            found = sync_tool.find_download_backups(dl_tmp)
            self.assertEqual(len(found), 2)
        finally:
            shutil.rmtree(dl_tmp, ignore_errors=True)

        # 5) 3개 .bat 런처 파일 존재 + 간소화된 관리자 백업 UI(백업하기 + ... 서브메뉴) 및 이름별 복원·삭제·원격 Coolify 복원 API 검증
        for bat in ("1_백업_다운로드.bat", "2_Coolify에_복원.bat", "3_로컬8080에_복원.bat"):
            self.assertTrue(os.path.isfile(os.path.join(ROOT, bat)), f"누락된 배치 파일: {bat}")
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_admin", "frontend", "ops.js"), encoding="utf-8") as fp:
            admin_ops_js = fp.read()
        for needle in (
            "💾 백업하기",
            "📂 파일 복원",
            "btnBkUploadRestore",
            "openUploadFileRestoreModal",
            "RENT3_BACKUP_KEY",
            "data-bk-more",
            "☁️ 복원 - Coolify 서버",
            "🧪 복원 - Test용 서버 (로컬 8080)",
            "🗑️ 삭제",
            "restore-coolify",
            "openBackupMenu",
        ):
            self.assertIn(needle, admin_ops_js, needle)

        # 5-b) 전용 백업 키(RENT3_BACKUP_KEY) 접근 통제: 16자 이상 일치 시 백업 4종만 통과(X-Rent3-Backup-Key + Authorization: BackupKey), 불일치·미적용·짧은 키·일반 관리인 API(/overview)는 차단
        test_bkey = "rent3_sync_secret_key_0123456789"
        with mock.patch.dict(os.environ, {"RENT3_BACKUP_KEY": ""}):
            unset_r = self.client.get("/api/rent3_admin/backups", headers={"X-Rent3-Backup-Key": test_bkey})
            self.assertEqual(unset_r.status_code, 401)
            self.assertIn("적용되지 않았습니다", unset_r.json().get("message", ""))
        with mock.patch.dict(os.environ, {"RENT3_BACKUP_KEY": test_bkey}):
            wrong_r = self.client.get("/api/rent3_admin/backups", headers={"X-Rent3-Backup-Key": "wrong_key_0123456789"})
            self.assertEqual(wrong_r.status_code, 401)
            self.assertIn("일치하지 않습니다", wrong_r.json().get("message", ""))
            bk_key_r = self.client.get("/api/rent3_admin/backups", headers={"X-Rent3-Backup-Key": test_bkey})
            self.assertEqual(bk_key_r.status_code, 200, bk_key_r.text)
            self.assertTrue(bk_key_r.json().get("server_backup_key_configured"))
            # 표준 Authorization: BackupKey 헤더 단독 전송도 프록시 무관하게 통과
            auth_bk_r = self.client.get("/api/rent3_admin/backups", headers={"Authorization": f"BackupKey {test_bkey}"})
            self.assertEqual(auth_bk_r.status_code, 200, auth_bk_r.text)
            self.assertEqual(self.client.get("/api/rent3_admin/overview", headers={"X-Rent3-Backup-Key": test_bkey}).status_code, 401)
            self.assertEqual(self.client.get("/api/rent3_admin/overview", headers={"Authorization": f"BackupKey {test_bkey}"}).status_code, 401)
            run_key_r = self.client.post("/api/rent3_admin/backups/run", headers={"X-Rent3-Backup-Key": test_bkey}, json={})
            self.assertEqual(run_key_r.status_code, 200, run_key_r.text)
            dl_key_r = self.client.get(
                f"/api/rent3_admin/backups/{run_key_r.json()['backup']['name']}/download",
                headers={"Authorization": f"BackupKey {test_bkey}"},
            )
            self.assertEqual(dl_key_r.status_code, 200)
            up_key_r = self.client.post(
                "/api/rent3_admin/backups/restore",
                headers={"X-Rent3-Backup-Key": test_bkey},
                data={"confirm": "true", "create_pre_backup": "false"},
                files={"file": ("rent3_backup_20261130_06-00.tar.gz", valid_tar_bytes, "application/gzip")},
            )
            self.assertEqual(up_key_r.status_code, 200, up_key_r.text)
            self.assertEqual(up_key_r.json()["pre_backup"], "")
        with mock.patch.dict(os.environ, {"RENT3_BACKUP_KEY": "short123"}):
            self.assertEqual(self.client.get("/api/rent3_admin/backups", headers={"X-Rent3-Backup-Key": "short123"}).status_code, 401)

        # 5-c) 백업 목록은 파일명이 아니라 실제 생성 시각(mtime) 최신순으로 맨 위에 올라온다(UTC 파일명 혼동 방지)
        bdir_sort = tempfile.mkdtemp(prefix="rent3_bk_sort_")
        try:
            with mock.patch.dict(os.environ, {"RENT3_BACKUP_DIR": bdir_sort}):
                older = os.path.join(bdir_sort, "rent3_pool_20261129_073933.tar.gz")
                newer = os.path.join(bdir_sort, "rent3_pool_20261129_015527.tar.gz")
                with open(older, "wb") as fp:
                    fp.write(b"old")
                os.utime(older, (1700000000, 1700000000))
                with open(newer, "wb") as fp:
                    fp.write(b"new")
                os.utime(newer, (1700003600, 1700003600))
                listed = bk.list_backups()
                self.assertEqual([x["name"] for x in listed], ["rent3_pool_20261129_015527.tar.gz", "rent3_pool_20261129_073933.tar.gz"])
        finally:
            shutil.rmtree(bdir_sort, ignore_errors=True)

        # 6) 서버 보관 백업 목록 조회(is_local · pool_folder 메타) · 이름 지정 복원 · 삭제 · 원격 Coolify 복원 가드 검증
        meta_r = self.client.get("/api/rent3_admin/backups", headers=admin_h)
        self.assertEqual(meta_r.status_code, 200, meta_r.text)
        self.assertIn("is_local", meta_r.json())
        self.assertIn("default_coolify_url", meta_r.json())
        self.assertTrue(meta_r.json().get("pool_folder"))
        with open(os.path.join(ROOT, "run.bat"), encoding="utf-8") as fp:
            self.assertIn("run_coolify_backup.ps1", fp.read())

        # 이름 지정 복원(confirm=false 차단 → confirm=true 성공)
        r_by_name_no = self.client.post(
            f"/api/rent3_admin/backups/{snap['name']}/restore",
            headers=admin_h,
            json={"confirm": False},
        )
        self.assertEqual(r_by_name_no.status_code, 400)

        tmp_room_id2 = self._create_vacant_room(lh, "915")
        self.assertIsNotNone(Room.get(tmp_room_id2))
        before_cnt = len(bk.list_backups())
        # 로컬 테스트 서버 기본 동작(create_pre_backup=False): 새 백업 파일을 만들지 않고 바로 복원 + last_restored_backup 기록
        r_by_name_local = self.client.post(
            f"/api/rent3_admin/backups/{snap['name']}/restore",
            headers=admin_h,
            json={"confirm": True},
        )
        self.assertEqual(r_by_name_local.status_code, 200, r_by_name_local.text)
        self.assertIsNone(Room.get(tmp_room_id2))
        self.assertEqual(r_by_name_local.json()["pre_backup"], "")
        self.assertEqual(len(bk.list_backups()), before_cnt)
        self.assertEqual(self.client.get("/api/rent3_admin/backups", headers=admin_h).json()["last_restored_backup"], snap["name"])

        # create_pre_backup=True 지정 시(운영 서버 기본): 복원 직전 안전 백업도 함께 생성
        r_by_name_ok = self.client.post(
            f"/api/rent3_admin/backups/{snap['name']}/restore",
            headers=admin_h,
            json={"confirm": True, "create_pre_backup": True},
        )
        self.assertEqual(r_by_name_ok.status_code, 200, r_by_name_ok.text)
        self.assertTrue(r_by_name_ok.json()["pre_backup"].startswith("rent3_pool_"))

        # 원격 Coolify 복원: 프록시 헤더(비로컬) 차단(403), 로컬에서 목킹 호출 성공
        r_remote_block = self.client.post(
            f"/api/rent3_admin/backups/{snap['name']}/restore-coolify",
            headers={**admin_h, "X-Forwarded-For": "203.0.113.10"},
            json={"confirm": True, "password": "pw"},
        )
        self.assertEqual(r_remote_block.status_code, 403)

        with mock.patch.object(
            bk,
            "push_restore_to_remote",
            return_value={
                "mfa_required": False,
                "target_url": "https://saas.34.31.10.12.sslip.io",
                "restored_name": snap["name"],
                "pre_backup": "rent3_pool_20261129_063000.tar.gz",
                "collections": {"rooms": 5},
                "files": 10,
                "message": "원격 복원 완료",
            },
        ) as m_push:
            r_remote_ok = self.client.post(
                f"/api/rent3_admin/backups/{snap['name']}/restore-coolify",
                headers=admin_h,
                json={"confirm": True, "target_url": "https://saas.34.31.10.12.sslip.io", "admin_id": "admin", "password": "secret"},
            )
            self.assertEqual(r_remote_ok.status_code, 200, r_remote_ok.text)
            self.assertEqual(r_remote_ok.json()["pre_backup"], "rent3_pool_20261129_063000.tar.gz")
            m_push.assert_called_once()

        # 로컬에서 Coolify 현재 상태 백업 가져오기(/backups/pull-coolify): 비로컬 차단(403), 로컬 목킹 성공
        r_pull_block = self.client.post(
            "/api/rent3_admin/backups/pull-coolify",
            headers={**admin_h, "X-Forwarded-For": "203.0.113.10"},
            json={"password": "pw"},
        )
        self.assertEqual(r_pull_block.status_code, 403)
        with mock.patch.object(
            bk,
            "pull_backup_from_remote",
            return_value={
                "mfa_required": False,
                "target_url": "https://saas.34.31.10.12.sslip.io",
                "backup": {"name": snap["name"], "size": 1024, "created_at": "2026-11-29T07:35:00"},
                "verify": {"ok": True, "files": 10, "problems": []},
                "message": "Coolify 현재 상태를 백업했습니다.",
            },
        ) as m_pull:
            r_pull_ok = self.client.post(
                "/api/rent3_admin/backups/pull-coolify",
                headers=admin_h,
                json={"password": "secret", "save_creds": False},
            )
            self.assertEqual(r_pull_ok.status_code, 200, r_pull_ok.text)
            self.assertEqual(r_pull_ok.json()["backup"]["name"], snap["name"])
            m_pull.assert_called_once()

        # 백업 삭제(경로 조작 차단 + DELETE 및 POST /delete 양쪽 정상 삭제)
        r_del_bad = self.client.delete("/api/rent3_admin/backups/bad_name.tar.gz", headers=admin_h)
        self.assertEqual(r_del_bad.status_code, 400)
        pre_name = r_by_name_ok.json()["pre_backup"]
        r_del_ok = self.client.post(f"/api/rent3_admin/backups/{pre_name}/delete", headers=admin_h, json={})
        self.assertEqual(r_del_ok.status_code, 200, r_del_ok.text)
        self.assertEqual(r_del_ok.json()["deleted"], pre_name)
        with self.assertRaises(FileNotFoundError):
            bk.path_for(pre_name)

    def test_15_session_guard_auto_logout_and_portal_login_redirect(self):
        """보호된 Rent3 앱 진입 시 토큰이 없거나 401 만료이면 수동 로그아웃 없이 자동 로그아웃 후 포털 로그인(/rent3/?logout=1&login=1)으로 이동한다."""
        def rd(*parts):
            with open(os.path.join(ROOT, *parts), encoding="utf-8") as fp:
                return fp.read()

        guard = rd("shared_ui", "rent3_session_guard.js")
        for needle in (
            "isProtectedWorkspace",
            "guardInitialEntry",
            "/api/rent3/pool/auth/logout",
            "logout=1&login=1",
            "r.status >= 400",
            "qk|invite",
        ):
            self.assertIn(needle, guard, needle)
        self.assertNotIn("if (!hadLogin) return;", guard)

        portal_app = rd("apps", "rent_dist", "rent3", "frontend", "app.js")
        for needle in (
            "isAutoRelogin",
            "로그인이 만료되어 자동 로그아웃되었습니다",
            "로그인이 필요합니다. 포털에서 다시 로그인해 주세요.",
        ):
            self.assertIn(needle, portal_app, needle)

        pool_html = rd("apps", "rent_dist", "rent3", "frontend", "pool.html")
        self.assertIn("/shared/ui/rent3_session_guard.js", pool_html)
        self.assertIn('href="/rent3_admin/"', pool_html)
        for gone in ('href="/rent3_lessor/"', 'href="/rent3_tenant/"', 'href="/rent3_contract/"', 'id="eventList"', 'id="aiQueryCard"'):
            self.assertNotIn(gone, pool_html, gone)

        hb_js = rd("apps", "rent_dist", "rent3", "frontend", "hamburger.js")
        for needle in ("r3-hdr-logout", "r3-hdr-actions", "data-r3-moved-out", "/rent3/?logout=1"):
            self.assertIn(needle, hb_js, needle)

    def test_16_admin_readonly_ai_pool_query_auth_and_results(self):
        """관리인(/api/rent3_admin/pool-ai-query) 및 임대인(/api/rent3_lessor/ai-query) 읽기 전용 AI 자연어 조회의 권한·지점 격리·UI 배치를 검증한다."""
        from urllib.parse import quote
        from apps.rent_dist._rent3_core import Pay
        from apps.rent_dist._rent3_core.authz import issue_claims_token

        admin_h = {"Authorization": f"Bearer {issue_claims_token('admin', 'admin', 'all', extra={'mfa': 1})}"}
        lh = self._lessor_headers("chic")
        sunho_h = self._lessor_headers("sunho")

        # 1) 관리인 AI 조회: 비로그인(401)·임대인(401/403) 접근 차단
        self.assertEqual(
            self.client.post("/api/rent3_admin/pool-ai-query", json={"question": "최근 수납 5건", "use_ai": False}).status_code,
            401,
        )
        self.assertIn(
            self.client.post("/api/rent3_admin/pool-ai-query", headers=lh, json={"question": "최근 수납 5건", "use_ai": False}).status_code,
            (401, 403),
        )

        # 2) 특정 날짜·이름 수납 조회 & 읽기 전용(건수 불변) 검증
        pays_before = Pay.find(include_voided=True)
        p_sample = next(p for p in pays_before if p.status != "VOIDED" and p.payer_name and p.branch == "main")
        q_str = f"{p_sample.paid_date[:10].replace('-', '.')} {p_sample.payer_name} 수납내역 찾아줘"
        r_pay = self.client.post(
            "/api/rent3_admin/pool-ai-query",
            headers=admin_h,
            json={"question": q_str, "use_ai": False},
        )
        self.assertEqual(r_pay.status_code, 200, r_pay.text)
        body = r_pay.json()
        self.assertTrue(body["read_only"])
        self.assertGreaterEqual(body["total"], 1)
        self.assertTrue(any(p_sample.payer_name in str(row.get("입금자", "")) for row in body["rows"]))
        self.assertEqual(len(Pay.find(include_voided=True)), len(pays_before))
        # 민감 필드(비밀번호/도어락/계좌) 절대 미포함
        raw_txt = r_pay.text
        for secret_k in ("password", "pin_hash", "doorlock_pwd", "lessor_account"):
            self.assertNotIn(secret_k, raw_txt)

        # 3) 임대인 AI 조회(/api/rent3_lessor/ai-query): 비로그인 401, 타 지점 403, 본인 지점만 격리 조회
        self.assertEqual(
            self.client.get(f"/api/rent3_lessor/ai-query?branch=main&q={quote('최근 수납 5건')}&use_ai=false").status_code,
            401,
        )
        self.assertEqual(
            self.client.get(f"/api/rent3_lessor/ai-query?branch=sunho&q={quote('최근 수납 5건')}&use_ai=false", headers=lh).status_code,
            403,
        )
        # chic(main)이 질문 텍스트에 타 지점 건물명을 적더라도 main 데이터만 조회한다
        r_lsr_cross = self.client.get(
            f"/api/rent3_lessor/ai-query?branch=main&q={quote('선호아트빌 수납내역')}&use_ai=false",
            headers=lh,
        )
        self.assertEqual(r_lsr_cross.status_code, 200, r_lsr_cross.text)
        self.assertTrue(r_lsr_cross.json()["read_only"])
        self.assertEqual(r_lsr_cross.json()["branch"], "main")
        for row in r_lsr_cross.json().get("rows") or []:
            self.assertNotIn("선호", str(row.get("건물", "")))

        r_lsr_ok = self.client.get(
            f"/api/rent3_lessor/ai-query?branch=main&q={quote(q_str)}&use_ai=false",
            headers=lh,
        )
        self.assertEqual(r_lsr_ok.status_code, 200, r_lsr_ok.text)
        self.assertGreaterEqual(r_lsr_ok.json()["total"], 1)
        self.assertEqual(
            self.client.get(f"/api/rent3_lessor/ai-query?branch=sunho&q={quote('공실 현황')}&use_ai=false", headers=sunho_h).status_code,
            200,
        )

        # 3-1) 월별 수납 목표액 조회: 11월·12월 모두 대시보드 monthly_target 원장 집계와 1원 단위 일치
        from apps.rent_dist._rent3_core.models import date_today
        cur_y = date_today().year
        for mo in (11, 12):
            ym = f"{cur_y:04d}-{mo:02d}"
            dash_m = self.client.get(f"/api/rent3_lessor/dashboard?branch=main&up_to_ym={ym}", headers=lh)
            self.assertEqual(dash_m.status_code, 200, dash_m.text)
            expected_target = int(dash_m.json()["monthly_target"])
            r_tgt = self.client.get(
                f"/api/rent3_lessor/ai-query?branch=main&q={quote(f'{mo}월 수납 목표액은?')}&use_ai=false",
                headers=lh,
            )
            self.assertEqual(r_tgt.status_code, 200, r_tgt.text)
            tgt_body = r_tgt.json()
            self.assertEqual(tgt_body["parsed"]["intent"], "monthly_target")
            self.assertEqual(tgt_body["parsed"]["ym"], ym)
            self.assertGreater(expected_target, 0)
            self.assertIn(f"{expected_target:,}원", tgt_body["answer"])
            self.assertNotIn("수납 내역이 없습니다", tgt_body["answer"])

        # 4) 관리인 앱(상단 버튼+모달+단일 감사 스트림) & 임대인 앱(자연어 음성입력·풀다운·메뉴 이동·호실 접기) UI 확인
        with open(os.path.join(ROOT, "shared_ui", "r3_modal.js"), encoding="utf-8") as fp:
            modal_js = fp.read()
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_admin", "frontend", "index.html"), encoding="utf-8") as fp:
            a_idx = fp.read()
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_admin", "frontend", "ops.js"), encoding="utf-8") as fp:
            ops_js = fp.read()
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3_lessor", "frontend", "ledger.js"), encoding="utf-8") as fp:
            ledger_js = fp.read()
        for needle in ("bindVoiceInput", "webkitSpeechRecognition", "r3-mic-btn"):
            self.assertIn(needle, modal_js, needle)
        self.assertIn('id="btnAdminAiQuery"', a_idx)
        for needle in (
            "openAdminAiQueryModal",
            "/pool-ai-query",
            "_events.jsonl",
            'id="btnAdmModalAiMic"',
            'id="admModalAiQuickSelect"',
            "tryAdminMenuCommand",
            "R3.bindVoiceInput",
        ):
            self.assertIn(needle, ops_js, needle)
        for needle in (
            'id="bankSmsGo"',
            'id="lessorAiCard"',
            'id="lsrAiQ"',
            'id="btnLsrAiMic"',
            'id="lsrAiQuickSelect"',
            'value="nav:rooms"',
            'value="nav:messages"',
            'value="nav:support"',
            "tryLessorMenuCommand",
            "navigateLessorMenu",
            'id="roomListFold"',
            "showSmsResultModal",
            'id="btnSmsResClose"',
            "/ai-query?branch=",
        ):
            self.assertIn(needle, ledger_js, needle)
        self.assertLess(ledger_js.index('id="bankSmsGo"'), ledger_js.index('id="lessorAiCard"'))
        self.assertLess(ledger_js.index('id="lessorAiCard"'), ledger_js.index('id="roomListFold"'))

    def test_17_web_push_vapid_encryption_subscription_and_triggers(self):
        """RFC 8291/8292 웹 푸시 암호화·VAPID 서명·구독 API 및 계약 요청/입금 이체 알림/1:1 채팅 푸시 트리거를 검증한다."""
        import base64
        import json
        import os
        import struct
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.hazmat.primitives.kdf.hkdf import HKDF
        from apps.rent_dist._rent3_core import Room, Tenant, webpush
        from apps.rent_dist._rent3_core.authz import tenant_token

        def b64u(b: bytes) -> str:
            return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")

        # 1) RFC 8291 aes128gcm 암복호화 라운드트립 검증
        ua_priv = ec.generate_private_key(ec.SECP256R1())
        ua_pub_bytes = ua_priv.public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
        ua_auth = os.urandom(16)
        raw_msg = json.dumps({"title": "🏠 403호 계약 요청", "body": "테스트", "url": "/rent3_contract/"}, ensure_ascii=False).encode("utf-8")
        enc = webpush.encrypt_payload(raw_msg, b64u(ua_pub_bytes), b64u(ua_auth))

        salt = enc[:16]
        rs = struct.unpack("!I", enc[16:20])[0]
        idlen = enc[20]
        as_pub_bytes = enc[21 : 21 + idlen]
        ciphertext = enc[21 + idlen :]
        self.assertEqual(rs, 4096)
        self.assertEqual(idlen, 65)

        as_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub_bytes)
        shared = ua_priv.exchange(ec.ECDH(), as_pub)
        ikm = HKDF(algorithm=hashes.SHA256(), length=32, salt=ua_auth, info=b"WebPush: info\x00" + ua_pub_bytes + as_pub_bytes).derive(shared)
        cek = HKDF(algorithm=hashes.SHA256(), length=16, salt=salt, info=b"Content-Encoding: aes128gcm\x00").derive(ikm)
        nonce = HKDF(algorithm=hashes.SHA256(), length=12, salt=salt, info=b"Content-Encoding: nonce\x00").derive(ikm)
        decrypted = AESGCM(cek).decrypt(nonce, ciphertext, None)
        self.assertTrue(decrypted.endswith(b"\x02"))
        self.assertEqual(json.loads(decrypted[:-1].decode("utf-8"))["title"], "🏠 403호 계약 요청")

        # 2) VAPID 공개키 & 구독/상태/해지 API
        lh = self._lessor_headers("chic")
        r_key = self.client.get("/api/rent3/pool/push/vapid-public-key")
        self.assertEqual(r_key.status_code, 200, r_key.text)
        self.assertTrue(len(r_key.json()["public_key"]) >= 80)

        ep_lessor = "https://fcm.googleapis.com/fcm/send/test-lessor-endpoint"
        r_sub = self.client.post(
            "/api/rent3/pool/push/subscribe",
            headers=lh,
            json={"endpoint": ep_lessor, "keys": {"p256dh": b64u(ua_pub_bytes), "auth": b64u(ua_auth)}},
        )
        self.assertEqual(r_sub.status_code, 200, r_sub.text)

        r_st = self.client.get("/api/rent3/pool/push/status", headers=lh)
        self.assertEqual(r_st.status_code, 200, r_st.text)
        self.assertGreaterEqual(r_st.json()["subscribed_count"], 1)

        # 3) 발송 트리거 검증 (입금 이체 알림 + 1:1 채팅)
        captured = []
        old_sender = webpush._HTTP_SENDER
        def fake_sender(endpoint, body, headers):
            captured.append((endpoint, body, headers))
            return 201

        try:
            webpush._HTTP_SENDER = fake_sender
            # 동기 발송 테스트
            sent = webpush.notify_lessor("main", title="🏠 403호 계약 요청", body="홍길동님 계약 요청", url="/rent3_contract/", sync=True)
            self.assertGreaterEqual(sent, 1)
            self.assertEqual(captured[-1][0], ep_lessor)
            self.assertTrue(captured[-1][2]["Authorization"].startswith("vapid t="))

            # 실제 엔드포인트 트리거 (임차인 입금 이체 알림 & 1:1 채팅)
            t = next(x for x in Tenant.find(branch="main") if x.room_no)
            th = {"Authorization": f"Bearer {tenant_token(t)}"}
            before_n = len(captured)
            r_tn = self.client.post(f"/api/rent3_tenant/myhome/{t.id}/transfer-notice", headers=th, json={"amount": 440000, "memo": "월세"})
            self.assertEqual(r_tn.status_code, 200, r_tn.text)
            r_cm = self.client.post(f"/api/rent3_tenant/myhome/{t.id}/messages", headers=th, json={"body": "안녕하세요 문의드립니다"})
            self.assertEqual(r_cm.status_code, 200, r_cm.text)
            # 데몬 스레드 완료 잠시 대기
            import time as _t
            for _ in range(20):
                if len(captured) >= before_n + 2:
                    break
                _t.sleep(0.05)
            self.assertGreaterEqual(len(captured), before_n + 2)
        finally:
            webpush._HTTP_SENDER = old_sender
            self.client.post("/api/rent3/pool/push/unsubscribe", headers=lh, json={"endpoint": ep_lessor})

        # 4) 프론트엔드 sw.js 및 r3_notify.js 푸시 핸들러/구독 UI 확인
        with open(os.path.join(ROOT, "apps", "rent_dist", "rent3", "frontend", "sw.js"), encoding="utf-8") as fp:
            sw_js = fp.read()
        with open(os.path.join(ROOT, "shared_ui", "r3_notify.js"), encoding="utf-8") as fp:
            nf_js = fp.read()
        for needle in ('addEventListener("push"', 'addEventListener("notificationclick"', "showNotification"):
            self.assertIn(needle, sw_js, needle)
        for needle in ("/api/rent3/pool/push/vapid-public-key", "/api/rent3/pool/push/subscribe", "btnR3PushOn", "btnR3PushTest"):
            self.assertIn(needle, nf_js, needle)

    def test_18_role_scoped_ai_menu_router_priority_and_isolation(self):
        """AI 자연어 조회는 로그인 역할별 메뉴를 최우선 매칭하고, 타 역할 메뉴는 격리하며, 수치·호실 질의만 Knowledge Pool로 보낸다."""
        import asyncio
        from apps.rent_dist._rent3_core import ai_menu_router
        from apps.rent_dist._rent3_core.authz import issue_claims_token

        lh = self._lessor_headers("chic")
        ah = {"Authorization": f"Bearer {issue_claims_token('admin', 'admin', None)}"}

        # 1) 임대인 API: "만기확인" / "계약 끝나는 사람한테 연락하기" -> mode="menu", menu_id="expiry" (Knowledge Pool 조회 안 함)
        for q, expected_menu in (
            ("만기확인", "expiry"),
            ("계약 끝나는 사람한테 연락하기", "expiry"),
            ("월세 안 낸 사람 문자 보내기", "notice"),
            ("비밀번호 바꾸기", "account"),
        ):
            r = self.client.get(f"/api/rent3_lessor/ai-query?branch=main&q={q}&use_ai=false", headers=lh)
            self.assertEqual(r.status_code, 200, r.text)
            body = r.json()
            self.assertEqual(body["mode"], "menu", (q, body))
            self.assertEqual(body["menu_id"], expected_menu, (q, body))
            self.assertEqual(body["rows"], [])

        # 2) 임대인 API: 구체적 데이터 질의("11월 수납 목표액은?", "403호 만기일") 및 allow_menu=false -> mode="query"
        r_target = self.client.get("/api/rent3_lessor/ai-query?branch=main&q=11월 수납 목표액은?&use_ai=false", headers=lh)
        self.assertEqual(r_target.status_code, 200)
        self.assertEqual(r_target.json()["mode"], "query")
        r_force_q = self.client.get("/api/rent3_lessor/ai-query?branch=main&q=만기확인&use_ai=false&allow_menu=false", headers=lh)
        self.assertEqual(r_force_q.status_code, 200)
        self.assertEqual(r_force_q.json()["mode"], "query")

        # 3) 역할 격리: 임대인에게 관리인 전용 메뉴("백업 복원", "가맹 심사")는 절대 매칭되지 않음
        self.assertIsNone(asyncio.run(ai_menu_router.route_menu("lessor", "백업 복원", use_ai=False)))
        self.assertIsNone(asyncio.run(ai_menu_router.route_menu("lessor", "가맹 심사", use_ai=False)))

        # 4) 관리인 API: 관리인 메뉴("백업 복원", "가맹 심사")는 menu로, 임대인 전용("만기확인")은 query로 처리
        r_adm_bk = self.client.post("/api/rent3_admin/pool-ai-query", headers=ah, json={"question": "백업 복원", "use_ai": False})
        self.assertEqual(r_adm_bk.status_code, 200)
        self.assertEqual(r_adm_bk.json()["mode"], "menu")
        self.assertEqual(r_adm_bk.json()["menu_id"], "ops")

        r_adm_exp = self.client.post("/api/rent3_admin/pool-ai-query", headers=ah, json={"question": "만기확인", "use_ai": False})
        self.assertEqual(r_adm_exp.status_code, 200)
        self.assertEqual(r_adm_exp.json()["mode"], "query")

        # 5) 임차인 역할 격리: 본인 메뉴("연말정산 납부확인서", "계약서 PDF")만 매칭되고 임대인/관리인 메뉴는 차단
        t_cert = asyncio.run(ai_menu_router.route_menu("tenant", "연말정산 납부확인서", use_ai=False))
        self.assertIsNotNone(t_cert)
        self.assertEqual(t_cert["menu_id"], "cert")
        self.assertIsNone(asyncio.run(ai_menu_router.route_menu("tenant", "만기통보", use_ai=False)))
        self.assertIsNone(asyncio.run(ai_menu_router.route_menu("tenant", "백업 복원", use_ai=False)))


if __name__ == "__main__":
    unittest.main()
