// Where rigid bodies touch. Two bodies keep up to four points between them from step to step, each with the push it carried last; every step refreshes
// them and adds what is found anew. A point: { a, b (where, in each body's space), normal (from b to a), distance, push }.
import { nearConvex } from './rigidgjk.js';
import { boxAt, trianglesIn } from './rigidshapes.js';

const { abs, sqrt, atan2, PI, min } = Math;
const FINE = 1.1920929e-7;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const turned = (r, p) => [r[0] * p[0] + r[1] * p[1] + r[2] * p[2], r[3] * p[0] + r[4] * p[1] + r[5] * p[2], r[6] * p[0] + r[7] * p[1] + r[8] * p[2]];
const back = (r, p) => [r[0] * p[0] + r[3] * p[1] + r[6] * p[2], r[1] * p[0] + r[4] * p[1] + r[7] * p[2], r[2] * p[0] + r[5] * p[1] + r[8] * p[2]];
const placed = (body, p) => { const q = turned(body.turn, p); return [q[0] + body.at[0], q[1] + body.at[1], q[2] + body.at[2]]; };
const within = (body, p) => back(body.turn, sub(p, body.at));
const product = (a, b) => { const out = new Array(9); for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) out[i * 3 + k] = a[i * 3] * b[k] + a[i * 3 + 1] * b[3 + k] + a[i * 3 + 2] * b[6 + k]; return out; };

// ─────────────── the points two bodies keep
export class Touch {
  constructor(a, b, reach) { this.a = a; this.b = b; this.reach = reach; this.points = []; }

  /** Another point: in the place of the one it belongs to, or the one that is missed least. */
  add(normal, point, distance) {
    if (distance > this.reach) return;
    const p = { a: within(this.a, [0, 1, 2].map((k) => point[k] + normal[k] * distance)), b: within(this.b, point), normal, distance, push: 0 };
    let [best, at] = [this.reach ** 2, -1];
    this.points.forEach((q, i) => { const d = sub(q.a, p.a); const l = dot(d, d); if (l < best) { best = l; at = i; } });
    if (at >= 0) { p.push = this.points[at].push; this.points[at] = p; return; }
    if (this.points.length < 4) { this.points.push(p); return; }
    this.points[this.leastMissed(p)] = p;
  }

  /** Which of four to give up for a fifth: the deepest stays, and what is left spans the most. */
  leastMissed(p) {
    const q = this.points;
    let [deepest, at] = [p.distance, -1];
    q.forEach((x, i) => { if (x.distance < deepest) { deepest = x.distance; at = i; } });
    const area = (i, j, k) => { const c = cross(sub(p.a, q[i].a), sub(q[k].a, q[j].a)); return dot(c, c); };
    const left = [at !== 0 ? area(1, 2, 3) : 0, at !== 1 ? area(0, 2, 3) : 0, at !== 2 ? area(0, 1, 3) : 0, at !== 3 ? area(0, 1, 2) : 0];
    let most = 0;
    for (let i = 1; i < 4; i++) if (left[i] > left[most]) most = i;
    return most;
  }

  /** Where the points are now; those that came apart or slid away go. */
  refresh() {
    const list = this.points;
    for (const p of list) { const d = sub(placed(this.a, p.a), placed(this.b, p.b)); p.distance = dot(d, p.normal); }
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      const [a, b] = [placed(this.a, p.a), placed(this.b, p.b)];
      const slid = [0, 1, 2].map((k) => b[k] - (a[k] - p.normal[k] * p.distance));
      if (p.distance > this.reach || dot(slid, slid) > this.reach ** 2) { list[i] = list[list.length - 1]; list.pop(); }
    }
  }
}

// ─────────────── boxes
const column = (r, k) => [r[k], r[3 + k], r[6 + k]];
/** What a rectangle (half sizes h) leaves of four corners of the plane. */
function clipped(h, quad) {
  let q = quad;
  for (let d = 0; d < 2; d++) for (const sign of [-1, 1]) {
    const r = [];
    for (let i = 0; i < q.length && r.length < 8; i++) {
      const [a, b] = [q[i], q[(i + 1) % q.length]];
      const [ina, inb] = [sign * a[d] < h[d], sign * b[d] < h[d]];
      if (ina) { r.push(a); if (r.length >= 8) break; }
      if (ina !== inb) { const p = [0, 0]; p[1 - d] = a[1 - d] + ((b[1 - d] - a[1 - d]) / (b[d] - a[d])) * (sign * h[d] - a[d]); p[d] = sign * h[d]; r.push(p); }
    }
    q = r;
    if (!q.length) return q;
  }
  return q;
}
/** Four of more points of a plane: the one at `first`, and those that lie best around the middle with it. */
function spreadOut(p, first) {
  const n = p.length;
  let [a, cx, cy] = [0, 0, 0];
  for (let i = 0; i < n; i++) { const [s, t] = [p[i], p[(i + 1) % n]]; const q = s[0] * t[1] - t[0] * s[1]; a += q; cx += q * (s[0] + t[0]); cy += q * (s[1] + t[1]); }
  const k = abs(a) > FINE ? 1 / (3 * a) : 1e18;
  const turn = p.map((x) => atan2(x[1] - k * cy, x[0] - k * cx));
  const free = p.map((_, i) => i !== first);
  const out = [first];
  for (let j = 1; j < 4; j++) {
    let want = (j * 2 * PI) / 4 + turn[first];
    if (want > PI) want -= 2 * PI;
    let [best, at] = [1e9, first];
    for (let i = 0; i < n; i++) if (free[i]) { let d = abs(turn[i] - want); if (d > PI) d = 2 * PI - d; if (d < best) { best = d; at = i; } }
    free[at] = false;
    out.push(at);
  }
  return out;
}
function boxBox(one, two, add) {
  const [A, B] = [one.shape.half, two.shape.half];
  const [U, V] = [[0, 1, 2].map((k) => column(one.turn, k)), [0, 1, 2].map((k) => column(two.turn, k))];
  const p = sub(two.at, one.at);
  const pp = U.map((u) => dot(u, p));
  const R = U.map((u) => V.map((v) => dot(u, v)));
  const Q = R.map((r) => r.map(abs));
  let [s, normal, flip, code] = [-Infinity, null, false, 0];
  for (let i = 0; i < 6; i++) {
    const e = i < 3 ? pp[i] : dot(V[i - 3], p);
    const reach = i < 3 ? A[i] + B[0] * Q[i][0] + B[1] * Q[i][1] + B[2] * Q[i][2] : A[0] * Q[0][i - 3] + A[1] * Q[1][i - 3] + A[2] * Q[2][i - 3] + B[i - 3];
    const gap = abs(e) - reach;
    if (gap > 0) return;
    if (gap > s) { s = gap; normal = i < 3 ? U[i] : V[i - 3]; flip = e < 0; code = i + 1; }
  }
  for (const r of Q) for (let k = 0; k < 3; k++) r[k] += 1e-5;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const [i1, i2, j1, j2] = [(i + 1) % 3, (i + 2) % 3, (j + 1) % 3, (j + 2) % 3];
    const e = pp[i2] * R[i1][j] - pp[i1] * R[i2][j];
    const reach = A[i1] * Q[i2][j] + A[i2] * Q[i1][j] + B[j1] * Q[i][j2] + B[j2] * Q[i][j1];
    let gap = abs(e) - reach;
    if (gap > FINE) return;
    const l = sqrt(R[i2][j] ** 2 + R[i1][j] ** 2);
    if (l <= FINE) continue;
    gap /= l;
    if (gap * 1.05 > s) { s = gap; normal = [0, 1, 2].map((k) => (U[i2][k] * R[i1][j] - U[i1][k] * R[i2][j]) / l); flip = e < 0; code = 7 + i * 3 + j; }
  }
  if (!code) return;
  if (flip) normal = normal.map((x) => -x);
  const depth = -s;
  const towards = normal.map((x) => -x);
  if (code > 6) {
    // Edge across edge.
    const [pa, pb] = [[...one.at], [...two.at]];
    for (let j = 0; j < 3; j++) { const [x, y] = [dot(normal, U[j]) > 0 ? A[j] : -A[j], dot(normal, V[j]) > 0 ? -B[j] : B[j]]; for (let k = 0; k < 3; k++) { pa[k] += x * U[j][k]; pb[k] += y * V[j][k]; } }
    const [ua, ub] = [U[Math.floor((code - 7) / 3)], V[(code - 7) % 3]];
    const q = sub(pb, pa);
    const both = dot(ua, ub);
    const [q1, q2] = [dot(ua, q), -dot(ub, q)];
    const d = 1 - both * both;
    const beta = d <= 0.0001 ? 0 : (both * q1 + q2) / d;
    add(towards, [0, 1, 2].map((k) => pb[k] + ub[k] * beta), -depth);
    return;
  }
  const first = code <= 3;
  const [Ra, Rb, pa, pb, Sa, Sb] = first ? [U, V, one.at, two.at, A, B] : [V, U, two.at, one.at, B, A];
  const n = first ? normal : towards;
  const nr = Rb.map((c) => dot(c, n));
  const anr = nr.map(abs);
  const face = anr[1] > anr[0] ? (anr[1] > anr[2] ? 1 : 2) : anr[0] > anr[2] ? 0 : 2;
  const [a1, a2] = face === 0 ? [1, 2] : face === 1 ? [0, 2] : [0, 1];
  const side = nr[face] < 0 ? Sb[face] : -Sb[face];
  const centre = [0, 1, 2].map((k) => pb[k] - pa[k] + side * Rb[face][k]);
  const which = first ? code - 1 : code - 4;
  const [b1, b2] = which === 0 ? [1, 2] : which === 1 ? [0, 2] : [0, 1];
  const [c1, c2] = [dot(centre, Ra[b1]), dot(centre, Ra[b2])];
  const [m11, m12, m21, m22] = [dot(Ra[b1], Rb[a1]), dot(Ra[b1], Rb[a2]), dot(Ra[b2], Rb[a1]), dot(Ra[b2], Rb[a2])];
  const [k1, k2, k3, k4] = [m11 * Sb[a1], m21 * Sb[a1], m12 * Sb[a2], m22 * Sb[a2]];
  const corners = clipped([Sa[b1], Sa[b2]], [[c1 - k1 - k3, c2 - k2 - k4], [c1 - k1 + k3, c2 - k2 + k4], [c1 + k1 + k3, c2 + k2 + k4], [c1 + k1 - k3, c2 + k2 - k4]]);
  const det = 1 / (m11 * m22 - m12 * m21);
  const found = [];
  for (const c of corners) {
    const x = (m22 * (c[0] - c1) - m12 * (c[1] - c2)) * det;
    const y = (m11 * (c[1] - c2) - m21 * (c[0] - c1)) * det;
    const point = [0, 1, 2].map((k) => centre[k] + x * Rb[a1][k] + y * Rb[a2][k]);
    const deep = Sa[which] - dot(n, point);
    if (deep >= 0) found.push({ flat: c, point, deep });
  }
  if (!found.length) return;
  let list = found;
  if (found.length > 4) { let at = 0; found.forEach((f, i) => { if (f.deep > found[at].deep) at = i; }); list = spreadOut(found.map((f) => f.flat), at).map((i) => found[i]); }
  for (const f of list) add(towards, [0, 1, 2].map((k) => f.point[k] + pa[k] - (first ? 0 : normal[k] * f.deep)), -f.deep);
}

// ─────────────── balls
function ballBall(one, two, reach, add) {
  const d = sub(one.at, two.at);
  const l = sqrt(dot(d, d));
  const both = one.shape.radius + two.shape.radius;
  if (l > both) return;
  const n = l > FINE ? d.map((x) => x / l) : [1, 0, 0];
  add(n, [0, 1, 2].map((k) => two.at[k] + n[k] * two.shape.radius), l - both);
}
/** A ball and a triangle, which has no margin here. The normal points from the triangle to the ball. */
function ballTriangle(at, radius, [a, b, c], reach, add) {
  let n = cross(sub(b, a), sub(c, a));
  const l = sqrt(dot(n, n));
  if (l < FINE * FINE) return;
  n = n.map((x) => x / l);
  let away = dot(sub(at, a), n);
  if (away < 0) { away = -away; n = n.map((x) => -x); }
  const wide = radius + reach;
  if (away >= wide) return;
  const plain = cross(sub(b, a), sub(c, a));
  const inside = [[a, b], [b, c], [c, a]].every(([p, q]) => dot(cross(sub(q, p), sub(at, p)), plain) > 0);
  let point = null;
  if (inside) point = [0, 1, 2].map((k) => at[k] - n[k] * away);
  else {
    let best = wide * wide;
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const v = sub(q, p);
      const t = Math.max(0, min(1, dot(sub(at, p), v) / dot(v, v)));
      const near = [0, 1, 2].map((k) => p[k] + v[k] * t);
      const d = sub(at, near);
      if (dot(d, d) < best) { best = dot(d, d); point = near; }
    }
  }
  if (!point) return;
  const d = sub(at, point);
  const square = dot(d, d);
  if (square >= wide * wide) return;
  if (square > FINE) { const far = sqrt(square); add(d.map((x) => x / far), point, far - radius); } else add(n, point, -radius);
}

// ─────────────── meshes
const cornersOf = (mesh, t) => { const { points, triangles } = mesh.shape; return [0, 1, 2].map((i) => { const v = triangles[t * 3 + i] * 3; return placed(mesh, [points[v], points[v + 1], points[v + 2]]); }); };
const HERE = { at: [0, 0, 0], turn: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
const asShape = (corners, margin) => ({ ...HERE, shape: { kind: 'TRIANGLE', points: corners.flat(), margin } });
/** A convex shape against the triangles of a mesh. `flip`: the mesh is the first of the two. */
function convexMesh(convex, mesh, reach, add, flip) {
  const turn = product([0, 1, 2].flatMap((i) => column(mesh.turn, i)), convex.turn);
  const box = boxAt(convex.shape, within(mesh, convex.at), turn);
  const wide = mesh.shape.moving ? 0 : reach + mesh.shape.margin;
  const out = flip ? (n, p, d) => add(n.map((x) => -x), [0, 1, 2].map((k) => p[k] + n[k] * d), d) : add;
  for (const t of trianglesIn(mesh.shape, box.lo.map((x) => x - wide), box.hi.map((x) => x + wide))) {
    const corners = cornersOf(mesh, t);
    if (convex.shape.kind === 'SPHERE') { ballTriangle(convex.at, convex.shape.radius, corners, reach, out); continue; }
    const tri = asShape(corners, mesh.shape.margin);
    const got = flip ? nearConvex(tri, convex, reach) : nearConvex(convex, tri, reach);
    if (got) add(got.normal, got.point, got.distance);
  }
}
const planeOf = ([a, b, c]) => { const n = cross(sub(b, a), sub(c, a)); const l = sqrt(dot(n, n)); return l > 1e-12 ? { n: n.map((x) => x / l), d: dot(n, a) / l } : null; };
const above = (plane, p) => dot(plane.n, p) - plane.d;
/** What of a triangle lies over another one, within the planes through its sides. */
function overTriangle(own, plane, other) {
  let list = other;
  for (let i = 0; i < 3 && list.length; i++) {
    const [p, q] = [own[i], own[(i + 1) % 3]];
    let n = cross(sub(q, p), plane.n);
    const l = sqrt(dot(n, n)) || 1;
    n = n.map((x) => x / l);
    const at = list.map((x) => dot(sub(x, p), n));
    const out = [];
    list.forEach((x, k) => {
      const next = (k + 1) % list.length;
      if (at[k] <= FINE) out.push(x);
      if (at[k] > FINE !== at[next] > FINE) { const t = -at[k] / (at[next] - at[k]); out.push([0, 1, 2].map((c) => x[c] + (list[next][c] - x[c]) * t)); }
    });
    list = out;
  }
  return list;
}
/** The points of a triangle that are deepest below a plane grown by the margins. */
function deepest(plane, margin, points) {
  let [depth, out] = [-1000, []];
  for (const p of points) { const d = margin - above(plane, p); if (d < 0) continue; if (d > depth) { depth = d; out = [p]; } else if (d + FINE >= depth) out.push(p); }
  return { depth, points: out };
}
function triangleTriangle(one, two, margin, add) {
  const [p1, p2] = [planeOf(one), planeOf(two)];
  if (!p1 || !p2) return;
  if (two.every((p) => above(p1, p) > margin) || one.every((p) => above(p2, p) > margin)) return;
  const first = deepest(p1, margin, overTriangle(one, p1, two));
  if (!first.points.length) return;
  const second = deepest(p2, margin, overTriangle(two, p2, one));
  if (!second.points.length) return;
  const [got, n] = second.depth < first.depth ? [second, p2.n] : [first, p1.n.map((x) => -x)];
  for (const p of got.points.reverse()) add(n, p, -got.depth);
}
function meshMesh(one, two, reach, add) {
  const turn = product([0, 1, 2].flatMap((i) => column(two.turn, i)), one.turn);
  const whole = boxAt(one.shape, within(two, one.at), turn);
  const margin = one.shape.margin + two.shape.margin;
  for (const t of trianglesIn(two.shape, whole.lo, whole.hi)) {
    const corners = cornersOf(two, t);
    const there = corners.map((p) => within(one, p));
    const grow = two.shape.moving ? 0.01 : two.shape.margin;
    const [lo, hi] = [0, 1].map((s) => [0, 1, 2].map((k) => (s ? Math.max(...there.map((p) => p[k])) + grow : min(...there.map((p) => p[k])) - grow)));
    const tri = two.shape.moving ? null : asShape(corners, two.shape.margin);
    for (const u of trianglesIn(one.shape, lo, hi)) {
      const own = cornersOf(one, u);
      if (!tri) { triangleTriangle(own, corners, margin, add); continue; }
      const got = nearConvex(asShape(own, one.shape.margin), tri, reach);
      if (got) add(got.normal, got.point, got.distance);
    }
  }
}

/** How near two shapes have to be for their points to be kept. */
export const reachOf = (a, b) => min(a.disc, b.disc) * 0.02;
/** Finds where two placed shapes touch; `touch` takes the points. */
export function meet(one, two, touch) {
  const add = (n, p, d) => touch.add(n, p, d);
  const [a, b] = [one.shape.kind, two.shape.kind];
  if (a === 'MESH' && b === 'MESH') { touch.points = []; if (one.shape.moving) meshMesh(one, two, touch.reach, add); else meshMesh(two, one, touch.reach, (n, p, d) => add(n.map((x) => -x), [0, 1, 2].map((k) => p[k] + n[k] * d), d)); return; }
  if (a === 'MESH' || b === 'MESH') {
    // A moving mesh starts anew every step.
    if ((a === 'MESH' ? one : two).shape.moving) touch.points = [];
    if (a === 'MESH') convexMesh(two, one, touch.reach, add, true); else convexMesh(one, two, touch.reach, add, false);
  } else if (a === 'BOX' && b === 'BOX') boxBox(one, two, add);
  else if (a === 'SPHERE' && b === 'SPHERE') ballBall(one, two, touch.reach, add);
  else { const got = nearConvex(one, two, touch.reach); if (got) add(got.normal, got.point, got.distance); }
  touch.refresh();
}
export { product, turned, back };
