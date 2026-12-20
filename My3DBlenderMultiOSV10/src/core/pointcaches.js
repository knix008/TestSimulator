// Several caches for one simulation: each with frames of its own, baked or only reckoned up to a frame, and the one in use is what the scene shows.
//
//   holder.caches       [{ id, name, start, end, baked, data }]; absent: one that takes the scene's frames and is written by Bake All Simulations
//   holder.activeCache  the one in use
//   target, directory   of a cache: 'DISK' for files in that folder, which the program writes as the project is saved; absent: in the project itself
// The holder is a cloth, a soft body, a particle system, a paint surface or the scene's rigid body world. `data` names what was reckoned; the numbers
// themselves are in `kept`, so undo brings the right ones back, and go into a file and out of it by cachestore.js.
import { setFrame } from './doc.js';
import { openRecord } from './cachestore.js';
import { canvasSurfaces, paintKey } from './dynpaint.js';
import { freeName } from './opprops.js';
import { bakeCloth, bakeParticles, bakeRigidBodies, bakeSoftBody, defaultRigidWorld } from './physics.js';
import { bakeDynamicPaint, simCache, simChanged } from './simulation.js';

export const CACHE_KINDS = ['CLOTH', 'SOFT_BODY', 'PARTICLES', 'DYNAMIC_PAINT', 'RIGID_BODY'];
const kept = new Map(); // name → { data, sig } or { record }, which is still packed
const MOST = 64;
let count = 0;
const newId = (what) => `${what}${Date.now().toString(36)}${(count++).toString(36)}`;

const live = {
  CLOTH: { get: (e) => e.obj.cache?.cloth ?? null, set: (e, data) => { (e.obj.cache ??= {}); if (data) e.obj.cache.cloth = data; else delete e.obj.cache.cloth; }, run: (doc, e, range) => bakeCloth(doc, e.obj, range) },
  PARTICLES: { get: (e) => e.obj.cache?.particles?.get?.(e.holder) ?? null, set: (e, data) => { e.obj.cache ??= {}; if (data) { if (!(e.obj.cache.particles instanceof Map)) e.obj.cache.particles = new Map(); e.obj.cache.particles.set(e.holder, data); } else e.obj.cache.particles?.delete?.(e.holder); }, run: (doc, e, range) => bakeParticles(doc, e.obj, e.holder, { ...range, setFrame }) },
  DYNAMIC_PAINT: { get: (e) => simCache.get(paintKey(e.obj, e.index)) ?? null, set: (e, data) => { const key = paintKey(e.obj, e.index); if (simCache.get(key) === (data ?? undefined)) return; if (data) simCache.set(key, data); else simCache.delete(key); simChanged(); }, run: (doc, e, range) => bakeDynamicPaint(doc, e.obj, { ...range, surface: e.index }) },
  RIGID_BODY: {
    get: (e) => { const list = e.doc.objects.filter((o) => o.cache?.transform).map((o) => [o.id, o.cache.transform]); return list.length ? list : null; },
    set: (e, data) => { const held = new Map(data ?? []); for (const o of e.doc.objects) { const t = held.get(o.id); if (t) (o.cache ??= {}).transform = t; else if (o.cache?.transform) delete o.cache.transform; } },
    run: (doc, e, range) => bakeRigidBodies(doc, range),
  },
};
live.SOFT_BODY = { ...live.CLOTH, run: (doc, e, range) => bakeSoftBody(doc, e.obj, range) };

/** Every simulation of an object that has caches of this sort: { kind, holder, obj, index }. */
export function cachedOf(doc, obj) {
  if (!obj) return [];
  const out = [];
  if (obj.cloth) out.push({ kind: 'CLOTH', holder: obj.cloth });
  else if (obj.softBody) out.push({ kind: 'SOFT_BODY', holder: obj.softBody });
  (obj.particles ?? []).forEach((holder, index) => { if (!holder.fluidSource && holder.physics !== 'KEYED' && (holder.kind !== 'HAIR' || holder.hairDynamics)) out.push({ kind: 'PARTICLES', holder, index }); });
  canvasSurfaces(obj).forEach((holder, index) => out.push({ kind: 'DYNAMIC_PAINT', holder, index }));
  if (obj.rigidBody && doc.rigidWorld !== null) out.push({ kind: 'RIGID_BODY', holder: doc.rigidWorld ?? null });
  return out.map((e) => ({ doc, obj, index: 0, ...e }));
}
/** The caches of everything in the scene; the rigid bodies' once. */
export function allCached(doc) {
  const rigid = doc.objects.find((o) => o.rigidBody);
  return [...(rigid ? cachedOf(doc, rigid).filter((e) => e.kind === 'RIGID_BODY') : []), ...doc.objects.flatMap((o) => cachedOf(doc, o).filter((e) => e.kind !== 'RIGID_BODY'))];
}
export const activeCacheOf = (entry) => entry.holder?.caches?.[Math.min(entry.holder.activeCache ?? 0, entry.holder.caches.length - 1)] ?? null;
export const cacheRange = (doc, entry) => { const c = activeCacheOf(entry); return c ? { start: Math.round(c.start), end: Math.max(Math.round(c.start), Math.round(c.end)) } : { start: doc.frameStart, end: doc.frameEnd }; };

/** What a simulation is made by, as text: an unbaked cache no longer fits when it changes. */
function signature(entry) {
  const own = (holder) => { const { caches, activeCache, name, hair, more, brush, activeSurface, ...rest } = holder ?? {}; return rest; };
  if (entry.kind !== 'RIGID_BODY') return JSON.stringify(own(entry.holder));
  return JSON.stringify([own(entry.holder), entry.doc.objects.filter((o) => o.rigidBody || o.rigidConstraint).map((o) => [o.id, o.rigidBody, o.rigidConstraint])]);
}
function keep(entry, data) {
  const id = newId('pd');
  kept.set(id, { data, sig: signature(entry) });
  if (kept.size > MOST) {
    const used = new Set(allCached(entry.doc).flatMap((e) => (e.holder?.caches ?? []).map((c) => c.data)));
    for (const old of kept.keys()) { if (kept.size <= MOST) break; if (old !== id && !used.has(old) && !kept.get(old).record) kept.delete(old); }
  }
  return id;
}
/** What a file brought for a cache. */
export const takeKept = (id, record) => { kept.set(id, { record }); };
/** The numbers of a cache, or the packed record they are still in. */
export const keptCache = (id) => { const held = kept.get(id); return held?.record ? { record: held.record } : { data: held?.data ?? null }; };
/** Opens a packed one: { data }, { wait } or { error }. */
export function openKept(id) {
  const held = kept.get(id);
  if (!held?.record) return held ? { data: held.data } : {};
  const got = openRecord(held.record);
  if (got.data) kept.set(id, { data: got.data });
  return got;
}
export const liveData = (entry) => live[entry.kind].get(entry);
export const putLive = (entry, data) => live[entry.kind].set(entry, data);
/** Gives a simulation its first cache, with what is there already. */
export function ensureCaches(entry) {
  const { doc } = entry;
  if (entry.kind === 'RIGID_BODY' && !entry.holder) {
    // A scene that never said anything about its world goes on as it was: at twenty steps a frame.
    doc.rigidWorld = { ...defaultRigidWorld(), substeps: 20 };
    entry.holder = doc.rigidWorld;
  }
  if (entry.holder.caches?.length) return entry.holder.caches;
  const there = live[entry.kind].get(entry);
  entry.holder.caches = [{ id: newId('pc'), name: 'Cache', start: doc.frameStart, end: doc.frameEnd, baked: Boolean(there), data: there ? keep(entry, there) : null }];
  entry.holder.activeCache = 0;
  return entry.holder.caches;
}
export function addCache(entry) {
  const list = ensureCaches(entry);
  const from = activeCacheOf(entry);
  list.push({ id: newId('pc'), name: freeName(list.map((c) => c.name), 'Cache'), start: from.start, end: from.end, baked: false, data: null });
  entry.holder.activeCache = list.length - 1;
}
/** Takes the active one away; the last stays. */
export function removeCache(entry) {
  const list = entry.holder?.caches;
  if (!list || list.length < 2) return false;
  list.splice(Math.min(entry.holder.activeCache ?? 0, list.length - 1), 1);
  entry.holder.activeCache = Math.min(entry.holder.activeCache ?? 0, list.length - 1);
  return true;
}
/** Reckons the active cache: all its frames for good (`bake`), or from its start to the frame the scene is at. */
export function runCache(entry, { bake }) {
  const { doc } = entry;
  ensureCaches(entry);
  const cache = activeCacheOf(entry);
  if (cache.baked) return false;
  const { start, end } = cacheRange(doc, entry);
  const to = bake ? end : Math.max(start, Math.min(end, Math.round(doc.frame)));
  const back = doc.frame;
  setFrame(doc, start);
  live[entry.kind].run(doc, entry, { start, end: to });
  setFrame(doc, back);
  const made = live[entry.kind].get(entry);
  cache.data = made ? keep(entry, made) : null;
  cache.baked = Boolean(bake && made);
  return true;
}
/** Writes down what Bake All Simulations has just made for a simulation with caches. */
export function noteBaked(entry) { const cache = activeCacheOf(entry); if (!cache) return; const made = live[entry.kind].get(entry); cache.data = made ? keep(entry, made) : null; cache.baked = Boolean(made); }
export const freeBake = (entry) => { if (!activeCacheOf(entry) && isReckoned(entry)) ensureCaches(entry); const cache = activeCacheOf(entry); if (!cache?.baked) return false; cache.baked = false; return true; };
/** What was reckoned already counts as baked from now on. */
export const bakeFromCache = (entry) => { const cache = activeCacheOf(entry); if (!cache?.data || cache.baked) return false; cache.baked = true; return true; };
/** Whether the scene has something reckoned for a simulation, with caches of its own or without. */
export const isReckoned = (entry) => Boolean(live[entry.kind].get(entry));
export const hasData = (entry) => Boolean(activeCacheOf(entry)?.data);

/**
 * Puts what the active caches hold where the scene reads it, after anything changed: another cache was chosen, a step was undone, or a setting differs,
 * which empties a cache that was not baked.
 */
export function settleCaches(doc) {
  for (const entry of allCached(doc)) {
    const cache = activeCacheOf(entry);
    if (!cache) continue;
    const place = live[entry.kind];
    let held = cache.data ? kept.get(cache.data) : null;
    if (held?.record) {
      // Files may be on their way, or away: the cache stays what it is, and nothing is shown for it.
      if (!openKept(cache.data).data) { if (place.get(entry)) place.set(entry, null); continue; }
      held = kept.get(cache.data);
    }
    if (held && held.sig === undefined) held.sig = signature(entry);
    if (cache.data && !held) {
      // A file that was just opened brings its cloths and bodies along; the rest has to be baked again.
      const there = place.get(entry);
      const real = there && (entry.kind !== 'PARTICLES' || there.frames);
      if (real) { held = { data: there, sig: signature(entry) }; kept.set(cache.data, held); } else { cache.data = null; cache.baked = false; }
    }
    if (held && !cache.baked && held.sig !== signature(entry)) { cache.data = null; held = null; }
    if (held) { if (entry.kind === 'RIGID_BODY' || place.get(entry) !== held.data) place.set(entry, held.data); } else if (place.get(entry)) place.set(entry, null);
  }
}
