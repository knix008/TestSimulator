// How a slide gets its look: which master and layout draw behind it, fills of every kind (patterns and
// textures included) as CSS and as SVG, and the details of text that CSS alone has no words for.
import { escapeHtml } from '../ui/dom.js';

/** Pattern rows (8 × 8 bits each), from the core's `slide.effects`. */
let PATTERNS = new Map();
export function setPatterns(list) { PATTERNS = new Map((list ?? []).map((p) => [p.id, p.rows])); }
export const patternIds = () => [...PATTERNS.keys()];

/** Points of one pattern cell and of a picture laid as tiles. */
export const PATTERN_SIZE = 6;
export const TILE_SIZE = 96;

const patternPath = (id) => {
  const rows = PATTERNS.get(id) ?? [0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55];
  let d = '';
  rows.forEach((bits, y) => { for (let x = 0; x < 8; x += 1) if (bits & (0x80 >> x)) d += `M${x} ${y}h1v1h-1z`; });
  return d;
};
/** A pattern as a picture address (one cell). */
export function patternUrl(fill) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8" viewBox="0 0 8 8" shape-rendering="crispEdges"><path fill="${fill.back || '#ffffff'}" d="M0 0h8v8H0z"/><path fill="${fill.color || '#000000'}" d="${patternPath(fill.pattern)}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, '%27')}`;
}

const stopColor = (s) => {
  const a = s.alpha ?? 1;
  const m = /^#?([0-9a-f]{6})$/i.exec(s.color ?? '');
  if (a >= 1 || !m) return s.color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** A fill as a CSS background (`scale`: px a point). */
export function fillCssBackground(b, scale = 1) {
  if (!b || b.type === 'none') return 'transparent';
  const stops = () => [...b.stops].sort((p, q) => (p.pos ?? 0) - (q.pos ?? 0)).map((s) => `${stopColor(s)} ${Math.round((s.pos ?? 0) * 100)}%`).join(', ');
  if (b.type === 'gradient' && b.stops?.length) return b.radial ? `radial-gradient(${stops()})` : `linear-gradient(${(b.angle ?? 90) + 90}deg, ${stops()})`;
  if (b.type === 'pattern') return `url("${patternUrl(b)}") 0 0 / ${PATTERN_SIZE * scale}px ${PATTERN_SIZE * scale}px repeat`;
  if (b.type === 'image' && b.src) return b.fit === 'tile' ? `url("${b.src}") 0 0 / ${TILE_SIZE * scale}px auto repeat` : `url("${b.src}") center / ${b.fit === 'stretch' ? '100% 100%' : 'cover'} no-repeat`;
  return stopColor({ color: b.color ?? '#ffffff', alpha: b.alpha });
}

/** The SVG definition of a fill that is not one colour, for a box of `vw` × `vh` units drawn `w` × `h` points. */
export function svgFillDef(fill, id, vw, vh, w, h) {
  const kx = vw / Math.max(0.01, w); const ky = vh / Math.max(0.01, h);
  if (fill?.type === 'pattern') return `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" width="${PATTERN_SIZE * kx}" height="${PATTERN_SIZE * ky}"><image href="${patternUrl(fill)}" width="${PATTERN_SIZE * kx}" height="${PATTERN_SIZE * ky}" preserveAspectRatio="none" style="image-rendering:pixelated"/></pattern></defs>`;
  if (fill?.type === 'image' && fill.src) {
    const src = escapeHtml(fill.src);
    if (fill.fit === 'tile') return `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" width="${TILE_SIZE * kx}" height="${TILE_SIZE * ky}"><image href="${src}" width="${TILE_SIZE * kx}" height="${TILE_SIZE * ky}" preserveAspectRatio="none"/></pattern></defs>`;
    return `<defs><pattern id="${id}" patternUnits="objectBoundingBox" width="1" height="1"><image href="${src}" width="${vw}" height="${vh}" preserveAspectRatio="${fill.fit === 'stretch' ? 'none' : 'xMidYMid slice'}"/></pattern></defs>`;
  }
  return '';
}

// ───────────────────────── masters and layouts (the same order as the core's `deck`)

export const layoutOf = (pres, slide) => (pres.layouts ?? []).find((l) => l.id === slide?.layout) ?? null;
export const masterOf = (pres, layout) => (layout?.master ? (pres.masters ?? []).find((m) => m.id === layout.master) ?? null : null);
/** The theme a slide is drawn with: its layout's master's, or the presentation's. */
export const themeOf = (pres, slide) => masterOf(pres, layoutOf(pres, slide))?.theme ?? pres.theme;
/** What draws behind a slide: { elements, background, theme }. Placeholders there only say where things go. */
export function behind(pres, slide) {
  // The master view: a layout shows its master's drawing behind, a master nothing.
  if (slide.ofMaster) return { elements: [], background: slide.background, theme: slide.theme ?? pres.theme };
  if (slide.ofLayout) { const m = masterOf(pres, slide.ofLayout); const theme = m?.theme ?? pres.theme; return { elements: slide.ofLayout.hideMaster ? [] : ((m ?? pres.master)?.elements ?? []).filter((e) => !e.placeholder), background: slide.ofLayout.background ?? theme?.background, theme }; }
  const layout = layoutOf(pres, slide);
  const other = masterOf(pres, layout);
  const theme = other?.theme ?? pres.theme;
  const drawn = (list) => (list ?? []).filter((e) => !e.placeholder);
  const elements = slide.hideMaster ? [] : [...(layout?.hideMaster ? [] : drawn((other ?? pres.master)?.elements)), ...drawn(layout?.elements)];
  return { elements, background: slide.background ?? layout?.background ?? theme?.background, theme };
}

// ───────────────────────── text

const UNDERLINES = { double: 'double', dotted: 'dotted', dash: 'dashed', dotDash: 'dashed', wavy: 'wavy' };
/** The line under and through a run: { css, inner } — `inner` goes on a second element inside. */
export function lineCss(r) {
  const strike = r.strike ? `text-decoration:line-through${r.doubleStrike ? ' double' : ''}` : '';
  const kind = r.underlineKind ?? '';
  const plain = !kind && !r.underlineColor;
  if (!r.underline) return { css: strike, inner: '' };
  if (plain && !r.doubleStrike) return { css: `text-decoration:underline${r.strike ? ' line-through' : ''}`, inner: '' };
  const under = `text-decoration:underline ${UNDERLINES[kind] ?? 'solid'} ${r.underlineColor || ''}${kind === 'heavy' ? ' 0.14em' : ''}`.trim();
  return strike || kind === 'words' ? { css: strike || 'text-decoration:none', inner: under } : { css: under, inner: '' };
}

/** Tab stops: each tab grows to its stop (called when the slide is in the page). */
export function layoutTabs(root) {
  for (const para of root.querySelectorAll('.sp-para[data-tabs]')) {
    const k = para.offsetWidth ? para.getBoundingClientRect().width / para.offsetWidth : 1;
    if (!k) continue;
    const scale = Number(para.dataset.scale) || 1;
    const stops = para.dataset.tabs.split(',').map((s) => { const [pos, align] = s.split(':'); return { pos: Number(pos) * scale, align }; });
    const left = () => para.getBoundingClientRect().left;
    const tabs = [...para.querySelectorAll('.sp-tab')];
    tabs.forEach((tab, i) => {
      tab.style.width = '1px';
      const x = (tab.getBoundingClientRect().left - left()) / k;
      const stop = stops.find((s) => s.pos > x + 0.5) ?? { pos: (Math.floor(x / (72 * scale)) + 1) * 72 * scale, align: 'left' };
      let after = 0;
      if (stop.align && stop.align !== 'left') {
        const range = document.createRange();
        range.setStartAfter(tab);
        if (tabs[i + 1]) range.setEndBefore(tabs[i + 1]); else range.setEndAfter(para.lastChild);
        const whole = range.getBoundingClientRect().width / k;
        after = stop.align === 'center' ? whole / 2 : whole;
        if (stop.align === 'decimal') {
          const text = range.toString(); const dot = text.indexOf('.');
          if (dot >= 0) after = (whole * dot) / Math.max(1, text.length);
        }
      }
      tab.style.width = `${Math.max(1, stop.pos - x - after)}px`;
    });
  }
}
