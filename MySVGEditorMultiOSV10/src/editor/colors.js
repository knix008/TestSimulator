// Colours: CSS colour text ↔ { r, g, b, a } (0–255, alpha 0–1), hex, HSL, and the palette swatches.
// The work is done by the Rust core (crates/svgcore/src/colors.rs); parsed colours are remembered,
// since the panels ask for the same few colours again and again.
import { call } from './rustcore.js';

const parsed = new Map();

/** A CSS colour as { r, g, b, a }, or null ('none', 'url(#…)', gibberish). */
export function parseColor(text) {
  const key = String(text ?? '');
  if (!parsed.has(key)) {
    if (parsed.size > 2000) parsed.clear();
    parsed.set(key, call('parseColor', { text: key }));
  }
  const c = parsed.get(key);
  return c ? { ...c } : null;
}

const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

/** #rrggbb (the alpha is dropped: SVG keeps it in fill-opacity / stroke-opacity). */
export const toHex = (c) => (c ? `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}` : '#000000');
export const toHexA = (c) => (c ? `${toHex(c)}${c.a < 1 ? hex2(c.a * 255) : ''}` : '#000000');
/** Any CSS colour as #rrggbb (null when it is not a colour). */
export const normalizeHex = (text) => { const c = parseColor(text); return c ? toHex(c) : null; };
export const isColor = (text) => parseColor(text) !== null;

export const rgbToHsl = ({ r, g, b }) => call('rgbToHsl', { c: { r, g, b, a: 1 } });
export const hslToRgb = (h, s, l) => { const { r, g, b } = call('hslToRgb', { h, s, l }); return { r, g, b }; };

/** a → b by t (0..1). */
export const mix = (a, b, t) => call('mixColors', { a: { a: 1, ...a }, b: { a: 1, ...b }, t });

/** Relative luminance (WCAG): picks black or white text on a swatch. */
export const luminance = ({ r, g, b }) => call('luminance', { c: { r, g, b, a: 1 } });

/** The palette: greys, hues in three shades, then browns and metals (65 squares with "none"). */
export const PALETTE = call('palette');
