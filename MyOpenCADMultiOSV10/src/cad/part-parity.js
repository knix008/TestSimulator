// Part workbench shape tools on the OpenCASCADE kernel: general fuse (boolean fragments), slices, XOR, join
// features (connect, embed, cutout), explode and filter of compounds, the shape builder (edges, wires, faces,
// shells, solids from lower shapes), cross sections, convert to solid, measuring between shapes, the geometry check
// with its options, and the tools the modelling kernel lacks (defeaturing, projection on a surface, the boolean
// check), which run on the full kernel build (occt-full.js) with shapes crossing as BREP text.
import { brepText, shapeFromBrepText, refine } from '../core/geom.js';

const kinds = ['solid', 'shell', 'face', 'wire', 'edge', 'vertex'];
const KIND_OF = { Solid: 'solid', CompSolid: 'compsolid', Shell: 'shell', Face: 'face', Wire: 'wire', Edge: 'edge', Vertex: 'vertex', Compound: 'compound' };
export const kindOf = (s) => KIND_OF[s?.constructor?.name] ?? 'shape';

/** Sub-shapes of a kind ('solid', 'face', …) as replicad shapes. */
export function subShapes(R, shape, kind) {
  try { return [...R.iterTopo(shape.wrapped, kind)].map((s) => R.cast(s)); } catch { return []; }
}

const list = (oc, shapes) => { const l = new oc.NCollection_List_TopoDS_Shape(); for (const s of shapes) l.Append(s.wrapped); return l; };
const volumeOf = (R, s) => { try { return Math.abs(R.measureShapeVolumeProperties(s).volume); } catch { return 0; } };

/** BRepAlgoAPI_Splitter: `args` split by `tools`. */
export function split(R, args, tools) {
  const oc = R.getOC();
  const sp = new oc.BRepAlgoAPI_Splitter();
  sp.SetArguments(list(oc, args)); sp.SetTools(list(oc, tools));
  sp.Build(new oc.Message_ProgressRange());
  if (sp.HasErrors()) { sp.delete(); throw new Error('split'); }
  const out = R.cast(sp.Shape());
  sp.delete();
  return out;
}

/**
 * Boolean fragments (the general fuse): every input split by all the others, all pieces kept in one compound
 * (pieces shared by several inputs once). mode 'Standard' | 'Split' (solids split by faces too) | 'CompSolid'.
 */
export function generalFuse(R, shapes, { mode = 'Standard', tolerance = 0 } = {}) {
  if (shapes.length < 1) throw new Error('needTwo');
  const oc = R.getOC();
  const algo = new oc.BRepAlgoAPI_BuilderAlgo();
  algo.SetArguments(list(oc, shapes));
  if (tolerance > 0) algo.SetFuzzyValue?.(tolerance);
  algo.Build(new oc.Message_ProgressRange());
  if (algo.HasErrors()) { algo.delete(); throw new Error('general fuse'); }
  let out = R.cast(algo.Shape());
  algo.delete();
  if (mode === 'CompSolid') {
    // Solids that touch become one solid-with-shared-faces: the fragments fused, then refined.
    try { out = refine(R, out); } catch { /* keep */ }
  }
  return out;
}

/** The pieces of a fragment result that lie inside each input: [{ piece, owners: [input index] }]. */
export function fragmentsWithOwners(R, shapes) {
  const pieces = subShapes(R, generalFuse(R, shapes.map((s) => s.clone())), 'solid');
  return pieces.map((piece) => {
    const v = volumeOf(R, piece);
    const owners = [];
    shapes.forEach((s, i) => { try { if (volumeOf(R, piece.clone().intersect(s.clone())) > 0.5 * v) owners.push(i); } catch { /* no overlap */ } });
    return { piece, owners };
  });
}

/** XOR: the pieces inside an odd number of the inputs. */
export function xor(R, shapes) {
  const keep = fragmentsWithOwners(R, shapes).filter((x) => x.owners.length % 2 === 1).map((x) => x.piece);
  if (!keep.length) throw new Error('empty');
  return keep.length === 1 ? keep[0] : R.makeCompound(keep);
}

/** Slice apart: the base split by the tools; mode 'Split' (pieces of the base only) or 'Standard' (as fragments). */
export function slice(R, base, tools, { mode = 'Split' } = {}) {
  const out = split(R, [base], tools);
  if (mode !== 'Split') return out;
  const solids = subShapes(R, out, 'solid');
  return solids.length ? R.makeCompound(solids) : out;
}

/** The largest solid of a shape (by volume). */
export function largestSolid(R, shape) {
  const solids = subShapes(R, shape, 'solid');
  if (!solids.length) return shape;
  return solids.reduce((best, x) => (volumeOf(R, x) > volumeOf(R, best) ? x : best));
}

/**
 * Join features for walled objects. Connect: the walls fused (what lay inside the joined walls goes with refine).
 * Cutout: the base cut by the tool, keeping its largest piece (the material inside a pipe's bore goes too). Embed:
 * the cutout with the tool fused in (a pipe set through a wall).
 */
export function joinShapes(R, kind, base, tool) {
  if (kind === 'Connect') return refine(R, base.fuse(tool));
  if (kind === 'Cutout') return refine(R, largestSolid(R, base.cut(tool)));
  if (kind === 'Embed') return refine(R, largestSolid(R, base.cut(tool.clone())).fuse(tool));
  throw new Error(`join ${kind}`);
}

/** The direct children of a compound (or its solids, faces …), for Explode compound. */
export function explode(R, shape) {
  if (kindOf(shape) !== 'compound') return [shape];
  // The children by their highest kind: the solids, else the shells, faces, wires, edges or vertices.
  for (const k of ['solid', 'shell', 'face', 'wire', 'edge', 'vertex']) {
    const out = subShapes(R, shape, k);
    if (out.length) return out;
  }
  return [shape];
}

/**
 * Compound filter: the children kept by a test. by 'Volume' | 'Area' | 'Length' | 'Count' (keep the first n) with
 * min/max limits, or by 'Kind' (solids, faces …).
 */
export function compoundFilter(R, shape, { by = 'Volume', min = 0, max = Infinity, count = 1, kind = 'solid', invert = false } = {}) {
  const children = explode(R, shape);
  const value = (s) => {
    if (by === 'Volume') return volumeOf(R, s);
    if (by === 'Area') { try { return R.measureShapeSurfaceProperties(s).area; } catch { return 0; } }
    if (by === 'Length') { try { return R.measureShapeLinearProperties(s).length; } catch { return 0; } }
    return 0;
  };
  let keep;
  if (by === 'Count') keep = children.map((s, i) => i < count);
  else if (by === 'Kind') keep = children.map((s) => kindOf(s) === kind);
  else keep = children.map((s) => { const v = value(s); return v >= min && v <= max; });
  const out = children.filter((_, i) => keep[i] !== invert);
  if (!out.length) throw new Error('empty');
  return out.length === 1 ? out[0] : R.makeCompound(out);
}

/**
 * The shape builder: an edge from two vertices / points, a wire from edges, a face from wires or edges, a shell
 * from faces, a solid from a shell. `inputs` are replicad shapes; `points` plain [x, y, z] for 'Edge'.
 */
export function buildShape(R, mode, inputs, { points = [] } = {}) {
  const oc = R.getOC();
  const flat = (k) => inputs.flatMap((s) => (kindOf(s) === k ? [s] : subShapes(R, s, k)));
  switch (mode) {
    case 'Edge': {
      const pts = points.length >= 2 ? points : flat('vertex').map((v) => { const p = oc.BRep_Tool.Pnt(v.wrapped); return [p.X(), p.Y(), p.Z()]; });
      if (pts.length < 2) throw new Error('two points');
      return R.makeLine(pts[0], pts[1]);
    }
    case 'Wire': return R.assembleWire(flat('edge'));
    case 'Face': {
      const wires = inputs.filter((s) => kindOf(s) === 'wire');
      const outer = wires.length ? wires[0] : R.assembleWire(flat('edge'));
      return R.makeFace(outer);
    }
    case 'Shell': {
      const sew = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
      for (const f of flat('face')) sew.Add(f.wrapped);
      sew.Perform(new oc.Message_ProgressRange());
      const out = R.cast(sew.SewedShape());
      sew.delete();
      return out;
    }
    case 'Solid': {
      const shells = flat('shell').length ? flat('shell') : [buildShape(R, 'Shell', inputs)];
      const mk = new oc.BRepBuilderAPI_MakeSolid();
      for (const s of shells) mk.Add(kindOf(s) === 'shell' ? s.wrapped : subShapes(R, s, 'shell')[0].wrapped);
      let solid = R.cast(mk.Solid());
      mk.delete();
      if (volumeOf(R, solid) <= 0) solid = R.cast(solid.wrapped.Reversed());
      try { const fix = new oc.ShapeFix_Solid(); const s2 = fix.SolidFromShell(subShapes(R, solid, 'shell')[0].wrapped); fix.delete(); if (!s2.IsNull()) solid = R.cast(s2); } catch { /* keep */ }
      return solid;
    }
    default: throw new Error(`shape builder ${mode}`);
  }
}

/** Convert to solid: faces / shells sewn and closed into a solid (meshes made into shapes become solids). */
export const convertToSolid = (R, shape) => buildShape(R, 'Solid', [shape]);

/** Cross sections: the shape cut by `count` parallel planes normal to `normal`, from `start` every `step`. */
export function crossSections(R, shape, { normal = [0, 0, 1], start = 0, step = 1, count = 1 } = {}) {
  const oc = R.getOC();
  const n = normal.map((v) => v / (Math.hypot(...normal) || 1));
  const [lo, hi] = shape.boundingBox.bounds;
  const big = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 2 + 10;
  const out = [];
  for (let i = 0; i < count; i++) {
    const d = start + step * i;
    const origin = n.map((v) => v * d);
    const pln = new oc.gp_Pln(new oc.gp_Pnt(...origin), new oc.gp_Dir(...n));
    const face = new oc.BRepBuilderAPI_MakeFace(pln, -big, big, -big, big);
    const sec = new oc.BRepAlgoAPI_Section(shape.wrapped, face.Face(), false);
    sec.ComputePCurveOn1(true); sec.Approximation(true);
    sec.Build(new oc.Message_ProgressRange());
    const s = R.cast(sec.Shape());
    sec.delete(); face.delete(); pln.delete();
    if (subShapes(R, s, 'edge').length) out.push(s);
  }
  if (!out.length) throw new Error('empty');
  return out.length === 1 ? out[0] : R.makeCompound(out);
}

/** The shortest distance between two shapes and the points where it is: { distance, a, b }. */
export function distanceBetween(R, a, b) {
  const oc = R.getOC();
  const d = new oc.BRepExtrema_DistShapeShape(a.wrapped, b.wrapped);
  if (!d.IsDone() || d.NbSolution() < 1) { d.delete(); throw new Error('distance'); }
  const p = d.PointOnShape1(1); const q = d.PointOnShape2(1);
  const out = { distance: d.Value(), a: [p.X(), p.Y(), p.Z()], b: [q.X(), q.Y(), q.Z()] };
  d.delete();
  return out;
}

/** The direction of a straight edge or the normal of a planar face. */
export function directionOf(R, s) {
  const k = kindOf(s);
  if (k === 'edge') { const a = s.startPoint; const b = s.endPoint; const d = [b.x - a.x, b.y - a.y, b.z - a.z]; const l = Math.hypot(...d) || 1; return d.map((v) => v / l); }
  if (k === 'face') { const n = s.normalAt(); return [n.x, n.y, n.z]; }
  throw new Error('direction');
}

/** The angle in degrees between two straight edges or planar faces (0..180, faces by their normals). */
export function angleBetween(R, a, b) {
  const u = directionOf(R, a); const v = directionOf(R, b);
  const c = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]));
  return (Math.acos(c) * 180) / Math.PI;
}

/**
 * The geometry check: validity (BRepCheck), what it is made of, closed shells, free edges, volume / area and,
 * with `bop`, the boolean argument check (self-intersections, small edges …) on the full kernel.
 */
export async function checkShape(R, shape, { content = true, bop = false, skipVolume = false } = {}) {
  const oc = R.getOC();
  const a = new oc.BRepCheck_Analyzer(shape.wrapped, true, false);
  const valid = a.IsValid();
  a.delete();
  const out = { valid, issues: [] };
  if (content) {
    out.counts = Object.fromEntries(['compound', ...kinds].map((k) => [k, k === 'compound' ? (kindOf(shape) === 'compound' ? 1 : 0) : subShapes(R, shape, k).length]));
    // Free edges: edges used by one face only (an open shell); a closed solid has none.
    const faces = subShapes(R, shape, 'face');
    const uses = new Map();
    for (const f of faces) for (const e of subShapes(R, f, 'edge')) { const m = e.pointAt(0.5); const key = [m.x, m.y, m.z].map((v) => v.toFixed(6)).join(','); uses.set(key, (uses.get(key) ?? 0) + 1); }
    out.freeEdges = [...uses.values()].filter((n) => n === 1).length;
  }
  if (!skipVolume) { out.volume = volumeOf(R, shape); try { out.area = R.measureShapeSurfaceProperties(shape).area; } catch { out.area = 0; } }
  if (!valid) out.issues.push('invalid');
  if (out.freeEdges) out.issues.push('freeEdges');
  if (bop) {
    const res = await bopCheck(R, shape);
    out.bop = res;
    if (!res.ok) out.issues.push(...res.faults);
  }
  return out;
}

// ───────────────────────── the full kernel (defeaturing, projection, boolean check)

async function full() {
  const { loadFullKernel, shapeFromBrep, brepOfShape } = await import('./occt-full.js');
  return { oc: await loadFullKernel(), shapeFromBrep, brepOfShape };
}

/** Removes faces from a solid and heals the gap (holes, fillets, bosses go): defeaturing. */
export async function defeature(R, shape, faces) {
  const { oc, shapeFromBrep, brepOfShape } = await full();
  const s = shapeFromBrep(oc, brepText(R, shape));
  const algo = new oc.BRepAlgoAPI_Defeaturing();
  try {
    algo.SetShape(s);
    for (const f of faces) {
      // The faces cross too: found again in the copy by their centres.
      const fc = shapeFromBrep(oc, brepText(R, f));
      const target = matchFace(oc, s, fc);
      if (target) algo.AddFaceToRemove(target);
    }
    algo.Build(new oc.Message_ProgressRange_1());
    if (!algo.IsDone() || algo.HasErrors()) throw new Error('defeaturing');
    return shapeFromBrepText(R, brepOfShape(oc, algo.Shape()));
  } finally { algo.delete(); }
}

/** The face of `shape` at the same place as `face` (the same centre of mass and area). */
function matchFace(oc, shape, face) {
  const props = (f) => { const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_1(f, g, false, false); const c = g.CentreOfMass(); const out = [c.X(), c.Y(), c.Z(), g.Mass()]; g.delete(); return out; };
  const want = props(face);
  const ex = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  let best = null; let bestD = Infinity;
  for (; ex.More(); ex.Next()) {
    const f = ex.Current(); const p = props(f);
    const d = Math.hypot(p[0] - want[0], p[1] - want[1], p[2] - want[2]) + Math.abs(p[3] - want[3]);
    if (d < bestD) { bestD = d; best = f; }
  }
  ex.delete();
  return bestD < 1e-4 * Math.max(1, want[3]) + 1e-6 ? best : null;
}

/** Edges or wires projected onto a shape's faces along the surface normals (projection on surface). */
export async function projectOnSurface(R, target, curves, { maxDistance = 0 } = {}) {
  const { oc, shapeFromBrep, brepOfShape } = await full();
  const s = shapeFromBrep(oc, brepText(R, target));
  const proj = new oc.BRepOffsetAPI_NormalProjection_2(s);
  try {
    for (const c of curves) proj.Add(shapeFromBrep(oc, brepText(R, c)));
    proj.SetParams(1e-4, 1e-4, oc.GeomAbs_Shape.GeomAbs_C2, 14, 16);
    if (maxDistance > 0) proj.SetMaxDistance(maxDistance);
    proj.Build(new oc.Message_ProgressRange_1());
    if (!proj.IsDone()) throw new Error('projection');
    return shapeFromBrepText(R, brepOfShape(oc, proj.Projection()));
  } finally { proj.delete(); }
}

/**
 * The boolean check: the shape run through the general fuse on its own (what every boolean does first); errors or
 * warnings (self-intersections, faces that cannot be rebuilt …) mean booleans on it may fail. { ok, faults }.
 */
export async function bopCheck(R, shape) {
  const oc = R.getOC();
  const solids = subShapes(R, shape, 'solid');
  let algo;
  if (solids.length >= 2) {
    algo = new oc.BRepAlgoAPI_BuilderAlgo();
    algo.SetArguments(list(oc, solids));
    algo.SetCheckInverted(true);
    algo.Build(new oc.Message_ProgressRange());
  } else {
    // One solid: fused with a copy of itself, so every face is intersected with every other.
    algo = new oc.BRepAlgoAPI_Fuse(shape.wrapped, shape.clone().wrapped, new oc.Message_ProgressRange());
  }
  try {
    const faults = [];
    if (algo.HasErrors()) faults.push('bopError');
    if (algo.HasWarnings()) faults.push('bopWarning');
    return { ok: !faults.length, faults };
  } finally { algo.delete(); }
}
