"""
apps/rent3_corp/app.py — 법인 임대 관리 (Rent3 Corp) 결합 어댑터 (`BaseSaaSApp`).

법인 앱 코드는 별도 저장소(rent3_corp)에 있고, 이미지에는 빌드 시 복사본(vendor/rent3_corp)을 넣는다.
  복사: rent3_corp 저장소에서 `python tools/pack_for_gateway.py` (Dockerfile 의 `COPY . .` 가 vendor 를 함께 가져간다)
  RENT3_CORP_HOME  법인 앱 코드 경로. 없으면 apps/rent3_corp/vendor/rent3_corp, 그것도 없으면 이 저장소 옆의 ../rent3_corp (개발용)
  RENT3_CORP_DATA  법인 DB·첨부 저장 폴더. 기본 <저장소>/data/rent3_corp — data/ 는 운영에서 이미지 밖에 보존하는 폴더여야 한다(git·docker 제외)
- 법인 DB 는 Rent3 JSON 풀과 분리된 자체 SQLite(corp.db). Rent3 데이터는 건드리지 않는다.
- 로그인: Rent3 토큰을 `core.auth.verify_token` 으로 검증하고, 대표가 연결해 둔 법인 사용자로만 들어온다(권한은 법인 역할).
- 법인 앱 코드를 찾지 못하거나 import 에 실패하면 이 앱만 격리(503)되고 나머지 앱은 정상이다.
"""
import os
import sys
from pathlib import Path

from fastapi import APIRouter

from core import BaseSaaSApp
from core.auth import verify_token

HERE = Path(__file__).resolve().parent
def _find_corp_home() -> Path:
    if os.getenv("RENT3_CORP_HOME"):
        return Path(os.environ["RENT3_CORP_HOME"]).resolve()
    vendored = HERE / "vendor" / "rent3_corp"
    return (vendored if (vendored / "corp_core").is_dir() else HERE.parents[1].parent / "rent3_corp").resolve()


CORP_HOME = _find_corp_home()
if not (CORP_HOME / "corp_core").is_dir():
    raise ImportError(f"법인 앱 저장소를 찾을 수 없습니다: {CORP_HOME} (환경변수 RENT3_CORP_HOME 으로 지정)")
if str(CORP_HOME) not in sys.path:
    sys.path.append(str(CORP_HOME))          # 뒤에 붙여 BaseSasApp 쪽 모듈명을 가리지 않는다

from adapters.sqlite_store import SqliteStore      # noqa: E402
from api.app import create_router                  # noqa: E402

API_BASE = "/api/rent3_corp"


class Rent3CorpApp(BaseSaaSApp):
    app_id = "rent3_corp"
    app_name = "법인 임대 관리 (Rent3 Corp)"
    icon = "🏛️"
    category = "business"
    description = "법인 임대업자용 결재·감사로그·정관 반영·자산/감가상각·부가세 초안·홈택스 일괄발급 엑셀·세무사 패키지."
    version = "0.1.0"
    features = ["역할별 결재", "해시 연결 감사 로그", "자산·감가상각", "홈택스 일괄발급 엑셀", "세무사 패키지"]
    order = 17

    def __init__(self, base_dir=None):
        super().__init__(base_dir)
        self.data_dir = os.getenv("RENT3_CORP_DATA") or str(HERE.parents[1] / "data" / "rent3_corp")
        self.web_dir = os.path.join(self.data_dir, "frontend")
        self.store = None

    def on_startup(self) -> None:
        if self.store is not None:             # get_router 가 먼저 불렀으면 다시 하지 않는다
            return
        os.makedirs(os.path.join(self.data_dir, "attachments"), exist_ok=True)
        os.makedirs(self.web_dir, exist_ok=True)
        self.store = SqliteStore(os.path.join(self.data_dir, "corp.db"))
        # 법인 화면에 Rent3 연동 설정을 주입해 내보낸다(원본 화면은 단독 실행 그대로 유지).
        html = (CORP_HOME / "web" / "index.html").read_text(encoding="utf-8")
        flags = f"<script>window.RENT3_CORP_API='{API_BASE}';window.RENT3_CORP_SSO=true;</script>"
        (Path(self.web_dir) / "index.html").write_text(html.replace("<head>", "<head>" + flags, 1), encoding="utf-8")

    def on_shutdown(self) -> None:
        if self.store is not None:
            self.store.close()

    def _rent3_pool_dir(self) -> str:
        return (os.getenv("RENT3_CORP_POOL") or os.getenv("RENT3_POOL_DIR") or "").strip()

    def get_router(self) -> APIRouter:
        if self.store is None:                 # 로더는 라우터를 on_startup 보다 먼저 요청한다
            self.on_startup()
        return create_router(
            self.store,
            attach_dir=os.path.join(self.data_dir, "attachments"),
            token_verifier=verify_token,
            rent3_pool=self._rent3_pool_dir(),
        )

    def get_static_dir(self):
        return self.web_dir

    def health_check(self):
        n = self.store.db.execute("SELECT COUNT(*) c FROM entities").fetchone()["c"] if self.store else 0
        return {
            "engine": "Rent3 Corp (SQLite, 별도 DB)",
            "entities": n,
            "corp_home": str(CORP_HOME),
            "rent3_sync_enabled": bool(self._rent3_pool_dir()),
        }


app_instance = Rent3CorpApp()
