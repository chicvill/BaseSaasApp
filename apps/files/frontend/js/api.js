// apps/files/frontend/js/api.js
// MQnet Files Hub - API 통신 모듈
// 가이드 준수: getApiBase()로 동적 URL 결정 (하드코딩 금지)

/**
 * 현재 접속 컨텍스트에 따라 API 기본 경로를 동적으로 결정
 * - 게이트웨이 /files/ 또는 /filebrowser/ 경로: /api/files or /api/filebrowser
 * - 독립 도메인 또는 로컬: /api
 */
import { MQnetAuth } from './auth_compat.js?v=2.1';

function handleUnauthorized(res) {
  if (res && res.status === 401) {
    MQnetAuth.promptLogin('문서 보관함을 보려면 관리자 또는 임대인 계정으로 로그인해 주세요.');
    const err = new Error('로그인이 필요합니다.');
    err.authRequired = true;
    throw err;
  }
}

export function getApiBase() {
  const p = window.location.pathname;
  if (p.startsWith('/filebrowser')) return '/api/filebrowser';
  if (p.startsWith('/files')) return '/api/files';
  return '/api';
}

const BASE = () => getApiBase();

async function request(path, opts = {}) {
  const url = `${BASE()}${path}`;
  const authHeaders = MQnetAuth.getAuthHeader();
  const headers = { ...authHeaders, ...(opts.headers || {}) };
  const res = await fetch(url, { cache: 'no-store', ...opts, headers });
  handleUnauthorized(res);
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    let parsed = null;
    try { parsed = JSON.parse(errText); } catch {}
    const det = parsed && parsed.detail;
    if (res.status === 503 && det && typeof det === 'object' && det.pc_offline) {
      const offErr = new Error(det.message || '내 PC가 현재 꺼져 있어 문서 보관함(C:\\Users\\USER\\Documents)에 연결할 수 없습니다.');
      offErr.pcOffline = true;
      offErr.pcPath = det.path || 'C:\\Users\\USER\\Documents';
      throw offErr;
    }
    const msg = typeof det === 'string' ? det : ((det && det.message) || errText);
    throw new Error(msg);
  }
  return res;
}

// ── 폴더/파일 목록 조회 ───────────────────────────────────
export async function fetchList(folder = '', scope = '') {
  const q = new URLSearchParams({ folder, t: Date.now() });
  if (scope) q.append('scope', scope);
  const res = await request(`/list?${q.toString()}`);
  return res.json();
}

// ── 파일 검색 ─────────────────────────────────────────────
export async function searchFiles(q, folder = '', scope = '') {
  const params = new URLSearchParams({ q, folder, t: Date.now() });
  if (scope) params.append('scope', scope);
  const res = await request(`/search?${params.toString()}`);
  return res.json();
}

// ── 텍스트 파일 내용 조회 ─────────────────────────────────
export async function fetchTextPreview(path, scope = '') {
  const params = new URLSearchParams({ path });
  if (scope) params.append('scope', scope);
  const res = await request(`/text-preview?${params.toString()}`);
  return res.json();
}

// ── 텍스트 파일 저장 / 편집 ───────────────────────────────
export async function saveTextFile(path, content, scope = '') {
  const url = scope ? `/save-text?scope=${encodeURIComponent(scope)}` : '/save-text';
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, content })
  });
  return res.json();
}

// ── 파일 업로드 (다중 파일 & 사용자 ID 지원) ─────────────
export async function uploadFiles(folder, fileList, onProgress, scope = '', userId = 'demo_user') {
  const formData = new FormData();
  formData.append('folder', folder);
  formData.append('user_id', userId);
  if (scope) formData.append('scope', scope);
  for (const f of fileList) {
    formData.append('files', f, f.name);
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const uploadUrl = scope ? `${BASE()}/upload?scope=${encodeURIComponent(scope)}` : `${BASE()}/upload`;
    xhr.open('POST', uploadUrl);
    xhr.withCredentials = true;
    const authHeaders = MQnetAuth.getAuthHeader();
    for (const [k, v] of Object.entries(authHeaders)) {
      xhr.setRequestHeader(k, v);
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    };
    xhr.onload = () => {
      let respData = {};
      try { respData = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status === 401) {
        MQnetAuth.promptLogin('파일을 업로드하려면 관리자 또는 임대인 계정으로 로그인해 주세요.');
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(respData);
      } else {
        const det = respData.detail;
        let msg = `업로드 실패 (${xhr.status})`;
        if (typeof det === 'string') msg = det;
        else if (det && typeof det === 'object' && det.message) msg = det.message;
        else if (Array.isArray(det) && det.length) msg = det.map((x) => x.msg || JSON.stringify(x)).join(', ');
        else if (respData.message) msg = respData.message;
        const err = new Error(msg);
        err.status = xhr.status;
        err.detail = det;
        reject(err);
      }
    };
    xhr.onerror = () => reject(new Error('네트워크 오류로 업로드에 실패했습니다.'));
    xhr.send(formData);
  });
}

// ── 스토리지 쿼터 및 카테고리별 분석 조회 ─────────────────
export async function fetchQuota(scope = '', userId = 'demo_user') {
  const params = new URLSearchParams({ user_id: userId, t: Date.now() });
  if (scope) params.append('scope', scope);
  const res = await request(`/quota?${params.toString()}`);
  return res.json();
}

// ── 플랜 업그레이드 / 전환 (유료 전환 테스트) ─────────────
export async function upgradePlan(planTier = 'pro', userId = 'demo_user') {
  const res = await request('/upgrade-plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan_tier: planTier, user_id: userId })
  });
  return res.json();
}

// ── 시스템 상태 ───────────────────────────────────────────
export async function fetchSystemStatus() {
  const res = await request('/system-status');
  return res.json();
}


// ── 새 폴더 생성 ──────────────────────────────────────────
export async function createFolder(path, folderName, scope = '') {
  const url = scope ? `/mkdir?scope=${encodeURIComponent(scope)}` : '/mkdir';
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, folder_name: folderName })
  });
  return res.json();
}

// ── 이름 변경 ─────────────────────────────────────────────
export async function renameItem(path, newName, scope = '') {
  const url = scope ? `/rename?scope=${encodeURIComponent(scope)}` : '/rename';
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, new_name: newName })
  });
  return res.json();
}

// ── 삭제 ──────────────────────────────────────────────────
export async function deleteItems(paths, scope = '') {
  const url = scope ? `/delete?scope=${encodeURIComponent(scope)}` : '/delete';
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths })
  });
  return res.json();
}

// ── 복사 ──────────────────────────────────────────────────
export async function copyItems(paths, destFolder = '', scope = '') {
  const url = scope ? `/copy?scope=${encodeURIComponent(scope)}` : '/copy';
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths, dest_folder: destFolder })
  });
  return res.json();
}

// ── 이동 ──────────────────────────────────────────────────
export async function moveItems(paths, destFolder = '', scope = '') {
  const url = scope ? `/move?scope=${encodeURIComponent(scope)}` : '/move';
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ paths, dest_folder: destFolder })
  });
  return res.json();
}


// ── 파일 다운로드 URL 생성 ────────────────────────────────
export function getDownloadUrl(path, scope = '') {
  const p = new URLSearchParams({ path });
  if (scope) p.append('scope', scope);
  return `${BASE()}/download?${p.toString()}`;
}

// ── 파일 인라인 미리보기 URL 생성 ────────────────────────
export function getRawUrl(path, scope = '') {
  const p = new URLSearchParams({ path });
  if (scope) p.append('scope', scope);
  return `${BASE()}/raw?${p.toString()}`;
}



// ── 내 PC 기본 연결 앱으로 파일 열기 (Word, Excel, 한글 등 / chooseApp=true면 앱 선택 창) ───
export async function openFileInDefaultApp(path, scope = '', chooseApp = false) {
  const params = new URLSearchParams({ path });
  if (scope) params.append('scope', scope);
  if (chooseApp) params.append('choose_app', 'true');
  const res = await request(`/open-local?${params.toString()}`, { method: 'POST' });
  return res.json();
}

// ── Windows 탐색기에서 위치 열기 ───────────────────────────
export async function revealInExplorer(path = '', scope = '') {
  const params = new URLSearchParams({ path });
  if (scope) params.append('scope', scope);
  const res = await request(`/reveal-local?${params.toString()}`, { method: 'POST' });
  return res.json();
}
