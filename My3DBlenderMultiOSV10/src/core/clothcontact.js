// Cloth against things and against itself: which triangles come near each other, where, and the changes of speed that keep them apart
// (impulses after Bridson, Fedkiw and Anderson 2002, without the moving-contact part).
const TINY = 1.2e-7;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; const along = (a, d, t) => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const clamp = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Boxes round triangles in a tree that keeps its shape while the corners move. */
export class TriBoxes {
  constructor(x, tris, margin = 0) {
    this.tris = tris; this.margin = margin; const n = tris.length; this.order = new Uint32Array(n).map((_, i) => i); this.nodes = [];
    const mid = new Float64Array(n * 3); tris.forEach((t, i) => { for (let k = 0; k < 3; k++) mid[i * 3 + k] = x[t[0] * 3 + k] + x[t[1] * 3 + k] + x[t[2] * 3 + k]; });
    const build = (from, to) => {
      const id = this.nodes.length; const node = { from, to, left: -1, right: -1 }; this.nodes.push(node);
      if (to - from > 4) {
        let axis = 0, wide = -1; for (let k = 0; k < 3; k++) { let lo = Infinity, hi = -Infinity; for (let i = from; i < to; i++) { const c = mid[this.order[i] * 3 + k]; if (c < lo) lo = c; if (c > hi) hi = c; } if (hi - lo > wide) { wide = hi - lo; axis = k; } }
        this.order.subarray(from, to).sort((a, b) => mid[a * 3 + axis] - mid[b * 3 + axis] || a - b);
        const half = (from + to) >> 1; node.left = build(from, half); node.right = build(half, to);
      }
      return id;
    };
    if (n) build(0, n);
    this.box = new Float64Array(this.nodes.length * 6); this.own = new Float64Array(n * 6); this.fit(x);
  }
  fit(x) {
    const { tris, own, box, nodes, order, margin } = this;
    for (let i = 0; i < tris.length; i++) { const [a, b, c] = tris[i]; for (let k = 0; k < 3; k++) { const p = x[a * 3 + k], q = x[b * 3 + k], r = x[c * 3 + k]; own[i * 6 + k] = Math.min(p, q, r) - margin; own[i * 6 + 3 + k] = Math.max(p, q, r) + margin; } }
    for (let id = nodes.length - 1; id >= 0; id--) {
      const n = nodes[id]; const o = id * 6;
      for (let k = 0; k < 3; k++) {
        if (n.left >= 0) { box[o + k] = Math.min(box[n.left * 6 + k], box[n.right * 6 + k]); box[o + 3 + k] = Math.max(box[n.left * 6 + 3 + k], box[n.right * 6 + 3 + k]); continue; }
        let lo = Infinity, hi = -Infinity; for (let i = n.from; i < n.to; i++) { const t = order[i] * 6; if (own[t + k] < lo) lo = own[t + k]; if (own[t + 3 + k] > hi) hi = own[t + 3 + k]; } box[o + k] = lo; box[o + 3 + k] = hi;
      }
    }
  }
  /** Calls `found(id)` for each triangle whose box meets the one at `o` in `b`. */
  each(b, o, found) {
    const { nodes, box, own, order } = this; if (!nodes.length) return; const apart = (c, i) => b[o] > c[i + 3] || b[o + 3] < c[i] || b[o + 1] > c[i + 4] || b[o + 4] < c[i + 1] || b[o + 2] > c[i + 5] || b[o + 5] < c[i + 2];
    const stack = [0];
    while (stack.length) { const id = stack.pop(); if (apart(box, id * 6)) continue; const n = nodes[id]; if (n.left >= 0) { stack.push(n.right, n.left); continue; } for (let i = n.from; i < n.to; i++) if (!apart(own, order[i] * 6)) found(order[i]); }
  }
}

/** The point of a triangle nearest to p. */
function onTri(p, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a); const d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b); const d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return along(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c); const d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return along(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return along(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
  const t = 1 / (va + vb + vc); return along(along(a, ab, vb * t), ac, vc * t);
}
/** Where a line from p along d goes through a triangle (in lengths of d), or null. */
function through(p, d, [a, b, c]) {
  const e1 = sub(b, a), e2 = sub(c, a), h = cross(d, e2); const det = dot(e1, h); if (Math.abs(det) < 1e-12) return null;
  const s = sub(p, a); const u = dot(s, h) / det; if (u < 0 || u > 1) return null; const q = cross(s, e1); const v = dot(d, q) / det; if (v < 0 || u + v > 1) return null;
  return dot(e2, q) / det;
}
/** Whether a triangle's corners lie on both sides of another's plane, or on it. */
function straddles([p, q, r], [a, b, c]) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2]; const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx;
  const d = x * a[0] + y * a[1] + z * a[2]; const i = x * p[0] + y * p[1] + z * p[2] - d, j = x * q[0] + y * q[1] + z * q[2] - d, k = x * r[0] + y * r[1] + z * r[2] - d;
  const e = 1e-9 * (Math.abs(x) + Math.abs(y) + Math.abs(z)); return !((i > e && j > e && k > e) || (i < -e && j < -e && k < -e));
}
const EDGE = new Float64Array(6);
/** The distance of two edges, squared; their nearest points are left in EDGE. */
function betweenEdges(p, p1, q, q1) {
  const ax = p1[0] - p[0], ay = p1[1] - p[1], az = p1[2] - p[2], bx = q1[0] - q[0], by = q1[1] - q[1], bz = q1[2] - q[2], rx = p[0] - q[0], ry = p[1] - q[1], rz = p[2] - q[2];
  const a = ax * ax + ay * ay + az * az, e = bx * bx + by * by + bz * bz, f = bx * rx + by * ry + bz * rz; let s = 0, t = 0;
  if (a <= TINY) { if (e > TINY) t = clamp(f / e); } else {
    const c = ax * rx + ay * ry + az * rz;
    if (e <= TINY) s = clamp(-c / a); else { const b = ax * bx + ay * by + az * bz; const m = a * e - b * b; s = m ? clamp((b * f - c * e) / m) : 0; t = (b * s + f) / e; if (t < 0) { t = 0; s = clamp(-c / a); } else if (t > 1) { t = 1; s = clamp((b - c) / a); } }
  }
  EDGE[0] = p[0] + ax * s; EDGE[1] = p[1] + ay * s; EDGE[2] = p[2] + az * s; EDGE[3] = q[0] + bx * t; EDGE[4] = q[1] + by * t; EDGE[5] = q[2] + bz * t;
  const x = EDGE[0] - EDGE[3], y = EDGE[1] - EDGE[4], z = EDGE[2] - EDGE[5]; return x * x + y * y + z * z;
}
/**
 * How far two triangles are apart and where: { distance, a, b, way } with `way` from b to a (the way a has to go). `oneSided`: b has an inside, where a does not belong;
 * `byFace`: a is pushed along b's normal.
 */
export function nearest(A, B, oneSided = false, byFace = false) {
  let normal = null; let behind = false; const onA = [], onB = [];
  if (straddles(A, B) && straddles(B, A)) for (let i = 0; i < 3; i++) {
    const p = A[i], d = sub(A[(i + 1) % 3], p); let t = through(p, d, B); if (t != null && t >= 0 && t <= 1) onA.push(along(p, d, t));
    const q = B[i], g = sub(B[(i + 1) % 3], q); t = through(q, g, A); if (t != null && t >= 0 && t <= 1) onB.push(along(q, g, t));
  }
  if (oneSided || byFace) { normal = cross(sub(B[1], B[0]), sub(B[2], B[0])); const l = Math.hypot(...normal) || 1; normal = normal.map((c) => c / l); }
  if (onA.length === 1 && onB.length === 1) return { distance: 0, a: onA[0], b: onB[0], way: byFace ? normal : sub(onB[0], onA[0]) };
  if (oneSided) { const mid = [0, 1, 2].map((k) => (B[0][k] + B[1][k] + B[2][k]) / 3); behind = A.some((p) => dot(sub(p, mid), normal) < 0); }
  if (behind && oneSided) {
    // As deep as a lies under b: that far along b's normal brings it out.
    let deep = 0; let found = null; const back = normal.map((c) => -c);
    for (let i = 0; i < 3; i++) {
      let t = through(A[i], normal, B); if (t != null && t > deep) { deep = t; found = { a: A[i], b: along(A[i], normal, t) }; }
      t = through(B[i], back, A); if (t != null && t > deep) { deep = t; found = { a: along(B[i], back, t), b: B[i] }; }
    }
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      // Edges that cross when seen along the normal.
      const p = A[i], d = sub(A[(i + 1) % 3], p), q = B[j], e = sub(B[(j + 1) % 3], q); const wall = cross(e, normal); const k = dot(d, wall); if (Math.abs(k) < 1e-12) continue;
      const t = dot(sub(q, p), wall) / k; if (t < 0 || t > 1) continue;
      const c = along(p, d, t); const s = dot(sub(c, q), e) / dot(e, e); if (s < 0 || s > 1) continue;
      const foot = along(q, e, s); const gap = sub(c, foot); const l = Math.hypot(...gap); if (l > deep && dot(gap, normal) < 0) { deep = l; found = { a: c, b: foot }; }
    }
    if (found) return { distance: 0, a: found.a, b: found.b, way: byFace ? normal : sub(found.b, found.a) };
  }
  let best = Infinity; let a = null, b = null; const keep = (p, q) => { const d = sub(p, q); const l = dot(d, d); if (l < best) { best = l; a = p; b = q; } };
  for (let i = 0; i < 3; i++) keep(A[i], onTri(A[i], B));
  for (let i = 0; i < 3; i++) keep(onTri(B[i], A), B[i]);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const l = betweenEdges(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]); if (l < best) { best = l; a = [EDGE[0], EDGE[1], EDGE[2]]; b = [EDGE[3], EDGE[4], EDGE[5]]; } }
  // Poked through: back the way it came.
  if ((onA.length > 1 || onB.length > 1) && !oneSided) return { distance: 0, a, b, way: byFace ? normal : sub(b, a) };
  const way = sub(a, b);
  if (behind && dot(way, normal) < -1e-6 * Math.sqrt(best)) return { distance: Infinity, way: [0, 0, 0] };
  return { distance: Math.sqrt(best), a, b, way: byFace ? normal : way };
}
/** How much each corner of a triangle counts at a point on it. */
function shares(p, [a, b, c]) {
  const e1 = sub(b, a), e2 = sub(c, a), r = sub(p, a); const g11 = dot(e1, e1), g12 = dot(e1, e2), g22 = dot(e2, e2); const det = g11 * g22 - g12 * g12; if (Math.abs(det) < 1e-18) return [1 / 3, 1 / 3, 1 / 3];
  const d1 = dot(e1, r), d2 = dot(e2, r); const v = (d1 * g22 - d2 * g12) / det, w = (d2 * g11 - d1 * g12) / det; return [1 - v - w, v, w];
}
/**
 * Whether two triangles are surely further apart than `reach`, told from their planes alone. With `oneSided`, t has an inside, where nothing is far.
 */
function farApart(x, s, y, t, reach, oneSided) {
  const a = s[0] * 3, b = s[1] * 3, c = s[2] * 3, p = t[0] * 3, q = t[1] * 3, r = t[2] * 3;
  let ux = y[q] - y[p], uy = y[q + 1] - y[p + 1], uz = y[q + 2] - y[p + 2], wx = y[r] - y[p], wy = y[r + 1] - y[p + 1], wz = y[r + 2] - y[p + 2];
  let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; let far = reach * Math.sqrt(nx * nx + ny * ny + nz * nz); let d = nx * y[p] + ny * y[p + 1] + nz * y[p + 2];
  let i = nx * x[a] + ny * x[a + 1] + nz * x[a + 2] - d, j = nx * x[b] + ny * x[b + 1] + nz * x[b + 2] - d, k = nx * x[c] + ny * x[c + 1] + nz * x[c + 2] - d;
  if (i > far && j > far && k > far) return true; if (oneSided) { if (i < 0 || j < 0 || k < 0) return false; } else if (i < -far && j < -far && k < -far) return true;
  ux = x[b] - x[a]; uy = x[b + 1] - x[a + 1]; uz = x[b + 2] - x[a + 2]; wx = x[c] - x[a]; wy = x[c + 1] - x[a + 1]; wz = x[c + 2] - x[a + 2];
  nx = uy * wz - uz * wy; ny = uz * wx - ux * wz; nz = ux * wy - uy * wx; far = reach * Math.sqrt(nx * nx + ny * ny + nz * nz); d = nx * x[a] + ny * x[a + 1] + nz * x[a + 2];
  i = nx * y[p] + ny * y[p + 1] + nz * y[p + 2] - d; j = nx * y[q] + ny * y[q + 1] + nz * y[q + 2] - d; k = nx * y[r] + ny * y[r + 1] + nz * y[r + 2] - d;
  return (i > far && j > far && k > far) || (i < -far && j < -far && k < -far);
}
const three = (x, t) => t.map((i) => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]]);
const mix = (v, t, w) => { const o = [0, 0, 0]; for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[k] += v[t[c] * 3 + k] * w[c]; return o; };

/**
 * One kind of contact answered: near pairs are given changes of speed that stop them coming nearer and, where they are too near already, part them.
 * Every corner keeps the greatest change it was given along each axis. `pairs`: { A, B, way (unit), distance, wa, wb, v (speeds of B or null: the cloth itself), friction }.
 */
function answer(sheet, v, pairs, { least, dt, most, part = 1.5 }) {
  const n = sheet.n; const change = new Float64Array(n * 3); const hit = new Uint8Array(n); const limit = (most * dt) ** 2; let any = false;
  const give = (i, d) => { if (limit > 0 && dot(d, d) > limit) return; for (let k = 0; k < 3; k++) if (Math.abs(change[i * 3 + k]) < Math.abs(d[k])) change[i * 3 + k] = d[k]; hit[i] = 1; };
  for (const p of pairs) {
    const rel = sub(mix(p.v ?? v, p.B, p.wb), mix(v, p.A, p.wa)); const speed = dot(rel, p.way); const short = least - p.distance; const out = [0, 0, 0]; let touched = false;
    if (speed > 0) {
      const side = along(rel, p.way, -speed); const l = Math.hypot(...side); const rub = Math.min(p.friction * 0.01 * speed, l);
      if (rub > TINY) for (let k = 0; k < 3; k++) out[k] += (side[k] / l) * (rub / 1.5);
      let push = speed / part;
      for (let k = 0; k < 3; k++) out[k] += p.way[k] * push;
      if (short > TINY && speed < (0.1 * short) / dt) { const more = Math.max(push, Math.min(short / dt, (0.1 * short) / dt - speed, push > TINY ? 5 * push : Infinity)); push = more / 1.5; for (let k = 0; k < 3; k++) out[k] += p.way[k] * push; }
      touched = true;
    } else if (short > TINY) { const push = short / dt / (3 * part); for (let k = 0; k < 3; k++) out[k] += p.way[k] * push; touched = true; }
    if (!touched) continue;
    any = true;
    p.A.forEach((i, c) => give(i, out.map((o) => o * p.wa[c])));
    if (!p.v) p.B.forEach((i, c) => give(i, out.map((o) => -o * p.wb[c])));
  }
  if (!any) return 0;
  let moved = 0; for (let i = 0; i < n; i++) if (hit[i]) { for (let k = 0; k < 3; k++) v[i * 3 + k] += change[i * 3 + k]; moved++; }
  return moved;
}
/**
 * Keeps a sheet off other things and off itself for one step: changes `sheet.sys.v`. `walls`: [{ x (corners at the end of the step), v (their speeds), tris, boxes, thickness, friction, oneSided, byFace }].
 */
export function meetAll(sheet, dt, walls) {
  const { set, tris, sys, n, weights } = sheet; const { x, v } = sys; const at = new Float64Array(n * 3);
  const place = () => { for (let i = 0; i < n * 3; i++) at[i] = x[i] + (sys.fixed[(i / 3) | 0] ? pinned[i] : v[i]) * dt; };
  const pinned = Float64Array.from(v); place();
  const mine = sheet.boxes ??= new TriBoxes(at, tris, 0); const other = !set.collision ? [] : walls; let round = 0; let moved;
  do {
    moved = 0;
    if (other.length) {
      mine.fit(at);
      const lists = other.map((w) => {
        const pairs = []; const reach = set.distance + w.thickness; const b = new Float64Array(6);
        for (let t = 0; t < tris.length; t++) {
          if (weights.noTouch && tris[t].some((i) => weights.noTouch[i] > 0.5)) continue;
          for (let k = 0; k < 3; k++) { b[k] = mine.own[t * 6 + k] - reach; b[k + 3] = mine.own[t * 6 + 3 + k] + reach; }
          w.boxes.each(b, 0, (o) => {
            if (farApart(at, tris[t], w.x, w.tris[o], reach + 1e-6, w.oneSided)) return;
            const A = three(at, tris[t]), B = three(w.x, w.tris[o]); const c = nearest(A, B, w.oneSided, w.byFace); const l = Math.hypot(...c.way);
            if (c.distance <= reach + TINY && l * l > TINY) pairs.push({ A: tris[t], B: w.tris[o], way: c.way.map((q) => q / l), distance: c.distance, wa: shares(c.a, A), wb: shares(c.b, B), v: w.v, friction: w.friction });
          });
        }
        return { pairs, least: (reach * 8) / 9 };
      });
      for (let j = 0; j < 2; j++) { let got = 0; for (const { pairs, least } of lists) got += answer(sheet, v, pairs, { least, dt, most: set.impulseClamp }); if (!got) break; moved += got; }
      place();
    }
    if (set.selfCollision) {
      mine.fit(at); const reach = set.selfDistance * 2; const pairs = []; const b = new Float64Array(6); const out = weights.noSelf;
      for (let t = 0; t < tris.length; t++) {
        if (out && tris[t].some((i) => out[i] > 0.5)) continue;
        for (let k = 0; k < 3; k++) { b[k] = mine.own[t * 6 + k] - reach; b[k + 3] = mine.own[t * 6 + 3 + k] + reach; }
        mine.each(b, 0, (o) => {
          if (o <= t || tris[o].some((i) => tris[t].includes(i)) || (out && tris[o].some((i) => out[i] > 0.5)) || farApart(at, tris[t], at, tris[o], reach + 1e-6, false)) return;
          const A = three(at, tris[t]), B = three(at, tris[o]); const c = nearest(A, B); const l = Math.hypot(...c.way);
          if (c.distance <= reach + TINY && l * l > TINY) pairs.push({ A: tris[t], B: tris[o], way: c.way.map((q) => q / l), distance: c.distance, wa: shares(c.a, A), wb: shares(c.b, B), v: null, friction: set.selfFriction });
        });
      }
      for (let j = 0; j < 2; j++) { const got = answer(sheet, v, pairs, { least: (reach * 8) / 9, dt, most: set.selfImpulseClamp, part: 3 }); if (!got) break; moved += got; }
      place();
    }
  } while (moved && ++round < set.collisionQuality);
}
/** A thing for cloth to meet. */
export const makeWall = (x, tris, { thickness = 0.02, friction = 5, oneSided = true, byFace = false } = {}) => ({ x, v: new Float64Array(x.length), tris, boxes: new TriBoxes(x, tris, 0), thickness, friction, oneSided, byFace });
