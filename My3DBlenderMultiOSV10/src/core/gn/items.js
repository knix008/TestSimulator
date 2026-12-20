// The lists a node keeps of its own sockets (states of a zone, captured values, entries of a menu…), what goes in and out of a tree, and pairs of
// nodes that make a zone. Wires follow when a socket gets another name or goes.
import { freeName } from '../opprops.js';
import { createNode } from '../nodes.js';
import { syncZones } from './index.js';
import { typeOf } from './sockets.js';

const FIELDS = ['FLOAT', 'INT', 'BOOLEAN', 'VECTOR', 'RGBA', 'ROTATION', 'MATRIX'];
const VALUES = [...FIELDS, 'STRING']; const THINGS = ['MENU', 'OBJECT', 'IMAGE', 'COLLECTION', 'MATERIAL'];
const GEO = [{ name: 'Geometry', type: 'GEOMETRY' }];
const DOMAINS = ['POINT', 'EDGE', 'FACE', 'CORNER', 'CURVE', 'INSTANCE', 'LAYER'];
/** node type → its lists: { key, en, ko, types (null: entries have only a name), domain (entries say where they are kept), def }. A start's lists are those of its end. */
export const ITEM_LISTS = {
  REPEAT_OUTPUT: [{ key: 'repeat_items', en: 'Repeat Items', ko: '반복 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: GEO }],
  SIM_OUTPUT: [{ key: 'state_items', en: 'Simulation State', ko: '시뮬레이션 상태', types: ['GEOMETRY', ...VALUES, 'BUNDLE'], domain: true, def: GEO }],
  FOREACH_GEOMETRY_ELEMENT_OUTPUT: [
    { key: 'input_items', en: 'Input Items', ko: '입력 항목', types: [...VALUES, 'MENU'], def: [] },
    { key: 'main_items', en: 'Main Items', ko: '원본에 남길 항목', types: FIELDS, def: [] },
    { key: 'generation_items', en: 'Generated Items', ko: '생성 항목', types: ['GEOMETRY', ...FIELDS], domain: true, def: GEO },
  ],
  CLOSURE_OUTPUT: [{ key: 'input_items', en: 'Input Items', ko: '입력 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: [] }, { key: 'output_items', en: 'Output Items', ko: '출력 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: [] }],
  EVALUATE_CLOSURE: [{ key: 'input_items', en: 'Input Items', ko: '입력 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: [] }, { key: 'output_items', en: 'Output Items', ko: '출력 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: [] }],
  COMBINE_BUNDLE: [{ key: 'bundle_items', en: 'Bundle Items', ko: '묶음 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: [] }],
  SEPARATE_BUNDLE: [{ key: 'bundle_items', en: 'Bundle Items', ko: '묶음 항목', types: ['GEOMETRY', ...VALUES, ...THINGS, 'BUNDLE', 'CLOSURE'], def: [] }],
  CAPTURE_ATTRIBUTE: [{ key: 'capture_items', en: 'Captured Items', ko: '담을 항목', types: FIELDS, def: [] }],
  BAKE: [{ key: 'bake_items', en: 'Bake Items', ko: '베이크 항목', types: ['GEOMETRY', ...VALUES, 'BUNDLE'], domain: true, def: GEO }],
  FORMAT_STRING: [{ key: 'format_items', en: 'Values', ko: '값', types: ['INT', 'FLOAT', 'STRING'], def: [] }],
  MENU_SWITCH: [{ key: 'enum_items', en: 'Menu Items', ko: '메뉴 항목', types: null, described: true, def: [{ name: 'A' }, { name: 'B' }] }],
  INDEX_SWITCH: [{ key: 'index_switch_items', en: 'Items', ko: '항목', types: null, counted: true, def: [0, 1] }],
};
export { DOMAINS as ITEM_DOMAINS };
/** The node that keeps the lists: a zone's start asks its end. */
export const keeperOf = (graph, node) => (node.values?.paired_output && graph.nodes.find((x) => x.id === node.values.paired_output)) || node;
export const listsOf = (graph, node) => { const keeper = keeperOf(graph, node); return { keeper, lists: ITEM_LISTS[keeper.type] ?? [] }; };
export const entriesOf = (node, list) => node.values?.[list.key] ?? list.def;

/** The sockets an entry has, as [node, side, name]: wires to them are its wires. */
function wiresOf(graph, keeper, name) {
  const ends = new Set([keeper.id, ...graph.nodes.filter((n) => n.values?.paired_output === keeper.id).map((n) => n.id)]);
  return graph.links.filter((l) => (ends.has(l.from) && l.out === name) || (ends.has(l.to) && l.in === name)).map((l) => ({ l, ends }));
}
function rewire(graph, keeper, from, to) {
  if (from === to) return;
  for (const { l, ends } of wiresOf(graph, keeper, from)) { if (ends.has(l.from) && l.out === from) l.out = to; if (ends.has(l.to) && l.in === from) l.in = to; }
  for (const n of [keeper, ...graph.nodes.filter((x) => x.values?.paired_output === keeper.id)]) if (n.values?.[from] !== undefined) { n.values[to] = n.values[from]; delete n.values[from]; }
}
function cut(graph, keeper, name) { const gone = new Set(wiresOf(graph, keeper, name).map((x) => x.l)); graph.links = graph.links.filter((l) => !gone.has(l)); for (const n of [keeper, ...graph.nodes.filter((x) => x.values?.paired_output === keeper.id)]) if (n.values) delete n.values[name]; }
const owned = (keeper, list) => { keeper.values ??= {}; return (keeper.values[list.key] = structuredClone(entriesOf(keeper, list))); };

export function addItem(graph, node, key, { name = '', type = null, at = -1 } = {}) {
  const { keeper, lists } = listsOf(graph, node); const list = lists.find((l) => l.key === key) ?? lists[0]; if (!list) return null;
  const all = owned(keeper, list);
  if (list.counted) { all.push(all.length); return all.length - 1; }
  const kind = list.types && (list.types.includes(type) ? type : list.types.includes('FLOAT') ? 'FLOAT' : list.types[0]); const stem = name || (kind ? { FLOAT: 'Value', RGBA: 'Color', INT: 'Integer' }[kind] ?? kind[0] + kind.slice(1).toLowerCase() : 'Item');
  const taken = lists.filter((l) => !l.counted).flatMap((l) => entriesOf(keeper, l).map((x) => x.name)); const item = { name: freeName([...taken, 'Iteration', 'Iterations', 'Skip', 'Delta Time', 'Selection', 'Index', 'Element', 'Menu', 'Closure', 'Bundle', 'Format'], stem), ...(kind ? { type: kind } : {}), ...(list.domain && kind !== 'GEOMETRY' ? { domain: 'POINT' } : {}) };
  const place = at >= 0 && at < all.length ? at + 1 : all.length; all.splice(place, 0, item); syncZones(graph); return place;
}
export function removeItem(graph, node, key, index) {
  const { keeper, lists } = listsOf(graph, node); const list = lists.find((l) => l.key === key) ?? lists[0]; const all = list && entriesOf(keeper, list); if (!all?.[index] && !(list?.counted && index < all.length)) return false;
  if (list.counted) { if (all.length < 2) return false; const now = owned(keeper, list); cut(graph, keeper, String(index)); for (let i = index + 1; i < now.length; i++) rewire(graph, keeper, String(i), String(i - 1)); now.pop(); return true; }
  cut(graph, keeper, all[index].name); owned(keeper, list).splice(index, 1); syncZones(graph); return true;
}
export function moveItem(graph, node, key, from, to) {
  const { keeper, lists } = listsOf(graph, node); const list = lists.find((l) => l.key === key) ?? lists[0]; if (!list || list.counted) return false;
  const all = owned(keeper, list); if (!all[from] || to < 0 || to >= all.length || from === to) return false; const [x] = all.splice(from, 1); all.splice(to, 0, x); syncZones(graph); return true;
}
/** Changes an entry: { name, type, domain }. */
export function changeItem(graph, node, key, index, change) {
  const { keeper, lists } = listsOf(graph, node); const list = lists.find((l) => l.key === key) ?? lists[0]; if (!list || list.counted) return false;
  const all = owned(keeper, list); const item = all[index]; if (!item) return false;
  if (change.name && change.name !== item.name) { const name = freeName(lists.flatMap((l) => entriesOf(keeper, l).map((x) => x.name)).filter((x) => x !== item.name), change.name); rewire(graph, keeper, item.name, name); item.name = name; }
  if (change.type && list.types?.includes(change.type) && change.type !== item.type) { item.type = change.type; delete item.def; for (const n of [keeper, ...graph.nodes.filter((x) => x.values?.paired_output === keeper.id)]) if (n.values) delete n.values[item.name]; if (list.domain) { if (item.type === 'GEOMETRY') delete item.domain; else item.domain ??= 'POINT'; } }
  if (change.domain && list.domain) item.domain = change.domain;
  if (change.description !== undefined && list.described) { if (change.description) item.description = change.description; else delete item.description; }
  syncZones(graph); return true;
}

// ─────────────── zones
export const ZONES = { REPEAT: ['REPEAT_INPUT', 'REPEAT_OUTPUT'], SIMULATION: ['SIM_INPUT', 'SIM_OUTPUT'], FOREACH_GEOMETRY_ELEMENT: ['FOREACH_GEOMETRY_ELEMENT_INPUT', 'FOREACH_GEOMETRY_ELEMENT_OUTPUT'], CLOSURE: ['CLOSURE_INPUT', 'CLOSURE_OUTPUT'] };
/** Puts a zone's two ends in a tree, joined by their geometry. Gives [start, end]. */
export function addZone(graph, kind, x = 0, y = 0, gap = 360) {
  const [a, b] = ZONES[kind]; const [start, end] = [createNode(a, x, y), createNode(b, x + gap, y)]; start.values.paired_output = end.id; graph.nodes.push(start, end); syncZones(graph);
  if (kind === 'REPEAT' || kind === 'SIMULATION') graph.links.push({ from: start.id, out: 'Geometry', to: end.id, in: 'Geometry' });
  if (kind === 'FOREACH_GEOMETRY_ELEMENT') graph.links.push({ from: start.id, out: 'Element', to: end.id, in: 'Geometry' });
  return [start, end];
}

// ─────────────── what goes in and out of a tree
export const INTERFACE_TYPES = ['GEOMETRY', ...VALUES, ...THINGS];
/** The sockets a tree says it has: its own lists, or those its ends carry. */
export function interfaceOf(graph) {
  if (graph.interface) return graph.interface;
  const of = (types, fallback) => { const n = graph.nodes.find((x) => types.includes(x.type) && x.sockets); return n?.sockets ?? fallback; };
  return { inputs: of(['GROUP_INPUT', 'NG_INPUT'], GEO), outputs: of(['GROUP_OUTPUT', 'NG_OUTPUT'], GEO) };
}
/** Gives a tree lists of its own, and its ends the sockets they say. */
export function syncInterface(graph) {
  graph.interface ??= structuredClone(interfaceOf(graph)); graph.engine = 2;
  for (const n of graph.nodes) if (n.type === 'GROUP_INPUT' || n.type === 'NG_INPUT') n.sockets = structuredClone(graph.interface.inputs); else if (n.type === 'GROUP_OUTPUT' || n.type === 'NG_OUTPUT') n.sockets = structuredClone(graph.interface.outputs);
  return graph.interface;
}
const END = { inputs: [['GROUP_INPUT', 'NG_INPUT'], 'from', 'out'], outputs: [['GROUP_OUTPUT', 'NG_OUTPUT'], 'to', 'in'] };
function endWires(graph, side, name, change) { const [types, end, socket] = END[side]; const ids = new Set(graph.nodes.filter((n) => types.includes(n.type)).map((n) => n.id)); graph.links = graph.links.filter((l) => { if (!ids.has(l[end]) || l[socket] !== name) return true; if (change === null) return false; l[socket] = change; return true; }); }
export function addSocket(graph, side, type = 'FLOAT', name = '') {
  const list = syncInterface(graph)[side]; const socket = { name: freeName(list.map((s) => s.name), name || { FLOAT: 'Value', RGBA: 'Color' }[type] || type[0] + type.slice(1).toLowerCase()), type: typeOf(type) }; if (side === 'outputs' && socket.type !== 'GEOMETRY') socket.domain = 'POINT';
  list.push(socket); syncInterface(graph); return socket;
}
export function removeSocket(graph, side, index) { const list = syncInterface(graph)[side]; const [gone] = list.splice(index, 1); if (!gone) return false; endWires(graph, side, gone.name, null); syncInterface(graph); return true; }
export function moveSocket(graph, side, from, to) { const list = syncInterface(graph)[side]; if (!list[from] || to < 0 || to >= list.length || from === to) return false; const [x] = list.splice(from, 1); list.splice(to, 0, x); syncInterface(graph); return true; }
/** Changes a socket: { name, type, def, min, max, subtype, description, domain }. `modifiers`: those that run the tree, whose values follow a new name. */
export function changeSocket(graph, side, index, change, modifiers = []) {
  const list = syncInterface(graph)[side]; const s = list[index]; if (!s) return false;
  if (change.name && change.name !== s.name) { const name = freeName(list.map((x) => x.name).filter((x) => x !== s.name), change.name); endWires(graph, side, s.name, name); for (const m of modifiers) { const held = m[side]; if (held && s.name in held) { held[name] = held[s.name]; delete held[s.name]; } } s.name = name; }
  if (change.type && typeOf(change.type) !== s.type) { s.type = typeOf(change.type); for (const k of ['def', 'min', 'max', 'subtype']) delete s[k]; }
  for (const k of ['def', 'min', 'max', 'subtype', 'description', 'domain', 'hidden']) if (k in change) { if (change[k] === null) delete s[k]; else s[k] = change[k]; }
  syncInterface(graph); return true;
}

/** The name in the operators of a list: node.<name>_add, _remove, _move. */
const LIST_OPS = { repeat_items: 'repeat_zone_item', state_items: 'simulation_zone_item', main_items: 'foreach_geometry_element_zone_main_item', generation_items: 'foreach_geometry_element_zone_generation_item', capture_items: 'capture_attribute_item', bake_items: 'bake_node_item', index_switch_items: 'index_switch_item', enum_items: 'enum_definition_item', format_items: 'format_string_item' };
export const itemOp = (type, list) => LIST_OPS[list.key] ?? { CLOSURE_OUTPUT: `closure_${list.key.slice(0, -1)}`, EVALUATE_CLOSURE: `evaluate_closure_${list.key.slice(0, -1)}`, COMBINE_BUNDLE: 'combine_bundle_item', SEPARATE_BUNDLE: 'separate_bundle_item', FOREACH_GEOMETRY_ELEMENT_OUTPUT: 'foreach_geometry_element_zone_input_item' }[type];

const THROUGH = new Set(['REPEAT_INPUT', 'REPEAT_OUTPUT', 'SIM_INPUT', 'SIM_OUTPUT', 'BAKE', 'FOREACH_GEOMETRY_ELEMENT_INPUT']);
/** What a menu that goes into a tree offers: the entries of the Menu Switch it leads to, through groups, reroutes and zones. */
export function menuEntries(graph, name, deep = 0) {
  if (deep > 16) return [];
  const seen = new Set();
  const follow = (from, out) => {
    if (seen.has(`${from} ${out}`)) return null; seen.add(`${from} ${out}`);
    for (const l of graph.links) {
      if (l.muted || l.from !== from || l.out !== out) continue;
      const n = graph.nodes.find((x) => x.id === l.to); if (!n) continue;
      const found = n.type === 'MENU_SWITCH' && l.in === 'Menu' ? (n.values?.enum_items ?? [{ name: 'A' }, { name: 'B' }]).map((x) => x.name)
        : n.type === 'GROUP' && n.group?.graph ? menuEntries(n.group.graph, l.in, deep + 1)
          : n.type === 'REROUTE' ? follow(n.id, 'Output') ?? follow(n.id, 'Out') : THROUGH.has(n.type) ? follow(n.id, l.in) : null;
      if (found?.length) return found;
    }
    return null;
  };
  for (const n of graph.nodes) if (n.type === 'GROUP_INPUT' || n.type === 'NG_INPUT') { const found = follow(n.id, name); if (found) return found; }
  return [];
}
