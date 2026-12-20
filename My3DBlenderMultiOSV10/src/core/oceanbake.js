// An ocean kept as it was baked: the settings of that moment and a stretch of frames, outside of which it stands still. Only there does foam gather:
// what a frame whips up comes on top of what is left of the frame before: its square, so that thin foam goes first, times the fade. Nothing but the settings is kept in the document; the same ones make the
// same sea again.
//
//   mod.baked   { start, end, fade, settings }
import { oceanMesh } from './remesh.js';

const kept = new Map(); // a baked ocean, by what it was baked with → foam by frame
const KEEP = 4;

const seaAt = (settings, frame, ctx) => oceanMesh({ ...settings, time: ((frame - 1) / (ctx.fps ?? 24)) * settings.speed });

/** The foam of every vertex at a frame, gathered from the first one on. `make(frame)` gives { foam, lasts } there. */
function gathered(baked, frame, key, make) {
  let frames = kept.get(key);
  if (frames) kept.delete(key); else frames = new Map();
  kept.set(key, frames);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value);
  if (frames.has(frame)) return frames.get(frame);
  let at = frame;
  while (at > baked.start && !frames.has(at - 1)) at -= 1;
  let before = at > baked.start ? frames.get(at - 1) : null;
  for (; at <= frame; at++) {
    const { foam: now, lasts } = make(at);
    const left = before;
    before = left && left.length === now.length ? Float32Array.from(now, (f, i) => Math.min(1, f + left[i] ** 2 * baked.fade * (lasts?.[i] ?? 1))) : Float32Array.from(now);
    frames.set(at, before);
  }
  return before;
}

const foamColours = (foam) => foam.map((v) => [0.2 + 0.8 * v, 0.4 + 0.6 * v, 0.55 + 0.45 * v]);
/** The sea of a baked modifier at the frame of `ctx`, made by `make(settings, frame, ctx)`. */
export function bakedOcean(mod, ctx = {}, make = seaAt) {
  const { baked } = mod;
  const frame = Math.max(baked.start, Math.min(baked.end, Math.round(ctx.frame ?? 1)));
  const layer = baked.settings.foamLayerName || 'foam';
  const foamOf = (sea) => sea.foam ?? sea.attributes?.[layer];
  const mesh = make(baked.settings, frame, ctx);
  if (!foamOf(mesh)) return mesh;
  const foam = [...gathered(baked, frame, JSON.stringify([baked, ctx.fps ?? 24]), (f) => { const sea = make({ ...baked.settings, lasting: true }, f, ctx); return { foam: foamOf(sea), lasts: sea.foamLasts }; })];
  if (baked.settings.full) return { ...mesh, ...(mesh.foam ? { foam, colors: foamColours(foam) } : {}), attributes: { ...mesh.attributes, [layer]: foam } };
  const spray = mesh.attributes?.spray;
  // Spray is as long as there is foam under it.
  const grown = spray && { spray: spray.map((s, i) => { const l = Math.hypot(...s); return l > 1e-9 ? s.map((x) => (x / l) * foam[i]) : s; }) };
  return { ...mesh, foam, colors: foamColours(foam), attributes: { ...mesh.attributes, foam, ...grown } };
}

export function bakeOcean(mod) {
  const { name, show, showRender, baked, frameStart = 1, frameEnd = 250, foamFade = 0.98, ...settings } = mod;
  mod.baked = { start: frameStart, end: Math.max(frameStart, frameEnd), fade: foamFade, settings: structuredClone(settings) };
}
