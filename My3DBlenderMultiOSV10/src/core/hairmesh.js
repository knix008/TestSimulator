// How hair curves and point clouds look: round strands and balls in one mesh, so that drawing, rendering, modifiers and files all know what to do with them.
// What is named on points and curves comes along on the vertices. `_parts` (the geometry it was made of) and `_strands` (which faces belong to which
// curve) ride along for geometry nodes and shaders; neither is kept in a file.
import { curveCount, cyclicOf, drawnLayout, drawnPoints, numberAt, settleHandles, toDrawn } from './gn/curves.js';
import { domainSize, positions } from './gn/geometry.js';
import { STORED_AS, WIDTH } from './gn/types.js';
import { partOf } from './haircurves.js';
import { createMesh } from './mesh.js';

const DRAWN = 0.01;
const OWN = new Set(['position', 'material_index', 'curve_type', 'handle_left', 'handle_right', 'handle_type_left', 'handle_type_right', 'cyclic', 'resolution', 'nurbs_order', 'nurbs_weight', 'knots_mode', 'normal_mode']);
const balls = [];
/** A ball of radius 1 from an octahedron, each triangle split `level` times. */
function ballOf(level) {
  if (balls[level]) return balls[level]; const verts = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]; let faces = [[4, 0, 2], [4, 2, 1], [4, 1, 3], [4, 3, 0], [5, 2, 0], [5, 1, 2], [5, 3, 1], [5, 0, 3]];
  for (let s = 0; s < level; s++) {
    const mid = new Map(); const half = (a, b) => { const k = a < b ? `${a}_${b}` : `${b}_${a}`; if (!mid.has(k)) { const v = verts[a].map((x, i) => x + verts[b][i]); const l = Math.hypot(...v); mid.set(k, verts.push(v.map((x) => x / l)) - 1); } return mid.get(k); };
    faces = faces.flatMap(([a, b, c]) => { const [x, y, z] = [half(a, b), half(b, c), half(c, a)]; return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]]; });
  }
  return (balls[level] = { verts, faces });
}

/** One mesh of { curves?, points? }; its `materials` are the ids faceMat counts. */
export function partsToMesh(set, { sides = 0 } = {}) {
  const [verts, faces, faceMat, uvs, strands, materials] = [[], [], [], [], [], []]; const from = []; let anyUV = false;
  const slotOf = (part) => { const own = (part.materials ?? []).map((m) => { const i = materials.indexOf(m); return i < 0 ? materials.push(m) - 1 : i; }); const a = part.attrs.get('material_index'); return (i) => { const k = a ? Math.max(0, Number(a.data[i])) : 0; return own.length ? own[Math.min(k, own.length - 1)] : k; }; };
  const drawn = set.curves && curveCount(set.curves) ? settleHandles(set.curves) : null;
  if (drawn) {
    const at = drawnPoints(drawn); const L = drawnLayout(drawn); const cyc = cyclicOf(drawn); const total = at.length / 3; const radius = toDrawn(drawn, Float64Array.from(numberAt(drawn, 'radius', DRAWN)), 1); const slot = slotOf(drawn);
    const k = sides || (total > 40000 ? 3 : total > 6000 ? 4 : total > 2000 ? 6 : 8); const uv = drawn.attrs.get('surface_uv_coordinate'); if (uv) anyUV = true; const place = (i) => [at[i * 3], at[i * 3 + 1], at[i * 3 + 2]];
    for (let c = 0; c < curveCount(drawn); c++) {
      const [a, b] = [L.start[c], L.start[c + 1]]; const n = b - a; if (n < 1) continue; const round = Boolean(cyc[c]) && n > 2; const base = verts.length; const face0 = faces.length; let normal = null; let long = 0; const along = [0];
      for (let i = 0; i < n; i++) {
        const here = place(a + i); const prev = place(a + (i ? i - 1 : round ? n - 1 : 0)); const next = place(a + (i + 1 < n ? i + 1 : round ? 0 : n - 1)); if (i) { long += Math.hypot(here[0] - prev[0], here[1] - prev[1], here[2] - prev[2]); along.push(long); }
        let t = [next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]]; const l = Math.hypot(t[0], t[1], t[2]); t = l > 1e-12 ? [t[0] / l, t[1] / l, t[2] / l] : [0, 0, 1];
        // The frame is carried along the strand, so that it never twists on its own.
        if (!normal) normal = Math.abs(t[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]; const d = normal[0] * t[0] + normal[1] * t[1] + normal[2] * t[2]; normal = [normal[0] - t[0] * d, normal[1] - t[1] * d, normal[2] - t[2] * d]; let m = Math.hypot(normal[0], normal[1], normal[2]);
        if (m < 1e-6) { normal = Math.abs(t[0]) < 0.9 ? [0, t[2], -t[1]] : [-t[2], 0, t[0]]; m = Math.hypot(normal[0], normal[1], normal[2]); } normal = [normal[0] / m, normal[1] / m, normal[2] / m];
        const side = [t[1] * normal[2] - t[2] * normal[1], t[2] * normal[0] - t[0] * normal[2], t[0] * normal[1] - t[1] * normal[0]]; const r = Math.max(0, radius[a + i]);
        for (let q = 0; q < k; q++) { const w = (q / k) * Math.PI * 2; const [x, y] = [Math.cos(w) * r, Math.sin(w) * r]; verts.push([here[0] + normal[0] * x + side[0] * y, here[1] + normal[1] * x + side[1] * y, here[2] + normal[2] * x + side[2] * y]); from.push(a + i, c); }
      }
      const mat = slot(c); const add = (f) => { faces.push(f); faceMat.push(mat); uvs.push(uv ? f.map(() => [uv.data[c * 3], uv.data[c * 3 + 1]]) : null); };
      for (let i = 0; i + 1 < n + (round ? 1 : 0); i++) { const [p, q] = [base + i * k, base + ((i + 1) % n) * k]; for (let s = 0; s < k; s++) { const u = (s + 1) % k; add([p + s, p + u, q + u, q + s]); } }
      if (!round && n > 1) { add(Array.from({ length: k }, (_, s) => base + k - 1 - s)); add(Array.from({ length: k }, (_, s) => base + (n - 1) * k + s)); }
      strands.push({ curve: c, first: face0, count: faces.length - face0, base, sides: k, length: long, along, radius: radius[a] });
    }
  }
  const split = verts.length; const points = set.points?.n ? set.points : null;
  if (points) {
    const p = positions(points); const r = numberAt(points, 'radius', DRAWN); const slot = slotOf(points); const ball = ballOf(points.n > 4000 ? 0 : points.n > 400 ? 1 : 2);
    for (let i = 0; i < points.n; i++) { const base = verts.length; for (const v of ball.verts) { verts.push([p[i * 3] + v[0] * r[i], p[i * 3 + 1] + v[1] * r[i], p[i * 3 + 2] + v[2] * r[i]]); from.push(i, i); } const mat = slot(i); for (const f of ball.faces) { faces.push([base + f[0], base + f[1], base + f[2]]); faceMat.push(mat); uvs.push(null); } }
  }
  const mesh = createMesh(verts, faces); mesh.smooth = true; if (faceMat.some(Boolean)) mesh.faceMat = faceMat; if (anyUV) mesh.uvs = uvs; if (materials.length) mesh.materials = materials;
  const attributes = {};
  for (const [part, lo, hi] of [[drawn, 0, split], [points, split, verts.length]]) for (const [name, a] of part?.attrs ?? []) {
    if (name.startsWith('.') || OWN.has(name) || a.type === 'MATRIX' || a.anon) continue;
    const w = WIDTH[a.type]; const values = attributes[name]?.values ?? Array(verts.length).fill(w === 1 ? 0 : Array(w).fill(0)); const curves = part.kind === 'curves'; const soft = curves && a.domain === 'POINT'; const data = soft ? toDrawn(part, Float64Array.from(a.data), w) : a.data; const snap = a.type === 'INT' || a.type === 'BOOLEAN'; const col = a.domain === 'POINT' ? 0 : 1; let seen = -1; let value = null;
    for (let v = lo; v < hi; v++) { const i = from[v * 2 + col]; if (i !== seen) { seen = i; value = w === 1 ? (snap ? Math.round(data[i]) : data[i]) : Array.from(data.subarray(i * w, i * w + w)); } values[v] = value; }
    attributes[name] = { domain: 'POINT', type: a.as && a.as !== 'FLOAT2' ? a.as : STORED_AS[a.type], values };
  }
  if (Object.keys(attributes).length) mesh.attributes = attributes;
  if (strands.length) Object.defineProperty(mesh, '_strands', { value: strands, enumerable: false }); Object.defineProperty(mesh, '_parts', { value: set, enumerable: false });
  return mesh;
}
/** The mesh a hair curves or point cloud object is shown as. */
export function hairMesh(obj) {
  // The lists of values are replaced when something changes them (scripts, which write into them, count `_rev` up), so the last mesh is good until then.
  const d = obj.data; const lists = [d.sizes, d._rev, ...Object.entries(d.attributes ?? {}).flatMap(([name, a]) => (name.startsWith('.') ? [] : [name, a.values, a.domain, a.type])), ...(obj.materials ?? [])]; const had = made.get(d);
  if (had && had.lists.length === lists.length && had.lists.every((x, i) => x === lists[i])) return Object.defineProperties({}, Object.getOwnPropertyDescriptors(had.mesh));
  const mesh = partsToMesh({ [obj.type === 'CURVES' ? 'curves' : 'points']: partOf(obj) }); made.set(d, { lists, mesh }); return mesh;
}
const made = new WeakMap();
/** How many elements each domain of a geometry has. */
export const sizesOf = (part) => Object.fromEntries((part.kind === 'curves' ? ['POINT', 'CURVE'] : ['POINT']).map((d) => [d, domainSize(part, d)]));

const spin = (x) => { let t = Math.imul(x ^ (x >>> 16), 0x45d9f3b); t = Math.imul(t ^ (t >>> 16), 0x45d9f3b); return ((t ^ (t >>> 16)) >>> 0) / 4294967296; };
/** What a material may ask about the strand or ball a face belongs to: per face the number of its entry in `infos`, to which they are added. */
export function strandInfos(mesh, matrix, infos) {
  const { curves, points } = mesh._parts ?? {}; if (!curves && !points) return null; const out = new Int32Array(mesh.faces.length); const e = matrix.elements; const size = Math.cbrt(Math.abs(matrix.determinant()));
  const turned = (v) => [e[0] * v[0] + e[4] * v[1] + e[8] * v[2], e[1] * v[0] + e[5] * v[1] + e[9] * v[2], e[2] * v[0] + e[6] * v[1] + e[10] * v[2]]; let at = 0;
  for (const s of mesh._strands ?? []) {
    const n = s.along.length; const k = s.sides; const random = spin(s.curve + 1); const ring = (i) => mesh.verts[s.base + (i % n) * k]; at = s.first + s.count;
    const put = (i) => { const [p, q] = [ring(i), ring(i + 1)]; const t = turned([q[0] - p[0], q[1] - p[1], q[2] - p[2]]); const l = Math.hypot(...t) || 1; infos.push({ hair: { intercept: s.length ? Math.min(1, (s.along[i] + (s.along[i + 1] ?? s.length)) / 2 / s.length) : 0, length: s.length * size, thickness: s.radius * 2 * size, random, tangent: t.map((x) => x / l) } }); return infos.length - 1; };
    const rows = Math.floor(s.count / k); for (let i = 0; i < rows; i++) out.fill(put(i), s.first + i * k, s.first + (i + 1) * k); if (s.count > rows * k) { const [first, last] = [out[s.first], out[s.first + rows * k - 1]]; out[s.first + rows * k] = first; out[s.first + rows * k + 1] = last; }
  }
  if (points) { const each = (mesh.faces.length - at) / points.n; const p = positions(points); const r = numberAt(points, 'radius', DRAWN); for (let i = 0; i < points.n; i++) { const c = turned([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]); infos.push({ particle: { index: i, random: spin(i + 1), age: 0, lifetime: 0, location: [c[0] + e[12], c[1] + e[13], c[2] + e[14]], size: r[i] * size, velocity: [0, 0, 0] } }); out.fill(infos.length - 1, at + i * each, at + (i + 1) * each); } }
  return out;
}
