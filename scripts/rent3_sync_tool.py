"""
scripts/rent3_sync_tool.py — Rent3 백업 · Coolify 복원 · 로컬 8080 복원 원클릭 도구.

루트 폴더의 3개 .bat 파일에서 호출합니다:
  - 1_백업_다운로드.bat      : Coolify 또는 로컬 Data Pool을 백업해 Downloads 폴더에
                               rent3_backup_YYYYMMDD_HH-MM.tar.gz 형식으로 저장
  - 2_Coolify에_복원.bat     : Downloads의 백업 파일을 검증 후 Coolify 운영 서버에 안전 복원
  - 3_로컬8080에_복원.bat    : Downloads의 백업 파일을 data\\private\\coolify_live에 복원 후 8080 실행
"""
from __future__ import annotations

import argparse
import getpass
import http.client
import json
import os
import socket
import ssl
import subprocess
import sys
import tarfile
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from apps.rent_dist._rent3_core import backup as bk  # noqa: E402

DEFAULT_COOLIFY_URL = "https://rent3.chicvill.store"
LOCAL_LIVE_DIR = os.path.join(ROOT, "data", "private", "coolify_live")
DEFAULT_POOL_DIR = os.path.join(ROOT, "data", "rent3_pool")
COOLIFY_ENV_PATH = os.path.join(ROOT, "data", "private", "coolify.env")
RESTORE_TEMP_PREFIXES = (".restore_staging_", ".restore_prev_")
SUMMARY_COLS = ("buildings", "rooms", "contracts", "payments", "users", "outlays", "cosign_sessions")
SUMMARY_LABELS = {
    "buildings": "건물",
    "rooms": "호실",
    "contracts": "계약",
    "payments": "납부",
    "users": "계정",
    "outlays": "경비",
    "cosign_sessions": "계약세션",
}


def load_coolify_env() -> Dict[str, str]:
    """git 제외 파일인 data/private/coolify.env 에서 선택 설정(URL 등)을 읽는다."""
    out: Dict[str, str] = {}
    if not os.path.isfile(COOLIFY_ENV_PATH):
        return out
    try:
        with open(COOLIFY_ENV_PATH, "r", encoding="utf-8") as fp:
            for raw in fp:
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                k = k.strip()
                v = v.strip()
                if len(v) >= 2 and ((v[0] == '"' and v[-1] == '"') or (v[0] == "'" and v[-1] == "'")):
                    v = v[1:-1]
                if k:
                    out[k] = v
    except OSError:
        pass
    return out


def downloads_dir() -> str:
    home = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    d = os.path.join(home, "Downloads")
    os.makedirs(d, exist_ok=True)
    return d


def make_backup_filename(out_dir: str, now: Optional[datetime] = None) -> str:
    """Downloads 저장 파일명: rent3_backup_YYYYMMDD_HH-MM.tar.gz (Windows는 파일명에 ':' 금지로 '-' 사용)."""
    dt = now or datetime.now()
    base = f"rent3_backup_{dt.strftime('%Y%m%d_%H-%M')}"
    cand = os.path.join(out_dir, f"{base}.tar.gz")
    if not os.path.exists(cand):
        return cand
    # 같은 분에 이미 백업이 있으면 초를 붙여 기존 파일을 덮어쓰지 않음
    with_sec = os.path.join(out_dir, f"{base}-{dt.strftime('%S')}.tar.gz")
    if not os.path.exists(with_sec):
        return with_sec
    for idx in range(2, 100):
        numbered = os.path.join(out_dir, f"{base}-{dt.strftime('%S')}_{idx}.tar.gz")
        if not os.path.exists(numbered):
            return numbered
    return os.path.join(out_dir, f"{base}_{uuid.uuid4().hex[:6]}.tar.gz")


def fmt_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    if num_bytes >= 1024:
        return f"{num_bytes / 1024:.1f} KB"
    return f"{num_bytes} B"


def inspect_backup_counts(tar_path: str) -> Dict[str, int]:
    """백업 tar.gz 안의 주요 컬렉션 건수를 읽어 복원 전 확인에 표시한다."""
    counts: Dict[str, int] = {}
    try:
        with tarfile.open(tar_path, "r:gz") as tf:
            by_name = {m.name.lstrip("./"): m for m in tf.getmembers() if m.isfile()}
            for col in SUMMARY_COLS:
                m = by_name.get(f"{col}.json")
                if not m:
                    continue
                ef = tf.extractfile(m)
                if ef is None:
                    continue
                raw = json.loads(ef.read().decode("utf-8"))
                if isinstance(raw, dict):
                    counts[col] = len(raw.get("items") or [])
                elif isinstance(raw, list):
                    counts[col] = len(raw)
    except Exception:
        pass
    return counts


def format_counts_line(counts: Dict[str, int]) -> str:
    parts = [f"{SUMMARY_LABELS[k]} {counts[k]}건" for k in SUMMARY_COLS if k in counts]
    return " · ".join(parts) if parts else "(컬렉션 요약 없음)"


def pack_local_pool(pool_dir: str, dest_path: str) -> Dict[str, Any]:
    """로컬 Data Pool 폴더를 .tar.gz로 압축하고 무결성을 검증한다."""
    root = os.path.abspath(pool_dir)
    if not os.path.isdir(root):
        raise RuntimeError(f"로컬 풀 폴더를 찾을 수 없습니다: {root}")
    has_json = any(fn.endswith(".json") for fn in os.listdir(root))
    if not has_json:
        raise RuntimeError(f"로컬 풀 폴더가 비어 있습니다(JSON 파일 없음): {root}")

    os.makedirs(os.path.dirname(os.path.abspath(dest_path)), exist_ok=True)
    tmp_path = dest_path + ".tmp"
    bdir = os.path.abspath(os.path.join(root, "_backups"))
    n_files = 0
    try:
        with tarfile.open(tmp_path, "w:gz") as tf:
            for cur, dirs, files in os.walk(root):
                cur_abs = os.path.abspath(cur)
                if cur_abs == bdir or cur_abs.startswith(bdir + os.sep):
                    dirs[:] = []
                    continue
                dirs[:] = [
                    x for x in dirs
                    if os.path.abspath(os.path.join(cur, x)) != bdir
                    and not x.startswith(RESTORE_TEMP_PREFIXES)
                ]
                for f in files:
                    if f.endswith(".tmp"):
                        continue
                    full = os.path.join(cur, f)
                    tf.add(full, arcname=os.path.relpath(full, root).replace(os.sep, "/"))
                    n_files += 1
        os.replace(tmp_path, dest_path)
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass

    v = bk.verify(dest_path)
    if not v["ok"]:
        raise RuntimeError("생성한 백업 검증 실패: " + "; ".join(v["problems"]))
    return {
        "path": dest_path,
        "size": os.path.getsize(dest_path),
        "files": n_files,
        "verify": v,
        "counts": inspect_backup_counts(dest_path),
    }


def _parse_api_error(body_bytes: bytes, status: int) -> str:
    try:
        data = json.loads(body_bytes.decode("utf-8", errors="replace"))
        if isinstance(data, dict):
            msg = str(data.get("message") or data.get("detail") or f"HTTP {status}")
            hint = str(data.get("hint") or "").strip()
            return f"{msg} ({hint})" if hint else msg
    except Exception:
        pass
    text = body_bytes.decode("utf-8", errors="replace").strip()
    return f"HTTP {status}: {text[:240]}" if text else f"HTTP {status}"


def api_json(
    base_url: str,
    method: str,
    path: str,
    body: Optional[Dict[str, Any]] = None,
    token: str = "",
    backup_key: str = "",
    timeout: int = 60,
) -> Tuple[int, Dict[str, Any]]:
    url = base_url.rstrip("/") + path
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    if backup_key:
        headers["X-Rent3-Backup-Key"] = backup_key
        headers["Authorization"] = f"BackupKey {backup_key}"
    elif token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
            return resp.status, json.loads(raw.decode("utf-8"))
    except urllib.error.HTTPError as e:
        raw = e.read()
        raise RuntimeError(_parse_api_error(raw, e.code)) from None
    except urllib.error.URLError as e:
        raise RuntimeError(f"서버 연결 실패 ({url}): {e.reason}") from None


def download_backup_file(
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
    tmp_path = dest_path + ".tmp"
    total = 0
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp, open(tmp_path, "wb") as out:
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                total += len(chunk)
        os.replace(tmp_path, dest_path)
        return total
    except urllib.error.HTTPError as e:
        raw = e.read()
        raise RuntimeError(_parse_api_error(raw, e.code)) from None
    except urllib.error.URLError as e:
        raise RuntimeError(f"다운로드 연결 실패: {e.reason}") from None
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


def upload_restore_file(
    base_url: str,
    file_path: str,
    token: str = "",
    backup_key: str = "",
    timeout: int = 240,
) -> Dict[str, Any]:
    """multipart/form-data 로 대용량 .tar.gz 파일을 스트리밍 업로드한다."""
    parsed = urllib.parse.urlparse(base_url.rstrip("/") + "/api/rent3_admin/backups/restore")
    boundary = f"----Rent3SyncBoundary{uuid.uuid4().hex}"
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
            raise RuntimeError(
                "Coolify 서버에 복원 API(/api/rent3_admin/backups/restore)가 아직 배포되지 않았습니다.\n"
                "  → 최신 코드를 git push 하고 Coolify에서 재배포한 뒤 다시 실행해 주세요."
            )
        if resp.status >= 400:
            raise RuntimeError(_parse_api_error(raw, resp.status))
        return json.loads(raw.decode("utf-8"))
    finally:
        conn.close()


def prompt_coolify_auth(env_cfg: Dict[str, str]) -> Tuple[str, str, str]:
    """Coolify 접속 인증: RENT3_BACKUP_KEY 가 있으면 비밀번호 없이 즉시 통과, 없으면 관리인 로그인(+2단계 인증).
    반환값: (base_url, bearer_token, backup_key)"""
    default_url = (env_cfg.get("RENT3_SERVER_URL") or env_cfg.get("COOLIFY_URL") or DEFAULT_COOLIFY_URL).strip().rstrip("/")
    bkey = (env_cfg.get("RENT3_BACKUP_KEY") or os.getenv("RENT3_BACKUP_KEY") or "").strip()
    if len(bkey) >= 16:
        print(f"\n  [OK] 전용 백업 키(RENT3_BACKUP_KEY) 사용 ({default_url})")
        return default_url, "", bkey
    default_id = (env_cfg.get("COOLIFY_ADMIN_ID") or "admin").strip()
    saved_pw = (env_cfg.get("COOLIFY_ADMIN_PASSWORD") or "").strip()

    print()
    raw_url = input(f"  Coolify 주소 [Enter = {default_url}]: ").strip()
    base_url = (raw_url or default_url).rstrip("/")
    if not base_url.startswith(("http://", "https://")):
        base_url = "https://" + base_url

    raw_id = input(f"  관리인 아이디 [Enter = {default_id}]: ").strip()
    admin_id = raw_id or default_id

    if saved_pw:
        pw = saved_pw
        print("  관리인 비밀번호: (data\\private\\coolify.env 설정 사용)")
    else:
        pw = getpass.getpass("  관리인 비밀번호 (화면에 표시 안 됨): ").strip()
        if not pw:
            raise RuntimeError("비밀번호를 입력하지 않았습니다.")

    print("  로그인 중...")
    _, res = api_json(
        base_url,
        "POST",
        "/api/rent3/pool/auth/login",
        {"identifier": admin_id, "password": pw, "keep_logged_in": False},
    )

    if res.get("mfa_required"):
        ticket = str(res.get("mfa_ticket") or "")
        code = input("  2단계 인증(OTP) 6자리 코드 또는 복구 코드: ").strip()
        if not code:
            raise RuntimeError("2단계 인증 코드를 입력하지 않았습니다.")
        _, res = api_json(
            base_url,
            "POST",
            "/api/rent3/pool/auth/mfa-verify",
            {"ticket": ticket, "code": code, "keep_logged_in": False},
        )

    role = str((res.get("user") or {}).get("role") or res.get("role") or "").lower()
    token = str(res.get("token") or "")
    if not token or role not in ("admin", "superadmin"):
        raise RuntimeError(f"관리인 계정이 아닙니다(현재 역할: {role or '알 수 없음'}). 관리인(admin) 계정으로 로그인해 주세요.")

    print(f"  [OK] 관리인 로그인 성공 ({base_url})")
    return base_url, token, ""


def find_download_backups(dl_dir: str, limit: int = 15) -> List[str]:
    if not os.path.isdir(dl_dir):
        return []
    found: List[Tuple[float, str]] = []
    for name in os.listdir(dl_dir):
        low = name.lower()
        if not low.endswith((".tar.gz", ".tgz")):
            continue
        if not (low.startswith("rent3_backup_") or low.startswith("rent3_pool_") or low.startswith("rent3_")):
            continue
        full = os.path.join(dl_dir, name)
        if os.path.isfile(full):
            found.append((os.path.getmtime(full), full))
    found.sort(key=lambda x: x[0], reverse=True)
    return [p for _, p in found[:limit]]


def pick_backup_file(initial_path: str = "", allow_skip_restore: bool = False) -> Optional[str]:
    """드래그&드롭 경로가 있으면 그대로 쓰고, 없으면 Downloads 최근 백업 목록에서 번호로 고른다."""
    if initial_path:
        cleaned = initial_path.strip().strip('"')
        if not os.path.isfile(cleaned):
            raise RuntimeError(f"지정한 백업 파일을 찾을 수 없습니다: {cleaned}")
        return os.path.abspath(cleaned)

    dl = downloads_dir()
    items = find_download_backups(dl)
    print(f"\n  Downloads 폴더({dl})의 최근 백업 목록:")
    if items:
        for i, p in enumerate(items, 1):
            st = os.stat(p)
            ts = datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S")
            print(f"    [{i:2d}] {os.path.basename(p)}  ({fmt_size(st.st_size)} · {ts})")
    else:
        print("    (rent3_backup_*.tar.gz 또는 rent3_pool_*.tar.gz 파일이 없습니다)")

    if allow_skip_restore and os.path.isdir(LOCAL_LIVE_DIR):
        print("    [ 0] 복원하지 않고 기존 data\\private\\coolify_live 그대로 8080 실행")

    print()
    hint = "번호 선택 [Enter = 1번 최신 파일] 또는 파일 경로 직접 붙여넣기" if items else "백업 파일(.tar.gz) 경로를 붙여넣으세요"
    ans = input(f"  {hint}: ").strip().strip('"')

    if not ans:
        if items:
            return items[0]
        raise RuntimeError("선택할 백업 파일이 없습니다. 먼저 '1_백업_다운로드.bat'로 백업을 만들어 주세요.")
    if allow_skip_restore and ans == "0":
        return None
    if ans.isdigit():
        idx = int(ans)
        if 1 <= idx <= len(items):
            return items[idx - 1]
        raise RuntimeError(f"목록 범위(1~{len(items)}) 밖의 번호입니다: {ans}")
    if not os.path.isfile(ans):
        raise RuntimeError(f"백업 파일을 찾을 수 없습니다: {ans}")
    return os.path.abspath(ans)


def is_port_in_use(port: int) -> bool:
    for host in ("127.0.0.1", "localhost"):
        try:
            with socket.create_connection((host, port), timeout=0.6):
                return True
        except OSError:
            continue
    return False


# ── 서브커맨드 1: 백업 ──
def cmd_backup(args: argparse.Namespace) -> int:
    env_cfg = load_coolify_env()
    out_dir = os.path.abspath(args.out_dir) if args.out_dir else downloads_dir()
    os.makedirs(out_dir, exist_ok=True)
    dest_path = make_backup_filename(out_dir)

    print("============================================================")
    print("  [1] Rent3 데이터 백업 → Downloads 저장")
    print("============================================================")
    print(f"  저장 위치 : {out_dir}")
    print(f"  파일 형식 : rent3_backup_YYYYMMDD_HH-MM.tar.gz")
    print("              (Windows 파일명 규칙상 ':' 대신 '-' 사용)")

    source = (args.source or "").strip().lower() or "coolify"

    if source == "coolify":
        base_url, token, bkey = prompt_coolify_auth(env_cfg)
        print("\n  [1/3] Coolify 서버에서 최신 백업 생성 중...")
        _, run_res = api_json(base_url, "POST", "/api/rent3_admin/backups/run", {}, token=token, backup_key=bkey, timeout=120)
        server_name = str((run_res.get("backup") or {}).get("name") or "")
        if not server_name:
            raise RuntimeError("서버가 백업 파일 이름을 돌려주지 않았습니다.")
        print(f"        서버 백업 생성 완료: {server_name}")

        print(f"  [2/3] Downloads 폴더로 내려받는 중 → {os.path.basename(dest_path)}")
        dl_bytes = download_backup_file(base_url, server_name, dest_path, token=token, backup_key=bkey)

        print("  [3/3] 다운로드된 백업 파일 무결성 검사 중...")
        v = bk.verify(dest_path)
        if not v["ok"]:
            raise RuntimeError("다운로드된 백업이 손상되었습니다: " + "; ".join(v["problems"]))
        counts = inspect_backup_counts(dest_path)
        print()
        print("============================================================")
        print("  [완료] Coolify 백업이 Downloads 폴더에 저장되었습니다!")
        print(f"  파일 경로 : {dest_path}")
        print(f"  파일 크기 : {fmt_size(dl_bytes)} (내부 파일 {v['files']}개 · 검사 통과)")
        print(f"  데이터    : {format_counts_line(counts)}")
        print("============================================================")
        return 0

    if source in ("local8080", "pool"):
        target_pool = LOCAL_LIVE_DIR if source == "local8080" else DEFAULT_POOL_DIR
        label = "로컬 8080(coolify_live)" if source == "local8080" else "기본 로컬 풀(rent3_pool)"
        print(f"\n  [1/2] {label} 압축 백업 중...")
        res = pack_local_pool(target_pool, dest_path)
        print("  [2/2] 무결성 검사 통과!")
        print()
        print("============================================================")
        print(f"  [완료] {label} 백업이 Downloads 폴더에 저장되었습니다!")
        print(f"  파일 경로 : {res['path']}")
        print(f"  파일 크기 : {fmt_size(res['size'])} (내부 파일 {res['files']}개 · 검사 통과)")
        print(f"  데이터    : {format_counts_line(res['counts'])}")
        print("============================================================")
        return 0

    raise RuntimeError(f"알 수 없는 백업 원본입니다: {source}")


# ── 서브커맨드 2: Coolify 운영 서버에 복원 ──
def cmd_restore_coolify(args: argparse.Namespace) -> int:
    env_cfg = load_coolify_env()
    print("============================================================")
    print("  [2] 백업 파일 → Coolify 운영 서버에 복원")
    print("============================================================")

    chosen = pick_backup_file(args.file, allow_skip_restore=False)
    assert chosen is not None

    print(f"\n  [1/4] 로컬 백업 파일 무결성 검사 중: {os.path.basename(chosen)}")
    v = bk.verify(chosen)
    if not v["ok"]:
        raise RuntimeError("백업 파일이 온전하지 않아 중단합니다: " + "; ".join(v["problems"]))
    counts = inspect_backup_counts(chosen)
    print(f"        검사 통과 (파일 {v['files']}개 · 크기 {fmt_size(os.path.getsize(chosen))})")
    print(f"        백업 내용 : {format_counts_line(counts)}")

    print("\n  [2/4] Coolify 인증")
    base_url, token, bkey = prompt_coolify_auth(env_cfg)

    print()
    print("  [주의] Coolify 운영 서버의 현재 Data Pool을 위 백업 파일로 교체합니다.")
    print(f"         대상 서버 : {base_url}")
    print(f"         복원 파일 : {os.path.basename(chosen)}")
    print("         (안전을 위해 교체 직전 Coolify 서버에 자동 백업이 먼저 생성됩니다.)")
    ans = input("\n  계속하려면 YES 를 입력하고 Enter를 누르세요: ").strip()
    if ans != "YES":
        print("\n  [취소] 사용자가 복원을 취소했습니다. Coolify 서버는 변경되지 않았습니다.")
        return 0

    print("\n  [3/4] 백업 업로드 및 Coolify 서버 복원 실행 중... (잠시 기다려 주세요)")
    res = upload_restore_file(base_url, chosen, token=token, backup_key=bkey)

    print("  [4/4] 완료!")
    print()
    print("============================================================")
    print("  [완료] Coolify 운영 서버 복원이 끝났습니다!")
    print(f"  복원 메시지     : {res.get('message', '')}")
    print(f"  직전 안전 백업  : {res.get('pre_backup', '')}")
    if isinstance(res.get("collections"), dict):
        print(f"  복원된 데이터   : {format_counts_line(res['collections'])}")
    print("============================================================")
    return 0


# ── 서브커맨드 3: 로컬 8080에 복원 및 실행 ──
def cmd_restore_local(args: argparse.Namespace) -> int:
    print("============================================================")
    print("  [3] 백업 파일 → 로컬 8080 (data\\private\\coolify_live) 복원")
    print("============================================================")

    if is_port_in_use(args.port):
        print()
        print(f"  [중단] 현재 포트 {args.port} 에서 로컬 서버가 이미 실행 중입니다!")
        print("         실행 중인 로컬 서버 창에서 Ctrl+C 로 서버를 먼저 종료한 뒤")
        print("         이 배치 파일을 다시 실행해 주세요.")
        print("         (실행 중 복원하면 브라우저 요청이 폴더를 덮어쓸 수 있어 자동 차단했습니다.)")
        return 1

    chosen = pick_backup_file(args.file, allow_skip_restore=True)
    if chosen is not None:
        v = bk.verify(chosen)
        if not v["ok"]:
            raise RuntimeError("백업 파일이 온전하지 않아 중단합니다: " + "; ".join(v["problems"]))
        counts = inspect_backup_counts(chosen)
        print(f"\n  선택 파일 : {os.path.basename(chosen)} ({fmt_size(os.path.getsize(chosen))} · 파일 {v['files']}개)")
        print(f"  백업 내용 : {format_counts_line(counts)}")

    run_now = True
    if chosen is not None:
        ans = input(f"\n  복원 완료 후 바로 로컬 {args.port} 서버를 실행할까요? [Y/n, Enter=Y]: ").strip().lower()
        if ans in ("n", "no"):
            run_now = False

    ps1 = os.path.join(ROOT, "scripts", "run_coolify_backup.ps1")
    cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1, "-Port", str(args.port)]
    if chosen is not None:
        cmd.append(chosen)
    if not run_now:
        cmd.append("-RestoreOnly")

    print()
    proc = subprocess.run(cmd, cwd=ROOT)
    return int(proc.returncode)


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Rent3 백업 · Coolify 복원 · 로컬 8080 복원 도구")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_bk = sub.add_parser("backup", help="Coolify 또는 로컬 Data Pool 백업 → Downloads 저장")
    p_bk.add_argument("--source", default="", choices=("", "coolify", "local8080", "pool"))
    p_bk.add_argument("--out-dir", default="")
    p_bk.set_defaults(func=cmd_backup)

    p_rc = sub.add_parser("restore-coolify", help="백업 파일 → Coolify 운영 서버 복원")
    p_rc.add_argument("file", nargs="?", default="")
    p_rc.set_defaults(func=cmd_restore_coolify)

    p_rl = sub.add_parser("restore-local", help="백업 파일 → 로컬 8080 복원")
    p_rl.add_argument("file", nargs="?", default="")
    p_rl.add_argument("--port", type=int, default=8080)
    p_rl.set_defaults(func=cmd_restore_local)

    args = ap.parse_args(argv)
    try:
        return int(args.func(args))
    except KeyboardInterrupt:
        print("\n  [중단] 사용자가 작업을 취소했습니다.")
        return 130
    except Exception as e:
        print(f"\n  [오류] {e}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
