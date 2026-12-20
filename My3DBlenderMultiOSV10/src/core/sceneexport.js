// Scenes to files with settings: what may go into a file, how its meshes are made, and the kinds of file a collection can keep exporters for.
import { exportABCScene } from './abcscene.js';
import { exportDAEScene } from './daescene.js';
import { evaluatedMesh, GEOMETRY_TYPES, isVisible } from './doc.js';
import { exportFBXScene } from './fbxscene.js';
import { exportGLTFScene } from './gltf.js';
import { GLTF_EXPORT, unmet } from './gltfprops.js';
import { bool, choice, flags, given, int, num } from './opprops.js';
import { DAE_EXPORT, USD_EXPORT, unmetOf } from './sceneprops.js';
import { exportUSDScene } from './usdscene.js';

const KINDS = ['EMPTY', 'CAMERA', 'LIGHT', 'ARMATURE', 'MESH', 'OTHER'];
const CURVES = new Set(['CURVE', 'CURVES', 'SURFACE', 'TEXT']);
const kindOf = (o) => (['EMPTY', 'CAMERA', 'LIGHT', 'ARMATURE', 'MESH'].includes(o.type) ? o.type : 'OTHER');
const usable = (doc, o) => isVisible(doc, o) && (GEOMETRY_TYPES.has(o.type) || KINDS.includes(o.type));

const SELECTED = (name) => [bool(name, 'Selected Only', '선택만'), given('selected', false)];
const MODS = (name) => bool(name, 'Apply Modifiers', '모디파이어 적용', true);
const TRIS = (name) => bool(name, 'Triangulated Mesh', '삼각형으로');
const UVS = (name) => bool(name, 'UV Coordinates', 'UV 좌표', true);
const ANIM = (name) => bool(name, 'Animation', '애니메이션', true);
const SIZE = num('global_scale', 'Scale', '크기', 1, 0.0001, 1000, 0.1);
// USD: the reference's settings; the kind of file goes by the ending (.usda text, .usdc binary, .usdz packed with its pictures).
const usd = (id, en, ko, ext) => ({
  id, en, ko, ext, props: USD_EXPORT,
  make: (doc, p, tools) => {
    const selected = p.selected_objects_only || p.selected;
    if (!doc.objects.some((o) => usable(doc, o) && (tools.ids ? tools.ids.has(o.id) : !selected || doc.selected.includes(o.id)))) return null;
    const made = exportUSDScene(doc, { ...p, selected_objects_only: selected && !tools.ids, objects: tools.ids, kind: ext, name: tools.name, pixels: tools.pixels, encode: tools.encode });
    return told(made, unmetOf(p));
  },
});

const told = (made, more) => { const out = typeof made === 'string' ? new TextEncoder().encode(made) : made; out.left = [...new Set([...more, ...(made.left ?? [])])]; return out; };

/** The files a whole scene goes into: { id, en, ko, ext, props, make(doc, values, { ids, name, pixels, encode }) → bytes or { files }, `.left` what did not go along, null where nothing goes in },
 * or `read(values)` → settings and `write(doc, settings)` → bytes or text. `ext` may hang on the values. */
export const SCENE_FILES = [
  {
    id: 'export_scene.gltf', en: 'glTF 2.0 (.glb, .gltf)', ko: 'glTF 2.0 (.glb, .gltf)', ext: (p) => (p.export_format === 'GLB' ? 'glb' : 'gltf'), props: GLTF_EXPORT,
    make: (doc, p, tools) => {
      const selected = p.use_selection || p.selected;
      if (!doc.objects.some((o) => usable(doc, o) && (tools.ids ? tools.ids.has(o.id) : !selected || doc.selected.includes(o.id)))) return null;
      return told(exportGLTFScene(doc, { ...p, use_selection: selected && !tools.ids, objects: tools.ids, name: tools.name, pixels: tools.pixels, encode: tools.encode }), unmet(p));
    },
  },
  {
    id: 'export_scene.fbx', en: 'FBX (.fbx)', ko: 'FBX (.fbx)', ext: 'fbx',
    props: [...SELECTED('use_selection'), SIZE, flags('object_types', 'Object Types', '오브젝트 종류', KINDS, KINDS), MODS('use_mesh_modifiers'), TRIS('use_triangles'), ANIM('bake_anim')],
    read: (p) => ({ selected: p.use_selection, scale: p.global_scale, modifiers: p.use_mesh_modifiers, triangulate: p.use_triangles, animation: p.bake_anim, allows: (o) => [...p.object_types].includes(kindOf(o)) }),
    write: (doc, s) => exportFBXScene(doc, { selectedOnly: true, scale: s.scale }),
  },
  usd('wm.usd_export', 'Universal Scene Description (.usda)', 'USD (.usda)', 'usda'),
  usd('wm.usdc_export', 'Universal Scene Description, binary (.usdc)', 'USD 바이너리 (.usdc)', 'usdc'),
  usd('wm.usdz_export', 'Universal Scene Description (.usdz)', 'USD (.usdz)', 'usdz'),
  {
    id: 'wm.alembic_export', en: 'Alembic (.abc)', ko: 'Alembic (.abc)', ext: 'abc',
    props: [...SELECTED('selected'), SIZE, bool('init_scene_frame_range', 'Whole Animation', '애니메이션 전체', true), { ...int('start', 'Start Frame', '시작 프레임', 1, -1048574, 1048574), when: (p) => !p.init_scene_frame_range }, { ...int('end', 'End Frame', '끝 프레임', 250, -1048574, 1048574), when: (p) => !p.init_scene_frame_range }, UVS('uvs'), TRIS('triangulate')].filter((p, i, all) => all.findIndex((x) => x.name === p.name) === i),
    read: (p) => ({ selected: p.selected, scale: p.global_scale, uv: p.uvs, triangulate: p.triangulate, start: p.init_scene_frame_range ? null : p.start, end: p.init_scene_frame_range ? null : p.end }),
    write: (doc, s) => exportABCScene(doc, { selectedOnly: true, uv: s.uv, scale: s.scale, start: s.start, end: s.end }),
  },
  {
    id: 'wm.collada_export', en: 'Collada (.dae)', ko: 'Collada (.dae)', ext: 'dae', props: DAE_EXPORT,
    read: (p) => ({ selected: p.selected, modifiers: p.apply_modifiers, triangulate: p.triangulate, animation: p.include_animations }),
    write: (doc) => exportDAEScene(doc, { selectedOnly: true }),
  },
];

const still = (a) => (a ? { ...a, fcurves: {}, nla: [] } : a);
/** A mesh cut into triangles. Where only a skeleton bends it, the mesh itself is cut, so that its shape keys and weights stay what they are. */
function cut(doc, o) {
  const knife = { id: 'cut', type: 'TRIANGULATE', show: true, showRender: true };
  if (o.type !== 'MESH' || (o.modifiers ?? []).some((m) => m.type !== 'ARMATURE' && m.show !== false)) return { ...o, modifiers: [...(o.modifiers ?? []), knife] };
  const { data } = o;
  const made = evaluatedMesh(doc, { ...o, data: { ...data, shapeKeys: [] }, modifiers: [knife] }, { render: true });
  return { ...o, data: { ...made, ...(data.shapeKeys ? { shapeKeys: data.shapeKeys } : {}), ...(data.anim ? { anim: data.anim } : {}) } };
}
/** The document as a file is to see it; the one given stays as it is. */
export function forExport(doc, s, ids = null) {
  const wanted = new Set(doc.objects.filter((o) => usable(doc, o) && (ids ? ids.has(o.id) : !s.selected || doc.selected.includes(o.id)) && s.allows?.(o) !== false).map((o) => o.id));
  const objects = doc.objects.map((o) => {
    let out = { ...o };
    if (s.animation === false) { out.anim = still(o.anim); if (o.data?.anim) out.data = { ...o.data, anim: still(o.data.anim) }; }
    if (!wanted.has(o.id)) return out;
    if (s.shapes === false && o.data?.shapeKeys?.length) {
      const flat = evaluatedMesh(doc, { ...o, modifiers: [] }, { render: true });
      out.data = { ...out.data, verts: flat.verts, shapeKeys: [] };
    }
    if (s.modifiers === false && o.type === 'MESH') out.modifiers = (o.modifiers ?? []).filter((m) => m.type === 'ARMATURE');
    if (s.materials === false) out.materials = [];
    if (s.triangulate && GEOMETRY_TYPES.has(o.type)) out = cut(doc, out);
    return out;
  });
  return { ...doc, objects, selected: [...wanted] };
}
export const endingOf = (file, values) => (typeof file.ext === 'function' ? file.ext(values) : file.ext);
/** One of SCENE_FILES written with values of its settings: bytes, text or { files }; null where nothing of the scene goes in. */
export function writeSceneFile(doc, file, values, ids = null, tools = {}) {
  if (file.make) return file.make(doc, values, { name: 'scene', ...tools, ids });
  const s = file.read(values);
  if (values.selected) s.selected = true;
  const seen = forExport(doc, s, ids);
  return seen.selected.length ? file.write(seen, s) : null;
}
