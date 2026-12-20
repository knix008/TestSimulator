// The operators of the UV editor. What they do is in uvsel.js (selecting), uvedit.js, uvpack.js and uvlayout.js.
import { Matrix4, Vector3 } from 'three';
import { GEOMETRY_TYPES, activeObject, evaluatedMesh, getObject, worldMatrix } from './doc.js';
import { selectAll, selectedFaces, v3 } from './mesh.js';
import { switchMode } from './meshsel.js';
import { seeded } from './brushengine.js';
import { viewInObject } from './meshformops.js';
import * as edit from './uvedit.js';
import { layoutFiles } from './uvlayout.js';
import { addUVMap } from './uvmaps.js';
import { lightmap, packSelected } from './uvpack.js';
import * as sel from './uvsel.js';
import { imageAspect, unwrapAfterSeams } from './uvunwrapops.js';
import { liveUnwrap } from './uvunwrap.js';

const RAD = Math.PI / 180;
const vec2 = (name, en, ko, def, more = {}) => ({ name, en, ko, type: 'vec2', def, step: 0.1, ...more });

/** The picture behind the UVs: its size in pixels, and how much wider than high it is. Without one, 256 and even. */
const pictureOf = (ctx) => { const size = ctx.uvImage?.()?.size ?? [256, 256]; return { size, aspect: size[0] / size[1] || 1 }; };

export function registerUVOps(register, T) {
  const { num, int, bool, choice, deg, hidden } = T;
  const meshOf = (ctx) => activeObject(ctx.doc)?.data;
  const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH';
  const mapped = (ctx) => inEdit(ctx) && Boolean(meshOf(ctx).uvs);
  const ended = (r) => (r === false || r === 0 || r === null || r === 'CANCELLED' ? 'CANCELLED' : undefined);
  const op = (id, en, ko, props, fn, extra = {}) => register({ id: `uv.${id}`, en, ko, props, category: 'uv', icon: 'ed-uv', poll: mapped, ...extra, exec: (ctx, p) => ended(fn(ctx.doc, meshOf(ctx), p, ctx, activeObject(ctx.doc))) });
  // What the pointer does is no step of its own; what has settings to change afterwards is.
  const BY_POINTER = new Set(['select', 'select_all', 'select_box', 'select_circle', 'select_lasso', 'select_loop', 'select_edge_ring', 'select_linked_pick', 'shortest_path_pick']);
  const pick = (id, en, ko, props, fn, extra = {}) => op(id, en, ko, props, fn, { undo: !BY_POINTER.has(id) && props.some((x) => !x.hidden), icon: 'tool-select', ...extra });
  const problem = (ctx, en, ko) => { ctx.problem = { code: 'uv', en, ko }; return false; };
  const none = (ctx) => problem(ctx, 'No UVs are selected', '선택한 UV 가 없습니다');
  const EXTEND = bool('extend', 'Extend', '추가로 선택');
  const DESELECT = bool('deselect', 'Deselect', '선택 해제');
  const AT = hidden('location', [0, 0]);
  const LIMIT = hidden('limit', Infinity, 'number');
  const how = (p) => (p.deselect ? 'sub' : p.toggle ? 'toggle' : p.extend ? 'add' : 'set');
  const areaHow = { SET: 'set', ADD: 'add', SUB: 'sub' };
  const AREA_MODE = { ...choice('mode', 'Mode', '방식', 'SET', ['SET', 'ADD', 'SUB']) };

  // ─────────────── selecting
  pick('select', 'Select', '선택', [EXTEND, DESELECT, bool('toggle', 'Toggle', '선택 전환'), bool('deselect_all', 'Deselect On Nothing', '빈 곳을 누르면 선택 해제'), { ...bool('select_passthrough', 'Only Select Unselected', '선택된 것은 그대로'), hidden: true }, AT, LIMIT], (doc, m, p) => sel.pickUV(doc, m, p.location, { how: how(p), limit: p.limit ?? Infinity, emptyClears: p.deselect_all, pass: p.select_passthrough }));
  pick('select_all', '(De)select All', '모두 선택/해제', [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], (doc, m, p) => sel.selectAllUVs(doc, m, p.action), { key: 'A', icon: 'select-all' });
  pick('select_box', 'Box Select', '상자 선택', [bool('pinned', 'Pinned', '고정된 것만'), AREA_MODE, hidden('xmin', 0, 'int'), hidden('xmax', 0, 'int'), hidden('ymin', 0, 'int'), hidden('ymax', 0, 'int'), hidden('wait_for_input', true, 'bool'), hidden('rect', null)], (doc, m, p, ctx) => {
    const spot = ctx.uvRegion?.() ?? ((x, y) => [x, y]);
    const [a, b] = p.rect ? [[p.rect[0], p.rect[1]], [p.rect[2], p.rect[3]]] : [spot(p.xmin, p.ymin), spot(p.xmax, p.ymax)];
    const [x0, x1, y0, y1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
    return sel.areaUV(doc, m, ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1, { how: areaHow[p.mode], pinned: p.pinned, crosses: sel.crossesBox(x0, y0, x1, y1) });
  }, { key: 'B' });
  pick('select_circle', 'Circle Select', '원 선택', [AREA_MODE, hidden('x', 0, 'int'), hidden('y', 0, 'int'), hidden('radius', 25, 'int'), hidden('wait_for_input', true, 'bool'), hidden('center', null), hidden('size', 0, 'number')], (doc, m, p, ctx) => {
    const spot = ctx.uvRegion?.() ?? ((x, y) => [x, y]);
    const c = p.center ?? spot(p.x, p.y);
    const edge = p.center ? null : spot(p.x + p.radius, p.y);
    const r = p.center ? p.size : Math.hypot(edge[0] - c[0], edge[1] - c[1]);
    return sel.areaUV(doc, m, ([x, y]) => Math.hypot(x - c[0], y - c[1]) <= r, { how: areaHow[p.mode], crosses: sel.crossesCircle(c, r) });
  }, { key: 'C' });
  pick('select_lasso', 'Lasso Select UV', '올가미 선택', [AREA_MODE, hidden('path', []), hidden('use_smooth_stroke', false, 'bool'), hidden('smooth_stroke_factor', 0.75, 'number'), hidden('smooth_stroke_radius', 35, 'int'), hidden('line', null)], (doc, m, p, ctx) => {
    const spot = ctx.uvRegion?.() ?? ((x, y) => [x, y]);
    const ring = p.line ?? (p.path ?? []).map((q) => spot(...(q.loc ?? q)));
    if (ring.length < 3) return false;
    return sel.areaUV(doc, m, (uv) => sel.insideUV(ring, uv), { how: areaHow[p.mode], crosses: (a, b) => [0.25, 0.5, 0.75].some((t) => sel.insideUV(ring, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])) });
  });
  pick('select_loop', 'Loop Select', '루프 선택', [EXTEND, AT, LIMIT], (doc, m, p) => sel.loopUVs(doc, m, p.location, { extend: p.extend, limit: p.limit ?? Infinity }), { key: 'Alt+Click' });
  pick('select_edge_ring', 'Edge Ring Select', '엣지 링 선택', [EXTEND, AT, LIMIT], (doc, m, p) => sel.loopUVs(doc, m, p.location, { ring: true, extend: p.extend, limit: p.limit ?? Infinity }), { key: 'Ctrl+Alt+Click' });
  pick('select_linked', 'Select Linked', '연결된 것 선택', [], (doc, m) => sel.linkedUVs(doc, m), { key: 'Ctrl+L', icon: 'select-linked' });
  pick('select_linked_pick', 'Select Linked Pick', '가리킨 것과 연결된 것 선택', [EXTEND, DESELECT, AT], (doc, m, p) => sel.linkedUVs(doc, m, { at: p.location, how: how(p) }), { key: 'L', icon: 'select-linked' });
  pick('select_more', 'Select More', '더 선택', [], (doc, m) => sel.growUVs(doc, m), { key: 'Ctrl+Num+', icon: 'select-more' });
  pick('select_less', 'Select Less', '덜 선택', [], (doc, m) => sel.growUVs(doc, m, true), { key: 'Ctrl+Num-', icon: 'select-less' });
  pick('select_pinned', 'Select Pinned', '고정된 것 선택', [], (doc, m) => sel.selectPinned(doc, m), { key: 'Shift+P' });
  pick('select_overlap', 'Select Overlap', '겹친 것 선택', [EXTEND], (doc, m, p) => sel.selectOverlap(doc, m, p.extend));
  pick('select_similar', 'Select Similar', '비슷한 것 선택', [{ ...choice('type', 'Type', '종류', 'PIN', ['PIN', 'LENGTH', 'LENGTH_3D', 'AREA', 'AREA_3D', 'MATERIAL', 'OBJECT', 'SIDES', 'WINDING', 'FACE']), optionsOf: (ctx) => sel.UV_SIMILAR[sel.uvModeOf(ctx.doc, meshOf(ctx))] }, choice('compare', 'Compare', '비교', 'EQUAL', ['EQUAL', 'GREATER', 'LESS']), num('threshold', 'Threshold', '허용 오차', 0, 0, 1, 0.01)], (doc, m, p, ctx, obj) => sel.similarUVs(doc, m, { ...p, scale: obj.scale }) || none(ctx), { key: 'Shift+G' });
  pick('select_split', 'Select Split', '선택 나누기', [], (doc, m, p, ctx) => (doc.uvSync ? problem(ctx, 'Cannot split selection when sync selection is enabled', '선택 동기화 중에는 선택을 나눌 수 없습니다') : sel.splitSelection(doc, m)), { key: 'Y', icon: 'mesh-split' });
  const STEPS = [bool('use_face_step', 'Face Stepping', '면 건너기'), bool('use_topology_distance', 'Topology Distance', '개수로 거리 재기'), bool('use_fill', 'Fill Region', '사이 모두 선택'), int('skip', 'Deselected', '건너뛸 개수', 0, 0), int('nth', 'Selected', '남길 개수', 1, 1), int('offset', 'Offset', '밀기', 0)];
  const stepOpts = (p) => ({ faceStep: p.use_face_step, topology: p.use_topology_distance, fill: p.use_fill, skip: p.skip, nth: p.nth, offset: p.offset });
  pick('shortest_path_select', 'Select Shortest Path', '최단 경로 선택', STEPS, (doc, m, p, ctx) => { const r = sel.pathUVs(doc, m, stepOpts(p)); return r === null ? problem(ctx, 'Path selection requires two matching elements to be selected', '경로를 찾으려면 같은 종류의 요소 두 개를 선택해야 합니다') : r; });
  pick('shortest_path_pick', 'Pick Shortest Path', '최단 경로 고르기', [...STEPS, hidden('object_index', -1, 'int'), hidden('index', -1, 'int'), hidden('location', null), hidden('from', null)], (doc, m, p) => {
    // The number counts corners over all faces.
    let at = p.location;
    if (!at && p.index >= 0) { let n = p.index; for (const [f, face] of m.faces.entries()) { if (n < face.length) { at = m.uvs[f]?.[n]; break; } n -= face.length; } }
    return at ? sel.pathUVs(doc, m, { at, from: p.from, ...stepOpts(p) }) : false;
  }, { key: 'Ctrl+Click' });
  register({ id: 'uv.select_mode', en: 'UV Select Mode', ko: 'UV 선택 모드', category: 'uv', icon: 'tool-select', undo: false, props: [choice('type', 'Type', '종류', 'VERTEX', sel.UV_MODES)], poll: inEdit,
    exec: (ctx, p) => { const m = meshOf(ctx); const kind = sel.setUVMode(ctx.doc, m, p.type); if (kind) switchMode(m, kind); } });

  // ─────────────── showing
  op('hide', 'Hide Selected', '선택한 것 숨기기', [bool('unselected', 'Unselected', '선택하지 않은 것')], (doc, m, p, ctx) => {
    if (doc.uvSync) return T.run(ctx, 'mesh.hide', { unselected: p.unselected });
    return sel.hideUVs(doc, m, p.unselected);
  }, { key: 'H', icon: 'hide' });
  op('reveal', 'Reveal Hidden', '숨긴 것 보이기', [bool('select', 'Select', '선택', true)], (doc, m, p, ctx) => {
    if (doc.uvSync) return T.run(ctx, 'mesh.reveal', { select: p.select });
    const hidden = new Set(m.hideF ?? []);
    const shown = new Set(selectedFaces(m));
    const back = m.faces.flatMap((_, f) => (hidden.has(f) || shown.has(f) ? [] : [f]));
    if (!back.length) return false;
    if (p.select) { m.uvSel ??= {}; m.uvSelE ??= {}; } else if (m.uvSel) for (const f of back) m.faces[f].forEach((_, i) => { delete m.uvSel[`${f}:${i}`]; delete m.uvSelE?.[`${f}:${i}`]; });
    if (p.select) for (const f of back) m.faces[f].forEach((_, i) => { m.uvSel[`${f}:${i}`] = true; m.uvSelE[`${f}:${i}`] = true; });
    selectAll(m);
    return true;
  }, { key: 'Alt+H', icon: 'show' });

  // ─────────────── moving, turning, sizing
  op('transform', 'Transform UVs', 'UV 변형', [vec2('move', 'Move', '이동', [0, 0], { step: 0.01 }), num('angle', 'Angle', '각도', 0, -36000, 36000, 5), vec2('scale', 'Scale', '크기', [1, 1], { step: 0.05 }), choice('pivot', 'Pivot', '중심점', 'CENTER', edit.UV_PIVOTS)],
    (doc, m, p, ctx, obj) => {
      const moved = edit.transformUVs(doc, m, { ...p, aspect: pictureOf(ctx).aspect });
      if (moved && doc.uvLiveUnwrap && sel.selectedCorners(doc, m).some(([f, i]) => m.uvPins?.[`${f}:${i}`])) liveUnwrap(doc, m, { aspect: imageAspect(ctx, obj), settings: ctx.lastUnwrap?.settings });
      return moved || none(ctx);
    }, { icon: 'tool-transform', poll: (ctx) => activeObject(ctx.doc)?.type === 'MESH' && Boolean(meshOf(ctx).uvs) });
  register({ id: 'uv.editor_settings', en: 'UV Editor Settings', ko: 'UV 에디터 설정', category: 'uv', icon: 'settings', undo: false, poll: () => true,
    props: [bool('sync', 'Sync Selection', '선택 동기화'), choice('sticky', 'Sticky Selection', '붙어 있는 것 함께 선택', 'SHARED_LOCATION', sel.STICKY), choice('pivot', 'Pivot', '중심점', 'CENTER', edit.UV_PIVOTS), bool('live', 'Live Unwrap', '실시간 펼치기'), bool('live_seams', 'Unwrap When Seams Change', '씸이 바뀌면 바로 펼치기')].map((p) => ({ ...p, def: null, hidden: true })),
    exec: ({ doc }, p) => { if (p.sync != null) doc.uvSync = p.sync; if (p.sticky) doc.uvSticky = p.sticky; if (p.pivot) doc.uvPivot = p.pivot; if (p.live != null) doc.uvLiveUnwrap = p.live; if (p.live_seams != null) doc.liveUnwrap = p.live_seams; } });

  // ─────────────── the 2D cursor
  const cursorOp = (id, en, ko, props, fn, extra) => register({ id: `uv.${id}`, en, ko, props, category: 'uv', icon: 'cursor', undo: false, poll: () => true, ...extra, exec: (ctx, p) => ended(fn(ctx.doc, meshOf(ctx), p, ctx)) });
  cursorOp('cursor_set', 'Set 2D Cursor', '2D 커서 놓기', [vec2('location', 'Location', '위치', [0, 0])], (doc, m, p) => { doc.uvCursor = [...p.location]; return true; }, { key: 'Shift+RightClick' });
  cursorOp('snap_cursor', 'Snap Cursor', '커서 맞추기', [choice('target', 'Target', '대상', 'PIXELS', ['PIXELS', 'SELECTED', 'ORIGIN'])], (doc, m, p, ctx) => {
    const now = doc.uvCursor ?? [0, 0];
    const { size } = pictureOf(ctx);
    const to = p.target === 'ORIGIN' ? [0, 0] : p.target === 'PIXELS' ? now.map((x, k) => Math.round(x * size[k]) / size[k]) : mapped(ctx) ? edit.selectionCenter(doc, m, doc.uvPivot === 'MEDIAN' ? 'MEDIAN' : 'CENTER') : null;
    if (!to) return none(ctx);
    doc.uvCursor = to;
    return true;
  });
  op('snap_selected', 'Snap Selection', '선택한 것 맞추기', [choice('target', 'Target', '대상', 'PIXELS', ['PIXELS', 'CURSOR', 'CURSOR_OFFSET', 'ADJACENT_UNSELECTED'])], (doc, m, p, ctx) => edit.snapCorners(doc, m, p.target, { size: pictureOf(ctx).size, cursor: doc.uvCursor ?? [0, 0], pivot: doc.uvPivot === 'MEDIAN' ? 'MEDIAN' : 'CENTER' }) || none(ctx), { icon: 'snap' });

  // ─────────────── islands
  op('align_rotation', 'Align Rotation', '기울기 바로잡기', [choice('method', 'Method', '방식', 'AUTO', ['AUTO', 'EDGE', 'GEOMETRY']), { ...choice('axis', 'Axis', '축', 'X', ['X', 'Y', 'Z']), when: (v) => v.method === 'GEOMETRY' }, bool('correct_aspect', 'Correct Aspect', '비율 보정')], (doc, m, p, ctx) => edit.alignRotation(doc, m, { method: p.method, axis: p.axis, aspect: p.correct_aspect ? pictureOf(ctx).aspect : 1 }) || none(ctx), { icon: 'rotate' });
  op('average_islands_scale', 'Average Islands Scale', '아일랜드 크기 고르게', [bool('scale_uv', 'Non-Uniform', '가로 세로 따로'), bool('shear', 'Shear', '기울임 펴기')], (doc, m, p, ctx, obj) => edit.averageScale(doc, m, { scaleUV: p.scale_uv, shear: p.shear, scale: obj.scale }) || none(ctx), { key: 'Ctrl+A', icon: 'scale' });
  op('randomize_uv_transform', 'Randomize', '무작위로 흩기', [int('random_seed', 'Random Seed', '시드', 0, 0, 10000), bool('use_loc', 'Randomize Location', '위치 무작위', true), vec2('loc', 'Location', '위치', [0, 0], { min: -100, max: 100 }), bool('use_rot', 'Randomize Rotation', '회전 무작위', true), deg('rot', 'Rotation', '회전', 0, -360, 360, 5), bool('use_scale', 'Randomize Scale', '크기 무작위', true), bool('scale_even', 'Scale Even', '같은 비율'), vec2('scale', 'Scale', '크기', [1, 1], { min: -100, max: 100 })], (doc, m, p, ctx) => edit.scatterIslands(doc, m, { loc: p.loc, rot: p.rot * RAD, scale: p.scale, even: p.scale_even, useLoc: p.use_loc, useRot: p.use_rot, useScale: p.use_scale }, seeded(p.random_seed + 1), pictureOf(ctx).aspect) || none(ctx), { icon: 'random' });
  op('pack_islands', 'Pack Islands', '아일랜드 채워 넣기', [choice('udim_source', 'Pack to', '넣을 곳', 'CLOSEST_UDIM', ['CLOSEST_UDIM', 'ACTIVE_UDIM', 'ORIGINAL_AABB']), bool('rotate', 'Rotate', '돌리기', true), { ...choice('rotate_method', 'Rotation Method', '돌리는 방식', 'ANY', ['ANY', 'CARDINAL', 'AXIS_ALIGNED', 'AXIS_ALIGNED_X', 'AXIS_ALIGNED_Y']), when: (v) => v.rotate }, bool('scale', 'Scale', '크기 맞추기', true), bool('merge_overlap', 'Merge Overlapping', '겹친 것 함께'), choice('margin_method', 'Margin Method', '간격 방식', 'SCALED', ['SCALED', 'ADD', 'FRACTION']), num('margin', 'Margin', '간격', 0.001, 0, 1, 0.001), bool('pin', 'Lock Pinned Islands', '고정된 아일랜드 잠그기'), { ...choice('pin_method', 'Pin Method', '잠그는 방식', 'LOCKED', ['SCALE', 'ROTATION', 'ROTATION_SCALE', 'LOCKED']), when: (v) => v.pin }, choice('shape_method', 'Shape Method', '모양 방식', 'CONCAVE', ['CONCAVE', 'CONVEX', 'AABB'])], (doc, m, p, ctx) => packSelected(doc, m, { udim: p.udim_source, rotate: p.rotate, rotateMethod: p.rotate_method, scale: p.scale, merge: p.merge_overlap, marginMethod: p.margin_method, margin: p.margin, pin: p.pin, pinMethod: p.pin_method, shape: p.shape_method, tile: (doc.uvCursor ?? [0, 0]).map((x) => Math.max(0, Math.floor(x))), aspect: pictureOf(ctx).aspect }) || none(ctx), { key: 'Ctrl+P', icon: 'package' });

  // ─────────────── merging, tearing, seams
  op('remove_doubles', 'Merge UVs by Distance', '거리로 UV 병합', [num('threshold', 'Merge Distance', '병합 거리', 0.02, 0, 10, 0.001), bool('use_unselected', 'Unselected', '선택하지 않은 것에'), bool('use_shared_vertex', 'Shared Vertex', '같은 꼭짓점만')], (doc, m, p, ctx) => { const n = edit.mergeNear(doc, m, { threshold: p.threshold, unselected: p.use_unselected, shared: p.use_shared_vertex }); ctx.report?.('INFO', `${n} UVs merged`, `UV ${n}개를 합쳤습니다`); return n; }, { icon: 'merge' });
  const RIP = [{ ...bool('mirror', 'Mirror Editing', '대칭 편집'), hidden: true }, { ...bool('release_confirm', 'Confirm on Release', '놓으면 확정'), hidden: true }, { ...bool('use_accurate', 'Accurate', '정밀하게'), hidden: true }, hidden('location', [0, 0])];
  const rip = (doc, m, at, ctx) => (doc.uvSync ? problem(ctx, 'Rip is not compatible with sync selection', '선택 동기화 중에는 찢을 수 없습니다') : edit.ripUVs(doc, m, at) || problem(ctx, 'Nothing to tear here', '여기에는 찢을 곳이 없습니다'));
  op('rip', 'UV Rip', 'UV 찢기', RIP, (doc, m, p, ctx) => rip(doc, m, p.location, ctx), { icon: 'mesh-split' });
  op('rip_move', 'UV Rip Move', 'UV 찢어 이동', [vec2('value', 'Move', '이동', [0, 0], { step: 0.01 }), ...RIP, hidden('UV_OT_rip', null), hidden('TRANSFORM_OT_translate', null)], (doc, m, p, ctx) => {
    const move = p.TRANSFORM_OT_translate?.value ?? p.value;
    const at = p.UV_OT_rip?.location ?? p.location;
    if (!rip(doc, m, at, ctx)) return false;
    for (const [f, i] of sel.selectedCorners(doc, m)) m.uvs[f][i] = [m.uvs[f][i][0] + move[0], m.uvs[f][i][1] + move[1]];
    return true;
  }, { key: 'V', icon: 'mesh-split' });
  op('mark_seam', 'Mark Seam', '씸 표시', [bool('clear', 'Clear Seams', '씸 지우기')], (doc, m, p, ctx) => { const n = edit.markSeams(doc, m, p.clear); if (n) unwrapAfterSeams(ctx); return n; }, { icon: 'seam', key: 'Ctrl+E' });
  op('seams_from_islands', 'Seams from Islands', '아일랜드에서 씸 만들기', [bool('mark_seams', 'Mark Seams', '씸 표시', true), bool('mark_sharp', 'Mark Sharp', '샤프 표시')], (doc, m, p) => { edit.seamsFromIslands(doc, m, { seams: p.mark_seams, sharp: p.mark_sharp }); return true; }, { icon: 'seam' });

  // ─────────────── copying
  op('copy', 'Copy UVs', 'UV 복사', [], (doc, m, p, ctx) => edit.copyUVs(doc, m) || none(ctx), { undo: false, icon: 'copy', key: 'Ctrl+C' });
  op('paste', 'Paste UVs', 'UV 붙여넣기', [], (doc, m, p, ctx) => {
    const r = edit.pasteUVs(doc, m);
    if (!r) return problem(ctx, 'No UVs were copied', '복사한 UV 가 없습니다');
    if (r.missed) ctx.problem = { code: 'uv', en: `Could not guess how UVs should be copied to ${r.missed} part(s): they are built differently`, ko: `${r.missed}개 부분은 모양이 달라 UV 를 옮길 수 없습니다` };
    return r.pasted;
  }, { icon: 'paste', key: 'Ctrl+V' });

  // ─────────────── laying out
  op('follow_active_quads', 'Follow Active Quads', '활성 사각형 따라 펴기', [choice('mode', 'Edge Length Mode', '엣지 길이 방식', 'LENGTH_AVERAGE', ['EVEN', 'LENGTH', 'LENGTH_AVERAGE'])], (doc, m, p, ctx) => {
    const active = m.selMode === 'face' ? m.selF.at(-1) : selectedFaces(m).at(-1);
    if (active === undefined) return problem(ctx, 'There is no active face', '활성 면이 없습니다');
    if (m.faces[active].length !== 4) return problem(ctx, 'The active face must be a quad', '활성 면이 사각형이어야 합니다');
    edit.followQuads(m, active, p.mode);
    return true;
  }, { icon: 'mesh-grid' });
  const VIEW = hidden('view', null);
  op('project_from_view', 'Project from View', '뷰에서 투영', [bool('orthographic', 'Orthographic', '직교'), bool('camera_bounds', 'Camera Bounds', '카메라 범위', true), bool('correct_aspect', 'Correct Aspect', '비율 보정', true), bool('clip_to_bounds', 'Clip to Bounds', '범위 안으로 자르기'), bool('scale_to_bounds', 'Scale to Bounds', '범위에 맞추기'), VIEW], (doc, m, p, ctx, obj) => {
    const faces = selectedFaces(m);
    if (!faces.length) return false;
    edit.projectFaces(m, faces, projector(ctx, obj, p), { aspect: p.correct_aspect ? pictureOf(ctx).aspect : 1, clip: p.clip_to_bounds, fill: p.scale_to_bounds });
    return true;
  }, { poll: inEdit, icon: 'camera' });
  register({ id: 'uv.lightmap_pack', en: 'Lightmap Pack', ko: '라이트맵 펼치기', category: 'uv', icon: 'light', poll: (ctx) => (ctx.doc.mode === 'EDIT' ? activeObject(ctx.doc)?.type === 'MESH' : ctx.doc.selected.some((id) => getObject(ctx.doc, id)?.type === 'MESH')),
    props: [choice('PREF_CONTEXT', 'Selection', '대상', 'SEL_FACES', ['SEL_FACES', 'ALL_FACES']), bool('PREF_PACK_IN_ONE', 'Share Texture Space', '텍스처 공간 함께 쓰기', true), bool('PREF_NEW_UVLAYER', 'New UV Map', '새 UV 맵'), int('PREF_BOX_DIV', 'Pack Quality', '채우는 품질', 12, 1, 48), num('PREF_MARGIN_DIV', 'Margin', '간격', 0.1, 0.001, 1, 0.01)],
    exec: (ctx, p) => {
      const { doc } = ctx;
      const objects = doc.mode === 'EDIT' ? [activeObject(doc)] : doc.selected.map((id) => getObject(doc, id)).filter((o) => o?.type === 'MESH');
      const seen = new Set();
      const items = objects.filter((o) => !seen.has(o.data) && seen.add(o.data)).map((o) => ({ mesh: o.data, scale: o.scale, faces: p.PREF_CONTEXT === 'ALL_FACES' || doc.mode !== 'EDIT' ? o.data.faces.map((_, f) => f) : selectedFaces(o.data) })).filter((x) => x.faces.length);
      if (!items.length) return 'CANCELLED';
      if (p.PREF_NEW_UVLAYER) for (const { mesh } of items) if (!addUVMap(mesh)) { problem(ctx, 'A mesh can hold 8 UV maps', 'UV 맵은 8개까지 만들 수 있습니다'); return 'CANCELLED'; }
      const how2 = { margin: p.PREF_MARGIN_DIV, quality: p.PREF_BOX_DIV };
      if (p.PREF_PACK_IN_ONE) lightmap(items, how2); else for (const item of items) lightmap([item], how2);
      return undefined;
    } });

  // ─────────────── out of the program
  op('export_layout', 'Export UV Layout', 'UV 레이아웃 내보내기', [hidden('filepath', '', 'string'), bool('export_all', 'All UVs', '모든 UV'), choice('export_tiles', 'Export Tiles', '타일 내보내기', 'NONE', ['NONE', 'UDIM', 'UV']), bool('modified', 'Modified', '모디파이어 적용'), choice('mode', 'Format', '형식', 'PNG', ['SVG', 'EPS', 'PNG']), vec2('size', 'Size', '크기', [1024, 1024], { step: 1, min: 8, max: 32768 }), num('opacity', 'Fill Opacity', '채움 불투명도', 0.25, 0, 1, 0.05), hidden('check_existing', true, 'bool')], (doc, m, p, ctx, obj) => {
    const source = p.modified && GEOMETRY_TYPES.has(obj.type) ? evaluatedMesh(doc, obj) : m;
    if (!source.uvs) return false;
    const faces = p.export_all || p.modified ? source.faces.map((_, f) => f) : sel.uvFaces(doc, m);
    const polygons = faces.filter((f) => source.uvs[f]).map((f) => source.uvs[f]);
    if (!polygons.length) return false;
    const files = layoutFiles(polygons, { name: p.filepath.split(/[\\/]/).pop() || obj.name, mode: p.mode, size: p.size, opacity: p.opacity, tiles: p.export_tiles });
    if (!files.length) return false;
    ctx.files = files;
    ctx.saveFiles?.(files, obj.name);
    return true;
  }, { undo: false, icon: 'export' });
}

/**
 * Where a point of the mesh shows up in the view, as 0…1 over it. The view: `matrix` (world to clip space, 16 by columns) and `size` in pixels, and
 * `camera` ({ matrix, size, frame }) when it looks through one; without them it looks straight down.
 */
function projector(ctx, obj, p) {
  const { world: view } = viewInObject(ctx, obj, p.view);
  const own = new Matrix4().copy(worldMatrix(ctx.doc, obj));
  const toWorld = (q) => new Vector3(...q).applyMatrix4(own).toArray();
  const turn = view.turn ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (p.orthographic || !view.matrix) {
    const [x, y] = [turn.slice(0, 3), turn.slice(3, 6)];
    // As the reference program does: turned and sized, but the object's place counts against it.
    const at = [own.elements[12], own.elements[13], own.elements[14]];
    return (q) => { const w = v3.sub(toWorld(q), v3.mul(at, 2)); return [v3.dot(w, x), v3.dot(w, y)]; };
  }
  const seen = view.camera && p.camera_bounds ? view.camera : view;
  const e = seen.matrix;
  const ratio = (seen.size?.[0] ?? 1) / (seen.size?.[1] ?? 1);
  return (q) => {
    const w = toWorld(q);
    const [x, y, , d] = [0, 1, 2, 3].map((r) => e[r] * w[0] + e[r + 4] * w[1] + e[r + 8] * w[2] + e[r + 12]);
    const [u, v] = [x / d / 2 + 0.5, y / d / 2 + 0.5];
    if (seen === view.camera) return [u, v];
    // The longer side of the view fills the square.
    return ratio > 1 ? [u, (v - 0.5) / ratio + 0.5] : [(u - 0.5) * ratio + 0.5, v];
  };
}
