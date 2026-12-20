// The settings of compositor nodes that are more than a choice, a switch or a number: the picture or texture a node shows, the names a matte is made of, and the files a tree writes.
import { FILE_FORMATS, fileDefaults, fileSettings } from '../core/comp/files.js';
import { headOf, imageLayers, imageMattes, nodeHead } from '../core/comp/imagelayers.js';
import { otherScene } from '../core/comp/renderlayers.js';
import { isTauri } from '../platform/native.js';
import { h } from './dom.js';
import { chooseOutputFolder } from './fileoutput.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { nodeChoiceName, nodeSettingName } from './nodefields.js';
import { numField, select, textField, toggle } from './widgets.js';

const line = (...kids) => h('div', { className: 'node-row' }, ...kids);
const named = (label, ...controls) => line(h('span', { className: 'sock-name with-field', title: label }, label), ...controls);
const head = (label, ...tools) => h('div', { className: 'node-row node-part' }, h('span', { className: 'sock-name' }, label), ...tools);
const choice = (value) => nodeChoiceName(value, true);
const setting = (key) => nodeSettingName(key, true);

/** What a file is written as: the node's own settings, or those of one of its inputs. */
function formatRows(v, id, set, { whole }) {
  const s = fileSettings(v);
  const f = FILE_FORMATS[s.format];
  const pick = (key, options) => named(setting(key), select({ value: s[key], options, nameOf: choice, testid: `${id}-${key}`, onChange: (x) => set(key, x) }));
  return [
    ...(whole ? [] : [pick('format', Object.keys(FILE_FORMATS).filter((k) => !FILE_FORMATS[k].layers))]),
    ...(f.modes.length > 1 ? [pick('color_mode', f.modes)] : []),
    ...(f.depths.length > 1 ? [named(setting('color_depth'), select({ value: s.color_depth, options: f.depths.map((d) => [d, f.packed ? (d === '16' ? t('Half', '하프 (16비트)') : t('Full', '풀 (32비트)')) : t(`${d} bit`, `${d}비트`)]), testid: `${id}-color_depth`, onChange: (x) => set('color_depth', x) }))] : []),
    ...(f.lossy ? [named(setting('quality'), numField({ value: s.quality, int: true, step: 1, min: 0, max: 100, suffix: ' %', testid: `${id}-quality`, onChange: (x, final) => set('quality', x, final) }))] : []),
    ...(f.packed ? [named(setting('exr_codec'), select({ value: s.exr_codec === 'NONE' ? 'NONE' : 'ZIP', options: [['NONE', t('None', '없음')], ['ZIP', 'ZIP']], testid: `${id}-exr_codec`, onChange: (x) => set('exr_codec', x) }))] : []),
    ...(f.linear ? [] : [line(toggle({ value: s.save_as_render, label: setting('save_as_render'), testid: `${id}-save_as_render`, onChange: (x) => set('save_as_render', x) }))]),
  ];
}

function fileRows(app, graph, node, { changed, reshape }) {
  const v = node.values;
  const id = 'node-CMP_FILE_OUTPUT';
  const set = (target) => (key, value, final = true) => { target[key] = value; changed('Node Option', final); if (final && key !== 'quality') reshape(); };
  const layers = Boolean(FILE_FORMATS[v.format]?.layers);
  const out = formatRows(v, id, set(v), { whole: true });
  if (isTauri) out.push(named(t('Folder', '폴더'), textField({ value: v.base_path, placeholder: t('Choose a folder', '폴더를 고르세요'), testid: `${id}-base_path`, onChange: (x) => set(v)('base_path', x.trim()) }),
    h('button', { type: 'button', className: 'btn', title: t('Choose a folder', '폴더 고르기'), dataset: { testid: `${id}-choose` }, onClick: async () => { const folder = await chooseOutputFolder(); if (folder) set(v)('base_path', folder); } }, icon('folder', 13))));
  else out.push(line(h('span', { className: 'sock-name', title: t('A browser downloads the files', '브라우저에서는 파일을 내려받습니다') }, t('Files are downloaded', '파일을 내려받습니다'))));
  if (layers) out.push(named(t('File Name', '파일 이름'), textField({ value: v.layers_path, placeholder: 'Layers', testid: `${id}-layers_path`, onChange: (x) => set(v)('layers_path', x) })));
  const slots = v.slots ??= [];
  const at = Math.max(0, Math.min(v.activeSlot ?? 0, slots.length - 1));
  const tool = (name, label, testid, off, fn) => h('button', { type: 'button', className: 'btn', title: label, disabled: off, dataset: { testid: `${id}-${testid}` }, onClick: () => { fn(); changed('Node Option', true); reshape(); } }, icon(name, 13));
  const free = (base, but = null) => { let name = base; for (let i = 1; slots.some((s) => s !== but && s.name === name); i++) name = `${base}_${String(i).padStart(3, '0')}`; return name; };
  const move = (d) => () => { [slots[at], slots[at + d]] = [slots[at + d], slots[at]]; v.activeSlot = at + d; };
  out.push(head(layers ? t('Layers', '레이어') : t('Inputs', '입력'),
    tool('add', t('Add an input', '입력 추가'), 'slot-add', false, () => { slots.push({ name: free('Image') }); v.activeSlot = slots.length - 1; }),
    tool('delete', t('Remove this input', '이 입력 제거'), 'slot-remove', !slots.length, () => { const [gone] = slots.splice(at, 1); graph.links = graph.links.filter((l) => l.to !== node.id || l.in !== gone.name); v.activeSlot = Math.max(0, at - 1); }),
    tool('up', t('Move up', '위로'), 'slot-up', at < 1, move(-1)), tool('down', t('Move down', '아래로'), 'slot-down', at >= slots.length - 1, move(1))));
  const slot = slots[at];
  if (!slot) return out;
  const own = set(slot);
  out.push(named(t('Input', '입력'), select({ value: String(at), options: slots.map((s, i) => [String(i), s.name]), testid: `${id}-slot`, onChange: (x) => { v.activeSlot = Number(x); changed('Node Option', true); reshape(); } })),
    named(t('Name', '이름'), textField({ value: slot.name, testid: `${id}-slot-name`, onChange: (x) => { const name = free(x.trim() || 'Image', slot); for (const l of graph.links) if (l.to === node.id && l.in === slot.name) l.in = name; own('name', name); } })));
  if (layers) return out;
  out.push(named(t('File Name', '파일 이름'), textField({ value: slot.path, placeholder: slot.name, testid: `${id}-slot-path`, onChange: (x) => own('path', x.trim()) })),
    line(toggle({ value: !slot.own_format, label: t('Use Node Format', '노드 형식 사용'), testid: `${id}-slot-own`, onChange: (x) => { if (!x && !slot.format) { const from = fileSettings(v); for (const key of Object.keys(fileDefaults())) slot[key] = from[key]; } own('own_format', !x); } })));
  if (slot.own_format) out.push(...formatRows(slot, `${id}-slot`, own, { whole: false }));
  return out;
}

/** The names a matte is made of, with a list of those in the scene to add from. */
function matteRows(app, node, { changed, reshape }) {
  const v = node.values;
  const id = `node-${node.type}`;
  const put = (x) => { v.matteId = x; changed('Cryptomatte', true); reshape(); };
  const had = new Set(String(v.matteId ?? '').split(',').map((x) => x.trim()));
  const doc = otherScene(app.doc, v.scene) ?? app.doc;
  const objects = doc.objects.filter((o) => !['CAMERA', 'LIGHT', 'EMPTY'].includes(o.type)).map((o) => o.name);
  const mattes = v.from === 'IMAGE' ? imageMattes(headOf(app.doc, app.doc.images.find((x) => x.id === v.image))) : null;
  const all = mattes ? Object.keys((mattes.find((m) => m.name === v.matte) ?? mattes[0])?.manifest ?? {}) : v.source === 'MATERIAL' ? doc.materials.map((m) => m.name) : v.source === 'ASSET' || v.source === 'OBJECT' ? objects : [...objects, ...doc.materials.map((m) => m.name)];
  return [
    line(textField({ value: v.matteId ?? '', placeholder: t('Names, by commas', '이름, 쉼표로'), testid: `${id}-matteId`, onChange: put })),
    line(select({ value: '', options: [['', t('Add a name…', '이름 추가…')], ...[...new Set(all)].filter((x) => !had.has(x)).map((x) => [x, x])], testid: `${id}-add`, onChange: (x) => { if (x) put([...had].filter(Boolean).concat(x).join(', ')); } })),
  ];
}

/** The rows a node of the compositor has besides those its type lists; none for other nodes. */
export function compositorFields(app, graph, node, how) {
  const v = node.values;
  const pick = (key, label, options) => named(label, select({ value: v[key] ?? '', options, testid: `node-${node.type}-${key}`, onChange: (x) => { v[key] = x || (key === 'image' ? null : ''); if (key === 'scene' && 'layer' in v) v.layer = ''; how.changed('Node Option', true); how.reshape(); } }));
  const none = ['', t('(none)', '(없음)')];
  const images = () => pick('image', t('Image', '이미지'), [none, ...app.doc.images.map((x) => [x.id, x.name])]);
  const held = node.type === 'CMP_IMAGE' || node.type === 'CMP_CRYPTOMATTE' ? imageLayers(nodeHead(app.doc, node)) : null;
  const views = () => (held?.views.length > 1 ? [pick('view', t('View', '뷰'), [['ALL', t('All', '모두')], ...held.views.map((x) => [x, x])])] : []);
  const layers = () => pick('layer', t('View Layer', '뷰 레이어'), [['', t('(first drawn)', '(처음 그린 것)')], ...((otherScene(app.doc, v.scene) ?? app.doc).viewLayers ?? []).map((l) => [l.id, l.name])]);
  const scenes = () => [['', t('(this scene)', '(이 장면)')], ...(app.doc.scenes ?? []).filter((s) => s.id !== app.doc.activeScene).map((s) => [s.id, s.name])];
  switch (node.type) {
    case 'CMP_RENDER_LAYERS': return [pick('scene', t('Scene', '장면'), scenes()), layers()];
    case 'CMP_DEFOCUS': return v.use_zbuffer ? [pick('scene', t('Scene', '장면'), scenes())] : [];
    case 'CMP_CRYPTOMATTE': {
      if (v.from !== 'IMAGE') return [pick('scene', t('Scene', '장면'), scenes()), layers(), ...matteRows(app, node, how)];
      const names = imageMattes(headOf(app.doc, app.doc.images.find((x) => x.id === v.image))).map((m) => m.name);
      return [images(), pick('matte', t('Matte', '매트'), names.length ? (names.includes(v.matte) ? [] : [['', names[0]]]).concat(names.filter((x) => names.includes(v.matte) || x !== names[0]).map((x) => [x, x])) : [['', t('(none in the image)', '(이미지에 없음)')]]), ...views(), ...matteRows(app, node, how)];
    }
    case 'CMP_CRYPTOMATTE_LEGACY': return matteRows(app, node, how);
    case 'CMP_FILE_OUTPUT': return fileRows(app, graph, node, how);
    case 'CMP_TEXTURE': return [pick('texture', t('Texture', '텍스처'), [none, ...(app.doc.textures ?? []).map((x) => [x.id, x.name])])];
    case 'CMP_IMAGE': return [
      ...(v.clip ? [] : [images()]), ...(held ? [pick('layer', t('Layer', '레이어'), held.layers.map((x) => [x, x || t('(no name)', '(이름 없음)')])), ...views()] : []),
      pick('clip', t('Film', '영상'), [none, ...(app.doc.clips ?? []).filter((c) => c.kind !== 'SOUND').map((c) => [c.id, c.name])]),
    ];
    default: return [];
  }
}
