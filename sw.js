// NEXUS service worker
// Cache identity and inventory are injected from shipped content by the build.
const CACHE_VERSION = '__NEXUS_CACHE_NAME__';
const NETWORK_TIMEOUT_MS = 10000;

async function offlinePage(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const path = new URL(request.url).pathname;
  const alias = path === '/' ? '/index.html' : !path.split('/').pop().includes('.') ? path.replace(/\/$/, '') + '/index.html' : null;
  return (alias && await caches.match(alias)) || (!path.split('/').pop().includes('.') && await caches.match(path.replace(/\/$/, '') + '.html')) || await caches.match('/offline.html');
}

function cacheResponse(request, response) {
  return caches.open(CACHE_VERSION)
    .then((cache) => cache.put(request, response))
    .catch((error) => console.warn('[NEXUS SW] cache update failed', error));
}

function fetchWithTimeout(request) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);

  return fetch(request, { signal: controller.signal })
    .then(async (response) => {
      if (typeof response.arrayBuffer !== 'function') return response;
      await response.clone().arrayBuffer();
      return response;
    })
    .finally(() => clearTimeout(timeoutId));
}

const CACHE_FILES = __NEXUS_PRECACHE_FILES__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(CACHE_FILES))
      .catch((error) => {
        console.error('[NEXUS SW] precache failed', error);
        throw error;
      })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('nexus-') && k !== CACHE_VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Never intercept cross-origin requests so external resources go straight
  // to the network, untouched by the cache.
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Only handle GET requests; let POST/PUT/etc. pass through untouched.
  if (req.method !== 'GET') return;

  const isPage = req.mode === 'navigate' || req.destination === 'document';

  if (isPage) {
    // Network-first for HTML pages: always tries to get the freshest
    // version, falls back to the cached copy if offline.
    event.respondWith(
      fetchWithTimeout(req)
        .then((res) => {
          if (res.ok) event.waitUntil(cacheResponse(req, res.clone()));
          return res;
        })
        .catch(() => offlinePage(req))
    );
    return;
  }

  // Keep revalidation alive even when a cached asset is returned immediately.
  const revalidate = fetchWithTimeout(req).then(async (res) => {
    if (res.ok) await cacheResponse(req, res.clone());
    return res;
  }).catch(() => null);
  event.waitUntil(revalidate.then(() => undefined));
  event.respondWith(caches.match(req).then(async (cached) =>
    cached || await revalidate || new Response('', { status: 503 })
  ));
});
