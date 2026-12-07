// Quad and hex recombination by subdivision (no kernel, no DOM): every triangle becomes 3 quadrilaterals and every
// tetrahedron 4 hexahedra. Corner node v_i of a simplex keeps the cell made of v_i, the midpoints of its edges, the
// centroids of its faces and the simplex centroid. Neighbours share edge midpoints and face centroids, so the
// result conforms, and every cell is convex.
//
// The solvers work on simplices, so the recombined cells are also split back into them:
//   quad → 2 triangles (the shorter diagonal);
//   hex → 12 tetrahedra: each face splits into 2 triangles by the diagonal through its smallest node id (the same
//         choice on both sides of a shared face), and each triangle joins the hex centre.
// The simplex mesh then carries the same nodes as the quad/hex mesh plus the hex centres, and the quad/hex cells
// are kept for display and export.
//
// Hex node order: the bottom quad 0–3 counter-clockwise seen from inside the cell's top, then the top 4–7 above it
// (the exchange formats' order; positive volume). Quad order: counter-clockwise.

import { tetVolume } from './elements.js';

export const HEX_FACES = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
export const HEX_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
export const QUAD_EDGES = [[0, 1], [1, 2], [2, 3], [3, 0]];

const ek = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
const fk = (ids) => ids.slice().sort((p, q) => p - q).join('_');

/**
 * 3D: tets (T4 node ids), nodes (3·n), surface flags, project(p) → the point moved onto the true surface (for new
 * boundary nodes; may return p). Returns { tets (the 12-per-hex split), nodes, surfN, hexes (8 per hex) }.
 */
export function hexesFromTets(tets, nodes, surfN, project = (p) => p) {
  const X = Array.from(nodes), S = Array.from(surfN);
  const ne = tets.length / 4;
  // Boundary faces and edges of the tet mesh (new nodes on them are surface nodes, moved onto the surface).
  const faceCount = new Map();
  const TF = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
  for (let t = 0; t < ne; t++) for (const f of TF) { const k = fk(f.map((a) => tets[4 * t + a])); faceCount.set(k, (faceCount.get(k) ?? 0) + 1); }
  const bEdges = new Set();
  for (const [k, c] of faceCount) if (c === 1) { const [a, b, d] = k.split('_').map(Number); bEdges.add(ek(a, b)); bEdges.add(ek(b, d)); bEdges.add(ek(a, d)); }
  const add = (p, onSurface) => { const q = onSurface ? project(p) : p; X.push(q[0], q[1], q[2]); S.push(onSurface ? 1 : 0); return X.length / 3 - 1; };
  const mids = new Map(), cents = new Map();
  const mid = (a, b) => { const k = ek(a, b); let m = mids.get(k); if (m == null) { m = add([0, 1, 2].map((c) => (X[3 * a + c] + X[3 * b + c]) / 2), bEdges.has(k)); mids.set(k, m); } return m; };
  const cent = (ids) => { const k = fk(ids); let m = cents.get(k); if (m == null) { m = add([0, 1, 2].map((c) => ids.reduce((s, id) => s + X[3 * id + c], 0) / ids.length), faceCount.get(k) === 1); cents.set(k, m); } return m; };
  const hexes = [];
  const C = new Float64Array(12);
  const vol4 = (a, b, c, d) => { [a, b, c, d].forEach((id, k) => { C[3 * k] = X[3 * id]; C[3 * k + 1] = X[3 * id + 1]; C[3 * k + 2] = X[3 * id + 2]; }); return tetVolume(C); };
  for (let t = 0; t < ne; t++) {
    const v = [0, 1, 2, 3].map((a) => tets[4 * t + a]);
    const c = add([0, 1, 2].map((k) => v.reduce((s, id) => s + X[3 * id + k], 0) / 4), false);
    for (let i = 0; i < 4; i++) {
      let [j, k, l] = [0, 1, 2, 3].filter((x) => x !== i);
      // Corner i with its edges to j, k, l: right-handed (j, k, l) seen from v_i gives a positive cell.
      if (vol4(v[i], v[j], v[k], v[l]) < 0) [j, k] = [k, j];
      hexes.push(v[i], mid(v[i], v[j]), cent([v[i], v[j], v[k]]), mid(v[i], v[k]), mid(v[i], v[l]), cent([v[i], v[j], v[l]]), c, cent([v[i], v[k], v[l]]));
    }
  }
  return { ...splitHexes(hexes, X, S), hexes: Int32Array.from(hexes) };
}

/** Hexes → 12 tetrahedra each through a new centre node (conforming face diagonals). Returns { tets, nodes, surfN }. */
export function splitHexes(hexes, X, S) {
  const out = [];
  const C = new Float64Array(12);
  const vol4 = (q) => { q.forEach((id, k) => { C[3 * k] = X[3 * id]; C[3 * k + 1] = X[3 * id + 1]; C[3 * k + 2] = X[3 * id + 2]; }); return tetVolume(C); };
  for (let h = 0; h < hexes.length / 8; h++) {
    const v = Array.from(hexes.slice(8 * h, 8 * h + 8));
    const c = X.length / 3;
    for (let k = 0; k < 3; k++) X.push(v.reduce((s, id) => s + X[3 * id + k], 0) / 8);
    S.push(0);
    for (const f of HEX_FACES) for (const tri of faceTriangles(f.map((a) => v[a]))) {
      const q = [tri[0], tri[1], tri[2], c];
      if (vol4(q) < 0) [q[1], q[2]] = [q[2], q[1]];
      out.push(...q);
    }
  }
  return { tets: out, nodes: Float64Array.from(X), surfN: Uint8Array.from(S) };
}

/** A quad face (4 node ids in order) as 2 triangles, split through its smallest node id. */
export function faceTriangles(q) {
  let m = 0; for (let i = 1; i < 4; i++) if (q[i] < q[m]) m = i;
  const a = q[m], b = q[(m + 1) % 4], c = q[(m + 2) % 4], d = q[(m + 3) % 4];
  return [[a, b, c], [a, c, d]];
}

/**
 * 2D: triangles (3 per element, counter-clockwise), coordinates cx, cy (arrays, extended in place), boundary flags
 * isB (array, extended). Returns { tri (2 per quad), quads (4 per quad), mids: Map 'a_b' → midpoint id }.
 */
export function quadsFromTriangles(tri, cx, cy, isB, boundaryEdge = () => false) {
  const mids = new Map(), quads = [];
  const add = (x, y, b) => { cx.push(x); cy.push(y); isB.push(b ? 1 : 0); return cx.length - 1; };
  const mid = (a, b) => { const k = ek(a, b); let m = mids.get(k); if (m == null) { m = add((cx[a] + cx[b]) / 2, (cy[a] + cy[b]) / 2, boundaryEdge(a, b)); mids.set(k, m); } return m; };
  for (let t = 0; t < tri.length / 3; t++) {
    const [a, b, c] = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]];
    const g = add((cx[a] + cx[b] + cx[c]) / 3, (cy[a] + cy[b] + cy[c]) / 3, false);
    const mab = mid(a, b), mbc = mid(b, c), mca = mid(c, a);
    quads.push(a, mab, g, mca, b, mbc, g, mab, c, mca, g, mbc);
  }
  const out = [];
  for (let q = 0; q < quads.length / 4; q++) {
    const [p0, p1, p2, p3] = quads.slice(4 * q, 4 * q + 4);
    const d02 = Math.hypot(cx[p0] - cx[p2], cy[p0] - cy[p2]), d13 = Math.hypot(cx[p1] - cx[p3], cy[p1] - cy[p3]);
    if (d02 <= d13) out.push(p0, p1, p2, p0, p2, p3); else out.push(p0, p1, p3, p1, p2, p3);
  }
  return { tri: out, quads, mids };
}

/** Second-order cells from the simplex mesh's mid-edge nodes: hex20 / quad8 (edge → midnode lookup). */
export function quadraticCells(cells, npc, edges, midOf) {
  const out = new Int32Array((npc + edges.length) * (cells.length / npc));
  for (let e = 0; e < cells.length / npc; e++) {
    const base = (npc + edges.length) * e;
    for (let a = 0; a < npc; a++) out[base + a] = cells[npc * e + a];
    edges.forEach(([i, j], k) => {
      const m = midOf(cells[npc * e + i], cells[npc * e + j]);
      if (m == null) throw new Error('recombine: an edge of a cell has no mid-edge node');
      out[base + npc + k] = m;
    });
  }
  return out;
}

/** Scaled Jacobian of a hex8 at its corners: the smallest, 1 for a cube, ≤ 0 for a folded cell. */
export function hexQuality(hex, X) {
  const at = (i) => [X[3 * hex[i]], X[3 * hex[i] + 1], X[3 * hex[i] + 2]];
  const nb = [[1, 3, 4], [2, 0, 5], [3, 1, 6], [0, 2, 7], [7, 5, 0], [4, 6, 1], [5, 7, 2], [6, 4, 3]];
  let q = Infinity;
  for (let i = 0; i < 8; i++) {
    const p = at(i), e = nb[i].map((j) => { const r = at(j); const d = [r[0] - p[0], r[1] - p[1], r[2] - p[2]]; const l = Math.hypot(...d) || 1; return d.map((x) => x / l); });
    q = Math.min(q, e[0][0] * (e[1][1] * e[2][2] - e[1][2] * e[2][1]) - e[0][1] * (e[1][0] * e[2][2] - e[1][2] * e[2][0]) + e[0][2] * (e[1][0] * e[2][1] - e[1][1] * e[2][0]));
  }
  return q;
}
