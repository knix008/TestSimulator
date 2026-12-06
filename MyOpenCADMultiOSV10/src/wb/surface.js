// Surface workbench: free-form surfaces on the OpenCASCADE kernel — filling (a patch bounded by edges, with
// optional tangency to the faces they lie on), sections (a skin through curves), extend face, blend curve (a
// smooth curve joining two edges), sew (faces into a shell or a solid), ruled surface, curve on surface (a curve
// projected onto faces) and cut faces (faces split by a tool, keeping one side).
import { defineType, P } from '../core/types.js';
import { codeError, subElement } from '../core/document.js';
import { createCommand, defineWorkbench } from './registry.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const tuple = (v) => (Array.isArray(v) ? [...v] : v?.toTuple ? v.toTuple() : [v.x, v.y, v.z]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addV = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? scale(a, 1 / l) : [0, 0, 0]; };

// ───────────────────────── reading the references

/** The edges a reference names: the picked edges, or every edge of the object when none is picked. */
export function linkEdges(ctx, link, shape = link?.obj ? ctx.shape(link.obj) : null) {
  if (!link?.obj) return [];
  const picked = (link.subs ?? []).filter((s) => /^Edge\d+$/.test(s));
  if (picked.length) return picked.map((s) => subElement(shape, s)).filter(Boolean);
  return shape.edges;
}

/** One wire of a reference's edges (in chain order as the kernel joins them). */
export function linkWire(ctx, link) {
  const edges = linkEdges(ctx, link);
  if (!edges.length) throw codeError('missingInput', link?.obj ?? '');
  try { return ctx.R.assembleWire(edges); } catch { throw codeError('badValue', 'the edges do not form one chain'); }
}

/** The faces a reference names: the picked faces, or every face of the object. */
export function linkFaces(ctx, link) {
  if (!link?.obj) return [];
  const shape = ctx.shape(link.obj);
  const picked = (link.subs ?? []).filter((s) => /^Face\d+$/.test(s));
  if (picked.length) return picked.map((s) => subElement(shape, s)).filter(Boolean);
  return shape.faces;
}

/** The face of `shape` that holds `edge` (for a filling's tangency), or null. */
function faceOfEdge(shape, edge) {
  for (const f of shape.faces) for (const e of f.edges) if (e.wrapped.IsSame(edge.wrapped)) return f;
  return null;
}

const objectsWithoutSubs = (links) => (links ?? []).filter((l) => l?.obj && !(l.subs ?? []).length).map((l) => l.obj);

// ───────────────────────── builders (also used by the tests)

/** A patch bounded by edges; continuity 'C0', or 'G1' / 'G2' to the faces the edges lie on. */
export function fillingFace(R, boundary, { continuity = 'C0', supports = [] } = {}) {
  const oc = R.getOC();
  if (!boundary.length) throw codeError('missingInput', 'a filling needs edges');
  const order = continuity === 'G2' ? oc.GeomAbs_Shape.GeomAbs_G2 : continuity === 'G1' ? oc.GeomAbs_Shape.GeomAbs_G1 : null;
  const mk = new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 1e-5, 1e-4, 0.01, 0.1, 8, 9);
  try {
    boundary.forEach((e, i) => {
      const support = order ? supports[i] : null;
      if (support) mk.Add(e.wrapped, support.wrapped, order, true);
      else mk.Add(e.wrapped, oc.GeomAbs_Shape.GeomAbs_C0, true);
    });
    mk.Build(new oc.Message_ProgressRange());
    if (!mk.IsDone()) throw codeError('kernel', 'filling');
    return R.cast(mk.Shape());
  } finally { mk.delete(); }
}

/** A skin through wires (open surface); ruled: straight between neighbours; closed: back to the first. */
export function sectionsSurface(R, wires, { ruled = false, closed = false } = {}) {
  const oc = R.getOC();
  if (wires.length < 2) throw codeError('badValue', 'two or more sections');
  const mk = new oc.BRepOffsetAPI_ThruSections(false, Boolean(ruled), 1e-6);
  try {
    for (const w of wires) mk.AddWire(w.wrapped);
    if (closed) mk.AddWire(wires[0].wrapped);
    mk.CheckCompatibility(false);
    mk.Build(new oc.Message_ProgressRange());
    if (!mk.IsDone()) throw codeError('kernel', 'sections');
    return R.cast(mk.Shape());
  } finally { mk.delete(); }
}

/** A face extended past its boundary by `length` on the chosen sides of its parameter range. */
export function extendFace(R, face, length, { uMin = true, uMax = true, vMin = true, vMax = true } = {}) {
  const oc = R.getOC();
  const out = new oc.TopoDS_Face();
  oc.BRepLib.ExtendFace(face.wrapped, length, uMin, uMax, vMin, vMax, out);
  if (out.IsNull()) throw codeError('kernel', 'extend');
  return R.cast(out);
}

/** The end of an edge that faces `other`, and the direction leaving the edge there. */
function edgeEnd(edge, which) {
  const atEnd = which === 'End';
  const p = tuple(atEnd ? edge.endPoint : edge.startPoint);
  let t = unit(tuple(edge.tangentAt(atEnd ? 1 : 0)));
  if (!atEnd) t = scale(t, -1);
  return { p, t };
}

/**
 * A cubic Bézier curve that joins two edges with tangent continuity. end1 / end2: 'Start', 'End' or 'Auto' (the
 * nearest ends); strength1 / strength2 scale how far the tangents reach.
 */
export function blendCurve(R, e1, e2, { end1 = 'Auto', end2 = 'Auto', strength1 = 1, strength2 = 1 } = {}) {
  let ends = [end1, end2];
  if (end1 === 'Auto' || end2 === 'Auto') {
    let best = Infinity;
    for (const a of end1 === 'Auto' ? ['Start', 'End'] : [end1]) {
      for (const b of end2 === 'Auto' ? ['Start', 'End'] : [end2]) {
        const d = len(sub(edgeEnd(e1, a).p, edgeEnd(e2, b).p));
        if (d < best - 1e-12) { best = d; ends = [a, b]; }
      }
    }
  }
  const A = edgeEnd(e1, ends[0]); const B = edgeEnd(e2, ends[1]);
  const gap = len(sub(B.p, A.p));
  if (gap < 1e-9) throw codeError('badValue', 'the edges already meet');
  const p1 = addV(A.p, scale(A.t, (gap / 3) * strength1));
  const p2 = addV(B.p, scale(B.t, (gap / 3) * strength2));
  return R.makeBezierCurve([A.p, p1, p2, B.p]);
}

/** Faces sewn into a shell (and a solid when closed and asked for). Returns { shape, freeEdges }. */
export function sewFaces(R, faces, { tolerance = 1e-3, solid = false } = {}) {
  const oc = R.getOC();
  const sew = new oc.BRepBuilderAPI_Sewing(tolerance, true, true, true, false);
  let shape; let freeEdges = 0;
  try {
    for (const f of faces) sew.Add(f.wrapped);
    sew.Perform(new oc.Message_ProgressRange());
    shape = R.cast(sew.SewedShape());
    freeEdges = sew.NbFreeEdges();
  } finally { sew.delete(); }
  if (solid) {
    if (freeEdges) throw codeError('badValue', `the shell is open (${freeEdges} free edges)`);
    const shells = shape.constructor?.name === 'Shell' ? [shape] : (() => { const out = []; const ex = new oc.TopExp_Explorer(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_SHELL, oc.TopAbs_ShapeEnum.TopAbs_SHAPE); for (; ex.More(); ex.Next()) out.push(R.cast(oc.TopoDS.Shell(ex.Current()))); ex.delete(); return out; })();
    if (!shells.length) throw codeError('badValue', 'no shell');
    const mk = new oc.BRepBuilderAPI_MakeSolid();
    for (const s of shells) mk.Add(oc.TopoDS.Shell(s.wrapped));
    let made = R.cast(mk.Solid());
    mk.delete();
    const fix = new oc.ShapeFix_Solid();
    try { fix.Init(oc.TopoDS.Solid(made.wrapped)); fix.Perform(new oc.Message_ProgressRange()); made = R.cast(fix.Solid()); } catch { /* keep it */ } finally { fix.delete(); }
    if (R.measureVolume(made) < 0) made = R.cast(made.wrapped.Reversed());
    shape = made;
  }
  return { shape, freeEdges };
}

/** The point of `target` nearest p, and the distance. */
function nearest(R, target, p) {
  const oc = R.getOC();
  const v = R.makeVertex(p);
  const ds = new oc.BRepExtrema_DistShapeShape(v.wrapped, target.wrapped);
  try {
    if (!ds.IsDone() || ds.NbSolution() < 1) throw codeError('kernel', 'distance');
    const q = ds.PointOnShape2(1);
    return { at: [q.X(), q.Y(), q.Z()], distance: ds.Value(), inner: ds.InnerSolution() };
  } finally { ds.delete(); v.delete(); }
}

/** Curves projected onto a surface (the nearest point of each sample), as smooth B-spline edges. */
export function projectCurves(R, edges, surface, { samples = 40 } = {}) {
  const out = []; let maxDistance = 0;
  for (const e of edges) {
    const pts = [];
    for (let i = 0; i <= samples; i++) {
      const q = nearest(R, surface, tuple(e.pointAt(i / samples)));
      maxDistance = Math.max(maxDistance, q.distance);
      if (!pts.length || len(sub(q.at, pts[pts.length - 1])) > 1e-7) pts.push(q.at);
    }
    if (pts.length < 2) continue;
    out.push(pts.length === 2 ? R.makeLine(pts[0], pts[1]) : R.makeBSplineApproximation(pts, { tolerance: 1e-4, degMax: 5, degMin: 3 }));
  }
  if (!out.length) throw codeError('noShape', 'projection');
  return { shape: out.length === 1 ? out[0] : R.makeCompound(out), maxDistance };
}

/** A point well inside a face: the centre of its largest mesh triangle (a face's centre may lie in a hole). */
function interiorPoint(face) {
  const m = face.mesh({ tolerance: 0.05, angularTolerance: 0.3 });
  const V = m.vertices; const T = m.triangles;
  let best = -1; let at = tuple(face.center);
  for (let t = 0; t < T.length; t += 3) {
    const p = [0, 1, 2].map((k) => [V[3 * T[t + k]], V[3 * T[t + k] + 1], V[3 * T[t + k] + 2]]);
    const u = sub(p[1], p[0]); const v = sub(p[2], p[0]);
    const a = len([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
    if (a > best) { best = a; at = [0, 1, 2].map((i) => (p[0][i] + p[1][i] + p[2][i]) / 3); }
  }
  return at;
}

/** Faces split by a tool; keep 'All', 'Inside' (in the tool solid, or behind a tool surface) or 'Outside'. */
export function cutFaces(R, faces, tool, { keep = 'All' } = {}) {
  const oc = R.getOC();
  const args = new oc.NCollection_List_TopoDS_Shape(); args.Append(faces.wrapped);
  const tools = new oc.NCollection_List_TopoDS_Shape(); tools.Append(tool.wrapped);
  const sp = new oc.BRepAlgoAPI_Splitter();
  let split;
  try {
    sp.SetArguments(args); sp.SetTools(tools); sp.Build(new oc.Message_ProgressRange());
    if (sp.HasErrors()) throw codeError('kernel', 'split');
    split = R.cast(sp.Shape());
  } finally { sp.delete(); }
  if (keep === 'All') return { shape: split, pieces: split.faces.length };
  const solidTool = tool.solids?.length > 0;
  const kept = split.faces.filter((f) => {
    const c = interiorPoint(f);
    let inside;
    if (solidTool) { const q = nearest(R, tool, c); inside = q.distance < 1e-7 && q.inner; if (!inside && q.distance < 1e-7) inside = true; } else {
      const q = nearest(R, tool, c);
      let n = [0, 0, 1];
      try { n = tuple(tool.faces.find((tf) => nearest(R, tf, q.at).distance < 1e-6)?.normalAt(q.at) ?? n); } catch { /* kept */ }
      inside = dot(sub(c, q.at), n) < 0;
    }
    return keep === 'Inside' ? inside : !inside;
  });
  if (!kept.length) throw codeError('noShape', 'nothing on that side');
  return { shape: kept.length === 1 ? kept[0] : R.makeCompound(kept), pieces: kept.length };
}

// ───────────────────────── types

defineType('srf.filling', {
  wb: 'surface', icon: 'srfFilling', ko: '채우기 곡면', en: 'Filling', base: 'Filling', placement: false,
  props: [
    P('Boundary', 'linkSubList', [], L('경계 모서리', 'Boundary edges', 'Filling')),
    P('Continuity', 'enum', 'C0', L('연속성', 'Continuity', 'Filling', { options: ['C0', 'G1', 'G2'], tip: { ko: 'G1·G2: 모서리가 놓인 면에 접하게 이어 붙입니다.', en: 'G1, G2: tangent to the faces the edges lie on.' } })),
  ],
  hides: (o) => objectsWithoutSubs(o.props.Boundary),
  build: (o, ctx) => {
    const edges = []; const supports = [];
    for (const link of o.props.Boundary) {
      const shape = link?.obj ? ctx.shape(link.obj) : null;
      for (const e of linkEdges(ctx, link, shape)) { edges.push(e); supports.push(o.props.Continuity !== 'C0' && shape ? faceOfEdge(shape, e) : null); }
    }
    try { return { shape: fillingFace(ctx.R, edges, { continuity: o.props.Continuity, supports }) }; } catch (error) {
      if (o.props.Continuity === 'C0') throw error;
      // No patch can be tangent to those faces (e.g. walls at right angles all round): a plain patch instead.
      ctx.warn(`${o.props.Continuity} → C0`);
      return { shape: fillingFace(ctx.R, edges, { continuity: 'C0' }) };
    }
  },
});

defineType('srf.sections', {
  wb: 'surface', icon: 'srfSections', ko: '단면 곡면', en: 'Sections', base: 'Sections', placement: false,
  props: [
    P('Sections', 'linkSubList', [], L('단면', 'Sections', 'Sections')),
    P('Ruled', 'bool', false, L('직선 연결', 'Ruled', 'Sections')),
    P('Closed', 'bool', false, L('처음으로 닫기', 'Closed', 'Sections')),
  ],
  hides: (o) => objectsWithoutSubs(o.props.Sections),
  build: (o, ctx) => ({ shape: sectionsSurface(ctx.R, o.props.Sections.map((l) => linkWire(ctx, l)), { ruled: o.props.Ruled, closed: o.props.Closed }) }),
});

defineType('srf.extend', {
  wb: 'surface', icon: 'srfExtend', ko: '면 늘이기', en: 'Extend face', base: 'Extend', placement: false,
  props: [
    P('Face', 'linkSub', null, L('면', 'Face', 'Extend')),
    P('Length', 'length', 5, L('늘일 길이', 'Length', 'Extend', { min: 1e-6 })),
    P('ExtendUMin', 'bool', true, L('U 시작 쪽', 'U start', 'Extend')),
    P('ExtendUMax', 'bool', true, L('U 끝 쪽', 'U end', 'Extend')),
    P('ExtendVMin', 'bool', true, L('V 시작 쪽', 'V start', 'Extend')),
    P('ExtendVMax', 'bool', true, L('V 끝 쪽', 'V end', 'Extend')),
  ],
  build: (o, ctx) => {
    const face = linkFaces(ctx, o.props.Face)[0];
    if (!face) throw codeError('missingInput');
    return { shape: extendFace(ctx.R, face, o.props.Length, { uMin: o.props.ExtendUMin, uMax: o.props.ExtendUMax, vMin: o.props.ExtendVMin, vMax: o.props.ExtendVMax }) };
  },
});

defineType('srf.blendCurve', {
  wb: 'surface', icon: 'srfBlendCurve', ko: '이음 곡선', en: 'Blend curve', base: 'BlendCurve', placement: false,
  props: [
    P('Edge1', 'linkSub', null, L('모서리 1', 'Edge 1', 'Blend curve')),
    P('Edge2', 'linkSub', null, L('모서리 2', 'Edge 2', 'Blend curve')),
    P('End1', 'enum', 'Auto', L('모서리 1의 끝', 'End of edge 1', 'Blend curve', { options: ['Auto', 'Start', 'End'] })),
    P('End2', 'enum', 'Auto', L('모서리 2의 끝', 'End of edge 2', 'Blend curve', { options: ['Auto', 'Start', 'End'] })),
    P('Strength1', 'float', 1, L('세기 1', 'Strength 1', 'Blend curve', { min: 0, max: 10, step: 0.1 })),
    P('Strength2', 'float', 1, L('세기 2', 'Strength 2', 'Blend curve', { min: 0, max: 10, step: 0.1 })),
  ],
  build: (o, ctx) => {
    const e1 = linkEdges(ctx, o.props.Edge1)[0]; const e2 = linkEdges(ctx, o.props.Edge2)[0];
    if (!e1 || !e2) throw codeError('missingInput');
    return { shape: blendCurve(ctx.R, e1, e2, { end1: o.props.End1, end2: o.props.End2, strength1: o.props.Strength1, strength2: o.props.Strength2 }) };
  },
});

defineType('srf.sew', {
  wb: 'surface', icon: 'srfSew', ko: '면 꿰매기', en: 'Sew faces', base: 'Sewn', placement: false,
  props: [
    P('Shapes', 'linkList', [], L('면·곡면', 'Faces and surfaces', 'Sew')),
    P('Tolerance', 'length', 0.001, L('허용 오차', 'Tolerance', 'Sew', { min: 1e-7 })),
    P('MakeSolid', 'bool', false, L('닫혔으면 솔리드로', 'Make a solid when closed', 'Sew')),
  ],
  children: (o) => o.props.Shapes,
  hides: (o) => o.props.Shapes,
  build: (o, ctx) => {
    const faces = o.props.Shapes.flatMap((n) => ctx.shape(n).faces);
    const out = sewFaces(ctx.R, faces, { tolerance: o.props.Tolerance, solid: o.props.MakeSolid });
    if (out.freeEdges && !o.props.MakeSolid) ctx.warn(`free edges: ${out.freeEdges}`);
    return { shape: out.shape, freeEdges: out.freeEdges };
  },
});

defineType('srf.ruled', {
  wb: 'surface', icon: 'srfRuled', ko: '직선 곡면', en: 'Ruled surface', base: 'Ruled', placement: false,
  props: [
    P('Curve1', 'linkSub', null, L('곡선 1', 'Curve 1', 'Ruled')),
    P('Curve2', 'linkSub', null, L('곡선 2', 'Curve 2', 'Ruled')),
  ],
  hides: (o) => objectsWithoutSubs([o.props.Curve1, o.props.Curve2]),
  build: (o, ctx) => ({ shape: sectionsSurface(ctx.R, [linkWire(ctx, o.props.Curve1), linkWire(ctx, o.props.Curve2)], { ruled: true }) }),
});

defineType('srf.curveOnSurface', {
  wb: 'surface', icon: 'srfCurveOnSurface', ko: '곡면 위 곡선', en: 'Curve on surface', base: 'CurveOnSurface', placement: false,
  props: [
    P('Curve', 'linkSub', null, L('곡선', 'Curve', 'Projection')),
    P('Surface', 'linkSub', null, L('곡면', 'Surface', 'Projection')),
    P('Samples', 'int', 40, L('표본 수', 'Samples', 'Projection', { min: 4, max: 2000 })),
  ],
  view: { LineColor: '#d6455d', LineWidth: 3 },
  build: (o, ctx) => {
    const edges = linkEdges(ctx, o.props.Curve);
    const faces = linkFaces(ctx, o.props.Surface);
    if (!edges.length || !faces.length) throw codeError('missingInput');
    const surface = faces.length === 1 ? faces[0] : ctx.R.makeCompound(faces);
    const out = projectCurves(ctx.R, edges, surface, { samples: o.props.Samples });
    return { shape: out.shape, value: out.maxDistance };
  },
});

defineType('srf.cutFaces', {
  wb: 'surface', icon: 'srfCutFaces', ko: '면 자르기', en: 'Cut faces', base: 'CutFaces', placement: false,
  props: [
    P('Faces', 'link', null, L('자를 면·곡면', 'Faces to cut', 'Cut faces')),
    P('Tool', 'link', null, L('자르는 도구', 'Cutting tool', 'Cut faces')),
    P('Keep', 'enum', 'All', L('남길 쪽', 'Keep', 'Cut faces', { options: ['All', 'Inside', 'Outside'] })),
  ],
  children: (o) => [o.props.Faces].filter(Boolean),
  hides: (o) => [o.props.Faces, o.props.Tool].filter(Boolean),
  build: (o, ctx) => {
    const out = cutFaces(ctx.R, ctx.shape(o.props.Faces), ctx.shape(o.props.Tool), { keep: o.props.Keep });
    return { shape: out.shape, pieces: out.pieces };
  },
});

// ───────────────────────── commands

const picks = (app) => app.selection?.() ?? [];
const hasShape = (app, n) => app.hasShape(n);
/** Picked edges grouped by object, and objects picked whole: [{ obj, subs }]. */
function edgeLinks(app) {
  const map = new Map();
  for (const s of picks(app)) {
    if (!hasShape(app, s.obj)) continue;
    if (!map.has(s.obj)) map.set(s.obj, []);
    if (/^Edge\d+$/.test(s.sub ?? '')) map.get(s.obj).push(s.sub);
  }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
}
/** Each picked edge or whole object on its own: [{ obj, subs }]. */
function eachEdge(app) {
  const out = [];
  for (const s of picks(app)) {
    if (!hasShape(app, s.obj)) continue;
    if (/^Edge\d+$/.test(s.sub ?? '')) out.push({ obj: s.obj, subs: [s.sub] });
    else if (!s.sub && !out.some((l) => l.obj === s.obj && !l.subs.length)) out.push({ obj: s.obj, subs: [] });
  }
  return out;
}
const facePick = (app) => picks(app).find((s) => /^Face\d+$/.test(s.sub ?? ''));
const shapeObjects = (app) => app.selectedObjects().filter((n) => hasShape(app, n));

createCommand('srf.filling', 'srf.filling', { icon: 'srfFilling', tipKo: '고른 모서리(또는 곡선 객체)로 둘러싸인 곡면을 만듭니다.', tipEn: 'Makes a surface bounded by the picked edges (or curve objects).', needs: (app) => eachEdge(app).length >= 1, from: (app) => ({ Boundary: edgeLinks(app) }) });
createCommand('srf.sections', 'srf.sections', { icon: 'srfSections', tipKo: '고른 곡선·모서리 묶음(객체마다 하나)을 차례로 지나는 곡면을 만듭니다.', tipEn: 'Makes a surface through the picked curves (one section per object), in order.', needs: (app) => edgeLinks(app).length >= 2, from: (app) => ({ Sections: edgeLinks(app) }) });
createCommand('srf.extend', 'srf.extend', { icon: 'srfExtend', tipKo: '고른 면을 경계 밖으로 늘인 면을 만듭니다.', tipEn: 'Makes the picked face extended past its boundary.', needs: (app) => Boolean(facePick(app)), from: (app) => { const f = facePick(app); return { Face: { obj: f.obj, subs: [f.sub] } }; } });
createCommand('srf.blendCurve', 'srf.blendCurve', { icon: 'srfBlendCurve', tipKo: '두 모서리의 끝을 접선이 이어지는 곡선으로 잇습니다.', tipEn: 'Joins the ends of two edges with a tangent-continuous curve.', needs: (app) => eachEdge(app).length === 2, from: (app) => { const [a, b] = eachEdge(app); return { Edge1: a, Edge2: b }; } });
createCommand('srf.sew', 'srf.sew', { icon: 'srfSew', tipKo: '고른 면들을 맞닿은 모서리에서 꿰매 하나의 셸(닫혔으면 솔리드)로 만듭니다.', tipEn: 'Sews the selected faces along their shared edges into one shell (a solid when closed).', needs: (app) => shapeObjects(app).length >= 1, from: (app) => ({ Shapes: shapeObjects(app) }), task: false });
createCommand('srf.ruled', 'srf.ruled', { icon: 'srfRuled', tipKo: '두 곡선(모서리) 사이를 직선으로 잇는 곡면을 만듭니다.', tipEn: 'Makes a surface of straight lines between two curves (edges).', needs: (app) => eachEdge(app).length === 2, from: (app) => { const [a, b] = eachEdge(app); return { Curve1: a, Curve2: b }; }, task: false });
createCommand('srf.curveOnSurface', 'srf.curveOnSurface', {
  icon: 'srfCurveOnSurface', tipKo: '곡선을 고른 면 위로 투영한 곡선을 만듭니다(곡선 먼저, 면 나중).', tipEn: 'Projects a curve onto the picked faces (pick the curve first, then the faces).',
  needs: (app) => Boolean(facePick(app)) && eachEdge(app).some((l) => l.obj !== facePick(app).obj || l.subs.length),
  from: (app) => {
    const f = facePick(app);
    const curve = eachEdge(app).find((l) => l.obj !== f.obj || l.subs.length);
    const faces = picks(app).filter((s) => s.obj === f.obj && /^Face\d+$/.test(s.sub ?? '')).map((s) => s.sub);
    return { Curve: curve, Surface: { obj: f.obj, subs: faces } };
  },
});
createCommand('srf.cutFaces', 'srf.cutFaces', { icon: 'srfCutFaces', tipKo: '면(곡면)을 도구 모양으로 나눕니다. 안쪽·바깥쪽만 남길 수 있습니다.', tipEn: 'Splits faces (a surface) with a tool shape; can keep only the inside or the outside.', needs: (app) => shapeObjects(app).length === 2, from: (app) => { const [a, b] = shapeObjects(app); return { Faces: a, Tool: b }; } });

// ───────────────────────── workbench

defineWorkbench('surface', {
  icon: 'srfWorkbench', ko: '곡면', en: 'Surface', order: 25,
  toolbars: [
    { id: 'srf.surfaces', ko: '곡면', en: 'Surfaces', items: ['srf.filling', 'srf.sections', 'srf.ruled', 'srf.extend', 'srf.sew', 'srf.cutFaces'] },
    { id: 'srf.curves', ko: '곡면 곡선', en: 'Surface curves', items: ['srf.blendCurve', 'srf.curveOnSurface'] },
  ],
  menus: [{
    id: 'surface', ko: '곡면', en: 'Surface', items: [
      'srf.filling', 'srf.sections', 'srf.ruled', '-', 'srf.extend', 'srf.sew', 'srf.cutFaces', '-',
      { sub: { ko: '곡선', en: 'Curves', icon: 'srfBlendCurve', items: ['srf.blendCurve', 'srf.curveOnSurface'] } },
    ],
  }],
});

export const SURFACE_LOADED = true;
