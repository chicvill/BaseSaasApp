"""
apps/equip_rent/_equip_core/pool.py — EquipRent 전용 실시간 JSON Data Pool (`EquipPool` & `PoolObj`).

- 경로: `data/equip_rent_pool/<collection>.json` (Rent3 `data/rent3_pool` 과 완전히 분리).
- 원자적 저장: 임시 파일 기록 → `os.replace`.
- revision lock: 저장 시 디스크 revision 이 캐시보다 앞서 있으면(다른 프로세스가 먼저 저장) 다시 읽어 병합 후 저장.
- mtime Live Sync: 파일 수정 시각이 바뀌면 자동 재로딩.
- 자동 백업: 컬렉션 저장 시 `_backup/<collection>.<YYYYMMDD-HH>.json` 을 시간 단위로 1개씩 보관(최근 48개).
"""
from __future__ import annotations

import json
import os
import shutil
import threading
import time
from datetime import datetime
from typing import Any, ClassVar, Dict, List, Optional, Type, TypeVar
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from core.errors import NotFound

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
DEFAULT_POOL_DIR = os.path.join(ROOT_DIR, "data", "equip_rent_pool")
BACKUP_KEEP = 48


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


class EquipPool:
    """스레드 안전 · mtime 실시간 리로드 · 원자적 저장 · 자동 백업 JSON 저장소."""

    def __init__(self, pool_dir: Optional[str] = None) -> None:
        self.pool_dir = os.path.abspath(pool_dir or os.getenv("EQUIP_POOL_DIR") or DEFAULT_POOL_DIR)
        self._lock = threading.RLock()
        self._cache: Dict[str, List[Dict[str, Any]]] = {}
        self._mtimes: Dict[str, float] = {}
        self._revisions: Dict[str, int] = {}
        os.makedirs(self.pool_dir, exist_ok=True)

    # ── 경로 ──
    def file_path(self, collection: str) -> str:
        return os.path.join(self.pool_dir, f"{collection}.json")

    def sub_dir(self, name: str) -> str:
        d = os.path.join(self.pool_dir, name)
        os.makedirs(d, exist_ok=True)
        return d

    # ── 저수준 I/O ──
    @staticmethod
    def atomic_write(target: str, payload: Any) -> None:
        os.makedirs(os.path.dirname(target), exist_ok=True)
        tmp = f"{target}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp, "w", encoding="utf-8") as fp:
            fp.write(json.dumps(payload, ensure_ascii=False, indent=2, default=str))
            fp.flush()
            os.fsync(fp.fileno())
        last: Optional[Exception] = None
        for _ in range(8):  # Windows 에서 다른 프로세스가 읽는 중이면 잠시 재시도
            try:
                os.replace(tmp, target)
                return
            except PermissionError as e:
                last = e
                time.sleep(0.02)
        if os.path.exists(tmp):
            os.remove(tmp)
        if last:
            raise last

    def _read_disk(self, collection: str) -> tuple[List[Dict[str, Any]], int, float]:
        path = self.file_path(collection)
        if not os.path.exists(path):
            return [], 0, 0.0
        mtime = os.path.getmtime(path)
        with open(path, "r", encoding="utf-8") as fp:
            raw = json.load(fp)
        if isinstance(raw, dict):
            return list(raw.get("items", [])), int(raw.get("revision", 0)), mtime
        if isinstance(raw, list):
            return list(raw), 0, mtime
        return [], 0, mtime

    def load(self, collection: str) -> List[Dict[str, Any]]:
        with self._lock:
            path = self.file_path(collection)
            mtime = os.path.getmtime(path) if os.path.exists(path) else 0.0
            if collection in self._cache and self._mtimes.get(collection) == mtime:
                return self._cache[collection]
            items, rev, mtime = self._read_disk(collection)
            self._cache[collection] = items
            self._revisions[collection] = rev
            self._mtimes[collection] = mtime
            return items

    def revision(self, collection: str) -> int:
        self.load(collection)
        return self._revisions.get(collection, 0)

    def _backup(self, collection: str) -> None:
        src = self.file_path(collection)
        if not os.path.exists(src):
            return
        bdir = self.sub_dir("_backup")
        stamp = datetime.now().strftime("%Y%m%d-%H")
        dst = os.path.join(bdir, f"{collection}.{stamp}.json")
        if not os.path.exists(dst):
            shutil.copy2(src, dst)
            olds = sorted(f for f in os.listdir(bdir) if f.startswith(f"{collection}."))
            for f in olds[:-BACKUP_KEEP]:
                try:
                    os.remove(os.path.join(bdir, f))
                except OSError:
                    pass

    def upsert(self, collection: str, doc: Dict[str, Any]) -> None:
        self._mutate(collection, lambda items: [d for d in items if d.get("id") != doc["id"]] + [doc])

    def remove(self, collection: str, doc_id: str) -> None:
        self._mutate(collection, lambda items: [d for d in items if d.get("id") != doc_id])

    def _mutate(self, collection: str, fn) -> None:
        with self._lock:
            # revision lock: 항상 디스크 최신본 위에서 변경을 적용해 다른 프로세스의 저장을 덮어쓰지 않는다.
            items, disk_rev, _ = self._read_disk(collection)
            new_items = fn(items)
            rev = max(disk_rev, self._revisions.get(collection, 0)) + 1
            self._backup(collection)
            self.atomic_write(self.file_path(collection), {
                "pool": "equip_rent_pool", "collection": collection, "revision": rev,
                "updated_at": now_iso(), "count": len(new_items), "items": new_items,
            })
            self._cache[collection] = new_items
            self._revisions[collection] = rev
            self._mtimes[collection] = os.path.getmtime(self.file_path(collection))

    def snapshot(self) -> Dict[str, Any]:
        out = {}
        for f in sorted(os.listdir(self.pool_dir)):
            if f.endswith(".json") and not f.startswith("_"):
                c = f[:-5]
                out[c] = {"count": len(self.load(c)), "revision": self._revisions.get(c, 0)}
        return out


_POOL: Optional[EquipPool] = None
_POOL_LOCK = threading.Lock()


def pool() -> EquipPool:
    global _POOL
    with _POOL_LOCK:
        wanted = os.path.abspath(os.getenv("EQUIP_POOL_DIR") or DEFAULT_POOL_DIR)
        if _POOL is None or _POOL.pool_dir != wanted:
            _POOL = EquipPool(wanted)
        return _POOL


def use_pool(pool_dir: str) -> EquipPool:
    """테스트·도구용: 풀 경로를 바꾼다."""
    global _POOL
    os.environ["EQUIP_POOL_DIR"] = pool_dir
    with _POOL_LOCK:
        _POOL = EquipPool(pool_dir)
        return _POOL


T = TypeVar("T", bound="PoolObj")


class PoolObj(BaseModel):
    """모든 EquipRent 도메인 객체의 부모. 저장/삭제/조회를 스스로 책임진다."""

    model_config = ConfigDict(extra="allow", validate_assignment=False)
    collection: ClassVar[str] = ""
    id_prefix: ClassVar[str] = "obj"

    id: str = ""
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)

    def save(self: T) -> T:
        if not self.id:
            self.id = f"{self.id_prefix}_{uuid4().hex[:10]}"
        self.updated_at = now_iso()
        pool().upsert(self.collection, self.model_dump(mode="json"))
        return self

    def delete(self) -> None:
        pool().remove(self.collection, self.id)

    @classmethod
    def all(cls: Type[T]) -> List[T]:
        return [cls.model_validate(d) for d in pool().load(cls.collection)]

    @classmethod
    def find(cls: Type[T], **filters: Any) -> List[T]:
        return [o for o in cls.all() if all(getattr(o, k, None) == v for k, v in filters.items())]

    @classmethod
    def first(cls: Type[T], **filters: Any) -> Optional[T]:
        found = cls.find(**filters)
        return found[0] if found else None

    @classmethod
    def get(cls: Type[T], obj_id: str) -> Optional[T]:
        for d in pool().load(cls.collection):
            if d.get("id") == obj_id:
                return cls.model_validate(d)
        return None

    @classmethod
    def must(cls: Type[T], obj_id: str) -> T:
        obj = cls.get(obj_id)
        if obj is None:
            raise NotFound(f"{cls.__name__} '{obj_id}' 을(를) 찾을 수 없습니다.", hint="목록을 새로고침한 뒤 다시 선택해 주세요.")
        return obj

    @classmethod
    def count(cls, **filters: Any) -> int:
        return len(cls.find(**filters)) if filters else len(pool().load(cls.collection))
