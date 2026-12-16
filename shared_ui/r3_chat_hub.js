/* r3_chat_hub.js — Data Pool 기반 아코디언형 3자 통합 채팅 모달 (모바일 전체폭 최적화).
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
    ".r3-chub-box{width:100%;max-width:520px;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 24px 64px rgba(15,23,42,.34);border:1.5px solid rgba(29,78,216,.24);display:flex;flex-direction:column;max-height:92vh}",
    ".r3-chub-hd{background:linear-gradient(135deg,#0b3bb8 0%,#1d4ed8 55%,#2563eb 100%);color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none}",
    ".r3-chub-hd__l{display:flex;align-items:center;gap:7px;min-width:0;flex:1}",
    ".r3-chub-hd__r{display:flex;align-items:center;gap:6px;flex:none}",
    ".r3-chub-hbtn{border:1px solid rgba(255,255,255,.38);background:rgba(255,255,255,.16);color:#fff;border-radius:999px;padding:5px 10px;font:inherit;font-size:12px;font-weight:800;cursor:pointer;white-space:nowrap}",
    ".r3-chub-hbtn--pin{width:32px;height:32px;padding:0;display:inline-flex;align-items:center;justify-content:center;font-size:14px;transition:background .15s,border-color .15s,transform .15s}",
    ".r3-chub-hbtn--pin.is-pinned{background:#facc15;border-color:#fef08a;color:#0f172a;box-shadow:0 0 0 2px rgba(250,204,21,.35)}",
    ".r3-chub-hbtn--x{width:32px;height:32px;padding:0;display:inline-flex;align-items:center;justify-content:center;font-size:15px}",
    ".r3-chub-cnt{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 7px;border-radius:999px;background:#e11d48;color:#fff;font-size:12px;font-weight:900}",
    ".r3-chub-acc{flex:1 1 auto;overflow-y:scroll;scrollbar-gutter:stable;background:#fff}",
    ".r3-chub-acc::-webkit-scrollbar{width:6px}",
    ".r3-chub-acc::-webkit-scrollbar-track{background:#f1f5f9}",
    ".r3-chub-acc::-webkit-scrollbar-thumb{background:#94a3b8;border-radius:999px}",
    ".r3-chub-item{border-bottom:1px solid #e2e8f0}",
    ".r3-chub-rowhd{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:#fff;transition:background .12s}",
    ".r3-chub-rowhd:hover,.r3-chub-rowhd.is-open{background:#f8fbff}",
    ".r3-chub-rowhd.is-unread{background:#fff7f9}",
    ".r3-chub-rowhd.is-open{position:sticky;top:0;z-index:3;border-bottom:1px solid #dbeafe}",
    ".r3-chub-rowbtn{flex:1;min-width:0;text-align:left;border:0;background:transparent;padding:0;cursor:pointer;font:inherit}",
    ".r3-chub-rowmain{min-width:0}",
    ".r3-chub-rowtitle{font-size:13.5px;font-weight:900;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".r3-chub-rowtopic{font-weight:500;color:#475569}",
    ".r3-chub-rowmeta{font-size:12px;color:#64748b;margin-top:2px}",
    ".r3-chub-rowright{display:flex;align-items:center;gap:6px;flex:none}",
    ".r3-chub-phone{font-size:12px;font-weight:700;color:#1d4ed8;background:#eff6ff;border:1px solid #bfdbfe;border-radius:999px;padding:2px 7px;text-decoration:none;white-space:nowrap;line-height:1.4;flex:none}",
    ".r3-chub-phone:hover{background:#dbeafe}",
    ".r3-chub-toggle{border:0;background:transparent;padding:2px 4px;font:inherit;font-size:12px;font-weight:800;color:#1d4ed8;cursor:pointer;white-space:nowrap;flex:none}",
    ".r3-chub-pane{background:#f1f5fb;border-top:1px solid #dbeafe}",
    ".r3-chub-sub{padding:7px 12px;background:#fff;border-bottom:1px solid #e2e8f0;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px}",
    ".r3-chub-msgs{height:240px;max-height:40vh;overflow-y:scroll;padding:12px;display:flex;flex-direction:column;gap:8px;scrollbar-gutter:stable}",
    ".r3-chub-msgs::-webkit-scrollbar{width:6px}",
    ".r3-chub-msgs::-webkit-scrollbar-track{background:#e2e8f0;border-radius:999px}",
    ".r3-chub-msgs::-webkit-scrollbar-thumb{background:#94a3b8;border-radius:999px}",
    ".r3-chub-row{display:flex}",
    ".r3-chub-row--me{justify-content:flex-end}",
    ".r3-chub-row--peer{justify-content:flex-start}",
    ".r3-chub-bbl{max-width:85%;padding:8px 11px;border-radius:14px;font-size:13.5px;line-height:1.5;word-break:break-word;white-space:pre-wrap}",
    ".r3-chub-bbl--me{background:#1d4ed8;color:#fff;border-top-right-radius:4px}",
    ".r3-chub-bbl--peer{background:#fff;color:#0f172a;border:1px solid #dbeafe;border-top-left-radius:4px}",
    ".r3-chub-meta{font-size:12px;opacity:.76;margin-bottom:2px;font-weight:700}",
    ".r3-chub-sys{text-align:center;font-size:12px;color:#475569;padding:5px 8px;border-radius:999px;background:rgba(148,163,184,.16);align-self:center;max-width:92%}",
    ".r3-chub-foot{padding:10px 12px;background:#fff;border-top:1px solid #e2e8f0;display:grid;gap:8px}",
    ".r3-chub-form{display:flex;gap:8px;align-items:flex-end}",
    ".r3-chub-inp{flex:1;min-width:0;min-height:42px;max-height:96px;padding:9px 11px;border-radius:12px;border:1.5px solid #cbd5e1;font:inherit;font-size:13.5px;resize:none;box-sizing:border-box}",
    ".r3-chub-inp:focus{outline:none;border-color:#2563eb}",
    ".r3-chub-send{flex:none;min-height:42px;padding:0 15px;border:0;border-radius:12px;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#fff;font:inherit;font-size:13.5px;font-weight:900;cursor:pointer;white-space:nowrap}",
    ".r3-chub-acts{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}",
    "@media (max-width:640px){.r3-chub-bd{padding:4px}.r3-chub-box{max-width:100%;max-height:96vh;border-radius:14px}.r3-chub-msgs{height:42vh;max-height:46vh}}"
  ].join("");

  function loadPhoneCache() {
    try { return JSON.parse(global.sessionStorage.getItem("r3_chub_phones") || "{}") || {}; } catch (_) { return {}; }
  }

  function loadPinnedPref() {
    try {
      var v = global.localStorage.getItem("r3_chub_pinned");
      return v === null ? true : v === "1";
    } catch (_) { return true; }
  }

  var st = {
    open: false,
    pinned: loadPinnedPref(),
    role: "",
    threads: [],
    expandedTid: "",
    activeMeta: null,
    messages: [],
    phoneCache: loadPhoneCache(),
    phoneFetched: {},
    listSig: "",
    msgSig: "",
    timer: null,
    busy: false
  };

  function syncPinBtn() {
    var modal = document.getElementById("r3ChatHubModal");
    if (!modal) return;
    var pinBtn = modal.querySelector("#r3ChubPin");
    if (!pinBtn) return;
    pinBtn.classList.toggle("is-pinned", Boolean(st.pinned));
    pinBtn.setAttribute("aria-pressed", st.pinned ? "true" : "false");
    pinBtn.title = st.pinned ? "고정됨 (바깥 터치로 자동 닫힘 방지 · 클릭 시 해제)" : "고정 해제됨 (클릭하면 창 고정)";
  }

  function cachePhone(tid, phone) {
    var p = String(phone || "").trim();
    if (!tid || !p) return;
    if (st.phoneCache[tid] === p) return;
    st.phoneCache[tid] = p;
    try { global.sessionStorage.setItem("r3_chub_phones", JSON.stringify(st.phoneCache)); } catch (_) {}
  }

  function applyCachedPhones(list) {
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t || !t.id) continue;
      if (t.phone && String(t.phone).trim()) {
        cachePhone(t.id, t.phone);
      } else if (st.phoneCache[t.id]) {
        t.phone = st.phoneCache[t.id];
      }
    }
  }

  function prefetchMissingPhones(list) {
    if (!Array.isArray(list)) return;
    list.forEach(function (t) {
      if (!t || !t.id || t.phone !== undefined || st.phoneCache[t.id] || st.phoneFetched[t.id]) return;
      st.phoneFetched[t.id] = true;
      apiReq("/thread?tid=" + encodeURIComponent(t.id) + "&mark_read=false").then(function (res) {
        var ph = res && res.thread && res.thread.phone ? String(res.thread.phone).trim() : "";
        if (!ph) return;
        cachePhone(t.id, ph);
        for (var i = 0; i < st.threads.length; i++) {
          if (st.threads[i].id === t.id) {
            st.threads[i].phone = ph;
            break;
          }
        }
        if (st.open) renderAccordion(false);
      }).catch(function () {});
    });
  }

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
    return st.threads.slice().sort(function (a, b) {
      if ((a.unread > 0) !== (b.unread > 0)) return a.unread > 0 ? -1 : 1;
      if (a.closed !== b.closed) return a.closed ? 1 : -1;
      return String(b.last_at || "").localeCompare(String(a.last_at || ""));
    });
  }

  function ensureThreadInList(meta) {
    if (!meta || !meta.id) return;
    if (meta.phone) cachePhone(meta.id, meta.phone);
    var resolvedPhone = meta.phone || st.phoneCache[meta.id] || "";
    var found = false;
    for (var i = 0; i < st.threads.length; i++) {
      if (st.threads[i].id === meta.id) {
        st.threads[i].unread = 0;
        st.threads[i].closed = Boolean(meta.closed);
        if (meta.first_topic) st.threads[i].first_topic = meta.first_topic;
        if (resolvedPhone) st.threads[i].phone = resolvedPhone;
        if (meta.support_access !== undefined) st.threads[i].support_access = meta.support_access;
        st.threads[i].count = st.messages.length;
        found = true;
        break;
      }
    }
    if (!found) {
      st.threads.unshift({
        id: meta.id,
        kind: meta.kind,
        label: meta.label,
        sub: meta.sub,
        first_topic: meta.first_topic || "새 대화",
        channel_label: meta.channel_label,
        phone: resolvedPhone,
        support_access: meta.support_access !== undefined ? meta.support_access : null,
        unread: 0,
        closed: Boolean(meta.closed),
        last_at: "",
        display_last_at: "",
        count: st.messages.length
      });
    }
  }

  function renderHeader() {
    var modal = document.getElementById("r3ChatHubModal");
    if (!modal) return;
    var list = orderedThreads();
    var totalEl = modal.querySelector("#r3ChubTitle");
    if (totalEl) totalEl.textContent = "💬 채팅방 (총 " + list.length + "건)";
    var totalUnread = list.reduce(function (n, t) { return n + Number(t.unread || 0); }, 0);
    var ub = modal.querySelector("#r3ChubTotal");
    if (ub) {
      ub.textContent = totalUnread > 0 ? "안 읽음 " + totalUnread : "";
      ub.style.display = totalUnread > 0 ? "inline-flex" : "none";
    }
    var collapseBtn = modal.querySelector("#r3ChubCollapseAll");
    if (collapseBtn) collapseBtn.style.display = st.expandedTid ? "inline-flex" : "none";
  }

  function messagesHtml(msgs) {
    if (!msgs || !msgs.length) {
      return '<div style="text-align:center;color:#64748b;font-size:13px;padding:24px 8px;">아직 대화가 없습니다. 아래에 첫 메시지를 입력해 보세요.</div>';
    }
    return msgs.map(function (m) {
      var isSys = (m.kind === "system" || m.sender_role === "system" || m.closed_notice);
      if (isSys) {
        return '<div class="r3-chub-sys">— ' + esc(m.body || m.message || "") + (m.display_at ? " (" + esc(m.display_at) + ")" : "") + " —</div>";
      }
      var mine = Boolean(m.mine);
      var who = mine ? "나" : (m.sender_name || (m.sender_role === "admin" ? "관리자" : "상대"));
      return '<div class="r3-chub-row ' + (mine ? "r3-chub-row--me" : "r3-chub-row--peer") + '">' +
        '<div class="r3-chub-bbl ' + (mine ? "r3-chub-bbl--me" : "r3-chub-bbl--peer") + '">' +
          '<div class="r3-chub-meta">' + esc(who) + " · " + esc(m.display_at || "") + "</div>" +
          "<div>" + esc(m.body || "") + "</div>" +
        "</div></div>";
    }).join("");
  }

  function renderExpandedMessagesOnly(forceScroll) {
    var box = document.getElementById("r3ChubMsgsActive");
    if (!box) return;
    var sig = String(st.expandedTid) + "|" + st.messages.map(function (m) { return m.id; }).join(",");
    if (sig === st.msgSig && !forceScroll) return;
    var atBottom = forceScroll || (box.scrollHeight - box.scrollTop - box.clientHeight < 50);
    st.msgSig = sig;
    box.innerHTML = messagesHtml(st.messages);
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  function renderAccordion(forceScrollMsgs) {
    var modal = document.getElementById("r3ChatHubModal");
    if (!modal) return;
    renderHeader();
    var acc = modal.querySelector("#r3ChubAcc");
    if (!acc) return;

    var list = orderedThreads();
    var activeListRow = st.expandedTid
      ? (list.find(function (x) { return x.id === st.expandedTid; }) || null)
      : null;
    var activeRow = st.expandedTid
      ? (st.activeMeta && st.activeMeta.id === st.expandedTid ? st.activeMeta : activeListRow)
      : null;
    var activePhone = activeRow ? (activeRow.phone || (activeListRow && activeListRow.phone) || "") : "";
    var activeSup = activeRow
      ? (activeRow.support_access !== undefined ? activeRow.support_access : (activeListRow ? activeListRow.support_access : null))
      : null;
    var activeExtra = activeRow
      ? [activePhone, activeSup == null ? "" : (activeSup ? "1" : "0")].join(":")
      : "";
    var sig = list.map(function (t) {
      return [t.id, t.unread, t.closed ? 1 : 0, t.count, t.last_at, t.first_topic, t.phone || ""].join(":");
    }).join("|") + "::" + String(st.expandedTid || "") + "::" + activeExtra;

    if (sig === st.listSig) {
      renderExpandedMessagesOnly(forceScrollMsgs);
      return;
    }

    var savedVal = "";
    var hadFocus = false;
    var selStart = null;
    var selEnd = null;
    var prevInp = acc.querySelector("#r3ChubInpActive");
    if (prevInp && st.expandedTid) {
      savedVal = prevInp.value || "";
      hadFocus = document.activeElement === prevInp;
      selStart = prevInp.selectionStart;
      selEnd = prevInp.selectionEnd;
    }

    st.listSig = sig;

    if (!list.length) {
      acc.innerHTML = '<div style="text-align:center;color:#64748b;font-size:13.5px;padding:36px 14px;">열려 있는 채팅방이 없습니다.</div>';
      return;
    }

    acc.innerHTML = list.map(function (t) {
      var isOpen = t.id === st.expandedTid;
      var topic = t.first_topic || "새 대화";
      var metaLine = (t.display_last_at ? t.display_last_at + " · " : "") + "메시지 " + Number(t.count || 0) + "건";
      var rowCls = "r3-chub-rowhd" + (isOpen ? " is-open" : "") + (t.unread > 0 ? " is-unread" : "");
      var unreadBadge = t.unread > 0 ? '<span class="r3-chub-cnt">' + esc(t.unread) + "</span>" : "";
      var closedBadge = t.closed ? '<span class="bass-badge">종료</span>' : "";
      var phoneVal = (isOpen && st.activeMeta && st.activeMeta.id === t.id && st.activeMeta.phone) ? st.activeMeta.phone : (t.phone || st.phoneCache[t.id] || "");
      var dg = String(phoneVal).replace(/\D/g, "");
      var phoneLink = dg.length >= 9
        ? '<a class="r3-chub-phone" href="tel:' + esc(dg) + '">📞 ' + esc(phoneVal) + "</a>"
        : "";

      var bodyHtml = "";
      if (isOpen) {
        var meta = st.activeMeta && st.activeMeta.id === t.id ? st.activeMeta : t;
        var supVal = meta.support_access !== undefined ? meta.support_access : t.support_access;
        var supConsent = (meta.kind === "support" && st.role !== "admin" && supVal != null)
          ? '<label style="display:inline-flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;">' +
              '<input type="checkbox" id="r3ChubSupAllow"' + (supVal ? " checked" : "") + ' style="width:16px;height:16px;margin:0;">' +
              '<span>원격 지원 허용</span></label>'
          : "";
        var subBar = supConsent
          ? '<div class="r3-chub-sub">' + supConsent + "</div>"
          : "";

        bodyHtml =
          '<div class="r3-chub-pane">' +
            subBar +
            '<div id="r3ChubMsgsActive" class="r3-chub-msgs">' + messagesHtml(st.messages) + "</div>" +
            '<div class="r3-chub-foot">' +
              '<form id="r3ChubFormActive" class="r3-chub-form">' +
                '<textarea id="r3ChubInpActive" class="r3-chub-inp" rows="1" placeholder="답장을 입력하세요 (Enter 전송)"></textarea>' +
                '<button type="submit" id="r3ChubSendActive" class="r3-chub-send">보내기</button>' +
              "</form>" +
              '<div class="r3-chub-acts">' +
                '<button type="button" id="r3ChubEndActive" class="bass-btn bass-btn--sm"' + (meta.closed ? ' disabled style="opacity:.65;"' : "") + '>' +
                  (meta.closed ? "🔓 종료됨 (글쓰면 재개)" : "✅ 상담 종료(10일 보관)") +
                "</button>" +
                '<button type="button" id="r3ChubFoldActive" class="bass-btn bass-btn--sm" style="font-weight:800;">▲ 닫고 리스트 보기</button>' +
              "</div>" +
            "</div>" +
          "</div>";
      }

      return '<div class="r3-chub-item">' +
        '<div class="' + rowCls + '">' +
          '<button type="button" class="r3-chub-rowbtn" data-rtid="' + esc(t.id) + '">' +
            '<div class="r3-chub-rowmain">' +
              '<div class="r3-chub-rowtitle">' + esc(t.label) + ' <span class="r3-chub-rowtopic">: ' + esc(topic) + "</span></div>" +
              '<div class="r3-chub-rowmeta">' + esc(metaLine) + "</div>" +
            "</div>" +
          "</button>" +
          '<div class="r3-chub-rowright">' +
            phoneLink +
            unreadBadge + closedBadge +
            '<button type="button" class="r3-chub-toggle" data-rtid="' + esc(t.id) + '">' + (isOpen ? "▲ 접기" : "▼ 열기") + "</button>" +
          "</div>" +
        "</div>" +
        bodyHtml +
      "</div>";
    }).join("");

    acc.querySelectorAll("[data-rtid]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var tid = btn.getAttribute("data-rtid");
        if (!tid) return;
        if (st.expandedTid === tid) {
          st.expandedTid = "";
          st.activeMeta = null;
          st.messages = [];
          st.msgSig = "";
          renderAccordion(false);
        } else {
          selectThread(tid, true);
        }
      });
    });

    var msgBox = acc.querySelector("#r3ChubMsgsActive");
    if (msgBox) {
      st.msgSig = String(st.expandedTid) + "|" + st.messages.map(function (m) { return m.id; }).join(",");
      msgBox.scrollTop = msgBox.scrollHeight;
    }

    var allowBox = acc.querySelector("#r3ChubSupAllow");
    var activeTarget = (st.activeMeta && st.activeMeta.id === st.expandedTid)
      ? st.activeMeta
      : (list.find(function (x) { return x.id === st.expandedTid; }) || null);
    if (allowBox && activeTarget) {
      allowBox.addEventListener("change", function () {
        var allow = allowBox.checked;
        var targetTid = activeTarget.id;
        allowBox.disabled = true;
        var tok = global.Bass && global.Bass.token ? global.Bass.token() : "";
        var hdrs = { "Content-Type": "application/json" };
        if (tok) hdrs.Authorization = "Bearer " + tok;
        fetch(CONSENT_API + "/support", { method: "POST", headers: hdrs, body: JSON.stringify({ allow: allow }) })
          .then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); })
          .then(function (res) {
            allowBox.disabled = false;
            if (!res.ok) { allowBox.checked = !allow; if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert("error", (res.x && (res.x.message || res.x.detail)) || "변경하지 못했습니다."); return; }
            var nextVal = Boolean(res.x && res.x.support_access);
            activeTarget.support_access = nextVal;
            if (st.activeMeta && st.activeMeta.id === targetTid) st.activeMeta.support_access = nextVal;
            var rowInList = st.threads.find(function (x) { return x.id === targetTid; });
            if (rowInList) rowInList.support_access = nextVal;
            if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert("success", nextVal ? "원격 지원을 허용했습니다." : "원격 지원 허용을 껐습니다.");
          })
          .catch(function () { allowBox.disabled = false; allowBox.checked = !allow; });
      });
    }

    var foldBtn = acc.querySelector("#r3ChubFoldActive");
    if (foldBtn) {
      foldBtn.addEventListener("click", function () {
        st.expandedTid = "";
        st.activeMeta = null;
        st.messages = [];
        st.msgSig = "";
        renderAccordion(false);
      });
    }

    var endBtn = acc.querySelector("#r3ChubEndActive");
    if (endBtn) {
      endBtn.addEventListener("click", function () {
        if (!st.expandedTid) return;
        var tidDone = st.expandedTid;
        endBtn.disabled = true;
        apiReq("/close", { method: "POST", body: { tid: tidDone } })
          .then(function () {
            if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert("success", "상담을 종료했습니다 (10일간 보관 · 새 메시지 시 재개).");
            st.expandedTid = "";
            st.activeMeta = null;
            st.messages = [];
            st.msgSig = "";
            return loadThreadsAndCurrent("", false);
          })
          .catch(function (err) {
            endBtn.disabled = false;
            if (global.Bass && global.Bass.showError) global.Bass.showError(err);
          });
      });
    }

    var inp = acc.querySelector("#r3ChubInpActive");
    var frm = acc.querySelector("#r3ChubFormActive");
    if (inp && frm) {
      if (savedVal) inp.value = savedVal;
      if (hadFocus) {
        inp.focus();
        try { if (selStart != null) inp.setSelectionRange(selStart, selEnd); } catch (_) {}
      }
      inp.addEventListener("keydown", function (e) {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          frm.dispatchEvent(new Event("submit", { cancelable: true }));
        }
      });
      frm.addEventListener("submit", function (e) {
        e.preventDefault();
        var text = inp.value.trim();
        if (!text || !st.expandedTid) return;
        var sendBtn = acc.querySelector("#r3ChubSendActive");
        sendBtn.disabled = true;
        var targetTid = st.expandedTid;
        apiReq("/send", { method: "POST", body: { tid: targetTid, body: text } })
          .then(function () {
            inp.value = "";
            sendBtn.disabled = false;
            return loadThreadsAndCurrent(targetTid, true);
          })
          .catch(function (err) {
            sendBtn.disabled = false;
            if (global.Bass && global.Bass.showError) global.Bass.showError(err);
          });
      });
    }
  }

  function loadThreadsAndCurrent(preferTid, markRead) {
    return apiReq("/threads").then(function (td) {
      st.role = td.role || st.role;
      st.threads = Array.isArray(td.threads) ? td.threads : [];
      applyCachedPhones(st.threads);

      if (preferTid) {
        st.expandedTid = preferTid;
      } else if (preferTid === "") {
        // 명시적으로 접기 상태 유지
      } else if (!st.expandedTid) {
        var ord = orderedThreads();
        if (ord.length === 1) {
          st.expandedTid = ord[0].id;
        }
      }

      renderAccordion(false);
      prefetchMissingPhones(st.threads);
      if (!st.expandedTid) return null;
      return selectThread(st.expandedTid, markRead !== false);
    });
  }

  function selectThread(tid, markRead) {
    var switching = st.expandedTid !== tid;
    st.expandedTid = tid;
    if (switching) {
      st.activeMeta = null;
      st.messages = [];
      st.msgSig = "";
    }
    renderAccordion(false);
    return apiReq("/thread?tid=" + encodeURIComponent(tid) + "&mark_read=" + (markRead ? "true" : "false")).then(function (res) {
      if (!st.open || st.expandedTid !== tid) return;
      st.activeMeta = res.thread || { id: tid, label: tid };
      st.messages = Array.isArray(res.messages) ? res.messages : [];
      ensureThreadInList(st.activeMeta);
      renderAccordion(true);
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
      st.threads = Array.isArray(td.threads) ? td.threads : [];
      applyCachedPhones(st.threads);
      if (!st.expandedTid) {
        renderAccordion(false);
        return null;
      }
      return apiReq("/thread?tid=" + encodeURIComponent(st.expandedTid) + "&mark_read=true").then(function (res) {
        if (!st.open) return;
        st.activeMeta = res.thread || st.activeMeta;
        st.messages = Array.isArray(res.messages) ? res.messages : [];
        ensureThreadInList(st.activeMeta);
        renderAccordion(false);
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
            '<strong id="r3ChubTitle" style="font-size:15.5px;font-weight:900;white-space:nowrap;">💬 채팅방 (총 0건)</strong>' +
            '<span id="r3ChubTotal" class="r3-chub-cnt" style="display:none;"></span>' +
          "</div>" +
          '<div class="r3-chub-hd__r">' +
            '<button type="button" id="r3ChubCollapseAll" class="r3-chub-hbtn" style="display:none;">📋 리스트만</button>' +
            '<button type="button" id="r3ChubPin" class="r3-chub-hbtn r3-chub-hbtn--pin' + (st.pinned ? " is-pinned" : "") + '" aria-label="채팅창 고정" aria-pressed="' + (st.pinned ? "true" : "false") + '">📌</button>' +
            '<button type="button" id="r3ChubClose" class="r3-chub-hbtn r3-chub-hbtn--x" aria-label="닫기" title="닫기">✕</button>' +
          "</div>" +
        "</div>" +
        '<div id="r3ChubAcc" class="r3-chub-acc"><div style="text-align:center;color:#64748b;font-size:13px;padding:28px;">채팅방을 불러오는 중...</div></div>' +
      "</div>";
    document.body.appendChild(wrap);
    syncPinBtn();

    wrap.addEventListener("click", function (e) { if (e.target === wrap && !st.pinned) close(); });
    wrap.querySelector("#r3ChubPin").addEventListener("click", function () {
      st.pinned = !st.pinned;
      try { global.localStorage.setItem("r3_chub_pinned", st.pinned ? "1" : "0"); } catch (_) {}
      syncPinBtn();
    });
    wrap.querySelector("#r3ChubClose").addEventListener("click", close);
    wrap.querySelector("#r3ChubCollapseAll").addEventListener("click", function () {
      st.expandedTid = "";
      st.activeMeta = null;
      st.messages = [];
      st.msgSig = "";
      renderAccordion(false);
    });
  }

  function open(opts) {
    ensureStyle();
    var hasTid = Boolean(opts && opts.tid);
    var tid = hasTid ? String(opts.tid) : undefined;
    var alertModal = document.getElementById("r3ChatAlertModal");
    if (alertModal) alertModal.remove();
    st.open = true;
    st.listSig = "";
    st.msgSig = "";
    st.expandedTid = hasTid ? tid : "";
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
