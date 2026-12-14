"""apps/files/app.py — 통합 파일 탐색기 앱 정의서."""
from fastapi import APIRouter, Depends
from core import BaseSaaSApp
from shared.core.media_guard import MediaAuthRoute, make_media_auth_dependency
from .backend.config import get_settings
from .backend.routers.files_router import router as files_router

router = APIRouter(route_class=MediaAuthRoute, dependencies=[Depends(make_media_auth_dependency(get_settings))])
router.include_router(files_router)


class FilesApp(BaseSaaSApp):
    app_id = "files"
    app_name = "통합 파일 탐색기 (Files Hub)"
    icon = "📁"
    category = "utility"
    description = "클라우드 및 사내 드라이브 문서, 미디어, 대용량 파일 탐색기"
    version = "1.0.0"
    features = ["파일 브라우저", "대용량 업/다운로드", "폴더 관리", "보안 스토리지"]
    subdomains = ["file.localhost", "files.localhost"]
    order = 50

    def get_router(self) -> APIRouter:
        return router


app_instance = FilesApp()
