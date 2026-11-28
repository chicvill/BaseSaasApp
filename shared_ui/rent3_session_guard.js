/* Rent3 앱용: 로그인이 없거나 만료·서버 재시작으로 토큰이 무효가 되면(401)
   장기 로그인 갱신 토큰(rent3_refresh_token)으로 조용히 재발급해 원래 요청을 자동 재시도한다.
   갱신 토큰이 없거나 만료·폐기된 경우에는 자동으로 로그아웃 처리한 뒤 포털 로그인 화면으로 보낸다.
   로그인·가입·비밀번호 재설정·갱신 요청의 401 은 건드리지 않는다. */
(function () {
  "use strict";
  if (window.__rent3GuardPatched) return;
  // Rent3: 오류·경고 알림은 자동으로 닫히지 않고 [확인]을 눌러야 닫힌다(bass.js).
  window.__rent3GuardPatched = true;
  var REFRESH_KEY = "rent3_refresh_token";
  var orig = window.fetch.bind(window);
  var redirecting = false;
  var refreshPromise = null;

  function isProtectedWorkspace(pathname) {
    var p = String(pathname || window.location.pathname || "");
    if (/\/(manual|verify|privacy|leaflet|lessor-intro|contest-plan)\.html$/i.test(p)) return false;
    if (p === "/rent3/pool.html") return true;
    return /^\/rent3_(lessor|tenant|admin|contract)(\/|$)/.test(p);
  }

  function isViaPinToken(tok) {
    try {
      if (!tok) return false;
      var p = JSON.parse(atob(String(tok).split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
      return p && p.m === "pin";
    } catch (e) {
      return false;
    }
  }

  function getDeviceId() {
    try {
      if (window.Bass && typeof window.Bass.deviceId === "function") return window.Bass.deviceId();
      return window.localStorage.getItem("r3_dev") || "";
    } catch (e) {
      return "";
    }
  }

  function withBearer(input, init, tok) {
    var nextInit = Object.assign({}, init || {}, { __r3Retried: true });
    var h = new Headers((init && init.headers) || (typeof input !== "string" && input && input.headers) || {});
    h.set("Authorization", "Bearer " + tok);
    nextInit.headers = h;
    return nextInit;
  }

  function refreshSession() {
    if (refreshPromise) return refreshPromise;
    var rt = "";
    try { rt = window.localStorage.getItem(REFRESH_KEY) || ""; } catch (e) { rt = ""; }
    if (!rt) return Promise.resolve({ ok: false, fatal: true });
    refreshPromise = orig("/api/rent3/pool/auth/refresh", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ refresh_token: rt, device_id: getDeviceId() }),
    })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (d) {
          if (r.ok && d && d.token) {
            try {
              window.localStorage.setItem("bass_token", d.token);
              if (d.user) window.localStorage.setItem("rent3_session", JSON.stringify(d.user));
              if (d.refresh_token) window.localStorage.setItem(REFRESH_KEY, d.refresh_token);
            } catch (e) { /* 저장소 쓰기 실패 무시 */ }
            return { ok: true, token: d.token };
          }
          return { ok: false, fatal: r.status >= 400 };
        });
      })
      .catch(function () {
        return { ok: false, fatal: false };
      })
      .then(function (out) {
        refreshPromise = null;
        return out;
      });
    return refreshPromise;
  }

  function expireAndRedirect(opts) {
    if (redirecting) return true;
    var pathname = window.location.pathname || "";
    var protectedPage = isProtectedWorkspace(pathname);
    var tok = "";
    var sess = "";
    var rt = "";
    try {
      tok = window.localStorage.getItem("bass_token") || "";
      sess = window.localStorage.getItem("rent3_session") || "";
      rt = window.localStorage.getItem(REFRESH_KEY) || "";
    } catch (e) { /* 저장소 읽기 실패 무시 */ }
    var hadLogin = Boolean(tok || sess || rt);

    // 공개 포털(/rent3/)에서는 저장된 로그인 흔적이 있을 때만 정리하고 페이지를 강제 이동하지 않는다
    if (!protectedPage && !hadLogin) return false;

    try {
      if (tok || rt) {
        var h = { "Content-Type": "application/json" };
        if (tok) h.Authorization = "Bearer " + tok;
        orig("/api/rent3/pool/auth/logout", {
          method: "POST",
          headers: h,
          body: JSON.stringify({ refresh_token: rt }),
          keepalive: true,
        }).catch(function () {});
      }
    } catch (e) { /* 서버 로그아웃 호출 실패 무시 */ }

    try {
      var sp = new URLSearchParams(window.location.search);
      if (pathname.indexOf("/rent3_contract") === 0 && sp.get("session")) {
        window.localStorage.setItem("rent3_pending_join", sp.get("session"));
      }
    } catch (e) { /* 무시 */ }

    try {
      window.localStorage.removeItem("bass_token");
      window.localStorage.removeItem("rent3_session");
      window.localStorage.removeItem(REFRESH_KEY);
    } catch (e) { /* 저장소 쓰기 실패 무시 */ }

    if (/[?&]qk=/.test(window.location.search)) {
      redirecting = true;
      window.location.reload();   // 스마트폰 바로가기로 연 화면: 포털로 보내지 않고 간편 비밀번호 화면을 다시 띄운다
      return true;
    }
    if (protectedPage) {
      redirecting = true;
      var qs = "logout=1&login=1" + (hadLogin && !(opts && opts.missing) ? "&expired=1" : "");
      window.location.replace("/rent3/?" + qs);
      return true;
    }
    return false;
  }

  // 보호된 앱 화면을 토큰 없이 처음 연 경우: 햄버거 메뉴에서 수동 로그아웃하지 않아도 즉시 자동 로그아웃 후 포털 로그인으로 이동
  (function guardInitialEntry() {
    try {
      if (!isProtectedWorkspace(window.location.pathname)) return;
      if (/[?&](qk|invite)=/.test(window.location.search)) return;
      var tok = window.localStorage.getItem("bass_token") || "";
      var rt = window.localStorage.getItem(REFRESH_KEY) || "";
      if (!tok && !rt) {
        expireAndRedirect({ missing: true });
      }
    } catch (e) { /* 무시 */ }
  })();

  window.fetch = function (input, init) {
    if (redirecting) return new Promise(function () {});
    var sentTok = "";
    try { sentTok = window.localStorage.getItem("bass_token") || ""; } catch (e) { sentTok = ""; }
    return orig(input, init).then(function (res) {
      try {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        var isRent3Api = url.indexOf("/api/rent3") !== -1;
        var isAuthCall = url.indexOf("/auth/") !== -1 || url.indexOf("/verify") !== -1;
        if (res.status === 403 && isRent3Api && window.R3 && window.R3.openModal) {
          res.clone().json().then(function (d) {
            if (d && /간편 비밀번호로 들어온/.test(d.message || "") && !document.getElementById("r3PinBlock")) {
              window.R3.openModal("🔐 비밀번호 로그인이 필요합니다",
                '<div id="r3PinBlock" style="font-size:14px;line-height:1.7;">' + String(d.message || "").replace(/[<>&]/g, "") +
                '<div style="margin-top:12px;"><a class="bass-btn bass-btn--primary" style="display:inline-block;min-height:44px;line-height:44px;padding:0 16px;" href="/rent3/?logout=1">아이디·비밀번호로 다시 로그인</a></div></div>');
            }
          }).catch(function () {});
        }
        if (res.status === 401 && isRent3Api && !isAuthCall) {
          if (redirecting) return new Promise(function () {});
          var alreadyRetried = Boolean(init && init.__r3Retried);
          if (!alreadyRetried && !isViaPinToken(sentTok)) {
            var curTok = window.localStorage.getItem("bass_token") || "";
            if (curTok && curTok !== sentTok) {
              return orig(input, withBearer(input, init, curTok));
            }
            if (window.localStorage.getItem(REFRESH_KEY)) {
              return refreshSession().then(function (rf) {
                if (rf && rf.ok && rf.token) {
                  return orig(input, withBearer(input, init, rf.token));
                }
                if (rf && rf.fatal && expireAndRedirect()) {
                  return new Promise(function () {});
                }
                return res;
              });
            }
          }
          if (expireAndRedirect()) {
            return new Promise(function () {});
          }
        }
      } catch (e) { /* 안내가 실패해도 원래 응답은 그대로 돌려준다 */ }
      return res;
    });
  };
})();
