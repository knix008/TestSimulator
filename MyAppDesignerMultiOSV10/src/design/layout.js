// Auto layout (frames that stack their children in a row or a column, with gaps, padding, alignment,
// wrapping, hug / fill / fixed sizing, min / max sizes and absolutely positioned children),
// constraints (how children follow when a frame is resized) and resizing / scaling a layer.
import { childrenOf } from './model.js';
import { scalePath } from './geometry.js';
import { estimateMeasure, textSize } from './text.js';

export const LAYOUT_MODES = ['none', 'horizontal', 'vertical'];
export const PRIMARY_ALIGN = ['min', 'center', 'max', 'spaceBetween'];
export const COUNTER_ALIGN = ['min', 'center', 'max', 'baseline'];
export const SIZING = ['fixed', 'hug', 'fill'];

export const hasAutoLayout = (node) => Boolean(node) && (node.layoutMode === 'horizontal' || node.layoutMode === 'vertical');
const inFlow = (c) => c.visible !== false && c.layoutPositioning !== 'absolute';
const clampSize = (node, axis, v) => {
  const lo = axis === 'w' ? node.minWidth : node.minHeight;
  const hi = axis === 'w' ? node.maxWidth : node.maxHeight;
  let out = v;
  if (Number.isFinite(lo) && lo > 0) out = Math.max(lo, out);
  if (Number.isFinite(hi) && hi > 0) out = Math.min(hi, out);
  return Math.max(0, out);
};

/** How a child is sized on an axis inside an auto-layout parent: 'fixed' | 'hug' | 'fill'. */
export function sizingOf(node, axis) {
  const key = axis === 'w' ? 'layoutSizingH' : 'layoutSizingV';
  if (node[key]) return node[key];
  if (node.type === 'TEXT') return axis === 'w' ? (node.textAutoResize === 'width' ? 'hug' : 'fixed') : (node.textAutoResize === 'width' || node.textAutoResize === 'height' ? 'hug' : 'fixed');
  return 'fixed';
}

/** A text layer's box follows its auto-resize mode. */
export function fitText(node, measure = estimateMeasure) {
  if (node.type !== 'TEXT') return node;
  if (node.textAutoResize === 'width' || node.textAutoResize === 'height') {
    const size = textSize(node, measure);
    if (node.textAutoResize === 'width') node.width = Math.max(1, size.width);
    node.height = Math.max(1, size.height);
  }
  return node;
}

/**
 * Lays out one auto-layout frame (its children first, so "hug" knows their sizes). Positions and
 * sizes are written into the layers. Returns the frame.
 */
export function layoutFrame(frame, measure = estimateMeasure) {
  // Inner frames first: their hug sizes feed this one.
  for (const child of childrenOf(frame)) {
    if (child.type === 'TEXT') {
      const w = sizingOf(child, 'w');
      if (w === 'hug') child.textAutoResize = 'width';
      else if (w === 'fill' && child.textAutoResize === 'width') child.textAutoResize = 'height';
      fitText(child, measure);
    } else if (hasAutoLayout(child)) layoutFrame(child, measure);
  }
  if (!hasAutoLayout(frame)) return frame;
  const horizontal = frame.layoutMode === 'horizontal';
  const P = horizontal ? 'w' : 'h';
  const C = horizontal ? 'h' : 'w';
  const pos = { w: 'x', h: 'y' };
  const size = { w: 'width', h: 'height' };
  const pad = { t: 0, r: 0, b: 0, l: 0, ...(frame.padding ?? {}) };
  const padStart = { w: pad.l, h: pad.t };
  const padEnd = { w: pad.r, h: pad.b };
  const kids = childrenOf(frame).filter(inFlow);
  const ordered = frame.itemReverse ? [...kids].reverse() : kids;
  const gap = Number(frame.itemSpacing) || 0;
  const strokeInset = frame.strokesIncludedInLayout ? (frame.strokeWeight ?? 0) * (frame.strokes?.length ? 1 : 0) : 0;
  const sizing = (axis) => (axis === 'w' ? frame.layoutSizingH : frame.layoutSizingV) ?? 'fixed';
  // Hugging the counter axis must not take fill children into account (they follow the frame).
  const innerCounter = (frameCounter) => frameCounter - padStart[C] - padEnd[C] - strokeInset * 2;
  const wrap = Boolean(frame.layoutWrap) && horizontal && sizing('w') !== 'hug';

  // Rows (one, unless wrapping).
  const rows = [];
  if (wrap) {
    const avail = frame.width - pad.l - pad.r - strokeInset * 2;
    let row = [];
    let used = 0;
    for (const c of ordered) {
      const w = sizingOf(c, 'w') === 'fill' ? 0 : c.width;
      if (row.length && used + gap + w > avail + 0.01) { rows.push(row); row = []; used = 0; }
      used += (row.length ? gap : 0) + w;
      row.push(c);
    }
    if (row.length) rows.push(row);
  } else rows.push(ordered);

  const counterGap = Number(frame.counterAxisSpacing) || 0;
  // The frame's own hug size.
  if (sizing(P) === 'hug') {
    const total = Math.max(0, ...rows.map((row) => row.reduce((s, c) => s + (sizingOf(c, P) === 'fill' ? 0 : c[size[P]]), 0) + gap * Math.max(0, row.length - 1)));
    frame[size[P]] = clampSize(frame, P, total + padStart[P] + padEnd[P] + strokeInset * 2);
  }
  const rowCounter = (row) => Math.max(0, ...row.filter((c) => sizingOf(c, C) !== 'fill').map((c) => c[size[C]]));
  if (sizing(C) === 'hug') {
    const total = rows.reduce((s, row) => s + rowCounter(row), 0) + counterGap * Math.max(0, rows.length - 1);
    frame[size[C]] = clampSize(frame, C, total + padStart[C] + padEnd[C] + strokeInset * 2);
  }

  const innerP = frame[size[P]] - padStart[P] - padEnd[P] - strokeInset * 2;
  const innerC = innerCounter(frame[size[C]]);
  let cursorC = padStart[C] + strokeInset;
  const rowsCounter = rows.map((row) => (rows.length === 1 ? innerC : rowCounter(row)));
  // With several rows, the rows as a block align on the counter axis like single children do.
  if (rows.length > 1) {
    const block = rowsCounter.reduce((s, v) => s + v, 0) + counterGap * (rows.length - 1);
    if (frame.counterAxisAlign === 'center') cursorC += (innerC - block) / 2;
    else if (frame.counterAxisAlign === 'max') cursorC += innerC - block;
  }
  rows.forEach((row, rowIndex) => {
    const fills = row.filter((c) => sizingOf(c, P) === 'fill');
    const fixedTotal = row.filter((c) => sizingOf(c, P) !== 'fill').reduce((s, c) => s + c[size[P]], 0);
    const autoGap = frame.primaryAxisAlign === 'spaceBetween';
    const gaps = Math.max(0, row.length - 1);
    let free = innerP - fixedTotal - (autoGap ? 0 : gap * gaps);
    if (fills.length) {
      const each = Math.max(0, free / fills.length);
      for (const c of fills) c[size[P]] = clampSize(c, P, each);
      free = innerP - row.reduce((s, c) => s + c[size[P]], 0) - (autoGap ? 0 : gap * gaps);
    }
    const lineCounter = rowsCounter[rowIndex];
    let cursor = padStart[P] + strokeInset;
    let step = gap;
    if (autoGap && !fills.length) step = gaps ? Math.max(0, free / gaps) : 0;
    else if (!fills.length) {
      if (frame.primaryAxisAlign === 'center') cursor += free / 2;
      else if (frame.primaryAxisAlign === 'max') cursor += free;
      else if (autoGap && gaps === 0) cursor += free / 2;
    }
    if (autoGap && row.length === 1) cursor = padStart[P] + strokeInset + (fills.length ? 0 : free / 2);
    for (const c of row) {
      // Counter axis: stretch (fill) or align.
      if (sizingOf(c, C) === 'fill') c[size[C]] = clampSize(c, C, lineCounter);
      c[pos[P]] = round(cursor);
      const align = c.layoutAlignSelf ?? frame.counterAxisAlign ?? 'min';
      const offset = align === 'center' ? (lineCounter - c[size[C]]) / 2 : align === 'max' ? lineCounter - c[size[C]] : 0;
      c[pos[C]] = round(cursorC + offset);
      cursor += c[size[P]] + step;
    }
    cursorC += lineCounter + counterGap;
  });
  // Children whose size changed (fill) lay out their own children again.
  for (const child of kids) {
    if (child.type === 'TEXT') fitTextKeepWidth(child, measure);
    else if (hasAutoLayout(child)) layoutFrame(child, measure);
  }
  return frame;
}

/** A filled text keeps its new width and grows in height. */
function fitTextKeepWidth(node, measure) {
  if (node.textAutoResize === 'height') node.height = Math.max(1, textSize(node, measure).height);
}

const round = (v) => Math.round(v * 100) / 100;

/** Lays out every auto-layout frame and auto-sized text of a tree (document, page or layer), innermost first. */
export function layoutAll(root, measure = estimateMeasure) {
  const visit = (n) => {
    if (hasAutoLayout(n)) { layoutFrame(n, measure); return; }
    if (n.type === 'TEXT') fitText(n, measure);
    for (const c of childrenOf(n)) visit(c);
  };
  if (root?.pages) for (const page of root.pages) for (const n of page.children) visit(n);
  else if (root?.flows !== undefined) for (const n of root.children) visit(n);
  else if (root) visit(root);
  return root;
}

// ───────────────────────── constraints

/** Moves / sizes a child after its (non auto-layout) parent went from old to new size. */
export function applyConstraint(child, oldW, oldH, newW, newH, measure = estimateMeasure) {
  const c = child.constraints ?? { h: 'left', v: 'top' };
  const dw = newW - oldW;
  const dh = newH - oldH;
  const sx = oldW ? newW / oldW : 1;
  const sy = oldH ? newH / oldH : 1;
  let { x, y, width, height } = child;
  switch (c.h) {
    case 'right': x += dw; break;
    case 'leftRight': width = Math.max(0, width + dw); break;
    case 'center': x += dw / 2; break;
    case 'scale': x *= sx; width *= sx; break;
    default: break;
  }
  switch (c.v) {
    case 'bottom': y += dh; break;
    case 'topBottom': height = Math.max(0, height + dh); break;
    case 'center': y += dh / 2; break;
    case 'scale': y *= sy; height *= sy; break;
    default: break;
  }
  child.x = round(x);
  child.y = round(y);
  if (width !== child.width || height !== child.height) resizeNode(child, width, height, { measure });
}

/**
 * Gives a layer a new size: vectors scale their path, groups scale their children, frames move their
 * children by constraints, auto-layout frames lay out again, text keeps its font and reflows.
 * With `scaleContent` (the scale tool) strokes, corner radii, effects and font sizes scale too.
 */
export function resizeNode(node, width, height, { scaleContent = false, measure = estimateMeasure } = {}) {
  const oldW = node.width ?? 0;
  const oldH = node.height ?? 0;
  width = Math.max(node.type === 'LINE' || node.type === 'ARROW' ? 0 : 0.01, width);
  height = Math.max(node.type === 'LINE' || node.type === 'ARROW' ? 0 : 0.01, height);
  const sx = oldW ? width / oldW : 1;
  const sy = oldH ? height / oldH : 1;
  node.width = round(width);
  node.height = round(height);
  if (scaleContent) scaleStyle(node, Math.sqrt(Math.abs(sx * sy)) || 1);
  if (node.type === 'VECTOR' && node.path) node.path = scalePath(node.path, sx, sy);
  if (node.type === 'GROUP' || node.type === 'BOOLEAN') {
    for (const c of childrenOf(node)) {
      c.x = round(c.x * sx);
      c.y = round(c.y * sy);
      resizeNode(c, c.width * sx, c.height * sy, { scaleContent, measure });
    }
  } else if (childrenOf(node).length && !hasAutoLayout(node)) {
    for (const c of childrenOf(node)) {
      if (scaleContent) { c.x = round(c.x * sx); c.y = round(c.y * sy); resizeNode(c, c.width * sx, c.height * sy, { scaleContent, measure }); } else applyConstraint(c, oldW, oldH, width, height, measure);
    }
  } else if (hasAutoLayout(node)) {
    if (scaleContent) for (const c of childrenOf(node)) resizeNode(c, c.width * sx, c.height * sy, { scaleContent, measure });
    layoutFrame(node, measure);
  }
  if (node.type === 'TEXT' && !scaleContent && node.textAutoResize === 'height') node.height = Math.max(1, textSize(node, measure).height);
  return node;
}

function scaleStyle(node, k) {
  node.strokeWeight = round((node.strokeWeight ?? 1) * k);
  if (node.cornerRadius) node.cornerRadius = round(node.cornerRadius * k);
  if (Array.isArray(node.cornerRadii)) node.cornerRadii = node.cornerRadii.map((r) => round(r * k));
  for (const e of node.effects ?? []) { e.blur = round((e.blur ?? 0) * k); e.x = round((e.x ?? 0) * k); e.y = round((e.y ?? 0) * k); e.spread = round((e.spread ?? 0) * k); }
  if (node.type === 'TEXT') {
    node.fontSize = round((node.fontSize ?? 16) * k);
    if (node.lineHeight?.unit === 'px') node.lineHeight = { ...node.lineHeight, value: round(node.lineHeight.value * k) };
    if (node.letterSpacing?.unit === 'px') node.letterSpacing = { ...node.letterSpacing, value: round(node.letterSpacing.value * k) };
    for (const s of node.spans ?? []) if (s.fontSize) s.fontSize = round(s.fontSize * k);
  }
  if (hasAutoLayout(node)) {
    node.itemSpacing = round((node.itemSpacing ?? 0) * k);
    node.padding = Object.fromEntries(Object.entries(node.padding ?? {}).map(([key, v]) => [key, round(v * k)]));
  }
}

/** Turns auto layout on for a frame: children are sorted by their position on the chosen axis and laid out. */
export function addAutoLayout(frame, direction = null, measure = estimateMeasure) {
  const kids = childrenOf(frame);
  if (!direction) {
    // The axis the children spread along most.
    const xs = kids.map((c) => c.x); const ys = kids.map((c) => c.y);
    const spread = (v) => (v.length ? Math.max(...v) - Math.min(...v) : 0);
    direction = spread(xs) >= spread(ys) ? 'horizontal' : 'vertical';
  }
  const key = direction === 'horizontal' ? 'x' : 'y';
  frame.children = [...kids].sort((a, b) => a[key] - b[key]);
  // Gap: the average space between the sorted children, padding: the space around them.
  if (kids.length > 1) {
    const sizeKey = direction === 'horizontal' ? 'width' : 'height';
    const sorted = frame.children;
    let total = 0;
    for (let i = 1; i < sorted.length; i++) total += sorted[i][key] - (sorted[i - 1][key] + sorted[i - 1][sizeKey]);
    frame.itemSpacing = Math.max(0, Math.round(total / (sorted.length - 1)));
  }
  if (kids.length) {
    const minX = Math.min(...kids.map((c) => c.x)); const minY = Math.min(...kids.map((c) => c.y));
    const maxX = Math.max(...kids.map((c) => c.x + c.width)); const maxY = Math.max(...kids.map((c) => c.y + c.height));
    frame.padding = { t: Math.max(0, Math.round(minY)), l: Math.max(0, Math.round(minX)), r: Math.max(0, Math.round(frame.width - maxX)), b: Math.max(0, Math.round(frame.height - maxY)) };
  }
  frame.layoutMode = direction;
  frame.layoutSizingH = frame.layoutSizingH ?? 'hug';
  frame.layoutSizingV = frame.layoutSizingV ?? 'hug';
  layoutFrame(frame, measure);
  return frame;
}
