// Geometry node trees in the interface: what a modifier with a tree shows in its panel (inputs, outputs, sockets, bakes, warnings, viewers), the lists and
// choices nodes keep (treeFields, for the node editor), and bakes with their progress.
import { bakeables, bakeDefaults, framesOf, isBaked } from '../core/gn/bakes.js';
import { changeItem, changeSocket, entriesOf, INTERFACE_TYPES, interfaceOf, ITEM_DOMAINS, itemOp, listsOf, menuEntries } from '../core/gn/items.js';
import { bakeOf, toolGroups } from '../core/gn/ops.js';
import { isTree, lastRun, stateFrames } from '../core/gn/scene.js';
import { typeOf } from '../core/gn/sockets.js';
import { isFieldType } from '../core/gn/types.js';
import { isTauri } from '../platform/native.js';
import { chooseFolder, chooseTreeFile, loadTreeFile, watchTreeFiles, writeTreeFiles } from '../platform/treefiles.js';
import { progressDialog, showError } from './dialogs.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { button, colorField, noteLine, numField, panel, row, select, textField, toggle, vecField } from './widgets.js';

const DEG = 180 / Math.PI;
export const TREE_TYPES = {
  GEOMETRY: ['Geometry', '지오메트리'], VALUE: ['Float', '실수'], INT: ['Integer', '정수'], BOOLEAN: ['Boolean', '불리언'], VECTOR: ['Vector', '벡터'], COLOR: ['Color', '색'],
  ROTATION: ['Rotation', '회전'], MATRIX: ['Matrix', '행렬'], STRING: ['String', '문자열'], MENU: ['Menu', '메뉴'], OBJECT: ['Object', '오브젝트'], IMAGE: ['Image', '이미지'],
  COLLECTION: ['Collection', '컬렉션'], MATERIAL: ['Material', '재질'], BUNDLE: ['Bundle', '묶음'], CLOSURE: ['Closure', '클로저'],
};
const DOMAIN_NAMES = { POINT: ['Point', '점'], EDGE: ['Edge', '에지'], FACE: ['Face', '면'], CORNER: ['Face Corner', '면 모서리'], CURVE: ['Spline', '스플라인'], INSTANCE: ['Instance', '인스턴스'], LAYER: ['Layer', '레이어'] };
const typeName = (type) => t(...(TREE_TYPES[typeOf(type)] ?? [type, type]));
const domainOptions = () => ITEM_DOMAINS.map((d) => [d, t(...DOMAIN_NAMES[d])]);
const small = (name, title, onClick, testid, disabled = false) => h('button', { type: 'button', className: 'icon-btn', title, disabled, dataset: { testid }, onClick }, icon(name, 12));
const WHITE_FOR = { COLOR: [0, 0, 0, 1] };

const thingsOf = (doc, type) => ({ OBJECT: doc.objects, COLLECTION: doc.collections, MATERIAL: doc.materials, IMAGE: doc.images }[type] ?? []).map((x) => [x.id, x.name]);
const thingSelect = (doc, type, value, onChange, testid) => select({ value: value ?? '', options: [['', t('(none)', '(없음)')], ...thingsOf(doc, type)], testid, onChange: (v) => onChange(v || null, true) });
const couldNotOpen = (e) => showError(t('Could not open the file', '파일을 열 수 없습니다'), e?.message ?? e);
const pathField = (app, value, onChange, testid) => h('div', { className: 'btn-row' }, textField({ value, testid, onChange }), small('open', t('Choose a file', '파일 고르기'), () => chooseTreeFile(app.doc).then((p) => p && onChange(p, true)).catch(couldNotOpen), `${testid}-open`));

/** A control for a value of a socket's type. `s`: { type, min, max, subtype }; `entries`: what a menu offers. null where a type has no value to set. */
export function valueField(app, s, value, onChange, testid, entries = []) {
  const type = typeOf(s.type);
  const [min, max] = [s.min ?? -Infinity, s.max ?? Infinity];
  const turned = s.subtype === 'ANGLE' || s.subtype === 'EULER';
  switch (type) {
    case 'VALUE': {
      const v = Number(value ?? 0);
      if (turned) return numField({ value: v * DEG, step: 1, suffix: '°', min: min * DEG, max: max * DEG, testid, onChange: (x, f) => onChange(x / DEG, f) });
      return numField({ value: v, step: s.subtype === 'PERCENTAGE' ? 1 : s.subtype === 'FACTOR' || max - min <= 2 ? 0.01 : 0.1, suffix: s.subtype === 'PERCENTAGE' ? '%' : '', min, max, testid, onChange });
    }
    case 'INT': return numField({ value: Number(value ?? 0), int: true, step: 1, min, max, testid, onChange });
    case 'BOOLEAN': return toggle({ value: Boolean(value), testid, onChange });
    case 'VECTOR': case 'ROTATION': {
      const v = Array.isArray(value) ? [0, 1, 2].map((k) => value[k] ?? 0) : [0, 0, 0].fill(Number(value ?? 0));
      if (turned || type === 'ROTATION') return vecField({ value: v.map((x) => x * DEG), step: 1, testid, onChange: (x, f) => onChange(x.map((a) => a / DEG), f) });
      return vecField({ value: v, min: s.min, max: s.max, testid, onChange: (x, f) => onChange([...x], f) });
    }
    case 'COLOR': {
      const v = Array.isArray(value) ? [...value] : [0, 0, 0, 1];
      return h('div', { className: 'btn-row' }, colorField({ value: v, testid, onChange: (c, f) => { [v[0], v[1], v[2]] = c; onChange([c[0], c[1], c[2], v[3] ?? 1], f); } }), numField({ value: v[3] ?? 1, step: 0.05, min: 0, max: 1, testid: `${testid}-alpha`, onChange: (a, f) => { v[3] = a; onChange([v[0], v[1], v[2], a], f); } }));
    }
    case 'STRING': return s.subtype === 'FILE_PATH' ? pathField(app, value ?? '', onChange, testid) : textField({ value: value ?? '', testid, onChange });
    case 'MENU': return select({ value: value || (entries[0] ?? ''), options: (!value || entries.includes(value) ? entries : [value, ...entries]).map((x) => [x, x]), testid, onChange });
    case 'OBJECT': case 'COLLECTION': case 'MATERIAL': case 'IMAGE': return thingSelect(app.doc, type, value, onChange, testid);
    default: return null;
  }
}

// What trees warn about, in Korean; $1… are the parts that change.
const WARNINGS_KO = [
  [/^The bake cannot be read: (.*)$/, '베이크를 읽을 수 없습니다: $1'], [/^These curves have no surface to follow$/, '따라갈 표면이 없는 커브입니다'], [/^The surface has no UV map "(.*)"$/, '표면에 UV 맵 "$1"이(가) 없습니다'],
  [/^The surface needs a "rest_position" attribute$/, '표면에 "rest_position" 속성이 있어야 합니다'], [/^The curves are not attached.*$/, '커브가 표면에 붙어 있지 않습니다: "surface_uv_coordinate"가 없습니다'], [/^(\d+) curves are attached to no place of the surface$/, '커브 $1개가 표면의 어디에도 붙어 있지 않습니다'],
  [/^Primary and secondary axis have to be different$/, '주축과 보조축은 서로 달라야 합니다'], [/^Names that begin with ".a" are kept.*$/, '".a"로 시작하는 이름은 트리가 스스로 쓰는 값의 자리입니다'], [/^Failed to write to attribute "(.*)" with domain "(.*)" and type "(.*)"$/, '속성 "$1"에 쓰지 못했습니다(도메인 $2, 종류 $3)'],
  [/^Cannot remove built-in attributes: "(.*)"$/, '기본 속성은 지울 수 없습니다: "$1"'], [/^Attribute does not exist: "(.*)"$/, '없는 속성입니다: "$1"'], [/^(.*) has to be at least (.*)$/, '$1은(는) $2 이상이어야 합니다'],
  [/^Geometry cannot be retrieved from the modifier object$/, '모디파이어가 달린 오브젝트 자신의 지오메트리는 가져올 수 없습니다'], [/^Value not found in bundle: "(.*)"$/, '묶음에 없는 값입니다: "$1"'], [/^Cannot open the file: (.*)$/, '파일을 열 수 없습니다: $1'],
  [/^Node must be run as tool$/, '도구로 실행할 때만 쓰는 노드입니다'], [/^Resolution must be greater than 1$/, '해상도는 1보다 커야 합니다'], [/^Bounding box volume must be greater than 0$/, '경계 상자의 부피는 0보다 커야 합니다'], [/^The grid "(.*)" is of another type$/, '격자 "$1"의 종류가 다릅니다'],
  [/^The grid needs a name$/, '격자에 이름이 있어야 합니다'], [/^A closure runs itself without end$/, '클로저가 자신을 끝없이 부릅니다'], [/^The voxel size is too small.*$/, '복셀이 너무 작아 수가 너무 많아집니다'], [/^The grid has too many cells for this node$/, '이 노드가 다루기에는 격자의 칸이 너무 많습니다'],
  [/^The file is empty$/, '빈 파일입니다'], [/^This is not a PLY file$/, 'PLY 파일이 아닙니다'], [/^Delimiter must be a single character$/, '구분자는 한 글자여야 합니다'],
];
function warningText(text) { const own = WARNINGS_KO.find(([re]) => re.test(text)); return t(text, own ? text.replace(own[0], own[1]) : text); }

// ─────────────── the panel of a modifier
export function treePanel(app, obj, mod, index) {
  const { graph } = mod;
  const id = (x) => `gn-${index}-${x}`;
  const out = [button(t('Open in Node Editor', '노드 에디터에서 열기'), () => app.setWorkspace('geonodes'), { icon: 'ed-node', className: 'block', testid: id('open') })];
  if (!graph) return out;
  const face = interfaceOf(graph);
  for (const s of face.inputs) if (!s.hidden) out.push(inputRow(app, graph, mod, s, id));
  const outputs = face.outputs.filter((s) => isFieldType(typeOf(s.type)));
  if (outputs.length) out.push(panel(id('outputs'), t('Output Attributes', '출력 속성'), outputs.map((s) => row(s.name, textField({
    value: mod.outputs?.[s.name] ?? '', placeholder: t('Attribute name', '속성 이름'), testid: id(`out-${s.name}`),
    onChange: (v) => { if (v) (mod.outputs ??= {})[s.name] = v; else if (mod.outputs) delete mod.outputs[s.name]; app.changed(s.name, true); },
  })))));
  if (isTree(mod)) out.push(...bakeRows(app, mod, index, id), ...viewerRows(app, mod, id));
  out.push(panel(id('sockets'), t('Tree Sockets', '트리 소켓'), ['inputs', 'outputs'].flatMap((side) => socketRows(app, graph, mod, side, id)), { closed: true }));
  const said = new Map((lastRun(mod)?.warnings ?? []).map((w) => [`${w.type}${w.message}`, w]));
  for (const w of said.values()) out.push(h('div', { className: 'note-line', dataset: { testid: id('warning') } }, icon('ed-info', 12), ` ${warningText(w.message)}`));
  return out.filter(Boolean);
}

function inputRow(app, graph, mod, s, id) {
  const type = typeOf(s.type);
  if (type === 'GEOMETRY') return null;
  const held = mod.inputs?.[s.name];
  const named = held && typeof held === 'object' && !Array.isArray(held) && 'attribute' in held;
  const control = named
    ? textField({ value: held.attribute, placeholder: t('Attribute', '속성'), testid: id(`in-${s.name}`), onChange: (v) => { held.attribute = v; app.changed(s.name, true); } })
    : valueField(app, s, held ?? s.def ?? WHITE_FOR[type], (v, final) => { (mod.inputs ??= {})[s.name] = v; app.changed(s.name, final); }, id(`in-${s.name}`), type === 'MENU' ? menuEntries(graph, s.name) : []);
  if (!control) return null;
  const swap = isFieldType(type) && type !== 'MATRIX'
    ? small(named ? 'reset' : 'data', named ? t('Use a value', '값으로 쓰기') : t('Use an attribute', '속성으로 쓰기'), () => app.op('object.geometry_nodes_input_attribute_toggle', { input_name: s.name, modifier_name: mod.name }), id(`attr-${s.name}`)) : null;
  const line = row(s.name, control, swap);
  if (s.description) line.title = s.description;
  return line;
}

const SUBTYPES = () => ({
  VALUE: [['FACTOR', t('Factor', '계수')], ['PERCENTAGE', t('Percentage', '백분율')], ['ANGLE', t('Angle', '각도')]],
  VECTOR: [['EULER', t('Angles', '각도')]], STRING: [['FILE_PATH', t('File Path', '파일 경로')]],
});
function socketRows(app, graph, mod, side, id) {
  const list = interfaceOf(graph)[side];
  const into = side === 'inputs';
  const at = { in_out: into ? 'INPUT' : 'OUTPUT', modifier_name: mod.name };
  const change = (i, what, final = true) => { if (changeSocket(graph, side, i, what, [mod])) app.changed(t('Tree Socket', '트리 소켓'), final); };
  return [
    noteLine(into ? t('Inputs', '입력') : t('Outputs', '출력')),
    ...list.map((s, i) => {
      const type = typeOf(s.type);
      const key = id(`${side}-${i}`);
      const bound = (name, label, def) => row(label, numField({ value: s[name] ?? def, int: type === 'INT', step: type === 'INT' ? 1 : 0.1, testid: `${key}-${name}`, onChange: (v, f) => change(i, { [name]: v }, f) }));
      const kinds = SUBTYPES()[type];
      return panel(key, `${s.name} · ${typeName(type)}`, [
        row(t('Name', '이름'), textField({ value: s.name, testid: `${key}-name`, onChange: (v) => v && change(i, { name: v }) })),
        row(t('Type', '종류'), select({ value: INTERFACE_TYPES.find((x) => typeOf(x) === type), options: INTERFACE_TYPES.map((x) => [x, typeName(x)]), testid: `${key}-type`, onChange: (v) => change(i, { type: v }) })),
        into && kinds ? row(t('Subtype', '하위 종류'), select({ value: s.subtype ?? '', options: [['', t('Plain', '일반')], ...kinds], testid: `${key}-subtype`, onChange: (v) => change(i, { subtype: v || null }) })) : null,
        into && type !== 'GEOMETRY' && type !== 'MATRIX' ? row(t('Default', '기본값'), valueField(app, s, s.def ?? WHITE_FOR[type], (v, f) => change(i, { def: v }, f), `${key}-def`, type === 'MENU' ? menuEntries(graph, s.name) : [])) : null,
        into && (type === 'VALUE' || type === 'INT') ? bound('min', t('Minimum', '최소'), -10000) : null,
        into && (type === 'VALUE' || type === 'INT') ? bound('max', t('Maximum', '최대'), 10000) : null,
        into ? row(t('Description', '설명'), textField({ value: s.description ?? '', testid: `${key}-description`, onChange: (v) => change(i, { description: v || null }) })) : null,
        !into && isFieldType(type) ? row(t('Domain', '도메인'), select({ value: s.domain ?? 'POINT', options: domainOptions(), testid: `${key}-domain`, onChange: (v) => change(i, { domain: v }) })) : null,
      ].filter(Boolean), {
        closed: true,
        actions: [
          small('up', t('Move up', '위로'), () => app.op('node.interface_item_move', { ...at, item: i, to: i - 1 }), `${key}-up`, i === 0),
          small('down', t('Move down', '아래로'), () => app.op('node.interface_item_move', { ...at, item: i, to: i + 1 }), `${key}-down`, i === list.length - 1),
          small('close', t('Remove', '제거'), () => app.op('node.interface_item_remove', { ...at, item: i }), `${key}-remove`),
        ],
      });
    }),
    button(into ? t('Add Input', '입력 추가') : t('Add Output', '출력 추가'), () => app.op('node.interface_item_new', { ...at, socket_type: 'FLOAT' }), { icon: 'add', className: 'block', testid: id(`${side}-add`) }),
  ];
}

function bakeRows(app, mod, index, id) {
  const list = bakeables(mod.graph);
  if (!list.length) return [];
  const out = [];
  const frames = stateFrames(mod);
  if (list.some((b) => b.kind === 'SIMULATION')) {
    out.push(
      button(t('Calculate to Frame', '현재 프레임까지 계산'), () => app.op('object.simulation_nodes_cache_calculate_to_frame'), { icon: 'physics', className: 'block', testid: id('sim-calculate') }),
      button(t('Delete Cache', '캐시 지우기'), () => app.op('object.simulation_nodes_cache_delete'), { icon: 'delete', className: 'block', testid: id('sim-delete') }));
    if (frames) out.push(noteLine(t(`Calculated: frames ${frames[0]}–${frames[1]}`, `계산됨: 프레임 ${frames[0]}–${frames[1]}`)));
  }
  list.forEach(({ path, node, kind }, k) => {
    const bake = mod.bakes?.[path] ?? bakeDefaults();
    const held = isBaked(bake);
    const disk = held && Array.isArray(bake.frames);
    const all = held ? framesOf(bake) : [];
    const key = id(`bake-${k}`);
    const at = { index, path };
    const ranged = bake.mode !== 'STILL';
    const set = (name, v, final = true) => { bakeOf(mod, path)[name] = v; app.changed(t('Bake Settings', '베이크 설정'), final); };
    const run = () => {
      if (bake.target === 'DISK' && !bake.directory) showError(t('Bake', '베이크'), t('Choose a folder for the files first.', '먼저 파일을 둘 폴더를 고르세요.'));
      else app.op('object.geometry_node_bake_single', at);
    };
    out.push(panel(key, `${t('Bake', '베이크')}: ${node.label || (kind === 'SIMULATION' ? t('Simulation', '시뮬레이션') : t('Bake Node', '베이크 노드'))}`, [
      row(t('Mode', '방식'), select({ value: bake.mode, options: [['ANIMATION', t('Animation', '애니메이션')], ['STILL', t('Still', '한 프레임')]], testid: `${key}-mode`, onChange: (v) => set('mode', v) })),
      isTauri ? row(t('Keep In', '보관 위치'), select({ value: bake.target, options: [['PACKED', t('Project File', '프로젝트 파일')], ['DISK', t('Files on Disk', '디스크의 파일')]], testid: `${key}-target`, onChange: (v) => set('target', v) })) : null,
      isTauri ? row(t('Folder', '폴더'), textField({ value: bake.directory, placeholder: '//bake', testid: `${key}-directory`, onChange: (v) => set('directory', v) }), small('folder', t('Choose a folder', '폴더 고르기'), () => chooseFolder().then((p) => p && set('directory', p)), `${key}-choose`)) : null,
      ranged ? row(t('Custom Range', '범위 지정'), toggle({ value: bake.custom, testid: `${key}-custom`, onChange: (v) => set('custom', v) })) : null,
      ranged && bake.custom ? row(t('Start', '시작'), numField({ value: bake.start, int: true, step: 1, testid: `${key}-start`, onChange: (v, f) => set('start', v, f) })) : null,
      ranged && bake.custom ? row(t('End', '끝'), numField({ value: bake.end, int: true, step: 1, min: bake.start, testid: `${key}-end`, onChange: (v, f) => set('end', v, f) })) : null,
      h('div', { className: 'btn-row' },
        button(held ? t('Bake Again', '다시 베이크') : t('Bake', '베이크'), run, { icon: 'render', testid: `${key}-run` }),
        button(t('Delete Bake', '베이크 지우기'), () => app.op('object.geometry_node_bake_delete_single', at), { icon: 'delete', testid: `${key}-delete`, disabled: !held })),
      held && isTauri ? button(disk ? t('Pack into Project', '프로젝트에 포함') : t('Unpack to Files', '파일로 꺼내기'), () => app.op(disk ? 'object.geometry_node_bake_pack_single' : 'object.geometry_node_bake_unpack_single', at), { icon: disk ? 'lock' : 'unlock', className: 'block', testid: `${key}-pack`, disabled: !disk && !bake.directory }) : null,
      noteLine(held ? t(`Baked: ${all.length} frame(s), ${all[0]}–${all.at(-1)}, ${disk ? 'in files' : 'in the project'}`, `베이크됨: ${all.length}프레임, ${all[0]}–${all.at(-1)}, ${disk ? '파일' : '프로젝트'}에 보관`) : t('Not baked', '베이크 안 됨')),
    ].filter(Boolean), { icon: 'render' }));
  });
  return out;
}

const viewersIn = (graph) => (graph?.nodes ?? []).flatMap((n) => (n.type === 'VIEWER' ? [n] : n.type === 'GROUP' ? viewersIn(n.group?.graph) : []));
/** Shows what a viewer takes in instead of the object, or the object again. One viewer of a tree at a time. */
export function showViewer(app, graph, node, on) {
  for (const n of viewersIn(graph)) if (n.values?.active) delete n.values.active;
  if (on) (node.values ??= {}).active = true;
  app.changed(t('Viewer', '뷰어'), true);
}
const viewerRows = (app, mod, id) => viewersIn(mod.graph).map((n, i) => row(n.label || `${t('Viewer', '뷰어')} ${i + 1}`, toggle({ value: Boolean(n.values?.active), label: t('Show in Viewport', '뷰포트에 표시'), testid: id(`viewer-${i}`), onChange: (v) => showViewer(app, mod.graph, n, v) })));

// ─────────────── inside a node's box
const FILES = { IMPORT_CSV: ['csv'], IMPORT_OBJ: ['obj'], IMPORT_PLY: ['ply'], IMPORT_STL: ['stl'], IMPORT_VDB: ['vdb'], IMPORT_TEXT: ['txt'] };
/**
 * The controls only geometry nodes have: choices of things (object, collection, material, image, font), sets, and the lists of entries. `graph`: the tree the
 * node is in. `changed(label, final)` after a value; `reshape()` when sockets come or go.
 */
export function treeFields(app, node, spec, { graph, changed, reshape }) {
  const out = [];
  const line = (...kids) => out.push(h('div', { className: 'node-row' }, ...kids));
  const id = (x) => `node-${node.type}-${x}`;
  const v = (node.values ??= {});
  for (const [key, field] of Object.entries(spec.fields ?? {})) {
    if (spec.shows && !spec.shows(node, key)) continue;
    const value = v[key] ?? spec.props?.[key];
    const set = (x) => { v[key] = x; changed('Node Option', true); };
    if (field.kind === 'set') line(...field.items.map((x) => toggle({ value: (value ?? []).includes(x), label: x[0] + x.slice(1).toLowerCase(), testid: id(`${key}-${x}`), onChange: (on) => { set(field.items.filter((y) => (y === x ? on : (v[key] ?? value ?? []).includes(y)))); reshape(); } })));
    else if (['object', 'collection', 'material', 'image'].includes(field.kind)) line(thingSelect(app.doc, field.kind.toUpperCase(), value, set, id(key)));
    else if (field.kind === 'color') line(valueField(app, { type: 'COLOR' }, value, (x, final) => { v[key] = x; changed('Node Value', final); }, id(key)));
    else if (field.kind === 'font') line(textField({ value: value ?? '', placeholder: t('Font', '글꼴'), testid: id(key), onChange: set }));
  }
  const { keeper, lists } = listsOf(graph, node);
  for (const list of lists) {
    const entries = entriesOf(keeper, list);
    const key = (i, x) => id(`${list.key}-${i}-${x}`);
    const change = (i, what) => { if (changeItem(graph, keeper, list.key, i, what)) { changed(list.en, true); reshape(); } };
    const op = (verb, more = {}) => { app.op(`node.${itemOp(keeper.type, list)}_${verb}`, { node: keeper.id, ...more }); reshape(); };
    line(h('span', { className: 'sock-name' }, t(list.en, list.ko)));
    entries.forEach((x, i) => line(
      list.counted ? h('span', { className: 'sock-name' }, String(i)) : textField({ value: x.name, testid: key(i, 'name'), onChange: (name) => name && change(i, { name }) }),
      list.types ? select({ value: list.types.find((y) => typeOf(y) === typeOf(x.type)), options: list.types.map((y) => [y, typeName(y)]), testid: key(i, 'type'), onChange: (type) => change(i, { type }) }) : null,
      list.described ? textField({ value: x.description ?? '', placeholder: t('Description', '설명'), testid: key(i, 'description'), onChange: (description) => change(i, { description }) }) : null,
      list.domain && typeOf(x.type) !== 'GEOMETRY' ? select({ value: x.domain ?? 'POINT', options: domainOptions(), testid: key(i, 'domain'), onChange: (domain) => change(i, { domain }) }) : null,
      list.counted ? null : small('up', t('Move up', '위로'), () => op('move', { item: i, to: i - 1 }), key(i, 'up'), i === 0),
      list.counted ? null : small('down', t('Move down', '아래로'), () => op('move', { item: i, to: i + 1 }), key(i, 'down'), i === entries.length - 1),
      small('close', t('Remove', '제거'), () => op('remove', { item: i }), key(i, 'remove'), Boolean(list.counted) && entries.length < 2)));
    line(h('button', { type: 'button', className: 'btn node-wide', dataset: { testid: id(`${list.key}-add`) }, onClick: () => op('add') }, icon('add', 12), h('span', null, t('Add Item', '항목 추가'))));
  }
  if (/Gizmo(Linear|Dial|Transform)/.test(String(spec.bl))) line(toggle({ value: Boolean(v.pinned), label: t('Pin in 3D View', '3D 뷰에 고정'), testid: id('pinned'), onChange: (on) => { if (on) v.pinned = true; else delete v.pinned; changed('Node Option', true); } }));
  if (node.type === 'VIEWER') line(toggle({ value: Boolean(v.active), label: t('Show in Viewport', '뷰포트에 표시'), testid: id('active'), onChange: (on) => showViewer(app, graph, node, on) }));
  if (FILES[node.type] && !graph.links.some((l) => l.to === node.id && l.in === 'Path' && !l.muted)) {
    const choose = () => chooseTreeFile(app.doc, FILES[node.type]).then((p) => { if (p) { v.Path = p; changed('Node Value', true); reshape(); } }).catch(couldNotOpen);
    line(h('button', { type: 'button', className: 'btn node-wide', dataset: { testid: id('open') }, onClick: choose }, icon('open', 12), h('span', null, t('Choose a file…', '파일 고르기…'))));
  }
  return out;
}
/** A control for an unwired input of a kind shader trees do not have: whole numbers, switches, rotations, menus and things. null for the rest. */
export function treeSocketField(app, node, socket, changed) {
  if (!['INT', 'BOOLEAN', 'ROTATION', 'MENU', 'OBJECT', 'COLLECTION', 'MATERIAL', 'IMAGE'].includes(typeOf(socket.type))) return null;
  const field = valueField(app, socket, node.values?.[socket.name] ?? socket.def, (x, final) => { (node.values ??= {})[socket.name] = x; changed('Node Value', final); }, `node-${node.type}-${socket.name}`, socket.items ?? []);
  const about = node.values?.enum_items?.filter((x) => x.description).map((x) => `${x.name}: ${x.description}`);
  if (about?.length && typeOf(socket.type) === 'MENU') field.title = about.join('\n');
  return field;
}

/** Menu entries for the node groups that are tools and fit what is active. */
export const toolMenu = (app) => toolGroups(app.doc).map((g) => ({ label: g.name, icon: 'tool', testid: `node-tool-${g.name}`, onClick: () => app.op('geometry.execute_node_group', { name: g.id }) }));

// ─────────────── the program's side of the operators
export function registerTreeUI(app) {
  const { ctx } = app;
  watchTreeFiles(() => app.projectPath ?? null, () => { app.cachesIn?.(); app.invalidate(); });
  const failed = (error) => showError(t('Geometry Nodes', '지오메트리 노드'), error?.message ?? error);
  /** Goes through a generator a little at a time, how far it is in a window that can stop it. */
  ctx.work = (title, generator, after) => {
    let stopped = false;
    const dialog = progressDialog(t(...title), () => { stopped = true; });
    const end = () => { dialog.close(); app.commit(t(...title)); };
    const step = () => {
      try {
        if (stopped) { generator.return(); end(); return; }
        const until = performance.now() + 40;
        let r;
        do r = generator.next(); while (!r.done && performance.now() < until);
        if (r.done) { end(); after?.(r.value ?? []); return; }
        dialog.set(r.value, `${Math.round(r.value * 100)}%`);
        setTimeout(step);
      } catch (error) { end(); failed(error); }
    };
    setTimeout(step);
  };
  // The view tools and the viewport nodes ask about: the one the pointer was in last.
  const near = { view: null, mouse: [0, 0] };
  const views = () => app.editorsOf('view3d').filter((v) => v?.api?.camera);
  const own = (v) => v.api.renderer.domElement;
  app.watchView = (win) => win.addEventListener('pointermove', (e) => {
    // Moves in another window are passed on to this one, and are about the window itself (areaui.js).
    if (!e.target?.nodeType) return;
    const view = views().find((v) => own(v).parentElement?.contains(e.target));
    if (!view) return;
    const r = own(view).getBoundingClientRect();
    near.view = view; near.mouse = [e.clientX - r.left, r.bottom - e.clientY];
  }, { capture: true, passive: true });
  app.watchView(window);
  const viewNow = () => { const all = views(); return all.includes(near.view) ? near.view : all[0] ?? null; };
  ctx.viewport = () => { const c = viewNow()?.api.camera(); return c ? { projection: c.projectionMatrix.toArray(), view: c.matrixWorldInverse.toArray(), ortho: Boolean(c.isOrthographicCamera) } : null; };
  Object.defineProperty(ctx, 'pointer', { configurable: true, get() { const v = viewNow(); if (!v) return null; const r = own(v).getBoundingClientRect(); return { mouse: near.mouse, region: [r.width, r.height] }; } });
  if (!isTauri) return;
  ctx.writeFiles = (files) => {
    const dialog = progressDialog(t('Saving the bake', '베이크 저장 중'));
    writeTreeFiles(files, (n) => dialog.set(n / files.length, files[n - 1][0].split(/[\\/]/).pop())).catch(failed).finally(() => dialog.close());
  };
  ctx.readFiles = (paths, then) => { Promise.all(paths.map(loadTreeFile)).then(() => { then(); app.commit(t('Pack Bake', '베이크 포함')); }).catch(failed); };
  ctx.removeFiles = (files) => app.log(t(`The bake is gone from the project. Its ${files.length} file(s) stay on disk and can be deleted: ${files[0]}`, `베이크를 프로젝트에서 지웠습니다. 파일 ${files.length}개는 디스크에 남아 있으며 지워도 됩니다: ${files[0]}`), 'report');
}
