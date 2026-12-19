// Textures for fills, made here (no picture files): each tiles without a seam.
const SIZE = 128;
const random = (seed) => { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
/** Smooth noise (0 … 1) that repeats every SIZE px; `cx`, `cy`: cells across and down. */
function noise(seed, cx, cy) {
  const next = random(seed); const grid = Array.from({ length: cx * cy }, () => next());
  const at = (i, j) => grid[(((j % cy) + cy) % cy) * cx + (((i % cx) + cx) % cx)];
  const ease = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const u = (x / SIZE) * cx; const v = (y / SIZE) * cy; const i = Math.floor(u); const j = Math.floor(v); const a = ease(u - i); const b = ease(v - j);
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
}
const cloud = (seed, cell, levels = 4) => { const list = Array.from({ length: levels }, (_, k) => noise(seed + k * 17, Math.min(SIZE, cell << k), Math.min(SIZE, cell << k))); return (x, y) => list.reduce((n, f, k) => n + f(x, y) / 2 ** (k + 1), 0) / (1 - 1 / 2 ** levels); };
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a, b, t) => { const k = Math.max(0, Math.min(1, t)); return a.map((v, i) => v + (b[i] - v) * k); };
const wave = (v) => 0.5 + 0.5 * Math.sin(v * Math.PI * 2);

const wood = (light, dark, seed, lines) => () => { const bend = noise(seed, 2, 4); const fine = noise(seed + 5, 4, 128); const a = hex(light); const b = hex(dark); return (x, y) => mix(a, b, 0.7 * wave((y / SIZE) * lines + bend(x, y) * 2.2) ** 2 + 0.35 * fine(x, y)); };
const weave = (light, dark, step, seed) => () => { const n = noise(seed, 128, 128); const a = hex(light); const b = hex(dark); return (x, y) => { const over = (Math.floor(x / step) + Math.floor(y / step)) % 2; const p = ((over ? x : y) % step) / step; return mix(a, b, 0.65 * Math.abs(p - 0.5) * 2 + 0.2 * over + 0.3 * n(x, y) - 0.1); }; };
const speckle = (colors, cell, seed) => () => { const n = noise(seed, cell, cell); const m = noise(seed + 9, 128, 128); const set = colors.map(hex); return (x, y) => { const v = (n(x, y) * 0.55 + m(x, y) * 0.45) * set.length; const i = Math.min(set.length - 1, Math.floor(v)); return mix(set[i], set[Math.min(set.length - 1, i + 1)], v - i); }; };
const marble = (light, dark, seed) => () => { const n = cloud(seed, 3, 5); const a = hex(light); const b = hex(dark); return (x, y) => mix(a, b, (1 - Math.abs(Math.sin((((x + y) / SIZE) + n(x, y) * 1.6) * Math.PI * 2))) ** 4); };

const MAKERS = {
  paper: () => { const n = cloud(3, 32, 3); const a = hex('#fbf8ef'); const b = hex('#e3dcc8'); return (x, y) => mix(a, b, (n(x, y) - 0.3) * 1.3); },
  parchment: () => { const n = cloud(11, 3, 5); const a = hex('#f5e6bf'); const b = hex('#c9a766'); return (x, y) => mix(a, b, (n(x, y) - 0.25) * 1.3); },
  canvas: weave('#f2ead6', '#b9a884', 4, 21),
  linen: weave('#e9edf0', '#a9b6bf', 2, 22),
  denim: weave('#5f86b5', '#26456e', 2, 23),
  cork: speckle(['#8a5a2b', '#c58a4a', '#deae6e', '#e9c48c'], 24, 31),
  sand: speckle(['#c9b183', '#e2cfa2', '#efe0ba'], 64, 32),
  granite: speckle(['#4c5057', '#8b9097', '#b9bdc3', '#e2e4e7'], 40, 33),
  marble: marble('#f7f7f5', '#9fa3a8', 41),
  greenMarble: marble('#2f5d4a', '#c9ded2', 42),
  oak: wood('#e2bd85', '#b07f45', 51, 7),
  walnut: wood('#8c5a36', '#4a2b17', 52, 6),
  water: () => { const n = cloud(61, 4, 4); const a = hex('#bfe6f5'); const b = hex('#3f9fcf'); return (x, y) => mix(a, b, wave(n(x, y) * 3)); },
  bricks: () => { const n = cloud(71, 16, 3); const face = hex('#b0583c'); const deep = hex('#7f3a27'); const gap = hex('#d8cfc2'); return (x, y) => { const r = Math.floor(y / 16); const at = (x + (r % 2) * 16) % 32; return y % 16 < 2 || at < 2 ? mix(gap, deep, n(x, y) * 0.4) : mix(face, deep, (n(x, y) - 0.25) * 1.4); }; },
};
export const TEXTURES = Object.keys(MAKERS);
const made = new Map();
/** A texture as a picture address. */
export function textureUrl(id) {
  if (made.has(id)) return made.get(id);
  const make = MAKERS[id];
  if (!make) return '';
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d'); const img = g.createImageData(SIZE, SIZE); const at = make();
  for (let y = 0, k = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1, k += 4) { const c = at(x, y); img.data[k] = c[0]; img.data[k + 1] = c[1]; img.data[k + 2] = c[2]; img.data[k + 3] = 255; }
  g.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/jpeg', 0.9);
  made.set(id, url);
  return url;
}
