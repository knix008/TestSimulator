// Connectors: paths drawn by the connector tool between two objects (data-msv-from / data-msv-to
// hold their ids, data-msv-connector the style). After every change their ends are put back on the
// edges of the objects, so a connector follows the shapes it joins. An end that is not attached
// keeps its point.
import { docBounds, docMatrix } from './ops.js';
import { apply, invert } from './geom.js';
import { byId } from './svgdoc.js';
import { normalize } from './pathdata.js';
import { connectorPath, edgePoint } from './shapes.js';

/** The first and last points of a path in document coordinates. */
function ends(path, svg) {
  const segments = normalize(path.getAttribute('d') ?? '');
  const points = segments.filter((s) => s.type !== 'Z' && Number.isFinite(s.x)).map((s) => ({ x: s.x, y: s.y }));
  if (points.length < 2) return null;
  const m = docMatrix(path, svg);
  return [apply(m, points[0]), apply(m, points[points.length - 1])];
}

/** Draws one connector again between its objects (document coordinates in, its own space out). */
export function routeConnector(path, svg) {
  const from = byId(svg, path.dataset.msvFrom);
  const to = byId(svg, path.dataset.msvTo);
  if (!from && !to) return false;
  const current = ends(path, svg);
  if (!current) return false;
  const boxA = from && from !== path ? docBounds(from, svg) : null;
  const boxB = to && to !== path ? docBounds(to, svg) : null;
  const centre = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const targetB = boxB ? centre(boxB) : current[1];
  const targetA = boxA ? centre(boxA) : current[0];
  const a = boxA ? edgePoint(boxA, targetB) : current[0];
  const b = boxB ? edgePoint(boxB, targetA) : current[1];
  const back = invert(docMatrix(path, svg));
  const d = connectorPath(apply(back, a), apply(back, b), path.dataset.msvConnector || 'straight');
  if (d === path.getAttribute('d')) return false;
  path.setAttribute('d', d);
  return true;
}

/** Every connector of the drawing follows its objects; how many moved. */
export function updateConnectors(svg) {
  let moved = 0;
  for (const path of svg.querySelectorAll('path[data-msv-connector]')) if (routeConnector(path, svg)) moved += 1;
  return moved;
}
