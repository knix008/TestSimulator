// The open sea: a tile of waves of every length, each travelling at the speed of its length. How tall each is comes from a spectrum of the wind and from
// dice of its own, so that the same sea comes back, on a coarser grid too, whatever else is set. The heights are set against the highest wave at time zero.
import { cloneMesh, createMesh } from './mesh.js';

const G = 9.81;
const TAU = 2 * Math.PI;

// ─────────────── Fourier sums of any length
const plans = new Map();
function planOf(n) {
  let plan = plans.get(n);
  if (plan) return plan;
  const steps = [];
  for (let rest = n, p = 2; rest > 1;) {
    if (rest % 4 === 0) { steps.push(4); rest /= 4; } else if (rest % p === 0) { steps.push(p); rest /= p; } else p = p * p > rest ? rest : p + 1;
  }
  const [cos, sin] = [new Float64Array(n), new Float64Array(n)];
  for (let i = 0; i < n; i++) { cos[i] = Math.cos((TAU * i) / n); sin[i] = Math.sin((TAU * i) / n); }
  plan = { steps, cos, sin, re: new Float64Array(n), im: new Float64Array(n), a: new Float64Array(Math.max(1, ...steps)), b: new Float64Array(Math.max(1, ...steps)) };
  if (plans.size > 8) plans.clear();
  plans.set(n, plan);
  return plan;
}
/** Σ x[k]·e^(2πi·jk/n) for a line of complex numbers, in place. */
function backward(re, im, n) {
  const { steps, cos, sin, a, b, ...more } = planOf(n);
  let [xr, xi, yr, yi] = [re, im, more.re, more.im];
  let done = 1;
  for (const p of steps) {
    const part = n / p;
    const turn = n / (done * p);
    for (let j = 0; j < part; j++) {
      const inner = j % done;
      for (let r = 0; r < p; r++) {
        const at = j + r * part;
        const w = inner * r * turn;
        a[r] = xr[at] * cos[w] - xi[at] * sin[w];
        b[r] = xr[at] * sin[w] + xi[at] * cos[w];
      }
      const to = (j - inner) * p + inner;
      if (p === 2) {
        yr[to] = a[0] + a[1]; yi[to] = b[0] + b[1]; yr[to + done] = a[0] - a[1]; yi[to + done] = b[0] - b[1];
      } else if (p === 4) {
        const sr = a[0] + a[2]; const si = b[0] + b[2]; const dr = a[0] - a[2]; const di = b[0] - b[2];
        const tr = a[1] + a[3]; const ti = b[1] + b[3]; const er = a[1] - a[3]; const ei = b[1] - b[3];
        yr[to] = sr + tr; yi[to] = si + ti;
        yr[to + done] = dr - ei; yi[to + done] = di + er;
        yr[to + 2 * done] = sr - tr; yi[to + 2 * done] = si - ti;
        yr[to + 3 * done] = dr + ei; yi[to + 3 * done] = di - er;
      } else {
        for (let s = 0; s < p; s++) {
          let u = a[0];
          let v = b[0];
          for (let r = 1; r < p; r++) { const w = ((r * s) % p) * part; u += a[r] * cos[w] - b[r] * sin[w]; v += a[r] * sin[w] + b[r] * cos[w]; }
          yr[to + s * done] = u; yi[to + s * done] = v;
        }
      }
    }
    done *= p;
    [xr, xi, yr, yi] = [yr, yi, xr, xi];
  }
  if (xr !== re) { re.set(xr); im.set(xi); }
}
/** Two real fields of m × m points from the waves of half their wave numbers (i, j ≤ m/2), in one go. */
function twoFields(A, B, m) {
  const half = (m >> 1) + 1;
  const lines = [A, B].map((F) => {
    const out = { re: F.re.slice(), im: F.im.slice() };
    const [r, i] = [new Float64Array(m), new Float64Array(m)];
    for (let j = 0; j < half; j++) {
      for (let k = 0; k < m; k++) { r[k] = out.re[k * half + j]; i[k] = out.im[k * half + j]; }
      backward(r, i, m);
      for (let k = 0; k < m; k++) { out.re[k * half + j] = r[k]; out.im[k * half + j] = i[k]; }
    }
    return out;
  });
  const [P, Q] = lines;
  const first = new Float64Array(m * m);
  const second = new Float64Array(m * m);
  const [r, i] = [new Float64Array(m), new Float64Array(m)];
  for (let k = 0; k < m; k++) {
    const row = k * half;
    r[0] = P.re[row]; i[0] = Q.re[row];
    for (let j = 1; j < half; j++) {
      const pr = P.re[row + j]; const pi = P.im[row + j]; const qr = Q.re[row + j]; const qi = Q.im[row + j];
      if (2 * j === m) { r[j] = pr; i[j] = qr; continue; }
      r[j] = pr - qi; i[j] = pi + qr;
      r[m - j] = pr + qi; i[m - j] = qr - pi;
    }
    backward(r, i, m);
    for (let j = 0; j < m; j++) { first[k * m + j] = r[j]; second[k * m + j] = i[j]; }
  }
  return [first, second];
}

// ─────────────── the dice of a wave
const rotl = (x, k) => (x << k) | (x >>> (32 - k));
/** One number from the two wave numbers of a wave (the last mixing of a well known hash for tables). */
function mixed(x, y) {
  let a = 0xdeadbeef + 8 + 13 | 0;
  let b = a;
  let c = a;
  a = (a + x) | 0; b = (b + y) | 0;
  c ^= b; c = (c - rotl(b, 14)) | 0; a ^= c; a = (a - rotl(c, 11)) | 0; b ^= a; b = (b - rotl(a, 25)) | 0; c ^= b; c = (c - rotl(b, 16)) | 0;
  a ^= c; a = (a - rotl(c, 4)) | 0; b ^= a; b = (b - rotl(a, 14)) | 0; c ^= b; c = (c - rotl(b, 24)) | 0;
  return c >>> 0;
}
/** Numbers from 0 to 1 off a counter of 48 bits, kept in two halves. */
function diceOf(seed) {
  let hi = (seed >>> 8) & 0xffffff;
  let lo = ((seed & 0xff) << 16) | 0x330e;
  return () => {
    const low = lo * 0xece66d + 11;
    hi = (hi * 0xece66d + lo * 0x5de + Math.floor(low / 0x1000000)) % 0x1000000;
    lo = low % 0x1000000;
    return (hi * 128 + (lo >>> 17)) / 0x80000000;
  };
}
function bell(dice) {
  for (;;) {
    const x = dice() * 2 - 1;
    const y = dice() * 2 - 1;
    const l = x * x + y * y;
    if (l > 0 && l < 1) return x * Math.sqrt((-2 * Math.log(l)) / l);
  }
}

// ─────────────── how tall the waves of a length are
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
/** The power of a wave of this many radians per metre, without its direction. */
function powerOf(s) {
  const wind = Math.max(1e-3, s.windSpeed);
  if (s.spectrum === 'PHILLIPS') {
    const longest = (wind * wind) / G;
    return (k) => Math.exp(-1 / (k * k * longest * longest) - k * k * s.waveScaleMin * s.waveScaleMin) / k ** 4;
  }
  const simple = s.spectrum === 'PIERSON_MOSKOWITZ';
  const peak = simple ? (0.877 * G) / wind : ((21.99113 * G) / wind) * ((G * Math.max(1e-3, s.fetch)) / Math.sqrt(wind)) ** -0.33;
  const sharp = Math.log(clamp(10 * s.sharpenPeak, 1, 6));
  return (k) => {
    const w = Math.sqrt(G * k * Math.tanh(k * s.depth));
    let p = Math.exp(-1.25 * (peak / w) ** 4) / w ** 5;
    if (simple) return p;
    const wide = (w <= peak ? 0.07 : 0.09) * peak;
    p *= Math.exp(sharp * Math.exp(-((w - peak) ** 2) / (2 * wide * wide)));
    // Waves that feel the ground break: less is left of the long ones.
    if (s.spectrum === 'TEXEL_MARSEN_ARSLOE') p *= 0.5 + 0.5 * Math.tanh(1.8 * (w * Math.sqrt(s.depth / G) - 1.125));
    return p;
  };
}

const seas = new Map();
/** What of a sea does not change with time: the waves, where each starts, and how high the highest is at time zero. */
function seaOf(s, m, size) {
  const key = JSON.stringify([m, size, s.seed, s.spectrum, s.windSpeed, s.waveScaleMin, s.fetch, s.sharpenPeak, s.depth, s.waveAlignment, s.windAngle, s.damping]);
  let sea = seas.get(key);
  if (sea) return sea;
  const half = (m >> 1) + 1;
  const n = m * half;
  const K = Float64Array.from({ length: m }, (_, i) => (TAU * (i <= m >> 1 ? i : i - (m - 1))) / size);
  const way = (s.windAngle * Math.PI) / 180;
  const [wx, wy] = [Math.cos(way), -Math.sin(way)];
  const narrow = 10 * clamp(s.waveAlignment, 0, 1);
  const turned = (d) => (d < 0 ? 1 - s.damping : 1);
  const along = !narrow ? () => 1
    : s.spectrum === 'PHILLIPS' ? (x, y, k) => { const d = (x * wx + y * wy) / k; return (Math.abs(d) * turned(d)) ** narrow; }
      // The others favour long waves the more, the more narrowly they go one way; those of shallow water twice.
      : (x, y, k) => { const d = (x * wx + y * wy) / (k * k); return (Math.abs(d) ** narrow * turned(d)) ** (s.spectrum === 'TEXEL_MARSEN_ARSLOE' ? 2 : 1); };
  const power = powerOf(s);
  sea = { m, half, K, ar: new Float64Array(n), ai: new Float64Array(n), br: new Float64Array(n), bi: new Float64Array(n), omega: new Float64Array(n), high: 0 };
  for (let i = 0; i < m; i++) for (let j = 0; j < half; j++) {
    const at = i * half + j;
    const k = Math.hypot(K[i], K[j]);
    if (!k) continue;
    const p = power(k);
    if (!(p > 0)) continue;
    const dice = diceOf((s.seed + mixed(Math.trunc(K[i] * 360) | 0, Math.trunc(K[j] * 360) | 0)) >>> 0);
    const [x, y] = [bell(dice), bell(dice)];
    const there = Math.sqrt((p * along(K[i], K[j], k)) / 2);
    const back = Math.sqrt((p * along(-K[i], -K[j], k)) / 2);
    sea.ar[at] = x * there; sea.ai[at] = y * there;
    sea.br[at] = x * back; sea.bi[at] = -y * back;
    sea.omega[at] = Math.sqrt(G * k * Math.tanh(k * s.depth));
  }
  const still = twoFields(waves(sea, 0, () => 1, 0), { re: new Float64Array(n), im: new Float64Array(n) }, m)[0];
  for (const h of still) sea.high = Math.max(sea.high, Math.abs(h));
  if (seas.size > 3) seas.delete(seas.keys().next().value);
  seas.set(key, sea);
  return sea;
}
/** The waves at a time, each times `factor(i, j, k)`, a quarter turn back with `turn` (−i·factor). */
function waves(sea, time, factor, turn) {
  const { m, half, K } = sea;
  const out = { re: new Float64Array(m * half), im: new Float64Array(m * half) };
  for (let i = 0; i < m; i++) for (let j = 0; j < half; j++) {
    const at = i * half + j;
    const k = Math.hypot(K[i], K[j]);
    if (!k) continue;
    const c = Math.cos(sea.omega[at] * time);
    const s = Math.sin(sea.omega[at] * time);
    const re = sea.ar[at] * c - sea.ai[at] * s + sea.br[at] * c + sea.bi[at] * s;
    const im = sea.ar[at] * s + sea.ai[at] * c - sea.br[at] * s + sea.bi[at] * c;
    const f = factor(K[i], K[j], k);
    if (turn) { out.re[at] = im * f; out.im[at] = -re * f; } else { out.re[at] = re * f; out.im[at] = im * f; }
  }
  return out;
}

/** What breaks where the surface is squeezed this much along x, along y and across: how much foam, and which way its spray flies. */
function breaking(s, a, b, c) {
  const root = Math.sqrt((a - b) ** 2 + 4 * c * c);
  const foam = clamp(s.foamCoverage - 0.005 - (a + b - root) / 2, 0, 1);
  if (!c) return { foam, spray: [0, 0, 0], lasts: 1 };
  const least = ((a + b + root) / 2 - a) / c;
  const slope = s.invertSpray ? ((a + b - root) / 2 - a) / c : least;
  const long = Math.hypot(1, slope);
  // Foam of the moment before lasts less where the way the surface is squeezed least runs across against y.
  return { foam, spray: [1 / long, 0, slope / long], lasts: 1 + Math.min(0, least / Math.hypot(1, least)) / 4 };
}
/**
 * The sea of a modifier at a time: { m, x, y, z, squeeze } with the way each of m × m points moves (x first: point i·m + j lies at x = i/m, y = j/m of the
 * tile), and how much the surface is squeezed there.
 */
export function seaAt(s, m, time) {
  const size = Math.max(1e-6, s.spatialSize * s.size);
  const sea = seaOf(s, m, s.spatialSize);
  const n = m * m;
  const unit = sea.high > 1e-30 ? s.waveScale / sea.high : 0;
  const none = { re: new Float64Array(m * sea.half), im: new Float64Array(m * sea.half) };
  const [height, x] = twoFields(waves(sea, time, () => 1, 0), s.choppiness ? waves(sea, time, (kx, ky, k) => kx / k, 1) : none, m);
  const out = { m, size, x, y: new Float64Array(n), z: height };
  let squeezed = null;
  if (s.useFoam) squeezed = waves(sea, time, (kx, ky, k) => (kx * kx) / k, 0);
  if (s.choppiness || squeezed) {
    const [y, a] = twoFields(s.choppiness ? waves(sea, time, (kx, ky, k) => ky / k, 1) : none, squeezed ?? none, m);
    out.y = y;
    if (squeezed) {
      const [b, c] = twoFields(waves(sea, time, (kx, ky, k) => (ky * ky) / k, 0), waves(sea, time, (kx, ky, k) => (kx * ky) / k, 0), m);
      // Only the first spectrum is in units in which waves are steep enough to break.
      const steep = s.spectrum === 'PHILLIPS' ? 0.005 * s.choppiness : 0;
      out.squeeze = [a, b, c].map((f) => f.map((x) => x * steep));
    }
  }
  for (let i = 0; i < n; i++) { out.x[i] *= unit * s.choppiness; out.y[i] *= unit * s.choppiness; out.z[i] *= -unit; }
  return out;
}

const DEFAULTS = {
  geometryMode: 'GENERATE', viewportResolution: 8, resolution: 8, repeatX: 1, repeatY: 1, size: 1, spatialSize: 50, waveScale: 1, windSpeed: 30, windAngle: 0, choppiness: 1, seed: 0, useFoam: false, foamCoverage: 0, spectrum: 'PHILLIPS',
  fetch: 120, sharpenPeak: 0, depth: 200, useSpray: false, invertSpray: false, waveScaleMin: 0.01, waveAlignment: 0, damping: 0.5,
};
/** The colours and layers of foam on a mesh. */
function foamed(mesh, s, broken) {
  if (!broken) return mesh;
  const foam = broken.map((b) => b.foam);
  if (s.lasting) mesh.foamLasts = broken.map((b) => b.lasts);
  if (s.foamWhitens ?? true) {
    mesh.foam = foam;
    mesh.colors = foam.map((v) => [0.2 + 0.8 * v, 0.4 + 0.6 * v, 0.55 + 0.45 * v]);
  }
  mesh.attributes = { ...mesh.attributes, [s.foamLayerName || 'foam']: foam, ...(s.useSpray ? { [s.sprayLayerName || 'spray']: broken.map((b) => b.spray) } : {}) };
  return mesh;
}
/** The modifier: tiles of sea in the place of the mesh, or the mesh moved as the sea it lies on. `time` in seconds. */
export function oceanOf(mesh, mod, time, render = false) {
  const s = { ...DEFAULTS, ...mod };
  const m = Math.max(1, Math.round(render ? s.resolution : s.viewportResolution)) ** 2;
  const sea = seaAt(s, m, time);
  const { size } = sea;
  if (s.geometryMode === 'DISPLACE') {
    const out = cloneMesh(mesh);
    const at = (field, p) => {
      const [u, v] = [(p[0] / size + 0.5) * m, (p[1] / size + 0.5) * m];
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [f, g] = [u - i, v - j];
      const w = (k) => ((k % m) + m) % m;
      const get = (a, b) => field[w(a) * m + w(b)];
      return (get(i, j) * (1 - f) + get(i + 1, j) * f) * (1 - g) + (get(i, j + 1) * (1 - f) + get(i + 1, j + 1) * f) * g;
    };
    out.verts = mesh.verts.map((p) => [p[0] + at(sea.x, p), p[1] + at(sea.y, p), p[2] + at(sea.z, p)]);
    const broken = sea.squeeze && mesh.verts.map((p) => breaking(s, ...sea.squeeze.map((f) => at(f, p))));
    return foamed(out, s, broken);
  }
  const [nx, ny] = [m * Math.max(1, Math.round(s.repeatX)), m * Math.max(1, Math.round(s.repeatY))];
  const [verts, broken] = [[], sea.squeeze && []];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const k = (i % m) * m + (j % m);
    verts.push([(i / m - 0.5) * size + sea.x[k], (j / m - 0.5) * size + sea.y[k], sea.z[k]]);
    broken?.push(breaking(s, ...sea.squeeze.map((f) => f[k])));
  }
  const [faces, uvs] = [[], []];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i;
    faces.push([a, a + 1, a + nx + 2, a + nx + 1]);
    uvs.push([[i / m, j / m], [(i + 1) / m, j / m], [(i + 1) / m, (j + 1) / m], [i / m, (j + 1) / m]]);
  }
  return foamed(createMesh(verts, faces, { uvs, smooth: true }), s, broken);
}
