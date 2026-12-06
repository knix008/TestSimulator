// Part workbench: solid primitives, curves, booleans and shape operations (extrude, revolve, mirror, fillet,
// chamfer, loft, sweep, offset, thickness, section, compound, refine, scale) on the OpenCASCADE kernel.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { makeCone, makeWedge, polygonFace, revolveFace, prism, regularPolygon, refine, compound, fuseAll, shapeFromBrepText } from '../core/geom.js';
import { placeShape, normalizePlacement, vnorm, vlen } from '../core/placement.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

// ───────────────────────── helpers used by other workbenches too

/** A face (or faces) to extrude / revolve from an input object's result: sketches and 2D objects give
 *  `faces()`; a face is used as it is; a closed wire is filled. Falls back to the shape itself (surfaces). */
export function profileOf(ctx, name, { solid = true } = {}) {
  const r = ctx.result(name);
  if (solid && typeof r.faces === 'function') { const f = r.faces(); if (f) return f; }
  if (!r.shape) throw codeError('noShape', name);
  const s = r.shape.clone();
  if (!solid) return s;
  const type = shapeKind(s);
  if (type === 'face' || type === 'shell' || type === 'solid') return s;
  if (type === 'wire' || type === 'edge') {
    try { return ctx.R.makeFace(type === 'edge' ? ctx.R.assembleWire([s]) : s); } catch { return s; }
  }
  return s;
}

export function shapeKind(shape) {
  const n = shape?.constructor?.name ?? '';
  return { Solid: 'solid', CompSolid: 'solid', Shell: 'shell', Face: 'face', Wire: 'wire', Edge: 'edge', Vertex: 'vertex', Compound: 'compound' }[n] ?? 'shape';
}

const placed = (ctx, shape) => placeShape(shape, ctx.obj.props.Placement);

/** Picked sub-elements of the input: the sub-shapes of `shape` with those names (indices into its lists). */
function pickEdges(shape, subs) {
  const edges = shape.edges;
  return subs.map((s) => /^Edge(\d+)$/.exec(s)).filter(Boolean).map((m) => edges[Number(m[1]) - 1]).filter(Boolean);
}
function pickFaces(shape, subs) {
  const faces = shape.faces;
  return subs.map((s) => /^Face(\d+)$/.exec(s)).filter(Boolean).map((m) => faces[Number(m[1]) - 1]).filter(Boolean);
}
export { pickEdges, pickFaces };

// ───────────────────────── primitives

defineType('part.box', {
  wb: 'part', icon: 'partBox', ko: '직육면체', en: 'Cube', base: 'Box',
  props: [P('Length', 'length', 10, L('길이', 'Length', 'Box', { min: 1e-7 })), P('Width', 'length', 10, L('너비', 'Width', 'Box', { min: 1e-7 })), P('Height', 'length', 10, L('높이', 'Height', 'Box', { min: 1e-7 }))],
  build: (o, ctx) => ({ shape: placed(ctx, ctx.R.makeBox([0, 0, 0], [o.props.Length, o.props.Width, o.props.Height])) }),
});

defineType('part.cylinder', {
  wb: 'part', icon: 'partCylinder', ko: '원기둥', en: 'Cylinder', base: 'Cylinder',
  props: [P('Radius', 'length', 2, L('반지름', 'Radius', 'Cylinder', { min: 1e-7 })), P('Height', 'length', 10, L('높이', 'Height', 'Cylinder', { min: 1e-7 })), P('Angle', 'angle', 360, L('각도', 'Angle', 'Cylinder', { min: 0.001, max: 360 }))],
  build: (o, ctx) => {
    const { Radius: r, Height: h, Angle: a } = o.props;
    const s = a >= 360 ? ctx.R.makeCylinder(r, h, [0, 0, 0], [0, 0, 1]) : revolveFace(ctx.R, polygonFace(ctx.R, [[0, 0, 0], [r, 0, 0], [r, 0, h], [0, 0, h]]), [0, 0, 0], [0, 0, 1], a);
    return { shape: placed(ctx, s) };
  },
});

defineType('part.sphere', {
  wb: 'part', icon: 'partSphere', ko: '구', en: 'Sphere', base: 'Sphere',
  props: [P('Radius', 'length', 5, L('반지름', 'Radius', 'Sphere', { min: 1e-7 })), P('Angle1', 'angle', -90, L('각도 1', 'Angle 1', 'Sphere', { min: -90, max: 90 })), P('Angle2', 'angle', 90, L('각도 2', 'Angle 2', 'Sphere', { min: -90, max: 90 })), P('Angle3', 'angle', 360, L('각도 3', 'Angle 3', 'Sphere', { min: 0.001, max: 360 }))],
  build: (o, ctx) => {
    const { Radius: r, Angle1: a1, Angle2: a2, Angle3: a3 } = o.props;
    if (a1 <= -90 && a2 >= 90 && a3 >= 360) return { shape: placed(ctx, ctx.R.makeSphere(r)) };
    // A zone of the sphere: the arc between the two latitudes closed through the axis, revolved.
    const lo = Math.min(a1, a2) * Math.PI / 180; const hi = Math.max(a1, a2) * Math.PI / 180;
    const pts = [[0, 0, r * Math.sin(lo)]];
    for (let i = 0; i <= 48; i++) { const t = lo + ((hi - lo) * i) / 48; pts.push([r * Math.cos(t), 0, r * Math.sin(t)]); }
    pts.push([0, 0, r * Math.sin(hi)]);
    const clean = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]) > 1e-9);
    return { shape: placed(ctx, revolveFace(ctx.R, polygonFace(ctx.R, clean), [0, 0, 0], [0, 0, 1], a3)) };
  },
});

defineType('part.cone', {
  wb: 'part', icon: 'partCone', ko: '원뿔', en: 'Cone', base: 'Cone',
  props: [P('Radius1', 'length', 2, L('반지름 1', 'Radius 1', 'Cone', { min: 0 })), P('Radius2', 'length', 4, L('반지름 2', 'Radius 2', 'Cone', { min: 0 })), P('Height', 'length', 10, L('높이', 'Height', 'Cone', { min: 1e-7 })), P('Angle', 'angle', 360, L('각도', 'Angle', 'Cone', { min: 0.001, max: 360 }))],
  build: (o, ctx) => ({ shape: placed(ctx, makeCone(ctx.R, o.props.Radius1, o.props.Radius2, o.props.Height, o.props.Angle)) }),
});

defineType('part.torus', {
  wb: 'part', icon: 'partTorus', ko: '토러스', en: 'Torus', base: 'Torus',
  props: [P('Radius1', 'length', 10, L('반지름 1', 'Radius 1', 'Torus', { min: 1e-7 })), P('Radius2', 'length', 2, L('반지름 2', 'Radius 2', 'Torus', { min: 1e-7 })), P('Angle3', 'angle', 360, L('각도', 'Angle', 'Torus', { min: 0.001, max: 360 }))],
  build: (o, ctx) => {
    const { Radius1: R1, Radius2: R2 } = o.props;
    if (R2 >= R1) throw codeError('badValue', 'Radius2 < Radius1');
    const circle = ctx.R.makeCircle(R2, [R1, 0, 0], [0, 1, 0]);
    const face = ctx.R.makeFace(ctx.R.assembleWire([circle]));
    return { shape: placed(ctx, revolveFace(ctx.R, face, [0, 0, 0], [0, 0, 1], o.props.Angle3)) };
  },
});

defineType('part.tube', {
  wb: 'part', icon: 'partTube', ko: '관', en: 'Tube', base: 'Tube',
  props: [P('OuterRadius', 'length', 5, L('바깥 반지름', 'Outer radius', 'Tube', { min: 1e-7 })), P('InnerRadius', 'length', 2, L('안 반지름', 'Inner radius', 'Tube', { min: 0 })), P('Height', 'length', 10, L('높이', 'Height', 'Tube', { min: 1e-7 }))],
  build: (o, ctx) => {
    const { OuterRadius: ro, InnerRadius: ri, Height: h } = o.props;
    if (ri >= ro) throw codeError('badValue', 'InnerRadius < OuterRadius');
    let s = ctx.R.makeCylinder(ro, h, [0, 0, 0], [0, 0, 1]);
    if (ri > 0) s = s.cut(ctx.R.makeCylinder(ri, h + 2, [0, 0, -1], [0, 0, 1]));
    return { shape: placed(ctx, s) };
  },
});

defineType('part.prism', {
  wb: 'part', icon: 'partPrism', ko: '각기둥', en: 'Prism', base: 'Prism',
  props: [P('Polygon', 'int', 6, L('변 수', 'Polygon', 'Prism', { min: 3, max: 1000 })), P('Circumradius', 'length', 2, L('외접 반지름', 'Circumradius', 'Prism', { min: 1e-7 })), P('Height', 'length', 10, L('높이', 'Height', 'Prism', { min: 1e-7 })), P('FirstAngle', 'angle', 0, L('기울기 X', 'First angle', 'Prism', { min: -89, max: 89 })), P('SecondAngle', 'angle', 0, L('기울기 Y', 'Second angle', 'Prism', { min: -89, max: 89 }))],
  build: (o, ctx) => {
    const { Polygon: n, Circumradius: r, Height: h, FirstAngle: a1, SecondAngle: a2 } = o.props;
    const face = polygonFace(ctx.R, regularPolygon(r, n));
    const v = [h * Math.tan((a1 * Math.PI) / 180), h * Math.tan((a2 * Math.PI) / 180), h];
    return { shape: placed(ctx, prism(ctx.R, face, v)) };
  },
});

defineType('part.wedge', {
  wb: 'part', icon: 'partWedge', ko: '쐐기', en: 'Wedge', base: 'Wedge',
  props: [
    P('Xmin', 'length', 0, L('X 최소', 'X min', 'Wedge')), P('Ymin', 'length', 0, L('Y 최소', 'Y min', 'Wedge')), P('Zmin', 'length', 0, L('Z 최소', 'Z min', 'Wedge')),
    P('X2min', 'length', 2, L('X2 최소', 'X2 min', 'Wedge')), P('Z2min', 'length', 2, L('Z2 최소', 'Z2 min', 'Wedge')),
    P('Xmax', 'length', 10, L('X 최대', 'X max', 'Wedge')), P('Ymax', 'length', 10, L('Y 최대', 'Y max', 'Wedge')), P('Zmax', 'length', 10, L('Z 최대', 'Z max', 'Wedge')),
    P('X2max', 'length', 8, L('X2 최대', 'X2 max', 'Wedge')), P('Z2max', 'length', 8, L('Z2 최대', 'Z2 max', 'Wedge')),
  ],
  build: (o, ctx) => ({ shape: placed(ctx, makeWedge(ctx.R, o.props)) }),
});

defineType('part.ellipsoid', {
  wb: 'part', icon: 'partEllipsoid', ko: '타원체', en: 'Ellipsoid', base: 'Ellipsoid',
  props: [P('Radius1', 'length', 2, L('반지름 1 (Z)', 'Radius 1 (Z)', 'Ellipsoid', { min: 1e-7 })), P('Radius2', 'length', 4, L('반지름 2 (X)', 'Radius 2 (X)', 'Ellipsoid', { min: 1e-7 })), P('Radius3', 'length', 0, L('반지름 3 (Y, 0 = 2와 같음)', 'Radius 3 (Y, 0 = same as 2)', 'Ellipsoid', { min: 0 }))],
  build: (o, ctx) => {
    const { Radius1: rz, Radius2: rx } = o.props;
    const ry = o.props.Radius3 > 0 ? o.props.Radius3 : rx;
    return { shape: placed(ctx, ctx.R.makeEllipsoid(rx, ry, rz)) };
  },
});

defineType('part.plane', {
  wb: 'part', icon: 'partPlane', ko: '평면', en: 'Plane', base: 'Plane',
  props: [P('Length', 'length', 10, L('길이', 'Length', 'Plane', { min: 1e-7 })), P('Width', 'length', 10, L('너비', 'Width', 'Plane', { min: 1e-7 }))],
  build: (o, ctx) => ({ shape: placed(ctx, polygonFace(ctx.R, [[0, 0, 0], [o.props.Length, 0, 0], [o.props.Length, o.props.Width, 0], [0, o.props.Width, 0]])) }),
});

defineType('part.regularPolygon', {
  wb: 'part', icon: 'partRegularPolygon', ko: '정다각형', en: 'Regular polygon', base: 'RegularPolygon',
  props: [P('Polygon', 'int', 6, L('변 수', 'Polygon', 'Polygon', { min: 3, max: 1000 })), P('Circumradius', 'length', 2, L('외접 반지름', 'Circumradius', 'Polygon', { min: 1e-7 }))],
  build: (o, ctx) => {
    const pts = regularPolygon(o.props.Circumradius, o.props.Polygon);
    return { shape: placed(ctx, polygonFace(ctx.R, pts).outerWire()) };
  },
});

defineType('part.circle', {
  wb: 'part', icon: 'partCircle', ko: '원', en: 'Circle', base: 'Circle',
  props: [P('Radius', 'length', 2, L('반지름', 'Radius', 'Circle', { min: 1e-7 })), P('Angle1', 'angle', 0, L('시작 각', 'Angle 1', 'Circle')), P('Angle2', 'angle', 360, L('끝 각', 'Angle 2', 'Circle'))],
  build: (o, ctx) => {
    const { Radius: r, Angle1: a1, Angle2: a2 } = o.props;
    const span = a2 - a1;
    if (Math.abs(span) >= 360 - 1e-9 || Math.abs(span) < 1e-9) return { shape: placed(ctx, ctx.R.makeCircle(r, [0, 0, 0], [0, 0, 1])) };
    const at = (deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180), 0];
    return { shape: placed(ctx, ctx.R.makeThreePointArc(at(a1), at(a1 + span / 2), at(a2))) };
  },
});

defineType('part.ellipse', {
  wb: 'part', icon: 'partEllipse', ko: '타원', en: 'Ellipse', base: 'Ellipse',
  props: [P('MajorRadius', 'length', 4, L('장반지름', 'Major radius', 'Ellipse', { min: 1e-7 })), P('MinorRadius', 'length', 2, L('단반지름', 'Minor radius', 'Ellipse', { min: 1e-7 }))],
  build: (o, ctx) => {
    const a = Math.max(o.props.MajorRadius, o.props.MinorRadius); const b = Math.min(o.props.MajorRadius, o.props.MinorRadius);
    return { shape: placed(ctx, ctx.R.makeEllipse(a, b, [0, 0, 0], [0, 0, 1], [1, 0, 0])) };
  },
});

defineType('part.line', {
  wb: 'part', icon: 'partLine', ko: '선', en: 'Line', base: 'Line',
  props: [P('Start', 'vector', [0, 0, 0], L('시작점', 'Start', 'Line')), P('End', 'vector', [10, 0, 0], L('끝점', 'End', 'Line'))],
  build: (o, ctx) => {
    if (vlen([o.props.End[0] - o.props.Start[0], o.props.End[1] - o.props.Start[1], o.props.End[2] - o.props.Start[2]]) < 1e-9) throw codeError('badValue', 'Start = End');
    return { shape: placed(ctx, ctx.R.makeLine(o.props.Start, o.props.End)) };
  },
});

defineType('part.point', {
  wb: 'part', icon: 'partPoint', ko: '점', en: 'Point', base: 'Vertex',
  props: [P('X', 'length', 0, L('X', 'X', 'Point')), P('Y', 'length', 0, L('Y', 'Y', 'Point')), P('Z', 'length', 0, L('Z', 'Z', 'Point'))],
  build: (o, ctx) => ({ shape: placed(ctx, ctx.R.makeVertex([o.props.X, o.props.Y, o.props.Z])), points: [[o.props.X, o.props.Y, o.props.Z]] }),
});

defineType('part.helix', {
  wb: 'part', icon: 'partHelix', ko: '나선', en: 'Helix', base: 'Helix',
  props: [P('Pitch', 'length', 1, L('피치', 'Pitch', 'Helix', { min: 1e-7 })), P('Height', 'length', 2, L('높이', 'Height', 'Helix', { min: 1e-7 })), P('Radius', 'length', 1, L('반지름', 'Radius', 'Helix', { min: 1e-7 })), P('LeftHanded', 'bool', false, L('왼나사', 'Left handed', 'Helix'))],
  build: (o, ctx) => ({ shape: placed(ctx, ctx.R.makeHelix(o.props.Pitch, o.props.Height, o.props.Radius, [0, 0, 0], [0, 0, 1], o.props.LeftHanded)) }),
});

defineType('part.spiral', {
  wb: 'part', icon: 'partSpiral', ko: '평면 나선', en: 'Spiral', base: 'Spiral',
  props: [P('Growth', 'length', 1, L('한 바퀴 증가', 'Growth', 'Spiral', { min: 1e-7 })), P('Rotations', 'float', 2, L('바퀴 수', 'Rotations', 'Spiral', { min: 0.1, max: 200 })), P('Radius', 'length', 1, L('시작 반지름', 'Radius', 'Spiral', { min: 0 }))],
  build: (o, ctx) => {
    const { Growth: g, Rotations: n, Radius: r0 } = o.props;
    const steps = Math.max(16, Math.ceil(n * 48));
    const pts = Array.from({ length: steps + 1 }, (_, i) => { const t = (n * i) / steps; const a = 2 * Math.PI * t; const r = r0 + g * t; return [r * Math.cos(a), r * Math.sin(a), 0]; });
    return { shape: placed(ctx, ctx.R.makeBSplineApproximation(pts, { tolerance: 1e-4, degMax: 5, smoothing: null })) };
  },
});

// ───────────────────────── booleans

const BOOL_PROPS = [P('Refine', 'bool', false, L('다듬기', 'Refine', 'Boolean'))];

defineType('part.cut', {
  wb: 'part', icon: 'partCut', ko: '빼기', en: 'Cut', base: 'Cut', placement: false,
  props: [P('Base', 'link', null, L('기준', 'Base', 'Boolean')), P('Tool', 'link', null, L('도구', 'Tool', 'Boolean')), ...BOOL_PROPS],
  children: (o) => [o.props.Base, o.props.Tool].filter(Boolean),
  build: (o, ctx) => {
    let s = ctx.shape(o.props.Base).cut(ctx.shape(o.props.Tool));
    if (o.props.Refine) s = refine(ctx.R, s);
    return { shape: s };
  },
});

defineType('part.fuse', {
  wb: 'part', icon: 'partFuse', ko: '합치기', en: 'Union', base: 'Fusion', placement: false,
  props: [P('Shapes', 'linkList', [], L('모양', 'Shapes', 'Boolean')), ...BOOL_PROPS],
  children: (o) => o.props.Shapes,
  build: (o, ctx) => {
    if (o.props.Shapes.length < 1) throw codeError('needTwo');
    let s = fuseAll(ctx.shapes(o.props.Shapes));
    if (o.props.Refine) s = refine(ctx.R, s);
    return { shape: s };
  },
});

defineType('part.common', {
  wb: 'part', icon: 'partCommon', ko: '교집합', en: 'Intersection', base: 'Common', placement: false,
  props: [P('Shapes', 'linkList', [], L('모양', 'Shapes', 'Boolean')), ...BOOL_PROPS],
  children: (o) => o.props.Shapes,
  build: (o, ctx) => {
    if (o.props.Shapes.length < 2) throw codeError('needTwo');
    const [first, ...rest] = ctx.shapes(o.props.Shapes);
    let s = first;
    for (const t of rest) s = s.intersect(t);
    if (o.props.Refine) s = refine(ctx.R, s);
    return { shape: s };
  },
});

defineType('part.section', {
  wb: 'part', icon: 'partSection', ko: '단면 선', en: 'Section', base: 'Section', placement: false,
  props: [P('Base', 'link', null, L('기준', 'Base', 'Section')), P('Tool', 'link', null, L('도구', 'Tool', 'Section'))],
  build: (o, ctx) => {
    const oc = ctx.R.getOC();
    const a = ctx.shape(o.props.Base); const b = ctx.shape(o.props.Tool);
    const sec = new oc.BRepAlgoAPI_Section(a.wrapped, b.wrapped, false);
    sec.ComputePCurveOn1(true); sec.Approximation(true);
    sec.Build(new oc.Message_ProgressRange());
    const s = ctx.R.cast(sec.Shape());
    sec.delete();
    return { shape: s };
  },
});

defineType('part.compound', {
  wb: 'part', icon: 'partCompound', ko: '묶음', en: 'Compound', base: 'Compound', placement: false,
  props: [P('Links', 'linkList', [], L('모양', 'Links', 'Compound'))],
  children: (o) => o.props.Links,
  build: (o, ctx) => ({ shape: compound(ctx.R, ctx.shapes(o.props.Links)) }),
});

// ───────────────────────── shape operations

defineType('part.extrude', {
  wb: 'part', icon: 'partExtrude', ko: '돌출', en: 'Extrude', base: 'Extrude', placement: false,
  props: [
    P('Base', 'link', null, L('원본', 'Base', 'Extrude')),
    P('DirMode', 'enum', 'Normal', L('방향 방식', 'Direction mode', 'Extrude', { options: ['Normal', 'Custom'] })),
    P('Dir', 'vector', [0, 0, 1], L('방향', 'Direction', 'Extrude')),
    P('LengthFwd', 'length', 10, L('앞쪽 길이', 'Length forward', 'Extrude')),
    P('LengthRev', 'length', 0, L('뒤쪽 길이', 'Length reversed', 'Extrude')),
    P('Solid', 'bool', true, L('입체 만들기', 'Solid', 'Extrude')),
    P('Reversed', 'bool', false, L('뒤집기', 'Reversed', 'Extrude')),
    P('Symmetric', 'bool', false, L('대칭', 'Symmetric', 'Extrude')),
    P('TaperAngle', 'angle', 0, L('테이퍼 각', 'Taper angle', 'Extrude', { min: -89, max: 89 })),
  ],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    const r = ctx.result(p.Base);
    let dir = p.DirMode === 'Custom' ? vnorm(p.Dir) : (r.normal ?? normalOf(ctx, r) ?? [0, 0, 1]);
    if (p.Reversed) dir = dir.map((v) => -v);
    let fwd = p.LengthFwd; let rev = p.LengthRev;
    if (p.Symmetric) { fwd = p.LengthFwd / 2; rev = p.LengthFwd / 2; }
    if (Math.abs(fwd + rev) < 1e-9) throw codeError('badValue', 'length 0');
    let profile = profileOf(ctx, p.Base, { solid: p.Solid });
    if (rev) profile = profile.translate(dir.map((v) => -v * rev));
    const total = fwd + rev;
    if (Math.abs(p.TaperAngle) > 1e-9) {
      // A tapered extrusion: a ruled loft from the profile's outline to its offset outline at the far end.
      const face = shapeKind(profile) === 'face' ? profile : profile.faces?.[0];
      if (!face) throw codeError('noFace');
      const topWire = offsetFaceWire(ctx, face, -total * Math.tan((p.TaperAngle * Math.PI) / 180)).translate(dir.map((v) => v * total));
      return { shape: thruSections(ctx, [face.outerWire(), topWire], { solid: p.Solid, ruled: true }) };
    }
    return { shape: prism(ctx.R, profile, dir.map((v) => v * total)) };
  },
});

/** The outer boundary of a planar face moved outwards by `distance` (inwards when negative), as a wire. */
export function offsetFaceWire(ctx, face, distance) {
  const oc = ctx.R.getOC();
  const mk = new oc.BRepOffsetAPI_MakeOffset(face.wrapped, oc.GeomAbs_JoinType.GeomAbs_Arc, false);
  mk.Perform(distance, 0);
  const out = ctx.R.cast(mk.Shape());
  mk.delete();
  return shapeKind(out) === 'wire' ? out : out.wires[0];
}

/** A loft through wires (BRepOffsetAPI_ThruSections). */
export function thruSections(ctx, wires, { solid = true, ruled = false } = {}) {
  const oc = ctx.R.getOC();
  const mk = new oc.BRepOffsetAPI_ThruSections(solid, ruled, 1e-6);
  for (const w of wires) { if (shapeKind(w) === 'vertex') mk.AddVertex(w.wrapped); else mk.AddWire(w.wrapped); }
  mk.CheckCompatibility(false);
  mk.Build(new oc.Message_ProgressRange());
  const s = ctx.R.cast(mk.Shape());
  mk.delete();
  return s;
}

/** The normal of a planar input (a sketch's placement, else the face's normal). */
function normalOf(ctx, r) {
  if (r.frame?.normal) return r.frame.normal;
  try {
    const s = r.shape.clone();
    const face = shapeKind(s) === 'face' ? s : s.faces?.[0];
    if (face) { const n = face.normalAt(); return [n.x, n.y, n.z]; }
  } catch { /* not planar */ }
  return null;
}

defineType('part.revolve', {
  wb: 'part', icon: 'partRevolve', ko: '회전', en: 'Revolve', base: 'Revolve', placement: false,
  props: [P('Source', 'link', null, L('원본', 'Source', 'Revolve')), P('Base', 'vector', [0, 0, 0], L('축 기준점', 'Axis base', 'Revolve')), P('Axis', 'vector', [0, 0, 1], L('축 방향', 'Axis', 'Revolve')), P('Angle', 'angle', 360, L('각도', 'Angle', 'Revolve', { min: -360, max: 360 })), P('Solid', 'bool', true, L('입체 만들기', 'Solid', 'Revolve')), P('Symmetric', 'bool', false, L('대칭', 'Symmetric', 'Revolve'))],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    let profile = profileOf(ctx, p.Source, { solid: p.Solid });
    if (p.Symmetric) profile = profile.rotate(-p.Angle / 2, p.Base, p.Axis);
    return { shape: revolveFace(ctx.R, profile, p.Base, p.Axis, p.Angle) };
  },
});

defineType('part.mirror', {
  wb: 'part', icon: 'partMirror', ko: '대칭 복사', en: 'Mirror', base: 'Mirror', placement: false,
  props: [P('Source', 'link', null, L('원본', 'Source', 'Mirror')), P('Base', 'vector', [0, 0, 0], L('평면 기준점', 'Base', 'Mirror')), P('Normal', 'vector', [1, 0, 0], L('평면 법선', 'Normal', 'Mirror'))],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => ({ shape: ctx.shape(o.props.Source).mirror(vnorm(o.props.Normal), o.props.Base) }),
});

defineType('part.fillet', {
  wb: 'part', icon: 'partFillet', ko: '모깎기', en: 'Fillet', base: 'Fillet', placement: false,
  props: [P('Base', 'linkSub', null, L('기준과 모서리', 'Base and edges', 'Fillet')), P('Radius', 'length', 1, L('반지름', 'Radius', 'Fillet', { min: 1e-7 })), P('AllEdges', 'bool', false, L('모든 모서리', 'All edges', 'Fillet'))],
  children: (o) => [o.props.Base?.obj].filter(Boolean),
  hides: (o) => [o.props.Base?.obj].filter(Boolean),
  build: (o, ctx) => {
    const link = o.props.Base;
    if (!link?.obj) throw codeError('missingInput');
    const s = ctx.shape(link.obj);
    if (o.props.AllEdges || !link.subs?.length) return { shape: s.fillet(o.props.Radius) };
    const picked = pickEdges(s, link.subs);
    if (!picked.length) throw codeError('noEdges');
    return { shape: s.fillet((e) => (picked.some((p) => p.isSame(e)) ? o.props.Radius : null)) };
  },
});

defineType('part.chamfer', {
  wb: 'part', icon: 'partChamfer', ko: '모따기', en: 'Chamfer', base: 'Chamfer', placement: false,
  props: [P('Base', 'linkSub', null, L('기준과 모서리', 'Base and edges', 'Chamfer')), P('Size', 'length', 1, L('크기', 'Size', 'Chamfer', { min: 1e-7 })), P('AllEdges', 'bool', false, L('모든 모서리', 'All edges', 'Chamfer'))],
  children: (o) => [o.props.Base?.obj].filter(Boolean),
  hides: (o) => [o.props.Base?.obj].filter(Boolean),
  build: (o, ctx) => {
    const link = o.props.Base;
    if (!link?.obj) throw codeError('missingInput');
    const s = ctx.shape(link.obj);
    if (o.props.AllEdges || !link.subs?.length) return { shape: s.chamfer(o.props.Size) };
    const picked = pickEdges(s, link.subs);
    if (!picked.length) throw codeError('noEdges');
    return { shape: s.chamfer((e) => (picked.some((p) => p.isSame(e)) ? o.props.Size : null)) };
  },
});

/** Outer wires of profiles (loft and sweep sections): a face gives its outer wire, a wire stays, an edge becomes one. */
function sectionWire(ctx, name) {
  const r = ctx.result(name);
  let s = r.shape?.clone();
  if (!s && typeof r.faces === 'function') s = r.faces();
  if (!s) throw codeError('noShape', name);
  const kind = shapeKind(s);
  if (kind === 'face') return s.outerWire();
  if (kind === 'wire') return s;
  if (kind === 'edge') return ctx.R.assembleWire([s]);
  if (kind === 'vertex') return s;
  const wires = s.wires;
  if (wires?.length) return wires[0];
  const edges = s.edges;
  if (edges?.length) return ctx.R.assembleWire(edges);
  throw codeError('noWire', name);
}

defineType('part.loft', {
  wb: 'part', icon: 'partLoft', ko: '로프트', en: 'Loft', base: 'Loft', placement: false,
  props: [P('Sections', 'linkList', [], L('단면', 'Sections', 'Loft')), P('Solid', 'bool', true, L('입체 만들기', 'Solid', 'Loft')), P('Ruled', 'bool', false, L('직선 면', 'Ruled', 'Loft')), P('Closed', 'bool', false, L('닫기', 'Closed', 'Loft'))],
  children: (o) => o.props.Sections,
  hides: (o) => o.props.Sections,
  build: (o, ctx) => {
    if (o.props.Sections.length < 2) throw codeError('needTwo');
    const wires = o.props.Sections.map((n) => sectionWire(ctx, n));
    if (o.props.Closed) wires.push(sectionWire(ctx, o.props.Sections[0]));
    const oc = ctx.R.getOC();
    const mk = new oc.BRepOffsetAPI_ThruSections(o.props.Solid, o.props.Ruled, 1e-6);
    for (const w of wires) { if (shapeKind(w) === 'vertex') mk.AddVertex(w.wrapped); else mk.AddWire(w.wrapped); }
    mk.CheckCompatibility(false);
    mk.Build(new oc.Message_ProgressRange());
    const s = ctx.R.cast(mk.Shape());
    mk.delete();
    return { shape: s };
  },
});

defineType('part.sweep', {
  wb: 'part', icon: 'partSweep', ko: '스윕', en: 'Sweep', base: 'Sweep', placement: false,
  props: [P('Sections', 'linkList', [], L('단면', 'Sections', 'Sweep')), P('Spine', 'linkSub', null, L('경로', 'Spine', 'Sweep')), P('Solid', 'bool', true, L('입체 만들기', 'Solid', 'Sweep')), P('Frenet', 'bool', false, L('프레네 틀', 'Frenet', 'Sweep')), P('Transition', 'enum', 'Transformed', L('전환', 'Transition', 'Sweep', { options: ['Transformed', 'Right corner', 'Round corner'] }))],
  children: (o) => [...o.props.Sections, o.props.Spine?.obj].filter(Boolean),
  hides: (o) => [...o.props.Sections, o.props.Spine?.obj].filter(Boolean),
  build: (o, ctx) => {
    const p = o.props;
    if (!p.Sections.length || !p.Spine?.obj) throw codeError('missingInput');
    const spineShape = ctx.shape(p.Spine.obj);
    let spine;
    if (p.Spine.subs?.length) spine = ctx.R.assembleWire(pickEdges(spineShape, p.Spine.subs));
    else if (shapeKind(spineShape) === 'wire') spine = spineShape;
    else spine = ctx.R.assembleWire(spineShape.edges);
    const oc = ctx.R.getOC();
    const mk = new oc.BRepOffsetAPI_MakePipeShell(spine.wrapped);
    mk.SetMode(p.Frenet);
    mk.SetTransitionMode(p.Transition === 'Right corner' ? oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RightCorner : p.Transition === 'Round corner' ? oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_RoundCorner : oc.BRepBuilderAPI_TransitionMode.BRepBuilderAPI_Transformed);
    for (const n of p.Sections) { const w = sectionWire(ctx, n); mk.Add(w.wrapped, false, false); }
    mk.Build(new oc.Message_ProgressRange());
    if (p.Solid) mk.MakeSolid();
    const s = ctx.R.cast(mk.Shape());
    mk.delete();
    return { shape: s };
  },
});

defineType('part.offset', {
  wb: 'part', icon: 'partOffset', ko: '3D 오프셋', en: '3D Offset', base: 'Offset', placement: false,
  props: [P('Source', 'link', null, L('원본', 'Source', 'Offset')), P('Value', 'length', 1, L('거리', 'Value', 'Offset')), P('Join', 'enum', 'Arc', L('이음', 'Join', 'Offset', { options: ['Arc', 'Intersection'] }))],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const oc = ctx.R.getOC();
    const s = ctx.shape(o.props.Source);
    const mk = new oc.BRepOffsetAPI_MakeOffsetShape();
    mk.PerformByJoin(s.wrapped, o.props.Value, 1e-6, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, o.props.Join === 'Arc' ? oc.GeomAbs_JoinType.GeomAbs_Arc : oc.GeomAbs_JoinType.GeomAbs_Intersection, false, new oc.Message_ProgressRange());
    const out = ctx.R.cast(mk.Shape());
    mk.delete();
    return { shape: out };
  },
});

defineType('part.offset2d', {
  wb: 'part', icon: 'partOffset2d', ko: '2D 오프셋', en: '2D Offset', base: 'Offset2D', placement: false,
  props: [P('Source', 'link', null, L('원본', 'Source', 'Offset')), P('Value', 'length', 1, L('거리', 'Value', 'Offset')), P('Join', 'enum', 'Arc', L('이음', 'Join', 'Offset', { options: ['Arc', 'Intersection'] }))],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const oc = ctx.R.getOC();
    const src = profileOf(ctx, o.props.Source, { solid: true });
    const face = shapeKind(src) === 'face' ? src : src.faces?.[0];
    if (!face) throw codeError('noFace');
    const mk = new oc.BRepOffsetAPI_MakeOffset(face.wrapped, o.props.Join === 'Arc' ? oc.GeomAbs_JoinType.GeomAbs_Arc : oc.GeomAbs_JoinType.GeomAbs_Intersection, false);
    mk.Perform(o.props.Value, 0);
    const wire = ctx.R.cast(mk.Shape());
    mk.delete();
    let shape = wire;
    try { shape = ctx.R.makeFace(shapeKind(wire) === 'wire' ? wire : wire.wires[0]); } catch { /* keep the wire */ }
    return { shape };
  },
});

defineType('part.thickness', {
  wb: 'part', icon: 'partThickness', ko: '두께 (속 비우기)', en: 'Thickness', base: 'Thickness', placement: false,
  props: [P('Faces', 'linkSub', null, L('기준과 열린 면', 'Base and open faces', 'Thickness')), P('Value', 'length', 1, L('두께', 'Thickness', 'Thickness', { min: 1e-7 })), P('Inward', 'bool', true, L('안쪽으로', 'Inward', 'Thickness'))],
  children: (o) => [o.props.Faces?.obj].filter(Boolean),
  hides: (o) => [o.props.Faces?.obj].filter(Boolean),
  build: (o, ctx) => {
    const link = o.props.Faces;
    if (!link?.obj) throw codeError('missingInput');
    const s = ctx.shape(link.obj);
    const faces = pickFaces(s, link.subs ?? []);
    const t = o.props.Inward ? -o.props.Value : o.props.Value;
    const out = s.shell({ thickness: t, filter: { find: () => faces } });
    return { shape: out };
  },
});

defineType('part.refine', {
  wb: 'part', icon: 'partRefine', ko: '모양 다듬기', en: 'Refine shape', base: 'Refined', placement: false,
  props: [P('Source', 'link', null, L('원본', 'Source', 'Refine'))],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => ({ shape: refine(ctx.R, ctx.shape(o.props.Source)) }),
});

defineType('part.scale', {
  wb: 'part', icon: 'partScale', ko: '크기 조절', en: 'Scale', base: 'Scale', placement: false,
  props: [P('Base', 'link', null, L('원본', 'Base', 'Scale')), P('Factor', 'float', 2, L('배율', 'Factor', 'Scale', { min: 1e-6 })), P('Center', 'vector', [0, 0, 0], L('중심', 'Center', 'Scale'))],
  children: (o) => [o.props.Base].filter(Boolean),
  hides: (o) => [o.props.Base].filter(Boolean),
  build: (o, ctx) => ({ shape: ctx.shape(o.props.Base).scale(o.props.Factor, o.props.Center) }),
});

defineType('part.ruled', {
  wb: 'part', icon: 'partRuled', ko: '직선 곡면', en: 'Ruled surface', base: 'RuledSurface', placement: false,
  props: [P('Curve1', 'link', null, L('곡선 1', 'Curve 1', 'Ruled')), P('Curve2', 'link', null, L('곡선 2', 'Curve 2', 'Ruled'))],
  build: (o, ctx) => {
    const oc = ctx.R.getOC();
    const mk = new oc.BRepOffsetAPI_ThruSections(false, true, 1e-6);
    mk.AddWire(sectionWire(ctx, o.props.Curve1).wrapped);
    mk.AddWire(sectionWire(ctx, o.props.Curve2).wrapped);
    mk.Build(new oc.Message_ProgressRange());
    const s = ctx.R.cast(mk.Shape());
    mk.delete();
    return { shape: s };
  },
});

defineType('part.face', {
  wb: 'part', icon: 'partFace', ko: '면 만들기', en: 'Make face', base: 'Face', placement: false,
  props: [P('Sources', 'linkList', [], L('원본', 'Sources', 'Face'))],
  children: (o) => o.props.Sources,
  hides: (o) => o.props.Sources,
  build: (o, ctx) => {
    const faces = o.props.Sources.map((n) => profileOf(ctx, n, { solid: true }));
    return { shape: faces.length === 1 ? faces[0] : ctx.R.makeCompound(faces) };
  },
});

defineType('part.reverse', {
  wb: 'part', icon: 'partReverse', ko: '방향 뒤집기', en: 'Reverse shape', base: 'Reversed', placement: false,
  props: [P('Source', 'link', null, L('원본', 'Source', 'Reverse'))],
  children: (o) => [o.props.Source].filter(Boolean),
  hides: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => ({ shape: ctx.R.cast(ctx.shape(o.props.Source).wrapped.Reversed()) }),
});

/** A shape kept as exact BREP text (imported files, converted meshes, "simple copy"). */
defineType('part.feature', {
  wb: 'part', icon: 'partFeature', ko: '모양', en: 'Shape', base: 'Shape',
  props: [P('Brep', 'data', '', L('BREP', 'BREP', 'Shape', { hidden: true })), P('Source', 'string', '', L('출처', 'Source', 'Shape', { readOnly: true }))],
  build: (o, ctx) => {
    if (!o.props.Brep) throw codeError('noShape');
    return { shape: placed(ctx, shapeFromBrepText(ctx.R, o.props.Brep)) };
  },
});

// ───────────────────────── commands

const sel = (app) => app.selectedObjects();
const selShapes = (app) => sel(app).filter((n) => app.hasShape(n));

for (const [id, type] of [
  ['part.box', 'part.box'], ['part.cylinder', 'part.cylinder'], ['part.sphere', 'part.sphere'], ['part.cone', 'part.cone'], ['part.torus', 'part.torus'],
  ['part.tube', 'part.tube'], ['part.prism', 'part.prism'], ['part.wedge', 'part.wedge'], ['part.ellipsoid', 'part.ellipsoid'], ['part.plane', 'part.plane'],
  ['part.regularPolygon', 'part.regularPolygon'], ['part.circle', 'part.circle'], ['part.ellipse', 'part.ellipse'], ['part.line', 'part.line'], ['part.point', 'part.point'],
  ['part.helix', 'part.helix'], ['part.spiral', 'part.spiral'],
]) createCommand(id, type);

createCommand('part.cut', 'part.cut', { needs: (app) => selShapes(app).length === 2, from: (app) => { const [a, b] = selShapes(app); return { Base: a, Tool: b }; }, hide: (p) => [p.Base, p.Tool], task: false });
createCommand('part.fuse', 'part.fuse', { needs: (app) => selShapes(app).length >= 2, from: (app) => ({ Shapes: selShapes(app) }), hide: (p) => p.Shapes, task: false });
createCommand('part.common', 'part.common', { needs: (app) => selShapes(app).length >= 2, from: (app) => ({ Shapes: selShapes(app) }), hide: (p) => p.Shapes, task: false });
createCommand('part.section', 'part.section', { needs: (app) => selShapes(app).length === 2, from: (app) => { const [a, b] = selShapes(app); return { Base: a, Tool: b }; }, task: false });
createCommand('part.compound', 'part.compound', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Links: selShapes(app) }), hide: (p) => p.Links, task: false });
createCommand('part.extrude', 'part.extrude', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0] }), hide: (p) => [p.Base] });
createCommand('part.revolve', 'part.revolve', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Source: selShapes(app)[0] }), hide: (p) => [p.Source] });
createCommand('part.mirror', 'part.mirror', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Source: selShapes(app)[0] }), hide: (p) => [p.Source] });
createCommand('part.fillet', 'part.fillet', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: app.selectionLink('Edge') }), hide: (p) => [p.Base?.obj] });
createCommand('part.chamfer', 'part.chamfer', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: app.selectionLink('Edge') }), hide: (p) => [p.Base?.obj] });
createCommand('part.loft', 'part.loft', { needs: (app) => selShapes(app).length >= 2, from: (app) => ({ Sections: selShapes(app) }), hide: (p) => p.Sections });
createCommand('part.sweep', 'part.sweep', { needs: (app) => selShapes(app).length >= 2, from: (app) => { const s = selShapes(app); return { Sections: s.slice(0, -1), Spine: { obj: s[s.length - 1], subs: [] } }; }, hide: (p) => [...p.Sections, p.Spine?.obj] });
createCommand('part.offset', 'part.offset', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Source: selShapes(app)[0] }), hide: (p) => [p.Source] });
createCommand('part.offset2d', 'part.offset2d', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Source: selShapes(app)[0] }), hide: (p) => [p.Source] });
createCommand('part.thickness', 'part.thickness', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Faces: app.selectionLink('Face') }), hide: (p) => [p.Faces?.obj] });
createCommand('part.refine', 'part.refine', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Source: selShapes(app)[0] }), hide: (p) => [p.Source], task: false });
createCommand('part.scale', 'part.scale', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Base: selShapes(app)[0] }), hide: (p) => [p.Base] });
createCommand('part.ruled', 'part.ruled', { needs: (app) => selShapes(app).length === 2, from: (app) => { const [a, b] = selShapes(app); return { Curve1: a, Curve2: b }; }, hide: (p) => [p.Curve1, p.Curve2], task: false });
createCommand('part.face', 'part.face', { needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Sources: selShapes(app) }), hide: (p) => p.Sources, task: false });
createCommand('part.reverse', 'part.reverse', { needs: (app) => selShapes(app).length === 1, from: (app) => ({ Source: selShapes(app)[0] }), hide: (p) => [p.Source], task: false });

defineCommand('part.simpleCopy', {
  icon: 'partSimpleCopy', ko: '단순 복사', en: 'Simple copy', tipKo: '선택한 객체의 모양만 독립된 새 객체로 복사합니다(매개변수 없음).', tipEn: 'Copies the shape of the selection into a new object without its parameters.',
  enabled: (app) => selShapes(app).length >= 1,
  run: (app) => app.simpleCopy(selShapes(app)),
});
defineCommand('part.checkGeometry', {
  icon: 'partCheck', ko: '형상 검사', en: 'Check geometry', tipKo: '선택한 모양이 올바른지와 위상 개수, 부피를 보고합니다.', tipEn: 'Checks the selected shapes for validity and reports their topology and volume.',
  enabled: (app) => selShapes(app).length >= 1,
  run: (app) => app.checkGeometry(selShapes(app)),
});

defineWorkbench('part', {
  icon: 'wbPart', ko: '파트', en: 'Part', order: 20,
  toolbars: [
    { id: 'part.solids', ko: '입체', en: 'Solids', items: ['part.box', 'part.cylinder', 'part.sphere', 'part.cone', 'part.torus', 'part.tube', { flyout: ['part.prism', 'part.wedge', 'part.ellipsoid', 'part.plane', 'part.regularPolygon', 'part.circle', 'part.ellipse', 'part.line', 'part.point', 'part.helix', 'part.spiral'], icon: 'partPrimitives', ko: '기본 요소', en: 'Primitives' }] },
    { id: 'part.tools', ko: '파트 도구', en: 'Part tools', items: ['part.extrude', 'part.revolve', 'part.mirror', 'part.fillet', 'part.chamfer', 'part.face', { flyout: ['part.ruled', 'part.loft', 'part.sweep', 'part.section', 'part.offset', 'part.offset2d', 'part.thickness', 'part.scale', 'part.reverse', 'part.refine'], icon: 'partLoft', ko: '고급 도구', en: 'More tools' }] },
    { id: 'part.booleans', ko: '불리언', en: 'Boolean', items: ['part.cut', 'part.fuse', 'part.common', { flyout: ['part.compound', 'part.simpleCopy', 'part.checkGeometry'], icon: 'partCompound', ko: '묶음', en: 'Compound' }] },
  ],
  menus: [{
    id: 'part', ko: '파트', en: 'Part', items: [
      { sub: { ko: '기본 요소', en: 'Primitives', icon: 'partPrimitives', items: ['part.box', 'part.cylinder', 'part.sphere', 'part.cone', 'part.torus', 'part.tube', 'part.prism', 'part.wedge', 'part.ellipsoid', 'part.plane', 'part.regularPolygon', 'part.circle', 'part.ellipse', 'part.line', 'part.point', 'part.helix', 'part.spiral'] } },
      '-', 'part.extrude', 'part.revolve', 'part.mirror', 'part.fillet', 'part.chamfer', 'part.face', 'part.ruled', 'part.loft', 'part.sweep', 'part.section',
      { sub: { ko: '오프셋 도구', en: 'Offset tools', icon: 'partOffset', items: ['part.offset', 'part.offset2d', 'part.thickness'] } },
      '-', { sub: { ko: '불리언', en: 'Boolean', icon: 'partCut', items: ['part.cut', 'part.fuse', 'part.common', 'part.section'] } },
      { sub: { ko: '묶음', en: 'Compound', icon: 'partCompound', items: ['part.compound'] } },
      '-', 'part.scale', 'part.reverse', 'part.refine', 'part.simpleCopy', '-', 'part.checkGeometry',
    ],
  }],
});

export const PART_LOADED = true;
void normalizePlacement;
