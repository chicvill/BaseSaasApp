const CACHE_NAME = 'mqnet-promo-v5';
const APP_SHELL = [
  '/mqnet_promo/',
  '/mqnet_promo/index.html',
  '/mqnet_promo/app.js',
  '/mqnet_promo/manifest.json',
  '/mqnet_promo/icon-192.png',
  '/mqnet_promo/icon-512.png',
  '/mqnet_promo/manual.html',
  '/shared/ui/bass.js'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) {
    return;
  }
  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then((res) => {
        if (res && res.status === 200 && url.pathname.startsWith('/mqnet_promo/')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
