// The SVG document: parsing, serializing (with pretty printing), new documents, size and units,
// layers (Inkscape-compatible <g inkscape:groupmode="layer">), <defs>, unique ids, labels, lock and
// visibility, and the guides kept in <sodipodi:namedview>. Works on live SVG elements in the page.
import { fmt } from './geom.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';
export const XLINK_NS = 'http://www.w3.org/1999/xlink';
export const INKSCAPE_NS = 'http://www.inkscape.org/namespaces/inkscape';
export const SODIPODI_NS = 'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd';
export const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

/** Shapes and other things that draw. */
export const GRAPHIC_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'image', 'use', 'g', 'a', 'switch', 'foreignObject', 'svg']);
export const SHAPE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
/** Never drawn on their own (they are referenced). */
export const NON_RENDERED = new Set(['defs', 'clipPath', 'mask', 'pattern', 'linearGradient', 'radialGradient', 'marker', 'symbol', 'filter', 'style', 'script', 'title', 'desc', 'metadata', 'namedview']);

export const UNITS = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72, pc: 16 };

export const create = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  return el;
};

/** A new document's source: width × height in `unit`, a white or transparent page, one layer. */
export function newDocumentText({ width = 800, height = 600, unit = 'px', background = '', layerName = 'Layer 1', content = '' } = {}) {
  const w = fmt(width, 3);
  const h = fmt(height, 3);
  const size = unit === 'px' ? `width="${w}" height="${h}"` : `width="${w}${unit}" height="${h}${unit}"`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" xmlns:inkscape="${INKSCAPE_NS}" xmlns:sodipodi="${SODIPODI_NS}" ${size} viewBox="0 0 ${w} ${h}" version="1.1">
  <sodipodi:namedview id="namedview1" pagecolor="${background || '#ffffff'}" inkscape:pageopacity="${background ? 1 : 0}" inkscape:document-units="${unit}"/>
  <defs id="defs1"/>
  <g inkscape:groupmode="layer" inkscape:label="${escapeXml(layerName)}" id="layer1">${content}</g>
</svg>
`;
}

export const escapeXml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Parses SVG text into a live <svg> element of this page. Throws an Error with the parser's
 * message (and line) when the text is not well-formed XML or its root is not <svg>.
 */
export function parseSvg(text) {
  const source = String(text ?? '').replace(/^﻿/, '');
  const xml = new DOMParser().parseFromString(source, 'image/svg+xml');
  const error = xml.querySelector('parsererror');
  if (error) {
    const message = error.textContent.replace(/\s+/g, ' ').trim();
    const line = /line\s+(\d+)/i.exec(message)?.[1];
    const err = new Error(message.slice(0, 400));
    err.line = line ? Number(line) : null;
    throw err;
  }
  const root = xml.documentElement;
  if (!root || root.localName !== 'svg' || root.namespaceURI !== SVG_NS) throw new Error('The root element is not <svg> in the SVG namespace.');
  // Scripts and event handlers never run in the editor.
  for (const el of root.querySelectorAll('script')) el.remove();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
  }
  return document.importNode(root, true);
}

/** The document as text. `pretty` indents elements (text content is left as it is). */
export function serializeSvg(svg, { pretty = true, declaration = true } = {}) {
  let text = new XMLSerializer().serializeToString(svg);
  if (pretty) text = prettyXml(text);
  return `${declaration ? '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' : ''}${text}\n`;
}

/** Indents XML text: one element per line, two spaces per level; mixed text content stays on its line. */
export function prettyXml(xml) {
  const tokens = String(xml).match(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[^>]+>|[^<]+/g) ?? [];
  const out = [];
  let depth = 0;
  // Inside an element with text (<text>, <tspan>, <style> …) everything stays on one line, as written.
  let inlineDepth = -1;
  const append = (tok) => { if (out.length) out[out.length - 1] += tok; else out.push(tok); };
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const inline = inlineDepth >= 0;
    if (tok.startsWith('</')) {
      depth = Math.max(0, depth - 1);
      if (inline) { append(tok); if (depth < inlineDepth) inlineDepth = -1; } else out.push('  '.repeat(depth) + tok);
      continue;
    }
    if (tok.startsWith('<?') || tok.startsWith('<!')) { if (inline) append(tok); else out.push('  '.repeat(depth) + tok); continue; }
    if (tok.startsWith('<')) {
      const selfClosing = tok.endsWith('/>');
      if (inline) { append(tok); if (!selfClosing) depth += 1; continue; }
      out.push('  '.repeat(depth) + tok);
      if (selfClosing) continue;
      depth += 1;
      const name = (/^<([\w:.-]+)/.exec(tok)?.[1] ?? '').replace(/^svg:/, '');
      const next = tokens[i + 1] ?? '';
      if ((!next.startsWith('<') && next.trim()) || /^(text|tspan|textPath|style|title|desc|script|flowRoot)$/.test(name)) inlineDepth = depth;
      continue;
    }
    if (inline) append(tok);
    else if (tok.trim()) out.push('  '.repeat(depth) + tok.trim());
  }
  return out.join('\n');
}

// ───────────────────────── size, units, the page

const lengthOf = (text) => {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(px|mm|cm|in|pt|pc|%)?\s*$/i.exec(String(text ?? ''));
  return m ? { value: Number(m[1]), unit: (m[2] ?? 'px').toLowerCase() } : null;
};

/** The document's size: its width and height (value and unit), the viewBox and the user unit in px. */
export function docSize(svg) {
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const w = lengthOf(svg.getAttribute('width'));
  const h = lengthOf(svg.getAttribute('height'));
  const hasViewBox = vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0;
  const viewBox = hasViewBox ? { x: vb[0], y: vb[1], width: vb[2], height: vb[3] } : null;
  const unit = w && w.unit !== '%' ? w.unit : 'px';
  const widthValue = w && w.unit !== '%' ? w.value : viewBox?.width ?? 300;
  const heightValue = h && h.unit !== '%' ? h.value : viewBox?.height ?? 150;
  const box = viewBox ?? { x: 0, y: 0, width: widthValue * UNITS[unit], height: heightValue * UNITS[h?.unit && h.unit !== '%' ? h.unit : unit] };
  const pxWidth = widthValue * UNITS[unit];
  return { width: widthValue, height: heightValue, unit, viewBox: box, hasViewBox, userUnit: pxWidth / box.width };
}

/** Sets the page size; `scaleContent` keeps the drawing the same size on the page (the viewBox follows). */
export function setDocSize(svg, { width, height, unit = 'px', viewBox = null }) {
  const suffix = unit === 'px' ? '' : unit;
  svg.setAttribute('width', `${fmt(width, 4)}${suffix}`);
  svg.setAttribute('height', `${fmt(height, 4)}${suffix}`);
  const vb = viewBox ?? { x: 0, y: 0, width, height };
  svg.setAttribute('viewBox', `${fmt(vb.x, 4)} ${fmt(vb.y, 4)} ${fmt(vb.width, 4)} ${fmt(vb.height, 4)}`);
  const view = namedView(svg, true);
  view.setAttributeNS(INKSCAPE_NS, 'inkscape:document-units', unit);
}

/** <sodipodi:namedview> (created when `make`). */
export function namedView(svg, make = false) {
  let view = [...svg.children].find((el) => el.localName === 'namedview');
  if (!view && make) {
    view = document.createElementNS(SODIPODI_NS, 'sodipodi:namedview');
    view.setAttribute('id', uniqueId(svg, 'namedview'));
    svg.insertBefore(view, svg.firstChild);
  }
  return view ?? null;
}

/** The page colour ('' = transparent / none set). */
export function pageColor(svg) {
  const view = namedView(svg);
  if (!view) return '';
  const opacity = Number(view.getAttributeNS(INKSCAPE_NS, 'pageopacity') ?? view.getAttribute('inkscape:pageopacity') ?? 0);
  const color = view.getAttribute('pagecolor') ?? '';
  return opacity > 0 && color ? color : '';
}

export function setPageColor(svg, color) {
  const view = namedView(svg, true);
  view.setAttribute('pagecolor', color || '#ffffff');
  view.setAttributeNS(INKSCAPE_NS, 'inkscape:pageopacity', color ? '1' : '0');
}

// ───────────────────────── guides

/** Guides: [{ id, axis: 'x' | 'y', pos }] — a vertical guide at x = pos, a horizontal one at y = pos (user units). */
export function guidesOf(svg) {
  const view = namedView(svg);
  if (!view) return [];
  return [...view.children].filter((el) => el.localName === 'guide').map((el) => {
    const [px, py] = (el.getAttribute('position') ?? '0,0').split(/[\s,]+/).map(Number);
    const [ox] = (el.getAttribute('orientation') ?? '0,1').split(/[\s,]+/).map(Number);
    // orientation is the guide's normal: (1,0) → a vertical line.
    return Math.abs(ox) > 0.5 ? { id: el.id, axis: 'x', pos: px || 0 } : { id: el.id, axis: 'y', pos: py || 0 };
  });
}

export function setGuides(svg, guides) {
  const view = namedView(svg, true);
  for (const el of [...view.children]) if (el.localName === 'guide') el.remove();
  for (const g of guides) {
    const el = document.createElementNS(SODIPODI_NS, 'sodipodi:guide');
    el.setAttribute('id', g.id || uniqueId(svg, 'guide'));
    el.setAttribute('position', g.axis === 'x' ? `${fmt(g.pos)},0` : `0,${fmt(g.pos)}`);
    el.setAttribute('orientation', g.axis === 'x' ? '1,0' : '0,1');
    el.setAttributeNS(INKSCAPE_NS, 'inkscape:locked', 'false');
    view.appendChild(el);
  }
}

// ───────────────────────── defs, ids, labels

export function ensureDefs(svg) {
  let defs = [...svg.children].find((el) => el.localName === 'defs');
  if (!defs) {
    defs = create('defs', { id: uniqueId(svg, 'defs') });
    const view = namedView(svg);
    svg.insertBefore(defs, view ? view.nextSibling : svg.firstChild);
  }
  return defs;
}

/** An id no element of the document has: prefix + the first free number. */
export function uniqueId(svg, prefix = 'id') {
  const base = String(prefix).replace(/[^\w-]/g, '') || 'id';
  for (let n = 1; ; n += 1) {
    const id = `${base}${n}`;
    if (!svg.querySelector(`[id="${id}"]`)) return id;
  }
}

/** Gives an element (and its descendants, optionally) ids where they have none. */
export function ensureId(svg, el, prefix = el.localName) {
  if (!el.id) el.id = uniqueId(svg, prefix);
  return el.id;
}

export const byId = (svg, id) => (id ? svg.querySelector(`[id="${CSS.escape(id)}"]`) : null);

/** The id an href / url() points at. */
export function refId(value) {
  const text = String(value ?? '');
  const m = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/.exec(text) ?? /^#(.+)$/.exec(text.trim());
  return m ? m[1] : null;
}

export const hrefOf = (el) => el.getAttribute('href') ?? el.getAttributeNS(XLINK_NS, 'href') ?? el.getAttribute('xlink:href');
export function setHref(el, value) {
  el.removeAttributeNS(XLINK_NS, 'href');
  el.setAttribute('href', value);
}

export const isLayer = (el) => el?.localName === 'g' && (el.getAttributeNS(INKSCAPE_NS, 'groupmode') ?? el.getAttribute('inkscape:groupmode')) === 'layer';
export const labelOf = (el) => el.getAttributeNS(INKSCAPE_NS, 'label') ?? el.getAttribute('inkscape:label') ?? '';
export function setLabel(el, label) {
  if (label) el.setAttributeNS(INKSCAPE_NS, 'inkscape:label', label); else el.removeAttributeNS(INKSCAPE_NS, 'label');
}

/** The name the panels show: its label, else its id, else its tag. */
export const displayName = (el) => labelOf(el) || el.id || el.localName;

export const isLocked = (el) => (el.getAttributeNS(SODIPODI_NS, 'insensitive') ?? el.getAttribute('sodipodi:insensitive')) === 'true';
export function setLocked(el, locked) {
  if (locked) el.setAttributeNS(SODIPODI_NS, 'sodipodi:insensitive', 'true'); else { el.removeAttributeNS(SODIPODI_NS, 'insensitive'); el.removeAttribute('sodipodi:insensitive'); }
}

export function isHidden(el) {
  return el.getAttribute('display') === 'none' || el.style?.display === 'none' || el.getAttribute('visibility') === 'hidden';
}
export function setHidden(el, hidden) {
  if (hidden) { el.style.display = 'none'; el.removeAttribute('display'); } else {
    el.style.removeProperty('display');
    if (el.getAttribute('display') === 'none') el.removeAttribute('display');
    if (!el.getAttribute('style')) el.removeAttribute('style');
  }
}

/** Is it hidden or locked, or inside something that is? */
export function effectivelyLocked(el, svg) {
  for (let e = el; e && e !== svg; e = e.parentElement) if (isLocked(e)) return true;
  return false;
}
export function effectivelyHidden(el, svg) {
  for (let e = el; e && e !== svg; e = e.parentElement) if (isHidden(e)) return true;
  return false;
}

// ───────────────────────── layers

export const layersOf = (svg) => [...svg.children].filter(isLayer);

/** The first layer, made when there is none (drawn things at the top level stay where they are). */
export function ensureLayer(svg, name = 'Layer 1') {
  const layers = layersOf(svg);
  if (layers.length) return layers[layers.length - 1];
  const layer = create('g', { id: uniqueId(svg, 'layer') });
  layer.setAttributeNS(INKSCAPE_NS, 'inkscape:groupmode', 'layer');
  setLabel(layer, name);
  svg.appendChild(layer);
  return layer;
}

export function addLayer(svg, name, after = null) {
  const layer = create('g', { id: uniqueId(svg, 'layer') });
  layer.setAttributeNS(INKSCAPE_NS, 'inkscape:groupmode', 'layer');
  setLabel(layer, name);
  if (after && after.parentNode === svg) svg.insertBefore(layer, after.nextSibling); else svg.appendChild(layer);
  return layer;
}

/** The layer an element is in (null at the top level). */
export function layerOf(el, svg) {
  for (let e = el; e && e !== svg; e = e.parentElement) if (isLayer(e) && e.parentElement === svg) return e;
  return null;
}

// ───────────────────────── what can be selected

/** Things that draw (not defs, metadata …). */
export function isGraphic(el) {
  if (!el || el.namespaceURI !== SVG_NS) return false;
  return GRAPHIC_TAGS.has(el.localName) && !NON_RENDERED.has(el.parentElement?.localName ?? '') && !insideNonRendered(el);
}

function insideNonRendered(el) {
  for (let e = el.parentElement; e; e = e.parentElement) {
    if (e.localName === 'svg' && !e.parentElement?.closest?.('svg')) return false;
    if (NON_RENDERED.has(e.localName)) return true;
  }
  return false;
}

/** The selectable children of a container (a layer, a group, the root). */
export function selectableChildren(container) {
  return [...container.children].filter((el) => isGraphic(el) && !isLayer(el));
}

/** Every element in document order (the objects panel, find). */
export function allGraphics(svg) {
  return [...svg.querySelectorAll('*')].filter((el) => isGraphic(el) && el !== svg && !isLayer(el));
}

/** The index path of an element under the root ([2, 0, 5]) — survives a re-parse of the same text. */
export function pathOf(el, svg) {
  const out = [];
  for (let e = el; e && e !== svg; e = e.parentElement) {
    if (!e.parentElement) return null;
    out.unshift([...e.parentElement.children].indexOf(e));
  }
  return out;
}

export function atPath(svg, path) {
  let el = svg;
  for (const i of path ?? []) { el = el?.children?.[i]; if (!el) return null; }
  return el === svg ? null : el;
}

/** Inkscape and Sodipodi attributes and elements, metadata and comments: what "Save as plain SVG" leaves out. */
export function stripEditorData(svg) {
  for (const el of [...svg.querySelectorAll('*')]) {
    if (el.namespaceURI === SODIPODI_NS || el.namespaceURI === INKSCAPE_NS || el.localName === 'metadata') { el.remove(); continue; }
  }
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      if (attr.namespaceURI === SODIPODI_NS || attr.namespaceURI === INKSCAPE_NS || /^(inkscape|sodipodi):/.test(attr.name)) el.removeAttributeNode(attr);
      else if (attr.namespaceURI === XMLNS_NS && /inkscape|sodipodi/.test(attr.value)) el.removeAttributeNode(attr);
    }
  }
}
