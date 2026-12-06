// Placements: where an object sits — a rotation (axis and angle in degrees, about the origin) followed by a
// move to `base`. Stored as { base: [x, y, z], axis: [x, y, z], angle }. Matrices are row-major 4×4 arrays
// (m[r * 4 + c]); a point p maps to R·p + base.

export const IDENTITY = Object.freeze({ base: [0, 0, 0], axis: [0, 0, 1], angle: 0 });
const D = Math.PI / 180;

export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vscale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
export const vnorm = (a) => { const l = vlen(a); return l > 1e-15 ? vscale(a, 1 / l) : [0, 0, 1]; };

/** A placement with every part present and numbers in range (files and the property editor give odd values). */
export function normalizePlacement(p) {
  const base = Array.isArray(p?.base) ? p.base.slice(0, 3).map((v) => Number(v) || 0) : [0, 0, 0];
  while (base.length < 3) base.push(0);
  let axis = Array.isArray(p?.axis) ? p.axis.slice(0, 3).map((v) => Number(v) || 0) : [0, 0, 1];
  while (axis.length < 3) axis.push(0);
  if (vlen(axis) < 1e-12) axis = [0, 0, 1];
  axis = vnorm(axis);
  const angle = Number(p?.angle) || 0;
  return { base, axis, angle };
}

export const isIdentity = (p) => !p || (vlen(p.base ?? [0, 0, 0]) < 1e-12 && Math.abs(p.angle ?? 0) < 1e-12);

/** The 3×3 rotation (row-major) of an axis and angle (degrees). */
export function rotationMatrix(axis, angle) {
  const [x, y, z] = vnorm(axis);
  const a = angle * D; const c = Math.cos(a); const s = Math.sin(a); const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

/** Axis and angle (degrees) of a rotation matrix. */
export function axisAngleOf(m) {
  const tr = m[0] + m[4] + m[8];
  const cos = Math.max(-1, Math.min(1, (tr - 1) / 2));
  const angle = Math.acos(cos);
  if (angle < 1e-9) return { axis: [0, 0, 1], angle: 0 };
  if (Math.PI - angle < 1e-6) {
    // 180°: the axis from the diagonal.
    const xx = Math.sqrt(Math.max(0, (m[0] + 1) / 2)); const yy = Math.sqrt(Math.max(0, (m[4] + 1) / 2)); const zz = Math.sqrt(Math.max(0, (m[8] + 1) / 2));
    let axis;
    if (xx >= yy && xx >= zz) axis = [xx, m[1] / (2 * xx), m[2] / (2 * xx)];
    else if (yy >= zz) axis = [m[1] / (2 * yy), yy, m[5] / (2 * yy)];
    else axis = [m[2] / (2 * zz), m[5] / (2 * zz), zz];
    return { axis: vnorm(axis), angle: 180 };
  }
  const axis = vnorm([m[7] - m[5], m[2] - m[6], m[3] - m[1]]);
  return { axis, angle: angle / D };
}

/** 4×4 matrix of a placement. */
export function placementMatrix(p) {
  const { base, axis, angle } = normalizePlacement(p);
  const r = rotationMatrix(axis, angle);
  return [r[0], r[1], r[2], base[0], r[3], r[4], r[5], base[1], r[6], r[7], r[8], base[2], 0, 0, 0, 1];
}

/** The placement of a 4×4 matrix (rotation and translation only). */
export function matrixPlacement(m) {
  const r = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const { axis, angle } = axisAngleOf(r);
  return normalizePlacement({ base: [m[3], m[7], m[11]], axis, angle });
}

export function multiply(a, b) {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { let s = 0; for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c]; out[r * 4 + c] = s; }
  return out;
}

/** a ∘ b: first b, then a (a placement of something placed by b inside a). */
export const compose = (a, b) => matrixPlacement(multiply(placementMatrix(a), placementMatrix(b)));

/** The inverse placement. */
export function inverse(p) {
  const m = placementMatrix(p);
  const rt = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]];
  const t = [m[3], m[7], m[11]];
  const nt = [-(rt[0] * t[0] + rt[1] * t[1] + rt[2] * t[2]), -(rt[3] * t[0] + rt[4] * t[1] + rt[5] * t[2]), -(rt[6] * t[0] + rt[7] * t[1] + rt[8] * t[2])];
  return matrixPlacement([rt[0], rt[1], rt[2], nt[0], rt[3], rt[4], rt[5], nt[1], rt[6], rt[7], rt[8], nt[2], 0, 0, 0, 1]);
}

export function applyPoint(p, point) {
  const m = placementMatrix(p);
  return [m[0] * point[0] + m[1] * point[1] + m[2] * point[2] + m[3], m[4] * point[0] + m[5] * point[1] + m[6] * point[2] + m[7], m[8] * point[0] + m[9] * point[1] + m[10] * point[2] + m[11]];
}

export function applyVector(p, v) {
  const m = placementMatrix(p);
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]];
}

/** Yaw (about Z), pitch (about Y), roll (about X) in degrees → placement rotation (applied roll, pitch, yaw). */
export function fromEuler(yaw, pitch, roll, base = [0, 0, 0]) {
  const rz = rotationMatrix([0, 0, 1], yaw); const ry = rotationMatrix([0, 1, 0], pitch); const rx = rotationMatrix([1, 0, 0], roll);
  const mul3 = (a, b) => { const o = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]); return o; };
  const r = mul3(rz, mul3(ry, rx));
  const { axis, angle } = axisAngleOf(r);
  return normalizePlacement({ base, axis, angle });
}

/** The yaw, pitch, roll (degrees) of a placement's rotation. */
export function toEuler(p) {
  const { axis, angle } = normalizePlacement(p);
  const r = rotationMatrix(axis, angle);
  const pitch = Math.asin(Math.max(-1, Math.min(1, -r[6]))) / D;
  let yaw; let roll;
  if (Math.abs(r[6]) < 0.999999) { yaw = Math.atan2(r[3], r[0]) / D; roll = Math.atan2(r[7], r[8]) / D; }
  else { yaw = Math.atan2(-r[1], r[4]) / D; roll = 0; }
  return { yaw, pitch, roll };
}

/** A placement whose local Z is `normal` and local X is `xDir` (a sketch or a work plane), at origin. */
export function placementFromFrame({ origin = [0, 0, 0], xDir = [1, 0, 0], normal = [0, 0, 1] }) {
  const z = vnorm(normal);
  let x = vsub(xDir, vscale(z, vdot(xDir, z)));
  if (vlen(x) < 1e-9) x = Math.abs(z[0]) < 0.9 ? vnorm(vcross([0, 1, 0], z)) : vnorm(vcross(z, [0, 0, 1]));
  x = vnorm(x);
  const y = vcross(z, x);
  // Columns are the local axes.
  const m = [x[0], y[0], z[0], origin[0], x[1], y[1], z[1], origin[1], x[2], y[2], z[2], origin[2], 0, 0, 0, 1];
  return matrixPlacement(m);
}

/** The frame { origin, xDir, yDir, normal } of a placement (the local axes in world coordinates). */
export function frameOf(p) {
  const m = placementMatrix(p);
  return { origin: [m[3], m[7], m[11]], xDir: [m[0], m[4], m[8]], yDir: [m[1], m[5], m[9]], normal: [m[2], m[6], m[10]] };
}

/** Moves a replicad shape by a placement (rotation about the origin, then translation). The input is consumed. */
export function placeShape(shape, p) {
  if (isIdentity(p)) return shape;
  const { base, axis, angle } = normalizePlacement(p);
  let s = shape;
  if (Math.abs(angle) > 1e-12) s = s.rotate(angle, [0, 0, 0], axis);
  if (vlen(base) > 1e-12) s = s.translate(base);
  return s;
}
