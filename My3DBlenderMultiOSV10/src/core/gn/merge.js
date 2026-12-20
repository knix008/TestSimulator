// Points and vertices that lie close together made one.
import { mixing, pickIndex, positions, startsOf, Topo } from './geometry.js';
import { WIDTH } from './types.js';

/** For each element the one it becomes: of those near each other the first. `list`: the only ones that take part. */
function nearGroups(pos, n, list, far, order = null) {
  const to = new Int32Array(n).fill(-1); const p = new Float64Array(list.length * 3);
  for (let i = 0; i < list.length; i++) for (let k = 0; k < 3; k++) p[i * 3 + k] = pos[list[i] * 3 + k];
  const grid = new Map(); const size = Math.max(far, 1e-9); const cell = (x) => Math.floor(x / size);
  for (let i = 0; i < list.length; i++) { const k = `${cell(p[i * 3])},${cell(p[i * 3 + 1])},${cell(p[i * 3 + 2])}`; const g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]); }
  const r2 = far * far * (1 + 1e-6);
  for (let o = 0; o < list.length; o++) {
    const i = order ? order[o] : o; if (to[list[i]] >= 0) continue;
    const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]; const [cx, cy, cz] = [cell(x), cell(y), cell(z)];
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const j of grid.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
      if (j === i || to[list[j]] >= 0) continue;
      if ((p[j * 3] - x) ** 2 + (p[j * 3 + 1] - y) ** 2 + (p[j * 3 + 2] - z) ** 2 <= r2) { to[list[j]] = list[i]; to[list[i]] = list[i]; }
    }
  }
  for (let i = 0; i < n; i++) if (to[i] < 0) to[i] = i;
  return to;
}
/** Points in the order of a tree that halves them along X, Y, Z in turn. */
function halves(pos, list) {
  const at = Int32Array.from({ length: list.length }, (_, i) => i); const co = (k, axis) => pos[list[at[k]] * 3 + axis];
  const swap = (a, b) => { const t = at[a]; at[a] = at[b]; at[b] = t; };
  const split = (from, to, axis) => {
    if (to - from < 2) return; const mid = from + ((to - from) >> 1); let [low, high] = [from, to - 1];
    while (high > low) {
      const x = co(high, axis); let [i, j] = [low - 1, high];
      for (;;) { while (co(++i, axis) < x); while (--j > low && co(j, axis) > x); if (i >= j) break; swap(i, j); }
      swap(i, high); if (i >= mid) high = i - 1; if (i <= mid) low = i + 1;
    }
    split(from, mid, (axis + 1) % 3); split(mid + 1, to, (axis + 1) % 3);
  };
  split(0, list.length, 0); return at;
}
/** Along edges only (those `only` lets through): ends closer than that become one, in the middle, and may draw the next one in. */
function edgeGroups(mesh, list, far, only = null) {
  const { nv, ne, edges } = mesh.topo; const on = new Uint8Array(nv); for (const v of list) on[v] = 1;
  const to = Int32Array.from({ length: nv }, (_, i) => i); const at = positions(mesh).slice(); const size = new Int32Array(nv).fill(1);
  const root = (v) => { while (to[v] !== v) v = to[v]; return v; };
  for (let e = 0; e < ne; e++) {
    if (!on[edges[e * 2]] || !on[edges[e * 2 + 1]] || (only && !only(e))) continue;
    let [a, b] = [root(edges[e * 2]), root(edges[e * 2 + 1])]; if (a === b) continue; if (a > b) [a, b] = [b, a];
    let d = 0; for (let k = 0; k < 3; k++) d += (at[a * 3 + k] - at[b * 3 + k]) ** 2; if (d > far * far) continue;
    const sum = size[a] + size[b]; for (let k = 0; k < 3; k++) at[a * 3 + k] = (at[a * 3 + k] * size[a] + at[b * 3 + k] * size[b]) / sum;
    size[a] = sum; to[b] = a;
  }
  for (let v = 0; v < nv; v++) to[v] = root(v);
  return to;
}
/** Columns with groups of rows made one: means, the largest whole number or any flag. `cut`: byte colours lose what is over a whole step, as with points. */
function meld(attrs, domain, starts, items, cut = false) {
  const out = []; const n = starts.length - 1;
  for (const [name, a] of attrs) {
    if (a.domain !== domain) continue;
    const own = WIDTH[a.type]; const { w, data: from, back } = mixing(a, cut); const sum = new Float64Array(n * w);
    for (let i = 0; i < n; i++) { const [s, e] = [starts[i], starts[i + 1]]; for (let j = s; j < e; j++) for (let k = 0; k < w; k++) sum[i * w + k] += from[items[j] * w + k] / (e - s); }
    const data = back(sum);
    for (let i = 0; i < n; i++) if (starts[i + 1] - starts[i] === 1 || name === 'id') for (let k = 0; k < own; k++) data[i * own + k] = a.data[items[starts[i]] * own + k];
    out.push([name, { ...a, data }]);
  }
  return out;
}
/** Rows by the new element they go to. */
function rowsOf(to) {
  const kept = []; const number = new Int32Array(to.length).fill(-1); for (let i = 0; i < to.length; i++) if (to[i] === i) { number[i] = kept.length; kept.push(i); }
  const map = to.map((i) => number[i]); const starts = new Int32Array(kept.length + 1); for (const m of map) starts[m + 1]++; for (let i = 0; i < kept.length; i++) starts[i + 1] += starts[i];
  const at = starts.slice(); const items = new Int32Array(to.length); for (let i = 0; i < to.length; i++) items[at[map[i]]++] = i;
  return { map, starts, items, n: kept.length };
}
export function mergePoints(part, list, far) {
  if (!list.length) return part;
  const to = nearGroups(positions(part), part.n, list, far, halves(positions(part), list)); const r = rowsOf(to); if (r.n === part.n) return part;
  return { kind: 'points', n: r.n, attrs: new Map(meld(part.attrs, 'POINT', r.starts, r.items, true)), materials: part.materials };
}
export function mergeVerts(mesh, list, far, connected = false, only = null) {
  if (!list.length) return mesh;
  const to = connected ? edgeGroups(mesh, list, far, only) : nearGroups(positions(mesh), mesh.topo.nv, list, far);
  return to.every((x, i) => x === i) ? mesh : weldMesh(mesh, to);
}
/** A mesh with each vertex put into the one `to` names (itself for those that stay). */
export function weldMesh(mesh, to) {
  const t = mesh.topo; const v = rowsOf(to);
  // Edges that became the same one, or nothing.
  const eTo = Int32Array.from({ length: t.ne }, (_, i) => i); const gone = new Uint8Array(t.ne); const seen = new Map(); const hit = new Uint8Array(t.ne);
  for (let e = 0; e < t.ne; e++) {
    const [a, b] = [v.map[t.edges[e * 2]], v.map[t.edges[e * 2 + 1]]]; if (a === b) { gone[e] = 1; continue; }
    const k = Math.min(a, b) * v.n + Math.max(a, b); const had = seen.get(k); if (had === undefined) seen.set(k, e); else { eTo[e] = had; hit[had] = 1; }
  }
  const keepE = Uint8Array.from(eTo, (x, i) => (x === i && !gone[i] ? 1 : 0)); const listE = pickIndex(keepE); const newE = new Int32Array(t.ne).fill(-1); listE.forEach((e, i) => { newE[e] = i; }); for (let e = 0; e < t.ne; e++) if (!gone[e]) newE[e] = newE[eTo[e]];
  const edges = new Int32Array(listE.length * 2); listE.forEach((e, i) => { edges[i * 2] = v.map[t.edges[e * 2]]; edges[i * 2 + 1] = v.map[t.edges[e * 2 + 1]]; });
  const share = new Map(); const faces = []; const from = []; const more = []; const known = new Set();
  const put = (ring, f, late) => { const k = [...ring.map((c) => v.map[t.cornerVert[c]])].sort((a, b) => a - b).join(); if (known.has(k)) return; known.add(k); (late ? more : faces).push({ ring, f }); };
  for (let f = 0; f < t.nf; f++) {
    const ring = []; let wait = []; for (let c = t.faceStart[f]; c < t.faceStart[f + 1]; c++) { if (gone[t.cornerEdge[c]]) { wait.push(c); continue; } if (wait.length) { share.set(c, [...wait, c]); wait = []; } ring.push(c); } if (wait.length && ring.length) share.set(ring[0], [...wait, ...(share.get(ring[0]) ?? [ring[0]])]);
    if (ring.length < 3) continue;
    const loops = apartAtRepeats(ring, (c) => v.map[t.cornerVert[c]]);
    loops.forEach((r, i) => put(r, f, i > 0));
  }
  faces.push(...more); for (const x of faces) from.push(x.f);
  const start = startsOf(faces.map((x) => x.ring.length)); const corners = Int32Array.from(faces.flatMap((x) => x.ring));
  const topo = new Topo(v.n, edges, start, corners.map((c) => v.map[t.cornerVert[c]]), new Int32Array(corners.length));
  for (let f = 0; f < faces.length; f++) for (let c = start[f]; c < start[f + 1]; c++) { const [a, b] = [topo.cornerVert[c], topo.cornerVert[c + 1 === start[f + 1] ? start[f] : c + 1]]; topo.cornerEdge[c] = newE[seen.get(Math.min(a, b) * v.n + Math.max(a, b)) ?? t.cornerEdge[corners[c]]]; }
  const rows = (listOf) => { const s = startsOf(listOf.map((l) => l.length)); return [s, Int32Array.from(listOf.flat())]; };
  const eRows = Array.from(listE, (e) => [e]); for (let e = 0; e < t.ne; e++) if (!gone[e] && eTo[e] !== e) eRows[newE[e]].push(e);
  const attrs = new Map([...meld(mesh.attrs, 'POINT', v.starts, v.items), ...meld(mesh.attrs, 'EDGE', ...rows(eRows)), ...meld(mesh.attrs, 'FACE', range1(from.length), Int32Array.from(from)), ...meld(mesh.attrs, 'CORNER', ...rows(Array.from(corners, (c) => share.get(c) ?? [c])))]);
  return { kind: 'mesh', topo, attrs, materials: mesh.materials, extra: null };
}
const range1 = (n) => Int32Array.from({ length: n + 1 }, (_, i) => i);
/** A ring that passes a vertex twice comes apart there; pieces of fewer than three corners go. */
function apartAtRepeats(ring, at) {
  const out = []; const stack = []; const place = new Map();
  for (const c of ring) {
    const k = at(c);
    if (place.has(k)) { const i = place.get(k); const piece = stack.splice(i); for (const x of piece) place.delete(at(x)); if (piece.length > 2) out.push(piece); }
    place.set(k, stack.length); stack.push(c);
  }
  if (stack.length > 2) out.unshift(stack);
  return out;
}

