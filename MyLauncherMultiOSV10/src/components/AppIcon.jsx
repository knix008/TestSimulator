// A program's icon: the picture found in its repository (fetched once per icon SHA and cached here),
// else a coloured letter tile derived from its name.
import React, { useEffect, useState } from 'react';
import { call } from '../lib/backend';

const cache = new Map();        // iconKey → data URL
/** For lib/start-cache.js: the icons of `apps` loaded so far, and putting kept ones back. */
export const iconsOf = (apps) => apps.map((a) => `${a.id}:${a.iconKey}`).filter((k) => cache.has(k)).map((k) => [k, cache.get(k)]);
export const putIcons = (list) => { for (const [k, url] of list) if (!cache.has(k)) cache.set(k, url); };
const pending = new Map();      // id → [resolve]
let timer = 0;

function flush() {
  timer = 0;
  const ids = [...pending.keys()];
  const waiting = new Map(pending);
  pending.clear();
  for (let i = 0; i < ids.length; i += 40) {
    const part = ids.slice(i, i + 40);
    call('apps.icons', { ids: part }).then((map) => {
      for (const id of part) for (const cb of waiting.get(id) || []) cb((map && map[id]) || '');
    }).catch(() => { for (const id of part) for (const cb of waiting.get(id) || []) cb(''); });
  }
}

function load(id, key) {
  return new Promise((resolve) => {
    const list = pending.get(id) || [];
    list.push((url) => { if (url) cache.set(key, url); resolve(url); });
    pending.set(id, list);
    if (!timer) timer = setTimeout(flush, 30);
  });
}

const PALETTE = ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#6366f1'];
function colorOf(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; }

export function AppIcon({ app, size = 40 }) {
  const key = app.iconKey ? `${app.id}:${app.iconKey}` : '';
  const [url, setUrl] = useState(() => (key ? cache.get(key) || '' : ''));
  useEffect(() => {
    let alive = true;
    if (!key) { setUrl(''); return undefined; }
    if (cache.has(key)) { setUrl(cache.get(key)); return undefined; }
    load(app.id, key).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [key, app.id]);
  if (url) return <img className="app-icon" src={url} alt="" width={size} height={size} draggable={false} />;
  const letters = String(app.name || '?').replace(/^my/i, '').replace(/[^A-Za-z0-9가-힣]/g, '').slice(0, 2) || '?';
  return (
    <span className="app-icon letter" style={{ width: size, height: size, fontSize: size * 0.38, background: `linear-gradient(145deg, ${colorOf(app.name)}, color-mix(in srgb, ${colorOf(app.name)} 55%, #000))` }} aria-hidden="true">
      {letters}
    </span>
  );
}

export default AppIcon;
