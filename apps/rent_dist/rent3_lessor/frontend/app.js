/* apps/rent_dist/rent3_lessor/frontend/app.js — 대시보드 갱신, 탭 라우팅, 헤더 시계, 서랍 메뉴 바인딩 오케스트레이터. */
(function () {
  "use strict";
  const L = window.R3L;
  if (!L) return;

  const {
    APP_ID, VIA_PIN, PIN_TABS, TAB_TITLES, elTabContent, state: S,
    buildMenu, fmtWon, pinLimit, applyPinBar, fullLogin, closeDrawer, openModal,
  } = L;

  // 날짜·시각을 🔔·로그아웃 묶음 바로 위(오른쪽 끝)에 둔다: ☰ 이 있는 머리줄에 오른쪽 세로 묶음(시각 위, 🔔·로그아웃 아래)을 만든다.
  (function placeClockAboveBell() {
    const put = () => {
      const bell = document.querySelector(".r3-bell:not(.r3-bell--float)"), clk = document.getElementById("bldgClock");
      if (!bell || !clk || !bell.parentNode) return false;
      const target = bell.parentNode.classList.contains("r3-hdr-actions") ? bell.parentNode : bell;
      if (target.parentNode && target.parentNode.classList.contains("r3-hdr-right")) return true;
      const oldClkWrap = clk.parentNode;
      const col = document.createElement("div");
      col.className = "r3-hdr-right";
      col.style.cssText = "display:flex;flex-direction:column;align-items:flex-end;gap:1px;flex:none;margin-left:auto;";
      target.parentNode.insertBefore(col, target);
      target.style.marginLeft = "0";
      col.appendChild(clk);
      col.appendChild(target);
      if (oldClkWrap && oldClkWrap !== col && !oldClkWrap.textContent.trim() && !oldClkWrap.querySelector("button,a,input,select")) {
        oldClkWrap.style.display = "none";
      }
      return true;
    };
    if (put()) return;
    const hdr = document.querySelector("header.bass-card") || document.body;
    const mo = new MutationObserver(() => { if (put()) mo.disconnect(); });
    mo.observe(hdr, { childList: true, subtree: true });
    setTimeout(() => mo.disconnect(), 15000);
  })();
  const tickClock = R3Shell.startClock(document.getElementById("bldgTitle"), () => S.hdrName, document.getElementById("bldgClock"));

  async function refresh() {
    const qAsOf = S.selectedAsOfDate ? `&as_of_date=${encodeURIComponent(S.selectedAsOfDate)}` : "";
    try {
      S.dash = await Bass.api(APP_ID, `/dashboard?branch=${encodeURIComponent(S.currentBranch)}${qAsOf}`);
    } catch (e) {
      // 관리인 로그인 상태로 임대인 주소(홈 화면 아이콘·즐겨찾기)를 직접 연 경우: 서버가 거절하므로 관리인 화면으로 보낸다
      if (R3Shell.isAdminSession() && !R3Shell.isAdminProxy() && (e.status === 403 || String(e.message || "").includes("원격 지원"))) {
        if (window.R3Back && R3Back.leaving) R3Back.leaving();
        window.location.replace("/rent3_admin/");
        return new Promise(() => {});
      }
      throw e;
    }
    document.getElementById("poolRevBadge").textContent = `JSON Pool v${S.dash.pool_revision}`;
    const mailOn = !!(S.dash.features && S.dash.features.mail);
    const bld = S.dash.building || {};
    const opFlags = S.dash.operating_flags || (window.R3ModesMeta ? window.R3ModesMeta.computeModeFlags(bld) : {});
    const regOn = Boolean(opFlags.reg_on ?? bld.is_registered_rental);
    const corpOn = Boolean(opFlags.corp_on);
    const profMods = Array.isArray(opFlags.modules) && opFlags.modules.length ? opFlags.modules : null;
    const modeFlags = opFlags.mode_flags || {};
    const modeSig = Object.keys(modeFlags).filter((k) => modeFlags[k]).join(",");
    const nextMenuKey = `${mailOn ? 1 : 0}:${regOn ? 1 : 0}:${corpOn ? 1 : 0}:${profMods ? profMods.join(",") : "*"}:${modeSig}`;
    if (nextMenuKey !== S.MENU_KEY) {
      S.MAIL_ON = mailOn;
      S.REG_ON = regOn;
      S.CORP_ON = corpOn;
      S.MODULES = profMods;
      S.MODE_FLAGS = modeFlags;
      S.MENU_KEY = nextMenuKey;
      R3Shell.renderMenu(document.querySelector("[data-r3-drawer]"), buildMenu());
      bindDrawerActions();
    }
    const bnav = document.getElementById("lessorBottomNav");
    if (bnav && L.modOn) {
      const expBtn = bnav.querySelector('[data-ltab="expense"]');
      const opsBtn = bnav.querySelector('[data-ltab="ops"]');
      if (expBtn) expBtn.style.display = L.modOn("expenses_ai") ? "" : "none";
      if (opsBtn) opsBtn.style.display = L.modOn("tenant_chat") ? "" : "none";
    }
    updateBottomNavBadges();
    L.renderFranchiseBanner();
    applyPinBar();

    const b = S.dash.building || {};
    const l = S.dash.lessor || {};
    S.hdrName = `${b.building_name || ""}${l.username ? `[${l.username}]` : ""}`;
    tickClock();
    R3Shell.proxyBanner(`${b.building_name || ""} ${S.selRoomNo ? S.selRoomNo + "호 " : ""}(임대인 입장)`);

    const fin = S.dash.financial_summary || {};
    const ymMonth = Number((S.dash.target_ym || "").slice(5, 7)) || (new Date().getMonth() + 1);
    const mTarget = Number(S.dash.monthly_target || 0);
    const mPaid = Number(S.dash.monthly_collected || 0);
    const mRate = Number(S.dash.monthly_collection_rate ?? (mTarget > 0 ? Math.round((mPaid * 100) / mTarget) : 0));
    const mDueSoon = Number(S.dash.monthly_due_soon ?? S.dash.total_due_soon_branch ?? 0);
    const totalOverdue = S.dash.total_overdue_branch != null ? Number(S.dash.total_overdue_branch) : Number(S.dash.total_unpaid_branch || 0);
    const mOverdue = S.dash.monthly_overdue != null ? Number(S.dash.monthly_overdue) : Math.max(0, Number(S.dash.monthly_unpaid || 0) - mDueSoon);
    const priorOverdue = Math.max(0, totalOverdue - mOverdue);
    const occRooms = Number(fin.occupied_rooms || 0);
    const totRooms = Number(fin.total_rooms || 0);
    const occPct = Math.max(0, Math.min(100, Number(fin.occupancy_rate || 0)));
    const paidPct = Math.max(0, Math.min(100, mRate));
    const dueSoonPct = mTarget > 0 ? Math.max(0, Math.min(100, Math.round((mDueSoon * 100) / mTarget))) : 0;
    const overduePct = mTarget > 0 ? Math.max(0, Math.min(100, Math.round((mOverdue * 100) / mTarget))) : 0;
    const overdueColor = (mOverdue > 0 || priorOverdue > 0) ? "var(--err)" : "var(--ok)";
    const priorHtml = priorOverdue > 0
      ? `<div class="r3-kpi__sub" style="color:var(--err);">이월 +${fmtWon(priorOverdue)}</div>`
      : "";
    const kpiEl = document.getElementById("kpiGrid");
    kpiEl.classList.add("r3-kpi-compact");
    kpiEl.innerHTML =
      `<div class="r3-kpi r3-kpi--split">` +
        `<div class="r3-kpi__half" aria-label="${ymMonth}월 목표액"><span class="r3-kpi__lbl">🎯 ${ymMonth}월 목표</span><strong class="r3-kpi__val">${fmtWon(mTarget)}</strong></div>` +
        `<div class="r3-kpi__half r3-kpi__half--occ"><span class="r3-kpi__lbl">🏢 가동률</span><strong class="r3-kpi__val">${occRooms}/${totRooms}실(${occPct}%)</strong></div>` +
      `</div>` +
      `<div class="r3-kpi r3-kpi--ok" title="수납액">` +
        `<span class="r3-kpi__lbl">💰 수납액 <em>${mRate}%</em></span>` +
        `<strong class="r3-kpi__val" style="color:var(--ok);">${fmtWon(mPaid)}</strong>` +
      `</div>` +
      `<div class="r3-kpi ${mDueSoon > 0 ? "r3-kpi--warn" : ""}" title="대기액 (납입일 이전/까지)">` +
        `<span class="r3-kpi__lbl">⏳ 대기액${mTarget > 0 ? ` <em>${dueSoonPct}%</em>` : ""}</span>` +
        `<strong class="r3-kpi__val" style="color:${mDueSoon > 0 ? "#B45309" : "var(--muted)"};">${fmtWon(mDueSoon)}</strong>` +
      `</div>` +
      `<div class="r3-kpi ${(mOverdue > 0 || priorOverdue > 0) ? "r3-kpi--err" : "r3-kpi--ok"}" title="미납액 (납입일 경과)">` +
        `<span class="r3-kpi__lbl">❗ 미납액${mTarget > 0 ? ` <em>${overduePct}%</em>` : ""}</span>` +
        `<strong class="r3-kpi__val" style="color:${overdueColor};">${fmtWon(mOverdue)}</strong>` +
        `${priorHtml}` +
      `</div>`;

    renderTab();
  }

  function switchTab(tabName) {
    if (tabName !== "messages") { S.msgRoom = ""; }
    if (tabName === "tax" && S.currentTab !== "tax") { S.taxMonth = 0; }
    S.currentTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === tabName));
    document.querySelectorAll("#lessorBottomNav [data-ltab]").forEach((b) => b.classList.toggle("is-active", b.dataset.ltab === tabName));
    renderTab();
    if (window.R3VoiceGuide) window.R3VoiceGuide.say(`lessor.tab_${tabName}`);
  }

  function renderTab() {
    if (!S.dash) return;
    const MAIL_ON = S.MAIL_ON;
    if (S.currentTab !== "ledger" && !TAB_TITLES[S.currentTab]) S.currentTab = "ledger";
    if (S.currentTab === "mail" && !MAIL_ON) S.currentTab = "ledger";
    if (VIA_PIN && !PIN_TABS.includes(S.currentTab)) S.currentTab = "ledger";
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === S.currentTab));
    document.getElementById("backBar").hidden = S.currentTab === "ledger";
    document.getElementById("backTitle").textContent = TAB_TITLES[S.currentTab] || "";
    if (S.currentTab === "ledger") L.renderLedgerTab();
    else if (S.currentTab === "broker") L.renderBrokerTab();
    else if (S.currentTab === "tax") L.renderTaxTab();
    else if (S.currentTab === "ops") L.renderOpsTab();
    else if (S.currentTab === "expiry") L.renderExpiryTab();
    else if (S.currentTab === "notice") L.renderNoticeTab();
    else if (S.currentTab === "messages") L.renderMessagesTab();
    else if (S.currentTab === "bldgtax") L.renderBldgTaxTab();
    else if (S.currentTab === "mail") L.renderMailTab();
    else if (S.currentTab === "rooms") L.renderRoomsTab();
    else if (S.currentTab === "registry") {
      S.regOpen = true;
      L.renderRoomsTab();
      const rc = document.getElementById("regCard");
      if (rc) rc.scrollIntoView({ block: "start" });
    }
    pinLimit(elTabContent);
    if (window.R3Back) R3Back.screen(S.currentTab, "ledger", switchTab);
  }

  function bindDrawerActions() {
    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (!el || el.dataset.bound === "1") return;
      el.dataset.bound = "1";
      el.addEventListener("click", () => { closeDrawer(); fn(); });
    };
    bind("btnSupportChat", () => {
      if (window.R3ChatHub) R3ChatHub.open({ tid: "support:me" });
      else R3Shell.openSupportChat();
    });
    bind("btnSupportSetting", () => R3Shell.openSupportSettings());
    bind("btnMyAccount", () => R3Shell.openAccountSettings());
    bind("btnShortcut", () => R3Shell.openShortcutSettings());
    bind("btnFullLogin", () => fullLogin());
    bind("btnEditBuilding", () => L.showBuildingModal());
    bind("btnRegContracts", () => L.showRegisteredContractsModal());
    bind("btnObligation", () => L.showObligationModal());
    bind("btnModeCoOwner", () => L.showCoOwnerModal && L.showCoOwnerModal().catch(Bass.showError));
    bind("btnModeCommercial", () => L.showCommercialModal && L.showCommercialModal().catch(Bass.showError));
    bind("btnModeEntrusted", () => L.showEntrustedModal && L.showEntrustedModal().catch(Bass.showError));
    bind("btnModeShortTerm", () => L.showShortTermModal && L.showShortTermModal().catch(Bass.showError));
    bind("btnModeSpecial", () => L.showSpecialAssetsModal && L.showSpecialAssetsModal().catch(Bass.showError));
    bind("btnModePublic3", () => L.showPublicThreePartyModal && L.showPublicThreePartyModal().catch(Bass.showError));
    bind("btnModeNonprofit", () => L.showNonprofitModal && L.showNonprofitModal().catch(Bass.showError));
    bind("btnLedgerCsv", () => L.showLedgerCsvModal());
    bind("btnTaxInvoice", () => L.goTaxView("invoice"));
    bind("btnTaxVat", () => L.goTaxView("vat"));
    bind("btnTaxIncome", () => L.goTaxView("income"));
    bind("btnTaxExpense", () => L.goTaxView("expense"));
    bind("btnExpenseInput", () => L.showExpenseModal().catch(Bass.showError));
    bind("btnAiQuery", () => L.showLessorAiModal());
    bind("btnMgmtFee", () => L.showMgmtFeeModal().catch(Bass.showError));
    bind("btnFeeEvidence", () => L.showFeeEvidenceModal().catch(Bass.showError));
    bind("btnBizRegModal", () => L.showBizRegModal().catch(Bass.showError));
    bind("btnConnectMsg", () => {
      L.showInviteSender().catch((err) => {
        const body = openModal("📨 기존 임차인 앱 연결 안내", `<div style="font-size:14.5px;line-height:1.7;">창을 여는 중 문제가 생겼습니다.<br><strong>${Bass.escapeHtml((err && err.message) || String(err))}</strong><br><span class="bass-muted">${Bass.escapeHtml((err && err.hint) || "화면을 새로고침(PC: Ctrl+Shift+R)한 뒤 다시 눌러 주세요.")}</span></div>
          <button id="ivRetry" class="bass-btn bass-btn--primary" type="button" style="min-height:48px;margin-top:10px;">다시 시도</button>`);
        body.querySelector("#ivRetry").addEventListener("click", () => {
          const b = document.getElementById("btnConnectMsg");
          if (b) b.click();
        });
      });
    });
  }

  const bNav = document.getElementById("lessorBottomNav");
  if (bNav) {
    bNav.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ltab]");
      if (!btn) return;
      if (btn.dataset.ltab === "expense") {
        // 지출경비는 화면을 옮기지 않고 입력 창만 띄운다
        if (VIA_PIN) { Bass.updateAppAlert("warning", "지출경비 입력은 아이디·비밀번호로 로그인해야 할 수 있습니다."); return; }
        L.showExpenseModal().catch(Bass.showError);
        return;
      }
      switchTab(btn.dataset.ltab);
    });
  }
  document.getElementById("tabBar").addEventListener("click", (e) => {
    const btn = e.target.closest(".tab-btn");
    if (!btn) return;
    if (btn.dataset.tab === "messages" && window.R3ChatHub) {
      R3ChatHub.open({});
      return;
    }
    switchTab(btn.dataset.tab);
  });
  document.getElementById("btnBackLedger").addEventListener("click", () => switchTab("ledger"));

  function setBottomBadge(tabKey, count, titleText) {
    const bnav = document.getElementById("lessorBottomNav");
    if (!bnav) return;
    const btn = bnav.querySelector(`[data-ltab="${tabKey}"]`);
    if (!btn) return;
    let badge = btn.querySelector(".r3-bnav-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "r3-bnav-badge";
      badge.setAttribute("aria-hidden", "true");
      btn.appendChild(badge);
    }
    const n = Math.max(0, Number(count) || 0);
    if (n > 0) {
      badge.textContent = n > 99 ? "99+" : String(n);
      badge.hidden = false;
      if (titleText) btn.title = `${titleText} (${n}건)`;
    } else {
      badge.textContent = "";
      badge.hidden = true;
      btn.title = titleText || "";
    }
  }

  function updateBottomNavBadges() {
    const ab = (S.dash && S.dash.action_badges) || {};
    setBottomBadge("ledger", ab.ledger || 0, "수납 · 미납 건");
    setBottomBadge("expense", ab.expense || 0, "지출경비 · 증빙 미첨부·미결재");
    setBottomBadge("expiry", ab.expiry || 0, "만기 · 확인 필요");
    setBottomBadge("ops", ab.ops || 0, "A/S 접수 · 미처리");
    setBottomBadge("tax", ab.tax || 0, "세무 · 세금계산서 미발행·미비");

    // 법인 건물이면 미결재·반려 결재 건수도 지출경비 빨간 배지에 합산 (중복 제외)
    if (S.CORP_ON && S.dash && !VIA_PIN) {
      const curYr = String((S.dash.today || "").slice(0, 4) || new Date().getFullYear());
      const missingIds = new Set(
        ((S.dash.outlays) || [])
          .filter((o) => String(o.expense_date || "").startsWith(curYr) && !(o.receipt_files && o.receipt_files.length))
          .map((o) => o.id)
      );
      Bass.api("rent3_corp", `/approvals?branch=${encodeURIComponent(S.currentBranch)}`).then((res) => {
        const needSt = new Set(["NONE", "DRAFT", "REQUESTED", "REJECTED", "AMOUNT_CHANGED"]);
        let extra = 0;
        ((res && res.items) || []).forEach((it) => {
          if (needSt.has(String(it.status || "")) && !missingIds.has(it.expense_id)) extra += 1;
        });
        const totalExp = Number(ab.expense || 0) + extra;
        if (S.dash && S.dash.action_badges) S.dash.action_badges.expense_corp_extra = extra;
        setBottomBadge("expense", totalExp, "지출경비 · 증빙 미첨부·미결재");
      }).catch(() => {});
    }
  }

  Object.assign(L, { refresh, switchTab, renderTab, updateBottomNavBadges });
  bindDrawerActions();
  // 🔔 알림 센터: 채팅·정산·A/S·연결 요청 등 내가 처리할 일을 한곳에 모아 건수로 알린다
  if (window.R3Notify && !VIA_PIN && !window.sessionStorage.getItem("r3_corp_task")) {   // 법인 화면에서 넘어온 입력은 알림창이 가리지 않게
    R3Notify.start({
      url: `/api/rent3_lessor/notifications?branch=${encodeURIComponent(S.currentBranch)}`,
      seenUrl: "/api/rent3_lessor/notifications/seen",
      seenBody: { branch: S.currentBranch },
      openSupport: () => {
        if (window.R3ChatHub) R3ChatHub.open({ tid: "support:me" });
        else R3Shell.openSupportChat();
      },
      isViewingChat: (it) => {
        const k = String((it && it.kind) || "");
        if (k.indexOf("messages:") === 0) {
          const room = k.slice("messages:".length);
          return S.currentTab === "messages" && String(S.msgRoom || "") === room;
        }
        return false;
      },
      openChat: (it) => {
        const k = String((it && it.kind) || "");
        if (k.indexOf("messages:") === 0) {
          const room = k.slice("messages:".length);
          if (window.R3ChatHub) {
            R3ChatHub.open({ tid: `room:${S.currentBranch}:${room}` });
            return true;
          }
          S.msgRoom = room;
          switchTab("messages");
          return true;
        }
        if (k === "support" && window.R3ChatHub) {
          R3ChatHub.open({ tid: "support:me" });
          return true;
        }
        return false;
      },
    });
  }
  const _qp = new URLSearchParams(window.location.search);
  const _initTab = (_qp.get("tab") || "").trim();
  const _initRoom = (_qp.get("room") || "").trim();
  const _initPreRoom = (_qp.get("precontract") || "").trim();
  if (_qp.get("view") === "expense") S.taxView = "expense";
  if (_initRoom) S.listingTargetRoomNo = _initRoom;
  if (_initTab && (TAB_TITLES[_initTab] || _initTab === "ledger")) S.currentTab = _initTab;
  // 법인 화면에서 넘어온 입력: 입력 창을 열고, 창을 닫으면 법인 화면으로 돌아간다
  let corpTask = null;
  try {
    corpTask = JSON.parse(window.sessionStorage.getItem("r3_corp_task") || "null");
    window.sessionStorage.removeItem("r3_corp_task");
  } catch (_) {}
  async function runCorpTask(t) {
    if (t.type === "expense") {
      await L.showExpenseModal();
      S.corpApprovalId = t.approval_id || 0;
      const put = (id, v) => { const el = document.getElementById(id); if (el && v) el.value = v; };
      const cat = document.getElementById("outCat");
      if (cat && [...cat.options].some((o) => o.value === t.category)) cat.value = t.category;
      put("outDate", t.expense_date);
      put("outTitle", t.title);
      put("outAmt", t.amount);
      put("outVendor", t.vendor);
      put("outEvid", { TAX_INVOICE: "TAX_INVOICE", CARD: "CARD", CASH_RECEIPT: "CASH_RECEIPT", INVOICE: "EXEMPT", RECEIPT: "SIMPLE_RECEIPT", NONE: "SIMPLE_RECEIPT" }[t.evidence_type]);
    } else if (t.room) {
      L.openRoomModal(t.room);
    }
    if (!document.getElementById("r3Modal")) return;
    const watch = new MutationObserver(() => {
      if (document.getElementById("r3Modal")) return;
      watch.disconnect();
      S.corpApprovalId = 0;
      if (window.R3Back && R3Back.leaving) R3Back.leaving();
      setTimeout(() => window.location.replace("/rent3_corp/"), 300);
    });
    watch.observe(document.body, { childList: true });
  }
  refresh().then(() => {
    if (corpTask) return runCorpTask(corpTask);
    if (_initPreRoom && typeof L.showSmartContractModal === "function") {
      try {
        _qp.delete("precontract");
        const nextQs = _qp.toString();
        window.history.replaceState({}, "", window.location.pathname + (nextQs ? `?${nextQs}` : ""));
      } catch (_) {}
      L.showSmartContractModal(_initPreRoom);
    } else if (!VIA_PIN && typeof L.checkAutoActionModals === "function") {
      L.checkAutoActionModals();
    }
  }).catch(Bass.showError);
  if (!VIA_PIN && !corpTask) {
    setInterval(() => {
      if (document.visibilityState === "visible" && typeof L.checkAutoActionModals === "function") {
        L.checkAutoActionModals();
      }
    }, 6000);
  }
  L.watchConnect();
})();
