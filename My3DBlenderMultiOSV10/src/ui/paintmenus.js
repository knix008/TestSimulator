// The menus of sculpting and painting: in the header, under the right button and at the pointer. `ui`: the paint interface of a view (paintui.js);
// ui.item(id, props, label, options) is an operator as a row, which draws its shape or waits for its place when it needs one.
import { activeBrush, brushesOf, modeValue, setBrushValue } from '../core/brushes.js';
import { activeObject } from '../core/doc.js';
import { getOp } from '../core/ops.js';
import { settingFits } from '../core/brushfit.js';
import { BRUSH_SETTINGS, MODE_SETTINGS } from '../core/brushes.js';
import { nameOf, t } from './i18n.js';
import { wordOf } from './paintwords.js';
import { takeBrush } from './sessiontool.js';

const shapes = (ui, ids, props = {}) => ids.map((id) => ui.item(id, props));
const MASK_SHAPES = ['paint.mask_box_gesture', 'paint.mask_lasso_gesture', 'paint.mask_line_gesture', 'paint.mask_polyline_gesture'];
const HIDE_SHAPES = ['paint.hide_show', 'paint.hide_show_lasso_gesture', 'paint.hide_show_line_gesture', 'paint.hide_show_polyline_gesture'];
const SET_SHAPES = ['sculpt.face_set_box_gesture', 'sculpt.face_set_lasso_gesture', 'sculpt.face_set_line_gesture', 'sculpt.face_set_polyline_gesture'];
const TRIM_SHAPES = ['sculpt.trim_box_gesture', 'sculpt.trim_lasso_gesture', 'sculpt.trim_line_gesture', 'sculpt.trim_polyline_gesture'];
export const SHAPES = { mask: MASK_SHAPES, hide: HIDE_SHAPES, sets: SET_SHAPES, trim: TRIM_SHAPES };
const each = (ui, id, key, values, opts = {}) => values.map((v) => ui.item(id, { [key]: v }, wordOf(v, key), opts));
const choices = (id, key) => getOp(id).props.find((p) => p.name === key).options.map((o) => (Array.isArray(o) ? o[0] : o));

/** Hiding and showing parts of the mesh. */
const hideMenu = (ui) => ({ label: t('Show/Hide', '보이기·숨기기'), icon: 'eye', testid: 'sculpt-show-hide', items: () => [
  ...shapes(ui, HIDE_SHAPES, { action: 'HIDE' }), null,
  { label: t('Show by Shape', '모양으로 보이기'), icon: 'show', items: shapes(ui, HIDE_SHAPES, { action: 'SHOW' }) }, null,
  ui.item('sculpt.face_set_change_visibility', { mode: 'TOGGLE' }, t('Toggle Visibility by Face Set', '면 세트만 보이기 전환'), { shortcut: 'H' }),
  ui.item('sculpt.face_set_change_visibility', { mode: 'HIDE_ACTIVE' }, t('Hide Active Face Set', '활성 면 세트 숨기기'), { shortcut: 'Shift+H', icon: 'hide' }),
  ui.item('paint.hide_show_all', { action: 'SHOW' }, t('Show All', '모두 보이기'), { shortcut: 'Alt+H', icon: 'show' }),
  ui.item('paint.hide_show_masked', { action: 'HIDE' }, t('Hide Masked', '마스크된 곳 숨기기'), { icon: 'hide' }),
  ui.item('paint.visibility_invert'),
  ui.item('paint.visibility_filter', { action: 'GROW' }, t('Show More', '보이는 곳 넓히기'), { shortcut: 'PageUp' }), ui.item('paint.visibility_filter', { action: 'SHRINK' }, t('Show Less', '보이는 곳 줄이기'), { shortcut: 'PageDown' }),
] });

const pivotMenu = (ui) => ({ label: t('Set Pivot', '피벗 정하기'), icon: 'tool-cursor', items: choices('sculpt.set_pivot_position', 'mode').map((mode) => ui.item('sculpt.set_pivot_position', { mode }, wordOf(mode, 'mode'), { pick: mode === 'ACTIVE' || mode === 'SURFACE' })) });

export function sculptItems(ui) {
  return [
    { label: t('Transform', '변형'), icon: 'tool-transform', items: [['MOVE', 'Move', '이동', 'tool-move'], ['ROTATE', 'Rotate', '회전', 'tool-rotate'], ['SCALE', 'Scale', '크기', 'tool-scale']].map(([kind, en, ko, icon]) => ({ label: t(en, ko), icon, op: 'sculpt.transform', testid: `sculpt-transform-${kind}`, onClick: () => ui.transform(kind) })) },
    pivotMenu(ui), null,
    { label: t('Trim', '잘라 내기·더하기'), icon: 'mod-boolean', items: shapes(ui, TRIM_SHAPES) }, ui.item('sculpt.project_line_gesture'), hideMenu(ui), null,
    { label: t('Mesh Filter', '메시 필터'), icon: 'filter-mesh', items: each(ui, 'sculpt.mesh_filter', 'type', choices('sculpt.mesh_filter', 'type')) },
    { label: t('Cloth Filter', '천 필터'), icon: 'filter-cloth', items: each(ui, 'sculpt.cloth_filter', 'type', choices('sculpt.cloth_filter', 'type')) },
    { label: t('Color Filter', '색 필터'), icon: 'filter-color', items: each(ui, 'sculpt.color_filter', 'type', choices('sculpt.color_filter', 'type')) },
    ui.item('sculpt.sample_color'), null,
    ui.item('sculpt.dynamic_topology_toggle', {}, t('Dynamic Topology', '다이나믹 토폴로지'), { checked: modeValue(ui.app.doc, 'SCULPT', 'dyntopo') }), ui.item('sculpt.dyntopo_detail_size_edit', {}, null, { shortcut: 'R' }), ui.item('sculpt.sample_detail_size'), ui.item('sculpt.symmetrize'), null,
    ui.item('sculpt.set_persistent_base'), ui.item('sculpt.optimize'),
  ];
}

export const maskItems = (ui) => [
  ui.item('paint.mask_flood_fill', { mode: 'INVERT' }, t('Invert Mask', '마스크 반전'), { shortcut: 'Ctrl+I' }), ui.item('paint.mask_flood_fill', { mode: 'VALUE', value: 1 }, t('Fill Mask', '마스크 채우기')), ui.item('paint.mask_flood_fill', { mode: 'VALUE', value: 0 }, t('Clear Mask', '마스크 지우기'), { shortcut: 'Alt+M' }), null,
  ...MASK_SHAPES.map((id) => ui.item(id, {}, null, { shortcut: id.includes('box') ? 'B' : null })), null,
  ...choices('sculpt.mask_filter', 'filter_type').map((v) => ui.item('sculpt.mask_filter', { filter_type: v }, { SMOOTH: t('Smooth Mask', '마스크 부드럽게'), SHARPEN: t('Sharpen Mask', '마스크 또렷하게'), GROW: t('Grow Mask', '마스크 넓히기'), SHRINK: t('Shrink Mask', '마스크 줄이기'), CONTRAST_INCREASE: t('Increase Contrast', '대비 늘리기'), CONTRAST_DECREASE: t('Decrease Contrast', '대비 줄이기') }[v])), null,
  ui.item('sculpt.expand', { target: 'MASK', falloff_type: 'GEODESIC', invert: false }, t('Expand Mask by Topology', '표면을 따라 마스크 넓혀 가기'), { shortcut: 'Shift+A' }), ui.item('sculpt.expand', { target: 'MASK', falloff_type: 'NORMALS' }, t('Expand Mask by Normals', '노멀로 마스크 넓혀 가기'), { shortcut: 'Shift+Alt+A' }), null,
  ui.item('sculpt.mask_from_cavity', {}, null, { ask: true }), ui.item('sculpt.mask_from_boundary', { boundary_mode: 'MESH' }, t('Mask From Mesh Boundary', '메시 경계로 마스크')), ui.item('sculpt.mask_from_boundary', { boundary_mode: 'FACE_SETS' }, t('Mask From Face Sets Boundary', '면 세트 경계로 마스크')), ui.item('sculpt.mask_by_color'),
  { label: t('Random Mask', '무작위 마스크'), icon: 'mask', items: each(ui, 'sculpt.mask_init', 'mode', choices('sculpt.mask_init', 'mode')) }, null,
  ui.item('sculpt.paint_mask_extract', {}, null, { ask: true }), ui.item('sculpt.paint_mask_slice', {}, null, { ask: true }),
];

export const faceSetItems = (ui) => [
  ...['MASKED', 'VISIBLE', 'ALL', 'SELECTION'].map((mode) => ui.item('sculpt.face_sets_create', { mode }, { MASKED: t('Face Set from Masked', '마스크로 면 세트'), VISIBLE: t('Face Set from Visible', '보이는 것으로 면 세트'), ALL: t('One Face Set for All', '전체를 한 면 세트로'), SELECTION: t('Face Set from Edit Mode Selection', '편집 모드 선택으로 면 세트') }[mode], { shortcut: mode === 'MASKED' ? 'Ctrl+G' : null })), null,
  ...shapes(ui, SET_SHAPES), null,
  { label: t('Initialize Face Sets', '면 세트 새로 나누기'), icon: 'face-sets', items: each(ui, 'sculpt.face_sets_init', 'mode', choices('sculpt.face_sets_init', 'mode')) }, null,
  ui.item('sculpt.face_set_edit', { mode: 'GROW' }, t('Grow Face Set', '면 세트 넓히기'), { shortcut: 'Ctrl+W' }), ui.item('sculpt.face_set_edit', { mode: 'SHRINK' }, t('Shrink Face Set', '면 세트 줄이기'), { shortcut: 'Ctrl+Alt+W' }),
  ui.item('sculpt.expand', { target: 'FACE_SETS', falloff_type: 'GEODESIC', invert: false }, t('Expand Face Set by Topology', '표면을 따라 면 세트 넓혀 가기'), { shortcut: 'Shift+W' }), ui.item('sculpt.expand', { target: 'FACE_SETS', falloff_type: 'BOUNDARY_FACE_SET', use_modify_active: true }, t('Expand Active Face Set', '활성 면 세트 넓혀 가기'), { shortcut: 'Shift+Alt+W' }), null,
  ui.item('sculpt.face_set_edit', { mode: 'FAIR_POSITIONS' }, t('Fair Positions', '위치 고르게')), ui.item('sculpt.face_set_edit', { mode: 'FAIR_TANGENCY' }, t('Fair Tangency', '접선 고르게')), ui.item('sculpt.face_set_edit', { mode: 'DELETE_GEOMETRY' }, t('Delete Geometry', '면 지우기'), { icon: 'delete' }), ui.item('sculpt.face_set_extract', {}, null), null,
  ui.item('sculpt.face_sets_randomize_colors'),
];

/** What paints without a brush. */
export function paintItems(ui, mode, { flat = false } = {}) {
  const curve = { label: t('Paint Curve', '페인트 커브'), icon: 'curve', items: () => [ui.item('paintcurve.new'), ui.item('paintcurve.delete_point', {}, null, { shortcut: 'X' }), ui.item('paintcurve.draw', {}, null, { shortcut: 'Enter' })] };
  if (mode === 'VERTEX') {
    return [ui.item('paint.vertex_color_set'), ui.item('paint.vertex_color_smooth'), ui.item('paint.vertex_color_dirt', {}, null, { ask: true }), ui.item('paint.vertex_color_from_weight'), null,
      ui.item('paint.vertex_color_invert'), ui.item('paint.vertex_color_levels', {}, null, { ask: true }), ui.item('paint.vertex_color_hsv', {}, null, { ask: true }), ui.item('paint.vertex_color_brightness_contrast', {}, null, { ask: true }), null,
      ui.item('paint.sample_color'), ui.item('paint.brush_colors_flip'), curve];
  }
  if (mode === 'WEIGHT') {
    const group = (id, props, opts) => ui.item(`object.vertex_group_${id}`, props ?? {}, null, { optional: true, ask: true, ...opts });
    return [ui.item('paint.weight_set'), ui.item('paint.weight_gradient'), ui.item('paint.weight_sample'), ui.item('paint.weight_sample_group'), null,
      { label: t('Weight from Bones', '뼈에서 가중치 만들기'), icon: 'bone', items: each(ui, 'paint.weight_from_bones', 'type', ['AUTOMATIC', 'ENVELOPES']) }, null,
      group('normalize_all'), group('normalize', null, { ask: false }), null, group('mirror'), group('invert'), group('clean'), group('quantize'), group('levels'), group('smooth'), group('limit_total'), null, group('lock'), curve];
  }
  if (flat) return [curve];
  return [ui.item('paint.add_texture_paint_slot', {}, null, { ask: true }), ui.item('paint.add_simple_uvs'), null, ui.item('paint.image_from_view'), ui.item('paint.project_image', {}, null, { ask: true }), null, ui.item('paint.sample_color'), ui.item('paint.brush_colors_flip'), curve];
}

/** Which faces or vertices may be painted: only while one of the two is turned on. */
export function selectItems(ui) {
  const kind = ui.masking();
  if (!kind) return [];
  const op = (name, props, label, opts) => ui.item(`paint.${kind}_select_${name}`, props, label, { optional: true, ...opts });
  return [
    op('all', { action: 'SELECT' }, t('All', '모두'), { shortcut: 'A' }), op('all', { action: 'DESELECT' }, t('None', '선택 해제'), { shortcut: 'Alt+A' }), op('all', { action: 'INVERT' }, t('Invert', '반전'), { shortcut: 'Ctrl+I' }), null,
    { label: t('Box Select', '상자로 선택'), icon: 'tool-box', shortcut: 'B', testid: 'paint-select-box', onClick: () => ui.selectShape('BOX') }, { label: t('Lasso Select', '올가미로 선택'), icon: 'tool-lasso', testid: 'paint-select-lasso', onClick: () => ui.selectShape('LASSO') }, null,
    op('more'), op('less'), op('linked'), op('linked_pick', {}, t('Select Linked Under Pointer', '포인터 아래의 이어진 것 선택')), op('loop'), op('ungrouped'), null,
    op('hide', { unselected: false }, t('Hide Selected', '선택한 것 숨기기')), op('hide', { unselected: true }, t('Hide Unselected', '선택 안 한 것 숨기기'), { shortcut: 'Shift+H' }), ui.item('paint.face_vert_reveal'),
  ].filter((x) => x !== false);
}

/** A right click: the brush in hand first, then what the mode is most used for. Only what can be done is there. */
export function contextItems(ui, mode, { flat = false } = {}) {
  const { app } = ui;
  const { id, values } = activeBrush(app.doc, mode);
  const fits = (key) => settingFits(mode, key, values, { flat });
  const pick = (key) => ({ label: nameOf(BRUSH_SETTINGS[key]), icon: { strokeMethod: 'curve', curvePreset: 'falloff', direction: 'sort', blend: 'color' }[key], testid: `brush-menu-${key}`, items: BRUSH_SETTINGS[key].options.map((v) => ({ label: wordOf(v, key), icon: key === 'curvePreset' ? 'falloff' : undefined, checked: values[key] === v, onClick: () => { setBrushValue(app.doc, mode, key, v); app.invalidate(); } })) });
  const drag = (what, en, ko, icon, shortcut) => ({ label: t(en, ko), icon, shortcut, testid: `brush-set-${what}`, onClick: () => ui.radial(what) });
  const same = brushesOf(app.doc, mode);
  const colors = fits('colorType') || (mode === 'SCULPT' && values.type === 'PAINT');
  const obj = activeObject(app.doc);
  const out = [
    drag('size', 'Brush Size...', '브러시 크기...', 'radius', 'F'), drag('strength', 'Strength...', '강도...', 'light', 'Shift+F'), mode === 'WEIGHT' ? drag('weight', 'Weight...', '가중치...', 'weight', 'Ctrl+F') : null,
    { label: t('Brush', '브러시'), icon: 'tool-brush', items: same.map((b) => ({ label: b.essential ? nameOf(b) : b.name, icon: `${mode === 'SCULPT' ? 'sb' : 'pb'}-${b.values.type}`, checked: b.id === id, onClick: () => { takeBrush(app.doc, mode, b.id); ui.setTool(null); app.invalidate(); } })) },
    ...['strokeMethod', 'curvePreset', 'direction', 'blend'].filter(fits).map(pick),
  ].filter(Boolean);
  if (colors) out.push(null, ui.item(mode === 'SCULPT' ? 'sculpt.sample_color' : 'paint.sample_color'), ui.item('paint.brush_colors_flip'));
  if (mode === 'SCULPT') {
    const masked = Boolean(obj?.data.mask?.some(Boolean)) || Boolean(obj?.modifiers.some((m) => m.mask?.some?.(Boolean)));
    out.push(null, { label: t('Mask', '마스크'), icon: 'mask', items: masked ? maskItems(ui) : maskItems(ui).filter((x) => x && !/Clear|Extract|Slice|지우기|떼어|잘라/.test(x.label)) }, { label: t('Face Sets', '면 세트'), icon: 'face-sets', items: faceSetItems(ui) }, hideMenu(ui), pivotMenu(ui));
    if (modeValue(app.doc, 'SCULPT', 'dyntopo')) out.push(null, ui.item('sculpt.dyntopo_detail_size_edit'), ui.item('sculpt.sample_detail_size'));
  } else {
    const rows = paintItems(ui, mode, { flat }).filter((x) => x && !x.disabled && !['paint.sample_color', 'paint.brush_colors_flip'].includes(x.op));
    out.push(null, ...rows.slice(0, 9));
    if (ui.masking()) out.push(null, { label: t('Select', '선택'), icon: 'select-all', items: selectItems(ui) });
  }
  return out.filter((x) => !x || !x.disabled);
}

/** The two ways to keep the brush to what is selected. */
export const maskingItems = (ui) => ['faceMask', 'vertMask'].map((key) => ({ key, label: nameOf(MODE_SETTINGS[key]), icon: key === 'faceMask' ? 'mesh-face' : 'mesh-vertex', checked: modeValue(ui.app.doc, ui.mode(), key), onClick: () => ui.setMasking(key) }));
