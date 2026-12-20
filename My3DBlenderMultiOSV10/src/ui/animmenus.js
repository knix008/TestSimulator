// The menus of the Timeline, Dope Sheet, Graph Editor and NLA: in the header, on a right click and on keys (R, T, V …).
import { FCURVE_MODIFIERS } from '../core/anim.js';
import { animView } from '../core/animchannels.js';
import { KEYING_SETS } from '../core/keying.js';
import { activeObject } from '../core/doc.js';
import { getOp } from '../core/ops.js';
import { askOp } from './askop.js';
import { enumName, nameOf, t } from './i18n.js';

/** Operators whose settings are asked for first. */
const ASK = new Set(['anim.channels_bake', 'nla.bake', 'graph.sound_to_samples', 'anim.channels_group']);

export function animMenus(app, kind, api) {
  const area = kind === 'graph' ? 'graph' : kind === 'nla' ? 'nla' : 'action';
  const AREA = { area: { graph: 'GRAPH', nla: 'NLA' }[kind] ?? 'DOPESHEET' };
  /** A row that runs an operator. `run` takes the place of it (a tool that follows the pointer). */
  const op = (id, { props = {}, label, key, run, icon, ...more } = {}) => {
    const it = getOp(id);
    const asks = ASK.has(id);
    return { label: label ?? `${nameOf(it)}${asks ? '…' : ''}`, icon: icon ?? it.icon ?? 'tool', shortcut: key, op: id, testid: `op-${id}`, disabled: !app.canRun(id), onClick: run ?? (() => (asks ? askOp(app, id, { values: props, height: 300 }) : app.op(id, props))), ...more };
  };
  /** A row that opens the values of a setting. */
  const each = (id, name, { key, testid = (v) => `${id}-${v}` } = {}) => {
    const it = getOp(id);
    const icon = it.icon ?? 'tool';
    return { label: nameOf(it), icon, shortcut: key, disabled: !app.canRun(id), testid: `menu-${id}`, items: it.props.find((p) => p.name === name).options.map((v) => ({ label: enumName(v), icon, testid: testid(v), onClick: () => app.op(id, { [name]: v }) })) };
  };
  const tool = (what) => () => api.tool(what);
  const flag = (key, label, icon, def = false) => ({ label, icon, checked: Boolean(animView(app.doc)[key] ?? def), testid: `animview-${key}`, onClick: () => { app.doc.animView = { ...app.doc.animView, [key]: !(animView(app.doc)[key] ?? def) }; app.commitSelection(); } });
  const state = (key, label, icon, def = false) => ({ label, icon, checked: Boolean(api.state[key] ?? def), testid: `view-${key}`, onClick: () => { api.state[key] = !(api.state[key] ?? def); api.redraw(); } });

  const snap = () => each(`${area}.snap`, 'type', { key: 'Shift S' });
  const interpolation = () => each(`${area}.interpolation_type`, 'type', { key: 'T' });
  const easing = () => each(`${area}.easing_type`, 'type', { key: 'Ctrl E' });
  const handles = () => each(`${area}.handle_type`, 'type', { key: 'V', testid: (v) => `handle-${v}` });
  const mirror = () => each(`${area}.mirror`, 'type', { key: 'Ctrl M' });
  const keyType = () => each('action.keyframe_type', 'type', { key: 'R' });
  const extrapolation = () => each(`${area}.extrapolation_type`, 'type', { key: 'Shift E' });
  const insert = () => each(`${area}.keyframe_insert`, 'type', { key: 'I' });

  const viewMenu = () => [
    op(`${area}.view_all`, { key: 'Home' }), op(`${area}.view_selected`, { key: 'Num .' }), op(`${area}.view_frame`, { key: 'Num 0' }), op('anim.scene_range_frame'),
    null,
    op('anim.previewrange_set', { key: 'P', run: tool('preview') }), ...(kind === 'timeline' ? [] : [op(`${area}.previewrange_set`, { key: 'Ctrl Alt P' })]), op('anim.previewrange_clear', { key: 'Alt P' }), op('anim.start_frame_set'), op('anim.end_frame_set'),
    null,
    flag('selectedOnly', t('Only Show Selected', '선택한 것만 보기'), 'tool-select', true),
    ...(kind === 'timeline' ? [] : [flag('errors', t('Only Show Errors', '오류만 보기'), 'info')]),
    ...(kind === 'graph' ? [flag('hidden', t('Show Hidden Curves', '숨긴 커브도 보기'), 'eye'), state('handles', t('Show Handles', '핸들 보기'), 'curve', true), state('selectedHandles', t('Only Selected Keys’ Handles', '선택한 키의 핸들만'), 'curve', true), state('normalize', t('Normalize', '커브마다 높이 맞춰 보기'), 'grid'), state('cursor', t('Show Cursor', '커서 보기'), 'tool-cursor', true), state('extrapolated', t('Show Extrapolation', '키 범위 밖도 보기'), 'next', true)] : []),
    ...(kind === 'nla' ? [state('stripCurves', t('Show Influence Slopes', '스트립의 영향 보기'), 'curve', true), state('localMarkers', t('Show Action Markers', '액션 마커 보기'), 'marker', true)] : []),
    ...(kind === 'dopesheet' ? [state('interpolation', t('Show Handles and Interpolation', '핸들과 보간 보기'), 'curve'), state('holds', t('Show Holds', '멈춘 구간 보기'), 'seq-freeze', true), flag('poseMarkers', t('Show Action Markers', '액션 마커 보기'), 'marker')] : []),
    state('seconds', t('Show Seconds', '초로 보기'), 'clock'),
  ];
  const selectMenu = () => {
    const base = [op(`${area}.select_all`, { props: { action: 'SELECT' }, label: t('All', '전체'), key: 'A' }), op(`${area}.select_all`, { props: { action: 'DESELECT' }, label: t('None', '해제'), key: 'Alt A', testid: 'select-none' }), op(`${area}.select_all`, { props: { action: 'INVERT' }, label: t('Invert', '반전'), key: 'Ctrl I', testid: 'select-invert' }), null,
      op(`${area}.select_box`, { key: 'B', run: tool('box') }), op(`${area}.select_box`, { label: t('Box Select (Frames Only)', '상자 선택 (프레임만)'), key: 'Alt B', run: tool('box-axis'), testid: 'select-box-axis' })];
    const sides = [op(`${area}.select_leftright`, { props: { mode: 'LEFT' }, label: t('Before Current Frame', '현재 프레임 앞'), key: '[', icon: 'left', testid: 'select-left' }), op(`${area}.select_leftright`, { props: { mode: 'RIGHT' }, label: t('After Current Frame', '현재 프레임 뒤'), key: ']', icon: 'right', testid: 'select-right' })];
    if (kind === 'nla') return [...base, null, ...sides];
    const columns = [['KEYS', t('Columns on Selected Keys', '선택한 키와 같은 프레임'), 'K'], ['CFRA', t('Column on Current Frame', '현재 프레임의 키'), 'Ctrl K'], ['MARKERS_COLUMN', t('Columns on Selected Markers', '선택한 마커의 프레임'), 'Shift K'], ['MARKERS_BETWEEN', t('Between Selected Markers', '선택한 마커 사이'), 'Alt K']];
    const part = (left, right, key, label, testid) => op('graph.select_key_handles', { props: { left_handle_action: left, right_handle_action: right, key_action: key }, label, testid });
    return [...base, op(`${area}.select_circle`, { key: 'C', run: tool('circle') }), op(`${area}.select_lasso`, { key: t('Ctrl drag', 'Ctrl 끌기'), run: tool('lasso') }), null,
      ...columns.map(([mode, label, key]) => op(`${area}.select_column`, { props: { mode }, label, key, testid: `select-column-${mode}` })), null, ...sides, null,
      op(`${area}.select_more`, { key: 'Ctrl Num +' }), op(`${area}.select_less`, { key: 'Ctrl Num −' }), op(`${area}.select_linked`, { key: 'L' }),
      ...(kind === 'graph' ? [null, part('SELECT', 'SELECT', 'KEEP', t('Handles of Selected Keys', '선택한 키의 핸들'), 'select-handles'), part('SELECT', 'DESELECT', 'DESELECT', t('Only Left Handles', '왼쪽 핸들만'), 'select-handles-left'), part('DESELECT', 'SELECT', 'DESELECT', t('Only Right Handles', '오른쪽 핸들만'), 'select-handles-right'), part('DESELECT', 'DESELECT', 'SELECT', t('Only Keys', '키만'), 'select-handles-key')] : [])];
  };
  const channelMenu = () => {
    const nla = kind === 'nla';
    const every = (action, label, key, testid) => op('anim.channels_select_all', { props: { action, ...AREA }, label, key, testid });
    return [
      every('SELECT', t('Select All', '모두 선택'), 'A', 'channels-all'), every('DESELECT', t('Select None', '선택 해제'), 'Alt A', 'channels-none'), every('INVERT', t('Invert Selection', '선택 반전'), 'Ctrl I', 'channels-invert'), op('anim.channels_select_box', { key: 'B', run: tool('channel-box') }), op('anim.channels_select_filter', { key: 'Ctrl F', run: () => api.focusFilter() }),
      ...(nla ? [] : [op('anim.channel_select_keys', { props: AREA })]),
      null,
      op('anim.channels_rename', { key: 'F2', run: () => api.renameChannel() }), op('anim.channels_delete', { props: AREA, key: 'X' }), ...(nla ? [op('anim.channels_clean_empty')] : [op('anim.channels_group', { key: 'Ctrl G', props: AREA }), op('anim.channels_ungroup', { key: 'Ctrl Alt G', props: AREA })]),
      null,
      { label: t('Protect and Mute', '잠금과 끄기'), icon: 'lock', items: [['anim.channels_setting_toggle', 'Shift W'], ['anim.channels_setting_enable', 'Ctrl Shift W'], ['anim.channels_setting_disable', 'Alt W']].flatMap(([id, key]) => ['PROTECT', 'MUTE'].map((type) => op(id, { props: { type, ...AREA }, label: `${nameOf(getOp(id))}: ${enumName(type)}`, key: type === 'PROTECT' ? key : undefined, icon: type === 'MUTE' ? 'node-mute' : 'lock', testid: `${id}-${type}` }))) },
      op('anim.channels_editable_toggle', { props: AREA, key: 'Tab' }),
      ...(nla ? [] : [extrapolation()]),
      ...(kind === 'graph' ? [op('graph.hide', { key: 'H' }), op('graph.hide', { props: { unselected: true }, label: t('Hide Unselected Curves', '선택하지 않은 커브 숨기기'), key: 'Shift H', testid: 'hide-unselected' }), op('graph.reveal', { key: 'Alt H' })] : []),
      null,
      op('anim.channels_expand', { props: { all: false, ...AREA }, key: 'Num +' }), op('anim.channels_collapse', { props: { all: false, ...AREA }, key: 'Num −' }), op('anim.channels_expand', { props: { all: true, ...AREA }, label: t('Expand All', '모두 펼치기'), testid: 'channels-expand-all' }), op('anim.channels_collapse', { props: { all: true, ...AREA }, label: t('Collapse All', '모두 접기'), testid: 'channels-collapse-all' }),
      { label: t('Move', '옮기기'), icon: 'up', items: [['TOP', 'Shift PgUp', 'first'], ['UP', 'PgUp', 'up'], ['DOWN', 'PgDn', 'down'], ['BOTTOM', 'Shift PgDn', 'last']].map(([direction, key, icon]) => op('anim.channels_move', { props: { direction, ...AREA }, label: enumName(direction), key, icon, testid: `channels-move-${direction}` })) },
      null,
      ...(nla ? [] : [op('anim.channels_bake', { props: AREA }), ...(kind === 'graph' ? [op('graph.keys_to_samples'), op('graph.samples_to_keys'), op('graph.sound_to_samples')] : []), op('anim.channels_clean_empty')]),
      op('anim.channels_view_selected', { props: AREA, key: 'Num .' }),
    ];
  };
  const blend = () => [['breakdown', 'Ctrl D'], ['blend_to_neighbor', 'Alt D'], ['blend_to_default'], ['ease', 'Alt E'], ['blend_to_ease'], ['blend_offset'], ['match_slope'], ['push_pull'], ['shear'], ['scale_average'], ['scale_from_neighbor'], ['time_offset']].map(([id, key]) => op(`graph.${id}`, { key, run: tool(id) }));
  const modifiers = (of) => ({ label: t('F-Modifiers', 'F-모디파이어'), icon: 'modifier', items: [...Object.entries(FCURVE_MODIFIERS).map(([type, m]) => op(`${of}.fmodifier_add`, { props: { type }, label: `${t('Add', '추가')}: ${t(m.en, m.ko)}`, testid: `fmodifier-${type}` })), null, op(`${of}.fmodifier_copy`), op(`${of}.fmodifier_paste`)] });
  const keyMenu = () => {
    const g = kind === 'graph';
    const transform = { label: t('Transform', '변형'), icon: 'tool-move', disabled: !app.canRun(`${area}.keys_move`), items: [op(`${area}.keys_move`, { key: 'G', run: tool('move'), label: t('Move', '이동') }), op(`${area}.keys_extend`, { key: 'E', run: tool('extend') }), op(`${area}.keys_scale`, { key: 'S', run: tool('scale'), label: t('Scale', '크기') })] };
    return [transform, snap(), mirror(), insert(), ...(g ? [op('graph.click_insert', { key: t('Ctrl click', 'Ctrl 클릭'), run: tool('insert') })] : []), null,
      op(`${area}.copy`, { key: 'Ctrl C' }), op(`${area}.paste`, { key: 'Ctrl V' }), op(`${area}.paste`, { props: { flipped: true }, label: t('Paste Flipped', '뒤집어 붙여넣기'), key: 'Ctrl Shift V', testid: 'paste-flipped' }), op(`${area}.duplicate_move`, { key: 'Shift D', run: tool('duplicate') }), op(`${area}.delete`, { key: 'X' }), null,
      ...(g ? [] : [keyType()]), handles(), interpolation(), easing(), null,
      ...(g ? [{ label: t('Density', '키 밀도'), icon: 'mod-decimate', items: [op('graph.decimate', { props: { mode: 'RATIO' }, label: t('Decimate (Ratio)', '줄이기 (비율)'), run: tool('decimate') }), op('graph.decimate', { props: { mode: 'ERROR', remove_error_margin: 0.1 }, label: t('Decimate (Allowed Change)', '줄이기 (허용 오차)'), testid: 'decimate-error' }), op('graph.bake_keys', { key: 'Shift Alt O' }), op('graph.clean'), op('graph.clean', { props: { channels: true }, label: t('Clean Channels', '채널까지 정리'), testid: 'clean-channels' })] },
        { label: t('Blend', '섞기'), icon: 'curve', disabled: !app.canRun('graph.breakdown'), items: blend() },
        { label: t('Smooth', '부드럽게'), icon: 'mod-smooth', items: [op('graph.gaussian_smooth', { key: 'Alt O' }), op('graph.butterworth_smooth'), op('graph.smooth')] },
        op('graph.equalize_handles'), op('graph.euler_filter'), null, op('graph.snap_cursor_value'), op('graph.frame_jump', { key: 'Ctrl G' }), { label: t('Ghost Curves', '잔상 커브'), icon: 'curve', items: [op('graph.ghost_curves_create'), op('graph.ghost_curves_clear')] }, modifiers('graph')]
        : [op('action.clean'), op('action.clean', { props: { channels: true }, label: t('Clean Channels', '채널까지 정리'), testid: 'clean-channels' }), op('action.bake_keys', { key: 'Shift Alt O' }), op('action.frame_jump', { key: 'Ctrl G' })])];
  };
  const driverMenu = () => [op('object.driver_add'), null, op('graph.driver_variables_copy'), op('graph.driver_variables_paste'), op('graph.driver_delete_invalid')];

  const stripMenu = () => [
    { label: t('Transform', '변형'), icon: 'tool-move', disabled: !app.canRun('nla.move'), items: [op('nla.move', { key: 'G', run: tool('move'), label: t('Move', '이동') }), op('nla.scale', { key: 'S', run: tool('scale'), label: t('Scale', '크기') })] }, snap(), op('nla.move_up', { key: 'PgUp' }), op('nla.move_down', { key: 'PgDn' }), op('nla.swap', { key: 'Alt F' }), null,
    op('nla.duplicate_move', { key: 'Shift D', run: tool('duplicate') }), op('nla.duplicate_linked_move', { key: 'Alt D', run: tool('duplicate-linked') }), op('nla.split', { key: 'Y' }), op('nla.delete', { key: 'X' }), null,
    op('nla.tweakmode_enter', { key: 'Tab' }), op('nla.tweakmode_enter', { props: { isolate_action: true }, label: t('Tweak This Action Alone', '이 액션만 보며 편집'), key: 'Shift Tab', testid: 'tweak-isolate' }), op('nla.tweakmode_enter', { props: { use_upper_stack_evaluation: true }, label: t('Tweak with Upper Tracks', '위 트랙까지 계산하며 편집'), testid: 'tweak-upper' }), op('nla.tweakmode_exit', { key: 'Tab' }), null,
    op('nla.apply_scale', { key: 'Ctrl A' }), op('nla.clear_scale', { key: 'Alt S' }), op('nla.action_sync_length', { props: { active: false } }), op('nla.make_single_user', { key: 'U' }), op('nla.mute_toggle', { key: 'H' }), null,
    op('nla.meta_add', { key: 'Ctrl G' }), op('nla.meta_remove', { key: 'Ctrl Alt G' }), modifiers('nla'), null, op('nla.bake'),
  ];
  const addMenu = () => [
    { label: nameOf(getOp('nla.actionclip_add')), icon: 'ed-nla', shortcut: 'Shift A', disabled: !app.canRun('nla.actionclip_add'), testid: 'nla-add-action', items: (app.doc.actions ?? []).map((a, i) => ({ label: a.name, icon: 'ed-dopesheet', testid: `nla-add-action-${i}`, onClick: () => app.op('nla.actionclip_add', { action: a.id }) })) },
    op('nla.transition_add', { key: 'Shift T' }), op('nla.soundclip_add', { key: 'Shift K' }), null, op('nla.tracks_add'), op('nla.tracks_add', { props: { above_selected: true }, label: t('Add Track Above Selected', '선택한 트랙 위에 추가'), testid: 'tracks-above' }), op('nla.tracks_delete'), op('nla.selected_objects_add'), null, op('nla.action_pushdown'), op('nla.action_unlink'),
  ];
  /** The document's actions, and what is done with the one in use. */
  const actionMenu = () => {
    const { doc } = app;
    const list = doc.actions ?? [];
    return [
      op('action.new', { props: { name: activeObject(doc)?.type === 'ARMATURE' ? 'Pose' : 'Action' }, label: t('Save as Action', '액션으로 저장'), icon: 'save', testid: 'action-save' }),
      op('action.push_down'), op('action.stash'), op('action.stash_and_create'), op('action.unlink'), op('action.layer_prev'), op('action.layer_next'), null,
      ...list.map((a, index) => ({ label: a.name, icon: 'ed-dopesheet', testid: `action-${index}`, items: [
        op('action.assign', { props: { index }, label: t('Assign', '지정'), testid: `action-assign-${index}` }),
        op('action.assign', { props: { index, linked: true }, label: t('Assign, Shared with Library', '라이브러리와 함께 쓰기'), icon: 'library', testid: `action-link-${index}` }),
        op('action.strip_add', { props: { index }, label: t('Add as Strip', '스트립으로 추가'), testid: `action-strip-${index}` }),
        op('action.rename', { label: t('Rename…', '이름 바꾸기…'), run: () => askOp(app, 'action.rename', { values: { index, name: a.name }, height: 160 }), testid: `action-rename-${index}` }),
        op('action.remove', { props: { index }, label: t('Delete', '삭제'), testid: `action-delete-${index}` }),
      ] })),
      ...(list.length ? [] : [{ label: t('No actions yet', '저장된 액션 없음'), icon: 'info', disabled: true }]),
      null,
      { label: t('Slots', '슬롯'), icon: 'data', items: [op('anim.slot_new_for_id'), op('anim.slot_unassign_from_id'), op('anim.slot_unassign_from_nla_strip'), op('anim.slot_unassign_from_constraint'), op('anim.slot_channels_move_to_new_action'), op('anim.separate_slots'), op('anim.merge_animation')] },
      op('nla.bake'), op('anim.convert_legacy_action'), op('anim.clear_useless_actions'),
    ];
  };
  const markerMenu = () => {
    const { doc } = app;
    const local = api.localMarkers();
    const m = (id, more = {}) => op(`marker.${id}`, { ...more, props: { ...more.props, local } });
    const scenes = (doc.scenes ?? []).filter((s) => s.id !== doc.activeScene);
    return [m('add', { key: 'M' }), m('duplicate', { key: 'Shift D', run: tool('marker-duplicate') }), { label: nameOf(getOp('marker.make_links_scene')), icon: 'scene', disabled: !app.canRun('marker.make_links_scene'), items: scenes.map((s) => ({ label: s.name, icon: 'scene', onClick: () => app.op('marker.make_links_scene', { scene: s.id }) })) }, m('delete', { key: 'X' }), m('rename', { key: 'F2', run: () => api.renameMarker() }), m('move', { key: 'G', run: tool('marker-move') }), null,
      m('select_all', { props: { action: 'SELECT' }, label: t('Select All Markers', '마커 모두 선택') }), m('select_all', { props: { action: 'DESELECT' }, label: t('Deselect All Markers', '마커 선택 해제'), testid: 'markers-none' }), m('select_box', { run: tool('marker-box') }), m('select_leftright', { props: { mode: 'LEFT' }, label: t('Select Markers Before Frame', '앞쪽 마커 선택'), icon: 'left' }), m('select_leftright', { props: { mode: 'RIGHT' }, label: t('Select Markers After Frame', '뒤쪽 마커 선택'), icon: 'right', testid: 'markers-right' }), null,
      op('marker.camera_bind', { key: 'Ctrl B' }), op('marker.camera_unbind'), ...(kind === 'timeline' ? [] : [op('action.markers_make_local')])];
  };
  const keyingMenu = () => {
    const { doc } = app;
    const now = doc.activeKeyingSet ?? '';
    const pick = (id, label) => ({ label, icon: 'key', checked: now === id, testid: `keying-set-${id || 'none'}`, onClick: () => app.op('anim.keying_set_active_set', { type: id || 'DEFAULT' }) });
    return [op('anim.keyframe_insert_menu', { key: 'K' }), op('anim.keyframe_insert', { key: 'I' }), op('anim.keyframe_delete', { key: 'Alt I' }), op('anim.keyframe_delete_v3d'), op('anim.keyframe_clear_v3d'), null,
      { label: t('Active Keying Set', '활성 키잉 세트'), icon: 'key', testid: 'menu-keying-active', items: [pick('', t('None', '없음')), null, ...(doc.keyingSets ?? []).map((s) => pick(s.id, s.name)), ...(doc.keyingSets?.length ? [null] : []), ...Object.entries(KEYING_SETS).map(([id, s]) => pick(id, t(s.en, s.ko)))] },
      op('anim.keying_set_add'), op('anim.keying_set_remove'), op('anim.keying_set_path_add'), op('anim.keying_set_path_remove'), op('anim.keying_set_export')];
  };

  const keyContext = () => [insert(), op(`${area}.copy`, { key: 'Ctrl C' }), op(`${area}.paste`, { key: 'Ctrl V' }), op(`${area}.duplicate_move`, { key: 'Shift D', run: tool('duplicate') }), op(`${area}.delete`, { key: 'X' }), null, ...(kind === 'graph' ? [] : [keyType()]), handles(), interpolation(), easing(), null, snap(), mirror(), ...(kind === 'graph' ? [{ label: t('Blend', '섞기'), icon: 'curve', items: blend() }, { label: t('Smooth', '부드럽게'), icon: 'mod-smooth', items: [op('graph.gaussian_smooth'), op('graph.butterworth_smooth')] }] : []), null, op(`${area}.previewrange_set`), op(`${area}.view_selected`, { key: 'Num .' })];
  const usable = (items) => items.filter((x) => !x || !x.disabled).filter((x, i, all) => x || (i > 0 && all[i - 1] && all.slice(i + 1).some(Boolean)));
  return {
    viewMenu, selectMenu, channelMenu, keyMenu, driverMenu, stripMenu, addMenu, actionMenu, markerMenu, keyingMenu,
    /** The short menus on keys. */
    short: { interpolation: () => interpolation().items, easing: () => easing().items, handles: () => handles().items, snap: () => snap().items, mirror: () => mirror().items, keyType: () => keyType().items, extrapolation: () => extrapolation().items, insert: () => insert().items, blend, addAction: () => addMenu()[0].items },
    /** What a right click offers, for what is under it: only what applies there. */
    context: (what, row = null) => {
      if (what === 'marker') return usable(markerMenu());
      if (what === 'strip') return usable([...stripMenu(), null, op('nla.transition_add'), op('nla.previewrange_set'), op('nla.view_selected')]);
      if (what === 'track') return usable(addMenu());
      if (what === 'key') return usable(keyContext());
      if (what === 'driver') return usable(driverMenu());
      if (what === 'channel') return usable([...(row?.type === 'track' ? [op('nla.tracks_add'), op('nla.tracks_delete'), null] : []), ...(row?.curves || row?.keys ? [op('anim.channel_view_pick', { props: { row: api.rowIndex(row), ...AREA } }), null] : []), ...channelMenu()]);
      return usable([...(kind === 'timeline' ? [op('anim.keyframe_insert', { key: 'I' }), op('anim.keyframe_delete', { key: 'Alt I' })] : kind === 'nla' ? addMenu() : [insert(), op(`${area}.paste`, { key: 'Ctrl V' })]), null, op('marker.add', { key: 'M' }), null, ...viewMenu().slice(0, 12)]);
    },
  };
}
