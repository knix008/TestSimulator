// Built-in texture fills (package fillline): the 24 OOXML preset textures re-created procedurally as
// seamless tiles (periodic noise, so the tile repeats without seams). DOM-free pixel generator;
// textureTilePng() (browser) encodes a tile as PNG for the document's media.

export const TEXTURES = [
  ['papyrus', '파피루스', 'Papyrus'], ['canvas', '캔버스', 'Canvas'], ['denim', '데님', 'Denim'], ['wovenMat', '짠 매트', 'Woven Mat'],
  ['waterDroplets', '물방울', 'Water Droplets'], ['paperBag', '종이 봉지', 'Paper Bag'], ['fishFossil', '물고기 화석', 'Fish Fossil'], ['sand', '모래', 'Sand'],
  ['greenMarble', '녹색 대리석', 'Green Marble'], ['whiteMarble', '흰색 대리석', 'White Marble'], ['brownMarble', '갈색 대리석', 'Brown Marble'], ['granite', '화강암', 'Granite'],
  ['newsprint', '신문 용지', 'Newsprint'], ['recycledPaper', '재생지', 'Recycled Paper'], ['parchment', '양피지', 'Parchment'], ['stationery', '편지지', 'Stationery'],
  ['blueTissue', '파랑 화장지', 'Blue Tissue Paper'], ['pinkTissue', '분홍 화장지', 'Pink Tissue Paper'], ['purpleMesh', '보라 망사', 'Purple Mesh'], ['bouquet', '꽃다발', 'Bouquet'],
  ['cork', '코르크', 'Cork'], ['walnut', '호두나무', 'Walnut'], ['oak', '참나무', 'Oak'], ['mediumWood', '중간 나무', 'Medium Wood'],
].map(([id, ko, en]) => ({ id, ko, en }));
export const TEXTURE_SIZE = 128;

// ── seeded, periodic noise ──
function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t) => t * t * (3 - 2 * t);
/** Value noise with period `cells` over a unit tile: u, v in 0..1. */
function vnoise(u, v, cells, seed) {
  const x = u * cells, y = v * cells, xi = Math.floor(x), yi = Math.floor(y), fx = fade(x - xi), fy = fade(y - yi);
  const w = (a) => ((a % cells) + cells) % cells;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed), c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
/** Value noise with separate periods across / down (fibres, grain). */
function vnoise2(u, v, cu, cv, seed) {
  const x = u * cu, y = v * cv, xi = Math.floor(x), yi = Math.floor(y), fx = fade(x - xi), fy = fade(y - yi);
  const wx = (a) => ((a % cu) + cu) % cu, wy = (a) => ((a % cv) + cv) % cv;
  const a = hash(wx(xi), wy(yi), seed), b = hash(wx(xi + 1), wy(yi), seed), c = hash(wx(xi), wy(yi + 1), seed), d = hash(wx(xi + 1), wy(yi + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
function fbm(u, v, cells, seed, oct = 4) {
  let s = 0, amp = 0.5, tot = 0;
  for (let i = 0; i < oct; i++) { s += vnoise(u, v, cells << i, seed + i * 17) * amp; tot += amp; amp /= 2; }
  return s / tot;
}
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * Math.min(1, Math.max(0, t)));
const TAU = Math.PI * 2;

function pixel(id, u, v) {
  switch (id) {
    case 'papyrus': { const n = fbm(u, v, 4, 1), f = vnoise2(u, v, 32, 2, 2); return mix([206, 184, 140], [232, 216, 176], n * 0.8 + f * 0.3); }
    case 'canvas': { const wv = (Math.sin(u * TAU * 32) * Math.sin(v * TAU * 32) + 1) / 2; return mix([196, 188, 168], [232, 226, 210], wv * 0.5 + fbm(u, v, 8, 3) * 0.5); }
    case 'denim': { const tw = (Math.sin((u + v) * TAU * 32) + 1) / 2; return mix([40, 62, 110], [110, 140, 186], tw * 0.45 + fbm(u, v, 16, 4) * 0.55); }
    case 'wovenMat': { const cu = Math.floor(u * 8), cv = Math.floor(v * 8), on = (cu + cv) % 2 === 0; const t = on ? (Math.sin(v * TAU * 64) + 1) / 2 : (Math.sin(u * TAU * 64) + 1) / 2; return mix([170, 140, 90], [226, 200, 150], t * 0.6 + fbm(u, v, 8, 5) * 0.4); }
    case 'waterDroplets': {
      let c = mix([150, 178, 196], [196, 214, 226], fbm(u, v, 4, 6));
      for (let i = 0; i < 18; i++) {
        const cx = hash(i, 1, 7), cy = hash(i, 2, 7), r = 0.03 + hash(i, 3, 7) * 0.05;
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
          const dx = u - cx - ox, dy = v - cy - oy, d = Math.hypot(dx, dy);
          if (d < r) { const k = d / r; c = mix([120, 150, 172], [240, 248, 252], (1 - k) * (dx < 0 && dy < 0 ? 1 : 0.4)); }
        }
      }
      return c;
    }
    case 'paperBag': { const f = vnoise2(u, v, 4, 64, 8); return mix([168, 130, 86], [204, 168, 120], fbm(u, v, 8, 9) * 0.7 + f * 0.3); }
    case 'fishFossil': { const n = fbm(u, v, 4, 10); const ridge = Math.abs(Math.sin((u * 3 + n * 2) * TAU)) < 0.08 ? 0.25 : 0; return mix([150, 140, 120], [214, 204, 182], n - ridge); }
    case 'sand': { const n = fbm(u, v, 16, 11), s = hash(Math.floor(u * 128), Math.floor(v * 128), 12); return mix([196, 170, 120], [236, 214, 170], n * 0.6 + s * 0.4); }
    case 'greenMarble': { const t = (Math.sin((u + fbm(u, v, 4, 13) * 2.5) * TAU * 2) + 1) / 2; return mix([20, 70, 50], [120, 180, 150], t ** 3); }
    case 'whiteMarble': { const t = (Math.sin((u + v + fbm(u, v, 4, 14) * 2.2) * TAU * 2) + 1) / 2; return mix([236, 236, 232], [150, 150, 156], t ** 6); }
    case 'brownMarble': { const t = (Math.sin((v + fbm(u, v, 4, 15) * 2.4) * TAU * 2) + 1) / 2; return mix([90, 50, 30], [200, 150, 110], t ** 2); }
    case 'granite': { const s = hash(Math.floor(u * 64), Math.floor(v * 64), 16); const base = mix([110, 104, 104], [176, 168, 166], fbm(u, v, 8, 17)); return s > 0.86 ? [40, 36, 36] : s < 0.1 ? [230, 226, 222] : base; }
    case 'newsprint': { const n = fbm(u, v, 16, 18); const line = Math.floor(v * 64) % 4 === 0 && hash(Math.floor(u * 16), Math.floor(v * 64), 19) > 0.3 ? -0.15 : 0; return mix([180, 180, 176], [226, 226, 222], n + line); }
    case 'recycledPaper': { const n = fbm(u, v, 8, 20), s = hash(Math.floor(u * 96), Math.floor(v * 96), 21); return mix([200, 192, 176], [236, 230, 218], n).map((x) => (s > 0.96 ? x - 50 : x)); }
    case 'parchment': { const n = fbm(u, v, 4, 22, 5); return mix([214, 190, 140], [246, 232, 196], n * 1.2 - 0.1); }
    case 'stationery': { const n = fbm(u, v, 8, 23); const rule = Math.floor(v * 128) % 16 === 0 ? 0.35 : 0; return mix([244, 238, 222], [176, 196, 220], rule).map((x) => x - n * 14); }
    case 'blueTissue': { const n = fbm(u, v, 4, 24, 5); return mix([160, 190, 226], [214, 230, 246], n); }
    case 'pinkTissue': { const n = fbm(u, v, 4, 25, 5); return mix([226, 160, 190], [248, 214, 228], n); }
    case 'purpleMesh': { const g = (Math.abs(Math.sin(u * TAU * 16)) < 0.25 || Math.abs(Math.sin(v * TAU * 16)) < 0.25) ? 1 : 0; return mix([70, 30, 100], [170, 120, 210], g * 0.8 + fbm(u, v, 8, 26) * 0.2); }
    case 'bouquet': {
      let c = mix([40, 90, 40], [80, 140, 70], fbm(u, v, 8, 27));
      for (let i = 0; i < 14; i++) {
        const cx = hash(i, 4, 28), cy = hash(i, 5, 28), r = 0.05 + hash(i, 6, 28) * 0.04, hue = hash(i, 7, 28);
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) {
          const dx = u - cx - ox, dy = v - cy - oy, d = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
          if (d < r * (0.7 + 0.3 * Math.cos(a * 5))) c = d < r * 0.25 ? [250, 220, 80] : hue < 0.33 ? [230, 60, 90] : hue < 0.66 ? [250, 160, 200] : [250, 250, 240];
        }
      }
      return c;
    }
    case 'cork': { const n = fbm(u, v, 16, 29), s = hash(Math.floor(u * 48), Math.floor(v * 48), 30); return mix([150, 100, 56], [210, 160, 104], n * 0.7 + s * 0.3); }
    case 'walnut': { const r = (Math.sin((v * 12 + fbm(u, v, 4, 31) * 3) * TAU) + 1) / 2; return mix([70, 42, 24], [128, 82, 48], r * 0.7 + fbm(u, v, 16, 32) * 0.3); }
    case 'oak': { const r = (Math.sin((v * 8 + fbm(u, v, 4, 33) * 2.5) * TAU) + 1) / 2; return mix([176, 130, 76], [222, 182, 124], r * 0.7 + fbm(u, v, 16, 34) * 0.3); }
    case 'mediumWood': { const r = (Math.sin((v * 10 + fbm(u, v, 4, 35) * 2.8) * TAU) + 1) / 2; return mix([130, 86, 46], [188, 138, 86], r * 0.7 + fbm(u, v, 16, 36) * 0.3); }
    default: return [200, 200, 200];
  }
}

/** RGBA pixels of a texture tile (size × size, seamless). */
export function textureRGBA(id, size = TEXTURE_SIZE) {
  const px = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = pixel(id, x / size, y / size), i = (y * size + x) * 4;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  }
  return px;
}
export const textureInfo = (id) => TEXTURES.find((t) => t.id === id) || null;

const cache = new Map();
/** Browser: PNG bytes of a texture tile (cached). */
export async function textureTilePng(id, size = TEXTURE_SIZE) {
  const key = `${id}@${size}`;
  if (cache.has(key)) return cache.get(key);
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.putImageData(new ImageData(textureRGBA(id, size), size, size), 0, 0);
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  cache.set(key, bytes);
  return bytes;
}
/** Browser: a data URL of a small swatch (gallery). */
const swatches = new Map();
export function textureSwatchUrl(id, size = 48) {
  if (swatches.has(id)) return swatches.get(id);
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  cv.getContext('2d').putImageData(new ImageData(textureRGBA(id, size), size, size), 0, 0);
  const u = cv.toDataURL('image/png');
  swatches.set(id, u);
  return u;
}
