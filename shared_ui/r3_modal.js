/* r3_modal.js — Rent3 공용 창(모달)·복사 도구.
 *
 * 브라우저에서 /shared/ui/r3_modal.js 로 불러온다(디스크 경로: shared_ui/r3_modal.js).
 *   R3.openModal(제목HTML, 본문HTML) → 본문 요소를 돌려준다. 바깥을 누르거나 ✕ 를 누르면 닫힌다.
 *   R3.closeModal()
 *   R3.copyText(글) → 성공 여부
 *   R3.copyAndSms(글, 전화번호) → 복사한 뒤 휴대폰이면 문자창을 연다(붙여넣기만 하면 됨)
 * 스타일은 이 파일이 직접 넣는다(index.html 이 캐시돼도 화면이 깨지지 않게).
 */
(function (global) {
  "use strict";

  var CSS = [
    ".r3-lbl{display:block;font-size:13px;font-weight:700;margin:2px 0 4px}",
    ".r3-fld{display:grid;gap:3px;font-size:12.5px}",
    ".r3-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}",
    ".r3-msg{width:100%;font-size:13px;line-height:1.5}",
    ".r3-modal{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center}",
    ".r3-modal__box{width:100%;max-width:560px;max-height:92vh;overflow-y:auto;background:#ffffff;color:#1e293b;",
    "border:1px solid var(--border,#e2e8f0);border-radius:16px 16px 0 0;padding:14px 14px 22px;box-shadow:0 20px 48px rgba(0,0,0,.18)}",
    "@media (min-width:640px){.r3-modal{align-items:center}.r3-modal__box{border-radius:16px}}",
    ".r3-modal__head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;font-size:15px;color:#1e293b}",
    ".r3-modal__hacts{display:inline-flex;align-items:center;gap:6px;flex:none}",
    ".r3-modal__pin{min-width:40px;min-height:40px;font-size:16px}",
    ".r3-modal__pin.is-pinned{background:#fef08a!important;border-color:#eab308!important;color:#0f172a!important}",
    ".r3-modal__x{min-width:40px;min-height:40px;font-size:18px}",
    // 대화 말풍선(계약방 대화·채팅 화면 공용)
    ".cm-list{max-height:46vh;overflow-y:auto;padding:2px 2px 6px}",
    ".cm-b{margin:6px 0;display:flex}.cm-b.is-mine{justify-content:flex-end}",
    ".cm-b>div{max-width:88%;padding:8px 10px;border-radius:12px;font-size:13.5px;line-height:1.5;background:#f1f5f9;color:#1e293b;border:1px solid #e2e8f0}",
    ".cm-b.is-mine>div{background:#fff0f2;color:#881337;border:1px solid #fecdd3}",
    ".cm-meta{font-size:12.5px;opacity:.7;margin-bottom:2px}",
    ".cm-sys{margin:8px 0;text-align:center;font-size:12px;opacity:.8}",
    // 자연어 음성 입력(마이크) & 빠른 선택(▾) 버튼
    ".r3-mic-btn{min-width:40px;min-height:44px;padding:0 8px;font-size:17px;display:inline-flex;align-items:center;justify-content:center;flex:none;transition:background .15s,border-color .15s,transform .15s}",
    ".r3-mic-btn.is-listening{background:#fee2e2!important;border-color:#ef4444!important;color:#b91c1c!important;box-shadow:0 0 0 3px rgba(239,68,68,.22);animation:r3MicPulse 1.2s ease-in-out infinite}",
    "@keyframes r3MicPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}",
    ".r3-quick-pick{position:relative;display:inline-flex;flex:none;width:40px;height:44px}",
    ".r3-quick-pick__btn{width:40px;height:44px;min-width:40px;min-height:44px;padding:0!important;font-size:16px;pointer-events:none;display:inline-flex;align-items:center;justify-content:center}",
    ".r3-quick-pick__sel{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;margin:0;padding:0!important;border:0!important}"
  ].join("");

  var styled = false;
  function ensureStyle() {
    if (styled) return;
    styled = true;
    var st = document.createElement("style");
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // 공용 '뒤로가기' 관리자(창·☰ 서랍이 함께 쓴다): 겹침이 하나라도 열려 있으면 기록 한 칸(pushState)을 쌓아 두고,
  // 스마트폰 뒤로가기( < )가 오면(popstate) 열린 것을 모두 닫아 페이지를 떠나지 않게 한다. 단추로 모두 닫으면 쌓아 둔 한 칸을 되돌린다.
  // 닫고 곧바로 다른 것을 여는 경우(서랍 → 창)에는 기록을 다시 쌓지 않는다(setTimeout 0 으로 판단).
  var R3H = global.R3Hist || (global.R3Hist = (function () {
    var layers = {}, pushed = false, suppress = false;
    function count() { return Object.keys(layers).length; }
    function open(id, closer) {
      layers[id] = closer;
      if (!pushed) { try { global.history.pushState({ r3layer: 1 }, ""); pushed = true; } catch (e) { /* 기록을 쌓지 못해도 열린다 */ } }
    }
    function close(id, skipBack) {
      if (!(id in layers)) return;
      delete layers[id];
      if (skipBack) {
        if (count() === 0) pushed = false;
        return;
      }
      if (pushed && count() === 0) {
        setTimeout(function () {
          if (pushed && count() === 0) {
            pushed = false; suppress = true;
            try { global.history.back(); } catch (e) { suppress = false; }
          }
        }, 0);
      }
    }
    global.addEventListener("popstate", function () {
      if (suppress) { suppress = false; return; }
      if (!pushed) return;
      pushed = false;
      var cs = layers; layers = {};
      Object.keys(cs).forEach(function (k) { try { cs[k](); } catch (e) { /* 하나가 실패해도 나머지는 닫는다 */ } });
    });
    return { open: open, close: close };
  })());
  function closeModal() {
    var m = document.getElementById("r3Modal");
    if (m) m.remove();
    R3H.close("modal");
  }

  function openModal(title, html, opts) {
    ensureStyle();
    closeModal();
    var o = opts || {};
    var pinnable = Boolean(o.pinnable);
    var isPinned = pinnable ? (o.pinned !== false) : false;
    var bg = document.createElement("div");
    bg.className = "r3-modal";
    bg.id = "r3Modal";
    var pinHtml = pinnable
      ? '<button type="button" class="bass-btn r3-modal__pin' + (isPinned ? " is-pinned" : "") + '" aria-label="창 고정" aria-pressed="' + (isPinned ? "true" : "false") + '" title="고정핀 (자동 닫힘 방지)">📌</button>'
      : "";
    bg.innerHTML = '<div class="r3-modal__box" role="dialog" aria-modal="true">' +
      '<div class="r3-modal__head"><strong>' + title + '</strong>' +
      '<div class="r3-modal__hacts">' + pinHtml +
      '<button type="button" class="bass-btn r3-modal__x" aria-label="닫기">✕</button></div></div>' +
      '<div class="r3-modal__body">' + html + '</div></div>';
    bg.addEventListener("mousedown", function (e) { if (e.target === bg && !isPinned) closeModal(); });
    var pinBtn = bg.querySelector(".r3-modal__pin");
    if (pinBtn) {
      pinBtn.addEventListener("click", function () {
        isPinned = !isPinned;
        pinBtn.classList.toggle("is-pinned", isPinned);
        pinBtn.setAttribute("aria-pressed", isPinned ? "true" : "false");
      });
    }
    bg.querySelector(".r3-modal__x").addEventListener("click", closeModal);
    document.body.appendChild(bg);
    R3H.open("modal", function () { if (isPinned) return; var mm = document.getElementById("r3Modal"); if (mm) mm.remove(); });
    return bg.querySelector(".r3-modal__body");
  }

  function copyText(text) {
    var fallback = function () {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
  }

  function copyAndSms(text, phone) {
    return copyText(text).then(function (ok) {
      if (global.Bass && global.Bass.updateAppAlert) {
        global.Bass.updateAppAlert(ok ? "success" : "warning",
          ok ? "복사했습니다 — 문자창에서 전송만 누르거나 붙여넣어 보내세요." : "복사에 실패했습니다. 글을 직접 길게 눌러 복사해 주세요.");
      }
      var d = String(phone || "").replace(/\D/g, "");
      if (d && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
        var sep = /iPhone|iPad|iPod/i.test(navigator.userAgent) ? "&" : "?";
        var a = document.createElement("a");
        a.href = "sms:" + d + sep + "body=" + encodeURIComponent(text || "");
        a.click();
      }
      return ok;
    });
  }

  function bindVoiceInput(btn, input, onFinal) {
    ensureStyle();
    if (!btn || !input) return { stop: function () {} };
    var SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    var rec = null;
    var listening = false;
    var gotFinal = false;
    var lastInterim = "";

    function warn(msg, detail) {
      if (global.Bass && global.Bass.updateAppAlert) {
        global.Bass.updateAppAlert("warning", msg, detail);
      }
    }

    function setListening(on) {
      listening = !!on;
      btn.classList.toggle("is-listening", listening);
      btn.setAttribute("aria-pressed", listening ? "true" : "false");
      btn.textContent = listening ? "⏹️" : "🎤";
      btn.title = listening ? "음성 입력 중지" : "음성으로 말하기";
      if (listening) {
        if (!input.dataset.r3OrigPh) input.dataset.r3OrigPh = input.placeholder || "";
        input.placeholder = "🎙️ 말씀해 주세요... (예: 미납 호실, 매물 등록)";
      } else if (input.dataset.r3OrigPh !== undefined) {
        input.placeholder = input.dataset.r3OrigPh;
      }
    }

    function stop() {
      if (rec && listening) {
        try { rec.abort(); } catch (e) {}
      }
      setListening(false);
    }

    btn.addEventListener("click", function () {
      if (!SR) {
        warn("이 브라우저에서는 음성 입력을 지원하지 않습니다.", "Chrome · Edge · 삼성 인터넷 등 최신 브라우저(HTTPS)에서 사용해 주세요.");
        return;
      }
      if (listening && rec) {
        try { rec.stop(); } catch (e) {}
        setListening(false);
        return;
      }
      try {
        rec = new SR();
        rec.lang = "ko-KR";
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;
        gotFinal = false;
        lastInterim = "";

        rec.onstart = function () { setListening(true); };
        rec.onresult = function (ev) {
          if (!document.contains(input)) { stop(); return; }
          var finalText = "";
          var interimText = "";
          var hasFinal = false;
          for (var i = 0; i < ev.results.length; i++) {
            var res = ev.results[i];
            var chunk = (res[0] && res[0].transcript) || "";
            if (res.isFinal) {
              hasFinal = true;
              finalText += chunk;
            } else {
              interimText += chunk;
            }
          }
          var merged = (finalText || interimText).trim();
          if (merged) {
            input.value = merged;
            lastInterim = merged;
          }
          if (hasFinal && finalText.trim()) {
            gotFinal = true;
            setListening(false);
            if (typeof onFinal === "function") onFinal(finalText.trim());
          }
        };
        rec.onerror = function (ev) {
          setListening(false);
          var code = (ev && ev.error) || "";
          if (code === "aborted") return;
          if (code === "not-allowed" || code === "service-not-allowed") {
            warn("마이크 권한이 차단되어 있습니다.", "브라우저 주소창의 마이크/자물쇠 아이콘에서 마이크 사용을 허용해 주세요.");
          } else if (code === "no-speech") {
            warn("음성이 들리지 않았습니다.", "마이크 버튼을 다시 누르고 가까이서 말씀해 주세요.");
          } else if (code === "audio-capture") {
            warn("사용 가능한 마이크를 찾지 못했습니다.");
          } else {
            warn("음성 입력을 진행하지 못했습니다." + (code ? " (" + code + ")" : ""));
          }
        };
        rec.onend = function () {
          var wasListening = listening;
          setListening(false);
          if (!document.contains(input)) return;
          if (!gotFinal && wasListening && lastInterim) {
            gotFinal = true;
            if (typeof onFinal === "function") onFinal(lastInterim);
          }
        };
        rec.start();
      } catch (e) {
        setListening(false);
        warn("음성 입력을 시작하지 못했습니다.", "HTTPS 접속 여부와 마이크 권한을 확인해 주세요.");
      }
    });

    return { stop: stop };
  }

  ensureStyle();   // 창을 열지 않는 화면(채팅 말풍선 등)도 같은 스타일을 쓴다
  global.R3 = Object.assign(global.R3 || {}, {
    openModal: openModal, closeModal: closeModal, copyText: copyText, copyAndSms: copyAndSms,
    bindVoiceInput: bindVoiceInput
  });
})(window);
