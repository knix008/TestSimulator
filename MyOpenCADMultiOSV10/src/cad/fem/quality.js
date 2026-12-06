// Element quality of tetrahedral (T4 / T10) and triangle meshes (no kernel, no DOM).
//
//   aspect ratio     the longest edge over 2√6 × the inradius (r = 3V / Σ face areas): 1 for a regular tet, growing
//                    without bound as it flattens (∞ for a flat or inverted one)
//   scaled Jacobian  T4: at each corner, the triple product of its three edges over the product of their lengths,
//                    times √2 (1 for a regular tet, 0 flat, negative inverted), the smallest of the four;
//                    T10: that of the corner tet times min det J / max det J over the corners and the Gauss points
//                    (a curved element loses quality as det J varies); negative when det J changes sign (inverted)
//   min dihedral     the smallest angle between two faces (degrees)
// Triangles: the longest edge over 2√3 × the inradius (1 for equilateral) and the smallest angle.

import { shapeDerivatives, GAUSS4 } from './elements.js';
import { minDihedral } from './mesh.js';

const sub = (X, a, b) => [X[3 * a] - X[3 * b], X[3 * a + 1] - X[3 * b + 1], X[3 * a + 2] - X[3 * b + 2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const EDGES = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];
const FACES = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
// Corner i: its three edges in a right-handed order (for a positive tet).
const CORNER_EDGES = [[1, 2, 3], [2, 0, 3], [0, 1, 3], [0, 2, 1]];

/** Aspect ratio of a tet from its 4 corners (12 numbers). */
export function tetAspect(X) {
  const v = dot(sub(X, 1, 0), cross(sub(X, 2, 0), sub(X, 3, 0))) / 6;
  let lmax = 0; for (const [a, b] of EDGES) lmax = Math.max(lmax, len(sub(X, a, b)));
  let area = 0; for (const [a, b, c] of FACES) area += len(cross(sub(X, b, a), sub(X, c, a))) / 2;
  if (!(v > 0) || !(area > 0)) return Infinity;
  const r = (3 * v) / area;
  return lmax / (2 * Math.sqrt(6) * r);
}

/** Scaled Jacobian of a straight tet (corners, 12 numbers). */
export function tetScaledJacobian(X) {
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = CORNER_EDGES[i];
    const e1 = sub(X, a, i), e2 = sub(X, b, i), e3 = sub(X, c, i);
    const l = len(e1) * len(e2) * len(e3);
    const s = l > 0 ? (Math.SQRT2 * dot(e1, cross(e2, e3))) / l : 0;
    best = Math.min(best, s);
  }
  return best;
}

const CORNER_L = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];

/** det J of a T10 at barycentric L (X: 30 numbers). */
function detJ10(X, L, dN) {
  shapeDerivatives(2, L, dN);
  let j00 = 0, j01 = 0, j02 = 0, j10 = 0, j11 = 0, j12 = 0, j20 = 0, j21 = 0, j22 = 0;
  for (let a = 0; a < 10; a++) {
    const x = X[3 * a], y = X[3 * a + 1], z = X[3 * a + 2], d0 = dN[3 * a], d1 = dN[3 * a + 1], d2 = dN[3 * a + 2];
    j00 += x * d0; j01 += x * d1; j02 += x * d2; j10 += y * d0; j11 += y * d1; j12 += y * d2; j20 += z * d0; j21 += z * d1; j22 += z * d2;
  }
  return j00 * (j11 * j22 - j12 * j21) - j01 * (j10 * j22 - j12 * j20) + j02 * (j10 * j21 - j11 * j20);
}

function histogram(values, edges) {
  const bins = edges.slice(0, -1).map((from, i) => ({ from, to: edges[i + 1], count: 0 }));
  for (const v of values) {
    let k = bins.findIndex((b) => v >= b.from && v < b.to);
    if (k < 0) k = v < edges[0] ? 0 : bins.length - 1;
    bins[k].count++;
  }
  return bins;
}

function stats(values) {
  let min = Infinity, max = -Infinity, sum = 0, n = 0;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; if (Number.isFinite(v)) { sum += v; n++; } }
  return { min: values.length ? min : 0, max: values.length ? max : 0, mean: n ? sum / n : 0 };
}

/**
 * Quality of a tetrahedral mesh: { nodes (3 per node), elements (npe per element), npe (4 | 10) }. Returns { count,
 * aspect, jacobian (each { min, max, mean, histogram }), minDihedral, inverted, poor, worst (element ids, worst first),
 * perElement: { aspect, jacobian } }.
 */
export function meshQuality({ nodes, elements, npe = 4 }) {
  const ne = Math.floor(elements.length / npe);
  const aspect = new Float64Array(ne), jac = new Float64Array(ne);
  const X = new Float64Array(3 * npe), C = new Float64Array(12), dN = new Float64Array(30);
  let dmin = 180, inverted = 0, poor = 0;
  for (let e = 0; e < ne; e++) {
    for (let a = 0; a < npe; a++) { const n = elements[npe * e + a]; X[3 * a] = nodes[3 * n]; X[3 * a + 1] = nodes[3 * n + 1]; X[3 * a + 2] = nodes[3 * n + 2]; }
    C.set(X.subarray(0, 12));
    aspect[e] = tetAspect(C);
    let s = tetScaledJacobian(C);
    if (npe === 10) {
      let lo = Infinity, hi = -Infinity;
      for (const L of [...CORNER_L, ...GAUSS4.points]) { const d = detJ10(X, L, dN); lo = Math.min(lo, d); hi = Math.max(hi, d); }
      if (lo <= 0) s = hi > 0 ? lo / hi : -1;
      else s *= lo / hi;
    }
    jac[e] = s;
    if (s <= 0) inverted++;
    if (aspect[e] > 5 || s < 0.2) poor++;
    if (s > 0) dmin = Math.min(dmin, minDihedral(C));
  }
  const order = Array.from({ length: ne }, (_, i) => i).sort((a, b) => (jac[a] - jac[b]) || (aspect[b] - aspect[a]));
  const finiteAspect = Array.from(aspect, (v) => (Number.isFinite(v) ? v : 1e9));
  return {
    count: ne,
    aspect: { ...stats(finiteAspect), histogram: histogram(finiteAspect, [1, 1.5, 2, 3, 5, 10, Infinity]) },
    jacobian: { ...stats(jac), histogram: histogram(jac, [-Infinity, 0, 0.2, 0.4, 0.6, 0.8, 1.0001]) },
    minDihedral: ne ? dmin : 0, inverted, poor, worst: order.slice(0, Math.min(10, ne)),
    perElement: { aspect, jacobian: jac },
  };
}

/**
 * Quality of triangles: nodes (dim per node: 2 or 3; found from the indices when not given), triangles (3 each).
 * Returns { count, aspect: { min, max, mean }, minAngle (degrees), perElement: { aspect, minAngle } }.
 */
export function triangleQuality(nodes, triangles, dim = null) {
  let maxId = 0; for (const t of triangles) maxId = Math.max(maxId, t);
  const d = dim ?? (3 * (maxId + 1) <= nodes.length ? 3 : 2);
  const P = (i) => (d === 3 ? [nodes[3 * i], nodes[3 * i + 1], nodes[3 * i + 2]] : [nodes[2 * i], nodes[2 * i + 1], 0]);
  const nt = Math.floor(triangles.length / 3);
  const aspect = new Float64Array(nt), angles = new Float64Array(nt);
  let amin = 180;
  for (let t = 0; t < nt; t++) {
    const p = [0, 1, 2].map((k) => P(triangles[3 * t + k]));
    const e = [0, 1, 2].map((k) => { const a = p[k], b = p[(k + 1) % 3]; return [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; });
    const l = e.map(len);
    const area = len(cross(e[0], e[1])) / 2;
    const r = (2 * area) / (l[0] + l[1] + l[2]);
    aspect[t] = r > 0 ? Math.max(...l) / (2 * Math.sqrt(3) * r) : Infinity;
    let m = 180;
    for (let k = 0; k < 3; k++) {
      const a = e[(k + 2) % 3].map((x) => -x), b = e[k];
      const c = dot(a, b) / ((len(a) * len(b)) || 1);
      m = Math.min(m, (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI);
    }
    angles[t] = m; amin = Math.min(amin, m);
  }
  const fin = Array.from(aspect, (v) => (Number.isFinite(v) ? v : 1e9));
  return { count: nt, aspect: stats(fin), minAngle: nt ? amin : 0, perElement: { aspect, minAngle: angles } };
}
