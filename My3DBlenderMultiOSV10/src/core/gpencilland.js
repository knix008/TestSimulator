// Where a place on the screen lands when something is drawn: on a plane, on a surface, or as deep as a line nearby.
import { strokesAt } from './gpencil.js';
import { layerHidden } from './gpencildata.js';
import { onto, planeOf } from './gpencilplane.js';
import { nextSurface } from './gpencilsurface.js';
import { worldMatrix } from './doc.js';

/** Where new drawing goes, as the drawing settings of the document say. */
export const DRAW_SETTINGS = { placement: 'CURSOR', plane: 'VIEW', offset: 0.15, strokeTarget: 'STROKE' };
export const drawSettings = (doc) => ({ ...DRAW_SETTINGS, ...(doc.drawing ?? {}) });

/**
 * { at(x, y, given), middle, scale }: the place in the drawing's space under a pixel; the middle of the plane drawn on; how much longer a length is in the
 * scene than in the drawing.
 */
export function newPlaces(ctx, obj, view) {
  const set = drawSettings(ctx.doc);
  const matrix = worldMatrix(ctx.doc, obj);
  const scale = Math.cbrt(Math.abs(matrix.determinant())) || 1;
  const lies = set.placement;
  let plane = planeOf(ctx, { obj, type: set.plane === 'SURFACE' ? 'VIEW' : set.plane, lies, matrix, view });
  const facing = (origin) => ({ origin, normal: view.toward });
  // A plane seen from its edge is nothing to draw on.
  const seen = (p) => { const { direction } = view.ray(view.width / 2, view.height / 2); return Math.abs(direction.reduce((n, x, k) => n + x * p.normal[k], 0)) > 0.02; };
  if (!seen(plane)) plane = facing(plane.origin);
  const surface = lies === 'SURFACE' ? nextSurface(ctx, obj, view, set.offset / scale) : null;
  let started = false;
  const start = (x, y) => {
    started = true;
    if (lies !== 'STROKE') return;
    // As deep as the nearest place of what is drawn already.
    let [near, best] = [60, null];
    const layers = obj.data.layers.filter((l) => !layerHidden(obj.data, l));
    for (const l of layers) for (const s of strokesAt(l, ctx.doc.frame)) {
      const last = s.points.length - 1;
      s.points.forEach((p, i) => { if (set.strokeTarget === 'ENDS' ? i > 0 && i < last : set.strokeTarget === 'FIRST' && i) return; const q = view.project(p); const d = Math.hypot(q[0] - x, q[1] - y); if (q[2] > 0 && d < near) { near = d; best = p; } });
    }
    if (best) plane = { origin: best, normal: plane.normal };
  };
  return {
    scale,
    get middle() { return plane.origin; },
    at(x, y, given = null) {
      if (given) return [...given];
      if (!started) start(x, y);
      const hit = surface?.(x, y);
      // Past the edge of a surface the line goes on at the depth it had.
      if (hit) { plane = facing(hit); return hit; }
      const p = onto(plane, view.ray(x, y));
      return p && view.project(p)[2] > 0 ? p : onto(facing(plane.origin), view.ray(x, y)) ?? [...plane.origin];
    },
  };
}
