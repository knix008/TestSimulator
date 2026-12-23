// The operators of the 3D view: turning, moving, framing and locking it, picking with boxes, circles and loops, its looks, the region that is
// rendered or seen, cameras put where the view is, copied objects, rulers, and solids drawn on a surface. What needs a view asks `ctx.view3d`
// for it (ui/viewnav.js); everything else works without one.
import { registerScenePresetOps } from './scenepresets.js';
import { registerView2dOps } from './view2dops.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { activeObject, evaluatedMesh, getObject, GEOMETRY_TYPES, removeObject, selectedObjects, worldBounds, worldMatrix } from './doc.js';
import { packBlocks, unpackBlocks } from './datablocks.js';
import { setWorld } from './objectops.js';
import { bool, choice, flags, given, holds, int, num, vec } from './opprops.js';
import { insideLasso } from './mouse.js';
import { worldsOf } from './scenes.js';
import * as math from './viewmath.js';

const DEG = Math.PI / 180;
const any = (name, def = null) => ({ name, type: 'any', def, hidden: true });
const WAIT = given('wait_for_input', true);
const RECT = () => [given('xmin', 0), given('xmax', 0), given('ymin', 0), given('ymax', 0), WAIT];
const MODES = ['SET', 'ADD', 'SUB', 'XOR', 'AND'];
const HOW = { SET: 'set', ADD: 'add', SUB: 'sub', XOR: 'xor', AND: 'and' };
const has = (ctx) => Boolean(ctx.view3d);
/** Scripts count from the bottom left, the view from the top left. */
const boxOf = (ctx, p) => {
  if (!(p.xmax > p.xmin && p.ymax > p.ymin)) return null;
  const { h } = ctx.view3d.size();
  return { x0: p.xmin, x1: p.xmax, y0: h - p.ymax, y1: h - p.ymin };
};
export const SHADINGS = { WIREFRAME: 'WIRE', SOLID: 'SOLID', MATERIAL: 'MATERIAL', RENDERED: 'RENDERED' };
export const GIZMOS = { TRANSLATE: 'translate', ROTATE: 'rotate', SCALE: 'scale' };

/** Everything seen of the chosen objects, as points in the world. */
export function pointsSeen(doc, objects) {
  const out = [];
  const p = new Vector3();
  for (const obj of objects) {
    const m = worldMatrix(doc, obj);
    const mesh = GEOMETRY_TYPES.has(obj.type) ? evaluatedMesh(doc, obj) : null;
    if (mesh?.verts.length) for (const v of mesh.verts) out.push(p.set(v[0], v[1], v[2]).applyMatrix4(m).toArray());
    else out.push(p.setFromMatrixPosition(m).toArray());
  }
  return out;
}
const sceneCamera = (doc) => { const o = getObject(doc, doc.activeCamera); return o?.type === 'CAMERA' ? o : null; };
/** Places an object in the world without touching its scale. */
function placeAt(doc, obj, position, turn) {
  const scale = new Vector3().setFromMatrixScale(worldMatrix(doc, obj));
  const keep = [...obj.scale];
  setWorld(doc, obj, new Matrix4().compose(new Vector3(...position), turn, scale));
  obj.scale = keep;
}

/** `opOf`: finds an operator by its id. */
export function registerViewOps(register, opOf) {
  registerScenePresetOps(register);
  registerView2dOps(register);
  registerShadingUse(register, opOf);
  /** An operator that changes only the view: no undo step, no last-operation panel. */
  const view = (id, en, ko, icon, key, props, exec, poll = null) => register({
    id: `view3d.${id}`, en, ko, icon, key, props, undo: false, view: true, poll: (ctx) => has(ctx) && (!poll || Boolean(poll(ctx))), exec: (ctx, p) => (exec(ctx.view3d, p, ctx) === false ? 'CANCELLED' : undefined),
  });
  const step = (change) => (v, p, ctx) => v.glide((now) => change(now, p, v, ctx));

  // ─────────────── steps and ways to look

  view('view_orbit', 'Orbit Step', '보기 회전 단계', 'orbit', 'Numpad 4 6 8 2', [choice('type', 'Direction', '방향', 'ORBITLEFT', ['ORBITLEFT', 'ORBITRIGHT', 'ORBITUP', 'ORBITDOWN']), angle('angle')], step((now, p, v) => ({ ...math.orbitStep(now, p.type, p.angle || 15), persp: v.offAxis(now.persp) })));
  view('view_roll', 'Roll Step', '보기 기울이기 단계', 'roll', 'Shift+Numpad 4 6', [choice('type', 'Direction', '방향', 'ANGLE', ['ANGLE', 'LEFT', 'RIGHT']), angle('angle')], step((now, p) => math.rollStep(now, p.type === 'ANGLE' ? p.angle : (p.type === 'LEFT' ? -1 : 1) * (p.angle || 15))));
  view('view_pan', 'Pan Step', '보기 이동 단계', 'hand', 'Ctrl+Numpad 4 6 8 2', [choice('type', 'Direction', '방향', 'PANLEFT', ['PANLEFT', 'PANRIGHT', 'PANUP', 'PANDOWN'])],
    step((now, p, v) => math.panBy(now, { PANLEFT: 32, PANRIGHT: -32 }[p.type] ?? 0, { PANUP: 25, PANDOWN: -25 }[p.type] ?? 0, v.size().h)));
  view('view_axis', 'Look Along an Axis', '축 방향에서 보기', 'axis-front', 'Numpad 1 3 7', [choice('type', 'View', '보기', 'LEFT', ['LEFT', 'RIGHT', 'BOTTOM', 'TOP', 'FRONT', 'BACK']), bool('align_active', 'Align Active', '활성 오브젝트 기준', false), bool('relative', 'Relative', '지금 보는 쪽 기준', false)],
    step((now, p, v, ctx) => {
      const obj = p.align_active ? activeObject(ctx.doc) : null;
      const own = obj ? new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(worldMatrix(ctx.doc, obj))) : null;
      return { ...math.axisView(now, p.type, { own, relative: p.relative }), persp: v.onAxis(now.persp), camView: false };
    }));
  view('view_persportho', 'Perspective/Orthographic', '원근/직교 전환', 'grid', 'Numpad 5', [], (v) => { v.onAxis(null); v.set({ persp: !v.get().persp }); });
  view('view_camera', 'View Camera', '카메라 시점', 'camera', 'Numpad 0', [], (v) => v.set({ camView: !v.get().camView }), (ctx) => ctx.view3d.get().camView || Boolean(getObject(ctx.doc, ctx.doc.activeCamera)));
  view('view_all', 'Frame All', '모두 보기', 'frame-all', 'Home', [given('use_all_regions', false), bool('center', 'Center', '커서와 함께 원점으로', false)], (v, p, ctx) => {
    if (p.center) { ctx.doc.cursor = [0, 0, 0]; delete ctx.doc.cursorRotation; }
    const list = ctx.doc.objects.filter((o) => v.shows(o));
    if (!list.length && !p.center) return false;
    const box = list.length ? worldBounds(ctx.doc, list) : { min: [0, 0, 0], max: [0, 0, 0] };
    if (p.center) for (let k = 0; k < 3; k++) { box.min[k] = Math.min(0, box.min[k]); box.max[k] = Math.max(0, box.max[k]); }
    return v.glide((now) => ({ ...math.frameBox(now, box), camView: false }));
  });
  view('view_selected', 'Frame Selected', '선택 보기', 'frame-selected', 'Numpad .', [given('use_all_regions', false)], (v) => v.frameSelected());
  view('view_center_cursor', 'Center View to Cursor', '커서를 화면 가운데로', 'center-cursor', null, [], step((now, p, v, ctx) => ({ ...now, target: [...ctx.doc.cursor] })));
  view('view_center_pick', 'Center View to Mouse', '마우스 위치를 화면 가운데로', 'center-pick', 'Alt+Middle', [any('location')], (v, p) => {
    const at = p.location ? { x: p.location[0], y: v.size().h - p.location[1] } : v.mouse();
    const to = v.surfaceAt(at.x, at.y);
    return v.glide((now) => ({ ...now, target: to }));
  });
  view('view_center_camera', 'Fit Camera Frame', '카메라 틀을 화면에 맞추기', 'camera-fit', 'Home', [], (v) => { v.state.camZoom = 1; v.state.camShift = null; v.redraw(); }, (ctx) => ctx.view3d.get().camView);
  view('zoom_camera_1_to_1', 'Zoom Camera 1:1', '카메라 실제 크기로', 'camera-real', null, [], (v) => v.realSize(), (ctx) => ctx.view3d.get().camView);
  view('view_center_lock', 'Center Locked View', '고정 보기 가운데로', 'center-cursor', null, [], (v) => { v.state.lockShift = null; v.redraw(); }, (ctx) => Boolean(ctx.view3d.state.lockObject || ctx.view3d.state.lockCursor));
  view('view_lock_to_active', 'Lock View to Active', '활성 오브젝트에 보기 고정', 'view-lock', 'Shift+Numpad .', [], (v, p, ctx) => {
    const obj = activeObject(ctx.doc);
    const bone = obj.type === 'ARMATURE' && ctx.doc.mode === 'POSE' ? (obj.data.bones[obj.data.active] ?? obj.data.bones.find((b) => b.sel)) : null;
    Object.assign(v.state, { lockObject: obj.id, lockBone: bone?.name ?? '', lockShift: null });
    v.redraw();
  }, (ctx) => Boolean(activeObject(ctx.doc)));
  view('view_lock_clear', 'Unlock View', '보기 고정 해제', 'view-unlock', 'Alt+Numpad .', [], (v) => { for (const k of ['lockObject', 'lockBone', 'lockCursor', 'lockShift']) delete v.state[k]; v.redraw(); }, (ctx) => Boolean(ctx.view3d.state.lockObject || ctx.view3d.state.lockCursor));
  view('view_lock_cursor', 'Lock View to 3D Cursor', '3D 커서에 보기 고정', 'view-lock', null, [], (v) => { v.state.lockCursor = !v.state.lockCursor; v.state.lockObject = null; v.state.lockShift = null; v.redraw(); });
  view('view_lock_camera', 'Lock Camera to View', '보기를 따라 카메라 이동', 'camera-lock', null, [], (v) => { v.state.lockCamera = !v.state.lockCamera; v.redraw(); });

  // ─────────────── moving the view with the pointer, or by a number

  const drag = (id, en, ko, icon, kind) => view(id, en, ko, icon, null, [given('use_cursor_init', true)], (v) => v.start('navigate', { kind }));
  drag('rotate', 'Rotate View', '보기 회전', 'orbit', 'orbit');
  drag('move', 'Pan View', '보기 이동', 'hand', 'pan');
  const DELTA = () => [given('delta', 0), given('mx', 0), given('my', 0), given('use_cursor_init', true)];
  view('zoom', 'Zoom View', '확대·축소', 'search', 'Ctrl+Middle', DELTA(), (v, p) => {
    if (!p.delta) return v.start('navigate', { kind: 'zoom' });
    const k = 1.2 ** -Math.sign(p.delta);
    const at = p.use_cursor_init && (p.mx || p.my) ? { x: p.mx, y: v.size().h - p.my } : null;
    return v.zoomBy(k, at);
  });
  view('dolly', 'Dolly View', '앞뒤로 나아가기', 'dolly', 'Shift+Ctrl+Middle', DELTA(), (v, p) => (p.delta ? v.glide((now) => math.dollyBy(now, p.delta)) : v.start('navigate', { kind: 'dolly' })));
  view('fly', 'Fly Navigation', '날아서 둘러보기', 'fly', null, [], (v) => v.start('fly'));
  view('walk', 'Walk Navigation', '걸어서 둘러보기', 'walk', null, [], (v) => v.start('walk'));
  view('navigate', 'Walk/Fly Navigation', '걷기/날기 둘러보기', 'walk', 'Shift+`', [], (v) => v.start(v.settings.navigation === 'FLY' ? 'fly' : 'walk'));
  view('zoom_border', 'Zoom to Region', '영역 확대', 'zoom-region', 'Shift+B', [...RECT(), given('zoom_out', false)], (v, p, ctx) => { const box = boxOf(ctx, p); return box ? v.zoomBox(box, p.zoom_out) : v.start('zoom_border', { out: p.zoom_out }); });

  // ─────────────── what of the scene is seen, and how

  view('localview', 'Local View', '선택만 보기', 'local-view', 'Numpad /', [bool('frame_selected', 'Frame Selected', '화면에 맞추기', true)], (v, p, ctx) => {
    const { state } = v;
    if (state.local) { const { back } = state.local; delete state.local; v.refresh(); if (back && p.frame_selected) v.glide(() => back); return true; }
    const ids = [...new Set(ctx.doc.mode === 'OBJECT' ? ctx.doc.selected : [ctx.doc.activeId, ...ctx.doc.selected])].filter(Boolean);
    if (!ids.length) return false;
    state.local = { ids, back: p.frame_selected ? v.get() : null };
    v.refresh();
    if (p.frame_selected) v.glide((now) => ({ ...math.frameBox(now, worldBounds(ctx.doc, ids.map((id) => getObject(ctx.doc, id)))), camView: now.camView }));
    return true;
  });
  view('localview_remove_from', 'Remove from Local View', '선택만 보기에서 빼기', 'local-remove', 'M', [], (v, p, ctx) => {
    const gone = new Set(ctx.doc.selected);
    const left = v.state.local.ids.filter((id) => !gone.has(id));
    if (left.length) v.state.local.ids = left; else delete v.state.local;
    ctx.doc.selected = [];
    v.refresh();
  }, (ctx) => Boolean(ctx.view3d.state.local) && ctx.doc.mode === 'OBJECT' && ctx.doc.selected.length > 0);
  view('clip_border', 'Clipping Region', '자르기 영역', 'clip-region', 'Alt+B', RECT(), (v, p, ctx) => {
    const box = boxOf(ctx, p);
    if (!box && v.state.clip) { delete v.state.clip; v.refresh(); return true; }
    if (!box) return v.start('clip_border');
    v.state.clip = v.planesOf(box);
    v.refresh();
    return true;
  });
  view('toggle_shading', 'Toggle Shading', '셰이딩 전환', 'shaded', 'Shift+Z', [choice('type', 'Type', '종류', 'WIREFRAME', Object.keys(SHADINGS))], (v, p) => {
    const to = SHADINGS[p.type];
    const { state } = v;
    // The same one again goes back to what was shown before.
    if (state.shading !== to) { state.shadingBefore = state.shading; state.shading = to; } else if (to !== 'SOLID' || (state.shadingBefore && state.shadingBefore !== 'SOLID')) { [state.shading, state.shadingBefore] = [to === 'SOLID' ? state.shadingBefore : state.shadingBefore && state.shadingBefore !== to ? state.shadingBefore : 'SOLID', to]; }
    v.refresh();
  });
  view('toggle_xray', 'Toggle X-Ray', 'X-레이 전환', 'xray', 'Alt+Z', [], (v) => { v.state.xray = !v.state.xray; v.refresh(); });
  view('toggle_matcap_flip', 'Flip MatCap', '매트캡 뒤집기', 'matcap-flip', null, [], (v) => { v.state.matcapFlip = !v.state.matcapFlip; v.refresh(); }, (ctx) => ctx.view3d.state.matcap);
  view('matcap_set', 'MatCap', '매트캡', 'matcap', null, [choice('name', 'Material', '재질', '', ['', ...Object.keys(MATCAPS)])], (v, p) => { v.state.matcap = p.name || null; if (p.name) v.state.shading = 'SOLID'; v.refresh(); });
  view('transform_gizmo_set', 'Transform Gizmos', '트랜스폼 기즈모', 'tool-transform', null, [bool('extend', 'Extend', '추가', false), flags('type', 'Type', '종류', [], Object.keys(GIZMOS))], (v, p) => {
    const asked = Object.keys(GIZMOS).filter((k) => holds(p.type, k)).map((k) => GIZMOS[k]);
    const now = v.state.gizmos ?? v.ownGizmos?.() ?? [];
    v.state.gizmos = p.extend ? [...now.filter((k) => !asked.includes(k)), ...asked.filter((k) => !now.includes(k))] : now.length === asked.length && asked.every((k) => now.includes(k)) ? [] : asked;
    v.refresh();
  });

  // ─────────────── picking

  const PICK = () => [bool('extend', 'Extend', '추가', false), bool('deselect', 'Deselect', '빼기', false), bool('toggle', 'Toggle', '바꾸기', false)];
  const howOf = (p) => (p.deselect ? 'sub' : p.toggle ? 'toggle' : p.extend ? 'add' : 'set');
  view('select', 'Select', '선택', 'tool-select', null, [...PICK(), bool('deselect_all', 'Deselect on Nothing', '빈 곳이면 해제', false), given('select_passthrough', false), given('center', false), given('enumerate', false), given('object', false), any('location')], (v, p) => {
    const at = p.location ? { x: p.location[0], y: v.size().h - p.location[1] } : v.mouse();
    return v.pick(at, howOf(p), { center: p.center, enumerate: p.enumerate, empties: p.deselect_all, passthrough: p.select_passthrough });
  });
  view('select_box', 'Box Select', '상자 선택', 'tool-box', 'B', [...RECT(), choice('mode', 'Mode', '방식', 'SET', MODES)], (v, p, ctx) => {
    const b = boxOf(ctx, p);
    if (!b) return v.start('select', { shape: 'box', how: HOW[p.mode] });
    v.region(Object.assign((s) => s.x >= b.x0 && s.x <= b.x1 && s.y >= b.y0 && s.y <= b.y1, { middle: { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } }), HOW[p.mode]);
    return true;
  });
  view('select_circle', 'Circle Select', '원 선택', 'tool-circle', 'C', [given('x', 0), given('y', 0), int('radius', 'Radius', '반지름', 25, 1, 10000), WAIT, choice('mode', 'Mode', '방식', 'SET', ['SET', 'ADD', 'SUB'])], (v, p) => {
    if (p.wait_for_input) return v.start('select', { shape: 'circle', how: HOW[p.mode] });
    const y = v.size().h - p.y;
    v.region(Object.assign((s) => Math.hypot(s.x - p.x, s.y - y) <= p.radius, { middle: { x: p.x, y } }), HOW[p.mode]);
    return true;
  });
  view('select_lasso', 'Lasso Select', '올가미 선택', 'tool-lasso', null, [any('path'), given('use_smooth_stroke', false), given('smooth_stroke_factor', 0.75), given('smooth_stroke_radius', 35), choice('mode', 'Mode', '방식', 'SET', MODES)], (v, p) => {
    const { h } = v.size();
    const path = (p.path ?? []).map((q) => { const [x, y] = Array.isArray(q) ? q : q.loc ?? [q.x, q.y]; return [x, h - y]; });
    if (path.length < 3) return v.start('select', { shape: 'lasso', how: HOW[p.mode], steady: p.use_smooth_stroke ? { factor: p.smooth_stroke_factor, radius: p.smooth_stroke_radius } : null });
    v.region((s) => insideLasso(path, s.x, s.y), HOW[p.mode]);
    return true;
  });
  view('select_menu', 'Choose What Is Under the Pointer', '포인터 아래에서 고르기', 'select-menu', 'Alt+Click', [given('name', ''), ...PICK()], (v, p, ctx) => {
    if (!p.name) return v.start('select_menu', { how: howOf(p) });
    const obj = ctx.doc.objects.find((o) => o.name === p.name);
    if (!obj || !v.shows(obj)) return false;
    selectOne(ctx.doc, obj, howOf(p));
    return true;
  }, (ctx) => ctx.doc.mode === 'OBJECT');
  view('bone_select_menu', 'Choose a Bone Under the Pointer', '포인터 아래의 본 고르기', 'bone', 'Alt+Click', [given('name', ''), ...PICK()], (v, p, ctx) => {
    if (!p.name) return v.start('bone_menu', { how: howOf(p) });
    const arm = activeObject(ctx.doc).data;
    const i = arm.bones.findIndex((b) => b.name === p.name);
    if (i < 0) return false;
    v.pickBone(i, howOf(p));
    return true;
  }, (ctx) => activeObject(ctx.doc)?.type === 'ARMATURE' && ['EDIT', 'POSE'].includes(ctx.doc.mode));
  view('object_mode_pie_or_toggle', 'Mode Menu', '모드 메뉴', 'object', 'Ctrl+Tab', [], (v) => v.start('mode_pie'), (ctx) => Boolean(activeObject(ctx.doc)));

  // ─────────────── the region that is rendered

  const doc = (id, en, ko, icon, key, props, poll, exec, more = {}) => register({ id: `view3d.${id}`, en, ko, icon, key, props, poll: poll ?? undefined, exec: (ctx, p) => (exec(ctx, p) === false ? 'CANCELLED' : undefined), ...more });
  doc('render_border', 'Render Region', '렌더 영역', 'render-region', 'Ctrl+B', [...RECT(), any('border')], null, (ctx, p) => {
    const v = ctx.view3d;
    if (!p.border) {
      if (!v) return false;
      const box = boxOf(ctx, p);
      if (!box) { v.start('render_border'); return false; }
      // Beside the camera's view it is this view alone that draws no more than the region.
      if (!v.get().camView) { const { w, h } = v.size(); v.state.region = { x0: box.x0 / w, x1: box.x1 / w, y0: 1 - box.y1 / h, y1: 1 - box.y0 / h }; v.refresh(); return false; }
      p.border = v.regionOf(box);
      Object.assign(p, { xmin: 0, xmax: 0, ymin: 0, ymax: 0 });
    }
    const [x0, y0, x1, y1] = p.border.map((c) => Math.max(0, Math.min(1, c)));
    // What lies wholly outside the picture is no region: it takes the one there was away.
    if (!(x1 - x0 > 1e-6 && y1 - y0 > 1e-6)) { ctx.doc.render.useBorder = false; return true; }
    Object.assign(ctx.doc.render, { useBorder: true, border: { x0, y0, x1, y1 } });
    return true;
  });
  doc('clear_render_border', 'Clear Render Region', '렌더 영역 지우기', 'close', 'Ctrl+Alt+B', [], (ctx) => Boolean(ctx.doc.render.useBorder || ctx.view3d?.state.region), (ctx) => { const v = ctx.view3d; if (v?.state.region) { delete v.state.region; v.refresh(); } Object.assign(ctx.doc.render, { useBorder: false, border: { x0: 0, y0: 0, x1: 1, y1: 1 } }); });

  // ─────────────── cameras

  doc('camera_to_view', 'Camera to View', '카메라를 지금 보기로', 'camera-view', 'Ctrl+Alt+Numpad 0', [any('view')], (ctx) => Boolean(sceneCamera(ctx.doc)) && has(ctx) && !ctx.view3d.get().camView, (ctx, p) => {
    p.view ??= ctx.view3d.get();
    const m = math.eyeMatrix(p.view);
    placeAt(ctx.doc, sceneCamera(ctx.doc), new Vector3().setFromMatrixPosition(m).toArray(), new Quaternion().setFromRotationMatrix(m));
    ctx.view3d?.set({ camView: true });
  });
  doc('camera_to_view_selected', 'Camera Fit to Selected', '선택이 카메라에 꽉 차게', 'camera-fit', null, [], (ctx) => Boolean(sceneCamera(ctx.doc)) && ctx.doc.selected.some((id) => id !== ctx.doc.activeCamera), (ctx) => {
    const cam = sceneCamera(ctx.doc);
    const turn = new Quaternion().setFromRotationMatrix(new Matrix4().extractRotation(worldMatrix(ctx.doc, cam)));
    const to = math.cameraAround(cam.data, turn, pointsSeen(ctx.doc, selectedObjects(ctx.doc).filter((o) => o !== cam)), ctx.doc.render.width, ctx.doc.render.height);
    if (!to) return false;
    placeAt(ctx.doc, cam, to.position, turn);
    if (to.scale) cam.data.orthoScale = to.scale;
    return true;
  });
  doc('object_as_camera', 'Set Active Object as Camera', '활성 오브젝트를 카메라로', 'camera', 'Ctrl+Numpad 0', [], (ctx) => Boolean(activeObject(ctx.doc)), (ctx) => { ctx.doc.activeCamera = ctx.doc.activeId; ctx.view3d?.set({ camView: true }); });
  doc('camera_background_image_add', 'Add Camera Background Image', '카메라 배경 이미지 추가', 'add', null, [given('filepath', ''), given('relative_path', true), given('name', ''), given('session_uid', 0)], (ctx) => Boolean(sceneCamera(ctx.doc)), (ctx, p) => {
    const image = p.name ? ctx.doc.images.find((x) => x.name === p.name) : ctx.doc.images.at(-1);
    if (p.name && !image) return false;
    const { data } = sceneCamera(ctx.doc);
    data.backgrounds = [...(data.backgrounds ?? []), { source: 'IMAGE', image: image?.id ?? null, offset: [0, 0], show: true }];
    data.showBackgrounds = true;
    return true;
  });
  doc('camera_background_image_remove', 'Remove Camera Background Image', '카메라 배경 이미지 제거', 'delete', null, [int('index', 'Index', '순서', 0, 0)], (ctx) => Boolean(sceneCamera(ctx.doc)?.data.backgrounds?.length), (ctx, p) => {
    const { data } = sceneCamera(ctx.doc);
    if (!data.backgrounds[p.index]) return false;
    data.backgrounds = data.backgrounds.filter((_, k) => k !== p.index);
    return true;
  });

  // ─────────────── the 3D cursor, worlds, copies

  doc('cursor3d', 'Set 3D Cursor', '3D 커서 놓기', 'tool-cursor', 'Shift+Right', [bool('use_depth', 'Surface Project', '표면에 붙이기', true), choice('orientation', 'Orientation', '방향', 'VIEW', ['NONE', 'VIEW', 'XFORM', 'GEOM']), any('at')], null, (ctx, p) => {
    const v = ctx.view3d;
    if (!p.at) {
      if (!v) return false;
      const { x, y } = v.mouse();
      const hit = p.use_depth ? v.hit(x, y) : null;
      p.at = { point: hit?.point ?? v.plane(x, y, ctx.doc.cursor), normal: hit?.normal ?? null, view: ctx.viewAxes?.() ?? null };
    }
    ctx.doc.cursor = [...p.at.point];
    const turn = p.orientation === 'VIEW' && p.at.view ? p.at.view : p.orientation === 'GEOM' && p.at.normal ? axesAlong(p.at.normal) : p.orientation === 'XFORM' ? ctx.orientationAxes?.() : null;
    if (turn) { const e = eulerOf(turn); if (e.some((a) => Math.abs(a) > 1e-9)) ctx.doc.cursorRotation = e; else delete ctx.doc.cursorRotation; }
    return true;
  });
  doc('drop_world', 'Use World', '월드 사용', 'world', null, [given('name', ''), given('session_uid', 0)], null, (ctx, p) => { const w = worldsOf(ctx.doc).find((x) => x.name === p.name); if (!w) return false; ctx.doc.world = w; return true; });
  register({ id: 'view3d.copybuffer', en: 'Copy Objects', ko: '오브젝트 복사', icon: 'copy', key: 'Ctrl+C', undo: false, poll: (ctx) => ctx.doc.mode === 'OBJECT' && ctx.doc.selected.length > 0,
    exec: (ctx) => { const pack = packBlocks(ctx.doc, selectedObjects(ctx.doc).map((o) => ['OBJECT', o])); if (!pack) return 'CANCELLED'; ctx.idClipboard = structuredClone(pack); return undefined; } });
  doc('pastebuffer', 'Paste Objects', '오브젝트 붙여넣기', 'paste', 'Ctrl+V', [bool('autoselect', 'Select', '붙인 것 선택', true), bool('active_collection', 'Active Collection', '활성 컬렉션에', true)], (ctx) => ctx.doc.mode === 'OBJECT' && Boolean(ctx.idClipboard?.picked?.some(([kind]) => kind === 'OBJECT')), (ctx, p) => {
    const before = new Set(ctx.doc.objects);
    const chosen = [...ctx.doc.selected];
    const [activeId, collection] = [ctx.doc.activeId, ctx.doc.activeCollection];
    const picked = unpackBlocks(ctx.doc, ctx.idClipboard).filter(([kind]) => kind === 'OBJECT').map(([, o]) => o);
    const wanted = new Set(picked);
    for (const o of ctx.doc.objects) if (!before.has(o)) { if (!wanted.has(o) && !usedBy(ctx.doc, o, wanted)) removeObject(ctx.doc, o.id); else if (!p.active_collection) o.collection = 'col_root'; }
    ctx.doc.activeCollection = collection;
    ctx.doc.selected = p.autoselect ? picked.map((o) => o.id) : chosen;
    ctx.doc.activeId = getObject(ctx.doc, activeId)?.id ?? picked[0]?.id ?? null;
    return picked.length > 0;
  });

  // ─────────────── rulers

  doc('ruler_add', 'Add Ruler', '줄자 추가', 'ruler', null, [vec('start', 'Start', '시작'), vec('end', 'End', '끝', [1, 0, 0]), any('middle')], null, (ctx, p) => { const { doc: d } = ctx; d.rulers = [...(d.rulers ?? []), { points: [[...p.start], ...(p.middle ? [[...p.middle]] : []), [...p.end]] }]; d.activeRuler = d.rulers.length - 1; });
  doc('ruler_remove', 'Remove Ruler', '줄자 제거', 'delete', 'X', [given('index', -1)], (ctx) => Boolean(ctx.doc.rulers?.length), (ctx, p) => {
    const i = p.index >= 0 ? p.index : ctx.doc.activeRuler ?? ctx.doc.rulers.length - 1;
    if (!ctx.doc.rulers[i]) return false;
    p.index = i;
    ctx.doc.rulers = ctx.doc.rulers.filter((_, k) => k !== i);
    ctx.doc.activeRuler = Math.min(i, ctx.doc.rulers.length - 1);
    return true;
  });

  // ─────────────── solids drawn on a surface

  const SOLIDS = { CUBE: 'cube', CYLINDER: 'cylinder', CONE: 'cone', SPHERE_UV: 'uv_sphere', SPHERE_ICO: 'ico_sphere' };
  const side = (name, en, ko) => choice(name, en, ko, 'EDGE', ['EDGE', 'CENTER']);
  const shape = (name, en, ko) => choice(name, en, ko, 'FREE', ['FREE', 'FIXED']);
  doc('interactive_add', 'Draw a Solid', '면 위에 그려 추가', 'draw-solid', null, [
    choice('primitive_type', 'Primitive', '도형', 'CUBE', Object.keys(SOLIDS)), side('plane_origin_base', 'Base Origin', '밑면 기준점'), side('plane_origin_depth', 'Depth Origin', '높이 기준점'), shape('plane_aspect_base', 'Base Aspect', '밑면 비율'), shape('plane_aspect_depth', 'Depth Aspect', '높이 비율'),
    WAIT, vec('center', 'Center', '중심'), vec('size', 'Size', '크기', [1, 1, 1]), any('axes'),
  ], (ctx) => ctx.doc.mode === 'OBJECT' || (ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH'), (ctx, p) => {
    if (p.wait_for_input && !p.axes) { ctx.view3d?.start('interactive_add', { type: p.primitive_type, base: p.plane_origin_base, depth: p.plane_origin_depth, fixedBase: p.plane_aspect_base === 'FIXED', fixedDepth: p.plane_aspect_depth === 'FIXED' }); return false; }
    const axes = p.axes ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const make = opOf(`mesh.primitive_${SOLIDS[p.primitive_type]}_add`);
    const size = { size: 1, radius: 0.5, depth: 1, height: 1, radius1: 0.5 };
    const props = {};
    for (const x of make.props ?? []) props[x.name] = x.name in size ? size[x.name] : typeof x.def === 'function' ? x.def() : structuredClone(x.def);
    const { doc: d } = ctx;
    if (d.mode === 'EDIT') {
      const target = activeObject(d);
      const first = target.data.verts.length;
      make.exec(ctx, { ...props, location: [0, 0, 0], rotation: [0, 0, 0] });
      // The new part, made at the world's middle, goes to where it was drawn.
      const world = worldMatrix(d, target);
      const m = world.clone().invert().multiply(new Matrix4().makeBasis(...axes.map((a, k) => new Vector3(...a).multiplyScalar(p.size[k]))).setPosition(...p.center)).multiply(world);
      const q = new Vector3();
      for (let i = first; i < target.data.verts.length; i++) target.data.verts[i] = q.set(...target.data.verts[i]).applyMatrix4(m).toArray();
      return true;
    }
    make.exec(ctx, { ...props, location: [...p.center] });
    const o = activeObject(d);
    Object.assign(o, { location: [...p.center], rotation: eulerOf(axes), scale: [...p.size] });
    return true;
  });

  // ─────────────── extruding straight into a drag

  const extrudes = (id, en, ko, icon, to) => doc(id, en, ko, icon, null, [num('value', 'Offset', '거리', 0, undefined, undefined, 0.1), ...(id === 'edit_mesh_extrude_move_normal' ? [bool('dissolve_and_intersect', 'Dissolve and Intersect', '용해하고 교차', false)] : [])], (ctx) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === 'MESH' && activeObject(ctx.doc).data.selV.length > 0, (ctx, p) => {
    const mesh = activeObject(ctx.doc).data;
    const [op, props] = to(ctx, p, mesh);
    const target = opOf(op);
    const full = {};
    for (const x of target.props ?? []) full[x.name] = typeof x.def === 'function' ? x.def() : structuredClone(x.def);
    return target.exec(ctx, { ...full, ...props }) !== 'CANCELLED';
  });
  const byMode = (ctx, mesh) => (mesh.selMode === 'vert' && !mesh.faces.some((f) => f.every((i) => mesh.selV.includes(i))) ? 'mesh.extrude_vertices_move' : 'mesh.extrude_edges_move');
  const faces = (mesh) => mesh.selMode === 'face' ? mesh.selF.length > 0 : mesh.faces.some((f) => f.every((i) => mesh.selV.includes(i)));
  const along = (ctx, d) => { const n = ctx.normalOfSelection?.() ?? normalOf(ctx.doc); return n.map((c) => c * d); };
  extrudes('edit_mesh_extrude_move_normal', 'Extrude Along Average Normal', '평균 노멀로 돌출', 'tool-extrude', (ctx, p, mesh) => (faces(mesh) ? (p.dissolve_and_intersect ? ['mesh.extrude_manifold', { value: along(ctx, p.value) }] : ['mesh.extrude_region', { offset: p.value }]) : [byMode(ctx, mesh), { value: along(ctx, p.value) }]));
  extrudes('edit_mesh_extrude_individual_move', 'Extrude Individual', '하나씩 돌출', 'extrude-individual', (ctx, p, mesh) => (faces(mesh) ? ['mesh.extrude_faces_move', { value: p.value }] : [byMode(ctx, mesh), { value: along(ctx, p.value) }]));
  extrudes('edit_mesh_extrude_manifold_normal', 'Extrude Manifold Along Normals', '다양체 노멀 돌출', 'extrude-manifold', (ctx, p, mesh) => (faces(mesh) ? ['mesh.extrude_manifold', { value: along(ctx, p.value) }] : [byMode(ctx, mesh), { value: along(ctx, p.value) }]));
  extrudes('edit_mesh_extrude_move_shrink_fatten', 'Extrude Along Own Normals', '각자의 노멀로 돌출', 'extrude-normals', (ctx, p, mesh) => (faces(mesh) ? ['mesh.extrude_region_shrink_fatten', { value: p.value }] : [byMode(ctx, mesh), { value: along(ctx, p.value) }]));
}

function angle(name) { return { ...num(name, 'Angle', '각도', 0, undefined, undefined, 5), radians: true }; }

/** The average normal of the selected faces in the world; straight up without any. */
export function normalOf(doc) {
  const obj = activeObject(doc);
  const mesh = obj.data;
  const on = new Set(mesh.selV);
  const sum = new Vector3();
  const [a, b] = [new Vector3(), new Vector3()];
  for (const [i, f] of mesh.faces.entries()) {
    if (mesh.selMode === 'face' ? !mesh.selF.includes(i) : !f.every((v) => on.has(v))) continue;
    const n = new Vector3();
    for (let k = 0; k < f.length; k++) n.add(a.fromArray(mesh.verts[f[k]]).cross(b.fromArray(mesh.verts[f[(k + 1) % f.length]])));
    sum.add(n.normalize());
  }
  if (sum.lengthSq() < 1e-12) return [0, 0, 1];
  const t = new Matrix4().copy(worldMatrix(doc, obj)).invert().transpose();
  return sum.transformDirection(t).toArray();
}
/** Right-handed axes whose Z is the given direction. */
export function axesAlong(normal) {
  const z = new Vector3(...normal).normalize();
  const x = new Vector3(0, 0, 1).cross(z);
  if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
  x.normalize();
  return [x.toArray(), z.clone().cross(x).toArray(), z.toArray()];
}
/** Axes as XYZ angles in degrees. */
export function eulerOf(axes) {
  const [x, y, z] = axes;
  const m = Math.hypot(x[0], x[1]);
  const e = m > 1e-6 ? [Math.atan2(y[2], z[2]), Math.atan2(-x[2], m), Math.atan2(x[1], x[0])] : [Math.atan2(-z[1], y[1]), Math.atan2(-x[2], m), 0];
  return e.map((a) => a / DEG + 0);
}
function selectOne(doc, obj, how) {
  const on = doc.selected.includes(obj.id);
  const gone = how === 'sub' || (how === 'toggle' && on && doc.activeId === obj.id);
  if (gone) { doc.selected = doc.selected.filter((id) => id !== obj.id); return; }
  doc.selected = how === 'set' ? [obj.id] : [...doc.selected.filter((id) => id !== obj.id), obj.id];
  doc.activeId = obj.id;
}
/** Whether pasted things need an object that came along without being copied itself: a parent that is gone, or a modifier's target. */
function usedBy(doc, obj, wanted) {
  const text = [...wanted].map((o) => JSON.stringify({ ...o, parent: null, data: null })).join();
  return text.includes(JSON.stringify(obj.id));
}

/** Ready-made clays for solid shading: light from the upper left, colour from dark to light, and a shine. */
export const MATCAPS = {
  clay: { en: 'Clay', ko: '점토', dark: [0.16, 0.09, 0.07], mid: [0.62, 0.42, 0.33], light: [0.95, 0.84, 0.76], shine: 0.15, size: 12 },
  ceramic: { en: 'Ceramic', ko: '도자기', dark: [0.2, 0.22, 0.26], mid: [0.72, 0.74, 0.78], light: [1, 1, 1], shine: 0.8, size: 60 },
  metal: { en: 'Metal', ko: '금속', dark: [0.03, 0.03, 0.04], mid: [0.35, 0.37, 0.4], light: [0.85, 0.88, 0.92], shine: 1, size: 25 },
  jade: { en: 'Jade', ko: '옥', dark: [0.02, 0.12, 0.08], mid: [0.2, 0.6, 0.42], light: [0.75, 0.97, 0.82], shine: 0.6, size: 40 },
  red: { en: 'Red Wax', ko: '붉은 왁스', dark: [0.12, 0.01, 0.01], mid: [0.58, 0.12, 0.08], light: [0.96, 0.55, 0.42], shine: 0.5, size: 30 },
  normals: { en: 'Directions', ko: '방향 색', normals: true },
};

/** Nodes for whatever the panel shows: the world, the active lamp or the active material. */
function registerShadingUse(register, opOf) {
  const which = (ctx) => (ctx.panelTab === 'world' ? 'world' : activeObject(ctx.doc)?.type === 'LIGHT' ? 'light' : 'material');
  register({
    id: 'cycles.use_shading_nodes', en: 'Use Nodes', ko: '노드 사용', icon: 'ed-node', props: [given('on')], poll: (ctx) => { const op = opOf(`${which(ctx)}.use_nodes`); return !op.poll || Boolean(op.poll(ctx)); },
    exec: (ctx, p) => opOf(`${['world', 'light', 'material'].includes(p.on) ? p.on : which(ctx)}.use_nodes`).exec(ctx, {}),
  });
}
