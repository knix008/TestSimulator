// Operators on what a mesh carries: vertex groups, weights of one vertex, shape keys, material slots, and what goes from one mesh to another.
import { evaluatedMesh, selectedObjects } from './doc.js';
import { mapSlots, usedSlots } from './gpencildata.js';
import { selectedFaces, setFaceSelection } from './mesh.js';
import { active, bool, choice, given, hasSelected, inEdit, int, meshActive, num, text } from './opprops.js';
import { activeKey, copyKey, keyIndexOf, mirrorKey, mirrorMap, mixedKeys, moveKey, removeAllKeys, removeKey, retimeKeys, transferKey, uniqueKeyName } from './shapekeys.js';
import { getObject } from './doc.js';
import {
  activeGroup, addGroup, cleanGroups, groupIndexOf, groupsFor, invertGroups, levelsOf, limitGroups, mirrorGroups, normalizeAll, normalizeGroup, orderGroups, quantizeGroups, smoothGroups, weightsOfVertex,
} from './vgroups.js';

const data = (ctx) => active(ctx).data;
const hasGroups = (ctx) => meshActive(ctx) && data(ctx).vgroups?.length > 0;
const inGroups = (ctx) => inEdit(ctx) && data(ctx).vgroups?.length > 0;
const hasKeys = (ctx) => meshActive(ctx) && data(ctx).shapeKeys?.length > 0;
const MODES = ['ACTIVE', 'BONE_DEFORM', 'OTHER_DEFORM', 'ALL'];
const subset = (def = 'ACTIVE') => choice('group_select_mode', 'Subset', '대상', def, MODES);

/** The names of the bones that bend an object. */
export function deformBones(doc, obj) {
  const rigs = (obj.modifiers ?? []).filter((m) => m.type === 'ARMATURE').map((m) => getObject(doc, m.object)).filter((o) => o?.type === 'ARMATURE');
  return rigs.length ? rigs.flatMap((r) => r.data.bones.filter((b) => b.deform !== false).map((b) => b.name)) : null;
}
/** In edit mode tools work on the selected vertices, otherwise on all. */
const verts = (ctx) => (ctx.doc.mode === 'EDIT' ? [...(data(ctx).selV ?? [])] : data(ctx).verts.map((_, i) => i));
const chosen = (ctx, p) => groupsFor(data(ctx), p.group_select_mode, deformBones(ctx.doc, active(ctx))).filter((g) => !g.lock);
/** The vertex the number fields show: the one picked last. */
export const lastVertex = (mesh) => (mesh.selV?.at(-1) ?? null);

function registerGroups(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.vertex_group_${id}`, en, ko, icon: 'mod-weight', poll: hasGroups, props, exec, ...more });
  const onSubset = (id, en, ko, props, fn, { def, also = () => true } = {}) => op(id, en, ko, [subset(def), ...props], (ctx, p) => { const groups = chosen(ctx, p); if (!groups.length) return 'CANCELLED'; return fn(ctx, groups, p) === false ? 'CANCELLED' : undefined; }, { poll: (ctx) => hasGroups(ctx) && also(ctx) });
  onSubset('smooth', 'Smooth', '부드럽게', [num('factor', 'Factor', '강도', 0.5, 0, 1, 0.05), int('repeat', 'Iterations', '반복', 1, 1, 10000), num('expand', 'Expand/Contract', '넓히기·좁히기', 0, -1, 1, 0.05)],
    (ctx, groups, p) => smoothGroups(data(ctx), groups, { factor: p.factor, repeat: p.repeat, expand: p.expand, selected: ctx.doc.mode === 'EDIT' ? verts(ctx) : null }));
  onSubset('levels', 'Levels', '레벨', [num('offset', 'Offset', '오프셋', 0, -1, 1, 0.05), num('gain', 'Gain', '게인', 1, 0, undefined, 0.1)], (ctx, groups, p) => levelsOf(groups, verts(ctx), p.offset, p.gain));
  onSubset('quantize', 'Quantize', '단계로 나누기', [int('steps', 'Steps', '단계', 4, 1, 1000)], (ctx, groups, p) => quantizeGroups(groups, verts(ctx), p.steps));
  onSubset('invert', 'Invert', '뒤집기', [bool('auto_assign', 'Add Weights', '없던 곳에도 넣기', true), bool('auto_remove', 'Remove Weights', '0은 빼기', true)], (ctx, groups, p) => invertGroups(groups, verts(ctx), { assign: p.auto_assign, remove: p.auto_remove }));
  onSubset('clean', 'Clean', '정리', [num('limit', 'Limit', '한계', 0, 0, 1, 0.01), bool('keep_single', 'Keep Single', '하나는 남기기')], (ctx, groups, p) => cleanGroups(data(ctx), groups, verts(ctx), { limit: p.limit, keepSingle: p.keep_single }));
  onSubset('limit_total', 'Limit Total', '총 개수 제한', [int('limit', 'Limit', '한계', 4, 1, 32)], (ctx, groups, p) => limitGroups(groups, verts(ctx), p.limit) > 0, { def: 'ALL' });
  onSubset('normalize_all', 'Normalize All', '모두 정규화', [bool('lock_active', 'Lock Active', '활성 그룹 고정', true)], (ctx, groups, p) => {
    const mesh = data(ctx);
    const all = groupsFor(mesh, p.group_select_mode, deformBones(ctx.doc, active(ctx)));
    const mine = activeGroup(mesh);
    if (!groups.some((g) => !(p.lock_active && g === mine))) return false;
    normalizeAll(all, verts(ctx), (g) => g.lock || (p.lock_active && g === mine));
    return true;
  }, { def: 'ALL' });
  op('normalize', 'Normalize', '정규화', [], (ctx) => (activeGroup(data(ctx)).lock || !normalizeGroup(activeGroup(data(ctx)), verts(ctx)) ? 'CANCELLED' : undefined));
  op('mirror', 'Mirror Vertex Group', '꼭짓점 그룹 대칭', [bool('mirror_weights', 'Mirror Weights', '가중치 대칭', true), bool('flip_group_names', 'Flip Group Names', '그룹 이름 뒤집기', true), bool('all_groups', 'All Groups', '모든 그룹'), bool('use_topology', 'Topology Mirror', '토폴로지로')],
    (ctx, p) => { const mesh = data(ctx); return mirrorGroups(mesh, mirrorMap(mesh, p.use_topology), { weights: p.mirror_weights, flip: p.flip_group_names, all: p.all_groups, verts: verts(ctx) }) ? undefined : 'CANCELLED'; });
  op('copy', 'Duplicate Vertex Group', '꼭짓점 그룹 복제', [], (ctx) => { const g = activeGroup(data(ctx)); addGroup(data(ctx), `${g.name}_copy`, { ...g.w }); }, { icon: 'copy' });
  op('copy_to_selected', 'Copy Vertex Groups to Selected', '선택한 것에 꼭짓점 그룹 복사', [], (ctx) => {
    const from = active(ctx);
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) if (o !== from && o.type === 'MESH' && o.data !== from.data && o.data.verts.length === from.data.verts.length) { o.data.vgroups = structuredClone(from.data.vgroups); o.data.activeGroup = groupIndexOf(from.data); done++; }
    return done ? undefined : 'CANCELLED';
  }, { poll: (ctx) => hasGroups(ctx) && hasSelected(ctx) && ctx.doc.selected.length > 1, icon: 'copy' });
  op('sort', 'Sort Vertex Groups', '꼭짓점 그룹 정렬', [choice('sort_type', 'Sort Type', '정렬 기준', 'NAME', ['NAME', 'BONE_HIERARCHY'])], (ctx, p) => {
    const mesh = data(ctx);
    if (p.sort_type === 'NAME') { orderGroups(mesh, [...mesh.vgroups].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))); return undefined; }
    const rig = active(ctx).modifiers.filter((m) => m.type === 'ARMATURE').map((m) => getObject(ctx.doc, m.object)).find((o) => o?.type === 'ARMATURE');
    if (!rig) return 'CANCELLED';
    const names = [];
    const walk = (parent) => rig.data.bones.forEach((b, i) => { if ((b.parent ?? null) === parent) { names.push(b.name); walk(i); } });
    walk(null);
    const at = (g) => { const i = names.indexOf(g.name); return i < 0 ? names.length : i; };
    orderGroups(mesh, [...mesh.vgroups].sort((a, b) => at(a) - at(b)));
    return undefined;
  });
  op('move', 'Move Vertex Group', '꼭짓점 그룹 이동', [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], (ctx, p) => {
    const mesh = data(ctx);
    const list = [...mesh.vgroups];
    const at = groupIndexOf(mesh);
    const to = (at + (p.direction === 'UP' ? -1 : 1) + list.length) % list.length;
    if (to === at) return 'CANCELLED';
    const [g] = list.splice(at, 1);
    list.splice(to, 0, g);
    orderGroups(mesh, list);
    return undefined;
  });
  op('lock', 'Change Locks', '잠금 바꾸기', [choice('action', 'Action', '동작', 'TOGGLE', ['TOGGLE', 'LOCK', 'UNLOCK', 'INVERT']), choice('mask', 'Mask', '대상', 'ALL', ['ALL', 'SELECTED', 'UNSELECTED', 'INVERT_UNSELECTED'])], (ctx, p) => {
    const mesh = data(ctx);
    // A group is selected when it is the active one, or the group of a selected bone.
    const bones = active(ctx).modifiers.filter((m) => m.type === 'ARMATURE').map((m) => getObject(ctx.doc, m.object)).flatMap((o) => (o?.data.bones ?? []).filter((b) => b.selected || b.sel).map((b) => b.name));
    const isIn = (g) => (bones.length ? bones.includes(g.name) : g === activeGroup(mesh));
    const under = (g) => p.mask === 'ALL' || (p.mask === 'SELECTED' ? isIn(g) : p.mask === 'UNSELECTED' ? !isIn(g) : true);
    const set = (g, on) => { if (on) g.lock = true; else delete g.lock; };
    const some = mesh.vgroups.some((g) => under(g) && (p.mask !== 'INVERT_UNSELECTED' || isIn(g)) && g.lock);
    const to = p.action === 'TOGGLE' ? !some : p.action === 'LOCK';
    for (const g of mesh.vgroups) if (under(g)) {
      if (p.action === 'INVERT') set(g, !g.lock);
      else set(g, p.mask === 'INVERT_UNSELECTED' && !isIn(g) ? !to : to);
    }
  }, { icon: 'lock' });
  op('remove', 'Remove Vertex Group', '꼭짓점 그룹 제거', [bool('all', 'All', '모두'), bool('all_unlocked', 'All Unlocked', '잠기지 않은 것 모두')], (ctx, p) => {
    const mesh = data(ctx);
    const g = activeGroup(mesh);
    const gone = p.all ? [...mesh.vgroups] : p.all_unlocked ? mesh.vgroups.filter((x) => !x.lock) : g.lock ? [] : [g];
    if (!gone.length) return 'CANCELLED';
    const at = groupIndexOf(mesh);
    mesh.vgroups = mesh.vgroups.filter((x) => !gone.includes(x));
    mesh.activeGroup = Math.max(0, Math.min(at, mesh.vgroups.length - 1));
    return undefined;
  }, { icon: 'remove' });
  op('remove_from', 'Remove from Vertex Group', '꼭짓점 그룹에서 빼기', [bool('use_all_groups', 'All Groups', '모든 그룹에서'), bool('use_all_verts', 'All Vertices', '모든 꼭짓점')], (ctx, p) => {
    const mesh = data(ctx);
    const list = p.use_all_verts && !p.use_all_groups ? mesh.verts.map((_, i) => i) : mesh.selV ?? [];
    const groups = (p.use_all_groups ? mesh.vgroups : [activeGroup(mesh)]).filter((g) => !g.lock);
    if (!groups.length) return 'CANCELLED';
    for (const g of groups) for (const i of list) delete g.w[i];
    return undefined;
  }, { poll: inGroups });
  op('assign_new', 'Assign to New Group', '새 그룹에 지정', [num('weight', 'Weight', '가중치', 1, 0, 1, 0.05)], (ctx, p) => { const mesh = data(ctx); if (!mesh.selV?.length) return 'CANCELLED'; addGroup(mesh, 'Group', Object.fromEntries(mesh.selV.map((i) => [i, p.weight]))); return undefined; }, { poll: inEdit, icon: 'add' });
  const pick = (ctx, on) => {
    const mesh = data(ctx);
    const inside = Object.keys(activeGroup(mesh).w).map(Number).filter((i) => mesh.verts[i] && !mesh.hideV?.[i]);
    const set = new Set(mesh.selV ?? []);
    for (const i of inside) if (on) set.add(i); else set.delete(i);
    mesh.selMode = 'vert';
    mesh.selV = [...set];
    mesh.selF = mesh.faces.map((_, f) => f).filter((f) => mesh.faces[f].every((i) => set.has(i)));
  };
  op('select', 'Select Vertex Group', '꼭짓점 그룹 선택', [], (ctx) => pick(ctx, true), { poll: inGroups, undo: false });
  op('deselect', 'Deselect Vertex Group', '꼭짓점 그룹 선택 해제', [], (ctx) => pick(ctx, false), { poll: inGroups, undo: false });
  op('set_active', 'Set Active Vertex Group', '활성 꼭짓점 그룹 설정', [given('group')], (ctx, p) => { const mesh = data(ctx); const at = mesh.vgroups.findIndex((g, i) => g.name === p.group || String(i) === String(p.group)); if (at < 0) return 'CANCELLED'; mesh.activeGroup = at; return undefined; }, { undo: false });

  // One vertex's weights, as the sidebar shows them.
  const one = (id, en, ko, exec, props = [given('weight_group', -1)]) => register({ id: `object.vertex_weight_${id}`, en, ko, icon: 'mod-weight', poll: (ctx) => inGroups(ctx) && lastVertex(data(ctx)) != null, props, exec });
  const named = (ctx, p) => data(ctx).vgroups[p.weight_group >= 0 ? p.weight_group : groupIndexOf(data(ctx))];
  one('copy', 'Copy Active', '활성 꼭짓점 가중치 복사', (ctx) => {
    const mesh = data(ctx);
    const from = lastVertex(mesh);
    if (mesh.selV.length < 2) return 'CANCELLED';
    for (const g of mesh.vgroups) if (!g.lock && g.w[from] !== undefined) for (const i of mesh.selV) g.w[i] = g.w[from];
    return undefined;
  }, []);
  one('paste', 'Paste Weight to Selected', '선택에 가중치 붙이기', (ctx, p) => { const mesh = data(ctx); const g = named(ctx, p); const w = g?.w[lastVertex(mesh)]; if (w === undefined || g.lock) return 'CANCELLED'; for (const i of mesh.selV) g.w[i] = w; return undefined; });
  one('delete', 'Delete Weight', '가중치 지우기', (ctx, p) => { const g = named(ctx, p); const i = lastVertex(data(ctx)); if (g?.w[i] === undefined || g.lock) return 'CANCELLED'; delete g.w[i]; return undefined; });
  one('set_active', 'Set Active Group', '활성 그룹으로', (ctx, p) => { if (!data(ctx).vgroups[p.weight_group]) return 'CANCELLED'; data(ctx).activeGroup = p.weight_group; return undefined; });
  one('normalize_active_vertex', 'Normalize Active', '활성 꼭짓점 정규화', (ctx) => { const mesh = data(ctx); normalizeAll(mesh.vgroups, [lastVertex(mesh)], (g) => g.lock); }, []);
}

// ─────────────── shape keys

function registerKeys(register) {
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.shape_key_${id}`, en, ko, icon: 'shape-key', poll: hasKeys, props, exec, ...more });
  const each = (ctx) => data(ctx).shapeKeys;
  op('clear', 'Clear Shape Keys', '셰이프 키 값 지우기', [], (ctx) => { const mesh = data(ctx); for (const k of each(ctx)) k.value = Math.max(k.min ?? 0, Math.min(k.max ?? 1, 0)); if (mesh.basisValue) mesh.basisValue = 0; }, { key: '' });
  op('copy', 'Duplicate Shape Key', '셰이프 키 복제', [], (ctx) => { copyKey(data(ctx)); }, { icon: 'copy' });
  op('lock', 'Lock Shape Keys', '셰이프 키 잠그기', [choice('action', 'Action', '동작', 'LOCK', ['LOCK', 'UNLOCK'])], (ctx, p) => { const on = p.action === 'LOCK'; for (const k of each(ctx)) if (on) k.lock = true; else delete k.lock; if (on) data(ctx).basisLock = true; else delete data(ctx).basisLock; }, { icon: 'lock' });
  op('mirror', 'Mirror Shape Key', '셰이프 키 대칭', [bool('use_topology', 'Topology Mirror', '토폴로지로')], (ctx, p) => { if (activeKey(data(ctx))?.lock) return 'CANCELLED'; const { mirrored, failed } = mirrorKey(data(ctx), { topology: p.use_topology }); ctx.report?.(failed ? 'WARNING' : 'INFO', `${mirrored} vertices mirrored, ${failed} without a partner`, `꼭짓점 ${mirrored}개를 뒤집었고 ${failed}개는 짝이 없습니다`); return mirrored ? undefined : 'CANCELLED'; });
  op('move', 'Move Shape Key', '셰이프 키 이동', [choice('type', 'Type', '종류', 'TOP', ['TOP', 'UP', 'DOWN', 'BOTTOM'])], (ctx, p) => (moveKey(data(ctx), p.type) ? undefined : 'CANCELLED'));
  op('remove', 'Remove Shape Key', '셰이프 키 제거', [bool('all', 'All', '모두'), bool('apply_mix', 'Apply Mix', '섞인 모양 남기기')], (ctx, p) => {
    const mesh = data(ctx);
    if (p.all && mesh.shapeKeys.some((k) => k.lock)) return 'CANCELLED';
    return (p.all ? removeAllKeys(mesh, p.apply_mix) : removeKey(mesh)) ? undefined : 'CANCELLED';
  }, { icon: 'remove' });
  op('retime', 'Re-Time Shape Keys', '셰이프 키 시간 다시 매기기', [], (ctx) => (retimeKeys(data(ctx)) ? undefined : 'CANCELLED'), { poll: (ctx) => hasKeys(ctx) && data(ctx).keysRelative === false });
  op('transfer', 'Transfer Shape Key', '셰이프 키 옮기기', [choice('mode', 'Transformation Mode', '옮기는 방법', 'OFFSET', ['OFFSET', 'RELATIVE_FACE', 'RELATIVE_EDGE']), bool('use_clamp', 'Clamp Offset', '움직임 제한')], (ctx, p) => {
    const to = active(ctx);
    let done = 0;
    for (const o of selectedObjects(ctx.doc)) {
      const key = o !== to && o.type === 'MESH' && activeKey(o.data);
      const moved = key && transferKey(o.data, key, to.data, p.mode, p.use_clamp);
      if (!moved) continue;
      (to.data.shapeKeys ??= []).push({ name: uniqueKeyName(to.data, key.name), value: 0, verts: moved });
      to.data.activeKey = to.data.shapeKeys.length;
      // The new key alone is what is shown, to look at.
      to.data.soloKey = true;
      done++;
    }
    return done ? undefined : 'CANCELLED';
  }, { poll: (ctx) => meshActive(ctx) && hasSelected(ctx) && ctx.doc.selected.length > 1 });
  const joinable = (ctx) => { const a = active(ctx); return selectedObjects(ctx.doc).filter((o) => o !== a && o.type === 'MESH' && o.data.verts.length > 0); };
  register({ id: 'object.join_shapes', en: 'Join as Shapes', ko: '셰이프로 합치기', icon: 'shape-key', poll: (ctx) => meshActive(ctx) && hasSelected(ctx) && joinable(ctx).length > 0, props: [bool('use_mirror', 'Mirror', '대칭')],
    exec: (ctx, p) => {
      const mesh = data(ctx);
      let done = 0;
      for (const o of joinable(ctx)) {
        const shape = evaluatedMesh(ctx.doc, o)?.verts;
        if (shape?.length !== mesh.verts.length) continue;
        const across = p.use_mirror ? mirrorMap(mesh) : null;
        (mesh.shapeKeys ??= []).push({ name: uniqueKeyName(mesh, o.name), value: 0, verts: shape.map((v, i) => (across && across[i] >= 0 ? [-shape[across[i]][0], shape[across[i]][1], shape[across[i]][2]] : [...v])) });
        mesh.activeKey = mesh.shapeKeys.length;
        done++;
      }
      return done ? undefined : 'CANCELLED';
    } });
  register({ id: 'object.update_shapes', en: 'Update from Objects', ko: '오브젝트에서 갱신', icon: 'shape-key', poll: (ctx) => hasKeys(ctx) && hasSelected(ctx) && joinable(ctx).length > 0,
    exec: (ctx) => {
      const mesh = data(ctx);
      let done = 0;
      for (const o of joinable(ctx)) {
        const key = mesh.shapeKeys.find((k) => k.name === o.name);
        const shape = key && evaluatedMesh(ctx.doc, o)?.verts;
        if (shape?.length !== mesh.verts.length) continue;
        key.verts = shape.map((v) => [...v]);
        done++;
      }
      return done ? undefined : 'CANCELLED';
    } });
  register({ id: 'object.join_uvs', en: 'Copy UV Maps', ko: 'UV 맵 복사', icon: 'ed-uv', poll: (ctx) => meshActive(ctx) && Boolean(data(ctx).uvs) && hasSelected(ctx) && ctx.doc.selected.length > 1,
    exec: (ctx) => {
      const from = data(ctx);
      let done = 0;
      for (const o of joinable(ctx)) {
        if (o.data === from || o.data.faces.length !== from.faces.length || o.data.faces.some((f, i) => f.length !== from.faces[i].length)) continue;
        o.data.uvs = structuredClone(from.uvs);
        for (const key of ['uvLayers', 'uvActive']) if (from[key] !== undefined) o.data[key] = structuredClone(from[key]);
        done++;
      }
      return done ? undefined : 'CANCELLED';
    } });
}

/** A new key on a mesh: what the keys make of it now, or the basis. */
export function addKey(mesh, { fromMix = true, name = null } = {}) {
  const key = { name: uniqueKeyName(mesh, name ?? `Key ${(mesh.shapeKeys?.length ?? 0) + 1}`), value: 0, verts: (fromMix ? mixedKeys(mesh) : mesh.verts).map((v) => [...v]) };
  (mesh.shapeKeys ??= []).push(key);
  mesh.activeKey = mesh.shapeKeys.length;
  if (mesh.keysRelative === false) key.frame = (mesh.shapeKeys.at(-2)?.frame ?? (mesh.shapeKeys.length - 1) * 10) + 10;
  return key;
}

// ─────────────── material slots

/** The slots in a new order: `list` holds the old numbers. Faces go along; those of a slot that went take the one before. */
export function arrangeSlots(obj, list) {
  const to = obj.materials.map((_, i) => list.indexOf(i));
  obj.materials = list.map((i) => obj.materials[i]);
  if (obj.type === 'GPENCIL') mapSlots(obj.data, (m) => { for (let i = Math.min(m, to.length - 1); i >= 0; i--) if (to[i] >= 0) return to[i]; return 0; });
  const mesh = obj.type === 'MESH' ? obj.data : null;
  if (mesh?.faceMat) mesh.faceMat = mesh.faceMat.map((m) => { for (let i = Math.min(m ?? 0, to.length - 1); i >= 0; i--) if (to[i] >= 0) return to[i]; return 0; });
}

function registerSlots(register) {
  const slotOf = (ctx) => Math.max(0, Math.min((active(ctx).materials.length || 1) - 1, ctx.activeSlot ?? 0));
  const some = (ctx) => active(ctx)?.materials?.length > 0;
  const op = (id, en, ko, props, exec, more = {}) => register({ id: `object.material_slot_${id}`, en, ko, icon: 'material', poll: some, props, exec, ...more });
  op('move', 'Move Material', '재질 이동', [choice('direction', 'Direction', '방향', 'UP', ['UP', 'DOWN'])], (ctx, p) => {
    const o = active(ctx);
    const at = slotOf(ctx);
    const to = at + (p.direction === 'UP' ? -1 : 1);
    if (to < 0 || to >= o.materials.length) return 'CANCELLED';
    const list = o.materials.map((_, i) => i);
    [list[at], list[to]] = [list[to], list[at]];
    arrangeSlots(o, list);
    ctx.activeSlot = to;
    return undefined;
  });
  op('remove_unused', 'Remove Unused Slots', '쓰지 않는 슬롯 제거', [], (ctx) => {
    let done = 0;
    for (const o of ctx.doc.mode === 'OBJECT' && ctx.doc.selected.length ? selectedObjects(ctx.doc) : [active(ctx)]) {
      if (!['MESH', 'GPENCIL'].includes(o.type) || o.materials.length < 1) continue;
      const used = o.type === 'GPENCIL' ? usedSlots(o.data) : new Set(o.data.faces.map((_, f) => Math.min(o.data.faceMat?.[f] ?? 0, o.materials.length - 1)));
      const list = o.materials.map((_, i) => i).filter((i) => used.has(i));
      if (list.length === o.materials.length) continue;
      arrangeSlots(o, list);
      done++;
    }
    ctx.activeSlot = slotOf(ctx);
    return done ? undefined : 'CANCELLED';
  });
  op('remove_all', 'Remove All Materials', '모든 재질 제거', [], (ctx) => { for (const o of ctx.doc.mode === 'OBJECT' && ctx.doc.selected.length ? selectedObjects(ctx.doc) : [active(ctx)]) { o.materials = []; if (o.data?.faceMat) o.data.faceMat = o.data.faceMat.map(() => 0); } ctx.activeSlot = 0; }, { icon: 'remove' });
  op('copy', 'Copy Material to Selected', '선택한 것에 재질 복사', [], (ctx) => { const from = active(ctx); let done = 0; for (const o of selectedObjects(ctx.doc)) if (o !== from && o.materials && ['MESH', 'CURVE', 'TEXT', 'META', 'SURFACE', 'VOLUME', 'GPENCIL'].includes(o.type)) { o.materials = [...from.materials]; done++; } return done ? undefined : 'CANCELLED'; }, { poll: (ctx) => some(ctx) && hasSelected(ctx) && ctx.doc.selected.length > 1, icon: 'copy' });
  const pick = (ctx, on) => {
    const mesh = data(ctx);
    const slot = slotOf(ctx);
    const set = new Set(selectedFaces(mesh));
    mesh.faces.forEach((_, f) => { if ((mesh.faceMat?.[f] ?? 0) === slot && !mesh.hideF?.[f]) { if (on) set.add(f); else set.delete(f); } });
    setFaceSelection(mesh, [...set]);
  };
  op('select', 'Select Material Slot', '재질 슬롯의 면 선택', [], (ctx) => pick(ctx, true), { poll: (ctx) => inEdit(ctx) && some(ctx), undo: false });
  op('deselect', 'Deselect Material Slot', '재질 슬롯의 면 선택 해제', [], (ctx) => pick(ctx, false), { poll: (ctx) => inEdit(ctx) && some(ctx), undo: false });
}

export function registerMeshDataOps(register) {
  registerGroups(register);
  registerKeys(register);
  registerSlots(register);
}
export { keyIndexOf, text, weightsOfVertex };
