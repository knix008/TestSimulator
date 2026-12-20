// A scene as USD with the reference's export settings: which objects and kinds, the root prim, custom properties and names, axes and units, how
// transforms are written, meshes with all their UV maps, colours, attributes, normals, creases and subdivision, triangulation, curves, points, volumes,
// the world as a dome light, collection instances (as instanceable references or as copies), skeletons and blend shapes, and UsdPreviewSurface materials
// with their pictures beside the file, inside a .usdz (made smaller when asked) or named where they are. Text, binary (.usdc) or packed (.usdz).
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { bonePoseMatrices, restBoneMatrix } from './armature.js';
import { fromBytes } from './bytes64.js';
import { impliedHandles } from './curveedit.js';
import { GEOMETRY_TYPES, defaultCamera, defaultLight, evaluatedArmature, evaluatedMesh, getMaterial, isVisible, matrixInParent, setFrame, worldMatrix } from './doc.js';
import { lampSides } from './lamps.js';
import { USD_EXPORT } from './sceneprops.js';
import { writeUSDC } from './usdcwrite.js';
import { parseUSDA } from './usdstage.js';

/** What stands for its own transform when merge_parent_xform asks, as meshes do. */
const MERGED = new Set(['CAMERA', 'LIGHT', 'CURVE', 'CURVES', 'POINTCLOUD', 'VOLUME']);

const DEG = Math.PI / 180;
const DEFAULTS = Object.fromEntries(USD_EXPORT.map((p) => [p.name, p.def]));
const UNITS = { METERS: 1, KILOMETERS: 1000, CENTIMETERS: 0.01, MILLIMETERS: 0.001, INCHES: 0.0254, FEET: 0.3048, YARDS: 0.9144 };
const AXES = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1], NEGATIVE_X: [-1, 0, 0], NEGATIVE_Y: [0, -1, 0], NEGATIVE_Z: [0, 0, -1] };
const n9 = (x) => (Math.abs(x) < 1e-12 ? 0 : +Number(x).toPrecision(9));
const tuple = (v) => `(${v.map(n9).join(', ')})`;
const quote = (s) => JSON.stringify(String(s));
const matrix = (m) => `( ${[0, 1, 2, 3].map((r) => tuple(m.elements.slice(r * 4, r * 4 + 4))).join(', ')} )`;
const list = (v, f = tuple) => `[${v.map(f).join(', ')}]`;

/** The turn from Blender's axes (Z up, -Y forward) to `forward` and `up`. */
export function axisTurn(forward, up) {
  const f = new Vector3(...AXES[forward]); const u = new Vector3(...AXES[up]);
  if (Math.abs(f.dot(u)) > 0.5) return new Matrix4();
  const r = new Vector3().crossVectors(f, u);
  // Blender's -Y goes to `forward`, Z to `up`, X to their cross.
  const to = new Matrix4().makeBasis(r, f.clone().negate(), u);
  return to.invert();
}

// ─────────────── triangles, as the triangulate settings cut them

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
/** The smallest angle of a triangle: the larger, the better shaped. */
const leastAngle = (a, b, c) => Math.min(...[[a, b, c], [b, c, a], [c, a, b]].map(([p, q, r]) => { const u = sub(q, p); const v = sub(r, p); return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (len(u) * len(v) || 1)))); }));
/** Corners of a face cut into triangles: lists of three corner numbers. */
export function cutFace(points, quad = 'SHORTEST_DIAGONAL', ngon = 'BEAUTY') {
  const n = points.length;
  if (n <= 3) return [[0, 1, 2].slice(0, n)];
  if (n === 4) {
    const [a, b, c, d] = points;
    const first = [[0, 1, 2], [0, 2, 3]]; const second = [[1, 2, 3], [1, 3, 0]];
    let use = first;
    if (quad === 'SHORTEST_DIAGONAL') use = len(sub(a, c)) <= len(sub(b, d)) ? first : second;
    else if (quad === 'LONGEST_DIAGONAL') use = len(sub(a, c)) > len(sub(b, d)) ? first : second;
    else if (quad === 'FIXED_ALTERNATE') use = second;
    else if (quad === 'BEAUTY') use = Math.min(leastAngle(a, b, c), leastAngle(a, c, d)) >= Math.min(leastAngle(b, c, d), leastAngle(b, d, a)) ? first : second;
    return use;
  }
  // Ear clipping in the face's plane; `BEAUTY` takes the best shaped ear each time.
  let normal = [0, 0, 0];
  for (let i = 0; i < n; i++) { const p = points[i]; const q = points[(i + 1) % n]; normal = [normal[0] + (p[1] - q[1]) * (p[2] + q[2]), normal[1] + (p[2] - q[2]) * (p[0] + q[0]), normal[2] + (p[0] - q[0]) * (p[1] + q[1])]; }
  const left = Array.from({ length: n }, (_, i) => i);
  const out = [];
  const convex = (i, j, k) => dot(cross(sub(points[j], points[i]), sub(points[k], points[j])), normal) > 1e-12;
  const inside = (p, a, b, c) => [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v, u), sub(p, u)), normal) >= -1e-12);
  while (left.length > 3) {
    let best = -1; let score = -Infinity;
    for (let s = 0; s < left.length; s++) {
      const [i, j, k] = [left[(s + left.length - 1) % left.length], left[s], left[(s + 1) % left.length]];
      if (!convex(i, j, k)) continue;
      if (left.some((m) => m !== i && m !== j && m !== k && inside(points[m], points[i], points[j], points[k]))) continue;
      const value = ngon === 'BEAUTY' ? leastAngle(points[i], points[j], points[k]) : -s;
      if (value > score) { score = value; best = s; }
      if (ngon !== 'BEAUTY') break;
    }
    if (best < 0) best = 0;
    out.push([left[(best + left.length - 1) % left.length], left[best], left[(best + 1) % left.length]]);
    left.splice(best, 1);
  }
  out.push(left);
  return out;
}

// ─────────────── the writer

/**
 * The scene as USD. `options`: the settings of wm.usd_export (see sceneprops.js), with `kind` 'usda' (text, the default), 'usdc' or 'usdz', `objects` (a set of ids:
 * nothing else goes along), `name` (what the file is called, for pictures beside it), `pixels(image)`/`encode(picture)` for making pictures smaller. Called bare,
 * everything goes, animation too. Returns text, bytes, or { files } when pictures go beside the file; `.left`: what did not go along.
 */
export function exportUSDScene(doc, options = {}) {
  const old = {};
  if (options.selectedOnly) old.selected_objects_only = true;
  if (options.uv === false) old.export_uvmaps = false;
  // Called the old way (no setting named), pictures stay where they are named and text comes back.
  if (!Object.keys(options).some((k) => k in DEFAULTS)) old.export_textures_mode = 'KEEP';
  const set = { ...DEFAULTS, export_animation: true, ...old, ...options };
  const kind = options.kind ?? (options.usdz ? 'usdz' : options.usdc ? 'usdc' : 'usda');
  const left = new Set();
  const render = set.evaluation_mode !== 'VIEWPORT';
  const kindAllowed = (o) => (o.type === 'MESH' || o.type === 'TEXT' || o.type === 'META' || o.type === 'SURFACE' ? set.export_meshes : o.type === 'CURVE' || o.type === 'CURVES' ? set.export_curves : o.type === 'POINTCLOUD' ? set.export_points : o.type === 'VOLUME' ? set.export_volumes : o.type === 'LIGHT' ? set.export_lights : o.type === 'CAMERA' ? set.export_cameras : o.type === 'ARMATURE' ? set.export_armatures : o.type === 'EMPTY');
  const usable = (o) => (!set.visible_objects_only || isVisible(doc, o)) && (!set.selected_objects_only || doc.selected.includes(o.id)) && (!options.objects || options.objects.has(o.id)) && (GEOMETRY_TYPES.has(o.type) || ['EMPTY', 'CAMERA', 'LIGHT', 'ARMATURE', 'VOLUME'].includes(o.type)) && kindAllowed(o);
  const objects = doc.objects.filter(usable);
  const fps = doc.fps || 24;
  const r = doc.render ?? {};
  const aspect = (r.resY ?? 1080) / (r.resX ?? 1920);
  const ascii = (s) => (set.allow_unicode ? String(s).replace(/[^\p{L}\p{N}_]/gu, '_') : String(s).replace(/\W/g, '_'));
  const prim = (s) => { const t = ascii(s) || '_'; return /^[\p{L}_]/u.test(t) ? t : `_${t}`; };
  const names = new Map();
  const taken = new Set(['_materials']);
  for (const o of objects) { let id = prim(o.name); for (let i = 1; taken.has(id); i++) id = `${prim(o.name)}_${i}`; taken.add(id); names.set(o.id, id); }
  const parented = (o) => o.parent && names.has(o.parent);
  const unit = set.convert_scene_units === 'CUSTOM' ? set.meters_per_unit : UNITS[set.convert_scene_units] ?? 1;
  const ns = set.custom_properties_namespace || 'userProperties';

  // ── the root: its path, and the turn and scale that axes and units ask for
  const rootPath = String(set.root_prim_path ?? '').trim().replace(/\/+$/, '');
  const rootParts = rootPath ? rootPath.split('/').filter(Boolean).map(prim) : [];
  const base = rootParts.length ? `/${rootParts.join('/')}` : '';
  const pathOf = (o) => (parented(o) ? `${pathOf(doc.objects.find((x) => x.id === o.parent))}/${names.get(o.id)}` : `${base}/${names.get(o.id)}`);
  const turn = set.convert_orientation ? axisTurn(set.export_global_forward_selection, set.export_global_up_selection) : new Matrix4();
  const rootOps = [];
  if (set.convert_orientation) { const e = new Euler().setFromRotationMatrix(turn, 'ZYX'); rootOps.push(['float3', 'rotateXYZ', [e.x / DEG, e.y / DEG, e.z / DEG]]); }
  if (unit !== 1) rootOps.push(['float3', 'scale', [1 / unit, 1 / unit, 1 / unit]]);

  // ── transforms, still or on every frame of the scene
  const localOf = (o) => (parented(o) ? matrixInParent(doc, o) : worldMatrix(doc, o));
  const parts = (m) => {
    const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
    m.decompose(p, q, s);
    const e = new Euler().setFromQuaternion(q, 'ZYX');
    return { t: p.toArray(), r: [e.x / DEG, e.y / DEG, e.z / DEG], q: [q.w, q.x, q.y, q.z], s: s.toArray(), m: m.clone() };
  };
  const animated = set.export_animation;
  const [start, end] = [doc.frameStart ?? 1, doc.frameEnd ?? 250];
  const keyed = (a) => Object.keys(a?.fcurves ?? {}).length > 0;
  const skinOf = (o) => (o.type === 'MESH' && set.export_armatures ? o.modifiers.find((m) => m.type === 'ARMATURE' && objects.some((a) => a.id === m.object && a.type === 'ARMATURE')) : null);
  const keyedShapes = (o) => set.export_shapekeys && o.type === 'MESH' && o.data?.shapeKeys?.length > 0 && o.modifiers.every((m) => m === skinOf(o) || m.show === false);
  const deforms = (o) => GEOMETRY_TYPES.has(o.type) && !skinOf(o) && !keyedShapes(o) && (o.modifiers.some((m) => m.type === 'ARMATURE' || keyed(m.anim)) || keyed(o.data?.anim) || Object.keys(o.cache?.points ?? {}).length > 1);
  const movers = new Set(objects.filter((o) => keyed(o.anim) || o.constraints?.length || (o.parent && !parented(o))).map((o) => o.id));
  const tracks = new Map(); const pointTracks = new Map(); const rigs = objects.filter((o) => o.type === 'ARMATURE' && o.data?.bones?.length);
  const posesOf = new Map(rigs.map((o) => [o.id, []])); const shapeTracks = new Map(objects.filter(keyedShapes).map((o) => [o.id, []]));
  const valueTracks = new Map(); // camera and light values over time
  if (animated) {
    const back = doc.frame;
    for (let f = start; f <= end; f++) {
      setFrame(doc, f);
      for (const o of objects) {
        if (movers.has(o.id)) (tracks.get(o.id) ?? tracks.set(o.id, []).get(o.id)).push([f, parts(localOf(o))]);
        if (deforms(o) && o.type === 'MESH') (pointTracks.get(o.id) ?? pointTracks.set(o.id, []).get(o.id)).push([f, meshOf(o).verts]);
        if (posesOf.has(o.id)) posesOf.get(o.id).push([f, bonePoseMatrices(evaluatedArmature(doc, o))]);
        if (shapeTracks.has(o.id) && Object.keys(o.data.anim?.fcurves ?? {}).some((p) => p.startsWith('shapeKeys.'))) shapeTracks.get(o.id).push([f, o.data.shapeKeys.map((k) => k.value ?? 0)]);
        if ((o.type === 'CAMERA' || o.type === 'LIGHT') && keyed(o.data?.anim)) (valueTracks.get(o.id) ?? valueTracks.set(o.id, []).get(o.id)).push([f, { ...o.data }]);
      }
    }
    setFrame(doc, back);
  }
  const ops = (o, pad) => {
    const track = tracks.get(o.id);
    const still = parts(localOf(o));
    const mode = set.xform_op_mode;
    const L = [];
    const op = (type, name, key) => (!track ? `${pad}${type} xformOp:${name} = ${key === 'm' ? matrix(still.m) : tuple(still[key])}` : [`${pad}${type} xformOp:${name}.timeSamples = {`, ...track.map(([f, p]) => `${pad}    ${f}: ${key === 'm' ? matrix(p.m) : tuple(p[key])},`), `${pad}}`].join('\n'));
    if (mode === 'MAT') L.push(op('matrix4d', 'transform', 'm'), `${pad}uniform token[] xformOpOrder = ["xformOp:transform"]`);
    else L.push(op('double3', 'translate', 't'), mode === 'TOS' ? op('quatf', 'orient', 'q') : op('float3', 'rotateXYZ', 'r'), op('float3', 'scale', 's'), `${pad}uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:${mode === 'TOS' ? 'orient' : 'rotateXYZ'}", "xformOp:scale"]`);
    return L;
  };
  /** Custom properties as custom attributes under the namespace. */
  const props = (thing, pad) => {
    if (!set.export_custom_properties) return [];
    const out = [];
    for (const [k, v] of Object.entries(thing?.customProps ?? {})) {
      const name = `${ns}:${prim(k)}`;
      if (typeof v === 'boolean') out.push(`${pad}custom bool ${name} = ${v ? 1 : 0}`);
      else if (typeof v === 'number') out.push(`${pad}custom ${Number.isInteger(v) ? 'int' : 'double'} ${name} = ${n9(v)}`);
      else if (typeof v === 'string') out.push(`${pad}custom string ${name} = ${quote(v)}`);
      else if (Array.isArray(v) && v.every((x) => typeof x === 'number') && v.length >= 2 && v.length <= 4) out.push(`${pad}custom double${v.length} ${name} = ${tuple(v)}`);
      else if (Array.isArray(v) && v.every((x) => typeof x === 'number')) out.push(`${pad}custom double[] ${name} = [${v.map(n9).join(', ')}]`);
    }
    return out;
  };
  const blenderName = (kindName, value, pad) => (set.export_custom_properties && set.author_blender_name ? [`${pad}custom string userProperties:blender:${kindName} = ${quote(value)}`] : []);

  // ── meshes: what a mesh is after its modifiers, with subdivision written as a scheme when it is the last
  const lastSubsurf = (o) => { const live = (o.modifiers ?? []).filter((m) => (render ? m.showRender !== false : m.show !== false)); const last = live.at(-1); return last?.type === 'SUBSURF' ? last : null; };
  function meshOf(o) {
    const skin = skinOf(o);
    const subsurf = set.export_subdivision !== 'TESSELLATE' ? lastSubsurf(o) : null;
    const mods = o.modifiers.filter((m) => m !== skin && m !== subsurf);
    const data = keyedShapes(o) ? { ...o.data, shapeKeys: [] } : o.data;
    return evaluatedMesh(doc, { ...o, modifiers: mods, data }, { render });
  }

  // ── pictures: beside the file in textures/, inside a .usdz, or named where they were
  const files = [];
  const pictureName = new Map();
  const pictureOf = (imageId) => {
    if (pictureName.has(imageId)) return pictureName.get(imageId);
    const image = (doc.images ?? []).find((im) => im.id === imageId);
    let name = null;
    if (image) {
      const match = /^data:image\/(png|jpeg);base64,(.*)$/s.exec(image.dataUrl ?? '');
      const own = image.filepath ?? image.path ?? null;
      if (kind !== 'usdz' && set.export_textures_mode !== 'NEW') name = own ?? image.name ?? null;
      else if (match) {
        const ext = match[1] === 'jpeg' ? 'jpg' : 'png';
        name = `textures/${prim(String(image.name ?? 'image').replace(/\.\w+$/, ''))}.${ext}`;
        if (!files.some((x) => x.name === name)) files.push({ name, bytes: smaller(fromBytes(match[2]), image) });
      } else left.add(`Image ${image.name}: no picture to write`);
    }
    pictureName.set(imageId, name);
    return name;
  };
  /** A picture made at most as big as the .usdz settings say, when the tools to do it were given. */
  function smaller(bytes, image) {
    if (kind !== 'usdz' || set.usdz_downscale_size === 'KEEP') return bytes;
    const most = set.usdz_downscale_size === 'CUSTOM' ? set.usdz_downscale_custom_size : Number(set.usdz_downscale_size);
    const pixels = options.pixels?.(image);
    if (!pixels || !options.encode) { left.add(`Image ${image.name}: not made smaller here`); return bytes; }
    if (Math.max(pixels.width, pixels.height) <= most) return bytes;
    const k = most / Math.max(pixels.width, pixels.height);
    const [w, h] = [Math.max(1, Math.round(pixels.width * k)), Math.max(1, Math.round(pixels.height * k))];
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // Each new pixel the mean of the old ones under it.
      const [x0, x1, y0, y1] = [Math.floor(x / k), Math.max(Math.floor(x / k) + 1, Math.floor((x + 1) / k)), Math.floor(y / k), Math.max(Math.floor(y / k) + 1, Math.floor((y + 1) / k))];
      const sum = [0, 0, 0, 0]; let count = 0;
      for (let yy = y0; yy < Math.min(y1, pixels.height); yy++) for (let xx = x0; xx < Math.min(x1, pixels.width); xx++) { for (let c = 0; c < 4; c++) sum[c] += pixels.rgba[(yy * pixels.width + xx) * 4 + c]; count++; }
      for (let c = 0; c < 4; c++) rgba[(y * w + x) * 4 + c] = sum[c] / Math.max(1, count);
    }
    return options.encode({ width: w, height: h, rgba });
  }

  // ── materials: a UsdPreviewSurface with every input the Principled BSDF has wired or set
  const materialPrims = new Map();
  const materialLines = [];
  const materialPath = (id) => {
    if (!set.export_materials) return null;
    const m = getMaterial(doc, id);
    if (!m) return null;
    if (materialPrims.has(m.id)) return materialPrims.get(m.id);
    let name = prim(m.name);
    for (let i = 1; [...materialPrims.values()].includes(`${base}/_materials/${name}`); i++) name = `${prim(m.name)}_${i}`;
    const path = `${base}/_materials/${name}`;
    materialPrims.set(m.id, path);
    const L = materialLines;
    L.push(`        def Material "${name}"`, '        {', ...(set.generate_preview_surface ? [`            token outputs:surface.connect = <${path}/Principled_BSDF.outputs:surface>`] : []), ...blenderName('data_name', m.name, '            '), '');
    if (!set.generate_preview_surface) { L.push('        }', ''); return path; }
    const graph = m.useNodes && m.nodes ? m.nodes : null;
    const bsdf = graph?.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    const value = (socket, own) => (bsdf ? bsdf.values?.[socket] ?? own : own);
    const wireTo = (socket) => graph?.links.find((l) => !l.muted && l.to === bsdf?.id && l.in === socket);
    const shaders = [];
    const textures = new Map();
    const textureFor = (node, colour) => {
      if (textures.has(node.id)) return textures.get(node.id);
      const file = node.values?.image ? pictureOf(node.values.image) : null;
      if (!file) return null;
      const tname = prim(node.label ?? node.name ?? `Image_Texture_${textures.size + 1}`);
      const ext = node.values?.extension ?? 'REPEAT';
      const wrap = { REPEAT: 'repeat', EXTEND: 'clamp', MIRROR: 'mirror', CLIP: 'black' }[ext] ?? 'repeat';
      const raw = (node.values?.colorspace ?? (colour ? 'sRGB' : 'Non-Color')) !== 'sRGB';
      shaders.push('', `            def Shader "${tname}"`, '            {', '                uniform token info:id = "UsdUVTexture"', `                asset inputs:file = @./${file}@`, `                token inputs:sourceColorSpace = "${raw ? 'raw' : 'sRGB'}"`, `                float2 inputs:st.connect = <${path}/uvmap.outputs:result>`, `                token inputs:wrapS = "${wrap}"`, `                token inputs:wrapT = "${wrap}"`, '                float3 outputs:rgb', '                float outputs:r', '                float outputs:g', '                float outputs:b', '                float outputs:a', '            }');
      textures.set(node.id, tname);
      return tname;
    };
    /** What feeds a socket: a picture's colour or one channel of it, through a normal map for normals. */
    const fed = (socket, colour) => {
      let link = wireTo(socket);
      if (!link) return null;
      let from = graph.nodes.find((n) => n.id === link.from);
      let output = 'rgb';
      if (from?.type === 'NORMAL_MAP') { link = graph.links.find((l) => !l.muted && l.to === from.id && l.in === 'Color'); from = link && graph.nodes.find((n) => n.id === link.from); }
      if (from?.type === 'SEPARATE_COLOR' || from?.type === 'SEPARATE_RGB') { output = { Red: 'r', Green: 'g', Blue: 'b', R: 'r', G: 'g', B: 'b' }[link.out] ?? 'r'; const inner = graph.links.find((l) => !l.muted && l.to === from.id); from = inner && graph.nodes.find((n) => n.id === inner.from); }
      else if (link?.out === 'Alpha') output = 'a';
      if (from?.type !== 'TEX_IMAGE') return null;
      const t = textureFor(from, colour);
      return t ? `<${path}/${t}.outputs:${output}>` : null;
    };
    const P = '                ';
    const lines = [`${P}uniform token info:id = "UsdPreviewSurface"`];
    const input = (type, name, socket, own, colour = false) => {
      const wire = bsdf ? fed(socket, colour) : null;
      if (wire) { lines.push(`${P}${type} inputs:${name}.connect = ${wire.replace('outputs:rgb', type === 'float' ? 'outputs:r' : 'outputs:rgb')}`); return; }
      const v = value(socket, own);
      if (v == null) return;
      lines.push(`${P}${type} inputs:${name} = ${Array.isArray(v) ? tuple(v.slice(0, 3)) : n9(v)}`);
    };
    input('float', 'clearcoat', 'Coat Weight', m.coat ?? 0);
    input('float', 'clearcoatRoughness', 'Coat Roughness', m.coatRoughness ?? 0.03);
    input('color3f', 'diffuseColor', 'Base Color', m.baseColor, true);
    const glow = (value('Emission', m.emission) ?? [0, 0, 0]).slice(0, 3).map((x) => x * (value('Emission Strength', m.emissionStrength ?? 1) ?? 1));
    if (wireTo('Emission') || glow.some((x) => x > 0)) { const wire = fed('Emission', true); lines.push(wire ? `${P}color3f inputs:emissiveColor.connect = ${wire}` : `${P}color3f inputs:emissiveColor = ${tuple(glow)}`); }
    input('float', 'ior', 'IOR', m.ior ?? 1.5);
    input('float', 'metallic', 'Metallic', m.metallic ?? 0);
    if (wireTo('Normal')) { const wire = fed('Normal', false); if (wire) lines.push(`${P}normal3f inputs:normal.connect = ${wire}`); }
    const alphaWire = bsdf ? fed('Alpha', false) : null;
    if (alphaWire) lines.push(`${P}float inputs:opacity.connect = ${alphaWire.replace('outputs:rgb', 'outputs:a')}`);
    else lines.push(`${P}float inputs:opacity = ${n9(value('Alpha', m.alpha ?? 1))}`);
    input('float', 'roughness', 'Roughness', m.roughness ?? 0.5);
    input('float', 'specular', 'Specular', m.specular ?? 0.5);
    lines.push(`${P}token outputs:surface`);
    L.push('            def Shader "Principled_BSDF"', '            {', ...lines, '            }', ...shaders);
    if (textures.size) L.push('', '            def Shader "uvmap"', '            {', '                uniform token info:id = "UsdPrimvarReader_float2"', '                string inputs:varname = "st"', '                float2 outputs:result', '            }');
    L.push('        }', '');
    return path;
  };

  // ── what each kind of object writes
  const meshLines = (o, mesh, inner, id, merged = false) => {
    const skin = skinOf(o);
    const shapes = keyedShapes(o);
    const L = [];
    // Triangles when asked, every corner's data following its corner.
    let faces = mesh.faces.map((f) => f.map((_, c) => c));
    let faceOf = mesh.faces.map((_, f) => f);
    if (set.triangulate_meshes) {
      const cutList = mesh.faces.map((f) => cutFace(f.map((v) => mesh.verts[v]), set.quad_method, set.ngon_method));
      faceOf = cutList.flatMap((tris, f) => tris.map(() => f));
      faces = cutList.flat();
    }
    const vertsOfFace = faces.map((corners, k) => corners.map((c) => mesh.faces[faceOf[k]][c]));
    const cornerValue = (perFace) => faces.flatMap((corners, k) => corners.map((c) => perFace[faceOf[k]]?.[c]));
    const slots = (o.materials ?? []).map(materialPath);
    const used = [...new Set(faceOf.map((f) => Math.min(mesh.faceMat?.[f] ?? 0, Math.max(0, slots.length - 1))))];
    const schemas = [...(slots.some(Boolean) ? ['"MaterialBindingAPI"'] : []), ...(skin || shapes ? ['"SkelBindingAPI"'] : [])];
    const P = `${inner}    `;
    L.push(`${inner}def Mesh "${id}" (`, `${inner}    active = true`, ...(schemas.length ? [`${inner}    prepend apiSchemas = [${schemas.join(', ')}]`] : []), `${inner})`, `${inner}{`);
    if (merged) L.push(...blenderName('object_name', o.name, P), ...props(o, P), ...ops(o, P));
    if (skin) L.push(...skinLines(o, skin, mesh, P));
    else if (shapes) L.push(...ownSkinLines(o, mesh, P));
    if (shapes) L.push(...blendShapeLines(o, mesh, P));
    L.push(`${P}uniform bool doubleSided = 1`);
    const lo = [0, 1, 2].map((k) => Math.min(...mesh.verts.map((v) => v[k]))); const hi = [0, 1, 2].map((k) => Math.max(...mesh.verts.map((v) => v[k])));
    L.push(`${P}float3[] extent = [${tuple(lo)}, ${tuple(hi)}]`);
    const subsurf = set.export_subdivision === 'BEST_MATCH' ? lastSubsurf(o) : null;
    if (subsurf) L.push(`${P}token faceVaryingLinearInterpolation = "${subsurf.uvSmooth === 'NONE' ? 'all' : subsurf.uvSmooth === 'PRESERVE_CORNERS' ? 'cornersOnly' : 'boundaries'}"`);
    L.push(`${P}int[] faceVertexCounts = [${vertsOfFace.map((f) => f.length).join(', ')}]`, `${P}int[] faceVertexIndices = [${vertsOfFace.flat().join(', ')}]`);
    if (subsurf) L.push(`${P}token interpolateBoundary = "${subsurf.boundarySmooth === 'ALL' ? 'edgeAndCorner' : 'edgeOnly'}"`);
    if (used.length <= 1 && slots[used[0] ?? 0]) L.push(`${P}rel material:binding = <${slots[used[0] ?? 0]}>`);
    // Normals where the surface is not left to subdivision.
    if (set.export_normals && !subsurf) {
      const normals = faces.flatMap((corners, k) => {
        const f = faceOf[k];
        const own = mesh.cornerNormals?.[f];
        const smooth = mesh.faceSmooth ? mesh.faceSmooth[f] : mesh.smooth;
        return corners.map((c) => (own?.[c] ?? (smooth ? vertexNormal(mesh, mesh.faces[f][c]) : faceNormal(mesh, mesh.faces[f]))));
      });
      L.push(`${P}normal3f[] normals = ${list(normals)} (`, `${P}    interpolation = "faceVarying"`, `${P})`);
    }
    const pts = pointTracks.get(o.id);
    if (pts) L.push(`${P}point3f[] points.timeSamples = {`, ...pts.map(([f, v]) => `${P}    ${f}: ${list(v)},`), `${P}}`);
    else L.push(`${P}point3f[] points = ${list(mesh.verts)}`);
    // Attributes: colours when asked, and every other one.
    for (const [name, a] of Object.entries(mesh.attributes ?? {})) {
      if (name.startsWith('.') || ['position', 'crease_vert', 'crease_edge', 'sharp_face', 'material_index'].includes(name)) continue;
      const colour = a.type === 'FLOAT_COLOR' || a.type === 'BYTE_COLOR';
      if (colour && !set.export_mesh_colors) continue;
      const type = { FLOAT: 'float', INT: 'int', BOOLEAN: 'bool', FLOAT_VECTOR: 'float3', FLOAT_COLOR: 'color4f', BYTE_COLOR: 'color4f', FLOAT2: 'float2', QUATERNION: 'quatf', INT8: 'int' }[a.type];
      if (!type) continue;
      const how = { POINT: 'vertex', FACE: 'uniform', CORNER: 'faceVarying' }[a.domain];
      if (!how) continue;
      let values = a.values;
      if (a.domain === 'FACE') values = faceOf.map((f) => a.values[f]);
      if (a.domain === 'CORNER') { const starts = []; let k = 0; for (const f of mesh.faces) { starts.push(k); k += f.length; } values = faces.flatMap((corners, t) => corners.map((c) => a.values[starts[faceOf[t]] + c])); }
      const show = (v) => (Array.isArray(v) ? tuple(type === 'color4f' ? [...v.slice(0, 3), v[3] ?? 1].map((x) => (a.type === 'BYTE_COLOR' && x > 1 ? x / 255 : x)) : v) : type === 'bool' ? (v ? 1 : 0) : n9(v ?? 0));
      L.push(`${P}${type}[] primvars:${prim(name)} = [${values.map(show).join(', ')}] (`, `${P}    interpolation = "${how}"`, `${P})`);
    }
    // UV maps: the one pictures use called st when asked.
    if (set.export_uvmaps) {
      const layers = mesh.uvLayers?.length ? mesh.uvLayers.map((l, i) => ({ name: l.name, uvs: i === (mesh.uvActive ?? 0) ? mesh.uvs : l.uvs })) : mesh.uvs ? [{ name: 'UVMap', uvs: mesh.uvs }] : [];
      const active = mesh.uvRender ?? layers[mesh.uvActive ?? 0]?.name;
      for (const l of layers) {
        if (!l.uvs?.some(Boolean)) continue;
        const name = set.rename_uvmaps && l.name === active ? 'st' : prim(l.name);
        L.push(`${P}texCoord2f[] primvars:${name} = ${list(cornerValue(l.uvs).map((v) => v ?? [0, 0]))} (`, `${P}    interpolation = "faceVarying"`, `${P})`);
      }
    }
    L.push(`${P}uniform token subdivisionScheme = "${subsurf ? (subsurf.subdivisionType === 'SIMPLE' ? 'bilinear' : 'catmullClark') : 'none'}"`);
    if (subsurf) {
      const creases = Object.entries(mesh.marks?.crease ?? {}).filter(([, c]) => c > 0);
      if (creases.length) L.push(`${P}int[] creaseIndices = [${creases.flatMap(([k]) => k.split('_').map(Number)).join(', ')}]`, `${P}int[] creaseLengths = [${creases.map(() => 2).join(', ')}]`, `${P}float[] creaseSharpnesses = [${creases.map(([, c]) => n9(c * c * 10)).join(', ')}]`);
      const corners = (mesh.attributes?.crease_vert?.values ?? []).map((c, v) => [v, c]).filter(([, c]) => c > 0);
      if (corners.length) L.push(`${P}int[] cornerIndices = [${corners.map(([v]) => v).join(', ')}]`, `${P}float[] cornerSharpnesses = [${corners.map(([, c]) => n9(c * c * 10)).join(', ')}]`);
    }
    L.push(...blenderName('data_name', o.dataName ?? o.data?.name ?? o.name, P), ...props(o.data, P));
    if (used.length > 1) for (const slot of used) {
      if (!slots[slot]) continue;
      L.push('', `${P}def GeomSubset "${prim(`slot_${slot}`)}" (`, `${P}    prepend apiSchemas = ["MaterialBindingAPI"]`, `${P})`, `${P}{`, `${P}    uniform token elementType = "face"`, `${P}    uniform token familyName = "materialBind"`, `${P}    int[] indices = [${faceOf.map((f, k) => [f, k]).filter(([f]) => Math.min(mesh.faceMat?.[f] ?? 0, slots.length - 1) === slot).map(([, k]) => k).join(', ')}]`, `${P}    rel material:binding = <${slots[slot]}>`, `${P}}`);
    }
    return L;
  };
  const cameraLines = (o, inner) => {
    const c = { ...defaultCamera(), ...o.data };
    const tenth = 1 / (100 * unit);
    const P = `${inner}    `;
    const L = [`${inner}def Camera "${prim(o.dataName ?? o.data?.name ?? 'Camera')}"`, `${inner}{`, `${P}float2 clippingRange = ${tuple([c.clipStart / unit, c.clipEnd / unit])}`];
    const sensorW = c.fit === 'VERTICAL' ? (c.sensorHeight ?? 24) / aspect : c.sensor ?? 36;
    if (c.kind === 'ORTHO') {
      // The reference reads an orthographic aperture as the width itself.
      const width = c.orthoScale / unit;
      L.push(`${P}float horizontalAperture = ${n9(width)}`, `${P}token projection = "orthographic"`, `${P}float verticalAperture = ${n9(width * aspect)}`);
    } else {
      const track = valueTracks.get(o.id);
      L.push(track ? [`${P}float focalLength.timeSamples = {`, ...track.map(([f, d]) => `${P}    ${f}: ${n9(d.lens * tenth)},`), `${P}}`].join('\n') : `${P}float focalLength = ${n9(c.lens * tenth)}`);
      L.push(`${P}float horizontalAperture = ${n9(sensorW * tenth)}`);
      if (c.shiftX) L.push(`${P}float horizontalApertureOffset = ${n9(c.shiftX * sensorW * tenth)}`);
      L.push(`${P}token projection = "perspective"`, `${P}float verticalAperture = ${n9(sensorW * aspect * tenth)}`);
      if (c.shiftY) L.push(`${P}float verticalApertureOffset = ${n9(c.shiftY * sensorW * tenth)}`);
      if (c.dofEnabled) L.push(`${P}float focusDistance = ${n9(c.dofFocus / unit)}`, `${P}float fStop = ${n9(c.fstop)}`);
    }
    L.push(...blenderName('data_name', o.dataName ?? o.data?.name ?? 'Camera', P), ...props(o.data, P), `${inner}}`);
    return L;
  };
  const lightLines = (o, inner) => {
    const l = { ...defaultLight(o.data?.kind), ...o.data };
    const type = l.kind === 'SUN' ? 'DistantLight' : l.kind === 'AREA' ? (l.shape === 'DISK' || l.shape === 'ELLIPSE' ? 'DiskLight' : 'RectLight') : 'SphereLight';
    const P = `${inner}    `;
    const per = l.kind === 'SUN' ? 4 : Math.PI;
    const track = valueTracks.get(o.id);
    const L = [`${inner}def ${type} "${prim(o.dataName ?? o.data?.name ?? 'Light')}"${l.kind === 'SPOT' ? ` (\n${inner}    prepend apiSchemas = ["ShapingAPI"]\n${inner})` : ''}`, `${inner}{`];
    L.push(`${P}color3f inputs:color = ${tuple(l.color)}`);
    L.push(track ? [`${P}float inputs:intensity.timeSamples = {`, ...track.map(([f, d]) => `${P}    ${f}: ${n9(d.energy / per)},`), `${P}}`].join('\n') : `${P}float inputs:intensity = ${n9(l.energy / per)}`);
    L.push(`${P}bool inputs:normalize = 1`);
    if (l.castShadow === false) L.push(`${P}bool inputs:shadow:enable = 0`);
    if (l.kind === 'SUN') L.push(`${P}float inputs:angle = ${n9((l.radius ?? 0.00918) * 2 / DEG)}`);
    if (type === 'DiskLight') L.push(`${P}float inputs:radius = ${n9((l.size ?? 1) / 2 / unit)}`);
    if (type === 'RectLight') { const [a, b] = lampSides(l); L.push(`${P}float inputs:width = ${n9(a / unit)}`, `${P}float inputs:height = ${n9(b / unit)}`); }
    if (l.kind === 'POINT' || l.kind === 'SPOT') { L.push(`${P}float inputs:radius = ${n9((l.radius ?? 0.1) / unit)}`); if (!l.radius) L.push(`${P}bool treatAsPoint = 1`); }
    if (l.kind === 'SPOT') L.push(`${P}float inputs:shaping:cone:angle = ${n9(l.spotSize / 2)}`, `${P}float inputs:shaping:cone:softness = ${n9(l.spotBlend)}`);
    L.push(...blenderName('data_name', o.dataName ?? o.data?.name ?? 'Light', P), ...props(o.data, P), `${inner}}`);
    return L;
  };
  /** Hair curves and curve objects as basis curves (Bézier, linear, B-spline) or NURBS curves. */
  const curveLines = (o, inner) => {
    const P = `${inner}    `;
    const id = prim(o.dataName ?? o.data?.name ?? o.name);
    if (o.type === 'CURVES') {
      const d = o.data; const a = d.attributes ?? {}; const pos = a.position?.values ?? []; const sizes = d.sizes ?? [];
      const type = a.curve_type?.values?.[0] ?? 0;
      const basis = type === 2 ? 'bezier' : type === 3 ? 'bspline' : 'catmullRom';
      const points = []; const counts = [];
      let k = 0;
      for (const n of sizes) {
        if (type === 2 && a.handle_left && a.handle_right) { for (let i = 0; i < n; i++) { if (i) points.push(a.handle_left.values[k + i]); points.push(pos[k + i]); if (i < n - 1) points.push(a.handle_right.values[k + i]); } counts.push(3 * (n - 1) + 1); }
        else { points.push(...pos.slice(k, k + n)); counts.push(n); }
        k += n;
      }
      const radius = a.radius?.values;
      const L = [`${inner}def BasisCurves "${id}"`, `${inner}{`];
      if (type !== 1) L.push(`${P}uniform token basis = "${basis}"`);
      L.push(`${P}int[] curveVertexCounts = [${counts.join(', ')}]`, `${P}point3f[] points = ${list(points)}`, `${P}uniform token type = "${type === 1 ? 'linear' : 'cubic'}"`);
      if (radius) L.push(`${P}float[] widths = [${radius.map((x) => n9(2 * x)).join(', ')}] (`, `${P}    interpolation = "${type === 2 ? 'varying' : 'vertex'}"`, `${P})`);
      L.push(`${P}uniform token wrap = "${a.cyclic?.values?.some(Boolean) ? 'periodic' : 'nonperiodic'}"`, ...blenderName('data_name', o.dataName ?? o.name, P), `${inner}}`);
      return L;
    }
    const splines = o.data?.splines ?? [];
    const nurbs = splines.filter((s) => s.kind === 'NURBS');
    const L = [];
    const width = 2 * ((o.data?.bevelDepth ?? 0) || 0.005);
    const groups = [['bezier', splines.filter((s) => s.kind === 'BEZIER').map((s) => (s.handles?.length === s.points.length ? s : { ...s, handles: impliedHandles(s) }))], ['linear', splines.filter((s) => s.kind !== 'NURBS' && s.kind !== 'BEZIER')]];
    for (const [basis, group] of groups) {
      if (!group.length) continue;
      const points = []; const counts = []; const widths = [];
      for (const s of group) {
        const n = s.points.length;
        if (basis === 'bezier') { for (let i = 0; i < n; i++) { if (i) points.push(s.handles[i][0]); points.push(s.points[i]); widths.push(width * (s.radius?.[i] ?? 1)); if (i < n - 1 || s.cyclic) points.push(s.handles[i][1]); } if (s.cyclic) points.push(s.handles[0][0]); counts.push(s.cyclic ? 3 * n : 3 * (n - 1) + 1); }
        else { points.push(...s.points.map((p) => p.slice(0, 3))); counts.push(n); widths.push(...s.points.map((_, i) => width * (s.radius?.[i] ?? 1))); }
      }
      const cyclic = group.some((s) => s.cyclic);
      L.push(`${inner}def BasisCurves "${L.length ? `${id}_lines` : id}"`, `${inner}{`);
      if (basis === 'bezier') L.push(`${P}uniform token basis = "bezier"`);
      L.push(`${P}int[] curveVertexCounts = [${counts.join(', ')}]`, `${P}point3f[] points = ${list(points.map((p) => p.slice(0, 3)))}`, `${P}uniform token type = "${basis === 'bezier' ? 'cubic' : 'linear'}"`, `${P}float[] widths = [${widths.map(n9).join(', ')}] (`, `${P}    interpolation = "${basis === 'bezier' ? 'varying' : 'vertex'}"`, `${P})`, `${P}uniform token wrap = "${cyclic ? 'periodic' : 'nonperiodic'}"`, ...blenderName('data_name', o.dataName ?? o.data?.name ?? o.name, P), `${inner}}`);
    }
    if (nurbs.length) {
      const knots = nurbs.flatMap((s) => { const n = s.points.length; const k = Math.min(s.order ?? 4, n); const count = n + k; return Array.from({ length: count }, (_, i) => (s.endpoint ? Math.min(Math.max(i - k + 1, 0), n - k + 1) : i)); });
      L.push(`${inner}def NurbsCurves "${groups.some(([, g]) => g.length) ? `${id}_nurbs` : id}"`, `${inner}{`, `${P}int[] curveVertexCounts = [${nurbs.map((s) => s.points.length).join(', ')}]`, `${P}double[] knots = [${knots.join(', ')}]`, `${P}int[] order = [${nurbs.map((s) => Math.min(s.order ?? 4, s.points.length)).join(', ')}]`, `${P}point3f[] points = ${list(nurbs.flatMap((s) => s.points.map((p) => p.slice(0, 3))))}`, `${P}double[] pointWeights = [${nurbs.flatMap((s) => s.points.map((p) => n9(p[3] ?? 1))).join(', ')}]`, `${P}float[] widths = [${nurbs.flatMap((s) => s.points.map((_, i) => n9(width * (s.radius?.[i] ?? 1)))).join(', ')}] (`, `${P}    interpolation = "vertex"`, `${P})`, `${inner}}`);
    }
    return L;
  };
  const pointLines = (o, inner) => {
    const P = `${inner}    `;
    const a = o.data?.attributes ?? {};
    const pos = a.position?.values ?? [];
    const L = [`${inner}def Points "${prim(o.dataName ?? o.data?.name ?? o.name)}"`, `${inner}{`, `${P}point3f[] points = ${list(pos)}`];
    if (a.radius) L.push(`${P}float[] widths = [${a.radius.values.map((x) => n9(2 * x)).join(', ')}] (`, `${P}    interpolation = "vertex"`, `${P})`);
    for (const [name, at] of Object.entries(a)) {
      if (['position', 'radius'].includes(name) || name.startsWith('.')) continue;
      if (name === 'velocity') { L.push(`${P}vector3f[] velocities = ${list(at.values)}`); continue; }
      const type = { FLOAT: 'float', INT: 'int', BOOLEAN: 'bool', FLOAT_VECTOR: 'float3', FLOAT_COLOR: 'color4f', BYTE_COLOR: 'color4f', QUATERNION: 'quatf' }[at.type];
      if (type) L.push(`${P}${type}[] primvars:${prim(name)} = [${at.values.map((v) => (Array.isArray(v) ? tuple(v) : type === 'bool' ? (v ? 1 : 0) : n9(v))).join(', ')}] (`, `${P}    interpolation = "vertex"`, `${P})`);
    }
    L.push(...blenderName('data_name', o.dataName ?? o.name, P), `${inner}}`);
    return L;
  };
  const volumeLines = (o, inner) => {
    const P = `${inner}    `;
    const d = o.data ?? {};
    const packed = d.packed ?? [];
    const id = prim(o.dataName ?? o.name);
    const name = (n) => `volumes/${n}`;
    for (const p of packed) if (!files.some((x) => x.name === name(p.name))) files.push({ name: name(p.name), bytes: fromBytes(String(p.dataUrl).split(',')[1] ?? '') });
    if (!packed.length && d.path) left.add(`Volume ${o.name}: its file ${d.path} is not in the document`);
    const file = packed.length ? `./${name(packed[0].name)}` : d.path;
    if (!file) return [];
    return [`${inner}def Volume "${id}"`, `${inner}{`, `${P}rel field:density = <${pathOf(o)}/${id}/density>`, '', `${P}def OpenVDBAsset "density"`, `${P}{`, `${P}    token fieldName = "density"`, packed.length > 1 ? [`${P}    asset filePath.timeSamples = {`, ...packed.map((p, i) => `${P}        ${(d.frameStart ?? 1) + i}: @./${name(p.name)}@,`), `${P}    }`].join('\n') : `${P}    asset filePath = @${file}@`, `${P}}`, `${inner}}`];
  };

  // ── objects, their children, and what collection instances show
  const instancing = new Map(); // collection id → prototype path
  const write = (o, depth) => {
    const pad = ' '.repeat(depth * 4);
    const inner = `${pad}    `;
    const id = names.get(o.id);
    const ownSkeleton = keyedShapes(o) && !skinOf(o);
    const kids = objects.filter((x) => x.parent === o.id);
    let mesh = null;
    if (GEOMETRY_TYPES.has(o.type) && !['CURVES', 'POINTCLOUD'].includes(o.type) && !(o.type === 'CURVE' && set.export_curves && o.data?.splines?.length && !(o.data.bevelDepth > 0) && !(o.data.extrude > 0))) mesh = meshOf(o);
    // A mesh alone may stand in for its transform when asked.
    if (set.merge_parent_xform && mesh?.verts.length && !kids.length && !ownSkeleton) return [...meshLines(o, mesh, pad, id, true), `${pad}}`].join('\n');
    if (set.merge_parent_xform && !mesh && !kids.length && MERGED.has(o.type)) {
      const lines = (o.type === 'CAMERA' ? cameraLines : o.type === 'LIGHT' ? lightLines : o.type === 'POINTCLOUD' ? pointLines : o.type === 'VOLUME' ? volumeLines : curveLines)(o, pad);
      const open = lines.indexOf(`${pad}{`);
      if (open > 0 && lines.filter((x) => x.startsWith(`${pad}def `)).length === 1) {
        lines[0] = lines[0].replace(/"[^"]*"/, `"${id}"`);
        lines.splice(open + 1, 0, ...blenderName('object_name', o.name, inner), ...props(o, inner), ...ops(o, inner));
        return lines.join('\n');
      }
    }
    const L = [`${pad}def ${ownSkeleton ? 'SkelRoot' : 'Xform'} "${id}"${o.type === 'EMPTY' && o.data?.instanceCollection && set.use_instancing ? ` (\n${inner}instanceable = true\n${inner}prepend references = <${prototypeOf(o.data.instanceCollection)}>\n${pad})` : ''}`, `${pad}{`, ...blenderName('object_name', o.name, inner), ...props(o, inner), ...ops(o, inner)];
    if (mesh?.verts.length && mesh.faces.length) L.push('', ...meshLines(o, mesh, inner, prim(o.dataName ?? o.data?.name ?? o.name)), `${inner}}`);
    else if (o.type === 'CURVE' || o.type === 'CURVES') L.push('', ...curveLines(o, inner));
    else if (o.type === 'POINTCLOUD') L.push('', ...pointLines(o, inner));
    else if (o.type === 'VOLUME') L.push('', ...volumeLines(o, inner));
    else if (o.type === 'ARMATURE' && o.data?.bones?.length) L.push('', ...skeletonLines(o, inner));
    else if (o.type === 'CAMERA') L.push('', ...cameraLines(o, inner));
    else if (o.type === 'LIGHT') L.push('', ...lightLines(o, inner));
    else if (o.type === 'EMPTY' && o.data?.instanceCollection && !set.use_instancing) L.push(...copiesOf(o.data.instanceCollection, depth + 1));
    if (ownSkeleton) L.push('', ...shapeSkeletonLines(o, inner));
    for (const c of kids) L.push('', write(c, depth + 1));
    L.push(`${pad}}`);
    return L.join('\n');
  };
  /** A collection's objects written again where an instance of it stands (without instancing): each as it stands in the collection. */
  const copiesOf = (collectionId, depth, seen = new Set()) => {
    if (seen.has(collectionId)) return [];
    const inside = (x) => x.collection === collectionId || x.links?.includes?.(collectionId);
    const inCollection = doc.objects.filter((x) => inside(x) && !(x.parent && inside(doc.objects.find((y) => y.id === x.parent) ?? {})));
    const out = [];
    for (const x of inCollection) {
      const saved = names.get(x.id);
      names.set(x.id, prim(x.name));
      const wasThere = objects.includes(x);
      if (!wasThere) objects.push(x);
      out.push('', write(x, depth));
      if (!wasThere) objects.splice(objects.indexOf(x), 1);
      if (saved) names.set(x.id, saved); else names.delete(x.id);
    }
    return out;
  };
  const prototypeOf = (collectionId) => {
    if (!instancing.has(collectionId)) instancing.set(collectionId, `${base}/_prototypes/${prim(doc.collections.find((c) => c.id === collectionId)?.name ?? 'proto')}`);
    return instancing.get(collectionId);
  };

  // ── the world as a dome light
  const domeLines = (pad) => {
    if (!set.export_lights || !set.convert_world_material || !doc.world) return [];
    const w = doc.world;
    const graph = w.useNodes ? w.nodes : null;
    const bg = graph?.nodes.find((n) => n.type === 'BACKGROUND');
    const color = (bg?.values?.Color ?? w.color ?? [0.05, 0.05, 0.05]).slice(0, 3);
    const strength = bg?.values?.Strength ?? w.strength ?? 1;
    const link = bg && graph.links.find((l) => l.to === bg.id && l.in === 'Color');
    const env = link && graph.nodes.find((n) => n.id === link.from && n.type === 'TEX_ENVIRONMENT');
    const file = env?.values?.image ? pictureOf(env.values.image) : null;
    const L = [`${pad}def DomeLight "env_light"`, `${pad}{`, `${pad}    float inputs:intensity = ${n9(strength)}`];
    if (file) L.push(`${pad}    asset inputs:texture:file = @./${file}@`);
    else L.push(`${pad}    color3f inputs:color = ${tuple(color)}`);
    L.push(`${pad}    float3 xformOp:rotateXYZ = (90, 0, 90)`, `${pad}    uniform token[] xformOpOrder = ["xformOp:rotateXYZ"]`, `${pad}}`);
    return L;
  };

  // ── skeletons and blend shapes
  const jointPaths = (bones) => { const out = []; const of = (i) => out[i] ?? (out[i] = bones[i].parent != null ? `${of(bones[i].parent)}/${prim(bones[i].name)}` : prim(bones[i].name)); bones.forEach((_, i) => of(i)); return out; };
  const meshPathOf = (o) => (set.merge_parent_xform && !objects.some((x) => x.parent === o.id) && !(keyedShapes(o) && !skinOf(o)) ? pathOf(o) : `${pathOf(o)}/${prim(o.dataName ?? o.data?.name ?? o.name)}`);
  const keyNames = (o) => o.data.shapeKeys.map((k, i) => prim(k.name || `Key_${i + 1}`));
  /** Blend shapes: their names, the targets, and each target's offsets from the basis on every point. */
  function blendShapeLines(o, mesh, pad) {
    const names = keyNames(o);
    const at = meshPathOf(o);
    const L = [`${pad}uniform token[] skel:blendShapes = [${names.map(quote).join(', ')}]`, `${pad}rel skel:blendShapeTargets = [${names.map((n) => `<${at}/${n}>`).join(', ')}]`];
    o.data.shapeKeys.forEach((key, k) => {
      const offsets = mesh.verts.map((v, i) => [0, 1, 2].map((c) => (key.verts[i]?.[c] ?? v[c]) - v[c]));
      L.push('', `${pad}def BlendShape "${names[k]}"`, `${pad}{`, `${pad}    uniform vector3f[] offsets = [${offsets.map(tuple).join(', ')}]`, `${pad}    uniform int[] pointIndices = [${mesh.verts.map((_, i) => i).join(', ')}]`, `${pad}}`);
    });
    return L;
  }
  /** A mesh with blend shapes and no armature: bound wholly to its own one-joint skeleton, which carries the weights. */
  function ownSkinLines(o, mesh, pad) {
    return [
      `${pad}matrix4d primvars:skel:geomBindTransform = ${matrix(new Matrix4())}`,
      `${pad}int[] primvars:skel:jointIndices = [${mesh.verts.map(() => 0).join(', ')}] (`, `${pad}    elementSize = 1`, `${pad}    interpolation = "vertex"`, `${pad})`,
      `${pad}float[] primvars:skel:jointWeights = [${mesh.verts.map(() => 1).join(', ')}] (`, `${pad}    elementSize = 1`, `${pad}    interpolation = "vertex"`, `${pad})`,
      `${pad}rel skel:skeleton = <${pathOf(o)}/Skel>`,
    ];
  }
  /** The weights of a mesh's blend shapes, still and on every frame they are keyed. */
  function weightLines(list, pad) {
    const names = list.flatMap(keyNames);
    const still = list.flatMap((o) => o.data.shapeKeys.map((k) => k.value ?? 0));
    const L = [`${pad}uniform token[] blendShapes = [${names.map(quote).join(', ')}]`, `${pad}float[] blendShapeWeights = [${still.map(n9).join(', ')}]`];
    const frameList = [...new Set(list.flatMap((o) => (shapeTracks.get(o.id) ?? []).map(([f]) => f)))].sort((a, b) => a - b);
    if (frameList.length) {
      const valueAt = (o, f, k) => (shapeTracks.get(o.id)?.find(([g]) => g === f)?.[1][k] ?? o.data.shapeKeys[k].value ?? 0);
      L.push(`${pad}float[] blendShapeWeights.timeSamples = {`, ...frameList.map((f) => `${pad}    ${f}: [${list.flatMap((o) => o.data.shapeKeys.map((_, k) => n9(valueAt(o, f, k)))).join(', ')}],`), `${pad}}`);
    }
    return L;
  }
  function shapeSkeletonLines(o, pad) {
    const I = matrix(new Matrix4());
    return [`${pad}def Skeleton "Skel" (`, `${pad}    prepend apiSchemas = ["SkelBindingAPI"]`, `${pad})`, `${pad}{`, `${pad}    uniform matrix4d[] bindTransforms = [${I}]`, `${pad}    uniform token[] joints = ["joint1"]`, `${pad}    uniform matrix4d[] restTransforms = [${I}]`, `${pad}    rel skel:animationSource = <${pathOf(o)}/Skel/Anim>`, '', `${pad}    def SkelAnimation "Anim"`, `${pad}    {`, ...weightLines([o], `${pad}        `), `${pad}    }`, `${pad}}`];
  }
  /** A skeleton: joints by path, bind transforms (the bones' rest matrices in the armature), rest transforms from each parent, Blender's bone lengths, and the animation as joint-local transforms on every frame. */
  function skeletonLines(o, pad) {
    const bones = o.data.bones;
    const paths = jointPaths(bones);
    const rest = bones.map((b) => restBoneMatrix(b));
    const local = (list, i) => (bones[i].parent != null ? list[bones[i].parent].clone().invert().multiply(list[i]) : list[i].clone());
    const L = [`${pad}def Skeleton "Skel" (`, `${pad}    prepend apiSchemas = ["SkelBindingAPI"]`, `${pad})`, `${pad}{`];
    L.push(`${pad}    uniform matrix4d[] bindTransforms = [${rest.map(matrix).join(', ')}]`);
    L.push(`${pad}    uniform token[] joints = [${paths.map(quote).join(', ')}]`);
    L.push(`${pad}    float[] primvars:blender:bone_lengths = [${bones.map((b) => n9(Math.hypot(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]))).join(', ')}] (`, `${pad}        interpolation = "uniform"`, `${pad}    )`);
    L.push(`${pad}    uniform matrix4d[] restTransforms = [${rest.map((_, i) => matrix(local(rest, i))).join(', ')}]`);
    const poses = posesOf.get(o.id) ?? [];
    const now = bonePoseMatrices(evaluatedArmature(doc, o));
    const parts = (list) => list.map((_, i) => { const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()]; local(list, i).decompose(p, q, s); return { t: p.toArray(), r: [q.w, q.x, q.y, q.z], s: s.toArray() }; });
    L.push(`${pad}    rel skel:animationSource = <${pathOf(o)}/Skel/Anim>`, '', `${pad}    def SkelAnimation "Anim"`, `${pad}    {`, `${pad}        uniform token[] joints = [${paths.map(quote).join(', ')}]`);
    const still = parts(now);
    for (const [type, name, key] of [['float3', 'translations', 't'], ['quatf', 'rotations', 'r'], ['half3', 'scales', 's']]) {
      L.push(`${pad}        ${type}[] ${name} = [${still.map((x) => tuple(x[key])).join(', ')}]`);
      if (poses.length) L.push(`${pad}        ${type}[] ${name}.timeSamples = {`, ...poses.map(([f, list]) => `${pad}            ${f}: [${parts(list).map((x) => tuple(x[key])).join(', ')}],`), `${pad}        }`);
    }
    const keyed = objects.filter((m) => keyedShapes(m) && skinOf(m)?.object === o.id);
    if (keyed.length) L.push(...weightLines(keyed, `${pad}        `));
    L.push(`${pad}    }`, `${pad}}`);
    return L;
  }
  /** A mesh's binding: the skeleton, where the mesh stood in it when bound, and per vertex its joints and weights (four at most). */
  function skinLines(o, skin, mesh, pad) {
    const arm = doc.objects.find((a) => a.id === skin.object);
    const paths = jointPaths(arm.data.bones);
    const names = arm.data.bones.map((b) => b.name);
    const per = mesh.verts.map((_, v) => {
      const here = (mesh.vgroups ?? []).map((g) => [names.indexOf(g.name), g.w[v] ?? 0]).filter(([j, w]) => j >= 0 && w > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = here.reduce((s, x) => s + x[1], 0);
      return sum > 0 ? here.map(([j, w]) => [j, w / sum]) : [[0, 0]];
    });
    const size = Math.max(1, ...per.map((x) => x.length));
    const padded = per.map((x) => [...x, ...Array.from({ length: size - x.length }, () => [0, 0])]);
    const bind = new Matrix4().copy(worldMatrix(doc, arm)).invert().multiply(worldMatrix(doc, o));
    return [
      `${pad}matrix4d primvars:skel:geomBindTransform = ${matrix(bind)}`,
      `${pad}int[] primvars:skel:jointIndices = [${padded.flatMap((x) => x.map((p) => p[0])).join(', ')}] (`, `${pad}    elementSize = ${size}`, `${pad}    interpolation = "vertex"`, `${pad})`,
      `${pad}float[] primvars:skel:jointWeights = [${padded.flatMap((x) => x.map((p) => n9(p[1]))).join(', ')}] (`, `${pad}    elementSize = ${size}`, `${pad}    interpolation = "vertex"`, `${pad})`,
      `${pad}uniform token[] skel:joints = [${paths.map(quote).join(', ')}]`,
      `${pad}rel skel:skeleton = <${pathOf(arm)}/Skel>`,
    ];
  }

  const top = objects.filter((x) => !parented(x));
  const skinnedAny = objects.some((o) => skinOf(o) || keyedShapes(o));
  const head = ['#usda 1.0', '('];
  if (rootParts.length) head.push(`    defaultPrim = "${rootParts[0]}"`);
  else if (top.length) head.push(`    defaultPrim = "${names.get(top[0].id)}"`);
  if (animated) head.push(`    endTimeCode = ${end}`);
  head.push(`    metersPerUnit = ${n9(unit)}`);
  if (animated) head.push(`    startTimeCode = ${start}`, `    timeCodesPerSecond = ${fps}`);
  head.push(`    upAxis = "${set.convert_orientation && set.export_global_up_selection.endsWith('Y') ? 'Y' : 'Z'}"`, ')', '');
  const body = [];
  const depth = rootParts.length;
  for (const o of top) body.push(write(o, depth), '');
  body.push(...domeLines(' '.repeat(depth * 4)));
  if (materialLines.length) body.push(`${' '.repeat(depth * 4)}def Scope "_materials"`, `${' '.repeat(depth * 4)}{`, ...materialLines.map((l) => (l ? ' '.repeat(Math.max(0, depth - 1) * 4) + l : l)), `${' '.repeat(depth * 4)}}`);
  // Prototypes of instances: classes that the instances reference.
  for (const [collectionId, path] of instancing) {
    const pad = ' '.repeat(depth * 4);
    body.push('', `${pad}class Xform "${path.split('/').pop()}"`, `${pad}{`, ...copiesOf(collectionId, depth + 1), `${pad}}`);
  }
  let out = [...head];
  if (rootParts.length) {
    rootParts.forEach((p, i) => {
      const pad = ' '.repeat(i * 4);
      const last = i === rootParts.length - 1;
      out.push(`${pad}def ${last && skinnedAny ? 'SkelRoot' : 'Xform'} "${p}" (\n${pad}    customData = {\n${pad}        dictionary Blender = {\n${pad}            bool generated = 1\n${pad}        }\n${pad}    }\n${pad})`, `${pad}{`);
      if (i === 0) for (const [type, name, v] of rootOps) out.push(`${pad}    ${type} xformOp:${name} = ${tuple(v)}`);
      if (i === 0 && rootOps.length) out.push(`${pad}    uniform token[] xformOpOrder = [${rootOps.map(([, name]) => `"xformOp:${name}"`).join(', ')}]`, '');
    });
    out.push(...body);
    for (let i = rootParts.length - 1; i >= 0; i--) out.push(`${' '.repeat(i * 4)}}`);
  } else {
    if (rootOps.length) left.add('Axes and units: there is no root prim to turn and scale');
    out.push(...body);
  }
  out.push('');
  const text = out.join('\n');
  const done = (value) => { if (left.size) { const v = typeof value === 'string' ? new String(value) : value; v.left = [...left]; return typeof value === 'string' ? value : v; } return value; };
  if (kind === 'usdz') return done(storeZip([{ name: `${prim(options.name ?? 'scene')}.usdc`, bytes: writeUSDC(parseUSDA(text)) }, ...files]));
  const main = kind === 'usdc' ? writeUSDC(parseUSDA(text)) : text;
  if (!files.length || set.export_textures_mode !== 'NEW' && !files.some((f) => f.name.startsWith('volumes/'))) return done(main);
  const stem = options.name ?? 'scene';
  const result = { files: [{ name: `${stem}.${kind}`, bytes: typeof main === 'string' ? new TextEncoder().encode(main) : main }, ...files] };
  return done(result);
}

function faceNormal(mesh, f) {
  let n = [0, 0, 0];
  for (let i = 0; i < f.length; i++) { const p = mesh.verts[f[i]]; const q = mesh.verts[f[(i + 1) % f.length]]; n = [n[0] + (p[1] - q[1]) * (p[2] + q[2]), n[1] + (p[2] - q[2]) * (p[0] + q[0]), n[2] + (p[0] - q[0]) * (p[1] + q[1])]; }
  const l = len(n) || 1;
  return n.map((x) => x / l);
}
function vertexNormal(mesh, v) {
  const cache = mesh.__normals ?? (Object.defineProperty(mesh, '__normals', { value: new Map(), enumerable: false }), mesh.__normals);
  if (cache.has(v)) return cache.get(v);
  if (!cache.size) {
    const sums = mesh.verts.map(() => [0, 0, 0]);
    for (const f of mesh.faces) { const n = faceNormal(mesh, f); for (const i of f) { sums[i][0] += n[0]; sums[i][1] += n[1]; sums[i][2] += n[2]; } }
    sums.forEach((s, i) => { const l = len(s) || 1; cache.set(i, s.map((x) => x / l)); });
  }
  return cache.get(v) ?? [0, 0, 1];
}

/** A .usdz: an uncompressed zip, every file starting on a 64 byte boundary, the USD file first. */
export function storeZip(files) {
  const encoder = new TextEncoder();
  const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
  const parts = []; const central = []; let offset = 0;
  for (const { name, bytes } of files) {
    const nameBytes = encoder.encode(name);
    const padding = (64 - ((offset + 30 + nameBytes.length + 4) % 64)) % 64;
    const head = new Uint8Array(30 + nameBytes.length + 4 + padding);
    const v = new DataView(head.buffer);
    const crc = crc32(bytes);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint32(14, crc, true); v.setUint32(18, bytes.length, true); v.setUint32(22, bytes.length, true); v.setUint16(26, nameBytes.length, true); v.setUint16(28, 4 + padding, true);
    head.set(nameBytes, 30);
    v.setUint16(30 + nameBytes.length, 0x1986, true); v.setUint16(32 + nameBytes.length, padding, true);
    central.push({ nameBytes, crc, size: bytes.length, offset });
    parts.push(head, bytes);
    offset += head.length + bytes.length;
  }
  const dir = central.map((c) => { const entry = new Uint8Array(46 + c.nameBytes.length); const v = new DataView(entry.buffer); v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint32(16, c.crc, true); v.setUint32(20, c.size, true); v.setUint32(24, c.size, true); v.setUint16(28, c.nameBytes.length, true); v.setUint32(42, c.offset, true); entry.set(c.nameBytes, 46); return entry; });
  const dirSize = dir.reduce((s, d) => s + d.length, 0);
  const end = new Uint8Array(22); const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, dirSize, true); ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let at = 0;
  for (const p of [...parts, ...dir, end]) { out.set(p, at); at += p.length; }
  return out;
}
