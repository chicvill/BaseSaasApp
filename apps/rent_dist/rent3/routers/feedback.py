"""
apps/rent_dist/rent3/routers/feedback.py — 댓글 · 개선 사항 소통함 REST API.

마운트 경로: /api/rent3/feedback
- 누구나(방문자·임차인·임대인·관리자) 글과 댓글을 읽고 의견을 남길 수 있다.
- 로그인 사용자는 역할·표시명(예: 관리자, 시크빌[임대인], 시크빌[201호])이 자동 부여된다.
- 상태 변경(접수됨 → 검토 중 → 반영 완료)은 관리인 전용, 삭제는 본인(로그인 작성자) 또는 관리인만 허용한다.
"""
from __future__ import annotations

from typing import Any, Dict, Optional
from uuid import uuid4

from fastapi import APIRouter, Request
from pydantic import BaseModel

from core.errors import DomainError, Forbidden, NotFound

from ..._rent3_core import Building, Lessor, Tenant, ensure_pool_seeded, normalize_branch_id
from ..._rent3_core.authz import LESSOR_ROLES, claims_from, client_ip, is_admin
from ..._rent3_core.feedback import (
    FEEDBACK_CATEGORIES,
    FEEDBACK_STATUSES,
    FeedbackPost,
    check_rate_limit,
    now_iso,
    public_post,
)

router = APIRouter(prefix="/feedback", tags=["rent3-feedback"])


class FeedbackCreateReq(BaseModel):
    category: str = "개선 제안"
    title: str = ""
    body: str
    author_name: str = ""
    source_app: str = "rent3"


class FeedbackReplyReq(BaseModel):
    body: str
    author_name: str = ""


class FeedbackStatusReq(BaseModel):
    status: str


def _bldg_name(branch: str) -> str:
    b_id = normalize_branch_id(branch)
    b = Building.first(branch=b_id) if b_id else None
    return (b.building_name if b and b.building_name else b_id) or "건물"


def _resolve_viewer(request: Request, fallback_name: str = "") -> Dict[str, Any]:
    ensure_pool_seeded()
    c = claims_from(request)
    nick = str(fallback_name or "").strip()[:24]
    if not c:
        return {
            "role": "visitor",
            "uid": "",
            "name": nick or "방문자",
            "is_admin": False,
        }
    role = str(c.get("r") or "")
    uid = str(c.get("u") or "")
    if is_admin(c):
        return {
            "role": "admin",
            "uid": uid or "admin",
            "name": "관리자",
            "is_admin": True,
        }
    if role in LESSOR_ROLES:
        b_id = normalize_branch_id(c.get("b"))
        lsr_id = uid.removeprefix("lessor:")
        lsr = Lessor.get(lsr_id) or Lessor.for_branch(b_id)
        b_name = _bldg_name(lsr.branch if lsr else b_id)
        return {
            "role": "lessor",
            "uid": uid,
            "name": nick or f"{b_name}[임대인]",
            "is_admin": False,
        }
    if role == "tenant":
        t_id = uid.removeprefix("tenant:")
        t = Tenant.get(t_id)
        if t is not None:
            b_name = _bldg_name(t.branch)
            room_no = str(t.room_no or "").strip()
            default_lbl = f"{b_name}[{room_no}호]" if room_no else (t.name or "임차인")
            return {
                "role": "tenant",
                "uid": uid,
                "name": nick or default_lbl,
                "is_admin": False,
            }
    return {
        "role": "visitor",
        "uid": uid,
        "name": nick or "방문자",
        "is_admin": False,
    }


@router.get("")
def list_feedback(
    request: Request,
    category: Optional[str] = None,
    status: Optional[str] = None,
) -> Dict[str, Any]:
    """댓글 · 개선 사항 목록 조회 (최신순)."""
    viewer = _resolve_viewer(request)
    all_posts = sorted(FeedbackPost.all(), key=lambda p: str(p.created_at or ""), reverse=True)

    counts = {st: 0 for st in FEEDBACK_STATUSES}
    for p in all_posts:
        if p.status in counts:
            counts[p.status] += 1

    filtered = all_posts
    if category and category in FEEDBACK_CATEGORIES:
        filtered = [p for p in filtered if p.category == category]
    if status and status in FEEDBACK_STATUSES:
        filtered = [p for p in filtered if p.status == status]

    return {
        "success": True,
        "total": len(all_posts),
        "filtered_total": len(filtered),
        "counts": counts,
        "categories": list(FEEDBACK_CATEGORIES),
        "statuses": list(FEEDBACK_STATUSES),
        "viewer": {
            "role": viewer["role"],
            "name": viewer["name"],
            "is_admin": viewer["is_admin"],
        },
        "items": [
            public_post(p, viewer_uid=viewer["uid"], viewer_is_admin=viewer["is_admin"])
            for p in filtered[:100]
        ],
    }


@router.post("")
def create_feedback(req: FeedbackCreateReq, request: Request) -> Dict[str, Any]:
    """새 댓글 · 개선 사항 등록."""
    viewer = _resolve_viewer(request, fallback_name=req.author_name)
    rate_key = viewer["uid"] or client_ip(request)
    if not viewer["is_admin"] and not check_rate_limit(f"fb_post:{rate_key}"):
        raise DomainError("잠시 후 다시 작성해 주세요. (시간당 등록 한도 초과)")

    cat = str(req.category or "").strip()
    if cat not in FEEDBACK_CATEGORIES:
        cat = FEEDBACK_CATEGORIES[0]

    body = str(req.body or "").strip()
    if len(body) < 2:
        raise DomainError("내용을 2자 이상 입력해 주세요.")
    if len(body) > 1000:
        raise DomainError("내용은 1,000자 이하로 입력해 주세요.")

    title = str(req.title or "").strip()[:80]
    src = str(req.source_app or "rent3").strip()[:32] or "rent3"

    post = FeedbackPost(
        category=cat,
        title=title,
        body=body,
        author_name=viewer["name"],
        author_role=viewer["role"],
        author_uid=viewer["uid"],
        source_app=src,
        status="접수됨",
        likes=0,
        replies=[],
    ).save(action="feedback_create", app_source=src)

    return {
        "success": True,
        "message": "소중한 의견이 등록되었습니다.",
        "item": public_post(post, viewer_uid=viewer["uid"], viewer_is_admin=viewer["is_admin"]),
    }


@router.post("/{post_id}/replies")
def add_feedback_reply(post_id: str, req: FeedbackReplyReq, request: Request) -> Dict[str, Any]:
    """게시글에 댓글/답변 추가."""
    viewer = _resolve_viewer(request, fallback_name=req.author_name)
    post = FeedbackPost.get(post_id)
    if not post:
        raise NotFound("해당 게시글을 찾을 수 없습니다.")

    rate_key = viewer["uid"] or client_ip(request)
    if not viewer["is_admin"] and not check_rate_limit(f"fb_reply:{rate_key}"):
        raise DomainError("잠시 후 다시 댓글을 작성해 주세요.")

    body = str(req.body or "").strip()
    if len(body) < 1:
        raise DomainError("댓글 내용을 입력해 주세요.")
    if len(body) > 500:
        raise DomainError("댓글은 500자 이하로 입력해 주세요.")

    reply = {
        "id": f"fbr_{uuid4().hex[:8]}",
        "author_name": viewer["name"],
        "author_role": viewer["role"],
        "body": body,
        "created_at": now_iso(),
    }
    post.replies = list(post.replies or []) + [reply]
    if viewer["is_admin"] and post.status == "접수됨":
        post.status = "검토 중"
    post.save(action="feedback_reply", app_source="rent3_feedback")

    return {
        "success": True,
        "message": "댓글을 등록했습니다.",
        "item": public_post(post, viewer_uid=viewer["uid"], viewer_is_admin=viewer["is_admin"]),
    }


@router.post("/{post_id}/like")
def like_feedback(post_id: str, request: Request) -> Dict[str, Any]:
    """공감(👍) 카운트 증가."""
    viewer = _resolve_viewer(request)
    post = FeedbackPost.get(post_id)
    if not post:
        raise NotFound("해당 게시글을 찾을 수 없습니다.")
    post.likes = int(post.likes or 0) + 1
    post.save(action="feedback_like", app_source="rent3_feedback")
    return {
        "success": True,
        "likes": post.likes,
        "item": public_post(post, viewer_uid=viewer["uid"], viewer_is_admin=viewer["is_admin"]),
    }


@router.patch("/{post_id}/status")
def update_feedback_status(post_id: str, req: FeedbackStatusReq, request: Request) -> Dict[str, Any]:
    """관리자 전용 처리 상태 변경 (접수됨 / 검토 중 / 반영 완료)."""
    viewer = _resolve_viewer(request)
    if not viewer["is_admin"]:
        raise Forbidden("처리 상태 변경은 관리자만 할 수 있습니다.")
    post = FeedbackPost.get(post_id)
    if not post:
        raise NotFound("해당 게시글을 찾을 수 없습니다.")
    st = str(req.status or "").strip()
    if st not in FEEDBACK_STATUSES:
        raise DomainError(f"허용되지 않은 상태입니다. ({', '.join(FEEDBACK_STATUSES)})")
    post.status = st
    post.save(action="feedback_status", app_source="rent3_admin")
    return {
        "success": True,
        "message": f"상태를 '{st}'(으)로 변경했습니다.",
        "item": public_post(post, viewer_uid=viewer["uid"], viewer_is_admin=True),
    }


@router.delete("/{post_id}")
def delete_feedback(post_id: str, request: Request) -> Dict[str, Any]:
    """게시글 삭제 (관리자 또는 본인 작성글)."""
    viewer = _resolve_viewer(request)
    post = FeedbackPost.get(post_id)
    if not post:
        raise NotFound("해당 게시글을 찾을 수 없습니다.")
    allowed = viewer["is_admin"] or (viewer["uid"] and post.author_uid and viewer["uid"] == post.author_uid)
    if not allowed:
        raise Forbidden("본인이 작성한 글 또는 관리자만 삭제할 수 있습니다.")
    post.delete(action="feedback_delete", app_source="rent3_feedback")
    return {"success": True, "deleted": post_id}
