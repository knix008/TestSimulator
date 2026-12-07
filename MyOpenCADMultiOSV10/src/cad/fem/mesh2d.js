// Triangle meshing of a planar region (no kernel, no DOM): the 2D studies (plane stress / strain, axisymmetric,
// magnetostatics, Stokes flow) work on it.
//
// Method:
//  1. The boundary: every loop (the first the outer boundary, the rest holes) is resampled so no boundary segment is
//     longer than the element size h; each piece keeps the tag of the segment it came from (a CAD edge).
//  2. Interior points on a triangular lattice of spacing h (alternate rows shifted by h/2), kept when inside the
//     region and at least 0.6·h from the boundary — so no interior point falls in a boundary segment's diametral
//     circle and the segments come out as Delaunay edges. A tiny deterministic jitter breaks the lattice's
//     co-circular quadruples.
//  3. Delaunay triangulation by Bowyer–Watson insertion (walking point location, cavity by circumcircle test,
//     neighbour links kept), in a snake order of grid cells so the walks stay short.
//  4. Boundary recovery: a boundary segment that is not an edge of the triangulation is split at its midpoint and
//     the triangulation is made again (a few rounds at most).
//  5. Triangles whose centroid lies outside the region (even–odd rule over all loops) are dropped; a few Laplacian
//     smoothing passes move the interior nodes, undone where a triangle would turn over.
//  6. Second order: a mid-side node on every edge (straight sides).
//
// Element node order: corners counter-clockwise, then mid-side nodes (0,1) (1,2) (2,0). Boundary edges keep their
// element's orientation (counter-clockwise around the region, clockwise around holes), so their outward normal is
// (dy, −dx) / length. Quality: 4√3·A / Σ l² (1 for an equilateral triangle).

import { quadsFromTriangles, quadraticCells, QUAD_EDGES } from './recombine.js';

const orient = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** Twice the signed area of a polygon. */
function signedArea(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length]; s += x0 * y1 - x1 * y0; }
  return s;
}

/** Even–odd point-in-region test over all loops. */
function inside(loops, x, y) {
  let c = false;
  for (const l of loops) {
    const P = l.points;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const [xi, yi] = P[i], [xj, yj] = P[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-300;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
  const qx = ax + t * dx - px, qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}

/**
 * Delaunay triangulation of points (x, y arrays) by Bowyer–Watson. Returns Int32Array of triangles (3 per,
 * counter-clockwise) over the given points only.
 */
export function delaunay(X, Y) {
  const n = X.length;
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (let i = 0; i < n; i++) { lx = Math.min(lx, X[i]); ly = Math.min(ly, Y[i]); hx = Math.max(hx, X[i]); hy = Math.max(hy, Y[i]); }
  const span = Math.max(hx - lx, hy - ly) || 1, cx = (lx + hx) / 2, cy = (ly + hy) / 2;
  const px = new Float64Array(n + 3), py = new Float64Array(n + 3);
  px.set(X); py.set(Y);
  px[n] = cx - 40 * span; py[n] = cy - 30 * span;
  px[n + 1] = cx + 40 * span; py[n + 1] = cy - 30 * span;
  px[n + 2] = cx; py[n + 2] = cy + 40 * span;
  let cap = 2 * n + 16;
  let tv = new Int32Array(3 * cap), tn = new Int32Array(3 * cap), alive = new Uint8Array(cap);
  let nt = 0;
  const free = [];
  const grow = () => {
    cap *= 2;
    const a = new Int32Array(3 * cap); a.set(tv); tv = a;
    const b = new Int32Array(3 * cap); b.set(tn); tn = b;
    const c = new Uint8Array(cap); c.set(alive); alive = c;
  };
  const newTri = (a, b, c) => {
    let t = free.length ? free.pop() : nt++;
    if (t >= cap) grow();
    tv[3 * t] = a; tv[3 * t + 1] = b; tv[3 * t + 2] = c; tn[3 * t] = tn[3 * t + 1] = tn[3 * t + 2] = -1; alive[t] = 1;
    return t;
  };
  newTri(n, n + 1, n + 2);
  const inCircle = (t, x, y) => {
    const a = tv[3 * t], b = tv[3 * t + 1], c = tv[3 * t + 2];
    const adx = px[a] - x, ady = py[a] - y, bdx = px[b] - x, bdy = py[b] - y, cdx = px[c] - x, cdy = py[c] - y;
    const det = (adx * adx + ady * ady) * (bdx * cdy - cdx * bdy) - (bdx * bdx + bdy * bdy) * (adx * cdy - cdx * ady) + (cdx * cdx + cdy * cdy) * (adx * bdy - bdx * ady);
    const scale = (adx * adx + ady * ady + bdx * bdx + bdy * bdy + cdx * cdx + cdy * cdy) ** 2;
    return det > 1e-12 * scale;
  };
  const contains = (t, x, y) => {
    for (let i = 0; i < 3; i++) {
      const a = tv[3 * t + (i + 1) % 3], b = tv[3 * t + (i + 2) % 3];
      if (orient(px[a], py[a], px[b], py[b], x, y) < 0) return false;
    }
    return true;
  };
  const locate = (start, x, y) => {
    let t = start;
    if (!alive[t]) t = 0;
    if (!alive[t]) for (t = 0; t < nt && !alive[t]; t++);
    for (let steps = 0; steps < 4 * (nt + 10); steps++) {
      let moved = false;
      for (let i = 0; i < 3; i++) {
        const a = tv[3 * t + (i + 1) % 3], b = tv[3 * t + (i + 2) % 3];
        if (orient(px[a], py[a], px[b], py[b], x, y) < 0 && tn[3 * t + i] >= 0) { t = tn[3 * t + i]; moved = true; break; }
      }
      if (!moved) return t;
    }
    for (let q = 0; q < nt; q++) if (alive[q] && contains(q, x, y)) return q;
    return -1;
  };
  // Insertion order: snake over grid cells.
  const g = Math.max(1, Math.round(Math.sqrt(n / 4)));
  const order = Array.from({ length: n }, (_, i) => i);
  const cell = (i) => { const cx2 = Math.min(g - 1, Math.floor(((X[i] - lx) / (hx - lx || 1)) * g)), cy2 = Math.min(g - 1, Math.floor(((Y[i] - ly) / (hy - ly || 1)) * g)); return cy2 * g + (cy2 % 2 ? g - 1 - cx2 : cx2); };
  const keys = order.map(cell);
  order.sort((a, b) => keys[a] - keys[b]);
  let last = 0;
  const mark = new Int32Array(cap).fill(-1);
  let markArr = mark;
  for (let k = 0; k < order.length; k++) {
    const p = order[k], x = px[p], y = py[p];
    const t0 = locate(last, x, y);
    if (t0 < 0) continue;
    if (markArr.length < cap) { const m = new Int32Array(cap).fill(-1); m.set(markArr); markArr = m; }
    // Cavity: triangles whose circumcircle holds p, connected to t0.
    const cavity = [t0]; markArr[t0] = k;
    const edges = [];   // [a, b, outerTri]
    for (let h = 0; h < cavity.length; h++) {
      const t = cavity[h];
      for (let i = 0; i < 3; i++) {
        const o = tn[3 * t + i], a = tv[3 * t + (i + 1) % 3], b = tv[3 * t + (i + 2) % 3];
        if (o >= 0 && markArr[o] === k) continue;
        if (o >= 0 && inCircle(o, x, y)) { markArr[o] = k; cavity.push(o); continue; }
        edges.push(a, b, o);
      }
    }
    // A cavity edge may have become interior after a later triangle joined: keep only edges whose outer triangle is not in the cavity.
    for (const t of cavity) { alive[t] = 0; free.push(t); }
    const made = [], byFirst = new Map();
    for (let e = 0; e < edges.length; e += 3) {
      const a = edges[e], b = edges[e + 1], o = edges[e + 2];
      if (o >= 0 && markArr[o] === k) continue;
      const t = newTri(a, b, p);
      if (markArr.length < cap) { const m = new Int32Array(cap).fill(-1); m.set(markArr); markArr = m; }
      markArr[t] = -1;
      tn[3 * t + 2] = o;
      if (o >= 0) for (let j = 0; j < 3; j++) { const oa = tv[3 * o + (j + 1) % 3], ob = tv[3 * o + (j + 2) % 3]; if (oa === b && ob === a) tn[3 * o + j] = t; }
      made.push(t); byFirst.set(a, t);
    }
    for (const t of made) {
      const a = tv[3 * t], b = tv[3 * t + 1];
      const nb = byFirst.get(b);
      if (nb !== undefined) { tn[3 * t] = nb; tn[3 * nb + 1] = t; }
      void a;
    }
    last = made[0] ?? last;
  }
  const out = [];
  for (let t = 0; t < nt; t++) {
    if (!alive[t]) continue;
    const a = tv[3 * t], b = tv[3 * t + 1], c = tv[3 * t + 2];
    if (a >= n || b >= n || c >= n) continue;
    out.push(a, b, c);
  }
  return Int32Array.from(out);
}

/** Shape quality of a triangle: 4√3·A / Σ l² (1 equilateral, 0 degenerate). */
export function triangleQuality(ax, ay, bx, by, cx, cy) {
  const A = 0.5 * orient(ax, ay, bx, by, cx, cy);
  const s = (bx - ax) ** 2 + (by - ay) ** 2 + (cx - bx) ** 2 + (cy - by) ** 2 + (ax - cx) ** 2 + (ay - cy) ** 2;
  return s > 0 ? (4 * Math.sqrt(3) * A) / s : 0;
}

/**
 * Meshes a region. loops: [{ points: [[x, y], …], tags: [tag per segment i → i+1] }] (first the outer boundary).
 * Options: size (element size, default the longest side / 16), order (1 or 2, default 2), regions ([{ points }]
 * closed polygons inside the region — a conductor, a magnet: their sides become mesh edges, each element gets the
 * index of the last region its centroid lies in, or −1, in `region`).
 */
export function mesh2d(loops, { size = null, order = 2, regions = [], recombine = false } = {}) {
  const fail = (error) => ({ ok: false, error, order, nn: 0, ne: 0, npe: order === 2 ? 6 : 3, nodes: new Float64Array(0), elements: new Int32Array(0), boundary: { npe: order === 2 ? 3 : 2, edges: new Int32Array(0), tag: new Int32Array(0), nb: 0 }, size: 0, quality: { min: 0, mean: 0 }, area: 0 });
  const L = (loops ?? []).filter((l) => l?.points?.length >= 3).map((l) => ({ points: l.points.map((p) => [Number(p[0]), Number(p[1])]), tags: l.tags ?? [] }));
  if (!L.length) return fail('empty');
  let lx = Infinity, ly = Infinity, hx = -Infinity, hy = -Infinity;
  for (const p of L[0].points) { lx = Math.min(lx, p[0]); ly = Math.min(ly, p[1]); hx = Math.max(hx, p[0]); hy = Math.max(hy, p[1]); }
  const ext = Math.max(hx - lx, hy - ly);
  if (!(ext > 0)) return fail('empty');
  // Recombined into quads (3 per triangle, recombine.js): triangles at twice the size give quads of it.
  const h = (size > 0 ? Number(size) : ext / 16) * (recombine ? 2 : 1);
  // Boundary points (shared) and segments [i, j, tag].
  const BX = [], BY = [];
  let segs = [];
  for (const l of L) {
    const start = BX.length;
    const P = l.points, m = P.length;
    for (let i = 0; i < m; i++) {
      const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % m], len = Math.hypot(x1 - x0, y1 - y0);
      const k = Math.max(1, Math.ceil(len / h - 1e-9));
      const tag = l.tags[i] ?? i;
      for (let s = 0; s < k; s++) {
        const idx = BX.length;
        BX.push(x0 + ((x1 - x0) * s) / k); BY.push(y0 + ((y1 - y0) * s) / k);
        segs.push([idx, -1, tag]);
      }
    }
    // Link each segment to the next point (wrapping in the loop).
    for (let q = start; q < BX.length; q++) segs[q][1] = q + 1 < BX.length ? q + 1 : start;
  }
  // Region sides: inner constraint segments (not part of the inside test). A point on an existing boundary point
  // is shared; a side that repeats a boundary segment is not added again.
  const R = (regions ?? []).filter((r) => r?.points?.length >= 3).map((r) => r.points.map((p) => [Number(p[0]), Number(p[1])]));
  const tolP = 1e-6 * h;
  const pointAt = (x, y) => {
    for (let i = 0; i < BX.length; i++) if (Math.abs(BX[i] - x) < tolP && Math.abs(BY[i] - y) < tolP) return i;
    BX.push(x); BY.push(y); return BX.length - 1;
  };
  const segKey = new Set(segs.map((q) => (q[0] < q[1] ? `${q[0]}_${q[1]}` : `${q[1]}_${q[0]}`)));
  for (const P of R) {
    const m = P.length, ring = [];
    for (let i = 0; i < m; i++) {
      const [x0, y0] = P[i], [x1, y1] = P[(i + 1) % m], len = Math.hypot(x1 - x0, y1 - y0);
      const k = Math.max(1, Math.ceil(len / h - 1e-9));
      for (let q = 0; q < k; q++) ring.push(pointAt(x0 + ((x1 - x0) * q) / k, y0 + ((y1 - y0) * q) / k));
    }
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (a === b || segKey.has(key)) continue;
      segKey.add(key); segs.push([a, b, -2]);
    }
  }
  // Interior lattice.
  const IX = [], IY = [];
  const dy = (h * Math.sqrt(3)) / 2, keep2 = (0.6 * h) ** 2;
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 4294967296 - 0.5; };
  // Boundary segment bucket grid for distance tests.
  const gs = Math.max(h, ext / 200), gx = Math.ceil((hx - lx) / gs) + 3, gy = Math.ceil((hy - ly) / gs) + 3, grid = new Map();
  const gkey = (i, j) => j * gx + i;
  const segGeom = () => {
    grid.clear();
    segs.forEach((s, q) => {
      const ax = BX[s[0]], ay = BY[s[0]], bx = BX[s[1]], by = BY[s[1]];
      const i0 = Math.floor((Math.min(ax, bx) - lx) / gs) + 1, i1 = Math.floor((Math.max(ax, bx) - lx) / gs) + 1, j0 = Math.floor((Math.min(ay, by) - ly) / gs) + 1, j1 = Math.floor((Math.max(ay, by) - ly) / gs) + 1;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const key = gkey(i, j); let a = grid.get(key); if (!a) grid.set(key, (a = [])); a.push(q); }
    });
  };
  segGeom();
  const nearBoundary = (x, y) => {
    const r = Math.ceil(0.6 * h / gs) + 1, ci = Math.floor((x - lx) / gs) + 1, cj = Math.floor((y - ly) / gs) + 1;
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (const q of grid.get(gkey(i, j)) ?? []) {
      const s = segs[q];
      if (segDist2(x, y, BX[s[0]], BY[s[0]], BX[s[1]], BY[s[1]]) < keep2) return true;
    }
    return false;
  };
  for (let row = 0, y = ly + dy / 2; y < hy; row++, y += dy) {
    for (let x = lx + (row % 2 ? h / 2 : 0); x < hx; x += h) {
      if (!inside(L, x, y) || nearBoundary(x, y)) continue;
      IX.push(x + 1e-4 * h * rnd()); IY.push(y + 1e-4 * h * rnd());
    }
  }
  // Triangulate, recovering the boundary segments.
  let tris = null;
  for (let round = 0; round < 8; round++) {
    const X = Float64Array.from([...BX, ...IX]), Y = Float64Array.from([...BY, ...IY]);
    tris = delaunay(X, Y);
    const edgeSet = new Set();
    const key = (a, b) => (a < b ? a * 4294967296 + b : b * 4294967296 + a);
    for (let t = 0; t < tris.length; t += 3) for (let i = 0; i < 3; i++) edgeSet.add(key(tris[t + i], tris[t + (i + 1) % 3]));
    const missing = segs.filter((s) => !edgeSet.has(key(s[0], s[1])));
    if (!missing.length) break;
    if (round === 7) return fail('boundary-recovery');
    // Split each missing segment at its midpoint (new boundary point), drop interior points that crowd it.
    const next = [];
    for (const s of segs) {
      if (!missing.includes(s)) { next.push(s); continue; }
      const idx = BX.length;
      BX.push((BX[s[0]] + BX[s[1]]) / 2); BY.push((BY[s[0]] + BY[s[1]]) / 2);
      next.push([s[0], idx, s[2]], [idx, s[1], s[2]]);
    }
    segs = next;
    // Interior points move up past the new boundary points in the index space: keep them, renumbering is implicit
    // (boundary points first). Remove interior points inside the diametral circles of the shorter segments.
    const keepI = [];
    for (let i = 0; i < IX.length; i++) {
      let bad = false;
      for (const s of segs) {
        const mx = (BX[s[0]] + BX[s[1]]) / 2, my = (BY[s[0]] + BY[s[1]]) / 2, r2 = ((BX[s[0]] - BX[s[1]]) ** 2 + (BY[s[0]] - BY[s[1]]) ** 2) / 4;
        if ((IX[i] - mx) ** 2 + (IY[i] - my) ** 2 < r2 * 1.0001) { bad = true; break; }
      }
      if (!bad) keepI.push(i);
    }
    const nx = keepI.map((i) => IX[i]), ny = keepI.map((i) => IY[i]);
    IX.length = 0; IY.length = 0; IX.push(...nx); IY.push(...ny);
  }
  const nb0 = BX.length;
  const PX = [...BX, ...IX], PY = [...BY, ...IY];
  // Keep the triangles inside the region.
  const kept = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    const cx = (PX[a] + PX[b] + PX[c]) / 3, cy = (PY[a] + PY[b] + PY[c]) / 3;
    if (!inside(L, cx, cy)) continue;
    if (Math.abs(orient(PX[a], PY[a], PX[b], PY[b], PX[c], PY[c])) < 1e-14 * h * h) continue;
    kept.push(a, b, c);
  }
  // Compact the node numbering (drop points no triangle uses).
  const used = new Int32Array(PX.length).fill(-1);
  let nc = 0;
  for (const v of kept) if (used[v] < 0) used[v] = nc++;
  let cx = new Float64Array(nc), cy = new Float64Array(nc), isB = new Uint8Array(nc);
  for (let i = 0; i < PX.length; i++) if (used[i] >= 0) { cx[used[i]] = PX[i]; cy[used[i]] = PY[i]; if (i < nb0) isB[used[i]] = 1; }
  let tri = Int32Array.from(kept, (v) => used[v]);
  let ne = tri.length / 3;
  if (!ne) return fail('empty');
  // Laplacian smoothing of interior nodes.
  const adj = Array.from({ length: nc }, () => new Set()), nodeTris = Array.from({ length: nc }, () => []);
  for (let t = 0; t < ne; t++) for (let i = 0; i < 3; i++) { const a = tri[3 * t + i], b = tri[3 * t + (i + 1) % 3]; adj[a].add(b); adj[b].add(a); nodeTris[a].push(t); }
  const minQ = (n) => { let q = Infinity; for (const t of nodeTris[n]) { const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2]; q = Math.min(q, triangleQuality(cx[a], cy[a], cx[b], cy[b], cx[c], cy[c])); } return q; };
  for (let pass = 0; pass < 4; pass++) {
    for (let n = 0; n < nc; n++) {
      if (isB[n] || !adj[n].size) continue;
      let sx = 0, sy = 0; for (const m of adj[n]) { sx += cx[m]; sy += cy[m]; }
      const ox = cx[n], oy = cy[n], q0 = minQ(n);
      cx[n] = sx / adj[n].size; cy[n] = sy / adj[n].size;
      if (minQ(n) < q0) { cx[n] = ox; cy[n] = oy; }
    }
  }
  // Segment tags by corner pair.
  const segTag = new Map();
  const pk = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (const s of segs) if (used[s[0]] >= 0 && used[s[1]] >= 0) segTag.set(pk(used[s[0]], used[s[1]]), s[2]);
  // Quads: every triangle into 3; the solver triangles are the quads' halves, a boundary segment's halves keep its tag.
  let quadCorners = null;
  if (recombine) {
    const ax = Array.from(cx), ay = Array.from(cy), ab = Array.from(isB);
    const r = quadsFromTriangles(tri, ax, ay, ab, (a, b) => segTag.has(pk(a, b)));
    for (const [k, t] of [...segTag]) { const m = r.mids.get(k); if (m == null) continue; const [a, b] = k.split('_').map(Number); segTag.set(pk(a, m), t); segTag.set(pk(m, b), t); }
    tri = Int32Array.from(r.tri); ne = tri.length / 3; quadCorners = r.quads;
    cx = Float64Array.from(ax); cy = Float64Array.from(ay); isB = Uint8Array.from(ab);
  }
  // Edges: count to find the boundary (kept in element orientation); mid-side nodes for order 2.
  const edgeCount = new Map();
  for (let t = 0; t < ne; t++) for (let i = 0; i < 3; i++) { const k = pk(tri[3 * t + i], tri[3 * t + (i + 1) % 3]); edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1); }
  const npe = order === 2 ? 6 : 3;
  const nodesX = Array.from(cx), nodesY = Array.from(cy);
  const mid = new Map();
  const elements = new Int32Array(npe * ne);
  for (let t = 0; t < ne; t++) {
    for (let i = 0; i < 3; i++) elements[npe * t + i] = tri[3 * t + i];
    if (order === 2) for (let i = 0; i < 3; i++) {
      const a = tri[3 * t + i], b = tri[3 * t + (i + 1) % 3], k = pk(a, b);
      let m = mid.get(k);
      if (m === undefined) { m = nodesX.length; nodesX.push((nodesX[a] + nodesX[b]) / 2); nodesY.push((nodesY[a] + nodesY[b]) / 2); mid.set(k, m); }
      elements[npe * t + 3 + i] = m;
    }
  }
  const bEdges = [], bTag = [];
  for (let t = 0; t < ne; t++) for (let i = 0; i < 3; i++) {
    const a = tri[3 * t + i], b = tri[3 * t + (i + 1) % 3], k = pk(a, b);
    if (edgeCount.get(k) !== 1) continue;
    bEdges.push(a, b); if (order === 2) bEdges.push(elements[npe * t + 3 + i]);
    bTag.push(segTag.has(k) ? segTag.get(k) : -1);
  }
  const nn = nodesX.length, nodes = new Float64Array(2 * nn);
  for (let i = 0; i < nn; i++) { nodes[2 * i] = nodesX[i]; nodes[2 * i + 1] = nodesY[i]; }
  let qmin = Infinity, qsum = 0, area = 0;
  for (let t = 0; t < ne; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    const q = triangleQuality(cx[a], cy[a], cx[b], cy[b], cx[c], cy[c]);
    qmin = Math.min(qmin, q); qsum += q; area += 0.5 * orient(cx[a], cy[a], cx[b], cy[b], cx[c], cy[c]);
  }
  void signedArea;
  // Region of each element (centroid test, the last region wins).
  const region = new Int32Array(ne).fill(-1);
  if (R.length) for (let t = 0; t < ne; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    const x = (cx[a] + cx[b] + cx[c]) / 3, y = (cy[a] + cy[b] + cy[c]) / 3;
    R.forEach((P, r) => { if (inside([{ points: P }], x, y)) region[t] = r; });
  }
  const recombined = quadCorners ? {
    type: order === 2 ? 'quad8' : 'quad4', count: quadCorners.length / 4,
    cells: order === 2 ? quadraticCells(quadCorners, 4, QUAD_EDGES, (a, b) => mid.get(pk(a, b))) : Int32Array.from(quadCorners),
  } : null;
  return {
    ok: true, order, nn, ne, npe, nodes, elements, region, recombined,
    boundary: { npe: order === 2 ? 3 : 2, edges: Int32Array.from(bEdges), tag: Int32Array.from(bTag), nb: bTag.length },
    size: h, quality: { min: qmin, mean: qsum / ne }, area,
  };
}

/** The boundary edges (indices into mesh.boundary) carrying any of the tags. */
export function edgesWithTags(mesh, tags) {
  const set = new Set((tags ?? []).map(Number)), out = [];
  for (let e = 0; e < mesh.boundary.nb; e++) if (set.has(mesh.boundary.tag[e])) out.push(e);
  return out;
}

/** Nodes on the boundary edges carrying the tags. */
export function nodesWithTags(mesh, tags) {
  const s = new Set(), k = mesh.boundary.npe;
  for (const e of edgesWithTags(mesh, tags)) for (let a = 0; a < k; a++) s.add(mesh.boundary.edges[k * e + a]);
  return [...s];
}
