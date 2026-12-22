"""Rent3 Corp API 조립기.

모든 요청은 로그인 토큰(Authorization: Bearer)이 필요하고, 사용자는 자기 법인의 데이터만 본다.
현장 관리인은 금액이 가려진다(설정으로 허용 가능). 쓰기 행위는 감사 로그에 남는다.
세부 라우트는 api/routes_admin.py(인증·사용자·SSO·Rent3 동기화·감사)와
api/routes_ops.py(대시보드·원장·보고서·결재·입력·세무사 패키지)에 분리되어 있다.
"""
from pathlib import Path

from fastapi import APIRouter, FastAPI
from fastapi.responses import HTMLResponse

from .deps import ApiCtx
from .routes_admin import register_admin_routes
from .routes_ops import register_ops_routes

WEB = Path(__file__).resolve().parents[1] / "web" / "index.html"


def create_router(store, rules=None, manager_sees_amount: bool = False, now_fn=None, attach_dir=None, token_verifier=None, rent3_pool=None) -> APIRouter:
    """API 라우터(경로는 접두어 없이 /login, /me …). 단독 실행은 /api, Rent3 게이트웨이에서는 /api/rent3_corp 접두어로 마운트한다.
    token_verifier: Rent3 토큰 검증 함수(core.auth.verify_token). 주면 /sso/* 가 열린다. 없으면 SSO 는 꺼진 상태(404).
    rent3_pool: 가져올 Rent3 데이터 폴더. 없으면 환경변수 RENT3_CORP_POOL. 둘 다 없으면 가져오기는 꺼진 상태다."""
    router = APIRouter()
    ctx = ApiCtx(store, rules, manager_sees_amount, now_fn, attach_dir, token_verifier, rent3_pool)
    register_admin_routes(router, ctx)
    register_ops_routes(router, ctx)
    return router


def create_app(store, rules=None, manager_sees_amount: bool = False, now_fn=None, attach_dir=None, token_verifier=None, rent3_pool=None) -> FastAPI:
    """단독 실행용: 라우터를 /api 에 붙이고 화면(/)을 서빙한다."""
    app = FastAPI(title="Rent3 Corp", docs_url=None, redoc_url=None)
    app.include_router(create_router(store, rules, manager_sees_amount, now_fn, attach_dir, token_verifier, rent3_pool), prefix="/api")

    @app.get("/", response_class=HTMLResponse)
    async def index():
        return WEB.read_text(encoding="utf-8")

    return app
