"""
apps/YTDownloader/backend/routers/download.py
Video download router.
"""
import os
import re
import time
import shutil
import threading
import datetime
import logging
import urllib.parse
from fastapi import APIRouter, Depends, HTTPException, BackgroundTasks
from fastapi.responses import Response, FileResponse
from starlette.background import BackgroundTask
from sqlalchemy.orm import Session
from ..db.database import get_db, SessionLocal, engine, Base
from ..db import models
from ..schemas import DownloadRequest, DownloadResponse
from ..services.ytdlp_engine import ytdlp_engine
from ..services.ai_transcribe import ai_transcribe_engine
from ..config import settings

logger = logging.getLogger("ytdownloader")

# DB 테이블 및 컬럼 자동 마이그레이션 보장
try:
    Base.metadata.create_all(bind=engine)
    from sqlalchemy import text
    with engine.connect() as conn:
        for col_name, col_type in [
            ("progress", "FLOAT DEFAULT 0.0"),
            ("speed", "VARCHAR(50)"),
            ("eta", "VARCHAR(50)"),
            ("session_id", "VARCHAR(100)"),
        ]:
            try:
                conn.execute(text(f"ALTER TABLE download_jobs ADD COLUMN {col_name} {col_type}"))
                conn.commit()
            except Exception:
                pass
except Exception as e:
    import logging
    logging.getLogger("ytdownloader").warning(f"DB 테이블/컬럼 마이그레이션 확인: {e}")

from shared.auth import YTDownloadAuthSession, resolve_session_user
from fastapi import Request, Header
from typing import Optional

def get_ytdl_session(
    request: Request,
    x_session_id: Optional[str] = Header(None, alias="X-Session-ID"),
    authorization: Optional[str] = Header(None, alias="Authorization"),
) -> YTDownloadAuthSession:
    """클라이언트 고유 세션 객체 의존성 주입 (정회원/게스트 공통)"""
    sess = resolve_session_user(
        request=request,
        app_id="ytdownload",
        session_cls=YTDownloadAuthSession,
        x_session_id=x_session_id,
        authorization=authorization,
    )
    sess.download_root = settings.DOWNLOADS_DIR
    return sess

router = APIRouter(prefix="", tags=["YouTube Downloader"])


@router.get("/jobs", response_model=list[DownloadResponse])
def list_download_jobs(
    session: YTDownloadAuthSession = Depends(get_ytdl_session),
    db: Session = Depends(get_db)
):
    """현재 접속 클라이언트 세션의 작업 목록만 격리 조회"""
    try:
        q = db.query(models.DownloadJob)
        if session.session_id:
            # 해당 세션의 다운로드 작업만 필터링 (동시 접속자 간 혼선 100% 방지)
            q = q.filter(
                (models.DownloadJob.session_id == session.session_id) |
                (models.DownloadJob.session_id == None)  # 이전 레거시 작업 호환
            )
        return q.order_by(models.DownloadJob.created_at.desc()).limit(20).all()
    except Exception as e:
        try:
            Base.metadata.create_all(bind=engine)
            return db.query(models.DownloadJob).order_by(models.DownloadJob.created_at.desc()).limit(20).all()
        except Exception:
            return []


@router.post("/preview")
def preview_video(payload: DownloadRequest):
    if not payload.url:
        raise HTTPException(status_code=400, detail="유튜브 URL을 입력해주세요.")
    try:
        info = ytdlp_engine.get_video_info(payload.url)
        return info
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"영상 정보를 불러올 수 없습니다: {str(e)}")


def _remove_partial_files(directory: Optional[str]) -> int:
    """지정 폴더 내 오류/중단 찌꺼기 파일(.part, .ytdl, .temp 등) 삭제"""
    if not directory or not os.path.isdir(directory):
        return 0
    removed = 0
    partial_suffixes = (".part", ".ytdl", ".temp", ".tmp")
    frag_pattern = re.compile(r"\.f\d+\.(mp4|webm|m4a)$", re.IGNORECASE)
    try:
        for fname in os.listdir(directory):
            fpath = os.path.join(directory, fname)
            if not os.path.isfile(fpath):
                continue
            low = fname.lower()
            if low.endswith(partial_suffixes) or frag_pattern.search(fname):
                try:
                    os.remove(fpath)
                    removed += 1
                except Exception:
                    pass
    except Exception:
        pass
    return removed


def purge_error_leftovers(db: Session, session_id: Optional[str], session_dir: Optional[str]) -> None:
    """다운로드 시작 전 오류 찌꺼기 파일과 실패·방치된 작업 레코드를 자동 정리"""
    # 1) 현재 세션 폴더의 중단/부분 파일 삭제
    _remove_partial_files(session_dir)

    # 2) 전체 세션 폴더에서 30분 이상 방치된 임시 파일 정리
    sessions_root = os.path.join(settings.DOWNLOADS_DIR, "sessions")
    now_ts = time.time()
    if os.path.isdir(sessions_root):
        try:
            for s_name in os.listdir(sessions_root):
                s_path = os.path.join(sessions_root, s_name)
                if not os.path.isdir(s_path):
                    continue
                _remove_partial_files(s_path)
                for fname in os.listdir(s_path):
                    fpath = os.path.join(s_path, fname)
                    try:
                        if os.path.isfile(fpath) and (now_ts - os.path.getmtime(fpath)) > 1800:
                            os.remove(fpath)
                    except Exception:
                        pass
                # 빈 세션 폴더 정리 (현재 세션 제외)
                try:
                    if s_name != session_id and not os.listdir(s_path):
                        os.rmdir(s_path)
                except Exception:
                    pass
        except Exception:
            pass

    # 3) 현재 세션의 FAILED 레코드 및 15분 이상 멈춘 PENDING/DOWNLOADING 레코드 삭제
    try:
        stale_cutoff = datetime.datetime.utcnow() - datetime.timedelta(minutes=15)
        q_failed = db.query(models.DownloadJob).filter(models.DownloadJob.status == "FAILED")
        if session_id:
            q_failed = q_failed.filter(
                (models.DownloadJob.session_id == session_id) |
                (models.DownloadJob.session_id == None)
            )
        q_failed.delete(synchronize_session=False)

        q_stale = db.query(models.DownloadJob).filter(
            models.DownloadJob.status.in_(["PENDING", "DOWNLOADING"]),
            models.DownloadJob.created_at < stale_cutoff,
        )
        if session_id:
            q_stale = q_stale.filter(models.DownloadJob.session_id == session_id)
        q_stale.delete(synchronize_session=False)
        db.commit()
    except Exception as e:
        db.rollback()
        logger.warning(f"오류 찌꺼기 DB 정리 중 경고: {e}")


def _remove_disk_file_and_dir(file_path: str) -> None:
    """디스크의 임시 파일과 비어 있는 상위 세션 폴더를 정리한다."""
    for _ in range(3):
        try:
            if file_path and os.path.exists(file_path):
                os.remove(file_path)
            break
        except Exception:
            time.sleep(0.3)

    try:
        parent = os.path.dirname(file_path)
        if parent and os.path.isdir(parent) and not os.listdir(parent):
            os.rmdir(parent)
    except Exception:
        pass


def _delete_file_after_send(file_path: str, job_id: int, delay_sec: float = 15.0) -> None:
    """사용자에게 파일 전송이 끝난 뒤 DB 상태를 갱신하고, 모바일 다운로드 매니저 재시도 유예 시간 후 서버 임시 파일을 자동 삭제."""
    # DB 상태 DELIVERED로 우선 갱신
    db = SessionLocal()
    try:
        job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
        if job and job.status != "DELIVERED":
            job.status = "DELIVERED"
            db.commit()
    except Exception:
        pass
    finally:
        db.close()

    if delay_sec and delay_sec > 0:
        t = threading.Timer(delay_sec, _remove_disk_file_and_dir, args=(file_path,))
        t.daemon = True
        t.start()
    else:
        _remove_disk_file_and_dir(file_path)


def process_download_background(job_id: int, url: str, mode: str, quality: str, target_dir: str = None):
    db = SessionLocal()
    try:
        job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
        if not job:
            return
        job.status = "DOWNLOADING"
        job.progress = 5.0
        db.commit()

        # 사전 메타데이터 조회 (제목/채널/설명)
        info = {}
        try:
            info = ytdlp_engine.get_video_info(url) or {}
            if info.get("title") and (not job.title or job.title == "Processing..."):
                job.title = info["title"]
                db.commit()
        except Exception:
            pass

        # A) AI 요약 전용 모드: 영상 파일 다운로드 없이 즉시 AI 요약 생성
        if mode == "summary":
            job.progress = 50.0
            db.commit()
            title = info.get("title") or job.title or "YouTube Video"
            summary_text = ai_transcribe_engine.summarize_video_content(
                video_title=title,
                uploader=info.get("uploader", ""),
                description=info.get("description", ""),
            )
            job.title = title
            job.ai_summary = summary_text
            job.filename = None
            job.file_size_mb = 0.0
            job.progress = 100.0
            job.speed = None
            job.eta = None
            job.status = "COMPLETED"
            db.commit()
            return

        # B) 원본 다운로드 (video / audio) 또는 원본 + AI 요약 (video_summary)
        last_update = [0.0]
        last_percent = [0.0]

        def on_progress(percent: float, speed: str, eta: str, title: str = None):
            now = time.time()
            if (now - last_update[0] >= 0.3) or (abs(percent - last_percent[0]) >= 1.5) or percent >= 100.0:
                last_update[0] = now
                last_percent[0] = percent
                try:
                    p_db = SessionLocal()
                    p_job = p_db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
                    if p_job and p_job.status == "DOWNLOADING":
                        p_job.progress = percent
                        if speed:
                            p_job.speed = speed
                        if eta:
                            p_job.eta = eta
                        if title and (not p_job.title or p_job.title == "Processing..."):
                            p_job.title = title
                        p_db.commit()
                    p_db.close()
                except Exception:
                    pass

        dl_mode = "audio" if mode == "audio" else "video"
        result = ytdlp_engine.download_media(
            url=url, mode=dl_mode, quality=quality,
            progress_callback=on_progress,
            target_dir=target_dir
        )
        job.title = result["title"]
        job.filename = result["filename"]
        job.file_size_mb = result["size_mb"]
        job.progress = 95.0 if mode == "video_summary" else 100.0
        job.speed = None
        job.eta = None

        if mode == "video_summary":
            try:
                job.ai_summary = ai_transcribe_engine.summarize_video_content(
                    video_title=result["title"],
                    uploader=info.get("uploader", ""),
                    description=info.get("description", ""),
                )
            except Exception:
                pass

        job.progress = 100.0
        job.status = "COMPLETED"
        db.commit()
    except Exception as e:
        # 오류 발생 시 디스크에 남은 부분 찌꺼기 파일 즉시 삭제
        _remove_partial_files(target_dir)
        try:
            job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
            if job:
                job.status = "FAILED"
                job.error_message = str(e)[:250]
                db.commit()
        except Exception:
            pass
    finally:
        db.close()


@router.post("/process", response_model=DownloadResponse)
def trigger_download(
    payload: DownloadRequest,
    background_tasks: BackgroundTasks,
    session: YTDownloadAuthSession = Depends(get_ytdl_session),
    db: Session = Depends(get_db)
):
    if not payload.url:
        raise HTTPException(status_code=400, detail="유튜브 URL을 입력해주세요.")

    # 세션 전용 디렉토리 확보 + 기존 오류 찌꺼기 자동 정리
    session_dir = session.ensure_session_dir()
    purge_error_leftovers(db=db, session_id=session.session_id, session_dir=session_dir)

    job = models.DownloadJob(
        url=payload.url,
        mode=payload.mode,
        quality=payload.quality,
        status="PENDING",
        session_id=session.session_id,  # 해당 클라이언트 세션 ID 바인딩
    )
    try:
        db.add(job)
        db.commit()
        db.refresh(job)
    except Exception:
        db.rollback()
        try:
            Base.metadata.create_all(bind=engine)
            db.add(job)
            db.commit()
            db.refresh(job)
        except Exception as err:
            raise HTTPException(status_code=500, detail=f"작업 등록 실패: {str(err)}")

    background_tasks.add_task(
        process_download_background,
        job_id=job.id,
        url=payload.url,
        mode=payload.mode,
        quality=payload.quality,
        target_dir=session_dir,  # 세션별 격리 폴더로 직접 다운로드!
    )

    return job


@router.post("/session/cleanup")
def cleanup_session(
    session: YTDownloadAuthSession = Depends(get_ytdl_session),
    db: Session = Depends(get_db)
):
    """
    클라이언트 접속 종료(창 닫기/이탈) 또는 초기화 버튼 클릭 시
    해당 session_id의 임시 다운로드 폴더만 선별 삭제하고 DB 레코드를 정리합니다.
    동시 접속 중인 타 사용자의 임시 파일은 100% 안전하게 보존됩니다.
    """
    cleaned_dir = session.cleanup()
    try:
        if session.session_id:
            db.query(models.DownloadJob).filter(models.DownloadJob.session_id == session.session_id).delete()
            db.commit()
    except Exception:
        pass
    return {
        "status": "ok",
        "session_id": session.session_id,
        "cleaned_disk": cleaned_dir
    }


@router.get("/status/{job_id}", response_model=DownloadResponse)
def get_download_status(job_id: int, db: Session = Depends(get_db)):
    job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="다운로드 작업을 찾을 수 없습니다.")
    return job


import re
import urllib.parse
from shared.core.responses import safe_file_response, build_safe_content_disposition

# 호환성을 위한 별칭 제공 (기존 모듈 호환)
safe_content_disposition = build_safe_content_disposition


def locate_disk_file(filename: str, session_id: Optional[str] = None) -> Optional[str]:
    """세션 격리 디렉토리를 우선 탐색한 후 기본 폴더를 검색하는 파일 위치 확인기"""
    if session_id:
        sess_candidate = os.path.join(settings.DOWNLOADS_DIR, "sessions", session_id, filename)
        if os.path.exists(sess_candidate):
            return sess_candidate

    # 세션 하위 폴더 전체 검색
    sessions_root = os.path.join(settings.DOWNLOADS_DIR, "sessions")
    if os.path.exists(sessions_root):
        for s_folder in os.listdir(sessions_root):
            cand = os.path.join(sessions_root, s_folder, filename)
            if os.path.exists(cand):
                return cand

    return settings.locate_file(filename, sub_dir="downloads")


def _is_tiny_range_probe(range_header: Optional[str]) -> bool:
    """모바일/Chrome 다운로드 매니저가 파일 크기 확인용으로 보내는 1~2바이트 Range 프로브 요청 여부."""
    if not range_header:
        return False
    m = re.match(r"^\s*bytes=(\d+)-(\d+)\s*$", range_header, re.IGNORECASE)
    if not m:
        return False
    start, end = int(m.group(1)), int(m.group(2))
    return start == 0 and end <= 1


@router.get("/file/{job_id}")
def download_file(job_id: int, request: Request, db: Session = Depends(get_db)):
    job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
    if not job or job.status not in ("COMPLETED", "DELIVERED") or not job.filename:
        raise HTTPException(status_code=404, detail="파일이 아직 준비되지 않았거나 이미 정리되었습니다.")

    file_path = locate_disk_file(job.filename, session_id=job.session_id)
    if not file_path or not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="이미 내 기기로 저장 후 서버에서 자동 삭제된 파일입니다.")

    resp = safe_file_response(
        path=file_path,
        filename=os.path.basename(file_path),
        as_attachment=True
    )
    # 1~2바이트 프로브 요청은 삭제 예약을 건너뛰고, 본 전송 완료 후 15초 유예를 거쳐 서버 임시 파일을 삭제
    if not _is_tiny_range_probe(request.headers.get("range")):
        resp.background = BackgroundTask(_delete_file_after_send, file_path, job_id, 15.0)
    return resp


@router.get("/stream/{job_id}")
def stream_file(job_id: int, db: Session = Depends(get_db)):
    """플레이어 재생 전용 스트리밍 (inline Content-Disposition 및 Range 지원)"""
    job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
    if not job or not job.filename:
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")

    file_path = locate_disk_file(job.filename, session_id=job.session_id)
    if not file_path or not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="다운로드된 파일을 디스크에서 찾을 수 없습니다.")

    return safe_file_response(
        path=file_path,
        filename=os.path.basename(file_path),
        as_attachment=False
    )


@router.get("/summary-file/{job_id}")
def download_summary_file(job_id: int, db: Session = Depends(get_db)):
    """AI 요약 마크다운 (.md) 파일 다운로드"""
    job = db.query(models.DownloadJob).filter(models.DownloadJob.id == job_id).first()
    if not job or not job.ai_summary:
        raise HTTPException(status_code=404, detail="AI 요약 내용이 준비되지 않았습니다.")

    title = job.title or "ai_summary"
    safe_title = re.sub(r'[\\/*?:"<>|]', '_', title)
    summary_filename = f"{safe_title}_요약.md"
    cd_header = safe_content_disposition(summary_filename, as_attachment=True)

    if job.mode == "summary" and job.status == "COMPLETED":
        job.status = "DELIVERED"
        db.commit()

    return Response(
        content=job.ai_summary.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": cd_header}
    )
