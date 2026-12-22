// Which tree the node operators work on, what is picked in it, and where its nodes are. The Node Editor says what it shows through
// `ctx.nodeSpace` ({ state: { tree, groupPath }, size(node), point(node, dir, socket) }); without one, scripts and tests get the plain values here.
// Places are those of node.x and node.y: pixels of the tree at zoom 1, y going down.
import { activeObject, getMaterial } from './doc.js';
import * as freestyle from './freestyle.js';
import { NODE_TYPES, allGraphs, nodeSockets, syncGroupInstances } from './nodes.js';
import { activeCustomTree, isCustomTree } from './customnodes.js';

export const NODE_WIDTH = 214;
const SURFACES = ['SHADER', 'WORLD', 'LIGHT', 'LINESTYLE'];
const HEAD = 22; const ROW = 21;

/** The tree of a kind that what is active in the document has: { graph, owner, modifier }, or null. */
export function treeOfKind(doc, kind) {
  const obj = activeObject(doc);
  if (kind === 'WORLD') return doc.world.useNodes && doc.world.nodes ? { graph: doc.world.nodes, owner: doc.world } : null;
  if (kind === 'COMPOSITOR') return doc.compositor ? { graph: doc.compositor, owner: doc } : null;
  // A kind of tree an add-on made: the one of that kind that is shown.
  if (isCustomTree(kind)) { const tree = activeCustomTree(doc, kind); return tree ? { graph: tree.graph, owner: tree } : null; }
  if (kind === 'LIGHT') return obj?.type === 'LIGHT' && obj.data.useNodes && obj.data.nodes ? { graph: obj.data.nodes, owner: obj.data } : null;
  if (kind === 'LINESTYLE') { const style = freestyle.activeLineStyle?.(doc); return style?.useNodes && style.nodes ? { graph: style.nodes, owner: style } : null; }
  if (kind === 'GEOMETRY') { const all = obj?.modifiers?.filter((m) => m.type === 'NODES' && m.graph) ?? []; const mod = all.find((m) => m.name === obj.activeModifier) ?? all[0]; return mod ? { graph: mod.graph, owner: obj, modifier: mod } : null; }
  const mat = getMaterial(doc, obj?.materials?.[obj.activeSlot ?? 0] ?? obj?.materials?.find(Boolean));
  return mat?.useNodes && mat.nodes ? { graph: mat.nodes, owner: mat } : null;
}

/** Follows ids of group nodes into a tree: { graph, nodes: the group nodes on the way, path: as far as it leads }. */
export function walkPath(graph, path = []) {
  const nodes = [];
  for (const id of path) {
    const node = graph.nodes.find((n) => n.id === id && n.type === 'GROUP' && n.group);
    if (!node) break;
    nodes.push(node);
    ({ graph } = node.group);
  }
  return { graph, nodes, path: nodes.map((n) => n.id) };
}

/** What the node operators work on now, or null. `p.tree` names another kind of tree than the editor shows. */
export function spaceOf(ctx, p = {}) {
  const state = p.tree && p.tree !== ctx.nodeSpace?.state?.tree ? { tree: p.tree, groupPath: p.tree === ctx.nodeSpace?.state?.tree ? ctx.nodeSpace.state.groupPath : [] } : (ctx.nodeSpace ??= { state: { tree: 'SHADER', groupPath: [] } }).state;
  // A group can be edited by itself: `state.group` is its id.
  const alone = state.group ? (ctx.doc.nodeGroups ?? []).find((g) => g.id === state.group && g.graph) : null;
  const base = alone ? { graph: alone.graph, owner: alone, group: alone } : treeOfKind(ctx.doc, state.tree);
  if (!base) return null;
  const inside = walkPath(base.graph, state.groupPath);
  return { ctx, doc: ctx.doc, kind: alone ? (alone.graph.kind === 'SHADER' && SURFACES.includes(state.tree) ? state.tree : alone.graph.kind ?? 'SHADER') : state.tree, state, base, owner: base.owner, modifier: base.modifier ?? null, root: base.graph, graph: inside.graph, hosts: alone ? [{ id: '', type: 'GROUP', group: alone }, ...inside.nodes] : inside.nodes, path: inside.path };
}
export const hasTree = (ctx) => Boolean(spaceOf(ctx));

/** After a change inside a group, its other uses are the same again. */
export function settleGroups(space) {
  for (const host of [...space.hosts].reverse()) syncGroupInstances(space.doc, host.group);
  const { group } = space.base;
  if (group) space.doc.nodeGroups = space.doc.nodeGroups.map((g) => (g.id === group.id ? group : g));
}

// ─────────────── what is picked: lists of node ids in the document, the latest last, for all trees together
const KEEP = 4096;
export const pickedSet = (doc) => new Set(doc.nodeSel ?? []);
export const pickedNodes = (doc, graph) => { const on = pickedSet(doc); return graph.nodes.filter((n) => on.has(n.id)); };
export function activeNode(doc, graph) {
  const ids = new Map(graph.nodes.map((n) => [n.id, n]));
  for (let i = (doc.nodeActive ?? []).length - 1; i >= 0; i--) if (ids.has(doc.nodeActive[i])) return ids.get(doc.nodeActive[i]);
  return null;
}
export function setActive(doc, node) { doc.nodeActive = [...(doc.nodeActive ?? []).filter((id) => id !== node.id), node.id].slice(-64); }
/** Makes `nodes` what is picked in a tree; true when that is another pick than before. `mode`: SET, ADD or SUB. */
export function pick(doc, graph, nodes, mode = 'SET') {
  const here = new Set(graph.nodes.map((n) => n.id)); const before = (doc.nodeSel ?? []).filter((id) => here.has(id)); const ids = nodes.map((n) => n.id ?? n);
  const now = mode === 'ADD' ? [...before, ...ids.filter((id) => !before.includes(id))] : mode === 'SUB' ? before.filter((id) => !ids.includes(id)) : [...new Set(ids)];
  if (now.length === before.length && now.every((id) => before.includes(id))) return false;
  doc.nodeSel = [...(doc.nodeSel ?? []).filter((id) => !here.has(id)), ...now].slice(-KEEP);
  return true;
}

// ─────────────── names, places and sizes
export const nodeName = (node) => node.name || node.label || (node.type === 'GROUP' ? node.group?.name : null) || NODE_TYPES[node.type]?.en || node.type;
export const isEnd = (node) => ['NG_INPUT', 'NG_OUTPUT', 'GROUP_INPUT', 'GROUP_OUTPUT'].includes(node.type);
export const isHidden = (node, dir, name) => Boolean(node.hiddenSockets?.[dir]?.includes(name));
/** A node's sockets that are shown. */
export function shownSockets(node) {
  const { inputs, outputs } = nodeSockets(node); const h = node.hiddenSockets;
  return h ? { inputs: inputs.filter((s) => !h.in?.includes(s.name)), outputs: outputs.filter((s) => !h.out?.includes(s.name)) } : { inputs, outputs };
}
export function sizeOf(ctx, node) {
  const real = ctx.nodeSpace?.size?.(node);
  if (real) return real;
  if (node.type === 'FRAME') return { w: node.values.width, h: node.values.height };
  if (node.type === 'REROUTE') return { w: 13, h: 13 };
  const w = node.width ?? NODE_WIDTH;
  if (node.collapsed) return { w, h: HEAD };
  const { inputs, outputs } = shownSockets(node); const spec = NODE_TYPES[node.type];
  return { w, h: HEAD + ROW * (inputs.length + outputs.length + (node.hideOptions ? 0 : Object.keys(spec?.options ?? {}).length + (spec?.flags?.length ?? 0))) };
}
/** Where a socket is. */
export function pointOf(ctx, node, dir, name) {
  const real = ctx.nodeSpace?.point?.(node, dir, name);
  if (real) return real;
  if (node.type === 'REROUTE') return { x: node.x + 6, y: node.y + 6 };
  const { w, h } = sizeOf(ctx, node); const { inputs, outputs } = shownSockets(node); const x = node.x + (dir === 'out' ? w : 0);
  if (node.collapsed) return { x, y: node.y + h / 2 };
  const list = dir === 'out' ? outputs : inputs; const at = Math.max(0, list.findIndex((s) => s.name === name));
  return { x, y: node.y + (dir === 'out' ? HEAD + ROW * (at + 0.5) : h - ROW * (inputs.length - at - 0.5)) };
}
/** A link's curve as 25 points. */
export function linkPoints(ctx, graph, l) {
  const [from, to] = [graph.nodes.find((n) => n.id === l.from), graph.nodes.find((n) => n.id === l.to)];
  if (!from || !to) return [];
  const [a, b] = [pointOf(ctx, from, 'out', l.out), pointOf(ctx, to, 'in', l.in)]; const k = Math.max(30, Math.abs(b.x - a.x) * 0.5);
  return Array.from({ length: 25 }, (_, i) => { const t = i / 24; const u = 1 - t; const [c0, c1, c2, c3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return { x: c0 * a.x + c1 * (a.x + k) + c2 * (b.x - k) + c3 * b.x, y: (c0 + c1) * a.y + (c2 + c3) * b.y }; });
}
const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
/** Where a drawn way crosses each link: [link, place]. */
export function crossedLinks(ctx, graph, way) {
  const hits = [];
  for (const l of graph.links) {
    const pts = linkPoints(ctx, graph, l);
    find: for (let i = 0; i + 1 < pts.length; i++) for (let k = 1; k < way.length; k++) {
      const [p, q, r, s] = [pts[i], pts[i + 1], way[k - 1], way[k]];
      if (side(p, q, r) < 0 !== side(p, q, s) < 0 && side(r, s, p) < 0 !== side(r, s, q) < 0) { hits.push([l, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }]); break find; }
    }
  }
  return hits;
}
/** Places from scripts and gestures: [x, y], { x, y } or { loc: [x, y] }. */
export const wayOf = (path) => (path ?? []).map((q) => { const [x, y] = Array.isArray(q) ? q : q.loc ?? [q.x, q.y]; return { x: Number(x), y: Number(y) }; });

/** Every tree of the document, groups within them too: [graph, its group or null]. */
export function* everyTree(doc) {
  const seen = new Set();
  const inside = function* (graph, group) { if (!graph || seen.has(graph)) return; seen.add(graph); yield [graph, group]; for (const n of graph.nodes) if (n.type === 'GROUP' && n.group?.graph) yield* inside(n.group.graph, n.group); };
  for (const g of allGraphs(doc)) yield* inside(g, null);
  for (const g of doc.nodeGroups ?? []) yield* inside(g.graph, g);
}
