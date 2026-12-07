// More drawing tools for the sketch editor (src/view/sketcher.js asks this table first): B-splines by control
// points (open and periodic), the polyline with its line / tangent arc / perpendicular arc segments, the rounded
// rectangle, the arc of hyperbola and the ellipse by its axis. Each tool: place(editor, pending, done) after every
// click, preview(editor, pending, cursor, line, circle) for the rubber band, finish(editor) on Enter / Esc.
import { byId } from '../cad/sketch.js';
import { addSpline } from '../cad/sketchtools.js';
import { addBSpline, addRoundedRectangle, addHyperbolaArc, addEllipseByAxis, polylineSegment, hyperbolaPoint } from '../cad/sketch-parity.js';

export const EXTRA_TOOLS = new Map();
/**
 * What the sketch view shows besides the geometry (the same for every sketch while the program runs): full circles
 * over arcs, the B-spline information (degree, control polygon, curvature comb, knot multiplicities, pole weights)
 * and which kind of geometry is drawn on top (the first of `order`).
 */
export const SKETCH_DISPLAY = { arcOverlay: false, bs: { degree: false, polygon: true, comb: false, knots: false, weights: false }, order: ['normal', 'construction', 'external'] };
export const RENDER_KINDS = ['normal', 'construction', 'external'];

/** Polyline segment modes, in the order the mode key steps through them. */
export const POLYLINE_MODES = ['line', 'tangentArc', 'perpendicularArc'];

function bsplineTool(periodic) {
  return {
    place(ed) { ed.render(); return undefined; },
    preview(ed, P, c, line) {
      const pts = [...P, c];
      for (let i = 1; i < pts.length; i++) line(pts[i - 1], pts[i]);
      if (periodic && pts.length > 2) line(pts.at(-1), pts[0]);
    },
    finish(ed) {
      const need = periodic ? 3 : 2;
      if (ed.pending.length < need) { if (ed.pending.length) { ed.pending = []; ed.render(); return true; } return false; }
      const ids = ed.pending.map((q) => ed.pointAt(q));
      // Inner control points are helpers (construction); the ends of an open curve are real ends.
      ids.forEach((id, i) => { const p = byId(ed.sketch, id); if (p && (periodic || (i > 0 && i < ids.length - 1)) && !p.standalone) p.construction = true; });
      const e = addBSpline(ed.sketch, ed.pending.map((q) => [q.x, q.y]), { degree: ed.bsplineDegree ?? 3, periodic, ids });
      ed.pending = [];
      ed.selection = [e.id];
      ed.solve(); ed.commit('op.spline');
      return true;
    },
  };
}
EXTRA_TOOLS.set('bspline', bsplineTool(false));
EXTRA_TOOLS.set('bsplinePeriodic', bsplineTool(true));

// A periodic spline by interpolation: through every clicked point and closed smoothly (Enter or Esc closes it).
EXTRA_TOOLS.set('splinePeriodic', {
  place(ed) { ed.render(); return undefined; },
  preview(ed, P, c, line) {
    const pts = [...P, c];
    for (let i = 1; i < pts.length; i++) line(pts[i - 1], pts[i]);
    if (pts.length > 2) line(pts.at(-1), pts[0]);
  },
  finish(ed) {
    if (ed.pending.length < 3) { if (ed.pending.length) { ed.pending = []; ed.render(); return true; } return false; }
    const ids = ed.pending.map((q) => ed.pointAt(q));
    const e = addSpline(ed.sketch, ed.pending.map((q) => [q.x, q.y]), { ids, closed: true });
    ed.pending = [];
    ed.selection = [e.id];
    ed.solve(); ed.commit('op.spline');
    return true;
  },
});

EXTRA_TOOLS.set('polyline', {
  place(ed, P) {
    if (P.length === 1) { ed.polyEnd = ed.pointAt(P[0]); ed.render(); return undefined; }
    const q = P.at(-1);
    if (!ed.polyEnd || !byId(ed.sketch, ed.polyEnd)) { ed.polyEnd = ed.pointAt(q); ed.pending = [q]; ed.render(); return undefined; }
    const r = polylineSegment(ed.sketch, ed.polyEnd, [q.x, q.y], ed.polylineMode ?? 'line');
    // Clicking an existing point closes the chain on it.
    if (q.kind === 'point' && q.id !== r.end) {
      for (const k of ['p1', 'p2']) if (r.entity[k] === r.end) r.entity[k] = q.id;
      ed.sketch.entities = ed.sketch.entities.filter((x) => x.id !== r.end);
      ed.polyEnd = null; ed.pending = [];
    } else { ed.polyEnd = r.end; ed.pending = [q]; }
    ed.solve(); ed.commit('op.line');
    return undefined;
  },
  preview(ed, P, c, line, circle) {
    if (!P.length) return;
    const a = P.at(-1);
    if ((ed.polylineMode ?? 'line') === 'line') { line(a, c); return; }
    // An arc's preview: a circle piece through the start and the cursor (bulging to the left of the chord).
    const mx = (a.x + c.x) / 2; const my = (a.y + c.y) / 2; const d = Math.hypot(c.x - a.x, c.y - a.y);
    if (d < 1e-9) return;
    const nx = -(c.y - a.y) / d; const ny = (c.x - a.x) / d;
    const cx = mx + nx * d * 0.25; const cy = my + ny * d * 0.25;
    const r = Math.hypot(a.x - cx, a.y - cy);
    let a0 = Math.atan2(a.y - cy, a.x - cx); let a1 = Math.atan2(c.y - cy, c.x - cx);
    if (a1 < a0) [a0, a1] = [a1, a0];
    if (a1 - a0 > Math.PI) { const t = a0; a0 = a1; a1 = t + 2 * Math.PI; }
    circle(cx, cy, r, a0, a1);
  },
  finish(ed) {
    if (!ed.polyEnd && !ed.pending.length) return false;
    ed.polyEnd = null; ed.pending = []; ed.render();
    return true;
  },
});

EXTRA_TOOLS.set('roundedRect', {
  place(ed, P, done) {
    if (P.length < 2) { ed.render(); return undefined; }
    const [a, b] = P;
    const r = ed.roundedRadius ?? Math.max(1e-3, 0.2 * Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y)));
    if (Math.abs(b.x - a.x) < 1e-6 || Math.abs(b.y - a.y) < 1e-6) { ed.pending = []; ed.render(); return undefined; }
    addRoundedRectangle(ed.sketch, a.x, a.y, b.x, b.y, Math.min(r, 0.49 * Math.min(Math.abs(b.x - a.x), Math.abs(b.y - a.y))));
    return done('op.rectangle');
  },
  preview(ed, P, c, line) {
    if (P.length !== 1) return;
    const a = P[0];
    line(a, { x: c.x, y: a.y }); line({ x: c.x, y: a.y }, c); line(c, { x: a.x, y: c.y }); line({ x: a.x, y: c.y }, a);
  },
});

/** The hyperbola of a centre, a vertex and a point on the curve: { a, b, rot, t } or null. */
export function hyperbolaFrom(c, v, q) {
  const a = Math.hypot(v.x - c.x, v.y - c.y);
  if (a < 1e-9) return null;
  const rot = Math.atan2(v.y - c.y, v.x - c.x);
  const dx = q.x - c.x; const dy = q.y - c.y;
  const x = dx * Math.cos(rot) + dy * Math.sin(rot); const y = -dx * Math.sin(rot) + dy * Math.cos(rot);
  if (x <= a * 1.0001) return null;
  const t = Math.acosh(x / a);
  const b = Math.abs(y) / Math.sinh(t);
  if (!(b > 1e-9)) return null;
  return { a, b, rot, t };
}

EXTRA_TOOLS.set('hyperbolaArc', {
  place(ed, P, done) {
    if (P.length < 3) { ed.render(); return undefined; }
    const h = hyperbolaFrom(P[0], P[1], P[2]);
    // The third point must lie beyond the vertex (on the hyperbola's side): otherwise it is asked again.
    if (!h) { ed.pending = P.slice(0, 2); ed.render(); return undefined; }
    addHyperbolaArc(ed.sketch, [P[0].x, P[0].y], h.a, h.b, h.rot, -h.t, h.t);
    return done('op.conic');
  },
  preview(ed, P, c, line) {
    if (P.length === 1) line(P[0], c);
    if (P.length !== 2) return;
    line(P[0], P[1]);
    const h = hyperbolaFrom(P[0], P[1], c);
    if (!h) return;
    let prev = null;
    for (let i = 0; i <= 32; i++) {
      const [x, y] = hyperbolaPoint([P[0].x, P[0].y], h.a, h.b, h.rot, -h.t + (2 * h.t * i) / 32);
      if (prev) line(prev, { x, y });
      prev = { x, y };
    }
  },
});

EXTRA_TOOLS.set('ellipseAxis', {
  place(ed, P, done) {
    if (P.length < 3) { ed.render(); return undefined; }
    addEllipseByAxis(ed.sketch, [P[0].x, P[0].y], [P[1].x, P[1].y], [P[2].x, P[2].y]);
    return done('op.ellipse');
  },
  preview(ed, P, c, line, circle) {
    if (P.length === 1) line(P[0], c);
    if (P.length !== 2) return;
    line(P[0], P[1]);
    const cx = (P[0].x + P[1].x) / 2; const cy = (P[0].y + P[1].y) / 2;
    circle(cx, cy, Math.hypot(c.x - cx, c.y - cy));
  },
});
