// What can be done to the pixels of a picture: { width, height, rgba } with the upper row first. Each gives a new picture. One in floating point has
// `data` too, its linear colours not times alpha: then that is what is worked on, and `rgba` only shows it.
import { colourGrid, uvGrid } from './imagepatterns.js';
import { toLight } from './paintcolor.js';
import { shownLight } from './picturefile.js';

const made = (width, height) => ({ width, height, rgba: new Uint8ClampedArray(width * height * 4) });
/** A picture of light, with the bytes that show it. */
export const lit = (width, height, data) => ({ width, height, data, rgba: shownLight({ width, height, data }) });
/** A picture whose pixels come from places of another one: `from(x, y)` gives their number. */
function moved(image, width, height, from) {
  if (image.data) {
    const data = new Float32Array(width * height * 4);
    for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) { const i = from(x, y) * 4; for (let c = 0; c < 4; c++) data[o + c] = image.data[i + c]; }
    return lit(width, height, data);
  }
  const out = made(width, height);
  const [a, b] = [new Uint32Array(image.rgba.slice().buffer), new Uint32Array(out.rgba.buffer)];
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++) b[o++] = a[from(x, y)];
  return out;
}

export const flipPicture = (image, alongX, alongY) => {
  const { width: w, height: h } = image;
  return moved(image, w, h, (x, y) => (alongY ? h - 1 - y : y) * w + (alongX ? w - 1 - x : x));
};

/** Clockwise by 90, 180 or 270 degrees. */
export function rotatePicture(image, degrees) {
  const { width: w, height: h } = image;
  const turn = ((Math.round(Number(degrees) / 90) % 4) + 4) % 4;
  if (turn === 1) return moved(image, h, w, (x, y) => (h - 1 - x) * w + y);
  if (turn === 3) return moved(image, h, w, (x, y) => x * w + (w - 1 - y));
  return turn ? flipPicture(image, true, true) : moved(image, w, h, (x, y) => y * w + x);
}

export function invertPicture({ width, height, rgba, data }, channels) {
  if (data) return lit(width, height, data.map((x, i) => (channels[i % 4] ? 1 - x : x)));
  const out = { width, height, rgba: new Uint8ClampedArray(rgba) };
  for (let k = 0; k < 4; k++) if (channels[k]) for (let i = k; i < out.rgba.length; i += 4) out.rgba[i] = 255 - rgba[i];
  return out;
}

/** What each new pixel along one side takes of the old ones: a mean over what it covers when shrinking, a blend of the two nearest when growing. */
function shares(from, to) {
  const out = [];
  const k = from / to;
  for (let i = 0; i < to; i++) {
    if (k > 1) {
      const [a, b] = [i * k, (i + 1) * k];
      const part = [];
      for (let j = Math.floor(a); j < Math.min(from, Math.ceil(b - 1e-9)); j++) part.push([j, (Math.min(b, j + 1) - Math.max(a, j)) / k]);
      out.push(part);
    } else {
      const at = Math.max(0, Math.min(from - 1, (i + 0.5) * k - 0.5));
      const j = Math.min(from - 1, Math.floor(at));
      const t = at - j;
      out.push(t > 0 ? [[j, 1 - t], [Math.min(from - 1, j + 1), t]] : [[j, 1]]);
    }
  }
  return out;
}

export function resizePicture(image, width, height) {
  const { width: w, height: h, data } = image;
  // Light is mixed times alpha, so that what is clear adds no colour.
  const rgba = data ? data.map((x, i) => (i % 4 < 3 ? x * data[i - (i % 4) + 3] : x)) : image.rgba;
  const across = shares(w, width);
  const rows = new Float32Array(width * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < width; x++) for (const [j, k] of across[x]) for (let c = 0; c < 4; c++) rows[(y * width + x) * 4 + c] += rgba[(y * w + j) * 4 + c] * k;
  const out = data ? { rgba: new Float32Array(width * height * 4) } : made(width, height);
  const sum = new Float32Array(width * 4);
  shares(h, height).forEach((part, y) => {
    sum.fill(0);
    for (const [j, k] of part) for (let i = 0, o = j * width * 4; i < sum.length; i++) sum[i] += rows[o + i] * k;
    for (let i = 0, o = y * width * 4; i < sum.length; i++) out.rgba[o + i] = data ? sum[i] : Math.floor(sum[i] + 0.5);
  });
  if (data) { const all = out.rgba; for (let i = 0; i < all.length; i += 4) if (all[i + 3]) for (let c = 0; c < 3; c++) all[i + c] /= all[i + 3]; return lit(width, height, all); }
  return out;
}

// ─────────────── made pictures

export const GENERATED = ['BLANK', 'UV_GRID', 'COLOR_GRID'];
/** A new picture: of one colour (red, green, blue and alpha, 0 to 1), or one to check UV maps with; with `light`, in floating point. */
export function generatedPicture(type, width, height, color = [0, 0, 0, 1], light = false) {
  if (type === 'UV_GRID') return uvGrid(width, height, light);
  if (type === 'COLOR_GRID') return colourGrid(width, height, light);
  if (light) { const one = color.map((x, k) => (k < 3 ? toLight(x) : x)); one[3] ??= 1; return lit(width, height, new Float32Array(width * height * 4).map((_, i) => one[i % 4])); }
  const out = made(width, height);
  const [r, g, b, a = 1] = color.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255));
  for (let i = 0; i < out.rgba.length; i += 4) { out.rgba[i] = r; out.rgba[i + 1] = g; out.rgba[i + 2] = b; out.rgba[i + 3] = a; }
  return out;
}

// ─────────────── reading

/** A pixel as numbers, whatever the picture is kept as: { width, height, rgba } in bytes or { width, height, data } as light. y goes up. */
export function pixelAt(image, x, y) {
  const o = ((image.height - 1 - y) * image.width + x) * 4;
  return image.data ? Array.from(image.data.subarray(o, o + 4)) : Array.from(image.rgba.subarray(o, o + 4), (v) => v / 255);
}
/** The mean colour of a square of `size` pixels round a place (0 to 1, y going up), what lies outside the picture left out; null outside it. */
export function sampleColour(image, [u, v], size = 1) {
  const [x, y] = [Math.floor(u * image.width), Math.floor(v * image.height)];
  if (!(x >= 0 && y >= 0 && x < image.width && y < image.height)) return null;
  const [x0, y0] = [x - Math.floor(size / 2), y - Math.floor(size / 2)];
  const sum = [0, 0, 0, 0];
  let n = 0;
  for (let j = Math.max(0, y0); j < Math.min(image.height, y0 + Math.max(1, size)); j++) for (let i = Math.max(0, x0); i < Math.min(image.width, x0 + Math.max(1, size)); i++) { pixelAt(image, i, j).forEach((c, k) => { sum[k] += c; }); n++; }
  return { x, y, value: sum.map((c) => c / n) };
}
/** The colours along a line between two places, `count` of them, each a blend of the four pixels round it; null where it leaves the picture. */
export function sampleLine(image, from, to, count = 256) {
  return Array.from({ length: count }, (_, i) => {
    const t = count > 1 ? i / (count - 1) : 0;
    const [u, v] = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    if (u < 0 || v < 0 || u > 1 || v > 1) return null;
    const [x, y] = [u * image.width - 0.5, v * image.height - 0.5];
    const [i0, j0] = [Math.floor(x), Math.floor(y)];
    const at = (a, b) => pixelAt(image, Math.max(0, Math.min(image.width - 1, a)), Math.max(0, Math.min(image.height - 1, b)));
    const [fx, fy] = [x - i0, y - j0];
    const [a, b, c, d] = [at(i0, j0), at(i0 + 1, j0), at(i0, j0 + 1), at(i0 + 1, j0 + 1)];
    return a.map((_, k) => (a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
  });
}
/** How often each brightness comes: { r, g, b, luma }, 256 counts each, of the picture as it is shown. */
export function histogramOf({ width, height }, rgba) {
  const out = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), luma: new Uint32Array(256) };
  const step = Math.max(1, Math.round(Math.sqrt((width * height) / 1e6)));
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    out.r[rgba[i]]++; out.g[rgba[i + 1]]++; out.b[rgba[i + 2]]++;
    out.luma[Math.round(rgba[i] * 0.2126 + rgba[i + 1] * 0.7152 + rgba[i + 2] * 0.0722)]++;
  }
  return out;
}
