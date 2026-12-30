"""
shared/core/storage_paths.py
플랫폼 전체 스토리지 경로 단일 원천(SSOT).

Docker(root + /media 볼륨), Windows(로컬 개발), Ubuntu 네이티브(비-root 계정, /media 읽기 전용)
환경 모두에서 PermissionError 없이 쓰기 가능한 스토리지 루트를 일관되게 해석합니다.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Optional

REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _is_writable_dir(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        return os.access(str(path), os.W_OK)
    except OSError:
        return False


def resolve_writable_media_root(sub_dir: str = "", create: bool = True) -> Path:
    """
    쓰기 가능한 공용 미디어 루트(또는 하위 디렉터리)를 반환합니다.
    우선순위:
      1) MEDIA_STORAGE_PATH 또는 MEDIA_PATH 환경변수 (실제 쓰기 가능할 때만)
      2) /media (Docker 볼륨 등 실제 쓰기 가능할 때만 — Ubuntu root 소유 /media는 자동 건너뜀)
      3) 프로젝트 내부 <repo>/media/{sub_dir} (항상 안전 폴백)
    """
    env_root = (os.getenv("MEDIA_STORAGE_PATH") or os.getenv("MEDIA_PATH") or "").strip()
    candidates = []
    if env_root:
        candidates.append(Path(env_root))
    if not env_root or env_root != "/media":
        # 명시적 환경변수가 없을 때만 Docker 호환 /media 탐색
        if not env_root:
            candidates.append(Path("/media"))

    for base in candidates:
        if base.exists() and base.is_dir():
            target = (base / sub_dir) if sub_dir else base
            if _is_writable_dir(target):
                return target.resolve()

    local_base = REPO_ROOT / "media"
    fallback = (local_base / sub_dir) if sub_dir else local_base
    if create:
        fallback.mkdir(parents=True, exist_ok=True)
    return fallback.resolve()


def resolve_user_storage_dir(
    user_id: str,
    sub_dir: str = "",
    create: bool = False,
) -> Optional[Path]:
    """
    로그인 사용자 개인 격리 스토리지 경로({media_root}/users/{user_id}[/{sub_dir}])를
    경로 조작(Path Traversal) 검증과 함께 반환합니다.
    """
    if not user_id or "/" in user_id or "\\" in user_id or user_id in (".", ".."):
        return None
    users_base = resolve_writable_media_root("users", create=create)
    target = (users_base / user_id / sub_dir).resolve() if sub_dir else (users_base / user_id).resolve()
    if users_base not in target.parents and target != users_base:
        return None
    if create:
        target.mkdir(parents=True, exist_ok=True)
    return target
