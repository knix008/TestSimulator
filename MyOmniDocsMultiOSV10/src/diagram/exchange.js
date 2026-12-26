// Diagrams and the other editors: shapes of slides and sheets, tables, pictures and text become shapes of
// a diagram, and a diagram becomes shapes of a slide or a sheet. Lengths: a diagram counts in px (96 a
// inch), slides and sheets in points.
import { addShape, contentBounds, createConnector, createShape, findShape, groupShapes, isConnector, isGroup, layerState } from './core/diagram.js';
import { resolveConnectorStyle, resolveShapeStyle, dashArray, mix, readableOn } from './core/designs.js';
import { masterById, shapeParams, SIDES } from './core/stencils.js';
import { parsePath, segmentsToPath, mapPath, pathBounds } from './core/path.js';
import { routePage } from './core/routing.js';
import { expandFields, pageNumbers, arrowLength } from './core/svg.js';
import { shapePath } from '../slide/render.js';
import { chartSvg } from '../office/chart.js';

const PT = 0.75; // points a pixel
const r2 = (v) => Math.round(v * 100) / 100;
const hex = (c) => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? c : null);

// ───────────────────────── a diagram as shapes of a slide or a sheet

const HEADS = { arrow: 'triangle', open: 'arrow', stealth: 'stealth', triangleOpen: 'triangle', diamond: 'diamond', diamondOpen: 'diamond', circle: 'oval', circleOpen: 'oval', bar: 'none', one: 'none', many: 'arrow', oneMany: 'arrow', zeroMany: 'arrow', zeroOne: 'oval', oneOnly: 'none', none: 'none' };
const DASH = { solid: 'solid', dash: 'dash', dot: 'dot', dashDot: 'dashDot', longDash: 'longDash', dashDotDot: 'dashDot' };

function fillOf(style) {
  if (!style.fill || style.fill === 'none') return { type: 'none' };
  const alpha = (style.fillOpacity ?? 100) * (style.opacity ?? 100) / 10000;
  const one = { type: 'solid', color: hex(style.fill) ?? '#ffffff', ...(alpha < 1 ? { alpha } : {}) };
  if (style.fillPattern !== 'linear' && style.fillPattern !== 'radial') return one;
  return { type: 'gradient', ...(style.fillPattern === 'radial' ? { radial: true } : { angle: style.gradientAngle ?? 90 }), stops: [{ pos: 0, color: hex(style.fill) ?? '#ffffff' }, { pos: 1, color: hex(style.fill2) ?? '#ffffff' }] };
}
const lineOf = (style) => (style.line && style.line !== 'none' && (style.lineWidth ?? 1) > 0
  ? { color: hex(style.line) ?? '#404040', width: r2((style.lineWidth ?? 1) * PT), dash: DASH[style.dash] ?? 'solid', ...((style.lineOpacity ?? 100) < 100 ? { alpha: style.lineOpacity / 100 } : {}) } : null);
const textOf = (value, style, bold = false) => ({
  vAlign: style.valign ?? 'middle', insets: [3, 3, 3, 3], wrap: true,
  paragraphs: String(value).split('\n').map((line, i) => ({ align: style.align ?? 'center', runs: [{ text: line, size: r2((style.fontSize ?? 13) * PT), color: hex(style.textColor) ?? '#1f2937', ...(style.font ? { font: style.font } : {}), ...(style.bold || (bold && i === 0) ? { bold: true } : {}), ...(style.italic ? { italic: true } : {}), ...(style.underline ? { underline: true } : {}), ...(style.strike ? { strike: true } : {}) }] })),
});

/** Elements of a slide for the shapes of a page (`ids`: only those), its corner at `at` (pt), no larger than `fit`. */
export function toElements(doc, page, { ids = null, at = { x: 0, y: 0 }, fit = null, language = 'ko' } = {}) {
  const routes = routePage(doc, page);
  const box = contentBounds(page, ids, (s) => routes.get(s.id) ?? { points: [] }) ?? { x: 0, y: 0, w: page.width, h: page.height };
  const k = fit ? Math.min(1, fit.w / (box.w * PT), fit.h / (box.h * PT)) : 1;
  const wanted = ids ? new Set(ids) : null;
  let count = 0;
  const id = () => `dg${Date.now().toString(36)}${(count += 1).toString(36)}`;
  const numbers = pageNumbers(doc, page);
  const ctx = { doc, page, fieldPage: page, pageNumber: numbers.n, pageCount: numbers.total, language, locale: language === 'en' ? 'en-US' : 'ko-KR', now: null };
  const s = PT * k;
  const X = (v) => r2(at.x + (v - box.x) * s);
  const Y = (v) => r2(at.y + (v - box.y) * s);
  const scaleText = (body) => { if (k !== 1) for (const p of body.paragraphs) for (const r of p.runs) r.size = r2(Math.max(1, r.size * k)); return body; };
  const scaleLine = (line) => (line ? { ...line, width: r2(Math.max(0.25, line.width * k)) } : line);
  const glued = new Map(); // shape id → the one element it became
  const out = [];
  for (const shape of page.shapes) {
    if (isGroup(shape) || !layerState(page, shape).visible) continue;
    if (wanted && !wanted.has(shape.id) && !wanted.has(shape.groupId)) continue;
    if (isConnector(shape)) { out.push({ connector: shape }); continue; }
    const el = shapeElement(shape);
    if (el) out.push(el);
  }
  // Lines last looked up, so what they are glued to is known.
  return out.flatMap((el) => (el.connector ? connectorElements(el.connector) : [el]));

  function shapeElement(shape) {
    const master = masterById(shape.master);
    const style = resolveShapeStyle(doc, shape);
    const base = { x: X(shape.x), y: Y(shape.y), w: r2(shape.w * s), h: r2(shape.h * s) };
    const turn = { ...(shape.angle ? { rot: shape.angle } : {}), ...(shape.flipH ? { flipH: true } : {}), ...(shape.flipV ? { flipV: true } : {}) };
    const name = shape.name || master.name?.[language] || '';
    const link = shape.hyperlink && !shape.hyperlink.startsWith('page:') ? { link: shape.hyperlink } : {};
    const value = expandFields(shape.text, ctx, shape);
    if (master.id === 'image') {
      if (!shape.src) return null;
      return { id: id(), type: 'image', ...base, ...turn, src: shape.src, name, alt: value || name, ...link };
    }
    const parts = master.geometry(shape.w, shape.h, shapeParams(shape, master), Number(style.rounding) || 0).filter((p) => p.d);
    const [l, t, r, b] = master.textHeader ? (master.header === 'left' ? [0, 0, Math.min(36, shape.w) / shape.w, 1] : [0, 0, 1, Math.min(30, shape.h) / shape.h]) : master.compartments ? [0, 0, 1, 1] : master.text ?? [0, 0, 1, 1];
    const whole = l === 0 && t === 0 && r === 1 && b === 1;
    const fill = fillOf(style);
    const line = scaleLine(lineOf(style));
    const shadow = style.shadow ? { shadow: { color: '#000000', blur: 4, dx: 2, dy: 2, alpha: 0.25 } } : {};
    const paint = (part) => {
      const fillHex = hex(style.fill);
      if (part.fill === 'main') return fill;
      if (part.fill === 'color' && hex(part.color)) return { type: 'solid', color: part.color };
      if (part.fill === 'dark' && fillHex) return { type: 'solid', color: mix(fillHex, '#000000', 0.2) };
      if (part.fill === 'light' && fillHex) return { type: 'solid', color: mix(fillHex, '#ffffff', 0.5) };
      if (part.fill === 'stroke') return { type: 'solid', color: line?.color ?? (fillHex ? readableOn(fillHex) : '#404040') };
      return { type: 'none' };
    };
    const text = value ? scaleText(textOf(value, style, Boolean(master.org))) : null;
    const made = parts.map((part) => ({
      id: id(), type: 'shape', shape: 'rect', ...base,
      custom: { w: r2(shape.w), h: r2(shape.h), path: segmentsToPath(parsePath(part.d)) },
      fill: paint(part), line,
    }));
    const box2 = () => ({ id: id(), type: 'text', x: r2(base.x + l * base.w), y: r2(base.y + t * base.h), w: r2(Math.max(12, (r - l) * base.w)), h: r2(Math.max(10, (b - t) * base.h)), text });
    if (!made.length) return text ? { ...box2(), ...turn, name, ...link } : null;
    Object.assign(made[0], shadow);
    if (made.length === 1 && (whole || !text)) {
      const el = { ...made[0], ...turn, name, ...link, ...(text ? { text } : {}) };
      glued.set(shape.id, el.id);
      return el;
    }
    if (text) made.push(box2());
    return { id: id(), type: 'group', ...base, ...turn, name, ...link, children: made };
  }

  function connectorElements(c) {
    const route = routes.get(c.id);
    if (!route || route.points.length < 2) return [];
    const style = resolveConnectorStyle(doc, c);
    const line = scaleLine(lineOf(style) ?? { color: '#404040', width: 1, dash: 'solid' });
    const head = HEADS[style.endArrow] ?? 'none';
    const tail = HEADS[style.startArrow] ?? 'none';
    const pts = route.points;
    const made = [];
    const segment = (a, b, arrow) => ({ id: id(), type: 'line', x: Math.min(X(a.x), X(b.x)), y: Math.min(Y(a.y), Y(b.y)), w: r2(Math.max(0.01, Math.abs(b.x - a.x) * s)), h: r2(Math.max(0.01, Math.abs(b.y - a.y) * s)), flipH: b.x < a.x, flipV: b.y < a.y, line, ...(arrow ? { arrow } : {}) });
    if (pts.length === 2 && !route.curve) {
      const el = segment(pts[0], pts[1], { head, tail });
      // Glued to one of the four sides' middles: the slide's own connector keeps holding on.
      const end = (e) => { const site = [0, 3, 2, 1][e.pt]; return e.id && glued.has(e.id) && site !== undefined && typeof e.pt === 'number' && masterById(findShape(page, e.id)?.master).points === SIDES ? { id: glued.get(e.id), site } : null; };
      const start = end(c.from); const stop = end(c.to);
      if (start || stop) el.conn = { ...(start ? { start } : {}), ...(stop ? { end: stop } : {}) };
      made.push(el);
    } else {
      // The bends as one open path; its first and last stretch carry the arrow heads.
      const gap = arrowLength(style) * 1.5;
      const cut = (a, b, on) => { const d = Math.hypot(b.x - a.x, b.y - a.y); if (!on || d <= gap) return a; return { x: a.x + (b.x - a.x) * gap / d, y: a.y + (b.y - a.y) * gap / d }; };
      let d;
      if (route.curve) d = `M${r2(route.curve[0][0].x)} ${r2(route.curve[0][0].y)}${route.curve.map(([, c1, c2, p]) => `C${[c1.x, c1.y, c2.x, c2.y, p.x, p.y].map(r2).join(' ')}`).join('')}`;
      else {
        const inner = [cut(pts[0], pts[1], tail !== 'none'), ...pts.slice(1, -1), cut(pts.at(-1), pts.at(-2), head !== 'none')];
        d = inner.map((p, i) => `${i ? 'L' : 'M'}${r2(p.x)} ${r2(p.y)}`).join('');
      }
      const pb = pathBounds(d);
      const w = Math.max(0.5, pb.w); const h = Math.max(0.5, pb.h);
      made.push({ id: id(), type: 'shape', shape: 'rect', x: X(pb.x), y: Y(pb.y), w: r2(w * s), h: r2(h * s), custom: { w: r2(w), h: r2(h), path: mapPath(d, (x, y) => [r2(x - pb.x), r2(y - pb.y)]) }, fill: { type: 'none' }, line });
      if (head !== 'none') made.push(segment(cut(pts.at(-1), pts.at(-2), true), pts.at(-1), { head, tail: 'none' }));
      if (tail !== 'none') made.push(segment(cut(pts[0], pts[1], true), pts[0], { head: tail, tail: 'none' }));
    }
    const value = expandFields(c.text, ctx, c);
    if (value) {
      const lines = value.split('\n');
      const w = Math.min(260, Math.max(40, Math.max(...lines.map((x) => x.length)) * (style.fontSize ?? 12) * 0.95 + 14));
      const h = lines.length * (style.fontSize ?? 12) * 1.3 + 6;
      made.push({ id: id(), type: 'text', x: X(route.label.x - w / 2), y: Y(route.label.y - h / 2), w: r2(w * s), h: r2(h * s), text: scaleText({ ...textOf(value, { ...style, valign: 'middle', align: 'center' }), insets: [0, 0, 0, 0] }) });
    }
    if (made.length === 1) return made;
    const x = Math.min(...made.map((e) => e.x)); const y = Math.min(...made.map((e) => e.y));
    return [{ id: id(), type: 'group', x, y, w: r2(Math.max(...made.map((e) => e.x + e.w)) - x), h: r2(Math.max(...made.map((e) => e.y + e.h)) - y), children: made }];
  }
}

// ───────────────────────── shapes of a slide or a sheet as shapes of a diagram

const MASTERS = {
  rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', diamond: 'diamond', triangle: 'triangle',
  flowChartProcess: 'process', flowChartDecision: 'decision', flowChartTerminator: 'terminator', flowChartInputOutput: 'data', flowChartDocument: 'document',
};
const ARROW_BACK = { none: 'none', arrow: 'open', triangle: 'arrow', stealth: 'stealth', oval: 'circle', diamond: 'diamond' };

const plain = (body) => (body?.paragraphs ?? []).map((p) => (p.runs ?? []).map((r) => r.text ?? '').join('')).join('\n').replace(/\s+$/, '');

function styleFrom(el, body) {
  const style = {};
  const fill = el.fill;
  if (fill?.type === 'solid' && hex(fill.color)) { style.fill = fill.color; if ((fill.alpha ?? 1) < 1) style.fillOpacity = Math.round(fill.alpha * 100); }
  else if (fill?.type === 'gradient' && fill.stops?.length) { style.fill = hex(fill.stops[0].color) ?? '#ffffff'; style.fill2 = hex(fill.stops.at(-1).color) ?? '#ffffff'; style.fillPattern = fill.radial ? 'radial' : 'linear'; if (!fill.radial) style.gradientAngle = fill.angle ?? 90; }
  else if (!fill || fill.type === 'none') style.fill = 'none';
  if (el.line) { style.line = hex(el.line.color) ?? '#404040'; style.lineWidth = r2((el.line.width ?? 1) / PT); if (DASH[el.line.dash] && el.line.dash !== 'solid') style.dash = el.line.dash; } else style.line = 'none';
  if (el.shadow) style.shadow = true;
  const p = body?.paragraphs?.find((q) => q.runs?.length);
  const run = p?.runs?.find((r) => r.text?.trim()) ?? p?.runs?.[0];
  if (run) {
    style.fontSize = r2((run.size || 18) / PT);
    if (hex(run.color)) style.textColor = run.color;
    if (run.font) style.font = run.font;
    for (const key of ['bold', 'italic', 'underline', 'strike']) if (run[key]) style[key] = true;
    style.align = ['left', 'center', 'right'].includes(p.align) ? p.align : el.type === 'shape' ? 'center' : 'left';
  }
  if (body) style.valign = body.vAlign ?? (el.type === 'shape' ? 'middle' : 'top');
  return style;
}

/** Puts elements of a slide (or a sheet's drawing layer) on the page; answers with the new shapes' ids. */
export function fromElements(page, items) {
  const made = new Map();
  const lines = [];
  const ids = [];
  const put = (el) => {
    const box = { x: (el.x ?? 0) / PT, y: (el.y ?? 0) / PT, w: Math.max(1, (el.w ?? 1) / PT), h: Math.max(1, (el.h ?? 1) / PT) };
    const turn = { angle: el.rot ?? 0, flipH: Boolean(el.flipH), flipV: Boolean(el.flipV), name: el.name ?? '', ...(el.link && !el.link.startsWith('#') ? { hyperlink: el.link } : {}) };
    const add = (shape) => { addShape(page, shape); made.set(el.id, shape.id); return [shape.id]; };
    if (el.type === 'line') { lines.push(el); return []; }
    if (el.type === 'image' || el.type === 'media' || el.type === 'zoom') {
      const src = el.type === 'image' ? el.src : el.poster ?? el.media?.poster;
      return src ? add(Object.assign(createShape('image', { ...box, ...turn }), { src })) : [];
    }
    if (el.type === 'table') return el.table ? tableShapes(page, tableRows(el.table), box) : [];
    if (el.type === 'chart' && el.chart) return add(Object.assign(createShape('image', { ...box, ...turn }), { src: svgUrl(chartSvg(el.chart, Math.round(box.w), Math.round(box.h))) }));
    if (el.children?.length) {
      const inner = el.children.flatMap(put);
      if (inner.length < 2) return inner;
      const group = groupShapes(page, inner);
      if (!group) return inner;
      made.set(el.id, group.id);
      return [group.id];
    }
    const body = el.text;
    const value = plain(body);
    if (el.type === 'text' && (!el.fill || el.fill.type === 'none') && !el.line) return value ? add(createShape('textBox', { ...box, ...turn, text: value, style: styleFrom(el, body) })) : [];
    const known = !el.custom && !el.adj && MASTERS[el.shape ?? 'rect'];
    const shape = createShape(known || 'svgpath', { ...box, ...turn, text: value, style: styleFrom(el, body) });
    if (!known) {
      const [w, h] = el.custom ? [el.custom.w || 100, el.custom.h || 100] : [100, 100];
      const d = segmentsToPath(parsePath(el.custom ? el.custom.path : shapePath(el.shape ?? 'rect')));
      shape.params = { parts: [{ d: mapPath(d, (x, y) => [Math.round(x / w * 1e4) / 1e4, Math.round(y / h * 1e4) / 1e4]), fill: 'main' }] };
    }
    return add(shape);
  };
  for (const el of items ?? []) ids.push(...put(el));
  for (const el of lines) {
    const a = { x: (el.x + (el.flipH ? el.w : 0)) / PT, y: (el.y + (el.flipV ? el.h : 0)) / PT };
    const b = { x: (el.x + (el.flipH ? 0 : el.w)) / PT, y: (el.y + (el.flipV ? 0 : el.h)) / PT };
    const end = (c, p) => (c?.id && made.has(c.id) ? { id: made.get(c.id), pt: 'auto' } : p);
    const route = /^bent/.test(el.shape ?? '') ? 'orthogonal' : /^curved/.test(el.shape ?? '') ? 'curved' : 'straight';
    const line = createConnector(end(el.conn?.start, a), end(el.conn?.end, b), { route, style: { line: hex(el.line?.color) ?? '#404040', lineWidth: r2((el.line?.width ?? 1) / PT), dash: DASH[el.line?.dash] ?? 'solid', startArrow: ARROW_BACK[el.arrow?.tail] ?? 'none', endArrow: ARROW_BACK[el.arrow?.head] ?? 'none' } });
    addShape(page, line);
    ids.push(line.id);
  }
  return ids;
}

const svgUrl = (svg) => {
  const full = /<svg[^>]*\bxmlns=/.test(svg) ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  const bytes = new TextEncoder().encode(full);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(s)}`;
};

/** The rows of a slide's table as [[{ text, bold, fill, color, cols, rows, skip }]]. */
const tableRows = (table) => table.rows.map((row) => row.map((cell) => {
  const run = cell.text?.paragraphs?.[0]?.runs?.[0];
  return { text: plain(cell.text), bold: Boolean(run?.bold), color: hex(run?.color), fill: cell.fill?.type === 'solid' ? hex(cell.fill.color) : null, cols: cell.gridSpan ?? 1, rows: cell.rowSpan ?? 1, skip: Boolean(cell.hMerge || cell.vMerge) };
}));

/** A table as a grid of boxes, grouped: rows of { text, bold, fill, color, align, cols, rows, skip } (or text). */
export function tableShapes(page, rows, at) {
  const list = rows.map((row) => row.map((cell) => (typeof cell === 'object' && cell ? cell : { text: String(cell ?? '') })));
  const cols = Math.max(0, ...list.map((row) => row.length));
  if (!cols) return [];
  const wide = (text) => Math.max(0, ...String(text ?? '').split('\n').map((line) => [...line].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? 13 : 7.5), 0)));
  const widths = Array.from({ length: cols }, (_, c) => Math.min(260, Math.max(56, ...list.map((row) => (row[c] && (row[c].cols ?? 1) === 1 ? wide(row[c].text) + 18 : 0)))));
  const total = widths.reduce((a, b) => a + b, 0);
  const k = at.w ? at.w / total : 1;
  const W = widths.map((w) => w * k);
  const H = list.map((row) => Math.max(26, ...row.map((c) => String(c.text ?? '').split('\n').length * 16 + 10)));
  const kh = at.h ? Math.max(1, at.h / H.reduce((a, b) => a + b, 0)) : 1;
  const heights = H.map((h) => h * kh);
  const ids = [];
  let y = at.y;
  list.forEach((row, r) => {
    let x = at.x;
    for (let c = 0; c < cols; c += 1) {
      const cell = row[c] ?? { text: '' };
      if (!cell.skip) {
        const w = W.slice(c, c + (cell.cols ?? 1)).reduce((a, b) => a + b, 0);
        const h = heights.slice(r, r + (cell.rows ?? 1)).reduce((a, b) => a + b, 0);
        const head = cell.head ?? (r === 0 && !cell.fill);
        const number = /^[\s₩$€¥£+\-−(]*[\d.,]+[\s%)]*$/.test(cell.text ?? '');
        ids.push(addShape(page, createShape('rect', { x: r2(x), y: r2(y), w: r2(w), h: r2(h), text: String(cell.text ?? ''), qs: { color: 1, variant: head ? 'fill' : 'outline' }, style: { rounding: 0, shadow: false, fontSize: 12, align: cell.align ?? (head ? 'center' : number ? 'right' : 'left'), ...(cell.bold || head ? { bold: true } : {}), ...(cell.fill ? { fill: cell.fill } : {}), ...(cell.color ? { textColor: cell.color } : {}) } })).id);
      }
      x += W[c];
    }
    y += heights[r];
  });
  if (ids.length < 2) return ids;
  return [groupShapes(page, ids).id];
}

// ───────────────────────── text on the clipboard, as blocks

const BLOCK = /^(P|DIV|LI|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|UL|OL|DL|DT|DD|FIGURE|HEADER|FOOTER|MAIN)$/;
const HEAD = /^H([1-6])$/;

/** #rrggbb of a CSS colour, or null. */
export function cssHex(value) {
  const v = String(value ?? '').trim();
  if (hex(v)) return v.toLowerCase();
  const m = /^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/.exec(v);
  return m && Number(m[4] ?? 1) > 0 ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : null;
}

/** What HTML holds, in order: { type: 'text', runs, list, level, head, align } | { type: 'table', rows } | { type: 'image', src, w, h }. */
export function htmlBlocks(html) {
  const doc = new DOMParser().parseFromString(html ?? '', 'text/html');
  doc.querySelectorAll('script, style, template, head').forEach((n) => n.remove());
  const blocks = [];
  let line = null;
  const flush = () => { if (line && line.runs.some((r) => r.text.trim())) blocks.push(line); line = null; };
  const open = (extra = {}) => { flush(); line = { type: 'text', runs: [], ...extra }; };
  const walk = (node, look, frame) => {
    if (node.nodeType === 3) {
      const text = look.pre ? node.data : node.data.replace(/\s+/g, ' ');
      if (!text || (!text.trim() && !line?.runs.length)) return;
      if (!line) open(frame);
      const { pre: _p, ...rest } = look;
      line.runs.push({ text, ...rest });
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    if (tag === 'BR') { if (line?.runs.length) open(frame); return; }
    if (tag === 'IMG') { flush(); const src = node.getAttribute('src') ?? ''; if (src) blocks.push({ type: 'image', src, alt: node.alt ?? '', w: parseFloat(node.style.width) || Number(node.getAttribute('width')) || 0, h: parseFloat(node.style.height) || Number(node.getAttribute('height')) || 0 }); return; }
    if (tag === 'TABLE') { flush(); blocks.push({ type: 'table', rows: tableOf(node) }); return; }
    const css = node.style ?? {};
    const own = { ...look };
    if (/^(B|STRONG|TH)$/.test(tag) || /^(bold|[6-9]00)$/.test(css.fontWeight)) own.bold = true;
    if (/^(I|EM)$/.test(tag) || css.fontStyle === 'italic') own.italic = true;
    if (tag === 'U' || /underline/.test(css.textDecoration || css.textDecorationLine || '')) own.underline = true;
    if (/^(S|DEL|STRIKE)$/.test(tag) || /line-through/.test(css.textDecoration || css.textDecorationLine || '')) own.strike = true;
    const color = cssHex(css.color);
    if (color) own.color = color;
    const size = /^([\d.]+)(pt|px)$/.exec(css.fontSize ?? '');
    if (size) own.size = r2(size[2] === 'px' ? size[1] * PT : Number(size[1]));
    if (tag === 'PRE') own.pre = true;
    if (!BLOCK.test(tag)) { for (const child of node.childNodes) walk(child, own, frame); return; }
    const inside = { ...frame };
    if (/^(left|center|right|justify)$/.test(css.textAlign)) inside.align = css.textAlign;
    if (HEAD.test(tag)) inside.head = Number(HEAD.exec(tag)[1]);
    if (tag === 'UL' || tag === 'OL') { inside.level = (frame.level ?? -1) + 1; inside.list = tag === 'OL' ? 'number' : 'bullet'; }
    flush();
    for (const child of node.childNodes) walk(child, own, inside);
    flush();
  };
  for (const child of doc.body.childNodes) walk(child, {}, {});
  flush();
  return blocks;
}

/** An HTML table as rows of { text, bold, fill, color, align, cols, rows, skip, head }. */
function tableOf(table) {
  const grid = [];
  [...table.rows].forEach((tr, r) => {
    grid[r] ??= [];
    let c = 0;
    for (const td of tr.cells) {
      while (grid[r][c]) c += 1;
      const cols = Math.max(1, td.colSpan || 1); const rows = Math.max(1, td.rowSpan || 1);
      const text = [...htmlBlocks(td.innerHTML)].map((b) => (b.type === 'text' ? b.runs.map((x) => x.text).join('').trim() : b.type === 'table' ? b.rows.map((row) => row.map((x) => x.text).join(' ')).join('\n') : '')).filter(Boolean).join('\n');
      for (let i = r; i < Math.min(table.rows.length, r + rows); i += 1) for (let j = c; j < c + cols; j += 1) { grid[i] ??= []; grid[i][j] = { text: '', skip: true }; }
      grid[r][c] = { text, cols, rows, head: td.tagName === 'TH' || undefined, bold: td.tagName === 'TH' || /^(bold|[6-9]00)$/.test(td.style.fontWeight) || (td.querySelector('b, strong')?.textContent.trim() === td.textContent.trim() && Boolean(text)), fill: cssHex(td.style.backgroundColor || td.style.background) ?? undefined, color: cssHex(td.style.color) ?? undefined, align: /^(left|center|right)$/.test(td.style.textAlign) ? td.style.textAlign : undefined };
      c += cols;
    }
  });
  return grid.map((row) => Array.from(row, (cell) => cell ?? { text: '' }));
}

/** Tab-separated text as rows, or null when it is not a table. */
export function tabRows(text) {
  const lines = String(text ?? '').replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  return lines.some((l) => l.includes('\t')) ? lines.map((l) => l.split('\t')) : null;
}

/** The elements of slides on the clipboard (copied shapes or whole slides), or null. */
export function slideItems(html) {
  const m = /<!--myomnidocs-slide:([^>]*)-->/.exec(html ?? '');
  try { return m ? JSON.parse(decodeURIComponent(m[1])) : null; } catch { return null; }
}

export { dashArray };
