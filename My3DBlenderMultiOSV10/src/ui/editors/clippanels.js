// The side panel of the Movie Clip Editor: the sections for tracking, and the ones for masks.
import { SOLVE_MODELS, activeMaskLayer, clipFrameAt, clipLength, maskById, selectedTracks, solveSettings } from '../../core/clipops.js';
import { DISTORTION_MODELS, DISTORTION_TERMS, clipCamera } from '../../core/lensdist.js';
import { MASK_BLENDS, MASK_FALLOFFS, MASK_HANDLES, MASK_KEY_INTERPS, editMaskShape } from '../../core/mask.js';
import { MOTION_MODELS, TRACK_MATCHES, box, patternAt, setMarker, setPattern, setPlaneCorners, stabilizationSettings, trackSettings } from '../../core/tracktools.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { button, emptyNote, noteLine, numField, panel, row, select, textField, toggle } from '../widgets.js';
import { DOPE_SORTS, GRAPH_MODES } from './clipcharts.js';
import { detectSettings, markerDefaults } from './cliptrack.js';

const DEG = 180 / Math.PI;
const mini = (name, title, on, onClick, testid) => h('button', { type: 'button', className: `icon-btn clip-mini${on ? '' : ' off'}`, title, dataset: testid ? { testid } : undefined, onClick }, icon(name, 12));
const ops = (...buttons) => h('div', { className: 'btn-row' }, buttons);

export function clipPanels(app, state, view) {
  const op = (id, label, props = {}, { icon: name, testid, title } = {}) => button(label, () => app.op(id, props), { icon: name, testid, title: title ?? label, disabled: !app.canRun(id) });
  /** A number; `write` puts it where it belongs. */
  const num = (label, value, write, name, options = {}) => row(label, numField({ value, ...options, onChange: (v, final) => { write(v); app.changed(name, final); } }));
  const pick = (label, value, options, write, name, testid) => row(label, select({ value, options, testid, onChange: (v) => { write(v); app.changed(name, true); } }));
  const check = (label, value, write, name, testid) => toggle({ value, label, testid, onChange: (v) => { write(v); app.changed(name, true); } });
  const look = (key, label, testid) => toggle({ value: state[key], label, testid, onChange: (v) => { state[key] = v; view.refresh(); } });

  const tracking = (clip) => {
    const n = clipFrameAt(clip, app.doc.frame);
    const start = clip.start ?? 1;
    const chosen = selectedTracks(clip);
    const active = chosen.find((x) => x.id === state.trackId) ?? chosen[0] ?? null;
    const errorOf = (track) => clip.solve?.trackErrors?.[clip.solve.trackIds?.indexOf(track.id)];
    const each = (write) => (v) => { for (const x of selectedTracks(clip)) if (!x.lock) write(x, v); };

    const rows = clip.tracks.map((track) => h('div', { className: `clip-row${track.sel ? ' on' : ''}${track.hide ? ' hidden' : ''}` },
      h('button', { type: 'button', className: 'clip-name', title: track.name, dataset: { testid: `clip-track-${track.name}` }, onClick: (e) => view.selectTrack(track, e.shiftKey || e.ctrlKey) }, `${track.name} (${Object.keys(track.points).length})`),
      errorOf(track) != null ? h('span', { className: 'clip-error', title: t('How far the solve is from this track, in pixels', '풀이와 이 트랙의 차이(픽셀)') }, errorOf(track).toFixed(2)) : null,
      mini(track.hide ? 'eye-off' : 'eye', track.hide ? t('Show', '표시') : t('Hide', '숨기기'), !track.hide, () => { track.hide = !track.hide; if (track.hide) track.sel = false; app.commit(t('Hide Track', '트랙 숨기기')); }),
      mini(track.lock ? 'lock' : 'unlock', track.lock ? t('Unlock', '잠금 해제') : t('Lock', '잠그기'), track.lock, () => { track.lock = !track.lock; app.commit(t('Lock Track', '트랙 잠금')); })));

    const tracks = panel('clip-list', t('Tracks', '트랙'), [
      noteLine(`${clip.name}: ${clipLength(clip)} ${t('frames', '프레임')}, ${clip.width}×${clip.height}`),
      clip.tracks.length ? h('div', { className: 'clip-list' }, rows) : emptyNote(t('Click on a feature in the picture to place a marker on it.', '화면의 특징점을 클릭하면 마커가 놓입니다.')),
      ops(op('clip.select_all', t('Select All', '모두 선택'), {}, { icon: 'check' }), op('clip.join_tracks', t('Join', '합치기'), { active: active?.id }, { icon: 'join', testid: 'clip-join' })),
      ops(op('clip.hide_tracks', t('Hide', '숨기기'), {}, { icon: 'eye-off' }), op('clip.hide_tracks_clear', t('Show All', '모두 표시'), {}, { icon: 'eye' })),
      ops(op('clip.lock_tracks', t('Lock', '잠그기'), { action: 'LOCK' }, { icon: 'lock' }), op('clip.lock_tracks', t('Unlock', '잠금 해제'), { action: 'UNLOCK' }, { icon: 'unlock' })),
    ], { icon: 'tool-cursor' });

    const follow = panel('clip-follow', t('Tracking', '추적'), [
      ops(op('clip.track_markers', t('1 Back', '1칸 뒤로'), { backwards: true, action: 'STEP' }, { icon: 'prev', testid: 'clip-step-back', title: t('Track one frame backward', '한 프레임 뒤로 추적') }), op('clip.track_markers', t('1 Forward', '1칸 앞으로'), { action: 'STEP' }, { icon: 'next', testid: 'clip-step-forward', title: t('Track one frame forward', '한 프레임 앞으로 추적') })),
      ops(op('clip.refine_markers', t('Refine', '다듬기'), {}, { icon: 'snap', testid: 'clip-refine', title: t('Refine against the keyframe before', '앞쪽 키프레임에 맞춰 다듬기') }), op('clip.refine_markers', t('Backwards', '거꾸로'), { backwards: true }, { icon: 'snap', title: t('Refine against the keyframe after', '뒤쪽 키프레임에 맞춰 다듬기') })),
      noteLine(t('Clear the path:', '경로 지우기:')),
      ops(op('clip.clear_track_path', t('Before', '이전'), { action: 'UPTO' }, { testid: 'clip-clear-before', title: t('Clear the path before this frame', '이 프레임 앞의 경로 지우기') }), op('clip.clear_track_path', t('After', '이후'), { action: 'REMAINED' }, { testid: 'clip-clear-after', title: t('Clear the path after this frame', '이 프레임 뒤의 경로 지우기') }), op('clip.clear_track_path', t('All', '모두'), { action: 'ALL' }, { title: t('Clear the whole path but this marker', '이 마커만 남기고 경로 지우기') })),
    ], { icon: 'next' });

    const detect = detectSettings(clip);
    const setDetect = (key) => (v) => { clip.detect = { ...detectSettings(clip), [key]: v }; };
    const finding = panel('clip-detect', t('Detect Features', '특징점 찾기'), [
      num(t('Threshold', '임계값'), detect.threshold, setDetect('threshold'), 'Detect Settings', { min: 0.001, max: 1, step: 0.01 }),
      num(t('Distance', '거리'), detect.distance, setDetect('distance'), 'Detect Settings', { min: 1, max: 10000, step: 5, int: true, testid: 'clip-detect-distance' }),
      num(t('Margin', '여백'), detect.margin, setDetect('margin'), 'Detect Settings', { min: 0, max: 10000, step: 4, int: true }),
      num(t('At most', '최대 개수'), detect.count, setDetect('count'), 'Detect Settings', { min: 1, max: 1000, step: 10, int: true }),
      op('clip.detect_features', t('Detect', '찾기'), {}, { icon: 'search', testid: 'clip-detect' }),
    ], { icon: 'search', closed: true });

    /** The rows a track has and the defaults of new ones share. */
    const settingRows = (s, set, id) => [
      pick(t('Motion', '움직임'), s.model, MOTION_MODELS, set((x, v) => { x.model = v; }), 'Motion Model', `${id}-model`),
      pick(t('Match', '비교 대상'), s.match, TRACK_MATCHES, set((x, v) => { x.match = v; }), 'Match', `${id}-match`),
      num(t('Correlation', '상관'), s.minCorrelation, set((x, v) => { x.minCorrelation = v; }), 'Correlation', { min: 0, max: 1, step: 0.05 }),
      num(t('Margin', '여백'), s.margin, set((x, v) => { x.margin = v; }), 'Margin', { min: 0, max: 1000, int: true, step: 1 }),
      num(t('Weight', '가중치'), s.weight, set((x, v) => { x.weight = v; }), 'Weight', { min: 0, max: 1, step: 0.05, testid: `${id}-weight` }),
      row(t('Channels', '채널'), h('span', { className: 'clip-channels' }, [['red', 'R'], ['green', 'G'], ['blue', 'B']].map(([key, label]) => check(label, s[key], set((x, v) => { x[key] = v; const now = trackSettings(x); if (!now.red && !now.green && !now.blue) x[key] = true; }), 'Channels')))),
    ];
    const sizeOf = (quad) => Math.max(...quad.map((p) => p[0])) - Math.min(...quad.map((p) => p[0]));
    const resize = (quad, size) => { const k = size / (sizeOf(quad) || 1); return quad.map((p) => [p[0] * k, p[1] * k]); };
    const square = (size, pattern) => { const s = Math.max(size / 2, ...pattern.flat().map(Math.abs)); return [-s, -s, s, s]; };

    const one = active ? panel('clip-track', chosen.length > 1 ? t(`Track Settings (${chosen.length})`, `트랙 설정 (${chosen.length}개)`) : t('Track Settings', '트랙 설정'), [
      row(t('Name', '이름'), textField({ value: active.name, testid: 'clip-name', onChange: (v) => { const name = v.trim(); if (name && !clip.tracks.some((x) => x !== active && x.name === name)) { active.name = name; app.commit(t('Rename Track', '트랙 이름 바꾸기')); } } })),
      ...settingRows(trackSettings(active), each, 'clip-set'),
      num(t('Pattern', '패턴'), sizeOf(patternAt(active, n)), each((x, v) => setPattern(x, n, resize(patternAt(x, n), v))), 'Pattern Size', { min: 3, max: 1000, step: 1, testid: 'clip-pattern' }),
      num(t('Search', '검색'), trackSettings(active).search[2] - trackSettings(active).search[0], each((x, v) => { x.search = square(v, patternAt(x, n)); }), 'Search Size', { min: 5, max: 4000, step: 2, testid: 'clip-search' }),
      errorOf(active) != null ? noteLine(`${t('Average error', '평균 오차')}: ${errorOf(active).toFixed(3)} px`) : null,
    ], { icon: 'tool' }) : null;

    const at = active?.points[n];
    const marker = active ? panel('clip-marker', t('Marker', '마커'), at ? [
      ...['X', 'Y'].map((label, k) => num(label, at[k], (v) => { if (!active.lock) setMarker(active, n, k ? [active.points[n][0], v] : [v, active.points[n][1]]); }, 'Move Marker', { step: 0.5, testid: `clip-marker-${label}` })),
      check(t('Enabled', '사용'), !active.off?.[n], (v) => { if (active.lock) return; active.off ??= {}; if (v) delete active.off[n]; else active.off[n] = true; }, 'Enable Marker', 'clip-marker-on'),
      active.scores?.[n] != null ? noteLine(`${t('Correlation', '상관')}: ${active.scores[n].toFixed(3)}`) : null,
      ops(op('clip.keyframe_insert', t('Set Key', '키 지정'), {}, { icon: 'keyframe', testid: 'clip-key-insert' }), op('clip.keyframe_delete', t('Clear Key', '키 해제'), {}, { icon: 'remove', testid: 'clip-key-delete' })),
      op('clip.delete_marker', t('Delete Marker', '마커 삭제'), {}, { icon: 'delete' }),
    ] : [emptyNote(t('No marker at this frame.', '이 프레임에는 마커가 없습니다.'))], { icon: 'keyframe', closed: true }) : null;

    const fresh = markerDefaults(clip);
    const setFresh = (write) => (v) => { const next = markerDefaults(clip); write(next, v); clip.trackDefaults = next; };
    const defaults = panel('clip-defaults', t('New Markers', '새 마커'), [
      ...settingRows(fresh, setFresh, 'clip-new'),
      num(t('Pattern', '패턴'), sizeOf(fresh.pattern), setFresh((x, v) => { x.pattern = box(v / 2); x.search = square(x.search[2] - x.search[0], x.pattern); }), 'Pattern Size', { min: 3, max: 1000, step: 1, testid: 'clip-new-pattern' }),
      num(t('Search', '검색'), fresh.search[2] - fresh.search[0], setFresh((x, v) => { x.search = square(v, x.pattern); }), 'Search Size', { min: 5, max: 4000, step: 2 }),
    ], { icon: 'add', closed: true });

    const lens = clipCamera(clip);
    const setLens = (key) => (v) => { clip.camera = { ...clipCamera(clip), [key]: v }; };
    const camera = panel('clip-lens', t('Lens', '렌즈'), [
      num(t('Sensor', '센서'), lens.sensor, setLens('sensor'), 'Sensor', { min: 0.1, max: 500, step: 1, suffix: ' mm' }),
      num(t('Focal length', '초점 거리'), lens.lens, setLens('lens'), 'Focal Length', { min: 0.5, max: 10000, step: 1, suffix: ' mm', testid: 'clip-focal' }),
      num(t('Pixel aspect', '픽셀 비율'), lens.aspect, setLens('aspect'), 'Pixel Aspect', { min: 0.1, max: 10, step: 0.05 }),
      num(t('Center X', '중심 X'), lens.cx ?? clip.width / 2, setLens('cx'), 'Optical Center', { step: 1, suffix: ' px' }),
      num(t('Center Y', '중심 Y'), lens.cy ?? clip.height / 2, setLens('cy'), 'Optical Center', { step: 1, suffix: ' px' }),
      button(t('Center in Picture', '화면 중앙으로'), () => { clip.camera = { ...clipCamera(clip), cx: null, cy: null }; app.commit(t('Optical Center', '광학 중심')); }, { icon: 'move4' }),
      pick(t('Distortion', '왜곡'), lens.model, DISTORTION_MODELS, setLens('model'), 'Distortion Model', 'clip-distortion'),
      ...DISTORTION_TERMS[lens.model].map((key) => num(key.toUpperCase(), lens[key], setLens(key), 'Distortion', { step: 0.01, min: -10, max: 10, testid: `clip-${key}` })),
      look('undistorted', t('Show Undistorted', '왜곡 없이 보기'), 'clip-undistorted'),
    ], { icon: 'camera', closed: true });

    const s = solveSettings(clip);
    const setSolve = (key) => (v) => { clip.solveSettings = { ...solveSettings(clip), [key]: v }; };
    const refine = (key) => (v) => { const now = solveSettings(clip); clip.solveSettings = { ...now, refine: { ...now.refine, [key]: v } }; };
    const terms = lens.model === 'BROWN' ? [['k1', 'K1'], ['k2', 'K2'], ['k3', 'K3'], ['k4', 'K4'], ['tangential', t('P1 and P2', 'P1과 P2')]] : DISTORTION_TERMS[lens.model].map((k) => [k, k.toUpperCase()]);
    const auto = s.keyframeA == null || s.keyframeB == null;
    const end = Math.max(1, clipLength(clip) - 1);
    const solving = panel('clip-solve', t('Solve', '풀이'), [
      pick(t('Camera', '카메라'), s.model, SOLVE_MODELS, setSolve('model'), 'Solve Model', 'clip-solve-model'),
      check(t('Choose the keyframes itself', '키프레임 자동 선택'), auto, (v) => { clip.solveSettings = { ...solveSettings(clip), keyframeA: v ? null : 0, keyframeB: v ? null : end }; }, 'Solve Keyframes', 'clip-auto-keyframes'),
      ...(auto ? [] : ['A', 'B'].map((which) => num(t(`Keyframe ${which}`, `키프레임 ${which}`), s[`keyframe${which}`] + start, (v) => setSolve(`keyframe${which}`)(v - start), 'Solve Keyframes', { int: true, step: 1, min: start, max: end + start }))),
      noteLine(t('Find out as well:', '함께 구할 값:')),
      h('div', { className: 'clip-checks' }, check(t('Focal length', '초점 거리'), s.refine.focal, refine('focal'), 'Refine', 'clip-refine-focal'), check(t('Optical center', '광학 중심'), s.refine.principal, refine('principal'), 'Refine', 'clip-refine-principal'), ...terms.map(([key, label]) => check(label, s.refine[key], refine(key), 'Refine', `clip-refine-${key}`))),
      button(t('Solve Camera', '카메라 풀기'), () => view.solve(), { icon: 'camera', disabled: !app.canRun('clip.solve') }),
      ...(clip.solve ? [
        noteLine([{ PERSPECTIVE: t('Perspective', '원근'), TRIPOD: t('Tripod', '삼각대'), ORTHO: t('Far camera', '먼 카메라') }[clip.solve.kind], clip.solve.keyframes && `${t('keyframes', '키프레임')} ${clip.solve.keyframes.map((f) => f + start).join(', ')}`, clip.solve.outliers && t(`${clip.solve.outliers} markers set aside`, `마커 ${clip.solve.outliers}개 제외`)].filter(Boolean).join(', ')),
        h('div', { className: 'note-line', dataset: { testid: 'clip-solve-error' } }, `${t('Solve error', '풀이 오차')}: ${clip.solve.error.toFixed(3)} px`),
        op('clip.solve_clear', t('Clear Solution', '풀이 지우기'), {}, { icon: 'delete' }),
      ] : []),
    ], { icon: 'camera-render' });

    const scene = panel('clip-scene', t('Scene Orientation', '장면 방향'), [
      op('clip.set_origin', t('Set Origin', '원점 설정'), {}, { icon: 'tool-cursor', testid: 'clip-origin', title: t('The selected tracks\' middle becomes the origin', '선택한 트랙의 중심을 원점으로') }),
      ops(op('clip.set_plane', t('Floor', '바닥'), { plane: 'GROUND' }, { icon: 'grid', testid: 'clip-floor', title: t('3 or more selected tracks lie on the floor', '선택한 트랙 3개 이상이 바닥에 있습니다') }), op('clip.set_plane', t('Wall', '벽'), { plane: 'WALL' }, { icon: 'prim-plane', title: t('3 or more selected tracks lie on a wall', '선택한 트랙 3개 이상이 벽에 있습니다') })),
      ops(op('clip.set_axis', t('X Axis', 'X축'), { axis: 'X' }, { icon: 'empty', testid: 'clip-axis-x', title: t('The selected track lies along X', '선택한 트랙이 X축에 있습니다') }), op('clip.set_axis', t('Y Axis', 'Y축'), { axis: 'Y' }, { icon: 'empty', title: t('The selected track lies along Y', '선택한 트랙이 Y축에 있습니다') })),
      row(t('Distance', '거리'), numField({ value: state.distance, min: 0.0001, max: 100000, step: 0.1, testid: 'clip-distance', onChange: (v) => { state.distance = v; view.refresh(); } })),
      op('clip.set_scale', t('Set Scale', '크기 맞추기'), { distance: state.distance }, { icon: 'tool-measure', testid: 'clip-scale', title: t('The two selected tracks are this far apart', '선택한 두 트랙 사이의 거리') }),
      op('clip.setup_tracking_scene', t('Set Up Tracking Scene', '트래킹 장면 설정'), {}, { icon: 'scene', testid: 'clip-setup-scene' }),
    ], { icon: 'scene', closed: true });

    const hold = stabilizationSettings(clip);
    const setHold = (key, k = 1) => (v) => { clip.stabilization = { ...stabilizationSettings(clip), [key]: typeof v === 'number' ? v / k : v }; };
    const names = (ids) => (ids?.length ? ids.map((id) => clip.tracks.find((x) => x.id === id)?.name).filter(Boolean).join(', ') : t('all tracks', '모든 트랙'));
    const steady = panel('clip-steady', t('Stabilization', '안정화'), [
      look('stabilize', t('Show Stabilized', '안정화해서 보기')),
      noteLine(`${t('Place', '위치')}: ${names(hold.tracks)}`),
      op('clip.stabilize_2d_set', t('Use Selected for Place', '선택한 트랙으로 위치'), { use: 'LOCATION' }, { icon: 'tool-move', testid: 'clip-steady-place' }),
      check(t('Rotation', '회전'), hold.useRotation, setHold('useRotation'), 'Stabilization', 'clip-steady-rotation'),
      check(t('Scale', '크기'), hold.useScale, setHold('useScale'), 'Stabilization', 'clip-steady-scale'),
      ...(hold.useRotation || hold.useScale ? [noteLine(`${t('Rotation and scale', '회전과 크기')}: ${hold.rotationTracks?.length ? names(hold.rotationTracks) : names(hold.tracks)}`), op('clip.stabilize_2d_set', t('Use Selected for Rotation', '선택한 트랙으로 회전'), { use: 'ROTATION' }, { icon: 'tool-rotate' })] : []),
      num(t('Anchor frame', '기준 프레임'), hold.anchor + start, (v) => setHold('anchor')(v - start), 'Stabilization', { int: true, step: 1, min: start, max: end + start }),
      check(t('Hide the edges', '가장자리 감추기'), hold.autoscale, setHold('autoscale'), 'Stabilization', 'clip-steady-autoscale'),
      hold.autoscale ? num(t('Largest scale', '최대 배율'), hold.maxScale, setHold('maxScale'), 'Stabilization', { min: 1, max: 10, step: 0.1 }) : null,
      num(t('Hold place', '위치 강도'), hold.influenceLocation, setHold('influenceLocation'), 'Stabilization', { min: 0, max: 1, step: 0.05 }),
      hold.useRotation ? num(t('Hold rotation', '회전 강도'), hold.influenceRotation, setHold('influenceRotation'), 'Stabilization', { min: 0, max: 1, step: 0.05 }) : null,
      hold.useScale ? num(t('Hold scale', '크기 강도'), hold.influenceScale, setHold('influenceScale'), 'Stabilization', { min: 0, max: 1, step: 0.05 }) : null,
      num(t('Offset X', '이동 X'), hold.offsetX, setHold('offsetX'), 'Stabilization', { step: 1, suffix: ' px' }),
      num(t('Offset Y', '이동 Y'), hold.offsetY, setHold('offsetY'), 'Stabilization', { step: 1, suffix: ' px' }),
      num(t('Angle', '각도'), hold.angle * DEG, setHold('angle', DEG), 'Stabilization', { step: 1, suffix: '°' }),
      num(t('Scale', '크기'), hold.scale, setHold('scale'), 'Stabilization', { min: 0.01, max: 100, step: 0.05 }),
    ], { icon: 'hand', closed: true });

    const plane = (clip.planes ?? []).find((x) => x.id === clip.activePlane) ?? clip.planes?.[0] ?? null;
    const planes = panel('clip-planes', t('Plane Tracks', '평면 트랙'), [
      ...(clip.planes ?? []).map((x) => h('div', { className: `clip-row${x === plane ? ' on' : ''}${x.hide ? ' hidden' : ''}` }, h('button', { type: 'button', className: 'clip-name', title: x.name, onClick: () => { clip.activePlane = x.id; app.commitSelection(); } }, x.name), mini(x.hide ? 'eye-off' : 'eye', x.hide ? t('Show', '표시') : t('Hide', '숨기기'), !x.hide, () => { x.hide = !x.hide; app.commit(t('Hide Plane', '평면 숨기기')); }))),
      op('clip.create_plane_track', t('Create from 4 Tracks', '트랙 4개로 만들기'), {}, { icon: 'prim-plane', testid: 'clip-plane-create' }),
      ...(plane ? [
        row(t('Name', '이름'), textField({ value: plane.name, onChange: (v) => { if (v.trim()) { plane.name = v.trim(); app.commit(t('Rename Plane', '평면 이름 바꾸기')); } } })),
        pick(t('Picture', '그림'), plane.image, [[null, t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])], (v) => { plane.image = v || null; }, 'Plane Picture', 'clip-plane-image'),
        num(t('Opacity', '불투명도'), plane.opacity ?? 1, (v) => { plane.opacity = v; }, 'Plane Opacity', { min: 0, max: 1, step: 0.05 }),
        button(t('Key the Corners Here', '이 프레임에 모서리 키'), () => { if (plane.corners[n]) { setPlaneCorners(clip, plane, n, plane.corners[n]); app.commit(t('Plane Keyframe', '평면 키프레임')); } }, { icon: 'keyframe' }),
        op('clip.delete_plane_track', t('Delete Plane Track', '평면 트랙 삭제'), { plane: plane.id }, { icon: 'delete' }),
      ] : []),
    ], { icon: 'prim-plane', closed: true });

    const shown = panel('clip-view', t('View', '보기'), [
      state.view === 'GRAPH' ? row(t('Graph of', '그래프'), select({ value: state.graphMode, options: GRAPH_MODES, testid: 'clip-graph-mode', onChange: (v) => { state.graphMode = v; view.refresh(); } })) : null,
      state.view === 'DOPESHEET' ? row(t('Order', '정렬'), select({ value: state.dopeSort, options: DOPE_SORTS, testid: 'clip-dope-sort', onChange: (v) => { state.dopeSort = v; view.refresh(); } })) : null,
      num(t('Start frame', '시작 프레임'), start, (v) => { clip.start = v; }, 'Clip Start', { int: true, step: 1, testid: 'clip-start' }),
      num(t('Frame rate', '프레임 속도'), clip.fps ?? 24, (v) => { clip.fps = v; }, 'Clip Frame Rate', { min: 1, max: 240, step: 1 }),
      h('div', { className: 'clip-checks' }, look('showPattern', t('Pattern', '패턴')), look('showSearch', t('Search area', '검색 영역'), 'clip-show-search'), look('showPath', t('Path', '경로')), look('showNames', t('Names', '이름')), look('showSolve', t('Solved places', '풀린 위치')), look('showPicture', t('Picture', '화면')), look('grey', t('Gray', '흑백'))),
      state.showPath ? row(t('Path length', '경로 길이'), numField({ value: state.pathLength, int: true, min: 0, max: 100000, step: 5, onChange: (v) => { state.pathLength = v; view.refresh(); } })) : null,
    ], { icon: 'eye', closed: true });
    return [tracks, follow, finding, one, marker, defaults, camera, solving, scene, steady, planes, shown];
  };

  const masks = (clip) => {
    const { doc } = app;
    const mask = maskById(doc);
    const layer = activeMaskLayer(mask);
    const list = panel('mask-list', t('Masks', '마스크'), [
      ...(mask ? [row(t('Mask', '마스크'), select({ value: mask.id, options: doc.masks.map((m) => [m.id, m.name]), testid: 'mask-pick', onChange: (v) => { doc.activeMask = v; app.commitSelection(); } })), row(t('Name', '이름'), textField({ value: mask.name, testid: 'mask-name', onChange: (v) => { if (v.trim()) { mask.name = v.trim(); app.commit(t('Rename Mask', '마스크 이름 바꾸기')); } } }))] : [emptyNote(t('Click in the picture to draw a mask, or make one here.', '화면을 클릭해 마스크를 그리거나 여기서 만드세요.'))]),
      ops(op('mask.new', t('New', '새로'), {}, { icon: 'add', testid: 'mask-new' }), op('mask.delete', t('Delete', '삭제'), {}, { icon: 'delete', testid: 'mask-delete' })),
      row(t('Show', '보기'), select({ value: state.maskView, options: [['OUTLINE', t('Outline', '윤곽선')], ['ALPHA', t('Mask', '마스크')], ['COMBINED', t('Cut out', '잘라내기')]], testid: 'mask-view', onChange: (v) => { state.maskView = v; view.refresh(); } })),
    ], { icon: 'mod-mask' });
    if (!mask) return [list];
    const set = (key) => (v) => { layer[key] = v; };
    const layers = panel('mask-layers', t('Layers', '레이어'), [
      ...[...mask.layers].reverse().map((x) => h('div', { className: `clip-row${x === layer ? ' on' : ''}${x.hide ? ' hidden' : ''}` }, h('button', { type: 'button', className: 'clip-name', title: x.name, dataset: { testid: `mask-layer-${x.name}` }, onClick: () => { mask.active = x.id; app.commitSelection(); } }, x.name),
        mini(x.hide ? 'eye-off' : 'eye', x.hide ? t('Show', '표시') : t('Hide', '숨기기'), !x.hide, () => { x.hide = !x.hide; app.commit(t('Hide Mask Layer', '마스크 레이어 숨기기')); }),
        mini(x.lock ? 'lock' : 'unlock', x.lock ? t('Unlock', '잠금 해제') : t('Lock', '잠그기'), x.lock, () => { x.lock = !x.lock; app.commit(t('Lock Mask Layer', '마스크 레이어 잠금')); }))),
      ops(op('mask.layer_add', t('Add', '추가'), {}, { icon: 'add', testid: 'mask-layer-add' }), op('mask.layer_remove', t('Remove', '제거'), {}, { icon: 'remove' })),
      ops(op('mask.layer_move', t('Up', '위로'), { direction: 'UP' }, { icon: 'up' }), op('mask.layer_move', t('Down', '아래로'), { direction: 'DOWN' }, { icon: 'down' })),
      ...(layer ? [
        row(t('Name', '이름'), textField({ value: layer.name, onChange: (v) => { if (v.trim()) { layer.name = v.trim(); app.commit(t('Rename Mask Layer', '마스크 레이어 이름 바꾸기')); } } })),
        num(t('Opacity', '불투명도'), layer.opacity ?? 1, set('opacity'), 'Mask Opacity', { min: 0, max: 1, step: 0.05, testid: 'mask-opacity' }),
        pick(t('Blend', '합치는 방식'), layer.blend, MASK_BLENDS, set('blend'), 'Mask Blend', 'mask-blend'),
        pick(t('Falloff', '감쇠'), layer.falloff, MASK_FALLOFFS, set('falloff'), 'Mask Falloff', 'mask-falloff'),
        check(t('Invert', '반전'), layer.invert, set('invert'), 'Mask Invert', 'mask-invert'),
      ] : []),
    ], { icon: 'view-layer' });
    if (!layer) return [list, layers];
    const chosen = layer.splines.flatMap((s) => s.points.filter((p) => p.sel).map((p) => [s, p]));
    const [spline, point] = chosen[0] ?? [];
    const addShape = (shape) => app.op('mask.primitive_add', { shape, ...view.middle() });
    const shape = panel('mask-shape', t('Shape', '모양'), [
      ops(button(t('Circle', '원'), () => addShape('CIRCLE'), { icon: 'prim-circle', testid: 'mask-circle', disabled: layer.lock }), button(t('Square', '사각형'), () => addShape('SQUARE'), { icon: 'prim-plane', testid: 'mask-square', disabled: layer.lock })),
      ops(op('mask.select_all', t('Select All', '모두 선택'), {}, { icon: 'check' }), op('mask.point_delete', t('Delete', '삭제'), {}, { icon: 'delete', testid: 'mask-point-delete' })),
      ...(point ? [
        noteLine(t(`${chosen.length} selected. G moves, S scales, R rotates.`, `${chosen.length}개 선택. G 이동, S 크기, R 회전.`)),
        row(t('Handles', '핸들'), select({ value: point.type, options: MASK_HANDLES, testid: 'mask-handles', onChange: (v) => app.op('mask.handle_type_set', { type: v }) })),
        toggle({ value: spline.cyclic, label: t('Closed', '닫힘'), testid: 'mask-closed', onChange: () => app.op('mask.cyclic_toggle') }),
        num(t('Feather', '페더'), point.feather ?? 0, (v) => editMaskShape(layer, doc.frame, (splines) => { for (const x of splines) for (const p of x.points) if (p.sel) p.feather = v; }), 'Mask Feather', { min: -1, max: 1, step: 0.005, testid: 'mask-feather' }),
        op('mask.feather_weight_clear', t('Clear Feather', '페더 지우기'), {}, { icon: 'remove' }),
      ] : [emptyNote(t('Click on a point to select it, on a curve to add one there, or beside them to go on drawing.', '점을 클릭하면 선택되고, 곡선을 클릭하면 그 자리에 점이 추가되며, 빈 곳을 클릭하면 이어서 그립니다.'))]),
    ], { icon: 'curve' });
    const here = layer.keys?.find((k) => k.f === doc.frame);
    const keys = panel('mask-keys', t('Shape Keys', '모양 키'), [
      noteLine(layer.keys?.length ? `${t('Frames', '프레임')}: ${layer.keys.map((k) => k.f).join(', ')}` : t('The shape holds still. A key lets it change.', '모양이 고정되어 있습니다. 키를 넣으면 바뀔 수 있습니다.')),
      ops(op('mask.shape_key_insert', t('Insert', '삽입'), {}, { icon: 'keyframe', testid: 'mask-key-insert' }), op('mask.shape_key_clear', t('Clear', '지우기'), {}, { icon: 'remove', testid: 'mask-key-clear' })),
      here ? pick(t('To the next', '다음 키까지'), here.interp, MASK_KEY_INTERPS, (v) => { here.interp = v; }, 'Mask Key', 'mask-key-interp') : null,
    ], { icon: 'keyframe' });
    const held = spline?.parent && doc.clips?.find((c) => c.id === spline.parent.clip);
    const targets = clip ? [...clip.tracks.map((x) => [`track:${x.id}`, x.name]), ...(clip.planes ?? []).map((x) => [`plane:${x.id}`, x.name])] : [];
    const target = targets.find(([key]) => key === state.maskParent) ?? targets[0];
    const tied = panel('mask-parent', t('Follow a Track', '트랙 따라가기'), [
      held ? noteLine(`${t('Follows', '따라가는 대상')}: ${held.tracks.find((x) => x.id === spline.parent.track)?.name ?? held.planes?.find((x) => x.id === spline.parent.plane)?.name ?? '-'}`) : null,
      target ? row(t('Track', '트랙'), select({ value: target[0], options: targets, testid: 'mask-parent', onChange: (v) => { state.maskParent = v; } })) : emptyNote(t('The clip has no tracks yet.', '클립에 아직 트랙이 없습니다.')),
      ops(button(t('Follow', '따라가기'), () => { const [kind, id] = (targets.find(([key]) => key === state.maskParent) ?? target)[0].split(':'); app.op('mask.parent_set', { [kind]: id }); }, { icon: 'constraint', testid: 'mask-parent-set', disabled: !point || !target }), op('mask.parent_clear', t('Release', '해제'), {}, { icon: 'close', testid: 'mask-parent-clear' })),
    ], { icon: 'constraint' });
    return [list, layers, shape, keys, tied];
  };
  const nothing = () => [emptyNote(t('Open a video or a run of pictures', '동영상이나 연속 이미지를 여세요')), button(t('Open Clip...', '클립 열기...'), () => app.op('clip.open'), { icon: 'open' }), button(t('Open Image Sequence...', '연속 이미지 열기...'), () => app.op('clip.open_sequence'), { icon: 'ed-image' })];
  return (clip) => (state.mode === 'MASK' ? masks(clip) : clip ? tracking(clip) : nothing()).filter(Boolean);
}
