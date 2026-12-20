// Nodes that give fields: what is round an element, sums and means over groups, values at other elements.
import { adapt, cornerFans, domainSize, faceNormals, hasDomain, normalDomain, pointAt, polyArea, positions, setOf, sharpEdges, sharpFaces, cached, meshNormals } from './geometry.js';
import { constant, ctxOf, evaluate, makeOp, onDomain, perElement, source } from './field.js';
import { ATTRIBUTE, EXISTS, ID, INDEX, INSTANCE, NORMAL, numberField, onOwn, pickAt, POSITION } from './inputs.js';
import { add, column, cross, dot, gather, len, matMul, matParts, readAt, scale, sub, WIDTH, IDENTITY } from './types.js';
import { curveCount, cyclicOf, curveType, controlFrames, controlToDrawn, curveLength, drawnLengths, NURBS, whole } from './curves.js';
import { typeOf } from './sockets.js';
import { cornerTris } from './spatial.js';

const G = 'GeometryNode';
const OWN = (type, kind, domain, make) => () => onOwn(type, kind, domain, make);
const keepOn = (part, key, make) => cached(part, key, make);

// ─────────────── corners, edges and faces round something
const next = (t, c) => { const f = t.cornerFace[c]; return c + 1 === t.faceStart[f + 1] ? t.faceStart[f] : c + 1; };
const prev = (t, c) => { const f = t.cornerFace[c]; return c === t.faceStart[f] ? t.faceStart[f + 1] - 1 : c - 1; };
const wrapIndex = (i, n) => ((i % n) + n) % n;
/** "The k-th of those round an element, by weight": lists(part, i) gives them, weights live on `domain`. */
function sorted(n, at, domain, kind, lists, names) {
  const [index, weight, order] = [n.f(at), n.f('Weights'), n.f('Sort Index')];
  const [a, b] = makeOp([index, order], ['INT', 'INT'], (ctx, [ids, sorts]) => {
    const out = [new Int32Array(ctx.n), new Int32Array(ctx.n)];
    if (ctx.part?.kind !== kind) return out;
    const round = lists(ctx.part); const size = round.start.length - 1;
    const w = weight.isConst ? null : evaluate(weight, ctxOf(ctx.part, domain));
    for (let i = 0; i < ctx.n; i++) {
      const e = ids[i]; if (e < 0 || e >= size) continue;
      const total = round.start[e + 1] - round.start[e]; out[1][i] = total; if (!total) continue;
      let items = round.items.subarray(round.start[e], round.start[e + 1]);
      if (w) items = Array.from(items).sort((x, y) => w[x] - w[y]);
      out[0][i] = items[wrapIndex(sorts[i], total)];
    }
    return out;
  });
  return { [names]: a, Total: b };
}
const spans = (start) => ({ start, items: Int32Array.from({ length: start[start.length - 1] }, (_, i) => i) });
/** A value looked up for each number an input gives: make(part) → [columns…, how many there are]. */
const lookup = (n, name, types, kind, make, sizeOf) => makeOp([n.f(name)], types, (ctx, [ids]) => {
  const out = types.map((t) => column(t, ctx.n)); if (ctx.part?.kind !== kind) return out;
  const size = sizeOf(ctx.part); const get = make(ctx.part);
  for (let i = 0; i < ctx.n; i++) if (ids[i] >= 0 && ids[i] < size) { const r = get(ids[i]); for (let k = 0; k < types.length; k++) out[k][i] = r[k]; }
  return out;
});

/** Pieces joined through `pairs`: a number per element, from 0 in order of first meeting. */
export function piecesOf(n, pairs) {
  const up = Int32Array.from({ length: n }, (_, i) => i); const find = (x) => { while (up[x] !== x) { up[x] = up[up[x]]; x = up[x]; } return x; };
  pairs((a, b) => { const [x, y] = [find(a), find(b)]; if (x !== y) up[Math.max(x, y)] = Math.min(x, y); });
  const ids = new Map(); const out = new Int32Array(n); for (let i = 0; i < n; i++) { const r = find(i); let k = ids.get(r); if (k === undefined) { k = ids.size; ids.set(r, k); } out[i] = k; }
  return { index: out, count: ids.size };
}
export const meshIslands = (mesh) => keepOn(mesh, 'islands', () => piecesOf(mesh.topo.nv, (join) => { const e = mesh.topo.edges; for (let i = 0; i < e.length; i += 2) join(e[i], e[i + 1]); }));

function shortestPaths(n) {
  const [end, cost] = [n.f('End Vertex'), n.f('Edge Cost')];
  const [Next, Total] = makeOp([], ['INT', 'VALUE'], (ctx) => {
    const part = ctx.part; if (part?.kind !== 'mesh') return [null, null];
    const r = keepOn(part, `paths_${opKey(end)}_${opKey(cost)}`, () => {
      const ends = evaluate(end, ctxOf(part, 'POINT')); const costs = evaluate(cost, ctxOf(part, 'EDGE')); const t = part.topo; const { start, items } = t.vertEdges;
      const far = new Float64Array(t.nv).fill(Infinity); const to = Int32Array.from({ length: t.nv }, (_, i) => i); const done = new Uint8Array(t.nv);
      const heap = []; const less = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
      const push = (x) => { let i = heap.push(x) - 1; while (i) { const q = (i - 1) >> 1; if (!less(heap[i], heap[q])) break; [heap[i], heap[q]] = [heap[q], heap[i]]; i = q; } };
      const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let m = i; for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && less(heap[k], heap[m])) m = k; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
      for (let v = 0; v < t.nv; v++) if (ends[v]) { far[v] = 0; push([0, v]); }
      while (heap.length) { const [c, v] = pop(); if (done[v]) continue; done[v] = 1; for (let k = start[v]; k < start[v + 1]; k++) { const e = items[k]; const o = t.edges[e * 2] === v ? t.edges[e * 2 + 1] : t.edges[e * 2]; if (done[o]) continue; const x = c + Math.max(0, costs[e]); if (x < far[o]) { far[o] = x; to[o] = v; push([x, o]); } } }
      return [to, far.map((x) => (x === Infinity ? 0 : x))];
    });
    return [ctx.domain === 'POINT' ? r[0] : ctx.adapt('INT', r[0], 'POINT'), ctx.domain === 'POINT' ? r[1] : ctx.adapt('VALUE', r[1], 'POINT')];
  });
  return { 'Next Vertex Index': Next, 'Total Cost': Total };
}
let serial = 0; const keys = new WeakMap();
/** A name for a field, the same for the same one. */
export const opKey = (f) => { if (f.isConst) return `c${f.type}${f.value}`; let k = keys.get(f.op); if (!k) { k = ++serial; keys.set(f.op, k); } return `${k}.${f.out}`; };

// ─────────────── groups
const groupsOf = (ids) => { const map = new Map(); const at = new Int32Array(ids.length); for (let i = 0; i < ids.length; i++) { let g = map.get(ids[i]); if (g === undefined) { g = map.size; map.set(ids[i], g); } at[i] = g; } return { at, count: map.size }; };
/** Worked out over a whole domain, whichever one it is asked from. */
function overDomain(n, types, inputs, fn) {
  const domain = n.p.domain ?? 'POINT';
  const made = makeOp([], types, (ctx) => {
    if (!ctx.part || !hasDomain(ctx.part, domain)) return types.map(() => null);
    const c = ctxOf(ctx.part, domain); const own = c.kept.get(made[0].op) ?? fn(c.n, ...inputs.map((f) => evaluate(f, c)));
    if (ctx !== c) c.kept.set(made[0].op, own);
    return ctx.domain === domain ? own : own.map((d, i) => adapt(ctx.part, d, types[i], domain, ctx.domain));
  });
  return made;
}
const medianOf = (list) => { const s = list.sort((a, b) => a - b); const h = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
function perGroup(n, names, make) {
  const type = typeOf(n.p.data_type); const w = WIDTH[type];
  const made = overDomain(n, names.map(() => type), [n.f('Value'), n.f('Group ID')], (size, data, ids) => {
    const { at, count } = groupsOf(ids); const results = names.map(() => column(type, count));
    const lists = Array.from({ length: count }, () => []); for (let i = 0; i < size; i++) lists[at[i]].push(i);
    lists.forEach((list, g) => { for (let k = 0; k < w; k++) { const r = make(list.map((i) => data[i * w + k])); r.forEach((x, o) => { results[o][g * w + k] = x; }); } });
    return results.map((r) => gather(r, w, at));
  });
  return Object.fromEntries(names.map((x, i) => [x, made[i]]));
}
const low = (l) => { let m = l[0]; for (const x of l) if (x < m) m = x; return m; }; const high = (l) => { let m = l[0]; for (const x of l) if (x > m) m = x; return m; };
export const meanOf = (l) => { let s = 0; for (const x of l) s += x; return l.length ? s / l.length : 0; };
export const varianceOf = (l) => { if (l.length < 2) return 0; const m = meanOf(l); let s = 0; for (const x of l) s += (x - m) ** 2; return s / l.length; };

// ─────────────── neighbours for smoothing
/** Neighbour lists of a domain, or null when it has none. */
function neighboursOf(part, domain) {
  return keepOn(part, `near_${domain}`, () => {
    if (part.kind === 'curves') { if (domain !== 'POINT') return null; const cyc = cyclicOf(part); const lists = []; for (let c = 0; c < curveCount(part); c++) for (let i = part.start[c]; i < part.start[c + 1]; i++) { const l = []; const [a, b] = [part.start[c], part.start[c + 1]]; if (i > a) l.push(i - 1); if (i < b - 1) l.push(i + 1); if (cyc[c]) { if (i === a) l.push(b - 1); if (i === b - 1) l.push(a); } lists.push(l); } return lists; }
    if (part.kind !== 'mesh') return null;
    const t = part.topo;
    if (domain === 'POINT') { const { start, items } = t.vertEdges; return Array.from({ length: t.nv }, (_, v) => Array.from(items.subarray(start[v], start[v + 1]), (e) => (t.edges[e * 2] === v ? t.edges[e * 2 + 1] : t.edges[e * 2]))); }
    if (domain === 'EDGE') { const { start, items } = t.vertEdges; return Array.from({ length: t.ne }, (_, e) => [t.edges[e * 2], t.edges[e * 2 + 1]].flatMap((v) => Array.from(items.subarray(start[v], start[v + 1])).filter((x) => x !== e))); }
    if (domain === 'FACE') { const { start, items } = t.edgeCorners; return Array.from({ length: t.nf }, (_, f) => { const l = []; for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) { const e = t.cornerEdge[c]; for (let k = start[e]; k < start[e + 1]; k++) { const g = t.cornerFace[items[k]]; if (g !== f) l.push(g); } } return l; }); }
    return null;
  });
}
function blur(n) {
  const type = typeOf(n.p.data_type); const w = WIDTH[type]; const turns = Math.max(0, n.s('Iterations'));
  return { Value: makeOp([n.f('Value'), n.f('Weight')], [type], (ctx, [data, weight]) => {
    const near = ctx.part && turns ? neighboursOf(ctx.part, ctx.domain) : null; if (!near) return [data];
    let from = data;
    for (let r = 0; r < turns; r++) {
      const to = column(type, ctx.n);
      for (let i = 0; i < ctx.n; i++) { const l = near[i]; const k = weight[i]; const total = 1 + k * l.length; for (let q = 0; q < w; q++) { let s = from[i * w + q]; for (const j of l) s += from[j * w + q] * k; s = total > 0 ? s / total : 0; to[i * w + q] = type === 'INT' ? Math.round(s) : s; } }
      from = to;
    }
    return [from];
  })[0] };
}

// ─────────────── measures of a mesh
const edgeVerts = (n) => { const t = (k) => source('INT', (c) => { const m = c.part; if (m?.kind !== 'mesh' || c.domain !== 'EDGE') return new Int32Array(c.n); return keepOn(m, `ev${k}`, () => Int32Array.from({ length: m.topo.ne }, (_, e) => m.topo.edges[e * 2 + k])); }); const at = (k) => onOwn('VECTOR', 'mesh', 'EDGE', (m) => gather(positions(m), 3, Int32Array.from({ length: m.topo.ne }, (_, e) => m.topo.edges[e * 2 + k]))); void n; return { 'Vertex Index 1': t(0), 'Vertex Index 2': t(1), 'Position 1': at(0), 'Position 2': at(1) }; };
/** For the edge that begins at a corner: the other vertex of the triangle it is a side of, when the face is cut in triangles. */
function thirdOf(m) {
  const t = m.topo; const { tris } = cornerTris(m); const third = new Int32Array(t.nc).fill(-1);
  const next = new Int32Array(t.nc); for (let f = 0; f < t.nf; f++) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) next[c] = c + 1 < t.faceStart[f + 1] ? c + 1 : t.faceStart[f];
  for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { const [a, b, c] = [tris[i + k], tris[i + ((k + 1) % 3)], tris[i + ((k + 2) % 3)]]; if (next[a] === b) third[a] = c; else if (next[b] === a) third[b] = c; }
  return (c) => t.cornerVert[third[c] < 0 ? next[next[c]] : third[c]];
}
const edgeAngles = (signed) => onOwn('VALUE', 'mesh', 'EDGE', (m) => {
  const t = m.topo; const { start, items } = t.edgeCorners; const fn = faceNormals(m); const p = positions(m); const out = new Float64Array(t.ne); const across = signed ? thirdOf(m) : null;
  for (let e = 0; e < t.ne; e++) {
    if (start[e + 1] - start[e] !== 2) continue;
    const [a, b] = [t.cornerFace[items[start[e]]], t.cornerFace[items[start[e] + 1]]]; const [x, y] = [pointAt(fn, a), pointAt(fn, b)];
    const angle = 2 * Math.atan2(len(sub(x, y)), len(add(x, y)));
    if (!signed) { out[e] = angle; continue; }
    // Outwards or inwards: is the second face above the first? Told by the triangle of it that has the edge.
    out[e] = dot(sub(pointAt(p, across(items[start[e] + 1])), scale(add(pointAt(p, t.edges[e * 2]), pointAt(p, t.edges[e * 2 + 1])), 0.5)), x) > 0 ? -angle : angle;
  }
  return out;
});
const planar = (n) => { const limit = n.f('Threshold'); return { Planar: onOwn('BOOLEAN', 'mesh', 'FACE', (m) => { const t = m.topo; const p = positions(m); const fn = faceNormals(m); const lim = evaluate(limit, ctxOf(m, 'FACE')); const out = new Uint8Array(t.nf); for (let f = 0; f < t.nf; f++) { if (t.faceStart[f + 1] - t.faceStart[f] <= 3) { out[f] = 1; continue; } const no = pointAt(fn, f); let [lo, hi] = [Infinity, -Infinity]; for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) { const d = dot(no, pointAt(p, t.cornerVert[c])); lo = Math.min(lo, d); hi = Math.max(hi, d); } out[f] = hi - lo < lim[f] / 2 ? 1 : 0; } return out; }) }; };

const along = (n) => { void n; const want = (what) => onOwn(what === 'Index' ? 'INT' : 'VALUE', 'curves', 'POINT', (part) => {
  const out = what === 'Index' ? new Int32Array(domainSize(part, 'POINT')) : new Float64Array(domainSize(part, 'POINT')); const lengths = drawnLengths(part); const map = controlToDrawn(part); const type = curveType(part); const cyc = cyclicOf(part); const p = positions(part);
  for (let c = 0; c < curveCount(part); c++) {
    const [a, b] = [part.start[c], part.start[c + 1]]; const base = map[a]; let run = 0; const own = new Float64Array(b - a); let total = curveLength(part, c);
    if (type[c] === NURBS) { for (let i = a + 1; i < b; i++) { run += len(sub(pointAt(p, i), pointAt(p, i - 1))); own[i - a] = run; } total = run + (cyc[c] ? len(sub(pointAt(p, a), pointAt(p, b - 1))) : 0); } else for (let i = a + 1; i < b; i++) own[i - a] = lengths[c][map[i] - base - 1] ?? 0;
    for (let i = a; i < b; i++) out[i] = what === 'Index' ? i - a : what === 'Length' ? own[i - a] : total > 0 ? own[i - a] / total : b - a > 1 ? (i - a) / (b - a - 1) : 0;
  }
  return out;
}); const onCurves = (what) => source(what === 'Index' ? 'INT' : 'VALUE', (ctx) => {
  if (ctx.part?.kind !== 'curves') return null;
  if (ctx.domain === 'POINT') return evaluate(points[what], ctx);
  const n = curveCount(ctx.part); if (what === 'Index') return new Int32Array(n);
  // Asked of whole curves: how far into all of them together each begins.
  const out = new Float64Array(n); let s = 0; for (let c = 0; c < n; c++) { out[c] = s; s += curveLength(ctx.part, c); }
  if (what === 'Factor' && s > 0) for (let c = 0; c < n; c++) out[c] /= s; else if (what === 'Factor' && n > 1) for (let c = 0; c < n; c++) out[c] = c / (n - 1);
  return out;
}); const points = { Factor: want('Factor'), Length: want('Length'), Index: want('Index') }; return { Factor: onCurves('Factor'), Length: onCurves('Length'), Index: onCurves('Index') }; };

const statistic = (n) => {
  const type = typeOf(n.p.data_type); const w = WIDTH[type]; const set = n.geo('Geometry'); const domain = n.p.domain;
  const [value, pick] = [n.f('Attribute'), n.f('Selection')]; const lists = Array.from({ length: w }, () => []);
  for (const kind of ['mesh', 'points', 'curves', 'instances']) { const part = set[kind]; if (!part || !hasDomain(part, domain)) continue; const ctx = ctxOf(part, domain); const [v, s] = [evaluate(value, ctx), evaluate(pick, ctx)]; for (let i = 0; i < ctx.n; i++) if (s[i]) for (let k = 0; k < w; k++) lists[k].push(v[i * w + k]); }
  const each = (fn) => { const r = lists.map((l) => (l.length ? fn(l) : 0)); return constant(type, w === 1 ? r[0] : r); };
  return { Mean: each(meanOf), Median: each((l) => medianOf([...l])), Sum: each((l) => l.reduce((a, b) => a + b, 0)), Min: each(low), Max: each(high), Range: each((l) => high(l) - low(l)), 'Standard Deviation': each((l) => Math.sqrt(varianceOf(l))), Variance: each(varianceOf) };
};

const nearestIndex = (n) => {
  const [at, group] = [n.f('Position'), n.f('Group ID')];
  const [Index, Has] = makeOp([at, group], ['INT', 'BOOLEAN'], (ctx, [p, g]) => {
    const out = [new Int32Array(ctx.n), new Uint8Array(ctx.n)]; if (!ctx.part) return out;
    const { at: own, count } = groupsOf(g); const lists = Array.from({ length: count }, () => []); for (let i = 0; i < ctx.n; i++) lists[own[i]].push(i);
    for (const list of lists) {
      if (list.length < 2) { out[0][list[0]] = list[0]; continue; }
      const tree = pointTree(gather(p, 3, Int32Array.from(list)));
      list.forEach((i, k) => { const r = tree.nearest(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], Infinity, 1, (j) => j !== k); out[0][i] = r.length ? list[r[0].i] : i; out[1][i] = r.length ? 1 : 0; });
    }
    return out;
  });
  return { Index, 'Has Neighbor': Has };
};
import { pointTree } from '../trimesh.js';

const accumulate = (n) => {
  const type = typeOf(n.p.data_type); const w = WIDTH[type]; const matrix = type === 'MATRIX';
  const plus = matrix ? matMul : w === 1 ? (a, b) => (type === 'INT' ? (a + b) | 0 : a + b) : add; const zero = matrix ? IDENTITY : w === 1 ? 0 : [0, 0, 0];
  const [Leading, Trailing, Total] = overDomain(n, [type, type, type], [n.f('Value'), n.f('Group ID')], (size, data, ids) => {
    const { at, count } = groupsOf(ids); const run = Array(count).fill(zero); const out = [column(type, size), column(type, size), column(type, size)];
    const put = (o, i, v) => { if (w === 1) out[o][i] = v; else out[o].set(v, i * w); };
    for (let i = 0; i < size; i++) { put(1, i, run[at[i]]); run[at[i]] = plus(run[at[i]], readAt(data, w, i)); put(0, i, run[at[i]]); }
    for (let i = 0; i < size; i++) put(2, i, run[at[i]]);
    return out;
  });
  return { Leading, Trailing, Total };
};

const DOMAINS_OF = { MESH: 'mesh', POINTCLOUD: 'points', CURVE: 'curves', INSTANCES: 'instances', GREASEPENCIL: 'gp' };
const size = (n) => {
  const part = n.geo('Geometry')[DOMAINS_OF[n.p.component]]; const of = (d) => constant('INT', part ? domainSize(part, d) ?? 0 : 0);
  return { 'Point Count': of('POINT'), 'Edge Count': of('EDGE'), 'Face Count': of('FACE'), 'Face Corner Count': of('CORNER'), 'Spline Count': of('CURVE'), 'Instance Count': of('INSTANCE'), 'Layer Count': of('LAYER') };
};

export const fieldNodes = {
  [`${G}InputPosition`]: () => ({ Position: POSITION }), [`${G}InputIndex`]: () => ({ Index: INDEX }), [`${G}InputID`]: () => ({ ID }),
  [`${G}InputNormal`]: (n) => ({ Normal: n.p.legacy_corner_normals ? FORMER_NORMAL : NORMAL, 'True Normal': source('VECTOR', (ctx) => { const m = ctx.part; if (m?.kind !== 'mesh') return evaluate(NORMAL, ctx); if (ctx.domain === 'CORNER') return adapt(m, faceNormals(m), 'VECTOR', 'FACE', 'CORNER'); return evaluate(TRUE_NORMAL, ctx); }) }),
  [`${G}InputNamedAttribute`]: (n) => { const name = n.s('Name'); const type = typeOf(n.p.data_type); if (!name) return { Attribute: constant(type, WIDTH[type] === 1 ? 0 : type === 'ROTATION' ? [1, 0, 0, 0] : type === 'MATRIX' ? IDENTITY : new Array(WIDTH[type]).fill(0)), Exists: constant('BOOLEAN', 0) }; return { Attribute: ATTRIBUTE(name, type), Exists: EXISTS(name) }; },
  [`${G}InputRadius`]: () => ({ Radius: source('VALUE', (ctx) => { const a = ctx.part?.attrs.get('radius'); if (a) return ctx.adapt('VALUE', a.data, a.domain); return new Float64Array(ctx.n).fill(ctx.part?.kind === 'instances' || ctx.part?.kind === 'mesh' ? 0 : ctx.part?.kind === 'curves' ? 0.01 : 1); }) }),
  [`${G}InputMaterialIndex`]: () => ({ 'Material Index': source('INT', (ctx) => { const a = ctx.part?.attrs.get('material_index'); return a ? (a.domain === ctx.domain ? a.data : ctx.adapt('INT', a.data, a.domain)) : null; }) }),
  [`${G}InputShadeSmooth`]: () => ({ Smooth: onOwn('BOOLEAN', 'mesh', 'FACE', (m) => { const s = sharpFaces(m); const out = new Uint8Array(m.topo.nf).fill(1); if (s) for (let i = 0; i < out.length; i++) out[i] = s[i] ? 0 : 1; return out; }) }),
  [`${G}InputEdgeSmooth`]: () => ({ Smooth: onOwn('BOOLEAN', 'mesh', 'EDGE', (m) => { const s = sharpEdges(m); const out = new Uint8Array(m.topo.ne).fill(1); if (s) for (let i = 0; i < out.length; i++) out[i] = s[i] ? 0 : 1; return out; }) }),
  // ─────────────── mesh
  [`${G}InputMeshEdgeAngle`]: () => ({ 'Unsigned Angle': edgeAngles(false), 'Signed Angle': edgeAngles(true) }),
  [`${G}InputMeshEdgeNeighbors`]: () => ({ 'Face Count': onOwn('INT', 'mesh', 'EDGE', (m) => { const { start } = m.topo.edgeCorners; return Int32Array.from({ length: m.topo.ne }, (_, e) => start[e + 1] - start[e]); }) }),
  [`${G}InputMeshEdgeVertices`]: edgeVerts,
  [`${G}InputMeshFaceArea`]: () => ({ Area: onOwn('VALUE', 'mesh', 'FACE', (m) => Float64Array.from({ length: m.topo.nf }, (_, f) => len(polyArea(positions(m), m.topo.cornerVert, m.topo.faceStart[f], m.topo.faceStart[f + 1])) / 2)) }),
  [`${G}InputMeshFaceIsPlanar`]: planar,
  [`${G}InputMeshFaceNeighbors`]: () => ({ 'Vertex Count': onOwn('INT', 'mesh', 'FACE', (m) => Int32Array.from({ length: m.topo.nf }, (_, f) => m.topo.faceStart[f + 1] - m.topo.faceStart[f])), 'Face Count': onOwn('INT', 'mesh', 'FACE', (m) => { const t = m.topo; const { start } = t.edgeCorners; return Int32Array.from({ length: t.nf }, (_, f) => { let s = 0; for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) s += start[t.cornerEdge[c] + 1] - start[t.cornerEdge[c]] - 1; return s; }); }) }),
  [`${G}InputMeshVertexNeighbors`]: () => ({ 'Vertex Count': onOwn('INT', 'mesh', 'POINT', (m) => { const { start } = m.topo.vertEdges; return Int32Array.from({ length: m.topo.nv }, (_, v) => start[v + 1] - start[v]); }), 'Face Count': onOwn('INT', 'mesh', 'POINT', (m) => { const { start } = m.topo.vertCorners; return Int32Array.from({ length: m.topo.nv }, (_, v) => start[v + 1] - start[v]); }) }),
  [`${G}InputMeshIsland`]: () => ({ 'Island Index': onOwn('INT', 'mesh', 'POINT', (m) => meshIslands(m).index), 'Island Count': onOwn('INT', 'mesh', 'POINT', (m) => new Int32Array(m.topo.nv).fill(meshIslands(m).count)) }),
  [`${G}InputShortestEdgePaths`]: shortestPaths,
  [`${G}EdgePathsToSelection`]: (n) => { const [a, b] = [n.f('Start Vertices'), n.f('Next Vertex Index')]; return { Selection: onOwn('BOOLEAN', 'mesh', 'EDGE', (m) => { const t = m.topo; const c = ctxOf(m, 'POINT'); const [starts, to] = [evaluate(a, c), evaluate(b, c)]; const on = new Uint8Array(t.nv); for (let v = 0; v < t.nv; v++) { if (!starts[v]) continue; let x = v; while (!on[x]) { on[x] = 1; const y = to[x]; if (y < 0 || y >= t.nv || y === x) break; x = y; } } return Uint8Array.from({ length: t.ne }, (_, e) => { const [p, q] = [t.edges[e * 2], t.edges[e * 2 + 1]]; return (on[p] && to[p] === q) || (on[q] && to[q] === p) ? 1 : 0; }); }) }; },
  [`${G}EdgesToFaceGroups`]: (n) => { const wall = n.f('Boundary Edges'); return { 'Face Group ID': onOwn('INT', 'mesh', 'FACE', (m) => { const t = m.topo; const w = evaluate(wall, ctxOf(m, 'EDGE')); const { start, items } = t.edgeCorners; return piecesOf(t.nf, (join) => { for (let e = 0; e < t.ne; e++) if (!w[e]) for (let k = start[e] + 1; k < start[e + 1]; k++) join(t.cornerFace[items[start[e]]], t.cornerFace[items[k]]); }).index; }) }; },
  [`${G}MeshFaceSetBoundaries`]: (n) => { const ids = n.f('Face Group ID'); return { 'Boundary Edges': onOwn('BOOLEAN', 'mesh', 'EDGE', (m) => { const t = m.topo; const g = evaluate(ids, ctxOf(m, 'FACE')); const { start, items } = t.edgeCorners; return Uint8Array.from({ length: t.ne }, (_, e) => { for (let k = start[e] + 1; k < start[e + 1]; k++) if (g[t.cornerFace[items[k]]] !== g[t.cornerFace[items[start[e]]]]) return 1; return 0; }); }) }; },
  [`${G}CornersOfEdge`]: (n) => sorted(n, 'Edge Index', 'CORNER', 'mesh', (m) => m.topo.edgeCorners, 'Corner Index'),
  [`${G}CornersOfFace`]: (n) => sorted(n, 'Face Index', 'CORNER', 'mesh', (m) => spans(m.topo.faceStart), 'Corner Index'),
  [`${G}CornersOfVertex`]: (n) => sorted(n, 'Vertex Index', 'CORNER', 'mesh', (m) => m.topo.vertCorners, 'Corner Index'),
  [`${G}EdgesOfVertex`]: (n) => sorted(n, 'Vertex Index', 'EDGE', 'mesh', (m) => m.topo.vertEdges, 'Edge Index'),
  [`${G}EdgesOfCorner`]: (n) => { const [a, b] = lookup(n, 'Corner Index', ['INT', 'INT'], 'mesh', ({ topo: t }) => (c) => [t.cornerEdge[c], t.cornerEdge[prev(t, c)]], (m) => m.topo.nc); return { 'Next Edge Index': a, 'Previous Edge Index': b }; },
  [`${G}FaceOfCorner`]: (n) => { const [a, b] = lookup(n, 'Corner Index', ['INT', 'INT'], 'mesh', ({ topo: t }) => (c) => [t.cornerFace[c], c - t.faceStart[t.cornerFace[c]]], (m) => m.topo.nc); return { 'Face Index': a, 'Index in Face': b }; },
  [`${G}VertexOfCorner`]: (n) => ({ 'Vertex Index': lookup(n, 'Corner Index', ['INT'], 'mesh', ({ topo: t }) => (c) => [t.cornerVert[c]], (m) => m.topo.nc)[0] }),
  [`${G}OffsetCornerInFace`]: (n) => ({ 'Corner Index': makeOp([n.f('Corner Index'), n.f('Offset')], ['INT'], (ctx, [ids, by]) => { const out = new Int32Array(ctx.n); const t = ctx.part?.topo; if (!t) return [out]; for (let i = 0; i < ctx.n; i++) if (ids[i] >= 0 && ids[i] < t.nc) { const f = t.cornerFace[ids[i]]; const a = t.faceStart[f]; out[i] = a + wrapIndex(ids[i] - a + by[i], t.faceStart[f + 1] - a); } return [out]; })[0] }),
  // ─────────────── curves
  [`${G}SplineParameter`]: along,
  [`${G}SplineLength`]: () => ({ Length: onOwn('VALUE', 'curves', 'CURVE', (c) => Float64Array.from({ length: curveCount(c) }, (_, i) => curveLength(c, i))), 'Point Count': onOwn('INT', 'curves', 'CURVE', (c) => Int32Array.from({ length: curveCount(c) }, (_, i) => c.start[i + 1] - c.start[i])) }),
  [`${G}InputTangent`]: OWN('VECTOR', 'curves', 'POINT', (c) => controlFrames(c).t) && (() => ({ Tangent: onOwn('VECTOR', 'curves', 'POINT', (c) => controlFrames(c).t) })),
  [`${G}InputCurveTilt`]: () => ({ Tilt: numberField('tilt', 'VALUE', 0) }),
  [`${G}InputSplineCyclic`]: () => ({ Cyclic: numberField('cyclic', 'BOOLEAN', 0, 'curves') }),
  [`${G}InputSplineResolution`]: () => ({ Resolution: numberField('resolution', 'INT', 12, 'curves') }),
  [`${G}InputCurveHandlePositions`]: (n) => { const rel = n.f('Relative'); const side = (name) => makeOp([rel], ['VECTOR'], (ctx, [r]) => { if (ctx.part?.kind !== 'curves') return [null]; const a = ctx.part.attrs.get(name); const type = curveType(ctx.part); const p = positions(ctx.part); if (!a) return [null]; const own = new Float64Array(p.length); const c = ctx.domain === 'POINT' ? r : null; for (let k = 0; k < curveCount(ctx.part); k++) for (let i = ctx.part.start[k]; i < ctx.part.start[k + 1]; i++) for (let q = 0; q < 3; q++) own[i * 3 + q] = type[k] === 2 || true ? a.data[i * 3 + q] - (c?.[i] ? p[i * 3 + q] : 0) : 0; return [ctx.domain === 'POINT' ? own : ctx.adapt('VECTOR', own, 'POINT')]; })[0]; return { Left: side('handle_left'), Right: side('handle_right') }; },
  [`${G}CurveEndpointSelection`]: (n) => { const [a, b] = [n.f('Start Size'), n.f('End Size')]; return { Selection: onOwn('BOOLEAN', 'curves', 'POINT', (c) => { const x = ctxOf(c, 'CURVE'); const [s, e] = [evaluate(a, x), evaluate(b, x)]; const out = new Uint8Array(domainSize(c, 'POINT')); for (let k = 0; k < curveCount(c); k++) { const [i, j] = [c.start[k], c.start[k + 1]]; out.fill(1, i, Math.min(j, i + Math.max(0, s[k]))); out.fill(1, Math.max(i, j - Math.max(0, e[k])), j); } return out; }) }; },
  [`${G}CurveHandleTypeSelection`]: (n) => { const want = { FREE: 0, AUTO: 1, VECTOR: 2, ALIGN: 3 }[n.p.handle_type]; const sides = n.p.mode ?? ['LEFT', 'RIGHT']; return { Selection: onOwn('BOOLEAN', 'curves', 'POINT', (c) => { const type = curveType(c); const l = sides.includes('LEFT') ? whole(c, 'handle_type_left', 'POINT', 0) : null; const r = sides.includes('RIGHT') ? whole(c, 'handle_type_right', 'POINT', 0) : null; const out = new Uint8Array(domainSize(c, 'POINT')); for (let k = 0; k < curveCount(c); k++) if (type[k] === 2) for (let i = c.start[k]; i < c.start[k + 1]; i++) out[i] = (l && l[i] === want) || (r && r[i] === want) ? 1 : 0; return out; }) }; },
  [`${G}CurveOfPoint`]: (n) => { const [a, b] = lookup(n, 'Point Index', ['INT', 'INT'], 'curves', (c) => { const of = curveOfPoints(c); return (i) => [of[i], i - c.start[of[i]]]; }, (c) => domainSize(c, 'POINT')); return { 'Curve Index': a, 'Index in Curve': b }; },
  [`${G}PointsOfCurve`]: (n) => sorted(n, 'Curve Index', 'POINT', 'curves', (c) => spans(c.start), 'Point Index'),
  [`${G}OffsetPointInCurve`]: (n) => { const [a, b] = makeOp([n.f('Point Index'), n.f('Offset')], ['BOOLEAN', 'INT'], (ctx, [ids, by]) => { const out = [new Uint8Array(ctx.n), new Int32Array(ctx.n)]; const c = ctx.part; if (c?.kind !== 'curves') return out; const of = curveOfPoints(c); const cyc = cyclicOf(c); const total = domainSize(c, 'POINT'); for (let i = 0; i < ctx.n; i++) { const k = of[Math.max(0, Math.min(total - 1, ids[i]))]; const [s, e] = [c.start[k], c.start[k + 1]]; const to = ids[i] + by[i]; if (ids[i] < 0 || ids[i] >= total) continue; if (cyc[k]) { out[0][i] = 1; out[1][i] = s + wrapIndex(to - s, e - s); } else { out[0][i] = to >= s && to < e ? 1 : 0; out[1][i] = Math.max(0, Math.min(total - 1, to)); } } return out; }); return { 'Is Valid Offset': a, 'Point Index': b }; },
  // ─────────────── instances
  [`${G}InputInstanceRotation`]: () => ({ Rotation: source('ROTATION', (ctx) => (ctx.part?.kind === 'instances' ? perPart(ctx, 4, (m) => matParts(m).q) : null)) }),
  [`${G}InputInstanceScale`]: () => ({ Scale: source('VECTOR', (ctx) => (ctx.part?.kind === 'instances' ? perPart(ctx, 3, (m) => matParts(m).s) : null)) }),
  [`${G}InstanceTransform`]: () => ({ Transform: INSTANCE }),
  // ─────────────── over a domain
  [`${G}AccumulateField`]: accumulate, [`${G}BlurAttribute`]: blur, [`${G}AttributeStatistic`]: statistic, [`${G}AttributeDomainSize`]: size, [`${G}IndexOfNearest`]: nearestIndex,
  [`${G}FieldAtIndex`]: (n) => ({ Value: pickAt(n.f('Value'), n.f('Index'), n.p.domain) }),
  [`${G}FieldOnDomain`]: (n) => ({ Value: onDomain(n.f('Value'), n.p.domain) }),
  [`${G}FieldAverage`]: (n) => perGroup(n, ['Mean', 'Median'], (l) => [meanOf(l), medianOf(l)]),
  [`${G}FieldMinAndMax`]: (n) => perGroup(n, ['Min', 'Max'], (l) => [low(l), high(l)]),
  [`${G}FieldVariance`]: (n) => perGroup(n, ['Standard Deviation', 'Variance'], (l) => { const v = varianceOf(l); return [Math.sqrt(v), v]; }),
};
/** Face corners with the normals of their faces, as nodes of old files have them. */
const FORMER_NORMAL = source('VECTOR', (ctx) => (ctx.part?.kind === 'mesh' && ctx.domain === 'CORNER' ? adapt(ctx.part, meshNormals(ctx.part, 'FACE'), 'VECTOR', 'FACE', 'CORNER') : evaluate(NORMAL, ctx)));
FORMER_NORMAL.op.home = NORMAL.op.home;
const TRUE_NORMAL = source('VECTOR', (ctx) => { const m = ctx.part; const plain = keepOn(m, 'true', () => { const attrs = new Map([...m.attrs].filter(([k]) => k === 'position')); return { kind: 'mesh', topo: m.topo, attrs, materials: [], extra: null }; }); return ctx.domain === 'FACE' ? faceNormals(m) : evaluate(NORMAL, ctxOf(plain, ctx.domain)); });
export const curveOfPoints = (c) => keepOn(c, 'cop', () => { const out = new Int32Array(domainSize(c, 'POINT')); for (let k = 0; k < curveCount(c); k++) out.fill(k, c.start[k], c.start[k + 1]); return out; });
const perPart = (ctx, w, fn) => { const t = positions(ctx.part); const out = new Float64Array(ctx.n * w); for (let i = 0; i < ctx.n; i++) out.set(fn(t.subarray(i * 16, i * 16 + 16)), i * w); return out; };
export { cornerFans, cross, normalDomain, next, perElement, prev, setOf };
