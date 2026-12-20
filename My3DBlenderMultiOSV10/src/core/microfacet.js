// Light on surfaces made of tiny mirrors: how they are turned, how they shade each other, what they reflect and let through, and
// what several bounces among them add. Directions are unit vectors away from the point; every value already holds the cosine.
import { v3 } from './mesh.js';
import { SHEEN } from './sheendata.js';

const PI = Math.PI;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;

// ─────────────── what a smooth surface reflects

/** The share an edge between two clear bodies reflects, `eta` being the one beyond against the one here; 1 past the critical angle. */
export function dielectricF(cos, eta) {
  const c = Math.abs(cos);
  const g2 = eta * eta - 1 + c * c;
  if (g2 <= 0) return 1;
  const g = Math.sqrt(g2);
  const A = (g - c) / (g + c);
  const B = (c * (g + c) - 1) / (c * (g - c) + 1);
  return 0.5 * A * A * (1 + B * B);
}
export const f0Of = (ior) => ((ior - 1) / (ior + 1)) ** 2;
export const iorOf = (f0) => { const r = Math.sqrt(clamp(f0, 0, 0.99)); return (1 + r) / (1 - r); };
/** The share reflected over all directions together (Kulla and Conty's fit). */
export const meanF = (eta) => (eta < 1 ? 0.997118 + eta * (0.1014 - eta * (0.965241 + eta * 0.130607)) : (eta - 1) / (4.08567 + 1.00071 * eta));
export const conductorF = (n, k, cos) => {
  const c2 = cos * cos;
  const t = n * n + k * k;
  return ((t * c2 - 2 * n * cos + 1) / (t * c2 + 2 * n * cos + 1) + (t - 2 * n * cos + c2) / (t + 2 * n * cos + c2)) / 2;
};
const F5 = (6 / 7) ** 5;
/** Schlick's curve with a dip near the rim: what is taken off at cosine 1/7, per colour. */
export const rimDip = (f0, edge) => f0.map((x, k) => (x + (1 - x) * F5) * (7 / (F5 * (6 / 7))) * (1 - edge[k]));
export const rimF = (f0, dip, cos) => { const m = clamp(1 - cos, 0, 1); const m5 = m ** 5; return f0.map((x, k) => clamp(x + (1 - x) * m5 - dip[k] * cos * m5 * m, 0, 1)); };
const rimMean = (f0, dip) => f0.map((x, k) => clamp(mix(x, 1, 1 / 21) - dip[k] / 126, 0, 1));

// ─────────────── how the small mirrors lie

const lambdaOf = (kind, s) => {
  if (kind !== 'BECKMANN') return 0.5 * (Math.sqrt(1 + s) - 1);
  if (s < 0.39) return 0;
  const a = 1 / Math.sqrt(s);
  return ((0.396 * a - 1.259) * a + 1) / ((2.181 * a + 3.535) * a);
};
/** How much of the mirrors seen from direction (x, y, z) others hide. */
const lambda = (kind, ax, ay, x, y, z) => lambdaOf(kind, (ax * ax * x * x + ay * ay * y * y) / Math.max(1e-12, z * z));
/** How many mirrors are turned to (x, y, z). */
function density(kind, ax, ay, x, y, z) {
  const [hx, hy, z2] = [x / ax, y / ay, z * z];
  if (kind === 'BECKMANN') return z > 0 ? Math.exp(-(hx * hx + hy * hy) / z2) / (PI * ax * ay * z2 * z2) : 0;
  const q = hx * hx + hy * hy + z2;
  return 1 / (PI * ax * ay * q * q);
}
/** A mirror as often as it is seen from (x, y, z): Heitz's way for the long-tailed kind. */
function seenMirror(ax, ay, x, y, z, r1, r2) {
  const v = v3.norm([ax * x, ay * y, z]);
  const flat = v[0] * v[0] + v[1] * v[1];
  const a = flat > 1e-7 ? [-v[1] / Math.sqrt(flat), v[0] / Math.sqrt(flat), 0] : [1, 0, 0];
  const b = flat > 1e-7 ? v3.cross(v, a) : [0, 1, 0];
  const r = Math.sqrt(r1);
  const p = r * Math.cos(2 * PI * r2);
  const s = 0.5 * (1 + v[2]);
  const q = mix(Math.sqrt(Math.max(0, 1 - p * p)), r * Math.sin(2 * PI * r2), s);
  const w = Math.sqrt(Math.max(0, 1 - p * p - q * q));
  return v3.norm([ax * (a[0] * p + b[0] * q + v[0] * w), ay * (a[1] * p + b[1] * q + v[1] * w), Math.max(1e-9, a[2] * p + b[2] * q + v[2] * w)]);
}

// ─────────────── what many bounces add, summed over directions once

const radical = (i) => { let [x, f] = [0, 0.5]; for (let n = i; n; n >>= 1) { if (n & 1) x += f; f /= 2; } return x; };
const SIDE = 16;
const LOOKS = 192;
/** For a view over a surface: { all } that is reflected by mirrors that take nothing, { inside } the same weighed by how far `eta` stands above its least. */
function survey(rough, mu, eta = 0, through = false) {
  const a = Math.max(1e-3, rough * rough);
  const z = Math.max(0.01, mu);
  const x = Math.sqrt(1 - z * z);
  const own = lambda('GGX', a, a, x, 0, z);
  let [all, part] = [0, 0];
  for (let i = 0; i < LOOKS; i++) {
    const h = seenMirror(a, a, x, 0, z, (i + 0.5) / LOOKS, radical(i));
    const c = h[0] * x + h[2] * z;
    const F = eta ? dielectricF(c, eta) : 1;
    const up = 2 * c * h[2] - z;
    if (up > 0) { const g = (1 + own) / (1 + own + lambda('GGX', a, a, 2 * c * h[0] - x, 2 * c * h[1], up)); all += through ? g * F : g; part += g * F; }
    if (through && F < 1) {
      const ct = Math.sqrt(Math.max(0, 1 - (1 - c * c) / (eta * eta)));
      const d = [-x / eta + h[0] * (c / eta - ct), h[1] * (c / eta - ct), -z / eta + h[2] * (c / eta - ct)];
      if (d[2] < 0) all += ((1 - F) * (1 + own)) / (1 + own + lambda('GGX', a, a, d[0], d[1], d[2]));
    }
  }
  return { all: all / LOOKS, part: part / Math.max(1e-9, all) };
}
const tables = new Map();
function table(key, make) {
  let t = tables.get(key);
  if (!t) { if (tables.size > 256) tables.clear(); t = new Float64Array(SIDE * SIDE); for (let r = 0; r < SIDE; r++) for (let m = 0; m < SIDE; m++) t[r * SIDE + m] = make(r / (SIDE - 1), (m / (SIDE - 1)) ** 2); tables.set(key, t); }
  return t;
}
/** A table at a roughness and a cosine; its cosines lie closer together near the rim. */
function read(t, rough, mu) {
  const [y, x] = [clamp(rough, 0, 1) * (SIDE - 1), Math.sqrt(clamp(mu, 0, 1)) * (SIDE - 1)];
  const [j, i] = [Math.min(SIDE - 2, Math.floor(y)), Math.min(SIDE - 2, Math.floor(x))];
  const row = (k) => mix(t[k * SIDE + i], t[k * SIDE + i + 1], x - i);
  return mix(row(j), row(j + 1), y - j);
}
const overall = new Map();
/** The table's mean over all directions, by the cosine. */
function meanOf(key, t, rough) {
  let row = overall.get(t);
  if (!row) { row = Array.from({ length: SIDE }, (_, r) => { let sum = 0; for (let i = 0; i < 64; i++) sum += read(t, r / (SIDE - 1), (i + 0.5) / 64) * ((i + 0.5) / 64) * 2; return sum / 64; }); if (overall.size > 256) overall.clear(); overall.set(t, row); }
  const y = clamp(rough, 0, 1) * (SIDE - 1);
  const j = Math.min(SIDE - 2, Math.floor(y));
  return mix(row[j], row[j + 1], y - j);
}
/** What one bounce among the mirrors has to be multiplied by to make up for the light that takes several, per colour. */
export function manyBounces(rough, mu, colour, eta = 0) {
  const key = eta ? `G${eta.toFixed(2)}` : 'R';
  const t = table(key, (r, m) => Math.max(0.05, survey(r, m, eta ? Number(eta.toFixed(2)) || 1 : 0, Boolean(eta)).all));
  const E = read(t, rough, mu);
  const mean = meanOf(key, t, rough);
  const missing = (1 - E) / E;
  return colour.map((f) => 1 + ((f * mean) / (1 - f * (1 - mean))) * missing);
}
/** How far over a rough clear surface reflects more than its least, 0…1, all directions together. */
export function reflectShare(rough, mu, eta) {
  const e = Number(Math.max(1.001, eta < 1 ? 1 / eta : eta).toFixed(2)) || 1.01;
  const t = table(`S${e}`, (r, m) => { const f0 = f0Of(Math.max(1.005, e)); return clamp((survey(r, m, Math.max(1.005, e)).part - f0) / (1 - f0), 0, 1); });
  return read(t, rough, mu);
}

// ─────────────── one lobe

/** The frame of a surface seen from `view`: its axes, how rough it is along each, and the view in them. */
export function facets(n, view, { ax, ay = ax, tangent = null, kind = 'GGX' }) {
  let t = tangent ? v3.sub(tangent, v3.mul(n, v3.dot(n, tangent))) : null;
  t = t && v3.len(t) > 1e-6 ? v3.norm(t) : v3.norm(v3.cross(Math.abs(n[2]) < 0.99 ? [0, 0, 1] : [1, 0, 0], n));
  const b = v3.cross(n, t);
  const [x, y, z] = [v3.dot(view, t), v3.dot(view, b), Math.max(1e-5, v3.dot(view, n))];
  const a = [clamp(ax, 1e-3, 1), clamp(ay, 1e-3, 1)];
  return { n, t, b, kind, ax: a[0], ay: a[1], x, y, z, own: lambda(kind, a[0], a[1], x, y, z), flat: ax * ay <= 1e-8 };
}
/** Light mirrored from `view` to `light`, for mirrors that take nothing, and the cosine at the mirror: { k, c }. Null below the surface. */
export function mirrored(f, view, light) {
  const z = v3.dot(light, f.n);
  if (z <= 0) return null;
  const h = v3.norm(v3.add(view, light));
  const c = clamp(v3.dot(h, view), 0, 1);
  const [hx, hy, hz] = [v3.dot(h, f.t), v3.dot(h, f.b), v3.dot(h, f.n)];
  if (f.kind === 'SHIRLEY') {
    const [nx, ny] = [2 / (f.ax * f.ax) - 2, 2 / (f.ay * f.ay) - 2];
    const e = hz < 1 ? (nx * hx * hx + ny * hy * hy) / Math.max(1e-12, 1 - hz * hz) : 0;
    return { k: (z * Math.sqrt((nx + 1) * (ny + 1)) * Math.max(0, hz) ** e) / (8 * PI * Math.max(1e-6, c * Math.max(f.z, z))), c };
  }
  const D = density(f.kind, f.ax, f.ay, hx, hy, hz);
  return { k: D / (4 * f.z * (1 + f.own + lambda(f.kind, f.ax, f.ay, v3.dot(light, f.t), v3.dot(light, f.b), z))), c };
}
/** Light let through from `view` to `light` on the other side, `eta` being the body there against the one here: { k, c }. */
export function bentThrough(f, view, light, eta) {
  const z = v3.dot(light, f.n);
  if (z >= 0) return null;
  const sum = v3.mul(v3.add(v3.mul(light, eta), view), -1);
  const len = v3.len(sum);
  if (len < 1e-6) return null;
  const h = v3.mul(sum, 1 / len);
  const [ci, co, hz] = [v3.dot(h, view), v3.dot(h, light), v3.dot(h, f.n)];
  // With a thinner body beyond, the sum points the other way.
  const s = hz < 0 ? -1 : 1;
  if (ci * s <= 0 || co * s >= 0) return null;
  const a = Math.sqrt(f.ax * f.ay);
  const D = density(f.kind, a, a, Math.sqrt(Math.max(0, 1 - hz * hz)), 0, Math.abs(hz));
  const way = Math.sqrt(Math.max(0, 1 - z * z));
  return { k: (D * (eta / len) ** 2 * Math.abs(ci * co)) / (f.z * (1 + f.own + lambda(f.kind, a, a, way, 0, z))), c: ci * s };
}
/** A small mirror, as it is seen: { h, c, keep(direction) } with the share of light that gets away that way. */
export function drawMirror(f, view, r1, r2) {
  let h;
  let seen = true;
  if (f.flat) return { h: f.n, c: f.z, keep: () => 1 };
  if (f.kind === 'GGX') h = seenMirror(f.ax, f.ay, f.x, f.y, f.z, r1, r2);
  else {
    // As often as they lie so, weighed afterwards by how they are seen.
    seen = false;
    const turn = 2 * PI * r1;
    if (f.kind === 'BECKMANN') { const k = Math.sqrt(-Math.log(Math.max(1e-12, 1 - r2))); h = v3.norm([f.ax * k * Math.cos(turn), f.ay * k * Math.sin(turn), 1]); } else {
      const [nx, ny] = [2 / (f.ax * f.ax) - 2, 2 / (f.ay * f.ay) - 2];
      const phi = Math.atan2(Math.sqrt(nx + 1) * Math.sin(turn), Math.sqrt(ny + 1) * Math.cos(turn));
      const z = (1 - r2) ** (1 / (nx * Math.cos(phi) ** 2 + ny * Math.sin(phi) ** 2 + 1));
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      h = [s * Math.cos(phi), s * Math.sin(phi), z];
    }
  }
  const c = h[0] * f.x + h[1] * f.y + h[2] * f.z;
  if (c <= 0) return null;
  const world = v3.add(v3.add(v3.mul(f.t, h[0]), v3.mul(f.b, h[1])), v3.mul(f.n, h[2]));
  const keep = (d) => {
    const z = v3.dot(d, f.n);
    if (f.kind === 'SHIRLEY') return z > 0 ? z / Math.max(1e-6, Math.max(f.z, z)) : 0;
    const other = lambda(f.kind, f.ax, f.ay, v3.dot(d, f.t), v3.dot(d, f.b), z);
    return seen ? (1 + f.own) / (1 + f.own + other) : c / (f.z * Math.max(1e-6, h[2]) * (1 + f.own + other));
  };
  return { h: world, c, keep };
}
/** How often a ray seen along `view` is sent to `light` by the mirrors drawMirror draws, per solid angle; with `eta`, through them. Infinity where there is but one way. */
export function mirrorChance(f, view, light, eta = 0) {
  if (f.flat) return Infinity;
  const m = eta ? bentThrough(f, view, light, eta) : mirrored(f, view, light);
  if (!m || !(m.k > 0)) return 0;
  const z = v3.dot(light, f.n);
  // The light sent over the share that gets away (drawMirror's keep).
  if (f.kind === 'SHIRLEY' && !eta) return (m.k * Math.max(f.z, z)) / z;
  const [a, b] = eta ? [Math.sqrt(f.ax * f.ay), Math.sqrt(f.ax * f.ay)] : [f.ax, f.ay];
  const other = lambda(f.kind === 'SHIRLEY' ? 'GGX' : f.kind, a, b, v3.dot(light, f.t), v3.dot(light, f.b), z);
  if (f.kind === 'GGX') return (m.k * (1 + f.own + other)) / (1 + f.own);
  const h = v3.norm(eta ? v3.mul(v3.add(v3.mul(light, eta), view), -1) : v3.add(view, light));
  return (m.k * f.z * Math.max(1e-6, Math.abs(v3.dot(h, f.n))) * (1 + f.own + other)) / Math.max(1e-6, m.c);
}
/** The way a ray seen along `view` goes on behind a mirror, or null when all of it comes back. */
export function bend(view, h, c, eta) {
  const s = 1 - (1 - c * c) / (eta * eta);
  return s <= 0 ? null : v3.norm(v3.sub(v3.mul(h, c / eta - Math.sqrt(s)), v3.mul(view, 1 / eta)));
}

/** A bumped normal turned back far enough that a mirror on it does not look into the surface. */
export function liftNormal(flat, view, n) {
  const up = v3.dot(view, flat);
  const R = 2 * v3.dot(n, view) * v3.dot(n, flat) - up;
  const least = Math.min(0.9 * up, 0.01);
  if (up <= 0 || R >= least) return n;
  const side = v3.sub(n, v3.mul(flat, v3.dot(n, flat)));
  if (v3.len(side) < 1e-9) return n;
  const X = v3.norm(side);
  const ix = v3.dot(view, X);
  const a = ix * ix + up * up;
  const b = 2 * (a + up * least);
  const c = (least + up) ** 2;
  const root = Math.sqrt(Math.max(0, b * b - 4 * a * c));
  const z2 = (0.25 * (ix < 0 ? b + root : b - root)) / a;
  return v3.add(v3.mul(X, Math.sqrt(Math.max(0, 1 - z2))), v3.mul(flat, Math.sqrt(Math.max(0, z2))));
}

// ─────────────── sheen

const sheenAt = (part, mu, rough) => {
  const [x, y] = [clamp(mu, 0, 1) * 31, clamp(rough, 1e-3, 1) * 31];
  const [i, j] = [Math.min(30, Math.floor(x)), Math.min(30, Math.floor(y))];
  const at = (a, b) => SHEEN[part * 1024 + b * 32 + a];
  return mix(mix(at(i, j), at(i + 1, j), x - i), mix(at(i, j + 1), at(i + 1, j + 1), x - i), y - j);
};
/** Sheen of fine fibres seen from `view`: { albedo, at(light), draw(r1, r2) }, or null where there is none. */
export function fibres(n, view, rough) {
  const mu = v3.dot(n, view);
  const [a, b, albedo] = [0, 1, 2].map((p) => sheenAt(p, mu, rough));
  if (Math.abs(a) < 1e-5 || albedo < 1e-5) return null;
  const side = v3.sub(view, v3.mul(n, mu));
  const t = v3.len(side) > 1e-6 ? v3.norm(side) : v3.norm(v3.cross(Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], n));
  const s = v3.cross(n, t);
  return {
    albedo,
    at: (light) => { const z = v3.dot(light, n); if (z <= 0) return 0; const [x, y] = [v3.dot(light, t), v3.dot(light, s)]; const len = (a * x + b * z) ** 2 + (a * y) ** 2 + z * z; return (z * (a / len) ** 2) / PI; },
    draw: (r1, r2) => { const r = Math.sqrt(r1); const [x, y] = [r * Math.cos(2 * PI * r2), r * Math.sin(2 * PI * r2)]; const z = Math.sqrt(Math.max(0, 1 - r1)); const d = v3.norm([x - z * b, y, z * a]); return v3.add(v3.add(v3.mul(t, d[0]), v3.mul(s, d[1])), v3.mul(n, d[2])); },
  };
}
/** The older velvet: what it sends from one way to another. */
export function velvet(n, view, light, sigma) {
  const [nv, nl] = [v3.dot(n, view), v3.dot(n, light)];
  if (nv <= 1e-5 || nl <= 0) return 0;
  const h = v3.norm(v3.add(view, light));
  const [nh, vh] = [v3.dot(n, h), Math.abs(v3.dot(view, h))];
  if (Math.abs(nh) >= 1 - 1e-5 || vh < 1e-5) return 0;
  const k = Math.max(1e-5, nh / vh);
  const s2 = 1 - nh * nh;
  const inv = 1 / Math.max(0.01, sigma) ** 2;
  return (0.25 * ((Math.exp((-nh * nh * inv) / s2) * inv) / (PI * s2 * s2)) * Math.min(1, 2 * k * nv, 2 * k * nl)) / nv;
}

/** Sets of numbers of a metal's or plain mirror's curve that the other parts need. */
export const rimMeanF = rimMean;
