/* apps/rent3_tenant/frontend/app.js — 임차인 앱 화면 전환·메뉴 연결·알림 초기화 */
(function () {
  "use strict";
  const T = window.R3T;
  if (!T) return;
  const { params, ME_ADMIN, SVC_TITLES, MENU_VIEWS, elMyhome, elListings, closeDrawer } = T;
  const S = T.state;

  // 마이홈 안의 화면 전환: 해당 서비스 구역만 보이고 위에 '← 내 집' 줄이 나온다
  function applyView() {
    elMyhome.querySelectorAll("section.svc").forEach((sec) => { sec.style.display = sec.dataset.svc === S.svcView ? "" : "none"; });
    const keep = elMyhome.querySelector(".svc-home-only");
    if (keep) keep.style.display = S.svcView === "home" ? "" : "none";
    const back = document.getElementById("svcBack");
    if (back) {
      back.style.display = S.svcView === "home" ? "none" : "flex";
      document.getElementById("svcTitle").textContent = SVC_TITLES[S.svcView] || "";
    }
    clearInterval(S.tnMsgTimer);
    if (S.svcView === "messages") T.loadTenantMessages();
    const tCur = S.mode === "listings" ? "listings" : S.svcView;
    document.querySelectorAll("#tenantBottomNav [data-tview]").forEach((b) => b.classList.toggle("is-active", b.dataset.tview === tCur));
  }

  function setMode(m) {
    S.mode = m;
    document.body.classList.toggle("tn-listings-mode", m === "listings");
    document.getElementById("hdrTitle").textContent = m === "listings" ? "🔍 빈집 찾기" : "🔑 내 집 · 월세 납부 확인";
    elMyhome.style.display = m === "myhome" ? "block" : "none";
    elListings.style.display = m === "listings" ? "block" : "none";
    if (m === "myhome") T.loadMyhome().catch(Bass.showError);
    else T.loadListings().catch(Bass.showError);
  }

  function go(view) {
    S.svcView = SVC_TITLES[view] !== undefined ? view : "home";
    if (S.mode !== "myhome") setMode("myhome");
    else applyView();
    window.scrollTo(0, 0);
  }

  Object.assign(T, { applyView, setMode, go });

  const tnBNav = document.getElementById("tenantBottomNav");
  if (tnBNav) {
    tnBNav.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-tview]");
      if (!btn) return;
      const v = btn.dataset.tview;
      if (v === "listings") {
        setMode("listings");
        document.querySelectorAll("#tenantBottomNav [data-tview]").forEach((b) => b.classList.toggle("is-active", b.dataset.tview === "listings"));
      } else if (v === "contract-pdf") {
        Bass.withLock(btn, async () => {
          if (!S.selectedTenantId) {
            Bass.updateAppAlert("warning", "로그인된 임차인 계약 정보가 없습니다.");
            return;
          }
          let cid = S.activeContract && S.activeContract.id;
          if (!cid) {
            const data = await Bass.api(T.APP_ID, `/myhome/${encodeURIComponent(S.selectedTenantId)}`);
            S.activeContract = data.contract && data.contract.id ? data.contract : null;
            cid = S.activeContract && S.activeContract.id;
          }
          if (!cid) {
            Bass.updateAppAlert("warning", "등록된 계약서 PDF가 없습니다.");
            return;
          }
          await T.openTenantContractPdf(S.selectedTenantId, cid);
        });
      } else {
        go(v);
      }
    });
  }

  Object.entries(MENU_VIEWS).forEach(([id, view]) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", () => {
      closeDrawer();
      if (view === "messages" && window.R3ChatHub && S.tenantChatTid) R3ChatHub.open({ tid: S.tenantChatTid });
      else go(view);
    });
  });

  const bindMenu = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", fn);
  };
  bindMenu("btnMenuListings", () => { closeDrawer(); setMode("listings"); });
  bindMenu("btnSupportChat", () => {
    closeDrawer();
    if (window.R3ChatHub) R3ChatHub.open({ tid: "support:me" });
    else R3Shell.openSupportChat();
  });
  bindMenu("btnMyAccount", () => { closeDrawer(); R3Shell.openAccountSettings(); });
  bindMenu("btnShortcut", () => { closeDrawer(); R3Shell.openShortcutSettings(); });
  bindMenu("btnLessorInvite", () => T.openLessorInviteModal());
  bindMenu("btnBizInfo", () => T.openTenantBizInfoModal().catch(Bass.showError));
  bindMenu("btnSupportSetting", () => { closeDrawer(); R3Shell.openSupportSettings(); });

  R3Shell.watchSupport();
  // 🔔 알림 센터: 정산서·만기 회신·채팅·미납 등 내가 확인할 일을 한곳에 모아 건수로 알린다
  if (window.R3Notify && S.selectedTenantId && !ME_ADMIN) {
    R3Notify.start({
      url: `/api/rent3_tenant/myhome/${encodeURIComponent(S.selectedTenantId)}/notifications`,
      seenUrl: `/api/rent3_tenant/myhome/${encodeURIComponent(S.selectedTenantId)}/notifications/seen`,
      openSupport: () => {
        if (window.R3ChatHub) R3ChatHub.open({ tid: "support:me" });
        else R3Shell.openSupportChat();
      },
      isViewingChat: (it) => {
        const k = String((it && it.kind) || "");
        if (k === "messages") {
          return S.mode === "myhome" && S.svcView === "messages";
        }
        return false;
      },
      openChat: (it) => {
        const k = String((it && it.kind) || "");
        if (k === "messages") {
          if (window.R3ChatHub) {
            R3ChatHub.open({ tid: S.tenantChatTid || "" });
            return true;
          }
          go("messages");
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
  if (params.get("welcome")) {    // 입주 안내 링크로 가입을 마친 직후: 화면을 가리는 큰 모달 대신 상단 슬림 앱 설치 배너 표시
    try { const u = new URL(window.location.href); u.searchParams.delete("welcome"); window.history.replaceState(null, "", u.toString()); } catch (_) { /* 무시 */ }
    setTimeout(() => (R3Shell.showInstallBanner ? R3Shell.showInstallBanner() : R3Shell.installHelp()), 400);
  }

  setMode(S.mode);
})();
