// The operators of curve and surface editing. What they do to points is in curveedit.js (splines) and patchedit.js (patches);
// here they get their names, settings, and the object they work on.
import { Matrix3, Matrix4, Vector3 } from 'three';
import * as C from './curveedit.js';
import * as P from './patchedit.js';
import { activeObject, addObject, evaluatedMesh, rotationQuat, selectOnly, worldMatrix } from './doc.js';
import { boundingBox } from './mesh.js';

const TEXT = {
  segment: ['Select one end point of each of two splines, or both ends of one', '두 스플라인의 끝점을 하나씩 선택하거나, 한 스플라인의 양 끝점을 선택하세요'],
  kinds: ['Splines of two kinds cannot be joined', '종류가 다른 스플라인은 이을 수 없습니다'],
  few: ['At least 6 points are needed for this', '점이 6개 이상 있어야 합니다'],
  patches: ['Select an edge row of each of two surfaces', '서피스 두 개의 가장자리 행을 하나씩 선택하세요'],
  resolution: ['The two rows have different numbers of points', '두 행의 점 개수가 다릅니다'],
  block: ['Select whole rows, or a block of points', '행 전체나 네모난 블록으로 선택하세요'],
};
/** Numbers one after the other from a seed. */
export function dice(seed) { let s = (seed * 2654435761 + 0x9e3779b9) >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const isCurveLike = (o) => o?.type === 'CURVE' || o?.type === 'SURFACE';
/** How many control points of an object are selected. */
export const pointsSelected = (o) => (o.type === 'SURFACE' ? P.patchSelection(o.data) : C.countSelected(o.data.splines));

/** Moves the selected control points by a matrix in the object's own space: knots with their handles, or a handle alone. */
export function transformPoints(o, matrix) {
  const v = new Vector3(); const at = (c) => { v.set(c[0], c[1], c[2]).applyMatrix4(matrix); return [v.x, v.y, v.z]; };
  if (o.type === 'SURFACE') { for (const p of [...(o.data.points?.length ? [o.data] : []), ...(o.data.more ?? [])]) p.points = p.points.map((c, i) => (p.sel?.[i] && !p.hide?.[i] ? [...at(c), c[3] ?? 1] : c)); return; }
  for (const s of o.data.splines) {
    if (!s.sel?.some(Boolean)) continue; const pts = C.readPoints(s);
    for (const p of pts) { if (!p.sel || p.hide) continue; const w = p.co[3]; const knot = p.sel & 1; const was = p.h; if (knot) { p.co = at(p.co); if (w !== undefined) p.co[3] = w; } if (was) { p.h = was.map((h, k) => (knot || p.sel & [2, 4][k] ? at(h) : h)); if (!knot) { const held = p.sel & 2 ? 0 : 1; p.ht = p.ht.map((h) => (h === 'AUTO' ? 'ALIGNED' : h)); if (p.ht[held] === 'VECTOR') p.ht[held] = 'FREE'; C.alignHandles(p, held); } } }
    if (C.isBezier(s)) C.settle(pts, s.cyclic); C.writePoints(s, pts);
  }
}

export function registerCurveOps(register, { num, int, bool, choice }) {
  const string = (name, def = '') => ({ name, type: 'string', def, hidden: true }); const any = (name, def) => ({ name, type: 'any', def, hidden: true });
  const vec = (name, en, ko, def = [0, 0, 0]) => ({ name, en, ko, type: 'vec3', def, step: 0.1 });
  const deg = (name, en, ko, def, min, max) => ({ ...num(name, en, ko, def, min, max, 1), radians: true });
  const fail = (ctx, code) => { const [en, ko] = TEXT[code]; ctx.problem = { code, en, ko }; throw new Error(en); };
  const editing = (ctx, types) => ctx.doc.mode === 'EDIT' && types.includes(activeObject(ctx.doc)?.type);
  const BOTH = ['CURVE', 'SURFACE'];
  /** `curve` works on a curve's data, `patch` on a surface's. Either gives nothing done (0, false), an error word, or anything else for done. */
  const edit = ({ curve, patch, poll, select, ...spec }) => register({
    category: select ? 'select' : 'curve', ...(select ? { undo: false } : {}), ...spec, poll: (ctx) => editing(ctx, [...(curve ? ['CURVE'] : []), ...(patch ? ['SURFACE'] : [])]) && (!poll || poll(ctx)),
    exec: (ctx, p) => { ctx.problem = null; const o = activeObject(ctx.doc); if (o.type === 'CURVE') C.ensureHandles(o.data); const r = (o.type === 'CURVE' ? curve : patch)(o.data, p, ctx, o); if (typeof r === 'string') fail(ctx, r); return r === 0 || r === false ? 'CANCELLED' : undefined; },
  });
  const L = (d) => d.splines; const some = (ctx) => pointsSelected(activeObject(ctx.doc)) > 0;
  const activeOf = (d) => d.activePoint ?? null;

  // ─────────────── choosing
  const ACTIONS = ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'];
  edit({ id: 'curve.select_all', en: 'Select All', ko: '모두 선택', icon: 'select-all', key: 'A', select: true, props: [choice('action', 'Action', '동작', 'TOGGLE', ACTIONS)], curve: (d, p) => { C.selectAll(L(d), p.action); }, patch: (d, p) => { P.selectPatches(d, p.action); } });
  edit({ id: 'curve.select_more', en: 'Select More', ko: '더 선택', icon: 'select-more', key: 'Ctrl+Num+', select: true, curve: (d) => { C.selectMore(L(d)); }, patch: (d) => { P.selectMorePatches(d); } });
  edit({ id: 'curve.select_less', en: 'Select Less', ko: '덜 선택', icon: 'select-less', key: 'Ctrl+Num-', select: true, curve: (d) => { C.selectLess(L(d)); }, patch: (d) => { P.selectLessPatches(d); } });
  edit({ id: 'curve.select_linked', en: 'Select Linked', ko: '연결된 것 선택', icon: 'select-linked', key: 'Ctrl+L', select: true, curve: (d) => { C.selectLinked(L(d)); }, patch: (d) => { P.selectLinkedPatches(d); } });
  edit({ id: 'curve.select_linked_pick', en: 'Select Linked Under Pointer', ko: '포인터 아래 연결된 것 선택', icon: 'select-linked', key: 'L', select: true, props: [bool('deselect', 'Deselect', '선택 해제'), any('spline', null)],
    curve: (d, p) => { const at = p.spline ?? activeOf(d)?.spline; if (at == null || !L(d)[at]) return false; C.selectSpline(L(d)[at], p.deselect); return true; }, patch: (d, p) => { const at = p.spline ?? activeOf(d)?.spline; if (at == null) return false; P.selectPatch(d, at, p.deselect); return true; } });
  edit({ id: 'curve.de_select_first', en: '(De)select First', ko: '첫 점 선택/해제', icon: 'curve-first', select: true, curve: (d) => { C.selectEnd(L(d), false); } });
  edit({ id: 'curve.de_select_last', en: '(De)select Last', ko: '끝 점 선택/해제', icon: 'curve-last', select: true, curve: (d) => { C.selectEnd(L(d), true); } });
  edit({ id: 'curve.select_next', en: 'Select Next', ko: '다음 점 선택', icon: 'next', select: true, curve: (d) => { C.selectAlong(L(d), 1); } });
  edit({ id: 'curve.select_previous', en: 'Select Previous', ko: '이전 점 선택', icon: 'prev', select: true, curve: (d) => { C.selectAlong(L(d), -1); } });
  edit({ id: 'curve.select_row', en: 'Select Control Point Row', ko: '제어점 행 선택', icon: 'select-row', key: 'Shift+R', select: true, patch: (d) => P.selectRow(d, activeOf(d)) });
  edit({ id: 'curve.select_nth', en: 'Checker Deselect', ko: '건너뛰어 해제', icon: 'select-nth', select: true, props: [int('skip', 'Deselected', '해제할 개수', 1, 1, 1000), int('nth', 'Selected', '남길 개수', 1, 1, 1000), int('offset', 'Offset', '시작 위치', 0, -1000, 1000)],
    curve: (d, p) => C.selectNth(L(d), { ...p, active: activeOf(d) }), patch: (d, p) => P.selectNthPatch(d, { ...p, active: activeOf(d) }) });
  edit({ id: 'curve.select_random', en: 'Select Random', ko: '무작위 선택', icon: 'select-random', select: true, props: [num('ratio', 'Ratio', '비율', 0.5, 0, 1, 0.05), int('seed', 'Random Seed', '난수 시드', 0, 0, 1000000), choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DESELECT'])],
    curve: (d, p) => { C.selectRandom(L(d), { ratio: p.ratio, off: p.action === 'DESELECT', next: dice(p.seed) }); }, patch: (d, p) => { P.selectRandomPatches(d, { ratio: p.ratio, off: p.action === 'DESELECT', next: dice(p.seed) }); } });
  edit({ id: 'curve.select_similar', en: 'Select Similar', ko: '비슷한 것 선택', icon: 'select-similar', key: 'Shift+G', select: true, poll: some, props: [choice('type', 'Type', '기준', 'WEIGHT', ['TYPE', 'RADIUS', 'WEIGHT', 'DIRECTION']), { ...choice('compare', 'Compare', '비교', 'EQUAL', ['EQUAL', 'GREATER', 'LESS']), when: (v) => v.type === 'RADIUS' || v.type === 'WEIGHT' }, { ...num('threshold', 'Threshold', '허용 차이', 0.1, 0, 100, 0.01), when: (v) => v.type !== 'TYPE' }],
    curve: (d, p) => C.selectSimilar(L(d), p), patch: (d, p) => P.selectSimilarPatches(d, p) });
  edit({ id: 'curve.shortest_path_pick', en: 'Pick Shortest Path', ko: '최단 경로 선택', icon: 'select-path', select: true, props: [any('spline', 0), any('point', 0)], curve: (d, p) => { if (!L(d)[p.spline]?.points[p.point]) return false; C.selectPath(L(d), activeOf(d), p); d.activePoint = { spline: p.spline, point: p.point }; return true; } });
  edit({ id: 'curve.hide', en: 'Hide Selected', ko: '선택 숨기기', icon: 'hide', key: 'H', props: [bool('unselected', 'Unselected', '선택하지 않은 것')], curve: (d, p) => { C.hidePoints(L(d), p.unselected); }, patch: (d, p) => { P.hidePatches(d, p.unselected); } });
  edit({ id: 'curve.reveal', en: 'Reveal Hidden', ko: '숨김 해제', icon: 'show', key: 'Alt+H', props: [bool('select', 'Select', '선택', true)], curve: (d, p) => { C.revealPoints(L(d), p.select); }, patch: (d, p) => { P.revealPatches(d, p.select); } });

  // ─────────────── taking away
  edit({ id: 'curve.delete', en: 'Delete', ko: '삭제', icon: 'delete', key: 'X', poll: some, props: [choice('type', 'Type', '대상', 'VERT', ['VERT', 'SEGMENT'])], curve: (d, p) => { (p.type === 'SEGMENT' ? C.deleteSegments : C.deletePoints)(d); d.activePoint = null; }, patch: (d, p) => (p.type === 'SEGMENT' ? P.deletePatchSegments : P.deletePatches)(d) });
  edit({ id: 'curve.dissolve_verts', en: 'Dissolve Vertices', ko: '점 녹이기', icon: 'dissolve', key: 'Ctrl+X', poll: some, curve: (d) => { C.dissolvePoints(d); d.activePoint = null; } });
  edit({ id: 'curve.decimate', en: 'Decimate Curve', ko: '커브 솎기', icon: 'decimate', poll: some, props: [num('ratio', 'Ratio', '비율', 1, 0, 1, 0.05)], curve: (d, p) => C.decimate(d, p.ratio) });

  // ─────────────── making more
  const MOVE = vec('offset', 'Move', '이동'); const shift = (o, by, ctx) => { if (by?.some(Boolean)) transformPoints(o, new Matrix4().makeTranslation(...localWay(by, o, ctx))); };
  const localWay = (by, o, ctx) => new Vector3(...by).applyMatrix3(new Matrix3().setFromMatrix4(worldMatrix(ctx.doc, o).clone().invert())).toArray();
  const dupe = { curve: (d) => C.duplicate(d), patch: (d) => P.duplicatePatches(d) || 'block' };
  edit({ id: 'curve.duplicate', en: 'Duplicate', ko: '복제', icon: 'duplicate', poll: some, ...dupe });
  edit({ id: 'curve.duplicate_move', en: 'Duplicate and Move', ko: '복제하여 이동', icon: 'duplicate', key: 'Shift+D', poll: some, props: [MOVE], curve: (d, p, c, o) => { const r = dupe.curve(d); if (r > 0) shift(o, p.offset, c); return r; }, patch: (d, p, c, o) => { const r = dupe.patch(d); if (r > 0) shift(o, p.offset, c); return r; } });
  const grow = { curve: (d) => C.extrude(d), patch: (d) => P.extrudePatches(d) };
  edit({ id: 'curve.extrude', en: 'Extrude', ko: '돌출', icon: 'extrude', poll: some, props: [{ ...choice('mode', 'Mode', '방식', 'TRANSLATION', ['TRANSLATION']), hidden: true }], ...grow });
  edit({ id: 'curve.extrude_move', en: 'Extrude and Move', ko: '돌출하여 이동', icon: 'extrude', key: 'E', poll: some, props: [MOVE], curve: (d, p, c, o) => { const r = grow.curve(d); if (r) shift(o, p.offset, c); return r; }, patch: (d, p, c, o) => { const r = grow.patch(d); if (r) shift(o, p.offset, c); return r; } });
  edit({ id: 'curve.subdivide', en: 'Subdivide', ko: '세분화', icon: 'subdivide', poll: some, props: [int('number_cuts', 'Number of Cuts', '자를 횟수', 1, 1, 1000)], curve: (d, p) => C.subdivide(d, p.number_cuts), patch: (d, p) => P.subdividePatches(d, p.number_cuts) });
  edit({ id: 'curve.make_segment', en: 'Make Segment', ko: '선분 만들기', icon: 'curve-join', key: 'F', poll: some, curve: (d) => { const r = C.makeSegment(d); return r === 'ends' ? 'segment' : r ?? true; }, patch: (d) => { const r = P.joinPatches(d); return r === 'few' ? 'patches' : r ?? true; } });
  edit({ id: 'curve.split', en: 'Split', ko: '나누기', icon: 'split', key: 'Y', poll: some, curve: (d) => C.split(d), patch: (d) => (P.cutPatches(d).ok ? true : 'block') });
  edit({ id: 'curve.separate', en: 'Separate', ko: '분리', icon: 'separate', key: 'P', poll: some,
    curve: (d, p, ctx, o) => { const splines = C.takeSelected(d); if (!splines.length) return false; apart(ctx, o, { ...structuredClone({ ...d, splines: [] }), splines }); return true; },
    patch: (d, p, ctx, o) => { const cut = P.cutPatches(d, false); if (!cut.ok) return 'block'; apart(ctx, o, P.storePatches(structuredClone({ ...d, more: undefined, points: [] }), cut.out)); return true; } });
  /** A new object beside this one, with the data that was taken off it. Editing goes on in the first one. */
  const apart = (ctx, o, data) => { const { id, name, share, data: _, ...rest } = o; const kept = [...ctx.doc.selected]; data.activePoint = null; for (const s of data.splines ?? []) delete s.sel; const made = addObject(ctx.doc, { ...structuredClone(rest), name, data }); ctx.doc.selected = [...new Set([...kept, o.id])]; ctx.doc.activeId = o.id; return made; };
  edit({ id: 'curve.spin', en: 'Spin', ko: '회전체 만들기', icon: 'spin', poll: some, props: [vec('center', 'Center', '중심', null), vec('axis', 'Axis', '축', [0, 0, 1])].map((p) => (p.def ? p : { ...p, def: undefined, hidden: true })),
    patch: (d, p, ctx, o) => { const inv = worldMatrix(ctx.doc, o).clone().invert(); const center = new Vector3(...(p.center ?? ctx.doc.cursor)).applyMatrix4(inv).toArray(); const axis = new Vector3(...p.axis).applyMatrix3(new Matrix3().setFromMatrix4(inv)).toArray(); return P.spinPatches(d, center, axis); } });
  const placeIn = (ctx, o, at) => new Vector3(...(at ?? ctx.doc.cursor)).applyMatrix4(worldMatrix(ctx.doc, o).clone().invert()).toArray();
  edit({ id: 'curve.vertex_add', en: 'Add Vertex', ko: '점 추가', icon: 'add', props: [{ ...vec('location', 'Location', '위치'), def: undefined, hidden: true }],
    curve: (d, p, ctx, o) => { const at = placeIn(ctx, o, p.location); if (d.dimensions === '2D') at[2] = 0; C.addPoint(d, at); for (const [k, s] of d.splines.entries()) { const i = (s.sel ?? []).findIndex(Boolean); if (i >= 0) d.activePoint = { spline: k, point: i }; } }, patch: (d, p, ctx, o) => P.addPatchPoint(d, placeIn(ctx, o, p.location)) });

  // ─────────────── what points and splines are like
  const direction = choice('direction', 'Direction', '방향', 'CYCLIC_U', ['CYCLIC_U', 'CYCLIC_V']);
  edit({ id: 'curve.cyclic_toggle', en: 'Toggle Cyclic', ko: '닫힘 전환', icon: 'cyclic', key: 'Alt+C', poll: some, props: [direction], curve: (d) => C.setCyclic(d), patch: (d, p) => P.setPatchCyclic(d, p.direction.at(-1)) });
  edit({ id: 'curve.handle_type_set', en: 'Set Handle Type', ko: '핸들 종류', icon: 'handle', key: 'V', poll: some, props: [choice('type', 'Type', '종류', 'AUTOMATIC', ['AUTOMATIC', 'VECTOR', 'ALIGNED', 'FREE_ALIGN', 'TOGGLE_FREE_ALIGN'])], curve: (d, p) => C.setHandleType(d, p.type) });
  edit({ id: 'curve.spline_type_set', en: 'Set Spline Type', ko: '스플라인 종류', icon: 'curve', poll: some, props: [choice('type', 'Type', '종류', 'POLY', ['POLY', 'BEZIER', 'NURBS']), { ...bool('use_handles', 'Handles', '핸들도 점으로'), when: (v) => v.type !== 'BEZIER' }], curve: (d, p) => C.setSplineType(d, p.type, p.use_handles) ?? true });
  edit({ id: 'curve.switch_direction', en: 'Switch Direction', ko: '방향 뒤집기', icon: 'switch-direction', poll: some, curve: (d) => C.switchDirection(d), patch: (d) => P.switchPatches(d) });
  edit({ id: 'curve.normals_make_consistent', en: 'Recalculate Handles', ko: '핸들 다시 계산', icon: 'recalc-normals', key: 'Shift+N', poll: some, props: [bool('calc_length', 'Length', '길이도 계산')], curve: (d, p) => C.straightenHandles(d, p.calc_length) });
  const valueOp = (id, en, ko, icon, key, prop, from, patch = true) => edit({ id, en, ko, icon, poll: some, props: [prop], curve: (d, p) => C.setPointValue(d, key, from(p)), ...(patch ? { patch: (d, p) => P.setPatchValue(d, key, from(p)) } : {}) });
  valueOp('curve.radius_set', 'Set Curve Radius', '반지름 지정', 'radius', 'r', num('radius', 'Radius', '반지름', 1, 0, 1000, 0.1), (p) => p.radius);
  valueOp('curve.spline_weight_set', 'Set Goal Weight', '목표 웨이트 지정', 'weight', 'g', num('weight', 'Weight', '웨이트', 1, 0, 1, 0.05), (p) => p.weight);
  edit({ id: 'curve.tilt_clear', en: 'Clear Tilt', ko: '기울임 지우기', icon: 'tilt', key: 'Alt+T', poll: some, curve: (d) => C.setPointValue(d, 't', 0) });
  edit({ id: 'curve.smooth', en: 'Smooth', ko: '매끄럽게', icon: 'smooth', poll: some, curve: (d) => C.smooth(d), patch: (d) => P.smoothPatches(d) });
  edit({ id: 'curve.smooth_weight', en: 'Smooth Curve Weight', ko: '웨이트 매끄럽게', icon: 'smooth-weight', poll: some, curve: (d) => C.smoothValue(d, 'g'), patch: (d) => P.smoothPatchValue(d, 'g') });
  edit({ id: 'curve.smooth_radius', en: 'Smooth Curve Radius', ko: '반지름 매끄럽게', icon: 'smooth-radius', poll: some, curve: (d) => C.smoothValue(d, 'r'), patch: (d) => P.smoothPatchValue(d, 'r') });
  edit({ id: 'curve.smooth_tilt', en: 'Smooth Curve Tilt', ko: '기울임 매끄럽게', icon: 'smooth-tilt', poll: some, curve: (d) => C.smoothValue(d, 't') });
  edit({ id: 'curve.shade_smooth', en: 'Shade Smooth', ko: '부드러운 셰이딩', icon: 'shade-smooth', poll: some, curve: (d) => C.setSmooth(d, true) });
  edit({ id: 'curve.shade_flat', en: 'Shade Flat', ko: '평면 셰이딩', icon: 'shade-flat', poll: some, curve: (d) => C.setSmooth(d, false) });
  register({ id: 'curve.match_texture_space', en: 'Match Texture Space', ko: '텍스처 공간 맞추기', icon: 'texture', category: 'curve', poll: (ctx) => ['CURVE', 'SURFACE', 'TEXT'].includes(activeObject(ctx.doc)?.type),
    exec: (ctx) => { const o = activeObject(ctx.doc); const mesh = evaluatedMesh(ctx.doc, o); if (!mesh?.verts.length) return 'CANCELLED'; const { min, max } = boundingBox(mesh.verts); o.data.texspace = { location: min.map((x, k) => (x + max[k]) / 2), size: min.map((x, k) => { const s = (max[k] - x) / 2; return s < 1e-5 ? 1 : s; }) }; return undefined; } });

  // ─────────────── drawing
  edit({ id: 'curve.draw', en: 'Draw Curve', ko: '커브 그리기', icon: 'curve-draw', props: [num('error_threshold', 'Error', '허용 오차', 0, 0, 10, 0.01), choice('fit_method', 'Fit Method', '맞추는 방법', 'REFIT', ['REFIT', 'SPLIT']), deg('corner_angle', 'Corner Angle', '모서리 각도', 70, 0, 180), bool('use_cyclic', 'Cyclic', '닫힘', true), choice('kind', 'Type', '종류', 'BEZIER', ['BEZIER', 'POLY']), num('radius_min', 'Radius Min', '최소 반지름', 0, 0, 100), num('radius_max', 'Radius Max', '최대 반지름', 1, 0, 100), any('stroke', []), { ...bool('wait_for_input', 'Wait for Input', '입력 대기', true), hidden: true }],
    curve: (d, p, ctx, o) => {
      const inv = worldMatrix(ctx.doc, o).clone().invert(); const scale = inv.getMaxScaleOnAxis(); const row = (p.stroke ?? []).map((s) => ({ co: new Vector3(...(s.location ?? s.co ?? s)).applyMatrix4(inv).toArray(), pressure: s.pressure ?? 1 })); if (row.length < 1) return false;
      if (d.dimensions === '2D') row.forEach((r) => { r.co[2] = 0; }); const size = row.reduce((m, r, i) => (i ? m + Math.hypot(...r.co.map((x, k) => x - row[i - 1].co[k])) : 0), 0);
      // A stroke that comes back to where it began closes.
      const gap = Math.hypot(...row[0].co.map((x, k) => x - row.at(-1).co[k])); const cyclic = p.use_cyclic && row.length > 4 && gap < size * 0.05;
      const s = C.drawSpline(d, row, { kind: p.kind, error: p.error_threshold > 0 ? p.error_threshold * scale : Math.max(size * 0.004, 1e-6), corner: (p.corner_angle * Math.PI) / 180, cyclic, refit: p.fit_method === 'REFIT', radius: [p.radius_min, p.radius_max] }); if (!s) return false; d.activePoint = { spline: d.splines.length - 1, point: s.points.length - 1 }; return true;
    } });
  const FLAGS = [['extend', 'Extend', '추가 선택'], ['deselect', 'Deselect', '선택 해제'], ['toggle', 'Toggle Selection', '선택 전환'], ['deselect_all', 'Deselect On Nothing', '빈 곳에서 해제'], ['extrude_point', 'Extrude Point', '점 이어 그리기'], ['delete_point', 'Delete Point', '점 삭제'], ['insert_point', 'Insert Point', '점 넣기'], ['move_segment', 'Move Segment', '선분 옮기기'], ['select_point', 'Select Point', '점 선택'], ['move_point', 'Move Point', '점 옮기기'], ['close_spline', 'Close Spline', '스플라인 닫기', true], ['toggle_vector', 'Toggle Vector', '벡터 전환'], ['cycle_handle_type', 'Cycle Handle Type', '핸들 종류 돌려 가기']];
  edit({ id: 'curve.pen', en: 'Curve Pen', ko: '커브 펜', icon: 'curve-pen', props: [...FLAGS.map(([n, en, ko, def]) => bool(n, en, ko, def ?? false)), { ...choice('extrude_handle', 'Extrude Handle Type', '새 점의 핸들', 'VECTOR', ['AUTO', 'VECTOR']), when: (v) => v.extrude_point }, { ...choice('close_spline_method', 'Close Spline Method', '닫는 방법', 'OFF', ['OFF', 'ON_PRESS', 'ON_CLICK']), when: (v) => v.close_spline }, any('location', null), any('offset', null), num('reach', 'Reach', '잡는 거리', 0.1, 0, 100)].map((x) => (x.name === 'reach' ? { ...x, hidden: true } : x)),
    curve: (d, p, ctx, o) => penAt(d, p, placeIn(ctx, o, p.location), p.offset ? localWay(p.offset, o, ctx) : null) });

  // ─────────────── new surfaces
  const PLACE = [num('radius', 'Radius', '반지름', 1, 0, 1000), bool('enter_editmode', 'Enter Edit Mode', '편집 모드로 들어가기'), choice('align', 'Align', '정렬', 'WORLD', ['WORLD', 'VIEW', 'CURSOR']), ...['location', 'rotation', 'scale'].map((n) => ({ ...any(n, undefined), ...(n === 'rotation' ? { radians: true } : {}) }))];
  for (const [id, kind, en, ko] of [['curve', 'CURVE', 'NURBS Curve', 'NURBS 커브'], ['circle', 'CIRCLE', 'NURBS Circle', 'NURBS 원'], ['surface', 'SURFACE', 'NURBS Surface', 'NURBS 서피스'], ['cylinder', 'CYLINDER', 'NURBS Cylinder', 'NURBS 원기둥'], ['sphere', 'SPHERE', 'NURBS Sphere', 'NURBS 구'], ['torus', 'TORUS', 'NURBS Torus', 'NURBS 토러스']]) {
    register({ id: `surface.primitive_nurbs_surface_${id}_add`, en: `Surface: ${en}`, ko: `서피스: ${ko}`, icon: `surface-${id}`, category: 'add', props: PLACE, poll: (ctx) => ctx.doc.mode === 'OBJECT' || editing(ctx, ['SURFACE']),
      exec: (ctx, p) => {
        const patch = P.patchPrimitive(kind, p.radius); const at = p.location ?? [...ctx.doc.cursor]; const turn = p.rotation ?? (p.align === 'CURSOR' ? ctx.doc.cursorRotation ?? [0, 0, 0] : p.align === 'VIEW' ? ctx.viewRotation?.() ?? [0, 0, 0] : [0, 0, 0]);
        if (ctx.doc.mode === 'EDIT') {
          const o = activeObject(ctx.doc); const m = worldMatrix(ctx.doc, o).clone().invert().multiply(new Matrix4().compose(new Vector3(...at), rotationQuat(turn, 'XYZ'), new Vector3(...(p.scale ?? [1, 1, 1])))); const v = new Vector3();
          P.selectPatches(o.data, 'DESELECT'); patch.points = patch.points.map((c) => [...v.set(c[0], c[1], c[2]).applyMatrix4(m).toArray(), c[3]]); patch.sel = patch.points.map(() => 1); P.storePatches(o.data, [...P.patchesOf(o.data), patch]); return;
        }
        const o = addObject(ctx.doc, { type: 'SURFACE', name: `Surf${kind === 'SURFACE' ? 'Patch' : kind[0] + kind.slice(1).toLowerCase()}`, data: patch, location: at, rotation: turn, ...(p.scale?.some(Boolean) ? { scale: p.scale } : {}) }); selectOnly(ctx.doc, o); if (p.enter_editmode) ctx.doc.mode = 'EDIT';
      } });
  }
}

/** One press of the pen at a place in the curve's own space. Whatever its settings allow happens to what is nearest. */
export function penAt(d, p, at, by = null) {
  const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); let near = null;
  d.splines.forEach((s, spline) => C.readPoints(s).forEach((q, point) => { if (q.hide) return; const g = gap(q.co, at); if (g <= p.reach && (!near || g < near.g)) near = { g, spline, point }; }));
  const only = (spline, point, value = null) => { if (!p.extend && !p.toggle) C.selectAll(d.splines, 'DESELECT'); const s = d.splines[spline]; const full = C.isBezier(s) ? 7 : 1; const list = s.points.map((_, i) => s.sel?.[i] ?? 0); list[point] = value ?? (p.deselect || (p.toggle && list[point]) ? 0 : full); s.sel = list; d.activePoint = { spline, point }; };
  const held = near && d.splines[near.spline];
  if (near && p.delete_point) { const pts = C.readPoints(held); pts.splice(near.point, 1); if (pts.length) C.writePoints(held, C.isBezier(held) ? C.settle(pts, held.cyclic) : pts); else d.splines.splice(near.spline, 1); d.activePoint = null; return true; }
  if (near && p.close_spline && p.close_spline_method !== 'OFF' && !held.cyclic && held.points.length > 2 && (near.point === 0 || near.point === held.points.length - 1)) { const other = near.point ? 0 : held.points.length - 1; if (held.sel?.[other]) { held.cyclic = true; C.settleSpline(held); only(near.spline, near.point, C.isBezier(held) ? 7 : 1); return true; } }
  if (near && (p.toggle_vector || p.cycle_handle_type) && C.isBezier(held)) { const pts = C.readPoints(held); const q = pts[near.point]; const order = ['AUTO', 'VECTOR', 'ALIGNED', 'FREE']; const next = p.toggle_vector ? (q.ht[0] === 'VECTOR' ? 'AUTO' : 'VECTOR') : order[(order.indexOf(q.ht[0]) + 1) % 4]; q.ht = [next, next]; C.writePoints(held, C.settle(pts, held.cyclic)); only(near.spline, near.point); return true; }
  if (near && (p.move_point || p.select_point || p.extend || p.deselect || p.toggle)) { only(near.spline, near.point); if (p.move_point && by) { const pts = C.readPoints(held); C.moveRecord(pts[near.point], by); C.writePoints(held, C.settle(pts, held.cyclic)); } return true; }
  let seg = null; if (p.insert_point || p.move_segment) d.splines.forEach((s, spline) => { if (s.points.length < 2) return; const hit = C.nearestOnSpline(s, (c) => gap(c, at)); if (hit.d <= p.reach && (!seg || hit.d < seg.d)) seg = { ...hit, spline }; });
  if (seg && p.insert_point) { for (const s of d.splines) delete s.sel; const point = C.insertPoint(d.splines[seg.spline], seg.i, seg.t); d.activePoint = { spline: seg.spline, point }; return true; }
  if (seg && p.move_segment && by) { pullSegment(d.splines[seg.spline], seg.i, seg.t, by); return true; }
  if (!near && p.extrude_point) {
    const was = d.splines.some((s) => s.sel?.some(Boolean)); const s = C.addPoint(d, at, { kind: was ? null : 'BEZIER' });
    const k = d.splines.indexOf(s); const i = s.sel.findIndex(Boolean); if (C.isBezier(s)) { const pts = C.readPoints(s); pts[i].ht = by ? ['ALIGNED', 'ALIGNED'] : [p.extrude_handle, p.extrude_handle]; if (by) pts[i].h = [at.map((x, c) => x - by[c]), at.map((x, c) => x + by[c])]; C.writePoints(s, C.settle(pts, s.cyclic)); } d.activePoint = { spline: k, point: i }; return true;
  }
  if (!near && p.deselect_all) { C.selectAll(d.splines, 'DESELECT'); return true; }
  return false;
}
/** Bends a stretch so that its place at `t` goes by `by`: both inner handles share the pull. */
export function pullSegment(s, i, t, by) {
  const pts = C.readPoints(s); const a = pts[i]; const b = pts[(i + 1) % pts.length]; if (!a.h) { C.moveRecord(a, by); C.moveRecord(b, by); C.writePoints(s, pts); return; }
  t = Math.min(0.9, Math.max(0.1, t)); const [w1, w2] = [3 * (1 - t) * (1 - t) * t, 3 * (1 - t) * t * t]; const k = 1 / (w1 * (1 - t) + w2 * t);
  const loose = (p, side) => { p.ht = p.ht.map((h) => (h === 'AUTO' ? 'ALIGNED' : h)); if (p.ht[side] === 'VECTOR') p.ht[side] = 'FREE'; }; loose(a, 1); loose(b, 0);
  a.h[1] = a.h[1].map((x, c) => x + by[c] * k * (1 - t)); b.h[0] = b.h[0].map((x, c) => x + by[c] * k * t); C.alignHandles(a, 1); C.alignHandles(b, 0); C.writePoints(s, pts);
}
