// apps/photos/frontend/js/services_view.js
// Native built-in File Explorer & Smart Timeline Gallery backed directly by C:\Users\USER\Pictures (and PC Bridge).

import { formatBytes } from './state.js?v=8.8';
import { fetchFolderData, fetchTimelineData, deleteItemApi, createFolderApi, uploadSingleFile } from './api.js?v=8.3';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDate(ts) {
  if (!ts) return '-';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '-';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function offlineHtml(err, onRetryId) {
  const pcPath = (err && err.pcPath) || 'C:\\';
  return `
    <div style="max-width:520px;margin:40px auto;padding:36px 24px;text-align:center;border-radius:16px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.22);color:#e2e8f0;">
      <div style="font-size:48px;margin-bottom:12px;">🖥️💤</div>
      <div style="font-size:18px;font-weight:800;margin-bottom:8px;">내 PC가 현재 꺼져 있습니다</div>
      <div style="font-size:13.5px;line-height:1.65;color:#94a3b8;margin-bottom:18px;">
        사진과 파일은 클라우드가 아닌 <strong>내 PC(${esc(pcPath)})</strong>에 저장됩니다.<br>
        내 PC 전원을 켜고 사진 브릿지를 실행한 뒤 다시 확인해 주세요.
      </div>
      <button type="button" id="${onRetryId}" style="padding:10px 18px;border-radius:10px;border:0;background:#3b82f6;color:#fff;font-size:13.5px;font-weight:700;cursor:pointer;">🔄 내 PC 연결 다시 확인</button>
    </div>`;
}

// ─── 1. 내장 파일 탐색기 (File Explorer) ─────────────────────────────────────
export function createFileExplorerController(hostEl, { onToast } = {}) {
  let curFolder = '';

  async function render(folder = curFolder) {
    curFolder = folder || '';
    hostEl.innerHTML = `<div style="padding:28px;text-align:center;color:#94a3b8;font-size:14px;">📂 폴더 내용을 불러오는 중...</div>`;

    try {
      const data = await fetchFolderData(curFolder);
      const items = Array.isArray(data.items) ? data.items : [];
      const parent = data.parent_folder ?? (curFolder.includes('/') ? curFolder.split('/').slice(0, -1).join('/') : '');
      const baseRoot = data.storage_path || 'C:\\';
      const sep = baseRoot.includes('/') && !baseRoot.includes('\\') ? '/' : '\\';
      const normBase = baseRoot.endsWith(sep) ? baseRoot : `${baseRoot}${sep}`;
      const fullDisplay = curFolder ? `${normBase}${curFolder.replace(/\//g, sep)}` : baseRoot;

      const rowsHtml = items.length === 0
        ? `<tr><td colspan="5" style="padding:36px;text-align:center;color:#94a3b8;">이 폴더는 비어 있습니다.</td></tr>`
        : items.map((it) => {
            const isDir = it.type === 'folder';
            const icon = isDir ? '📁' : (it.type === 'image' ? '🖼️' : (it.type === 'video' ? '🎬' : '📄'));
            const typeLabel = isDir ? '폴더' : (it.type === 'image' ? '사진' : (it.type === 'video' ? '동영상' : '문서'));
            const openHref = it.raw_url || it.url || '';
            return `
              <tr style="border-bottom:1px solid rgba(148,163,184,0.14);">
                <td style="padding:10px 12px;">
                  ${isDir
                    ? `<button type="button" class="fe-nav-btn" data-path="${esc(it.path)}" style="background:none;border:0;color:#93c5fd;font-size:13.5px;font-weight:700;cursor:pointer;text-align:left;padding:0;">${icon} ${esc(it.name)}</button>`
                    : `<a href="${esc(openHref)}" target="_blank" rel="noopener" style="color:#e2e8f0;text-decoration:none;font-size:13.5px;font-weight:600;">${icon} ${esc(it.name)}</a>`}
                </td>
                <td style="padding:10px 12px;color:#94a3b8;font-size:12.5px;white-space:nowrap;">${typeLabel}</td>
                <td style="padding:10px 12px;color:#94a3b8;font-size:12.5px;white-space:nowrap;">${isDir ? '-' : esc(formatBytes(it.size || 0))}</td>
                <td style="padding:10px 12px;color:#94a3b8;font-size:12.5px;white-space:nowrap;">${esc(fmtDate(it.mtime))}</td>
                <td style="padding:10px 12px;white-space:nowrap;text-align:right;">
                  ${!isDir && openHref ? `<a href="${esc(openHref)}" download="${esc(it.name)}" style="padding:5px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.28);color:#cbd5e1;font-size:12px;text-decoration:none;margin-right:4px;">⬇ 저장</a>` : ''}
                  <button type="button" class="fe-del-btn" data-path="${esc(it.path)}" data-name="${esc(it.name)}" style="padding:5px 10px;border-radius:8px;border:1px solid rgba(248,113,113,0.35);background:rgba(239,68,68,0.12);color:#fca5a5;font-size:12px;cursor:pointer;">삭제</button>
                </td>
              </tr>`;
          }).join('');

      hostEl.innerHTML = `
        <div style="max-width:1180px;margin:0 auto;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:14px;padding:12px 14px;border-radius:12px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.2);">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
              <button type="button" id="feUpBtn" ${!curFolder ? 'disabled' : ''} style="padding:7px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(51,65,85,0.6);color:#e2e8f0;font-size:12.5px;font-weight:700;cursor:${curFolder ? 'pointer' : 'not-allowed'};opacity:${curFolder ? '1' : '0.45'};">⬆ 상위 폴더</button>
              <button type="button" id="feRootBtn" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:rgba(51,65,85,0.6);color:#e2e8f0;font-size:12.5px;font-weight:700;cursor:pointer;">🏠 최상위</button>
              <code style="font-size:12.5px;color:#93c5fd;word-break:break-all;">${esc(fullDisplay)}</code>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <button type="button" id="feMkdirBtn" style="padding:7px 12px;border-radius:8px;border:1px solid rgba(96,165,250,0.4);background:rgba(59,130,246,0.18);color:#bfdbfe;font-size:12.5px;font-weight:700;cursor:pointer;">📁 새 폴더</button>
              <label style="padding:7px 12px;border-radius:8px;border:0;background:#2563eb;color:#fff;font-size:12.5px;font-weight:700;cursor:pointer;">
                📤 파일 업로드
                <input type="file" id="feUploadInput" multiple style="display:none;">
              </label>
            </div>
          </div>

          <div style="overflow-x:auto;border-radius:12px;border:1px solid rgba(148,163,184,0.2);background:rgba(15,23,42,0.75);">
            <table style="width:100%;border-collapse:collapse;min-width:620px;">
              <thead>
                <tr style="background:rgba(30,41,59,0.9);border-bottom:1px solid rgba(148,163,184,0.22);text-align:left;">
                  <th style="padding:10px 12px;font-size:12.5px;color:#cbd5e1;">이름 (${items.length}개)</th>
                  <th style="padding:10px 12px;font-size:12.5px;color:#cbd5e1;">유형</th>
                  <th style="padding:10px 12px;font-size:12.5px;color:#cbd5e1;">크기</th>
                  <th style="padding:10px 12px;font-size:12.5px;color:#cbd5e1;">수정일</th>
                  <th style="padding:10px 12px;font-size:12.5px;color:#cbd5e1;text-align:right;">작업</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>`;

      hostEl.querySelector('#feUpBtn')?.addEventListener('click', () => render(parent));
      hostEl.querySelector('#feRootBtn')?.addEventListener('click', () => render(''));
      hostEl.querySelectorAll('.fe-nav-btn').forEach((btn) => {
        btn.addEventListener('click', () => render(btn.dataset.path || ''));
      });
      hostEl.querySelector('#feMkdirBtn')?.addEventListener('click', async () => {
        const name = window.prompt('새 폴더 이름을 입력하세요:');
        if (!name || !name.trim()) return;
        try {
          await createFolderApi(curFolder, name.trim());
          if (onToast) onToast(`'${name.trim()}' 폴더를 생성했습니다.`, '📁');
          await render(curFolder);
        } catch (e) {
          if (onToast) onToast(`폴더 생성 실패: ${e.message}`, '⚠️');
        }
      });
      hostEl.querySelector('#feUploadInput')?.addEventListener('change', async (e) => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        if (onToast) onToast(`${files.length}개 파일 업로드를 시작합니다...`, '📤');
        let ok = 0;
        for (const f of files) {
          try {
            await uploadSingleFile(f, 'copy', null, curFolder);
            ok++;
          } catch (_) {}
        }
        if (onToast) onToast(`${ok}/${files.length}개 파일을 내 PC에 저장했습니다.`, '✅');
        await render(curFolder);
      });
      hostEl.querySelectorAll('.fe-del-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const p = btn.dataset.path || '';
          const nm = btn.dataset.name || p;
          if (!window.confirm(`'${nm}' 항목을 내 PC에서 삭제할까요?`)) return;
          try {
            await deleteItemApi(p);
            if (onToast) onToast(`'${nm}'을(를) 삭제했습니다.`, '🗑️');
            await render(curFolder);
          } catch (e) {
            if (onToast) onToast(`삭제 실패: ${e.message}`, '⚠️');
          }
        });
      });
    } catch (err) {
      if (err && err.pcOffline) {
        hostEl.innerHTML = offlineHtml(err, 'feRetryPcBtn');
        hostEl.querySelector('#feRetryPcBtn')?.addEventListener('click', () => render(curFolder));
      } else {
        hostEl.innerHTML = `<div style="padding:32px;text-align:center;color:#fca5a5;">파일 목록을 불러오지 못했습니다: ${esc(err.message)}</div>`;
      }
    }
  }

  return { render, refresh: () => render(curFolder) };
}

// ─── 2. 내장 AI 스마트 갤러리 (월별 타임라인 · 연도/앨범/키워드 검색) ───────
export function createSmartGalleryController(hostEl) {
  let stateQ = '';
  let stateYear = '';
  let stateFolder = '';

  function openQuickPreview(item) {
    const prev = document.getElementById('sgPreviewModal');
    if (prev) prev.remove();
    const m = document.createElement('div');
    m.id = 'sgPreviewModal';
    m.style.cssText = 'position:fixed;inset:0;z-index:1200;background:rgba(2,6,23,0.88);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px;';
    const mediaHtml = item.type === 'video'
      ? `<video src="${esc(item.raw_url)}" controls autoplay style="max-width:92vw;max-height:76vh;border-radius:12px;background:#000;"></video>`
      : `<img src="${esc(item.raw_url)}" alt="${esc(item.name)}" style="max-width:92vw;max-height:76vh;object-fit:contain;border-radius:12px;">`;
    m.innerHTML = `
      <div style="width:100%;max-width:960px;display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;color:#f8fafc;">
        <div style="font-size:13.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.folder)} / ${esc(item.name)} <span style="color:#94a3b8;font-weight:500;">(${esc(item.date_str)} · ${esc(item.formatted_size)})</span></div>
        <div style="display:flex;gap:8px;">
          <a href="${esc(item.raw_url)}" download="${esc(item.name)}" style="padding:6px 12px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-size:12.5px;font-weight:700;">⬇ 원본 저장</a>
          <button type="button" id="sgClosePrev" style="padding:6px 12px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:rgba(30,41,59,0.8);color:#fff;font-size:12.5px;font-weight:700;cursor:pointer;">✕ 닫기</button>
        </div>
      </div>
      ${mediaHtml}
    `;
    document.body.appendChild(m);
    m.querySelector('#sgClosePrev')?.addEventListener('click', () => m.remove());
    m.addEventListener('click', (e) => { if (e.target === m) m.remove(); });
  }

  async function render() {
    hostEl.innerHTML = `<div style="padding:28px;text-align:center;color:#94a3b8;font-size:14px;">✨ 스마트 갤러리 타임라인을 구성하는 중...</div>`;
    try {
      const data = await fetchTimelineData({ q: stateQ, year: stateYear, folder: stateFolder, limit: 240 });
      const years = Array.isArray(data.years) ? data.years : [];
      const folders = Array.isArray(data.top_folders) ? data.top_folders : [];
      const groups = Array.isArray(data.groups) ? data.groups : [];

      const chipStyle = (active) => active
        ? 'padding:5px 11px;border-radius:999px;border:1px solid #60a5fa;background:#2563eb;color:#fff;font-size:12px;font-weight:700;cursor:pointer;'
        : 'padding:5px 11px;border-radius:999px;border:1px solid rgba(148,163,184,0.28);background:rgba(30,41,59,0.7);color:#cbd5e1;font-size:12px;font-weight:600;cursor:pointer;';

      const timelineHtml = groups.length === 0
        ? `<div style="padding:44px;text-align:center;color:#94a3b8;font-size:14px;">조건에 맞는 사진·동영상이 없습니다.</div>`
        : groups.map((g) => `
            <div style="margin-bottom:22px;">
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
                <h3 style="margin:0;font-size:15.5px;color:#f1f5f9;font-weight:800;">📅 ${esc(g.label)}</h3>
                <span style="font-size:12px;color:#94a3b8;">${Number(g.count || 0)}개</span>
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px;">
                ${(g.items || []).map((it, idx) => `
                  <button type="button" class="sg-card" data-ym="${esc(g.ym)}" data-idx="${idx}" style="position:relative;aspect-ratio:1/1;border-radius:12px;overflow:hidden;border:1px solid rgba(148,163,184,0.2);background:#1e293b;padding:0;cursor:pointer;text-align:left;">
                    ${it.type === 'image'
                      ? `<img src="${esc(it.thumb_url)}" loading="lazy" alt="${esc(it.name)}" style="width:100%;height:100%;object-fit:cover;display:block;">`
                      : `<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#93c5fd;font-size:28px;">🎬<span style="font-size:11.5px;margin-top:4px;color:#cbd5e1;padding:0 6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%;">${esc(it.name)}</span></div>`}
                    <div style="position:absolute;left:0;right:0;bottom:0;padding:5px 7px;background:linear-gradient(transparent,rgba(2,6,23,0.85));color:#f8fafc;font-size:11.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                      ${esc(it.folder)} · ${esc(it.date_str.slice(5))}
                    </div>
                  </button>`).join('')}
              </div>
            </div>`).join('');

      hostEl.innerHTML = `
        <div style="max-width:1240px;margin:0 auto;">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:14px;">
            <div style="padding:12px 14px;border-radius:12px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.2);">
              <div style="font-size:12px;color:#94a3b8;">🖼️ 전체 사진</div>
              <div style="font-size:20px;font-weight:800;color:#f8fafc;margin-top:2px;">${Number(data.total_photos || 0).toLocaleString()}장</div>
            </div>
            <div style="padding:12px 14px;border-radius:12px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.2);">
              <div style="font-size:12px;color:#94a3b8;">🎬 전체 동영상</div>
              <div style="font-size:20px;font-weight:800;color:#f8fafc;margin-top:2px;">${Number(data.total_videos || 0).toLocaleString()}개</div>
            </div>
            <div style="padding:12px 14px;border-radius:12px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.2);">
              <div style="font-size:12px;color:#94a3b8;">🔎 현재 필터 결과</div>
              <div style="font-size:20px;font-weight:800;color:#93c5fd;margin-top:2px;">${Number(data.matched_total || 0).toLocaleString()}개</div>
            </div>
            <div style="padding:12px 14px;border-radius:12px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.2);">
              <div style="font-size:12px;color:#94a3b8;">🖥️ 연결된 PC 보관함</div>
              <div style="font-size:12.5px;font-weight:700;color:#86efac;margin-top:6px;word-break:break-all;">${esc(data.storage_path || 'C:\\')}</div>
            </div>
          </div>

          <div style="padding:12px 14px;border-radius:12px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.2);margin-bottom:16px;">
            <form id="sgSearchForm" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <input id="sgSearchInput" type="search" value="${esc(stateQ)}" placeholder="🔍 폴더명·파일명·연도(예: 가족, 2025, 아라뱃길)로 스마트 검색..." style="flex:1;min-width:220px;padding:9px 12px;border-radius:10px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#f8fafc;font-size:13.5px;">
              <button type="submit" style="padding:9px 16px;border-radius:10px;border:0;background:#2563eb;color:#fff;font-size:13px;font-weight:700;cursor:pointer;">검색</button>
              ${(stateQ || stateYear || stateFolder) ? `<button type="button" id="sgResetBtn" style="padding:9px 12px;border-radius:10px;border:1px solid rgba(148,163,184,0.3);background:transparent;color:#cbd5e1;font-size:12.5px;cursor:pointer;">필터 초기화</button>` : ''}
            </form>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
              <button type="button" class="sg-year-chip" data-year="" style="${chipStyle(!stateYear)}">전체 연도</button>
              ${years.map((y) => `<button type="button" class="sg-year-chip" data-year="${esc(y.year)}" style="${chipStyle(stateYear === y.year)}">${esc(y.year)}년 (${y.count})</button>`).join('')}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="sg-folder-chip" data-folder="" style="${chipStyle(!stateFolder)}">전체 앨범</button>
              ${folders.map((f) => `<button type="button" class="sg-folder-chip" data-folder="${esc(f.name)}" style="${chipStyle(stateFolder === f.name)}">📁 ${esc(f.name)} (${f.count})</button>`).join('')}
            </div>
          </div>

          ${timelineHtml}
        </div>`;

      hostEl.querySelector('#sgSearchForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        stateQ = (hostEl.querySelector('#sgSearchInput')?.value || '').trim();
        render();
      });
      hostEl.querySelector('#sgResetBtn')?.addEventListener('click', () => {
        stateQ = ''; stateYear = ''; stateFolder = '';
        render();
      });
      hostEl.querySelectorAll('.sg-year-chip').forEach((btn) => {
        btn.addEventListener('click', () => { stateYear = btn.dataset.year || ''; render(); });
      });
      hostEl.querySelectorAll('.sg-folder-chip').forEach((btn) => {
        btn.addEventListener('click', () => { stateFolder = btn.dataset.folder || ''; render(); });
      });
      const groupMap = Object.fromEntries(groups.map((g) => [g.ym, g.items || []]));
      hostEl.querySelectorAll('.sg-card').forEach((card) => {
        card.addEventListener('click', () => {
          const arr = groupMap[card.dataset.ym] || [];
          const it = arr[Number(card.dataset.idx || 0)];
          if (it) openQuickPreview(it);
        });
      });
    } catch (err) {
      if (err && err.pcOffline) {
        hostEl.innerHTML = offlineHtml(err, 'sgRetryPcBtn');
        hostEl.querySelector('#sgRetryPcBtn')?.addEventListener('click', () => render());
      } else {
        hostEl.innerHTML = `<div style="padding:32px;text-align:center;color:#fca5a5;">스마트 갤러리를 불러오지 못했습니다: ${esc(err.message)}</div>`;
      }
    }
  }

  return { render, refresh: () => render() };
}
