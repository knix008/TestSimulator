// Operators on modifiers and constraints, hooks and Subdivision Set. A modifier or constraint is named, as scripts do, or given by its place in the
// list, as the panels do; with neither it is the active one.
import { Vector3 } from 'three';
import { bonePoseMatrices } from './armature.js';
import { getPath, insertKey } from './anim.js';
import { renumberCurves } from './curverename.js';
import { CONSTRAINTS, GEOMETRY_TYPES, addObject, createConstraint, evaluatedArmature, evaluatedMesh, getObject, hookRest, selectOnly, selectedObjects, worldMatrix, worldPosition } from './doc.js';
import { createMesh } from './mesh.js';
import { MODIFIERS, createModifier } from './modifiers.js';
import { multiresTotal } from './multires.js';
import { addLink, createGroupNode, defaultGeometryGraph, makeGroup } from './nodes.js';
import { animatePath, setWorld } from './objectops.js';
import { bakeOcean } from './oceanbake.js';
import { active, bool, choice, freeName, given, hasActive, hasSelected, inEdit, int, meshActive } from './opprops.js';
import { particlesAt } from './physics.js';
import { solverInverse } from './trackconstraints.js';
import { addKey } from './vgroupops.js';

const CAN = (o) => Boolean(o && (GEOMETRY_TYPES.has(o.type) || o.type === 'VOLUME' || o.type === 'GPENCIL'));
/** Whether an object takes a kind of modifier: volumes and drawings have their own. */
const takes = (o, mod) => CAN(o) && o.type !== 'GPENCIL' && (MODIFIERS[mod.type]?.on === 'VOLUME') === (o.type === 'VOLUME');
export const names = (list) => list.map((x) => x.name);
/** Which one of a list is meant: its place, or -1. */
const placeIn = (list, name, index, current) => {
  if (name) return list.findIndex((x) => x.name === name);
  if (index >= 0) return index < list.length ? index : -1;
  const at = list.findIndex((x) => x.name === current);
  return at >= 0 ? at : list.length - 1;
};
const copyOf = (thing, list) => ({ ...structuredClone(thing), name: freeName(names(list), thing.name) });
const shift = (list, from, to) => { if (from < 0 || to < 0 || to >= list.length || to === from) return false; const [x] = list.splice(from, 1); list.splice(to, 0, x); return true; };
/** Changes a list on an object, and the curves and drivers of its items go with them. */
export function rearranged(o, key, change) {
  const before = [...o[key]];
  const result = change();
  const to = before.map((x) => o[key].indexOf(x));
  renumberCurves(o.anim, key, to);
  if (Array.isArray(o.drivers)) o.drivers = o.drivers.flatMap((d) => {
    const m = d.path?.match(new RegExp(`^${key}\\.(\\d+)\\.(.*)$`));
    if (!m) return [d];
    return to[+m[1]] < 0 ? [] : [{ ...d, path: `${key}.${to[+m[1]]}.${m[2]}` }];
  });
  return result;
}
const severalPicked = (ctx) => hasSelected(ctx) && ctx.doc.selected.some((id) => id !== ctx.doc.activeId);

// ─────────────── modifiers

const which = [given('modifier'), given('index', -1)];
const everyone = bool('use_selected_objects', 'Selected Objects', '선택한 오브젝트 모두');
const modAt = (o, p) => placeIn(o.modifiers, p.modifier, p.index, o.activeModifier);

/** A modifier's shape alone as a shape key. False when it changes how many vertices there are. */
export function asShapeKey(doc, obj, mod) {
  const kept = obj.modifiers;
  const keys = obj.data.shapeKeys;
  obj.modifiers = [{ ...mod, show: true }];
  obj.data.shapeKeys = [];
  let shape;
  try { shape = evaluatedMesh(doc, obj)?.verts; } finally { obj.modifiers = kept; obj.data.shapeKeys = keys; }
  if (shape?.length !== obj.data.verts.length) return false;
  addKey(obj.data, { fromMix: false, name: mod.name }).verts = shape.map((v) => [...v]);
  return true;
}

/** A particle system as a mesh in the object's space: a point for every particle that lives, a path of edges for every hair. */
export function particlesAsMesh(doc, obj, system) {
  const back = worldMatrix(doc, obj).clone().invert();
  const at = new Vector3();
  const own = (q) => at.set(q[0], q[1], q[2]).applyMatrix4(back).toArray();
  const mesh = createMesh();
  for (const p of particlesAt(doc, obj, system)) {
    if (system.kind !== 'HAIR') { mesh.verts.push(own(p)); continue; }
    p.forEach((q, i) => { mesh.verts.push(own(q)); if (i) mesh.loose.push([mesh.verts.length - 2, mesh.verts.length - 1]); });
  }
  return mesh;
}

function registerModifiers(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.${id}`, en, ko, icon: 'modifier', poll: (ctx) => CAN(active(ctx)) && active(ctx).modifiers.length > 0, props, exec, ...more });
  /** Runs something on the modifier of the active object, and on the one of the same name of every selected object. */
  const onEach = (ctx, p, fn) => {
    const o = active(ctx);
    const at = modAt(o, p);
    if (at < 0) return 'CANCELLED';
    const { name } = o.modifiers[at];
    let done = fn(o, at) === false ? 0 : 1;
    if (p.use_selected_objects) for (const x of selectedObjects(ctx.doc)) if (x !== o && x.modifiers) { const i = x.modifiers.findIndex((m) => m.name === name); if (i >= 0 && fn(x, i) !== false) done++; }
    return done ? undefined : 'CANCELLED';
  };
  const step = (by) => (ctx, p) => onEach(ctx, p, (o, at) => rearranged(o, 'modifiers', () => shift(o.modifiers, at, at + by)));
  op('modifier_copy', 'Copy Modifier', '모디파이어 복제', [...which, everyone], (ctx, p) => onEach(ctx, p, (o, at) => {
    const copy = copyOf(o.modifiers[at], o.modifiers);
    rearranged(o, 'modifiers', () => o.modifiers.splice(at + 1, 0, copy));
    o.activeModifier = copy.name;
  }), { icon: 'duplicate' });
  op('modifier_move_up', 'Move Up Modifier', '모디파이어 위로', which, step(-1), { icon: 'up' });
  op('modifier_move_down', 'Move Down Modifier', '모디파이어 아래로', which, step(1), { icon: 'down' });
  op('modifier_move_to_index', 'Move Active Modifier to Index', '모디파이어를 자리로', [given('modifier'), int('index', 'Index', '순서', 0, 0), everyone],
    (ctx, p) => onEach(ctx, { ...p, index: -1 }, (o, at) => rearranged(o, 'modifiers', () => shift(o.modifiers, at, Math.min(p.index, o.modifiers.length - 1)))));
  op('modifier_set_active', 'Set Active Modifier', '활성 모디파이어 설정', which, (ctx, p) => { const o = active(ctx); const at = modAt(o, p); if (at < 0) return 'CANCELLED'; o.activeModifier = o.modifiers[at].name; return undefined; }, { undo: false });
  op('modifiers_clear', 'Clear Object Modifiers', '모디파이어 모두 지우기', [], (ctx) => {
    for (const o of selectedObjects(ctx.doc)) if (o.modifiers?.length) rearranged(o, 'modifiers', () => { o.modifiers = []; });
  }, { poll: (ctx) => hasSelected(ctx) && selectedObjects(ctx.doc).some((o) => o.modifiers?.length), icon: 'remove' });
  const give = (ctx, mod) => {
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) {
      if (o === active(ctx) || !takes(o, mod) || mod.object === o.id) continue;
      const copy = copyOf(mod, o.modifiers);
      // What it was bound to belongs to the other mesh.
      delete copy.bound;
      o.modifiers.push(copy);
      if (copy.type === 'HOOK' && copy.object) copy.bound = hookRest(ctx.doc, o, copy.object) ?? undefined;
      done++;
    }
    return done;
  };
  op('ocean_bake', 'Bake Ocean', '바다 굽기', [given('modifier'), bool('free', 'Free', '지우기')], (ctx, p) => {
    const o = active(ctx);
    const mod = p.modifier ? o.modifiers.find((m) => m.name === p.modifier) : o.modifiers.find((m) => m.name === o.activeModifier && m.type === 'OCEAN') ?? o.modifiers.find((m) => m.type === 'OCEAN');
    if (mod?.type !== 'OCEAN' || (p.free && !mod.baked)) return 'CANCELLED';
    if (p.free) delete mod.baked; else bakeOcean(mod);
    return undefined;
  }, { poll: (ctx) => Boolean(active(ctx)?.modifiers?.some((m) => m.type === 'OCEAN')), icon: 'mod-ocean' });
  const giving = { poll: (ctx) => severalPicked(ctx) && CAN(active(ctx)) && active(ctx).modifiers.length > 0, icon: 'copy' };
  op('modifier_copy_to_selected', 'Copy Modifier to Selected', '선택한 것에 모디파이어 복사', which, (ctx, p) => { const o = active(ctx); const mod = o.modifiers[modAt(o, p)]; return mod && give(ctx, mod) ? undefined : 'CANCELLED'; }, giving);
  op('modifiers_copy_to_selected', 'Copy Modifiers to Selected Objects', '선택한 것에 모디파이어 모두 복사', [], (ctx) => (active(ctx).modifiers.reduce((n, mod) => n + give(ctx, mod), 0) ? undefined : 'CANCELLED'), giving);
  op('modifier_apply_as_shapekey', 'Apply Modifier as Shape Key', '모디파이어를 셰이프 키로 적용', [bool('keep_modifier', 'Keep Modifier', '모디파이어 남기기'), ...which, everyone], (ctx, p) => onEach(ctx, p, (o, at) => {
    if (o.type !== 'MESH' || !asShapeKey(ctx.doc, o, o.modifiers[at])) return false;
    if (!p.keep_modifier) rearranged(o, 'modifiers', () => o.modifiers.splice(at, 1));
    return true;
  }), { icon: 'shape-key', poll: (ctx) => meshActive(ctx) && active(ctx).modifiers.length > 0 && ctx.doc.mode === 'OBJECT' });
  op('modifier_convert', 'Make Mesh from Particles', '파티클을 메시로', [int('system', 'System', '시스템', 0, 0)], (ctx, p) => {
    const o = active(ctx);
    const system = o.particles[p.system];
    const mesh = system && particlesAsMesh(ctx.doc, o, system);
    if (!mesh?.verts.length) return 'CANCELLED';
    const made = addObject(ctx.doc, { type: 'MESH', name: o.name, collection: o.collection, data: mesh, materials: [...(o.materials ?? [])] });
    setWorld(ctx.doc, made, worldMatrix(ctx.doc, o));
    selectOnly(ctx.doc, made);
    return undefined;
  }, { poll: (ctx) => active(ctx)?.particles?.length > 0 && ctx.doc.mode === 'OBJECT', icon: 'mesh' });

  // Ties to another shape, taken and let go.
  for (const [id, type, en, ko] of [['meshdeform', 'MESH_DEFORM', 'Mesh Deform Bind', '메시 변형 바인드'], ['surfacedeform', 'SURFACE_DEFORM', 'Surface Deform Bind', '표면 변형 바인드'], ['laplaciandeform', 'LAPLACIANDEFORM', 'Laplacian Deform Bind', '라플라시안 변형 바인드'], ['correctivesmooth', 'CORRECTIVE_SMOOTH', 'Corrective Smooth Bind', '보정 부드럽게 바인드']]) {
    op(`${id}_bind`, en, ko, which, (ctx, p) => {
      const o = active(ctx);
      const mod = o.modifiers[p.modifier || p.index >= 0 ? modAt(o, p) : o.modifiers.findIndex((m) => m.type === type)];
      if (mod?.type !== type) return 'CANCELLED';
      if (mod.bound) { delete mod.bound; return undefined; }
      if (type === 'CORRECTIVE_SMOOTH') mod.restSource = 'BIND';
      return ctx.bindNow(ctx.doc, o, mod) ? undefined : 'CANCELLED';
    }, { icon: 'link', poll: (ctx) => CAN(active(ctx)) && Boolean(MODIFIERS[type]?.bind) && active(ctx).modifiers.some((m) => m.type === type) });
  }

  op('subdivision_set', 'Subdivision Set', '서브디비전 설정', [int('level', 'Level', '단계', 1, -100, 100), bool('relative', 'Relative', '지금에 더하기'), bool('ensure_modifier', 'Ensure Modifier', '없으면 만들기', true)], (ctx, p) => {
    let done = 0;
    const key = ctx.doc.mode === 'SCULPT' ? 'sculptLevels' : 'levels';
    for (const o of ctx.doc.mode === 'OBJECT' ? selectedObjects(ctx.doc) : [active(ctx)]) {
      if (!GEOMETRY_TYPES.has(o?.type)) continue;
      const mod = o.modifiers.findLast((m) => m.type === 'MULTIRES' || m.type === 'SUBSURF');
      const held = (x) => Math.max(0, Math.min(6, x));
      if (mod?.type === 'MULTIRES') {
        const to = p.relative ? (mod[key] ?? mod.levels) + p.level : p.level;
        if (to >= 0 && to <= multiresTotal(mod) && to !== mod[key]) { mod[key] = to; done++; }
      } else if (mod) {
        const to = held(p.relative ? mod.levels + p.level : p.level);
        if (to !== mod.levels) { mod.renderLevels ??= mod.levels; mod.levels = to; done++; }
      } else if (p.ensure_modifier) {
        o.modifiers.push({ ...createModifier('SUBSURF', freeName(names(o.modifiers), 'Subdivision')), levels: held(p.level), renderLevels: 2 });
        done++;
      }
    }
    return done ? undefined : 'CANCELLED';
  }, { icon: 'mod-subsurf', poll: (ctx) => GEOMETRY_TYPES.has(active(ctx)?.type) && (ctx.doc.mode === 'OBJECT' || ctx.doc.mode === 'SCULPT') });
}

// ─────────────── geometry node trees as modifiers

function registerNodeModifiers(register) {
  const op = (id, en, ko, props, exec, more) => register({ id: `object.${id}`, en, ko, icon: 'mod-nodes', props, exec, ...more });
  const groups = (ctx) => (ctx.doc.nodeGroups ?? []).filter((g) => g.graph?.kind === 'GEOMETRY');
  const findGroup = (ctx, name) => (name ? groups(ctx).find((g) => g.id === name || g.name === name) : groups(ctx).at(-1));
  /** A tree that is one use of a group. */
  const treeOf = (group) => {
    const graph = defaultGeometryGraph();
    const [input, output] = graph.nodes;
    const node = createGroupNode(group, 280, 80);
    output.x += 160;
    graph.nodes.push(node);
    const [into, out] = [group.inputs, group.outputs].map((list) => list?.find((s) => s.type === 'GEOMETRY'));
    graph.links = out ? [] : graph.links;
    if (into) addLink(graph, input.id, 'Geometry', node.id, into.name);
    if (out) addLink(graph, node.id, out.name, output.id, 'Geometry');
    return graph;
  };
  const nodesOn = (o, group) => { const mod = { ...createModifier('NODES', freeName(names(o.modifiers), group.name)), graph: treeOf(group) }; o.modifiers.push(mod); o.activeModifier = mod.name; };
  op('modifier_add_node_group', 'Add Node Group as Modifier', '노드 그룹을 모디파이어로', [given('group'), everyone], (ctx, p) => {
    const group = findGroup(ctx, p.group);
    if (!group) return 'CANCELLED';
    for (const o of p.use_selected_objects ? selectedObjects(ctx.doc) : [active(ctx)]) if (GEOMETRY_TYPES.has(o.type)) nodesOn(o, group);
    return undefined;
  }, { poll: (ctx) => GEOMETRY_TYPES.has(active(ctx)?.type) && groups(ctx).length > 0 });
  op('drop_geometry_nodes', 'Drop Node Group on Object', '오브젝트에 노드 그룹 놓기', [given('group'), given('object')], (ctx, p) => {
    const group = findGroup(ctx, p.group);
    const o = p.object ? ctx.doc.objects.find((x) => x.id === p.object || x.name === p.object) : active(ctx);
    if (!group || !GEOMETRY_TYPES.has(o?.type)) return 'CANCELLED';
    nodesOn(o, group);
    return undefined;
  }, { poll: (ctx) => groups(ctx).length > 0 });
  const isNodes = (ctx) => CAN(active(ctx)) && active(ctx).modifiers.some((m) => m.type === 'NODES');
  op('geometry_nodes_input_attribute_toggle', 'Input Attribute Toggle', '입력을 속성으로', [given('input_name'), given('modifier_name')], (ctx, p) => {
    const mod = active(ctx).modifiers.find((m) => m.type === 'NODES' && (!p.modifier_name || m.name === p.modifier_name));
    if (!mod || !p.input_name) return 'CANCELLED';
    const now = (mod.inputs ??= {})[p.input_name];
    // The value typed before comes back with the next press.
    if (now && typeof now === 'object' && 'attribute' in now) { if (now.value === undefined) delete mod.inputs[p.input_name]; else mod.inputs[p.input_name] = now.value; } else mod.inputs[p.input_name] = { attribute: '', ...(now === undefined ? {} : { value: now }) };
    return undefined;
  }, { icon: 'data', poll: isNodes });
  op('geometry_nodes_move_to_nodes', 'Move to Nodes', '노드로 옮기기', [everyone], (ctx, p) => {
    let done = 0;
    for (const o of p.use_selected_objects ? selectedObjects(ctx.doc) : [active(ctx)]) {
      const mod = o.modifiers?.find((m) => m.type === 'NODES' && m.name === active(ctx).activeModifier) ?? o.modifiers?.findLast((m) => m.type === 'NODES');
      const ids = (mod?.graph?.nodes ?? []).filter((n) => !['GROUP_INPUT', 'GROUP_OUTPUT'].includes(n.type)).map((n) => n.id);
      const input = mod?.graph?.nodes.find((n) => n.type === 'GROUP_INPUT');
      const node = ids.length && makeGroup(mod.graph, ids, mod.name);
      if (!node) continue;
      // What was typed on the modifier stands on the group's node now.
      for (const l of [...mod.graph.links]) {
        if (l.from !== input?.id || l.to !== node.id || l.out === 'Geometry') continue;
        const value = mod.inputs?.[l.out];
        if (value && typeof value === 'object' && 'attribute' in value) continue;
        const typed = value ?? input.sockets?.find((s) => s.name === l.out)?.def;
        if (typed !== undefined) (node.values ??= {})[l.in] = structuredClone(typed);
        mod.graph.links = mod.graph.links.filter((x) => x !== l);
        if (mod.inputs) delete mod.inputs[l.out];
      }
      ctx.doc.nodeGroups = [...(ctx.doc.nodeGroups ?? []), structuredClone(node.group)];
      done++;
    }
    return done ? undefined : 'CANCELLED';
  }, { icon: 'ed-node', poll: isNodes });
}

// ─────────────── hooks

const middleOf = (mesh, verts) => { const m = [0, 0, 0]; for (const i of verts) mesh.verts[i].forEach((x, k) => { m[k] += x / verts.length; }); return m; };
const setCentre = (mod, c) => { [mod.centerX, mod.centerY, mod.centerZ] = c; };
const inSpaceOf = (doc, obj, point) => new Vector3(...point).applyMatrix4(worldMatrix(doc, obj).clone().invert()).toArray();

function registerHooks(register) {
  const hooks = (ctx) => (inEdit(ctx) ? active(ctx).modifiers.filter((m) => m.type === 'HOOK') : []);
  const picked = (ctx) => active(ctx).data.selV ?? [];
  const others = (ctx) => (ctx.doc.beforeEdit ?? ctx.doc.selected).map((id) => getObject(ctx.doc, id)).filter((x) => x && x !== active(ctx));
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.hook_${id}`, en, ko, icon: 'mod-hook', poll: (ctx) => hooks(ctx).length > 0, props, exec, ...more });
  const find = (ctx, p) => {
    const list = hooks(ctx);
    if (p.modifier) return list.find((m) => m.name === p.modifier);
    if (p.index >= 0) return list.find((m) => m === active(ctx).modifiers[p.index]);
    return list.find((m) => m.name === active(ctx).activeModifier) ?? list[0];
  };
  const on = (fn) => (ctx, p) => { const mod = find(ctx, p); return mod && fn(mod, ctx) !== false ? undefined : 'CANCELLED'; };
  op('add_selob', 'Hook to Selected Object', '선택한 오브젝트에 훅', [bool('use_bone', 'Active Bone', '활성 본에')], (ctx, p) => {
    const obj = active(ctx);
    const [target] = others(ctx);
    const bone = p.use_bone && target?.type === 'ARMATURE' ? target.data.bones[target.data.active ?? 0]?.name ?? '' : '';
    if (!target || (p.use_bone && !bone)) return 'CANCELLED';
    const mod = { ...createModifier('HOOK', freeName(names(obj.modifiers), `Hook-${bone || target.name}`)), object: target.id, verts: [...picked(ctx)], ...(bone ? { bone } : {}) };
    // Hooks come before the generators, as the vertices they hold are the mesh's own.
    const at = obj.modifiers.findIndex((m) => m.type !== 'HOOK');
    rearranged(obj, 'modifiers', () => obj.modifiers.splice(at < 0 ? obj.modifiers.length : at, 0, mod));
    setCentre(mod, inSpaceOf(ctx.doc, obj, worldPosition(ctx.doc, target)));
    ctx.bindNow(ctx.doc, obj, mod);
    return undefined;
  }, { poll: (ctx) => inEdit(ctx) && picked(ctx).length > 0 && others(ctx).length > 0 });
  op('assign', 'Assign to Hook', '훅에 지정', which, on((mod, ctx) => { if (!picked(ctx).length) return false; mod.verts = [...picked(ctx)]; setCentre(mod, middleOf(active(ctx).data, mod.verts)); return true; }));
  op('recenter', 'Recenter Hook', '훅 중심 다시 잡기', which, on((mod, ctx) => setCentre(mod, inSpaceOf(ctx.doc, active(ctx), ctx.doc.cursor))));
  op('remove', 'Remove Hook', '훅 제거', which, on((mod, ctx) => { const o = active(ctx); rearranged(o, 'modifiers', () => { o.modifiers = o.modifiers.filter((m) => m !== mod); }); }), { icon: 'remove' });
  op('select', 'Select Hook', '훅 선택', which, on((mod, ctx) => {
    const mesh = active(ctx).data;
    const set = new Set([...picked(ctx), ...(mod.verts ?? [])].filter((i) => mesh.verts[i]));
    mesh.selMode = 'vert';
    mesh.selV = [...set];
    mesh.selF = mesh.faces.map((_, f) => f).filter((f) => mesh.faces[f].every((i) => set.has(i)));
  }), { undo: false });
}

// ─────────────── constraints

const whose = [given('constraint'), given('bone', -1), given('owner', 'OBJECT')];
const conProps = [...whose, given('index', -1)];
/** A constraint and the list it is in: the object's, or a bone's. */
function conAt(ctx, p) {
  const obj = active(ctx);
  const bone = p.bone >= 0 ? p.bone : p.owner === 'BONE' && obj?.type === 'ARMATURE' ? obj.data.active ?? 0 : -1;
  const item = bone >= 0 ? obj?.data?.bones?.[bone] : obj;
  const list = item?.constraints ?? [];
  const at = placeIn(list, p.constraint, p.index, item?.activeConstraint);
  return { obj, bone, item, list, at, c: list[at] };
}
/** Something asked with only some of an owner's constraints at work. */
function withOnly(item, list, ask) { const kept = item.constraints; item.constraints = list; try { return ask(); } finally { item.constraints = kept; } }
const boneWorld = (doc, obj, i) => worldMatrix(doc, obj).clone().multiply(bonePoseMatrices(evaluatedArmature(doc, obj))[i]);
/** How far the owner is from a constraint's target, before that constraint and those after it have their say. */
function gapTo({ doc }, { obj, bone, item, list, at, c }) {
  const target = getObject(doc, c.target);
  if (!target) return null;
  const i = c.subtarget && target.type === 'ARMATURE' ? target.data.bones.findIndex((b) => b.name === c.subtarget) : -1;
  const goal = new Vector3().setFromMatrixPosition(i >= 0 ? boneWorld(doc, target, i) : worldMatrix(doc, target));
  return withOnly(item, list.slice(0, at), () => goal.distanceTo(new Vector3().setFromMatrixPosition(bone < 0 ? worldMatrix(doc, obj) : boneWorld(doc, obj, bone))));
}
/** Takes what some of its constraints make of a bone into the bone's own pose. */
const bakeBone = (doc, { obj, bone, item }, list) => { item.pose = structuredClone(withOnly(item, list, () => evaluatedArmature(doc, obj).bones[bone].pose)); };

function registerConstraints(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `constraint.${id}`, en, ko, icon: 'constraint', poll: hasActive, props, exec, ...more });
  const on = (fn) => (ctx, p) => { const h = conAt(ctx, p); return h.c && fn(h, ctx, p) !== false ? undefined : 'CANCELLED'; };
  const change = (h, fn) => (h.bone < 0 ? rearranged(h.obj, 'constraints', fn) : fn());
  const drop = (h) => { change(h, () => { h.item.constraints.splice(h.at, 1); }); };
  op('delete', 'Delete Constraint', '컨스트레인트 삭제', conProps, on(drop), { icon: 'remove' });
  op('copy', 'Duplicate Constraint', '컨스트레인트 복제', conProps, on((h) => { const copy = copyOf(h.c, h.list); change(h, () => { h.item.constraints.splice(h.at + 1, 0, copy); }); h.item.activeConstraint = copy.name; }), { icon: 'duplicate' });
  op('move_up', 'Move Constraint Up', '컨스트레인트 위로', conProps, on((h) => change(h, () => shift(h.item.constraints, h.at, h.at - 1))), { icon: 'up' });
  op('move_down', 'Move Constraint Down', '컨스트레인트 아래로', conProps, on((h) => change(h, () => shift(h.item.constraints, h.at, h.at + 1))), { icon: 'down' });
  op('move_to_index', 'Move Constraint to Index', '컨스트레인트를 자리로', [...whose, int('index', 'Index', '순서', 0, 0)], (ctx, p) => {
    const h = conAt(ctx, { ...p, index: -1 });
    return h.c && change(h, () => shift(h.item.constraints, h.at, Math.min(p.index, h.list.length - 1))) ? undefined : 'CANCELLED';
  });
  op('apply', 'Apply Constraint', '컨스트레인트 적용', conProps, on((h, { doc }) => {
    if (h.bone >= 0) { bakeBone(doc, h, [h.c]); drop(h); return; }
    const m = withOnly(h.obj, [h.c], () => worldMatrix(doc, h.obj));
    drop(h);
    setWorld(doc, h.obj, m);
  }), { icon: 'check' });
  op('disable_keep_transform', 'Disable and Keep Transform', '끄고 트랜스폼 유지', conProps, on((h, { doc }) => {
    if (h.c.influence === undefined || !(h.c.influence > 0)) return false;
    if (h.bone >= 0) { bakeBone(doc, h, h.list); h.c.influence = 0; return true; }
    const m = worldMatrix(doc, h.obj);
    h.c.influence = 0;
    setWorld(doc, h.obj, m);
    return true;
  }));
  op('copy_to_selected', 'Copy Constraint To Selected', '선택한 것에 컨스트레인트 복사', conProps, on((h, { doc }) => {
    const into = h.bone >= 0 ? h.obj.data.bones.filter((b, i) => i !== h.bone && (b.selected || b.sel)) : selectedObjects(doc).filter((o) => o !== h.obj);
    for (const x of into) (x.constraints ??= []).push(copyOf(h.c, x.constraints));
    return into.length > 0;
  }), { icon: 'copy' });
  for (const [id, type, key, en, ko] of [['limitdistance_reset', 'LIMIT_DISTANCE', 'distance', 'Reset Distance', '거리 되돌리기'], ['stretchto_reset', 'STRETCH_TO', 'rest', 'Reset Original Length', '원래 길이 되돌리기']]) {
    op(id, en, ko, conProps, on((h, ctx) => { const d = h.c.type === type ? gapTo(ctx, h) : null; if (d == null) return false; h.c[key] = d; return true; }), { icon: 'reset' });
  }
  op('followpath_path_animate', 'Auto Animate Path', '경로 자동 애니메이션', [...conProps, int('frame_start', 'Start Frame', '시작 프레임', 1), int('length', 'Length', '길이', 100, 1)], on((h, { doc }, p) => {
    if (h.c.type !== 'FOLLOW_PATH') return false;
    if (h.bone < 0) { animatePath(doc, h.c, h.obj, { start: p.frame_start, length: p.length }); return true; }
    const path = `data.bones.${h.bone}.constraints.${h.at}.offset`;
    if (getPath(h.obj, path) === undefined) return false;
    if (h.obj.anim?.fcurves) delete h.obj.anim.fcurves[path];
    insertKey(h.obj, path, p.frame_start, 0, 'LINEAR');
    insertKey(h.obj, path, p.frame_start + p.length, 1, 'LINEAR');
    return true;
  }), { icon: 'keyframe' });
  const listed = (h) => h.c.type === 'ARMATURE';
  op('add_target', 'Add Target', '목표 추가', conProps, on((h) => { if (!listed(h)) return false; (h.c.targets ??= []).push({ target: null, subtarget: '', weight: 1 }); return true; }), { icon: 'add' });
  op('remove_target', 'Remove Target', '목표 제거', [...whose, given('at', -1), int('index', 'Index', '순서', 0, 0)], (ctx, p) => { const h = conAt(ctx, { ...p, index: p.at }); if (!h.c || !listed(h) || !h.c.targets?.[p.index]) return 'CANCELLED'; h.c.targets.splice(p.index, 1); return undefined; }, { icon: 'remove' });
  op('normalize_target_weights', 'Normalize Weights', '가중치 정규화', conProps, on((h) => { const list = listed(h) ? h.c.targets ?? [] : []; const sum = list.reduce((s, t) => s + t.weight, 0); if (!(sum > 0)) return false; for (const t of list) t.weight /= sum; return true; }));
  op('objectsolver_set_inverse', 'Set Inverse', '역행렬 설정', conProps, on((h, { doc }) => {
    if (h.c.type !== 'OBJECT_SOLVER' || h.bone >= 0) return false;
    h.c.inverse = solverInverse(doc, h.obj, h.c);
    return true;
  }));
  op('objectsolver_clear_inverse', 'Clear Inverse', '역행렬 지우기', conProps, on((h) => { if (h.c.type !== 'OBJECT_SOLVER') return false; h.c.inverse = null; return true; }));

  register({ id: 'object.constraints_clear', en: 'Clear Object Constraints', ko: '컨스트레인트 모두 지우기', icon: 'remove', poll: (ctx) => hasSelected(ctx) && selectedObjects(ctx.doc).some((o) => o.constraints?.length),
    exec: (ctx) => { for (const o of selectedObjects(ctx.doc)) if (o.constraints?.length) rearranged(o, 'constraints', () => { o.constraints = []; }); } });
  register({ id: 'object.constraints_copy', en: 'Copy Constraints to Selected Objects', ko: '선택한 것에 컨스트레인트 복사', icon: 'copy', poll: (ctx) => severalPicked(ctx) && active(ctx)?.constraints?.length > 0,
    exec: (ctx) => { for (const o of selectedObjects(ctx.doc)) if (o !== active(ctx)) o.constraints = structuredClone(active(ctx).constraints); } });
  register({ id: 'object.constraint_add_with_targets', en: 'Add Constraint (with Targets)', ko: '목표와 함께 컨스트레인트 추가', icon: 'constraint', key: 'Ctrl+Shift+C', poll: (ctx) => ctx.doc.mode === 'OBJECT' && hasActive(ctx), props: [choice('type', 'Type', '종류', 'TRACK_TO', Object.keys(CONSTRAINTS))],
    exec: (ctx, p) => {
      const o = active(ctx);
      const c = createConstraint(p.type);
      c.name = freeName(names(o.constraints), c.name);
      const kind = CONSTRAINTS[p.type].props.target?.object;
      if (kind) {
        const other = selectedObjects(ctx.doc).find((x) => x !== o && (kind === true || x.type === kind));
        if (other) c.target = other.id;
        else if (kind === true) c.target = addObject(ctx.doc, { type: 'EMPTY', name: 'Empty', collection: o.collection, location: worldPosition(ctx.doc, o), data: { display: 'PLAIN_AXES', size: 1 } }).id;
      }
      o.constraints.push(c);
      o.activeConstraint = c.name;
    } });
}

export function registerModifierOps(register, bindNow) {
  // Binding is in ops.js, with the modifiers' own operators.
  const bound = (op) => register({ ...op, exec: (ctx, p) => { ctx.bindNow = bindNow; return op.exec(ctx, p); } });
  registerModifiers(bound);
  registerNodeModifiers(register);
  registerHooks(bound);
  registerConstraints(register);
}
