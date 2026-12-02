// Transport of the Present Online / phone remote pages: HTTP long polling against the desktop app's LAN
// server (src-tauri/src/live.rs), or — in the web build — a BroadcastChannel to the presenting
// tab (`?bc=1`). Same message shapes either way:
//   events  { kind: 'deck' | 'state' | 'ink' | 'end', data }
//   cmd     { cmd: 'next' | 'prev' | 'goto' | 'black' | 'white' | 'start', index? }
export const LIVE_CHANNEL = 'myspeech-live';

export function liveLink() {
  const q = new URLSearchParams(location.search);
  const bc = q.get('bc') === '1';
  const pin = q.get('pin') || '';
  let code = q.get('code') || sessionStorage.getItem('msm.liveCode') || '';
  const role = location.pathname.includes('remote') ? 'remote' : 'viewer';
  const id = Math.random().toString(36).slice(2);
  const handlers = new Set();
  const emit = (ev) => { for (const h of handlers) { try { h(ev); } catch (e) { console.error(e); } } };
  let stopped = false;
  if (bc) {
    const ch = new BroadcastChannel(LIVE_CHANNEL);
    ch.onmessage = (e) => { const m = e.data || {}; if (m.type === 'event') emit(m); };
    const hello = () => ch.postMessage({ type: 'hello', role, id });
    return {
      kind: 'bc', role,
      async deck() {
        return new Promise((resolve) => {
          const once = (e) => { if (e.data?.type === 'deck') { ch.removeEventListener('message', once); resolve(e.data.deck); } };
          ch.addEventListener('message', once);
          hello();
          const again = setInterval(() => { if (stopped) clearInterval(again); else hello(); }, 1500);
          setTimeout(() => clearInterval(again), 60000);
        });
      },
      on(fn) { handlers.add(fn); },
      async cmd(c) { ch.postMessage({ type: 'cmd', cmd: c }); },
      stop() { stopped = true; ch.close(); },
      setCode() {},
    };
  }
  const qs = () => `code=${encodeURIComponent(code)}&pin=${encodeURIComponent(pin)}&role=${role}&id=${id}`;
  return {
    kind: 'http', role,
    async deck() {
      for (;;) {
        const r = await fetch(`/deck?${qs()}`, { cache: 'no-store' });
        if (r.status === 401) { const e = new Error('passcode'); e.code = 401; throw e; }
        if (r.ok) return r.json();
        await new Promise((res) => setTimeout(res, 2000));
      }
    },
    on(fn) {
      handlers.add(fn);
      if (handlers.size > 1) return;
      let since = 0;
      (async () => {
        while (!stopped) {
          try {
            const r = await fetch(`/poll?since=${since}&${qs()}`, { cache: 'no-store' });
            if (!r.ok) { await new Promise((res) => setTimeout(res, 2000)); continue; }
            const j = await r.json();
            if (since === 0 && j.state) emit({ kind: 'state', data: j.state });
            for (const ev of j.events || []) emit(ev);
            since = j.seq || since;
          } catch { await new Promise((res) => setTimeout(res, 2000)); }
        }
      })();
    },
    async cmd(c) { await fetch(`/cmd?${qs()}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(c) }); },
    stop() { stopped = true; },
    setCode(c) { code = c; sessionStorage.setItem('msm.liveCode', c); },
  };
}

/** Deck payload → { doc, urls } with object URLs for the media. */
export function deckMedia(deck, base64ToBytes) {
  const urls = new Map();
  for (const m of deck.media || []) urls.set(m.id, URL.createObjectURL(new Blob([base64ToBytes(m.b64)], { type: m.mime })));
  return urls;
}
