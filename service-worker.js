/**
 * Yaren service worker.
 * - Precaches the app shell so Hamdast opens instantly and offline.
 * - Same-origin files: stale-while-revalidate (fast, and quietly updates).
 * - Google Fonts: cache-first.
 * - AI API calls (POST) are never cached and never touched.
 * Bump CACHE when you ship changes.
 */
const CACHE = 'yaren-v5.0.0'; // bump on every release so installed phones pick up new files
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './js/lock.js',
  './js/canvas.js',
  './css/app.css',
  './css/spatial.css',
  './js/orb.js',
  './js/ledger.js',
  './js/ledger-ui.js',
  './js/app.js',
  './js/ai.js',
  './js/config.js',
  './js/i18n.js',
  './js/memory.js',
  './js/onboarding.js',
  './js/speech.js',
  './js/ui-helpers.js',
  './js/vault.js',
  './js/safety.js',
  './js/places.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // AI requests pass straight through
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const network = fetch(req)
          .then((res) => { if (res.ok) cache.put(req, res.clone()); return res; })
          .catch(() => cached || (req.mode === 'navigate' ? cache.match('./index.html') : undefined));
        return cached || network;
      }),
    );
    return;
  }

  if (url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
      }),
    );
  }
});
