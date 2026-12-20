// Operators of geometry trees: bakes and simulation caches, a tree run as a tool on what is being edited, its sockets, and the entries its nodes keep.
import { GEOMETRY_TYPES, activeObject, evaluatedMesh, selectedObjects, setFrame, worldMatrix } from '../doc.js';
import { createNode, defaultGeometryGraph, allGraphs } from '../nodes.js';
import { bool, freeName, given, int, text } from '../opprops.js';
import { partOf, storePart } from '../haircurves.js';
import { bakeDefaults, bakeables, bakeFile, bakeFiles, deleteBake, framesOf, isBaked, linkBake, makeBakes, packBake, packFromDisk, unpacked } from './bakes.js';
import { runTree } from './eval.js';
import { fromAppMesh, setOf, toAppMesh, withAttr, attrOf } from './geometry.js';
import { addItem, addZone, interfaceOf, ITEM_LISTS, itemOp, listsOf, moveItem, removeItem, ZONES } from './items.js';
import { registerFaceOps } from '../treeface.js';
import { activeNode, pick, setActive, settleGroups, spaceOf } from '../treespace.js';
import { realizeSet } from './realize.js';
import { drawnData, isTree, objectSet, resetStates } from './scene.js';
import { quatOfEuler } from './types.js';

// ─────────────── bakes
/** A bake's settings, made when they are first needed. */
export const bakeOf = (mod, path) => ((mod.bakes ??= {})[path] ??= bakeDefaults());
/** The frames a bake goes over. */
export const bakeRange = (doc, bake) => (bake.custom ? [bake.start, bake.end] : [doc.frameStart, doc.frameEnd]);
const shows = (obj) => (GEOMETRY_TYPES.has(obj.type) ? (doc) => evaluatedMesh(doc, obj, { apart: {} }) : obj.type === 'GPENCIL' ? (doc) => drawnData(doc, obj) : (doc) => objectSet(doc, obj));

/**
 * Bakes nodes of one modifier, frame by frame: yields how far it is, and gives the files of those that go to disk: [[path, bytes]].
 * `fileOfDisk` false keeps everything in the document, where nothing can be written.
 */
export function* bakeNodes(doc, obj, mod, paths, { disk = true } = {}) {
  const back = doc.frame; const bakes = paths.map((p) => bakeOf(mod, p)); const ranges = bakes.map((b) => bakeRange(doc, b));
  const range = [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))]; const show = shows(obj); const was = [mod.show, obj.modifiers]; const files = [];
  mod.show = true; resetStates(mod);
  try {
    const made = yield* makeBakes({ modifier: mod, paths, range, stillFrame: back, goTo: (frame) => { setFrame(doc, frame); show(doc); } });
    paths.forEach((p, i) => {
      const own = bakes[i]; const [from, to] = own.mode === 'STILL' ? [-Infinity, Infinity] : ranges[i]; const frames = Object.fromEntries(Object.entries(made[p]).filter(([f]) => f >= from && f <= to));
      if (!Object.keys(frames).length) return;
      if (disk && own.target === 'DISK' && own.directory) { files.push(...bakeFiles(own, p, frames)); linkBake(mod, p, frames); } else packBake(mod, p, frames);
    });
  } finally { if (was[0] === undefined) delete mod.show; else [mod.show] = was; setFrame(doc, back); resetStates(mod); }
  return files;
}

const nodesMods = (o) => (o?.modifiers ?? []).filter(isTree);
/** The modifier an operator means: by name, by its place, or the active or last one with a tree. */
function modOf(ctx, p) {
  const o = activeObject(ctx.doc); const list = nodesMods(o);
  return (p.modifier_name ? list.find((m) => m.name === p.modifier_name) : p.index >= 0 ? list.find((m) => m === o.modifiers[p.index]) : list.find((m) => m.name === o?.activeModifier)) ?? (p.modifier_name || p.index >= 0 ? null : list.at(-1)) ?? null;
}
const MOD = [given('modifier_name'), given('index', -1)];
const PATH = [...MOD, given('path')];
const anyTree = (ctx) => nodesMods(activeObject(ctx.doc)).length > 0;
const anyBakeable = (ctx) => nodesMods(activeObject(ctx.doc)).some((m) => bakeables(m.graph).length);

/** Goes through generators one after another, with whatever the program has to show how far it is (ctx.work), or at once. */
function work(ctx, title, jobs, after) {
  const all = (function* () { const files = []; for (let i = 0; i < jobs.length; i++) { const g = jobs[i](); for (let r = g.next(); ; r = g.next()) { if (r.done) { files.push(...(r.value ?? [])); break; } yield (i + r.value) / jobs.length; } } return files; }());
  if (ctx.work) { ctx.work(title, all, after); return undefined; }
  let r = all.next(); while (!r.done) r = all.next(); after?.(r.value); return undefined;
}

export function registerTreeOps(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id, en, ko, icon: 'mod-nodes', props, exec, ...more });
  const quiet = { undo: false };
  const save = (ctx) => (files) => { if (files.length) ctx.writeFiles?.(files); };
  const disk = (ctx) => !ctx.work || Boolean(ctx.writeFiles);

  op('object.geometry_node_bake_single', 'Bake Geometry Node', '지오메트리 노드 베이크', PATH, (ctx, p) => {
    const mod = modOf(ctx, p); const there = mod ? bakeables(mod.graph).map((b) => b.path) : []; const paths = p.path ? there.filter((x) => x === p.path) : there; if (!paths.length) return 'CANCELLED';
    return work(ctx, ['Baking geometry nodes', '지오메트리 노드 베이크 중'], paths.map((x) => () => bakeNodes(ctx.doc, activeObject(ctx.doc), mod, [x], { disk: disk(ctx) })), save(ctx));
  }, { ...quiet, icon: 'render', poll: anyBakeable });
  op('object.geometry_node_bake_delete_single', 'Delete Geometry Node Bake', '지오메트리 노드 베이크 지우기', PATH, (ctx, p) => {
    const mod = modOf(ctx, p); const paths = Object.keys(mod?.bakes ?? {}).filter((x) => (!p.path || x === p.path) && isBaked(mod.bakes[x])); if (!paths.length) return 'CANCELLED';
    const files = paths.flatMap((x) => deleteBake(mod, x)); if (files.length) ctx.removeFiles?.(files); return undefined;
  }, { icon: 'delete', poll: anyTree });
  op('object.geometry_node_bake_pack_single', 'Pack Geometry Node Bake', '베이크를 프로젝트에 포함', PATH, (ctx, p) => {
    const mod = modOf(ctx, p); const bake = mod?.bakes?.[p.path]; if (!isBaked(bake) || !Array.isArray(bake.frames)) return 'CANCELLED';
    if (ctx.readFiles) { ctx.readFiles(framesOf(bake).map((f) => bakeFile(bake, p.path, f)), () => packFromDisk(mod, p.path, ctx.doc)); return undefined; }
    packFromDisk(mod, p.path, ctx.doc); return undefined;
  }, { ...quiet, icon: 'lock', poll: anyTree });
  op('object.geometry_node_bake_unpack_single', 'Unpack Geometry Node Bake', '베이크를 파일로 꺼내기', PATH, (ctx, p) => {
    const mod = modOf(ctx, p); const bake = mod?.bakes?.[p.path]; if (!isBaked(bake) || Array.isArray(bake.frames) || !bake.directory || (ctx.work && !ctx.writeFiles)) return 'CANCELLED';
    const frames = unpacked(bake); ctx.writeFiles?.(bakeFiles(bake, p.path, frames)); linkBake(mod, p.path, frames); return undefined;
  }, { ...quiet, icon: 'unlock', poll: anyTree });

  const which = bool('selected', 'Selected', '선택한 것', true);
  const owners = (ctx, p) => (p.selected ? selectedObjects(ctx.doc) : ctx.doc.objects).flatMap((o) => nodesMods(o).map((mod) => ({ o, mod, paths: bakeables(mod.graph).filter((b) => b.kind === 'SIMULATION').map((b) => b.path) }))).filter((x) => x.paths.length);
  const anySim = (ctx) => owners(ctx, { selected: false }).length > 0;
  op('object.simulation_nodes_cache_bake', 'Bake Simulation', '시뮬레이션 베이크', [which], (ctx, p) => {
    const list = owners(ctx, p); if (!list.length) return 'CANCELLED';
    return work(ctx, ['Baking the simulation', '시뮬레이션 베이크 중'], list.map(({ o, mod, paths }) => () => bakeNodes(ctx.doc, o, mod, paths, { disk: disk(ctx) })), save(ctx));
  }, { ...quiet, icon: 'physics', poll: anySim });
  op('object.simulation_nodes_cache_delete', 'Delete Cached Simulation', '시뮬레이션 캐시 지우기', [which], (ctx, p) => {
    const list = owners(ctx, p); if (!list.length) return 'CANCELLED'; const files = [];
    for (const { mod, paths } of list) { resetStates(mod); for (const x of paths) files.push(...deleteBake(mod, x)); } if (files.length) ctx.removeFiles?.(files); return undefined;
  }, { icon: 'delete', poll: anySim });
  op('object.simulation_nodes_cache_calculate_to_frame', 'Calculate Simulation to Frame', '현재 프레임까지 시뮬레이션 계산', [which], (ctx, p) => {
    const list = owners(ctx, p).filter(({ mod, paths }) => paths.some((x) => !isBaked(mod.bakes?.[x]))); if (!list.length) return 'CANCELLED'; const { doc } = ctx; const back = doc.frame;
    return work(ctx, ['Calculating the simulation', '시뮬레이션 계산 중'], [function* () {
      for (const { mod } of list) resetStates(mod); const show = list.map(({ o }) => shows(o));
      try { for (let f = doc.frameStart; f <= back; f++) { setFrame(doc, f); for (const s of show) s(doc); yield (f - doc.frameStart + 1) / (back - doc.frameStart + 1); } } finally { setFrame(doc, back); }
      return [];
    }]);
  }, { ...quiet, icon: 'physics', poll: anySim });

  // ─────────────── the sockets of a tree
  const graphOf = (ctx, p) => (p.group ? (ctx.doc.nodeGroups ?? []).find((g) => g.id === p.group || g.name === p.group)?.graph : modOf(ctx, p)?.graph) ?? activeObject(ctx.doc)?.modifiers?.find((m) => m.type === 'NODES' && (!p.modifier_name || m.name === p.modifier_name))?.graph ?? null;
  const hasGraph = (ctx) => Boolean(activeObject(ctx.doc)?.modifiers?.some((m) => m.type === 'NODES')) || (ctx.doc.nodeGroups ?? []).some((g) => g.graph?.kind === 'GEOMETRY');
  registerFaceOps(register, { graphOf, MOD, poll: hasGraph });

  // ─────────────── the entries nodes keep. A node is named by its id, wherever its tree is.
  const everyTree = function* (graph) { yield graph; for (const n of graph.nodes) if (n.type === 'GROUP' && n.group?.graph) yield* everyTree(n.group.graph); };
  const nodeOf = (ctx, id) => { const here = spaceOf(ctx)?.graph; const own = here?.nodes.find((n) => n.id === id); if (own) return { graph: here, node: own }; for (const top of [...allGraphs(ctx.doc), ...(ctx.doc.nodeGroups ?? []).map((g) => g.graph).filter(Boolean)]) for (const graph of everyTree(top)) { const node = graph.nodes.find((n) => n.id === id); if (node) return { graph, node }; } return null; };
  const seen = new Set();
  for (const [type, lists] of Object.entries(ITEM_LISTS)) for (const list of lists) {
    const name = itemOp(type, list);
    if (seen.has(name)) continue; seen.add(name);
    const one = (id, en, ko, icon, props, fn) => op(`node.${name}_${id}`, `${en}: ${list.en}`, `${ko}: ${list.ko}`, [given('node'), ...props], (ctx, p) => {
      const space = spaceOf(ctx); const found = nodeOf(ctx, p.node || (space && activeNode(ctx.doc, space.graph)?.id)); if (!found || !listsOf(found.graph, found.node).lists.some((l) => l.key === list.key) || !fn(found.graph, found.node, p)) return 'CANCELLED';
      if (space?.graph === found.graph) settleGroups(space); return undefined;
    }, { icon });
    one('add', 'Add Item', '항목 추가', 'add', [given('item_type'), given('name')], (graph, node, p) => addItem(graph, node, list.key, { type: p.item_type || null, name: p.name }) !== null);
    one('remove', 'Remove Item', '항목 제거', 'delete', [given('item', 0)], (graph, node, p) => removeItem(graph, node, list.key, p.item));
    if (!list.counted) one('move', 'Move Item', '항목 이동', 'down', [given('item', 0), given('to', 0)], (graph, node, p) => moveItem(graph, node, list.key, p.item, p.to));
  }
  for (const [kind, id, en, ko] of [['REPEAT', 'add_repeat_zone', 'Add Repeat Zone', '반복 영역 추가'], ['SIMULATION', 'add_simulation_zone', 'Add Simulation Zone', '시뮬레이션 영역 추가'], ['FOREACH_GEOMETRY_ELEMENT', 'add_foreach_geometry_element_zone', 'Add For Each Geometry Element Zone', '요소마다 영역 추가'], ['CLOSURE', 'add_closure_zone', 'Add Closure Zone', '클로저 영역 추가']]) {
    op(`node.${id}`, en, ko, [given('x', 0, 'number'), given('y', 0, 'number'), ...MOD, given('group')], (ctx, p) => {
      const space = !p.group && !p.modifier_name ? spaceOf(ctx) : null; const here = space?.kind === 'GEOMETRY' ? space.graph : null; const graph = here ?? graphOf(ctx, p); if (!graph || !ZONES[kind]) return 'CANCELLED';
      const pair = addZone(graph, kind, p.x, p.y); graph.engine = 2; if (here) { pick(ctx.doc, graph, pair); setActive(ctx.doc, pair[0]); settleGroups(space); } return undefined;
    }, { icon: 'add', poll: hasGraph });
  }

  // ─────────────── trees as tools
  op('node.new_geometry_node_group_tool', 'New Node Tool', '새 노드 도구', [text('name', 'Name', '이름', 'Tool')], (ctx, p) => {
    const { doc } = ctx; const graph = defaultGeometryGraph(); graph.tool = { modes: ['OBJECT', 'EDIT', 'SCULPT'], types: ['MESH', 'CURVES', 'POINTCLOUD'] };
    for (const n of graph.nodes) n.type = n.type === 'GROUP_INPUT' ? 'NG_INPUT' : 'NG_OUTPUT';
    const sockets = [{ name: 'Geometry', type: 'GEOMETRY' }]; for (const n of graph.nodes) n.sockets = structuredClone(sockets);
    doc.nodeGroups = [...(doc.nodeGroups ?? []), { id: createNode('NG_INPUT', 0, 0).id.replace(/^n/, 'grp'), name: freeName((doc.nodeGroups ?? []).map((g) => g.name), p.name || 'Tool'), graph, inputs: structuredClone(sockets), outputs: structuredClone(sockets) }]; return undefined;
  }, { icon: 'tool' });
  op('node.group_use_as_tool', 'Use Node Group as Tool', '노드 그룹을 도구로 쓰기', [given('name'), bool('use', 'Tool', '도구', true)], (ctx, p) => {
    const group = (ctx.doc.nodeGroups ?? []).find((g) => g.graph?.kind === 'GEOMETRY' && (!p.name || g.id === p.name || g.name === p.name)); if (!group) return 'CANCELLED';
    const set = (graph) => { if (p.use) graph.tool ??= { modes: ['OBJECT', 'EDIT', 'SCULPT'], types: ['MESH', 'CURVES', 'POINTCLOUD'] }; else delete graph.tool; }; set(group.graph);
    for (const top of allGraphs(ctx.doc)) for (const graph of everyTree(top)) for (const n of graph.nodes) if (n.group?.id === group.id) set(n.group.graph); return undefined;
  }, { icon: 'tool', poll: (ctx) => (ctx.doc.nodeGroups ?? []).some((g) => g.graph?.kind === 'GEOMETRY') });
  op('geometry.execute_node_group', 'Run Node Group', '노드 그룹 실행', [given('name'), given('inputs', null), given('mouse', null), given('region', null)], (ctx, p) => {
    const list = toolGroups(ctx.doc); const group = p.name ? list.find((g) => g.id === p.name || g.name === p.name) : list[0]; if (!group) return 'CANCELLED';
    return runTool(ctx, group, p) ? undefined : 'CANCELLED';
  }, { icon: 'tool', poll: (ctx) => toolGroups(ctx.doc).length > 0 });
  void int;
}

const KIND = { MESH: 'mesh', CURVES: 'curves', POINTCLOUD: 'points' };
const MODE = (doc) => (doc.mode === 'EDIT' ? 'EDIT' : doc.mode === 'SCULPT' ? 'SCULPT' : 'OBJECT');
/** Node groups that are tools and fit what is active now (`all`: every one). */
export function toolGroups(doc, all = false) {
  const o = activeObject(doc);
  return (doc.nodeGroups ?? []).filter((g) => g.graph?.kind === 'GEOMETRY' && g.graph.tool && (all || (o && KIND[o.type] && (g.graph.tool.types ?? ['MESH']).includes(o.type) && (g.graph.tool.modes ?? ['EDIT']).includes(MODE(doc)))));
}
/** A mesh with what is picked, masked and grouped in it as columns. */
function meshWithMarks(mesh, materials) {
  let part = fromAppMesh(mesh, materials); const { nv, nf, ne, edges } = part.topo; const flag = (n, list) => { const out = new Uint8Array(n); for (const i of list ?? []) if (i < n) out[i] = 1; return attrOf('x', 'BOOLEAN', out); };
  const verts = flag(nv, mesh.selV); part = withAttr(part, '.select_vert', { ...verts, domain: 'POINT' });
  const keys = new Set(mesh.selMode === 'edge' ? mesh.selE ?? [] : []); part = withAttr(part, '.select_edge', attrOf('EDGE', 'BOOLEAN', Uint8Array.from({ length: ne }, (_, e) => Number(keys.size ? keys.has(`${edges[e * 2]}_${edges[e * 2 + 1]}`) : verts.data[edges[e * 2]] && verts.data[edges[e * 2 + 1]]))));
  const picked = new Set(mesh.selF ?? []); part = withAttr(part, '.select_poly', attrOf('FACE', 'BOOLEAN', Uint8Array.from({ length: nf }, (_, f) => Number(picked.has(f) || (mesh.selMode !== 'face' && mesh.faces[f].every((v) => verts.data[v]))))));
  if (mesh.mask) part = withAttr(part, '.sculpt_mask', attrOf('POINT', 'VALUE', Float64Array.from({ length: nv }, (_, i) => mesh.mask[i] ?? 0)));
  if (mesh.faceSets) part = withAttr(part, '.sculpt_face_set', attrOf('FACE', 'INT', Int32Array.from({ length: nf }, (_, i) => mesh.faceSets[i] ?? 1)));
  return part;
}
/** The mesh a tool leaves, with the selection, mask and face sets it set. */
function meshOfMarks(part, before) {
  const out = toAppMesh(part); out.selMode = before.selMode ?? 'vert'; const on = (a) => (a ? Array.from(a.data.keys()).filter((i) => a.data[i]) : null); const v = part.attrs.get('.select_vert'); const e = part.attrs.get('.select_edge'); const f = part.attrs.get('.select_poly'); const { edges } = part.topo;
  if (v) { out.selV = on(v); const had = new Set(out.selV); out.selF = f ? on(f) : out.faces.map((x, i) => i).filter((i) => out.faces[i].every((q) => had.has(q))); } else if (e) { const list = on(e); out.selMode = 'edge'; out.selE = list.map((i) => `${edges[i * 2]}_${edges[i * 2 + 1]}`); out.selV = [...new Set(list.flatMap((i) => [edges[i * 2], edges[i * 2 + 1]]))]; const had = new Set(out.selV); out.selF = out.faces.map((x, i) => i).filter((i) => out.faces[i].every((q) => had.has(q))); } else if (f) { out.selMode = 'face'; out.selF = on(f); out.selV = [...new Set(out.selF.flatMap((i) => out.faces[i]))]; }
  if (v && out.selMode === 'edge') { const had = new Set(out.selV); out.selE = []; for (let i = 0; i < edges.length / 2; i++) if (e ? e.data[i] : had.has(edges[i * 2]) && had.has(edges[i * 2 + 1])) out.selE.push(`${edges[i * 2]}_${edges[i * 2 + 1]}`); }
  const mask = part.attrs.get('.sculpt_mask'); if (mask) out.mask = Array.from(mask.data); else delete out.mask;
  const sets = part.attrs.get('.sculpt_face_set'); if (sets) out.faceSets = Array.from(sets.data); else delete out.faceSets;
  return out;
}
/** Runs a group on the active object (every selected one of its kind in Object Mode) and puts what comes out in its data. */
export function runTool(ctx, group, { inputs = null, mouse = null, region = null } = {}) {
  const { doc } = ctx; const act = activeObject(doc); if (!act || !KIND[act.type]) return false;
  const face = interfaceOf({ ...group.graph, interface: group.graph.interface ?? { inputs: group.inputs ?? [], outputs: group.outputs ?? [] } });
  const graph = { ...group.graph, interface: face }; const given2 = { ...(group.graph.tool?.values ?? {}), ...(inputs ?? {}) };
  const list = doc.mode === 'OBJECT' ? [...new Set([act, ...selectedObjects(doc)])].filter((o) => o.type === act.type) : [act]; let done = 0; const turn = (doc.cursorRotation ?? [0, 0, 0]).map((a) => (a * Math.PI) / 180);
  for (const o of list) {
    const before = o.type === 'MESH' ? meshWithMarks(o.data, o.materials) : partOf(o); const last = (a) => a?.at?.(-1) ?? -1;
    const tool = { cursor: { location: [...(doc.cursor ?? [0, 0, 0])], rotation: quatOfEuler(turn) }, active: { POINT: o.data.activeVert ?? last(o.data.selV), EDGE: -1, FACE: o.data.activeFace ?? last(o.data.selF), LAYER: -1 }, mouse: mouse ?? ctx.pointer?.mouse ?? null, region: region ?? ctx.pointer?.region ?? null };
    if (o.type === 'MESH' && o.data.selE?.length) { const key = o.data.selE.at(-1); const { edges } = before.topo; for (let e = 0; e < edges.length / 2; e++) if (`${edges[e * 2]}_${edges[e * 2 + 1]}` === key) tool.active.EDGE = e; }
    const result = runTree(graph, setOf(before), { doc, frame: doc.frame, object: o, inputs: given2, materials: o.materials ?? [], tool, viewport: ctx.viewport?.() ?? null, world: (x) => Array.from(worldMatrix(doc, x).elements), setOfObject: (x) => objectSet(doc, x) });
    ctx.toolWarnings = result.run.warnings; if (result.run.warnings.length) ctx.report?.('WARNING', result.run.warnings.map((w) => w.message).join('\n'), result.run.warnings.map((w) => w.message).join('\n'));
    const part = (result.set.instances ? realizeSet(result.set) : result.set)[KIND[o.type]]; if (!part) continue;
    if (o.type === 'MESH') o.data = meshOfMarks(part, o.data); else storePart(o, part);
    if (part.materials?.length) o.materials = [...part.materials]; done++;
  }
  return done > 0;
}
