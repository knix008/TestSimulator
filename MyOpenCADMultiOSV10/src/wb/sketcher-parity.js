// More of the Sketcher: B-splines by control points (open and periodic) and their editing (knots, degree,
// multiplicity, join, convert, information), the polyline, rounded rectangle, arc of hyperbola, ellipse by its axis
// and the triangle … octagon tools, external geometry (projection and intersection) and carbon copy, the block,
// refraction, internal alignment, radius-or-diameter and horizontal-or-vertical constraints, driving / reference and
// active / inactive switches, selection helpers, clean-up tools, move / copy / clone / rotate / scale, merge /
// mirror / reorient of whole sketches, grid and object snapping, and layers. The work itself is in
// src/cad/sketch-parity.js and src/view/sketcher-extra.js.
import { defineCommand, WORKBENCHES } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { byId, ORIGIN, createSketchGeometry } from '../cad/sketch.js';
import { toWorld, toSketch } from '../cad/features.js';
import { setDriven } from '../cad/sketch-diagnose.js';
import { POLYLINE_MODES } from '../view/sketcher-extra.js';
import {
  insertKnotAt, increaseDegree, decreaseDegree, changeKnotMultiplicity, knotsOf, convertToBSpline, joinCurves, bsplineOf, addExternalPolyline, carbonCopy,
  setPoleWeight, poleWeights,
  mergeGeometries, mirrorGeometry, addBlock, addRefraction, addInternalAlignment, radiamDimension, horizontalOrVertical, toggleActive, removeAxesAlignment,
  freeElements, conflictingConstraints, redundantConstraints, constraintsOf, elementsOf, removeRedundant, autoConstrain, copyThrough, moveEntities, rotateEntities,
  scaleEntities, deleteAllGeometry, deleteAllConstraints, setLayer, toggleLayer, POLYGON_SIDES,
} from '../cad/sketch-parity.js';

const editing = (app) => app.isEditingSketch();
const ed = (app) => app.sketchEditor?.() ?? null;
const tr = (app, ko, en) => (app.language() === 'ko' ? ko : en);
const selected = (app, pred = () => true) => { const e = ed(app); return e ? e.selection.filter((id) => { const x = byId(e.sketch, id); return x && pred(x); }) : []; };
const splines = (app) => selected(app, (x) => x.type === 'spline');
const selConstraints = (app) => { const e = ed(app); return e ? e.selection.filter((id) => e.sketch.constraints.some((c) => c.id === id)) : []; };
/** Runs an edit on the open sketch, then solves, keeps an undo step and redraws. */
function edit(app, label, fn) {
  const e = ed(app);
  if (!e) return null;
  const out = fn(e.sketch, e);
  app.sketchEdited(label);
  return out;
}
/** Selects ids in the open sketch (no edit). */
function selectIds(app, ids) {
  const e = ed(app);
  if (!e) return [];
  e.selection = [...ids];
  e.render();
  e.api.onState?.();
  return e.selection;
}

// ───────────────────────── drawing tools

for (const [tool, icon, ko, en, tipKo, tipEn] of [
  ['bspline', 'skBSplineCtrl', 'B-스플라인 (조정점)', 'B-spline by control points', '조정점을 차례로 찍어 B-스플라인을 그립니다(Enter·Esc로 끝).', 'Draws a B-spline through clicked control points (Enter or Esc ends it).'],
  ['bsplinePeriodic', 'skBSplinePeriodic', '닫힌 B-스플라인', 'Periodic B-spline', '조정점을 찍어 끊김 없이 닫힌 B-스플라인을 그립니다.', 'Draws a closed, smooth B-spline through clicked control points.'],
  ['polyline', 'skPolyline', '폴리선', 'Polyline', '선과 호를 이어 그립니다. 폴리선 방식 명령으로 직선·접선 호·수직 호를 바꿉니다.', 'Draws joined lines and arcs; the polyline mode switches between line, tangent arc and perpendicular arc.'],
  ['roundedRect', 'skRoundedRect', '둥근 사각형', 'Rounded rectangle', '모서리가 둥근 사각형을 그립니다.', 'Draws a rectangle with rounded corners.'],
  ['hyperbolaArc', 'skHyperbola', '쌍곡선 호', 'Arc of hyperbola', '중심, 꼭짓점, 곡선 위 한 점으로 쌍곡선 호를 그립니다.', 'Draws an arc of hyperbola by its centre, vertex and a point on it.'],
  ['ellipseAxis', 'skEllipseAxis', '축으로 타원', 'Ellipse by axis', '긴 축의 두 끝과 곡선 위 한 점으로 타원을 그립니다.', 'Draws an ellipse by the ends of its major axis and a point on it.'],
]) {
  defineCommand(`sk.${tool}`, { icon, ko, en, tipKo, tipEn, enabled: editing, checked: (app) => app.sketchTool() === tool, run: (app) => app.setSketchTool(tool) });
}
for (const [name, n, icon, ko, en] of [
  ['triangle', 3, 'skTriangle', '정삼각형', 'Triangle'], ['square', 4, 'skSquare', '정사각형', 'Square'], ['pentagon', 5, 'skPentagon', '정오각형', 'Pentagon'],
  ['hexagon', 6, 'skHexagon', '정육각형', 'Hexagon'], ['heptagon', 7, 'skHeptagon', '정칠각형', 'Heptagon'], ['octagon', 8, 'skOctagon', '정팔각형', 'Octagon'],
]) {
  defineCommand(`sk.${name}`, {
    icon, ko, en, tipKo: `중심과 꼭짓점 하나로 ${ko}을 그립니다.`, tipEn: `Draws a ${en.toLowerCase()} by its centre and a corner.`, enabled: editing,
    checked: (app) => app.sketchTool() === 'polygon' && ed(app)?.polygonSides === n,
    run: (app) => { const e = ed(app); if (!e) return; e.polygonSides = n; app.setSketchTool('polygon'); },
  });
}
void POLYGON_SIDES;
defineCommand('sk.polylineMode', {
  icon: 'skPolylineMode', ko: '폴리선 방식 바꾸기', en: 'Switch polyline mode', tipKo: '폴리선의 다음 구간을 직선 → 접선 호 → 수직 호 순서로 바꿉니다.', tipEn: 'Switches the next polyline segment: line → tangent arc → perpendicular arc.',
  enabled: (app) => editing(app) && app.sketchTool() === 'polyline',
  run: (app) => { const e = ed(app); const i = POLYLINE_MODES.indexOf(e.polylineMode ?? 'line'); e.polylineMode = POLYLINE_MODES[(i + 1) % POLYLINE_MODES.length]; e.render(); return e.polylineMode; },
});

// ───────────────────────── B-spline tools

defineCommand('sk.bsInsertKnot', {
  icon: 'skKnotInsert', ko: '매듭 넣기', en: 'Insert knot', tipKo: '고른 B-스플라인에 매듭을 넣습니다(모양은 그대로, 조정점이 하나 늘어남).', tipEn: 'Inserts a knot into the selected B-spline (the same curve, one more control point).',
  enabled: (app) => splines(app).length >= 1,
  run: async (app) => {
    const v = await app.form({ ko: '매듭 넣기', en: 'Insert knot', icon: 'skKnotInsert', fields: [{ key: 't', kind: 'float', ko: '곡선 위 위치 (0 ~ 1)', en: 'Position along the curve (0 to 1)', value: 0.5, min: 0.001, max: 0.999 }] });
    if (!v) return null;
    return edit(app, 'op.bsplineKnot', (s) => splines(app).map((id) => insertKnotAt(s, id, v.t)));
  },
});
for (const [id, icon, ko, en, tipKo, tipEn, fn] of [
  ['sk.bsIncreaseDegree', 'skDegreeUp', '차수 올리기', 'Increase B-spline degree', '고른 B-스플라인의 차수를 하나 올립니다(모양 그대로).', 'Raises the degree of the selected B-splines by one (same curve).', increaseDegree],
  ['sk.bsDecreaseDegree', 'skDegreeDown', '차수 내리기', 'Decrease B-spline degree', '고른 B-스플라인의 차수를 하나 내립니다(가장 가까운 모양).', 'Lowers the degree of the selected B-splines by one (the nearest curve).', decreaseDegree],
  ['sk.bsIncreaseMultiplicity', 'skKnotMultUp', '매듭 중복도 올리기', 'Increase knot multiplicity', '가운데 매듭의 중복도를 올립니다(꺾일 수 있게).', 'Raises the multiplicity of the middle knot (the curve may bend sharply there).', (s, x) => changeKnotMultiplicity(s, x, +1)],
  ['sk.bsDecreaseMultiplicity', 'skKnotMultDown', '매듭 중복도 내리기', 'Decrease knot multiplicity', '가운데 매듭의 중복도를 내립니다(더 매끄럽게).', 'Lowers the multiplicity of the middle knot (smoother).', (s, x) => changeKnotMultiplicity(s, x, -1)],
]) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: (app) => splines(app).length >= 1, run: (app) => edit(app, 'op.bspline', (s) => splines(app).map((x) => fn(s, x))) });
}
defineCommand('sk.bsConvert', {
  icon: 'skToBSpline', ko: 'B-스플라인으로 바꾸기', en: 'Convert to B-spline', tipKo: '고른 선·호·원·원뿔 곡선을 B-스플라인으로 바꿉니다.', tipEn: 'Converts the selected lines, arcs, circles and conics into B-splines.',
  enabled: (app) => selected(app, (x) => x.type !== 'point').length >= 1,
  run: (app) => edit(app, 'op.bspline', (s, e) => { const made = convertToBSpline(s, selected(app, (x) => x.type !== 'point')); e.selection = made.map((x) => x.id); return made; }),
});
defineCommand('sk.bsJoin', {
  icon: 'skJoinCurves', ko: '곡선 잇기', en: 'Join curves', tipKo: '끝이 맞닿은 두 곡선을 하나의 B-스플라인으로 잇습니다.', tipEn: 'Joins two curves that meet end to end into one B-spline.',
  enabled: (app) => selected(app, (x) => x.type !== 'point').length === 2,
  run: (app) => edit(app, 'op.bspline', (s, e) => { const [a, b] = selected(app, (x) => x.type !== 'point'); const j = joinCurves(s, a, b); e.selection = j ? [j.id] : []; return j; }),
});
/** The B-spline control points among the selection: [{ id (the spline), index (its pole) }]. */
function selectedPoles(app) {
  const e = ed(app);
  if (!e) return [];
  const out = [];
  for (const pid of selected(app, (x) => x.type === 'point')) {
    for (const sp of e.sketch.entities) {
      if (sp.type !== 'spline' || !sp.bspline) continue;
      const index = sp.pts.indexOf(pid);
      if (index >= 0) out.push({ id: sp.id, index });
    }
  }
  return out;
}
defineCommand('sk.bsPoleWeight', {
  icon: 'skBsPoleWeight', ko: '조정점 가중치 정하기', en: 'Set control point weight',
  tipKo: 'B-스플라인 조정점의 가중치를 정합니다(1보다 크면 곡선이 그 점 쪽으로 당겨지고, 작으면 멀어짐). 조정점을 고르거나, B-스플라인 하나를 골라 몇 번째 조정점인지 정합니다.',
  tipEn: 'Sets the weight of B-spline control points (above 1 pulls the curve towards the point, below 1 pushes it away). Select control points, or one B-spline and give the number of its control point.',
  enabled: (app) => selectedPoles(app).length >= 1 || selected(app, (x) => x.type === 'spline' && Boolean(x.bspline)).length === 1,
  run: async (app) => {
    const e = ed(app);
    if (!e) return null;
    let targets = selectedPoles(app);
    const fields = [];
    let only = null;
    if (!targets.length) {
      only = byId(e.sketch, selected(app, (x) => x.type === 'spline' && Boolean(x.bspline))[0]);
      if (!only) return null;
      fields.push({ key: 'pole', kind: 'int', ko: '조정점 번호', en: 'Control point number', value: 1, min: 1, max: poleWeights(e.sketch, only).length });
    }
    const first = targets[0] ?? { id: only.id, index: 0 };
    fields.push({ key: 'w', kind: 'float', ko: '가중치 (0 보다 큼)', en: 'Weight (above 0)', value: poleWeights(e.sketch, byId(e.sketch, first.id))[first.index] ?? 1, min: 0.001, max: 1000 });
    const v = await app.form({ ko: '조정점 가중치 정하기', en: 'Set control point weight', icon: 'skBsPoleWeight', fields });
    if (!v) return null;
    if (only) targets = [{ id: only.id, index: Math.max(0, Math.round(Number(v.pole) || 1) - 1) }];
    return edit(app, 'op.bsplineWeight', (s) => targets.map((t) => setPoleWeight(s, t.id, t.index, v.w)));
  },
});
defineCommand('sk.bsInfo', {
  icon: 'skBSplineInfo', ko: 'B-스플라인 정보', en: 'B-spline information', tipKo: '고른 B-스플라인의 차수, 매듭과 중복도, 조정점 수를 보고합니다.', tipEn: 'Reports the degree, knots with their multiplicities and control points of the selected B-splines.',
  enabled: (app) => splines(app).length >= 1,
  run: (app) => {
    const e = ed(app);
    const out = splines(app).map((id) => { const x = byId(e.sketch, id); const s = bsplineOf(e.sketch, x); return { id, degree: s.degree, knots: knotsOf(e.sketch, id), poles: s.ctrl.length, weights: x.bspline?.weights ? poleWeights(e.sketch, x) : null }; });
    for (const x of out) app.report(`${x.id}: ${tr(app, '차수', 'degree')} ${x.degree} · ${tr(app, '조정점', 'control points')} ${x.poles} · ${tr(app, '매듭', 'knots')} ${x.knots.map((k) => `${Math.round(k.u * 1000) / 1000}${k.m > 1 ? `×${k.m}` : ''}`).join(', ')}${x.weights ? ` · ${tr(app, '가중치', 'weights')} ${x.weights.map((w) => Math.round(w * 1000) / 1000).join(', ')}` : ''}`);
    app.showReport?.();
    return out;
  },
});

// ───────────────────────── external geometry, carbon copy

const sketchFrame = (app) => ed(app)?.frame ?? null;
const shapeObjects = (app) => (app.doc()?.list() ?? []).filter((o) => app.hasShape(o.name) && o.name !== app.state?.editing?.name);

/** Sample points of an edge in sketch coordinates. */
function edgeIn2D(edge, frame, n = 24) {
  const straight = edge.geomType === 'LINE';
  const ts = straight ? [0, 1] : Array.from({ length: n + 1 }, (_, i) => i / n);
  return ts.map((t) => { const p = edge.pointAt(t); return toSketch(frame, [p.x, p.y, p.z]); });
}
const isClosedEdge = (edge) => { const a = edge.startPoint; const b = edge.endPoint; return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-7; };

async function pickObjectForm(app, title, icon, withEdges) {
  const list = shapeObjects(app);
  if (!list.length) return null;
  const fields = [{ key: 'obj', kind: 'enum', ko: '객체', en: 'Object', value: list[0].name, options: list.map((o) => ({ value: o.name, ko: o.label, en: o.label })) }];
  if (withEdges) fields.push({ key: 'edges', kind: 'string', ko: '모서리 (예: Edge1, Edge3 · 비우면 전부)', en: 'Edges (e.g. Edge1, Edge3; empty: all)', value: '' }, { key: 'defining', kind: 'bool', ko: '형상으로 쓰기 (보조선 아님)', en: 'Defining geometry (not construction)', value: false });
  return app.form({ ...title, icon, fields });
}

/** Projects edges of another object onto the sketch plane as fixed external geometry. */
export function projectEdges(sketch, frame, edges, { defining = false } = {}) {
  return edges.map((edge) => addExternalPolyline(sketch, edgeIn2D(edge, frame), { closed: isClosedEdge(edge), defining }));
}

defineCommand('sk.external', {
  icon: 'skExternal', ko: '외부 형상 투영', en: 'External geometry', tipKo: '다른 객체의 모서리를 스케치 평면에 투영해 고정된 참조 선으로 넣습니다.', tipEn: 'Projects edges of another object onto the sketch plane as fixed reference lines.',
  enabled: (app) => editing(app) && shapeObjects(app).length > 0,
  run: async (app) => {
    const v = await pickObjectForm(app, { ko: '외부 형상 투영', en: 'External geometry' }, 'skExternal', true);
    if (!v) return null;
    const shape = app.result(v.obj).shape;
    const names = String(v.edges ?? '').split(/[\s,;]+/).filter(Boolean);
    const edges = names.length ? names.map((n) => shape.edges[Number(/\d+/.exec(n)?.[0]) - 1]).filter(Boolean) : shape.edges;
    return edit(app, 'op.external', (s) => projectEdges(s, sketchFrame(app), edges, { defining: v.defining }));
  },
});

/** The outline where a shape crosses a sketch's plane, as external geometry. */
export function intersectionEdges(R, shape, frame) {
  const oc = R.getOC();
  const pln = new oc.gp_Pln(new oc.gp_Pnt(...frame.origin), new oc.gp_Dir(...frame.normal));
  const sec = new oc.BRepAlgoAPI_Section(shape.wrapped, pln, false);
  sec.ComputePCurveOn1(true); sec.Approximation(true);
  sec.Build(new oc.Message_ProgressRange());
  const out = R.cast(sec.Shape());
  sec.delete(); pln.delete();
  return out.edges ?? [];
}
defineCommand('sk.externalIntersection', {
  icon: 'skExternalCut', ko: '외부 교차선', en: 'External intersection', tipKo: '다른 객체가 스케치 평면을 지나는 선을 참조 선으로 넣습니다.', tipEn: 'Adds the outline where another object crosses the sketch plane as reference lines.',
  enabled: (app) => editing(app) && shapeObjects(app).length > 0,
  run: async (app) => {
    const v = await pickObjectForm(app, { ko: '외부 교차선', en: 'External intersection' }, 'skExternalCut', false);
    if (!v) return null;
    const R = await app.kernel();
    const edges = intersectionEdges(R, app.result(v.obj).shape, sketchFrame(app));
    return edit(app, 'op.external', (s) => projectEdges(s, sketchFrame(app), edges));
  },
});

/** Carbon copy: another sketch's geometry and constraints, moved from its plane onto this one. */
export function carbonCopyInto(target, frame, source, sourceFrame) {
  const map = (q) => toSketch(frame, toWorld(sourceFrame, q));
  return carbonCopy(target, source, { transform: map });
}
defineCommand('sk.carbonCopy', {
  icon: 'skCarbonCopy', ko: '스케치 베끼기', en: 'Carbon copy', tipKo: '다른 스케치의 형상과 구속을 이 스케치로 그대로 베낍니다.', tipEn: 'Copies another sketch’s geometry and constraints into this sketch.',
  enabled: (app) => editing(app) && (app.doc()?.ofType('sketch').length ?? 0) >= 2,
  run: async (app) => {
    const me = app.state?.editing?.name;
    const list = app.doc().ofType('sketch').filter((o) => o.name !== me);
    const v = await app.form({ ko: '스케치 베끼기', en: 'Carbon copy', icon: 'skCarbonCopy', fields: [{ key: 'obj', kind: 'enum', ko: '베낄 스케치', en: 'Sketch to copy', value: list[0].name, options: list.map((o) => ({ value: o.name, ko: o.label, en: o.label })) }] });
    if (!v) return null;
    const r = app.result(v.obj);
    return edit(app, 'op.carbonCopy', (s) => carbonCopyInto(s, sketchFrame(app), r.sketch ?? app.doc().get(v.obj).props.Geometry, r.frame));
  },
});

// ───────────────────────── constraints

defineCommand('skc.block', {
  icon: 'skcBlock', ko: '블록', en: 'Block', tipKo: '고른 요소를 지금 자리에 통째로 묶습니다(점·크기 모두).', tipEn: 'Blocks the selected elements where they are (all their points and size).',
  enabled: (app) => selected(app).length >= 1,
  run: (app) => edit(app, 'op.addRelationship', (s, e) => { const out = selected(app).map((id) => addBlock(s, id)); e.selection = []; return out; }),
});
defineCommand('skc.refraction', {
  icon: 'skcRefraction', ko: '굴절 (스넬 법칙)', en: 'Refraction (Snell’s law)', tipKo: '끝이 맞닿은 두 광선과 경계선을 골라 굴절 법칙을 겁니다.', tipEn: 'Constrains two rays meeting at a boundary to Snell’s law of refraction.',
  enabled: (app) => selected(app, (x) => x.type !== 'point').length === 3,
  run: async (app) => {
    const v = await app.form({ ko: '굴절', en: 'Refraction', icon: 'skcRefraction', fields: [{ key: 'n', kind: 'float', ko: '굴절률 비 (n2/n1)', en: 'Index ratio (n2/n1)', value: 1.5, min: 0.01 }] });
    if (!v) return null;
    const [a, b, c] = selected(app, (x) => x.type !== 'point');
    return edit(app, 'op.addRelationship', (s) => addRefraction(s, a, b, c, v.n));
  },
});
defineCommand('skc.internalAlignment', {
  icon: 'skcInternalAlign', ko: '내부 정렬 (보조 형상)', en: 'Internal alignment', tipKo: '타원의 긴 축·짧은 축·초점을 보조선으로 만들고 타원에 묶습니다.', tipEn: 'Adds the major and minor axes and foci of an ellipse as construction aligned to it.',
  enabled: (app) => selected(app, (x) => x.type === 'ellipse' || x.type === 'ellipseArc').length === 1,
  run: (app) => edit(app, 'op.addRelationship', (s) => addInternalAlignment(s, selected(app, (x) => x.type === 'ellipse' || x.type === 'ellipseArc')[0])),
});
defineCommand('skd.radiam', {
  icon: 'skcRadiam', ko: '반지름·지름 치수', en: 'Radius or diameter', tipKo: '원에는 지름, 호에는 반지름 치수를 겁니다.', tipEn: 'Dimensions circles by their diameter and arcs by their radius.',
  enabled: (app) => selected(app, (x) => x.type === 'circle' || x.type === 'arc').length >= 1,
  run: (app) => edit(app, 'op.dimension', (s) => selected(app, (x) => x.type === 'circle' || x.type === 'arc').map((id) => radiamDimension(s, id))),
});
defineCommand('skc.horizontalVertical', {
  icon: 'skcHorVer', ko: '수평 또는 수직', en: 'Horizontal or vertical', tipKo: '고른 선을 가까운 쪽에 따라 수평이나 수직으로 묶습니다.', tipEn: 'Makes the selected lines horizontal or vertical, whichever they are closer to.',
  enabled: (app) => selected(app, (x) => x.type === 'line').length >= 1,
  run: (app) => edit(app, 'op.addRelationship', (s) => selected(app, (x) => x.type === 'line').map((id) => horizontalOrVertical(s, id))),
});
defineCommand('skc.toggleDriving', {
  icon: 'skcDrivingToggle', ko: '구동·참조 치수 전환', en: 'Toggle driving/reference constraint', tipKo: '고른 치수를 참조 치수(재기만 함)와 구동 치수 사이에서 바꿉니다.', tipEn: 'Switches the selected dimensions between reference (measuring only) and driving.',
  enabled: (app) => selConstraints(app).length >= 1,
  run: (app) => edit(app, 'op.dimension', (s) => selConstraints(app).map((id) => { const c = s.constraints.find((k) => k.id === id); return setDriven(s, id, !c.driven); })),
});
defineCommand('skc.toggleActive', {
  icon: 'skcActiveToggle', ko: '구속 켜기·끄기', en: 'Activate/deactivate constraint', tipKo: '고른 구속을 지우지 않고 잠시 끄거나 다시 켭니다.', tipEn: 'Turns the selected constraints off without deleting them, or on again.',
  enabled: (app) => selConstraints(app).length >= 1,
  run: (app) => edit(app, 'op.addRelationship', (s) => selConstraints(app).map((id) => toggleActive(s, id))),
});

// ───────────────────────── selection

for (const [id, icon, ko, en, tipKo, tipEn, pick] of [
  ['sk.selectFree', 'skSelectFree', '자유도 남은 요소 고르기', 'Select unconstrained', '아직 움직일 수 있는(파란) 요소를 모두 고릅니다.', 'Selects every element that can still move (blue).', (s) => freeElements(s)],
  ['sk.selectConflicting', 'skSelectConflict', '충돌 구속 고르기', 'Select conflicting constraints', '서로 맞지 않는 구속을 고릅니다.', 'Selects the constraints that conflict.', (s) => conflictingConstraints(s)],
  ['sk.selectRedundant', 'skSelectRedundant', '중복 구속 고르기', 'Select redundant constraints', '다른 구속이 이미 정한 것을 또 정하는 구속을 고릅니다.', 'Selects constraints that repeat what others already fix.', (s) => redundantConstraints(s)],
  ['sk.selectOrigin', 'skSelectOrigin', '원점 고르기', 'Select origin', '스케치 원점을 고릅니다.', 'Selects the sketch origin.', () => [ORIGIN]],
]) {
  defineCommand(id, { icon, ko, en, tipKo, tipEn, enabled: editing, run: (app) => selectIds(app, pick(ed(app).sketch)) });
}
defineCommand('sk.selectConstraints', {
  icon: 'skSelectConstraints', ko: '요소의 구속 고르기', en: 'Select associated constraints', tipKo: '고른 요소에 걸린 구속을 모두 고릅니다.', tipEn: 'Selects the constraints on the selected elements.',
  enabled: (app) => selected(app).length >= 1,
  run: (app) => selectIds(app, constraintsOf(ed(app).sketch, selected(app))),
});
defineCommand('sk.selectElements', {
  icon: 'skSelectElements', ko: '구속의 요소 고르기', en: 'Select associated geometry', tipKo: '고른 구속이 걸린 요소를 모두 고릅니다.', tipEn: 'Selects the elements the selected constraints are on.',
  enabled: (app) => selConstraints(app).length >= 1,
  run: (app) => selectIds(app, elementsOf(ed(app).sketch, selConstraints(app))),
});

// ───────────────────────── clean-up

defineCommand('sk.removeAxesAlignment', {
  icon: 'skAxesUnalign', ko: '축 정렬 풀기', en: 'Remove axes alignment', tipKo: '수평·수직 구속을 서로 간의 평행·직각으로 바꿔 통째로 돌릴 수 있게 합니다.', tipEn: 'Replaces horizontal and vertical constraints with parallel and perpendicular ones so the shape can turn.',
  enabled: editing,
  run: (app) => edit(app, 'op.addRelationship', (s) => removeAxesAlignment(s, selected(app))),
});
defineCommand('sk.deleteAllGeometry', {
  icon: 'skDeleteAllGeometry', ko: '형상 모두 지우기', en: 'Delete all geometry', tipKo: '스케치의 모든 형상과 구속을 지웁니다.', tipEn: 'Deletes all geometry and constraints of the sketch.',
  enabled: editing,
  run: (app) => edit(app, 'op.delete', (s, e) => { e.selection = []; return deleteAllGeometry(s); }),
});
defineCommand('sk.deleteAllConstraints', {
  icon: 'skDeleteAllConstraints', ko: '구속 모두 지우기', en: 'Delete all constraints', tipKo: '형상은 두고 구속만 모두 지웁니다.', tipEn: 'Deletes every constraint and keeps the geometry.',
  enabled: editing,
  run: (app) => edit(app, 'op.delete', (s, e) => { e.selection = []; return deleteAllConstraints(s); }),
});
defineCommand('sk.removeRedundant', {
  icon: 'skRemoveRedundant', ko: '중복 구속 지우기', en: 'Remove redundant constraints', tipKo: '중복된 구속을 하나씩 찾아 지웁니다.', tipEn: 'Finds and deletes the redundant constraints one by one.',
  enabled: editing,
  run: (app) => edit(app, 'op.delete', (s) => removeRedundant(s)),
});
defineCommand('sk.autoConstrain', {
  icon: 'skAutoConstrain', ko: '자동 구속', en: 'Auto constraints', tipKo: '거의 붙은 끝점은 일치, 거의 수평·수직인 선은 수평·수직으로 묶습니다.', tipEn: 'Joins end points that nearly meet and makes nearly level lines horizontal or vertical.',
  enabled: editing,
  run: async (app) => {
    const v = await app.form({ ko: '자동 구속', en: 'Auto constraints', icon: 'skAutoConstrain', fields: [{ key: 'tol', kind: 'length', ko: '점 허용 거리', en: 'Point tolerance', value: 0.01, min: 0 }, { key: 'angle', kind: 'angle', ko: '각도 허용', en: 'Angle tolerance', value: 1, min: 0 }] });
    if (!v) return null;
    return edit(app, 'op.addRelationship', (s) => autoConstrain(s, { tol: v.tol, angleTol: v.angle }));
  },
});

// ───────────────────────── move, copy, clone, rotate, scale

const movable = (app) => selected(app).filter((id) => id !== ORIGIN);
defineCommand('sk.move', {
  icon: 'skMoveEntities', ko: '요소 옮기기', en: 'Move', tipKo: '고른 요소를 주어진 만큼 옮깁니다.', tipEn: 'Moves the selected elements by an offset.',
  enabled: (app) => movable(app).length >= 1,
  run: async (app) => {
    const v = await app.form({ ko: '요소 옮기기', en: 'Move', icon: 'skMoveEntities', fields: [{ key: 'dx', kind: 'length', ko: 'X 이동', en: 'X offset', value: 10 }, { key: 'dy', kind: 'length', ko: 'Y 이동', en: 'Y offset', value: 0 }] });
    if (!v) return null;
    return edit(app, 'op.move', (s) => moveEntities(s, movable(app), v.dx, v.dy));
  },
});
for (const [id, icon, ko, en, tipKo, tipEn, clone] of [
  ['sk.copy', 'skCopyEntities', '요소 복사', 'Copy', '고른 요소를 옮긴 자리에 여러 개 복사합니다.', 'Copies the selected elements at an offset, several times.', false],
  ['sk.clone', 'skCloneEntities', '요소 복제', 'Clone', '복사본이 원본과 같은 크기를 따르도록(같음 구속) 복사합니다.', 'Copies the selected elements tied to the originals by equal constraints.', true],
]) {
  defineCommand(id, {
    icon, ko, en, tipKo, tipEn, enabled: (app) => movable(app).length >= 1,
    run: async (app) => {
      const v = await app.form({ ko, en, icon, fields: [{ key: 'dx', kind: 'length', ko: 'X 간격', en: 'X offset', value: 10 }, { key: 'dy', kind: 'length', ko: 'Y 간격', en: 'Y offset', value: 0 }, { key: 'count', kind: 'int', ko: '개수', en: 'Copies', value: 1, min: 1, max: 100 }] });
      if (!v) return null;
      return edit(app, 'op.copy', (s, e) => {
        const ids = movable(app); const made = [];
        for (let k = 1; k <= v.count; k++) made.push(...copyThrough(s, ids, ([x, y]) => [x + v.dx * k, y + v.dy * k], { clone }));
        e.selection = made;
        return made;
      });
    },
  });
}
defineCommand('sk.rotate', {
  icon: 'skRotateEntities', ko: '요소 돌리기', en: 'Rotate / polar transform', tipKo: '고른 요소를 한 점 둘레로 돌리거나 돌린 복사본을 만듭니다.', tipEn: 'Turns the selected elements about a point, or makes turned copies.',
  enabled: (app) => movable(app).length >= 1,
  run: async (app) => {
    const v = await app.form({ ko: '요소 돌리기', en: 'Rotate', icon: 'skRotateEntities', fields: [{ key: 'cx', kind: 'length', ko: '중심 X', en: 'Centre X', value: 0 }, { key: 'cy', kind: 'length', ko: '중심 Y', en: 'Centre Y', value: 0 }, { key: 'angle', kind: 'angle', ko: '각도', en: 'Angle', value: 90 }, { key: 'copies', kind: 'int', ko: '복사본 수 (0: 돌리기만)', en: 'Copies (0: just turn)', value: 0, min: 0, max: 360 }] });
    if (!v) return null;
    return edit(app, 'op.rotate', (s) => rotateEntities(s, movable(app), v.cx, v.cy, v.angle, v.copies));
  },
});
defineCommand('sk.scale', {
  icon: 'skScaleEntities', ko: '요소 크기 바꾸기', en: 'Scale', tipKo: '고른 요소를 한 점을 기준으로 키우거나 줄입니다.', tipEn: 'Scales the selected elements about a point.',
  enabled: (app) => movable(app).length >= 1,
  run: async (app) => {
    const v = await app.form({ ko: '요소 크기 바꾸기', en: 'Scale', icon: 'skScaleEntities', fields: [{ key: 'cx', kind: 'length', ko: '중심 X', en: 'Centre X', value: 0 }, { key: 'cy', kind: 'length', ko: '중심 Y', en: 'Centre Y', value: 0 }, { key: 'factor', kind: 'float', ko: '배율', en: 'Factor', value: 2, min: 1e-6 }, { key: 'copy', kind: 'bool', ko: '복사본으로', en: 'As a copy', value: false }] });
    if (!v) return null;
    return edit(app, 'op.scale', (s) => scaleEntities(s, movable(app), v.cx, v.cy, v.factor, { copy: v.copy }));
  },
});

// ───────────────────────── snapping and layers

defineCommand('sk.gridSnap', {
  icon: 'skGridSnap', ko: '격자에 맞추기', en: 'Snap to grid', tipKo: '찍는 점을 격자 눈금에 맞춥니다.', tipEn: 'Snaps picked points to the grid.',
  enabled: editing, checked: (app) => Boolean(app.settings?.()?.snapToGrid),
  run: (app) => { const on = !app.settings().snapToGrid; app.updateSettings?.({ snapToGrid: on }); return on; },
});
defineCommand('sk.objectSnap', {
  icon: 'skObjectSnap', ko: '요소에 맞추기', en: 'Snap to objects', tipKo: '찍는 점을 기존 점·선·중점에 맞출지 정합니다.', tipEn: 'Whether picked points snap to existing points, curves and midpoints.',
  enabled: editing, checked: (app) => Boolean(ed(app) && !ed(app).noObjectSnap),
  run: (app) => { const e = ed(app); e.noObjectSnap = !e.noObjectSnap; return !e.noObjectSnap; },
});
defineCommand('sk.setLayer', {
  icon: 'skLayerSet', ko: '레이어 지정', en: 'Set layer', tipKo: '고른 요소를 레이어(0, 1, 2 …)에 넣습니다.', tipEn: 'Puts the selected elements on a layer (0, 1, 2 …).',
  enabled: (app) => movable(app).length >= 1,
  run: async (app) => {
    const v = await app.form({ ko: '레이어 지정', en: 'Set layer', icon: 'skLayerSet', fields: [{ key: 'layer', kind: 'int', ko: '레이어', en: 'Layer', value: 1, min: 0, max: 99 }] });
    if (!v) return null;
    return edit(app, 'op.layer', (s) => setLayer(s, movable(app), v.layer));
  },
});
defineCommand('sk.layerVisibility', {
  icon: 'skLayerVisible', ko: '레이어 보이기·숨기기', en: 'Toggle layer visibility', tipKo: '한 레이어의 요소를 숨기거나 다시 보입니다(형상에는 그대로 남음).', tipEn: 'Hides or shows the elements of a layer (they stay in the geometry).',
  enabled: editing,
  run: async (app) => {
    const v = await app.form({ ko: '레이어 보이기·숨기기', en: 'Toggle layer visibility', icon: 'skLayerVisible', fields: [{ key: 'layer', kind: 'int', ko: '레이어', en: 'Layer', value: 1, min: 0, max: 99 }] });
    if (!v) return null;
    return edit(app, 'op.layer', (s) => toggleLayer(s, v.layer));
  },
});

// ───────────────────────── whole sketches

const selSketches = (app) => app.selectedObjects().filter((n) => app.doc()?.get(n)?.type === 'sketch');
async function newSketchFrom(app, label, geometry, from) {
  const d = app.doc();
  const src = d.get(from);
  let name = null;
  app.transact('sketch.copy', () => {
    const props = { ...JSON.parse(JSON.stringify(src.props)), Geometry: geometry };
    name = d.addObject('sketch', { props, label }).name;
  });
  await app.recompute();
  app.select([{ obj: name }]);
  return name;
}
defineCommand('sketch.merge', {
  icon: 'sketchMerge', ko: '스케치 합치기', en: 'Merge sketches', tipKo: '고른 스케치들의 형상과 구속을 새 스케치 하나로 합칩니다(첫 스케치의 평면).', tipEn: 'Merges the selected sketches into one new sketch (on the first one’s plane).',
  enabled: (app) => selSketches(app).length >= 2,
  run: (app) => { const list = selSketches(app); return newSketchFrom(app, 'Merged sketch', mergeGeometries(list.map((n) => app.doc().get(n).props.Geometry)), list[0]); },
});
defineCommand('sketch.mirror', {
  icon: 'sketchMirror', ko: '스케치 대칭', en: 'Mirror sketch', tipKo: '고른 스케치를 X축·Y축·원점에 대칭한 새 스케치를 만듭니다.', tipEn: 'Makes a new sketch mirrored about the X axis, Y axis or origin.',
  enabled: (app) => selSketches(app).length === 1,
  run: async (app) => {
    const v = await app.form({ ko: '스케치 대칭', en: 'Mirror sketch', icon: 'sketchMirror', fields: [{ key: 'about', kind: 'enum', ko: '대칭 기준', en: 'Mirror about', value: 'x', options: [{ value: 'x', ko: 'X축', en: 'X axis' }, { value: 'y', ko: 'Y축', en: 'Y axis' }, { value: 'origin', ko: '원점', en: 'Origin' }] }] });
    if (!v) return null;
    const n = selSketches(app)[0];
    return newSketchFrom(app, `${app.doc().get(n).label} (mirrored)`, mirrorGeometry(app.doc().get(n).props.Geometry, v.about), n);
  },
});
defineCommand('sketch.reorient', {
  icon: 'sketchReorient', ko: '스케치 방향 바꾸기', en: 'Reorient sketch', tipKo: '고른 스케치를 다른 기준 평면(XY·XZ·YZ)으로 옮기고 뒤집을 수 있습니다.', tipEn: 'Moves the selected sketch to another standard plane (XY, XZ, YZ), optionally reversed.',
  enabled: (app) => selSketches(app).length === 1,
  run: async (app) => {
    const v = await app.form({ ko: '스케치 방향 바꾸기', en: 'Reorient sketch', icon: 'sketchReorient', fields: [
      { key: 'plane', kind: 'enum', ko: '평면', en: 'Plane', value: 'XY', options: [{ value: 'XY', ko: 'XY 평면', en: 'XY plane' }, { value: 'XZ', ko: 'XZ 평면', en: 'XZ plane' }, { value: 'YZ', ko: 'YZ 평면', en: 'YZ plane' }] },
      { key: 'reversed', kind: 'bool', ko: '뒤집기', en: 'Reverse direction', value: false }, { key: 'offset', kind: 'length', ko: '평면에서 띄우기', en: 'Offset from the plane', value: 0 }] });
    if (!v) return null;
    const n = selSketches(app)[0]; const d = app.doc();
    app.transact('sketch.reorient', () => { d.setProp(n, 'MapMode', v.plane); d.setProp(n, 'Support', null); d.setProp(n, 'MapReversed', v.reversed); d.setProp(n, 'AttachmentOffset', { base: [0, 0, v.offset], axis: [0, 0, 1], angle: 0 }); });
    await app.recompute();
    return n;
  },
});

extendWorkbench('sketcher', {
  menu: [
    { sub: { ko: '형상 더보기', en: 'More geometries', icon: 'skBSplineCtrl', items: ['sk.bspline', 'sk.bsplinePeriodic', 'sk.polyline', 'sk.polylineMode', 'sk.roundedRect', 'sk.hyperbolaArc', 'sk.ellipseAxis', 'sk.triangle', 'sk.square', 'sk.pentagon', 'sk.hexagon', 'sk.heptagon', 'sk.octagon', '-', 'sk.external', 'sk.externalIntersection', 'sk.carbonCopy'] } },
    { sub: { ko: 'B-스플라인 도구', en: 'B-spline tools', icon: 'skKnotInsert', items: ['sk.bsInsertKnot', 'sk.bsIncreaseDegree', 'sk.bsDecreaseDegree', 'sk.bsIncreaseMultiplicity', 'sk.bsDecreaseMultiplicity', 'sk.bsPoleWeight', 'sk.bsConvert', 'sk.bsJoin', 'sk.bsInfo'] } },
    { sub: { ko: '구속 더보기', en: 'More constraints', icon: 'skcBlock', items: ['skc.block', 'skc.refraction', 'skc.internalAlignment', 'skd.radiam', 'skc.horizontalVertical', '-', 'skc.toggleDriving', 'skc.toggleActive'] } },
    { sub: { ko: '고르기', en: 'Select', icon: 'skSelectFree', items: ['sk.selectFree', 'sk.selectConflicting', 'sk.selectRedundant', 'sk.selectOrigin', 'sk.selectConstraints', 'sk.selectElements'] } },
    { sub: { ko: '편집 도구', en: 'Edit tools', icon: 'skMoveEntities', items: ['sk.move', 'sk.copy', 'sk.clone', 'sk.rotate', 'sk.scale', '-', 'sk.removeAxesAlignment', 'sk.removeRedundant', 'sk.autoConstrain', 'sk.deleteAllGeometry', 'sk.deleteAllConstraints'] } },
    'sk.gridSnap', 'sk.objectSnap', 'sk.setLayer', 'sk.layerVisibility', '-', 'sketch.merge', 'sketch.mirror', 'sketch.reorient',
  ],
});

// The toolbar row is full: the new commands join the existing drop-down buttons (or turn a single button into
// one), so the row keeps its width.
{
  const wb = WORKBENCHES.get('sketcher');
  const bars = wb?.toolbars ?? [];
  const flyout = (icon) => bars.flatMap((b) => b.items).find((it) => typeof it === 'object' && it.icon === icon && it.flyout);
  const grow = (icon, ids) => { const f = flyout(icon); if (f) for (const id of ids) if (!f.flyout.includes(id)) f.flyout.push(id); };
  /** Turns a single button into a drop-down of it and `ids`. */
  const widen = (id, ids, icon, ko, en) => { for (const b of bars) { const i = b.items.indexOf(id); if (i >= 0) b.items[i] = { flyout: [id, ...ids], icon, ko, en }; } };
  grow('skBSpline', ['sk.bspline', 'sk.bsplinePeriodic', 'sk.bsInsertKnot', 'sk.bsIncreaseDegree', 'sk.bsDecreaseDegree', 'sk.bsIncreaseMultiplicity', 'sk.bsDecreaseMultiplicity', 'sk.bsPoleWeight', 'sk.bsConvert', 'sk.bsJoin', 'sk.bsInfo']);
  grow('skEllipse', ['sk.ellipseAxis', 'sk.hyperbolaArc']);
  grow('skRect', ['sk.roundedRect']);
  grow('skArc', ['sk.polyline', 'sk.polylineMode']);
  grow('skcConcentric', ['skc.block', 'skc.horizontalVertical', 'skc.refraction', 'skc.internalAlignment', 'skc.toggleDriving', 'skc.toggleActive']);
  grow('skcDistance', ['skd.radiam']);
  grow('skRect', ['sk.triangle', 'sk.square', 'sk.pentagon', 'sk.hexagon', 'sk.heptagon', 'sk.octagon']);
  widen('sketch.map', ['sk.external', 'sk.externalIntersection', 'sk.carbonCopy', 'sketch.merge', 'sketch.mirror', 'sketch.reorient'], 'skExternal', '부착·외부 형상·스케치 전체', 'Attach, external geometry, whole sketches');
  // The two array buttons become one drop-down with the move, copy, selection, clean-up, snap and layer tools.
  for (const b of bars) b.items = b.items.filter((it) => it !== 'sk.arrayPolar');
  widen('sk.arrayLinear', ['sk.arrayPolar', 'sk.move', 'sk.copy', 'sk.clone', 'sk.rotate', 'sk.scale', 'sk.selectFree', 'sk.selectConflicting', 'sk.selectRedundant', 'sk.selectOrigin', 'sk.selectConstraints', 'sk.selectElements', 'sk.removeAxesAlignment', 'sk.removeRedundant', 'sk.autoConstrain', 'sk.deleteAllGeometry', 'sk.deleteAllConstraints', 'sk.gridSnap', 'sk.objectSnap', 'sk.setLayer', 'sk.layerVisibility'], 'skMoveEntities', '배열·편집·고르기·레이어', 'Arrays, edit, select, layers');
}

export const SKETCHER_PARITY_LOADED = true;
void createSketchGeometry;
