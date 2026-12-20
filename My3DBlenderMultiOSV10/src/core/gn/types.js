// What flows between geometry nodes: the types, how each is stored in a column of numbers, how one turns into another,
// and the arithmetic of rotations ([w, x, y, z]) and matrices (16 numbers, column after column).

export const FIELD_TYPES = ['VALUE', 'INT', 'BOOLEAN', 'VECTOR', 'COLOR', 'ROTATION', 'MATRIX'];
export const WIDTH = { VALUE: 1, INT: 1, BOOLEAN: 1, VECTOR: 3, COLOR: 4, ROTATION: 4, MATRIX: 16 };
export const isFieldType = (type) => WIDTH[type] !== undefined;
export const DOMAINS = ['POINT', 'EDGE', 'FACE', 'CORNER', 'CURVE', 'INSTANCE', 'LAYER'];

/** Names of attribute types, as settings and files spell them, and the socket type each is worked with. */
export const DATA_TYPES = { FLOAT: 'VALUE', INT: 'INT', FLOAT_VECTOR: 'VECTOR', FLOAT_COLOR: 'COLOR', BYTE_COLOR: 'COLOR', STRING: 'STRING', BOOLEAN: 'BOOLEAN', FLOAT2: 'VECTOR', INT8: 'INT', INT16_2D: 'VECTOR', INT32_2D: 'VECTOR', QUATERNION: 'ROTATION', FLOAT4X4: 'MATRIX', TRANSFORM: 'MATRIX' };
export const SOCKET_TYPES = { FLOAT: 'VALUE', RGBA: 'COLOR' };
export const STORED_AS = { VALUE: 'FLOAT', INT: 'INT', BOOLEAN: 'BOOLEAN', VECTOR: 'FLOAT_VECTOR', COLOR: 'FLOAT_COLOR', ROTATION: 'QUATERNION', MATRIX: 'FLOAT4X4' };

export const column = (type, n) => (type === 'INT' ? new Int32Array(n) : type === 'BOOLEAN' ? new Uint8Array(n) : new Float64Array(n * WIDTH[type]));
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const ZERO = { VALUE: 0, INT: 0, BOOLEAN: 0, VECTOR: [0, 0, 0], COLOR: [0, 0, 0, 0], ROTATION: [1, 0, 0, 0], MATRIX: IDENTITY, STRING: '', MENU: '' };
/** The value an unset thing of this type has. */
export const zeroOf = (type) => (Array.isArray(ZERO[type]) ? [...ZERO[type]] : ZERO[type] ?? null);

/** A column holding one value n times. */
export function filled(type, value, n) {
  const out = column(type, n);
  const w = WIDTH[type];
  if (w === 1) { if (value) out.fill(value); return out; }
  for (let i = 0; i < n; i++) for (let k = 0; k < w; k++) out[i * w + k] = value[k];
  return out;
}
export const readAt = (data, w, i) => { if (w === 1) return data[i]; const out = new Array(w); for (let k = 0; k < w; k++) out[k] = data[i * w + k]; return out; };
/** Values by old index; below zero: the type's own nothing. */
export function gather(data, w, map, type = null) {
  const out = new data.constructor(map.length * w);
  const none = type === 'ROTATION' || type === 'MATRIX' ? zeroOf(type) : null;
  for (let i = 0; i < map.length; i++) {
    const j = map[i];
    if (j < 0) { if (none) for (let k = 0; k < w; k++) out[i * w + k] = none[k]; continue; }
    for (let k = 0; k < w; k++) out[i * w + k] = data[j * w + k];
  }
  return out;
}

// ─────────────── vectors
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a) => { const l = len(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
export const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

// ─────────────── rotations
export const quatUnit = (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]); return l > 0 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [1, 0, 0, 0]; };
export const quatMul = (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] + a[2] * b[0] + a[3] * b[1] - a[1] * b[3], a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1]];
export const quatInv = (q) => [q[0], -q[1], -q[2], -q[3]];
export function quatTurn(q, v) {
  const u = [q[1], q[2], q[3]];
  const t = scale(cross(u, v), 2);
  return add(add(v, scale(t, q[0])), cross(u, t));
}
export function quatOfEuler([x, y, z]) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x / 2), Math.sin(x / 2), Math.cos(y / 2), Math.sin(y / 2), Math.cos(z / 2), Math.sin(z / 2)];
  return [cx * cy * cz + sx * sy * sz, sx * cy * cz - cx * sy * sz, cx * sy * cz + sx * cy * sz, cx * cy * sz - sx * sy * cz];
}
export const quatOfAxis = (axis, angle) => { const a = unit(axis); if (!len(a)) return [1, 0, 0, 0]; const s = Math.sin(angle / 2); return [Math.cos(angle / 2), a[0] * s, a[1] * s, a[2] * s]; };
/** The three columns of a rotation. */
export function mat3OfQuat(q) {
  // The order of the sums decides the last bit, which Hash Value sees.
  const [w, x, y, z] = [q[0] * Math.SQRT2, q[1] * Math.SQRT2, q[2] * Math.SQRT2, q[3] * Math.SQRT2];
  return [1 - y * y - z * z, w * z + x * y, x * z - w * y, x * y - w * z, 1 - x * x - z * z, w * x + y * z, w * y + x * z, y * z - w * x, 1 - x * x - y * y];
}
export function quatOfMat3(m) {
  // Whichever of the four numbers is surely not small is worked out first.
  let q;
  if (m[8] < 0) {
    if (m[0] > m[4]) { const s = 2 * Math.sqrt(1 + m[0] - m[4] - m[8]); q = [(m[5] - m[7]) / s, s / 4, (m[3] + m[1]) / s, (m[6] + m[2]) / s]; }
    else { const s = 2 * Math.sqrt(1 + m[4] - m[0] - m[8]); q = [(m[6] - m[2]) / s, (m[3] + m[1]) / s, s / 4, (m[7] + m[5]) / s]; }
  } else if (m[0] < -m[4]) { const s = 2 * Math.sqrt(1 + m[8] - m[0] - m[4]); q = [(m[1] - m[3]) / s, (m[6] + m[2]) / s, (m[7] + m[5]) / s, s / 4]; }
  else { const s = 2 * Math.sqrt(1 + m[0] + m[4] + m[8]); q = [s / 4, (m[5] - m[7]) / s, (m[6] - m[2]) / s, (m[1] - m[3]) / s]; }
  if (q[0] < 0) q = q.map((x) => -x);
  return quatUnit(q);
}
/** Of the two ways to write a rotation as turns around X, Y, Z, the one that turns less. */
export function eulerOfMat3(m) {
  const cy = Math.hypot(m[0], m[1]);
  if (cy <= 16 * 1.1920929e-7) return [Math.atan2(-m[7], m[4]), Math.atan2(-m[2], cy), 0];
  const a = [Math.atan2(m[5], m[8]), Math.atan2(-m[2], cy), Math.atan2(m[1], m[0])];
  const b = [Math.atan2(-m[5], -m[8]), Math.atan2(-m[2], -cy), Math.atan2(-m[1], -m[0])];
  const sum = (e) => Math.abs(e[0]) + Math.abs(e[1]) + Math.abs(e[2]);
  return sum(a) > sum(b) ? b : a;
}
export const eulerOfQuat = (q) => eulerOfMat3(mat3OfQuat(quatUnit(q)));
export function axisAngleOfQuat(q) {
  const u = quatUnit(q);
  const s = Math.hypot(u[1], u[2], u[3]);
  if (s < 1e-7) return [[0, 1, 0], 0];
  const angle = 2 * Math.atan2(s, u[0]);
  return [[u[1] / s, u[2] / s, u[3] / s], angle];
}
export function quatMix(a, b, t) {
  let cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = cos < 0 ? -1 : 1;
  cos = Math.abs(cos);
  let [wa, wb] = [1 - t, t];
  if (1 - cos > 1e-4) { const o = Math.acos(Math.min(1, cos)); const k = Math.sin(o); wa = Math.sin((1 - t) * o) / k; wb = Math.sin(t * o) / k; }
  wa *= s;
  return [wa * a[0] + wb * b[0], wa * a[1] + wb * b[1], wa * a[2] + wb * b[2], wa * a[3] + wb * b[3]];
}

// ─────────────── matrices
export function matMul(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}
export const matPoint = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
export const matDir = (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2], m[1] * p[0] + m[5] * p[1] + m[9] * p[2], m[2] * p[0] + m[6] * p[1] + m[10] * p[2]];
export const matOf = (t, q, s) => { const r = mat3OfQuat(q); return [r[0] * s[0], r[1] * s[0], r[2] * s[0], 0, r[3] * s[1], r[4] * s[1], r[5] * s[1], 0, r[6] * s[2], r[7] * s[2], r[8] * s[2], 0, t[0], t[1], t[2], 1]; };
export const matMove = (t) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];
export const matScale = (s) => [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1];
export const matFlip = (m) => [m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14], m[3], m[7], m[11], m[15]];
export const det3 = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
export function matDet(m) {
  const s = [m[0] * m[5] - m[4] * m[1], m[0] * m[6] - m[4] * m[2], m[0] * m[7] - m[4] * m[3], m[1] * m[6] - m[5] * m[2], m[1] * m[7] - m[5] * m[3], m[2] * m[7] - m[6] * m[3]];
  const c = [m[10] * m[15] - m[14] * m[11], m[9] * m[15] - m[13] * m[11], m[9] * m[14] - m[13] * m[10], m[8] * m[15] - m[12] * m[11], m[8] * m[14] - m[12] * m[10], m[8] * m[13] - m[12] * m[9]];
  return s[0] * c[0] - s[1] * c[1] + s[2] * c[2] + s[3] * c[3] - s[4] * c[4] + s[5] * c[5];
}
/** The matrix that undoes `m`, or null. */
export function matInv(m) {
  const a = Array.from({ length: 4 }, (_, r) => [m[r], m[4 + r], m[8 + r], m[12 + r], r === 0 ? 1 : 0, r === 1 ? 1 : 0, r === 2 ? 1 : 0, r === 3 ? 1 : 0]);
  for (let c = 0; c < 4; c++) {
    let best = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[best][c])) best = r;
    if (Math.abs(a[best][c]) < 1e-14) return null;
    [a[c], a[best]] = [a[best], a[c]];
    const d = a[c][c];
    for (let k = 0; k < 8; k++) a[c][k] /= d;
    for (let r = 0; r < 4; r++) if (r !== c && a[r][c]) { const f = a[r][c]; for (let k = 0; k < 8; k++) a[r][k] -= f * a[c][k]; }
  }
  const out = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r][4 + c];
  return out;
}
/** Place, rotation and size of a matrix. A mirrored one gets its sizes negative. */
export function matParts(m) {
  const cols = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
  let s = cols.map(len);
  let r = cols.map((c, i) => (s[i] > 1e-30 ? scale(c, 1 / s[i]) : [i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0]));
  if (det3(m) < 0) { s = s.map((x) => -x); r = r.map((c) => scale(c, -1)); }
  return { t: [m[12], m[13], m[14]], q: quatOfMat3([...r[0], ...r[1], ...r[2]]), s };
}
/** A transform mixed half way through its parts. */
export const isIdentity = (m) => m.every((x, i) => Math.abs(x - IDENTITY[i]) < 1e-12);

// ─────────────── colours kept in bytes
export const toByte = (x) => { const c = Math.max(0, Math.min(1, x)); return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255); };
export const fromByte = (b) => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

// ─────────────── one type to another
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const I32 = (x) => (Number.isFinite(x) ? (x >= 2147483647 ? 2147483647 : x <= -2147483648 ? -2147483648 : Math.trunc(x)) : 0);
const CONVERT = {
  VALUE: { INT: I32, BOOLEAN: (x) => (x > 0 ? 1 : 0), VECTOR: (x) => [x, x, x], COLOR: (x) => [x, x, x, 1] },
  INT: { VALUE: (x) => x, BOOLEAN: (x) => (x > 0 ? 1 : 0), VECTOR: (x) => [x, x, x], COLOR: (x) => [x, x, x, 1] },
  BOOLEAN: { VALUE: (x) => (x ? 1 : 0), INT: (x) => (x ? 1 : 0), VECTOR: (x) => (x ? [1, 1, 1] : [0, 0, 0]), COLOR: (x) => (x ? [1, 1, 1, 1] : [0, 0, 0, 1]) },
  VECTOR: { VALUE: (v) => (v[0] + v[1] + v[2]) / 3, INT: (v) => I32((v[0] + v[1] + v[2]) / 3), BOOLEAN: (v) => (v[0] || v[1] || v[2] ? 1 : 0), COLOR: (v) => [v[0], v[1], v[2], 1], ROTATION: quatOfEuler },
  COLOR: { VALUE: lum, INT: (c) => I32(lum(c)), BOOLEAN: (c) => (lum(c) > 0 ? 1 : 0), VECTOR: (c) => [c[0], c[1], c[2]] },
  ROTATION: { VECTOR: eulerOfQuat, MATRIX: (q) => matOf([0, 0, 0], q, [1, 1, 1]) },
  MATRIX: { ROTATION: (m) => matParts(m).q, VECTOR: (m) => [m[12], m[13], m[14]] },
};
/** How a value of one type becomes another's, or null when the two do not go together. */
export const converter = (from, to) => (from === to ? (x) => x : CONVERT[from]?.[to] ?? null);

/** A value typed in, from a file or a script, in the shape its type asks for. */
export function coerce(type, value) {
  if (value == null) return zeroOf(type);
  if (type === 'VALUE') return Array.isArray(value) ? Number(value[0]) || 0 : Number(value) || 0;
  if (type === 'INT') return I32(Array.isArray(value) ? Number(value[0]) : Number(value));
  if (type === 'BOOLEAN') return (Array.isArray(value) ? value[0] : value) ? 1 : 0;
  if (type === 'VECTOR') return Array.isArray(value) ? [Number(value[0]) || 0, Number(value[1]) || 0, Number(value[2]) || 0] : typeof value === 'number' ? [value, value, value] : [0, 0, 0];
  if (type === 'COLOR') return Array.isArray(value) ? [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 1] : typeof value === 'number' ? [value, value, value, 1] : [0, 0, 0, 1];
  // A rotation is typed in as three angles; four numbers are the quaternion itself.
  if (type === 'ROTATION') return Array.isArray(value) ? (value.length === 4 ? quatUnit(value) : quatOfEuler(value)) : [1, 0, 0, 0];
  if (type === 'MATRIX') return Array.isArray(value) && value.length === 16 ? [...value] : [...IDENTITY];
  if (type === 'STRING' || type === 'MENU') return String(value);
  return value;
}

// ─────────────── numbers by chance and by key, the same on every machine
const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
export const bitsOf = (x) => { F32[0] = x; return U32[0] | 0; };
/** A value's words, for hashing. */
export function wordsOf(type, v) {
  if (type === 'INT' || type === 'BOOLEAN') return [v | 0];
  if (type === 'VALUE') return [bitsOf(v)];
  return Array.from(v, bitsOf);
}
