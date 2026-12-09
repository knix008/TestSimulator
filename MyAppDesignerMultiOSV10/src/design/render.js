// Draws resolved layers (resolve.js) as SVG: fills (solid, gradients, images with adjustments),
// strokes (inside / centre / outside, dashes, caps, arrow heads), effects (drop and inner shadows,
// layer blur, background blur), masks, booleans, clipping frames and text. The canvas, the exports,
// thumbnails and the prototype player all use these functions, so what is drawn is what is exported.
import { linearEnds, parseColor, rgbaString, toHex, visiblePaints } from './paint.js';
import { matrixSvg, nodeMatrix, pathToD, round, shapePath, transformedBox, unionBoxes, IDENTITY } from './geometry.js';
import { booleanPath } from './boolean.js';
import { fontStack, layoutText, estimateMeasure } from './text.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const n = (v) => round(v, 2);

let uid = 0;

/** A rendering context: collects <defs>, hands out unique ids. */
export function createContext(doc, options = {}) {
  uid += 1;
  return {
    doc,
    measure: options.measure ?? estimateMeasure,
    prefix: `${options.idPrefix ?? 'r'}${uid.toString(36)}`,
    count: 0,
    defs: [],
    outline: Boolean(options.outline),
    images: doc?.images ?? {},
    /** Draw hidden layers too (never in exports). */
    showHidden: Boolean(options.showHidden),
    /** data-ref attributes for the canvas hit test. */
    refs: options.refs !== false,
    /** Background blur needs what is behind: the canvas passes the page's drawing so far. */
    zoom: options.zoom ?? 1,
  };
}

const nextId = (ctx, kind) => `${ctx.prefix}${kind}${(ctx.count++).toString(36)}`;

// ───────────────────────── entry points

/** SVG markup of resolved layers (in their parent's coordinates) with the defs they need: { body, defs }. */
export function renderLayers(ctx, nodes) {
  const body = renderChildren(ctx, nodes);
  return { body, defs: ctx.defs.join('') };
}

/** A whole page as an SVG element body (no outer <svg>), for the canvas. */
export function renderPage(doc, resolved, options = {}) {
  const ctx = createContext(doc, options);
  return renderLayers(ctx, resolved);
}

/** Visible extents of a layer in page coordinates: its box, outside strokes and shadows. */
export function visualBox(node) {
  let b = node._box ?? transformedBox(nodeMatrix(node), node.width, node.height);
  let pad = 0;
  for (const s of visiblePaints(node.strokes)) if (s) pad = Math.max(pad, node.strokeAlign === 'outside' ? node.strokeWeight : node.strokeAlign === 'center' ? node.strokeWeight / 2 : 0);
  if (node.type === 'ARROW' || node.endCap || node.startCap) pad = Math.max(pad, (node.strokeWeight ?? 1) * 4);
  const shadows = (node.effects ?? []).filter((e) => e.visible !== false && (e.type === 'dropShadow' || e.type === 'layerBlur'));
  const parts = [{ x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 }];
  for (const e of shadows) {
    const r = (e.blur ?? 0) + Math.max(0, e.spread ?? 0);
    parts.push({ x: b.x + (e.x ?? 0) - r, y: b.y + (e.y ?? 0) - r, width: b.width + r * 2, height: b.height + r * 2 });
  }
  if (!node.clipsContent) for (const c of node.children ?? []) if (c.visible !== false) parts.push(visualBox(c));
  b = unionBoxes(parts);
  return b;
}

/**
 * A standalone SVG of one resolved layer (export, copy as SVG, thumbnails). Its top-left is the
 * layer's visible top-left; `background` paints behind (null: transparent).
 */
export function layerSvg(doc, node, options = {}) {
  const ctx = createContext(doc, { ...options, refs: false });
  const vb = options.contentBox ? node._box : visualBox(node);
  const scale = options.scale ?? 1;
  const width = Math.max(1, Math.ceil(vb.width));
  const height = Math.max(1, Math.ceil(vb.height));
  // The layer drawn in page coordinates, moved so its box starts at 0,0.
  const parentMatrix = node._parent ? node._parent._m : IDENTITY;
  const inner = renderNode(ctx, node);
  const body = `<g transform="translate(${n(-vb.x)} ${n(-vb.y)}) ${matrixSvg(parentMatrix)}">${inner}</g>`;
  const bg = options.background ? `<rect width="${width}" height="${height}" fill="${esc(options.background)}"/>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n(width * scale)}" height="${n(height * scale)}" viewBox="0 0 ${width} ${height}" fill="none">${ctx.defs.length ? `<defs>${ctx.defs.join('')}</defs>` : ''}${bg}${body}</svg>`;
  return { svg, width, height, box: vb };
}

// ───────────────────────── layers

function renderChildren(ctx, children) {
  let out = '';
  let maskOpen = 0;
  for (const child of children ?? []) {
    if (child.visible === false && !ctx.showHidden) continue;
    if (child.isMask) {
      const id = nextId(ctx, 'm');
      const inner = renderNode(ctx, { ...child, isMask: false, opacity: 1, effects: [] }, { forMask: true });
      ctx.defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000" style="mask-type:${child.maskType === 'luminance' ? 'luminance' : 'alpha'}">${inner}</mask>`);
      out += `<g mask="url(#${id})"${ctx.refs ? ` data-mask-ref="${esc(child._ref)}"` : ''}>`;
      // The mask layer itself is not drawn; it still answers clicks on the canvas.
      if (ctx.refs) out += `<g opacity="0">${renderNode(ctx, { ...child, isMask: false, effects: [] })}</g>`;
      maskOpen += 1;
      continue;
    }
    out += renderNode(ctx, child);
  }
  return out + '</g>'.repeat(maskOpen);
}

/** One layer: <g> with its transform, opacity, blend mode and effects, then its fills, strokes and children. */
export function renderNode(ctx, node, { forMask = false } = {}) {
  const t = node.type;
  if (t === 'SLICE') return ctx.refs ? `<g data-ref="${esc(node._ref)}" transform="${matrixSvg(nodeMatrix(node))}"><rect width="${n(node.width)}" height="${n(node.height)}" fill="transparent" class="slice-hit"/></g>` : '';
  const attrs = [];
  if (ctx.refs) attrs.push(`data-ref="${esc(node._ref)}"`, `data-type="${t}"`);
  attrs.push(`transform="${matrixSvg(nodeMatrix(node))}"`);
  if ((node.opacity ?? 1) < 1) attrs.push(`opacity="${n(node.opacity)}"`);
  const styles = [];
  if (node.blendMode && node.blendMode !== 'normal' && node.blendMode !== 'passThrough') styles.push(`mix-blend-mode:${node.blendMode}`);
  if (styles.length) attrs.push(`style="${styles.join(';')}"`);
  const fx = !ctx.outline && !forMask ? effectsFilter(ctx, node) : null;
  const shape = t === 'TEXT' ? null : t === 'GROUP' ? null : t === 'BOOLEAN' ? booleanShape(node) : shapePath(node);
  let inner = '';
  // Hit areas for the canvas: text boxes, frames without fill, and a wide band along thin lines.
  if (ctx.refs && !forMask) {
    if (t === 'TEXT' || (FRAME_LIKE_TYPES.has(t) && !visiblePaints(node.fills).length)) inner += `<rect class="hit" width="${n(Math.max(1, node.width))}" height="${n(Math.max(1, node.height))}" fill="transparent"/>`;
    else if (shape && (t === 'LINE' || t === 'ARROW' || (t === 'VECTOR' && !shape.subpaths?.every((s) => s.closed)))) inner += `<path class="hit" d="${pathToD(shape)}" fill="none" stroke="transparent" stroke-width="${n(Math.max(8, (node.strokeWeight ?? 1) + 6) / Math.max(0.05, ctx.zoom))}"/>`;
  }
  // Background blur: a frosted copy of what is behind cannot be had in SVG; a light frost shows it.
  const bgBlur = (node.effects ?? []).find((e) => e.type === 'backgroundBlur' && e.visible !== false);
  if (bgBlur && shape && !ctx.outline) inner += `<path d="${pathToD(shape)}" fill="rgba(255,255,255,0.18)" style="backdrop-filter:blur(${n(bgBlur.blur / 2)}px)"/>`;
  if (t === 'TEXT') inner += renderText(ctx, node);
  else if (shape) {
    const d = pathToD(shape);
    const closed = shape.subpaths?.every((s) => s.closed);
    if (ctx.outline) inner += `<path d="${d}" fill="none" stroke="#888" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    else {
      const rule = node.windingRule === 'evenodd' || (t === 'BOOLEAN' && node.booleanOperation === 'exclude') ? ' fill-rule="evenodd"' : '';
      if (closed || t === 'VECTOR') for (const paint of visiblePaints(node.fills)) inner += paintShape(ctx, node, d, paint, rule);
      inner += renderStrokes(ctx, node, d, closed);
    }
  }
  // Children (frames clip them when clipsContent is on).
  const kids = t === 'BOOLEAN' ? [] : node.children;
  if (kids?.length) {
    let childMarkup = renderChildren(ctx, kids);
    if (node.clipsContent && t !== 'GROUP') {
      const id = nextId(ctx, 'c');
      ctx.defs.push(`<clipPath id="${id}"><path d="${pathToD(shapePath(node))}"/></clipPath>`);
      childMarkup = `<g clip-path="url(#${id})">${childMarkup}</g>`;
    }
    // Strokes of a frame go over its children.
    if (shape && FRAME_LIKE_TYPES.has(t)) {
      const strokeAt = inner.lastIndexOf('<!--stroke-->');
      inner = strokeAt >= 0 ? inner.slice(0, strokeAt) + childMarkup + inner.slice(strokeAt) : inner + childMarkup;
    } else inner += childMarkup;
  }
  if (ctx.outline && t === 'TEXT') inner = `<g opacity="0.85">${inner}</g>`;
  if (fx) inner = `<g filter="url(#${fx})">${inner}</g>`;
  return `<g ${attrs.join(' ')}>${inner}</g>`;
}

const FRAME_LIKE_TYPES = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION']);

function booleanShape(node) {
  try { return booleanPath(node); } catch { return null; }
}

// ───────────────────────── fills

function paintRef(ctx, node, paint) {
  const w = node.width || 1; const h = node.height || 1;
  const stops = (paint.stops ?? []).map((s) => `<stop offset="${n(s.position)}" stop-color="${esc(toHex(s.color))}" stop-opacity="${n((s.opacity ?? 1) * (rgbaAlpha(s.color)))}"/>`).join('');
  if (paint.type === 'linear') {
    const id = nextId(ctx, 'g');
    const e = linearEnds(paint.angle ?? 90);
    ctx.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(e.x1 * w)}" y1="${n(e.y1 * h)}" x2="${n(e.x2 * w)}" y2="${n(e.y2 * h)}">${stops}</linearGradient>`);
    return `url(#${id})`;
  }
  if (paint.type === 'radial') {
    const id = nextId(ctx, 'g');
    const r = paint.radius ?? 0.5;
    ctx.defs.push(`<radialGradient id="${id}" cx="${n(paint.cx ?? 0.5)}" cy="${n(paint.cy ?? 0.5)}" r="${n(r)}" gradientUnits="objectBoundingBox">${stops}</radialGradient>`);
    return `url(#${id})`;
  }
  return null;
}

const rgbaAlpha = (color) => parseColor(color)?.a ?? 1;

function paintShape(ctx, node, d, paint, rule) {
  const opacity = paint.opacity ?? 1;
  const blend = paint.blendMode && paint.blendMode !== 'normal' ? ` style="mix-blend-mode:${paint.blendMode}"` : '';
  if (paint.type === 'solid') return `<path d="${d}"${rule} fill="${esc(toHex(paint.color))}"${opacity * rgbaAlpha(paint.color) < 1 ? ` fill-opacity="${n(opacity * rgbaAlpha(paint.color))}"` : ''}${blend}/>`;
  if (paint.type === 'linear' || paint.type === 'radial') return `<path d="${d}"${rule} fill="${paintRef(ctx, node, paint)}"${opacity < 1 ? ` fill-opacity="${n(opacity)}"` : ''}${blend}/>`;
  if (paint.type === 'angular' || paint.type === 'diamond') {
    const id = nextId(ctx, 'c');
    ctx.defs.push(`<clipPath id="${id}"><path d="${d}"${rule ? ' clip-rule="evenodd"' : ''}/></clipPath>`);
    const body = paint.type === 'angular' ? angularWedges(node, paint) : diamondQuads(ctx, node, paint);
    return `<g clip-path="url(#${id})"${opacity < 1 ? ` opacity="${n(opacity)}"` : ''}${blend}>${body}</g>`;
  }
  if (paint.type === 'image') {
    const pattern = imagePattern(ctx, node, paint);
    return `<path d="${d}"${rule} fill="${pattern ? `url(#${pattern})` : '#E0E0E0'}"${opacity < 1 ? ` fill-opacity="${n(opacity)}"` : ''}${blend}/>`;
  }
  return '';
}

/** An angular (conic) gradient as thin wedges around the centre. */
function angularWedges(node, paint) {
  const w = node.width; const h = node.height;
  const cx = (paint.cx ?? 0.5) * w; const cy = (paint.cy ?? 0.5) * h;
  const r = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy)) * 1.05;
  const steps = 120;
  const start = (((paint.angle ?? 0) - 90) * Math.PI) / 180;
  let out = '';
  for (let i = 0; i < steps; i++) {
    const a0 = start + (i / steps) * Math.PI * 2;
    const a1 = start + ((i + 1.08) / steps) * Math.PI * 2;
    const c = colorStop(paint.stops, (i + 0.5) / steps);
    out += `<path d="M${n(cx)} ${n(cy)}L${n(cx + r * Math.cos(a0))} ${n(cy + r * Math.sin(a0))}L${n(cx + r * Math.cos(a1))} ${n(cy + r * Math.sin(a1))}Z" fill="${esc(toHex(c.color))}" fill-opacity="${n(c.opacity)}"/>`;
  }
  return out;
}

/** A diamond gradient: four quadrants, each a linear gradient from the centre to the box edge. */
function diamondQuads(ctx, node, paint) {
  const w = node.width; const h = node.height;
  const cx = (paint.cx ?? 0.5) * w; const cy = (paint.cy ?? 0.5) * h;
  const hw = Math.max(1, w / 2); const hh = Math.max(1, h / 2);
  const stops = (paint.stops ?? []).map((s) => `<stop offset="${n(s.position)}" stop-color="${esc(toHex(s.color))}" stop-opacity="${n(s.opacity ?? 1)}"/>`).join('');
  let out = '';
  for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const gx = sx / hw; const gy = sy / hh;
    const len2 = gx * gx + gy * gy;
    const id = nextId(ctx, 'g');
    ctx.defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n(cx)}" y1="${n(cy)}" x2="${n(cx + gx / len2)}" y2="${n(cy + gy / len2)}">${stops}</linearGradient>`);
    const qx = sx > 0 ? cx : cx - w * 2; const qy = sy > 0 ? cy : cy - h * 2;
    out += `<rect x="${n(qx)}" y="${n(qy)}" width="${n(w * 2)}" height="${n(h * 2)}" fill="url(#${id})"/>`;
  }
  return out;
}

function colorStop(stops, t) {
  const list = [...(stops ?? [])].sort((a, b) => a.position - b.position);
  if (!list.length) return { color: '#000', opacity: 1 };
  if (t <= list[0].position) return { color: list[0].color, opacity: list[0].opacity ?? 1 };
  for (let i = 1; i < list.length; i++) {
    if (t <= list[i].position) {
      const a = list[i - 1]; const b = list[i];
      const k = (t - a.position) / Math.max(1e-9, b.position - a.position);
      const ca = hexRgb(a.color); const cb = hexRgb(b.color);
      const mix = (x, y) => Math.round(x + (y - x) * k);
      return { color: `rgb(${mix(ca[0], cb[0])},${mix(ca[1], cb[1])},${mix(ca[2], cb[2])})`, opacity: (a.opacity ?? 1) + ((b.opacity ?? 1) - (a.opacity ?? 1)) * k };
    }
  }
  return { color: list.at(-1).color, opacity: list.at(-1).opacity ?? 1 };
}
const hexRgb = (hex) => { const h = String(hex ?? '#000').replace('#', ''); const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h; return [parseInt(f.slice(0, 2), 16) || 0, parseInt(f.slice(2, 4), 16) || 0, parseInt(f.slice(4, 6), 16) || 0]; };

/** An image fill as a pattern: fill / fit / crop / tile, rotation, and the colour adjustments as a filter. */
function imagePattern(ctx, node, paint) {
  const image = ctx.images[paint.imageId];
  if (!image) return null;
  const src = typeof image === 'string' ? image : image.src;
  const iw = image.width || node.width; const ih = image.height || node.height;
  const w = node.width || 1; const h = node.height || 1;
  const id = nextId(ctx, 'p');
  const filter = imageFilter(ctx, paint.filters);
  const fattr = filter ? ` filter="url(#${filter})"` : '';
  let content;
  let pw = w; let ph = h;
  if (paint.scaleMode === 'tile') {
    const s = paint.scale ?? 1;
    pw = iw * s; ph = ih * s;
    content = `<image href="${esc(src)}" width="${n(pw)}" height="${n(ph)}" preserveAspectRatio="none"${fattr}/>`;
  } else if (paint.scaleMode === 'crop' && paint.crop) {
    // crop = { x, y, w, h } as fractions of the image shown in the box.
    const c = paint.crop;
    const sw = w / Math.max(0.01, c.w); const sh = h / Math.max(0.01, c.h);
    content = `<image href="${esc(src)}" x="${n(-c.x * sw)}" y="${n(-c.y * sh)}" width="${n(sw)}" height="${n(sh)}" preserveAspectRatio="none"${fattr}/>`;
  } else {
    const aspect = paint.scaleMode === 'fit' ? 'xMidYMid meet' : 'xMidYMid slice';
    const rot = paint.rotation ? ` transform="rotate(${n(paint.rotation)} ${n(w / 2)} ${n(h / 2)})"` : '';
    content = `<image href="${esc(src)}" width="${n(w)}" height="${n(h)}" preserveAspectRatio="${aspect}"${rot}${fattr}/>`;
  }
  ctx.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${n(pw)}" height="${n(ph)}">${content}</pattern>`);
  return id;
}

/** Exposure, contrast, saturation, temperature, tint, highlights, shadows (−100…100) as SVG filter steps. */
function imageFilter(ctx, filters) {
  const f = filters ?? {};
  const v = (k) => Math.max(-100, Math.min(100, Number(f[k]) || 0)) / 100;
  if (!['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows'].some((k) => v(k))) return null;
  const id = nextId(ctx, 'f');
  const steps = [];
  if (v('saturation')) steps.push(`<feColorMatrix type="saturate" values="${n(1 + v('saturation'))}"/>`);
  const slope = 2 ** v('exposure');
  const contrast = 1 + v('contrast');
  const intercept = (1 - contrast) / 2;
  const t = v('temperature') * 0.12; const tint = v('tint') * 0.12;
  const ch = (extra) => `type="linear" slope="${n(slope * contrast)}" intercept="${n(intercept + extra)}"`;
  steps.push(`<feComponentTransfer><feFuncR ${ch(t)}/><feFuncG ${ch(tint)}/><feFuncB ${ch(-t)}/></feComponentTransfer>`);
  if (v('highlights') || v('shadows')) {
    const g = 1 - v('shadows') * 0.5 - v('highlights') * 0.2;
    const amp = 1 + v('highlights') * 0.25;
    steps.push(`<feComponentTransfer><feFuncR type="gamma" amplitude="${n(amp)}" exponent="${n(g)}" offset="0"/><feFuncG type="gamma" amplitude="${n(amp)}" exponent="${n(g)}" offset="0"/><feFuncB type="gamma" amplitude="${n(amp)}" exponent="${n(g)}" offset="0"/></feComponentTransfer>`);
  }
  ctx.defs.push(`<filter id="${id}" color-interpolation-filters="sRGB">${steps.join('')}</filter>`);
  return id;
}

// ───────────────────────── strokes

function renderStrokes(ctx, node, d, closed) {
  const strokes = visiblePaints(node.strokes);
  const weight = node.strokeWeight ?? 1;
  if (!strokes.length || weight <= 0) return '<!--stroke-->';
  const align = closed ? node.strokeAlign ?? 'inside' : 'center';
  const cap = { round: 'round', square: 'square' }[node.strokeCap] ?? 'butt';
  const join = { round: 'round', bevel: 'bevel' }[node.strokeJoin] ?? 'miter';
  const dash = node.strokeDashes?.length ? ` stroke-dasharray="${node.strokeDashes.map(n).join(' ')}"` : '';
  const width = align === 'center' ? weight : weight * 2;
  let wrapOpen = '';
  if (align === 'inside') {
    const id = nextId(ctx, 'c');
    ctx.defs.push(`<clipPath id="${id}"><path d="${d}"/></clipPath>`);
    wrapOpen = `<g clip-path="url(#${id})">`;
  } else if (align === 'outside') {
    const id = nextId(ctx, 'm');
    const pad = weight * 2 + 10;
    ctx.defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="${n(-pad)}" y="${n(-pad)}" width="${n(node.width + pad * 2)}" height="${n(node.height + pad * 2)}"><rect x="${n(-pad)}" y="${n(-pad)}" width="${n(node.width + pad * 2)}" height="${n(node.height + pad * 2)}" fill="white"/><path d="${d}" fill="black"/></mask>`);
    wrapOpen = `<g mask="url(#${id})">`;
  }
  let out = '';
  for (const paint of strokes) {
    let stroke;
    let opacity = paint.opacity ?? 1;
    if (paint.type === 'solid') { stroke = toHex(paint.color); opacity *= rgbaAlpha(paint.color); } else stroke = paintRef(ctx, node, paint.type === 'linear' || paint.type === 'radial' ? paint : { ...paint, type: 'linear' }) ?? '#000';
    out += `<path d="${d}" fill="none" stroke="${esc(stroke)}" stroke-width="${n(width)}"${opacity < 1 ? ` stroke-opacity="${n(opacity)}"` : ''} stroke-linecap="${cap}" stroke-linejoin="${join}"${dash}/>`;
  }
  out = wrapOpen ? `${wrapOpen}${out}</g>` : out;
  out += lineEnds(node, strokes[0]);
  // Frames draw their children between their fills and this marker, so strokes stay on top.
  return `<!--stroke-->${out}`;
}

/** Arrow heads and other end caps on lines, arrows and open vectors. */
function lineEnds(node, paint) {
  const ends = [];
  const kinds = { start: node.startCap, end: node.endCap ?? (node.type === 'ARROW' ? 'arrow' : null) };
  if (!kinds.start && !kinds.end) return '';
  const path = shapePath(node);
  const sub = path?.subpaths?.[0];
  if (!sub || sub.closed || sub.nodes.length < 2) return '';
  const color = paint?.type === 'solid' ? rgbaString(paint.color, paint.opacity ?? 1) : '#000';
  const w = Math.max(1, node.strokeWeight ?? 1);
  const first = sub.nodes[0]; const second = sub.nodes[1];
  const last = sub.nodes.at(-1); const before = sub.nodes.at(-2);
  const dirFrom = (a, b, h) => { const p = h ?? a; return Math.atan2(b.y - p.y, b.x - p.x); };
  if (kinds.start) ends.push(cap(kinds.start, first, dirFrom(second, first, first.out ? null : null) + 0, w, color, second, first));
  if (kinds.end) ends.push(cap(kinds.end, last, 0, w, color, last.in ?? before, last));
  return ends.join('');
}

function cap(kind, at, unused, w, color, from, to) {
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  const s = w * 3.2;
  const pt = (dx, dy) => `${n(at.x + dx * Math.cos(a) - dy * Math.sin(a))} ${n(at.y + dx * Math.sin(a) + dy * Math.cos(a))}`;
  switch (kind) {
    case 'arrow': return `<path d="M${pt(-s, -s * 0.6)}L${pt(0, 0)}L${pt(-s, s * 0.6)}" fill="none" stroke="${color}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'triangle': return `<path d="M${pt(-s, -s * 0.6)}L${pt(w * 0.5, 0)}L${pt(-s, s * 0.6)}Z" fill="${color}"/>`;
    case 'circle': return `<circle cx="${n(at.x)}" cy="${n(at.y)}" r="${n(s * 0.45)}" fill="${color}"/>`;
    case 'diamond': return `<path d="M${pt(-s * 0.6, 0)}L${pt(0, -s * 0.45)}L${pt(s * 0.6, 0)}L${pt(0, s * 0.45)}Z" fill="${color}"/>`;
    case 'bar': return `<path d="M${pt(0, -s * 0.6)}L${pt(0, s * 0.6)}" stroke="${color}" stroke-width="${n(w)}"/>`;
    default: return '';
  }
}

// ───────────────────────── effects

function effectsFilter(ctx, node) {
  const list = (node.effects ?? []).filter((e) => e.visible !== false && e.type !== 'backgroundBlur');
  if (!list.length) return null;
  const id = nextId(ctx, 'f');
  const pad = Math.max(20, ...list.map((e) => (e.blur ?? 0) * 2 + Math.abs(e.x ?? 0) + Math.abs(e.y ?? 0) + Math.abs(e.spread ?? 0) * 2));
  const w = node.width ?? 0; const h = node.height ?? 0;
  const parts = [];
  const behind = [];
  const above = [];
  let source = 'SourceGraphic';
  list.forEach((e, i) => {
    const r = `e${i}`;
    const std = n((e.blur ?? 0) / 2);
    const color = toHex(e.color ?? '#000000');
    const alpha = n((e.opacity ?? 1) * rgbaAlpha(e.color));
    if (e.type === 'dropShadow') {
      const spread = e.spread ?? 0;
      const morph = spread ? `<feMorphology in="SourceAlpha" operator="${spread > 0 ? 'dilate' : 'erode'}" radius="${n(Math.abs(spread))}" result="${r}m"/>` : '';
      parts.push(`${morph}<feOffset in="${spread ? `${r}m` : 'SourceAlpha'}" dx="${n(e.x ?? 0)}" dy="${n(e.y ?? 0)}" result="${r}o"/><feGaussianBlur in="${r}o" stdDeviation="${std}" result="${r}b"/><feFlood flood-color="${color}" flood-opacity="${alpha}"/><feComposite in2="${r}b" operator="in" result="${r}"/>`);
      if (e.showBehindTransparent === false) parts.push(`<feComposite in="${r}" in2="SourceAlpha" operator="out" result="${r}"/>`);
      behind.push(r);
    } else if (e.type === 'innerShadow') {
      const spread = e.spread ?? 0;
      const morph = spread ? `<feMorphology in="SourceAlpha" operator="erode" radius="${n(Math.abs(spread))}" result="${r}m"/>` : '';
      parts.push(`${morph}<feComponentTransfer in="${spread ? `${r}m` : 'SourceAlpha'}" result="${r}i"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer><feOffset in="${r}i" dx="${n(e.x ?? 0)}" dy="${n(e.y ?? 0)}" result="${r}o"/><feGaussianBlur in="${r}o" stdDeviation="${std}" result="${r}b"/><feFlood flood-color="${color}" flood-opacity="${alpha}"/><feComposite in2="${r}b" operator="in" result="${r}c"/><feComposite in="${r}c" in2="SourceAlpha" operator="in" result="${r}"/>`);
      above.push(r);
    } else if (e.type === 'layerBlur') {
      parts.push(`<feGaussianBlur in="${source}" stdDeviation="${std}" result="${r}"/>`);
      source = r;
    }
  });
  const merge = `<feMerge>${behind.map((r) => `<feMergeNode in="${r}"/>`).join('')}<feMergeNode in="${source}"/>${above.map((r) => `<feMergeNode in="${r}"/>`).join('')}</feMerge>`;
  ctx.defs.push(`<filter id="${id}" filterUnits="userSpaceOnUse" x="${n(-pad)}" y="${n(-pad)}" width="${n(w + pad * 2)}" height="${n(h + pad * 2)}" color-interpolation-filters="sRGB">${parts.join('')}${merge}</filter>`);
  return id;
}

// ───────────────────────── text

function renderText(ctx, node) {
  const layout = layoutText(node, ctx.measure);
  const fill0 = visiblePaints(node.fills)[0];
  let out = '';
  const decoFor = (d) => (d === 'underline' ? 'underline' : d === 'strikethrough' ? 'line-through' : null);
  const fillFor = (fills) => {
    const p = visiblePaints(fills)[0];
    if (!p) return { fill: 'none', opacity: 1 };
    if (p.type === 'solid') return { fill: toHex(p.color), opacity: (p.opacity ?? 1) * rgbaAlpha(p.color) };
    const ref = paintRef(ctx, node, p.type === 'radial' ? p : { ...p, type: 'linear' });
    return { fill: ref ?? '#000', opacity: p.opacity ?? 1 };
  };
  if (ctx.outline) return `<rect width="${n(node.width)}" height="${n(node.height)}" fill="none" stroke="#888" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>${textLines(ctx, node, layout, () => ({ fill: '#666', opacity: 1 }), decoFor)}`;
  out += textLines(ctx, node, layout, fillFor, decoFor, fill0);
  return out;
}

function textLines(ctx, node, layout, fillFor, decoFor) {
  let out = '';
  const ls = layout.letterSpacing;
  for (const line of layout.lines) {
    if (line.marker) {
      const st = line.runs[0]?.style ?? node;
      const f = fillFor(st.fills ?? node.fills);
      out += `<text x="${n(line.indent * 0.35)}" y="${n(line.baseline)}" font-family="${esc(fontStack(node.fontFamily))}" font-size="${n(node.fontSize)}" font-weight="${node.fontWeight ?? 400}" fill="${esc(f.fill)}"${f.opacity < 1 ? ` fill-opacity="${n(f.opacity)}"` : ''}>${esc(line.marker)}</text>`;
    }
    for (const run of line.runs) {
      if (!run.text) continue;
      const st = run.style;
      const f = fillFor(st.fills ?? node.fills);
      const deco = decoFor(st.textDecoration);
      out += `<text x="${n(run.x)}" y="${n(line.baseline)}" xml:space="preserve" font-family="${esc(fontStack(st.fontFamily))}" font-size="${n(st.fontSize ?? node.fontSize)}" font-weight="${st.fontWeight ?? 400}"${st.italic ? ' font-style="italic"' : ''}${ls ? ` letter-spacing="${n(ls)}"` : ''}${deco ? ` text-decoration="${deco}"` : ''} fill="${esc(f.fill)}"${f.opacity < 1 ? ` fill-opacity="${n(f.opacity)}"` : ''}>${esc(run.text)}</text>`;
    }
  }
  return out;
}

/** The SVG of a whole page area for thumbnails: every top-level layer, the page colour behind. */
export function pageThumbnailSvg(doc, page, resolved, { width = 240, height = 150 } = {}) {
  const boxes = resolved.filter((r) => r.visible !== false).map((r) => visualBox(r));
  const b = unionBoxes(boxes) ?? { x: 0, y: 0, width: 100, height: 100 };
  const ctx = createContext(doc, { refs: false, idPrefix: 't' });
  const body = renderChildren(ctx, resolved);
  const pad = Math.max(b.width, b.height) * 0.04;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${n(b.x - pad)} ${n(b.y - pad)} ${n(b.width + pad * 2)} ${n(b.height + pad * 2)}" preserveAspectRatio="xMidYMid meet"><rect x="${n(b.x - pad)}" y="${n(b.y - pad)}" width="${n(b.width + pad * 2)}" height="${n(b.height + pad * 2)}" fill="${esc(page.background ?? '#F5F5F5')}"/>${ctx.defs.length ? `<defs>${ctx.defs.join('')}</defs>` : ''}${body}</svg>`;
}
