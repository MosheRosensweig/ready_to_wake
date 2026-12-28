/*
 * Service Worker for Ready to Wake (Display Mode & Admin Mode PWAs).
 * Caches only the same-origin app shell so both phones can launch and reload
 * offline. Cross-origin config requests (Google Apps Script / Google Sheets)
 * are never cached here.
 */
const APP_VERSION = '39';
const CACHE_NAME = `ready-to-wake-shell-v${APP_VERSION}`;

const SHELL_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './manifest-admin.json',
  `./css/base.css?v=${APP_VERSION}`,
  `./css/display.css?v=${APP_VERSION}`,
  `./css/admin.css?v=${APP_VERSION}`,
  `./js/config-source.js?v=${APP_VERSION}`,
  `./js/schema.js?v=${APP_VERSION}`,
  `./js/schedule.js?v=${APP_VERSION}`,
  `./js/sync.js?v=${APP_VERSION}`,
  `./js/clock-view.js?v=${APP_VERSION}`,
  `./js/display.js?v=${APP_VERSION}`,
  `./js/admin.js?v=${APP_VERSION}`,
  './assets/icon.svg',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable-512.png',
  './assets/admin-icon.svg',
  './assets/admin-icon-180.png',
  './assets/admin-icon-192.png',
  './assets/admin-icon-512.png',
  './assets/admin-icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    // Always bypass SW for external config endpoints (Apps Script, Google Sheets).
    return;
  }

  // Revalidate same-origin shell requests so deploys never serve mismatched HTML/JS.
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        const loose = await caches.match(request, { ignoreSearch: true });
        if (loose) return loose;
        if (request.mode === 'navigate') {
          const fallbackPage = url.pathname.endsWith('admin.html') ? './admin.html' : './index.html';
          return caches.match(fallbackPage, { ignoreSearch: true });
        }
        return undefined;
      })
  );
});
