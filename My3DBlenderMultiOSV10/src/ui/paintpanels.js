// The panels of the brush in hand: its settings, colours, palettes and paint curves, and the settings of the mode. A setting is shown only when the
// brush goes by it. The 3D view has them in its sidebar, the Image Editor in a window of its own.
import { BRUSH_SETTINGS, FALLOFF_SHAPES, MODE_SETTINGS, activeBrush, activeBrushId, brushEdited, brushesOf, findBrush, modeValue, paintOf, setBrushValue, setModeValue } from '../core/brushes.js';
import { SECTIONS, settingFits } from '../core/brushfit.js';
import { paintCurveOf, paletteOf, setPalette } from '../core/brushops.js';
import { curvePoints, curveText } from '../core/curvemap.js';
import { activeObject, getMaterial } from '../core/doc.js';
import { multiresOf } from '../core/livework.js';
import { fromLight } from '../core/paintcolor.js';
import { setPaintMask } from '../core/paintops.js';
import { canvasImage, paintSlots } from '../core/strokerun.js';
import { askOp } from './askop.js';
import { curveWidget } from './curvewidget.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { nameOf, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { openQuadRemesh, runAlgo } from './meshalgoui.js';
import { rampField } from './nodefields.js';
import { layerControls, stencilControls } from './paintlayers.js';
import { wordOf } from './paintwords.js';
import { sessionTool, takeBrush, takeKind } from './sessiontool.js';
import { textureRow } from './textureui.js';
import { button, colorField, noteLine, numField, panel, row, select, toggle, vecField } from './widgets.js';

const OLD_IDS = { detailMode: 'brush-detail-mode', detail: 'brush-detail', symmetryX: 'symmetry-X', symmetryY: 'symmetry-Y', symmetryZ: 'symmetry-Z' };
const idOf = (key) => OLD_IDS[key] ?? `brush-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
const TURNS = new Set(['falloffAngle', 'scrapeAngle', 'textureAngle', 'textureRandomAngle', 'maskAngle', 'autoStartLimit', 'autoViewLimit', 'normalAngle']);
const PIXELS = new Set(['size', 'smoothRadius', 'jitterAbsolute', 'seamBleed', 'detailPixels']);
const PERCENT = new Set(['spacing', 'detailPercent']);
/** Settings of the mode that change how the mesh is drawn. */
const SHOWS = new Set(['showMask', 'showFaceSets', 'maskOpacity', 'faceSetOpacity', 'multiPaint', 'faceMask', 'vertMask']);
const SECTION_ICONS = { cloth: 'sb-CLOTH', surface: 'sb-PLANE', jitter: 'color', texture: 'texture', mask: 'stencil', stroke: 'curve', falloff: 'falloff', pen: 'pen', auto: 'mask', cursor: 'tool-cursor' };
const IMAGE_KINDS = ['DRAW', 'SOFTEN', 'SMEAR', 'CLONE', 'FILL', 'MASK'];

/** One setting as a control. `put(value, final)` takes what is chosen. */
export function settingField(app, key, spec, value, put, testid = idOf(key)) {
  const label = nameOf(spec);
  const choose = (options) => { const el = select({ value, options, testid, onChange: (v) => { el.blur(); put(v, true); } }); return row(label, el); };
  switch (spec.type) {
    case 'number': case 'int': return row(label, numField({ value, step: spec.step, min: spec.min, max: spec.max, int: spec.type === 'int', suffix: TURNS.has(key) ? '°' : PIXELS.has(key) ? ' px' : PERCENT.has(key) ? '%' : '', testid, onChange: put }));
    case 'bool': return toggle({ value, label, testid, onChange: put });
    case 'enum': return choose(spec.options.map((o) => [o, wordOf(o, key)]));
    case 'color': return row(label, colorField({ value, testid, onChange: put }));
    case 'vec2': case 'vec3': return h('div', {}, noteLine(label), vecField({ value: [...value], step: spec.step, min: spec.min, testid, onChange: (v, final) => put([...v], final) }));
    case 'curve': {
      const node = { id: `brush-${key}`, type: `BRUSH_${key}`, values: { curve: `~ ${curveText(value)}` } };
      return h('div', {}, noteLine(label), curveWidget(node, (final) => put(curvePoints(node.values.curve).map((p) => [...p]), final), { single: true }));
    }
    case 'image': return choose([['', t('(none)', '(없음)')], ...app.doc.images.map((i) => [i.id, i.name])]);
    case 'object': return choose([['', t('World Down', '월드 아래쪽')], ...app.doc.objects.map((o) => [o.id, o.name])]);
    default: return null;
  }
}

/** How much of the comb reaches each part of a hair, from its root to its tip: a curve with the shapes to start from. */
export function combFalloff(app) {
  const b = app.doc.curvesSculpt?.brushes?.COMB;
  const put = (v, final) => { ((app.doc.curvesSculpt ??= { tool: 'COMB', symmetry: [false, false, false], brushes: {} }).brushes.COMB ??= {}).falloff = v; if (final) app.invalidate(); };
  return [settingField(app, 'combFalloff', { type: 'curve', en: 'Root to Tip', ko: '뿌리에서 끝까지' }, b?.falloff ?? [[0, 1], [1, 1]], put),
    h('div', { className: 'btn-row even' }, Object.keys(FALLOFF_SHAPES).map((shape) => button(wordOf(shape), () => app.op('brush.sculpt_curves_falloff_preset', { shape }), { testid: `comb-falloff-${shape}` })))];
}

const small = (name, title, testid, onClick, { disabled = false, on = false } = {}) => h('button', { type: 'button', className: `icon-btn${on ? ' on' : ''}`, title, disabled, dataset: { testid }, onClick }, icon(name, 13));

/**
 * The panels for a mode: an array of elements. `flat`: for a picture in the Image Editor. `redraw`: draws the cursor again; `refresh`: builds the panels
 * again; `opItem`: an operator as a menu item; `detailNow`: how long an edge dynamic topology wants; `voxel`: lets the voxel size be dragged out.
 */
export function paintPanels(app, { mode, flat = false, image = null, redraw = () => {}, refresh = () => app.invalidate(), opItem, detailNow = null, voxel = null }) {
  const { doc } = app;
  const brush = activeBrush(doc, mode);
  const { values } = brush;
  const obj = activeObject(doc);
  const mesh = obj?.type === 'MESH' ? obj.data : null;
  const op = (id, props) => { const done = app.op(id, props); refresh(); return done; };
  const put = (key) => (v, final = true) => { setBrushValue(doc, mode, key, v); redraw(); if (final) refresh(); };
  const set = (key) => (v, final = true) => { setModeValue(doc, mode, key, v); if (SHOWS.has(key)) app.touch(); redraw(); if (final) refresh(); };
  const own = (key) => settingField(app, key, MODE_SETTINGS[key], modeValue(doc, mode, key), set(key));
  const fits = (key) => settingFits(mode, key, values, { flat });
  /** The row that chooses a texture writes it as a field of an object. */
  const holder = { get texture() { return activeBrush(app.doc, mode).values.texture; }, set texture(v) { setBrushValue(app.doc, mode, 'texture', v); }, get maskTexture() { return activeBrush(app.doc, mode).values.maskTexture; }, set maskTexture(v) { setBrushValue(app.doc, mode, 'maskTexture', v); } };
  const control = (key) => {
    if (!fits(key)) return null;
    if (key === 'texture' || key === 'maskTexture') return textureRow(app, holder, key, { name: nameOf(BRUSH_SETTINGS[key]), testid: idOf(key) });
    const made = settingField(app, key, BRUSH_SETTINGS[key], values[key], put(key));
    if (key === 'curve') return [made, h('div', { className: 'btn-row even' }, Object.keys(FALLOFF_SHAPES).map((shape) => button(wordOf(shape), () => op('brush.curve_preset', { shape }), { testid: `curve-preset-${shape}` })))];
    const share = { size: 'useSize', radius: 'useSize', strength: 'useStrength', weight: 'useWeight' }[key];
    if (!share) return made;
    const { unified } = paintOf(doc);
    const all = unified[share];
    const turn = () => {
      unified[share] = !all;
      // The value stays what it was on either side.
      for (const k of share === 'useSize' ? ['size', 'radius', 'lockSize'] : [key]) setBrushValue(doc, mode, k, values[k]);
      refresh();
    };
    made.append(small(all ? 'link' : 'unlink', all ? t('The same for all brushes', '모든 브러시가 함께 씁니다') : t('For this brush alone', '이 브러시만 씁니다'), `${idOf(key)}-shared`, turn, { on: all }));
    return made;
  };

  const out = [];
  // ─────────────── the brush
  const inHand = findBrush(doc, activeBrushId(doc, mode));
  const mine = !inHand.essential;
  const edited = brushEdited(doc, brush.id);
  const choose = select({ value: brush.id, options: brushesOf(doc, mode).map((b) => [b.id, b.essential ? nameOf(b) : b.name]), testid: 'brush-asset', onChange: (v) => { choose.blur(); takeBrush(doc, mode, v); refresh(); } });
  const more = (e) => openMenuBelow(e.currentTarget, [
    { ...opItem('brush.asset_edit_metadata'), onClick: () => askOp(app, 'brush.asset_edit_metadata', { values: { catalog_path: inHand.meta?.catalog ?? '', author: inHand.meta?.author ?? '', description: inHand.meta?.description ?? '' }, after: refresh }) },
    { ...opItem('brush.asset_load_preview'), onClick: () => askOp(app, 'brush.asset_load_preview', { after: refresh }) }, null, opItem('brush.asset_delete'),
  ]);
  const head = [
    h('div', { className: 'prop-row' }, mine && inHand.preview ? h('img', { className: 'brush-preview', src: inHand.preview, alt: '' }) : h('span', { className: 'brush-preview' }, icon(`${mode === 'SCULPT' ? 'sb' : 'pb'}-${values.type}`, 20)), h('div', { className: 'prop-value' }, choose)),
    mine && inHand.meta?.description ? noteLine(inHand.meta.description) : null,
    h('div', { className: 'btn-row brush-tools' },
      small('save', t('Save Brush', '브러시 저장'), 'brush-save', () => op('brush.asset_save'), { disabled: !mine || !edited }),
      small('add', t('Save as a New Brush', '새 브러시로 저장'), 'brush-save-as', () => askOp(app, 'brush.asset_save_as', { values: { name: mine ? inHand.name : '' }, after: refresh })),
      small('refresh', t('Revert Brush', '브러시 되돌리기'), 'brush-revert', () => op('brush.asset_revert'), { disabled: !edited }),
      small('down', t('More', '더 보기'), 'brush-more', more, { disabled: !mine })),
  ];
  if (mode === 'IMAGE') {
    const kinds = select({ value: values.type, options: IMAGE_KINDS.map((k) => [k, kindName(k)]), testid: flat ? 'image-kind' : 'paint-tool', onChange: (v) => { kinds.blur(); takeKind(doc, mode, v); refresh(); } });
    head.push(row(t('Tool', '도구'), kinds));
    if (values.type === 'CLONE') head.push(noteLine(flat ? t('Alt-click the place to copy from, then paint.', '복사해 올 곳을 Alt+클릭한 뒤 칠하세요.') : t('Ctrl-click the place to copy from, then paint.', '복사해 올 곳을 Ctrl+클릭한 뒤 칠하세요.')));
  }
  const sections = new Map(SECTIONS.map(([id, name, keys]) => [id, { name, keys, rows: keys.map(control).flat().filter(Boolean) }]));
  if (mode === 'WEIGHT' && mesh) {
    const list = mesh.vgroups ?? [];
    const group = select({ value: String(mesh.activeGroup ?? 0), options: list.length ? list.map((g, i) => [String(i), g.name]) : [['0', t('(made by the first stroke)', '(첫 스트로크가 만듭니다)')]], testid: 'paint-group', onChange: (v) => { group.blur(); mesh.activeGroup = Number(v); app.touch(); refresh(); } });
    head.push(row(t('Group', '그룹'), group));
  }
  out.push(panel('view-brush', t('Brush', '브러시'), [...head, ...sections.get('brush').rows], { icon: 'tool-brush' }));

  // ─────────────── colour
  if (fits('colorType')) {
    const rows = [control('colorType')];
    if (values.colorType === 'COLOR') {
      rows.push(h('div', { className: 'color-pair' },
        colorField({ value: values.color, testid: 'brush-color', onChange: put('color') }), colorField({ value: values.secondaryColor, testid: 'brush-secondary-color', onChange: put('secondaryColor') }),
        small('refresh', t('Swap Colors (X)', '색 바꾸기 (X)'), 'brush-colors-swap', () => op('paint.brush_colors_flip'))));
    } else {
      const node = { id: 'brush-gradient', type: 'BRUSH', values: { stops: values.gradient.map(([pos, c]) => ({ pos, color: c.slice(0, 3), alpha: c[3] ?? 1 })) } };
      const store = (final) => put('gradient')(node.values.stops.map((s) => [s.pos, [...s.color, s.alpha ?? 1]]), final);
      rows.push(rampField(node, (f) => between(node.values.stops, f), { changed: () => store(false), reshape: () => store(true) }), control('gradientStroke'), control('gradientSpacing'));
    }
    out.push(panel('paint-color', t('Color', '색'), rows.filter(Boolean), { icon: 'color' }));
  }
  if (mode !== 'SCULPT' || values.type === 'PAINT') out.push(palettePanel(app, { mode, op, opItem, refresh, put }));

  // ─────────────── the pictures painted on
  if (mode === 'IMAGE' && !flat && mesh) out.push(canvasPanel(app, { obj, op, own, refresh }));
  if (mode === 'IMAGE' && flat) {
    out.push(panel('paint-stencil', t('Stencil', '스텐실'), stencilControls(app, sessionTool, refresh), { icon: 'stencil' }), panel('paint-clone', t('Clone Image', '복제할 이미지'), [own('cloneImage'), ...(modeValue(doc, mode, 'cloneImage') ? [own('cloneAlpha'), own('cloneOffset'), noteLine(t('Right-drag moves it.', '오른쪽 버튼으로 끌면 옮겨집니다.'))] : [])], { closed: true, icon: 'clone' }));
    if (image) out.push(panel('paint-layers', t('Paint Layers', '페인트 레이어'), layerControls(app, image, refresh), { icon: 'view-layer' }));
  }

  // ─────────────── the rest of the brush's settings
  for (const [id, { name, rows }] of sections) {
    if (id === 'brush' || id === 'auto' || !rows.length) continue;
    const extra = id === 'stroke' && values.strokeMethod === 'CURVE' ? curveRows(app, { mode, op, refresh }) : id === 'texture' || id === 'mask' ? stencilRows(values, id === 'mask', op) : [];
    out.push(panel(`paint-${id}`, t(...name), [...rows, ...extra], { closed: id !== 'cloth', icon: SECTION_ICONS[id] }));
  }
  if (mode === 'SCULPT') {
    const { rows, keys } = sections.get('auto');
    const modes = Object.fromEntries(keys.map((key) => [key, modeValue(doc, mode, key)]));
    const general = keys.filter((key) => settingFits(mode, key, modes)).map((key) => settingField(app, key, MODE_SETTINGS[key], modes[key], set(key), `mode-${idOf(key).slice(6)}`));
    out.push(panel('paint-auto', t('Auto-Masking', '자동 마스크'), [noteLine(t('For every brush', '모든 브러시')), ...general, noteLine(t('For this brush', '이 브러시')), ...rows], { closed: true, icon: 'mask' }));
  }

  // ─────────────── the mode
  if (!flat) {
    const three = (...keys) => keys.map(own);
    out.push(panel('paint-symmetry', t('Symmetry', '대칭'), [
      ...three('symmetryX', 'symmetryY', 'symmetryZ', 'radialX', 'radialY', 'radialZ', 'feather'),
      ...(mode === 'SCULPT' ? [...three('lockX', 'lockY', 'lockZ', 'tileX', 'tileY', 'tileZ'), ['tileX', 'tileY', 'tileZ'].some((k) => modeValue(doc, mode, k)) ? own('tileOffset') : null, own('symmetrize'), button(t('Symmetrize', '대칭으로 만들기'), () => op('sculpt.symmetrize'), { icon: 'mod-mirror', className: 'block', testid: 'sculpt-symmetrize' })] : []),
    ].filter(Boolean), { closed: mode !== 'SCULPT', icon: 'symmetry' }));
  }
  if (mode === 'SCULPT') out.push(topologyPanel(app, { obj, mode, own, op, detailNow, voxel }));
  const options = { SCULPT: ['showMask', 'maskOpacity', 'showFaceSets', 'faceSetOpacity', 'gravity', 'gravityObject', 'showCursor'], VERTEX: ['faceMask', 'vertMask', 'showCursor'], WEIGHT: ['autoNormalize', 'multiPaint', 'groupRestrict', 'mirrorWeights', 'faceMask', 'vertMask', 'showCursor'], IMAGE: flat ? ['dither', 'showCursor'] : ['faceMask', 'occlude', 'backfaceCulling', 'normalFalloff', 'normalAngle', 'cavityOn', 'cavityCurve', 'seamBleed', 'dither', 'showCursor'] }[mode];
  const need = { maskOpacity: 'showMask', faceSetOpacity: 'showFaceSets', normalAngle: 'normalFalloff', cavityCurve: 'cavityOn', gravityObject: 'gravity' };
  out.push(panel('paint-options', t('Options', '옵션'), options.map((key) => {
    if (need[key] && !modeValue(doc, mode, need[key])) return null;
    if (key === 'faceMask' || key === 'vertMask') return toggle({ value: modeValue(doc, mode, key), label: nameOf(MODE_SETTINGS[key]), testid: idOf(key), onChange: (v) => { setPaintMask(doc, mode, key, v); app.touch(); refresh(); } });
    return own(key);
  }).filter(Boolean), { closed: mode !== 'WEIGHT', icon: 'settings' }));
  return out;
}

export const kindName = (k) => ({ SOFTEN: t('Soften', '흐리기'), SMEAR: t('Smear', '문지르기'), CLONE: t('Clone', '복제') })[k] ?? wordOf(k);

/** The colour of a gradient's stops at a place, as light with its alpha. */
function between(stops, f) {
  const c = (s) => [...s.color, s.alpha ?? 1];
  const i = stops.findIndex((s) => s.pos >= f);
  if (i < 0) return c(stops.at(-1));
  if (!i) return c(stops[0]);
  const [a, b] = [stops[i - 1], stops[i]];
  const k = (f - a.pos) / (b.pos - a.pos || 1);
  return c(a).map((x, j) => x + (c(b)[j] - x) * k);
}

function stencilRows(values, second, op) {
  if ((second ? values.maskTexture && values.maskMapping : values.texture && values.textureMapping) !== 'STENCIL') return [];
  return [
    h('div', { className: 'btn-row' }, button(t('Fit to Image', '그림 비율로'), () => op('brush.stencil_fit_image_aspect', { mask: second }), { icon: 'maximize', testid: second ? 'mask-stencil-fit' : 'stencil-fit' }), button(t('Reset', '초기화'), () => op('brush.stencil_reset_transform', { mask: second }), { icon: 'refresh', testid: second ? 'mask-stencil-reset' : 'stencil-reset' })),
    noteLine(second ? t('Right-drag with Alt moves it, with Shift too it is sized, with Ctrl turned.', 'Alt와 함께 오른쪽 버튼으로 끌면 옮기고, Shift를 더하면 크기, Ctrl을 더하면 각도를 바꿉니다.') : t('Right-drag moves it, with Shift it is sized, with Ctrl turned.', '오른쪽 버튼으로 끌면 옮기고, Shift는 크기, Ctrl은 각도를 바꿉니다.')),
  ];
}

function curveRows(app, { mode, op, refresh }) {
  const { doc } = app;
  const now = paintCurveOf(doc, mode);
  const pick = select({ value: now?.id ?? '', options: [['', t('(none)', '(없음)')], ...(doc.paintCurves ?? []).map((c) => [c.id, c.name])], testid: 'paint-curve', onChange: (v) => { pick.blur(); setBrushValue(doc, mode, 'paintCurve', v); refresh(); } });
  return [row(t('Paint Curve', '페인트 커브'), pick),
    h('div', { className: 'btn-row even' }, button(t('New', '새로 만들기'), () => op('paintcurve.new'), { icon: 'add', testid: 'paint-curve-new' }), button(t('Draw', '칠하기'), () => op('paintcurve.draw'), { icon: 'tool-brush', testid: 'paint-curve-draw', disabled: (now?.points.length ?? 0) < 2 })),
    noteLine(t('Ctrl-click adds a point, dragging it out bends the line. Drag points to move them, A selects all, X removes, Enter paints along the curve.', 'Ctrl+클릭하면 점을 더하고, 끌면 선이 휩니다. 점을 끌어 옮기고, A는 모두 선택, X는 제거, Enter는 커브를 따라 칠합니다.'))];
}

function palettePanel(app, { mode, op, opItem, refresh, put }) {
  const { doc } = app;
  const palette = paletteOf(doc, mode);
  const list = doc.palettes ?? [];
  const pick = palette ? select({ value: palette.id, options: list.map((p) => [p.id, p.name]), testid: 'palette-choose', onChange: (v) => { pick.blur(); setPalette(doc, mode, v); refresh(); } }) : null;
  const weights = mode === 'WEIGHT';
  const shown = (c) => (weights ? `hsl(${(1 - c.weight) * 240} 85% 50%)` : `rgb(${c.color.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, fromLight(x))) * 255)).join(' ')})`);
  const use = (i, second) => { palette.active = i; const c = palette.colors[i]; if (weights) put('weight')(c.weight); else put(second ? 'secondaryColor' : 'color')([...c.color]); };
  const some = (palette?.colors.length ?? 0) > 0;
  const more = (e) => openMenuBelow(e.currentTarget, [
    { label: t('Sort by', '정렬'), icon: 'sort', disabled: (palette?.colors.length ?? 0) < 2, items: ['HSV', 'SVH', 'VHS', 'LUMINANCE'].map((type) => ({ ...opItem('palette.sort', { type }, wordOf(type)), onClick: () => op('palette.sort', { type }) })) },
    { label: t('Join', '합치기'), icon: 'join', disabled: list.length < 2, items: list.filter((p) => p !== palette).map((p) => ({ label: p.name, icon: 'palette', onClick: () => op('palette.join', { palette: p.id }) })) },
    { label: t('Extract from Image', '이미지에서 뽑기'), icon: 'eyedropper', disabled: !doc.images.length, items: doc.images.map((i) => ({ label: i.name, icon: 'image', onClick: () => op('palette.extract_from_image', { image: i.id }) })) },
  ]);
  return panel('paint-palette', t('Palette', '팔레트'), [
    h('div', { className: 'pick-tools' }, pick ?? h('span', { className: 'note-line' }, t('No palette yet', '아직 팔레트가 없습니다')), small('new', t('New Palette', '새 팔레트'), 'palette-new', () => op('palette.new')), small('down', t('Sort, join, extract', '정렬, 합치기, 뽑기'), 'palette-more', more, { disabled: !palette && !doc.images.length })),
    some ? h('div', { className: 'palette-grid', dataset: { testid: 'palette-colors' } }, palette.colors.map((c, i) => h('button', { type: 'button', className: `palette-cell${i === palette.active ? ' on' : ''}`, title: weights ? c.weight.toFixed(3) : t('Click: color, Ctrl-click: secondary color', '클릭: 색, Ctrl+클릭: 보조 색'), style: { background: shown(c) }, dataset: { testid: `palette-color-${i}` }, onClick: (e) => use(i, e.ctrlKey) }))) : null,
    h('div', { className: 'btn-row brush-tools' },
      small('add', weights ? t('Add the brush weight', '브러시 가중치 추가') : t('Add the brush color', '브러시 색 추가'), 'palette-add', () => op('palette.color_add')), small('delete', t('Delete', '삭제'), 'palette-delete', () => op('palette.color_delete'), { disabled: !some }),
      small('left', t('Move back', '앞으로 옮기기'), 'palette-up', () => op('palette.color_move', { type: 'UP' }), { disabled: !some }), small('right', t('Move on', '뒤로 옮기기'), 'palette-down', () => op('palette.color_move', { type: 'DOWN' }), { disabled: !some })),
  ].filter(Boolean), { closed: true, icon: 'palette' });
}

function canvasPanel(app, { obj, op, own, refresh }) {
  const { doc } = app;
  const rows = [own('paintMode')];
  const at = app.ctx.activeSlot ?? 0;
  const image = canvasImage(doc, obj, at);
  if (modeValue(doc, 'IMAGE', 'paintMode') === 'IMAGE') rows.push(own('canvas'));
  else {
    const mat = getMaterial(doc, obj.materials[at] ?? obj.materials.find(Boolean));
    const slots = mat ? paintSlots(doc, mat) : [];
    if (slots.length) rows.push(h('div', { className: 'slot-list', dataset: { testid: 'paint-slots' } }, slots.map((s, i) => h('div', { className: `slot${s.image === image ? ' on' : ''}`, dataset: { testid: `paint-slot-${i}` }, onClick: () => { mat.paintImage = s.image.id; app.commitSelection(); refresh(); } }, h('span', { className: 'name' }, s.name)))));
    rows.push(button(t('Add Paint Slot', '칠할 슬롯 추가'), () => askOp(app, 'paint.add_texture_paint_slot', { width: 380, height: 400, after: refresh }), { icon: 'add', className: 'block', testid: 'paint-add-slot' }));
  }
  if (!image) rows.push(button(t('Add Paint Texture', '칠할 텍스처 추가'), () => op('paint.add_texture'), { icon: 'texture', className: 'block', testid: 'paint-add-texture' }));
  if (!obj.data.uvs?.some(Boolean)) rows.push(button(t('Add Simple UVs', '간단한 UV 추가'), () => op('paint.add_simple_uvs'), { icon: 'ed-uv', className: 'block', testid: 'paint-simple-uvs' }));
  rows.push(...stencilControls(app, sessionTool, refresh), own('stencilMaskOn'));
  if (modeValue(doc, 'IMAGE', 'stencilMaskOn')) rows.push(own('stencilMask'), own('stencilMaskInvert'));
  rows.push(own('cloneImage'));
  if (image) rows.push(...layerControls(app, image, refresh));
  rows.push(own('grabSize'), h('div', { className: 'btn-row even' }, button(t('Capture View', '보기 담기'), () => op('paint.image_from_view'), { icon: 'camera', testid: 'paint-from-view' }), button(t('Project', '입히기'), () => askOp(app, 'paint.project_image', { values: { image: app.ctx.newImage ?? '' }, after: refresh }), { icon: 'image', testid: 'paint-project', disabled: !doc.images.length })));
  return panel('paint-canvas', t('Texture Slots', '칠할 텍스처'), rows, { icon: 'texture' });
}

function topologyPanel(app, { obj, mode, own, op, detailNow, voxel }) {
  const { doc } = app;
  const rows = [];
  if (multiresOf(obj)) rows.push(noteLine(t('Dynamic topology is not available while a Multiresolution modifier is on: its levels need the faces they were made from.', '멀티레졸루션 모디파이어가 켜져 있으면 다이나믹 토폴로지를 쓸 수 없습니다. 단계마다 처음의 면이 필요합니다.')));
  else {
    rows.push(own('dyntopo'));
    if (modeValue(doc, mode, 'dyntopo')) {
      rows.push(own('detailMode'), own({ CONSTANT: 'detail', RELATIVE: 'detailPixels', BRUSH: 'detailPercent' }[modeValue(doc, mode, 'detailMode')]), own('detailMethod'));
      rows.push(button(t('Detail Flood Fill', '디테일 전체 채우기'), () => runAlgo(app, 'sculpt.detail_flood_fill', { size: detailNow?.() ?? modeValue(doc, mode, 'detail'), method: modeValue(doc, mode, 'detailMethod') }), { icon: 'mod-remesh', className: 'block', testid: 'brush-flood-fill' }));
    }
  }
  rows.push(button(t('Voxel Remesh', '복셀 리메시'), () => op('object.voxel_remesh', { voxelSize: obj.data.remeshVoxelSize ?? modeValue(doc, mode, 'detail') }), { icon: 'mod-remesh', className: 'block', testid: 'brush-remesh', title: 'Ctrl+R' }),
    button(t('Edit Voxel Size', '복셀 크기 편집'), () => voxel?.(), { icon: 'radius', className: 'block', testid: 'voxel-size', title: 'R' }),
    button(t('Quad Remesh', '쿼드 리메시'), () => openQuadRemesh(app), { icon: 'mod-remesh', className: 'block', testid: 'brush-quad-remesh' }));
  return panel('paint-topology', t('Dynamic Topology and Remesh', '다이나믹 토폴로지와 리메시'), rows, { icon: 'mod-remesh' });
}
