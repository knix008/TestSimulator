// Operators of a drawing's edit mode: choosing points, taking away, joining, changing what strokes are. What they do is in gpenciledit.js.
import { Matrix4, Vector3 } from 'three';
import { bool, choice, freeName, given, int, num, text } from './opprops.js';
import { activeObject, addObject, worldMatrix } from './doc.js';
import { dice } from './curveops.js';
import { setHandles, duplicate, setCurveType, split, switchDirection } from './haircurves.js';
import { strokesAt } from './gpencil.js';
import { layerOpen, mapSlots, usedSlots } from './gpencildata.js';
import { setRadii, radiusAt, STROKE_HANDLES, STROKE_KINDS } from './gpencilstroke.js';
import { fitStrokes } from './gpencilfit.js';
import * as E from './gpenciledit.js';

export const drawingOf = (ctx) => { const o = activeObject(ctx.doc); return o?.type === 'GPENCIL' ? o : null; };
export const inDrawing = (ctx) => ctx.doc.mode === 'EDIT' && Boolean(drawingOf(ctx));
const DRAW_MODES = ['EDIT', 'PAINT_GPENCIL', 'SCULPT_GPENCIL', 'WEIGHT_GPENCIL', 'VERTEX_GPENCIL'];
export const inDrawingMode = (ctx) => DRAW_MODES.includes(ctx.doc.mode) && Boolean(drawingOf(ctx));
export const byPoints = (ctx) => inDrawing(ctx) && (drawingOf(ctx).data.selectMode ?? 'POINT') !== 'STROKE';
export const activeLayer = (obj) => obj.data.layers[obj.data.activeLayer] ?? null;

let clip = null;
export const hasClip = () => Boolean(clip);
/** The copied strokes as they are, for the brush that lays them down. */
export const clipStrokes = () => clip?.layers.flatMap((l) => l.strokes) ?? [];
/** Puts strokes into a layer at the drawing shown at a frame, on top or below. */
export function addStrokes(layer, frame, strokes, below = false) {
  const at = E.drawingFrame(layer, frame);
  const made = strokes.map((s) => ({ ...s, frame: at }));
  if (below) layer.strokes.unshift(...made); else layer.strokes.push(...made);
  if (layer.blanks?.includes(at)) { layer.blanks = layer.blanks.filter((f) => f !== at); if (!layer.blanks.length) delete layer.blanks; }
  return made;
}
const clearAll = (list) => { for (const d of list) for (const s of d.strokes) delete s.sel; };
/** A slot of an object that holds a material, made when there is none. */
export function slotFor(obj, id) {
  obj.materials ??= [];
  const i = obj.materials.indexOf(id);
  return i >= 0 ? i : obj.materials.push(id) - 1;
}

export function registerDrawingOps(register) {
  const op = (id, en, ko, icon, props, fn, more = {}) => register({
    id: `grease_pencil.${id}`, en, ko, icon, props, poll: inDrawing, ...more,
    exec: (ctx, p) => { const obj = drawingOf(ctx); const list = E.drawingsOf(ctx, obj); const did = fn(list, p, { ctx, obj, doc: ctx.doc }); if (!did) return 'CANCELLED'; E.settleSelection(obj, E.drawingsOf(ctx, obj)); return undefined; },
  });
  const each = (list, fn) => { let hit = false; for (const d of list) hit = E.changeCurves(d, fn) || hit; return hit; };
  const chosen = (ctx) => inDrawing(ctx) && E.anyPicked(E.drawingsOf(ctx, drawingOf(ctx)));
  const withSome = { poll: chosen };
  const some = { poll: (ctx) => byPoints(ctx) && chosen(ctx) };

  // ─── choosing
  const look = { undo: false };
  op('select_all', '(De)select All Strokes', '스트로크 모두 선택/해제', 'select-all', [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'SELECT', 'DESELECT', 'INVERT'])], (list, p) => { E.selectAll(list, p.action); return true; }, look);
  op('select_more', 'Select More', '선택 늘리기', 'select-more', [], (list) => { E.selectMore(list); return true; }, { ...look, poll: byPoints, key: 'Ctrl+NumpadAdd' });
  op('select_less', 'Select Less', '선택 줄이기', 'select-less', [], (list) => { E.selectLess(list); return true; }, { ...look, poll: byPoints, key: 'Ctrl+NumpadSubtract' });
  op('select_linked', 'Select Linked', '이어진 것 선택', 'select-linked', [], (list) => { E.selectLinked(list); return true; }, { ...look, key: 'Ctrl+L' });
  register({ id: 'grease_pencil.select_linked_pick', en: 'Select Linked Here', ko: '여기 이어진 것 선택', icon: 'select-linked', undo: false, poll: inDrawing, props: [given('curve', 0), given('deselect', false)], exec: (ctx, p) => { const s = E.openStrokes(drawingOf(ctx))[p.curve]; if (!s) return 'CANCELLED'; E.pickWhole(s, !p.deselect); return undefined; } });
  op('select_alternate', 'Select Alternate', '하나 걸러 선택', 'select-mode', [bool('deselect_ends', 'Deselect Ends', '끝은 빼기')], (list, p) => { E.selectAlternate(list, p.deselect_ends); return true; }, { ...look, poll: byPoints, key: 'Shift+L' });
  op('select_ends', 'Select Ends', '끝점 선택', 'select-mode', [int('amount_start', 'Amount Start', '시작 쪽 개수', 0, 0), int('amount_end', 'Amount End', '끝 쪽 개수', 1, 0)], (list, p) => { E.selectEnds(list, p.amount_start, p.amount_end); return true; }, { ...look, poll: byPoints });
  op('select_random', 'Select Random', '무작위 선택', 'select-random', [num('ratio', 'Ratio', '비율', 0.5, 0, 1, 0.05), int('seed', 'Random Seed', '시드', 0, 0), choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DESELECT'])], (list, p) => { E.selectRandom(list, p.ratio, dice(p.seed), p.action === 'DESELECT'); return true; }, look);
  op('select_similar', 'Select Similar', '비슷한 것 선택', 'select-similar', [choice('mode', 'Mode', '방식', 'LAYER', ['LAYER', 'MATERIAL', 'VERTEX_COLOR', 'RADIUS', 'OPACITY']), num('threshold', 'Threshold', '허용 오차', 0.1, 0, undefined, 0.01)], (list, p) => { E.selectSimilar(list, p.mode, p.threshold); return true; }, { ...look, key: 'Shift+G' });
  op('set_selection_mode', 'Select Mode', '선택 방식', 'select-mode', [choice('mode', 'Mode', '방식', 'POINT', ['POINT', 'STROKE', 'SEGMENT'])], (list, p, { obj }) => { if (p.mode === 'POINT') delete obj.data.selectMode; else obj.data.selectMode = p.mode; return true; }, look);

  // ─── taking away
  op('delete', 'Delete', '삭제', 'delete', [], (list, p, { obj }) => {
    if (obj.data.selectMode !== 'STROKE') return each(list, E.removePoints);
    let hit = false;
    for (const d of list) { const keep = d.strokes.filter((s) => !E.picked(s)); if (keep.length < d.strokes.length) { E.replaceStrokes(d.layer, d.strokes, keep); hit = true; } }
    return hit;
  }, { ...withSome, key: 'X' });
  op('dissolve', 'Dissolve', '녹이기', 'dissolve', [choice('type', 'Type', '종류', 'POINTS', ['POINTS', 'BETWEEN', 'UNSELECT'])], (list, p) => each(list, (part) => E.dissolvePoints(part, p.type)), { ...some, key: 'Ctrl+X' });
  op('clean_loose', 'Clean Loose Points', '외톨이 점 정리', 'clean', [int('limit', 'Limit', '한계', 1, 1)], (list, p) => E.cleanLoose(list, p.limit));
  op('stroke_merge_by_distance', 'Merge by Distance', '거리로 병합', 'merge', [num('threshold', 'Threshold', '거리', 0.001, 0, 100, 0.001), bool('use_unselected', 'Unselected', '선택 안 한 점도')], (list, p) => {
    let hit = 0;
    for (const d of list) for (const s of d.strokes) { if (!p.use_unselected && !E.picked(s)) continue; const out = E.mergeNear(s, p.threshold, p.use_unselected); if (out) { Object.assign(s, out); hit++; } }
    return hit;
  });

  // ─── adding
  op('duplicate', 'Duplicate', '복제', 'duplicate', [], (list) => each(list, duplicate), withSome);
  op('duplicate_move', 'Duplicate Strokes', '스트로크 복제', 'duplicate', [given('value', null, 'vec3')], (list, p) => { if (!each(list, duplicate)) return false; if (p.value) shift(list, p.value); return true; }, { ...withSome, key: 'Shift+D' });
  op('extrude', 'Extrude Stroke Points', '스트로크 점 돌출', 'extrude', [], (list) => each(list, E.extrudePoints), some);
  op('extrude_move', 'Extrude Stroke Points', '스트로크 점 돌출', 'extrude', [given('value', null, 'vec3')], (list, p) => { if (!each(list, E.extrudePoints)) return false; if (p.value) shift(list, p.value); return true; }, { ...some, key: 'E' });
  const shift = (list, by) => { const m = new Matrix4().makeTranslation(...by); for (const d of list) E.moveStrokes(d.strokes, m); };
  op('stroke_split', 'Split Stroke', '스트로크 나누기', 'split', [], (list) => each(list, split), { ...withSome, key: 'V' });
  op('stroke_subdivide', 'Subdivide Stroke', '스트로크 세분', 'subdivide', [int('number_cuts', 'Number of Cuts', '나누는 횟수', 1, 1, 32), bool('only_selected', 'Selected Points', '선택한 점만', true)], (list, p) => E.subdivideStrokes(list, p.number_cuts, p.only_selected), withSome);
  op('stroke_subdivide_smooth', 'Subdivide and Smooth', '세분하고 부드럽게', 'subdivide', [int('number_cuts', 'Number of Cuts', '나누는 횟수', 1, 1, 32), bool('only_selected', 'Selected Points', '선택한 점만', true), ...smoothing()], (list, p) => { E.subdivideStrokes(list, p.number_cuts, p.only_selected); return E.smoothStrokes(list, smoothBy(p)); }, withSome);

  // ─── joining, taking apart
  op('join_selection', 'Join Selection', '선택한 것 잇기', 'join', [choice('type', 'Type', '방식', 'JOIN', ['JOINCOPY', 'JOIN'])], (list, p, { obj, doc }) => {
    const parts = list.flatMap((d) => E.cutOut(d.strokes, false));
    const layer = activeLayer(obj);
    if (!parts.length || !layer || !layerOpen(obj.data, layer)) return false;
    const line = E.joinStretches(parts);
    if (p.type === 'JOIN') each(list, (part) => E.dissolvePoints(part, 'POINTS')); else clearAll(list);
    const [made] = addStrokes(layer, doc.frame, [line]);
    E.pickWhole(made);
    return true;
  }, { ...withSome, key: 'Ctrl+J' });
  op('separate', 'Separate', '분리', 'separate', [choice('mode', 'Mode', '방식', 'SELECTED', ['SELECTED', 'MATERIAL', 'LAYER'])], (list, p, { obj, doc, ctx }) => {
    const base = obj.name;
    const fresh = (name, layers) => {
      const { id, ...rest } = obj;
      const o = addObject(doc, structuredClone(rest));
      o.name = freeName(doc.objects.filter((x) => x !== o).map((x) => x.name), name);
      o.data.layers = layers.map((l) => structuredClone(l));
      o.data.activeLayer = 0;
      for (const l of o.data.layers) if (l.group && !(o.data.layerGroups ?? []).some((g) => g.name === l.group)) delete l.group;
      slimSlots(o);
      return o;
    };
    if (p.mode === 'SELECTED') {
      const taken = list.map((d) => [d.layer, E.takePicked(d.strokes)]).filter(([, s]) => s.length);
      if (!taken.length) return false;
      each(list, E.removePoints);
      fresh(base, taken.map(([l, strokes]) => ({ ...l, strokes, ...(l.blanks ? { blanks: [] } : {}) })));
      return true;
    }
    if (p.mode === 'LAYER') {
      const full = list.filter((d) => d.strokes.length);
      if (!full.length) return false;
      for (const d of full) { fresh(base, [{ ...d.layer, strokes: d.strokes, blanks: [] }]); E.replaceStrokes(d.layer, d.strokes, []); }
      return true;
    }
    const slots = [...new Set(list.flatMap((d) => d.strokes.map((s) => s.material ?? 0)))].sort((a, b) => a - b);
    if (slots.length < 2) return false;
    for (const m of slots.slice(1)) {
      const parts = list.map((d) => [d, d.strokes.filter((s) => (s.material ?? 0) === m)]).filter(([, t]) => t.length);
      fresh(base, parts.map(([d, strokes]) => ({ ...d.layer, strokes, blanks: [] })));
      for (const [d, strokes] of parts) E.replaceStrokes(d.layer, strokes, []);
    }
    slimSlots(obj);
    ctx.doc.selected = [obj.id];
    return true;
  }, { key: 'P' });
  /** Only the material slots its strokes use stay. */
  const slimSlots = (o) => { for (const l of o.data.layers) for (const s of l.strokes) s.material ??= 0; const used = [...usedSlots(o.data)].filter((m) => m < (o.materials ?? []).length).sort((a, b) => a - b); if (!used.length) return; o.materials = used.map((m) => o.materials[m]); mapSlots(o.data, (m) => Math.max(0, used.indexOf(m))); };

  // ─── copying
  op('copy', 'Copy Strokes', '스트로크 복사', 'copy', [], (list, p, { obj, doc }) => {
    const layers = list.map((d) => ({ name: d.layer.name, strokes: E.cutOut(d.strokes) })).filter((l) => l.strokes.length);
    if (!layers.length) return false;
    clip = { layers, materials: [...(obj.materials ?? [])], blocks: structuredClone((obj.materials ?? []).map((id) => doc.materials.find((m) => m.id === id) ?? null)), matrix: worldMatrix(doc, obj).clone(), count: layers.reduce((n, l) => n + l.strokes.length, 0) };
    return true;
  }, { undo: false, key: 'Ctrl+C', ...withSome });
  op('paste', 'Paste Strokes', '스트로크 붙여넣기', 'paste', [choice('type', 'Type', '어디에', 'ACTIVE', ['ACTIVE', 'LAYER']), bool('paste_back', 'Paste on Back', '맨 뒤에'), bool('keep_world_transform', 'Keep World Transform', '월드 위치 유지')], (list, p, { obj, doc }) => {
    const slots = clip.blocks.map((b, i) => { if (!b) return 0; let m = doc.materials.find((x) => x.id === clip.materials[i]) ?? doc.materials.find((x) => x.name === b.name); if (!m) { m = structuredClone(b); doc.materials.push(m); } return slotFor(obj, m.id); });
    const move = p.keep_world_transform ? worldMatrix(doc, obj).clone().invert().multiply(clip.matrix) : null;
    clearAll(list);
    for (const l of clip.layers) {
      const to = p.type === 'LAYER' ? obj.data.layers.find((x) => x.name === l.name) ?? (obj.data.layers.push({ name: l.name, hide: false, color: [0, 0, 0], strokes: [] }), obj.data.layers.at(-1)) : activeLayer(obj);
      if (!to || !layerOpen(obj.data, to)) continue;
      const strokes = structuredClone(l.strokes).map((s) => { const t = { ...s, ...(s.material != null ? { material: slots[s.material] ?? 0 } : {}) }; E.pickWhole(t); return t; });
      if (move) E.moveDrawing({ layers: [{ strokes }] }, move);
      addStrokes(to, doc.frame, strokes, p.paste_back);
    }
    return true;
  }, { poll: (ctx) => inDrawingMode(ctx) && Boolean(clip), key: 'Ctrl+V' });

  // ─── what strokes are
  op('caps_set', 'Set Curve Caps', '끝 모양', 'caps', [choice('type', 'Type', '종류', 'ROUND', ['ROUND', 'FLAT', 'START', 'END'])], (list, p) => E.setCaps(list, p.type), withSome);
  op('cyclical_set', 'Set Cyclical State', '닫힘 설정', 'cyclic', [choice('type', 'Type', '종류', 'TOGGLE', ['CLOSE', 'OPEN', 'TOGGLE']), bool('subdivide_cyclic_segment', 'Match Point Density', '점 간격 맞추기', true)], (list, p) => E.setCyclic(list, p.type, p.subdivide_cyclic_segment), { ...withSome, key: 'Alt+C' });
  op('reorder', 'Reorder', '순서 바꾸기', 'sort', [choice('direction', 'Direction', '방향', 'TOP', ['TOP', 'UP', 'DOWN', 'BOTTOM'])], (list, p) => E.reorderStrokes(list, p.direction), withSome);
  op('set_start_point', 'Set Start Point', '시작점으로', 'curve-path', [], (list) => E.setStart(list), some);
  op('set_uniform_thickness', 'Set Uniform Thickness', '두께 고르게', 'radius', [num('thickness', 'Thickness', '두께', 0.1, 0, 1000, 0.01)], (list, p) => E.setRadius(list, p.thickness / 2), withSome);
  op('set_uniform_opacity', 'Set Uniform Opacity', '불투명도 고르게', 'opacity', [num('opacity_stroke', 'Stroke Opacity', '선 불투명도', 1, 0, 1, 0.05), num('opacity_fill', 'Fill Opacity', '채움 불투명도', 0.5, 0, 1, 0.05)], (list, p) => E.setOpacity(list, p.opacity_stroke, p.opacity_fill), withSome);
  op('set_curve_resolution', 'Set Curve Resolution', '커브 해상도', 'subdivide', [int('resolution', 'Resolution', '해상도', 12, 0, 10000)], (list, p) => E.setResolution(list, p.resolution), withSome);
  op('set_curve_type', 'Set Curve Type', '커브 종류', 'curve', [choice('type', 'Type', '종류', 'POLY', STROKE_KINDS), bool('use_handles', 'Handles', '핸들도 점으로')], (list, p) => each(list, (part) => setCurveType(part, p.type, p.use_handles)), withSome);
  op('convert_curve_type', 'Convert Curve Type', '커브 종류 변환', 'curve', [choice('type', 'Type', '종류', 'POLY', STROKE_KINDS), num('threshold', 'Threshold', '허용 오차', 0.01, 0, 100, 0.001)], (list, p) => { let hit = 0; for (const d of list) hit += fitStrokes(d.strokes, p.type, p.threshold); return hit; }, withSome);
  op('set_handle_type', 'Set Handle Type', '핸들 종류', 'handle', [choice('type', 'Type', '종류', 'AUTO', STROKE_HANDLES)], (list, p) => each(list, (part) => setHandles(part, p.type)), withSome);
  op('stroke_switch_direction', 'Switch Direction', '방향 뒤집기', 'flip', [], (list) => each(list, switchDirection), withSome);
  op('stroke_smooth', 'Smooth Stroke', '스트로크 부드럽게', 'smooth', smoothing(), (list, p) => E.smoothStrokes(list, smoothBy(p)), withSome);
  const ways = choice('mode', 'Mode', '방식', 'FIXED', ['FIXED', 'ADAPTIVE', 'SAMPLE', 'MERGE']);
  op('stroke_simplify', 'Simplify Stroke', '스트로크 단순화', 'decimate', [ways, int('steps', 'Steps', '단계', 1, 0, 50), num('factor', 'Factor', '정도', 0.01, 0, 100, 0.001), num('length', 'Length', '간격', 0.05, 0.01, 100, 0.01), num('distance', 'Distance', '거리', 0.01, 0, 100, 0.01)], (list, p) => E.simplifyStrokes(list, p), withSome);

  // ─── materials
  op('stroke_material_set', 'Assign Material', '재질 지정', 'material', [text('material', 'Material', '재질')], (list, p, { obj, ctx }) => {
    const id = p.material ? ctx.doc.materials.find((m) => m.name === p.material || m.id === p.material)?.id : obj.materials?.[obj.data.activeMaterial ?? 0];
    return id ? E.setSlot(ctx, slotFor(obj, id)) : false;
  }, withSome);
  op('material_select', 'Select Material', '이 재질의 스트로크 선택', 'select-similar', [bool('deselect', 'Deselect', '선택 해제')], (list, p, { obj }) => { const slot = obj.data.activeMaterial ?? 0; for (const d of list) for (const s of d.strokes) if ((s.material ?? 0) === slot) E.pickWhole(s, !p.deselect); return true; }, look);
  op('set_active_material', 'Set Active Material', '고른 스트로크의 재질을 활성으로', 'material', [], (list, p, { obj }) => { const s = list.flatMap((d) => d.strokes).find(E.picked); if (!s) return false; obj.data.activeMaterial = s.material ?? 0; return true; }, withSome);
  op('set_material', 'Set Active Material', '활성 재질 바꾸기', 'material', [{ ...int('slot', 'Material Slot', '재질 슬롯', 0, 0) }], (list, p, { obj }) => { if (!(p.slot < (obj.materials ?? []).length)) return false; obj.data.activeMaterial = p.slot; return true; }, { poll: inDrawingMode });

  // ─── layers
  op('move_to_layer', 'Move to Layer', '레이어로 옮기기', 'layers', [text('target_layer_name', 'Name', '이름'), bool('add_new_layer', 'New Layer', '새 레이어')], (list, p, { obj, doc }) => {
    const d = obj.data;
    let to = d.layers.find((l) => l.name === p.target_layer_name);
    if (p.add_new_layer) { to = { name: freeLayer(d, p.target_layer_name || 'Layer'), hide: false, color: [0, 0, 0], strokes: [] }; d.layers.push(to); d.activeLayer = d.layers.length - 1; }
    if (!to || !layerOpen(d, to)) return false;
    let hit = false;
    for (const x of list) {
      const whole = x.strokes.filter(E.picked);
      if (!whole.length) continue;
      E.replaceStrokes(x.layer, whole, []);
      if (x.layer.keyed && !to.keyed && !to.strokes.length) to.keyed = true;
      addStrokes(to, doc.frame, whole);
      hit = true;
    }
    return hit;
  }, { ...withSome, key: 'M' });
  const freeLayer = (d, name) => freeName(d.layers.map((l) => l.name), name);

  // ─── places
  const toWorld = (doc, obj) => { const m = worldMatrix(doc, obj).clone(); const v = new Vector3(); return { out: (q) => { v.set(...q).applyMatrix4(m); return [v.x, v.y, v.z]; }, back: (() => { const i = m.clone().invert(); return (q) => { v.set(...q).applyMatrix4(i); return [v.x, v.y, v.z]; }; })() }; };
  const place = (list, fn) => { let hit = 0; for (const d of list) for (const s of d.strokes) { if (!s.points.some((_, i) => E.knotPicked(s, i))) continue; s.points = s.points.map((q, i) => { if (!E.knotPicked(s, i)) return q; const to = fn(q); if (s.handles) s.handles[i] = s.handles[i].map((h) => h.map((x, k) => x + to[k] - q[k])); return to; }); E.settleStrokes([s]); hit++; } return hit; };
  op('snap_to_grid', 'Snap Selection to Grid', '선택을 격자에 스냅', 'snap', [num('grid', 'Grid', '격자 간격', 1, 0.0001, undefined, 0.1)].map((q) => ({ ...q, hidden: true })), (list, p, { doc, obj, ctx }) => { const { out, back } = toWorld(doc, obj); const g = ctx.gridSize?.() ?? p.grid; return place(list, (q) => back(out(q).map((x) => Math.floor(x / g + 0.5) * g))); }, some);
  op('snap_to_cursor', 'Snap Selection to Cursor', '선택을 커서에 스냅', 'cursor', [bool('use_offset', 'With Offset', '간격 유지', true)], (list, p, { doc, obj }) => {
    const c = toWorld(doc, obj).back(doc.cursor);
    if (!p.use_offset) return place(list, () => [...c]);
    // A stroke goes along as a whole by what its first point lacks of the cursor; only what is selected moves.
    let hit = 0;
    for (const d of list) for (const s of d.strokes) { const by = c.map((x, k) => x - s.points[0][k]); hit += place([{ strokes: [s] }], (q) => q.map((x, k) => x + by[k])); }
    return hit;
  }, withSome);
  op('snap_cursor_to_selected', 'Snap Cursor to Selected Points', '커서를 선택에 스냅', 'cursor', [], (list, p, { doc, obj }) => { const m = E.middle(list, toWorld(doc, obj).out); if (!m) return false; doc.cursor = m; return true; }, withSome);

  function smoothing() { return [int('iterations', 'Iterations', '반복', 10, 1, 100), num('factor', 'Factor', '정도', 1, 0, 1, 0.05), bool('smooth_ends', 'Smooth Endpoints', '끝점도'), bool('keep_shape', 'Keep Shape', '모양 유지'), bool('smooth_position', 'Position', '위치', true), bool('smooth_radius', 'Radius', '반지름', true), bool('smooth_opacity', 'Opacity', '불투명도')]; }
  function smoothBy(p) { return { iterations: p.iterations, factor: p.factor, ends: p.smooth_ends, keep: p.keep_shape, position: p.smooth_position, radius: p.smooth_radius, opacity: p.smooth_opacity }; }
}
export { addObject, radiusAt, setRadii, strokesAt };
