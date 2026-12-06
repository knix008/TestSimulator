// Inspection geometry: distances from points to a triangulated reference (a bounding-volume tree over the
// triangles, exact point–triangle distance, signed by the triangle's outward normal), deviation statistics and the
// colour map, and the kernel checks (free edges, small edges, validity, section properties).
import { subShapes } from '../cad/kernel.js';

// ───────────────────────── point to triangles

/**
 * A nearest-triangle search structure over a mesh { vertices (flat xyz), triangles (flat indices), normals? }.
 * nearest(p) → { distance (signed when normals are known: + outside), point, triangle }.
 */
export function triangleTree(mesh) {
  const V = mesh.vertices; const T = mesh.triangles; const N = mesh.normals ?? null;
  const count = Math.floor(T.length / 3);
  const centre = new Float64Array(count * 3);
  const tbox = new Float64Array(count * 6);
  const faceN = new Float64Array(count * 3);
  for (let t = 0; t < count; t++) {
    const a = T[3 * t] * 3; const b = T[3 * t + 1] * 3; const c = T[3 * t + 2] * 3;
    for (let k = 0; k < 3; k++) {
      centre[3 * t + k] = (V[a + k] + V[b + k] + V[c + k]) / 3;
      tbox[6 * t + k] = Math.min(V[a + k], V[b + k], V[c + k]);
      tbox[6 * t + 3 + k] = Math.max(V[a + k], V[b + k], V[c + k]);
    }
    // The outward normal: the vertex normals' mean when the mesh has them (they follow the faces' orientation),
    // else the winding.
    let n;
    if (N) n = [0, 1, 2].map((k) => N[a + k] + N[b + k] + N[c + k]);
    else { const u = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]]; const v = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]]; n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; }
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    faceN[3 * t] = n[0] / l; faceN[3 * t + 1] = n[1] / l; faceN[3 * t + 2] = n[2] / l;
  }
  // Tree nodes: [min xyz, max xyz] boxes; leaves hold a run of the (reordered) triangle list.
  const order = Int32Array.from({ length: count }, (_, i) => i);
  const nodes = [];
  const build = (start, end) => {
    const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = start; i < end; i++) { const t = order[i]; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], tbox[6 * t + k]); hi[k] = Math.max(hi[k], tbox[6 * t + 3 + k]); } }
    const node = { lo, hi, start, end, left: -1, right: -1 };
    const id = nodes.push(node) - 1;
    if (end - start > 8) {
      const axis = [0, 1, 2].reduce((best, k) => (hi[k] - lo[k] > hi[best] - lo[best] ? k : best), 0);
      const slice = Array.from(order.subarray(start, end)).sort((x, y) => centre[3 * x + axis] - centre[3 * y + axis]);
      order.set(slice, start);
      const mid = (start + end) >> 1;
      node.left = build(start, mid); node.right = build(mid, end);
    }
    return id;
  };
  if (count) build(0, count);

  const boxDist2 = (n, p) => { let d = 0; for (let k = 0; k < 3; k++) { const v = p[k] < n.lo[k] ? n.lo[k] - p[k] : p[k] > n.hi[k] ? p[k] - n.hi[k] : 0; d += v * v; } return d; };
  const tri = (t, p) => closestOnTriangle(p, V, T[3 * t] * 3, T[3 * t + 1] * 3, T[3 * t + 2] * 3);

  function nearest(p) {
    if (!count) return null;
    let best = Infinity; let bestT = -1; let bestQ = null;
    const stack = [0];
    while (stack.length) {
      const n = nodes[stack.pop()];
      if (boxDist2(n, p) >= best) continue;
      if (n.left < 0) {
        for (let i = n.start; i < n.end; i++) {
          const t = order[i];
          const q = tri(t, p);
          const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
          if (d < best) { best = d; bestT = t; bestQ = q; }
        }
      } else {
        const a = nodes[n.left]; const b = nodes[n.right];
        const da = boxDist2(a, p); const db = boxDist2(b, p);
        if (da < db) { stack.push(n.right, n.left); } else { stack.push(n.left, n.right); }
      }
    }
    const d = Math.sqrt(best);
    const s = (p[0] - bestQ[0]) * faceN[3 * bestT] + (p[1] - bestQ[1]) * faceN[3 * bestT + 1] + (p[2] - bestQ[2]) * faceN[3 * bestT + 2];
    return { distance: s < 0 ? -d : d, unsigned: d, point: bestQ, triangle: bestT };
  }
  return { nearest, count };
}

/** The point of triangle (a, b, c offsets into V) nearest p (Ericson, "Real-Time Collision Detection" 5.1.5). */
function closestOnTriangle(p, V, a, b, c) {
  const A = [V[a], V[a + 1], V[a + 2]]; const B = [V[b], V[b + 1], V[b + 2]]; const C = [V[c], V[c + 1], V[c + 2]];
  const ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]]; const ac = [C[0] - A[0], C[1] - A[1], C[2] - A[2]]; const ap = [p[0] - A[0], p[1] - A[1], p[2] - A[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (P, u, s, v = [0, 0, 0], t = 0) => [P[0] + u[0] * s + v[0] * t, P[1] + u[1] * s + v[1] * t, P[2] + u[2] * s + v[2] * t];
  const d1 = dot(ab, ap); const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return A;
  const bp = [p[0] - B[0], p[1] - B[1], p[2] - B[2]];
  const d3 = dot(ab, bp); const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return B;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(A, ab, d1 / (d1 - d3));
  const cp = [p[0] - C[0], p[1] - C[1], p[2] - C[2]];
  const d5 = dot(ab, cp); const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return C;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(A, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return at(B, [C[0] - B[0], C[1] - B[1], C[2] - B[2]], w); }
  const denom = 1 / (va + vb + vc);
  return at(A, ab, vb * denom, ac, vc * denom);
}

// ───────────────────────── statistics and colours

/** Statistics of deviations (signed): count, min, max, mean, rms, std, absMax, inTolerance (share 0…1), histogram. */
export function deviationStats(values, { tolerance = 0, bins = 10 } = {}) {
  const n = values.length;
  if (!n) return { count: 0, min: 0, max: 0, mean: 0, rms: 0, std: 0, absMax: 0, inTolerance: 1, histogram: [] };
  let min = Infinity; let max = -Infinity; let sum = 0; let sq = 0; let inside = 0;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; sum += v; sq += v * v; if (Math.abs(v) <= tolerance) inside++; }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sq / n - mean * mean));
  const width = (max - min) / bins || 1;
  const counts = new Array(bins).fill(0);
  for (const v of values) counts[Math.min(bins - 1, Math.max(0, Math.floor((v - min) / width)))]++;
  const histogram = counts.map((count, i) => ({ from: min + i * width, to: min + (i + 1) * width, count }));
  return { count: n, min, max, mean, rms: Math.sqrt(sq / n), std, absMax: Math.max(Math.abs(min), Math.abs(max)), inTolerance: inside / n, histogram };
}

/** The colour (r, g, b in 0…1) of a deviation: blue (−range) → cyan → green (within tolerance) → yellow → red (+range). */
export function deviationColor(d, range, tolerance = 0) {
  if (!(range > 0)) return [0.2, 0.75, 0.3];
  if (Math.abs(d) <= tolerance) return [0.2, 0.75, 0.3];
  const t = Math.max(-1, Math.min(1, d / range));
  const stops = [[-1, [0.15, 0.25, 0.95]], [-0.5, [0.1, 0.8, 0.95]], [0, [0.2, 0.75, 0.3]], [0.5, [0.98, 0.85, 0.15]], [1, [0.92, 0.18, 0.15]]];
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    if (t <= t1) { const [t0, c0] = stops[i - 1]; const k = (t - t0) / (t1 - t0); return [0, 1, 2].map((j) => c0[j] + (c1[j] - c0[j]) * k); }
  }
  return stops[stops.length - 1][1];
}

/** Small octahedra at points (for coloured point clouds): { vertices, triangles, colors }. */
export function markerMesh(points, colors, size) {
  const n = points.length / 3;
  const vertices = new Float32Array(n * 6 * 3); const cols = new Float32Array(n * 6 * 3); const triangles = new Uint32Array(n * 8 * 3);
  const OFF = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const FACES = [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 6; k++) {
      for (let j = 0; j < 3; j++) { vertices[18 * i + 3 * k + j] = points[3 * i + j] + OFF[k][j] * size; cols[18 * i + 3 * k + j] = colors[3 * i + j]; }
    }
    FACES.forEach((f, k) => { for (let j = 0; j < 3; j++) triangles[24 * i + 3 * k + j] = 6 * i + f[j]; });
  }
  return { vertices, triangles, colors: cols };
}

// ───────────────────────── kernel checks

/**
 * Checks a shape: validity (BRepCheck), topology counts, free edges (on one face only: holes and open
 * boundaries; seams count twice) and edges shorter than `smallEdge`. Edge numbers are 1-based like 'Edge3'.
 */
export function checkShape(R, shape, { smallEdge = 0.01 } = {}) {
  const oc = R.getOC();
  let valid = true;
  const a = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
  try { valid = a.IsValid(); } finally { a.delete(); }
  const edges = subShapes(shape.wrapped, 'edge');
  const faces = subShapes(shape.wrapped, 'face');
  const buckets = new Map();
  edges.forEach((e, i) => { const h = oc.ReplicadShapeHasher.HashCode(e, R.HASH_CODE_MAX); (buckets.get(h) ?? buckets.set(h, []).get(h)).push(i); });
  const indexOf = (e) => (buckets.get(oc.ReplicadShapeHasher.HashCode(e, R.HASH_CODE_MAX)) ?? []).find((i) => edges[i].IsSame(e)) ?? -1;
  const uses = new Array(edges.length).fill(0);
  for (const f of faces) {
    for (const e of subShapes(f, 'edge')) {
      const i = indexOf(e);
      if (i < 0) continue;
      let seam = false;
      try { seam = oc.BRep_Tool.IsClosed(e, f); } catch { seam = false; }
      uses[i] += seam ? 2 : 1;
    }
  }
  const free = []; const small = [];
  edges.forEach((e, i) => {
    let degenerate = false;
    try { degenerate = oc.BRep_Tool.Degenerated(e); } catch { degenerate = false; }
    if (degenerate) return;
    if (faces.length && uses[i] === 1) free.push(i + 1);
    let length = 0;
    try { length = R.measureLength(R.cast(e)); } catch { length = 0; }
    if (length < smallEdge) small.push(i + 1);
  });
  const count = (kind) => subShapes(shape.wrapped, kind).length;
  return { valid, solids: count('solid'), shells: count('shell'), faces: faces.length, edges: edges.length, vertices: count('vertex'), freeEdges: free, smallEdges: small };
}

/** Points along an edge (for drawing it as a line). */
export function edgePoints(edge, n = 24) {
  const out = [];
  for (let i = 0; i <= n; i++) { const p = edge.pointAt(i / n); out.push(Array.isArray(p) ? p : [p.x, p.y, p.z]); }
  return out;
}

/**
 * Section properties of a planar face: area, centroid and the second moments about axes through the centroid
 * along the face's u and v directions (Iu = ∫v² dA, Iv = ∫u² dA, Iuv = ∫uv dA), polar moment and principal values.
 */
export function sectionProperties(R, face, u, v) {
  const oc = R.getOC();
  const props = new oc.GProp_GProps();
  try {
    oc.BRepGProp.SurfaceProperties(face.wrapped, props, false, false);
    const area = props.Mass();
    const c = props.CentreOfMass();
    const mom = (d) => { const dir = new oc.gp_Dir(...d); const ax = new oc.gp_Ax1(c, dir); try { return props.MomentOfInertia(ax); } finally { ax.delete(); dir.delete(); } };
    const Iu = mom(u); const Iv = mom(v);
    const diag = [0, 1, 2].map((k) => (u[k] + v[k]) / Math.SQRT2);
    // About the diagonal: I = (Iu + Iv)/2 − Iuv.
    const Iuv = (Iu + Iv) / 2 - mom(diag);
    const mid = (Iu + Iv) / 2; const r = Math.hypot((Iu - Iv) / 2, Iuv);
    const centroid = [c.X(), c.Y(), c.Z()];
    return { area, centroid, Iu, Iv, Iuv, polar: Iu + Iv, principal: [mid + r, mid - r], angle: (0.5 * Math.atan2(-2 * Iuv, Iu - Iv) * 180) / Math.PI };
  } finally { props.delete(); }
}
