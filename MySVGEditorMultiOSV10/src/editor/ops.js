// Object operations on live SVG elements: where an element is in document (root user) coordinates,
// its bounds there, transforming it (written as a transform, or baked into the geometry when that
// is exact), and the Object / Path menu: group, ungroup, order, align, distribute, flip, rotate,
// duplicate, object to path, combine, break apart, clip, mask, clone, symbol, text content.
import { IDENTITY, multiply, compose, invert, apply, parseTransform, transformString, isIdentity, isAxisAligned, determinant, translate, scaleAt, rotate as rotateM, boundsOfPoints, unionRect, rectCorners, fmt, rectCenter } from './geom.js';
import { normalize, serialize, transformSegments, segmentsBounds, rectPath, ellipsePath, polyPath, parsePoints, pointsString, toNodes, fromNodes } from './pathdata.js';
import { GRAPHIC_TAGS, SVG_NS, create, uniqueId, ensureDefs, isLayer, isGraphic, refId, byId, hrefOf, setHref, XLINK_NS, labelOf, setLabel, SODIPODI_NS } from './svgdoc.js';
import { ownStyle, setStyle, paintOf } from './style.js';

const num = (el, name, d = 0) => { const v = parseFloat(el.getAttribute(name)); return Number.isFinite(v) ? v : d; };

// ───────────────────────── matrices of elements

/** The element's own transform attribute as a matrix. */
export const localMatrix = (el) => parseTransform(el.getAttribute('transform'));

/** Element user space → root user space (viewBox units): its transform and all its ancestors' (below the root). */
export function docMatrix(el, svg) {
  const chain = [];
  for (let e = el; e && e !== svg; e = e.parentElement) {
    chain.unshift(localMatrix(e));
    // A nested <svg> or <symbol> instance: its x / y move its content.
    if (e.localName === 'svg' && e.parentElement && e !== svg) chain.unshift(translate(num(e, 'x'), num(e, 'y')));
  }
  return compose(...chain);
}

/** The space an element's transform is written in (its parent's doc matrix). */
export const parentMatrix = (el, svg) => (el.parentElement && el.parentElement !== svg ? docMatrix(el.parentElement, svg) : { ...IDENTITY });

// ───────────────────────── geometry of shapes

/** A basic shape's outline as normalized path segments in its own user space (null for text, image, use, g). */
export function shapeSegments(el) {
  switch (el.localName) {
    case 'path': return normalize(el.getAttribute('d') ?? '');
    case 'rect': {
      const rx = el.hasAttribute('rx') ? num(el, 'rx') : num(el, 'ry');
      const ry = el.hasAttribute('ry') ? num(el, 'ry') : rx;
      return rectPath(num(el, 'x'), num(el, 'y'), num(el, 'width'), num(el, 'height'), rx, ry);
    }
    case 'circle': return ellipsePath(num(el, 'cx'), num(el, 'cy'), num(el, 'r'), num(el, 'r'));
    case 'ellipse': return ellipsePath(num(el, 'cx'), num(el, 'cy'), num(el, 'rx'), num(el, 'ry'));
    case 'line': return polyPath([{ x: num(el, 'x1'), y: num(el, 'y1') }, { x: num(el, 'x2'), y: num(el, 'y2') }], false);
    case 'polyline': return polyPath(parsePoints(el.getAttribute('points')), false);
    case 'polygon': return polyPath(parsePoints(el.getAttribute('points')), true);
    default: return null;
  }
}

function safeBBox(el) {
  try {
    const b = el.getBBox();
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  } catch {
    return null;
  }
}

/** The bounds of an element in document coordinates (exact for shapes, the box of the box for the rest). Null when it draws nothing. */
export function docBounds(el, svg) {
  const m = docMatrix(el, svg);
  const segs = shapeSegments(el);
  if (segs) {
    if (!segs.length) return null;
    return segmentsBounds(transformSegments(segs, m));
  }
  if (el.localName === 'g' || el.localName === 'a' || el.localName === 'switch') {
    let box = null;
    for (const child of el.children) if (isGraphic(child) && child.style?.display !== 'none' && child.getAttribute('display') !== 'none') box = unionRect(box, docBounds(child, svg));
    return box;
  }
  const b = safeBBox(el);
  if (!b || (!b.width && !b.height && el.localName !== 'text')) return b && (b.width || b.height) ? boundsOfPoints(rectCorners(b).map((p) => apply(m, p))) : null;
  return boundsOfPoints(rectCorners(b).map((p) => apply(m, p)));
}

/** The visual bounds: the geometric bounds grown by half the stroke width (when it has a stroke). */
export function visualBounds(el, svg) {
  const b = docBounds(el, svg);
  if (!b) return null;
  const stroke = paintOf(el, 'stroke', svg);
  if (stroke.type === 'none' || stroke.type === 'unset' || el.localName === 'g') return b;
  const w = parseFloat(ownStyle(el, 'stroke-width') || getComputedStyle(el).strokeWidth) || 1;
  const s = Math.sqrt(Math.abs(determinant(docMatrix(el, svg)))) || 1;
  const h = (w * s) / 2;
  return { x: b.x - h, y: b.y - h, width: b.width + 2 * h, height: b.height + 2 * h };
}

export function boundsOf(els, svg, visual = false) {
  let box = null;
  for (const el of els) box = unionRect(box, visual ? visualBounds(el, svg) : docBounds(el, svg));
  return box;
}

// ───────────────────────── transforming

/** Does a paint server / clip / filter of the element live in its user space (then moving the geometry would leave it behind)? */
function usesUserSpace(el, svg) {
  for (const prop of ['fill', 'stroke', 'clip-path', 'mask', 'filter']) {
    const id = refId(ownStyle(el, prop));
    if (!id) continue;
    const ref = byId(svg, id);
    if (!ref) continue;
    if (['clip-path', 'mask'].includes(prop)) return true;
    if (ref.getAttribute('gradientUnits') === 'userSpaceOnUse' || ref.getAttribute('patternUnits') === 'userSpaceOnUse' || ref.getAttribute('filterUnits') === 'userSpaceOnUse') return true;
  }
  return false;
}

/**
 * Writes the element's new local matrix: into its geometry when that is exact and allowed
 * (`optimize`), else as a transform. `scaleStroke` keeps the stroke as wide as it looks.
 */
export function setLocalMatrix(el, m, svg, { optimize = true, scaleStroke = true, precision = 3 } = {}) {
  const old = localMatrix(el);
  const tag = el.localName;
  const canBake = optimize && !usesUserSpace(el, svg) && !el.querySelector?.('textPath');
  const strokeFix = () => {
    // Before, the stroke looked |det(old)|^½ times its width; afterwards (no transform) 1×.
    const factor = Math.sqrt(Math.abs(determinant(scaleStroke ? m : old)));
    const own = ownStyle(el, 'stroke-width');
    if (Math.abs(factor - 1) < 1e-6) return;
    const w = parseFloat(own || '1');
    if (own || paintOf(el, 'stroke', svg).type === 'color') setStyle(el, 'stroke-width', fmt(w * factor, 4));
  };
  const setTransform = (matrix) => {
    const text = transformString(matrix);
    if (text) el.setAttribute('transform', text); else el.removeAttribute('transform');
  };
  if (canBake) {
    if (tag === 'path') {
      el.setAttribute('d', serialize(transformSegments(normalize(el.getAttribute('d') ?? ''), m), precision));
      strokeFix(); el.removeAttribute('transform'); return;
    }
    if (tag === 'polygon' || tag === 'polyline') {
      el.setAttribute('points', pointsString(parsePoints(el.getAttribute('points')).map((p) => apply(m, p)), precision));
      strokeFix(); el.removeAttribute('transform'); return;
    }
    if (tag === 'line') {
      const a = apply(m, { x: num(el, 'x1'), y: num(el, 'y1') });
      const b = apply(m, { x: num(el, 'x2'), y: num(el, 'y2') });
      el.setAttribute('x1', fmt(a.x, precision)); el.setAttribute('y1', fmt(a.y, precision)); el.setAttribute('x2', fmt(b.x, precision)); el.setAttribute('y2', fmt(b.y, precision));
      strokeFix(); el.removeAttribute('transform'); return;
    }
    if (isAxisAligned(m)) {
      if (tag === 'rect' || tag === 'image' || tag === 'use' || tag === 'foreignObject') {
        const x = num(el, 'x'); const y = num(el, 'y');
        const w = tag === 'use' && !el.hasAttribute('width') ? null : num(el, 'width');
        const h = tag === 'use' && !el.hasAttribute('height') ? null : num(el, 'height');
        if (tag !== 'use' || (Math.abs(m.a - 1) < 1e-9 && Math.abs(m.d - 1) < 1e-9)) {
          if (tag === 'rect' || m.a > 0 && m.d > 0) {
            const p = apply(m, { x, y });
            const q = apply(m, { x: x + (w ?? 0), y: y + (h ?? 0) });
            el.setAttribute('x', fmt(Math.min(p.x, q.x), precision)); el.setAttribute('y', fmt(Math.min(p.y, q.y), precision));
            if (w !== null) el.setAttribute('width', fmt(Math.abs(q.x - p.x), precision));
            if (h !== null) el.setAttribute('height', fmt(Math.abs(q.y - p.y), precision));
            if (tag === 'rect') {
              if (el.hasAttribute('rx')) el.setAttribute('rx', fmt(num(el, 'rx') * Math.abs(m.a), precision));
              if (el.hasAttribute('ry')) el.setAttribute('ry', fmt(num(el, 'ry') * Math.abs(m.d), precision));
              strokeFix();
            }
            el.removeAttribute('transform');
            return;
          }
        }
      }
      if (tag === 'ellipse' || (tag === 'circle' && Math.abs(Math.abs(m.a) - Math.abs(m.d)) < 1e-9)) {
        const c = apply(m, { x: num(el, 'cx'), y: num(el, 'cy') });
        el.setAttribute('cx', fmt(c.x, precision)); el.setAttribute('cy', fmt(c.y, precision));
        if (tag === 'circle') el.setAttribute('r', fmt(num(el, 'r') * Math.abs(m.a), precision));
        else { el.setAttribute('rx', fmt(num(el, 'rx') * Math.abs(m.a), precision)); el.setAttribute('ry', fmt(num(el, 'ry') * Math.abs(m.d), precision)); }
        strokeFix(); el.removeAttribute('transform'); return;
      }
      if (tag === 'text' && Math.abs(m.a - 1) < 1e-9 && Math.abs(m.d - 1) < 1e-9) {
        // A moved text: every x / y in it moves.
        for (const t of [el, ...el.querySelectorAll('tspan')]) {
          for (const [name, d] of [['x', m.e], ['y', m.f]]) {
            if (!t.hasAttribute(name)) { if (t === el) t.setAttribute(name, fmt(d, precision)); continue; }
            t.setAttribute(name, String(t.getAttribute(name)).trim().split(/[\s,]+/).map((v) => fmt(Number(v) + d, precision)).join(' '));
          }
        }
        el.removeAttribute('transform');
        return;
      }
    }
  }
  setTransform(m);
}

/** Applies a document-space matrix T to each element (move, scale, rotate, skew as the user sees it). */
export function transformElements(els, T, svg, options) {
  for (const el of els) {
    const P = parentMatrix(el, svg);
    const L = localMatrix(el);
    const m = compose(invert(P), T, P, L);
    setLocalMatrix(el, m, svg, options);
  }
}

export const moveElements = (els, dx, dy, svg, options) => transformElements(els, translate(dx, dy), svg, options);

/** Writes the transform back without baking (keeps numbers tidy). */
export function applyMatrixOnly(el, m) {
  const text = transformString(m);
  if (text) el.setAttribute('transform', text); else el.removeAttribute('transform');
}

/** Bakes an element's own transform into its geometry where exact ("Apply transform"). */
export function bakeTransform(el, svg, options) {
  const m = localMatrix(el);
  if (isIdentity(m)) return false;
  if (el.localName === 'g') {
    // A group's transform goes to its children.
    for (const child of [...el.children]) {
      if (!isGraphic(child)) continue;
      setLocalMatrix(child, multiply(m, localMatrix(child)), svg, options);
    }
    el.removeAttribute('transform');
    return true;
  }
  setLocalMatrix(el, m, svg, options);
  return el.getAttribute('transform') !== transformString(m);
}

// ───────────────────────── order and structure

/** Sorted in document order (the first is the lowest). */
export function documentOrder(els) {
  return [...els].sort((a, b) => (a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}

/** Copies the ids of a subtree to free ones (and fixes references inside it). */
export function freshIds(root, svg) {
  const map = new Map();
  for (const el of [root, ...root.querySelectorAll('[id]')]) {
    if (!el.id) continue;
    const id = uniqueId(svg, el.id.replace(/[-_]?\d+$/, '') || el.localName);
    map.set(el.id, id);
    el.id = id;
    // Reserve it so the next unique id differs.
    el.setAttribute('id', id);
  }
  if (!map.size) return;
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      let v = attr.value;
      let changed = false;
      for (const [from, to] of map) {
        if (v.includes(`#${from}`)) { v = v.split(`url(#${from})`).join(`url(#${to})`); if (v === `#${from}`) v = `#${to}`; changed = true; }
      }
      if (changed) attr.value = v;
    }
  }
}

export function duplicate(els, svg, offset = 0) {
  const out = [];
  for (const el of documentOrder(els)) {
    const copy = el.cloneNode(true);
    const anchor = out.length ? out[out.length - 1] : null;
    el.parentNode.insertBefore(copy, (anchor && anchor.parentNode === el.parentNode ? anchor : el).nextSibling);
    // Labels say what was copied; ids are new.
    freshIds(copy, svg);
    out.push(copy);
  }
  if (offset) moveElements(out, offset, offset, svg);
  return out;
}

export function removeElements(els) {
  for (const el of els) el.remove();
}

export function raise(els) {
  for (const el of documentOrder(els).reverse()) {
    let next = el.nextElementSibling;
    while (next && !isGraphic(next)) next = next.nextElementSibling;
    if (next && !els.includes(next)) next.after(el);
  }
}

export function lower(els) {
  for (const el of documentOrder(els)) {
    let prev = el.previousElementSibling;
    while (prev && !isGraphic(prev)) prev = prev.previousElementSibling;
    if (prev && !els.includes(prev)) prev.before(el);
  }
}

export function raiseToTop(els) {
  for (const el of documentOrder(els)) el.parentNode.appendChild(el);
}

export function lowerToBottom(els) {
  for (const el of documentOrder(els).reverse()) {
    // After the defs / namedview / metadata at the top of the parent.
    let target = el.parentNode.firstElementChild;
    while (target && !isGraphic(target)) target = target.nextElementSibling;
    if (target && target !== el) target.before(el);
  }
}

/** Puts elements into a new group (in the parent of the topmost one); their look does not change. */
export function group(els, svg) {
  const ordered = documentOrder(els);
  const top = ordered[ordered.length - 1];
  const parent = top.parentNode;
  const g = create('g', { id: uniqueId(svg, 'g') });
  parent.insertBefore(g, top.nextSibling);
  const P = parent === svg ? { ...IDENTITY } : docMatrix(parent, svg);
  for (const el of ordered) {
    const m = el.parentNode === parent ? localMatrix(el) : multiply(invert(P), docMatrix(el, svg));
    g.appendChild(el);
    applyMatrixOnly(el, m);
  }
  return g;
}

const INHERITED = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'letter-spacing', 'visibility', 'paint-order'];

/** Takes a group apart: its transform and style go to its children (opacity multiplies). Returns the children. */
export function ungroup(g, svg) {
  if (g.localName !== 'g' && g.localName !== 'a') return [];
  const m = localMatrix(g);
  const style = {};
  for (const prop of INHERITED) { const v = ownStyle(g, prop); if (v) style[prop] = v; }
  const opacity = parseFloat(ownStyle(g, 'opacity') || '1');
  const extra = { filter: ownStyle(g, 'filter'), 'clip-path': ownStyle(g, 'clip-path'), mask: ownStyle(g, 'mask') };
  const kids = [...g.children];
  const out = [];
  for (const child of kids) {
    g.parentNode.insertBefore(child, g);
    if (!isGraphic(child)) continue;
    applyMatrixOnly(child, multiply(m, localMatrix(child)));
    for (const [prop, v] of Object.entries(style)) if (!ownStyle(child, prop)) setStyle(child, prop, v);
    if (opacity < 1) setStyle(child, 'opacity', fmt(opacity * parseFloat(ownStyle(child, 'opacity') || '1'), 4));
    for (const [prop, v] of Object.entries(extra)) if (v && !ownStyle(child, prop) && prop === 'filter') setStyle(child, prop, v);
    out.push(child);
  }
  g.remove();
  return out;
}

// ───────────────────────── align and distribute

/**
 * Moves elements so their edges / centres line up with `target` (a box in doc coordinates):
 * mode left | hcenter | right | top | vcenter | bottom. `each`: align each one (true) or the selection as a whole.
 */
export function align(els, mode, target, svg, { asGroup = false, visual = false, options } = {}) {
  const boxes = els.map((el) => (visual ? visualBounds(el, svg) : docBounds(el, svg)));
  const whole = asGroup ? boundsOf(els, svg, visual) : null;
  els.forEach((el, i) => {
    const b = whole ?? boxes[i];
    if (!b) return;
    let dx = 0; let dy = 0;
    if (mode === 'left') dx = target.x - b.x;
    else if (mode === 'hcenter') dx = target.x + target.width / 2 - (b.x + b.width / 2);
    else if (mode === 'right') dx = target.x + target.width - (b.x + b.width);
    else if (mode === 'top') dy = target.y - b.y;
    else if (mode === 'vcenter') dy = target.y + target.height / 2 - (b.y + b.height / 2);
    else if (mode === 'bottom') dy = target.y + target.height - (b.y + b.height);
    if (dx || dy) moveElements([el], dx, dy, svg, options);
  });
}

/** Spreads elements evenly: lefts | hcenters | rights | hgaps | tops | vcenters | bottoms | vgaps. */
export function distribute(els, mode, svg, { visual = false, options } = {}) {
  if (els.length < 3 && !mode.endsWith('gaps')) return;
  if (els.length < 2) return;
  const items = els.map((el) => ({ el, b: visual ? visualBounds(el, svg) : docBounds(el, svg) })).filter((i) => i.b);
  const horizontal = mode.startsWith('h') || ['lefts', 'rights'].includes(mode);
  const key = { lefts: (b) => b.x, hcenters: (b) => b.x + b.width / 2, rights: (b) => b.x + b.width, tops: (b) => b.y, vcenters: (b) => b.y + b.height / 2, bottoms: (b) => b.y + b.height, hgaps: (b) => b.x, vgaps: (b) => b.y }[mode];
  items.sort((p, q) => key(p.b) - key(q.b));
  if (mode === 'hgaps' || mode === 'vgaps') {
    const size = (b) => (horizontal ? b.width : b.height);
    const first = items[0].b;
    const last = items[items.length - 1].b;
    const span = horizontal ? last.x + last.width - first.x : last.y + last.height - first.y;
    const gap = (span - items.reduce((s, i) => s + size(i.b), 0)) / (items.length - 1);
    let at = horizontal ? first.x : first.y;
    for (const item of items) {
      const d = at - (horizontal ? item.b.x : item.b.y);
      if (Math.abs(d) > 1e-9) moveElements([item.el], horizontal ? d : 0, horizontal ? 0 : d, svg, options);
      at += size(item.b) + gap;
    }
    return;
  }
  const a = key(items[0].b);
  const z = key(items[items.length - 1].b);
  items.forEach((item, i) => {
    const want = a + ((z - a) * i) / (items.length - 1);
    const d = want - key(item.b);
    if (Math.abs(d) > 1e-9) moveElements([item.el], horizontal ? d : 0, horizontal ? 0 : d, svg, options);
  });
}

export function flip(els, axis, svg, center, options) {
  const box = boundsOf(els, svg);
  if (!box) return;
  const c = center ?? rectCenter(box);
  transformElements(els, axis === 'h' ? scaleAt(-1, 1, c.x, c.y) : scaleAt(1, -1, c.x, c.y), svg, options);
}

export function rotateElements(els, deg, svg, center, options) {
  const box = boundsOf(els, svg);
  if (!box) return;
  const c = center ?? rectCenter(box);
  transformElements(els, rotateM(deg, c.x, c.y), svg, options);
}

// ───────────────────────── paths

/** Copies the presentation of one element to another (everything but geometry and id). */
const GEOMETRY = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2', 'points', 'd', 'pathLength']);

/** A shape (rect, circle, ellipse, line, polyline, polygon) turned into an equal <path>. Returns the path (or the element unchanged). */
export function toPath(el, svg, precision = 3) {
  const segs = shapeSegments(el);
  if (!segs || el.localName === 'path') return el;
  const path = document.createElementNS(SVG_NS, 'path');
  for (const attr of el.attributes) if (!GEOMETRY.has(attr.name)) path.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  path.setAttribute('d', serialize(segs, precision));
  el.replaceWith(path);
  if (!path.id) path.id = uniqueId(svg, 'path');
  return path;
}

/** One path from several (in the space of the first): its subpaths are all of theirs. */
export function combine(els, svg, precision = 3) {
  const ordered = documentOrder(els).map((el) => toPath(el, svg, precision)).filter((el) => el.localName === 'path');
  if (ordered.length < 2) return ordered[0] ?? null;
  const target = ordered[ordered.length - 1];
  const inv = invert(docMatrix(target, svg));
  const parts = [];
  for (const el of ordered) {
    const segs = normalize(el.getAttribute('d') ?? '');
    parts.push(...(el === target ? segs : transformSegments(segs, multiply(inv, docMatrix(el, svg)))));
  }
  target.setAttribute('d', serialize(parts, precision));
  for (const el of ordered) if (el !== target) el.remove();
  return target;
}

/** Each subpath of a path as a path of its own. Returns the new paths. */
export function breakApart(el, svg, precision = 3) {
  const path = toPath(el, svg, precision);
  if (path.localName !== 'path') return [path];
  const subs = toNodes(path.getAttribute('d') ?? '');
  if (subs.length < 2) return [path];
  const out = [];
  subs.forEach((sub, i) => {
    const piece = i === 0 ? path : path.cloneNode(false);
    piece.setAttribute('d', serialize(fromNodes([sub]), precision));
    if (i > 0) { piece.id = uniqueId(svg, 'path'); out[out.length - 1].after(piece); }
    out.push(piece);
  });
  return out;
}

// ───────────────────────── clip and mask

/**
 * The topmost selected element becomes the clip (or mask) of the others: it moves into a
 * <clipPath> / <mask> in <defs>, placed in the target's user space.
 */
export function setClip(els, svg, kind = 'clip') {
  const ordered = documentOrder(els);
  if (ordered.length < 2) return null;
  const shape = ordered.pop();
  let targets = ordered;
  if (targets.length > 1) targets = [group(targets, svg)];
  const target = targets[0];
  const defs = ensureDefs(svg);
  const holder = create(kind === 'mask' ? 'mask' : 'clipPath', { id: uniqueId(svg, kind === 'mask' ? 'mask' : 'clipPath') });
  if (kind === 'clip') holder.setAttribute('clipPathUnits', 'userSpaceOnUse');
  else holder.setAttribute('maskUnits', 'userSpaceOnUse');
  // The clip content is in the target's user space (its transform included).
  const m = multiply(invert(docMatrix(target, svg)), docMatrix(shape, svg));
  holder.appendChild(shape);
  applyMatrixOnly(shape, m);
  if (kind === 'mask') {
    // A mask needs extent: a huge region in user space.
    holder.setAttribute('x', '-100000'); holder.setAttribute('y', '-100000'); holder.setAttribute('width', '200000'); holder.setAttribute('height', '200000');
  }
  defs.appendChild(holder);
  setStyle(target, kind === 'mask' ? 'mask' : 'clip-path', `url(#${holder.id})`);
  return target;
}

/** The clip (or mask) of each element comes back as an object above it. Returns the freed shapes. */
export function releaseClip(els, svg, kind = 'clip') {
  const prop = kind === 'mask' ? 'mask' : 'clip-path';
  const out = [];
  for (const el of els) {
    const id = refId(ownStyle(el, prop));
    if (!id) continue;
    const holder = byId(svg, id);
    setStyle(el, prop, '');
    if (!holder) continue;
    const m = docMatrix(el, svg);
    const P = parentMatrix(el, svg);
    for (const child of [...holder.children]) {
      // Inside the clipPath / mask isGraphic says no (not drawn there); what matters is the tag.
      if (!GRAPHIC_TAGS.has(child.localName)) continue;
      el.after(child);
      applyMatrixOnly(child, multiply(invert(P), multiply(m, localMatrix(child))));
      out.push(child);
    }
    if (!svg.querySelector(`[clip-path*="#${id}"], [mask*="#${id}"], [style*="#${id}"]`)) holder.remove();
  }
  return out;
}

// ───────────────────────── clones and symbols

export function makeClone(el, svg) {
  if (!el.id) el.id = uniqueId(svg, el.localName);
  const use = create('use', { id: uniqueId(svg, 'use') });
  setHref(use, `#${el.id}`);
  el.after(use);
  return use;
}

/** A <use> replaced by a real copy of what it shows. */
export function unlinkClone(use, svg) {
  if (use.localName !== 'use') return use;
  const source = byId(svg, refId(hrefOf(use)));
  if (!source) return use;
  let copy;
  const shift = translate(num(use, 'x'), num(use, 'y'));
  if (source.localName === 'symbol') {
    copy = create('g');
    for (const child of source.children) copy.appendChild(child.cloneNode(true));
  } else copy = source.cloneNode(true);
  freshIds(copy, svg);
  for (const attr of use.attributes) {
    if (['x', 'y', 'width', 'height', 'href', 'transform', 'id'].includes(attr.localName)) continue;
    if (!copy.hasAttribute(attr.name)) copy.setAttribute(attr.name, attr.value);
  }
  use.replaceWith(copy);
  applyMatrixOnly(copy, compose(localMatrix(use), shift, source.localName === 'symbol' ? IDENTITY : localMatrix(source)));
  if (labelOf(use)) setLabel(copy, labelOf(use));
  return copy;
}

/** The selection as a <symbol> in <defs>, shown where it was by a <use>. */
export function toSymbol(els, svg, title = '') {
  const ordered = documentOrder(els);
  const top = ordered[ordered.length - 1];
  const parent = top.parentNode;
  const P = parent === svg ? { ...IDENTITY } : docMatrix(parent, svg);
  const symbol = create('symbol', { id: uniqueId(svg, 'symbol') });
  if (title) setLabel(symbol, title);
  const use = create('use', { id: uniqueId(svg, 'use') });
  top.after(use);
  setHref(use, `#${symbol.id}`);
  for (const el of ordered) {
    const m = el.parentNode === parent ? localMatrix(el) : multiply(invert(P), docMatrix(el, svg));
    symbol.appendChild(el);
    applyMatrixOnly(el, m);
  }
  ensureDefs(svg).appendChild(symbol);
  return use;
}

// ───────────────────────── text

/** The text of a <text> as lines (each tspan with its own line role / x is a line). */
export function textLines(el) {
  const lines = [...el.children].filter((c) => c.localName === 'tspan' && (c.getAttribute('sodipodi:role') === 'line' || c.getAttributeNS(SODIPODI_NS, 'role') === 'line' || c.hasAttribute('dy') || c.hasAttribute('y')));
  if (lines.length) return lines.map((t) => t.textContent);
  const path = el.querySelector('textPath');
  if (path) return [path.textContent];
  return [el.textContent];
}

/** Sets the text: one line → plain text; several → a tspan per line (x and dy so they stack). */
export function setTextLines(el, lines, lineHeight = 1.25) {
  const path = el.querySelector('textPath');
  if (path) { path.textContent = lines.join(' '); return; }
  const x = el.getAttribute('x') ?? '0';
  // Keep the style of the first tspan (bold, colour …) on every line.
  const firstSpan = el.querySelector('tspan');
  const spanStyle = firstSpan?.getAttribute('style') ?? '';
  while (el.firstChild) el.firstChild.remove();
  if (lines.length <= 1) { el.textContent = lines[0] ?? ''; return; }
  lines.forEach((line, i) => {
    const t = create('tspan', { x, dy: i ? `${lineHeight}em` : '0' });
    t.setAttributeNS(SODIPODI_NS, 'sodipodi:role', 'line');
    if (spanStyle) t.setAttribute('style', spanStyle);
    t.textContent = line || ' ';
    el.appendChild(t);
  });
}

/** Puts a text on a path (the text keeps its style; the path is referenced). */
export function putOnPath(text, path, svg) {
  if (!path.id) path.id = uniqueId(svg, 'path');
  const content = textLines(text).join(' ');
  while (text.firstChild) text.firstChild.remove();
  const tp = create('textPath', { startOffset: '0' });
  setHref(tp, `#${path.id}`);
  tp.textContent = content;
  text.appendChild(tp);
  text.removeAttribute('x');
  text.removeAttribute('y');
  // The text now lives in the path's space.
  applyMatrixOnly(text, multiply(invert(parentMatrix(text, svg)), docMatrix(path, svg)));
  return text;
}

export function removeFromPath(text) {
  const tp = text.querySelector('textPath');
  if (!tp) return text;
  const content = tp.textContent;
  tp.remove();
  text.textContent = content;
  text.setAttribute('x', '0');
  text.setAttribute('y', '0');
  return text;
}

export { XLINK_NS };
