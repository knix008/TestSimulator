// The modifier that takes data over from another mesh. It is handed to the modifiers by the document, which has the meshes.
import { Matrix4 } from 'three';
import { transferData } from './datatransfer.js';
import { angleCorners, sharesOf } from './modcarry.js';
import { invertAffine } from './modifiers-more.js';
import { colorsOf } from './namedvalues.js';
import { transferTypes } from './transferkinds.js';

const TRANSFER_LAYERS = ['VGROUP_WEIGHTS', 'UV', 'COLOR_VERTEX', 'COLOR_CORNER'];
/** The mesh with one layer of a kind as the one in use; `name` is its name, or # and its number. Null when there is none. */
function onlyLayer(mesh, type, name) {
  const number = /^#\d+$/.test(name) ? Number(name.slice(1)) : null; const pick = (list) => (number !== null ? list[number] : list.find((x) => x.name === name));
  if (type === 'VGROUP_WEIGHTS') { const g = pick(mesh.vgroups ?? []); return g ? { ...mesh, vgroups: [g], activeGroup: 0 } : null; }
  if (type === 'UV') { const l = pick(mesh.uvLayers ?? (mesh.uvs ? [{ name: 'UVMap' }] : [])); const uvs = l && (l.uvs ?? mesh.uvs); return uvs ? { ...mesh, uvs, uvLayers: [{ name: l.name }], uvActive: 0 } : null; }
  const c = pick(colorsOf({ type: 'MESH', data: mesh })); return c ? { ...mesh, activeColor: c.name } : null;
}

/** Changes `out`, a copy of the mesh, by the modifier. */
export function transferInto(mesh, out, mod, ctx) {
  const source = mod.object != null ? ctx.meshOwn?.(mod.object) : null; const types = transferTypes(mod);
  if (!source || !types.length) return;
  const back = mod.useObjectTransform && invertAffine(ctx.matrixInLocal(mod.object)); const there = back ? new Matrix4().fromArray(back) : null; const bones = mod.groupsFrom === 'BONE_DEFORM' || mod.groupsFrom === 'BONE_SELECT' ? ctx.boneNames?.(mod.groupsFrom === 'BONE_SELECT') ?? [] : null;
  for (const type of types) {
    const own = type === 'VGROUP_WEIGHTS'; const one = (own ? mod.groupsFrom : mod.layersFrom) === 'NAMED' && TRANSFER_LAYERS.includes(type);
    let given = one ? onlyLayer(source, type, own ? mod.sourceGroup : mod.sourceLayer) : source; if (!given) continue;
    if (type === 'CUSTOM_NORMAL') { given = { ...given, cornerNormals: angleCorners(given) }; out.cornerNormals = angleCorners(out).map((f) => f.map((x) => [...x])); }
    transferData(out, given, {
      data_type: type, vert_mapping: mod.vertMapping, edge_mapping: mod.edgeMapping, loop_mapping: mod.cornerMapping, poly_mapping: mod.faceMapping, islands_precision: mod.islandsPrecision, use_create: mod.createLayers,
      use_max_distance: mod.useMaxDistance, max_distance: mod.maxDistance, ray_radius: mod.rayRadius, mix_mode: mod.mixMode, mix_factor: mod.mixFactor,
      layers_select_src: one ? 'ACTIVE' : own ? mod.groupsFrom : mod.layersFrom, layers_select_dst: own ? mod.groupsTo : mod.layersTo,
    }, { toSource: there, weights: sharesOf(mesh, mod), deform: bones, selected: bones });
  }
}
