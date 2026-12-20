// Strokes turned into curves of another type that follow the line they drew.
import { fitStroke } from './curveedit.js';
import { setCurveType } from './haircurves.js';
import { become, carrySel, picked } from './gpenciledit.js';
import { asCurves, kindOf, needed, offLine, pickPoints, walked } from './gpencilstroke.js';

/** As few curve points as stay within `error` of a stroke of straight pieces. */
export function fitted(s, error) {
  if (s.points.length < 2) return { ...s, kind: 'BEZIER', handles: s.points.map((p) => [[...p], [...p]]), ht: s.points.map(() => ['ALIGN', 'ALIGN']) };
  const knots = fitStroke(s.points, { error, corner: Math.PI, cyclic: Boolean(s.cyclic), refit: false });
  const out = pickPoints(s, knots.map((k) => k.at));
  return { ...out, kind: 'BEZIER', points: knots.map((k) => [...k.co]), handles: knots.map((k) => k.h.map((h) => [...h])), ht: knots.map(() => ['ALIGN', 'ALIGN']) };
}
/** A stroke as another type that keeps its course: straight pieces are walked, bent ones fitted within `error`. */
export function convertStroke(s, kind, error) {
  const was = kindOf(s);
  if (was === kind) return s;
  const bezier = () => { if (was === 'BEZIER') return s; if (was === 'POLY') return fitted(s, error); return asCurves([{ ...s, sel: s.points.map(() => 1) }], (part) => setCurveType(part, 'BEZIER'))[0]; };
  if (kind === 'BEZIER') return bezier();
  if (kind === 'NURBS') return nurbsOf(bezier());
  const line = walked(s);
  if (kind === 'POLY') return line;
  const n = line.points.length;
  const at = (i) => line.points[i % n];
  const keep = needed(s.cyclic ? n + 1 : n, error, (a, b, i) => offLine(at(i), at(a), at(b)));
  return { ...pickPoints(line, line.points.map((_, i) => i).filter((i) => keep[i])), kind: 'CATMULL_ROM' };
}
/** A Bézier stroke's points and handles as the control points of one that draws the same. */
export function nurbsOf(s) {
  const n = s.points.length;
  const out = pickPoints(s, Array.from({ length: n * 3 }, (_, i) => Math.floor(i / 3)));
  for (const key of ['handles', 'ht']) delete out[key];
  return { ...out, kind: 'NURBS', order: 4, knots: 2, points: s.points.flatMap((p, i) => [[...(s.handles?.[i][0] ?? p)], [...p], [...(s.handles?.[i][1] ?? p)]]) };
}
/** Changes all selected strokes. */
export function fitStrokes(strokes, kind, error) {
  let hit = 0;
  for (const s of strokes) {
    if (!picked(s)) continue;
    hit++;
    become(s, carrySel(s, (t) => convertStroke(t, kind, error)));
  }
  return hit;
}
