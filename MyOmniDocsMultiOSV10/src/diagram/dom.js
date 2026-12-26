// Small helpers of the diagram editor that need the page: the theme's colours, text measuring, frames.
import { DEFAULT_FONT } from './core/svg.js';

export { escapeHtml } from '../ui/dom.js';

export const CANVAS_ZOOM = { min: 10, max: 800 };
export const GRID_SIZES = { fine: 10, normal: 20, coarse: 40 };

/** The program theme's brightness and colours: the canvas and the page thumbnails are drawn in them. */
export function screenTheme() {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const v = (name) => css.getPropertyValue(name).trim();
  return { dark: root.style.colorScheme === 'dark', surface: v('--surface'), text: v('--text'), muted: v('--muted'), panel: v('--panel') || v('--surface') };
}

/** Runs `fn` at most once per animation frame. */
export function frameThrottle(fn) {
  let scheduled = false;
  let last = [];
  return (...args) => {
    last = args;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; fn(...last); });
  };
}

let context = null;
/** The width of a line of text in px, in a shape's text style. */
export function measure(text, style = {}) {
  context ??= document.createElement('canvas').getContext('2d');
  context.font = `${style.italic ? 'italic ' : ''}${style.bold ? '700 ' : ''}${style.fontSize ?? 13}px ${style.font ? `"${style.font}", ` : ''}${DEFAULT_FONT}`;
  return context.measureText(String(text ?? '')).width;
}
