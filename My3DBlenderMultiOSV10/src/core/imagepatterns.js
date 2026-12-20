// Pictures to check UV maps with: a grid of squares with a small coloured cross in each, and a grid of coloured cells with their names in them.
// In bytes as a screen shows them, or with `light` as linear numbers: { data } beside { rgba }.
import { HIGH, WIDE, letterOf } from './gridletters.js';
import { hsvToRgb, toLight } from './paintcolor.js';

const fill = (width, height, at) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const c = at(x, height - 1 - y);
    const o = (y * width + x) * 4;
    rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
  }
  return { width, height, rgba };
};

const HUES = Array.from({ length: 8 }, (_, k) => hsvToRgb([k / 8, 0.9, 0.9]).map((c) => Math.floor(c * 255)));

/** Squares of 32 pixels, light and dark by turns, each with a cross whose colour goes by its diagonal. */
export function uvGrid(width, height, light = false) {
  const shown = fill(width, height, (x, y) => {
    const [cx, cy] = [x >> 5, y >> 5];
    const [dx, dy] = [(x & 31) - 16, (y & 31) - 16];
    if ((dx === 0 && Math.abs(dy) <= 3) || (dy === 0 && Math.abs(dx) <= 3)) return HUES[Math.abs(cx - cy) % 8];
    return (cx + cy) % 2 ? [64, 64, 64] : [150, 150, 150];
  });
  if (!light) return shown;
  // The same in light, which is not rounded.
  const value = new Map([[64, toLight(0.25)], [150, toLight(0.58)]]);
  const hues = Array.from({ length: 8 }, (_, k) => hsvToRgb([k / 8, 0.9, 0.9]).map(toLight));
  const data = new Float32Array(shown.rgba.length).fill(1);
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = shown.rgba.subarray(i, i + 3);
    const c = r === g && g === b ? Array(3).fill(value.get(r)) : hues[HUES.findIndex((q) => q[0] === r && q[1] === g && q[2] === b)];
    for (let k = 0; k < 3; k++) data[i + k] = c[k];
  }
  return { ...shown, data };
}

const RING = [[-2, -2], [-2, 0], [-2, 2], [0, -2], [0, 2], [2, -2], [2, 0], [2, 2]];
const ROWS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const COLUMNS = '123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0';
/** Writes the name of a square into it: white on all sides first, then black. `mix(x, y, cover, white)` lays it on a pixel of the square. */
function nameSquare(column, row, mix) {
  const pair = [[row % 36, 33], [ROWS.indexOf(COLUMNS[column % 36]), 66]];
  for (const [dx, dy] of [...RING, [0, 0]]) {
    const white = dx !== 0 || dy !== 0;
    for (const [n, left] of pair) {
      const cover = letterOf(n);
      for (let j = 0, i = 0; j < HIGH; j++) for (let k = 0; k < WIDE; k++, i++) if (cover[i]) mix(left + k + dx, 36 + j + dy, cover[i] / 255, white);
    }
  }
}

/** A checkerboard in colours that go by the place, with lines each 32 pixels and a name in each 128: A1 is the lower left one. */
export function colourGrid(width, height, light = false) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const data = light ? new Float32Array(width * height * 4) : null;
  // Eight hues at most from side to side, each a power of two wide.
  const band = 2 ** Math.ceil(Math.log2(Math.max(1, width / 8)));
  const hues = Array.from({ length: Math.ceil(width / band) }, (_, k) => hsvToRgb([(k * band) / width, 1, 1]));
  const odd = (x, y, n) => ((Math.floor(x / n) + Math.floor(y / n)) & 1);
  for (let row = 0, o = 0; row < height; row++) {
    const y = height - 1 - row;
    const strong = 0.1 + (0.4 * y) / height;
    for (let x = 0; x < width; x++, o += 4) {
      const line = x % 32 === 0 || y % 32 === 0;
      const steps = [odd(x, y, 1), odd(x, y, 4), odd(x, y, 32), odd(x, y, 128)];
      const base = 74 - 4 * steps[0] - 6 * steps[1] - 9 * steps[2] - 19 * steps[3] + (line ? 63 : 0);
      const hue = hues[Math.floor(x / band)];
      for (let c = 0; c < 3; c++) rgba[o + c] = base + Math.floor(255 * strong * hue[c]);
      rgba[o + 3] = 255;
      if (!data) continue;
      const own = 0.3 - 0.015 * steps[0] - 0.025 * steps[1] - 0.035 * steps[2] - 0.075 * steps[3] + (line ? 0.25 : 0);
      for (let c = 0; c < 3; c++) data[o + c] = Math.min(1, own + strong * hue[c]);
      data[o + 3] = 1;
    }
  }
  for (let cy = 0; cy * 128 < height; cy++) for (let cx = 0; cx * 128 < width; cx++) nameSquare(cx, cy, (px, py, k, white) => {
    const [x, y] = [cx * 128 + px, cy * 128 + py];
    if (x >= width || y >= height) return;
    const o = ((height - 1 - y) * width + x) * 4;
    for (let c = 0; c < 3; c++) { rgba[o + c] = rgba[o + c] * (1 - k) + (white ? 255 * k : 0); if (data) data[o + c] = data[o + c] * (1 - k) + (white ? k : 0); }
  });
  if (!data) return { width, height, rgba };
  // Names are laid on as a screen shows them; only then is it light.
  for (let i = 0; i < data.length; i++) if (i % 4 < 3) data[i] = toLight(data[i]);
  return { width, height, rgba, data };
}
