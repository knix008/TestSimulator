// Package online — network side of the key-less picture / video / 3D search. The desktop fetches
// through Rust (`dnd_fetch`, no CORS), the web build with fetch (Openverse and the Commons API send
// CORS headers; originals without them fall back to Openverse's own copy / the thumbnail).
// Endpoints come from the setting `onlineServices` ({ openverseApi, commonsApi }) so tests can
// point them at a local fake server.
import { settings } from '../core/settings.js';
import * as P from '../io/platform.js';
import { OPENVERSE_API, COMMONS_API, openverseUrl, commonsUrl, parseOpenverse, parseCommons, passesFilters, sniffMime, colorName, rgbToHsl } from './onlineModel.js';

export function endpoints() {
  const o = settings.get('onlineServices') || {};
  return { openverse: o.openverseApi || OPENVERSE_API, commons: o.commonsApi || COMMONS_API };
}
/** True when the browser says it is offline. */
export const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Bytes of an http(s) URL. */
export async function fetchBytes(url) {
  if (P.isDesktop) {
    const r = await P.invoke('dnd_fetch', { url });
    return r instanceof Uint8Array ? r : new Uint8Array(r instanceof ArrayBuffer ? r : r || []);
  }
  const r = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
  if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
  return new Uint8Array(await r.arrayBuffer());
}
export async function fetchJson(url) {
  const b = await fetchBytes(url);
  return JSON.parse(new TextDecoder().decode(b));
}

/**
 * One page of results. opts: { source: 'openverse'|'commons'|'both', media: 'image'|'video'|'model',
 * type, license, orientation, size, ccOnly, page } → { items, more }
 */
export async function searchOnline(q, opts = {}) {
  const ep = endpoints();
  const media = opts.media || 'image';
  const source = media === 'image' ? (opts.source || 'openverse') : 'commons';
  const page = opts.page || 1;
  const jobs = [];
  if (source === 'openverse' || source === 'both') jobs.push(fetchJson(openverseUrl(ep.openverse, q, { ...opts, page })).then((j) => { const r = parseOpenverse(j); return { items: r.items, more: page < r.pages }; }));
  if (source === 'commons' || source === 'both') jobs.push(fetchJson(commonsUrl(ep.commons, q, { ...opts, media, page })).then((j) => { const r = parseCommons(j, media); return { items: r.items, more: r.more }; }));
  const res = await Promise.allSettled(jobs);
  const ok = res.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!ok.length) throw res[0]?.reason || new Error('search failed');
  // interleave the sources, then the client-side filters
  const lists = ok.map((r) => r.items);
  const items = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) items.push(l[i]);
  const seen = new Set();
  return { items: items.filter((it) => !seen.has(it.url) && seen.add(it.url) && passesFilters(it, opts)), more: ok.some((r) => r.more), partial: ok.length < res.length };
}

/** Colour summary of a thumbnail (for the colour filter): { dominant, names: Set, gray }. */
export async function colorSummary(bytes) {
  const blob = new Blob([bytes]);
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = 24; c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, 24, 24);
  bmp.close?.();
  const d = g.getImageData(0, 0, 24, 24).data;
  const counts = new Map();
  let sat = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 100) continue;
    const hsl = rgbToHsl(d[i], d[i + 1], d[i + 2]);
    sat += hsl.s; n++;
    const name = colorName({ r: d[i], g: d[i + 1], b: d[i + 2] });
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const names = new Set(sorted.filter(([, k]) => k >= Math.max(4, n * 0.18)).map(([nm]) => nm));
  const colorful = sorted.find(([nm]) => !['black', 'white', 'gray'].includes(nm));
  return { dominant: colorful && colorful[1] >= n * 0.18 ? colorful[0] : sorted[0]?.[0] || 'gray', names, gray: n ? sat / n < 0.08 : false };
}

/** Download the file to insert: { bytes, mime }. Images: a ≤ 1920 px copy when the original is bigger (Commons). */
export async function downloadItem(it) {
  const tries = [];
  if (it.kind === 'video') tries.push(it.videoUrl || it.url);
  else if (it.kind === 'model') tries.push(it.url);
  else {
    if (it.source === 'commons' && it.width > 1920 && /\/\d+px-/.test(it.thumb || '') && !/svg/i.test(it.mime)) tries.push(it.thumb.replace(/\/\d+px-/, '/1920px-'));
    tries.push(it.url);
    if (it.source === 'openverse' && it.ovThumb) tries.push(`${it.ovThumb}${it.ovThumb.includes('?') ? '&' : '?'}full_size=true`, it.ovThumb);
    else if (it.thumb && it.thumb !== it.url) tries.push(it.thumb);
  }
  let last = null;
  for (const u of tries.filter(Boolean)) {
    try {
      const bytes = await fetchBytes(u);
      if (!bytes.length) continue;
      const mime = sniffMime(bytes) || (it.kind === 'video' ? it.videoMime || 'video/webm' : it.kind === 'model' ? 'model/stl' : it.mime || 'image/jpeg');
      if (it.kind === 'image' && !/^image\//.test(mime)) continue;
      return { bytes, mime };
    } catch (e) { last = e; }
  }
  throw last || new Error('download failed');
}
