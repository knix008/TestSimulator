// The numbers behind inverse kinematics: joints in a tree, each with the axes it is free about, goals for the ends' places and turns, and the steps that
// bring them there. A step damps every direction by how far the joints would carry it (Buss & Kim, "Selectively Damped Least Squares for Inverse
// Kinematics", 2005); a joint that would leave its limits is held at them and the others work the step out again without it.
const QUARTER = Math.PI / 4;
const TINY = 1e-20;
const near0 = (x) => Math.abs(x) < TINY;

// ─────────────── 3×3 matrices, rows after each other

export const UNIT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mul = (a, b) => {
  const o = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
};
export const flip = (a) => [a[0], a[3], a[6], a[1], a[4], a[7], a[2], a[5], a[8]];
export const inverse = (a) => {
  const [p, q, r] = [cross([a[3], a[4], a[5]], [a[6], a[7], a[8]]), cross([a[6], a[7], a[8]], [a[0], a[1], a[2]]), cross([a[0], a[1], a[2]], [a[3], a[4], a[5]])];
  const d = a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
  return Math.abs(d) < 1e-30 ? flip(a) : [p[0] / d, q[0] / d, r[0] / d, p[1] / d, q[1] / d, r[1] / d, p[2] / d, q[2] / d, r[2] / d];
};
const turn = (a, v) => [a[0] * v[0] + a[1] * v[1] + a[2] * v[2], a[3] * v[0] + a[4] * v[1] + a[5] * v[2], a[6] * v[0] + a[7] * v[1] + a[8] * v[2]];
const col = (a, c) => [a[c], a[3 + c], a[6 + c]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const times = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const size = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = size(a); return l > TINY ? times(a, 1 / l) : [1, 0, 0]; };

/** A turn about one axis by its sine and cosine. */
function about(axis, s, c) { return axis === 0 ? [1, 0, 0, 0, c, -s, 0, s, c] : axis === 1 ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1]; }
const spin = (axis, angle) => about(axis, Math.sin(angle), Math.cos(angle));
/** A turn by a vector: its length is the angle. */
function byVector(v) {
  const angle = size(v);
  if (near0(angle)) return UNIT;
  const [x, y, z] = times(v, 1 / angle);
  const [s, c] = [Math.sin(angle), Math.cos(angle)];
  const d = 1 - c;
  return [x * x * d + c, x * y * d - z * s, x * z * d + y * s, x * y * d + z * s, y * y * d + c, y * z * d - x * s, x * z * d - y * s, y * z * d + x * s, z * z * d + c];
}
function toVector(m) {
  const v = [m[7] - m[5], m[2] - m[6], m[3] - m[1]];
  const c = Math.acos(Math.max(-1, Math.min(1, (m[0] + m[4] + m[8] - 1) / 2)));
  const l = size(v);
  return l > TINY ? times(v, c / l) : [0, 0, 0];
}
/** How far a turn goes about Y. */
const twistOf = (m) => 2 * Math.atan2(m[2] - m[6], m[0] + m[4] + m[8] + 1);
const untwisted = (m) => { const t = twistOf(m); return mul(m, spin(1, -t)); };
/** A swing about X and Z, said by the sines of half its angles, after a twist about Y. */
function swingOf(m) {
  const w = untwisted(m);
  const n = 2 * (1 + w[4]);
  if (Math.abs(n) < TINY) return [0, twistOf(m), -1];
  const k = 1 / Math.sqrt(n);
  return [w[7] * k, twistOf(m), -w[1] * k];
}
function fromSwing(x, z) {
  const w = Math.sqrt(Math.max(0, 1 - x * x - z * z));
  return [1 - 2 * z * z, -2 * z * w, 2 * x * z, 2 * z * w, 1 - 2 * (x * x + z * z), -2 * x * w, 2 * x * z, 2 * x * w, 1 - 2 * x * x];
}
/** A turn read as one about a single axis. */
function angleAbout(m, axis) {
  const flat = Math.hypot(m[0], m[1]);
  if (flat > 1e-14) return axis === 0 ? Math.atan2(-m[5], m[8]) : axis === 1 ? Math.atan2(m[2], flat) : Math.atan2(-m[1], m[0]);
  return axis === 0 ? Math.atan2(m[7], m[4]) : axis === 1 ? Math.atan2(m[2], flat) : 0;
}

// ─────────────── joints

const bound = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
/** Holds a swing inside an ellipse with another half axis on each side. Returns the new pair, or null when it was inside. */
function inEllipse(x, z, lo, hi) {
  const [a, b] = [x < 0 ? -lo[0] : hi[0], z < 0 ? -lo[2] : hi[2]];
  let [p, q] = [Math.abs(x), Math.abs(z)];
  if (near0(a) || near0(b)) {
    if (p <= a && q <= b) return null;
    p = Math.min(p, a); q = Math.min(q, b);
  } else {
    const [i, j] = [1 / (a * a), 1 / (b * b)];
    if (p * p * i + q * q * j <= 1) return null;
    if (near0(p)) { p = 0; q = b; } else { const slope = q / p; p = Math.sqrt(1 / (i + j * slope * slope)); q = slope * p; }
  }
  return [x < 0 ? -p : p, z < 0 ? -q : q];
}

/**
 * A joint: { start, rest, basis, length, free: [x, y, z], weight: [x, y, z], limit, min, max (radians), slide: null or the weight of its stretching,
 * parent: index or -1 }. Joints with one or two free axes keep only the part of their turn that those axes can say.
 */
function makeJoint(spec, k) {
  const axes = [0, 1, 2].filter((a) => spec.free[a]);
  const j = { ...spec, k, axes, was: spec.basis, basis: spec.basis, long: spec.length, kind: axes.length };
  if (axes.length === 2) j.kind = axes[1] - axes[0] === 2 ? 'swing' : 'elbow';
  // Limits of a joint that swings are kept as sines of half the angle; one axis alone, or an elbow, is held by the angle itself.
  const half = (a) => (j.kind === 'swing' || (j.kind === 3 && a !== 1));
  j.lo = [0, 1, 2].map((a) => (half(a) ? Math.sin(bound(spec.min[a], -Math.PI, Math.PI) / 2) : bound(spec.min[a], -Math.PI, Math.PI)));
  j.hi = [0, 1, 2].map((a) => (half(a) ? Math.sin(bound(spec.max[a], -Math.PI, Math.PI) / 2) : bound(spec.max[a], -Math.PI, Math.PI)));
  j.held = [false, false, false];
  j.stay = [0, 0, 0];
  if (j.kind === 1) {
    const a = axes[0];
    j.angle = a === 1 ? twistOf(spec.basis) : angleAbout(spec.basis, a);
    j.basis = spin(a, j.angle);
  } else if (j.kind === 'elbow') {
    j.bend = axes[0] === 1 ? 2 : 0;
    j.twist = twistOf(spec.basis);
    // The first step looks along the bend as if there were no twist yet.
    j.seen = 0;
    j.angle = angleAbout(spec.basis, j.bend);
    j.basis = mul(spin(j.bend, j.angle), spin(1, j.twist));
  } else if (j.kind === 'swing') j.basis = untwisted(spec.basis);
  else if (j.kind === 0 && j.slide == null) j.basis = UNIT;
  return j;
}
/** The ways a joint can turn, in the space of all. */
const axisOf = (j, a) => (j.kind === 'elbow' && a !== 1 ? turn(j.global, j.bend === 0 ? [Math.cos(j.seen), 0, Math.sin(j.seen)] : [-Math.sin(j.seen), 0, Math.cos(j.seen)]) : col(j.global, a));

/**
 * Tries the step `d` (one number for each of the three axes) on a joint: leaves the result in `next` and says which axes went past their limits
 * and by how much they may still move: null when none did.
 */
function tryStep(j, d) {
  const hit = [false, false, false];
  const room = [0, 0, 0];
  if (j.kind === 0) { j.next = j.basis; return null; }
  if (j.kind === 1 || j.kind === 'elbow') {
    for (const a of j.axes) {
      const key = j.kind === 'elbow' && a === 1 ? 'twist' : 'angle';
      if (j.held[a]) continue;
      let to = j[key] + d[a];
      if (j.limit[a] && (to > j.hi[a] || to < j.lo[a])) { const edge = to > j.hi[a] ? j.hi[a] : j.lo[a]; room[a] = edge - j[key]; to = edge; hit[a] = true; }
      if (key === 'twist') j.nextTwist = to; else j.nextAngle = to;
    }
    return hit.some(Boolean) ? { hit, room } : null;
  }
  const swing = j.kind === 'swing';
  if (j.held[0] && j.held[2] && (swing || j.held[1])) return null;
  j.next = mul(j.basis, byVector(d));
  if (swing) j.next = untwisted(j.next);
  // A joint that only swings is held when both of its ways are limited.
  if (swing ? !(j.limit[0] && j.limit[2]) : !j.limit.some(Boolean)) return null;
  let [x, y, z] = swingOf(j.next);
  if (!swing) { if (j.held[0]) [x, , z] = j.stay; if (j.held[1]) y = j.stay[1]; }
  if (!swing && j.limit[1] && (y > j.hi[1] || y < j.lo[1])) { y = bound(y, j.lo[1], j.hi[1]); hit[1] = true; }
  if (j.limit[0] && j.limit[2]) { const to = inEllipse(x, z, j.lo, j.hi); if (to) { [x, z] = to; hit[0] = hit[2] = true; } } else for (const a of [0, 2]) {
    const v = a ? z : x;
    if (!j.limit[a] || (v >= j.lo[a] && v <= j.hi[a])) continue;
    if (a) z = bound(v, j.lo[a], j.hi[a]); else x = bound(v, j.lo[a], j.hi[a]);
    hit[a] = true;
  }
  const any = hit.some(Boolean);

  if (any || j.held.some(Boolean)) j.next = mul(fromSwing(x, z), spin(1, y));
  if (swing) j.next = any ? fromSwing(x, z) : j.next;
  if (!any) return null;
  if (!(j.held[0] || j.held[2]) && (hit[0] || hit[2])) { j.stay[0] = x; j.stay[2] = z; }
  if (!j.held[1] && hit[1]) j.stay[1] = y;
  return { hit, room: toVector(mul(flip(j.basis), j.next)) };
}
function takeStep(j) {
  if (j.kind === 1) { if (j.nextAngle != null) j.angle = j.nextAngle; j.basis = spin(j.axes[0], j.angle); } else if (j.kind === 'elbow') {
    if (j.nextAngle != null) j.angle = j.nextAngle;
    if (j.nextTwist != null) j.twist = j.nextTwist;
    j.seen = j.twist;
    j.basis = mul(spin(j.bend, j.angle), spin(1, j.twist));
  } else if (j.next) j.basis = j.next;
  if (j.slide != null && j.nextLong != null) j.long = j.nextLong;
}

// ─────────────── one step

/** Singular values of a small matrix given by its rows (each `cols` long): [{ u (one number a row), s, v (one number a column) }]. */
function singular(J, rows, cols) {
  const A = Array.from({ length: rows }, (_, r) => Float64Array.from(J.subarray(r * cols, (r + 1) * cols)));
  const U = Array.from({ length: rows }, (_, r) => { const u = new Float64Array(rows); u[r] = 1; return u; });
  let whole = 0;
  for (const x of J) whole += x * x;
  // Rows this small are what rounding left of a direction that nothing reaches; turning them further never ends.
  const dust = whole * 1e-26;
  for (let sweep = 0; sweep < 60; sweep++) {
    let turned = false;
    for (let p = 0; p < rows; p++) for (let q = p + 1; q < rows; q++) {
      const P = A[p];
      const Q = A[q];
      let a = 0;
      let b = 0;
      let g = 0;
      for (let c = 0; c < cols; c++) { const x = P[c]; const y = Q[c]; a += x * x; b += y * y; g += x * y; }
      if (a <= dust || b <= dust || Math.abs(g) <= 2e-15 * Math.sqrt(a * b)) continue;
      turned = true;
      const z = (b - a) / (2 * g);
      const t = (z < 0 ? -1 : 1) / (Math.abs(z) + Math.sqrt(1 + z * z));
      const cs = 1 / Math.sqrt(1 + t * t);
      const sn = cs * t;
      const rotate = (X, Y, n) => { for (let c = 0; c < n; c++) { const x = X[c]; const y = Y[c]; X[c] = cs * x - sn * y; Y[c] = sn * x + cs * y; } };
      rotate(P, Q, cols);
      rotate(U[p], U[q], rows);
    }
    if (!turned) break;
  }
  return A.map((v, r) => { const s = Math.sqrt(v.reduce((x, y) => x + y * y, 0)); return { u: U[r], s, v: s > 0 ? v.map((x) => x / s) : v }; });
}

/** The change of every free axis (columns) that brings the ends (rows, three to a goal) nearer by `want`. `weight` is how willing each is. */
function damped(J, want, rows, cols, weight) {
  const out = new Float64Array(cols);
  const reach = new Float64Array(cols);
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r += 3) reach[c] += Math.hypot(J[r * cols + c], J[(r + 1) * cols + c], J[(r + 2) * cols + c]);
  for (const { u, s, v } of singular(J, rows, cols)) {
    if (s <= 1e-10) continue;
    let [along, N, M, most] = [0, 0, 0, 0];
    for (let r = 0; r < rows; r += 3) { along += u[r] * want[r] + u[r + 1] * want[r + 1] + u[r + 2] * want[r + 2]; N += Math.hypot(u[r], u[r + 1], u[r + 2]); }
    along /= s;
    for (let c = 0; c < cols; c++) { M += Math.abs(v[c]) * reach[c]; most = Math.max(most, Math.abs(v[c] * along) * Math.sqrt(weight[c])); }
    M /= s;
    const may = N < M ? (QUARTER * N) / M : QUARTER;
    const keep = may < most ? may / most : 1;
    // A little less than the whole way, so that joints at their limits settle instead of swinging about.
    for (let c = 0; c < cols; c++) out[c] += 0.8 * Math.min(1, keep / weight[c]) * v[c] * along;
  }
  let most = 0;
  for (let c = 0; c < cols; c++) { out[c] *= weight[c]; most = Math.max(most, Math.abs(out[c])); }
  if (most > QUARTER) for (let c = 0; c < cols; c++) out[c] *= QUARTER / (QUARTER + most);
  return out;
}

// ─────────────── the whole

/**
 * Solves a tree of joints (parents before children). `goals`: [{ joint, spot: [x, y, z] or null, turn: 3×3 or null, weight, turnWeight }], `pole`: { spot, goal, angle }
 * for the first goal, or null. The first joint starts at the origin. Returns for each joint { change: 3×3, long: its length }.
 */
export function solveJoints(specs, goals, pole, rounds) {
  let total = 0;
  for (const s of specs) total += s.length + size(s.start);
  const scale = total > 0 ? 1 / total : 1;
  const joints = specs.map((s, k) => makeJoint({ ...s, start: times(s.start, scale), length: s.length * scale }, k));
  const reachOf = specs.map((s) => (size(s.start) + s.length) * scale);
  let frame = UNIT;
  const place = () => {
    for (const j of joints) {
      const p = j.parent >= 0 ? joints[j.parent] : null;
      const base = p ? p.global : frame;
      j.at = p ? add(p.end, turn(base, j.start)) : turn(base, j.start);
      j.global = mul(mul(base, j.rest), j.basis);
      j.end = add(j.at, turn(j.global, [0, j.long, 0]));
    }
  };
  // Where each free axis stands among the columns.
  const ways = [];
  for (const j of joints) {
    for (const a of j.axes) ways.push({ j, a, w: j.weight[a] });
    if (j.slide != null) ways.push({ j, a: 3, w: j.slide });
  }
  const tasks = [];
  for (const g of goals) {
    const line = [];
    for (let k = g.joint; k >= 0; k = joints[k].parent) line.push(k);
    const on = new Set(line);
    if (g.turn && g.turnWeight > 0) tasks.push({ tip: joints[g.joint], on, turn: g.turn, weight: g.turnWeight });
    if (g.spot && g.weight > 0) {
      const parts = line.reduce((n, k) => n + (joints[k].slide != null && joints[k].axes.length ? 2 : 1), 0);
      tasks.push({ tip: joints[g.joint], on, spot: times(g.spot, scale), weight: g.weight, most: line.reduce((s, k) => s + reachOf[k], 0) / (2 * parts) });
    }
  }
  const still = () => joints.map((j) => ({ change: mul(flip(j.was), j.basis), long: j.length / scale }));
  if (!tasks.length || !ways.length) return still();
  const all = tasks.reduce((s, t) => s + t.weight, 0);
  for (const t of tasks) t.k = Math.sqrt(t.weight / all);
  place();
  if (pole && tasks.filter((t) => t.spot).length < 2) {
    const root = joints[0];
    const look = (way, up) => { const x = unit(cross(way, up)); const y = unit(cross(x, way)); return [...x, ...y, ...times(way, -1)]; };
    const tip = joints[pole.joint];
    const way = unit(sub(tip.end, root.at));
    const side = add(times(col(root.global, 0), Math.cos(pole.angle)), times(col(root.global, 2), Math.sin(pole.angle)));
    frame = mul(flip(look(unit(sub(times(pole.goal, scale), root.at)), unit(sub(times(pole.spot, scale), root.at)))), look(way, side));
  }
  const rows = tasks.length * 3;
  const weight = Float64Array.from(ways, (w) => w.w);
  for (let round = 0; round < rounds; round++) {
    place();
    const cols = ways.length;
    const J = new Float64Array(rows * cols);
    const want = new Float64Array(rows);
    tasks.forEach((t, n) => {
      const r = n * 3;
      if (t.spot) {
        let d = sub(t.spot, t.tip.end);
        const l = size(d);
        if (l > t.most) d = times(d, t.most / l);
        want.set(times(d, t.k), r);
      } else {
        const m = mul(t.turn, flip(t.tip.global));
        want.set(times([m[7] - m[5], m[2] - m[6], m[3] - m[1]], 0.5 * t.k), r);
      }
      ways.forEach(({ j, a }, c) => {
        if (!t.on.has(j.k)) return;
        const axis = a === 3 ? col(j.global, 1) : axisOf(j, a);
        const v = t.spot ? (a === 3 ? axis : cross(axis, sub(t.tip.end, j.at))) : a === 3 ? [0, 0, 0] : axis;
        const k = t.k * Math.sqrt(weight[c]);
        for (let i = 0; i < 3; i++) J[(r + i) * cols + c] = v[i] * k;
      });
    });
    const gone = new Uint8Array(cols);
    let moved = 0;
    let by;
    for (;;) {
      by = damped(J, want, rows, cols, weight);
      for (let c = 0; c < cols; c++) if (gone[c]) by[c] = 0;
      const step = joints.map(() => [0, 0, 0]);
      const slid = new Map();
      ways.forEach(({ j, a }, c) => { if (a === 3) slid.set(j, c); else step[j.k][a] = by[c]; });
      let [least, worst, again] = [1e10, null, false];
      const hold = (j, a, room) => {
        const which = a === 3 ? [3] : (j.kind === 'swing' || j.kind === 3) && a !== 1 ? [0, 2] : [a];
        ways.forEach((w, c) => {
          if (w.j !== j || !which.includes(w.a)) return;
          for (let r = 0; r < rows; r++) { want[r] -= J[r * cols + c] * room[w.a]; J[r * cols + c] = 0; }
          gone[c] = 1;
        });
        if (a === 3) j.heldLong = true; else for (const x of which) j.held[x] = true;
        again = true;
      };
      const meet = (j, a, room) => { const far = Math.abs(room[a]); if (far < TINY) hold(j, a, room); else if (far < least) { least = far; worst = [j, a, room]; } };
      for (const j of joints) {
        const over = tryStep(j, step[j.k]);
        if (over) for (const a of j.axes) if (over.hit[a] && !j.held[a]) meet(j, a, over.room);
        if (slid.has(j) && !j.heldLong) {
          const to = j.long + by[slid.get(j)];
          j.nextLong = Math.max(1e-3 * scale, to);
          if (to < 1e-3 * scale) meet(j, 3, [0, 0, 0, j.nextLong - j.long]);
        }
      }
      if (worst) { hold(...worst); moved = Math.max(moved, least); }
      if (!again) break;
    }
    for (const j of joints) { takeStep(j); j.held = [false, false, false]; j.heldLong = false; j.nextAngle = j.nextTwist = j.next = j.nextLong = null; }
    ways.forEach(({ a }, c) => { moved = Math.max(moved, Math.abs(by[c]) * (a === 3 ? 100 : 1)); });
    if (moved < 1e-3 && round > 10) break;
  }
  const root = joints[0];
  // The root takes over the turn towards the pole.
  root.basis = mul(mul(mul(flip(root.rest), frame), root.rest), root.basis);
  return joints.map((j) => ({ change: mul(flip(j.was), j.basis), long: j.long / scale }));
}
