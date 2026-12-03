// The user (custom) UI theme, as in MyImageViewer: three colours (background, text, accent)
// from which every theme variable is derived. The variables are set inline on <html>, so the
// menu overlay window and the dialog windows (which copy the root's style attribute) get them too.

export const CUSTOM_ID = 'custom';
export const CUSTOM_DEFAULT = Object.freeze({ bg: '#1f2430', text: '#d8dee9', accent: '#e07a5f' });
const HEX = /^#[0-9a-fA-F]{6}$/;

const hexRgb = (hex) => { const n = parseInt(String(hex).slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbHex = (r, g, b) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
export const mixHex = (a, b, t) => { const A = hexRgb(a), B = hexRgb(b); return rgbHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t); };
export const lum = (hex) => { const [r, g, b] = hexRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

/** Valid colours from anything (settings value), falling back to the defaults. */
export function readCustom(v) {
  const o = v && typeof v === 'object' ? v : {};
  return { bg: HEX.test(o.bg) ? o.bg : CUSTOM_DEFAULT.bg, text: HEX.test(o.text) ? o.text : CUSTOM_DEFAULT.text, accent: HEX.test(o.accent) ? o.accent : CUSTOM_DEFAULT.accent };
}

export const customKind = (c) => (lum(readCustom(c).bg) > 0.62 ? 'light' : 'dark');

/** Every --t-* variable of the theme system (chrome.css), derived from the three colours. */
export function customVars(colors) {
  const { bg, text, accent } = readCustom(colors);
  const light = lum(bg) > 0.62;
  const viewer = mixHex(bg, '#000000', light ? 0.04 : 0.15);
  return {
    '--t-bg0': bg,
    '--t-bg1': mixHex(bg, text, light ? 0.03 : 0.06),
    '--t-bg2': mixHex(bg, text, light ? 0.08 : 0.12),
    '--t-bar': mixHex(bg, text, light ? 0.05 : 0.16),
    '--t-side': mixHex(bg, text, light ? 0.02 : 0.04),
    '--t-border': mixHex(bg, text, light ? 0.18 : 0.22),
    '--t-text': text,
    '--t-text2': mixHex(text, bg, 0.28),
    '--t-muted': mixHex(text, bg, 0.5),
    '--t-accent': accent,
    '--t-link': accent,
    '--t-selected': mixHex(bg, accent, light ? 0.22 : 0.35),
    '--t-selected-inactive': mixHex(bg, text, light ? 0.08 : 0.1),
    '--t-status': accent,
    '--t-img-icon': accent,
    '--t-dir-icon': mixHex(accent, '#e8b84a', 0.4),
    '--t-danger': '#e05a5a',
    '--t-success': '#3ecf8e',
    '--t-viewer': viewer,
    '--t-checker1': mixHex(viewer, text, 0.08),
    '--t-checker2': mixHex(viewer, text, 0.14),
  };
}

/** Puts the custom variables on <html> (colors) or removes them (null). */
export function applyCustomVars(colors, root = document.documentElement) {
  const keys = Object.keys(customVars(CUSTOM_DEFAULT));
  for (const k of keys) root.style.removeProperty(k);
  if (!colors) return;
  for (const [k, v] of Object.entries(customVars(colors))) root.style.setProperty(k, v);
}

/** The menu / settings swatch of the custom theme (drawn like Themes.swatchSvg). */
export function customSwatch(colors) {
  const { bg, text, accent } = readCustom(colors);
  const bar = mixHex(bg, text, lum(bg) > 0.62 ? 0.05 : 0.16);
  return `<svg viewBox="0 0 36 16" class="theme-swatch"><defs><clipPath id="tsw-custom"><rect x=".5" y=".5" width="35" height="15" rx="3.5"/></clipPath></defs>`
    + `<g clip-path="url(#tsw-custom)"><rect width="12" height="16" fill="${bg}"/><rect x="12" width="12" height="16" fill="${bar}"/><rect x="24" width="12" height="16" fill="${accent}"/></g>`
    + '<rect x=".5" y=".5" width="35" height="15" rx="3.5" fill="none" stroke="rgba(128,128,128,.55)" stroke-width="1"/></svg>';
}
