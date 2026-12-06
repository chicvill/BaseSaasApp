/* gateway/portal/portal.js — 앱 카탈로그를 /api/apps 에서 받아 동적으로 렌더링 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const esc = Bass.escapeHtml;
  const CATEGORY_LABEL = { all: "전체", business: "비즈니스", education: "교육", iot: "IoT", media: "미디어", utility: "유틸리티", ai: "AI", portal: "포털" };
  const state = { apps: [], health: {}, category: "all", query: "", user: null };

  function healthBadge(appId) {
    const h = state.health[appId];
    if (!h) return `<span class="bass-badge">확인 중</span>`;
    if (h.status === "HEALTHY") return `<span class="bass-badge bass-badge--ok">정상</span>`;
    return `<span class="bass-badge bass-badge--warn" title="${esc(h.reason || "")}">${esc(h.status)}</span>`;
  }

  function matches(a) {
    if (state.category !== "all" && a.category !== state.category) return false;
    if (!state.query) return true;
    const hay = [a.app_name, a.app_id, a.description, ...(a.features || [])].join(" ").toLowerCase();
    return hay.includes(state.query);
  }

  const SUITES = [
    {
      id: "rent3-suite",
      icon: "🏡",
      title: "OpenRent · Rent3 통합 플랫폼",
      meta: "비즈니스 · <code>5대 분리 앱 통합</code> · 실시간 JSON Data Pool",
      description: "복비 0원 직거래 포털부터 13단계 채팅 전자계약, 임대인 수납장부, 임차인 마이홈, 본사 총괄 관리인까지 하나로 묶은 차세대 스마트 임대차 스위트입니다.",
      mainId: "rent3",
      mainCta: "직거래 포털 열기 →",
      order: ["rent3", "rent3_contract", "rent3_lessor", "rent3_tenant", "rent3_admin"],
      labels: {
        rent3: "직거래 포털",
        rent3_contract: "공동 임대계약",
        rent3_lessor: "임대인 자산수납",
        rent3_tenant: "임차인 마이홈",
        rent3_admin: "총괄 관리인",
      },
      match: (a) => a && (a.app_id === "rent3" || String(a.app_id || "").startsWith("rent3_")),
    },
    {
      id: "study-suite",
      icon: "📚",
      title: "스마트 스터디카페 · 셀프스터디 통합",
      meta: "비즈니스 · 교육 · <code>4개 학습공간 앱 통합</code>",
      description: "스터디카페 좌석·이용권·바코드 관제(v1/v2)와 셀프스터디·자기주도 학습 관리(v1/v2)를 하나의 통합 카드로 묶었습니다.",
      mainId: "studycafe2",
      mainCta: "스터디카페 v2 열기 →",
      order: ["studycafe2", "studycafe", "selfstudy2", "selfstudy"],
      labels: {
        studycafe2: "스터디카페 v2",
        studycafe: "스터디카페 v1",
        selfstudy2: "셀프스터디 v2",
        selfstudy: "셀프스터디 v1",
      },
      match: (a) => a && /^(studycafe|selfstudy)/.test(String(a.app_id || "")),
    },
    {
      id: "equip-suite",
      icon: "🏗️",
      title: "EquipRent 건설장비 임대 통합 플랫폼",
      meta: "비즈니스 · <code>4대 분리 앱 통합</code> · 공정위 제10059호 표준계약",
      description: "크레인·굴착기·지게차 등 건설장비 직거래 포털, 공정위 표준 전자계약, 임대인(장비사) 자산수납, 임차인(건설사) 다중 현장 관리 앱을 하나로 묶었습니다.",
      mainId: "equip_portal",
      mainCta: "장비 직거래 포털 열기 →",
      order: ["equip_portal", "equip_contract", "equip_lessor", "equip_lessee"],
      labels: {
        equip_portal: "장비 직거래 포털",
        equip_contract: "장비 전자계약",
        equip_lessor: "장비사 자산수납",
        equip_lessee: "건설사 현장관리",
      },
      match: (a) => a && String(a.app_id || "").startsWith("equip_"),
    },
  ];

  const findSuite = (a) => SUITES.find((s) => s.match(a)) || null;

  function renderSuiteCard(suite, suiteApps, idx) {
    const sorted = [...suiteApps].sort((a, b) => {
      const ia = suite.order.indexOf(a.app_id);
      const ib = suite.order.indexOf(b.app_id);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const mainApp = sorted.find((a) => a.app_id === suite.mainId) || sorted[0];
    const healthyCnt = sorted.filter((a) => (state.health[a.app_id] || {}).status === "HEALTHY").length;
    const allOk = healthyCnt === sorted.length;
    const badge = allOk
      ? `<span class="bass-badge bass-badge--ok">정상 (${healthyCnt}/${sorted.length})</span>`
      : `<span class="bass-badge bass-badge--warn">점검 (${healthyCnt}/${sorted.length})</span>`;

    const subLinks = sorted.map((a) => {
      const label = suite.labels[a.app_id] || a.app_name;
      const href = a.route_path || `/${a.app_id}/`;
      const ok = (state.health[a.app_id] || {}).status === "HEALTHY";
      return `<a class="suite-link" href="${esc(href)}" id="open-${esc(a.app_id)}" title="${esc(a.app_name)}">
        <span class="suite-link__ico">${esc(a.icon || suite.icon)}</span>
        <span class="suite-link__txt">${esc(label)}</span>
        <span class="suite-link__dot ${ok ? "is-ok" : "is-warn"}"></span>
      </a>`;
    }).join("");

    return `
      <article class="bass-card is-interactive app-card app-card--suite bass-reveal" style="animation-delay:${idx * 50}ms" id="app-card-${esc(suite.id)}">
        <div class="app-card__top">
          <div class="app-card__icon">${esc(suite.icon)}</div>
          ${badge}
        </div>
        <div>
          <h3>${esc(suite.title)}</h3>
          <div class="app-card__meta">${suite.meta}</div>
        </div>
        <p>${esc(suite.description)}</p>
        <div class="suite-links">${subLinks}</div>
        <div class="bass-row">
          <a class="bass-btn bass-btn--primary" href="${esc(mainApp.route_path || `/${mainApp.app_id}/`)}">${esc(suite.mainCta)}</a>
          ${mainApp.manual_path ? `<a class="bass-btn bass-btn--ghost" href="${esc(mainApp.manual_path)}">📘 매뉴얼</a>` : ""}
        </div>
      </article>`;
  }

  function renderApps() {
    const filtered = state.apps.filter(matches);
    const cards = [];
    const insertedSuites = new Set();
    let cardIdx = 0;

    for (const a of filtered) {
      const suite = findSuite(a);
      if (suite) {
        if (!insertedSuites.has(suite.id)) {
          const suiteItems = state.query ? filtered.filter(suite.match) : state.apps.filter(suite.match);
          if (suiteItems.length > 0) {
            cards.push(renderSuiteCard(suite, suiteItems, cardIdx++));
            insertedSuites.add(suite.id);
          }
        }
        continue;
      }
      cards.push(`
      <article class="bass-card is-interactive app-card bass-reveal" style="animation-delay:${cardIdx++ * 50}ms" id="app-card-${esc(a.app_id)}">
        <div class="app-card__top"><div class="app-card__icon">${esc(a.icon)}</div>${healthBadge(a.app_id)}</div>
        <div><h3>${esc(a.app_name)}</h3>
          <div class="app-card__meta">${esc(CATEGORY_LABEL[a.category] || a.category)} · <code>${esc(a.api_path)}</code> · v${esc(a.version)}</div></div>
        <p>${esc(a.description || "설명이 없습니다.")}</p>
        <div class="features">${(a.features || []).map((f) => `<span class="feature">${esc(f)}</span>`).join("")}</div>
        <div class="bass-row">
          ${a.route_path ? `<a class="bass-btn bass-btn--primary" href="${esc(a.route_path)}" id="open-${esc(a.app_id)}">열기 →</a>` : `<span class="bass-muted">API 전용 앱</span>`}
          ${a.manual_path ? `<a class="bass-btn bass-btn--ghost" href="${esc(a.manual_path)}">📘 매뉴얼</a>` : ""}
        </div>
      </article>`);
    }

    $("app-grid").innerHTML = cards.join("");
    $("empty-state").hidden = cards.length > 0;
  }

  function renderChips() {
    const cats = ["all", ...new Set(state.apps.map((a) => a.category))];
    $("category-chips").innerHTML = cats.map((c) =>
      `<button class="chip" role="tab" data-cat="${esc(c)}" aria-selected="${c === state.category}" id="chip-${esc(c)}">${esc(CATEGORY_LABEL[c] || c)}</button>`).join("");
  }

  function renderIsolated(failed) {
    $("isolated-panel").hidden = failed.length === 0;
    $("isolated-list").innerHTML = failed.map((f) => `
      <div class="isolated__item"><b>apps/${esc(f.folder)}</b> · 실패 단계 <code>${esc(f.stage)}</code><br>
        <code>${esc(f.reason)}</code></div>`).join("");
  }

  async function loadCatalog() {
    try {
      const [catalog, health] = await Promise.all([Bass.request("/api/apps"), Bass.request("/api/health")]);
      state.apps = catalog.apps;
      state.health = health.apps;
      const healthy = Object.values(health.apps).filter((h) => h.status === "HEALTHY").length;
      $("kpi-apps").textContent = catalog.total;
      $("kpi-healthy").textContent = healthy;
      $("kpi-isolated").textContent = catalog.failed.length;
      $("kpi-disabled").textContent = catalog.disabled.length;
      const badge = $("platform-badge");
      badge.className = `bass-badge ${health.status === "HEALTHY" ? "bass-badge--ok" : "bass-badge--warn"} bass-badge--pulse`;
      badge.textContent = health.status === "HEALTHY" ? "모든 시스템 정상" : "일부 앱 점검 필요";
      renderChips(); renderApps(); renderIsolated(catalog.failed);
      if (catalog.failed.length) {
        Bass.updateAppAlert("warning", `${catalog.failed.length}개 앱이 격리되어 있습니다. 나머지 앱은 정상 운영 중입니다.`, "아래 '격리된 앱' 패널에서 원인을 확인하세요.");
      }
    } catch (err) {
      $("app-grid").innerHTML = "";
      $("platform-badge").className = "bass-badge bass-badge--err";
      $("platform-badge").textContent = "게이트웨이 연결 실패";
      Bass.showError(err);
    }
  }

  async function loadTimeline() {
    if (!state.user || !["superadmin", "admin"].includes(state.user.role)) return;
    try {
      const data = await Bass.request("/api/timeline?limit=40");
      $("timeline-list").innerHTML = data.events.length ? data.events.map((e) => `
        <li><time>${esc(e.at.slice(5, 16).replace("T", " "))}</time>
          <span><b>${esc(e.kind)}</b> · ${esc(e.action)} · <span class="bass-muted">${esc(e.actor)}</span><br>${esc(e.detail.summary || "")}</span></li>`).join("")
        : "<li class='bass-muted'>아직 기록된 변경이 없습니다.</li>";
    } catch (err) { Bass.showError(err); }
  }

  function renderUser() {
    const chip = $("user-chip");
    if (state.user) {
      chip.hidden = false;
      chip.textContent = `👤 ${state.user.name || state.user.username} · ${state.user.role}`;
      $("login-open").textContent = "로그아웃";
      $("timeline-refresh").hidden = false;
    } else {
      chip.hidden = true;
      $("login-open").textContent = "로그인";
      $("timeline-refresh").hidden = true;
      $("timeline-list").innerHTML = "<li class='bass-muted'>관리자로 로그인하면 전체 앱의 변경 이력을 볼 수 있습니다.</li>";
    }
  }

  async function restoreSession() {
    if (!Bass.token()) return renderUser();
    try { state.user = (await Bass.request("/auth/me")).user; }
    catch (_) { Bass.setToken(""); state.user = null; }
    renderUser();
    await loadTimeline();
  }

  // ── 이벤트 ──
  $("search").addEventListener("input", (e) => { state.query = e.target.value.trim().toLowerCase(); renderApps(); });
  $("category-chips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-cat]");
    if (!chip) return;
    state.category = chip.dataset.cat; renderChips(); renderApps();
  });
  $("copy-cmd").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("create-cmd").textContent);
      Bass.updateAppAlert("success", "명령을 클립보드에 복사했습니다.", "BaseSaasApp 폴더에서 터미널에 붙여넣어 실행하세요.");
    } catch (_) {
      Bass.updateAppAlert("warning", "브라우저가 클립보드 접근을 막았습니다.", "명령을 직접 드래그해서 복사해 주세요.");
    }
  });
  $("login-open").addEventListener("click", () => {
    if (state.user) { Bass.setToken(""); state.user = null; renderUser(); Bass.updateAppAlert("success", "로그아웃했습니다."); return; }
    $("login-dialog").showModal();
  });
  $("login-form").addEventListener("submit", async (e) => {
    if (e.submitter && e.submitter.value === "cancel") return;
    e.preventDefault();
    await Bass.withLock($("login-submit"), async () => {
      const res = await Bass.request("/auth/login", { method: "POST",
        body: { username: $("login-username").value, password: $("login-password").value } });
      Bass.setToken(res.token); state.user = res.user;
      $("login-dialog").close(); $("login-password").value = "";
      renderUser();
      Bass.updateAppAlert("success", `${res.user.name || res.user.username}님, 환영합니다.`, "앱 화면에서도 관리자 기능이 활성화됩니다.");
      await loadTimeline();
    }, "확인 중... ⏳");
  });
  $("timeline-refresh").addEventListener("click", () => Bass.withLock($("timeline-refresh"), loadTimeline, "…"));

  loadCatalog();
  restoreSession();
})();
