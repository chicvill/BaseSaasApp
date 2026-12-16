/* r3_notify.js — Rent3 알림 센터(관리인·임대인·임차인 공통).
 *
 * 브라우저에서 /shared/ui/r3_notify.js 로 불러온다(디스크 경로: shared_ui/r3_notify.js). bass.js·r3_modal.js 뒤에 둔다.
 *   R3Notify.start({ url, seenUrl, seenBody, openSupport })
 *     url      알림 요약 API 주소(GET). 응답: { total, urgent, items:[{kind,title,count,link,level,action,detail}] }
 *     seenUrl  안내성 알림 '확인함' 기록 주소(POST, 선택). seenBody = 같이 보낼 값(예: {branch}).
 *     bellHost     🔔 을 달 자리의 선택자(☰ 가 없는 앱용, 선택). placeBell(선택자|요소) 로 나중에 옮길 수 있다.
 *     openSupport  action==="support" 항목을 눌렀을 때 실행할 함수(관리인 문의 창 열기).
 * 하는 일: 30초마다(화면이 보일 때만) 요약을 불러 🔔 버튼(☰ 와 같은 줄 오른쪽 끝)에만 건수 배지를 달고, 🔔 를 누르면 종류별 알림 목록(건수·[확인하기] 링크)을 연다.
 * 앱을 열지 않은 동안 생긴 일은 서버의 원본 데이터에 남아 있다가 이때 한꺼번에 보인다. 메시지 본문·계좌 같은 개인정보는 요약에 없다.
 */
(function (global) {
  "use strict";

  var state = { data: { total: 0, urgent: 0, items: [] }, opts: null, timer: null, bell: null, lastPollAt: 0 };
  var POLL_MS = 8000;
  var CSS = [
    ".r3-nbadge{position:absolute;top:-6px;right:-6px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#e11d48;color:#fff;",
    "font-size:12px;font-weight:800;line-height:20px;text-align:center;box-sizing:border-box;pointer-events:none}",
    ".r3-nbadge--soft{background:#f59e0b}",
    ".r3-bell{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;width:48px;height:48px;min-height:48px;border-radius:14px;",
    "border:1px solid var(--border,#e2e8f0);background:var(--surface,#fff);font-size:22px;cursor:pointer;padding:0}",
    ".r3-bell--float{position:fixed;top:10px;right:10px;z-index:9990}",
    "[data-r3-burger]{position:relative}",
    ".r3-nlist{display:grid;gap:8px}",
    ".r3-nitem{display:flex;align-items:center;gap:10px;min-height:52px;padding:10px 12px;border-radius:12px;border:1px solid #e2e8f0;background:#fff;color:#1e293b;",
    "text-decoration:none;font:inherit;font-size:14px;text-align:left;cursor:pointer;width:100%}",
    ".r3-nitem--urgent{border-color:#fecdd3;background:#fff1f2}",
    ".r3-nitem--unread{border-color:#fbcfe8;background:#fdf2f8}",       // 읽지 않은(아직 처리하지 않은) 알림: 엷은 분홍
    ".r3-nitem__n{flex:none;min-width:30px;height:30px;border-radius:15px;background:#e11d48;color:#fff;font-weight:800;font-size:13px;line-height:30px;text-align:center}",
    ".r3-nitem--normal .r3-nitem__n{background:#2563eb}.r3-nitem--info .r3-nitem__n{background:#64748b}",
    ".r3-nitem__t{flex:1 1 auto;min-width:0;font-weight:700}.r3-nitem__d{display:block;font-weight:400;font-size:12.5px;color:#64748b}",
    ".r3-nitem__go{flex:none;font-size:12.5px;color:#475569}",
    ".r3-today{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0;padding:10px 12px;border-radius:12px;background:#fff7ed;border:1px solid #fed7aa;color:#7c2d12;font-size:14px;line-height:1.5}",
    ".r3-today__t{flex:1 1 200px;min-width:0;font-weight:700}",
    ".r3-today button{flex:none;min-height:44px;padding:8px 14px;border-radius:10px;border:1px solid #fb923c;background:#fff;color:#9a3412;font:inherit;font-size:14px;font-weight:700;cursor:pointer}",
    ".r3-push-box{margin-bottom:12px;padding:10px 12px;border-radius:12px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;font-size:13px;line-height:1.55}",
    ".r3-push-box--on{border-color:#86efac;background:#f0fdf4;color:#065f46}",
    ".r3-push-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px}",
    ".r3-chat-pop-bd{position:fixed;inset:0;z-index:1060;background:rgba(15,23,42,.54);display:flex;align-items:center;justify-content:center;padding:16px}",
    ".r3-chat-pop-box{width:100%;max-width:440px;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 24px 60px rgba(15,23,42,.28);border:1px solid rgba(29,78,216,.18)}",
    ".r3-chat-pop-hd{background:linear-gradient(135deg,#0b3bb8 0%,#1d4ed8 55%,#2563eb 100%);color:#fff;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:10px}",
    ".r3-chat-pop-body{padding:14px 16px 16px;display:grid;gap:10px;max-height:72vh;overflow-y:auto}"
  ].join("");

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function ensureStyle() {
    if (document.getElementById("r3NotifyStyle")) return;
    var st = document.createElement("style"); st.id = "r3NotifyStyle"; st.textContent = CSS; document.head.appendChild(st);
  }
  function badgeText(n) { return n > 99 ? "99+" : String(n); }

  function setBadge(host, n, urgent) {
    var b = host.querySelector(":scope > .r3-nbadge");
    if (n <= 0) { if (b) b.remove(); host.removeAttribute("data-r3-notify"); return; }
    if (!b) { b = document.createElement("span"); b.className = "r3-nbadge"; host.appendChild(b); }
    b.classList.toggle("r3-nbadge--soft", !urgent);
    b.textContent = badgeText(n);
    host.setAttribute("data-r3-notify", String(n));
  }

  function ensureBell() {
    if (state.bell) return state.bell;
    var bell = document.createElement("button");
    bell.type = "button"; bell.className = "r3-bell"; bell.setAttribute("aria-label", "알림"); bell.textContent = "🔔";
    bell.addEventListener("click", openFresh);
    var host = state.opts && state.opts.bellHost ? document.querySelector(state.opts.bellHost) : null;   // ☰ 가 없는 앱(전자계약)은 지정한 자리에 단다
    var burger = document.querySelector("[data-r3-burger]");
    var actions = burger && burger.parentNode ? burger.parentNode.querySelector(":scope > .r3-hdr-actions") : null;
    if (host) { host.appendChild(bell); }
    else if (actions) { actions.insertBefore(bell, actions.firstChild); }                                            // ☰ 와 같은 줄 오른쪽 묶음(🔔 + 🚪 로그아웃)
    else if (burger && burger.parentNode) { bell.style.marginLeft = "auto"; burger.parentNode.appendChild(bell); }   // ☰ 와 같은 줄의 오른쪽 끝(건수는 🔔 에만 단다)
    else { bell.classList.add("r3-bell--float"); document.body.appendChild(bell); }
    state.bell = bell;
    return bell;
  }

  // 첫 화면 '오늘 할 일' 한 줄 띠(opts.todayAfter 선택자 요소 바로 아래): 처리할 일이 있을 때만 보이고 0건이면 감춘다. 안내성(info)은 제외.
  function renderToday() {
    var o = state.opts;
    if (!o || !o.todayAfter) return;
    var host = document.querySelector(o.todayAfter);
    if (!host) return;
    var strip = document.getElementById("r3Today");
    var todo = (state.data.items || []).filter(function (i) { return i.level !== "info"; });
    if (!todo.length) { if (strip) strip.remove(); return; }
    if (!strip) {
      strip = document.createElement("div");
      strip.id = "r3Today"; strip.className = "r3-today"; strip.setAttribute("role", "status");
      host.insertAdjacentElement("afterend", strip);
      strip.addEventListener("click", function (e) { if (e.target.closest("button")) openPanel(); });
    }
    var shown = todo.slice(0, 3).map(function (i) { return esc(i.title) + " " + i.count + "건"; }).join(" · ");
    var more = todo.length > 3 ? " 외 " + (todo.length - 3) + "종" : "";
    strip.innerHTML = '<span class="r3-today__t">🔔 오늘 할 일: ' + shown + more + '</span><button type="button">확인하기</button>';
  }

  function isChatItem(it) {
    var k = String((it && it.kind) || "");
    return k === "messages" || k.indexOf("messages:") === 0 ||
      k === "support" || k.indexOf("support:") === 0 ||
      k.indexOf("contract_chat:") === 0 || k.indexOf("contract_call:") === 0;
  }

  function hasOtherOpenModal() {
    var ids = [
      "r3ChatHubModal", "r3ChatAlertModal", "r3Modal", "r3SupList",
      "r3LessorAutoModal", "r3OnsiteApproveModal", "r3RenewalApproveModal", "r3PcReplyPopup",
      "r3TenantBalanceModal", "r3TenantMoveInModal", "r3TenantRenewalModal", "r3TenantResumeModal"
    ];
    for (var i = 0; i < ids.length; i++) {
      if (document.getElementById(ids[i])) return true;
    }
    return Boolean(document.querySelector(".or-modal-backdrop.is-open"));
  }

  function isAlreadyViewing(it) {
    if (global.R3ChatHub && typeof global.R3ChatHub.isOpen === "function" && global.R3ChatHub.isOpen()) return true;
    var o = state.opts;
    if (o && typeof o.isViewingChat === "function" && o.isViewingChat(it)) return true;
    var k = String((it && it.kind) || "");
    if (it && it.action === "support" && document.getElementById("r3SupList")) return true;
    if (k.indexOf("contract_chat:") === 0 || k.indexOf("contract_call:") === 0) {
      var sid = k.split(":")[1] || "";
      if (sid && String(global.location.pathname || "").indexOf("/rent3_contract") >= 0) {
        try {
          var qs = new URLSearchParams(global.location.search || "");
          if (qs.get("session") === sid) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  function chatPopKey(it) {
    return "r3_chat_pop_" + String((it && it.kind) || "") + "_" + String((it && it.count) || 0);
  }

  function markChatDismissed(list) {
    for (var i = 0; i < list.length; i++) {
      try { sessionStorage.setItem(chatPopKey(list[i]), "1"); } catch (_) {}
    }
  }

  function openChatTarget(it) {
    markChatDismissed([it]);
    var modal = document.getElementById("r3ChatAlertModal");
    if (modal) modal.remove();
    var o = state.opts;
    if (o && typeof o.openChat === "function" && o.openChat(it) === true) {
      return;
    }
    if (it.action === "support" && o && typeof o.openSupport === "function") {
      o.openSupport();
      return;
    }
    if (it.link) {
      global.location.href = it.link;
    }
  }

  function maybeOpenChatModal() {
    if (document.hidden || hasOtherOpenModal()) return;
    var items = (state.data && Array.isArray(state.data.items)) ? state.data.items : [];
    var pending = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!isChatItem(it) || !(Number(it.count || 0) > 0)) continue;
      if (isAlreadyViewing(it)) continue;
      try {
        if (sessionStorage.getItem(chatPopKey(it))) continue;
      } catch (_) {}
      pending.push(it);
    }
    if (!pending.length) return;

    var totalNew = 0;
    for (var j = 0; j < pending.length; j++) totalNew += Number(pending[j].count || 0);

    var wrap = document.createElement("div");
    wrap.id = "r3ChatAlertModal";
    wrap.className = "r3-chat-pop-bd";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");

    var cardsHtml = pending.map(function (it, idx) {
      var detailLine = it.detail
        ? '<div style="font-size:12.5px;color:#475569;margin-top:2px;">' + esc(it.detail) + "</div>"
        : "";
      return '<div style="border:1.5px solid #bfdbfe;background:#f8fbff;border-radius:14px;padding:12px;">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">' +
          '<div style="min-width:0;flex:1;">' +
            '<div style="font-weight:900;font-size:14.5px;color:#0f172a;">' + esc(it.title) + "</div>" +
            detailLine +
          "</div>" +
          '<span style="flex:none;min-width:34px;height:26px;padding:0 9px;border-radius:999px;background:#e11d48;color:#fff;font-size:12.5px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;">' + esc(badgeText(it.count)) + "건</span>" +
        "</div>" +
        '<button type="button" class="bass-btn bass-btn--sm bass-btn--primary js-chat-go" data-cidx="' + idx + '" style="width:100%;min-height:42px;">💬 바로 응답하기 →</button>' +
      "</div>";
    }).join("");

    wrap.innerHTML =
      '<div class="r3-chat-pop-box">' +
        '<div class="r3-chat-pop-hd">' +
          '<strong style="font-size:16px;font-weight:900;">💬 새 채팅 메시지 도착 (' + esc(badgeText(totalNew)) + '건)</strong>' +
          '<div style="display:inline-flex;align-items:center;gap:6px;flex:none;">' +
            '<button type="button" class="js-chat-pin" aria-label="알림창 고정" aria-pressed="true" title="고정됨 (바깥 터치 자동 닫힘 방지)" style="border:1px solid #fef08a;background:#facc15;color:#0f172a;border-radius:999px;width:32px;height:32px;font-size:14px;cursor:pointer;">📌</button>' +
            '<button type="button" class="js-chat-close" aria-label="닫기" title="닫기" style="border:0;background:rgba(255,255,255,.22);color:#fff;border-radius:999px;width:32px;height:32px;font-weight:900;cursor:pointer;">✕</button>' +
          "</div>" +
        "</div>" +
        '<div class="r3-chat-pop-body">' +
          '<div style="font-size:12.5px;color:#475569;line-height:1.5;">상대방이 채팅 메시지를 보냈습니다. 아래 버튼을 누르면 바로 대화창이 열립니다.</div>' +
          cardsHtml +
          '<div style="display:flex;justify-content:flex-end;margin-top:2px;">' +
            '<button type="button" class="bass-btn bass-btn--sm js-chat-close" style="width:100%;">나중에 확인</button>' +
          "</div>" +
        "</div>" +
      "</div>";

    document.body.appendChild(wrap);
    var alertPinned = true;
    var pinBtn = wrap.querySelector(".js-chat-pin");
    if (pinBtn) {
      pinBtn.addEventListener("click", function () {
        alertPinned = !alertPinned;
        pinBtn.setAttribute("aria-pressed", alertPinned ? "true" : "false");
        pinBtn.style.background = alertPinned ? "#facc15" : "rgba(255,255,255,.2)";
        pinBtn.style.color = alertPinned ? "#0f172a" : "#fff";
        pinBtn.style.borderColor = alertPinned ? "#fef08a" : "rgba(255,255,255,.38)";
        pinBtn.title = alertPinned ? "고정됨 (바깥 터치 자동 닫힘 방지)" : "고정 해제됨 (클릭하면 고정)";
      });
    }
    var closeAll = function () {
      markChatDismissed(pending);
      wrap.remove();
    };
    wrap.querySelectorAll(".js-chat-close").forEach(function (b) {
      b.addEventListener("click", closeAll);
    });
    wrap.addEventListener("click", function (e) {
      if (e.target === wrap && !alertPinned) closeAll();
    });
    wrap.querySelectorAll(".js-chat-go").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var it = pending[Number(btn.getAttribute("data-cidx"))];
        if (it) openChatTarget(it);
      });
    });
  }

  function render() {
    renderToday();
    var d = state.data, urgent = d.urgent > 0;
    ensureBell();
    setBadge(state.bell, d.total, urgent);
    state.bell.setAttribute("aria-label", d.total > 0 ? "알림 " + d.total + "건" : "알림 없음");
    maybeOpenChatModal();
  }

  function acked(it) { return it.detail === "확인하면 사라집니다" && state.opts && state.opts.seenUrl; }

  // 🔔 을 누르면 최신 상태를 한 번 읽어 와서 연다(방금 연 채팅 기록 등도 바로 보이게). 1.5초 안에 못 읽으면 지금 가진 것으로 연다.
  function openFresh() {
    var done = false;
    function go() { if (done) return; done = true; openPanel(); }
    var t = setTimeout(go, 1500);
    if (!state.opts || !global.Bass || !global.Bass.token()) { clearTimeout(t); go(); return; }
    global.Bass.request(state.opts.url).then(function (r) {
      if (r && Array.isArray(r.items)) { state.data = r; render(); }
    }).catch(function () {}).then(function () { clearTimeout(t); go(); });
  }

  function openPanel() {
    var d = state.data;
    if (!global.R3 || !global.R3.openModal) { return; }
    var body = global.R3.openModal("🔔 알림 " + (d.total > 0 ? d.total + "건" : "없음"), "");
    var recent = (d.recent_chats || []);
    // 새 알림이 없어도 이전에 대화하던 창으로 돌아갈 수 있게 '최근 대화' 목록을 늘 함께 보여 준다
    var recentHtml = recent.length
      ? '<div style="margin:14px 0 6px;font-weight:800;font-size:14px;">💬 최근 대화</div><div class="r3-nlist">' + recent.map(function (c, i) {
          var inner = '<span class="r3-nitem__n" style="' + (c.unread > 0 ? "" : "background:#e2e8f0;color:#475569;") + '">' + (c.unread > 0 ? esc(badgeText(c.unread)) : "💬") + '</span><span class="r3-nitem__t">' + esc(c.title) +
            (c.preview ? '<span class="r3-nitem__d">' + esc(c.preview) + "</span>" : "") + '</span><span class="r3-nitem__go">열기 ›</span>';   // 제목에 상대·시작 시각이 들어 있다(대화 내용은 알림에 싣지 않는다)
          var cls = "r3-nitem r3-nitem--normal" + (c.unread > 0 ? " r3-nitem--unread" : "");
          if (c.link && !c.action) return '<a class="' + cls + '" data-c="' + i + '" href="' + esc(c.link) + '">' + inner + "</a>";
          return '<button type="button" class="' + cls + '" data-c="' + i + '">' + inner + "</button>";
        }).join("") + "</div>"
      : "";
    function bindChats() {
      body.addEventListener("click", function (e) {
        var el = e.target.closest("[data-c]");
        if (!el) return;
        var c = recent[Number(el.getAttribute("data-c"))];
        if (!c) return;
        if (c.action === "support" && state.opts && state.opts.openSupport) { global.R3.closeModal(); state.opts.openSupport(); }
        else if (c.link && el.tagName !== "A") { location.href = c.link; }
      });
    }
    var pushHostHtml = '<div id="r3PushBox"></div>';
    if (!d.items.length) {
      body.innerHTML = pushHostHtml + '<div style="padding:18px 8px;text-align:center;color:#64748b;font-size:14px;">지금 처리할 알림이 없습니다. 👍</div>' + recentHtml;
      bindChats();
      renderPushBox(body.querySelector("#r3PushBox"));
      return;
    }
    body.innerHTML = pushHostHtml + '<div class="r3-nlist">' + d.items.map(function (it, i) {
      var inner = '<span class="r3-nitem__n">' + esc(badgeText(it.count)) + '</span><span class="r3-nitem__t">' + esc(it.title) +
        (it.detail ? '<span class="r3-nitem__d">' + esc(it.detail) + '</span>' : "") + '</span><span class="r3-nitem__go">확인하기 ›</span>';
      var cls = "r3-nitem r3-nitem--" + esc(it.level) + " r3-nitem--unread";      // 지금 처리할 알림은 모두 읽지 않은 것: 처리하면 목록에서 사라진다(이력 없음)
      if (it.link && !it.action) return '<a class="' + cls + '" data-i="' + i + '" href="' + esc(it.link) + '">' + inner + "</a>";
      return '<button type="button" class="' + cls + '" data-i="' + i + '">' + inner + "</button>";
    }).join("") + '</div><div style="margin-top:10px;font-size:12.5px;color:#64748b;line-height:1.6;">처리를 마치면 알림은 저절로 사라집니다(미납 같은 일회성 알림은 이력을 남기지 않습니다). 앱을 열지 않은 동안 생긴 일도 여기에 모여 있습니다.</div>' + recentHtml;
    bindChats();
    renderPushBox(body.querySelector("#r3PushBox"));
    body.addEventListener("click", function (e) {
      var el = e.target.closest("[data-i]");
      if (!el) return;
      var it = d.items[Number(el.getAttribute("data-i"))];
      if (!it) return;
      if (acked(it)) { markSeen(it.kind); }
      if (it.action === "support" && state.opts && state.opts.openSupport) { global.R3.closeModal(); state.opts.openSupport(); }
      else if (it.link && el.tagName !== "A") { location.href = it.link; }
    });
  }

  function markSeen(kind) {
    var o = state.opts;
    if (!o || !o.seenUrl || !global.Bass) return;
    global.Bass.request(o.seenUrl, { method: "POST", body: Object.assign({}, o.seenBody || {}, { kind: kind }) }).then(function (r) {
      if (r && r.items) { state.data = r; render(); }
    }).catch(function () {});
  }

  function poll(force) {
    if (document.hidden || !global.Bass || !global.Bass.token() || !state.opts) return;
    var nowMs = Date.now();
    if (!force && (nowMs - state.lastPollAt) < 2000) return;
    state.lastPollAt = nowMs;
    global.Bass.request(state.opts.url).then(function (r) {
      if (r && Array.isArray(r.items)) { state.data = r; render(); }
    }).catch(function () { /* 알림을 못 불러와도 화면 사용은 막지 않는다 */ });
  }

  // ── 백그라운드 휴대폰 팝업 알림(Web Push) 구독 관리 ──
  function b64uToUint8(b64u) {
    var pad = "=".repeat((4 - (b64u.length % 4)) % 4);
    var raw = atob((b64u + pad).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  function pushSupported() {
    var loc = global.location;
    var okHost = loc && (loc.protocol === "https:" || loc.hostname === "localhost" || loc.hostname === "127.0.0.1");
    return Boolean(okHost && "serviceWorker" in navigator && "PushManager" in global && "Notification" in global);
  }

  function getSwReg() {
    return navigator.serviceWorker.register("/rent3/sw.js", { scope: "/rent3/" }).then(function (reg) {
      return reg.active ? reg : navigator.serviceWorker.ready.catch(function () { return reg; });
    });
  }

  function syncPushSubscription(askPermission) {
    if (!pushSupported() || !global.Bass || !global.Bass.token()) {
      return Promise.resolve({ ok: false, reason: "unsupported" });
    }
    var permPromise = askPermission ? Notification.requestPermission() : Promise.resolve(Notification.permission);
    return permPromise.then(function (perm) {
      if (perm !== "granted") return { ok: false, reason: perm };
      return Promise.all([
        getSwReg(),
        global.Bass.request("/api/rent3/pool/push/vapid-public-key"),
      ]).then(function (pair) {
        var reg = pair[0], keyResp = pair[1];
        var pubKey = keyResp && keyResp.public_key;
        if (!reg || !reg.pushManager || !pubKey) return { ok: false, reason: "no_key" };
        return reg.pushManager.getSubscription().then(function (sub) {
          if (sub) return sub;
          return reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: b64uToUint8(pubKey),
          });
        }).then(function (sub) {
          var j = sub.toJSON();
          return global.Bass.request("/api/rent3/pool/push/subscribe", {
            method: "POST",
            body: { endpoint: j.endpoint, keys: j.keys },
          }).then(function () { return { ok: true, endpoint: j.endpoint }; });
        });
      });
    }).catch(function (err) {
      return { ok: false, reason: (err && err.message) || "error" };
    });
  }

  function disablePushSubscription() {
    if (!pushSupported() || !global.Bass || !global.Bass.token()) return Promise.resolve();
    return getSwReg().then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      var ep = sub ? sub.endpoint : "";
      var p1 = sub ? sub.unsubscribe().catch(function () {}) : Promise.resolve();
      return p1.then(function () {
        return global.Bass.request("/api/rent3/pool/push/unsubscribe", { method: "POST", body: { endpoint: ep } }).catch(function () {});
      });
    });
  }

  function renderPushBox(host) {
    if (!host || !global.Bass || !global.Bass.token()) return;
    var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
    var isStandalone = Boolean((global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true);
    if (!pushSupported()) {
      if (isIOS && !isStandalone) {
        host.innerHTML = '<div class="r3-push-box"><strong>📲 아이폰 백그라운드 팝업 알림 안내</strong><br>Safari 하단 <strong>공유(□↑) → 홈 화면에 추가</strong>로 앱을 설치해 실행하면 계약 요청·입금 알림·채팅 팝업을 받을 수 있습니다.</div>';
      }
      return;
    }
    var perm = Notification.permission;
    if (perm === "denied") {
      host.innerHTML = '<div class="r3-push-box"><strong>🔕 브라우저 알림이 차단되어 있습니다</strong><br>주소창 자물쇠/알림 아이콘에서 알림을 <strong>허용</strong>으로 바꿔 주세요.</div>';
      return;
    }
    getSwReg().then(function (reg) {
      return reg && reg.pushManager ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      if (!document.contains(host)) return;
      if (perm === "granted" && sub) {
        host.innerHTML = '<div class="r3-push-box r3-push-box--on"><strong>📲 휴대폰 백그라운드 팝업 알림 켜짐</strong><br>앱을 닫아 두어도 계약 요청·입금 이체 알림·1:1 채팅이 오면 팝업이 뜹니다.' +
          '<div class="r3-push-row"><button type="button" id="btnR3PushTest" class="bass-btn bass-btn--sm">🧪 테스트 팝업</button>' +
          '<button type="button" id="btnR3PushOff" class="bass-btn bass-btn--sm">🔕 알림 끄기</button></div></div>';
        host.querySelector("#btnR3PushTest").addEventListener("click", function () {
          global.Bass.request("/api/rent3/pool/push/test", { method: "POST", body: {} }).then(function (r) {
            if (global.Bass.updateAppAlert) global.Bass.updateAppAlert("success", r.message || "테스트 팝업을 보냈습니다.");
          }).catch(function (e) { if (global.Bass.showError) global.Bass.showError(e); });
        });
        host.querySelector("#btnR3PushOff").addEventListener("click", function () {
          disablePushSubscription().then(function () {
            if (global.Bass.updateAppAlert) global.Bass.updateAppAlert("info", "휴대폰 백그라운드 팝업 알림을 껐습니다.");
            renderPushBox(host);
          });
        });
      } else {
        host.innerHTML = '<div class="r3-push-box"><strong>📲 휴대폰 백그라운드 팝업 알림</strong><br>계약 요청 · 입금 이체 알림 · 1:1 채팅이 오면 앱을 닫아 두어도 휴대폰 상단에 팝업이 뜹니다.' +
          '<div class="r3-push-row"><button type="button" id="btnR3PushOn" class="bass-btn bass-btn--sm bass-btn--primary">🔔 팝업 알림 켜기</button></div></div>';
        host.querySelector("#btnR3PushOn").addEventListener("click", function () {
          var b = this;
          b.disabled = true;
          syncPushSubscription(true).then(function (r) {
            if (r && r.ok) {
              if (global.Bass.updateAppAlert) global.Bass.updateAppAlert("success", "휴대폰 백그라운드 팝업 알림이 켜졌습니다!");
            } else if (global.Bass.updateAppAlert) {
              global.Bass.updateAppAlert("warning", "팝업 알림을 켜지 못했습니다.", r && r.reason === "denied" ? "브라우저 알림 권한을 허용해 주세요." : "HTTPS 접속(운영 서버)과 알림 권한을 확인해 주세요.");
            }
            renderPushBox(host);
          });
        });
      }
    }).catch(function () {});
  }

  function start(opts) {
    if (!opts || !opts.url) return;
    ensureStyle();
    state.opts = opts;
    if (state.timer) clearInterval(state.timer);
    poll(true);
    if (pushSupported() && Notification.permission === "granted") {
      syncPushSubscription(false);
    }
    state.timer = setInterval(function () { poll(false); }, POLL_MS);
    if (!state.visBound) {
      state.visBound = true;
      document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(false); });
      global.addEventListener("focus", function () { poll(false); });
    }
  }

  // 화면이 바뀌어 🔔 자리가 달라질 때(전자계약: 홈 ↔ 계약 화면) 같은 단추를 새 자리로 옮긴다
  function placeBell(host) {
    if (typeof host === "string") host = document.querySelector(host);
    if (host && state.bell) host.appendChild(state.bell);
  }

  global.R3Notify = { start: start, refresh: poll, open: openPanel, placeBell: placeBell, syncPush: syncPushSubscription };
})(window);
