/* apps/equip_rent/equip_portal/frontend/er.js — EquipRent 공통 클라이언트 (4개 앱 공용).
 * - 회사 계정 토큰(X-Equip-Token) 저장·전송, API 호출, 로그인/회사등록 패널
 * - 4방향 스크롤 문서 모달, 금액 포맷, 사진 압축, 봉인 파일 URL
 * - 알림은 /shared/ui/bass.js 의 Bass.updateAppAlert (alert() 사용 금지)
 */
(function (global) {
  "use strict";
  const KEY = "equip_rent_token";

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function won(n) { return (Number(n) || 0).toLocaleString("ko-KR") + "원"; }
  function notify(level, msg, hint) { if (global.Bass) global.Bass.updateAppAlert(level, msg, hint || ""); }

  // 통합 게이트웨이 기준 경로. (단독 --app 실행 시에는 다른 EquipRent 앱 API 가 없으므로 통합 모드 사용을 권장)
  function base(appId) { return `/api/${appId}`; }
  function token() { try { return global.localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
  function setToken(t) { try { t ? global.localStorage.setItem(KEY, t) : global.localStorage.removeItem(KEY); } catch (e) { /* 저장 불가 환경 */ } }
  function session() {
    const t = token();
    if (!t) return null;
    try {
      const b = t.split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
      const d = JSON.parse(decodeURIComponent(escape(atob(b + "===".slice((b.length + 3) % 4)))));
      if (d.exp * 1000 < Date.now()) { setToken(""); return null; }
      return d;
    } catch (e) { return null; }
  }

  class ERError extends Error {
    constructor(level, message, hint, status) { super(message); this.level = level; this.hint = hint || ""; this.status = status || 0; }
  }

  async function api(appId, path, opts) {
    opts = opts || {};
    const headers = {};
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (token()) headers["X-Equip-Token"] = token();
    let res;
    try {
      res = await fetch(base(appId) + path, { method: opts.method || (opts.body !== undefined ? "POST" : "GET"), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    } catch (e) {
      throw new ERError("error", "서버에 연결하지 못했습니다.", "네트워크 연결 또는 서버 실행 상태를 확인해 주세요.");
    }
    if (opts.raw) {
      if (!res.ok) throw new ERError("error", `요청이 실패했습니다 (HTTP ${res.status}).`);
      return res;
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || (data && data.success === false)) {
      if (res.status === 401) setToken("");
      throw new ERError((data && data.level) || (res.status >= 500 ? "error" : "warning"),
        (data && (data.message || data.detail)) || `요청이 실패했습니다 (HTTP ${res.status}).`, data && data.hint, res.status);
    }
    if (data && data.message && !opts.silent) notify("success", data.message);
    return data;
  }

  function showError(err) {
    if (err instanceof ERError) notify(err.level, err.message, err.hint);
    else notify("error", "처리 중 오류가 발생했습니다.", String(err && err.message || err));
  }

  async function lock(btn, fn) {
    if (btn && btn.disabled) return undefined;
    const label = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.innerHTML = "처리 중… ⏳"; }
    try { return await fn(); } catch (e) { showError(e); return undefined; }
    finally { if (btn) { btn.disabled = false; btn.innerHTML = label; } }
  }

  function fileUrl(appId, file) { return `${base(appId)}/files/${file}?t=${encodeURIComponent(token())}`; }

  // ── 모달 (wide=true → 4방향 스크롤 문서 시트) ──
  function modal(title, html, o) {
    o = o || {};
    const el = document.createElement("div");
    el.className = "er-modal";
    el.innerHTML = `<div class="er-modal__box" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="er-modal__head"><h3>${esc(title)}</h3>${o.wide ? '<span class="er-scrollhint">↔ 좌우 · ↕ 상하 스크롤</span>' : ""}
      <button type="button" class="er-btn er-btn--ghost er-btn--sm" data-close>닫기 ✕</button></div>
      <div class="er-modal__body ${o.wide ? "er-4way" : ""}">${o.wide ? `<div class="er-sheet">${html}</div>` : html}</div>
      ${o.foot ? `<div class="er-modal__foot">${o.foot}</div>` : ""}</div>`;
    const close = () => { el.remove(); if (o.onClose) o.onClose(); };
    el.addEventListener("click", (e) => { if (e.target === el || e.target.closest("[data-close]")) close(); });
    document.addEventListener("keydown", function k(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", k); } });
    document.body.appendChild(el);
    el.close = close;
    return el;
  }

  // ── 사진: 긴 변 1600px JPEG 로 압축 (봉인 전 원본 대신 압축본을 해시) ──
  function readImage(file, maxDim) {
    maxDim = maxDim || 1600;
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onerror = () => reject(new ERError("diff", "사진 파일을 읽지 못했습니다."));
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new ERError("diff", "이미지 형식이 아닙니다."));
        img.onload = () => {
          const r = Math.min(1, maxDim / Math.max(img.width, img.height));
          const c = document.createElement("canvas");
          c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/jpeg", 0.85));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  // ── 로그인 / 회사 등록 패널 ──
  function loginPanel(container, role, onDone) {
    const roleKo = { lessor: "임대사(장비 보유사)", lessee: "건설사(임차사)" };
    const roles = role ? [role] : ["lessee", "lessor"];
    container.innerHTML = `<div class="er-card" style="max-width:520px;margin:20px auto">
      <h2>🔐 회사 계정 로그인</h2>
      <p class="er-muted">사업자등록번호와 PIN 으로 로그인합니다. 데모: 임대사 <b>123-45-67890</b> · 건설사 <b>301-86-55555</b> (PIN 은 매뉴얼 참고)</p>
      <div class="er-row">${roles.map((r, i) => `<label class="er-chip ${i === 0 ? "on" : ""}" data-role="${r}"><input type="radio" name="er_role" value="${r}" ${i === 0 ? "checked" : ""} hidden>${roleKo[r]}</label>`).join("")}</div>
      <div class="er-row" style="margin-top:10px">
        <label class="er-field">사업자등록번호<input id="erBiz" inputmode="numeric" placeholder="123-45-67890" autocomplete="username"></label>
        <label class="er-field">PIN<input id="erPin" type="password" inputmode="numeric" autocomplete="current-password"></label>
      </div>
      <div class="er-row" style="margin-top:12px"><button class="er-btn" id="erLogin" type="button">로그인</button>
        <button class="er-btn er-btn--ghost" id="erShowReg" type="button">＋ 회사 등록</button></div>
      <div id="erReg" hidden style="margin-top:14px">
        <h3>회사 등록</h3>
        <div class="er-row">
          <label class="er-field">상호<input id="rgName"></label><label class="er-field">대표자<input id="rgCeo"></label>
        </div>
        <div class="er-row"><label class="er-field">사업장 주소<input id="rgAddr"></label></div>
        <div class="er-row"><label class="er-field">세금계산서 이메일<input id="rgEmail" type="email"></label>
          <label class="er-field">담당자 연락처<input id="rgPhone"></label></div>
        <p class="er-muted">위의 사업자등록번호·PIN(4자리 이상)이 함께 등록됩니다.</p>
        <button class="er-btn er-btn--ok" id="erRegister" type="button">등록하고 시작</button>
      </div></div>`;
    const sel = () => (container.querySelector("input[name=er_role]:checked") || {}).value || roles[0];
    container.querySelectorAll("[data-role]").forEach((l) => l.addEventListener("click", () => {
      container.querySelectorAll("[data-role]").forEach((x) => x.classList.remove("on")); l.classList.add("on");
    }));
    const done = (d) => {
      setToken(d.token);
      const who = document.getElementById("erWho");
      if (who) who.textContent = `${d.role === "lessor" ? "임대사" : "건설사"} · ${d.company.company_name}`;
      if (!document.getElementById("erLogout") && who) {
        const lo = document.createElement("button"); lo.type = "button"; lo.id = "erLogout"; lo.textContent = "로그아웃";
        lo.addEventListener("click", () => { setToken(""); global.location.reload(); }); who.after(lo);
      }
      onDone && onDone(d);
    };
    container.querySelector("#erLogin").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      done(await api("equip_portal", "/auth/login", { body: { role: sel(), biz_no: container.querySelector("#erBiz").value, pin: container.querySelector("#erPin").value }, silent: true }));
    }));
    container.querySelector("#erShowReg").addEventListener("click", () => { container.querySelector("#erReg").hidden = false; });
    container.querySelector("#erRegister").addEventListener("click", (e) => lock(e.currentTarget, async () => {
      const v = (id) => container.querySelector(id).value;
      done(await api("equip_portal", "/auth/register", { body: { role: sel(), biz_no: v("#erBiz"), pin: v("#erPin"), company_name: v("#rgName"),
        ceo_name: v("#rgCeo"), address: v("#rgAddr"), tax_email: v("#rgEmail"), manager_phone: v("#rgPhone") } }));
    }));
  }

  function topbar(title, sub) {
    const s = session();
    const roleKo = s ? (s.role === "lessor" ? "임대사" : "건설사") : "";
    const el = document.createElement("header");
    el.className = "er-top";
    el.innerHTML = `<a class="er-top__brand" href="/equip_portal/">🏗️ EquipRent <small>${esc(sub || "")}</small></a>
      <span class="er-top__sp"></span><span class="er-top__who" id="erWho">${s ? roleKo + " 로그인" : ""}</span>
      ${s ? '<button type="button" id="erLogout">로그아웃</button>' : ""}
      <button type="button" class="er-burger" id="erBurger" aria-label="메뉴">☰</button>`;
    document.body.prepend(el);
    const menu = document.createElement("nav");
    menu.className = "er-menu"; menu.setAttribute("aria-label", "EquipRent 메뉴");
    menu.innerHTML = `<button type="button" data-close>✕ 닫기</button>
      <h4>EquipRent</h4><a href="/equip_portal/">🏗️ 장비 탐색 포털</a><a href="/equip_contract/">🤝 스마트 전자계약</a>
      <a href="/equip_lessor/">🚜 임대사 콘솔</a><a href="/equip_lessee/">👷 건설사 콘솔</a>
      <h4>도움말</h4><a href="manual.html">📘 이 앱 매뉴얼 (A4 인쇄)</a><a href="/equip_portal/manual.html">📘 포털 매뉴얼</a>
      <button type="button" id="erInstall">📲 홈 화면에 앱 설치 (PWA)</button><a href="/">🧭 BaseSaasApp 통합 포털</a>`;
    document.body.appendChild(menu);
    el.querySelector("#erBurger").addEventListener("click", () => menu.classList.add("open"));
    menu.addEventListener("click", (e) => { if (e.target.closest("[data-close]") || e.target.closest("a")) menu.classList.remove("open"); });
    menu.querySelector("#erInstall").addEventListener("click", async () => {
      menu.classList.remove("open");
      if (global.ERPwa) { const r = await global.ERPwa.promptInstall(); if (r.outcome === "unavailable") notify("warning", "브라우저 메뉴의 '홈 화면에 추가'를 이용해 주세요.", "iOS Safari: 공유 → 홈 화면에 추가"); }
      else notify("warning", "브라우저 메뉴의 '홈 화면에 추가'를 이용해 주세요.");
    });
    const lo = el.querySelector("#erLogout");
    if (lo) lo.addEventListener("click", () => { setToken(""); global.location.reload(); });
    if (title) document.title = title;
    return el;
  }

  const STATUS_KO = { AVAILABLE: ["임대 가능", "ok"], RESERVED: ["계약 진행중", "info"], DEPLOYED: ["현장 투입", "warn"], MAINTENANCE: ["정비중", "err"],
    ACTIVE: ["진행", "ok"], RETURN_PENDING: ["반납 확인 대기", "warn"], ENDED: ["종료", ""], PAID: ["완납", "ok"], PARTIAL: ["부분 입금", "info"],
    UNPAID: ["미납(기한 전)", "warn"], OVERDUE: ["체불(기한 초과)", "err"], IN_PROGRESS: ["진행중", "info"], COMPLETED: ["체결 완료", "ok"], CANCELLED: ["취소", ""] };
  function badge(st) { const [t, c] = STATUS_KO[st] || [st, ""]; return `<span class="er-badge ${c ? "er-badge--" + c : ""}">${esc(t)}</span>`; }
  function ym(d) { d = d || new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }
  function today() { const d = new Date(); return `${ym(d)}-${String(d.getDate()).padStart(2, "0")}`; }

  global.ER = { esc, won, notify, api, showError, lock, token, setToken, session, modal, readImage, loginPanel, topbar, fileUrl, badge, ym, today, ERError };
})(window);
