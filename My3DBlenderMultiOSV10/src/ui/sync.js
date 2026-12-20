// Document → three.js. One SceneSync per 3D view (each has its own shading). Geometry is rebuilt only when an object's
// signature changes, so moving an object or stepping a frame on a static mesh costs almost nothing.
import { lensOf } from '../core/lens.js';
import { sceneInstances } from '../core/scenes.js';
import { drawnData, hasTrees, lastRun } from '../core/gn/scene.js';
import { filesVersion } from '../core/gn/files.js';
import { drawnFaces, keptTriangles, layerParts, showsVolume } from '../core/layerparts.js';
import { sceneVolumes, simBaked, simVersion } from '../core/simulation.js';
import { volumeLines, volumeText } from '../core/volumeobj.js';
import { volumeMesh } from './volumeview.js';
import { pointCloudView } from './pointview.js';
import * as THREE from 'three';
import { activeLayer } from '../core/viewlayers.js';
import { hasBlends, inFull, standsApart } from '../core/gpencilblend.js';
import { EFFECT_LAYER } from './effectsgl.js';
import { lampSides, spreadShare } from '../core/lamps.js';
import { GEOMETRY_TYPES, evaluatedArmature, evaluatedMesh, getMaterial, getObject, isVisible, strokeDeformer, worldMatrix } from '../core/doc.js';
import { boneLines } from '../core/bonedraw.js';
import { edgeMap, faceNormal, toTriangles, triangulateIndices, vertexNormals, v3 } from '../core/mesh.js';
import { evaluateShown } from '../core/meshhide.js';
import { evalShader } from '../core/nodes.js';
import { findTexture, textureReady } from '../core/textures.js';
import { particlesAt } from '../core/physics.js';
import { liveStrands } from '../core/hairedit.js';
import { weightColor } from '../core/sculpt.js';
import { gpencilMeshes, levelled, middleOf } from '../core/gpencil.js';
import { withGhosts } from '../core/gpencilghosts.js';
import { lookPicture } from '../core/gpencillook.js';
import { setStage } from '../core/gpenciledit.js';
import { boundsLines, coneLines, singleArrow, speakerLines, updatePicture } from './helperobjects.js';
import { probeData } from '../core/lightprobes.js';
import { drawPainted } from './livesculpt.js';
import { manyTiles, tileTexture } from './tileatlas.js';
import { quickRaycast } from './quickray.js';

export const COLORS = { selected: 0xef8b3c, active: 0xffc266, wire: 0x101010, helper: 0x101010, edge: 0x000000, editSel: 0xffa030, editFace: 0xffa030, vert: 0x101010 };

/** A quick fingerprint of a mesh: changes when any vertex moves. */
function hashMesh(mesh) {
  let h = mesh.verts.length * 31 + mesh.faces.length * 17 + (mesh.smooth ? 1 : 0) + (mesh.loose?.length ?? 0) * 7;
  for (const v of mesh.verts) h = (h * 1.0000001 + v[0] * 3.1 + v[1] * 5.3 + v[2] * 7.7) % 1e9;
  for (const f of mesh.faces) { let n = f.length * 3; for (let i = 0; i < f.length; i++) n += f[i] * (i + 1); h = (h * 1.0000001 + n) % 1e9; }
  if (mesh.colors) for (const c of mesh.colors) h = (h + c[0] * 2 + c[1] * 3 + c[2] * 5) % 1e9;
  if (mesh.uvs) for (const uv of mesh.uvs) if (uv) { let n = 0; for (let i = 0; i < uv.length; i++) n += uv[i][0] * (11 + i) + uv[i][1] * (13 + i * 2); h = (h * 1.0000001 + n) % 1e9; }
  if (mesh.faceSmooth) for (const s of mesh.faceSmooth) h = (h * 1.0000001 + (s ? 5 : 1)) % 1e9;
  if (mesh.faceMat) for (const m of mesh.faceMat) h = (h + m * 19) % 1e9;
  h = (h + Object.keys(mesh.marks?.sharp ?? {}).length * 23) % 1e9;
  if (mesh.cornerNormals) for (const list of mesh.cornerNormals) if (list) for (let k = 0; k < list.length; k++) h = (h + list[k][0] * (29 + k) + list[k][1] * (31 + k * 2) + list[k][2] * (37 + k * 3)) % 1e9;
  // Named values reach the materials. The colors that are painted on are read through; of the other lists it is enough to know them apart.
  for (const name in mesh.attributes ?? {}) {
    const { values } = mesh.attributes[name];
    if (name === mesh.activeColor && values?.length) for (const c of values) h = (h * 1.0000001 + (c?.[0] ?? 0) * 2 + (c?.[1] ?? 0) * 3 + (c?.[2] ?? 0) * 5) % 1e9;
    else if (values) h = (h * 1.0000001 + listNumber(values) * 7 + name.length) % 1e9;
  }
  return h;
}

/** Sculpted levels are long lists that are always replaced, never changed: a number for each list stands in for its content. */
const listNumbers = new WeakMap();
let listCount = 0;
function listNumber(list) {
  if (!listNumbers.has(list)) listNumbers.set(list, ++listCount);
  return listNumbers.get(list);
}
function sculptedByNumber(key, value) { return this.type !== 'MULTIRES' || !Array.isArray(value) ? value : listNumber(value); }
/** The values of hair curves and point clouds are such lists too; what is selected does not show on the strands. */
const hairByNumber = (key, value) => (key.startsWith('.selection') ? undefined : (key === 'values' || key === 'sizes') && Array.isArray(value) ? listNumber(value) : value);

/** What an object's own data says of its shape. While only places change (ops.js, touch) what was found at the last look still holds. */
const shapes = new WeakMap();
function shapePart(doc, obj) {
  if (!obj.data) return 'null';
  const held = shapes.get(obj.data);
  if (held && doc._placesFrom != null && held.rev >= doc._placesFrom && held.type === obj.type) return held.part;
  const part = readShape(obj);
  shapes.set(obj.data, { part, type: obj.type, rev: doc._rev ?? 0 });
  return part;
}
const readShape = (obj) => (obj.type === 'MESH' ? `${hashMesh(obj.data)}|${JSON.stringify(obj.data.shapeKeys?.map((k) => k.value) ?? [])}` : JSON.stringify(obj.data, obj.type === 'LIGHT_PROBE' ? (k, x) => (k === 'bake' ? undefined : x) : obj.type === 'VOLUME' ? volumeText : obj.type === 'CURVES' || obj.type === 'POINTCLOUD' ? hairByNumber : undefined));

function signature(doc, obj) {
  const parts = [obj.type, obj.materials.join(), obj.displayType === 'BOUNDS'];
  if (obj.data?.hideF) parts.push(doc.mode === 'EDIT' && doc.activeId === obj.id ? obj.data.hideF.join() : '');
  parts.push(shapePart(doc, obj));
  if (obj.data?.bevelObject || obj.data?.taperObject || obj.data?.onCurve) parts.push(doc._rev ?? 0);
  if (obj.modifiers?.length) {
    parts.push(JSON.stringify(obj.modifiers, sculptedByNumber));
    if (doc.mode === 'SCULPT' && obj.modifiers.some((m) => m.type === 'MULTIRES')) parts.push(doc.activeId === obj.id);
    // Time-dependent or scene-dependent modifiers: the frame, and everything else, may change them.
    if (obj.modifiers.some((m) => ['WAVE', 'BUILD', 'NODES', 'OCEAN'].includes(m.type))) parts.push(doc.frame);
    if (obj.modifiers.some((m) => m.type === 'SKIN')) parts.push(JSON.stringify([obj.data.skin, obj.data.skinRoot, obj.data.skinLoose]));
    if (obj.modifiers.some((m) => m.object)) parts.push(doc._rev ?? 0, doc.frame);
    // A tree's files, and the other objects it looks at.
    if (hasTrees(obj)) parts.push(filesVersion(), obj.modifiers.some((m) => lastRun(m)?.uses.size || Object.keys(m.bakes ?? {}).length) ? doc._rev ?? 0 : '');
    for (const m of obj.modifiers) if (m.texture) { const x = findTexture(doc, m.texture); parts.push(JSON.stringify(x), textureReady(x)); if (!['LOCAL', 'UV'].includes(m.textureCoords)) parts.push(doc._rev ?? 0, doc.frame); }
  }
  if (obj.type === 'ARMATURE' && obj.data?.bones?.some((b) => b.ik?.target || b.iks?.length || b.shape?.object || b.constraints?.length)) parts.push(doc._rev ?? 0, doc.frame);
  if (obj.cache?.cloth) parts.push(doc.frame);
  if (obj.fluid || obj.dynamicPaint) parts.push(doc.frame, simVersion());
  if (obj.type === 'VOLUME') parts.push(simVersion(), obj.data.isSequence ? doc.frame : 0);
  return parts.join('|');
}

const l0 = (obj) => obj.data.layers.reduce((n, l) => n + l.strokes.reduce((m, s) => m + s.points.reduce((k, p) => k + p[0] + p[1] * 3 + p[2] * 7, 0), 0), 0);

/** What is drawn later in a drawing is the nearer one, though all of it lies in one plane. */
const upTheLevels = (shader) => { shader.vertexShader = `attribute float level;\n${shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  gl_Position.z -= min(level * 1e-6, 1e-3) * gl_Position.w;')}`; };
/** The same for a drawing that is in front of everything, or all of it as far away as its middle (gpencil.js, standing). */
const standingLevels = (front, middle) => (shader) => {
  Object.assign(shader.uniforms, { drawnFront: { value: front ? 1 : 0 }, drawnFlat: { value: middle ? 1 : 0 }, drawnMiddle: { value: new THREE.Vector3(...(middle ?? [0, 0, 0])) } });
  shader.vertexShader = `attribute float level;\nuniform float drawnFront, drawnFlat;\nuniform vec3 drawnMiddle;\n${shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  if (drawnFlat > 0.5) { vec4 middle = projectionMatrix * modelViewMatrix * vec4(drawnMiddle, 1.0); gl_Position.z = middle.z / middle.w * gl_Position.w; }
  if (drawnFront > 0.5) gl_Position.z = gl_Position.z * 1e-3 - 0.997 * gl_Position.w;
  gl_Position.z -= min(level * 1e-6, 1e-3) * gl_Position.w;`)}`;
};

export function meshToGeometry(mesh, keep = true) {
  const tri = keep === true ? toTriangles(mesh) : keptTriangles(toTriangles(mesh), keep);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri.positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(tri.normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(tri.uvs, 2));
  if (tri.colors) g.setAttribute('color', new THREE.Float32BufferAttribute(tri.colors, 3));
  if (mesh.level) g.setAttribute('level', new THREE.Float32BufferAttribute(tri.corners.map((i) => mesh.level[i]), 1));
  // One draw group per run of the same material slot.
  let start = 0;
  for (let t = 1; t <= tri.triMat.length; t++) {
    if (t === tri.triMat.length || tri.triMat[t] !== tri.triMat[start]) {
      g.addGroup(start * 3, (t - start) * 3, tri.triMat[start]);
      start = t;
    }
  }
  return g;
}

const lineGeometry = (pairs) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pairs.flat(), 3));

function edgeGeometry(mesh, sharpOnly = false) {
  const pairs = [];
  for (const e of edgeMap(mesh).values()) {
    if (sharpOnly && e.faces.length === 2) {
      const dot = v3.dot(faceNormal(mesh, mesh.faces[e.faces[0]]), faceNormal(mesh, mesh.faces[e.faces[1]]));
      if (dot > 0.98) continue;
    }
    pairs.push(mesh.verts[e.a], mesh.verts[e.b]);
  }
  return lineGeometry(pairs);
}

/** Welded surface with one normal per vertex: pushed out along it, this makes the selection outline. */
function hullGeometry(mesh) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.verts.flat(), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(vertexNormals(mesh).flat(), 3));
  g.setIndex(triangulateIndices(mesh).flat());
  return g;
}

const OUTLINE_VERTEX = `
uniform float width;
void main() {
#ifdef USE_INSTANCING
  vec4 clip = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(projectionMatrix) * normalMatrix * mat3(instanceMatrix) * normal);
#else
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(mat3(projectionMatrix) * normalMatrix * normal);
#endif
  clip.xy += normalize(n.xy + 1e-5) * width * clip.w;
  gl_Position = clip;
}`;
const outlineMaterial = (color) => new THREE.ShaderMaterial({
  uniforms: { width: { value: 0.0035 }, color: { value: new THREE.Color(color) } },
  vertexShader: OUTLINE_VERTEX,
  fragmentShader: 'uniform vec3 color; void main() { gl_FragColor = vec4(color, 1.0); }',
  side: THREE.BackSide,
});

function circle(radius, axis = 'z', n = 24, center = [0, 0, 0]) {
  const pairs = [];
  for (let i = 0; i < n; i++) {
    for (const k of [i, i + 1]) {
      const a = (k / n) * Math.PI * 2;
      const [p, q] = [Math.cos(a) * radius, Math.sin(a) * radius];
      pairs.push(axis === 'z' ? [center[0] + p, center[1] + q, center[2]] : axis === 'x' ? [center[0], center[1] + p, center[2] + q] : [center[0] + p, center[1], center[2] + q]);
    }
  }
  return pairs;
}

const boxLines = (size, flat = false) => {
  const corners = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((c) => c.map((x, k) => (flat && k === 2 ? 0 : x * size)));
  return (flat ? [[0, 1], [1, 2], [2, 3], [3, 0]] : [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]).flatMap(([a, b]) => [corners[a], corners[b]]);
};

/** A light probe: how far it reaches, where it begins to fade, what its parallax is corrected to, or the points of its grid. */
function probeLines(data) {
  const d = probeData(data);
  const ring = (r, box) => (box ? boxLines(r) : [...circle(r), ...circle(r, 'x'), ...circle(r, 'y')]);
  if (d.kind === 'SPHERE') return [...circle(0.15), ...circle(0.15, 'x'), ...circle(0.15, 'y'), ...ring(d.distance, d.influence === 'BOX'), ...(d.falloff > 0 && d.falloff < 1 ? ring(d.distance * (1 - d.falloff), d.influence === 'BOX') : []), ...(d.customParallax ? ring(d.parallaxDistance, d.parallax === 'BOX') : [])];
  if (d.kind === 'PLANE') return [...boxLines(1, true), [0, 0, 0], [0, 0, 0.4], [0, 0, 0.4], [0.06, 0, 0.3], [0, 0, 0.4], [-0.06, 0, 0.3], [-1, -1, 0], [1, 1, 0], [-1, 1, 0], [1, -1, 0]];
  const pairs = boxLines(1);
  const [nx, ny, nz] = d.resolution;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = [((i + 0.5) / nx) * 2 - 1, ((j + 0.5) / ny) * 2 - 1, ((k + 0.5) / nz) * 2 - 1];
    for (const [axis, n] of [nx, ny, nz].entries()) { const [a, b] = [[...p], [...p]]; a[axis] -= 0.15 / n; b[axis] += 0.15 / n; pairs.push(a, b); }
  }
  return pairs;
}

/** The lines that stand for an object with no surface. */
function helperLines(doc, obj) {
  switch (obj.type) {
    case 'LIGHT': {
      const l = obj.data;
      const pairs = circle(0.12).concat(circle(0.12, 'x'));
      if (l.kind === 'SUN') for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; pairs.push([Math.cos(a) * 0.18, Math.sin(a) * 0.18, 0], [Math.cos(a) * 0.32, Math.sin(a) * 0.32, 0]); }
      if (l.kind === 'SUN' || l.kind === 'AREA') pairs.push([0, 0, 0], [0, 0, -3]);
      if (l.kind === 'POINT') pairs.push([0, 0, 0], [0, 0, 0.3]);
      if (l.kind === 'SPOT') {
        const r = Math.tan((l.spotSize * Math.PI) / 360) * 2;
        pairs.push(...circle(r, 'z', 24, [0, 0, -2]));
        for (const [x, y] of [[r, 0], [-r, 0], [0, r], [0, -r]]) pairs.push([0, 0, 0], [x, y, -2]);
      }
      if (l.kind === 'AREA') {
        const [a, b] = lampSides(l).map((x) => x / 2);
        if (l.shape === 'DISK' || l.shape === 'ELLIPSE') pairs.push(...circle(1, 'z', 32).map(([x, y]) => [x * a, y * b, 0]));
        else pairs.push([-a, -b, 0], [a, -b, 0], [a, -b, 0], [a, b, 0], [a, b, 0], [-a, b, 0], [-a, b, 0], [-a, -b, 0]);
      }
      return pairs;
    }
    case 'CAMERA': {
      const c = obj.data;
      const { half: hw, shift: [mx, my] } = lensOf(c, doc.render.width, doc.render.height);
      const hh = hw * (doc.render.height / doc.render.width);
      const d = c.kind === 'ORTHO' ? c.clipStart ?? 0.1 : 1;
      const corners = [[-hw, -hh, -d], [hw, -hh, -d], [hw, hh, -d], [-hw, hh, -d]].map(([x, y, z]) => [x + mx, y + my, z]);
      const pairs = [];
      corners.forEach((p, i) => { pairs.push(c.kind === 'ORTHO' ? [p[0], p[1], 0] : [0, 0, 0], p, p, corners[(i + 1) % 4]); });
      const [a, b, top] = [[mx - hw * 0.5, my + hh * 1.1, -d], [mx + hw * 0.5, my + hh * 1.1, -d], [mx, my + hh * 1.5, -d]];
      pairs.push(a, b, b, top, top, a);
      return pairs;
    }
    case 'VOLUME': return volumeLines(doc, obj);
    case 'LIGHT_PROBE': return probeLines(obj.data);
    case 'EMPTY': {
      const s = obj.data?.size ?? 1;
      const kind = obj.data?.display ?? 'PLAIN_AXES';
      if (kind === 'CUBE') {
        const pairs = [];
        const corners = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((p) => p.map((x) => x * s));
        for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) pairs.push(corners[a], corners[b]);
        return pairs;
      }
      if (kind === 'SPHERE') return [...circle(s), ...circle(s, 'x'), ...circle(s, 'y')];
      if (kind === 'CIRCLE') return circle(s);
      if (kind === 'SINGLE_ARROW') return singleArrow(s);
      if (kind === 'CONE') return coneLines(s);
      if (kind === 'IMAGE') return [];
      if (kind === 'ARROWS') return [[0, 0, 0], [s, 0, 0], [0, 0, 0], [0, s, 0], [0, 0, 0], [0, 0, s], [s, 0, 0], [s * 0.85, s * 0.08, 0], [0, s, 0], [s * 0.08, s * 0.85, 0], [0, 0, s], [0, s * 0.08, s * 0.85]];
      return [[-s, 0, 0], [s, 0, 0], [0, -s, 0], [0, s, 0], [0, 0, -s], [0, 0, s]];
    }
    case 'ARMATURE': return boneLines(obj.data, doc ? evaluatedArmature(doc, obj) : obj.data, doc && ((id) => { const o = getObject(doc, id); return o && o !== obj && GEOMETRY_TYPES.has(o.type) ? evaluatedMesh(doc, o) : null; }));
    case 'LATTICE': {
      const { res, points } = obj.data;
      const [nu, nv, nw] = res;
      const at = (i, j, k) => points[i + j * nu + k * nu * nv];
      const pairs = [];
      for (let k = 0; k < nw; k++) for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        if (i + 1 < nu) pairs.push(at(i, j, k), at(i + 1, j, k));
        if (j + 1 < nv) pairs.push(at(i, j, k), at(i, j + 1, k));
        if (k + 1 < nw) pairs.push(at(i, j, k), at(i, j, k + 1));
      }
      return pairs;
    }
    case 'SPEAKER': return speakerLines();
    case 'GPENCIL': {
      const pairs = [];
      for (const layer of obj.data.layers) {
        if (layer.hide) continue;
        for (const s of layer.strokes) for (let i = 0; i + 1 < s.points.length; i++) pairs.push(s.points[i], s.points[i + 1]);
      }
      return pairs;
    }
    default: return [];
  }
}

const hasTexture = (graph) => graph?.nodes?.some((n) => n.type.startsWith('TEX_'));

/** The image feeding Base Color directly, if any: the viewport then shows the picture itself, at full size. */
export function baseColorImage(graph) {
  if (!graph) return null;
  const link = graph.links.find((l) => !l.muted && l.in === 'Base Color' && graph.nodes.find((n) => n.id === l.to)?.type === 'BSDF_PRINCIPLED');
  const node = link && graph.nodes.find((n) => n.id === link.from);
  return node?.type === 'TEX_IMAGE' && link.out === 'Color' ? node.values?.image ?? null : null;
}

/** Draws a material's node tree into a texture, so the viewport shows its pattern (from UV or the unit square). */
function bakeNodes(graph, images, size = 128) {
  const data = new Uint8Array(size * size * 4);
  const srgb = (x) => { const c = Math.max(0, Math.min(1, x)); return (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255; };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const uv = [(x + 0.5) / size, (y + 0.5) / size];
      const bsdf = evalShader(graph, { uv, position: [uv[0] * 2 - 1, uv[1] * 2 - 1, 0], normal: [0, 0, 1], images });
      const c = bsdf?.baseColor ?? [0.8, 0.8, 0.8];
      const i = (y * size + x) * 4;
      data[i] = srgb(c[0]); data[i + 1] = srgb(c[1]); data[i + 2] = srgb(c[2]); data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export class SceneSync {
  constructor() {
    this.scene = new THREE.Scene();
    this.root = new THREE.Group();
    this.lightsGroup = new THREE.Group();
    this.instanceRoot = new THREE.Group();
    this.instanceGeometry = new Map();
    this.volumeRoot = new THREE.Group();
    this.scene.add(this.root, this.lightsGroup, this.instanceRoot, this.volumeRoot);
    this.items = new Map();
    this.pbr = new Map();
    this.solid = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, roughness: 0.65, metalness: 0, side: THREE.DoubleSide });
    this.vertexColored = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0, side: THREE.DoubleSide });
    this.wireMaterial = new THREE.LineBasicMaterial({ color: COLORS.wire });
    this.helperMaterials = {
      normal: new THREE.LineBasicMaterial({ color: COLORS.helper }),
      selected: new THREE.LineBasicMaterial({ color: COLORS.selected }),
      active: new THREE.LineBasicMaterial({ color: COLORS.active }),
    };
    this.outlines = { selected: outlineMaterial(COLORS.selected), active: outlineMaterial(COLORS.active) };
    this.particleMaterial = new THREE.PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false });
    this.bakes = new Map();
    this.imageTextures = new Map();
  }

  /** A live texture of a document image; painting bumps `entry.version` to send the new pixels to the GPU. */
  imageTexture(id, entry) {
    let held = this.imageTextures.get(id);
    if (manyTiles(entry)) {
      const look = `${entry.version ?? 0}|${entry.tilesChanged ?? 0}`;
      if (held?.entry !== entry || held.look !== look) { held?.texture.dispose(); held = { entry, look, texture: tileTexture(entry) }; this.imageTextures.set(id, held); }
      return held.texture;
    }
    // Light is shown as it is.
    const light = Boolean(entry.data && entry.straight);
    if (!held || held.entry !== entry || held.data !== (light ? entry.data : undefined)) {
      held?.texture.dispose();
      const texture = light ? new THREE.DataTexture(entry.data, entry.width, entry.height, THREE.RGBAFormat, THREE.FloatType) : new THREE.DataTexture(new Uint8Array(entry.rgba.buffer, entry.rgba.byteOffset, entry.rgba.byteLength), entry.width, entry.height, THREE.RGBAFormat);
      texture.colorSpace = light ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
      texture.flipY = true;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      held = { entry, texture, data: light ? entry.data : undefined, version: entry.version ?? 0 };
      this.imageTextures.set(id, held);
    }
    if ((entry.version ?? 0) !== held.version) { held.version = entry.version ?? 0; held.texture.needsUpdate = true; }
    return held.texture;
  }

  /** The three.js material for a document material in `material` / `rendered` shading. */
  materialFor(doc, id) {
    const over = activeLayer(doc)?.materialOverride;
    if (over && getMaterial(doc, over)) id = over;
    const mat = id ? getMaterial(doc, id) : null;
    if (!mat) return this.realtime?.material(null, 'solid', this.solid) ?? this.solid;
    let m = this.pbr.get(id);
    if (!m) {
      m = new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide });
      this.pbr.set(id, m);
    }
    const side = mat.backfaceCulling ? THREE.FrontSide : THREE.DoubleSide;
    if (m.side !== side) { m.side = side; m.needsUpdate = true; }
    let surface = mat;
    let map = null;
    if (mat.useNodes && mat.nodes) {
      surface = evalShader(mat.nodes, { uv: [0.5, 0.5], position: [0, 0, 0], normal: [0, 0, 1], images: this.images }) ?? mat;
      const direct = baseColorImage(mat.nodes);
      const entry = direct != null ? this.images?.[direct] : null;
      if (entry) {
        map = this.imageTexture(direct, entry);
      } else if (hasTexture(mat.nodes)) {
        const key = JSON.stringify(mat.nodes);
        let bake = this.bakes.get(id);
        if (!bake || bake.key !== key) {
          bake?.texture.dispose();
          bake = { key, texture: bakeNodes(mat.nodes, this.images) };
          this.bakes.set(id, bake);
        }
        map = bake.texture;
      }
    }
    if (m.map !== map) { m.map = map; m.needsUpdate = true; }
    m.color.setRGB(...(map ? [1, 1, 1] : surface.baseColor ?? [0.8, 0.8, 0.8]));
    m.metalness = surface.metallic ?? 0;
    m.roughness = Math.max(0.04, surface.roughness ?? 0.5);
    m.ior = surface.ior ?? 1.45;
    m.specularIntensity = Math.min(1, (surface.specular ?? 0.5) * 2);
    const transmission = surface.transmission ?? 0;
    const alpha = surface.alpha ?? 1;
    // A picture that is also linked to the alpha lets through where it is clear itself.
    const cut = Boolean(map && mat.nodes.links.some((l) => !l.muted && l.in === 'Alpha' && l.out === 'Alpha'));
    const dither = mat.renderMethod === 'DITHERED' && !transmission && (cut || alpha < 1);
    m.transparent = !dither && (cut || alpha < 1 || transmission > 0);
    m.depthWrite = !(m.transparent && mat.showBack && mat.renderMethod === 'BLENDED');
    if (m.alphaHash !== dither) { m.alphaHash = dither; m.needsUpdate = true; }
    m.opacity = cut ? 1 : transmission > 0 ? Math.min(alpha, 1 - transmission * 0.75) : alpha;
    const e = surface.emission ?? [0, 0, 0];
    m.emissive.setRGB(e[0], e[1], e[2]);
    m.emissiveIntensity = 1;
    m.clearcoat = surface.coat ?? 0;
    m.clearcoatRoughness = surface.coatRoughness ?? 0.03;
    m.sheen = surface.sheen ?? 0;
    m.sheenRoughness = surface.sheenRoughness ?? 0.5;
    m.sheenColor.setRGB(...(surface.sheenTint ?? [1, 1, 1]));
    m.anisotropy = surface.anisotropic ?? 0;
    m.anisotropyRotation = (surface.anisotropicRotation ?? 0) * Math.PI * 2;
    return this.realtime?.material(doc, id, m) ?? m;
  }

  /** Whether an object is drawn here: in Local View `only` names the ones that are. */
  shown(doc, obj) { return isVisible(doc, obj) && (!this.only || this.only.has(obj.id)); }

  /** Brings the scene up to date. `shading`: 'WIRE' | 'SOLID' | 'MATERIAL' | 'RENDERED'. `selection`: draw selection outlines. */
  sync(doc, { shading = 'SOLID', selection = true, xray = false, images = null, renderMode = false, wires = false, viewOnly = false } = {}) {
    setStage(doc);
    // Only the view has turned since the last time: every shape is what it was.
    const still = viewOnly && this.drawn?.doc === doc && this.drawn.rev === doc._rev && this.drawn.shading === shading && this.drawn.mode === doc.mode && this.drawn.frame === doc.frame;
    this.drawn = { doc, rev: doc._rev, shading, mode: doc.mode, frame: doc.frame };
    // The view layer's kinds go for pictures of the scene, not for working views.
    this.kinds = renderMode || shading === 'RENDERED' ? layerParts(doc) : layerParts(doc, null);
    this.kindsKey = Object.keys(this.kinds).filter((k) => !this.kinds[k]).join();
    this.images = images;
    this.wires = wires || shading === 'WIRE';
    const seen = new Set();
    for (const obj of doc.objects) {
      const visible = this.shown(doc, obj) &&!(renderMode && obj.hideRender);
      let item = this.items.get(obj.id);
      if (!visible) { if (item) item.group.visible = false; if (item) seen.add(obj.id); continue; }
      seen.add(obj.id);
      if (!item) {
        item = { group: new THREE.Group(), sig: null, mesh: null, wire: null, hull: null, lines: null, points: null, evaluated: null };
        item.group.matrixAutoUpdate = false;
        item.group.userData.objId = obj.id;
        this.root.add(item.group);
        this.items.set(obj.id, item);
      }
      item.group.visible = obj.type !== 'GPENCIL' || this.kinds.pencil;
      item.group.matrix.copy(worldMatrix(doc, obj));
      item.group.matrixWorldNeedsUpdate = true;
      if (renderMode || !drawPainted(this, doc, obj, item, shading)) {
        const sig = (still || this.heldId === obj.id) && item.sig ? item.sig : signature(doc, obj) + this.kindsKey;
        if (sig !== item.sig) { this.rebuild(doc, obj, item); item.sig = sig; }
      }
      this.style(doc, obj, item, { shading, selection, xray, renderMode });
      this.updateParticles(doc, obj, item);
      this.updateGrease(doc, obj, item, shading, !renderMode);
    }
    for (const [id, item] of this.items) {
      if (seen.has(id)) continue;
      this.disposeItem(item);
      this.root.remove(item.group);
      this.items.delete(id);
    }
    this.syncInstances(doc, shading);
    for (const hull of this.instanceRoot.children) {
      const id = hull.userData.hullOf; if (!id) continue;
      hull.visible = selection && doc.selected.includes(id) && shading !== 'WIRE' && !renderMode;
      hull.material = this.outlines[doc.activeId === id ? 'active' : 'selected'];
    }
    this.syncVolumes(doc, shading);
    this.scene.updateMatrixWorld(true);
  }

  /** What is drawn of an object already shows it as it is now. */
  adopt(doc, obj) { const item = this.items.get(obj.id); if (item) item.sig = signature(doc, obj) + this.kindsKey; }

  /** Volumes: a box drawn with a shader that marches through a 3D texture of the density. */
  syncVolumes(doc, shading) {
    const key = `${doc._rev ?? 0}|${doc.frame}|${simVersion()}|${filesVersion()}|${shading}|${this.kindsKey}|${this.only ? [...this.only] : ''}`;
    if (this.volumesKey === key) return;
    this.volumesKey = key;
    for (const c of [...this.volumeRoot.children]) { this.volumeRoot.remove(c); c.geometry.dispose(); c.material.uniforms.density.value.dispose(); c.material.uniforms.flame.value?.dispose(); c.material.dispose(); }
    if (shading === 'WIRE') return;
    for (const v of sceneVolumes(doc)) if (showsVolume(this.kinds, getObject(doc, v.id)) && (!this.only || this.only.has(v.id))) this.volumeRoot.add(volumeMesh(v, getObject(doc, v.id)?.data));
  }

  /** Instances are drawn as InstancedMesh per source object; geometry is shared and rebuilt only when the source changes. */
  syncInstances(doc, shading) {
    const key = `${doc._rev ?? 0}|${doc.frame}|${simVersion()}|${filesVersion()}|${shading}${this.realtime ? '|realtime' : ''}|${this.kindsKey}|${this.only ? [...this.only] : ''}`;
    if (this.instancesKey === key) return;
    this.instancesKey = key;
    for (const c of [...this.instanceRoot.children]) { this.instanceRoot.remove(c); c.dispose?.(); }
    const groups = new Map();
    for (const inst of sceneInstances(doc, { nodes: true, view: true })) {
      if (!this.shown(doc, inst.owner) ||!GEOMETRY_TYPES.has(inst.object.type)) continue;
      // What a tree made belongs to its object: it is picked and outlined with it.
      const key = inst.object.asIs ? `${inst.owner.id}|${inst.object.id}` : inst.object.id;
      if (!groups.has(key)) groups.set(key, { object: inst.object, owner: inst.object.asIs ? inst.owner : null, matrices: [] });
      groups.get(key).matrices.push(inst.matrix);
    }
    for (const [id, held] of this.instanceGeometry) if (held.made && !groups.has(id)) { held.geometry.dispose(); held.hull?.dispose(); this.instanceGeometry.delete(id); }
    for (const [id, { object, owner, matrices }] of groups) {
      const sig = signature(doc, object) + this.kindsKey;
      let held = this.instanceGeometry.get(id);
      if (!held || held.sig !== sig) {
        held?.geometry.dispose();
        held?.hull?.dispose();
        const mesh = evaluatedMesh(doc, object);
        const keep = mesh?.faces.length ? drawnFaces(this.kinds, object, mesh) : false;
        if (!keep) { if (held) this.instanceGeometry.delete(id); continue; }
        held = { sig, geometry: meshToGeometry(mesh, keep), materials: mesh.materials, made: Boolean(owner), hull: owner ? hullGeometry(mesh) : null };
        this.instanceGeometry.set(id, held);
      }
      const used = held.materials ?? object.materials;
      const slots = used.length ? used : [null];
      const material = owner && shading === 'WIRE' ? (this.wireInstances ??= new THREE.MeshBasicMaterial({ color: COLORS.wire, wireframe: true })) : shading === 'SOLID' || shading === 'WIRE' ? this.solid : slots.length > 1 ? slots.map((m) => this.materialFor(doc, m)) : this.materialFor(doc, slots[0]);
      const instanced = new THREE.InstancedMesh(held.geometry, material, matrices.length);
      matrices.forEach((m, i) => instanced.setMatrixAt(i, m));
      instanced.userData.instanceOf = id;
      if (owner) {
        const hull = new THREE.InstancedMesh(held.hull, this.outlines.selected, matrices.length);
        hull.instanceMatrix = instanced.instanceMatrix;
        hull.raycast = () => {};
        hull.userData.hullOf = owner.id;
        this.instanceRoot.add(hull);
        Object.assign(instanced.userData, { objId: owner.id, slots });
      } else instanced.raycast = () => {};
      this.instanceRoot.add(instanced);
    }
    for (const obj of doc.objects) {
      if (obj.type !== 'VOLUME' || !this.kinds.volumes || !this.shown(doc, obj) ||(shading === 'RENDERED' && obj.hideRender)) continue;
      const view = pointCloudView(obj, doc.frame, worldMatrix(doc, obj), shading === 'WIRE' ? null : shading === 'SOLID' ? this.solid : this.materialFor(doc, obj.materials?.[0] ?? null));
      if (view) this.instanceRoot.add(view);
    }
  }

  disposeItem(item) {
    item.surface?.dispose();
    for (const key of ['mesh', 'wire', 'hull', 'lines', 'points', 'tint']) {
      if (item[key]) { item.group.remove(item[key]); item[key].geometry.dispose(); item[key] = null; }
    }
    item.surface = null;
  }

  put(obj, item, key, object) { object.userData.objId = obj.id; object.matrixAutoUpdate = false; item[key] = object; item.group.add(object); }

  rebuild(doc, obj, item) {
    this.disposeItem(item);
    item.evaluated = null;
    const add = (key, object) => this.put(obj, item, key, object);
    if (GEOMETRY_TYPES.has(obj.type)) {
      const evaluate = (o) => evaluatedMesh(doc, o, { apart: {}, view: true });
      const mesh = doc.mode === 'EDIT' && doc.activeId === obj.id ? evaluateShown(obj, evaluate) : evaluate(obj);
      item.evaluated = mesh;
      const keep = mesh?.faces.length ? drawnFaces(this.kinds, obj, mesh) : true;
      item.left = !keep;
      if (mesh?.faces.length) {
        add('mesh', new THREE.Mesh(meshToGeometry(mesh, keep || true), this.solid));
        item.mesh.raycast = quickRaycast;
        add('hull', new THREE.Mesh(hullGeometry(mesh), this.outlines.selected));
        add('wire', new THREE.LineSegments(edgeGeometry(mesh), this.wireMaterial));
        if (obj.displayType === 'BOUNDS') add('lines', new THREE.LineSegments(lineGeometry(boundsLines(mesh)), this.helperMaterials.normal));
      } else if (mesh?.loose?.length || mesh?.verts.length) {
        add('lines', new THREE.LineSegments(edgeGeometry(mesh), this.helperMaterials.normal));
      }
    } else {
      const pairs = helperLines(doc, obj);
      if (pairs.length) add('lines', new THREE.LineSegments(lineGeometry(pairs), this.helperMaterials.normal));
    }
  }

  style(doc, obj, item, { shading, selection, xray, renderMode }) {
    const selected = selection && doc.selected.includes(obj.id);
    const active = doc.activeId === obj.id;
    const state = selected ? (active ? 'active' : 'selected') : 'normal';
    const editing = doc.mode === 'EDIT' && active;
    // Display As: wires and bounds stand for the object in every view, but not in renders.
    const drawnAs = renderMode ? 'TEXTURED' : obj.displayType ?? 'TEXTURED';
    const sketched = drawnAs === 'WIRE' || drawnAs === 'BOUNDS';
    if (item.mesh) {
      item.mesh.visible = (shading !== 'WIRE' && !sketched) || renderMode;
      if (shading === 'SOLID' || drawnAs === 'SOLID' || item.paintFlat) {
        const hasColors = item.mesh.geometry.hasAttribute('color') && (item.paintFlat || doc.mode === 'VERTEX_PAINT' || obj.dynamicPaint?.role === 'CANVAS' || item.evaluated?.viewed);
        item.mesh.material = hasColors ? this.vertexColored : this.solid;
      } else if (shading !== 'WIRE') {
        const slots = item.evaluated?.materials ?? obj.materials;
        const list = slots.length ? slots.map((id) => this.materialFor(doc, id)) : [this.materialFor(doc, null)];
        item.mesh.material = list.length > 1 ? list : list[0];
      }
      if (obj.smoke || obj.smokeFlow || obj.fluidFlow || (obj.fluid && !simBaked(obj)) || item.left) item.mesh.visible = false;
      item.mesh.castShadow = shading === 'RENDERED';
      item.mesh.receiveShadow = shading === 'RENDERED';
      const transparent = xray && shading !== 'RENDERED';
      for (const m of Array.isArray(item.mesh.material) ? item.mesh.material : [item.mesh.material]) {
        if (m === this.solid || m === this.vertexColored) { m.transparent = transparent; m.opacity = transparent ? 0.45 : 1; m.depthWrite = !transparent; }
      }
    }
    if (item.hull) {
      item.hull.visible = selected && !editing && !(active && doc.mode === 'SCULPT') && shading !== 'WIRE' && !sketched && !renderMode;
      item.hull.material = this.outlines[active ? 'active' : 'selected'];
    }
    if (item.wire) {
      item.wire.visible = !renderMode && !editing && drawnAs !== 'BOUNDS' && (shading === 'WIRE' || drawnAs === 'WIRE' || (obj.showWire ?? false) || Boolean(obj.smoke || obj.smokeFlow || obj.fluidFlow || (obj.fluid && !simBaked(obj))));
      item.wire.material = shading === 'WIRE' || drawnAs === 'WIRE' ? this.helperMaterials[state] : this.wireMaterial;
    }
    if (item.lines) {
      // Bones being worked on are drawn by the view itself, each in its colour.
      item.lines.visible = !renderMode && !(active && obj.type === 'ARMATURE' && ['EDIT', 'POSE'].includes(doc.mode)) && !(obj.type === 'VOLUME' && obj.data.kind === 'FILE' && (shading === 'MATERIAL' || shading === 'RENDERED'));
      item.lines.material = this.helperMaterials[state];
    }
    if (item.picture || obj.data?.display === 'IMAGE') updatePicture(this, obj, item, { hidden: renderMode, line: this.helperMaterials[state] });
  }

  /** A drawing's ribbons and fills; the thin helper lines stay as the outline to pick by. */
  updateGrease(doc, obj, item, shading, ghosts = false) {
    if (obj.type !== 'GPENCIL') return;
    const lit = (shading === 'MATERIAL' || shading === 'RENDERED') && obj.data.layers.some((l) => l.lights);
    // With effects or layers that blend it is drawn by itself (effectsgl.js), out of sight of other cameras.
    const apart = Boolean(this.apart) && shading !== 'WIRE' && standsApart(doc, obj, { render: !ghosts });
    const key = JSON.stringify([apart, lit, obj.inFront, obj.data.depthOrder, ghosts && [obj.data.onion, obj.data.multiFrame && doc.mode !== 'OBJECT'], hasTrees(obj) && [doc._rev ?? 0, doc.frame, filesVersion()], obj.data.layers.map((l) => [l.hide, l.blend, l.color, l.fill, l.fillColor, l.opacity, l.thickness, l.keyed, l.strokes.length, l.strokes.at(-1)?.points.length, ...[l.strokeImage, l.fillImage].map((id) => (id == null ? 0 : this.images?.[id] ? (this.images[id].version ?? 0) + 1 : 0))]), l0(obj), doc.frame, doc._rev ?? 0, (obj.materials ?? []).map((id) => { const own = getMaterial(doc, id)?.gp; return [own?.strokeImage, own?.fillImage].map((x) => (x == null ? 0 : this.images?.[x] ? (this.images[x].version ?? 0) + 1 : 0)); })]);
    if (item.greaseKey === key) return;
    item.greaseKey = key;
    if (item.grease) { for (const m of item.grease) { item.group.remove(m); m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); } }
    item.grease = [];
    const [plain, deform] = [drawnData(doc, obj), strokeDeformer(doc, obj)];
    const drawn = apart && hasBlends(obj) ? inFull(plain) : plain;
    const own = gpencilMeshes(drawn, doc.frame, deform);
    const parts = ghosts ? withGhosts(own, drawn, doc.frame, deform, doc.mode !== 'OBJECT') : own;
    const top = levelled(parts, { flat: obj.data.depthOrder === '2D' });
    // The view tells a thousand of them apart.
    if (top > 1000) for (const part of parts) for (const m of [part.fills, part.lines]) if (m.level) m.level = m.level.map((l) => l * 1000 / top);
    const middle = obj.data.depthOrder === '2D' ? middleOf(parts) : null;
    for (const part of parts) {
      for (const [piece, color, look] of [[part.fills, part.fillColor, part.fillLook], [part.lines, part.color, part.lineLook]]) {
        if (!piece.faces.length) continue;
        const plain = { color: new THREE.Color(color[0], color[1], color[2]), transparent: part.opacity < 1, opacity: part.opacity, side: THREE.DoubleSide };
        const material = lit && part.layer?.lights ? new THREE.MeshPhysicalMaterial({ ...plain, roughness: 1, metalness: 0, specularIntensity: 0 }) : new THREE.MeshBasicMaterial(plain);
        if (look) {
          // A picture that is not there shows as it does in a render.
          const picture = lookPicture(look, this.images) ?? { width: 1, height: 1, rgba: new Uint8Array([255, 0, 255, 255]) };
          const map = new THREE.DataTexture(picture.rgba, picture.width, picture.height, THREE.RGBAFormat);
          map.wrapS = map.wrapT = picture.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
          Object.assign(map, { colorSpace: THREE.SRGBColorSpace, flipY: true, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
          material.color.set(1, 1, 1);
          Object.assign(material, { map, transparent: true, depthWrite: false });
        }
        material.onBeforeCompile = obj.inFront || middle ? standingLevels(obj.inFront, middle) : upTheLevels;
        const mesh = new THREE.Mesh(meshToGeometry(piece), material);
        mesh.raycast = () => {};
        if (apart) { mesh.layers.set(EFFECT_LAYER); mesh.userData.layer = part.layer?.name; }
        item.group.add(mesh);
        item.grease.push(mesh);
      }
    }
  }

  updateParticles(doc, obj, item) {
    if (item.points) { item.group.remove(item.points); item.points.geometry.dispose(); item.points = null; }
    if (!obj.particles?.length) return;
    const flat = [];
    const pairs = [];
    const tints = [];
    for (const system of obj.particles) {
      if (!this.kinds[system.kind === 'HAIR' ? 'strand' : 'solid']) continue;
      const list = particlesAt(doc, obj, system);
      // Objects that stand for particles are drawn with the other instances.
      if (system.kind !== 'HAIR' && (system.renderAs === 'OBJECT' ? getObject(doc, system.instanceObject) : system.renderAs === 'COLLECTION' && system.instanceCollection)) continue;
      if (system.kind === 'HAIR') {
        // The weight brush shows how much each point holds its shape.
        const edited = doc.mode === 'PARTICLE_EDIT' && obj.id === doc.activeId && system.hair;
        const roots = (this.hairWeights && obj.id === doc.activeId && system.hair) || (edited && system.hair.strands.some((s) => s.hide)) ? liveStrands(doc, obj, system) : null;
        for (const [k, strand] of list.entries()) {
          const root = roots && (k < roots.length ? roots[k] : roots[Math.floor((k - roots.length) / system.children)]);
          if (edited && root?.hide) continue;
          const w = root?.w;
          for (let i = 0; i + 1 < strand.length; i++) { pairs.push(...strand[i], ...strand[i + 1]); if (this.hairWeights) tints.push(...weightColor(w?.[i] ?? 0), ...weightColor(w?.[i + 1] ?? 0)); }
        }
      } else for (const p of list) flat.push(...p);
    }
    // Particles are computed in world space; the holder cancels the object's own matrix.
    const holder = new THREE.BufferGeometry();
    holder.setAttribute('position', new THREE.Float32BufferAttribute(flat.length ? flat : pairs, 3));
    const tinted = !flat.length && tints.length > 0;
    if (tinted) holder.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
    const points = flat.length ? new THREE.Points(holder, this.particleMaterial) : new THREE.LineSegments(holder, tinted ? this.weightMaterial ??= new THREE.LineBasicMaterial({ vertexColors: true }) : this.helperMaterials.normal);
    points.matrixAutoUpdate = false;
    points.matrix.copy(item.group.matrix).invert();
    points.raycast = () => {};
    item.points = points;
    item.group.add(points);
  }

  /** Scene lights and world, for the Rendered shading. */
  syncLights(doc, enabled) {
    while (this.lightsGroup.children.length) {
      const l = this.lightsGroup.children.pop();
      l.dispose?.();
    }
    if (!enabled) return;
    const pos = new THREE.Vector3();
    for (const obj of doc.objects) {
      if (obj.type !== 'LIGHT' || !this.shown(doc, obj) ||obj.hideRender) continue;
      const l = obj.data;
      // A portal only shows the path tracer where the world's light comes in.
      if (l.portal && l.kind === 'AREA') continue;
      const m = worldMatrix(doc, obj);
      pos.setFromMatrixPosition(m);
      const color = new THREE.Color(l.color[0], l.color[1], l.color[2]);
      let light;
      if (l.kind === 'SUN') light = new THREE.DirectionalLight(color, l.energy);
      else if (l.kind === 'SPOT') light = new THREE.SpotLight(color, l.energy / (4 * Math.PI), 0, (l.spotSize * Math.PI) / 360, l.spotBlend, 2);
      else if (l.kind === 'AREA') {
        // A flat lamp shines to its front only, and less to the side: as a wide spot.
        const spread = ((l.spread ?? 180) * Math.PI) / 360;
        light = new THREE.SpotLight(color, (l.energy / Math.PI) * spreadShare({ spread }, 1), 0, Math.max(0.005, Math.min(spread, 0.495 * Math.PI)), 1, 2);
        light.shadow.focus = 0.86;
      }
      else light = new THREE.PointLight(color, l.energy / (4 * Math.PI), 0, 2);
      light.position.copy(pos);
      if (light.target) {
        const dir = new THREE.Vector3(0, 0, -1).transformDirection(m);
        light.target.position.copy(pos).add(dir);
        light.target.updateMatrixWorld();
        this.lightsGroup.add(light.target);
      }
      light.castShadow = l.castShadow !== false;
      if (light.castShadow && light.shadow) {
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.bias = -0.0005;
        if (l.kind === 'SUN') { const s = 15; Object.assign(light.shadow.camera, { left: -s, right: s, top: s, bottom: -s, far: 100 }); }
      }
      light.userData = { data: l, matrix: m, casts: light.castShadow };
      this.lightsGroup.add(light);
    }
  }

  /** Meshes under the mouse, for picking. */
  pickables() {
    const out = [];
    for (const item of this.items.values()) {
      if (!item.group.visible) continue;
      if (item.mesh) out.push(item.mesh);
      if (item.lines) out.push(item.lines);
      if (item.picture) out.push(...item.picture);
    }
    for (const c of this.instanceRoot.children) if (c.userData.objId) out.push(c);
    return out;
  }

  dispose() {
    for (const item of this.items.values()) this.disposeItem(item);
    this.items.clear();
    for (const m of this.pbr.values()) m.dispose();
    for (const b of this.bakes.values()) b.texture.dispose();
    this.solid.dispose();
    this.vertexColored.dispose();
    this.wireMaterial.dispose();
    Object.values(this.helperMaterials).forEach((m) => m.dispose());
    Object.values(this.outlines).forEach((m) => m.dispose());
    this.particleMaterial.dispose();
    this.syncLights(null, false);
  }
}
