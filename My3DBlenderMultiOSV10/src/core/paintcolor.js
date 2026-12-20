// Colours for painting: how two are blended, colour spaces, gradients, random variation. Colours are [r, g, b], 0 … 1.
const clamp = (x) => Math.max(0, Math.min(1, x));
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

export function rgbToHsv([r, g, b]) {
  const most = Math.max(r, g, b);
  const least = Math.min(r, g, b);
  const d = most - least;
  if (d <= 0) return [0, 0, most];
  const h = most === r ? ((g - b) / d + 6) % 6 : most === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, most > 0 ? d / most : 0, most];
}
export function hsvToRgb([h, s, v]) {
  const k = (((h % 1) + 1) % 1) * 6;
  const i = Math.floor(k);
  const f = k - i;
  const [p, q, t] = [v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))];
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
}

// The reference has a soft light for each kind of colour: of a mesh as light (the plain name), of a mesh in bytes, and of pictures; and dodging on a mesh
// darkens a little where the paint is dark.
const DODGE = 225 / 255;
const CHANNEL = {
  DARKEN: Math.min, LIGHTEN: Math.max, MUL: (d, s) => d * s, ADD: (d, s) => d + s, SUB: (d, s) => d - s,
  SCREEN: (d, s) => 1 - (1 - d) * (1 - s), DIFFERENCE: (d, s) => Math.abs(d - s), EXCLUSION: (d, s) => 0.5 - 2 * (d - 0.5) * (s - 0.5),
  COLORBURN: (d, s) => (s <= 0 ? 0 : Math.max(0, 1 - (1 - d) / s)), LINEARBURN: (d, s) => Math.max(0, d + s - 1),
  COLORDODGE: (d, s) => (s >= 1 ? 1 : Math.min(1, (d * DODGE) / (1 - s))), OVERLAY: (d, s) => (d > 0.5 ? 1 - 2 * (1 - d) * (1 - s) : 2 * d * s),
  HARDLIGHT: (d, s) => (s > 0.5 ? 1 - 2 * (1 - s) * (1 - d) : 2 * d * s), SOFTLIGHT: (d, s) => (d > 0.5 ? 1 - (1 - d) * (2 - s) : d * s), SOFTLIGHT_BYTES: (d, s) => (d > 0.5 ? 1 - (1 - d) * (1.5 - s) : d * (s + 0.5)),
  SOFTLIGHT_PICTURE: (d, s) => (1 - d) * s * d + d * (1 - (1 - d) * (1 - s)), COLORDODGE_PICTURE: (d, s) => (s >= 1 ? 1 : Math.min(1, d / (1 - s))),
  VIVIDLIGHT: (d, s) => (s > 0.5 ? (s >= 1 ? 1 : Math.min(1, d / (2 * (1 - s)))) : s <= 0 ? 0 : Math.max(0, 1 - (1 - d) / (2 * s))),
  LINEARLIGHT: (d, s) => clamp(d + 2 * s - 1), PINLIGHT: (d, s) => (s > 0.5 ? Math.max(d, 2 * (s - 0.5)) : Math.min(d, 2 * s)),
};

/** One colour painted over another, `k` from 0 to 1. Erasing and adding alpha leave the colour alone: they are for pictures. `open`: light, which may be more than 1. */
export function blendColor(under, paint, k, mode = 'MIX', open = false) {
  if (k <= 0 || mode === 'ERASE_ALPHA' || mode === 'ADD_ALPHA') return under;
  let out;
  if (mode === 'MIX' || mode === 'ERASE') out = paint;
  else if (CHANNEL[mode]) { const f = CHANNEL[mode]; out = [f(under[0], paint[0]), f(under[1], paint[1]), f(under[2], paint[2])]; } else {
    const [a, b] = [rgbToHsv(under), rgbToHsv(paint)];
    if (mode === 'HUE') out = b[1] === 0 ? under : hsvToRgb([b[0], a[1], a[2]]);
    else if (mode === 'SATURATION') out = a[1] > 0 ? hsvToRgb([a[0], b[1], a[2]]) : under;
    else if (mode === 'COLOR') out = hsvToRgb([b[0], b[1], a[2]]);
    else if (mode === 'LUMINOSITY') out = hsvToRgb([a[0], a[1], b[2]]);
    else out = paint;
  }
  if (open) return [0, 1, 2].map((c) => Math.max(0, under[c] + (out[c] - under[c]) * k));
  return [clamp(under[0] + (out[0] - under[0]) * k), clamp(under[1] + (out[1] - under[1]) * k), clamp(under[2] + (out[2] - under[2]) * k)];
}

/** Ways to blend in which thin paint on a picture kept as light counts as dark paint too. */
const THIN_IS_DARK = new Set(['SCREEN', 'COLORDODGE', 'OVERLAY', 'SOFTLIGHT', 'HARDLIGHT', 'DIFFERENCE', 'EXCLUSION', 'COLORBURN', 'LINEARBURN', 'VIVIDLIGHT', 'LINEARLIGHT', 'PINLIGHT', 'LUMINOSITY']);

/** blendColor() on the texels of a picture, and for paint in Sculpt Mode; `linear`: they are light and not bytes. */
export function blendTexel(under, paint, k, mode, linear) {
  const own = mode === 'COLORDODGE' || mode === 'SOFTLIGHT' ? `${mode}_PICTURE` : mode;
  return blendColor(under, linear && THIN_IS_DARK.has(mode) ? [paint[0] * k, paint[1] * k, paint[2] * k] : paint, k, own, linear);
}

/** The colour of a gradient ([[place, [r, g, b, a]] …]) at a place from 0 to 1. */
export function rampAt(stops, x) {
  const list = [...stops].sort((a, b) => a[0] - b[0]);
  if (!list.length) return [0, 0, 0, 1];
  if (x <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) if (x <= list[i][0]) { const t = (x - list[i - 1][0]) / Math.max(1e-9, list[i][0] - list[i - 1][0]); return list[i][1].map((c, k) => list[i - 1][1][k] + (c - list[i - 1][1][k]) * t); }
  return list.at(-1)[1];
}

/** A colour moved at random: `random` holds three numbers from 0 to 1 for hue, saturation and value. */
export function jitterColor(color, { hueJitter = 0, saturationJitter = 0, valueJitter = 0 }, random) {
  const hsv = rgbToHsv(color);
  const by = [hueJitter * 0.5, saturationJitter, valueJitter];
  const moved = hsv.map((c, k) => c + (random[k] * 2 - 1) * by[k]);
  return hsvToRgb([((moved[0] % 1) + 1) % 1, clamp(moved[1]), clamp(moved[2])]);
}

export const luminance = lum;

/** From what a screen or a picture holds to light, and back. Brushes keep their colours as light, as everything in the program does; pictures do not. */
export const toLight = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const fromLight = (c) => (c <= 0.0031308 ? Math.max(0, c) * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
