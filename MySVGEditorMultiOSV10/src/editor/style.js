// Fill and stroke: reading and writing style properties (the style attribute wins over presentation
// attributes, as in CSS), paint (none / colour / gradient / pattern), gradients and their stops,
// pattern fills, markers (arrow heads), dash patterns, filters (blur, drop shadow, glow, colour
// effects) and blend modes. Everything it makes goes into the document's <defs>.
import { create, ensureDefs, uniqueId, refId, byId, setHref, hrefOf, XLINK_NS } from './svgdoc.js';
import { parseColor, toHex } from './colors.js';
import { fmt } from './geom.js';

export const STYLE_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'opacity', 'mix-blend-mode', 'filter', 'marker-start', 'marker-mid', 'marker-end', 'paint-order', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'word-spacing', 'text-decoration', 'display', 'visibility', 'clip-path', 'mask', 'vector-effect', 'stop-color', 'stop-opacity'];

/** The property as written on the element itself (style attribute first), or '' when not set there. */
export function ownStyle(el, prop) {
  const fromStyle = el.style?.getPropertyValue(prop);
  if (fromStyle) return fromStyle.trim();
  return (el.getAttribute(prop) ?? '').trim();
}

/** The value in effect (inherited, defaults), from the browser. */
export function computedStyle(el, prop) {
  try { return getComputedStyle(el).getPropertyValue(prop).trim(); } catch { return ownStyle(el, prop); }
}

/** Writes a property where the element keeps it (style attribute if it already has it there, else an attribute); '' / null removes it. */
export function setStyle(el, prop, value) {
  const v = value === null || value === undefined ? '' : String(value);
  const inStyle = Boolean(el.style?.getPropertyValue(prop));
  if (inStyle) {
    if (v) el.style.setProperty(prop, v); else el.style.removeProperty(prop);
    if (!el.getAttribute('style')) el.removeAttribute('style');
    if (!v) el.removeAttribute(prop);
    return;
  }
  // Properties CSS knows but SVG has no attribute for go into style.
  if (prop === 'mix-blend-mode') {
    if (v) el.style.setProperty(prop, v); else el.style.removeProperty(prop);
    if (!el.getAttribute('style')) el.removeAttribute('style');
    return;
  }
  if (v) el.setAttribute(prop, v); else el.removeAttribute(prop);
}

export function setStyles(el, props) {
  for (const [k, v] of Object.entries(props)) setStyle(el, k, v);
}

/** Every style property the element sets on itself (for copy / paste style). */
export function styleOf(el) {
  const out = {};
  for (const prop of STYLE_PROPS) {
    if (['display', 'visibility', 'clip-path', 'mask', 'stop-color', 'stop-opacity'].includes(prop)) continue;
    const v = ownStyle(el, prop);
    if (v) out[prop] = v;
  }
  return out;
}

/** Moves presentation attributes into the style attribute or back (Preferences › style output). */
export function styleToAttributes(el) {
  const style = el.getAttribute('style');
  if (!style) return;
  for (const prop of STYLE_PROPS) {
    const v = el.style.getPropertyValue(prop);
    if (v && prop !== 'mix-blend-mode') { el.style.removeProperty(prop); el.setAttribute(prop, v.trim()); }
  }
  if (!el.getAttribute('style')?.trim()) el.removeAttribute('style');
}

// ───────────────────────── paint

/**
 * What a fill or stroke is: { type: 'none' } · { type: 'color', color: '#rrggbb', alpha } ·
 * { type: 'linear' | 'radial' | 'pattern', id, el } · { type: 'unset' } (nothing written: inherited/default).
 */
export function paintOf(el, prop, svg) {
  const own = ownStyle(el, prop);
  const value = own || computedStyle(el, prop);
  if (!value) return { type: 'unset' };
  if (value === 'none') return { type: 'none', own: Boolean(own) };
  const id = /^url\(/i.test(value) ? refId(value) : null;
  if (id) {
    const target = byId(svg, id);
    if (target?.localName === 'linearGradient') return { type: 'linear', id, el: target, own: Boolean(own) };
    if (target?.localName === 'radialGradient') return { type: 'radial', id, el: target, own: Boolean(own) };
    if (target?.localName === 'pattern') return { type: 'pattern', id, el: target, own: Boolean(own) };
    return { type: 'none', missing: id, own: Boolean(own) };
  }
  const c = parseColor(value === 'currentColor' ? computedStyle(el, 'color') : value);
  if (!c) return { type: 'unset' };
  return { type: 'color', color: toHex(c), alpha: c.a, own: Boolean(own) };
}

export function setPaintColor(el, prop, color) {
  const c = parseColor(color);
  setStyle(el, prop, c ? toHex(c) : color);
  if (c && c.a < 1) setStyle(el, `${prop}-opacity`, fmt(c.a, 3));
}

// ───────────────────────── gradients

/** The stops of a gradient (following its href chain): [{ offset 0..1, color, opacity }]. */
export function gradientStops(gradient, svg) {
  let g = gradient;
  for (let i = 0; g && i < 8; i += 1) {
    const stops = [...g.children].filter((el) => el.localName === 'stop');
    if (stops.length) {
      return stops.map((stop) => {
        const off = String(stop.getAttribute('offset') ?? '0');
        const offset = off.endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
        const color = parseColor(ownStyle(stop, 'stop-color') || 'black');
        const op = ownStyle(stop, 'stop-opacity');
        return { offset: Number.isFinite(offset) ? Math.max(0, Math.min(1, offset)) : 0, color: toHex(color), opacity: op === '' ? 1 : Number(op) };
      });
    }
    g = byId(svg, refId(hrefOf(g)));
  }
  return [];
}

export function setStops(gradient, stops) {
  for (const el of [...gradient.children]) if (el.localName === 'stop') el.remove();
  const sorted = [...stops].sort((a, b) => a.offset - b.offset);
  for (const s of sorted) {
    const stop = create('stop', { offset: fmt(s.offset, 4), 'stop-color': s.color });
    if (s.opacity !== undefined && s.opacity < 1) stop.setAttribute('stop-opacity', fmt(s.opacity, 3));
    gradient.appendChild(stop);
  }
  // Stops live on this gradient now: no longer inherited.
  gradient.removeAttribute('href');
  gradient.removeAttributeNS(XLINK_NS, 'href');
}

/** Angle (degrees) of an objectBoundingBox linear gradient → its x1 y1 x2 y2 (in 0..1). */
export function angleToVector(angle) {
  const r = (angle * Math.PI) / 180;
  const dx = Math.cos(r) / 2;
  const dy = Math.sin(r) / 2;
  return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
}

export function vectorAngle(g) {
  const n = (name, d) => { const v = String(g.getAttribute(name) ?? d); return v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v); };
  const x1 = n('x1', 0); const y1 = n('y1', 0); const x2 = n('x2', 1); const y2 = n('y2', 0);
  return Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI);
}

/** A new gradient in <defs>: kind 'linear' | 'radial', stops [{offset, color, opacity}]. Returns the element. */
export function makeGradient(svg, kind, stops, { angle = 0 } = {}) {
  const defs = ensureDefs(svg);
  const tag = kind === 'radial' ? 'radialGradient' : 'linearGradient';
  const g = create(tag, { id: uniqueId(svg, kind === 'radial' ? 'radialGradient' : 'linearGradient') });
  if (kind === 'linear') {
    const v = angleToVector(angle);
    for (const [k, val] of Object.entries(v)) g.setAttribute(k, fmt(val, 4));
  } else {
    g.setAttribute('cx', '0.5'); g.setAttribute('cy', '0.5'); g.setAttribute('r', '0.5');
  }
  setStops(g, stops);
  defs.appendChild(g);
  return g;
}

/** How many elements use this paint server (fill / stroke / href). */
export function usersOf(svg, id) {
  const needle = `#${id}`;
  return [...svg.querySelectorAll('*')].filter((el) => {
    for (const attr of el.attributes) if (attr.value.includes(`url(${needle})`) || attr.value.includes(`url("${needle}")`) || attr.value.includes(`url('${needle}')`) || ((attr.localName === 'href') && attr.value === needle)) return true;
    return false;
  });
}

/**
 * The gradient of an element's fill / stroke that is its own to change: a gradient that other
 * elements use too is copied first (as Inkscape forks gradients when one object changes).
 */
export function ownGradient(el, prop, svg) {
  const paint = paintOf(el, prop, svg);
  if (paint.type !== 'linear' && paint.type !== 'radial') return null;
  const users = usersOf(svg, paint.id).filter((u) => u.localName !== 'linearGradient' && u.localName !== 'radialGradient');
  if (users.length <= 1) {
    if (!paint.el.querySelector('stop')) setStops(paint.el, gradientStops(paint.el, svg));
    return paint.el;
  }
  const copy = paint.el.cloneNode(true);
  copy.id = uniqueId(svg, paint.el.localName);
  if (!copy.querySelector('stop')) setStops(copy, gradientStops(paint.el, svg));
  paint.el.parentNode.insertBefore(copy, paint.el.nextSibling);
  setStyle(el, prop, `url(#${copy.id})`);
  return copy;
}

/** Fill (or stroke) with a gradient made from the current colour (colour → transparent / two colours). */
export function applyGradient(el, prop, kind, svg, stops) {
  const paint = paintOf(el, prop, svg);
  let list = stops;
  if (!list) {
    if (paint.type === 'linear' || paint.type === 'radial') list = gradientStops(paint.el, svg);
    else {
      const base = paint.type === 'color' ? paint.color : '#3b82f6';
      list = [{ offset: 0, color: base, opacity: 1 }, { offset: 1, color: base, opacity: 0 }];
    }
  }
  const g = makeGradient(svg, kind, list);
  setStyle(el, prop, `url(#${g.id})`);
  setStyle(el, `${prop}-opacity`, '');
  return g;
}

/** Ready-made gradients (the fill panel's presets). */
export const GRADIENT_PRESETS = [
  { id: 'sunset', stops: [['#ff512f', 0], ['#f09819', 1]] },
  { id: 'ocean', stops: [['#2193b0', 0], ['#6dd5ed', 1]] },
  { id: 'forest', stops: [['#134e5e', 0], ['#71b280', 1]] },
  { id: 'grape', stops: [['#8e2de2', 0], ['#4a00e0', 1]] },
  { id: 'peach', stops: [['#ffecd2', 0], ['#fcb69f', 1]] },
  { id: 'night', stops: [['#0f2027', 0], ['#203a43', 0.5], ['#2c5364', 1]] },
  { id: 'rainbow', stops: [['#ff0000', 0], ['#ffa500', 0.2], ['#ffff00', 0.4], ['#00c000', 0.6], ['#0000ff', 0.8], ['#8000ff', 1]] },
  { id: 'metal', stops: [['#bdc3c7', 0], ['#f5f7fa', 0.45], ['#8e9eab', 0.55], ['#2c3e50', 1]] },
  { id: 'gold', stops: [['#bf953f', 0], ['#fcf6ba', 0.35], ['#b38728', 0.6], ['#fbf5b7', 0.8], ['#aa771c', 1]] },
  { id: 'fade', stops: [['#000000', 0], ['#000000', 1, 0]] },
].map((p) => ({ id: p.id, stops: p.stops.map(([color, offset, opacity = 1]) => ({ color, offset, opacity })) }));

// ───────────────────────── patterns

/** Pattern fills (in <defs>, made on first use). */
export const PATTERNS = {
  stripes: (c) => `<rect width="10" height="10" fill="none"/><path d="M-2 12L12 -2M3 17L17 3M-7 7L7 -7" stroke="${c}" stroke-width="2.5"/>`,
  dots: (c) => `<circle cx="5" cy="5" r="2.2" fill="${c}"/>`,
  checker: (c) => `<rect width="5" height="5" fill="${c}"/><rect x="5" y="5" width="5" height="5" fill="${c}"/>`,
  grid: (c) => `<path d="M10 0H0V10" fill="none" stroke="${c}" stroke-width="1"/>`,
  crosshatch: (c) => `<path d="M0 0L10 10M10 0L0 10" stroke="${c}" stroke-width="1"/>`,
  waves: (c) => `<path d="M0 5Q2.5 1 5 5T10 5" fill="none" stroke="${c}" stroke-width="1.4"/>`,
  bricks: (c) => `<path d="M0 0H10M0 5H10M5 0V5M0 5V10M10 5V10" fill="none" stroke="${c}" stroke-width="1"/>`,
  triangles: (c) => `<path d="M0 10L5 0L10 10Z" fill="${c}"/>`,
};

export function makePattern(svg, kind, color = '#333333', size = 10) {
  const defs = ensureDefs(svg);
  const id = uniqueId(svg, `pattern-${kind}-`);
  const pattern = create('pattern', { id, patternUnits: 'userSpaceOnUse', width: size, height: size, viewBox: '0 0 10 10' });
  pattern.innerHTML = (PATTERNS[kind] ?? PATTERNS.dots)(color);
  pattern.dataset.msvPattern = `${kind}:${color}`;
  defs.appendChild(pattern);
  return pattern;
}

// ───────────────────────── dashes, markers

export const DASHES = { solid: '', dash: '8 4', dot: '1 4', dashdot: '8 4 1 4', long: '16 6', short: '4 4', dense: '2 2', sparse: '2 8' };

export function dashKind(value) {
  const v = String(value ?? '').trim().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!v || v === 'none') return 'solid';
  return Object.entries(DASHES).find(([, d]) => d === v)?.[0] ?? 'custom';
}

/** Marker shapes in a 10×10 box, pointing right (+x), their tip at (10, 5). */
export const MARKERS = {
  arrow: { path: 'M0 0L10 5L0 10Z', refX: 9, fill: true },
  arrowOpen: { path: 'M1 1L9 5L1 9', refX: 8, fill: false },
  triangle: { path: 'M0 1L9 5L0 9Z', refX: 5, fill: true },
  stealth: { path: 'M0 0L10 5L0 10L3 5Z', refX: 9, fill: true },
  circle: { path: 'M5 1A4 4 0 1 1 4.99 1Z', refX: 5, fill: true },
  square: { path: 'M1 1H9V9H1Z', refX: 5, fill: true },
  diamond: { path: 'M5 0L10 5L5 10L0 5Z', refX: 5, fill: true },
  bar: { path: 'M5 0V10', refX: 5, fill: false },
};

/** A marker in <defs> for this shape and colour (shared; auto-start-reverse turns it round at the start). */
export function ensureMarker(svg, kind, color) {
  const spec = MARKERS[kind];
  if (!spec) return null;
  const id = `marker-${kind}-${color.replace('#', '')}`;
  let marker = byId(svg, id);
  if (marker) return marker;
  marker = create('marker', { id, viewBox: '0 0 10 10', refX: spec.refX, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse', markerUnits: 'strokeWidth' });
  marker.dataset.msvMarker = kind;
  const shape = create('path', { d: spec.path });
  if (spec.fill) { shape.setAttribute('fill', color); shape.setAttribute('stroke', 'none'); } else { shape.setAttribute('fill', 'none'); shape.setAttribute('stroke', color); shape.setAttribute('stroke-width', '1.5'); }
  marker.appendChild(shape);
  ensureDefs(svg).appendChild(marker);
  return marker;
}

/** The kind of marker an element shows at a position ('' none). */
export function markerKind(el, position, svg) {
  const id = refId(ownStyle(el, `marker-${position}`));
  if (!id) return '';
  const marker = byId(svg, id);
  return marker?.dataset?.msvMarker ?? (marker ? 'custom' : '');
}

export function setMarker(el, position, kind, svg) {
  if (!kind) { setStyle(el, `marker-${position}`, ''); return; }
  const stroke = paintOf(el, 'stroke', svg);
  const color = stroke.type === 'color' ? stroke.color : '#000000';
  const marker = ensureMarker(svg, kind, color);
  setStyle(el, `marker-${position}`, `url(#${marker.id})`);
}

// ───────────────────────── filters

/**
 * Filter effects, each with its parameters. An element gets its own <filter> (id filter-…)
 * holding one effect, its kind and numbers kept in data-msv-filter so the panel can edit them.
 */
export const FILTERS = {
  blur: { params: { amount: 4 }, build: (p) => `<feGaussianBlur stdDeviation="${p.amount}"/>` },
  shadow: { params: { dx: 4, dy: 4, blur: 4, opacity: 0.5, color: '#000000' }, build: (p) => `<feDropShadow dx="${p.dx}" dy="${p.dy}" stdDeviation="${p.blur}" flood-color="${p.color}" flood-opacity="${p.opacity}"/>` },
  innerShadow: { params: { dx: 3, dy: 3, blur: 3, opacity: 0.6, color: '#000000' }, build: (p) => `<feComponentTransfer in="SourceAlpha"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer><feGaussianBlur stdDeviation="${p.blur}"/><feOffset dx="${p.dx}" dy="${p.dy}" result="offsetblur"/><feFlood flood-color="${p.color}" flood-opacity="${p.opacity}"/><feComposite in2="offsetblur" operator="in"/><feComposite in2="SourceAlpha" operator="in"/><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode/></feMerge>` },
  glow: { params: { blur: 5, color: '#ffd400', opacity: 0.9 }, build: (p) => `<feGaussianBlur in="SourceAlpha" stdDeviation="${p.blur}" result="b"/><feFlood flood-color="${p.color}" flood-opacity="${p.opacity}"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge>` },
  grayscale: { params: { amount: 1 }, build: (p) => `<feColorMatrix type="saturate" values="${fmt(1 - p.amount, 3)}"/>` },
  sepia: { params: { amount: 1 }, build: (p) => { const a = p.amount; const m = [0.393 + 0.607 * (1 - a), 0.769 - 0.769 * (1 - a), 0.189 - 0.189 * (1 - a), 0, 0, 0.349 - 0.349 * (1 - a), 0.686 + 0.314 * (1 - a), 0.168 - 0.168 * (1 - a), 0, 0, 0.272 - 0.272 * (1 - a), 0.534 - 0.534 * (1 - a), 0.131 + 0.869 * (1 - a), 0, 0, 0, 0, 0, 1, 0]; return `<feColorMatrix type="matrix" values="${m.map((v) => fmt(v, 3)).join(' ')}"/>`; } },
  invert: { params: {}, build: () => '<feComponentTransfer><feFuncR type="table" tableValues="1 0"/><feFuncG type="table" tableValues="1 0"/><feFuncB type="table" tableValues="1 0"/></feComponentTransfer>' },
  saturate: { params: { amount: 2 }, build: (p) => `<feColorMatrix type="saturate" values="${p.amount}"/>` },
  hueRotate: { params: { angle: 90 }, build: (p) => `<feColorMatrix type="hueRotate" values="${p.angle}"/>` },
  brightness: { params: { amount: 1.3 }, build: (p) => `<feComponentTransfer><feFuncR type="linear" slope="${p.amount}"/><feFuncG type="linear" slope="${p.amount}"/><feFuncB type="linear" slope="${p.amount}"/></feComponentTransfer>` },
  contrast: { params: { amount: 1.5 }, build: (p) => { const i = fmt(-(0.5 * p.amount) + 0.5, 3); return `<feComponentTransfer><feFuncR type="linear" slope="${p.amount}" intercept="${i}"/><feFuncG type="linear" slope="${p.amount}" intercept="${i}"/><feFuncB type="linear" slope="${p.amount}" intercept="${i}"/></feComponentTransfer>`; } },
  noise: { params: { frequency: 0.8, amount: 0.35 }, build: (p) => `<feTurbulence type="fractalNoise" baseFrequency="${p.frequency}" numOctaves="3" result="n"/><feColorMatrix in="n" type="saturate" values="0" result="g"/><feComposite in="g" in2="SourceGraphic" operator="in" result="m"/><feComponentTransfer in="m" result="t"><feFuncA type="linear" slope="${p.amount}"/></feComponentTransfer><feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="t"/></feMerge>` },
  emboss: { params: { depth: 2 }, build: (p) => `<feConvolveMatrix order="3" kernelMatrix="${-p.depth} ${-p.depth / 2} 0 ${-p.depth / 2} 1 ${p.depth / 2} 0 ${p.depth / 2} ${p.depth}" preserveAlpha="true"/>` },
  roughen: { params: { scale: 6, frequency: 0.04 }, build: (p) => `<feTurbulence type="turbulence" baseFrequency="${p.frequency}" numOctaves="2" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="${p.scale}" xChannelSelector="R" yChannelSelector="G"/>` },
  pixelate: { params: { size: 6 }, build: (p) => `<feFlood x="${p.size / 2}" y="${p.size / 2}" height="1" width="1"/><feComposite width="${p.size}" height="${p.size}"/><feTile result="a"/><feComposite in="SourceGraphic" in2="a" operator="in"/><feMorphology operator="dilate" radius="${p.size / 2}"/>` },
  outline: { params: { width: 2, color: '#000000' }, build: (p) => `<feMorphology in="SourceAlpha" operator="dilate" radius="${p.width}" result="d"/><feFlood flood-color="${p.color}"/><feComposite in2="d" operator="in" result="o"/><feMerge><feMergeNode in="o"/><feMergeNode in="SourceGraphic"/></feMerge>` },
};

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];

/** The filter effect of an element: { kind, params } or null (a filter it did not get here: { kind: 'custom' }). */
export function filterOf(el, svg) {
  const id = refId(ownStyle(el, 'filter'));
  if (!id) return null;
  const f = byId(svg, id);
  if (!f) return null;
  const data = f.dataset?.msvFilter;
  if (!data) return { kind: 'custom', id };
  try { const parsed = JSON.parse(data); return { kind: parsed.kind, params: { ...FILTERS[parsed.kind]?.params, ...parsed.params }, id }; } catch { return { kind: 'custom', id }; }
}

/** Gives the element this effect (its own <filter>, replaced on every change); kind null removes it. */
export function setFilter(el, svg, kind, params = {}) {
  const old = filterOf(el, svg);
  if (old && old.kind !== 'custom') {
    const f = byId(svg, old.id);
    if (f && usersOf(svg, old.id).length <= 1) f.remove();
  }
  if (!kind) { setStyle(el, 'filter', ''); return null; }
  const spec = FILTERS[kind];
  if (!spec) return null;
  const values = { ...spec.params, ...params };
  const f = create('filter', { id: uniqueId(svg, `filter-${kind}-`), x: '-30%', y: '-30%', width: '160%', height: '160%', 'color-interpolation-filters': 'sRGB' });
  f.innerHTML = spec.build(values);
  // innerHTML on an SVG element in an HTML page makes SVG elements (the HTML parser's foreign content rules).
  f.dataset.msvFilter = JSON.stringify({ kind, params: values });
  ensureDefs(svg).appendChild(f);
  setStyle(el, 'filter', `url(#${f.id})`);
  return f;
}

/** Removes defs nothing refers to (gradients, patterns, markers, filters, clip paths, masks, symbols). Returns how many. */
export function removeUnusedDefs(svg) {
  let removed = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    const text = new XMLSerializer().serializeToString(svg);
    let any = false;
    for (const el of [...svg.querySelectorAll('defs > *')]) {
      if (!el.id || ['style', 'script'].includes(el.localName)) continue;
      const refs = text.split(`#${el.id}`).length - 1;
      if (refs === 0) { el.remove(); removed += 1; any = true; }
    }
    if (!any) break;
  }
  return removed;
}

export { setHref };
