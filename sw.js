// Service worker: offline support. Network first, so online clients always get
// the current files; the cache is the offline fallback. Bump CACHE_VERSION when
// files are added or removed so the precache list is refreshed.
const CACHE_VERSION = 'rbfd-map-v57';

const CORE_ASSETS = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/districts.js',
  './js/map.js',
  './js/quiz.js',
  './js/builder.js',
  './js/mapImporter.js',
  './js/storage.js',
  './js/renames.js',
  './data/d1/streets.json',
  './data/d1/map.svg',
  './data/d2/streets.json',
  './data/d2/map.svg',
  './showdown.html',
  './showdown.webmanifest',
  './css/showdown.css',
  './js/showdown/app.js',
  './js/showdown/game.js',
  './js/showdown/store.js',
  './js/showdown/streetMaps.js',
  './data/showdown/default-board.json',
  './buzz.html',
  './css/buzz.css',
  './js/showdown/buzz.js',
  './js/showdown/live.js',
  './js/showdown/bank.js',
  './js/showdown/bankUi.js',
  './js/showdown/firebase-config.js',
  './js/vendor/qrcode.js',
  './manifest.webmanifest',
  './icon.svg',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(cache => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const sameOrigin = new URL(event.request.url).origin === self.location.origin;
  if (!sameOrigin) return;            // e.g. the Firebase SDK: straight to the network
  // Network first, cache as the offline fallback: online, every load gets the
  // current code (live games need the host, TV and phones on the same version).
  // `no-cache` revalidates with the server (a cheap 304 when unchanged), so
  // GitHub Pages' 10-minute browser caching can't serve stale code either.
  const req = event.request.mode === 'navigate'
    ? new Request(event.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(event.request, { cache: 'no-cache' });
  event.respondWith(
    fetch(req).then(resp => {
      if (resp.ok) {
        const clone = resp.clone();
        caches.open(CACHE_VERSION).then(c => c.put(event.request, clone));
      }
      return resp;
    }).catch(() => caches.match(event.request).then(cached => cached || Response.error()))
  );
});
