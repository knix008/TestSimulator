// Part Design: primitives inside a body (additive and subtractive), dress-ups (fillet, chamfer, draft, thickness),
// transformations (mirrored, linear and polar patterns, multi-transform of the features' tools), datums (plane,
// line, point, local coordinate system), shape binder, clone and the body boolean.
import { typeOf, P, defineType } from '../core/types.js';
import { codeError } from '../core/document.js';
import { compose, frameOf, normalizePlacement, placementFromFrame, placeShape, vnorm, vsub, vcross, vadd, vscale, vlen } from '../core/placement.js';
import { STANDARD_PLANES, faceFrame } from './sketcher.js';
import { ATTACH_MODES, attachedPlacementOf } from '../cad/attacher.js';
import { pickEdges, pickFaces, shapeKind } from './part.js';
import {
  L, solidFeature, combine, baseShape, resolveAxis, resolvePlane, firstSketchOf, vneg, vec3, rad, AXIS_KINDS, PLANE_KINDS,
} from './partdesign-core.js';

// ───────────────────────── primitives

/** Body primitives: [kind, part type, icon stem, Korean, English]. */
export const PRIMITIVES = [
  ['Box', 'part.box', '직육면체', 'box'], ['Cylinder', 'part.cylinder', '원기둥', 'cylinder'], ['Sphere', 'part.sphere', '구', 'sphere'],
  ['Cone', 'part.cone', '원뿔', 'cone'], ['Ellipsoid', 'part.ellipsoid', '타원체', 'ellipsoid'], ['Torus', 'part.torus', '토러스', 'torus'],
  ['Prism', 'part.prism', '각기둥', 'prism'], ['Wedge', 'part.wedge', '쐐기', 'wedge'],
];

for (const [kind, partType, ko, en] of PRIMITIVES) {
  const part = typeOf(partType);
  // The part primitive's own properties (all but its placement): the same geometry, built by its own build().
  const own = part.props.filter((p) => p.key !== 'Placement');
  for (const additive of [true, false]) {
    const id = `pd.${additive ? 'additive' : 'subtractive'}${kind}`;
    solidFeature(id, {
      icon: `pd${additive ? 'Additive' : 'Subtractive'}${kind}`,
      ko: `${additive ? '더하기' : '빼기'} ${ko}`, en: `${additive ? 'Additive' : 'Subtractive'} ${en}`,
      base: `${additive ? 'Additive' : 'Subtractive'}${kind}`,
      tipKo: additive ? `${ko}를 바디에 더합니다.` : `${ko} 모양을 바디에서 파냅니다.`,
      tipEn: additive ? `Adds a ${en} to the body.` : `Cuts a ${en} out of the body.`,
      placement: true, primitive: partType,
      props: own,
      build: async (o, ctx) => {
        const r = await part.build(o, ctx);
        return combine(ctx, o, r.shape, additive);
      },
    });
  }
}

// ───────────────────────── dress-ups

const dressChildren = (o) => [o.props.Base?.obj].filter(Boolean);

/** The solid a dress-up works on (the Base link's object, else the previous feature) and its picked subs. */
function dressBase(ctx, o) {
  const link = o.props.Base;
  const name = link?.obj ?? o.props.BaseFeature;
  if (!name) throw codeError('noBaseSolid');
  return { shape: ctx.shape(name), subs: link?.obj ? link.subs ?? [] : [] };
}

/** A dress-up's result: the new solid (dress-ups have no tool: patterns cannot repeat them). */
const dressResult = (shape) => ({ shape, dressup: true });

solidFeature('pd.fillet', {
  icon: 'pdFillet', ko: '모깎기', en: 'Fillet', base: 'Fillet',
  tipKo: '선택한 모서리를 둥글게 깎습니다.', tipEn: 'Rounds the selected edges.',
  props: [
    P('Base', 'linkSub', null, L('기준과 모서리', 'Base and edges', 'Fillet')),
    P('Radius', 'length', 1, L('반지름', 'Radius', 'Fillet', { min: 1e-7, task: true })),
    P('UseAllEdges', 'bool', false, L('모든 모서리', 'Use all edges', 'Fillet')),
  ],
  children: () => [],
  build: (o, ctx) => {
    const { shape, subs } = dressBase(ctx, o);
    if (o.props.UseAllEdges) return dressResult(shape.fillet(o.props.Radius));
    const picked = pickEdges(shape, subs);
    if (!picked.length) throw codeError('noEdges');
    return dressResult(shape.fillet((e) => (picked.some((p) => p.isSame(e)) ? o.props.Radius : null)));
  },
});

/** The faces of `shape` next to `edge` (one or two). */
function facesOfEdge(shape, edge) {
  return shape.faces.filter((f) => f.edges.some((e) => e.isSame(edge)));
}

solidFeature('pd.chamfer', {
  icon: 'pdChamfer', ko: '모따기', en: 'Chamfer', base: 'Chamfer',
  tipKo: '선택한 모서리를 비스듬히 깎습니다.', tipEn: 'Bevels the selected edges.',
  props: [
    P('Base', 'linkSub', null, L('기준과 모서리', 'Base and edges', 'Chamfer')),
    P('ChamferType', 'enum', 'EqualDistance', L('모따기 방식', 'Chamfer type', 'Chamfer', { options: ['EqualDistance', 'TwoDistances', 'DistanceAndAngle'], task: true })),
    P('Size', 'length', 1, L('크기', 'Size', 'Chamfer', { min: 1e-7, task: true })),
    P('Size2', 'length', 1, L('크기 2', 'Size 2', 'Chamfer', { min: 1e-7 })),
    P('Angle', 'angle', 45, L('각도', 'Angle', 'Chamfer', { min: 0.01, max: 89.99 })),
    P('FlipDirection', 'bool', false, L('방향 뒤집기', 'Flip direction', 'Chamfer')),
    P('UseAllEdges', 'bool', false, L('모든 모서리', 'Use all edges', 'Chamfer')),
  ],
  children: () => [],
  build: (o, ctx) => {
    const p = o.props;
    const { shape, subs } = dressBase(ctx, o);
    const edges = p.UseAllEdges ? shape.edges : pickEdges(shape, subs);
    if (!edges.length) throw codeError('noEdges');
    const oc = ctx.R.getOC();
    const mk = new oc.BRepFilletAPI_MakeChamfer(shape.wrapped);
    for (const e of edges) {
      if (p.ChamferType === 'EqualDistance') { mk.Add(p.Size, e.wrapped); continue; }
      const faces = facesOfEdge(shape, e);
      const face = (p.FlipDirection ? faces[1] : faces[0]) ?? faces[0];
      if (!face) throw codeError('noFace');
      if (p.ChamferType === 'TwoDistances') mk.Add(p.Size, p.Size2, e.wrapped, face.wrapped);
      else mk.AddDA(p.Size, rad(p.Angle), e.wrapped, face.wrapped);
    }
    mk.Build(new oc.Message_ProgressRange());
    if (!mk.IsDone()) { mk.delete(); throw codeError('kernel', 'chamfer'); }
    const out = ctx.R.cast(mk.Shape());
    mk.delete();
    return dressResult(out);
  },
});

solidFeature('pd.draft', {
  icon: 'pdDraft', ko: '구배', en: 'Draft', base: 'Draft',
  tipKo: '선택한 면을 중립 평면을 기준으로 기울입니다(금형 빼기 각).', tipEn: 'Tilts the selected faces about a neutral plane (a mould draft).',
  props: [
    P('Base', 'linkSub', null, L('기준과 면', 'Base and faces', 'Draft')),
    P('Angle', 'angle', 1.5, L('각도', 'Angle', 'Draft', { min: -89, max: 89, task: true })),
    P('NeutralPlane', 'linkSub', null, L('중립 평면 (면·기준 평면)', 'Neutral plane (face, datum plane)', 'Draft')),
    P('PullDirection', 'linkSub', null, L('빼는 방향 (모서리·기준선)', 'Pull direction (edge, datum line)', 'Draft')),
    P('Reversed', 'bool', false, L('반대 방향', 'Reversed', 'Draft')),
  ],
  children: () => [],
  build: (o, ctx) => {
    const p = o.props;
    const { shape, subs } = dressBase(ctx, o);
    const faces = pickFaces(shape, subs);
    if (!faces.length) throw codeError('noFaces');
    // Neutral plane: the picked one, else the plane at the bottom of the solid square to Z.
    let plane;
    if (p.NeutralPlane?.obj) plane = resolvePlane(ctx, 'Reference', p.NeutralPlane, null);
    else { const [lo] = shape.boundingBox.bounds; plane = { origin: [0, 0, lo[2]], normal: [0, 0, 1] }; }
    let pull = p.PullDirection?.obj ? resolveAxis(ctx, 'Reference', p.PullDirection, null).dir : plane.normal;
    pull = vnorm(pull);
    if (p.Reversed) pull = vneg(pull);
    const oc = ctx.R.getOC();
    const mk = new oc.BRepOffsetAPI_DraftAngle(shape.wrapped);
    const pln = new oc.gp_Pln(new oc.gp_Pnt(...plane.origin), new oc.gp_Dir(...vnorm(plane.normal)));
    const dir = new oc.gp_Dir(...pull);
    for (const f of faces) mk.Add(f.wrapped, dir, rad(p.Angle), pln, true);
    mk.Build(new oc.Message_ProgressRange());
    if (!mk.IsDone()) { mk.delete(); throw codeError('kernel', 'draft'); }
    const out = ctx.R.cast(mk.Shape());
    mk.delete(); pln.delete(); dir.delete();
    return dressResult(out);
  },
});

solidFeature('pd.thickness', {
  icon: 'pdThickness', ko: '두께', en: 'Thickness', base: 'Thickness',
  tipKo: '선택한 면을 열고 속을 비워 일정한 두께의 벽을 만듭니다.', tipEn: 'Opens the selected faces and hollows the solid to a wall thickness.',
  props: [
    P('Base', 'linkSub', null, L('기준과 열 면', 'Base and faces to open', 'Thickness')),
    P('Value', 'length', 1, L('두께', 'Thickness', 'Thickness', { min: 1e-7, task: true })),
    P('Mode', 'enum', 'Skin', L('방식', 'Mode', 'Thickness', { options: ['Skin', 'Pipe', 'RectoVerso'] })),
    P('Join', 'enum', 'Arc', L('이음', 'Join', 'Thickness', { options: ['Arc', 'Intersection'] })),
    P('Reversed', 'bool', false, L('바깥쪽으로', 'Outward', 'Thickness')),
  ],
  children: () => [],
  build: (o, ctx) => {
    const p = o.props;
    const { shape, subs } = dressBase(ctx, o);
    const faces = pickFaces(shape, subs);
    const oc = ctx.R.getOC();
    const list = new oc.NCollection_List_TopoDS_Shape();
    for (const f of faces) list.Append(f.wrapped);
    const mode = { Skin: oc.BRepOffset_Mode.BRepOffset_Skin, Pipe: oc.BRepOffset_Mode.BRepOffset_Pipe, RectoVerso: oc.BRepOffset_Mode.BRepOffset_RectoVerso }[p.Mode] ?? oc.BRepOffset_Mode.BRepOffset_Skin;
    const join = p.Join === 'Intersection' ? oc.GeomAbs_JoinType.GeomAbs_Intersection : oc.GeomAbs_JoinType.GeomAbs_Arc;
    const mk = new oc.BRepOffsetAPI_MakeThickSolid();
    mk.MakeThickSolidByJoin(shape.wrapped, list, p.Reversed ? p.Value : -p.Value, 1e-3, mode, p.Join === 'Intersection', false, join, false, new oc.Message_ProgressRange());
    if (!mk.IsDone()) { mk.delete(); list.delete(); throw codeError('kernel', 'thickness'); }
    const out = ctx.R.cast(mk.Shape());
    mk.delete(); list.delete();
    return dressResult(out);
  },
});

// ───────────────────────── transformations

/**
 * A transformation step as a list of shape maps (the identity first). Steps: { type: 'linear', direction, ref,
 * length, occurrences, reversed }, { type: 'polar', axis, ref, angle, occurrences, reversed }, { type: 'mirror',
 * plane, ref }, { type: 'scale', factor, occurrences } (scale about the tools' centre).
 */
export function stepTransforms(ctx, step, sketch) {
  const id = [(s) => s];
  const n = Math.max(1, Math.round(step.occurrences ?? 2));
  if (step.type === 'mirror') {
    const pl = resolvePlane(ctx, step.plane ?? 'YZ', step.ref ?? null, sketch);
    return [...id, (s) => s.mirror(vnorm(pl.normal), pl.origin)];
  }
  if (step.type === 'linear') {
    let { dir } = resolveAxis(ctx, step.direction ?? 'X', step.ref ?? null, sketch);
    dir = vnorm(step.reversed ? vneg(dir) : dir);
    const stepLen = step.mode === 'Offset' ? (step.offset ?? 10) : n > 1 ? (step.length ?? 10) / (n - 1) : 0;
    return Array.from({ length: n }, (_, i) => (i === 0 ? id[0] : (s) => s.translate(vscale(dir, stepLen * i))));
  }
  if (step.type === 'polar') {
    const ax = resolveAxis(ctx, step.axis ?? 'Z', step.ref ?? null, sketch);
    const dir = vnorm(step.reversed ? vneg(ax.dir) : ax.dir);
    const total = step.angle ?? 360;
    const each = step.mode === 'Offset' ? (step.offset ?? 30) : Math.abs(total) >= 360 - 1e-9 ? total / n : n > 1 ? total / (n - 1) : 0;
    return Array.from({ length: n }, (_, i) => (i === 0 ? id[0] : (s) => s.rotate(each * i, ax.origin, dir)));
  }
  if (step.type === 'scale') {
    const f = step.factor ?? 2;
    return Array.from({ length: n }, (_, i) => (i === 0 ? id[0] : (s) => {
      const [lo, hi] = s.boundingBox.bounds;
      const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
      return s.scale(1 + ((f - 1) * i) / Math.max(1, n - 1), c);
    }));
  }
  throw codeError('badValue', `transformation ${step.type}`);
}

/** All combinations of the steps' transforms (each step applied to every copy of the steps before it). */
function combineSteps(lists) {
  let out = [(s) => s];
  for (const list of lists) out = out.flatMap((a) => list.map((b) => (s) => b(a(s))));
  return out;
}

/** The tools of the original features (additive and subtractive pieces). */
function originalTools(ctx, o) {
  const tools = [];
  for (const n of o.props.Originals) {
    const r = ctx.result(n);
    if (r.tools) { for (const t of r.tools) tools.push({ shape: t.shape.clone(), additive: t.additive }); continue; }
    if (!r.tool) throw codeError('notPatternable', n);
    tools.push({ shape: r.tool.clone(), additive: r.additive !== false });
  }
  if (!tools.length) throw codeError('noOriginals');
  return tools;
}

/** Applies the transforms (all but the identity) to the originals' tools, then fuses / cuts them with the base. */
function transformBuild(o, ctx, transforms) {
  const originals = originalTools(ctx, o);
  const copies = [];
  for (const t of transforms.slice(1)) for (const x of originals) copies.push({ shape: t(x.shape.clone()), additive: x.additive });
  let shape = baseShape(ctx, o);
  if (!shape) throw codeError('noBaseSolid');
  // Additive copies first, then the subtractive ones (as the originals were applied in order, roughly).
  for (const c of copies.filter((x) => x.additive)) shape = shape.fuse(c.shape.clone());
  for (const c of copies.filter((x) => !x.additive)) shape = shape.cut(c.shape.clone());
  const result = { shape, tools: copies, occurrences: transforms.length };
  if (copies.length && copies.every((c) => c.additive === copies[0].additive)) {
    result.additive = copies[0].additive;
    result.tool = copies.length === 1 ? copies[0].shape : ctx.R.makeCompound(copies.map((c) => c.shape.clone()));
  }
  return result;
}

const ORIGINALS = () => P('Originals', 'linkList', [], L('원본 피처', 'Originals', 'Transformation'));
const transformChildren = () => [];

solidFeature('pd.mirrored', {
  icon: 'pdMirrored', ko: '대칭', en: 'Mirrored', base: 'Mirrored',
  tipKo: '선택한 피처를 평면에 대칭으로 복사합니다.', tipEn: 'Mirrors the selected features across a plane.',
  props: [
    ORIGINALS(),
    P('MirrorPlane', 'enum', 'YZ', L('대칭 평면', 'Mirror plane', 'Mirrored', { options: PLANE_KINDS, task: true })),
    P('PlaneRef', 'linkSub', null, L('평면 참조 (면·기준 평면)', 'Plane reference (face, datum plane)', 'Mirrored')),
  ],
  children: transformChildren,
  build: (o, ctx) => transformBuild(o, ctx, stepTransforms(ctx, { type: 'mirror', plane: o.props.MirrorPlane, ref: o.props.PlaneRef }, firstSketchOf(ctx.doc, o.props.Originals))),
});

solidFeature('pd.linearPattern', {
  icon: 'pdLinearPattern', ko: '직선 패턴', en: 'Linear pattern', base: 'LinearPattern',
  tipKo: '선택한 피처를 한 방향으로 여러 개 복사합니다.', tipEn: 'Repeats the selected features along a direction.',
  props: [
    ORIGINALS(),
    P('Direction', 'enum', 'X', L('방향', 'Direction', 'Linear pattern', { options: AXIS_KINDS, task: true })),
    P('DirectionRef', 'linkSub', null, L('방향 참조 (모서리·기준선)', 'Direction reference (edge, datum line)', 'Linear pattern')),
    P('Mode', 'enum', 'OverallLength', L('간격 방식', 'Mode', 'Linear pattern', { options: ['OverallLength', 'Offset'] })),
    P('Length', 'length', 30, L('전체 길이', 'Length', 'Linear pattern', { task: true })),
    P('Offset', 'length', 10, L('간격', 'Offset', 'Linear pattern')),
    P('Occurrences', 'int', 3, L('개수', 'Occurrences', 'Linear pattern', { min: 1, max: 10000, task: true })),
    P('Reversed', 'bool', false, L('반대 방향', 'Reversed', 'Linear pattern')),
  ],
  children: transformChildren,
  build: (o, ctx) => {
    const p = o.props;
    const step = { type: 'linear', direction: p.Direction, ref: p.DirectionRef, length: p.Length, offset: p.Offset, mode: p.Mode, occurrences: p.Occurrences, reversed: p.Reversed };
    return transformBuild(o, ctx, stepTransforms(ctx, step, firstSketchOf(ctx.doc, p.Originals)));
  },
});

solidFeature('pd.polarPattern', {
  icon: 'pdPolarPattern', ko: '원형 패턴', en: 'Polar pattern', base: 'PolarPattern',
  tipKo: '선택한 피처를 축 둘레로 여러 개 복사합니다.', tipEn: 'Repeats the selected features around an axis.',
  props: [
    ORIGINALS(),
    P('Axis', 'enum', 'Z', L('축', 'Axis', 'Polar pattern', { options: AXIS_KINDS, task: true })),
    P('AxisRef', 'linkSub', null, L('축 참조 (모서리·기준선)', 'Axis reference (edge, datum line)', 'Polar pattern')),
    P('Mode', 'enum', 'OverallAngle', L('간격 방식', 'Mode', 'Polar pattern', { options: ['OverallAngle', 'Offset'] })),
    P('Angle', 'angle', 360, L('각도', 'Angle', 'Polar pattern', { min: -360, max: 360, task: true })),
    P('OffsetAngle', 'angle', 30, L('사이 각', 'Offset angle', 'Polar pattern', { min: -360, max: 360 })),
    P('Occurrences', 'int', 3, L('개수', 'Occurrences', 'Polar pattern', { min: 1, max: 10000, task: true })),
    P('Reversed', 'bool', false, L('반대 방향', 'Reversed', 'Polar pattern')),
  ],
  children: transformChildren,
  build: (o, ctx) => {
    const p = o.props;
    const step = { type: 'polar', axis: p.Axis, ref: p.AxisRef, angle: p.Angle, mode: p.Mode, offset: p.OffsetAngle, occurrences: p.Occurrences, reversed: p.Reversed };
    return transformBuild(o, ctx, stepTransforms(ctx, step, firstSketchOf(ctx.doc, p.Originals)));
  },
});

solidFeature('pd.multiTransform', {
  icon: 'pdMultiTransform', ko: '다중 변환', en: 'Multi transform', base: 'MultiTransform',
  tipKo: '대칭·직선 패턴·원형 패턴·크기 단계를 겹쳐 적용합니다.', tipEn: 'Applies mirror, linear, polar and scale steps one after another.',
  props: [
    ORIGINALS(),
    P('Transformations', 'data', [], L('변환 단계', 'Transformations', 'Multi transform')),
  ],
  children: transformChildren,
  build: (o, ctx) => {
    const steps = Array.isArray(o.props.Transformations) ? o.props.Transformations : [];
    if (!steps.length) throw codeError('noTransformations');
    const sketch = firstSketchOf(ctx.doc, o.props.Originals);
    return transformBuild(o, ctx, combineSteps(steps.map((s) => stepTransforms(ctx, s, sketch))));
  },
});

// ───────────────────────── datums

const DATUM_VIEW = { ShapeColor: '#e0b040', LineColor: '#e0b040', Transparency: 70, Selectable: true };
const ATTACH_GROUP = 'Attachment';

/** Points [[x, y, z]] of the referenced vertices / edges / faces / objects (the centre of anything but a vertex). */
function refPoints(ctx, refs) {
  const out = [];
  for (const ref of refs ?? []) {
    if (!ref?.obj) continue;
    const r = ctx.result(ref.obj);
    if (!ref.subs?.length) {
      if (r.points?.length === 1) out.push(r.points[0]);
      else if (r.frame) out.push(r.frame.origin);
      else if (r.shape) { const [lo, hi] = r.shape.boundingBox.bounds; out.push([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]); }
      continue;
    }
    for (const sub of ctx.subShapes(ref)) {
      const kind = shapeKind(sub);
      if (kind === 'vertex') { const oc = ctx.R.getOC(); const p = oc.BRep_Tool.Pnt(sub.wrapped); out.push([p.X(), p.Y(), p.Z()]); p.delete?.(); }
      else if (kind === 'edge') out.push(vec3(sub.pointAt(0.5)));
      else if (kind === 'face') out.push(vec3(sub.center));
    }
  }
  return out;
}

/** The first referenced face (for FlatFace), or the frame of a referenced plane-like object. */
function refFrame(ctx, refs) {
  const ref = (refs ?? [])[0];
  if (!ref?.obj) throw codeError('noSupport');
  const r = ctx.result(ref.obj);
  if (!ref.subs?.length) {
    if (r.frame) return { origin: r.frame.origin, xDir: r.frame.xDir, normal: r.frame.normal };
    throw codeError('noSupport', ref.obj);
  }
  const [face] = ctx.subShapes({ obj: ref.obj, subs: [ref.subs[0]] });
  if (!face || shapeKind(face) !== 'face') throw codeError('noSupport', ref.subs[0]);
  return faceFrame(face);
}

/** The placement of an attachable datum (plane / coordinate system) by its MapMode, then the attachment offset. */
function attachedPlacement(ctx, p) {
  const offset = normalizePlacement(p.AttachmentOffset);
  switch (p.MapMode) {
    case 'XY': case 'XZ': case 'YZ': return compose(placementFromFrame(STANDARD_PLANES[p.MapMode]), offset);
    case 'FlatFace': return compose(placementFromFrame(refFrame(ctx, p.Support)), offset);
    case 'ObjectXY': {
      const ref = p.Support?.[0];
      if (!ref?.obj) throw codeError('noSupport');
      const target = ctx.doc.get(ref.obj);
      const base = target?.props?.Placement ?? ctx.result(ref.obj).placement;
      return compose(normalizePlacement(base), offset);
    }
    case 'ThreePoints': {
      const pts = refPoints(ctx, p.Support);
      if (pts.length < 3) throw codeError('noSupport', 'three points');
      const [a, b, c] = pts;
      const normal = vcross(vsub(b, a), vsub(c, a));
      if (vlen(normal) < 1e-12) throw codeError('badReference', 'points in a line');
      return compose(placementFromFrame({ origin: a, xDir: vsub(b, a), normal: vnorm(normal) }), offset);
    }
    default:
      // Every other attachment mode (tangent plane, normal to edge, Frenet frames, concentric, inertial …).
      if (p.MapMode && p.MapMode !== 'Deactivated' && ATTACH_MODES.includes(p.MapMode)) return attachedPlacementOf(ctx, p.MapMode, p.Support, offset);
      return offset;
  }
}

/** Attachment modes of datum planes and coordinate systems: the classic ones, then the attacher's others. */
const PLANE_MODES = ['XY', 'XZ', 'YZ', 'FlatFace', 'ThreePoints', 'ObjectXY', ...ATTACH_MODES.filter((m) => !['FlatFace', 'ObjectXY', 'Deactivated'].includes(m)), 'Deactivated'];

const attachProps = (modes, first) => [
  P('MapMode', 'enum', first, L('부착 방식', 'Map mode', ATTACH_GROUP, { options: modes, task: true })),
  P('Support', 'linkSubList', [], L('부착 대상', 'Support', ATTACH_GROUP)),
  P('AttachmentOffset', 'placement', { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, L('부착 오프셋', 'Attachment offset', ATTACH_GROUP)),
];

defineType('pd.datumPlane', {
  wb: 'partdesign', icon: 'pdDatumPlane', ko: '기준 평면', en: 'Datum plane', base: 'DatumPlane', placement: false,
  tipKo: '스케치와 대칭·구배의 기준으로 쓰는 평면을 만듭니다.', tipEn: 'Makes a plane to sketch on and to mirror or draft about.',
  view: DATUM_VIEW,
  props: [...attachProps(PLANE_MODES, 'XY'), P('Size', 'length', 20, L('표시 크기', 'Display size', 'Datum', { min: 1e-3 }))],
  build: (o, ctx) => {
    const placement = attachedPlacement(ctx, o.props);
    const f = frameOf(placement);
    const h = o.props.Size / 2;
    const corner = (u, v) => vadd(f.origin, vadd(vscale(f.xDir, u), vscale(f.yDir, v)));
    const ring = [corner(-h, -h), corner(h, -h), corner(h, h), corner(-h, h)];
    const make = () => ctx.R.makePolygon(ring);
    return { shape: make(), faces: make, frame: f, placement, normal: f.normal, lines: [{ points: [...ring, ring[0]], construction: false }] };
  },
});

defineType('pd.datumLine', {
  wb: 'partdesign', icon: 'pdDatumLine', ko: '기준선', en: 'Datum line', base: 'DatumLine', placement: false,
  tipKo: '축이나 방향의 기준으로 쓰는 직선을 만듭니다.', tipEn: 'Makes a straight line to use as an axis or direction.',
  view: DATUM_VIEW,
  props: [
    P('MapMode', 'enum', 'Z', L('부착 방식', 'Map mode', ATTACH_GROUP, { options: ['X', 'Y', 'Z', 'TwoPoints', 'Edge', 'PlaneNormal', 'Deactivated'], task: true })),
    P('Support', 'linkSubList', [], L('부착 대상', 'Support', ATTACH_GROUP)),
    P('AttachmentOffset', 'placement', { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, L('부착 오프셋', 'Attachment offset', ATTACH_GROUP)),
    P('Length', 'length', 40, L('표시 길이', 'Display length', 'Datum', { min: 1e-3 })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    let origin = [0, 0, 0]; let dir = [0, 0, 1];
    if (p.MapMode === 'X') dir = [1, 0, 0];
    else if (p.MapMode === 'Y') dir = [0, 1, 0];
    else if (p.MapMode === 'TwoPoints') {
      const pts = refPoints(ctx, p.Support);
      if (pts.length < 2) throw codeError('noSupport', 'two points');
      origin = pts[0]; dir = vsub(pts[1], pts[0]);
      if (vlen(dir) < 1e-12) throw codeError('badReference', 'same point');
    } else if (p.MapMode === 'Edge' || p.MapMode === 'PlaneNormal') {
      ({ origin, dir } = resolveAxis(ctx, 'Reference', p.Support?.[0] ?? null, null));
    }
    // The offset moves and turns the line as it would a coordinate system at its origin.
    const off = normalizePlacement(p.AttachmentOffset);
    const base = placementFromFrame({ origin, xDir: Math.abs(dir[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], normal: vnorm(dir) });
    const f = frameOf(compose(base, off));
    const half = p.Length / 2;
    const a = vadd(f.origin, vscale(f.normal, -half)); const b = vadd(f.origin, vscale(f.normal, half));
    return { shape: ctx.R.makeLine(a, b), axis: { origin: f.origin, dir: f.normal }, lines: [{ points: [a, b], construction: false }] };
  },
});

defineType('pd.datumPoint', {
  wb: 'partdesign', icon: 'pdDatumPoint', ko: '기준점', en: 'Datum point', base: 'DatumPoint', placement: false,
  tipKo: '참조로 쓰는 점을 만듭니다.', tipEn: 'Makes a point to use as a reference.',
  view: { ...DATUM_VIEW, PointSize: 6 },
  props: [
    P('MapMode', 'enum', 'Origin', L('부착 방식', 'Map mode', ATTACH_GROUP, { options: ['Origin', 'Vertex', 'Center', 'Deactivated'], task: true })),
    P('Support', 'linkSubList', [], L('부착 대상', 'Support', ATTACH_GROUP)),
    P('AttachmentOffset', 'placement', { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, L('부착 오프셋', 'Attachment offset', ATTACH_GROUP)),
  ],
  build: (o, ctx) => {
    const p = o.props;
    let at = [0, 0, 0];
    if (p.MapMode === 'Vertex' || p.MapMode === 'Center') {
      const pts = refPoints(ctx, p.Support);
      if (!pts.length) throw codeError('noSupport');
      at = p.MapMode === 'Vertex' ? pts[0] : vscale(pts.reduce((s, q) => vadd(s, q), [0, 0, 0]), 1 / pts.length);
    }
    const q = vadd(at, normalizePlacement(p.AttachmentOffset).base);
    return { shape: ctx.R.makeVertex(q), points: [q] };
  },
});

defineType('pd.localCS', {
  wb: 'partdesign', icon: 'pdLocalCS', ko: '로컬 좌표계', en: 'Local coordinate system', base: 'LocalCS', placement: false,
  tipKo: '참조로 쓰는 좌표계(원점과 세 축)를 만듭니다.', tipEn: 'Makes a coordinate system (an origin and three axes) to use as a reference.',
  view: DATUM_VIEW,
  props: [...attachProps(PLANE_MODES, 'XY'), P('Size', 'length', 10, L('표시 크기', 'Display size', 'Datum', { min: 1e-3 }))],
  build: (o, ctx) => {
    const placement = attachedPlacement(ctx, o.props);
    const f = frameOf(placement);
    const s = o.props.Size;
    const lines = [f.xDir, f.yDir, f.normal].map((d) => ({ points: [f.origin, vadd(f.origin, vscale(d, s))], construction: false }));
    return { frame: f, placement, normal: f.normal, lines, points: [f.origin], shape: ctx.R.makeVertex(f.origin) };
  },
});

// ───────────────────────── shape binder, clone, body boolean

defineType('pd.shapeBinder', {
  wb: 'partdesign', icon: 'pdShapeBinder', ko: '모양 바인더', en: 'Shape binder', base: 'ShapeBinder', placement: false,
  tipKo: '다른 객체의 모양이나 그 면·모서리를 바디 안으로 가져옵니다.', tipEn: 'Brings the shape of other objects (or their faces and edges) into the body.',
  view: { ShapeColor: '#e8a040', Transparency: 60 },
  props: [P('Support', 'linkSubList', [], L('가져올 대상', 'Support', 'Binder')), P('TraceSupport', 'bool', false, L('원본 배치 따르기', 'Trace support', 'Binder'))],
  build: (o, ctx) => {
    const parts = [];
    for (const ref of o.props.Support) {
      if (!ref?.obj) continue;
      if (ref.subs?.length) parts.push(...ctx.subShapes(ref));
      else parts.push(ctx.shape(ref.obj));
    }
    if (!parts.length) throw codeError('missingInput');
    const shape = parts.length === 1 ? parts[0] : ctx.R.makeCompound(parts);
    const out = { shape };
    // A single planar face: sketches can map onto it and pads can use it as a profile.
    if (parts.length === 1 && shapeKind(parts[0]) === 'face') {
      try { const f = faceFrame(parts[0]); out.frame = { ...f, yDir: vcross(f.normal, f.xDir) }; out.normal = f.normal; out.faces = () => shape.clone(); } catch { /* not planar */ }
    }
    return out;
  },
});

defineType('pd.clone', {
  wb: 'partdesign', icon: 'pdClone', ko: '복제', en: 'Clone', base: 'Clone',
  tipKo: '다른 바디의 결과 모양을 따라가는 복제본을 만듭니다(새 바디의 기준으로 씀).', tipEn: 'Makes a copy that follows another body’s result (used as the base of a new body).',
  props: [P('Source', 'link', null, L('원본', 'Source', 'Clone'))],
  build: (o, ctx) => {
    if (!o.props.Source) throw codeError('missingInput');
    return { shape: placeShape(ctx.shape(o.props.Source), o.props.Placement) };
  },
});

solidFeature('pd.boolean', {
  icon: 'pdBoolean', ko: '바디 불리언', en: 'Body boolean', base: 'Boolean',
  tipKo: '다른 바디를 이 바디에 더하거나 빼거나 겹치는 부분만 남깁니다.', tipEn: 'Fuses, cuts or intersects other bodies with this body.',
  props: [
    P('Type', 'enum', 'Fuse', L('방식', 'Type', 'Boolean', { options: ['Fuse', 'Cut', 'Common'], task: true })),
    P('Bodies', 'linkList', [], L('바디', 'Bodies', 'Boolean')),
  ],
  children: () => [],
  hides: (o) => o.props.Bodies,
  build: (o, ctx) => {
    const tools = ctx.shapes(o.props.Bodies);
    if (!tools.length) throw codeError('missingInput');
    let shape = baseShape(ctx, o);
    if (!shape) {
      if (o.props.Type !== 'Fuse') throw codeError('noBaseSolid');
      shape = tools.shift();
    }
    for (const t of tools) shape = o.props.Type === 'Cut' ? shape.cut(t) : o.props.Type === 'Common' ? shape.intersect(t) : shape.fuse(t);
    return { shape };
  },
});

