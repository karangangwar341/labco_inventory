const CACHE_NAME = 'labco-wms-shell-v2';
const APP_SHELL_URLS = [
  '/',
  '/processes',
  '/departments',
  '/requests',
  '/requests/new',
  '/staff',
  '/inventory',
  '/catalog',
  '/shipments',
  '/manufacturing',
  '/reports',
  '/help',
  '/login',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => undefined)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API responses in Service Worker (auth/inventory stay fresh via network + scoped IndexedDB)
  if (url.pathname.startsWith('/api/')) return;

  // Network-first for page navigations and Next.js static chunks with cache fallback offline
  if (
    request.mode === 'navigate' ||
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.ico')
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return (await caches.match('/')) || Response.error();
          }
          return Response.error();
        }),
    );
  }
});
