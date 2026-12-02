// Colour model (package fillline). DOM-free.
//
// A model colour is a base colour plus optional DrawingML colour transforms:
//   '<base>[;<mod>=<value>]*'
//   base: '#RRGGBB' | '#RRGGBBAA' | 'theme:<name>'
//   mods: lumMod, lumOff, satMod, satOff (fractions, e.g. lumMod=0.75), alpha (0..1, opacity),
//         tint, shade (fractions as in DrawingML a:tint / a:shade)
// e.g. 'theme:accent1;lumMod=0.75' (Accent 1, Darker 25 %), 'theme:accent2;lumMod=0.4;lumOff=0.6'
// (Lighter 60 %), '#ff0000;alpha=0.5'. Transforms apply in the written order (like DrawingML).

export const MOD_KEYS = ['lumMod', 'lumOff', 'satMod', 'satOff', 'alpha', 'tint', 'shade'];
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** '<base>;k=v;…' → { base, mods: [[k, v]…] } */
export function parseColor(c) {
  const s = String(c || '');
  const parts = s.split(';');
  const mods = [];
  for (const p of parts.slice(1)) {
    const m = /^([a-zA-Z]+)=(-?[\d.]+(?:e-?\d+)?)$/.exec(p.trim());
    if (m && MOD_KEYS.includes(m[1]) && Number.isFinite(+m[2])) mods.push([m[1], +m[2]]);
  }
  return { base: parts[0].trim(), mods };
}
/** { base, mods } → string (values rounded to 5 decimals; identity transforms dropped). */
export function formatColor(base, mods = []) {
  const list = (Array.isArray(mods) ? mods : Object.entries(mods)).filter(([k, v]) => MOD_KEYS.includes(k) && Number.isFinite(v)
    && !((k === 'lumMod' || k === 'satMod' || k === 'alpha' || k === 'tint' || k === 'shade') && Math.abs(v - 1) < 1e-6)
    && !((k === 'lumOff' || k === 'satOff') && Math.abs(v) < 1e-6));
  return [base, ...list.map(([k, v]) => `${k}=${Math.round(v * 1e5) / 1e5}`)].join(';');
}
export const modOf = (c, k) => { const m = parseColor(c).mods.find((x) => x[0] === k); return m ? m[1] : undefined; };
export const baseOf = (c) => parseColor(c).base;
/** Same colour with one transform set (or removed with undefined). */
export function withMod(c, k, v) {
  const { base, mods } = parseColor(c);
  const rest = mods.filter((m) => m[0] !== k);
  if (v !== undefined && v !== null) rest.push([k, v]);
  return formatColor(base, rest);
}

// ── conversions ──
export function hexToRgba(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
}
const hx = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
export function rgbaToHex({ r, g, b, a = 1 }) {
  const al = Math.round(clamp01(a) * 255);
  return `#${hx(r)}${hx(g)}${hx(b)}${al < 255 ? hx(al) : ''}`;
}
/** r, g, b 0..255 → h 0..360, s 0..1, l 0..1 */
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return { h: 0, s: 0, l };
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h;
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s, l };
}
export function hslToRgb(h, s, l) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255 };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  return { r: f(h + 1 / 3) * 255, g: f(h) * 255, b: f(h - 1 / 3) * 255 };
}
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; }
  return { h: ((h * 60) + 360) % 360, s: mx ? d / mx : 0, v: mx };
}
export function hsvToRgb(h, s, v) {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

/** Applies DrawingML transforms to an rgba colour. */
export function applyMods(rgba, mods) {
  let { r, g, b, a } = rgba;
  for (const [k, v] of mods) {
    if (k === 'alpha') { a = clamp01(a * v); continue; }
    if (k === 'tint') { r += (255 - r) * (1 - v); g += (255 - g) * (1 - v); b += (255 - b) * (1 - v); continue; }
    if (k === 'shade') { r *= v; g *= v; b *= v; continue; }
    const hsl = rgbToHsl(r, g, b);
    if (k === 'lumMod') hsl.l = clamp01(hsl.l * v);
    else if (k === 'lumOff') hsl.l = clamp01(hsl.l + v);
    else if (k === 'satMod') hsl.s = clamp01(hsl.s * v);
    else if (k === 'satOff') hsl.s = clamp01(hsl.s + v);
    ({ r, g, b } = hslToRgb(hsl.h, hsl.s, hsl.l));
  }
  return { r, g, b, a };
}

/** Resolves a colour with transforms; resolveBase(base) gives the base as '#hex'. */
export function resolveModColor(c, resolveBase) {
  const { base, mods } = parseColor(c);
  const rgba = hexToRgba(resolveBase(base)) || { r: 0, g: 0, b: 0, a: 1 };
  return rgbaToHex(applyMods(rgba, mods));
}

/** Theme colour variations as in the PowerPoint colour menu: 5 rows of [label key, mods]. */
export function tintRows(hex) {
  const c = hexToRgba(hex) || { r: 0, g: 0, b: 0 };
  const { l } = rgbToHsl(c.r, c.g, c.b);
  if (l < 0.2) return [['lighter', 50, [['lumMod', 0.5], ['lumOff', 0.5]]], ['lighter', 35, [['lumMod', 0.65], ['lumOff', 0.35]]], ['lighter', 25, [['lumMod', 0.75], ['lumOff', 0.25]]], ['lighter', 15, [['lumMod', 0.85], ['lumOff', 0.15]]], ['lighter', 5, [['lumMod', 0.95], ['lumOff', 0.05]]]];
  if (l > 0.8) return [['darker', 5, [['lumMod', 0.95]]], ['darker', 15, [['lumMod', 0.85]]], ['darker', 25, [['lumMod', 0.75]]], ['darker', 35, [['lumMod', 0.65]]], ['darker', 50, [['lumMod', 0.5]]]];
  return [['lighter', 80, [['lumMod', 0.2], ['lumOff', 0.8]]], ['lighter', 60, [['lumMod', 0.4], ['lumOff', 0.6]]], ['lighter', 40, [['lumMod', 0.6], ['lumOff', 0.4]]], ['darker', 25, [['lumMod', 0.75]]], ['darker', 50, [['lumMod', 0.5]]]];
}

/** Brightness −1..1 (PowerPoint gradient stop "Brightness") → lumMod / lumOff transforms. */
export function brightnessMods(v) {
  if (!v) return [];
  return v > 0 ? [['lumMod', 1 - v], ['lumOff', v]] : [['lumMod', 1 + v]];
}
/** lumMod / lumOff of a colour → brightness −1..1 */
export function brightnessOf(c) {
  const lm = modOf(c, 'lumMod') ?? 1, lo = modOf(c, 'lumOff') ?? 0;
  if (lo > 0) return lo;
  return lm - 1;
}
/** Sets brightness and transparency (0..1) on a colour, keeping its base. */
export function adjustColor(c, { brightness, transparency } = {}) {
  let { base, mods } = parseColor(c);
  // a #RRGGBBAA base keeps its alpha in the transform instead
  const rgba = hexToRgba(base);
  if (rgba && rgba.a < 1) { base = rgbaToHex({ ...rgba, a: 1 }); if (!mods.some((m) => m[0] === 'alpha')) mods.push(['alpha', rgba.a]); }
  if (brightness !== undefined) mods = [...mods.filter((m) => m[0] !== 'lumMod' && m[0] !== 'lumOff'), ...brightnessMods(brightness)];
  if (transparency !== undefined) mods = [...mods.filter((m) => m[0] !== 'alpha'), ...(transparency > 0 ? [['alpha', clamp01(1 - transparency)]] : [])];
  return formatColor(base, mods);
}
/** Transparency 0..1 of a colour (alpha transform and #RRGGBBAA). */
export function transparencyOf(c) {
  const { base, mods } = parseColor(c);
  let a = hexToRgba(base)?.a ?? 1;
  for (const [k, v] of mods) if (k === 'alpha') a *= v;
  return Math.round((1 - a) * 1000) / 1000;
}
