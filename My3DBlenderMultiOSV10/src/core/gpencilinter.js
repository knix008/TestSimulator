// Drawings between drawings: strokes paired, given as many points as one another, turned about where that is the shorter way, and mixed.
import { easeBetween } from './anim.js';
import { v3 } from './mesh.js';
import { keysOf } from './gpencil.js';
import { evenOut, kindOf, mixPoints, pickPoints, radiusAt, setRadii, strengthAt, walked } from './gpencilstroke.js';
import { dropFrame } from './gpencillayers.js';
import { mapped } from './curvemap.js';

export const EASE_TYPES = ['LINEAR', 'CUSTOM', 'SINE', 'QUAD', 'CUBIC', 'QUART', 'QUINT', 'EXPO', 'CIRC', 'BACK', 'BOUNCE', 'ELASTIC'];
/** How far along something is at a part of the way. `curve`: the drawn curve of CUSTOM. */
export function wayAt(t, { type = 'LINEAR', easing = 'EASE_IN', back = 1.702, amplitude = 0.15, period = 0.15 } = {}, curve = null) {
  if (type === 'LINEAR') return t;
  if (type === 'CUSTOM') return curve ? mapped(curve, t) : t;
  const way = easing === 'AUTO' ? (['BACK', 'BOUNCE', 'ELASTIC'].includes(type) ? 'OUT' : 'IN') : easing.slice(5);
  return easeBetween(type, way, t, { back, amplitude, period });
}

const sub = v3.sub;
const apart = (a, b) => { const d = sub(a, b); return v3.dot(d, d); };
const SHARP = (15 * Math.PI) / 180;
/** Whether a stroke has to be turned about to go to another the short way: they run against one another, or their ways there cross. */
export function runsBack(from, to) {
  const [a, b, c, d] = [from[0], from.at(-1), to[0], to.at(-1)];
  const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  if (side(a, c, b) * side(a, c, d) < 0 && side(b, d, a) * side(b, d, c) < 0) {
    const [p, q] = [v3.norm(sub(c, a)), v3.norm(sub(d, b))];
    if (Math.acos(Math.max(-1, Math.min(1, v3.dot(p, q)))) >= SHARP) return true;
    // Ways that hardly part: whichever ends are nearer to each other belong together.
    return apart(a, c) >= apart(b, c) ? apart(b, c) >= apart(b, d) : apart(a, d) >= apart(a, c);
  }
  return v3.dot(sub(b, a), sub(d, c)) < 0;
}

/** Rows for mixPoints that give a stroke `count` points: all it has, and more between them where it is long. */
export function padded(points, count, closed) {
  const n = points.length;
  const pieces = closed ? n : n - 1;
  const free = count - n;
  if (pieces < 1) return Array.from({ length: count }, () => [0, 0, 0]);
  const along = [0];
  for (let i = 0; i < pieces; i++) along.push(along[i] + v3.dist(points[i], points[(i + 1) % n]));
  const total = along.at(-1);
  const upTo = (i) => (total > 0 ? Math.round((along[i] / total) * free) : i === pieces ? free : 0);
  const rows = [];
  for (let i = 0; i < pieces; i++) {
    const more = upTo(i + 1) - upTo(i);
    for (let k = 0; k <= more; k++) rows.push([i, (i + 1) % n, k / (more + 1)]);
  }
  if (!closed) rows.push([n - 1, n - 1, 0]);
  return rows;
}
const turned = (s) => pickPoints(s, s.points.map((_, i) => s.points.length - 1 - i));
const mix = (a, b, t) => (typeof a === 'number' ? a + (b - a) * t : a.map((x, k) => x + (b[k] - x) * t));

/** One stroke on its way to another. */
export function strokeBetween(from, to, t, { flip = 'AUTO', smooth = 0, rounds = 1 } = {}) {
  const same = kindOf(from) === kindOf(to) && from.points.length === to.points.length && (kindOf(from) !== 'POLY');
  let [a, b] = same ? [from, to] : [kindOf(from) === 'POLY' ? from : walked(from), kindOf(to) === 'POLY' ? to : walked(to)];
  if (!a.points.length || !b.points.length) return null;
  if (!same && (flip === 'FLIP' || (flip === 'AUTO' && runsBack(a.points, b.points)))) { if (a.points.length < b.points.length) a = turned(a); else b = turned(b); }
  const count = Math.max(a.points.length, b.points.length);
  if (a.points.length < count) a = mixPoints(a, padded(a.points, count, Boolean(a.cyclic)));
  if (b.points.length < count) b = mixPoints(b, padded(b.points, count, Boolean(b.cyclic)));
  const out = { ...a, points: a.points.map((p, i) => mix(p, b.points[i], t)) };
  setRadii(out, a.points.map((_, i) => mix(radiusAt(a, i), radiusAt(b, i), t)));
  const each = (key, read) => { if (a[key] || b[key]) out[key] = a.points.map((_, i) => mix(read(a, i), read(b, i), t)); };
  each('strength', strengthAt);
  each('colors', (s, i) => s.colors?.[i] ?? [0, 0, 0, 0]);
  each('turns', (s, i) => s.turns?.[i] ?? 0);
  if (same && a.handles && b.handles) out.handles = a.handles.map((h, i) => h.map((x, k) => mix(x, b.handles[i][k], t)));
  for (const [key, def] of [['fillOpacity', 1], ['softness', 0]]) if (a[key] != null || b[key] != null) out[key] = mix(a[key] ?? def, b[key] ?? def, t);
  if (a.fillTint || b.fillTint) out.fillTint = mix(a.fillTint ?? [0, 0, 0, 0], b.fillTint ?? [0, 0, 0, 0], t);
  const groups = new Set([...Object.keys(a.weights ?? {}), ...Object.keys(b.weights ?? {})]);
  if (groups.size) out.weights = Object.fromEntries([...groups].map((g) => [g, a.points.map((_, i) => mix(a.weights?.[g]?.[i] ?? 0, b.weights?.[g]?.[i] ?? 0, t))]));
  if (a.sel || b.sel) { const [x, y] = [a.sel ?? [], b.sel ?? []]; const sel = out.points.map((_, i) => ((x[i] && t <= 0.5) || (y[i] && t >= 0.5) ? (x[i] || 0) | (y[i] || 0) : 0)); if (sel.some(Boolean)) out.sel = sel; else delete out.sel; }
  if (smooth > 0 && out.points.length > 2) out.points = evenOut(out.points, rounds, () => smooth, { keep: true, closed: Boolean(out.cyclic), ends: false });
  delete out.times;
  delete out.begun;
  return out;
}

/** The drawings before and after a frame, at their frames; null without both. `skip`: those that were made in between do not count. */
export function around(layer, frame, skip = false) {
  if (!layer.keyed) return null;
  const keys = keysOf(layer).filter((f) => !skip || !layer.breakdowns?.includes(f));
  const before = keys.findLast((f) => f <= frame);
  const after = keys.find((f) => f > frame);
  return before == null || after == null ? null : { before, after };
}
const at = (layer, f) => layer.strokes.filter((s) => (s.frame ?? 0) === f);
/** Strokes of one drawing with those of the next they turn into: in their order, or, by selection, what is selected in both. Those of the first without a partner stay as they are. */
export function pairStrokes(a, b, bySelection = false) {
  const on = (s) => Boolean(s.sel?.some(Boolean));
  const [pa, pb] = [a.filter(on), b.filter(on)];
  if (!bySelection || !pa.length || !pb.length) return a.map((s, i) => [s, b[i] ?? null]);
  return a.map((s) => [s, pa.includes(s) ? pb[pa.indexOf(s)] ?? null : null]);
}
/** Puts a drawing between two others in a layer, marked as one that was made so. */
export function drawBetween(layer, frame, ends, t, { bySelection = false, ...how } = {}) {
  const pairs = pairStrokes(at(layer, ends.before), at(layer, ends.after), bySelection);
  const made = pairs.map(([p, q]) => strokeBetween(p, q ?? p, q ? t : 0, q ? how : { ...how, flip: 'NONE' })).filter(Boolean).map((s) => ({ ...structuredClone(s), frame }));
  dropFrame(layer, frame);
  if (made.length) layer.strokes.push(...made); else (layer.blanks ??= []).push(frame);
  layer.breakdowns = [...new Set([...(layer.breakdowns ?? []), frame])].sort((x, y) => x - y);
  return made;
}
