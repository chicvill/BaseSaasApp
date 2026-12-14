import { state } from './state.js?v=8.8';
import { MQnetAuth } from './auth_compat.js?v=8.9';

function handleUnauthorized(res) {
  if (res && res.status === 401) {
    MQnetAuth.promptLogin('사진 보관함을 보려면 관리자 또는 임대인 계정으로 로그인해 주세요.');
    const err = new Error('로그인이 필요합니다.');
    err.authRequired = true;
    throw err;
  }
}

/**
 * Determine API base path adaptively:
 * If accessed via Gateway (/photos/...), use /api/photos or /api
 * If accessed standalone, use /api
 */
export function getApiBase() {
  const p = window.location.pathname;
  if (p.startsWith('/photos') || p.startsWith('/gallery')) {
    return '/api/photos';
  }
  return '/api';
}

export async function fetchQuota(userId = '') {
  const base = getApiBase();
  const p = new URLSearchParams({ t: Date.now() });
  if (userId) p.append('user_id', userId);
  const res = await fetch(`${base}/quota?${p.toString()}`, {
    headers: MQnetAuth.getAuthHeader(),
    credentials: 'same-origin',
    cache: 'no-store'
  });
  handleUnauthorized(res);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

export async function upgradePlan(planTier = 'pro', userId = '') {
  const base = getApiBase();
  const res = await fetch(`${base}/upgrade-plan`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...MQnetAuth.getAuthHeader()
    },
    credentials: 'same-origin',
    body: JSON.stringify({ plan_tier: planTier, user_id: userId })
  });
  handleUnauthorized(res);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

export async function fetchPcStatus(force = false) {
  const base = getApiBase();
  const res = await fetch(`${base}/pc-status?force=${force ? 1 : 0}&t=${Date.now()}`, {
    headers: MQnetAuth.getAuthHeader(),
    credentials: 'same-origin',
    cache: 'no-store'
  });
  handleUnauthorized(res);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

export async function fetchTimelineData({ q = '', year = '', folder = '', limit = 240 } = {}) {
  const base = getApiBase();
  const p = new URLSearchParams({ t: String(Date.now()), limit: String(limit) });
  if (q) p.set('q', q);
  if (year) p.set('year', year);
  if (folder) p.set('folder', folder);
  const res = await fetch(`${base}/timeline?${p.toString()}`, {
    headers: MQnetAuth.getAuthHeader(),
    credentials: 'same-origin',
    cache: 'no-store'
  });
  handleUnauthorized(res);
  if (res.status === 503) {
    let body = null;
    try { body = await res.json(); } catch (_) {}
    const det = (body && body.detail) || body || {};
    if (det && det.pc_offline) {
      const offErr = new Error(det.message || '내 PC가 현재 꺼져 있습니다.');
      offErr.pcOffline = true;
      offErr.pcPath = det.path || 'C:\\Users\\USER\\Pictures';
      throw offErr;
    }
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: 타임라인을 불러오지 못했습니다.`);
  return await res.json();
}

export async function fetchFolderData(folderPath) {
  const base = getApiBase();
  const url = `${base}/list?folder=${encodeURIComponent(folderPath)}&t=${Date.now()}`;
  let lastErr = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: MQnetAuth.getAuthHeader(),
        credentials: 'same-origin',
        cache: 'no-store'
      });
      handleUnauthorized(res);
      if (res.ok) {
        return await res.json();
      }
      if (res.status === 503) {
        let body = null;
        try { body = await res.json(); } catch (_) {}
        const det = (body && body.detail) || body || {};
        if (det && det.pc_offline) {
          const offErr = new Error(det.message || '내 PC가 현재 꺼져 있어 사진 보관함(C:\\Users\\USER\\Pictures)에 연결할 수 없습니다.');
          offErr.pcOffline = true;
          offErr.pcPath = det.path || 'C:\\Users\\USER\\Pictures';
          throw offErr;
        }
      }
      // If /api/photos/list returned 404, fallback to /api/list
      if (base !== '/api') {
        const fbUrl = `/api/list?folder=${encodeURIComponent(folderPath)}&t=${Date.now()}`;
        const fbRes = await fetch(fbUrl, {
          headers: MQnetAuth.getAuthHeader(),
          credentials: 'same-origin',
          cache: 'no-store'
        });
        handleUnauthorized(fbRes);
        if (fbRes.ok) return await fbRes.json();
      }
      lastErr = new Error(`HTTP ${res.status}: 폴더 데이터를 불러올 수 없습니다.`);
    } catch (e) {
      if (e && (e.pcOffline || e.authRequired)) throw e;
      lastErr = e;
    }
    if (attempt < 2) {
      await new Promise(r => setTimeout(r, 600));
    }
  }
  throw lastErr || new Error('폴더 데이터를 불러올 수 없습니다.');
}

export function uploadSingleFile(fileItem, mode, onProgress, targetFolder) {
  return new Promise((resolve, reject) => {
    const file = (fileItem && fileItem.file) ? fileItem.file : fileItem;
    const relPath = (fileItem && fileItem.relativePath) ? fileItem.relativePath : (file.webkitRelativePath || file.name);

    const uploadFolder = (targetFolder !== undefined && targetFolder !== null) ? targetFolder : (state.currentFolder || '');

    // Guard: If a directory handle is passed as File (size 0, no type, no extension)
    if (!file || (file.size === 0 && !file.type && !file.name.includes('.'))) {
      const folderName = (file && file.name) ? file.name : (relPath || '');
      if (folderName && folderName !== 'undefined') {
        createFolderApi(uploadFolder, folderName)
          .then(() => resolve(JSON.stringify({ success: true, folder: folderName })))
          .catch(err => reject(err));
      } else {
        resolve(JSON.stringify({ success: true }));
      }
      return;
    }

    const fileName = (file && file.name) ? file.name : (relPath.split('/').pop() || 'photo.jpg');

    const formData = new FormData();
    formData.append('folder', uploadFolder);
    formData.append('mode', mode || state.currentUploadMode || 'copy');
    formData.append('relative_path', relPath);
    formData.append('files', file, fileName);

    const base = getApiBase();
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/upload`);
    xhr.withCredentials = true;

    const authHeaders = MQnetAuth.getAuthHeader();
    for (const [k, v] of Object.entries(authHeaders)) {
      xhr.setRequestHeader(k, v);
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) {
        const percent = Math.round((e.loaded / e.total) * 100);
        onProgress(percent, e.loaded, e.total);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.responseText);
      } else {
        if (xhr.status === 401) {
          MQnetAuth.promptLogin('사진을 업로드하려면 관리자 또는 임대인 계정으로 로그인해 주세요.');
        }
        let msg = `HTTP ${xhr.status}`;
        let respData = {};
        try {
          respData = JSON.parse(xhr.responseText);
          if (typeof respData.detail === 'string') {
            msg = respData.detail;
          } else if (respData.detail?.message) {
            msg = respData.detail.message;
          } else if (Array.isArray(respData.detail)) {
            msg = respData.detail.map(d => d.msg || JSON.stringify(d)).join(', ');
          } else if (respData.detail) {
            msg = JSON.stringify(respData.detail);
          } else if (respData.message) {
            msg = respData.message;
          }
        } catch (e) {}
        const err = new Error(msg);
        err.status = xhr.status;
        err.detail = respData.detail;
        reject(err);
      }
    };

    xhr.onerror = () => {
      // Fallback: If ${base}/upload failed, try /api/upload
      if (base !== '/api') {
        const fallbackXhr = new XMLHttpRequest();
        fallbackXhr.open('POST', '/api/upload');
        fallbackXhr.withCredentials = true;
        for (const [k, v] of Object.entries(MQnetAuth.getAuthHeader())) {
          fallbackXhr.setRequestHeader(k, v);
        }
        if (xhr.upload.onprogress) fallbackXhr.upload.onprogress = xhr.upload.onprogress;
        fallbackXhr.onload = () => {
          if (fallbackXhr.status >= 200 && fallbackXhr.status < 300) {
            resolve(fallbackXhr.responseText);
          } else {
            let msg = `HTTP ${fallbackXhr.status}`;
            try {
              const res = JSON.parse(fallbackXhr.responseText);
              if (typeof res.detail === 'string') {
                msg = res.detail;
              } else if (Array.isArray(res.detail)) {
                msg = res.detail.map(d => d.msg || JSON.stringify(d)).join(', ');
              } else if (res.detail) {
                msg = JSON.stringify(res.detail);
              }
            } catch (e) {}
            reject(new Error(msg));
          }
        };
        fallbackXhr.onerror = () => reject(new Error('네트워크 오류 (HTTP 전송 중 단절)'));
        fallbackXhr.ontimeout = () => reject(new Error('요청 시간 초과'));
        fallbackXhr.send(formData);
        return;
      }
      reject(new Error('네트워크 오류 (HTTP 전송 중 단절)'));
    };

    xhr.ontimeout = () => reject(new Error('요청 시간 초과'));

    xhr.send(formData);
  });
}

export async function createFolderApi(folder, name) {
  const base = getApiBase();
  const formData = new FormData();
  formData.append('folder', folder);
  formData.append('name', name);
  let res = await fetch(`${base}/mkdir`, { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  if (res.status === 404 && base !== '/api') {
    res = await fetch('/api/mkdir', { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.detail || '폴더 생성 실패');
  }
  return await res.json();
}

export async function deleteItemApi(path) {
  const base = getApiBase();
  const formData = new FormData();
  formData.append('path', path);
  let res = await fetch(`${base}/delete`, { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  if (res.status === 404 && base !== '/api') {
    res = await fetch('/api/delete', { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    let errMsg = `삭제 실패 (HTTP ${res.status})`;
    try {
      const err = await res.json();
      const det = err && err.detail;
      errMsg = typeof det === 'string' ? det : ((det && det.message) || errMsg);
    } catch (_) {}
    throw new Error(errMsg);
  }
  return await res.json();
}

export async function batchDeleteApi(paths) {
  const base = getApiBase();
  const formData = new FormData();
  paths.forEach(p => formData.append('paths', p));
  let res = await fetch(`${base}/batch_delete`, { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  if (res.status === 404 && base !== '/api') {
    res = await fetch('/api/batch_delete', { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    let errMsg = `다중 삭제 실패 (HTTP ${res.status})`;
    try {
      const err = await res.json();
      const det = err && err.detail;
      errMsg = typeof det === 'string' ? det : ((det && det.message) || errMsg);
    } catch (_) {}
    throw new Error(errMsg);
  }
  return await res.json();
}

export async function moveItemApi(src, destFolder) {
  const base = getApiBase();
  const formData = new FormData();
  formData.append('src', src);
  formData.append('dest_folder', destFolder || '');
  let res = await fetch(`${base}/move`, { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  if (res.status === 404 && base !== '/api') {
    res = await fetch('/api/move', { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || '이동 실패');
  }
  return await res.json();
}

export async function batchMoveApi(paths, destFolder) {
  const base = getApiBase();
  const formData = new FormData();
  paths.forEach(p => formData.append('paths', p));
  formData.append('dest_folder', destFolder || '');
  let res = await fetch(`${base}/batch_move`, { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  if (res.status === 404 && base !== '/api') {
    res = await fetch('/api/batch_move', { method: 'POST', headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', body: formData });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || '다중 이동 실패');
  }
  return await res.json();
}

export async function fetchFoldersApi() {
  const base = getApiBase();
  let res = await fetch(`${base}/folders?t=${Date.now()}`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', cache: 'no-store' });
  if (res.status === 404 && base !== '/api') {
    res = await fetch(`/api/folders?t=${Date.now()}`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin', cache: 'no-store' });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    throw new Error('폴더 목록을 불러오지 못했습니다.');
  }
  return await res.json();
}

export async function fetchStorageInfo() {
  const base = getApiBase();
  try {
    let res = await fetch(`${base}/storage`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin' });
    if (res.status === 404 && base !== '/api') {
      res = await fetch('/api/storage', { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin' });
    }
    if (!res.ok) return null;
    return await res.json();
  } catch (err) {
    return null;
  }
}

export async function analyzePhotoApi(filePath) {
  const base = getApiBase();
  try {
    let res = await fetch(`${base}/ai/analyze?file_path=${encodeURIComponent(filePath)}`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin' });
    if (res.status === 404 && base !== '/api') {
      res = await fetch(`/api/ai/analyze?file_path=${encodeURIComponent(filePath)}`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin' });
    }
    handleUnauthorized(res);
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || 'AI 분석 실패');
    }
    return await res.json();
  } catch (err) {
    throw err;
  }
}

export async function fetchDuplicatesApi(folder = '', recursive = true, mode = 'exact', limit = 100) {
  const base = getApiBase();
  const q = new URLSearchParams({
    folder: folder || '',
    recursive: String(recursive),
    mode: mode || 'exact',
    limit: String(limit),
    t: String(Date.now())
  });
  let res = await fetch(`${base}/duplicates?${q.toString()}`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin' });
  if (res.status === 404 && base !== '/api') {
    res = await fetch(`/api/duplicates?${q.toString()}`, { headers: MQnetAuth.getAuthHeader(), credentials: 'same-origin' });
  }
  handleUnauthorized(res);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.detail || '중복 사진 감지 실패');
  }
  return await res.json();
}

