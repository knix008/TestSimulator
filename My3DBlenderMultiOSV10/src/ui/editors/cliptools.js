// The Movie Clip Editor's menus and keys, and its operators that need the window: frames decoded ahead, clips read anew, proxies, and
// pictures taken from plane tracks. They work a frame at a time; Esc stops them.
import { clipById, clipFrameAt, clipLength } from '../../core/clipops.js';
import { getOp } from '../../core/ops.js';
import { MASK_HANDLES } from '../../core/mask.js';
import { freeName, given } from '../../core/opprops.js';
import { addPicture } from '../../core/strokeops.js';
import { TRACK_GROUPS, planePicture, presetList } from '../../core/trackops.js';
import { CAMERA_OBJECT, wholeClip } from '../../core/trackobjects.js';
import { askOp } from '../askop.js';
import { clipFrame, forgetClip, heldClipFrame, roomForFrames } from '../clipframes.js';
import { buildClipProxies, clipProxySettings, deleteClipProxies } from '../clipproxies.js';
import { enumName, nameOf, t } from '../i18n.js';
import { startClipJob } from './cliptrack.js';

const IMAGE = /^data:image\//;
/** The presets that come with the program, in the language shown; sensor sizes are called the same everywhere. */
export const presetName = (name) => ({ Default: t('Default', '기본'), 'Blurry Footage': t('Blurry Footage', '흐린 영상'), 'Fast Motion': t('Fast Motion', '빠른 움직임'), Planar: t('Planar', '평면'), 'Far Plane': t('Far Plane', '원경'), 'Near Plane': t('Near Plane', '근경'), Object: t('Object', '오브젝트') }[name] ?? name);

// ─────────────── the editor that operators work in
let current = null;
/** The editor the pointer was in last is the one operators see as ctx.clipView(). */
export const useClipView = (view) => { current = view; };
export const leaveClipView = (view) => { if (current === view) current = null; };

export function registerClipTools(app, register) {
  const { ctx } = app;
  ctx.clipView = () => current ?? app.editorsOf('clip')[0]?.view ?? null;
  ctx.clipPresets = app.settings?.clipPresets && typeof app.settings.clipPresets === 'object' ? app.settings.clipPresets : {};
  ctx.keepClipPresets = (all) => { app.settings.clipPresets = all; app.saveSettings?.(); app.invalidate(); };
  const CLIP = given('clip', null, 'string');
  const whole = (p) => wholeClip(clipById(app.doc, p?.clip));
  const here = () => Boolean(clipById(app.doc));
  const op = (id, en, ko, icon, poll, exec, props = []) => register({ id, en, ko, icon, undo: false, poll, props: [CLIP, ...props], exec: (_, p) => { exec(p); } });

  op('clip.prefetch', 'Prefetch Frames', '프레임 미리 읽기', 'history', here, (p) => prefetchClip(app, whole(p)));
  op('clip.reload', 'Reload Clip', '클립 다시 읽기', 'refresh', here, (p) => reloadClip(app, whole(p)));
  op('clip.rebuild_proxy', 'Rebuild Proxy', '프록시 만들기', 'proxy', here, (p) => {
    const clip = whole(p);
    const wish = { ...clipProxySettings(clip), ...(p.size ? { sizes: [Number(p.size)] } : {}) };
    return startClipJob(app, async (job) => {
      const count = await buildClipProxies(app, { ...clip, proxy: wish }, { stopped: () => job.stop, onFrame: (n, of) => app.status(t(`Making proxies: frame ${n} of ${of} (Esc stops)`, `프록시 만드는 중: ${of}프레임 중 ${n} (Esc로 중지)`)) });
      app.status(job.stop ? t('Stopped', '중지했습니다') : count ? t(`${count} proxies made`, `프록시 ${count}개를 만들었습니다`) : t('The proxies are there already', '프록시가 이미 있습니다'));
      return count;
    });
  }, [given('size', null, 'string')]);
  op('clip.delete_proxy', 'Delete Proxy', '프록시 삭제', 'delete', here, (p) => startClipJob(app, async () => { const count = await deleteClipProxies(app, whole(p)); app.status(count ? t(`${count} proxies deleted`, `프록시 ${count}개를 삭제했습니다`) : t('This clip has no proxies', '이 클립에는 프록시가 없습니다')); return count; }));

  const planeHere = () => { const clip = clipById(app.doc); return clip && ((clip.planes ?? []).find((x) => x.id === clip.activePlane) ?? clip.planes?.[0]) || null; };
  const withCorners = () => { const clip = clipById(app.doc); return Boolean(planeHere()?.corners[clipFrameAt(clip, app.doc.frame)]); };
  const cut = (done) => startClipJob(app, async () => {
    const { doc } = app;
    const clip = clipById(doc);
    const plane = planeHere();
    const n = clipFrameAt(clip, doc.frame);
    const picture = plane?.corners[n] && await clipFrame(clip, n);
    if (!picture || app.doc !== doc) return 0;
    const { width, height, rgba } = planePicture(picture, plane.corners[n]);
    done(plane, { width, height, rgba });
    return 1;
  });
  op('clip.new_image_from_plane_marker', 'New Image from Plane', '평면에서 새 이미지', 'image', withCorners, () => cut((plane, buffer) => {
    plane.image = addPicture(app.ctx, freeName(app.doc.images.map((i) => i.name), plane.name), buffer).id;
    app.commit(t('New Image from Plane', '평면에서 새 이미지'));
  }));
  op('clip.update_image_from_plane_marker', 'Update Image from Plane', '평면에서 이미지 갱신', 'refresh', () => withCorners() && app.doc.images.some((i) => i.id === planeHere().image), () => cut((plane, buffer) => {
    const image = app.doc.images.find((i) => i.id === plane.image);
    const dataUrl = app.ctx.encodeImage(buffer);
    if (!IMAGE.test(dataUrl)) return;
    Object.assign(image, { dataUrl, width: buffer.width, height: buffer.height });
    app.images[image.id] = { src: dataUrl, ...buffer, version: (app.images[image.id]?.version ?? 0) + 1 };
    app.commit(t('Update Image from Plane', '평면에서 이미지 갱신'));
  }));
}

/** Decodes frames from the current one on to the end, then those before it, as long as there is room for them. */
export const prefetchClip = (app, clip) => startClipJob(app, async (job) => {
  const { doc } = app;
  const [from, count] = [Math.max(0, Math.min(clipLength(clip) - 1, clipFrameAt(clip, doc.frame))), clipLength(clip)];
  const order = [...Array.from({ length: count - from }, (_, i) => from + i), ...Array.from({ length: from }, (_, i) => from - 1 - i)].slice(0, roomForFrames(clip));
  let read = 0;
  let shown = performance.now();
  for (const [i, n] of order.entries()) {
    if (job.stop || app.doc !== doc) break;
    if (!heldClipFrame(clip, n)) { await clipFrame(clip, n); read++; }
    if (performance.now() - shown > 90) { shown = performance.now(); app.status(t(`Prefetching: ${i + 1} of ${order.length} (Esc stops)`, `미리 읽는 중: ${order.length}개 중 ${i + 1} (Esc로 중지)`)); app.invalidate(); await new Promise((done) => { setTimeout(done); }); }
  }
  app.status(t(`${read} frames read ahead`, `프레임 ${read}개를 미리 읽었습니다`));
  return read;
});

/** Reads a clip anew: its size and length as they are in what was opened, and every frame. */
export const reloadClip = (app, clip) => startClipJob(app, async () => {
  forgetClip(clip);
  const was = [clip.width, clip.height, clip.length].join();
  if (clip.kind === 'VIDEO') {
    const video = Object.assign(document.createElement('video'), { src: clip.dataUrl, muted: true });
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error(t('This video cannot be read', '이 동영상을 읽을 수 없습니다'))); });
    Object.assign(clip, { width: video.videoWidth, height: video.videoHeight, length: Math.max(1, Math.floor(video.duration * (clip.fps || 24))) });
    video.removeAttribute('src');
  } else { const first = await clipFrame(clip, 0); if (first) Object.assign(clip, { width: first.width, height: first.height }); }
  if (was !== [clip.width, clip.height, clip.length].join()) app.commit(t('Reload Clip', '클립 다시 읽기'));
  app.status(t('The clip was read anew', '클립을 다시 읽었습니다'));
  return 1;
});

// ─────────────── menus
/** `editor`: { state, middle(): { x, y }, cursorMenu… } of the editor the menus belong to. */
export function clipMenus(app, { state, middle, solve }) {
  const item = (id, props, shortcut, label, icon) => { const op = getOp(id); return { label: label ?? nameOf(op), icon: icon ?? op.icon, shortcut, op: id, disabled: !app.canRun(id), onClick: () => app.op(id, props ?? {}) }; };
  const ask = (id, shortcut, label) => ({ ...item(id, {}, shortcut, `${label ?? nameOf(getOp(id))}…`), onClick: () => askOp(app, id, { height: 260 }) });
  const sub = (label, icon, items) => ({ label, icon, items });
  const flip = (key, label, icon, shortcut) => ({ label, icon, shortcut, checked: Boolean(state[key]), onClick: () => { state[key] = !state[key]; app.invalidate(); } });
  const here = () => clipById(app.doc);

  const view = () => [
    item('clip.view_all', {}, 'Home'), item('clip.view_all', { fit_view: true }, 'F', t('Fit in View', '화면에 맞추기')), item('clip.view_selected', {}, 'Num .'), item('clip.view_center_cursor', {}),
    null,
    item('clip.view_zoom_in', {}, 'Num +'), item('clip.view_zoom_out', {}, 'Num -'), item('clip.view_zoom', {}, 'Ctrl Middle Drag'), item('clip.view_pan', {}, 'Middle Drag'),
    sub(t('Zoom', '배율'), 'search', [[8, 'Ctrl Num 8'], [4, 'Ctrl Num 4'], [2, 'Ctrl Num 2'], [1, 'Num 1'], [0.5, 'Num 2'], [0.25, 'Num 4'], [0.125, 'Num 8']].map(([ratio, key]) => item('clip.view_zoom_ratio', { ratio }, key, ratio >= 1 ? `${ratio}:1` : `1:${1 / ratio}`))),
    null,
    ...(state.mode === 'TRACK' ? [flip('showDisabled', t('Show Disabled', '꺼진 마커 표시'), 'eye', 'Alt D'), flip('showSearch', t('Show Search Area', '검색 영역 표시'), 'tool-box', 'Alt S')] : []),
    flip('showPicture', t('Show Footage', '영상 표시'), 'image', 'M'), { ...item('clip.lock_selection_toggle', {}, state.mode === 'TRACK' ? 'L' : undefined), checked: Boolean(state.lockSelection) }, flip('showStrip', t('Show Frame Strip', '프레임 띠 표시'), 'ed-timeline'),
  ];
  const clipMenu = () => [
    item('clip.open', {}, 'Alt O'), item('clip.open_sequence', {}), item('clip.find_files', {}), item('clip.reload', {}), item('clip.prefetch', {}, 'P'),
    null,
    item('clip.rebuild_proxy', {}), item('clip.delete_proxy', {}),
    null,
    item('clip.set_scene_frames', {}), item('clip.set_active_clip', {}), item('clip.set_viewport_background', {}), item('clip.setup_tracking_scene', {}),
  ];
  const grouped = () => TRACK_GROUPS.map((group) => ({ ...item('clip.select_grouped', { group }, undefined, enumName(group), { KEYFRAMED: 'keyframe', ESTIMATED: 'search', TRACKED: 'track', LOCKED: 'lock', DISABLED: 'eye-off', COLOR: 'color', FAILED: 'close' }[group]) }));
  const select = () => [
    item('clip.select_all', { action: 'SELECT' }, 'A'), item('clip.select_all', { action: 'DESELECT' }, 'Alt A', t('Select None', '선택 해제'), 'select-none'), item('clip.select_all', { action: 'INVERT' }, 'Ctrl I', t('Invert Selection', '선택 반전'), 'select-invert'),
    null,
    item('clip.select_box', {}, 'B'), item('clip.select_circle', {}, 'C'), item('clip.select_lasso', {}, 'Ctrl Alt Drag'), sub(t('Select Grouped', '그룹으로 선택'), 'select-similar', grouped),
    null,
    item('clip.stabilize_2d_select', {}), item('clip.stabilize_2d_rotation_select', {}),
  ];
  const path = () => [['UPTO', 'Shift T', t('Before This Frame', '이 프레임 이전')], ['REMAINED', 'Alt T', t('After This Frame', '이 프레임 이후')], ['ALL', 'Alt Shift T', t('All but This Marker', '이 마커만 남기기')]].map(([action, key, label]) => item('clip.clear_track_path', { action }, key, label));
  const following = () => [
    item('clip.track_markers', {}, 'Ctrl T', t('Track Forward', '앞으로 추적')), item('clip.track_markers', { backwards: true }, 'Ctrl Shift T', t('Track Backward', '뒤로 추적'), 'prev'),
    item('clip.track_markers', { action: 'STEP' }, 'Alt →', t('One Frame Forward', '한 프레임 앞으로')), item('clip.track_markers', { action: 'STEP', backwards: true }, 'Alt ←', t('One Frame Backward', '한 프레임 뒤로'), 'prev'),
    null,
    item('clip.refine_markers', {}), item('clip.refine_markers', { backwards: true }, undefined, t('Refine Backwards', '거꾸로 다듬기')), sub(t('Clear Path', '경로 지우기'), 'remove', path),
    null,
    sub(t('Areas', '영역'), 'tool-lasso', areas),
    null,
    ...[['PATHSTART', 'Shift ←', t('To the Path\'s Start', '경로 시작으로'), 'first'], ['PATHEND', 'Shift →', t('To the Path\'s End', '경로 끝으로'), 'last'], ['FAILEDPREV', 'Shift Alt ←', t('To the Failed Frame Before', '이전 실패 프레임으로'), 'prev'], ['FAILNEXT', 'Shift Alt →', t('To the Next Failed Frame', '다음 실패 프레임으로'), 'next']].map(([position, key, label, icon]) => item('clip.frame_jump', { position }, key, label, icon)),
  ];
  const areas = () => [
    item('clip.area_draw', { to: 'TRACK' }, undefined, t('Draw round the Markers', '마커 둘레에 그리기')), item('clip.area_draw', { to: 'CLIP' }, undefined, t('Draw over the Clip', '클립 위에 그리기'), 'tool-box'),
    item('clip.area_clear', { to: 'TRACK' }, undefined, t('Clear the Markers\' Areas', '마커의 영역 지우기')), item('clip.area_clear', { to: 'CLIP' }, undefined, t('Clear the Clip\'s Areas', '클립의 영역 지우기'), 'delete'),
  ];
  const transform = (poll) => [['MOVE', 'G', t('Move', '이동'), 'tool-move'], ['SCALE', 'S', t('Scale', '크기'), 'tool-scale'], ['ROTATE', 'R', t('Rotate', '회전'), 'tool-rotate']].map(([mode, key, label, icon]) => ({ label, icon, shortcut: key, disabled: !app.canRun(poll), onClick: () => app.ctx.clipView()?.start(mode, {}) }));
  const colors = () => [
    item('clip.track_copy_color', {}),
    null,
    ...presetList(app.ctx, 'COLOR').map((x) => item('clip.preset_apply', { kind: 'COLOR', name: x.name }, undefined, presetName(x.name))),
  ];
  const edit = () => [
    ...transform('clip.slide_marker'),
    null,
    item('clip.copy_tracks', {}, 'Ctrl C'), item('clip.paste_tracks', {}, 'Ctrl V'), item('clip.track_settings_to_track', {}), item('clip.track_settings_as_default', {}), sub(t('Track Color', '트랙 색'), 'color', colors),
    null,
    item('clip.join_tracks', { active: here()?.activeTrack }, 'Ctrl J'), ask('clip.average_tracks'), ask('clip.clean_tracks'), ask('clip.filter_tracks'),
    null,
    item('clip.keyframe_insert', {}, 'I'), item('clip.keyframe_delete', {}, 'Alt I'), sub(t('Markers', '마커'), 'marker', [item('clip.disable_markers', { action: 'TOGGLE' }, 'Shift D', t('Switch On or Off', '켜기/끄기 전환')), item('clip.disable_markers', { action: 'ENABLE' }, undefined, t('Enable', '켜기')), item('clip.disable_markers', { action: 'DISABLE' }, undefined, t('Disable', '끄기'), 'eye-off')]),
    sub(t('Show and Lock', '표시와 잠금'), 'lock', [item('clip.hide_tracks', {}, 'H'), item('clip.hide_tracks', { unselected: true }, 'Shift H', t('Hide Unselected', '선택 안 한 것 숨기기')), item('clip.hide_tracks_clear', {}, 'Alt H'), item('clip.lock_tracks', { action: 'LOCK' }, 'Ctrl L', undefined, 'lock'), item('clip.lock_tracks', { action: 'UNLOCK' }, 'Alt L', t('Unlock Tracks', '트랙 잠금 해제'), 'unlock')]),
    null,
    item('clip.delete_marker', {}, 'Shift X'), item('clip.delete_track', {}, 'X'),
  ];
  const solving = () => [
    { ...item('clip.solve_camera', {}), onClick: solve }, item('clip.clear_solution', {}), item('clip.set_solver_keyframe', { which: 'A' }, 'Q', t('Set Keyframe A', '키프레임 A로')), item('clip.set_solver_keyframe', { which: 'B' }, 'E', t('Set Keyframe B', '키프레임 B로')),
    null,
    item('clip.set_origin', {}), item('clip.set_plane', { plane: 'GROUND' }), item('clip.set_plane', { plane: 'WALL' }, undefined, t('Set Wall', '벽 설정')), item('clip.set_axis', { axis: 'X' }, undefined, t('Set X Axis', 'X축 설정')), item('clip.set_axis', { axis: 'Y' }, undefined, t('Set Y Axis', 'Y축 설정')),
    ask('clip.set_scale'), ask('clip.apply_solution_scale'), ask('clip.set_solution_scale'),
    null,
    item('clip.track_to_empty', {}), item('clip.bundles_to_mesh', {}), item('clip.constraint_to_fcurve', {}),
  ];
  const objects = () => { const clip = wholeClip(here()); return [item('clip.tracking_object_new', {}), item('clip.tracking_object_remove', {}), null, ...[CAMERA_OBJECT, ...(clip?.objects ?? []).map((o) => o.name)].map((name, i) => ({ ...item('clip.tracking_object_select', { name }, undefined, i ? name : t('Camera', '카메라'), i ? 'object' : 'camera'), checked: i ? clip.objects[i - 1].id === clip.activeObject : !clip?.activeObject }))]; };
  const planes = () => [item('clip.create_plane_track', {}), item('clip.slide_plane_marker', {}), item('clip.new_image_from_plane_marker', {}), item('clip.update_image_from_plane_marker', {}), null, item('clip.delete_plane_track', {})];
  const stabilizing = () => [item('clip.stabilize_2d_add', {}), item('clip.stabilize_2d_remove', {}), null, item('clip.stabilize_2d_rotation_add', {}), item('clip.stabilize_2d_rotation_remove', {})];
  const track = () => [
    sub(t('View', '보기'), 'eye', view), sub(t('Clip', '클립'), 'ed-clip', clipMenu), sub(t('Select', '선택'), 'tool-select', select),
    sub(t('Add', '추가'), 'add', () => [{ ...item('clip.add_marker_move', {}, 'Ctrl Click', t('Marker', '마커'), 'marker') }, item('clip.add_marker', { location: [middle().x, 1 - middle().y] }, undefined, t('Marker in the Middle', '가운데에 마커')), ask('clip.detect_features')]),
    null,
    sub(t('Track', '추적'), 'next', following), sub(t('Edit', '편집'), 'tool', edit), sub(t('Tracking Objects', '추적 오브젝트'), 'object', objects), sub(t('Plane Tracks', '평면 트랙'), 'prim-plane', planes), sub(t('Stabilization', '안정화'), 'hand', stabilizing), sub(t('Reconstruction', '재구성'), 'camera-render', solving),
  ];
  const graph = () => [
    item('clip.graph_view_all', {}, 'Home'), item('clip.graph_center_current_frame', {}, 'Num 0'), flip('lockTime', t('Lock to Time Cursor', '시간 커서에 고정'), 'lock', 'L'),
    null,
    item('clip.graph_select_all_markers', { action: 'SELECT' }, 'A'), item('clip.graph_select_all_markers', { action: 'DESELECT' }, 'Alt A', t('Select None', '선택 해제'), 'select-none'), item('clip.graph_select_all_markers', { action: 'INVERT' }, 'Ctrl I', t('Invert Selection', '선택 반전'), 'select-invert'), item('clip.graph_select_box', {}, 'B'),
    null,
    item('clip.graph_disable_markers', { action: 'TOGGLE' }, 'Shift D'), item('clip.graph_delete_knot', {}, 'Shift X'), item('clip.graph_delete_curve', {}, 'X'),
  ];
  const dopesheet = () => [item('clip.dopesheet_view_all', {}, 'Home'), item('clip.graph_center_current_frame', {}, 'Num 0'), flip('lockTime', t('Lock to Time Cursor', '시간 커서에 고정'), 'lock', 'L'), null, item('clip.select_all', { action: 'SELECT' }, 'A'), item('clip.lock_tracks', { action: 'TOGGLE' }, undefined, t('Lock or Unlock', '잠금 전환'), 'lock'), item('clip.delete_track', {}, 'X')];

  // ─────────────── masks
  const addMask = () => [
    item('mask.new', {}, 'Alt N'), item('mask.layer_new', {}),
    null,
    item('mask.add_vertex_slide', {}, 'Ctrl Click', t('Point', '점')), item('mask.add_feather_vertex_slide', {}, 'Ctrl Shift Click', t('Feather Point', '페더 점')),
    item('mask.primitive_circle_add', {}, undefined, t('Circle', '원')), item('mask.primitive_square_add', {}, undefined, t('Square', '사각형')),
  ];
  const handles = () => MASK_HANDLES.map((type) => item('mask.handle_type_set', { type }, undefined, { AUTO: t('Automatic', '자동'), VECTOR: t('Straight', '직선'), ALIGNED: t('Aligned as One', '하나로 정렬'), ALIGNED_DOUBLESIDE: t('Aligned', '정렬'), FREE: t('Free', '자유') }[type], { AUTO: 'handle-auto', VECTOR: 'handle-vector', ALIGNED: 'handle', ALIGNED_DOUBLESIDE: 'handle-align', FREE: 'handle-free' }[type]));
  const selectMask = () => [
    item('mask.select_all', { action: 'SELECT' }, 'A'), item('mask.select_all', { action: 'DESELECT' }, 'Alt A', t('Select None', '선택 해제'), 'select-none'), item('mask.select_all', { action: 'INVERT' }, 'Ctrl I', t('Invert Selection', '선택 반전'), 'select-invert'),
    null,
    item('mask.select_box', {}, 'B'), item('mask.select_circle', {}, 'C'), item('mask.select_lasso', {}, 'Ctrl Alt Drag'),
    null,
    item('mask.select_more', {}, 'Ctrl Num +'), item('mask.select_less', {}, 'Ctrl Num -'), item('mask.select_linked', {}, 'Ctrl L'),
  ];
  const curves = () => [
    ...transform('mask.duplicate'), { label: t('Scale Feather', '페더 크기'), icon: 'smooth-radius', shortcut: 'Alt S', disabled: !app.canRun('mask.feather_weight_clear'), onClick: () => app.ctx.clipView()?.start('FEATHER', {}) },
    null,
    sub(t('Handle Type', '핸들 종류'), 'handle', handles), item('mask.normals_make_consistent', {}, 'Shift N'), item('mask.switch_direction', {}), item('mask.cyclic_toggle', {}, 'Alt C'), item('mask.feather_weight_clear', {}),
    null,
    item('mask.duplicate', {}), item('mask.duplicate_move', {}, 'Shift D'), item('mask.copy_splines', {}, 'Ctrl C'), item('mask.paste_splines', {}, 'Ctrl V'),
    item('mask.slide_point', {}), item('mask.slide_spline_curvature', {}),
    null,
    item('mask.delete', {}, 'X'),
  ];
  const maskKeys = () => [item('mask.shape_key_insert', {}, 'I'), item('mask.shape_key_clear', {}, 'Alt I'), item('mask.shape_key_feather_reset', {}), ask('mask.shape_key_rekey')];
  const layers = () => [item('mask.hide_view_set', {}, 'H'), item('mask.hide_view_set', { unselected: true }, 'Shift H', t('Hide Unselected', '선택 안 한 것 숨기기')), item('mask.hide_view_clear', {}, 'Alt H')];
  const mask = () => [
    sub(t('View', '보기'), 'eye', view), sub(t('Clip', '클립'), 'ed-clip', clipMenu), sub(t('Select', '선택'), 'tool-select', selectMask), sub(t('Add', '추가'), 'add', addMask),
    null,
    sub(t('Curves and Points', '곡선과 점'), 'curve', curves), sub(t('Shape Keys', '모양 키'), 'keyframe', maskKeys), sub(t('Show and Hide', '표시와 숨기기'), 'hide', layers),
    item('mask.parent_set', {}, 'Ctrl P'), item('mask.parent_clear', {}, 'Alt P'),
  ];

  /** What can be done to what is under the pointer, and nothing that cannot. */
  const only = (items) => { const out = items.filter((x) => !x || (!x.disabled && (!x.items || (typeof x.items === 'function' ? x.items() : x.items).some((y) => y && !y.disabled)))); return out.filter((x, i) => x || (i && out[i - 1] && out.slice(i + 1).some(Boolean))); };
  const context = (hit) => {
    if (state.view === 'GRAPH') return only(graph());
    if (state.view === 'DOPESHEET') return only(dopesheet());
    if (state.mode === 'MASK') {
      if (hit?.kind === 'curve') return only([{ ...item('mask.add_vertex', {}, 'Ctrl Click', t('Add Point Here', '여기에 점 추가')) }, item('mask.select_linked_pick', {}, 'L'), null, item('mask.switch_direction', {}), item('mask.cyclic_toggle', {}, 'Alt C'), item('mask.parent_set', {}, 'Ctrl P'), item('mask.parent_clear', {}, 'Alt P')]);
      if (hit) return only([...transform('mask.duplicate'), null, sub(t('Handle Type', '핸들 종류'), 'handle', handles), item('mask.normals_make_consistent', {}, 'Shift N'), item('mask.cyclic_toggle', {}, 'Alt C'), item('mask.feather_weight_clear', {}), item('mask.shape_key_insert', {}, 'I'), null, item('mask.duplicate_move', {}, 'Shift D'), item('mask.copy_splines', {}, 'Ctrl C'), item('mask.delete', {}, 'X')]);
      return only([item('mask.add_vertex', {}, 'Ctrl Click', t('Add Point Here', '여기에 점 추가')), item('mask.primitive_circle_add', {}, undefined, t('Circle at the Cursor', '커서에 원')), item('mask.primitive_square_add', {}, undefined, t('Square at the Cursor', '커서에 사각형')), item('clip.cursor_set', {}, 'Shift Right Click'), null, item('mask.select_all', { action: 'SELECT' }, 'A'), item('mask.paste_splines', {}, 'Ctrl V'), item('mask.hide_view_clear', {}, 'Alt H'), null, sub(t('View', '보기'), 'eye', view)]);
    }
    if (hit?.kind === 'plane') return only([item('clip.slide_plane_marker', {}), item('clip.new_image_from_plane_marker', {}), item('clip.update_image_from_plane_marker', {}), null, item('clip.delete_plane_track', {})]);
    if (hit?.track) return only([
      item('clip.track_markers', {}, 'Ctrl T', t('Track Forward', '앞으로 추적')), item('clip.track_markers', { backwards: true }, 'Ctrl Shift T', t('Track Backward', '뒤로 추적'), 'prev'), item('clip.refine_markers', {}), sub(t('Clear Path', '경로 지우기'), 'remove', path),
      null,
      item('clip.disable_markers', { action: 'TOGGLE' }, 'Shift D'), item('clip.keyframe_insert', {}, 'I'), item('clip.keyframe_delete', {}, 'Alt I'), item('clip.lock_tracks', { action: 'TOGGLE' }, undefined, t('Lock or Unlock', '잠금 전환'), 'lock'), item('clip.hide_tracks', {}, 'H'), sub(t('Track Color', '트랙 색'), 'color', colors), item('clip.area_draw', { to: 'TRACK' }),
      null,
      item('clip.join_tracks', { active: here()?.activeTrack }, 'Ctrl J'), item('clip.average_tracks', {}), item('clip.create_plane_track', {}), item('clip.track_settings_to_track', {}), item('clip.copy_tracks', {}, 'Ctrl C'), item('clip.track_to_empty', {}),
      null,
      item('clip.delete_marker', {}, 'Shift X'), item('clip.delete_track', {}, 'X'),
    ]);
    return only([item('clip.add_marker_at_click', {}, 'Ctrl Click', t('Add Marker Here', '여기에 마커 추가')), item('clip.cursor_set', {}, 'Shift Right Click'), ask('clip.detect_features'), item('clip.area_draw', { to: 'CLIP' }), item('clip.paste_tracks', {}, 'Ctrl V'), null, item('clip.select_all', { action: 'SELECT' }, 'A'), item('clip.hide_tracks_clear', {}, 'Alt H'), item('clip.prefetch', {}, 'P'), null, sub(t('View', '보기'), 'eye', view)]);
  };
  return { main: () => (state.mode === 'MASK' ? mask() : state.view === 'GRAPH' ? [...graph(), null, ...track().filter(Boolean)] : state.view === 'DOPESHEET' ? [...dopesheet(), null, ...track().filter(Boolean)] : track()), context, grouped, addMask, only };
}

// ─────────────── keys: [operator, settings], or the name of a tool that follows the pointer
const VIEW_KEYS = {
  Home: ['clip.view_all', {}], f: ['clip.view_all', { fit_view: true }], num5: ['clip.view_selected', {}], 'num.': ['clip.view_selected', {}], 'num+': ['clip.view_zoom_in', {}], 'num-': ['clip.view_zoom_out', {}],
  ...Object.fromEntries([1, 2, 4, 8].map((n) => [`num${n}`, ['clip.view_zoom_ratio', { ratio: 1 / n }]])), ...Object.fromEntries([2, 4, 8].flatMap((n) => ['ctrl+', 'shift+'].map((m) => [`${m}num${n}`, ['clip.view_zoom_ratio', { ratio: n }]]))),
  p: ['clip.prefetch', {}], 'alt+o': ['clip.open', {}], g: 'MOVE', s: 'SCALE', r: 'ROTATE',
};
const ALL = (id) => ({ a: [id, { action: 'TOGGLE' }], 'alt+a': [id, { action: 'DESELECT' }], 'ctrl+i': [id, { action: 'INVERT' }] });
const CHART = { num0: ['clip.graph_center_current_frame', {}] };
export const CLIP_KEYS = {
  TRACK: {
    ...VIEW_KEYS, ...ALL('clip.select_all'), 'ctrl+t': ['clip.track_markers', {}], 'ctrl+shift+t': ['clip.track_markers', { backwards: true }], '.': ['clip.track_markers', { action: 'STEP' }], ',': ['clip.track_markers', { action: 'STEP', backwards: true }], 'alt+ArrowRight': ['clip.track_markers', { action: 'STEP' }], 'alt+ArrowLeft': ['clip.track_markers', { action: 'STEP', backwards: true }],
    b: ['clip.select_box', {}], c: ['clip.select_circle', {}], 'ctrl+c': ['clip.copy_tracks', {}], 'ctrl+v': ['clip.paste_tracks', {}], 'ctrl+j': ['clip.join_tracks', {}],
    x: ['clip.delete_track', {}], Delete: ['clip.delete_track', {}], 'shift+x': ['clip.delete_marker', {}], 'shift+Delete': ['clip.delete_marker', {}], h: ['clip.hide_tracks', {}], 'shift+h': ['clip.hide_tracks', { unselected: true }], 'alt+h': ['clip.hide_tracks_clear', {}],
    l: ['clip.lock_selection_toggle', {}], 'ctrl+l': ['clip.lock_tracks', { action: 'LOCK' }], 'alt+l': ['clip.lock_tracks', { action: 'UNLOCK' }], i: ['clip.keyframe_insert', {}], 'alt+i': ['clip.keyframe_delete', {}], 'shift+d': ['clip.disable_markers', { action: 'TOGGLE' }],
    'alt+t': ['clip.clear_track_path', { action: 'REMAINED' }], 'shift+t': ['clip.clear_track_path', { action: 'UPTO' }], 'alt+shift+t': ['clip.clear_track_path', { action: 'ALL' }], q: ['clip.set_solver_keyframe', { which: 'A' }], e: ['clip.set_solver_keyframe', { which: 'B' }],
    'shift+ArrowLeft': ['clip.frame_jump', { position: 'PATHSTART' }], 'shift+ArrowRight': ['clip.frame_jump', { position: 'PATHEND' }], 'alt+shift+ArrowLeft': ['clip.frame_jump', { position: 'FAILEDPREV' }], 'alt+shift+ArrowRight': ['clip.frame_jump', { position: 'FAILNEXT' }],
  },
  GRAPH: { ...CHART, ...ALL('clip.graph_select_all_markers'), Home: ['clip.graph_view_all', {}], b: ['clip.graph_select_box', {}], x: ['clip.graph_delete_curve', {}], Delete: ['clip.graph_delete_curve', {}], 'shift+x': ['clip.graph_delete_knot', {}], 'shift+Delete': ['clip.graph_delete_knot', {}], 'shift+d': ['clip.graph_disable_markers', { action: 'TOGGLE' }] },
  DOPESHEET: { ...CHART, ...ALL('clip.select_all'), Home: ['clip.dopesheet_view_all', {}], x: ['clip.delete_track', {}], Delete: ['clip.delete_track', {}] },
  MASK: {
    ...VIEW_KEYS, ...ALL('mask.select_all'), 'alt+n': ['mask.new', {}], b: ['mask.select_box', {}], c: ['mask.select_circle', {}], l: ['mask.select_linked_pick', {}], 'shift+l': ['mask.select_linked_pick', { deselect: true }], 'ctrl+l': ['mask.select_linked', {}], 'ctrl+num+': ['mask.select_more', {}], 'ctrl+num-': ['mask.select_less', {}],
    x: ['mask.delete', {}], Delete: ['mask.delete', {}], 'alt+c': ['mask.cyclic_toggle', {}], 'shift+n': ['mask.normals_make_consistent', {}], h: ['mask.hide_view_set', {}], 'shift+h': ['mask.hide_view_set', { unselected: true }], 'alt+h': ['mask.hide_view_clear', {}],
    i: ['mask.shape_key_insert', {}], 'alt+i': ['mask.shape_key_clear', {}], 'ctrl+p': ['mask.parent_set', {}], 'alt+p': ['mask.parent_clear', {}], 'shift+d': ['mask.duplicate_move', {}], 'ctrl+c': ['mask.copy_splines', {}], 'ctrl+v': ['mask.paste_splines', {}], 'alt+s': 'FEATHER',
  },
};
/** The name of a pressed key in those tables. */
export function keyCombo(e) {
  const pad = /^Numpad(?:(\d)|(Add)|(Subtract)|(Decimal))$/.exec(e.code ?? '');
  const key = pad ? `num${pad[1] ?? (pad[2] ? '+' : pad[3] ? '-' : '.')}` : /^Key[A-Z]$/.test(e.code ?? '') ? e.code.slice(3).toLowerCase() : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey ? 'shift+' : ''}${key}`;
}
