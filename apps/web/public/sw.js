// RM Restaurant service worker. It keeps only public static assets (offline screen, icons, manifest, build assets) available without connection.
// Pages and API data are never cached: they may carry private restaurant data and must not survive a logout in the browser cache.
const VERSION = 'rm-v3';
const STATIC_CACHE = `rm-static-${VERSION}`;
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(STATIC_CACHE).then(cache => cache.addAll([OFFLINE_URL, '/icons/icon-192.png', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => name !== STATIC_CACHE).map(name => caches.delete(name)))).then(() => self.clients.claim()));
});

self.addEventListener('message', event => {
  if (event.data?.type !== 'CLEAR_SESSION_CACHES') return;
  event.waitUntil(caches.keys().then(names => Promise.all(names.filter(name => !name.startsWith('rm-static-')).map(name => caches.delete(name)))));
});

const isBuildAsset = url => url.pathname.startsWith('/_next/static/');
const isStaticAsset = url => url.pathname.startsWith('/icons/') || url.pathname.startsWith('/brands/') || /\.(?:woff2?|png|jpg|jpeg|svg|ico)$/.test(url.pathname);

// Responses marked private or carrying a session cookie are never stored, even when the URL looks like a static asset.
const cacheable = response => response.ok && response.type === 'basic' && !response.headers.has('set-cookie') && !/(?:^|,)\s*(?:no-store|private)/i.test(response.headers.get('cache-control') ?? '');

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (cacheable(response)) (await caches.open(STATIC_CACHE)).put(request, response.clone());
  return response;
}

// Build assets keep the same URL across builds: online always fetches the current bundle, the cache is only the offline fallback.
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (cacheable(response)) (await caches.open(STATIC_CACHE)).put(request, response.clone());
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    throw new Error('offline');
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api-proxy/') || url.pathname.startsWith('/api/') || url.searchParams.has('_rsc')) return;
  // The e-signature page carries a personal link: it is never stored in the browser's cache.
  if (url.pathname.startsWith('/assinar/')) return;
  // Navigation is network-only; without connection the public offline screen answers (no authenticated page is ever served from cache).
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) ?? Response.error()));
    return;
  }
  if (isBuildAsset(url)) { event.respondWith(networkFirst(request)); return; }
  if (isStaticAsset(url)) event.respondWith(cacheFirst(request));
});
