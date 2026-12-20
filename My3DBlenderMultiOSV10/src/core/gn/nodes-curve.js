// Nodes that make curves, change them, or turn them into something else.
import { fillRings } from './cdt.js';
import { AUTO, ALIGN, atLength, BEZIER, bezierAt, catmull, CATMULL, curveCount, curveLength, curveType, cyclicOf, drawnLayout, drawnLengths, drawnNormals, drawnPoints, drawnTangents, FREE, kindsOf, knotsOf, newCurves, numberAt, NURBS, POLY, resolutionOf, settleHandles, tidy, toDrawn, VECTOR, whole, BEZ } from './curves.js';
import { byLayer, deep, eachLayer, hidden } from './each.js';
import { ctxOf, evaluate, makeOp, selected } from './field.js';
import { attrOf, boundsOf, carry, curvesPart, domainSize, emptySet, joinParts, meshFromLists, mixing, pointAt, pointsPart, positions, setOf, startsOf, Topo, withAttr, withAttrs } from './geometry.js';
import { store } from './nodes-geometry.js';
import { pickCurves } from './pick.js';
import { uvFinder } from './nodes-sample.js';
import { add, column, cross, dot, gather, len, lerp3, matInv, matPoint, quatMul, quatOfAxis, quatOfMat3, quatTurn, scale, sub, unit, WIDTH } from './types.js';

const G = 'GeometryNode';
const flat = (points) => Float64Array.from(points.flat());
const made = (part, name = '') => ({ Curve: setOf(part, name) });
const none = { Curve: emptySet() };

// ─────────────── curves from nothing
function arc(n) {
  const r = Math.max(2, n.s('Resolution')); const pts = []; const inverted = n.s('Invert Arc'); const hub = n.s('Connect Center');
  if (n.p.mode === 'RADIUS') {
    const [radius, from] = [n.s('Radius'), n.s('Start Angle')]; let sweep = n.s('Sweep Angle'); if (inverted) sweep = -(2 * Math.PI - sweep);
    for (let i = 0; i < r; i++) { const a = from + (sweep * i) / (r - 1); pts.push([radius * Math.cos(a), radius * Math.sin(a), 0]); }
    if (hub) pts.push([0, 0, 0]);
    return made(newCurves([pts.length], flat(pts), POLY, hub ? { cyclic: [1] } : {}));
  }
  const [a, b, c] = ['Start', 'Middle', 'End'].map((k) => n.s(k)); const around = circleOf(a, b, c);
  const give = (curve, center, normal, radius) => ({ Curve: setOf(curve), Center: center, Normal: normal, Radius: radius });
  if (!around) {
    // Three points on a line: the line itself.
    for (let i = 0; i < r; i++) pts.push(lerp3(a, c, i / (r - 1)));
    return give(newCurves([pts.length], flat(pts), POLY), [0, 0, 0], [0, 0, 1], 0);
  }
  const { center, radius, normal } = around;
  const x = unit(sub(a, center)); const y = cross(normal, x); const angle = (p) => { const d = sub(p, center); let t = Math.atan2(dot(d, y), dot(d, x)); if (t < 0) t += 2 * Math.PI; return t; };
  let end = angle(c); if (angle(b) > end) end -= 2 * Math.PI;
  if (inverted) end = end > 0 ? end - 2 * Math.PI : end + 2 * Math.PI;
  const shift = n.s('Offset Angle');
  for (let i = 0; i < r; i++) { const t = (end * i) / (r - 1) - shift; pts.push(add(center, add(scale(x, radius * Math.cos(t)), scale(y, radius * Math.sin(t))))); }
  if (hub) pts.push(center);
  return give(newCurves([pts.length], flat(pts), POLY, hub ? { cyclic: [1] } : {}), center, normal, radius);
}
/** The circle through three points; its normal is the one they go round clockwise. Null when they are in line. */
function circleOf(a, b, c) {
  const [u, v] = [sub(b, a), sub(c, a)]; const w = cross(u, v); const l2 = dot(w, w); if (l2 < 1e-16 * Math.max(1e-30, dot(u, u) * dot(v, v)) || !l2) return null;
  const to = scale(add(scale(cross(w, u), dot(v, v)), scale(cross(v, w), dot(u, u))), 1 / (2 * l2));
  return { center: add(a, to), radius: len(to), normal: scale(unit(w), -1) };
}

const f32 = Math.fround;
function circleCurve(n) {
  const r = Math.max(3, n.s('Resolution')); const pts = [];
  if (n.p.mode === 'RADIUS') { const radius = n.s('Radius'); /* The angles as short numbers: whether two rings touch or cross hangs on it. */ const step = f32(f32(2 * Math.PI) / r); const R = f32(radius); for (let i = 0; i < r; i++) { const a = f32(step * i); pts.push([f32(R * f32(Math.cos(a))), f32(R * f32(Math.sin(a))), 0]); } return { Curve: setOf(newCurves([r], flat(pts), POLY, { cyclic: [1] })), Center: [0, 0, 0] }; }
  const [a, b, c] = ['Point 1', 'Point 2', 'Point 3'].map((k) => n.s(k)); const around = circleOf(a, b, c); if (!around) return { Curve: emptySet(), Center: [0, 0, 0] };
  // It starts where the first two points see it, turned a quarter.
  const normal = unit(cross(sub(b, a), sub(c, a))); const x = unit(sub(b, a)); const y = cross(normal, x); const mid = around.center;
  for (let i = 0; i < r; i++) { const t = (2 * Math.PI * i) / r; pts.push(add(mid, add(scale(x, around.radius * Math.sin(t)), scale(y, around.radius * Math.cos(t))))); }
  return { Curve: setOf(newCurves([r], flat(pts), POLY, { cyclic: [1] })), Center: mid };
}
function lineCurve(n) {
  const a = n.s('Start'); const b = n.p.mode === 'DIRECTION' ? add(a, scale(unit(n.s('Direction')), n.s('Length'))) : n.s('End');
  return made(newCurves([2], flat([a, b]), POLY));
}
function quad(n) {
  const [w, h, bw, tw, off, bh, th] = ['Width', 'Height', 'Bottom Width', 'Top Width', 'Offset', 'Bottom Height', 'Top Height'].map((k) => (n.socket(k) ? n.s(k) : 0));
  const { mode } = n.p;
  const pts = mode === 'RECTANGLE' ? [[w / 2, h / 2], [-w / 2, h / 2], [-w / 2, -h / 2], [w / 2, -h / 2]]
    : mode === 'PARALLELOGRAM' ? [[w / 2 + off / 2, h / 2], [-w / 2 + off / 2, h / 2], [-w / 2 - off / 2, -h / 2], [w / 2 - off / 2, -h / 2]]
      : mode === 'TRAPEZOID' ? [[tw / 2 + off, h / 2], [-tw / 2 + off, h / 2], [-bw / 2, -h / 2], [bw / 2, -h / 2]]
        : mode === 'KITE' ? [[0, -bh], [w / 2, 0], [0, th], [-w / 2, 0]] : ['Point 1', 'Point 2', 'Point 3', 'Point 4'].map((k) => n.s(k));
  return made(newCurves([4], flat(pts.map((p) => [p[0], p[1], p[2] ?? 0])), POLY, { cyclic: [1] }));
}
function bezierSegment(n) {
  const [a, b, c, d] = ['Start', 'Start Handle', 'End Handle', 'End'].map((k) => n.s(k)); const offset = n.p.mode === 'OFFSET';
  const [h1, h2] = offset ? [add(a, b), add(d, c)] : [b, c]; const types = () => attrOf('POINT', 'INT', new Int32Array(2).fill(ALIGN), 'INT8');
  return made(newCurves([2], flat([a, d]), BEZIER, { resolution: [Math.max(1, n.s('Resolution'))], attrs: [['handle_type_left', types()], ['handle_type_right', types()], ['handle_left', attrOf('POINT', 'VECTOR', flat([sub(scale(a, 2), h1), h2]))], ['handle_right', attrOf('POINT', 'VECTOR', flat([h1, sub(scale(d, 2), h2)]))]] }));
}
function quadratic(n) {
  const [a, b, c] = ['Start', 'Middle', 'End'].map((k) => n.s(k)); const r = Math.max(3, n.s('Resolution')); const pts = [];
  for (let i = 0; i <= r; i++) { const t = i / r; pts.push(lerp3(lerp3(a, b, t), lerp3(b, c, t), t)); }
  return made(newCurves([r + 1], flat(pts), POLY));
}
function spiral(n) {
  const [res, turns, r0, r1, h] = [Math.max(1, n.s('Resolution')), n.s('Rotations'), n.s('Start Radius'), n.s('End Radius'), n.s('Height')]; const way = n.s('Reverse') ? 1 : -1;
  const last = Math.max(1, Math.ceil(res * turns)) - 1; const pts = []; const step = (2 * Math.PI * turns) / Math.max(1, last);
  for (let i = 0; i <= last; i++) { const t = last ? i / last : 0; const r = r0 + (r1 - r0) * t; const a = way * step * i; pts.push([r * Math.cos(a), r * Math.sin(a), h * t]); }
  return made(newCurves([pts.length], flat(pts), POLY));
}
function star(n) {
  const [k, inner, outer, twist] = [Math.max(3, n.s('Points')), n.s('Inner Radius'), n.s('Outer Radius'), n.s('Twist')]; const pts = []; const h = hidden(n, 'Outer Points', 'BOOLEAN'); const step = f32(f32(Math.PI) / k);
  const at = (a, r) => [f32(r * f32(Math.cos(a))), f32(r * f32(Math.sin(a))), 0]; for (let i = 0; i < k; i++) { const a = f32(step * 2 * i); pts.push(at(a, outer), at(f32(f32(a + step) + twist), inner)); }
  return { Curve: setOf(newCurves([2 * k], flat(pts), POLY, { cyclic: [1], attrs: [[h.id, attrOf('POINT', 'BOOLEAN', Uint8Array.from(pts, (_, i) => (i % 2 ? 0 : 1)))]] })), 'Outer Points': h.field };
}

// ─────────────── one row of values from another
/** New rows, each `t` of the way between two old ones. */
export function between(a, from, to, t) {
  const n = from.length;
  if (a.type === 'BOOLEAN') { const out = new Uint8Array(n); for (let i = 0; i < n; i++) out[i] = a.data[t[i] < 0.5 ? from[i] : to[i]]; return out; }
  if (a.type === 'MATRIX') return gather(a.data, 16, Int32Array.from(from, (x, i) => (t[i] < 0.5 ? x : to[i])));
  const m = mixing(a); const out = new Float64Array(n * m.w);
  for (let i = 0; i < n; i++) for (let k = 0; k < m.w; k++) { const x = m.data[from[i] * m.w + k]; out[i * m.w + k] = t[i] ? x + (m.data[to[i] * m.w + k] - x) * t[i] : x; }
  return m.back(out);
}
/** A column of control points with a value for every drawn point. */
export function drawnColumn(part, a) {
  if (a.type === 'BOOLEAN') { const d = toDrawn(part, Float64Array.from(a.data), 1); return { ...a, data: Uint8Array.from(d, (x) => (x >= 0.5 ? 1 : 0)) }; }
  if (a.type === 'MATRIX') return { ...a, data: toDrawn(part, a.data, 16) };
  const m = mixing(a); return { ...a, data: m.back(toDrawn(part, Float64Array.from(m.data), m.w)) };
}
const typesAttr = (data) => (data.every((x) => x === CATMULL) ? null : attrOf('CURVE', 'INT', Int32Array.from(data), 'INT8'));
/** Both the curves of a geometry and the lines of its drawings. */
function onCurves(set, fn) {
  return deep(set, (s) => {
    if (!s.curves && !s.gp) return s;
    const out = { ...s };
    if (s.curves) { const c = fn(s.curves); if (c && curveCount(c)) out.curves = c; else delete out.curves; }
    if (s.gp) out.gp = eachLayer(s.gp, (c) => fn(c) ?? curvesPart(new Int32Array(1), new Float64Array(0)));
    return out;
  });
}
const curvesNode = (socket, fn) => (n) => { const run = fn(n); return { [socket]: onCurves(n.geo(socket), run) }; };
const flagsOf = (field, ctx) => { const f = evaluate(field, ctx); return Array.from(f, Boolean); };

/**
 * Curves built anew point by point. rows: for each new curve { c, own: [[a, b, t]…] } with points between the old control
 * points, or { c, drawn: [[a, b, t]…] } between drawn ones. `keep` gives columns whole to the result.
 */
function rebuilt(part, rows, { type = null, skip = new Set(), put = [] } = {}) {
  const sizes = rows.map((r) => (r.own ?? r.drawn).length); const start = startsOf(sizes); const total = start[rows.length];
  const [A, B, T] = [new Int32Array(total), new Int32Array(total), new Float64Array(total)]; const own = new Uint8Array(total);
  rows.forEach((r, k) => { const list = r.own ?? r.drawn; for (let i = 0; i < list.length; i++) { const at = start[k] + i; [A[at], B[at], T[at]] = list[i]; own[at] = r.own ? 1 : 0; } });
  const some = rows.some((r) => r.drawn); const every = !rows.some((r) => r.own);
  const attrs = new Map(); const curves = Int32Array.from(rows, (r) => r.c);
  for (const [name, a] of part.attrs) {
    if (skip.has(name)) continue;
    if (a.domain === 'CURVE') { attrs.set(name, { ...a, data: gather(a.data, WIDTH[a.type], curves) }); continue; }
    let data;
    if (!some) data = between(a, A, B, T);
    else {
      const bez = BEZ.includes(name); const w = WIDTH[a.type];
      const d = name === 'position' ? { ...a, data: drawnPoints(part) } : bez ? null : drawnColumn(part, a);
      data = column(a.type, total);
      const pick = (which, from) => { const at = []; for (let i = 0; i < total; i++) if (own[i] === which) at.push(i); if (!at.length) return; const got = between(from, at.map((i) => A[i]), at.map((i) => B[i]), at.map((i) => T[i])); at.forEach((i, k) => { for (let q = 0; q < w; q++) data[i * w + q] = got[k * w + q]; }); };
      if (!every) pick(1, a); if (d) pick(0, d);
    }
    attrs.set(name, { ...a, data });
  }
  if (type) { const t = typesAttr(type); if (t) attrs.set('curve_type', t); else attrs.delete('curve_type'); }
  for (const [name, a] of put) attrs.set(name, a);
  const { data } = attrs.get('position'); attrs.delete('position');
  return curvesPart(start, data, { attrs, materials: part.materials });
}
const wholeRow = (part, c) => { const own = []; for (let i = part.start[c]; i < part.start[c + 1]; i++) own.push([i, i, 0]); return { c, own }; };

// ─────────────── kinds of curve
/** The blossom of an even cubic run of four points, at three places of its knots. */
function blossom(p, at, knots, k, args) {
  // p(i) are the points k−3…k for the stretch between knots k and k+1.
  let row = [0, 1, 2, 3].map((i) => p(k - 3 + i));
  for (let r = 1; r <= 3; r++) row = row.slice(1).map((q, i) => { const j = k - 3 + r + i; const [a, b] = [knots(j), knots(j + 4 - r)]; const t = b > a ? (args[r - 1] - a) / (b - a) : 0; return lerp3(row[i], q, t); });
  return row[0];
}
function toBezier(part, c, type, mode) {
  const p = positions(part); const [a, b] = [part.start[c], part.start[c + 1]]; const count = b - a; const cyc = cyclicOf(part)[c]; const at = (i) => pointAt(p, i);
  const own = []; const left = []; const right = [];
  if (type === POLY) { for (let i = a; i < b; i++) { own.push([i, i, 0]); left.push(at(i)); right.push(at(i)); } return { own, left, right, how: VECTOR }; }
  if (type === CATMULL) {
    const id = (i) => (cyc ? a + ((i % count) + count) % count : a + Math.max(0, Math.min(count - 1, i)));
    for (let i = 0; i < count; i++) { const d = scale(sub(at(id(i + 1)), at(id(i - 1))), 1 / 6); own.push([a + i, a + i, 0]); left.push(sub(at(a + i), d)); right.push(add(at(a + i), d)); }
    return { own, left, right, how: ALIGN };
  }
  if (mode === 2) { const k = Math.floor(count / 3); for (let i = 0; i < k; i++) { own.push([a + i * 3 + 1, a + i * 3 + 1, 0]); left.push(at(a + i * 3)); right.push(at(a + i * 3 + 2)); } return { own, left, right, how: ALIGN }; }
  if (mode === 3) {
    const k = Math.floor((count - 1) / 3) + (cyc ? 0 : 1);
    for (let i = 0; i < k; i++) { const j = a + i * 3; const here = at(j); own.push([j, j, 0]); const l = i ? at(j - 1) : cyc ? at(b - 1) : sub(scale(here, 2), at(j + 1)); left.push(l); right.push(j + 1 < b ? at(j + 1) : sub(scale(here, 2), l)); }
    return { own, left, right, how: ALIGN };
  }
  // The stretches of a cubic with even knots, or with its ends held.
  const n = cyc ? count : count - 2; if (n < 2) return { own: [], left, right, how: ALIGN };
  const list = mode === 1 && !cyc ? knotsOf(count, 4, false, 1) : null; const knots = (i) => (list ? list[Math.max(0, Math.min(list.length - 1, i))] : i);
  const q = (i) => at(cyc ? a + ((i % count) + count) % count : a + i);
  for (let i = 0; i < n; i++) {
    const last = !cyc && i === n - 1; const k = i + 3 - (last ? 1 : 0); const [u, v] = [knots(k), knots(k + 1)]; const x = last ? v : u;
    const here = blossom(q, at, knots, k, [x, x, x]); const other = blossom(q, at, knots, k, last ? [u, v, v] : [u, u, v]);
    let before = sub(scale(here, 2), other);
    if (!last && (cyc || i > 0)) { const g = cyc ? i + 3 - 1 : k - 1; const w = knots(g); if (knots(g + 1) > w) before = blossom(cyc ? (j) => q(j) : q, at, knots, g, [w, x, x]); }
    own.push([a, a, 0]); left.push(last ? other : before); right.push(last ? before : other); own[own.length - 1].place = here;
    const base = a + (mode === 1 ? (!i ? 0 : i === n - 1 ? count - 1 : i + 1) : cyc ? (i + 1) % count : i + 1); own[own.length - 1][0] = own[own.length - 1][1] = base;
  }
  return { own, left, right, how: ALIGN };
}
export function asKind(part, pick, kind) {
  const type = curveType(part); const n = curveCount(part); const change = Array.from({ length: n }, (_, c) => pick[c] && type[c] !== kind);
  if (!change.some(Boolean)) return part;
  const next = Array.from(type, (t, c) => (change[c] ? kind : t)); const mode = whole(part, 'knots_mode', 'CURVE', 0);
  if (kind === CATMULL || kind === POLY) return tidy(withAttr(part, 'curve_type', typesAttr(next)));
  const rows = []; const hold = []; const [L, R] = [part.attrs.get('handle_left')?.data ?? positions(part), part.attrs.get('handle_right')?.data ?? positions(part)]; const [tl, tr] = [whole(part, 'handle_type_left', 'POINT', 0), whole(part, 'handle_type_right', 'POINT', 0)];
  for (let c = 0; c < n; c++) {
    if (!change[c]) { rows.push(wholeRow(part, c)); hold.push(null); continue; }
    if (kind === NURBS) {
      if (type[c] === POLY) { rows.push(wholeRow(part, c)); hold.push({ mode: cyclicOf(part)[c] ? 0 : 1 }); continue; }
      const b = type[c] === BEZIER ? null : toBezier(part, c, CATMULL, 0); const own = []; const place = [];
      for (let i = part.start[c]; i < part.start[c + 1]; i++) { own.push([i, i, 0], [i, i, 0], [i, i, 0]); const k = i - part.start[c]; place.push(b ? b.left[k] : pointAt(L, i), pointAt(positions(part), i), b ? b.right[k] : pointAt(R, i)); }
      rows.push({ c, own }); hold.push({ mode: 2, place }); continue;
    }
    let b = toBezier(part, c, type[c], mode[c]);
    // Too few points for its order: one point is left.
    if (!b.own.length) { const i = part.start[c]; const p = pointAt(positions(part), i); const e = mode[c] === 1 ? part.start[c + 1] - 1 : i; b = { ...b, own: [[e, e, 0]], left: [p], right: [p], place: [p] }; }
    rows.push({ c, own: b.own }); hold.push({ ...b, place: b.place ?? b.own.map((o) => o.place ?? pointAt(positions(part), o[0])) });
  }
  let out = rebuilt(part, rows, { type: next }); const p = Float64Array.from(positions(out)); const total = p.length / 3;
  const put = []; const points = (fn) => rows.forEach((r, k) => { for (let i = 0; i < r.own.length; i++) fn(out.start[k] + i, i, hold[k], r.own[i][0]); });
  points((at, i, h) => { if (h?.place) p.set(h.place[i], at * 3); }); put.push(['position', attrOf('POINT', 'VECTOR', p)]);
  if (kind === BEZIER) {
    const [l, r, a, b] = [new Float64Array(total * 3), new Float64Array(total * 3), new Int32Array(total), new Int32Array(total)];
    const had = part.attrs.has('handle_left');
    points((at, i, h, from) => { if (h) { l.set(h.left[i], at * 3); r.set(h.right[i], at * 3); a[at] = b[at] = h.how; } else if (had) { l.set(pointAt(L, from), at * 3); r.set(pointAt(R, from), at * 3); a[at] = tl[from]; b[at] = tr[from]; } });
    put.push(['handle_left', attrOf('POINT', 'VECTOR', l)], ['handle_right', attrOf('POINT', 'VECTOR', r)], ['handle_type_left', attrOf('POINT', 'INT', a, 'INT8')], ['handle_type_right', attrOf('POINT', 'INT', b, 'INT8')]);
    if (part.attrs.has('nurbs_weight')) { const w = new Float64Array(total); points((at, i, h, from) => { w[at] = h ? 0 : part.attrs.get('nurbs_weight').data[from]; }); put.push(['nurbs_weight', attrOf('POINT', 'VALUE', w)]); }
  } else {
    const old = part.attrs.get('nurbs_weight')?.data; const w = new Float64Array(total); points((at, i, h, from) => { w[at] = h ? 1 : old ? old[from] : 0; });
    const order = Int32Array.from({ length: n }, (_, c) => (change[c] ? 4 : whole(part, 'nurbs_order', 'CURVE', 4)[c])); const modes = Int32Array.from(hold, (h, c) => (h ? h.mode : mode[c]));
    if (old || change.some((x, c) => x && type[c] !== CATMULL)) put.push(['nurbs_weight', attrOf('POINT', 'VALUE', w)]);
    put.push(['nurbs_order', attrOf('CURVE', 'INT', order, 'INT8')], ['knots_mode', attrOf('CURVE', 'INT', modes, 'INT8')]);
  }
  out = withAttrs(out, put); return kind === BEZIER ? settleHandles(out) : tidy(out);
}
const KINDS = { CATMULL_ROM: CATMULL, POLY, BEZIER, NURBS }; const HANDLES = { FREE, AUTO, VECTOR, ALIGN };
const splineType = curvesNode('Curve', (n) => { const pick = n.f('Selection'); const kind = KINDS[n.p.spline_type]; return (c) => asKind(c, flagsOf(pick, ctxOf(c, 'CURVE')), kind); });

// ─────────────── new points along
/** Places along drawn curves: for each length, [drawn point, next one, share]. */
function along(part, c, lengths) {
  const L = drawnLayout(part); const l = drawnLengths(part)[c]; const [a, b] = [L.start[c], L.start[c + 1]];
  if (!l.length) return lengths.map(() => [a, a, 0]);
  return lengths.map((x) => { const [i, t] = atLength(l, x); const j = a + i + 1; return [a + i, j === b ? a : j, t]; });
}
/** Rows of new points: how many of them, or how far apart. */
function sampling(mode, n, part) {
  const ctx = ctxOf(part, 'CURVE'); const cyc = cyclicOf(part);
  if (mode === 'EVALUATED') { const L = drawnLayout(part); return (c) => Array.from({ length: L.start[c + 1] - L.start[c] }, (_, i) => [L.start[c] + i, L.start[c] + i, 0]); }
  const count = mode === 'COUNT' ? evaluate(n.f('Count'), ctx) : null; const step = mode === 'LENGTH' ? evaluate(n.f('Length'), ctx) : null; const last = n.p.keep_last_segment ?? true;
  return (c) => {
    const l = curveLength(part, c); let k;
    if (count) k = Math.max(1, count[c]); else { const s = Math.max(step[c], 1e-4); k = Math.floor(l / s) + 1; if (last && !cyc[c]) k = Math.max(2, k); k = Math.min(k, 1e7); }
    const d = k > 1 ? l / (cyc[c] ? k : k - 1) : 0; const at = []; for (let i = 0; i < k; i++) at.push(i === k - 1 && !cyc[c] && k > 1 ? l : d * i);
    return along(part, c, at);
  };
}
const resample = curvesNode('Curve', (n) => {
  const pick = n.f('Selection');
  return (part) => {
    const f = flagsOf(pick, ctxOf(part, 'CURVE')); if (!f.some(Boolean)) return part;
    const rowsOf = sampling(n.p.mode, n, part); const rows = f.map((x, c) => (x ? { c, drawn: rowsOf(c) } : wholeRow(part, c)));
    return tidy(rebuilt(part, rows, { type: Array.from(curveType(part), (t, c) => (f[c] ? POLY : t)) }), true);
  };
});
function curveToPoints(n) {
  const set = n.geo('Curve'); const h = { Tangent: hidden(n, 'Tangent', 'VECTOR'), Normal: hidden(n, 'Normal', 'VECTOR'), Rotation: hidden(n, 'Rotation', 'ROTATION') };
  const on = (part) => {
    const rowsOf = sampling(n.p.mode, n, part); const rows = Array.from({ length: curveCount(part) }, (_, c) => rowsOf(c)); const all = rows.flat(); const total = all.length; if (!total) return null;
    const made2 = rebuilt(part, rows.map((drawn, c) => ({ c, drawn })), { skip: new Set([...BEZ, 'nurbs_weight', 'tilt']) });
    const attrs = new Map(); const counts = rows.map((r) => r.length);
    const owner = new Int32Array(total); let at = 0; counts.forEach((k, c) => { owner.fill(c, at, at + k); at += k; });
    for (const [name, a] of made2.attrs) { if (CURVE_ONLY.has(name)) continue; attrs.set(name, a.domain === 'CURVE' ? { ...a, domain: 'POINT', data: gather(a.data, WIDTH[a.type], owner) } : a); }
    if (!attrs.has('radius')) attrs.set('radius', attrOf('POINT', 'VALUE', new Float64Array(total).fill(1)));
    const [A, B, T] = [0, 1, 2].map((k) => all.map((r) => r[k])); const units = (data) => { const out = between(attrOf('POINT', 'VECTOR', data), A, B, T); for (let i = 0; i < total; i++) out.set(unit(pointAt(out, i)), i * 3); return out; };
    const tangent = units(drawnTangents(part)); const normal = units(drawnNormals(part)); const turn = new Float64Array(total * 4);
    for (let i = 0; i < total; i++) { const [x, z] = [pointAt(normal, i), pointAt(tangent, i)]; turn.set(quatOfMat3([...x, ...cross(z, x), ...z]), i * 4); }
    attrs.set(h.Tangent.id, attrOf('POINT', 'VECTOR', tangent)); attrs.set(h.Normal.id, attrOf('POINT', 'VECTOR', normal)); attrs.set(h.Rotation.id, attrOf('POINT', 'ROTATION', turn));
    return pointsPart(total, attrs, part.materials);
  };
  return { Points: deep(set, (s) => { const out = { name: s.name }; if (s.gp) out.instances = byLayer(s.gp, 'points', (c) => { const p = on(c); return p && withAttr(c.attrs.has('radius') ? p : withAttr(p, 'radius', null), 'material_index', null); }); const points = s.curves && curveCount(s.curves) ? on(s.curves) : null; if (points) out.points = points; return out; }), Tangent: h.Tangent.field, Normal: h.Normal.field, Rotation: h.Rotation.field };
}
const CURVE_ONLY = new Set(['curve_type', 'cyclic', 'resolution', 'normal_mode', 'custom_normal', 'nurbs_order', 'nurbs_weight', 'knots_mode', 'tilt', ...BEZ]);

const reverse = curvesNode('Curve', (n) => {
  const pick = n.f('Selection');
  return (part) => {
    const f = flagsOf(pick, ctxOf(part, 'CURVE')); if (!f.some(Boolean)) return part;
    const map = Int32Array.from({ length: domainSize(part, 'POINT') }, (_, i) => i); const turned = new Uint8Array(map.length);
    f.forEach((x, c) => { if (x) for (let i = part.start[c], j = part.start[c + 1] - 1; i < part.start[c + 1]; i++, j--) { map[i] = j; turned[i] = 1; } });
    const attrs = carry(part.attrs, { POINT: map }); for (const [k, a] of part.attrs) if (a.domain !== 'POINT') attrs.set(k, a);
    for (const [l, r] of [['handle_left', 'handle_right'], ['handle_type_left', 'handle_type_right']]) {
      const [a, b] = [attrs.get(l), attrs.get(r)]; if (!a || !b) continue; const w = WIDTH[a.type]; const [x, y] = [a.data.slice(), b.data.slice()];
      for (let i = 0; i < map.length; i++) if (turned[i]) for (let k = 0; k < w; k++) { x[i * w + k] = b.data[i * w + k]; y[i * w + k] = a.data[i * w + k]; }
      attrs.set(l, { ...a, data: x }); attrs.set(r, { ...b, data: y });
    }
    const { data } = attrs.get('position'); attrs.delete('position'); return curvesPart(part.start, data, { attrs, materials: part.materials });
  };
});

/** A stretch of a Bézier curve from s to e of it. */
const piece = (q, s, e) => { const l = (a, b, t) => lerp3(a, b, t); const cut = (p, t) => { const [a, b, c] = [l(p[0], p[1], t), l(p[1], p[2], t), l(p[2], p[3], t)]; const [d, f] = [l(a, b, t), l(b, c, t)]; const m = l(d, f, t); return [[p[0], a, d, m], [m, f, c, p[3]]]; }; const right = cut(q, s)[1]; return s < 1 ? cut(right, (e - s) / (1 - s))[0] : right; };
const segment = (part, c, i) => { const [a, b] = [part.start[c], part.start[c + 1]]; const j = i + 1 === b ? a : i + 1; const p = positions(part); const L = part.attrs.get('handle_left')?.data ?? p; const R = part.attrs.get('handle_right')?.data ?? p; return [pointAt(p, i), pointAt(R, i), pointAt(L, j), pointAt(p, j)]; };

const subdivide = curvesNode('Curve', (n) => {
  const cuts = n.f('Cuts');
  return (part) => {
    const k = evaluate(cuts, ctxOf(part, 'POINT')); const type = curveType(part); const cyc = cyclicOf(part); const bez = type.includes(BEZIER) && part.attrs.has('handle_left');
    const rows = []; const fixes = []; let at = 0;
    for (let c = 0; c < curveCount(part); c++) {
      const [a, b] = [part.start[c], part.start[c + 1]]; const own = []; const first = at;
      for (let i = a; i < b; i++) {
        own.push([i, i, 0]); const end = i + 1 === b; if ((end && !cyc[c]) || b - a < 2) { at++; continue; }
        const m = Math.max(0, k[i]); const j = end ? a : i + 1; for (let q = 1; q <= m; q++) own.push([i, j, q / (m + 1)]);
        if (type[c] === BEZIER && m) { const s = segment(part, c, i); for (let q = 0; q <= m; q++) { const r = piece(s, q / (m + 1), (q + 1) / (m + 1)); fixes.push([at + q, 'right', r[1], q ? r[0] : null], [end && q === m ? first : at + q + 1, 'left', r[2], null]); } }
        at += m + 1;
      }
      rows.push({ c, own });
    }
    let out = rebuilt(part, rows); if (!bez || !fixes.length) return out;
    const p = Float64Array.from(positions(out)); const [l, r] = ['handle_left', 'handle_right'].map((x) => Float64Array.from(out.attrs.get(x).data)); const [tl, tr] = ['handle_type_left', 'handle_type_right'].map((x) => Int32Array.from(out.attrs.get(x)?.data ?? new Int32Array(p.length / 3)));
    for (const [i, side, v, here] of fixes) { (side === 'left' ? l : r).set(v, i * 3); (side === 'left' ? tl : tr)[i] = ALIGN; if (here) p.set(here, i * 3); }
    return settleHandles(withAttrs(out, [['position', attrOf('POINT', 'VECTOR', p)], ['handle_left', attrOf('POINT', 'VECTOR', l)], ['handle_right', attrOf('POINT', 'VECTOR', r)], ['handle_type_left', attrOf('POINT', 'INT', tl, 'INT8')], ['handle_type_right', attrOf('POINT', 'INT', tr, 'INT8')]]));
  };
});

function trim(n) {
  const byLength = n.p.mode === 'LENGTH'; const pick = n.f('Selection'); const [from, to] = [n.f('Start'), n.f('End')];
  return { Curve: onCurves(n.geo('Curve'), (part) => {
    const ctx = ctxOf(part, 'CURVE'); const f = flagsOf(pick, ctx); if (!f.some(Boolean)) return part;
    const [A, B] = [evaluate(from, ctx), evaluate(to, ctx)]; const type = curveType(part); const cyc = cyclicOf(part); const L = drawnLayout(part); const res = resolutionOf(part);
    const rows = []; const fixes = []; const bent = []; let at = 0;
    for (let c = 0; c < curveCount(part); c++) {
      const [a, b] = [part.start[c], part.start[c + 1]]; const count = b - a;
      if (!f[c] || (count === 1 && type[c] !== NURBS)) { rows.push(wholeRow(part, c)); at += count; continue; }
      const l = curveLength(part, c); const clip = (x) => Math.max(0, Math.min(l, byLength ? x : Math.max(0, Math.min(1, x)) * l)); const s = clip(A[c]); let e = clip(B[c]);
      const wrap = cyc[c] && s > e; if (!cyc[c] && s > e) e = s;
      const lengths = drawnLengths(part)[c]; const m = L.start[c + 1] - L.start[c];
      const spot = (x) => { let [i, t] = atLength(lengths, x); if (t >= 1 - 1e-7 && i + 1 < (cyc[c] ? m : m - 1)) { i++; t = 0; } return [i, t]; };
      const drawn = type[c] === NURBS; const steps = L.steps.get(c); const total = drawn ? m : count;
      // Places along as [stretch between points, share of it].
      const local = ([i, t]) => {
        if (drawn || type[c] === POLY) return [i, t];
        if (type[c] === CATMULL) { const r = Math.max(1, res[c]); const k = Math.floor(i / r); return [k, (i - k * r + t) / r]; }
        let k = 0; while (k + 1 < count && steps[k + 1] <= i) k++; return [k, (i - steps[k] + t) / (steps[k + 1] - steps[k])];
      };
      const [S, E] = [local(spot(s)), local(spot(e))]; const base = drawn ? L.start[c] : a; const row = [];
      const put = ([i, t]) => { const j = i + 1 >= total ? (cyc[c] ? 0 : total - 1) : i + 1; row.push([base + i, base + j, t]); };
      if (s === e) put(S);
      else { put(S); const stop = wrap || (cyc[c] && E[0] < S[0]) ? E[0] + total : E[0]; for (let i = S[0] + 1; i <= stop; i++) if (!(i === stop && E[1] <= 1e-7)) row.push([base + (i % total), base + (i % total), 0]); if (cyc[c] && stop >= total && E[1] <= 1e-7 && E[0] === 0) row.push([base, base, 0]); else put(E); }
      rows.push(drawn ? { c, drawn: row } : { c, own: row });
      if (type[c] === BEZIER) {
        const q0 = segment(part, c, a + S[0]); const last = at + row.length - 1;
        if (s === e) { const [x, y] = [piece(q0, 0, S[1] || 0), piece(q0, S[1], 1)]; fixes.push([at, y[0], S[1] ? x[2] : null, y[1]]); if (!S[1]) fixes[fixes.length - 1][3] = y[1]; } else if (row.length === 2) { const r = piece(q0, S[1], E[0] === S[0] ? E[1] : 1); const x = piece(q0, 0, S[1]); const y = piece(q0, E[0] === S[0] ? E[1] : 1, 1); fixes.push([at, r[0], S[1] ? x[2] : null, r[1]], [last, r[3], r[2], E[0] === S[0] ? y[1] : null]); } else {
          if (S[1]) { const r = piece(q0, S[1], 1); fixes.push([at, r[0], piece(q0, 0, S[1])[2], r[1]], [at + 1, null, r[2], null]); }
          if (E[1] > 1e-7) { const q1 = segment(part, c, a + E[0]); const r = piece(q1, 0, E[1]); fixes.push([last - 1, null, null, r[1]], [last, r[3], r[2], piece(q1, E[1], 1)[1]]); }
        }
      }
      if (type[c] === CATMULL) row.forEach(([i, , t], k) => { const id = (x) => a + (cyc[c] ? ((x % count) + count) % count : Math.max(0, Math.min(count - 1, x))); if (t) bent.push([at + k, [-1, 0, 1, 2].map((x) => id(i - a + x)), catmull(t)]); });
      at += row.length;
    }
    let out = rebuilt(part, rows, { type: Array.from(type, (t, c) => (f[c] && t === NURBS ? POLY : t)) });
    if (bent.length) for (const [name, attr] of [...out.attrs]) {
      const from = part.attrs.get(name); if (attr.domain !== 'POINT' || !(attr.data instanceof Float64Array) || from?.domain !== 'POINT') continue;
      const w = WIDTH[attr.type]; const data = attr.data.slice();
      for (const [i, ids, f4] of bent) for (let k = 0; k < w; k++) data[i * w + k] = ids.reduce((x, id, q) => x + from.data[id * w + k] * f4[q], 0);
      out = withAttr(out, name, { ...attr, data });
    }
    const loops = Uint8Array.from(cyc, (x, c) => (f[c] ? 0 : x)); if (out.attrs.has('cyclic')) out = withAttr(out, 'cyclic', loops.some((x) => x) ? attrOf('CURVE', 'BOOLEAN', loops) : null);
    if (fixes.length) {
      const p = Float64Array.from(positions(out)); const [l, r] = ['handle_left', 'handle_right'].map((x) => Float64Array.from(out.attrs.get(x)?.data ?? p));
      for (const [i, here, x, y] of fixes) { if (here) p.set(here, i * 3); if (x) l.set(x, i * 3); if (y) r.set(y, i * 3); }
      out = withAttrs(out, [['position', attrOf('POINT', 'VECTOR', p)], ['handle_left', attrOf('POINT', 'VECTOR', l)], ['handle_right', attrOf('POINT', 'VECTOR', r)]]);
    }
    return tidy(out);
  }) };
}

const fillet = curvesNode('Curve', (n) => {
  const poly = n.p.mode === 'POLY'; const limit = n.s('Limit Radius'); const [radius, count] = [n.f('Radius'), poly ? n.f('Count') : null];
  return (part) => {
    const ctx = ctxOf(part, 'POINT'); const R = evaluate(radius, ctx); const K = count && evaluate(count, ctx); const p = positions(part); const cyc = cyclicOf(part); const type = curveType(part);
    const rows = []; const place = []; const hl = []; const hr = []; const [tl, tr] = [whole(part, 'handle_type_left', 'POINT', 0), whole(part, 'handle_type_right', 'POINT', 0)]; const [a0, b0] = [[], []]; const tagged = {};
    const keep = (i) => { place.push(pointAt(p, i)); a0.push(tl[i]); b0.push(tr[i]); };
    for (let c = 0; c < curveCount(part); c++) {
      const [a, b] = [part.start[c], part.start[c + 1]]; const m = b - a; const own = [];
      if (m < 3) { for (let i = a; i < b; i++) { own.push([i, i, 0]); keep(i); } rows.push({ c, own }); continue; }
      const at = (i) => pointAt(p, a + ((i + m) % m)); const dirs = Array.from({ length: m }, (_, i) => unit(sub(at(i + 1), at(i))));
      const bend = Array.from({ length: m }, (_, i) => (!cyc[c] && (i === 0 || i === m - 1) ? 0 : Math.acos(Math.max(-1, Math.min(1, dot(dirs[(i + m - 1) % m], dirs[i]))))));
      let r = Array.from({ length: m }, (_, i) => (!cyc[c] && (i === 0 || i === m - 1) ? 0 : Math.max(0, R[a + i])));
      if (limit) {
        const back = r.map((x, i) => x * Math.tan(bend[i] / 2));
        r = r.map((x, i) => { let f = 1; for (const [j, l] of [[(i + m - 1) % m, len(sub(at(i), at(i - 1)))], [(i + 1) % m, len(sub(at(i + 1), at(i)))]]) { const both = back[i] + back[j]; if (both > 0) f = Math.min(f, l / both); } return x * f; });
      }
      for (let i = 0; i < m; i++) {
        const id = a + i; if (!cyc[c] && (i === 0 || i === m - 1)) { own.push([id, id, 0]); keep(id); continue; }
        const [d0, d1] = [dirs[(i + m - 1) % m], dirs[i]]; const back = r[i] * Math.tan(bend[i] / 2); const [s, e] = [sub(at(i), scale(d0, back)), add(at(i), scale(d1, back))];
        if (!poly) { const h = (4 / 3) * Math.tan(bend[i] / 4) * r[i]; hr[place.length] = add(s, scale(d0, h)); hl[place.length + 1] = sub(e, scale(d1, h)); place.push(s, e); tagged[place.length - 1] = tagged[place.length - 2] = true; own.push([id, id, 0], [id, id, 0]); a0.push(VECTOR, ALIGN); b0.push(ALIGN, VECTOR); continue; }
        const k = Math.max(0, K[id]) + 1; const axis = cross(d0, d1);
        if (k === 1) { own.push([id, id, 0]); place.push(at(i)); } else {
          const mid = len(axis) && r[i] ? add(s, scale(unit(sub(d1, scale(d0, dot(d0, d1)))), r[i])) : null;
          for (let q = 0; q < k; q++) { own.push([id, id, 0]); place.push(!mid ? lerp3(s, e, q / (k - 1)) : add(mid, quatTurn(quatOfAxis(axis, (bend[i] * q) / (k - 1)), sub(s, mid)))); }
        }
        for (let q = 0; q < k; q++) { tagged[place.length - 1 - q] = true; a0.push(VECTOR); b0.push(VECTOR); }
      }
      rows.push({ c, own });
    }
    let out = withAttr(rebuilt(part, rows), 'position', attrOf('POINT', 'VECTOR', flat(place)));
    if (!part.attrs.has('handle_left') && !type.includes(BEZIER)) return out;
    const [l, r] = ['handle_left', 'handle_right'].map((x) => Float64Array.from(out.attrs.get(x)?.data ?? positions(out))); hl.forEach((v, i) => v && l.set(v, i * 3)); hr.forEach((v, i) => v && r.set(v, i * 3));
    // Beside every arc the line is straight.
    for (let c = 0; c < curveCount(out); c++) { const [a, b] = [out.start[c], out.start[c + 1]]; if (b - a === part.start[c + 1] - part.start[c] && b - a < 3) continue; for (let i = a; i < b; i++) { const here = place[i]; if (a0[i] === VECTOR && i in tagged) l.set(lerp3(here, place[i === a ? b - 1 : i - 1], 1 / 3), i * 3); if (b0[i] === VECTOR && i in tagged) r.set(lerp3(here, place[i === b - 1 ? a : i + 1], 1 / 3), i * 3); } }
    out = withAttrs(out, [['handle_left', attrOf('POINT', 'VECTOR', l)], ['handle_right', attrOf('POINT', 'VECTOR', r)], ['handle_type_left', attrOf('POINT', 'INT', Int32Array.from(a0), 'INT8')], ['handle_type_right', attrOf('POINT', 'INT', Int32Array.from(b0), 'INT8')]]);
    return out;
  };
});

// ─────────────── settings of curves
const setHandles = curvesNode('Curve', (n) => {
  const pick = n.f('Selection'); const how = HANDLES[n.p.handle_type]; const sides = [n.p.mode].flat();
  return (part) => {
    const list = selected(pick, ctxOf(part, 'POINT')); if (!list.length || !sides.length) return part;
    const put = ['LEFT', 'RIGHT'].map((s) => { const name = `handle_type_${s.toLowerCase()}`; const data = Int32Array.from(whole(part, name, 'POINT', 0)); if (sides.includes(s)) for (const i of list) data[i] = how; return [name, attrOf('POINT', 'INT', data, 'INT8')]; });
    return settleHandles(withAttrs(part, put));
  };
});
const moveHandles = curvesNode('Curve', (n) => {
  const [pick, at, by] = [n.f('Selection'), n.f('Position'), n.f('Offset')]; const side = n.p.mode === 'RIGHT' ? 'right' : 'left';
  return (part) => {
    const ctx = ctxOf(part, 'POINT'); ctx.side = side; const list = selected(pick, ctx); const p = evaluate(at, ctx); const o = evaluate(by, ctx); ctx.kept.clear(); ctx.side = undefined; if (!list.length || !part.attrs.has('handle_left')) return part;
    const q = positions(part); const far = Float64Array.from(part.attrs.get(`handle_${side === 'left' ? 'right' : 'left'}`).data); const data = Float64Array.from(part.attrs.get(`handle_${side}`).data); const types = { left: Int32Array.from(whole(part, 'handle_type_left', 'POINT', 0)), right: Int32Array.from(whole(part, 'handle_type_right', 'POINT', 0)) };
    const mine = types[side]; const other = types[side === 'left' ? 'right' : 'left'];
    for (const i of list) { for (let k = 0; k < 3; k++) data[i * 3 + k] = p[i * 3 + k] + o[i * 3 + k]; if (mine[i] === AUTO) { mine[i] = ALIGN; if (other[i] === AUTO) other[i] = ALIGN; } else if (mine[i] === VECTOR) mine[i] = FREE; if (other[i] === ALIGN) { const here = pointAt(q, i); const d = sub(here, pointAt(data, i)); const l = len(d); if (l > 1e-6) far.set(add(here, scale(d, len(sub(pointAt(far, i), here)) / l)), i * 3); } }
    return settleHandles(withAttrs(part, [[`handle_${side}`, attrOf('POINT', 'VECTOR', data)], [`handle_${side === 'left' ? 'right' : 'left'}`, attrOf('POINT', 'VECTOR', far)], ['handle_type_left', attrOf('POINT', 'INT', types.left, 'INT8')], ['handle_type_right', attrOf('POINT', 'INT', types.right, 'INT8')]]));
  };
});
const NORMALS = { MINIMUM_TWIST: 0, Z_UP: 1, FREE: 2 };
const setNormal = curvesNode('Curve', (n) => {
  const pick = n.f('Selection'); const mode = NORMALS[n.p.mode]; const normal = mode === 2 ? n.f('Normal') : null;
  return (part) => {
    const f = flagsOf(pick, ctxOf(part, 'CURVE')); if (!f.some(Boolean)) return part; const had = whole(part, 'normal_mode', 'CURVE', 0); const out = withAttr(part, 'normal_mode', attrOf('CURVE', 'INT', Int32Array.from(had, (x, c) => (f[c] ? mode : x)), 'INT8'));
    return normal ? store(out, 'custom_normal', 'POINT', 'VECTOR', normal, pick) : out;
  };
});
/** A node that writes one column. `fresh`: what curves without it have. */
const writer = (socket, value, name, domain, type, { fresh = 0, fix = null, after = null } = {}) => curvesNode(socket, (n) => {
  const [pick, f] = [n.f('Selection'), n.f(value)];
  return (part) => {
    const ctx = ctxOf(part, domain); const list = selected(pick, ctx); if (!list.length) return part; const data = evaluate(f, ctx);
    const out = part.attrs.get(name)?.domain === domain ? part.attrs.get(name).data.slice() : column(type, ctx.n).fill(fresh);
    for (const i of list) out[i] = fix ? fix(data[i]) : data[i];
    const next = withAttr(part, name, attrOf(domain, type, out)); return after ? after(next) : next;
  };
});

// ─────────────── into meshes
function curveToMesh(n) {
  const caps = n.s('Fill Caps'); const size = n.f('Scale'); const profile = n.geo('Profile Curve'); const round = profile.curves;
  const one = (main, loops) => {
    const set = sweep(main, loops, evaluate(size, ctxOf(main, 'POINT')), caps); return set;
  };
  return { Mesh: deep(n.geo('Curve'), (s) => {
    const { curves, gp, ...rest } = s; if (gp) rest.instances = byLayer(gp, 'mesh', (c) => one(c, round));
    return curves && curveCount(curves) ? { ...rest, mesh: joinParts([...(s.mesh ? [s.mesh] : []), one(curves, round)]) } : rest;
  }) };
}
/** One set of curves drawn along another, or the curves themselves as edges when there is nothing to draw along them. */
export function sweep(main, loops, size, caps) {
  const LM = drawnLayout(main); const mp = drawnPoints(main); const mc = cyclicOf(main); const n = curveCount(main); const scales = toDrawn(main, Float64Array.from(size), 1);
  const point = !loops || !curveCount(loops); const LP = point ? { start: Int32Array.from([0, 1]) } : drawnLayout(loops); const pp = point ? new Float64Array(3) : drawnPoints(loops); const pc = point ? new Uint8Array(1) : cyclicOf(loops); const k = point ? 1 : curveCount(loops);
  const [tangents, normals] = point ? [null, null] : [drawnTangents(main), drawnNormals(main)];
  let [nv, ne, nf, nc] = [0, 0, 0, 0]; const combos = [];
  for (let c = 0; c < n; c++) for (let q = 0; q < k; q++) {
    const [M, P] = [LM.start[c + 1] - LM.start[c], LP.start[q + 1] - LP.start[q]]; const [ms, ps] = [mc[c] && M > 2 ? M : M - 1, pc[q] && P > 2 ? P : P - 1]; const capped = caps && !mc[c] && pc[q] && P > 2 && M > 0;
    combos.push({ c, q, M, P, ms, ps, capped, nv, ne, nf, nc }); nv += M * P; ne += ms * P + M * ps; nf += ms * ps + (capped ? 2 : 0); nc += ms * ps * 4 + (capped ? 2 * P : 0);
  }
  const position = new Float64Array(nv * 3); const edges = new Int32Array(ne * 2); const faceStart = new Int32Array(nf + 1); const cornerVert = new Int32Array(nc); const cornerEdge = new Int32Array(nc);
  const fromMain = new Int32Array(nv); const fromLoop = new Int32Array(nv); const faceCurve = new Int32Array(nf); const sharp = new Uint8Array(ne); const flatFace = new Uint8Array(nf); let hard = false; let cut = false;
  for (const x of combos) {
    const { c, q, M, P, ms, ps } = x; const [m0, p0] = [LM.start[c], LP.start[q]];
    for (let i = 0; i < M; i++) {
      const o = pointAt(mp, m0 + i); const s = scales[m0 + i]; const [X, Z] = point ? [null, null] : [pointAt(normals, m0 + i), pointAt(tangents, m0 + i)]; const Y = point ? null : cross(Z, X);
      for (let j = 0; j < P; j++) { const v = x.nv + i * P + j; fromMain[v] = m0 + i; fromLoop[v] = p0 + j; const d = pointAt(pp, p0 + j); position.set(point ? o : add(o, scale(add(add(scale(X, d[0]), scale(Y, d[1])), scale(Z, d[2])), s)), v * 3); }
    }
    let e = x.ne; for (let j = 0; j < P; j++) for (let i = 0; i < ms; i++, e++) { edges[e * 2] = x.nv + i * P + j; edges[e * 2 + 1] = x.nv + ((i + 1) % M) * P + j; }
    const rings = e; for (let i = 0; i < M; i++) for (let j = 0; j < ps; j++, e++) { edges[e * 2] = x.nv + i * P + j; edges[e * 2 + 1] = x.nv + i * P + ((j + 1) % P); }
    let f = x.nf; let at = x.nc; const length = (i, j) => x.ne + j * ms + i; const ring = (i, j) => rings + i * ps + j;
    for (let i = 0; i < ms; i++) for (let j = 0; j < ps; j++, f++) {
      const [a, b] = [(i + 1) % M, (j + 1) % P]; const row = x.nv; faceStart[f + 1] = at + 4; faceCurve[f] = c;
      cornerVert.set([row + i * P + j, row + i * P + b, row + a * P + b, row + a * P + j], at); cornerEdge.set([ring(i, j), length(i, b), ring(a, j), length(i, j)], at); at += 4;
    }
    if (x.capped) {
      cut = true; const top = x.nv + (M - 1) * P;
      for (let j = 0; j < P; j++) { cornerVert[at + j] = x.nv + P - 1 - j; cornerEdge[at + j] = ring(0, (2 * P - 2 - j) % P); cornerVert[at + P + j] = top + j; cornerEdge[at + P + j] = ring(M - 1, j); sharp[ring(0, j)] = 1; sharp[ring(M - 1, j)] = 1; }
      faceStart[f + 1] = at + P; faceStart[f + 2] = at + 2 * P; flatFace[f] = flatFace[f + 1] = 1; faceCurve[f] = faceCurve[f + 1] = c; hard = true;
    }
    // A corner between straight ends of a Bézier outline stays a corner.
    if (!point && curveType(loops)[q] === BEZIER) {
      const [tl, tr] = [whole(loops, 'handle_type_left', 'POINT', 0), whole(loops, 'handle_type_right', 'POINT', 0)]; const off = LP.steps.get(q);
      for (let j = loops.start[q]; off && j < loops.start[q + 1]; j++) if (tl[j] === VECTOR || tr[j] === VECTOR) { const at2 = off[j - loops.start[q]]; for (let i = 0; i < ms; i++) sharp[length(i, at2)] = 1; hard = true; }
    }
  }
  const attrs = new Map(); const faceDomain = new Map();
  const take = (part, index, name, a) => { if (CURVE_ONLY.has(name) || name === 'position' || name === 'radius' || attrs.has(name)) return; if (name === 'material_index') { faceDomain.set(name, a); return; }
    const d = a.domain === 'POINT' ? drawnColumn(part, a).data : (() => { const L = drawnLayout(part); const owner = new Int32Array(L.start[curveCount(part)]); for (let c = 0; c < curveCount(part); c++) owner.fill(c, L.start[c], L.start[c + 1]); return gather(a.data, WIDTH[a.type], owner); })();
    attrs.set(name, { ...a, domain: 'POINT', data: gather(d, WIDTH[a.type], index) }); };
  for (const [name, a] of main.attrs) take(main, fromMain, name, a);
  if (!point) for (const [name, a] of loops.attrs) if (name !== 'material_index') take(loops, fromLoop, name, a);
  if (faceDomain.size && nf) attrs.set('material_index', attrOf('FACE', 'INT', gather(faceDomain.get('material_index').data, 1, faceCurve)));
  if (hard) attrs.set('sharp_edge', attrOf('EDGE', 'BOOLEAN', sharp)); if (cut) attrs.set('sharp_face', attrOf('FACE', 'BOOLEAN', flatFace));
  attrs.set('position', attrOf('POINT', 'VECTOR', position));
  return { kind: 'mesh', topo: new Topo(nv, edges, faceStart, cornerVert, cornerEdge), attrs, materials: main.materials, extra: null };
}
function fillCurve(n) {
  const whole2 = n.p.mode === 'NGONS'; const group = n.f('Group ID');
  return { Mesh: deep(n.geo('Curve'), (s) => {
    const { curves, gp, ...rest } = s;
    const one = (part) => {
      const L = drawnLayout(part); const p = drawnPoints(part); const ids = evaluate(group, ctxOf(part, 'CURVE')); const groups = new Map();
      for (let c = 0; c < curveCount(part); c++) { const ring = []; for (let i = L.start[c]; i < L.start[c + 1]; i++) ring.push([Math.fround(p[i * 3]), Math.fround(p[i * 3 + 1])]); if (groups.has(ids[c])) groups.get(ids[c]).push(ring); else groups.set(ids[c], [ring]); }
      const all = []; const faces = []; const loose = [];
      for (const rings of groups.values()) { const r = fillRings(rings, whole2); for (const f of r.faces) faces.push(f.map((v) => v + all.length)); for (const v of r.edges ?? []) loose.push(v + all.length); for (const q of r.points) all.push([q[0], q[1], 0]); }
      return all.length ? withAttr(meshFromLists(flat(all), faces, loose, { materials: part.materials }), 'sharp_face', attrOf('FACE', 'BOOLEAN', new Uint8Array(faces.length).fill(1))) : null;
    };
    if (gp) rest.instances = byLayer(gp, 'mesh', one, { attrs: false }); const mesh = curves && curveCount(curves) ? one(curves) : null;
    return mesh ? { ...rest, mesh: joinParts([...(s.mesh ? [s.mesh] : []), mesh]) } : rest;
  }) };
}

// ─────────────── asked along
function sampleCurve(n) {
  const part = n.geo('Curves').curves; const type = n.socketOut('Value').type; const value = n.f('Value', type); const byLength = n.p.mode === 'LENGTH'; const all = n.p.use_all_curves;
  const where = n.f(byLength ? 'Length' : 'Factor'); const which = all ? null : n.f('Curve Index'); const types = [type, 'VECTOR', 'VECTOR', 'VECTOR'];
  if (!part || !curveCount(part)) return Object.fromEntries(['Value', 'Position', 'Tangent', 'Normal'].map((k, i) => [k, makeOp([], [types[i]], () => [null])[0]]));
  const out = makeOp(which ? [where, which] : [where], types, (ctx, [at, index]) => {
    const count = curveCount(part); const ends = new Float64Array(count); let sum = 0; for (let c = 0; c < count; c++) { sum += curveLength(part, c); ends[c] = sum; }
    const [A, B, T] = [new Int32Array(ctx.n), new Int32Array(ctx.n), new Float64Array(ctx.n)]; const miss = new Uint8Array(ctx.n);
    for (let i = 0; i < ctx.n; i++) {
      let c; let x;
      if (index) { c = index[i]; if (c < 0 || c >= count) { miss[i] = 1; continue; } const l = curveLength(part, c); x = byLength ? at[i] : at[i] * l; x = Math.max(0, Math.min(l, x)); } else { x = Math.max(0, Math.min(sum, byLength ? at[i] : at[i] * sum)); [c] = atLength(ends, x); x -= c ? ends[c - 1] : 0; }
      [[A[i], B[i], T[i]]] = along(part, c, [x]);
    }
    const own = drawnColumn(part, attrOf('POINT', type, evaluate(value, ctxOf(part, 'POINT')))); const read = (a, norm) => { const d = between(a, A, B, T); const w = WIDTH[a.type]; for (let i = 0; i < ctx.n; i++) { if (miss[i]) for (let k = 0; k < w; k++) d[i * w + k] = 0; else if (norm) d.set(unit(pointAt(d, i)), i * 3); } return d; };
    const v = (data) => attrOf('POINT', 'VECTOR', data); return [read(own), read(v(drawnPoints(part))), read(v(drawnTangents(part)), true), read(v(drawnNormals(part)), true)];
  });
  return { Value: out[0], Position: out[1], Tangent: out[2], Normal: out[3] };
}

function pointsToCurves(n) {
  const [group, weight] = [n.f('Curve Group ID'), n.f('Weight')]; return { Curves: deep(n.geo('Points'), (set) => threaded(set, group, weight)) };
}
function threaded(set, group, weight) {
  const part = set.points; if (!part?.n) return { name: set.name }; const ctx = ctxOf(part, 'POINT'); const [g, w] = [evaluate(group, ctx), evaluate(weight, ctx)];
  const order = Int32Array.from(Array.from({ length: part.n }, (_, i) => i).sort((a, b) => g[a] - g[b] || w[a] - w[b] || a - b)); const sizes = []; order.forEach((i, k) => { if (k && g[order[k - 1]] === g[i]) sizes[sizes.length - 1]++; else sizes.push(1); });
  const attrs = carry(part.attrs, { POINT: order }); const { data } = attrs.get('position'); attrs.delete('position'); attrs.set('curve_type', attrOf('CURVE', 'INT', new Int32Array(sizes.length).fill(POLY), 'INT8'));
  return setOf(curvesPart(startsOf(sizes), data, { attrs, materials: part.materials }), set.name);
}

/** The turn that brings one direction to another the short way. */
const turnTo = (a, b) => { const [u, v] = [unit(a), unit(b)]; if (!len(u) || !len(v)) return [1, 0, 0, 0]; const d = dot(u, v); if (d > 1 - 1e-12) return [1, 0, 0, 0]; const axis = cross(u, v); return quatOfAxis(len(axis) > 1e-9 ? axis : Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 1, 0]), Math.acos(Math.max(-1, d))); };
function interpolate(n) {
  const guides = n.geo('Guide Curves').curves; const src = n.geo('Points'); const seeds = src.points ?? (src.mesh ? pointsPart(src.mesh.topo.nv, new Map([...src.mesh.attrs].filter(([, a]) => a.domain === 'POINT')), src.mesh.materials) : null);
  const [h1, h2] = [hidden(n, 'Closest Index', 'INT'), hidden(n, 'Closest Weight', 'VALUE')]; const out = (set) => ({ Curves: set, 'Closest Index': h1.field, 'Closest Weight': h2.field });
  if (!guides || !curveCount(guides) || !seeds?.n) return out(emptySet());
  const cx = ctxOf(guides, 'CURVE'); const px = ctxOf(src.points ? seeds : src.mesh, 'POINT'); const up = evaluate(n.f('Guide Up'), cx); const gid = evaluate(n.f('Guide Group ID'), cx); const pu = evaluate(n.f('Point Up'), px); const pid = evaluate(n.f('Point Group ID'), px); const most = Math.max(1, n.s('Max Neighbors'));
  const gp = positions(guides); const at = positions(seeds); const count = curveCount(guides); const byGroup = new Map(); for (let c = 0; c < count; c++) { if (!byGroup.has(gid[c])) byGroup.set(gid[c], []); byGroup.get(gid[c]).push(c); }
  const near = []; const sizes = new Int32Array(seeds.n);
  for (let i = 0; i < seeds.n; i++) {
    const p = pointAt(at, i); const l = (byGroup.get(pid[i]) ?? []).map((c) => [len(sub(pointAt(gp, guides.start[c]), p)), c]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let used = l.slice(0, most); if (!used.length) { near.push([]); continue; }
    if (used[0][0] <= 1e-30) used = [[1, used[0][1], 1]]; else { const far = l.length > most ? l[most][0] : Infinity; used = used.map(([d, c]) => [d, c, Math.max(0, 1 / d - 1 / far)]); let sum = used.reduce((s, x) => s + x[2], 0); if (!sum) { used = used.map(([d, c]) => [d, c, 1]); sum = used.length; } used = used.map(([d, c, w]) => [d, c, w / sum]); }
    near.push(used); sizes[i] = Math.max(1, Math.round(used.reduce((s, [, c, w]) => s + w * (guides.start[c + 1] - guides.start[c]), 0)));
  }
  const start = startsOf(Array.from(sizes)); const total = start[seeds.n]; const position = new Float64Array(total * 3);
  // Where each new point falls on each guide, by share of its length.
  const lengths = Array.from({ length: count }, (_, c) => { const l = new Float64Array(guides.start[c + 1] - guides.start[c]); for (let i = 1; i < l.length; i++) l[i] = l[i - 1] + len(sub(pointAt(gp, guides.start[c] + i), pointAt(gp, guides.start[c] + i - 1))); return l; });
  const spots = (c, m) => { const l = lengths[c]; const a = guides.start[c]; if (l.length === m) return Array.from({ length: m }, (_, i) => [a + i, a + i, 0]); const end = l[l.length - 1]; return Array.from({ length: m }, (_, i) => { const x = m > 1 ? (end * i) / (m - 1) : 0; if (l.length === 1) return [a, a, 0]; const [k, t] = atLength(l.subarray(1), x); return [a + k, a + k + 1, t]; }); };
  const cols = [...guides.attrs].filter(([k, a]) => a.domain === 'POINT' && k !== 'position' && !CURVE_ONLY.has(k)).map(([k, a]) => { const m = mixing(a); return { k, a, m, out: new Float64Array(total * m.w) }; });
  const curveCols = [...guides.attrs].filter(([k, a]) => a.domain === 'CURVE' && !CURVE_ONLY.has(k) && k !== 'material_index' && !seeds.attrs.has(k)).map(([k, a]) => { const m = mixing(a); return { k, a, m, out: new Float64Array(seeds.n * m.w) }; });
  for (let i = 0; i < seeds.n; i++) {
    const root = pointAt(at, i); const m = sizes[i];
    for (const [, c, w] of near[i]) {
      const q = turnTo(pointAt(up, c), pointAt(pu, i)); const first = pointAt(gp, guides.start[c]);
      spots(c, m).forEach(([a, b, t], k) => { const d = quatTurn(q, sub(lerp3(pointAt(gp, a), pointAt(gp, b), t), first)); for (let e = 0; e < 3; e++) position[(start[i] + k) * 3 + e] += d[e] * w; for (const x of cols) for (let e = 0; e < x.m.w; e++) x.out[(start[i] + k) * x.m.w + e] += w * (x.m.data[a * x.m.w + e] * (1 - t) + x.m.data[b * x.m.w + e] * t); });
      for (const x of curveCols) for (let e = 0; e < x.m.w; e++) x.out[i * x.m.w + e] += w * x.m.data[c * x.m.w + e];
    }
    for (let k = 0; k < m; k++) for (let e = 0; e < 3; e++) position[(start[i] + k) * 3 + e] += root[e];
  }
  const attrs = new Map(cols.map((x) => [x.k, { ...x.a, data: x.m.back(x.out) }])); for (const x of curveCols) attrs.set(x.k, { ...x.a, data: x.m.back(x.out) });
  for (const [k, a] of seeds.attrs) if (!['position', 'radius', 'id'].includes(k) && !attrs.has(k)) attrs.set(k, { ...a, domain: 'CURVE' });
  attrs.set(h1.id, attrOf('CURVE', 'INT', Int32Array.from(near, (l) => l[0]?.[1] ?? 0))); attrs.set(h2.id, attrOf('CURVE', 'VALUE', Float64Array.from(near, (l) => l[0]?.[2] ?? 0)));
  const curves = curvesPart(start, position, { attrs, materials: guides.materials });
  return out(setOf(pickCurves(curves, Int32Array.from(sizes.keys()).filter((i) => sizes[i])), n.geo('Guide Curves').name));
}

/** Curves that grow on a mesh follow it from where it was at rest (its `rest_position`) to where it is now. */
function deformOnSurface(n) {
  const set = n.geo('Curves'); const own = n.run.object; const id = own?.data?.surface; const { curves } = set;
  if (!curves) return { Curves: set };
  const host = id && (n.run.doc?.objects ?? []).find((o) => o.id === id); if (!host) { n.warn('These curves have no surface to follow'); return { Curves: set }; }
  const mesh = n.run.ctx.setOfObject?.(host)?.mesh; const name = own.data.surfaceUVMap || 'UVMap'; const uv = mesh?.attrs.get(name); const rest = mesh?.attrs.get('rest_position'); const spot = curves.attrs.get('surface_uv_coordinate');
  if (!uv) { n.warn(`The surface has no UV map "${name}"`); return { Curves: set }; } if (!rest) { n.warn('The surface needs a "rest_position" attribute'); return { Curves: set }; } if (!spot) { n.warn('The curves are not attached: they have no "surface_uv_coordinate"'); return { Curves: set }; }
  const uvs = uv.domain === 'CORNER' ? uv.data : gather(uv.data, 3, mesh.topo.cornerVert); const find = uvFinder(mesh, uvs); const now = positions(mesh); const world = n.run.ctx.world; const toOwn = world ? matInv(world(own)) : null; const toWorld = world?.(host);
  const at = (p, v) => { const q = pointAt(p, v); return toOwn ? matPoint(toOwn, matPoint(toWorld, q)) : q; };
  const frame = (p, c, w) => { const [a, b, d] = c.map((k) => at(p, mesh.topo.cornerVert[k])); const z = unit(cross(sub(b, a), sub(d, a))); const x = unit(sub(b, a)); return { o: [0, 1, 2].map((k) => a[k] * w[0] + b[k] * w[1] + d[k] * w[2]), q: quatOfMat3([...x, ...cross(z, x), ...z]) }; };
  const p = Float64Array.from(positions(curves)); let lost = 0; const moved = {}; for (const k of ['handle_left', 'handle_right']) if (curves.attrs.has(k)) moved[k] = Float64Array.from(curves.attrs.get(k).data);
  for (let c = 0; c < curveCount(curves); c++) {
    const hit = find([spot.data[c * 3], spot.data[c * 3 + 1]]); if (!hit) { lost++; continue; }
    const { corners } = hit; const [a, b] = [frame(rest.data, corners, hit.w), frame(now, corners, hit.w)]; const q = quatMul(b.q, [a.q[0], -a.q[1], -a.q[2], -a.q[3]]);
    for (const data of [p, ...Object.values(moved)]) for (let i = curves.start[c]; i < curves.start[c + 1]; i++) data.set(add(quatTurn(q, sub(pointAt(data, i), a.o)), b.o), i * 3);
  }
  if (lost) n.warn(`${lost} curves are attached to no place of the surface`, 'INFO');
  return { Curves: { ...set, curves: withAttrs(curves, [['position', attrOf('POINT', 'VECTOR', p)], ...Object.entries(moved).map(([k, data]) => [k, attrOf('POINT', 'VECTOR', data)])]) } };
}

export const curveNodes = {
  [`${G}CurveArc`]: arc, [`${G}CurvePrimitiveCircle`]: circleCurve, [`${G}CurvePrimitiveLine`]: lineCurve, [`${G}CurvePrimitiveQuadrilateral`]: quad, [`${G}CurvePrimitiveBezierSegment`]: bezierSegment, [`${G}CurveQuadraticBezier`]: quadratic, [`${G}CurveSpiral`]: spiral, [`${G}CurveStar`]: star,
  [`${G}CurveLength`]: (n) => { const c = n.geo('Curve').curves; let l = 0; if (c) for (let i = 0; i < curveCount(c); i++) l += curveLength(c, i); return { Length: l }; },
  [`${G}CurveSplineType`]: splineType, [`${G}CurveSetHandles`]: setHandles, [`${G}ResampleCurve`]: resample, [`${G}CurveToPoints`]: curveToPoints, [`${G}ReverseCurve`]: reverse, [`${G}SubdivideCurve`]: subdivide, [`${G}TrimCurve`]: trim, [`${G}FilletCurve`]: fillet,
  [`${G}CurveToMesh`]: curveToMesh, [`${G}FillCurve`]: fillCurve, [`${G}SampleCurve`]: sampleCurve, [`${G}PointsToCurves`]: pointsToCurves, [`${G}InterpolateCurves`]: interpolate, [`${G}DeformCurvesOnSurface`]: deformOnSurface,
  [`${G}SetCurveHandlePositions`]: moveHandles, [`${G}SetCurveNormal`]: setNormal,
  [`${G}SetCurveRadius`]: writer('Curve', 'Radius', 'radius', 'POINT', 'VALUE', { fresh: 1, fix: (x) => Math.max(0, x) }), [`${G}SetCurveTilt`]: writer('Curve', 'Tilt', 'tilt', 'POINT', 'VALUE'),
  [`${G}SetSplineCyclic`]: writer('Geometry', 'Cyclic', 'cyclic', 'CURVE', 'BOOLEAN'), [`${G}SetSplineResolution`]: writer('Geometry', 'Resolution', 'resolution', 'CURVE', 'INT', { fresh: 12, fix: (x) => Math.max(1, x) }),
};
export { boundsOf, bezierAt, none };
