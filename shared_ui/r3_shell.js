/* r3_shell.js — Rent3 공용 화면 틀: 머리글 시계, ☰ 메뉴 구성.
 *
 * 브라우저에서 /shared/ui/r3_shell.js 로 불러온다(디스크 경로: shared_ui/r3_shell.js).
 * ☰ 메뉴 서랍 자체의 열고 닫기는 /rent3/hamburger.js 가 맡고, 이 파일은 서랍 안의 항목을 만든다.
 *
 *   R3Shell.renderMenu(서랍요소, 그룹목록)
 *     그룹: { title: "계약 · 매물", items: [ 항목, ... ] }   (title 이 없으면 제목 줄 없이 항목만)
 *     항목: { label, tab }      → 화면 전환 버튼(data-tab). 앱의 탭 클릭 처리에 맡긴다.
 *           { label, href }     → 링크
 *           { label, id }       → 단추(앱이 id 로 이벤트를 붙인다)
 *   R3Shell.startClock(제목요소, () => "건물이름[아이디]") → "🏢 이름 2026.11.10 17:05" 를 30초마다 갱신, 갱신 함수를 돌려준다
 *   R3Shell.menuTabs(그룹목록) → 메뉴에 있는 tab 이름 목록(테스트·점검용)
 *   R3Shell.isAdminSession() / isAdminProxy() / proxyBanner(라벨) → 관리인 대리 접속 중 위쪽 띠(보기 전용 안내 + 관리인 페이지로 돌아가기)
 *   R3Shell.openSupportChat() → '관리인과 채팅' 창(지원 채팅). R3Shell.watchSupport() → 안 읽은 글 수·관리인 접속 알림 확인
 *   R3Shell.openSupportSettings() → '관리인 원격 지원 허용 ON/OFF' 창 (임대인·임차인 앱 메뉴에서 연다). r3_modal.js 가 먼저 있어야 한다.
 *   R3Shell.openShortcutSettings() → '바로가기 · 간편 비밀번호' 창 (입주 임차인 앱 메뉴): PIN 정하기, 이 기기 바로가기 만들기, 기기별 해제.
 *   R3Shell.pinPending() → 주소에 qk(바로가기 키)가 있고 아직 로그인 전이거나, 주소에 invite(입주 안내 링크)가 있으면 true.
 *     이때 이 파일이 PIN 입력 화면 / 가입(비밀번호 정하기) 화면을 덮어 띄우므로 앱은 시작하지 않는다.
 *   R3Shell.installHelp() → '홈 화면에 추가' 안내 창(아이폰·안드로이드).
 */
(function (global) {
  "use strict";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function itemHtml(it) {
    if (it.tab) return '<button type="button" class="bass-btn tab-btn" data-tab="' + esc(it.tab) + '">' + esc(it.label) + "</button>";
    if (it.href) return '<a href="' + esc(it.href) + '">' + esc(it.label) + "</a>";
    return '<button type="button" class="bass-btn r3-item"' + (it.id ? ' id="' + esc(it.id) + '"' : "") + ">" + esc(it.label) + "</button>";
  }

  var styled = false;
  function ensureStyle() {
    if (styled) return;
    styled = true;
    var st = document.createElement("style");
    // 서랍 뒤 화면이 비쳐 글이 겹쳐 보이지 않도록 바탕을 꽉 채운다
    st.textContent = ".r3-drawer{background:#ffffff!important;color:#1e293b!important}" +
      "label:not(.check-row):has(>input[type=checkbox]),label:not(.check-row):has(>input[type=radio]){display:block;min-height:44px;padding:10px 0;line-height:1.4;cursor:pointer}" +
      "label>input[type=checkbox],label>input[type=radio]{vertical-align:middle;margin:0 8px 0 0}" +
      "input[type=checkbox],input[type=radio]{width:22px;height:22px;flex:none}";
    document.head.appendChild(st);
  }

  function renderMenu(drawer, groups) {
    if (!drawer) return;
    ensureStyle();
    var keep = { ".r3-drawer__head": 1, ".r3-menu-search": 1, ".r3-menu-empty": 1 };
    Array.prototype.slice.call(drawer.children).forEach(function (c) {
      if (!c.classList || (!c.classList.contains("r3-drawer__head") && !c.classList.contains("r3-menu-search") && !c.classList.contains("r3-menu-empty"))) {
        c.remove();
      }
    });
    void keep;
    var html = "";
    groups.forEach(function (g) {
      if (g.title) html += '<div class="r3-drawer__group"' + (g.more ? ' data-more="1"' : "") + ">" + esc(g.title) + "</div>";   // more: 처음엔 접어 두는 그룹(검색하면 펼쳐진다)
      g.items.forEach(function (it) { html += itemHtml(it); });
    });
    // 서랍 맨 아래: 어느 앱에서나 포털 홈으로 가거나 로그아웃할 수 있게 한다(공유 휴대폰에서 꼭 필요)
    html += '<div class="r3-drawer__group">계정</div><a href="/rent3/?home=1">🌐 포털 홈</a><a href="/rent3/?logout=1">🚪 로그아웃</a>';
    var emptyEl = drawer.querySelector(".r3-menu-empty");
    if (emptyEl) emptyEl.insertAdjacentHTML("beforebegin", html);
    else drawer.insertAdjacentHTML("beforeend", html);
  }

  function menuTabs(groups) {
    var out = [];
    groups.forEach(function (g) { g.items.forEach(function (it) { if (it.tab) out.push(it.tab); }); });
    return out;
  }

  function startClock(el, nameFn, timeEl) {   // timeEl 를 주면 날짜·시각은 그 요소(예: 알림 단추 위)에 따로 쓰고 제목에는 이름만 둔다
    function tick() {
      var n = new Date();
      var p = function (v) { return String(v).padStart(2, "0"); };
      var t = n.getFullYear() + "." + p(n.getMonth() + 1) + "." + p(n.getDate()) + " " + p(n.getHours()) + ":" + p(n.getMinutes());
      var name = nameFn();
      // 건물 이름은 한 줄(크게), 날짜·시각은 그 아래 작게 — 좁은 화면에서 제목이 두 줄로 갈라지지 않게
      if (timeEl) { timeEl.textContent = t; if (el && name) el.innerHTML = '<span style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">🏢 ' + esc(name) + '</span>'; return; }
      if (el && name) el.innerHTML = '<span style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">🏢 ' + esc(name) + '</span>' +
        '<small style="display:block;font-size:14px;font-weight:500;opacity:.7;letter-spacing:0;">' + t + "</small>";
    }
    setInterval(tick, 30000);
    return tick;
  }

  var CONSENT_API = "/api/rent3/pool/auth/consents";

  function authHeaders(json) {
    var h = { Authorization: "Bearer " + (global.Bass ? global.Bass.token() : "") };
    if (json) h["Content-Type"] = "application/json";
    return h;
  }

  function notify(level, msg) {
    if (global.Bass && global.Bass.updateAppAlert) global.Bass.updateAppAlert(level, msg);
  }

  function openSupportSettings() {
    fetch(CONSENT_API, { headers: authHeaders(false) })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (!res.ok) { notify("error", res.d.message || res.d.detail || "상태를 불러오지 못했습니다."); return; }
        var d = res.d;
        if (d.applicable === false) { notify("warning", d.message || "해당하지 않습니다."); return; }
        function render() {
          var on = Boolean(d.support_access);
          var body = global.R3.openModal("🛡️ 관리인 원격 지원 허용",
            '<p style="font-size:14px;line-height:1.7;margin:0 0 8px;">사용 중 도움이 필요해 관리인에게 요청하면, 허용한 경우에 한해 관리인이 <strong>내 화면을 보기만</strong> 하며 도와드립니다.</p>' +
            '<ul style="font-size:13px;line-height:1.7;margin:0 0 10px;padding-left:18px;">' +
            "<li>본인인증·동의·서명을 대신하지 않고, 수납·계약 같은 금전·계약 기록은 고치지 않습니다.</li>" +
            "<li>접속할 때마다 기록이 남고, 접속 중이면 화면에 알려 드립니다.</li>" +
            "<li>언제든 여기서 끌 수 있습니다.</li></ul>" +
            '<div style="font-size:15px;margin-bottom:10px;">현재: <strong style="color:' + (on ? "var(--ok,#16a34a)" : "var(--err,#dc2626)") + ';">' + (on ? "허용 중 (ON)" : "허용 안 함 (OFF)") + "</strong></div>" +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
            '<button type="button" id="r3SupOn" class="bass-btn ' + (on ? "bass-btn--primary" : "") + '">허용 ON</button>' +
            '<button type="button" id="r3SupOff" class="bass-btn ' + (on ? "" : "bass-btn--primary") + '">허용 안 함 OFF</button></div>' +
            '<p style="font-size:12px;margin:10px 0 0;"><a href="/rent3/privacy.html" target="_blank" rel="noopener">개인정보 처리방침 보기</a></p>');
          function set(allow) {
            fetch(CONSENT_API + "/support", { method: "POST", headers: authHeaders(true), body: JSON.stringify({ allow: allow }) })
              .then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); })
              .then(function (r2) {
                if (!r2.ok) { notify("error", r2.x.message || r2.x.detail || "바꾸지 못했습니다."); return; }
                d = r2.x;
                notify("success", d.message);
                render();
              });
          }
          body.querySelector("#r3SupOn").addEventListener("click", function () { set(true); });
          body.querySelector("#r3SupOff").addEventListener("click", function () { set(false); });
        }
        render();
      });
  }


  // ── 스마트폰 바로가기 + 간편 비밀번호(PIN) ──
  var SHORTCUT_API = "/api/rent3/pool/shortcut";
  var urlParams = new URLSearchParams(global.location.search);
  var QK = urlParams.get("qk") || "";

  function readJson(key) { try { return JSON.parse(global.localStorage.getItem(key) || "null"); } catch (e) { return null; } }
  function tokenAlive(tok) {
    try {
      var p = JSON.parse(atob(String(tok).split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
      return p.exp * 1000 > Date.now() + 30000;
    } catch (e) { return false; }
  }
  var LESSOR_PAGE = global.location.pathname.indexOf("/rent3_lessor/") === 0;
  function skipPinOnce() { try { return global.sessionStorage.getItem("r3_pin_skip") === "1"; } catch (e) { return false; } }
  function needsPin() {
    if (!QK) return false;
    var tok = global.localStorage.getItem("bass_token") || "";
    if (LESSOR_PAGE) {
      // 임대인: 바로가기(홈 화면 아이콘)로 열면 비밀번호 로그인이 남아 있어도 항상 간편 비밀번호부터 묻는다(PIN 우선).
      // 이 탭에서 방금 바로가기를 만든 경우(skipPinOnce)와 이미 PIN 으로 들어온 유효한 토큰일 때만 건너뛴다.
      return !(skipPinOnce() || (tok && tokenAlive(tok) && isViaPin()));
    }
    var sess = readJson("rent3_session");
    var tid = urlParams.get("tenant") || "";
    var same = sess && sess.role === "tenant" && (!tid || sess.tenant_id === tid || sess.id === tid);
    return !(tok && tokenAlive(tok) && same);
  }
  var INVITE = urlParams.get("invite") || "";
  var _rawNextSess = urlParams.get("next_session") || "";
  var NEXT_SESSION = /^[A-Za-z0-9_-]{3,80}$/.test(_rawNextSess) ? _rawNextSess : "";
  var PIN_PENDING = needsPin() || Boolean(INVITE);
  function pinPending() { return PIN_PENDING; }

  // 바로가기로 열린 화면: 홈 화면 이름·아이콘·매니페스트를 이 기기 것으로 맞춘다
  function applyShortcutHead(qk, label) {
    function link(rel, href, extra) {
      var el = document.querySelector('link[rel="' + rel + '"]');
      if (!el) { el = document.createElement("link"); el.rel = rel; document.head.appendChild(el); }
      el.href = href;
      if (extra) el.setAttribute("sizes", extra);
    }
    link("manifest", SHORTCUT_API + "/manifest.json?qk=" + encodeURIComponent(qk));
    link("apple-touch-icon", "/rent3_tenant/icons/apple-touch-icon.png?v=1", "180x180");
    function meta(name, val) {
      var el = document.querySelector('meta[name="' + name + '"]');
      if (!el) { el = document.createElement("meta"); el.name = name; document.head.appendChild(el); }
      el.content = val;
    }
    meta("apple-mobile-web-app-capable", "yes");
    meta("mobile-web-app-capable", "yes");
    meta("theme-color", "#2563eb");
    if (label) { meta("apple-mobile-web-app-title", label); document.title = label; }
  }

  function showPinGate() {
    var ov = document.createElement("div");
    ov.id = "r3PinGate";
    ov.style.cssText = "position:fixed;inset:0;z-index:99999;background:#fff;color:#111;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;font-family:inherit;";
    ov.innerHTML =
      '<div style="font-size:40px;line-height:1;">🏠</div>' +
      '<div id="r3PinWho" style="font-size:17px;font-weight:700;margin:10px 0 2px;text-align:center;">확인하는 중…</div>' +
      '<div style="font-size:13px;color:#555;margin-bottom:14px;">간편 비밀번호 4자리를 눌러 주세요</div>' +
      '<div id="r3PinDots" style="display:flex;gap:14px;margin-bottom:10px;"></div>' +
      '<div id="r3PinMsg" style="min-height:36px;font-size:13px;color:#dc2626;text-align:center;max-width:300px;"></div>' +
      '<div id="r3PinPad" style="display:grid;grid-template-columns:repeat(3,72px);gap:12px;margin-top:6px;"></div>' +
      '<a href="/rent3/?login=1" style="margin-top:10px;padding:12px 18px;font-size:14px;color:#2563eb;display:inline-block;">아이디·비밀번호로 로그인</a>';
    document.body.appendChild(ov);
    var dots = ov.querySelector("#r3PinDots"), msg = ov.querySelector("#r3PinMsg"), pad = ov.querySelector("#r3PinPad");
    var pin = "", busy = false, dead = false;
    function drawDots() {
      dots.innerHTML = [0, 1, 2, 3].map(function (i) {
        return '<span style="width:14px;height:14px;border-radius:50%;border:2px solid #2563eb;background:' + (i < pin.length ? "#2563eb" : "transparent") + ';display:inline-block;"></span>';
      }).join("");
    }
    var keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
    pad.innerHTML = keys.map(function (k) {
      return k === "" ? "<span></span>" : '<button type="button" data-k="' + k + '" style="height:60px;border-radius:30px;border:1px solid #d1d5db;background:#f3f4f6;font-size:22px;color:#111;">' + k + "</button>";
    }).join("");
    function lock(text) { dead = true; msg.textContent = text; pad.style.opacity = "0.35"; }
    function submit() {
      busy = true;
      fetch("/api/rent3/pool/auth/pin-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ qk: QK, pin: pin }) })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (res.ok && res.d.token) {
            global.localStorage.setItem("bass_token", res.d.token);
            global.localStorage.setItem("rent3_session", JSON.stringify(res.d.user));
            global.location.reload();
            return;
          }
          var text = (res.d.message || res.d.detail || "로그인하지 못했습니다.") + (res.d.hint ? " " + res.d.hint : "");
          pin = ""; drawDots(); busy = false;
          if (/잠겼|해제|등록되지|입주 중인|동의/.test(text)) lock(text); else msg.textContent = text;
        })
        .catch(function () { pin = ""; drawDots(); busy = false; msg.textContent = "서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요."; });
    }
    pad.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-k]");
      if (!b || busy || dead) return;
      msg.textContent = "";
      if (b.dataset.k === "⌫") pin = pin.slice(0, -1);
      else if (pin.length < 4) pin += b.dataset.k;
      drawDots();
      if (pin.length === 4) submit();
    });
    drawDots();
    fetch(SHORTCUT_API + "/identify?qk=" + encodeURIComponent(QK))
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        var who = ov.querySelector("#r3PinWho");
        if (!res.ok) { who.textContent = "바로가기를 쓸 수 없습니다"; lock(res.d.message || res.d.detail || "등록되지 않았거나 해제된 바로가기입니다."); return; }
        var d = res.d;
        who.textContent = ((d.building_name ? d.building_name + " " : "") + (d.room_no ? d.room_no + "호 · " : "") + d.masked_name + "님").trim();
        applyShortcutHead(QK, d.kind === "lessor" ? "집주인 바로가기" : ((d.building_name || "내 집") + " " + d.room_no + "호").trim());
        if (d.kind === "lessor") ov.firstChild.textContent = "🏢";
        if (!d.eligible) lock(d.kind === "lessor" ? "지금은 임대인 바로가기를 쓸 수 없습니다. 아이디·비밀번호로 로그인해 주세요." : "현재 입주 중인 계정이 아니어서 바로가기를 쓸 수 없습니다.");
        else if (d.locked) lock("간편 비밀번호를 5번 틀려 잠겼습니다. 아이디·비밀번호로 한 번 로그인하면 다시 쓸 수 있습니다.");
        else if (!d.has_pin) lock("간편 비밀번호가 설정되어 있지 않습니다. 아이디·비밀번호로 로그인해 주세요.");
      })
      .catch(function () { msg.textContent = "서버에 연결하지 못했습니다."; });
  }
  function showInviteSetup() {
    var ov = document.createElement("div");
    ov.id = "r3InviteSetup";
    ov.style.cssText = "position:fixed;inset:0;z-index:99999;background:linear-gradient(180deg,#eff6ff 0%,#f8fafc 45%,#ffffff 100%);color:#0f172a;overflow-y:auto;padding:24px 16px;font-family:inherit;";
    var inp = "width:100%;box-sizing:border-box;height:44px;font-size:15px;padding:8px 12px;border:1px solid #cbd5e1;border-radius:10px;margin:4px 0 10px;color:#0f172a;background:#fff;";
    ov.innerHTML = '<div style="max-width:380px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:18px;padding:22px 18px;box-shadow:0 10px 28px rgba(15,23,42,.08);">' +
      '<div style="text-align:center;margin-bottom:14px;">' +
        '<div style="display:inline-block;padding:4px 10px;border-radius:999px;background:#eff6ff;color:#1d4ed8;font-size:12px;font-weight:800;margin-bottom:8px;">🏠 관리실 공식 입주자 안내</div>' +
        '<div id="r3InvWho" style="font-size:18px;font-weight:800;color:#0f172a;">확인하는 중…</div>' +
        '<div id="r3InvLead" style="font-size:13px;color:#64748b;margin-top:4px;line-height:1.5;">1단계 · 간단한 본인 확인 후 바로 시작합니다</div>' +
      '</div>' +
      '<div id="r3InvBenefitBox" hidden style="margin:0 0 14px;padding:11px 13px;border-radius:12px;background:#eff6ff;border:1.5px solid #bfdbfe;font-size:12.5px;line-height:1.65;color:#1e3a8a;"></div>' +
      '<div id="r3InvId" hidden>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">' +
        '<div><label style="font-size:12.5px;font-weight:700;color:#334155;">호실</label><input id="r3IdRoom" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 701" style="' + inp + '"></div>' +
        '<div><label style="font-size:12.5px;font-weight:700;color:#334155;">본인 이름</label><input id="r3IdName" type="text" autocomplete="off" placeholder="홍길동" style="' + inp + '"></div>' +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">' +
        '<div><label style="font-size:12.5px;font-weight:700;color:#334155;">휴대폰 번호</label><input id="r3IdPhone" type="tel" inputmode="tel" autocomplete="off" placeholder="010-0000-0000" style="' + inp + '"></div>' +
        '<div><label style="font-size:12.5px;font-weight:700;color:#334155;">임대인 이름</label><input id="r3IdLessor" type="text" autocomplete="off" placeholder="계약서 기준" style="' + inp + '"></div>' +
      '</div>' +
      '<div id="r3IdMsg" style="min-height:18px;font-size:13px;color:#dc2626;margin-bottom:8px;"></div>' +
      '<button id="r3IdGo" type="button" style="width:100%;height:48px;font-size:16px;font-weight:800;border:0;border-radius:12px;background:#2563eb;color:#fff;cursor:pointer;">다음 (본인 확인)</button>' +
      '</div>' +
      '<div id="r3InvForm" hidden>' +
      '<label style="font-size:13px;font-weight:700;color:#334155;">비밀번호 <span style="font-weight:400;color:#64748b;">(영문+숫자 8자 이상)</span></label><input id="r3InvPw" type="password" autocomplete="new-password" style="' + inp + '">' +
      '<label style="font-size:13px;font-weight:700;color:#334155;">비밀번호 확인</label><input id="r3InvPw2" type="password" autocomplete="new-password" style="' + inp + '">' +
      '<div id="r3InvPinBox" style="padding:10px 12px;border-radius:12px;background:#f8fafc;border:1px solid #cbd5e1;margin:4px 0 10px;">' +
      '<label style="font-size:13px;font-weight:700;color:#1e3a8a;display:block;margin-bottom:4px;">🔢 간편 비밀번호 4자리 <span style="font-weight:400;color:#64748b;">(앱 실행용 · 선택)</span></label>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">' +
        '<input id="r3InvPin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="숫자 4자리" style="' + inp + 'margin:0;">' +
        '<input id="r3InvPin2" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="한 번 더 입력" style="' + inp + 'margin:0;">' +
      '</div></div>' +
      '<label style="display:flex;gap:8px;align-items:center;font-size:13px;line-height:1.45;margin:6px 0 10px;min-height:44px;cursor:pointer;"><input id="r3InvAgree" type="checkbox" style="width:20px;height:20px;flex:none;margin:0;"><span>개인정보 수집·이용에 동의합니다 <a href="/rent3/privacy.html" target="_blank" rel="noopener" style="color:#2563eb;">(보기)</a></span></label>' +
      '<div id="r3InvMsg" style="min-height:18px;font-size:13px;color:#dc2626;margin-bottom:8px;"></div>' +
      '<button id="r3InvGo" type="button" style="width:100%;height:48px;font-size:16px;font-weight:800;border:0;border-radius:12px;background:#2563eb;color:#fff;cursor:pointer;">시작하기</button>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:12px;border-top:1px solid #f1f5f9;font-size:13px;">' +
        '<a href="/rent3/?login=1" style="color:#475569;text-decoration:none;padding:6px 4px;">이미 계정이 있어요 (로그인)</a>' +
        '<a href="tel:01032693343" style="color:#2563eb;font-weight:700;text-decoration:none;padding:6px 4px;">📞 전화 문의</a>' +
      '</div></div>';
    document.body.appendChild(ov);
    var $ = function (id) { return ov.querySelector("#" + id); };
    var msg = $("r3InvMsg");
    fetch(SHORTCUT_API.replace("/shortcut", "/invite") + "/identify?token=" + encodeURIComponent(INVITE))
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (!res.ok) { $("r3InvWho").textContent = "사용할 수 없는 안내 링크입니다"; msg.textContent = ""; var m = document.createElement("div"); m.style.cssText = "font-size:13px;color:#dc2626;text-align:center;"; m.textContent = (res.d.message || "") + " " + (res.d.hint || ""); $("r3InvWho").after(m); return; }
        var d = res.d;
        $("r3InvWho").textContent = ((d.building_name ? d.building_name + " " : "") + d.room_no + "호 · " + d.masked_name + "님").trim();
        $("r3InvId").hidden = false;     // 1단계: 본인 확인(호실·건물명은 일부러 채워 주지 않는다 — 아는 사람만 통과)
        if (d.kind === "lessor") {
          $("r3InvWho").textContent = "🏢 임대인 비밀번호 설정 안내";
          var rLbl = $("r3IdRoom").previousElementSibling, lLbl = $("r3IdLessor").previousElementSibling;
          if (rLbl) rLbl.innerHTML = '건물명 <span style="font-weight:400;color:#666;">(예: 시크빌)</span>';
          $("r3IdRoom").setAttribute("inputmode", "text");
          var pinBox = $("r3InvPinBox"); if (pinBox) pinBox.hidden = true;   // 임대인 간편 비밀번호는 아직 쓰지 않는다(서버가 무시)
          if (lLbl) lLbl.innerHTML = '사업자등록번호 또는 계좌번호 <span style="font-weight:400;color:#666;">(끝 4자리 이상)</span>';
        } else {
          $("r3InvWho").textContent = ((d.building_name ? d.building_name + " " : "") + "입주 안내").trim();
          var bBox = $("r3InvBenefitBox");
          if (bBox) {
            var bPrefix = d.building_name ? esc(d.building_name) + " " : "";
            bBox.innerHTML =
              (NEXT_SESSION ? '<div style="display:inline-block;padding:3px 8px;border-radius:999px;background:#dbeafe;color:#1d4ed8;font-size:11.5px;font-weight:800;margin-bottom:6px;">🤝 연장 재계약 안내 · 회원가입 완료 즉시 연장 계약방으로 이동합니다</div><br>' : "") +
              '<div style="font-weight:800;font-size:13px;margin-bottom:4px;">✨ ' + bPrefix + '입주 회원 특혜</div>' +
              '• 🔁 <strong>비대면 연장 · 재계약 (법정 5% 상한 보호)</strong> 및 전자계약서 즉시 발급<br>' +
              '• 📄 <strong>계약서 · 영수증 PDF 영구 보관</strong> 및 연말정산 납부확인서 원클릭 발급<br>' +
              '• 💰 <strong>월세 · 관리비 수납 실시간 확인</strong> 및 임대인 1:1 채팅 · A/S';
            bBox.hidden = false;
          }
          if (NEXT_SESSION) {
            $("r3InvLead").textContent = "1단계 · 본인 확인 후 비밀번호를 설정하면 바로 연장 계약방으로 이동합니다";
            $("r3InvGo").textContent = "회원가입 완료 · 연장 계약 진행 →";
          }
        }
      })
      .catch(function () { $("r3InvWho").textContent = "서버에 연결하지 못했습니다"; });
    var ident = null;
    $("r3IdGo").addEventListener("click", function () {
      var idMsg = $("r3IdMsg"), btn = this;
      var v = { room_no: $("r3IdRoom").value.trim(), name: $("r3IdName").value.trim(), phone: $("r3IdPhone").value.trim(), lessor_name: $("r3IdLessor").value.trim() };
      idMsg.textContent = "";
      if (!v.room_no || !v.name || !v.phone || !v.lessor_name) { idMsg.textContent = "4칸을 모두 입력해 주세요."; return; }
      btn.disabled = true;
      fetch("/api/rent3/pool/invite/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.assign({ token: INVITE }, v)) })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          btn.disabled = false;
          if (!res.ok || !res.d.verified) { idMsg.textContent = (res.d.message || res.d.detail || "본인 확인에 실패했습니다.") + (res.d.hint ? " " + res.d.hint : ""); return; }
          ident = v;
          $("r3InvId").hidden = true; $("r3InvForm").hidden = false;
          $("r3InvWho").textContent = "✅ 본인 확인 완료";
          $("r3InvLead").textContent = "비밀번호를 정하면 바로 시작합니다.";
        })
        .catch(function () { btn.disabled = false; idMsg.textContent = "서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요."; });
    });
    $("r3InvGo").addEventListener("click", function () {
      var pw = $("r3InvPw").value, pin = $("r3InvPin").value.trim(), pin2 = ($("r3InvPin2") ? $("r3InvPin2").value.trim() : "");
      msg.textContent = "";
      if (pw !== $("r3InvPw2").value) { msg.textContent = "비밀번호가 서로 다릅니다."; return; }
      if (pin && !/^\d{4}$/.test(pin)) { msg.textContent = "간편 비밀번호는 숫자 4자리입니다."; return; }
      if (pin && pin2 && pin !== pin2) { msg.textContent = "4자리 간편 비밀번호가 서로 다릅니다."; return; }
      if (pin && $("r3InvPin2") && !$("r3InvPinBox").hidden && pin !== pin2) { msg.textContent = "4자리 간편 비밀번호를 한 번 더 입력해 주세요."; return; }
      if (!$("r3InvAgree").checked) { msg.textContent = "개인정보 수집·이용에 동의해 주세요."; return; }
      var btn = this; btn.disabled = true;
      fetch("/api/rent3/pool/auth/invite-accept", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ token: INVITE, password: pw, pin: pin, agree_privacy: true, device_id: (global.Bass && global.Bass.deviceId) ? global.Bass.deviceId() : "" }, ident || {})) })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          btn.disabled = false;
          if (!res.ok || !res.d.token) { msg.textContent = (res.d.message || res.d.detail || "가입하지 못했습니다.") + (res.d.hint ? " " + res.d.hint : ""); return; }
          global.localStorage.setItem("bass_token", res.d.token);
          global.localStorage.setItem("rent3_session", JSON.stringify(res.d.user));
          if (res.d.refresh_token) global.localStorage.setItem("rent3_refresh_token", res.d.refresh_token);
          if (NEXT_SESSION) {
            global.location.replace("/rent3_contract/?session=" + encodeURIComponent(NEXT_SESSION) + "&role=tenant&chat=1");
            return;
          }
          global.location.replace(res.d.start_url || res.d.redirect_url);
        })
        .catch(function () { btn.disabled = false; msg.textContent = "서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요."; });
    });
  }

  function isViaPin() {
    try { var tok = global.localStorage.getItem("bass_token") || ""; return JSON.parse(atob(tok.split(".")[0].replace(/-/g, "+").replace(/_/g, "/"))).m === "pin"; } catch (e) { return false; }
  }

  function isInAppBrowser(ua) {
    return /KAKAOTALK|NAVER|Line\/|Instagram|FBAN|FBAV|DaumApps/i.test(ua || "");
  }

  function inAppGuideHtml(ua) {
    var ios = /iPhone|iPad|iPod/.test(ua || "");
    var href = global.location ? global.location.href : "";
    var isKakao = /KAKAOTALK/i.test(ua || "");
    var appName = isKakao ? "카카오톡" : (/NAVER/i.test(ua || "") ? "네이버" : "인앱");
    var chromeIntent = "";
    if (!ios && href.indexOf("https://") === 0) {
      chromeIntent = "intent://" + href.slice(8) + "#Intent;scheme=https;package=com.android.chrome;end";
    }
    return '<div style="padding:12px;border-radius:12px;background:#fffbeb;border:1.5px solid #fbbf24;color:#92400e;margin-bottom:12px;font-size:13px;line-height:1.65;">' +
      '<div style="font-weight:800;font-size:13.5px;margin-bottom:6px;">⚠️ ' + appName + ' 내장 브라우저에서는 앱 설치가 제한됩니다</div>' +
      (ios
        ? '<div>화면 아래 <strong>공유(□↑) 또는 점 3개(⋮) → Safari로 열기</strong>를 누른 뒤 설치해 주세요.</div>' +
          '<button type="button" data-r3-copy-url class="bass-btn bass-btn--sm" style="margin-top:8px;width:100%;min-height:44px;font-weight:700;">📋 현재 주소 복사해서 Safari에 붙여넣기</button>'
        : '<div><strong>Chrome(크롬)</strong>으로 열면 버튼 1번으로 바로 앱을 설치할 수 있습니다.</div>' +
          (chromeIntent
            ? '<a href="' + esc(chromeIntent) + '" class="bass-btn bass-btn--primary" style="display:flex;align-items:center;justify-content:center;margin-top:8px;width:100%;min-height:44px;font-weight:800;text-decoration:none;box-sizing:border-box;">🌐 Chrome 브라우저로 바로 열기</a>'
            : "") +
          '<div style="font-size:12px;color:#78350f;margin-top:6px;">자동으로 안 열리면 오른쪽 아래(또는 위) <strong>⋮ → 다른 브라우저로 열기</strong>를 눌러 주세요.</div>') +
      "</div>";
  }

  function installHelp() {
    var ua = global.navigator.userAgent || "";
    var ios = /iPhone|iPad|iPod/.test(ua);
    var inApp = isInAppBrowser(ua);
    var standalone = false;
    try {
      standalone = Boolean(
        (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) ||
        global.navigator.standalone === true
      );
    } catch (_) { standalone = false; }
    if (QK) applyShortcutHead(QK, "");
    var canOneTap = !standalone && !inApp && Boolean(installPrompt || (global.R3PWA && global.R3PWA.canInstall && global.R3PWA.canInstall()));
    var body = global.R3.openModal("📲 내 집 앱 설치 · 홈 화면에 추가",
      '<div style="font-size:14px;line-height:1.75;">' +
      (inApp ? inAppGuideHtml(ua) : "") +
      (standalone
        ? '<div style="padding:10px 12px;border-radius:10px;background:#ecfdf5;border:1px solid #86efac;color:#065f46;font-weight:700;margin-bottom:10px;">✅ 이미 앱 모드로 실행 중입니다.</div>'
        : '<div id="r3WelcomeInstallWrap" style="' + (canOneTap ? "" : "display:none;") + 'padding:12px;border-radius:12px;background:#eff6ff;border:1.5px solid #93c5fd;margin-bottom:12px;">' +
            '<div style="font-size:13.5px;font-weight:800;color:#1e3a8a;margin-bottom:8px;">📲 버튼 한 번으로 내 휴대폰에 앱을 설치할 수 있습니다</div>' +
            '<button type="button" id="r3WelcomeInstallBtn" class="bass-btn bass-btn--primary" style="width:100%;min-height:48px;font-size:15px;font-weight:800;">📲 지금 바로 내 집 앱 설치하기</button>' +
          '</div>') +
      '<div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:10px;">' +
      (ios ? "<strong>아이폰</strong>: Safari 아래 <strong>공유(□↑) → 홈 화면에 추가</strong>를 누르세요."
           : "<strong>안드로이드</strong>: 위 설치 버튼이 보이지 않으면 브라우저 메뉴(⋮) → <strong>홈 화면에 추가</strong>(또는 앱 설치)를 누르세요.") +
      "</div>" +
      "추가한 앱 아이콘을 누르면 <strong>간편 비밀번호 4자리</strong>만으로 월세 납부 내역 확인 · 임대인 채팅 · 재계약 안내를 바로 이용할 수 있습니다." +
      '<div style="margin-top:12px;"><a href="tel:01032693343" class="bass-btn" style="display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;font-weight:700;text-decoration:none;box-sizing:border-box;">📞 설치 · 이용 전화 문의 (010-3269-3343)</a></div></div>');

    var copyBtn = body && body.querySelector("[data-r3-copy-url]");
    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var u = global.location ? global.location.href : "";
        if (global.navigator.clipboard && global.navigator.clipboard.writeText) {
          global.navigator.clipboard.writeText(u).then(function () { notify("success", "주소를 복사했습니다. Safari 주소창에 붙여넣어 주세요."); }).catch(function () {});
        }
      });
    }

    function bindOneTap() {
      var btn = body && body.querySelector("#r3WelcomeInstallBtn");
      var wrap = body && body.querySelector("#r3WelcomeInstallWrap");
      if (!btn || btn.dataset.bound) return;
      if (wrap) wrap.style.display = "block";
      btn.dataset.bound = "1";
      btn.addEventListener("click", function () {
        if (installPrompt) {
          var ev = installPrompt;
          installPrompt = null;
          ev.prompt();
          if (ev.userChoice) {
            ev.userChoice.then(function (ch) {
              if (ch && ch.outcome === "accepted") {
                notify("success", "내 집 앱이 홈 화면에 설치되었습니다!");
                if (global.R3 && global.R3.closeModal) global.R3.closeModal();
              }
            }).catch(function () {});
          }
        } else if (global.R3PWA && global.R3PWA.promptInstall) {
          global.R3PWA.promptInstall().then(function (ch) {
            if (ch && ch.outcome === "accepted") {
              notify("success", "내 집 앱이 홈 화면에 설치되었습니다!");
              if (global.R3 && global.R3.closeModal) global.R3.closeModal();
            }
          });
        }
      });
    }
    if (canOneTap) bindOneTap();
    global.addEventListener("beforeinstallprompt", function onLatePrompt(e) {
      e.preventDefault();
      installPrompt = e;
      bindOneTap();
      global.removeEventListener("beforeinstallprompt", onLatePrompt);
    });
  }

  if (INVITE) {
    if (document.body) showInviteSetup(); else document.addEventListener("DOMContentLoaded", showInviteSetup);
  } else if (PIN_PENDING) {
    if (document.body) showPinGate(); else document.addEventListener("DOMContentLoaded", showPinGate);
  } else if (QK) {
    applyShortcutHead(QK, "");   // 이미 로그인된 상태로 열려도 매니페스트는 이 기기 것으로
  }

  var installPrompt = null;
  global.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installPrompt = e; });

  function openShortcutSettings() {
    function call(path, opts) {
      return fetch(SHORTCUT_API + path, Object.assign({ headers: authHeaders(Boolean(opts && opts.body)) }, opts || {}))
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); });
    }
    call("/status").then(function (res) {
      if (!res.ok) { notify("error", res.d.message || res.d.detail || "상태를 불러오지 못했습니다."); return; }
      var st = res.d;
      var LESSOR = st.kind === "lessor";
      if (!st.applicable) { notify("warning", LESSOR ? "임대인 바로가기는 아직 열리지 않았습니다." : "입주한 임차인만 쓸 수 있습니다."); return; }
      var fresh = null;   // 방금 만든 기기의 안내
      var payAsk = "";    // 임대인: 수납 허용을 켜려고 비밀번호를 묻는 중인 기기 id
      function render() {
        var ua = global.navigator.userAgent || "";
        var ios = /iPhone|iPad|iPod/.test(ua);
        var html = LESSOR ?
          '<p style="font-size:13.5px;line-height:1.7;margin:0 0 8px;">홈 화면 아이콘을 누르면 <strong>4자리 숫자</strong>만으로 임대인 화면이 열립니다. 기기는 <strong>' + st.max_devices + '대까지</strong>, 접속은 1시간 동안 유지됩니다.</p>' +
          '<ul style="font-size:12.5px;line-height:1.6;margin:0 0 10px;padding-left:18px;">' +
          "<li>간편 비밀번호로는 <strong>현황 조회·채팅·시설(A/S) 처리</strong>만 됩니다.</li>" +
          "<li>수납은 기기별 <strong>'수납 허용'</strong>을 켠 기기에서만, 하루 25건·1,000만 원까지 됩니다. (수정·삭제는 불가)</li>" +
          "<li>계약·세무·내보내기·건물 설정은 아이디·비밀번호로 로그인해야 합니다.</li>" +
          "<li>5번 틀리면 그 기기는 잠기고, 아이디·비밀번호로 로그인하면 풀립니다. 폰 잠금(생체·패턴)도 꼭 켜 두세요.</li></ul>" :
          '<p style="font-size:13.5px;line-height:1.7;margin:0 0 8px;">홈 화면 아이콘을 누르면 <strong>4자리 숫자</strong>만으로 내 집 화면이 열립니다. 이 기기에서만 쓰이고, 언제든 해제할 수 있습니다.</p>' +
          '<ul style="font-size:12.5px;line-height:1.6;margin:0 0 10px;padding-left:18px;">' +
          "<li>열람·납부·채팅·A/S 요청 같은 일상 업무만 됩니다.</li>" +
          "<li>계약 동의·서명, 퇴실 정산 동의, 설정 변경은 아이디·비밀번호로 로그인해야 합니다.</li>" +
          "<li>5번 틀리면 그 기기는 잠기고, 아이디·비밀번호로 로그인하면 풀립니다.</li></ul>";
        if (st.via_pin) {
          html += '<div style="font-size:13px;padding:8px;background:rgba(245,158,11,.22);border-radius:6px;margin-bottom:8px;">간편 비밀번호로 들어온 상태입니다. 설정을 바꾸려면 아이디·비밀번호로 다시 로그인해 주세요.</div>';
        } else {
          html += '<div style="font-weight:700;font-size:14px;margin:6px 0;">① 간편 비밀번호 ' + (st.has_pin ? "(설정됨)" : "(아직 없음)") + "</div>" +
            '<div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;"><input id="r3PinNew" type="password" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="숫자 4자리" style="width:120px;height:44px;box-sizing:border-box;font-size:16px;padding:8px;border:1px solid #d1d5db;border-radius:6px;color:#111;background:#fff;">' +
            '<button type="button" id="r3PinSave" class="bass-btn bass-btn--primary">' + (st.has_pin ? "바꾸기" : "정하기") + "</button></div>";
        }
        html += '<div style="font-weight:700;font-size:14px;margin:6px 0;">② 이 기기 바로가기</div>';
        if (!st.via_pin) {
          html += '<div style="margin-bottom:8px;"><button type="button" id="r3DevAdd" class="bass-btn"' + (st.has_pin ? "" : " disabled") + ">📲 이 기기에 바로가기 만들기</button>" +
            (st.has_pin ? "" : '<span style="font-size:12px;opacity:.75;margin-left:6px;">먼저 간편 비밀번호를 정해 주세요.</span>') + "</div>";
        }
        if (fresh) {
          html += '<div style="font-size:13px;line-height:1.7;padding:10px;background:rgba(99,102,241,.22);border-radius:6px;margin-bottom:8px;">' +
            (ios ? "<strong>아이폰</strong>: Safari 아래 <strong>공유(□↑) → 홈 화면에 추가</strong>를 누르세요."
                 : '<strong>안드로이드</strong>: ' + (installPrompt ? '<button type="button" id="r3DevInstall" class="bass-btn bass-btn--sm bass-btn--primary">홈 화면에 설치</button> 를 누르거나, ' : "") + "브라우저 메뉴(⋮) → <strong>홈 화면에 추가</strong>를 누르세요.") +
            "<br>추가한 아이콘을 누르면 간편 비밀번호 화면이 나옵니다.</div>";
        }
        html += st.devices.length ? st.devices.map(function (d) {
          return '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid rgba(148,163,184,.35);font-size:13px;">' +
            "<span>📱 " + esc(d.label) + (d.locked ? ' <b style="color:#dc2626;">잠김</b>' : "") + (LESSOR && d.pay_ok ? ' <b style="color:#16a34a;">수납 허용</b>' : "") + '<br><span style="opacity:.7;font-size:12.5px;">' + esc((d.created_at || "").slice(0, 10)) + " 등록" + (d.last_used_at ? " · 최근 " + esc(d.last_used_at.slice(0, 16).replace("T", " ")) : "") + "</span>" +
              (LESSOR && !st.via_pin ? '<br><button type="button" class="bass-btn bass-btn--sm" style="margin-top:4px;min-height:40px;" data-pay="' + esc(d.id) + '" data-on="' + (d.pay_ok ? "0" : "1") + '">' + (d.pay_ok ? "💰 수납 허용 끄기" : "💰 수납 허용 켜기") + "</button>" : "") +
              (LESSOR && payAsk === d.id ? '<span style="display:flex;gap:6px;margin-top:6px;"><input type="password" data-paypw autocomplete="current-password" placeholder="로그인 비밀번호 확인" style="flex:1;min-width:0;height:44px;box-sizing:border-box;font-size:16px;padding:8px;border:1px solid #d1d5db;border-radius:6px;color:#111;background:#fff;"><button type="button" class="bass-btn bass-btn--sm bass-btn--primary" style="min-height:44px;" data-payok="' + esc(d.id) + '">확인</button></span>' : "") + "</span>" +
            (st.via_pin ? "" : '<button type="button" class="bass-btn bass-btn--sm" data-rev="' + esc(d.id) + '">해제</button>') + "</div>";
        }).join("") : '<div style="font-size:12.5px;opacity:.7;">등록된 기기가 없습니다.</div>';
        var body = global.R3.openModal("📲 바로가기 · 간편 비밀번호", html);
        var save = body.querySelector("#r3PinSave");
        if (save) save.addEventListener("click", function () {
          call("/pin", { method: "POST", body: JSON.stringify({ pin: body.querySelector("#r3PinNew").value }) }).then(function (r) {
            if (!r.ok) { notify("error", r.d.message || r.d.detail || "저장하지 못했습니다."); return; }
            notify("success", r.d.message);
            st.has_pin = true; render();
          });
        });
        var add = body.querySelector("#r3DevAdd");
        if (add) add.addEventListener("click", function () {
          var label = ios ? "내 아이폰" : "내 휴대폰";
          call("/devices", { method: "POST", body: JSON.stringify({ label: label }) }).then(function (r) {
            if (!r.ok) { notify("error", r.d.message || r.d.detail || "만들지 못했습니다."); return; }
            applyShortcutHead(r.d.qk, "");
            try { global.history.replaceState(null, "", r.d.start_url); } catch (e) { /* 주소 바꾸기가 막혀도 안드로이드 설치는 매니페스트를 쓴다 */ }
            if (LESSOR) { try { global.sessionStorage.setItem("r3_pin_skip", "1"); } catch (e) { /* 이 탭에서 새로고침해도 PIN 을 다시 묻지 않게(홈 화면 아이콘으로 열 때는 항상 묻는다) */ } }
            fresh = r.d; call("/status").then(function (r2) { if (r2.ok) st = r2.d; render(); });
          });
        });
        var inst = body.querySelector("#r3DevInstall");
        if (inst) inst.addEventListener("click", function () { if (installPrompt) { installPrompt.prompt(); installPrompt = null; } });
        Array.prototype.forEach.call(body.querySelectorAll("[data-pay]"), function (b) {
          b.addEventListener("click", function () {
            var id = b.getAttribute("data-pay");
            if (b.getAttribute("data-on") === "1") { payAsk = id; render(); return; }   // 켜기: 비밀번호를 한 번 더 묻는다
            call("/devices/" + encodeURIComponent(id) + "/pay-allow", { method: "POST", body: JSON.stringify({ allow: false }) }).then(function (r) {
              if (!r.ok) { notify("error", r.d.message || r.d.detail || "바꾸지 못했습니다."); return; }
              notify("success", r.d.message); st.devices = r.d.devices; payAsk = ""; render();
            });
          });
        });
        Array.prototype.forEach.call(body.querySelectorAll("[data-payok]"), function (b) {
          b.addEventListener("click", function () {
            var id = b.getAttribute("data-payok"), pw = body.querySelector("[data-paypw]").value;
            call("/devices/" + encodeURIComponent(id) + "/pay-allow", { method: "POST", body: JSON.stringify({ allow: true, password: pw }) }).then(function (r) {
              if (!r.ok) { notify("error", r.d.message || r.d.detail || "바꾸지 못했습니다."); return; }
              notify("success", r.d.message); st.devices = r.d.devices; payAsk = ""; render();
            });
          });
        });
        Array.prototype.forEach.call(body.querySelectorAll("[data-rev]"), function (b) {
          b.addEventListener("click", function () {
            call("/devices/" + encodeURIComponent(b.getAttribute("data-rev")) + "/revoke", { method: "POST", body: "{}" }).then(function (r) {
              if (!r.ok) { notify("error", r.d.message || r.d.detail || "해제하지 못했습니다."); return; }
              notify("success", r.d.message); st.devices = r.d.devices; render();
            });
          });
        });
      }
      render();
    });
  }


  // ── 관리인 대리 접속 띠 (admin 세션이고 주소에 proxy= 가 있을 때만) ──
  function sessionRole() {
    try { return (JSON.parse(global.localStorage.getItem("rent3_session") || "null") || {}).role || ""; } catch (e) { return ""; }
  }
  function isAdminSession() { var r = sessionRole(); return r === "admin" || r === "superadmin"; }
  function isAdminProxy() { return isAdminSession() && /[?&]proxy=/.test(global.location.search); }

  function proxyBanner(label) {
    if (!isAdminProxy()) return;
    var old = document.getElementById("r3ProxyBar");
    if (old) old.remove();
    var bar = document.createElement("div");
    bar.id = "r3ProxyBar";
    bar.style.cssText = "position:sticky;top:0;z-index:99990;background:#f59e0b;color:#1f1500;padding:8px 12px;display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;font-size:13px;font-weight:700;";
    bar.innerHTML = "<span>🛡️ 관리인 대리 접속 중 (보기 전용): " + esc(label) + "</span>" +
      '<a href="/rent3_admin/" style="color:#1f1500;background:#fff7e0;border:1px solid #b45309;border-radius:8px;padding:5px 10px;text-decoration:none;">← 관리인 페이지로</a>';
    document.body.insertBefore(bar, document.body.firstChild);
  }

  // ── 지원 채팅 (사용자 ↔ 관리인) ──
  var SUPPORT_API = "/api/rent3/pool/support";

  function fmtMd(iso) {
    var t = String(iso || "");
    return t.length >= 16 ? t.slice(5, 7) + "." + t.slice(8, 10) + " " + t.slice(11, 16) : "";
  }

  function openSupportChat() {
    var supTimer = null;
    var lastCount = -1;
    function renderRows(msgs) {
      return (msgs || []).map(function (m) {
        var who = m.sender_role === "user" ? "나" : (m.sender_role === "admin" ? "관리인" : "안내");
        var mine = m.sender_role === "user";
        return '<div style="margin:6px 0;text-align:' + (mine ? "right" : "left") + ';">' +
          '<div style="display:inline-block;max-width:88%;text-align:left;padding:8px 10px;border-radius:12px;font-size:13.5px;line-height:1.5;background:' +
          (m.sender_role === "system" ? "rgba(245,158,11,.18)" : (mine ? "rgba(99,102,241,.35)" : "rgba(148,163,184,.22)")) + ';">' +
          '<div style="font-size:12.5px;opacity:.7;margin-bottom:2px;">' + esc(who) + " · " + esc(fmtMd(m.created_at)) + "</div>" + esc(m.body) + "</div></div>";
      }).join("") || '<div style="opacity:.7;font-size:13px;padding:8px 0;">아직 대화가 없습니다. 도움이 필요한 내용을 남겨 주세요.</div>';
    }
    function load() {
      fetch(SUPPORT_API + "/thread", { headers: authHeaders(false) })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (res) {
          if (!res.ok) { notify("error", res.d.message || res.d.detail || "대화를 불러오지 못했습니다."); return; }
          render(res.d);
        });
    }
    function startPoll() {
      clearInterval(supTimer);
      supTimer = setInterval(function () {
        if (document.visibilityState === "hidden") return;
        var list = document.getElementById("r3SupList");
        if (!list) { clearInterval(supTimer); return; }
        fetch(SUPPORT_API + "/thread", { headers: authHeaders(false) })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (nd) {
            if (!nd || !nd.messages) return;
            var box = document.getElementById("r3SupList");
            if (!box || nd.messages.length === lastCount) return;
            lastCount = nd.messages.length;
            var atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
            box.innerHTML = renderRows(nd.messages);
            if (atBottom) box.scrollTop = box.scrollHeight;
          })
          .catch(function () {});
      }, 2500);
    }
    function render(d) {
      lastCount = (d.messages || []).length;
      var rows = renderRows(d.messages);
      var adminDigits = String(d.admin_phone || "").replace(/\D/g, "");
      var callRow = adminDigits.length >= 9
        ? '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;"><strong style="font-size:14px;">📞 관리인에게 전화 :</strong><a class="bass-btn bass-btn--sm bass-btn--primary" href="tel:' + adminDigits + '" style="min-height:40px;">' + esc(d.admin_phone) + "</a></div>"
        : "";
      var body = global.R3.openModal("💬 관리인과 채팅",
        callRow + '<div id="r3SupList" style="max-height:44vh;overflow-y:auto;padding:2px 2px 6px;">' + rows + "</div>" +
        '<textarea id="r3SupMsg" class="bass-input" rows="3" placeholder="도움이 필요한 내용을 적어 주세요" style="width:100%;margin-top:6px;"></textarea>' +
        '<div style="display:flex;gap:8px;margin-top:6px;align-items:center;flex-wrap:wrap;">' +
        '<button type="button" id="r3SupSend" class="bass-btn bass-btn--primary">보내기</button>' +
        '<span style="font-size:12px;opacity:.75;">대화는 ' + (d.retention_days || 10) + '일 뒤 삭제됩니다. 전화로 나눈 <strong>중요한 통화 내용은 이 채팅창에 남겨 주세요.</strong></span></div>' +
        '<label style="display:flex;align-items:center;gap:8px;margin-top:10px;padding:8px 10px;border-radius:10px;border:1px solid var(--border,#e2e8f0);font-size:13.5px;cursor:pointer;">' +
        '<input type="checkbox" id="r3SupAllow"' + (d.support_access ? " checked" : "") + ' style="width:20px;height:20px;margin:0;">' +
        '<span><strong>원격 지원 허용</strong> <span id="r3SupAllowState" style="font-size:12px;opacity:.8;">' + (d.support_access ? "— 허용 중: 관리인이 보기 전용으로 접속해 도와드릴 수 있습니다." : "— 꺼짐: 체크하면 바로 적용됩니다.") + "</span></span></label>", { pinnable: true, pinned: true });
      var list = body.querySelector("#r3SupList");
      list.scrollTop = list.scrollHeight;
      startPoll();
      body.querySelector("#r3SupAllow").addEventListener("change", function (ev) {     // 체크하면 즉시 반영(메뉴의 허용 설정과 같은 API)
        var box = ev.target, allow = box.checked;
        box.disabled = true;
        fetch(CONSENT_API + "/support", { method: "POST", headers: authHeaders(true), body: JSON.stringify({ allow: allow }) })
          .then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); })
          .then(function (r2) {
            box.disabled = false;
            if (!r2.ok) { box.checked = !allow; notify("error", (r2.x.message || r2.x.detail || "바꾸지 못했습니다.") + (r2.x.hint ? " " + r2.x.hint : "")); return; }
            var st = body.querySelector("#r3SupAllowState");
            if (st) st.textContent = r2.x.support_access ? "— 허용 중: 관리인이 보기 전용으로 접속해 도와드릴 수 있습니다." : "— 꺼짐: 체크하면 바로 적용됩니다.";
            notify("success", r2.x.message || (allow ? "원격 지원을 허용했습니다." : "원격 지원 허용을 껐습니다."));
          })
          .catch(function () { box.disabled = false; box.checked = !allow; notify("error", "바꾸지 못했습니다."); });
      });
      body.querySelector("#r3SupSend").addEventListener("click", function () {
        var ta = body.querySelector("#r3SupMsg");
        var text = ta.value.trim();
        if (!text) { notify("warning", "내용을 입력해 주세요."); return; }
        fetch(SUPPORT_API + "/messages", { method: "POST", headers: authHeaders(true), body: JSON.stringify({ body: text }) })
          .then(function (r) { return r.json().then(function (x) { return { ok: r.ok, x: x }; }); })
          .then(function (r2) {
            if (!r2.ok) { notify("error", r2.x.message || r2.x.detail || "보내지 못했습니다."); return; }
            load();
          });
      });
    }
    load();
  }

  // 안 읽은 관리인 글 수(메뉴 단추 옆)와 '관리인이 접속 중' 알림을 확인한다(백그라운드 탭에서는 일시정지, 복귀 시 즉시 확인). 관리인 세션에서는 하지 않는다.
  function watchSupport() {
    if (isAdminSession() || !(global.Bass && global.Bass.token())) return;
    var supBusy = false;
    function poll() {
      if (document.hidden || supBusy) return;
      supBusy = true;
      fetch(SUPPORT_API + "/summary", { headers: authHeaders(false) })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) {
          if (!d) return;
          var btn = document.getElementById("btnSupportChat");
          if (btn) {
            var supTxt = "관리인과 채팅" + (d.unread > 0 ? " (" + d.unread + ")" : "");
            var tileTxt = btn.querySelector(".r3-tile-txt");
            if (tileTxt) tileTxt.textContent = supTxt;
            else btn.textContent = "💬 " + supTxt;
          }
          var bar = document.getElementById("r3AdminViewing");
          if (d.admin_viewing && !bar) {
            bar = document.createElement("div");
            bar.id = "r3AdminViewing";
            bar.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99991;background:#f59e0b;color:#1f1500;padding:8px 12px;text-align:center;font-size:13px;font-weight:700;";
            bar.textContent = "🛡️ 관리인이 내 화면을 보고 있습니다 (보기 전용)";
            document.body.appendChild(bar);
          } else if (!d.admin_viewing && bar) {
            bar.remove();
          }
        })
        .catch(function () {})
        .then(function () { supBusy = false; });
    }
    poll();
    setInterval(poll, 60000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(); });
  }

  // ── 내 정보 · 비밀번호 변경 (임대인 · 임차인 · 관리인 공용) ──
  var ACCOUNT_API = "/api/rent3/pool/auth/me";

  function openAccountSettings() {
    function call(path, opts) {
      return fetch(ACCOUNT_API + path, Object.assign({ headers: authHeaders(Boolean(opts && opts.body)) }, opts || {}))
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); });
    }
    call("").then(function (res) {
      if (!res.ok) { notify("error", (res.d && (res.d.message || res.d.detail)) || "내 정보를 불러오지 못했습니다."); return; }
      var st = res.d;
      var p = st.profile || {};
      var locked = Boolean(st.via_pin || st.readonly);
      var inp = "width:100%;height:44px;box-sizing:border-box;font-size:15px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;color:#0f172a;background:#ffffff;margin-top:4px;";
      var lbl = "display:block;font-size:13px;font-weight:700;color:#334155;margin:10px 0 0;";
      var lockNote = st.via_pin
        ? '<div style="font-size:13px;padding:10px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:8px;margin-bottom:10px;">간편 비밀번호(PIN)로 들어온 상태입니다. 개인정보·비밀번호를 바꾸려면 아이디·비밀번호로 다시 로그인해 주세요.</div>'
        : (st.readonly ? '<div style="font-size:13px;padding:10px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;border-radius:8px;margin-bottom:10px;">퇴실 후 조회 전용 상태에서는 정보를 수정할 수 없습니다.</div>' : "");
      var pwChanged = p.password_changed_at ? "최근 변경: " + esc(p.password_changed_at.slice(0, 10)) : "비밀번호는 8자 이상, 영문+숫자 조합";
      var html =
        lockNote +
        '<div style="padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0;font-size:13.5px;line-height:1.6;margin-bottom:12px;">' +
          '<div><strong>' + esc(p.name || "-") + '</strong> <span style="font-size:12px;color:#475569;">(' + esc(st.role_label || st.role) + " · ID: " + esc(p.username || p.id) + ")</span></div>" +
          '<div style="font-size:12px;color:#64748b;margin-top:2px;">성명과 아이디는 본인인증·계약 무결성 보호를 위해 변경할 수 없습니다.</div>' +
        "</div>" +
        '<div style="font-weight:800;font-size:14.5px;margin:4px 0 2px;">① 내 정보 수정</div>' +
        '<label style="' + lbl + '">휴대폰 번호<input id="r3AccPhone" type="tel" value="' + esc(p.phone || "") + '" placeholder="010-1234-5678"' + (locked ? " disabled" : "") + ' style="' + inp + '"></label>' +
        '<label style="' + lbl + '">이메일<input id="r3AccEmail" type="email" value="' + esc(p.email || "") + '" placeholder="name@example.com"' + (locked ? " disabled" : "") + ' style="' + inp + '"></label>' +
        (st.can_edit_account_number
          ? '<label style="' + lbl + '">임차료 수납 계좌 (은행명 + 계좌번호)<input id="r3AccBank" type="text" value="' + esc(p.account_number || "") + '" placeholder="예: 국민 123-456-789012"' + (locked ? " disabled" : "") + ' style="' + inp + '"></label>'
          : "") +
        (locked ? "" : '<div style="margin-top:10px;"><button type="button" id="r3AccSaveProfile" class="bass-btn bass-btn--primary" style="min-height:44px;">💾 내 정보 저장</button></div>') +
        '<hr style="border:0;border-top:1px solid #e2e8f0;margin:16px 0 12px;">' +
        '<div style="font-weight:800;font-size:14.5px;margin:0 0 2px;">② 로그인 비밀번호 변경</div>' +
        '<div style="font-size:12px;color:#64748b;margin-bottom:4px;">' + pwChanged + "</div>" +
        (locked ? "" :
          '<label style="' + lbl + '">현재 비밀번호<input id="r3AccCurPw" type="password" autocomplete="current-password" placeholder="현재 로그인 비밀번호" style="' + inp + '"></label>' +
          '<label style="' + lbl + '">새 비밀번호<input id="r3AccNewPw" type="password" autocomplete="new-password" placeholder="8자 이상, 영문+숫자 포함" style="' + inp + '"></label>' +
          '<label style="' + lbl + '">새 비밀번호 확인<input id="r3AccNewPw2" type="password" autocomplete="new-password" placeholder="새 비밀번호 한 번 더 입력" style="' + inp + '"></label>' +
          (st.has_shortcuts
            ? '<label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-size:13px;cursor:pointer;"><input type="checkbox" id="r3AccRevokePin" style="width:20px;height:20px;margin:0;"><span>다른 기기에 등록한 간편 비밀번호(바로가기)도 함께 해제</span></label>'
            : "") +
          '<div style="margin-top:10px;"><button type="button" id="r3AccSavePw" class="bass-btn bass-btn--primary" style="min-height:44px;">🔑 비밀번호 변경</button></div>');

      var body = global.R3.openModal("🔐 내 정보 · 비밀번호 변경", html);
      var btnProf = body.querySelector("#r3AccSaveProfile");
      if (btnProf) {
        btnProf.addEventListener("click", function () {
          var payload = {
            phone: (body.querySelector("#r3AccPhone").value || "").trim(),
            email: (body.querySelector("#r3AccEmail").value || "").trim(),
          };
          var bankEl = body.querySelector("#r3AccBank");
          if (bankEl) payload.account_number = (bankEl.value || "").trim();
          btnProf.disabled = true;
          call("/profile", { method: "POST", body: JSON.stringify(payload) }).then(function (r) {
            btnProf.disabled = false;
            if (!r.ok) {
              notify("error", (r.d && (r.d.message || r.d.detail)) || "저장하지 못했습니다.");
              return;
            }
            try {
              var s = readJson("rent3_session");
              if (s && r.d.profile) {
                s.phone = r.d.profile.phone;
                global.localStorage.setItem("rent3_session", JSON.stringify(s));
              }
            } catch (e) { /* 무시 */ }
            notify("success", r.d.message || "내 정보를 저장했습니다.");
          }).catch(function () { btnProf.disabled = false; notify("error", "저장 중 오류가 발생했습니다."); });
        });
      }
      var btnPw = body.querySelector("#r3AccSavePw");
      if (btnPw) {
        btnPw.addEventListener("click", function () {
          var cur = body.querySelector("#r3AccCurPw").value || "";
          var nw = body.querySelector("#r3AccNewPw").value || "";
          var nw2 = body.querySelector("#r3AccNewPw2").value || "";
          if (!cur) { notify("warning", "현재 비밀번호를 입력해 주세요."); return; }
          if (nw !== nw2) { notify("warning", "새 비밀번호와 확인 입력이 일치하지 않습니다."); return; }
          var revEl = body.querySelector("#r3AccRevokePin");
          btnPw.disabled = true;
          call("/password", {
            method: "POST",
            body: JSON.stringify({ current_password: cur, new_password: nw, revoke_shortcuts: Boolean(revEl && revEl.checked) }),
          }).then(function (r) {
            btnPw.disabled = false;
            if (!r.ok) {
              notify("error", (r.d && (r.d.message || r.d.detail)) || "비밀번호를 변경하지 못했습니다.");
              return;
            }
            body.querySelector("#r3AccCurPw").value = "";
            body.querySelector("#r3AccNewPw").value = "";
            body.querySelector("#r3AccNewPw2").value = "";
            notify("success", r.d.message || "비밀번호를 변경했습니다.");
          }).catch(function () { btnPw.disabled = false; notify("error", "변경 중 오류가 발생했습니다."); });
        });
      }
    });
  }

  // 가입 직후 화면을 가리지 않는 슬림 상단 앱 설치 배너 (클릭 시 원터치 설치 또는 가이드 모달)
  function showInstallBanner() {
    if (document.getElementById("r3InstallSlimBar")) return;
    var standalone = false;
    try {
      standalone = Boolean(
        (global.matchMedia && global.matchMedia("(display-mode: standalone)").matches) ||
        global.navigator.standalone === true
      );
    } catch (_) { standalone = false; }
    if (standalone) return;
    if (QK) applyShortcutHead(QK, "");
    var bar = document.createElement("div");
    bar.id = "r3InstallSlimBar";
    bar.className = "no-print";
    bar.style.cssText = "position:sticky;top:0;z-index:99975;padding:9px 12px;background:#eff6ff;border-bottom:1px solid #bfdbfe;color:#1e3a8a;display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;font-size:13px;";
    bar.innerHTML = '<span>📲 <strong>홈 화면에 앱 설치</strong>하면 다음부터 4자리 번호로 바로 열립니다.</span>' +
      '<button type="button" id="r3SlimInstallBtn" class="bass-btn bass-btn--sm bass-btn--primary" style="min-height:36px;padding:0 12px;font-weight:800;">📲 앱 설치</button>' +
      '<button type="button" id="r3SlimInstallClose" aria-label="닫기" style="border:0;background:transparent;color:#64748b;font-size:16px;padding:4px 8px;cursor:pointer;">✕</button>';
    document.body.insertBefore(bar, document.body.firstChild);
    bar.querySelector("#r3SlimInstallClose").addEventListener("click", function () { bar.remove(); });
    bar.querySelector("#r3SlimInstallBtn").addEventListener("click", function () {
      if (installPrompt) {
        var ev = installPrompt; installPrompt = null;
        ev.prompt();
        if (ev.userChoice) ev.userChoice.then(function (ch) { if (ch && ch.outcome === "accepted") { notify("success", "홈 화면에 앱이 설치되었습니다!"); bar.remove(); } }).catch(function () {});
      } else if (global.R3PWA && global.R3PWA.canInstall && global.R3PWA.canInstall()) {
        global.R3PWA.promptInstall().then(function (ch) { if (ch && ch.outcome === "accepted") { notify("success", "홈 화면에 앱이 설치되었습니다!"); bar.remove(); } });
      } else {
        installHelp();
      }
    });
  }

  global.R3Shell = {
    renderMenu: renderMenu, menuTabs: menuTabs, startClock: startClock, openSupportSettings: openSupportSettings, openShortcutSettings: openShortcutSettings, openAccountSettings: openAccountSettings, pinPending: pinPending, installHelp: installHelp, showInstallBanner: showInstallBanner, isViaPin: isViaPin,
    isAdminSession: isAdminSession, isAdminProxy: isAdminProxy, proxyBanner: proxyBanner, openSupportChat: openSupportChat, watchSupport: watchSupport
  };
})(window);
