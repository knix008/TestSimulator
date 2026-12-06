// More Draft commands: mouse drawing with snaps for lines, polylines, splines, Bézier curves, 3-point arcs and
// points (in the app; scripts and tests get the default object), the snap toolbar, link and twisted arrays,
// chained dimensions, trim / extend, heal, flip dimension, wire points, edit, annotation styles, layer manager,
// groups, named views, construction mode, grid, default style and more working-plane choices.
import { defineCommand, createCommand, command } from './registry.js';
import { normalizePlacement, frameOf } from '../core/placement.js';
import { workingPlane, workingPlacement, WORKING_PLANES, p3 } from './draft-geom.js';
import { POINT_TYPES } from './draft-edit.js';
import { SNAP, SNAP_KINDS } from './draft-snap.js';
import { FONT_NAMES, LENGTH_UNITS } from './draft-annot.js';
import {
  arcThrough3, trimExtendWire, trimExtendTo, chainedDimensions, wirePoints, healObjects, flipDimensions, addPointToWire, removePointFromWire,
  annotationStyles, saveAnnotationStyle, deleteAnnotationStyle, applyAnnotationStyle, isAnnotation, layersOf, addLayer, updateLayers, activeLayer,
  setActiveLayer, constructionMode, setConstructionMode, defaultStyle, setDefaultStyle, moveToGroup, addGroup, groupsOf, addNamedView,
  changeWorkingPlane, previousWorkingPlane, viewWorkingPlane, setSlope, annotationScale, setAnnotationScale,
} from './draft-more.js';

/** Continue mode: a drawing command starts again after each object (Escape ends it). */
export const DRAFT_MODES = { continue: false };

const T = (app, k, e) => ((app.lang?.() ?? 'ko') === 'ko' ? k : e);
const sel = (app) => app.selectedObjects();
const selShapes = (app) => sel(app).filter((n) => app.hasShape(n));
const selOf = (app, pred) => sel(app).filter((n) => pred(app.doc()?.get(n)?.type ?? ''));
const report = (app, kind, k, e) => app.notify?.(kind, T(app, k, e));
const errorText = (error) => error?.detail || error?.message || String(error);
const ask = (app, titleKo, titleEn, fields, extra = {}) => app.form({ title: T(app, titleKo, titleEn), ...extra, fields: fields.map((f) => ({ ...f, label: f.label ?? T(app, f.ko ?? f.key, f.en ?? f.key) })) });

async function change(app, label, fn) {
  const doc = app.doc();
  const out = await app.transact(label, () => fn(doc));
  await app.recompute?.();
  return out;
}
async function tryChange(app, label, fn, failKo, failEn) {
  try { return await change(app, label, fn); } catch (error) { report(app, 'error', `${failKo}: ${errorText(error)}`, `${failEn}: ${errorText(error)}`); return null; }
}

// ───────────────────────── drawing with the mouse (snapped points on the working plane)

/** Local coordinates (in the working plane) of world points. */
const localPoints = (wp, pts) => pts.map((p) => { const d = [p[0] - wp.origin[0], p[1] - wp.origin[1], p[2] - wp.origin[2]]; const y = [wp.normal[1] * wp.xDir[2] - wp.normal[2] * wp.xDir[1], wp.normal[2] * wp.xDir[0] - wp.normal[0] * wp.xDir[2], wp.normal[0] * wp.xDir[1] - wp.normal[1] * wp.xDir[0]]; const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; return [dot(d, wp.xDir), dot(d, y), dot(d, wp.normal)]; });

/**
 * Makes a creation command draw with the mouse in the app: points are picked on the working plane (snapped);
 * `make(app, { points, closed, plane })` adds the object. Without a 3D view (scripts, tests) it runs as before.
 */
function drawWithMouse(id, { count = Infinity, min = 2, closable = false, make }) {
  const cmd = command(id);
  if (!cmd || cmd.mouse) return;
  const fallback = cmd.run;
  cmd.mouse = true;
  cmd.run = async (app, context) => {
    if (typeof app.pickPoints !== 'function' || !app.viewport || context?.defaults) return fallback(app, context);
    let name = null;
    for (;;) {
      const picked = await app.pickPoints({ count, min, closable, title: { ko: cmd.ko, en: cmd.en } });
      if (!picked) return name;
      name = await make(app, picked);
      if (name) app.select?.([name]);
      if (!DRAFT_MODES.continue) return name;
    }
  };
}

const pointsObject = (type, extra = {}) => (app, { points, closed, plane }) => app.create(type, {
  props: { Placement: workingPlacement(app.doc()), Points: localPoints(plane, points), Closed: Boolean(closed), MakeFace: Boolean(closed), ...extra }, task: false,
});

// Cubic Bézier and 3-point arc (defaults first: scripts and tests get these).
createCommand('draft.cubicBezCurve', 'draft.bezcurve', {
  icon: 'draftCubicBezCurve', ko: '3차 베지어 곡선', en: 'Cubic Bézier curve', tipKo: '조각마다 제어점 넷인 매끄러운 베지어 곡선', tipEn: 'A smooth Bézier curve of cubic pieces (four control points each)',
  props: (app) => ({ Placement: workingPlacement(app.doc()), Degree: 3, MakeFace: false }),
});
createCommand('draft.arc3Points', 'draft.circle', {
  icon: 'draftArc3Points', ko: '세 점 호', en: 'Arc by 3 points', tipKo: '시작점, 지나는 점, 끝점으로 원호를 그립니다.', tipEn: 'An arc from a start point through a second point to an end point.',
  props: (app) => arcThrough3([10, 0, 0], [0, 10, 0], [-10, 0, 0], workingPlane(app.doc())),
});

drawWithMouse('draft.line', { count: 2, min: 2, make: pointsObject('draft.wire') });
drawWithMouse('draft.wire', { min: 2, closable: true, make: pointsObject('draft.wire') });
drawWithMouse('draft.bspline', { min: 2, closable: true, make: pointsObject('draft.bspline') });
drawWithMouse('draft.bezcurve', { min: 2, make: pointsObject('draft.bezcurve', { Degree: 2 }) });
drawWithMouse('draft.cubicBezCurve', { min: 2, make: pointsObject('draft.bezcurve', { Degree: 3 }) });
drawWithMouse('draft.arc3Points', { count: 3, min: 3, make: (app, { points, plane }) => app.create('draft.circle', { props: arcThrough3(points[0], points[1], points[2], plane), task: false }) });
drawWithMouse('draft.point', {
  count: 1, min: 1,
  make: (app, { points, plane }) => { const [q] = localPoints(plane, points); return app.create('draft.point', { props: { Placement: workingPlacement(app.doc()), X: q[0], Y: q[1], Z: q[2] }, task: false }); },
});

// ───────────────────────── snap toolbar

const SNAP_TEXT = {
  lock: ['스냅 켜기', 'Snap lock', '모든 객체 스냅을 한꺼번에 켜거나 끕니다.', 'Turns all object snaps on or off at once.'],
  endpoint: ['끝점 스냅', 'Snap endpoint', '모서리의 끝점에 붙습니다.', 'Snaps to the ends of edges.'],
  midpoint: ['중점 스냅', 'Snap midpoint', '모서리의 가운데에 붙습니다.', 'Snaps to the middles of edges.'],
  center: ['중심 스냅', 'Snap center', '원과 호의 중심에 붙습니다.', 'Snaps to the centres of circles and arcs.'],
  angle: ['각도 스냅', 'Snap angle', '원 위의 30°·45° 배수 점에 붙습니다.', 'Snaps to points at multiples of 30° and 45° on circles.'],
  intersection: ['교차점 스냅', 'Snap intersection', '두 모서리가 만나는 점에 붙습니다.', 'Snaps to where two edges cross.'],
  perpendicular: ['수직 스냅', 'Snap perpendicular', '마지막 점에서 모서리에 내린 수선의 발에 붙습니다.', 'Snaps to the foot of the perpendicular from the last point.'],
  extension: ['연장 스냅', 'Snap extension', '모서리를 끝 너머로 늘인 선에 붙습니다.', 'Snaps to the line of an edge beyond its end.'],
  parallel: ['평행 스냅', 'Snap parallel', '마지막 점에서 모서리와 평행한 방향에 붙습니다.', 'Snaps to a direction from the last point parallel to an edge.'],
  special: ['특수점 스냅', 'Snap special', '객체의 기준점과 점 객체에 붙습니다.', 'Snaps to the base points of objects and to points.'],
  near: ['가까운 점 스냅', 'Snap near', '모서리 위의 가장 가까운 점에 붙습니다.', 'Snaps to the nearest point on an edge.'],
  ortho: ['직교 스냅', 'Snap ortho', '마지막 점에서 작업 평면의 가로·세로 방향으로만 그립니다.', 'Keeps new points level or upright from the last one.'],
  grid: ['격자 스냅', 'Snap grid', '격자 교차점에 붙습니다.', 'Snaps to grid crossings.'],
  workingPlane: ['작업 평면 스냅', 'Snap working plane', '붙은 점을 작업 평면 위로 옮깁니다.', 'Keeps snapped points on the working plane.'],
  dimensions: ['치수 표시', 'Show dimensions', '그리는 동안 길이와 각도를 보여 줍니다.', 'Shows the length and angle while drawing.'],
};
for (const k of SNAP_KINDS) {
  const [ko, en, tipKo, tipEn] = SNAP_TEXT[k];
  defineCommand(`draft.snap.${k}`, {
    icon: `draftSnap${k[0].toUpperCase()}${k.slice(1)}`, ko, en, tipKo, tipEn,
    checked: () => Boolean(SNAP[k]),
    run: () => { SNAP[k] = !SNAP[k]; return SNAP[k]; },
  });
}

defineCommand('draft.toggleGrid', {
  icon: 'draftToggleGrid', ko: '격자 보이기', en: 'Toggle grid', tipKo: '3D 보기의 격자를 보이거나 숨깁니다.', tipEn: 'Shows or hides the grid in the 3D view.',
  checked: (app) => Boolean(app.viewport?.guides?.grid ?? SNAP.showGrid),
  run: (app) => {
    const on = !(app.viewport?.guides?.grid ?? SNAP.showGrid);
    SNAP.showGrid = on;
    app.viewport?.setGuides?.({ grid: on });
    return on;
  },
});

defineCommand('draft.gridSpacing', {
  icon: 'draftGridSpacing', ko: '격자 간격', en: 'Grid spacing', tipKo: '격자 스냅의 간격을 정합니다.', tipEn: 'Sets the spacing of the grid snap.',
  run: async (app) => {
    const v = await ask(app, '격자 간격', 'Grid spacing', [{ key: 'size', kind: 'length', ko: '간격', en: 'Spacing', value: SNAP.gridSize, min: 1e-4 }]);
    if (!v) return null;
    SNAP.gridSize = v.size;
    return v.size;
  },
});

defineCommand('draft.toggleConstruction', {
  icon: 'draftConstructionMode', ko: '보조선 모드', en: 'Construction mode', tipKo: '켜면 새 드래프트 객체가 보조선 레이어에 보조선 색으로 들어갑니다.', tipEn: 'When on, new draft objects go to the construction layer in its colour.',
  enabled: (app) => app.hasDoc(),
  checked: (app) => app.hasDoc() && constructionMode(app.doc()),
  run: (app) => setConstructionMode(app.doc(), !constructionMode(app.doc())),
});

// ───────────────────────── link arrays, twisted arrays, chained dimension

for (const [id, from, icon, ko, en] of [
  ['draft.orthoLinkArray', 'draft.orthoArray', 'draftOrthoLinkArray', '직교 링크 배열', 'Ortho link array'],
  ['draft.polarLinkArray', 'draft.polarArray', 'draftPolarLinkArray', '극 링크 배열', 'Polar link array'],
  ['draft.circularLinkArray', 'draft.circularArray', 'draftCircularLinkArray', '원형 링크 배열', 'Circular link array'],
]) {
  const type = 'draft.array';
  const kind = { 'draft.orthoArray': { ArrayType: 'ortho', NumberX: 3, NumberY: 2 }, 'draft.polarArray': { ArrayType: 'polar', NumberPolar: 6 }, 'draft.circularArray': { ArrayType: 'circular' } }[from];
  createCommand(id, type, { icon, ko, en, tipKo: `${ko}: 같은 모양의 가벼운 사본을 늘어놓습니다.`, tipEn: `${en}: light copies of one shape.`, needs: (app) => selShapes(app).length >= 1, from: (app) => ({ Base: selShapes(app)[0], ...kind, Link: true }), hide: (p) => [p.Base] });
}
createCommand('draft.pathLinkArray', 'draft.pathArray', {
  icon: 'draftPathLinkArray', ko: '경로 링크 배열', en: 'Path link array', tipKo: '경로를 따라 가벼운 사본을 늘어놓습니다.', tipEn: 'Light copies along a path.',
  needs: (app) => selShapes(app).length >= 2,
  from: (app) => { const [base, path] = selShapes(app); const subs = app.selection().filter((s) => s.obj === path && /^Edge\d+$/.test(s.sub ?? '')).map((s) => s.sub); return { Base: base, PathObject: { obj: path, subs }, Link: true }; },
  hide: (p) => [p.Base],
});
createCommand('draft.pointLinkArray', 'draft.pointArray', {
  icon: 'draftPointLinkArray', ko: '점 링크 배열', en: 'Point link array', tipKo: '점마다 가벼운 사본을 놓습니다.', tipEn: 'Light copies at points.',
  needs: (app) => selShapes(app).length >= 2, from: (app) => { const [base, pts] = selShapes(app); return { Base: base, PointObject: pts, Link: true }; }, hide: (p) => [p.Base],
});
const twisted = (link) => ({
  needs: (app) => selShapes(app).length >= 2,
  from: (app) => { const [base, path] = selShapes(app); const subs = app.selection().filter((s) => s.obj === path && /^Edge\d+$/.test(s.sub ?? '')).map((s) => s.sub); return { Base: base, PathObject: { obj: path, subs }, Link: link }; },
  hide: (p) => [p.Base],
});
createCommand('draft.pathTwistedArray', 'draft.pathTwistedArray', { icon: 'draftPathTwistedArray', ...twisted(false) });
createCommand('draft.pathTwistedLinkArray', 'draft.pathTwistedArray', { icon: 'draftPathTwistedLinkArray', ko: '비틀린 경로 링크 배열', en: 'Path twisted link array', tipKo: '비틀린 경로 배열을 가벼운 사본으로 만듭니다.', tipEn: 'A path twisted array of light copies.', ...twisted(true) });

defineCommand('draft.chainDimension', {
  icon: 'draftChainDimension', ko: '연속 치수', en: 'Chained dimension', tipKo: '선택한 와이어의 점과 점 사이에 한 줄로 이어진 치수를 넣습니다.', tipEn: 'Dimensions between consecutive points of the selected wire, on one line.',
  enabled: (app) => app.hasDoc() && selOf(app, (t) => POINT_TYPES.has(t)).length >= 1,
  run: async (app) => {
    const name = selOf(app, (t) => POINT_TYPES.has(t))[0];
    const v = await ask(app, '연속 치수', 'Chained dimension', [{ key: 'offset', kind: 'length', ko: '치수선 거리', en: 'Offset', value: 5 }]);
    if (!v) return null;
    return change(app, 'draft.chainDimension', (doc) => chainedDimensions(doc, wirePoints(doc, name), { offset: v.offset, normal: frameOf(normalizePlacement(doc.get(name).props.Placement)).normal }));
  },
});

// ───────────────────────── modification

defineCommand('draft.trimex', {
  icon: 'draftTrimex', ko: '자르기·늘이기', en: 'Trimex', tipKo: '와이어 끝을 길이만큼 늘이거나 줄입니다. 객체를 하나 더 고르면 그 모서리까지 맞춥니다.', tipEn: 'Extends or trims a wire end by a length, or up to a second selected object.',
  enabled: (app) => app.hasDoc() && selOf(app, (t) => t === 'draft.wire').length >= 1,
  run: async (app) => {
    const wire = selOf(app, (t) => t === 'draft.wire')[0];
    const target = sel(app).find((n) => n !== wire && app.hasShape(n));
    const v = await ask(app, '자르기·늘이기', 'Trim or extend', [
      { key: 'end', kind: 'enum', ko: '끝', en: 'End', value: 'end', options: [{ value: 'end', ko: '끝점', en: 'End' }, { value: 'start', ko: '시작점', en: 'Start' }] },
      ...(target ? [{ key: 'toTarget', kind: 'bool', ko: '선택한 객체까지', en: 'Up to the selected object', value: true }] : []),
      { key: 'distance', kind: 'length', ko: '길이 (+ 늘이기, − 줄이기)', en: 'Distance (+ extends, − trims)', value: 5 },
    ]);
    if (!v) return null;
    return tryChange(app, 'draft.trimex', (doc) => (target && v.toTarget ? trimExtendTo(doc, wire, target, { end: v.end }) : trimExtendWire(doc, wire, { end: v.end, distance: v.distance })), '자르거나 늘일 수 없습니다', 'Cannot trim or extend');
  },
});

defineCommand('draft.heal', {
  icon: 'draftHeal', ko: '고치기', en: 'Heal', tipKo: '잘못된 점·크기·배치를 가진 드래프트 객체를 고칩니다(선택이 없으면 모두).', tipEn: 'Repairs draft objects with bad points, sizes or placements (all when nothing is selected).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const out = await change(app, 'draft.heal', (doc) => healObjects(doc, sel(app)));
    app.report?.(out.length ? out.map((r) => `${app.doc().get(r.name)?.label ?? r.name}: ${r.fixes.join(', ')}`).join('\n') : T(app, '고칠 것이 없습니다.', 'Nothing to heal.'));
    return out;
  },
});

defineCommand('draft.flipDimension', {
  icon: 'draftFlipDimension', ko: '치수 뒤집기', en: 'Flip dimension', tipKo: '치수선과 글을 반대쪽으로 옮깁니다.', tipEn: 'Moves the dimension line and text to the other side.',
  enabled: (app) => app.hasDoc() && selOf(app, (t) => /Dimension$|^draft\.dimension$/.test(t)).length >= 1,
  run: (app) => change(app, 'draft.flipDimension', (doc) => flipDimensions(doc, sel(app))),
});

const pointWire = (app) => selOf(app, (t) => POINT_TYPES.has(t))[0];
const pickedPoint = (app) => { const s = app.selection().find((x) => x.point); return s ? p3(Array.isArray(s.point) ? s.point : [s.point.x, s.point.y, s.point.z]) : null; };
defineCommand('draft.addPoint', {
  icon: 'draftAddPoint', ko: '와이어 점 추가', en: 'Add point', tipKo: '와이어의 가까운 변에 점을 넣습니다.', tipEn: 'Adds a point to the nearest segment of a wire.',
  enabled: (app) => app.hasDoc() && Boolean(pointWire(app)),
  run: async (app) => {
    const name = pointWire(app);
    const pts = wirePoints(app.doc(), name);
    const guess = pickedPoint(app) ?? pts.slice(0, 2).reduce((a, b) => a.map((x, i) => (x + b[i]) / 2));
    const v = await ask(app, '와이어 점 추가', 'Add point', [{ key: 'point', kind: 'vector', ko: '점 (전역 좌표)', en: 'Point (global)', value: guess }]);
    if (!v) return null;
    return tryChange(app, 'draft.addPoint', (doc) => addPointToWire(doc, name, v.point), '점을 넣을 수 없습니다', 'Cannot add the point');
  },
});
defineCommand('draft.removePoint', {
  icon: 'draftRemovePoint', ko: '와이어 점 삭제', en: 'Remove point', tipKo: '와이어에서 점 하나를 지웁니다.', tipEn: 'Removes one point of a wire.',
  enabled: (app) => app.hasDoc() && Boolean(pointWire(app)),
  run: async (app) => {
    const name = pointWire(app);
    const n = app.doc().get(name).props.Points.length;
    const v = await ask(app, '와이어 점 삭제', 'Remove point', [{ key: 'index', kind: 'int', ko: `점 번호 (0 ~ ${n - 1})`, en: `Point index (0 to ${n - 1})`, value: n - 1, min: 0, max: n - 1 }]);
    if (!v) return null;
    return tryChange(app, 'draft.removePoint', (doc) => removePointFromWire(doc, name, v.index), '점을 지울 수 없습니다', 'Cannot remove the point');
  },
});

defineCommand('draft.edit', {
  icon: 'draftEdit', ko: '편집', en: 'Edit', tipKo: '선택한 드래프트 객체의 점이나 값을 고칩니다.', tipEn: 'Edits the points or values of the selected draft object.',
  enabled: (app) => app.hasDoc() && selOf(app, (t) => t.startsWith('draft.')).length === 1,
  run: async (app) => {
    const name = selOf(app, (t) => t.startsWith('draft.'))[0];
    const o = app.doc().get(name);
    if (!POINT_TYPES.has(o.type)) return app.openTask?.(name);
    const v = await ask(app, '편집', 'Edit', [
      { key: 'Points', kind: 'json', ko: '점 [[x, y, z], …] (작업 평면 좌표)', en: 'Points [[x, y, z], …] (plane coordinates)', value: o.props.Points, rows: 8 },
      { key: 'Closed', kind: 'bool', ko: '닫힘', en: 'Closed', value: o.props.Closed },
    ]);
    if (!v || !Array.isArray(v.Points)) return null;
    return change(app, 'draft.edit', (doc) => { doc.setProp(name, 'Points', v.Points); doc.setProp(name, 'Closed', v.Closed); return [name]; });
  },
});

// ───────────────────────── annotation styles

defineCommand('draft.annotationStyles', {
  icon: 'draftAnnotationStyles', ko: '주석 스타일', en: 'Annotation styles', tipKo: '글·치수·라벨의 이름 있는 스타일을 만들고 선택한 주석에 적용합니다.', tipEn: 'Makes named styles for texts, dimensions and labels and applies them to the selected annotations.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc();
    const styles = annotationStyles(doc);
    const names = Object.keys(styles);
    const first = styles[names[0]] ?? {};
    const v = await ask(app, '주석 스타일', 'Annotation styles', [
      { key: 'name', kind: 'string', ko: '스타일 이름', en: 'Style name', value: names[0] ?? 'Standard' },
      { key: 'FontSize', kind: 'length', ko: '글자 크기', en: 'Font size', value: first.FontSize ?? 3.5 },
      { key: 'FontName', kind: 'enum', ko: '글꼴', en: 'Font', value: first.FontName ?? 'Sans', options: FONT_NAMES },
      { key: 'ArrowSize', kind: 'length', ko: '화살표 크기', en: 'Arrow size', value: first.ArrowSize ?? 2 },
      { key: 'ArrowType', kind: 'enum', ko: '화살표 모양', en: 'Arrow type', value: first.ArrowType ?? 'Arrow', options: ['Arrow', 'Tick', 'None'] },
      { key: 'Decimals', kind: 'int', ko: '소수 자리', en: 'Decimals', value: first.Decimals ?? 2, min: 0, max: 12 },
      { key: 'Unit', kind: 'enum', ko: '단위', en: 'Unit', value: first.Unit ?? 'mm', options: Object.keys(LENGTH_UNITS) },
      { key: 'ShowUnit', kind: 'bool', ko: '단위 표시', en: 'Show unit', value: first.ShowUnit ?? true },
      { key: 'LineColor', kind: 'color', ko: '선 색', en: 'Line color', value: first.LineColor ?? '#1a1a1a' },
      { key: 'apply', kind: 'bool', ko: '선택한 주석에 적용', en: 'Apply to the selected annotations', value: true },
      { key: 'remove', kind: 'bool', ko: '이 스타일 지우기', en: 'Delete this style', value: false },
    ]);
    if (!v) return null;
    return change(app, 'draft.annotationStyles', (d) => {
      if (v.remove) { deleteAnnotationStyle(d, v.name); return []; }
      const key = saveAnnotationStyle(d, v.name, v);
      return v.apply ? applyAnnotationStyle(d, sel(app).filter((n) => isAnnotation(d, n)), key) : [];
    });
  },
});

// ───────────────────────── layers and groups

defineCommand('draft.layerManager', {
  icon: 'draftLayerManager', ko: '레이어 관리자', en: 'Manage layers', tipKo: '레이어마다 보이기·색·굵기·투명도를 바꾸고, 새 레이어와 현재 레이어를 정합니다.', tipEn: 'Sets each layer\'s visibility, colours, width and transparency, adds layers and picks the active one.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const doc = app.doc();
    const layers = layersOf(doc);
    const fields = [];
    for (const l of layers) {
      fields.push({ key: `${l.name}.heading`, kind: 'heading', label: l.label });
      fields.push({ key: `${l.name}.label`, kind: 'string', ko: '이름', en: 'Name', value: l.label });
      fields.push({ key: `${l.name}.Visibility`, kind: 'bool', ko: '보이기', en: 'Visible', value: l.view.Visibility !== false });
      fields.push({ key: `${l.name}.LineColor`, kind: 'color', ko: '선 색', en: 'Line color', value: l.props.LineColor });
      fields.push({ key: `${l.name}.ShapeColor`, kind: 'color', ko: '모양 색', en: 'Shape color', value: l.props.ShapeColor });
      fields.push({ key: `${l.name}.LineWidth`, kind: 'float', ko: '선 굵기', en: 'Line width', value: l.props.LineWidth, min: 0.5, max: 10 });
      fields.push({ key: `${l.name}.Transparency`, kind: 'percent', ko: '투명도', en: 'Transparency', value: l.props.Transparency, min: 0, max: 100 });
    }
    fields.push({ key: 'newLayer', kind: 'string', ko: '새 레이어 이름 (비우면 만들지 않음)', en: 'New layer name (empty: none)', value: layers.length ? '' : 'Layer' });
    fields.push({ key: 'active', kind: 'enum', ko: '현재 레이어 (새 객체가 들어감)', en: 'Active layer (new objects go there)', value: activeLayer(doc) ?? '', options: [{ value: '', ko: '(없음)', en: '(none)' }, ...layers.map((l) => ({ value: l.name, ko: l.label, en: l.label }))] });
    const v = await ask(app, '레이어 관리자', 'Manage layers', fields);
    if (!v) return null;
    return change(app, 'draft.layerManager', (d) => {
      updateLayers(d, layers.map((l) => ({ name: l.name, label: v[`${l.name}.label`], Visibility: v[`${l.name}.Visibility`], LineColor: v[`${l.name}.LineColor`], ShapeColor: v[`${l.name}.ShapeColor`], LineWidth: v[`${l.name}.LineWidth`], Transparency: v[`${l.name}.Transparency`] })));
      const made = String(v.newLayer ?? '').trim() ? addLayer(d, String(v.newLayer).trim()) : null;
      setActiveLayer(d, v.active || null);
      return made ? [made] : [];
    });
  },
});

defineCommand('draft.addToGroup', {
  icon: 'draftAddToGroup', ko: '그룹에 넣기', en: 'Add to group', tipKo: '선택한 객체를 그룹이나 레이어로 옮깁니다(새 그룹도 만들 수 있습니다).', tipEn: 'Moves the selected objects into a group or layer (or a new group).',
  enabled: (app) => app.hasDoc() && sel(app).length >= 1,
  run: async (app) => {
    const doc = app.doc();
    const groups = groupsOf(doc).filter((g) => !sel(app).includes(g.name));
    const v = await ask(app, '그룹에 넣기', 'Add to group', [
      { key: 'group', kind: 'enum', ko: '그룹', en: 'Group', value: groups[0]?.name ?? '', options: [{ value: '', ko: '(새 그룹)', en: '(new group)' }, ...groups.map((g) => ({ value: g.name, ko: g.label, en: g.label }))] },
      { key: 'label', kind: 'string', ko: '새 그룹 이름', en: 'New group name', value: 'Group' },
    ]);
    if (!v) return null;
    return change(app, 'draft.addToGroup', (d) => (v.group ? moveToGroup(d, sel(app), v.group) : [addGroup(d, v.label, sel(app))]));
  },
});

// ───────────────────────── style

defineCommand('draft.setStyle', {
  icon: 'draftSetStyle', ko: '기본 스타일', en: 'Set style', tipKo: '앞으로 만들 드래프트 객체의 선 색·굵기·모양 색·선 모양을 정합니다.', tipEn: 'Sets the line colour, width, shape colour and draw style new draft objects take.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const s = defaultStyle(app.doc()) ?? {};
    const v = await ask(app, '기본 스타일', 'Set style', [
      { key: 'LineColor', kind: 'color', ko: '선 색', en: 'Line color', value: s.LineColor ?? '#1a1a1a' },
      { key: 'LineWidth', kind: 'float', ko: '선 굵기', en: 'Line width', value: s.LineWidth ?? 2, min: 0.5, max: 10 },
      { key: 'ShapeColor', kind: 'color', ko: '모양 색', en: 'Shape color', value: s.ShapeColor ?? '#ccccd4' },
      { key: 'DrawStyle', kind: 'enum', ko: '선 모양', en: 'Draw style', value: s.DrawStyle ?? 'Solid', options: ['Solid', 'Dashed', 'Dotted', 'Dashdot'] },
      { key: 'PointSize', kind: 'float', ko: '점 크기', en: 'Point size', value: s.PointSize ?? 5, min: 1, max: 20 },
      { key: 'reset', kind: 'bool', ko: '기본 스타일 없애기', en: 'Clear the default style', value: false },
    ]);
    if (!v) return null;
    return change(app, 'draft.setStyle', (d) => setDefaultStyle(d, v.reset ? null : v));
  },
});

// ───────────────────────── views and working plane

defineCommand('draft.addNamedView', {
  icon: 'draftAddNamedView', ko: '이름 있는 보기 추가', en: 'Add named view', tipKo: '지금 카메라와 작업 평면을 이름 있는 보기로 저장합니다.', tipEn: 'Saves the current camera and working plane as a named view.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const label = await app.prompt?.({ title: T(app, '이름 있는 보기 추가', 'Add named view'), label: T(app, '이름', 'Name'), value: 'View' });
    if (label == null && app.prompt) return null;
    return change(app, 'draft.addNamedView', (doc) => addNamedView(doc, label || 'View', app.viewport?.cameraState?.() ?? null));
  },
});

defineCommand('draft.wpPrevious', {
  icon: 'draftWPPrevious', ko: '작업 평면: 이전', en: 'Working plane: previous', tipKo: '바로 전 작업 평면으로 돌아갑니다.', tipEn: 'Goes back to the previous working plane.',
  enabled: (app) => app.hasDoc() && (app.doc().meta.workingPlaneHistory ?? []).length > 0,
  run: (app) => change(app, 'draft.workingPlane', (doc) => previousWorkingPlane(doc)),
});

defineCommand('draft.wpView', {
  icon: 'draftWPView', ko: '작업 평면: 보는 방향', en: 'Working plane: align to view', tipKo: '작업 평면을 지금 보는 방향에 수직으로 맞춥니다.', tipEn: 'Turns the working plane to face the current view.',
  enabled: (app) => app.hasDoc(),
  run: (app) => change(app, 'draft.workingPlane', (doc) => changeWorkingPlane(doc, viewWorkingPlane(app.viewport?.cameraState?.() ?? { dir: [0, 0, 1], up: [0, 1, 0] }, workingPlane(doc).origin))),
});

// The standard working planes and the face plane remember the plane before (for "previous").
for (const id of ['draft.wpXY', 'draft.wpXZ', 'draft.wpYZ', 'draft.wpFace', 'draft.wpFromProxy']) {
  const cmd = command(id);
  if (!cmd || cmd.remembers) continue;
  const run = cmd.run;
  cmd.remembers = true;
  cmd.run = async (app, context) => {
    const doc = app.doc();
    const before = workingPlane(doc);
    const out = await run(app, context);
    const after = workingPlane(doc);
    if (JSON.stringify(before) !== JSON.stringify(after)) doc.meta.workingPlaneHistory = [...(doc.meta.workingPlaneHistory ?? []), before].slice(-20);
    // A proxy saved with a camera (a named view) also brings the camera back.
    if (id === 'draft.wpFromProxy') { const proxy = sel(app).map((n) => doc.get(n)).find((o) => o?.type === 'draft.workingPlaneProxy'); if (proxy?.props.View) app.viewport?.setCameraState?.(proxy.props.View); }
    return out;
  };
}

void WORKING_PLANES; void changeWorkingPlane;

// ───────────────────────── slope, display mode, continue mode, annotation scale

defineCommand('draft.setSlope', {
  icon: 'draftSetSlope', ko: '기울기 지정', en: 'Set slope', tipKo: '선택한 선·와이어가 첫 점에서부터 주어진 기울기(%)로 오르게 합니다.', tipEn: 'Makes the selected lines and wires climb from their first point at the given slope (%).',
  enabled: (app) => app.hasDoc() && selOf(app, (t) => t === 'draft.wire').length > 0,
  run: async (app) => {
    const v = await ask(app, '기울기 지정', 'Set slope', [{ key: 'slope', kind: 'float', ko: '기울기 (%)', en: 'Slope (%)', value: 10 }]);
    if (!v) return null;
    return tryChange(app, T(app, '기울기 지정', 'Set slope'), (doc) => selOf(app, (t) => t === 'draft.wire').map((n) => setSlope(doc, n, v.slope)), '기울기를 줄 수 없습니다', 'Cannot set the slope');
  },
});

defineCommand('draft.toggleDisplayMode', {
  icon: 'draftToggleDisplayMode', ko: '표시 모드 바꾸기', en: 'Toggle display mode', tipKo: '선택한 객체를 면 보기와 선 보기 사이에서 바꿉니다.', tipEn: 'Switches the selected objects between shaded and wireframe display.',
  enabled: (app) => app.hasDoc() && sel(app).length > 0,
  run: (app) => change(app, T(app, '표시 모드 바꾸기', 'Toggle display mode'), (doc) => sel(app).map((n) => {
    const next = (doc.get(n)?.view.DisplayMode ?? 'Flat Lines') === 'Wireframe' ? 'Flat Lines' : 'Wireframe';
    doc.setView(n, 'DisplayMode', next);
    return next;
  })),
});

defineCommand('draft.toggleContinueMode', {
  icon: 'draftContinueMode', ko: '이어 그리기', en: 'Continue mode', tipKo: '켜면 선·와이어·곡선을 하나 그린 뒤 같은 도구가 다시 시작됩니다(Esc 로 끝).', tipEn: 'When on, the line, wire and curve tools start again after each object (Escape ends).',
  checked: () => DRAFT_MODES.continue,
  run: () => { DRAFT_MODES.continue = !DRAFT_MODES.continue; return DRAFT_MODES.continue; },
});

defineCommand('draft.annotationScale', {
  icon: 'draftAnnotationScale', ko: '주석 축척', en: 'Annotation scale', tipKo: '새 글자·치수·라벨의 크기에 곱할 축척을 정합니다(예: 1:50 도면이면 50).', tipEn: 'Sets the factor that sizes of new texts, dimensions and labels are multiplied by (e.g. 50 for a 1:50 drawing).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const v = await ask(app, '주석 축척', 'Annotation scale', [{ key: 'scale', kind: 'float', ko: '축척', en: 'Scale', value: annotationScale(app.doc()) }]);
    if (!v) return null;
    if (!(Number(v.scale) > 0)) { report(app, 'error', '축척은 0보다 커야 합니다.', 'The scale must be above zero.'); return null; }
    return setAnnotationScale(app.doc(), v.scale);
  },
});
