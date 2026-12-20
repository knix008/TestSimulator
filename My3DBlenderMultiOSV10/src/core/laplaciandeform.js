// Laplacian Deform: the vertices of a group are held where they are put, and the rest of the surface follows with its
// details kept. How each vertex stands to its neighbours (differential coordinates with cotangent weights) is remembered
// when bound, turned along with the surface, and met again by least squares.
import { triangulateFace } from './mesh.js';

// ─────────────── sparse least squares

/** An order in which few new entries appear: halves by place, what joins them last, and so on inward. */
function dissect(links, place) {
  const out = [];
  const side = new Int32Array(links.length);
  let mark = 0;
  const go = (list) => {
    if (list.length <= 48) { for (const i of list) out.push(i); return; }
    const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (const i of list) for (let k = 0; k < 3; k++) { const x = place[i][k]; if (x < min[k]) min[k] = x; if (x > max[k]) max[k] = x; }
    const axis = [0, 1, 2].reduce((a, k) => (max[k] - min[k] > max[a] - min[a] ? k : a), 0);
    list.sort((a, b) => place[a][axis] - place[b][axis] || a - b);
    const half = list.length >> 1;
    const here = ++mark;
    for (let i = 0; i < half; i++) side[list[i]] = here;
    const [right, between] = [[], []];
    for (let i = half; i < list.length; i++) (links[list[i]].some((j) => side[j] === here) ? between : right).push(list[i]);
    go(list.slice(0, half));
    go(right);
    for (const i of between) out.push(i);
  };
  go(links.map((_, i) => i));
  return Int32Array.from(out);
}

/** K = C·Cᵀ for a symmetric positive K given as one Map of entries per row. Returns a solver for three columns at once. */
function factor(rows, place) {
  const n = rows.length;
  const order = dissect(rows.map((r) => [...r.keys()]), place);
  const at = new Int32Array(n);
  order.forEach((i, k) => { at[i] = k; });
  // The lower half in the new order, by row.
  const lower = Array.from(order, (i) => { const r = []; for (const [j, x] of rows[i]) if (at[j] <= at[i]) r.push([at[j], x]); return r; });
  const up = new Int32Array(n).fill(-1);
  const short = new Int32Array(n).fill(-1);
  for (let k = 0; k < n; k++) for (const [j] of lower[k]) for (let i = j; i !== -1 && i < k;) { const next = short[i]; short[i] = k; if (next === -1) up[i] = k; i = next; }
  const seen = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  const path = new Int32Array(n);
  /** Which columns row k has entries in, in the order they are worked out. */
  const reach = (k) => {
    let top = n;
    seen[k] = k;
    for (const [j] of lower[k]) {
      let len = 0;
      for (let i = j; seen[i] !== k; i = up[i]) { path[len++] = i; seen[i] = k; }
      while (len) stack[--top] = path[--len];
    }
    return top;
  };
  const count = new Int32Array(n).fill(1);
  for (let k = 0; k < n; k++) for (let t = reach(k); t < n; t++) count[stack[t]]++;
  const start = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) start[k + 1] = start[k] + count[k];
  const row = new Int32Array(start[n]);
  const value = new Float64Array(start[n]);
  const end = start.slice(0, n);
  const x = new Float64Array(n);
  seen.fill(-1);
  for (let k = 0; k < n; k++) {
    const top = reach(k);
    for (const [j, v] of lower[k]) x[j] = v;
    let d = x[k];
    x[k] = 0;
    for (let t = top; t < n; t++) {
      const i = stack[t];
      const l = x[i] / value[start[i]];
      x[i] = 0;
      for (let p = start[i] + 1; p < end[i]; p++) x[row[p]] -= value[p] * l;
      d -= l * l;
      row[end[i]] = k;
      value[end[i]++] = l;
    }
    if (!(d > 0)) return null;
    row[end[k]] = k;
    value[end[k]++] = Math.sqrt(d);
  }
  return (rhs) => {
    const y = [0, 1, 2].map((c) => Float64Array.from(order, (i) => rhs[i * 3 + c]));
    for (const b of y) {
      for (let k = 0; k < n; k++) { b[k] /= value[start[k]]; for (let p = start[k] + 1; p < end[k]; p++) b[row[p]] -= value[p] * b[k]; }
      for (let k = n - 1; k >= 0; k--) { for (let p = start[k] + 1; p < end[k]; p++) b[k] -= value[p] * b[row[p]]; b[k] /= value[start[k]]; }
    }
    return Array.from({ length: n }, (_, i) => [y[0][at[i]], y[1][at[i]], y[2][at[i]]]);
  };
}

// ─────────────── the surface at rest

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-30 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };

/** Every triangle counts the same for the normal of a corner, however large. */
function normalsOf(verts, tris) {
  const out = verts.map(() => [0, 0, 0]);
  for (const t of tris) { const n = unit(cross(sub(verts[t[1]], verts[t[0]]), sub(verts[t[2]], verts[t[0]]))); for (const i of t) for (let k = 0; k < 3; k++) out[i][k] += n[k]; }
  return out.map(unit);
}
/** Along the normal, along the surface towards a neighbour, and across both. */
function frameOf(p, to, n) { const e = sub(to, p); const along = dot(e, n); const u = unit([e[0] - along * n[0], e[1] - along * n[1], e[2] - along * n[2]]); return [n, u, cross(n, u)]; }

/** Triangles of the faces as they are bent now: a quad is cut the other way when its halves would fold onto each other. */
function cut(mesh) {
  const out = [];
  for (const f of mesh.faces) {
    if (f.length === 4) {
      const [a, b, c, d] = f.map((i) => mesh.verts[i]);
      const along = sub(c, a);
      const folded = dot(cross(sub(b, a), along), cross(sub(d, a), along)) > 0;
      if (folded) out.push([f[0], f[1], f[3]], [f[1], f[2], f[3]]); else out.push([f[0], f[1], f[2]], [f[0], f[2], f[3]]);
    } else for (const t of triangulateFace(mesh, f)) out.push([f[t[0]], f[t[1]], f[t[2]]]);
  }
  return out;
}

function prepare(rest, faces, tris, held) {
  const n = rest.length;
  const edges = rest.map(() => new Set());
  for (const f of faces) f.forEach((i, c) => { const j = f[(c + 1) % f.length]; edges[i].add(j); edges[j].add(i); });
  const weights = Array.from({ length: n }, () => new Map());
  const add = (i, j, w) => weights[i].set(j, (weights[i].get(j) ?? 0) + w);
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const [o, a, b] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
    const [u, v] = [sub(rest[a], rest[o]), sub(rest[b], rest[o])];
    const area = Math.hypot(...cross(u, v));
    const w = area > 1e-20 ? dot(u, v) / area : 0;
    add(a, b, w);
    add(b, a, w);
  }
  const laplacian = weights.map((list, i) => { const row = new Map(list); let sum = 0; for (const w of list.values()) sum += w; row.set(i, sum); for (const [j, w] of list) row.set(j, -w); return row; });
  const times = (verts) => laplacian.map((row) => { const d = [0, 0, 0]; for (const [j, w] of row) for (let k = 0; k < 3; k++) d[k] += w * verts[j][k]; return d; });
  // A piece nothing is held of stays where it comes from.
  const hold = new Float64Array(n);
  for (const i of held) hold[i] = 1;
  const seen = new Uint8Array(n);
  for (let s = 0; s < n; s++) if (!seen[s]) {
    const piece = [s];
    seen[s] = 1;
    for (let k = 0; k < piece.length; k++) for (const j of weights[piece[k]].keys()) if (!seen[j]) { seen[j] = 1; piece.push(j); }
    if (!piece.some((i) => hold[i])) for (const i of piece) hold[i] = 1;
  }
  const rows = Array.from({ length: n }, (_, i) => new Map([[i, hold[i]]]));
  for (const row of laplacian) for (const [a, x] of row) for (const [b, y] of row) rows[a].set(b, (rows[a].get(b) ?? 0) + x * y);
  const solve = factor(rows, rest);
  const normals = normalsOf(rest, tris);
  // Of the edges at a vertex, the one that leaves it flattest tells how the surface turns there.
  const guide = edges.map((list, i) => { let [best, least] = [-1, Infinity]; for (const j of [...list].sort((a, b) => a - b)) { const lean = Math.abs(dot(normals[i], unit(sub(rest[j], rest[i])))); if (lean < least) [best, least] = [j, lean]; } return best; });
  const detail = times(rest);
  const own = detail.map((d, i) => (guide[i] < 0 ? [0, 0, 0] : frameOf(rest[i], rest[guide[i]], normals[i]).map((axis) => dot(axis, d))));
  return { laplacian, hold, solve, guide, detail, own };
}

const prepared = new WeakMap();

/** The mesh's places with those of the group held and the rest following. `held` are the numbers of the vertices held. */
export function laplacianDeform(mesh, bound, held, iterations) {
  const rest = bound?.verts;
  if (rest?.length !== mesh.verts.length || !held.length || !mesh.faces.length) return mesh.verts;
  const tris = cut(mesh);
  const key = `${held.join()}|${tris.join()}`;
  let ready = prepared.get(bound);
  if (ready?.key !== key) prepared.set(bound, ready = { key, ...prepare(rest, mesh.faces, tris, held) });
  if (!ready.solve) return mesh.verts;
  const { laplacian, hold, guide } = ready;
  const fit = (detail) => {
    const rhs = new Float64Array(rest.length * 3);
    laplacian.forEach((row, i) => { for (const [j, w] of row) for (let k = 0; k < 3; k++) rhs[j * 3 + k] += w * detail[i][k]; });
    mesh.verts.forEach((p, i) => { if (hold[i]) for (let k = 0; k < 3; k++) rhs[i * 3 + k] += p[k]; });
    return ready.solve(rhs);
  };
  let verts = fit(ready.detail);
  for (let it = 0; it < iterations; it++) {
    const normals = normalsOf(verts, tris);
    verts = fit(ready.own.map((d, i) => {
      if (guide[i] < 0) return d;
      const [n, u, c] = frameOf(verts[i], verts[guide[i]], normals[i]);
      return [0, 1, 2].map((k) => n[k] * d[0] + u[k] * d[1] + c[k] * d[2]);
    }));
  }
  return verts;
}

/** The vertices the group holds: those with any weight in it, or with less than all of it when turned round. */
export function heldBy(mesh, mod) {
  const w = mesh.vgroups?.find((g) => g.name === mod.vertexGroup)?.w;
  if (!w) return [];
  return mesh.verts.reduce((list, _, i) => { if ((mod.invertGroup ? 1 - (w[i] ?? 0) : w[i] ?? 0) > 0) list.push(i); return list; }, []);
}
