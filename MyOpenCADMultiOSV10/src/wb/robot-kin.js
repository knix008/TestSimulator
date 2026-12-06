// Serial robot kinematics (no DOM): a 6-axis arm described by Denavit–Hartenberg parameters (standard
// convention: A_i = Rz(θ_i) · Tz(d_i) · Tx(a_i) · Rx(α_i), θ_i = joint_i + offset_i), forward kinematics, a
// numeric inverse (damped least squares on the geometric Jacobian, several starts, joint limits kept), poses
// as 4 × 4 row-major matrices, trajectories through waypoints (joint and linear moves) and a program text.
//
// Lengths in mm, angles of the public functions in degrees.
//
// A robot read from a description file (URDF) is a general serial chain instead: { chain: [{ type: 'revolute' |
// 'continuous' | 'prismatic', origin (4 × 4: the previous joint's frame → this joint's frame at zero), axis (unit,
// in the joint's frame) }], tail (4 × 4: the last joint's frame → the flange), min, max }. Its joints may be any
// number; prismatic joint values are in mm. Every function below takes either kind.
const D2R = Math.PI / 180;

/** A generic 6-axis industrial arm (spherical wrist). */
export const DEFAULT_ROBOT = {
  a: [150, 600, 120, 0, 0, 0],
  d: [450, 0, 0, 640, 0, 100],
  alpha: [-90, 0, -90, 90, -90, 0],
  offset: [0, -90, 0, 0, 0, 0],
  min: [-170, -120, -150, -185, -125, -350],
  max: [170, 120, 150, 185, 125, 350],
};

/** A smaller desktop arm. */
export const COMPACT_ROBOT = {
  a: [0, 220, 0, 0, 0, 0],
  d: [160, 0, 0, 220, 0, 60],
  alpha: [-90, 0, 90, -90, 90, 0],
  offset: [0, -90, 90, 0, 0, 0],
  min: [-165, -110, -110, -165, -115, -360],
  max: [165, 110, 110, 165, 115, 360],
};

export const PRESETS = { generic6: DEFAULT_ROBOT, compact6: COMPACT_ROBOT };

// ───────────────────────── matrices

export const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c]; o[r * 4 + c] = s; }
  return o;
}
/** Inverse of a rigid transform. */
export function invert(m) {
  const R = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
  const t = [m[3], m[7], m[11]];
  const nt = [-(R[0] * t[0] + R[1] * t[1] + R[2] * t[2]), -(R[3] * t[0] + R[4] * t[1] + R[5] * t[2]), -(R[6] * t[0] + R[7] * t[1] + R[8] * t[2])];
  return [R[0], R[1], R[2], nt[0], R[3], R[4], R[5], nt[1], R[6], R[7], R[8], nt[2], 0, 0, 0, 1];
}
export const position = (m) => [m[3], m[7], m[11]];
export const axisOf = (m, k) => [m[k], m[4 + k], m[8 + k]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);

/** One DH link's transform (θ, α in radians). */
export function dhMatrix(theta, d, a, alpha) {
  const ct = Math.cos(theta); const st = Math.sin(theta); const ca = Math.cos(alpha); const sa = Math.sin(alpha);
  return [ct, -st * ca, st * sa, a * ct, st, ct * ca, -ct * sa, a * st, 0, sa, ca, d, 0, 0, 0, 1];
}

/** Rotation matrix (3 × 3 inside a 4 × 4) of fixed-axis X, Y, Z angles (deg): R = Rz · Ry · Rx. */
export function poseMatrix([x, y, z], [rx, ry, rz] = [0, 0, 0]) {
  const a = rx * D2R; const b = ry * D2R; const c = rz * D2R;
  const ca = Math.cos(a); const sa = Math.sin(a); const cb = Math.cos(b); const sb = Math.sin(b); const cc = Math.cos(c); const sc = Math.sin(c);
  return [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, x, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, y, -sb, cb * sa, cb * ca, z, 0, 0, 0, 1];
}

/** X, Y, Z (fixed axes) angles in degrees of a pose's rotation. */
export function eulerOf(m) {
  const sb = -m[8];
  const b = Math.asin(Math.max(-1, Math.min(1, sb)));
  let a; let c;
  if (Math.abs(sb) < 0.999999) { a = Math.atan2(m[9], m[10]); c = Math.atan2(m[4], m[0]); } else { a = Math.atan2(-m[6], m[5]); c = 0; }
  return [a / D2R, b / D2R, c / D2R];
}

/** Axis-angle (deg) of a rotation ↔ matrix (for placements). */
export function axisAngle(m) {
  const tr = m[0] + m[5] + m[10];
  const ang = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
  if (ang < 1e-9) return { axis: [0, 0, 1], angle: 0 };
  if (Math.PI - ang < 1e-6) {
    const xx = Math.sqrt(Math.max(0, (m[0] + 1) / 2)); const yy = Math.sqrt(Math.max(0, (m[5] + 1) / 2)); const zz = Math.sqrt(Math.max(0, (m[10] + 1) / 2));
    const axis = xx >= yy && xx >= zz ? [xx, m[1] / (2 * xx), m[2] / (2 * xx)] : yy >= zz ? [m[1] / (2 * yy), yy, m[6] / (2 * yy)] : [m[2] / (2 * zz), m[6] / (2 * zz), zz];
    const l = norm(axis); return { axis: axis.map((v) => v / l), angle: 180 };
  }
  const v = [m[9] - m[6], m[2] - m[8], m[4] - m[1]]; const l = norm(v);
  return { axis: v.map((x) => x / l), angle: ang / D2R };
}
export function fromAxisAngle(axis, angleDeg, base = [0, 0, 0]) {
  const l = norm(axis) || 1; const [x, y, z] = axis.map((v) => v / l);
  const a = angleDeg * D2R; const c = Math.cos(a); const s = Math.sin(a); const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, base[0], t * x * y + s * z, t * y * y + c, t * y * z - s * x, base[1], t * x * z - s * y, t * y * z + s * x, t * z * z + c, base[2], 0, 0, 0, 1];
}
export const placementOfMatrix = (m) => { const { axis, angle } = axisAngle(m); return { base: position(m), axis, angle }; };
export const matrixOfPlacement = (p) => fromAxisAngle(p?.axis ?? [0, 0, 1], p?.angle ?? 0, p?.base ?? [0, 0, 0]);

// ───────────────────────── forward kinematics

/** The number of joints of a robot (6 for a DH arm). */
export const jointCount = (robot) => (robot?.chain ? robot.chain.length : 6);
/** Is joint i of a robot a sliding (prismatic) one? */
export const isPrismatic = (robot, i) => robot?.chain?.[i]?.type === 'prismatic';
const translation = (v) => [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1];

/** A chain joint's own motion at value v (deg, or mm for a prismatic joint). */
export function jointMotion(j, v) {
  const a = j.axis ?? [0, 0, 1];
  return j.type === 'prismatic' ? translation(a.map((x) => x * v)) : fromAxisAngle(a, v);
}

/** How far a robot reaches at most (mm): the lengths of its links added up. */
export function reachOf(robot) {
  if (!robot.chain) return robot.a.reduce((s, v) => s + Math.abs(v), 0) + robot.d.reduce((s, v) => s + Math.abs(v), 0);
  let s = Math.hypot(...position(robot.tail ?? identity()));
  robot.chain.forEach((j, i) => { s += Math.hypot(...position(j.origin)); if (j.type === 'prismatic') s += Math.max(Math.abs(robot.max?.[i] ?? 0), Math.abs(robot.min?.[i] ?? 0)); });
  return s;
}

/** The frames of a robot at joints q (deg): [base, after joint 1, …, after joint 6, tcp]. `base`: the robot's own placement matrix. */
export function frames(robot, q, { base = identity(), tcp = 0 } = {}) {
  if (robot.chain) {
    // A chain: [base, joint 1's frame (turned), …, joint n's frame, tcp (through the tail)].
    const out = [base]; let T = base;
    robot.chain.forEach((j, i) => { T = mul(mul(T, j.origin), jointMotion(j, Number(q[i]) || 0)); out.push(T); });
    T = mul(T, robot.tail ?? identity());
    out.push(tcp ? mul(T, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, tcp, 0, 0, 0, 1]) : T);
    return out;
  }
  const out = [base]; let T = base;
  for (let i = 0; i < 6; i++) {
    T = mul(T, dhMatrix((q[i] + robot.offset[i]) * D2R, robot.d[i], robot.a[i], robot.alpha[i] * D2R));
    out.push(T);
  }
  out.push(tcp ? mul(T, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, tcp, 0, 0, 0, 1]) : T);
  return out;
}

/** The tool-centre pose at joints q. */
export const forward = (robot, q, opts = {}) => frames(robot, q, opts).at(-1);

/** Rotation error of a pose against a target (axis × angle vector, radians). */
function rotationError(T, G) {
  // R_err = R_G · R_Tᵀ, its rotation vector.
  const R = [T[0], T[1], T[2], T[4], T[5], T[6], T[8], T[9], T[10]]; const S = [G[0], G[1], G[2], G[4], G[5], G[6], G[8], G[9], G[10]];
  const E = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { let s = 0; for (let k = 0; k < 3; k++) s += S[r * 3 + k] * R[c * 3 + k]; E[r * 3 + c] = s; }
  const tr = E[0] + E[4] + E[8];
  const ang = Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2)));
  if (ang < 1e-12) return [0, 0, 0];
  const v = [E[7] - E[5], E[2] - E[6], E[3] - E[1]];
  const l = norm(v);
  if (l < 1e-9) {
    // 180°: any axis from the diagonal.
    const axis = [Math.sqrt(Math.max(0, (E[0] + 1) / 2)), Math.sqrt(Math.max(0, (E[4] + 1) / 2)), Math.sqrt(Math.max(0, (E[8] + 1) / 2))];
    return axis.map((x) => x * ang);
  }
  return v.map((x) => (x / l) * ang);
}

/** Solves (JᵀJ + λ²I) Δ = Jᵀe for a 6 × n J (Gaussian elimination). */
function dlsStep(J, e, lambda) {
  const n = J[0].length; const A = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) { let s = 0; for (let k = 0; k < 6; k++) s += J[k][i] * J[k][j]; A[i][j] = s + (i === j ? lambda * lambda : 0); }
    let s = 0; for (let k = 0; k < 6; k++) s += J[k][i] * e[k]; A[i][n] = s;
  }
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-12;
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = A[r][c] / d; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
  }
  return A.map((row, i) => row[n] / (A[i][i] || 1e-12));
}

/**
 * Joints (deg) that put the tool centre at `target` (a 4 × 4 pose), or null. Options: seed (deg), base, tcp,
 * limits (default true), tolerance (mm; rotation tolerance = tolerance / 100 rad), iterations.
 */
export function inverse(robot, target, { seed = null, base = identity(), tcp = 0, limits = true, tol = 1e-4, iterations = 300 } = {}) {
  const n = jointCount(robot);
  const lo = robot.min ?? new Array(n).fill(-180); const hi = robot.max ?? new Array(n).fill(180);
  const clamp = (q) => (limits ? q.map((v, i) => Math.max(lo[i], Math.min(hi[i], v))) : q);
  // Joint steps of the solver are radians (turns) or mm (slides).
  const unit = Array.from({ length: n }, (_, i) => (isPrismatic(robot, i) ? 1 : 1 / D2R));
  // A seed for every joint: turns from a 6-axis start list (0 past its end), slides at the middle of their range.
  const fit = (s) => Array.from({ length: n }, (_, k) => (isPrismatic(robot, k) ? ((lo[k] + hi[k]) / 2 || 0) : Number(s?.[k]) || 0));
  const reach = reachOf(robot) + Math.abs(tcp);
  const W = Math.max(1, reach / 6); // weight of the rotation error against the position error (mm per radian)
  const seeds = [];
  if (seed) seeds.push(clamp(Array.from({ length: n }, (_, i) => Number(seed[i]) || 0)));
  seeds.push(clamp(new Array(n).fill(0)));
  for (const s of [[30, 20, -20, 0, 30, 0], [-30, -10, 30, 0, -40, 0], [90, 0, 0, 0, 60, 0], [-90, 30, -30, 90, 30, -90], [0, 40, -60, 0, 45, 0], [180, 0, 0, 0, 45, 0], [-160, 20, 10, -90, -30, 90], [45, -40, 60, 120, 70, 0]]) seeds.push(clamp(fit(s)));
  let best = null;
  for (const s of seeds) {
    let q = [...s]; let lambda = 0.5 * W;
    let F = frames(robot, q, { base, tcp }); let err = errorOf(F.at(-1), target, W);
    for (let it = 0; it < iterations && err.size > tol * 0.01; it++) {
      const J = jacobian(F, W, robot);
      const dq = dlsStep(J, err.e, lambda);
      const qn = clamp(q.map((v, i) => v + dq[i] * unit[i]));
      const Fn = frames(robot, qn, { base, tcp }); const en = errorOf(Fn.at(-1), target, W);
      if (en.size < err.size) { q = qn; F = Fn; err = en; lambda = Math.max(1e-6, lambda * 0.5); } else { lambda *= 4; if (lambda > 1e6 * W) break; }
    }
    if (err.pos <= tol && err.rot <= tol / 100) {
      // Nearest the seed among equal solutions: angles wrapped by 360° into the limits when closer.
      if (seed) q = q.map((v, i) => { if (isPrismatic(robot, i)) return v; let x = v; for (const k of [-360, 360]) { const y = v + k; if ((!limits || (y >= lo[i] && y <= hi[i])) && Math.abs(y - seed[i]) < Math.abs(x - seed[i])) x = y; } return x; });
      return q;
    }
    if (!best || err.size < best.err.size) best = { q, err };
  }
  return null;
}

function errorOf(T, G, W) {
  const ep = sub(position(G), position(T)); const er = rotationError(T, G);
  const e = [...ep, ...er.map((v) => v * W)];
  return { e, pos: norm(ep), rot: norm(er), size: Math.hypot(...e) };
}

/** Geometric Jacobian (6 × n; rotation rows scaled by W) from the frames. */
function jacobian(F, W, robot = null) {
  const p = position(F.at(-1));
  if (robot?.chain) {
    const n = robot.chain.length;
    const J = Array.from({ length: 6 }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      const Fi = F[i + 1]; const a = robot.chain[i].axis ?? [0, 0, 1];
      const z = [0, 1, 2].map((r) => Fi[r * 4] * a[0] + Fi[r * 4 + 1] * a[1] + Fi[r * 4 + 2] * a[2]);
      if (robot.chain[i].type === 'prismatic') { for (let k = 0; k < 3; k++) J[k][i] = z[k]; continue; }
      const v = cross(z, sub(p, position(Fi)));
      for (let k = 0; k < 3; k++) { J[k][i] = v[k]; J[k + 3][i] = z[k] * W; }
    }
    return J;
  }
  const J = Array.from({ length: 6 }, () => new Array(6).fill(0));
  for (let i = 0; i < 6; i++) {
    const z = axisOf(F[i], 2); const o = position(F[i]);
    const v = cross(z, sub(p, o));
    for (let k = 0; k < 3; k++) { J[k][i] = v[k]; J[k + 3][i] = z[k] * W; }
  }
  return J;
}

/** Joints within the limits? Returns the indices outside them. */
export const outOfLimits = (robot, q) => q.map((v, i) => (v < robot.min[i] - 1e-9 || v > robot.max[i] + 1e-9 ? i : -1)).filter((i) => i >= 0);

// ───────────────────────── trajectories

const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const ease = (t) => t * t * (3 - 2 * t);

/** Spherical interpolation between two rotations (as poses), t in [0, 1]. */
function slerpPose(A, B, t, p) {
  const Rrel = mul(invert([A[0], A[1], A[2], 0, A[4], A[5], A[6], 0, A[8], A[9], A[10], 0, 0, 0, 0, 1]), [B[0], B[1], B[2], 0, B[4], B[5], B[6], 0, B[8], B[9], B[10], 0, 0, 0, 0, 1]);
  const { axis, angle } = axisAngle(Rrel);
  const R = mul([A[0], A[1], A[2], 0, A[4], A[5], A[6], 0, A[8], A[9], A[10], 0, 0, 0, 0, 1], fromAxisAngle(axis, angle * t));
  R[3] = p[0]; R[7] = p[1]; R[11] = p[2];
  return R;
}

/**
 * A trajectory through waypoints [{ pose (4 × 4), type 'joint' | 'linear', speed (mm/s for linear, deg/s for
 * joint moves), seed? }]. Returns { samples: [{ t, q, tcp }], duration, segments: [{ type, from, to, time }] }
 * or throws with `.waypoint` (index) when one can not be reached.
 */
export function planTrajectory(robot, waypoints, { base = identity(), tcp = 0, dt = 0.05, start = null } = {}) {
  const samples = []; const segments = [];
  if (!waypoints.length) return { samples, duration: 0, segments };
  const fail = (i, why) => Object.assign(new Error(`waypoint ${i + 1}: ${why}`), { waypoint: i });
  let q = inverse(robot, waypoints[0].pose, { seed: waypoints[0].seed ?? start, base, tcp });
  if (!q) throw fail(0, 'unreachable');
  let t = 0;
  samples.push({ t, q: [...q], tcp: position(forward(robot, q, { base, tcp })) });
  for (let w = 1; w < waypoints.length; w++) {
    const wp = waypoints[w];
    const from = [...q];
    if (wp.type === 'linear') {
      const A = forward(robot, from, { base, tcp }); const B = wp.pose;
      const L = norm(sub(position(B), position(A)));
      const rot = axisAngle(mul(invert(A), B)).angle;
      const time = Math.max(L / Math.max(1e-6, wp.speed || 100), rot / 90, dt);
      const n = Math.max(2, Math.ceil(time / dt), Math.ceil(L / 2), Math.ceil(rot / 2));
      let cur = from;
      for (let k = 1; k <= n; k++) {
        const s = ease(k / n);
        const P = slerpPose(A, B, s, lerp(position(A), position(B), s));
        const next = inverse(robot, P, { seed: cur, base, tcp, iterations: 100 });
        if (!next) throw fail(w, 'linear path leaves the reach');
        if (next.some((v, i) => Math.abs(v - cur[i]) > 45)) throw fail(w, 'linear path passes a singularity');
        cur = next;
        samples.push({ t: t + (time * k) / n, q: [...cur], tcp: position(P) });
      }
      q = cur; t += time;
      segments.push({ type: 'linear', from: w - 1, to: w, time });
    } else {
      const target = inverse(robot, wp.pose, { seed: wp.seed ?? from, base, tcp });
      if (!target) throw fail(w, 'unreachable');
      const span = Math.max(...target.map((v, i) => Math.abs(v - from[i])));
      const time = Math.max((1.5 * span) / Math.max(1e-6, wp.speed || 60), dt);
      const n = Math.max(2, Math.ceil(time / dt));
      for (let k = 1; k <= n; k++) { const qk = lerp(from, target, ease(k / n)); samples.push({ t: t + (time * k) / n, q: qk, tcp: position(forward(robot, qk, { base, tcp })) }); }
      q = target; t += time;
      segments.push({ type: 'joint', from: w - 1, to: w, time });
    }
  }
  return { samples, duration: t, segments };
}

/** Joints at time t of a planned trajectory (linear between samples). */
export function jointsAt(plan, t) {
  const S = plan.samples;
  if (!S.length) return null;
  if (t <= S[0].t) return [...S[0].q];
  if (t >= S.at(-1).t) return [...S.at(-1).q];
  let lo = 0; let hi = S.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m].t <= t) lo = m; else hi = m; }
  const u = (t - S[lo].t) / Math.max(1e-12, S[hi].t - S[lo].t);
  return lerp(S[lo].q, S[hi].q, u);
}

const f3 = (v) => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3);

/** The program text of a trajectory: joint moves as MOVEJ with joint angles, linear moves as MOVEL with the pose. */
export function programText(name, robot, waypoints, plan, { base = identity(), tcp = 0 } = {}) {
  const lines = [`; ${name}`, '; generic 6-axis robot program (lengths mm, angles deg, speeds mm/s and deg/s)', `PROGRAM ${String(name).replace(/\W+/g, '_') || 'MAIN'}`, `  TOOL Z=${f3(tcp)}`];
  // Joint values at each waypoint: the plan's sample at the end of each segment.
  const at = [plan.samples[0]?.q];
  let t = 0;
  for (const s of plan.segments) { t += s.time; at.push(jointsAt(plan, t)); }
  waypoints.forEach((wp, i) => {
    const local = mul(invert(base), wp.pose);
    const [x, y, z] = position(local); const [rx, ry, rz] = eulerOf(local);
    const q = at[i] ?? [];
    if (i === 0 || wp.type !== 'linear') lines.push(`  MOVEJ ${q.map((v, k) => `J${k + 1}=${f3(v)}`).join(' ')} V=${f3(wp.speed || 60)}   ; ${wp.name ?? `P${i + 1}`}`);
    else lines.push(`  MOVEL X=${f3(x)} Y=${f3(y)} Z=${f3(z)} RX=${f3(rx)} RY=${f3(ry)} RZ=${f3(rz)} V=${f3(wp.speed || 100)}   ; ${wp.name ?? `P${i + 1}`}`);
  });
  lines.push('END', `; cycle time ${plan.duration.toFixed(2)} s`);
  return lines.join('\n') + '\n';
}

/** Reads MOVEJ / MOVEL lines of a program back: [{ type, joints?, pose?: [x, y, z, rx, ry, rz], speed }]. */
export function parseProgram(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, '').trim();
    const m = /^(MOVEJ|MOVEL)\s+(.*)$/.exec(line);
    if (!m) continue;
    const kv = Object.fromEntries([...m[2].matchAll(/([A-Z]+\d*)=([-+\d.eE]+)/g)].map((x) => [x[1], Number(x[2])]));
    // J1 … Jn (6 for a DH arm, any number for a chain).
    let n = 0; while (`J${n + 1}` in kv) n++;
    if (m[1] === 'MOVEJ') out.push({ type: 'joint', joints: Array.from({ length: n || 6 }, (_, k) => kv[`J${k + 1}`]), speed: kv.V });
    else out.push({ type: 'linear', pose: [kv.X, kv.Y, kv.Z, kv.RX, kv.RY, kv.RZ], speed: kv.V });
  }
  return out;
}
