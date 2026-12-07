// Prism boundary layers on a linear tetrahedral mesh (inflation). No kernel, no DOM.
//
// For each layer spec { faceIds, thicknesses } (first layer at the wall, growing inwards):
//  1. The boundary triangles on the chosen CAD faces are the wall. Every wall node gets a direction into the body:
//     the opposite of its area-weighted outward normal. On the rim, where the wall meets faces that are not
//     chosen, the direction is projected onto those faces, so the layers slide along them. Its length is scaled so
//     that the step along it is the layer thickness measured normal to the wall.
//  2. The bulk mesh moves away from the wall by the total thickness T. The wall nodes move by T along their
//     direction, the other boundary nodes stay where they are, and the interior nodes take the average of their
//     neighbours (Jacobi smoothing of the displacement), so the push fades into the body. If any bulk tetrahedron
//     would turn inside out, the spec fails with 'layer-too-thick'.
//  3. The gap between the wall and the moved bulk is filled with prisms, one per wall triangle and layer, at the
//     cumulative thicknesses. Each prism splits into 3 tetrahedra by the order of its wall node ids: with
//     v0 < v1 < v2, the tetrahedra are (b0 b1 b2 t2), (b0 b1 t1 t2) and (b0 t0 t1 t2), where b is the wall side
//     and t is the inner side. A quad shared by two prisms gets the same diagonal from both, so the layers conform.
// Specs apply one after the other. The rim faces of an earlier spec lie on the neighbouring CAD faces, so a later
// spec on those faces inflates them too.
//
// Returns { tets, nodes, surfN, info: [{ faceIds, layers, total, wallTriangles, wallNodes, prisms }] }, or { error }.

import { FACES, tetVolume } from './elements.js';

const faceKey = (a, b, c) => { const s = [a, b, c].sort((x, y) => x - y); return `${s[0]},${s[1]},${s[2]}`; };

/** Boundary triangles of a T4 list, wound outwards: [{ ids: [a, b, c], n: unit outward normal, area }]. */
function boundaryTriangles(tets, X) {
  const m = new Map(), ne = tets.length / 4;
  for (let t = 0; t < ne; t++) for (let f = 0; f < 4; f++) {
    const kk = faceKey(...FACES[f].map((a) => tets[4 * t + a]));
    if (m.has(kk)) m.delete(kk); else m.set(kk, [t, f]);
  }
  const out = [];
  for (const [t, f] of m.values()) {
    let [a, b, c] = FACES[f].map((k) => tets[4 * t + k]);
    const opp = tets[4 * t + (6 - FACES[f][0] - FACES[f][1] - FACES[f][2])];
    let n = cross(X, a, b, c);
    const cx = (X[3 * a] + X[3 * b] + X[3 * c]) / 3, cy = (X[3 * a + 1] + X[3 * b + 1] + X[3 * c + 1]) / 3, cz = (X[3 * a + 2] + X[3 * b + 2] + X[3 * c + 2]) / 3;
    if (n[0] * (X[3 * opp] - cx) + n[1] * (X[3 * opp + 1] - cy) + n[2] * (X[3 * opp + 2] - cz) > 0) { [b, c] = [c, b]; n = n.map((v) => -v); }
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    out.push({ ids: [a, b, c], n: [n[0] / len, n[1] / len, n[2] / len], area: len / 2 });
  }
  return out;
}

function cross(X, a, b, c) {
  const ux = X[3 * b] - X[3 * a], uy = X[3 * b + 1] - X[3 * a + 1], uz = X[3 * b + 2] - X[3 * a + 2];
  const vx = X[3 * c] - X[3 * a], vy = X[3 * c + 1] - X[3 * a + 1], vz = X[3 * c + 2] - X[3 * a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** Signed volume of tetrahedron (a, b, c, d) at positions X. */
function vol(X, a, b, c, d) {
  const C = new Float64Array(12);
  [a, b, c, d].forEach((id, k) => { C[3 * k] = X[3 * id]; C[3 * k + 1] = X[3 * id + 1]; C[3 * k + 2] = X[3 * id + 2]; });
  return tetVolume(C);
}

/**
 * Inflates prism layers. tets: T4 node ids (array), nodes: Float64Array, surfN: 1 for surface nodes,
 * classify(Pt) → CAD face id of a boundary triangle (Pt: 9 coordinates), layers: [{ faceIds, thicknesses }].
 */
export function inflateLayers(tets, nodes, surfN, classify, layers, { smoothing = 60 } = {}) {
  let T4 = Array.from(tets), X = Array.from(nodes), S = Array.from(surfN);
  const info = [];
  for (const spec of layers ?? []) {
    const th = (spec.thicknesses ?? []).map(Number).filter((x) => x > 0);
    const want = new Set((spec.faceIds ?? []).map(Number));
    if (!th.length || !want.size) continue;
    const cum = [0]; for (const t of th) cum.push(cum.at(-1) + t);
    const total = cum.at(-1), nL = th.length;
    const tris = boundaryTriangles(T4, X);
    for (const tr of tris) tr.faceId = classify(tr.ids.flatMap((id) => [X[3 * id], X[3 * id + 1], X[3 * id + 2]]));
    const wall = tris.filter((tr) => want.has(tr.faceId));
    if (!wall.length) { info.push({ faceIds: [...want], layers: nL, total, wallTriangles: 0, wallNodes: 0, prisms: 0 }); continue; }
    // Wall normals (area-weighted) and the normals of the other boundary faces at each wall node.
    const nrm = new Map(), others = new Map();
    for (const tr of wall) for (const id of tr.ids) { const v = nrm.get(id) ?? [0, 0, 0]; for (let k = 0; k < 3; k++) v[k] += tr.n[k] * tr.area; nrm.set(id, v); }
    for (const tr of tris) {
      if (want.has(tr.faceId)) continue;
      for (const id of tr.ids) {
        if (!nrm.has(id)) continue;
        const list = others.get(id) ?? [];
        if (!list.some((m) => Math.abs(m[0] * tr.n[0] + m[1] * tr.n[1] + m[2] * tr.n[2]) > 0.985)) list.push(tr.n);
        others.set(id, list);
      }
    }
    const dir = new Map();
    for (const [id, v] of nrm) {
      const l = Math.hypot(...v) || 1, n = v.map((x) => x / l);
      let d = n.map((x) => -x);
      // Project onto the neighbouring faces (Gram–Schmidt over their normals).
      const basis = [];
      for (const m of others.get(id) ?? []) {
        const e = m.slice();
        for (const b of basis) { const s = e[0] * b[0] + e[1] * b[1] + e[2] * b[2]; for (let k = 0; k < 3; k++) e[k] -= s * b[k]; }
        const el = Math.hypot(...e);
        if (el > 0.2) basis.push(e.map((x) => x / el));
      }
      for (const b of basis) { const s = d[0] * b[0] + d[1] * b[1] + d[2] * b[2]; for (let k = 0; k < 3; k++) d[k] -= s * b[k]; }
      const dl = Math.hypot(...d);
      if (dl < 0.3) return { error: 'layer-corner', node: id };
      d = d.map((x) => x / dl);
      const along = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
      const scale = 1 / Math.max(0.5, along);
      dir.set(id, d.map((x) => x * scale));
    }
    // Bulk displacement: T along the direction on the wall, 0 on the other boundary, smoothed inside.
    const nn = X.length / 3, U = new Float64Array(3 * nn), fixed = new Uint8Array(nn);
    for (let i = 0; i < nn; i++) if (S[i]) fixed[i] = 1;
    for (const [id, d] of dir) { fixed[id] = 1; for (let k = 0; k < 3; k++) U[3 * id + k] = total * d[k]; }
    const adj = Array.from({ length: nn }, () => []);
    for (let t = 0; t < T4.length / 4; t++) for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) { const p = T4[4 * t + a], q = T4[4 * t + b]; adj[p].push(q); adj[q].push(p); }
    const V = new Float64Array(3 * nn);
    for (let it = 0; it < smoothing; it++) {
      V.set(U);
      for (let i = 0; i < nn; i++) {
        if (fixed[i] || !adj[i].length) continue;
        let sx = 0, sy = 0, sz = 0; for (const j of adj[i]) { sx += V[3 * j]; sy += V[3 * j + 1]; sz += V[3 * j + 2]; }
        const c = adj[i].length; U[3 * i] = sx / c; U[3 * i + 1] = sy / c; U[3 * i + 2] = sz / c;
      }
    }
    const P = X.map((x, k) => x + U[k]);
    for (let t = 0; t < T4.length / 4; t++) {
      const [a, b, c, d] = T4.slice(4 * t, 4 * t + 4);
      const v0 = vol(X, a, b, c, d), v1 = vol(P, a, b, c, d);
      if (!(v1 > 0.02 * Math.abs(v0)) || Math.sign(v1) !== Math.sign(v0)) return { error: 'layer-too-thick', total };
    }
    // Layer nodes: level 0 (the wall) … nL − 1 are new; level nL is the moved bulk node itself.
    const level = new Map();
    X = Array.from(P);
    for (const [id, d] of dir) {
      const ids = [];
      const x0 = [P[3 * id] - total * d[0], P[3 * id + 1] - total * d[1], P[3 * id + 2] - total * d[2]];
      for (let j = 0; j < nL; j++) { ids.push(X.length / 3); X.push(x0[0] + cum[j] * d[0], x0[1] + cum[j] * d[1], x0[2] + cum[j] * d[2]); S.push(j === 0 || (others.get(id)?.length ?? 0) > 0 ? 1 : 0); }
      ids.push(id);
      level.set(id, ids);
      // The moved node stays on the surface only on the rim (it slid along a neighbouring face).
      S[id] = (others.get(id)?.length ?? 0) > 0 ? 1 : 0;
    }
    let prisms = 0;
    for (const tr of wall) {
      const order = tr.ids.slice().sort((p, q) => p - q);
      for (let j = 0; j < nL; j++) {
        const b = order.map((id) => level.get(id)[j]), t = order.map((id) => level.get(id)[j + 1]);
        for (const q of [[b[0], b[1], b[2], t[2]], [b[0], b[1], t[1], t[2]], [b[0], t[0], t[1], t[2]]]) {
          if (vol(X, q[0], q[1], q[2], q[3]) < 0) [q[2], q[3]] = [q[3], q[2]];
          T4.push(q[0], q[1], q[2], q[3]);
        }
        prisms++;
      }
    }
    info.push({ faceIds: [...want], layers: nL, total, thicknesses: th, wallTriangles: wall.length, wallNodes: dir.size, prisms });
  }
  return { tets: T4, nodes: Float64Array.from(X), surfN: Uint8Array.from(S), info };
}
