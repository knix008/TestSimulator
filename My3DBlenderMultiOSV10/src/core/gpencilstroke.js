// A drawing's strokes as curves. A stroke is kept as plain lists (gpencil.js); what curves know how to do - types, handles, cutting, growing, dividing -
// works on columns (haircurves.js, gn/curves.js). Here one becomes the other and back, and here is what strokes need on their own: evaluation of
// bent strokes, mixing of points, smoothing, resampling.
//
// Beside points, width, pressure, strength, colors and weights a stroke may hold: `kind` ('CATMULL_ROM' | 'BEZIER' | 'NURBS', none for straight pieces),
// `cyclic`, `resolution`, `handles` [[left, right]], `ht` (their types), `order`, `knots`, `nw` (weights of control points), `sel` (bits: 1 the point, 2 and 4 its handles),
// `material` (slot), `fillTint` [r, g, b, a], `fillOpacity`, `softness`, `startCap` / `endCap` 'ROUND', `turns` (each point's rotation), `times` (seconds
// since the stroke was begun) and `begun` (when that was).
import { attrOf, curvesPart, positions, startsOf } from './gn/geometry.js';
import { POLY, curveCount, curveType, cyclicOf, drawnLayout, settleHandles, toDrawn } from './gn/curves.js';
import { WIDTH } from './gn/types.js';

export const STROKE_KINDS = ['CATMULL_ROM', 'POLY', 'BEZIER', 'NURBS'];
export const STROKE_HANDLES = ['FREE', 'AUTO', 'VECTOR', 'ALIGN'];
/** What a stroke holds for each of its points, apart from the weights. */
export const PER_POINT = ['pressure', 'strength', 'colors', 'sel', 'turns', 'times', 'nw', 'handles', 'ht'];
export const kindOf = (s) => s.kind ?? 'POLY';
export const radiusAt = (s, i) => (s.width ?? 2) * 0.005 * (s.pressure?.[i] ?? 1);
export const strengthAt = (s, i) => s.strength?.[i] ?? 1;
/** A stroke given the radius of each of its points. */
export function setRadii(s, radii) {
  const width = s.width || 2;
  s.width = width;
  s.pressure = radii.map((r) => r / (width * 0.005));
  return s;
}

export const copyStroke = (s) => structuredClone(s);
/** A stroke made of some of another's points, with all they hold. */
export function pickPoints(stroke, indices) {
  const out = { ...stroke, points: indices.map((i) => [...stroke.points[i]]) };
  for (const key of PER_POINT) if (stroke[key]) out[key] = indices.map((i) => stroke[key][i]);
  if (stroke.weights) out.weights = Object.fromEntries(Object.entries(stroke.weights).map(([k, w]) => [k, indices.map((i) => w[i])]));
  return out;
}
const mixed = (list, [i, j, t]) => {
  const [a, b] = [list[i], list[j]];
  if (typeof a === 'number') return a + (b - a) * t;
  if (typeof a?.[0] === 'number') return a.map((x, k) => x + (b[k] - x) * t);
  return t < 0.5 ? a : b;
};
/** A stroke of new points, each part way between two old ones: rows [i, j, t]. Only for strokes of straight pieces. */
export function mixPoints(stroke, rows) {
  const out = { ...stroke, points: rows.map((r) => mixed(stroke.points, r)) };
  for (const key of PER_POINT) if (stroke[key]) out[key] = rows.map((r) => (key === 'sel' ? (r[2] <= 0.5 ? stroke.sel[r[0]] : 0) | (r[2] >= 0.5 ? stroke.sel[r[1]] : 0) : mixed(stroke[key], r)));
  if (stroke.weights) out.weights = Object.fromEntries(Object.entries(stroke.weights).map(([k, w]) => [k, rows.map((r) => mixed(w, r))]));
  return out;
}

// ─────────────── columns
const W = 'w:';
/** The strokes as a curve part. Every stroke knows where it came from by the column `.src`. */
export function partOfStrokes(strokes) {
  const start = startsOf(strokes.map((s) => s.points.length));
  const n = start[strokes.length];
  const attrs = new Map();
  const point = (name, type, read, as) => {
    const w = WIDTH[type];
    const data = type === 'INT' ? new Int32Array(n) : type === 'BOOLEAN' ? new Uint8Array(n) : new Float64Array(n * w);
    strokes.forEach((s, c) => { for (let i = 0, k = start[c]; i < s.points.length; i++, k++) { const x = read(s, i); if (w === 1) data[k] = x; else for (let d = 0; d < w; d++) data[k * w + d] = x[d] ?? 0; } });
    attrs.set(name, attrOf('POINT', type, data, as));
    return data;
  };
  const curve = (name, type, read, as) => attrs.set(name, attrOf('CURVE', type, type === 'COLOR' ? Float64Array.from(strokes.flatMap(read)) : type === 'INT' ? Int32Array.from(strokes, read) : type === 'BOOLEAN' ? Uint8Array.from(strokes, read) : Float64Array.from(strokes, read), as));
  const some = (key) => strokes.some((s) => s[key] !== undefined);
  const at = point('position', 'VECTOR', (s, i) => s.points[i]);
  attrs.delete('position');
  point('radius', 'VALUE', radiusAt);
  point('opacity', 'VALUE', strengthAt);
  point('.selection', 'BOOLEAN', (s, i) => (s.sel?.[i] ?? 0) & 1);
  if (some('colors')) point('vertex_color', 'COLOR', (s, i) => s.colors?.[i] ?? [0, 0, 0, 0]);
  if (some('turns')) point('rotation', 'VALUE', (s, i) => s.turns?.[i] ?? 0);
  if (some('times')) point('delta_time', 'VALUE', (s, i) => s.times?.[i] ?? 0);
  if (some('nw')) point('nurbs_weight', 'VALUE', (s, i) => s.nw?.[i] ?? 1);
  if (some('handles')) {
    [0, 1].forEach((k) => {
      const side = ['left', 'right'][k];
      point(`handle_${side}`, 'VECTOR', (s, i) => s.handles?.[i]?.[k] ?? s.points[i]);
      point(`handle_type_${side}`, 'INT', (s, i) => STROKE_HANDLES.indexOf(s.ht?.[i]?.[k] ?? 'FREE'), 'INT8');
      point(`.selection_handle_${side}`, 'BOOLEAN', (s, i) => ((s.sel?.[i] ?? 0) & (k ? 4 : 2) ? 1 : 0));
    });
  }
  for (const name of new Set(strokes.flatMap((s) => Object.keys(s.weights ?? {})))) point(W + name, 'VALUE', (s, i) => s.weights?.[name]?.[i] ?? 0);
  curve('curve_type', 'INT', (s) => STROKE_KINDS.indexOf(kindOf(s)), 'INT8');
  curve('cyclic', 'BOOLEAN', (s) => Number(Boolean(s.cyclic)));
  curve('resolution', 'INT', (s) => s.resolution ?? 12);
  curve('.src', 'INT', (_, c) => c);
  if (some('order') || some('knots')) { curve('nurbs_order', 'INT', (s) => s.order ?? 4, 'INT8'); curve('knots_mode', 'INT', (s) => s.knots ?? 0, 'INT8'); }
  return curvesPart(start, at, { attrs });
}

const same = (list, value) => list.every((x) => Math.abs(x - value) < 1e-12);
/** A part's curves as strokes; what curves do not hold comes from the stroke each was made from. */
export function strokesOfPart(part, from = []) {
  const p = positions(part);
  const read = (name, domain = 'POINT') => { const a = part.attrs.get(name); return a?.domain === domain ? a.data : null; };
  const [radius, opacity, sel, tint, turns, times, nw] = ['radius', 'opacity', '.selection', 'vertex_color', 'rotation', 'delta_time', 'nurbs_weight'].map((n) => read(n));
  const src = read('.src', 'CURVE');
  const [order, knots] = [read('nurbs_order', 'CURVE'), read('knots_mode', 'CURVE')];
  const sides = ['left', 'right'].map((s) => [read(`handle_${s}`), read(`handle_type_${s}`)]);
  const picks = ['left', 'right'].map((k) => read(`.selection_handle_${k}`));
  const groups = [...part.attrs].filter(([name, a]) => name.startsWith(W) && a.domain === 'POINT');
  const [type, cyc, steps] = [curveType(part), cyclicOf(part), read('resolution', 'CURVE')];
  const out = [];
  for (let c = 0; c < curveCount(part); c++) {
    const s = { ...(from[src?.[c] ?? -1] ?? {}) };
    const was = s;
    for (const key of [...PER_POINT, 'weights', 'kind', 'cyclic', 'resolution', 'order', 'knots']) delete s[key];
    const [a, b] = [part.start[c], part.start[c + 1]];
    const list = (read1) => { const r = []; for (let i = a; i < b; i++) r.push(read1(i)); return r; };
    s.points = list((i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    if (radius) {
      const r = list((i) => radius[i]);
      if (!was.width) s.width = Math.max(0, ...r) * 200;
      const unit = (s.width || 2) * 0.005;
      if (!same(r, unit) && s.width) s.pressure = r.map((x) => x / unit);
    }
    if (opacity) { const r = list((i) => opacity[i]); if (!same(r, 1)) s.strength = r; }
    if (sel) {
      const bent = STROKE_KINDS[type[c]] === 'BEZIER';
      const r = list((i) => (sel[i] ? 1 : 0) + (bent ? (picks[0] ?? sel)[i] * 2 + (picks[1] ?? sel)[i] * 4 : 0));
      if (r.some(Boolean)) s.sel = r;
    }
    if (tint) { const r = list((i) => Array.from(tint.subarray(i * 4, i * 4 + 4))); if (r.some((x) => x[3] > 0)) s.colors = r; }
    if (turns) { const r = list((i) => turns[i]); if (!same(r, 0)) s.turns = r; }
    if (times) { const r = list((i) => times[i]); if (!same(r, 0)) s.times = r; }
    const kind = STROKE_KINDS[type[c]];
    if (kind !== 'POLY') { s.kind = kind; if (steps && steps[c] !== 12) s.resolution = steps[c]; }
    if (cyc[c]) s.cyclic = true;
    if (kind === 'BEZIER' && sides[0][0]) {
      s.handles = list((i) => sides.map(([h]) => [h[i * 3], h[i * 3 + 1], h[i * 3 + 2]]));
      s.ht = list((i) => sides.map(([, t]) => STROKE_HANDLES[t?.[i] ?? 0]));
    }
    if (kind === 'NURBS') { if (order) s.order = order[c]; if (knots?.[c]) s.knots = knots[c]; if (nw) { const r = list((i) => nw[i]); if (!same(r, 1)) s.nw = r; } }
    for (const [name, g] of groups) { const r = list((i) => g.data[i]); if (r.some(Boolean)) (s.weights ??= {})[name.slice(W.length)] = r; }
    out.push(s);
  }
  return out;
}

// ─── for trees of geometry nodes, where what a stroke holds goes by the names the reference gives it
const CURVE_FIELDS = [['material_index', 'INT', (s) => s.material ?? 0], ['softness', 'VALUE', (s) => s.softness ?? 0], ['start_cap', 'INT', (s) => (s.startCap === 'ROUND' ? 0 : 1), 'INT8'], ['end_cap', 'INT', (s) => (s.endCap === 'ROUND' ? 0 : 1), 'INT8'], ['fill_opacity', 'VALUE', (s) => s.fillOpacity ?? 1], ['fill_color', 'COLOR', (s) => s.fillTint ?? [0, 0, 0, 0]]];
/** Whether strokes hold more than places, widths and colours. */
export const richStrokes = (strokes) => strokes.some((s) => s.material != null || s.kind || s.cyclic || s.startCap || s.endCap || s.weights || s.fillTint || s.fillOpacity != null || s.softness || s.turns);
/** Strokes as curves a tree may work on. */
export function treePart(strokes) {
  const part = partOfStrokes(strokes);
  const attrs = new Map();
  for (const [name, a] of part.attrs) if (name !== '.src' && !name.startsWith('.selection')) attrs.set(name.startsWith(W) ? name.slice(W.length) : name, a);
  for (const [name, type, read, as] of CURVE_FIELDS) attrs.set(name, attrOf('CURVE', type, type === 'COLOR' ? Float64Array.from(strokes.flatMap(read)) : type === 'INT' ? Int32Array.from(strokes, read) : Float64Array.from(strokes, read), as));
  return { ...part, attrs };
}
/** And back; `groups`: the names that are weights. */
export function strokesOfTree(part, groups = []) {
  const attrs = new Map([...part.attrs].map(([name, a]) => [groups.includes(name) && a.domain === 'POINT' && a.type === 'VALUE' ? W + name : name, a]));
  const strokes = strokesOfPart({ ...part, attrs });
  const read = (name) => { const a = attrs.get(name); return a?.domain === 'CURVE' ? a.data : null; };
  const [slot, soft, start, end, fade, tint] = CURVE_FIELDS.map(([name]) => read(name));
  strokes.forEach((s, c) => {
    s.material = slot?.[c] ?? 0;
    if (soft?.[c] > 0) s.softness = soft[c];
    if (!start?.[c]) s.startCap = 'ROUND';
    if (!end?.[c]) s.endCap = 'ROUND';
    if (fade && fade[c] !== 1) s.fillOpacity = fade[c];
    if (tint?.[c * 4 + 3] > 0) s.fillTint = Array.from(tint.subarray(c * 4, c * 4 + 4));
  });
  return strokes;
}

/** Does something to strokes as curves: fn(part) → part, or null for nothing done. Gives the strokes after it, or null. */
export function asCurves(strokes, fn) {
  const part = fn(partOfStrokes(strokes));
  return part ? strokesOfPart(part, strokes) : null;
}

/** A bent stroke walked along: straight pieces between the places it goes through. Straight ones are given back as they are. */
export function walked(stroke) {
  if (!stroke.kind || stroke.points.length < 2) return stroke;
  const part = settleHandles(partOfStrokes([stroke]));
  const layout = drawnLayout(part);
  const start = layout.start ?? layout;
  const attrs = new Map();
  for (const [name, a] of part.attrs) {
    if (a.domain === 'CURVE') { if (name !== 'curve_type') attrs.set(name, a); continue; }
    if (name === 'position' || /^handle|^\.sel|^nurbs/.test(name)) continue;
    attrs.set(name, attrOf('POINT', a.type, toDrawn(part, a.data, WIDTH[a.type]), a.as));
  }
  attrs.set('curve_type', attrOf('CURVE', 'INT', Int32Array.of(POLY), 'INT8'));
  return strokesOfPart(curvesPart(start, toDrawn(part, positions(part), 3, { positionsToo: true }), { attrs }), [stroke])[0];
}
export const settled = (stroke) => (stroke.kind === 'BEZIER' ? strokesOfPart(settleHandles(partOfStrokes([stroke])), [stroke])[0] : stroke);

// ─────────────── along a stroke
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** How far along each point lies; with `closed` the way back to the first is one more entry. */
export function lengthsOf(points, closed = false) {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + dist(points[i - 1], points[i]));
  if (closed && points.length > 1) at.push(at.at(-1) + dist(points.at(-1), points[0]));
  return at;
}
/** The row [i, j, t] at each of some lengths (rising). */
export function rowsAt(points, wanted, closed = false) {
  const along = lengthsOf(points, closed);
  const n = points.length;
  let j = 0;
  return wanted.map((x) => {
    while (j + 2 < along.length && along[j + 1] <= x) j++;
    const span = (along[j + 1] ?? along[j]) - along[j];
    return [j % n, Math.min(j + 1, along.length - 1) % n, span > 0 ? Math.max(0, Math.min(1, (x - along[j]) / span)) : 0];
  });
}
/** A stroke of `count` points spread evenly along it. */
export function evenly(stroke, count) {
  const closed = Boolean(stroke.cyclic);
  const total = lengthsOf(stroke.points, closed).at(-1);
  if (stroke.points.length < 2) return mixPoints(stroke, Array.from({ length: count }, () => [0, 0, 0]));
  const gaps = closed ? count : Math.max(1, count - 1);
  const out = mixPoints(stroke, rowsAt(stroke.points, Array.from({ length: count }, (_, k) => (k * total) / gaps), closed));
  if (!closed) out.points[count - 1] = [...stroke.points.at(-1)];
  return out;
}

/**
 * Values along a stroke evened out as if by a bell curve: every round reaches one point further. Ends stay unless `ends`; `keep` takes the shrinking
 * back by a second, wider bell. `share(i)`: how much of it a point takes.
 */
export function evenOut(values, rounds, share, { ends = false, keep = false, closed = false } = {}) {
  const n = values.length;
  const last = n - 1;
  const w = typeof values[0] === 'number' ? 0 : values[0]?.length ?? 0;
  // How many terms each bell has, and how high they stand. Twice the narrow one less the wide one keeps the shape.
  const h1 = keep ? Math.trunc((rounds * rounds) / 8) + rounds : Math.trunc((rounds * rounds) / 4) + 2 * rounds + 12;
  const h2 = h1 * 3;
  const heights = [];
  let [tall, wide] = keep ? [2, Math.exp((2 * rounds * rounds) / h2) / Math.sqrt(3)] : [1, 0];
  for (let reach = rounds; reach > 0; reach--) {
    heights.push([reach, tall - wide]);
    tall *= (h1 + reach) / (h1 + 1 - reach);
    wide *= (h2 + reach) / (h2 + 1 - reach);
  }
  const top = tall - wide;
  const channel = (get) => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const own = get(i);
      if (!ends && !closed && (i === 0 || i === last)) { out[i] = own; continue; }
      let [sum, weight] = [0, top];
      for (const [reach, height] of heights) {
        for (const side of [-1, 1]) {
          let j = i + side * reach;
          let h = height;
          if (closed) j = ((j % n) + n) % n;
          else if (j < 0) { if (!ends) h *= -j / i; j = 0; } else if (j > last) { if (!ends) h *= (j - last) / (last - i); j = last; }
          sum += (get(j) - own) * h;
          weight += h;
        }
      }
      out[i] = own + (share(i) * sum) / weight;
    }
    return out;
  };
  if (!w) return Array.from(channel((i) => values[i]));
  const all = Array.from({ length: w }, (_, k) => channel((i) => values[i][k]));
  return values.map((_, i) => all.map((c) => c[i]));
}

/** Which points a line needs to stay within `limit` of itself. `far(a, b, i)`: how far point i is from the way between a and b. */
export function needed(n, limit, far) {
  const keep = new Uint8Array(n);
  if (n) keep[0] = keep[n - 1] = 1;
  const open = [[0, n - 1]];
  while (open.length) {
    const [a, b] = open.pop();
    let [worst, at] = [limit, -1];
    for (let i = a + 1; i < b; i++) { const d = far(a, b, i); if (d > worst) { worst = d; at = i; } }
    if (at > 0) { keep[at] = 1; open.push([a, at], [at, b]); }
  }
  return keep;
}
/** How far a point is from a piece of line. */
export function offLine(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const t = l ? ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / l : 0;
  return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t, p[2] - a[2] - d[2] * t);
}
/** Points in a row nearer than `limit` become one, at their middle; the ends stay where they are. */
export function merged(stroke, limit, wanted = null) {
  const n = stroke.points.length;
  const groups = [];
  let length = 0;
  for (let i = 0; i < n; i++) {
    const may = i > 1 && i < n - 1 && (!wanted || (wanted[i] && wanted[i - 1]));
    if (i > 0) length += dist(stroke.points[i - 1], stroke.points[i]);
    if (may && length < limit) groups.at(-1).push(i); else { groups.push([i]); length = 0; }
  }
  return groups;
}
