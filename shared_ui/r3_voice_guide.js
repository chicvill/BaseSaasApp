/* shared_ui/r3_voice_guide.js — Rent3 전 앱 공용 화면 전환 음성 안내 모듈.
 *
 * 설계 원칙:
 *   - 안내 문구는 /shared/ui/voice_guides/{lang}.json 에 분리 저장해 문구 수정·다국어 확장이 쉽다.
 *   - 기본 ON. 사용자가 끄면(🔊 버튼) localStorage에 OFF가 저장되어 페이지 이동 후에도 유지되고, 다시 켜면 ON으로 바뀐다.
 *   - 브라우저 자동재생 정책상 첫 클릭·터치 이후부터 소리가 난다.
 *   - 버튼 클릭으로 화면·단계·모달이 바뀔 때 이전 음성을 즉시 중단하고 새 안내를 1문장으로 읽어 준다.
 */
(function () {
  "use strict";

  const ON_KEY = "r3_voice_guide_on_v1";
  const LANG_KEY = "r3_voice_guide_lang_v1";
  const DEFAULT_LANG = "ko";

  const catalogs = {};
  let catalogPromise = null;
  let enabled = true;
  let activeLang = DEFAULT_LANG;
  let lastKey = "";
  let lastText = "";
  let capTimer = null;

  try {
    // 저장값이 없으면(처음 방문) ON, 사용자가 직접 끈 경우("0")에만 OFF 유지
    enabled = localStorage.getItem(ON_KEY) !== "0";
    activeLang = localStorage.getItem(LANG_KEY) || DEFAULT_LANG;
  } catch (_) {}

  function ensureCatalog(lang) {
    const code = (lang || activeLang || DEFAULT_LANG).toLowerCase();
    if (catalogs[code]) return Promise.resolve(catalogs[code]);
    if (catalogPromise && catalogPromise._lang === code) return catalogPromise;
    const p = fetch(`/shared/ui/voice_guides/${encodeURIComponent(code)}.json`, { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && data.messages) {
          catalogs[code] = data;
          return data;
        }
        return catalogs[DEFAULT_LANG] || null;
      })
      .catch(() => catalogs[DEFAULT_LANG] || null);
    p._lang = code;
    catalogPromise = p;
    return p;
  }

  function pickVoice(bcp47) {
    if (!("speechSynthesis" in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const prefix = String(bcp47 || "ko").toLowerCase().split("-")[0];
    const list = voices.filter((v) => String(v.lang || "").toLowerCase().startsWith(prefix));
    if (!list.length) return null;
    return list.find((v) => /google|natural|heami|sunhi|yuna|sora/i.test(v.name || "")) || list[0];
  }

  function stop() {
    if ("speechSynthesis" in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
  }

  function interpolate(text, vars) {
    if (!vars) return text;
    return String(text).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ""));
  }

  function showCaption(text) {
    const cap = document.getElementById("r3VoiceCap");
    if (!cap) return;
    if (capTimer) clearTimeout(capTimer);
    cap.textContent = `🔊 ${text}`;
    cap.style.display = "block";
    capTimer = setTimeout(() => {
      cap.style.display = "none";
    }, 6500);
  }

  function hideCaption() {
    const cap = document.getElementById("r3VoiceCap");
    if (cap) cap.style.display = "none";
    if (capTimer) { clearTimeout(capTimer); capTimer = null; }
  }

  function speakRaw(text, bcp47) {
    if (!text) return;
    lastText = text;
    showCaption(text);
    if (!("speechSynthesis" in window)) return;
    stop();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = bcp47 || "ko-KR";
    u.rate = 0.98;
    u.pitch = 1.02;
    u.volume = 0.95;
    const v = pickVoice(u.lang);
    if (v) u.voice = v;
    try { window.speechSynthesis.speak(u); } catch (_) {}
  }

  function say(key, vars, opts) {
    const o = opts || {};
    if (!key) return;
    const prevKey = lastKey;
    lastKey = key;
    if (!enabled) return;
    if (!o.force && prevKey === key) return;

    ensureCatalog(activeLang).then((cat) => {
      if (!enabled || !cat || !cat.messages) return;
      const role = o.role ? String(o.role) : "";
      const raw = (role && cat.messages[`${key}.${role}`]) || cat.messages[key] || o.fallback || "";
      if (!raw) return;
      speakRaw(interpolate(raw, vars), cat.lang || "ko-KR");
    });
  }

  function replay() {
    if (!enabled) {
      setEnabled(true);
      return;
    }
    if (lastKey) {
      say(lastKey, null, { force: true });
    } else if (lastText) {
      speakRaw(lastText, (catalogs[activeLang] && catalogs[activeLang].lang) || "ko-KR");
    }
  }

  function setEnabled(on) {
    enabled = Boolean(on);
    try { localStorage.setItem(ON_KEY, enabled ? "1" : "0"); } catch (_) {}
    renderFab();
    if (!enabled) {
      stop();
      hideCaption();
    } else {
      ensureCatalog(activeLang).then((cat) => {
        if (lastKey && cat && cat.messages && cat.messages[lastKey]) {
          speakRaw(cat.messages[lastKey], cat.lang || "ko-KR");
        } else {
          speakRaw("음성 안내가 켜졌습니다. 화면이 바뀔 때마다 안내해 드립니다.", (cat && cat.lang) || "ko-KR");
        }
      });
    }
  }

  function setLang(lang) {
    activeLang = (lang || DEFAULT_LANG).toLowerCase();
    try { localStorage.setItem(LANG_KEY, activeLang); } catch (_) {}
    return ensureCatalog(activeLang);
  }

  function ensureStyle() {
    if (document.getElementById("r3VoiceStyle")) return;
    const st = document.createElement("style");
    st.id = "r3VoiceStyle";
    st.textContent = `
      .r3-voice-dock {
        position: fixed;
        right: 12px;
        bottom: calc(74px + env(safe-area-inset-bottom, 0px));
        z-index: 940;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 6px;
        pointer-events: none;
      }
      .r3-voice-cap {
        display: none;
        max-width: min(86vw, 340px);
        padding: 8px 12px;
        border-radius: 14px;
        background: rgba(15, 23, 42, 0.9);
        color: #f8fafc;
        font-size: 12px;
        line-height: 1.5;
        font-weight: 600;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.25);
        pointer-events: auto;
      }
      .r3-voice-row {
        display: flex;
        align-items: center;
        gap: 5px;
        pointer-events: auto;
      }
      .r3-voice-fab {
        border: 1px solid #cbd5e1;
        background: rgba(255, 255, 255, 0.95);
        color: #334155;
        border-radius: 999px;
        padding: 6px 11px;
        min-height: 34px;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .r3-voice-fab.is-on {
        border-color: #1d4ed8;
        background: #1d4ed8;
        color: #ffffff;
      }
      .r3-voice-re {
        border: 1px solid #93c5fd;
        background: #eff6ff;
        color: #1d4ed8;
        border-radius: 999px;
        width: 34px;
        height: 34px;
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
        display: none;
        align-items: center;
        justify-content: center;
      }
      @media print { .r3-voice-dock { display: none !important; } }
    `;
    document.head.appendChild(st);
  }

  function renderFab() {
    const fab = document.getElementById("r3VoiceFab");
    const re = document.getElementById("r3VoiceRe");
    if (fab) {
      fab.textContent = enabled ? "🔊 음성안내 ON" : "🔇 음성안내";
      fab.classList.toggle("is-on", enabled);
      fab.setAttribute("aria-pressed", enabled ? "true" : "false");
    }
    if (re) {
      re.style.display = enabled ? "inline-flex" : "none";
    }
  }

  function mountDock() {
    if (document.getElementById("r3VoiceDock") || !document.body) return;
    ensureStyle();
    const dock = document.createElement("div");
    dock.id = "r3VoiceDock";
    dock.className = "r3-voice-dock no-print";
    dock.innerHTML = `
      <div id="r3VoiceCap" class="r3-voice-cap" role="status" aria-live="polite"></div>
      <div class="r3-voice-row">
        <button type="button" id="r3VoiceRe" class="r3-voice-re" title="현재 화면 안내 다시 듣기" aria-label="다시 듣기">🔁</button>
        <button type="button" id="r3VoiceFab" class="r3-voice-fab" aria-pressed="false">🔇 음성안내</button>
      </div>`;
    document.body.appendChild(dock);
    dock.querySelector("#r3VoiceFab").addEventListener("click", () => setEnabled(!enabled));
    dock.querySelector("#r3VoiceRe").addEventListener("click", replay);
    renderFab();
  }

  function boot() {
    ensureCatalog(activeLang);
    mountDock();
    if ("speechSynthesis" in window) {
      try {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.addEventListener("voiceschanged", () => pickVoice("ko-KR"));
      } catch (_) {}
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.R3VoiceGuide = {
    say,
    replay,
    stop,
    setEnabled,
    setLang,
    isEnabled: () => enabled,
    getLang: () => activeLang,
  };
})();
