// What the scopes of the sequencer measure in a finished picture ({ width, height, rgba }, 0…255), and the pictures that show it.

/** How many pixels have each of the 256 values: [red, green, blue]. */
export function histogramOf({ rgba }) {
  const out = [0, 1, 2].map(() => new Uint32Array(256));
  for (let i = 0; i < rgba.length; i += 4) { out[0][rgba[i]]++; out[1][rgba[i + 1]]++; out[2][rgba[i + 2]]++; }
  return out;
}

export const lumaOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Counts made into light: many pixels in one place are brighter, and never go past white. */
const glowOf = (n, per) => 255 * (1 - Math.exp((-n * 24) / per));

/** Across, where in the picture; up, how bright: white for brightness alone. With `parade`, red, green and blue side by side. */
export function waveformOf({ width: w, height: h, rgba }, { parade = false, columns = 256 } = {}) {
  const W = Math.min(columns, w);
  const parts = parade ? 3 : 1;
  const counts = Array.from({ length: parts }, () => new Uint32Array(W * 256));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const at = Math.floor((x * W) / w);
    if (parade) for (let c = 0; c < 3; c++) counts[c][(255 - rgba[i + c]) * W + at]++;
    else counts[0][(255 - Math.round(lumaOf(rgba[i], rgba[i + 1], rgba[i + 2]))) * W + at]++;
  }
  const out = { width: W * parts, height: 256, rgba: new Uint8ClampedArray(W * parts * 256 * 4) };
  const per = Math.max(1, (w / W) * h) / 16;
  for (let p = 0; p < parts; p++) for (let y = 0; y < 256; y++) for (let x = 0; x < W; x++) {
    const v = glowOf(counts[p][y * W + x], per);
    const to = (y * W * parts + p * W + x) * 4;
    for (let c = 0; c < 3; c++) out.rgba[to + c] = parade ? (c === p ? v : v * 0.25) : v;
    out.rgba[to + 3] = 255;
  }
  return out;
}

/** Blue-ness and red-ness of a colour (BT.709), in the shares the vectorscope draws. */
export const chromaOf = (r, g, b) => { const y = lumaOf(r, g, b); return [(0.436 * (b - y)) / (1 - 0.0722), (0.615 * (r - y)) / (1 - 0.2126)]; };
export const VECTOR_REACH = 0.64;
/** Every pixel by its hue (the way it lies from the middle) and saturation (how far). */
export function vectorscopeOf({ width: w, height: h, rgba }, size = 256) {
  const counts = new Uint32Array(size * size);
  const place = (v) => Math.max(0, Math.min(size - 1, Math.round(((v / VECTOR_REACH) * 0.5 + 0.5) * (size - 1))));
  for (let i = 0; i < rgba.length; i += 4) { const [u, v] = chromaOf(rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255); counts[place(-v) * size + place(u)]++; }
  const out = { width: size, height: size, rgba: new Uint8ClampedArray(size * size * 4) };
  const per = Math.max(1, (w * h) / (size * 4));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const n = counts[y * size + x];
    const to = (y * size + x) * 4;
    if (n) {
      // Drawn in its own hue.
      const [u, v] = [(x / (size - 1) - 0.5) * 2 * VECTOR_REACH, -(y / (size - 1) - 0.5) * 2 * VECTOR_REACH];
      const c = [0.5 + 1.28033 * v, 0.5 - 0.21482 * u - 0.38059 * v, 0.5 + 2.12798 * u];
      const k = 0.35 + (0.65 * glowOf(n, per)) / 255;
      for (let i = 0; i < 3; i++) out.rgba[to + i] = c[i] * 255 * k;
    }
    out.rgba[to + 3] = 255;
  }
  return out;
}

/** Stripes over everything as bright as `limit` (percent) or more, in place. */
export function zebraInto(rgba, width, limit) {
  const top = (limit / 100) * 255;
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i] < top && rgba[i + 1] < top && rgba[i + 2] < top) continue;
    n++;
    const p = i / 4;
    if ((((p % width) + Math.floor(p / width)) >> 2) & 1) { rgba[i] = 255 - rgba[i]; rgba[i + 1] = 255 - rgba[i + 1]; rgba[i + 2] = 255 - rgba[i + 2]; }
  }
  return n;
}
