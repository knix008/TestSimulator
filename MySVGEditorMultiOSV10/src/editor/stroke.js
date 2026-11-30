// Stroke to path: the area a stroke paints, as a filled shape. The Rust core outlines the stroke
// (crates/svgcore/src/geometry.rs: i_overlay's stroke offsetting with the stroke's joins, caps and
// miter limit, smooth curves fitted back). The result takes the stroke's colour as its fill; the
// original keeps its fill (a second shape below) when it had one.
import { normalize, serialize, transformSegments } from './pathdata.js';
import { docMatrix, parentMatrix, shapeSegments } from './ops.js';
import { invert, determinant } from './geom.js';
import { ownStyle, computedStyle, paintOf, setStyle } from './style.js';
import { uniqueId } from './svgdoc.js';
import { call } from './rustcore.js';

export async function strokeOutline(el, svg) {
  const stroke = paintOf(el, 'stroke', svg);
  if (stroke.type === 'none' || stroke.type === 'unset') return null;
  const m = docMatrix(el, svg);
  const width = (parseFloat(ownStyle(el, 'stroke-width') || computedStyle(el, 'stroke-width') || '1') || 1) * Math.sqrt(Math.abs(determinant(m)));
  const join = ownStyle(el, 'stroke-linejoin') || computedStyle(el, 'stroke-linejoin') || 'miter';
  const cap = ownStyle(el, 'stroke-linecap') || computedStyle(el, 'stroke-linecap') || 'butt';
  const miterLimit = parseFloat(ownStyle(el, 'stroke-miterlimit') || computedStyle(el, 'stroke-miterlimit') || '4') || 4;
  const d = call('strokeOutline', { request: { d: serialize(transformSegments(shapeSegments(el), m), 6), width, join, cap, miterLimit } });
  if (!d) return null;
  const outline = document.createElementNS(el.namespaceURI, 'path');
  outline.id = uniqueId(svg, 'path');
  outline.setAttribute('d', serialize(transformSegments(normalize(d), invert(parentMatrix(el, svg))), 3));
  return finish(el, svg, outline, stroke);
}

/** The outline takes the stroke's paint as its fill and goes above the original. */
function finish(el, svg, outline, stroke) {
  outline.setAttribute('fill', stroke.type === 'color' ? stroke.color : ownStyle(el, 'stroke'));
  const so = ownStyle(el, 'stroke-opacity');
  if (so) outline.setAttribute('fill-opacity', so);
  const opacity = ownStyle(el, 'opacity');
  if (opacity) outline.setAttribute('opacity', opacity);
  el.after(outline);
  // The original stays as the fill below (without its stroke), or goes when it had no fill.
  if (paintOf(el, 'fill', svg).type === 'none') el.remove();
  else { setStyle(el, 'stroke', 'none'); }
  return outline;
}
