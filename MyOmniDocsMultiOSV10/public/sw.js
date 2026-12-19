// The web app without a connection. The page registers this only in the built web app (offline.json is
// written by `cargo xtask web`). Everything comes from the server while there is one, so a new version
// shows at once; what was fetched is kept, and used when the server does not answer.
const NAME = 'myomnidocs-app';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(NAME);
    const { files } = await (await fetch('./offline.json', { cache: 'no-cache' })).json();
    // A few at a time; a file that fails is fetched when it is used.
    const queue = [...files];
    const worker = async () => { while (queue.length) { const file = queue.pop(); try { const answer = await fetch(file, { cache: 'no-cache' }); if (answer.ok) await cache.put(new URL(file, self.registration.scope).href, answer); } catch { /* later */ } } };
    await Promise.all(Array.from({ length: 6 }, worker));
    const kept = new Set(files.map((f) => new URL(f, self.registration.scope).href));
    for (const request of await cache.keys()) if (!kept.has(request.url) && /\/src\//.test(request.url)) await cache.delete(request);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  url.search = '';
  url.hash = '';
  if (url.pathname.endsWith('/')) url.pathname += 'index.html';
  event.respondWith((async () => {
    const cache = await caches.open(NAME);
    try {
      const answer = await fetch(request);
      if (answer.ok && answer.status === 200 && !request.headers.has('range')) await cache.put(url.href, answer.clone());
      return answer;
    } catch (error) {
      const kept = await cache.match(url.href) ?? (request.mode === 'navigate' ? await cache.match(new URL('index.html', self.registration.scope).href) : undefined);
      if (kept) return kept;
      throw error;
    }
  })());
});
