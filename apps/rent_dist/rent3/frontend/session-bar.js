/* apps/rent3/frontend/session-bar.js — 분리 앱 공통 OpenRent 홈 복귀, 본인인증 세션 배지 & 공동계약 호출 수신 알림 */
(function () {
  "use strict";

  const SESSION_KEY = "rent3_session";

  function readSession() {
    try {
      const raw = window.localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  let callPollBusy = false;
  async function refreshIncomingCallBadge(container, user) {
    if (document.hidden || callPollBusy) return;
    if (!user || !user.name) return;
    if (window.location.pathname.startsWith("/rent3_contract")) return;
    const isLessor = user.role === "lessor" || user.role === "admin";
    if (isLessor && window.R3Shell && window.R3Shell.isViaPin && window.R3Shell.isViaPin()) return;   // 간편 비밀번호 접속은 계약 호출 조회가 막혀 있다
    const params = new URLSearchParams();
    params.set("role", isLessor ? "lessor" : "tenant");
    if (isLessor && user.branch && user.branch !== "all") params.set("branch", user.branch);
    if (!isLessor) {
      if (user.tenant_id || user.id) params.set("tenant_id", user.tenant_id || user.id);
      if (user.phone) params.set("phone", user.phone);
      if (user.name) params.set("name", user.name);
    }
    callPollBusy = true;
    try {
      const tok = window.localStorage.getItem("bass_token") || "";
      if (!tok) return;   // 로그인 토큰 없이 부르면 401 이 되어 로그인이 풀린다
      const resp = await window.fetch(`/api/rent3_contract/incoming-calls?${params.toString()}`, { headers: { Authorization: `Bearer ${tok}` } });
      if (!resp.ok) return;
      const data = await resp.json();
      let callLink = container.querySelector("[data-incoming-cosign]");
      if (data.calls && data.calls.length > 0) {
        const topCall = data.calls[0];
        if (!callLink) {
          callLink = document.createElement("a");
          callLink.className = "bass-btn bass-btn--sm";
          callLink.dataset.incomingCosign = "1";
          callLink.style.background = "#f59e0b";
          callLink.style.color = "#fff";
          callLink.style.borderColor = "#d97706";
          callLink.style.fontWeight = "800";
          container.prepend(callLink);
        }
        const targetRole = isLessor ? "lessor" : "tenant";
        callLink.href = `/rent3_contract/?role=${targetRole}&session=${encodeURIComponent(topCall.id)}&chat=1`;
        callLink.textContent = `🔔 스마트 계약 호출 · 1:1 방문 협의 채팅 (${topCall.building_name} ${topCall.room_no}호 열기 →)`;
      } else if (callLink) {
        callLink.remove();
      }
    } catch (_) {
      // background poll ignore
    } finally {
      callPollBusy = false;
    }
  }

  function startCallPolling(container, user) {
    const run = () => refreshIncomingCallBadge(container, user);
    run();
    window.setInterval(run, 20000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) run(); });
  }

  // ☰ 메뉴 체계에는 .nav-pills 가 없다 — 공동계약 호출이 오면 화면 위쪽에 띠로 알린다(호출이 없으면 보이지 않는다)
  function mountCallBarOnly() {
    const user = readSession();
    if (!user || !user.name || user.role === "admin" || user.role === "superadmin") return;
    const bar = document.createElement("div");
    bar.id = "r3CallBar";
    bar.style.cssText = "position:sticky;top:0;z-index:99980;display:none;padding:8px 10px;background:#fff7e6;text-align:center;";
    document.body.insertBefore(bar, document.body.firstChild);
    new MutationObserver(() => { bar.style.display = bar.childElementCount ? "block" : "none"; }).observe(bar, { childList: true });
    startCallPolling(bar, user);
  }

  function mountDemoBanner() {
    const user = readSession();
    if (!user || !user.is_demo) return;
    if (document.getElementById("r3DemoBanner")) return;
    const bar = document.createElement("div");
    bar.id = "r3DemoBanner";
    bar.className = "no-print";
    bar.style.cssText = "position:sticky;top:0;z-index:99985;padding:7px 12px;background:linear-gradient(90deg,#1d4ed8,#4f46e5);color:#fff;font-size:12.5px;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:8px;text-align:center;";
    bar.innerHTML = `
      <span>🧪 <strong>무료 체험 모드</strong> (샘플빌 예제 데이터 · 실제 데이터와 완전 분리)</span>
      <button type="button" id="r3DemoReset" style="border:1px solid rgba(255,255,255,.55);background:rgba(255,255,255,.15);color:#fff;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;cursor:pointer;">🔄 예제 초기화</button>
      <a href="/rent3/?logout=1" style="border:1px solid rgba(255,255,255,.55);background:#fff;color:#1e3a8a;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:800;text-decoration:none;">🚪 체험 종료</a>`;
    document.body.insertBefore(bar, document.body.firstChild);
    const resetBtn = bar.querySelector("#r3DemoReset");
    if (resetBtn) {
      resetBtn.addEventListener("click", async () => {
        if (!window.confirm("샘플빌 체험 데이터를 처음 예제 상태로 초기화할까요?")) return;
        resetBtn.disabled = true;
        try {
          const role = user.role === "lessor" ? "lessor" : "tenant";
          const resp = await window.fetch("/api/rent3/pool/auth/demo-login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role, demo_id: user.branch || "", reset: true }),
          });
          if (resp.ok) window.location.reload();
        } finally {
          resetBtn.disabled = false;
        }
      });
    }
  }

  function mountBar() {
    mountDemoBanner();
    const pills = document.querySelector(".nav-pills");
    if (!pills) { mountCallBarOnly(); return; }

    pills.style.alignItems = "center";

    // 맨 앞에 OpenRent 직거래 포털 홈 버튼 추가 (중복 방지)
    if (!pills.querySelector("[data-or-home]")) {
      const homeLink = document.createElement("a");
      homeLink.className = "bass-btn bass-btn--sm bass-btn--primary";
      homeLink.href = "/rent3/";
      homeLink.dataset.orHome = "1";
      homeLink.textContent = "🏡 직거래 포털 홈";
      pills.prepend(homeLink);
    }

    const spacer = document.createElement("span");
    spacer.style.marginLeft = "auto";
    spacer.style.display = "inline-flex";
    spacer.style.alignItems = "center";
    spacer.style.gap = "6px";
    spacer.style.flexWrap = "wrap";

    const user = readSession();
    if (user && user.name) {
      const badge = document.createElement("span");
      badge.className = "bass-badge bass-badge--info";
      badge.textContent = `🛡️ ${user.name} · ${user.role_label || user.role} (본인인증됨)`;

      const logoutBtn = document.createElement("a");
      logoutBtn.className = "bass-btn bass-btn--sm";
      logoutBtn.href = "/rent3/?logout=1";
      logoutBtn.textContent = "로그아웃";

      spacer.append(badge, logoutBtn);
      startCallPolling(spacer, user);
    } else {
      const loginBtn = document.createElement("a");
      loginBtn.className = "bass-btn bass-btn--sm";
      loginBtn.href = "/rent3/?login=1";
      loginBtn.textContent = "🔐 본인인증 로그인";
      spacer.append(loginBtn);
    }

    pills.append(spacer);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountBar);
  } else {
    mountBar();
  }
})();
