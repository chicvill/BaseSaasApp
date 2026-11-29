/* apps/equip_rent/equip_portal/frontend/pwa.js — 서비스워커 등록 · 홈 화면 설치 프롬프트 (TWA 패키징 시에도 동일 manifest 사용). */
(function (global) {
  "use strict";
  let deferred = null;
  global.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; });
  async function promptInstall() {
    if (!deferred) return { outcome: "unavailable" };
    const ev = deferred; deferred = null;
    try { await ev.prompt(); return (await ev.userChoice) || { outcome: "dismissed" }; } catch (_) { return { outcome: "dismissed" }; }
  }
  if ("serviceWorker" in navigator) {
    global.addEventListener("load", () => { navigator.serviceWorker.register("/equip_portal/sw.js").catch(() => {}); });
  }
  global.ERPwa = { promptInstall, canInstall: () => Boolean(deferred) };
})(window);
