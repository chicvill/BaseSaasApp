/* hamburger.js — Rent3 공용 퀵 메뉴 (터치 풀다운 텍스트 메뉴).
 *
 * 핵심 화면만 남기고 부가 기능(매뉴얼, Data Pool, 세무·A/S 등)을 버튼 아래 풀다운 메뉴에 모은다.
 * 사용법:
 *   <button type="button" data-r3-burger>퀵 메뉴 ▾</button>
 *   <aside class="r3-drawer" data-r3-drawer> ...메뉴 항목(a/button)... </aside>
 * 메뉴 안의 항목(원본 DOM)을 그대로 가로 텍스트 목록으로 배치하므로 기존 id·data-tab·href 이벤트가 그대로 동작한다.
 */
(function () {
  "use strict";
  var global = window;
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


  var css = [
    "[hidden]{display:none!important}",
    ".r3-burger{display:inline-flex;align-items:center;gap:5px;cursor:pointer;font:inherit;font-weight:800;font-size:13.5px;white-space:nowrap;",
    "padding:0 11px;height:38px;min-height:38px;border-radius:10px;border:1px solid var(--border,#cbd5e1);background:#fff;color:#0f172a;box-sizing:border-box}",
    ".r3-burger:hover{filter:brightness(1.05)}",
    ".r3-overlay{position:fixed;inset:0;background:rgba(15,23,42,.24);z-index:9998;display:none}",
    ".r3-overlay.is-open{display:block}",
    /* 앱 머리줄 퀵 메뉴 텍스트 버튼: 또렷한 글자 + 펼침 화살표 */
    ".r3-burger--icon,.r3-burger--quick{flex:none;justify-content:center;width:auto;height:38px;min-height:38px;padding:0 12px;border:0;border-radius:10px;",
    "color:#fff!important;background:linear-gradient(135deg,#1d4ed8,#2563eb);box-shadow:0 4px 12px -4px rgba(37,99,235,.55);font-size:13.5px;font-weight:800;letter-spacing:-0.01em}",
    ".r3-qm-caret{display:inline-block;font-size:12px;line-height:1;transition:transform .16s ease}",
    ".r3-burger[aria-expanded='true'] .r3-qm-caret{transform:rotate(180deg)}",
    ".r3-burger--icon:active,.r3-burger--quick:active{transform:scale(.97)}",
    ".r3-hdr-actions{display:inline-flex;align-items:center;gap:6px;flex:none;margin-left:auto}",
    ".r3-hdr-logout{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:4px;height:38px;min-height:38px;padding:0 11px;border-radius:10px;",
    "border:1px solid var(--border,#e2e8f0);background:var(--surface,#fff);color:#334155;font:inherit;font-size:13px;font-weight:700;text-decoration:none;white-space:nowrap;cursor:pointer;box-sizing:border-box}",
    ".r3-hdr-logout:hover,.r3-hdr-logout:active{background:#fef2f2;border-color:#fca5a5;color:#b91c1c}",
    "@media (max-width:420px){.r3-hdr-logout{padding:0 9px;font-size:12.5px}.r3-burger--icon,.r3-burger--quick{padding:0 10px;font-size:13px}}",
    ".r3-drawer [data-r3-moved-out]{display:none!important}",

    /* 터치 풀다운 퀵 메뉴 패널 (초슬림 텍스트 전용 목록) */
    ".r3-drawer{position:fixed;top:56px;left:10px;width:min(248px,calc(100vw - 16px))!important;max-height:calc(100vh - 70px);z-index:9999;overflow-y:auto;",
    "background:#ffffff!important;color:#0f172a!important;border:1px solid #cbd5e1;border-radius:12px;",
    "box-shadow:0 14px 36px rgba(15,23,42,.20);padding:0 8px 8px!important;box-sizing:border-box;",
    "transform-origin:top left;transform:translateY(-6px) scaleY(.97);opacity:0;pointer-events:none;",
    "transition:transform .14s ease,opacity .14s ease;display:block!important}",
    ".r3-drawer.is-open{transform:translateY(0) scaleY(1);opacity:1;pointer-events:auto}",

    ".r3-drawer__head{position:sticky;top:0;z-index:2;background:#ffffff;display:flex;justify-content:space-between;align-items:center;",
    "font-weight:800;font-size:13.5px;padding:8px 4px 6px;border-bottom:1px solid #e2e8f0;margin:0 0 6px}",
    ".r3-drawer__close{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;min-width:28px!important;min-height:28px!important;border-radius:8px;",
    "background:#f1f5f9;border:none;font-size:14px;font-weight:700;cursor:pointer;color:#334155}",
    ".r3-drawer__close:hover{background:#e2e8f0}",

    ".r3-menu-search{width:100%;box-sizing:border-box;min-height:32px;padding:5px 9px;margin-bottom:6px;",
    "border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;color:#0f172a;font:inherit;font-size:13px!important;outline:none}",
    ".r3-menu-search:focus{border-color:var(--primary,#2563eb);background:#ffffff;box-shadow:0 0 0 2px rgba(37,99,235,.12)}",
    ".r3-menu-empty{text-align:center;padding:16px 8px;color:#64748b;font-size:13px;display:none}",

    /* 대분류 아코디언: 대분류를 선택하면 아래로 펼쳐져 소분류가 나타난다 */
    ".r3-drawer__section{margin-bottom:4px}",
    ".r3-drawer__section:last-of-type{margin-bottom:0}",
    ".r3-drawer__group{font-size:13.5px!important;color:#0f172a;margin:0;padding:8px 10px;border-radius:8px;font-weight:800;",
    "display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;box-sizing:border-box;",
    "background:#f8fafc;border:1px solid #e2e8f0;cursor:pointer;user-select:none;transition:background .12s ease,color .12s ease,border-color .12s ease}",
    ".r3-drawer__group:hover{background:#eff6ff;color:#1d4ed8;border-color:#bfdbfe}",
    ".r3-drawer__section.is-open>.r3-drawer__group{background:#eff6ff;color:#1d4ed8;border-color:#93c5fd}",
    ".r3-grp-caret{display:inline-block;font-size:12px;line-height:1;color:#64748b;transition:transform .16s ease}",
    ".r3-drawer__section.is-open>.r3-drawer__group .r3-grp-caret{transform:rotate(180deg);color:#1d4ed8}",
    ".r3-drawer__grid{display:flex;flex-direction:column;gap:1px;padding:4px 0 2px 8px;margin:3px 0 2px 6px;border-left:2px solid #dbeafe}",
    ".r3-drawer__section:not(.is-open)>.r3-drawer__grid{display:none}",
    ".r3-drawer__section:not(.is-open)>.r3-note{display:none}",

    /* 아이콘·카드 테두리 제거 — 초컴팩트 텍스트 전용 항목 */
    ".r3-drawer a:not([data-r3-plain]),.r3-drawer button.r3-item,.r3-drawer .tab-btn{",
    "display:flex!important;flex-direction:row;align-items:center;justify-content:flex-start;gap:0;",
    "width:100%;min-height:30px!important;height:auto!important;padding:5px 8px!important;border-radius:6px!important;text-align:left;box-sizing:border-box;",
    "text-decoration:none;color:#0f172a!important;font:inherit;font-size:13.5px!important;font-weight:600;line-height:1.3;letter-spacing:-0.01em;",
    "border:0!important;background:transparent!important;box-shadow:none!important;cursor:pointer;white-space:normal;word-break:keep-all;",
    "transition:background .1s ease,color .1s ease}",
    ".r3-drawer a:not([data-r3-plain]):hover,.r3-drawer button.r3-item:hover,.r3-drawer .tab-btn:hover{",
    "background:#eff6ff!important;color:#1d4ed8!important}",
    ".r3-drawer a:not([data-r3-plain]):active,.r3-drawer button.r3-item:active,.r3-drawer .tab-btn:active{background:#dbeafe!important}",
    ".r3-drawer .tab-btn.is-active{background:#eff6ff!important;color:#1d4ed8!important;font-weight:800!important}",

    ".r3-tile-ico{display:none!important}",
    ".r3-tile-txt{font-size:13.5px!important;line-height:1.3;color:inherit;flex:1;min-width:0}",
    ".r3-drawer .r3-note{font-size:12px;color:#64748b;padding:3px 6px;margin-top:4px;display:block}"
  ].join("");

  var PALETTE = [
    "#eff6ff", "#ecfdf5", "#fef3c7", "#fce7f3", "#f3e8ff", "#e0f2fe", "#ffedd5", "#f1f5f9"
  ];

  function splitIconLabel(raw) {
    var s = String(raw || "").trim();
    if (!s) return { ico: "📌", txt: "" };
    var idx = s.indexOf(" ");
    if (idx > 0) {
      var head = s.slice(0, idx).trim();
      var rest = s.slice(idx + 1).trim();
      // 첫 토큰이 한글·영숫자가 아니면(이모지·기호) 아이콘으로 분리한다
      if (head && !/[A-Za-z0-9가-힣]/.test(head)) {
        return { ico: head, txt: rest };
      }
    }
    return { ico: "📌", txt: s };
  }

  function decorateItem(el, colorIdx) {
    if (!el || el.hasAttribute("data-r3-plain") || el.querySelector(".r3-tile-ico")) return;   // data-r3-plain: 안내 글 속 링크는 타일로 만들지 않는다
    var parsed = splitIconLabel(el.textContent);
    var bg = PALETTE[colorIdx % PALETTE.length];
    el.setAttribute("data-r3-label", (parsed.ico + " " + parsed.txt).toLowerCase());
    el.textContent = "";
    var ico = document.createElement("span");
    ico.className = "r3-tile-ico";
    ico.style.background = bg;
    ico.setAttribute("aria-hidden", "true");
    ico.textContent = parsed.ico;
    var txt = document.createElement("span");
    txt.className = "r3-tile-txt";
    txt.textContent = parsed.txt;
    el.appendChild(ico);
    el.appendChild(txt);
  }

  function bindCategoryToggle(drawer, sec) {
    if (!sec) return;
    var grp = sec.querySelector(":scope > .r3-drawer__group");
    if (!grp) return;
    if (!grp.querySelector(".r3-grp-caret")) {
      var titleText = grp.textContent.trim();
      grp.textContent = "";
      var lbl = document.createElement("span");
      lbl.className = "r3-grp-title";
      lbl.textContent = titleText;
      var caret = document.createElement("span");
      caret.className = "r3-grp-caret";
      caret.setAttribute("aria-hidden", "true");
      caret.textContent = "▾";
      grp.appendChild(lbl);
      grp.appendChild(caret);
    }
    if (grp.dataset.r3AccBound === "1") return;
    grp.dataset.r3AccBound = "1";
    grp.setAttribute("role", "button");
    grp.setAttribute("tabindex", "0");
    grp.setAttribute("aria-expanded", sec.classList.contains("is-open") ? "true" : "false");
    function toggle() {
      var nextOpen = !sec.classList.contains("is-open");
      Array.prototype.forEach.call(drawer.querySelectorAll(".r3-drawer__section"), function (other) {
        var openThis = (other === sec) ? nextOpen : false;
        other.classList.toggle("is-open", openThis);
        var og = other.querySelector(":scope > .r3-drawer__group");
        if (og) og.setAttribute("aria-expanded", openThis ? "true" : "false");
      });
    }
    grp.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); toggle(); });
    grp.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); }
    });
  }

  function syncAccordionSections(drawer) {
    if (!drawer) return;
    Array.prototype.forEach.call(drawer.querySelectorAll(".r3-drawer__section"), function (sec) {
      bindCategoryToggle(drawer, sec);
    });
  }

  function hideMovedLogout(drawer) {
    if (!drawer || drawer.dataset.logoutOutside !== "1") return;
    Array.prototype.forEach.call(drawer.querySelectorAll('a[href="/rent3/?logout=1"]'), function (el) {
      el.setAttribute("data-r3-moved-out", "1");
    });
  }

  var fbScriptLoading = false;
  function openFeedbackModal() {
    if (global.R3Feedback && typeof global.R3Feedback.open === "function") {
      global.R3Feedback.open();
      return;
    }
    if (fbScriptLoading) return;
    fbScriptLoading = true;
    var sc = document.createElement("script");
    sc.src = "/shared/ui/r3_feedback.js?v=20261226b";
    sc.onload = function () {
      fbScriptLoading = false;
      if (global.R3Feedback && typeof global.R3Feedback.open === "function") {
        global.R3Feedback.open();
      }
    };
    sc.onerror = function () { fbScriptLoading = false; };
    document.head.appendChild(sc);
  }

  function ensureFeedbackMenuItem(drawer, emptyMsg) {
    if (!drawer || drawer.querySelector("#btnQuickFeedback")) return;
    var sec = document.createElement("div");
    sec.className = "r3-drawer__section";
    var grp = document.createElement("div");
    grp.className = "r3-drawer__group";
    grp.textContent = "소통 · 피드백";
    var grid = document.createElement("div");
    grid.className = "r3-drawer__grid";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "btnQuickFeedback";
    btn.className = "bass-btn r3-item";
    btn.textContent = "💡 댓글 · 개선 사항 접수";
    decorateItem(btn, 0);
    btn.addEventListener("click", function () { openFeedbackModal(); });
    grid.appendChild(btn);
    sec.appendChild(grp);
    sec.appendChild(grid);

    var acctSec = null;
    Array.prototype.forEach.call(drawer.querySelectorAll(".r3-drawer__section"), function (s) {
      var g = s.querySelector(".r3-drawer__group");
      var gtxt = g ? ((g.querySelector(".r3-grp-title") || g).textContent || "").trim() : "";
      if (gtxt === "계정") acctSec = s;
    });
    if (acctSec && acctSec.parentNode === drawer) drawer.insertBefore(sec, acctSec);
    else if (emptyMsg && emptyMsg.parentNode === drawer) drawer.insertBefore(sec, emptyMsg);
    else drawer.appendChild(sec);
  }

  function layoutGrid(drawer, head, searchWrap, emptyMsg) {
    if (!drawer) return;
    try { return layoutGridInner(drawer, head, searchWrap, emptyMsg); } finally { ensureFeedbackMenuItem(drawer, emptyMsg); hideMovedLogout(drawer); syncAccordionSections(drawer); }
  }

  function layoutGridInner(drawer, head, searchWrap, emptyMsg) {
    // 이미 section으로 묶여 있고 바깥에 새로 추가된 아이템이 없으면 각 아이템 아이콘만 확인한다
    var loose = Array.prototype.slice.call(drawer.children).filter(function (c) {
      return c !== head && c !== searchWrap && c !== emptyMsg && !c.classList.contains("r3-drawer__section");
    });

    if (loose.length) {
      var curSection = null;
      var curGrid = null;
      var colorIdx = 0;

      function ensureSection(titleEl) {
        curSection = document.createElement("div");
        curSection.className = "r3-drawer__section";
        if (titleEl) {
          curSection.appendChild(titleEl);
        } else {
          var defTitle = document.createElement("div");
          defTitle.className = "r3-drawer__group";
          defTitle.textContent = "주요 메뉴";
          curSection.appendChild(defTitle);
        }
        curGrid = document.createElement("div");
        curGrid.className = "r3-drawer__grid";
        curSection.appendChild(curGrid);
        drawer.insertBefore(curSection, emptyMsg);
      }

      loose.forEach(function (node) {
        if (node.classList.contains("r3-drawer__group")) {
          ensureSection(node);
        } else if (node.matches("a, button.r3-item, .tab-btn")) {
          if (!curGrid) ensureSection(null);
          decorateItem(node, colorIdx++);
          curGrid.appendChild(node);
        } else {
          if (!curSection) ensureSection(null);
          node.classList.add("r3-note");
          curSection.appendChild(node);
        }
      });
    } else {
      var tiles = drawer.querySelectorAll("a:not([data-r3-plain]), button.r3-item, .tab-btn");
      Array.prototype.forEach.call(tiles, function (el, i) { decorateItem(el, i); });
    }
  }

  function init() {
    var style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    var drawers = document.querySelectorAll("[data-r3-drawer]");
    if (!drawers.length) return;
    var drawer = drawers[0];
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-label", "전체 메뉴");

    var head = document.createElement("div");
    head.className = "r3-drawer__head";
    head.innerHTML = "<span>퀵 메뉴</span>";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "r3-drawer__close";
    closeBtn.setAttribute("aria-label", "메뉴 닫기");
    closeBtn.textContent = "✕";
    head.appendChild(closeBtn);
    drawer.insertBefore(head, drawer.firstChild);

    var searchInp = document.createElement("input");
    searchInp.type = "search";
    searchInp.className = "r3-menu-search";
    searchInp.placeholder = "🔍 기능 검색 (예: 계약, 세무, 등기부, 도어락, 정산)";
    searchInp.setAttribute("aria-label", "메뉴 기능 검색");
    drawer.insertBefore(searchInp, head.nextSibling);

    var emptyMsg = document.createElement("div");
    emptyMsg.className = "r3-menu-empty";
    emptyMsg.textContent = "검색어와 일치하는 메뉴가 없습니다.";
    drawer.appendChild(emptyMsg);

    var overlay = document.createElement("div");
    overlay.className = "r3-overlay";
    document.body.appendChild(overlay);

    function applyFilter() {
      var q = searchInp.value.trim().toLowerCase();
      var sections = drawer.querySelectorAll(".r3-drawer__section");
      var visibleTotal = 0;
      Array.prototype.forEach.call(sections, function (sec) {
        var tiles = sec.querySelectorAll("a:not([data-r3-plain]):not([data-r3-moved-out]), button.r3-item, .tab-btn");
        var secVisible = 0;
        Array.prototype.forEach.call(tiles, function (t) {
          var txt = (t.getAttribute("data-r3-label") || t.textContent || "").toLowerCase();
          var hit = !q || txt.indexOf(q) !== -1;
          t.style.display = hit ? "" : "none";
          if (hit) { secVisible++; visibleTotal++; }
        });
        sec.style.display = secVisible > 0 ? "" : "none";
        var openBySearch = !!q && secVisible > 0;
        sec.classList.toggle("is-open", openBySearch);
        var grp = sec.querySelector(":scope > .r3-drawer__group");
        if (grp) grp.setAttribute("aria-expanded", openBySearch ? "true" : "false");
      });
      emptyMsg.style.display = visibleTotal === 0 && q ? "block" : "none";
    }
    searchInp.addEventListener("input", applyFilter);

    layoutGrid(drawer, head, searchInp, emptyMsg);

    // 스마트폰 뒤로가기( < ): 서랍이 열려 있으면 페이지를 떠나지 않고 서랍만 닫는다(공용 R3Hist)
    function histSync(isOpen) { if (isOpen) R3H.open("drawer", function () { setOpen(false); }); else R3H.close("drawer"); }

    var activeTrigger = null;
    function positionPanel(btn) {
      var anchor = btn || activeTrigger || document.querySelector("[data-r3-burger]");
      if (!anchor) return;
      var rect = anchor.getBoundingClientRect();
      var vw = window.innerWidth || document.documentElement.clientWidth || 360;
      var vh = window.innerHeight || document.documentElement.clientHeight || 640;
      var panelW = Math.min(248, vw - 16);
      var top = Math.min(Math.max(Math.round(rect.bottom + 6), 8), Math.max(8, vh - 180));
      var left = Math.round(rect.left);
      if (left + panelW > vw - 8) left = Math.max(8, vw - panelW - 8);
      if (left < 8) left = 8;
      drawer.style.top = top + "px";
      drawer.style.left = left + "px";
      drawer.style.maxHeight = Math.max(180, vh - top - 12) + "px";
    }

    function setOpen(open, triggerBtn) {
      if (open) {
        if (triggerBtn) activeTrigger = triggerBtn;
        layoutGrid(drawer, head, searchInp, emptyMsg);
        searchInp.value = "";
        applyFilter();
        positionPanel(triggerBtn);
        drawer.scrollTop = 0;
      }
      drawer.classList.toggle("is-open", open);
      overlay.classList.toggle("is-open", open);
      histSync(open);
      document.querySelectorAll("[data-r3-burger]").forEach(function (b) {
        b.setAttribute("aria-expanded", open ? "true" : "false");
      });
    }
    window.addEventListener("resize", function () {
      if (drawer.classList.contains("is-open")) positionPanel(activeTrigger);
    });

    // 앱 코드에서 drawer.classList.remove("is-open") 을 직접 호출해도 overlay가 함께 닫히도록 동기화
    if (window.MutationObserver) {
      new MutationObserver(function () {
        var isOpen = drawer.classList.contains("is-open");
        overlay.classList.toggle("is-open", isOpen);
        histSync(isOpen);          // 앱 코드가 서랍을 직접 닫아도 기록을 맞춘다
      }).observe(drawer, { attributes: true, attributeFilter: ["class"] });
    }

    var QUICK_LABEL = '<span>퀵 메뉴</span><span class="r3-qm-caret" aria-hidden="true">▾</span>';
    document.querySelectorAll("[data-r3-burger]").forEach(function (b) {
      b.classList.add("r3-burger");
      var hdr = b.closest("header.bass-card");
      var row = hdr && hdr.querySelector(":scope > .bass-row");
      if (row) {                       // 앱 머리줄: 퀵 메뉴 텍스트 버튼을 제목 앞에 두고, 로그아웃은 오른쪽 끝으로 꺼낸다
        row.insertBefore(b, row.firstChild);
        row.style.cssText += ";justify-content:flex-start;flex-wrap:nowrap;align-items:center;gap:8px";
        Array.prototype.forEach.call(row.children, function (c) {
          if (c !== b && !c.classList.contains("r3-hdr-actions") && c.tagName === "DIV") {
            if (!c.textContent.trim() && !c.querySelector("h1,h2,h3,button,a,input,select,#bldgClock")) {
              c.style.display = "none";
            } else {
              c.style.flex = "1 1 auto";
              c.style.minWidth = "0";
            }
          }
        });
        b.classList.add("r3-burger--icon", "r3-burger--quick");
        b.innerHTML = QUICK_LABEL;
        b.setAttribute("aria-label", "퀵 메뉴 열기");
        if (!row.querySelector(".r3-hdr-logout")) {
          var actions = row.querySelector(".r3-hdr-actions");
          if (!actions) {
            actions = document.createElement("div");
            actions.className = "r3-hdr-actions";
            row.appendChild(actions);
          }
          var outLink = document.createElement("a");
          outLink.href = "/rent3/?logout=1";
          outLink.className = "r3-hdr-logout";
          outLink.setAttribute("aria-label", "로그아웃");
          outLink.textContent = "🚪 로그아웃";
          actions.appendChild(outLink);
          drawer.dataset.logoutOutside = "1";
          hideMovedLogout(drawer);
        }
      } else {
        b.innerHTML = QUICK_LABEL;
        b.setAttribute("aria-label", "퀵 메뉴 열기");
      }
      b.setAttribute("aria-haspopup", "menu");
      b.setAttribute("aria-expanded", "false");
      b.addEventListener("click", function () { setOpen(!drawer.classList.contains("is-open"), b); });
    });
    closeBtn.addEventListener("click", function () { setOpen(false); });
    overlay.addEventListener("click", function () { setOpen(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") setOpen(false); });
    drawer.addEventListener("click", function (e) {
      var link = e.target.closest("a[href]");
      if (link && (link.getAttribute("href") || "").charAt(0) !== "#" && (!link.target || link.target === "_self")) {
        // 페이지 이동 링크(로그아웃·포털 홈 등)는 history.back() 이 내비게이션을 취소하지 않도록 기록만 정리한다
        R3H.close("drawer", true);
        drawer.classList.remove("is-open");
        overlay.classList.remove("is-open");
        return;
      }
      if (e.target.closest("a, button.r3-item, .tab-btn")) setOpen(false);
    });
    window.Rent3Menu = { open: function () { setOpen(true); }, close: function () { setOpen(false); } };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
