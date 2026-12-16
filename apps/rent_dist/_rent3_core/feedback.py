"""
apps/rent_dist/_rent3_core/feedback.py — 사용자 댓글 · 개선 사항 소통함 도메인 모델 (JSON Data Pool).

- 포털(/rent3), 임대인(/rent3_lessor), 임차인(/rent3_tenant), 관리인(/rent3_admin), 홍보 허브(/rent3_promo)
  어디서나 퀵 메뉴의 [💡 댓글 · 개선 사항 접수]를 통해 의견을 남기고 댓글로 소통한다.
- 개인 전화번호·비밀번호·계좌번호 등 민감 정보는 저장하거나 노출하지 않는다.
"""
from __future__ import annotations

import threading
import time
from datetime import datetime
from typing import Any, ClassVar, Dict, List
from uuid import uuid4

from pydantic import Field

from .pool import PoolObj

FEEDBACK_CATEGORIES = ("개선 제안", "오류 신고", "이용 후기", "질문 · 소통")
FEEDBACK_STATUSES = ("접수됨", "검토 중", "반영 완료")

_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: Dict[str, List[float]] = {}
RATE_WINDOW_SEC = 3600
RATE_MAX_PER_HOUR = 30


def fmt_ymdh(iso: Any) -> str:
    s = str(iso or "")
    if len(s) >= 16:
        return f"{s[:4]}.{s[5:7]}.{s[8:10]} {s[11:16]}"
    return s


def now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def check_rate_limit(key: str) -> bool:
    """IP/계정 기준 시간당 스팸 방지 (True=허용, False=초과)."""
    now = time.time()
    cutoff = now - RATE_WINDOW_SEC
    with _RATE_LOCK:
        hits = [ts for ts in _RATE_BUCKETS.get(key, []) if ts > cutoff]
        if len(hits) >= RATE_MAX_PER_HOUR:
            _RATE_BUCKETS[key] = hits
            return False
        hits.append(now)
        _RATE_BUCKETS[key] = hits
        return True


def reset_rate_limits() -> None:
    with _RATE_LOCK:
        _RATE_BUCKETS.clear()


class FeedbackPost(PoolObj):
    """사용자 댓글 · 개선 사항 접수 글 (답글 목록 포함)."""
    collection: ClassVar[str] = "ops"
    label: ClassVar[str] = "댓글·개선사항"

    id: str = Field(default_factory=lambda: f"fb_{uuid4().hex[:8]}")
    category: str = "개선 제안"
    title: str = ""
    body: str = ""
    author_name: str = "방문자"
    author_role: str = "visitor"      # visitor | tenant | lessor | admin
    author_uid: str = ""              # 내부 권한 검사용 (외부 응답 비노출)
    source_app: str = "rent3"
    status: str = "접수됨"            # 접수됨 | 검토 중 | 반영 완료
    likes: int = 0
    replies: List[Dict[str, Any]] = Field(default_factory=list)

    def summary(self) -> str:
        head = (self.title or self.body or "").strip().replace("\n", " ")[:28]
        return f"[{self.category}] {head}"


def public_post(post: FeedbackPost, viewer_uid: str = "", viewer_is_admin: bool = False) -> Dict[str, Any]:
    """공개 응답 직렬화 (author_uid 등 내부 식별자 비노출)."""
    replies_out = []
    for rp in (post.replies or []):
        replies_out.append({
            "id": str(rp.get("id") or ""),
            "author_name": str(rp.get("author_name") or "방문자"),
            "author_role": str(rp.get("author_role") or "visitor"),
            "body": str(rp.get("body") or ""),
            "created_at": str(rp.get("created_at") or ""),
            "display_at": fmt_ymdh(rp.get("created_at") or ""),
        })
    can_del = bool(viewer_is_admin or (viewer_uid and post.author_uid and viewer_uid == post.author_uid))
    return {
        "id": post.id,
        "category": post.category,
        "title": post.title,
        "body": post.body,
        "author_name": post.author_name,
        "author_role": post.author_role,
        "source_app": post.source_app,
        "status": post.status,
        "likes": int(post.likes or 0),
        "replies": replies_out,
        "reply_count": len(replies_out),
        "created_at": post.created_at,
        "display_at": fmt_ymdh(post.created_at),
        "can_delete": can_del,
    }
