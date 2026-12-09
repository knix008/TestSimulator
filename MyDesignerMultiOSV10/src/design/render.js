// Elements and pages as SVG. The editor, the page thumbnails, presentations and every export draw
// with these same functions, so what is on screen is what is saved. Each element is a <g> placed by
// its box (translate, turn about its centre, flip) and drawn in its own coordinates (0, 0 to w × h).
import { shapePath } from './shapes.js';
import { layoutText, fontStack, cased } from './textlayout.js';
import { chartSvg } from './charts.js';
import { GRAPHIC_ICONS, FILTERS, patternTile } from './library.js';
import { isGradient } from './model.js';
import { strokeLook, lookAttrs } from './brushes.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Collects the <defs> (gradients, clips, filters) one page needs; ids are unique per render. */
class Defs {
  constructor(prefix) { this.prefix = prefix; this.n = 0; this.items = []; }
  id() { this.n += 1; return `${this.prefix}${this.n}`; }
  add(markup) { this.items.push(markup); }
  toString() { return this.items.length ? `<defs>${this.items.join('')}</defs>` : ''; }
}

let renderSerial = 0;

/** A paint: a colour, 'none', or a gradient (its definition added to defs). */
function paint(fill, defs, w, h) {
  if (!fill) return 'none';
  if (!isGradient(fill)) return esc(fill);
  const id = defs.id();
  const stops = [...fill.stops].sort((x, y) => x[0] - y[0]).map(([o, c]) => `<stop offset="${r2(o)}" stop-color="${esc(c)}"/>`).join('');
  if (fill.type === 'radial') defs.add(`<radialGradient id="${id}" cx="${r2(fill.cx ?? 0.5)}" cy="${r2(fill.cy ?? 0.5)}" r="${r2(fill.r ?? 0.6)}">${stops}</radialGradient>`);
  else {
    // The angle turns the gradient about the box's centre (0°: left to right, 90°: top to bottom).
    const a = ((fill.angle ?? 0) * Math.PI) / 180;
    const dx = Math.cos(a) / 2;
    const dy = Math.sin(a) / 2;
    defs.add(`<linearGradient id="${id}" x1="${r2(0.5 - dx)}" y1="${r2(0.5 - dy)}" x2="${r2(0.5 + dx)}" y2="${r2(0.5 + dy)}">${stops}</linearGradient>`);
  }
  return `url(#${id})`;
}

const DASHES = { solid: '', dash: (w) => `${r2(w * 3)} ${r2(w * 2)}`, dot: (w) => `${r2(Math.max(0.1, w * 0.01))} ${r2(w * 2)}`, longDash: (w) => `${r2(w * 6)} ${r2(w * 3)}` };
const dashOf = (dash, width) => (DASHES[dash] && dash !== 'solid' ? ` stroke-dasharray="${DASHES[dash](width)}"${dash === 'dot' ? ' stroke-linecap="round"' : ''}` : '');

/** The shadow filter of an element (or '' when it has none). */
function shadowFilter(shadow, defs) {
  if (!shadow || (!shadow.blur && !shadow.x && !shadow.y)) return '';
  const id = defs.id();
  defs.add(`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feDropShadow dx="${r2(shadow.x)}" dy="${r2(shadow.y)}" stdDeviation="${r2((shadow.blur || 0) / 2)}" flood-color="${esc(shadow.color || 'rgba(0,0,0,0.3)')}"/></filter>`);
  return id;
}

// ───────────────────────── text

/** Text lines as <text> elements (the box's own coordinates); `fill` overrides the colour. */
function textLines(el, layout, { fill, stroke, strokeWidth = 0, dx = 0, dy = 0, top = 0, width = el.w, opacity } = {}) {
  const color = fill ?? el.color ?? '#000';
  const anchor = { left: 'start', center: 'middle', right: 'end', justify: 'start' }[el.align] ?? 'start';
  const deco = [el.underline ? 'underline' : '', el.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  const attrs = `font-family="${esc(fontStack(el.font))}" font-size="${r2(layout.size)}" font-weight="${el.bold ? 700 : 400}"${el.italic ? ' font-style="italic"' : ''}${deco ? ` text-decoration="${deco}"` : ''}${layout.letterSpacing ? ` letter-spacing="${r2(layout.letterSpacing)}"` : ''}`;
  const paintAttrs = `fill="${esc(color)}"${stroke ? ` stroke="${esc(stroke)}" stroke-width="${r2(strokeWidth)}" stroke-linejoin="round" paint-order="stroke"` : ''}${opacity !== undefined ? ` opacity="${r2(opacity)}"` : ''}`;
  let out = '';
  layout.lines.forEach((line, i) => {
    const y = top + i * layout.lineHeight + layout.lineHeight / 2 + dy;
    const inner = width - line.x;
    const x = line.x + dx + (anchor === 'middle' ? inner / 2 : anchor === 'end' ? inner : 0);
    if (line.marker) {
      const mx = dx + (anchor === 'middle' ? (width - line.width) / 2 + line.x - layout.size * 1.2 : anchor === 'end' ? width - line.width - layout.size * 1.2 : 0);
      out += `<text x="${r2(mx)}" y="${r2(y)}" dominant-baseline="central" ${attrs} ${paintAttrs}>${esc(line.marker)}</text>`;
    }
    if (!line.text) return;
    const justify = el.align === 'justify' && !line.last && line.width < inner;
    out += `<text x="${r2(x)}" y="${r2(y)}" dominant-baseline="central" text-anchor="${anchor}" ${attrs} ${paintAttrs}${justify ? ` textLength="${r2(inner)}" lengthAdjust="spacing"` : ''} xml:space="preserve">${esc(line.text)}</text>`;
  });
  return out;
}

/** A text box with its effect (shadow, lift, hollow, outline, neon, echo, glitch, splice, background) or curve. */
function textSvg(el, defs, { width = el.w, height = el.h, valign = 'top' } = {}) {
  const fx = el.effect ?? { kind: 'none' };
  const fxColor = fx.color ?? (fx.kind === 'neon' ? '#ec4899' : fx.kind === 'background' ? '#fde047' : '#000000');
  if (el.curve && el.type === 'text') return curvedText(el, defs);
  const layout = layoutText(el, width);
  const top = valign === 'middle' ? (height - layout.height) / 2 : valign === 'bottom' ? height - layout.height : 0;
  const base = { top, width };
  switch (fx.kind) {
    case 'shadow': {
      const id = defs.id();
      const o = (fx.offset ?? 50) / 100 * layout.size * 0.12;
      defs.add(`<filter id="${id}" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="${r2(o)}" dy="${r2(o)}" stdDeviation="${r2((fx.blur ?? 30) / 100 * layout.size * 0.1)}" flood-color="${esc(fxColor)}" flood-opacity="${r2((fx.alpha ?? 60) / 100)}"/></filter>`);
      return `<g filter="url(#${id})">${textLines(el, layout, base)}</g>`;
    }
    case 'lift': {
      const id = defs.id();
      defs.add(`<filter id="${id}" x="-20%" y="-30%" width="140%" height="180%"><feDropShadow dx="0" dy="${r2(layout.size * 0.06)}" stdDeviation="${r2(layout.size * 0.12)}" flood-color="#000" flood-opacity="${r2((fx.alpha ?? 45) / 100)}"/></filter>`);
      return `<g filter="url(#${id})">${textLines(el, layout, base)}</g>`;
    }
    case 'hollow':
      return textLines(el, layout, { ...base, fill: 'none', stroke: fx.color ?? el.color, strokeWidth: fx.width ?? Math.max(1, layout.size * 0.03) });
    case 'outline':
      return textLines(el, layout, { ...base, stroke: fxColor, strokeWidth: fx.width ?? Math.max(1.5, layout.size * 0.08) });
    case 'splice':
      return textLines(el, layout, { ...base, fill: fxColor, dx: layout.size * 0.05, dy: layout.size * 0.05 }) + textLines(el, layout, { ...base, fill: 'none', stroke: el.color, strokeWidth: Math.max(1, layout.size * 0.03) });
    case 'echo':
      return [0.2, 0.45].map((a, i) => textLines(el, layout, { ...base, opacity: a, dx: (2 - i) * layout.size * 0.06, dy: (2 - i) * layout.size * 0.06, fill: fx.color ?? el.color })).join('') + textLines(el, layout, base);
    case 'glitch':
      return textLines(el, layout, { ...base, fill: '#00e5ff', dx: -layout.size * 0.04 }) + textLines(el, layout, { ...base, fill: '#ff2bd6', dx: layout.size * 0.04 }) + textLines(el, layout, base);
    case 'neon': {
      const id = defs.id();
      defs.add(`<filter id="${id}" x="-30%" y="-50%" width="160%" height="200%"><feGaussianBlur in="SourceAlpha" stdDeviation="${r2(layout.size * 0.08)}" result="b"/><feFlood flood-color="${esc(fxColor)}"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`);
      return `<g filter="url(#${id})">${textLines(el, layout, base)}</g>`;
    }
    case 'background': {
      const pad = layout.size * 0.25;
      let rects = '';
      layout.lines.forEach((line, i) => {
        if (!line.text && !line.marker) return;
        const lw = line.width + (line.marker ? layout.size * 1.4 : 0);
        const inner = width - line.x;
        const x = el.align === 'center' ? (width - lw) / 2 : el.align === 'right' ? width - lw : line.marker ? 0 : line.x;
        rects += `<rect x="${r2(x - pad)}" y="${r2(top + i * layout.lineHeight)}" width="${r2(Math.min(inner + line.x, lw) + pad * 2)}" height="${r2(layout.lineHeight)}" rx="${r2((fx.round ?? 30) / 100 * layout.lineHeight / 2)}" fill="${esc(fxColor)}"/>`;
      });
      return rects + textLines(el, layout, base);
    }
    default:
      return textLines(el, layout, base);
  }
}

/** Text along an arc: curve −100…100 (negative bends down). One line. */
function curvedText(el, defs) {
  const text = cased(String(el.text ?? '').replace(/\n+/g, ' '), el.case);
  const k = Math.max(-100, Math.min(100, el.curve)) / 100;
  const w = el.w;
  const r = w / (Math.abs(k) * Math.PI * 0.9 + 0.0001);
  const sag = r - Math.sqrt(Math.max(0, r * r - (w / 2) ** 2));
  const id = defs.id();
  const midY = el.h / 2;
  const d = k > 0
    ? `M0 ${r2(midY + sag / 2)}A${r2(r)} ${r2(r)} 0 0 1 ${r2(w)} ${r2(midY + sag / 2)}`
    : `M0 ${r2(midY - sag / 2)}A${r2(r)} ${r2(r)} 0 0 0 ${r2(w)} ${r2(midY - sag / 2)}`;
  defs.add(`<path id="${id}" d="${d}"/>`);
  return `<text font-family="${esc(fontStack(el.font))}" font-size="${r2(el.size)}" font-weight="${el.bold ? 700 : 400}"${el.italic ? ' font-style="italic"' : ''} fill="${esc(el.color)}"${el.letterSpacing ? ` letter-spacing="${r2(el.letterSpacing * el.size / 100)}"` : ''} dominant-baseline="central"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${esc(text)}</textPath></text>`;
}

/** A curved text's box height: the arc's sag and the text. */
export function curvedHeight(el) {
  const k = Math.abs(Math.max(-100, Math.min(100, el.curve)) / 100);
  if (!k) return el.size * (el.lineHeight || 1.3);
  const r = el.w / (k * Math.PI * 0.9);
  const sag = r - Math.sqrt(Math.max(0, r * r - (el.w / 2) ** 2));
  return Math.ceil(sag + el.size * 1.6);
}

// ───────────────────────── pictures

/** The adjustments of a picture (its filter preset, then its own sliders on top). */
export function adjustmentsOf(el) {
  const base = FILTERS[el.filter] ?? {};
  const own = el.adjust ?? {};
  const out = { ...base };
  for (const [k, v] of Object.entries(own)) out[k] = (out[k] ?? 0) + Number(v || 0);
  return out;
}

function pictureFilter(el, defs) {
  const a = adjustmentsOf(el);
  const parts = [];
  const sat = a.saturation ? 1 + a.saturation / 100 : 1;
  if (a.sepia) {
    const s = Math.min(1, a.sepia / 100);
    const m = [0.393 + 0.607 * (1 - s), 0.769 - 0.769 * (1 - s), 0.189 - 0.189 * (1 - s), 0, 0, 0.349 - 0.349 * (1 - s), 0.686 + 0.314 * (1 - s), 0.168 - 0.168 * (1 - s), 0, 0, 0.272 - 0.272 * (1 - s), 0.534 - 0.534 * (1 - s), 0.131 + 0.869 * (1 - s), 0, 0, 0, 0, 0, 1, 0];
    parts.push(`<feColorMatrix type="matrix" values="${m.map(r2).join(' ')}"/>`);
  }
  if (sat !== 1) parts.push(`<feColorMatrix type="saturate" values="${r2(Math.max(0, sat))}"/>`);
  if (a.hue) parts.push(`<feColorMatrix type="hueRotate" values="${r2(a.hue * 1.8)}"/>`);
  const b = 1 + (a.brightness ?? 0) / 100;
  const c = 1 + (a.contrast ?? 0) / 100;
  const t = (a.temperature ?? 0) / 100;
  if (b !== 1 || c !== 1 || t) {
    const fn = (shift) => `type="linear" slope="${r2(b * c)}" intercept="${r2(0.5 - 0.5 * c + shift)}"`;
    parts.push(`<feComponentTransfer><feFuncR ${fn(t * 0.12)}/><feFuncG ${fn(t * 0.02)}/><feFuncB ${fn(-t * 0.12)}/></feComponentTransfer>`);
  }
  if (a.blur) parts.push(`<feGaussianBlur stdDeviation="${r2(Math.max(0, a.blur) / 100 * Math.min(el.w, el.h) * 0.05)}"/>`);
  if (!parts.length) return '';
  const id = defs.id();
  defs.add(`<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${parts.join('')}</filter>`);
  return id;
}

/** A picture or a frame: cropped, masked by its shape, adjusted, with its border. */
function pictureSvg(el, defs, { editing = false } = {}) {
  const w = el.w;
  const h = el.h;
  const mask = el.type === 'frame' ? el.mask || 'rect' : el.mask && el.mask !== 'none' ? el.mask : el.radius ? 'rect' : '';
  const clipPath = mask ? shapePath(mask, w, h, el.radius) : '';
  let clip = '';
  if (clipPath) {
    clip = defs.id();
    defs.add(`<clipPath id="${clip}"><path d="${clipPath}"/></clipPath>`);
  }
  let body;
  if (!el.src) {
    // An empty frame: a grey placeholder with a picture sign.
    const s = Math.min(w, h) * 0.28;
    body = `<rect width="${r2(w)}" height="${r2(h)}" fill="#d9dde4"/><g transform="translate(${r2(w / 2 - s / 2)} ${r2(h / 2 - s / 2)}) scale(${r2(s / 24)})" fill="none" stroke="#8a93a3" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></g>`;
  } else {
    const crop = el.crop ?? { x: 0, y: 0, w: 1, h: 1 };
    const nw = el.natW || w;
    const nh = el.natH || h;
    const vb = `${r2(crop.x * nw)} ${r2(crop.y * nh)} ${r2(Math.max(0.001, crop.w) * nw)} ${r2(Math.max(0.001, crop.h) * nh)}`;
    const filter = pictureFilter(el, defs);
    body = `<svg width="${r2(w)}" height="${r2(h)}" viewBox="${vb}" preserveAspectRatio="none" overflow="hidden"><image href="${esc(el.src)}" width="${r2(nw)}" height="${r2(nh)}" preserveAspectRatio="none"${filter ? ` filter="url(#${filter})"` : ''}/></svg>`;
    const v = adjustmentsOf(el).vignette;
    if (v > 0) {
      const id = defs.id();
      defs.add(`<radialGradient id="${id}" cx="0.5" cy="0.5" r="0.75"><stop offset="0.45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${r2(Math.min(1, v / 100))}"/></radialGradient>`);
      body += `<rect width="${r2(w)}" height="${r2(h)}" fill="url(#${id})"/>`;
    }
  }
  let out = clip ? `<g clip-path="url(#${clip})">${body}</g>` : body;
  if (el.stroke && el.strokeWidth) out += `<path d="${clipPath || shapePath('rect', w, h)}" fill="none" stroke="${esc(el.stroke)}" stroke-width="${r2(el.strokeWidth)}"${dashOf(el.dash, el.strokeWidth)}/>`;
  if (editing) out += '';
  return out;
}

/** A video: its first picture with a play sign (the slide show plays the video over it). */
function videoSvg(el, defs, opts) {
  const w = el.w;
  const h = el.h;
  const picture = el.poster
    ? pictureSvg({ ...el, type: 'image', src: el.poster, natW: el.natW || w, natH: el.natH || h, crop: { x: 0, y: 0, w: 1, h: 1 }, mask: el.radius ? 'rect' : 'none' }, defs, opts)
    : `<rect width="${r2(w)}" height="${r2(h)}" rx="${r2(el.radius || 0)}" fill="#1f2430"/>`;
  const r = Math.max(10, Math.min(60, Math.min(w, h) * 0.12));
  const cx = w / 2;
  const cy = h / 2;
  return `${picture}<g class="video-badge"><circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r)}" fill="rgba(0,0,0,0.55)" stroke="#ffffff" stroke-width="${r2(r * 0.08)}"/><path d="M${r2(cx - r * 0.32)} ${r2(cy - r * 0.45)}L${r2(cx + r * 0.5)} ${r2(cy)}L${r2(cx - r * 0.32)} ${r2(cy + r * 0.45)}Z" fill="#ffffff"/></g>`;
}

// ───────────────────────── lines, drawings, tables, QR codes

function capMarker(kind, color, width, defs, start) {
  if (!kind || kind === 'none') return '';
  const id = defs.id();
  const s = 3;
  const shapes = {
    arrow: `<path d="M0 0L${s * 2} ${s}L0 ${s * 2}" fill="none" stroke="${esc(color)}" stroke-width="${r2(0.9)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    triangle: `<path d="M0 0L${s * 2} ${s}L0 ${s * 2}Z" fill="${esc(color)}"/>`,
    circle: `<circle cx="${s}" cy="${s}" r="${s * 0.8}" fill="${esc(color)}"/>`,
    square: `<rect x="${s * 0.25}" y="${s * 0.25}" width="${s * 1.5}" height="${s * 1.5}" fill="${esc(color)}"/>`,
    bar: `<path d="M${s} 0V${s * 2}" stroke="${esc(color)}" stroke-width="0.9"/>`,
  };
  const refX = kind === 'arrow' || kind === 'triangle' ? s * 1.6 : s;
  defs.add(`<marker id="${id}" viewBox="-1 -1 ${s * 2 + 2} ${s * 2 + 2}" refX="${refX}" refY="${s}" markerWidth="${s * 1.4}" markerHeight="${s * 1.4}" orient="${start ? 'auto-start-reverse' : 'auto'}" markerUnits="strokeWidth">${shapes[kind] ?? ''}</marker>`);
  return id;
}

/** A line's path in page coordinates (straight, elbow or curved). */
export function linePath(el) {
  const { x1, y1, x2, y2 } = el;
  if (el.curve === 'elbow') {
    const mx = (x1 + x2) / 2;
    return `M${r2(x1)} ${r2(y1)}H${r2(mx)}V${r2(y2)}H${r2(x2)}`;
  }
  if (el.curve === 'curve') {
    const mx = (x1 + x2) / 2;
    return `M${r2(x1)} ${r2(y1)}C${r2(mx)} ${r2(y1)} ${r2(mx)} ${r2(y2)} ${r2(x2)} ${r2(y2)}`;
  }
  return `M${r2(x1)} ${r2(y1)}L${r2(x2)} ${r2(y2)}`;
}

function lineSvg(el, defs) {
  const sw = el.strokeWidth || 1;
  const start = capMarker(el.startCap, el.stroke, sw, defs, true);
  const end = capMarker(el.endCap, el.stroke, sw, defs, false);
  return `<path d="${linePath(el)}" fill="none" stroke="${esc(el.stroke)}" stroke-width="${r2(sw)}" stroke-linecap="round" stroke-linejoin="round"${dashOf(el.dash, sw)}${start ? ` marker-start="url(#${start})"` : ''}${end ? ` marker-end="url(#${end})"` : ''}/>`;
}

function drawSvg(el) {
  const sx = el.w / (el.vw || 1);
  const sy = el.h / (el.vh || 1);
  // A line brush may draw more than one path (neon's glow and core, crayon's three lines).
  const inner = el.mode === 'stroke'
    ? strokeLook(el.brush, el.size).map((layer) => `<path d="${esc(el.d)}" fill="none" ${lookAttrs(layer, esc(el.color))} vector-effect="non-scaling-stroke"/>`).join('')
    : `<path d="${esc(el.d)}" fill="${esc(el.color)}"/>`;
  return `<g transform="scale(${r2(sx * 1000) / 1000} ${r2(sy * 1000) / 1000})">${inner}</g>`;
}

function tableSvg(el, defs) {
  const rows = el.rows ?? [];
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const widths = (el.colW?.length === cols ? el.colW : Array(cols).fill(1 / cols)).map((f) => f * el.w);
  const pad = el.pad ?? el.size * 0.5;
  const heights = rows.map((row, r) => Math.max(el.size * 1.6, ...row.map((cell, c) => layoutText({ ...el, text: cell, bold: el.bold || (el.header && r === 0), list: 'none', align: 'left' }, Math.max(4, widths[c] - pad * 2)).height + pad * 2)));
  const total = heights.reduce((a, b) => a + b, 0) || 1;
  // The table fills its box: rows grow together when the box is taller than the text needs.
  const scale = el.h > total ? el.h / total : 1;
  let y = 0;
  let out = '';
  rows.forEach((row, r) => {
    const rh = heights[r] * scale;
    let x = 0;
    const header = el.header && r === 0;
    const fill = header ? el.headerFill : r % 2 === 0 && el.altFill ? el.altFill : el.fill;
    for (let c = 0; c < cols; c += 1) {
      const cw = widths[c];
      out += `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(cw)}" height="${r2(rh)}" fill="${esc(fill || 'none')}" stroke="${esc(el.stroke || 'none')}" stroke-width="${r2(el.strokeWidth || 0)}"/>`;
      const cellEl = { ...el, text: row[c] ?? '', color: header ? el.headerColor : el.color, bold: el.bold || header, list: 'none', effect: { kind: 'none' }, curve: 0 };
      const layout = layoutText(cellEl, Math.max(4, cw - pad * 2));
      out += `<g transform="translate(${r2(x + pad)} ${r2(y + (rh - layout.height) / 2)})">${textLines(cellEl, layout, { width: cw - pad * 2 })}</g>`;
      x += cw;
    }
    y += rh;
  });
  void defs;
  return out;
}

/** The height a table needs for its text (it never shrinks below that). */
export function tableHeight(el) {
  const rows = el.rows ?? [];
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const widths = (el.colW?.length === cols ? el.colW : Array(cols).fill(1 / cols)).map((f) => f * el.w);
  const pad = el.pad ?? el.size * 0.5;
  return Math.ceil(rows.reduce((sum, row, r) => sum + Math.max(el.size * 1.6, ...row.map((cell, c) => layoutText({ ...el, text: cell, bold: el.bold || (el.header && r === 0), list: 'none' }, Math.max(4, widths[c] - pad * 2)).height + pad * 2)), 0));
}

function qrSvg(el) {
  const n = el.qr?.size || 0;
  const bits = el.qr?.modules || '';
  const quiet = 2;
  const total = n + quiet * 2;
  let d = '';
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (bits[y * n + x] === '1') d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
  return `<g transform="scale(${r2((el.w / (total || 1)) * 10000) / 10000} ${r2((el.h / (total || 1)) * 10000) / 10000})"><rect width="${total}" height="${total}" fill="${esc(el.bg || 'none')}"/><path d="${d}" fill="${esc(el.fg)}" shape-rendering="crispEdges"/></g>`;
}

function iconSvg(el) {
  const body = GRAPHIC_ICONS[el.icon] ?? GRAPHIC_ICONS.star;
  return `<g transform="scale(${r2((el.w / 24) * 1000) / 1000} ${r2((el.h / 24) * 1000) / 1000})" fill="none" stroke="${esc(el.color)}" stroke-width="${r2(el.strokeWidth || 2)}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke">${body}</g>`;
}

function emojiSvg(el) {
  const size = Math.min(el.w, el.h);
  return `<text x="${r2(el.w / 2)}" y="${r2(el.h / 2)}" font-size="${r2(size * 0.82)}" text-anchor="middle" dominant-baseline="central" font-family="'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif">${esc(el.char)}</text>`;
}

function shapeSvg(el, defs, opts) {
  const d = shapePath(el.shape, el.w, el.h, el.radius);
  let out = `<path d="${d}" fill="${paint(el.fill, defs, el.w, el.h)}" fill-rule="evenodd"${el.stroke && el.strokeWidth ? ` stroke="${esc(el.stroke)}" stroke-width="${r2(el.strokeWidth)}" stroke-linejoin="round"${dashOf(el.dash, el.strokeWidth)}` : ''}/>`;
  if (el.text && !(opts.editingId === el.id)) {
    const pad = Math.min(el.w, el.h) * 0.08 + 4;
    out += `<g transform="translate(${r2(pad)} ${r2(pad)})">${textSvg({ ...el, list: el.list ?? 'none', effect: el.effect ?? { kind: 'none' }, curve: 0 }, defs, { width: el.w - pad * 2, height: el.h - pad * 2, valign: el.valign ?? 'middle' })}</g>`;
  }
  return out;
}

/** An element's drawing in its own coordinates. */
function body(el, defs, opts) {
  switch (el.type) {
    case 'text': return opts.editingId === el.id ? '' : textSvg(el, defs);
    case 'shape': return shapeSvg(el, defs, opts);
    case 'image':
    case 'frame': return pictureSvg(el, defs, opts);
    case 'draw': return drawSvg(el);
    case 'icon': return iconSvg(el);
    case 'emoji': return emojiSvg(el);
    case 'table': return tableSvg(el, defs);
    case 'chart': return chartSvg(el);
    case 'qr': return qrSvg(el);
    case 'video': return videoSvg(el, defs, opts);
    case 'group': {
      const sx = el.w / (el.gw || el.w || 1);
      const sy = el.h / (el.gh || el.h || 1);
      return `<g transform="scale(${r2(sx * 10000) / 10000} ${r2(sy * 10000) / 10000})">${el.children.map((c) => elementSvg(c, defs, opts)).join('')}</g>`;
    }
    default: return '';
  }
}

/** One element placed on the page (a line is drawn in page coordinates). */
export function elementSvg(el, defs, opts = {}) {
  if (el.hidden && !opts.showHidden) return '';
  const id = opts.ids ? ` data-el="${esc(el.id)}"` : '';
  const opacity = el.opacity !== undefined && el.opacity < 1 ? ` opacity="${r2(el.opacity)}"` : '';
  const shadow = shadowFilter(el.shadow, defs);
  const filter = shadow ? ` filter="url(#${shadow})"` : '';
  if (opts.animate && el.anim && el.anim.kind && el.anim.kind !== 'none') {
    // The slide show: the element sits in a wrapper the style sheet animates (present.css).
    const a = el.anim;
    return `<g class="anim anim-${esc(a.kind)}" style="animation-duration:${r2(a.duration ?? 0.6)}s;animation-delay:${r2(a.delay ?? 0)}s">${elementSvg(el, defs, { ...opts, animate: false })}</g>`;
  }
  if (el.type === 'line') return `<g${id}${opacity}${filter}>${lineSvg(el, defs)}</g>`;
  const cx = el.w / 2;
  const cy = el.h / 2;
  let transform = `translate(${r2(el.x)} ${r2(el.y)})`;
  if (el.rot) transform += ` rotate(${r2(el.rot)} ${r2(cx)} ${r2(cy)})`;
  if (el.flipX || el.flipY) transform += ` translate(${el.flipX ? r2(el.w) : 0} ${el.flipY ? r2(el.h) : 0}) scale(${el.flipX ? -1 : 1} ${el.flipY ? -1 : 1})`;
  // A link makes the element clickable in an exported SVG or web page.
  const inner = body(el, defs, opts);
  const linked = el.link && opts.links ? `<a href="${esc(el.link)}" target="_blank">${inner}</a>` : inner;
  // Alt text: read out by screen readers in an exported SVG or web page.
  const alt = el.alt ? ` role="img" aria-label="${esc(el.alt)}"` : '';
  const title = el.alt ? `<title>${esc(el.alt)}</title>` : '';
  return `<g${id} transform="${transform}"${opacity}${filter}${alt}>${title}${linked}</g>`;
}

/** The page's background: colour, gradient, picture (cover, contain or tiled) at its opacity. */
export function backgroundSvg(bg, w, h, defs) {
  const b = bg ?? { color: '#ffffff' };
  let out = `<rect width="${r2(w)}" height="${r2(h)}" fill="${b.gradient ? paint(b.gradient, defs, w, h) : esc(b.color || '#ffffff')}"/>`;
  if (b.pattern) {
    const id = defs.id();
    defs.add(`<pattern id="${id}" width="${r2(b.patternSize || 40)}" height="${r2(b.patternSize || 40)}" patternUnits="userSpaceOnUse"><image href="${patternTile(b.pattern, b.patternColor, b.color)}" width="${r2(b.patternSize || 40)}" height="${r2(b.patternSize || 40)}"/></pattern>`);
    out += `<rect width="${r2(w)}" height="${r2(h)}" fill="url(#${id})"/>`;
  }
  if (b.image) {
    const fit = b.imageFit === 'contain' ? 'xMidYMid meet' : b.imageFit === 'stretch' ? 'none' : 'xMidYMid slice';
    if (b.imageFit === 'tile') {
      const id = defs.id();
      const s = b.tileSize || 200;
      defs.add(`<pattern id="${id}" width="${r2(s)}" height="${r2(s)}" patternUnits="userSpaceOnUse"><image href="${esc(b.image)}" width="${r2(s)}" height="${r2(s)}" preserveAspectRatio="xMidYMid slice"/></pattern>`);
      out += `<rect width="${r2(w)}" height="${r2(h)}" fill="url(#${id})" opacity="${r2(b.imageOpacity ?? 1)}"/>`;
    } else out += `<image href="${esc(b.image)}" width="${r2(w)}" height="${r2(h)}" preserveAspectRatio="${fit}" opacity="${r2(b.imageOpacity ?? 1)}"/>`;
  }
  return out;
}

/**
 * A whole page as an <svg>. options: ids (data-el on each element: the editor), editingId (that
 * element's text is left out while it is edited), links (clickable links: exports), width/height
 * (the size the svg is shown at), showHidden, transparent (no background), only (ids to draw).
 */
export function pageSvg(design, page, options = {}) {
  const w = design.width;
  const h = design.height;
  renderSerial += 1;
  const defs = new Defs(`${options.prefix ?? 'd'}${renderSerial}_`);
  const bg = options.transparent ? '' : backgroundSvg(page.background, w, h, defs);
  const els = page.elements.filter((el) => !options.only || options.only.includes(el.id)).map((el) => elementSvg(el, defs, options)).join('');
  const size = options.width ? ` width="${r2(options.width)}" height="${r2(options.height ?? (options.width * h) / w)}"` : ` width="${r2(w)}" height="${r2(h)}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${r2(w)} ${r2(h)}"${size}${options.className ? ` class="${options.className}"` : ''} style="overflow:hidden">${defs}${bg}${els}</svg>`;
}

/** Elements only, on a transparent page of their own size (copy as picture, export of a selection). */
export function elementsSvg(elements, box, options = {}) {
  renderSerial += 1;
  const defs = new Defs(`s${renderSerial}_`);
  const els = elements.map((el) => elementSvg(el, defs, options)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${r2(box.x)} ${r2(box.y)} ${r2(box.w)} ${r2(box.h)}" width="${r2(box.w)}" height="${r2(box.h)}">${defs}${els}</svg>`;
}
