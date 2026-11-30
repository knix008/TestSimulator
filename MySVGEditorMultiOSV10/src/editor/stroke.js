// Stroke to path: the area a stroke paints, as a filled shape. The outline is flattened into short
// straight pieces; each piece becomes a rectangle as wide as the stroke and each corner a disc
// (round joins and caps) or nothing (butt), and paper.js unites them. The result takes the stroke's
// colour as its fill; the original keeps its fill (a second shape below) when it had one.
import { normalize, serialize, transformSegments, flatten } from './pathdata.js';
import { docMatrix, parentMatrix, shapeSegments } from './ops.js';
import { invert, determinant } from './geom.js';
import { ownStyle, computedStyle, paintOf, setStyle } from './style.js';
import { uniqueId } from './svgdoc.js';

let scope = null;
async function paper() {
  if (scope) return scope;
  const mod = await import('paper/dist/paper-core.js');
  const lib = mod.default ?? mod;
  scope = new lib.PaperScope();
  scope.setup(new scope.Size(1, 1));
  scope.settings.insertItems = false;
  return scope;
}

/** Unites a list of paper items pairwise (a balanced tree keeps it fast). */
function uniteAll(items) {
  let list = items.filter(Boolean);
  while (list.length > 1) {
    const next = [];
    for (let i = 0; i < list.length; i += 2) next.push(list[i + 1] ? list[i].unite(list[i + 1], { insert: false }) : list[i]);
    list = next;
  }
  return list[0] ?? null;
}

export async function strokeOutline(el, svg) {
  const stroke = paintOf(el, 'stroke', svg);
  if (stroke.type === 'none' || stroke.type === 'unset') return null;
  const p = await paper();
  const m = docMatrix(el, svg);
  const width = (parseFloat(ownStyle(el, 'stroke-width') || computedStyle(el, 'stroke-width') || '1') || 1) * Math.sqrt(Math.abs(determinant(m)));
  const half = width / 2;
  const round = (ownStyle(el, 'stroke-linejoin') || 'miter') !== 'bevel';
  const roundCap = (ownStyle(el, 'stroke-linecap') || 'butt') === 'round';
  const squareCap = (ownStyle(el, 'stroke-linecap') || 'butt') === 'square';
  const pieces = [];
  for (const sub of flatten(transformSegments(shapeSegments(el), m), 12)) {
    const pts = sub.points.filter((q, i, arr) => i === 0 || Math.hypot(q.x - arr[i - 1].x, q.y - arr[i - 1].y) > 1e-6);
    if (sub.closed && pts.length > 1) pts.push(pts[0]);
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]; const b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const nx = (-(b.y - a.y) / len) * half; const ny = ((b.x - a.x) / len) * half;
      let ax = a.x; let ay = a.y; let bx = b.x; let by = b.y;
      if (squareCap && !sub.closed) {
        const ux = ((b.x - a.x) / len) * half; const uy = ((b.y - a.y) / len) * half;
        if (i === 1) { ax -= ux; ay -= uy; }
        if (i === pts.length - 1) { bx += ux; by += uy; }
      }
      pieces.push(new p.Path({ segments: [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]], closed: true, insert: false }));
      const inner = i < pts.length - 1 || sub.closed;
      if ((inner && round) || (!inner && roundCap)) pieces.push(new p.Path.Circle({ center: [b.x, b.y], radius: half, insert: false }));
      if (i === 1 && !sub.closed && roundCap) pieces.push(new p.Path.Circle({ center: [a.x, a.y], radius: half, insert: false }));
    }
  }
  const area = uniteAll(pieces);
  if (!area) return null;
  const outline = document.createElementNS(el.namespaceURI, 'path');
  outline.id = uniqueId(svg, 'path');
  const d = serialize(transformSegments(normalize(area.pathData ?? ''), invert(parentMatrix(el, svg))), 3);
  outline.setAttribute('d', d);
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
