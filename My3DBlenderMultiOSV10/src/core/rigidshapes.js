// The shapes rigid bodies meet by. Every one is centred on the origin of its object. A convex one is known by its farthest point in a direction
// (`core`, without the margin around it); a mesh by its triangles.
const { hypot, max, min, sqrt, abs } = Math;

/** The farthest point of a shape without its margin, in its own space, into `out`. */
const CORES = {
  BOX(s, x, y, z, out) { const c = s.core; out[0] = x >= 0 ? c[0] : -c[0]; out[1] = y >= 0 ? c[1] : -c[1]; out[2] = z >= 0 ? c[2] : -c[2]; },
  SPHERE(s, x, y, z, out) { out[0] = 0; out[1] = 0; out[2] = 0; },
  CAPSULE(s, x, y, z, out) { out[0] = 0; out[1] = 0; out[2] = z > 0 ? s.half : -s.half; },
  CYLINDER(s, x, y, z, out) {
    const [radius, , half] = s.core;
    const l = sqrt(x * x + y * y);
    if (l !== 0) { const d = radius / l; out[0] = x * d; out[1] = y * d; } else { out[0] = radius; out[1] = 0; }
    out[2] = z < 0 ? -half : half;
  },
  CONE(s, x, y, z, out) {
    out[0] = 0; out[1] = 0;
    if (z > sqrt(x * x + y * y + z * z) * s.sine) { out[2] = s.half; return; }
    const l = sqrt(x * x + y * y);
    if (l > 1.1920929e-7) { out[0] = x * s.radius / l; out[1] = y * s.radius / l; }
    out[2] = -s.half;
  },
  HULL(s, x, y, z, out) {
    const p = s.points;
    let [best, at] = [-Infinity, 0];
    for (let i = 0; i < p.length; i += 3) { const d = p[i] * x + p[i + 1] * y + p[i + 2] * z; if (d > best) { best = d; at = i; } }
    out[0] = p[at]; out[1] = p[at + 1]; out[2] = p[at + 2];
  },
};
CORES.TRIANGLE = CORES.HULL;
export const supportOf = (shape) => CORES[shape.kind];

/** How far around its triangles a moving mesh looks for what it may touch, whatever its margin. */
const SEEK = 0.01;
/** The box around a shape in its own space, its margin included. */
function boxOf(s) {
  if (s.kind === 'MESH') {
    const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = 0; i < s.points.length; i++) { const k = i % 3; lo[k] = min(lo[k], s.points[i]); hi[k] = max(hi[k], s.points[i]); }
    const grow = s.moving ? SEEK : s.margin;
    return { lo: lo.map((x) => x - grow), hi: hi.map((x) => x + grow) };
  }
  if (s.kind === 'COMPOUND') {
    const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (const c of s.children) { const b = boxAt(c.shape, c.at, c.turn); for (let k = 0; k < 3; k++) { lo[k] = min(lo[k], b.lo[k]); hi[k] = max(hi[k], b.hi[k]); } }
    return { lo, hi };
  }
  const [lo, hi, p] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const core = supportOf(s);
  for (let k = 0; k < 3; k++) {
    const d = [0, 0, 0];
    d[k] = 1; core(s, d[0], d[1], d[2], p); hi[k] = p[k] + s.margin;
    d[k] = -1; core(s, d[0], d[1], d[2], p); lo[k] = p[k] - s.margin;
  }
  return { lo, hi };
}
/** The same for a shape that stands somewhere: `turn` is a matrix by rows. */
export function boxAt(s, at, turn) {
  const { lo, hi } = s.box;
  const out = { lo: [0, 0, 0], hi: [0, 0, 0] };
  for (let k = 0; k < 3; k++) {
    let [centre, reach] = [at[k], 0];
    for (let i = 0; i < 3; i++) { const m = turn[k * 3 + i]; centre += m * (lo[i] + hi[i]) / 2; reach += abs(m) * (hi[i] - lo[i]) / 2; }
    out.lo[k] = centre - reach; out.hi[k] = centre + reach;
  }
  return out;
}

const finish = (s) => {
  s.box = boxOf(s);
  // How far the shape reaches when it turns: two points of a touch belong together within a fiftieth of it.
  const { lo, hi } = s.box;
  s.disc = hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + hypot(hi[0] + lo[0], hi[1] + lo[1], hi[2] + lo[2]) / 2;
  return s;
};

export const boxShape = (half, margin = 0.04) => finish({ kind: 'BOX', half, core: half.map((x) => x - margin), margin });
export const sphereShape = (radius) => finish({ kind: 'SPHERE', radius, margin: radius });
export const capsuleShape = (radius, height) => finish({ kind: 'CAPSULE', radius, half: height / 2, margin: radius });
export const cylinderShape = (radius, half, margin = 0.04) => finish({ kind: 'CYLINDER', size: [radius, radius, half], core: [radius - margin, radius - margin, half - margin], margin });
export const coneShape = (radius, height, margin) => finish({ kind: 'CONE', radius, half: height / 2, sine: radius / hypot(radius, height), margin });
export const hullShape = (points, margin) => finish({ kind: 'HULL', points: Float64Array.from(points), margin });
/** `moving`: its triangles meet those of others; a still one is only met by what is convex. */
export function meshShape(points, triangles, margin, moving) {
  const s = finish({ kind: 'MESH', points: Float64Array.from(points), triangles: Int32Array.from(triangles), margin, moving });
  s.tree = treeOf(s);
  return s;
}
export const compoundShape = (children) => finish({ kind: 'COMPOUND', children, margin: 0.04 });

// ─────────────── triangles by place
/** A tree of boxes over the triangles, those of a mesh that moves a little wider: nodes of { lo, hi } in `boxes`, `next` the right child or −1 − the triangle of a leaf. */
function treeOf({ points, triangles, moving }) {
  const margin = moving ? SEEK : 1e-6;
  const n = triangles.length / 3;
  const list = new Int32Array(n).map((_, i) => i);
  const centre = new Float64Array(n * 3);
  const own = new Float64Array(n * 6);
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const [a, b, c] = [0, 1, 2].map((i) => points[triangles[t * 3 + i] * 3 + k]);
    own[t * 6 + k] = min(a, b, c) - margin; own[t * 6 + 3 + k] = max(a, b, c) + margin; centre[t * 3 + k] = (a + b + c) / 3;
  }
  const boxes = new Float64Array(max(1, 2 * n - 1) * 6);
  const next = new Int32Array(max(1, 2 * n - 1));
  let used = 0;
  const build = (from, to) => {
    const at = used++;
    const b = at * 6;
    for (let k = 0; k < 3; k++) { boxes[b + k] = Infinity; boxes[b + 3 + k] = -Infinity; }
    const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (let i = from; i < to; i++) for (let k = 0; k < 3; k++) { const t = list[i]; boxes[b + k] = min(boxes[b + k], own[t * 6 + k]); boxes[b + 3 + k] = max(boxes[b + 3 + k], own[t * 6 + 3 + k]); lo[k] = min(lo[k], centre[t * 3 + k]); hi[k] = max(hi[k], centre[t * 3 + k]); }
    if (to - from <= 1) { next[at] = -1 - (list[from] ?? 0); return; }
    const axis = hi[0] - lo[0] >= hi[1] - lo[1] && hi[0] - lo[0] >= hi[2] - lo[2] ? 0 : hi[1] - lo[1] >= hi[2] - lo[2] ? 1 : 2;
    const middle = (from + to) >> 1;
    list.subarray(from, to).sort((x, y) => centre[x * 3 + axis] - centre[y * 3 + axis] || x - y);
    build(from, middle);
    next[at] = used;
    build(middle, to);
  };
  if (n) build(0, n);
  return { boxes, next, count: n };
}
/** The triangles whose boxes meet a box of the mesh's own space, in the order they are listed. */
export function trianglesIn(s, lo, hi) {
  const { boxes, next, count } = s.tree;
  const out = [];
  if (!count) return out;
  const stack = [0];
  while (stack.length) {
    const at = stack.pop();
    const b = at * 6;
    if (boxes[b] > hi[0] || boxes[b + 3] < lo[0] || boxes[b + 1] > hi[1] || boxes[b + 4] < lo[1] || boxes[b + 2] > hi[2] || boxes[b + 5] < lo[2]) continue;
    if (next[at] < 0) out.push(-1 - next[at]); else stack.push(next[at], at + 1);
  }
  return out.sort((x, y) => x - y);
}

// ─────────────── mass
const blockInertia = (mass, x, y, z) => [(mass / 12) * (y * y + z * z), (mass / 12) * (x * x + z * z), (mass / 12) * (x * x + y * y)];
/** How hard a shape is to turn about its three axes. Most count as the box around them. */
export function inertiaOf(s, mass) {
  if (s.kind === 'SPHERE') { const i = 0.4 * mass * s.radius * s.radius; return [i, i, i]; }
  if (s.kind === 'BOX') return blockInertia(mass, s.half[0] * 2, s.half[1] * 2, s.half[2] * 2);
  if (s.kind === 'CYLINDER') return blockInertia(mass, s.size[0] * 2, s.size[1] * 2, s.size[2] * 2);
  if (s.kind === 'CAPSULE') return blockInertia(mass, s.radius * 2, s.radius * 2, (s.radius + s.half) * 2);
  if (s.kind === 'MESH') {
    // Each vertex carries an even share.
    const n = s.points.length / 3;
    const out = [0, 0, 0];
    for (let i = 0; i < n; i++) { const [x, y, z] = [s.points[i * 3] ** 2, s.points[i * 3 + 1] ** 2, s.points[i * 3 + 2] ** 2]; out[0] += y + z; out[1] += x + z; out[2] += x + y; }
    return out.map((v) => (v * mass) / n);
  }
  const { lo, hi } = s.box;
  const wide = s.margin * 2;
  return blockInertia(mass, hi[0] - lo[0] + wide, hi[1] - lo[1] + wide, hi[2] - lo[2] + wide);
}
