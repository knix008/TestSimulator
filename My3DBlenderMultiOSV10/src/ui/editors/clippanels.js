// The side panel of the Movie Clip Editor: the sections for tracking, and the ones for masks.
import { DOPE_SORTS } from '../../core/clipview.js';
import { SOLVE_MODELS, activeMaskLayer, clipFrameAt, clipLength, maskById, selectedTracks, solveSettings } from '../../core/clipops.js';
import { DISTORTION_MODELS, DISTORTION_TERMS, clipCamera } from '../../core/lensdist.js';
import { FEATHER_OFFSETS, MASK_BLENDS, MASK_FALLOFFS, MASK_HANDLES, MASK_KEY_INTERPS, editMaskShape } from '../../core/mask.js';
import { MOTION_MODELS, TRACK_MATCHES, box, patternAt, setMarker, setPattern, setPlaneCorners, stabilizationSettings, trackSettings } from '../../core/tracktools.js';
import { CAMERA_OBJECT, everyPlane, everyTrack, wholeClip } from '../../core/trackobjects.js';
import { missingFiles } from '../../core/clipfiles.js';
import { CLIP_PRESETS, presetList } from '../../core/trackops.js';
import { PROXY_SIZES } from '../../core/stripproxy.js';
import { askOp } from '../askop.js';
import { clipProxySettings } from '../clipproxies.js';
import { h } from '../dom.js';
import { icon } from '../icons.js';
import { enumName, nameOf, t } from '../i18n.js';
import { getOp } from '../../core/ops.js';
import { button, colorField, emptyNote, noteLine, numField, panel, row, select, textField, toggle } from '../widgets.js';
import { GRAPH_MODES } from './clipcharts.js';
import { presetName } from './cliptools.js';
import { detectSettings, markerDefaults } from './cliptrack.js';

const DEG = 180 / Math.PI;
const mini = (name, title, on, onClick, testid) => h('button', { type: 'button', className: `icon-btn clip-mini${on ? '' : ' off'}`, title, dataset: testid ? { testid } : undefined, onClick }, icon(name, 12));
const SHOWN = 2.2; // Track colours are kept as they are shown; a colour field works in linear ones.
const ops = (...buttons) => h('div', { className: 'btn-row' }, buttons);

export function clipPanels(app, state, view) {
  const op = (id, label, props = {}, { icon: name, testid, title } = {}) => button(label, () => app.op(id, props), { icon: name, testid, title: title ?? label, disabled: !app.canRun(id) });
  /** A number; `write` puts it where it belongs. */
  const num = (label, value, write, name, options = {}) => row(label, numField({ value, ...options, onChange: (v, final) => { write(v); app.changed(name, final); } }));
  const pick = (label, value, options, write, name, testid) => row(label, select({ value, options, testid, onChange: (v) => { write(v); app.changed(name, true); } }));
  const check = (label, value, write, name, testid) => toggle({ value, label, testid, onChange: (v) => { write(v); app.changed(name, true); } });
  const look = (key, label, testid) => toggle({ value: state[key], label, testid, onChange: (v) => { state[key] = v; view.refresh(); } });

  /** A list of presets: choosing one uses it, and those of one's own can be added and taken out. */
  const presets = (kind, addOp, testid) => {
    const own = app.ctx.clipPresets?.[kind] ?? [];
    const key = `preset${kind}`;
    const now = presetList(app.ctx, kind).some((x) => x.name === state[key]) ? state[key] : '';
    return row(t('Preset', '프리셋'), h('span', { className: 'clip-preset' },
      select({ value: now, options: [['', t('(choose)', '(고르기)')], ...presetList(app.ctx, kind).map((x) => [x.name, CLIP_PRESETS[kind].includes(x) ? presetName(x.name) : x.name])], testid, onChange: (v) => { state[key] = v; if (v) app.op('clip.preset_apply', { kind, name: v }); } }),
      mini('add', t('Keep as a preset', '프리셋으로 저장'), true, () => askOp(app, addOp, { height: 190, values: { name: '' } }), `${testid}-add`),
      h('button', { type: 'button', className: 'icon-btn clip-mini', title: t('Remove this preset of yours', '내가 만든 이 프리셋 제거'), disabled: !own.some((x) => x.name === now), onClick: () => app.op(addOp, { name: now, remove_active: true }) }, icon('remove', 12))));
  };
  const ask = (id, label, name, testid, height = 240) => button(label, () => askOp(app, id, { height }), { icon: name, testid, title: nameOf(getOp(id)), disabled: !app.canRun(id) });

  const eyes = (pivots) => [
    toggle({ value: state.lockSelection, label: t('Lock to selection', '선택에 고정'), testid: 'clip-lock-selection', onChange: () => app.op('clip.lock_selection_toggle') }),
    row(t('Pivot', '피벗'), select({ value: pivots.includes(state.pivot) ? state.pivot : 'MEDIAN', options: pivots, testid: 'clip-pivot', onChange: (v) => { state.pivot = v; view.refresh(); } })),
    ...['X', 'Y'].map((axis, k) => row(`${t('2D cursor', '2D 커서')} ${axis}`, numField({ value: k ? 1 - state.cursor[1] : state.cursor[0], step: 0.01, testid: `clip-cursor-${axis}`, onChange: (v) => { state.cursor = k ? [state.cursor[0], 1 - v] : [v, state.cursor[1]]; view.refresh(); } }))),
  ];

  const tracking = (clip) => {
    const n = clipFrameAt(clip, app.doc.frame);
    const start = clip.start ?? 1;
    const chosen = selectedTracks(clip);
    const active = chosen.find((x) => x.id === clip.activeTrack) ?? chosen[0] ?? null;
    const errorOf = (track) => clip.solve?.trackErrors?.[clip.solve.trackIds?.indexOf(track.id)];
    const each = (write) => (v) => { for (const x of selectedTracks(clip)) if (!x.lock) write(x, v); };

    const rows = clip.tracks.map((track) => h('div', { className: `clip-row${track.sel ? ' on' : ''}${track.hide ? ' hidden' : ''}` },
      h('button', { type: 'button', className: 'clip-name', title: track.name, dataset: { testid: `clip-track-${track.name}` }, onClick: (e) => view.selectTrack(track, e.shiftKey || e.ctrlKey) }, `${track.name} (${Object.keys(track.points).length})`),
      errorOf(track) != null ? h('span', { className: 'clip-error', title: t('How far the solve is from this track, in pixels', '풀이와 이 트랙의 차이(픽셀)') }, errorOf(track).toFixed(2)) : null,
      mini(track.hide ? 'eye-off' : 'eye', track.hide ? t('Show', '표시') : t('Hide', '숨기기'), !track.hide, () => { track.hide = !track.hide; if (track.hide) track.sel = false; app.commit(t('Hide Track', '트랙 숨기기')); }),
      mini(track.lock ? 'lock' : 'unlock', track.lock ? t('Unlock', '잠금 해제') : t('Lock', '잠그기'), track.lock, () => { track.lock = !track.lock; app.commit(t('Lock Track', '트랙 잠금')); })));

    const whole = wholeClip(clip);
    const object = clip.trackingObject ?? null;
    const objectRow = (name, id, glyph, count) => h('div', { className: `clip-row${(object?.id ?? null) === id ? ' on' : ''}` }, icon(glyph, 13), h('button', { type: 'button', className: 'clip-name', title: name, dataset: { testid: `clip-object-${name}` }, onClick: () => app.op('clip.tracking_object_select', { name }) }, `${id ? name : t('Camera', '카메라')} (${count})`));
    const objects = panel('clip-objects', t('Tracking Objects', '추적 오브젝트'), [
      objectRow(CAMERA_OBJECT, null, 'camera', whole.tracks.length),
      ...(whole.objects ?? []).map((o) => objectRow(o.name, o.id, 'object', o.tracks.length)),
      ops(op('clip.tracking_object_new', t('Add', '추가'), {}, { icon: 'add', testid: 'clip-object-new' }), op('clip.tracking_object_remove', t('Remove', '제거'), {}, { icon: 'remove', testid: 'clip-object-remove' })),
      ...(object ? [
        row(t('Name', '이름'), textField({ value: object.name, testid: 'clip-object-name', onChange: (v) => { const name = v.trim(); if (!name || name === CAMERA_OBJECT || whole.objects.some((o) => o !== object && o.name === name)) return; for (const o of app.doc.objects) for (const c of o.constraints ?? []) if (c.object === object.name && (c.clip ?? app.doc.clips[0]?.id) === whole.id) c.object = name; object.name = name; app.commit(t('Rename Tracking Object', '추적 오브젝트 이름 바꾸기')); } })),
        num(t('Scale', '배율'), object.scale ?? 1, (v) => { object.scale = v; }, 'Object Scale', { min: 0.0001, max: 10000, step: 0.1, testid: 'clip-object-scale' }),
        ask('clip.set_solution_scale', t('Set Scale from Distance', '거리로 배율 맞추기'), 'tool-measure', 'clip-object-set-scale', 190),
      ] : []),
    ], { icon: 'object', closed: !object });

    const lacking = missingFiles(whole);
    const tracks = panel('clip-list', t('Tracks', '트랙'), [
      ...(lacking ? [noteLine(`${whole.kind === 'VIDEO' ? t('The movie is not in this project', '영상이 이 프로젝트에 없습니다') : t(`${lacking} pictures are not in this project`, `이미지 ${lacking}장이 이 프로젝트에 없습니다`)}: ${whole.missing ?? ''}`), op('clip.find_files', t('Find Files...', '파일 찾기...'), {}, { icon: 'open', testid: 'clip-find-files', title: t('Tracks and solves stay; on the desktop one picture of a run is enough', '트랙과 풀이는 그대로 남습니다. 데스크톱에서는 연속 이미지 중 하나만 고르면 됩니다') })] : []),
      noteLine(`${clip.name}: ${clipLength(clip)} ${t('frames', '프레임')}, ${clip.width}×${clip.height}`),
      clip.tracks.length ? h('div', { className: 'clip-list' }, rows) : emptyNote(t('Click on a feature in the picture to place a marker on it.', '화면의 특징점을 클릭하면 마커가 놓입니다.')),
      ops(op('clip.select_all', t('Select All', '모두 선택'), {}, { icon: 'select-all' }), op('clip.join_tracks', t('Join', '합치기'), { active: active?.id }, { icon: 'join', testid: 'clip-join' })),
      ops(op('clip.hide_tracks', t('Hide', '숨기기'), {}, { icon: 'eye-off' }), op('clip.hide_tracks_clear', t('Show All', '모두 표시'), {}, { icon: 'eye' })),
      ops(op('clip.copy_tracks', t('Copy', '복사'), {}, { icon: 'copy' }), op('clip.paste_tracks', t('Paste', '붙여넣기'), {}, { icon: 'paste' })),
      ops(op('clip.lock_tracks', t('Lock', '잠그기'), { action: 'LOCK' }, { icon: 'lock' }), op('clip.lock_tracks', t('Unlock', '잠금 해제'), { action: 'UNLOCK' }, { icon: 'unlock' })),
    ], { icon: 'tool-cursor' });

    const follow = panel('clip-follow', t('Tracking', '추적'), [
      ops(op('clip.track_markers', t('1 Back', '1칸 뒤로'), { backwards: true, action: 'STEP' }, { icon: 'prev', testid: 'clip-step-back', title: t('Track one frame backward', '한 프레임 뒤로 추적') }), op('clip.track_markers', t('1 Forward', '1칸 앞으로'), { action: 'STEP' }, { icon: 'next', testid: 'clip-step-forward', title: t('Track one frame forward', '한 프레임 앞으로 추적') })),
      ops(op('clip.refine_markers', t('Refine', '다듬기'), {}, { icon: 'snap', testid: 'clip-refine', title: t('Refine against the keyframe before', '앞쪽 키프레임에 맞춰 다듬기') }), op('clip.refine_markers', t('Backwards', '거꾸로'), { backwards: true }, { icon: 'snap', title: t('Refine against the keyframe after', '뒤쪽 키프레임에 맞춰 다듬기') })),
      noteLine(t('Clear the path:', '경로 지우기:')),
      ops(op('clip.clear_track_path', t('Before', '이전'), { action: 'UPTO' }, { testid: 'clip-clear-before', title: t('Clear the path before this frame', '이 프레임 앞의 경로 지우기') }), op('clip.clear_track_path', t('After', '이후'), { action: 'REMAINED' }, { testid: 'clip-clear-after', title: t('Clear the path after this frame', '이 프레임 뒤의 경로 지우기') }), op('clip.clear_track_path', t('All', '모두'), { action: 'ALL' }, { title: t('Clear the whole path but this marker', '이 마커만 남기고 경로 지우기') })),
    ], { icon: 'next' });

    const clean = { frames: 5, error: 0, action: 'SELECT', threshold: 5, ...clip.clean };
    const setClean = (key) => (v) => { clip.clean = { ...clean, ...clip.clean, [key]: v }; };
    const cleaning = panel('clip-clean', t('Clean Up', '정리'), [
      num(t('Frames', '프레임'), clean.frames, setClean('frames'), 'Clean Settings', { min: 0, max: 100000, int: true, step: 1, testid: 'clip-clean-frames' }),
      num(t('Error', '오차'), clean.error, setClean('error'), 'Clean Settings', { min: 0, max: 1000, step: 0.5, suffix: ' px' }),
      pick(t('Do', '동작'), clean.action, ['SELECT', 'DELETE_TRACK', 'DELETE_SEGMENTS'], setClean('action'), 'Clean Settings', 'clip-clean-action'),
      op('clip.clean_tracks', t('Clean Tracks', '트랙 정리'), { frames: clean.frames, error: clean.error, action: clean.action }, { icon: 'reset', testid: 'clip-clean', title: t('Tracks followed for fewer frames, or farther from the solve than the error', '추적한 프레임이 더 적거나 풀이와 오차보다 멀리 떨어진 트랙') }),
      num(t('Threshold', '임계값'), clean.threshold, setClean('threshold'), 'Clean Settings', { min: 0, max: 1000, step: 1, suffix: ' px' }),
      op('clip.filter_tracks', t('Filter Tracks', '튀는 트랙 찾기'), { track_threshold: clean.threshold }, { icon: 'search', testid: 'clip-filter', title: t('Selects tracks that jump away from how the others move', '다른 트랙과 다르게 튀는 트랙을 선택합니다') }),
      ask('clip.average_tracks', t('Average Tracks', '트랙 평균 내기'), 'join', 'clip-average', 190),
    ], { icon: 'reset', closed: true });

    /** Drawing areas, over the clip or round the selected markers, and taking them away. */
    const areas = (to, list, testid) => h('div', { className: 'btn-row' }, op('clip.area_draw', t('Draw Area', '영역 그리기'), { to }, { icon: 'tool-lasso', testid: `${testid}-draw`, title: to === 'CLIP' ? t('Drag round a part of the picture', '화면의 일부를 끌어서 둘러쌉니다') : t('Drag round what the pattern is to be compared by', '패턴에서 비교할 부분을 끌어서 둘러쌉니다') }), op('clip.area_clear', `${t('Clear', '지우기')} (${list?.length ?? 0})`, { to }, { icon: 'remove', testid: `${testid}-clear` }));
    const detect = detectSettings(clip);
    const setDetect = (key) => (v) => { clip.detect = { ...detectSettings(clip), [key]: v }; };
    const finding = panel('clip-detect', t('Detect Features', '특징점 찾기'), [
      num(t('Threshold', '임계값'), detect.threshold, setDetect('threshold'), 'Detect Settings', { min: 0.001, max: 1, step: 0.01 }),
      num(t('Distance', '거리'), detect.distance, setDetect('distance'), 'Detect Settings', { min: 1, max: 10000, step: 5, int: true, testid: 'clip-detect-distance' }),
      num(t('Margin', '여백'), detect.margin, setDetect('margin'), 'Detect Settings', { min: 0, max: 10000, step: 4, int: true }),
      num(t('At most', '최대 개수'), detect.count, setDetect('count'), 'Detect Settings', { min: 1, max: 1000, step: 10, int: true }),
      pick(t('Where', '위치'), detect.placement, [['FRAME', t('Whole picture', '화면 전체')], ['INSIDE', t('Inside the areas', '영역 안')], ['OUTSIDE', t('Outside the areas', '영역 밖')]], setDetect('placement'), 'Detect Settings', 'clip-detect-placement'),
      areas('CLIP', wholeClip(clip).areas, 'clip-area'),
      op('clip.detect_features', t('Detect', '찾기'), {}, { icon: 'search', testid: 'clip-detect' }),
    ], { icon: 'search', closed: true });

    /** The rows a track has and the defaults of new ones share. */
    const settingRows = (s, set, id) => [
      pick(t('Motion', '움직임'), s.model, MOTION_MODELS, set((x, v) => { x.model = v; }), 'Motion Model', `${id}-model`),
      pick(t('Match', '비교 대상'), s.match, TRACK_MATCHES, set((x, v) => { x.match = v; }), 'Match', `${id}-match`),
      num(t('Correlation', '상관'), s.minCorrelation, set((x, v) => { x.minCorrelation = v; }), 'Correlation', { min: 0, max: 1, step: 0.05 }),
      num(t('Margin', '여백'), s.margin, set((x, v) => { x.margin = v; }), 'Margin', { min: 0, max: 1000, int: true, step: 1 }),
      num(t('Weight', '가중치'), s.weight, set((x, v) => { x.weight = v; }), 'Weight', { min: 0, max: 1, step: 0.05, testid: `${id}-weight` }),
      num(t('Frame limit', '프레임 제한'), s.frameLimit, set((x, v) => { x.frameLimit = v; }), 'Frame Limit', { min: 0, max: 32767, int: true, step: 1, testid: `${id}-limit` }),
      h('div', { className: 'clip-checks' }, check(t('Prepass', '전체 먼저 검색'), s.prepass, set((x, v) => { x.prepass = v; }), 'Prepass', `${id}-prepass`), check(t('Normalize', '밝기 보정'), s.normalize, set((x, v) => { x.normalize = v; }), 'Normalize', `${id}-normalize`), check(t('Use areas', '영역 사용'), s.useMask, set((x, v) => { x.useMask = v; }), 'Use Areas', `${id}-mask`)),
      row(t('Channels', '채널'), h('span', { className: 'clip-channels' }, [['red', 'R'], ['green', 'G'], ['blue', 'B']].map(([key, label]) => check(label, s[key], set((x, v) => { x[key] = v; const now = trackSettings(x); if (!now.red && !now.green && !now.blue) x[key] = true; }), 'Channels')))),
    ];
    const sizeOf = (quad) => Math.max(...quad.map((p) => p[0])) - Math.min(...quad.map((p) => p[0]));
    const resize = (quad, size) => { const k = size / (sizeOf(quad) || 1); return quad.map((p) => [p[0] * k, p[1] * k]); };
    const square = (size, pattern) => { const s = Math.max(size / 2, ...pattern.flat().map(Math.abs)); return [-s, -s, s, s]; };

    const one = active ? panel('clip-track', chosen.length > 1 ? t(`Track Settings (${chosen.length})`, `트랙 설정 (${chosen.length}개)`) : t('Track Settings', '트랙 설정'), [
      row(t('Name', '이름'), textField({ value: active.name, testid: 'clip-name', onChange: (v) => { const name = v.trim(); if (name && !clip.tracks.some((x) => x !== active && x.name === name)) { active.name = name; app.commit(t('Rename Track', '트랙 이름 바꾸기')); } } })),
      ...settingRows(trackSettings(active), each, 'clip-set'),
      areas('TRACK', active.areas, 'clip-set-area'),
      num(t('Stabilization weight', '안정화 가중치'), trackSettings(active).steadyWeight, each((x, v) => { x.steadyWeight = v; }), 'Stabilization Weight', { min: 0, max: 1, step: 0.05, testid: 'clip-set-steady' }),
      num(t('Pattern', '패턴'), sizeOf(patternAt(active, n)), each((x, v) => setPattern(x, n, resize(patternAt(x, n), v))), 'Pattern Size', { min: 3, max: 1000, step: 1, testid: 'clip-pattern' }),
      num(t('Search', '검색'), trackSettings(active).search[2] - trackSettings(active).search[0], each((x, v) => { x.search = square(v, patternAt(x, n)); }), 'Search Size', { min: 5, max: 4000, step: 2, testid: 'clip-search' }),
      toggle({ value: Boolean(active.color), label: t('Its own color', '개별 색'), testid: 'clip-custom-color', onChange: (v) => { for (const x of chosen) if (!x.lock) { if (v) x.color ??= [0.35, 0.6, 1]; else delete x.color; } app.commit(t('Track Color', '트랙 색')); } }),
      active.color ? row(t('Color', '색'), colorField({ value: active.color.map((v) => v ** SHOWN), testid: 'clip-color', onChange: (v, final) => { for (const x of selectedTracks(clip)) if (!x.lock) x.color = v.map((q) => q ** (1 / SHOWN)); app.changed(t('Track Color', '트랙 색'), final); } })) : null,
      presets('COLOR', 'clip.track_color_preset_add', 'clip-preset-color'),
      ops(op('clip.track_settings_to_track', t('Copy Settings', '설정 복사'), {}, { icon: 'copy', testid: 'clip-copy-settings', title: t('From the active track to the other selected ones', '활성 트랙에서 선택한 다른 트랙으로') }), op('clip.track_copy_color', t('Copy Color', '색 복사'), {}, { icon: 'color', title: t('From the active track to the other selected ones', '활성 트랙에서 선택한 다른 트랙으로') })),
      op('clip.track_settings_as_default', t('Use for New Markers', '새 마커의 설정으로'), {}, { icon: 'settings', testid: 'clip-as-default' }),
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
      presets('TRACKING', 'clip.tracking_settings_preset_add', 'clip-preset-tracking'),
      ...settingRows(fresh, setFresh, 'clip-new'),
      num(t('Pattern', '패턴'), sizeOf(fresh.pattern), setFresh((x, v) => { x.pattern = box(v / 2); x.search = square(x.search[2] - x.search[0], x.pattern); }), 'Pattern Size', { min: 3, max: 1000, step: 1, testid: 'clip-new-pattern' }),
      num(t('Search', '검색'), fresh.search[2] - fresh.search[0], setFresh((x, v) => { x.search = square(v, x.pattern); }), 'Search Size', { min: 5, max: 4000, step: 2 }),
    ], { icon: 'add', closed: true });

    const lens = clipCamera(clip);
    const setLens = (key) => (v) => { clip.camera = { ...clipCamera(clip), [key]: v }; };
    const camera = panel('clip-lens', t('Lens', '렌즈'), [
      presets('CAMERA', 'clip.camera_preset_add', 'clip-preset-camera'),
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
      ops(ask('clip.apply_solution_scale', t('Apply Scale', '배율 적용'), 'tool-scale', 'clip-apply-scale', 190), op('clip.bundles_to_mesh', t('To Mesh', '메쉬로'), {}, { icon: 'mesh', testid: 'clip-to-mesh', title: t('The solved places of the selected tracks become a mesh', '선택한 트랙의 풀린 위치를 메쉬로') })),
      ops(op('clip.track_to_empty', t('To Empty', '엠프티로'), {}, { icon: 'empty', testid: 'clip-to-empty', title: t('An empty that follows each selected track', '선택한 트랙마다 따라가는 엠프티') }), op('clip.constraint_to_fcurve', t('Bake', '굽기'), {}, { icon: 'keyframe', title: t('What solver and follow constraints do to the selected objects becomes keys', '선택한 오브젝트의 솔버·추적 컨스트레인트를 키로 굽습니다') })),
      op('clip.setup_tracking_scene', t('Set Up Tracking Scene', '트래킹 장면 설정'), {}, { icon: 'scene', testid: 'clip-setup-scene' }),
    ], { icon: 'scene', closed: true });

    const hold = stabilizationSettings(clip);
    const setHold = (key, k = 1) => (v) => { clip.stabilization = { ...stabilizationSettings(clip), [key]: typeof v === 'number' ? v / k : v }; };
    const names = (ids) => (ids?.length ? ids.map((id) => clip.tracks.find((x) => x.id === id)?.name).filter(Boolean).join(', ') : t('all tracks', '모든 트랙'));
    const held = (part, listKey, indexKey, testid) => {
      const ids = hold[listKey] ?? [];
      return [
        ...ids.map((id, i) => h('div', { className: `clip-row${i === (hold[indexKey] ?? 0) ? ' on' : ''}` }, h('button', { type: 'button', className: 'clip-name', onClick: () => { clip.stabilization = { ...stabilizationSettings(clip), [indexKey]: i }; app.commitSelection(); } }, whole.tracks.find((x) => x.id === id)?.name ?? '-'))),
        h('div', { className: 'btn-row' }, [['add', 'add', t('Add the selected tracks', '선택한 트랙 추가')], ['remove', 'remove', t('Remove the chosen one', '고른 트랙 제거')], ['select', 'select-linked', t('Select these tracks', '이 트랙들 선택')]].map(([act, glyph, title]) => op(`clip.stabilize_2d_${part}${act}`, '', {}, { icon: glyph, testid: `${testid}-${act}`, title }))),
      ];
    };
    const steady = panel('clip-steady', t('Stabilization', '안정화'), [
      look('stabilize', t('Show Stabilized', '안정화해서 보기')),
      check(t('Use', '사용'), hold.use, setHold('use'), 'Stabilization', 'clip-steady-use'),
      noteLine(`${t('Place', '위치')}: ${names(hold.tracks)}`),
      ...held('', 'tracks', 'activeTrack', 'clip-steady-tracks'),
      op('clip.stabilize_2d_set', t('Use Selected for Place', '선택한 트랙으로 위치'), { use: 'LOCATION' }, { icon: 'tool-move', testid: 'clip-steady-place' }),
      check(t('Rotation', '회전'), hold.useRotation, setHold('useRotation'), 'Stabilization', 'clip-steady-rotation'),
      check(t('Scale', '크기'), hold.useScale, setHold('useScale'), 'Stabilization', 'clip-steady-scale'),
      ...(hold.useRotation || hold.useScale ? [noteLine(`${t('Rotation and scale', '회전과 크기')}: ${hold.rotationTracks?.length ? names(hold.rotationTracks) : names(hold.tracks)}`), ...held('rotation_', 'rotationTracks', 'activeRotation', 'clip-steady-turn'), op('clip.stabilize_2d_set', t('Use Selected for Rotation', '선택한 트랙으로 회전'), { use: 'ROTATION' }, { icon: 'tool-rotate' })] : []),
      num(t('Anchor frame', '기준 프레임'), hold.anchor + start, (v) => setHold('anchor')(v - start), 'Stabilization', { int: true, step: 1, min: start, max: end + start }),
      check(t('Hide the edges', '가장자리 감추기'), hold.autoscale, setHold('autoscale'), 'Stabilization', 'clip-steady-autoscale'),
      hold.autoscale ? num(t('Largest scale', '최대 배율'), hold.maxScale, setHold('maxScale'), 'Stabilization', { min: 1, max: 10, step: 0.1 }) : null,
      num(t('Hold place', '위치 강도'), hold.influenceLocation, setHold('influenceLocation'), 'Stabilization', { min: 0, max: 1, step: 0.05 }),
      hold.useRotation ? num(t('Hold rotation', '회전 강도'), hold.influenceRotation, setHold('influenceRotation'), 'Stabilization', { min: 0, max: 1, step: 0.05 }) : null,
      hold.useScale ? num(t('Hold scale', '크기 강도'), hold.influenceScale, setHold('influenceScale'), 'Stabilization', { min: 0, max: 1, step: 0.05 }) : null,
      pick(t('Turn and scale around', '회전·크기 중심'), hold.around, [['TRACKS', t('The tracks', '트랙')], ['MIDDLE', t('Middle of the picture', '화면 가운데')]], setHold('around'), 'Stabilization', 'clip-steady-around'),
      num(t('Offset X', '이동 X'), hold.offsetX, setHold('offsetX'), 'Stabilization', { step: 1, suffix: ' px' }),
      num(t('Offset Y', '이동 Y'), hold.offsetY, setHold('offsetY'), 'Stabilization', { step: 1, suffix: ' px' }),
      num(t('Angle', '각도'), hold.angle * DEG, setHold('angle', DEG), 'Stabilization', { step: 1, suffix: '°' }),
      num(t('Scale', '크기'), hold.scale, setHold('scale'), 'Stabilization', { min: 0.01, max: 100, step: 0.05 }),
    ], { icon: 'hand', closed: true });

    const plane = (clip.planes ?? []).find((x) => x.id === clip.activePlane) ?? clip.planes?.[0] ?? null;
    const planes = panel('clip-planes', t('Plane Tracks', '평면 트랙'), [
      ...(clip.planes ?? []).map((x) => h('div', { className: `clip-row${x === plane ? ' on' : ''}${x.hide ? ' hidden' : ''}` }, h('button', { type: 'button', className: 'clip-name', title: x.name, onClick: () => { clip.activePlane = x.id; for (const y of clip.planes) y.sel = y === x; app.commitSelection(); } }, x.name), mini(x.hide ? 'eye-off' : 'eye', x.hide ? t('Show', '표시') : t('Hide', '숨기기'), !x.hide, () => { x.hide = !x.hide; app.commit(t('Hide Plane', '평면 숨기기')); }))),
      op('clip.create_plane_track', t('Create from 4 Tracks', '트랙 4개로 만들기'), {}, { icon: 'prim-plane', testid: 'clip-plane-create' }),
      ...(plane ? [
        row(t('Name', '이름'), textField({ value: plane.name, onChange: (v) => { if (v.trim()) { plane.name = v.trim(); app.commit(t('Rename Plane', '평면 이름 바꾸기')); } } })),
        pick(t('Picture', '그림'), plane.image, [[null, t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])], (v) => { plane.image = v || null; }, 'Plane Picture', 'clip-plane-image'),
        num(t('Opacity', '불투명도'), plane.opacity ?? 1, (v) => { plane.opacity = v; }, 'Plane Opacity', { min: 0, max: 1, step: 0.05 }),
        op('clip.new_image_from_plane_marker', t('New Image from Here', '이 프레임에서 새 이미지'), {}, { icon: 'image', testid: 'clip-plane-new-image', title: t('What the plane covers now becomes its picture', '지금 평면이 덮은 부분을 그림으로 만듭니다') }),
        op('clip.update_image_from_plane_marker', t('Update Image', '이미지 갱신'), {}, { icon: 'refresh', testid: 'clip-plane-update-image' }),
        button(t('Key the Corners Here', '이 프레임에 모서리 키'), () => { if (plane.corners[n]) { setPlaneCorners(clip, plane, n, plane.corners[n]); app.commit(t('Plane Keyframe', '평면 키프레임')); } }, { icon: 'keyframe' }),
        op('clip.delete_plane_track', t('Delete Plane Track', '평면 트랙 삭제'), { plane: plane.id }, { icon: 'delete' }),
      ] : []),
    ], { icon: 'prim-plane', closed: true });

    const proxy = clipProxySettings(clip);
    const setProxy = (key) => (v) => { clip.proxy = { ...clipProxySettings(clip), [key]: v }; };
    const footage = panel('clip-footage', t('Clip', '클립'), [
      num(t('Start frame', '시작 프레임'), start, (v) => { clip.start = v; }, 'Clip Start', { int: true, step: 1, testid: 'clip-start' }),
      num(t('Frame rate', '프레임 속도'), clip.fps ?? 24, (v) => { clip.fps = v; }, 'Clip Frame Rate', { min: 1, max: 240, step: 1 }),
      ops(op('clip.prefetch', t('Prefetch', '미리 읽기'), {}, { icon: 'history', testid: 'clip-prefetch', title: t('Decode frames ahead (P)', '프레임을 미리 읽기 (P)') }), op('clip.reload', t('Reload', '다시 읽기'), {}, { icon: 'refresh', testid: 'clip-reload' })),
      op('clip.set_scene_frames', t('Set Scene Frames', '장면 프레임 맞추기'), {}, { icon: 'clock', testid: 'clip-scene-frames' }),
      op('clip.set_active_clip', t('Use Size in Scene', '장면에 크기 적용'), {}, { icon: 'ed-clip', testid: 'clip-set-active', title: t('This becomes the scene\'s clip, and renders get its size', '장면의 클립으로 삼고 렌더 크기를 맞춥니다') }),
      op('clip.set_viewport_background', t('Set as Background', '카메라 배경으로'), {}, { icon: 'image', testid: 'clip-background' }),
    ], { icon: 'ed-clip', closed: true });
    const proxies = panel('clip-proxy', t('Proxy', '프록시'), [
      row(t('Sizes', '크기'), h('span', { className: 'clip-checks' }, PROXY_SIZES.map((size) => check(`${size}%`, proxy.sizes.includes(size), (v) => setProxy('sizes')(PROXY_SIZES.filter((x) => (x === size ? v : proxy.sizes.includes(x)))), 'Proxy', `clip-proxy-${size}`)))),
      num(t('Quality', '품질'), proxy.quality, setProxy('quality'), 'Proxy', { min: 1, max: 100, int: true, step: 5 }),
      check(t('Undistorted ones too', '왜곡을 편 것도'), proxy.undistorted, setProxy('undistorted'), 'Proxy', 'clip-proxy-undistorted'),
      check(t('Replace those there are', '있는 것도 새로 만들기'), proxy.overwrite, setProxy('overwrite'), 'Proxy'),
      ops(op('clip.rebuild_proxy', t('Build', '만들기'), {}, { icon: 'proxy', testid: 'clip-proxy-build' }), op('clip.delete_proxy', t('Delete', '삭제'), {}, { icon: 'delete', testid: 'clip-proxy-delete' })),
      check(t('Show the proxy', '프록시로 보기'), proxy.use, setProxy('use'), 'Proxy', 'clip-proxy-use'),
      proxy.use ? pick(t('Shown size', '볼 크기'), proxy.show, PROXY_SIZES.map((x) => [x, `${x}%`]), (v) => setProxy('show')(Number(v)), 'Proxy', 'clip-proxy-show') : null,
      noteLine(t('Tracking always reads the clip itself.', '추적은 항상 원본 클립을 읽습니다.')),
    ], { icon: 'proxy', closed: true });
    const shown = panel('clip-view', t('View', '보기'), [
      state.view === 'GRAPH' ? row(t('Graph of', '그래프'), select({ value: state.graphMode, options: GRAPH_MODES, testid: 'clip-graph-mode', onChange: (v) => { state.graphMode = v; view.refresh(); } })) : null,
      state.view === 'DOPESHEET' ? row(t('Order', '정렬'), select({ value: state.dopeSort, options: DOPE_SORTS, testid: 'clip-dope-sort', onChange: (v) => { state.dopeSort = v; view.refresh(); } })) : null,
      ...(state.view === 'DOPESHEET' ? [look('dopeInvert', t('Reverse order', '거꾸로 정렬'), 'clip-dope-invert'), look('dopeSelected', t('Only selected', '선택한 것만')), look('dopeHidden', t('Hidden too', '숨긴 것도'))] : []),
      state.view !== 'CLIP' ? look('lockTime', t('Lock to time cursor (L)', '시간 커서에 고정 (L)'), 'clip-lock-time') : null,
      ...eyes(['MEDIAN', 'BOUNDS', 'INDIVIDUAL', 'CURSOR']),
      h('div', { className: 'clip-checks' }, look('showPattern', t('Pattern', '패턴')), look('showSearch', t('Search area', '검색 영역'), 'clip-show-search'), look('showPath', t('Path', '경로')), look('showNames', t('Names', '이름')), look('showSolve', t('Solved places', '풀린 위치')), look('showPicture', t('Picture', '화면')), look('grey', t('Gray', '흑백')), look('showDisabled', t('Disabled', '꺼진 마커'), 'clip-show-disabled'), look('showStrip', t('Frame strip', '프레임 띠'))),
      state.showPath ? row(t('Path length', '경로 길이'), numField({ value: state.pathLength, int: true, min: 0, max: 100000, step: 5, onChange: (v) => { state.pathLength = v; view.refresh(); } })) : null,
    ], { icon: 'eye', closed: true });
    return [objects, tracks, follow, finding, one, marker, defaults, cleaning, camera, solving, scene, object ? null : steady, planes, footage, proxies, shown];
  };

  const masks = (clip) => {
    const { doc } = app;
    const mask = maskById(doc);
    const layer = activeMaskLayer(mask);
    const list = panel('mask-list', t('Masks', '마스크'), [
      ...(mask ? [row(t('Mask', '마스크'), select({ value: mask.id, options: doc.masks.map((m) => [m.id, m.name]), testid: 'mask-pick', onChange: (v) => { doc.activeMask = v; app.commitSelection(); } })), row(t('Name', '이름'), textField({ value: mask.name, testid: 'mask-name', onChange: (v) => { if (v.trim()) { mask.name = v.trim(); app.commit(t('Rename Mask', '마스크 이름 바꾸기')); } } }))] : [emptyNote(t('Click in the picture to draw a mask, or make one here.', '화면을 클릭해 마스크를 그리거나 여기서 만드세요.'))]),
      ops(op('mask.new', t('New', '새로'), {}, { icon: 'add', testid: 'mask-new' }), op('mask.remove', t('Delete', '삭제'), {}, { icon: 'delete', testid: 'mask-delete' })),
      row(t('Show', '보기'), select({ value: state.maskView, options: [['OUTLINE', t('Outline', '윤곽선')], ['ALPHA', t('Mask', '마스크')], ['COMBINED', t('Cut out', '잘라내기')]], testid: 'mask-view', onChange: (v) => { state.maskView = v; view.refresh(); } })),
    ], { icon: 'mod-mask' });
    if (!mask) return [list];
    const set = (key) => (v) => { layer[key] = v; };
    const layers = panel('mask-layers', t('Layers', '레이어'), [
      ...[...mask.layers].reverse().map((x) => h('div', { className: `clip-row${x === layer ? ' on' : ''}${x.hide ? ' hidden' : ''}` }, h('button', { type: 'button', className: 'clip-name', title: x.name, dataset: { testid: `mask-layer-${x.name}` }, onClick: () => { mask.active = x.id; app.commitSelection(); } }, x.name),
        mini(x.hide ? 'eye-off' : 'eye', x.hide ? t('Show', '표시') : t('Hide', '숨기기'), !x.hide, () => { x.hide = !x.hide; app.commit(t('Hide Mask Layer', '마스크 레이어 숨기기')); }),
        mini('render', (x.hideRender ?? x.hide) ? t('Let it count in the picture', '결과에 반영하기') : t('Leave it out of the picture', '결과에서 빼기'), !(x.hideRender ?? x.hide), () => { x.hideRender = !(x.hideRender ?? x.hide); app.commit(t('Mask Layer in the Picture', '마스크 레이어 결과 반영')); }, `mask-render-${x.name}`),
        mini(x.lock ? 'lock' : 'unlock', x.lock ? t('Unlock', '잠금 해제') : t('Lock', '잠그기'), x.lock, () => { x.lock = !x.lock; app.commit(t('Lock Mask Layer', '마스크 레이어 잠금')); }))),
      ops(op('mask.layer_add', t('Add', '추가'), {}, { icon: 'add', testid: 'mask-layer-add' }), op('mask.layer_remove', t('Remove', '제거'), {}, { icon: 'remove' })),
      ops(op('mask.hide_view_set', t('Hide', '숨기기'), {}, { icon: 'hide', title: t('Hide the layers with something selected', '선택한 것이 있는 레이어 숨기기') }), op('mask.hide_view_clear', t('Show All', '모두 표시'), {}, { icon: 'show' })),
      ops(op('mask.layer_move', t('Up', '위로'), { direction: 'UP' }, { icon: 'up' }), op('mask.layer_move', t('Down', '아래로'), { direction: 'DOWN' }, { icon: 'down' })),
      ...(layer ? [
        row(t('Name', '이름'), textField({ value: layer.name, onChange: (v) => { if (v.trim()) { layer.name = v.trim(); app.commit(t('Rename Mask Layer', '마스크 레이어 이름 바꾸기')); } } })),
        num(t('Opacity', '불투명도'), layer.opacity ?? 1, set('opacity'), 'Mask Opacity', { min: 0, max: 1, step: 0.05, testid: 'mask-opacity' }),
        pick(t('Blend', '합치는 방식'), layer.blend, MASK_BLENDS, set('blend'), 'Mask Blend', 'mask-blend'),
        pick(t('Falloff', '감쇠'), layer.falloff, MASK_FALLOFFS, set('falloff'), 'Mask Falloff', 'mask-falloff'),
        check(t('Invert', '반전'), layer.invert, set('invert'), 'Mask Invert', 'mask-invert'),
        check(t('Curves inside others are holes', '안쪽 곡선은 구멍'), Boolean(layer.holes), (v) => { if (v) layer.holes = true; else delete layer.holes; }, 'Mask Holes', 'mask-holes'),
        check(t('Fill where a curve crosses itself', '겹친 곳도 채우기'), layer.overlap !== false, (v) => { if (v) delete layer.overlap; else layer.overlap = false; }, 'Mask Overlap', 'mask-overlap'),
      ] : []),
    ], { icon: 'view-layer' });
    if (!layer) return [list, layers];
    const chosen = layer.splines.flatMap((s) => s.points.filter((p) => p.sel).map((p) => [s, p]));
    const [spline, point] = chosen[0] ?? [];
    const addShape = (shape) => app.op('mask.primitive_add', { shape, ...view.middle() });
    const shape = panel('mask-shape', t('Shape', '모양'), [
      ops(button(t('Circle', '원'), () => addShape('CIRCLE'), { icon: 'prim-circle', testid: 'mask-circle', disabled: layer.lock }), button(t('Square', '사각형'), () => addShape('SQUARE'), { icon: 'prim-plane', testid: 'mask-square', disabled: layer.lock })),
      ops(op('mask.select_all', t('Select All', '모두 선택'), {}, { icon: 'select-all' }), op('mask.delete', t('Delete', '삭제'), {}, { icon: 'delete', testid: 'mask-point-delete' })),
      ops(op('mask.select_more', t('More', '더'), {}, { icon: 'select-more', testid: 'mask-more' }), op('mask.select_less', t('Less', '덜'), {}, { icon: 'select-less', testid: 'mask-less' })),
      ops(op('mask.copy_splines', t('Copy', '복사'), {}, { icon: 'copy', testid: 'mask-copy' }), op('mask.paste_splines', t('Paste', '붙여넣기'), {}, { icon: 'paste', testid: 'mask-paste' })),
      ...(point ? [
        noteLine(t(`${chosen.length} selected. G moves, S scales, R rotates.`, `${chosen.length}개 선택. G 이동, S 크기, R 회전.`)),
        row(t('Handles', '핸들'), select({ value: point.type, options: MASK_HANDLES.map((x) => [x, x === 'ALIGNED' ? t('Aligned as One', '하나로 정렬') : enumName(x)]), testid: 'mask-handles', onChange: (v) => app.op('mask.handle_type_set', { type: v }) })),
        toggle({ value: spline.cyclic, label: t('Closed', '닫힘'), testid: 'mask-closed', onChange: () => app.op('mask.cyclic_toggle') }),
        num(t('Feather', '페더'), point.feather ?? 0, (v) => editMaskShape(layer, doc.frame, (splines) => { for (const x of splines) for (const p of x.points) if (p.sel) p.feather = v; }), 'Mask Feather', { min: -1, max: 1, step: 0.005, testid: 'mask-feather' }),
        check(t('Ease the feather', '페더를 부드럽게'), spline.ease, (v) => { for (const [x] of chosen) { if (v) x.ease = true; else delete x.ease; } }, 'Feather Ease', 'mask-ease'),
        pick(t('Feather edge', '페더 가장자리'), spline.featherOffset ?? 'EVEN', FEATHER_OFFSETS, (v) => { for (const [x] of chosen) { if (v === 'EVEN') delete x.featherOffset; else x.featherOffset = v; } }, 'Feather Edge', 'mask-feather-offset'),
        check(t('Fill', '채우기'), spline.fill ?? spline.cyclic, (v) => { for (const [x] of chosen) x.fill = v; }, 'Fill Mask Curve', 'mask-fill'),
        op('mask.feather_weight_clear', t('Clear Feather', '페더 지우기'), {}, { icon: 'remove' }),
        ops(op('mask.normals_make_consistent', t('Fix Handles', '핸들 정리'), {}, { icon: 'handle', title: t('Handles get back to what their kind says (Shift N)', '핸들을 종류에 맞게 다시 맞춥니다 (Shift N)') }), op('mask.switch_direction', t('Reverse', '방향 반전'), {}, { icon: 'refresh', testid: 'mask-switch' })),
      ] : [emptyNote(t('Click on a point to select it, on a curve to add one there, or beside them to go on drawing.', '점을 클릭하면 선택되고, 곡선을 클릭하면 그 자리에 점이 추가되며, 빈 곳을 클릭하면 이어서 그립니다.'))]),
    ], { icon: 'curve' });
    const here = layer.keys?.find((k) => k.f === doc.frame);
    const keys = panel('mask-keys', t('Shape Keys', '모양 키'), [
      layer.keys?.length ? h('div', { className: 'mask-key-chips' }, layer.keys.map((k) => h('button', { type: 'button', className: `hdr-btn${k.sel ? ' on' : ''}`, title: t('Go there and choose it; Shift chooses more', '그 프레임으로 가고 고릅니다. Shift로 더 고르기'), dataset: { testid: `mask-key-${k.f}` }, onClick: (e) => { if (e.shiftKey) k.sel = !k.sel; else { for (const x of layer.keys) x.sel = x === k; app.setFrame(k.f); } app.commitSelection(); } }, String(k.f)))) : noteLine(t('The shape holds still. A key lets it change.', '모양이 고정되어 있습니다. 키를 넣으면 바뀔 수 있습니다.')),
      ops(op('mask.shape_key_insert', t('Insert', '삽입'), {}, { icon: 'keyframe', testid: 'mask-key-insert' }), op('mask.shape_key_clear', t('Clear', '지우기'), {}, { icon: 'remove', testid: 'mask-key-clear' })),
      ops(op('mask.shape_key_feather_reset', t('Reset Feather', '페더 초기화'), {}, { icon: 'reset', testid: 'mask-key-feather', title: t('The selected points keep this frame\'s feather at every key', '선택한 점의 모든 키를 이 프레임의 페더로') }), ask('mask.shape_key_rekey', t('Re-Key', '다시 키'), 'keyframe', 'mask-key-rekey', 190)),
      here ? pick(t('To the next', '다음 키까지'), here.interp, MASK_KEY_INTERPS, (v) => { here.interp = v; }, 'Mask Key', 'mask-key-interp') : null,
    ], { icon: 'keyframe' });
    const parent = point?.parent ?? spline?.parent;
    const held = parent && doc.clips?.find((c) => c.id === parent.clip);
    const targets = clip ? [...clip.tracks.map((x) => [`track:${x.id}`, x.name]), ...(clip.planes ?? []).map((x) => [`plane:${x.id}`, x.name])] : [];
    const target = targets.find(([key]) => key === state.maskParent) ?? targets[0];
    const tied = panel('mask-parent', t('Follow a Track', '트랙 따라가기'), [
      held ? noteLine(`${t('Follows', '따라가는 대상')}: ${everyTrack(held).find((x) => x.id === parent.track)?.name ?? everyPlane(held).find((x) => x.id === parent.plane)?.name ?? '-'}`) : null,
      target ? row(t('Track', '트랙'), select({ value: target[0], options: targets, testid: 'mask-parent', onChange: (v) => { state.maskParent = v; } })) : emptyNote(t('The clip has no tracks yet.', '클립에 아직 트랙이 없습니다.')),
      ops(button(t('Follow', '따라가기'), () => { const [kind, id] = (targets.find(([key]) => key === state.maskParent) ?? target)[0].split(':'); app.op('mask.parent_set', { [kind]: id }); }, { icon: 'constraint', testid: 'mask-parent-set', disabled: !point || !target }), op('mask.parent_clear', t('Release', '해제'), {}, { icon: 'close', testid: 'mask-parent-clear' })),
    ], { icon: 'constraint' });
    const looks = panel('mask-look', t('View', '보기'), eyes(['MEDIAN', 'BOUNDS', 'CURSOR']), { icon: 'eye', closed: true });
    return [list, layers, shape, keys, tied, looks];
  };
  const nothing = () => [emptyNote(t('Open a video or a run of pictures', '동영상이나 연속 이미지를 여세요')), button(t('Open Clip...', '클립 열기...'), () => app.op('clip.open'), { icon: 'open' }), button(t('Open Image Sequence...', '연속 이미지 열기...'), () => app.op('clip.open_sequence'), { icon: 'ed-image' })];
  return (clip) => (state.mode === 'MASK' ? masks(clip) : clip ? tracking(clip) : nothing()).filter(Boolean);
}
