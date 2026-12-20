// The noises that textures are made of. The numbers they start from (which way each corner leans, where the points of the cells lie, and the order in
// which both are drawn) were measured from the outside, by asking the reference for its noise at chosen places, so that the same settings give the same
// pattern.

const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const numbers = (text) => new Float32Array(bytes(text).buffer);
/** The order of cells and of the corners of Blender Original. */
export const ORDER = bytes('oqAZO/jrqu7zHGcoHe0A3pUu3D86gjVNbLo20PYMeTLRWfQIi2OJL7i0l4PyjxjHURRlh0ggQqiAtUATsiJ+V7x/a52GTMjbfNUlTlpVdFDNs3q7w8u24uTs/ZgLltOeXKFk8YFh4cQkckmMkEuENDireMofAdeTEcFYqTH5RG2/M5xfCZSjhQbGmh57RhUwJysbcTxb1m9irE/CwA6xI6ffR7B3aQXp5ud2cw/+bptW7xKlN/yu2QOO3RC5zsmN2iq9aBefvtQKzNLoQz1wtwJ9mdgNYIoELD6S5a9TB+AppsXj9fdKQSZqFl5SLSGt8JH/6lT6ZhpFOc91pIj7XQ==');
/** The order of the corners of Original Perlin. */
const PERLIN_ORDER = bytes('oqAZO/jrqu7zHGcoHe0A3pUu3D86gjVNbLo20PYMeTLRWfQIi2OJL7i0l4PyjxjHURRlh0ggQqiAtUATsiJ+V7x/a52GTMjbfNUlTlpVdFDNs3q7w8u24uTs/ZgLltOeXKFk8YFh4cQkckmMkEuENDireMofAdeTEcFYqTH5RG2/M5xfCZSjhQbGmh57RhUwJysbcTxb1m9irE/CwA6xI6ffR7B3aQXp5ud2cw/+bptW7xKlN/yu2QOO3RC5zsmN2iq9aBefvtQKzNLoQz1wtwJ9mdgNYIoELD6S5a9TB+AppsXj9fdKQSZqFl5SLSGt8JH/6lT6ZhpFOc91pIj7XQ==');
/** Which way a corner leans, three numbers each. */
const LEANS = numbers(
  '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');
/** Where the point of a cell lies in it, 0…1, three numbers each. */
const POINTS = numbers(
  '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');

const { floor, abs, sqrt, max, min } = Math;
const ease = (t) => t * t * (3 - 2 * t);
const cornerOf = (order, x, y, z) => order[(order[(order[x & 255] + y) & 255] + z) & 255];
/** Corners that lean, blended: what the first two noises share. `drawn(x, y, z)`: which of the 256 ways a corner leans. */
function leaning(x, y, z, drawn) {
  const [i, j, k] = [floor(x), floor(y), floor(z)];
  const [u, v, w] = [x - i, y - j, z - k];
  const [su, sv, sw] = [ease(u), ease(v), ease(w)];
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
    const at = drawn(i + a, j + b, k + d) * 3;
    sum += (a ? su : 1 - su) * (b ? sv : 1 - sv) * (d ? sw : 1 - sw) * (LEANS[at] * (u - a) + LEANS[at + 1] * (v - b) + LEANS[at + 2] * (w - d));
  }
  return sum;
}
const original = (x, y, z) => max(0, min(1, 0.5 + leaning(x, y, z, (a, b, c) => cornerOf(ORDER, a, b, c))));
const far = (x) => Math.fround(Math.fround(x) + 10000);
const perlin = (x, y, z) => 0.5 + 0.75 * leaning(far(x), far(y), far(z), (a, b, c) => (PERLIN_ORDER[(PERLIN_ORDER[a & 255] + b) & 255] + c) & 255);

function improved(x, y, z) {
  const [i, j, k] = [floor(x), floor(y), floor(z)];
  const [u, v, w] = [x - i, y - j, z - k];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const [su, sv, sw] = [fade(u), fade(v), fade(w)];
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
    const h = cornerOf(ORDER, i + a, j + b, k + d) & 15;
    const [p, q, r] = [u - a, v - b, w - d];
    const first = h < 8 ? p : q;
    const second = h < 4 ? q : h === 12 || h === 14 ? p : r;
    sum += (a ? su : 1 - su) * (b ? sv : 1 - sv) * (d ? sw : 1 - sw) * ((h & 1 ? -first : first) + (h & 2 ? -second : second));
  }
  return 0.5 + 0.5 * sum;
}

/** How far apart two points are, by the three differences. */
export const METRICS = {
  DISTANCE: (x, y, z) => sqrt(x * x + y * y + z * z), DISTANCE_SQUARED: (x, y, z) => x * x + y * y + z * z,
  MANHATTAN: (x, y, z) => abs(x) + abs(y) + abs(z), CHEBYCHEV: (x, y, z) => max(abs(x), abs(y), abs(z)),
  MINKOVSKY_HALF: (x, y, z) => (sqrt(abs(x)) + sqrt(abs(y)) + sqrt(abs(z))) ** 2, MINKOVSKY_FOUR: (x, y, z) => sqrt(sqrt(x ** 4 + y ** 4 + z ** 4)),
  MINKOVSKY: (x, y, z, e) => (abs(x) ** e + abs(y) ** e + abs(z) ** e) ** (1 / e),
};
/** The point of a cell, as the start of its three numbers in POINTS. Cells count z first. */
const pointOf = (i, j, k) => cornerOf(ORDER, k, j, i) * 3;
/** The four nearest points: { far: their distances, near first, at: where they are, three numbers each }. Used again by the next call. */
const found = { far: new Float64Array(4), at: new Float64Array(12) };
export function cells(x, y, z, metric = 'DISTANCE', exponent = 2.5) {
  const { far, at } = found;
  far.fill(1e10);
  const distance = METRICS[metric] ?? METRICS.DISTANCE;
  const [i, j, k] = [floor(x), floor(y), floor(z)];
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (let c = k - 1; c <= k + 1; c++) {
    const p = pointOf(a, b, c);
    const [px, py, pz] = [POINTS[p] + a, POINTS[p + 1] + b, POINTS[p + 2] + c];
    const d = distance(x - px, y - py, z - pz, exponent);
    let n = 0;
    while (n < 4 && d >= far[n]) n++;
    if (n > 3) continue;
    for (let m = 3; m > n; m--) { far[m] = far[m - 1]; at.copyWithin(m * 3, (m - 1) * 3, m * 3); }
    far[n] = d; at[n * 3] = px; at[n * 3 + 1] = py; at[n * 3 + 2] = pz;
  }
  return found;
}

const nudged = (x) => floor((x + 0.000001) * 1.00001);
/** One number for a whole cell, 0…1. */
function cell(x, y, z) {
  let n = (nudged(x) + Math.imul(nudged(y), 1301) + Math.imul(nudged(z), 314159)) | 0;
  n ^= n << 13;
  return ((Math.imul(n, (Math.imul(Math.imul(n, n), 15731) + 789221) | 0) + 1376312589) >>> 0) / 4294967296;
}
/** Three numbers for a whole cell. */
export function cellColour(x, y, z) { const p = pointOf(nudged(x), nudged(y), nudged(z)); return [POINTS[p], POINTS[p + 1], POINTS[p + 2]]; }

const plain = (n) => (x, y, z) => cells(x, y, z).far[n];
/** Every noise as a number of a place, 0…1 (distances may be more). */
export const NOISES = {
  BLENDER_ORIGINAL: original, ORIGINAL_PERLIN: perlin, IMPROVED_PERLIN: improved,
  VORONOI_F1: plain(0), VORONOI_F2: plain(1), VORONOI_F3: plain(2), VORONOI_F4: plain(3),
  VORONOI_F2_F1: (x, y, z) => { const { far } = cells(x, y, z); return far[1] - far[0]; },
  VORONOI_CRACKLE: (x, y, z) => { const { far } = cells(x, y, z); return min(1, 10 * (far[1] - far[0])); },
  CELL_NOISE: cell,
};
export const NOISE_BASES = Object.keys(NOISES);

/** A noise of a size, hard ones folded at the middle: (x, y, z) → 0…1. */
export function sizedNoise(basis, size, hard) {
  const noise = NOISES[basis] ?? original;
  const s = size ? 1 / size : 1;
  // Blender Original starts a step further on.
  const step = noise === original ? 1 : 0;
  return hard ? (x, y, z) => abs(2 * noise((x + step) * s, (y + step) * s, (z + step) * s) - 1) : (x, y, z) => noise((x + step) * s, (y + step) * s, (z + step) * s);
}
/** Layers of a noise, each twice as fine and half as strong: (x, y, z) → 0…1. */
export function layeredNoise(basis, size, hard, depth) {
  const noise = NOISES[basis] ?? original;
  const s = size ? 1 / size : 1;
  const step = noise === original ? 1 : 0;
  const layers = max(0, min(30, floor(depth)));
  const whole = 2 ** layers / (2 ** (layers + 1) - 1);
  return (x, y, z) => {
    let [p, q, r] = [(x + step) * s, (y + step) * s, (z + step) * s];
    let sum = 0;
    let strong = 1;
    for (let i = 0; i <= layers; i++) {
      const n = noise(p, q, r);
      sum += (hard ? abs(2 * n - 1) : n) * strong;
      strong /= 2;
      p *= 2; q *= 2; r *= 2;
    }
    return sum * whole;
  };
}
/** A noise around zero, −1…1. */
export const signedNoise = (basis) => { const noise = NOISES[basis] ?? original; return (x, y, z) => 2 * noise(x, y, z) - 1; };

const wholeAndRest = (octaves) => [floor(octaves), octaves - floor(octaves)];
/** The five ways to lay finer and finer noise over itself (Musgrave): (noise, settings) → (x, y, z) → number. */
export const LAYERINGS = {
  MULTIFRACTAL: (noise, { dimension, lacunarity, octaves }) => (x, y, z) => {
    const fall = lacunarity ** -dimension;
    const [n, rest] = wholeAndRest(octaves);
    let [value, strong] = [1, 1];
    for (let i = 0; i < n; i++) { value *= strong * noise(x, y, z) + 1; strong *= fall; x *= lacunarity; y *= lacunarity; z *= lacunarity; }
    return rest ? value * (rest * noise(x, y, z) * strong + 1) : value;
  },
  FBM: (noise, { dimension, lacunarity, octaves }) => (x, y, z) => {
    const fall = lacunarity ** -dimension;
    const [n, rest] = wholeAndRest(octaves);
    let [value, strong] = [0, 1];
    for (let i = 0; i < n; i++) { value += noise(x, y, z) * strong; strong *= fall; x *= lacunarity; y *= lacunarity; z *= lacunarity; }
    return rest ? value + rest * noise(x, y, z) * strong : value;
  },
  HETERO_TERRAIN: (noise, { dimension, lacunarity, octaves, offset }) => (x, y, z) => {
    const fall = lacunarity ** -dimension;
    const [n, rest] = wholeAndRest(octaves);
    let strong = fall;
    let value = offset + noise(x, y, z);
    x *= lacunarity; y *= lacunarity; z *= lacunarity;
    for (let i = 1; i < n; i++) { value += (noise(x, y, z) + offset) * strong * value; strong *= fall; x *= lacunarity; y *= lacunarity; z *= lacunarity; }
    return rest ? value + rest * (noise(x, y, z) + offset) * strong * value : value;
  },
  HYBRID_MULTIFRACTAL: (noise, { dimension, lacunarity, octaves, offset, gain }) => (x, y, z) => {
    const fall = lacunarity ** -dimension;
    const [n, rest] = wholeAndRest(octaves);
    let strong = fall;
    let value = noise(x, y, z) + offset;
    let weight = gain * value;
    x *= lacunarity; y *= lacunarity; z *= lacunarity;
    for (let i = 1; weight > 0.001 && i < n; i++) {
      if (weight > 1) weight = 1;
      const signal = (noise(x, y, z) + offset) * strong;
      strong *= fall;
      value += weight * signal;
      weight *= gain * signal;
      x *= lacunarity; y *= lacunarity; z *= lacunarity;
    }
    return rest ? value + rest * (noise(x, y, z) + offset) * strong : value;
  },
  RIDGED_MULTIFRACTAL: (noise, { dimension, lacunarity, octaves, offset, gain }) => (x, y, z) => {
    const fall = lacunarity ** -dimension;
    const n = floor(octaves);
    let strong = fall;
    let signal = (offset - abs(noise(x, y, z))) ** 2;
    let value = signal;
    for (let i = 1; i < n; i++) {
      x *= lacunarity; y *= lacunarity; z *= lacunarity;
      const weight = max(0, min(1, signal * gain));
      signal = (offset - abs(noise(x, y, z))) ** 2 * weight;
      value += signal * strong;
      strong *= fall;
    }
    return value;
  },
};

/** A noise at places that another noise has pushed about. */
export function pushedNoise(basis, by, amount) {
  const [noise, push] = [signedNoise(basis), signedNoise(by)];
  return (x, y, z) => noise(x + amount * push(x + 13.5, y + 13.5, z + 13.5), y + amount * push(x, y, z), z + amount * push(x - 13.5, y - 13.5, z - 13.5));
}
