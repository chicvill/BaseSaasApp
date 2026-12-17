(function () {
  "use strict";

  const APP_ID = "rent3_promo";
  const CHECKLIST_KEY = "rent3_promo_checklist_v1";
  const GAME_BEST_KEY = "rent3_promo_game_best_v1";
  const PUBLIC_BASE_KEY = "mqnet_public_base_url";

  let guidesData = null;
  let deferredInstallPrompt = null;

  // Quiz state
  let quizIndex = 0;
  let quizScore = 0;
  let quizAnswered = false;

  // Mini game state
  let gameTimerId = null;
  let gameTickId = null;
  let gameLeftSec = 15;
  let gameScore = 0;
  let gameCombo = 0;
  let gameRunning = false;

  // Demo state
  let currentDemoTrack = "new_contract";
  let currentDemoStep = 0;

  function esc(val) {
    return String(val ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function won(n) {
    const num = Math.round(Number(n) || 0);
    return `${num.toLocaleString("ko-KR")}원`;
  }

  function trackEvent(event) {
    Bass.api(APP_ID, "/stats/event", { method: "POST", body: { event }, silentMock: true }).catch(() => {});
  }

  // ── 1. Navigation & Hash Routing ──────────────────────────────────────────────
  function activateTab(tabName) {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    document.querySelectorAll("[data-bottom-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.bottomTab === tabName);
    });
    document.querySelectorAll(".tab-panel").forEach((sec) => {
      sec.style.display = sec.id === `tab-${tabName}` ? "" : "none";
    });
    if (window.Rent3PromoAudio) {
      window.Rent3PromoAudio.onTabChange(tabName);
    }
  }

  function bindFileReadout(inputId, labelId) {
    const inp = document.getElementById(inputId);
    const lbl = document.getElementById(labelId);
    if (!inp || !lbl) return;
    inp.addEventListener("change", () => {
      const f = inp.files && inp.files[0];
      if (!f) {
        lbl.textContent = "선택된 파일 없음";
        lbl.style.color = "#64748b";
        return;
      }
      const mb = (f.size / (1024 * 1024)).toFixed(2);
      lbl.textContent = `✅ ${f.name} (${mb}MB)`;
      lbl.style.color = "#1d4ed8";
    });
  }

  function activateGuideSub(subName) {
    document.querySelectorAll("[data-guide-sub]").forEach((b) => {
      b.classList.toggle("active", b.dataset.guideSub === subName);
    });
    document.querySelectorAll(".guide-panel").forEach((p) => {
      p.style.display = p.id === `guide-${subName}` ? "" : "none";
    });
  }

  function initTabs() {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => activateTab(btn.dataset.tab));
    });
    document.querySelectorAll("[data-bottom-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activateTab(btn.dataset.bottomTab);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
    bindFileReadout("regFile", "regFileName");
    bindFileReadout("bldFile", "bldFileName");
    bindFileReadout("landFile", "landFileName");

    document.querySelectorAll("[data-doc-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sub = btn.dataset.docSub;
        document.querySelectorAll("[data-doc-sub]").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".doc-panel").forEach((p) => {
          p.style.display = p.id === `doc-${sub}` ? "" : "none";
        });
      });
    });

    document.querySelectorAll("[data-calc-sub]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sub = btn.dataset.calcSub;
        document.querySelectorAll("[data-calc-sub]").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".calc-panel").forEach((p) => {
          p.style.display = p.id === `calc-${sub}` ? "" : "none";
        });
      });
    });

    document.querySelectorAll("[data-guide-sub]").forEach((btn) => {
      btn.addEventListener("click", () => activateGuideSub(btn.dataset.guideSub));
    });

    document.querySelectorAll("[data-fill-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const el = document.getElementById(btn.dataset.fillTarget);
        if (el) el.value = btn.dataset.fillVal;
      });
    });

    document.querySelectorAll("[data-rent3-link]").forEach((el) => {
      el.addEventListener("click", () => trackEvent("rent3_click"));
    });
  }

  // ── 2. PWA / KakaoTalk Escape / Share ─────────────────────────────────────────
  function initPwaAndShare() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/rent3_promo/sw.js", { scope: "/rent3_promo/" }).catch(() => {});
    }

    const ua = (navigator.userAgent || "").toLowerCase();
    if (ua.includes("kakaotalk")) {
      const kb = document.getElementById("kakaoBanner");
      if (kb) kb.style.display = "block";
    }

    const btnEscape = document.getElementById("btnEscapeKakao");
    if (btnEscape) {
      btnEscape.addEventListener("click", () => {
        const targetUrl = window.location.href;
        if (ua.includes("android")) {
          window.location.href = `intent://${targetUrl.replace(/^https?:\/\//, "")}#Intent;scheme=${window.location.protocol.replace(":", "")};package=com.android.chrome;end`;
        } else {
          window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(targetUrl)}`;
        }
      });
    }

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
      } else if (installModal) {
        installModal.classList.add("open");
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
      const srv = (guidesData?.public_base_url || "").trim().replace(/\/+$/, "");
      if (/^https?:\/\/[^/\s]+$/i.test(srv)) return srv;
      return window.location.origin;
    };

    const buildShareUrl = () => {
      const origin = resolveShareOrigin();
      return `${origin}${window.location.pathname}`;
    };

    const buildShareMessage = () => {
      const shareUrl = buildShareUrl();
      return [
        "🛡️ 임대차 안심 허브 · 무료 AI 등기부/건축물대장 진단 & 계산기 (Rent3)",
        "",
        "• 🔍 등기부등본 · 건축물대장(위반건축물) 10초 무료 AI 위험 진단 (파일 비저장)",
        "• 🧮 5% 인상 상한 · 전월세 전환 · 연말정산 월세 환급 계산기",
        "• 📋 계약 체크리스트 · 주택임대차보호법 7조 · 입주 후 행정조치 가이드",
        "• 🎮 전세사기 예방 OX 퀴즈 · 미니게임 · AI 관상/얼굴분석",
        "• 🏡 복비 0원 Rent3 직거래 스마트 계약 시현",
        "",
        "👇 아래 링크를 눌러 무료로 이용해 보세요!",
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

  // ── 3. Free AI Registry Diagnostics ───────────────────────────────────────────
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("파일을 읽을 수 없습니다."));
      reader.readAsDataURL(file);
    });
  }

  function renderRegistryResult(data) {
    const box = document.getElementById("registryResultCard");
    if (!box) return;
    const ex = data.extracted || {};
    const risks = Array.isArray(data.risks) ? data.risks : [];
    const ltv = data.ltv_pct;
    const ltvWidth = ltv === null || ltv === undefined ? 0 : Math.min(100, Math.max(0, ltv));
    const ltvColor = (ltv || 0) >= 80 ? "#e11d48" : ((ltv || 0) >= 60 ? "#d97706" : "#059669");

    const riskHtml = risks.map((r) => {
      const cls = r.level === "high" ? "risk-high" : (r.level === "caution" ? "risk-caution" : "risk-info");
      const icon = r.level === "high" ? "🚨" : (r.level === "caution" ? "⚠️" : "ℹ️");
      return `<div class="risk-item ${cls}">${icon} ${esc(r.text)}</div>`;
    }).join("");

    box.innerHTML = `
      <div class="grade-banner grade-${esc(data.grade)}">
        <div style="font-size:1.05rem;">${data.grade === "SAFE" ? "✅" : (data.grade === "CAUTION" ? "⚠️" : "🚨")} ${esc(data.grade_label)}</div>
        <div style="font-size:0.78rem; font-weight:600; margin-top:4px; opacity:0.9;">
          남은 시간당 무료 진단 횟수: ${esc(data.remaining_quota)}회 · ${esc(data.privacy_notice)}
        </div>
      </div>

      ${ltv !== null && ltv !== undefined ? `
        <div style="margin-bottom:14px;">
          <div style="display:flex; justify-content:space-between; font-size:0.84rem; font-weight:800;">
            <span>선순위 채권최고액 + 내 보증금 비율 (LTV)</span>
            <span style="color:${ltvColor};">${esc(ltv)}%</span>
          </div>
          <div class="ltv-track"><div class="ltv-fill" style="width:${ltvWidth}%; background:${ltvColor};"></div></div>
          <div style="font-size:0.76rem; color:#475569;">일반적 권장 기준: 70~80% 미만 (60% 이하 양호)</div>
        </div>
      ` : ""}

      <div class="result-grid" style="margin-bottom:12px;">
        <div class="stat-box">
          <div class="stat-label">등기부 소유자</div>
          <div class="stat-val" style="font-size:1rem;">${esc(ex.owner_name || "미확인")}</div>
          <div class="stat-sub">${esc(ex.property_address || "")}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">말소 제외 근저당 합계</div>
          <div class="stat-val" style="font-size:1rem;">${won(ex.mortgage_total || 0)}</div>
          <div class="stat-sub">유효 근저당 ${esc(ex.mortgage_count || 0)}건</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">압류 · 가압류 · 신탁</div>
          <div class="stat-val" style="font-size:1rem;">${esc(ex.seizure_or_trust || "없음")}</div>
          <div class="stat-sub">열람일시: ${esc(ex.viewed_at || "미기재")}</div>
        </div>
      </div>

      <div style="margin-bottom:12px;">
        <div style="font-weight:800; font-size:0.88rem; margin-bottom:6px;">📌 AI 위험 신호 상세</div>
        ${riskHtml}
      </div>

      ${data.plain_summary ? `
        <div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:12px; padding:12px; font-size:0.84rem; white-space:pre-line; margin-bottom:14px;">
          ${esc(data.plain_summary)}
        </div>
      ` : ""}

      <div style="background:linear-gradient(135deg,#0f172a,#1e3a8a); color:#fff; border-radius:14px; padding:14px;">
        <div style="font-weight:800; font-size:0.98rem;">🏡 ${esc(data.rent3_cta?.title || "등기 클린 · 직거래 계약은 Rent3에서 0원으로")}</div>
        <div style="font-size:0.8rem; color:#cbd5e1; margin:4px 0 10px;">${esc(data.rent3_cta?.subtitle || "")}</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <a href="/rent3/" class="btn-emerald" style="flex:1; font-size:0.84rem;">임차인 매물·계약 보기 ↗</a>
          <a href="/rent3_lessor/" class="btn-secondary" style="flex:1; font-size:0.84rem;">임대인 등기·수납 관리 ↗</a>
        </div>
      </div>
    `;
    box.style.display = "block";
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function initRegistryDiag() {
    const btn = document.getElementById("btnDiagnoseRegistry");
    if (!btn) return;
    btn.addEventListener("click", () => Bass.withLock(btn, async () => {
      const fileEl = document.getElementById("regFile");
      const file = fileEl?.files?.[0];
      if (!file) {
        Bass.updateAppAlert("warning", "등기부등본 PDF 또는 이미지 파일을 먼저 선택해 주세요.");
        return;
      }
      if (!document.getElementById("regAgree")?.checked) {
        Bass.updateAppAlert("warning", "참고용 안내 및 파일 비저장 동의에 체크해 주세요.");
        return;
      }
      const dataUrl = await readFileAsDataUrl(file);
      const res = await Bass.api(APP_ID, "/ai-registry-diagnose", {
        method: "POST",
        body: {
          data_url: dataUrl,
          deposit: Number(document.getElementById("regDeposit")?.value || 0),
          property_value: Number(document.getElementById("regValue")?.value || 0),
          lessor_name: document.getElementById("regLessor")?.value || "",
          agreed_disclaimer: true,
        },
      });
      renderRegistryResult(res);
      Bass.updateAppAlert("success", "AI 등기부등본 위험 진단을 완료했습니다.", "업로드된 파일은 서버에서 즉시 폐기되었습니다.");
    }, "AI가 등기부등본을 분석 중입니다... ⏳"));
  }

  function renderBuildingResult(data, targetCardId = "buildingResultCard") {
    const box = document.getElementById(targetCardId);
    if (!box) return;
    const ex = data.extracted || {};
    const risks = Array.isArray(data.risks) ? data.risks : [];

    const riskHtml = risks.map((r) => {
      const cls = r.level === "high" ? "risk-high" : (r.level === "caution" ? "risk-caution" : "risk-info");
      const icon = r.level === "high" ? "🚨" : (r.level === "caution" ? "⚠️" : "ℹ️");
      return `<div class="risk-item ${cls}">${icon} ${esc(r.text)}</div>`;
    }).join("");

    const isLand = ex.document_type === "land_ledger";
    const areaText = ex.exclusive_area_sqm
      ? `${ex.exclusive_area_sqm}㎡${ex.exclusive_area_pyeong ? ` (약 ${ex.exclusive_area_pyeong}평)` : ""}`
      : "미확인";
    const landAreaText = ex.land_area_sqm
      ? `${ex.land_area_sqm}㎡${ex.land_area_pyeong ? ` (약 ${ex.land_area_pyeong}평)` : ""}`
      : "미확인";
    const landPriceText = ex.official_land_price_per_sqm
      ? `${won(ex.official_land_price_per_sqm)}/㎡${ex.estimated_land_value ? ` · 추정 ${won(ex.estimated_land_value)}` : ""}`
      : "공시지가 미기재";

    const statBoxesHtml = isLand ? `
      <div class="result-grid" style="margin-bottom:12px;">
        <div class="stat-box">
          <div class="stat-label">지목 · 소재지</div>
          <div class="stat-val" style="font-size:1rem;">${esc(ex.land_category || "미확인")}</div>
          <div class="stat-sub">${esc(ex.property_address || "토지대장")}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">토지 면적 · 공시지가</div>
          <div class="stat-val" style="font-size:0.98rem;">${esc(landAreaText)}</div>
          <div class="stat-sub">${esc(landPriceText)}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">소유자 · 지분 · 변동</div>
          <div class="stat-val" style="font-size:0.98rem;">${esc(ex.owner_name || "미기재")} ${ex.owner_share ? `(${esc(ex.owner_share)})` : ""}</div>
          <div class="stat-sub">최근 변동: ${esc(ex.last_change_date || "미확인")} ${ex.last_change_cause ? `· ${esc(ex.last_change_cause)}` : ""}</div>
        </div>
      </div>
    ` : `
      <div class="result-grid" style="margin-bottom:12px;">
        <div class="stat-box">
          <div class="stat-label">위반건축물 여부</div>
          <div class="stat-val" style="font-size:1rem; color:${ex.is_violating_building ? "var(--rose)" : "var(--emerald)"};">
            ${ex.is_violating_building ? "🚨 위반 표기 있음" : "✅ 위반 표기 없음"}
          </div>
          <div class="stat-sub">${esc(ex.violation_detail || ex.ledger_kind || "건축물대장")}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">주용도 · 호실 용도</div>
          <div class="stat-val" style="font-size:0.98rem;">${esc(ex.unit_use || ex.main_use || "미확인")}</div>
          <div class="stat-sub">${esc(ex.housing_type || "")} ${ex.ho_name ? `· ${esc(ex.ho_name)}` : ""}</div>
        </div>
        <div class="stat-box">
          <div class="stat-label">전용면적 · 사용승인일</div>
          <div class="stat-val" style="font-size:0.98rem;">${esc(areaText)}</div>
          <div class="stat-sub">사용승인: ${esc(ex.approval_date || "미확인")} · 소유자: ${esc(ex.owner_name || "미기재")}</div>
        </div>
      </div>
    `;

    box.innerHTML = `
      <div class="grade-banner grade-${esc(data.grade)}">
        <div style="font-size:1.05rem;">${data.grade === "SAFE" ? "✅" : (data.grade === "CAUTION" ? "⚠️" : "🚨")} ${esc(data.grade_label)}</div>
        <div style="font-size:0.78rem; font-weight:600; margin-top:4px; opacity:0.9;">
          남은 시간당 무료 진단 횟수: ${esc(data.remaining_quota)}회 · ${esc(data.privacy_notice)}
        </div>
      </div>

      ${statBoxesHtml}

      <div style="margin-bottom:12px;">
        <div style="font-weight:800; font-size:0.88rem; margin-bottom:6px;">📌 AI ${isLand ? "토지대장" : "건축물대장"} 점검 상세</div>
        ${riskHtml}
      </div>

      ${data.plain_summary ? `
        <div style="background:#f8fafc; border:1px solid #cbd5e1; border-radius:12px; padding:12px; font-size:0.84rem; white-space:pre-line; margin-bottom:14px;">
          ${esc(data.plain_summary)}
        </div>
      ` : ""}

      <div style="background:linear-gradient(135deg,#0f172a,#1e3a8a); color:#fff; border-radius:14px; padding:14px;">
        <div style="font-weight:800; font-size:0.98rem;">🏡 ${esc(data.rent3_cta?.title || "등기·대장 안심 계약은 Rent3에서 복비 0원으로")}</div>
        <div style="font-size:0.8rem; color:#cbd5e1; margin:4px 0 10px;">${esc(data.rent3_cta?.subtitle || "")}</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <a href="/rent3/" class="btn-emerald" style="flex:1; font-size:0.84rem;">임차인 매물·계약 보기 ↗</a>
          <a href="/rent3_lessor/" class="btn-secondary" style="flex:1; font-size:0.84rem;">임대인 등기·수납 관리 ↗</a>
        </div>
      </div>
    `;
    box.style.display = "block";
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function initBuildingDiag() {
    const btn = document.getElementById("btnDiagnoseBuilding");
    if (!btn) return;
    btn.addEventListener("click", () => Bass.withLock(btn, async () => {
      const fileEl = document.getElementById("bldFile");
      const file = fileEl?.files?.[0];
      if (!file) {
        Bass.updateAppAlert("warning", "건축물대장 또는 토지대장 PDF/이미지 파일을 먼저 선택해 주세요.");
        return;
      }
      if (!document.getElementById("bldAgree")?.checked) {
        Bass.updateAppAlert("warning", "참고용 안내 및 파일 비저장 동의에 체크해 주세요.");
        return;
      }
      const dataUrl = await readFileAsDataUrl(file);
      const res = await Bass.api(APP_ID, "/ai-building-diagnose", {
        method: "POST",
        body: {
          data_url: dataUrl,
          intended_use: document.getElementById("bldIntendedUse")?.value || "residential",
          lessor_name: document.getElementById("bldLessor")?.value || "",
          agreed_disclaimer: true,
        },
      });
      renderBuildingResult(res, "buildingResultCard");
      Bass.updateAppAlert("success", "AI 건축물대장 위험 진단을 완료했습니다.", "업로드된 파일은 서버에서 즉시 폐기되었습니다.");
    }, "AI가 건축물대장을 분석 중입니다... ⏳"));
  }

  function initLandDiag() {
    const btn = document.getElementById("btnDiagnoseLand");
    if (!btn) return;
    btn.addEventListener("click", () => Bass.withLock(btn, async () => {
      const fileEl = document.getElementById("landFile");
      const file = fileEl?.files?.[0];
      if (!file) {
        Bass.updateAppAlert("warning", "토지대장 PDF 또는 이미지 파일을 먼저 선택해 주세요.");
        return;
      }
      if (!document.getElementById("landAgree")?.checked) {
        Bass.updateAppAlert("warning", "참고용 안내 및 파일 비저장 동의에 체크해 주세요.");
        return;
      }
      const dataUrl = await readFileAsDataUrl(file);
      const res = await Bass.api(APP_ID, "/ai-building-diagnose", {
        method: "POST",
        body: {
          data_url: dataUrl,
          intended_use: document.getElementById("landIntendedUse")?.value || "residential",
          lessor_name: document.getElementById("landLessor")?.value || "",
          agreed_disclaimer: true,
        },
      });
      renderBuildingResult(res, "landResultCard");
      Bass.updateAppAlert("success", "AI 토지대장 위험 진단을 완료했습니다.", "업로드된 파일은 서버에서 즉시 폐기되었습니다.");
    }, "AI가 토지대장을 분석 중입니다... ⏳"));
  }

  // ── 4. Calculators ────────────────────────────────────────────────────────────
  function initCalculators() {
    const btn5 = document.getElementById("btnCalc5Pct");
    const run5 = async () => {
      const res = await Bass.api(APP_ID, "/calc/renewal-5pct", {
        method: "POST",
        body: {
          deposit: Number(document.getElementById("c5Deposit")?.value || 0),
          monthly_rent: Number(document.getElementById("c5Rent")?.value || 0),
          conversion_rate_pct: Number(document.getElementById("c5Rate")?.value || 4.5),
        },
      });
      const a = res.option_proportional;
      const b = res.option_rent_only;
      const c = res.option_deposit_only;
      document.getElementById("c5Result").innerHTML = `
        <div class="result-grid">
          <div class="stat-box highlight">
            <div class="stat-label">${esc(a.label)}</div>
            <div class="stat-val">${won(a.deposit)} / 월 ${won(a.monthly_rent)}</div>
            <div class="stat-sub">보증금 +${won(a.deposit_increase)}, 월세 +${won(a.monthly_rent_increase)}</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">${esc(b.label)}</div>
            <div class="stat-val">${won(b.deposit)} / 월 ${won(b.monthly_rent)}</div>
            <div class="stat-sub">월세만 +${won(b.monthly_rent_increase)} 조정</div>
          </div>
          <div class="stat-box">
            <div class="stat-label">${esc(c.label)}</div>
            <div class="stat-val">${won(c.deposit)} / 월 ${won(c.monthly_rent)}</div>
            <div class="stat-sub">보증금만 +${won(c.deposit_increase)} 조정</div>
          </div>
        </div>
        <p style="font-size:0.78rem; color:#475569; margin:10px 0 0;">⚖️ ${esc(res.legal_note)}</p>
      `;
    };
    btn5?.addEventListener("click", () => Bass.withLock(btn5, run5, "계산 중..."));

    const btnConv = document.getElementById("btnCalcConv");
    const runConv = async () => {
      const res = await Bass.api(APP_ID, "/calc/conversion", {
        method: "POST",
        body: {
          mode: document.getElementById("convMode")?.value || "deposit_to_rent",
          amount_won: Number(document.getElementById("convAmount")?.value || 0),
          rate_pct: Number(document.getElementById("convRate")?.value || 4.5),
        },
      });
      document.getElementById("convResult").innerHTML = `
        <div class="stat-box highlight">
          <div class="stat-label">환산 결과 (연 ${esc(res.rate_pct)}% 적용)</div>
          <div class="stat-val">${won(res.converted_won)}</div>
          <div class="stat-sub">${esc(res.summary)}</div>
        </div>
        <p style="font-size:0.78rem; color:#475569; margin:10px 0 0;">⚖️ ${esc(res.legal_note)}</p>
      `;
    };
    btnConv?.addEventListener("click", () => Bass.withLock(btnConv, runConv, "계산 중..."));

    const btnTax = document.getElementById("btnCalcTax");
    const runTax = async () => {
      const res = await Bass.api(APP_ID, "/calc/tax-credit", {
        method: "POST",
        body: {
          annual_salary: Number(document.getElementById("taxSalary")?.value || 0),
          monthly_rent: Number(document.getElementById("taxRent")?.value || 0),
          months: Number(document.getElementById("taxMonths")?.value || 12),
          is_homeless_head: document.getElementById("taxHomeless")?.value === "true",
        },
      });
      document.getElementById("taxResult").innerHTML = `
        <div class="stat-box ${res.eligible ? "highlight" : ""}">
          <div class="stat-label">${res.eligible ? `예상 연말정산 환급액 (공제율 ${res.credit_rate_pct}%)` : "공제 대상 확인"}</div>
          <div class="stat-val" style="color:${res.eligible ? "var(--primary)" : "var(--rose)"};">${won(res.estimated_refund)}</div>
          <div class="stat-sub">연간 납입 월세 ${won(res.annual_rent_paid)} 중 공제 인정 ${won(res.recognized_rent)}</div>
          <div class="stat-sub" style="margin-top:6px;">${esc(res.reason)}</div>
        </div>
        <p style="font-size:0.78rem; color:#475569; margin:10px 0 0;">📌 ${esc(res.requirements_note)}</p>
      `;
    };
    btnTax?.addEventListener("click", () => Bass.withLock(btnTax, runTax, "계산 중..."));
  }

  // ── 5. Checklist, Law Guide, Post Move-in ─────────────────────────────────────
  function loadChecklistState() {
    try {
      return JSON.parse(localStorage.getItem(CHECKLIST_KEY) || "{}");
    } catch (_) {
      return {};
    }
  }

  function renderChecklist() {
    const body = document.getElementById("checklistBody");
    if (!body || !guidesData) return;
    const saved = loadChecklistState();
    let total = 0;
    let done = 0;

    body.innerHTML = guidesData.checklist.map((grp) => {
      const itemsHtml = grp.items.map((it) => {
        total += 1;
        const checked = Boolean(saved[it.id]);
        if (checked) done += 1;
        return `
          <label class="check-row ${checked ? "checked" : ""}">
            <input type="checkbox" data-check-id="${esc(it.id)}" ${checked ? "checked" : ""}>
            <div>
              <div style="font-weight:800; font-size:0.9rem;">${esc(it.title)}</div>
              <div style="font-size:0.8rem; color:#475569;">${esc(it.desc)}</div>
            </div>
          </label>
        `;
      }).join("");
      return `<div style="margin-bottom:16px;"><h3 style="margin:0 0 8px; font-size:0.96rem; color:var(--primary-dark);">${esc(grp.stage)}</h3>${itemsHtml}</div>`;
    }).join("");

    const pct = total ? Math.round((done / total) * 100) : 0;
    document.getElementById("checklistProgressText").textContent = `${done} / ${total} 완료 (${pct}%)`;
    document.getElementById("checklistProgressBar").style.width = `${pct}%`;

    body.querySelectorAll("[data-check-id]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const next = loadChecklistState();
        next[cb.dataset.checkId] = cb.checked;
        localStorage.setItem(CHECKLIST_KEY, JSON.stringify(next));
        renderChecklist();
      });
    });
  }

  function renderLawAndMovein() {
    if (!guidesData) return;
    const lawBody = document.getElementById("lawBody");
    if (lawBody) {
      lawBody.innerHTML = guidesData.law_guide.map((art) => `
        <div class="stat-box" style="margin-bottom:10px; background:#fff;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">
            <strong style="font-size:0.96rem;">${esc(art.title)}</strong>
            <span class="privacy-pill">${esc(art.badge)}</span>
          </div>
          <div style="font-size:0.86rem; margin-bottom:6px;">${esc(art.summary)}</div>
          <div style="font-size:0.8rem; color:#1d4ed8; background:#eff6ff; padding:7px 10px; border-radius:8px;">💡 실전 팁: ${esc(art.tip)}</div>
        </div>
      `).join("");
    }

    const moveinBody = document.getElementById("moveinBody");
    if (moveinBody) {
      moveinBody.innerHTML = guidesData.post_movein.map((st) => {
        const isDemo = st.link_url === "#demo";
        const linkHtml = isDemo
          ? `<button type="button" class="btn-secondary" data-jump-demo="true" style="padding:5px 10px; font-size:0.78rem;">${esc(st.link_label)} →</button>`
          : `<a href="${esc(st.link_url)}" target="_blank" rel="noopener noreferrer" class="btn-secondary" style="padding:5px 10px; font-size:0.78rem;">${esc(st.link_label)} ↗</a>`;
        return `
          <div class="stat-box" style="margin-bottom:10px; background:#fff;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:5px;">
              <span style="font-size:0.75rem; font-weight:800; color:#fff; background:#0f172a; padding:2px 8px; border-radius:6px;">${esc(st.timing)}</span>
              ${linkHtml}
            </div>
            <div style="font-weight:800; font-size:0.94rem; margin-bottom:4px;">${esc(st.title)}</div>
            <div style="font-size:0.83rem; color:#475569;">${esc(st.desc)}</div>
          </div>
        `;
      }).join("");

      moveinBody.querySelectorAll("[data-jump-demo]").forEach((btn) => {
        btn.addEventListener("click", () => activateTab("demo"));
      });
    }
  }

  // ── 6. OX Quiz & 15s Arcade Mini Game ─────────────────────────────────────────
  function renderQuiz() {
    const box = document.getElementById("quizBody");
    if (!box || !guidesData) return;
    const list = guidesData.quiz || [];
    if (!list.length) return;

    if (quizIndex >= list.length) {
      const pct = Math.round((quizScore / list.length) * 100);
      const grade = pct >= 80 ? "보증금 철벽 수비수 🛡️" : (pct >= 50 ? "임대차 유망주 🌱" : "계약 전 필독 필요 ⚠️");
      box.innerHTML = `
        <div class="stat-box highlight" style="text-align:center; padding:20px;">
          <div style="font-size:1.4rem; font-weight:900;">${esc(grade)}</div>
          <div style="font-size:1.05rem; font-weight:800; margin:8px 0;">${list.length}문항 중 ${quizScore}문항 정답 (${pct}점)</div>
          <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap; margin-top:12px;">
            <button type="button" id="btnRetryQuiz" class="btn-secondary">🔄 다시 풀기</button>
            <button type="button" id="btnShareQuiz" class="btn-emerald">🔗 내 점수 친구에게 공유</button>
          </div>
        </div>
      `;
      document.getElementById("btnRetryQuiz")?.addEventListener("click", () => {
        quizIndex = 0; quizScore = 0; quizAnswered = false; renderQuiz();
      });
      document.getElementById("btnShareQuiz")?.addEventListener("click", async () => {
        const shareUrl = window.location.href.split("#")[0];
        const text = `🛡️ 보증금 지킴이 OX 퀴즈 결과: ${pct}점 (${grade})!\n무료 AI 등기부 진단 & 계산기까지 같이 테스트해 보세요.\n\n👇 무료 체험 링크:\n${shareUrl}`;
        try {
          await navigator.clipboard.writeText(text);
          Bass.updateAppAlert("success", "퀴즈 결과와 링크를 함께 복사했습니다!", "카카오톡 방에 붙여넣어 보세요.");
        } catch (_) {
          Bass.updateAppAlert("warning", "공유 문구", text);
        }
      });
      return;
    }

    const item = list[quizIndex];
    box.innerHTML = `
      <div style="font-size:0.8rem; font-weight:800; color:var(--primary); margin-bottom:6px;">문제 ${quizIndex + 1} / ${list.length} (현재 ${quizScore}점)</div>
      <div style="font-size:0.98rem; font-weight:800; margin-bottom:12px; padding:12px; background:#f8fafc; border-radius:12px; border:1px solid var(--border);">${esc(item.q)}</div>
      <div style="display:flex; gap:10px;">
        <button type="button" class="btn-secondary" data-ox="true" style="flex:1; font-size:1.1rem; min-height:48px;">⭕ 맞다 (O)</button>
        <button type="button" class="btn-secondary" data-ox="false" style="flex:1; font-size:1.1rem; min-height:48px;">❌ 아니다 (X)</button>
      </div>
      <div id="quizFeedback" style="margin-top:10px;"></div>
    `;

    box.querySelectorAll("[data-ox]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (quizAnswered) return;
        quizAnswered = true;
        const pick = btn.dataset.ox === "true";
        const ok = pick === Boolean(item.answer);
        if (ok) quizScore += 1;
        const fb = document.getElementById("quizFeedback");
        fb.innerHTML = `
          <div class="risk-item ${ok ? "risk-info" : "risk-high"}" style="background:${ok ? "#ecfdf5" : "#fff1f2"}; border-color:${ok ? "#34d399" : "#fb7185"}; color:${ok ? "#065f46" : "#9f1239"};">
            <strong>${ok ? "🎉 정답입니다!" : "😅 아쉽네요!"}</strong> ${esc(item.explain)}
          </div>
          <button type="button" id="btnNextQuiz" class="btn-primary" style="margin-top:6px;">${quizIndex + 1 >= list.length ? "최종 결과 보기 →" : "다음 문제 →"}</button>
        `;
        document.getElementById("btnNextQuiz")?.addEventListener("click", () => {
          quizIndex += 1;
          quizAnswered = false;
          if (quizIndex >= list.length) trackEvent("quiz_complete");
          renderQuiz();
        });
      });
    });
  }

  function initArcadeGame() {
    const grid = document.getElementById("arcadeGrid");
    const btnStart = document.getElementById("btnStartGame");
    const bestBadge = document.getElementById("gameBestBadge");
    if (!grid || !btnStart) return;

    const getBest = () => Number(localStorage.getItem(GAME_BEST_KEY) || 0);
    if (bestBadge) bestBadge.textContent = `🏆 최고점: ${getBest()}점`;

    const TILES = [
      { type: "safe", emoji: "🛡️", label: "클린등기", pts: 10 },
      { type: "safe", emoji: "🏠", label: "확정일자", pts: 20 },
      { type: "safe", emoji: "📄", label: "전입신고", pts: 15 },
      { type: "danger", emoji: "💣", label: "압류위험", pts: -15 },
      { type: "danger", emoji: "⚠️", label: "과다근저당", pts: -15 },
      { type: "danger", emoji: "🏚️", label: "신탁주의", pts: -15 },
    ];

    const cells = [];
    grid.innerHTML = "";
    for (let i = 0; i < 9; i++) {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "arcade-cell";
      cell.innerHTML = "⬜<span>대기</span>";
      cell.addEventListener("click", () => {
        if (!gameRunning || !cell.dataset.tileType) return;
        const pts = Number(cell.dataset.tilePts || 0);
        if (cell.dataset.tileType === "safe") {
          gameCombo += 1;
          gameScore += pts + Math.min(10, gameCombo * 2);
        } else {
          gameCombo = 0;
          gameScore = Math.max(0, gameScore + pts);
        }
        document.getElementById("gameScore").textContent = String(gameScore);
        document.getElementById("gameCombo").textContent = String(gameCombo);
        cell.dataset.tileType = "";
        cell.className = "arcade-cell";
        cell.innerHTML = "⬜<span>대기</span>";
      });
      cells.push(cell);
      grid.appendChild(cell);
    }

    function spawnWave() {
      cells.forEach((c) => {
        c.dataset.tileType = "";
        c.className = "arcade-cell";
        c.innerHTML = "⬜<span>대기</span>";
      });
      const count = 3;
      const picks = new Set();
      while (picks.size < count) picks.add(Math.floor(Math.random() * 9));
      picks.forEach((idx) => {
        const t = TILES[Math.floor(Math.random() * TILES.length)];
        const c = cells[idx];
        c.dataset.tileType = t.type;
        c.dataset.tilePts = String(t.pts);
        c.className = `arcade-cell ${t.type}`;
        c.innerHTML = `${t.emoji}<span>${t.label}</span>`;
      });
    }

    function stopGame() {
      gameRunning = false;
      clearInterval(gameTimerId);
      clearInterval(gameTickId);
      btnStart.disabled = false;
      btnStart.textContent = "▶ 다시 도전하기 (15초)";
      const prevBest = getBest();
      if (gameScore > prevBest) {
        localStorage.setItem(GAME_BEST_KEY, String(gameScore));
        if (bestBadge) bestBadge.textContent = `🏆 최고점: ${gameScore}점`;
        Bass.updateAppAlert("success", `신기록 달성! ${gameScore}점`, "실제 계약 전 등기부 AI 진단도 무료로 이용해 보세요.");
      } else {
        Bass.updateAppAlert("success", `게임 종료! ${gameScore}점 획득`, "최고 기록 경신에 다시 도전해 보세요.");
      }
      trackEvent("game_play");
    }

    btnStart.addEventListener("click", () => {
      if (gameRunning) return;
      gameRunning = true;
      gameLeftSec = 15;
      gameScore = 0;
      gameCombo = 0;
      btnStart.disabled = true;
      btnStart.textContent = "게임 진행 중... 빠르게 터치하세요!";
      document.getElementById("gameTimer").textContent = "15";
      document.getElementById("gameScore").textContent = "0";
      document.getElementById("gameCombo").textContent = "0";
      spawnWave();
      gameTickId = setInterval(spawnWave, 950);
      gameTimerId = setInterval(() => {
        gameLeftSec -= 1;
        document.getElementById("gameTimer").textContent = String(Math.max(0, gameLeftSec));
        if (gameLeftSec <= 0) stopGame();
      }, 1000);
    });
  }

  // ── 7. Rent3 Interactive Demo Simulator ───────────────────────────────────────
  function renderDemo() {
    if (!guidesData) return;
    const track = guidesData.rent3_demos[currentDemoTrack];
    if (!track) return;
    const steps = track.steps || [];
    if (currentDemoStep >= steps.length) currentDemoStep = 0;

    const pills = document.getElementById("demoStepPills");
    pills.innerHTML = steps.map((s, idx) => `
      <button type="button" class="demo-pill ${idx === currentDemoStep ? "active" : ""}" data-demo-idx="${idx}">
        ${s.step}. ${esc(s.actor)}
      </button>
    `).join("");
    pills.querySelectorAll("[data-demo-idx]").forEach((b) => {
      b.addEventListener("click", () => {
        currentDemoStep = Number(b.dataset.demoIdx || 0);
        renderDemo();
      });
    });

    const cur = steps[currentDemoStep];
    document.getElementById("demoStage").innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <span style="background:rgba(34,211,238,0.18); color:#22d3ee; font-size:0.76rem; font-weight:800; padding:3px 10px; border-radius:999px;">
          STEP ${cur.step} / ${steps.length} · ${esc(cur.actor)} 화면
        </span>
        <span style="font-size:0.75rem; color:#94a3b8;">${esc(track.title)}</span>
      </div>
      <h3 style="margin:0 0 8px; font-size:1.12rem; color:#fff;">${esc(cur.title)}</h3>
      <p style="margin:0; font-size:0.88rem; color:#e2e8f0; line-height:1.65;">${esc(cur.desc)}</p>
    `;
  }

  function initDemo() {
    document.querySelectorAll("[data-demo-track]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentDemoTrack = btn.dataset.demoTrack;
        currentDemoStep = 0;
        document.querySelectorAll("[data-demo-track]").forEach((b) => b.classList.toggle("active", b === btn));
        renderDemo();
      });
    });
    document.getElementById("btnDemoPrev")?.addEventListener("click", () => {
      const steps = guidesData?.rent3_demos?.[currentDemoTrack]?.steps || [];
      if (!steps.length) return;
      currentDemoStep = (currentDemoStep - 1 + steps.length) % steps.length;
      renderDemo();
    });
    document.getElementById("btnDemoNext")?.addEventListener("click", () => {
      const steps = guidesData?.rent3_demos?.[currentDemoTrack]?.steps || [];
      if (!steps.length) return;
      currentDemoStep = (currentDemoStep + 1) % steps.length;
      trackEvent("demo_step");
      renderDemo();
    });
  }

  // ── Boot ──────────────────────────────────────────────────────────────────────
  async function boot() {
    initTabs();
    if (window.Rent3PromoAudio) window.Rent3PromoAudio.init("registry");
    initPwaAndShare();
    initRegistryDiag();
    initBuildingDiag();
    initLandDiag();
    initCalculators();
    initArcadeGame();
    initDemo();

    try {
      guidesData = await Bass.api(APP_ID, "/guides", { silentMock: true });
      renderChecklist();
      renderLawAndMovein();
      renderQuiz();
      renderDemo();
    } catch (err) {
      Bass.updateAppAlert("error", err.message || "가이드 데이터를 불러오지 못했습니다.", err.hint || "");
    }
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
