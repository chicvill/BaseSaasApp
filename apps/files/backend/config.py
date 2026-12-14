"""
apps/files/backend/config.py
Configuration for MQnet Files Hub inheriting from shared.core.BaseConfig.

저장 정책:
- Windows PC 로컬 실행 시: 기본 저장 경로를 `C:\\Users\\USER\\Documents` (또는 `FILES_DIR` 환경변수)로 사용
- 클라우드(Linux/Coolify) 실행 시: `FILES_PC_BRIDGE_URL` (미설정 시 `PHOTOS_PC_BRIDGE_URL` 공용)로
  내 PC가 켜져 있을 때만 `C:\\Users\\USER\\Documents`에 실시간 연동하고,
  PC가 꺼져 있을 때는 클라우드에 저장하지 않고 '내 PC 꺼짐 안내'를 표시한다.
"""
import os
from pathlib import Path
from shared.core.base_config import BaseConfig


def _default_windows_docs_dir() -> str:
    docs = Path.home() / "Documents"
    try:
        docs.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return str(docs)


class FilesConfig(BaseConfig):
    APP_ID: str = "files"
    APP_NAME: str = "MQnet 내 PC 문서 · 파일 탐색기"
    APP_CATEGORY: str = "utility"
    PORT: int = int(os.getenv("FILES_PORT", os.getenv("PORT", "8011")))

    # 스토리지 루트 경로
    STORAGE_ROOT: str = ""
    # 허용 업로드 최대 크기 (바이트 단위, 기본 2GB)
    MAX_UPLOAD_SIZE: int = int(os.getenv("MAX_UPLOAD_SIZE", str(2 * 1024 * 1024 * 1024)))
    # 미리보기 허용 텍스트 파일 최대 크기 (5MB)
    MAX_TEXT_PREVIEW_SIZE: int = 5 * 1024 * 1024

    # 내 PC 전용 문서 보관함 연동 설정 (PHOTOS_PC_BRIDGE_URL과 같은 Cloudflare Tunnel 공용 지원)
    PC_DOCS_DISPLAY_PATH: str = os.getenv("FILES_PC_DISPLAY_PATH", str(Path.home() / "Documents"))
    PC_BRIDGE_URL: str = (
        os.getenv("FILES_PC_BRIDGE_URL") or os.getenv("PHOTOS_PC_BRIDGE_URL") or ""
    ).strip().rstrip("/")
    PC_BRIDGE_TOKEN: str = (
        os.getenv("FILES_PC_BRIDGE_TOKEN") or os.getenv("PHOTOS_PC_BRIDGE_TOKEN") or ""
    ).strip()
    PC_ONLY_MODE: bool = os.getenv("FILES_PC_ONLY_MODE", "1").strip().lower() not in ("0", "false", "no")

    def __init__(self, **values):
        super().__init__(**values)
        self._init_storage()

    def _init_storage(self):
        # 1. 명시적 FILES_DIR 환경변수 우선
        env_files = (os.getenv("FILES_DIR") or "").strip()
        if env_files:
            self.STORAGE_ROOT = env_files
        # 2. Windows PC 실행 시 내 PC 문서 폴더(C:\Users\USER\Documents) 기본 사용
        elif os.name == "nt":
            self.STORAGE_ROOT = _default_windows_docs_dir()
        else:
            # 3. Linux/클라우드 서버 폴백 경로 (PC_ONLY_MODE=True일 때는 PC 브릿지만 사용)
            self.STORAGE_ROOT = self.get_app_storage_dir("files")
            if not self.STORAGE_ROOT:
                self.STORAGE_ROOT = os.path.abspath(
                    os.path.join(os.path.dirname(__file__), "..", "..", "..", "media", "files")
                )

        try:
            os.makedirs(self.STORAGE_ROOT, exist_ok=True)
        except OSError:
            pass

    @property
    def is_local_windows_pc(self) -> bool:
        return os.name == "nt" and not self.PC_BRIDGE_URL

    @property
    def is_local_storage_host(self) -> bool:
        """Windows PC 또는 Ubuntu 스토리지 브릿지(PC_ONLY_MODE=0)로 직접 디스크를 서빙하는 모드"""
        return (os.name == "nt" or not self.PC_ONLY_MODE) and not self.PC_BRIDGE_URL


settings = FilesConfig()


def get_settings() -> FilesConfig:
    return settings
