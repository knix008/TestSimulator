// Path operations that need real curve geometry: union, difference, intersection, exclusion and
// division of shapes, simplify, smooth and flatten. paper.js (loaded on first use, no canvas
// needed) does the curve maths; the paths go in and come out in document coordinates.
import { normalize, serialize, transformSegments } from './pathdata.js';
import { docMatrix, parentMatrix, shapeSegments, documentOrder } from './ops.js';
import { invert } from './geom.js';
import { uniqueId } from './svgdoc.js';

let paperScope = null;
async function paper() {
  if (paperScope) return paperScope;
  const mod = await import('paper/dist/paper-core.js');
  const lib = mod.default ?? mod;
  const scope = new lib.PaperScope();
  scope.setup(new scope.Size(1, 1));
  scope.settings.insertItems = false;
  paperScope = scope;
  return scope;
}

/** The element's outline as a paper path item, in document coordinates (null for text, images …). */
function itemOf(scope, el, svg) {
  const segs = shapeSegments(el);
  if (!segs?.length) return null;
  const d = serialize(transformSegments(segs, docMatrix(el, svg)), 6);
  const item = scope.PathItem.create(d);
  const rule = (el.getAttribute('fill-rule') || el.style?.fillRule || '').trim();
  if (rule === 'evenodd') item.fillRule = 'evenodd';
  return item;
}

export const BOOLEAN_OPS = ['union', 'difference', 'intersection', 'exclusion', 'division', 'cut'];

/**
 * union · difference (the top shape cut out of the one below) · intersection · exclusion ·
 * division (the bottom shape cut into pieces by the top one) · cut (the bottom outline cut, open).
 * The result keeps the style of the bottom shape (as Inkscape does). Returns the resulting paths.
 */
export async function booleanOp(op, els, svg) {
  const scope = await paper();
  const ordered = documentOrder(els).filter((el) => shapeSegments(el));
  if (ordered.length < 2) throw new Error('needTwo');
  const items = ordered.map((el) => itemOf(scope, el, svg));
  const bottom = ordered[0];
  let results;
  if (op === 'union') {
    let acc = items[0];
    for (const item of items.slice(1)) acc = acc.unite(item, { insert: false });
    results = [acc];
  } else if (op === 'intersection') {
    let acc = items[0];
    for (const item of items.slice(1)) acc = acc.intersect(item, { insert: false });
    results = [acc];
  } else if (op === 'exclusion') {
    let acc = items[0];
    for (const item of items.slice(1)) acc = acc.exclude(item, { insert: false });
    results = [acc];
  } else if (op === 'difference') {
    // Everything above is cut out of the bottom shape.
    let acc = items[0];
    for (const item of items.slice(1)) acc = acc.subtract(item, { insert: false });
    results = [acc];
  } else if (op === 'division') {
    const top = items[items.length - 1];
    const inside = items[0].intersect(top, { insert: false });
    const outside = items[0].subtract(top, { insert: false });
    results = [...split(outside), ...split(inside)];
  } else if (op === 'cut') {
    const top = items[items.length - 1];
    const res = items[0].divide(top, { insert: false, trace: false });
    results = split(res);
  } else throw new Error(`unknown operation ${op}`);
  const out = [];
  // The results are in document coordinates; they go into the bottom shape's parent space.
  const inv = invert(parentMatrix(bottom, svg));
  results.filter((r) => r && !r.isEmpty?.()).forEach((r, i) => {
    const path = i === 0 ? toPathElement(bottom, svg) : bottom.cloneNode(false);
    path.setAttribute('d', serialize(transformSegments(normalize(r.pathData ?? ''), inv), 3));
    path.removeAttribute('transform');
    if (i > 0) { path.id = uniqueId(svg, 'path'); out[out.length - 1].after(path); }
    out.push(path);
  });
  for (const el of ordered) if (!out.includes(el) && el !== bottom) el.remove();
  if (!out.length) bottom.remove();
  return out;
}

function split(item) {
  if (!item) return [];
  if (item.className === 'CompoundPath') return item.children.map((c) => c.clone({ insert: false }));
  return [item];
}

/** The bottom element as a <path> (shapes are replaced) to receive the result. */
function toPathElement(el, svg) {
  if (el.localName === 'path') return el;
  const path = document.createElementNS(el.namespaceURI, 'path');
  for (const attr of el.attributes) if (!['x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2', 'points'].includes(attr.name)) path.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  el.replaceWith(path);
  if (!path.id) path.id = uniqueId(svg, 'path');
  return path;
}

/** Fewer nodes, the same look within `tolerance` (paper's curve fitting). */
export async function simplifyPath(el, svg, tolerance = 2.5) {
  return reshape(el, svg, (item) => { forEachPath(item, (p) => { if (p.segments.length > 2) p.simplify(tolerance); }); return item; });
}

/** Every corner made smooth. */
export async function smoothPath(el, svg) {
  return reshape(el, svg, (item) => { forEachPath(item, (p) => p.smooth({ type: 'catmull-rom', factor: 0.5 })); return item; });
}

/** Curves made into short straight lines. */
export async function flattenPath(el, svg, flatness = 0.5) {
  return reshape(el, svg, (item) => { forEachPath(item, (p) => p.flatten(flatness)); return item; });
}

function forEachPath(item, fn) {
  if (item.className === 'CompoundPath') item.children.forEach(fn); else fn(item);
}

async function reshape(el, svg, fn) {
  const scope = await paper();
  const segs = shapeSegments(el);
  if (!segs) return el;
  const m = docMatrix(el, svg);
  const item = scope.PathItem.create(serialize(transformSegments(segs, m), 6));
  const result = fn(item);
  const path = toPathElement(el, svg);
  // The result is in document coordinates; the path (its transform dropped) lives in its parent's space.
  path.setAttribute('d', serialize(transformSegments(normalize(result.pathData ?? ''), invert(parentMatrix(path, svg))), 3));
  path.removeAttribute('transform');
  return path;
}
