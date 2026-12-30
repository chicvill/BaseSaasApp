"""
apps/files/backend/routers/files_router.py
FastAPI router for MQnet Files Hub adhering to NEW_APP_DEVELOPMENT_GUIDE.md.
"""
import os
import shutil
import asyncio
import urllib.parse
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Request, UploadFile, File, Form, Query
from fastapi.responses import JSONResponse, FileResponse
import aiofiles  # type: ignore[import-untyped]

from apps.files.backend.config import settings
from apps.files.backend.services import pc_bridge
from apps.files.backend.schemas import (
    FolderListResponse,
    MkdirRequest,
    RenameRequest,
    DeleteRequest,
    BatchTransferRequest,
    SearchResponse,
    OperationResponse,
    SaveTextRequest,
    StorageQuotaResponse,
    UpgradePlanRequest
)
from apps.files.backend.services.files_service import (
    safe_resolve_path,
    list_directory_sync,
    search_files_sync,
    read_text_preview_sync,
    save_text_file_sync,
    get_storage_root,
    format_size,
    force_remove_path
)
from shared.storage.quota import (
    calculate_storage_quota,
    check_upload_quota,
    set_user_plan,
    get_user_plan,
    PLAN_QUOTAS
)
from shared.core.responses import safe_file_response
from shared.core.media_guard import MediaAuthRoute
from shared.auth import BaseAuthSession, resolve_session_user

router = APIRouter(prefix="", tags=["MQnet Files Hub"], route_class=MediaAuthRoute)


def _extract_user_id(request: Request) -> str:
    """세션 객체 기반 사용자 ID 추출 (하위 호환)"""
    session = resolve_session_user(request, app_id="files", session_cls=BaseAuthSession)
    return session.user_id or ""


def get_route_prefix(request: Optional[Request] = None) -> str:
    """
    게이트웨이 서빙(/api/files 또는 /api/filebrowser)과 독립 실행(/api) 동적 판별
    """
    if request:
        p = request.url.path
        if "/filebrowser" in p:
            return "/api/filebrowser"
        if "/files" in p:
            return "/api/files"
    return "/api"


# ─── 내 PC 연결 상태 확인 ───
@router.get("/pc-status")
async def get_pc_status(request: Request, force: int = 0):
    if settings.is_local_storage_host:
        pc_bridge.verify_incoming_bridge_token(request)
    return JSONResponse(pc_bridge.check_pc_status(force=bool(force)))


# ─── 스토리지 사용량 쿼터 및 카테고리별 분석 조회 ───
def _is_drive_root(p: Path) -> bool:
    try:
        return len(p.resolve().parts) <= 1
    except Exception:
        return False


def _fast_drive_quota(root: Path, uid: str) -> StorageQuotaResponse:
    """드라이브 루트(C:\\ 등)는 전체 os.walk 대신 shutil.disk_usage로 즉시 응답"""
    try:
        total, used, _free = shutil.disk_usage(root)
    except Exception:
        total, used = 1, 0
    pct = round((used / total) * 100, 1) if total > 0 else 0.0
    return StorageQuotaResponse(
        user_id=uid,
        plan_tier="pro",
        plan_name=f"내 PC 드라이브 ({root})",
        max_quota_bytes=total,
        max_quota_formatted=format_size(total),
        total_used_bytes=used,
        total_used_formatted=format_size(used),
        usage_percentage=pct,
        is_exceeded=False,
        breakdown=[],
    )


@router.get("/quota", response_model=StorageQuotaResponse)
async def get_storage_quota(
    request: Request,
    scope: str = Query(""),
    user_id: str = Query("")
):
    fwd = await pc_bridge.forward_or_guard(request, "quota")
    if fwd is not None:
        return fwd
    uid = user_id or _extract_user_id(request) or "demo_user"
    root = get_storage_root(scope, uid)
    if _is_drive_root(root):
        return _fast_drive_quota(root, uid)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, calculate_storage_quota, root, uid)


# ─── 플랜 업그레이드 / 전환 (유료 전환 테스트 연동) ───
@router.post("/upgrade-plan", response_model=OperationResponse)
async def upgrade_user_plan(req: UpgradePlanRequest, request: Request):
    uid = req.user_id or _extract_user_id(request) or "demo_user"
    new_tier = set_user_plan(uid, req.plan_tier)
    plan_info = PLAN_QUOTAS[new_tier]
    return OperationResponse(
        success=True,
        message=f"'{plan_info['name']}'({plan_info['formatted']})으로 성공적으로 변경되었습니다.",
        data={"user_id": uid, "plan_tier": new_tier, "max_quota": plan_info["formatted"]}
    )


# ─── 디렉토리 및 파일 목록 조회 ───
@router.get("/list", response_model=FolderListResponse)
async def list_files(
    request: Request,
    folder: str = Query("", description="상대 폴더 경로"),
    scope: str = Query("", description="스토리지 범위 (files, all, photos, downloads)")
):
    fwd = await pc_bridge.forward_or_guard(request, "list")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, list_directory_sync, folder, scope, uid)


# ─── 파일 검색 ───
@router.get("/search", response_model=SearchResponse)
async def search_files(
    request: Request,
    q: str = Query(..., min_length=1),
    folder: str = Query(""),
    scope: str = Query("")
):
    fwd = await pc_bridge.forward_or_guard(request, "search")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    loop = asyncio.get_running_loop()
    results = await loop.run_in_executor(None, search_files_sync, q, folder, scope, uid)
    return SearchResponse(query=q, results=results, count=len(results))


# ─── 파일 다운로드 (안전한 RFC 5987 한글 파일명 헤더) ───
@router.get("/download")
async def download_file(
    request: Request,
    path: str = Query(..., description="파일 상대 경로"),
    scope: str = Query("")
):
    fwd = await pc_bridge.forward_or_guard(request, "download")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    target = safe_resolve_path(path, scope, uid)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="다운로드할 파일을 찾을 수 없습니다.")

    return safe_file_response(str(target), filename=target.name, as_attachment=True)


# ─── 내 PC 기본 앱으로 파일 열기 / 연결 프로그램 선택 (os.startfile + OpenAs_RunDLL) ───
@router.post("/open-local", response_model=OperationResponse)
async def open_file_in_default_app(
    request: Request,
    path: str = Query(..., description="파일 상대 경로"),
    scope: str = Query(""),
    choose_app: bool = Query(False, description="True면 Windows '연결 프로그램 선택' 창을 직접 열기")
):
    fwd = await pc_bridge.forward_or_guard(request, "open-local")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    target = safe_resolve_path(path, scope, uid)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="열려는 파일을 찾을 수 없습니다.")

    import subprocess
    target_str = str(target)

    try:
        if os.name == "nt":
            if choose_app:
                subprocess.Popen(["rundll32.exe", "shell32.dll,OpenAs_RunDLL", target_str])
                return OperationResponse(
                    success=True,
                    message=f"'{target.name}' 연결 프로그램(앱 선택) 창을 열었습니다.",
                    data={"path": path, "name": target.name, "opened_picker": True}
                )
            try:
                os.startfile(target_str)
                return OperationResponse(
                    success=True,
                    message=f"'{target.name}' 파일을 PC 기본 앱으로 열었습니다.",
                    data={"path": path, "name": target.name, "opened_picker": False}
                )
            except OSError as ose:
                # WinError 1155: 확장자에 연결된 기본 앱이 없는 경우 -> Windows 앱 선택 창 자동 호출
                if getattr(ose, "winerror", None) == 1155:
                    subprocess.Popen(["rundll32.exe", "shell32.dll,OpenAs_RunDLL", target_str])
                    return OperationResponse(
                        success=True,
                        message=f"'{target.name}'의 기본 앱이 없어 앱 선택 창을 열었습니다.",
                        data={"path": path, "name": target.name, "opened_picker": True}
                    )
                raise
        else:
            import shutil as _shutil
            if not _shutil.which("xdg-open") or not (os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY")):
                raise HTTPException(status_code=400, detail="헤드리스 Ubuntu 서버 환경에서는 데스크톱 앱 실행을 지원하지 않습니다. 브라우저에서 미리보기/다운로드를 이용해 주세요.")
            subprocess.Popen(["xdg-open", target_str], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return OperationResponse(
                success=True,
                message=f"'{target.name}' 파일을 기본 앱으로 열었습니다.",
                data={"path": path, "name": target.name, "opened_picker": False}
            )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"기본 앱 실행 실패: {str(e)}")


# ─── Windows 탐색기에서 해당 파일/폴더 위치 열기 ───
@router.post("/reveal-local", response_model=OperationResponse)
async def reveal_in_os_explorer(
    request: Request,
    path: str = Query("", description="파일 또는 폴더 상대 경로"),
    scope: str = Query("")
):
    fwd = await pc_bridge.forward_or_guard(request, "reveal-local")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    target = safe_resolve_path(path, scope, uid)
    if not target.exists():
        raise HTTPException(status_code=404, detail="대상을 찾을 수 없습니다.")

    import subprocess
    target_str = str(target)
    try:
        if os.name == "nt":
            if target.is_file():
                subprocess.Popen(["explorer.exe", f"/select,{target_str}"])
            else:
                subprocess.Popen(["explorer.exe", target_str])
        else:
            import shutil as _shutil
            if not _shutil.which("xdg-open") or not (os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY")):
                raise HTTPException(status_code=400, detail="헤드리스 Ubuntu 서버 환경에서는 데스크톱 파일 탐색기 열기를 지원하지 않습니다.")
            open_dir = target_str if target.is_dir() else str(target.parent)
            subprocess.Popen(["xdg-open", open_dir], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return OperationResponse(
            success=True,
            message=f"'{target.name or target_str}' 위치를 탐색기에서 열었습니다.",
            data={"path": path, "full_path": target_str}
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"탐색기 실행 실패: {str(e)}")


# ─── 파일 인라인 스트리밍 / 미리보기 (이미지, 영상, 오디오, PDF) ───
@router.get("/raw")
async def preview_raw_file(
    request: Request,
    path: str = Query(..., description="파일 상대 경로"),
    scope: str = Query("")
):
    fwd = await pc_bridge.forward_or_guard(request, "raw")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    target = safe_resolve_path(path, scope, uid)
    if not target.is_file():
        raise HTTPException(status_code=404, detail="파일을 찾을 수 없습니다.")

    return safe_file_response(str(target), filename=target.name, as_attachment=False)


# ─── 텍스트 / 코드 파일 내용 미리보기 ───
@router.get("/text-preview")
async def preview_text_file(
    request: Request,
    path: str = Query(...),
    scope: str = Query("")
):
    fwd = await pc_bridge.forward_or_guard(request, "text-preview")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, read_text_preview_sync, path, scope, uid)


def _assert_writable_scope(scope: str) -> None:
    if (scope or "").strip().lower() in ("rent3_backup", "rent3"):
        raise HTTPException(
            status_code=403,
            detail="Rent3 백업 보관함은 데이터 보호를 위해 읽기 전용(열람·다운로드 전용)입니다."
        )


# ─── 텍스트 / 코드 파일 내용 저장 / 편집 ───
@router.post("/save-text", response_model=OperationResponse)
async def save_text_file(
    request: Request,
    req: SaveTextRequest,
    scope: str = Query("")
):
    _assert_writable_scope(scope)
    fwd = await pc_bridge.forward_or_guard(request, "save-text")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    loop = asyncio.get_running_loop()
    result = await loop.run_in_executor(None, save_text_file_sync, req.path, req.content, scope, uid)
    return OperationResponse(
        success=True,
        message=f"'{result['name']}' 파일이 성공적으로 저장되었습니다.",
        data=result
    )


# ─── 파일 업로드 (다중 파일 지원 · 브릿지 원문 중계 · 쿼터 사전 검증) ───
@router.post("/upload", response_model=OperationResponse)
async def upload_files(request: Request):
    # 중요: Form/File 파라미터를 시그니처에 선언하면 FastAPI가 forward_or_guard 전에
    # multipart 본문 스트림을 먼저 소비해 request.body()가 빈 바이트(b"")가 된다.
    # 반드시 브릿지 중계 여부를 먼저 처리한 뒤, 로컬 실행일 때만 request.form()을 파싱한다.
    q_scope = (request.query_params.get("scope") or "").strip()
    if q_scope:
        _assert_writable_scope(q_scope)
    fwd = await pc_bridge.forward_or_guard(request, "upload")
    if fwd is not None:
        return fwd

    form_data = await request.form()
    folder = str(form_data.get("folder") or "")
    scope = str(form_data.get("scope") or q_scope or "")
    user_id = str(form_data.get("user_id") or "")
    _assert_writable_scope(scope)

    upload_list = []
    for key in ("files", "file", "upload"):
        items = [it for it in form_data.getlist(key) if hasattr(it, "filename") and getattr(it, "filename", None)]
        if items:
            upload_list.extend(items)
            break
    if not upload_list:
        for _k, it in form_data.multi_items():
            if hasattr(it, "filename") and getattr(it, "filename", None):
                upload_list.append(it)
    if not upload_list:
        raise HTTPException(status_code=400, detail="업로드할 파일이 선택되지 않았습니다.")

    uid = user_id or _extract_user_id(request) or "demo_user"
    target_dir = safe_resolve_path(folder, scope, uid)
    if not target_dir.is_dir():
        raise HTTPException(status_code=400, detail="업로드 대상 폴더가 유효하지 않습니다.")

    # 1. 파일들의 총 크기 사전 검사
    total_incoming_bytes = 0
    file_buffers = []
    for upload in upload_list:
        content = await upload.read()
        sz = len(content)
        if sz > settings.MAX_UPLOAD_SIZE:
            raise HTTPException(
                status_code=413,
                detail=f"'{upload.filename}' 파일 크기가 최대 허용 용량({format_size(settings.MAX_UPLOAD_SIZE)})을 초과했습니다."
            )
        total_incoming_bytes += sz
        file_buffers.append((upload.filename, content))

    root = get_storage_root(scope, uid)
    if settings.is_local_storage_host or _is_drive_root(root):
        # 내 PC / 로컬 스토리지 호스트는 전체 os.walk 대신 디스크 여유 공간을 즉시 확인한다(타임아웃 방지)
        try:
            _tot, _used, free_bytes = shutil.disk_usage(root)
            if free_bytes < total_incoming_bytes:
                raise HTTPException(
                    status_code=507,
                    detail=f"디스크 여유 공간({format_size(free_bytes)})이 부족합니다. (업로드 크기: {format_size(total_incoming_bytes)})"
                )
        except HTTPException:
            raise
        except OSError:
            pass
    else:
        loop = asyncio.get_running_loop()
        quota_check = await loop.run_in_executor(None, check_upload_quota, root, total_incoming_bytes, uid)
        if quota_check["exceeded"]:
            raise HTTPException(
                status_code=403,
                detail={
                    "error": "QUOTA_EXCEEDED",
                    "message": quota_check["message"],
                    "quota_info": quota_check
                }
            )

    # 2. 파일 저장
    saved_files = []
    for fname_orig, content in file_buffers:
        fname = Path(fname_orig or "uploaded_file").name
        dest = target_dir / fname

        counter = 1
        stem = dest.stem
        suffix = dest.suffix
        while dest.exists():
            dest = target_dir / f"{stem}_{counter}{suffix}"
            counter += 1

        async with aiofiles.open(dest, "wb") as out_file:
            await out_file.write(content)

        saved_files.append(dest.name)

    return OperationResponse(
        success=True,
        message=f"{len(saved_files)}개 파일 업로드가 완료되었습니다.",
        data={"files": saved_files, "total_bytes": total_incoming_bytes}
    )


# ─── 새 폴더 생성 ───
@router.post("/mkdir", response_model=OperationResponse)
async def create_folder(req: MkdirRequest, request: Request, scope: str = Query("")):
    _assert_writable_scope(scope)
    fwd = await pc_bridge.forward_or_guard(request, "mkdir")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    base_dir = safe_resolve_path(req.path, scope, uid)
    folder_name = req.folder_name.strip()
    
    if not folder_name or "/" in folder_name or "\\" in folder_name:
        raise HTTPException(status_code=400, detail="유효하지 않은 폴더 이름입니다.")

    new_dir = base_dir / folder_name
    if new_dir.exists():
        raise HTTPException(status_code=409, detail="이미 동일한 이름의 폴더가 존재합니다.")

    new_dir.mkdir(parents=True, exist_ok=True)
    return OperationResponse(
        success=True,
        message=f"'{folder_name}' 폴더가 생성되었습니다.",
        data={"folder_name": folder_name}
    )


# ─── 이름 변경 (파일 또는 폴더) ───
@router.post("/rename", response_model=OperationResponse)
async def rename_item(req: RenameRequest, request: Request, scope: str = Query("")):
    _assert_writable_scope(scope)
    fwd = await pc_bridge.forward_or_guard(request, "rename")
    if fwd is not None:
        return fwd
    uid = _extract_user_id(request)
    target = safe_resolve_path(req.path, scope, uid)
    if not target.exists():
        raise HTTPException(status_code=404, detail="이름을 변경할 항목을 찾을 수 없습니다.")

    new_name = req.new_name.strip()
    if not new_name or "/" in new_name or "\\" in new_name:
        raise HTTPException(status_code=400, detail="유효하지 않은 새 이름입니다.")

    dest = target.parent / new_name
    if dest.exists():
        raise HTTPException(status_code=409, detail="이미 동일한 이름의 항목이 존재합니다.")

    target.rename(dest)
    return OperationResponse(
        success=True,
        message=f"'{target.name}' 항목의 이름이 '{new_name}'(으)로 변경되었습니다.",
        data={"old_name": target.name, "new_name": new_name}
    )


# ─── 삭제 (단일 및 다중 삭제 지원) ───
@router.post("/delete", response_model=OperationResponse)
async def delete_items(req: DeleteRequest, request: Request, scope: str = Query("")):
    _assert_writable_scope(scope)
    fwd = await pc_bridge.forward_or_guard(request, "delete")
    if fwd is not None:
        return fwd
    if not req.paths:
        raise HTTPException(status_code=400, detail="삭제할 항목이 지정되지 않았습니다.")

    deleted = []
    errors = []
    uid = _extract_user_id(request)
    root = get_storage_root(scope, uid)

    for rel_p in req.paths:
        try:
            target = safe_resolve_path(rel_p, scope, uid)
            if target == root:
                errors.append("루트 디렉토리는 삭제할 수 없습니다.")
                continue

            if target.is_dir() or target.is_file():
                force_remove_path(target)
            deleted.append(target.name)
        except Exception as e:
            errors.append(f"{rel_p}: {str(e)}")

    if not deleted and errors:
        raise HTTPException(status_code=500, detail=", ".join(errors))

    return OperationResponse(
        success=True,
        message=f"{len(deleted)}개 항목이 성공적으로 삭제되었습니다." + (f" (실패: {len(errors)})" if errors else ""),
        data={"deleted": deleted, "errors": errors}
    )


def _get_unique_dest_path(dest_dir: Path, original_name: str, is_dir: bool) -> Path:
    dest = dest_dir / original_name
    if not dest.exists():
        return dest
    
    p = Path(original_name)
    stem = p.stem if not is_dir else original_name
    suffix = p.suffix if not is_dir else ""
    counter = 1
    while dest.exists():
        new_name = f"{stem}_copy{f'({counter})' if counter > 1 else ''}{suffix}"
        dest = dest_dir / new_name
        counter += 1
    return dest


def _calc_path_size(p: Path) -> int:
    if p.is_file():
        return p.stat().st_size
    elif p.is_dir():
        total = 0
        for entry in p.rglob('*'):
            if entry.is_file():
                total += entry.stat().st_size
        return total
    return 0


# ─── 복사 (다중 항목 복사 지원 & 쿼터 검증) ───
@router.post("/copy", response_model=OperationResponse)
async def copy_items(req: BatchTransferRequest, request: Request, scope: str = Query("")):
    _assert_writable_scope(scope)
    fwd = await pc_bridge.forward_or_guard(request, "copy")
    if fwd is not None:
        return fwd
    if not req.paths:
        raise HTTPException(status_code=400, detail="복사할 항목이 지정되지 않았습니다.")

    uid = _extract_user_id(request)
    dest_dir = safe_resolve_path(req.dest_folder, scope, uid)
    if not dest_dir.is_dir():
        raise HTTPException(status_code=400, detail="대상 폴더가 존재하지 않거나 유효하지 않습니다.")

    # 1. 원본 파일 크기 합산 및 쿼터 사전 검증
    total_copy_bytes = 0
    src_paths = []
    for rel_p in req.paths:
        try:
            target = safe_resolve_path(rel_p, scope, uid)
            if target.exists():
                src_paths.append(target)
                total_copy_bytes += _calc_path_size(target)
        except Exception:
            pass

    if not src_paths:
        raise HTTPException(status_code=404, detail="복사할 유효한 원본 항목을 찾을 수 없습니다.")

    root = get_storage_root(scope, uid)
    if not _is_drive_root(root):
        quota_check = check_upload_quota(root, total_copy_bytes, uid)
        if quota_check["exceeded"]:
            raise HTTPException(
                status_code=403,
                detail={
                    "error": "QUOTA_EXCEEDED",
                    "message": quota_check["message"],
                    "quota_info": quota_check
                }
            )

    # 2. 복사 수행
    copied = []
    errors = []
    for src in src_paths:
        try:
            is_dir = src.is_dir()
            dest_target = _get_unique_dest_path(dest_dir, src.name, is_dir)
            if is_dir:
                shutil.copytree(src, dest_target)
            else:
                shutil.copy2(src, dest_target)
            copied.append(dest_target.name)
        except Exception as e:
            errors.append(f"{src.name}: {str(e)}")

    if not copied and errors:
        raise HTTPException(status_code=500, detail=", ".join(errors))

    return OperationResponse(
        success=True,
        message=f"{len(copied)}개 항목이 성공적으로 복사되었습니다." + (f" (실패: {len(errors)})" if errors else ""),
        data={"copied": copied, "errors": errors}
    )


# ─── 이동 (다중 항목 이동 지원 & 순환 참조 방지) ───
@router.post("/move", response_model=OperationResponse)
async def move_items(req: BatchTransferRequest, request: Request, scope: str = Query("")):
    _assert_writable_scope(scope)
    fwd = await pc_bridge.forward_or_guard(request, "move")
    if fwd is not None:
        return fwd
    if not req.paths:
        raise HTTPException(status_code=400, detail="이동할 항목이 지정되지 않았습니다.")

    uid = _extract_user_id(request)
    dest_dir = safe_resolve_path(req.dest_folder, scope, uid)
    if not dest_dir.is_dir():
        raise HTTPException(status_code=400, detail="대상 폴더가 존재하지 않거나 유효하지 않습니다.")

    moved = []
    errors = []

    for rel_p in req.paths:
        try:
            src = safe_resolve_path(rel_p, scope, uid)
            if not src.exists():
                errors.append(f"{rel_p}: 항목이 존재하지 않습니다.")
                continue

            # 동일 위치 이동이면 스킵
            if src.parent == dest_dir:
                continue

            # 자기 자신 또는 하위 폴더로 이동 방지
            if src.is_dir():
                try:
                    if dest_dir == src or dest_dir.is_relative_to(src):
                        errors.append(f"{src.name}: 폴더를 자기 자신 또는 하위 폴더 내부로 이동할 수 없습니다.")
                        continue
                except AttributeError:
                    # Python 3.8 호환 fallback
                    if str(dest_dir).startswith(str(src)):
                        errors.append(f"{src.name}: 폴더를 자기 자신 또는 하위 폴더 내부로 이동할 수 없습니다.")
                        continue

            dest_target = _get_unique_dest_path(dest_dir, src.name, src.is_dir())
            shutil.move(str(src), str(dest_target))
            moved.append(dest_target.name)
        except Exception as e:
            errors.append(f"{rel_p}: {str(e)}")

    if not moved and errors:
        raise HTTPException(status_code=500, detail=", ".join(errors))

    return OperationResponse(
        success=True,
        message=f"{len(moved)}개 항목이 성공적으로 이동되었습니다." + (f" (실패: {len(errors)})" if errors else ""),
        data={"moved": moved, "errors": errors}
    )



# ─── 시스템 상태 헬스체크 ───
@router.get("/system-status")
def get_system_status():
    root = get_storage_root()
    return {
        "app_id": settings.APP_ID,
        "app_name": settings.APP_NAME,
        "status": "HEALTHY",
        "storage_root": str(root),
        "features": {
            "upload": True,
            "stream_preview": True,
            "text_preview": True,
            "search": True,
            "batch_delete": True
        }
    }
