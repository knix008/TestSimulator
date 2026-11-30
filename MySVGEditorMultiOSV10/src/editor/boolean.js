// Path operations that need real curve geometry: union, difference, intersection, exclusion,
// division and cut of shapes, simplify, smooth and flatten. The Rust core does the maths
// (crates/svgcore/src/geometry.rs, run as WebAssembly through rustcore.js): curves flattened finely,
// combined robustly, smooth curves fitted back. The paths go in and come out in document coordinates.
import { normalize, serialize, transformSegments } from './pathdata.js';
import { docMatrix, parentMatrix, shapeSegments, documentOrder } from './ops.js';
import { invert } from './geom.js';
import { uniqueId } from './svgdoc.js';
import { call } from './rustcore.js';

/** The element's outline in document coordinates and its fill rule. */
function operandOf(el, svg) {
  const rule = (el.getAttribute('fill-rule') || el.style?.fillRule || '').trim();
  return { d: serialize(transformSegments(shapeSegments(el), docMatrix(el, svg)), 6), evenodd: rule === 'evenodd' };
}

export const BOOLEAN_OPS = ['union', 'difference', 'intersection', 'exclusion', 'division', 'cut'];

/**
 * union · difference (the top shape cut out of the one below) · intersection · exclusion ·
 * division (the bottom shape cut into pieces by the top one) · cut (the bottom outline cut, open).
 * The result keeps the style of the bottom shape (as Inkscape does). Returns the resulting paths.
 */
export async function booleanOp(op, els, svg) {
  const ordered = documentOrder(els).filter((el) => shapeSegments(el));
  if (ordered.length < 2) throw new Error('needTwo');
  return place(call('boolean', { op, operands: ordered.map((el) => operandOf(el, svg)) }), ordered, ordered[0], svg);
}

/**
 * The knife: each shape cut along the blade (points in document coordinates) by the Rust core. A cut
 * shape is replaced by its pieces (each with the shape's style, a path); shapes the blade does not cut
 * in two stay as they are. Returns { pieces, cut } — the new paths and how many shapes were cut.
 */
export function knifeOp(els, blade, svg) {
  const result = call('knife', { shapes: els.map((el) => operandOf(el, svg)), blade: blade.map((p) => [p.x, p.y]) });
  const pieces = [];
  let cut = 0;
  els.forEach((el, i) => {
    if ((result[i]?.length ?? 0) < 2) return;
    cut += 1;
    pieces.push(...place(result[i], [el], el, svg));
  });
  return { pieces, cut };
}

/** The resulting path data (document coordinates) as paths in the bottom shape's place and style. */
function place(results, ordered, bottom, svg) {
  const out = [];
  // The results are in document coordinates; they go into the bottom shape's parent space.
  const inv = invert(parentMatrix(bottom, svg));
  results.filter((d) => d && d.trim()).forEach((d, i) => {
    // Later pieces copy the first one — a <path> — not the bottom element (a <circle> or <rect>
    // copy would ignore its d and stay the whole shape).
    const path = i === 0 ? toPathElement(bottom, svg) : out[0].cloneNode(false);
    path.setAttribute('d', serialize(transformSegments(normalize(d), inv), 3));
    path.removeAttribute('transform');
    if (i > 0) { path.id = uniqueId(svg, 'path'); out[out.length - 1].after(path); }
    out.push(path);
  });
  for (const el of ordered) if (!out.includes(el) && el !== bottom) el.remove();
  if (!out.length) bottom.remove();
  return out;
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

/** Fewer nodes, the same look within `tolerance`. */
export async function simplifyPath(el, svg, tolerance = 2.5) {
  return reshape(el, svg, 'simplify', tolerance);
}

/** Every corner made smooth. */
export async function smoothPath(el, svg) {
  return reshape(el, svg, 'smooth', 0);
}

/** Curves made into short straight lines. */
export async function flattenPath(el, svg, flatness = 0.5) {
  return reshape(el, svg, 'flatten', flatness);
}

async function reshape(el, svg, kind, tolerance) {
  const segs = shapeSegments(el);
  if (!segs) return el;
  const d = call('reshape', { kind, d: serialize(transformSegments(segs, docMatrix(el, svg)), 6), tolerance });
  const path = toPathElement(el, svg);
  // The result is in document coordinates; the path (its transform dropped) lives in its parent's space.
  path.setAttribute('d', serialize(transformSegments(normalize(d), invert(parentMatrix(path, svg))), 3));
  path.removeAttribute('transform');
  return path;
}
