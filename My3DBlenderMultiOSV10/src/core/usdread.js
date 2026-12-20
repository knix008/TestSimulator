// A USD stage as objects, with the reference's import settings: which kinds of prim, purposes and visibility, merged transforms, scene instances and
// point instancers as collection instances, materials, lights and the dome light as the world, cameras, curves, points, volumes, skeletons and blend
// shapes, custom properties, units and the up axis. Prims become objects the way the reference makes them, so that both agree on names and places.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { insertKey } from './anim.js';
import { createBone, restBoneMatrix, rollFromAxes } from './armature.js';
import { addObject, defaultCamera, defaultLight, newId, setFrame } from './doc.js';
import { idOf } from './gn/index.js';
import { blackbody } from './nodes-shade.js';
import { addLink, createNode } from './nodes.js';
import { createMesh } from './mesh.js';
import { keepPicture } from './picturefile.js';
import { USD_IMPORT } from './sceneprops.js';
import { SHAPES, readBasisCurves, readInstancer, readMesh, readNurbsCurves, readPoints, shapeMesh, shapeSizes } from './usdgeom.js';
import { usdMaterialReader } from './usdmaterials.js';
import { attrAt, readUSDStage } from './usdstage.js';
import { fileVolume } from './volumeobj.js';

const DEG = Math.PI / 180;
const EULER = { rotateXYZ: 'ZYX', rotateXZY: 'YZX', rotateYXZ: 'ZXY', rotateYZX: 'XZY', rotateZXY: 'YXZ', rotateZYX: 'XYZ' };
const LIGHTS = new Set(['SphereLight', 'DistantLight', 'RectLight', 'DiskLight', 'CylinderLight']);
const CURVES = new Set(['BasisCurves', 'NurbsCurves']);
const SKIPPED = new Set(['Material', 'Shader', 'NodeGraph', 'GeomSubset', 'SkelAnimation', 'BlendShape', 'OpenVDBAsset', 'Field3DAsset']);
const flat = (v) => (Array.isArray(v) ? v.flat(Infinity) : v);
const DEFAULTS = Object.fromEntries(USD_IMPORT.map((p) => [p.name, p.def]));
const stem = (name) => String(name ?? '').replace(/\\/g, '/').split('/').pop().replace(/\.[^.]*$/, '') || 'USD';

/**
 * A USD file's scene into the document: returns the objects made; `.left` names what did not come along. `options`: the settings of wm.usd_import, with
 * `files` ([{ name, bytes }] or a Map) for the layers and pictures it names outside itself and `name`, what this file is called among them.
 */
export function importUSDScene(doc, input, options = {}) {
  const set = { ...DEFAULTS, ...options };
  const given = options.files instanceof Map ? options.files : new Map((options.files ?? []).map((f) => [f.name, f.bytes]));
  const stage = readUSDStage(input, { files: given, name: options.name ?? '', instances: set.support_scene_instancing });
  const left = new Set(stage.missing.map((m) => `File ${m}: not given`));
  const prims = stage.prims;
  const meta = stage.meta;
  const meters = set.apply_unit_conversion_scale ? meta.metersPerUnit ?? 0.01 : 1;
  const R = new Matrix4().makeScale(meters * set.scale, meters * set.scale, meters * set.scale);
  if ((meta.upAxis ?? 'Y') === 'Y') R.premultiply(new Matrix4().makeRotationX(Math.PI / 2));
  const perSecond = meta.timeCodesPerSecond ?? meta.framesPerSecond ?? 24;
  if (set.set_frame_range && meta.timeCodesPerSecond != null) doc.fps = Math.round(perSecond) || doc.fps;
  const fps = doc.fps || 24;
  const toFrame = (time) => Math.round(((time * fps) / perSecond) * 1000) / 1000;
  const attr = (prim, name) => prim?.attrs?.get(name) ?? null;
  const at = (prim, name, time = null) => attrAt(attr(prim, name), time);
  const timesOf = (prim, names) => [...new Set(names.flatMap((n) => (attr(prim, n)?.samples ?? []).map(([t]) => t)))].sort((a, b) => a - b);
  let lastFrame = null;
  let firstFrame = null;
  const seen = (frame) => { lastFrame = Math.max(lastFrame ?? frame, frame); firstFrame = Math.min(firstFrame ?? frame, frame); };

  // ── collections
  const root = doc.collections.find((c) => c.parent == null) ?? doc.collections[0];
  const collection = (name, parent, more = {}) => { const c = { id: newId('col'), name: freeName(doc.collections.map((x) => x.name), name), parent, hide: false, exclude: false, ...more }; doc.collections.push(c); return c; };
  const title = stem(options.name);
  const home = set.create_collection ? collection(title[0].toUpperCase() + title.slice(1), root.id) : null;
  let shelf = null; // where the prototypes of instances live, out of the view
  const shelfOf = () => (shelf ??= collection('prototypes', (home ?? root).id, { exclude: true }));

  // ── pictures, by the layer that names them
  const pictures = new Map();
  const picture = (asset, layer) => {
    const key = `${asset}`;
    if (pictures.has(key)) return pictures.get(key);
    const bytes = stage.fetch(layer, asset);
    let id = null;
    if (!bytes) left.add(`Image ${asset}: the file was not given`);
    else {
      try { id = newId('img'); (doc.images ??= []).push({ id, name: freeName(doc.images.map((i) => i.name), stem(asset) + (/\.\w+$/.exec(asset)?.[0] ?? '')), ...keepPicture(bytes) }); }
      catch (error) { id = null; left.add(`Image ${asset}: ${error.message}`); }
    }
    pictures.set(key, id);
    return id;
  };
  const materialFor = set.import_materials ? usdMaterialReader(doc, { prims, at, attr, set, picture: (asset) => picture(asset, currentLayer) }) : () => null;
  let currentLayer = null;
  const material = (path) => {
    if (!path) return null;
    const prim = prims.get(path);
    const surface = prim && [...prim.attrs.values()].find((a) => a.connect)?.layer;
    currentLayer = surface ?? null;
    for (const c of prim?.children ?? []) for (const a of c.attrs.values()) if (a.layer && a.typeName === 'asset') currentLayer = a.layer;
    return materialFor(path);
  };
  /** The material a prim is bound to, for the purpose the settings ask, else the plain binding. */
  const bound = (prim) => {
    const order = { MTL_FULL: ['material:binding:full', 'material:binding:preview', 'material:binding'], MTL_PREVIEW: ['material:binding:preview', 'material:binding'], MTL_ALL_PURPOSE: ['material:binding'] }[set.mtl_purpose] ?? ['material:binding'];
    for (const p of [prim]) for (const name of order) { const target = p?.rels.get(name)?.[0]; if (target) return target; }
    return null;
  };
  const inherited = (prim, name) => { for (let p = prim; p; p = prims.get(p.parent)) { const v = at(p, name); if (v != null && v !== 'inherited') return v; if (!p.parent) break; } return null; };

  // ── transforms
  const opsOf = (prim) => { const order = at(prim, 'xformOpOrder'); return Array.isArray(order) ? order : []; };
  const localAt = (prim, time) => {
    const m = new Matrix4();
    for (const op of opsOf(prim)) {
      const inverse = op.startsWith('!invert!');
      const name = inverse ? op.slice(8) : op;
      if (name === '!resetXformStack!') continue;
      const kind = name.split(':')[1];
      const v = flat(at(prim, name, time));
      let o = new Matrix4();
      if (v != null) {
        if (kind === 'transform') o.fromArray(v);
        else if (kind === 'translate') o.makeTranslation(v[0], v[1], v[2]);
        else if (kind === 'scale') o.makeScale(v[0], v[1], v[2]);
        else if (kind === 'orient') o.makeRotationFromQuaternion(new Quaternion(v[1], v[2], v[3], v[0]).normalize());
        else if (EULER[kind]) o.makeRotationFromEuler(new Euler(v[0] * DEG, v[1] * DEG, v[2] * DEG, EULER[kind]));
        else if (kind === 'rotateX') o.makeRotationX(v * DEG);
        else if (kind === 'rotateY') o.makeRotationY(v * DEG);
        else if (kind === 'rotateZ') o.makeRotationZ(v * DEG);
      }
      if (inverse) o = o.invert();
      m.multiply(o);
    }
    return m;
  };
  const resets = (prim) => opsOf(prim)[0] === '!resetXformStack!';
  const opTimes = (prim) => timesOf(prim, opsOf(prim).map((op) => op.replace('!invert!', '')));

  // ── what is read
  const masks = String(set.prim_path_mask ?? '').split(/[,;]/).map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const masked = (path) => masks.length > 0 && !masks.some((m) => path === m || path.startsWith(`${m}/`) || m.startsWith(`${path}/`));
  const wantedPurpose = (p) => (p === 'proxy' ? set.import_proxy : p === 'guide' ? set.import_guide : p === 'render' ? set.import_render : true);
  const isData = (p) => p.type === 'Mesh' || SHAPES.has(p.type) || CURVES.has(p.type) || p.type === 'Points' || p.type === 'PointInstancer' || p.type === 'Camera' || LIGHTS.has(p.type) || p.type === 'Volume' || p.type === 'Skeleton';
  const kept = (p) => {
    if (p.type === 'Mesh') return set.import_meshes;
    if (SHAPES.has(p.type)) return set.import_shapes;
    if (CURVES.has(p.type)) return set.import_curves;
    if (p.type === 'Points' || p.type === 'PointInstancer') return set.import_points;
    if (p.type === 'Camera') return set.import_cameras;
    if (LIGHTS.has(p.type)) return set.import_lights;
    if (p.type === 'Volume') return set.import_volumes;
    if (p.type === 'Skeleton') return set.import_skeletons;
    return true;
  };
  /** Custom properties of a prim, by the settings: those under userProperties without it, and with `ALL` every other custom one too. */
  const propsOf = (prim) => {
    if (set.attr_import_mode === 'NONE') return {};
    const out = {};
    for (const [name, a] of prim.attrs) {
      if (!a.custom || name.startsWith('userProperties:blender:') || name.startsWith('primvars:')) continue;
      const user = name.startsWith('userProperties:');
      if (!user && set.attr_import_mode !== 'ALL') continue;
      const v = attrAt(a, null);
      if (v == null || typeof v === 'object' && !Array.isArray(v)) continue;
      out[user ? name.slice(15) : name] = Array.isArray(v) ? flat(v) : v;
    }
    return out;
  };

  const created = [];
  const objectOf = new Map(); // prim path → { obj, chain, parentObj, root }
  const skeletons = new Map();
  const skinned = [];
  const shaped = [];
  const instancers = [];

  // ── data of each kind
  const cacheOf = (obj, samples) => {
    obj.cache = { ...(obj.cache ?? {}), points: Object.fromEntries(samples.map(([time, verts]) => { const f = toFrame(time); seen(f); return [f, verts]; })) };
  };
  const meshObject = (prim, name) => {
    const want = { uvs: set.read_mesh_uvs, colors: set.read_mesh_colors, attributes: set.read_mesh_attributes };
    const read = readMesh(prim, (n, t) => at(prim, n, t), { want });
    if (!read) return null;
    const { mesh } = read;
    const slots = [];
    const own = material(bound(prim));
    if (own) slots.push(own);
    const subsets = prim.children.filter((c) => c.type === 'GeomSubset' && (at(c, 'familyName') ?? 'materialBind') === 'materialBind');
    if (subsets.length && set.import_materials) {
      mesh.faceMat = mesh.faces.map(() => 0);
      for (const s of subsets) {
        const id = material(bound(s));
        if (!id) continue;
        let slot = slots.indexOf(id);
        if (slot < 0) { slots.push(id); slot = slots.length - 1; }
        for (const f of flat(at(s, 'indices')) ?? []) if (f < mesh.faceMat.length) mesh.faceMat[f] = slot;
      }
    }
    const obj = addObject(doc, { type: 'MESH', name, data: mesh, materials: slots });
    const scheme = at(prim, 'subdivisionScheme') ?? 'catmullClark';
    if (set.import_subdiv && scheme !== 'none') obj.modifiers.push({ type: 'SUBSURF', name: 'Subdivision', show: true, showRender: true, levels: 1, renderLevels: 2, quality: 3, boundarySmooth: 'PRESERVE_CORNERS', uvSmooth: 'PRESERVE_CORNERS_AND_JUNCTIONS', subdivisionType: scheme === 'bilinear' ? 'SIMPLE' : 'CATMULL_CLARK' });
    const moving = attr(prim, 'points')?.samples;
    if (moving?.length > 1) cacheOf(obj, moving.filter(([, p]) => p.length === mesh.verts.length).map(([time, pts]) => [time, pts.map((p) => [p[0], p[1], p[2]])]));
    if (set.import_skeletons) { const skel = skeletonOf(prim); if (skel) skinned.push({ obj, prim, skeleton: skel }); }
    if (set.import_blendshapes && blendShapesOf(prim, obj)) { const skel = skeletonOf(prim); if (skel) shaped.push({ obj, prim, skeleton: skel }); }
    return obj;
  };
  const shapeObject = (prim, name) => {
    const get = (n, t) => at(prim, n, t);
    const { verts, faces, smooth } = shapeMesh(prim.type, get);
    const mesh = createMesh(verts, faces);
    mesh.smooth = smooth;
    const slots = [];
    const own = material(bound(prim));
    if (own) slots.push(own);
    const obj = addObject(doc, { type: 'MESH', name, data: mesh, materials: slots });
    const times = timesOf(prim, shapeSizes(prim.type));
    if (times.length > 1) cacheOf(obj, times.map((t) => [t, shapeMesh(prim.type, get, t).verts]));
    const color = at(prim, 'primvars:displayColor');
    if (set.read_mesh_colors && Array.isArray(color) && color.length === 1) (mesh.attributes ??= {}).displayColor = { domain: 'POINT', type: 'FLOAT_COLOR', values: verts.map(() => [...flat(color[0]).slice(0, 3), 1]) };
    return obj;
  };
  const cameraOf = (prim) => {
    const camera = defaultCamera();
    const tenths = 100 * meters * set.scale;
    const h = at(prim, 'horizontalAperture') ?? 20.955;
    const v = at(prim, 'verticalAperture') ?? 15.2908;
    camera.fit = 'HORIZONTAL';
    camera.shiftX = (at(prim, 'horizontalApertureOffset') ?? 0) / h;
    camera.shiftY = (at(prim, 'verticalApertureOffset') ?? 0) / h;
    if (at(prim, 'projection') === 'orthographic') { camera.kind = 'ORTHO'; camera.orthoScale = h * meters * set.scale; }
    camera.sensor = h * tenths;
    camera.sensorHeight = v * tenths;
    camera.lens = (at(prim, 'focalLength') ?? 50) * tenths;
    const clip = flat(at(prim, 'clippingRange')) ?? [1, 1000000];
    camera.clipStart = clip[0] * meters * set.scale;
    camera.clipEnd = clip[1] * meters * set.scale;
    const stop = at(prim, 'fStop') ?? 0;
    if (stop > 0) { camera.dofEnabled = true; camera.fstop = stop; camera.dofFocus = (at(prim, 'focusDistance') ?? 0) * meters * set.scale; }
    return camera;
  };
  const animateCamera = (obj, prim) => {
    for (const [name, key, k] of [['focalLength', 'lens', 100 * meters * set.scale], ['focusDistance', 'dofFocus', meters * set.scale], ['fStop', 'fstop', 1]]) {
      const samples = attr(prim, name)?.samples;
      if (samples?.length > 1) for (const [time, value] of samples) { const f = toFrame(time); seen(f); insertKey(obj.data, key, f, value * k, 'LINEAR'); }
    }
  };
  const lightOf = (prim) => {
    const cone = at(prim, 'inputs:shaping:cone:angle');
    const kind = prim.type === 'DistantLight' ? 'SUN' : prim.type === 'RectLight' || prim.type === 'DiskLight' ? 'AREA' : prim.type === 'SphereLight' && (typeof cone === 'number' || [prim.meta?.apiSchemas ?? []].flat(3).includes('ShapingAPI')) ? 'SPOT' : 'POINT';
    const light = defaultLight(kind);
    const size = meters * set.scale;
    const intensity = (at(prim, 'inputs:intensity') ?? (prim.type === 'DistantLight' ? 50000 : 1)) * 2 ** (at(prim, 'inputs:exposure') ?? 0) * set.light_intensity_scale;
    light.energy = kind === 'SUN' ? intensity * 4 : intensity * Math.PI;
    let color = flat(at(prim, 'inputs:color'))?.slice(0, 3) ?? [1, 1, 1];
    if (at(prim, 'inputs:enableColorTemperature')) { const k = blackbody(at(prim, 'inputs:colorTemperature') ?? 6500); color = color.map((c, i) => c * k[i]); }
    light.color = color;
    if (at(prim, 'inputs:shadow:enable') === false || at(prim, 'inputs:shadow:enable') === 0) light.castShadow = false;
    const radius = at(prim, 'inputs:radius');
    if (kind === 'SUN') light.radius = (at(prim, 'inputs:angle') ?? 0.53) * DEG;
    else if (kind === 'POINT' || kind === 'SPOT') light.radius = at(prim, 'treatAsPoint') || prim.type === 'CylinderLight' ? 0 : (radius ?? 0.5) * size;
    if (kind === 'SPOT') { light.spotSize = (cone ?? 90) * 2; light.spotBlend = at(prim, 'inputs:shaping:cone:softness') ?? 0; }
    if (prim.type === 'RectLight') { light.shape = 'RECTANGLE'; light.size = (at(prim, 'inputs:width') ?? 1) * size; light.sizeY = (at(prim, 'inputs:height') ?? 1) * size; }
    if (prim.type === 'DiskLight') { light.shape = 'DISK'; light.size = (radius ?? 0.5) * 2 * size; light.sizeY = light.size; }
    return light;
  };
  const animateLight = (obj, prim) => {
    const samples = attr(prim, 'inputs:intensity')?.samples;
    const k = (obj.data.kind === 'SUN' ? 4 : Math.PI) * 2 ** (at(prim, 'inputs:exposure') ?? 0) * set.light_intensity_scale;
    if (samples?.length > 1) for (const [time, value] of samples) { const f = toFrame(time); seen(f); insertKey(obj.data, 'energy', f, value * k, 'LINEAR'); }
  };
  const volumeOf = (prim) => {
    const field = [...prim.rels.entries()].filter(([k]) => k.startsWith('field:')).map(([, t]) => prims.get(t?.[0])).find((p) => p?.type === 'OpenVDBAsset') ?? prim.children.find((c) => c.type === 'OpenVDBAsset');
    const file = field && attr(field, 'filePath');
    if (!file) return null;
    const samples = file.samples?.length ? file.samples : [[null, file.value]];
    const names = samples.map(([, v]) => v?.asset ?? v).filter(Boolean);
    if (!names.length) return null;
    const data = fileVolume(stem(names[0]) + '.vdb');
    data.path = names[0].replace(/\\/g, '/').split('/').pop();
    const packed = [];
    for (const name of names) {
      const bytes = stage.fetch(file.layer, name);
      if (bytes) packed.push({ name: name.replace(/\\/g, '/').split('/').pop(), dataUrl: `data:application/octet-stream;base64,${base64(bytes)}` });
      else left.add(`Volume ${prim.name}: the file ${name} was not given`);
    }
    if (packed.length) data.packed = packed;
    if (samples.length > 1) {
      data.isSequence = true;
      data.frameStart = toFrame(samples[0][0]);
      data.frameDuration = samples.length;
      data.frameOffset = data.frameStart - 1;
      seen(data.frameStart); seen(toFrame(samples.at(-1)[0]));
    }
    return data;
  };
  /** The world from a dome light: its colour and strength, or its picture turned as the light is. */
  const domeWorld = (prim) => {
    if (!set.create_world_material || !set.import_lights) return;
    const strength = (at(prim, 'inputs:intensity') ?? 1) * 2 ** (at(prim, 'inputs:exposure') ?? 0) * set.light_intensity_scale;
    const color = flat(at(prim, 'inputs:color'))?.slice(0, 3) ?? [1, 1, 1];
    const file = attr(prim, 'inputs:texture:file');
    const asset = file && (attrAt(file, null)?.asset ?? attrAt(file, null));
    const world = doc.world ?? (doc.world = {});
    world.color = color;
    world.strength = strength;
    if (!asset) { world.useNodes = false; return; }
    const image = picture(asset, file.layer);
    const nodes = [];
    const links = [];
    const graph = { kind: 'WORLD', nodes, links };
    const put = (type, x, values = {}) => { const n = createNode(type, x, 0, values); nodes.push(n); return n; };
    const coords = put('TEX_COORD', -1000);
    const turn = new Euler().setFromRotationMatrix(R.clone().multiply(worldOfPrim(prim)).multiply(new Matrix4().makeRotationZ(Math.PI / 2)), 'XYZ');
    const map = put('MAPPING', -800, { Rotation: [turn.x, turn.y, turn.z] });
    const tex = put('TEX_ENVIRONMENT', -560, { image });
    const tint = put('VECTOR_MATH', -320, { operation: 'MULTIPLY', B: color });
    const bg = put('BACKGROUND', -120, { Strength: strength });
    const out = put('OUTPUT_WORLD', 100);
    addLink(graph, coords.id, 'Generated', map.id, 'Vector');
    addLink(graph, map.id, 'Vector', tex.id, 'Vector');
    addLink(graph, tex.id, 'Color', tint.id, 'A');
    addLink(graph, tint.id, 'Vector', bg.id, 'Color');
    addLink(graph, bg.id, 'Background', out.id, 'Surface');
    world.useNodes = true;
    world.nodes = graph;
  };
  const worldOfPrim = (prim) => { const list = []; for (let p = prim; p && p.path !== '/'; p = prims.get(p.parent)) { list.unshift(p); if (resets(p)) break; } return list.reduce((m, p) => m.multiply(localAt(p, null)), new Matrix4()); };

  /** A point instancer: a point cloud whose points take its prototypes, each a collection, through an Instance on Points tree. */
  const instancerObject = (prim, name) => {
    const data = readInstancer(prim, (n, t) => at(prim, n, t));
    if (!data) return null;
    const obj = addObject(doc, { type: 'POINTCLOUD', name, data });
    instancers.push({ obj, prim });
    return obj;
  };
  const settleInstancer = ({ obj, prim }) => {
    const holder = collection(prim.name, shelfOf().id);
    (prim.rels.get('prototypes') ?? []).forEach((path, k) => {
      const proto = prims.get(path);
      const own = collection(`proto_${k}`, holder.id);
      if (proto) visit(proto, [], null, { collection: own.id, top: true, force: true });
    });
    const id = (bl) => idOf.get(bl);
    const node = (bl, x, y, values = {}) => ({ ...createNode(id(bl), x, y), values: { ...createNode(id(bl), x, y).values, ...values } });
    const input = { ...createNode('GROUP_INPUT', -700, 0), sockets: [{ name: 'Geometry', type: 'GEOMETRY' }] };
    const output = { ...createNode('GROUP_OUTPUT', 300, 0), sockets: [{ name: 'Geometry', type: 'GEOMETRY' }] };
    const place = node('GeometryNodeInstanceOnPoints', 0, 0, { 'Pick Instance': true });
    const info = node('GeometryNodeCollectionInfo', -300, -300, { Collection: holder.id, 'Separate Children': true, 'Reset Children': false, transform_space: 'ORIGINAL' });
    const named = [['mask', 'BOOLEAN', 'Selection'], ['proto_index', 'INT', 'Instance Index'], ['orientation', 'QUATERNION', 'Rotation'], ['scale', 'FLOAT_VECTOR', 'Scale']].map(([n, type, socket], i) => [node('GeometryNodeInputNamedAttribute', -400, 120 - 90 * i, { data_type: type, Name: n }), socket]);
    const graph = { kind: 'GEOMETRY', engine: 2, interface: { inputs: [{ name: 'Geometry', type: 'GEOMETRY' }], outputs: [{ name: 'Geometry', type: 'GEOMETRY' }] }, nodes: [input, output, place, info, ...named.map(([n]) => n)], links: [] };
    addLink(graph, input.id, 'Geometry', place.id, 'Points');
    addLink(graph, info.id, 'Instances', place.id, 'Instance');
    for (const [n, socket] of named) addLink(graph, n.id, 'Attribute', place.id, socket);
    addLink(graph, place.id, 'Instances', output.id, 'Geometry');
    obj.modifiers.push({ type: 'NODES', name: 'GeometryNodes', show: true, showRender: true, graph, inputs: {}, outputs: {} });
  };
  /** A scene instance: an empty that shows the collection made once from its prototype. */
  const prototypes = new Map();
  const waiting = [];
  /** The prototypes of scene instances, made after the rest as the reference makes them. */
  const settlePrototypes = () => {
    for (const key of prototypes.keys()) {
      const own = collection('proto', shelfOf().id);
      prototypes.set(key, own.id);
      for (const c of prims.get(key)?.children ?? []) visit(c, [], null, { collection: own.id, top: true });
    }
    for (const [obj, key] of waiting) obj.data.instanceCollection = prototypes.get(key);
  };
  const instanceObject = (prim, name) => {
    const key = prim.prototype;
    if (!prototypes.has(key)) prototypes.set(key, null);
    const obj = addObject(doc, { type: 'EMPTY', name, data: { instanceCollection: null } });
    waiting.push([obj, key]);
    return obj;
  };

  // ── the walk: which prims become objects
  const generated = (prim) => prim.meta?.customData?.Blender?.generated ?? prim.meta?.customData?.Blender?.value?.generated;
  function visit(prim, chain, parentObj, { collection: into = home?.id ?? null, top = false, force = false } = {}) {
    if (SKIPPED.has(prim.type) || prim.specifier === 'class' || masked(prim.path) || (!force && protoPaths.has(prim.path))) return;
    if (prim.specifier === 'over' && set.import_defined_only) return;
    if (!force && !wantedPurpose(at(prim, 'purpose') ?? 'default')) return;
    const visibility = attr(prim, 'visibility');
    if (set.import_visible_only && !(visibility?.samples?.length > 1) && attrAt(visibility, null) === 'invisible') return;
    if (prim.type === 'DomeLight' || prim.type === 'DomeLight_1') { domeWorld(prim); return; }
    if (prim.type === 'Skeleton' && shapeOnly(prim)) return;
    const pass = { collection: into };
    // A transform with one data prim below it that has no transform of its own is one object with it.
    // A transform that names its object (as this program and the reference write them) holds its data beside its children.
    const kids = prim.children.filter((c) => !SKIPPED.has(c.type) && !(c.type === 'Skeleton' && shapeOnly(c)));
    const xformLike = prim.type === 'Xform' || prim.type === 'SkelRoot';
    const held = kids.filter((c) => isData(c) && !opsOf(c).length && kept(c));
    let data = null;
    if (isData(prim)) data = prim;
    else if (set.merge_parent_xform && xformLike && !prim.prototype && held.length === 1 && (kids.length === 1 || at(prim, 'userProperties:blender:object_name') != null)) data = held[0];
    if (!top && !parentObj && !chain.length && generated(prim)) {
      // Blender's own scope of materials under its made-up root is no object.
      for (const c of prim.children) if (!(c.type === 'Scope' && c.children.length && c.children.every((x) => x.type === 'Material'))) visit(c, [], null, pass);
      return;
    }
    if (data && !kept(data)) { if (data === prim) return; data = null; }
    const name = at(prim, 'userProperties:blender:object_name') ?? (data && data !== prim ? data.name : prim.name);
    let obj = null;
    if (prim.prototype && set.support_scene_instancing) obj = instanceObject(prim, name);
    // A prim without a type is no object; what is below it still comes.
    else if (!data) { if (prim.type !== '') obj = addObject(doc, { type: 'EMPTY', name }); }
    else if (data.type === 'Mesh') obj = meshObject(data, name);
    else if (SHAPES.has(data.type)) obj = shapeObject(data, name);
    else if (data.type === 'BasisCurves') { const d = readBasisCurves(data, (n, t) => at(data, n, t)); if (d) obj = addObject(doc, { type: 'CURVES', name, data: d }); }
    else if (data.type === 'NurbsCurves') { const d = readNurbsCurves(data, (n, t) => at(data, n, t)); if (d) obj = addObject(doc, { type: 'CURVE', name, data: d }); }
    else if (data.type === 'Points') { const d = readPoints(data, (n, t) => at(data, n, t)); if (d) obj = addObject(doc, { type: 'POINTCLOUD', name, data: d }); }
    else if (data.type === 'PointInstancer') obj = instancerObject(data, name);
    else if (data.type === 'Camera') { obj = addObject(doc, { type: 'CAMERA', name, data: cameraOf(data) }); animateCamera(obj, data); }
    else if (LIGHTS.has(data.type)) { obj = addObject(doc, { type: 'LIGHT', name, data: lightOf(data) }); animateLight(obj, data); }
    else if (data.type === 'Volume') { const d = volumeOf(data); if (d) obj = addObject(doc, { type: 'VOLUME', name, data: d }); }
    else if (data.type === 'Skeleton') { obj = addObject(doc, { type: 'ARMATURE', name, data: { bones: bonesOf(data) } }); skeletons.set(data.path, { obj, prim: data }); }
    const links = [...chain, prim, ...(data && data !== prim ? [data] : [])];
    if (obj) {
      if (into) obj.collection = into;
      if (data?.type === 'Mesh' || SHAPES.has(data?.type ?? '')) {
        const dataName = at(data, 'userProperties:blender:data_name');
        if (dataName) obj.dataName = dataName;
      }
      Object.assign(obj.customProps, propsOf(prim));
      if (data && data !== prim && obj.data && typeof obj.data === 'object') { const own = propsOf(data); if (Object.keys(own).length) obj.data.customProps = { ...(obj.data.customProps ?? {}), ...own }; }
      else if (data === prim && obj.data && typeof obj.data === 'object') { const own = propsOf(prim); if (Object.keys(own).length) { obj.data.customProps = own; for (const k of Object.keys(own)) delete obj.customProps[k]; } }
      created.push(obj);
      objectOf.set(prim.path, { obj, chain: links, parentObj, top, scope: prim.type === 'Scope' });
      hideOverTime(obj, [prim, ...(data && data !== prim ? [data] : [])]);
    }
    if (prim.prototype && set.support_scene_instancing) return;
    const next = obj ? [] : links;
    for (const c of prim.children) if (c !== data) visit(c, next, obj ?? parentObj, pass);
  }
  /** Visibility that changes over time as keys on hiding, held from one to the next. */
  function hideOverTime(obj, list) {
    for (const p of list) {
      const samples = attr(p, 'visibility')?.samples;
      if (!(samples?.length > 1)) continue;
      for (const [time, value] of samples) { const f = toFrame(time); seen(f); for (const key of ['hideViewport', 'hideRender']) insertKey(obj, key, f, value === 'invisible' ? 1 : 0, 'CONSTANT'); }
      obj.hideViewport = samples[0][1] === 'invisible';
    }
  }

  const top = prims.get('/');
  // What a point instancer takes its copies from is made with it, not where it stands.
  const protoPaths = set.import_points ? new Set([...prims.values()].filter((p) => p.type === 'PointInstancer').flatMap((p) => p.rels.get('prototypes') ?? [])) : new Set();
  for (const c of top.children) visit(c, [], null, { collection: home?.id ?? null });
  for (const x of instancers) settleInstancer(x);
  settlePrototypes();
  if (set.import_all_materials && set.import_materials) for (const p of prims.values()) if (p.type === 'Material') material(p.path);
  bindSkins();

  // ── places, and their motion
  const place = (o, m) => {
    const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
    m.decompose(p, q, s);
    const e = new Euler().setFromQuaternion(q, 'ZYX');
    o.location = p.toArray();
    o.rotation = [e.x / DEG, e.y / DEG, e.z / DEG];
    o.rotationMode = 'XYZ';
    o.scale = s.toArray();
  };
  // A scope has no transform: it stands where its parent is, and what is below a scope at the top takes the stage's turn and scale itself.
  const scopes = new Set([...objectOf.values()].filter((x) => x.scope).map((x) => x.obj.id));
  const byId = new Map([...objectOf.values()].map((x) => [x.obj.id, x]));
  const onlyScopes = (o) => { for (let x = o; x; x = byId.get(x.id)?.parentObj) if (!scopes.has(x.id)) return false; return true; };
  for (const { obj, chain, parentObj, top: own, scope } of objectOf.values()) {
    // A transform that resets the stack stands in the world, whatever is above it.
    const from = chain.findLastIndex(resets);
    const links = from > 0 ? chain.slice(from) : chain;
    const free = from >= 0 && parentObj;
    const localOf = (time) => {
      if (scope) return new Matrix4();
      const base = parentObj && !free && !(onlyScopes(parentObj) && !own) ? new Matrix4() : own ? new Matrix4() : R.clone();
      if (free) base.copy(worldOfObject(parentObj).invert()).multiply(R);
      return links.reduce((m, p) => m.multiply(localAt(p, time)), base);
    };
    if (parentObj) obj.parent = parentObj.id;
    place(obj, localOf(null));
    if (obj.type === 'MESH' && localOf(null).determinant() < 0) obj.data.faces = obj.data.faces.map((f) => [...f].reverse());
    const times = [...new Set(links.flatMap(opTimes))].sort((a, b) => a - b);
    if (times.length < 2) { if (times.length) place(obj, localOf(times[0])); continue; }
    let previous = [null, null, null];
    for (const time of times) {
      const holder = {};
      place(holder, localOf(time));
      holder.rotation = holder.rotation.map((a, k) => (previous[k] == null ? a : a + Math.round((previous[k] - a) / 360) * 360));
      previous = holder.rotation;
      const frame = toFrame(time);
      seen(frame);
      for (const key of ['location', 'rotation', 'scale']) holder[key].forEach((v, k) => insertKey(obj, `${key}.${k}`, frame, v, 'LINEAR'));
    }
  }
  function worldOfObject(o) { const m = new Matrix4(); const list = []; for (let x = o; x; x = doc.objects.find((y) => y.id === x.parent)) list.unshift(x); for (const x of list) { const e = new Euler(x.rotation[0] * DEG, x.rotation[1] * DEG, x.rotation[2] * DEG, 'XYZ'); m.multiply(new Matrix4().compose(new Vector3(...x.location), new Quaternion().setFromEuler(e), new Vector3(...x.scale))); } return m; }
  animateSkeletons();
  animateShapes();
  for (const { obj } of skeletons.values()) for (const b of obj.data.bones) delete b.bind;
  if (set.set_frame_range) {
    const [start, end] = [meta.startTimeCode, meta.endTimeCode];
    if (start != null && end != null) { doc.frameStart = toFrame(start); doc.frameEnd = toFrame(end); }
    else if (lastFrame != null) { doc.frameStart = Math.floor(firstFrame); doc.frameEnd = Math.ceil(lastFrame); }
  } else if (lastFrame != null && lastFrame > doc.frameEnd) doc.frameEnd = Math.ceil(lastFrame);
  setFrame(doc, doc.frame);
  created.left = [...left];
  return created;

  // ── UsdSkel: a Skeleton is an armature, its joints the bones at their bind transforms; meshes bound to it get vertex groups
  // from their joint indices and weights and an Armature modifier; a SkelAnimation keys the bones.
  function shapeOnly(skel) {
    const anim = prims.get(skel.rels.get('skel:animationSource')?.[0]);
    return (flat(at(skel, 'joints'))?.length ?? 0) <= 1 && Boolean(anim?.attrs.has('blendShapes')) && !['rotations', 'translations', 'scales'].some((n) => anim.attrs.has(n));
  }
  /** Blend shapes as shape keys: each target's offsets, on its point indices (all points when it names none). */
  function blendShapesOf(prim, obj) {
    const names = flat(at(prim, 'skel:blendShapes'));
    const targets = prim.rels.get('skel:blendShapeTargets') ?? [];
    if (!names?.length || !targets.length) return false;
    const base = obj.data.verts;
    obj.data.shapeKeys = names.map((name, k) => {
      const target = prims.get(targets[k]);
      const offsets = at(target, 'offsets') ?? [];
      const indices = flat(at(target, 'pointIndices'));
      const verts = base.map((v) => [...v]);
      offsets.forEach((d, i) => { const v = verts[indices ? indices[i] : i]; if (v) for (let c = 0; c < 3; c++) v[c] += d[c]; });
      return { name, value: 0, verts };
    });
    return true;
  }
  /** The weights of blend shapes over time, from the animation of the skeleton the mesh is bound to. */
  function animateShapes() {
    for (const { obj, prim, skeleton } of shaped) {
      const skel = prims.get(skeleton);
      const anim = prims.get(skel?.rels.get('skel:animationSource')?.[0]);
      if (!anim) continue;
      const names = flat(at(anim, 'blendShapes')) ?? [];
      const weights = attr(anim, 'blendShapeWeights');
      const mine = flat(at(prim, 'skel:blendShapes')) ?? [];
      const order = mine.map((n) => names.indexOf(n));
      const still = flat(attrAt(weights, null)) ?? [];
      order.forEach((i, k) => { if (i >= 0 && still[i] != null) obj.data.shapeKeys[k].value = still[i]; });
      if (!(weights?.samples?.length > 1)) continue;
      obj.data.anim ??= { fcurves: {}, nla: [] };
      for (const [time, value] of weights.samples) {
        const frame = toFrame(time);
        seen(frame);
        const list = flat(value);
        order.forEach((i, k) => { if (i >= 0) insertKey(obj.data, `shapeKeys.${k}.value`, frame, list[i] ?? 0, 'LINEAR'); });
      }
    }
  }
  function skeletonOf(prim) {
    for (let p = prim; p; p = prims.get(p.parent)) { const rel = p.rels.get('skel:skeleton')?.[0]; if (rel) return rel; if (!p.parent) break; }
    return null;
  }
  function jointsOf(prim) {
    const joints = flat(at(prim, 'joints')) ?? [];
    const parentOf = joints.map((j) => joints.indexOf(j.slice(0, Math.max(0, j.lastIndexOf('/')))));
    return { joints, parentOf };
  }
  function matrices(value, count) {
    const list = flat(value) ?? [];
    return Array.from({ length: count }, (_, i) => (list.length >= (i + 1) * 16 ? new Matrix4().fromArray(list.slice(i * 16, i * 16 + 16)) : null));
  }
  function bonesOf(prim) {
    const { joints, parentOf } = jointsOf(prim);
    const binds = matrices(at(prim, 'bindTransforms'), joints.length);
    const rests = matrices(at(prim, 'restTransforms'), joints.length);
    // Without bind transforms, the rest transforms chained down the joints.
    const world = joints.map(() => null);
    const worldOf = (j) => world[j] ?? (world[j] = binds[j] ?? (parentOf[j] >= 0 ? worldOf(parentOf[j]).clone().multiply(rests[j] ?? new Matrix4()) : rests[j]?.clone() ?? new Matrix4()));
    const lengths = flat(at(prim, 'primvars:blender:bone_lengths'));
    return joints.map((path, j) => {
      const m = worldOf(j);
      const head = new Vector3().setFromMatrixPosition(m);
      const y = new Vector3().setFromMatrixColumn(m, 1).normalize();
      const x = new Vector3().setFromMatrixColumn(m, 0).normalize();
      // Length: Blender's own when it wrote one, else to the first child ahead, else half the parent's.
      let length = lengths?.[j];
      if (!(length > 0)) {
        const ahead = joints.map((_, k) => k).filter((k) => parentOf[k] === j).map((k) => new Vector3().setFromMatrixPosition(worldOf(k)).sub(head).dot(y)).find((d) => d > 1e-4);
        length = ahead ?? (parentOf[j] >= 0 ? Math.max(0.05, new Vector3().setFromMatrixPosition(worldOf(parentOf[j])).distanceTo(head) * 0.5) : 0.25);
      }
      const tail = head.clone().addScaledVector(y, length);
      const bone = createBone(path.slice(path.lastIndexOf('/') + 1), head.toArray(), tail.toArray(), parentOf[j] >= 0 ? parentOf[j] : null);
      bone.useRoll = true;
      bone.roll = rollFromAxes(bone.head, bone.tail, x.toArray());
      bone.bind = [...m.elements];
      return bone;
    });
  }
  function bindSkins() {
    for (const { obj, prim, skeleton } of skinned) {
      const skel = skeletons.get(skeleton);
      if (!skel) continue;
      const bones = skel.obj.data.bones;
      const own = flat(at(prim, 'skel:joints'));
      const names = (own ?? jointsOf(skel.prim).joints).map((j) => j.slice(j.lastIndexOf('/') + 1));
      const indices = flat(at(prim, 'primvars:skel:jointIndices')) ?? [];
      const weights = flat(at(prim, 'primvars:skel:jointWeights')) ?? [];
      const size = attr(prim, 'primvars:skel:jointIndices')?.elementSize ?? Math.max(1, Math.round(indices.length / Math.max(1, obj.data.verts.length)));
      const constant = attr(prim, 'primvars:skel:jointIndices')?.interpolation === 'constant';
      obj.data.vgroups = bones.map((b) => ({ name: b.name, w: {} }));
      for (let v = 0; v < obj.data.verts.length; v++) {
        for (let k = 0; k < size; k++) {
          const at2 = (constant ? 0 : v * size) + k;
          const w = weights[at2] ?? 0;
          const group = obj.data.vgroups.find((g) => g.name === names[indices[at2]]);
          if (w > 0 && group) group.w[v] = (group.w[v] ?? 0) + w;
        }
      }
      obj.modifiers.push({ type: 'ARMATURE', name: 'Armature', object: skel.obj.id, show: true, showRender: true });
    }
  }
  function animateSkeletons() {
    for (const { obj, prim } of skeletons.values()) {
      const source = prim.rels.get('skel:animationSource')?.[0];
      const anim = source ? prims.get(source) : null;
      if (!anim) continue;
      const { joints, parentOf } = jointsOf(prim);
      const bones = obj.data.bones;
      const binds = bones.map((b) => new Matrix4().fromArray(b.bind));
      const restLocal = matrices(at(prim, 'restTransforms'), joints.length);
      const rest = bones.map((b) => restBoneMatrix(b));
      const order = (flat(at(anim, 'joints')) ?? []).map((j) => joints.indexOf(j));
      const channels = ['translations', 'rotations', 'scales'].map((n) => attr(anim, n));
      const times = [...new Set(channels.flatMap((c) => (c?.samples ?? []).map(([time]) => time)))].sort((a, b) => a - b);
      const localsAt = (time) => {
        const out = joints.map((_, j) => restLocal[j]?.clone() ?? (parentOf[j] >= 0 ? binds[parentOf[j]].clone().invert().multiply(binds[j]) : binds[j].clone()));
        const [t, r, s] = channels.map((c) => attrAt(c, time));
        order.forEach((j, k) => {
          if (j < 0) return;
          const [p, q, sc] = [new Vector3(), new Quaternion(), new Vector3()];
          out[j].decompose(p, q, sc);
          if (t?.[k]) p.fromArray(flat(t[k]));
          if (r?.[k]) { const v = flat(r[k]); q.set(v[1], v[2], v[3], v[0]).normalize(); }
          if (s?.[k]) sc.fromArray(flat(s[k]));
          out[j].compose(p, q, sc);
        });
        return out;
      };
      const poseAt = (time) => {
        const locals = localsAt(time);
        const skelSpace = [];
        const of = (j) => skelSpace[j] ?? (skelSpace[j] = parentOf[j] >= 0 ? of(parentOf[j]).clone().multiply(locals[j]) : locals[j].clone());
        // Each bone posed as its joint moved from the bind pose, carried onto the bone's own rest frame.
        const posed = joints.map((_, j) => of(j).clone().multiply(binds[j].clone().invert()).multiply(rest[j]));
        return bones.map((bone, j) => {
          const local = bone.parent != null ? rest[j].clone().invert().multiply(rest[bone.parent]).multiply(posed[bone.parent].clone().invert()).multiply(posed[j]) : rest[j].clone().invert().multiply(posed[j]);
          const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
          local.decompose(p, q, s);
          const e = new Euler().setFromQuaternion(q);
          return { location: p.toArray(), rotation: [e.x / DEG, e.y / DEG, e.z / DEG], scale: s.toArray() };
        });
      };
      if (times.length < 2) {
        poseAt(times[0] ?? null).forEach((pose, j) => { bones[j].pose = pose; });
        continue;
      }
      obj.data.anim ??= { fcurves: {}, nla: [] };
      const previous = bones.map(() => null);
      for (const time of times) {
        const frame = toFrame(time);
        seen(frame);
        poseAt(time).forEach((pose, j) => {
          if (previous[j]) pose.rotation = pose.rotation.map((a, k) => a + Math.round((previous[j][k] - a) / 360) * 360);
          previous[j] = pose.rotation;
          for (const key of ['location', 'rotation', 'scale']) pose[key].forEach((v, k) => insertKey(obj.data, `bones.${j}.pose.${key}.${k}`, frame, v, 'LINEAR'));
        });
      }
    }
  }
}

function freeName(taken, name) {
  const set = new Set(taken);
  if (!set.has(name)) return name;
  for (let i = 1; ; i++) { const next = `${name}.${String(i).padStart(3, '0')}`; if (!set.has(next)) return next; }
}
function base64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
