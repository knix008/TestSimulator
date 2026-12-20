// What was baked, in a file and back. A project holds the caches of its simulations in `simCaches`, or names the files they are in, beside the project.
//
//   { id | kind, obj, index, frames: { [frame]: base64 } | [frames], head: base64, directory?, label? }
//
// `id` is the cache of a holder's list (its `data`); a simulation without such a list is named by its object. Steps of undo hold none of it. What is
// opened stays packed until it is first asked for.
import { fromBytes, toBytes } from './bytes64.js';
import { openValue, packValue } from './cachepack.js';
import { serialize } from './doc.js';
import { canvasSurfaces, paintKey } from './dynpaint.js';
import { settingsOfDomain } from './fluidparts.js';
import { fileOf, forgetFile } from './gn/files.js';
import { allCached, keptCache, liveData, openKept, putLive, settleCaches, takeKept } from './pointcaches.js';
import { allObjects } from './sharing.js';
import { guideCache, simCache, simChanged } from './simulation.js';

/** What the text of a project may take in caches; a longer text cannot be made. */
export const ROOM = 380e6;
export const CACHE_FOLDER = '//caches';

// ─────────────── a cache as a head and frames
const BESIDE = ['coarse', 'meshes'];
function parted(kind, data) {
  if (kind === 'CLOTH' || kind === 'SOFT_BODY') return { head: {}, frames: Object.entries(data) };
  if (kind === 'RIGID_BODY') {
    const frames = new Map();
    for (const [id, track] of data) for (const [f, pose] of Object.entries(track)) { if (!frames.has(f)) frames.set(f, { ids: [], rows: [] }); const at = frames.get(f); at.ids.push(id); at.rows.push([...pose.location, ...pose.rotation, ...(pose.quaternion ?? [])]); }
    return { head: { ids: data.map(([id]) => id) }, frames: [...frames] };
  }
  const { frames, coarse, meshes, ...head } = data;
  if (Array.isArray(frames)) return { head: { ...head, $list: 1 }, frames: frames.map((f, i) => [String(head.start + i), f]) };
  const out = Object.entries(frames);
  if (coarse) { head.coarseN = coarse.n; for (const [f, x] of Object.entries(coarse.frames)) out.push([`coarse-${f}`, x]); }
  // The surfaces of a liquid can be made again; those of one that was baked piece by piece are a piece of their own.
  if (meshes && data.parts?.mesh) for (const [f, x] of meshes) out.push([`mesh-${f}`, x]);
  return { head: { ...head, ...(meshes ? { $meshes: 1 } : {}) }, frames: out };
}
function joined(kind, head, frames) {
  if (kind === 'CLOTH' || kind === 'SOFT_BODY') return Object.fromEntries(frames);
  if (kind === 'RIGID_BODY') {
    const tracks = new Map(head.ids.map((id) => [id, {}]));
    for (const [f, { ids, rows }] of frames) ids.forEach((id, i) => { tracks.get(id)[f] = { location: rows[i].slice(0, 3), rotation: rows[i].slice(3, 6), ...(rows[i].length > 6 ? { quaternion: rows[i].slice(6) } : {}) }; });
    return [...tracks];
  }
  const { $list, $meshes, coarseN, ...rest } = head;
  if ($list) return { ...rest, frames: [...frames].sort((a, b) => a[0] - b[0]).map(([, x]) => x) };
  const part = (name) => frames.filter(([f]) => f.startsWith(`${name}-`)).map(([f, x]) => [Number(f.slice(name.length + 1)), x]);
  const out = { ...rest, frames: Object.fromEntries(frames.filter(([f]) => !BESIDE.some((b) => f.startsWith(`${b === 'meshes' ? 'mesh' : b}-`)))) };
  if (coarseN) out.coarse = { n: coarseN, frames: Object.fromEntries(part('coarse')) };
  if ($meshes) out.meshes = new Map(part('mesh'));
  return out;
}

const whole = new WeakMap(); // data → { head, frames }, for what does not change once it is made
const single = new WeakMap(); // a frame of a fluid → { foam, text }
const isFluid = (kind) => kind === 'FLUID' || kind === 'GUIDES';
const keyOf = (kind, data) => (kind === 'RIGID_BODY' ? data[0]?.[1] : data);
function packed(kind, data) {
  const fluid = isFluid(kind);
  const key = keyOf(kind, data);
  if (!fluid && key && whole.has(key)) return whole.get(key);
  const { head, frames } = parted(kind, data);
  const text = (x) => {
    if (!fluid || !x || typeof x !== 'object') return toBytes(packValue(x));
    const was = single.get(x);
    if (was && was.foam === x.foam) return was.text;
    const made = { foam: x.foam, text: toBytes(packValue(x)) };
    single.set(x, made);
    return made.text;
  };
  const made = { head: toBytes(packValue(head)), frames: Object.fromEntries(frames.map(([f, x]) => [f, text(x)])) };
  if (!fluid && key) whole.set(key, made);
  return made;
}

// ─────────────── files
let real = (path) => path;
/** `fn(path)`: where a path that starts at the project's folder really is. */
export const cachePlaces = (fn) => { real = fn; };
const folder = (path) => { try { return real(`${path.replace(/[\\/]+$/, '')}/`); } catch { return null; } };
const fileName = (label, frame) => `${label}_${/^\d+$/.test(frame) ? String(frame).padStart(6, '0') : frame}.simcache`;
export const cacheFile = (record, frame) => `${record.directory.replace(/[\\/]+$/, '')}/${fileName(record.label, String(frame))}`;
const safe = (text) => text.replace(/[^\p{L}\p{N}_-]+/gu, '_');
const onDisk = new WeakMap(); // data → places its files are at
const markWritten = (key, at) => { if (!at) return; if (!onDisk.has(key)) onDisk.set(key, new Set()); onDisk.get(key).add(at); };
const placeOf = (directory, label) => { const at = folder(directory); return at === null ? null : `${at}${label}`; };

/** The data of a record: { data }, { wait } while its files are on their way, or { error }. */
export function openRecord(record) {
  if (record.error) return { error: record.error };
  try {
    const disk = Array.isArray(record.frames);
    let frames;
    if (disk) {
      const files = record.frames.map((f) => [String(f), fileOf(cacheFile(record, f))]);
      const bad = files.find(([, file]) => file && !file.bytes);
      if (bad) throw new Error(`${cacheFile(record, bad[0])}: ${bad[1].error}`);
      if (files.some(([, file]) => !file)) return { wait: true };
      frames = files.map(([f, file]) => [f, openValue(file.bytes)]);
      for (const f of record.frames) forgetFile(cacheFile(record, f));
    } else frames = Object.entries(record.frames).map(([f, text]) => [f, openValue(fromBytes(text))]);
    const data = joined(record.kind, openValue(fromBytes(record.head)), frames);
    const key = keyOf(record.kind, data);
    if (key && disk) markWritten(key, placeOf(record.directory, record.label));
    else if (key && !isFluid(record.kind)) whole.set(key, { head: record.head, frames: record.frames });
    return { data };
  } catch (error) { record.error = String(error?.message ?? error); return { error: record.error }; }
}
/** Tries files that could not be read once more. */
export const retryRecord = (record) => { delete record.error; if (Array.isArray(record.frames)) for (const f of record.frames) forgetFile(cacheFile(record, f)); };

// ─────────────── what a document has
const scenesOf = (doc) => [doc, ...(doc.scenes ?? []).map((s) => s.state).filter((s) => s?.objects).map((s) => ({ ...doc, ...s }))];
const late = new Map(); // the fluids nobody asked for yet: name → record
const target = (x, key = '') => (x?.[key ? `${key}Target` : 'target'] === 'DISK' ? x[key ? `${key}Directory` : 'directory'] || CACHE_FOLDER : null);

/** Every baked cache: { name, kind, obj, index, id, data | record, directory, label }. */
export function bakedCaches(doc) {
  const out = [];
  const seen = new Set();
  const add = (x) => {
    const name = `${x.kind}/${x.id ?? `${x.obj}/${x.index}`}`;
    if (seen.has(name) || (!x.data && !x.record)) return;
    seen.add(name);
    out.push(x);
  };
  for (const scene of scenesOf(doc)) {
    for (const e of allCached(scene)) {
      const common = { kind: e.kind, obj: e.kind === 'RIGID_BODY' ? '' : e.obj.id, index: e.index };
      const title = safe(`${e.kind === 'RIGID_BODY' ? 'World' : e.obj.name}_${e.kind.toLowerCase()}${e.index ? `_${e.index}` : ''}`);
      const list = e.holder?.caches;
      if (list?.length) for (const c of list) { if (c.baked && c.data) add({ ...common, ...keptCache(c.data), id: c.data, name: `${e.obj.name}: ${c.name}`, directory: target(c), label: `${title}_${safe(c.id)}` }); } else add({ ...common, data: liveData(e), name: e.obj.name, directory: null });
    }
    for (const o of scene.objects) {
      if (!o.smoke && !o.fluid) continue;
      const s = settingsOfDomain(o);
      for (const [kind, cache] of [['FLUID', simCache], ['GUIDES', guideCache]]) {
        const key = `${kind}/${o.id}`;
        add({ kind, obj: o.id, index: 0, ...(late.has(key) ? { record: late.get(key) } : { data: cache.get(o.id) }), name: o.name, directory: target(s, 'cache'), label: safe(`${o.name}_${kind.toLowerCase()}_${o.id}`) });
      }
    }
  }
  return out;
}

const sizeOf = (r) => r.head.length + (Array.isArray(r.frames) ? r.frames.length * 8 : Object.values(r.frames).reduce((sum, t) => sum + t.length, 0));
/** How a cache is written in the file: by its files where they are there, otherwise whole. */
function recordOf(x) {
  const common = { ...(x.id ? { id: x.id } : {}), kind: x.kind, obj: x.obj, index: x.index };
  if (x.record) { const { head, frames, directory, label } = x.record; return { ...common, head, frames, ...(Array.isArray(frames) ? { directory, label } : {}) }; }
  const key = keyOf(x.kind, x.data);
  if (x.directory && onDisk.get(key)?.has(placeOf(x.directory, x.label))) { const { head, frames } = parted(x.kind, x.data); return { ...common, head: toBytes(packValue(head)), frames: frames.map(([f]) => (/^\d+$/.test(f) ? Number(f) : f)), directory: x.directory, label: x.label }; }
  return { ...common, ...packed(x.kind, x.data) };
}

/** The text of a project with all that was baked: { text, left }, `left` naming what there was no room for. */
export function projectText(doc, { room = ROOM } = {}) {
  const left = [];
  const simCaches = [];
  let used = 0;
  for (const x of bakedCaches(doc)) {
    const record = recordOf(x);
    const size = sizeOf(record);
    if (used + size > room) { left.push(x.name); continue; }
    used += size;
    simCaches.push(record);
  }
  const text = serialize({ ...doc, simCaches }, (holder, key, value) => {
    if (key !== 'cache' || Array.isArray(value) || !holder.id || !holder.name) return value;
    const { cloth, transform, particles, ...rest } = value;
    return rest;
  });
  return { text, left };
}

/** The files that are not where the caches' settings say: [{ name, files: [[path, bytes]], written() }]. null for `files` while the cache itself is not read yet. */
export function unwritten(doc) {
  const out = [];
  for (const x of bakedCaches(doc)) {
    if (x.record) { const there = Array.isArray(x.record.frames); if (there !== Boolean(x.directory) || (there && x.directory !== x.record.directory)) out.push({ ...x, files: null }); continue; }
    if (!x.directory) continue;
    const place = placeOf(x.directory, x.label);
    const key = keyOf(x.kind, x.data);
    if (onDisk.get(key)?.has(place)) continue;
    const { frames } = packed(x.kind, x.data);
    out.push({ ...x, files: Object.entries(frames).map(([f, text]) => [cacheFile(x, f), fromBytes(text)]), written: () => markWritten(key, place) });
  }
  return out;
}
/** Opens what a document has not asked for yet: 'READY', 'WAIT' or the error. */
export function openCache(x) {
  if (!x.record) return 'READY';
  if (x.id) { const got = openKept(x.id); return got.error ?? (got.wait ? 'WAIT' : 'READY'); }
  const got = (x.kind === 'FLUID' ? simCache : guideCache).get(x.obj);
  return got ? 'READY' : x.record.error ?? 'WAIT';
}
/** Waits for the files of the caches a scene shows, half a minute at most: before a render. */
export async function settleStored(doc) {
  const waits = () => bakedCaches(doc).some((x) => x.record && openCache(x) === 'WAIT');
  let late = false;
  for (let i = 0; i < 600 && waits(); i++) { late = true; await new Promise((resolve) => { setTimeout(resolve, 50); }); }
  if (late) settleCaches(doc);
}

/**
 * Puts what a file brought where simulations look for it. `records`: those of a file whose objects were taken into this document, under the names
 * `named` gives them; otherwise the document's own, which was just opened.
 */
export function takeStored(doc, records = null, named = (id) => id) {
  const list = records ?? doc.simCaches;
  const objects = new Map(allObjects(doc).map((o) => [o.id, o]));
  if (!records) {
    delete doc.simCaches;
    if (!Array.isArray(list)) return 0;
    for (const o of objects.values()) {
      for (const kind of ['FLUID', 'GUIDES']) { late.delete(`${kind}/${o.id}`); (kind === 'FLUID' ? simCache : guideCache).delete(o.id); }
      if (o.dynamicPaint) canvasSurfaces(o).forEach((_, i) => simCache.delete(paintKey(o, i)));
    }
  }
  const entries = new Map(scenesOf(doc).flatMap(allCached).map((e) => [`${e.kind}/${e.obj.id}/${e.index}`, e]));
  for (const { id, ...record } of list) {
    const obj = named(record.obj);
    if (id) takeKept(id, record);
    else if (isFluid(record.kind)) {
      if (!obj) continue;
      const key = `${record.kind}/${obj}`;
      late.set(key, record);
      (record.kind === 'FLUID' ? simCache : guideCache).later(obj, () => { const got = openRecord(record); if (got.data) late.delete(key); return got.data; });
    } else if (record.kind === 'RIGID_BODY') {
      for (const [body, track] of openRecord(record).data ?? []) { const o = objects.get(named(body)); if (o) (o.cache ??= {}).transform = track; }
    } else {
      const entry = entries.get(`${record.kind}/${obj}/${record.index}`);
      const got = entry && openRecord(record);
      if (got?.data) putLive(entry, got.data);
    }
  }
  simChanged();
  return list.length;
}
