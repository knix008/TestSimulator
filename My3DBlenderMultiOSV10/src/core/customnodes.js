// Node trees, nodes and sockets that add-ons make (bpy.types.NodeTree, Node and NodeSocket, and nodeitems_utils, in the reference).
// A custom tree is a kind of tree of its own, next to shader, geometry and compositor trees: the Node Editor shows it, its nodes are
// only for it (or for whatever trees their poll accepts), and it is kept in the file among the node groups (doc.nodeGroups), as in
// Blender. What such a tree does is up to the add-on: it is told when the tree changed (update), and nodes that compute (run) are
// worked out by evaluateCustomTree.
//
//   tree type   { id, label, icon, description, update(graph, ctx) }
//   node type   { id, label, category, trees: [tree ids] | (treeId) => bool, inputs, outputs, props, specs, init(node), update(node, graph, ctx),
//                 draw(node, graph) → layout records (core/pyui.js), drawLabel(node), run(input, node, graph) → { output name: value }, copy, free, insertLink }
//   socket type { id, label, color: [r, g, b, a], base: what kind of value it holds, def }
//
// A node made from a custom type keeps its own sockets (node.sockets = { inputs, outputs }), as init() and inputs.new() make them.
import { NODE_TYPES } from './nodes.js';
import { freeName } from './opprops.js';

export const TREE_TYPES = new Map();
export const SOCKET_TYPES = new Map();
export const NODE_CATEGORIES = new Map();
const NODE_SPECS = new Map();

/** Blender's own socket types, by what they hold here. */
export const SOCKET_BASES = {
  NodeSocketFloat: 'VALUE', NodeSocketFloatFactor: 'VALUE', NodeSocketFloatAngle: 'VALUE', NodeSocketFloatDistance: 'VALUE', NodeSocketFloatPercentage: 'VALUE', NodeSocketFloatTime: 'VALUE', NodeSocketFloatUnsigned: 'VALUE',
  NodeSocketInt: 'INT', NodeSocketIntUnsigned: 'INT', NodeSocketIntFactor: 'INT', NodeSocketBool: 'BOOLEAN', NodeSocketVector: 'VECTOR', NodeSocketVectorXYZ: 'VECTOR', NodeSocketVectorTranslation: 'VECTOR', NodeSocketVectorDirection: 'VECTOR', NodeSocketVectorEuler: 'VECTOR',
  NodeSocketColor: 'COLOR', NodeSocketString: 'STRING', NodeSocketShader: 'SHADER', NodeSocketGeometry: 'GEOMETRY', NodeSocketObject: 'OBJECT', NodeSocketImage: 'IMAGE', NodeSocketMaterial: 'MATERIAL',
  NodeSocketCollection: 'COLLECTION', NodeSocketTexture: 'TEXTURE', NodeSocketRotation: 'ROTATION', NodeSocketMatrix: 'MATRIX', NodeSocketMenu: 'MENU', NodeSocketVirtual: 'VIRTUAL',
};
const DEFAULTS = { VALUE: 0, INT: 0, BOOLEAN: false, VECTOR: [0, 0, 0], COLOR: [0.8, 0.8, 0.8, 1], STRING: '', ROTATION: [0, 0, 0] };
/** The type a socket is kept as: Blender's names become this program's, custom ones stay as they are. */
export const socketType = (idname) => SOCKET_BASES[idname] ?? (SOCKET_TYPES.has(idname) ? idname : String(idname ?? 'VALUE'));
/** What a socket of a type holds when nothing else is said. */
export const socketDefault = (type) => structuredClone(SOCKET_TYPES.get(type)?.def ?? DEFAULTS[SOCKET_TYPES.get(type)?.base ?? type] ?? null);
/** The colour of a custom socket type, or null for this program's own. */
export const socketColor = (type) => SOCKET_TYPES.get(type)?.color ?? null;

export const isCustomTree = (kind) => TREE_TYPES.has(kind);
export const customNodeSpec = (type) => NODE_SPECS.get(type) ?? null;

// ─────────────── registering

export function registerTreeType(spec) {
  if (!spec?.id) throw new Error('A node tree type needs an id (bl_idname)');
  TREE_TYPES.set(spec.id, { label: spec.id, icon: 'ed-node', description: '', ...spec });
}
export function unregisterTreeType(id) { TREE_TYPES.delete(id); }

export function registerSocketType(spec) {
  if (!spec?.id) throw new Error('A socket type needs an id (bl_idname)');
  SOCKET_TYPES.set(spec.id, { label: spec.id, color: [0.6, 0.6, 0.6, 1], base: 'VALUE', ...spec });
}
export function unregisterSocketType(id) { SOCKET_TYPES.delete(id); }

const fitsTree = (spec, kind) => (typeof spec.trees === 'function' ? Boolean(spec.trees(kind)) : (spec.trees ?? [...TREE_TYPES.keys()]).includes(kind));
const plainSocket = (s) => ({ name: s.name, identifier: s.identifier ?? s.name, type: socketType(s.type), ...(s.def !== undefined ? { def: structuredClone(s.def) } : { def: socketDefault(socketType(s.type)) }), ...(s.multi ? { multi: true } : {}) });

export function registerNodeType(spec) {
  if (!spec?.id) throw new Error('A node type needs an id (bl_idname)');
  if (NODE_TYPES[spec.id] && !NODE_TYPES[spec.id].custom) throw new Error(`${spec.id} is a node of this program`);
  const inputs = (spec.inputs ?? []).map(plainSocket);
  const outputs = (spec.outputs ?? []).map(plainSocket);
  NODE_SPECS.set(spec.id, { ...spec, inputs, outputs });
  const entry = {
    en: spec.label ?? spec.id, ko: spec.label ?? spec.id, cat: spec.category ?? 'Custom', custom: true, inputs, outputs,
    props: structuredClone(spec.props ?? {}), options: Object.fromEntries(Object.entries(spec.specs ?? {}).filter(([, s]) => s.options).map(([k, s]) => [k, s.options])),
    sockets: (node) => ({ inputs: node.sockets?.inputs ?? inputs, outputs: node.sockets?.outputs ?? outputs }),
    run: (input, node, graph) => (spec.run ? spec.run(input, node, graph) ?? {} : {}),
    // createNode() calls it: sockets of its own, and the add-on's init().
    initNode: (node) => initCustomNode(node),
  };
  // Which trees take it can change as tree types come and go.
  Object.defineProperty(entry, 'kinds', { enumerable: true, get: () => [...TREE_TYPES.keys()].filter((k) => fitsTree(spec, k)) });
  NODE_TYPES[spec.id] = entry;
}
export function unregisterNodeType(id) {
  if (NODE_TYPES[id]?.custom) delete NODE_TYPES[id];
  NODE_SPECS.delete(id);
}

/** nodeitems_utils.register_node_categories: entries of the Add menu, each for the trees its poll takes. */
export function registerNodeCategories(id, list) {
  for (const c of list) NODE_CATEGORIES.set(`${id}:${c.id}`, { group: id, label: c.label ?? c.id, items: [...(c.items ?? [])], poll: c.poll ?? (() => true), id: c.id });
}
export function unregisterNodeCategories(id) { for (const [key, c] of NODE_CATEGORIES) if (c.group === id) NODE_CATEGORIES.delete(key); }
/** The node types a tree's Add menu lists by the add-ons' categories, as [{ label, items: [node type] }]. */
export const categoriesFor = (kind) => [...NODE_CATEGORIES.values()].filter((c) => { try { return c.poll(kind); } catch { return false; } }).map((c) => ({ label: c.label, items: c.items.filter((t) => NODE_TYPES[t]) })).filter((c) => c.items.length);

// ─────────────── nodes

/** A new node of a custom type gets the sockets its type names. Its init() runs once it is in a tree (startCustomNode). */
export function initCustomNode(node) {
  const spec = NODE_SPECS.get(node.type);
  if (!spec) return node;
  node.sockets = { inputs: structuredClone(spec.inputs), outputs: structuredClone(spec.outputs) };
  for (const s of node.sockets.inputs) if (node.values[s.name] === undefined && s.def !== undefined && s.def !== null) node.values[s.name] = structuredClone(s.def);
  if (spec.init) node.toInit = true;
  return node;
}
/** Runs a new node's init() in the tree it went into; once. */
export function startCustomNode(node, graph) {
  if (!node?.toInit) return false;
  delete node.toInit;
  NODE_SPECS.get(node.type)?.init?.(node, graph);
  return true;
}
const sideOf = (node, isOut) => ((node.sockets ??= { inputs: structuredClone(NODE_TYPES[node.type]?.inputs ?? []), outputs: structuredClone(NODE_TYPES[node.type]?.outputs ?? []) })[isOut ? 'outputs' : 'inputs']);
/** inputs.new(type, name): a socket of a node's own. Returns it. */
export function addNodeSocket(node, isOut, type, name, identifier = name) {
  const list = sideOf(node, isOut);
  const free = freeName(list.map((s) => s.name), String(name));
  const made = plainSocket({ type, name: free, identifier: identifier === name ? free : identifier });
  list.push(made);
  if (!isOut && made.def !== null && node.values[free] === undefined) node.values[free] = structuredClone(made.def);
  return made;
}
export function removeNodeSocket(graph, node, isOut, name) {
  const list = sideOf(node, isOut);
  const at = list.findIndex((s) => s.name === name);
  if (at < 0) return false;
  list.splice(at, 1);
  if (graph) graph.links = graph.links.filter((l) => !(isOut ? l.from === node.id && l.out === name : l.to === node.id && l.in === name));
  return true;
}
export function clearNodeSockets(graph, node, isOut) { for (const s of [...sideOf(node, isOut)]) removeNodeSocket(graph, node, isOut, s.name); }
/** The heading a custom node draws (draw_label), or null. */
export function customLabel(node) { try { return NODE_SPECS.get(node.type)?.drawLabel?.(node) ?? null; } catch { return null; } }
/** What a custom node draws in its body (draw_buttons), as layout records. */
export function customButtons(node, graph, { extended = false } = {}) {
  const spec = NODE_SPECS.get(node.type);
  const draw = extended ? spec?.drawExt ?? spec?.draw : spec?.draw;
  if (!draw) return null;
  try { return draw(node, graph) ?? []; } catch (error) { return [{ k: 'label', text: String(error?.message ?? error), alert: true }]; }
}

// ─────────────── trees

/** The custom trees of a kind in a document. */
export const customTrees = (doc, kind) => (doc.nodeGroups ?? []).filter((g) => g.graph?.kind === kind);
/** The one of a kind the editors show. */
export function activeCustomTree(doc, kind) {
  const all = customTrees(doc, kind);
  return all.find((g) => g.id === doc.activeTrees?.[kind]) ?? all[0] ?? null;
}
/** A new, empty tree of a custom kind; it becomes the one shown. */
export function newCustomTree(doc, kind, name = null) {
  const type = TREE_TYPES.get(kind);
  if (!type) throw new Error(`There is no node tree type ${kind}`);
  const tree = { id: `grp${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, name: freeName((doc.nodeGroups ?? []).map((g) => g.name), name ?? type.label), graph: { kind, nodes: [], links: [] } };
  (doc.nodeGroups ??= []).push(tree);
  (doc.activeTrees ??= {})[kind] = tree.id;
  return tree;
}

/** What each node of a custom tree gives, worked out from its inputs: id → { output name: value }. Nodes without run() give their outputs' values. */
export function evaluateCustomTree(graph, ctx = {}) {
  const done = new Map();
  const busy = new Set();
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const out = (node) => {
    if (done.has(node.id)) return done.get(node.id);
    if (busy.has(node.id)) return {};
    busy.add(node.id);
    const spec = NODE_TYPES[node.type];
    const input = (name, fallback) => {
      const into = graph.links.filter((l) => l.to === node.id && l.in === name && !l.muted);
      if (into.length) {
        const values = into.map((l) => { const from = byId.get(l.from); return from ? out(from)[l.out] : undefined; });
        const socket = (spec?.sockets?.(node).inputs ?? []).find((s) => s.name === name);
        return socket?.multi ? values : values[0];
      }
      return node.values?.[name] ?? fallback;
    };
    let result = {};
    try { result = node.mute ? {} : spec?.run?.(input, node, graph, ctx) ?? {}; } catch (error) { result = { error: String(error?.message ?? error) }; }
    for (const s of spec?.sockets?.(node).outputs ?? []) if (result[s.name] === undefined && node.values?.[`out:${s.name}`] !== undefined) result[s.name] = node.values[`out:${s.name}`];
    busy.delete(node.id);
    done.set(node.id, result);
    return result;
  };
  for (const node of graph.nodes) out(node);
  return done;
}

/** How each custom tree looked when it was last told: it is told again when that changes. */
const seen = new WeakMap();
let telling = false;
/** Tells the custom trees that changed since the last time (their update(), and each node's). Called whenever the document changed. */
export function tellCustomTrees(doc, ctx = {}, print = () => {}) {
  if (telling || !TREE_TYPES.size || !doc.nodeGroups?.length) return 0;
  telling = true;
  let n = 0;
  try {
    for (const tree of doc.nodeGroups) {
      const type = TREE_TYPES.get(tree.graph?.kind);
      if (!type) continue;
      for (const node of tree.graph.nodes) if (node.toInit) { try { startCustomNode(node, tree.graph); } catch (error) { print(`${node.type}.init: ${error?.message ?? error}`); } }
      const now = JSON.stringify(tree.graph);
      if (seen.get(tree) === now) continue;
      for (const node of tree.graph.nodes) { try { NODE_SPECS.get(node.type)?.update?.(node, tree.graph, ctx); } catch (error) { print(`${node.type}.update: ${error?.message ?? error}`); } }
      try { type.update?.(tree.graph, ctx, tree); } catch (error) { print(`${type.id}.update: ${error?.message ?? error}`); }
      seen.set(tree, JSON.stringify(tree.graph));
      n++;
    }
  } finally { telling = false; }
  return n;
}
