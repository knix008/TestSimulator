// The functions of Open Shading Language: what each takes and gives, for osl.js to choose between their forms. Triples are
// [a, b, c], matrices sixteen numbers in rows (points multiply from the left), closures lists of { w: colour, node, in, props }.
import { hash1, hash2, hash3, hash4, randAt } from './noisetex.js';
import { gaborNoise, simplexNoise } from './noiseosl.js';

export const CONSTANTS = { M_PI: Math.PI, M_PI_2: Math.PI / 2, M_PI_4: Math.PI / 4, M_2_PI: 2 / Math.PI, M_2PI: 2 * Math.PI, M_4PI: 4 * Math.PI, M_2_SQRTPI: 2 / Math.sqrt(Math.PI), M_E: Math.E, M_LN2: Math.LN2, M_LN10: Math.LN10, M_LOG2E: Math.LOG2E, M_LOG10E: Math.LOG10E, M_SQRT2: Math.SQRT2, M_SQRT1_2: Math.SQRT1_2, M_1_PI: 1 / Math.PI };

const TRIPLES = ['color', 'point', 'vector', 'normal'];
export const isTriple = (t) => t === 'color' || t === 'point' || t === 'vector' || t === 'normal';
const whole = (x) => { const v = Math.trunc(x); return v >= -2147483648 && v <= 2147483647 ? v : 0; };
export function coerceValue(v, type) {
  if (isTriple(type)) return Array.isArray(v) ? (v.length === 3 ? v : [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]) : [+v, +v, +v];
  if (type === 'string') return String(v);
  if (type === 'matrix') return Array.isArray(v) ? v : scaleMatrix(v);
  if (type === 'closure') return Array.isArray(v) ? v : v && typeof v === 'object' ? [{ w: [1, 1, 1], surface: v }] : [];
  const x = Array.isArray(v) ? (v[0] + v[1] + v[2]) / 3 : +v;
  return type === 'int' ? whole(x) : x;
}
export const defaultOf = (type) => (isTriple(type) ? [0, 0, 0] : type === 'string' ? '' : type === 'matrix' ? scaleMatrix(0) : type === 'closure' ? [] : 0);
export const zipTriple = (a, b, fn) => {
  const [x, y] = [Array.isArray(a), Array.isArray(b)];
  return x ? (y ? [fn(a[0], b[0]), fn(a[1], b[1]), fn(a[2], b[2])] : [fn(a[0], b), fn(a[1], b), fn(a[2], b)]) : [fn(a, b[0]), fn(a, b[1]), fn(a, b[2])];
};

// ─────────────── matrices
const scaleMatrix = (k) => [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, k];
const product = (a, b) => { const m = new Array(16); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c]; return m; };
const transposed = (m) => m.map((_, i) => m[(i % 4) * 4 + Math.floor(i / 4)]);
/** Turned to steps by rows: { inverse, determinant }. */
function solve(m) {
  const a = Array.from({ length: 4 }, (_, r) => [...m.slice(r * 4, r * 4 + 4), ...[0, 1, 2, 3].map((c) => (c === r ? 1 : 0))]);
  let det = 1;
  for (let c = 0; c < 4; c++) {
    let best = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[best][c])) best = r;
    if (Math.abs(a[best][c]) < 1e-30) return { inverse: scaleMatrix(1), determinant: 0 };
    if (best !== c) { [a[c], a[best]] = [a[best], a[c]]; det = -det; }
    const k = a[c][c];
    det *= k;
    a[c] = a[c].map((x) => x / k);
    for (let r = 0; r < 4; r++) if (r !== c && a[r][c]) { const f = a[r][c]; a[r] = a[r].map((x, i) => x - f * a[c][i]); }
  }
  return { inverse: a.flatMap((row) => row.slice(4)), determinant: det };
}
export const matrixOp = (op, left, right) => {
  if (op === '*') return left && right ? product : left ? (m, k) => m.map((x) => x * k) : (k, m) => m.map((x) => x * k);
  return left && right ? (a, b) => product(a, solve(b).inverse) : left ? (m, k) => m.map((x) => (k ? x / k : 0)) : (k, m) => solve(m).inverse.map((x) => x * k);
};
const movePoint = (m, p) => { const w = p[0] * m[3] + p[1] * m[7] + p[2] * m[11] + m[15]; const k = w ? 1 / w : 0; return [0, 1, 2].map((c) => (p[0] * m[c] + p[1] * m[4 + c] + p[2] * m[8 + c] + m[12 + c]) * k); };
const moveVector = (m, p) => [0, 1, 2].map((c) => p[0] * m[c] + p[1] * m[4 + c] + p[2] * m[8 + c]);
const moveNormal = (m, p) => moveVector(transposed(solve(m).inverse), p);
const spaces = (r, from, to) => (from === to ? scaleMatrix(1) : r.host.matrix?.(from, to) ?? null);

// ─────────────── triples
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a) => { const l = size(a); return l ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

function toHsv([r, g, b]) { const most = Math.max(r, g, b); const d = most - Math.min(r, g, b); const h = !d ? 0 : most === r ? ((g - b) / d + 6) % 6 : most === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h / 6, most > 0 ? d / most : 0, most]; }
function fromHsv([h, s, v]) { const k = (h - Math.floor(h)) * 6; const i = Math.floor(k) % 6; const f = k - Math.floor(k); const [p, q, t] = [v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))]; return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i]; }
function toHsl([r, g, b]) { const [a, z] = [Math.max(r, g, b), Math.min(r, g, b)]; const l = (a + z) / 2; const d = a - z; return [toHsv([r, g, b])[0], !d ? 0 : l <= 0.5 ? d / (a + z) : d / (2 - a - z), l]; }
function fromHsl([h, s, l]) { const v = l + s * Math.min(l, 1 - l); return fromHsv([h, v ? 2 * (1 - l / v) : 0, v]); }
const YIQ = [[0.299, 0.587, 0.114], [0.596, -0.275, -0.321], [0.212, -0.523, 0.311]];
const RGB_FROM_YIQ = [[1, 0.9557, 0.6199], [1, -0.2716, -0.6469], [1, -1.1082, 1.7051]];
const XYZ = [[0.412391, 0.357584, 0.180481], [0.212639, 0.715169, 0.072192], [0.019331, 0.119195, 0.950532]];
const RGB_FROM_XYZ = [[3.24097, -1.537383, -0.498611], [-0.969244, 1.875968, 0.041555], [0.05563, -0.203977, 1.056972]];
const by = (rows, c) => rows.map((r) => dot(r, c));
const sToLinear = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const linearToS = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const FROM = { rgb: (c) => c, RGB: (c) => c, linear: (c) => c, hsv: fromHsv, hsl: fromHsl, YIQ: (c) => by(RGB_FROM_YIQ, c), XYZ: (c) => by(RGB_FROM_XYZ, c), xyY: ([x, y, Y]) => by(RGB_FROM_XYZ, y ? [(x * Y) / y, Y, ((1 - x - y) * Y) / y] : [0, 0, 0]), sRGB: (c) => c.map(sToLinear) };
const INTO = { rgb: (c) => c, RGB: (c) => c, linear: (c) => c, hsv: toHsv, hsl: toHsl, YIQ: (c) => by(YIQ, c), XYZ: (c) => by(XYZ, c), xyY: (c) => { const [X, Y, Z] = by(XYZ, c); const s = X + Y + Z; return s ? [X / s, Y / s, Y] : [0, 0, 0]; }, sRGB: (c) => c.map((x) => linearToS(Math.max(0, x))) };
const intoColor = (space, c) => { const f = FROM[space]; if (!f) throw new Error(`Unknown color space '${space}'`); return f(c); };
const outOfColor = (space, c) => { const f = INTO[space]; if (!f) throw new Error(`Unknown color space '${space}'`); return f(c); };

// The eye's curves by sums of bells (Wyman, Sloan and Shirley, 2013).
const bell = (x, a, m, s1, s2) => { const t = (x - m) / (x < m ? s1 : s2); return a * Math.exp(-0.5 * t * t); };
const eye = (nm) => [bell(nm, 1.056, 599.8, 37.9, 31) + bell(nm, 0.362, 442, 16, 26.7) + bell(nm, -0.065, 501.1, 20.4, 26.2), bell(nm, 0.821, 568.8, 46.9, 40.5) + bell(nm, 0.286, 530.9, 16.3, 31.1), bell(nm, 1.217, 437, 11.8, 36) + bell(nm, 0.681, 459, 26, 13.8)];
const blackbody = (T) => { const s = [0, 0, 0]; for (let nm = 380; nm <= 780; nm += 5) { const l = nm * 1e-9; const M = 3.7418e-16 / (l ** 5 * (Math.exp(1.4388e-2 / (l * Math.max(1, T))) - 1)); const e = eye(nm); for (let k = 0; k < 3; k++) s[k] += M * e[k]; } const c = by(RGB_FROM_XYZ, s.map((x) => (x * 5e-9 * 683) / 683)); return c.map((x) => Math.max(0, x)); };
const wavelength = (nm) => by(RGB_FROM_XYZ, eye(nm)).map((x) => Math.max(0, x / 2.52));

// ─────────────── noise
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const UNIT = 1 / 4294967295;
const hashOf = (p) => (p.length === 1 ? hash1(p[0]) : p.length === 2 ? hash2(p[0], p[1]) : p.length === 3 ? hash3(p[0], p[1], p[2]) : hash4(p[0], p[1], p[2], p[3]));
function slopeAt(h, d) {
  if (d.length === 1) { const g = 1 + (h & 7); return (h & 8 ? -g : g) * d[0]; }
  if (d.length === 2) { const k = h & 7; const [u, v] = k < 4 ? [d[0], 2 * d[1]] : [d[1], 2 * d[0]]; return (k & 1 ? -u : u) + (k & 2 ? -v : v); }
  if (d.length === 3) { const k = h & 15; const u = k < 8 ? d[0] : d[1]; const v = k < 4 ? d[1] : k === 12 || k === 14 ? d[0] : d[2]; return (k & 1 ? -u : u) + (k & 2 ? -v : v); }
  const k = h & 31;
  const [u, v, s] = [k < 24 ? d[0] : d[1], k < 16 ? d[1] : d[2], k < 8 ? d[2] : d[3]];
  return (k & 1 ? -u : u) + (k & 2 ? -v : v) + (k & 4 ? -s : s);
}
const EVEN = [0, 0.25, 0.6616, 0.982, 0.8344];
/** Gradient noise, −1…1; `triple` gives three unlike ones; `period` repeats it. */
function gradient(p, triple, period) {
  const n = p.length;
  const low = p.map(Math.floor);
  const part = p.map((x, i) => x - low[i]);
  const ease = part.map(fade);
  const out = triple ? [0, 0, 0] : [0];
  for (let c = 0; c < 1 << n; c++) {
    let w = 1;
    const cell = new Array(n);
    const d = new Array(n);
    for (let i = 0; i < n; i++) {
      const b = (c >> i) & 1;
      w *= b ? ease[i] : 1 - ease[i];
      let q = low[i] + b;
      if (period) { const m = Math.max(1, Math.floor(period[i])); q = ((q % m) + m) % m; }
      cell[i] = q;
      d[i] = part[i] - b;
    }
    const h = hashOf(cell);
    if (triple) for (let k = 0; k < 3; k++) out[k] += w * slopeAt((h >>> (8 * k)) & 255, d); else out[0] += w * slopeAt(h, d);
  }
  const k = EVEN[n];
  return triple ? out.map((x) => x * k) : out[0] * k;
}
/** One value a cell, 0…1. */
function cells(p, triple, period) {
  const q = p.map((x, i) => { const f = Math.floor(x); if (!period) return f; const m = Math.max(1, Math.floor(period[i])); return ((f % m) + m) % m; });
  if (!triple) return hashOf(q) * UNIT;
  return [0, 1, 2].map((k) => (q.length < 4 ? hashOf([...q, k]) : hashOf([...q.slice(0, 3), hash2(q[3], k)])) * UNIT);
}
const speckle = (p, triple) => (triple ? (p.length < 4 ? [randAt(p), randAt([...p, 1]), randAt([...p, 2])] : [randAt(p), randAt([p[2], p[0], p[3], p[1]]), randAt([p[3], p[2], p[1], p[0]])]) : randAt(p));
const raise = (v) => (Array.isArray(v) ? v.map((x) => 0.5 + 0.5 * x) : 0.5 + 0.5 * v);
function noiseBy(kind, p, triple, period, options) {
  const three = (fn) => (triple ? [0, 1, 2].map((k) => fn(k)) : fn(0));
  switch (kind) {
    case 'perlin': case 'snoise': return gradient(p, triple, period);
    case 'uperlin': case 'noise': return raise(gradient(p, triple, period));
    case 'cell': case 'cellnoise': return cells(p, triple, period);
    case 'hash': case 'hashnoise': return speckle(p, triple);
    case 'simplex': return three((k) => simplexNoise(p, k));
    case 'usimplex': return raise(three((k) => simplexNoise(p, k)));
    case 'gabor': {
      const o = named(options);
      const look = { anisotropic: o.anisotropic ?? 0, direction: o.direction, bandwidth: o.bandwidth, impulses: o.impulses, period };
      return three((k) => gaborNoise(p, { ...look, seed: k }));
    }
    case 'null': return triple ? [0, 0, 0] : 0;
    case 'unull': return triple ? [0.5, 0.5, 0.5] : 0.5;
    default: throw new Error(`Unknown noise '${kind}'`);
  }
}

// ─────────────── splines
const BASES = {
  'catmull-rom': [[-0.5, 1.5, -1.5, 0.5], [1, -2.5, 2, -0.5], [-0.5, 0, 0.5, 0], [0, 1, 0, 0]],
  bezier: [[-1, 3, -3, 1], [3, -6, 3, 0], [-3, 3, 0, 0], [1, 0, 0, 0]],
  bspline: [[-1 / 6, 0.5, -0.5, 1 / 6], [0.5, -1, 0.5, 0], [-0.5, 0, 0.5, 0], [1 / 6, 2 / 3, 1 / 6, 0]],
  hermite: [[2, 1, -2, 1], [-3, -2, 3, -1], [0, 1, 0, 0], [1, 0, 0, 0]],
  linear: [[0, 0, 0, 0], [0, 0, 0, 0], [0, -1, 1, 0], [0, 1, 0, 0]],
  constant: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 1, 0, 0]],
};
const STEPS = { bezier: 3, hermite: 2 };
function spline(basis, x, knots) {
  const M = BASES[basis];
  if (!M) throw new Error(`Unknown spline '${basis}'`);
  const by1 = STEPS[basis] ?? 1;
  const count = Math.max(1, Math.floor((knots.length - 4) / by1) + 1);
  const at = clamp01(x) * count;
  const seg = Math.min(count - 1, Math.floor(at));
  const t = at - seg;
  const w = [0, 1, 2, 3].map((c) => ((M[0][c] * t + M[1][c]) * t + M[2][c]) * t + M[3][c]);
  const k = [0, 1, 2, 3].map((i) => knots[Math.min(knots.length - 1, seg * by1 + i)]);
  const mix = (f) => w.reduce((s, v, i) => s + v * f(k[i]), 0);
  return Array.isArray(k[0]) ? [0, 1, 2].map((c) => mix((q) => q[c])) : mix((q) => q);
}
function splineInverse(basis, y, knots) {
  let [a, b] = [0, 1];
  const up = spline(basis, 1, knots) >= spline(basis, 0, knots);
  for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (spline(basis, m, knots) < y === up) a = m; else b = m; }
  return (a + b) / 2;
}

// ─────────────── words
function format(text, args) {
  let i = 0;
  const show = (v) => (Array.isArray(v) ? v.map(show).join(' ') : typeof v === 'number' && !Number.isInteger(v) ? String(Number(v.toPrecision(6))) : String(v));
  return text.replace(/%([-+ 0#]*)(\d*)(?:\.(\d+))?([a-zA-Z%])/g, (_, flags, width, digits, kind) => {
    if (kind === '%') return '%';
    const one = (v) => {
      let s = typeof v !== 'number' ? show(v) : kind === 'd' || kind === 'i' ? String(Math.trunc(v)) : kind === 'x' ? (Math.trunc(v) >>> 0).toString(16) : kind === 'f' ? v.toFixed(digits === undefined ? 6 : Number(digits)) : kind === 'e' ? v.toExponential(digits === undefined ? 6 : Number(digits)) : kind === 'g' ? String(Number(v.toPrecision(digits ? Number(digits) : 6))) : show(v);
      if (flags.includes('+') && typeof v === 'number' && v >= 0) s = `+${s}`;
      const w = Number(width || 0);
      return flags.includes('-') ? s.padEnd(w) : s.padStart(w, flags.includes('0') ? '0' : ' ');
    };
    const v = args[i++];
    return Array.isArray(v) ? v.map(one).join(' ') : one(v ?? 0);
  });
}
const hashText = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h | 0; };
const erf = (x) => { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x < 0 ? -y : y; };
/** Options given as "name", value after the fixed arguments. */
const named = (rest) => { const o = {}; for (let i = 0; i + 1 < rest.length; i += 2) o[rest[i]] = rest[i + 1]; return o; };

// ─────────────── what there is
export const SIGNATURES = new Map();
/** `form`: 'float(float, point, int?)'; `&type` is written, `T` stands for a number or any triple, `V` for any triple, `...` takes the rest. */
function add(names, form, fn, pure = true) {
  const [, type, list] = /^(\w+)\((.*)\)$/.exec(form);
  const kinds = /\bT\b/.test(form) ? ['float', ...TRIPLES] : /\bV\b/.test(form) ? TRIPLES : [null];
  for (const kind of kinds) {
    const as = (t) => (t === 'T' || t === 'V' ? kind : t);
    const raw = list.split(',').map((x) => x.trim()).filter(Boolean);
    const rest = raw.at(-1) === '...';
    if (rest) raw.pop();
    const out = new Set(raw.map((x, i) => (x[0] === '&' ? i : -1)).filter((i) => i >= 0));
    const params = raw.map((x) => { const t = as(x.replace(/[&?]/g, '').replace('[]', '')); return x.includes('[]') ? { of: t, n: -1 } : t; });
    const s = { type: as(type), params, least: raw.filter((x) => !x.endsWith('?')).length, rest, out: out.size ? out : null, ...(pure && !out.size ? { pure: fn } : { run: fn }) };
    for (const name of names.split(' ')) { if (!SIGNATURES.has(name)) SIGNATURES.set(name, []); SIGNATURES.get(name).push(s); }
  }
}
const live = (names, form, fn) => add(names, form, fn, false);
const each1 = (name, fn) => add(name, 'T(T)', (a) => (typeof a === 'number' ? fn(a) : [fn(a[0]), fn(a[1]), fn(a[2])]));
const each2 = (name, fn) => { add(name, 'T(T, T)', (a, b) => (typeof a === 'number' ? fn(a, b) : [fn(a[0], b[0]), fn(a[1], b[1]), fn(a[2], b[2])])); add(name, 'V(V, float)', (a, b) => [fn(a[0], b), fn(a[1], b), fn(a[2], b)]); };
const each3 = (name, fn) => { add(name, 'T(T, T, T)', (a, b, c) => (typeof a === 'number' ? fn(a, b, c) : [0, 1, 2].map((k) => fn(a[k], b[k], c[k])))); };

for (const t of TRIPLES) add(t, `${t}(float, float, float)`, (a, b, c) => [a, b, c]);
add('color', 'color(string, float, float, float)', (space, a, b, c) => intoColor(space, [a, b, c]));
for (const [t, move] of [['point', movePoint], ['vector', moveVector], ['normal', moveNormal]]) live(t, `${t}(string, float, float, float)`, (r, [space, a, b, c]) => { const m = spaces(r, space, 'common'); return m ? move(m, [a, b, c]) : [a, b, c]; });
add('matrix', 'matrix(float)', scaleMatrix);
add('matrix', `matrix(${Array(16).fill('float').join(', ')})`, (...m) => m);
live('matrix', 'matrix(string, float)', (r, [from, k]) => product(scaleMatrix(k), spaces(r, from, 'common') ?? scaleMatrix(1)));
live('matrix', `matrix(string, ${Array(16).fill('float').join(', ')})`, (r, [from, ...m]) => product(m, spaces(r, from, 'common') ?? scaleMatrix(1)));
live('matrix', 'matrix(string, string)', (r, [from, to]) => spaces(r, from, to) ?? scaleMatrix(1));
live('getmatrix', 'int(string, string, &matrix)', (r, [from, to], back) => { const m = spaces(r, from, to); back[2] = m ?? scaleMatrix(1); return m ? 1 : 0; });
add('determinant', 'float(matrix)', (m) => solve(m).determinant);
add('transpose', 'matrix(matrix)', transposed);
for (const [t, move] of [['point', movePoint], ['vector', moveVector], ['normal', moveNormal]]) {
  add('transform', `${t}(matrix, ${t})`, move);
  live('transform', `${t}(string, ${t})`, (r, [to, p]) => { const m = spaces(r, 'common', to); return m ? move(m, p) : p; });
  live('transform', `${t}(string, string, ${t})`, (r, [from, to, p]) => { const m = spaces(r, from, to); return m ? move(m, p) : p; });
}
live('transformu', 'float(string, float)', (r, [, x]) => x);
live('transformu', 'float(string, string, float)', (r, [from, to, x]) => { const U = { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, mi: 1609.344, rad: 1, deg: Math.PI / 180, s: 1, ms: 0.001 }; return (x * (U[from] ?? 1)) / (U[to] ?? 1); });

for (const [name, fn] of Object.entries({
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: (x) => Math.asin(Math.max(-1, Math.min(1, x))), acos: (x) => Math.acos(Math.max(-1, Math.min(1, x))), atan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: (x) => Math.sqrt(Math.max(0, x)), inversesqrt: (x) => (x > 0 ? 1 / Math.sqrt(x) : 0), cbrt: Math.cbrt, exp: Math.exp, exp2: (x) => 2 ** x, expm1: Math.expm1,
  log: (x) => Math.log(Math.max(1e-38, x)), log2: (x) => Math.log2(Math.max(1e-38, x)), log10: (x) => Math.log10(Math.max(1e-38, x)), logb: (x) => Math.floor(Math.log2(Math.max(1e-38, Math.abs(x)))),
  floor: Math.floor, ceil: Math.ceil, round: (x) => Math.sign(x) * Math.round(Math.abs(x)), trunc: Math.trunc, fract: (x) => x - Math.floor(x), sign: Math.sign, radians: (x) => (x * Math.PI) / 180, degrees: (x) => (x * 180) / Math.PI,
})) each1(name, fn);
add('abs fabs', 'int(int)', Math.abs);
each1('abs', Math.abs);
each1('fabs', Math.abs);
add('log', 'T(T, float)', (a, b) => { const f = (x) => Math.log(Math.max(1e-38, x)) / Math.log(b); return typeof a === 'number' ? f(a) : a.map(f); });
each2('pow', (a, b) => (a === 0 && b === 0 ? 1 : a < 0 && b % 1 ? 0 : a === 0 && b < 0 ? 0 : a ** b));
each2('atan2', Math.atan2);
each2('mod', (a, b) => (b ? a - b * Math.floor(a / b) : 0));
each2('fmod', (a, b) => (b ? a % b : 0));
each2('safe_divide', (a, b) => (b ? a / b : 0));
each2('step', (edge, x) => (x < edge ? 0 : 1));
add('min', 'int(int, int)', Math.min);
add('max', 'int(int, int)', Math.max);
each2('min', Math.min);
each2('max', Math.max);
add('clamp', 'int(int, int, int)', (x, a, b) => Math.min(Math.max(x, a), b));
each3('clamp', (x, a, b) => Math.min(Math.max(x, a), b));
each3('mix', (a, b, t) => a * (1 - t) + b * t);
add('mix', 'V(V, V, float)', (a, b, t) => [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t]);
live('mix', 'closure(closure, closure, float)', (r, [a, b, t]) => [...a.map((x) => ({ ...x, w: x.w.map((v) => v * (1 - t)) })), ...b.map((x) => ({ ...x, w: x.w.map((v) => v * t) }))].filter((x) => x.w.some(Boolean)));
add('select', 'T(T, T, int)', (a, b, c) => (c ? b : a));
add('select', 'V(V, V, V)', (a, b, c) => [0, 1, 2].map((k) => (c[k] ? b[k] : a[k])));
each3('smoothstep', (a, b, x) => { if (x < a) return 0; if (x >= b) return 1; const t = (x - a) / (b - a); return t * t * (3 - 2 * t); });
add('smoothstep', 'V(float, float, V)', (a, b, v) => v.map((x) => { if (x < a) return 0; if (x >= b) return 1; const t = (x - a) / (b - a); return t * t * (3 - 2 * t); }));
each3('linearstep', (a, b, x) => (a === b ? (x < a ? 0 : 1) : clamp01((x - a) / (b - a))));
add('smooth_linearstep', 'float(float, float, float, float)', (a, b, x, eps) => { if (eps <= 0) return a === b ? (x < a ? 0 : 1) : clamp01((x - a) / (b - a)); if (b < a) return 1 - SIGNATURES.get('smooth_linearstep')[0].pure(b, a, x, eps); const rise = (q) => (q * q) / (2 * eps); const k = b - a; const f = x <= a - eps / 2 ? 0 : x >= b + eps / 2 ? k : x < a + eps / 2 ? rise(x - a + eps / 2) : x > b - eps / 2 ? k - rise(b + eps / 2 - x) : x - a; return k ? clamp01(f / k) : 0; });
add('hypot', 'float(float, float)', Math.hypot);
add('hypot', 'float(float, float, float)', Math.hypot);
add('erf', 'float(float)', erf);
add('erfc', 'float(float)', (x) => 1 - erf(x));
add('isnan', 'int(float)', (x) => (Number.isNaN(x) ? 1 : 0));
add('isinf', 'int(float)', (x) => (Math.abs(x) === Infinity ? 1 : 0));
add('isfinite', 'int(float)', (x) => (Number.isFinite(x) ? 1 : 0));
live('sincos', 'void(T, &T, &T)', (r, [a], back) => { const f = (fn) => (typeof a === 'number' ? fn(a) : a.map(fn)); back[1] = f(Math.sin); back[2] = f(Math.cos); });

add('dot', 'float(vector, vector)', dot);
add('cross', 'vector(vector, vector)', cross);
add('length', 'float(vector)', size);
add('distance', 'float(point, point)', (a, b) => size(less(a, b)));
add('distance', 'float(point, point, point)', (a, b, q) => { const d = less(b, a); const t = clamp01(dot(less(q, a), d) / (dot(d, d) || 1)); return size(less(q, a.map((x, k) => x + d[k] * t))); });
for (const t of TRIPLES.slice(1)) add('normalize', `${t}(${t})`, unit);
add('faceforward', 'vector(vector, vector, vector)', (n, i, ref) => (dot(i, ref) > 0 ? n.map((x) => -x) : n));
live('faceforward', 'vector(vector, vector)', (r, [n, i]) => (dot(i, r.globals.Ng) > 0 ? n.map((x) => -x) : n));
add('reflect', 'vector(vector, vector)', (i, n) => i.map((x, k) => x - 2 * dot(n, i) * n[k]));
const bend = (i, n, eta) => { const c = dot(n, i); const k = 1 - eta * eta * (1 - c * c); return k < 0 ? [0, 0, 0] : i.map((x, a) => eta * x - (eta * c + Math.sqrt(k)) * n[a]); };
add('refract', 'vector(vector, vector, float)', bend);
add('fresnel_dielectric_cos', 'float(float, float)', (cos, eta) => { const c = Math.abs(cos); const g2 = eta * eta - 1 + c * c; if (g2 <= 0) return 1; const g = Math.sqrt(g2); const A = (g - c) / (g + c); const B = (c * (g + c) - 1) / (c * (g - c) + 1); return 0.5 * A * A * (1 + B * B); });
live('fresnel', 'void(vector, normal, float, &float, &float, &vector, &vector)', (r, [i, n, eta], back) => {
  const c = Math.abs(dot(i, n));
  const g2 = 1 / (eta * eta) - 1 + c * c;
  const g = Math.sqrt(Math.max(0, g2));
  const A = (g - c) / (g + c);
  const B = (c * (g + c) - 1) / (c * (g - c) + 1);
  const F = g2 <= 0 ? 1 : 0.5 * A * A * (1 + B * B);
  back[3] = F; back[4] = (1 - F) * eta * eta; back[5] = i.map((x, k) => x - 2 * dot(n, i) * n[k]); back[6] = bend(i, n, eta);
});
add('rotate', 'point(point, float, point, point)', (p, angle, a, b) => { const k = unit(less(b, a)); const v = less(p, a); const [c, s] = [Math.cos(angle), Math.sin(angle)]; const x = cross(k, v); const d = dot(k, v) * (1 - c); return v.map((q, i) => a[i] + q * c + x[i] * s + k[i] * d); });
add('rotate', 'vector(vector, float, vector)', (v, angle, axis) => { const k = unit(axis); const [c, s] = [Math.cos(angle), Math.sin(angle)]; const x = cross(k, v); const d = dot(k, v) * (1 - c); return v.map((q, i) => q * c + x[i] * s + k[i] * d); });

add('luminance', 'float(color)', lum);
add('blackbody', 'color(float)', blackbody);
add('wavelength_color', 'color(float)', wavelength);
add('transformc', 'color(string, color)', outOfColor);
add('transformc', 'color(string, string, color)', (from, to, c) => outOfColor(to, intoColor(from, c)));

for (const [args, at] of [['float', (a) => [a[0]]], ['float, float', (a) => [a[0], a[1]]], ['point', (a) => a[0]], ['point, float', (a) => [...a[0], a[1]]]]) {
  const n = args.split(',').length;
  const back = args === 'float' ? (a) => [a[n]] : args === 'float, float' ? (a) => [a[n], a[n + 1]] : args === 'point' ? (a) => a[n] : (a) => [...a[n], a[n + 1]];
  for (const type of ['float', 'color', 'vector', 'point', 'normal']) {
    const triple = type !== 'float';
    add('noise', `${type}(${args})`, (...a) => noiseBy('uperlin', at(a), triple));
    add('snoise', `${type}(${args})`, (...a) => noiseBy('perlin', at(a), triple));
    add('cellnoise', `${type}(${args})`, (...a) => noiseBy('cell', at(a), triple));
    add('hashnoise', `${type}(${args})`, (...a) => noiseBy('hash', at(a), triple));
    add('pnoise', `${type}(${args}, ${args})`, (...a) => noiseBy('uperlin', at(a), triple, back(a)));
    add('psnoise', `${type}(${args}, ${args})`, (...a) => noiseBy('perlin', at(a), triple, back(a)));
    add('noise', `${type}(string, ${args}, ...)`, (kind, ...a) => noiseBy(kind, at(a), triple, null, a.slice(n)));
    add('pnoise', `${type}(string, ${args}, ${args}, ...)`, (kind, ...a) => noiseBy(kind, at(a), triple, back(a), a.slice(2 * n)));
  }
}
for (const t of ['float', ...TRIPLES]) {
  add('spline', `${t}(string, float, ${t}[])`, spline);
  add('spline', `${t}(string, float, int, ${t}[])`, (basis, x, n, knots) => spline(basis, x, knots.slice(0, n)));
  add('spline', `${t}(string, float, ${t}, ${t}, ${t}, ${t}, ...)`, (basis, x, ...knots) => spline(basis, x, knots));
}
add('splineinverse', 'float(string, float, float[])', splineInverse);
add('splineinverse', 'float(string, float, int, float[])', (basis, y, n, knots) => splineInverse(basis, y, knots.slice(0, n)));
add('splineinverse', 'float(string, float, float, float, float, float, ...)', (basis, y, ...knots) => splineInverse(basis, y, knots));

add('strlen', 'int(string)', (s) => s.length);
add('startswith', 'int(string, string)', (s, x) => (s.startsWith(x) ? 1 : 0));
add('endswith', 'int(string, string)', (s, x) => (s.endsWith(x) ? 1 : 0));
add('stoi', 'int(string)', (s) => parseInt(s, 10) || 0);
add('stof', 'float(string)', (s) => parseFloat(s) || 0);
add('concat', 'string(string, string, ...)', (...s) => s.join(''));
add('substr', 'string(string, int, int?)', (s, from, n = Infinity) => { const a = from < 0 ? Math.max(0, s.length + from) : from; return s.slice(a, n === Infinity ? undefined : a + Math.max(0, n)); });
add('getchar', 'int(string, int)', (s, i) => (i >= 0 && i < s.length ? s.charCodeAt(i) : 0));
add('hash', 'int(string)', hashText);
add('hash', 'int(int)', (x) => hash1(x) | 0);
add('hash', 'int(float)', (x) => Math.round(randAt([x]) * 4294967295) | 0);
add('hash', 'int(point)', (p) => Math.round(randAt(p) * 4294967295) | 0);
add('hash', 'int(point, float)', (p, w) => Math.round(randAt([...p, w]) * 4294967295) | 0);
add('format', 'string(string, ...)', (text, ...a) => format(text, a));
const pattern = (text) => { try { return new RegExp(text); } catch { throw new Error(`Not a pattern: '${text}'`); } };
add('regex_search', 'int(string, string)', (s, re) => (pattern(re).test(s) ? 1 : 0));
add('regex_match', 'int(string, string)', (s, re) => (pattern(`^(?:${re})$`).test(s) ? 1 : 0));
live('split', 'int(string, &string[], string?, int?)', (r, [s, , by1 = '', most = Infinity], back, types) => {
  const words = by1 ? s.split(by1) : s.trim().split(/\s+/).filter(Boolean);
  const n = Math.min(words.length, types[1].n, most);
  back[1] = Array.from({ length: types[1].n }, (_, i) => (i < n ? words[i] : ''));
  return n;
});
live('printf', 'void(string, ...)', (r, [text, ...a]) => r.host.print?.(format(text, a)));
live('warning error', 'void(string, ...)', (r, [text, ...a]) => r.host.print?.(format(text, a)));
live('fprintf', 'void(string, string, ...)', (r, [, text, ...a]) => r.host.print?.(format(text, a)));
live('exit', 'void()', () => { throw new Error('exit() is not for a node'); });

// ─────────────── what the renderer knows
live('backfacing', 'int()', (r) => (r.host.backfacing ? 1 : 0));
live('raytype', 'int(string)', (r, [name]) => (r.host.rayType?.(name) ? 1 : 0));
live('surfacearea', 'float()', (r) => r.host.surfaceArea?.() ?? 0);
const attribute = (r, name, back, at, types) => { const v = r.host.attribute?.(name); if (v === null || v === undefined || typeof types[at] !== 'string' || (typeof v === 'string') !== (types[at] === 'string')) return 0; back[at] = v; return 1; };
for (const t of ['float', 'int', 'color', 'point', 'vector', 'normal', 'string', 'matrix']) {
  live('getattribute', `int(string, &${t})`, (r, [name], back, types) => attribute(r, name, back, 1, types));
  live('getattribute', `int(string, string, &${t})`, (r, [object, name], back, types) => attribute(r, object ? `${object}:${name}` : name, back, 2, types));
  live('setmessage', `void(string, ${t})`, (r, [name, v]) => { (r.messages ??= {})[name] = v; });
  live('getmessage', `int(string, &${t})`, (r, [name], back) => { const v = r.messages?.[name]; if (v === undefined) return 0; back[1] = v; return 1; });
  live('getmessage', `int(string, string, &${t})`, (r, [source, name], back) => { const v = source === 'trace' ? r.hit?.[name] : undefined; if (v === undefined) return 0; back[2] = v; return 1; });
}
live('trace', 'int(point, vector, ...)', (r, [p, d, ...rest]) => { const o = named(rest); r.hit = r.host.trace?.(p, unit(d), o.maxdist ?? Infinity, o.mindist ?? 0, Boolean(o.shade)) ?? null; return r.hit ? 1 : 0; });
/** Pictures: the fourth value, alpha, goes where "alpha" asks for it; "firstchannel" picks channels. */
const picture = (type, form, at) => live('texture', `${type}(${form}, ...)`, (r, all, back) => {
  const { args, rest } = at(all);
  const o = named(rest);
  const c = r.host.texture?.(args[0], args[1], args[2], { wrap: o.wrap, swrap: o.swrap, twrap: o.twrap, interp: o.interp, width: o.width ?? o.blur }) ?? (o.missingcolor ? [...o.missingcolor, o.missingalpha ?? 1] : null);
  void back;
  const v = c ?? [0, 0, 0, 0];
  const from = o.firstchannel ?? 0;
  return type === 'float' ? v[from] ?? 0 : [v[from] ?? 0, v[from + 1] ?? 0, v[from + 2] ?? 0];
});
for (const type of ['color', 'float', 'vector', 'point', 'normal']) {
  picture(type, 'string, float, float', (a) => ({ args: a, rest: a.slice(3) }));
  live('texture3d', `${type}(string, point, ...)`, () => { throw new Error('texture3d has no pictures to read: volumes are read with getattribute'); });
  live('environment', `${type}(string, vector, ...)`, (r, [file, d, ...rest]) => { const o = named(rest); const v = r.host.environment?.(file, d) ?? (o.missingcolor ? [...o.missingcolor, 1] : [0, 0, 0, 0]); return type === 'float' ? v[o.firstchannel ?? 0] : v.slice(0, 3); });
}
for (const t of ['int', 'float']) live('gettextureinfo', `int(string, string, &${t})`, (r, [file, what], back) => { const s = r.host.textureSize?.(file); if (what === 'exists') { back[2] = s ? 1 : 0; return 1; } if (!s) return 0; if (what === 'channels') { back[2] = 4; return 1; } return 0; });
live('gettextureinfo', 'int(string, string, &int[])', (r, [file, what], back) => { const s = r.host.textureSize?.(file); if (!s || what !== 'resolution') return 0; back[2] = [...s]; return 1; });
live('textureAlpha', 'float(string, float, float)', (r, [file, s, t]) => r.host.texture?.(file, s, t, {})?.[3] ?? 0);

// ─────────────── closures: each is one of the shader nodes with its inputs
const ONE = [1, 1, 1];
const entry = (node, values, props = {}, more = null) => [{ w: ONE, node, in: values, props, more }];
const KIND = { ggx: 'GGX', multi_ggx: 'MULTI_GGX', 'multi ggx': 'MULTI_GGX', beckmann: 'BECKMANN', sharp: 'GGX', default: 'GGX', ashikhmin_shirley: 'ASHIKHMIN_SHIRLEY' };
const kindOf = (name) => KIND[name.toLowerCase()] ?? (() => { throw new Error(`Unknown microfacet distribution '${name}'`); })();
const roughOf = (ax, ay) => Math.sqrt(Math.sqrt(Math.max(0, ax) * Math.max(0, ay)));
/** How far the glossy node must be stretched for two widths. */
const glossStretch = (ax, ay) => { const k = ax > 0 && ay > 0 ? Math.sqrt(ax / ay) : 1; return Math.abs(k - 1) < 1e-4 ? 0 : k < 1 ? 1 - k : 1 / k - 1; };
const metalStretch = (ax, ay) => { const [a, b] = [Math.max(ax, ay, 1e-9), Math.min(ax, ay)]; return { Anisotropy: clamp01((1 - b / a) / 0.9), Rotation: ax < ay ? 0.25 : 0 }; };
const tangentOf = (T) => (size(T) > 0 ? { Tangent: T } : {});
const close = (names, form, fn) => live(names, `closure(${form})`, (r, a) => fn(...a));
close('diffuse', 'normal, ...', (N) => entry('BSDF_DIFFUSE', { Color: ONE, Roughness: 0, Normal: N }));
close('oren_nayar', 'normal, float, ...', (N, s) => entry('BSDF_DIFFUSE', { Color: ONE, Roughness: s, Normal: N }));
close('oren_nayar_diffuse_bsdf', 'normal, color, float, ...', (N, c, s) => entry('BSDF_DIFFUSE', { Color: c, Roughness: s, Normal: N }));
close('diffuse_ramp', 'normal, color[], ...', (N, colors) => entry('BSDF_DIFFUSE', { Color: ONE, Roughness: 0, Normal: N }, {}, { ramp: { colors } }));
close('phong_ramp', 'normal, float, color[], ...', (N, power, colors) => entry('BSDF_DIFFUSE', { Color: ONE, Roughness: 0, Normal: N }, {}, { ramp: { colors, power: Math.max(0, power) } }));
close('translucent', 'normal, ...', (N) => entry('BSDF_TRANSLUCENT', { Color: ONE, Normal: N }));
close('translucent_bsdf', 'normal, color, ...', (N, c) => entry('BSDF_TRANSLUCENT', { Color: c, Normal: N }));
close('reflection', 'normal, ...', (N) => entry('BSDF_GLOSSY', { Color: ONE, Roughness: 0, Normal: N }, { distribution: 'GGX' }));
close('refraction', 'normal, float, ...', (N, ior) => entry('BSDF_REFRACTION', { Color: ONE, Roughness: 0, IOR: ior, Normal: N }, { distribution: 'GGX' }));
close('transparent transparent_bsdf', '...', () => entry('TRANSPARENT', { Color: ONE }));
close('holdout', '...', () => entry('HOLDOUT', {}));
close('ray_portal_bsdf', 'vector, vector, ...', (P, D) => entry('BSDF_RAY_PORTAL', { Color: ONE, Position: P, ...(size(D) > 0 ? { Direction: D } : {}) }));
const facets = (name, N, T, ax, ay, ior, how) => {
  const distribution = kindOf(name);
  const rough = roughOf(ax, ay);
  if (how === 1) return entry('BSDF_REFRACTION', { Color: ONE, Roughness: rough, IOR: ior, Normal: N }, { distribution });
  if (how === 2) return entry('BSDF_GLASS', { Color: ONE, Roughness: rough, IOR: ior, Normal: N }, { distribution });
  return entry('BSDF_GLOSSY', { Color: ONE, Roughness: rough, Anisotropy: glossStretch(ax, ay), Rotation: 0, Normal: N, ...tangentOf(T) }, { distribution });
};
close('microfacet', 'string, normal, vector, float, float, float, int, ...', facets);
close('microfacet', 'string, normal, float, float, int, ...', (name, N, a, ior, how) => facets(name, N, [0, 0, 0], a, a, ior, how));
close('microfacet_ggx', 'normal, float, ...', (N, a) => facets('ggx', N, [0, 0, 0], a, a, 1, 0));
close('microfacet_beckmann', 'normal, float, ...', (N, a) => facets('beckmann', N, [0, 0, 0], a, a, 1, 0));
close('microfacet_f82_tint', 'string, vector, vector, float, float, color, color, ...', (name, N, T, ax, ay, f0, f82) => entry('BSDF_METALLIC', { 'Base Color': f0, 'Edge Tint': f82, Roughness: roughOf(ax, ay), ...metalStretch(ax, ay), Normal: N, ...tangentOf(T) }, { distribution: kindOf(name), fresnel_type: 'F82' }));
close('conductor_bsdf', 'normal, vector, float, float, color, color, string, ...', (N, T, ax, ay, n, k, name) => entry('BSDF_METALLIC', { IOR: n, Extinction: k, Roughness: roughOf(ax, ay), ...metalStretch(ax, ay), Normal: N, ...tangentOf(T) }, { distribution: kindOf(name), fresnel_type: 'PHYSICAL_CONDUCTOR' }));
const film = (rest) => { const o = named(rest); return o.thinfilm_thickness > 0.1 ? { thinFilm: o.thinfilm_thickness, thinFilmIor: o.thinfilm_ior ?? 1.33 } : {}; };
close('dielectric_bsdf', 'normal, vector, color, color, float, float, float, string, ...', (N, T, back, through, ax, ay, ior, name, ...rest) => entry('BSDF_GLASS', { Color: ONE, Roughness: roughOf(ax, ay), IOR: ior, Normal: N }, { distribution: kindOf(name) }, { reflectTint: back, throughTint: through, ...film(rest) }));
close('generalized_schlick_bsdf', 'normal, vector, color, color, float, float, color, color, float, string, ...', (N, T, back, through, ax, ay, f0, f90, power, name, ...rest) => {
  if (through.some(Boolean)) { const r = Math.sqrt(Math.min(0.98, lum(f0))); return entry('BSDF_GLASS', { Color: ONE, Roughness: roughOf(ax, ay), IOR: (1 + r) / (1 - r), Normal: N }, { distribution: kindOf(name) }, { reflectTint: back, throughTint: through, ...film(rest) }); }
  return entry('BSDF_METALLIC', { 'Base Color': f0, 'Edge Tint': ONE, Roughness: roughOf(ax, ay), ...metalStretch(ax, ay), Normal: N, ...tangentOf(T) }, { distribution: kindOf(name), fresnel_type: 'F82' }, { schlick: { f0, f90, power }, ...film(rest) }).map((x) => ({ ...x, w: back }));
});
close('ashikhmin_velvet', 'normal, float, ...', (N, s) => entry('BSDF_SHEEN', { Color: ONE, Roughness: s, Normal: N }, { distribution: 'ASHIKHMIN' }));
close('sheen', 'normal, float, ...', (N, s) => entry('BSDF_SHEEN', { Color: ONE, Roughness: s, Normal: N }, { distribution: 'MICROFIBER' }));
close('sheen_bsdf', 'normal, color, float, ...', (N, c, s) => entry('BSDF_SHEEN', { Color: c, Roughness: s, Normal: N }, { distribution: 'MICROFIBER' }));
close('diffuse_toon', 'normal, float, float, ...', (N, a, b) => entry('BSDF_TOON', { Color: ONE, Size: a, Smooth: b, Normal: N }, { component: 'DIFFUSE' }));
close('glossy_toon', 'normal, float, float, ...', (N, a, b) => entry('BSDF_TOON', { Color: ONE, Size: a, Smooth: b, Normal: N }, { component: 'GLOSSY' }));
close('emission', '...', () => entry('EMISSION', { Color: ONE, Strength: 1 }));
close('uniform_edf', 'color, ...', (c) => entry('EMISSION', { Color: c, Strength: 1 }));
close('background', '...', () => entry('BACKGROUND', { Color: ONE, Strength: 1 }));
const METHOD = { burley: 'BURLEY', random_walk: 'RANDOM_WALK', random_walk_skin: 'RANDOM_WALK_SKIN', random_walk_fixed_radius: 'RANDOM_WALK' };
close('bssrdf', 'string, normal, vector, color, ...', (method, N, radius, albedo, ...rest) => { const o = named(rest); return entry('BSDF_SSS', { Color: albedo, Scale: 1, Radius: radius, IOR: o.ior ?? 1.4, Roughness: o.roughness ?? 1, Anisotropy: o.anisotropy ?? 0, Normal: N }, { falloff: METHOD[method] ?? (() => { throw new Error(`Unknown subsurface method '${method}'`); })() })
  // The albedo says how light walks, the weight how much comes back: a script multiplies by the colour itself.
  .map((x) => ({ ...x, w: albedo.map((a) => 1 / Math.max(1e-3, a)) })); });
close('subsurface_bssrdf', 'normal, color, color, float, ...', (N, albedo, radius, g) => entry('BSDF_SSS', { Color: albedo, Scale: 1, Radius: radius, IOR: 1.4, Roughness: 1, Anisotropy: g, Normal: N }, { falloff: 'RANDOM_WALK' }));
const hair = (kind) => (N, u, v, T, offset) => entry('BSDF_HAIR', { Color: ONE, Offset: offset, RoughnessU: u, RoughnessV: v, ...tangentOf(T) }, { component: kind });
close('hair_reflection', 'normal, float, float, vector, float, ...', hair('Reflection'));
close('hair_transmission', 'normal, float, float, vector, float, ...', hair('Transmission'));
close('hair_chiang', 'normal, color, float, float, float, float, float, ...', (N, sigma, v, s, coat, offset, ior) => entry('BSDF_HAIR_PRINCIPLED', { 'Absorption Coefficient': sigma, Roughness: v, 'Radial Roughness': s, Coat: 1 - coat, Offset: offset, IOR: ior }, { model: 'CHIANG', parametrization: 'ABSORPTION' }));
close('hair_huang', 'normal, color, float, float, float, float, float, float, float, ...', (N, sigma, rough, tilt, ior, aspect, R, TT, TRT) => entry('BSDF_HAIR_PRINCIPLED', { 'Absorption Coefficient': sigma, Roughness: rough, Offset: -tilt, IOR: ior, 'Aspect Ratio': aspect, Reflection: R, Transmission: TT, 'Secondary Reflection': TRT }, { model: 'HUANG', parametrization: 'ABSORPTION' }));
const fog = (phase) => [{ w: ONE, fog: true, phase }];
close('henyey_greenstein', 'float, ...', (g) => fog({ kind: 'HENYEY_GREENSTEIN', g }));
close('fournier_forand', 'float, float, ...', (backscatter, ior) => fog({ kind: 'FOURNIER_FORAND', backscatter, ior }));
close('draine', 'float, float, ...', (g, alpha) => fog({ kind: 'DRAINE', g, alpha }));
close('rayleigh', '...', () => fog({ kind: 'RAYLEIGH' }));
close('absorption volume_absorption', '...', () => [{ w: ONE, fog: true, phase: null }]);
close('anisotropic_vdf', 'color, color, float, ...', (albedo, extinction, g) => [{ w: albedo.map((x, k) => x * extinction[k]), fog: true, phase: { kind: 'HENYEY_GREENSTEIN', g } }, { w: albedo.map((x, k) => (1 - x) * extinction[k]), fog: true, phase: null }]);
/** The base shows as far as the layer above lets light by: worked out with the renderer, so it is only noted here. */
close('layer', 'closure, closure', (top, base) => [...top, ...base.map((x) => ({ ...x, under: [...(x.under ?? []), top] }))]);
