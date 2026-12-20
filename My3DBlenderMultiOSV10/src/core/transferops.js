// Transfer Mesh Data and Transfer Mesh Data Layout, and the skin and voxel tools Blender also keeps under `object`.
import { Matrix4 } from 'three';
import { DATA_TYPES, MAPPINGS, MIXES, bestFit, pairLayers, transferData } from './datatransfer.js';
import { evaluatedMesh, selectedObjects, worldMatrix } from './doc.js';
import { active, bool, choice, given, hasSelected, meshActive, num } from './opprops.js';

const LAYERS = ['VGROUP_WEIGHTS', 'COLOR_VERTEX', 'COLOR_CORNER', 'UV'];
const SOURCES = ['ACTIVE', 'ALL', 'BONE_SELECT', 'BONE_DEFORM'];
const TARGETS = ['ACTIVE', 'NAME', 'INDEX'];
/** Names of the vertex groups an object's bones work with: those that deform, and the selected ones. */
export function boneGroups(doc, obj) {
  const rigs = [obj.parent, ...obj.modifiers.filter((m) => m.type === 'ARMATURE').map((m) => m.target ?? m.object)].map((id) => doc.objects.find((o) => o.id === id)).filter((o) => o?.type === 'ARMATURE');
  const bones = rigs.flatMap((o) => o.data.bones);
  return { deform: bones.filter((b) => b.deform !== false).map((b) => b.name), selected: bones.filter((b) => b.sel).map((b) => b.name) };
}
const meshes = (ctx) => selectedObjects(ctx.doc).filter((o) => o.type === 'MESH');
/** Which meshes give and which take: the active one gives to the others, or takes from the one other. */
function pairsOf(ctx, reverse) {
  const own = active(ctx);
  const others = meshes(ctx).filter((o) => o !== own);
  return reverse ? others.slice(0, 1).map((o) => [o, own]) : others.map((o) => [own, o]);
}
const unlocked = (p) => !p.use_auto_transform;

export function registerTransferOps(register, getOp) {
  const poll = (ctx) => hasSelected(ctx) && meshActive(ctx) && meshes(ctx).length > 1;
  register({ id: 'object.data_transfer', en: 'Transfer Mesh Data', ko: '메쉬 데이터 전송', icon: 'mod-normal', poll, props: [
    bool('use_reverse_transfer', 'Reverse Transfer', '반대로 전송'),
    { ...bool('use_freeze', 'Freeze Operator', '연산 고정'), tip: ['Keep changed settings from running again at once', '설정을 바꿔도 바로 다시 실행하지 않음'] },
    choice('data_type', 'Data Type', '데이터 종류', 'VGROUP_WEIGHTS', Object.keys(DATA_TYPES)), bool('use_create', 'Create Data', '데이터 만들기', true),
    { ...choice('vert_mapping', 'Vertex Mapping', '버텍스 대응', 'NEAREST', MAPPINGS.VERT), when: (p) => DATA_TYPES[p.data_type] === 'VERT' },
    { ...choice('edge_mapping', 'Edge Mapping', '에지 대응', 'NEAREST', MAPPINGS.EDGE), when: (p) => DATA_TYPES[p.data_type] === 'EDGE' },
    { ...choice('loop_mapping', 'Face Corner Mapping', '면 코너 대응', 'NEAREST_POLYNOR', MAPPINGS.CORNER), when: (p) => DATA_TYPES[p.data_type] === 'CORNER' },
    { ...choice('poly_mapping', 'Face Mapping', '면 대응', 'NEAREST', MAPPINGS.FACE), when: (p) => DATA_TYPES[p.data_type] === 'FACE' },
    bool('use_auto_transform', 'Auto Transform', '자동 변환'), { ...bool('use_object_transform', 'Object Transform', '오브젝트 변환', true), when: unlocked },
    bool('use_max_distance', 'Only Neighbor Geometry', '가까운 형상만'), { ...num('max_distance', 'Max Distance', '최대 거리', 1, 0), when: (p) => p.use_max_distance },
    { ...num('ray_radius', 'Ray Radius', '광선 반지름', 0, 0, undefined, 0.01), when: (p) => /PROJ$|^NORMAL$/.test({ VERT: p.vert_mapping, EDGE: p.edge_mapping, CORNER: p.loop_mapping, FACE: p.poly_mapping }[DATA_TYPES[p.data_type]] ?? '') },
    { ...num('islands_precision', 'Islands Precision', '섬 정밀도', 0.1, 0, 10, 0.01), when: (p) => p.data_type === 'UV' && p.loop_mapping !== 'TOPOLOGY', tip: ['How far around a seam is looked for whether two corners belong together; 0 looks at none', '두 코너가 이어지는지 심을 따라 얼마나 멀리 볼지; 0이면 보지 않음'] },
    { ...choice('layers_select_src', 'Source Layers', '원본 레이어', 'ACTIVE', SOURCES), when: (p) => LAYERS.includes(p.data_type) },
    { ...choice('layers_select_dst', 'Destination Layers', '대상 레이어', 'ACTIVE', TARGETS), when: (p) => LAYERS.includes(p.data_type) },
    choice('mix_mode', 'Mix Mode', '혼합 방식', 'REPLACE', MIXES), num('mix_factor', 'Mix Factor', '혼합 비율', 1, 0, 1, 0.05),
  ], exec: (ctx, p) => {
    if (p.use_freeze) return undefined;
    let done = 0;
    for (const [from, to] of pairsOf(ctx, p.use_reverse_transfer)) {
      // The source gives what it shows, when that has data to give.
      const source = evaluatedMesh(ctx.doc, from) ?? from.data;
      const toSource = p.use_auto_transform ? bestFit(to.data, source) : p.use_object_transform ? worldMatrix(ctx.doc, from).invert().multiply(worldMatrix(ctx.doc, to)) : null;
      done += transferData(to.data, source, p, { toSource: Array.isArray(toSource) ? new Matrix4().fromArray(toSource) : toSource, ...boneGroups(ctx.doc, from) });
    }
    return done ? undefined : 'CANCELLED';
  } });
  register({ id: 'object.datalayout_transfer', en: 'Transfer Mesh Data Layout', ko: '메쉬 데이터 구성 전송', icon: 'mod-normal', poll: (ctx) => meshActive(ctx) && ctx.doc.mode === 'OBJECT', props: [given('modifier'),
    choice('data_type', 'Data Type', '데이터 종류', 'VGROUP_WEIGHTS', LAYERS), bool('use_delete', 'Exact Match', '정확히 맞추기'),
    choice('layers_select_src', 'Source Layers', '원본 레이어', 'ACTIVE', SOURCES), choice('layers_select_dst', 'Destination Layers', '대상 레이어', 'ACTIVE', TARGETS),
  ], exec: (ctx, p) => {
    const own = active(ctx);
    const mod = p.modifier && own.modifiers.find((m) => m.name === p.modifier);
    if (p.modifier && !mod) return 'CANCELLED';
    const from = mod && ctx.doc.objects.find((o) => o.id === (mod.object ?? mod.target));
    const pairs = mod ? (from?.type === 'MESH' ? [[from, own]] : []) : pairsOf(ctx, false);
    const types = mod ? [mod.data_types ?? mod.dataTypes ?? p.data_type].flat().filter((t) => LAYERS.includes(t)) : [p.data_type];
    let done = 0;
    for (const [a, b] of pairs) for (const type of types) {
      const groups = boneGroups(ctx.doc, a);
      const names = p.layers_select_src === 'BONE_DEFORM' ? new Set(groups.deform) : p.layers_select_src === 'BONE_SELECT' ? new Set(groups.selected) : null;
      done += pairLayers(b.data, a.data, type, { from: p.layers_select_src, to: p.layers_select_dst, create: true, remove: p.use_delete, names }).pairs.length;
    }
    return done ? undefined : 'CANCELLED';
  } });
  // The same tools under the names scripts know them by.
  for (const [id, target] of [['object.skin_loose_mark_clear', 'mesh.skin_loose_mark_clear'], ['object.skin_root_mark', 'mesh.skin_root_mark'], ['object.skin_radii_equalize', 'mesh.skin_radii_equalize']]) register({ ...getOp(target), id });
  register({ id: 'object.voxel_size_edit', en: 'Edit Voxel Size', ko: '복셀 크기 편집', icon: 'mod-remesh', poll: meshActive, props: [num('size', 'Voxel Size', '복셀 크기', 0.1, 0.0001, undefined, 0.01)],
    exec: (ctx, p) => { active(ctx).data.remeshVoxelSize = Math.max(0.0001, p.size); return undefined; } });
}
