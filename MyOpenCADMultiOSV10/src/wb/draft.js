// Draft workbench: 2D drafting on a working plane (wires, circles, arcs, ellipses, rectangles, polygons,
// splines, Bézier curves, points, shape strings), annotations (texts, dimensions, labels, hatches), editing
// tools (move, rotate, scale, offset, mirror, stretch, join, split, upgrade, downgrade, conversions, 2D fillet),
// arrays and clones, 2D views, layers and the working plane.
//
// The types live in draft-types.js (geometry), draft-annot.js (annotations) and draft-arrays.js (modifiers and
// layers); the document operations in draft-edit.js; this file holds the commands and the workbench.
import { typeOf } from '../core/types.js';
import { frameOf, normalizePlacement } from '../core/placement.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import './draft-types.js';
import './draft-annot.js';
import './draft-arrays.js';
import './draft-more.js';
import { workingPlane, workingPlacement, WORKING_PLANES } from './draft-geom.js';
import {
  moveObjects, rotateObjects, scaleObjects, offsetObject, mirrorObjects, stretchObjects, joinWires, splitWire, upgrade, downgrade,
  wireToBSpline, draftToSketch, sketchToDraft, filletLines, applyStyle, setWorkingPlane, faceWorkingPlane, POINT_TYPES,
} from './draft-edit.js';

export { layerStyle } from './draft-arrays.js';
export { workingPlane, workingPlacement } from './draft-geom.js';
export * as draftEdit from './draft-edit.js';

// ───────────────────────── helpers

const ko = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (ko(app) ? k : e);
const sel = (app) => app.selectedObjects();
const selOf = (app, ...types) => sel(app).filter((n) => types.includes(app.doc()?.get(n)?.type));
const selShapes = (app) => sel(app).filter((n) => app.hasShape(n));
const typeIs = (app, n, pred) => { const t = app.doc()?.get(n)?.type ?? ''; return pred(t); };

/** Asks for values: fields [{ key, ko, en, kind, value, options }] → values or null. */
async function ask(app, titleKo, titleEn, fields) {
  return app.form({ title: T(app, titleKo, titleEn), fields: fields.map((f) => ({ key: f.key, label: T(app, f.ko, f.en), kind: f.kind, value: f.value, options: f.options })) });
}

/** Runs a document change as one undo step, then rebuilds. */
async function change(app, label, fn) {
  const doc = app.doc();
  const out = await app.transact(label, () => fn(doc));
  await app.recompute?.();
  return out;
}

const report = (app, kind, k, e) => app.notify?.(kind, T(app, k, e));
const errorText = (error) => error?.detail || error?.message || String(error);

// ───────────────────────── creation

const onPlane = (extra = {}) => (app) => ({ Placement: workingPlacement(app.doc()), ...(typeof extra === 'function' ? extra(app) : extra) });

createCommand('draft.line', 'draft.wire', { icon: 'draftLine', ko: '선', en: 'Line', tipKo: '두 점을 잇는 직선', tipEn: 'A straight line between two points', props: onPlane({ Points: [[0, 0, 0], [10, 0, 0]], MakeFace: false }) });
createCommand('draft.wire', 'draft.wire', { icon: 'draftWire', ko: '폴리라인', en: 'Polyline', tipKo: '여러 점을 잇는 와이어', tipEn: 'A wire through several points', props: onPlane({ MakeFace: false }) });
createCommand('draft.circle', 'draft.circle', { icon: 'draftCircle', props: onPlane() });
createCommand('draft.arc', 'draft.circle', { icon: 'draftArc', ko: '호', en: 'Arc', tipKo: '시작 각과 끝 각이 있는 원호', tipEn: 'A circular arc between a first and a last angle', props: onPlane({ FirstAngle: 0, LastAngle: 90, MakeFace: false }) });
createCommand('draft.ellipse', 'draft.ellipse', { icon: 'draftEllipse', props: onPlane() });
createCommand('draft.rectangle', 'draft.rectangle', { icon: 'draftRectangle', props: onPlane() });
createCommand('draft.polygon', 'draft.polygon', { icon: 'draftPolygon', props: onPlane() });
createCommand('draft.bspline', 'draft.bspline', { icon: 'draftBSpline', props: onPlane({ MakeFace: false }) });
createCommand('draft.bezcurve', 'draft.bezcurve', { icon: 'draftBezCurve', props: onPlane({ MakeFace: false }) });
createCommand('draft.point', 'draft.point', { icon: 'draftPoint', props: onPlane() });
createCommand('draft.shapeString', 'draft.shapeString', { icon: 'draftShapeString', props: onPlane() });
createCommand('draft.facebinder', 'draft.facebinder', { icon: 'draftFacebinder', needs: (app) => app.selection().some((s) => /^Face\d+$/.test(s.sub ?? '')), from: (app) => ({ Faces: groupFaces(app) }) });

/** Picked faces grouped by object: [{ obj, subs }]. */
function groupFaces(app) {
  const map = new Map();
  for (const s of app.selection()) if (/^Face\d+$/.test(s.sub ?? '')) { if (!map.has(s.obj)) map.set(s.obj, []); map.get(s.obj).push(s.sub); }
  return [...map].map(([obj, subs]) => ({ obj, subs }));
}

// Annotations
createCommand('draft.text', 'draft.text', { icon: 'draftText', props: onPlane() });
createCommand('draft.dimension', 'draft.dimension', {
  icon: 'draftDimension',
  props: (app) => { const f = workingPlane(app.doc()); const at = (u, v) => [0, 1, 2].map((i) => f.origin[i] + f.xDir[i] * u + cross(f.normal, f.xDir)[i] * v); return { Start: at(0, 0), End: at(10, 0), Dimline: at(5, 5) }; },
  from: (app) => { const e = app.selection().find((s) => /^(Edge|Vertex)\d+$/.test(s.sub ?? '')); if (!e) return {}; const subs = app.selection().filter((s) => s.obj === e.obj && /^(Edge|Vertex)\d+$/.test(s.sub ?? '')).map((s) => s.sub); return { LinkedGeometry: { obj: e.obj, subs } }; },
});
createCommand('draft.radialDimension', 'draft.radialDimension', {
  icon: 'draftRadialDimension',
  from: (app) => { const e = app.selection().find((s) => /^Edge\d+$/.test(s.sub ?? '')); return e ? { LinkedGeometry: { obj: e.obj, subs: [e.sub] } } : { Center: workingPlane(app.doc()).origin, Normal: workingPlane(app.doc()).normal }; },
});
createCommand('draft.angularDimension', 'draft.angularDimension', {
  icon: 'draftAngularDimension',
  from: (app) => { const es = app.selection().filter((s) => /^Edge\d+$/.test(s.sub ?? '')); if (es.length >= 2 && es[0].obj === es[1].obj) return { LinkedGeometry: { obj: es[0].obj, subs: [es[0].sub, es[1].sub] } }; return { Center: workingPlane(app.doc()).origin, Normal: workingPlane(app.doc()).normal }; },
});
createCommand('draft.label', 'draft.label', {
  icon: 'draftLabel',
  props: (app) => { const pick = app.selection()[0]; const target = pick?.point ? [pick.point.x ?? pick.point[0], pick.point.y ?? pick.point[1], pick.point.z ?? pick.point[2]] : workingPlane(app.doc()).origin; const pl = workingPlacement(app.doc()); return { TargetPoint: target, Placement: { ...pl, base: [target[0] + 10, target[1] + 10, target[2]] }, ...(pick ? { Target: { obj: pick.obj, subs: pick.sub ? [pick.sub] : [] }, LabelType: 'Label' } : {}) }; },
});
createCommand('draft.hatch', 'draft.hatch', { icon: 'draftHatch', needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0] }) });

// Arrays and copies
createCommand('draft.orthoArray', 'draft.array', { icon: 'draftArray', ko: '직교 배열', en: 'Ortho array', needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0], ArrayType: 'ortho', NumberX: 3, NumberY: 2 }), hide: (p) => [p.Base] });
createCommand('draft.polarArray', 'draft.array', { icon: 'draftPolarArray', ko: '극 배열', en: 'Polar array', needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0], ArrayType: 'polar', NumberPolar: 6 }), hide: (p) => [p.Base] });
createCommand('draft.circularArray', 'draft.array', { icon: 'draftCircularArray', ko: '원형 배열', en: 'Circular array', needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0], ArrayType: 'circular' }), hide: (p) => [p.Base] });
createCommand('draft.pathArray', 'draft.pathArray', { icon: 'draftPathArray', needs: (app) => selShapes(app).length >= 2, from: (app) => { const [base, path] = selShapes(app); const subs = app.selection().filter((s) => s.obj === path && /^Edge\d+$/.test(s.sub ?? '')).map((s) => s.sub); return { Base: base, PathObject: { obj: path, subs } }; }, hide: (p) => [p.Base] });
createCommand('draft.pointArray', 'draft.pointArray', { icon: 'draftPointArray', needs: (app) => selShapes(app).length >= 2, from: (app) => { const [base, pts] = selShapes(app); return { Base: base, PointObject: pts }; }, hide: (p) => [p.Base] });
createCommand('draft.clone', 'draft.clone', { icon: 'draftClone', needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Objects: selShapes(app) }), task: false });
createCommand('draft.shape2DView', 'draft.shape2DView', { icon: 'draftShape2DView', needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0], Projection: workingPlane(app.doc()).normal }) });

// Utility
createCommand('draft.layer', 'draft.layer', { icon: 'draftLayer', from: (app) => ({ Group: sel(app).filter((n) => app.doc().get(n)?.type !== 'draft.layer') }), task: false });
createCommand('draft.workingPlaneProxy', 'draft.workingPlaneProxy', { icon: 'draftWorkingPlaneProxy', props: (app) => ({ Placement: workingPlacement(app.doc()) }), task: false });

function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

// ───────────────────────── modification commands

const any = (app) => app.hasDoc() && sel(app).length >= 1;

defineCommand('draft.move', {
  icon: 'draftMove', ko: '이동', en: 'Move', tipKo: '선택한 객체를 벡터만큼 옮깁니다(복사 가능).', tipEn: 'Moves the selected objects by a vector (optionally copies them).',
  enabled: any,
  run: async (app) => {
    const v = await ask(app, '이동', 'Move', [{ key: 'vector', ko: '이동 벡터', en: 'Vector', kind: 'vector', value: [10, 0, 0] }, { key: 'copy', ko: '복사', en: 'Copy', kind: 'bool', value: false }]);
    if (!v) return null;
    return change(app, 'draft.move', (doc) => moveObjects(doc, sel(app), v.vector, { copy: v.copy }));
  },
});

defineCommand('draft.rotate', {
  icon: 'draftRotate', ko: '회전', en: 'Rotate', tipKo: '선택한 객체를 축에 대해 돌립니다.', tipEn: 'Rotates the selected objects about an axis.',
  enabled: any,
  run: async (app) => {
    const wp = workingPlane(app.doc());
    const v = await ask(app, '회전', 'Rotate', [
      { key: 'center', ko: '중심', en: 'Center', kind: 'vector', value: wp.origin }, { key: 'axis', ko: '축', en: 'Axis', kind: 'vector', value: wp.normal },
      { key: 'angle', ko: '각도', en: 'Angle', kind: 'angle', value: 90 }, { key: 'copy', ko: '복사', en: 'Copy', kind: 'bool', value: false },
    ]);
    if (!v) return null;
    return change(app, 'draft.rotate', (doc) => rotateObjects(doc, sel(app), v));
  },
});

defineCommand('draft.scale', {
  icon: 'draftScale', ko: '크기 조절', en: 'Scale', tipKo: '선택한 객체를 중심에 대해 키우거나 줄입니다. 드래프트 객체가 아니면 배율 복제를 만듭니다.', tipEn: 'Scales the selected objects about a centre; other objects get a scaled clone.',
  enabled: any,
  run: async (app) => {
    const v = await ask(app, '크기 조절', 'Scale', [{ key: 'factor', ko: '배율', en: 'Factor', kind: 'float', value: 2 }, { key: 'center', ko: '중심', en: 'Center', kind: 'vector', value: workingPlane(app.doc()).origin }, { key: 'copy', ko: '복사', en: 'Copy', kind: 'bool', value: false }]);
    if (!v) return null;
    return change(app, 'draft.scale', (doc) => scaleObjects(doc, sel(app), v));
  },
});

defineCommand('draft.offset', {
  icon: 'draftOffset', ko: '오프셋', en: 'Offset', tipKo: '선택한 와이어·원·사각형을 일정 거리만큼 띄웁니다(바깥쪽이 +).', tipEn: 'Offsets the selected wire, circle or rectangle by a distance (outwards is positive).',
  enabled: (app) => app.hasDoc() && sel(app).length === 1,
  run: async (app) => {
    const v = await ask(app, '오프셋', 'Offset', [{ key: 'distance', ko: '거리', en: 'Distance', kind: 'length', value: 2 }, { key: 'copy', ko: '새 객체로', en: 'Copy', kind: 'bool', value: true }]);
    if (!v) return null;
    try { return await change(app, 'draft.offset', (doc) => offsetObject(doc, sel(app)[0], v.distance, { copy: v.copy })); } catch (error) { report(app, 'error', `오프셋할 수 없습니다: ${errorText(error)}`, `Cannot offset: ${errorText(error)}`); return null; }
  },
});

defineCommand('draft.mirror', {
  icon: 'draftMirror', ko: '대칭 복사', en: 'Mirror', tipKo: '선택한 객체를 평면에 대해 대칭으로 복사합니다.', tipEn: 'Mirrors the selected objects across a plane.',
  enabled: (app) => app.hasDoc() && selShapes(app).length >= 1,
  run: async (app) => {
    const wp = workingPlane(app.doc());
    const v = await ask(app, '대칭 복사', 'Mirror', [{ key: 'base', ko: '평면 기준점', en: 'Base point', kind: 'vector', value: wp.origin }, { key: 'normal', ko: '평면 법선', en: 'Plane normal', kind: 'vector', value: wp.xDir }]);
    if (!v) return null;
    return change(app, 'draft.mirror', (doc) => mirrorObjects(doc, selShapes(app), v));
  },
});

defineCommand('draft.stretch', {
  icon: 'draftStretch', ko: '늘이기', en: 'Stretch', tipKo: '상자 안의 점만 옮겨 와이어를 늘입니다.', tipEn: 'Moves the points inside a box, stretching the wires.',
  enabled: any,
  run: async (app) => {
    const v = await ask(app, '늘이기', 'Stretch', [
      { key: 'min', ko: '상자 최소 모서리', en: 'Box minimum corner', kind: 'vector', value: [0, 0, -1] }, { key: 'max', ko: '상자 최대 모서리', en: 'Box maximum corner', kind: 'vector', value: [10, 10, 1] },
      { key: 'vector', ko: '이동 벡터', en: 'Vector', kind: 'vector', value: [5, 0, 0] },
    ]);
    if (!v) return null;
    return change(app, 'draft.stretch', (doc) => stretchObjects(doc, sel(app), v));
  },
});

defineCommand('draft.join', {
  icon: 'draftJoin', ko: '와이어 잇기', en: 'Join', tipKo: '끝이 맞닿은 와이어를 하나로 잇습니다.', tipEn: 'Joins wires whose ends meet into one.',
  enabled: (app) => app.hasDoc() && selOf(app, 'draft.wire').length >= 2,
  run: async (app) => {
    try { return await change(app, 'draft.join', (doc) => joinWires(doc, selOf(app, 'draft.wire'))); } catch (error) { report(app, 'error', `이을 수 없습니다: ${errorText(error)}`, `Cannot join: ${errorText(error)}`); return null; }
  },
});

defineCommand('draft.split', {
  icon: 'draftSplit', ko: '와이어 나누기', en: 'Split', tipKo: '와이어를 지정한 점에서 둘로 나눕니다.', tipEn: 'Splits a wire in two at a point.',
  enabled: (app) => app.hasDoc() && selOf(app, 'draft.wire').length === 1,
  run: async (app) => {
    const name = selOf(app, 'draft.wire')[0];
    const n = app.doc().get(name).props.Points.length;
    const v = await ask(app, '와이어 나누기', 'Split wire', [{ key: 'index', ko: `점 번호 (0 ~ ${n - 1})`, en: `Point index (0 to ${n - 1})`, kind: 'int', value: Math.floor(n / 2) }]);
    if (!v) return null;
    try { return await change(app, 'draft.split', (doc) => splitWire(doc, name, v.index)); } catch (error) { report(app, 'error', `나눌 수 없습니다: ${errorText(error)}`, `Cannot split: ${errorText(error)}`); return null; }
  },
});

defineCommand('draft.upgrade', {
  icon: 'draftUpgrade', ko: '올리기', en: 'Upgrade', tipKo: '와이어 잇기 → 닫기 → 면 → 합치기 순서로 한 단계 올립니다.', tipEn: 'One step up: join wires, close, make a face, fuse faces.',
  enabled: any,
  run: async (app) => {
    const r = await change(app, 'draft.upgrade', (doc) => upgrade(doc, sel(app)));
    if (!r.action) report(app, 'info', '더 올릴 수 없습니다.', 'Nothing to upgrade.');
    else app.select?.(r.names);
    return r;
  },
});

defineCommand('draft.downgrade', {
  icon: 'draftDowngrade', ko: '내리기', en: 'Downgrade', tipKo: '면 → 와이어 → 모서리 순서로 한 단계 내립니다.', tipEn: 'One step down: face to wire, wire to edges, body to faces.',
  enabled: any,
  run: async (app) => {
    const r = await change(app, 'draft.downgrade', (doc) => downgrade(doc, sel(app)));
    if (!r.action) report(app, 'info', '더 내릴 수 없습니다.', 'Nothing to downgrade.');
    else app.select?.(r.names);
    return r;
  },
});

defineCommand('draft.wireToBSpline', {
  icon: 'draftWireToBSpline', ko: '와이어 ↔ B-스플라인', en: 'Wire to B-spline', tipKo: '와이어는 B-스플라인으로, B-스플라인은 와이어로 바꿉니다.', tipEn: 'Turns wires into B-splines and B-splines into wires.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => POINT_TYPES.has(app.doc().get(n)?.type)),
  run: (app) => change(app, 'draft.wireToBSpline', (doc) => wireToBSpline(doc, sel(app))),
});

defineCommand('draft.draftToSketch', {
  icon: 'draftToSketch', ko: '드래프트 → 스케치', en: 'Draft to sketch', tipKo: '선택한 드래프트 객체로 스케치를 만듭니다.', tipEn: 'Makes a sketch of the selected draft objects.',
  enabled: (app) => app.hasDoc() && Boolean(typeOf('sketch')) && sel(app).some((n) => typeIs(app, n, (t) => t.startsWith('draft.'))),
  run: (app) => change(app, 'draft.draftToSketch', (doc) => draftToSketch(doc, sel(app))),
});

defineCommand('draft.sketchToDraft', {
  icon: 'draftFromSketch', ko: '스케치 → 드래프트', en: 'Sketch to draft', tipKo: '선택한 스케치의 선을 드래프트 객체로 만듭니다.', tipEn: 'Makes draft objects of the curves of the selected sketch.',
  enabled: (app) => app.hasDoc() && selOf(app, 'sketch').length >= 1,
  run: (app) => change(app, 'draft.sketchToDraft', (doc) => sketchToDraft(doc, selOf(app, 'sketch'))),
});

defineCommand('draft.fillet', {
  icon: 'draftFillet', ko: '2D 모깎기', en: 'Fillet', tipKo: '두 직선 사이를 둥글게 잇습니다.', tipEn: 'Rounds the corner between two lines.',
  enabled: (app) => app.hasDoc() && selOf(app, 'draft.wire').length === 2,
  run: async (app) => {
    const v = await ask(app, '2D 모깎기', 'Fillet', [{ key: 'radius', ko: '반지름', en: 'Radius', kind: 'length', value: 2 }, { key: 'deleteOriginals', ko: '원본 지우기', en: 'Delete originals', kind: 'bool', value: true }]);
    if (!v) return null;
    const [a, b] = selOf(app, 'draft.wire');
    try { return await change(app, 'draft.fillet', (doc) => filletLines(doc, a, b, v.radius, v)); } catch (error) { report(app, 'error', `모깎기할 수 없습니다: ${errorText(error)}`, `Cannot fillet: ${errorText(error)}`); return null; }
  },
});

defineCommand('draft.applyStyle', {
  icon: 'draftApplyStyle', ko: '모양 적용', en: 'Apply style', tipKo: '선 색·굵기·모양 색을 선택한 객체에 적용합니다.', tipEn: 'Applies a line colour, line width and shape colour to the selected objects.',
  enabled: any,
  run: async (app) => {
    const first = app.doc().get(sel(app)[0])?.view ?? {};
    const v = await ask(app, '모양 적용', 'Apply style', [
      { key: 'LineColor', ko: '선 색 (#rrggbb)', en: 'Line color (#rrggbb)', kind: 'string', value: first.LineColor ?? '#1a1a1a' },
      { key: 'LineWidth', ko: '선 굵기', en: 'Line width', kind: 'float', value: first.LineWidth ?? 2 },
      { key: 'ShapeColor', ko: '모양 색 (#rrggbb)', en: 'Shape color (#rrggbb)', kind: 'string', value: first.ShapeColor ?? '#ccccd4' },
    ]);
    if (!v) return null;
    return change(app, 'draft.applyStyle', (doc) => applyStyle(doc, sel(app), v));
  },
});

defineCommand('draft.selectGroup', {
  icon: 'draftSelectGroup', ko: '그룹 선택', en: 'Select group', tipKo: '선택한 레이어·그룹의 구성원을 선택합니다.', tipEn: 'Selects the members of the selected layers and groups.',
  enabled: (app) => app.hasDoc() && sel(app).some((n) => app.doc().childrenOf(app.doc().get(n)).length),
  run: (app) => {
    const doc = app.doc();
    const members = [...new Set(sel(app).flatMap((n) => doc.childrenOf(doc.get(n))))];
    app.select(members);
    return members;
  },
});

// ───────────────────────── working plane

for (const [plane, k, e] of [['XY', 'XY 평면 (위)', 'XY plane (top)'], ['XZ', 'XZ 평면 (앞)', 'XZ plane (front)'], ['YZ', 'YZ 평면 (옆)', 'YZ plane (side)']]) {
  defineCommand(`draft.wp${plane}`, {
    icon: `draftWP${plane}`, ko: `작업 평면: ${k}`, en: `Working plane: ${e}`,
    enabled: (app) => app.hasDoc(),
    checked: (app) => { const wp = app.hasDoc() ? workingPlane(app.doc()) : null; const s = WORKING_PLANES[plane]; return Boolean(wp) && wp.normal.every((v, i) => Math.abs(v - s.normal[i]) < 1e-9) && wp.origin.every((v) => Math.abs(v) < 1e-9); },
    run: (app) => change(app, 'draft.workingPlane', (doc) => setWorkingPlane(doc, plane)),
  });
}

defineCommand('draft.wpFace', {
  icon: 'draftWPFace', ko: '작업 평면: 선택한 면', en: 'Working plane: selected face', tipKo: '선택한 평면에 작업 평면을 맞춥니다.', tipEn: 'Aligns the working plane to the selected face.',
  enabled: (app) => app.hasDoc() && app.selection().some((s) => /^Face\d+$/.test(s.sub ?? '')),
  run: async (app) => {
    const pick = app.selection().find((s) => /^Face\d+$/.test(s.sub ?? ''));
    try { return await change(app, 'draft.workingPlane', (doc) => setWorkingPlane(doc, faceWorkingPlane(doc, pick))); } catch (error) { report(app, 'error', `평면이 아닙니다: ${errorText(error)}`, `Not a plane: ${errorText(error)}`); return null; }
  },
});

defineCommand('draft.wpFromProxy', {
  icon: 'draftWPRestore', ko: '작업 평면: 대리에서 복원', en: 'Working plane: restore from proxy',
  enabled: (app) => app.hasDoc() && selOf(app, 'draft.workingPlaneProxy').length === 1,
  run: (app) => change(app, 'draft.workingPlane', (doc) => {
    const proxy = doc.get(selOf(app, 'draft.workingPlaneProxy')[0]);
    const f = frameOf(normalizePlacement(proxy.props.Placement));
    return setWorkingPlane(doc, { origin: f.origin, xDir: f.xDir, normal: f.normal });
  }),
});

// ───────────────────────── workbench

defineWorkbench('draft', {
  icon: 'wbDraft', ko: '드래프트', en: 'Draft', order: 30,
  toolbars: [
    {
      id: 'draft.drafting', ko: '그리기', en: 'Drafting', items: [
        'draft.line', 'draft.wire', { flyout: ['draft.circle', 'draft.arc', 'draft.arc3Points', 'draft.ellipse'], icon: 'draftCircle', ko: '원·호', en: 'Circles and arcs' },
        { flyout: ['draft.rectangle', 'draft.polygon'], icon: 'draftRectangle', ko: '사각형·다각형', en: 'Rectangles and polygons' },
        { flyout: ['draft.bspline', 'draft.cubicBezCurve', 'draft.bezcurve'], icon: 'draftBSpline', ko: '곡선', en: 'Curves' },
        'draft.point', { flyout: ['draft.shapeString', 'draft.facebinder'], icon: 'draftShapeString', ko: '모양 글자·면 바인더', en: 'Shape string and facebinder' },
      ],
    },
    { id: 'draft.annotation', ko: '주석', en: 'Annotation', items: ['draft.text', { flyout: ['draft.dimension', 'draft.chainDimension', 'draft.radialDimension', 'draft.angularDimension'], icon: 'draftDimension', ko: '치수', en: 'Dimensions' }, { flyout: ['draft.label', 'draft.hatch', 'draft.annotationStyles'], icon: 'draftLabel', ko: '라벨·해치·주석 스타일', en: 'Label, hatch and styles' }] },
    {
      id: 'draft.modification', ko: '수정', en: 'Modification', items: [
        'draft.move', 'draft.rotate', 'draft.scale', { flyout: ['draft.offset', 'draft.mirror', 'draft.stretch', 'draft.trimex'], icon: 'draftOffset', ko: '간격·대칭·늘이기·자르기', en: 'Offset, mirror, stretch and trim' },
        { flyout: ['draft.join', 'draft.split', 'draft.fillet', 'draft.addPoint', 'draft.removePoint'], icon: 'draftJoin', ko: '와이어 도구', en: 'Wire tools' },
        { flyout: ['draft.upgrade', 'draft.downgrade'], icon: 'draftUpgrade', ko: '올리기·내리기', en: 'Upgrade and downgrade' },
        { flyout: ['draft.wireToBSpline', 'draft.draftToSketch', 'draft.sketchToDraft'], icon: 'draftWireToBSpline', ko: '바꾸기', en: 'Conversions' },
        { flyout: ['draft.edit', 'draft.flipDimension', 'draft.heal', 'draft.setSlope'], icon: 'draftEdit', ko: '편집·고치기', en: 'Edit and heal' },
      ],
    },
    { id: 'draft.arrays', ko: '배열', en: 'Arrays', items: [{ flyout: ['draft.orthoArray', 'draft.polarArray', 'draft.circularArray'], icon: 'draftArray', ko: '배열', en: 'Arrays' }, { flyout: ['draft.pathArray', 'draft.pathTwistedArray', 'draft.pointArray'], icon: 'draftPathArray', ko: '경로·점 배열', en: 'Path and point arrays' }, { flyout: ['draft.orthoLinkArray', 'draft.polarLinkArray', 'draft.circularLinkArray', 'draft.pathLinkArray', 'draft.pathTwistedLinkArray', 'draft.pointLinkArray'], icon: 'draftOrthoLinkArray', ko: '링크 배열', en: 'Link arrays' }, { flyout: ['draft.clone', 'draft.shape2DView'], icon: 'draftClone', ko: '복제·2D 보기', en: 'Clone and 2D view' }] },
    {
      id: 'draft.utility', ko: '도구·작업 평면', en: 'Utility and working plane', items: [
        { flyout: ['draft.wpXY', 'draft.wpXZ', 'draft.wpYZ', 'draft.wpFace', 'draft.wpView', 'draft.wpPrevious', 'draft.wpFromProxy'], icon: 'draftWPXY', ko: '작업 평면', en: 'Working plane' },
        { flyout: ['draft.workingPlaneProxy', 'draft.addNamedView'], icon: 'draftWorkingPlaneProxy', ko: '작업 평면 저장·이름 있는 보기', en: 'Plane proxy and named view' },
        { flyout: ['draft.layer', 'draft.layerManager'], icon: 'draftLayer', ko: '레이어', en: 'Layers' }, { flyout: ['draft.toggleConstruction', 'draft.toggleContinueMode'], icon: 'draftConstructionMode', ko: '보조선·이어 그리기', en: 'Construction and continue modes' },
        { flyout: ['draft.setStyle', 'draft.applyStyle', 'draft.toggleDisplayMode', 'draft.annotationScale'], icon: 'draftSetStyle', ko: '스타일', en: 'Style' }, { flyout: ['draft.addToGroup', 'draft.selectGroup'], icon: 'draftAddToGroup', ko: '그룹', en: 'Groups' },
      ],
    },
    {
      id: 'draft.snap', ko: '스냅', en: 'Snap', items: [
        'draft.snap.lock', { flyout: ['draft.snap.endpoint', 'draft.snap.midpoint', 'draft.snap.center', 'draft.snap.angle', 'draft.snap.intersection', 'draft.snap.perpendicular', 'draft.snap.extension', 'draft.snap.parallel', 'draft.snap.special', 'draft.snap.near'], icon: 'draftSnapEndpoint', ko: '객체 스냅', en: 'Object snaps' },
        { flyout: ['draft.snap.ortho', 'draft.snap.grid'], icon: 'draftSnapGrid', ko: '직교·격자 스냅', en: 'Ortho and grid snaps' }, { flyout: ['draft.snap.workingPlane', 'draft.snap.dimensions', 'draft.toggleGrid', 'draft.gridSpacing'], icon: 'draftSnapWorkingPlane', ko: '평면·격자·치수 표시', en: 'Plane, grid and dimensions' },
      ],
    },
  ],
  menus: [
    {
      id: 'draft', ko: '드래프트', en: 'Draft', items: [
        { sub: { ko: '그리기', en: 'Drafting', icon: 'draftWire', items: ['draft.line', 'draft.wire', 'draft.circle', 'draft.arc', 'draft.arc3Points', 'draft.ellipse', 'draft.rectangle', 'draft.polygon', 'draft.bspline', 'draft.cubicBezCurve', 'draft.bezcurve', 'draft.point', 'draft.shapeString', 'draft.facebinder'] } },
        { sub: { ko: '주석', en: 'Annotation', icon: 'draftText', items: ['draft.text', 'draft.dimension', 'draft.chainDimension', 'draft.radialDimension', 'draft.angularDimension', 'draft.label', 'draft.hatch', '-', 'draft.annotationStyles', 'draft.flipDimension'] } },
        '-',
        { sub: { ko: '수정', en: 'Modification', icon: 'draftMove', items: ['draft.move', 'draft.rotate', 'draft.scale', 'draft.offset', 'draft.mirror', 'draft.stretch', 'draft.trimex', '-', 'draft.join', 'draft.split', 'draft.fillet', 'draft.addPoint', 'draft.removePoint', '-', 'draft.upgrade', 'draft.downgrade', '-', 'draft.wireToBSpline', 'draft.draftToSketch', 'draft.sketchToDraft', '-', 'draft.edit', 'draft.heal', 'draft.setSlope'] } },
        { sub: { ko: '배열', en: 'Arrays', icon: 'draftArray', items: ['draft.orthoArray', 'draft.polarArray', 'draft.circularArray', 'draft.pathArray', 'draft.pathTwistedArray', 'draft.pointArray', '-', 'draft.orthoLinkArray', 'draft.polarLinkArray', 'draft.circularLinkArray', 'draft.pathLinkArray', 'draft.pathTwistedLinkArray', 'draft.pointLinkArray', '-', 'draft.clone', 'draft.shape2DView'] } },
        '-',
        { sub: { ko: '작업 평면', en: 'Working plane', icon: 'draftWPXY', items: ['draft.wpXY', 'draft.wpXZ', 'draft.wpYZ', 'draft.wpFace', 'draft.wpView', 'draft.wpPrevious', 'draft.wpFromProxy', 'draft.workingPlaneProxy', 'draft.addNamedView'] } },
        { sub: { ko: '스냅', en: 'Snap', icon: 'draftSnapLock', items: ['draft.snap.lock', '-', 'draft.snap.endpoint', 'draft.snap.midpoint', 'draft.snap.center', 'draft.snap.angle', 'draft.snap.intersection', 'draft.snap.perpendicular', 'draft.snap.extension', 'draft.snap.parallel', 'draft.snap.special', 'draft.snap.near', '-', 'draft.snap.ortho', 'draft.snap.grid', 'draft.snap.workingPlane', 'draft.snap.dimensions', '-', 'draft.toggleGrid', 'draft.gridSpacing'] } },
        { sub: { ko: '도구', en: 'Utilities', icon: 'draftLayerManager', items: ['draft.layer', 'draft.layerManager', 'draft.toggleConstruction', 'draft.toggleContinueMode', '-', 'draft.setStyle', 'draft.applyStyle', 'draft.toggleDisplayMode', 'draft.annotationScale', '-', 'draft.addToGroup', 'draft.selectGroup'] } },
      ],
    },
  ],
});

export const DRAFT_LOADED = true;
