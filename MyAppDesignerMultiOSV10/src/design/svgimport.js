// SVG files (and SVG pasted from other programs) as editable layers: rectangles, ellipses and lines
// stay shapes when they are not transformed, everything else becomes vector paths; groups stay
// groups, text stays text, gradients become gradient fills and embedded pictures image fills.
import { createNode, newId, solid } from './model.js';
import { apply, IDENTITY, multiply, parsePathD, pathBounds, rotate, scale, translate, translatePath, transformPath } from './geometry.js';
import { parseColor, toHex } from './paint.js';

/** Parses SVG text into { node, images } — node is a FRAME the size of the drawing. */
export function importSvg(text, { name = 'SVG' } = {}) {
  if (typeof DOMParser === 'undefined') throw new Error('SVG import needs a DOM');
  const dom = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = dom.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || dom.querySelector('parsererror')) throw new Error('Not an SVG drawing');
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const width = parseLength(svg.getAttribute('width')) ?? (vb.length === 4 ? vb[2] : 100);
  const height = parseLength(svg.getAttribute('height')) ?? (vb.length === 4 ? vb[3] : 100);
  let m = IDENTITY;
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) m = multiply(scale(width / vb[2], height / vb[3]), translate(-vb[0], -vb[1]));
  const ctx = { images: {}, defs: collectDefs(svg), styles: cssRules(svg) };
  const frame = createNode('FRAME', { name: svg.getAttribute('id') || name, width, height, fills: [], clipsContent: false });
  const inherited = { fill: '#000000', stroke: 'none', 'stroke-width': '1', opacity: '1', 'fill-opacity': '1', 'stroke-opacity': '1', 'font-size': '16', 'font-family': 'Inter', 'font-weight': '400', 'fill-rule': 'nonzero' };
  frame.children = convertChildren(svg, m, inherited, ctx);
  return { node: frame, images: ctx.images };
}

function parseLength(v) {
  if (v == null || v === '' || /%$/.test(v)) return null;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  if (/mm$/.test(v)) return n * 3.7795;
  if (/cm$/.test(v)) return n * 37.795;
  if (/in$/.test(v)) return n * 96;
  if (/pt$/.test(v)) return n * 1.3333;
  return n;
}

function collectDefs(svg) {
  const defs = new Map();
  for (const el of svg.querySelectorAll('[id]')) defs.set(el.getAttribute('id'), el);
  return defs;
}

/** Simple <style> rules: .class / #id / tag { … } (no combinators). */
function cssRules(svg) {
  const rules = [];
  for (const style of svg.querySelectorAll('style')) {
    const text = style.textContent.replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let mm;
    while ((mm = re.exec(text))) for (const sel of mm[1].split(',')) rules.push({ sel: sel.trim(), decls: parseStyle(mm[2]) });
  }
  return rules;
}

const parseStyle = (text) => Object.fromEntries(String(text ?? '').split(';').map((d) => d.split(':')).filter((p) => p.length >= 2).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));

function styleOf(el, inherited, ctx) {
  const out = { ...inherited };
  const tag = el.nodeName.toLowerCase();
  const classes = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
  const id = el.getAttribute('id');
  for (const r of ctx.styles) if (r.sel === tag || (r.sel.startsWith('.') && classes.includes(r.sel.slice(1))) || (id && r.sel === `#${id}`)) Object.assign(out, r.decls);
  for (const key of ['fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'fill-rule', 'display', 'visibility']) {
    const v = el.getAttribute(key);
    if (v != null) out[key] = v;
  }
  Object.assign(out, parseStyle(el.getAttribute('style')));
  // Opacity multiplies down the tree; it is applied on the element that sets it.
  out._ownOpacity = el.getAttribute('opacity') ?? parseStyle(el.getAttribute('style')).opacity ?? null;
  return out;
}

function parseTransform(text) {
  let m = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let mm;
  while ((mm = re.exec(text ?? ''))) {
    const a = mm[2].trim().split(/[\s,]+/).map(Number);
    let t = IDENTITY;
    switch (mm[1]) {
      case 'matrix': t = a.length === 6 ? a : IDENTITY; break;
      case 'translate': t = translate(a[0] || 0, a[1] || 0); break;
      case 'scale': t = scale(a[0] ?? 1, a[1] ?? a[0] ?? 1); break;
      case 'rotate': t = rotate(a[0] || 0, a[1] || 0, a[2] || 0); break;
      case 'skewX': t = [1, 0, Math.tan(((a[0] || 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': t = [1, Math.tan(((a[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
      default: break;
    }
    m = multiply(m, t);
  }
  return m;
}

function convertChildren(parent, m, inherited, ctx) {
  const out = [];
  for (const el of parent.children) {
    const node = convert(el, m, inherited, ctx);
    if (Array.isArray(node)) out.push(...node); else if (node) out.push(node);
  }
  return out;
}

const SKIP = new Set(['defs', 'style', 'title', 'desc', 'metadata', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'pattern', 'symbol', 'marker', 'filter', 'script']);

function convert(el, parentMatrix, inherited, ctx) {
  const tag = el.nodeName.toLowerCase().replace(/^svg:/, '');
  if (SKIP.has(tag)) return null;
  const st = styleOf(el, inherited, ctx);
  if (st.display === 'none') return null;
  const m = multiply(parentMatrix, parseTransform(el.getAttribute('transform')));
  const num = (k, d = 0) => { const v = parseFloat(el.getAttribute(k)); return Number.isFinite(v) ? v : d; };
  let node = null;
  switch (tag) {
    case 'g': case 'a': case 'svg': {
      const kids = convertChildren(el, tag === 'svg' ? multiply(m, translate(num('x'), num('y'))) : m, { ...st, opacity: '1' }, ctx);
      if (!kids.length) return null;
      if (kids.length === 1 && st._ownOpacity == null && !el.getAttribute('id')) return kids[0];
      node = groupOf(kids, el.getAttribute('id') || 'Group');
      break;
    }
    case 'use': {
      const ref = (el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? '').replace('#', '');
      const target = ctx.defs.get(ref);
      if (!target) return null;
      const kids = convertChildren({ children: [target] }, multiply(m, translate(num('x'), num('y'))), st, ctx);
      node = kids.length === 1 ? kids[0] : kids.length ? groupOf(kids, ref) : null;
      break;
    }
    case 'rect': {
      const w = num('width'); const h = num('height');
      if (w <= 0 || h <= 0) return null;
      const rx = num('rx', num('ry', 0));
      if (isTranslation(m)) node = createNode('RECTANGLE', { x: m[4] + num('x'), y: m[5] + num('y'), width: w, height: h, cornerRadius: Math.min(rx, w / 2, h / 2) });
      else node = vectorFrom(parsePathD(rectD(num('x'), num('y'), w, h, rx)), m, 'Rectangle');
      break;
    }
    case 'circle': case 'ellipse': {
      const rx = tag === 'circle' ? num('r') : num('rx'); const ry = tag === 'circle' ? num('r') : num('ry');
      if (rx <= 0 || ry <= 0) return null;
      const cx = num('cx'); const cy = num('cy');
      if (isTranslation(m)) node = createNode('ELLIPSE', { x: m[4] + cx - rx, y: m[5] + cy - ry, width: rx * 2, height: ry * 2 });
      else node = vectorFrom(parsePathD(`M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`), m, 'Ellipse');
      break;
    }
    case 'line': node = vectorFrom(parsePathD(`M${num('x1')} ${num('y1')}L${num('x2')} ${num('y2')}`), m, 'Line'); break;
    case 'polyline': case 'polygon': {
      const pts = (el.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number);
      if (pts.length < 4) return null;
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i + 1 < pts.length; i += 2) d += `L${pts[i]} ${pts[i + 1]}`;
      if (tag === 'polygon') d += 'Z';
      node = vectorFrom(parsePathD(d), m, tag === 'polygon' ? 'Polygon' : 'Polyline');
      break;
    }
    case 'path': {
      const d = el.getAttribute('d');
      if (!d) return null;
      node = vectorFrom(parsePathD(d), m, el.getAttribute('id') || 'Vector');
      if (node) node.windingRule = st['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero';
      break;
    }
    case 'text': {
      const content = el.textContent.replace(/\s+/g, ' ').trim();
      if (!content) return null;
      const size = parseFloat(st['font-size']) || 16;
      const p = apply(m, { x: num('x'), y: num('y') });
      const anchor = st['text-anchor'];
      node = createNode('TEXT', { characters: content, fontSize: size * Math.hypot(m[0], m[1]), fontFamily: String(st['font-family']).split(',')[0].replace(/['"]/g, '').trim() || 'Inter', fontWeight: Number(st['font-weight']) || (st['font-weight'] === 'bold' ? 700 : 400), italic: st['font-style'] === 'italic', textAutoResize: 'width' });
      node.width = content.length * size * 0.55;
      node.height = size * 1.21;
      node.x = p.x - (anchor === 'middle' ? node.width / 2 : anchor === 'end' ? node.width : 0);
      node.y = p.y - size * 0.95;
      node.name = content.slice(0, 40);
      break;
    }
    case 'image': {
      const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
      if (!href) return null;
      const id = newId('img');
      ctx.images[id] = { src: href, width: num('width'), height: num('height') };
      const p = apply(m, { x: num('x'), y: num('y') });
      node = createNode('RECTANGLE', { name: 'Image', x: p.x, y: p.y, width: num('width') * Math.hypot(m[0], m[1]), height: num('height') * Math.hypot(m[2], m[3]), fills: [{ type: 'image', imageId: id, scaleMode: 'fill', opacity: 1, visible: true, scale: 1, rotation: 0, filters: {} }] });
      return finishStyle(node, st, ctx, m, true);
    }
    default: return null;
  }
  if (!node) return null;
  return tag === 'g' || tag === 'a' || tag === 'svg' || tag === 'use' ? applyOpacity(node, st) : finishStyle(node, st, ctx, m);
}

const isTranslation = (m) => Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;

const rectD = (x, y, w, h, r) => (r > 0
  ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  : `M${x} ${y}H${x + w}V${y + h}H${x}Z`);

/** A path transformed to page coordinates, then made relative to its own box. */
function vectorFrom(path, m, name) {
  const p = transformPath(path, m);
  const b = pathBounds(p);
  if (!p.subpaths.length) return null;
  return createNode('VECTOR', { name, x: b.x, y: b.y, width: Math.max(0.01, b.width), height: Math.max(0.01, b.height), path: translatePath(p, -b.x, -b.y), strokes: [], fills: [] });
}

function groupOf(kids, name) {
  const boxes = kids.map((k) => ({ x: k.x, y: k.y, r: k.x + k.width, b: k.y + k.height }));
  const x = Math.min(...boxes.map((b) => b.x)); const y = Math.min(...boxes.map((b) => b.y));
  const w = Math.max(...boxes.map((b) => b.r)) - x; const h = Math.max(...boxes.map((b) => b.b)) - y;
  for (const k of kids) { k.x -= x; k.y -= y; }
  return createNode('GROUP', { name, x, y, width: Math.max(0.01, w), height: Math.max(0.01, h), children: kids });
}

function applyOpacity(node, st) {
  if (st._ownOpacity != null) node.opacity = Math.max(0, Math.min(1, parseFloat(st._ownOpacity)));
  return node;
}

function paintFrom(value, alpha, ctx, node) {
  if (!value || value === 'none' || value === 'transparent') return null;
  const ref = /url\(\s*#([^)\s]+)\s*\)/.exec(value);
  if (ref) {
    const g = ctx.defs.get(ref[1]);
    if (!g) return null;
    return gradientFrom(g, ctx, node, alpha);
  }
  if (value === 'currentColor') return solid('#000000', alpha);
  const c = parseColor(value);
  if (!c) return null;
  return solid(toHex(c), alpha * (c.a ?? 1));
}

function gradientFrom(g, ctx, node, alpha) {
  // Stops may come from a referenced gradient.
  let stopsEl = g;
  for (let i = 0; i < 5 && !stopsEl.querySelector('stop'); i++) {
    const ref = (stopsEl.getAttribute('href') ?? stopsEl.getAttribute('xlink:href') ?? '').replace('#', '');
    const next = ctx.defs.get(ref);
    if (!next) break;
    stopsEl = next;
  }
  const stops = [...stopsEl.querySelectorAll('stop')].map((s) => {
    const st = { ...parseStyle(s.getAttribute('style')) };
    const color = parseColor(s.getAttribute('stop-color') ?? st['stop-color'] ?? '#000');
    const off = String(s.getAttribute('offset') ?? '0');
    return { position: Math.max(0, Math.min(1, off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off) || 0)), color: toHex(color ?? { r: 0, g: 0, b: 0 }), opacity: parseFloat(s.getAttribute('stop-opacity') ?? st['stop-opacity'] ?? '1') };
  });
  if (!stops.length) return null;
  const tag = g.nodeName.toLowerCase();
  if (tag === 'radialgradient') return { type: 'radial', cx: 0.5, cy: 0.5, radius: 0.5, stops, opacity: alpha, visible: true };
  const f = (k, d) => { const v = g.getAttribute(k); if (v == null) return d; return v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v); };
  const x1 = f('x1', 0); const y1 = f('y1', 0); const x2 = f('x2', 1); const y2 = f('y2', 0);
  const userSpace = g.getAttribute('gradientUnits') === 'userSpaceOnUse';
  const dx = userSpace ? (x2 - x1) / Math.max(1, node.width) : x2 - x1;
  const dy = userSpace ? (y2 - y1) / Math.max(1, node.height) : y2 - y1;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return { type: 'linear', angle: Math.round(angle * 100) / 100, stops, opacity: alpha, visible: true };
}

function finishStyle(node, st, ctx, m, keepFills = false) {
  const opacity = parseFloat(st.opacity ?? '1');
  if (!keepFills) {
    const fill = paintFrom(st.fill, parseFloat(st['fill-opacity'] ?? '1'), ctx, node);
    node.fills = fill ? [fill] : [];
    if (node.type === 'TEXT' && !fill) node.fills = [solid('#000000')];
  }
  const stroke = paintFrom(st.stroke, parseFloat(st['stroke-opacity'] ?? '1'), ctx, node);
  node.strokes = stroke ? [stroke] : [];
  const scaleFactor = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  node.strokeWeight = stroke ? (parseFloat(st['stroke-width']) || 1) * scaleFactor : 1;
  node.strokeAlign = 'center';
  if (st['stroke-dasharray'] && st['stroke-dasharray'] !== 'none') node.strokeDashes = st['stroke-dasharray'].split(/[\s,]+/).map(Number).filter((v) => v >= 0);
  if (st['stroke-linecap']) node.strokeCap = { round: 'round', square: 'square' }[st['stroke-linecap']] ?? 'none';
  if (st['stroke-linejoin']) node.strokeJoin = { round: 'round', bevel: 'bevel' }[st['stroke-linejoin']] ?? 'miter';
  if (st._ownOpacity != null) node.opacity = Math.max(0, Math.min(1, opacity));
  if (st.visibility === 'hidden') node.visible = false;
  return node;
}

