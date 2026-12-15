(function () {
  "use strict";

  const APP_ID = "mqnet_promo";
  const PUBLIC_BASE_KEY = "mqnet_public_base_url";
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

    const shareModal = document.getElementById("sharePreviewModal");
    const shareTextarea = document.getElementById("sharePreviewText");
    const shareLocalNotice = document.getElementById("shareLocalhostNotice");
    const sharePublicBox = document.getElementById("sharePublicUrlBox");
    const sharePublicInput = document.getElementById("sharePublicBaseInput");
    const btnNativeShare = document.getElementById("btnNativeShare");

    const isLocalHost = () => {
      const h = (window.location.hostname || "").toLowerCase();
      return h === "localhost" || h === "127.0.0.1";
    };

    const resolveShareOrigin = () => {
      if (!isLocalHost()) return window.location.origin;
      const saved = (localStorage.getItem(PUBLIC_BASE_KEY) || "").trim().replace(/\/+$/, "");
      if (/^https?:\/\/[^/\s]+$/i.test(saved)) return saved;
      const srv = (showcaseData?.public_base_url || "").trim().replace(/\/+$/, "");
      if (/^https?:\/\/[^/\s]+$/i.test(srv)) return srv;
      return window.location.origin;
    };

    const buildShareMessage = () => {
      const shareUrl = `${resolveShareOrigin()}${window.location.pathname}`;
      return [
        "🌐 MQnet 스마트 SaaS 쇼케이스",
        "",
        "• 🏡 Rent3: 복비 0원 직거래 계약 · 당일 등기부/건축물대장 AI 검증 · 비대면 연장계약",
        "• 🛡️ 무료 AI 서류(등기부·건축물대장) 위험 진단 & 임대차 3종 계산기",
        "• ⚖️ 부동산 세무(부가세·종부세) · 무인빨래방 · 스터디카페 · 건설장비 직거래",
        "• 🔮 무료 AI 관상 · 테토/에겐 얼굴분석 체험",
        "",
        "👇 아래 링크를 눌러 설치 없이 바로 체험해 보세요!",
        shareUrl,
      ].join("\n");
    };

    const copyShareMessage = async (msg) => {
      try {
        await navigator.clipboard.writeText(msg);
        Bass.updateAppAlert("success", "설명과 링크를 함께 복사했습니다!", "카카오톡·SNS 대화방에 그대로 붙여넣기 해보세요.");
        return true;
      } catch (_) {
        Bass.updateAppAlert("warning", "아래 공유 창의 텍스트를 전체 선택해 복사해 주세요.");
        return false;
      }
    };

    document.getElementById("btnShareHub")?.addEventListener("click", async () => {
      trackEvent("share_click");
      const local = isLocalHost();
      const resolved = resolveShareOrigin();
      if (sharePublicBox) sharePublicBox.style.display = local ? "block" : "none";
      if (sharePublicInput && local) {
        sharePublicInput.value = (resolved !== window.location.origin) ? resolved : "";
      }
      if (shareLocalNotice) {
        shareLocalNotice.style.display = (local && resolved === window.location.origin) ? "block" : "none";
      }
      const fullMessage = buildShareMessage();
      if (shareTextarea) shareTextarea.value = fullMessage;
      if (btnNativeShare) {
        btnNativeShare.style.display = typeof navigator.share === "function" ? "inline-flex" : "none";
      }
      await copyShareMessage(fullMessage);
      shareModal?.classList.add("open");
    });

    document.getElementById("btnApplyPublicBase")?.addEventListener("click", async () => {
      const raw = (sharePublicInput?.value || "").trim().replace(/\/+$/, "");
      if (raw && !/^https?:\/\/[^/\s]+$/i.test(raw)) {
        Bass.updateAppAlert("warning", "공인 도메인은 https:// 또는 http://로 시작하는 기본 주소여야 합니다.", "예: https://mqnet.sslip.io");
        return;
      }
      if (raw) {
        localStorage.setItem(PUBLIC_BASE_KEY, raw);
      } else {
        localStorage.removeItem(PUBLIC_BASE_KEY);
      }
      const resolved = resolveShareOrigin();
      if (shareLocalNotice) {
        shareLocalNotice.style.display = (isLocalHost() && resolved === window.location.origin) ? "block" : "none";
      }
      const updated = buildShareMessage();
      if (shareTextarea) shareTextarea.value = updated;
      await copyShareMessage(updated);
    });

    document.getElementById("btnCopyShareText")?.addEventListener("click", async () => {
      const msg = shareTextarea?.value || buildShareMessage();
      await copyShareMessage(msg);
    });

    btnNativeShare?.addEventListener("click", async () => {
      if (typeof navigator.share !== "function") return;
      const msg = shareTextarea?.value || buildShareMessage();
      try {
        // url 필드를 별도로 분리하면 Windows/카톡 공유 시 text가 누락될 수 있으므로 text 안에 링크를 포함해 전달
        await navigator.share({ text: msg });
      } catch (_) {
        /* user cancelled */
      }
    });

    document.getElementById("btnCloseShareModal")?.addEventListener("click", () => {
      shareModal?.classList.remove("open");
    });
    shareModal?.addEventListener("click", (e) => {
      if (e.target === shareModal) shareModal.classList.remove("open");
    });
  }

  function initScrollNav() {
    document.querySelectorAll("[data-scroll-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tid = btn.dataset.scrollTarget;
        document.querySelectorAll("[data-scroll-target]").forEach((b) => {
          b.classList.toggle("active", b.dataset.scrollTarget === tid);
        });
        const el = document.getElementById(tid);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  async function boot() {
    initScrollNav();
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
