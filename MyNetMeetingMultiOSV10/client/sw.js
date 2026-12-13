// The browser client as an installed app: this worker keeps a copy of the app's own files (the page,
// its scripts, styles, pictures and documents) so the app starts even when the network is slow or
// gone for a moment. The network always comes first: a copy is used only when the server cannot be
// reached, so a new version shows at once. Meetings themselves (WebSocket, files, sign-in, calendar
// feeds, recordings) never go through it.
const CACHE = 'mynetmeeting-app';
const OWN = /^\/(?:$|index\.html$|manifest\.webmanifest$|buildinfo\.js$|src\/|assets\/|doc\/)/;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './assets/icon-256.png'])).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !OWN.test(url.pathname)) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (error) {
      const cached = (await caches.match(req)) ?? (req.mode === 'navigate' ? await caches.match('./index.html') : null);
      if (cached) return cached;
      throw error;
    }
  })());
});
