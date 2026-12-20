// The geometry nodes of this program: every node of the table with what it does, put among the node types when they load.
// Types that were there before and mean something else keep working under their ids, out of the menus.
import { TABLE } from './table.js';
import { choicesNow, choicesOf, isChoice, rowOf, SHOWS, settingsOf, socketsOf, typeOf } from './sockets.js';
import { tools } from './eval.js';
import { Field } from './field.js';
import { deep } from './each.js';
import { captured } from './states.js';
import { functionNodes, sharedNodes } from './nodes-function.js';
import { fieldNodes } from './nodes-field.js';
import { geometryNodes } from './nodes-geometry.js';
import { meshNodes } from './nodes-mesh.js';
import { topologyNodes } from './nodes-topology.js';
import { sampleNodes } from './nodes-sample.js';
import { curveNodes } from './nodes-curve.js';
import { instanceNodes } from './nodes-instance.js';
import { volumeNodes } from './nodes-volume.js';
import { gpNodes } from './nodes-gp.js';
import { zoneNodes } from './nodes-zone.js';
import { sceneNodes } from './nodes-scene.js';
import { formerNodes } from './former.js';

/** Ids kept from the first set: the same node, with more to it. */
const KEPT = { InputPosition: 'POSITION', InputIndex: 'INDEX', InputSceneTime: 'SCENE_TIME', Transform: 'TRANSFORM_GEOMETRY', JoinGeometry: 'JOIN_GEOMETRY', SetPosition: 'SET_POSITION', FlipFaces: 'FLIP_FACES', Compare: 'COMPARE', Switch: 'SWITCH', RepeatInput: 'REPEAT_INPUT', RepeatOutput: 'REPEAT_OUTPUT', SimulationInput: 'SIM_INPUT', SimulationOutput: 'SIM_OUTPUT', SubdivideMesh: 'SUBDIVIDE_MESH', BoundBox: 'BOUNDING_BOX', ConvexHull: 'CONVEX_HULL', RealizeInstances: 'REALIZE_INSTANCES' };
/** First-set types that work on one mesh and stay for the trees that have them. */
const FORMER = ['NORMAL', 'RANDOM_VALUE', 'MESH_CUBE', 'MESH_GRID', 'MESH_SPHERE', 'MESH_ICO', 'MESH_CYLINDER', 'MESH_CONE', 'MESH_LINE', 'POINTS', 'SUBDIVISION_SURFACE', 'EXTRUDE_MESH', 'MESH_BOOLEAN', 'MERGE_BY_DISTANCE', 'SHADE_SMOOTH', 'DELETE_GEOMETRY', 'DISTRIBUTE_POINTS', 'INSTANCE_ON_POINTS', 'MESH_TO_POINTS', 'TRIANGULATE', 'SEPARATE_GEOMETRY', 'SCALE_ELEMENTS', 'SET_MATERIAL', 'OBJECT_INFO', 'BOOLEAN_MATH', 'STORE_ATTRIBUTE', 'NAMED_ATTRIBUTE'];
/** What the trees of the first engine are made of: only these, with only their old sockets wired. */
const FIRST = new Set([...FORMER, ...Object.values(KEPT), 'GROUP_INPUT', 'GROUP_OUTPUT']);

const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toUpperCase();
const firstSockets = {};
export const idOf = new Map(); // Blender's id → ours

/** Settings that are neither choices nor switches. */
const SETTING = { Image: { kind: 'image' }, object: { kind: 'object' }, material: { kind: 'material' }, collection: { kind: 'collection' }, image: { kind: 'image' }, font: { kind: 'font' }, integer: { kind: 'int' }, inspection_index: { kind: 'int' }, vector: { kind: 'vector' }, rotation_euler: { kind: 'vector', angle: true }, value: { kind: 'color' }, string: { kind: 'text' } };

export function installGeometryNodes({ NODE_TYPES, nodeSockets, mutedLinks, rgbToHsv, hsvToRgb }) {
  Object.assign(tools, { NODE_TYPES, nodeSockets, mutedLinks });
  for (const id of FIRST) firstSockets[id] = { inputs: new Set(NODE_TYPES[id].inputs.map((s) => s.name)), outputs: new Set(NODE_TYPES[id].outputs.map((s) => s.name)) };
  const work = { ...functionNodes({ rgbToHsv, hsvToRgb }), ...fieldNodes, ...geometryNodes, ...meshNodes, ...topologyNodes, ...sampleNodes, ...curveNodes, ...instanceNodes, ...volumeNodes, ...gpNodes, ...zoneNodes, ...sceneNodes };
  for (const id of FORMER) Object.assign(NODE_TYPES[id], { hidden: true, legacy: true, gn: formerNodes[id] });
  for (const bl of Object.keys(TABLE)) {
    const row = rowOf(bl);
    const short = bl.replace(/^(GeometryNode|FunctionNode)/, '');
    let id = KEPT[short] ?? snake(short);
    if (!KEPT[short] && NODE_TYPES[id]) id = `GN_${id}`;
    idOf.set(bl, id);
    const props = {}; const options = {}; const flags = []; const fields = {};
    for (const [key, v] of Object.entries(row.settings)) {
      if (key === 'mode' && v[0] === null) { props.mode = ['LEFT', 'RIGHT']; fields.mode = { kind: 'set', items: v.slice(1) }; continue; }
      props[key] = isChoice(v) ? v[0] : v;
      if (isChoice(v)) options[key] = choicesOf(bl, key, v.slice(1));
      else if (typeof v === 'boolean') flags.push(key);
      else fields[key] = SETTING[key] ?? { kind: typeof v === 'number' ? 'float' : 'text' };
    }
    if (bl === 'FunctionNodeInputRotation') props.rotation_euler = [0, 0, 0];
    if (bl === 'FunctionNodeInputVector') props.vector = [0, 0, 0];
    if (bl === 'FunctionNodeInputColor') props.value = [0.5, 0.5, 0.5, 1];
    if (bl === 'FunctionNodeInputString') props.string = '';
    const base = socketsOf(bl, props);
    const old = KEPT[short] ? NODE_TYPES[id] : null;
    const extra = work[`${bl}:spec`] ?? {};
    NODE_TYPES[id] = {
      en: row.en, ko: row.ko, cat: row.cat, kinds: ['GEOMETRY'], bl, inputs: base.inputs, outputs: base.outputs, props, options, flags, fields,
      sockets: (node) => socketsOf(bl, node.values), optionsNow: (node, key) => choicesNow(bl, key, node.values) ?? options[key],
      ...(SHOWS[bl] ? { shows: (node, key) => SHOWS[bl](settingsOf(bl, node.values), key) } : {}),
      gn: work[bl], run: old?.run ?? (() => ({})), ...extra,
    };
  }
  for (const [id, gn] of Object.entries(sharedNodes({ rgbToHsv, hsvToRgb }))) NODE_TYPES[id].gn = gn;
  // Colours with alpha: geometry trees have nodes of their own for that.
  for (const [id, gone] of [['COMBINE_COLOR', 'FunctionNodeCombineColor'], ['SEPARATE_COLOR', 'FunctionNodeSeparateColor']]) { const t = NODE_TYPES[id]; t.kinds = t.kinds.filter((k) => k !== 'GEOMETRY'); t.bl = [t.bl].flat().filter((b) => b !== gone); if (t.bl.length === 1) [t.bl] = t.bl; }
  const named = (list, fallback) => list ?? fallback;
  Object.assign(NODE_TYPES.GROUP_INPUT, { dynamic: true, sockets: (node, all) => ({ inputs: [], outputs: named(node.sockets, all.outputs) }) });
  Object.assign(NODE_TYPES.GROUP_OUTPUT, { dynamic: true, sockets: (node, all) => ({ inputs: named(node.sockets, all.inputs), outputs: [] }) });
  NODE_TYPES.GROUP_INPUT.gn = (n) => (name) => n.scope.groupInput?.(name);
}

/** Whether a tree is of the first engine's: then that one runs it, to the last digit as ever. */
export function isFirstTree(graph) {
  if (graph.interface || graph.engine === 2) return false;
  const types = new Map();
  for (const node of graph.nodes) {
    if (node.type === 'GROUP') { if (node.group?.graph && !isFirstTree(node.group.graph)) return false; types.set(node.id, node.type); continue; }
    types.set(node.id, node.type);
    const spec = tools.NODE_TYPES[node.type];
    if (FIRST.has(node.type)) { if (node.sockets || Object.entries(node.values ?? {}).some(([k, v]) => NEW_VALUES.has(k) && JSON.stringify(v) !== JSON.stringify(spec.props?.[k]))) return false; continue; }
    if (!spec || spec.gn) return false;
  }
  for (const l of graph.links) {
    const [a, b] = [firstSockets[types.get(l.from)], firstSockets[types.get(l.to)]];
    if ((a && !a.outputs.has(l.out)) || (b && !b.inputs.has(l.in))) return false;
  }
  return true;
}
/** Settings the first set had no word for; a node made anew has them. */
const NEW_VALUES = new Set(['repeat_items', 'state_items', 'paired_output', 'data_type', 'input_type', 'mode', 'domain', 'Selection']);

/** An old tree whose Join nodes have two named inputs, where a new kind of node has come in: they become the one input that takes many. */
export function upgradeGeometry(graph) {
  if (!graph?.nodes || isFirstTree(graph)) return graph;
  const joins = new Set(graph.nodes.filter((n) => n.type === 'JOIN_GEOMETRY').map((n) => n.id));
  if (!graph.links.some((l) => joins.has(l.to) && (l.in === 'A' || l.in === 'B'))) return graph;
  const order = (l) => (l.in === 'A' ? 0 : l.in === 'B' ? 1 : 2);
  graph.links = [...graph.links].sort((a, b) => (joins.has(a.to) && a.to === b.to ? order(a) - order(b) : 0)).map((l) => (joins.has(l.to) && (l.in === 'A' || l.in === 'B') ? { ...l, in: 'Geometry' } : l));
  return graph;
}

/**
 * A result with the tree's other outputs written on it. `names`: the attribute name for each output; the domain of one is the socket's,
 * or else what the group's interface says. Values go on every kind of geometry that has the domain.
 */
export function storeOutputs({ set, outputs, interface: face }, names = {}) {
  let out = set;
  for (const [name, attribute] of Object.entries(names ?? {})) {
    const field = outputs?.[name]; if (!attribute || !(field instanceof Field)) continue;
    const socket = face?.outputs?.find((s) => s.name === name);
    out = deep(out, (s) => captured(s, attribute, field.type, socket?.domain ?? 'POINT', field));
    if (out.instances && socket?.domain === 'INSTANCE') out = { ...out, instances: captured({ instances: out.instances }, attribute, field.type, 'INSTANCE', field).instances };
  }
  return out;
}

/** Zones: a start shows the items its end keeps. Called after any change to either. */
export function syncZones(graph) {
  const KEYS = { REPEAT_OUTPUT: ['repeat_items'], SIM_OUTPUT: ['state_items'], FOREACH_GEOMETRY_ELEMENT_OUTPUT: ['input_items', 'domain'], CLOSURE_OUTPUT: ['input_items'] };
  for (const node of graph?.nodes ?? []) {
    if (node.type === 'GROUP') { syncZones(node.group?.graph); continue; }
    const end = node.values?.paired_output && graph.nodes.find((x) => x.id === node.values.paired_output);
    if (end) for (const key of KEYS[end.type] ?? []) if (end.values?.[key] !== undefined) node.values[key] = structuredClone(end.values[key]);
  }
  return graph;
}
export { typeOf };

/** The tree without the links that are muted: an input they led to uses its own value. */
export function wiredGraph(graph) {
  const groups = graph.nodes.some((n) => n.type === 'GROUP' && n.group?.graph && wiredGraph(n.group.graph) !== n.group.graph);
  if (!groups && !graph.links.some((l) => l.muted)) return graph;
  return { ...graph, links: graph.links.filter((l) => !l.muted), nodes: groups ? graph.nodes.map((n) => (n.type === 'GROUP' && n.group?.graph ? { ...n, group: { ...n.group, graph: wiredGraph(n.group.graph) } } : n)) : graph.nodes };
}
