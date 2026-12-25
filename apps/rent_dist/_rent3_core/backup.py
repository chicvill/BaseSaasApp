"""
apps/rent_dist/_rent3_core/backup.py — Data Pool 일일 백업 · 검증 · 복구.

 - 풀 폴더 전체(JSON, `_events.jsonl`, `uploads/`, 폐기 토큰 목록)를 `.tar.gz` 하나로 묶는다. 백업 폴더 자체는 제외.
 - 법인 임대 관리 DB(corp.db)와 첨부는 `_corp/` 로 함께 담는다(DB 는 sqlite 백업 API 로 일관된 사본).
 - 저장 위치: `RENT3_BACKUP_DIR`(기본 풀 폴더 안 `_backups`). **풀과 다른 디스크(볼륨)에 두는 것을 권장**한다.
 - 하루 한 번(로그인 때 지연 실행, 스케줄러 없음), 최근 `RENT3_BACKUP_KEEP`(기본 14)개만 남긴다. `RENT3_BACKUP_DAILY=0` 이면 자동 실행을 끈다.
 - 필드 암호화(`MASTER_CRYPTO_KEY`/`RENT3_CRYPTO_KEY`)가 켜져 있으면 백업 안의 파일도 암호화된 그대로다 — **복구하려면 같은 키가 필요하다**.
 - 백업에는 개인정보가 들어 있다. 내려받기는 관리인만, 받은 파일은 안전하게 보관한다.
"""
from __future__ import annotations

import http.client
import json
import os
import re
import shutil
import sqlite3
import ssl
import sys
import tarfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from .pool import POOL_COLLECTIONS, ROOT_DIR, pool

KST = timezone(timedelta(hours=9))
NAME_RE = re.compile(r"^rent3_pool_\d{8}_\d{6}\.tar\.gz$")
RESTORE_TEMP_PREFIXES = (".restore_staging_", ".restore_prev_")
CORE_POOL_JSONS = ("users.json", "buildings.json", "rooms.json", "contracts.json", "payments.json")
_last_check = 0.0
_lock = threading.Lock()


def keep_count() -> int:
    try:
        return max(1, int(os.getenv("RENT3_BACKUP_KEEP", "14") or 14))
    except ValueError:
        return 14


def backup_dir() -> str:
    d = os.getenv("RENT3_BACKUP_DIR", "").strip() or os.path.join(pool().pool_dir, "_backups")
    os.makedirs(d, exist_ok=True)
    return os.path.abspath(d)


def _info(path: str) -> Dict[str, Any]:
    st = os.stat(path)
    return {
        "name": os.path.basename(path),
        "size": st.st_size,
        "created_at": datetime.fromtimestamp(st.st_mtime, KST).strftime("%Y-%m-%dT%H:%M:%S"),
    }


def list_backups() -> List[Dict[str, Any]]:
    d = backup_dir()
    rows: List[Tuple[float, str, Dict[str, Any]]] = []
    for n in os.listdir(d):
        if not NAME_RE.match(n):
            continue
        p = os.path.join(d, n)
        try:
            st = os.stat(p)
        except OSError:
            continue
        rows.append((
            st.st_mtime,
            n,
            {
                "name": n,
                "size": st.st_size,
                "created_at": datetime.fromtimestamp(st.st_mtime, KST).strftime("%Y-%m-%dT%H:%M:%S"),
            },
        ))
    rows.sort(key=lambda r: (r[0], r[1]), reverse=True)
    return [r[2] for r in rows]


def path_for(name: str) -> str:
    """내려받기·복구용: 규칙에 맞는 이름만 허용(경로 조작 차단)."""
    if not NAME_RE.match(name or ""):
        raise ValueError("백업 파일 이름이 올바르지 않습니다.")
    p = os.path.join(backup_dir(), name)
    if not os.path.isfile(p):
        raise FileNotFoundError(name)
    return p


def delete_backup(name: str) -> Dict[str, Any]:
    """서버 백업 목록에서 지정한 백업 파일 1건을 안전하게 삭제한다."""
    p = path_for(name)
    os.remove(p)
    return {"deleted": name, "remaining": len(list_backups())}


DEFAULT_COOLIFY_URL = "https://rent3.chicvill.store"


def read_local_coolify_env() -> Dict[str, str]:
    """로컬 전용 설정(data/private/coolify.env)에서 운영 서버 URL·계정 기본값을 읽는다(비밀번호는 외부 응답에 절대 노출 금지)."""
    env_path = os.path.join(ROOT_DIR, "data", "private", "coolify.env")
    out: Dict[str, str] = {}
    if not os.path.isfile(env_path):
        return out
    try:
        with open(env_path, "r", encoding="utf-8") as fp:
            for raw in fp:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k, v = k.strip(), v.strip()
                if len(v) >= 2 and ((v[0] == '"' and v[-1] == '"') or (v[0] == "'" and v[-1] == "'")):
                    v = v[1:-1]
                if k:
                    out[k] = v
    except OSError:
        pass
    return out


def save_local_coolify_env(
    target_url: str = "",
    admin_id: str = "",
    password: str = "",
    backup_key: str = "",
) -> None:
    """로컬 전용(git 제외) data/private/coolify.env 에 운영 서버 접속 정보를 안전하게 저장(기존 MASTER_CRYPTO_KEY 등은 보존)."""
    env_path = os.path.join(ROOT_DIR, "data", "private", "coolify.env")
    os.makedirs(os.path.dirname(env_path), exist_ok=True)
    updates: Dict[str, str] = {}
    if target_url.strip():
        updates["COOLIFY_URL"] = target_url.strip().rstrip("/")
    if admin_id.strip():
        updates["COOLIFY_ADMIN_ID"] = admin_id.strip()
    if password.strip():
        updates["COOLIFY_ADMIN_PASSWORD"] = password.strip()
    if backup_key.strip():
        updates["RENT3_BACKUP_KEY"] = backup_key.strip()
    if not updates:
        return
    lines: List[str] = []
    seen: set[str] = set()
    if os.path.isfile(env_path):
        try:
            with open(env_path, "r", encoding="utf-8") as fp:
                for raw in fp:
                    line = raw.rstrip("\r\n")
                    s = line.strip()
                    if s and not s.startswith("#") and "=" in s:
                        k = s.split("=", 1)[0].strip()
                        if k in updates:
                            lines.append(f"{k}={updates[k]}")
                            seen.add(k)
                            continue
                    lines.append(line)
        except OSError:
            pass
    for k, v in updates.items():
        if k not in seen:
            lines.append(f"{k}={v}")
    tmp = env_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fp:
        fp.write("\n".join(lines) + "\n")
    os.replace(tmp, env_path)


def _remote_err(raw: bytes, status: int) -> str:
    try:
        d = json.loads(raw.decode("utf-8", errors="replace"))
        if isinstance(d, dict):
            msg = str(d.get("message") or d.get("detail") or f"HTTP {status}")
            hint = str(d.get("hint") or "").strip()
            return f"{msg} ({hint})" if hint else msg
    except Exception:
        pass
    return f"원격 서버 오류 (HTTP {status})"


def _remote_json(
    base_url: str,
    path: str,
    body: Dict[str, Any],
    token: str = "",
    backup_key: str = "",
    timeout: int = 60,
) -> Dict[str, Any]:
    url = base_url.rstrip("/") + path
    headers = {"Content-Type": "application/json; charset=utf-8", "Accept": "application/json"}
    if backup_key:
        headers["X-Rent3-Backup-Key"] = backup_key
        headers["Authorization"] = f"BackupKey {backup_key}"
    elif token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(
        url,
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise ValueError(_remote_err(e.read(), e.code)) from None
    except urllib.error.URLError as e:
        raise ValueError(f"원격 서버({base_url})에 연결하지 못했습니다: {e.reason}") from None


def _remote_download_file(
    base_url: str,
    name: str,
    dest_path: str,
    token: str = "",
    backup_key: str = "",
    timeout: int = 180,
) -> int:
    url = base_url.rstrip("/") + f"/api/rent3_admin/backups/{urllib.parse.quote(name)}/download"
    headers = (
        {"X-Rent3-Backup-Key": backup_key, "Authorization": f"BackupKey {backup_key}"}
        if backup_key
        else {"Authorization": f"Bearer {token}"}
    )
    req = urllib.request.Request(url, headers=headers, method="GET")
    tmp = dest_path + ".tmp"
    total = 0
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp, "wb") as out:
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                total += len(chunk)
        os.replace(tmp, dest_path)
        return total
    except urllib.error.HTTPError as e:
        raise ValueError(_remote_err(e.read(), e.code)) from None
    except urllib.error.URLError as e:
        raise ValueError(f"원격 백업 내려받기 실패: {e.reason}") from None
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def _resolve_remote_base_url(target_url: str, cfg: Dict[str, str]) -> str:
    base_url = (target_url or cfg.get("COOLIFY_URL") or os.getenv("RENT3_PUBLIC_URL") or DEFAULT_COOLIFY_URL).strip().rstrip("/")
    if not base_url.startswith(("https://", "http://")):
        base_url = "https://" + base_url
    parsed = urllib.parse.urlparse(base_url)
    host = (parsed.hostname or "").lower()
    if not host or host in ("localhost", "127.0.0.1", "0.0.0.0", "::1"):
        raise ValueError("원격 운영 서버 주소가 올바르지 않습니다(로컬 주소는 지정할 수 없습니다).")
    return base_url


def _resolve_backup_key(backup_key: str, cfg: Dict[str, str]) -> str:
    return (backup_key or cfg.get("RENT3_BACKUP_KEY") or os.getenv("RENT3_BACKUP_KEY") or "").strip()


def _remote_auth_coolify(
    *,
    target_url: str = "",
    admin_id: str = "",
    password: str = "",
    mfa_ticket: str = "",
    mfa_code: str = "",
) -> Tuple[str, Optional[str], Optional[Dict[str, Any]]]:
    """운영 서버 관리인 인증. 성공 시 (base_url, token, None), MFA 필요 시 (base_url, None, mfa_payload) 반환."""
    cfg = read_local_coolify_env()
    base_url = _resolve_remote_base_url(target_url, cfg)

    if mfa_ticket and mfa_code:
        auth_res = _remote_json(
            base_url,
            "/api/rent3/pool/auth/mfa-verify",
            {"ticket": mfa_ticket.strip(), "code": mfa_code.strip(), "keep_logged_in": False},
        )
    else:
        uid = (admin_id or cfg.get("COOLIFY_ADMIN_ID") or "admin").strip()
        pw = (password or cfg.get("COOLIFY_ADMIN_PASSWORD") or "").strip()
        if not pw:
            raise ValueError("운영 서버 관리인 비밀번호 또는 전용 백업 키(RENT3_BACKUP_KEY)를 입력해 주세요.")
        auth_res = _remote_json(
            base_url,
            "/api/rent3/pool/auth/login",
            {"identifier": uid, "password": pw, "keep_logged_in": False},
        )
        if auth_res.get("mfa_required"):
            return base_url, None, {
                "mfa_required": True,
                "mfa_ticket": str(auth_res.get("mfa_ticket") or ""),
                "target_url": base_url,
                "message": "운영 서버 2단계 인증(OTP) 코드를 입력해 주세요.",
            }

    role = str((auth_res.get("user") or {}).get("role") or auth_res.get("role") or "").lower()
    token = str(auth_res.get("token") or "")
    if not token or role not in ("admin", "superadmin"):
        raise ValueError("운영 서버 관리인(admin) 계정 인증에 실패했습니다.")
    return base_url, token, None


def pull_backup_from_remote(
    *,
    target_url: str = "",
    admin_id: str = "",
    password: str = "",
    backup_key: str = "",
    mfa_ticket: str = "",
    mfa_code: str = "",
    save_creds: bool = False,
) -> Dict[str, Any]:
    """운영 서버의 현재 상태를 실시간 백업(읽기 전용)해 로컬 백업 목록(_backups)에 저장한다.
    전용 백업 키(RENT3_BACKUP_KEY)가 있으면 로그인·OTP·잠금 없이 즉시 1클릭 백업한다."""
    cfg = read_local_coolify_env()
    bkey = _resolve_backup_key(backup_key, cfg)
    token = ""
    if bkey and not (password.strip() or mfa_ticket.strip()):
        base_url = _resolve_remote_base_url(target_url, cfg)
    else:
        bkey = ""
        base_url, tok, mfa_out = _remote_auth_coolify(
            target_url=target_url,
            admin_id=admin_id,
            password=password,
            mfa_ticket=mfa_ticket,
            mfa_code=mfa_code,
        )
        if mfa_out is not None:
            return mfa_out
        assert tok is not None
        token = tok

    run_res = _remote_json(base_url, "/api/rent3_admin/backups/run", {}, token=token, backup_key=bkey, timeout=120)
    server_name = str((run_res.get("backup") or {}).get("name") or "")
    if not NAME_RE.match(server_name):
        raise ValueError("운영 서버가 올바른 백업 파일명을 반환하지 않았습니다.")

    dest_path = os.path.join(backup_dir(), server_name)
    _remote_download_file(base_url, server_name, dest_path, token=token, backup_key=bkey)
    v = verify(dest_path)
    if not v["ok"]:
        try:
            os.remove(dest_path)
        except OSError:
            pass
        raise ValueError("내려받은 운영 서버 백업 검증에 실패했습니다: " + "; ".join(v["problems"]))
    prune()
    if save_creds:
        save_local_coolify_env(base_url, admin_id or "admin", password, backup_key=bkey)
    return {
        "mfa_required": False,
        "target_url": base_url,
        "backup": _info(dest_path),
        "verify": v,
        "auth_mode": "backup_key" if bkey else "password",
        "message": f"운영 서버 현재 상태를 백업했습니다({server_name}).",
    }


def _remote_upload_restore(
    base_url: str,
    file_path: str,
    token: str = "",
    backup_key: str = "",
    timeout: int = 240,
) -> Dict[str, Any]:
    parsed = urllib.parse.urlparse(base_url.rstrip("/") + "/api/rent3_admin/backups/restore")
    boundary = f"----Rent3RemoteRestore{uuid.uuid4().hex}"
    filename = os.path.basename(file_path).replace('"', "_")
    file_size = os.path.getsize(file_path)

    part_confirm = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="confirm"\r\n\r\n'
        f"true\r\n"
    ).encode("utf-8")
    part_file_head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{filename}"\r\n'
        f"Content-Type: application/gzip\r\n\r\n"
    ).encode("utf-8")
    part_tail = f"\r\n--{boundary}--\r\n".encode("utf-8")
    content_length = len(part_confirm) + len(part_file_head) + file_size + len(part_tail)

    is_https = parsed.scheme.lower() == "https"
    host = parsed.hostname or ""
    port = parsed.port or (443 if is_https else 80)
    req_path = parsed.path + (f"?{parsed.query}" if parsed.query else "")

    conn: http.client.HTTPConnection
    if is_https:
        conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ssl.create_default_context())
    else:
        conn = http.client.HTTPConnection(host, port, timeout=timeout)

    try:
        conn.putrequest("POST", req_path)
        conn.putheader("Host", parsed.netloc)
        if backup_key:
            conn.putheader("X-Rent3-Backup-Key", backup_key)
            conn.putheader("Authorization", f"BackupKey {backup_key}")
        elif token:
            conn.putheader("Authorization", f"Bearer {token}")
        conn.putheader("Accept", "application/json")
        conn.putheader("Content-Type", f"multipart/form-data; boundary={boundary}")
        conn.putheader("Content-Length", str(content_length))
        conn.endheaders()

        conn.send(part_confirm)
        conn.send(part_file_head)
        with open(file_path, "rb") as fp:
            while True:
                chunk = fp.read(256 * 1024)
                if not chunk:
                    break
                conn.send(chunk)
        conn.send(part_tail)

        resp = conn.getresponse()
        raw = resp.read()
        if resp.status == 404:
            raise ValueError(
                "운영 서버에 복원 API(/api/rent3_admin/backups/restore)가 아직 배포되지 않았습니다. "
                "최신 코드를 푸시하고 운영 서버에서 재배포한 뒤 다시 시도해 주세요."
            )
        if resp.status >= 400:
            raise ValueError(_remote_err(raw, resp.status))
        return json.loads(raw.decode("utf-8"))
    except OSError as e:
        raise ValueError(f"원격 서버({base_url}) 업로드 연결 실패: {e}") from None
    finally:
        conn.close()


def push_restore_to_remote(
    name: str,
    *,
    target_url: str = "",
    admin_id: str = "",
    password: str = "",
    backup_key: str = "",
    mfa_ticket: str = "",
    mfa_code: str = "",
) -> Dict[str, Any]:
    """로컬 서버의 백업 파일을 원격 운영 서버로 인증 업로드해 안전 복원한다(2_Coolify에_복원.bat 과 동일 절차)."""
    src_path = path_for(name)
    v = verify(src_path)
    if not v["ok"]:
        raise ValueError("백업 파일이 온전하지 않아 원격 복원할 수 없습니다: " + "; ".join(v["problems"]))

    cfg = read_local_coolify_env()
    bkey = _resolve_backup_key(backup_key, cfg)
    token = ""
    if bkey and not (password.strip() or mfa_ticket.strip()):
        base_url = _resolve_remote_base_url(target_url, cfg)
    else:
        bkey = ""
        base_url, tok, mfa_out = _remote_auth_coolify(
            target_url=target_url,
            admin_id=admin_id,
            password=password,
            mfa_ticket=mfa_ticket,
            mfa_code=mfa_code,
        )
        if mfa_out is not None:
            return mfa_out
        assert tok is not None
        token = tok

    res = _remote_upload_restore(base_url, src_path, token=token, backup_key=bkey)
    return {
        "mfa_required": False,
        "target_url": base_url,
        "restored_name": name,
        "pre_backup": str(res.get("pre_backup") or ""),
        "collections": res.get("collections") or {},
        "files": int(res.get("files") or v["files"]),
        "auth_mode": "backup_key" if bkey else "password",
        "message": str(res.get("message") or f"운영 서버({base_url})에 {name} 백업을 복원했습니다."),
    }


CORP_PREFIX = "_corp"


def corp_dir() -> str:
    """법인 DB·첨부 폴더. 지정값 → 이미 쓰던 data/rent3_corp → 풀 안 `_corp`(풀과 같이 배포 후에도 남는다)."""
    env = os.getenv("RENT3_CORP_DATA", "").strip()
    if env:
        return os.path.abspath(env)
    legacy = os.path.join(ROOT_DIR, "data", "rent3_corp")
    if os.path.isfile(os.path.join(legacy, "corp.db")):
        return legacy
    return os.path.join(pool().pool_dir, CORP_PREFIX)


def _add_corp(tf: tarfile.TarFile, work: str) -> int:
    """법인 DB 의 일관된 사본과 첨부를 `_corp/` 로 담는다. 법인 DB 가 없으면 아무것도 하지 않는다."""
    src = os.path.join(corp_dir(), "corp.db")
    if not os.path.isfile(src):
        return 0
    copy = work + ".corp.tmp"
    a, b = sqlite3.connect(src), sqlite3.connect(copy)
    try:
        with b:
            a.backup(b)
    finally:
        a.close()
        b.close()
    tf.add(copy, arcname=f"{CORP_PREFIX}/corp.db")
    os.remove(copy)
    n = 1
    att = os.path.join(corp_dir(), "attachments")
    for cur, _dirs, files in os.walk(att):
        for f in files:
            if not f.endswith(".tmp"):
                full = os.path.join(cur, f)
                tf.add(full, arcname=f"{CORP_PREFIX}/attachments/" + os.path.relpath(full, att).replace(os.sep, "/"))
                n += 1
    return n


def _restore_corp(staged: str) -> None:
    """복원한 `_corp` 를 법인 DB·첨부 폴더에 반영한다.
    이미 운영 중인 `corp.db` 가 있어도 SQLite 온라인 백업 API 로 일관되게 덮어써
    Rent3 JSON 과 법인 DB 의 정합성(결재 연결·지출 요청 등)을 함께 복원한다.
    """
    if not os.path.isdir(staged):
        return
    dest = corp_dir()
    os.makedirs(dest, exist_ok=True)
    src_db = os.path.join(staged, "corp.db")
    dst_db = os.path.join(dest, "corp.db")
    if os.path.isfile(src_db):
        if not os.path.isfile(dst_db):
            shutil.copy2(src_db, dst_db)
        else:
            a, b = sqlite3.connect(src_db), sqlite3.connect(dst_db)
            try:
                with b:
                    a.backup(b)
            finally:
                a.close()
                b.close()
    src_att = os.path.join(staged, "attachments")
    if os.path.isdir(src_att):
        shutil.copytree(src_att, os.path.join(dest, "attachments"), dirs_exist_ok=True)
    # 메모리에 올라와 있는 법인 어댑터의 자동 동기화 캐시를 비워 복원 직후 새 풀과 다시 맞추게 한다
    corp_mod = sys.modules.get("apps.rent3_corp.app")
    corp_app = getattr(corp_mod, "app_instance", None) if corp_mod is not None else None
    if corp_app is not None and isinstance(getattr(corp_app, "_synced", None), dict):
        corp_app._synced.clear()
    shutil.rmtree(staged, ignore_errors=True)


def create() -> Dict[str, Any]:
    # 백업 직전 만료된 체험(demo_*) 데이터 및 잔여 PDF 파일 정리 (백업 크기 누적 방지)
    try:
        from . import demo_sandbox
        demo_sandbox.purge_expired_demo_sandboxes()
    except Exception:
        pass
    root, dest = pool().pool_dir, backup_dir()
    name = f"rent3_pool_{datetime.now(KST).strftime('%Y%m%d_%H%M%S')}.tar.gz"
    final, tmp = os.path.join(dest, name), os.path.join(dest, name + ".tmp")
    # 풀 안의 `_backups`(이전 백업 보관함)는 어디에 백업을 저장하든 새 백업에 넣지 않는다.
    # 넣으면 백업이 이전 백업을 품고 계속 불어난다. (복원은 이미 `_backups` 를 무시한다.)
    internal = os.path.abspath(os.path.join(root, "_backups"))
    skip_dirs = {os.path.abspath(dest), internal, os.path.abspath(os.path.join(root, CORP_PREFIX)), corp_dir()}
    n_files = 0
    with tarfile.open(tmp, "w:gz") as tf:
        for cur, dirs, files in os.walk(root):
            if any(os.path.abspath(cur) == d or os.path.abspath(cur).startswith(d + os.sep) for d in skip_dirs):
                dirs[:] = []
                continue
            dirs[:] = [
                x for x in dirs
                if os.path.abspath(os.path.join(cur, x)) not in skip_dirs
                and not x.startswith(RESTORE_TEMP_PREFIXES)
            ]
            for f in files:
                if f.endswith(".tmp"):
                    continue
                full = os.path.join(cur, f)
                tf.add(full, arcname=os.path.relpath(full, root).replace(os.sep, "/"))
                n_files += 1
        n_files += _add_corp(tf, final)
    os.replace(tmp, final)
    pruned = prune()
    return {**_info(final), "files": n_files, "pruned": pruned}


def prune() -> int:
    items = list_backups()
    gone = items[keep_count():]
    for it in gone:
        try:
            os.remove(os.path.join(backup_dir(), it["name"]))
        except OSError:
            pass
    return len(gone)


def verify(path: str) -> Dict[str, Any]:
    """백업이 온전한지 확인: 압축이 열리고, 경로가 안전하고, JSON·JSONL 이 읽힌다(암호화된 값은 문자열로 읽히면 된다)."""
    problems: List[str] = []
    n = 0
    try:
        with tarfile.open(path, "r:gz") as tf:
            for m in tf.getmembers():
                n += 1
                if m.name.startswith("/") or ".." in m.name.split("/") or not (m.isfile() or m.isdir()):
                    problems.append(f"안전하지 않은 항목: {m.name}")
                    continue
                if m.isfile() and m.name.endswith(".json"):
                    try:
                        ef = tf.extractfile(m)
                        if ef is None:
                            raise ValueError("empty member")
                        json.loads(ef.read().decode("utf-8"))
                    except Exception:  # noqa: BLE001
                        problems.append(f"JSON 을 읽을 수 없음: {m.name}")
                elif m.isfile() and m.name.endswith(".jsonl"):
                    ef = tf.extractfile(m)
                    if ef is None:
                        problems.append(f"{m.name} 을 읽을 수 없음")
                        continue
                    for i, line in enumerate(ef.read().decode("utf-8").splitlines(), 1):
                        if line.strip():
                            try:
                                json.loads(line)
                            except Exception:  # noqa: BLE001
                                problems.append(f"{m.name} {i}번째 줄을 읽을 수 없음")
                                break
    except Exception as e:  # noqa: BLE001
        problems.append(f"압축을 열 수 없음: {e}")
    return {"ok": not problems and n > 0, "files": n, "problems": problems[:20]}


def restore(path: str, target_dir: str) -> Dict[str, Any]:
    """비어 있는(또는 없는) 폴더에만 복구한다 — 운영 풀을 덮어쓰지 않도록."""
    if os.path.isdir(target_dir) and os.listdir(target_dir):
        raise ValueError("복구 대상 폴더가 비어 있지 않습니다. 새 폴더를 지정하세요.")
    v = verify(path)
    if not v["ok"]:
        raise ValueError("백업이 온전하지 않아 복구하지 않습니다: " + "; ".join(v["problems"]))
    os.makedirs(target_dir, exist_ok=True)
    base = os.path.abspath(target_dir)
    with tarfile.open(path, "r:gz") as tf:
        for m in tf.getmembers():
            dest = os.path.abspath(os.path.join(base, m.name))
            if not dest.startswith(base + os.sep) and dest != base:
                raise ValueError(f"안전하지 않은 경로: {m.name}")
            if m.isdir():
                os.makedirs(dest, exist_ok=True)
            elif m.isfile():
                ef = tf.extractfile(m)
                if ef is not None:
                    os.makedirs(os.path.dirname(dest), exist_ok=True)
                    with open(dest, "wb") as out:
                        out.write(ef.read())
    return {"restored_to": base, "files": v["files"]}


def _archive_has_pool_data(path: str) -> bool:
    """아카이브 안에 Rent3 Data Pool 핵심 JSON 파일이 1개 이상 있는지 확인한다."""
    with tarfile.open(path, "r:gz") as tf:
        names = {m.name.lstrip("./") for m in tf.getmembers() if m.isfile()}
    return any(col in names for col in CORE_POOL_JSONS)


def restore_live(path: str, *, create_pre_backup: bool = True, source_name: str = "") -> Dict[str, Any]:
    """실행 중인 서버의 Data Pool에 백업을 안전하게 복원한다.

    1. 백업 무결성(verify) 및 Rent3 Data Pool 구조 확인
    2. 같은 볼륨 안 임시 스테이징 폴더에 먼저 압축 해제(Docker 볼륨 마운트 포인트 호환)
    3. `pool()._lock` 을 잡고 필요 시(create_pre_backup=True) 복원 직전 자동 안전 백업 생성
    4. `_backups` 폴더를 보존한 채 기존 항목을 임시 백업 폴더로 이동 후 스테이징 항목 배치(실패 시 즉시 원복)
    5. `pool().reset_cache_after_restore()` 로 메모리 캐시·리비전 즉시 갱신
    """
    v = verify(path)
    if not v["ok"]:
        raise ValueError("백업이 온전하지 않아 복구하지 않습니다: " + "; ".join(v["problems"]))
    if not _archive_has_pool_data(path):
        raise ValueError("Rent3 Data Pool 백업 파일이 아닙니다(users.json/rooms.json 등 핵심 파일이 없습니다).")

    p = pool()
    root = os.path.abspath(p.pool_dir)
    os.makedirs(root, exist_ok=True)
    bdir = backup_dir()
    ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    staging_dir = os.path.join(root, f".restore_staging_{ts}")
    prev_dir = os.path.join(root, f".restore_prev_{ts}")
    restored_label = source_name or os.path.basename(path)

    try:
        restore(path, staging_dir)
        staged_corp = os.path.join(staging_dir, CORP_PREFIX)
        # 혹시 백업 안에 _backups 또는 임시 폴더가 들어 있다면 무시한다
        for skip_name in list(os.listdir(staging_dir)):
            if skip_name == "_backups" or skip_name.startswith(RESTORE_TEMP_PREFIXES):
                sp = os.path.join(staging_dir, skip_name)
                if os.path.isdir(sp):
                    shutil.rmtree(sp, ignore_errors=True)
                else:
                    try:
                        os.remove(sp)
                    except OSError:
                        pass

        with p._lock:
            pre_info = create() if create_pre_backup else {"name": ""}
            # 복원 직전 자동 안전 백업(pre_info)이 기존 corp.db 를 먼저 보존한 뒤에 법인 DB 를 복원한다
            _restore_corp(staged_corp)
            os.makedirs(prev_dir, exist_ok=True)

            preserve_paths = {os.path.abspath(bdir), os.path.abspath(staging_dir), os.path.abspath(prev_dir)}
            moved_old: List[str] = []
            moved_new: List[str] = []

            try:
                for name in list(os.listdir(root)):
                    full = os.path.abspath(os.path.join(root, name))
                    if full in preserve_paths or name == CORP_PREFIX or name.startswith(RESTORE_TEMP_PREFIXES):
                        continue
                    shutil.move(full, os.path.join(prev_dir, name))
                    moved_old.append(name)

                for name in list(os.listdir(staging_dir)):
                    src = os.path.join(staging_dir, name)
                    dst = os.path.join(root, name)
                    if os.path.abspath(dst) in preserve_paths:
                        continue
                    shutil.move(src, dst)
                    moved_new.append(name)
            except Exception:
                # 실패 시 즉시 이전 상태로 원복
                for name in moved_new:
                    dst = os.path.join(root, name)
                    if os.path.isdir(dst):
                        shutil.rmtree(dst, ignore_errors=True)
                    elif os.path.exists(dst):
                        try:
                            os.remove(dst)
                        except OSError:
                            pass
                for name in moved_old:
                    old_src = os.path.join(prev_dir, name)
                    old_dst = os.path.join(root, name)
                    if os.path.exists(old_src) and not os.path.exists(old_dst):
                        try:
                            shutil.move(old_src, old_dst)
                        except OSError:
                            pass
                raise

            meta = p.reset_cache_after_restore(restored_from=restored_label)

        shutil.rmtree(prev_dir, ignore_errors=True)
        shutil.rmtree(staging_dir, ignore_errors=True)

        counts = {col: int((meta.get("collections") or {}).get(col, {}).get("count", 0)) for col in POOL_COLLECTIONS}
        return {
            "restored_to": root,
            "restored_from": restored_label,
            "files": v["files"],
            "pre_backup": pre_info.get("name", ""),
            "collections": counts,
            "total_objects": int(meta.get("total_objects", 0)),
            "total_revision": int(meta.get("total_revision", 0)),
        }
    finally:
        if os.path.isdir(staging_dir):
            shutil.rmtree(staging_dir, ignore_errors=True)
        if os.path.isdir(prev_dir):
            shutil.rmtree(prev_dir, ignore_errors=True)


def daily(force_check: bool = False) -> Optional[str]:
    """하루 한 번 자동 백업(로그인 때 호출). 느려지지 않게 별도 스레드, 실패해도 로그인에는 영향 없음. 시작했으면 'started'."""
    global _last_check
    if os.getenv("RENT3_BACKUP_DAILY", "1").strip() == "0":
        return None
    now = time.time()
    with _lock:
        if not force_check and now - _last_check < 600:
            return None
        _last_check = now
    try:
        items = list_backups()
        if items and time.time() - os.path.getmtime(os.path.join(backup_dir(), items[0]["name"])) < 20 * 3600:
            return None
    except OSError:
        return None

    def run() -> None:
        try:
            create()
        except Exception:  # noqa: BLE001 — 백업 실패가 서비스를 막지 않는다(관리인 화면에서 직접 실행·확인)
            pass
    threading.Thread(target=run, daemon=True).start()
    return "started"
