/* apps/equip_rent/equip_portal/frontend/sw.js — EquipRent Network-First PWA Service Worker.
 * 1) /api/* 와 GET 이외 요청은 가로채지 않는다(계약·수납 데이터는 항상 서버 실시간).
 * 2) HTML·JS·CSS 는 서버 최신본 우선(Network-First), 실패 시 캐시 → 그래도 없으면 오프라인 안내.
 */
const CACHE = "equip-rent-v1";
const PRECACHE = ["/equip_portal/icons/icon-192.png", "/equip_portal/icons/icon-512.png", "/equip_portal/er.css", "/equip_portal/er.js"];
const OFFLINE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EquipRent — 오프라인</title><style>body{margin:0;font-family:system-ui,sans-serif;background:#f8fafc;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px}
.b{max-width:420px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:22px;text-align:center}h1{font-size:18px}p{font-size:14px;color:#475569}
button{width:100%;padding:12px;border:0;border-radius:12px;background:#d97706;color:#fff;font-size:15px;font-weight:800}</style></head>
<body><div class="b"><h1>📡 인터넷 연결을 확인해 주세요</h1><p>EquipRent 는 계약·가동일지·수납 데이터를 실시간으로 동기화하기 위해 인터넷 연결이 필요합니다.</p>
<button type="button" onclick="location.reload()">🔄 다시 시도</button></div></body></html>`;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok && /\.(css|js|png|json)$/.test(url.pathname)) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || (req.mode === "navigate"
      ? new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } })
      : Response.error())))
  );
});
