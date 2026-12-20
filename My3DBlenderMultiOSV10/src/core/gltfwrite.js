// Writes scenes as glTF 2.0 with the settings of the reference's exporter: which objects, how their meshes, surfaces and skeletons go along, and which animations.
// glTF is Y up and this program Z up: (x, y, z) here is (x, z, -y) there, unless the file is to keep Z up.
import { Matrix4, Vector3 } from 'three';
import { bonePoseMatrices, restBoneMatrix } from './armature.js';
import { fromBytes } from './bytes64.js';
import { GEOMETRY_TYPES, defaultCamera, defaultLight, evaluatedArmature, evaluatedMesh, getMaterial, isVisible, setFrame, worldMatrix } from './doc.js';
import { addTracks, planClips } from './gltfanim.js';
import { materialWriter } from './gltfmaterialwrite.js';
import { writeMesh } from './gltfmeshwrite.js';
import { Out } from './gltfout.js';
import { intensityOf } from './gltfread.js';
import { STILL, TO_FILE, partsOf } from './gltfskin.js';
import { lensOf } from './lens.js';
import { encodePNG } from './paint.js';
import { pictureKind } from './picturefile.js';
import { readPng8 } from './png8.js';
import { SCENE_FIELDS, sceneInstances } from './scenes.js';
import { collectionTree, inCollections, objectCollections } from './viewlayers.js';

const DEG = Math.PI / 180;
const VARIANTS = 'KHR_materials_variants';

/** What the exporter does when it is asked without a word; the operator has the reference's own defaults (sceneexport.js). */
export const WRITE_DEFAULTS = {
  export_format: 'GLB', export_copyright: '', export_yup: true, export_extras: true, export_import_convert_lighting_mode: 'SPEC', name: 'scene',
  use_selection: false, use_visible: true, use_renderable: false, use_active_scene: true, use_active_collection: false, use_active_collection_with_nested: true, collection: '', at_collection_center: false,
  export_cameras: true, export_lights: true, export_hierarchy_flatten_objs: false, export_hierarchy_full_collections: false, export_gn_mesh: false, export_gpu_instances: false,
  export_apply: true, export_texcoords: true, export_normals: true, export_tangents: false, export_attributes: false, use_mesh_edges: false, use_mesh_vertices: false, export_shared_accessors: false,
  export_vertex_color: 'MATERIAL', export_vertex_color_name: 'Color', export_all_vertex_colors: true, export_active_vertex_color_when_no_material: true,
  export_materials: 'EXPORT', export_image_format: 'AUTO', export_jpeg_quality: 75, export_image_quality: 75, export_image_add_webp: false, export_image_webp_fallback: false, export_texture_dir: '', export_unused_images: false,
  export_draco_mesh_compression_enable: false, export_draco_mesh_compression_level: 6, export_draco_position_quantization: 14, export_draco_normal_quantization: 10, export_draco_texcoord_quantization: 12,
  export_draco_color_quantization: 10, export_draco_generic_quantization: 12,
  export_morph: true, export_morph_normal: true, export_morph_tangent: false, export_morph_animation: true, export_morph_reset_sk_data: true, export_try_sparse_sk: true, export_try_omit_sparse_sk: false,
  export_skins: true, export_influence_nb: 4, export_all_influences: false, export_def_bones: false, export_hierarchy_flatten_bones: false, export_armature_object_remove: false, export_leaf_bone: false, export_rest_position_armature: true,
  export_animations: true, export_animation_mode: 'ACTIONS', export_current_frame: false, export_frame_range: false, export_frame_step: 1, export_force_sampling: true, export_sampling_interpolation_fallback: 'LINEAR',
  export_nla_strips_merged_animation_name: 'Animation', export_merge_animation: 'ACTION', export_anim_single_armature: true, export_anim_scene_split_object: true, export_reset_pose_bones: true, export_bake_animation: false,
  export_negative_frame: 'SLIDE', export_anim_slide_to_zero: false, export_optimize_animation_size: true, export_optimize_animation_keep_anim_armature: true, export_optimize_animation_keep_anim_object: false,
  export_convert_animation_pointer: false,
};

const SHARED = new Set(['verts', 'faces', 'loose', 'uvs', 'uvLayers', 'attributes', 'colors', 'cornerNormals', 'faceMat', 'faceSmooth', 'vgroups', 'marks', 'cache', 'fcurves', 'action', 'samples', 'images', 'texts', 'actions', 'nodes', 'brushes', 'file', 'dataUrl']);
/** A document whose values can be played with: what is long and never played is the document's own. */
export function stageOf(doc) {
  const made = new Map();
  const copy = (x) => {
    if (!x || typeof x !== 'object') return x;
    if (made.has(x)) return made.get(x);
    if (Array.isArray(x)) { const out = []; made.set(x, out); for (const y of x) out.push(copy(y)); return out; }
    if (Object.getPrototypeOf(x) !== Object.prototype) return x;
    const out = {};
    made.set(x, out);
    for (const k of Object.keys(x)) out[k] = SHARED.has(k) ? x[k] : copy(x[k]);
    return out;
  };
  return copy(doc);
}

const extrasOf = (thing) => (thing?.customProps && Object.keys(thing.customProps).length ? { extras: JSON.parse(JSON.stringify(thing.customProps)) } : {});
/** Only what is not as it would be anyway. */
const said = (p) => Object.fromEntries(Object.entries(p).filter(([k, v]) => v.some((x, i) => Math.abs(x - STILL[k][i]) > 1e-9)));
const KINDS = new Set(['EMPTY', 'ARMATURE', 'CAMERA', 'LIGHT']);

/**
 * The scene as a file. `options`: the settings above, plus `pixels(image)` → { width, height, rgba } and `encode({ width, height, rgba }, mime, quality)` → bytes, for pictures this code cannot
 * open or make itself, and `objects` (a set of ids: nothing else goes along). Returns the bytes of a .glb, or { files: [{ name, bytes }] }; `.left`: what could not go along.
 */
export function exportGLTFScene(doc, options = {}) {
  const set = { ...WRITE_DEFAULTS, ...options };
  if (options.selectedOnly) set.use_selection = true;
  if (options.uv === false) set.export_texcoords = false;
  const left = new Set();
  const out = new Out({ version: '2.0', generator: 'My3DBlender', ...(set.export_copyright ? { copyright: set.export_copyright } : {}) });
  const { json } = out;
  const toFile = set.export_yup ? TO_FILE : new Matrix4();
  const back = toFile.clone().invert();
  const turn = set.export_yup ? (x, y, z) => [x, z, -y || 0] : (x, y, z) => [x, y, z];

  // ── pictures, textures and materials
  const samplers = new Map();
  const samplerOf = ({ wrapS, wrapT, closest }) => {
    const key = `${wrapS}|${wrapT}|${Boolean(closest)}`;
    if (!samplers.has(key)) samplers.set(key, json.samplers.push({ magFilter: closest ? 9728 : 9729, minFilter: closest ? 9984 : 9987, ...(wrapS !== 10497 ? { wrapS } : {}), ...(wrapT !== 10497 ? { wrapT } : {}) }) - 1);
    return samplers.get(key);
  };
  const imageById = (id) => doc.images?.find((i) => i.id === id) ?? null;
  const bytesOf = (image) => (image?.dataUrl?.startsWith('data:') ? fromBytes(image.dataUrl.slice(image.dataUrl.indexOf(',') + 1)) : null);
  const seenPixels = new Map();
  const pixels = (id) => {
    if (!seenPixels.has(id)) { const image = imageById(id); const bytes = bytesOf(image); seenPixels.set(id, image ? set.pixels?.(image) ?? (bytes ? readPng8(bytes) : null) : null); }
    return seenPixels.get(id);
  };
  const webp = new Map(); // the number of a picture → the one that is the same as WebP
  const written = new Map();
  /** The number of a picture in the file, in the form that was asked for: the document's own by `id`, or one put together here. */
  const imageOf = (id, name, make) => {
    const key = id ?? make;
    if (written.has(key)) return written.get(key);
    const image = id ? imageById(id) : null;
    const label = image?.name ?? name;
    let bytes = bytesOf(image);
    let mime = bytes ? pictureKind(bytes).mime : null;
    const plain = ['image/png', 'image/jpeg', 'image/webp'];
    const wanted = { JPEG: 'image/jpeg', WEBP: 'image/webp' }[set.export_image_format] ?? (plain.includes(mime) ? mime : 'image/png');
    const as = (type) => {
      const px = make ?? pixels(id);
      if (!px) return null;
      return set.encode?.(px, type, (type === 'image/jpeg' ? set.export_jpeg_quality : set.export_image_quality) / 100) ?? (type === 'image/png' ? encodePNG(px) : null);
    };
    if (mime !== wanted) {
      const made = as(wanted);
      if (made) [bytes, mime] = [made, wanted];
      else {
        if (!bytes || !plain.includes(mime)) { bytes = as('image/png'); mime = 'image/png'; }
        if (bytes) left.add(`Image ${label}: kept as ${mime.slice(6).toUpperCase()}`);
      }
    }
    let index = null;
    if (!bytes) left.add(`Image ${label}: it has no data`);
    else {
      index = out.picture(label, bytes, mime);
      if (set.export_image_add_webp && mime !== 'image/webp') { const same = as('image/webp'); if (same) webp.set(index, out.picture(label, same, 'image/webp')); else left.add(`Image ${label}: no WebP picture could be made here`); }
      if (set.export_image_webp_fallback && mime === 'image/webp') { const same = as('image/png'); if (same) { const other = out.picture(label, same, 'image/png'); webp.set(other, index); index = other; } else left.add(`Image ${label}: no PNG picture could be made here`); }
    }
    written.set(key, index);
    return index;
  };
  const textures = new Map();
  const pictures = {
    extras: set.export_extras, pixels,
    index: (id, how) => {
      if (set.export_image_format === 'NONE') return null;
      const source = typeof id === 'string' ? imageOf(id) : imageOf(null, id.name, id.make);
      if (source == null) return null;
      const sampler = samplerOf(how);
      const key = `${source}|${sampler}`;
      if (!textures.has(key)) {
        const own = json.images[source].mimeType === 'image/webp';
        const other = own ? source : webp.get(source);
        if (other != null) out.use('EXT_texture_webp', own);
        textures.set(key, json.textures.push({ sampler, ...(own ? {} : { source }), ...(other != null ? { extensions: { EXT_texture_webp: { source: other } } } : {}) }) - 1);
      }
      return textures.get(key);
    },
  };
  const surface = materialWriter(doc, { pictures, note: (text) => left.add(text), use: (name) => out.use(name) });
  const materials = new Map();
  const materialOf = (id, maps) => {
    const m = getMaterial(doc, id);
    if (!m || set.export_materials === 'NONE') return { index: null, colors: [] };
    const key = `${id}|${maps.join('|')}`;
    if (!materials.has(key)) {
      const made = set.export_materials === 'PLACEHOLDER' ? { json: { name: m.name }, colors: [] } : set.export_materials === 'VIEWPORT' ? { json: { name: m.name, doubleSided: !m.backfaceCulling, pbrMetallicRoughness: viewportOf(m) }, colors: [] } : surface(m, maps);
      // The same surface for meshes whose maps stand alike is one material.
      const text = JSON.stringify(made.json);
      const like = [...materials].find(([k, o]) => k.startsWith(`${id}|`) && o.text === text)?.[1];
      materials.set(key, { ...made, text, index: like ? like.index : json.materials.push(made.json) - 1 });
    }
    return materials.get(key);
  };
  const variantNames = doc.materialVariants ?? [];

  // ── scenes
  const waiting = set.use_active_scene || set.use_selection ? [] : (doc.scenes ?? []).filter((s) => s.state);
  const meshes = new Map();
  const cameras = new Map();
  const lights = new Map();
  const write = (d, name) => {
    const world = sceneNodes(d);
    json.scenes.push({ name, ...(world.roots.length ? { nodes: world.roots } : {}), ...(set.export_extras ? extrasOf(d) : {}) });
    return world;
  };
  const worlds = [write(doc, doc.scenes?.find((s) => s.id === doc.activeScene)?.name ?? 'Scene'), ...waiting.map((s) => write({ ...doc, ...Object.fromEntries(SCENE_FIELDS.map((k) => [k, undefined])), ...s.state, scenes: doc.scenes, activeScene: s.id }, s.name))];
  if (set.export_animations) for (const w of worlds) if (w.objects.length) addTracks(out, planClips(w, set), w, set);
  if (set.export_unused_images && set.export_image_format !== 'NONE') for (const im of doc.images ?? []) imageOf(im.id);
  if (json.meshes.some((m) => m.primitives.some((p) => p.extensions?.[VARIANTS]))) { out.use(VARIANTS); (json.extensions ??= {})[VARIANTS] = { variants: variantNames.map((name) => ({ name })) }; }
  if (lights.size) { out.use('KHR_lights_punctual'); (json.extensions ??= {}).KHR_lights_punctual = { lights: [...lights.values()].map((l) => l.json) }; }
  const result = out.finish(set.export_format, { name: set.name, folder: set.export_texture_dir });
  result.left = [...left];
  return result;

  /** The nodes of one scene and what they show. What comes back lets its animations be played: see gltfanim.js. */
  function sceneNodes(d) {
    const stage = stageOf(d);
    const picked = chosen(d, set);
    const objects = stage.objects.filter((o) => picked.has(o.id));
    const ids = new Map(objects.map((o) => [o.id, o]));
    if (set.export_animations && !set.export_current_frame && d.objects.some((o) => o.anim || o.data?.anim || o.drivers?.length || o.cache?.transform)) setFrame(stage, 0);
    const shift = centerOf(stage, set, objects);
    const base = shift ? toFile.clone().multiply(shift) : toFile;
    // Cameras, lights and bones are turned with the world but not in themselves.
    const inFile = (m, ahead) => { const w = base.clone().multiply(m); return ahead ? w : w.multiply(back); };
    const placeOf = (o) => inFile(worldMatrix(stage, o), o.type === 'CAMERA' || o.type === 'LIGHT');
    const rigs = new Map(); // armature → { list: [{ bone, at, parent, node }], gone (it has no node itself), skins, still }
    const nodeOf = new Map();
    const roots = [];
    const add = (node, parent) => { const i = json.nodes.push(node) - 1; if (parent == null) roots.push(i); else (json.nodes[parent].children ??= []).push(i); return i; };
    const parentOf = (o) => (o.parent && !set.export_hierarchy_flatten_objs ? ids.get(o.parent) ?? null : null);
    const kids = new Map();
    for (const o of objects) { const p = parentOf(o)?.id ?? null; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(o); }
    const heldBy = (o, p) => (p.type === 'ARMATURE' && o.parentType?.startsWith('BONE') ? rigs.get(p.id)?.list.find((j) => j.bone.name === o.parentBone) ?? null : null);
    const posed = (o, rest = false) => (rest ? o.data.bones.map(restBoneMatrix) : bonePoseMatrices(evaluatedArmature(stage, o)));
    const jointPlace = (o, matrices, at) => inFile(worldMatrix(stage, o).clone().multiply(matrices[at]), true);
    /** Where what an object hangs on stands now, in the file's axes; null at the top. */
    const parentPlace = (o) => {
      const p = parentOf(o);
      if (!p) return null;
      const joint = heldBy(o, p);
      return joint ? jointPlace(p, posed(p), joint.at) : rigs.get(p.id)?.gone ? parentPlace(p) : placeOf(p);
    };
    const localOf = (o) => { const up = parentPlace(o); return up ? up.invert().multiply(placeOf(o)) : placeOf(o); };
    /** Every joint against the one above it: [{ node, local }]. */
    const jointsNow = (o, rest = false) => {
      const { list, gone } = rigs.get(o.id);
      const matrices = posed(o, rest);
      const here = base.clone().multiply(worldMatrix(stage, o));
      const home = (gone ? parentPlace(o) ?? new Matrix4() : placeOf(o)).invert().multiply(here);
      return list.map((j) => ({ node: j.node, local: (j.parent == null ? home.clone() : matrices[j.parent].clone().invert()).multiply(matrices[j.at]) }));
    };
    const shows = []; // { obj, node, keys }: whose shape keys go along
    const deforming = (b) => !set.export_def_bones || b.deform !== false;

    const rigging = (o, node, home, gone) => {
      const { bones } = o.data;
      const kept = bones.map((_, i) => i).filter((i) => deforming(bones[i]));
      const held = new Set(kept);
      const above = (i) => { let p = bones[i].parent; while (p != null && p >= 0 && !held.has(p)) p = bones[p].parent; return p == null || p < 0 || set.export_hierarchy_flatten_bones ? null : p; };
      const list = [];
      const at = new Map();
      rigs.set(o.id, { list, gone, home, skins: new Map(), still: null });
      const go = (i) => {
        const p = above(i);
        const n = add({ name: bones[i].name, ...(set.export_extras ? extrasOf(bones[i]) : {}) }, p == null ? home : at.get(p));
        at.set(i, n);
        list.push({ bone: bones[i], at: i, parent: p, node: n });
        kept.filter((k) => above(k) === i).forEach(go);
        if (set.export_leaf_bone && !bones.some((b) => b.parent === i)) add({ name: `${bones[i].name}_leaf`, translation: [0, Math.hypot(...[0, 1, 2].map((k) => bones[i].tail[k] - bones[i].head[k])), 0] }, n);
      };
      kept.filter((i) => above(i) == null).forEach(go);
      for (const { node: n, local } of jointsNow(o, set.export_rest_position_armature)) Object.assign(json.nodes[n], said(partsOf(local)));
    };
    const armatureOf = (o) => (set.export_skins && o.type === 'MESH' ? o.modifiers?.find((m) => m.type === 'ARMATURE' && m.show !== false && ids.get(m.object)?.type === 'ARMATURE') ?? null : null);
    const visit = (o, parentNode) => {
      const p = parentOf(o);
      const under = (p && heldBy(o, p)?.node) ?? parentNode;
      // An armature with one bone at its root can do without a node of its own.
      const gone = o.type === 'ARMATURE' && set.export_skins && set.export_armature_object_remove && o.data.bones.filter((b) => b.parent == null && deforming(b)).length === 1 && o.data.bones.some((b) => b.parent == null);
      let index = under;
      if (!gone) {
        const node = { name: o.name };
        // What an armature holds stands where the armature does: a place of its own would say nothing.
        if (!armatureOf(o)) Object.assign(node, said(partsOf(localOf(o))));
        if (set.export_extras) Object.assign(node, extrasOf(o));
        index = add(node, under);
      }
      nodeOf.set(o.id, gone ? null : index);
      if (o.type === 'ARMATURE' && set.export_skins) rigging(o, index, index, gone);
      const below = kids.get(o.id) ?? [];
      const crowd = set.export_gpu_instances && o.type === 'EMPTY' && below.length > 1 && below.every((c) => c.type === 'MESH' && c.data === below[0].data && !c.modifiers.length && !c.anim && !kids.get(c.id)?.length && JSON.stringify(c.materials) === JSON.stringify(below[0].materials)) ? meshNode(below[0]) : null;
      if (!crowd) { for (const c of below) visit(c, index); return; }
      const places = below.map((c) => partsOf(localOf(c)));
      const list = (k) => Float32Array.from(places.flatMap((x) => x[k]));
      out.use('EXT_mesh_gpu_instancing', true);
      add({ name: `${o.name}.Instances`, mesh: crowd.mesh, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: out.accessor(list('translation'), 'VEC3'), ROTATION: out.accessor(list('rotation'), 'VEC4'), SCALE: out.accessor(list('scale'), 'VEC3') } } } }, index);
    };
    const groups = new Map();
    const groupOf = (id) => {
      const c = d.collections.find((x) => x.id === id);
      if (!set.export_hierarchy_full_collections || !c?.parent) return null;
      if (!groups.has(id)) groups.set(id, add({ name: c.name, ...(set.export_extras ? extrasOf(c) : {}) }, groupOf(c.parent)));
      return groups.get(id);
    };
    for (const o of kids.get(null) ?? []) visit(o, groupOf(objectCollections(o)[0]));

    // ── what the nodes show
    for (const o of objects) {
      const index = nodeOf.get(o.id);
      const node = json.nodes[index];
      if (!node) continue;
      const own = set.export_extras ? extrasOf(o.data) : {};
      if (o.type === 'CAMERA') {
        const key = d.objects.find((x) => x.id === o.id).data ?? o.id;
        if (!cameras.has(key)) cameras.set(key, json.cameras.push({ name: o.dataName ?? o.name, ...own, ...cameraOf({ ...defaultCamera(), ...o.data }, stage) }) - 1);
        node.camera = cameras.get(key);
      } else if (o.type === 'LIGHT') {
        const key = d.objects.find((x) => x.id === o.id).data ?? o.id;
        const l = { ...defaultLight(), ...o.data };
        if (l.kind === 'AREA') left.add(`Light ${o.name}: an area light is written as a point light`);
        if (!lights.has(key)) lights.set(key, { index: lights.size, json: { name: o.dataName ?? o.name, ...own, ...lightOf(l, set.export_import_convert_lighting_mode) } });
        node.extensions = { KHR_lights_punctual: { light: lights.get(key).index } };
      } else if (GEOMETRY_TYPES.has(o.type)) {
        const made = meshNode(o);
        if (!made) continue;
        node.mesh = made.mesh;
        if (made.skin != null) node.skin = made.skin;
        if (!made.keys.length) continue;
        shows.push({ obj: o, node: index, keys: made.keys });
        const now = made.keys.map((i) => o.data.shapeKeys[i].value ?? 0);
        if (now.some((v, i) => v !== json.meshes[made.mesh].weights[i])) node.weights = now;
      }
    }
    // What stands in a scene without being an object of it: a collection shown by an empty, copies on points and faces.
    for (const { object, matrix, owner } of sceneInstances(stage, { nodes: set.export_gn_mesh, render: true })) {
      const holder = nodeOf.get(owner.id);
      if (holder == null || !GEOMETRY_TYPES.has(object.type)) continue;
      const made = meshNode(object, true);
      if (made) add({ name: object.name, mesh: made.mesh, ...said(partsOf(placeOf(owner).invert().multiply(inFile(matrix, false)))) }, holder);
    }
    return { stage, objects, rigs, nodeOf, roots, shows, localOf, jointsNow, nodes: json.nodes, zUp: !set.export_yup, flat: set.export_hierarchy_flatten_objs, shifted: Boolean(shift) };

    /** { mesh, skin, keys (which shape keys go along) } of an object, made once for all that show the same. `loose`: an instance, which is shown as it stands now. */
    function meshNode(o, loose = false) {
      const bound = loose ? null : armatureOf(o);
      const source = o.asIs ? o : d.objects.find((x) => x.id === o.id) ?? o;
      const kept = (o.modifiers ?? []).map((m, i) => (m !== bound && (set.export_apply || o.type !== 'MESH' || (loose && m.type === 'ARMATURE')) ? i : -1)).filter((i) => i >= 0);
      const active = kept.some((i) => o.modifiers[i].show !== false);
      const keys = o.type === 'MESH' && set.export_morph && !active && o.data.keysRelative !== false ? (o.data.shapeKeys ?? []).map((_, i) => i).filter((i) => !o.data.shapeKeys[i].mute && o.data.shapeKeys[i].verts?.length === o.data.verts.length) : [];
      const plain = o.type === 'MESH' && !active && !source.cache?.points && !source.cache?.cloth && !source.fluid;
      const rig = bound ? ids.get(bound.object) : null;
      const key = plain ? source.data : o.asIs ? o.data : o.id;
      const held = meshes.get(key) ?? meshes.set(key, []).get(key);
      const like = JSON.stringify([o.materials ?? [], o.materialVariants ?? null, rig?.id ?? null, rig ? worldMatrix(stage, o).elements.map((x) => x.toFixed(6)) : null, keys, plain && !keys.length ? (o.data.shapeKeys ?? []).map((k) => k.value) : null]);
      const known = held.find((h) => h.like === like);
      if (known) return known;
      const view = o.asIs ? o : { ...source, modifiers: kept.map((i) => source.modifiers[i]) };
      if (keys.length) view.data = { ...source.data, shapeKeys: [] };
      let mesh = evaluatedMesh(d, view, { render: true, ...(set.export_gn_mesh ? { apart: {} } : {}) });
      if (!mesh?.verts?.length) return null;
      if (keys.length) mesh = { ...mesh, shapeKeys: source.data.shapeKeys };
      const list = mesh.materials ?? o.materials ?? [];
      const material = (slot, maps) => {
        const m = materialOf(list[slot] ?? (mesh.faceMat ? null : list[0]), maps);
        const mappings = new Map();
        if (m.index != null) for (const [variant, id] of Object.entries(o.materialVariants?.[slot] ?? {})) { const v = variantNames.indexOf(variant); const { index } = materialOf(id, maps); if (v >= 0 && index != null) mappings.set(index, [...(mappings.get(index) ?? []), v]); }
        return { index: m.index, colors: m.colors, ...(mappings.size ? { mappings: [...mappings].map(([n, variants]) => ({ material: n, variants })) } : {}) };
      };
      const skin = rig ? skinFor(o, rig, mesh) : null;
      const body = writeMesh(out, mesh, { set, material, turn, skin, keys: keys.map((i) => source.data.shapeKeys[i]) });
      if (!body) return null;
      const extras = { ...(set.export_extras ? extrasOf(o.data).extras : {}), ...(keys.length ? { targetNames: body.names } : {}) };
      const made = { like, mesh: json.meshes.push({ name: o.dataName ?? o.name, primitives: body.primitives, ...(keys.length ? { weights: keys.map((i) => o.data.shapeKeys[i].value ?? 0) } : {}), ...(Object.keys(extras).length ? { extras } : {}) }) - 1, skin: skin?.index ?? null, keys };
      held.push(made);
      return made;
    }

    /** The skin by which an armature holds a mesh: { index, names, still }. What no bone holds gets a joint that moves with the armature alone. */
    function skinFor(o, rig, mesh) {
      const rigged = rigs.get(rig.id);
      if (!rigged?.list.length) return null;
      const names = rigged.list.map((j) => j.bone.name);
      const known = new Set(names);
      const held = new Uint8Array(mesh.verts.length);
      for (const g of mesh.vgroups ?? []) if (known.has(g.name)) for (const [v, w] of Object.entries(g.w)) if (w > 0) held[v] = 1;
      const free = held.includes(0);
      const bind = inFile(worldMatrix(stage, o), false);
      const key = `${bind.elements.map((x) => x.toFixed(7)).join()}|${free}`;
      if (!rigged.skins.has(key)) {
        const joints = rigged.list.map((j) => j.node);
        const rest = posed(rig, true);
        const inverses = rigged.list.map((j) => jointPlace(rig, rest, j.at).invert().multiply(bind));
        if (free) {
          rigged.still ??= add({ name: 'neutral_bone' }, rigged.home);
          joints.push(rigged.still);
          inverses.push(((rigged.gone ? parentPlace(rig) : placeOf(rig)) ?? new Matrix4()).invert().multiply(bind));
        }
        const inverseBindMatrices = out.accessor(Float32Array.from(inverses.flatMap((m) => [...m.elements])), 'MAT4');
        rigged.skins.set(key, json.skins.push({ name: rig.dataName ?? rig.name, joints, inverseBindMatrices, ...(nodeOf.get(rig.id) == null ? {} : { skeleton: nodeOf.get(rig.id) }) }) - 1);
      }
      return { index: rigged.skins.get(key), names, still: free ? names.length : null };
    }
  }
}

/** Which objects go along, by the settings. */
function chosen(doc, set) {
  const within = set.use_active_collection ? (set.use_active_collection_with_nested ? collectionTree(doc, doc.activeCollection) : new Set([doc.activeCollection])) : null;
  const named = set.collection ? doc.collections.find((c) => c.name === set.collection || c.id === set.collection) : null;
  const inNamed = set.collection ? (named ? collectionTree(doc, named.id) : new Set()) : null;
  return new Set(doc.objects.filter((o) => (GEOMETRY_TYPES.has(o.type) || KINDS.has(o.type))
    && (!set.objects || set.objects.has(o.id)) && (!set.use_selection || doc.selected.includes(o.id)) && (!set.use_visible || isVisible(doc, o)) && (!set.use_renderable || !o.hideRender || o.hideRender === 'never')
    && (!within || inCollections(o, within)) && (!inNamed || inCollections(o, inNamed))
    && (o.type !== 'CAMERA' || set.export_cameras) && (o.type !== 'LIGHT' || set.export_lights)).map((o) => o.id));
}
/** Everything moved so that the middle of the topmost objects of a collection is the origin. */
function centerOf(doc, set, objects) {
  if (!set.at_collection_center || !set.collection) return null;
  const ids = new Set(objects.map((o) => o.id));
  const tops = objects.filter((o) => !ids.has(o.parent));
  if (!tops.length) return null;
  const at = new Vector3();
  for (const o of tops) at.add(new Vector3().setFromMatrixPosition(worldMatrix(doc, o)));
  return new Matrix4().setPosition(at.divideScalar(-tops.length));
}

const viewportOf = (m) => ({ baseColorFactor: [...(m.baseColor ?? [0.8, 0.8, 0.8]).slice(0, 3), m.alpha ?? 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.4 });

function cameraOf(c, doc) {
  const aspect = (doc.render?.width ?? 16) / (doc.render?.height ?? 9);
  const { half } = lensOf(c, aspect, 1);
  const [znear, zfar] = [c.clipStart ?? 0.1, c.clipEnd ?? 1000];
  return c.kind === 'ORTHO' ? { type: 'orthographic', orthographic: { xmag: half, ymag: half / aspect, znear, zfar } } : { type: 'perspective', perspective: { aspectRatio: aspect, yfov: 2 * Math.atan(half / aspect), znear, zfar } };
}
function lightOf(l, mode) {
  const type = { SUN: 'directional', SPOT: 'spot' }[l.kind] ?? 'point';
  const outer = ((l.spotSize ?? 45) * DEG) / 2;
  return {
    type, color: l.color.slice(0, 3), intensity: intensityOf(l.kind === 'SUN' ? 'SUN' : 'POINT', l.energy, mode), ...(l.range != null ? { range: l.range } : {}),
    ...(type === 'spot' ? { spot: { innerConeAngle: Math.max(0, outer - outer * (l.spotBlend ?? 0)), outerConeAngle: Math.min(Math.PI / 2, outer) } } : {}),
  };
}
