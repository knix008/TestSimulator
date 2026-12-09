// Opening .fig design files: the decoded node list (see kiwi.js) becomes a MyAppDesigner document.
// Pages, frames, groups, sections, shapes, vectors (from their vector networks or fill geometry),
// text with styled runs, components, component sets, instances with their overrides and property
// values, images, gradients, effects, layout grids, auto layout, constraints, export settings,
// prototype links and starting points, shared styles and variables (collections, modes, aliases)
// are carried over. Anything without a counterpart here is left out.
import { createDocument, createPage, createNode, fitAllGroups } from './model.js';
import { parsePathD } from './geometry.js';
import { toHex } from './paint.js';
import { readDesignArchive, isDesignArchive } from './kiwi.js';
import { bytesToBase64 } from '../export/files.js';

export { isDesignArchive };

const gid = (g) => (g ? `${g.sessionID}:${g.localID}` : '');
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const round = (v, k = 1000) => Math.round(v * k) / k;
const lower = (v) => String(v ?? '').toLowerCase();

// ───────────────────────── colours and paints

const hexOf = (c, withAlpha = false) => {
  if (!c) return '#000000';
  const to = (v) => Math.round(Math.min(1, Math.max(0, num(v))) * 255);
  return toHex({ r: to(c.r), g: to(c.g), b: to(c.b), a: withAlpha ? Math.min(1, Math.max(0, num(c.a, 1))) : 1 }, withAlpha);
};

const BLEND = { PASS_THROUGH: 'normal', NORMAL: 'normal', LINEAR_BURN: 'color-burn', LINEAR_DODGE: 'color-dodge' };
const blendOf = (b) => BLEND[b] ?? (b ? lower(b).replace(/_/g, '-') : 'normal');

/** Matrix {m00 …} applied to a point. */
const apply = (m, x, y) => ({ x: m.m00 * x + m.m01 * y + m.m02, y: m.m10 * x + m.m11 * y + m.m12 });
function invertMatrix(m) {
  const det = m.m00 * m.m11 - m.m01 * m.m10;
  if (!det) return { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  return {
    m00: m.m11 / det, m01: -m.m01 / det, m02: (m.m01 * m.m12 - m.m11 * m.m02) / det,
    m10: -m.m10 / det, m11: m.m00 / det, m12: (m.m10 * m.m02 - m.m00 * m.m12) / det,
  };
}

const SCALE_MODES = { FILL: 'fill', FIT: 'fit', TILE: 'tile', STRETCH: 'crop' };
const GRADIENTS = { GRADIENT_LINEAR: 'linear', GRADIENT_RADIAL: 'radial', GRADIENT_ANGULAR: 'angular', GRADIENT_DIAMOND: 'diamond' };

function convertPaint(p, ctx) {
  if (!p) return null;
  const visible = p.visible !== false;
  const opacity = num(p.opacity, 1);
  const blendMode = p.blendMode && p.blendMode !== 'NORMAL' ? blendOf(p.blendMode) : undefined;
  const extra = blendMode ? { blendMode } : {};
  if (p.type === 'SOLID') return { type: 'solid', color: hexOf(p.color, num(p.color?.a, 1) < 1), opacity, visible, ...extra };
  if (GRADIENTS[p.type]) {
    const type = GRADIENTS[p.type];
    const inv = invertMatrix(p.transform ?? { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 });
    const a = apply(inv, 0, 0.5);
    const b = apply(inv, 1, 0.5);
    const c = apply(inv, 0.5, 0.5);
    const stops = (p.stops ?? []).map((s) => ({ position: round(num(s.position)), color: hexOf(s.color), opacity: round(num(s.color?.a, 1)) }));
    const paint = { type, stops, opacity, visible, ...extra };
    if (type === 'linear') {
      paint.angle = round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 90, 100);
      paint.angle = ((paint.angle % 360) + 360) % 360;
    } else {
      paint.cx = round(type === 'radial' || type === 'diamond' ? c.x : a.x);
      paint.cy = round(type === 'radial' || type === 'diamond' ? c.y : a.y);
      if (type === 'angular') paint.angle = round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 90, 100);
    }
    return paint;
  }
  if (p.type === 'IMAGE') {
    const hash = p.image?.hash ? [...p.image.hash].map((v) => v.toString(16).padStart(2, '0')).join('') : '';
    if (!hash) return null;
    ctx.wantImage(hash, num(p.originalImageWidth), num(p.originalImageHeight));
    const filters = {};
    const adjust = p.paintFilter ?? p.filterColorAdjust;
    if (adjust) {
      for (const [from, to] of [['exposure', 'exposure'], ['contrast', 'contrast'], ['saturation', 'saturation'], ['temperature', 'temperature'], ['tint', 'tint'], ['highlights', 'highlights'], ['shadows', 'shadows']]) {
        if (Number.isFinite(adjust[from]) && adjust[from]) filters[to] = round(adjust[from] * 100, 1);
      }
    }
    return { type: 'image', imageId: `img${hash}`, scaleMode: SCALE_MODES[p.imageScaleMode] ?? 'fill', opacity, visible, scale: round(num(p.scale, 1)), rotation: num(p.rotation), filters, ...extra };
  }
  return null;
}

const paints = (list, ctx) => (list ?? []).map((p) => convertPaint(p, ctx)).filter(Boolean);

const EFFECTS = { DROP_SHADOW: 'dropShadow', INNER_SHADOW: 'innerShadow', FOREGROUND_BLUR: 'layerBlur', BACKGROUND_BLUR: 'backgroundBlur' };
function convertEffects(list) {
  return (list ?? []).filter((e) => EFFECTS[e.type]).map((e) => {
    const type = EFFECTS[e.type];
    const out = { type, visible: e.visible !== false, blur: round(num(e.radius), 100) };
    if (type === 'dropShadow' || type === 'innerShadow') {
      Object.assign(out, { color: hexOf(e.color, true), opacity: 1, x: round(num(e.offset?.x), 100), y: round(num(e.offset?.y), 100), spread: round(num(e.spread), 100) });
      if (type === 'dropShadow') out.showBehindTransparent = e.showShadowBehindNode !== false;
    }
    return out;
  });
}

const GRID_ALIGN = { MIN: 'start', CENTER: 'center', STRETCH: 'stretch', MAX: 'end' };
function convertGrids(list) {
  return (list ?? []).map((g) => {
    const color = hexOf(g.color, true);
    if (g.pattern === 'GRID') return { pattern: 'grid', size: round(num(g.sectionSize, 10), 100), color, visible: g.visible !== false };
    const out = { pattern: g.axis === 'Y' ? 'rows' : 'columns', count: Math.max(1, num(g.numSections, 1)), gutter: round(num(g.gutterSize), 100), margin: round(num(g.offset), 100), align: GRID_ALIGN[g.type] ?? 'stretch', color, visible: g.visible !== false };
    if (out.align !== 'stretch') out.size = round(num(g.sectionSize, 10), 100);
    return out;
  });
}

const EXPORT_FORMATS = { PNG: 'png', JPEG: 'jpg', SVG: 'svg', PDF: 'pdf' };
function convertExports(list) {
  return (list ?? []).filter((e) => EXPORT_FORMATS[e.imageType]).map((e) => {
    const out = { format: EXPORT_FORMATS[e.imageType], scale: 1, suffix: e.suffix ?? '' };
    if (e.constraint?.type === 'CONTENT_SCALE' || !e.constraint?.type) out.scale = num(e.constraint?.value, 1) || 1;
    else if (e.constraint.type === 'CONTENT_WIDTH') out.width = num(e.constraint.value);
    else out.height = num(e.constraint.value);
    return out;
  });
}

// ───────────────────────── geometry

/** A path from a fill geometry commands blob (0 close, 1 move, 2 line, 3 quad, 4 cubic; little-endian floats). */
function commandsToD(bytes) {
  if (!bytes?.length) return '';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const f = () => { const v = view.getFloat32(at, true); at += 4; return round(v, 100); };
  const parts = [];
  while (at < bytes.length) {
    const cmd = bytes[at++];
    if (cmd === 0) parts.push('Z');
    else if (cmd === 1) parts.push(`M${f()} ${f()}`);
    else if (cmd === 2) parts.push(`L${f()} ${f()}`);
    else if (cmd === 3) parts.push(`Q${f()} ${f()} ${f()} ${f()}`);
    else if (cmd === 4) parts.push(`C${f()} ${f()} ${f()} ${f()} ${f()} ${f()}`);
    else break;
  }
  return parts.join('');
}

/** A path from a vector network blob (vertices, segments with tangents, regions of loops), scaled to the layer. */
function networkToD(bytes, sx, sy) {
  if (!bytes?.length || bytes.length < 12) return { d: '', closed: false, evenOdd: false };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const u = () => { const v = view.getUint32(at, true); at += 4; return v; };
  const f = () => { const v = view.getFloat32(at, true); at += 4; return v; };
  const vertexCount = u(); const segmentCount = u(); const regionCount = u();
  const vertices = [];
  for (let i = 0; i < vertexCount; i++) { u(); vertices.push({ x: f() * sx, y: f() * sy }); }
  const segments = [];
  for (let i = 0; i < segmentCount; i++) {
    u();
    const start = u(); const tsx = f() * sx; const tsy = f() * sy; const end = u(); const tex = f() * sx; const tey = f() * sy;
    segments.push({ start, end, ts: { x: tsx, y: tsy }, te: { x: tex, y: tey } });
  }
  const used = new Set();
  const parts = [];
  let evenOdd = false;
  const P = (p) => `${round(p.x, 100)} ${round(p.y, 100)}`;
  // A segment runs start → end with control points start + tangentStart and end + tangentEnd.
  const segD = (s, reverse) => {
    const from = vertices[s.start]; const to = vertices[s.end];
    if (!from || !to) return '';
    const c1 = { x: from.x + s.ts.x, y: from.y + s.ts.y };
    const c2 = { x: to.x + s.te.x, y: to.y + s.te.y };
    const curved = s.ts.x || s.ts.y || s.te.x || s.te.y;
    if (!curved) return `L${P(reverse ? from : to)}`;
    return reverse ? `C${P(c2)} ${P(c1)} ${P(from)}` : `C${P(c1)} ${P(c2)} ${P(to)}`;
  };
  try {
    for (let r = 0; r < regionCount; r++) {
      const word = u();
      if (!(word & 1)) evenOdd = true;
      const loops = u();
      for (let l = 0; l < loops; l++) {
        const count = u();
        const ids = [];
        for (let k = 0; k < count; k++) ids.push(u());
        if (!ids.length) continue;
        // Follow the loop, flipping segments whose direction runs against it.
        let cursor = null;
        let d = '';
        for (const id of ids) {
          const s = segments[id];
          if (!s) continue;
          used.add(id);
          const reverse = cursor !== null ? s.end === cursor : false;
          if (cursor === null) {
            const next = segments[ids[1]];
            const startAt = next && (s.start === next.start || s.start === next.end) ? s.end : s.start;
            const rev = startAt === s.end;
            d += `M${P(vertices[startAt])}${segD(s, rev)}`;
            cursor = rev ? s.start : s.end;
          } else {
            d += segD(s, reverse);
            cursor = reverse ? s.start : s.end;
          }
        }
        if (d) parts.push(`${d}Z`);
      }
    }
  } catch { /* a truncated region list: keep what was read */ }
  // Segments outside regions: open strokes, chained where one ends at the next one's start.
  let current = null;
  for (let i = 0; i < segments.length; i++) {
    if (used.has(i)) continue;
    const s = segments[i];
    if (!vertices[s.start] || !vertices[s.end]) continue;
    if (current === s.start) parts[parts.length - 1] += segD(s, false);
    else parts.push(`M${P(vertices[s.start])}${segD(s, false)}`);
    current = s.end;
  }
  const d = parts.join('');
  return { d, closed: regionCount > 0, evenOdd };
}

// ───────────────────────── text

const WEIGHTS = [['thin', 100], ['hairline', 100], ['extralight', 200], ['ultralight', 200], ['light', 300], ['regular', 400], ['normal', 400], ['book', 400], ['medium', 500], ['semibold', 600], ['demibold', 600], ['extrabold', 800], ['ultrabold', 800], ['bold', 700], ['black', 900], ['heavy', 900]];
export function fontStyleOf(style) {
  const s = lower(style).replace(/[\s_-]/g, '');
  let weight = 400;
  for (const [name, w] of WEIGHTS) if (s.includes(name)) { weight = w; if (name !== 'bold' || !s.includes('semi')) break; }
  if (s.includes('extrabold') || s.includes('ultrabold')) weight = 800;
  else if (s.includes('semibold') || s.includes('demibold')) weight = 600;
  return { fontWeight: weight, italic: /italic|oblique/.test(s) };
}

function lineHeightOf(lh) {
  if (!lh) return undefined;
  const v = num(lh.value);
  if (lh.units === 'PIXELS') return { unit: 'px', value: round(v, 100) };
  if (lh.units === 'RAW') return { unit: 'percent', value: round(v * 100, 100) };
  if (lh.units === 'PERCENT') return v === 100 ? { unit: 'auto', value: 0 } : { unit: 'percent', value: round(v, 100) };
  return undefined;
}

const letterSpacingOf = (ls) => (ls ? { unit: ls.units === 'PERCENT' ? 'percent' : 'px', value: round(num(ls.value), 100) } : undefined);
const DECORATION = { UNDERLINE: 'underline', STRIKETHROUGH: 'strikethrough', NONE: 'none' };
const CASES = { UPPER: 'upper', LOWER: 'lower', TITLE: 'title', ORIGINAL: 'original', SMALL_CAPS: 'original', SMALL_CAPS_FORCED: 'original' };
const ALIGN_H = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justified' };
const ALIGN_V = { TOP: 'top', CENTER: 'middle', BOTTOM: 'bottom' };
const AUTO_RESIZE = { NONE: 'none', WIDTH_AND_HEIGHT: 'width', HEIGHT: 'height', TRUNCATE: 'truncate' };

/** Text fields present on a node (or a style override entry). */
function textFields(nc, ctx) {
  const out = {};
  if (nc.fontName) { out.fontFamily = nc.fontName.family || 'Inter'; Object.assign(out, fontStyleOf(nc.fontName.style)); }
  if (Number.isFinite(nc.fontSize)) out.fontSize = round(nc.fontSize, 100);
  const lh = lineHeightOf(nc.lineHeight); if (lh) out.lineHeight = lh;
  const ls = letterSpacingOf(nc.letterSpacing); if (ls) out.letterSpacing = ls;
  if (nc.textDecoration) out.textDecoration = DECORATION[nc.textDecoration] ?? 'none';
  if (nc.textCase) out.textCase = CASES[nc.textCase] ?? 'original';
  if (Number.isFinite(nc.paragraphSpacing)) out.paragraphSpacing = nc.paragraphSpacing;
  if (nc.fillPaints) out.fills = paints(nc.fillPaints, ctx);
  if (nc.hyperlink?.url) out.link = nc.hyperlink.url;
  return out;
}

function textOf(nc, ctx) {
  const out = textFields(nc, ctx);
  const characters = nc.textData?.characters ?? '';
  out.characters = characters;
  if (nc.textAlignHorizontal) out.textAlignH = ALIGN_H[nc.textAlignHorizontal] ?? 'left';
  if (nc.textAlignVertical) out.textAlignV = ALIGN_V[nc.textAlignVertical] ?? 'top';
  if (nc.textAutoResize !== undefined) out.textAutoResize = AUTO_RESIZE[nc.textAutoResize] ?? 'none';
  if (nc.textTruncation === 'ENDING') out.textAutoResize = 'truncate';
  if (Number.isFinite(nc.maxLines) && nc.maxLines > 0) out.maxLines = nc.maxLines;
  const lines = nc.textData?.lines ?? [];
  if (lines.length && lines.every((l) => l.lineType === 'ORDERED_LIST')) out.listStyle = 'number';
  else if (lines.length && lines.every((l) => l.lineType === 'UNORDERED_LIST')) out.listStyle = 'bullet';
  // Styled runs: characterStyleIDs name entries of styleOverrideTable.
  const ids = nc.textData?.characterStyleIDs ?? [];
  const table = new Map((nc.textData?.styleOverrideTable ?? []).map((s) => [s.styleID, s]));
  const spans = [];
  // characterStyleIDs has one entry per UTF-16 unit (trailing default entries left out).
  let i = 0;
  while (i < ids.length && i < characters.length) {
    const id = ids[i];
    let j = i + 1;
    while (j < ids.length && ids[j] === id) j++;
    if (id && table.has(id)) {
      const fields = textFields(table.get(id), ctx);
      if (Object.keys(fields).length) spans.push({ start: i, end: Math.min(j, characters.length), ...fields });
    }
    i = j;
  }
  if (spans.length) out.spans = spans;
  return out;
}

// ───────────────────────── layers

const TYPE_MAP = {
  FRAME: 'FRAME', GROUP: 'GROUP', SECTION: 'SECTION', SYMBOL: 'COMPONENT', INSTANCE: 'INSTANCE', BOOLEAN_OPERATION: 'BOOLEAN',
  RECTANGLE: 'RECTANGLE', ROUNDED_RECTANGLE: 'RECTANGLE', ELLIPSE: 'ELLIPSE', LINE: 'LINE', REGULAR_POLYGON: 'POLYGON', STAR: 'STAR',
  VECTOR: 'VECTOR', TEXT: 'TEXT', TEXT_PATH: 'TEXT', SLICE: 'SLICE', BRUSH: 'VECTOR', HIGHLIGHT: 'VECTOR', STICKY: 'FRAME', SHAPE_WITH_TEXT: 'FRAME',
  CONNECTOR: 'VECTOR', WASHI_TAPE: 'VECTOR', TABLE: 'FRAME', CODE_BLOCK: 'FRAME', WIDGET: 'FRAME', STAMP: 'VECTOR', MEDIA: 'RECTANGLE',
};
const SKIP = new Set(['DOCUMENT', 'CANVAS', 'VARIABLE', 'VARIABLE_SET', 'VARIABLE_OVERRIDE', 'NONE', 'ASSISTED_LAYOUT', 'MODULE', 'CMS_RICH_TEXT', 'RESPONSIVE_SET', 'WEBPAGE', 'INTERACTIVE_SLIDE_ELEMENT', 'SLIDE_GRID', 'SLIDE_ROW']);
const H_CONSTRAINT = { MIN: 'left', MAX: 'right', CENTER: 'center', STRETCH: 'leftRight', SCALE: 'scale' };
const V_CONSTRAINT = { MIN: 'top', MAX: 'bottom', CENTER: 'center', STRETCH: 'topBottom', SCALE: 'scale' };
const PRIMARY = { MIN: 'min', CENTER: 'center', MAX: 'max', SPACE_BETWEEN: 'spaceBetween', SPACE_EVENLY: 'spaceBetween' };
const COUNTER = { MIN: 'min', CENTER: 'center', MAX: 'max', BASELINE: 'baseline', STRETCH: 'min' };
const STROKE_ALIGN = { INSIDE: 'inside', OUTSIDE: 'outside', CENTER: 'center' };
const CAPS = { NONE: 'none', ROUND: 'round', SQUARE: 'square', ARROW_LINES: 'arrow', ARROW_EQUILATERAL: 'triangle', TRIANGLE_FILLED: 'triangle', DIAMOND_FILLED: 'diamond', CIRCLE_FILLED: 'circle' };
const BOOLEANS = { UNION: 'union', INTERSECT: 'intersect', SUBTRACT: 'subtract', XOR: 'exclude' };

/** x / y / rotation / flip of a layer from its transform and size (rotation about the centre). */
export function placement(transform, width, height) {
  const m = transform ?? { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 };
  const det = m.m00 * m.m11 - m.m01 * m.m10;
  const rotation = (Math.atan2(-m.m01, m.m11) * 180) / Math.PI;
  const cx = m.m00 * (width / 2) + m.m01 * (height / 2) + m.m02;
  const cy = m.m10 * (width / 2) + m.m11 * (height / 2) + m.m12;
  const r = round(((rotation % 360) + 360) % 360, 1000);
  return { x: round(cx - width / 2, 1000), y: round(cy - height / 2, 1000), rotation: r === 360 || Math.abs(r) < 1e-6 ? 0 : r, flipX: det < 0 };
}

/** The fields of a node change that are present (partial: for overrides only those, full: for new layers). */
function fieldsOf(nc, ctx, type) {
  const out = {};
  if (nc.name !== undefined) out.name = nc.name;
  if (nc.visible !== undefined) out.visible = nc.visible !== false;
  if (nc.locked !== undefined) out.locked = Boolean(nc.locked);
  if (nc.opacity !== undefined) out.opacity = round(num(nc.opacity, 1));
  if (nc.blendMode !== undefined) out.blendMode = blendOf(nc.blendMode);
  if (nc.fillPaints !== undefined) out.fills = paints(nc.fillPaints, ctx);
  if (nc.strokePaints !== undefined) out.strokes = paints(nc.strokePaints, ctx);
  if (nc.strokeWeight !== undefined) out.strokeWeight = round(num(nc.strokeWeight, 1), 100);
  if (nc.strokeAlign !== undefined) out.strokeAlign = STROKE_ALIGN[nc.strokeAlign] ?? 'inside';
  if (nc.dashPattern !== undefined) out.strokeDashes = nc.dashPattern.map((v) => round(v, 100));
  if (nc.strokeJoin !== undefined) out.strokeJoin = lower(nc.strokeJoin) || 'miter';
  if (nc.strokeCap !== undefined) {
    const cap = CAPS[nc.strokeCap] ?? 'none';
    if (['round', 'square', 'none'].includes(cap)) out.strokeCap = cap; else { out.strokeCap = 'none'; out.endCap = cap; }
  }
  if (nc.effects !== undefined) out.effects = convertEffects(nc.effects);
  if (nc.layoutGrids !== undefined) out.layoutGrids = convertGrids(nc.layoutGrids);
  if (nc.exportSettings !== undefined) out.exports = convertExports(nc.exportSettings);
  if (nc.cornerRadius !== undefined) out.cornerRadius = round(num(nc.cornerRadius), 100);
  if (nc.rectangleCornerRadiiIndependent) {
    out.cornerRadii = [nc.rectangleTopLeftCornerRadius, nc.rectangleTopRightCornerRadius, nc.rectangleBottomRightCornerRadius, nc.rectangleBottomLeftCornerRadius].map((v) => round(num(v, nc.cornerRadius ?? 0), 100));
  }
  if (nc.mask !== undefined) out.isMask = Boolean(nc.mask);
  if (nc.horizontalConstraint !== undefined || nc.verticalConstraint !== undefined) out.constraints = { h: H_CONSTRAINT[nc.horizontalConstraint] ?? 'left', v: V_CONSTRAINT[nc.verticalConstraint] ?? 'top' };
  if (nc.size) { out.width = round(Math.max(0, num(nc.size.x)), 1000); out.height = round(Math.max(0, num(nc.size.y)), 1000); }
  if (nc.description || nc.symbolDescription) out.description = nc.description || nc.symbolDescription;
  // Auto layout of this frame.
  if (nc.stackMode !== undefined) out.layoutMode = nc.stackMode === 'HORIZONTAL' ? 'horizontal' : nc.stackMode === 'VERTICAL' ? 'vertical' : 'none';
  if (nc.stackSpacing !== undefined) out.itemSpacing = round(num(nc.stackSpacing), 100);
  if (nc.stackCounterSpacing !== undefined) out.counterAxisSpacing = round(num(nc.stackCounterSpacing), 100);
  if (nc.stackWrap !== undefined) out.layoutWrap = nc.stackWrap === 'WRAP';
  const anyPad = ['stackPadding', 'stackHorizontalPadding', 'stackVerticalPadding', 'stackPaddingRight', 'stackPaddingBottom'].some((k) => nc[k] !== undefined);
  if (anyPad) {
    const base = num(nc.stackPadding);
    const l = num(nc.stackHorizontalPadding, base); const t = num(nc.stackVerticalPadding, base);
    out.padding = { t: round(t, 100), r: round(num(nc.stackPaddingRight, l), 100), b: round(num(nc.stackPaddingBottom, t), 100), l: round(l, 100) };
  }
  if (nc.stackPrimaryAlignItems !== undefined) out.primaryAxisAlign = PRIMARY[nc.stackPrimaryAlignItems] ?? 'min';
  if (nc.stackCounterAlignItems !== undefined) out.counterAxisAlign = COUNTER[nc.stackCounterAlignItems] ?? 'min';
  if (nc.stackPositioning !== undefined) out.layoutPositioning = nc.stackPositioning === 'ABSOLUTE' ? 'absolute' : 'auto';
  if (nc.minSize?.value) { if (nc.minSize.value.x) out.minWidth = nc.minSize.value.x; if (nc.minSize.value.y) out.minHeight = nc.minSize.value.y; }
  if (nc.maxSize?.value) { if (nc.maxSize.value.x) out.maxWidth = nc.maxSize.value.x; if (nc.maxSize.value.y) out.maxHeight = nc.maxSize.value.y; }
  if (nc.frameMaskDisabled !== undefined && type !== 'TEXT') out.clipsContent = !nc.frameMaskDisabled;
  if (type === 'TEXT' || nc.textData) Object.assign(out, textOf(nc, ctx));
  // Bound colour variables on the first fill / stroke.
  const bound = {};
  const fillVar = nc.fillPaints?.[0]?.colorVar?.value?.alias?.guid;
  const strokeVar = nc.strokePaints?.[0]?.colorVar?.value?.alias?.guid;
  if (fillVar && ctx.variableIds.has(gid(fillVar))) bound['fills.0'] = ctx.variableIds.get(gid(fillVar));
  if (strokeVar && ctx.variableIds.has(gid(strokeVar))) bound['strokes.0'] = ctx.variableIds.get(gid(strokeVar));
  if (Object.keys(bound).length) out.bound = bound;
  // Shared styles.
  const styleIds = {};
  const styleRef = (ref, inherit) => ctx.styleIds.get(gid(ref?.guid)) ?? ctx.styleIds.get(gid(inherit)) ?? null;
  const fillStyle = styleRef(nc.styleIdForFill, nc.inheritFillStyleID);
  const strokeStyle = styleRef(nc.styleIdForStrokeFill, nc.inheritFillStyleIDForStroke ?? nc.inheritStrokeStyleID);
  const textStyle = styleRef(nc.styleIdForText, nc.inheritTextStyleID);
  const effectStyle = styleRef(nc.styleIdForEffect, nc.inheritEffectStyleID);
  const gridStyle = styleRef(nc.styleIdForGrid, nc.inheritGridStyleID);
  if (fillStyle) styleIds.fill = fillStyle;
  if (strokeStyle) styleIds.stroke = strokeStyle;
  if (textStyle && type === 'TEXT') styleIds.text = textStyle;
  if (effectStyle) styleIds.effect = effectStyle;
  if (gridStyle) styleIds.grid = gridStyle;
  if (Object.keys(styleIds).length) out.styleIds = styleIds;
  return out;
}

// ───────────────────────── prototype

const TRIGGERS = { ON_CLICK: 'click', AFTER_TIMEOUT: 'afterDelay', MOUSE_IN: 'mouseEnter', MOUSE_OUT: 'mouseLeave', ON_HOVER: 'hover', MOUSE_DOWN: 'mouseDown', MOUSE_UP: 'mouseUp', ON_PRESS: 'press', DRAG: 'drag', ON_KEY_DOWN: 'keyDown' };
const EASING = { IN_CUBIC: 'easeIn', OUT_CUBIC: 'easeOut', INOUT_CUBIC: 'easeInOut', LINEAR: 'linear', IN_BACK_CUBIC: 'easeInBack', OUT_BACK_CUBIC: 'easeOutBack', INOUT_BACK_CUBIC: 'easeInOutBack', GENTLE_SPRING: 'gentle', SPRING_PRESET_ONE: 'gentle', SPRING_PRESET_TWO: 'quick', SPRING_PRESET_THREE: 'bouncy', CUSTOM_SPRING: 'slow' };

function transitionOf(a) {
  const t = String(a.transitionType ?? 'INSTANT_TRANSITION');
  const m = /^(SLIDE_FROM|PUSH_FROM|MOVE_FROM|SLIDE_OUT_TO|MOVE_OUT_TO)_(LEFT|RIGHT|TOP|BOTTOM)$/.exec(t);
  let type = 'instant';
  let direction = 'left';
  if (a.transitionShouldSmartAnimate || t === 'SMART_ANIMATE' || t === 'MAGIC_MOVE') type = 'smartAnimate';
  else if (t === 'DISSOLVE' || t === 'FADE') type = 'dissolve';
  else if (m) {
    type = { SLIDE_FROM: 'slideIn', PUSH_FROM: 'push', MOVE_FROM: 'moveIn', SLIDE_OUT_TO: 'slideOut', MOVE_OUT_TO: 'moveOut' }[m[1]];
    // "from the right" moves towards the left.
    const from = lower(m[2]);
    direction = m[1].includes('OUT') ? from : { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[from];
  }
  return { type, direction, easing: EASING[a.easingType] ?? 'easeOut', duration: Math.round(num(a.transitionDuration, 0.3) * 1000) };
}

function convertInteractions(list, ctx) {
  const out = [];
  for (const it of list ?? []) {
    if (it.isDeleted) continue;
    const trigger = TRIGGERS[it.event?.interactionType];
    if (!trigger) continue;
    const actions = [];
    for (const a of it.actions ?? []) {
      const transition = transitionOf(a);
      const dest = a.transitionNodeID && gid(a.transitionNodeID) !== '4294967295:4294967295' ? ctx.idFor(gid(a.transitionNodeID)) : null;
      if (a.connectionType === 'BACK') actions.push({ type: 'back', transition });
      else if (a.connectionType === 'CLOSE') actions.push({ type: 'closeOverlay', transition });
      else if (a.connectionType === 'URL') actions.push({ type: 'openUrl', url: a.connectionURL ?? '', newTab: a.openUrlInNewTab !== false, transition });
      else if (a.connectionType === 'INTERNAL_NODE' && dest) {
        const type = { NAVIGATE: 'navigate', OVERLAY: 'openOverlay', SWAP: 'swapOverlay', SWAP_STATE: 'changeTo', SCROLL_TO: 'scrollTo' }[a.navigationType ?? 'NAVIGATE'] ?? 'navigate';
        actions.push({ type, destinationId: dest, transition, resetScroll: a.transitionResetScrollPosition !== false });
      }
    }
    if (!actions.length) continue;
    out.push({ id: `i${gid(it.id) || out.length}`, trigger: { type: trigger, delay: Math.round(num(it.event?.transitionTimeout, 0.8) * 1000), key: '' }, actions });
  }
  return out;
}

// ───────────────────────── the document

/**
 * A document from the bytes of a .fig file.
 * Options: name (the document name), onProgress(fraction).
 * Returns { doc, warnings: string[], stats }.
 */
export async function importDesignFile(input, { name = 'Imported design', onProgress = null } = {}) {
  const archive = await readDesignArchive(input);
  const nodeChanges = (archive.message?.nodeChanges ?? []).filter((n) => n.phase !== 'REMOVED' && n.guid);
  const blobs = archive.message?.blobs ?? [];
  const byId = new Map();
  const children = new Map();
  for (const nc of nodeChanges) byId.set(gid(nc.guid), nc);
  for (const nc of nodeChanges) {
    const parent = gid(nc.parentIndex?.guid);
    if (!parent || parent === gid(nc.guid)) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(nc);
  }
  for (const list of children.values()) list.sort((a, b) => (a.parentIndex.position < b.parentIndex.position ? -1 : a.parentIndex.position > b.parentIndex.position ? 1 : 0));

  const warnings = [];
  const doc = createDocument(name);
  doc.pages = [];
  const imageWants = new Map();
  const overrideKeys = new Map();
  for (const nc of nodeChanges) if (nc.overrideKey) overrideKeys.set(gid(nc.overrideKey), gid(nc.guid));
  const ctx = {
    wantImage: (hash, width, height) => { if (!imageWants.has(hash)) imageWants.set(hash, { width, height }); },
    variableIds: new Map(),
    styleIds: new Map(),
    idFor: (key) => (byId.has(key) ? `n${key}` : null),
  };

  // Variables: collections (with modes) and their variables, aliases kept.
  for (const nc of nodeChanges) {
    if (nc.type === 'VARIABLE') ctx.variableIds.set(gid(nc.guid), `v${gid(nc.guid)}`);
  }
  const modeIds = new Map();
  for (const nc of nodeChanges) {
    if (nc.type !== 'VARIABLE_SET') continue;
    const modes = (nc.variableSetModes ?? []).map((m) => { const id = `m${gid(m.id)}`; modeIds.set(gid(m.id), id); return { id, name: m.name || 'Mode' }; });
    if (!modes.length) modes.push({ id: `m${gid(nc.guid)}`, name: 'Mode 1' });
    doc.variables.collections.push({ id: `c${gid(nc.guid)}`, name: nc.name || 'Collection', modes, defaultModeId: modes[0].id });
  }
  const TYPES = { COLOR: 'color', FLOAT: 'number', STRING: 'string', BOOLEAN: 'boolean' };
  const valueOf = (data, type) => {
    const v = data?.value ?? {};
    if (v.alias?.guid && ctx.variableIds.has(gid(v.alias.guid))) return { alias: ctx.variableIds.get(gid(v.alias.guid)) };
    if (type === 'color') return hexOf(v.colorValue, num(v.colorValue?.a, 1) < 1);
    if (type === 'number') return num(v.floatValue);
    if (type === 'string') return String(v.textValue ?? '');
    return Boolean(v.boolValue);
  };
  for (const nc of nodeChanges) {
    if (nc.type !== 'VARIABLE') continue;
    const type = TYPES[nc.variableResolvedType] ?? null;
    const collectionId = `c${gid(nc.variableSetID?.guid)}`;
    const collection = doc.variables.collections.find((c) => c.id === collectionId);
    if (!type || !collection) continue;
    const values = {};
    for (const entry of nc.variableDataValues?.entries ?? []) {
      const mode = modeIds.get(gid(entry.modeID));
      if (mode) values[mode] = valueOf(entry.variableData, type);
    }
    for (const m of collection.modes) if (!(m.id in values)) values[m.id] = type === 'color' ? '#000000' : type === 'number' ? 0 : type === 'string' ? '' : true;
    const id = `v${gid(nc.guid)}`;
    doc.variables.vars[id] = { id, name: nc.name || 'Variable', collectionId, type, description: nc.variableDescription ?? '', values };
  }

  // Shared styles: nodes that carry a style type.
  const styleNodes = new Set();
  for (const nc of nodeChanges) {
    if (!nc.styleType || nc.styleType === 'NONE') continue;
    const key = gid(nc.guid);
    styleNodes.add(key);
    const id = `s${key}`;
    ctx.styleIds.set(key, id);
  }
  for (const nc of nodeChanges) {
    const key = gid(nc.guid);
    if (!styleNodes.has(key)) continue;
    const type = { FILL: 'paint', STROKE: 'paint', TEXT: 'text', EFFECT: 'effect', GRID: 'grid', EXPORT: null }[nc.styleType];
    if (!type) continue;
    let value;
    if (type === 'paint') value = paints(nc.fillPaints, ctx);
    else if (type === 'effect') value = convertEffects(nc.effects);
    else if (type === 'grid') value = convertGrids(nc.layoutGrids);
    else { const f = textFields(nc, ctx); delete f.fills; value = { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: { unit: 'auto', value: 0 }, letterSpacing: { unit: 'px', value: 0 }, paragraphSpacing: 0, textCase: 'original', textDecoration: 'none', ...f }; }
    doc.styles[`s${key}`] = { id: `s${key}`, type, name: nc.name || type, description: nc.styleDescription ?? '', value };
  }

  // Component property definitions (on components and component sets).
  const propDefsOf = (nc) => {
    const defs = {};
    for (const d of nc.componentPropDefs ?? []) {
      if (d.isDeleted) continue;
      const id = `P${gid(d.id)}`;
      if (d.type === 'BOOL') defs[id] = { name: d.name || 'Property', type: 'boolean', default: d.initialValue?.boolValue !== false };
      else if (d.type === 'TEXT') defs[id] = { name: d.name || 'Property', type: 'text', default: d.initialValue?.textValue?.characters ?? '' };
      else if (d.type === 'INSTANCE_SWAP') defs[id] = { name: d.name || 'Property', type: 'instanceSwap', default: d.initialValue?.guidValue ? ctx.idFor(gid(d.initialValue.guidValue)) : null };
    }
    return defs;
  };
  const propValuesOf = (list) => {
    const out = {};
    for (const a of list ?? []) {
      const id = `P${gid(a.defID)}`;
      const v = a.value ?? {};
      if (v.textValue) out[id] = v.textValue.characters ?? '';
      else if (v.guidValue) out[id] = ctx.idFor(gid(v.guidValue));
      else if (v.boolValue !== undefined) out[id] = Boolean(v.boolValue);
    }
    return out;
  };
  const FIELD = { VISIBLE: 'visible', TEXT_DATA: 'characters', OVERRIDDEN_SYMBOL_ID: 'mainId' };

  const usedSymbols = new Set();
  for (const nc of nodeChanges) {
    if (nc.symbolData?.symbolID) usedSymbols.add(gid(nc.symbolData.symbolID));
    for (const o of nc.symbolData?.symbolOverrides ?? []) if (o.overriddenSymbolID) usedSymbols.add(gid(o.overriddenSymbolID));
  }

  let converted = 0;
  const total = nodeChanges.length || 1;
  const convert = (nc, parentType, parentLayout) => {
    const key = gid(nc.guid);
    if (SKIP.has(nc.type) || styleNodes.has(key)) return null;
    let type = TYPE_MAP[nc.type];
    if (!type) { warnings.push(`Skipped a ${nc.type} layer`); return null; }
    if (type === 'FRAME' && nc.isStateGroup) type = 'COMPONENT_SET';
    else if (type === 'FRAME' && nc.resizeToFit && (!nc.stackMode || nc.stackMode === 'NONE') && nc.type === 'FRAME') type = 'GROUP';
    const kids = children.get(key) ?? [];
    const fields = fieldsOf(nc, ctx, type);
    const width = fields.width ?? 0;
    const height = fields.height ?? 0;
    const node = createNode(type, { name: fields.name ?? type });
    node.id = `n${key}`;
    // Start from the source's defaults rather than ours: no fills unless the file has them.
    if (nc.fillPaints === undefined && !['TEXT'].includes(type)) node.fills = [];
    if (nc.strokePaints === undefined) node.strokes = [];
    if (type === 'COMPONENT_SET' && nc.strokePaints === undefined) { node.strokes = []; node.strokeDashes = []; }
    Object.assign(node, fields);
    const place = placement(nc.transform, width, height);
    Object.assign(node, place);
    if (!place.flipX) delete node.flipX;
    if (type === 'LINE') { node.height = 0; node.y = round(place.y + height / 2, 1000); }
    if (nc.type === 'ELLIPSE' && nc.arcData) {
      const start = (num(nc.arcData.startingAngle) * 180) / Math.PI;
      const end = (num(nc.arcData.endingAngle, Math.PI * 2) * 180) / Math.PI;
      node.arc = { start: round(start, 100), sweep: round(Math.min(360, Math.max(0, end - start)) || 360, 100), inner: round(num(nc.arcData.innerRadius), 1000) };
    }
    if (type === 'POLYGON' || type === 'STAR') node.pointCount = Math.max(3, num(nc.count, type === 'STAR' ? 5 : 3));
    if (type === 'STAR' && nc.starInnerScale !== undefined) node.innerRadius = round(num(nc.starInnerScale, 0.38));
    if (type === 'BOOLEAN') node.booleanOperation = BOOLEANS[nc.booleanOperation] ?? 'union';
    if (type === 'VECTOR') {
      let d = '';
      let evenOdd = false;
      const network = nc.vectorData?.vectorNetworkBlob !== undefined ? blobs[nc.vectorData.vectorNetworkBlob]?.bytes : null;
      if (network) {
        const ns = nc.vectorData.normalizedSize ?? { x: width, y: height };
        const r = networkToD(network, ns.x ? width / ns.x : 1, ns.y ? height / ns.y : 1);
        d = r.d; evenOdd = r.evenOdd;
      }
      if (!d) {
        const geometry = nc.fillGeometry?.length ? nc.fillGeometry : nc.strokeGeometry ?? [];
        d = geometry.map((g) => commandsToD(blobs[g.commandsBlob]?.bytes)).join('');
        if (nc.fillGeometry?.[0]?.windingRule === 'ODD') evenOdd = true;
        if (!nc.fillGeometry?.length && nc.strokeGeometry?.length) { node.fills = node.strokes.length ? node.strokes : node.fills; node.strokes = []; }
      }
      node.path = d ? parsePathD(d) : { subpaths: [] };
      node.windingRule = evenOdd ? 'evenodd' : 'nonzero';
      if (nc.strokeCap === undefined) node.strokeCap = 'none';
      if (nc.strokeJoin === undefined) node.strokeJoin = 'miter';
    }
    if (type === 'TEXT' && (nc.type === 'TEXT_PATH' || nc.textAutoResize === undefined)) node.textAutoResize = 'none';
    if (['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION'].includes(type) && nc.frameMaskDisabled === undefined) node.clipsContent = type !== 'SECTION';
    if (nc.prototypeInteractions?.length) node.interactions = convertInteractions(nc.prototypeInteractions, ctx);
    if (type === 'COMPONENT' || type === 'COMPONENT_SET') node.propertyDefs = propDefsOf(nc);
    if (nc.componentPropRefs?.length) {
      node.propRefs = {};
      for (const r of nc.componentPropRefs) if (!r.isDeleted && FIELD[r.componentPropNodeField]) node.propRefs[FIELD[r.componentPropNodeField]] = `P${gid(r.defID)}`;
    }
    if (type === 'INSTANCE') {
      node.mainId = nc.symbolData?.symbolID ? ctx.idFor(gid(nc.symbolData.symbolID)) : null;
      node.propValues = propValuesOf(nc.componentPropAssignments);
      node.overrides = {};
      for (const o of nc.symbolData?.symbolOverrides ?? []) {
        const path = (o.guidPath?.guids ?? []).map((g) => `n${overrideKeys.get(gid(g)) ?? gid(g)}`).join('/');
        if (!path) continue;
        const patch = fieldsOf(o, ctx, byId.get(path.split('/').at(-1).slice(1))?.type === 'TEXT' ? 'TEXT' : 'X');
        for (const k of ['width', 'height', 'constraints', 'locked', 'description']) delete patch[k];
        if (!o.textData) for (const k of ['characters', 'textAutoResize', 'spans', 'listStyle']) delete patch[k];
        if (o.overriddenSymbolID) patch.mainId = ctx.idFor(gid(o.overriddenSymbolID));
        if (o.componentPropAssignments?.length) patch.propValues = propValuesOf(o.componentPropAssignments);
        if (Object.keys(patch).length) node.overrides[path] = { ...(node.overrides[path] ?? {}), ...patch };
      }
      if (!Object.keys(node.overrides).length) node.overrides = {};
      delete node.children;
    }
    // Sizing inside an auto-layout parent.
    if (parentLayout === 'horizontal' || parentLayout === 'vertical') {
      const grow = num(nc.stackChildPrimaryGrow) > 0;
      const stretch = nc.stackChildAlignSelf === 'STRETCH';
      const [primary, counter] = parentLayout === 'horizontal' ? ['layoutSizingH', 'layoutSizingV'] : ['layoutSizingV', 'layoutSizingH'];
      if (grow) node[primary] = 'fill';
      if (stretch) node[counter] = 'fill';
    }
    // This frame's own hug sizing.
    if (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical') {
      const hugPrimary = nc.stackPrimarySizing && nc.stackPrimarySizing !== 'FIXED';
      const hugCounter = nc.stackCounterSizing && nc.stackCounterSizing !== 'FIXED';
      const [primary, counter] = node.layoutMode === 'horizontal' ? ['layoutSizingH', 'layoutSizingV'] : ['layoutSizingV', 'layoutSizingH'];
      if (hugPrimary && !node[primary]) node[primary] = 'hug';
      if (hugCounter && !node[counter]) node[counter] = 'hug';
    }
    if (Array.isArray(node.children)) {
      node.children = [];
      for (const kid of kids) {
        const c = convert(kid, type, node.layoutMode);
        if (c) node.children.push(c);
      }
    }
    converted += 1;
    if (onProgress && converted % 2000 === 0) onProgress(Math.min(0.95, converted / total));
    return node;
  };

  const documentNode = nodeChanges.find((n) => n.type === 'DOCUMENT');
  const canvases = (children.get(gid(documentNode?.guid)) ?? nodeChanges.filter((n) => n.type === 'CANVAS')).filter((n) => n.type === 'CANVAS');
  const symbolCanvas = (key) => { let at = byId.get(key); while (at && at.type !== 'CANVAS') at = byId.get(gid(at.parentIndex?.guid)); return at ? gid(at.guid) : null; };
  const neededInternal = new Set([...usedSymbols].map(symbolCanvas).filter(Boolean));
  for (const canvas of canvases) {
    const key = gid(canvas.guid);
    if (canvas.internalOnly && !neededInternal.has(key)) continue;
    const page = createPage(canvas.internalOnly ? `${canvas.name || 'Components'} (internal)` : canvas.name || `Page ${doc.pages.length + 1}`);
    page.id = `p${key}`;
    const bg = canvas.backgroundPaints?.find((p) => p.visible !== false && p.type === 'SOLID')?.color ?? canvas.backgroundColor;
    if (bg) page.background = hexOf(bg);
    for (const kid of children.get(key) ?? []) {
      const c = convert(kid, 'PAGE', 'none');
      if (c) page.children.push(c);
      if (kid.prototypeStartingPoint?.name !== undefined && c) page.flows.push({ id: `f${gid(kid.guid)}`, name: kid.prototypeStartingPoint.name || `Flow ${page.flows.length + 1}`, startId: c.id, description: kid.prototypeStartingPoint.description ?? '' });
    }
    if (canvas.prototypeDevice?.presetIdentifier) page.prototype = { ...page.prototype, device: 'none' };
    doc.pages.push(page);
  }
  // Pages holding only components that other pages use go last.
  const internal = new Set(canvases.filter((c) => c.internalOnly).map((c) => `p${gid(c.guid)}`));
  doc.pages.sort((a, b) => Number(internal.has(a.id)) - Number(internal.has(b.id)));
  if (!doc.pages.length) doc.pages.push(createPage('Page 1'));

  // Pictures named by hash, read from the archive.
  for (const [hash, size] of imageWants) {
    try {
      const bytes = await archive.image(hash);
      if (!bytes) { warnings.push(`A picture is missing (${hash.slice(0, 8)})`); continue; }
      const info = imageInfo(bytes);
      doc.images[`img${hash}`] = { src: `data:${info.mime};base64,${bytesToBase64(bytes)}`, width: info.width || size.width || 100, height: info.height || size.height || 100 };
    } catch (err) {
      warnings.push(`A picture could not be read: ${err?.message ?? err}`);
    }
  }
  fitAllGroups(doc);
  doc.meta = { ...doc.meta, importedFrom: 'fig', importedAt: new Date().toISOString(), sourceVersion: archive.version, sourceKind: archive.kind };
  if (archive.meta?.file_name && name === 'Imported design') doc.name = archive.meta.file_name;
  onProgress?.(1);
  return { doc, warnings: [...new Set(warnings)], stats: { layers: converted, pages: doc.pages.length, images: Object.keys(doc.images).length, styles: Object.keys(doc.styles).length, variables: Object.keys(doc.variables.vars).length } };
}

// ───────────────────────── pictures

/** The type and pixel size of PNG, JPEG, GIF, WebP and BMP bytes. */
export function imageInfo(b) {
  const out = { mime: 'application/octet-stream', width: 0, height: 0 };
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50) {
    out.mime = 'image/png';
    out.width = (b[16] << 24 | b[17] << 16 | b[18] << 8 | b[19]) >>> 0;
    out.height = (b[20] << 24 | b[21] << 16 | b[22] << 8 | b[23]) >>> 0;
  } else if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    out.mime = 'image/jpeg';
    let at = 2;
    while (at + 9 < b.length) {
      if (b[at] !== 0xff) { at++; continue; }
      const marker = b[at + 1];
      const len = (b[at + 2] << 8) | b[at + 3];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        out.height = (b[at + 5] << 8) | b[at + 6];
        out.width = (b[at + 7] << 8) | b[at + 8];
        break;
      }
      at += 2 + len;
    }
  } else if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    out.mime = 'image/gif';
    out.width = b[6] | (b[7] << 8);
    out.height = b[8] | (b[9] << 8);
  } else if (b.length > 30 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) {
    out.mime = 'image/webp';
    const kind = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (kind === 'VP8X') { out.width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16)); out.height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16)); }
    else if (kind === 'VP8 ') { out.width = (b[26] | (b[27] << 8)) & 0x3fff; out.height = (b[28] | (b[29] << 8)) & 0x3fff; }
    else if (kind === 'VP8L') { const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); out.width = (bits & 0x3fff) + 1; out.height = ((bits >> 14) & 0x3fff) + 1; }
  } else if (b.length > 26 && b[0] === 0x42 && b[1] === 0x4d) {
    out.mime = 'image/bmp';
    out.width = b[18] | (b[19] << 8) | (b[20] << 16) | (b[21] << 24);
    out.height = Math.abs(b[22] | (b[23] << 8) | (b[24] << 16) | (b[25] << 24));
  }
  return out;
}
