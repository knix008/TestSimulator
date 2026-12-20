// Simplex and Gabor noise as scripts (OSL) know them, value for value.
// Ported from Open Shading Language, Copyright Contributors to the Open Shading Language project, BSD-3-Clause; its simplex noise is by
// Stefan Gustavson, public domain. Gabor noise after Lagae et al. 2009 and 2011.
import { hash4 } from './noisetex.js';

const rot = (x, k) => (x << k) | (x >>> (32 - k));
const scramble = (a, b = 0, c = 0) => {
  c ^= 0xdeadbeef;
  c = (c ^ b) - rot(b, 14) | 0; a = (a ^ c) - rot(c, 11) | 0; b = (b ^ a) - rot(a, 25) | 0;
  c = (c ^ b) - rot(b, 16) | 0; a = (a ^ c) - rot(c, 4) | 0; b = (b ^ a) - rot(a, 14) | 0;
  return (c ^ b) - rot(b, 24) | 0;
};
const WAYS2 = [[-1, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [0, -1], [0, 1], [1, -1]];
const WAYS3 = [[1, 0, 1], [0, 1, 1], [-1, 0, 1], [0, -1, 1], [1, 0, -1], [0, 1, -1], [-1, 0, -1], [0, -1, -1], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [0, 1, -1], [0, -1, -1]];
/** The 32 edges of a four-dimensional cube: the axis left out, then the signs of the other three. */
const WAYS4 = Array.from({ length: 32 }, (_, h) => { const signs = [h & 4, h & 2, h & 1].map((b) => (b ? -1 : 1)); signs.splice(h >> 3, 0, 0); return signs; });
const slope = (c, seed) => {
  if (c.length === 1) { const h = scramble(c[0], seed); const g = 1 + (h & 7); return [h & 8 ? -g : g]; }
  if (c.length === 2) return WAYS2[scramble(c[0], c[1], seed) & 7];
  if (c.length === 3) return WAYS3[scramble(c[0], c[1], scramble(c[2], seed)) & 15];
  return WAYS4[scramble(c[0], c[1], scramble(c[2], c[3], seed)) & 31];
};
const EVEN = [0, 0.36, 64, 68, 54];
/** −1…1, in one to four dimensions. */
export function simplexNoise(p, seed = 0) {
  const n = p.length;
  const skew = n === 1 ? 0 : (Math.sqrt(n + 1) - 1) / n;
  const back = n === 1 ? 0 : (1 - 1 / Math.sqrt(n + 1)) / n;
  const s = p.reduce((a, b) => a + b, 0) * skew;
  const cell = p.map((x) => Math.floor(x + s));
  const t = cell.reduce((a, b) => a + b, 0) * back;
  const x0 = p.map((x, i) => x - cell[i] + t);
  const order = x0.map((_, i) => i).sort((a, b) => x0[b] - x0[a] || b - a);
  const at = new Array(n).fill(0);
  let sum = 0;
  for (let c = 0; c <= n; c++) {
    if (c) at[order[c - 1]] = 1;
    let k = n === 1 ? 1 : 0.5;
    const d = x0.map((x, i) => x - at[i] + c * back);
    for (const x of d) k -= x * x;
    if (k <= 0) continue;
    const g = slope(cell.map((x, i) => x + at[i]), seed);
    let dot = 0;
    for (let i = 0; i < n; i++) dot += g[i] * d[i];
    sum += k ** 4 * dot;
  }
  return sum * EVEN[n];
}

const wrap = (x, period) => { const m = Math.max(1, Math.floor(period)); return x - m * Math.floor(x / m); };
/**
 * Waves strewn about, each fading from its middle. `anisotropic`: 0 run every way, 1 along `direction`, 2 every way in the XY plane.
 * Not smoothed for far away points: the picture's own samples do that.
 */
export function gaborNoise(p, { anisotropic = 0, direction = [1, 0, 0], bandwidth = 1, impulses = 16, period = null, seed = 0 } = {}) {
  const two = 2 ** Math.max(0.01, Math.min(100, bandwidth));
  const a = 2 * ((two - 1) / (two + 1)) * 2.128934;
  const radius = Math.sqrt(-Math.log(0.02) / Math.PI) / a;
  const many = Math.max(1, Math.min(32, impulses)) / (1.33333 * Math.PI);
  const none = Math.exp(-many);
  const x = [0, 1, 2].map((i) => (p[i] ?? 0) / radius);
  const low = x.map(Math.floor);
  let sum = 0;
  for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const c = [low[0] + i, low[1] + j, low[2] + k];
    const d = [x[0] - c[0], x[1] - c[1], x[2] - c[2]];
    const key = period ? c.map((q, n) => wrap(q, period[n] ?? 0)) : c;
    let state = hash4(key[0], key[1], key[2], seed) >>> 0 || 1;
    const next = () => { state = Math.imul(state, 3039177861) >>> 0; return state / 4294967295; };
    let count = 0;
    for (let t = next(); t > none; t *= next()) count++;
    for (let m = 0; m < count; m++) {
      const z = next();
      const y = next();
      const from = [radius * (d[0] - next()), radius * (d[1] - y), radius * (d[2] - z)];
      let way = direction;
      if (anisotropic === 0) { const turn = 2 * Math.PI * next(); const cos = -1 + 2 * next(); const sin = Math.sqrt(Math.max(0, 1 - cos * cos)); way = [Math.cos(turn) * sin, Math.sin(turn) * sin, cos]; } else if (anisotropic !== 1) { const turn = 2 * Math.PI * next(); const l = Math.hypot(...direction); way = [l * Math.cos(turn), l * Math.sin(turn), 0]; }
      const phase = 2 * Math.PI * next();
      const far = from[0] ** 2 + from[1] ** 2 + from[2] ** 2;
      if (far < radius * radius) sum += Math.exp(-Math.PI * a * a * far) * Math.cos(2 * Math.PI * (way[0] * from[0] + way[1] * from[1] + way[2] * from[2]) + phase);
    }
  }
  const spread = 1 / (4 * Math.SQRT2 * a ** 3);
  return (sum / Math.sqrt(many / radius ** 3)) * (0.5 / (3 * Math.sqrt(spread)));
}
