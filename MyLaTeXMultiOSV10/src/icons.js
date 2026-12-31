// Inline stroke icons (24×24 grid, currentColor), each in a colour of its own: icon-tones.js
// names the hue, styles.css gives each hue a shade for light and for dark themes. Every
// command has its own picture (test/icons.test.js checks that no two commands share one).
import { PATHS } from './icon-paths.js';
import { MATH_ART } from './math-art.js';
import { toneOf } from './icon-tones.js';

/** The icon for a moving background kind (`aurora` → `animAurora`). */
export const animationIcon = (kind) => `anim${kind[0].toUpperCase()}${kind.slice(1)}`;
const paths = PATHS;

export const ICON_NAMES = Object.keys(paths);
export const hasIcon = (name) => Object.hasOwn(paths, name);

/** The icon's first shape carries a light wash of its colour when it encloses something. */
const hasWash = (body) => /^<(rect|circle|ellipse)\b(?![^>]*\bfill=)/.test(body) || /^<path d="[^"]*[zZ]\s*"(?![^>]*\bfill=)[^>]*\/>/.test(body);

export function icon(name, className = 'icon') {
  // Values in a list (75 %, 1. 가. 1), a style): the value itself in a frame. Examples: their first page.
  if (name?.startsWith('text:')) { const words = name.slice(5).replace(/[&<>]/g, ''); return `<svg class="${className} text-icon" data-icon="text" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="1" y="3.5" width="22" height="17" rx="4"/><text x="12" y="12.4" text-anchor="middle" dominant-baseline="central" font-size="${[14, 14, 12, 10][words.length] ?? 8}" font-weight="700" fill="currentColor" stroke="none">${words}</text></svg>`; }
  if (name?.startsWith('math:') && MATH_ART[name.slice(5)]) { const id = name.slice(5); return `<svg class="${className} math-icon" data-icon="math-${id}" data-tone="${toneOf(`m${id}`)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MATH_ART[id]}</svg>`; }
  // Mathematical signs: the sign itself, in a colour of its own.
  if (name?.startsWith('sign:')) { const words = name.slice(5); const n = [...words.normalize('NFC').replace(/[\u0300-\u036f\u20d7]/g, '')].length; return `<svg class="${className} sign-icon" data-icon="${words.replace(/[&<>"]/g, '')}" data-tone="${toneOf(`s${words}`)}" viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="11.8" text-anchor="middle" dominant-baseline="central" font-size="${[20, 20, 15.5, 12.5, 10.5][n] ?? 9}" fill="currentColor" stroke="none">${words.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text></svg>`; }
  if (name?.startsWith('thumb:')) return `<img class="${className} thumb-icon" src="assets/thumbs/${name.slice(6)}.png" alt=""/>`;
  const known = Object.hasOwn(paths, name) ? name : 'dot';
  if (known !== name && globalThis.__mylatexIcons) globalThis.__mylatexIcons.add(name);
  const body = paths[known];
  return `<svg class="${className}" data-icon="${known}" data-tone="${toneOf(known)}"${hasWash(body) ? ' data-wash=""' : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
