// Everything that comes from elsewhere: tiles, names, addresses. A few at a time, and each once.
import { ask, full, scenery } from './engine.js';
import { desktop, invoke } from './desktop.js';
import { atlas } from './names.js';

/** Tests put a server of their own here; then nothing leaves the computer. */
const fake = () => globalThis.__MYWORLD_FAKE__ ?? '';
const MOST = 12;
let busy = 0;
const waiting = [];
const next = () => { while (busy < MOST && waiting.length) { const w = waiting.pop(); if (w.signal?.aborted) w.no(stopped()); else { busy++; w.go(); } } };
const stopped = () => new DOMException('stopped', 'AbortError');
const turn = (signal) => new Promise((yes, no) => { waiting.push({ go: yes, no, signal }); next(); });

/** The bytes of an address; `part`: only [first, how many]. Throws `HTTP 404` and the like. */
export async function bytes(url, { signal, keep = true, part = null } = {}) {
  await turn(signal);
  try {
    if (desktop && !fake()) {
      const b = new Uint8Array(await invoke('fetch_bytes', { url, keep, part }));
      if (signal?.aborted) throw stopped();
      return b;
    }
    // A service that never answers must not hold up the others.
    const late = AbortSignal.timeout(25000);
    const r = await fetch(url, { signal: signal ? AbortSignal.any([signal, late]) : late, referrerPolicy: 'strict-origin-when-cross-origin', ...(part ? { headers: { Range: `bytes=${part[0]}-${part[0] + part[1] - 1}` } } : {}) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    // Without parts the whole file would come, and it is larger than a disk.
    if (part && r.status !== 206) { r.body?.cancel(); throw new Error('the service sends no parts of files'); }
    return new Uint8Array(await r.arrayBuffer());
  } finally { busy--; next(); }
}
export const json = async (url, o) => JSON.parse(new TextDecoder().decode(await bytes(url, o)));

/** A tile of a source, as bytes. */
export function tile(source, z, x, y, { key = '', signal } = {}) {
  const url = fake() ? `${fake()}fake/${source.kind}/${z}/${x}/${y}` : ask('url', { pattern: source.url, z, x, y, key });
  return bytes(url, { signal });
}
/** How its heights are written. */
export const codeOf = (source) => (fake() ? 'terrarium' : source.code);
export const sizeOf = (source) => (source.atlas ? 512 : fake() ? 256 : source.size ?? 256);

/** A tile of the atlas inside the program. */
async function painted(look, z, x, y, signal) {
  const r = await scenery('atlas-tile', { look, z, x, y, size: 512 });
  if (signal?.aborted) throw stopped();
  return createImageBitmap(new ImageData(new Uint8ClampedArray(r.bytes.buffer, r.bytes.byteOffset, r.bytes.length), 512, 512));
}
/** A tile as a picture. */
export async function picture(source, z, x, y, o) {
  if (source.atlas) return painted(source.atlas, z, x, y, o?.signal);
  const b = await tile(source, z, x, y, o);
  return createImageBitmap(new Blob([b]));
}

/** The part of a coarser tile that lies where a tile is missing: many maps end earlier in lonely places. */
async function above(source, z, x, y, o) {
  for (let k = 1; k <= 8 && z - k >= (source.min ?? 0); k++) {
    try { const i = await picture(source, z - k, x >> k, y >> k, o); const n = i.width / 2 ** k; const f = 2 ** k; const part = await createImageBitmap(i, (x % f) * n, (y % f) * n, Math.max(1, n), Math.max(1, n), { resizeWidth: i.width, resizeHeight: i.height, resizeQuality: 'high' }); i.close(); return part; } catch (e) { if (!missing(e)) throw e; }
  }
  return null;
}
const missing = (e) => /HTTP (404|204)/.test(e.message ?? e);
/** The same; where the service is away the atlas stands in: [picture, why]. */
export async function pictureOr(source, z, x, y, o) {
  const out = source.area && (source.min ?? 0) > z;
  try { if (!out) return [await picture(source, z, x, y, o), null]; } catch (e) { if (e.name === 'AbortError' || source.kind !== 'map') throw e; if (missing(e)) { const i = await above(source, z, x, y, o).catch((w) => { if (w.name === 'AbortError') throw w; return null; }); if (i) return [i, null]; } return [await painted('colours', z, x, y, o?.signal), e]; }
  return [await painted('colours', z, x, y, o?.signal), null];
}

/** Tiles that did not come are asked for again, later each time, and at once when the network is back. */
export class Later {
  constructor(draw) { this.draw = draw; this.of = new Map(); addEventListener('online', () => { if (this.of.size) { this.clear(); draw(); } }); }
  clear() { this.of.clear(); }
  miss(key) { const n = (this.of.get(key)?.n ?? 0) + 1; const wait = n > 7 ? Infinity : Math.min(60000, 1000 * 2 ** n); this.of.set(key, { n, at: performance.now() + wait }); if (wait < Infinity) setTimeout(() => this.draw(), wait + 20); }
  came(key) { this.of.delete(key); }
  ready(key) { const m = this.of.get(key); return !m || performance.now() >= m.at; }
}

/** The vector tiles change their address with every edition: their list says where they are now. */
let vector = null;
export async function vectorSource(s) {
  if (fake()) return s;
  vector ??= json(s.url, { keep: false }).then((t) => ({ ...s, url: t.tiles[0], max: t.maxzoom ?? 14 }));
  try { return await vector; } catch (e) { vector = null; throw e; }
}

/** The buildings of the world are one file, trees and bridges another; of it only the table and the wanted tiles are fetched.
 *  Each edition lasts two months, so the list is asked which one is the latest. */
const archives = new Map();
async function open(s) {
  let why;
  for (const keep of [true, false]) {
    try {
      const list = await json(s.url, { keep });
      const all = (list.links ?? []).map((l) => /(\d{4}-\d\d-\d\d\.\d+)\/catalog\.json$/.exec(l.href)?.[1]).filter(Boolean).sort().reverse();
      for (const version of new Set([list.latest, ...all].filter(Boolean))) {
        const url = s.file.replace('{version}', version);
        try { const b = await bytes(url, { part: [0, 16384], keep }); const r = full('archive', {}, b); return { ...r.ok, url, table: r.bytes, more: new Map() }; } catch (e) { why = e; }
      }
    } catch (e) { why = e; }
  }
  throw why ?? new Error('no edition of this map');
}
/** One tile of such a file; null: there is nothing. */
export async function piece(s, z, x, y, { signal } = {}) {
  if (fake()) return bytes(`${fake()}fake/${s.kind}/${z}/${x}/${y}`, { signal });
  if (!archives.has(s.id)) archives.set(s.id, open(s));
  let a; try { a = await archives.get(s.id); } catch (e) { archives.delete(s.id); throw e; }
  let { table } = a;
  for (let i = 0; i < 4; i++) {
    const at = ask('archive-find', { z, x, y }, table);
    if (at.tile) return bytes(a.url, { part: [a.tiles + at.tile[0], at.tile[1]], signal });
    if (!at.table) return null;
    // Neighbours share a table. It is fetched for all of them, so no one of them may stop it.
    const [k, n] = at.table;
    if (!a.more.has(k)) { const t = bytes(a.url, { part: [a.leaves + k, n] }).then((b) => full('archive-table', {}, b).bytes); a.more.set(k, t); t.catch(() => a.more.delete(k)); }
    table = await a.more.get(k);
  }
  throw new Error('the table of this map is broken');
}

const WORDS = { country: ['나라', 'Country'], sea: ['바다', 'Sea'], lake: ['호수', 'Lake'], town: ['도시', 'Town'] };
/** Places by name, or what stands at coordinates: [{ name, more, lon, lat, size }]. */
export async function find(text, language, near) {
  const at = coordinates(text);
  if (at) return [{ name: text.trim(), more: '', ...at, size: 10000 }];
  // The atlas answers at once and without a network; the services know streets and mountains.
  const here = (v) => (language === 'ko' ? v.ko : v.en);
  const known = ask('atlas-find', { text, most: 5 }).map((v) => { const home = v.kind === 'town' && Number.isInteger(v.c) ? atlas().countries[v.c] : null; return { name: here(v), more: home ? here(home) : WORDS[v.kind][language === 'ko' ? 0 : 1], lon: v.lon, lat: v.lat, kind: v.kind, id: v.id, size: v.kind === 'town' ? 12000 : 0 }; });
  const join = (l) => [...known, ...l.filter((f) => !known.some((k) => k.name === f.name && Math.hypot(k.lon - f.lon, k.lat - f.lat) < 0.3))].slice(0, 10);
  const q = encodeURIComponent(text.trim());
  const one = async () => (await json(fake() ? `${fake()}fake/search` : `https://nominatim.openstreetmap.org/search?q=${q}&format=jsonv2&limit=8&accept-language=${language}`, { keep: false })).map((r) => {
    const [name, ...more] = r.display_name.split(', ');
    const [s, n, w, e] = r.boundingbox.map(Number);
    return { name, more: more.join(', '), lon: Number(r.lon), lat: Number(r.lat), size: Math.max((n - s) * 111000, (e - w) * 111000 * Math.cos(Number(r.lat) * Math.PI / 180)) };
  });
  // The second service knows more spellings; it is asked when the first finds nothing or is away.
  const two = async () => (await json(`https://photon.komoot.io/api/?q=${q}&limit=8${near ? `&lon=${near.lon}&lat=${near.lat}` : ''}`, { keep: false })).features.map(({ properties: p, geometry: g }) => ({ name: p.name ?? text, more: [p.city, p.state, p.country].filter(Boolean).join(', '), lon: g.coordinates[0], lat: g.coordinates[1], size: p.extent ? Math.abs(p.extent[1] - p.extent[3]) * 111000 : 3000 }));
  let first = [];
  try { first = await one(); if (!first.length && !fake()) first = await two(); } catch (e) { if (!known.length) throw e; }
  return join(first);
}

/** "37.5665, 126.978", "37°33′59″N 126°58′41″E", "126.978E 37.5665N" → { lon, lat }. */
export function coordinates(text) {
  const t = text.trim().toUpperCase().replace(/북위/g, 'N').replace(/남위/g, 'S').replace(/동경/g, 'E').replace(/서경/g, 'W');
  if (/[^\d\s.,+\-°º′″'"NSEW도분초]/.test(t)) return null;
  const part = '([NSEW])?\\s*([+-]?\\d+(?:\\.\\d+)?)\\s*(?:[°º도]\\s*(?:(\\d+(?:\\.\\d+)?)\\s*[′\'분]\\s*(?:(\\d+(?:\\.\\d+)?)\\s*[″"초])?)?)?\\s*([NSEW])?';
  const m = new RegExp(`^${part}[\\s,]+${part}$`).exec(t);
  if (!m) return null;
  const read = (i) => { const side = m[i] ?? m[i + 4] ?? ''; const v = Number(m[i + 1]); const d = Math.abs(v) + Number(m[i + 2] ?? 0) / 60 + Number(m[i + 3] ?? 0) / 3600; return { side, v: v < 0 || /[SW]/.test(side) ? -d : d }; };
  let [a, b] = [read(1), read(6)];
  if (/[EW]/.test(a.side) || /[NS]/.test(b.side)) [a, b] = [b, a];
  return Math.abs(a.v) <= 85 && Math.abs(b.v) <= 180 ? { lat: a.v, lon: b.v } : null;
}
