/* shared_ui/r3_sigpad.js — Rent3 공용 자필 전자서명 패드 & 서명 미리보기 모듈.
 *
 * 사용 예:
 *   const html = R3SigPad.fieldHtml({
 *     canvasId: "onSigCanvas", clearBtnId: "btnOnClearSig", hintId: "onSigHint",
 *     label: "✍️ 자필 전자서명 (손가락·마우스로 직접 서명) *",
 *     hintText: "여기에 손가락 또는 마우스로 자필 서명하세요",
 *   });
 *   const pad = R3SigPad.bind(rootEl, { canvasId: "onSigCanvas", clearBtnId: "btnOnClearSig", hintId: "onSigHint" });
 *   if (!pad.hasStroke()) ...
 *   const png = pad.toDataURL();
 */
(function () {
  "use strict";

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function isImageSig(sig) {
    return String(sig || "").trim().startsWith("data:image/");
  }

  function fieldHtml(opts) {
    const o = opts || {};
    const canvasId = o.canvasId || "r3SigCanvas";
    const clearBtnId = o.clearBtnId || `${canvasId}Clear`;
    const hintId = o.hintId || `${canvasId}Hint`;
    const label = o.label || "✍️ 자필 전자서명 (손가락·마우스로 직접 서명) *";
    const hintText = o.hintText || "여기에 손가락 또는 마우스로 자필 서명하세요";
    const width = Number(o.width || 560);
    const height = Number(o.height || 130);
    const cssHeight = Number(o.cssHeight || 120);
    const btnCls = o.clearBtnClass || "bass-btn bass-btn--sm";
    const wrapClass = o.wrapClass ? ` class="${esc(o.wrapClass)}"` : "";
    const wrapStyle = o.wrapStyle ? ` style="${esc(o.wrapStyle)}"` : "";
    const borderRadius = Number(o.borderRadius || 12);

    return `
      <div${wrapClass}${wrapStyle}>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
          <label style="margin:0;font-size:13px;font-weight:800;color:#0f172a;">${esc(label)}</label>
          <button type="button" id="${esc(clearBtnId)}" class="${esc(btnCls)}" style="min-height:28px;padding:0 10px;font-size:12px;">지우기</button>
        </div>
        <div style="position:relative;border:1.5px solid #93c5fd;border-radius:${borderRadius}px;background:#ffffff;overflow:hidden;">
          <canvas id="${esc(canvasId)}" class="${esc(o.canvasClass || "")}" width="${width}" height="${height}" style="display:block;width:100%;height:${cssHeight}px;touch-action:none;cursor:crosshair;"></canvas>
          <div id="${esc(hintId)}" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;font-size:12.5px;color:#94a3b8;font-weight:600;">${esc(hintText)}</div>
        </div>
      </div>`;
  }

  function previewHtml(sig, opts) {
    const o = opts || {};
    const alt = o.alt || "자필 서명";
    const height = Number(o.height || 44);
    if (isImageSig(sig)) {
      return `<div style="margin:6px 0;padding:4px 8px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;display:inline-block;"><img src="${esc(sig)}" alt="${esc(alt)}" style="height:${height}px;max-width:200px;object-fit:contain;display:block;"></div>`;
    }
    const fallback = String(sig || o.fallbackName || "").trim();
    return fallback ? `<span>서명: <strong>${esc(fallback)}</strong></span>` : "";
  }

  function bind(root, opts) {
    const o = opts || {};
    const scope = root && typeof root.querySelector === "function" ? root : document;
    const canvas = scope.querySelector(`#${o.canvasId || "r3SigCanvas"}`);
    if (!canvas) {
      return { hasStroke: () => false, clear: () => {}, toDataURL: () => "", destroy: () => {} };
    }
    const hint = o.hintId ? scope.querySelector(`#${o.hintId}`) : null;
    const clearBtn = o.clearBtnId ? scope.querySelector(`#${o.clearBtnId}`) : null;
    const ctx = canvas.getContext("2d");
    ctx.lineWidth = Number(o.lineWidth || 3);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = o.strokeStyle || "#0f172a";

    let drawing = false;
    let stroked = false;

    const getPos = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const pt = ev.touches && ev.touches[0] ? ev.touches[0] : ev;
      return {
        x: ((pt.clientX - rect.left) / (rect.width || 1)) * canvas.width,
        y: ((pt.clientY - rect.top) / (rect.height || 1)) * canvas.height,
      };
    };

    const onDown = (ev) => {
      ev.preventDefault();
      drawing = true;
      stroked = true;
      if (hint) hint.style.display = "none";
      if (typeof o.onStroke === "function") o.onStroke();
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
      }
      const p = getPos(ev);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    };

    const onMove = (ev) => {
      if (!drawing) return;
      ev.preventDefault();
      const p = getPos(ev);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    };

    const onEnd = () => { drawing = false; };

    const clear = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      stroked = false;
      if (hint) hint.style.display = "flex";
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onEnd);
    canvas.addEventListener("pointercancel", onEnd);
    if (clearBtn) clearBtn.addEventListener("click", clear);

    return {
      hasStroke: () => stroked,
      clear,
      toDataURL: () => canvas.toDataURL("image/png"),
      destroy: () => {
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onEnd);
        canvas.removeEventListener("pointercancel", onEnd);
        if (clearBtn) clearBtn.removeEventListener("click", clear);
      },
    };
  }

  window.R3SigPad = { fieldHtml, previewHtml, bind, isImageSig };
})();
