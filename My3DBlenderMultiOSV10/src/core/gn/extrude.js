// Meshes pulled out, split and turned over, with every value carried to what comes of it.
import { attrOf, groups, mixing, pickIndex, pointAt, positions, startsOf, Topo } from './geometry.js';
import { column, gather, WIDTH } from './types.js';

/** Rows out of a column: each new one is the mean of the old ones listed (flags: any of them). */
export function mixRows(a, lists) {
  const w = WIDTH[a.type]; const out = column(a.type, lists.length); let mixed = null;
  for (let i = 0; i < lists.length; i++) {
    const l = lists[i];
    if (!l.length) { if (a.type === 'ROTATION') out[i * 4] = 1; continue; }
    if (l.length === 1) { for (let k = 0; k < w; k++) out[i * w + k] = a.data[l[0] * w + k]; continue; }
    if (a.type === 'BOOLEAN') { out[i] = l.some((j) => a.data[j]) ? 1 : 0; continue; }
    const m = mixed ?? (mixed = mixing(a, true)); const row = new Float64Array(m.w);
    for (const j of l) for (let k = 0; k < m.w; k++) row[k] += m.data[j * m.w + k] / l.length;
    out.set(m.back(row), i * w);
  }
  return out;
}
const joined = (a, b) => { const out = new a.constructor(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
/** A mesh with elements put after its own. more: { POINT, EDGE, FACE, CORNER } as lists of old numbers for each new element. */
function grown(mesh, topo, more, position) {
  const attrs = new Map();
  for (const [name, a] of mesh.attrs) { if (name === 'custom_normal') continue; const lists = more[a.domain]; attrs.set(name, { ...a, data: lists?.length ? joined(a.data, mixRows(a, lists)) : a.data }); }
  attrs.set('position', attrOf('POINT', 'VECTOR', position));
  return { kind: 'mesh', topo, attrs, materials: mesh.materials, extra: null };
}
const flags = (n, list, from = 0) => { const out = new Uint8Array(n); for (const i of list) out[from + i] = 1; return out; };
const tail = (n, from, to = n) => new Uint8Array(n).fill(1, from, to);
const moved = (p, list, offset, at) => { for (let i = 0; i < list.length; i++) for (let k = 0; k < 3; k++) p[(at + i) * 3 + k] = p[list[i] * 3 + k] + offset[i * 3 + k]; };
const concat = (a, b) => joined(a, Int32Array.from(b));

/** Each vertex picked gets another, and an edge to it. offset: three numbers for each vertex of the mesh. */
export function extrudeVerts(mesh, list, offset) {
  const t = mesh.topo; const n = list.length; const p = new Float64Array((t.nv + n) * 3); p.set(positions(mesh)); moved(p, list, gather(offset, 3, list), t.nv);
  const ends = []; for (let i = 0; i < n; i++) ends.push(list[i], t.nv + i);
  const ve = t.vertEdges; const topo = new Topo(t.nv + n, concat(t.edges, ends), t.faceStart, t.cornerVert, t.cornerEdge);
  const out = grown(mesh, topo, { POINT: Array.from(list, (v) => [v]), EDGE: Array.from(list, (v) => Array.from(ve.items.subarray(ve.start[v], ve.start[v + 1]))) }, p);
  return { mesh: out, top: ['POINT', tail(t.nv + n, t.nv)], side: ['EDGE', tail(t.ne + n, t.ne)] };
}
/** A strip between an edge (a1, a2) and its copy (b1, b2), turning against a face that has the edge as `ahead` (a1 then a2). */
const strip = (ahead, a1, a2, b1, b2, side1, side2, near, far) => (ahead ? { v: [a1, b1, b2, a2], e: [side1, far, side2, near] } : { v: [a1, a2, b2, b1], e: [near, side2, far, side1] });

/** offset: three numbers for each edge. */
export function extrudeEdges(mesh, list, offset) {
  const t = mesh.topo; const on = new Uint8Array(t.nv); for (const e of list) { on[t.edges[e * 2]] = 1; on[t.edges[e * 2 + 1]] = 1; }
  const verts = pickIndex(on); const nth = new Int32Array(t.nv); verts.forEach((v, i) => { nth[v] = i; });
  const [n, m] = [verts.length, list.length]; const by = Array.from({ length: n }, () => []); for (const e of list) { by[nth[t.edges[e * 2]]].push(e); by[nth[t.edges[e * 2 + 1]]].push(e); }
  const shift = mixRows({ type: 'VECTOR', data: offset }, by); const p = new Float64Array((t.nv + n) * 3); p.set(positions(mesh)); moved(p, verts, shift, t.nv);
  const ends = []; for (let i = 0; i < n; i++) ends.push(verts[i], t.nv + i); for (const e of list) ends.push(t.nv + nth[t.edges[e * 2]], t.nv + nth[t.edges[e * 2 + 1]]);
  const cv = []; const ce = []; const faces = []; const corners = []; const ec = t.edgeCorners; const cf = t.cornerFace; const next = (c) => (c + 1 === t.faceStart[cf[c] + 1] ? t.faceStart[cf[c]] : c + 1);
  for (let i = 0; i < m; i++) {
    const e = list[i]; const [a, b] = [t.edges[e * 2], t.edges[e * 2 + 1]]; const around = Array.from(ec.items.subarray(ec.start[e], ec.start[e + 1]));
    const ahead = around.length !== 1 || t.cornerVert[around[0]] === a;
    const s = strip(ahead, a, b, t.nv + nth[a], t.nv + nth[b], t.ne + nth[a], t.ne + nth[b], e, t.ne + n + i); cv.push(...s.v); ce.push(...s.e);
    faces.push(around.map((c) => cf[c])); const [ca, cb] = [a, b].map((v) => around.map((c) => (t.cornerVert[c] === v ? c : next(c)))); corners.push(...s.v.map((v) => (v === a || v === t.nv + nth[a] ? ca : cb)));
  }
  const starts = joined(t.faceStart, Int32Array.from({ length: m }, (_, i) => t.nc + (i + 1) * 4));
  const topo = new Topo(t.nv + n, concat(t.edges, ends), starts, concat(t.cornerVert, cv), concat(t.cornerEdge, ce));
  const out = grown(mesh, topo, { POINT: Array.from(verts, (v) => [v]), EDGE: [...by, ...Array.from(list, (e) => [e])], FACE: faces, CORNER: corners }, p);
  return { mesh: out, top: ['EDGE', tail(topo.ne, t.ne + n)], side: ['FACE', tail(topo.nf, t.nf)] };
}
/** Faces that touch go together. offset: three numbers for each face. */
export function extrudeRegions(mesh, list, offset) {
  const t = mesh.topo; const on = flags(t.nf, list); const ec = t.edgeCorners; const cf = t.cornerFace;
  const border = []; const doubled = [];
  for (let e = 0; e < t.ne; e++) { let [yes, no] = [0, 0]; for (let k = ec.start[e]; k < ec.start[e + 1]; k++) if (on[cf[ec.items[k]]]) yes++; else no++; if (yes === 1) border.push(e); else if (yes && no) doubled.push(e); }
  const nth = new Map(); const verts = []; for (const e of border) for (const v of [t.edges[e * 2], t.edges[e * 2 + 1]]) if (!nth.has(v)) { nth.set(v, verts.length); verts.push(v); }
  const n = verts.length; const over = (v) => { const i = nth.get(v); return i === undefined ? v : t.nv + i; };
  const touch = Array.from({ length: t.nv }, () => []); for (const f of list) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) touch[t.cornerVert[c]].push(f);
  const p = new Float64Array((t.nv + n) * 3); p.set(positions(mesh)); moved(p, verts, mixRows({ type: 'VECTOR', data: offset }, verts.map((v) => touch[v])), t.nv);
  for (let v = 0; v < t.nv; v++) if (touch[v].length && !nth.has(v)) { const [d] = [mixRows({ type: 'VECTOR', data: offset }, [touch[v]])]; for (let k = 0; k < 3; k++) p[v * 3 + k] += d[k]; }
  const newEdge = new Map(); border.forEach((e, i) => newEdge.set(e, t.ne + n + i)); doubled.forEach((e, i) => newEdge.set(e, t.ne + n + border.length + i));
  const edges = Array.from(t.edges); const around = verts.map(() => []); for (const e of border) { around[nth.get(t.edges[e * 2])].push(e); around[nth.get(t.edges[e * 2 + 1])].push(e); }
  for (let e = 0; e < t.ne; e++) { if (newEdge.has(e)) continue; let yes = false; for (let k = ec.start[e]; k < ec.start[e + 1]; k++) if (on[cf[ec.items[k]]]) yes = true; if (yes) { edges[e * 2] = over(edges[e * 2]); edges[e * 2 + 1] = over(edges[e * 2 + 1]); } }
  verts.forEach((v, i) => edges.push(v, t.nv + i)); for (const e of [...border, ...doubled]) edges.push(over(t.edges[e * 2]), over(t.edges[e * 2 + 1]));
  const cv = Array.from(t.cornerVert); const ce = Array.from(t.cornerEdge); for (const f of list) for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) { cv[c] = over(cv[c]); ce[c] = newEdge.get(ce[c]) ?? ce[c]; }
  const faces = []; const corners = [];
  border.forEach((e, i) => {
    let c = -1; for (let k = ec.start[e]; k < ec.start[e + 1]; k++) if (on[cf[ec.items[k]]]) c = ec.items[k];
    const f = cf[c]; const after = c + 1 === t.faceStart[f + 1] ? t.faceStart[f] : c + 1; const [a, b] = [t.edges[e * 2], t.edges[e * 2 + 1]]; const [x, y] = [nth.get(a), nth.get(b)]; const ahead = t.cornerVert[c] === a;
    const s = strip(ahead, t.nv + x, t.nv + y, a, b, t.ne + x, t.ne + y, t.ne + n + i, e); cv.push(...s.v); ce.push(...s.e); faces.push([f]); const [ca, cb] = ahead ? [c, after] : [after, c]; corners.push(...s.v.map((v) => [v === a || v === t.nv + x ? ca : cb]));
  });
  const starts = joined(t.faceStart, Int32Array.from({ length: border.length }, (_, i) => t.nc + (i + 1) * 4)); const topo = new Topo(t.nv + n, Int32Array.from(edges), starts, Int32Array.from(cv), Int32Array.from(ce));
  const out = grown(mesh, topo, { POINT: verts.map((v) => [v]), EDGE: [...around, ...border.map((e) => [e]), ...doubled.map((e) => [e])], FACE: faces, CORNER: corners }, p);
  return { mesh: out, top: ['FACE', flags(topo.nf, list)], side: ['FACE', tail(topo.nf, t.nf)] };
}
/** Each face by itself. */
export function extrudeSingly(mesh, list, offset) {
  const t = mesh.topo; const sizes = Array.from(list, (f) => t.faceStart[f + 1] - t.faceStart[f]); const start = startsOf(sizes); const n = start[list.length];
  const p = new Float64Array((t.nv + n) * 3); p.set(positions(mesh)); const edges = Array.from(t.edges); const cv = Array.from(t.cornerVert); const ce = Array.from(t.cornerEdge);
  const join = []; const copy = []; const verts = []; const faces = []; const corners = []; const sideV = []; const sideE = []; const rise = []; const ring = [];
  for (let i = 0; i < list.length; i++) {
    const f = list[i]; const a = t.faceStart[f]; const size = sizes[i];
    for (let k = 0; k < size; k++) {
      const c = a + k; const v = t.cornerVert[c]; const me = start[i] + k; const after = start[i] + ((k + 1) % size); const then = a + ((k + 1) % size);
      for (let q = 0; q < 3; q++) p[(t.nv + me) * 3 + q] = p[v * 3 + q] + offset[f * 3 + q];
      verts.push([v]); rise.push(v, t.nv + me); ring.push(t.nv + me, t.nv + after); join.push([t.cornerEdge[a + ((k + size - 1) % size)], t.cornerEdge[c]]); copy.push([t.cornerEdge[c]]);
      sideV.push(t.nv + after, t.nv + me, v, t.cornerVert[then]); sideE.push(t.ne + n + me, t.ne + me, t.cornerEdge[c], t.ne + after); faces.push([f]); corners.push([then], [c], [c], [then]);
      cv[c] = t.nv + me; ce[c] = t.ne + n + me;
    }
  }
  const starts = joined(t.faceStart, Int32Array.from({ length: n }, (_, i) => t.nc + (i + 1) * 4));
  const topo = new Topo(t.nv + n, Int32Array.from([...edges, ...rise, ...ring]), starts, Int32Array.from([...cv, ...sideV]), Int32Array.from([...ce, ...sideE]));
  const out = grown(mesh, topo, { POINT: verts, EDGE: [...join, ...copy], FACE: faces, CORNER: corners }, p);
  return { mesh: out, top: ['FACE', flags(topo.nf, list)], side: ['FACE', tail(topo.nf, t.nf)] };
}

/** Faces turned over: each keeps its first corner. */
export function flipFaces(mesh, list) {
  const t = mesh.topo; const map = Int32Array.from({ length: t.nc }, (_, i) => i); const ce = t.cornerEdge.slice();
  for (const f of list) { const [a, b] = [t.faceStart[f], t.faceStart[f + 1]]; for (let c = a + 1; c < b; c++) map[c] = b - (c - a); for (let c = a; c < b; c++) ce[c] = t.cornerEdge[b - 1 - (c - a)]; }
  const topo = new Topo(t.nv, t.edges, t.faceStart, gather(t.cornerVert, 1, map), ce); const attrs = new Map();
  for (const [name, a] of mesh.attrs) attrs.set(name, a.domain === 'CORNER' ? { ...a, data: gather(a.data, WIDTH[a.type], map) } : a);
  return { kind: 'mesh', topo, attrs, materials: mesh.materials, extra: null };
}

/** The faces on both sides of the edges picked come apart. */
export function splitEdges(mesh, list) {
  const t = mesh.topo; const cut = flags(t.ne, list); const cf = t.cornerFace; const prev = (c) => (c === t.faceStart[cf[c]] ? t.faceStart[cf[c] + 1] - 1 : c - 1); const ec = t.edgeCorners; const vc = t.vertCorners;
  const hit = new Uint8Array(t.nv); for (const e of list) { hit[t.edges[e * 2]] = 1; hit[t.edges[e * 2 + 1]] = 1; }
  const cv = t.cornerVert.slice(); const ce = t.cornerEdge.slice(); const from = []; const ve = t.vertEdges; const edges = Array.from(t.edges); let nv = t.nv;
  for (let v = 0; v < t.nv; v++) {
    if (!hit[v]) continue;
    const mine = Array.from(vc.items.subarray(vc.start[v], vc.start[v + 1])); const group = new Map(); const fans = [];
    for (const c of mine) {
      if (group.has(c)) continue; const id = fans.length; const fan = []; const stack = [c]; group.set(c, id);
      while (stack.length) { const x = stack.pop(); fan.push(x); for (const e of [t.cornerEdge[x], t.cornerEdge[prev(x)]]) { if (cut[e]) continue; for (let k = ec.start[e]; k < ec.start[e + 1]; k++) { const y = ec.items[k]; const f = cf[y]; const z = t.cornerVert[y] === v ? y : y + 1 === t.faceStart[f + 1] ? t.faceStart[f] : y + 1; if (t.cornerVert[z] === v && !group.has(z)) { group.set(z, id); stack.push(z); } } } }
      fans.push(fan);
    }
    // Edges with no face there hold on to the vertex as it was, each cut one by itself.
    const alone = []; for (let k = ve.start[v]; k < ve.start[v + 1]; k++) { const e = ve.items[k]; if (ec.start[e] === ec.start[e + 1]) alone.push(e); }
    const free = alone.filter((e) => cut[e]); const held = alone.length > free.length ? 1 : 0; const pieces = [...fans.map((fan) => () => { for (const c of fan) cv[c] = nv; }), ...free.map((e) => () => { edges[e * 2 + (t.edges[e * 2] === v ? 0 : 1)] = nv; })];
    for (let i = 0; i < pieces.length - (held ? 0 : 1); i++) { pieces[i](); from.push(v); nv++; }
  }
  const more = []; const put = (e, a, b) => { edges[e * 2] = a; edges[e * 2 + 1] = b; };
  for (let e = 0; e < t.ne; e++) {
    const seen = new Map();
    for (let k = ec.start[e]; k < ec.start[e + 1]; k++) { const c = ec.items[k]; const f = cf[c]; const [a, b] = [cv[c], cv[c + 1 === t.faceStart[f + 1] ? t.faceStart[f] : c + 1]]; const [x, y] = t.cornerVert[c] === t.edges[e * 2] ? [a, b] : [b, a]; const key = `${x} ${y}`; if (!seen.has(key)) { const id = seen.size ? t.ne + more.length : e; seen.set(key, id); if (id === e) put(e, x, y); else more.push([e, x, y]); } ce[c] = seen.get(key); }
  }
  const ends = Int32Array.from([...edges, ...more.flatMap((m) => [m[1], m[2]])]); const topo = new Topo(nv, ends, t.faceStart, cv, ce);
  const p = new Float64Array(nv * 3); p.set(positions(mesh)); from.forEach((v, i) => p.set(pointAt(p, v), (t.nv + i) * 3));
  const out = grown(mesh, topo, { POINT: from.map((v) => [v]), EDGE: more.map((m) => [m[0]]) }, p); const custom = mesh.attrs.get('custom_normal'); if (custom?.domain === 'CORNER') out.attrs.set('custom_normal', custom);
  return out;
}
export { groups };
