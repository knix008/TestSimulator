// The modifiers that change the weights of a vertex group: edit, mix and proximity, each held back by a mask (a number, a group or a texture).
import { curvePoints, mapped } from './curvemap.js';
import { edgeMap, v3 } from './mesh.js';

const f32 = Math.fround;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const hash = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const FALLOFFS = {
  LINEAR: (x) => x, SHARP: (x) => x * x, SMOOTH: (x) => x * x * (3 - 2 * x), ROOT: Math.sqrt, ICON_SPHERE: (x) => Math.sqrt(2 * x - x * x), STEP: (x) => (x >= 0.5 ? 1 : 0),
  // Any share of the weight, the same one each time.
  RANDOM: (x, i) => hash(i) * x,
};
const MIXES = {
  SET: (a, b) => b, ADD: (a, b) => a + b, SUB: (a, b) => a - b, MUL: (a, b) => a * b, DIV: (a, b) => (Math.abs(b) < 1e-6 ? a / (b < 0 ? -1e-6 : 1e-6) : a / b), DIF: (a, b) => Math.abs(a - b), AVG: (a, b) => (a + b) / 2, MIN: Math.min, MAX: Math.max,
};
const shaped = (mod) => {
  const curve = mod.falloffType === 'CURVE' ? curvePoints(mod.falloffCurve) : null;
  const shape = curve ? (x) => mapped(curve, x, 0, 1) : FALLOFFS[mod.falloffType] ?? FALLOFFS.LINEAR;
  return (w, i) => { const y = clamp01(shape(clamp01(w), i)); return mod.invert ? 1 - y : y; };
};
const hue = (r, g, b) => { const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)]; const d = high - low; return !d ? 0 : (high === r ? ((g - b) / d + 6) % 6 : high === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6; };
const CHANNELS = {
  INTENSITY: (c) => c.intensity, RED: (c) => c.r, GREEN: (c) => c.g, BLUE: (c) => c.b, ALPHA: (c) => c.a,
  HUE: (c) => hue(c.r, c.g, c.b), SATURATION: (c) => { const high = Math.max(c.r, c.g, c.b); return high ? (high - Math.min(c.r, c.g, c.b)) / high : 0; }, VALUE: (c) => Math.max(c.r, c.g, c.b),
};
/** How much of the change reaches each vertex. A texture counts before a group. */
function maskOf(mod, mesh, ctx) {
  const look = mod.maskTexture ? ctx.texture?.({ texture: mod.maskTexture, textureCoords: mod.maskCoords, textureObject: mod.maskObject, textureBone: mod.maskBone, textureUv: mod.maskUv }, mesh) : null;
  if (look) { const channel = CHANNELS[mod.maskChannel] ?? CHANNELS.INTENSITY; return (i) => mod.maskStrength * channel(look(i, mesh.verts[i])); }
  const group = mod.maskGroup ? mesh.vgroups?.find((g) => g.name === mod.maskGroup) : null;
  if (group) return (i) => mod.maskStrength * (mod.maskGroupInvert ? 1 - (group.w[i] ?? 0) : group.w[i] ?? 0);
  return () => mod.maskStrength;
}
/** Stretches weights so that they run from 0 to 1. */
function normalized(list) {
  let [low, high] = [Infinity, -Infinity];
  for (const w of list) { low = Math.min(low, w); high = Math.max(high, w); }
  return high > low ? list.map((w) => (w - low) / (high - low)) : list;
}

const onEdge = (p, a, b) => { const ab = v3.sub(b, a); const t = clamp01(v3.dot(v3.sub(p, a), ab) / (v3.dot(ab, ab) || 1)); return v3.lerp(a, b, t); };

/** `out` is a copy of `mesh` whose weights may be changed. `tools`: { invert, mulPoint, surfaceIndex }. */
export function weightModifier(mod, mesh, out, ctx, { invert, mulPoint, surfaceIndex }) {
  const name = mod.group;
  const target = out.vgroups?.find((g) => g.name === name);
  if (!target) return out;
  const n = mesh.verts.length;
  const mask = maskOf(mod, mesh, ctx);
  const all = Array.from({ length: n }, (_, i) => i);
  const held = (i) => i in target.w;
  if (mod.type === 'VERTEX_WEIGHT_EDIT') {
    const shape = shaped(mod);
    let next = all.map((i) => { const from = target.w[i] ?? mod.defaultWeight; return from + (shape(from, i) - from) * mask(i); });
    if (mod.normalize) next = normalized(next);
    for (const i of all) {
      const w = clamp01(next[i]);
      if (held(i)) { if (mod.useRemove && f32(w) <= f32(mod.removeThreshold)) delete target.w[i]; else target.w[i] = w; } else if (mod.useAdd && f32(w) >= f32(mod.addThreshold)) target.w[i] = w;
    }
    return out;
  }
  if (mod.type === 'VERTEX_WEIGHT_MIX') {
    const other = mesh.vgroups?.find((g) => g.name === mod.groupB);
    const touched = all.filter((i) => { const [a, b] = [held(i), Boolean(other && i in other.w)]; return { ALL: true, A: a, B: b, OR: a || b, AND: a && b }[mod.mixSet] ?? true; });
    const side = (w, over) => (over ? 1 - w : w);
    const mix = MIXES[mod.mixMode] ?? MIXES.SET;
    let next = touched.map((i) => {
      const a = side(target.w[i] ?? mod.defaultWeight, mod.invertA);
      return a + (mix(a, side(other?.w[i] ?? mod.defaultWeightB, mod.invertB)) - a) * mask(i);
    });
    if (mod.normalize) next = normalized(next);
    touched.forEach((i, k) => { target.w[i] = clamp01(next[k]); });
    return out;
  }
  const matrix = mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
  if (!matrix) return out;
  let far = null;
  if (mod.mode === 'GEOMETRY') {
    const mesh2 = ctx.meshInLocal?.(mod.object);
    const back = invert(matrix);
    if (!back) return out;
    if (mesh2?.verts.length) {
      // Distances are those of the target's own space.
      const own = { ...mesh2, verts: mesh2.verts.map((p) => mulPoint(back, p)) };
      const tests = [
        mod.byVertex && ((p) => own.verts.reduce((d, q) => Math.min(d, v3.dist(p, q)), Infinity)),
        mod.byEdge && ((edges) => (p) => edges.reduce((d, e) => Math.min(d, v3.dist(p, onEdge(p, own.verts[e.a], own.verts[e.b]))), Infinity))([...edgeMap(own).values()]),
        mod.byFace && ((find) => find && ((p) => find(p).distance))(surfaceIndex(own)),
      ].filter(Boolean);
      if (tests.length) far = (i) => { const p = mulPoint(back, mesh.verts[i]); return Math.min(...tests.map((f) => f(p))); };
    }
  }
  if (!far) {
    // From origin to origin, the same for every vertex; with no mesh to measure to, from each vertex.
    const own = [matrix[12], matrix[13], matrix[14]];
    const world = ctx.toWorld?.();
    const to = world ? mulPoint(world, own) : own;
    const from = (p) => v3.dist(to, world ? mulPoint(world, p) : p);
    const apart = from([0, 0, 0]);
    far = mod.mode === 'GEOMETRY' ? (i) => from(mesh.verts[i]) : () => apart;
  }
  const shape = shaped(mod);
  const span = mod.maxDistance - mod.minDistance;
  const members = Object.keys(target.w).map(Number);
  let next = members.map((i) => {
    const d = far(i);
    const from = target.w[i];
    return from + (shape(Math.abs(span) < 1e-9 ? Number(d > mod.maxDistance) : (d - mod.minDistance) / span, i) - from) * mask(i);
  });
  if (mod.normalize) next = normalized(next);
  members.forEach((i, k) => { target.w[i] = clamp01(next[k]); });
  return out;
}
