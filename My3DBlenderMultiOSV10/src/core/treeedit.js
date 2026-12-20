// Changing a tree: links made, cut, muted and led around; nodes taken out, copied, put in frames, folded, muted and coloured.
import { bool, choice, given, int, text } from './opprops.js';
import { NODE_TYPES, addLink, createNode, mutedLinks, nodeSockets, nodesForKind, renewIds, wouldCycle } from './nodes.js';
import { activeNode, crossedLinks, isEnd, isHidden, pick, pickedNodes, setActive, sizeOf, wayOf } from './treespace.js';

// ─────────────── which sockets go together
const NUMBERS = new Set(['VALUE', 'INT', 'BOOLEAN', 'VECTOR', 'COLOR', 'ROTATION', 'TIME']);
const PICTURES = new Set(['VALUE', 'INT', 'BOOLEAN', 'VECTOR', 'COLOR', 'IMAGE']);
/** Whether a link from one kind of socket to another means something. */
export const fits = (from, to, kind = '') => from === to || (NUMBERS.has(from) && NUMBERS.has(to)) || (kind === 'COMPOSITOR' && PICTURES.has(from) && PICTURES.has(to)) || (to === 'SHADER' && (from === 'COLOR' || from === 'VALUE' || from === 'VECTOR')) || (from === 'MATRIX' && to === 'ROTATION') || (from === 'ROTATION' && to === 'MATRIX');
/** Of inputs to link to, those that say most come first. */
const RANK = ['VALUE', 'VECTOR', 'COLOR', 'SHADER', 'BOOLEAN', 'INT', 'STRING', 'OBJECT', 'IMAGE', 'GEOMETRY', 'COLLECTION', 'TEXTURE', 'MATERIAL', 'ROTATION', 'MENU', 'MATRIX', 'BUNDLE', 'CLOSURE'];
const shown = (node, dir, list) => list.filter((s) => !isHidden(node, dir, s.name));

/** Reroutes take the kind of what comes into them, one after another. */
export function dressReroutes(graph) {
  if (!graph.nodes.some((n) => n.type === 'REROUTE')) return;
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  for (let round = 0; round < 256; round++) {
    let moved = false;
    for (const l of graph.links) {
      const [to, from] = [byId.get(l.to), byId.get(l.from)];
      const type = to?.type === 'REROUTE' && from && nodeSockets(from).outputs.find((s) => s.name === l.out)?.type;
      if (type && to.values.type !== type) { to.values.type = type; moved = true; }
    }
    if (!moved) return;
  }
}
/** Links two sockets if that makes sense: not to itself, not in a loop. */
export function link(graph, from, out, to, input) {
  if (!from || !to || from.id === to.id || wouldCycle(graph, from.id, to.id)) return false;
  if (graph.links.some((l) => l.from === from.id && l.out === out && l.to === to.id && l.in === input && !l.muted)) return false;
  addLink(graph, from.id, out, to.id, input);
  // Where many wires go in, the one made last goes first.
  const first = graph.links.findIndex((l) => l.to === to.id && l.in === input);
  if (first < graph.links.length - 1) graph.links.splice(first, 0, graph.links.pop());
  dressReroutes(graph);
  return true;
}
/** Links one node after another, from left to right, each pair by its first free input that has an output of its kind. */
export function joinUp(graph, nodes, replace = false) {
  const row = [...nodes].sort((a, b) => a.x - b.x);
  let made = 0;
  for (let i = 1; i < row.length; i++) {
    const [from, to] = [row[i - 1], row[i]];
    if (wouldCycle(graph, from.id, to.id)) continue;
    const outs = shown(from, 'out', nodeSockets(from).outputs);
    const ins = shown(to, 'in', nodeSockets(to).inputs).map((s, at) => ({ s, at })).sort((a, b) => RANK.indexOf(b.s.type) - RANK.indexOf(a.s.type) || a.at - b.at);
    const free = (s) => replace || s.multi || !graph.links.some((l) => l.to === to.id && l.in === s.name);
    const hit = ins.filter((x) => free(x.s)).map(({ s }) => [s, to.type === 'REROUTE' ? outs[0] : outs.find((o) => o.type === s.type)]).find(([, o]) => o);
    if (hit && link(graph, from, hit[1].name, to, hit[0].name)) made++;
  }
  return made;
}

/** Takes the links of some nodes away and joins what they had on either side, as if they were muted. */
export function bridge(graph, gone) {
  const ids = new Map(gone.map((n) => [n.id, n]));
  const links = [];
  for (const l of graph.links) {
    if (ids.has(l.to)) continue;
    let [from, out] = [l.from, l.out];
    let off = l.muted;
    for (let guard = 0; ids.has(from) && guard < 1000; guard++) {
      const node = ids.get(from);
      const way = mutedLinks(graph, node).find(([o]) => o.name === out)?.[1];
      const up = way && graph.links.find((k) => k.to === from && k.in === way.name);
      if (!up) { from = null; break; }
      [from, out] = [up.from, up.out];
      off ||= up.muted;
    }
    if (from) links.push(from === l.from ? l : { from, out, to: l.to, in: l.in, ...(off ? { muted: true } : {}) });
  }
  graph.links = links;
}
export function removeNodes(graph, gone) {
  const ids = new Set(gone.map((n) => n.id));
  graph.nodes = graph.nodes.filter((n) => !ids.has(n.id));
  graph.links = graph.links.filter((l) => !ids.has(l.from) && !ids.has(l.to));
  for (const n of graph.nodes) if (ids.has(n.frame)) delete n.frame;
}
/** Copies of nodes with ids of their own, and of the links among them: { nodes, links, map }. */
export function cloneNodes(graph, nodes) {
  const ids = new Set(nodes.map((n) => n.id));
  const map = new Map();
  const copy = renewIds({ nodes: structuredClone(nodes), links: graph.links.filter((l) => ids.has(l.from) && ids.has(l.to)).map((l) => ({ ...l })) }, map);
  return { ...copy, map };
}
/** Puts copies into the same tree; `keepInputs`: what came in from outside comes in again. */
export function duplicate(graph, nodes, { keepInputs = false, linked = true, doc = null } = {}) {
  const ids = new Set(nodes.map((n) => n.id));
  const made = cloneNodes(graph, nodes);
  if (keepInputs) for (const l of graph.links) if (ids.has(l.to) && !ids.has(l.from)) made.links.push({ ...l, to: made.map.get(l.to) });
  if (!linked && doc) for (const n of made.nodes) if (n.type === 'GROUP' && n.group) n.group = ownGroup(doc, n.group);
  graph.nodes.push(...made.nodes);
  graph.links.push(...made.links);
  return made;
}
/** 'NodeGroup.001' when 'NodeGroup' is taken. */
export function groupName(doc, name) {
  const taken = new Set((doc.nodeGroups ?? []).map((g) => g.name));
  let out = name;
  for (let i = 1; taken.has(out); i++) out = `${name.replace(/\.\d{3}$/, '')}.${String(i).padStart(3, '0')}`;
  return out;
}
export const groupId = () => createNode('NG_INPUT').id.replace(/^n/, 'grp');
/** A copy of a group under a name of its own, remembered too. */
export function ownGroup(doc, group) {
  const own = { ...structuredClone(group), id: groupId(), name: groupName(doc, group.name) };
  doc.nodeGroups = [...(doc.nodeGroups ?? []), structuredClone(own)];
  return own;
}

// ─────────────── frames
/** Whether a node is in a frame, or in one within it. */
export const within = (graph, node, frameId) => { for (let id = node.frame, k = 0; id && k < 64; k++) { if (id === frameId) return true; id = graph.nodes.find((n) => n.id === id)?.frame; } return false; };
export function frameAround(ctx, graph, nodes) {
  const boxes = nodes.map((n) => { const { w, h } = sizeOf(ctx, n); return [n.x, n.y, n.x + w, n.y + h]; });
  const [x0, y0] = [0, 1].map((k) => Math.min(...boxes.map((b) => b[k])));
  const [x1, y1] = [2, 3].map((k) => Math.max(...boxes.map((b) => b[k])));
  const frame = createNode('FRAME', x0 - 20, y0 - 34, { width: x1 - x0 + 40, height: y1 - y0 + 54 });
  const tops = nodes.filter((n) => !nodes.some((m) => m !== n && within(graph, n, m.id)));
  const outer = tops[0]?.frame;
  if (outer && tops.every((n) => n.frame === outer)) frame.frame = outer;
  for (const n of tops) n.frame = frame.id;
  const at = graph.nodes.findIndex((n) => n.type !== 'FRAME');
  graph.nodes.splice(at < 0 ? graph.nodes.length : at, 0, frame);
  return frame;
}
/** The innermost frame under the middle of a node that could take it. */
export function frameUnder(ctx, graph, node, skip = new Set()) {
  const { w, h } = sizeOf(ctx, node);
  const [x, y] = [node.x + w / 2, node.y + Math.min(h / 2, 40)];
  return graph.nodes.filter((f) => f.type === 'FRAME' && f !== node && !skip.has(f.id) && !within(graph, f, node.id) && x >= f.x && x <= f.x + f.values.width && y >= f.y && y <= f.y + f.values.height)
    .sort((a, b) => a.values.width * a.values.height - b.values.width * b.values.height)[0] ?? null;
}
/** A frame gets large enough for a node in it, and so do those around it. */
export function growFrame(ctx, graph, frame, node) {
  for (let f = frame, n = node, k = 0; f && k < 64; n = f, f = graph.nodes.find((x) => x.id === n.frame), k++) {
    const { w, h } = sizeOf(ctx, n);
    const v = f.values;
    const [x0, y0, x1, y1] = [Math.min(f.x, n.x - 12), Math.min(f.y, n.y - 30), Math.max(f.x + v.width, n.x + w + 12), Math.max(f.y + v.height, n.y + h + 12)];
    [f.x, f.y, v.width, v.height] = [x0, y0, x1 - x0, y1 - y0];
  }
}
/** Nodes that are moved go into the frame they are put over, or the one named. */
export function attach(ctx, graph, nodes, frameId = '') {
  let done = 0;
  const skip = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    if (skip.has(n.frame)) continue;
    const frame = frameId ? graph.nodes.find((f) => f.id === frameId && f.type === 'FRAME' && !skip.has(f.id) && !within(graph, f, n.id)) : frameUnder(ctx, graph, n, skip);
    if (frame && n.frame !== frame.id) { n.frame = frame.id; growFrame(ctx, graph, frame, n); done++; }
  }
  return done;
}
/** Nodes that move when some are dragged: they, and all that stand in frames among them. */
export const carried = (graph, nodes) => graph.nodes.filter((n) => nodes.some((m) => m === n || (m.type === 'FRAME' && within(graph, n, m.id))));
export const shift = (graph, nodes, dx, dy) => { for (const n of carried(graph, nodes)) { n.x += dx; n.y += dy; } };

// ─────────────── a node put on a link
/** The input and output a node would take a link with, or null: free ones, of the kind the link has if there are any. */
export function waysThrough(graph, node, l) {
  if (node.type === 'FRAME' || l.from === node.id || l.to === node.id) return null;
  const [from, to] = [graph.nodes.find((n) => n.id === l.from), graph.nodes.find((n) => n.id === l.to)];
  if (!from || !to) return null;
  const { inputs, outputs } = nodeSockets(node);
  const a = nodeSockets(from).outputs.find((s) => s.name === l.out)?.type;
  const b = nodeSockets(to).inputs.find((s) => s.name === l.in)?.type;
  if (node.type === 'REROUTE') return ['Input', 'Output'];
  const best = (list, type, dir) => { const ok = shown(node, dir, list); return ok.find((s) => s.type === type) ?? ok.find((s) => (dir === 'in' ? fits(type, s.type, graph.kind) : fits(s.type, type, graph.kind))); };
  const [i, o] = [best(inputs.filter((s) => !graph.links.some((k) => k.to === node.id && k.in === s.name)), a, 'in'), best(outputs, b, 'out')];
  return i && o ? [i.name, o.name] : null;
}
/** Leads a link through a node. */
export function insertOn(graph, node, l) {
  const ways = waysThrough(graph, node, l);
  if (!ways || wouldCycle(graph, node.id, l.from) || wouldCycle(graph, l.to, node.id)) return false;
  graph.links.splice(graph.links.indexOf(l), 1, { from: l.from, out: l.out, to: node.id, in: ways[0] }, { from: node.id, out: ways[1], to: l.to, in: l.in, ...(l.muted ? { muted: true } : {}) });
  dressReroutes(graph);
  return true;
}
/** Moves what comes after a node (or before it, `left`) aside until there is room around it. Gives how far. */
export function makeRoom(ctx, graph, node, { margin = 80, left = false } = {}) {
  const span = (n) => [n.x, n.x + sizeOf(ctx, n).w];
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const [here, there] = left ? ['to', 'from'] : ['from', 'to'];
  const prev = graph.links.filter((l) => l[there] === node.id).map((l) => byId.get(l[here])).filter(Boolean);
  // First the node stands clear of what feeds it, then what it feeds stands clear of it.
  const [a, b] = span(node);
  const clear = Math.max(0, ...prev.map((n) => (left ? b + margin - span(n)[0] : span(n)[1] + margin - a)));
  node.x += left ? -clear : clear;
  const [a2, b2] = span(node);
  const next = graph.links.filter((l) => l[here] === node.id).map((l) => byId.get(l[there])).filter(Boolean);
  const push = Math.max(0, ...next.map((n) => (left ? span(n)[1] + margin - a2 : b2 + margin - span(n)[0])));
  if (push > 0) {
    const move = new Set([node.id]);
    const go = next.map((n) => n.id);
    while (go.length) { const id = go.pop(); if (move.has(id)) continue; move.add(id); for (const l of graph.links) if (l[here] === id) go.push(l[there]); }
    move.delete(node.id);
    for (const n of graph.nodes) if (move.has(n.id)) n.x += left ? -push : push;
  }
  return Math.max(clear, push);
}

// ─────────────── links as a whole
/** A link off or on, with all it runs through by reroutes: they are one wire. */
export function muteLink(graph, l, on) {
  const way = new Set();
  const go = [l];
  const dot = (id) => graph.nodes.some((n) => n.id === id && n.type === 'REROUTE');
  while (go.length) {
    const k = go.pop();
    if (way.has(k)) continue;
    way.add(k);
    const next = dot(k.to) ? graph.links.filter((x) => x.from === k.to) : [];
    if (next.length === 1) go.push(next[0]);
    if (dot(k.from) && graph.links.filter((x) => x.from === k.from).length === 1) go.push(...graph.links.filter((x) => x.to === k.from));
  }
  for (const k of way) if (on) k.muted = true; else delete k.muted;
}
/** One reroute for each output where a drawn way crosses its links. Gives those made. */
export function reroute(ctx, graph, way) {
  const made = new Map();
  for (const [l, at] of crossedLinks(ctx, graph, way)) {
    const key = `${l.from}|${l.out}`;
    let dot = made.get(key);
    if (!dot) {
      const type = nodeSockets(graph.nodes.find((n) => n.id === l.from)).outputs.find((s) => s.name === l.out)?.type ?? 'VALUE';
      dot = createNode('REROUTE', at.x - 6, at.y - 6, { type });
      const [a, b] = [l.from, l.to].map((id) => graph.nodes.find((n) => n.id === id)?.frame);
      if (a && a === b) dot.frame = a;
      graph.nodes.push(dot);
      graph.links.push({ from: l.from, out: l.out, to: dot.id, in: 'Input', ...(l.muted ? { muted: true } : {}) });
      made.set(key, dot);
    }
    l.from = dot.id;
    l.out = 'Output';
  }
  return [...made.values()];
}

// ─────────────── the clipboard of nodes
let clip = null;
export const nodesCopied = () => clip;
export function copyNodes(graph, kind, nodes) {
  const ids = new Set(nodes.map((n) => n.id));
  clip = structuredClone({ kind, nodes, links: graph.links.filter((l) => ids.has(l.from) && ids.has(l.to)) });
}
const SHADING = ['SHADER', 'WORLD', 'LIGHT', 'LINESTYLE'];
/** Puts what was copied into a tree, its middle at `at` or moved by `by`. Nodes the tree cannot hold stay out. */
export function pasteNodes(ctx, space, { at = null, by = 0 } = {}) {
  const { graph, kind } = space;
  if (!clip) return null;
  const can = new Set(nodesForKind(kind).map((s) => s.id));
  const host = space.hosts.at(-1)?.group;
  const holders = new Set(space.hosts.map((n) => n.group.id));
  const recurses = (n) => n.type === 'GROUP' && (holders.has(n.group?.id) || (n.group?.graph?.nodes ?? []).some(recurses));
  const kin = clip.kind === kind || (SHADING.includes(clip.kind) && SHADING.includes(kind));
  const welcome = (n) => {
    if (!NODE_TYPES[n.type] || recurses(n)) return false;
    if (n.type === 'NG_INPUT' || n.type === 'NG_OUTPUT') return Boolean(host);
    if (n.type === 'GROUP_INPUT' || n.type === 'GROUP_OUTPUT') return !host && kind === 'GEOMETRY';
    return n.type === 'GROUP' ? kin : can.has(n.type) || clip.kind === kind;
  };
  const list = clip.nodes.filter(welcome);
  if (!list.length) return null;
  const made = cloneNodes(clip, list);
  const stay = new Set([...made.nodes, ...graph.nodes].map((n) => n.id));
  for (const n of made.nodes) {
    if (n.frame && !stay.has(n.frame)) delete n.frame;
    if (n.type === 'NG_INPUT') n.sockets = structuredClone(host.inputs);
    if (n.type === 'NG_OUTPUT') n.sockets = structuredClone(host.outputs);
  }
  let [dx, dy] = [by, by];
  if (at) {
    const boxes = made.nodes.map((n) => { const { w, h } = sizeOf(ctx, n); return [n.x, n.y, n.x + w, n.y + h]; });
    const mid = (k) => (Math.min(...boxes.map((b) => b[k])) + Math.max(...boxes.map((b) => b[k + 2]))) / 2;
    [dx, dy] = [at.x - mid(0), at.y - mid(1)];
  }
  for (const n of made.nodes) { n.x += dx; n.y += dy; }
  graph.nodes.push(...made.nodes);
  graph.links.push(...made.links);
  return made.nodes;
}

// ─────────────── switches on nodes
const plain = (n) => n.type !== 'FRAME' && n.type !== 'REROUTE';
export const canMute = (n) => plain(n) && !isEnd(n) && !NODE_TYPES[n.type]?.output;
/** Whether a node can show what it makes. */
export function canPreview(kind, node) {
  if (!plain(node) || isEnd(node)) return false;
  const { inputs, outputs } = nodeSockets(node);
  if (kind === 'COMPOSITOR') return node.type === 'CMP_VIEWER' || [...outputs, ...(outputs.length ? [] : inputs)].some((s) => s.type === 'IMAGE' || s.type === 'COLOR');
  return ['SHADER', 'WORLD', 'LIGHT'].includes(kind) && outputs.length > 0;
}
/** Switches something of some nodes: on for all of them if any was off. */
function flip(nodes, key) {
  if (!nodes.length) return false;
  const on = !nodes.every((n) => n[key]);
  for (const n of nodes) if (on) n[key] = true; else delete n[key];
  return true;
}
/** Hides a node's sockets nothing is linked to. */
export function hideUnused(graph, node) {
  const { inputs, outputs } = nodeSockets(node);
  const free = (end, socket) => (s) => !graph.links.some((l) => l[end] === node.id && l[socket] === s.name);
  const hid = { in: inputs.filter(free('to', 'in')).map((s) => s.name), out: outputs.filter(free('from', 'out')).map((s) => s.name) };
  if (!hid.in.length && !hid.out.length) return false;
  node.hiddenSockets = hid;
  return true;
}
const hides = (n) => Boolean(n.hiddenSockets?.in?.length || n.hiddenSockets?.out?.length);
/** Sets a node's own colour, or takes it away. */
export function tint(node, color) {
  if (color) { node.useColor = true; node.color = color.slice(0, 3).map(Number); if (node.type === 'FRAME') node.values.color = [...node.color]; } else delete node.useColor;
}

// ─────────────── the operators
const MOVE = [given('value', null, 'vec2'), bool('attach', 'Attach to Frame', '프레임에 넣기', true), given('insert', -1)];
const PATH = [given('path', null, 'path'), given('cursor', 0)];

export function registerEditOps({ op, tool }) {
  /** The rest of a tool that moves: at once by `value`, or with the pointer; frames take what is put over them, and a link a node that is put on it. */
  const move = (s, p, ctx, nodes, how = {}) => {
    if (!p.value) return tool(ctx, 'grab', { attach: p.attach, ...how }) || (how.done ?? false);
    const l = p.insert >= 0 && nodes.length === 1 ? s.graph.links[p.insert] : null;
    shift(s.graph, nodes, Number(p.value[0]) || 0, Number(p.value[1]) || 0);
    if (l) insertOn(s.graph, nodes[0], l);
    if (p.attach && how.attach !== false) attach(ctx, s.graph, nodes);
    return true;
  };
  const on = (s, ctx) => pickedNodes(ctx.doc, s.graph);
  op('translate_attach', 'Move and Attach', '이동하고 프레임에 넣기', 'tool-move', MOVE, (s, p, ctx) => move(s, p, ctx, on(s, ctx)), { key: 'G', picked: true });
  op('translate_attach_remove_on_cancel', 'Move and Attach', '이동하고 프레임에 넣기 (취소하면 삭제)', 'tool-move', MOVE, (s, p, ctx) => move(s, p, ctx, on(s, ctx), { removeOnCancel: true }), { picked: true });
  const leave = (nodes) => { let done = false; for (const n of nodes) if (n.frame && !nodes.some((m) => m.id === n.frame)) { delete n.frame; done = true; } return done; };
  op('detach', 'Detach Nodes', '프레임에서 꺼내기', 'leave-frame', [], (s, p, ctx) => leave(on(s, ctx)), { key: 'Alt+P', picked: true });
  op('detach_translate_attach', 'Detach and Move', '프레임에서 빼고 이동', 'leave-frame', MOVE, (s, p, ctx) => move(s, p, ctx, on(s, ctx), { done: leave(on(s, ctx)) }), { picked: true });
  op('resize', 'Resize Node', '노드 크기 조절', 'tool-scale', [given('node'), given('width', null, 'number'), given('height', null, 'number')], (s, p, ctx) => {
    const n = p.node ? s.graph.nodes.find((x) => x.id === p.node) : activeNode(ctx.doc, s.graph);
    if (!n || n.type === 'REROUTE') return false;
    if (p.width === null && p.height === null) return tool(ctx, 'resize', { node: n.id });
    if (n.type === 'FRAME') { if (p.width !== null) n.values.width = Math.max(120, p.width); if (p.height !== null) n.values.height = Math.max(60, p.height); return true; }
    if (p.width === null) return false;
    n.width = Math.max(100, Math.min(1000, p.width));
    return true;
  });

  // links
  const padding = [['inside_padding', 2], ['outside_padding', 0], ['speed_ramp', 1], ['max_speed', 26], ['delay', 0.5], ['zoom_influence', 0.5]].map(([n, d]) => given(n, d, 'number'));
  op('link', 'Link Nodes', '노드 잇기', 'link', [bool('detach', 'Detach', '원래 링크 떼기'), ...['from_node', 'from_socket', 'to_node', 'to_socket'].map((n) => given(n)), given('drag_start', null, 'vec2'), ...padding], (s, p, ctx) => {
    if (!p.from_node && !p.to_node) return tool(ctx, 'link', p);
    const of = (id) => (id ? s.graph.nodes.find((n) => n.id === id) : null);
    const [a, b] = [of(p.from_node), of(p.to_node)];
    if (p.detach) {
      const had = s.graph.links.length;
      s.graph.links = s.graph.links.filter((l) => (a && (l.from !== a.id || (p.from_socket && l.out !== p.from_socket))) || (b && (l.to !== b.id || (p.to_socket && l.in !== p.to_socket))));
      return s.graph.links.length !== had;
    }
    if (!a || !b) return false;
    const socket = (list, name) => (name ? list.find((x) => x.name === name) : list[0]);
    const [out, into] = [socket(nodeSockets(a).outputs, p.from_socket), socket(nodeSockets(b).inputs, p.to_socket)];
    return Boolean(out && into) && link(s.graph, a, out.name, b, into.name);
  });
  op('link_make', 'Make Links', '선택한 노드 잇기', 'link', [bool('replace', 'Replace', '바꿔 잇기')], (s, p, ctx) => joinUp(s.graph, on(s, ctx).filter((n) => n.type !== 'FRAME'), p.replace) > 0, { key: 'J', picked: true });
  op('links_cut', 'Cut Links', '링크 자르기', 'node-cut', PATH, (s, p, ctx) => {
    if (!p.path) return tool(ctx, 'cut', p);
    const hits = new Set(crossedLinks(ctx, s.graph, wayOf(p.path)).map(([l]) => l));
    s.graph.links = s.graph.links.filter((l) => !hits.has(l));
    return hits.size > 0;
  });
  op('links_mute', 'Mute Links', '링크 끄기·켜기', 'node-mute', PATH, (s, p, ctx) => {
    if (!p.path) return tool(ctx, 'mute', p);
    const hits = crossedLinks(ctx, s.graph, wayOf(p.path)).map(([l]) => [l, !l.muted]);
    for (const [l, off] of hits) muteLink(s.graph, l, off);
    return hits.length > 0;
  });
  const unhook = (s, nodes) => { const ids = new Set(nodes.map((n) => n.id)); if (!s.graph.links.some((l) => ids.has(l.from) || ids.has(l.to))) return false; bridge(s.graph, nodes); return true; };
  const real = (s, ctx) => on(s, ctx).filter((n) => n.type !== 'FRAME');
  op('links_detach', 'Detach Links', '링크 떼기', 'node-cut', [], (s, p, ctx) => unhook(s, real(s, ctx)), { picked: true });
  const detachMove = (id, key, inFrame) => op(id, 'Detach', '링크에서 빼내어 이동', 'node-cut', MOVE, (s, p, ctx) => { const done = unhook(s, real(s, ctx)); return move(s, p, ctx, real(s, ctx), { attach: inFrame, done }); }, { key, picked: true });
  detachMove('move_detach_links', undefined, false);
  detachMove('move_detach_links_release', undefined, true);
  op('add_reroute', 'Add Reroute', '경유점 추가', 'node-reroute', PATH, (s, p, ctx) => {
    if (!p.path) return tool(ctx, 'reroute', p);
    const made = reroute(ctx, s.graph, wayOf(p.path));
    if (made.length) pick(ctx.doc, s.graph, made);
    return made.length > 0;
  });
  op('insert_offset', 'Insert Offset', '끼워 넣은 자리 벌리기', 'tool-move', [given('node'), int('margin', 'Auto-Offset Margin', '자동 간격', 80, 10, 300), choice('direction', 'Direction', '방향', 'RIGHT', ['RIGHT', 'LEFT'])], (s, p, ctx) => {
    const n = p.node ? s.graph.nodes.find((x) => x.id === p.node) : activeNode(ctx.doc, s.graph);
    return Boolean(n) && makeRoom(ctx, s.graph, n, { margin: p.margin, left: p.direction === 'LEFT' }) > 0;
  });

  // nodes
  op('delete', 'Delete', '삭제', 'delete', [], (s, p, ctx) => { const list = on(s, ctx); removeNodes(s.graph, list); return list.length > 0; }, { key: 'X', picked: true });
  op('delete_reconnect', 'Delete with Reconnect', '이어 주고 삭제', 'delete', [], (s, p, ctx) => { const list = on(s, ctx); bridge(s.graph, list); removeNodes(s.graph, list); return list.length > 0; }, { key: 'Ctrl+X', picked: true });
  const COPY = [bool('keep_inputs', 'Keep Inputs', '입력 링크 유지'), bool('linked', 'Linked', '그룹을 함께 쓰기', true)];
  const copies = (s, p, ctx) => {
    const { doc } = ctx;
    const list = on(s, ctx);
    if (!list.length) return null;
    const act = activeNode(doc, s.graph);
    const made = duplicate(s.graph, list, { keepInputs: p.keep_inputs, linked: p.linked, doc });
    pick(doc, s.graph, made.nodes);
    setActive(doc, made.nodes.find((n) => n.id === made.map.get(act?.id)) ?? made.nodes.at(-1));
    return made.nodes;
  };
  op('duplicate', 'Duplicate Nodes', '노드 복제', 'duplicate', COPY, (s, p, ctx) => Boolean(copies(s, p, ctx)), { picked: true });
  const copyMove = (id, en, ko, key, fixed) => op(id, en, ko, 'duplicate', [...COPY.filter((x) => !(x.name in fixed)), ...MOVE], (s, p, ctx) => { const made = copies(s, { ...p, ...fixed }, ctx); return Boolean(made) && move(s, p, ctx, made, { done: true, copied: true }); }, { key, picked: true });
  copyMove('duplicate_move', 'Duplicate', '복제', 'Shift+D', {});
  copyMove('duplicate_move_keep_inputs', 'Duplicate with Inputs', '입력을 이은 채 복제', 'Ctrl+Shift+D', { keep_inputs: true });
  copyMove('duplicate_move_linked', 'Duplicate Linked', '그룹을 함께 쓰며 복제', 'Alt+D', { linked: true });
  op('clipboard_copy', 'Copy to Clipboard', '복사', 'copy', [], (s, p, ctx) => { copyNodes(s.graph, s.kind, on(s, ctx)); return true; }, { undo: false, key: 'Ctrl+C', picked: true });
  op('clipboard_paste', 'Paste from Clipboard', '붙여넣기', 'paste', [given('offset', null, 'vec2')], (s, p, ctx) => {
    const made = pasteNodes(ctx, s, p.offset ? { at: { x: p.offset[0], y: p.offset[1] } } : { at: ctx.nodeSpace?.pointer?.() ?? null, by: 30 });
    if (!made) return false;
    pick(ctx.doc, s.graph, made);
    setActive(ctx.doc, made.at(-1));
    return true;
  }, { key: 'Ctrl+V', poll: () => Boolean(clip) });

  // frames
  const framed = (s, ctx) => {
    const list = on(s, ctx);
    if (!list.length) return null;
    const frame = frameAround(ctx, s.graph, list);
    pick(ctx.doc, s.graph, [frame]);
    setActive(ctx.doc, frame);
    return frame;
  };
  op('join', 'Join Nodes', '프레임으로 묶기', 'node-frame', [], (s, p, ctx) => Boolean(framed(s, ctx)), { key: 'Ctrl+J', picked: true });
  op('join_named', 'Join in Named Frame', '이름을 붙여 프레임으로 묶기', 'node-frame', [text('name', 'Name', '이름')], (s, p, ctx) => {
    const frame = framed(s, ctx);
    if (!frame) return false;
    if (p.name) frame.label = p.name; else ctx.nodeSpace?.rename?.(frame);
    return true;
  }, { key: 'F', picked: true });
  op('attach', 'Attach Nodes', '프레임에 넣기', 'node-frame', [given('frame')], (s, p, ctx) => attach(ctx, s.graph, on(s, ctx), p.frame) > 0, { picked: true });
  op('parent_set', 'Make Parent', '활성 프레임에 넣기', 'node-frame', [], (s, p, ctx) => {
    const frame = activeNode(ctx.doc, s.graph);
    if (frame?.type !== 'FRAME') return false;
    let done = 0;
    for (const n of on(s, ctx)) if (n !== frame && n.frame !== frame.id && !within(s.graph, frame, n.id)) { n.frame = frame.id; growFrame(ctx, s.graph, frame, n); done++; }
    return done > 0;
  }, { key: 'Ctrl+P', picked: true });

  // switches
  const sw = (id, en, ko, icon, key, short, can) => op(id, en, ko, icon, [], (s, p, ctx) => flip(on(s, ctx).filter((n) => can(n, s)), key), { key: short, picked: true });
  sw('hide_toggle', 'Hide', '접기·펼치기', 'collapse', 'collapsed', 'H', plain);
  sw('mute_toggle', 'Toggle Node Mute', '노드 끄기·켜기', 'node-mute', 'muted', 'M', canMute);
  sw('preview_toggle', 'Toggle Node Preview', '노드 미리보기', 'eye', 'preview', 'Shift+H', (n, s) => canPreview(s.kind, n));
  sw('options_toggle', 'Toggle Node Options', '노드 설정 감추기', 'settings', 'hideOptions', undefined, plain);
  op('hide_socket_toggle', 'Toggle Hidden Node Sockets', '쓰지 않는 소켓 감추기', 'eye-off', [], (s, p, ctx) => {
    const list = on(s, ctx).filter(plain);
    if (list.some(hides)) { for (const n of list) delete n.hiddenSockets; return true; }
    return list.map((n) => hideUnused(s.graph, n)).some(Boolean);
  }, { key: 'Ctrl+H', picked: true });
  op('collapse_hide_unused_toggle', 'Collapse and Hide Unused Sockets', '접고 쓰지 않는 소켓 감추기', 'collapse', [], (s, p, ctx) => {
    const list = on(s, ctx).filter(plain);
    for (const n of list) if (n.collapsed) { delete n.collapsed; delete n.hiddenSockets; } else { n.collapsed = true; hideUnused(s.graph, n); }
    return list.length > 0;
  }, { picked: true });
  op('node_copy_color', 'Copy Color', '색을 선택한 노드로 복사', 'color', [], (s, p, ctx) => {
    const from = activeNode(ctx.doc, s.graph);
    const to = on(s, ctx).filter((n) => n !== from);
    if (!from || !to.length) return false;
    for (const n of to) tint(n, from.useColor ? from.color : null);
    return true;
  }, { picked: true });
  op('node_color_preset_add', 'Add Node Color Preset', '노드 색 프리셋 추가·삭제', 'add', [text('name', 'Name', '이름'), given('remove_name', false), given('remove_active', false)], (s, p, ctx) => {
    const list = ctx.nodeColorPresets ?? [];
    const save = (next) => { ctx.nodeColorPresets = next; ctx.keepNodeColors?.(next); return true; };
    const color = activeNode(ctx.doc, s.graph)?.color;
    if (p.remove_name || p.remove_active) {
      const next = list.filter((x) => (p.remove_name ? x.name !== p.name : !color || !x.color.every((v, i) => Math.abs(v - color[i]) < 1e-4)));
      return next.length !== list.length && save(next);
    }
    return Boolean(p.name && color) && save([...list.filter((x) => x.name !== p.name), { name: p.name, color: [...color] }]);
  }, { undo: false });
}
