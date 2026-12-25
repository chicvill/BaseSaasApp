/* r3_back.js — 안드로이드 뒤로가기( < ): 열린 창은 위에서부터 하나씩 닫고, 하위 화면은 이전 화면으로 돌아간다.
 * 창마다 코드를 넣지 않는다. 화면에 떠 있는 것(전체 화면 겹침·☰ 서랍)을 살펴 그 수만큼 방문 기록을 쌓아 둔다.
 * r3_modal.js · hamburger.js 보다 먼저 불러와야 한다(그쪽의 R3Hist 를 대신한다).
 */
(function (global) {
  "use strict";
  if (global.R3Back) return;
  var doc = global.document, hist = global.history;
  var path = [], goScreen = null;      // 거쳐 온 화면 이름(맨 앞이 첫 화면)
  var depth = 0, going = false, goingTimer = 0, leavingUntil = 0, timer = 0, seq = 0, opened = new WeakMap();
  var CLOSE_SEL = '.r3-modal__x, .rl-ctx-close, [data-close], [aria-label*="닫기"]';
  var CLOSE_TEXT = /^[✕×✖]?\s*(닫기|취소|나중에( 확인| 하기)?)?$/;

  function closeButton(el) {
    var b = el.querySelector(CLOSE_SEL);
    if (b) return b;
    var all = el.querySelectorAll("button");
    for (var i = 0; i < all.length; i++) {
      var t = (all[i].textContent || "").trim();
      if (t && !all[i].disabled && CLOSE_TEXT.test(t)) return all[i];
    }
    return null;
  }

  // 화면을 덮고 있고 닫을 방법이 있는 것만 '창'으로 센다(닫기가 없는 잠금 화면은 건드리지 않는다)
  function isWindow(el) {
    var c = el.classList;
    if (c.contains("r3-overlay") || c.contains("is-closing")) return false;
    if (c.contains("or-modal-backdrop") && !c.contains("is-open")) return false;
    var st = global.getComputedStyle(el);
    if (st.position !== "fixed" || st.display === "none" || st.visibility === "hidden" || st.pointerEvents === "none") return false;
    var r = el.getBoundingClientRect();
    if (r.width < global.innerWidth * 0.9 || r.height < global.innerHeight * 0.9) return false;
    var cn = typeof el.className === "string" ? el.className : "";
    return /backdrop/i.test(cn) || Boolean(closeButton(el));
  }

  function windows() {
    var list = [];
    Array.prototype.forEach.call(
      doc.querySelectorAll("body > *, .dlg-backdrop, .cm-backdrop, .or-modal-backdrop, .r3-lm-backdrop, .r3-drawer.is-open"),
      function (el) {
        var drawer = el.classList.contains("r3-drawer") && el.classList.contains("is-open");
        if (!drawer && !isWindow(el)) { opened.delete(el); return; }
        if (!opened.has(el)) opened.set(el, ++seq);
        list.push({ el: el, z: Number(global.getComputedStyle(el).zIndex) || 0, at: opened.get(el), drawer: drawer });
      });
    return list.sort(function (a, b) { return (a.z - b.z) || (a.at - b.at); });
  }

  function closeWindow(w) {
    var el = w.el;
    if (w.drawer) { el.classList.remove("is-open"); return; }
    if (el.querySelector(".r3-modal__pin.is-pinned")) return;      // 고정핀을 꽂은 창은 남긴다
    var b = closeButton(el);
    if (b) b.click(); else el.click();                             // 닫기 단추가 없으면 바깥(배경)을 누른 것과 같게
  }

  // 아래에서 위 순서: 하위 화면들 → 홈 단추가 있는 화면 → 떠 있는 창
  function layers() {
    var list = [];
    for (var i = 1; i < path.length; i++) list.push(function () { if (goScreen && path.length > 1) goScreen(path[path.length - 2]); });
    var home = doc.getElementById("btnBackHome");                   // 스마트 계약: 계약 화면 → 홈
    if (home && home.getClientRects().length) list.push(function () { home.click(); });
    windows().forEach(function (w) { list.push(function () { closeWindow(w); }); });
    return list;
  }

  function sync() {
    timer = 0;
    if (going || !doc.body) return;
    var want = layers().length;
    if (want > depth) {
      while (depth < want) { depth += 1; try { hist.pushState({ r3d: depth }, ""); } catch (e) { return; } }
    } else if (want < depth && Date.now() > leavingUntil) {        // 단추로 닫았으면 쌓아 둔 기록을 되돌린다
      var n = want - depth;
      depth = want; going = true;
      if (goingTimer) global.clearTimeout(goingTimer);
      // 브라우저 히스토리 경계·동시 이동 등으로 popstate 가 누락돼도 going 이 영구 고착되지 않게 복구한다
      goingTimer = global.setTimeout(function () { goingTimer = 0; going = false; }, 600);
      try { hist.go(n); } catch (e) { going = false; }
    }
  }
  function schedule() { if (!timer) timer = global.setTimeout(sync, 50); }
  function leaving() {
    leavingUntil = Date.now() + 2000;
    if (timer) { global.clearTimeout(timer); timer = 0; }
  }

  global.addEventListener("popstate", function (e) {
    if (goingTimer) { global.clearTimeout(goingTimer); goingTimer = 0; }
    if (going) { going = false; schedule(); return; }
    var to = (e.state && e.state.r3d) || 0;
    var list = layers();
    depth = to;
    for (var i = list.length - 1; i >= to; i--) {
      try { list[i](); } catch (err) { /* 하나가 실패해도 계속 */ }
    }
    schedule();
  });
  global.addEventListener("pagehide", leaving);
  global.addEventListener("beforeunload", leaving);

  // 다른 페이지로 가는 링크를 누른 직후에는 기록을 되돌리지 않는다(이동이 취소될 수 있다)
  doc.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
    if ((a.getAttribute("href") || "").charAt(0) !== "#") leaving();
  }, true);

  function watch() {
    new MutationObserver(schedule).observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    schedule();
  }
  if (doc.body) watch(); else doc.addEventListener("DOMContentLoaded", watch);

  global.R3Hist = {
    open: function () { schedule(); },
    close: function (id, skipBack) { if (skipBack) leaving(); schedule(); },
  };
  global.R3Back = {
    // 앱이 화면을 바꿀 때마다 부른다. home: 첫 화면 이름, go: 이전 화면으로 되돌리는 함수
    screen: function (name, home, go) {
      goScreen = go;
      if (!path.length) path = [home];
      var i = path.indexOf(name);
      if (i >= 0) path.length = i + 1; else path.push(name);
      schedule();
    },
    leaving: leaving,
  };
})(window);
