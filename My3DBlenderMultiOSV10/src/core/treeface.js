// What goes into a group (or a modifier's tree) and comes out: its sockets in order, the panels they stand in, and the operators that change them.
//   face = { inputs, outputs, panels: [{ id, name, parent, closed, description }], active }; a socket's `panel` is the id of the one it is in,
//   `panelToggle` makes a Boolean the switch in its panel's head, `active` is a place in the list as it is shown.
import { INTERFACE_TYPES, addSocket, changeSocket, interfaceOf, removeSocket, syncInterface } from './gn/items.js';
import { typeOf } from './gn/sockets.js';
import { syncGroupInstances } from './nodes.js';
import { choice, freeName, given } from './opprops.js';
import { everyTree, spaceOf } from './treespace.js';

const panelsOf = (face) => face.panels ?? [];
/** The list as it is shown: at each level what comes out, what goes in, then the panels with what is in them. [{ kind, side, at, item, depth, parent }] */
export function shownFace(face) {
  const out = [];
  const level = (parent, depth) => {
    const here = (side, kind) => face[side].forEach((item, at) => { if ((item.panel ?? null) === parent) out.push({ kind, side, at, item, depth, parent }); });
    here('outputs', 'OUTPUT'); here('inputs', 'INPUT');
    for (const panel of panelsOf(face)) if ((panel.parent ?? null) === parent && depth < 32) { out.push({ kind: 'PANEL', at: panelsOf(face).indexOf(panel), item: panel, depth, parent }); level(panel.id, depth + 1); }
  };
  level(null, 0);
  return out;
}
const placeOf = (face, item) => shownFace(face).findIndex((x) => x.item === item);
export const activeItem = (face) => shownFace(face)[face.active ?? -1] ?? null;

/** A group's panels with their sockets on one side, for a node's body: [{ panel: null | panel, sockets, toggle }]. */
export function panelRows(face, sockets) {
  const rows = [{ panel: null, depth: 0, toggle: null, sockets: sockets.filter((s) => !panelsOf(face).some((x) => x.id === s.panel)) }];
  const inside = (parent, depth) => { for (const panel of panelsOf(face)) if ((panel.parent ?? null) === parent && depth < 32) { const own = sockets.filter((s) => s.panel === panel.id); rows.push({ panel, depth, toggle: own.find((s) => s.panelToggle) ?? null, sockets: own.filter((s) => !s.panelToggle) }); inside(panel.id, depth + 1); } };
  inside(null, 0);
  return rows;
}

/** What an operator on the sockets works on: { doc, graph, group (null for a modifier's own tree), face, modifiers }. */
export function faceSpace(ctx, p, graphOf) {
  const { doc } = ctx;
  const named = p.group && (doc.nodeGroups ?? []).find((g) => g.id === p.group || g.name === p.group);
  const space = !named && !p.modifier_name && !(p.index >= 0) ? spaceOf(ctx) : null;
  const group = named || space?.hosts.at(-1)?.group || null;
  const graph = group?.graph ?? (space?.kind === 'GEOMETRY' ? space.graph : null) ?? graphOf?.(ctx, p);
  if (!graph) return null;
  if (group) {
    const { panels, active } = graph.interface ?? {};
    graph.interface = { ...(panels ? { panels } : {}), ...(active === undefined ? {} : { active }), inputs: structuredClone(group.inputs ?? []), outputs: structuredClone(group.outputs ?? []) };
  }
  const modifiers = group ? [] : doc.objects.flatMap((o) => (o.modifiers ?? []).filter((m) => m.graph === graph));
  return { doc, graph, group, face: group ? graph.interface : syncInterface(graph), modifiers, space };
}
/** Sockets stand in the lists in the order they are shown. */
function arrange(face) {
  const order = shownFace(face);
  for (const side of ['inputs', 'outputs']) { const of = order.filter((x) => x.side === side).map((x) => x.item); face[side] = [...of, ...face[side].filter((s) => !of.includes(s))]; }
}
/** After a change: the tree's ends, the group and all its uses have it too. `names`: { inputs: Map(old → new or null), outputs }. */
export function settleFace(at, names = {}) {
  const { doc, graph, group } = at;
  arrange(graph.interface); const { engine } = graph; syncInterface(graph); if (graph.kind !== 'GEOMETRY' && engine === undefined) delete graph.engine;
  if (!group) return;
  group.inputs = structuredClone(graph.interface.inputs); group.outputs = structuredClone(graph.interface.outputs);
  for (const [tree] of everyTree(doc)) {
    const uses = new Set(tree.nodes.filter((n) => n.type === 'GROUP' && n.group?.id === group.id).map((n) => n.id)); if (!uses.size) continue;
    const follow = (map, end, socket) => { if (!map?.size) return; tree.links = tree.links.filter((l) => { if (!uses.has(l[end]) || !map.has(l[socket])) return true; const to = map.get(l[socket]); if (to === null) return false; l[socket] = to; return true; }); };
    follow(names.inputs, 'to', 'in'); follow(names.outputs, 'from', 'out');
    for (const n of tree.nodes) if (uses.has(n.id) && n.values) for (const [old, now] of names.inputs ?? []) if (old in n.values) { if (now !== null) n.values[now] = n.values[old]; delete n.values[old]; }
  }
  syncGroupInstances(doc, group);
  for (const host of [...(at.space?.hosts.slice(0, -1) ?? [])].reverse()) syncGroupInstances(doc, host.group);
}
const ids = (face) => new Set(panelsOf(face).map((x) => x.id));
const freshPanel = (face) => { for (let i = 1; ; i++) if (!ids(face).has(i)) return i; };
/** Where something new goes: beside what is active, in its panel, or in the panel that is active. */
const homeOf = (face) => { const on = activeItem(face); return on ? (on.kind === 'PANEL' ? { panel: on.item.id } : { panel: on.item.panel ?? null, after: on.item }) : { panel: null }; };
const putAfter = (list, item, after) => { const i = list.indexOf(item); if (after && list.includes(after)) { list.splice(i, 1); list.splice(list.indexOf(after) + 1, 0, item); } };

export function newPanel(at, name = 'Panel', parent = null, after = null) {
  const { face } = at; const panels = (face.panels ??= []); const panel = { id: freshPanel(face), name, ...(parent ? { parent } : {}) };
  panels.push(panel); putAfter(panels, panel, after); return panel;
}
export function newSocket(at, side, type, name) {
  const { face } = at; const home = homeOf(face); const socket = addSocket(at.graph, side, type, name);
  if (home.panel != null) { socket.panel = home.panel; if (home.after?.panelToggle) delete socket.panelToggle; }
  putAfter(face[side], socket, home.after); arrange(face); face.active = placeOf(face, socket); return socket;
}
/** Takes the active item away, or the one given: a panel's content goes up into what the panel was in. */
export function dropItem(at, entry) {
  const { face, graph } = at; if (!entry) return null;
  const names = { inputs: new Map(), outputs: new Map() };
  if (entry.kind === 'PANEL') {
    const up = entry.item.parent ?? null; face.panels = panelsOf(face).filter((x) => x !== entry.item);
    for (const s of [...face.inputs, ...face.outputs]) if (s.panel === entry.item.id) { if (up) s.panel = up; else delete s.panel; if (s.panelToggle) delete s.panelToggle; }
    for (const x of face.panels) if (x.parent === entry.item.id) { if (up) x.parent = up; else delete x.parent; }
  } else { removeSocket(graph, entry.side, face[entry.side].indexOf(entry.item)); names[entry.side].set(entry.item.name, null); }
  face.active = Math.max(-1, Math.min((face.active ?? 0) - (face.active > 0 ? 1 : 0), shownFace(face).length - 1));
  return names;
}
export function copyItem(at, entry) {
  const { face } = at; const taken = (side) => face[side].map((s) => s.name);
  const copySocket = (side, s, panel) => { const made = { ...structuredClone(s), name: freeName(taken(side), s.name) }; delete made.panelToggle; if (panel !== undefined) made.panel = panel; face[side].push(made); return made; };
  if (entry.kind !== 'PANEL') { const made = copySocket(entry.side, entry.item); putAfter(face[entry.side], made, entry.item); face.active = placeOf(face, made); return true; }
  const copyPanel = (panel, parent, after) => {
    const made = { ...structuredClone(panel), id: freshPanel(face) }; if (parent) made.parent = parent; else delete made.parent;
    const own = panelsOf(face).filter((x) => x.parent === panel.id); face.panels.push(made); if (after) putAfter(face.panels, made, after);
    for (const side of ['outputs', 'inputs']) for (const s of face[side].filter((x) => x.panel === panel.id)) { const c = copySocket(side, s, made.id); if (s.panelToggle) c.panelToggle = true; }
    for (const x of own) copyPanel(x, made.id); return made;
  };
  face.active = placeOf(face, copyPanel(entry.item, entry.item.parent, entry.item)); return true;
}
/** Renames a socket or a panel, or changes what else is set on it. */
export function setItem(at, entry, change) {
  const { face, graph, group, modifiers } = at; if (!entry) return null; const names = { inputs: new Map(), outputs: new Map() };
  if (entry.kind === 'PANEL') { for (const k of ['name', 'closed', 'description']) if (k in change) entry.item[k] = change[k]; return names; }
  const before = entry.item.name; const { side } = entry; changeSocket(graph, side, face[side].indexOf(entry.item), change, group ? [] : modifiers);
  if ('shown' in change) { if (change.shown) delete entry.item.hidden; else entry.item.hidden = true; }
  if (entry.item.name !== before) names[side].set(before, entry.item.name); return names;
}
/** Moves an item to another place of the list as it is shown; a panel takes what is put in it. */
export function moveItemTo(at, entry, to) {
  const { face } = at; const shown = shownFace(face); const from = shown.findIndex((x) => x.item === entry.item); const there = shown[Math.max(0, Math.min(shown.length - 1, to))];
  if (from < 0 || !there || there.item === entry.item) return false;
  const down = to > from;
  if (entry.kind === 'PANEL') {
    let up = there.kind === 'PANEL' ? there.item.parent ?? null : there.item.panel ?? null;
    for (let id = up, k = 0; id != null && k < 33; k++) { if (id === entry.item.id) return false; id = panelsOf(face).find((x) => x.id === id)?.parent ?? null; }
    const list = face.panels; list.splice(list.indexOf(entry.item), 1); const beside = there.kind === 'PANEL' ? there.item : null; list.splice(beside ? list.indexOf(beside) + (down ? 1 : 0) : list.length, 0, entry.item);
    if (up) entry.item.parent = up; else delete entry.item.parent;
  } else {
    // Onto a panel's head from above: into it, first; from below: out of it, last of what is above.
    const panel = there.kind === 'PANEL' ? (down ? there.item.id : there.item.parent ?? null) : there.item.panel ?? null; const list = face[entry.side]; const was = list.indexOf(entry.item);
    if (panel !== (entry.item.panel ?? null)) delete entry.item.panelToggle;
    list.splice(was, 1); const at2 = there.side === entry.side ? list.indexOf(there.item) + (down ? 1 : 0) : there.kind === 'PANEL' && down ? 0 : was; list.splice(at2, 0, entry.item);
    if (panel) entry.item.panel = panel; else delete entry.item.panel;
  }
  arrange(face); face.active = placeOf(face, entry.item); return true;
}

export const faceNow = (ctx) => { const space = spaceOf(ctx); const graph = space?.graph; return graph && (space.hosts.length || space.kind === 'GEOMETRY') ? graph.interface ?? (space.hosts.length ? { inputs: space.hosts.at(-1).group.inputs, outputs: space.hosts.at(-1).group.outputs } : interfaceOf(graph)) : null; };

export function registerFaceOps(register, { graphOf, MOD, poll }) {
  const side = choice('in_out', 'Input/Output', '입력/출력', 'INPUT', ['INPUT', 'OUTPUT']); const item = given('item', null, 'int'); const place = given('active', -1);
  const usable = (ctx) => Boolean(faceNow(ctx)) || poll(ctx);
  const op = (id, en, ko, icon, props, fn) => register({ id: `node.interface_item_${id}`, en, ko, icon, poll: usable, props: [...props, ...MOD, given('group')], exec: (ctx, p) => {
    const at = faceSpace(ctx, p, graphOf); const names = at && fn(at, p); if (!names) return 'CANCELLED';
    settleFace(at, names === true ? {} : names); return undefined;
  } });
  /** The one meant: a place among the inputs or outputs, a place in the whole list, or the active one. */
  const which = (at, p) => { const list = shownFace(at.face); return (p.active >= 0 ? list[p.active] : p.item == null && at.face.active >= 0 ? list[at.face.active] : list.find((x) => x.side === (p.in_out === 'OUTPUT' ? 'outputs' : 'inputs') && x.at === (p.item ?? 0))) ?? null; };
  op('new', 'New Tree Socket', '트리 소켓 추가', 'add', [choice('item_type', 'Item Type', '항목 종류', '', ['', 'INPUT', 'OUTPUT', 'PANEL']), side, choice('socket_type', 'Type', '종류', 'FLOAT', INTERFACE_TYPES.concat('SHADER')), given('name')], (at, p) => {
    if (p.item_type === 'PANEL') { const home = homeOf(at.face); const on = activeItem(at.face); const made = newPanel(at, p.name || 'Panel', on?.kind === 'PANEL' ? on.item.id : home.panel, null); at.face.active = placeOf(at.face, made); return true; }
    const s = (p.item_type || p.in_out) === 'OUTPUT' ? 'outputs' : 'inputs'; if (!p.item_type) { const made = addSocket(at.graph, s, p.socket_type, p.name); at.face.active = placeOf(at.face, made); return true; }
    newSocket(at, s, p.socket_type, p.name || 'Socket'); return true;
  });
  op('remove', 'Remove Tree Socket', '트리 소켓 제거', 'delete', [side, item, place], (at, p) => dropItem(at, which(at, p)));
  op('duplicate', 'Duplicate Item', '항목 복제', 'duplicate', [side, item, place], (at, p) => { const it = which(at, p); return it && copyItem(at, it); });
  op('move', 'Move Tree Socket', '트리 소켓 이동', 'down', [side, item, place, given('to', 0)], (at, p) => {
    const it = which(at, p); if (!it) return false;
    // From a place among the inputs or outputs `to` counts those too; else it is a place in the whole list.
    if (p.item == null) return moveItemTo(at, it, p.to);
    const list = at.face[it.side]; const there = list[p.to]; return there ? moveItemTo(at, it, shownFace(at.face).findIndex((x) => x.item === there)) : false;
  });
  op('rename', 'Rename Tree Socket', '트리 소켓 이름 바꾸기', 'text', [side, item, place, given('name')], (at, p) => p.name && setItem(at, which(at, p), { name: p.name }));
  op('make_panel_toggle', 'Make Panel Toggle', '패널 켜기·끄기로 만들기', 'check', [side, item, place], (at, p) => {
    const it = which(at, p); const panel = it && panelsOf(at.face).find((x) => x.id === it.item.panel);
    if (!panel || it.side !== 'inputs' || typeOf(it.item.type) !== 'BOOLEAN' || at.face.inputs.some((s) => s.panel === panel.id && s.panelToggle)) return false;
    it.item.panelToggle = true; const list = at.face.inputs; list.splice(list.indexOf(it.item), 1); const first = list.findIndex((s) => s.panel === panel.id); list.splice(first < 0 ? list.length : first, 0, it.item);
    const names = it.item.name === panel.name ? true : setItem(at, it, { name: panel.name }); at.face.active = placeOf(at.face, panel); return names;
  });
  op('unlink_panel_toggle', 'Unlink Panel Toggle', '패널 켜기·끄기 풀기', 'close', [side, item, place], (at, p) => {
    const it = which(at, p); const id = it?.kind === 'PANEL' ? it.item.id : it?.item.panel; const socket = id != null && at.face.inputs.find((s) => s.panel === id && s.panelToggle); if (!socket) return false;
    delete socket.panelToggle; at.face.active = placeOf(at.face, socket); return true;
  });
}
