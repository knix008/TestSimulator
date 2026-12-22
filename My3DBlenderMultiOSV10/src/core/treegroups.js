// Groups of nodes: made, gone into, added to, taken apart, and put in trees.
import { activeObject } from './doc.js';
import { bool, choice, freeName, given, text } from './opprops.js';
import { createModifier } from './modifiers.js';
import { NODE_TYPES, createGroupNode, createNode, defaultGeometryGraph, makeGroup, nodeSockets, syncGroupInstances, ungroup } from './nodes.js';
import { cloneNodes, groupId, groupName, removeNodes } from './treeedit.js';
import { shownFace } from './treeface.js';
import { isCustomTree, newCustomTree } from './customnodes.js';
import { activeNode, isEnd, nodeName, pick, pickedNodes, setActive, spaceOf } from './treespace.js';

const KINDS = ['SHADER', 'GEOMETRY', 'COMPOSITOR'];
/** The kind of a group for a tree: worlds, lamps and line styles share those of materials. */
export const groupKind = (kind) => (['WORLD', 'LIGHT', 'LINESTYLE'].includes(kind) ? 'SHADER' : kind);
const takes = (kind, group) => groupKind(group.graph?.kind ?? 'SHADER') === groupKind(kind);
/** Whether a group has another one in it, at any depth. */
export const holdsGroup = (group, id) => group?.id === id || (group?.graph?.nodes ?? []).some((n) => n.type === 'GROUP' && holdsGroup(n.group, id));
/** The groups that can be added where a tree is now. */
export const groupsFor = (space) => (space.doc.nodeGroups ?? []).filter((g) => takes(space.kind, g) && !space.hosts.some((h) => holdsGroup(g, h.group.id)));

/** A group with nothing in it but its ends, or with geometry going through. */
export function emptyGroup(doc, kind, name, sockets = { inputs: [], outputs: [] }) {
  const ends = [createNode('NG_INPUT', -340, 0), createNode('NG_OUTPUT', 200, 0)];
  ends[0].sockets = structuredClone(sockets.inputs); ends[1].sockets = structuredClone(sockets.outputs);
  return { id: groupId(), name: groupName(doc, name), inputs: structuredClone(sockets.inputs), outputs: structuredClone(sockets.outputs), graph: { kind: groupKind(kind), ...(kind === 'GEOMETRY' ? { engine: 2 } : {}), nodes: ends, links: [] } };
}
export function addGroupNode(space, group, at) {
  const node = createGroupNode(group, at.x, at.y);
  if (group.width) node.width = group.width;
  for (const s of group.inputs) if (s.def !== undefined) node.values[s.name] = structuredClone(s.def);
  space.graph.nodes.push(node);
  return node;
}

/** Puts nodes into a group that stands in the same tree; links to what stays outside go through its sockets. */
export function insertInto(space, host, nodes) {
  const { graph } = space;
  const { group } = host;
  const inner = group.graph;
  const moved = nodes.filter((n) => n !== host && !isEnd(n) && !NODE_TYPES[n.type]?.output && !(n.type === 'GROUP' && holdsGroup(n.group, group.id)));
  if (!moved.length || space.hosts.some((h) => moved.some((n) => n.type === 'GROUP' && holdsGroup(n.group, h.group.id)))) return null;
  const ids = new Set(moved.map((n) => n.id));
  let input = inner.nodes.find((n) => n.type === 'NG_INPUT');
  let output = inner.nodes.find((n) => n.type === 'NG_OUTPUT');
  if (!input) { input = createNode('NG_INPUT', -340, 0); inner.nodes.push(input); }
  if (!output) { output = createNode('NG_OUTPUT', 200, 0); inner.nodes.push(output); }
  const face = { inputs: structuredClone(group.inputs), outputs: structuredClone(group.outputs) };
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const like = (node, side, name) => { const s = nodeSockets(node)[side].find((x) => x.name === name); const def = side === 'inputs' ? node.values?.[name] ?? s?.def : undefined; return { name: freeName(face[side].map((x) => x.name), name), type: s?.type ?? 'VALUE', ...(def === undefined ? {} : { def: structuredClone(def) }) }; };
  const outside = []; const into = new Map(); const out = new Map();
  for (const l of graph.links) {
    const [a, b] = [ids.has(l.from), ids.has(l.to)];
    const off = l.muted ? { muted: true } : {};
    if (!a && !b) outside.push(l);
    else if (a && b) inner.links.push(l);
    else if (b && l.from === host.id) {
      // The group fed this node: what fed that socket of the group feeds it now.
      const source = inner.links.find((i) => i.to === output.id && i.in === l.out);
      if (source) inner.links.push({ from: source.from, out: source.out, to: l.to, in: l.in, ...off });
    } else if (a && l.to === host.id) {
      for (const i of [...inner.links]) if (i.out === l.in && inner.nodes.some((n) => n.id === i.from && n.type === 'NG_INPUT')) { i.from = l.from; i.out = l.out; }
    } else if (b) {
      const key = `${l.from}|${l.out}`;
      if (!into.has(key)) { const s = like(byId.get(l.to), 'inputs', l.in); face.inputs.push(s); into.set(key, s.name); outside.push({ from: l.from, out: l.out, to: host.id, in: s.name, ...off }); }
      inner.links.push({ from: input.id, out: into.get(key), to: l.to, in: l.in });
    } else {
      const key = `${l.from}|${l.out}`;
      if (!out.has(key)) { const s = like(byId.get(l.from), 'outputs', l.out); face.outputs.push(s); out.set(key, s.name); inner.links.push({ from: l.from, out: l.out, to: output.id, in: s.name }); }
      outside.push({ from: host.id, out: out.get(key), to: l.to, in: l.in, ...off });
    }
  }
  graph.links = outside;
  graph.nodes = graph.nodes.filter((n) => !ids.has(n.id));
  for (const n of graph.nodes) if (ids.has(n.frame)) delete n.frame;
  for (const n of moved) { if (!ids.has(n.frame)) delete n.frame; n.x -= host.x; n.y -= host.y; }
  inner.nodes.push(...moved);
  setFace(group, face);
  syncGroupInstances(space.doc, group);
  return moved;
}
/** Gives a group's definition its sockets: the group, its ends, and the list the geometry nodes read. */
export function setFace(group, { inputs, outputs }) {
  group.inputs = structuredClone(inputs); group.outputs = structuredClone(outputs);
  for (const n of group.graph.nodes) if (n.type === 'NG_INPUT') n.sockets = structuredClone(inputs); else if (n.type === 'NG_OUTPUT') n.sockets = structuredClone(outputs);
  if (group.graph.interface) group.graph.interface = { ...group.graph.interface, inputs: structuredClone(inputs), outputs: structuredClone(outputs) };
}

/** A new tree on the active object, as a modifier: with geometry going straight through. */
function treeModifier(doc) {
  const obj = activeObject(doc);
  const mod = createModifier('NODES', freeName(obj.modifiers.map((m) => m.name), 'GeometryNodes'));
  mod.graph = defaultGeometryGraph();
  placeEnds(mod.graph);
  obj.modifiers.push(mod);
  obj.activeModifier = mod.name;
  return mod;
}
const placeEnds = (graph) => { graph.nodes.forEach((n, i) => { [n.x, n.y] = i ? [200, 0] : [-340, 0]; }); };

export function registerGroupOps({ op, register, at }) {
  const groupHere = (s, ctx) => { const a = activeNode(ctx.doc, s.graph); return a?.type === 'GROUP' && a.group && pickedNodes(ctx.doc, s.graph).includes(a) ? a : pickedNodes(ctx.doc, s.graph).find((n) => n.type === 'GROUP' && n.group) ?? null; };
  const goTo = (ctx, s, path) => { s.state.groupPath = path; ctx.nodeSpace?.entered?.(); };
  /** Out of a group that was edited by itself, back to what is active. */
  const leaveAlone = (ctx, s) => { if (!s.state.group) return false; delete s.state.group; ctx.nodeSpace?.entered?.(); return true; };
  op('group_open', 'Edit Group by Itself', '그룹만 따로 편집', 'enter', [given('name')], (s, p, ctx) => {
    const group = (ctx.doc.nodeGroups ?? []).find((g) => g.graph && (g.id === p.name || g.name === p.name));
    if (!group) return false;
    const state = (ctx.nodeSpace ??= { state: { tree: 'SHADER', groupPath: [] } }).state;
    state.group = group.id; state.groupPath = [];
    if (['GEOMETRY', 'COMPOSITOR'].includes(group.graph.kind)) state.tree = group.graph.kind;
    ctx.nodeSpace.entered?.();
    return true;
  }, { undo: false, anywhere: true, poll: (ctx) => (ctx.doc.nodeGroups ?? []).some((g) => g.graph) });
  op('group_edit', 'Edit Group', '그룹 편집', 'enter', [bool('exit', 'Exit', '나가기'), given('node')], (s, p, ctx) => {
    const node = p.exit ? null : p.node ? s.graph.nodes.find((n) => n.id === p.node && n.type === 'GROUP') : groupHere(s, ctx);
    if (node) { goTo(ctx, s, [...s.path, node.id]); return true; }
    if (!s.path.length) return leaveAlone(ctx, s);
    const host = s.hosts.at(-1);
    goTo(ctx, s, s.path.slice(0, -1));
    const up = spaceOf(ctx); pick(ctx.doc, up.graph, [host]); setActive(ctx.doc, host);
    return true;
  }, { key: 'Tab', undo: false });
  op('tree_path_parent', 'Parent Node Tree', '상위 노드 트리로', 'up', [], (s, p, ctx) => {
    if (!s.path.length) return leaveAlone(ctx, s);
    const host = s.hosts.at(-1);
    goTo(ctx, s, s.path.slice(0, -1));
    const up = spaceOf(ctx); pick(ctx.doc, up.graph, [host]); setActive(ctx.doc, host);
    return true;
  }, { undo: false });
  op('group_make', 'Make Group', '그룹 만들기', 'group', [text('name', 'Name', '이름', 'NodeGroup'), bool('enter', 'Edit the Group', '바로 안을 편집')], (s, p, ctx) => {
    const { doc } = ctx;
    const list = pickedNodes(doc, s.graph).filter((n) => !isEnd(n) && !NODE_TYPES[n.type]?.output);
    const solo = list.filter((n) => n.type !== 'FRAME');
    if (!solo.length || list.some((n) => n.values?.paired_output && !list.some((m) => m.id === n.values.paired_output)) || s.graph.nodes.some((n) => n.values?.paired_output && !list.includes(n) && list.some((m) => m.id === n.values.paired_output))) return false;
    const node = makeGroup(s.graph, list.map((n) => n.id), groupName(doc, solo.length === 1 && (!p.name || p.name === 'NodeGroup') ? nodeName(solo[0]) : p.name || 'NodeGroup'), groupId());
    if (!node) return false;
    const inner = node.group.graph;
    inner.kind = groupKind(s.kind);
    // What is in the group stands around the middle of its tree.
    const mid = ['x', 'y'].map((k) => (Math.min(...list.map((n) => n[k])) + Math.max(...list.map((n) => n[k]))) / 2);
    for (const n of inner.nodes) { n.x -= mid[0]; n.y -= mid[1]; }
    syncGroupInstances(doc, node.group);
    pick(doc, s.graph, [node]); setActive(doc, node);
    if (p.enter) goTo(ctx, s, [...s.path, node.id]);
    return true;
  }, { key: 'Ctrl+G', picked: true });
  op('group_insert', 'Group Insert', '그룹에 넣기', 'group', [], (s, p, ctx) => {
    const host = activeNode(ctx.doc, s.graph);
    if (host?.type !== 'GROUP') return false;
    const moved = insertInto(s, host, pickedNodes(ctx.doc, s.graph));
    if (moved) pick(ctx.doc, s.graph, [host]);
    return Boolean(moved);
  }, { picked: true });
  op('group_separate', 'Separate', '그룹에서 꺼내기', 'leave-frame', [choice('type', 'Type', '방식', 'COPY', ['COPY', 'MOVE'])], (s, p, ctx) => {
    const { doc } = ctx;
    const host = s.hosts.at(-1);
    const list = pickedNodes(doc, s.graph).filter((n) => !isEnd(n));
    if (!host || !list.length) return false;
    const up = s.hosts.at(-2)?.group.graph ?? s.root;
    const made = cloneNodes(s.graph, list);
    for (const n of made.nodes) { if (n.frame && !made.nodes.some((m) => m.id === n.frame)) delete n.frame; n.x += host.x; n.y += host.y; }
    up.nodes.push(...made.nodes); up.links.push(...made.links);
    if (p.type === 'MOVE') removeNodes(s.graph, list);
    goTo(ctx, s, s.path.slice(0, -1));
    pick(doc, up, made.nodes); setActive(doc, made.nodes.at(-1));
    return true;
  }, { key: 'P', picked: true, poll: (ctx) => Boolean(spaceOf(ctx)?.path.length) });
  op('group_ungroup', 'Ungroup', '그룹 풀기', 'ungroup', [], (s, p, ctx) => {
    const list = pickedNodes(ctx.doc, s.graph).filter((n) => n.type === 'GROUP' && n.group);
    const had = new Set(s.graph.nodes.map((n) => n.id));
    let done = 0;
    for (const n of list) if (ungroup(s.graph, n.id)) done++;
    if (!done) return false;
    const freed = s.graph.nodes.filter((n) => !had.has(n.id));
    pick(ctx.doc, s.graph, freed); if (freed.length) setActive(ctx.doc, freed.at(-1));
    return true;
  }, { key: 'Alt+G', picked: true });
  op('default_group_width_set', 'Set Default Group Node Width', '그룹 노드의 기본 폭으로', 'tool-scale', [], (s, p, ctx) => {
    const host = s.hosts.at(-1) ?? groupHere(s, ctx);
    if (!host || (host.width ?? 0) === (host.group.width ?? 0)) return false;
    if (host.width) host.group.width = host.width; else delete host.group.width;
    syncGroupInstances(ctx.doc, host.group);
    return true;
  });

  // put in a tree
  op('add_empty_group', 'Add Empty Group', '빈 그룹 추가', 'group', at.props, (s, p, ctx) => {
    const group = emptyGroup(ctx.doc, s.kind, 'NodeGroup');
    ctx.doc.nodeGroups = [...(ctx.doc.nodeGroups ?? []), structuredClone(group)];
    return at.put(ctx, s, p, (place) => addGroupNode(s, group, place));
  });
  const named = (list, name) => (name ? list.find((g) => g.id === name || g.name === name) : list.at(-1));
  op('add_group', 'Add Node Group', '노드 그룹 추가', 'group', [given('name'), given('session_uid', 0), given('show_datablock_in_node', true), ...at.props], (s, p, ctx) => {
    const group = named(groupsFor(s), p.name);
    return Boolean(group) && at.put(ctx, s, p, (place) => { const n = addGroupNode(s, group, place); if (!p.show_datablock_in_node) n.hideOptions = true; return n; });
  }, { poll: (ctx) => { const s = spaceOf(ctx); return Boolean(s) && groupsFor(s).length > 0; } });
  op('add_group_asset', 'Add Node Group Asset', '애셋 노드 그룹 추가', 'library', [given('asset_library_type', 'LOCAL'), given('asset_library_identifier'), given('relative_asset_identifier'), ...at.props], (s, p, ctx) => {
    const marked = groupsFor(s).filter((g) => g.asset);
    const group = named(marked, String(p.relative_asset_identifier ?? '').split(/[\\/]/).at(-1)) ?? (p.relative_asset_identifier ? null : marked.at(-1));
    return Boolean(group) && at.put(ctx, s, p, (place) => addGroupNode(s, group, place));
  }, { poll: (ctx) => { const s = spaceOf(ctx); return Boolean(s) && groupsFor(s).some((g) => g.asset); } });
  op('group_asset_mark', 'Mark Group as Asset', '그룹을 애셋으로 표시', 'library', [given('name'), bool('use', 'Asset', '애셋', true)], (s, p, ctx) => {
    const group = (ctx.doc.nodeGroups ?? []).find((g) => g.id === p.name || g.name === p.name) ?? groupHere(s, ctx)?.group ?? s.hosts.at(-1)?.group;
    if (!group || Boolean(group.asset) === p.use) return false;
    if (p.use) group.asset = { description: '' }; else delete group.asset;
    syncGroupInstances(ctx.doc, group);
    return true;
  });
  op('add_group_input_node', 'Add Group Input Node', '그룹 입력 노드 추가', 'import', [given('socket_identifier'), given('panel_identifier', 0), ...at.props], (s, p, ctx) => {
    const host = s.hosts.at(-1)?.group;
    const type = host ? 'NG_INPUT' : s.kind === 'GEOMETRY' ? 'GROUP_INPUT' : null;
    if (!type) return false;
    const sockets = host?.inputs ?? s.graph.interface?.inputs ?? s.graph.nodes.find((n) => n.type === 'GROUP_INPUT')?.sockets ?? [{ name: 'Geometry', type: 'GEOMETRY' }];
    const face = s.graph.interface ?? { inputs: sockets, outputs: [] };
    let keep = null;
    if (p.socket_identifier) keep = sockets.filter((x) => x.name === p.socket_identifier);
    else if (p.panel_identifier) { const inside = new Set([p.panel_identifier]); for (const x of shownFace(face)) if (x.kind === 'PANEL' && inside.has(x.item.parent)) inside.add(x.item.id); keep = sockets.filter((x) => inside.has(x.panel)); }
    if (keep && !keep.length) return false;
    return at.put(ctx, s, p, (place) => {
      const n = createNode(type, place.x, place.y);
      n.sockets = structuredClone(sockets);
      if (keep) n.hiddenSockets = { in: [], out: sockets.filter((x) => !keep.includes(x)).map((x) => x.name) };
      s.graph.nodes.push(n);
      return n;
    });
  });

  // trees of their own
  op('new_node_tree', 'New Node Tree', '새 노드 트리', 'ed-node', [choice('type', 'Tree Type', '트리 종류', 'SHADER', KINDS), text('name', 'Name', '이름', 'NodeTree')], (s, p, ctx) => {
    // A kind of tree an add-on made: an empty one, shown in the editor.
    if (isCustomTree(p.type)) {
      newCustomTree(ctx.doc, p.type, p.name && p.name !== 'NodeTree' ? p.name : null);
      const state = ctx.nodeSpace?.state;
      if (state) { state.tree = p.type; delete state.group; state.groupPath = []; }
      return true;
    }
    const geo = [{ name: 'Geometry', type: 'GEOMETRY' }];
    const group = emptyGroup(ctx.doc, p.type, p.name || 'NodeTree', p.type === 'GEOMETRY' ? { inputs: geo, outputs: geo } : undefined);
    if (p.type === 'GEOMETRY') group.graph.links.push({ from: group.graph.nodes[0].id, out: 'Geometry', to: group.graph.nodes[1].id, in: 'Geometry' });
    ctx.doc.nodeGroups = [...(ctx.doc.nodeGroups ?? []), group];
    return true;
  }, { anywhere: true });
  const onObject = (ctx) => ctx.doc.mode === 'OBJECT' && Array.isArray(activeObject(ctx.doc)?.modifiers) && !['CAMERA', 'LIGHT', 'EMPTY', 'ARMATURE', 'SPEAKER'].includes(activeObject(ctx.doc).type);
  const modOp = (id, en, ko, exec, poll) => register({ id: `node.${id}`, en, ko, icon: 'mod-nodes', poll, exec });
  modOp('new_geometry_nodes_modifier', 'New Geometry Node Modifier', '새 지오메트리 노드 모디파이어', (ctx) => { treeModifier(ctx.doc); }, onObject);
  modOp('new_geometry_node_group_assign', 'Assign New Geometry Node Group', '새 지오메트리 노드 그룹 지정', (ctx) => {
    const obj = activeObject(ctx.doc);
    const mod = obj.modifiers.find((m) => m.type === 'NODES' && m.name === obj.activeModifier) ?? obj.modifiers.find((m) => m.type === 'NODES');
    if (!mod) { treeModifier(ctx.doc); return; }
    mod.graph = defaultGeometryGraph(); placeEnds(mod.graph);
    delete mod.inputs; delete mod.bakes;
  }, onObject);
}
