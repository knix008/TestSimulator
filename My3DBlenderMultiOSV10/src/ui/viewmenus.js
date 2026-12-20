// The menus and keys of the 3D view itself: ways to look and to move, locks, cameras, regions, snapping, orientations, pivots, transforms.
import { activeObject, getObject } from '../core/doc.js';
import { ORIENTATIONS, PIVOTS, FALLOFFS } from '../core/xform.js';
import { KINDS, modeWorks } from '../core/transformkinds.js';
import { MATCAPS } from '../core/viewops.js';
import { getOp } from '../core/ops.js';
import { addEnumNames, enumName, nameOf, t } from './i18n.js';

addEnumNames({
  GIMBAL: ['Gimbal', '짐벌'], TRANSLATION: ['Move', '이동'], RESIZE: ['Scale', '크기'], TRACKBALL: ['Trackball', '트랙볼 회전'], SHEAR: ['Shear', '기울이기'], TOSPHERE: ['To Sphere', '구로 변형'], PUSHPULL: ['Push/Pull', '밀기/당기기'], SHRINKFATTEN: ['Shrink/Fatten', '축소/팽창'], EDGESLIDE: ['Edge Slide', '엣지 슬라이드'],
  VERTSLIDE: ['Vertex Slide', '꼭짓점 슬라이드'], VERTEX_CREASE: ['Vertex Crease', '꼭짓점 크리즈'], BWEIGHT: ['Edge Bevel Weight', '엣지 베벨 가중치'], TILT: ['Tilt', '비틀림'], CURVE_SHRINKFATTEN: ['Curve Radius', '커브 반지름'], BONE_SIZE: ['B-Bone Size', '벤디 본 두께'], BONE_ENVELOPE: ['Bone Envelope', '본 엔벨로프 반지름'],
  BONE_ENVELOPE_DIST: ['Bone Envelope Distance', '본 엔벨로프 거리'], BONE_ROLL: ['Bone Roll', '본 롤'], SKIN_RESIZE: ['Skin Resize', '스킨 크기'], NORMAL_ROTATION: ['Rotate Normals', '노멀 회전'], SEQSLIDE: ['Move Strips', '스트립 이동'],
  BOUNDING_BOX_CENTER: ['Bounding Box Center', '경계 상자 중심'], INDIVIDUAL_ORIGINS: ['Individual Origins', '각자의 원점'], MEDIAN_POINT: ['Median Point', '중간점'], ACTIVE_ELEMENT: ['Active Element', '활성 요소'], INCREMENT: ['Increment', '증분'],
  ORBITLEFT: ['Orbit Left', '왼쪽으로 돌기'], ORBITRIGHT: ['Orbit Right', '오른쪽으로 돌기'], ORBITUP: ['Orbit Up', '위로 돌기'], ORBITDOWN: ['Orbit Down', '아래로 돌기'], PANLEFT: ['Pan Left', '왼쪽으로'], PANRIGHT: ['Pan Right', '오른쪽으로'], PANUP: ['Pan Up', '위로'], PANDOWN: ['Pan Down', '아래로'], ANGLE: ['Angle', '각도대로'],
  WIREFRAME: ['Wireframe', '와이어프레임'], RENDERED: ['Rendered', '렌더'], TRANSLATE: ['Move', '이동'], ROTATE: ['Rotate', '회전'], XOR: ['Difference', '서로 다른 것'], XFORM: ['Transform Orientation', '트랜스폼 방향'], GEOM: ['Geometry', '표면 방향'], SPHERE_UV: ['UV Sphere', 'UV 구'], SPHERE_ICO: ['Ico Sphere', '아이코 구'], FIXED: ['Fixed', '고정'],
  ...Object.fromEntries(Object.entries(MATCAPS).map(([k, m]) => [k, [m.en, m.ko]])),
});

const MODE_ICONS = { TRANSLATION: 'tool-move', ROTATION: 'tool-rotate', RESIZE: 'tool-scale', TRACKBALL: 'trackball', SHEAR: 'shear', TOSPHERE: 'to-sphere', BEND: 'bend', PUSHPULL: 'push-pull', SHRINKFATTEN: 'shrink-fatten', EDGESLIDE: 'edge-slide', VERTSLIDE: 'vert-slide', CREASE: 'crease', VERTEX_CREASE: 'crease', BWEIGHT: 'bevel-weight', TILT: 'tilt', CURVE_SHRINKFATTEN: 'curve', BONE_SIZE: 'bone-bendy', BONE_ENVELOPE: 'bone', BONE_ENVELOPE_DIST: 'bone', BONE_ROLL: 'roll', SKIN_RESIZE: 'mod-skin', NORMAL_ROTATION: 'normals', ALIGN: 'align', MIRROR: 'mirror' };
const MODE_KEYS = { TRANSLATION: 'G', ROTATION: 'R', RESIZE: 'S', TRACKBALL: 'R R', SHEAR: 'Shift+Ctrl+Alt+S', TOSPHERE: 'Shift+Alt+S', BEND: 'Shift+W', SHRINKFATTEN: 'Alt+S', EDGESLIDE: 'G G', VERTSLIDE: 'Shift+V', CREASE: 'Shift+E', NORMAL_ROTATION: 'R N', TILT: 'Ctrl+T', BONE_SIZE: 'Ctrl+Alt+S', BONE_ROLL: 'Ctrl+R', MIRROR: 'Ctrl+M' };
const SHORT = { BOUNDING_BOX_CENTER: 'BOUNDS', CURSOR: 'CURSOR', INDIVIDUAL_ORIGINS: 'INDIVIDUAL', MEDIAN_POINT: 'MEDIAN', ACTIVE_ELEMENT: 'ACTIVE' };
const ADDED = { CUBE: 'prim-cube', CYLINDER: 'prim-cylinder', CONE: 'prim-cone', SPHERE_UV: 'prim-sphere', SPHERE_ICO: 'prim-ico' };

/** `host`: canvas, state, opItem(id, props, label, more), start(mode, options), openMenuAt(items), pickTool(name), refresh(). */
export function createViewMenus(app, nav, host) {
  const { state, opItem } = host;
  const can = (id) => Boolean(getOp(id)) && app.canRun(id);
  const item = (id, props, label, more = {}) => ({ ...opItem(id, props, label, more), testid: more.testid ?? `view-${id.split('.')[1]}${props?.type ? `-${props.type}` : ''}`, ...('checked' in more ? { checked: more.checked } : {}), ...(more.shortcut ? { shortcut: more.shortcut } : {}) });
  /** Only what can be done now is on a menu; empty groups leave no line behind. */
  const only = (list) => list.filter((x) => x === null || (x && !x.disabled && !(x.items && !x.items.length))).filter((x, i, all) => x !== null || (i > 0 && all[i - 1] !== null && i < all.length - 1));
  const sub = (label, icon, items, testid) => ({ label, icon, testid, items: only(items) });
  const setLook = (patch) => { Object.assign(state, patch); host.refresh(); };
  const run = (id, props) => { if (can(id)) app.op(id, props); return true; };

  // The older, shorter names of the pivots, which points and strands still read, mean the one in the document.
  if (!Object.getOwnPropertyDescriptor(app, 'pivotMode')?.get) Object.defineProperty(app, 'pivotMode', { configurable: true, get: () => SHORT[app.doc.pivot ?? 'MEDIAN_POINT'], set: (v) => { app.doc.pivot = Object.keys(SHORT).find((k) => SHORT[k] === v) ?? v; } });

  // ─────────────── the View menu

  const viewpoint = (align) => [['FRONT', 'Front', '앞', '1'], ['BACK', 'Back', '뒤', 'Ctrl 1'], ['RIGHT', 'Right', '오른쪽', '3'], ['LEFT', 'Left', '왼쪽', 'Ctrl 3'], ['TOP', 'Top', '위', '7'], ['BOTTOM', 'Bottom', '아래', 'Ctrl 7']]
    .map(([type, en, ko, key]) => item('view3d.view_axis', align ? { type, align_active: true } : { type }, t(en, ko), { shortcut: align ? `Shift ${key.replace('Ctrl ', 'Ctrl+')}` : `Num ${key}`, testid: `view-axis-${type}${align ? '-own' : ''}` }));
  const viewItems = () => only([
    item('view3d.view_all', undefined, t('Frame All', '전체 맞춤'), { testid: 'view-frame-all' }), item('view3d.view_selected', undefined, t('Frame Selected', '선택 맞춤'), { testid: 'view-frame-selected' }),
    item('view3d.localview', undefined, state.local ? t('Leave Local View', '선택만 보기 끝내기') : undefined, { checked: Boolean(state.local) }), item('view3d.localview_remove_from'),
    null,
    sub(t('Viewpoint', '시점'), 'axis-front', [...viewpoint(false), null, item('view3d.view_camera', undefined, t('Camera', '카메라'), { shortcut: 'Num 0', checked: state.camView })], 'view-viewpoint'),
    sub(t('Align to Active', '활성 오브젝트 기준 시점'), 'axis-front', activeObject(app.doc) ? viewpoint(true) : [], 'view-align'),
    sub(t('Navigation', '둘러보기'), 'orbit', [
      ...['ORBITLEFT', 'ORBITRIGHT', 'ORBITUP', 'ORBITDOWN'].map((type, i) => item('view3d.view_orbit', { type }, enumName(type), { shortcut: `Num ${'4682'[i]}` })), null,
      item('view3d.view_roll', { type: 'LEFT' }, t('Roll Left', '왼쪽으로 기울이기'), { shortcut: 'Shift Num 4' }), item('view3d.view_roll', { type: 'RIGHT' }, t('Roll Right', '오른쪽으로 기울이기'), { shortcut: 'Shift Num 6' }), null,
      ...['PANLEFT', 'PANRIGHT', 'PANUP', 'PANDOWN'].map((type, i) => item('view3d.view_pan', { type }, enumName(type), { shortcut: `Ctrl Num ${'4682'[i]}` })), null,
      item('view3d.zoom', { delta: 1 }, t('Zoom In', '확대'), { shortcut: 'Num +', testid: 'view-zoom-in' }), item('view3d.zoom', { delta: -1 }, t('Zoom Out', '축소'), { shortcut: 'Num -', testid: 'view-zoom-out' }), item('view3d.zoom_border'), item('view3d.dolly'), null,
      item('view3d.fly'), item('view3d.walk'),
    ], 'view-navigation'),
    sub(t('Cameras', '카메라'), 'camera', [
      item('view3d.object_as_camera'), item('view3d.camera_to_view'), item('view3d.camera_to_view_selected'), null,
      item('view3d.view_lock_camera', undefined, undefined, { checked: Boolean(state.lockCamera) }), item('view3d.view_center_camera'), item('view3d.zoom_camera_1_to_1'),
    ], 'view-cameras'),
    sub(t('Lock and Center', '고정과 가운데'), 'view-lock', [
      item('view3d.view_lock_to_active', undefined, undefined, { checked: Boolean(state.lockObject) }), item('view3d.view_lock_cursor', undefined, undefined, { checked: Boolean(state.lockCursor) }), item('view3d.view_lock_clear'), item('view3d.view_center_lock'), null,
      item('view3d.view_center_cursor'), item('view3d.view_center_pick'),
    ], 'view-locks'),
    sub(t('Regions', '영역'), 'render-region', [
      item('view3d.clip_border', undefined, undefined, { checked: Boolean(state.clip) }), item('view3d.render_border'), item('view3d.clear_render_border'), null,
      { label: t('Quad View', '네 방향 보기'), icon: 'split-v', shortcut: 'Ctrl+Alt+Q', op: 'screen.region_quadview', disabled: !can('screen.region_quadview'), onClick: () => app.op('screen.region_quadview') },
    ], 'view-regions'),
    item('view3d.view_persportho', undefined, t('Perspective / Orthographic', '원근/직교'), { shortcut: 'Num 5' }),
    null,
    item('render.opengl', undefined, t('Render This View', '이 화면 렌더링'), { testid: 'view-render-still' }), item('render.opengl', { animation: true }, t('Render This View as Animation', '이 화면 애니메이션 렌더링'), { icon: 'view-render-anim', testid: 'view-render-anim' }),
    null,
    sub(t('Solid Look', '솔리드 모양'), 'matcap', [item('view3d.matcap_set', { name: '' }, t('Studio Light', '스튜디오 조명'), { checked: !state.matcap && !state.studio, icon: 'solid', testid: 'matcap-none', onClick: () => setLook({ matcap: null, studio: '' }) }), ...app.studioLights.lightRows(state, setLook), null, ...Object.keys(MATCAPS).map((name) => item('view3d.matcap_set', { name }, enumName(name), { checked: state.matcap === name, testid: `matcap-${name}` })), null, item('view3d.toggle_matcap_flip', undefined, undefined, { checked: Boolean(state.matcapFlip) }), null, app.studioLights.settingsRow()], 'view-matcap'),
    sub(t('Preview Surroundings', '미리보기 주변'), 'world', [...app.studioLights.surroundRows(state, setLook), null, app.studioLights.settingsRow()], 'view-surround'),
    ...(app.doc.rulers?.length ? [{ label: t('Rulers', '줄자 표시'), icon: 'ruler', checked: state.rulers !== false, testid: 'view-rulers', onClick: () => { state.rulers = state.rulers === false; host.refresh(); } }] : []),
  ]);

  // ─────────────── snapping, orientation, pivot

  const snapItems = () => only([
    item('view3d.snap_cursor_to_center'), item('view3d.snap_cursor_to_selected'), item('view3d.snap_cursor_to_active'), item('view3d.snap_cursor_to_grid'), null,
    item('view3d.snap_selected_to_cursor', { use_offset: false }, undefined, { testid: 'view-snap_selected_to_cursor' }), item('view3d.snap_selected_to_cursor', { use_offset: true }, t('Selection to Cursor (Keep Offset)', '선택을 커서로 (간격 유지)'), { testid: 'view-snap_selected_to_cursor-offset' }), item('view3d.snap_selected_to_active'), item('view3d.snap_selected_to_grid'),
  ]);
  const orientationItems = () => {
    const { doc } = app;
    const now = doc.orientation ?? 'GLOBAL';
    const own = (doc.orientations ?? []).map((o) => o.name);
    const one = (name, label) => ({ ...item('transform.select_orientation', { orientation: name }, label, { testid: `orientation-${name}` }), checked: now === name });
    return only([...ORIENTATIONS.map((name) => one(name, enumName(name))), ...(own.length ? [null, ...own.map((name) => one(name, name))] : []), null,
      item('transform.create_orientation', { use: true }, t('New from Selection', '선택으로 새로 만들기'), { testid: 'orientation-new' }), ...(own.includes(now) ? [item('transform.delete_orientation', undefined, t(`Delete ${now}`, `${now} 삭제`), { testid: 'orientation-delete' })] : [])]);
  };
  const pivotItems = () => [...PIVOTS.map((pivot) => ({ ...item('transform.pivot_point_set', { pivot }, enumName(pivot), { testid: `pivot-${pivot}`, icon: 'pivot' }), checked: (app.doc.pivot ?? 'MEDIAN_POINT') === pivot })), null, { ...item('transform.locations_only', undefined, undefined, { testid: 'pivot-locations' }), checked: Boolean(app.doc.transformLocationsOnly) }];
  const falloffItems = () => {
    const p = { falloff: 'SMOOTH', connected: false, projected: false, ...app.doc.proportional };
    const set = (patch) => () => { app.doc.proportional = { enabled: false, size: 1, ...p, ...patch }; app.commitSelection(); };
    return [...FALLOFFS.map((falloff) => ({ label: enumName(falloff), icon: 'proportional', checked: p.falloff === falloff, testid: `falloff-${falloff}`, onClick: set({ falloff }) })), null, { label: t('Connected Only', '연결된 것만'), icon: 'link', checked: p.connected, testid: 'falloff-connected', onClick: set({ connected: !p.connected }) }, { label: t('Projected from View', '보이는 거리로'), icon: 'ed-view3d', checked: Boolean(p.projected), testid: 'falloff-projected', onClick: set({ projected: !p.projected }) }];
  };

  const SNAP_TO = [['INCREMENT', 'Increment', '증분'], ['VERTEX', 'Vertex', '꼭짓점'], ['EDGE', 'Edge', '엣지'], ['FACE', 'Face', '면'], ['CENTER', 'Object Center', '오브젝트 중심']];
  /** Is the proportional editing of the mode on? Objects have a switch of their own. */
  const proportionalOn = () => Boolean(app.doc.mode === 'OBJECT' ? app.doc.proportional?.objects : app.doc.proportional?.enabled);
  const flipProportional = () => {
    const key = app.doc.mode === 'OBJECT' ? 'objects' : 'enabled';
    app.doc.proportional = { enabled: false, size: 1, falloff: 'SMOOTH', connected: false, ...app.doc.proportional, [key]: !proportionalOn() };
    app.commitSelection();
    app.status(proportionalOn() ? t('Proportional Editing on', '비례 편집 켜짐') : t('Proportional Editing off', '비례 편집 꺼짐'));
  };
  /** What the header's buttons offer, for a header too narrow for them. */
  const headerItems = () => [
    sub(t('Orientation', '방향'), 'orientation', orientationItems(), 'short-orientation'), sub(t('Pivot Point', '피벗'), 'pivot', pivotItems(), 'short-pivot'),
    { ...opItem('view3d.toggle_snap'), checked: Boolean(app.doc.snap?.enabled) },
    sub(t('Snap To', '스냅 대상'), 'snap', SNAP_TO.map(([target, en, ko]) => ({ label: t(en, ko), icon: 'snap', checked: (app.doc.snap?.target ?? 'INCREMENT') === target, onClick: () => app.op('view3d.snap_target', { target }) })), 'short-snap'),
    { label: t('Proportional Editing', '비례 편집'), icon: 'proportional', checked: proportionalOn(), onClick: flipProportional }, sub(t('Falloff', '감쇠'), 'proportional', falloffItems(), 'short-falloff'),
    item('view3d.toggle_xray', undefined, undefined, { checked: Boolean(state.xray) }),
  ];

  // ─────────────── transforming

  const mode = (name) => ({ label: nameOf(KINDS[name]), icon: MODE_ICONS[name], shortcut: MODE_KEYS[name], testid: `transform-${name}`, disabled: !modeWorks(app.doc, name), onClick: () => host.start(name) });
  const transformItems = () => only([
    ...['TRANSLATION', 'ROTATION', 'RESIZE'].map(mode), null, ...['TRACKBALL', 'TOSPHERE', 'SHEAR', 'BEND', 'PUSHPULL'].map(mode), { ...opItem('transform.vertex_warp'), testid: 'transform-warp' }, { ...opItem('transform.vertex_random'), testid: 'transform-random' }, null,
    ...['SHRINKFATTEN', 'EDGESLIDE', 'VERTSLIDE', 'CREASE', 'VERTEX_CREASE', 'BWEIGHT', 'NORMAL_ROTATION', 'SKIN_RESIZE', 'TILT', 'CURVE_SHRINKFATTEN', 'BONE_SIZE', 'BONE_ENVELOPE', 'BONE_ROLL'].map(mode), null, ...['ALIGN', 'MIRROR'].map(mode),
  ]);
  const solidItems = () => Object.keys(ADDED).map((type) => ({ ...item('view3d.interactive_add', { primitive_type: type }, enumName(type), { icon: ADDED[type] }), testid: `draw-${type}` }));

  // ─────────────── keys

  const NUMPAD = { Numpad4: ['ORBITLEFT', 'LEFT', 'PANLEFT'], Numpad6: ['ORBITRIGHT', 'RIGHT', 'PANRIGHT'], Numpad8: ['ORBITUP', null, 'PANUP'], Numpad2: ['ORBITDOWN', null, 'PANDOWN'] };
  const AXES = { Numpad1: ['FRONT', 'BACK'], Numpad3: ['RIGHT', 'LEFT'], Numpad7: ['TOP', 'BOTTOM'] };
  const onKey = (e, key) => {
    const ctrl = e.ctrlKey || e.metaKey;
    const held = `${ctrl ? 'C' : ''}${e.shiftKey ? 'S' : ''}${e.altKey ? 'A' : ''}`;
    const { doc } = app;
    const obj = activeObject(doc);
    const editing = doc.mode === 'EDIT' && obj?.type === 'MESH';
    const step = NUMPAD[e.code];
    if (step) { if (held === '') return run('view3d.view_orbit', { type: step[0] }); if (held === 'S' && step[1]) return run('view3d.view_roll', { type: step[1] }); if (held === 'C') return run('view3d.view_pan', { type: step[2] }); }
    // With Shift the number block may send Home, End and the arrows: the place of the key counts.
    if (AXES[e.code] && e.shiftKey) return run('view3d.view_axis', { type: AXES[e.code][ctrl ? 1 : 0], align_active: true });
    switch (`${held}+${e.code}`) {
      case '+Numpad9': return run('view3d.view_orbit', { type: 'ORBITRIGHT', angle: 180 });
      case '+NumpadAdd': return run('view3d.zoom', { delta: 1 });
      case '+NumpadSubtract': return run('view3d.zoom', { delta: -1 });
      case 'C+Numpad0': return run('view3d.object_as_camera');
      case 'CA+Numpad0': return run('view3d.camera_to_view');
      case 'S+NumpadDecimal': return run('view3d.view_lock_to_active');
      case 'A+NumpadDecimal': return run('view3d.view_lock_clear');
      case 'C+NumpadDecimal': return run('view3d.view_center_pick');
      case '+NumpadDivide': case '+Slash': return run('view3d.localview');
      case '+Home': return state.camView ? run('view3d.view_center_camera') : false;
      case 'S+Backquote': return run('view3d.navigate');
      default: break;
    }
    if (['PAINT_GPENCIL', 'TEXTURE_PAINT'].includes(doc.mode)) return false;
    const letter = /^Key([A-Z])$/.exec(e.code ?? '')?.[1].toLowerCase() ?? key;
    switch (`${held}+${letter}`) {
      case 'S+b': return run('view3d.zoom_border');
      case 'A+b': return run('view3d.clip_border');
      case 'C+b': return editing ? false : run('view3d.render_border');
      case 'CA+b': return run('view3d.clear_render_border');
      case 'S+z': return run('view3d.toggle_shading', { type: 'WIREFRAME' });
      case 'S+c': return doc.mode === 'OBJECT' || editing ? run('view3d.view_all', { center: true }) : false;
      case 'S+s': return app.callPie?.('VIEW3D_MT_snap_pie') || (host.openMenuAt(snapItems()), true);
      case '+,': return (!doc.orientations?.length && app.callPie?.('VIEW3D_MT_orientations_pie')) || (host.openMenuAt(orientationItems()), true);
      case '+.': return app.callPie?.('VIEW3D_MT_pivot_pie') || (host.openMenuAt(pivotItems()), true);
      case 'C+c': return can('view3d.copybuffer') ? (run('view3d.copybuffer'), app.status(t(`${doc.selected.length} copied`, `${doc.selected.length}개 복사함`)), true) : false;
      case 'C+v': return doc.mode === 'OBJECT' ? run('view3d.pastebuffer') : false;
      case '+m': return state.local && can('view3d.localview_remove_from') ? run('view3d.localview_remove_from') : false;
      case '+o': if (doc.mode !== 'OBJECT') return false; flipProportional(); return true;
      default: break;
    }
    // The ways to transform beyond moving, turning and sizing.
    if (doc.mode !== 'OBJECT' && doc.mode !== 'EDIT' && doc.mode !== 'POSE') return false;
    const go = (name) => { if (!modeWorks(doc, name)) return false; host.start(name); return true; };
    switch (`${held}+${letter}`) {
      case 'SA+s': return go('TOSPHERE');
      case 'CSA+s': return go('SHEAR');
      case 'S+w': return go('BEND');
      case 'CA+s': return go('BONE_SIZE');
      case 'A+s': return editing ? go('SHRINKFATTEN') : doc.mode === 'EDIT' && obj?.type === 'ARMATURE' ? go('BONE_ENVELOPE') : false;
      case 'S+e': return editing ? go(obj.data.selMode === 'vert' && !obj.data.faces.length ? 'VERTEX_CREASE' : 'CREASE') : false;
      case 'S+v': return editing ? go('VERTSLIDE') : false;
      case 'C+m': return go('MIRROR');
      default: return false;
    }
  };
  // Over bones this is their thickness; elsewhere the window saves a numbered copy with it.
  host.canvas.addEventListener('keydown', (e) => { if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === 'KeyS' && modeWorks(app.doc, 'BONE_SIZE')) { e.preventDefault(); e.stopPropagation(); host.start('BONE_SIZE'); } });
  return { viewItems, headerItems, proportionalOn, flipProportional, snapItems, orientationItems, pivotItems, falloffItems, transformItems, solidItems, onKey, lockedTo: () => (state.lockObject ? getObject(app.doc, state.lockObject)?.name : null) };
}
