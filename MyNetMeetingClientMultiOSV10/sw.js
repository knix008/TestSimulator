// The browser client as an installed app: this worker keeps a copy of the app's own files (the page,
// its scripts, styles, pictures and documents) so the app starts even when the network is slow or
// gone for a moment. The network always comes first: a copy is used only when the server cannot be
// reached, so a new version shows at once. Meetings themselves (WebSocket, files, sign-in, calendar
// feeds, recordings) never go through it, nor does the large hand sign reader (assets/gesture/).
// It also shows the server's notifications (team chat, a meeting that begins) while no page is open.
const CACHE = 'mynetmeeting-app';
const OWN = /^\/(?:$|index\.html$|manifest\.webmanifest$|buildinfo\.js$|src\/|assets\/(?!gesture\/)|doc\/)/;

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

// A notification of the server: { title, body, open } (open: the address a touch on it goes to).
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data?.json() ?? {}; } catch { /* not ours */ }
  event.waitUntil((async () => {
    // Someone is looking at the page: it shows the message itself.
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (pages.some((p) => p.focused) && d.open !== '/') return;
    await self.registration.showNotification(d.title || 'MyNetMeetingClient', { body: d.body ?? '', icon: './assets/icon-256.png', badge: './assets/icon-256.png', tag: d.open || undefined, renotify: Boolean(d.open), data: { open: d.open || '/' } });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const open = new URL(event.notification.data?.open ?? '/', self.location.origin).href;
  event.waitUntil((async () => {
    const page = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))[0];
    // A conversation opens in the page that is there (it may be in a meeting); a meeting's link in a new one.
    if (page && !open.includes('#')) { await page.focus(); page.postMessage({ open }); return; }
    await self.clients.openWindow(open);
  })());
});
