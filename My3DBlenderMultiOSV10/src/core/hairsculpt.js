// Brushes for hair curves (Sculpt Mode of a CURVES object). One touch takes the curves as a part and gives them back changed.
// A brush asks `near(p)`: how far a place is from its middle, 0 there and 1 at its rim. On the screen that is a tube through the scene or a ball at
// the depth of the hair; in a script a ball. Everything is in the object's own space.
import { CATMULL, curveCount, curveType, settleHandles } from './gn/curves.js';
import { attrOf, curvesPart, domainSize, joinParts, positions, withAttr, withAttrs } from './gn/geometry.js';
import { v3 } from './mesh.js';
import { rebuild, SEL, selectionDomain, weightsOf, withSelection } from './haircurves.js';
import { ROOT } from './hairsurface.js';
import { pointTree } from './trimesh.js';
import { curveTable, tableAt } from './brushes.js';

export const CURVES_BRUSHES = {
  SELECTION_PAINT: { en: 'Selection Paint', ko: '선택 칠하기', icon: 'select-paint' }, COMB: { en: 'Comb', ko: '빗질', icon: 'hair-comb' }, ADD: { en: 'Add', ko: '추가', icon: 'hair-add' }, DELETE: { en: 'Delete', ko: '삭제', icon: 'hair-cut' }, DENSITY: { en: 'Density', ko: '밀도', icon: 'hair-density' },
  GROW_SHRINK: { en: 'Grow / Shrink', ko: '늘이기 / 줄이기', icon: 'hair-grow' }, SNAKE_HOOK: { en: 'Snake Hook', ko: '끝 끌기', icon: 'hair-hook' }, SMOOTH: { en: 'Smooth', ko: '부드럽게', icon: 'hair-smooth' }, PINCH: { en: 'Pinch', ko: '모으기', icon: 'hair-pinch' }, PUFF: { en: 'Puff', ko: '부풀리기', icon: 'hair-puff' }, SLIDE: { en: 'Slide', ko: '밀어 옮기기', icon: 'hair-slide' },
};
const NEW = { pointsPerCurve: 8, curveLength: 0.3, curveRadius: 0.01, interpolateLength: true, interpolateRadius: true, interpolateShape: true, interpolatePoints: true, frontOnly: true };
const OWN = { SELECTION_PAINT: {}, COMB: {}, ADD: { ...NEW, count: 5 }, DELETE: {}, DENSITY: { ...NEW, mode: 'AUTO', minDistance: 0.1, attempts: 100 }, GROW_SHRINK: { scaleUniform: true, minLength: 0.01 }, SNAKE_HOOK: {}, SMOOTH: {}, PINCH: {}, PUFF: {}, SLIDE: {} };
/** What a brush starts with. `radius` is in pixels; `shape` TUBE reaches through the scene, SPHERE only as deep as it is wide. */
export const defaultCurvesBrush = (tool) => ({ radius: 50, strength: 1, invert: false, shape: ['ADD', 'DENSITY'].includes(tool) ? 'TUBE' : 'SPHERE', ...structuredClone(OWN[tool]) });
/** The brushes a document keeps: { tool, symmetry: [x, y, z], brushes: { tool: settings } }. */
export const curvesSculpt = (doc) => (doc.curvesSculpt ??= { tool: 'COMB', symmetry: [false, false, false], brushes: {} });
export const curvesBrush = (doc, tool = curvesSculpt(doc).tool) => { const s = curvesSculpt(doc); return (s.brushes[tool] = { ...defaultCurvesBrush(tool), ...s.brushes[tool] }); };

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const at = (p, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
const put = (p, i, v) => { p[i * 3] = v[0]; p[i * 3 + 1] = v[1]; p[i * 3 + 2] = v[2]; };
const flipsOf = (sym) => { let out = [[1, 1, 1]]; sym?.forEach((on, k) => { if (on) out = out.flatMap((f) => [f, f.map((x, q) => (q === k ? -x : x))]); }); return out; };
const flipped = (f, p) => [p[0] * f[0], p[1] * f[1], p[2] * f[2]];
/** The turn that takes one direction to another the shortest way. */
const turnTo = (from, to) => {
  const c = Math.max(-1, Math.min(1, v3.dot(from, to)));
  if (c > 1 - 1e-12) return (v) => v;
  const axis = v3.norm(v3.cross(from, c < -1 + 1e-9 ? (Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]) : to));
  const s = Math.sqrt(1 - c * c);
  return (v) => v3.add(v3.add(v3.mul(v, c), v3.mul(v3.cross(axis, v), s)), v3.mul(axis, v3.dot(axis, v) * (1 - c)));
};
const lengthsOf = (pts) => pts.slice(1).map((p, i) => v3.dist(p, pts[i]));
const total = (list) => list.reduce((a, b) => a + b, 0);
/** Points of a polyline at the given lengths; beyond its end it goes straight on. */
function along(pts, lengths, want) {
  const out = []; let i = 1; let before = 0;
  for (const x of want) { while (i < pts.length - 1 && before + lengths[i - 1] < x) { before += lengths[i - 1]; i++; } out.push(v3.lerp(pts[i - 1], pts[i], (x - before) / (lengths[i - 1] || 1))); }
  return out;
}
/** The lengths at which the points of a curve lie, all times `t`. */
const marks = (lengths, t = 1) => { let sum = 0; return [0, ...lengths.map((l) => (sum += l) * t)]; };
const holdLengths = (pts, lengths) => { for (let i = 1; i < pts.length; i++) { const d = v3.sub(pts[i], pts[i - 1]); const l = v3.len(d); pts[i] = v3.add(pts[i - 1], l > 1e-12 ? v3.mul(d, lengths[i - 1] / l) : [0, 0, lengths[i - 1]]); } };
/** Longer or shorter: stretched as a whole, or grown on at the tip and cut back from there. */
function resize(pts, length, uniform) {
  const lengths = lengthsOf(pts); const all = total(lengths); if (all < 1e-12) return pts;
  return uniform ? pts.map((p) => v3.add(pts[0], v3.mul(v3.sub(p, pts[0]), length / all))) : along(pts, lengths, marks(lengths, length / all));
}

/**
 * One touch. `b`: the brush's settings with `tool`; `o`: { near, delta, middle, hit: { point, normal }, reach, surface (a finder of hairsurface.js),
 * next (random numbers), stroke (an object kept for a whole stroke), symmetry, collision: distance or null, facing(point, normal), towards(p) → where
 * pinching pulls p }. Returns the part, or null when nothing changed.
 */
export function sculptHair(part, b, o) {
  let now = part; let changed = false; const stroke = o.stroke ?? {};
  flipsOf(o.symmetry).forEach((f, side) => {
    const own = (stroke[`side${side}`] ??= {}); const turn = (p) => flipped(f, p);
    const mine = side === 0 ? o : { ...o, near: (p) => o.near(turn(p)), delta: turn(o.delta ?? [0, 0, 0]), hit: o.hit && { point: turn(o.hit.point), normal: turn(o.hit.normal) }, middle: o.middle && turn(o.middle), facing: o.facing && ((p, n) => o.facing(turn(p), turn(n))), towards: o.towards && ((p) => turn(o.towards(turn(p)))) };
    const out = TOOLS[b.tool](now, b, { delta: [0, 0, 0], ...mine, own }); if (out) { now = out; changed = true; }
  });
  return changed ? settleHandles(now) : null;
}

/** Curves changed one by one: `fn(points, c, weight)` gives new points or null. Handles go along with their points. */
function eachCurve(part, o, fn, lengths = false) {
  const was = positions(part); const p = was.slice(); const share = weightsOf(part, 'CURVE'); let hit = false;
  for (let c = 0; c < curveCount(part); c++) {
    const [a, e] = [part.start[c], part.start[c + 1]]; if (e - a < 2 || !(share[c] > 0)) continue;
    const pts = Array.from({ length: e - a }, (_, i) => at(p, a + i)); const out = fn(pts.map((x) => [...x]), c, Number(share[c])); if (!out) continue; hit = true;
    if (lengths) { const l = lengthsOf(pts); holdLengths(out, l); if (o.collision != null && o.surface) offSkin(out, l, o); }
    out.forEach((x, i) => put(p, a + i, x));
  }
  if (!hit) return null; const cols = [['position', { ...part.attrs.get('position'), data: p }]];
  for (const k of ['handle_left', 'handle_right']) { const a = part.attrs.get(k); if (a) cols.push([k, { ...a, data: a.data.map((x, i) => x + p[i] - was[i]) }]); }
  return withAttrs(part, cols);
}
/** Hair that was pushed under the surface comes back out of it. */
function offSkin(pts, lengths, o) {
  const off = Math.max(0, o.collision); const tie = (i) => { const d = v3.sub(pts[i], pts[i - 1]); const l = v3.len(d); if (l > 1e-12) pts[i] = v3.add(pts[i - 1], v3.mul(d, lengths[i - 1] / l)); };
  for (let i = 1; i < pts.length; i++) {
    tie(i); const c = o.surface.closest(pts[i], Math.max(off, 1e-9) + lengths[i - 1] * 2); if (!c) continue;
    // Half the distance at the first point: it has to leave the skin somewhere.
    const high = v3.dot(v3.sub(pts[i], c.point), c.normal); const want = off * Math.min(1, i / 2); if (high < want) { pts[i] = v3.add(c.point, v3.mul(c.normal, want)); tie(i); }
  }
}
/** How near a curve comes to the brush, looked at between its points too. */
function closeness(pts, near) { let best = Infinity; pts.forEach((p, i) => { best = Math.min(best, near(p)); if (i) for (const t of [0.25, 0.5, 0.75]) best = Math.min(best, near(v3.lerp(pts[i - 1], p, t))); }); return best; }
const gripOf = (pts, b, o, share) => { const d = closeness(pts, o.near); return d < 1 ? smooth(1 - d) * b.strength * share : 0; };
/** Each point of a curve but its root moved on its own as far as the brush holds it: `fn(p, weight, i, points, d)`. */
const eachPoint = (part, b, o, fn, lengths) => eachCurve(part, o, (pts, c, share) => { let hit = false; const out = pts.map((p, i) => { if (!i) return p; const d = o.near(p); if (d >= 1) return p; hit = true; return fn(p, smooth(1 - d) * b.strength * share, i, pts, d); }); return hit ? out : null; }, lengths);
const pointsOf = (part, c) => { const p = positions(part); return Array.from({ length: part.start[c + 1] - part.start[c] }, (_, i) => at(p, part.start[c] + i)); };
const rootsOf = (part) => { const p = positions(part); const out = new Float64Array(curveCount(part) * 3); for (let c = 0; c < curveCount(part); c++) if (part.start[c + 1] > part.start[c]) out.set(at(p, part.start[c]), c * 3); return out; };
function without(part, goes) { const rows = []; for (let c = 0; c < curveCount(part); c++) if (!goes(c)) rows.push({ c, pts: Array.from({ length: part.start[c + 1] - part.start[c] }, (_, i) => part.start[c] + i) }); return rows.length === curveCount(part) ? null : rebuild(part, rows); }

const TOOLS = {
  // `falloff`: how much of it reaches each part of a hair, from its root to its tip.
  COMB: (part, b, o) => { const share = b.falloff ? curveTable(b.falloff) : null; return eachPoint(part, b, o, (p, w, i, pts) => v3.add(p, v3.mul(o.delta, share ? w * tableAt(share, i / (pts.length - 1)) : w)), true); },
  PINCH: (part, b, o) => { const middle = o.middle ?? o.hit?.point; if (!middle && !o.towards) return null; const k = b.invert ? -0.1 : 0.1; return eachPoint(part, b, o, (p, w, i, pts, d) => v3.lerp(p, o.towards?.(p) ?? middle, k * w * d), true); },
  SMOOTH: (part, b, o) => eachPoint(part, b, o, (p, w, i, pts) => (i === pts.length - 1 ? p : v3.lerp(p, v3.lerp(pts[i - 1], pts[i + 1], 0.5), w))),
  PUFF: (part, b, o) => eachCurve(part, o, (pts, c, share) => {
    const k = gripOf(pts, b, o, share); if (!(k > 0)) return null; const up = o.surface?.closest(pts[0])?.normal; if (!up) return null; const far = marks(lengthsOf(pts));
    return pts.map((p, i) => { if (!i) return p; const d = v3.sub(p, pts[0]); const flat = v3.sub(d, v3.mul(up, v3.dot(d, up))); const to = b.invert ? (v3.len(flat) > 1e-9 ? v3.mul(v3.norm(flat), far[i]) : d) : v3.mul(up, far[i]); return v3.add(pts[0], v3.lerp(d, to, k * 0.1)); });
  }, true),
  SNAKE_HOOK: (part, b, o) => eachCurve(part, o, (pts, c, share) => {
    const tip = pts.at(-1); const d = o.near(tip); if (d >= 1) return null; const lengths = lengthsOf(pts); const all = total(lengths);
    // The tip goes where it is pulled; the rest is laid out anew along the line to it, in the old proportions.
    const line = [...pts.slice(0, -1), v3.add(tip, v3.mul(o.delta, smooth(1 - d) * b.strength * share))]; const laid = lengthsOf(line); return along(line, laid, marks(lengths, all > 1e-12 ? total(laid) / all : 1));
  }),
  GROW_SHRINK(part, b, o) {
    const way = v3.len(o.delta); if (!way) return null;
    return eachCurve(part, o, (pts, c, share) => { const k = gripOf(pts, b, o, share); if (!(k > 0)) return null; const all = total(lengthsOf(pts)); const want = b.invert ? Math.max(Math.min(all, b.minLength), all - way * k) : all + way * k; return want === all ? null : resize(pts, want, b.scaleUniform); });
  },
  SLIDE(part, b, o) {
    if (!o.surface) return null; const share = weightsOf(part, 'CURVE'); const p = positions(part);
    // Which hair goes along, and how much, is settled when the stroke begins.
    if (!o.own.slide) { o.own.slide = new Map(); for (let c = 0; c < curveCount(part); c++) { if (part.start[c + 1] === part.start[c] || !(share[c] > 0)) continue; const d = o.near(at(p, part.start[c])); if (d < 1) o.own.slide.set(c, smooth(1 - d) * b.strength * share[c]); } }
    if (!o.own.slide.size || !v3.len(o.delta)) return null; const spot = part.attrs.get(ROOT); const uv = spot?.data.slice();
    const out = eachCurve(part, o, (pts, c) => {
      const k = o.own.slide.get(c); if (!k) return null; const [from, to] = [o.surface.closest(pts[0]), o.surface.closest(v3.add(pts[0], v3.mul(o.delta, k)))]; const turn = turnTo(from.normal, to.normal);
      if (uv && to.uv) { uv[c * 3] = to.uv[0]; uv[c * 3 + 1] = to.uv[1]; } return pts.map((q) => v3.add(to.point, turn(v3.sub(q, pts[0]))));
    });
    return out && uv ? withAttr(out, ROOT, { ...spot, data: uv }) : out;
  },
  DELETE: (part, b, o) => { const share = weightsOf(part, 'CURVE'); return without(part, (c) => share[c] > 0 && closeness(pointsOf(part, c), o.near) < 1); },
  SELECTION_PAINT(part, b, o) {
    const domain = selectionDomain(part); const p = positions(part); const held = Float64Array.from(weightsOf(part, domain)); const goal = b.invert ? 0 : 1; let hit = false;
    for (let i = 0; i < domainSize(part, domain); i++) { const d = domain === 'POINT' ? o.near(at(p, i)) : closeness(pointsOf(part, i), o.near); if (d >= 1) continue; const next = held[i] + (goal - held[i]) * smooth(1 - d) * b.strength; if (next !== held[i]) { held[i] = next; hit = true; } }
    return hit ? withSelection(part, held, domain) : null;
  },
  ADD(part, b, o) { if (!o.surface || !o.hit) return null; const spots = []; for (let i = 0; i < Math.max(1, Math.round(b.count)); i++) { const s = scatter(o, b, b.count > 1); if (s) spots.push(s); } return grown(part, b, o, spots); },
  DENSITY(part, b, o) {
    const gap = Math.max(1e-6, b.minDistance); const p = positions(part); const roots = rootsOf(part); const tree = pointTree(roots); const crowd = roots.length / 3;
    let mode = b.mode === 'AUTO' ? (b.invert ? 'REMOVE' : o.own.density) : (b.mode === 'ADD') !== Boolean(b.invert) ? 'ADD' : 'REMOVE';
    if (!mode) {
      // Of itself it thins out where most roots stand too close already, and fills up elsewhere.
      let [inside, close] = [0, 0]; for (let i = 0; i < crowd; i++) { const q = at(roots, i); if (o.near(q) >= 1) continue; inside++; if (tree.nearest(q[0], q[1], q[2], gap * 0.999, 1, (k) => k !== i).length) close++; } mode = o.own.density = inside && close > inside / 2 ? 'REMOVE' : 'ADD';
    }
    if (mode === 'ADD') {
      if (!o.surface || !o.hit) return null; const spots = []; const free = (q) => !tree.nearest(q[0], q[1], q[2], gap, 1).length && spots.every((s) => v3.dist(s.point, q) >= gap);
      for (let i = 0; i < b.attempts; i++) { const s = scatter(o, b, true); if (s && free(s.point)) spots.push(s); } return grown(part, b, o, spots);
    }
    const share = weightsOf(part, 'CURVE'); const gone = new Uint8Array(crowd);
    for (let c = 0; c < crowd; c++) {
      if (!(share[c] > 0) || part.start[c + 1] === part.start[c]) continue; const q = at(p, part.start[c]); const d = o.near(q); if (d >= 1 || (b.strength < 1 && o.next() > b.strength * smooth(1 - d) * 2)) continue;
      if (tree.nearest(q[0], q[1], q[2], gap * 0.999999, 1, (i) => i !== c && !gone[i]).length) gone[c] = 1;
    }
    return without(part, (c) => gone[c]);
  },
};
/** A place of the surface under the brush by chance. */
function scatter(o, b, spread) {
  const { point, normal } = o.hit; const side = v3.norm(v3.cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])); const up = v3.cross(normal, side); const [a, d] = spread ? [o.next() * Math.PI * 2, (o.reach ?? 0.1) * Math.sqrt(o.next())] : [0, 0];
  const c = o.surface.closest(v3.add(point, v3.add(v3.mul(side, Math.cos(a) * d), v3.mul(up, Math.sin(a) * d)))); return c && (!b.frontOnly || !o.facing || o.facing(c.point, c.normal)) ? c : null;
}
/** New curves standing at `spots`, like those beside them as far as the brush asks for it. */
function grown(part, b, o, spots) {
  if (!spots.length) return null; const old = curveCount(part); const tree = old && (b.interpolateLength || b.interpolateRadius || b.interpolateShape || b.interpolatePoints) ? pointTree(rootsOf(part)) : null;
  const radius = part.attrs.get('radius')?.data; const [sizes, pos, thick, uv] = [[], [], [], []];
  for (const s of spots) {
    const best = tree ? tree.nearest(...s.point, 1e9, 5, (i) => part.start[i + 1] - part.start[i] > 1) : []; const near = best.some((x) => x.d < 1e-9) ? best.filter((x) => x.d < 1e-9) : best; const sum = near.reduce((t, x) => t + 1 / (x.d + 1e-12), 0); const shares = near.map((x) => 1 / (x.d + 1e-12) / sum);
    const beside = near.map(({ i }) => { const pts = pointsOf(part, i); const lengths = lengthsOf(pts); return { i, pts, lengths, all: total(lengths) }; }); const some = beside.length > 0;
    const n = Math.max(2, some && b.interpolatePoints ? Math.max(...beside.map((c) => c.pts.length)) : Math.round(b.pointsPerCurve)); const long = some && b.interpolateLength ? beside.reduce((t, c, k) => t + c.all * shares[k], 0) : b.curveLength;
    let pts = Array.from({ length: n }, (_, k) => v3.mul(s.normal, (long * k) / (n - 1)));
    if (some && b.interpolateShape) {
      // The shape of each neighbour, turned from how the surface lies there to how it lies here.
      const laid = beside.map((c) => { const turn = turnTo(o.surface.closest(c.pts[0]).normal, s.normal); return along(c.pts, c.lengths, Array.from({ length: n }, (_, k) => (c.all * k) / (n - 1))).map((q) => v3.mul(turn(v3.sub(q, c.pts[0])), c.all > 1e-12 ? long / c.all : 1)); });
      pts = pts.map((_, k) => laid.reduce((v, shape, j) => v3.add(v, v3.mul(shape[k], shares[j])), [0, 0, 0]));
    }
    for (const q of pts) pos.push(...v3.add(s.point, q)); sizes.push(n); uv.push(s.uv?.[0] ?? 0, s.uv?.[1] ?? 0, 0);
    const thickness = (c, t) => { const x = t * (c.pts.length - 1); const i = Math.min(c.pts.length - 2, Math.floor(x)); const a = part.start[c.i] + i; return radius[a] + (radius[a + 1] - radius[a]) * (x - i); };
    for (let k = 0; k < n; k++) thick.push(some && radius && b.interpolateRadius ? beside.reduce((t, c, j) => t + thickness(c, k / (n - 1)) * shares[j], 0) : b.curveRadius);
  }
  const start = new Int32Array(sizes.length + 1); sizes.forEach((n, i) => { start[i + 1] = start[i] + n; }); const m = sizes.length; const attrs = new Map();
  if (radius || !old) attrs.set('radius', attrOf('POINT', 'VALUE', Float64Array.from(thick))); if (spots[0].uv) attrs.set(ROOT, attrOf('CURVE', 'VECTOR', Float64Array.from(uv), 'FLOAT2'));
  const sel = part.attrs.get(SEL); if (sel) { const n = sel.domain === 'CURVE' ? m : start[m]; attrs.set(SEL, attrOf(sel.domain, sel.type, sel.type === 'BOOLEAN' ? new Uint8Array(n).fill(1) : new Float64Array(n).fill(1))); }
  if (part.attrs.has('curve_type')) attrs.set('curve_type', attrOf('CURVE', 'INT', new Int32Array(m).fill(old && curveType(part).every((t) => t === 1) ? 1 : CATMULL), 'INT8'));
  const made = curvesPart(start, Float64Array.from(pos), { attrs, materials: part.materials }); return old ? joinParts([part, made]) : made;
}

// ─────────────── choosing while sculpting
/** Selects what lies within `distance` of what is selected; a distance below zero takes away from the rim. */
export function growSelection(part, distance) {
  const domain = selectionDomain(part); const sel = Float64Array.from(weightsOf(part, domain)); if (!distance) return null; const p = positions(part); const n = p.length / 3; const owner = domain === 'CURVE' ? new Int32Array(n) : null;
  if (owner) for (let c = 0; c < curveCount(part); c++) owner.fill(c, part.start[c], part.start[c + 1]); const of = (i) => (owner ? owner[i] : i); const want = distance > 0; const from = [];
  for (let i = 0; i < n; i++) if (sel[of(i)] > 0 === want) from.push(i); if (!from.length || from.length === n) return null;
  const tree = pointTree(Float64Array.from(from.flatMap((i) => at(p, i)))); const out = sel.slice(); let hit = false;
  for (let i = 0; i < n; i++) if (sel[of(i)] > 0 !== want && tree.nearest(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], Math.abs(distance), 1).length) { out[of(i)] = want ? 1 : 0; hit = true; }
  return hit ? withSelection(part, out, domain) : null;
}
export function randomSelection(part, { partial = false, probability = 0.5, min = 0, constant_per_curve: whole = true }, next) {
  const domain = selectionDomain(part); const sel = Float64Array.from(weightsOf(part, domain)); if (!sel.some((x) => x > 0)) sel.fill(1); const roll = () => (partial ? next() * (1 - min) + min : next() < probability ? 1 : 0);
  if (domain === 'POINT' && whole) for (let c = 0; c < curveCount(part); c++) { const k = roll(); for (let i = part.start[c]; i < part.start[c + 1]; i++) sel[i] *= k; } else for (let i = 0; i < sel.length; i++) sel[i] *= roll();
  return withSelection(part, sel, domain);
}
