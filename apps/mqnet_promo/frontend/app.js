(function () {
  "use strict";

  const APP_ID = "mqnet_promo";
  let showcaseData = null;
  let activeCategory = "all";
  let deferredInstallPrompt = null;

  function esc(val) {
    return String(val ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function trackEvent(event) {
    Bass.api(APP_ID, "/stats/event", { method: "POST", body: { event }, silentMock: true }).catch(() => {});
  }

  function renderAppCard(app) {
    const tagsHtml = (app.tags || []).map((t) => `<span class="mini-tag">${esc(t)}</span>`).join("");
    const isRent3 = app.app_id && app.app_id.startsWith("rent3");
    return `
      <article class="app-card ${app.flagship ? "flagship" : ""}">
        <div>
          <div class="app-card-head">
            <div class="app-icon">${esc(app.icon)}</div>
            <span class="cat-tag">${esc(app.category_label)}</span>
          </div>
          <h3 style="margin:8px 0 5px; font-size:1.0rem; font-weight:800;">${esc(app.name)}</h3>
          <p style="margin:0 0 10px; font-size:0.83rem; color:#475569;">${esc(app.summary)}</p>
          <div class="app-tags">${tagsHtml}</div>
        </div>
        <a href="${esc(app.url)}" data-launch-id="${esc(app.app_id)}" class="${app.flagship ? "btn-primary" : "btn-secondary"}" style="width:100%;">
          ${isRent3 ? "바로 체험하기 ↗" : "서비스 열기 ↗"}
        </a>
      </article>
    `;
  }

  function renderShowcase(data) {
    showcaseData = data;
    const f = data.flagship || {};
    const hl = document.getElementById("heroHighlights");
    if (hl) {
      hl.innerHTML = (f.highlights || []).map((line) => `<div>${esc(line)}</div>`).join("");
    }
    const hLinks = document.getElementById("heroLinks");
    if (hLinks) {
      hLinks.innerHTML = (f.primary_links || []).map((lk, idx) => `
        <a href="${esc(lk.url)}" data-hero-cta="true" class="${idx === 0 ? "btn-emerald" : (idx === 1 ? "btn-primary" : "btn-secondary")}">
          ${esc(lk.label)} ↗
        </a>
      `).join("");
      hLinks.querySelectorAll("[data-hero-cta]").forEach((el) => {
        el.addEventListener("click", () => trackEvent("rent3_click"));
      });
    }

    const pills = document.getElementById("categoryPills");
    if (pills) {
      pills.innerHTML = (data.categories || []).map((c) => `
        <button type="button" class="filter-pill ${c.id === activeCategory ? "active" : ""}" data-cat="${esc(c.id)}">
          ${esc(c.label)}
        </button>
      `).join("");
      pills.querySelectorAll("[data-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeCategory = btn.dataset.cat;
          renderFilteredApps();
        });
      });
    }

    const strengths = document.getElementById("strengthsBody");
    if (strengths) {
      strengths.innerHTML = (data.strengths || []).map((st) => `
        <div style="padding:11px 12px; border-radius:12px; background:#f8fafc; border:1px solid #e2e8f0;">
          <div style="font-weight:800; font-size:0.92rem;">${esc(st.icon)} ${esc(st.title)}</div>
          <div style="font-size:0.82rem; color:#475569; margin-top:3px;">${esc(st.desc)}</div>
        </div>
      `).join("");
    }

    renderFilteredApps();
  }

  function renderFilteredApps() {
    if (!showcaseData) return;
    document.querySelectorAll("#categoryPills [data-cat]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.cat === activeCategory);
    });
    const list = (showcaseData.apps || []).filter((a) => activeCategory === "all" || a.category === activeCategory);
    const badge = document.getElementById("appCountBadge");
    if (badge) badge.textContent = `총 ${list.length}개 서비스`;

    const grid = document.getElementById("showcaseGrid");
    if (grid) {
      grid.innerHTML = list.map(renderAppCard).join("");
      grid.querySelectorAll("[data-launch-id]").forEach((a) => {
        a.addEventListener("click", () => {
          const id = a.dataset.launchId || "";
          trackEvent(id.startsWith("rent3") ? "rent3_click" : "app_launch");
        });
      });
    }
  }

  function initWizard() {
    const personaEl = document.getElementById("recPersona");
    const goalEl = document.getElementById("recGoal");
    const btn = document.getElementById("btnRecommend");

    // 사용자 유형 선택 시 추천 기본 목적 자동 정렬
    personaEl?.addEventListener("change", () => {
      const map = {
        tenant: "safe_contract",
        landlord: "asset_automation",
        shop_owner: "unmanned_store",
        general: "ai_fun",
      };
      if (goalEl && map[personaEl.value]) goalEl.value = map[personaEl.value];
    });

    btn?.addEventListener("click", () => Bass.withLock(btn, async () => {
      const res = await Bass.api(APP_ID, "/recommend", {
        method: "POST",
        body: {
          persona: personaEl?.value || "tenant",
          goal: goalEl?.value || "safe_contract",
        },
      });
      const box = document.getElementById("recommendResult");
      if (!box) return;
      box.innerHTML = `
        <div style="padding:12px 14px; border-radius:12px; background:#eff6ff; border:1px solid #bfdbfe; margin-bottom:10px;">
          <div style="font-weight:800; color:#1e3a8a; font-size:0.96rem;">🎯 ${esc(res.headline)}</div>
          <div style="font-size:0.83rem; color:#334155; margin-top:3px;">${esc(res.reason)}</div>
        </div>
        <div class="app-grid">${(res.apps || []).map(renderAppCard).join("")}</div>
      `;
    }, "맞춤 서비스를 찾는 중..."));
  }

  function initInquiry() {
    const btn = document.getElementById("btnSubmitInquiry");
    if (!btn) return;
    btn.addEventListener("click", () => Bass.withLock(btn, async () => {
      const nameEl = document.getElementById("inqName");
      const contactEl = document.getElementById("inqContact");
      const interestEl = document.getElementById("inqInterest");
      const msgEl = document.getElementById("inqMessage");

      const res = await Bass.api(APP_ID, "/inquiry", {
        method: "POST",
        body: {
          name: nameEl?.value || "",
          contact: contactEl?.value || "",
          interest_category: interestEl?.value || "rent3",
          message: msgEl?.value || "",
        },
      });
      if (msgEl) msgEl.value = "";
      Bass.updateAppAlert("success", res.message || "문의가 정상 접수되었습니다.", "담당자 확인 후 연락드리겠습니다.");
    }, "문의 접수 중..."));
  }

  function initPwaAndShare() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/mqnet_promo/sw.js", { scope: "/mqnet_promo/" }).catch(() => {});
    }

    const ua = (navigator.userAgent || "").toLowerCase();
    if (ua.includes("kakaotalk")) {
      const kb = document.getElementById("kakaoBanner");
      if (kb) kb.style.display = "block";
    }

    document.getElementById("btnEscapeKakao")?.addEventListener("click", () => {
      const targetUrl = window.location.href;
      if (ua.includes("android")) {
        window.location.href = `intent://${targetUrl.replace(/^https?:\/\//, "")}#Intent;scheme=${window.location.protocol.replace(":", "")};package=com.android.chrome;end`;
      } else {
        window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(targetUrl)}`;
      }
    });

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
    });

    const installModal = document.getElementById("installGuideModal");
    document.getElementById("btnInstallPwa")?.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice.catch(() => {});
        deferredInstallPrompt = null;
      } else {
        installModal?.classList.add("open");
      }
    });
    document.getElementById("btnCloseInstallModal")?.addEventListener("click", () => {
      installModal?.classList.remove("open");
    });
    installModal?.addEventListener("click", (e) => {
      if (e.target === installModal) installModal.classList.remove("open");
    });

    document.getElementById("btnShareHub")?.addEventListener("click", async () => {
      trackEvent("share_click");
      const shareUrl = window.location.href.split("#")[0];
      const shareText = "🌐 MQnet 스마트 SaaS 쇼케이스 · 복비 0원 Rent3 직거래 & 무료 AI 서비스 체험!";
      if (navigator.share) {
        try {
          await navigator.share({ title: "MQnet 스마트 SaaS 쇼케이스", text: shareText, url: shareUrl });
          return;
        } catch (_) {
          /* fallback */
        }
      }
      try {
        await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
        Bass.updateAppAlert("success", "공유 문구와 링크를 복사했습니다!", "카카오톡 대화방에 붙여넣기 해보세요.");
      } catch (_) {
        Bass.updateAppAlert("warning", "주소창의 URL을 복사해 공유해 주세요.", shareUrl);
      }
    });
  }

  async function boot() {
    initPwaAndShare();
    initWizard();
    initInquiry();

    try {
      const data = await Bass.api(APP_ID, "/showcase", { silentMock: true });
      renderShowcase(data);
    } catch (err) {
      Bass.updateAppAlert("error", err.message || "쇼케이스 정보를 불러오지 못했습니다.", err.hint || "");
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
