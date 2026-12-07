// Shape work for the last Part commands: what a picked face / edge / vertex is (Shape info), raising the
// tolerances of a shape (Set tolerance), the persistent X / Y / Z section cut and curve networks (edges only).
import { subElement } from '../core/document.js';
import { circleOfEdge } from './advanced.js';

const vec = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);
const r6 = (x) => Math.round(x * 1e6) / 1e6 || 0; // (no -0)
const v6 = (p) => vec(p).map(r6);

const KINDS = { vertex: 'TopAbs_VERTEX', edge: 'TopAbs_EDGE', face: 'TopAbs_FACE' };

/** The largest tolerance of a shape's vertices, edges or faces. */
export function maxTolerance(R, shape, kind = 'vertex') {
  const oc = R.getOC();
  return oc.BRep_Tool.MaxTolerance(shape.wrapped, oc.TopAbs_ShapeEnum[KINDS[kind]]);
}

/**
 * Closes the gaps of a shape up to `tolerance` (Set tolerance, before a boolean): its faces are sewn again at
 * that tolerance, a closed result becomes a solid. (This kernel build has no way to write a tolerance value
 * directly; sewing gives the edges and vertices the tolerance the gaps need.)
 */
export function sewAtTolerance(R, shape, tolerance) {
  const oc = R.getOC();
  const faces = shape.faces ?? [];
  if (!faces.length) return shape.clone();
  const sew = new oc.BRepBuilderAPI_Sewing(Math.max(1e-7, tolerance), true, true, true, false);
  for (const f of faces) sew.Add(f.wrapped);
  sew.Perform(new oc.Message_ProgressRange());
  let out = R.cast(sew.SewedShape());
  sew.delete();
  if (out.wrapped.ShapeType() === oc.TopAbs_ShapeEnum.TopAbs_SHELL) {
    try { let solid = R.makeSolid([out]); if (R.measureVolume(solid) < 0) solid = R.cast(solid.wrapped.Reversed()); out = solid; } catch { /* an open shell stays a shell */ }
  }
  return out;
}

/** What a sub-shape is: kind, geometry type, size and place (for Shape info). */
export function subShapeInfo(R, shape, sub) {
  const el = subElement(shape, sub);
  if (!el) return null;
  const kind = /^Face/.test(sub) ? 'face' : /^Edge/.test(sub) ? 'edge' : 'vertex';
  const info = { sub, kind };
  if (kind === 'vertex') { const p = R.getOC().BRep_Tool.Pnt(el.wrapped); info.point = [p.X(), p.Y(), p.Z()].map(r6); p.delete?.(); return info; }
  info.type = el.geomType ?? 'UNKNOWN';
  if (kind === 'face') {
    try { info.area = r6(R.measureArea(el)); } catch { /* none */ }
    try { info.center = vec(el.center).map(r6); } catch { /* none */ }
    try { const n = vec(el.normalAt()); const l = Math.hypot(...n) || 1; info.normal = n.map((x) => r6(x / l)); } catch { /* none */ }
    if (/CYLIND|CONE|SPHERE|TORUS/.test(info.type)) {
      try { const circle = el.edges.find((e) => e.geomType === 'CIRCLE'); if (circle) info.radius = r6(circleOfEdge(circle).radius); } catch { /* none */ }
    }
  } else {
    try { info.length = r6(R.measureLength(el)); } catch { /* none */ }
    try { info.start = v6(el.startPoint); info.end = v6(el.endPoint); } catch { /* none */ }
    if (info.type === 'CIRCLE') { const c = circleOfEdge(el); info.center = c.centre.map(r6); info.radius = r6(c.radius); info.axis = c.normal.map(r6); }
  }
  try { const [lo, hi] = el.boundingBox.bounds; info.box = { min: lo.map(r6), max: hi.map(r6) }; } catch { /* none */ }
  return info;
}

/**
 * Section cut: the shapes with the parts beyond each active plane taken away (X, Y and Z planes at their
 * offsets; flip takes the other side). → a compound of what is left (booleans close the cut faces).
 */
export function sectionCut(R, shapes, cuts) {
  if (!shapes.length) return null;
  let lo = [Infinity, Infinity, Infinity]; let hi = [-Infinity, -Infinity, -Infinity];
  for (const s of shapes) { const [a, b] = s.boundingBox.bounds; lo = lo.map((v, i) => Math.min(v, a[i])); hi = hi.map((v, i) => Math.max(v, b[i])); }
  const pad = Math.max(1, ...hi.map((v, i) => v - lo[i])) * 0.5 + 1;
  const big0 = lo.map((v) => v - pad); const big1 = hi.map((v) => v + pad);
  const tools = [];
  ['x', 'y', 'z'].forEach((axis, i) => {
    const c = cuts[axis];
    if (!c?.on) return;
    const a = [...big0]; const b = [...big1];
    if (c.flip) b[i] = c.offset; else a[i] = c.offset;
    if (b[i] - a[i] > 1e-9) tools.push(R.makeBox(a, b));
  });
  const out = shapes.map((s) => { let r = s.clone(); for (const t of tools) r = r.cut(t.clone()); return r; });
  return out.length === 1 ? out[0] : R.makeCompound(out);
}

/** A curve network: copies of the given edges as one compound (no faces). */
export function curveNet(R, edges) {
  const list = edges.filter(Boolean).map((e) => e.clone());
  if (!list.length) return null;
  return list.length === 1 ? list[0] : R.makeCompound(list);
}

/** Every edge of a shape (a curve network from an imported file keeps only these). */
export function edgesOf(shape) {
  try { return shape.edges ?? []; } catch { return []; }
}
