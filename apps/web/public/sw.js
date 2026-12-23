const CACHE_NAME = 'syncchess-v2';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './fonts/GoogleSansFlex.ttf',
  './pieces/wP.svg',
  './pieces/wN.svg',
  './pieces/wB.svg',
  './pieces/wR.svg',
  './pieces/wQ.svg',
  './pieces/wK.svg',
  './pieces/bP.svg',
  './pieces/bN.svg',
  './pieces/bB.svg',
  './pieces/bR.svg',
  './pieces/bQ.svg',
  './pieces/bK.svg',
  './sounds/Move.mp3',
  './sounds/Capture.mp3',
  './sounds/Confirmation.mp3',
  './sounds/GenericNotify.mp3',
  './sounds/Error.mp3',
  './sounds/LowTime.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return (
    url.pathname.includes('/pieces/') ||
    url.pathname.includes('/sounds/') ||
    url.pathname.includes('/fonts/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('/favicon.svg')
  );
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (isStaticAsset(url)) {
    // Cache-first for static media/fonts/icons
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return resp;
        });
      }),
    );
    return;
  }

  // Network-first for HTML, JS, CSS, worker scripts, and manifest
  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return resp;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html'))),
  );
});
