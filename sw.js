/*
 * Service Worker for Ready to Wake.
 * Caches only the same-origin app shell so the bedroom display can reload
 * reliably even during temporary Wi-Fi outages. Cross-origin config requests
 * (Google Apps Script / Google Sheets) are never cached here.
 */
const CACHE_NAME = 'ready-to-wake-shell-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './css/base.css',
  './css/display.css',
  './css/admin.css',
  './js/config-source.js',
  './js/schema.js',
  './js/schedule.js',
  './js/sync.js',
  './js/clock-view.js',
  './js/display.js',
  './js/admin.js',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png'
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

  // Network-first for app shell files so deploys propagate quickly while
  // keeping full offline reload support on the bedroom phone.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true }))
  );
});
