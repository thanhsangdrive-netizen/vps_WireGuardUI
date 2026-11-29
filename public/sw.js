// Service worker: makes WireGuard UI installable and lets the app shell open without a network.
//
// Rules, in order of importance:
//   1. Never cache /api: configs, keys and account data always come from the server.
//   2. Static files are network-first, so an update shows up on the next load; the cached copy is
//      only used when the server cannot be reached.
//   3. Offline, any app page opens the cached shell, which then says it cannot reach the server.
//      Share links (/s/...) are never answered with the admin shell.

const CACHE = 'wgui-shell-v1';
const SHELL = [
  '/index.html',
  '/css/app.css',
  '/css/saas.css',
  '/js/theme.js',
  '/js/app.js',
  '/logo.svg',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
];
const STATIC = /^\/(css|js|icons)\/|^\/(logo|logo-wordmark|favicon)\.svg$|^\/manifest\.webmanifest$/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic' && !fallbackUrl) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(fallbackUrl || request);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    if (url.pathname.startsWith('/s/')) return;
    event.respondWith(networkFirst(request, '/index.html'));
    return;
  }
  if (STATIC.test(url.pathname)) event.respondWith(networkFirst(request));
});
