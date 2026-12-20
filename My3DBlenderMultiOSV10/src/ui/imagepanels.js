// The sidebar of the Image Editor: the picture, its tiles, its frames, render slots, the rendered region, how it is looked at, what was read, and the
// curves a render is shown through.
import { GENERATED, generatedPicture, histogramOf } from '../core/imageedit.js';
import { headOf, imageLayers } from '../core/comp/imagelayers.js';
import { activeTile, clipLength, clipOf, isChanged, isRunning, putPixels } from '../core/imageops.js';
import { freeName } from '../core/opprops.js';
import { plainViewCurves } from '../core/viewcurves.js';
import { curveWidget } from './curvewidget.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { slotNames } from './imageui.js';
import { button, colorField, noteLine, numField, panel, row, select, textField, toggle } from './widgets.js';

const tool = (name, title, onClick, testid, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick: (e) => { e.stopPropagation(); onClick(); } }, icon(name, 12));
const short = (x) => Number(x.toFixed(4)).toString();

/** `ed`: { app, state, own, op, can, readout, image(), picture(), refresh, reside }. */
export function imagePanels(ed) {
  const image = ed.image();
  const fixed = !image;
  return [
    image ? imagePanel(ed, image) : null,
    image && isRunning(image) ? runPanel(ed, image) : null,
    image?.tiles ? tilePanel(ed, image) : null,
    ed.state.source === 'RENDER' ? slotPanel(ed) : null,
    ed.state.source === 'RENDER' ? regionPanel(ed) : null,
    viewPanel(ed),
    ed.picture() ? scopePanel(ed) : null,
    fixed ? curvePanel(ed) : null,
  ].filter(Boolean);
}

function imagePanel(ed, image) {
  const { app, op, can } = ed;
  const commit = (label, final = true) => { app.changed(label, final); ed.refresh(); };
  const { generated: made } = image;
  const remake = (change) => {
    const next = { type: made.type, color: made.color, float: made.float, width: image.width, height: image.height, ...change };
    image.generated = { type: next.type, color: next.color, ...(next.float ? { float: true } : {}) };
    delete image.layers;
    delete image.activeLayer;
    delete app.images[image.id].layers;
    putPixels(app.ctx, image, generatedPicture(next.type, next.width, next.height, next.color, next.float));
    commit('Generated Image');
    ed.reside();
  };
  const entry = app.images[image.id];
  const kind = isRunning(image) ? (image.source === 'MOVIE' ? t('Movie', '영상') : t('Sequence', '시퀀스')) : image.tiles ? t('Tiled', '타일') : made ? t('Generated', '만든 그림') : t('Picture', '그림');
  // Which part of a file of many layers is shown, here and by what uses the image.
  const offer = imageLayers(headOf(app.doc, image));
  const partRows = () => {
    if (!offer) return [];
    const show = image.show ?? {};
    const layer = offer.layers.includes(show.layer) ? show.layer : offer.layers[0];
    const passes = offer.passes(layer).map(([name]) => name);
    const pick = (key, label, value, options) => row(label, select({ value, options, testid: `image-side-show-${key}`, onChange: (v) => { image.show = { layer, pass: passes.includes(show.pass) ? show.pass : passes[0], view: show.view ?? '', [key]: v }; app.imageFiles.decode().then(() => commit('Image Layer')); } }));
    return [
      offer.layers.length > 1 || layer ? pick('layer', t('Layer', '레이어'), layer, offer.layers.map((x) => [x, x || t('(no name)', '(이름 없음)')])) : null,
      pick('pass', t('Pass', '패스'), passes.includes(show.pass) ? show.pass : passes[0], passes.map((x) => [x, x])),
      offer.views.length > 1 ? pick('view', t('View', '뷰'), offer.views.includes(show.view) ? show.view : offer.views[0], offer.views.map((x) => [x, x])) : null,
    ];
  };
  const small = (id, name, title) => button('', () => op(id), { icon: name, title, testid: `image-side-${id}`, disabled: !can(id) });
  return panel('image-item', t('Image', '이미지'), [
    row(t('Name', '이름'), textField({ value: image.name, testid: 'image-side-name', onChange: (v) => { if (!v.trim()) return; image.name = freeName(app.doc.images.filter((x) => x !== image).map((x) => x.name), v.trim()); commit('Rename Image'); } })),
    noteLine(`${kind} · ${image.width ?? entry?.width} × ${image.height ?? entry?.height}${image.file ? ` · ${t('floating point', '부동소수점')}` : ''}${isChanged(image) ? ` · ${t('changed', '바뀜')}` : ''}${image.pack ? ` · ${t('packed', '담음')}` : ''}`),
    h('div', { className: 'image-path' }, h('span', { title: image.path ?? '' }, image.path ?? t('No file', '파일 없음')), tool('open', t('Choose another file; the name stays', '다른 파일 고르기 (이름은 그대로)'), () => op('file_browse'), 'image-side-browse')),
    h('div', { className: 'btn-row' }, small('save', 'save', t('Save', '저장')), small('reload', 'refresh', t('Reload', '다시 읽기')), image.pack && !isChanged(image) ? small('unpack', 'unpack', t('Unpack', '풀기')) : small('pack', 'pack', t('Pack', '담기')), small('replace', 'sync', t('Replace', '바꾸기'))),
    ...partRows(),
    made && !isRunning(image) && !image.tiles ? [
      row(t('Generated Type', '만든 그림 종류'), select({ value: made.type, options: GENERATED, testid: 'image-side-type', onChange: (v) => remake({ type: v }) })),
      row(t('Width', '폭'), numField({ value: image.width, step: 8, min: 1, max: 8192, int: true, testid: 'image-side-width', onChange: (v, final) => { if (final) remake({ width: v }); } })),
      row(t('Height', '높이'), numField({ value: image.height, step: 8, min: 1, max: 8192, int: true, testid: 'image-side-height', onChange: (v, final) => { if (final) remake({ height: v }); } })),
      made.type === 'BLANK' ? row(t('Color', '색'), colorField({ value: made.color, testid: 'image-side-color', onChange: (v, final) => { if (final !== false) remake({ color: [...v.slice(0, 3), made.color[3] ?? 1] }); } })) : null,
      toggle({ value: Boolean(made.float), label: t('32-bit Float', '32비트 부동소수점'), testid: 'image-side-float', onChange: (v) => remake({ float: v }) }),
    ].filter(Boolean) : null,
    toggle({ value: image.alphaMode !== 'NONE', label: t('Use Alpha', '알파 쓰기'), testid: 'image-side-alpha', onChange: (v) => { if (v) delete image.alphaMode; else image.alphaMode = 'NONE'; app.imageFiles.decode().then(() => commit('Alpha Mode')); } }),
  ].flat().filter(Boolean), { icon: 'image' });
}

function runPanel(ed, image) {
  const { app, op, can } = ed;
  const length = clipLength(clipOf(app.doc, image));
  const user = (image.user ??= { frames: length, start: 1, offset: 0, cyclic: false, autoRefresh: true });
  const num = (key, label, min = -1e6) => row(label, numField({ value: user[key] ?? 0, step: 1, int: true, min, max: 1e6, testid: `image-side-${key}`, onChange: (v, final) => { user[key] = v; app.changed('Image Frames', final); } }));
  const flag = (key, label, plain) => toggle({ value: user[key] ?? plain, label, testid: `image-side-${key}`, onChange: (v) => { user[key] = v; app.changed('Image Frames'); } });
  const edits = Object.keys(image.edits ?? {}).length;
  return panel('image-run', image.source === 'MOVIE' ? t('Movie', '영상') : t('Sequence', '시퀀스'), [
    noteLine(t(`${length} frames, showing ${(app.images[image.id]?.frame ?? -1) + 1 || t('none', '없음')}`, `전체 ${length}프레임, 지금 ${(app.images[image.id]?.frame ?? -1) + 1 || '없음'}`)),
    num('frames', t('Frames', '프레임 수'), 1), num('start', t('Start', '시작')), num('offset', t('Offset', '밀기')), flag('cyclic', t('Cyclic', '되풀이'), false), flag('autoRefresh', t('Auto Refresh', '자동으로 새로 고침'), true),
    button(t('Match Movie Length', '영상 길이에 맞추기'), () => op('match_movie_length'), { icon: 'clock', className: 'block', testid: 'image-side-match', disabled: user.frames === length }),
    edits ? button(t(`Save ${edits} Painted Frames`, `칠한 프레임 ${edits}개 저장`), () => op('save_sequence'), { icon: 'save', className: 'block', testid: 'image-side-save-sequence', disabled: !can('save_sequence') }) : null,
  ].filter(Boolean), { icon: 'play' });
}

function tilePanel(ed, image) {
  const { app, op } = ed;
  const held = activeTile(image);
  const tile = image.tiles.find((x) => x.number === held);
  return panel('image-tiles', t('UDIM Tiles', 'UDIM 타일'), [
    h('div', { className: 'slot-list' }, image.tiles.map((x) => h('div', { className: `slot${x.number === held ? ' on' : ''}`, dataset: { testid: `image-tile-${x.number}` }, onClick: () => { image.activeTile = x.number; app.changed('Active Tile'); ed.refresh(); } }, h('span', { className: 'name' }, `${x.number}${x.label ? ` · ${x.label}` : ''}`), h('span', { className: 'slot-size' }, `${x.width ?? image.width} × ${x.height ?? image.height}`)))),
    h('div', { className: 'btn-row' }, button('', () => { const have = new Set(image.tiles.map((x) => x.number)); let n = 1001; while (have.has(n)) n++; op('tile_add', { number: n, width: image.width, height: image.height, color: [0, 0, 0], float: Boolean(image.file) }); }, { icon: 'add', title: t('Add a tile', '타일 추가'), testid: 'image-tile-add' }), button('', () => op('tile_remove'), { icon: 'remove', title: t('Remove the tile', '타일 제거'), testid: 'image-tile-remove', disabled: image.tiles.length < 2 })),
    row(t('Label', '이름표'), textField({ value: tile.label ?? '', testid: 'image-tile-label', onChange: (v) => { tile.label = v; app.changed('Tile Label'); ed.refresh(); } })),
  ], { icon: 'tiles' });
}

function slotPanel(ed) {
  const { app, op, can } = ed;
  const { active, results } = app.renderSlots;
  const names = slotNames(app.doc);
  return panel('image-slots', t('Render Slots', '렌더 슬롯'), [
    h('div', { className: 'slot-list' }, names.map((name, i) => h('div', { className: `slot${i === active ? ' on' : ''}`, dataset: { testid: `image-side-slot-${i}` }, onClick: () => { app.showSlot(i); ed.refresh(); } }, h('span', { className: 'name' }, name), h('span', { className: 'slot-size' }, results[i] ? `${results[i].width} × ${results[i].height}` : t('empty', '비었음'))))),
    h('div', { className: 'btn-row' }, button('', () => op('add_render_slot'), { icon: 'add', title: t('Add a slot', '슬롯 추가'), testid: 'image-slot-add', disabled: !can('add_render_slot') }), button('', () => op('remove_render_slot'), { icon: 'remove', title: t('Remove the slot', '슬롯 제거'), testid: 'image-slot-remove', disabled: !can('remove_render_slot') }), button('', () => op('clear_render_slot'), { icon: 'clear', title: t('Clear the slot', '슬롯 비우기'), testid: 'image-slot-clear', disabled: !can('clear_render_slot') })),
    row(t('Name', '이름'), textField({ value: names[active], testid: 'image-slot-name', onChange: (v) => { (app.doc.render.slots ??= names)[active] = v || `${t('Slot', '슬롯')} ${active + 1}`; app.changed('Render Slot Name'); } })),
  ], { icon: 'slot', closed: true });
}

function regionPanel(ed) {
  const { app } = ed;
  const r = app.doc.render;
  const box = r.border ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
  const edge = (key, label) => row(label, numField({ value: box[key], step: 0.01, min: 0, max: 1, testid: `image-region-${key}`, onChange: (v, final) => { r.border = { ...box, [key]: v }; box[key] = v; app.changed('Render Region', final); ed.refresh(); } }));
  return panel('image-region', t('Render Region', '렌더 영역'), [
    toggle({ value: Boolean(r.useBorder), label: t('Render Only the Region', '영역만 렌더'), testid: 'image-region-use', onChange: (v) => { r.useBorder = v; app.changed('Render Region'); ed.refresh(); } }),
    toggle({ value: Boolean(r.useCropBorder), label: t('Crop to the Region', '영역 크기로 자르기'), testid: 'image-region-crop', onChange: (v) => { r.useCropBorder = v; app.changed('Render Region'); ed.refresh(); } }),
    edge('x0', t('Left', '왼쪽')), edge('x1', t('Right', '오른쪽')), edge('y0', t('Bottom', '아래')), edge('y1', t('Top', '위')),
    h('div', { className: 'btn-row' }, button(t('Draw', '그리기'), () => ed.op('render_border'), { icon: 'render-region', testid: 'image-region-draw' }), button(t('Clear', '지우기'), () => ed.op('clear_render_border'), { icon: 'close', testid: 'image-region-clear', disabled: !ed.can('clear_render_border') })),
  ], { icon: 'render-region', closed: true });
}

function viewPanel(ed) {
  const { state, own } = ed;
  const size = ed.picture();
  const [cx, cy] = state.cursor ?? [0.5, 0.5];
  const cursor = (k, n, label) => row(label, numField({ value: Number(((k ? cy : cx) * n).toFixed(2)), step: 1, testid: `image-side-cursor-${k}`, onChange: (v) => { const at = [...(state.cursor ?? [0.5, 0.5])]; at[k] = v / n; state.cursor = at; own.refresh(); } }));
  return panel('image-view', t('View', '보기'), [
    size ? row(t('Zoom', '확대'), numField({ value: Number((own.view.zoom * 100).toFixed(1)), step: 10, min: 0.4, max: 25600, suffix: '%', testid: 'image-side-zoom', onChange: (v) => own.view.zoomBy(v / 100 / own.view.zoom) })) : null,
    size ? cursor(0, size.width, t('Cursor X', '커서 X')) : null, size ? cursor(1, size.height, t('Cursor Y', '커서 Y')) : null,
    toggle({ value: state.showCursor !== false, label: t('Show the Cursor', '커서 보이기'), testid: 'image-side-show-cursor', onChange: (v) => { state.showCursor = v; own.refresh(); } }),
    row(t('Sample Size', '읽을 크기'), numField({ value: state.sampleSize ?? 1, step: 1, min: 1, max: 128, int: true, testid: 'image-side-sample-size', onChange: (v) => { state.sampleSize = v; } })),
  ].filter(Boolean), { icon: 'eye', closed: true });
}

const [WIDE, HIGH] = [232, 84];
const CHANNELS = [['r', '#e05555'], ['g', '#5cb85c'], ['b', '#5c8ee0'], ['luma', '#d0d0d0']];
const graph = (testid, lines) => h('svg', { svg: true, viewBox: `0 0 ${WIDE} ${HIGH}`, className: 'image-graph', dataset: { testid } }, ...lines.map(([d, colour]) => h('path', { svg: true, d, fill: 'none', stroke: colour, 'stroke-width': 1.2 })));
const held = new WeakMap(); // pixels → [version, counts]
function histogram(picture) {
  const pixels = picture.display ?? picture.rgba;
  const was = held.get(pixels);
  if (was?.[0] === (picture.version ?? 0)) return was[1];
  const counts = histogramOf(picture, pixels);
  held.set(pixels, [picture.version ?? 0, counts]);
  return counts;
}
function scopePanel(ed) {
  const { readout } = ed;
  const counts = histogram(ed.picture());
  // The ends, where everything too dark or too bright is gathered, do not set the height.
  const most = Math.max(1, ...CHANNELS.map(([c]) => Math.max(...counts[c].subarray(1, 255))));
  const bars = CHANNELS.map(([c, colour]) => [`M${Array.from(counts[c], (n, i) => `${((i / 255) * WIDE).toFixed(1)},${(HIGH - Math.min(1, n / most) * (HIGH - 2)).toFixed(1)}`).join('L')}`, colour]);
  const out = [graph('image-histogram', bars)];
  const s = readout.sample;
  if (s) out.push(h('div', { className: 'image-sample', dataset: { testid: 'image-side-sample' } }, h('i', { style: { background: `rgb(${s.shown.slice(0, 3).map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(',')})` } }), h('span', null, `${s.x}, ${s.y}`), ...s.value.map((v, k) => h('span', { style: { color: ['#e05555', '#5cb85c', '#5c8ee0', 'var(--text)'][k] } }, short(v)))));
  if (readout.line?.some(Boolean)) {
    const top = Math.max(1, ...readout.line.filter(Boolean).flatMap((c) => c.slice(0, 3)));
    const line = (k) => { let pen = 'M'; return readout.line.map((c, i) => { if (!c) { pen = 'M'; return ''; } const d = `${pen}${((i / (readout.line.length - 1)) * WIDE).toFixed(1)},${(HIGH - (Math.max(0, c[k]) / top) * (HIGH - 2) - 1).toFixed(1)}`; pen = 'L'; return d; }).join(''); };
    out.push(noteLine(t(`Along the line, up to ${short(top)}`, `선을 따라 본 색, 맨 위가 ${short(top)}`)), graph('image-line', [0, 1, 2].map((k) => [line(k), CHANNELS[k][1]])));
  }
  out.push(h('div', { className: 'btn-row' }, button(t('Read a Pixel', '픽셀 읽기'), () => ed.op('sample', { size: ed.state.sampleSize ?? 1 }), { icon: 'eyedropper', testid: 'image-side-read' }), button(t('Read a Line', '선 읽기'), () => ed.op('sample_line'), { icon: 'scope', testid: 'image-side-line' })));
  return panel('image-scopes', t('Scopes', '스코프'), out, { icon: 'scope' });
}

function curvePanel(ed) {
  const { app } = ed;
  const r = app.doc.render;
  const curves = r.viewCurves ?? plainViewCurves();
  const changed = (final = true) => { r.viewCurves = curves; app.changed('View Curves', final); if (final) ed.refresh(); };
  const level = (key, label) => h('div', { className: 'image-level' }, h('div', { className: 'note-line' }, label), ...[0, 1, 2].map((k) => numField({ value: curves[key][k], step: 0.01, min: -1000, max: 1000, testid: `image-curves-${key}-${k}`, onChange: (v, final) => { curves[key][k] = v; changed(final); } })));
  return panel('image-curves', t('Curves', '커브'), [
    toggle({ value: Boolean(r.viewCurves?.use), label: t('Use Curves', '커브 쓰기'), testid: 'image-curves-use', onChange: (v) => { curves.use = v; changed(); } }),
    curveWidget({ id: 'view-curves', type: 'VIEW', values: curves.values }, () => changed()),
    level('black', t('Black Point', '검은 점')), level('white', t('White Point', '흰 점')),
    h('div', { className: 'btn-row' }, tool('levels', t('Pick the black point', '검은 점 고르기'), () => ed.op('curves_point_set', { point: 'BLACK_POINT' }), 'image-curves-pick-black', !ed.can('curves_point_set')), tool('eyedropper', t('Pick the white point', '흰 점 고르기'), () => ed.op('curves_point_set', { point: 'WHITE_POINT' }), 'image-curves-pick-white', !ed.can('curves_point_set')), button(t('Reset', '처음으로'), () => { Object.assign(curves, plainViewCurves(), { use: curves.use }); changed(); ed.reside(); }, { icon: 'reset', testid: 'image-curves-reset' })),
  ], { icon: 'mod-curves', closed: true });
}
