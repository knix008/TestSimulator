// The real-time renderer past plain lights and shadows: reflections traced over the screen, light probes (reflection cubes, mirror planes, grids of
// baked light), light from the world, shade in corners, contact and soft shadows, and node trees worked out at every pixel. It draws the scene that
// SceneSync keeps; while it is at work the surfaces are copies of SceneSync's materials with more in their shaders (realtime-glsl.js), so a view or
// a render with none of this in use is drawn exactly as it always was.
import * as THREE from 'three';
import { cameraData, getObject, isVisible, worldMatrix } from '../core/doc.js';
import { cameraKind, setLens } from './lens3.js';
import { eyeCamera } from '../core/views.js';
import { lampSides } from '../core/lamps.js';
import { probeBake, probeData, realtimeSettings } from '../core/lightprobes.js';
import {
  COPY_FRAGMENT, DATA_WIDTH, FILTER_FRAGMENT, FRAGMENT_END, FRAGMENT_LIGHT, FRAGMENT_PARS, GATHER_FRAGMENT, GLOSS_LEVELS, MEAN_FRAGMENT, PROBE_LAYERS, QUAD_VERTEX, ROWS, VERTEX_MAIN, VERTEX_PARS, worldFragment,
} from './realtime-glsl.js';
import { NodeSurfaces, SURFACE_PARS, SURFACE_READ, finishNow, isVaried, withSurface, worldMap } from './realtime-nodes.js';

const MAX = { SPHERE: 32, PLANE: 8, VOLUME: 16 };
/** Textures a surface shader here reads besides shadows and pictures. */
const OWN_TEXTURES = 6;
/** How many of a picture's samples work out node trees anew; the others use these in turn. */
const NODE_SAMPLES = 4;

const halton = (i, b) => { let [f, r] = [1, 0]; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };
const visibleProbes = (doc, rendering) => doc.objects.filter((o) => o.type === 'LIGHT_PROBE' && isVisible(doc, o) && !(rendering && o.hideRender));
const usedTrees = (doc) => { const used = new Set(doc.objects.flatMap((o) => (isVisible(doc, o) ? o.materials : []))); return doc.materials.filter((m) => used.has(m.id) && m.useNodes && m.nodes && isVaried(m.nodes)); };
const worldTree = (doc) => Boolean(doc.world.useNodes && doc.world.nodes);

/** Whether a document needs any of this; without it the plain way of drawing is kept. */
export function realtimeWanted(doc, { rendering = false } = {}) {
  const s = realtimeSettings(doc);
  return Boolean(s.reflections || s.worldLight || s.ambientOcclusion || s.contactShadows || (rendering && s.samples > 1) || worldTree(doc) || visibleProbes(doc, rendering).length || (s.nodeDetail === 'PIXEL' && usedTrees(doc).length));
}

export class RealtimeRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    const blank = (data, format, type) => { const t = new THREE.DataTexture(data, 1, 1, format, type); t.needsUpdate = true; return t; };
    this.blank = { color: blank(new Uint8Array([0, 0, 0, 255]), THREE.RGBAFormat, THREE.UnsignedByteType), depth: blank(new Float32Array([1]), THREE.RedFormat, THREE.FloatType) };
    this.blankLayers = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1);
    this.blankLayers.needsUpdate = true;
    const v4 = () => ({ value: new THREE.Vector4() });
    this.uniforms = {
      rtColor: { value: this.blank.color }, rtDepth: { value: this.blank.depth }, rtData: { value: null }, rtProbes: { value: this.blankLayers }, rtPlanar: { value: this.blankLayers },
      rtProjection: { value: new THREE.Matrix4() }, rtSize: { value: new THREE.Vector2(1, 1) }, rtMain: { value: 0 }, rtMirror: { value: 0 }, rtCapture: { value: 0 }, rtSeed: { value: 0 }, rtJitter: { value: 0 }, rtRes: { value: 1 },
      rtTrace: v4(), rtTrace2: v4(), rtShade: v4(), rtShade2: v4(), rtCount: { value: new THREE.Vector3() },
    };
    this.materials = new Map();
    this.quads = new Map();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadScene = new THREE.Scene();
    this.quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.targets = {};
    this.table = new Float32Array(0);
    this.worldKey = '';
    this.probesKey = '';
    this.notes = new Set();
    this.generation = 0;
    this.nodes = new NodeSurfaces();
    /** Called when a view's node trees have been worked out and it should be drawn again. */
    this.onReady = null;
  }

  // ─────────────── surfaces

  /** The copy of a material that takes part. `id` is the document's material, or a name for one of SceneSync's own; `doc` null for those. */
  material(doc, id, base) {
    let held = this.materials.get(id);
    if (!held || held.base !== base) {
      held?.copy.dispose();
      const copy = new base.constructor();
      copy.copy(base);
      held = { base, copy, uniforms: { rtIdent: { value: 0 } } };
      copy.customProgramCacheKey = () => 'realtime';
      copy.onBeforeCompile = (shader) => this.extend(shader, held);
      this.materials.set(id, held);
    }
    const { copy } = held;
    held.uniforms.rtIdent.value = doc ? this.nodes.ident(doc, id) : 0;
    const lobes = this.nodes.lobes.get(id) ?? {};
    if (Boolean(copy.map) !== Boolean(base.map)) copy.needsUpdate = true;
    copy.map = base.map;
    for (const k of ['color', 'emissive', 'sheenColor', 'specularColor']) if (base[k]) copy[k].copy(base[k]);
    // A lobe that some pixel of a tree asks for has to be in the shader, however little of it the plain values have.
    const least = { clearcoat: lobes.coat, sheen: lobes.sheen, anisotropy: lobes.stretch };
    for (const k of ['metalness', 'roughness', 'ior', 'specularIntensity', 'opacity', 'emissiveIntensity', 'clearcoat', 'clearcoatRoughness', 'sheen', 'sheenRoughness', 'anisotropy', 'anisotropyRotation', 'depthWrite']) {
      if (base[k] === undefined) continue;
      const value = least[k] ? Math.max(1e-6, base[k]) : base[k];
      if (copy[k] !== value) copy[k] = value;
    }
    if (copy.side !== base.side) { copy.side = base.side; copy.needsUpdate = true; }
    const clear = base.transparent || base.alphaHash || Boolean(lobes.clear);
    if (copy.transparent !== clear) { copy.transparent = clear; copy.needsUpdate = true; }
    return copy;
  }

  extend(shader, held) {
    Object.assign(shader.uniforms, this.uniforms, this.nodes.uniforms, held.uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_PARS}`).replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MAIN}`);
    const chunk = (name) => THREE.ShaderChunk[name];
    const swap = (from, to) => { const next = shader.fragmentShader.replace(from, () => to); if (next === shader.fragmentShader) throw new Error(`real-time shader: ${from} is not there`); shader.fragmentShader = next; };
    swap('#include <clipping_planes_pars_fragment>', `#include <clipping_planes_pars_fragment>\n${FRAGMENT_PARS}\n${SURFACE_PARS}`);
    swap('#include <normal_fragment_begin>', `#ifndef OPAQUE\n  if (rtSeed < 0.0) discard;\n#endif\n${chunk('normal_fragment_begin').replace('gl_FrontFacing', '(gl_FrontFacing != (rtMirror > 0.5))')}`);
    swap('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${SURFACE_READ}`);
    swap('#include <lights_physical_fragment>', withSurface(chunk('lights_physical_fragment')));
    swap('#include <lights_fragment_begin>', chunk('lights_fragment_begin').replaceAll('RE_Direct( directLight,', 'directLight.color *= rtContact( geometryPosition, geometryNormal, directLight.direction );\n\t\tRE_Direct( directLight,'));
    swap('#include <lights_fragment_end>', `${FRAGMENT_LIGHT}\n#include <lights_fragment_end>`);
    swap('#include <dithering_fragment>', `#include <dithering_fragment>\n${FRAGMENT_END}`);
  }

  // The methods with a star do their work in steps, yielding while node trees are worked out: a final picture can be shown coming along and be
  // stopped. `finishNow` runs them through.

  /** Works out the node trees for the pixels of one camera, and says under which name the next drawing finds them. */
  *resolve(slot, camera, width, height, { mirrored = false, sky = false } = {}) {
    const { doc, images } = this.task;
    this.nodes.hold(slot, yield* this.nodes.work(doc, images, this.nodes.places(this.renderer, camera, width, height, mirrored), { sky }));
    for (const [id, held] of this.materials) if (this.nodes.lobes.has(id)) this.material(doc, id, held.base);
    return slot;
  }

  // ─────────────── whole-frame passes

  draw(name, fragment, uniforms, target, layer = 0) {
    let m = this.quads.get(name);
    if (!m) {
      m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD_VERTEX, fragmentShader: fragment, uniforms: Object.fromEntries(Object.keys(uniforms).map((k) => [k, { value: null }])), depthTest: false, depthWrite: false });
      this.quads.set(name, m);
    }
    for (const [k, v] of Object.entries(uniforms)) m.uniforms[k].value = v;
    this.quad.material = m;
    const { renderer } = this;
    const [clear, shadows] = [renderer.autoClear, renderer.shadowMap.enabled];
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.setRenderTarget(target, layer);
    renderer.render(this.quadScene, this.quadCamera);
    renderer.autoClear = clear;
    renderer.shadowMap.enabled = shadows;
  }

  target(name, make, same) {
    const held = this.targets[name];
    if (held && same(held)) return held;
    held?.dispose();
    return (this.targets[name] = make());
  }

  frameTarget(name, w, h, options) { return this.target(name, () => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, ...options }), (t) => t.width === w && t.height === h); }

  // ─────────────── the world

  /** Where the sky is drawn from: the world's plain colour, or a map of what its tree says in every direction. */
  syncWorld(doc, images, size) {
    const w = doc.world;
    const tree = worldTree(doc);
    const key = JSON.stringify([w.color, w.strength, tree ? w.nodes : null, tree ? size : 0]);
    if (key === this.skyKey) return;
    this.skyKey = key;
    this.worldKey = '';
    this.skyMap?.dispose();
    this.skyMap = null;
    if (tree) {
      this.skyMap = new THREE.DataTexture(worldMap(doc, images, size), size + 2, size + 2, THREE.RGBAFormat, THREE.HalfFloatType);
      this.skyMap.minFilter = this.skyMap.magFilter = THREE.LinearFilter;
      this.skyMap.needsUpdate = true;
    }
    this.sky ??= new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: QUAD_VERTEX, fragmentShader: worldFragment(), depthTest: false, depthWrite: false,
      uniforms: { unproject: { value: new THREE.Matrix4() }, toWorld: { value: new THREE.Matrix4() }, shown: { value: 1 }, distance_: { value: 0 }, ortho: { value: 0 }, plain: { value: new THREE.Vector3() }, around: { value: null }, own: { value: null }, mapped: { value: 0 }, exact: { value: 0 } },
    });
    this.sky.uniforms.plain.value.set(...w.color.map((c) => c * w.strength));
    this.sky.uniforms.around.value = this.skyMap ?? this.blank.color;
    this.sky.uniforms.mapped.value = this.skyMap ? 1 : 0;
  }

  drawSky(camera, { shown = 1, distance = 0, own = null } = {}) {
    const u = this.sky.uniforms;
    u.unproject.value.copy(camera.projectionMatrix).invert();
    u.toWorld.value.copy(camera.matrixWorld);
    u.shown.value = shown;
    u.distance_.value = distance;
    u.ortho.value = camera.isOrthographicCamera ? 1 : 0;
    u.own.value = own ?? this.blank.color;
    u.exact.value = own ? 1 : 0;
    this.quad.material = this.sky;
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  /** One drawing of the scene into a target, sky first. */
  shoot(scene, camera, target, layer, { sky = true, shown = 1, distance = 0, surfaces = null, dark = 0 } = {}) {
    const { renderer } = this;
    const worked = this.nodes.use(surfaces);
    const held = [renderer.autoClear, scene.background, renderer.shadowMap.enabled, renderer.shadowMap.autoUpdate];
    scene.background = null;
    renderer.autoClear = false;
    renderer.setRenderTarget(target, layer);
    renderer.setClearColor(0x000000, dark);
    renderer.clear(true, true, true);
    if (sky) { renderer.shadowMap.enabled = false; this.drawSky(camera, { shown, distance, own: worked?.sky }); renderer.shadowMap.enabled = held[2]; }
    renderer.shadowMap.autoUpdate = false;
    renderer.render(scene, camera);
    [renderer.autoClear, scene.background, renderer.shadowMap.enabled, renderer.shadowMap.autoUpdate] = held;
    this.nodes.use(null);
  }

  // ─────────────── probes

  /** The cube round a point: six drawings. Mip levels are made for the filter when asked for. */
  *cube(scene, position, size, { near = 0.01, far = 1000, mips = true, gather = false, sky = true } = {}) {
    const name = mips ? 'cube' : 'smallCube';
    const target = this.target(name, () => new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter, magFilter: mips ? THREE.LinearFilter : THREE.NearestFilter }), (t) => t.width === size);
    const rig = (this.rigs ??= {})[`${near}:${far}`] ??= new THREE.CubeCamera(near, far, target);
    if (rig.coordinateSystem !== this.renderer.coordinateSystem) { rig.coordinateSystem = this.renderer.coordinateSystem; rig.updateCoordinateSystem(); }
    rig.position.copy(position);
    rig.updateMatrixWorld(true);
    const generate = target.texture.generateMipmaps;
    for (const [face, camera] of rig.children.entries()) {
      const surfaces = this.task.exact && scene !== this.empty ? yield* this.resolve('cube', camera, size, size) : null;
      this.uniforms.rtCapture.value = gather ? 1 : 0;
      target.texture.generateMipmaps = generate && face === 5;
      this.uniforms.rtProjection.value.copy(camera.projectionMatrix);
      this.uniforms.rtSize.value.set(size, size);
      this.shoot(scene, camera, target, face, { sky, dark: sky ? 0 : 1, surfaces });
    }
    target.texture.generateMipmaps = generate;
    this.uniforms.rtCapture.value = 0;
    return target;
  }

  /** A cube's maps, from layer `first` on. */
  filter(cube, size, first) {
    const { probes } = this.targets;
    const res = probes.width - 2;
    for (let i = 0; i < PROBE_LAYERS; i++) {
      const kind = i === 0 ? 0 : i < GLOSS_LEVELS ? 1 : 2;
      this.draw('filter', FILTER_FRAGMENT, { cube: cube.texture, res, rough: i / (GLOSS_LEVELS - 1), kind, cubeSize: size }, probes, first + i);
    }
  }

  row(index) { return this.table.subarray(index * DATA_WIDTH * 4, (index + 1) * DATA_WIDTH * 4); }

  /** Puts where every probe is, and the baked light, into the table; takes the pictures of the sphere probes when something has changed. */
  *syncProbes(doc, scene, { rendering = false, fresh = true, only = null } = {}) {
    const s = realtimeSettings(doc);
    const all = visibleProbes(doc, rendering);
    const place = (o) => worldMatrix(doc, o);
    const volumeOf = (m) => Math.abs(m.determinant());
    const pick = (kind, size = () => 1) => all.filter((o) => o.data.kind === kind).map((o) => ({ o, d: probeData(o.data), m: place(o) })).filter((p) => volumeOf(p.m) > 1e-12 || kind === 'PLANE').sort((a, b) => volumeOf(a.m) * size(a.d) - volumeOf(b.m) * size(b.d)).slice(0, MAX[kind]);
    this.spheres = only === 'VOLUME' ? [] : pick('SPHERE', (d) => d.distance ** 3);
    this.planes = only === 'VOLUME' ? [] : pick('PLANE');
    this.volumes = pick('VOLUME').map((p) => ({ ...p, bake: probeBake(p.o.data) })).filter((p) => p.bake);
    const light = this.volumes.reduce((n, p) => n + p.bake.data.length / 4, 0);
    const rows = ROWS.light + Math.max(1, Math.ceil(light / DATA_WIDTH));
    if (this.table.length !== rows * DATA_WIDTH * 4) {
      this.table = new Float32Array(rows * DATA_WIDTH * 4);
      this.uniforms.rtData.value?.dispose();
      const t = new THREE.DataTexture(this.table, DATA_WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
      this.uniforms.rtData.value = t;
    }
    const into = (row, m) => { const e = m.clone().invert().elements; row.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]); };
    const at = (m) => new THREE.Vector3().setFromMatrixPosition(m);
    this.spheres.forEach((p, i) => {
      const row = this.row(ROWS.sphere + i);
      const c = at(p.m);
      into(row, p.m);
      row.set([c.x, c.y, c.z, p.d.intensity, p.d.influence === 'BOX' ? 1 : 0, p.d.distance, p.d.falloff, (p.d.customParallax ? p.d.parallax : p.d.influence) === 'BOX' ? 1 : 0, p.d.customParallax ? p.d.parallaxDistance : p.d.distance, (i + 1) * PROBE_LAYERS, 0, 0], 12);
    });
    this.planes.forEach((p, i) => {
      const row = this.row(ROWS.plane + i);
      p.normal = new THREE.Vector3(p.m.elements[8], p.m.elements[9], p.m.elements[10]);
      if (p.normal.lengthSq() < 1e-12) p.normal.set(p.m.elements[0], p.m.elements[1], p.m.elements[2]).cross(new THREE.Vector3(p.m.elements[4], p.m.elements[5], p.m.elements[6]));
      p.normal.normalize();
      p.at = at(p.m);
      // A flat plane scaled to nothing along its own axis still has a place.
      const m = p.m.clone();
      m.elements[8] = p.normal.x; m.elements[9] = p.normal.y; m.elements[10] = p.normal.z;
      into(row, m);
      row.set([p.normal.x, p.normal.y, p.normal.z, i, p.d.distance, p.d.falloff, Math.cos(THREE.MathUtils.degToRad(p.d.fadeStart)), Math.cos(THREE.MathUtils.degToRad(Math.max(p.d.fadeStart + 0.01, p.d.fadeEnd))), p.at.x, p.at.y, p.at.z, 0], 12);
    });
    let offset = 0;
    this.volumes.forEach((p, i) => {
      const row = this.row(ROWS.volume + i);
      into(row, p.m);
      const [nx, ny, nz] = p.bake.res;
      const e = p.m.elements;
      const axes = [0, 4, 8].map((k) => new THREE.Vector3(e[k], e[k + 1], e[k + 2]));
      const cell = Math.min(...axes.map((a, k) => (2 * a.length()) / p.bake.res[k]));
      row.set([nx, ny, nz, offset, p.d.falloff, p.d.normalBias, p.d.validity, p.d.facing, cell, 0, 0, p.d.intensity, ...axes.flatMap((a) => [a.x, a.y, a.z, 0])], 12);
      this.table.set(p.bake.data, ROWS.light * DATA_WIDTH * 4 + offset * 4);
      offset += p.bake.data.length / 4;
    });
    this.uniforms.rtData.value.needsUpdate = true;
    const res = s.probeResolution;
    const layers = PROBE_LAYERS * (1 + this.spheres.length);
    const before = this.targets.probes;
    const probes = this.target('probes', () => new THREE.WebGLArrayRenderTarget(res + 2, res + 2, layers, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false }), (t) => t.width === res + 2 && t.depth === layers);
    if (probes !== before) { this.worldKey = ''; this.probesKey = ''; }
    this.uniforms.rtRes.value = res;
    this.uniforms.rtProbes.value = this.blankLayers;
    this.uniforms.rtCount.value.set(0, 0, 0);
    this.uniforms.rtMain.value = 0;
    this.uniforms.rtJitter.value = 0;
    this.uniforms.rtSeed.value = 0;
    this.plainWorld(s);
    if (this.worldKey !== this.skyKey) {
      this.worldKey = this.skyKey;
      this.filter(yield* this.cube(this.empty ??= new THREE.Scene(), new THREE.Vector3(), res), res, 0);
      this.probesKey = '';
    }
    this.uniforms.rtProbes.value = probes.texture;
    this.uniforms.rtCount.value.set(0, 0, this.volumes.length);
    if (this.spheres.length && (fresh || !this.probesKey)) {
      const key = `${doc._rev ?? 0}|${doc.frame}|${this.generation}|${this.spheres.map((p) => p.o.id + p.m.elements.join())}`;
      if (rendering || key !== this.probesKey) {
        this.probesKey = key;
        for (const [i, p] of this.spheres.entries()) {
          const cube = yield* this.cube(scene, at(p.m), res, { near: p.d.clipStart, far: p.d.clipEnd });
          // The maps of one probe are written while those of the others can be read: they share a texture, so none is read meanwhile.
          this.filter(cube, res, (i + 1) * PROBE_LAYERS);
        }
      }
    }
  }

  /** The settings that shaders read, as the document has them. */
  plainWorld(s) {
    const u = this.uniforms;
    u.rtTrace.value.set(s.reflections ? 1 : 0, s.maxRoughness, s.thickness, s.edgeFade);
    u.rtTrace2.value.set(s.steps, s.worldLight || s.reflections || this.spheres.length ? 1 : 0, s.worldLight || this.volumes.length ? 1 : 0, 0);
    u.rtShade.value.set(s.ambientOcclusion ? 1 : 0, s.aoDistance, s.contactShadows ? 1 : 0, s.contactDistance);
    u.rtShade2.value.set(s.contactThickness, s.aoDirections, s.aoStrength, 0);
  }

  /** The mirrored pictures for this view, one for each plane whose front the camera is on. */
  *mirrors(scene, camera, w, h) {
    const { renderer, uniforms: u } = this;
    u.rtPlanar.value = this.blankLayers;
    u.rtCount.value.y = 0;
    if (!this.planes.length) return;
    const n = this.planes.length;
    const layers = this.target('planar', () => new THREE.WebGLArrayRenderTarget(w, h, n, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false }), (t) => t.width === w && t.height === h && t.depth === n);
    const one = this.frameTarget('mirror', w, h, { samples: 4 });
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    const held = renderer.clippingPlanes;
    for (const [i, p] of this.planes.entries()) {
      const row = this.row(ROWS.plane + i);
      const { normal, at } = p;
      const off = normal.dot(at);
      const front = camera.isOrthographicCamera ? normal.x * camera.matrixWorld.elements[8] + normal.y * camera.matrixWorld.elements[9] + normal.z * camera.matrixWorld.elements[10] > 0 : normal.dot(eye) > off;
      row[16] = front ? p.d.distance : -1;
      if (!front) continue;
      // The world folded over the plane and seen by the same camera: every mirrored thing lands on the pixel it is seen at in the mirror.
      const fold = new THREE.Matrix4().set(
        1 - 2 * normal.x * normal.x, -2 * normal.x * normal.y, -2 * normal.x * normal.z, 2 * off * normal.x,
        -2 * normal.y * normal.x, 1 - 2 * normal.y * normal.y, -2 * normal.y * normal.z, 2 * off * normal.y,
        -2 * normal.z * normal.x, -2 * normal.z * normal.y, 1 - 2 * normal.z * normal.z, 2 * off * normal.z, 0, 0, 0, 1);
      const eyeIn = camera.clone();
      eyeIn.matrixAutoUpdate = false;
      eyeIn.matrixWorldAutoUpdate = false;
      eyeIn.projectionMatrix.copy(camera.projectionMatrix);
      eyeIn.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      eyeIn.matrixWorld.multiplyMatrices(fold, camera.matrixWorld);
      eyeIn.matrixWorldInverse.multiplyMatrices(camera.matrixWorldInverse, fold);
      renderer.clippingPlanes = [new THREE.Plane(normal.clone(), -off - p.d.clipOffset)];
      u.rtMirror.value = 1;
      u.rtCapture.value = 2;
      const surfaces = this.task.exact ? yield* this.resolve('mirror', eyeIn, w, h, { mirrored: true, sky: true }) : null;
      this.shoot(scene, eyeIn, one, 0, { distance: 1e4, surfaces });
      u.rtMirror.value = 0;
      u.rtCapture.value = 0;
      renderer.clippingPlanes = held;
      this.draw('copy', COPY_FRAGMENT, { from: one.texture }, layers, i);
    }
    renderer.clippingPlanes = held;
    this.uniforms.rtData.value.needsUpdate = true;
    u.rtPlanar.value = layers.texture;
    u.rtCount.value.y = n;
  }

  /**
   * Draws the scene. `output`: null for the canvas, else a target. `sample`/`samples`: which of several slightly different pictures this is.
   * Whatever a view has put into the scene beside SceneSync's own things is drawn, but not mirrored, and casts no shade.
   */
  render(doc, sync, camera, options) { finishNow(this.drawing(doc, sync, camera, options)); }

  *drawing(doc, sync, camera, { width, height, output = null, rendering = false, images = null, transparent = false, sample = 0, samples = 1, fresh = true } = {}) {
    const { renderer, uniforms: u } = this;
    const { scene } = sync;
    const s = realtimeSettings(doc);
    const own = new Set([sync.root, sync.lightsGroup, sync.instanceRoot, sync.volumeRoot]);
    const helpers = [...scene.children.filter((c) => !own.has(c)), ...[...sync.items.values()].flatMap((i) => [i.hull, i.wire, i.lines])].filter((o) => o?.visible);
    const held = { autoUpdate: renderer.shadowMap.autoUpdate, target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), background: scene.background };
    for (const o of helpers) o.visible = false;
    try {
      const trees = s.nodeDetail === 'PIXEL' && this.nodes.arrange(doc, sync);
      const detail = s.nodeDetail === 'PIXEL' && (trees || worldTree(doc));
      this.task = { doc, images, exact: rendering && trees };
      if (sample === 0) this.syncWorld(doc, images, rendering ? Math.max(512, s.probeResolution) : 256);
      this.limitShadows(sync);
      renderer.shadowMap.needsUpdate = true;
      if (sample === 0) yield* this.syncProbes(doc, scene, { rendering, fresh });
      u.rtCount.value.set(this.spheres.length, 0, this.volumes.length);
      u.rtSize.value.set(width, height);
      u.rtProjection.value.copy(camera.projectionMatrix);
      u.rtSeed.value = sample;
      u.rtJitter.value = samples > 1 ? 1 : 0;
      yield* this.mirrors(scene, camera, width, height);
      let surfaces = null;
      if (detail && rendering) { surfaces = `main${sample % NODE_SAMPLES}`; if (sample < NODE_SAMPLES) yield* this.resolve(surfaces, camera, width, height, { sky: !transparent }); } else if (detail) surfaces = this.refined(sync, camera, width, height);
      if (s.reflections || s.ambientOcclusion || s.contactShadows) {
        const first = this.target('first', () => {
          const t = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
          t.depthTexture = new THREE.DepthTexture(width, height, THREE.FloatType);
          return t;
        }, (t) => t.width === width && t.height === height);
        // Glass does not stand in the way of what is behind it: a negative seed leaves it out of this picture.
        u.rtSeed.value = -1;
        this.shoot(scene, camera, first, 0, { surfaces });
        u.rtSeed.value = sample;
        u.rtColor.value = first.texture;
        u.rtDepth.value = first.depthTexture;
        u.rtMain.value = 1;
      }
      for (const o of helpers) o.visible = true;
      this.shoot(scene, camera, output, 0, { sky: !transparent, surfaces });
    } finally {
      for (const o of helpers) o.visible = true;
      u.rtColor.value = this.blank.color;
      u.rtDepth.value = this.blank.depth;
      u.rtMain.value = 0;
      renderer.shadowMap.autoUpdate = held.autoUpdate;
      renderer.shadowMap.needsUpdate = false;
      renderer.setClearColor(held.color, held.alpha);
      renderer.setRenderTarget(held.target);
      scene.background = held.background;
    }
  }

  /** The worked-out trees of a view that stands still, or null, after which they are begun: a moving view never waits for them. */
  refined(sync, camera, width, height) {
    const { doc, images } = this.task;
    const key = [width, height, ...camera.matrixWorld.elements, ...camera.projectionMatrix.elements, doc.frame, doc._rev ?? 0, JSON.stringify(usedTrees(doc)), JSON.stringify(worldTree(doc) ? doc.world : null), ...[...sync.items.values()].map((i) => `${i.sig}${i.group.matrix.elements}${i.group.visible}`)].join('|');
    if (this.readyKey === key) return 'view';
    if (this.waitKey === key) return null;
    this.waitKey = key;
    clearTimeout(this.waiting);
    const step = (work) => {
      const until = performance.now() + 12;
      let one;
      do one = work.next(); while (!one.done && performance.now() < until);
      if (this.waitKey !== key) return;
      if (!one.done) { this.waiting = setTimeout(step, 0, work); return; }
      this.nodes.hold('view', one.value);
      this.readyKey = key;
      this.onReady?.();
    };
    const eye = camera.clone();
    eye.matrixWorldAutoUpdate = false;
    for (const k of ['matrixWorld', 'matrixWorldInverse', 'projectionMatrix', 'projectionMatrixInverse']) eye[k].copy(camera[k]);
    this.waiting = setTimeout(() => {
      const held = this.renderer.getRenderTarget();
      const seen = this.nodes.places(this.renderer, eye, width, height, false);
      this.renderer.setRenderTarget(held);
      step(this.nodes.work(doc, images, seen, { sky: true }));
    }, 150);
    return null;
  }

  /** A shader reads so many textures and no more: the weakest lights go without a shadow when there is no room for theirs. */
  limitShadows(sync) {
    const pictures = [...this.materials.values()].some((m) => m.copy.map) ? 1 : 0;
    const room = Math.max(0, this.renderer.capabilities.maxTextures - OWN_TEXTURES - pictures - 1);
    const lights = sync.lightsGroup.children.filter((l) => l.isLight && l.userData.casts);
    const order = [...lights].sort((a, b) => b.intensity - a.intensity);
    for (const l of lights) l.castShadow = order.indexOf(l) < room;
    if (lights.length > room) this.notes.add('shadows');
  }

  /** The finished picture as floats, rows from the top, the mean of `samples` drawings. */
  picture(doc, sync, camera, options) { return finishNow(this.picturing(doc, sync, camera, options)); }

  /** The same in steps, each yielding how much is done (0…1). `first` and `of`: which samples these are of a picture that is drawn at several moments. */
  *picturing(doc, sync, camera, { width, height, images, transparent = false, samples = realtimeSettings(doc).samples, first = 0, of = samples }) {
    const s = realtimeSettings(doc);
    samples = Math.max(1, Math.min(1024, Math.round(samples)));
    const options = { depthBuffer: false, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    const sums = [this.frameTarget('sumA', width, height, options), this.frameTarget('sumB', width, height, options)];
    const shot = this.frameTarget('shot', width, height, { samples: 4, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const lights = sync.lightsGroup.children.filter((l) => l.isLight && l.userData.data).map((l) => ({ l, at: l.position.clone(), aim: l.target?.position.clone() }));
    const plain = camera.projectionMatrix.clone();
    const plainInverse = camera.projectionMatrixInverse.clone();
    for (let i = 0; i < samples; i++) {
      if (of > 1) {
        // A little to the side each time: edges come out smooth without help, and lights with a size get soft shadows.
        const [dx, dy] = [halton(first + i + 1, 2) - 0.5, halton(first + i + 1, 3) - 0.5];
        camera.projectionMatrix.copy(new THREE.Matrix4().makeTranslation((2 * dx) / width, (2 * dy) / height, 0).multiply(plain));
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        if (s.softShadows) for (const [k, held] of lights.entries()) moveLight(held, first + i, k);
      }
      const steps = this.drawing(doc, sync, camera, { width, height, output: shot, rendering: true, images, transparent, sample: first + i, samples: of });
      for (let step = steps.next(); !step.done; step = steps.next()) yield (i + Math.min(0.99, step.value)) / samples;
      this.draw('mean', MEAN_FRAGMENT, { from: shot.texture, before: sums[(i + 1) % 2].texture, share: 1 / (i + 1) }, sums[i % 2]);
      yield (i + 1) / samples;
    }
    camera.projectionMatrix.copy(plain);
    camera.projectionMatrixInverse.copy(plainInverse);
    for (const { l, at, aim } of lights) { l.position.copy(at); l.updateMatrixWorld(); if (aim) { l.target.position.copy(aim); l.target.updateMatrixWorld(); } }
    const raw = new Float32Array(width * height * 4);
    this.renderer.readRenderTargetPixels(sums[(samples - 1) % 2], 0, 0, width, height, raw);
    this.renderer.setRenderTarget(null);
    const data = new Float32Array(raw.length);
    for (let y = 0; y < height; y++) data.set(raw.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    return { width, height, data };
  }

  /**
   * Bakes volume probes: at each point of a grid the scene is drawn round it and its light kept as spherical harmonics; once more with that light in place for
   * every further bounce. Returns a map object id → { res, data }.
   */
  async bake(doc, sync, probes, images, { onProgress = null, isCancelled = () => false } = {}) {
    const { renderer } = this;
    const s = realtimeSettings(doc);
    this.task = { doc, images, exact: s.nodeDetail === 'PIXEL' && this.nodes.arrange(doc, sync) };
    this.syncWorld(doc, images, 256);
    this.limitShadows(sync);
    const jobs = probes.map((o) => { const d = probeData(o.data); return { o, d, m: worldMatrix(doc, o), res: d.resolution.map((n) => Math.max(1, Math.min(64, Math.round(n)))) }; });
    const held = new Map(jobs.map((j) => [j.o, j.o.data]));
    const rounds = Math.max(1, ...jobs.map((j) => j.d.bounces + 1));
    const total = jobs.reduce((n, j) => n + j.res[0] * j.res[1] * j.res[2] * (j.d.bounces + 1), 0);
    let done = 0;
    const out = new Map();
    renderer.shadowMap.needsUpdate = true;
    try {
      for (const j of jobs) j.o.data = { ...j.d, bake: null };
      for (let round = 0; round < rounds; round++) {
        finishNow(this.syncProbes(doc, sync.scene, { rendering: false, only: 'VOLUME' }));
        // In the light of the round before; the world is what lies beyond the surfaces, and only there.
        this.uniforms.rtTrace2.value.z = 0;
        this.uniforms.rtTrace2.value.y = 0;
        const next = [];
        for (const j of jobs) {
          if (round > j.d.bounces) continue;
          const [nx, ny, nz] = j.res;
          const count = nx * ny * nz;
          const width = Math.min(count, 256);
          const target = this.target('gather', () => new THREE.WebGLRenderTarget(width * 4, Math.ceil(count / width), { type: THREE.FloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), (t) => t.width === width * 4 && t.height === Math.ceil(count / width));
          for (let i = 0; i < count; i++) {
            const at = new THREE.Vector3(((i % nx) + 0.5) / nx, ((Math.floor(i / nx) % ny) + 0.5) / ny, (Math.floor(i / (nx * ny)) + 0.5) / nz).multiplyScalar(2).subScalar(1).applyMatrix4(j.m);
            const size = j.d.captureSize;
            const cube = finishNow(this.cube(sync.scene, at, size, { near: j.d.clipStart, far: j.d.clipEnd, mips: false, gather: true, sky: j.d.captureWorld }));
            target.viewport.set((i % width) * 4, Math.floor(i / width), 4, 1);
            target.scissor.copy(target.viewport);
            target.scissorTest = true;
            this.draw('gather', GATHER_FRAGMENT, { cube: cube.texture, cubeSize: size, first: (i % width) * 4 }, target);
            done++;
            if (i % 8 === 7) { onProgress?.(done / total); await new Promise((resolve) => setTimeout(resolve)); if (isCancelled()) return null; }
          }
          target.scissorTest = false;
          const raw = new Float32Array(target.width * target.height * 4);
          renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, raw);
          next.push([j, raw.slice(0, count * 16)]);
        }
        for (const [j, data] of next) { out.set(j.o.id, { res: j.res, data }); j.o.data = { ...j.o.data, bake: { res: j.res, data } }; }
      }
    } finally {
      for (const [o, d] of held) o.data = d;
      renderer.setRenderTarget(null);
    }
    onProgress?.(1);
    return out;
  }

  dispose() {
    clearTimeout(this.waiting);
    this.waitKey = null;
    this.nodes.dispose();
    this.skyMap?.dispose();
    for (const m of this.materials.values()) m.copy.dispose();
    for (const m of this.quads.values()) m.dispose();
    for (const t of Object.values(this.targets)) { t.depthTexture?.dispose(); t.dispose(); }
    this.sky?.dispose();
    this.uniforms.rtData.value?.dispose();
    this.blank.color.dispose();
    this.blank.depth.dispose();
    this.blankLayers.dispose();
    this.quad.geometry.dispose();
  }
}

/** A light's place for one of many drawings: on its ball, over its square, or for the sun a little to the side. */
function moveLight({ l, at, aim }, i, k) {
  const { data, matrix } = l.userData;
  const [u, v] = [halton(i + 1 + k * 7, 5), halton(i + 1 + k * 7, 7)];
  const e = matrix.elements;
  const [x, y] = [new THREE.Vector3(e[0], e[1], e[2]).normalize(), new THREE.Vector3(e[4], e[5], e[6]).normalize()];
  const move = new THREE.Vector3();
  if (data.kind === 'AREA') {
    const [a, b] = lampSides(data);
    const [r, phi] = [Math.sqrt(u) / 2, v * 2 * Math.PI];
    const [p, q] = data.shape === 'DISK' || data.shape === 'ELLIPSE' ? [r * Math.cos(phi), r * Math.sin(phi)] : [u - 0.5, v - 0.5];
    move.addScaledVector(x, p * a).addScaledVector(y, q * b);
  }
  else {
    const [r, phi] = [Math.sqrt(u) * data.radius, v * 2 * Math.PI];
    if (data.kind === 'SUN') move.addScaledVector(x, Math.cos(phi) * r).addScaledVector(y, Math.sin(phi) * r);
    else { const z = 1 - 2 * u; const s = Math.sqrt(1 - z * z); move.set(s * Math.cos(phi), s * Math.sin(phi), z).multiplyScalar(data.radius); }
  }
  l.position.copy(at).add(move);
  l.updateMatrixWorld();
  // A spot goes on looking the same way; the sun, that has no place, turns.
  if (aim && data.kind !== 'SUN') { l.target.position.copy(aim).add(move); l.target.updateMatrixWorld(); }
}

/** The camera a document renders through, for a picture of this shape. */
export function renderCamera(doc, width, height) {
  const object = getObject(doc, doc.activeCamera);
  let camera = new THREE.PerspectiveCamera(50, width / height, 0.01, 10000);
  if (!object) return camera;
  const { data, matrix: m } = eyeCamera(doc, cameraData(doc, object), worldMatrix(doc, object));
  camera = new (cameraKind(data))();
  setLens(camera, data, width, height);
  // The camera's own scale is not part of where it looks.
  const [p, q, s] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  m.decompose(p, q, s);
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;
  camera.matrix.compose(p, q, new THREE.Vector3(1, 1, 1));
  camera.matrixWorld.copy(camera.matrix);
  camera.matrixWorldInverse.copy(camera.matrix).invert();
  return camera;
}
