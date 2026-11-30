// MyConcept web app: works offline after the first visit. Pages of the app are served from the network
// when it is there (so updates arrive) and from the cache when it is not; built files (hashed names)
// come from the cache first. The workspace itself lives in IndexedDB, not here.
const CACHE = 'myconcept-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(['./', './index.html', './icon.png', './manifest.webmanifest']).catch(() => {})).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const hashed = /\/assets\/[^/]+-[\w-]{8,}\.\w+$/.test(url.pathname);
  if (hashed) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
      return response;
    })));
    return;
  }
  event.respondWith(fetch(request).then((response) => {
    if (response.ok && (request.mode === 'navigate' || /\.(html|png|webmanifest|json)$/.test(url.pathname))) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(request, copy)); }
    return response;
  }).catch(() => caches.match(request).then((hit) => hit ?? (request.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
