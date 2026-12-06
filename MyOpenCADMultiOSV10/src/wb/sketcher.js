// Sketcher workbench: the sketch object (2D geometry with geometric and dimensional constraints on a plane)
// and its commands. The geometry is the constraint-solver format of src/cad/sketch.js:
// { entities: [{ id, type: point|line|circle|arc|spline|ellipse|…, construction, … }], constraints: [{ id, type, ids, value }] }.
// Editing happens in the 3D view (src/view/sketcher.js, opened by the app).
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { compose, frameOf, normalizePlacement, placementFromFrame, vnorm, vcross, vdot } from '../core/placement.js';
import { createSketchGeometry, polyline, profiles, analyse, byId, solveSketch, cloneSketch } from '../cad/sketch.js';
import { sketchDrawing, toWorld, replicadPlane } from '../cad/features.js';
import { defineCommand, defineWorkbench } from './registry.js';
import { ATTACH_MODES, attachedPlacementOf, refsFromLinkSub } from '../cad/attacher.js';
import { layerVisible } from '../cad/sketch-parity.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });

/** Standard planes: XY (normal +Z), XZ (normal −Y, local Y up), YZ (normal +X, local X along +Y). */
export const STANDARD_PLANES = {
  XY: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] },
};
export const MAP_MODES = ['Deactivated', 'XY', 'XZ', 'YZ', 'FlatFace', 'ObjectXY', ...ATTACH_MODES.filter((m) => !['Deactivated', 'FlatFace', 'ObjectXY'].includes(m))];

/** The frame of a planar face of a built shape: origin at its centre, normal out of the material. */
export function faceFrame(face) {
  const c = face.center ?? face.pointOnSurface?.(0.5, 0.5);
  const n = face.normalAt(c);
  const normal = vnorm([n.x, n.y, n.z]);
  // Local X: along world X projected on the face, else world Y.
  let x = [1, 0, 0];
  if (Math.abs(vdot(x, normal)) > 0.9) x = [0, 1, 0];
  const xd = vnorm(vcross(vcross(normal, x), normal).map((v) => -v));
  return { origin: [c.x, c.y, c.z], xDir: xd, normal };
}

/** Where a sketch lies: its attachment (a standard plane, a face or an object's XY) plus the offset, else its placement. */
export function sketchPlacement(obj, ctx) {
  const p = obj.props;
  const offset = normalizePlacement(p.AttachmentOffset);
  switch (p.MapMode) {
    case 'XY': case 'XZ': case 'YZ': return compose(placementFromFrame(STANDARD_PLANES[p.MapMode]), offset);
    case 'FlatFace': {
      if (!p.Support?.obj || !p.Support.subs?.length) throw codeError('noSupport');
      const [face] = ctx.subShapes(p.Support);
      if (!face) throw codeError('noSupport', p.Support.subs[0]);
      return compose(placementFromFrame(faceFrame(face)), offset);
    }
    case 'ObjectXY': {
      if (!p.Support?.obj) throw codeError('noSupport');
      const target = ctx.doc.get(p.Support.obj);
      const base = target?.props?.Placement ?? ctx.result(p.Support.obj).placement;
      return compose(normalizePlacement(base), offset);
    }
    default:
      // The other attachment modes (tangent plane, normal to edge, Frenet, concentric, three points …): the attacher.
      if (p.MapMode && p.MapMode !== 'Deactivated' && ATTACH_MODES.includes(p.MapMode)) return attachedPlacementOf(ctx, p.MapMode, refsFromLinkSub(p.Support), offset);
      return normalizePlacement(p.Placement);
  }
}

/** World polylines of a sketch for the 3D view: [{ points: [[x,y,z], …], construction, closed, id }]. */
export function sketchLines(geom, frame) {
  const out = [];
  for (const e of geom.entities) {
    if (e.type === 'point' || e.type === 'text' || !layerVisible(geom, e)) continue;
    let pts;
    try { pts = polyline(geom, e); } catch { continue; }
    if (!pts?.length) continue;
    out.push({ id: e.id, construction: Boolean(e.construction), points: pts.map((uv) => toWorld(frame, uv)) });
  }
  return out;
}

/** The free points of a sketch in world coordinates (shown as dots). */
export function sketchPoints(geom, frame) {
  return geom.entities.filter((e) => e.type === 'point' && !e.hidden).map((e) => toWorld(frame, [e.x, e.y]));
}

/** The kernel edges of a sketch (open curves too) in world coordinates: what sweeps and wires use. */
function sketchEdges(R, geom, frame) {
  const edges = [];
  for (const e of geom.entities) {
    if (e.construction || e.type === 'point' || e.type === 'text') continue;
    let pts;
    try { pts = polyline(geom, e); } catch { continue; }
    if (!pts || pts.length < 2) continue;
    const w = pts.map((uv) => toWorld(frame, uv));
    try {
      if (e.type === 'line') edges.push(R.makeLine(w[0], w[w.length - 1]));
      else if (e.type === 'circle') { const c = byId(geom, e.c); edges.push(R.makeCircle(e.r, toWorld(frame, [c.x, c.y]), frame.normal)); }
      else if (e.type === 'arc' && w.length >= 3) edges.push(R.makeThreePointArc(w[0], w[Math.floor(w.length / 2)], w[w.length - 1]));
      else edges.push(R.makeBSplineApproximation(w, { tolerance: 1e-4, degMax: 3, smoothing: null }));
    } catch { /* degenerate entity */ }
  }
  return edges;
}

defineType('sketch', {
  wb: 'sketcher', icon: 'sketch', ko: '스케치', en: 'Sketch', base: 'Sketch', kind: 'sketch',
  view: { LineColor: '#ffffff', PointColor: '#ffffff', LineWidth: 2, PointSize: 4 },
  props: [
    P('MapMode', 'enum', 'XY', L('부착 방식', 'Map mode', 'Attachment', { options: MAP_MODES })),
    P('Support', 'linkSub', null, L('부착 대상', 'Support', 'Attachment')),
    P('AttachmentOffset', 'placement', { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 }, L('부착 오프셋', 'Attachment offset', 'Attachment')),
    P('MapReversed', 'bool', false, L('뒤집어 부착', 'Map reversed', 'Attachment')),
    P('Geometry', 'data', null, L('형상', 'Geometry', 'Sketch', { hidden: true })),
    P('Constraints', 'data', null, L('구속', 'Constraints', 'Sketch', { hidden: true })),
  ],
  onCreate: (obj) => { if (!obj.props.Geometry) obj.props.Geometry = createSketchGeometry(); if (!obj.props.Constraints) obj.props.Constraints = {}; },
  onLoad: (obj) => { if (!obj.props.Geometry) obj.props.Geometry = createSketchGeometry(); if (!obj.props.Constraints) obj.props.Constraints = {}; },
  build: (o, ctx) => {
    const geom = cloneSketch(o.props.Geometry ?? createSketchGeometry());
    // Dimensions driven by expressions (Constraints.<name> = …): their values before solving.
    for (const [key, value] of Object.entries(o.props.Constraints && typeof o.props.Constraints === 'object' ? o.props.Constraints : {})) {
      const c = geom.constraints.find((k) => (k.name === key || k.id === key) && !k.driven);
      if (c && Number.isFinite(Number(value))) c.value = Number(value);
    }
    let placement = sketchPlacement(o, ctx);
    if (o.props.MapReversed) placement = compose(placement, { base: [0, 0, 0], axis: [1, 0, 0], angle: 180 });
    const frame = frameOf(placement);
    // The stored geometry is solved when edited; solve again in case values came from expressions.
    try { solveSketch(geom); } catch { /* keep as stored */ }
    const status = analyse(geom);
    const lines = sketchLines(geom, frame);
    const points = sketchPoints(geom, frame);
    const R = ctx.R;
    const edges = sketchEdges(R, geom, frame);
    const regions = (() => { try { return profiles(geom).length; } catch { return 0; } })();
    const faces = () => {
      if (!regions && !geom.entities.some((e) => e.type === 'text' && !e.construction)) throw codeError('no-profile');
      const sk = sketchDrawing(geom).sketchOnPlane(replicadPlane(frame));
      return typeof sk.faces === 'function' ? sk.faces() : sk.face();
    };
    const shape = edges.length ? (edges.length === 1 ? edges[0] : R.makeCompound(edges)) : null;
    return { shape, lines, points, frame, placement, normal: frame.normal, faces, sketch: geom, dof: status.dof, solverStatus: status.status, regions };
  },
  resolve: (obj, rest) => {
    // Sketch.Constraints.<name>: a named dimension's value (driving dimensions have names in the sketcher).
    if (rest[0] === 'Constraints' && rest[1]) {
      const c = (obj.props.Geometry?.constraints ?? []).find((k) => k.name === rest[1] || k.id === rest[1]);
      if (c) return Number(c.value);
    }
    return undefined;
  },
});

/** Sketch a new sketch on the selected face (else the XY plane, or the plane chosen in the app). */
defineCommand('sketch.new', {
  icon: 'sketchNew', ko: '스케치 만들기', en: 'Create sketch', key: 'S K',
  tipKo: '새 스케치를 만들어 편집합니다. 면을 선택했으면 그 면에 붙입니다.', tipEn: 'Creates a sketch and edits it; on the selected face if there is one.',
  enabled: (app) => app.hasDoc(),
  run: (app) => app.newSketch(),
});
defineCommand('sketch.edit', {
  icon: 'sketchEdit', ko: '스케치 편집', en: 'Edit sketch',
  enabled: (app) => app.selectedObjects().some((n) => app.doc()?.get(n)?.type === 'sketch'),
  run: (app) => app.editSketch(app.selectedObjects().find((n) => app.doc().get(n)?.type === 'sketch')),
});
defineCommand('sketch.leave', {
  icon: 'sketchLeave', ko: '스케치 닫기', en: 'Leave sketch',
  enabled: (app) => app.isEditingSketch(),
  run: (app) => app.leaveSketch(true),
});
defineCommand('sketch.map', {
  icon: 'sketchMap', ko: '스케치 부착', en: 'Map sketch to face',
  tipKo: '선택한 스케치를 선택한 면에 붙입니다.', tipEn: 'Attaches the selected sketch to the selected face.',
  enabled: (app) => app.selectedObjects().some((n) => app.doc()?.get(n)?.type === 'sketch') && app.selection().some((s) => /^Face\d+$/.test(s.sub ?? '')),
  run: (app) => {
    const doc = app.doc();
    const sketch = app.selectedObjects().find((n) => doc.get(n)?.type === 'sketch');
    const face = app.selection().find((s) => /^Face\d+$/.test(s.sub ?? ''));
    // A face of a body is a face of its tip (a sketch inside that body hung on the body itself would be a cycle).
    const owner = doc.get(face.obj);
    const support = owner?.type === 'pd.body' && owner.props.Tip ? owner.props.Tip : face.obj;
    app.transact('sketch.map', () => { doc.setProp(sketch, 'MapMode', 'FlatFace'); doc.setProp(sketch, 'Support', { obj: support, subs: [face.sub] }); });
  },
});
defineCommand('sketch.validate', {
  icon: 'sketchValidate', ko: '스케치 검사', en: 'Validate sketch',
  tipKo: '열린 끝, 겹친 점, 자유도와 구속 상태를 보고합니다.', tipEn: 'Reports open ends, duplicate points, degrees of freedom and the constraint status.',
  enabled: (app) => app.selectedObjects().some((n) => app.doc()?.get(n)?.type === 'sketch'),
  run: (app) => app.validateSketch(app.selectedObjects().find((n) => app.doc().get(n)?.type === 'sketch')),
});

for (const [tool, icon, ko, en] of [
  ['point', 'skPoint', '점', 'Point'], ['line', 'skLine', '선', 'Line'], ['centerline', 'skConstruction', '보조선', 'Construction line'],
  ['arc3', 'skArc3', '3점 호', 'Arc by 3 points'], ['centerArc', 'skArc', '중심 호', 'Center arc'], ['tangentArc', 'skTangentArc', '접선 호', 'Tangent arc'],
  ['circle', 'skCircle', '원', 'Circle'], ['circle3', 'skCircle3', '3점 원', 'Circle by 3 points'], ['ellipse', 'skEllipse', '타원', 'Ellipse'], ['partialEllipse', 'skEllipseArc', '타원 호', 'Arc of ellipse'],
  ['parabola', 'skParabola', '포물선', 'Parabola'], ['conic', 'skConic', '원뿔 곡선', 'Conic'],
  ['rect', 'skRect', '직사각형', 'Rectangle'], ['centerRect', 'skCenterRect', '중심 직사각형', 'Centered rectangle'], ['rect3', 'skRect3', '3점 사각형', 'Rectangle by 3 points'], ['parallelogram', 'skParallelogram', '평행사변형', 'Parallelogram'],
  ['polygon', 'skPolygon', '정다각형', 'Regular polygon'], ['slot', 'skSlot', '슬롯', 'Slot'], ['slotArc3', 'skArcSlot', '호 슬롯', 'Arc slot'],
  ['spline', 'skBSpline', 'B-스플라인', 'B-spline'], ['styleSpline', 'skStyleSpline', '스타일 스플라인', 'Style spline'], ['equation', 'skEquation', '수식 곡선', 'Equation curve'], ['text', 'skText', '글자', 'Text'],
  ['sketchFillet', 'skFillet', '스케치 모깎기', 'Sketch fillet'], ['sketchChamfer', 'skChamfer', '스케치 모따기', 'Sketch chamfer'],
  ['trim', 'skTrim', '자르기', 'Trim'], ['extend', 'skExtend', '늘이기', 'Extend'], ['split', 'skSplit', '나누기', 'Split'],
  ['dimension', 'skDimension', '치수', 'Dimension'],
]) {
  defineCommand(`sk.${tool}`, { icon, ko, en, enabled: (app) => app.isEditingSketch(), checked: (app) => app.sketchTool() === tool, run: (app) => app.setSketchTool(tool) });
}

for (const [rel, icon, ko, en] of [
  ['coincident', 'skcCoincident', '일치', 'Coincident'], ['pointOnObject', 'skcPointOnObject', '선 위의 점', 'Point on object'], ['horizontal', 'skcHorizontal', '수평', 'Horizontal'], ['vertical', 'skcVertical', '수직', 'Vertical'],
  ['parallel', 'skcParallel', '평행', 'Parallel'], ['perpendicular', 'skcPerpendicular', '직각', 'Perpendicular'], ['tangent', 'skcTangent', '접선', 'Tangent'], ['equal', 'skcEqual', '같음', 'Equal'],
  ['symmetric', 'skcSymmetric', '대칭', 'Symmetric'], ['concentric', 'skcConcentric', '동심', 'Concentric'], ['midpoint', 'skcMidpoint', '중점', 'Midpoint'], ['collinear', 'skcCollinear', '한 직선', 'Collinear'], ['fix', 'skcLock', '고정', 'Lock'],
]) {
  defineCommand(`skc.${rel}`, { icon, ko, en, enabled: (app) => app.isEditingSketch() && app.sketchCanRelate(rel), run: (app) => app.sketchRelate(rel) });
}
for (const [dim, icon, ko, en] of [
  ['distance', 'skcDistance', '거리', 'Distance'], ['hdistance', 'skcHDistance', '수평 거리', 'Horizontal distance'], ['vdistance', 'skcVDistance', '수직 거리', 'Vertical distance'],
  ['radius', 'skcRadius', '반지름', 'Radius'], ['diameter', 'skcDiameter', '지름', 'Diameter'], ['angle', 'skcAngle', '각도', 'Angle'], ['arcLength', 'skcArcLength', '호 길이', 'Arc length'],
]) {
  defineCommand(`skd.${dim}`, { icon, ko, en, enabled: (app) => app.isEditingSketch() && app.sketchCanDimension(dim), run: (app) => app.sketchDimension(dim) });
}
defineCommand('sk.construction', { icon: 'skToggleConstruction', ko: '보조선 전환', en: 'Toggle construction', enabled: (app) => app.isEditingSketch(), run: (app) => app.sketchToggleConstruction() });
defineCommand('sk.offset', { icon: 'skOffset', ko: '오프셋', en: 'Offset', enabled: (app) => app.isEditingSketch(), run: (app) => app.sketchOffset() });
defineCommand('sk.mirror', { icon: 'skMirror', ko: '대칭 복사', en: 'Symmetry', enabled: (app) => app.isEditingSketch(), run: (app) => app.sketchMirror() });
defineCommand('sk.arrayLinear', { icon: 'skArray', ko: '직선 배열', en: 'Rectangular array', enabled: (app) => app.isEditingSketch(), run: (app) => app.sketchPattern('linear') });
defineCommand('sk.arrayPolar', { icon: 'skPolarArray', ko: '원형 배열', en: 'Polar array', enabled: (app) => app.isEditingSketch(), run: (app) => app.sketchPattern('circular') });
defineCommand('sk.viewSection', { icon: 'skViewSection', ko: '단면 보기', en: 'View section', enabled: (app) => app.isEditingSketch(), checked: (app) => app.sketchSectionView?.() ?? false, run: (app) => app.toggleSketchSection() });
defineCommand('sk.viewSketch', { icon: 'skViewSketch', ko: '스케치 보기', en: 'View sketch', enabled: (app) => app.isEditingSketch(), run: (app) => app.viewSketch() });

defineWorkbench('sketcher', {
  icon: 'wbSketcher', ko: '스케처', en: 'Sketcher', order: 15,
  toolbars: [
    { id: 'sk.mode', ko: '스케처', en: 'Sketcher', items: ['sketch.new', 'sketch.edit', 'sketch.leave', 'sketch.map', 'sk.viewSketch', 'sk.viewSection', 'sketch.validate'] },
    { id: 'sk.geometry', ko: '스케치 형상', en: 'Sketcher geometries', items: ['sk.point', 'sk.line', { flyout: ['sk.centerArc', 'sk.arc3', 'sk.tangentArc'], icon: 'skArc', ko: '호', en: 'Arc' }, { flyout: ['sk.circle', 'sk.circle3'], icon: 'skCircle', ko: '원', en: 'Circle' }, { flyout: ['sk.ellipse', 'sk.partialEllipse', 'sk.parabola', 'sk.conic'], icon: 'skEllipse', ko: '원뿔 곡선', en: 'Conics' }, { flyout: ['sk.rect', 'sk.centerRect', 'sk.rect3', 'sk.parallelogram'], icon: 'skRect', ko: '사각형', en: 'Rectangles' }, 'sk.polygon', { flyout: ['sk.slot', 'sk.slotArc3'], icon: 'skSlot', ko: '슬롯', en: 'Slots' }, { flyout: ['sk.spline', 'sk.styleSpline', 'sk.equation'], icon: 'skBSpline', ko: '스플라인', en: 'Splines' }, 'sk.text', { flyout: ['sk.sketchFillet', 'sk.sketchChamfer'], icon: 'skFillet', ko: '모깎기', en: 'Fillets' }, 'sk.trim', 'sk.extend', 'sk.split', 'sk.centerline', 'sk.construction'] },
    { id: 'sk.constraints', ko: '구속', en: 'Constraints', items: ['skc.coincident', 'skc.pointOnObject', 'skc.horizontal', 'skc.vertical', 'skc.parallel', 'skc.perpendicular', 'skc.tangent', 'skc.equal', 'skc.symmetric', { flyout: ['skc.concentric', 'skc.midpoint', 'skc.collinear'], icon: 'skcConcentric', ko: '기타 구속', en: 'More' }, 'skc.fix', 'sk.dimension', { flyout: ['skd.distance', 'skd.hdistance', 'skd.vdistance', 'skd.radius', 'skd.diameter', 'skd.angle', 'skd.arcLength'], icon: 'skcDistance', ko: '치수', en: 'Dimensions' }] },
    { id: 'sk.tools', ko: '스케처 도구', en: 'Sketcher tools', items: ['sk.offset', 'sk.mirror', 'sk.arrayLinear', 'sk.arrayPolar'] },
  ],
  menus: [{
    id: 'sketch', ko: '스케치', en: 'Sketch', items: ['sketch.new', 'sketch.edit', 'sketch.leave', 'sketch.map', 'sketch.validate', '-', 'sk.viewSketch', 'sk.viewSection', '-',
      { sub: { ko: '스케치 형상', en: 'Sketcher geometries', icon: 'skLine', items: ['sk.point', 'sk.line', 'sk.centerline', 'sk.centerArc', 'sk.arc3', 'sk.tangentArc', 'sk.circle', 'sk.circle3', 'sk.ellipse', 'sk.partialEllipse', 'sk.parabola', 'sk.conic', 'sk.rect', 'sk.centerRect', 'sk.rect3', 'sk.parallelogram', 'sk.polygon', 'sk.slot', 'sk.slotArc3', 'sk.spline', 'sk.styleSpline', 'sk.equation', 'sk.text', 'sk.sketchFillet', 'sk.sketchChamfer', 'sk.trim', 'sk.extend', 'sk.split', 'sk.construction'] } },
      { sub: { ko: '구속', en: 'Constraints', icon: 'skcCoincident', items: ['skc.coincident', 'skc.pointOnObject', 'skc.horizontal', 'skc.vertical', 'skc.parallel', 'skc.perpendicular', 'skc.tangent', 'skc.equal', 'skc.symmetric', 'skc.concentric', 'skc.midpoint', 'skc.collinear', 'skc.fix', '-', 'sk.dimension', 'skd.distance', 'skd.hdistance', 'skd.vdistance', 'skd.radius', 'skd.diameter', 'skd.angle', 'skd.arcLength'] } },
      { sub: { ko: '스케처 도구', en: 'Sketcher tools', icon: 'skOffset', items: ['sk.offset', 'sk.mirror', 'sk.arrayLinear', 'sk.arrayPolar'] } }],
  }],
});
