// The assembly joint solver: moves the free parts until every joint holds. Each free part has six unknowns
// (a move and a small rotation about the centre of its joint features); the joints give residuals (zero when
// they hold) and a damped Gauss–Newton (Levenberg–Marquardt) iteration with a numerical Jacobian drives them
// to zero. Pure JavaScript (no kernel): features come in as points and directions in each part's own frame.
//
// A feature: { kind: 'plane' | 'axis' | 'point', point: [x, y, z], dir: [x, y, z] (unit), xdir: [x, y, z] (unit,
// perpendicular to dir) } in the part's local frame (before its placement).
import { normalizePlacement, rotationMatrix, axisAngleOf } from '../core/placement.js';

export const JOINT_TYPES = ['fixed', 'revolute', 'cylindrical', 'slider', 'ball', 'planar', 'distance', 'parallel', 'perpendicular', 'angle'];

const D = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? scale(a, 1 / l) : [0, 0, 1]; };
const mat3 = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const mul3 = (a, b) => { const o = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]); return o; };

/** Rotation matrix of a rotation vector (axis × angle in radians). */
export function rotvecMatrix(w) {
  const a = len(w);
  if (a < 1e-15) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return rotationMatrix(scale(w, 1 / a), a / D);
}

/** A placement as { R (3×3 row-major), t }. */
export function poseOf(placement) {
  const p = normalizePlacement(placement);
  return { R: rotationMatrix(p.axis, p.angle), t: [...p.base] };
}

/** A pose back to a placement { base, axis, angle }. */
export function placementOfPose(pose) {
  const { axis, angle } = axisAngleOf(pose.R);
  return normalizePlacement({ base: pose.t, axis, angle });
}

/** A local feature in world coordinates under a pose. */
export function worldFeature(f, pose) {
  return {
    kind: f.kind,
    point: add(mat3(pose.R, f.point), pose.t),
    dir: unit(mat3(pose.R, f.dir ?? [0, 0, 1])),
    xdir: unit(mat3(pose.R, f.xdir ?? perpendicular(f.dir ?? [0, 0, 1]))),
    radius: f.radius,
  };
}

/** A unit vector perpendicular to d (a steady choice). */
export function perpendicular(d) {
  const u = unit(d);
  const ref = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  return unit(cross(cross(u, ref), u));
}

/** A world feature back into a pose's local frame. */
export function localFeature(f, pose) {
  const Rt = [pose.R[0], pose.R[3], pose.R[6], pose.R[1], pose.R[4], pose.R[7], pose.R[2], pose.R[5], pose.R[8]];
  return { kind: f.kind, point: mat3(Rt, sub(f.point, pose.t)), dir: unit(mat3(Rt, f.dir)), xdir: unit(mat3(Rt, f.xdir ?? perpendicular(f.dir))), radius: f.radius };
}

// ───────────────────────── joint limits

/** Joints whose turn about the axis can be limited, and joints whose length (slide, distance) can be. */
export const ANGLE_LIMITED = new Set(['revolute', 'cylindrical']);
export const LENGTH_LIMITED = new Set(['slider', 'cylindrical', 'distance']);

/** The limits of a joint's properties: { angle: [min, max] | null, length: [min, max] | null } (min ≤ max). */
export function limitsOf(props = {}) {
  const pair = (on, a, b) => { if (!on) return null; const x = Number(a); const y = Number(b); if (!Number.isFinite(x) || !Number.isFinite(y)) return null; return [Math.min(x, y), Math.max(x, y)]; };
  const type = props.JointType;
  return {
    angle: ANGLE_LIMITED.has(type) ? pair(props.LimitAngle, props.AngleMin, props.AngleMax) : null,
    length: LENGTH_LIMITED.has(type) ? pair(props.LimitLength, props.LengthMin, props.LengthMax) : null,
  };
}

/** A value kept inside [min, max] (no limit: as it is). */
export const clampTo = (value, range) => (range ? Math.min(range[1], Math.max(range[0], value)) : value);

/** A driven joint value ('Angle' or 'Offset') held at the joint's limits. */
export function clampJointValue(props, key, value) {
  const lim = limitsOf(props);
  return clampTo(value, key === 'Angle' ? lim.angle : lim.length);
}

/** How far a measured value is outside a range (0 inside), signed: below → value − min, above → value − max. */
const outside = (v, r) => (v < r[0] ? v - r[0] : v > r[1] ? v - r[1] : 0);

/**
 * The residuals of one joint between world features A and B (all zero when it holds). `limits` ({ angle, length },
 * see limitsOf): a driven value is held inside them; a free turn or slide gets one more residual that is zero inside
 * the range and grows with the distance past it, so the solver stops the part at the limit.
 */
export function jointResiduals(type, A, B, { offset = 0, angle: angle0 = 0, drive = false, sense = 0, limits = null } = {}) {
  const angLim = limits?.angle && ANGLE_LIMITED.has(type) ? limits.angle : null;
  const lenLim = limits?.length && LENGTH_LIMITED.has(type) ? limits.length : null;
  const angle = drive ? clampTo(angle0, angLim) : angle0;
  if (drive && lenLim) offset = clampTo(offset, lenLim);
  const d = sub(B.point, A.point);
  const along = dot(d, A.dir);
  const perp = sub(d, scale(A.dir, along));
  // Parallel directions: with a sense (+1 same way, -1 opposite) the difference, which still pulls at 90°;
  // without one the cross product (either way).
  const par = sense ? sub(B.dir, scale(A.dir, sense)) : cross(A.dir, B.dir);
  // The rotation about A's axis: the signed angle from A's x direction turned by `angle` to B's x direction
  // (radians; its slope never vanishes, unlike a sine at 90°).
  const turn = () => {
    const c = Math.cos(angle * D); const s = Math.sin(angle * D);
    const xr = add(scale(A.xdir, c), scale(cross(A.dir, A.xdir), s));
    return Math.atan2(dot(cross(xr, B.xdir), A.dir), dot(xr, B.xdir));
  };
  // The free turn about A's axis from A's x direction (deg) and the free slide, against their limits.
  const turnStop = () => { const t = Math.atan2(dot(cross(A.xdir, B.xdir), A.dir), dot(A.xdir, B.xdir)) / D; return [outside(t, angLim) * D]; };
  const slideStop = () => [outside(along, lenLim)];
  switch (type) {
    case 'fixed': return [...sub(d, scale(A.dir, offset)), ...par, turn()];
    case 'revolute': return [...par, ...perp, along - offset, ...(drive ? [turn()] : angLim ? turnStop() : [])];
    // Driven (a simulation or a coupling sets them): a cylindrical joint holds its turn and slide, a slider its slide.
    case 'cylindrical': return [...par, ...perp, ...(drive ? [along - offset, turn()] : [...(lenLim ? slideStop() : []), ...(angLim ? turnStop() : [])])];
    case 'slider': return [...par, ...perp, turn(), ...(drive ? [along - offset] : lenLim ? slideStop() : [])];
    case 'ball': return [...d];
    case 'planar': return [...par, along - offset];
    case 'distance': {
      if (lenLim && !drive) {
        // A distance range (a stop or a rope): free inside [min, max].
        const m = A.kind === 'plane' ? along : B.kind === 'plane' ? -dot(d, B.dir) : A.kind === 'axis' && B.kind === 'axis' ? len(perp) : len(d);
        return [outside(m, lenLim)];
      }
      if (A.kind === 'plane') return [along - offset];
      if (B.kind === 'plane') return [-dot(d, B.dir) - offset];
      if (A.kind === 'axis' && B.kind === 'axis') return [len(perp) - offset];
      return [len(d) - offset];
    }
    case 'parallel': return [...par];
    case 'perpendicular': return [dot(A.dir, B.dir)];
    case 'angle': return [dot(A.dir, B.dir) - Math.cos(angle * D)];
    default: return [];
  }
}

/** Solves a dense n×n system by Gaussian elimination with partial pivoting (null when singular). */
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (!f) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/** The numerical rank of a matrix (rows × cols) by elimination with a relative tolerance. */
export function rankOf(J, tol = 1e-7) {
  const M = J.map((r) => [...r]);
  const rows = M.length; const cols = rows ? M[0].length : 0;
  const big = Math.max(1e-30, ...M.flat().map(Math.abs));
  let rank = 0;
  for (let c = 0; c < cols && rank < rows; c++) {
    let p = rank;
    for (let r = rank + 1; r < rows; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) <= tol * big) continue;
    [M[rank], M[p]] = [M[p], M[rank]];
    for (let r = rank + 1; r < rows; r++) { const f = M[r][c] / M[rank][c]; for (let k = c; k < cols; k++) M[r][k] -= f * M[rank][k]; }
    rank++;
  }
  return rank;
}

/**
 * Solves an assembly. parts: [{ name, placement, fixed }]; joints: [{ type, a: { part, feature }, b: { part, feature },
 * offset, angle, drive, enabled }]. Parts marked fixed (and the ground) do not move. Returns { ok, residual,
 * iterations, placements: { name → placement }, dof (free degrees of freedom left), moved: [names] }.
 */
export function solveAssembly(parts, joints, { maxIterations = 200, tolerance = 1e-9 } = {}) {
  const poses = new Map(parts.map((p) => [p.name, poseOf(p.placement)]));
  // Joints that align directions keep the sense they start with (planes facing each other stay facing).
  const SENSED = new Set(['fixed', 'revolute', 'cylindrical', 'slider', 'planar', 'parallel']);
  const active = joints.filter((j) => j.enabled !== false && j.a?.feature && j.b?.feature && j.a.part !== j.b.part && poses.has(j.a.part) && poses.has(j.b.part)).map((j) => {
    if (!SENSED.has(j.type) || j.sense) return j;
    const c = dot(worldFeature(j.a.feature, poses.get(j.a.part)).dir, worldFeature(j.b.feature, poses.get(j.b.part)).dir);
    const sense = Math.abs(c) > 1e-6 ? Math.sign(c) : (j.a.feature.kind === 'plane' && j.b.feature.kind === 'plane' ? -1 : 1);
    return { ...j, sense };
  });
  const touched = new Set(active.flatMap((j) => [j.a.part, j.b.part]));
  const free = parts.filter((p) => !p.fixed && touched.has(p.name) && poses.has(p.name)).map((p) => p.name);
  const index = new Map(free.map((n, i) => [n, i]));
  // Each free part turns about the centre of its features (keeps the unknowns well scaled).
  const centres = new Map(free.map((n) => [n, [0, 0, 0]]));
  const counts = new Map(free.map((n) => [n, 0]));
  for (const j of active) for (const end of [j.a, j.b]) if (index.has(end.part)) { const w = worldFeature(end.feature, poses.get(end.part)); centres.set(end.part, add(centres.get(end.part), w.point)); counts.set(end.part, counts.get(end.part) + 1); }
  for (const n of free) centres.set(n, scale(centres.get(n), 1 / Math.max(1, counts.get(n))));

  const trial = (x) => {
    const out = new Map(poses);
    for (const n of free) {
      const i = index.get(n) * 6;
      const E = rotvecMatrix([x[i + 3], x[i + 4], x[i + 5]]);
      const P = poses.get(n); const c = centres.get(n);
      out.set(n, { R: mul3(E, P.R), t: add(add(mat3(E, sub(P.t, c)), c), [x[i], x[i + 1], x[i + 2]]) });
    }
    return out;
  };
  const residuals = (ps) => {
    const r = [];
    for (const j of active) {
      const A = worldFeature(j.a.feature, ps.get(j.a.part));
      const B = worldFeature(j.b.feature, ps.get(j.b.part));
      r.push(...jointResiduals(j.type, A, B, j));
    }
    return r;
  };
  const norm2 = (r) => r.reduce((s, v) => s + v * v, 0);
  const n = free.length * 6;
  let r = residuals(poses);
  let cost = norm2(r);
  let iterations = 0;
  let lambda = 1e-3;
  const jacobianAt = (r0) => {
    const J = r0.map(() => new Array(n).fill(0));
    const h = 1e-7;
    for (let k = 0; k < n; k++) {
      const x = new Array(n).fill(0); x[k] = h;
      const xp = residuals(trial(x)); x[k] = -h;
      const xm = residuals(trial(x));
      for (let i = 0; i < r0.length; i++) J[i][k] = (xp[i] - xm[i]) / (2 * h);
    }
    return J;
  };
  const iterate = () => {
    for (let k = 0; k < maxIterations && Math.sqrt(cost) > tolerance; k++, iterations++) {
      const J = jacobianAt(r);
      const JtJ = Array.from({ length: n }, () => new Array(n).fill(0));
      const Jtr = new Array(n).fill(0);
      for (let i = 0; i < r.length; i++) {
        const row = J[i];
        for (let a = 0; a < n; a++) { if (!row[a]) continue; Jtr[a] += row[a] * r[i]; for (let b = 0; b < n; b++) JtJ[a][b] += row[a] * row[b]; }
      }
      let improved = false;
      for (let tries = 0; tries < 12; tries++) {
        const M = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * (v + 1e-9) + 1e-12 : v)));
        const step = solveLinear(M, Jtr.map((v) => -v));
        if (!step) { lambda *= 10; continue; }
        const next = trial(step);
        const rn = residuals(next);
        const cn = norm2(rn);
        if (cn < cost) {
          for (const name of free) poses.set(name, next.get(name));
          r = rn; cost = cn; lambda = Math.max(1e-12, lambda / 5); improved = true;
          break;
        }
        lambda *= 10;
      }
      if (!improved) break;
    }
  };
  if (n) {
    iterate();
    // A start on a saddle (directions exactly at right angles or opposite) has no slope: nudge the free parts by a
    // small steady turn and try again.
    let best = { poses: new Map(poses), cost, r };
    for (let attempt = 1; attempt <= 4 && Math.sqrt(best.cost) > tolerance * 1e3; attempt++) {
      const kick = new Array(n).fill(0);
      for (let i = 0; i < n; i++) if (i % 6 >= 3) kick[i] = 0.05 * Math.sin(1.7 * (i + 1) * attempt);
      const next = trial(kick);
      for (const name of free) poses.set(name, next.get(name));
      r = residuals(poses); cost = norm2(r); lambda = 1e-3;
      iterate();
      if (cost < best.cost) best = { poses: new Map(poses), cost, r };
    }
    for (const name of free) poses.set(name, best.poses.get(name));
    cost = best.cost; r = best.r;
  }
  // Degrees of freedom left: unknowns minus the rank of the joints' Jacobian at the solution.
  let dof = 0;
  if (n) { const J = jacobianAt(r); dof = n - (r.length ? rankOf(J, 1e-6) : 0); }
  const placements = {};
  const moved = [];
  for (const name of free) {
    placements[name] = placementOfPose(poses.get(name));
    const before = normalizePlacement(parts.find((p) => p.name === name).placement);
    const now = placements[name];
    if (len(sub(before.base, now.base)) > 1e-9 || Math.abs(before.angle - now.angle) > 1e-9 || len(sub(before.axis, now.axis)) > 1e-9) moved.push(name);
  }
  const residual = Math.sqrt(cost);
  return { ok: residual < 1e-6, residual, iterations, placements, dof, moved, free };
}
