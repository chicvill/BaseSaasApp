/* r3_feedback.js — Rent3 공용 댓글 · 개선 사항 소통함 모달 (window.R3Feedback).
 *
 * 브라우저 경로: /shared/ui/r3_feedback.js (디스크: shared_ui/r3_feedback.js)
 * API: /api/rent3/feedback (방문자·임차인·임대인·관리자 모두 열람/작성/댓글 가능)
 */
(function (global) {
  "use strict";

  var API = "/api/rent3/feedback";
  var CATEGORIES = ["개선 제안", "오류 신고", "이용 후기", "질문 · 소통"];
  var STATUSES = ["접수됨", "검토 중", "반영 완료"];

  var CSS = [
    ".r3-fb-bd{position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,.56);display:flex;align-items:center;justify-content:center;padding:10px}",
    ".r3-fb-box{width:100%;max-width:560px;max-height:92vh;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 24px 64px rgba(15,23,42,.34);border:1.5px solid rgba(29,78,216,.24);display:flex;flex-direction:column}",
    ".r3-fb-hd{background:linear-gradient(135deg,#0b3bb8 0%,#1d4ed8 55%,#2563eb 100%);color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex:none}",
    ".r3-fb-hd__title{font-size:15.5px;font-weight:900;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}",
    ".r3-fb-x{width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,.38);background:rgba(255,255,255,.16);color:#fff;font-size:15px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex:none}",
    ".r3-fb-body{flex:1 1 auto;overflow-y:auto;padding:12px;background:#f8fafc;display:flex;flex-direction:column;gap:10px}",
    ".r3-fb-card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:12px;box-shadow:0 2px 8px rgba(15,23,42,.04)}",
    ".r3-fb-fld{display:grid;gap:4px;flex:1;min-width:120px}",
    ".r3-fb-lbl{font-size:12px;font-weight:800;color:#475569}",
    ".r3-fb-sec{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;padding-top:10px;border-top:1px solid #e2e8f0}",
    ".r3-fb-sec__title{font-size:13.5px;font-weight:900;color:#334155}",
    ".r3-fb-empty{text-align:center;color:#64748b;font-size:13px;padding:18px 12px;border:1.5px dashed #cbd5e1;border-radius:12px;background:transparent}",
    ".r3-fb-tabs{display:flex;gap:6px;flex-wrap:wrap;align-items:center}",
    ".r3-fb-pill{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:5px 11px;font:inherit;font-size:12.5px;font-weight:800;cursor:pointer;white-space:nowrap}",
    ".r3-fb-pill.is-on{background:#1d4ed8;color:#fff;border-color:#1d4ed8}",
    ".r3-fb-form{display:grid;gap:8px}",
    ".r3-fb-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}",
    ".r3-fb-inp,.r3-fb-sel,.r3-fb-ta{width:100%;box-sizing:border-box;border:1.5px solid #cbd5e1;border-radius:10px;padding:8px 10px;font:inherit;font-size:13.5px;background:#fff;color:#0f172a}",
    ".r3-fb-ta{min-height:68px;resize:vertical;line-height:1.5}",
    ".r3-fb-inp:focus,.r3-fb-sel:focus,.r3-fb-ta:focus{outline:none;border-color:#2563eb}",
    ".r3-fb-submit{border:0;border-radius:10px;background:linear-gradient(135deg,#1d4ed8,#2563eb);color:#fff;font:inherit;font-size:13.5px;font-weight:900;padding:10px 14px;cursor:pointer;min-height:40px}",
    ".r3-fb-submit:disabled{opacity:.6;cursor:default}",
    ".r3-fb-msg{font-size:12.5px;font-weight:700;padding:7px 10px;border-radius:9px;display:none}",
    ".r3-fb-msg.is-ok{display:block;background:#ecfdf5;color:#065f46;border:1px solid #a7f3d0}",
    ".r3-fb-msg.is-err{display:block;background:#fef2f2;color:#991b1b;border:1px solid #fecaca}",
    ".r3-fb-post{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:12px;display:grid;gap:8px}",
    ".r3-fb-meta{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:12px;color:#64748b}",
    ".r3-fb-meta__r{display:inline-flex;align-items:center;gap:6px;flex:none}",
    ".r3-fb-delx{width:26px;height:26px;border-radius:999px;border:1px solid #fecaca;background:#fff5f5;color:#b91c1c;font:inherit;font-size:13px;font-weight:900;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0;flex:none}",
    ".r3-fb-delx:hover{background:#fee2e2;border-color:#f87171}",
    ".r3-fb-badges{display:flex;align-items:center;gap:5px;flex-wrap:wrap}",
    ".r3-fb-tag{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe}",
    ".r3-fb-st{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:800}",
    ".r3-fb-st--new{background:#f1f5f9;color:#475569}",
    ".r3-fb-st--rev{background:#fef3c7;color:#92400e}",
    ".r3-fb-st--done{background:#dcfce7;color:#166534}",
    ".r3-fb-role{font-weight:800;color:#0f172a;font-size:12.5px}",
    ".r3-fb-role--admin{color:#1d4ed8}",
    ".r3-fb-text{font-size:14px;line-height:1.58;color:#0f172a;white-space:pre-wrap;word-break:break-word}",
    ".r3-fb-acts{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid #f1f5f9}",
    ".r3-fb-abtn{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:4px 10px;font:inherit;font-size:12px;font-weight:800;cursor:pointer;display:inline-flex;align-items:center;gap:4px}",
    ".r3-fb-abtn:hover{background:#eff6ff;border-color:#93c5fd;color:#1d4ed8}",
    ".r3-fb-abtn--del{color:#b91c1c;border-color:#fecaca}",
    ".r3-fb-replies{background:#f8fafc;border-radius:10px;padding:9px;display:grid;gap:7px;border:1px solid #e2e8f0}",
    ".r3-fb-rp{background:#fff;border:1px solid #e2e8f0;border-radius:9px;padding:7px 9px;font-size:13px;line-height:1.5}",
    ".r3-fb-rp--admin{background:#eff6ff;border-color:#bfdbfe}",
    ".r3-fb-rform{display:flex;gap:6px;align-items:center}",
    ".r3-fb-rform input{flex:1;min-width:0;border:1px solid #cbd5e1;border-radius:9px;padding:7px 9px;font:inherit;font-size:13px;background:#fff}",
    ".r3-fb-rform button{flex:none;border:0;border-radius:9px;background:#1d4ed8;color:#fff;font:inherit;font-size:12.5px;font-weight:800;padding:7px 11px;cursor:pointer}",
    "@media (max-width:640px){.r3-fb-bd{padding:4px}.r3-fb-box{max-width:100%;max-height:96vh;border-radius:14px}}"
  ].join("");

  var st = {
    open: false,
    sourceApp: "rent3",
    category: "전체",
    writeOpen: true,
    draftCat: CATEGORIES[0],
    draftNick: null,
    draftText: "",
    expandedReplies: {},
    data: null
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function ensureStyle() {
    if (document.getElementById("r3FeedbackStyle")) return;
    var el = document.createElement("style");
    el.id = "r3FeedbackStyle";
    el.textContent = CSS;
    document.head.appendChild(el);
  }

  function getToken() {
    if (global.Bass && typeof global.Bass.token === "function") return global.Bass.token() || "";
    try { return global.localStorage.getItem("bass_token") || ""; } catch (_) { return ""; }
  }

  function apiReq(path, opts) {
    var headers = {};
    var tok = getToken();
    if (tok) headers.Authorization = "Bearer " + tok;
    var init = Object.assign({ headers: headers }, opts || {});
    if (init.body && typeof init.body !== "string") {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(init.body);
    }
    return fetch(API + path, init).then(function (r) {
      return r.json().then(function (d) {
        if (!r.ok) throw new Error((d && (d.message || d.detail)) || "요청을 처리하지 못했습니다.");
        return d;
      });
    });
  }

  function roleBadge(role, name) {
    if (role === "admin") return '<span class="r3-fb-role r3-fb-role--admin">👑 ' + esc(name || "관리자") + "</span>";
    if (role === "lessor") return '<span class="r3-fb-role">🏢 ' + esc(name || "임대인") + "</span>";
    if (role === "tenant") return '<span class="r3-fb-role">🔑 ' + esc(name || "임차인") + "</span>";
    return '<span class="r3-fb-role">🙋 ' + esc(name || "방문자") + "</span>";
  }

  function statusBadge(status) {
    var cls = status === "반영 완료" ? "r3-fb-st--done" : (status === "검토 중" ? "r3-fb-st--rev" : "r3-fb-st--new");
    return '<span class="r3-fb-st ' + cls + '">' + esc(status || "접수됨") + "</span>";
  }

  function detectSourceApp() {
    var p = String(global.location.pathname || "");
    if (p.indexOf("/rent3_lessor") === 0) return "rent3_lessor";
    if (p.indexOf("/rent3_tenant") === 0) return "rent3_tenant";
    if (p.indexOf("/rent3_admin") === 0) return "rent3_admin";
    if (p.indexOf("/rent3_promo") === 0) return "rent3_promo";
    if (p.indexOf("/rent3_contract") === 0) return "rent3_contract";
    return "rent3";
  }

  function showNotice(modal, ok, text) {
    var el = modal && modal.querySelector("#r3FbNotice");
    if (!el) return;
    el.className = "r3-fb-msg " + (ok ? "is-ok" : "is-err");
    el.textContent = text;
  }

  function render() {
    var modal = document.getElementById("r3FeedbackModal");
    if (!modal || !st.data) return;
    var d = st.data;
    var viewer = d.viewer || { role: "visitor", name: "방문자", is_admin: false };
    var items = Array.isArray(d.items) ? d.items : [];
    var filtered = st.category === "전체"
      ? items
      : items.filter(function (it) { return it.category === st.category; });

    var titleEl = modal.querySelector("#r3FbTitle");
    if (titleEl) titleEl.textContent = "💡 댓글 · 개선 사항 소통함 (" + Number(d.total || items.length) + "건)";

    var body = modal.querySelector("#r3FbBody");
    if (!body) return;

    var counts = { "전체": items.length };
    CATEGORIES.forEach(function (c) { counts[c] = 0; });
    items.forEach(function (it) { if (counts[it.category] != null) counts[it.category]++; });

    var tabHtml = items.length ? ('<div class="r3-fb-tabs">' + ["전체"].concat(CATEGORIES).map(function (c) {
      var cnt = counts[c] || 0;
      return '<button type="button" class="r3-fb-pill' + (st.category === c ? " is-on" : "") + '" data-fbcat="' + esc(c) + '">' + esc(c) + (cnt ? " " + cnt : "") + "</button>";
    }).join("") + "</div>") : "";

    var isVisitor = viewer.role === "visitor";
    var nickVal = st.draftNick != null ? st.draftNick : (isVisitor ? "" : viewer.name);
    var showForm = items.length === 0 || st.writeOpen;
    var writeHtml =
      '<div class="r3-fb-card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:' + (showForm ? "10px" : "0") + ';">' +
          '<strong style="font-size:14px;color:#0f172a;">✍️ 새 의견 · 개선 사항 남기기</strong>' +
          (items.length > 0 ? '<button type="button" id="r3FbToggleWrite" class="r3-fb-abtn">' + (st.writeOpen ? "▲ 접기" : "▼ 작성하기") + "</button>" : "") +
        "</div>" +
        (showForm ? (
          '<form id="r3FbForm" class="r3-fb-form">' +
            '<div class="r3-fb-row">' +
              '<label class="r3-fb-fld"><span class="r3-fb-lbl">작성 분류</span>' +
                '<select id="r3FbCat" class="r3-fb-sel">' +
                  CATEGORIES.map(function (c) { return '<option value="' + esc(c) + '"' + (st.draftCat === c ? " selected" : "") + '>' + esc(c) + "</option>"; }).join("") +
                "</select>" +
              "</label>" +
              '<label class="r3-fb-fld"><span class="r3-fb-lbl">' + (isVisitor ? "닉네임 (선택)" : "작성자 표시명") + "</span>" +
                '<input id="r3FbNick" class="r3-fb-inp" maxlength="24" placeholder="' + (isVisitor ? "비워두면 '방문자'" : "작성자 표시명") + '" value="' + esc(nickVal) + '"' + (viewer.is_admin ? " readonly" : "") + ">" +
              "</label>" +
            "</div>" +
            '<label class="r3-fb-fld"><span class="r3-fb-lbl">의견 내용</span>' +
              '<textarea id="r3FbText" class="r3-fb-ta" maxlength="1000" placeholder="불편했던 점, 추가되었으면 하는 기능, 응원 댓글 등을 편하게 남겨 주세요. (개인 전화번호·비밀번호는 적지 마세요)">' + esc(st.draftText || "") + "</textarea>" +
            "</label>" +
            '<div id="r3FbNotice" class="r3-fb-msg"></div>' +
            '<button type="submit" id="r3FbSubmit" class="r3-fb-submit">등록하기</button>' +
          "</form>"
        ) : "") +
      "</div>";

    var listHtml = filtered.length
      ? filtered.map(function (p) {
          var rpOpen = Boolean(st.expandedReplies[p.id] || (p.replies && p.replies.length > 0));
          var adminStatusHtml = viewer.is_admin
            ? '<select class="r3-fb-sel" data-fbst="' + esc(p.id) + '" style="width:auto;padding:3px 8px;font-size:12px;font-weight:700;">' +
                STATUSES.map(function (s) { return '<option value="' + esc(s) + '"' + (p.status === s ? " selected" : "") + ">" + esc(s) + "</option>"; }).join("") +
              "</select>"
            : "";
          var delTopHtml = p.can_delete
            ? '<button type="button" class="r3-fb-delx" data-fbdel="' + esc(p.id) + '" title="이 글 삭제" aria-label="이 글 삭제">✕</button>'
            : "";
          var repliesHtml = rpOpen
            ? '<div class="r3-fb-replies">' +
                (p.replies || []).map(function (rp) {
                  var isAdm = rp.author_role === "admin";
                  return '<div class="r3-fb-rp' + (isAdm ? " r3-fb-rp--admin" : "") + '">' +
                    '<div style="display:flex;justify-content:space-between;gap:6px;font-size:12px;color:#64748b;margin-bottom:3px;">' +
                      roleBadge(rp.author_role, rp.author_name) +
                      "<span>" + esc(rp.display_at || "") + "</span>" +
                    "</div>" +
                    '<div style="white-space:pre-wrap;word-break:break-word;color:#0f172a;">' + esc(rp.body) + "</div>" +
                  "</div>";
                }).join("") +
                '<form class="r3-fb-rform" data-fbrform="' + esc(p.id) + '">' +
                  '<input type="text" maxlength="500" placeholder="' + (viewer.is_admin ? "관리자 답변을 입력하세요..." : "댓글로 소통해 보세요...") + '">' +
                  '<button type="submit">댓글</button>' +
                "</form>" +
              "</div>"
            : "";

          return '<article class="r3-fb-post">' +
            '<div class="r3-fb-meta">' +
              '<div class="r3-fb-badges">' +
                '<span class="r3-fb-tag">' + esc(p.category) + "</span>" +
                statusBadge(p.status) +
                roleBadge(p.author_role, p.author_name) +
              "</div>" +
              '<div class="r3-fb-meta__r"><span>' + esc(p.display_at || "") + "</span>" + delTopHtml + "</div>" +
            "</div>" +
            (p.title ? '<div style="font-weight:900;font-size:14.5px;color:#0f172a;">' + esc(p.title) + "</div>" : "") +
            '<div class="r3-fb-text">' + esc(p.body) + "</div>" +
            '<div class="r3-fb-acts">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                '<button type="button" class="r3-fb-abtn" data-fblike="' + esc(p.id) + '">👍 공감 ' + Number(p.likes || 0) + "</button>" +
                '<button type="button" class="r3-fb-abtn" data-fbrtoggle="' + esc(p.id) + '">💬 댓글 ' + Number(p.reply_count || 0) + "</button>" +
              "</div>" +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                adminStatusHtml +
              "</div>" +
            "</div>" +
            repliesHtml +
          "</article>";
        }).join("")
      : '<div class="r3-fb-empty">' + (items.length === 0 ? "💬 아직 등록된 의견이 없습니다. 위 입력창에서 첫 의견을 남겨 주세요!" : "💬 '" + esc(st.category) + "' 분류에 등록된 글이 없습니다.") + "</div>";

    var listHeaderHtml = '<div class="r3-fb-sec"><span class="r3-fb-sec__title">📋 등록된 의견 목록 (' + filtered.length + '건)</span></div>';
    body.innerHTML = writeHtml + listHeaderHtml + tabHtml + listHtml;

    var catEl = body.querySelector("#r3FbCat");
    var nickEl = body.querySelector("#r3FbNick");
    var textEl = body.querySelector("#r3FbText");
    if (catEl) catEl.addEventListener("change", function () { st.draftCat = catEl.value; });
    if (nickEl) nickEl.addEventListener("input", function () { st.draftNick = nickEl.value; });
    if (textEl) textEl.addEventListener("input", function () { st.draftText = textEl.value; });

    var toggleBtn = body.querySelector("#r3FbToggleWrite");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", function () {
        st.writeOpen = !st.writeOpen;
        render();
      });
    }

    body.querySelectorAll("[data-fbcat]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        st.category = btn.getAttribute("data-fbcat") || "전체";
        render();
      });
    });

    var form = body.querySelector("#r3FbForm");
    if (form) {
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var cat = body.querySelector("#r3FbCat").value;
        var nick = body.querySelector("#r3FbNick").value.trim();
        var text = body.querySelector("#r3FbText").value.trim();
        var submitBtn = body.querySelector("#r3FbSubmit");
        if (text.length < 2) {
          showNotice(modal, false, "내용을 2자 이상 입력해 주세요.");
          return;
        }
        submitBtn.disabled = true;
        apiReq("", {
          method: "POST",
          body: { category: cat, body: text, author_name: nick, source_app: st.sourceApp }
        }).then(function () {
          st.category = "전체";
          st.draftText = "";
          return reload("소중한 의견이 등록되었습니다.");
        }).catch(function (err) {
          submitBtn.disabled = false;
          showNotice(modal, false, (err && err.message) || "등록에 실패했습니다.");
        });
      });
    }

    body.querySelectorAll("[data-fblike]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = btn.getAttribute("data-fblike");
        btn.disabled = true;
        apiReq("/" + encodeURIComponent(pid) + "/like", { method: "POST" })
          .then(function () { return reload(); })
          .catch(function () { btn.disabled = false; });
      });
    });

    body.querySelectorAll("[data-fbrtoggle]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = btn.getAttribute("data-fbrtoggle");
        st.expandedReplies[pid] = !st.expandedReplies[pid];
        render();
      });
    });

    body.querySelectorAll("[data-fbrform]").forEach(function (rf) {
      rf.addEventListener("submit", function (e) {
        e.preventDefault();
        var pid = rf.getAttribute("data-fbrform");
        var inp = rf.querySelector("input");
        var btn = rf.querySelector("button");
        var val = (inp.value || "").trim();
        if (!val) return;
        btn.disabled = true;
        apiReq("/" + encodeURIComponent(pid) + "/replies", {
          method: "POST",
          body: { body: val }
        }).then(function () {
          st.expandedReplies[pid] = true;
          return reload();
        }).catch(function (err) {
          btn.disabled = false;
          if (global.Bass && global.Bass.showError) global.Bass.showError(err);
        });
      });
    });

    body.querySelectorAll("[data-fbst]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var pid = sel.getAttribute("data-fbst");
        var nextSt = sel.value;
        sel.disabled = true;
        apiReq("/" + encodeURIComponent(pid) + "/status", {
          method: "PATCH",
          body: { status: nextSt }
        }).then(function () { return reload(); })
          .catch(function (err) {
            sel.disabled = false;
            if (global.Bass && global.Bass.showError) global.Bass.showError(err);
          });
      });
    });

    body.querySelectorAll("[data-fbdel]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var pid = btn.getAttribute("data-fbdel");
        if (!global.confirm("이 글을 삭제할까요?")) return;
        btn.disabled = true;
        apiReq("/" + encodeURIComponent(pid), { method: "DELETE" })
          .then(function () { return reload(); })
          .catch(function (err) {
            btn.disabled = false;
            if (global.Bass && global.Bass.showError) global.Bass.showError(err);
          });
      });
    });
  }

  function reload(successMsg) {
    return apiReq("").then(function (d) {
      st.data = d;
      render();
      try {
        global.dispatchEvent(new CustomEvent("r3:feedback-changed", { detail: { total: Number(d && d.total || 0) } }));
      } catch (_) {}
      if (successMsg) {
        var modal = document.getElementById("r3FeedbackModal");
        showNotice(modal, true, successMsg);
      }
    });
  }

  function close() {
    st.open = false;
    var modal = document.getElementById("r3FeedbackModal");
    if (modal) modal.remove();
    if (global.R3Hist && typeof global.R3Hist.close === "function") {
      global.R3Hist.close("feedback");
    }
  }

  function open(opts) {
    ensureStyle();
    st.sourceApp = (opts && opts.sourceApp) || detectSourceApp();
    st.open = true;
    var prev = document.getElementById("r3FeedbackModal");
    if (prev) prev.remove();

    var wrap = document.createElement("div");
    wrap.id = "r3FeedbackModal";
    wrap.className = "r3-fb-bd";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "댓글 및 개선 사항 소통함");
    wrap.innerHTML =
      '<div class="r3-fb-box">' +
        '<div class="r3-fb-hd">' +
          '<h3 id="r3FbTitle" class="r3-fb-hd__title">💡 댓글 · 개선 사항 소통함</h3>' +
          '<button type="button" id="r3FbClose" class="r3-fb-x" aria-label="닫기">✕</button>' +
        "</div>" +
        '<div id="r3FbBody" class="r3-fb-body"><div class="r3-fb-card" style="text-align:center;color:#64748b;font-size:13.5px;padding:28px;">불러오는 중...</div></div>' +
      "</div>";
    document.body.appendChild(wrap);

    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    wrap.querySelector("#r3FbClose").addEventListener("click", close);
    if (global.R3Hist && typeof global.R3Hist.open === "function") {
      global.R3Hist.open("feedback", close);
    }

    reload().catch(function (err) {
      var body = wrap.querySelector("#r3FbBody");
      if (body) body.innerHTML = '<div class="r3-fb-card" style="color:#b91c1c;font-size:13.5px;">' + esc((err && err.message) || "목록을 불러오지 못했습니다.") + "</div>";
    });
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && st.open) close();
  });

  global.R3Feedback = {
    open: open,
    close: close,
    isOpen: function () { return st.open && Boolean(document.getElementById("r3FeedbackModal")); }
  };
})(window);
