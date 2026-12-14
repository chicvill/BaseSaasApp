"""
apps/photos/backend/config.py
Configuration for Photos & Media Gallery inheriting from shared.core.base_config.

저장 정책:
- Windows PC 로컬 실행 시: 기본 저장 경로를 `C:\\Users\\USER\\Pictures` (또는 `PHOTOS_DIR` 환경변수)로 사용
- 클라우드(Linux/Coolify) 실행 시: `PHOTOS_PC_BRIDGE_URL`로 내 PC가 켜져 있을 때만 `C:\\Users\\USER\\Pictures`에 실시간 연동하고,
  PC가 꺼져 있거나 연결되지 않았을 때는 클라우드에 저장하지 않고 'PC 꺼짐 안내'를 표시한다.
"""
import os
from pathlib import Path
from shared.core.base_config import BaseConfig


def _default_windows_pictures_dir() -> str:
    pic = Path.home() / "Pictures"
    try:
        pic.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass
    return str(pic)


class PhotosConfig(BaseConfig):
    APP_ID: str = "photos"
    APP_NAME: str = "스마트 갤러리 (내 PC 사진 보관함)"
    APP_CATEGORY: str = "media"
    PORT: int = int(os.getenv("PORT", "8006"))

    PHOTOS_DIR: str = ""
    CACHE_DIR: str = ""
    SECRET_KEY: str = os.getenv("SECRET_KEY", "mqnet_photos_unified_secret_key_2026")
    DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./integrat.db")

    # 내 PC 전용 사진 보관함 연동 설정
    PC_PICTURES_DISPLAY_PATH: str = os.getenv("PHOTOS_PC_DISPLAY_PATH", str(Path.home() / "Pictures"))
    PC_BRIDGE_URL: str = os.getenv("PHOTOS_PC_BRIDGE_URL", "").strip().rstrip("/")
    PC_BRIDGE_TOKEN: str = os.getenv("PHOTOS_PC_BRIDGE_TOKEN", "").strip()
    # 클라우드(Linux) 환경에서는 기본값 True: 내 PC 브릿지가 켜져 있을 때만 조회·저장 허용
    PC_ONLY_MODE: bool = os.getenv("PHOTOS_PC_ONLY_MODE", "1").strip().lower() not in ("0", "false", "no")

    THUMB_WIDTH: int = 360
    THUMB_HEIGHT: int = 360
    THUMB_QUALITY: int = 75

    def __init__(self, **values):
        super().__init__(**values)
        self._init_paths()

    def _init_paths(self):
        # 1. 명시적 환경변수 우선
        env_photos = (os.getenv("PHOTOS_DIR") or "").strip()
        if env_photos:
            self.PHOTOS_DIR = env_photos
        # 2. Windows PC 실행 시 내 PC 사진 폴더(C:\Users\USER\Pictures)를 기본 사용
        elif os.name == "nt":
            self.PHOTOS_DIR = _default_windows_pictures_dir()
        else:
            # 3. Linux/클라우드 서버 폴백 경로 (PC_ONLY_MODE=True일 때는 PC 브릿지만 사용)
            self.PHOTOS_DIR = self.get_app_storage_dir("photos/gallery")

        env_cache = (os.getenv("CACHE_DIR") or "").strip()
        if env_cache:
            self.CACHE_DIR = env_cache
        else:
            self.CACHE_DIR = self.get_app_storage_dir("photos/cache")

        try:
            os.makedirs(self.PHOTOS_DIR, exist_ok=True)
        except OSError:
            pass
        try:
            os.makedirs(self.CACHE_DIR, exist_ok=True)
        except OSError:
            pass

    @property
    def is_local_windows_pc(self) -> bool:
        return os.name == "nt" and not self.PC_BRIDGE_URL

    @property
    def is_local_storage_host(self) -> bool:
        """Windows PC 또는 Ubuntu 스토리지 브릿지(PC_ONLY_MODE=0)로 직접 디스크를 서빙하는 모드"""
        return (os.name == "nt" or not self.PC_ONLY_MODE) and not self.PC_BRIDGE_URL


settings = PhotosConfig()


def get_settings() -> PhotosConfig:
    return settings
