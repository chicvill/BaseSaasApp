"""tests/test_gemini_client_models.py — GeminiClient 모델 정규화·키 해석·앱 연동 회귀 테스트."""
import asyncio
import inspect
import os
import unittest
from unittest.mock import patch

from shared.ai import gemini_client as gc
from shared.ai.gemini_client import (
    DEFAULT_IMAGE_MODELS,
    DEFAULT_MODEL,
    FALLBACK_MODELS,
    GeminiClient,
    normalize_gemini_model,
    resolve_gemini_api_key,
)

TINY_PNG_B64 = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)


class TestGeminiClientCore(unittest.TestCase):
    def test_retired_models_normalized_to_default(self):
        with patch.dict(os.environ, {"GEMINI_MODEL": ""}, clear=False):
            for retired in ("gemini-1.5-flash", "gemini-2.0-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"):
                self.assertEqual(normalize_gemini_model(retired), DEFAULT_MODEL)
            self.assertEqual(normalize_gemini_model("models/gemini-3.6-flash"), "gemini-3.6-flash")

        with patch.dict(os.environ, {"GEMINI_MODEL": "gemini-2.5-flash"}, clear=False):
            self.assertEqual(normalize_gemini_model("gemini-3.6-flash"), DEFAULT_MODEL)

    def test_resolve_api_key_strips_quotes_and_ignores_placeholders(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": ' "AQ.TestKey1234567890" ', "GOOGLE_API_KEY": ""}, clear=False):
            self.assertEqual(resolve_gemini_api_key(), "AQ.TestKey1234567890")

        with patch.dict(os.environ, {"GEMINI_API_KEY": "MY_FAKE_KEY", "GOOGLE_API_KEY": "AIzaSyFallback12345"}, clear=False):
            self.assertEqual(resolve_gemini_api_key(), "AIzaSyFallback12345")

        self.assertEqual(resolve_gemini_api_key("  'AQ.Explicit99999' \r\n"), "AQ.Explicit99999")

    def test_error_formatting_scrubs_secrets_and_shows_reason(self):
        err = RuntimeError("403 PERMISSION_DENIED for key AQ.Ab8RN6SecretValue1234567890")
        msg = GeminiClient._format_api_error(err)
        self.assertNotIn("Ab8RN6SecretValue", msg)
        self.assertIn("PERMISSION_DENIED", msg)

        err_401 = RuntimeError("401 API_KEY_INVALID AIzaSySuperSecretKey123456")
        msg_401 = GeminiClient._format_api_error(err_401)
        self.assertNotIn("SuperSecretKey", msg_401)
        self.assertIn("API_KEY_INVALID", msg_401)

    def test_model_fallback_on_404_and_short_circuit_on_auth_error(self):
        called_models = []

        class _FakeResp:
            text = "OK_FALLBACK"

        class _FakeModels:
            def generate_content(self, model, contents):
                called_models.append(model)
                if len(called_models) == 1:
                    raise RuntimeError("404 NOT_FOUND")
                return _FakeResp()

        class _FakeClient:
            models = _FakeModels()

        with patch.dict(os.environ, {"GEMINI_MODEL": ""}, clear=False):
            client = GeminiClient(api_key="AQ.TestKey1234567890", model=DEFAULT_MODEL)
            client._client = _FakeClient()
            out = asyncio.run(client.generate_text("hello"))
            self.assertEqual(out, "OK_FALLBACK")
            self.assertEqual(called_models, [FALLBACK_MODELS[0], FALLBACK_MODELS[1]])

        # Auth error should stop after 1 attempt (not loop all 6 fallback models)
        auth_attempts = []

        class _AuthFailModels:
            def generate_content(self, model, contents):
                auth_attempts.append(model)
                raise RuntimeError("403 PERMISSION_DENIED")

        class _AuthFailClient:
            models = _AuthFailModels()

        with patch.dict(os.environ, {"GEMINI_MODEL": ""}, clear=False):
            client2 = GeminiClient(api_key="AQ.TestKey1234567890", model=DEFAULT_MODEL)
            client2._client = _AuthFailClient()
            out2 = asyncio.run(client2.generate_text("hello"))
            self.assertTrue(out2.startswith("[Mock AI 응답]"))
            self.assertEqual(len(auth_attempts), 1)
            self.assertIn("PERMISSION_DENIED", client2.last_error or "")

    def test_rest_fallback_enabled_when_sdk_unavailable(self):
        with patch.object(gc, "genai", None), patch.dict(os.environ, {"GEMINI_MODEL": ""}, clear=False):
            client = GeminiClient(api_key="AQ.RestOnlyKey1234567890")
            self.assertTrue(client.is_available)
            self.assertTrue(client._use_rest_fallback)
            with patch.object(client, "_rest_generate_content", return_value="REST_OK") as m_rest:
                res = asyncio.run(client.generate_text("ping"))
                self.assertEqual(res, "REST_OK")
                m_rest.assert_called_once()

    def test_all_app_services_use_active_model_and_valid_signatures(self):
        from apps.ai_gwansang.backend.db.gwansang_ai_service import GwansangAIService
        from apps.mqfarm.backend.db.farm_ai_service import FarmAIService
        from apps.mqfarm.backend.db.smartfarm_ai_service import SmartFarmAIService
        from apps.selfstudy.backend.ai_engine import SelfStudyAIEngine
        from apps.selfstudy.backend.db.selfstudy_ai_service import SelfStudyAIService
        from apps.selfstudy.backend.db.study_ai_service import StudyAIService
        from apps.store.backend.db.store_ai_service import StoreAIService
        from apps.store.backend.services.ai_engine import StoreAIEngine
        from apps.studycafe.backend.db.studycafe_ai_service import StudyCafeAIService

        with patch.dict(os.environ, {"GEMINI_MODEL": "", "GEMINI_API_KEY": ""}, clear=False):
            for cls in (
                GwansangAIService,
                FarmAIService,
                SmartFarmAIService,
                SelfStudyAIService,
                StudyAIService,
                StoreAIService,
                StudyCafeAIService,
            ):
                svc = cls(api_key="")
                self.assertEqual(svc.model, DEFAULT_MODEL, f"{cls.__name__} should default to {DEFAULT_MODEL}")

            # Ensure StoreAIEngine & SelfStudyAIEngine accept api_key kwarg as called by routers
            store_eng = StoreAIEngine(api_key="")
            self.assertTrue(inspect.iscoroutinefunction(store_eng.analyze_situation_room))
            ss_eng = SelfStudyAIEngine(api_key="")
            self.assertEqual(ss_eng.gemini_model, DEFAULT_MODEL)

            # Image generation models must not include retired gemini-2.0-flash-exp-image-generation
            self.assertNotIn("gemini-2.0-flash-exp-image-generation", DEFAULT_IMAGE_MODELS)
            self.assertIn("gemini-3.1-flash-image", DEFAULT_IMAGE_MODELS)

    def test_gwansang_rejects_blank_or_tiny_images(self):
        import base64
        import io
        from PIL import Image
        from apps.ai_gwansang.backend.db.gwansang_ai_service import GwansangAIService

        svc = GwansangAIService(api_key="AQ.FakeKey1234567890")
        # 1x1 tiny image must be rejected before calling Gemini
        res_tiny = asyncio.run(svc.analyze_face(TINY_PNG_B64, "테스터"))
        self.assertIs(res_tiny.get("faceDetected"), False)

        # Pure black 200x200 image must be rejected (never hallucinate 백학상)
        black = Image.new("RGB", (200, 200), (0, 0, 0))
        buf = io.BytesIO()
        black.save(buf, format="JPEG")
        b64_black = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
        res_black = asyncio.run(svc.analyze_face(b64_black, "테스터"))
        self.assertIs(res_black.get("faceDetected"), False)

    def test_live_gemini_smoke_if_key_configured(self):
        import base64
        import io
        from PIL import Image, ImageDraw
        from dotenv import load_dotenv
        load_dotenv(".env", override=False)
        key = resolve_gemini_api_key()
        if not key:
            self.skipTest("No local GEMINI_API_KEY configured")

        from apps.ai_gwansang.backend.db.gwansang_ai_service import GwansangAIService

        client = GeminiClient(api_key=key)
        txt = asyncio.run(client.generate_text("Reply with OK only."))
        self.assertIsNone(client.last_error)
        self.assertTrue(bool(txt) and not txt.startswith("[Mock AI 응답]"))

        # Valid 256x256 face drawing
        img = Image.new("RGB", (256, 256), (245, 232, 220))
        d = ImageDraw.Draw(img)
        d.ellipse((48, 36, 208, 220), fill=(252, 218, 192), outline=(180, 130, 100), width=3)
        d.ellipse((84, 96, 108, 114), fill=(40, 30, 25))
        d.ellipse((148, 96, 172, 114), fill=(40, 30, 25))
        d.line((128, 112, 128, 148), fill=(180, 125, 95), width=3)
        d.arc((98, 152, 158, 186), 10, 170, fill=(195, 85, 85), width=4)
        buf = io.BytesIO()
        img.save(buf, format="JPEG")
        face_b64 = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()

        gw = GwansangAIService(api_key=key)
        res = asyncio.run(gw.analyze_face(face_b64, "테스터"))
        # 단순 도형 스케치는 실제 사람 얼굴이 아니므로 faceDetected=False 판정 가능 (단, Mock으로 떨어지면 안 됨)
        self.assertFalse(res.get("is_mock", True), f"Expected live response, got mock: {res.get('error_message')}")
        self.assertIn("faceDetected", res)


if __name__ == "__main__":
    unittest.main()
