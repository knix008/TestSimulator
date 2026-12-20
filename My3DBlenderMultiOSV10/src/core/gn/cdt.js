// Flat areas between closed lines: triangles as round as can be (Delaunay) that keep to the lines, lines that cross or touch
// split where they do, and what is inside told from what is outside by how many lines are around it.

/** The points of the lines, those in one place as one, and the lines as pairs of them. A line of fewer than three points is only points. */
function gather(rings) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const eps = (Math.max(x1 - x0, y1 - y0) || 1) * NEAR; const points = []; const cells = new Map();
  const at = (x, y) => {
    const [i, j] = [Math.round(x / (eps * 4)), Math.round(y / (eps * 4))];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const k of cells.get(`${i + a},${j + b}`) ?? []) if (Math.abs(points[k][0] - x) <= eps && Math.abs(points[k][1] - y) <= eps) return k;
    const k = points.length; points.push([x, y]); const key = `${i},${j}`; const had = cells.get(key); if (had) had.push(k); else cells.set(key, [k]); return k;
  };
  const lines = [];
  for (const r of rings) { const ids = r.map(([x, y]) => at(x, y)); if (ids.length > 2) ids.forEach((a, i) => { const b = ids[(i + 1) % ids.length]; if (a !== b) lines.push([a, b]); }); }
  return { points, lines };
}
const NEAR = 1e-9;

const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const inCircle = (a, b, c, d) => { const [ax, ay, bx, by, cx, cy] = [a[0] - d[0], a[1] - d[1], b[0] - d[0], b[1] - d[1], c[0] - d[0], c[1] - d[1]]; const [A, B, C] = [ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy]; return ax * (by * C - B * cy) - ay * (bx * C - B * cx) + A * (bx * cy - by * cx); };

/** Triangles with their neighbours, points put in one at a time. */
class Net {
  constructor(points) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const s = Math.max(x1 - x0, y1 - y0) || 1; const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    this.p = points.map(([x, y]) => [(x - cx) / s, (y - cy) / s]); this.back = ([x, y]) => [x * s + cx, y * s + cy];
    this.n = points.length; this.p.push([-40, -30], [40, -30], [0, 45]);
    this.t = [this.n, this.n + 1, this.n + 2]; this.near = [-1, -1, -1]; this.last = 0;
    /** How many times lines run along an edge. */
    this.held = new Map();
    // A path that goes back and forth keeps each point near the one before.
    const bins = Math.max(1, Math.floor(Math.sqrt(this.n) / 2));
    const order = Array.from({ length: this.n }, (_, i) => i).map((i) => { const b = Math.min(bins - 1, Math.floor((this.p[i][1] + 0.5) * bins)); return [b, b % 2 ? -this.p[i][0] : this.p[i][0], i]; }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [, , i] of order) this.put(i);
  }
  keyOf(a, b) { return a < b ? a * 67108864 + b : b * 67108864 + a; }
  find(q) {
    let t = this.last;
    for (let guard = 0; guard < this.t.length + 10; guard++) {
      let next = -1; let worst = -1e-13;
      for (let i = 0; i < 3; i++) { const o = turn(this.p[this.t[t * 3 + i]], this.p[this.t[t * 3 + ((i + 1) % 3)]], q); if (o < worst && this.near[t * 3 + i] >= 0) { worst = o; next = this.near[t * 3 + i]; } }
      if (next < 0) return t; t = next;
    }
    return t;
  }
  link(t, i, o, was) { this.near[t * 3 + i] = o; if (o >= 0) for (let k = 0; k < 3; k++) if (this.near[o * 3 + k] === was) { this.near[o * 3 + k] = t; return; } }
  set(t, a, b, c) { this.t[t * 3] = a; this.t[t * 3 + 1] = b; this.t[t * 3 + 2] = c; }
  put(i) {
    const q = this.p[i]; const t = this.find(q); const v = [0, 1, 2].map((k) => this.t[t * 3 + k]); const o = [0, 1, 2].map((k) => this.near[t * 3 + k]);
    const on = [0, 1, 2].find((k) => Math.abs(turn(this.p[v[k]], this.p[v[(k + 1) % 3]], q)) <= 1e-13);
    if (on !== undefined && o[on] >= 0) {
      this.settle(this.cut(t, on, i)); return;
    }
    const x = this.t.length / 3; const y = x + 1; this.t.push(0, 0, 0, 0, 0, 0); this.near.push(-1, -1, -1, -1, -1, -1);
    this.set(t, v[0], v[1], i); this.set(x, v[1], v[2], i); this.set(y, v[2], v[0], i);
    this.near[t * 3] = o[0]; this.near[t * 3 + 1] = x; this.near[t * 3 + 2] = y;
    this.link(x, 0, o[1], t); this.near[x * 3 + 1] = y; this.near[x * 3 + 2] = t; this.link(y, 0, o[2], t); this.near[y * 3 + 1] = t; this.near[y * 3 + 2] = x;
    this.last = t; this.settle([[t, 0], [x, 0], [y, 0]]);
  }
  /** Puts the point i on a side of t: four triangles where two were. */
  cut(t, on, i) {
    const [a, b, c] = [0, 1, 2].map((k) => this.t[t * 3 + ((on + k) % 3)]); const [u, nb, nc] = [0, 1, 2].map((k) => this.near[t * 3 + ((on + k) % 3)]);
    const k = [0, 1, 2].find((x) => this.near[u * 3 + x] === t); const d = this.t[u * 3 + ((k + 2) % 3)]; const [ua, ub] = [this.near[u * 3 + ((k + 1) % 3)], this.near[u * 3 + ((k + 2) % 3)]];
    // u holds b→a, then a→d, d→b.
    const x = this.t.length / 3; const y = x + 1; this.t.push(0, 0, 0, 0, 0, 0); this.near.push(-1, -1, -1, -1, -1, -1);
    this.set(t, a, i, c); this.set(x, i, b, c); this.set(u, b, i, d); this.set(y, i, a, d);
    this.near[t * 3] = y; this.near[t * 3 + 1] = x; this.link(t, 2, nc, t); this.near[x * 3] = u; this.link(x, 1, nb, t); this.near[x * 3 + 2] = t;
    this.near[u * 3] = x; this.near[u * 3 + 1] = y; this.link(u, 2, ub, u); this.near[y * 3] = t; this.link(y, 1, ua, u); this.near[y * 3 + 2] = u;
    this.last = t; return [[t, 2], [x, 1], [u, 2], [y, 1]];
  }
  /** Turns the edge i of t to the other diagonal. Gives the sides of the two triangles that may need it next. */
  flip(t, i) {
    const u = this.near[t * 3 + i]; const k = [0, 1, 2].find((x) => this.near[u * 3 + x] === t);
    const [a, b, c] = [this.t[t * 3 + i], this.t[t * 3 + ((i + 1) % 3)], this.t[t * 3 + ((i + 2) % 3)]]; const d = this.t[u * 3 + ((k + 2) % 3)];
    const [bc, ca] = [this.near[t * 3 + ((i + 1) % 3)], this.near[t * 3 + ((i + 2) % 3)]]; const [ad, db] = [this.near[u * 3 + ((k + 1) % 3)], this.near[u * 3 + ((k + 2) % 3)]];
    this.set(t, c, a, d); this.set(u, d, b, c);
    this.near[t * 3 + 2] = u; this.near[u * 3 + 2] = t;
    this.near[t * 3] = ca; this.link(t, 1, ad, u); this.near[u * 3] = db; this.link(u, 1, bc, t);
    return [[t, 0], [t, 1], [u, 0], [u, 1]];
  }
  ends(t, i) { return [this.t[t * 3 + i], this.t[t * 3 + ((i + 1) % 3)]]; }
  settle(stack) {
    for (let guard = 0; stack.length && guard < 1e7; guard++) {
      const [t, i] = stack.pop(); const u = this.near[t * 3 + i]; if (u < 0) continue;
      const [a, b] = this.ends(t, i); if (this.held.has(this.keyOf(a, b))) continue;
      const c = this.t[t * 3 + ((i + 2) % 3)]; const k = [0, 1, 2].find((x) => this.near[u * 3 + x] === t); const d = this.t[u * 3 + ((k + 2) % 3)];
      if (inCircle(this.p[a], this.p[b], this.p[c], this.p[d]) > 1e-14 && turn(this.p[c], this.p[a], this.p[d]) > 0 && turn(this.p[d], this.p[b], this.p[c]) > 0) stack.push(...this.flip(t, i));
    }
  }
  /** A line from a to b, cut where it meets others and at every point it runs through. What lies beside it is the same as before. */
  line(a, b, around) {
    for (let guard = 0; a !== b && guard < 1e5; guard++) { const c = this.reach(a, b, around); const k = this.keyOf(a, c); this.held.set(k, (this.held.get(k) ?? 0) + 1); a = c; }
  }
  /** Makes an edge from a toward b, as far as the first point or line in the way. Gives its end. */
  reach(a, b, around) {
    const [A, B] = [this.p[a], this.p[b]]; const l = Math.hypot(B[0] - A[0], B[1] - A[1]); const on = (p) => Math.abs(turn(A, B, this.p[p])) <= NEAR * l; const ahead = (p) => (this.p[p][0] - A[0]) * (B[0] - A[0]) + (this.p[p][1] - A[1]) * (B[1] - A[1]) > 0;
    let t = around[a]; if (this.t[t * 3] !== a && this.t[t * 3 + 1] !== a && this.t[t * 3 + 2] !== a) t = this.holding(a);
    // Round a until the corner that looks at b.
    const start = t; let side = -1;
    for (const way of [1, -1]) {
      t = start;
      for (let guard = 0; guard < 1e5 && t >= 0; guard++) {
        const i = [0, 1, 2].find((x) => this.t[t * 3 + x] === a); const [p, q] = [this.t[t * 3 + ((i + 1) % 3)], this.t[t * 3 + ((i + 2) % 3)]];
        if (p === b || q === b) return b; if (on(p) && ahead(p)) return p; if (on(q) && ahead(q)) return q;
        if (turn(A, this.p[p], B) > 0 && turn(A, this.p[q], B) < 0) { side = (i + 1) % 3; break; }
        t = this.near[t * 3 + (way > 0 ? (i + 2) % 3 : i)]; if (t === start) break;
      }
      if (side >= 0) break;
    }
    if (side < 0) return b;
    const crossing = [];
    for (let guard = 0; guard < 1e6; guard++) {
      const [p, q] = this.ends(t, side); const key = this.keyOf(p, q); const times = this.held.get(key);
      if (times) {
        const [P, Q] = [this.p[p], this.p[q]]; const [dp, dq] = [turn(A, B, P), turn(A, B, Q)]; const f = dp / (dp - dq); const x = this.p.length; this.p.push([P[0] + (Q[0] - P[0]) * f, P[1] + (Q[1] - P[1]) * f]);
        const u = this.near[t * 3 + side]; const n = this.t.length / 3; this.cut(t, side, x); this.held.delete(key); this.held.set(this.keyOf(p, x), times); this.held.set(this.keyOf(x, q), times);
        for (const w of [t, u, n, n + 1]) for (let k = 0; k < 3; k++) around[this.t[w * 3 + k]] = w;
        this.turnAside(a, x, crossing, around); return x;
      }
      crossing.push([p, q]); const u = this.near[t * 3 + side]; const k = [0, 1, 2].find((x) => this.near[u * 3 + x] === t); const d = this.t[u * 3 + ((k + 2) % 3)];
      if (d === b || on(d)) { this.turnAside(a, d, crossing, around); return d; }
      const s = turn(A, B, this.p[d]); t = u; side = s < 0 ? (k + 2) % 3 : (k + 1) % 3;
      // Of u's other two sides, the one the line goes out by.
      const [e, f] = this.ends(t, side); if (turn(A, B, this.p[e]) * turn(A, B, this.p[f]) > 0) side = side === (k + 1) % 3 ? (k + 2) % 3 : (k + 1) % 3;
    }
    return b;
  }
  /** Turns the edges that cross a→b until it is one, and those beside it until they are as short as may be. */
  turnAside(a, b, crossing, around) {
    const [A, B] = [this.p[a], this.p[b]]; let fresh = [];
    for (let guard = 0; crossing.length && guard < 1e6; guard++) {
      const [p, q] = crossing.shift(); const [tt, i] = this.edge(p, q, around); if (tt < 0) continue;
      const r = this.t[tt * 3 + ((i + 2) % 3)]; const u = this.near[tt * 3 + i]; const k = [0, 1, 2].find((x) => this.near[u * 3 + x] === tt); const d = this.t[u * 3 + ((k + 2) % 3)]; const [m, n] = this.ends(tt, i);
      if (turn(this.p[r], this.p[m], this.p[d]) <= 1e-15 || turn(this.p[d], this.p[n], this.p[r]) <= 1e-15) { crossing.push([p, q]); continue; }
      this.flip(tt, i); for (const w of [tt, u]) for (let x = 0; x < 3; x++) around[this.t[w * 3 + x]] = w;
      if (r !== a && r !== b && d !== a && d !== b && turn(A, B, this.p[r]) * turn(A, B, this.p[d]) < 0) crossing.push([r, d]); else fresh.push([r, d]);
    }
    for (let guard = 0, again = true; again && guard < 1e4; guard++) {
      again = false;
      fresh = fresh.map(([p, q]) => {
        const [t, i] = this.edge(p, q, around); if (t < 0 || this.keyOf(p, q) === this.keyOf(a, b)) return [p, q]; const u = this.near[t * 3 + i]; const c = this.t[t * 3 + ((i + 2) % 3)]; const k = [0, 1, 2].find((x) => this.near[u * 3 + x] === t); const d = this.t[u * 3 + ((k + 2) % 3)];
        const [m, n] = this.ends(t, i); if (!(inCircle(this.p[m], this.p[n], this.p[c], this.p[d]) > 1e-14 && turn(this.p[c], this.p[m], this.p[d]) > 0 && turn(this.p[d], this.p[n], this.p[c]) > 0)) return [p, q];
        this.flip(t, i); for (const w of [t, u]) for (let x = 0; x < 3; x++) around[this.t[w * 3 + x]] = w; again = true; return [c, d];
      });
    }
  }
  holding(a) { for (let i = 0; i < this.t.length; i++) if (this.t[i] === a) return Math.floor(i / 3); return 0; }
  edge(p, q, around) {
    let t = around[p]; if (this.t[t * 3] !== p && this.t[t * 3 + 1] !== p && this.t[t * 3 + 2] !== p) t = this.holding(p);
    const start = t;
    for (const way of [1, -1]) {
      t = start;
      for (let guard = 0; guard < 1e5 && t >= 0; guard++) {
        const i = [0, 1, 2].find((x) => this.t[t * 3 + x] === p);
        if (this.t[t * 3 + ((i + 1) % 3)] === q) return [t, i]; if (this.t[t * 3 + ((i + 2) % 3)] === q) return [t, (i + 2) % 3];
        t = this.near[t * 3 + (way > 0 ? (i + 2) % 3 : i)]; if (t === start) break;
      }
    }
    return [-1, 0];
  }
}

/** The insides of closed lines [[x, y]…] as triangles, or (`whole`) as faces of as many corners as go: { points, faces, edges }. */
export function fillRings(rings, whole = false) {
  const { points, lines } = gather(rings);
  if (points.length < 3 || lines.length < 3) return { points, faces: [], edges: points.length === 2 ? [0, 1] : [] };
  const net = new Net(points); const around = [];
  net.t.forEach((v, i) => { around[v] = Math.floor(i / 3); });
  for (const [a, b] of lines) net.line(a, b, around);
  // The three far corners stand between the points there were and those where lines cross.
  const num = (v) => (v < net.n ? v : v - 3); for (let i = net.n + 3; i < net.p.length; i++) points.push(net.back(net.p[i]));
  const odd = { has: (k) => net.held.get(k) % 2 === 1 }; const line = net.held;
  // From the outside in: every line crossed changes the side.
  const count = net.t.length / 3; const side = new Int8Array(count).fill(-1); const outer = net.holding(net.n); side[outer] = 0; const stack = [outer];
  while (stack.length) { const t = stack.pop(); for (let i = 0; i < 3; i++) { const u = net.near[t * 3 + i]; if (u < 0 || side[u] >= 0) continue; side[u] = odd.has(net.keyOf(...net.ends(t, i))) ? 1 - side[t] : side[t]; stack.push(u); } }
  const faces = []; const faceOf = new Int32Array(count).fill(-1);
  for (let t = 0; t < count; t++) if (side[t] === 1) { faceOf[t] = faces.length; faces.push([num(net.t[t * 3]), num(net.t[t * 3 + 1]), num(net.t[t * 3 + 2])]); }
  if (!whole) return { points, faces };
  const inner = [];
  for (let t = 0; t < count; t++) for (let i = 0; i < 3; i++) { const u = net.near[t * 3 + i]; if (u <= t || faceOf[t] < 0 || faceOf[u] < 0) continue; const [a, b] = net.ends(t, i); if (!line.has(net.keyOf(a, b))) inner.push({ a: num(a), b: num(b), t: faceOf[t], u: faceOf[u], l: (net.p[a][0] - net.p[b][0]) ** 2 + (net.p[a][1] - net.p[b][1]) ** 2 }); }
  inner.sort((x, y) => x.l - y.l);
  const to = faces.map((_, i) => i); const find = (i) => { while (to[i] !== i) i = to[i]; return i; };
  for (const e of inner) {
    const [p, q] = [find(e.t), find(e.u)]; if (p === q) continue;
    const [f, g] = [faces[p], faces[q]]; const has = new Set(f); if (g.filter((v) => has.has(v)).length !== 2) continue;
    const i = f.findIndex((v, k) => (v === e.a && f[(k + 1) % f.length] === e.b) || (v === e.b && f[(k + 1) % f.length] === e.a)); if (i < 0) continue;
    const [v, w] = [f[i], f[(i + 1) % f.length]]; const j = g.indexOf(v);
    // f without the edge, then g the long way round.
    const ring = []; for (let k = 0; k < f.length; k++) ring.push(f[(i + 1 + k) % f.length]);
    for (let k = 1; k < g.length; k++) { const x = g[(j + k) % g.length]; if (x !== w) ring.push(x); }
    faces[p] = ring; faces[q] = null; to[q] = p;
  }
  return { points, faces: faces.filter(Boolean) };
}
