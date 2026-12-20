// Procedural textures by the numbers other suites use, so that a scene moved here keeps its patterns: Jenkins' lookup3 hash
// (public domain), Perlin gradient noise in one to four dimensions with five fractals, Voronoi with five features, white noise,
// waves, magic, bricks, checkers, gradients and Gabor noise. Plain numbers in, plain numbers out. Checked against Blender 4.5.

const bits = new DataView(new ArrayBuffer(4));
/** A number's bits as single precision. */
const fbits = (x) => { bits.setFloat32(0, x); return bits.getUint32(0); };
const rot = (x, k) => (x << k) | (x >>> (32 - k));
const START = 0xdeadbeef | 0;

function finish(a, b, c) {
  c ^= b; c = (c - rot(b, 14)) | 0;
  a ^= c; a = (a - rot(c, 11)) | 0;
  b ^= a; b = (b - rot(a, 25)) | 0;
  c ^= b; c = (c - rot(b, 16)) | 0;
  a ^= c; a = (a - rot(c, 4)) | 0;
  b ^= a; b = (b - rot(a, 14)) | 0;
  c ^= b; c = (c - rot(b, 24)) | 0;
  return c >>> 0;
}
export const hash1 = (x) => { const s = (START + 17) | 0; return finish((s + x) | 0, s, s); };
export const hash2 = (x, y) => { const s = (START + 21) | 0; return finish((s + x) | 0, (s + y) | 0, s); };
export const hash3 = (x, y, z) => { const s = (START + 25) | 0; return finish((s + x) | 0, (s + y) | 0, (s + z) | 0); };
export function hash4(x, y, z, w) {
  const s = (START + 29) | 0;
  let a = (s + x) | 0;
  let b = (s + y) | 0;
  let c = (s + z) | 0;
  a = (a - c) | 0; a ^= rot(c, 4); c = (c + b) | 0;
  b = (b - a) | 0; b ^= rot(a, 6); a = (a + c) | 0;
  c = (c - b) | 0; c ^= rot(b, 8); b = (b + a) | 0;
  a = (a - c) | 0; a ^= rot(c, 16); c = (c + b) | 0;
  b = (b - a) | 0; b ^= rot(a, 19); a = (a + c) | 0;
  c = (c - b) | 0; c ^= rot(b, 4); b = (b + a) | 0;
  return finish((a + w) | 0, b, c);
}
const UNIT = 1 / 4294967295;
/** One to four numbers to one in 0…1. */
export const rand1 = (x) => hash1(fbits(x)) * UNIT;
export const rand2 = (x, y) => hash2(fbits(x), fbits(y)) * UNIT;
export const rand3 = (x, y, z) => hash3(fbits(x), fbits(y), fbits(z)) * UNIT;
export const rand4 = (x, y, z, w) => hash4(fbits(x), fbits(y), fbits(z), fbits(w)) * UNIT;
/** The same for a point of 1…4 coordinates. */
export const randAt = (p) => (p.length === 1 ? rand1(p[0]) : p.length === 2 ? rand2(p[0], p[1]) : p.length === 3 ? rand3(p[0], p[1], p[2]) : rand4(p[0], p[1], p[2], p[3]));
/** A colour for a point of 1…4 coordinates. */
export function randColor(p) {
  if (p.length === 1) return [rand1(p[0]), rand2(p[0], 1), rand2(p[0], 2)];
  if (p.length === 2) return [rand2(p[0], p[1]), rand3(p[0], p[1], 1), rand3(p[0], p[1], 2)];
  if (p.length === 3) return [rand3(p[0], p[1], p[2]), rand4(p[0], p[1], p[2], 1), rand4(p[0], p[1], p[2], 2)];
  const [x, y, z, w] = p;
  return [rand4(x, y, z, w), rand4(z, x, w, y), rand4(w, z, y, x)];
}

// ─────────────── gradient noise
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const g1 = (h, x) => { const k = h & 15; const g = 1 + (k & 7); return (k & 8 ? -g : g) * x; };
const g2 = (h, x, y) => { const k = h & 7; const u = k < 4 ? x : y; const v = 2 * (k < 4 ? y : x); return (k & 1 ? -u : u) + (k & 2 ? -v : v); };
const g3 = (h, x, y, z) => { const k = h & 15; const u = k < 8 ? x : y; const v = k < 4 ? y : k === 12 || k === 14 ? x : z; return (k & 1 ? -u : u) + (k & 2 ? -v : v); };
const g4 = (h, x, y, z, w) => { const k = h & 31; const u = k < 24 ? x : y; const v = k < 16 ? y : z; const s = k < 8 ? z : w; return (k & 1 ? -u : u) + (k & 2 ? -v : v) + (k & 4 ? -s : s); };
const mix = (a, b, t) => a + (b - a) * t;
const wrapFar = (x) => x % 100000;

/** Perlin noise of a point of 1…4 coordinates, about −1…1. */
export function perlin(p) {
  const x = wrapFar(p[0]);
  const X = Math.floor(x);
  const fx = x - X;
  const u = fade(fx);
  if (p.length === 1) return mix(g1(hash1(X), fx), g1(hash1(X + 1), fx - 1), u) * 0.25;
  const y = wrapFar(p[1]);
  const Y = Math.floor(y);
  const fy = y - Y;
  const v = fade(fy);
  if (p.length === 2) return mix(mix(g2(hash2(X, Y), fx, fy), g2(hash2(X + 1, Y), fx - 1, fy), u), mix(g2(hash2(X, Y + 1), fx, fy - 1), g2(hash2(X + 1, Y + 1), fx - 1, fy - 1), u), v) * 0.6616;
  const z = wrapFar(p[2]);
  const Z = Math.floor(z);
  const fz = z - Z;
  const w = fade(fz);
  if (p.length === 3) {
    const at = (i, j, k) => g3(hash3(X + i, Y + j, Z + k), fx - i, fy - j, fz - k);
    return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v), mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w) * 0.982;
  }
  const q = wrapFar(p[3]);
  const W = Math.floor(q);
  const fw = q - W;
  const at = (i, j, k, l) => g4(hash4(X + i, Y + j, Z + k, W + l), fx - i, fy - j, fz - k, fw - l);
  const cell = (l) => mix(mix(mix(at(0, 0, 0, l), at(1, 0, 0, l), u), mix(at(0, 1, 0, l), at(1, 1, 0, l), u), v), mix(mix(at(0, 0, 1, l), at(1, 0, 1, l), u), mix(at(0, 1, 1, l), at(1, 1, 1, l), u), v), w);
  return mix(cell(0), cell(1), fade(fw)) * 0.8344;
}

export const FRACTALS = ['FBM', 'MULTIFRACTAL', 'RIDGED_MULTIFRACTAL', 'HYBRID_MULTIFRACTAL', 'HETERO_TERRAIN'];
const scaled = (p, k) => p.map((x) => x * k);

/** Layers of noise. Detail may end in a fraction: the last layer comes in gradually. */
export function fractal(point, { type = 'FBM', detail = 2, roughness = 0.5, lacunarity = 2, offset = 0, gain = 1, normalize = true } = {}) {
  const d = Math.max(0, Math.min(15, detail));
  const whole = Math.floor(d);
  const rest = d - whole;
  let p = point;
  if (type === 'FBM') {
    let [sum, amp, most, k] = [0, 1, 0, 1];
    for (let i = 0; i <= whole; i++) { sum += perlin(scaled(p, k)) * amp; most += amp; amp *= roughness; k *= lacunarity; }
    if (!rest) return normalize ? (0.5 * sum) / most + 0.5 : sum;
    const more = sum + perlin(scaled(p, k)) * amp;
    return normalize ? mix((0.5 * sum) / most + 0.5, (0.5 * more) / (most + amp) + 0.5, rest) : mix(sum, more, rest);
  }
  if (type === 'MULTIFRACTAL') {
    let [value, power] = [1, 1];
    for (let i = 0; i <= whole; i++) { value *= power * perlin(p) + 1; power *= roughness; p = scaled(p, lacunarity); }
    return rest ? value * (rest * power * perlin(p) + 1) : value;
  }
  if (type === 'HETERO_TERRAIN') {
    let power = roughness;
    let value = offset + perlin(p);
    p = scaled(p, lacunarity);
    for (let i = 1; i <= whole; i++) { value += (perlin(p) + offset) * power * value; power *= roughness; p = scaled(p, lacunarity); }
    return rest ? value + rest * (perlin(p) + offset) * power * value : value;
  }
  if (type === 'HYBRID_MULTIFRACTAL') {
    let [power, value, weight] = [1, 0, 1];
    for (let i = 0; weight > 0.001 && i <= whole; i++) {
      weight = Math.min(1, weight);
      const signal = (perlin(p) + offset) * power;
      power *= roughness;
      value += weight * signal;
      weight *= gain * signal;
      p = scaled(p, lacunarity);
    }
    return rest && weight > 0.001 ? value + rest * Math.min(1, weight) * (perlin(p) + offset) * power : value;
  }
  let power = roughness;
  let signal = (offset - Math.abs(perlin(p))) ** 2;
  let value = signal;
  for (let i = 1; i <= whole; i++) {
    p = scaled(p, lacunarity);
    const weight = Math.max(0, Math.min(1, signal * gain));
    signal = (offset - Math.abs(perlin(p))) ** 2 * weight;
    value += signal * power;
    power *= roughness;
  }
  return value;
}

/** Far, fixed shifts that make one noise look like several. */
const shift = (seed, n) => (n === 1 ? [100 + rand1(seed) * 100] : Array.from({ length: n }, (_, k) => 100 + rand2(seed, k) * 100));
const SHIFTS = new Map();
const shifted = (p, seed) => {
  const key = seed * 8 + p.length;
  let s = SHIFTS.get(key);
  if (!s) { s = shift(seed, p.length); SHIFTS.set(key, s); }
  return p.map((x, k) => x + s[k]);
};

/** The noise texture: [value, colour]. `p` has already been scaled. */
export function noiseTexture(point, { distortion = 0, color = true, ...layers } = {}) {
  const n = point.length;
  const p = distortion ? point.map((x, k) => x + perlin(shifted(point, k)) * distortion) : point;
  const opts = { ...layers, roughness: Math.max(0, layers.roughness ?? 0.5) };
  const value = fractal(p, opts);
  return [value, color ? [value, fractal(shifted(p, n), opts), fractal(shifted(p, n + 1), opts)] : null];
}

/** White noise of a point of 1…4 coordinates: [value, colour]. */
export const whiteNoise = (p) => [randAt(p), randColor(p)];

// ─────────────── Voronoi
const jitter = (c) => {
  if (c.length === 1) return [rand1(c[0])];
  if (c.length === 2) return [rand2(c[0], c[1]), rand3(c[0], c[1], 1)];
  if (c.length === 3) return [rand3(c[0], c[1], c[2]), rand4(c[0], c[1], c[2], 1), rand4(c[0], c[1], c[2], 2)];
  const [x, y, z, w] = c;
  return [rand4(x, y, z, w), rand4(w, x, y, z), rand4(z, w, x, y), rand4(y, z, w, x)];
};
const DISTANCE = {
  EUCLIDEAN: (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) ** 2; return Math.sqrt(s); },
  MANHATTAN: (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s += Math.abs(a[k] - b[k]); return s; },
  CHEBYCHEV: (a, b) => { let s = 0; for (let k = 0; k < a.length; k++) s = Math.max(s, Math.abs(a[k] - b[k])); return s; },
  MINKOWSKI: (a, b, e) => { let s = 0; for (let k = 0; k < a.length; k++) s += Math.abs(a[k] - b[k]) ** e; return s ** (1 / e); },
};
export const VORONOI_FEATURES = ['F1', 'F2', 'SMOOTH_F1', 'DISTANCE_TO_EDGE', 'N_SPHERE_RADIUS'];
export const VORONOI_METRICS = Object.keys(DISTANCE);
const aroundCache = new Map();
/** Every cell offset within `r` in n dimensions, in the order x fastest. */
function around(n, r) {
  const key = n * 8 + r;
  let list = aroundCache.get(key);
  if (!list) {
    list = [[]];
    for (let d = 0; d < n; d++) { const next = []; for (let i = -r; i <= r; i++) for (const c of list) next.push([...c, i]); list = next; }
    aroundCache.set(key, list);
  }
  return list;
}

function cellPoint(cell, off, randomness) {
  const c = cell.map((x, k) => x + off[k]);
  const j = jitter(c);
  return { id: c, at: off.map((o, k) => o + j[k] * randomness) };
}

/** One layer: { distance, color, position } about the cell the point lies in. `p` scaled. */
function voronoiLayer(p, { feature, metric, exponent, randomness, smoothness }) {
  const n = p.length;
  const cell = p.map(Math.floor);
  const local = p.map((x, k) => x - cell[k]);
  const measure = n === 1 ? DISTANCE.MANHATTAN : DISTANCE[metric] ?? DISTANCE.EUCLIDEAN;
  if (feature === 'F1') {
    let best = null;
    let least = Infinity;
    for (const off of around(n, 1)) { const q = cellPoint(cell, off, randomness); const d = measure(q.at, local, exponent); if (d < least) { least = d; best = q; } }
    return { distance: least, color: randColor(best.id), position: best.at.map((x, k) => x + cell[k]) };
  }
  if (feature === 'F2') {
    let [a, b] = [null, null];
    let [da, db] = [Infinity, Infinity];
    for (const off of around(n, 1)) {
      const q = cellPoint(cell, off, randomness);
      const d = measure(q.at, local, exponent);
      if (d < da) { db = da; b = a; da = d; a = q; } else if (d < db) { db = d; b = q; }
    }
    return { distance: db, color: randColor(b.id), position: b.at.map((x, k) => x + cell[k]) };
  }
  // Smooth F1: every near cell takes a share.
  const s = Math.max(1e-6, smoothness);
  let dist = 0;
  let color = [0, 0, 0];
  let position = p.map(() => 0);
  let h = -1;
  for (const off of around(n, 2)) {
    const q = cellPoint(cell, off, randomness);
    const d = measure(q.at, local, exponent);
    let t = h === -1 ? 1 : Math.max(0, Math.min(1, 0.5 + (0.5 * (dist - d)) / s));
    t = t * t * (3 - 2 * t);
    h = t;
    let fix = s * t * (1 - t);
    dist = mix(dist, d, t) - fix;
    fix /= 1 + 3 * s;
    const c = randColor(q.id);
    color = color.map((x, k) => mix(x, c[k], t) - fix);
    position = position.map((x, k) => mix(x, q.at[k], t) - fix);
  }
  return { distance: dist, color, position: position.map((x, k) => x + cell[k]) };
}

function voronoiEdge(p, randomness) {
  const n = p.length;
  const cell = p.map(Math.floor);
  const local = p.map((x, k) => x - cell[k]);
  if (n === 1) {
    const mid = cellPoint(cell, [0], randomness).at[0];
    const left = cellPoint(cell, [-1], randomness).at[0];
    const right = cellPoint(cell, [1], randomness).at[0];
    return Math.min(Math.abs((mid + left) / 2 - local[0]), Math.abs((mid + right) / 2 - local[0]));
  }
  let least = Infinity;
  let near = null;
  for (const off of around(n, 1)) { const to = cellPoint(cell, off, randomness).at.map((x, k) => x - local[k]); const d = to.reduce((a, x) => a + x * x, 0); if (d < least) { least = d; near = to; } }
  least = Infinity;
  for (const off of around(n, 1)) {
    const to = cellPoint(cell, off, randomness).at.map((x, k) => x - local[k]);
    const side = to.map((x, k) => x - near[k]);
    const len2 = side.reduce((a, x) => a + x * x, 0);
    if (len2 <= 0.0001) continue;
    const len = Math.sqrt(len2);
    let d = 0;
    for (let k = 0; k < n; k++) d += ((to[k] + near[k]) / 2) * (side[k] / len);
    least = Math.min(least, d);
  }
  return least;
}

function voronoiSphere(p, randomness) {
  const n = p.length;
  const cell = p.map(Math.floor);
  const local = p.map((x, k) => x - cell[k]);
  const E = DISTANCE.EUCLIDEAN;
  let best = null;
  let least = Infinity;
  for (const off of around(n, 1)) { const q = cellPoint(cell, off, randomness); const d = E(q.at, local); if (d < least) { least = d; best = { off, at: q.at }; } }
  let near = Infinity;
  for (const step of around(n, 1)) {
    if (step.every((x) => x === 0)) continue;
    const q = cellPoint(cell, step.map((x, k) => x + best.off[k]), randomness);
    near = Math.min(near, E(q.at, best.at));
  }
  return near / 2;
}

/** The Voronoi texture: { distance, color, position, radius }. `point` not yet scaled; position comes back unscaled. */
export function voronoiTexture(point, { scale = 5, feature = 'F1', metric = 'EUCLIDEAN', detail = 0, roughness = 0.5, lacunarity = 2, smoothness = 1, exponent = 0.5, randomness = 1, normalize = false } = {}) {
  const p = point.map((x) => x * scale);
  const r = Math.max(0, Math.min(1, randomness));
  if (feature === 'N_SPHERE_RADIUS') return { radius: voronoiSphere(p, r) };
  const d = Math.max(0, Math.min(15, detail));
  const rough = Math.max(0, Math.min(1, roughness));
  const whole = Math.ceil(d);
  if (feature === 'DISTANCE_TO_EDGE') {
    let amp = 1;
    let most = 0.5 + 0.5 * r;
    let dist = 8;
    let k = 1;
    for (let i = 0; i <= whole; i++) {
      const here = voronoiEdge(p.map((x) => x * k), r);
      if (d === 0 || rough === 0) { dist = here; break; }
      if (i <= d) { most = mix(most, (0.5 + 0.5 * r) / k, amp); dist = mix(dist, Math.min(dist, here / k), amp); k *= lacunarity; amp *= rough; } else {
        const rest = d - Math.floor(d);
        if (rest) { most = mix(most, mix(most, (0.5 + 0.5 * r) / k, amp), rest); dist = mix(dist, mix(dist, Math.min(dist, here / k), amp), rest); }
      }
    }
    return { distance: normalize ? dist / most : dist };
  }
  const opts = { feature, metric, exponent: exponent || 1e-3, randomness: r, smoothness: Math.max(0, Math.min(1, smoothness)) / 2 };
  if (feature === 'SMOOTH_F1' && smoothness <= 0) opts.feature = 'F1';
  const far = (() => { const top = p.map(() => 0.5 + 0.5 * r); return (p.length === 1 ? DISTANCE.MANHATTAN : DISTANCE[metric] ?? DISTANCE.EUCLIDEAN)(top, p.map(() => 0), opts.exponent) * (feature === 'F2' ? 2 : 1); })();
  let [amp, most, k] = [1, 0, 1];
  let out = { distance: 0, color: [0, 0, 0], position: p.map(() => 0) };
  const undo = (x) => (scale ? x / scale : 0);
  for (let i = 0; i <= whole; i++) {
    const o = voronoiLayer(p.map((x) => x * k), opts);
    if (d === 0 || rough === 0) { most = 1; out = o; break; }
    if (i <= d) {
      most += amp;
      out = { distance: out.distance + o.distance * amp, color: out.color.map((x, c) => x + o.color[c] * amp), position: out.position.map((x, c) => mix(x, o.position[c] / k, amp)) };
      k *= lacunarity;
      amp *= rough;
    } else {
      const rest = d - Math.floor(d);
      if (rest) {
        most = mix(most, most + amp, rest);
        out = { distance: mix(out.distance, out.distance + o.distance * amp, rest), color: out.color.map((x, c) => mix(x, x + o.color[c] * amp, rest)), position: out.position.map((x, c) => mix(x, mix(x, o.position[c] / k, amp), rest)) };
      }
    }
  }
  if (normalize) { out.distance /= most * far; out.color = out.color.map((x) => x / most); }
  return { distance: out.distance, color: out.color, position: out.position.map(undo) };
}

// ─────────────── patterns
const nudge = (x) => (x + 0.000001) * 0.999999;

export function waveTexture(point, { type = 'BANDS', bands = 'X', rings = 'X', profile = 'SIN', distortion = 0, detail = 2, detailScale = 1, detailRoughness = 0.5, phase = 0 } = {}) {
  const p = point.map(nudge);
  let n;
  if (type === 'BANDS') n = bands === 'X' ? p[0] * 20 : bands === 'Y' ? p[1] * 20 : bands === 'Z' ? p[2] * 20 : (p[0] + p[1] + p[2]) * 10;
  else n = Math.hypot(rings === 'X' ? 0 : p[0], rings === 'Y' ? 0 : p[1], rings === 'Z' ? 0 : p[2]) * 20;
  n += phase;
  if (distortion) n += distortion * (fractal(p.map((x) => x * detailScale), { detail, roughness: detailRoughness }) * 2 - 1);
  if (profile === 'SIN') return 0.5 + 0.5 * Math.sin(n - Math.PI / 2);
  n /= 2 * Math.PI;
  return profile === 'SAW' ? n - Math.floor(n) : Math.abs(n - Math.floor(n + 0.5)) * 2;
}

export function magicTexture(point, depth = 2, distortion = 1) {
  const p = point.map((x) => x % (2 * Math.PI));
  let x = Math.sin((p[0] + p[1] + p[2]) * 5);
  let y = Math.cos((-p[0] + p[1] - p[2]) * 5);
  let z = -Math.cos((-p[0] - p[1] + p[2]) * 5);
  let d = distortion;
  if (depth > 0) {
    x *= d; y *= d; z *= d;
    y = -Math.cos(x - y + z) * d;
    if (depth > 1) x = Math.cos(x - y - z) * d;
    if (depth > 2) z = Math.sin(-x - y - z) * d;
    if (depth > 3) x = -Math.cos(-x + y - z) * d;
    if (depth > 4) y = -Math.sin(-x + y + z) * d;
    if (depth > 5) y = -Math.cos(-x + y + z) * d;
    if (depth > 6) x = Math.cos(x + y + z) * d;
    if (depth > 7) z = Math.sin(x + y - z) * d;
    if (depth > 8) x = -Math.cos(-x - y + z) * d;
    if (depth > 9) y = -Math.sin(x - y + z) * d;
  }
  if (d !== 0) { d *= 2; x /= d; y /= d; z /= d; }
  return [0.5 - x, 0.5 - y, 0.5 - z];
}

/** Bricks: [how much mortar, the brick's shade 0…1]. */
export function brickTexture(p, { mortar = 0.02, smooth = 0.1, bias = 0, width = 0.5, height = 0.25, offset = 0.5, offsetEvery = 2, squash = 1, squashEvery = 2 } = {}) {
  const row = Math.floor(p[1] / height);
  let w = width;
  let off = 0;
  const mod = (a, b) => a - b * Math.trunc(a / b);
  if (offsetEvery && squashEvery) { w *= mod(row, squashEvery) ? 1 : squash; off = mod(row, offsetEvery) ? 0 : w * offset; }
  const col = Math.floor((p[0] + off) / w);
  const [x, y] = [p[0] + off - w * col, p[1] - height * row];
  let n = (((row << 16) + (col & 0xffff)) + 1013) & 0x7fffffff;
  n = (n >> 13) ^ n;
  const nn = (Math.imul(n, (Math.imul(Math.imul(n, n), 60493) + 19990303) | 0) + 1376312589) & 0x7fffffff;
  const tint = Math.max(0, Math.min(1, (0.5 * nn) / 1073741824 + bias));
  let edge = Math.min(x, y, w - x, height - y);
  if (edge >= mortar) return [0, tint];
  if (smooth === 0) return [1, tint];
  edge = 1 - edge / mortar;
  const t = edge / smooth;
  return [edge < smooth ? t * t * (3 - 2 * t) : 1, tint];
}

export const checkerAt = (p) => { const [x, y, z] = p.map((v) => Math.abs(Math.floor(nudge(v))) % 2); return (x === y) === (z === 1); };

export const GRADIENTS = ['LINEAR', 'QUADRATIC', 'EASING', 'DIAGONAL', 'SPHERICAL', 'QUADRATIC_SPHERE', 'RADIAL'];
export function gradientTexture([x, y, z], type = 'LINEAR') {
  if (type === 'QUADRATIC') return Math.max(x, 0) ** 2;
  if (type === 'EASING') { const r = Math.max(0, Math.min(1, x)); return r * r * (3 - 2 * r); }
  if (type === 'DIAGONAL') return (x + y) / 2;
  if (type === 'RADIAL') return Math.atan2(y, x) / (2 * Math.PI) + 0.5;
  if (type === 'SPHERICAL' || type === 'QUADRATIC_SPHERE') { const r = Math.max(0.999999 - Math.hypot(x, y, z), 0); return type === 'SPHERICAL' ? r : r * r; }
  return x;
}

// ─────────────── Gabor noise (Lagae et al. 2009, with Tavernier's phasor reading)
const IMPULSES = 8;
export function gaborTexture(point, { kind = '2D', scale = 5, frequency = 2, anisotropy = 1, orientation = Math.PI / 4, direction = [Math.SQRT2, Math.SQRT2, 0] } = {}) {
  const flat = kind === '2D';
  const p = (flat ? point.slice(0, 2) : point).map((x) => x * scale);
  const iso = 1 - Math.max(0, Math.min(1, anisotropy));
  const f = Math.max(0.001, frequency);
  const len = Math.hypot(...direction) || 1;
  const dir = direction.map((x) => x / len);
  const cell = p.map(Math.floor);
  const local = p.map((x, k) => x - cell[k]);
  const sum = [0, 0];
  for (const off of around(flat ? 2 : 3, 1)) {
    const c = cell.map((x, k) => x + off[k]);
    const q = local.map((x, k) => x - off[k]);
    for (let i = 0; i < IMPULSES; i++) {
      let turn;
      let centre;
      let weight;
      let o;
      if (flat) {
        turn = (rand3(c[0], c[1], i * 3) - 0.5) * Math.PI;
        centre = [rand3(c[0], c[1], i * 3 + 1), rand3(i * 3 + 1, c[0], c[1])];
        weight = rand3(c[0], c[1], i * 3 + 2) < 0.5 ? -1 : 1;
        o = orientation + turn * iso;
      } else {
        const r4 = (k) => rand4(c[0], c[1], c[2], k);
        centre = [r4(i * 3 + 1), rand4(c[2], c[0], i * 3 + 1, c[1]), rand4(i * 3 + 1, c[2], c[1], c[0])];
        weight = r4(i * 3 + 2) < 0.5 ? -1 : 1;
        if (anisotropy >= 1) o = dir;
        else {
          const incl = Math.acos(Math.max(-1, Math.min(1, dir[2]))) + r4(i * 3) * Math.PI * iso;
          const az = Math.sign(dir[1] || 1) * Math.acos(Math.max(-1, Math.min(1, dir[0] / (Math.hypot(dir[0], dir[1]) || 1)))) + rand4(c[2], c[0], i * 3, c[1]) * Math.PI * iso;
          o = [Math.sin(incl) * Math.cos(az), Math.sin(incl) * Math.sin(az), Math.cos(incl)];
        }
      }
      const d = q.map((x, k) => x - centre[k]);
      const d2 = d.reduce((a, x) => a + x * x, 0);
      if (d2 >= 1) continue;
      const wave = flat ? d[0] * Math.cos(o) + d[1] * Math.sin(o) : d[0] * o[0] + d[1] * o[1] + d[2] * o[2];
      const env = Math.exp(-Math.PI * d2) * (0.5 + 0.5 * Math.cos(Math.PI * d2)) * weight;
      const a = 2 * Math.PI * f * wave;
      sum[0] += env * Math.cos(a);
      sum[1] += env * Math.sin(a);
    }
  }
  // Three standard deviations to each side of the sum, so that the value falls in 0…1.
  const spread = flat ? Math.sqrt(0.5 * IMPULSES * 0.25) : Math.sqrt(0.5 * IMPULSES * (1 / (4 * Math.SQRT2)));
  const value = (sum[1] / (6 * spread)) * 0.5 + 0.5;
  return { value, phase: (Math.atan2(sum[1], sum[0]) + Math.PI) / (2 * Math.PI), intensity: Math.hypot(sum[0], sum[1]) / (6 * spread) };
}
