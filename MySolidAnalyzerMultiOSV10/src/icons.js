// Inline stroke icons (24×24 grid, currentColor), each in a colour of its own: icon-tones.js
// names the hue, styles.css gives each hue a shade for light and for dark themes. Every
// command has its own picture.
import { toneOf } from './icon-tones.js';
import { ICON_PATHS } from './icon-set.js';

const paths = { ...ICON_PATHS };

/** The icon for a moving background kind (`blueprint` → `animBlueprint`). */
export const animationIcon = (kind) => `anim${kind[0].toUpperCase()}${kind.slice(1)}`;
export const hasIcon = (name) => Object.hasOwn(paths, name);

/** The icon's first shape carries a light wash of its colour when it encloses something. */
const hasWash = (body) => /^<(rect|circle|ellipse)\b(?![^>]*\bfill=)/.test(body) || /^<path d="[^"]*[zZ]\s*"(?![^>]*\bfill=)[^>]*\/>/.test(body);

export function icon(name, className = 'icon') {
  const known = Object.hasOwn(paths, name) ? name : 'dot';
  const body = paths[known];
  return `<svg class="${className}" data-icon="${known}" data-tone="${toneOf(known)}"${hasWash(body) ? ' data-wash=""' : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
