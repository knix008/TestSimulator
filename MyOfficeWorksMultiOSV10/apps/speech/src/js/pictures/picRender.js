// Picture element → HTML (used by render.js for every mode: editor, thumbnails, show, print,
// image export). Shows the derived bitmap (picOut) when it matches the current settings,
// else the original with a CSS approximation until the bitmap is ready. Crop (also negative
// = Fit), crop to any shape (mask), rounded corners and the picture border (dash, compound).
import { resolveColor, PLACEHOLDER_PROMPTS } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { dashArray } from '../render/fill.js';
import { shapeGeometry } from '../render/shapes.js';
import { picKey, approxCss } from './picfx.js';

function legacyFilterCss(f) {
  if (!f) return '';
  const parts = [];
  if (f.brightness != null && f.brightness !== 100) parts.push(`brightness(${f.brightness}%)`);
  if (f.contrast != null && f.contrast !== 100) parts.push(`contrast(${f.contrast}%)`);
  if (f.saturate != null && f.saturate !== 100) parts.push(`saturate(${f.saturate}%)`);
  if (f.grayscale) parts.push(`grayscale(${f.grayscale}%)`);
  if (f.sepia) parts.push(`sepia(${f.sepia}%)`);
  if (f.blur) parts.push(`blur(${f.blur}px)`);
  if (f.hue) parts.push(`hue-rotate(${f.hue}deg)`);
  if (f.invert) parts.push(`invert(${f.invert}%)`);
  return parts.join(' ');
}

/** Frame shapes the shape library lacks (OOXML round2DiagRect / snip2DiagRect), else shapes.js. */
export function maskGeometry(mask, w, h, adj) {
  const m = Math.min(w, h);
  if (mask === 'round2DiagRect') {
    const a = Math.min(0.5, adj?.[0] ?? 0.1667) * m, b = Math.min(0.5, adj?.[1] ?? 0) * m;
    const arc = (r, x, y) => (r ? `A${r} ${r} 0 0 1 ${x} ${y}` : `L${x} ${y}`);
    return { d: `M${a} 0L${w - b} 0${arc(b, w, b)}L${w} ${h - a}${arc(a, w - a, h)}L${b} ${h}${arc(b, 0, h - b)}L0 ${a}${arc(a, a, 0)}Z` };
  }
  if (mask === 'snip2DiagRect') {
    const a = Math.min(0.5, adj?.[0] ?? 0) * m, b = Math.min(0.5, adj?.[1] ?? 0.1667) * m;
    return { d: `M${a} 0L${w - b} 0L${w} ${b}L${w} ${h - a}L${w - a} ${h}L${b} ${h}L0 ${h - b}L0 ${a}Z` };
  }
  return shapeGeometry(mask, w, h, adj);
}

/** Outline of the picture frame (mask shape / rounded rectangle), moved inwards by `inset` px. */
export function framePath(e, inset = 0) {
  const w = Math.max(1, e.w - 2 * inset), h = Math.max(1, e.h - 2 * inset);
  if (e.mask && e.mask !== 'rect') {
    const g = maskGeometry(e.mask, w, h, e.maskAdj);
    return inset ? translatePath(g.d, inset, inset) : g.d;
  }
  const r = Math.max(0, Math.min((e.radius || 0) - inset, w / 2, h / 2));
  const x = inset, y = inset;
  if (!r) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  return `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}
/** Shift an absolute SVG path (as written by shapes.js: M L C Q A Z with absolute numbers). */
export function translatePath(d, dx, dy) {
  // number pairs are x,y except the A command's radii / flags; walk the commands
  const out = [];
  const re = /([MLCQSTAHVZmlcqstahvz])([^MLCQSTAHVZmlcqstahvz]*)/g;
  let m;
  while ((m = re.exec(d))) {
    const cmd = m[1], nums = (m[2].match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || []).map(Number);
    let mapped;
    switch (cmd) {
      case 'H': mapped = nums.map((v) => v + dx); break;
      case 'V': mapped = nums.map((v) => v + dy); break;
      case 'A': mapped = nums.map((v, i) => (i % 7 === 5 ? v + dx : i % 7 === 6 ? v + dy : v)); break;
      case 'Z': case 'z': mapped = []; break;
      default: mapped = cmd === cmd.toUpperCase() ? nums.map((v, i) => (i % 2 ? v + dy : v + dx)) : nums;
    }
    out.push(cmd + mapped.map((v) => +v.toFixed(3)).join(' '));
  }
  return out.join('');
}

/** Sub-strokes of a compound line: [offset inwards from the edge, width]. OOXML cmpd values. */
export function compoundStrokes(cmpd, W) {
  switch (cmpd) {
    case 'dbl': return [[-W / 3, W / 3], [W / 3, W / 3]];
    case 'thickThin': return [[-W * 0.2, W * 0.6], [W * 0.4, W * 0.2]];
    case 'thinThick': return [[-W * 0.4, W * 0.2], [W * 0.2, W * 0.6]];
    case 'tri': return [[-W * 0.4, W * 0.2], [0, W * 0.2], [W * 0.4, W * 0.2]];
    default: return [[0, W]];
  }
}

export function pictureBorder(e, ctx) {
  const ln = e.line || {};
  if (!(ln.width > 0)) return '';
  const color = resolveColor(ln.color || '#000000', ctx.theme);
  const W = ln.width, pad = W + 2;
  const dash = dashArray(ln.dash, W);
  const strokes = compoundStrokes(ln.compound, W).map(([off, sw]) => `<path d="${framePath(e, off)}" fill="none" stroke="${color}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''} stroke-linejoin="${ln.join || 'miter'}" stroke-linecap="${ln.cap || 'butt'}"/>`).join('');
  return `<svg class="el-img-border" width="${e.w + 2 * pad}" height="${e.h + 2 * pad}" viewBox="${-pad} ${-pad} ${e.w + 2 * pad} ${e.h + 2 * pad}" style="position:absolute;left:${-pad}px;top:${-pad}px;overflow:visible;pointer-events:none">${strokes}</svg>`;
}

/** Media id the picture shows now (derived bitmap when it is current). */
export function pictureSource(e, theme) {
  const key = picKey(e, theme?.colors);
  if (!key) return { media: e.media, css: '' };
  if (e.picOut && e.picOut.key === key && e.picOut.media) return { media: e.picOut.media, css: '' };
  return { media: e.media, css: approxCss(e.pic), stale: true };
}

export function pictureInner(e, ctx) {
  const src = e.media ? pictureSource(e, ctx.theme) : null;
  let url = src ? ctx.mediaUrl(src.media) : '';
  if (!url && src && src.media !== e.media) { url = ctx.mediaUrl(e.media); src.css = approxCss(e.pic); }
  if (!url) {
    if (ctx.mode !== 'edit') return '';
    const prompt = e.placeholder ? (PLACEHOLDER_PROMPTS[e.placeholder]?.[ctx.lang || 'en'] || '') : '';
    return `<div class="img-ph"><svg viewBox="0 0 24 24" width="48" height="48"><path fill="currentColor" d="M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5z"/></svg><span>${escapeHtml(prompt)}</span></div>`;
  }
  const c = e.crop || { l: 0, t: 0, r: 0, b: 0 };
  const iw = e.w / Math.max(0.01, 1 - c.l - c.r), ih = e.h / Math.max(0.01, 1 - c.t - c.b);
  let clip = '';
  if (e.mask && e.mask !== 'rect') clip = `clip-path:path('${maskGeometry(e.mask, e.w, e.h, e.maskAdj).d}');`;
  const radius = e.radius && !clip ? `border-radius:${e.radius}px;` : '';
  const filters = [legacyFilterCss(e.filters), /filter:([^;]*)/.exec(src.css)?.[1] || ''].filter(Boolean).join(' ');
  const opacity = /opacity:([^;]*)/.exec(src.css)?.[1];
  const imgStyle = `position:absolute;left:${-c.l * iw}px;top:${-c.t * ih}px;width:${iw}px;height:${ih}px;max-width:none;max-height:none;${filters ? `filter:${filters};` : ''}${opacity ? `opacity:${opacity};` : ''}`;
  return `<div class="el-img" style="position:absolute;inset:0;overflow:hidden;${radius}${clip}">`
    + `<img src="${escapeHtml(url)}" draggable="false" alt="${escapeHtml(e.alt?.text || '')}" style="${imgStyle}"${src.stale ? ' data-pic-pending="1"' : ''}></div>${pictureBorder(e, ctx)}`;
}
