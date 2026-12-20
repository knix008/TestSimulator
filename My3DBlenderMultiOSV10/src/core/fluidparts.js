// Baking a fluid domain piece by piece: its guides, the fluid itself, the finer grid of smoke, the foam and the surface of a liquid. Each piece is baked
// and freed on its own from what was baked before it, can stop after any frame, and goes on from there.
//
//   settings.cacheType   'ALL' or 'MODULAR'; absent: everything at once, as Bake All Simulations does
//   settings.cacheStart, cacheEnd   the frames of the domain's own, the scene's when absent
import { setFrame } from './doc.js';
import { createLiquid, domainBox, domainGrid, guideCache, guideField, liquidFrames, liquidMeshAt, simCache, simChanged, smokeFrames, startGuides, stepSecondary } from './simulation.js';

export const FLUID_PARTS = ['guides', 'data', 'noise', 'particles', 'mesh'];
export const settingsOfDomain = (obj) => obj?.smoke ?? obj?.fluid ?? null;
export const domainRange = (doc, obj) => { const s = settingsOfDomain(obj); const start = Math.round(s.cacheStart ?? doc.frameStart); return { start, end: Math.max(start, Math.round(s.cacheEnd ?? doc.frameEnd)) }; };
/** Which pieces a domain has, in the order they are baked. */
export const partsOf = (obj) => { const s = settingsOfDomain(obj); return !s ? [] : [...(s.guiding && s.guideSource !== 'DOMAIN' ? ['guides'] : []), 'data', ...(obj.smoke ? (s.noise ? ['noise'] : []) : [...(s.foam ? ['particles'] : []), 'mesh'])]; };
const heldOf = (obj, part) => (part === 'guides' ? guideCache.get(obj.id) : simCache.get(obj.id));
/** How far a piece is: 'NONE', 'PAUSED' or 'DONE'. */
export function partState(obj, part) {
  return heldOf(obj, part)?.parts?.[part] ?? 'NONE';
}
const mark = (obj, part, state) => { const held = heldOf(obj, part); if (held) held.parts = { ...held.parts, [part]: state }; };

/** The frames of one piece: yields each frame it has finished. */
function* framesOf(doc, obj, part) {
  const { start, end } = domainRange(doc, obj);
  const s = settingsOfDomain(obj);
  const cache = simCache.get(obj.id);
  if (part === 'guides') {
    setFrame(doc, start);
    const box = domainBox(doc, obj);
    const liquid = obj.fluid ? createLiquid(box.min, box.max, s.res) : null;
    const grid = liquid ? { min: box.min, n: liquid.n, cell: [0, 1, 2].map(() => liquid.h) } : domainGrid(doc, obj, s.res);
    const made = { n: grid.n, start, end: start, frames: {}, parts: {} };
    startGuides(obj);
    for (let f = start; f <= end; f++) { setFrame(doc, f); made.frames[f] = guideField(doc, obj, s, grid, f); made.end = f; guideCache.set(obj.id, made); yield f; }
  } else if (part === 'data') {
    const first = { parts: {} };
    const settle = (made) => { if (first.made === made) return; first.made = made; made.parts = first.parts; made.apart = true; if (obj.smoke) made.settings = structuredClone(obj.smoke); };
    if (obj.fluid) for (const f of liquidFrames(doc, obj, { start, end, apart: true })) { settle(simCache.get(obj.id)); yield f; }
    else for (const f of smokeFrames(doc, obj, { start, end, own: { noise: false } })) { settle(simCache.get(obj.id)); yield f; }
  } else if (part === 'noise') {
    // The same smoke once more, by the settings it was baked with, now carrying the finer grid. What was there is kept for when the noise is freed.
    const own = { ...cache.settings, noise: true, ...Object.fromEntries(['noiseScale', 'noiseStrength', 'noisePosition', 'noiseTime'].filter((k) => s[k] !== undefined).map((k) => [k, s[k]])) };
    const fine = {};
    cache.coarse ??= { frames: { ...cache.frames }, n: cache.n };
    for (const f of smokeFrames(doc, obj, { start: cache.start, end: cache.end, own, keep: (made) => { fine.made = made; } })) { cache.frames[f] = fine.made.frames[f]; cache.n = fine.made.n; simChanged(); yield f; }
  } else if (part === 'particles') {
    let secondary = [];
    const dt = 1 / (doc.fps || 24);
    cache.foamSize = s.foamSize ?? 0.15;
    for (let f = cache.start; f <= cache.end; f++) {
      const { particles, speeds, solid } = cache.frames[f];
      const liquid = { n: cache.n, h: cache.h, min: cache.min, max: cache.max, solid, particles, velocities: particles.map((_, q) => [speeds[q * 3], speeds[q * 3 + 1], speeds[q * 3 + 2]]) };
      secondary = stepSecondary(liquid, secondary, { dt, gravity: doc.gravity, threshold: s.foamThreshold ?? 1.5, rate: s.foamRate ?? 60, life: s.foamLife ?? 1.5, seed: f });
      cache.frames[f].foam = secondary.map((b) => [b.p[0], b.p[1], b.p[2], b.kind ?? 1]);
      cache.meshes.delete(f);
      simChanged();
      yield f;
    }
  } else {
    Object.assign(cache, { surfaces: true, meshDetail: s.meshDetail ?? 0.75, meshRadius: s.meshRadius ?? 1.5 });
    cache.meshes.clear();
    for (let f = cache.start; f <= cache.end; f++) { liquidMeshAt(doc, obj, f); simChanged(); yield f; }
  }
}

/** Whether a piece can be baked now: what it is made from has to be there. */
export const canBakePart = (obj, part) => partsOf(obj).includes(part) && partState(obj, part) !== 'DONE' && (['guides', 'data'].includes(part) || (simCache.get(obj.id)?.apart && partState(obj, 'data') === 'DONE'));

/** Pieces that stopped on the way: domain and piece → what goes on. */
const stopped = new Map();
/** The bake that is running, if any: { obj, part, frame, start, end, paused }. */
export const bakeState = { running: null };

/** Bakes pieces one after the other. Each `next()` is one frame: { part, frame, start, end }; `pause()` stops it there for later. */
export function bakeJob(doc, obj, parts) {
  const list = [...parts];
  let now = null;
  const job = {
    obj, done: false,
    next() {
      if (!now) {
        let part = list.shift();
        while (part && !canBakePart(obj, part)) part = list.shift();
        if (!part) { job.done = true; return null; }
        const key = `${obj.id}:${part}`;
        const held = stopped.get(key);
        stopped.delete(key);
        // It goes on only in the document it was begun in, and while nothing it depends on was changed.
        const sig = JSON.stringify(settingsOfDomain(obj));
        now = held && held.doc === doc && held.obj === obj && held.sig === sig && partState(obj, part) === 'PAUSED' ? held : { part, key, doc, obj, sig, frames: framesOf(doc, obj, part) };
      }
      const back = doc.frame;
      const step = now.frames.next();
      setFrame(doc, back);
      if (step.done) { mark(obj, now.part, 'DONE'); if (now.part === 'data') simChanged(); now = null; return job.next(); }
      now.frame = step.value;
      mark(obj, now.part, 'PAUSED');
      return { part: now.part, frame: step.value, ...domainRange(doc, obj) };
    },
    pause() { if (now) { stopped.set(now.key, now); now = null; } job.done = true; },
  };
  return job;
}
export function bakeParts(doc, obj, parts = partsOf(obj)) {
  const job = bakeJob(doc, obj, parts);
  let count = 0;
  while (job.next()) count++;
  return count;
}

/** Frees a piece and what was made from it. False when there was nothing. */
export function freePart(obj, part) {
  for (const key of [...stopped.keys()]) if (key.startsWith(`${obj.id}:`) && (part === 'data' || key.endsWith(`:${part}`))) stopped.delete(key);
  if (part === 'guides') return guideCache.delete(obj.id);
  const cache = simCache.get(obj.id);
  if (!cache || (part !== 'data' && partState(obj, part) === 'NONE')) return false;
  if (part === 'data') simCache.delete(obj.id);
  else if (part === 'noise') { if (!cache.coarse) return false; cache.frames = cache.coarse.frames; cache.n = cache.coarse.n; delete cache.coarse; }
  else if (part === 'particles') { for (const f of Object.values(cache.frames)) f.foam = []; cache.meshes.clear(); }
  else { cache.surfaces = false; cache.meshes.clear(); }
  if (cache.parts) delete cache.parts[part];
  simChanged();
  return true;
}
