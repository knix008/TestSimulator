// Shape helpers on the kernel (replicad + its OpenCASCADE module) that several workbenches share:
// solids from points and faces, cones and wedges (no primitive for them in this build), sub-elements by
// name, measured values, BREP text in and out.
import { codeError } from './document.js';
import { frameOf, placeShape, vnorm, vcross, vlen, vsub } from './placement.js';

/** A planar face through points (a closed polygon). */
export function polygonFace(R, points) {
  // replicad's makePolygon already fills the closed polygon.
  return R.makePolygon(points.map((p) => [p[0], p[1], p[2] ?? 0]));
}

/** A solid bounded by planar polygons: points [[x,y,z]] and faces [[i, j, k, …]] (any orientation). */
export function polyhedron(R, points, faces) {
  const oc = R.getOC();
  const sew = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
  let n = 0;
  for (const f of faces) {
    const pts = f.map((i) => points[i]);
    // Skip faces that collapsed (wedges with a zero-width top).
    let area = 0;
    for (let i = 1; i + 1 < pts.length; i++) area += vlen(vcross(vsub(pts[i], pts[0]), vsub(pts[i + 1], pts[0])));
    if (area < 1e-12) continue;
    const dedup = pts.filter((p, i) => vlen(vsub(p, pts[(i + 1) % pts.length])) > 1e-9);
    if (dedup.length < 3) continue;
    sew.Add(polygonFace(R, dedup).wrapped);
    n++;
  }
  if (n < 4) throw codeError('kernel', 'polyhedron');
  sew.Perform(new oc.Message_ProgressRange());
  const shell = R.cast(sew.SewedShape());
  sew.delete();
  let solid = R.makeSolid([shell]);
  if (R.measureVolume(solid) < 0) solid = R.cast(solid.wrapped.Reversed());
  return solid;
}

/** A cone or truncated cone along +Z from the origin (r1 at the bottom, r2 at the top; either may be 0). */
export function makeCone(R, r1, r2, height, angle = 360) {
  if (!(height > 0) || (r1 <= 0 && r2 <= 0)) throw codeError('badValue', 'cone');
  const pts = [[0, 0], [Math.max(0, r1), 0], [Math.max(0, r2), height], [0, height]].filter((p, i, a) => i === 0 || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 1e-9);
  return revolveProfileXZ(R, pts, angle);
}

/** A solid of revolution about +Z from a closed profile in the XZ plane given as [[r, z], …]. */
export function revolveProfileXZ(R, rz, angle = 360) {
  const face = polygonFace(R, rz.map(([r, z]) => [r, 0, z]));
  return revolveFace(R, face, [0, 0, 0], [0, 0, 1], angle);
}

/** Revolves a face (or wire / edge for a surface) about an axis by an angle in degrees. */
export function revolveFace(R, shape, center, axis, angle = 360) {
  const oc = R.getOC();
  const ax = new oc.gp_Ax1(new oc.gp_Pnt(...center), new oc.gp_Dir(...vnorm(axis)));
  const full = Math.abs(angle) >= 360 - 1e-9;
  const mk = full ? new oc.BRepPrimAPI_MakeRevol(shape.wrapped, ax, false) : new oc.BRepPrimAPI_MakeRevol(shape.wrapped, ax, (angle * Math.PI) / 180, false);
  const out = R.cast(mk.Shape());
  mk.delete(); ax.delete();
  return out;
}

/** Extrudes (sweeps along a straight vector) a face, wire or edge. */
export function prism(R, shape, vector) {
  const oc = R.getOC();
  const v = new oc.gp_Vec(...vector);
  const mk = new oc.BRepPrimAPI_MakePrism(shape.wrapped, v, false, true);
  const out = R.cast(mk.Shape());
  mk.delete(); v.delete();
  return out;
}

/** A wedge (the box with a slanted top of the classic wedge primitive). */
export function makeWedge(R, p) {
  const { Xmin, Ymin, Zmin, X2min, Z2min, Xmax, Ymax, Zmax, X2max, Z2max } = p;
  if (!(Ymax > Ymin)) throw codeError('badValue', 'wedge');
  const pts = [
    [Xmin, Ymin, Zmin], [Xmax, Ymin, Zmin], [Xmax, Ymin, Zmax], [Xmin, Ymin, Zmax],
    [X2min, Ymax, Z2min], [X2max, Ymax, Z2min], [X2max, Ymax, Z2max], [X2min, Ymax, Z2max],
  ];
  const faces = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2]];
  return polyhedron(R, pts, faces);
}

/** A regular polygon's corners (circumradius r, n sides) in the XY plane. */
export const regularPolygon = (r, n, z = 0) => Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n; return [r * Math.cos(a), r * Math.sin(a), z]; });

/** BREP text of a shape (the kernel's own exact format). */
export function brepText(R, shape) {
  return R.getOC().BRepToolsWrapper.Write(shape.wrapped);
}

/** A shape from BREP text. */
export function shapeFromBrepText(R, text) {
  const shape = R.getOC().BRepToolsWrapper.Read(String(text));
  if (!shape || shape.IsNull()) throw codeError('format.badBrep');
  return R.cast(shape);
}

/** Mass properties of a shape: volume, area, centre of mass, bounding box. */
export function measureShape(R, shape) {
  const out = {};
  try { const [lo, hi] = shape.boundingBox.bounds; out.box = { min: lo, max: hi, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] }; } catch { out.box = null; }
  try { const v = R.measureShapeVolumeProperties(shape); out.volume = Math.abs(v.volume); out.center = v.centerOfMass; v.delete?.(); } catch { out.volume = 0; }
  try { const s = R.measureShapeSurfaceProperties(shape); out.area = s.area; s.delete?.(); } catch { out.area = 0; }
  try { const l = R.measureShapeLinearProperties(shape); out.length = l.length; l.delete?.(); } catch { out.length = 0; }
  return out;
}

/** Counts of sub-shapes (for the selection view and Check geometry). */
export function topologyCounts(shape) {
  const n = (k) => { try { return shape[k]?.length ?? 0; } catch { return 0; } };
  return { solids: n('solids'), faces: n('faces'), edges: n('edges'), wires: n('wires') };
}

/** Places a shape built at the origin by a placement (consumes it). */
export const placed = (shape, placement) => placeShape(shape, placement);

/** The frame of a placement (sketch / work plane axes in world coordinates). */
export const frameOfPlacement = frameOf;

/** Fuses a list of shapes into one (consumes them); null for none. */
export function fuseAll(list) {
  let out = null;
  for (const s of list) out = out ? out.fuse(s) : s;
  return out;
}

/** A compound of shapes (no boolean). */
export const compound = (R, list) => (list.length === 1 ? list[0] : R.makeCompound(list));

/** Removes needless seams and splits of faces on one surface (refine). */
export function refine(R, shape) {
  const oc = R.getOC();
  const u = new oc.ShapeUpgrade_UnifySameDomain(shape.wrapped, true, true, false);
  u.Build();
  const out = R.cast(u.Shape());
  u.delete();
  return out;
}

/** Validity check of a shape (BRepCheck_Analyzer). */
export function isValidShape(R, shape) {
  const oc = R.getOC();
  const a = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
  const ok = a.IsValid();
  a.delete();
  return ok;
}
