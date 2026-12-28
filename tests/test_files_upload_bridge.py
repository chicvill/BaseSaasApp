"""
tests/test_files_upload_bridge.py — /api/files/upload 로컬·PC브릿지 중계·읽기전용 스코프·save-text 회귀 검증.
"""
import io
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
os.environ.setdefault("BASS_SEED_PASSWORD", "seed-test-pw")

from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.files.backend.config import settings as files_settings
from apps.files.backend.routers import files_router
from apps.rent_dist._rent3_core.authz import issue_claims_token


class _FakeUrllibResp:
    def __init__(self, body: bytes, status: int = 200, content_type: str = "application/json"):
        self._body = body
        self.status = status
        self.headers = {"Content-Type": content_type}

    def read(self) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


class TestFilesUploadAndBridge(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.mkdtemp(prefix="files_upload_test_")
        self._orig_root = files_settings.STORAGE_ROOT
        self._orig_bridge_url = files_settings.PC_BRIDGE_URL
        self._orig_bridge_tok = files_settings.PC_BRIDGE_TOKEN
        self._orig_pc_only = files_settings.PC_ONLY_MODE

        files_settings.STORAGE_ROOT = self.tmp_dir
        files_settings.PC_BRIDGE_URL = ""
        files_settings.PC_BRIDGE_TOKEN = ""
        files_settings.PC_ONLY_MODE = False

        app = FastAPI()
        from shared.core.media_guard import make_media_auth_dependency
        from fastapi import Depends

        app.include_router(
            files_router,
            prefix="/api/files",
            dependencies=[Depends(make_media_auth_dependency(lambda: files_settings))],
        )
        self.client = TestClient(app, client=("127.0.0.1", 50000))
        self.headers = {"Authorization": f"Bearer {issue_claims_token('admin', 'superadmin', None)}"}

    def tearDown(self):
        files_settings.STORAGE_ROOT = self._orig_root
        files_settings.PC_BRIDGE_URL = self._orig_bridge_url
        files_settings.PC_BRIDGE_TOKEN = self._orig_bridge_tok
        files_settings.PC_ONLY_MODE = self._orig_pc_only
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_01_local_upload_and_duplicate_rename(self):
        payload = b"hello-rent3-files-payload-12345"
        r1 = self.client.post(
            "/api/files/upload",
            headers=self.headers,
            data={"folder": "", "scope": "files", "user_id": "admin"},
            files={"files": ("계약서_테스트.txt", io.BytesIO(payload), "text/plain")},
        )
        self.assertEqual(r1.status_code, 200, r1.text)
        body1 = r1.json()
        self.assertTrue(body1["success"])
        self.assertEqual(body1["data"]["files"], ["계약서_테스트.txt"])
        saved1 = Path(self.tmp_dir) / "계약서_테스트.txt"
        self.assertTrue(saved1.is_file())
        self.assertEqual(saved1.read_bytes(), payload)

        # 동일 파일명 재업로드 시 _1 자동 번호 부여
        r2 = self.client.post(
            "/api/files/upload",
            headers=self.headers,
            data={"folder": "", "scope": "files", "user_id": "admin"},
            files={"files": ("계약서_테스트.txt", io.BytesIO(payload), "text/plain")},
        )
        self.assertEqual(r2.status_code, 200, r2.text)
        self.assertEqual(r2.json()["data"]["files"], ["계약서_테스트_1.txt"])

    def test_02_bridge_forward_preserves_raw_multipart_body(self):
        """PC 브릿지 중계 시 multipart 본문이 빈 바이트(b'')로 소실되지 않고 원본 그대로 전달되어야 한다."""
        files_settings.PC_BRIDGE_URL = "https://pc-bridge.example.test"
        files_settings.PC_BRIDGE_TOKEN = "bridge-secret-xyz"
        files_settings.PC_ONLY_MODE = True

        captured = {}

        def fake_urlopen(req, timeout=None):
            captured["url"] = req.full_url
            captured["data"] = req.data
            captured["headers"] = {k.lower(): v for k, v in req.header_items()}
            captured["timeout"] = timeout
            ok_json = json.dumps({"success": True, "message": "ok", "data": {"files": ["bridge_ok.pdf"]}}).encode()
            return _FakeUrllibResp(ok_json, status=200)

        sample_bytes = b"%PDF-1.4\nFAKE_PDF_CONTENT_FOR_BRIDGE_UPLOAD"
        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            r = self.client.post(
                "/api/files/upload?scope=files",
                headers=self.headers,
                data={"folder": "", "scope": "files", "user_id": "admin"},
                files={"files": ("bridge_ok.pdf", io.BytesIO(sample_bytes), "application/pdf")},
            )

        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["data"]["files"], ["bridge_ok.pdf"])
        self.assertIsInstance(captured.get("data"), (bytes, bytearray))
        self.assertGreater(len(captured["data"]), len(sample_bytes))
        self.assertIn(sample_bytes, captured["data"])
        self.assertIn("multipart/form-data", captured["headers"].get("content-type", ""))
        self.assertEqual(captured["headers"].get("x-photos-bridge-token"), "bridge-secret-xyz")
        self.assertGreaterEqual(captured["timeout"], 120.0)

    def test_03_readonly_rent3_backup_scope_rejected(self):
        r = self.client.post(
            "/api/files/upload?scope=rent3_backup",
            headers=self.headers,
            data={"folder": "", "scope": "rent3_backup"},
            files={"files": ("test.txt", io.BytesIO(b"x"), "text/plain")},
        )
        self.assertEqual(r.status_code, 403, r.text)

    def test_04_save_text_endpoint_works(self):
        p = Path(self.tmp_dir) / "memo.txt"
        p.write_text("old", encoding="utf-8")
        r = self.client.post(
            "/api/files/save-text?scope=files",
            headers=self.headers,
            json={"path": "memo.txt", "content": "updated-content-ok"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(p.read_text(encoding="utf-8"), "updated-content-ok")


if __name__ == "__main__":
    unittest.main()
