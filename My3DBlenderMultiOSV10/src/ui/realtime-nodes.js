// Node trees at every pixel of the real-time renderer. The trees themselves are not translated: what each pixel shows (place, normal, texture place,
// object) is drawn first, the very functions the path tracer calls work out the surface there, and the answers go back to the card as layers of one
// texture that the surface shader reads. So any node, also one added tomorrow, looks as it does in the path tracer. It costs time on the CPU: a final
// picture waits for it, a view first shows the plain bake of SceneSync and gets the rest once it stands still.
import * as THREE from 'three';
import { getMaterial, getObject, isVisible, worldMatrix } from '../core/doc.js';
import { toHalf } from '../core/lightprobes.js';
import { evalDisplacement, evalShader, evalWorld, liveGraph, treeUses } from '../core/nodes.js';
import { v3 } from '../core/mesh.js';

/** Layers of the surface texture. The last two are there only when some surface has a coat, sheen or stretched highlights. */
const LAYERS = { plain: 4, all: 7 };

const GEOMETRY_VERTEX = `
out vec3 vPlace, vFacing, vTint; out vec2 vTex;
#ifdef TINTED
  in vec3 color;
#endif
#include <clipping_planes_pars_vertex>
void main() {
  vec4 p = vec4(position, 1.0); vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p; n = transpose(inverse(mat3(instanceMatrix))) * n;
  #endif
  p = modelMatrix * p;
  vPlace = p.xyz; vFacing = transpose(inverse(mat3(modelMatrix))) * n; vTex = uv;
  #ifdef TINTED
    vTint = color;
  #else
    vTint = vec3(0.0);
  #endif
  gl_Position = projectionMatrix * viewMatrix * p;
  vec4 mvPosition = viewMatrix * p;
  #include <clipping_planes_vertex>
}`;
const GEOMETRY_FRAGMENT = `
precision highp float;
#include <clipping_planes_pars_fragment>
in vec3 vPlace, vFacing, vTint; in vec2 vTex;
uniform float ident, mirrored;
layout(location = 0) out vec4 O0; layout(location = 1) out vec4 O1; layout(location = 2) out vec4 O2;
void main() {
  #include <clipping_planes_fragment>
  bool front = gl_FrontFacing != (mirrored > 0.5);
  O0 = vec4(vPlace, ident); O1 = vec4(normalize(vFacing) * (front ? 1.0 : -1.0), (front ? 1.0 : -1.0) * (1.0 + max(0.0, vTint.z))); O2 = vec4(vTex, vTint.xy);
}`;

/** What the shader reads of it, and where three's own names come in. */
export const SURFACE_PARS = `
uniform sampler2DArray rtSurfaces; uniform float rtIdent, rtSurfaceOn, rtSurfaceLayers;
/** The pixel's own surface, or a neighbour's of the same material where an edge runs through the pixel. */
bool rtFindSurface(out ivec2 at) {
  if (rtSurfaceOn < 0.5 || rtIdent < 0.5) return false;
  ivec2 size = textureSize(rtSurfaces, 0).xy, own = ivec2(gl_FragCoord.xy);
  for (int i = 0; i < 9; i++) {
    at = own + ivec2((i + 1) % 3 - 1, ((i + 4) / 3) % 3 - 1);
    if (at.x < 0 || at.y < 0 || at.x >= size.x || at.y >= size.y) continue;
    if (abs(texelFetch(rtSurfaces, ivec3(at, 0), 0).a - rtIdent) < 0.5) return true;
  }
  return false;
}`;
/** After the normal is known: the surface's own words replace the material's. */
export const SURFACE_READ = `
#ifdef IOR
  float rtIor = ior;
#endif
#ifdef USE_SPECULAR
  float rtSpecular = specularIntensity;
#endif
#ifdef USE_CLEARCOAT
  float rtCoat = clearcoat, rtCoatRough = clearcoatRoughness;
#endif
#ifdef USE_SHEEN
  vec3 rtSheen = sheenColor; float rtSheenRough = sheenRoughness;
#endif
#ifdef USE_ANISOTROPY
  vec2 rtStretch = anisotropyVector;
#endif
{
  ivec2 at;
  if (rtFindSurface(at)) {
    vec4 a = texelFetch(rtSurfaces, ivec3(at, 0), 0), b = texelFetch(rtSurfaces, ivec3(at, 1), 0), c = texelFetch(rtSurfaces, ivec3(at, 2), 0), d = texelFetch(rtSurfaces, ivec3(at, 3), 0);
    diffuseColor = vec4(a.rgb, d.a); metalnessFactor = b.x; roughnessFactor = b.y; totalEmissiveRadiance = c.rgb;
    normal = normalize(mat3(viewMatrix) * d.xyz);
    #ifdef IOR
      rtIor = c.a;
    #endif
    #ifdef USE_SPECULAR
      rtSpecular = b.z;
    #endif
    vec4 e = vec4(0.0), f = vec4(1.0), g = vec4(0.0);
    if (rtSurfaceLayers > 4.5) { e = texelFetch(rtSurfaces, ivec3(at, 4), 0); f = texelFetch(rtSurfaces, ivec3(at, 5), 0); g = texelFetch(rtSurfaces, ivec3(at, 6), 0); }
    #ifdef USE_CLEARCOAT
      rtCoat = e.x; rtCoatRough = e.y;
    #endif
    #ifdef USE_SHEEN
      rtSheen = f.rgb * e.z; rtSheenRough = e.w;
    #endif
    #ifdef USE_ANISOTROPY
      rtStretch = g.xy;
    #endif
  }
}
`;
/** three's physical light set-up, reading those names. */
export const withSurface = (chunk) => chunk
  .replace('material.ior = ior;', 'material.ior = rtIor;').replace('specularIntensityFactor = specularIntensity;', 'specularIntensityFactor = rtSpecular;')
  .replace('material.clearcoat = clearcoat;', 'material.clearcoat = rtCoat;').replace('material.clearcoatRoughness = clearcoatRoughness;', 'material.clearcoatRoughness = rtCoatRough;')
  .replace('material.sheenColor = sheenColor;', 'material.sheenColor = rtSheen;').replace('clamp( sheenRoughness, 0.07, 1.0 )', 'clamp( rtSheenRough, 0.07, 1.0 )')
  .replaceAll('anisotropyVector', 'rtStretch');

// ─────────────── which trees differ from place to place

const asks = (graph, found = new Set()) => { for (const n of liveGraph(graph).nodes) { if (n.type === 'GROUP' && n.group) asks(n.group.graph, found); else found.add(n.type); } return found; };
const PLACES = Array.from({ length: 12 }, (_, i) => {
  const f = (k) => { const x = Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const n = v3.norm([f(1) - 0.5, f(2) - 0.5, f(3) - 0.5]);
  return { uv: [f(4), f(5)], position: [f(6) * 4 - 2, f(7) * 4 - 2, f(8) * 4 - 2], normal: n, view: v3.norm(v3.add(n, [f(9) - 0.5, f(10) - 0.5, f(11) - 0.5])), depth: 0, rayLength: 1 + 5 * f(12), backfacing: false, object: { location: [f(13), f(14), f(15)], color: [f(16), f(17), f(18)], alpha: 1, index: i, random: f(19) } };
});
/** A picture as the base colour and nothing else that differs: three draws that itself, at full size. */
const plainPicture = (graph) => {
  if (liveGraph(graph) !== graph) return false;
  const of = (id) => graph.nodes.find((n) => n.id === id)?.type;
  const pictures = graph.nodes.filter((n) => n.type === 'TEX_IMAGE');
  return pictures.length === 1 && graph.links.every((l) => (of(l.from) === 'TEX_IMAGE' ? l.in === 'Base Color' && l.out === 'Color' && of(l.to) === 'BSDF_PRINCIPLED' : ['UV_MAP', 'BSDF_PRINCIPLED'].includes(of(l.from)) || (of(l.from) === 'TEX_COORD' && l.out === 'UV')));
};
const answers = new Map();
/** Whether a material's tree gives different surfaces at different places, by asking it; pictures count as different without a look. */
export function isVaried(graph) {
  const key = JSON.stringify(graph);
  if (!answers.has(key)) {
    if (answers.size > 400) answers.clear();
    let varied;
    try {
      varied = !plainPicture(graph) && (treeUses(liveGraph(graph), 'Displacement') || [...asks(graph)].some((t) => ['TEX_IMAGE', 'TEX_ENVIRONMENT', 'ATTRIBUTE', 'VERTEX_COLOR'].includes(t)));
      if (!varied && !plainPicture(graph)) { const seen = new Set(PLACES.map((ctx) => JSON.stringify(evalShader(graph, { ...ctx, images: {} })))); varied = seen.size > 1; }
    } catch { varied = false; }
    answers.set(key, varied);
  }
  return answers.get(key);
}

/** The surface at a place, as the path tracer's: the tree, and displacement as a slope. */
function surfaceAt(material, ctx) {
  const s = evalShader(material.nodes, ctx);
  if (!s) return null;
  if (material.displacementMethod === 'TRUE' || !treeUses(liveGraph(material.nodes), 'Displacement')) return s;
  const { position, normal } = ctx;
  const t = v3.norm(v3.cross(Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], normal));
  const b = v3.cross(normal, t);
  const height = (at) => { const d = evalDisplacement(material.nodes, { ...ctx, position: at }); return d ? v3.dot(d, normal) : 0; };
  const base = height(position);
  const [dt, db] = [t, b].map((way) => (height(v3.add(position, v3.mul(way, 1e-3))) - base) / 1e-3);
  return { ...s, normal: v3.norm(v3.sub(normal, v3.add(v3.mul(t, dt), v3.mul(b, db)))) };
}

const TINT = new Set(['Color', 'Col', '']);
const rows = (m) => { const e = m.elements; return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]; };
const randomOf = (name) => { let h = 2166136261; for (const c of name) h = Math.imul(h ^ c.codePointAt(0), 16777619); return (h >>> 0) / 4294967296; };

export class NodeSurfaces {
  constructor() {
    this.materials = new Map();
    this.held = new Map();
    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = false;
    this.pairs = [];
    this.blank = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1);
    this.blank.needsUpdate = true;
    this.uniforms = { rtSurfaces: { value: this.blank }, rtSurfaceOn: { value: 0 }, rtSurfaceLayers: { value: LAYERS.plain } };
    /** Lobes met while working out pixels: their parts of the shader are needed from then on. */
    this.lobes = new Map();
  }

  /** Number of a material in the surface texture; 0 when its tree is the same everywhere. */
  ident(doc, id) { const k = doc.materials.findIndex((m) => m.id === id); const m = doc.materials[k]; return m?.useNodes && m.nodes && isVaried(m.nodes) ? k + 1 : 0; }

  /** A second scene over the same shapes, whose materials write down places. */
  arrange(doc, sync) {
    this.scene.clear();
    this.pairs = [null];
    this.shapes = new Map();
    let any = false;
    const material = (objectId, materialId, tinted) => {
      const number = this.ident(doc, materialId);
      const onlyFront = Boolean(materialId && getMaterial(doc, materialId)?.backfaceCulling);
      const key = `${number ? objectId : ''}|${number ? materialId : ''}|${tinted}|${onlyFront}`;
      let m = this.materials.get(key);
      if (!m) { m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: GEOMETRY_VERTEX, fragmentShader: GEOMETRY_FRAGMENT, uniforms: { ident: { value: -1 }, mirrored: { value: 0 } }, side: onlyFront ? THREE.FrontSide : THREE.DoubleSide, clipping: true, ...(tinted ? { defines: { TINTED: 1 } } : {}) }); this.materials.set(key, m); }
      if (number) {
        any = true;
        let at = this.pairs.findIndex((p) => p && p.object === objectId && p.material === materialId);
        if (at < 0) { at = this.pairs.length; this.pairs.push({ object: objectId, material: materialId, number }); }
        m.uniforms.ident.value = at;
      } else m.uniforms.ident.value = -1;
      return m;
    };
    const put = (mesh, objectId, slots) => {
      const tinted = mesh.geometry.hasAttribute('color');
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      this.shapes.set(objectId, { tinted, min: mesh.geometry.boundingBox.min.toArray(), max: mesh.geometry.boundingBox.max.toArray() });
      const list = (slots.length ? slots : [null]).map((id) => { const own = id && getMaterial(doc, id); const clear = own && !this.ident(doc, id) && (own.useNodes ? (evalShader(own.nodes, { ...PLACES[0], images: {} }) ?? own) : own); return clear && ((clear.transmission ?? 0) > 0 || (clear.alpha ?? 1) < 1) ? null : material(objectId, id, tinted); });
      // Plain glass does not hide what is seen through it.
      const usable = list.map((m) => m ?? (this.nothing ??= new THREE.MeshBasicMaterial({ visible: false })));
      const copy = mesh.isInstancedMesh ? new THREE.InstancedMesh(mesh.geometry, usable.length > 1 ? usable : usable[0], 0) : new THREE.Mesh(mesh.geometry, usable.length > 1 ? usable : usable[0]);
      if (mesh.isInstancedMesh) { copy.instanceMatrix = mesh.instanceMatrix; copy.count = mesh.count; }
      copy.frustumCulled = false;
      copy.matrixAutoUpdate = false;
      copy.matrixWorldAutoUpdate = false;
      copy.matrixWorld.copy(mesh.matrixWorld);
      this.scene.add(copy);
    };
    for (const [id, item] of sync.items) {
      if (!item.mesh?.visible || !item.group.visible) continue;
      const obj = getObject(doc, id);
      if (obj) put(item.mesh, id, item.evaluated?.materials ?? obj.materials);
    }
    for (const mesh of sync.instanceRoot.children) { const obj = getObject(doc, mesh.userData.objId ?? mesh.userData.instanceOf); if (obj) put(mesh, obj.id, mesh.userData.slots ?? [obj.materials.find(Boolean) ?? null]); }
    this.any = any;
    return any;
  }

  /** What an object is to a tree. */
  objectInfo(doc, obj) {
    const m = worldMatrix(doc, obj);
    const e = m.elements;
    return { location: [e[12], e[13], e[14]], color: (obj.color ?? [1, 1, 1, 1]).slice(0, 3), alpha: obj.color?.[3] ?? 1, index: obj.passIndex ?? 0, random: randomOf(obj.name), matrix: rows(m), inverse: rows(m.clone().invert()), props: obj.customProps ?? {} };
  }

  /** Draws the places for a camera and reads them back. */
  places(renderer, camera, width, height, mirrored) {
    if (this.target?.width !== width || this.target?.height !== height) {
      this.target?.dispose();
      this.target = new THREE.WebGLRenderTarget(width, height, { count: 3, type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    }
    for (const m of this.materials.values()) m.uniforms.mirrored.value = mirrored ? 1 : 0;
    const held = [renderer.autoClear, renderer.shadowMap.enabled];
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    renderer.render(this.scene, camera);
    [renderer.autoClear, renderer.shadowMap.enabled] = held;
    const read = (k) => { const out = new Float32Array(width * height * 4); renderer.readRenderTargetPixels(this.target, 0, 0, width, height, out, undefined, k); return out; };
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const e = camera.matrixWorld.elements;
    return { width, height, place: read(0), facing: read(1), tex: read(2), eye: [eye.x, eye.y, eye.z], along: camera.isOrthographicCamera ? [e[8], e[9], e[10]] : null, camera: rows(camera.matrixWorldInverse), projection: camera.projectionMatrix.clone(), inverse: camera.projectionMatrix.clone().invert(), toWorld: camera.matrixWorld.clone() };
  }

  /** Works out the surface of every pixel, some at a time: yields between so that a view stays awake. Returns what `show` takes. */
  *work(doc, images, seen, { sky = false } = {}) {
    const { width, height, place, facing, tex, eye, along } = seen;
    const pixels = width * height;
    const out = new Uint16Array(pixels * 4 * LAYERS.all);
    const objects = Object.fromEntries(doc.objects.filter((o) => isVisible(doc, o)).map((o) => { const i = this.objectInfo(doc, o); Object.assign(i, this.shapes.get(o.id)); return [o.id, i]; }));
    const pairs = this.pairs.map((p) => p && { number: p.number, id: p.material, material: getMaterial(doc, p.material), slot: Math.max(0, getObject(doc, p.object)?.materials.indexOf(p.material) ?? 0), info: objects[p.object] ?? {} });
    let [extras, work, skies] = [false, 0, null];
    const world = sky && doc.world.useNodes && doc.world.nodes;
    if (world) skies = new Float32Array(pixels * 4);
    const at = new THREE.Vector4();
    for (let i = 0; i < pixels; i++) {
      const p = i * 4;
      const pair = pairs[place[p + 3] > 0 ? Math.round(place[p + 3]) : 0];
      if (!pair) {
        if (world && place[p + 3] === 0) {
          at.set((((i % width) + 0.5) / width) * 2 - 1, ((Math.floor(i / width) + 0.5) / height) * 2 - 1, 1, 1).applyMatrix4(seen.inverse);
          const e = seen.toWorld.elements;
          const [x, y, z] = along ? [0, 0, -1] : [at.x / at.w, at.y / at.w, at.z / at.w];
          const c = evalWorld(world, { normal: v3.norm([e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z]), images, sky: true }) ?? doc.world.color.map((v) => v * doc.world.strength);
          skies.set([c[0], c[1], c[2], 1], p);
          if (++work % 1024 === 0) yield i / pixels;
        }
        continue;
      }
      const position = [place[p], place[p + 1], place[p + 2]];
      const normal = [facing[p], facing[p + 1], facing[p + 2]];
      const away = along ?? v3.sub(eye, position);
      const length = v3.len(away);
      const view = v3.mul(away, 1 / (length || 1));
      const ctx = { uv: [tex[p], tex[p + 1]], position, normal, view, images, depth: 0, rayLength: along ? 0 : length, backfacing: facing[p + 3] < 0, attribute: pair.info.tinted ? (name) => (TINT.has(name) ? [tex[p + 2], tex[p + 3], Math.abs(facing[p + 3]) - 1, 1] : undefined) : undefined, object: pair.info, objects, materialIndex: pair.slot, camera: seen.camera, window: [((i % width) + 0.5) / width, (Math.floor(i / width) + 0.5) / height] };
      const s = surfaceAt(pair.material, ctx) ?? pair.material;
      const put = (layer, a, b, c, d) => { const o = (layer * pixels + i) * 4; out[o] = toHalf(a); out[o + 1] = toHalf(b); out[o + 2] = toHalf(c); out[o + 3] = toHalf(d); };
      const c = s.baseColor ?? [0.8, 0.8, 0.8];
      const e = s.emission ?? [0, 0, 0];
      const n = s.normal ?? normal;
      const through = s.transmission ?? 0;
      const alpha = s.alpha ?? 1;
      const lobes = this.lobes.get(pair.id) ?? this.lobes.set(pair.id, {}).get(pair.id);
      const opacity = through > 0 ? Math.min(alpha, 1 - through * 0.75) : alpha;
      if (opacity < 1) lobes.clear = true;
      put(0, c[0], c[1], c[2], pair.number);
      put(1, s.metallic ?? 0, Math.max(0.04, s.roughness ?? 0.5), Math.min(1, (s.specular ?? 0.5) * 2), 0);
      put(2, e[0], e[1], e[2], s.ior ?? 1.45);
      put(3, n[0], n[1], n[2], opacity);
      if (s.coat > 0 || s.sheen > 0 || s.anisotropic > 0) {
        extras = true;
        if (s.coat > 0) lobes.coat = true;
        if (s.sheen > 0) lobes.sheen = true;
        if (s.anisotropic > 0) lobes.stretch = true;
        const tint = s.sheenTint ?? [1, 1, 1];
        const turn = (s.anisotropicRotation ?? 0) * Math.PI * 2;
        put(4, s.coat ?? 0, s.coatRoughness ?? 0.03, s.sheen ?? 0, s.sheenRoughness ?? 0.5);
        put(5, tint[0], tint[1], tint[2], 1);
        put(6, (s.anisotropic ?? 0) * Math.cos(turn), (s.anisotropic ?? 0) * Math.sin(turn), 0, 0);
      }
      if (++work % 512 === 0) yield i / pixels;
    }
    const count = extras ? LAYERS.all : LAYERS.plain;
    return { width, height, layers: count, data: extras ? out : out.subarray(0, pixels * 4 * count), skies };
  }

  /** Puts finished surfaces where the shaders read them. `slot`: several sets may be kept. */
  hold(slot, made) {
    this.drop(slot);
    const t = new THREE.DataArrayTexture(made.data, made.width, made.height, made.layers);
    t.type = THREE.HalfFloatType;
    t.format = THREE.RGBAFormat;
    t.minFilter = t.magFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    let sky = null;
    if (made.skies) { sky = new THREE.DataTexture(made.skies, made.width, made.height, THREE.RGBAFormat, THREE.FloatType); sky.needsUpdate = true; }
    this.held.set(slot, { texture: t, sky, layers: made.layers });
  }

  drop(slot) { const h = this.held.get(slot); h?.texture.dispose(); h?.sky?.dispose(); this.held.delete(slot); }

  /** Which set the next drawing uses; null for none. */
  use(slot) {
    const h = slot == null ? null : this.held.get(slot);
    this.uniforms.rtSurfaces.value = h?.texture ?? this.blank;
    this.uniforms.rtSurfaceOn.value = h ? 1 : 0;
    this.uniforms.rtSurfaceLayers.value = h?.layers ?? LAYERS.plain;
    return h ?? null;
  }

  dispose() {
    for (const slot of [...this.held.keys()]) this.drop(slot);
    for (const m of this.materials.values()) m.dispose();
    this.nothing?.dispose();
    this.target?.dispose();
    this.blank.dispose();
  }
}

/** Runs the work of a generator to its end. */
export function finishNow(work) { for (;;) { const step = work.next(); if (step.done) return step.value; } }

/** The direction at a place of the octahedral map, also just outside it (the map folds over its edge): as octaDirection of realtime-glsl.js. */
function octaDirection(x, y) {
  if (x < 0) [x, y] = [-x, 1 - y]; else if (x > 1) [x, y] = [2 - x, 1 - y];
  if (y < 0) [x, y] = [1 - x, -y]; else if (y > 1) [x, y] = [1 - x, 2 - y];
  const [a, b] = [x * 2 - 1, y * 2 - 1];
  const z = 1 - Math.abs(a) - Math.abs(b);
  return v3.norm(z >= 0 ? [a, b, z] : [(1 - Math.abs(b)) * (a >= 0 ? 1 : -1), (1 - Math.abs(a)) * (b >= 0 ? 1 : -1), z]);
}

/** The world's tree as a map over all directions, `size` across and a pixel more on each side, as half floats. */
export function worldMap(doc, images, size) {
  const wide = size + 2;
  const out = new Uint16Array(wide * wide * 4);
  for (let y = 0; y < wide; y++) for (let x = 0; x < wide; x++) {
    const c = evalWorld(doc.world.nodes, { normal: octaDirection((x - 0.5) / size, (y - 0.5) / size), images, sky: true }) ?? doc.world.color.map((v) => v * doc.world.strength);
    for (let k = 0; k < 3; k++) out[(y * wide + x) * 4 + k] = toHalf(c[k]);
    out[(y * wide + x) * 4 + 3] = 0x3c00;
  }
  return out;
}
