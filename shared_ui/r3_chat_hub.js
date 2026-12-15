/* r3_chat_hub.js — Data Pool 기반 3자 통합 채팅 모달 (임차인↔임대인 · 임차인↔관리인 · 임대인↔관리인).
 *
 * 브라우저 경로: /shared/ui/r3_chat_hub.js (디스크: shared_ui/r3_chat_hub.js)
 * 의존: bass.js (Bass.request, Bass.token, Bass.updateAppAlert, Bass.showError)
 */
(function (global) {
  "use strict";

  var API = "/api/rent3/pool/chat";
  var CONSENT_API = "/api/rent3/pool/auth/consents";
  var CSS = [
    ".r3-chub-bd{position:fixed;inset:0;z-index:1065;background:rgba(15,23,42,.58);display:flex;align-items:center;justify-content:center;padding:12px}",
    ".r3-chub-box{width:100%;max-width:500px;background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 24px 64px rgba(15,23,42,.34);border:1px solid rgba(29,78,216,.2);display:flex;flex-direction:column;max-height:92vh}",
    ".r3-chub-hd{background:linear-gradient(135deg,#0b3bb8 0%,#1d4ed8 55%,#2563eb 100%);color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none}",
    ".r3-chub-hd__l{display:flex;align-items:center;gap:7px;min-width:0;flex:1}",
    ".r3-chub-hd__r{display:flex;align-items:center;gap:6px;flex:none}",
    ".r3-chub-hbtn{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.16);color:#fff;border-radius:999px;padding:5px 10px;font:inherit;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap}",
    ".r3-chub-hbtn--x{width:30px;height:30px;padding:0;display:inline-flex;align-items:center;justify-content:center;font-size:14px}",
    ".r3-chub-bar{padding:8px 12px 6px;background:#f8fbff;border-bottom:1px solid #dbeafe;flex:none}",
    ".r3-chub-bar__hint{display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:#64748b;margin-bottom:5px;gap:8px}",
    ".r3-chub-strip{display:flex;align-items:center;gap:6px;overflow-x:auto;white-space:nowrap;padding-bottom:4px;-webkit-overflow-scrolling:touch}",
    ".r3-chub-strip::-webkit-scrollbar{height:5px}",
    ".r3-chub-strip::-webkit-scrollbar-track{background:#e2e8f0;border-radius:999px}",
    ".r3-chub-strip::-webkit-scrollbar-thumb{background:#93c5fd;border-radius:999px}",
    ".r3-chub-chip{display:inline-flex;align-items:center;gap:5px;padding:6px 11px;border-radius:999px;border:1px solid #cbd5e1;background:#fff;color:#0f172a;font:inherit;font-size:12.5px;font-weight:800;cursor:pointer;flex:none;transition:all .12s}",
    ".r3-chub-chip.is-active{background:#1d4ed8;color:#fff;border-color:#1d4ed8;box-shadow:0 3px 10px rgba(29,78,216,.28)}",
    ".r3-chub-chip.is-unread:not(.is-active){border-color:#e11d48;background:#fff1f2;color:#881337}",
    ".r3-chub-chip.is-closed:not(.is-active):not(.is-unread){opacity:.72;background:#f1f5f9;color:#475569}",
    ".r3-chub-cnt{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:#e11d48;color:#fff;font-size:11px;font-weight:900}",
    ".r3-chub-toast{margin:8px 12px 0;padding:8px 10px;border-radius:12px;border:1.5px solid #f59e0b;background:#fffbeb;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px;color:#92400e;font-weight:800;flex:none}",
    ".r3-chub-sub{padding:8px 12px;border-bottom:1px solid #e2e8f0;background:#fff;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;flex:none}",
    ".r3-chub-msgs{flex:1 1 auto;min-height:220px;max-height:44vh;overflow-y:scroll;padding:12px;background:#f1f5fb;display:flex;flex-direction:column;gap:8px;scrollbar-gutter:stable}",
    ".r3-chub-msgs::-webkit-scrollbar{width:6px}",
    ".r3-chub-msgs::-webkit-scrollbar-track{background:#e2e8f0;border-radius:999px}",
    ".r3-chub-msgs::-webkit-scrollbar-thumb{background:#94a3b8;border-radius:999px}",
    ".r3-chub-row{display:flex}",
    ".r3-chub-row--me{justify-content:flex-end}",
    ".r3-chub-row--peer{justify-content:flex-start}",
    ".r3-chub-bbl{max-width:82%;padding:8px 11px;border-radius:14px;font-size:13.5px;line-height:1.5;word-break:break-word;white-space:pre-wrap}",
    ".r3-chub-bbl--me{background:#1d4ed8;color:#fff;border-top-right-radius:4px}",
    ".r3-chub-bbl--peer{background:#fff;color:#0f172a;border:1px solid #dbeafe;border-top-left-radius:4px}",
    ".r3-chub-meta{font-size:11px;opacity:.76;margin-bottom:2px;font-weight:700}",
    ".r3-chub-sys{text-align:center;font-size:12px;color:#475569;padding:5px 8px;border-radius:999px;background:rgba(148,163,184,.16);align-self:center;max-width:92%}",
    ".r3-chub-foot{padding:10px 12px;background:#fff;border-top:1px solid #e2e8f0;flex:none}",
    ".r3-chub-form{display:flex;gap:8px;align-items:flex-end}",
    ".r3-chub-inp{flex:1;min-width:0;min-height:42px;max-height:100px;padding:9px 11px;border-radius:12px;border:1.5px solid #cbd5e1;font:inherit;font-size:13.5px;resize:none;box-sizing:border-box}",
    ".r3-chub-inp:focus{outline:none;border-color:#2563eb}",
    ".r3-chub-send{flex:none;min-height:42px;padding:0 15px;border:0;border-radius:12px;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#fff;font:inherit;font-size:13.5px;font-weight:900;cursor:pointer;white-space:nowrap}"
  ].join("");

  var st = {
    open: false,
    role: "",
    sortMode: "recent", // recent | fifo
    threads: [],
    activeTid: "",
    activeMeta: null,
    messages: [],
    msgSig: "",
    toastTid: "",
    timer: null,
    busy: false
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function ensureStyle() {
    if (document.getElementById("r3ChatHubStyle")) return;
    var el = document.createElement("style");
    el.id = "r3ChatHubStyle";
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  function apiReq(path, opts) {
    if (global.Bass && typeof global.Bass.request === "function") {
      return global.Bass.request(API + path, opts);
    }
    var tok = global.Bass && typeof global.Bass.token === "function" ? global.Bass.token() : "";
    var headers = {};
    if (tok) headers.Authorization = "Bearer " + tok;
    var init = Object.assign({ headers: headers }, opts || {});
    if (init.body && typeof init.body !== "string") {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(init.body);
    }
    return fetch(API + path, init).then(function (r) {
      return r.json().then(function (d) {
        if (!r.ok) throw new Error((d && (d.message || d.detail)) || "요청 실패");
        return d;
      });
    });
  }

  function orderedThreads() {
    var arr = st.threads.slice();
    if (st.sortMode === "fifo") {
      return arr.sort(function (a, b) {
        if ((a.unread > 0) !== (b.unread > 0)) return a.unread > 0 ? -1 : 1;
        if (a.unread > 0 && b.unread > 0) {
          var fa = String(a.first_unread_at || a.last_at || "");
          var fb = String(b.first_unread_at || b.last_at || "");
          if (fa !== fb) return fa < fb ? -1 : 1;
        }
        if (a.closed !== b.closed) return a.closed ? 1 : -1;
        return String(b.last_at || "").localeCompare(String(a.last_at || ""));
      });
    }
    return arr.sort(function (a, b) {
      if ((a.unread > 0) !== (b.unread > 0)) return a.unread > 0 ? -1 : 1;
      if (a.closed !== b.closed) return a.closed ? 1 : -1;
      return String(b.last_at || "").localeCompare(String(a.last_at || ""));
    });
  }

  function renderChipsAndHeader() {
    var modal = document.getElementById("r3ChatHubModal");
    if (!modal) return;
    var list = orderedThreads();
    var totalUnread = list.reduce(function (n, t) { return n + Number(t.unread || 0); }, 0);
    var totalEl = modal.querySelector("#r3ChubTotal");
    if (totalEl) {
      totalEl.textContent = totalUnread > 0 ? "안 읽음 " + totalUnread : "";
      totalEl.style.display = totalUnread > 0 ? "inline-flex" : "none";
    }
    var sortBtn = modal.querySelector("#r3ChubSort");
    if (sortBtn) sortBtn.textContent = st.sortMode === "fifo" ? "정렬: FIFO순" : "정렬: 최근순";
    var sortHint = modal.querySelector("#r3ChubHint");
    if (sortHint) sortHint.textContent = st.sortMode === "fifo" ? "먼저 보낸 순(FIFO)" : "안 읽음 우선 · 최근순";

    var strip = modal.querySelector("#r3ChubStrip");
    if (strip) {
      strip.innerHTML = list.map(function (t) {
        var act = t.id === st.activeTid;
        var cls = "r3-chub-chip" + (act ? " is-active" : "") + (t.unread > 0 ? " is-unread" : "") + (t.closed ? " is-closed" : "");
        var cnt = t.unread > 0 ? '<span class="r3-chub-cnt">' + esc(t.unread) + "</span>" : "";
        var closedTxt = t.closed ? " (종료)" : "";
        return '<button type="button" class="' + cls + '" data-tid="' + esc(t.id) + '" title="' + esc(t.sub || t.label) + '">' +
          '<span>' + esc(t.label) + esc(closedTxt) + "</span>" + cnt + "</button>";
      }).join("") || '<span style="font-size:12px;color:#64748b;">표시할 대화 상대가 없습니다.</span>';
      strip.querySelectorAll("[data-tid]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var nextTid = btn.getAttribute("data-tid");
          if (nextTid && nextTid !== st.activeTid) {
            selectThread(nextTid, true);
          }
        });
      });
    }

    var toastEl = modal.querySelector("#r3ChubToast");
    var toastThread = st.toastTid ? list.find(function (t) { return t.id === st.toastTid && t.unread > 0 && t.id !== st.activeTid; }) : null;
    if (toastEl) {
      if (toastThread) {
        toastEl.style.display = "flex";
        toastEl.innerHTML =
          '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">💬 [' + esc(toastThread.label) + '] 새 메시지 (' + esc(toastThread.unread) + '건)</span>' +
          '<button type="button" id="r3ChubToastGo" class="bass-btn bass-btn--sm bass-btn--primary" style="flex:none;">바로 전환 ›</button>';
        toastEl.querySelector("#r3ChubToastGo").addEventListener("click", function () {
          var tid = toastThread.id;
          st.toastTid = "";
          selectThread(tid, true);
        });
      } else {
        toastEl.style.display = "none";
      }
    }
  }

  function renderSubAndMessages(forceScrollBottom) {
    var modal = document.getElementById("r3ChatHubModal");
    if (!modal) return;
    var meta = st.activeMeta || {};
    var subEl = modal.querySelector("#r3ChubSub");
    var closeBtn = modal.querySelector("#r3ChubCloseThread");
    if (closeBtn) {
      closeBtn.textContent = meta.closed ? "🔒 종료됨 (글쓰면 재오픈)" : "✅ 대화 종료";
      closeBtn.disabled = !meta.id || Boolean(meta.closed);
      closeBtn.style.opacity = meta.closed ? ".7" : "1";
    }
    if (subEl) {
      var dg = String(meta.phone || "").replace(/\D/g, "");
      var phoneBtn = dg.length >= 9
        ? '<a class="bass-btn bass-btn--sm bass-btn--primary" href="tel:' + esc(dg) + '" style="min-height:32px;display:inline-flex;align-items:center;">📞 ' + esc(meta.phone) + "</a>"
        : "";
      var supConsent = (meta.kind === "support" && st.role !== "admin" && meta.support_access != null)
        ? '<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;">' +
            '<input type="checkbox" id="r3ChubSupAllow"' + (meta.support_access ? " checked" : "") + ' style="width:16px;height:16px;margin:0;">' +
            '<span>원격 지원 허용</span></label>'
        : "";
      var subTxt = meta.sub ? " · " + esc(meta.sub) : "";
      var closedBadge = meta.closed ? ' <span class="bass-badge">종료됨</span>' : "";
      subEl.innerHTML =
        '<div style="min-width:0;"><strong>' + esc(meta.label || "대화") + '</strong><span style="color:#64748b;">' + subTxt + '</span>' + closedBadge + "</div>" +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">' + supConsent + phoneBtn + "</div>";
      var allowBox = subEl.querySelector("#r3ChubSupAllow");
      if (allowBox) {
        allowBox.addEventListener("change", function () {
          var allow = allowBox.checked;
          allowBox.disabled = true;
          var tok = global.Bass && global.Bass.token ? global.Bass.token() : "";
          var hdrs = { "Content-Type": "application/json" };
          if (tok) hdrs.Authorization = "Bearer " + tok;
          fetch(CONSENT_API + "/support", { method: "POST", headers: hdrs, body: JSON.stringify({ allow: allow }) })
            .then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); })
            .then(function (res) {
              allowBox.disabled = false;
              if (!res.ok) { allowBox.checked = !allow; if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert("error", (res.x && (res.x.message || res.x.detail)) || "변경하지 못했습니다."); return; }
              meta.support_access = Boolean(res.x && res.x.support_access);
              if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert("success", meta.support_access ? "원격 지원을 허용했습니다." : "원격 지원 허용을 껐습니다.");
            })
            .catch(function () { allowBox.disabled = false; allowBox.checked = !allow; });
        });
      }
    }

    var box = modal.querySelector("#r3ChubMsgs");
    if (!box) return;
    var sig = String(st.activeTid) + "|" + st.messages.map(function (m) { return m.id; }).join(",");
    if (sig === st.msgSig && !forceScrollBottom) return;
    var atBottom = forceScrollBottom || (box.scrollHeight - box.scrollTop - box.clientHeight < 50);
    st.msgSig = sig;
    box.innerHTML = st.messages.map(function (m) {
      var isSys = (m.kind === "system" || m.sender_role === "system" || m.closed_notice);
      if (isSys) {
        return '<div class="r3-chub-sys">— ' + esc(m.body || m.message || "") + (m.display_at ? " (" + esc(m.display_at) + ")" : "") + " —</div>";
      }
      var mine = Boolean(m.mine);
      var who = mine ? "나" : (m.sender_name || (m.sender_role === "admin" ? "관리인" : "상대"));
      return '<div class="r3-chub-row ' + (mine ? "r3-chub-row--me" : "r3-chub-row--peer") + '">' +
        '<div class="r3-chub-bbl ' + (mine ? "r3-chub-bbl--me" : "r3-chub-bbl--peer") + '">' +
          '<div class="r3-chub-meta">' + esc(who) + " · " + esc(m.display_at || "") + "</div>" +
          "<div>" + esc(m.body || "") + "</div>" +
        "</div></div>";
    }).join("") || '<div style="text-align:center;color:#64748b;font-size:13px;padding:24px 8px;">아직 대화가 없습니다. 아래에 첫 메시지를 입력해 보세요.</div>';
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  function ensureThreadInList(meta) {
    if (!meta || !meta.id) return;
    var idx = -1;
    for (var i = 0; i < st.threads.length; i++) {
      if (st.threads[i].id === meta.id) { idx = i; break; }
    }
    if (idx === -1) {
      st.threads.unshift({
        id: meta.id,
        kind: meta.kind,
        label: meta.label,
        sub: meta.sub,
        channel_label: meta.channel_label,
        unread: 0,
        closed: Boolean(meta.closed),
        last_at: "",
        first_unread_at: "",
        count: st.messages.length
      });
    } else {
      st.threads[idx].unread = 0;
      st.threads[idx].first_unread_at = "";
      st.threads[idx].closed = Boolean(meta.closed);
    }
  }

  function loadThreadsAndCurrent(preferTid, markRead) {
    return apiReq("/threads").then(function (td) {
      st.role = td.role || st.role;
      var prevMap = {};
      st.threads.forEach(function (x) { prevMap[x.id] = Number(x.unread || 0); });
      st.threads = Array.isArray(td.threads) ? td.threads : [];

      if (preferTid) {
        st.activeTid = preferTid;
      } else if (!st.activeTid) {
        var ord = orderedThreads();
        st.activeTid = ord[0] ? ord[0].id : "";
      }

      if (st.open && st.activeTid) {
        for (var i = 0; i < st.threads.length; i++) {
          var th = st.threads[i];
          if (th.id !== st.activeTid && th.unread > 0 && th.unread > (prevMap[th.id] || 0)) {
            st.toastTid = th.id;
            break;
          }
        }
      }

      renderChipsAndHeader();
      if (!st.activeTid) return null;
      return selectThread(st.activeTid, markRead !== false);
    });
  }

  function selectThread(tid, markRead) {
    st.activeTid = tid;
    if (st.toastTid === tid) st.toastTid = "";
    renderChipsAndHeader();
    return apiReq("/thread?tid=" + encodeURIComponent(tid) + "&mark_read=" + (markRead ? "true" : "false")).then(function (res) {
      if (!st.open || st.activeTid !== tid) return;
      st.activeMeta = res.thread || { id: tid, label: tid };
      st.messages = Array.isArray(res.messages) ? res.messages : [];
      ensureThreadInList(st.activeMeta);
      renderChipsAndHeader();
      renderSubAndMessages(true);
      if (global.R3Notify && typeof global.R3Notify.refresh === "function") {
        global.R3Notify.refresh();
      }
    });
  }

  function pollLoop() {
    if (!st.open || document.visibilityState === "hidden" || st.busy) return;
    st.busy = true;
    apiReq("/threads").then(function (td) {
      if (!st.open) return;
      var prevMap = {};
      st.threads.forEach(function (x) { prevMap[x.id] = Number(x.unread || 0); });
      st.threads = Array.isArray(td.threads) ? td.threads : [];
      for (var i = 0; i < st.threads.length; i++) {
        var th = st.threads[i];
        if (th.id !== st.activeTid && th.unread > 0 && th.unread > (prevMap[th.id] || 0)) {
          st.toastTid = th.id;
          break;
        }
      }
      renderChipsAndHeader();
      if (!st.activeTid) return null;
      return apiReq("/thread?tid=" + encodeURIComponent(st.activeTid) + "&mark_read=true").then(function (res) {
        if (!st.open) return;
        st.activeMeta = res.thread || st.activeMeta;
        st.messages = Array.isArray(res.messages) ? res.messages : [];
        ensureThreadInList(st.activeMeta);
        renderChipsAndHeader();
        renderSubAndMessages(false);
      });
    }).catch(function () {}).then(function () { st.busy = false; });
  }

  function buildModal() {
    var prev = document.getElementById("r3ChatHubModal");
    if (prev) prev.remove();
    var wrap = document.createElement("div");
    wrap.id = "r3ChatHubModal";
    wrap.className = "r3-chub-bd";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.innerHTML =
      '<div class="r3-chub-box">' +
        '<div class="r3-chub-hd">' +
          '<div class="r3-chub-hd__l">' +
            '<strong style="font-size:15.5px;font-weight:900;white-space:nowrap;">💬 통합 채팅</strong>' +
            '<span id="r3ChubTotal" class="r3-chub-cnt" style="display:none;background:#e11d48;padding:2px 8px;height:20px;"></span>' +
          "</div>" +
          '<div class="r3-chub-hd__r">' +
            '<button type="button" id="r3ChubSort" class="r3-chub-hbtn">정렬: 최근순</button>' +
            '<button type="button" id="r3ChubCloseThread" class="r3-chub-hbtn">✅ 대화 종료</button>' +
            '<button type="button" id="r3ChubClose" class="r3-chub-hbtn r3-chub-hbtn--x" aria-label="닫기">✕</button>' +
          "</div>" +
        "</div>" +
        '<div class="r3-chub-bar">' +
          '<div class="r3-chub-bar__hint"><span>← 좌우 스크롤로 상대 선택 →</span><span id="r3ChubHint">안 읽음 우선 · 최근순</span></div>' +
          '<div id="r3ChubStrip" class="r3-chub-strip"></div>' +
        "</div>" +
        '<div id="r3ChubToast" class="r3-chub-toast" style="display:none;"></div>' +
        '<div id="r3ChubSub" class="r3-chub-sub"></div>' +
        '<div id="r3ChubMsgs" class="r3-chub-msgs"><div style="text-align:center;color:#64748b;font-size:13px;padding:24px;">대화를 불러오는 중...</div></div>' +
        '<div class="r3-chub-foot">' +
          '<form id="r3ChubForm" class="r3-chub-form">' +
            '<textarea id="r3ChubInp" class="r3-chub-inp" rows="1" placeholder="메시지를 입력하세요 (Enter 전송 · 종료된 대화도 입력 시 다시 열립니다)"></textarea>' +
            '<button type="submit" id="r3ChubSend" class="r3-chub-send">보내기</button>' +
          "</form>" +
        "</div>" +
      "</div>";
    document.body.appendChild(wrap);

    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    wrap.querySelector("#r3ChubClose").addEventListener("click", close);
    wrap.querySelector("#r3ChubSort").addEventListener("click", function () {
      st.sortMode = st.sortMode === "recent" ? "fifo" : "recent";
      renderChipsAndHeader();
    });

    wrap.querySelector("#r3ChubCloseThread").addEventListener("click", function () {
      if (!st.activeTid) return;
      var b = this;
      b.disabled = true;
      apiReq("/close", { method: "POST", body: { tid: st.activeTid } })
        .then(function () {
          if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert("success", "대화를 종료했습니다. 추가 메시지가 오면 자동으로 다시 열립니다.");
          return loadThreadsAndCurrent(st.activeTid, true);
        })
        .catch(function (err) {
          b.disabled = false;
          if (global.Bass && global.Bass.showError) global.Bass.showError(err);
        });
    });

    var inp = wrap.querySelector("#r3ChubInp");
    inp.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        wrap.querySelector("#r3ChubForm").dispatchEvent(new Event("submit", { cancelable: true }));
      }
    });

    wrap.querySelector("#r3ChubForm").addEventListener("submit", function (e) {
      e.preventDefault();
      var text = inp.value.trim();
      if (!text || !st.activeTid) return;
      var sendBtn = wrap.querySelector("#r3ChubSend");
      sendBtn.disabled = true;
      apiReq("/send", { method: "POST", body: { tid: st.activeTid, body: text } })
        .then(function () {
          inp.value = "";
          sendBtn.disabled = false;
          return loadThreadsAndCurrent(st.activeTid, true);
        })
        .catch(function (err) {
          sendBtn.disabled = false;
          if (global.Bass && global.Bass.showError) global.Bass.showError(err);
        });
    });
  }

  function open(opts) {
    ensureStyle();
    var tid = opts && opts.tid ? String(opts.tid) : "";
    var alertModal = document.getElementById("r3ChatAlertModal");
    if (alertModal) alertModal.remove();
    st.open = true;
    st.msgSig = "";
    st.toastTid = "";
    if (!document.getElementById("r3ChatHubModal")) buildModal();
    clearInterval(st.timer);
    st.timer = setInterval(pollLoop, 2500);
    loadThreadsAndCurrent(tid, true).catch(function (err) {
      if (global.Bass && global.Bass.showError) global.Bass.showError(err);
    });
  }

  function close() {
    st.open = false;
    clearInterval(st.timer);
    st.timer = null;
    var modal = document.getElementById("r3ChatHubModal");
    if (modal) modal.remove();
    if (global.R3Notify && typeof global.R3Notify.refresh === "function") {
      global.R3Notify.refresh();
    }
  }

  global.R3ChatHub = {
    open: open,
    close: close,
    isOpen: function () { return st.open && Boolean(document.getElementById("r3ChatHubModal")); }
  };
})(window);
