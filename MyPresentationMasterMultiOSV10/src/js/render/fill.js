// Fill / line → CSS and SVG.
import { resolveColor } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { dynamicCss } from './dynamicBg.js';   // show package: Keynote dynamic backgrounds
import { themeOf, backgroundOf } from '../core/masters.js';   // package master
import { fillCssExt, fillPaint } from './paint.js';   // package fillline: pattern / texture / picture options / rect & path gradients

export function fillCss(fill, theme, mediaUrl) {
  if (!fill || fill.type === 'none') return 'transparent';
  { const x = fillCssExt(fill, theme, mediaUrl); if (x !== undefined) return x; }   // package fillline
  if (fill.type === 'solid') return resolveColor(fill.color, theme);
  if (fill.type === 'dynamic') return dynamicCss(fill, theme);   // show package
  if (fill.type === 'gradient') {
    const stops = (fill.stops || []).map((s) => `${resolveColor(s.color, theme)} ${Math.round((s.pos ?? 0) * 100)}%`).join(', ');
    return fill.kind === 'radial' ? `radial-gradient(circle at center, ${stops})` : `linear-gradient(${(fill.angle ?? 90)}deg, ${stops})`;
  }
  if (fill.type === 'image') {
    const url = mediaUrl ? mediaUrl(fill.media) : '';
    if (!url) return '#cccccc';
    const mode = fill.mode === 'tile' ? 'repeat' : 'no-repeat';
    const size = fill.mode === 'stretch' ? '100% 100%' : fill.mode === 'tile' ? 'auto' : 'cover';
    return `center / ${size} ${mode} url("${url}")`;
  }
  return 'transparent';
}

/** SVG <defs> content + paint value for a fill. */
export function svgPaint(fill, theme, id, mediaUrl) {
  if (!fill || fill.type === 'none') return { defs: '', paint: 'none' };
  if (fill.type === 'pattern' || fill.type === 'slideBg' || (fill.type === 'gradient' && (fill.focus || fill.kind === 'rect' || fill.kind === 'path')) || (fill.type === 'image' && fill.transparency)) return fillPaint(fill, { theme, mediaUrl }, id, {});   // package fillline
  if (fill.type === 'solid') return { defs: '', paint: resolveColor(fill.color, theme) };
  if (fill.type === 'dynamic') return { defs: '', paint: resolveColor(fill.colors?.[0] || '#333333', theme) };   // show package
  if (fill.type === 'gradient') {
    const stops = (fill.stops || []).map((s) => {
      const c = resolveColor(s.color, theme);
      const m = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(c);
      const color = m ? `#${m[1]}` : c, op = m ? parseInt(m[2], 16) / 255 : 1;
      return `<stop offset="${s.pos ?? 0}" stop-color="${color}"${op < 1 ? ` stop-opacity="${op.toFixed(3)}"` : ''}/>`;
    }).join('');
    if (fill.kind === 'radial') return { defs: `<radialGradient id="${id}" cx="50%" cy="50%" r="70%">${stops}</radialGradient>`, paint: `url(#${id})` };
    // CSS angle (0 = to top, 90 = to right) → SVG vector
    const a = (((fill.angle ?? 90) - 90) * Math.PI) / 180;
    const x = Math.cos(a) / 2, y = Math.sin(a) / 2;
    return { defs: `<linearGradient id="${id}" x1="${(0.5 - x).toFixed(3)}" y1="${(0.5 - y).toFixed(3)}" x2="${(0.5 + x).toFixed(3)}" y2="${(0.5 + y).toFixed(3)}">${stops}</linearGradient>`, paint: `url(#${id})` };
  }
  if (fill.type === 'image') {
    const url = mediaUrl ? mediaUrl(fill.media) : '';
    const ar = fill.mode === 'stretch' ? 'none' : 'xMidYMid slice';
    return { defs: `<pattern id="${id}" patternContentUnits="objectBoundingBox" width="1" height="1"><image href="${escapeHtml(url)}" width="1" height="1" preserveAspectRatio="${ar}"/></pattern>`, paint: `url(#${id})` };
  }
  return { defs: '', paint: 'none' };
}

// package fillline: every DrawingML preset dash (multiples of the line width); dot = sysDot, sparseDot = OOXML 'dot'
export const DASHES = { solid: '', dash: '4 3', dot: '1 1', dashDot: '4 3 1 3', longDash: '8 3', longDashDot: '8 3 1 3', longDashDotDot: '8 3 1 3 1 3', sysDash: '3 1', sysDashDot: '3 1 1 1', sysDashDotDot: '3 1 1 1 1 1', sparseDot: '1 3' };
export function dashArray(dash, width) {
  const d = DASHES[dash] || '';
  return d ? d.split(' ').map((v) => Number(v) * Math.max(1, width)).join(' ') : '';
}

/** Arrow-head markers for a line. */
export function markerDefs(line, color, id) {
  const defs = [];
  const mk = (kind, end) => {
    if (!kind || kind === 'none') return '';
    const mid = `${id}-${end}`;
    let shape;
    switch (kind) {
      case 'triangle': shape = '<path d="M0,0 L10,5 L0,10 z"/>'; break;
      case 'stealth': shape = '<path d="M0,0 L10,5 L0,10 L3,5 z"/>'; break;
      case 'oval': shape = '<circle cx="5" cy="5" r="4"/>'; break;
      case 'diamond': shape = '<path d="M0,5 L5,0 L10,5 L5,10 z"/>'; break;
      default: shape = '<path d="M0,0 L10,5 L0,10" fill="none" stroke-width="1.6" stroke="' + color + '"/>';
    }
    defs.push(`<marker id="${mid}" viewBox="0 0 10 10" refX="${kind === 'oval' || kind === 'diamond' ? 5 : 8}" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse" markerUnits="strokeWidth" fill="${color}">${shape}</marker>`);
    return `url(#${mid})`;
  };
  const start = mk(line?.head, 'h');
  const end = mk(line?.tail, 't');
  return { defs: defs.join(''), start, end };
}

export function backgroundCss(slide, doc, mediaUrl) {
  // package master: own → layout → master → (master's) theme background
  const theme = doc.masters ? themeOf(doc, slide?.isMaster ? { master: slide.masterId } : slide) : doc.theme;
  const fill = (doc.masters ? backgroundOf(doc, slide) : slide?.background || doc.master?.background || doc.theme.background) || { type: 'solid', color: theme.colors.bg };
  return fillCss(fill, theme, mediaUrl);
}
