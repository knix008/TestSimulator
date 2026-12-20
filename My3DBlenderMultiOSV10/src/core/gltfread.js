// Reads glTF 2.0 into the scene as the reference's importer does: hierarchy, shared meshes, materials with every slot, skins on armatures with their rest pose,
// every animation as an action with slots, morph targets, cameras, lights, GPU instances, material variants and several scenes.
// glTF is Y up and this program Z up: (x, y, z) there is (x, -z, y) here.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { autoHandles, setInterp } from './anim.js';
import { addSlot, assignSlot, newAction } from './animlink.js';
import { addObject, defaultCamera, defaultLight, newId, rotationFromQuat, setFrame } from './doc.js';
import { KNOWN, glTFParts, isOutside, openGlTF, plainName } from './gltffile.js';
import { materialReader } from './gltfmaterials.js';
import { buildMesh } from './gltfmesh.js';
import { FROM_FILE, TO_FILE, boneMaker, skeletons } from './gltfskin.js';
import { v3 } from './mesh.js';
import { addStrip, addTrack } from './nla.js';
import { freeName } from './opprops.js';
import { fromBytes } from './bytes64.js';
import { keepPicture } from './picturefile.js';
import { newCollection } from './sceneops.js';

const DEG = Math.PI / 180;
const UNTURNED = { t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1] };
/** From how cameras and lights look in a file to how they do here. */
const AHEAD = new Quaternion().setFromRotationMatrix(FROM_FILE);
const vecZ = (x, y, z) => [x || 0, -z || 0, y || 0];
const turnZ = ([x, y, z, w]) => new Quaternion(x, -z, y, w);
const plainProps = (extras) => (extras && typeof extras === 'object' && !Array.isArray(extras) ? { customProps: structuredClone(extras) } : {});

const DEFAULTS = {
  import_shading: 'NORMALS', merge_vertices: false, bone_heuristic: 'BLENDER', guess_original_bind_pose: true, import_unused_materials: false, import_webp_texture: false, import_scene_as_collection: true,
  import_scene_extras: true, import_merge_material_slots: true, export_import_convert_lighting_mode: 'SPEC',
};

/** Reads a glTF or GLB into the scene. `options`: the reference's settings and `files` ([{ name, bytes }], what the file names outside itself). Returns the new objects; `.left`: what did not come along. */
export function importGLTFScene(doc, input, options = {}) {
  const set = { ...DEFAULTS, ...options };
  const left = new Set();
  const parts = glTFParts(input);
  const { json } = parts;
  for (const name of json.extensionsRequired ?? []) if (!KNOWN.has(name) && name !== 'KHR_texture_basisu') throw new Error(`This glTF cannot be read without ${name}, which is not known here.`);
  const file = openGlTF(parts, set.files ?? []);
  const { read } = file;
  for (const name of json.extensionsUsed ?? []) if (!KNOWN.has(name) && name !== 'KHR_texture_basisu' && name !== 'KHR_animation_pointer') left.add(`Extension ${name}`);

  // ── pictures and materials
  const pictureIds = new Map();
  const picture = (index) => {
    const im = json.images?.[index];
    if (!im) return null;
    if (pictureIds.has(index)) return pictureIds.get(index);
    const fileName = isOutside(im.uri) ? plainName(im.uri) : '';
    const name = im.name || fileName.split('/').pop() || `Image_${index}`;
    let id = null;
    const bytes = im.bufferView != null ? file.view(im.bufferView) : fileName ? file.fetch(im.uri) : im.uri ? fromBytes(im.uri.slice(im.uri.indexOf(',') + 1)) : null;
    if (!bytes) left.add(`Image ${name}: the file ${fileName || '(none named)'} was not given`);
    else if (im.mimeType === 'image/ktx2' || bytes[1] === 0x4b && bytes[2] === 0x54 && bytes[3] === 0x58) left.add(`Image ${name}: a KTX2 picture cannot be read`);
    else {
      try {
        id = newId('img_gltf_');
        (doc.images ??= []).push({ id, name: freeName(doc.images.map((i) => i.name), name), ...keepPicture(bytes) });
      } catch (error) { id = null; left.add(`Image ${name}: ${error.message}`); }
    }
    pictureIds.set(index, id);
    return id;
  };
  const textureOf = (index) => {
    const texture = json.textures?.[index];
    if (!texture) return null;
    const webp = texture.extensions?.EXT_texture_webp?.source;
    const id = picture((set.import_webp_texture ? webp ?? texture.source : texture.source ?? webp) ?? texture.extensions?.KHR_texture_basisu?.source);
    return id && { id, sampler: json.samplers?.[texture.sampler] };
  };
  const material = materialReader(doc, json, textureOf);
  const variantNames = (json.extensions?.KHR_materials_variants?.variants ?? []).map((v, i) => v.name ?? `Variant_${i}`);

  // ── the tree
  const nodes = json.nodes ?? [];
  const parentOf = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => { for (const c of n.children ?? []) if (nodes[c] && parentOf[c] < 0 && c !== i) parentOf[c] = i; });
  const local = nodes.map((n) => {
    if (n.matrix) { const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()]; new Matrix4().fromArray(n.matrix).decompose(p, q, s); return { t: p.toArray(), r: q.toArray(), s: s.toArray() }; }
    return { t: n.translation ?? [0, 0, 0], r: new Quaternion(...(n.rotation ?? [0, 0, 0, 1])).normalize().toArray(), s: n.scale ?? [1, 1, 1] };
  });
  const { roleOf, rigOf, rigs, skinRig, nameOf: skinName } = skeletons(json, parentOf);
  const bones = boneMaker(json, read, local, parentOf, roleOf, set);
  const sceneNodes = json.scenes?.length ? json.scenes.map((s) => s.nodes ?? []) : [nodes.map((_, i) => i).filter((i) => parentOf[i] < 0)];
  const order = [];
  const used = new Set();
  const walk = (i) => { if (!nodes[i] || used.has(i)) return; used.add(i); order.push(i); (nodes[i].children ?? []).forEach(walk); };
  sceneNodes.flat().forEach(walk);
  const meshName = (i) => json.meshes[nodes[i].mesh].name || `Mesh_${nodes[i].mesh}`;
  const lightOfNode = (i) => { const ext = nodes[i].extensions?.KHR_lights_punctual; return ext ? json.extensions?.KHR_lights_punctual?.lights?.[ext.light] ?? {} : null; };
  const nameOf = (i) => nodes[i].name || (nodes[i].mesh != null ? meshName(i) : nodes[i].camera != null ? json.cameras?.[nodes[i].camera]?.name || 'Camera' : lightOfNode(i) ? lightOfNode(i).name || 'Light' : `Node_${i}`);
  const looksAhead = (i) => roleOf[i] == null && nodes[i].mesh == null && (nodes[i].camera != null || lightOfNode(i) != null);

  // ── objects
  const created = [];
  const objectOf = new Map(); // node → the object in its place
  const meshAt = new Map(); // node → the object showing its mesh
  const armOf = new Map(); // rig → its armature
  const keep = (init, extras) => { const o = addObject(doc, { ...init, ...plainProps(extras) }); created.push(o); return o; };
  const built = new Map();
  const moved = new Set((json.animations ?? []).flatMap((a) => (a.channels ?? []).filter((c) => c.target?.path === 'weights').map((c) => c.target.node)));
  const users = new Map();
  for (const i of order) if (nodes[i].mesh != null) users.set(nodes[i].mesh, (users.get(nodes[i].mesh) ?? 0) + 1);
  const addMesh = (i, { name = nameOf(i), extras = nodes[i].extras } = {}) => {
    const node = nodes[i];
    // Nodes showing one mesh share it, unless its shape keys stand differently in them.
    const key = `${node.mesh}|${node.skin ?? ''}|${node.weights || (moved.has(i) && users.get(node.mesh) > 1) ? i : ''}`;
    if (!built.has(key)) built.set(key, buildMesh(file, node, { set, material, variantNames, bind: node.skin != null ? bones.skinning(node.skin) : null }));
    const { mesh, materials, variants } = built.get(key);
    const obj = keep({ type: 'MESH', name, data: mesh, materials: [...materials] }, extras);
    if (meshName(i) !== obj.name) obj.dataName = meshName(i);
    if (variants.some((v) => Object.keys(v).length)) obj.materialVariants = variants.map((v) => ({ ...v }));
    meshAt.set(i, obj);
    return obj;
  };
  const place = (obj, { t, r, s }, ahead = false) => {
    const q = turnZ(r);
    if (ahead) q.multiply(AHEAD);
    obj.location = vecZ(...t);
    obj.rotation = rotationFromQuat(q).map((x) => (Math.abs(x) < 1e-12 ? 0 : x));
    obj.scale = ahead ? [...s] : [s[0], s[2], s[1]];
  };
  /** Hangs an object on the one above it: an object, a bone as it rests, or nothing. */
  const hang = (obj, parent, trs, ahead = false) => {
    place(obj, trs, ahead);
    if (parent < 0) return;
    if (roleOf[parent] === 'bone') {
      const bone = bones.of(parent);
      Object.assign(obj, { parent: armOf.get(rigOf[parent]).id, parentType: 'BONE', parentBone: bone.name });
      // From the tail of the bone, where children hang, back to the joint.
      obj.parentInverse = [...new Matrix4().makeTranslation(0, -v3.dist(bone.head, bone.tail), 0).multiply(bones.toJoint(parent)).elements];
      return;
    }
    const up = objectOf.get(parent);
    if (!up) return;
    obj.parent = up.id;
    // A camera or a light is turned into the way it looks; what hangs on it is turned back.
    if (looksAhead(parent)) obj.parentInverse = [...TO_FILE.elements];
  };
  const instances = (i) => {
    const node = nodes[i];
    const at = node.extensions.EXT_mesh_gpu_instancing.attributes ?? {};
    const [T, R, S] = ['TRANSLATION', 'ROTATION', 'SCALE'].map((k) => (at[k] != null ? read(at[k]) : null));
    const holder = keep({ type: 'EMPTY', name: node.name || `Node_${i}`, data: {} }, node.extras);
    const count = Math.max((T?.length ?? 0) / 3, (R?.length ?? 0) / 4, (S?.length ?? 0) / 3);
    const some = (list, n, per, none) => (list ? [...list.subarray(n * per, n * per + per)] : none);
    for (let n = 0; n < count; n++) {
      const obj = addMesh(i, { name: meshName(i), extras: null });
      place(obj, { t: some(T, n, 3, [0, 0, 0]), r: new Quaternion(...some(R, n, 4, [0, 0, 0, 1])).normalize().toArray(), s: some(S, n, 3, [1, 1, 1]) });
      obj.parent = holder.id;
    }
    return holder;
  };
  const addRig = (key) => { const obj = keep({ type: 'ARMATURE', name: (key >= 0 && nodes[key].name) || skinName(key) || 'Armature', data: { bones: bones.build(key) } }, key < 0 ? null : nodes[key].extras); armOf.set(key, obj); return obj; };
  if (rigs.has(-1)) addRig(-1);
  for (const i of order) {
    const node = nodes[i];
    const light = lightOfNode(i);
    const free = node.mesh != null && node.skin == null;
    if (roleOf[i] === 'bone') {
      // What a joint shows itself is an object of its own, held by the bone.
      if (free) hang(addMesh(i, { extras: null }), i, UNTURNED);
    } else if (roleOf[i] === 'rig') {
      const arm = addRig(i);
      objectOf.set(i, arm);
      if (free) { const shown = addMesh(i, { name: meshName(i), extras: null }); shown.parent = arm.id; }
    } else if (node.mesh != null && node.extensions?.EXT_mesh_gpu_instancing) objectOf.set(i, instances(i));
    else if (free) objectOf.set(i, addMesh(i));
    else if (node.mesh != null) { if (node.children?.length) objectOf.set(i, keep({ type: 'EMPTY', name: nameOf(i), data: {} }, node.extras)); } else if (node.camera != null && json.cameras?.[node.camera]) objectOf.set(i, keep({ type: 'CAMERA', name: nameOf(i), data: cameraOf(json.cameras[node.camera]) }, node.extras));
    else if (light) objectOf.set(i, keep({ type: 'LIGHT', name: nameOf(i), data: lightOf(light, set.export_import_convert_lighting_mode) }, node.extras));
    else objectOf.set(i, keep({ type: 'EMPTY', name: nameOf(i), data: {} }, node.extras));
    if (objectOf.has(i)) hang(objectOf.get(i), parentOf[i], local[i], looksAhead(i));
  }
  // A skinned mesh stands where its armature does, whatever its own node says.
  for (const i of order) {
    if (nodes[i].mesh == null || nodes[i].skin == null) continue;
    const obj = addMesh(i);
    const arm = armOf.get(skinRig[nodes[i].skin]);
    obj.parent = arm.id;
    obj.modifiers.push({ type: 'ARMATURE', name: 'Armature', object: arm.id, show: true, showRender: true });
  }

  // ── collections, one for each scene when there are several
  const scenes = json.scenes ?? [];
  if (set.import_scene_as_collection && scenes.length > 1) {
    const home = new Map();
    const give = (o, id) => { if (o && !home.has(o.id)) home.set(o.id, id); };
    scenes.forEach((s, n) => {
      const { id } = newCollection(doc, s.name ?? `Scene ${n}`, doc.activeCollection);
      const go = (i) => { for (const o of [objectOf.get(i), meshAt.get(i), armOf.get(rigOf[i])]) give(o, id); (nodes[i]?.children ?? []).forEach(go); };
      (s.nodes ?? []).forEach(go);
    });
    for (const o of created) { const id = home.get(o.id) ?? home.get(o.parent); if (id) o.collection = id; }
  }
  const shown = scenes[json.scene ?? 0];
  if (set.import_scene_extras && shown?.extras && typeof shown.extras === 'object') doc.customProps = { ...(doc.customProps ?? {}), ...structuredClone(shown.extras) };
  if (variantNames.length) doc.materialVariants = [...new Set([...(doc.materialVariants ?? []), ...variantNames])];
  if (set.import_unused_materials) { (json.materials ?? []).forEach((_, i) => material(i, false)); (json.images ?? []).forEach((_, i) => picture(i)); }

  const last = (json.animations ?? []).length ? animate() : 0;
  if (last > doc.frameEnd) doc.frameEnd = Math.ceil(last - 1e-6);
  setFrame(doc, doc.frame);
  created.left = [...left];
  return created;

  /** The animations: an action each, with a slot for everything it moves. Returns the last frame keyed. */
  function animate() {
    const fps = doc.fps || 24;
    let end = 0;
    // A turn keyed as a quaternion is played as one.
    for (const i of new Set(json.animations.flatMap((a) => (a.channels ?? []).filter((c) => c.target?.path === 'rotation').map((c) => c.target.node)))) {
      const obj = objectOf.get(i);
      if (!obj) continue;
      const q = turnZ(local[i].r);
      if (looksAhead(i)) q.multiply(AHEAD);
      Object.assign(obj, { rotationMode: 'QUATERNION', quaternion: [q.w, q.x, q.y, q.z] });
    }
    /** Writes one curve for each number `turn` makes of a value; tangents go through `slope`, which is the same without its constant part. */
    const write = (into, pathOf, sampler, turn, { slope = turn, way = false } = {}) => {
      const [times, values] = [read(sampler.input), read(sampler.output)];
      const cubic = sampler.interpolation === 'CUBICSPLINE';
      const interp = sampler.interpolation === 'STEP' ? 'CONSTANT' : cubic ? 'BEZIER' : 'LINEAR';
      const n = times.length;
      const per = Math.round(values.length / n / (cubic ? 3 : 1));
      if (!n || !per) return;
      const at = (k) => Array.from(values.subarray(k * per, k * per + per));
      let before = null;
      const rows = [];
      for (let k = 0; k < n; k++) {
        const row = cubic ? [turn(at(k * 3 + 1)), slope(at(k * 3)), slope(at(k * 3 + 2))] : [turn(at(k))];
        // The same turn can be said two ways: the one nearer the last is taken.
        if (way && before && row[0].reduce((sum, x, j) => sum + x * before[j], 0) < 0) row.forEach((list) => list.forEach((x, j) => { list[j] = -x; }));
        before = row[0];
        rows.push(row);
      }
      for (let c = 0; c < rows[0][0].length; c++) {
        const keys = rows.map(([v, a, b], k) => {
          const f = times[k] * fps;
          const key = setInterp({ f, v: v[c] }, interp);
          if (cubic) {
            const [gone, next] = [((times[k] - times[k - 1]) || (times[k + 1] - times[k]) || 1) * fps, ((times[k + 1] - times[k]) || (times[k] - times[k - 1]) || 1) * fps];
            Object.assign(key, { hl: [f - gone / 3, v[c] - (a[c] / fps) * (gone / 3)], hr: [f + next / 3, v[c] + (b[c] / fps) * (next / 3)], handleType: 'FREE' });
          }
          return key;
        });
        end = Math.max(end, keys.at(-1).f);
        into[pathOf(c)] = cubic ? keys : autoHandles(keys);
      }
    };
    const strips = [];
    json.animations.forEach((animation, number) => {
      const name = animation.name || `Anim_${number}`;
      const bags = new Map();
      const bagOf = (target, label, idType) => { if (!bags.has(target)) bags.set(target, { fcurves: {}, label, idType }); return bags.get(target).fcurves; };
      for (const { sampler, target = {} } of animation.channels ?? []) {
        const { node: i, path } = target;
        const s = animation.samplers?.[sampler];
        if (path === 'pointer') { left.add(`Animation ${name}: keys on ${target.extensions?.KHR_animation_pointer?.pointer}`); continue; }
        if (!s || !nodes[i]) continue;
        if (path === 'weights') {
          const shape = meshAt.get(i);
          if (shape?.data.shapeKeys?.length) write(bagOf(shape.data, shape.dataName ?? shape.name, 'MESH'), (c) => `shapeKeys.${c}.value`, s, (v) => v);
        } else if (roleOf[i] === 'bone') {
          const arm = armOf.get(rigOf[i]);
          const p = bones.pose(i);
          const key = { translation: 'location', rotation: 'quaternion', scale: 'scale' }[path];
          write(bagOf(arm.data, arm.name, 'ARMATURE'), (c) => `bones.${p.index}.pose.${key}.${c}`, s, p[path], { slope: path === 'translation' ? p.slope : p[path], way: path === 'rotation' });
        } else if (objectOf.has(i)) {
          const obj = objectOf.get(i);
          const ahead = looksAhead(i);
          const bag = bagOf(obj, obj.name, 'OBJECT');
          if (path === 'translation') write(bag, (c) => `location.${c}`, s, (v) => vecZ(...v));
          else if (path === 'scale') write(bag, (c) => `scale.${c}`, s, (v) => (ahead ? v : [v[0], v[2], v[1]]));
          else if (path === 'rotation') write(bag, (c) => `quaternion.${c}`, s, (v) => { const q = turnZ(v); if (ahead) q.multiply(AHEAD); return [q.w, q.x, q.y, q.z]; }, { way: true });
        }
      }
      if (!bags.size) return;
      const action = newAction(doc, name);
      for (const [target, { fcurves, label, idType }] of bags) strips.push({ target, action, first: number === 0, slot: addSlot(action, label, idType, { fcurves, ...(target.bones ? { bones: target.bones.map((b) => b.name) } : {}) }) });
    });
    for (const { target, action, slot, first } of strips) {
      target.anim ??= { fcurves: {}, nla: [] };
      const all = Object.values(slot.fcurves);
      const [from, to] = [Math.min(...all.map((k) => k[0].f)), Math.max(...all.map((k) => k.at(-1).f))];
      const track = addTrack(target.anim, null, action.name);
      track.mute = true;
      const start = Math.max(1, from);
      addStrip(target.anim, { name: action.name, action: slot.fcurves, start, end: start + Math.max(to - from, 1), actionStart: from, actionEnd: Math.max(to, from + 1), scale: 1, influence: 1, blend: 'REPLACE', extrapolate: 'HOLD', mute: false, source: action.id, slot: slot.handle, linked: true }, track);
      if (first) assignSlot(doc, target, action, slot);
    }
    return end;
  }
}

// ─────────────── cameras and lights

function cameraOf(source) {
  const data = defaultCamera();
  const p = source.perspective;
  if (p) {
    // The angle given is the one up and down.
    data.fit = 'VERTICAL';
    data.lens = data.sensorHeight / 2 / Math.tan(p.yfov / 2);
    data.clipStart = p.znear ?? 0.1;
    data.clipEnd = p.zfar ?? 1e12;
  } else if (source.orthographic) {
    const o = source.orthographic;
    Object.assign(data, { kind: 'ORTHO', orthoScale: 2 * Math.max(o.xmag, o.ymag), clipStart: o.znear ?? 0.1, clipEnd: o.zfar ?? 1000 });
  }
  return data;
}

export const CANDELA = 683 / (4 * Math.PI);
/** Watts of a light of a file, which says lm/sr or lx (SPEC); the other ways leave the numbers nearer to what they are. */
export const powerOf = (kind, intensity, mode) => (kind === 'SUN' ? (mode === 'SPEC' ? intensity / 683 : intensity) : mode === 'SPEC' ? intensity / CANDELA : mode === 'COMPAT' ? intensity * 4 * Math.PI : intensity);
export const intensityOf = (kind, power, mode) => (kind === 'SUN' ? (mode === 'SPEC' ? power * 683 : power) : mode === 'SPEC' ? power * CANDELA : mode === 'COMPAT' ? power / (4 * Math.PI) : power);
function lightOf(source, mode) {
  const kind = source.type === 'directional' ? 'SUN' : source.type === 'spot' ? 'SPOT' : 'POINT';
  const data = { ...defaultLight(kind), color: source.color ?? [1, 1, 1], energy: powerOf(kind, source.intensity ?? 1, mode), radius: 0 };
  if (source.range != null) data.range = source.range;
  if (kind === 'SPOT') {
    const [outer, inner] = [source.spot?.outerConeAngle ?? Math.PI / 4, source.spot?.innerConeAngle ?? 0];
    data.spotSize = (outer * 2) / DEG;
    data.spotBlend = 1 - inner / outer;
  }
  return data;
}
