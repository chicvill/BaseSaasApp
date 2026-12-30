"""tests/test_ubuntu_all_apps_health.py — 전 32개 앱 Ubuntu 호환성·500 오류 0건·스토리지/SQLite SSOT 회귀 테스트."""
import os
import re
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from core.gateway import create_gateway
from shared.auth.session import PhotosAuthSession, YTDownloadAuthSession
from shared.core.sqlite_tuning import apply_sqlite_pragmas
from shared.core.storage_paths import REPO_ROOT, resolve_user_storage_dir, resolve_writable_media_root


class TestUbuntuPlatformReadiness(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_gateway()
        cls.client = TestClient(cls.app, raise_server_exceptions=False)

    def test_01_all_apps_mounted_and_zero_500_on_all_get_apis(self):
        catalog = self.app.state.manager.catalog()
        apps = catalog.get("apps", [])
        failed = catalog.get("failed", [])
        self.assertGreaterEqual(len(apps), 30)
        self.assertEqual(failed, [], f"격리/실패 앱 발견: {failed}")

        # 210+ 전체 파라미터 없는 GET /api/* 엔드포인트에서 HTTP 500 = 0건 보장
        get_routes = sorted(
            {
                getattr(r, "path", "")
                for r in self.app.routes
                if "GET" in (getattr(r, "methods", set()) or set())
                and getattr(r, "path", "").startswith("/api/")
                and "{" not in getattr(r, "path", "")
            }
        )
        server_errors = []
        for path in get_routes:
            resp = self.client.get(path)
            if resp.status_code >= 500:
                server_errors.append((resp.status_code, path, resp.text[:200]))

        self.assertEqual(server_errors, [], f"HTTP 500 오류 엔드포인트 발견: {server_errors}")

    def test_02_all_mounted_app_pages_and_local_assets_return_200(self):
        catalog = self.app.state.manager.catalog()
        asset_errors = []
        for a in catalog.get("apps", []):
            aid = a["app_id"]
            r = self.client.get(f"/{aid}/")
            self.assertEqual(r.status_code, 200, f"/{aid}/ 페이지 로드 실패: {r.status_code}")
            ctype = (r.headers.get("content-type") or "").lower()
            if "html" in ctype:
                for m in re.findall(r'(?:src|href)=["\']([^"\']+\.(?:js|css)(?:\?[^"\']*)?)["\']', r.text):
                    if m.startswith(("http://", "https://", "//", "data:")):
                        continue
                    url = m if m.startswith("/") else f"/{aid}/{m.lstrip('./')}"
                    ar = self.client.get(url)
                    if ar.status_code != 200:
                        asset_errors.append((aid, url, ar.status_code))
        self.assertEqual(asset_errors, [], f"깨진 로컬 정적 자산 발견: {asset_errors}")

    def test_03_storage_ssot_falls_back_when_media_readonly(self):
        # Ubuntu 비-root 환경에서 /media가 읽기 전용일 때 <repo>/media로 안전 폴백 검증
        with patch.dict(os.environ, {"MEDIA_STORAGE_PATH": "", "MEDIA_PATH": "/media"}, clear=False):
            with patch("shared.core.storage_paths._is_writable_dir", return_value=False):
                root = resolve_writable_media_root("downloads", create=True)
                self.assertTrue(str(root).startswith(str(REPO_ROOT)))
                self.assertTrue(root.is_dir())

                # 경로 조작 차단
                self.assertIsNone(resolve_user_storage_dir("../etc"))
                self.assertIsNone(resolve_user_storage_dir("a/b"))
                udir = resolve_user_storage_dir("u_test_123", "photos", create=False)
                self.assertIsNotNone(udir)
                self.assertIn("u_test_123", str(udir))

                # YTDownloadAuthSession & PhotosAuthSession도 PermissionError 없이 생성
                yt = YTDownloadAuthSession(session_id="test_ubuntu_yt")
                sdir = yt.ensure_session_dir()
                self.assertTrue(os.path.isdir(sdir))
                yt.cleanup()

                ph = PhotosAuthSession(session_id="test_ubuntu_ph")
                self.assertTrue(ph.storage_root.startswith(str(REPO_ROOT)))

    def test_04_sqlite_tuning_pragmas_applied(self):
        with tempfile.TemporaryDirectory() as td:
            db_path = Path(td) / "tune_test.db"
            conn = sqlite3.connect(str(db_path))
            try:
                apply_sqlite_pragmas(conn, is_memory=False, foreign_keys=True)
                bt = conn.execute("PRAGMA busy_timeout").fetchone()[0]
                jm = str(conn.execute("PRAGMA journal_mode").fetchone()[0]).upper()
                fk = conn.execute("PRAGMA foreign_keys").fetchone()[0]
                self.assertEqual(bt, 5000)
                self.assertIn(jm, ("WAL", "DELETE", "TRUNCATE", "MEMORY"))
                self.assertEqual(fk, 1)
            finally:
                conn.close()

    def test_05_store_previously_500_endpoints_now_return_200(self):
        for ep in (
            "/api/store/api/situation/metrics",
            "/api/store/menu/",
            "/api/store/staff/kitchen",
            "/api/store/staff/staff-list",
            "/api/store/staff/tables",
        ):
            r = self.client.get(ep)
            self.assertEqual(r.status_code, 200, f"{ep} failed: {r.status_code} {r.text[:200]}")


if __name__ == "__main__":
    unittest.main()
