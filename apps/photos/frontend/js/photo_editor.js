// apps/photos/frontend/js/photo_editor.js
// Built-in Canvas Photo Editor (Rotate, Flip, Brightness/Contrast/Saturation, Presets, Aspect Crop, Save Copy / Overwrite)

import { getApiBase } from './api.js?v=8.8';
import { MQnetAuth } from './auth_compat.js?v=8.3';

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function openPhotoEditor(item, { onSaved, onToast } = {}) {
  if (!item || item.type !== 'image') {
    if (onToast) onToast('이미지 파일만 편집할 수 있습니다.', 'ℹ️');
    return;
  }
  const existing = document.getElementById('photoEditorModal');
  if (existing) existing.remove();

  const rawUrl = item.raw_url || item.url || '';
  if (!rawUrl) return;

  const st = {
    rotate: 0,
    flipH: false,
    flipV: false,
    brightness: 100,
    contrast: 100,
    saturate: 100,
    sepia: 0,
    grayscale: 0,
    crop: 'free', // 'free' | '1:1' | '4:3' | '16:9'
  };

  const wrap = document.createElement('div');
  wrap.id = 'photoEditorModal';
  wrap.style.cssText = 'position:fixed;inset:0;z-index:2400;background:rgba(2,6,23,0.9);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:16px;';

  wrap.innerHTML = `
    <div style="width:100%;max-width:1080px;max-height:92vh;display:flex;flex-direction:column;border-radius:18px;overflow:hidden;background:#0f172a;border:1px solid rgba(148,163,184,0.25);color:#f1f5f9;box-shadow:0 24px 60px rgba(0,0,0,0.65);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 18px;border-bottom:1px solid rgba(148,163,184,0.16);background:#151e32;">
        <div style="min-width:0;">
          <div style="font-size:16px;font-weight:800;">🎨 사진 편집기 — ${esc(item.name)}</div>
          <div style="font-size:12px;color:#94a3b8;margin-top:2px;">회전 · 반전 · 밝기/대비/채도 · 필터 · 비율 자르기 후 내 PC에 바로 저장</div>
        </div>
        <button type="button" id="peCloseBtn" style="padding:7px 12px;border-radius:10px;border:1px solid rgba(148,163,184,0.3);background:rgba(30,41,59,0.8);color:#e2e8f0;font-size:13px;font-weight:700;cursor:pointer;">✕ 닫기</button>
      </div>

      <div style="flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 290px;gap:0;overflow:hidden;">
        <div style="display:flex;align-items:center;justify-content:center;background:#070c18;padding:18px;overflow:auto;">
          <canvas id="peCanvas" style="max-width:100%;max-height:68vh;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,0.6);"></canvas>
        </div>

        <div style="padding:16px;overflow-y:auto;border-left:1px solid rgba(148,163,184,0.16);background:#0f172a;display:flex;flex-direction:column;gap:14px;">
          <div>
            <div style="font-size:12.5px;font-weight:800;color:#93c5fd;margin-bottom:8px;">🔄 회전 · 반전</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
              <button type="button" id="peRotL" class="pe-btn">↺ 왼쪽 90°</button>
              <button type="button" id="peRotR" class="pe-btn">↻ 오른쪽 90°</button>
              <button type="button" id="peFlipH" class="pe-btn">⇄ 좌우 반전</button>
              <button type="button" id="peFlipV" class="pe-btn">⇅ 상하 반전</button>
            </div>
          </div>

          <div>
            <div style="font-size:12.5px;font-weight:800;color:#93c5fd;margin-bottom:8px;">✂️ 비율 자르기 (중앙)</div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;">
              <button type="button" class="pe-btn pe-crop is-on" data-crop="free">원본</button>
              <button type="button" class="pe-btn pe-crop" data-crop="1:1">1:1</button>
              <button type="button" class="pe-btn pe-crop" data-crop="4:3">4:3</button>
              <button type="button" class="pe-btn pe-crop" data-crop="16:9">16:9</button>
            </div>
          </div>

          <div>
            <div style="font-size:12.5px;font-weight:800;color:#93c5fd;margin-bottom:8px;">✨ 원클릭 필터</div>
            <div style="display:flex;flex-wrap:wrap;gap:5px;">
              <button type="button" class="pe-btn pe-preset" data-preset="normal">원본</button>
              <button type="button" class="pe-btn pe-preset" data-preset="vivid">선명하게</button>
              <button type="button" class="pe-btn pe-preset" data-preset="warm">따뜻하게</button>
              <button type="button" class="pe-btn pe-preset" data-preset="bw">흑백</button>
              <button type="button" class="pe-btn pe-preset" data-preset="vintage">빈티지</button>
            </div>
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;">
            <div style="font-size:12.5px;font-weight:800;color:#93c5fd;">🎚️ 세부 보정</div>
            <label style="font-size:12.5px;color:#cbd5e1;">
              <div style="display:flex;justify-content:space-between;"><span>밝기</span><strong id="peValBri">100%</strong></div>
              <input type="range" id="peBri" min="50" max="150" value="100" style="width:100%;">
            </label>
            <label style="font-size:12.5px;color:#cbd5e1;">
              <div style="display:flex;justify-content:space-between;"><span>대비</span><strong id="peValCon">100%</strong></div>
              <input type="range" id="peCon" min="50" max="150" value="100" style="width:100%;">
            </label>
            <label style="font-size:12.5px;color:#cbd5e1;">
              <div style="display:flex;justify-content:space-between;"><span>채도</span><strong id="peValSat">100%</strong></div>
              <input type="range" id="peSat" min="0" max="200" value="100" style="width:100%;">
            </label>
          </div>

          <button type="button" id="peResetBtn" class="pe-btn" style="margin-top:auto;">↩ 모두 초기화</button>
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 18px;border-top:1px solid rgba(148,163,184,0.16);background:#151e32;">
        <span id="peStatus" style="font-size:12.5px;color:#94a3b8;">원본 이미지를 불러오는 중...</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="peSaveOverwrite" style="padding:9px 14px;border-radius:10px;border:1px solid rgba(251,191,36,0.45);background:rgba(245,158,11,0.14);color:#fde68a;font-size:13px;font-weight:700;cursor:pointer;">⚠️ 원본 덮어쓰기</button>
          <button type="button" id="peSaveCopy" style="padding:9px 18px;border-radius:10px;border:0;background:linear-gradient(135deg,#3b82f6,#2563eb);color:#fff;font-size:13.5px;font-weight:700;cursor:pointer;box-shadow:0 6px 16px rgba(37,99,235,0.35);">💾 사본으로 저장</button>
        </div>
      </div>
    </div>
    <style>
      #photoEditorModal .pe-btn {
        padding: 7px 9px; border-radius: 8px; border: 1px solid rgba(148,163,184,0.25);
        background: #162033; color: #e2e8f0; font-size: 12px; font-weight: 700; cursor: pointer;
      }
      #photoEditorModal .pe-btn:hover { background: rgba(59,130,246,0.2); border-color: #60a5fa; }
      #photoEditorModal .pe-btn.is-on { background: #2563eb; border-color: #60a5fa; color: #fff; }
      @media (max-width: 760px) {
        #photoEditorModal > div > div:nth-child(2) { grid-template-columns: 1fr !important; overflow-y: auto !important; }
      }
    </style>
  `;

  document.body.appendChild(wrap);

  const canvas = wrap.querySelector('#peCanvas');
  const ctx = canvas.getContext('2d');
  const statusEl = wrap.querySelector('#peStatus');
  const img = new Image();
  img.crossOrigin = 'anonymous';

  function draw() {
    if (!img.naturalWidth) return;
    const rad = (st.rotate * Math.PI) / 180;
    const swapped = Math.abs(st.rotate) % 180 === 90;
    const rw = swapped ? img.naturalHeight : img.naturalWidth;
    const rh = swapped ? img.naturalWidth : img.naturalHeight;

    // 중앙 비율 크롭 영역 계산
    let outW = rw;
    let outH = rh;
    if (st.crop !== 'free') {
      const [aw, ah] = st.crop.split(':').map(Number);
      const targetRatio = aw / ah;
      const curRatio = rw / rh;
      if (curRatio > targetRatio) {
        outW = Math.round(rh * targetRatio);
      } else {
        outH = Math.round(rw / targetRatio);
      }
    }

    // 미리보기 및 저장 해상도 제한 (최대 2400px로 빠르고 선명하게)
    const maxDim = 2400;
    const scale = Math.min(1, maxDim / Math.max(outW, outH));
    canvas.width = Math.max(1, Math.round(outW * scale));
    canvas.height = Math.max(1, Math.round(outH * scale));

    ctx.save();
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.filter = `brightness(${st.brightness}%) contrast(${st.contrast}%) saturate(${st.saturate}%) sepia(${st.sepia}%) grayscale(${st.grayscale}%)`;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale((st.flipH ? -1 : 1) * scale, (st.flipV ? -1 : 1) * scale);
    ctx.rotate(rad);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();

    if (statusEl) statusEl.textContent = `출력 크기: ${canvas.width} × ${canvas.height}px`;
  }

  function syncSliders() {
    wrap.querySelector('#peBri').value = st.brightness;
    wrap.querySelector('#peCon').value = st.contrast;
    wrap.querySelector('#peSat').value = st.saturate;
    wrap.querySelector('#peValBri').textContent = `${st.brightness}%`;
    wrap.querySelector('#peValCon').textContent = `${st.contrast}%`;
    wrap.querySelector('#peValSat').textContent = `${st.saturate}%`;
  }

  img.onload = () => draw();
  img.onerror = () => {
    if (statusEl) statusEl.textContent = '이미지를 불러오지 못했습니다.';
  };
  img.src = `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;

  wrap.querySelector('#peRotL').addEventListener('click', () => { st.rotate = (st.rotate - 90 + 360) % 360; draw(); });
  wrap.querySelector('#peRotR').addEventListener('click', () => { st.rotate = (st.rotate + 90) % 360; draw(); });
  wrap.querySelector('#peFlipH').addEventListener('click', () => { st.flipH = !st.flipH; draw(); });
  wrap.querySelector('#peFlipV').addEventListener('click', () => { st.flipV = !st.flipV; draw(); });

  wrap.querySelectorAll('.pe-crop').forEach((btn) => {
    btn.addEventListener('click', () => {
      st.crop = btn.dataset.crop || 'free';
      wrap.querySelectorAll('.pe-crop').forEach((b) => b.classList.toggle('is-on', b === btn));
      draw();
    });
  });

  wrap.querySelectorAll('.pe-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      st.brightness = 100; st.contrast = 100; st.saturate = 100; st.sepia = 0; st.grayscale = 0;
      if (p === 'vivid') { st.contrast = 118; st.saturate = 135; st.brightness = 104; }
      else if (p === 'warm') { st.sepia = 22; st.saturate = 118; st.brightness = 104; }
      else if (p === 'bw') { st.grayscale = 100; st.contrast = 115; }
      else if (p === 'vintage') { st.sepia = 42; st.contrast = 92; st.brightness = 105; }
      syncSliders();
      draw();
    });
  });

  wrap.querySelector('#peBri').addEventListener('input', (e) => { st.brightness = Number(e.target.value); syncSliders(); draw(); });
  wrap.querySelector('#peCon').addEventListener('input', (e) => { st.contrast = Number(e.target.value); syncSliders(); draw(); });
  wrap.querySelector('#peSat').addEventListener('input', (e) => { st.saturate = Number(e.target.value); syncSliders(); draw(); });

  wrap.querySelector('#peResetBtn').addEventListener('click', () => {
    st.rotate = 0; st.flipH = false; st.flipV = false;
    st.brightness = 100; st.contrast = 100; st.saturate = 100; st.sepia = 0; st.grayscale = 0; st.crop = 'free';
    wrap.querySelectorAll('.pe-crop').forEach((b) => b.classList.toggle('is-on', b.dataset.crop === 'free'));
    syncSliders();
    draw();
  });

  async function save(mode) {
    if (mode === 'overwrite' && !window.confirm(`⚠️ 원본 '${item.name}' 파일을 편집본으로 덮어쓸까요?`)) return;
    const btnCopy = wrap.querySelector('#peSaveCopy');
    const btnOver = wrap.querySelector('#peSaveOverwrite');
    btnCopy.disabled = true; btnOver.disabled = true;
    if (statusEl) statusEl.textContent = '편집된 사진을 저장하는 중...';
    try {
      const mime = /\.png$/i.test(item.name || '') ? 'image/png' : 'image/jpeg';
      const blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('이미지 변환 실패'))), mime, 0.92));
      const fd = new FormData();
      fd.append('path', item.path);
      fd.append('mode', mode);
      fd.append('file', blob, item.name || 'edited.jpg');

      const resp = await fetch(`${getApiBase()}/edit-save`, {
        method: 'POST',
        headers: MQnetAuth.getAuthHeader(),
        body: fd,
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error((json && json.detail && (json.detail.message || json.detail)) || `저장 실패 (HTTP ${resp.status})`);
      if (onToast) onToast(json.message || '편집된 사진을 저장했습니다.', '🎨');
      wrap.remove();
      if (onSaved) onSaved(json);
    } catch (err) {
      if (statusEl) statusEl.textContent = `저장 오류: ${err.message}`;
      if (onToast) onToast(`저장 실패: ${err.message}`, '⚠️');
      btnCopy.disabled = false; btnOver.disabled = false;
    }
  }

  wrap.querySelector('#peSaveCopy').addEventListener('click', () => save('copy'));
  wrap.querySelector('#peSaveOverwrite').addEventListener('click', () => save('overwrite'));

  const close = () => wrap.remove();
  wrap.querySelector('#peCloseBtn').addEventListener('click', close);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
}
