// Curves drawn out: the points, directions and normals between the ones a curve is told by, and lengths along it.
// A curve part's columns: curve_type (0 Catmull-Rom, 1 straight, 2 Bézier, 3 NURBS), cyclic, resolution, and for Bézier
// handle_left/right with handle_type_left/right (0 free, 1 automatic, 2 vector, 3 aligned), for NURBS nurbs_order, nurbs_weight, knots_mode.
import { attrOf, cached, curvesPart, dataOf, domainSize, pointAt, positions, withAttrs } from './geometry.js';
import { add, cross, dot, len, lerp3, quatOfAxis, quatTurn, scale, sub, unit, WIDTH } from './types.js';

export const CATMULL = 0; export const POLY = 1; export const BEZIER = 2; export const NURBS = 3;
export const FREE = 0; export const AUTO = 1; export const VECTOR = 2; export const ALIGN = 3;

const whole = (part, name, domain, fallback) => cached(part, `col_${name}`, () => { const a = part.attrs.get(name); if (a && a.domain === domain && a.data) return a.data; const n = domainSize(part, domain); const out = new Int32Array(n); if (fallback) out.fill(fallback); return out; });
export const curveType = (part) => whole(part, 'curve_type', 'CURVE', CATMULL);
export const cyclicOf = (part) => whole(part, 'cyclic', 'CURVE', 0);
export const resolutionOf = (part) => whole(part, 'resolution', 'CURVE', 12);
export const numberAt = (part, name, fallback) => cached(part, `num_${name}`, () => { const a = part.attrs.get(name); if (a?.domain === 'POINT' && WIDTH[a.type] === 1) return a.data; const out = new Float64Array(domainSize(part, 'POINT')); if (a?.domain === 'CURVE') { for (let c = 0; c < part.start.length - 1; c++) out.fill(a.data[c], part.start[c], part.start[c + 1]); return out; } if (fallback) out.fill(fallback); return out; });
export const curveCount = (part) => part.start.length - 1;
export const kindsOf = (part) => new Set(curveType(part));

// ─────────────── handles
/** Handles of automatic and vector points put where they belong, from the points beside them. */
export function settleHandles(part) {
  if (!curveType(part).includes(BEZIER)) return part;
  const p = positions(part);
  const [tl, tr] = [whole(part, 'handle_type_left', 'POINT', FREE), whole(part, 'handle_type_right', 'POINT', FREE)];
  const left = Float64Array.from(dataOf(part, 'handle_left', 'POINT', 'VECTOR') ?? p); const right = Float64Array.from(dataOf(part, 'handle_right', 'POINT', 'VECTOR') ?? p);
  const cyclic = cyclicOf(part); const type = curveType(part);
  for (let c = 0; c < curveCount(part); c++) {
    if (type[c] !== BEZIER) continue;
    const [a, b] = [part.start[c], part.start[c + 1]]; const count = b - a;
    if (count === 1) continue;
    for (let i = a; i < b; i++) {
      const here = pointAt(p, i);
      const first = i === a && !cyclic[c]; const last = i === b - 1 && !cyclic[c];
      const before = first ? null : pointAt(p, i === a ? b - 1 : i - 1); const after = last ? null : pointAt(p, i === b - 1 ? a : i + 1);
      const prev = before ?? sub(scale(here, 2), after); const next = after ?? sub(scale(here, 2), before);
      if (tl[i] === AUTO || tr[i] === AUTO) {
        const [din, dout] = [sub(here, prev), sub(next, here)];
        let [li, lo] = [len(din), len(dout)]; if (li === 0) li = 1; if (lo === 0) lo = 1;
        const dir = add(scale(dout, 1 / lo), scale(din, 1 / li));
        const l = len(dir) * 2.5614;
        if (l !== 0) {
          if (tl[i] === AUTO) left.set(sub(here, scale(dir, Math.min(li, lo * 5) / l)), i * 3);
          if (tr[i] === AUTO) right.set(add(here, scale(dir, Math.min(lo, li * 5) / l)), i * 3);
        }
      }
      if (tl[i] === VECTOR) left.set(lerp3(here, prev, 1 / 3), i * 3);
      if (tr[i] === VECTOR) right.set(lerp3(here, next, 1 / 3), i * 3);
    }
    for (let i = a; i < b; i++) {
      const here = pointAt(p, i);
      // An aligned handle points away from its partner and keeps its own length.
      const turn = (from, own) => { const d = sub(here, pointAt(from, i)); const l = len(d); return l > 1e-6 ? add(here, scale(d, len(sub(pointAt(own, i), here)) / l)) : null; };
      if (tl[i] === ALIGN && tr[i] !== ALIGN) { const q = turn(right, left); if (q) left.set(q, i * 3); } else if (tr[i] === ALIGN && tl[i] !== ALIGN) { const q = turn(left, right); if (q) right.set(q, i * 3); }
    }
  }
  return withAttrs(part, [['handle_left', attrOf('POINT', 'VECTOR', left)], ['handle_right', attrOf('POINT', 'VECTOR', right)]]);
}

// ─────────────── points between points
/** The knots of a NURBS curve. Modes: 0 even, 1 ends held, 2 in Bézier spans, 3 both. */
export function knotsOf(count, order, cyclic, mode) {
  const n = count + order + (cyclic ? order - 1 : 0);
  const knots = new Float64Array(n);
  const bezier = mode === 2 || mode === 3; const ends = mode === 1 || mode === 3;
  const repeatInner = bezier ? order - 1 : 1;
  const head = ends ? order - (cyclic ? 1 : 0) : bezier ? Math.min(2, repeatInner) : 1;
  // The end repeats the widths of the beginning, where the curve closes or its ends are held.
  const tail = cyclic ? 2 * order - 1 : ends ? order : 0;
  let r = head; let current = 0;
  for (let i = 0; i < n - tail; i++) { knots[i] = current; r--; if (r === 0) { current += 1; r = repeatInner; } }
  for (let i = 0; i < tail; i++) knots[n - tail + i] = current + (knots[i] - knots[0]);
  return knots;
}
const nurbsValid = (count, order, cyclic, mode) => !(count < order || ((mode === 2 || mode === 3) && !(mode === 2 && cyclic ? count % (order - 1) === 0 : mode === 2 ? count % (order - 1) === 0 || (count - 1) % (order - 1) === 0 : (count - 1) % (order - 1) === 0 || cyclic)));
/** Which control points count at each drawn point of a NURBS curve, and how much. */
export function nurbsBasis(count, evaluated, order, cyclic, knots) {
  const degree = order - 1; const starts = new Int32Array(evaluated); const weights = new Float64Array(evaluated * order);
  const wrapped = count + (cyclic ? degree : 0);
  const first = knots[degree]; const last = knots[wrapped];
  for (let e = 0; e < evaluated; e++) {
    const u = first + ((last - first) * e) / (evaluated - (cyclic ? 0 : 1));
    let s = degree; for (let i = degree; i < wrapped; i++) { if (knots[i] < knots[i + 1] && u >= knots[i]) s = i; }
    const w = new Float64Array(order); w[0] = 1;
    const [left, right] = [new Float64Array(order), new Float64Array(order)];
    for (let j = 1; j <= degree; j++) {
      left[j] = u - knots[s + 1 - j]; right[j] = knots[s + j] - u;
      let saved = 0;
      for (let r = 0; r < j; r++) { const d = right[r + 1] + left[j - r]; const t = d ? w[r] / d : 0; w[r] = saved + right[r + 1] * t; saved = left[j - r] * t; }
      w[j] = saved;
    }
    starts[e] = s - degree; weights.set(w, e * order);
  }
  return { starts, weights };
}

/** Where each curve's drawn points begin, and for Bézier curves how many each control point leads to. */
export function drawnLayout(part) {
  return cached(part, 'layout', () => {
    const type = curveType(part); const cyc = cyclicOf(part); const res = resolutionOf(part); const n = curveCount(part);
    const order = whole(part, 'nurbs_order', 'CURVE', 4); const mode = whole(part, 'knots_mode', 'CURVE', 0);
    const [tl, tr] = [whole(part, 'handle_type_left', 'POINT', FREE), whole(part, 'handle_type_right', 'POINT', FREE)];
    const start = new Int32Array(n + 1); const steps = new Map(); const basis = new Map();
    for (let c = 0; c < n; c++) {
      const [a, b] = [part.start[c], part.start[c + 1]]; const count = b - a; const r = Math.max(1, res[c]);
      let m = count;
      if (type[c] === CATMULL && count > 1) m = cyc[c] ? count * r : (count - 1) * r + 1;
      else if (type[c] === BEZIER && count > 1) {
        const offsets = new Int32Array(count + 1);
        for (let i = 0; i < count; i++) {
          const j = i + 1 === count ? 0 : i + 1;
          const s = i + 1 === count && !cyc[c] ? 1 : tr[a + i] === VECTOR && tl[a + j] === VECTOR ? 1 : r;
          offsets[i + 1] = offsets[i] + s;
        }
        steps.set(c, offsets); m = offsets[count];
      } else if (type[c] === NURBS && count > 1) {
        const o = order[c];
        if (nurbsValid(count, o, cyc[c], mode[c])) {
          m = cyc[c] ? r * count : r * (count - 1);
          basis.set(c, { order: o, ...nurbsBasis(count, m, o, Boolean(cyc[c]), knotsOf(count, o, Boolean(cyc[c]), mode[c])) });
        }
      }
      start[c + 1] = start[c] + m;
    }
    return { start, steps, basis };
  });
}

export const catmull = (t) => { const s = 1 - t; return [-t * s * s, 2 + t * t * (3 * t - 5), 2 + s * s * (3 * s - 5), -s * t * t].map((x) => x / 2); };

/** A column of control points as the drawn points have it. */
export function toDrawn(part, data, w, { positionsToo = false } = {}) {
  const L = drawnLayout(part); const type = curveType(part); const cyc = cyclicOf(part); const res = resolutionOf(part);
  const out = new Float64Array(L.start[curveCount(part)] * w);
  const weight = numberAt(part, 'nurbs_weight', 1);
  for (let c = 0; c < curveCount(part); c++) {
    const [a, b] = [part.start[c], part.start[c + 1]]; const count = b - a; const at = L.start[c]; const m = L.start[c + 1] - at;
    const mix = (e, list) => { for (let k = 0; k < w; k++) { let s = 0; for (const [i, f] of list) s += data[i * w + k] * f; out[(at + e) * w + k] = s; } };
    if (type[c] === BEZIER && L.steps.has(c)) {
      const off = L.steps.get(c);
      if (positionsToo) { bezierPoints(part, c, off, out, at); continue; }
      for (let i = 0; i < count; i++) { const s = off[i + 1] - off[i]; const j = i + 1 === count ? (cyc[c] ? 0 : i) : i + 1; for (let k = 0; k < s; k++) mix(off[i] + k, [[a + i, 1 - k / s], [a + j, k / s]]); }
    } else if (type[c] === CATMULL && count > 1) {
      const r = Math.max(1, res[c]); const id = (i) => (cyc[c] ? a + ((i % count) + count) % count : a + Math.max(0, Math.min(count - 1, i)));
      if (count === 2 && !cyc[c]) { for (let e = 0; e < m; e++) mix(e, [[a, 1 - e / r], [a + 1, e / r]]); continue; }
      for (let e = 0; e < m; e++) { const i = Math.min(Math.floor(e / r), cyc[c] ? count - 1 : count - 2); const t = e / r - i; const f = catmull(t); mix(e, [[id(i - 1), f[0]], [id(i), f[1]], [id(i + 1), f[2]], [id(i + 2), f[3]]]); }
    } else if (L.basis.has(c)) {
      const { order, starts, weights } = L.basis.get(c);
      for (let e = 0; e < m; e++) {
        const list = []; let total = 0;
        for (let k = 0; k < order; k++) { const i = a + ((starts[e] + k) % count); const f = weights[e * order + k] * weight[i]; total += f; list.push([i, f]); }
        for (const x of list) x[1] = total ? x[1] / total : 0;
        mix(e, list);
      }
    } else for (let e = 0; e < count * w; e++) out[at * w + e] = data[a * w + e];
  }
  return out;
}
export function bezierAt(p0, p1, p2, p3, t) { const s = 1 - t; const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t]; return [p0[0] * a + p1[0] * b + p2[0] * c + p3[0] * d, p0[1] * a + p1[1] * b + p2[1] * c + p3[1] * d, p0[2] * a + p1[2] * b + p2[2] * c + p3[2] * d]; }
function bezierPoints(part, c, off, out, at) {
  const p = positions(part); const left = dataOf(part, 'handle_left', 'POINT', 'VECTOR') ?? p; const right = dataOf(part, 'handle_right', 'POINT', 'VECTOR') ?? p;
  const a = part.start[c]; const count = part.start[c + 1] - a;
  for (let i = 0; i < count; i++) {
    const s = off[i + 1] - off[i]; const j = i + 1 === count ? 0 : i + 1;
    if (s === 1) { out.set(pointAt(p, a + i), (at + off[i]) * 3); continue; }
    const [q0, q1, q2, q3] = [pointAt(p, a + i), pointAt(right, a + i), pointAt(left, a + j), pointAt(p, a + j)];
    for (let k = 0; k < s; k++) out.set(bezierAt(q0, q1, q2, q3, k / s), (at + off[i] + k) * 3);
  }
}
export const drawnPoints = (part) => cached(part, 'drawn', () => toDrawn(part, positions(part), 3, { positionsToo: true }));

/** Directions along a row of points. */
export function rowTangents(p, a, b, cyclic) {
  const n = b - a; const out = new Float64Array(n * 3);
  if (n === 1) { out[2] = 1; return out; }
  const dir = (i, j) => unit(sub(pointAt(p, a + j), pointAt(p, a + i)));
  let used = [0, 0, 1];
  for (let i = 0; i < n; i++) {
    const first = i === 0 && !cyclic; const last = i === n - 1 && !cyclic;
    const before = first ? null : dir(i === 0 ? n - 1 : i - 1, i); const after = last ? null : dir(i, i === n - 1 ? 0 : i + 1);
    let t = !before ? after : !after ? before : unit(add(before, after));
    // Two points in one place, or a curve that turns right back: the side that has a direction.
    if (!len(t)) t = before && len(before) ? before : after && len(after) ? after : used;
    out.set(t, i * 3); used = t;
  }
  return out;
}
export const drawnTangents = (part) => cached(part, 'tangents', () => {
  const L = drawnLayout(part); const p = drawnPoints(part); const type = curveType(part); const cyc = cyclicOf(part);
  const out = new Float64Array(p.length);
  for (let c = 0; c < curveCount(part); c++) {
    const [a, b] = [L.start[c], L.start[c + 1]]; const t = rowTangents(p, a, b, cyc[c]); out.set(t, a * 3);
    if (type[c] === BEZIER && b - a > 1) {
      // The ends of a Bézier curve point along their handles.
      const cp = positions(part); const left = dataOf(part, 'handle_left', 'POINT', 'VECTOR') ?? cp; const right = dataOf(part, 'handle_right', 'POINT', 'VECTOR') ?? cp;
      const [i, j] = [part.start[c], part.start[c + 1] - 1];
      const away = (x, y) => { const d = sub(x, y); return len(d) > 1e-4 ? unit(d) : null; };
      if (!cyc[c]) {
        const s = away(pointAt(right, i), pointAt(cp, i)); if (s) out.set(s, a * 3);
        const e = away(pointAt(cp, j), pointAt(left, j)); if (e) out.set(e, (b - 1) * 3);
      }
    }
  }
  return out;
});

const flatNormal = (t) => (Math.abs(t[0]) + Math.abs(t[1]) < 1e-4 ? [1, 0, 0] : unit([t[1], -t[0], 0]));
const angleBetween = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
const turnBy = (v, axis, angle) => quatTurn(quatOfAxis(axis, angle), v);
/** Normals along a row of directions. mode: 0 as little twist as can be, 1 upright. */
export function rowNormals(t, cyclic, mode) {
  const n = t.length / 3; const out = new Float64Array(t.length);
  if (mode === 1) { for (let i = 0; i < n; i++) out.set(flatNormal(pointAt(t, i)), i * 3); return out; }
  if (!n) return out;
  const next = (normal, a, b) => { const angle = angleBetween(a, b); if (angle < 1e-4 || !Number.isFinite(angle)) return normal; const axis = unit(cross(a, b)); return len(axis) ? turnBy(normal, axis, angle) : normal; };
  out.set(flatNormal(pointAt(t, 0)), 0);
  if (n === 1) return out;
  for (let i = 1; i < n; i++) out.set(next(pointAt(out, i - 1), pointAt(t, i - 1), pointAt(t, i)), i * 3);
  if (cyclic) {
    const [first, t0] = [pointAt(out, 0), pointAt(t, 0)];
    const end = next(pointAt(out, n - 1), pointAt(t, n - 1), t0);
    let angle = Math.atan2(dot(cross(end, first), t0), dot(end, first));
    if (angle < -Math.PI) angle += 2 * Math.PI;
    for (let i = 0; i < n; i++) out.set(turnBy(pointAt(out, i), pointAt(t, i), (angle * i) / n), i * 3);
  }
  return out;
}
export const drawnNormals = (part) => cached(part, 'normals', () => {
  const L = drawnLayout(part); const t = drawnTangents(part); const cyc = cyclicOf(part); const mode = whole(part, 'normal_mode', 'CURVE', 0);
  const out = new Float64Array(t.length);
  const tilt = part.attrs.has('tilt') ? toDrawn(part, numberAt(part, 'tilt', 0), 1) : null;
  const custom = mode.includes(2) && part.attrs.get('custom_normal') ? toDrawn(part, part.attrs.get('custom_normal').data, 3) : null;
  for (let c = 0; c < curveCount(part); c++) {
    const [a, b] = [L.start[c], L.start[c + 1]];
    if (mode[c] === 2 && custom) for (let i = a; i < b; i++) out.set(unit(pointAt(custom, i)), i * 3);
    else out.set(rowNormals(t.subarray(a * 3, b * 3), cyc[c], mode[c] === 1 ? 1 : 0), a * 3);
    if (tilt) for (let i = a; i < b; i++) if (tilt[i]) out.set(turnBy(pointAt(out, i), pointAt(t, i), tilt[i]), i * 3);
  }
  return out;
});

/** Length along each curve up to the end of every stretch between drawn points: { of(c) → Float64Array }. A closed curve has one stretch more. */
export const drawnLengths = (part) => cached(part, 'lengths', () => {
  const L = drawnLayout(part); const p = drawnPoints(part); const cyc = cyclicOf(part);
  return Array.from({ length: curveCount(part) }, (_, c) => {
    const [a, b] = [L.start[c], L.start[c + 1]]; const n = b - a; const segs = cyc[c] && n > 1 ? n : n - 1;
    const out = new Float64Array(Math.max(0, segs)); let s = 0;
    for (let i = 0; i < segs; i++) { s += len(sub(pointAt(p, a + (i + 1 === n ? 0 : i + 1)), pointAt(p, a + i))); out[i] = s; }
    return out;
  });
});
export const curveLength = (part, c) => { const l = drawnLengths(part)[c]; return l.length ? l[l.length - 1] : 0; };
/** Drawn values at the control points: which drawn point each one is, or −1 where none is (NURBS). */
export function controlToDrawn(part) {
  return cached(part, 'ctd', () => {
    const L = drawnLayout(part); const type = curveType(part); const res = resolutionOf(part); const out = new Int32Array(domainSize(part, 'POINT'));
    for (let c = 0; c < curveCount(part); c++) { const a = part.start[c]; for (let i = 0; i < part.start[c + 1] - a; i++) out[a + i] = type[c] === NURBS ? -1 : L.start[c] + (type[c] === BEZIER && L.steps.has(c) ? L.steps.get(c)[i] : type[c] === CATMULL && part.start[c + 1] - a > 1 ? i * Math.max(1, res[c]) : i); }
    return out;
  });
}
/** Directions or normals at the control points themselves. */
export function controlFrames(part) {
  return cached(part, 'frames', () => {
    const map = controlToDrawn(part); const n = map.length; const t = new Float64Array(n * 3); const nn = new Float64Array(n * 3);
    const dt = drawnTangents(part); const dn = drawnNormals(part); const p = positions(part); const type = curveType(part); const cyc = cyclicOf(part); const mode = whole(part, 'normal_mode', 'CURVE', 0);
    for (let c = 0; c < curveCount(part); c++) {
      const [a, b] = [part.start[c], part.start[c + 1]];
      if (type[c] !== NURBS) { for (let i = a; i < b; i++) { t.set(pointAt(dt, map[i]), i * 3); nn.set(pointAt(dn, map[i]), i * 3); } continue; }
      const tt = rowTangents(p, a, b, cyc[c]); t.set(tt, a * 3);
      if (mode[c] === 2 && part.attrs.get('custom_normal')) { for (let i = a; i < b; i++) nn.set(pointAt(part.attrs.get('custom_normal').data, i), i * 3); } else nn.set(rowNormals(tt, cyc[c], mode[c] === 1 ? 1 : 0), a * 3);
    }
    return { t, n: nn };
  });
}

/** Where along a row of lengths a distance falls: [stretch, share of it]. */
export function atLength(lengths, x) {
  const n = lengths.length; if (!n) return [0, 0];
  let [lo, hi] = [0, n - 1];
  while (lo < hi) { const m = (lo + hi) >> 1; if (lengths[m] < x) lo = m + 1; else hi = m; }
  const before = lo ? lengths[lo - 1] : 0; const d = lengths[lo] - before;
  return [lo, d > 0 ? Math.max(0, Math.min(1, (x - before) / d)) : 0];
}

export const BEZ = ['handle_left', 'handle_right', 'handle_type_left', 'handle_type_right'];
/** Takes out the columns no curve left in the part has a use for. All of them, or only those of points. */
export function tidy(part, pointsOnly = false) {
  const kinds = kindsOf(part); const gone = [];
  if (!kinds.has(BEZIER)) gone.push(...BEZ);
  if (!kinds.has(NURBS)) gone.push('nurbs_weight', ...(pointsOnly ? [] : ['nurbs_order', 'knots_mode']));
  if (!pointsOnly && kinds.size === 1 && kinds.has(POLY)) gone.push('resolution');
  return withAttrs(part, gone.filter((k) => part.attrs.has(k)).map((k) => [k, null]));
}
export const newCurves = (sizes, position, type, { cyclic = null, resolution = null, attrs = [] } = {}) => {
  const start = new Int32Array(sizes.length + 1); sizes.forEach((s, i) => { start[i + 1] = start[i] + s; });
  const n = sizes.length; const map = new Map([['curve_type', attrOf('CURVE', 'INT', new Int32Array(n).fill(type), 'INT8')]]);
  if (cyclic) map.set('cyclic', attrOf('CURVE', 'BOOLEAN', Uint8Array.from(cyclic))); if (resolution) map.set('resolution', attrOf('CURVE', 'INT', Int32Array.from(resolution)));
  for (const [k, a] of attrs) map.set(k, a);
  return curvesPart(start, Float64Array.from(position), { attrs: map });
};
export { whole };
