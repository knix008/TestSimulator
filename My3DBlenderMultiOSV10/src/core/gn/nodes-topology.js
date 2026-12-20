// Nodes that rebuild the faces of a mesh, turn it into lines or work on groups of its elements.
import { attrOf, cached, curvesPart, faceNormals, fromAppMesh, joinParts, meshPart, mixing, pickIndex, pointAt, positions, range, setOf, startsOf, toAppMesh, Topo, vertNormals, withAttr, adapt, cornerNormals } from './geometry.js';
import { ctxOf, evaluate, makeOp, selected } from './field.js';
import { onOwn } from './inputs.js';
import { deepPart, hidden } from './each.js';
import { earClip2 } from './spatial.js';
import { realizeSet } from './realize.js';
import { add, column, cross, dot, gather, len, scale, sub, unit, WIDTH } from './types.js';
import { POLY, settleHandles } from './curves.js';
import { booleanMesh } from '../boolean.js';
import { unfold } from '../flatten.js';
import { packInto } from '../uvpack.js';

const G = 'GeometryNode';
/** Columns moved by the old number of each new element; an old number of -1 gives nothing. */
const moved = (attrs, maps, skip = null) => { const out = new Map(); for (const [name, a] of attrs) { const m = maps[a.domain]; if (m && !skip?.has(name)) out.set(name, { ...a, data: gather(a.data, WIDTH[a.type], m, a.type) }); } return out; };

// ─────────────── triangles
/** How much better the edge 1-3 is than 2-4 for a quad in the plane: below nothing, it is. */
function turnGain(a, b, c, d) {
  const area = (p, q, r) => (p[0] - q[0]) * (q[1] - r[1]) + (p[1] - q[1]) * (r[0] - q[0]); const L = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const [abc, acd] = [area(a, b, c), area(a, c, d)]; if ((abc >= 0) !== (acd >= 0) || Math.abs(abc) < 1e-12 || Math.abs(acd) < 1e-12) return Infinity;
  const [bcd, bda] = [Math.abs(area(b, c, d)), Math.abs(area(b, d, a))]; const [l12, l23, l34, l41, l13, l24] = [L(a, b), L(b, c), L(c, d), L(d, a), L(a, c), L(b, d)];
  return bcd / (l23 + l34 + l24) + bda / (l41 + l12 + l24) - (Math.abs(abc) / (l12 + l23 + l13) + Math.abs(acd) / (l34 + l41 + l13));
}
/** A plane's two axes for points that lie across `normal`. */
export function flatten(normal) {
  const l = Math.hypot(normal[0], normal[1]); if (l < 1e-12) return (p) => (normal[2] < 0 ? [-p[0], p[1]] : [p[0], p[1]]);
  const x = [normal[1] / l, -normal[0] / l, 0]; const y = cross(normal, x); return (p) => [dot(p, x), dot(p, y)];
}
/** Inner edges of a cut polygon turned while that makes better triangles. */
export function beautify(q, tris) {
  // Each side of each triangle: the point it starts at, the next side and the one on the other side of it.
  const N = tris.length * 3; const v = Int32Array.from(tris.flat()); const next = Int32Array.from({ length: N }, (_, i) => (i % 3 === 2 ? i - 2 : i + 1)); const twin = new Int32Array(N).fill(-1); const seen = new Map();
  for (let i = 0; i < N; i++) { const [a, b] = [v[i], v[next[i]]]; const k = Math.min(a, b) * q.length + Math.max(a, b); const o = seen.get(k); if (o === undefined) seen.set(k, i); else { twin[i] = o; twin[o] = i; } }
  const gain = (e) => { const f = twin[e]; const p = v[next[next[f]]]; const r = v[next[next[e]]]; return turnGain(q[r], q[v[e]], q[p], q[v[next[e]]]); };
  for (let guard = 0; guard < N * N; guard++) {
    let best = -1e-9; let pick = -1; for (let e = 0; e < N; e++) if (twin[e] > e) { const g = gain(e); if (g < best) { best = g; pick = e; } }
    if (pick < 0) break;
    const e = [pick, next[pick], next[next[pick]], twin[pick], next[twin[pick]], next[next[twin[pick]]]];
    [2, 3, 4, 5, 0, 1].forEach((to, k) => { next[e[k]] = e[to]; }); v[e[0]] = v[e[5]]; v[e[3]] = v[e[2]];
  }
  const done = new Uint8Array(N); const out = []; for (let i = 0; i < N; i++) if (!done[i]) { const [a, b] = [next[i], next[next[i]]]; done[i] = done[a] = done[b] = 1; out.push([v[i], v[a], v[b]]); }
  return out;
}
export function triangulated(mesh, list, quad, ngon, modifier = false) {
  const t = mesh.topo; const p = positions(mesh); const pick = new Uint8Array(t.nf); for (const f of list) pick[f] = 1;
  const out = []; const from = []; const size = (f) => t.faceStart[f + 1] - t.faceStart[f];
  const fn = faceNormals(mesh); let last = -1;
  for (let f = 0; f < t.nf; f++) {
    if (!pick[f] || size(f) < 5) continue;
    const a = t.faceStart[f]; const flat = flatten(pointAt(fn, f)); const q = Array.from({ length: size(f) }, (_, i) => flat(pointAt(p, t.cornerVert[a + i])));
    let tris = earClip2(q); if (ngon === 'BEAUTY') tris = beautify(q, tris.map((x) => [...x]));
    for (const x of tris) { out.push(x.map((i) => a + i)); from.push(f); }
  }
  for (let f = 0; f < t.nf; f++) {
    if (!pick[f] || size(f) !== 4) continue;
    const a = t.faceStart[f]; const c = [0, 1, 2, 3].map((i) => pointAt(p, t.cornerVert[a + i])); const [d0, d1] = [len(sub(c[0], c[2])), len(sub(c[1], c[3]))];
    let straight = true;
    if (quad === 'FIXED_ALTERNATE') straight = false; else if (quad === 'SHORTEST_DIAGONAL') straight = modifier ? d0 < d1 : d0 <= d1; else if (quad === 'LONGEST_DIAGONAL') straight = d0 > d1;
    else if (quad === 'BEAUTY') { const side = (a, b, d) => unit(cross(sub(c[b], c[a]), sub(c[d], c[b]))); const [s, u] = [side(0, 1, 2), side(0, 2, 3)]; const q = c.map(flatten(modifier === 'DECIMATE' ? unit(cross(sub(c[0], c[2]), sub(c[1], c[3]))) : unit(s.map((x, k) => x + u[k])))); straight = turnGain(q[0], q[1], q[2], q[3]) < 0; }
    for (const x of straight ? [[2, 0, 1], [0, 2, 3]] : [[1, 3, 0], [3, 1, 2]]) { out.push(x.map((i) => a + i)); from.push(f); }
  }
  if (!out.length) return mesh;
  for (let f = 0; f < t.nf; f++) if (!pick[f] || size(f) < 4) { out.push(Array.from({ length: size(f) }, (_, i) => t.faceStart[f] + i)); from.push(f); }
  if (modifier) { // No triangle twice.
    const seen = new Set(); let n = 0;
    for (let i = 0; i < out.length; i++) { const k = out[i].map((c) => t.cornerVert[c]).sort((a, b) => a - b).join(); if (seen.has(k)) continue; seen.add(k); out[n] = out[i]; from[n++] = from[i]; }
    out.length = from.length = n;
  }
  const faceStart = startsOf(out.map((x) => x.length)); const corners = Int32Array.from(out.flat()); const verts = corners.map((c) => t.cornerVert[c]);
  const ends = Array.from(t.edges); const find = new Map(); const key = (a, b) => Math.min(a, b) * t.nv + Math.max(a, b); for (let e = 0; e < t.ne; e++) find.set(key(ends[e * 2], ends[e * 2 + 1]), e);
  const edge = new Int32Array(corners.length);
  for (let f = 0; f < out.length; f++) for (let c = faceStart[f]; c < faceStart[f + 1]; c++) { const [a, b] = [verts[c], verts[c + 1 === faceStart[f + 1] ? faceStart[f] : c + 1]]; let e = find.get(key(a, b)); if (e === undefined) { e = ends.length / 2; find.set(key(a, b), e); ends.push(Math.min(a, b), Math.max(a, b)); } edge[c] = e; }
  const topo = new Topo(t.nv, Int32Array.from(ends), faceStart, verts, edge); last = topo.ne;
  return { kind: 'mesh', topo, attrs: moved(mesh.attrs, { POINT: range(t.nv), EDGE: Int32Array.from({ length: last }, (_, e) => (e < t.ne ? e : -1)), FACE: Int32Array.from(from), CORNER: corners }), materials: mesh.materials, extra: null };
}

// ─────────────── the dual
/** What lies round a vertex, one side after the other: its corners' faces and the edges between. Null where the faces are no one fan. */
function fan(t, v) {
  const { start, items } = t.vertCorners; const here = []; for (let k = start[v]; k < start[v + 1]; k++) here.push(items[k]); if (!here.length) return null;
  const cf = t.cornerFace; const prev = (c) => (c === t.faceStart[cf[c]] ? t.faceStart[cf[c] + 1] - 1 : c - 1); const es = t.edgeCorners.start; const uses = (e) => es[e + 1] - es[e];
  const ve = t.vertEdges; let open = 0; for (let k = ve.start[v]; k < ve.start[v + 1]; k++) { const u = uses(ve.items[k]); if (u === 1) open++; else if (u !== 2) return null; }
  if (open !== 0 && open !== 2) return null;
  let first = here[0]; let enter = t.cornerEdge[first];
  if (open) { const c = here.find((x) => uses(t.cornerEdge[x]) === 1); if (c !== undefined) { first = c; enter = t.cornerEdge[c]; } else { first = here.find((x) => uses(t.cornerEdge[prev(x)]) === 1); enter = t.cornerEdge[prev(first)]; } }
  const corners = []; const edges = [enter]; let c = first; const left = new Set(here);
  while (left.delete(c)) { corners.push(c); const leave = t.cornerEdge[c] === enter ? t.cornerEdge[prev(c)] : t.cornerEdge[c]; edges.push(leave); enter = leave; const next = here.find((x) => left.has(x) && (t.cornerEdge[x] === leave || t.cornerEdge[prev(x)] === leave)); if (next === undefined) break; c = next; }
  return left.size ? null : { corners, edges, open: open > 0 };
}
function dual(mesh, boundaries) {
  const t = mesh.topo; const p = positions(mesh); const at = []; const from = Array.from(range(t.nf)); const es = t.edgeCorners;
  for (let f = 0; f < t.nf; f++) { let s = [0, 0, 0]; for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) s = add(s, pointAt(p, t.cornerVert[c])); at.push(...scale(s, 1 / (t.faceStart[f + 1] - t.faceStart[f]))); }
  const middle = new Map(); if (boundaries) for (let e = 0; e < t.ne; e++) if (es.start[e + 1] - es.start[e] === 1) { middle.set(e, from.length); from.push(t.cornerFace[es.items[es.start[e]]]); at.push(...scale(add(pointAt(p, t.edges[e * 2]), pointAt(p, t.edges[e * 2 + 1])), 0.5)); }
  const faces = []; const ofVert = []; const corners = []; const ends = []; const edgeFrom = []; const find = new Map(); const cornerEdge = [];
  for (let v = 0; v < t.nv; v++) {
    const r = fan(t, v); if (!r || (r.open && !boundaries)) continue; const cf = r.corners.map((c) => t.cornerFace[c]);
    const ring = [...cf]; const old = [...r.corners]; const between = r.edges.slice(1);
    if (r.open) { const [x, y] = [middle.get(r.edges[r.edges.length - 1]), middle.get(r.edges[0])]; if (x === undefined || y === undefined) continue; ring.push(x, from.length, y); old.push(r.corners[r.corners.length - 1], r.corners[0], r.corners[0]); between.push(r.edges[r.edges.length - 1], r.edges[0], r.edges[0]); from.push(cf[cf.length - 1]); at.push(...pointAt(p, v)); }
    if (ring.length < 3) continue;
    ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]; const k = `${Math.min(a, b)}_${Math.max(a, b)}`; let e = find.get(k); if (e === undefined) { e = ends.length / 2; find.set(k, e); ends.push(a, b); edgeFrom.push(between[i]); } cornerEdge.push(e); });
    faces.push(ring); corners.push(...old); ofVert.push(v);
  }
  const topo = new Topo(from.length, Int32Array.from(ends), startsOf(faces.map((f) => f.length)), Int32Array.from(faces.flat()), Int32Array.from(cornerEdge));
  const attrs = new Map(); const to = { FACE: ['POINT', from], POINT: ['FACE', ofVert], EDGE: ['EDGE', edgeFrom], CORNER: ['CORNER', corners] };
  for (const [name, a] of mesh.attrs) { if (['position', 'material_index', 'sharp_face', 'custom_normal'].includes(name)) continue; const [domain, list] = to[a.domain]; attrs.set(name, { ...a, domain, data: gather(a.data, WIDTH[a.type], Int32Array.from(list), a.type) }); }
  attrs.set('sharp_face', attrOf('FACE', 'BOOLEAN', new Uint8Array(faces.length).fill(1)));
  return meshPart(topo, Float64Array.from(at), { attrs, materials: [] });
}

// ─────────────── lines from a mesh
/** Curves along lists of vertices. */
function lines(mesh, rows, cyclic, { corners = null, faces = null } = {}) {
  const t = mesh.topo; const start = startsOf(rows.map((r) => r.length)); const flat = Int32Array.from(rows.flat()); const attrs = new Map();
  for (const [name, a] of mesh.attrs) {
    if (['sharp_face', 'sharp_edge', 'custom_normal', 'position'].includes(name)) continue;
    if (faces && a.domain === 'FACE') { attrs.set(name, { ...a, domain: 'CURVE', data: gather(a.data, WIDTH[a.type], faces, a.type) }); continue; }
    if (name === 'material_index') continue;
    const data = corners && a.domain === 'CORNER' ? gather(a.data, WIDTH[a.type], corners, a.type) : gather(adapt(mesh, a.data, a.type, a.domain, 'POINT', a.as), WIDTH[a.type], flat, a.type);
    attrs.set(name, { ...a, domain: 'POINT', data });
  }
  attrs.set('curve_type', attrOf('CURVE', 'INT', new Int32Array(rows.length).fill(POLY), 'INT8'));
  if (cyclic.some((x) => x)) attrs.set('cyclic', attrOf('CURVE', 'BOOLEAN', Uint8Array.from(cyclic)));
  void t; return settleHandles(curvesPart(start, gather(positions(mesh), 3, flat), { attrs, materials: [] }));
}
function edgeLines(mesh, list) {
  const t = mesh.topo; const near = Array.from({ length: t.nv }, () => []); for (const e of list) { const [a, b] = [t.edges[e * 2], t.edges[e * 2 + 1]]; near[a].push([b, e]); near[b].push([a, e]); }
  const used = new Uint8Array(t.ne); const rows = []; const cyclic = [];
  const walk = (v, next, e) => { const row = [v]; let at = next; used[e] = 1; for (;;) { row.push(at); if (near[at].length !== 2) return row; const go = near[at].find(([, x]) => !used[x]); if (!go) return row; used[go[1]] = 1; at = go[0]; } };
  for (let v = 0; v < t.nv; v++) if (near[v].length !== 2) for (const [b, e] of near[v]) if (!used[e]) { rows.push(walk(v, b, e)); cyclic.push(0); }
  for (let v = 0; v < t.nv; v++) if (near[v].length === 2 && !used[near[v][0][1]] && !used[near[v][1][1]]) { const row = walk(v, ...near[v][0]); row.pop(); rows.push(row); cyclic.push(1); }
  return rows.length ? lines(mesh, rows, cyclic) : null;
}
const faceLines = (mesh, list) => { const t = mesh.topo; const corners = Int32Array.from(Array.from(list).flatMap((f) => Array.from({ length: t.faceStart[f + 1] - t.faceStart[f] }, (_, i) => t.faceStart[f] + i))); return list.length ? lines(mesh, Array.from(list, (f) => Array.from(t.cornerVert.subarray(t.faceStart[f], t.faceStart[f + 1]))), new Array(list.length).fill(1), { corners, faces: list }) : null; };
const toCurveKind = (n, out, fn) => ({ [out]: meshToCurves(n.geo('Mesh'), fn) });
const meshToCurves = (set, fn) => { const go = (s) => { if (!s.mesh) return s; const { mesh, ...rest } = s; const made = fn(mesh); return made ? { ...rest, curves: rest.curves ? joinParts([rest.curves, made]) : made } : rest; }; const { instances, ...own } = set; const out = go(own); if (instances) out.instances = { ...withAttr(instances, '.none', null), refs: instances.refs.map((r) => (r.set ? { set: meshToCurves(r.set, fn) } : r.object || r.collection ? { set: meshToCurves(realizeSet({ name: '', instances: { ...instances, refs: [r], n: 1, handles: new Int32Array(1), attrs: new Map([['instance_transform', attrOf('INSTANCE', 'MATRIX', Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]))]]) } }), fn) } : r)) }; return out; };
function pathLines(mesh, starts, next) {
  const t = mesh.topo; const rows = [];
  for (const v of starts) { const row = []; const seen = new Set(); let at = v; while (at >= 0 && at < t.nv && !seen.has(at)) { seen.add(at); row.push(at); if (next[at] === at) break; at = next[at]; } if (row.length > 1) rows.push(row); }
  return rows.length ? lines(mesh, rows, new Array(rows.length).fill(0)) : null;
}

// ─────────────── groups scaled
function scaleElements(n) {
  const { domain } = n.p; const [pick, size, center, axis] = [n.f('Selection'), n.f('Scale'), n.f('Center'), n.p.scale_mode === 'SINGLE_AXIS' ? n.f('Axis') : null];
  return { Geometry: deepPart(n.geo('Geometry'), 'mesh', (m) => {
    const t = m.topo; const ctx = ctxOf(m, domain); const list = selected(pick, ctx); if (!list.length) return m;
    const vertsOf = domain === 'FACE' ? (f) => t.cornerVert.subarray(t.faceStart[f], t.faceStart[f + 1]) : (e) => t.edges.subarray(e * 2, e * 2 + 2);
    const to = range(t.nv); const root = (v) => { while (to[v] !== v) { to[v] = to[to[v]]; v = to[v]; } return v; };
    for (const i of list) { const vs = vertsOf(i); for (let k = 1; k < vs.length; k++) { const [a, b] = [root(vs[0]), root(vs[k])]; if (a !== b) to[Math.max(a, b)] = Math.min(a, b); } }
    const [s, c, x] = [evaluate(size, ctx), evaluate(center, ctx), axis && evaluate(axis, ctx)]; const groups = new Map();
    for (const i of list) { const k = root(vertsOf(i)[0]); let g = groups.get(k); if (!g) { g = { n: 0, s: 0, c: [0, 0, 0], x: [0, 0, 0], verts: new Set() }; groups.set(k, g); } g.n++; g.s += s[i]; g.c = add(g.c, pointAt(c, i)); if (x) g.x = add(g.x, unit(pointAt(x, i))); for (const v of vertsOf(i)) g.verts.add(v); }
    const p = positions(m).slice();
    for (const g of groups.values()) { const mid = scale(g.c, 1 / g.n); const k = g.s / g.n; const a = unit(g.x); for (const v of g.verts) { const d = sub(pointAt(p, v), mid); p.set(add(mid, x ? add(d, scale(a, dot(d, a) * (k - 1))) : scale(d, k)), v * 3); } }
    return withAttr(m, 'position', attrOf('POINT', 'VECTOR', p));
  }) };
}

// ─────────────── normals kept with the mesh
function setNormal(n) {
  const { mode } = n.p;
  if (mode === 'SHARPNESS') {
    const [gone, edge, face] = [n.s('Remove Custom'), n.f('Edge Sharpness'), n.f('Face Sharpness')];
    return { Mesh: deepPart(n.geo('Mesh'), 'mesh', (m) => { let out = withAttr(m, 'sharp_edge', edge.isConst && !edge.value ? null : attrOf('EDGE', 'BOOLEAN', Uint8Array.from(evaluate(edge, ctxOf(m, 'EDGE'))))); out = withAttr(out, 'sharp_face', attrOf('FACE', 'BOOLEAN', Uint8Array.from(evaluate(face, ctxOf(m, 'FACE'))))); return gone ? withAttr(out, 'custom_normal', null) : out; }) };
  }
  const field = n.f('Custom Normal'); const domain = mode === 'FREE' ? n.p.domain : 'CORNER';
  return { Mesh: deepPart(n.geo('Mesh'), 'mesh', (m) => {
    const ctx = ctxOf(m, domain); const want = evaluate(field, ctx).slice(); const size = want.length / 3;
    const had = domain === 'POINT' ? vertNormals(m) : domain === 'FACE' ? faceNormals(m) : cornerNormals(m);
    if (mode !== 'FREE') for (let i = 0; i < size; i++) { const v = unit(pointAt(want, i)); want.set(len(v) ? v : pointAt(had, i), i * 3); }
    let out = withAttr(m, 'custom_normal', attrOf(domain, 'VECTOR', want, mode === 'FREE' ? undefined : 'INT16_2D'));
    if (mode !== 'FREE' && !out.attrs.has('sharp_edge')) out = withAttr(out, 'sharp_edge', attrOf('EDGE', 'BOOLEAN', new Uint8Array(m.topo.ne)));
    return out;
  }) };
}

// ─────────────── solids
function boolean(n) {
  const { operation, solver } = n.p; const take = operation === 'DIFFERENCE' ? [n.geo('Mesh 1')] : n.list('Mesh'); const sets = [...take, ...(operation === 'DIFFERENCE' ? n.list('Mesh 2') : [])];
  const meshes = sets.flatMap((s) => { const m = realizeSet(s).mesh; return m ? [m] : []; }); const cutting = hidden(n, 'Intersecting Edges', 'BOOLEAN');
  if (!meshes.length) return { Mesh: setOf(null), 'Intersecting Edges': cutting.field };
  const materials = []; const slot = (m) => { let i = materials.indexOf(m); if (i < 0) i = materials.push(m) - 1; return i; };
  const ready = meshes.map((m, k) => { const mats = m.materials.length ? m.materials : [null]; const index = m.attrs.get('material_index')?.data; let out = withAttr(m, 'material_index', attrOf('FACE', 'INT', Int32Array.from({ length: m.topo.nf }, (_, f) => slot(mats[Math.max(0, Math.min(mats.length - 1, index ? index[f] : 0))])))); out = withAttr(out, '.a/side', attrOf('FACE', 'INT', new Int32Array(m.topo.nf).fill(k))); return toAppMesh(out); });
  const word = operation === 'INTERSECT' ? 'INTERSECT' : operation; const self = solver === 'EXACT' && Boolean(n.s('Self Intersection'));
  let out = ready[0]; for (const m of ready.slice(1)) out = booleanMesh(out, m, word, { self });
  let part = fromAppMesh(out); const side = part.attrs.get('.a/side')?.data; part = withAttr(part, '.a/side', null); if (solver !== 'EXACT' && !materials.some((m) => m)) part = withAttr(part, 'material_index', null); part.materials = materials.some((m) => m) ? materials : operation === 'DIFFERENCE' ? [null] : [];
  if (side && n.wants('Intersecting Edges')) { const { start, items } = part.topo.edgeCorners; const cf = part.topo.cornerFace; part = withAttr(part, cutting.id, attrOf('EDGE', 'BOOLEAN', Uint8Array.from({ length: part.topo.ne }, (_, e) => { for (let k = start[e] + 1; k < start[e + 1]; k++) if (side[cf[items[k]]] !== side[cf[items[start[e]]]]) return 1; return 0; }))); }
  return { Mesh: setOf(part), 'Intersecting Edges': cutting.field };
}

// ─────────────── UV maps
const perCorner = (make) => onOwn('VECTOR', 'mesh', 'CORNER', make);
function unwrap(n) {
  const [pick, seam, margin, method] = [n.f('Selection'), n.f('Seam'), n.s('Margin'), n.p.method];
  return { UV: perCorner((m) => {
    const t = m.topo; const list = selected(pick, ctxOf(m, 'FACE')); const out = new Float64Array(t.nc * 3); if (!list.length) return out;
    const seams = evaluate(seam, ctxOf(m, 'EDGE')); const p = positions(m); const fn = faceNormals(m);
    const clip = (f) => { const flat = flatten(pointAt(fn, f)); const q = Array.from({ length: t.faceStart[f + 1] - t.faceStart[f] }, (_, i) => flat(pointAt(p, t.cornerVert[t.faceStart[f] + i]))); return beautify(q, earClip2(q).map((x) => [...x])); };
    const parts = unfold(t, Array.from(list), (e) => Boolean(seams[e]), (v) => pointAt(p, v), { clip, angle: method === 'ANGLE_BASED' });
    packed(parts.map(({ uv }) => cornersOf(t, uv)), margin, true); for (const { uv } of parts) for (const [c, at] of uv) { out[c * 3] = at[0]; out[c * 3 + 1] = at[1]; }
    return out;
  }) };
}
/** Islands of a map: faces that share an edge with the same places on both sides. */
export function uvIslands(m, uv, list) {
  const t = m.topo; const on = new Uint8Array(t.nf); for (const f of list) on[f] = 1; const to = range(t.nf); const root = (f) => { while (to[f] !== f) f = to[f]; return f; };
  const { start, items } = t.edgeCorners; const cf = t.cornerFace; const next = (c) => (c + 1 === t.faceStart[cf[c] + 1] ? t.faceStart[cf[c]] : c + 1); const same = (a, b) => Math.abs(uv[a * 3] - uv[b * 3]) < 1e-6 && Math.abs(uv[a * 3 + 1] - uv[b * 3 + 1]) < 1e-6;
  for (let e = 0; e < t.ne; e++) for (let k = start[e] + 1; k < start[e + 1]; k++) { const [a, b] = [items[start[e]], items[k]]; if (!on[cf[a]] || !on[cf[b]]) continue; const flip = t.cornerVert[a] !== t.cornerVert[b]; const [x, y] = flip ? [next(b), b] : [b, next(b)]; if (same(a, x) && same(next(a), y)) { const [p, q] = [root(cf[a]), root(cf[b])]; if (p !== q) to[Math.max(p, q)] = Math.min(p, q); } }
  const groups = new Map(); for (const f of list) { const r = root(f); if (groups.has(r)) groups.get(r).push(f); else groups.set(r, [f]); } return [...groups.values()];
}
/** How far to turn an island for the smallest box round it, standing rather than lying. */
function leastBox(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]); const half = (list) => { const r = []; for (const q of list) { while (r.length > 1 && (r[r.length - 1][0] - r[r.length - 2][0]) * (q[1] - r[r.length - 2][1]) - (r[r.length - 1][1] - r[r.length - 2][1]) * (q[0] - r[r.length - 2][0]) <= 0) r.pop(); r.push(q); } r.pop(); return r; };
  const hull = [...half(p), ...half(p.reverse())]; let best = Infinity; let turn = 0;
  for (let i = 0; i < hull.length; i++) {
    const [a, b] = [hull[i], hull[(i + 1) % hull.length]]; let t = -Math.atan2(b[1] - a[1], b[0] - a[0]); t -= Math.round(t / (Math.PI / 2)) * (Math.PI / 2); const [c, s] = [Math.cos(t), Math.sin(t)]; let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]; for (const [x, y] of hull) { const [u, v] = [x * c - y * s, x * s + y * c]; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    const area = (x1 - x0) * (y1 - y0); if (area < best - 1e-9) { best = area; turn = t + (x1 - x0 > y1 - y0 + 1e-9 ? Math.PI / 2 : 0); }
  }
  return turn;
}
/** Islands { points: [[u, v], …] } moved into the unit square. A gap is a tenth of the margin for every island's size. */
/** The outlines of an island's faces, from the places of their corners. */
function cornersOf(t, uv) {
  const faces = new Map(); for (const [c, at] of uv) { const f = t.cornerFace[c]; if (!faces.has(f)) faces.set(f, []); faces.get(f).push([c, at]); }
  return [...faces.values()].map((list) => list.sort((a, b) => a[0] - b[0]).map(([, at]) => at));
}
export function packed(outlines, margin, turn) {
  const islands = outlines.map((faces) => faces.flat());
  const boxes = islands.map((points) => {
    if (turn) { const a = leastBox(points); const [c, s] = [Math.cos(a), Math.sin(a)]; for (const p of points) { const [x, y] = p; p[0] = x * c - y * s; p[1] = x * s + y * c; } }
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]; for (const [x, y] of points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return { points, x0, y0, w: x1 - x0, h: y1 - y0 };
  });
  const gap = margin * 0.1 * boxes.reduce((s, b) => s + Math.sqrt(b.w * b.h), 0); for (const b of boxes) { b.W = b.w + gap * 2; b.H = b.h + gap * 2; }
  const order = [...boxes].sort((a, b) => b.W - a.W || b.H - a.H); const total = boxes.reduce((s, b) => s + b.W * b.H, 0); const tallest = Math.max(...boxes.map((b) => b.H)); let best = null;
  // Columns of one width each, as high as serves the whole best.
  for (let k = 0; k <= 60; k++) { const high = Math.max(tallest, Math.sqrt(total) * (0.9 + k * 0.05)); let [x, y, wide, top] = [0, 0, 0, 0]; const at = []; for (const b of order) { if (y > 0 && y + b.H > high * (1 + 1e-9)) { x += wide; y = 0; wide = 0; } at.push([x, y]); y += b.H; wide = Math.max(wide, b.W); top = Math.max(top, y); } const size = Math.max(x + wide, top); if (!best || size <= best.size * (1 + 1e-9)) best = { at, size }; }
  const s = best?.size > 0 ? 1 / best.size : 1; if (closer(outlines, boxes, margin, turn, s)) return; order.forEach((b, i) => { for (const p of b.points) { p[0] = (p[0] - b.x0 + gap + best.at[i][0]) * s; p[1] = (p[1] - b.y0 + gap + best.at[i][1]) * s; } });
}
/** The packing of the UV editor, by boxes, where that fills the square better than columns do. */
function closer(outlines, boxes, margin, turn, columns) {
  const some = outlines.filter((_, i) => boxes[i].w * boxes[i].h > 1e-12); if (some.length < 2 || some.length > 400) return false;
  const mesh = { faces: [], uvs: [] }; const islands = some.map((faces) => faces.map((points) => { mesh.uvs.push(points.map((p) => [p[0], p[1]])); mesh.faces.push(points.map((_, i) => i)); return mesh.uvs.length - 1; }));
  if (!(packInto(mesh, islands, { x: 0, y: 0, w: 1, h: 1 }, { rotate: turn, margin, shape: 'AABB' }) > columns * 1.005)) return false;
  islands.forEach((list, i) => list.forEach((f, k) => mesh.uvs[f].forEach((q, j) => { some[i][k][j][0] = q[0]; some[i][k][j][1] = q[1]; })));
  outlines.forEach((faces, i) => { if (!some.includes(faces)) for (const p of faces.flat()) p[0] = p[1] = 0; }); return true;
}
function packUV(n) {
  const [uv, pick, margin, turn] = [n.f('UV'), n.f('Selection'), n.s('Margin'), n.s('Rotate')];
  return { UV: perCorner((m) => {
    const t = m.topo; const out = evaluate(uv, ctxOf(m, 'CORNER')).slice(); const list = selected(pick, ctxOf(m, 'FACE')); if (!list.length) return out;
    const islands = uvIslands(m, out, list).map((faces) => {
      const all = new Map(faces.map((f) => [f, Array.from({ length: t.faceStart[f + 1] - t.faceStart[f] }, (_, i) => [out[(t.faceStart[f] + i) * 3], out[(t.faceStart[f] + i) * 3 + 1]])]));
      return all;
    });
    packed(islands.map((all) => [...all.values()]), margin, turn); for (const all of islands) for (const [f, ps] of all) ps.forEach((p, i) => { out[(t.faceStart[f] + i) * 3] = p[0]; out[(t.faceStart[f] + i) * 3 + 1] = p[1]; out[(t.faceStart[f] + i) * 3 + 2] = 0; });
    return out;
  }) };
}

export const topologyNodes = {
  [`${G}Triangulate`]: (n) => { const pick = n.f('Selection'); return { Mesh: deepPart(n.geo('Mesh'), 'mesh', (m) => triangulated(m, selected(pick, ctxOf(m, 'FACE')), n.p.quad_method, n.p.ngon_method)) }; },
  [`${G}DualMesh`]: (n) => ({ 'Dual Mesh': deepPart(n.geo('Mesh'), 'mesh', (m) => dual(m, Boolean(n.s('Keep Boundaries')))) }),
  [`${G}MeshToCurve`]: (n) => { const pick = n.f('Selection'); const faces = n.p.mode === 'FACES'; return toCurveKind(n, 'Curve', (m) => { const list = selected(pick, ctxOf(m, faces ? 'FACE' : 'EDGE')); return faces ? faceLines(m, list) : edgeLines(m, list); }); },
  [`${G}EdgePathsToCurves`]: (n) => { const [a, b] = [n.f('Start Vertices'), n.f('Next Vertex Index')]; return toCurveKind(n, 'Curves', (m) => pathLines(m, selected(a, ctxOf(m, 'POINT')), evaluate(b, ctxOf(m, 'POINT')))); },
  [`${G}ScaleElements`]: scaleElements, [`${G}SetMeshNormal`]: setNormal, [`${G}MeshBoolean`]: boolean, [`${G}UVUnwrap`]: unwrap, [`${G}UVPackIslands`]: packUV,
};
export { cached, column, makeOp, mixing, pickIndex };
