// The camera solve: from tracks in a clip to where the camera stood, what it looked at and through which lens.
//
// Two frames far enough apart start it: their relative pose comes from an essential matrix or a homography, tried on random
// handfuls of tracks so that bad ones do no harm. Further frames are placed by the points already known, further points by the
// frames already known, and bundle adjustment moves everything - the lens too, where asked - until what the cameras would see is
// as near the tracks as it gets. Random choices are seeded: the same tracks give the same answer.
//
// Inside, cameras are { R, t } with x_camera = R x_world + t, x right, y down, z ahead. The result is in the program's axes: Z up,
// the first camera looking along +Y, and cameras looking down their own -Z.
import { Matrix4, Quaternion } from 'three';
import { DISTORTION_TERMS, clipCamera, distortNormalized, intrinsicsOf, undistortNormalized } from './lensdist.js';
import { eigenSymmetric } from './tracking.js';

const DEGREE = Math.PI / 180;
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const median = (list) => { if (!list.length) return 0; const s = [...list].sort((a, b) => a - b); return s[s.length >> 1]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
/** 3×3 matrices are nine numbers, row by row. */
const mul3 = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]; return o; };
const mulV = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
const flip = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const det3 = (m) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** Where a camera stands. */
const centre = (R, t) => mulV(flip(R), t).map((x) => -x);

function expRotation(x, y, z) {
  const a = Math.hypot(x, y, z);
  const s = a < 1e-9 ? 1 : Math.sin(a) / a;
  const c = a < 1e-9 ? 0.5 : (1 - Math.cos(a)) / (a * a);
  return [1 - c * (y * y + z * z), c * x * y - s * z, c * x * z + s * y, c * x * y + s * z, 1 - c * (x * x + z * z), c * y * z - s * x, c * x * z - s * y, c * y * z + s * x, 1 - c * (x * x + y * y)];
}
/** The nearest rotation, for one that rounding has bent a little. */
function tidy(R) {
  const x = unit(R.slice(0, 3));
  const d = dot(x, R.slice(3, 6));
  const y = unit([R[3] - x[0] * d, R[4] - x[1] * d, R[5] - x[2] * d]);
  return [...x, ...y, ...cross(x, y)];
}

// ─────────────── two views

/** The vector that a set of rows sends nearest to zero. */
function nullVector(rows) {
  const n = rows[0].length;
  const m = Array.from({ length: n }, () => new Array(n).fill(0));
  for (const r of rows) for (let i = 0; i < n; i++) if (r[i]) for (let j = i; j < n; j++) m[i][j] += r[i] * r[j];
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) m[i][j] = m[j][i];
  return eigenSymmetric(m).vectors[n - 1];
}
/** Moves points to a middle of zero and a mean distance of √2, which keeps the linear fits well conditioned. */
function condition(points) {
  const n = points.length;
  const mx = points.reduce((s, p) => s + p[0], 0) / n;
  const my = points.reduce((s, p) => s + p[1], 0) / n;
  const k = Math.SQRT2 / (points.reduce((s, p) => s + Math.hypot(p[0] - mx, p[1] - my), 0) / n || 1);
  return { points: points.map((p) => [(p[0] - mx) * k, (p[1] - my) * k]), T: [k, 0, -mx * k, 0, k, -my * k, 0, 0, 1], inverse: [1 / k, 0, mx, 0, 1 / k, my, 0, 0, 1] };
}

/** The homography taking points a to points b (at least 4), least squares. */
export function fitHomography(a, b) {
  if (a.length < 4) return null;
  const [p, q] = [condition(a), condition(b)];
  const rows = [];
  for (let i = 0; i < a.length; i++) {
    const [[x, y], [u, v]] = [p.points[i], q.points[i]];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, -u], [0, 0, 0, x, y, 1, -v * x, -v * y, -v]);
  }
  const H = mul3(mul3(q.inverse, nullVector(rows)), p.T);
  if (Math.abs(det3(H)) < 1e-14) return null;
  const k = Math.abs(H[8]) > 1e-12 ? 1 / H[8] : 1;
  return H.map((x) => x * k);
}
export const applyHomography = (H, [x, y]) => { const w = H[6] * x + H[7] * y + H[8]; return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w]; };
export const invertHomography = (m) => {
  const o = [m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4], m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5], m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
  const d = det3(m);
  return Math.abs(d) < 1e-30 ? null : o.map((x) => x / d);
};

/** The sizes of a matrix, largest first, and the directions it takes them from. */
function svdFrame(m) {
  const t = mul3(flip(m), m);
  const { values, vectors } = eigenSymmetric([[t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]]);
  return { s: values.map((x) => Math.sqrt(Math.max(0, x))), v: vectors };
}

function fitEssential(a, b) {
  const [p, q] = [condition(a), condition(b)];
  const e = nullVector(a.map((_, i) => { const [[x, y], [u, v]] = [p.points[i], q.points[i]]; return [u * x, u * y, u, v * x, v * y, v, x, y, 1]; }));
  const E = mul3(mul3(flip(q.T), e), p.T);
  // Its two sizes are made equal and its third zero, as a real pair of cameras has.
  const { s, v } = svdFrame(E);
  if (s[1] < 1e-12) return null;
  const [u1, u2] = [0, 1].map((k) => mulV(E, v[k]).map((x) => x / s[k]));
  return { E: [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => u1[r] * v[0][c] + u2[r] * v[1][c])), u1, u2, v };
}
function posesOfEssential({ u1, u2, v }) {
  const [u3, v3] = [cross(u1, u2), cross(v[0], v[1])];
  const out = [];
  for (const sign of [1, -1]) {
    // U W Vᵀ, with W a quarter turn either way.
    const R = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => sign * (u2[r] * v[0][c] - u1[r] * v[1][c]) + u3[r] * v3[c]));
    for (const side of [1, -1]) out.push({ R, t: u3.map((x) => x * side) });
  }
  return out;
}
/** The poses a homography between two views of a plane allows. */
function posesOfHomography(H, a, b) {
  const { s, v } = svdFrame(H);
  let m = H.map((x) => x / (s[1] || 1));
  if (a.reduce((sum, p, i) => sum + Math.sign(dot([...b[i], 1], mulV(m, [...p, 1]))), 0) < 0) m = m.map((x) => -x);
  const [s1, s3] = [(s[0] / s[1]) ** 2, (s[2] / s[1]) ** 2];
  if (s1 - s3 < 1e-8) return [];
  const [p, q] = [Math.sqrt(Math.max(0, 1 - s3) / (s1 - s3)), Math.sqrt(Math.max(0, s1 - 1) / (s1 - s3))];
  const out = [];
  for (const sign of [1, -1]) {
    const u = v[0].map((x, k) => x * p + sign * v[2][k] * q);
    const n = cross(v[1], u);
    const [hv, hu] = [mulV(m, v[1]), mulV(m, u)];
    const hn = cross(hv, hu);
    const R = tidy([0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => hv[r] * v[1][c] + hu[r] * u[c] + hn[r] * n[c])));
    const t = mulV(m.map((x, k) => x - R[k]), n);
    out.push({ R, t }, { R, t: t.map((x) => -x) });
  }
  return out;
}

/** The turn that best lays unit directions a on b (Horn). */
function fitRotation(a, b) {
  const m = new Array(9).fill(0);
  for (let i = 0; i < a.length; i++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] += a[i][r] * b[i][c];
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = m;
  const [w, x, y, z] = eigenSymmetric([[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz], [zx - xz, xy + yx, yy - xx - zz, yz + zy], [xy - yx, zx + xz, yz + zy, zz - xx - yy]]).vectors[0];
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y), 2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x), 2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}

// ─────────────── bundle adjustment

/** Solves A x = b for a symmetric positive A, of which the lower half is read and overwritten. */
function choleskySolve(A, n, b) {
  for (let i = 0; i < n; i++) {
    const ri = i * n;
    for (let j = 0; j <= i; j++) {
      const rj = j * n;
      let s = A[ri + j];
      for (let k = 0; k < j; k++) s -= A[ri + k] * A[rj + k];
      if (i === j) { if (!(s > 0)) return null; A[ri + i] = Math.sqrt(s); } else A[ri + j] = s / A[rj + j];
    }
  }
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= A[i * n + k] * x[k]; x[i] = s / A[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < n; k++) s -= A[k * n + i] * x[k]; x[i] = s / A[i * n + i]; }
  return x;
}
function invert6(A) {
  const L = new Float64Array(36);
  for (let i = 0; i < 6; i++) for (let j = 0; j <= i; j++) {
    let s = A[i * 6 + j];
    for (let k = 0; k < j; k++) s -= L[i * 6 + k] * L[j * 6 + k];
    if (i === j) { if (!(s > 0)) return null; L[i * 7] = Math.sqrt(s); } else L[i * 6 + j] = s / L[j * 7];
  }
  const out = new Float64Array(36);
  const y = new Float64Array(6);
  for (let c = 0; c < 6; c++) {
    for (let i = 0; i < 6; i++) { let s = i === c ? 1 : 0; for (let k = 0; k < i; k++) s -= L[i * 6 + k] * y[k]; y[i] = s / L[i * 7]; }
    for (let i = 5; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < 6; k++) s -= L[k * 6 + i] * out[k * 6 + c]; out[i * 6 + c] = s / L[i * 7]; }
  }
  return out;
}

/** One picture's view of one point: where in pixels, its slopes, its depth, and where it is turned to. Null behind the camera. */
function look(state, cam, intr, f, p, out) {
  const { X } = state;
  const r = state.R[f];
  const t = state.t[f];
  const [x, y, z] = [X[p * 3], X[p * 3 + 1], X[p * 3 + 2]];
  const rx = r[0] * x + r[1] * y + r[2] * z;
  const ry = r[3] * x + r[4] * y + r[5] * z;
  const rz = r[6] * x + r[7] * y + r[8] * z;
  const cz = rz + t[2];
  if (cz < 1e-6) return null;
  const nx = (rx + t[0]) / cz;
  const ny = (ry + t[1]) / cz;
  distortNormalized(cam, nx, ny, out);
  out[0] = out[0] * intr.f + intr.cx;
  out[1] = out[1] * intr.fy + intr.cy;
  out[2] = nx; out[3] = ny; out[4] = cz; out[5] = rx; out[6] = ry; out[7] = rz;
  return out;
}

const BEHIND = 400; // Pixels of error that a point behind its camera counts for.
/** The sum of squares, growing only linearly past `delta` pixels, so a few bad places do not rule. */
function costOf(problem, state, cam, observations, delta) {
  const intr = intrinsicsOf(cam, problem.width, problem.height);
  const out = new Float64Array(8);
  let sum = 0;
  for (const o of observations) {
    const d = look(state, cam, intr, o.f, o.p, out) ? Math.hypot(out[0] - o.x, out[1] - o.y) : BEHIND;
    sum += o.w * (d <= delta ? d * d : delta * (2 * d - delta));
  }
  return sum;
}

/**
 * Levenberg-Marquardt over the cameras, the points and the named numbers of the lens. Each camera is eliminated on its own, so a
 * long clip costs only its length; what is left is three numbers a point. `state` is changed in place. Returns the cost.
 */
function bundle(problem, state, observations, { refine = [], turnOnly = false, iterations = 20, delta = 1.5 } = {}) {
  const { width, height } = problem;
  const frames = [...new Set(observations.map((o) => o.f))];
  const points = [...new Set(observations.map((o) => o.p))];
  const frameAt = new Map(frames.map((f, i) => [f, i]));
  const pointAt = new Map(points.map((p, i) => [p, i]));
  const K = refine.length;
  const P3 = points.length * 3;
  const N = P3 + K;
  if (!points.length) return Infinity;
  const perFrame = frames.map(() => []);
  for (const o of observations) perFrame[frameAt.get(o.f)].push(o);
  const read = (cam) => refine.map((name) => (name === 'cx' ? cam.cx ?? width / 2 : name === 'cy' ? cam.cy ?? height / 2 : cam[name] ?? 0));
  const bump = { lens: 1e-4, cx: 1e-2, cy: 1e-2 };
  let lambda = 1e-3;
  let cost = costOf(problem, state, state.cam, observations, delta);
  const out = new Float64Array(8);
  const [d0, d1, d2] = [[0, 0], [0, 0], [0, 0]];
  const Jc = new Float64Array(12);
  const Jp = new Float64Array(6);
  const Jk = new Float64Array(2 * K);
  for (let iteration = 0; iteration < iterations; iteration++) {
    const { cam } = state;
    const intr = intrinsicsOf(cam, width, height);
    const values = read(cam);
    // The same lens with each refined number a little more: its derivative comes from the difference.
    const moved = refine.map((name, k) => { const e = bump[name] ?? 1e-6; const other = { ...cam, [name]: values[k] + e }; return { other, intr: intrinsicsOf(other, width, height), e }; });
    const H = new Float64Array(N * N);
    const g = new Float64Array(N);
    const blocks = [];
    for (let fi = 0; fi < frames.length; fi++) {
      const list = perFrame[fi];
      const lens = list.length * 3;
      const stride = lens + K;
      const V = new Float64Array(36);
      const gc = new Float64Array(6);
      const W = new Float64Array(6 * stride);
      const index = new Int32Array(stride);
      for (let k = 0; k < K; k++) index[lens + k] = P3 + k;
      const R = state.R[frames[fi]];
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        const base = pointAt.get(o.p) * 3;
        for (let c = 0; c < 3; c++) index[i * 3 + c] = base + c;
        if (!look(state, cam, intr, o.f, o.p, out)) continue;
        const [ex, ey] = [out[0] - o.x, out[1] - o.y];
        const d = Math.hypot(ex, ey);
        const w = o.w * (d <= delta ? 1 : delta / d);
        const [nx, ny, z, rx, ry, rz] = [out[2], out[3], out[4], out[5], out[6], out[7]];
        // The lens's own slope at this place, then the picture's by the place before the camera.
        const h = 1e-6;
        distortNormalized(cam, nx, ny, d0);
        distortNormalized(cam, nx + h, ny, d1);
        distortNormalized(cam, nx, ny + h, d2);
        for (let r = 0; r < 2; r++) {
          const scale = r ? intr.fy : intr.f;
          const [a, b] = [((d1[r] - d0[r]) / h) * scale, ((d2[r] - d0[r]) / h) * scale];
          const [p, q, s] = [a / z, b / z, -(a * nx + b * ny) / z];
          Jc[r * 6] = s * ry - q * rz;
          Jc[r * 6 + 1] = p * rz - s * rx;
          Jc[r * 6 + 2] = q * rx - p * ry;
          Jc[r * 6 + 3] = turnOnly ? 0 : p;
          Jc[r * 6 + 4] = turnOnly ? 0 : q;
          Jc[r * 6 + 5] = turnOnly ? 0 : s;
          for (let k = 0; k < 3; k++) Jp[r * 3 + k] = p * R[k] + q * R[3 + k] + s * R[6 + k];
        }
        for (let k = 0; k < K; k++) {
          const m = moved[k];
          distortNormalized(m.other, nx, ny, d1);
          Jk[k] = (d1[0] * m.intr.f + m.intr.cx - out[0]) / m.e;
          Jk[K + k] = (d1[1] * m.intr.fy + m.intr.cy - out[1]) / m.e;
        }
        for (let r = 0; r < 2; r++) {
          const error = r ? ey : ex;
          for (let n = 0; n < 6; n++) {
            const j = Jc[r * 6 + n] * w;
            if (!j) continue;
            gc[n] += j * error;
            for (let k = 0; k < 6; k++) V[n * 6 + k] += j * Jc[r * 6 + k];
            for (let k = 0; k < 3; k++) W[n * stride + i * 3 + k] += j * Jp[r * 3 + k];
            for (let k = 0; k < K; k++) W[n * stride + lens + k] += j * Jk[r * K + k];
          }
          for (let k = 0; k < 3; k++) {
            const j = Jp[r * 3 + k] * w;
            g[base + k] += j * error;
            for (let m = 0; m < 3; m++) H[(base + k) * N + base + m] += j * Jp[r * 3 + m];
            for (let m = 0; m < K; m++) H[(P3 + m) * N + base + k] += j * Jk[r * K + m];
          }
          for (let k = 0; k < K; k++) { const j = Jk[r * K + k] * w; g[P3 + k] += j * error; for (let m = 0; m <= k; m++) H[(P3 + k) * N + P3 + m] += j * Jk[r * K + m]; }
        }
      }
      blocks.push({ V, gc, W, stride, index });
    }
    let better = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      const S = H.slice();
      const rhs = new Float64Array(N);
      for (let i = 0; i < N; i++) { S[i * N + i] = H[i * N + i] * (1 + lambda) + 1e-12; rhs[i] = -g[i]; }
      const solved = [];
      for (const { V, gc, W, stride, index } of blocks) {
        const A = V.slice();
        for (let i = 0; i < 6; i++) A[i * 7] = V[i * 7] > 0 ? V[i * 7] * (1 + lambda) + 1e-12 : 1;
        const inverse = invert6(A);
        if (!inverse) break;
        // V⁻¹ W and V⁻¹ g, then what they take from the points' own equations.
        const VW = new Float64Array(6 * stride);
        const vg = new Float64Array(6);
        for (let i = 0; i < 6; i++) for (let k = 0; k < 6; k++) {
          const v = inverse[i * 6 + k];
          if (!v) continue;
          vg[i] += v * gc[k];
          for (let j = 0; j < stride; j++) VW[i * stride + j] += v * W[k * stride + j];
        }
        for (let a = 0; a < stride; a++) {
          const row = index[a];
          const [w0, w1, w2, w3, w4, w5] = [W[a], W[stride + a], W[2 * stride + a], W[3 * stride + a], W[4 * stride + a], W[5 * stride + a]];
          rhs[row] += w0 * vg[0] + w1 * vg[1] + w2 * vg[2] + w3 * vg[3] + w4 * vg[4] + w5 * vg[5];
          const to = row * N;
          for (let b = 0; b < stride; b++) {
            const col = index[b];
            if (col <= row) S[to + col] -= w0 * VW[b] + w1 * VW[stride + b] + w2 * VW[2 * stride + b] + w3 * VW[3 * stride + b] + w4 * VW[4 * stride + b] + w5 * VW[5 * stride + b];
          }
        }
        solved.push({ VW, vg });
      }
      const z = solved.length < blocks.length ? null : choleskySolve(S, N, rhs);
      if (z?.every(Number.isFinite)) {
        const next = { R: [...state.R], t: [...state.t], X: state.X.slice(), cam: { ...cam } };
        refine.forEach((name, k) => { next.cam[name] = values[k] + z[P3 + k]; });
        if (next.cam.lens > 0.5 && next.cam.lens < 5000) {
          points.forEach((p, i) => { for (let c = 0; c < 3; c++) next.X[p * 3 + c] += z[i * 3 + c]; });
          frames.forEach((f, i) => {
            const { VW, vg } = solved[i];
            const { stride, index } = blocks[i];
            const step = [0, 1, 2, 3, 4, 5].map((r) => { let s = -vg[r]; for (let j = 0; j < stride; j++) s -= VW[r * stride + j] * z[index[j]]; return s; });
            next.R[f] = tidy(mul3(expRotation(step[0], step[1], step[2]), state.R[f]));
            if (!turnOnly) next.t[f] = [state.t[f][0] + step[3], state.t[f][1] + step[4], state.t[f][2] + step[5]];
          });
          const trial = costOf(problem, next, next.cam, observations, delta);
          if (trial < cost) {
            better = (cost - trial) / cost > 1e-8;
            Object.assign(state, next);
            cost = trial;
            lambda = Math.max(1e-10, lambda * 0.2);
            break;
          }
        }
      }
      lambda *= 8;
      if (lambda > 1e10) break;
    }
    if (!better) break;
  }
  return cost;
}

// ─────────────── building up the scene

const emptyState = (problem, cam) => ({ R: new Array(problem.frames.length).fill(null), t: new Array(problem.frames.length).fill(null), X: new Float64Array(problem.count * 3), known: new Array(problem.count).fill(false), cam: { ...cam } });
const solvedObservations = (problem, state) => problem.observations.filter((o) => !o.out && state.R[o.f] && state.known[o.p]);
function undistorted(problem, cam, o) {
  const { f, fy, cx, cy } = intrinsicsOf(cam, problem.width, problem.height);
  return undistortNormalized(cam, (o.x - cx) / f, (o.y - cy) / fy);
}

/** A point from the frames that saw it: where their lines of sight pass nearest to each other. Null without enough spread. */
function triangulate(problem, state, p, minAngle) {
  const A = new Array(9).fill(0);
  const b = [0, 0, 0];
  const rays = [];
  for (const o of problem.byPoint[p]) {
    if (!state.R[o.f] || o.out) continue;
    const d = unit(mulV(flip(state.R[o.f]), [...undistorted(problem, state.cam, o), 1]));
    rays.push({ d, c: centre(state.R[o.f], state.t[o.f]) });
  }
  if (rays.length < 2) return null;
  let spread = 1;
  for (const r of rays) {
    spread = Math.min(spread, dot(rays[0].d, r.d));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const m = (i === j ? 1 : 0) - r.d[i] * r.d[j]; A[i * 3 + j] += m; b[i] += m * r.c[j]; }
  }
  if (Math.acos(Math.min(1, spread)) < minAngle) return null;
  const det = det3(A);
  if (Math.abs(det) < 1e-18) return null;
  const X = [0, 1, 2].map((k) => det3(A.map((x, i) => (i % 3 === k ? b[Math.floor(i / 3)] : x))) / det);
  const ahead = rays.reduce((s, r) => s + Number(dot(X.map((x, k) => x - r.c[k]), r.d) > 0), 0);
  return ahead >= rays.length * 0.6 ? X : null;
}
function addPoints(problem, state, minAngle) {
  let added = 0;
  for (let p = 0; p < problem.count; p++) {
    const X = state.known[p] ? null : triangulate(problem, state, p, minAngle);
    if (!X) continue;
    state.X.set(X, p * 3);
    state.known[p] = true;
    added++;
  }
  return added;
}

/** A pose straight from six or more points, when they are not all in a plane. */
function linearPose(problem, state, seen) {
  const at = seen.map((o) => [...state.X.subarray(o.p * 3, o.p * 3 + 3)]);
  const mid = [0, 1, 2].map((k) => at.reduce((s, x) => s + x[k], 0) / at.length);
  const size = at.reduce((s, x) => s + Math.hypot(x[0] - mid[0], x[1] - mid[1], x[2] - mid[2]), 0) / at.length || 1;
  const rows = [];
  seen.forEach((o, i) => {
    const [x, y, z] = at[i].map((v, k) => (v - mid[k]) / size);
    const [u, v] = undistorted(problem, state.cam, o);
    rows.push([x, y, z, 1, 0, 0, 0, 0, -u * x, -u * y, -u * z, -u], [0, 0, 0, 0, x, y, z, 1, -v * x, -v * y, -v * z, -v]);
  });
  let m = nullVector(rows);
  if (det3([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]) < 0) m = m.map((x) => -x);
  const M = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const scale = Math.cbrt(det3(M));
  const { s, v } = svdFrame(M);
  if (!(scale > 1e-9) || s[2] < 1e-9) return null;
  const u = v.map((from, k) => mulV(M, from).map((x) => x / s[k]));
  const R = tidy([0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => u[0][r] * v[0][c] + u[1][r] * v[1][c] + u[2][r] * v[2][c])));
  const back = mulV(R, mid);
  return { R, t: [m[3], m[7], m[11]].map((x, k) => (x / scale) * size - back[k]) };
}
/** Moves one camera until what it sees of the known points fits, the points held. */
function movePose(problem, state, f, seen, delta) {
  const { cam } = state;
  const intr = intrinsicsOf(cam, problem.width, problem.height);
  const [out, a, b] = [new Float64Array(8), new Float64Array(8), new Float64Array(8)];
  const J = new Float64Array(12);
  let lambda = 1e-3;
  let cost = costOf(problem, state, cam, seen, delta);
  for (let iteration = 0; iteration < 30; iteration++) {
    const V = new Float64Array(36);
    const g = new Float64Array(6);
    const [R, t] = [state.R[f], state.t[f]];
    const reach = Math.hypot(...t) || 1;
    const steps = [0, 1, 2, 3, 4, 5].map((k) => {
      const e = k < 3 ? 1e-6 : 1e-6 * reach;
      const at = (s) => { const x = [0, 0, 0, 0, 0, 0]; x[k] = s; return { R: mul3(expRotation(x[0], x[1], x[2]), R), t: [t[0] + x[3], t[1] + x[4], t[2] + x[5]] }; };
      return { e, up: at(e), down: at(-e) };
    });
    const put = (pose) => { state.R[f] = pose.R; state.t[f] = pose.t; };
    for (const o of seen) {
      put({ R, t });
      if (!look(state, cam, intr, f, o.p, out)) continue;
      const [ex, ey] = [out[0] - o.x, out[1] - o.y];
      const d = Math.hypot(ex, ey);
      const w = o.w * (d <= delta ? 1 : delta / d);
      J.fill(0);
      steps.forEach(({ e, up, down }, k) => {
        put(up);
        if (!look(state, cam, intr, f, o.p, a)) return;
        put(down);
        if (!look(state, cam, intr, f, o.p, b)) return;
        J[k] = (a[0] - b[0]) / (2 * e);
        J[6 + k] = (a[1] - b[1]) / (2 * e);
      });
      for (let i = 0; i < 6; i++) { g[i] += w * (J[i] * ex + J[6 + i] * ey); for (let k = 0; k < 6; k++) V[i * 6 + k] += w * (J[i] * J[k] + J[6 + i] * J[6 + k]); }
    }
    put({ R, t });
    let better = false;
    for (let attempt = 0; attempt < 8; attempt++) {
      const A = V.slice();
      for (let i = 0; i < 6; i++) A[i * 7] = V[i * 7] * (1 + lambda) + 1e-12;
      const inverse = invert6(A);
      if (inverse) {
        const step = [0, 1, 2, 3, 4, 5].map((i) => -[0, 1, 2, 3, 4, 5].reduce((s, k) => s + inverse[i * 6 + k] * g[k], 0));
        put({ R: tidy(mul3(expRotation(step[0], step[1], step[2]), R)), t: [t[0] + step[3], t[1] + step[4], t[2] + step[5]] });
        const trial = costOf(problem, state, cam, seen, delta);
        if (trial < cost) { better = (cost - trial) / cost > 1e-7; cost = trial; lambda = Math.max(1e-10, lambda * 0.2); break; }
        put({ R, t });
      }
      lambda *= 8;
    }
    if (!better) break;
  }
  return cost;
}
/** Places a camera by the points already known: moved from each likely start, the best fit wins. */
function resect(problem, state, f) {
  const seen = problem.byFrame[f].filter((o) => !o.out && state.known[o.p]);
  if (seen.length < 4) return false;
  const starts = state.R.map((r, i) => (r ? i : -1)).filter((i) => i >= 0).sort((a, b) => Math.abs(a - f) - Math.abs(b - f)).slice(0, 2).map((n) => ({ R: state.R[n], t: state.t[n] }));
  const linear = seen.length >= 6 ? linearPose(problem, state, seen) : null;
  if (linear) starts.push(linear);
  let best = null;
  for (const start of starts) {
    const local = { R: [], t: [], X: state.X, cam: state.cam };
    local.R[f] = start.R;
    local.t[f] = start.t;
    const cost = movePose(problem, local, f, seen, 4);
    if (!best || cost < best.cost) best = { cost, R: local.R[f], t: local.t[f] };
  }
  state.R[f] = best.R;
  state.t[f] = best.t;
  return true;
}

/** The places two frames have in common. */
function common(problem, a, b) {
  const at = new Map(problem.byFrame[b].filter((o) => !o.out).map((o) => [o.p, o]));
  return problem.byFrame[a].filter((o) => !o.out && at.has(o.p)).map((o) => [o, at.get(o.p)]);
}

/** The likely relative poses of two frames, best first, each with the points it gives. */
function relativePoses(problem, cam, a, b) {
  const pairs = common(problem, a, b);
  if (pairs.length < 6) return [];
  const p = pairs.map(([o]) => undistorted(problem, cam, o));
  const q = pairs.map(([, o]) => undistorted(problem, cam, o));
  const { f } = intrinsicsOf(cam, problem.width, problem.height);
  const limit = (3 / f) ** 2;
  const rand = random(a * 7919 + b * 104729 + pairs.length);
  const take = (list, at) => at.map((i) => list[i]);
  const sampson = ({ E }, i) => { const [x, y] = [[...p[i], 1], [...q[i], 1]]; const [l, m] = [mulV(E, x), mulV(flip(E), y)]; return dot(y, l) ** 2 / (l[0] ** 2 + l[1] ** 2 + m[0] ** 2 + m[1] ** 2 || 1); };
  const off = (H, i) => { const u = applyHomography(H, p[i]); return (u[0] - q[i][0]) ** 2 + (u[1] - q[i][1]) ** 2; };
  const search = (n, fit, measureOne, rounds) => {
    const score = (model) => p.reduce((s, _, i) => { const e = measureOne(model, i); return s + (Number.isFinite(e) ? Math.min(e, limit) : limit); }, 0);
    let best = null;
    const attempt = (at) => { const model = fit(take(p, at), take(q, at)); const s = model ? score(model) : Infinity; if (s < (best?.s ?? Infinity)) { best = { s, model }; return true; } return false; };
    for (let k = 0; k < rounds; k++) { const at = new Set(); while (at.size < Math.min(n, pairs.length)) at.add(Math.floor(rand() * pairs.length)); attempt([...at]); }
    // Again with every track that agrees.
    for (let k = 0; best && k < 3; k++) { const at = p.map((_, i) => i).filter((i) => measureOne(best.model, i) < limit); if (at.length < n || !attempt(at)) break; }
    return best?.model ?? null;
  };
  const poses = [];
  const E = pairs.length >= 8 ? search(8, fitEssential, sampson, 160) : null;
  if (E) poses.push(...posesOfEssential(E));
  const H = search(4, fitHomography, off, 80);
  if (H) poses.push(...posesOfHomography(H, p, q));
  // Each pose is judged by the points it gives: ahead of both cameras, and seen where the tracks are.
  return poses.map(({ R, t }) => {
    const size = Math.hypot(...t);
    if (size < 1e-9) return null;
    const state = emptyState(problem, cam);
    Object.assign(state.R, { [a]: I3, [b]: R });
    Object.assign(state.t, { [a]: [0, 0, 0], [b]: t.map((x) => x / size) });
    const known = addPoints(problem, state, 0);
    if (known < Math.max(5, pairs.length * 0.5)) return null;
    return { state, cost: bundle(problem, state, solvedObservations(problem, state), { iterations: 12, delta: 2 }) + (pairs.length - known) * 120 };
  }).filter(Boolean).sort((x, y) => x.cost - y.cost);
}

/** Adds frames one by one, the ones that see most known points first. */
function grow(problem, state, frames, { refine, every }) {
  const left = new Set(frames.filter((f) => !state.R[f]));
  let since = 0;
  while (left.size) {
    let next = null;
    for (const f of left) {
      const seen = problem.byFrame[f].reduce((s, o) => s + Number(!o.out && state.known[o.p]), 0);
      if (seen < 4) continue;
      const gap = state.R.reduce((least, r, i) => (r ? Math.min(least, Math.abs(i - f)) : least), Infinity);
      const score = Math.min(seen, 40) - gap * 0.25;
      if (!next || score > next.score) next = { f, score };
    }
    if (!next) break;
    left.delete(next.f);
    if (!resect(problem, state, next.f)) continue;
    addPoints(problem, state, 1.5 * DEGREE);
    if (++since >= every) { since = 0; bundle(problem, state, solvedObservations(problem, state), { refine, iterations: 6, delta: 2 }); }
  }
}
const spreadOver = (list, n) => (list.length <= n ? [...list] : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]));

/** Writes each observation's distance, in pixels, and gives the root mean square of those in use. */
function measure(problem, state) {
  const intr = intrinsicsOf(state.cam, problem.width, problem.height);
  const out = new Float64Array(8);
  let [sum, n] = [0, 0];
  for (const o of problem.observations) {
    if (!state.R[o.f] || !state.known[o.p]) { o.error = null; continue; }
    o.error = look(state, state.cam, intr, o.f, o.p, out) ? Math.hypot(out[0] - o.x, out[1] - o.y) : BEHIND;
    if (!o.out) { sum += o.error * o.error; n++; }
  }
  return Math.sqrt(sum / Math.max(1, n));
}
/** Sets aside places far off what the rest agree on, and takes back those that fit after all. Returns whether the choice changed. */
function setAside(problem, state) {
  measure(problem, state);
  const limit = Math.max(2, 5 * median(problem.observations.filter((o) => o.error != null && !o.out).map((o) => o.error)));
  let changed = false;
  for (const o of problem.observations) { const bad = o.error != null && o.error > limit; if (bad !== o.out) changed = true; o.out = bad; }
  return changed;
}

/** Pairs of frames to start from, most promising first: many tracks in both, and movement that turning alone does not explain. */
function choosePairs(problem, cam) {
  const { f } = intrinsicsOf(cam, problem.width, problem.height);
  const list = spreadOver(problem.byFrame.map((_, i) => i).filter((i) => problem.byFrame[i].length >= 8), 14);
  const out = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const pairs = common(problem, list[i], list[j]);
    if (pairs.length < 8) continue;
    const p = pairs.map(([o]) => undistorted(problem, cam, o));
    const q = pairs.map(([, o]) => undistorted(problem, cam, o));
    const rays = (x) => x.map(([u, v]) => unit([u, v, 1]));
    const off = (H) => (H ? median(p.map((x, k) => { const u = applyHomography(H, x); return Math.hypot(u[0] - q[k][0], u[1] - q[k][1]) * f; })) : 0);
    const [turned, flat] = [off(fitRotation(rays(p), rays(q))), off(fitHomography(p, q))];
    out.push({ a: list[i], b: list[j], flat, turned, score: Math.sqrt(pairs.length) * (Math.min(flat, 15) + 0.25 * Math.min(turned, 60)) });
  }
  return out.sort((x, y) => y.score - x.score);
}

/** Starting lenses to try, as shares of the one given, when the focal length is asked for. */
const LENSES = [1, 0.72, 1.4, 0.5, 2];
const STILL = 'The camera hardly moved from its place: use the Tripod solve';

function solveMoving(problem, cam, names, given) {
  if (given?.some((f) => f == null)) throw new Error('A chosen keyframe has no tracks');
  const chosen = given ? [{ a: Math.min(...given), b: Math.max(...given) }] : choosePairs(problem, cam);
  if (!chosen.length) throw new Error('No two frames share 8 tracks: make longer tracks, or more of them');
  if (!given && chosen.every((c) => c.turned < 0.7 && c.flat < 0.7)) throw new Error(STILL);
  const usable = problem.byFrame.map((_, i) => i).filter((i) => problem.byFrame[i].length >= 4);
  const focal = names.filter((n) => n === 'lens');
  let best = null;
  search: for (const { a, b } of chosen.slice(0, 4)) {
    const sample = [...new Set([a, b, ...spreadOver(usable, 8)])];
    const all = problem.observations.filter((o) => sample.includes(o.f));
    for (const k of focal.length ? LENSES : [1]) {
      for (const { state } of relativePoses(problem, { ...cam, lens: cam.lens * k }, a, b).slice(0, 3)) {
        grow(problem, state, sample, { refine: focal, every: 1 });
        if (state.R.filter(Boolean).length < Math.min(3, sample.length)) continue;
        bundle(problem, state, solvedObservations(problem, state), { refine: names, iterations: 30, delta: 2 });
        measure(problem, state);
        // Judged by every place of the sampled frames: what could not be placed counts as badly placed.
        const error = median(all.map((o) => o.error ?? 12));
        if (!best || error < best.error) best = { state, error, pair: [a, b] };
      }
      if (best?.error < 1) break search;
    }
  }
  if (!best) throw new Error('These tracks do not fit one rigid scene: check for tracks on moving things');
  const { state } = best;
  // Places that are plainly wrong must not pull the rest of the frames.
  setAside(problem, state);
  grow(problem, state, usable, { refine: focal, every: Math.max(6, Math.ceil(usable.length / 8)) });
  addPoints(problem, state, 0.3 * DEGREE);
  for (let round = 0; round < 4; round++) {
    bundle(problem, state, solvedObservations(problem, state), { refine: names, iterations: round ? 15 : 25, delta: 1 });
    const changed = setAside(problem, state);
    if (!addPoints(problem, state, 0.3 * DEGREE) && !changed) break;
  }
  bundle(problem, state, solvedObservations(problem, state), { refine: names, iterations: 15, delta: 1.5 });
  // A camera that only turned gives points at no certain distance.
  const angles = [];
  for (let p = 0; p < problem.count; p++) {
    if (!state.known[p]) continue;
    const rays = problem.byPoint[p].filter((o) => state.R[o.f]).map((o) => { const c = centre(state.R[o.f], state.t[o.f]); return unit([0, 1, 2].map((k) => state.X[p * 3 + k] - c[k])); });
    angles.push(Math.acos(Math.min(1, ...rays.map((r) => dot(r, rays[0])))));
  }
  if (median(angles) < 0.4 * DEGREE) throw new Error(STILL);
  return { state, pair: best.pair };
}

/** A camera on a tripod: every frame is a turn, and a track is only a direction. */
function solveTurning(problem, cam, names) {
  const order = problem.byFrame.map((_, i) => i);
  const first = order.reduce((b, i) => (problem.byFrame[i].length > problem.byFrame[b].length ? i : b), 0);
  order.sort((a, b) => Math.abs(a - first) - Math.abs(b - first));
  const direction = (state, p) => unit([...state.X.subarray(p * 3, p * 3 + 3)]);
  let best = null;
  for (const k of names.includes('lens') ? LENSES : [1]) {
    const state = emptyState(problem, { ...cam, lens: cam.lens * k });
    const ray = (o) => unit([...undistorted(problem, state.cam, o), 1]);
    for (const f of order) {
      let seen = problem.byFrame[f].filter((o) => state.known[o.p]);
      if (f !== first && seen.length < 2) continue;
      let R = I3;
      for (let i = 0; i < 4 && f !== first; i++) {
        R = fitRotation(seen.map((o) => direction(state, o.p)), seen.map(ray));
        const off = seen.map((o) => Math.acos(Math.min(1, dot(mulV(R, direction(state, o.p)), ray(o)))));
        const limit = Math.max(1e-3, 3 * median(off));
        const kept = seen.filter((_, n) => off[n] <= limit);
        if (kept.length < 2 || kept.length === seen.length) break;
        seen = kept;
      }
      state.R[f] = R;
      state.t[f] = [0, 0, 0];
      for (const o of problem.byFrame[f]) if (!state.known[o.p]) { state.X.set(mulV(flip(R), ray(o)).map((x) => x * 10), o.p * 3); state.known[o.p] = true; }
    }
    const cost = bundle(problem, state, solvedObservations(problem, state), { refine: names, turnOnly: true, iterations: 25, delta: 1.5 });
    if (!best || cost < best.cost) best = { cost, state };
    if (measure(problem, state) < 0.7) break;
  }
  const { state } = best;
  for (let round = 0; round < 4 && setAside(problem, state); round++) bundle(problem, state, solvedObservations(problem, state), { refine: names, turnOnly: true, iterations: 20, delta: 1.5 });
  for (let p = 0; p < problem.count; p++) if (state.known[p]) state.X.set(direction(state, p).map((x) => x * 10), p * 3);
  return { state, pair: null };
}

const REFINE = { focal: ['lens'], principal: ['cx', 'cy'], k1: ['k1'], k2: ['k2'], k3: ['k3'], k4: ['k4'], tangential: ['p1', 'p2'] };

/**
 * Solves the camera. `tracks`: [{ points: { frame: [x, y] }, off?: { frame: true }, weight? }]; `width` and `height` of the clip;
 * `camera`: its lens (see lensdist.js); `refine`: which of focal, principal, k1…k4, tangential may change; `keyframes`: the two
 * frames to start from, or null to choose them; `tripod`: the camera only turns.
 * Returns { kind, error, frames, camera: [{ frame, location, quaternion }], points: [[x, y, z] | null], trackErrors, frameErrors,
 * outliers, keyframes, lens: the clip camera as solved }. `error` is over the places kept; a track's own error is over all of its.
 */
export function solvePerspective(tracks, { width, height, camera = null, refine = {}, keyframes = null, tripod = false, start = null, end = null } = {}) {
  const cam = clipCamera({ camera });
  const terms = DISTORTION_TERMS[cam.model] ?? [];
  const names = Object.keys(REFINE).filter((key) => refine[key]).flatMap((key) => REFINE[key]).filter((n) => ['lens', 'cx', 'cy'].includes(n) || terms.includes(n));
  if (tripod && tracks.length < 2) throw new Error('A tripod solve needs at least 2 tracks');
  if (!tripod && tracks.length < 8) throw new Error('A perspective solve needs at least 8 tracks');
  const inRange = (t, f) => !t.off?.[f] && (t.weight ?? 1) > 0 && (start == null || f >= start) && (end == null || f <= end);
  const frames = [...new Set(tracks.flatMap((t) => Object.keys(t.points).map(Number).filter((f) => inRange(t, f))))].sort((a, b) => a - b);
  if (frames.length < 2) throw new Error('Solving needs at least 2 frames with tracks');
  const at = new Map(frames.map((f, i) => [f, i]));
  const problem = { width, height, frames, count: tracks.length, observations: [], byFrame: frames.map(() => []), byPoint: tracks.map(() => []) };
  tracks.forEach((t, p) => {
    for (const f of Object.keys(t.points).map(Number)) {
      if (!inRange(t, f)) continue;
      const o = { f: at.get(f), p, x: t.points[f][0], y: t.points[f][1], w: t.weight ?? 1, out: false, error: null };
      problem.observations.push(o);
      problem.byFrame[o.f].push(o);
      problem.byPoint[p].push(o);
    }
  });
  const { state, pair } = tripod ? solveTurning(problem, cam, names) : solveMoving(problem, cam, names, keyframes?.map((f) => at.get(f)));
  return describe(problem, state, { tripod, keyframes: pair?.map((i) => frames[i]) ?? null });
}

/** The result in the program's axes: the first camera at the origin looking along +Y, the points about 8 away. */
function describe(problem, state, { tripod, keyframes }) {
  const solved = problem.frames.map((_, i) => i).filter((i) => state.R[i]);
  const error = measure(problem, state);
  const R0 = state.R[solved[0]];
  const c0 = centre(R0, state.t[solved[0]]);
  const at = (p) => [...state.X.subarray(p * 3, p * 3 + 3)];
  const scale = 8 / (median(state.known.map((known, p) => (known ? Math.hypot(...at(p).map((x, k) => x - c0[k])) : null)).filter((x) => x != null)) || 1);
  const turn = (v) => [v[0], v[2], -v[1]];
  const place = (x) => turn(mulV(R0, x.map((v, k) => (v - c0[k]) * scale)));
  const camera = solved.map((i) => {
    const Rt = mul3(R0, flip(state.R[i]));
    const [x, y, z] = [0, 1, 2].map((c) => turn([Rt[c], Rt[3 + c], Rt[6 + c]]));
    const m = new Matrix4().set(x[0], -y[0], -z[0], 0, x[1], -y[1], -z[1], 0, x[2], -y[2], -z[2], 0, 0, 0, 0, 1);
    return { frame: problem.frames[i], location: tripod ? [0, 0, 0] : place(centre(state.R[i], state.t[i])), quaternion: new Quaternion().setFromRotationMatrix(m).toArray() };
  });
  // The same turn is two quaternions: neighbours take the nearer one, so blending between them goes the short way.
  for (let i = 1; i < camera.length; i++) if (camera[i].quaternion.reduce((s, x, k) => s + x * camera[i - 1].quaternion[k], 0) < 0) camera[i].quaternion = camera[i].quaternion.map((x) => -x);
  const rms = (list) => { const used = list.filter((o) => o.error != null); return used.length ? Math.sqrt(used.reduce((s, o) => s + o.error * o.error, 0) / used.length) : null; };
  return {
    kind: tripod ? 'TRIPOD' : 'PERSPECTIVE', error, frames: camera.map((c) => c.frame), camera, keyframes, lens: { ...state.cam },
    points: state.known.map((known, p) => (known ? place(at(p)) : null)),
    trackErrors: problem.byPoint.map(rms),
    frameErrors: Object.fromEntries(solved.map((i) => [problem.frames[i], rms(problem.byFrame[i].filter((o) => !o.out))])),
    outliers: problem.observations.filter((o) => o.out).length,
  };
}
