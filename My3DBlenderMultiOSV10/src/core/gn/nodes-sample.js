// Nodes that ask something of another geometry: what is nearest, what a ray meets, the value at a place on it.
import { cached, cornerNormals, domainSize, faceNormals, mixing, meshNormals, normalDomain, PARTS, pointAt, pointsPart, positions, setOf, attrOf, adapt } from './geometry.js';
import { ctxOf, evaluate, makeOp, selected, constant } from './field.js';
import { blend3, Cloud, Segments, Surface, surfaceOf } from './spatial.js';
import { add, column, cross, dot, gather, len, scale, sub, unit, WIDTH, zeroOf } from './types.js';
import { fieldDomain } from './inputs.js';
import { typeOf } from './sockets.js';
import { hidden, deep } from './each.js';
import { hash1, hash2, hash3 } from '../noisetex.js';
import { bitsOf, quatOfMat3 } from './types.js';
import { joinParts } from './geometry.js';
import { pointTree } from '../trimesh.js';
import { realizeSet } from './realize.js';

const G = 'GeometryNode';
const UNIT = 1 / 0xffffffff;
/** The first part of a geometry that has elements of a domain. */
export const partWith = (set, domain) => { for (const k of ['mesh', 'points', 'curves', 'gp', 'instances']) if (set[k] && domainSize(set[k], domain)) return set[k]; return null; };
const nothing = (types) => types.map((t) => constant(t, zeroOf(t)));

function proximity(n) {
  const kind = n.p.target_element; const set = n.geo('Geometry'); const domain = { POINTS: 'POINT', EDGES: 'EDGE', FACES: 'FACE' }[kind]; const group = n.f('Group ID'); const all = group.isConst;
  const parts = [set.mesh, kind === 'POINTS' ? set.points : null].filter(Boolean); const types = ['VECTOR', 'VALUE', 'BOOLEAN'];
  const trees = parts.map((part) => {
    const make = (list) => { if (kind === 'FACES') return new Surface(part, list); const t = part.topo; if (kind === 'EDGES') return new Segments(positions(part), list ? Int32Array.from(list.flatMap((e) => [t.edges[e * 2], t.edges[e * 2 + 1]])) : t.edges); const p = positions(part); return new Cloud(list ? gather(p, 3, Int32Array.from(list)) : p); };
    if (all) return new Map([[group.value, make(null)]]);
    const ids = evaluate(group, ctxOf(part, domain)); const lists = new Map(); ids.forEach((g, i) => { if (lists.has(g)) lists.get(g).push(i); else lists.set(g, [i]); }); return new Map([...lists].map(([g, l]) => [g, make(l)]));
  });
  const [position, distance, valid] = makeOp([n.f('Sample Position'), n.f('Sample Group ID')], types, (ctx, [at, id]) => {
    const [p, d, ok] = [new Float64Array(ctx.n * 3), new Float64Array(ctx.n), new Uint8Array(ctx.n)];
    for (let i = 0; i < ctx.n; i++) { let best = null; for (const tree of trees) { const r = tree.get(id[i])?.nearest(pointAt(at, i)); if (r && (!best || r.distance < best.distance)) best = r; } if (best) { p.set(best.point, i * 3); d[i] = best.distance; ok[i] = 1; } }
    return [p, d, ok];
  });
  return { Position: position, Distance: distance, 'Is Valid': valid };
}
/** A column at places within triangles: { corners, w } each. */
function spread(a, places, row) {
  const { w, data, back } = mixing(a, true); const sum = new Float64Array(places.length * w);
  places.forEach((x, i) => { for (let c = 0; c < 3; c++) { const r = row(x.corners[c]); for (let k = 0; k < w; k++) sum[i * w + k] += data[r * w + k] * x.w[c]; } });
  return a.type === 'BOOLEAN' ? Uint8Array.from(sum, (v) => (v >= 0.5 ? 1 : 0)) : back(sum);
}
/** Values of a field on a mesh, mixed at corners of triangles found there. */
function mixedAt(mesh, field) {
  const domain = fieldDomain(field, mesh) ?? 'POINT'; const type = field.type; const w = WIDTH[type]; const t = mesh.topo; const data = evaluate(field, ctxOf(mesh, domain));
  if (domain === 'FACE') return (out, i, r) => { for (let k = 0; k < w; k++) out[i * w + k] = data[r.face * w + k]; };
  const at = domain === 'CORNER' ? data : domain === 'POINT' ? null : adapt(mesh, data, type, domain, 'CORNER');
  return (out, i, r) => {
    const rows = r.corners.map((c) => (at ? c : t.cornerVert[c])); const from = at ?? data;
    for (let k = 0; k < w; k++) { const v = from[rows[0] * w + k] * r.w[0] + from[rows[1] * w + k] * r.w[1] + from[rows[2] * w + k] * r.w[2]; out[i * w + k] = type === 'BOOLEAN' ? (v >= 0.5 ? 1 : 0) : type === 'INT' ? Math.round(v) : v; }
    if (type === 'ROTATION') { const l = Math.hypot(...out.subarray(i * 4, i * 4 + 4)) || 1; for (let k = 0; k < 4; k++) out[i * 4 + k] /= l; }
  };
}
function raycast(n) {
  const mesh = n.geo('Target Geometry').mesh; const type = typeOf(n.p.data_type); const types = ['BOOLEAN', 'VECTOR', 'VECTOR', 'VALUE', type]; const names = ['Is Hit', 'Hit Position', 'Hit Normal', 'Hit Distance', 'Attribute'];
  if (!mesh?.topo.nf) return Object.fromEntries(nothing(types).map((f, i) => [names[i], f]));
  const field = n.f('Attribute', type);
  const made = makeOp([n.f('Source Position'), n.f('Ray Direction'), n.f('Ray Length')], types, (ctx, [from, to, far]) => {
    const tree = surfaceOf(mesh); const fn = faceNormals(mesh); const N = ctx.n; const out = types.map((t) => column(t, N)); const near = n.p.mapping === 'NEAREST'; const mix = mixedAt(mesh, field); const cv = mesh.topo.cornerVert; const p = positions(mesh);
    for (let i = 0; i < N; i++) {
      const dir = unit(pointAt(to, i)); const o = pointAt(from, i); const r = len(dir) ? tree.ray(o, dir, far[i]) : null; if (!r || r.t > far[i]) { out[3][i] = far[i]; continue; }
      out[0][i] = 1; out[1].set(r.point, i * 3); out[2].set(pointAt(fn, r.face), i * 3); out[3][i] = r.t;
      if (near) { let best = 0; let d = Infinity; r.corners.forEach((c, k) => { const q = len(sub(pointAt(p, cv[c]), r.point)); if (q < d) { d = q; best = k; } }); r.w = [0, 1, 2].map((k) => (k === best ? 1 : 0)); }
      mix(out[4], i, r);
    }
    return out;
  });
  return Object.fromEntries(made.map((f, i) => [names[i], f]));
}
function sampleIndex(n) {
  const { domain, clamp } = n.p; const type = typeOf(n.p.data_type); const part = partWith(n.geo('Geometry'), domain); const field = n.f('Value', type);
  if (!part) return { Value: constant(type, zeroOf(type)) };
  return { Value: makeOp([n.f('Index')], [type], (ctx, [at]) => { const data = evaluate(field, ctxOf(part, domain)); const size = domainSize(part, domain); return [gather(data, WIDTH[type], Int32Array.from(at, (i) => (clamp ? Math.max(0, Math.min(size - 1, i)) : i >= 0 && i < size ? i : -1)), type)]; })[0] };
}
function sampleNearest(n) {
  const { domain } = n.p; const set = n.geo('Geometry'); const part = domain === 'POINT' ? set.mesh ?? set.points : set.mesh; if (!part || !domainSize(part, domain)) return { Index: constant('INT', 0) };
  return { Index: makeOp([n.f('Sample Position')], ['INT'], (ctx, [at]) => {
    const t = part.topo; const p = positions(part); const out = new Int32Array(ctx.n);
    const tree = domain === 'POINT' ? cached(part, 'cloud', () => new Cloud(p)) : domain === 'EDGE' ? cached(part, 'segments', () => new Segments(p, t.edges)) : surfaceOf(part);
    for (let i = 0; i < ctx.n; i++) {
      const q = pointAt(at, i); const r = tree.nearest(q); if (!r) continue;
      if (domain !== 'CORNER') { out[i] = domain === 'FACE' ? r.face : r.item; continue; }
      let best = Infinity; for (let c = t.faceStart[r.face]; c < t.faceStart[r.face + 1]; c++) { const d = len(sub(pointAt(p, t.cornerVert[c]), q)); if (d < best) { best = d; out[i] = c; } }
    }
    return [out];
  })[0] };
}
function sampleSurface(n) {
  const mesh = n.geo('Mesh').mesh; const type = typeOf(n.p.data_type); if (!mesh?.topo.nf) { const [a, b] = nothing([type, 'BOOLEAN']); return { Value: a, 'Is Valid': b }; }
  const field = n.f('Value', type); const group = n.f('Group ID'); let trees; const treesOf = () => { if (trees) return trees; if (group.isConst) return (trees = new Map([[group.value, surfaceOf(mesh)]])); const lists = new Map(); evaluate(group, ctxOf(mesh, 'FACE')).forEach((g, f) => { if (lists.has(g)) lists.get(g).push(f); else lists.set(g, [f]); }); return (trees = new Map([...lists].map(([g, l]) => [g, new Surface(mesh, l)]))); };
  const [value, valid] = makeOp([n.f('Sample Position'), n.f('Sample Group ID')], [type, 'BOOLEAN'], (ctx, [at, id]) => { const T = treesOf(); const mix = mixedAt(mesh, field); const [out, ok] = [column(type, ctx.n), new Uint8Array(ctx.n)]; for (let i = 0; i < ctx.n; i++) { const r = T.get(id[i])?.nearest(pointAt(at, i)); if (r) { ok[i] = 1; mix(out, i, r); } } return [out, ok]; });
  return { Value: value, 'Is Valid': valid };
}
/** The triangle of a UV map a place lies in. */
export function uvFinder(mesh, uv) {
  const t = mesh.topo; const s = surfaceOf(mesh); const n = s.tris.length / 3; const N = Math.max(1, Math.ceil(Math.sqrt(n))); let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]; for (let c = 0; c < t.nc; c++) { x0 = Math.min(x0, uv[c * 3]); x1 = Math.max(x1, uv[c * 3]); y0 = Math.min(y0, uv[c * 3 + 1]); y1 = Math.max(y1, uv[c * 3 + 1]); }
  const [sx, sy] = [N / Math.max(1e-12, x1 - x0), N / Math.max(1e-12, y1 - y0)]; const cells = new Map(); const spot = (v, o, k) => Math.max(0, Math.min(N - 1, Math.floor((v - o) * k))); const at = (c) => [uv[c * 3], uv[c * 3 + 1]];
  for (let i = 0; i < n; i++) { const q = [0, 1, 2].map((k) => at(s.tris[i * 3 + k])); const [a, b] = [spot(Math.min(...q.map((v) => v[0])), x0, sx), spot(Math.max(...q.map((v) => v[0])), x0, sx)]; const [c, d] = [spot(Math.min(...q.map((v) => v[1])), y0, sy), spot(Math.max(...q.map((v) => v[1])), y0, sy)]; for (let y = c; y <= d; y++) for (let x = a; x <= b; x++) { const k = y * N + x; if (cells.has(k)) cells.get(k).push(i); else cells.set(k, [i]); } }
  return (p) => {
    if (p[0] < x0 - 1e-5 || p[0] > x1 + 1e-5 || p[1] < y0 - 1e-5 || p[1] > y1 + 1e-5) return null; let best = null; let edge = 1e-5;
    for (const i of cells.get(spot(p[1], y0, sy) * N + spot(p[0], x0, sx)) ?? []) {
      const [a, b, c] = [0, 1, 2].map((k) => at(s.tris[i * 3 + k])); const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]); if (!det) continue;
      const u = ((p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1])) / det; const v = ((b[0] - a[0]) * (p[1] - a[1]) - (p[0] - a[0]) * (b[1] - a[1])) / det; const w = [1 - u - v, u, v]; const out = -Math.min(...w);
      if (out < edge) { edge = out; best = { tri: i, face: s.faceOf[i], corners: [s.tris[i * 3], s.tris[i * 3 + 1], s.tris[i * 3 + 2]], w }; if (out <= 0) break; }
    }
    return best;
  };
}
function sampleUV(n) {
  const mesh = n.geo('Mesh').mesh; const type = typeOf(n.p.data_type); if (!mesh?.topo.nf) { const [a, b] = nothing([type, 'BOOLEAN']); return { Value: a, 'Is Valid': b }; }
  const [field, uv] = [n.f('Value', type), n.f('UV Map')]; let find = null;
  const [value, valid] = makeOp([n.f('Sample UV')], [type, 'BOOLEAN'], (ctx, [at]) => { find ??= uvFinder(mesh, evaluate(uv, ctxOf(mesh, 'CORNER'))); const mix = mixedAt(mesh, field); const [out, ok] = [column(type, ctx.n), new Uint8Array(ctx.n)]; for (let i = 0; i < ctx.n; i++) { const r = find([at[i * 3], at[i * 3 + 1]]); if (r) { ok[i] = 1; mix(out, i, r); } } return [out, ok]; });
  return { Value: value, 'Is Valid': valid };
}

// ─────────────── points strewn over faces
/** Numbers one after the other from a seed, as the 48-bit congruential generator gives them. */
export class Dice {
  constructor(seed) { this.state = ((BigInt(seed >>> 0) << 16n) | 0x330en) & 0xffffffffffffn; }
  next() { this.state = (0x5deece66dn * this.state + 0xbn) & 0xffffffffffffn; return Number(this.state >> 17n) / 0x80000000; }
  whole(x) { const low = Math.floor(x); return low + (this.next() < x - low ? 1 : 0); }
}
/** The turn that puts Z along a normal and keeps X level. */
export function turnOfNormal(n) { let x = [-n[1], n[0], 0]; x = len(x) > 1e-7 ? unit(x) : [-1, 0, 0]; const y = cross(n, x); return quatOfMat3([...x, ...y, ...n]); }
const F32 = Math.fround;
function strew(mesh, n, density, factor, pick, far) {
  const s = surfaceOf(mesh); const t = mesh.topo; const p = positions(mesh); const corner = ctxOf(mesh, 'CORNER'); const on = pick.isConst ? null : evaluate(pick, corner); if (pick.isConst && !pick.value) return null;
  const d = evaluate(density, corner); const f = factor && evaluate(factor, corner); const seed = Math.imul(n.s('Seed'), 5383843); let found = []; const count = s.tris.length / 3;
  for (let i = 0; i < count; i++) {
    const cs = [s.tris[i * 3], s.tris[i * 3 + 1], s.tris[i * 3 + 2]]; const [a, b, c] = cs.map((x) => pointAt(p, t.cornerVert[x])); const area = len(cross(sub(b, a), sub(c, a))) / 2;
    const often = far !== null ? (on ? 1 : 1) * d[cs[0]] : cs.reduce((sum, x) => sum + Math.max(0, d[x]) * (on && !on[x] ? 0 : 1), 0) / 3; const dice = new Dice(hash2(i, seed) | 0); const many = dice.whole(area * often);
    for (let k = 0; k < many; k++) { let [u, v] = [F32(dice.next()), F32(dice.next())]; if (F32(u + v) > 1) { u = F32(1 - u); v = F32(1 - v); } const w = [u, v, F32(F32(1 - u) - v)]; found.push({ tri: i, face: s.faceOf[i], corners: cs, w, at: blend3(a, b, c, w) }); }
  }
  if (far !== null) {
    if (far > 0) { const tree = pointTree(found.map((x) => x.at)); const gone = new Uint8Array(found.length); const r2 = far * far; void tree; const cell = new Map(); const at = (v) => Math.floor(v / far); found.forEach((x, i) => { const k = x.at.map(at).join(); if (cell.has(k)) cell.get(k).push(i); else cell.set(k, [i]); });
      found.forEach((x, i) => { if (gone[i]) return; const [a, b, c] = x.at.map(at); for (let q = -1; q < 2; q++) for (let r = -1; r < 2; r++) for (let z = -1; z < 2; z++) for (const j of cell.get(`${a + q},${b + r},${c + z}`) ?? []) if (j !== i && !gone[j]) { const e = sub(found[j].at, x.at); if (dot(e, e) <= r2) gone[j] = 1; } }); found.forEach((x, i) => { if (gone[i]) x.gone = true; }); }
    const stays = (x) => { if (x.gone) return false; const of = (c) => Math.max(0, f ? f[c] : 1) * (on && !on[c] ? 0 : 1); const want = of(x.corners[0]) * x.w[0] + of(x.corners[1]) * x.w[1] + of(x.corners[2]) * x.w[2]; return hash3(bitsOf(x.w[0]), bitsOf(x.w[1]), bitsOf(x.w[2])) * UNIT <= want; };
    // What goes is replaced by the last one left.
    for (let i = found.length - 1; i >= 0; i--) if (!stays(found[i])) { const last = found.pop(); if (i < found.length) found[i] = last; }
  }
  return found;
}
const triNormal = (a, b, c) => unit(cross(sub(b, a), sub(c, a)));
function scatter(n) {
  const poisson = n.p.distribute_method === 'POISSON'; const pick = n.f('Selection'); const [density, factor, far] = poisson ? [constant('VALUE', n.s('Density Max')), n.f('Density Factor'), n.s('Distance Min')] : [n.f('Density'), null, null];
  const [normal, turn] = [hidden(n, 'Normal', 'VECTOR'), hidden(n, 'Rotation', 'ROTATION')];
  const points = deep(n.geo('Mesh'), (set) => {
    const mesh = set.mesh; const none = { name: set.name }; if (!mesh?.topo.nf) return none; const found = strew(mesh, n, density, factor, pick, far); if (!found?.length) return none;
    const N = found.length; const t = mesh.topo; const at = new Float64Array(N * 3); found.forEach((x, i) => at.set(x.at, i * 3)); const attrs = new Map([['position', attrOf('POINT', 'VECTOR', at)], ['radius', attrOf('POINT', 'VALUE', new Float64Array(N).fill(0.05))]]);
    for (const [name, a] of mesh.attrs) {
      if (['position', 'material_index', 'sharp_face', 'sharp_edge', 'custom_normal', 'id'].includes(name) || a.domain === 'EDGE') continue; attrs.set(name, { ...a, domain: 'POINT', data: a.domain === 'FACE' ? gather(a.data, WIDTH[a.type], Int32Array.from(found, (x) => x.face)) : spread(a, found, a.domain === 'CORNER' ? (c) => c : (c) => t.cornerVert[c]) });
    }
    attrs.set('id', attrOf('POINT', 'INT', Int32Array.from(found, (x) => hash2(hash3(bitsOf(x.w[0]), bitsOf(x.w[1]), bitsOf(x.w[2])), x.tri))));
    if (n.wants('Normal') || n.wants('Rotation')) { const s = surfaceOf(mesh); const [a, b] = [new Float64Array(N * 3), new Float64Array(N * 4)]; const former = n.p.use_legacy_normal; const p = positions(mesh); const flat = !former && normalDomain(mesh) === 'FACE' ? meshNormals(mesh, 'FACE') : null; const cn = flat ? null : cornerNormals(mesh); void s; found.forEach((x, i) => { const v = former ? triNormal(...x.corners.map((c) => pointAt(p, t.cornerVert[c]))) : flat ? pointAt(flat, x.face) : unit(blend3(...x.corners.map((c) => pointAt(cn, c)), x.w)); a.set(v, i * 3); b.set(turnOfNormal(unit(v)), i * 4); }); if (n.wants('Normal')) attrs.set(normal.id, attrOf('POINT', 'VECTOR', a)); if (n.wants('Rotation')) attrs.set(turn.id, attrOf('POINT', 'ROTATION', b)); }
    return { name: set.name, points: pointsPart(N, attrs, []) };
  });
  return { Points: points, Normal: normal.field, Rotation: turn.field };
}

export const sampleNodes = {
  [`${G}Proximity`]: proximity, [`${G}Raycast`]: raycast, [`${G}SampleIndex`]: sampleIndex, [`${G}SampleNearest`]: sampleNearest, [`${G}SampleNearestSurface`]: sampleSurface, [`${G}SampleUVSurface`]: sampleUV, [`${G}DistributePointsOnFaces`]: scatter,
};
export { PARTS, add, hash1, joinParts, meshNormals, normalDomain, realizeSet, scale, setOf, selected };
