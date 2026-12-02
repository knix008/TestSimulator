// package designfile — View › Color / Grayscale / Black and White. Every element has a grayscale
// setting `bwMode` (OOXML ST_BlackWhiteMode, `p:spPr bwMode`): how it looks in the Grayscale and the
// Black and White views and when printed in grayscale / pure black and white. DOM-free.
import { resolveColor } from '../core/model.js';

/** Settings offered in the Grayscale / Black and White context menu (OOXML values). */
export const BW_MODES = ['auto', 'gray', 'ltGray', 'invGray', 'grayWhite', 'blackGray', 'blackWhite', 'black', 'white', 'hidden'];
export const COLOR_MODES = ['color', 'gray', 'bw'];

const P = (c) => { const m = /^#([0-9a-f]{6})([0-9a-f]{2})?/i.exec(c || ''); return m ? { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16), a: m[2] || '' } : null; };
/** Gray of a colour (Rec. 601 luma), alpha kept. */
export function grayOf(c) {
  const p = P(c);
  if (!p) return c;
  const y = Math.round(0.299 * p.r + 0.587 * p.g + 0.114 * p.b).toString(16).padStart(2, '0');
  return `#${y}${y}${y}${p.a}`;
}
const WHITE = '#ffffff', BLACK = '#000000', GRAY = '#7f7f7f';

/** The setting that applies in a view: 'auto' becomes gray (Grayscale) or black-and-white (pure B&W);
 *  pictures and media stay grayscale in the B&W view (as PowerPoint draws them). */
export function effectiveMode(e, view) {
  const m = BW_MODES.includes(e?.bwMode) ? e.bwMode : 'auto';
  if (m !== 'auto') return m;
  if (view === 'gray') return 'gray';
  return ['image', 'media', 'camera', 'model3d', 'onlineVideo', 'gallery', 'chart', 'attachment'].includes(e?.type) ? 'gray' : 'blackWhite';
}

/** CSS filter for a whole object (pictures, charts, tables, groups' leaves without own colours). */
export function modeFilter(mode) {
  switch (mode) {
    case 'gray': return 'grayscale(1)';
    case 'ltGray': return 'grayscale(1) brightness(1.4) contrast(.6)';
    case 'invGray': return 'grayscale(1) invert(1)';
    case 'grayWhite': return 'grayscale(1) brightness(1.6) contrast(.45)';
    case 'blackGray': return 'grayscale(1) contrast(1.4)';
    case 'blackWhite': return 'grayscale(1) contrast(40) brightness(1.1)';
    case 'black': return 'brightness(0)';
    case 'white': return 'brightness(0) invert(1)';
    default: return '';
  }
}

// colour roles of a mode: [fill, line, text] — a function of the original colour, or a fixed colour
const ROLES = {
  grayWhite: [() => WHITE, () => GRAY, () => BLACK],
  blackGray: [(c) => grayOf(c), () => BLACK, () => BLACK],
  blackWhite: [() => WHITE, () => BLACK, () => BLACK],
  black: [() => BLACK, () => BLACK, (c, hasFill) => (hasFill ? WHITE : BLACK)],
  white: [() => WHITE, () => WHITE, () => WHITE],
};
const recolorFill = (f, fn, theme) => {
  if (!f || f.type === 'none') return f;
  if (f.type === 'solid') return { type: 'solid', color: fn(resolveColor(f.color, theme)) };
  if (f.type === 'gradient') return { ...f, stops: f.stops.map((s) => ({ ...s, color: fn(resolveColor(s.color, theme)) })) };
  if (f.type === 'pattern') return { ...f, fg: fn(resolveColor(f.fg, theme)), bg: fn(resolveColor(f.bg, theme)) };
  return { type: 'solid', color: fn('#c0c0c0') };   // picture / dynamic fills
};
const recolorText = (tb, fn, hasFill, theme) => (tb ? { ...tb, paragraphs: (tb.paragraphs || []).map((p) => ({ ...p, runs: (p.runs || []).map((r) => ({ ...r, color: fn(resolveColor(r.color || 'theme:text', theme), hasFill), highlight: r.highlight ? WHITE : r.highlight, fill: undefined, outline: r.outline ? { ...r.outline, color: BLACK } : r.outline, glow: undefined, shadow: undefined })) })) } : tb);

/**
 * The element as it is drawn in a colour view: { el, filter } — `el` may be a recoloured copy,
 * `filter` a CSS filter for the object; null = not drawn ('hidden', Don't Show).
 */
export function bwApply(e, view, theme) {
  if (!view || view === 'color') return { el: e, filter: '' };
  const mode = effectiveMode(e, view);
  if (mode === 'hidden') return null;
  if (e.type === 'group') {
    const own = BW_MODES.includes(e.bwMode) && e.bwMode !== 'auto' ? e.bwMode : null;
    const children = (e.children || []).map((c) => bwApply(own && (!c.bwMode || c.bwMode === 'auto') ? { ...c, bwMode: own } : c, view, theme)).filter(Boolean).map((r) => ({ ...r.el, _bwDone: true, _bwFilter: r.filter || '' }));
    return { el: { ...e, children }, filter: '' };
  }
  const roles = ROLES[mode];
  const recolorable = roles && ['shape', 'text', 'line', 'freeform', 'icon', 'equation', 'ink'].includes(e.type);
  if (!recolorable) return { el: e, filter: modeFilter(mode) };
  const [fFill, fLine, fText] = roles;
  const out = { ...e };
  const hasFill = !!(e.fill && e.fill.type && e.fill.type !== 'none');
  if (e.fill) out.fill = recolorFill(e.fill, fFill, theme);
  if (e.line) out.line = { ...e.line, color: fLine(resolveColor(e.line.color || 'theme:text', theme)) };
  if (e.text) out.text = recolorText(e.text, fText, hasFill, theme);
  if (e.type === 'icon') out.color = fFill === ROLES.blackWhite[0] ? BLACK : fFill(resolveColor(e.color || 'theme:accent1', theme));
  if (e.type === 'equation') out.color = fText(resolveColor(e.color || 'theme:text', theme), false);
  if (e.type === 'ink') out.strokes = (e.strokes || []).map((s) => ({ ...s, color: fLine(s.color), effect: 'none' }));
  out.shadow = null; out.glow = null; out.reflection = null;
  return { el: out, filter: '' };
}

/** Slide background in a colour view: gray of the background (Grayscale), white (Black and White). */
export function bwBackgroundFilter(view) { return view === 'gray' ? 'grayscale(1)' : view === 'bw' ? 'grayscale(1) brightness(10)' : ''; }
