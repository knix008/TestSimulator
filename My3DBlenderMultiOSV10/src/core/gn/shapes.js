// The mesh primitives, counted the way trees expect: vertices, edges and faces in a fixed order, and a UV map.
import { attrOf, edgesOfFaces, meshPart, startsOf, Topo } from './geometry.js';

/** Edges of faces, found corner by corner from the last one round. */
export function walkEdges(nv, faceStart, cornerVert) {
  const map = new Map(); const ends = []; const cornerEdge = new Int32Array(cornerVert.length);
  for (let f = 0; f < faceStart.length - 1; f++) {
    let p = faceStart[f + 1] - 1;
    for (let c = faceStart[f]; c < faceStart[f + 1]; c++) { const [a, b] = [cornerVert[p], cornerVert[c]]; const k = a < b ? a * nv + b : b * nv + a; let e = map.get(k); if (e === undefined) { e = map.size; map.set(k, e); ends.push(Math.min(a, b), Math.max(a, b)); } cornerEdge[p] = e; p = c; }
  }
  return { edges: Int32Array.from(ends), cornerEdge };
}
/** A flat-shaded mesh from lists. Without `edges` they are found from the faces. uv: two numbers a corner. */
export function shape(position, faces, edges = null, uv = null, flat = true) {
  const p = Float64Array.from(position); const nv = p.length / 3; const faceStart = startsOf(faces.map((f) => f.length)); const cornerVert = Int32Array.from(faces.flat());
  const e = edges ? edgesOfFaces(nv, faceStart, cornerVert, Int32Array.from(edges)) : walkEdges(nv, faceStart, cornerVert);
  const mesh = meshPart(new Topo(nv, e.edges, faceStart, cornerVert, e.cornerEdge), p, { materials: [null], attrs: flat && faces.length ? new Map([['sharp_face', attrOf('FACE', 'BOOLEAN', new Uint8Array(faces.length).fill(1))]]) : new Map() });
  let map = null; if (uv) { map = new Float64Array(cornerVert.length * 3); for (let i = 0; i < cornerVert.length; i++) { map[i * 3] = uv[i * 2]; map[i * 3 + 1] = uv[i * 2 + 1]; } }
  return { mesh, uv: map };
}

export function line(count, start, step) {
  const p = []; const e = []; for (let i = 0; i < count; i++) { p.push(start[0] + step[0] * i, start[1] + step[1] * i, start[2] + step[2] * i); if (i) e.push(i - 1, i); }
  return shape(p, [], e);
}
export function grid(nx, ny, sx, sy) {
  const p = []; const e = []; const faces = []; const uv = []; const [ex, ey] = [nx - 1, ny - 1];
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) p.push(ex ? -sx / 2 + (sx * x) / ex : 0, ey ? -sy / 2 + (sy * y) / ey : 0, 0);
  for (let x = 0; x < nx; x++) for (let y = 0; y < ey; y++) e.push(x * ny + y, x * ny + y + 1);
  for (let y = 0; y < ny; y++) for (let x = 0; x < ex; x++) e.push(x * ny + y, (x + 1) * ny + y);
  for (let x = 0; x < ex; x++) for (let y = 0; y < ey; y++) { const v = x * ny + y; faces.push([v, v + ny, v + ny + 1, v + 1]); uv.push(x / ex, y / ey, (x + 1) / ex, y / ey, (x + 1) / ex, (y + 1) / ey, x / ex, (y + 1) / ey); }
  return shape(p, faces, e, uv);
}
/** A box of size s, round the middle, with nx × ny × nz vertices along it. */
export function cuboid([sx, sy, sz], nx, ny, nz) {
  const many = [nx, ny, nz].filter((n) => n > 1).length;
  if (many < 2) { const k = nx > 1 ? 0 : ny > 1 ? 1 : 2; const n = [nx, ny, nz][k]; const s = [sx, sy, sz][k]; const [a, d] = [[0, 0, 0], [0, 0, 0]]; if (n > 1) { a[k] = -s / 2; d[k] = s / (n - 1); } return line(n, a, d); }
  if (many === 2) {
    const g = nz === 1 ? grid(nx, ny, sx, sy) : ny === 1 ? grid(nx, nz, sx, sz) : grid(nz, ny, sz, sy); const p = g.mesh.attrs.get('position').data;
    if (nz > 1) for (let i = 0; i < p.length; i += 3) { if (ny === 1) { p[i + 2] = p[i + 1]; p[i + 1] = 0; } else { p[i + 2] = -p[i]; p[i] = 0; } }
    return g;
  }
  const [ex, ey, ez] = [nx - 1, ny - 1, nz - 1]; const p = []; const id = new Map();
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (z === 0 || z === ez || y === 0 || y === ey || x === 0 || x === ex) { id.set((z * ny + y) * nx + x, p.length / 3); p.push(-sx / 2 + (sx * x) / ex, -sy / 2 + (sy * y) / ey, -sz / 2 + (sz * z) / ez); }
  const at = (x, y, z) => id.get((z * ny + y) * nx + x); const faces = []; const uv = [];
  const face = (list, map) => { faces.push(list.map((v) => at(...v))); for (const v of list) uv.push(...map(v[0] / ex, v[1] / ey, v[2] / ez)); };
  for (let y = 0; y < ey; y++) for (let x = 0; x < ex; x++) face([[x, y, 0], [x, y + 1, 0], [x + 1, y + 1, 0], [x + 1, y, 0]], (a, b) => [0.25 + a / 4, 0.375 - b / 4]);
  for (let z = 0; z < ez; z++) for (let x = 0; x < ex; x++) face([[x, 0, z], [x + 1, 0, z], [x + 1, 0, z + 1], [x, 0, z + 1]], (a, b, c) => [0.25 + a / 4, 0.375 + c / 4]);
  for (let y = 0; y < ey; y++) for (let x = 0; x < ex; x++) face([[x, y, ez], [x + 1, y, ez], [x + 1, y + 1, ez], [x, y + 1, ez]], (a, b) => [0.25 + a / 4, 0.625 + b / 4]);
  for (let z = 0; z < ez; z++) for (let x = 0; x < ex; x++) face([[x, ey, z], [x, ey, z + 1], [x + 1, ey, z + 1], [x + 1, ey, z]], (a, b, c) => [1 - a / 4, 0.375 + c / 4]);
  for (let z = 0; z < ez; z++) for (let y = 0; y < ey; y++) face([[0, y, z], [0, y, z + 1], [0, y + 1, z + 1], [0, y + 1, z]], (a, b, c) => [0.25 - b / 4, 0.375 + c / 4]);
  for (let z = 0; z < ez; z++) for (let y = 0; y < ey; y++) face([[ex, y, z], [ex, y + 1, z], [ex, y + 1, z + 1], [ex, y, z + 1]], (a, b, c) => [0.5 + b / 4, 0.375 + c / 4]);
  return shape(p, faces, null, uv);
}
export function boxMesh(min, max) { const { mesh, uv } = cuboid([max[0] - min[0], max[1] - min[1], max[2] - min[2]], 2, 2, 2); const p = mesh.attrs.get('position').data; for (let i = 0; i < p.length; i++) p[i] += (min[i % 3] + max[i % 3]) / 2; mesh.attrs.set('uv_map', attrOf('CORNER', 'VECTOR', uv, 'FLOAT2')); mesh.materials = []; return mesh; }

export function circle(n, r, fill) {
  const p = []; const e = []; for (let i = 0; i < n; i++) { const a = (i * 2 * Math.PI) / n; p.push(r * Math.cos(a), r * Math.sin(a), 0); e.push(i, (i + 1) % n); }
  const round = Array.from({ length: n }, (_, i) => i);
  if (fill === 'NGON') return shape(p, [round], e);
  if (fill !== 'TRIANGLE_FAN') return shape(p, [], e);
  p.push(0, 0, 0); for (const i of round) e.push(n, i);
  return shape(p, round.map((i) => [i, (i + 1) % n, n]), e);
}
export function uvSphere(radius, n, rings) {
  const p = [0, 0, radius]; const e = []; const faces = []; const uv = []; const last = n * (rings - 1) + 1; const id = (r, i) => 1 + (r - 1) * n + (i % n);
  for (let r = 1; r < rings; r++) { const phi = (r * Math.PI) / rings; for (let i = 0; i < n; i++) { const a = ((i + 1) * 2 * Math.PI) / n; p.push(radius * Math.sin(phi) * Math.cos(a), radius * Math.sin(phi) * Math.sin(a), radius * Math.cos(phi)); } }
  p.push(0, 0, -radius);
  for (let i = 0; i < n; i++) e.push(0, 1 + i);
  for (let r = 1; r < rings; r++) { for (let i = 0; i < n; i++) e.push(id(r, i), id(r, i + 1)); if (r < rings - 1) for (let i = 0; i < n; i++) e.push(id(r, i), id(r + 1, i)); }
  for (let i = 0; i < n; i++) e.push(last, id(rings - 1, i));
  for (let i = 0; i < n; i++) { faces.push([0, id(1, i), id(1, i + 1)]); uv.push((i + 0.5) / n, 0, i / n, 1 / rings, (i + 1) / n, 1 / rings); }
  for (let r = 1; r < rings - 1; r++) for (let i = 0; i < n; i++) { faces.push([id(r, i), id(r + 1, i), id(r + 1, i + 1), id(r, i + 1)]); uv.push(i / n, r / rings, i / n, (r + 1) / rings, (i + 1) / n, (r + 1) / rings, (i + 1) / n, r / rings); }
  for (let i = 0; i < n; i++) { faces.push([last, id(rings - 1, i + 1), id(rings - 1, i)]); uv.push((i + 0.5) / n, 1, (i + 1) / n, 1 - 1 / rings, i / n, 1 - 1 / rings); }
  return shape(p, faces, e, uv);
}

/** Cones, cylinders and both at once. Also which elements make the top, the bottom and the side. */
export function cone({ radiusTop, radiusBottom, depth, segments: n, side, fillSegments, fill }) {
  const [tip, foot] = [radiusTop === 0, radiusBottom === 0];
  if (tip && foot) { const { mesh } = line(side + 1, [0, 0, depth], [0, 0, -depth / side]); const none = () => ({ domain: 'POINT', data: new Uint8Array(side + 1) }); return { mesh, uv: new Float64Array(0), top: none(), bottom: none(), wall: none() }; }
  const F = fill === 'NONE' ? 1 : fillSegments; const fan = fill === 'TRIANGLE_FAN'; const p = []; const e = []; const faces = []; const uv = []; const where = [];
  const turn = Array.from({ length: n }, (_, i) => [Math.cos((i * 2 * Math.PI) / n), Math.sin((i * 2 * Math.PI) / n)]);
  // Rings from the top down: radius, height; and how the strip under each is mapped.
  const rings = [];
  if (!tip) for (let k = 1; k <= F; k++) rings.push({ r: (radiusTop * k) / F, z: depth, region: 'top', t: k / F });
  for (let j = 1; j <= side; j++) { if (j === side && foot) break; rings.push({ r: radiusTop + ((radiusBottom - radiusTop) * j) / side, z: depth - (depth * j) / side, region: 'side', t: j / side }); }
  if (!foot) for (let k = F - 1; k >= 1; k--) rings.push({ r: (radiusBottom * k) / F, z: 0, region: 'bottom', t: k / F });
  const head = tip || fan; const tail = foot || fan; const first = head ? 1 : 0; const id = (r, i) => first + r * n + (i % n);
  if (head) p.push(0, 0, depth);
  for (const { r, z } of rings) for (const [c, s] of turn) p.push(r * c, r * s, z);
  const end = p.length / 3; if (tail) p.push(0, 0, 0);
  if (head) for (let i = 0; i < n; i++) e.push(0, 1 + i);
  rings.forEach((_, r) => { for (let i = 0; i < n; i++) e.push(id(r, i), id(r, i + 1)); if (r + 1 < rings.length) for (let i = 0; i < n; i++) e.push(id(r, i), id(r + 1, i)); });
  if (tail) for (let i = 0; i < n; i++) e.push(id(rings.length - 1, i), end);
  const left = (i, t) => [0.25 + 0.225 * t * turn[i % n][0], 0.25 + 0.225 * t * turn[i % n][1]]; const right = (i, t) => [0.75 + 0.225 * t * turn[i % n][0], 0.25 + 0.225 * t * turn[i % n][1]];
  const low = fill === 'NONE' ? 0 : 0.5; const outer = (k) => (rings[k].region === 'top' && rings[k].t === 1 ? 0 : rings[k].t);
  const add = (list, map, part) => { faces.push(list); uv.push(...map); where.push(part); };
  if (head) { const wall = tip; const t = rings[0].t; for (let i = 0; i < n; i++) add([id(0, i), id(0, i + 1), 0], [...left(i, t), ...left(i + 1, t), 0.25, 0.25], wall ? 'side' : 'top'); } else if (fill === 'NGON') add(turn.map((_, i) => id(0, i)), turn.flatMap((_, i) => left(i, rings[0].t)), 'top');
  for (let r = 0; r + 1 < rings.length; r++) {
    const [a, b] = [rings[r], rings[r + 1]];
    for (let i = 0; i < n; i++) {
      const list = [id(r, i), id(r + 1, i), id(r + 1, i + 1), id(r, i + 1)]; const four = (m, x, y) => [...m(i, x), ...m(i, y), ...m(i + 1, y), ...m(i + 1, x)];
      if (b.region === 'top') add(list, four(left, a.t, b.t), 'top');
      else if (b.region === 'bottom') add(list, four(right, a.region === 'bottom' ? a.t : 1, b.t), 'bottom');
      else if (tip) add(list, four(left, a.t, b.t), 'side');
      else if (foot) add(list, four(right, 1 - outer(r), 1 - b.t), 'side');
      else { const [y0, y1] = [low + (1 - low) * outer(r), low + (1 - low) * b.t]; add(list, [i / n, y0, i / n, y1, (i + 1) / n, y1, (i + 1) / n, y0], 'side'); }
    }
  }
  const z = rings.length - 1; const near = foot ? 1 - outer(z) : rings[z].region === 'bottom' ? rings[z].t : 1;
  if (tail) for (let i = 0; i < n; i++) add([id(z, i), end, id(z, i + 1)], [...right(i, near), 0.75, 0.25, ...right(i + 1, near)], foot ? 'side' : 'bottom'); else if (fill === 'NGON') { const back = turn.map((_, i) => n - 1 - i); add(back.map((i) => id(z, i)), back.flatMap((i) => right(i, near)), 'bottom'); }
  const nv = p.length / 3; const points = (from, to) => { const data = new Uint8Array(nv); data.fill(1, from, to); return { domain: 'POINT', data }; }; const of = (part) => ({ domain: 'FACE', data: Uint8Array.from(where, (w) => (w === part ? 1 : 0)) });
  return { ...shape(p, faces, e, uv), top: tip ? points(0, 1) : fill === 'NONE' ? points(first, first + n) : of('top'), bottom: foot ? points(end, end + 1) : fill === 'NONE' ? points(end - n, end) : of('bottom'), wall: of('side') };
}

// An icosahedron; its edges and faces in the order the finer ones are cut from.
const ICO = { p: [0, 0, -200, 144.72, -105.144, -89.443, -55.277, -170.128, -89.443, -178.885, 0, -89.443, -55.277, 170.128, -89.443, 144.72, 105.144, -89.443, 55.277, -170.128, 89.443, -144.72, -105.144, 89.443, -144.72, 105.144, 89.443, 55.277, 170.128, 89.443, 178.885, 0, 89.443, 0, 0, 200],
  f: [[0, 1, 2], [1, 0, 5], [0, 2, 3], [0, 3, 4], [0, 4, 5], [1, 5, 10], [2, 1, 6], [3, 2, 7], [4, 3, 8], [5, 4, 9], [1, 10, 6], [2, 6, 7], [3, 7, 8], [4, 8, 9], [5, 9, 10], [6, 10, 11], [7, 6, 11], [8, 7, 11], [9, 8, 11], [10, 9, 11]],
  e: [2, 0, 0, 1, 1, 2, 5, 1, 0, 5, 3, 0, 2, 3, 4, 0, 3, 4, 4, 5, 10, 1, 5, 10, 6, 2, 1, 6, 7, 3, 2, 7, 8, 4, 3, 8, 9, 5, 4, 9, 10, 6, 6, 7, 7, 8, 8, 9, 9, 10, 11, 6, 10, 11, 11, 7, 11, 8, 11, 9], 
  uv: [4, 0, 6, 1, 2, 1, 6, 1, 8, 0, 10, 1, 20, 0, 22, 1, 18, 1, 16, 0, 18, 1, 14, 1, 12, 0, 14, 1, 10, 1, 6, 1, 10, 1, 8, 2, 2, 1, 6, 1, 4, 2, 18, 1, 22, 1, 20, 2, 14, 1, 18, 1, 16, 2, 10, 1, 14, 1, 12, 2, 6, 1, 8, 2, 4, 2, 2, 1, 4, 2, 0, 2, 18, 1, 20, 2, 16, 2, 14, 1, 16, 2, 12, 2, 10, 1, 12, 2, 8, 2, 4, 2, 8, 2, 6, 3, 0, 2, 4, 2, 2, 3, 16, 2, 20, 2, 18, 3, 12, 2, 16, 2, 14, 3, 8, 2, 12, 2, 10, 3] };
const V_STEP = 0.1574606;
export function icoSphere(radius, level) {
  const n = 2 ** (level - 1) - 1; const N = n + 1; const p = ICO.p.map((x) => (x / 200) * radius); const uv = [];
  if (level === 1) { ICO.f.forEach((_, f) => { for (let k = 0; k < 3; k++) uv.push(ICO.uv[f * 6 + k * 2] / 22, ICO.uv[f * 6 + k * 2 + 1] * V_STEP); }); return shape(p, ICO.f, ICO.e, uv); }
  const out = []; const put = (q) => out.push(q) - 1;
  for (let i = 0; i < 12; i++) put([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
  /** m points between two, one after the other. */
  const cut = (a, b, m) => { const list = []; let from = a; for (let k = 0; k < m; k++) { const t = 1 / (m + 1 - k); const [x, y] = [out[from], out[b]]; from = put([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]); list.push(from); } return list; };
  const kept = []; const pieces = []; const between = new Map();
  for (let i = 0; i < 60; i += 2) { const [a, b] = [ICO.e[i], ICO.e[i + 1]]; const list = cut(a, b, n); between.set(`${a}_${b}`, list); between.set(`${b}_${a}`, [...list].reverse()); kept.push(list[n - 1], b); let from = a; for (const v of list) { pieces.push(from, v); from = v; } }
  const edges = [...kept, ...pieces]; const faces = new Array(20); const marks = new Array(20);
  for (let f = 19; f >= 0; f--) {
    const [a, b, c] = ICO.f[f]; const ac = between.get(`${a}_${c}`); const ab = between.get(`${a}_${b}`); const bc = between.get(`${b}_${c}`);
    // Rows from corner c to the side between a and b.
    const rows = [[c]];
    for (let r = 1; r <= n; r++) { const [x, y] = [ac[n - r], bc[n - r]]; const mid = cut(x, y, r - 1); const row = [x, ...mid, y]; rows.push(row); edges.push(row[r - 1], row[r]); for (let k = 0; k < r - 1; k++) edges.push(row[k], row[k + 1]); }
    rows.push([a, ...ab, b]);
    for (let r = 1; r <= n; r++) for (let k = 0; k <= r; k++) { if (k === 0) edges.push(rows[r][0], rows[r + 1][1]); else if (k === r) edges.push(rows[r][r], rows[r + 1][r]); else edges.push(rows[r][k], rows[r + 1][k], rows[r][k], rows[r + 1][k + 1]); }
    const face = (list) => [list.map(([r, k]) => rows[r][k]), list.map(([r, k]) => [f, (r - k) / N, k / N, (N - r) / N])]; const add = (list) => { const [v, m] = face(list); faces.push(v); marks.push(m); };
    [faces[f], marks[f]] = face([[N, 0], [N, 1], [N - 1, 0]]);
    for (let r = 1; r <= n; r++) add([[r, 0], [r, 1], [r - 1, 0]]);
    for (let r = 1; r <= n; r++) for (let k = 1; k <= r; k++) { add([[r, k - 1], [r + 1, k], [r, k]]); add([[r + 1, k], [r + 1, k + 1], [r, k]]); }
  }
  for (const m of marks) for (const [f, x, y, z] of m) for (let k = 0; k < 2; k++) { const s = k ? V_STEP : 1 / 22; uv.push((ICO.uv[f * 6 + k] * x + ICO.uv[f * 6 + 2 + k] * y + ICO.uv[f * 6 + 4 + k] * z) * s); }
  return shape(out.flatMap((q) => { const l = radius / Math.hypot(...q); return [q[0] * l, q[1] * l, q[2] * l]; }), faces, edges, uv);
}
