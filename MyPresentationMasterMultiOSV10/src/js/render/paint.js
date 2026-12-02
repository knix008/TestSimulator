// Fill and line painting (package fillline): PowerPoint Format Shape › Fill & Line in SVG.
//
//   fillPaint(fill, ctx, id, geo)  → { defs, paint, body? }   solid · gradient (linear / radial /
//                                    rectangular / path, any stops, focus, rotate with shape) ·
//                                    pattern (54 presets) · picture & texture (tile offsets / scale /
//                                    alignment / mirror, stretch offsets, transparency) · slide background
//   strokeSvg(line, ctx, id, geo)  → { defs, svg }   solid / gradient line, width, compound type, dash,
//                                    cap, join, inset alignment, arrow heads (type × 9 sizes), sketched
//   shapeSvg / lineSvg / freeformSvg / textFrameSvg — whole element bodies for render.js
// DOM-free (strings only), so the slide renderer, thumbnails, the show, printing and export share it.
import { resolveColor } from '../core/model.js';
import { escapeHtml } from '../core/util.js';
import { parsePath, flattenCmds, serializePath, mapCmds, ringArea } from './pathBool.js';
import { patternPathD } from './patterns.js';
import { normStops, linearVector, radialRadius, colorAt } from './gradients.js';
import { DASHES } from './fill.js';
import { backgroundOf } from '../core/masters.js';

const n2 = (v) => { const r = Math.round((Number.isFinite(v) ? v : 0) * 100) / 100; return Object.is(r, -0) ? 0 : r; };
const attr = (s) => escapeHtml(String(s));
export const TEXTURE_TILE = 128;

/** '#rrggbbaa' → [colour, opacity] for SVG attributes. */
function splitAlpha(c) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(c || '');
  return m ? [`#${m[1]}`, parseInt(m[2], 16) / 255] : [c, 1];
}
const stopsSvg = (stops, theme) => normStops(stops).map((s) => {
  const [c, op] = splitAlpha(resolveColor(s.color, theme));
  return `<stop offset="${n2(s.pos)}" stop-color="${c}"${op < 1 ? ` stop-opacity="${op.toFixed(3)}"` : ''}/>`;
}).join('');

// ───────────────────────────── fills ─────────────────────────────

/** Rect / path gradient bands: nested copies of the outline shrinking towards the focus point. */
export function nestedBands(stops, theme, w, h, d, focus = { x: 0.5, y: 0.5 }, steps = 48, id = null) {
  const res = normStops(stops).map((s) => ({ pos: s.pos, color: resolveColor(s.color, theme) }));
  const Fx = (focus.x ?? 0.5) * w, Fy = (focus.y ?? 0.5) * h;
  const translucent = res.some((s) => splitAlpha(s.color)[1] < 1);
  const bands = (paint) => {
    const out = [];
    for (let k = steps; k >= 1; k--) {
      const s = k / steps;
      out.push(`<${id ? `use href="#${id}"` : `path d="${d}"`} transform="translate(${n2((1 - s) * Fx)} ${n2((1 - s) * Fy)}) scale(${s.toFixed(4)})" fill="${paint(colorAt(res, s))}"/>`);
    }
    return out.join('');
  };
  const def = id ? `<path id="${id}" d="${d}"/>` : '';
  if (!translucent) return `${def ? `<defs>${def}</defs>` : ''}${bands((c) => c)}`;
  // translucent stops: opaque bands, with each band's alpha laid on by a matching luminance mask
  // (stacked translucent bands would otherwise add up to opaque)
  const mid = `${id || 'nb'}-m`;
  const gray = (c) => { const a = Math.round(splitAlpha(c)[1] * 255); return `rgb(${a},${a},${a})`; };
  return `<defs>${def}<mask id="${mid}" maskUnits="userSpaceOnUse" x="-1" y="-1" width="${n2(w + 2)}" height="${n2(h + 2)}">${bands(gray)}</mask></defs><g mask="url(#${mid})">${bands((c) => splitAlpha(c)[0])}</g>`;
}

function gradientPaint(fill, ctx, id, geo) {
  const theme = ctx.theme;
  const w = geo.w || 100, h = geo.h || 100;
  const stops = stopsSvg(fill.stops, theme);
  const kind = fill.kind || 'linear';
  if (kind === 'rect' || kind === 'path') {
    const d = kind === 'path' && geo.d ? geo.d : `M0 0 L${n2(w)} 0 L${n2(w)} ${n2(h)} L0 ${n2(h)} Z`;
    // without a geometry (plain svgPaint callers) a radial stands in
    if (geo.w) return { defs: '', paint: 'none', body: nestedBands(fill.stops, theme, w, h, d, fill.focus, 48, `${id}-o`) };
  }
  if (kind !== 'linear') {
    const fx = fill.focus?.x ?? 0.5, fy = fill.focus?.y ?? 0.5;
    // DrawingML path="circle": a true circle from the focus point out to the farthest corner
    if (geo.w) {
      const cx = fx * w, cy = fy * h, r = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
      return { defs: `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${n2(cx)}" cy="${n2(cy)}" fx="${n2(cx)}" fy="${n2(cy)}" r="${n2(r)}">${stops}</radialGradient>`, paint: `url(#${id})` };
    }
    return { defs: `<radialGradient id="${id}" cx="${n2(fx)}" cy="${n2(fy)}" fx="${n2(fx)}" fy="${n2(fy)}" r="${radialRadius(fx, fy).toFixed(4)}">${stops}</radialGradient>`, paint: `url(#${id})` };
  }
  const ang = (fill.angle ?? 90) - (fill.rotWithShape === false ? (geo.rot || 0) : 0);
  const v = linearVector(ang, w, h);
  return { defs: `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${n2(v.x1)}" y1="${n2(v.y1)}" x2="${n2(v.x2)}" y2="${n2(v.y2)}">${stops}</linearGradient>`, paint: `url(#${id})` };
}

function patternPaint(fill, ctx, id) {
  const [fg, fo] = splitAlpha(resolveColor(fill.fg || 'theme:text', ctx.theme));
  const [bg, bo] = splitAlpha(resolveColor(fill.bg || 'theme:bg', ctx.theme));
  return {
    defs: `<pattern id="${id}" patternUnits="userSpaceOnUse" width="8" height="8"><rect width="8" height="8" fill="${bg}"${bo < 1 ? ` fill-opacity="${bo.toFixed(3)}"` : ''}/><path d="${patternPathD(fill.pattern || 'pct50')}" fill="${fg}"${fo < 1 ? ` fill-opacity="${fo.toFixed(3)}"` : ''} shape-rendering="crispEdges"/></pattern>`,
    paint: `url(#${id})`,
  };
}

const ALIGN = { tl: [0, 0], t: [0.5, 0], tr: [1, 0], l: [0, 0.5], ctr: [0.5, 0.5], r: [1, 0.5], bl: [0, 1], b: [0.5, 1], br: [1, 1] };
/** Tile placement of a tiled picture / texture: { x, y, tw, th, pw, ph } (pattern origin and sizes). */
export function tileLayout(fill, w, h) {
  const t = fill.tile || {};
  const nat = fill.texture ? TEXTURE_TILE : null;
  const tw = Math.max(1, (fill.imgW || nat || 256) * (t.sx ?? 1)), th = Math.max(1, (fill.imgH || nat || 256) * (t.sy ?? 1));
  const [ax, ay] = ALIGN[t.algn || 'tl'] || ALIGN.tl;
  const m = t.mirror || 'none';
  const pw = tw * (m === 'x' || m === 'xy' ? 2 : 1), ph = th * (m === 'y' || m === 'xy' ? 2 : 1);
  return { x: ax * (w - tw) + (t.ox || 0), y: ay * (h - th) + (t.oy || 0), tw, th, pw, ph, mirror: m };
}
function imagePaint(fill, ctx, id, geo) {
  const url = ctx.mediaUrl ? ctx.mediaUrl(fill.media) : '';
  if (!url) return { defs: '', paint: '#cccccc' };
  const op = 1 - Math.min(1, Math.max(0, fill.transparency || 0));
  const opA = op < 1 ? ` opacity="${op.toFixed(3)}"` : '';
  const href = attr(url);
  const w = geo.w, h = geo.h;
  if (fill.mode === 'tile' && w) {
    const L = tileLayout(fill, w, h);
    const img = (tr) => `<image href="${href}" width="${n2(L.tw)}" height="${n2(L.th)}" preserveAspectRatio="none"${opA}${tr ? ` transform="${tr}"` : ''}/>`;
    let body = img('');
    if (L.mirror === 'x' || L.mirror === 'xy') body += img(`translate(${n2(2 * L.tw)} 0) scale(-1 1)`);
    if (L.mirror === 'y' || L.mirror === 'xy') body += img(`translate(0 ${n2(2 * L.th)}) scale(1 -1)`);
    if (L.mirror === 'xy') body += img(`translate(${n2(2 * L.tw)} ${n2(2 * L.th)}) scale(-1 -1)`);
    return { defs: `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${n2(L.x)}" y="${n2(L.y)}" width="${n2(L.pw)}" height="${n2(L.ph)}">${body}</pattern>`, paint: `url(#${id})` };
  }
  if (fill.mode === 'stretch' && w && fill.stretch) {
    const s = fill.stretch;
    const x = (s.l || 0) * w, y = (s.t || 0) * h, iw = w * (1 - (s.l || 0) - (s.r || 0)), ih = h * (1 - (s.t || 0) - (s.b || 0));
    return { defs: `<pattern id="${id}" patternUnits="userSpaceOnUse" width="${n2(w)}" height="${n2(h)}"><image href="${href}" x="${n2(x)}" y="${n2(y)}" width="${n2(Math.max(0, iw))}" height="${n2(Math.max(0, ih))}" preserveAspectRatio="none"${opA}/></pattern>`, paint: `url(#${id})` };
  }
  const ar = fill.mode === 'stretch' ? 'none' : 'xMidYMid slice';
  return { defs: `<pattern id="${id}" patternContentUnits="objectBoundingBox" width="1" height="1"><image href="${href}" width="1" height="1" preserveAspectRatio="${ar}"${opA}/></pattern>`, paint: `url(#${id})` };
}

/** The fill of the slide behind an element (PowerPoint "Slide background fill"). */
export function slideBackgroundFill(ctx) {
  const doc = ctx.doc, slide = ctx.slide;
  if (!doc) return { type: 'solid', color: 'theme:bg' };
  const f = (doc.masters ? backgroundOf(doc, slide || {}) : slide?.background || doc.master?.background || doc.theme?.background) || { type: 'solid', color: 'theme:bg' };
  return f.type === 'slideBg' ? { type: 'solid', color: 'theme:bg' } : f;
}
function slideBgPaint(ctx, id, geo) {
  const doc = ctx.doc;
  const SW = doc?.size?.w || 1280, SH = doc?.size?.h || 720;
  const bg = slideBackgroundFill(ctx);
  const inner = bg.type === 'dynamic' ? { defs: '', paint: resolveColor(bg.colors?.[0] || 'theme:bg', ctx.theme) } : fillPaint(bg, ctx, `${id}-s`, { w: SW, h: SH, d: `M0 0 L${SW} 0 L${SW} ${SH} L0 ${SH} Z` });
  const body = inner.body || `<rect width="${SW}" height="${SH}" fill="${inner.paint}"/>`;
  return { defs: `${inner.defs}<pattern id="${id}" patternUnits="userSpaceOnUse" x="${n2(-(geo.x || 0))}" y="${n2(-(geo.y || 0))}" width="${SW}" height="${SH}">${body}</pattern>`, paint: `url(#${id})` };
}

/**
 * Paint of a fill. geo: { w, h, d (element-local outline), x, y (slide position), rot }.
 * A `body` (rect / path gradients) is drawn clipped to the outline instead of `paint`.
 */
export function fillPaint(fill, ctx, id, geo = {}) {
  if (!fill || fill.type === 'none') return { defs: '', paint: 'none' };
  switch (fill.type) {
    case 'solid': return { defs: '', paint: resolveColor(fill.color, ctx.theme) };
    case 'gradient': return gradientPaint(fill, ctx, id, geo);
    case 'pattern': return patternPaint(fill, ctx, id);
    case 'image': return imagePaint(fill, ctx, id, geo);
    case 'slideBg': return slideBgPaint(ctx, id, geo);
    case 'dynamic': return { defs: '', paint: resolveColor(fill.colors?.[0] || '#333333', ctx.theme) };
    default: return { defs: '', paint: 'none' };
  }
}

// ───────────────────────────── geometry helpers ─────────────────────────────

/** Path data → polylines [{ pts, closed }] (curves and arcs flattened). */
export function flatten(d, seg = 1.5) {
  try { return flattenCmds(parsePath(d), seg); } catch { return []; }
}
const polyD = (pts, closed) => (pts.length ? `M${pts.map((p) => `${n2(p[0])} ${n2(p[1])}`).join(' L')}${closed ? ' Z' : ''}` : '');

/** Offsets a polyline sideways by `off` (positive = left of travel on screen, i.e. outward for a clockwise ring). */
export function offsetPolyline(pts, closed, off) {
  if (!off) return pts.map((p) => p.slice());
  const n = pts.length;
  const nrm = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [dy / l, -dx / l]; };
  return pts.map((p, i) => {
    const prev = i > 0 ? pts[i - 1] : closed ? pts[n - 1] : null;
    const next = i < n - 1 ? pts[i + 1] : closed ? pts[0] : null;
    const n1 = prev ? nrm(prev, p) : null, n3 = next ? nrm(p, next) : null;
    let nx, ny;
    if (n1 && n3) {
      nx = n1[0] + n3[0]; ny = n1[1] + n3[1];
      const l = Math.hypot(nx, ny);
      if (l < 1e-6) { nx = n1[0]; ny = n1[1]; } else {
        nx /= l; ny /= l;
        const cos = nx * n1[0] + ny * n1[1];
        const k = 1 / Math.max(cos, 0.35);   // miter, limited
        nx *= k; ny *= k;
      }
    } else [nx, ny] = n1 || n3 || [0, 0];
    return [p[0] + nx * off, p[1] + ny * off];
  });
}

/** Compound line bands: [[offset, width] …] as fractions of the line width (positive = outward). */
export function compoundBands(kind) {
  switch (kind) {
    case 'double': return [[1 / 3, 1 / 3], [-1 / 3, 1 / 3]];
    case 'thickThin': return [[0.25, 0.5], [-0.375, 0.25]];
    case 'thinThick': return [[0.375, 0.25], [-0.25, 0.5]];
    case 'triple': return [[5 / 12, 1 / 6], [0, 1 / 3], [-5 / 12, 1 / 6]];
    default: return [[0, 1]];
  }
}

const SIZE = { sm: 2, med: 3, lg: 5 };
/**
 * Arrow head in a local frame (tip / centre at 0,0, pointing +x; the line comes from −x):
 * { d, fill (false = stroked open arrow), trim (how much the line is shortened) }.
 * Width / length sizes 'sm' | 'med' | 'lg' (PowerPoint's 9 sizes) scale with the line width.
 */
export function arrowHead(kind, wSize = 'med', lenSize = 'med', lw = 1) {
  const base = Math.max(lw, 1.5);
  const W = ((SIZE[wSize] || 3) * base) / 2, L = (SIZE[lenSize] || 3) * base;
  switch (kind) {
    case 'triangle': return { d: `M0 0 L${n2(-L)} ${n2(W)} L${n2(-L)} ${n2(-W)} Z`, fill: true, trim: L * 0.92, w: W, l: L };
    case 'stealth': return { d: `M0 0 L${n2(-L)} ${n2(W)} L${n2(-L * 0.6)} 0 L${n2(-L)} ${n2(-W)} Z`, fill: true, trim: L * 0.55, w: W, l: L };
    case 'arrow': return { d: `M${n2(-L)} ${n2(W)} L0 0 L${n2(-L)} ${n2(-W)}`, fill: false, trim: lw * 0.6, w: W, l: L };
    case 'diamond': return { d: `M${n2(L / 2)} 0 L0 ${n2(W)} L${n2(-L / 2)} 0 L0 ${n2(-W)} Z`, fill: true, trim: 0, w: W, l: L };
    case 'oval': case 'circle': return { d: `M${n2(L / 2)} 0 A${n2(L / 2)} ${n2(W)} 0 1 1 ${n2(-L / 2)} 0 A${n2(L / 2)} ${n2(W)} 0 1 1 ${n2(L / 2)} 0 Z`, fill: true, trim: 0, w: W, l: L };
    default: return null;
  }
}

/** Removes `len` of path length from the start (atStart) or end of a polyline. */
export function trimPolyline(pts, len, atStart) {
  if (!(len > 0) || pts.length < 2) return pts;
  const p = atStart ? pts.slice().reverse() : pts.slice();
  let left = len;
  while (p.length >= 2) {
    const a = p[p.length - 2], b = p[p.length - 1], s = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s > left) { const t = (s - left) / s; p[p.length - 1] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; break; }
    left -= s; p.pop();
    if (p.length < 2) break;
  }
  return atStart ? p.reverse() : p;
}

// ── sketched lines (deterministic hand-drawn look) ──
export function hashSeed(s) {
  let h = 2166136261;
  for (const ch of String(s ?? '')) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Catmull-Rom through points → cubic path data. */
function smoothD(pts, closed) {
  if (pts.length < 3) return polyD(pts, closed);
  const P = (i) => (closed ? pts[(i + pts.length) % pts.length] : pts[Math.min(pts.length - 1, Math.max(0, i))]);
  let d = `M${n2(pts[0][0])} ${n2(pts[0][1])}`;
  const last = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < last; i++) {
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    d += ` C${n2(p1[0] + (p2[0] - p0[0]) / 6)} ${n2(p1[1] + (p2[1] - p0[1]) / 6)} ${n2(p2[0] - (p3[0] - p1[0]) / 6)} ${n2(p2[1] - (p3[1] - p1[1]) / 6)} ${n2(p2[0])} ${n2(p2[1])}`;
  }
  return closed ? `${d} Z` : d;
}
const SKETCH = { curved: [0.006, 0.9, 1], freehand: [0.011, 1.4, 1], scribble: [0.016, 1.8, 2] };
/**
 * Sketched version of a path: { fill (one closed pass, for the fill), stroke (all passes) }.
 * kind 'curved' | 'freehand' | 'scribble'; size = the element's larger side (amplitude scale).
 */
export function sketchPath(d, kind, seed, size = 200) {
  const cfg = SKETCH[kind];
  if (!cfg) return { fill: d, stroke: d };
  const [k, minAmp, passes] = cfg;
  const amp = Math.max(minAmp, size * k);
  const step = Math.min(40, Math.max(8, size / 10));
  const rings = flatten(d, 1);
  const pass = (r, salt, forFill) => {
    const R = rng((seed ^ (salt * 0x9e3779b9)) >>> 0);
    const out = [];
    for (const ring of rings) {
      const pts = ring.pts, closed = ring.closed;
      // resample by arc length, keeping sharp corners
      const res = [];
      const n = pts.length + (closed ? 1 : 0);
      for (let i = 0; i < n - 1; i++) {
        const a = pts[i % pts.length], b = pts[(i + 1) % pts.length];
        const s = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const cnt = Math.max(1, Math.round(s / step));
        for (let j = 0; j < cnt; j++) res.push([a[0] + ((b[0] - a[0]) * j) / cnt, a[1] + ((b[1] - a[1]) * j) / cnt, j === 0]);
      }
      if (!closed) res.push([...pts.at(-1), true]);
      const jit = res.map(([x, y, corner]) => [x + (R() - 0.5) * 2 * amp * (corner ? 0.6 : 1), y + (R() - 0.5) * 2 * amp * (corner ? 0.6 : 1)]);
      if (closed && kind !== 'curved' && !forFill && jit.length > 2) {
        // freehand / scribble: the pen overshoots where it started
        const a = jit[0], b = jit[1];
        jit.push([a[0] + (R() - 0.5) * amp, a[1] + (R() - 0.5) * amp], [a[0] + (b[0] - a[0]) * 0.35 + (R() - 0.5) * amp, a[1] + (b[1] - a[1]) * 0.35 + (R() - 0.5) * amp]);
        out.push(smoothD(jit, false));
      } else out.push(smoothD(jit, closed));
    }
    return out.join(' ');
  };
  const fill = pass(null, 1, true);
  const strokes = [];
  for (let i = 0; i < passes; i++) strokes.push(pass(null, i + 1, false));
  return { fill, stroke: strokes.join(' ') };
}

// ───────────────────────────── lines ─────────────────────────────

const CAP = { flat: 'butt', round: 'round', square: 'square' };
/** Does the line need the full engine (vs. a plain stroke attribute)? */
export function fancyLine(ln) {
  return !!ln && (ln.width > 0) && ((ln.compound && ln.compound !== 'single') || (ln.sketch && ln.sketch !== 'none') || ln.fill?.type === 'gradient' || ln.align === 'in' || (ln.head && ln.head !== 'none') || (ln.tail && ln.tail !== 'none'));
}

/**
 * Stroke of an outline. geo: { d, open, w, h, seed, defaultCap, clipId (inset lines) }.
 * Returns { defs, svg }.
 */
export function strokeSvg(ln, ctx, id, geo) {
  const lw = ln?.width || 0;
  if (!(lw > 0) || !geo.d) return { defs: '', svg: '' };
  let defs = '';
  let paint;
  if (ln.fill?.type === 'gradient') {
    const g = fillPaint({ ...ln.fill, kind: ln.fill.kind === 'linear' ? 'linear' : 'radial' }, ctx, `${id}-lg`, { w: geo.w, h: geo.h });
    defs += g.defs; paint = g.paint;
  } else paint = resolveColor(ln.color || 'theme:text', ctx.theme);
  const [col, op] = splitAlpha(paint);
  const opA = op < 1 ? ` stroke-opacity="${op.toFixed(3)}"` : '';
  const cap = CAP[ln.cap] || geo.defaultCap || 'butt';
  const join = ln.join === 'bevel' ? 'bevel' : ln.join === 'miter' ? 'miter' : 'round';
  const dashA = DASHES[ln.dash] ? DASHES[ln.dash].split(' ').map((v) => n2(Number(v) * Math.max(1, lw))).join(' ') : '';
  const base = `fill="none" stroke="${col}"${opA} stroke-linecap="${cap}" stroke-linejoin="${join}"${join === 'miter' ? ' stroke-miterlimit="8"' : ''}${dashA ? ` stroke-dasharray="${dashA}"` : ''}`;
  let d = geo.d;
  if (ln.sketch && ln.sketch !== 'none') d = sketchPath(d, ln.sketch, ln.sketchSeed ?? geo.seed ?? 1, Math.max(geo.w || 0, geo.h || 0)).stroke;
  const inset = ln.align === 'in' && !geo.open && geo.clipId;
  const width = inset ? lw * 2 : lw;
  const heads = geo.open && ((ln.head && ln.head !== 'none') || (ln.tail && ln.tail !== 'none'));
  const bands = compoundBands(ln.compound);
  let svg = '';
  if (!heads && bands.length === 1) {
    svg = `<path d="${d}" ${base} stroke-width="${n2(width)}"/>`;
  } else {
    // polyline work: arrows trim the ends, compound lines offset the centre line
    const rings = flatten(d, 0.75);
    const parts = [];
    const headSvg = [];
    for (const r of rings) {
      let pts = r.pts;
      if (heads && !r.closed && pts.length >= 2) {
        const H = arrowHead(ln.head, ln.headW, ln.headLen, lw), Tl = arrowHead(ln.tail, ln.tailW, ln.tailLen, lw);
        const place = (hd, tip, from) => {
          const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]) * (180 / Math.PI);
          const tr = `translate(${n2(tip[0])} ${n2(tip[1])}) rotate(${n2(a)})`;
          headSvg.push(hd.fill
            ? `<path d="${hd.d}" transform="${tr}" fill="${col}"${op < 1 ? ` fill-opacity="${op.toFixed(3)}"` : ''} stroke="none"/>`
            : `<path d="${hd.d}" transform="${tr}" fill="none" stroke="${col}"${opA} stroke-width="${n2(lw)}" stroke-linejoin="miter" stroke-linecap="round"/>`);
        };
        const back = (list, len) => { let acc = 0; for (let i = list.length - 2; i >= 0; i--) { acc += Math.hypot(list[i + 1][0] - list[i][0], list[i + 1][1] - list[i][1]); if (acc >= len) return list[i]; } return list[0]; };
        if (H) place(H, pts[0], back(pts.slice().reverse(), Math.max(1, H.l * 0.5)));
        if (Tl) place(Tl, pts.at(-1), back(pts, Math.max(1, Tl.l * 0.5)));
        if (H) pts = trimPolyline(pts, H.trim, true);
        if (Tl) pts = trimPolyline(pts, Tl.trim, false);
      }
      const sign = r.closed && ringArea(pts) < 0 ? -1 : 1;
      for (const [off, bw] of bands) parts.push([polyD(offsetPolyline(pts, r.closed, off * lw * sign), r.closed), bw]);
    }
    const byW = new Map();
    for (const [pd, bw] of parts) { if (!byW.has(bw)) byW.set(bw, []); byW.get(bw).push(pd); }
    for (const [bw, list] of byW) svg += `<path d="${list.join(' ')}" ${base} stroke-width="${n2(bw * width)}"/>`;
    svg += headSvg.join('');
  }
  if (inset) svg = `<g clip-path="url(#${geo.clipId})">${svg}</g>`;
  return { defs, svg };
}

// ───────────────────────────── element bodies ─────────────────────────────

const SHADE = { darken: 'rgba(0,0,0,.22)', darkenLess: 'rgba(0,0,0,.12)', lighten: 'rgba(255,255,255,.28)', lightenLess: 'rgba(255,255,255,.14)', shade: 'rgba(0,0,0,.6)' };

/** The layers of a shape geometry: [{ d, fill, stroke, open }] (exact presets carry their own). */
export function geometryLayers(g) {
  if (g.layers) return g.layers;
  const isOpen = (d) => !/Z\s*$/i.test(d.trim());
  return [{ d: g.d, fill: g.noFill ? 'none' : 'norm', stroke: true, open: !!g.noFill && isOpen(g.d) },
    ...(g.extra || []).map((x) => ({ d: x.d, fill: x.fill, stroke: true, open: x.fill === 'none' && isOpen(x.d) }))];
}

/** A whole shape body: <svg> with fills (clipped bodies for rect / path gradients) and strokes. */
export function shapeSvg(e, ctx, id, g, { fill = e.fill, line = e.line } = {}) {
  const w = e.w, h = e.h;
  const ln = line || {};
  const layers = geometryLayers(g);
  const seed = hashSeed(e.id);
  const sketched = ln.sketch && ln.sketch !== 'none' && ln.width > 0;
  const size = Math.max(w, h);
  let defs = '';
  let body = '', strokes = '';
  // every path's fill first, then every outline (DrawingML: chartPlus / callout lines stay visible)
  layers.forEach((L, i) => {
    const d = sketched && !L.open ? sketchPath(L.d, ln.sketch, ln.sketchSeed ?? seed, size).fill : L.d;
    if (L.fill === 'norm' || (SHADE[L.fill] && fill && fill.type !== 'none')) {
      const p = fillPaint(fill, ctx, `${id}-f${i || ''}`, { w, h, d, x: e.x, y: e.y, rot: e.rot });
      defs += p.defs;
      if (p.body) {
        defs += `<clipPath id="${id}-c${i}"><path d="${d}"/></clipPath>`;
        body += `<g clip-path="url(#${id}-c${i})">${p.body}</g>`;
      } else if (p.paint !== 'none') body += `<path d="${d}" fill="${p.paint}" stroke="none"${e.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>`;
      // DrawingML darken / lighten paths: the shape's fill, shaded
      if (L.fill !== 'norm') body += `<path d="${d}" fill="${SHADE[L.fill]}" stroke="none"/>`;
    }
    if (L.stroke && ln.width > 0) {
      let clipId = null;
      if (ln.align === 'in' && !L.open) { clipId = `${id}-ic${i}`; defs += `<clipPath id="${clipId}"><path d="${L.d}"/></clipPath>`; }
      const s = strokeSvg(ln, ctx, `${id}-l${i}`, { d: L.d, open: L.open, w, h, seed, clipId, defaultCap: L.open ? 'round' : 'butt' });
      defs += s.defs; strokes += s.svg;
    }
  });
  return `<svg class="el-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;left:0;top:0;overflow:visible">${defs ? `<defs>${defs}</defs>` : ''}${body}${strokes}</svg>`;
}

/** A line element (straight / elbow / curved): stroke with arrow heads, padded so heads are not cut. */
export function lineSvg(e, ctx, id, pathD) {
  const ln = e.line || {};
  const lw = Math.max(0.5, ln.width || 1);
  const pad = lw * 8 + 10;
  const s = strokeSvg({ ...ln, width: lw }, ctx, `${id}-l`, { d: pathD, open: true, w: e.w, h: e.h, seed: hashSeed(e.id), defaultCap: 'round' });
  return `<svg class="el-svg" width="${e.w + pad * 2}" height="${e.h + pad * 2}" viewBox="${-pad} ${-pad} ${e.w + pad * 2} ${e.h + pad * 2}" style="position:absolute;left:${-pad}px;top:${-pad}px;overflow:visible">`
    + (s.defs ? `<defs>${s.defs}</defs>` : '') + s.svg
    + `<path class="line-hit" d="${pathD}" fill="none" stroke="transparent" stroke-width="${Math.max(12, lw + 8)}"/></svg>`;
}

/** Freeform path (0..1000 box) → element-local path data. */
export function freeformLocalD(e) {
  try { return serializePath(mapCmds(parsePath(e.path || ''), (x, y) => [(x * e.w) / 1000, (y * e.h) / 1000])); } catch { return ''; }
}
export function freeformSvg(e, ctx, id) {
  const d = freeformLocalD(e);
  const closed = !!e.closed;
  const g = { d, layers: [{ d, fill: closed ? 'norm' : 'none', stroke: true, open: !closed }] };
  return shapeSvg(e, ctx, id, g, { fill: closed ? e.fill : { type: 'none' } });
}

/** Does a text box's frame need SVG (anything CSS borders / backgrounds cannot draw)? */
export function needsSvgFrame(e) {
  const f = e.fill || {}, ln = e.line || {};
  const fancyFill = ['pattern', 'slideBg'].includes(f.type) || (f.type === 'gradient' && (f.kind === 'rect' || f.kind === 'path' || f.rotWithShape === false || f.focus))
    || (f.type === 'image' && (f.mode === 'tile' || f.stretch || f.transparency));
  const fancyLn = ln.width > 0 && (fancyLine(ln) || (ln.dash && !['solid', 'dash'].includes(ln.dash)) || ln.cap || ln.join);
  return !!(fancyFill || fancyLn);
}
export function textFrameSvg(e, ctx, id) {
  const d = `M0 0 L${e.w} 0 L${e.w} ${e.h} L0 ${e.h} Z`;
  return shapeSvg(e, ctx, id, { d, layers: [{ d, fill: 'norm', stroke: true, open: false }] });
}

// ───────────────────────────── CSS (backgrounds, text boxes, swatches) ─────────────────────────────

const svgUrl = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
/** CSS background for the fills plain CSS cannot express; undefined = not handled here. */
export function fillCssExt(fill, theme, mediaUrl, ctx = {}) {
  if (!fill) return undefined;
  const c = { theme, mediaUrl, doc: ctx.doc, slide: ctx.slide };
  if (fill.type === 'pattern') {
    const p = patternPaint(fill, c, 'p');
    return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">${p.defs.replace(/^<pattern[^>]*>|<\/pattern>$/g, '')}</svg>`) + ' 0 0 / 8px 8px repeat';
  }
  if (fill.type === 'gradient' && (fill.kind === 'rect' || fill.kind === 'path')) {
    const body = nestedBands(fill.stops, theme, 100, 100, 'M0 0 L100 0 L100 100 L0 100 Z', fill.focus);
    return `${svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100" preserveAspectRatio="none">${body}</svg>`)} center / 100% 100% no-repeat`;
  }
  if (fill.type === 'gradient' && fill.focus && fill.kind === 'radial') {
    const stops = normStops(fill.stops).map((s) => `${resolveColor(s.color, theme)} ${Math.round(s.pos * 100)}%`).join(', ');
    return `radial-gradient(farthest-corner at ${Math.round(fill.focus.x * 100)}% ${Math.round(fill.focus.y * 100)}%, ${stops})`;
  }
  if (fill.type === 'image' && (fill.mode === 'tile' || fill.stretch || fill.transparency)) {
    const url = mediaUrl ? mediaUrl(fill.media) : '';
    if (!url) return '#cccccc';
    const veil = fill.transparency > 0 ? `linear-gradient(rgba(255,255,255,${(+fill.transparency).toFixed(3)}), rgba(255,255,255,${(+fill.transparency).toFixed(3)})), ` : '';
    if (fill.mode === 'tile') {
      const t = fill.tile || {};
      const tw = (fill.imgW || (fill.texture ? TEXTURE_TILE : 256)) * (t.sx ?? 1), th = (fill.imgH || (fill.texture ? TEXTURE_TILE : 256)) * (t.sy ?? 1);
      const [ax, ay] = ALIGN[t.algn || 'tl'] || ALIGN.tl;
      const pos = `calc(${ax * 100}% + ${n2(t.ox || 0)}px) calc(${ay * 100}% + ${n2(t.oy || 0)}px)`;
      if (t.mirror && t.mirror !== 'none') {
        const m = t.mirror, pw = tw * (m !== 'y' ? 2 : 1), ph = th * (m !== 'x' ? 2 : 1);
        const im = (tr) => `<image href="${attr(url)}" width="${n2(tw)}" height="${n2(th)}" preserveAspectRatio="none"${tr ? ` transform="${tr}"` : ''}/>`;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${n2(pw)}" height="${n2(ph)}">${im('')}${m !== 'y' ? im(`translate(${n2(2 * tw)} 0) scale(-1 1)`) : ''}${m !== 'x' ? im(`translate(0 ${n2(2 * th)}) scale(1 -1)`) : ''}${m === 'xy' ? im(`translate(${n2(2 * tw)} ${n2(2 * th)}) scale(-1 -1)`) : ''}</svg>`;
        return `${veil}${svgUrl(svg)} ${pos} / ${n2(pw)}px ${n2(ph)}px repeat`;
      }
      return `${veil}url("${url}") ${pos} / ${n2(tw)}px ${n2(th)}px repeat`;
    }
    if (fill.stretch) {
      const s = fill.stretch;
      return `${veil}url("${url}") ${n2((s.l || 0) * 100)}% ${n2((s.t || 0) * 100)}% / ${n2((1 - (s.l || 0) - (s.r || 0)) * 100)}% ${n2((1 - (s.t || 0) - (s.b || 0)) * 100)}% no-repeat`;
    }
    const size = fill.mode === 'stretch' ? '100% 100%' : 'cover';
    return `${veil}url("${url}") center / ${size} no-repeat`;
  }
  if (fill.type === 'slideBg') return 'transparent';
  return undefined;
}
