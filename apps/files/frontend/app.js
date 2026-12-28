import { state } from './js/state.js?v=2.0';
import { MQnetAuth } from './js/auth_compat.js?v=2.1';
import {
  fetchList, searchFiles, uploadFiles, deleteItems, copyItems, moveItems,
  getDownloadUrl, getRawUrl, openFileInDefaultApp, revealInExplorer,
  fetchSystemStatus, fetchQuota, upgradePlan
} from './js/api.js?v=2.3';
import {
  renderBreadcrumbs, renderFolderGrid, renderFileGrid, renderFileList,
  showLoading, showEmpty, showToast, updateStatusBar, updateSelectionToolbar,
  renderStorageQuotaWidget, setupDragDropOverlay, escHtml,
  syncSelectionUI, setupMarqueeSelection, formatStoragePath
} from './js/ui.js?v=2.4';
import {
  openPreviewModal, closePreviewModal,
  openTextEditModal, submitTextEditModal,
  openMkdirModal, submitMkdirModal,
  openRenameModal, submitRenameModal,
  openDeleteModal, confirmDelete,
  openUploadModal, closeUploadModal,
  openUpgradeModal, closeModal,
  showContextMenu
} from './js/modals.js?v=2.0';



// ── DOM 요소 참조 ─────────────────────────────────────────
const breadcrumbEl      = document.getElementById('breadcrumbsNav');
const folderContainer   = document.getElementById('folderGridContainer');
const fileContainer     = document.getElementById('fileGridContainer');
const folderSection     = document.getElementById('folderSection');
const fileSection       = document.getElementById('fileSection');
const mainViewport      = document.getElementById('mainViewport');
const searchInput       = document.getElementById('globalSearchInput');
const storageBadgeEl    = document.getElementById('storageInfoBadge');
const scopeSelect       = document.getElementById('scopeSelect');
const viewGridBtn       = document.getElementById('viewGridBtn');
const viewListBtn       = document.getElementById('viewListBtn');
const dropzoneOverlay   = document.getElementById('dropzoneOverlay');
const uploadFileInput   = document.getElementById('uploadFileInput');
const uploadFolderInput = document.getElementById('uploadFolderInput');

// 선택 툴바 버튼들
const selOpenBtn        = document.getElementById('selOpenBtn');
const selEditBtn        = document.getElementById('selEditBtn');
const selRenameBtn      = document.getElementById('selRenameBtn');
const selDeleteBtn      = document.getElementById('selDeleteBtn');
const selDownloadBtn    = document.getElementById('selDownloadBtn');
const selPreviewBtn     = document.getElementById('selPreviewBtn');
const selClearBtn       = document.getElementById('selClearBtn');
const selCopyBtn        = document.getElementById('selCopyBtn');
const selCutBtn         = document.getElementById('selCutBtn');
const selPasteBtn       = document.getElementById('selPasteBtn');
const selectAllBtn      = document.getElementById('selectAllBtn');
const toolbarPasteBtn   = document.getElementById('toolbarPasteBtn');


const navBackBtn        = document.getElementById('navBackBtn');
const navForwardBtn     = document.getElementById('navForwardBtn');
const navUpBtn          = document.getElementById('navUpBtn');
const navRefreshBtn     = document.getElementById('navRefreshBtn');
const sortSelectEl      = document.getElementById('sortSelect');

// Windows 탐색기 방식 방문 히스토리 스택
const navHistory = [];
let navIndex = -1;

function updateNavButtons() {
  if (navBackBtn) navBackBtn.disabled = navIndex <= 0;
  if (navForwardBtn) navForwardBtn.disabled = navIndex < 0 || navIndex >= navHistory.length - 1;
  if (navUpBtn) navUpBtn.disabled = !state.currentPath;
}

function getParentPath(p) {
  const parts = (p || '').split('/').filter(Boolean);
  if (parts.length === 0) return '';
  return parts.slice(0, -1).join('/');
}

function getFullWinPath(relPath) {
  const roots = {
    files: 'C:\\',
    all: 'C:\\',
    photos: 'C:\\Users\\USER\\Pictures',
    downloads: 'C:\\Users\\USER\\Downloads'
  };
  const base = (state.storageRoot || '').trim() || roots[state.scope] || 'C:\\';
  return formatStoragePath(base, relPath);
}

// 실제 연결된 스토리지 루트(Windows C:\ 또는 Ubuntu /home/...)에 맞춰 상단 위치 표시 및 빠른 이동 버튼 갱신
function syncStorageRootUI() {
  const rootPath = (state.storageRoot || '').trim();
  if (!rootPath) return;

  const isPosix = rootPath.startsWith('/');
  const isWinDriveRoot = /^[A-Za-z]:\\?$/.test(rootPath);

  if (scopeSelect) {
    const curOpt = scopeSelect.querySelector(`option[value="${state.scope}"]`);
    if (curOpt) {
      if (state.scope === 'rent3_backup') {
        curOpt.textContent = `🛡️ Rent3 백업 (${rootPath} · 읽기전용)`;
      } else {
        const icon = state.scope === 'photos' ? '🖼️' : state.scope === 'downloads' ? '📥' : (isPosix ? '🐧' : '💻');
        const prefix = isPosix ? '원격 서버' : '내 PC';
        curOpt.textContent = `${icon} ${prefix} (${rootPath})`;
      }
    }
  }

  const quickGroup = document.getElementById('quickAccessGroup');
  if (!quickGroup) return;

  if (isWinDriveRoot) {
    const driveLabel = rootPath.endsWith('\\') ? rootPath : `${rootPath}\\`;
    quickGroup.innerHTML = `
      <span class="subbar-label">📂 폴더</span>
      <button type="button" class="quick-pill ${state.scope === 'files' && !state.currentPath ? 'active' : ''}" data-quick-scope="files" data-quick-path="" title="${escHtml(driveLabel)} 최상위">💻 ${escHtml(driveLabel)}</button>
      <button type="button" class="quick-pill" data-quick-scope="files" data-quick-path="Users/USER/Desktop" title="바탕화면">🖥️ 바탕화면</button>
      <button type="button" class="quick-pill" data-quick-scope="files" data-quick-path="Users/USER/Documents" title="문서 보관함">📁 문서함</button>
      <button type="button" class="quick-pill" data-quick-scope="files" data-quick-path="Users/USER/Pictures" title="사진 보관함">🗂️ 사진함</button>
      <button type="button" class="quick-pill" data-quick-scope="files" data-quick-path="Users/USER/Downloads" title="다운로드">📥 다운로드</button>
      <button type="button" class="quick-pill ${state.scope === 'rent3_backup' ? 'active' : ''}" data-quick-scope="rent3_backup" data-quick-path="" title="Rent3 자동 백업 확인 (읽기전용)">🛡️ Rent3 백업</button>`;
  } else {
    quickGroup.innerHTML = `
      <span class="subbar-label">📂 보관함</span>
      <button type="button" class="quick-pill ${state.scope === 'files' ? 'active' : ''}" data-quick-scope="files" data-quick-path="" title="문서 보관함 (${escHtml(state.scope === 'files' ? rootPath : 'Documents')})">📁 문서함</button>
      <button type="button" class="quick-pill ${state.scope === 'photos' ? 'active' : ''}" data-quick-scope="photos" data-quick-path="" title="사진 보관함">🗂️ 사진함</button>
      <button type="button" class="quick-pill ${state.scope === 'downloads' ? 'active' : ''}" data-quick-scope="downloads" data-quick-path="" title="다운로드">📥 다운로드</button>
      <button type="button" class="quick-pill ${state.scope === 'rent3_backup' ? 'active' : ''}" data-quick-scope="rent3_backup" data-quick-path="" title="Rent3 자동 백업 확인 (읽기전용)">🛡️ Rent3 백업</button>`;
  }
}

async function handleRevealInExplorer(relPath) {
  try {
    const res = await revealInExplorer(relPath || '', state.scope);
    showToast(`📂 ${res?.message || 'Windows 탐색기에서 열었습니다.'}`, 'success');
  } catch (err) {
    showToast(`탐색기 열기 실패: ${err.message}`, 'error');
  }
}

async function handleCopyFullPath(relPath) {
  const full = getFullWinPath(relPath);
  try {
    await navigator.clipboard.writeText(full);
    showToast(`🔗 경로 복사됨: ${full}`, 'success');
  } catch (_) {
    showToast(`경로: ${full}`, 'info');
  }
}

function applySortMode(sortKey) {
  const compareBy = {
    name_asc: (a, b) => a.name.localeCompare(b.name, 'ko'),
    modified_desc: (a, b) => (b.modified || 0) - (a.modified || 0),
    size_desc: (a, b) => (b.size || 0) - (a.size || 0),
    type_asc: (a, b) => (a.extension || '').localeCompare(b.extension || '') || a.name.localeCompare(b.name, 'ko'),
  }[sortKey] || ((a, b) => a.name.localeCompare(b.name, 'ko'));

  state.folders.sort((a, b) =>
    sortKey === 'modified_desc'
      ? (b.modified || 0) - (a.modified || 0)
      : a.name.localeCompare(b.name, 'ko')
  );
  state.filteredFiles.sort(compareBy);
}

// 유료 전환 모달 버튼들
const confirmUpgradeBtn = document.getElementById('confirmUpgradeBtn');
const resetFreeBtn      = document.getElementById('resetFreeBtn');

// ── 스토리지 쿼터 및 실시간 사용량 갱신 ───────────────────
async function refreshQuota() {
  try {
    const quota = await fetchQuota(state.scope, state.currentUser);
    state.quota = quota;
    renderStorageQuotaWidget(storageBadgeEl, quota, () => openUpgradeModal(quota));
  } catch (err) {
    console.warn('쿼터 정보 조회 실패:', err);
  }
}

// ── 탐색 (Navigate) ───────────────────────────────────────
async function navigate(path, options = {}) {
  const { pushHistory = true } = options;
  const targetPath = path || '';
  state.isLoading = true;
  state.isSearchMode = false;
  state.searchQuery = '';
  if (searchInput) searchInput.value = '';
  state.reset();

  showLoading(folderContainer, '');
  showLoading(fileContainer, '폴더를 불러오는 중...');

  try {
    const data = await fetchList(targetPath, state.scope);
    state.setFolderData(data);
    syncStorageRootUI();
    if (pushHistory) {
      const entry = { path: state.currentPath, scope: state.scope };
      const cur = navHistory[navIndex];
      if (!cur || cur.path !== entry.path || cur.scope !== entry.scope) {
        navHistory.splice(navIndex + 1);
        navHistory.push(entry);
        navIndex = navHistory.length - 1;
      }
    }
    if (state.filterCategory && state.filterCategory !== 'all') {
      state.filterCategory = 'all';
      document.querySelectorAll('.filter-pill').forEach((p) => {
        p.classList.toggle('active', p.dataset.category === 'all' || p.dataset.filter === 'all');
      });
    }
    if (sortSelectEl && sortSelectEl.value) {
      applySortMode(sortSelectEl.value);
    }
    renderView();
    updateNavButtons();
    updateStatusBar({ totalCount: state.totalCount, freeSpaceText: state.freeSpaceText });

    // 실시간 스토리지 쿼터 게이지 위젯 갱신
    await refreshQuota();

    // 브레드크럼
    renderBreadcrumbs(breadcrumbEl, state.breadcrumbs, navigate);
  } catch (err) {
    if (err && err.pcOffline) {
      const pcPath = err.pcPath || 'C:\\Users\\USER\\Documents';
      folderContainer.innerHTML = '';
      fileContainer.innerHTML = `
        <div style="max-width:520px;margin:40px auto;padding:42px 24px;text-align:center;border-radius:18px;background:rgba(30,41,59,0.75);border:1px solid rgba(148,163,184,0.22);color:#e2e8f0;">
          <div style="font-size:52px;margin-bottom:12px;">🖥️💤</div>
          <div style="font-size:19px;font-weight:800;margin-bottom:8px;">내 PC가 현재 꺼져 있습니다</div>
          <div style="font-size:14px;line-height:1.65;color:#94a3b8;margin-bottom:20px;">
            문서와 파일은 클라우드 서버가 아닌 <strong>내 PC(${escHtml(pcPath)})</strong>에 안전하게 저장됩니다.<br>
            내 PC 전원을 켜고 브릿지가 실행되면 파일을 보거나 저장할 수 있습니다.
          </div>
          <button type="button" id="filesRetryPcBtn" class="btn btn-primary" style="padding:10px 20px;">🔄 내 PC 연결 다시 확인</button>
        </div>`;
      document.getElementById('filesRetryPcBtn')?.addEventListener('click', () => navigate(path));
    } else {
      showEmpty(fileContainer, '❌', '폴더를 불러오지 못했습니다.', err.message);
      folderContainer.innerHTML = '';
      showToast(err.message, 'error');
    }
  } finally {
    state.isLoading = false;
  }
}

// ── 렌더링 ────────────────────────────────────────────────
function renderView() {
  // 폴더 섹션
  if (state.folders.length) {
    folderSection.classList.remove('hidden');
    renderFolderGrid(
      folderContainer,
      state.folders,
      navigate,
      onToggleSelect,
      (e, item) => showContextMenu(e, item, buildContextMenuActions(item))
    );
  } else {
    folderSection.classList.add('hidden');
    folderContainer.innerHTML = '';
  }

  // 파일 섹션
  const files = state.filteredFiles;
  if (files.length) {
    fileSection.classList.remove('hidden');
    if (state.viewMode === 'grid') {
      renderFileGrid(
        fileContainer,
        files,
        onFileClick,
        onToggleSelect,
        (e, item) => showContextMenu(e, item, buildContextMenuActions(item))
      );
    } else {
      renderFileList(
        fileContainer,
        files,
        onFileClick,
        onToggleSelect,
        (e, item) => showContextMenu(e, item, buildContextMenuActions(item))
      );
    }
  } else if (!state.folders.length) {
    fileSection.classList.add('hidden');
    showEmpty(fileContainer, '📂', '이 폴더는 비어 있습니다.', '파일을 업로드하거나 새 폴더를 만들어 보세요.');
  } else {
    fileSection.classList.add('hidden');
  }

  updateSelectionToolbar();
}

// ── 선택 토글 핸들러 ──────────────────────────────────────
function onToggleSelect(path) {
  state.toggleSelect(path);
  document.querySelectorAll(`[data-path="${CSS.escape(path)}"]`).forEach(el => {
    const isSelected = state.selectedPaths.has(path);
    el.classList.toggle('selected', isSelected);
    const chk = el.querySelector('.item-checkbox');
    if (chk) {
      chk.classList.toggle('checked', isSelected);
      chk.textContent = isSelected ? '✓' : '';
    }
  });
  updateSelectionToolbar();
}

// 현재 브라우저가 스토리지 호스트 PC 본인과 동일한 로컬 환경인지 판별
function isLocalHostDesktop() {
  const h = (window.location.hostname || '').toLowerCase();
  const isLocalHost = h === 'localhost' || h === '127.0.0.1' || h === '::1';
  const isRemotePosix = (state.storageRoot || '').startsWith('/');
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  return isLocalHost && !isRemotePosix && !isMobile;
}

// ── PC 기본 앱 또는 연결 프로그램 선택 창 열기 ──────────────
async function openOnHostPcApp(file, chooseApp = false) {
  if (!file) return;
  if (!isLocalHostDesktop()) {
    await onFileClick(file);
    return;
  }
  try {
    const res = await openFileInDefaultApp(file.path, state.scope, chooseApp);
    showToast(`🚀 ${res?.message || `'${file.name}' 열었습니다.`}`, 'success');
  } catch (err) {
    showToast(`기본 앱 열기 실패: ${err.message}`, 'error');
  }
}

// ── 파일 클릭 핸들러 ──────────────────────────────────────
// - 로컬 PC 직접 접속 시: Windows 기본 앱으로 즉시 열기
// - 원격 접속(클라우드/우분투/모바일): PDF는 새 탭, 이미지·영상·오디오·텍스트·로그는 웹 미리보기,
//   압축(.tar.gz/.zip)·오피스 파일 등은 내 PC로 즉시 다운로드하여 기본 앱으로 열 수 있게 연결
async function onFileClick(file) {
  if (!file) return;

  const ext = (file.extension || '').toLowerCase();
  const nameLower = (file.name || '').toLowerCase();

  if (isLocalHostDesktop()) {
    try {
      const res = await openFileInDefaultApp(file.path, state.scope, false);
      showToast(`🚀 ${res?.message || `'${file.name}' PC 기본 앱으로 열었습니다.`}`, 'success');
      return;
    } catch (err) {
      console.warn('PC 기본 앱 열기 실패, 웹 뷰어/다운로드로 전환:', err);
    }
  }

  // 원격 접속 / 모바일 / 폴백: 실제 브라우저에서 바로 내용 확인 또는 다운로드
  if (ext === '.pdf' || file.mime_type === 'application/pdf') {
    window.open(getRawUrl(file.path, state.scope), '_blank', 'noopener');
    return;
  }

  const textExts = {
    '.txt': 1, '.md': 1, '.json': 1, '.js': 1, '.ts': 1, '.html': 1, '.css': 1,
    '.py': 1, '.yml': 1, '.yaml': 1, '.csv': 1, '.log': 1, '.sh': 1, '.bat': 1,
    '.ps1': 1, '.ini': 1, '.conf': 1, '.env': 1, '.xml': 1, '.sql': 1
  };
  if (
    file.category === 'image' ||
    file.category === 'video' ||
    file.category === 'audio' ||
    file.category === 'code' ||
    file.can_preview ||
    ext in textExts ||
    nameLower === 'dockerfile' ||
    nameLower === 'makefile'
  ) {
    await openPreviewModal(file);
    return;
  }

  // 압축(.tar.gz, .zip), 오피스(.xlsx, .docx, .hwp) 등 바이너리 파일은 내 PC로 다운로드
  const a = document.createElement('a');
  a.href = getDownloadUrl(file.path, state.scope);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  showToast(`⬇ '${file.name}' 다운로드를 시작합니다. 완료 후 클릭하면 내 PC 기본 앱으로 열립니다.`, 'info');
}

// ── 복사 / 잘라내기 / 붙여넣기 핸들러 ──────────────────────
function handleCopy() {
  if (!state.selectedPaths.size) return;
  const paths = Array.from(state.selectedPaths);
  state.setClipboard('copy', paths, state.scope);
  showToast(`${paths.length}개 항목이 복사되었습니다. (붙여넣기: Ctrl+V)`, 'info');
  syncSelectionUI();
}

function handleCut() {
  if (!state.selectedPaths.size) return;
  const paths = Array.from(state.selectedPaths);
  state.setClipboard('cut', paths, state.scope);
  showToast(`${paths.length}개 항목이 잘라내기되었습니다. 이동할 대상 위치에서 붙여넣기(Ctrl+V)하세요.`, 'info');
  syncSelectionUI();
}

async function handlePaste() {
  if (!state.clipboard?.paths?.length) {
    showToast('클립보드에 붙여넣을 항목이 없습니다.', 'info');
    return;
  }

  const { action, paths, scope } = state.clipboard;
  const destFolder = state.currentPath;

  showToast(`${paths.length}개 항목 ${action === 'cut' ? '이동' : '복사'} 처리 중...`, 'info');

  try {
    if (action === 'cut') {
      await moveItems(paths, destFolder, scope);
      state.clearClipboard();
      showToast(`${paths.length}개 항목이 성공적으로 이동되었습니다.`, 'success');
    } else {
      await copyItems(paths, destFolder, scope);
      showToast(`${paths.length}개 항목이 성공적으로 복사되었습니다.`, 'success');
    }
    await navigate(state.currentPath);
    await refreshQuota();
  } catch (err) {
    if (err.message && err.message.includes('QUOTA_EXCEEDED')) {
      openUpgradeModal(state.quota, '저장 용량 쿼터 한도를 초과하여 복사할 수 없습니다.');
    } else {
      showToast(err.message, 'error');
    }
  } finally {
    syncSelectionUI();
  }
}

// ── 컨텍스트 메뉴 액션 정의 ──────────────────────────────
function buildContextMenuActions(item) {
  const actions = [];
  const selectedCount = state.selectedPaths.size;

  if (item && !item.is_dir) {
    actions.push({ icon: '🚀', label: '기본 앱으로 열기', action: (f) => openOnHostPcApp(f, false) });
    actions.push({ icon: '🧩', label: '다른 앱으로 열기 (앱 선택)', action: (f) => openOnHostPcApp(f, true) });
    actions.push({ icon: '⬇', label: '다운로드', action: (f) => {
      const a = document.createElement('a');
      a.href = getDownloadUrl(f.path, state.scope);
      a.download = f.name;
      a.click();
    }});
    actions.push({ icon: '👁', label: '웹에서 미리보기', action: (f) => openPreviewModal(f) });
    actions.push({ icon: '📂', label: 'Windows 탐색기에서 위치 열기', action: (f) => handleRevealInExplorer(f.path) });
    actions.push({ icon: '🔗', label: '전체 경로 복사', action: (f) => handleCopyFullPath(f.path) });
    
    // 텍스트/코드 파일인 경우 직접 편집 액션 제공
    const isText = item.category === 'code' || item.extension in { '.txt': 1, '.md': 1, '.json': 1, '.js': 1, '.html': 1, '.css': 1, '.py': 1, '.yml': 1, '.yaml': 1 };
    if (isText) {
      actions.push({ icon: '📝', label: '웹 텍스트 편집', action: (f) => openTextEditModal(f) });
    }
    actions.push({ divider: true });
  } else if (item && item.is_dir) {
    actions.push({ icon: '📂', label: '폴더 열기', action: (f) => navigate(f.path) });
    actions.push({ icon: '🖥️', label: 'Windows 탐색기에서 열기', action: (f) => handleRevealInExplorer(f.path) });
    actions.push({ icon: '🔗', label: '전체 경로 복사', action: (f) => handleCopyFullPath(f.path) });
    actions.push({ divider: true });
  }

  // 복사 / 이동 액션 (선택 항목 기준)
  if (selectedCount > 0) {
    actions.push({ icon: '📋', label: selectedCount > 1 ? `복사 (${selectedCount}개)` : '복사', action: handleCopy });
    actions.push({ icon: '✂️', label: selectedCount > 1 ? `이동 (${selectedCount}개)` : '이동', action: handleCut });
  }

  // 클립보드에 붙여넣을 항목이 있을 때
  if (state.clipboard?.paths?.length) {
    const actLabel = state.clipboard.action === 'cut' ? '이동' : '복사';
    actions.push({ icon: '📥', label: `붙여넣기 (${state.clipboard.paths.length}개 ${actLabel})`, action: handlePaste });
  }

  actions.push({ divider: true });

  if (item && selectedCount <= 1) {
    actions.push({ icon: '✏️', label: '이름 변경', action: (f) => openRenameModal(f) });
  }

  if (selectedCount > 0) {
    actions.push({ icon: '🗑', label: selectedCount > 1 ? `삭제 (${selectedCount}개)` : '삭제', danger: true, action: (f) => {
      const selected = Array.from(state.selectedPaths).map(p => {
        const it = state.folders.find(fd => fd.path === p) || state.files.find(fl => fl.path === p);
        return it || { path: p, name: p.split('/').pop() };
      });
      openDeleteModal(selected.length ? selected : [f]);
    }});
  }

  return actions;
}

// ── 스코프 (저장소 위치) 전환 ─────────────────────────────
scopeSelect?.addEventListener('change', (e) => {
  state.scope = e.target.value;
  state.currentPath = '';
  navigate('');
});

// ── 선택 툴바 액션 바인딩 ────────────────────────────────
selCopyBtn?.addEventListener('click', handleCopy);
selCutBtn?.addEventListener('click', handleCut);
selPasteBtn?.addEventListener('click', handlePaste);
toolbarPasteBtn?.addEventListener('click', handlePaste);

selRenameBtn?.addEventListener('click', () => {
  if (state.selectedPaths.size !== 1) return;
  const path = Array.from(state.selectedPaths)[0];
  const item = state.folders.find(f => f.path === path) || state.files.find(f => f.path === path);
  if (item) openRenameModal(item);
});

selOpenBtn?.addEventListener('click', () => {
  if (state.selectedPaths.size !== 1) return;
  const path = Array.from(state.selectedPaths)[0];
  const file = state.files.find(f => f.path === path);
  if (file) onFileClick(file);
});

selEditBtn?.addEventListener('click', () => {
  if (state.selectedPaths.size !== 1) return;
  const path = Array.from(state.selectedPaths)[0];
  const file = state.files.find(f => f.path === path);
  if (file) openTextEditModal(file);
});

selPreviewBtn?.addEventListener('click', () => {
  if (state.selectedPaths.size !== 1) return;
  const path = Array.from(state.selectedPaths)[0];
  const file = state.files.find(f => f.path === path);
  if (file) openPreviewModal(file);
});

selDownloadBtn?.addEventListener('click', () => {
  state.selectedPaths.forEach(path => {
    const file = state.files.find(f => f.path === path);
    if (file) {
      const a = document.createElement('a');
      a.href = getDownloadUrl(file.path, state.scope);
      a.download = file.name;
      a.click();
    }
  });
});

selDeleteBtn?.addEventListener('click', () => {
  const selected = Array.from(state.selectedPaths).map(p => {
    const item = state.folders.find(f => f.path === p) || state.files.find(f => f.path === p);
    return item || { path: p, name: p.split('/').pop() };
  });
  if (selected.length) openDeleteModal(selected);
});

selClearBtn?.addEventListener('click', () => {
  state.clearSelection();
  syncSelectionUI();
});

selectAllBtn?.addEventListener('click', () => {
  state.selectAll();
  syncSelectionUI();
});


// ── 텍스트 에디터 모달 저장 버튼 ──────────────────────────
document.getElementById('textEditSaveBtn')?.addEventListener('click', () => {
  submitTextEditModal(() => {
    navigate(state.currentPath);
    refreshQuota();
  }, showToast);
});

// ── 유료 전환 및 플랜 변경 이벤트 (★ 테스트 연동) ─────────
confirmUpgradeBtn?.addEventListener('click', async () => {
  confirmUpgradeBtn.disabled = true;
  try {
    const res = await upgradePlan('pro', state.currentUser);
    closeModal('upgradeModal');
    showToast('🎉 축하합니다! MQnet Pro 플랜(10GB)으로 업그레이드되었습니다.', 'success');
    await refreshQuota();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    confirmUpgradeBtn.disabled = false;
  }
});

resetFreeBtn?.addEventListener('click', async () => {
  resetFreeBtn.disabled = true;
  try {
    const res = await upgradePlan('free', state.currentUser);
    closeModal('upgradeModal');
    showToast('무료 플랜(500KB 한도)으로 재설정되었습니다.', 'info');
    await refreshQuota();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    resetFreeBtn.disabled = false;
  }
});

// ── 필터 ─────────────────────────────────────────────────
document.querySelectorAll('.filter-pill').forEach(pill => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    state.activeFilter = pill.dataset.filter || 'all';
    state.applyFilterAndSort();
    renderView();
  });
});

// ── 뷰 전환 (그리드 ↔ 리스트) ─────────────────────────────
viewGridBtn?.addEventListener('click', () => {
  state.viewMode = 'grid';
  viewGridBtn.classList.add('active');
  viewListBtn.classList.remove('active');
  renderView();
});

viewListBtn?.addEventListener('click', () => {
  state.viewMode = 'list';
  viewListBtn.classList.add('active');
  viewGridBtn.classList.remove('active');
  renderView();
});

// ── 실시간 디바운스 검색 ──────────────────────────────────
let _searchDebounce = null;
searchInput?.addEventListener('input', () => {
  clearTimeout(_searchDebounce);
  const q = searchInput.value.trim();
  _searchDebounce = setTimeout(async () => {
    if (!q) {
      state.searchQuery = '';
      state.isSearchMode = false;
      state.applyFilterAndSort();
      renderView();
      return;
    }
    state.searchQuery = q;
    state.isSearchMode = true;
    showLoading(fileContainer, `"${q}" 검색 중...`);
    try {
      const res = await searchFiles(q, state.currentPath, state.scope);
      state.files = res.results;
      state.filteredFiles = res.results;
      fileSection.classList.remove('hidden');
      folderSection.classList.add('hidden');
      if (state.viewMode === 'grid') {
        renderFileGrid(fileContainer, res.results, onFileClick, onToggleSelect);
      } else {
        renderFileList(fileContainer, res.results, onFileClick, onToggleSelect);
      }
      updateStatusBar({ totalCount: res.count });
    } catch (err) {
      showEmpty(fileContainer, '🔍', '검색 실패', err.message);
    }
  }, 350);
});

// ── 업로드 처리 (★ 500KB 쿼터 초과 시 유료 전환 모달 자동 팝업) ──
async function handleFileUpload(files) {
  if (!files?.length) return;
  showToast(`${files.length}개 파일 업로드를 검증 및 시작합니다...`, 'info');

  try {
    await uploadFiles(state.currentPath, files, null, state.scope, state.currentUser);
    closeUploadModal();
    showToast(`${files.length}개 파일 업로드가 완료되었습니다.`, 'success');
    await navigate(state.currentPath);
    await refreshQuota();
  } catch (err) {
    // ★ 쿼터 초과(403 QUOTA_EXCEEDED) 시에만 유료 전환 안내 모달 팝업 (읽기전용/권한 403은 오류 안내)
    if (err.detail?.error === 'QUOTA_EXCEEDED') {
      const quotaInfo = err.detail?.quota_info || state.quota;
      openUpgradeModal(quotaInfo, err.detail?.message);
    } else {
      showToast(err.message || '파일 업로드에 실패했습니다.', 'error');
    }
  }
}

// 드래그 앤 드롭
if (dropzoneOverlay) {
  setupDragDropOverlay(dropzoneOverlay, (fileList) => handleFileUpload(fileList));
}

// 툴바 업로드 버튼
document.getElementById('toolbarUploadBtn')?.addEventListener('click', () => {
  uploadFileInput?.click();
});
uploadFileInput?.addEventListener('change', () => {
  if (uploadFileInput.files.length) {
    const picked = Array.from(uploadFileInput.files);
    uploadFileInput.value = '';
    handleFileUpload(picked);
  }
});

// 폴더 업로드 버튼
document.getElementById('toolbarUploadFolderBtn')?.addEventListener('click', () => {
  uploadFolderInput?.click();
});
uploadFolderInput?.addEventListener('change', () => {
  if (uploadFolderInput.files.length) {
    const picked = Array.from(uploadFolderInput.files);
    uploadFolderInput.value = '';
    handleFileUpload(picked);
  }
});

// ── 새 폴더 만들기 ────────────────────────────────────────
document.getElementById('mkdirBtn')?.addEventListener('click', openMkdirModal);
document.getElementById('mkdirSubmitBtn')?.addEventListener('click', () => {
  submitMkdirModal(state.currentPath, () => navigate(state.currentPath), showToast);
});
document.getElementById('mkdirInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitMkdirModal(state.currentPath, () => navigate(state.currentPath), showToast);
});

// ── 이름 변경 / 삭제 모달 연결 ───────────────────────────
document.getElementById('renameSubmitBtn')?.addEventListener('click', () => {
  submitRenameModal(() => {
    navigate(state.currentPath);
    refreshQuota();
  }, showToast);
});
document.getElementById('renameInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitRenameModal(() => {
    navigate(state.currentPath);
    refreshQuota();
  }, showToast);
});
document.getElementById('deleteConfirmBtn')?.addEventListener('click', () => {
  confirmDelete(() => {
    navigate(state.currentPath);
    refreshQuota();
  }, showToast);
});

// ── 미리보기 모달 닫기 ────────────────────────────────────
document.getElementById('previewModalCloseBtn')?.addEventListener('click', closePreviewModal);

// ── 모달 닫기 버튼들 ─────────────────────────────────────
document.querySelectorAll('[data-close-modal]').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.closeModal;
    document.getElementById(target)?.classList.remove('open');
  });
});

// ── Windows 파일 탐색기 단축키 및 전역 단축키 ─────────────
document.addEventListener('keydown', (e) => {
  const isInputActive = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  const isModalOpen = document.querySelector('.modal-backdrop.open');

  // 입력창 포커스 중이거나 모달이 열려있으면 탐색기 단축키 비활성화
  if (isInputActive || isModalOpen) {
    if (e.key === 'Escape' && state.searchQuery && !isModalOpen) {
      searchInput.value = '';
      searchInput.dispatchEvent(new Event('input'));
    }
    return;
  }

  // Ctrl / Cmd 조합 키
  if (e.ctrlKey || e.metaKey) {
    const key = e.key.toLowerCase();
    if (e.shiftKey && key === 'n') {
      // Ctrl + Shift + N: 새 폴더 (Windows 탐색기 표준)
      e.preventDefault();
      openMkdirModal();
      return;
    }
    if (key === 'a') {
      // Ctrl + A: 전체 선택
      e.preventDefault();
      state.selectAll();
      syncSelectionUI();
    } else if (key === 'c') {
      // Ctrl + C: 복사
      e.preventDefault();
      handleCopy();
    } else if (key === 'x') {
      // Ctrl + X: 잘라내기 / 이동
      e.preventDefault();
      handleCut();
    } else if (key === 'v') {
      // Ctrl + V: 붙여넣기
      e.preventDefault();
      handlePaste();
    }
    return;
  }

  // Alt + 화살표: Windows 탐색기 뒤로 / 앞으로 / 상위 폴더
  if (e.altKey) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      navBackBtn?.click();
      return;
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      navForwardBtn?.click();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      navUpBtn?.click();
      return;
    }
  }

  // F2: 선택한 항목 이름 변경 (Windows 탐색기 표준)
  if (e.key === 'F2') {
    if (state.selectedPaths.size === 1) {
      e.preventDefault();
      selRenameBtn?.click();
    }
    return;
  }

  // Backspace: 상위 폴더로 이동
  if (e.key === 'Backspace') {
    if (state.currentPath) {
      e.preventDefault();
      navigate(getParentPath(state.currentPath));
    }
    return;
  }

  // Delete 키: 선택 항목 일괄 삭제
  if (e.key === 'Delete') {
    if (state.selectedPaths.size > 0) {
      e.preventDefault();
      selDeleteBtn?.click();
    }
    return;
  }

  // Escape 키: 선택 해제
  if (e.key === 'Escape') {
    if (state.selectedPaths.size > 0) {
      e.preventDefault();
      state.clearSelection();
      syncSelectionUI();
    }
    return;
  }

  // 검색창 포커스 단축키 (/)
  if (e.key === '/') {
    e.preventDefault();
    searchInput?.focus();
  }
});

// ── 뷰포트 빈 영역 우클릭 컨텍스트 메뉴 ───────────────────
mainViewport?.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.folder-card, .file-icon-card, .file-table-row, button, input, select, textarea, a, .breadcrumbs')) {
    return;
  }
  e.preventDefault();
  const bgActions = [
    { icon: '📁', label: '새 폴더 만들기', action: openMkdirModal },
    { icon: '⬆', label: '파일 업로드', action: () => uploadFileInput?.click() },
    { icon: '📂', label: '폴더 업로드', action: () => uploadFolderInput?.click() }
  ];
  if (state.clipboard?.paths?.length) {
    const actLabel = state.clipboard.action === 'cut' ? '이동' : '복사';
    bgActions.unshift({
      icon: '📥',
      label: `붙여넣기 (${state.clipboard.paths.length}개 ${actLabel})`,
      action: handlePaste
    });
  }
  bgActions.push({ divider: true });
  bgActions.push({ icon: '🖥️', label: '현재 폴더를 Windows 탐색기에서 열기', action: () => handleRevealInExplorer(state.currentPath) });
  bgActions.push({ icon: '🔗', label: '현재 폴더 경로 복사', action: () => handleCopyFullPath(state.currentPath) });
  bgActions.push({ icon: '🔄', label: '새로고침', action: () => navigate(state.currentPath, { pushHistory: false }) });
  bgActions.push({ icon: '✓', label: '전체 선택 (Ctrl+A)', action: () => { state.selectAll(); syncSelectionUI(); } });
  showContextMenu(e, null, bgActions);
});

// ── Windows 탐색기 네비게이션 버튼 / 빠른 액세스 / 정렬 바인딩 ──
navBackBtn?.addEventListener('click', () => {
  if (navIndex > 0) {
    navIndex -= 1;
    const target = navHistory[navIndex];
    if (target.scope !== state.scope) {
      state.scope = target.scope;
      if (scopeSelect) scopeSelect.value = target.scope;
    }
    navigate(target.path, { pushHistory: false });
  }
});

navForwardBtn?.addEventListener('click', () => {
  if (navIndex >= 0 && navIndex < navHistory.length - 1) {
    navIndex += 1;
    const target = navHistory[navIndex];
    if (target.scope !== state.scope) {
      state.scope = target.scope;
      if (scopeSelect) scopeSelect.value = target.scope;
    }
    navigate(target.path, { pushHistory: false });
  }
});

navUpBtn?.addEventListener('click', () => {
  if (state.currentPath) {
    navigate(getParentPath(state.currentPath));
  }
});

navRefreshBtn?.addEventListener('click', () => {
  navigate(state.currentPath, { pushHistory: false });
});

document.getElementById('quickAccessGroup')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.quick-pill');
  if (!btn) return;
  const qScope = btn.dataset.quickScope || 'files';
  const qPath = btn.dataset.quickPath || '';
  if (state.scope !== qScope) {
    state.scope = qScope;
    if (scopeSelect) scopeSelect.value = qScope;
  }
  navigate(qPath);
});

sortSelectEl?.addEventListener('change', () => {
  applySortMode(sortSelectEl.value);
  renderView();
});

// ── 마우스 드래그 선택 (Marquee) 초기화 ───────────────────
if (mainViewport) {
  setupMarqueeSelection(mainViewport, () => {
    updateSelectionToolbar();
  });
}


// ── 앱 초기화 ─────────────────────────────────────────────
async function init() {
  const params = new URLSearchParams(window.location.search);
  const initScope = params.get('scope') || 'files';
  const initPath = params.get('folder') || '';

  state.scope = initScope;
  if (scopeSelect) scopeSelect.value = initScope;

  // 🔑 MQnet 통합 인증 초기화 및 배지 부착
  MQnetAuth.init({
    appId: 'files',
    autoPrompt: true,
    onAuthChange: (user) => {
      state.currentUser = user ? user.id : 'demo_user';
      navigate('');
    }
  });
  MQnetAuth.renderBadge('userAuthBadge');

  const u = MQnetAuth.getUser();
  if (u) {
    state.currentUser = u.id;
  }

  await navigate(initPath);
  await refreshQuota();
}

init();
