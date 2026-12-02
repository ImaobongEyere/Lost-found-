// Bump CACHE whenever this file's caching rules change; old caches are deleted on activate.
const CACHE = 'ownerfound-v2';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Leave cross-origin requests (Supabase, map tiles, CDNs, Paystack) to the browser.
  if (url.origin !== self.location.origin) return;

  // Pages: network first so new deploys show up; fall back to the cached shell offline.
  // Only the app itself is stored as the shell, never the privacy/terms pages.
  if (req.mode === 'navigate') {
    const isApp = url.pathname === '/' || url.pathname === '/index.html';
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && isApp) {
            const clone = res.clone();
            caches.open(CACHE).then((c) => c.put('/', clone));
          }
          return res;
        })
        .catch(() => (isApp ? caches.match('/') : Response.error()))
    );
    return;
  }

  // Vite's hashed build assets never change, so cache-first is safe for them.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE).then((c) => c.put(req, clone));
            }
            return res;
          })
      )
    );
  }
  // Everything else (manifest, icons, robots, sitemap) goes straight to the network.
});
