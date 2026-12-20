// The modifier stack: non-destructive steps from an object's mesh to what gets drawn and rendered.
import { bevelVerts, decimatePlanar, decimateQuadric, projectOntoMesh } from './meshtools.js';
import {
  addFace, addVert, boundingBox, cloneMesh, closestOnTriangle, compact, createMesh, edgeKey, edgeMap, faceCenter, faceNormal, selectAll, setEdgeMark, triangulateIndices, v3, vertexNormals,
} from './mesh.js';
import { bevelEdges, bisect, mergeByDistance, smoothVerts } from './meshops.js';
import { booleanMesh } from './csg.js';
import { fbm } from './noise.js';
import { MORE_MODIFIERS, applyMoreModifier, bindModifier, cornersOf, invertAffine, mulMatrix, mulPoint } from './modifiers-more.js';
import { bakedOcean } from './oceanbake.js';
import { oceanMesh, quadRemesh, skinMesh, voxelRemesh } from './remesh.js';
import { multiresEvaluate, multiresLevel, multiresTotal } from './multires.js';
import { skinHull } from './skin.js';
import { deformFully, deformsFully } from './moddeform.js';
import { fuller } from './modtables.js';
import { GENERATE } from './modgen.js';
import { mixedKeys } from './shapekeys.js';

/** Every modifier: its name, Korean name, parameters and defaults. The UI builds its panels from this table. */
export const MODIFIERS = {
  SUBSURF: { en: 'Subdivision Surface', ko: '서브디비전 표면', icon: 'mod-subsurf', group: 'generate', props: { levels: { def: 2, min: 0, max: 6, step: 1, int: true }, limitSurface: { def: true } } },
  MIRROR: { en: 'Mirror', ko: '미러', icon: 'mod-mirror', group: 'generate', props: { x: { def: true }, y: { def: false }, z: { def: false }, merge: { def: true }, mergeDistance: { def: 0.001, min: 0, step: 0.001 }, object: { def: null, object: true }, bisect: { def: false }, flip: { def: false } } },
  ARRAY: { en: 'Array', ko: '배열', icon: 'mod-array', group: 'generate', props: { count: { def: 3, min: 1, max: 1000, step: 1, int: true }, offsetX: { def: 2.2, step: 0.1 }, offsetY: { def: 0, step: 0.1 }, offsetZ: { def: 0, step: 0.1 }, fit: { def: 'FIXED_COUNT', options: ['FIXED_COUNT', 'FIT_LENGTH', 'FIT_CURVE'] }, fitLength: { def: 0, min: 0, step: 0.1 }, curve: { def: null, object: 'CURVE' }, object: { def: null, object: true }, merge: { def: false }, mergeDistance: { def: 0.01, min: 0, step: 0.001 } } },
  SOLIDIFY: { en: 'Solidify', ko: '솔리디파이', icon: 'mod-solidify', group: 'generate', props: { thickness: { def: 0.1, step: 0.01 }, offset: { def: -1, min: -1, max: 1, step: 0.1 }, evenThickness: { def: false }, fillRim: { def: true }, onlyRim: { def: false }, flip: { def: false } } },
  BEVEL: { en: 'Bevel', ko: '베벨', icon: 'mod-bevel', group: 'generate', props: { width: { def: 0.1, min: 0, step: 0.01 }, segments: { def: 1, min: 1, max: 32, step: 1, int: true }, profile: { def: 0.5, min: 0, max: 1, step: 0.05 }, affect: { def: 'EDGES', options: ['EDGES', 'VERTICES'] }, angle: { def: 30, min: 0, max: 180, step: 1 } } },
  DECIMATE: { en: 'Decimate', ko: '디시메이트', icon: 'mod-decimate', group: 'generate', props: { mode: { def: 'COLLAPSE', options: ['COLLAPSE', 'PLANAR'] }, ratio: { def: 0.5, min: 0, max: 1, step: 0.05 }, angle: { def: 5, min: 0, max: 180, step: 1 } } },
  BOOLEAN: { en: 'Boolean', ko: '불리언', icon: 'mod-boolean', group: 'generate', props: { operation: { def: 'DIFFERENCE', options: ['DIFFERENCE', 'UNION', 'INTERSECT'] }, object: { def: null, object: 'MESH' }, selfIntersection: { def: false } } },
  SCREW: { en: 'Screw', ko: '스크류', icon: 'mod-screw', group: 'generate', props: { angle: { def: 360, step: 5 }, steps: { def: 16, min: 2, max: 512, step: 1, int: true }, height: { def: 0, step: 0.1 }, axis: { def: 'Z', options: ['X', 'Y', 'Z'] } } },
  WELD: { en: 'Weld', ko: '용접', icon: 'mod-weld', group: 'generate', props: { distance: { def: 0.001, min: 0, step: 0.001 } } },
  WIREFRAME: { en: 'Wireframe', ko: '와이어프레임', icon: 'mod-wire', group: 'generate', props: { thickness: { def: 0.03, min: 0.001, step: 0.005 } } },
  TRIANGULATE: { en: 'Triangulate', ko: '삼각분할', icon: 'mod-tri', group: 'generate', props: {} },
  EDGE_SPLIT: { en: 'Edge Split', ko: '엣지 분할', icon: 'mod-split', group: 'generate', props: { angle: { def: 30, min: 0, max: 180, step: 1 } } },
  BUILD: { en: 'Build', ko: '빌드', icon: 'mod-build', group: 'generate', props: { start: { def: 1, step: 1, int: true }, length: { def: 100, min: 1, step: 1, int: true } } },
  MASK: { en: 'Mask', ko: '마스크', icon: 'mod-mask', group: 'generate', props: { group: { def: '', group: true }, invert: { def: false } } },
  REMESH: { en: 'Remesh', ko: '리메시', icon: 'mod-remesh', group: 'generate', props: { mode: { def: 'VOXEL', options: ['VOXEL', 'BLOCKS', 'SMOOTH', 'SHARP'] }, voxelSize: { def: 0.1, min: 0.005, step: 0.01 }, sharpness: { def: 1, min: 0, max: 2, step: 0.05, when: (m) => m.mode === 'SHARP' }, smooth: { def: true } } },
  MULTIRES: { en: 'Multiresolution', ko: '멀티레졸루션', icon: 'mod-multires', group: 'generate', props: { levels: { def: 1, min: 0, max: 6, step: 1, int: true, limit: multiresTotal }, sculptLevels: { def: null, number: true, min: 0, max: 6, step: 1, int: true, limit: multiresTotal, old: (m) => multiresLevel(m, 'SCULPT') }, renderLevels: { def: null, number: true, min: 0, max: 6, step: 1, int: true, limit: multiresTotal, old: (m) => multiresLevel(m, 'RENDER') }, total: { def: 1, min: 0, max: 6, step: 1, int: true, hidden: true } } },
  SKIN: { en: 'Skin', ko: '스킨', icon: 'mod-skin', group: 'generate', props: { method: { def: 'QUADS', options: ['QUADS', 'SMOOTH'], old: () => 'SMOOTH' }, radius: { def: 0.25, min: 0.001, step: 0.01 }, branchSmoothing: { def: 0, min: 0, max: 1, step: 0.05, when: (m) => m.method !== 'SMOOTH' }, symmetryX: { def: true, when: (m) => m.method !== 'SMOOTH' }, symmetryY: { def: false, when: (m) => m.method !== 'SMOOTH' }, symmetryZ: { def: false, when: (m) => m.method !== 'SMOOTH' }, smoothShade: { def: false, when: (m) => m.method !== 'SMOOTH' }, resolution: { def: 0.08, min: 0.01, step: 0.01, when: (m) => m.method === 'SMOOTH' }, blend: { def: 0.1, min: 0, step: 0.01, when: (m) => m.method === 'SMOOTH' } } },
  OCEAN: { en: 'Ocean', ko: '오션', icon: 'mod-ocean', group: 'generate', props: { resolution: { def: 64, min: 8, max: 512, step: 8, int: true }, size: { def: 50, min: 1, step: 1 }, waveScale: { def: 1, min: 0, step: 0.1 }, windSpeed: { def: 12, min: 0.1, step: 0.5 }, windAngle: { def: 0, step: 5 }, choppiness: { def: 1, min: 0, step: 0.1 }, seed: { def: 1, min: 0, step: 1, int: true }, speed: { def: 1, min: 0, step: 0.1 }, useFoam: { def: false }, foamCoverage: { def: 0, min: -1, max: 1, step: 0.05 }, spectrum: { def: 'PHILLIPS', options: ['PHILLIPS', 'PIERSON_MOSKOWITZ', 'JONSWAP', 'TEXEL_MARSEN_ARSLOE'] }, fetch: { def: 120, min: 0.001, step: 1 }, sharpenPeak: { def: 3.3, min: 1, step: 0.1 }, depth: { def: 200, min: 0.001, step: 1 }, useSpray: { def: false }, invertSpray: { def: false }, frameStart: { def: 1, step: 1, int: true }, frameEnd: { def: 250, step: 1, int: true }, foamFade: { def: 0.98, min: 0, step: 0.01 } } },
  DISPLACE: { en: 'Displace', ko: '변위', icon: 'mod-displace', group: 'deform', props: { strength: { def: 0.3, step: 0.05 }, scale: { def: 2, min: 0.01, step: 0.1 }, midlevel: { def: 0.5, min: 0, max: 1, step: 0.05 } } },
  WAVE: { en: 'Wave', ko: '웨이브', icon: 'mod-wave', group: 'deform', props: { height: { def: 0.2, step: 0.05 }, width: { def: 1.5, min: 0.01, step: 0.1 }, speed: { def: 0.25, step: 0.05 } } },
  SMOOTH: { en: 'Smooth', ko: '스무스', icon: 'mod-smooth', group: 'deform', props: { factor: { def: 0.5, min: -2, max: 2, step: 0.05 }, iterations: { def: 3, min: 0, max: 100, step: 1, int: true } } },
  SIMPLE_DEFORM: { en: 'Simple Deform', ko: '간단 변형', icon: 'mod-deform', group: 'deform', props: { mode: { def: 'TWIST', options: ['TWIST', 'BEND', 'TAPER', 'STRETCH'] }, angle: { def: 45, step: 5 }, factor: { def: 0.5, step: 0.05 }, axis: { def: 'Z', options: ['X', 'Y', 'Z'] } } },
  CAST: { en: 'Cast', ko: '캐스트', icon: 'mod-cast', group: 'deform', props: { factor: { def: 0.5, min: -2, max: 2, step: 0.05 }, radius: { def: 0, min: 0, step: 0.1 } } },
  SHRINKWRAP: { en: 'Shrinkwrap', ko: '슈링크랩', icon: 'mod-shrink', group: 'deform', props: { object: { def: null, object: 'MESH' }, offset: { def: 0, step: 0.01 }, mode: { def: 'NEAREST_SURFACE', options: ['NEAREST_SURFACE', 'NEAREST_VERTEX', 'PROJECT'] }, axis: { def: 'Z', options: ['X', 'Y', 'Z'] }, positive: { def: true }, negative: { def: true } } },
  LATTICE: { en: 'Lattice', ko: '래티스', icon: 'mod-lattice', group: 'deform', props: { object: { def: null, object: 'LATTICE' } } },
  ARMATURE: { en: 'Armature', ko: '아마추어', icon: 'mod-armature', group: 'deform', props: { object: { def: null, object: 'ARMATURE' } } },
  VOLUME_TO_MESH: { en: 'Volume to Mesh', ko: '볼륨을 메시로', icon: 'mod-remesh', group: 'generate', props: { object: { def: null, object: 'VOLUME' }, gridName: { def: 'density' }, resolutionMode: { def: 'GRID', options: ['GRID', 'VOXEL_AMOUNT', 'VOXEL_SIZE'] }, voxelAmount: { def: 32, min: 1, max: 400, step: 1, int: true, when: (m) => m.resolutionMode === 'VOXEL_AMOUNT' }, voxelSize: { def: 0.1, min: 0.001, step: 0.01, when: (m) => m.resolutionMode === 'VOXEL_SIZE' }, threshold: { def: 0.1, step: 0.05 }, adaptivity: { def: 0, min: 0, max: 1, step: 0.05 }, smoothShade: { def: false } } },
  MESH_TO_VOLUME: { en: 'Mesh to Volume', ko: '메시를 볼륨으로', icon: 'mod-remesh', group: 'generate', on: 'VOLUME', props: { object: { def: null, object: 'MESH' }, density: { def: 1, min: 0, step: 0.1 }, interiorBand: { def: 0.2, min: 0, step: 0.05 }, resolutionMode: { def: 'VOXEL_AMOUNT', options: ['VOXEL_AMOUNT', 'VOXEL_SIZE'] }, voxelAmount: { def: 32, min: 1, max: 400, step: 1, int: true, when: (m) => m.resolutionMode === 'VOXEL_AMOUNT' }, voxelSize: { def: 0.1, min: 0.001, step: 0.01, when: (m) => m.resolutionMode === 'VOXEL_SIZE' } } },
  VOLUME_DISPLACE: { en: 'Volume Displace', ko: '볼륨 변위', icon: 'mod-displace', group: 'deform', on: 'VOLUME', props: { texture: { def: '', texture: true }, strength: { def: 0.5, step: 0.05 }, scale: { def: 2, min: 0.01, step: 0.1, when: (m) => !m.texture }, midlevel: { def: 0.5, step: 0.05 }, midlevelY: { def: 0.5, step: 0.05, old: (m) => m.midlevel }, midlevelZ: { def: 0.5, step: 0.05, old: (m) => m.midlevel }, sampleRadius: { def: 1, min: 0, step: 0.1 }, mapMode: { def: 'LOCAL', options: ['LOCAL', 'GLOBAL', 'OBJECT'] }, object: { def: null, object: true, when: (m) => m.mapMode === 'OBJECT' } } },
  NODES: { en: 'Geometry Nodes', ko: '지오메트리 노드', icon: 'mod-nodes', group: 'generate', props: {} },
  ...MORE_MODIFIERS,
};
fuller(MODIFIERS);
// Any modifier that only moves vertices (or changes what they carry) can be held to a vertex group.
const LIMITED = new Set([...Object.keys(MODIFIERS).filter((k) => MODIFIERS[k].group === 'deform' && !MODIFIERS[k].on), 'WEIGHTED_NORMAL', 'NORMAL_EDIT']);
// These hold themselves to the group, unless they are from before.
const OWN_GROUP = new Set(['NORMAL_EDIT', 'WEIGHTED_NORMAL']);
const HELD = { vertexGroup: { def: '', group: true }, invertGroup: { def: false } };
for (const k of LIMITED) MODIFIERS[k] = { ...MODIFIERS[k], props: { ...MODIFIERS[k].props, ...HELD }, ...(MODIFIERS[k].old ? { old: { ...MODIFIERS[k].old, ...HELD } } : {}) };
/** Where a modifier stands in the Add menu. */
export const MODIFIER_GROUPS = [['modify', 'Edit', '편집'], ['generate', 'Generate', '생성'], ['deform', 'Deform', '변형']];

export function createModifier(type, name) {
  const spec = MODIFIERS[type];
  if (!spec) throw new Error(`Unknown modifier: ${type}`);
  const mod = { type, name: name ?? spec.en, show: true, showRender: true };
  if (spec.old) mod.full = true;
  for (const [key, prop] of Object.entries(spec.props)) mod[key] = structuredClone(prop.def);
  return mod;
}

/** Gives a modifier from before it had all its settings the rest of them, set so that it changes as little as can be. */
export function renewModifier(mod) {
  const spec = MODIFIERS[mod.type];
  if (!spec?.old || mod.full) return false;
  mod.full = true;
  spec.renew?.(mod);
  for (const [key, prop] of Object.entries(spec.props)) mod[key] ??= structuredClone(prop.def);
  return true;
}

// ─────────────── subdivision

/** One Catmull-Clark step; boundary edges stay on their curve and UVs subdivide with the faces. */
export function catmullClark(mesh) {
  const edges = edgeMap(mesh);
  const faceCenters = mesh.faces.map((face) => faceCenter(mesh, face));
  const verts = [];
  const faceIdx = [];
  for (const c of faceCenters) { faceIdx.push(verts.length); verts.push(c); }
  const edgeIdx = new Map();
  const creases = mesh.marks?.crease ?? {};
  for (const [key, e] of edges) {
    const mid = v3.lerp(mesh.verts[e.a], mesh.verts[e.b], 0.5);
    let p = mid;
    if (e.faces.length === 2) {
      const c = v3.lerp(faceCenters[e.faces[0]], faceCenters[e.faces[1]], 0.5);
      // A creased edge stays on its line: between the smooth point and the edge's midpoint, by its crease value.
      p = v3.lerp(v3.lerp(mid, c, 0.5), mid, creases[key] ?? 0);
    }
    edgeIdx.set(key, verts.length);
    verts.push(p);
  }
  const adjFaces = mesh.verts.map(() => []);
  const adjEdges = mesh.verts.map(() => []);
  mesh.faces.forEach((face, f) => { for (const i of face) adjFaces[i].push(f); });
  for (const e of edges.values()) { adjEdges[e.a].push(e); adjEdges[e.b].push(e); }
  const vertIdx = mesh.verts.map((v, i) => {
    const boundary = adjEdges[i].filter((e) => e.faces.length < 2);
    let p;
    if (boundary.length >= 2) {
      // On a boundary: the cubic curve rule along its two boundary edges.
      const [o1, o2] = [boundary[0], boundary[1]].map((e) => mesh.verts[e.a === i ? e.b : e.a]);
      p = v3.add(v3.mul(v, 0.75), v3.mul(v3.add(o1, o2), 0.125));
    } else if (adjFaces[i].length === 0) p = v;
    else {
      const n = adjFaces[i].length;
      let F = [0, 0, 0];
      for (const f of adjFaces[i]) F = v3.add(F, faceCenters[f]);
      F = v3.mul(F, 1 / n);
      let R = [0, 0, 0];
      for (const e of adjEdges[i]) R = v3.add(R, v3.lerp(mesh.verts[e.a], mesh.verts[e.b], 0.5));
      R = v3.mul(R, 1 / adjEdges[i].length);
      p = v3.mul(v3.add(v3.add(F, v3.mul(R, 2)), v3.mul(v, n - 3)), 1 / n);
      // Three or more creased edges pin a corner; two make a crease line the vertex slides along.
      const creased = adjEdges[i].filter((e) => creases[edgeKey(e.a, e.b)] > 0);
      if (creased.length >= 2) {
        const amount = creased.reduce((s, e) => s + creases[edgeKey(e.a, e.b)], 0) / creased.length;
        let sharp = v;
        if (creased.length === 2) {
          const [o1, o2] = creased.map((e) => mesh.verts[e.a === i ? e.b : e.a]);
          sharp = v3.add(v3.mul(v, 0.75), v3.mul(v3.add(o1, o2), 0.125));
        }
        p = v3.lerp(p, sharp, amount);
      }
    }
    verts.push(p);
    return verts.length - 1;
  });
  const faces = [];
  const uvs = mesh.uvs ? [] : null;
  const faceMat = mesh.faceMat ? [] : null;
  mesh.faces.forEach((face, f) => {
    const n = face.length;
    const uv = mesh.uvs?.[f];
    let center = null;
    if (uv) { center = [0, 0]; for (const t of uv) { center[0] += t[0] / n; center[1] += t[1] / n; } }
    for (let i = 0; i < n; i++) {
      const [p, v, q] = [face[(i + n - 1) % n], face[i], face[(i + 1) % n]];
      faces.push([vertIdx[v], edgeIdx.get(edgeKey(v, q)), faceIdx[f], edgeIdx.get(edgeKey(p, v))]);
      if (uvs) {
        if (uv) {
          const [up, ui, uq] = [uv[(i + n - 1) % n], uv[i], uv[(i + 1) % n]];
          uvs.push([ui, [(ui[0] + uq[0]) / 2, (ui[1] + uq[1]) / 2], center, [(up[0] + ui[0]) / 2, (up[1] + ui[1]) / 2]]);
        } else uvs.push(null);
      }
      if (faceMat) faceMat.push(mesh.faceMat[f] ?? 0);
    }
  });
  const out = createMesh(verts, faces, { uvs, faceMat, smooth: mesh.smooth });
  // A partial crease fades level by level (a full one stays); seams and sharp edges just carry over to both halves.
  for (const kind of Object.keys(mesh.marks ?? {})) {
    for (const [key, value] of Object.entries(mesh.marks[kind])) {
      const m = edgeIdx.get(key);
      if (m == null) continue;
      const [a, b] = key.split('_').map(Number);
      const next = kind === 'crease' ? (value >= 1 ? 1 : Math.max(0, value - 0.25)) : value;
      if (!next) continue;
      setEdgeMark(out, kind, vertIdx[a], m, next);
      setEdgeMark(out, kind, m, vertIdx[b], next);
    }
  }
  // Loose edges carry over, split at their midpoints.
  for (const [a, b] of mesh.loose ?? []) {
    const m = edgeIdx.get(edgeKey(a, b));
    if (m == null) continue;
    out.loose.push([vertIdx[a], m], [m, vertIdx[b]]);
  }
  return out;
}

// ─────────────── the individual modifiers

function mirrorMesh(mesh, axis, merge, distance) {
  const out = cloneMesh(mesh);
  const n = mesh.verts.length;
  // Vertices on the plane meet their copy there.
  if (merge) for (const v of out.verts) if (Math.abs(v[axis]) <= distance) v[axis] = 0;
  const base = out.verts.length;
  for (let i = 0; i < n; i++) {
    const v = [...out.verts[i]];
    v[axis] = -v[axis];
    addVert(out, v, i);
  }
  mesh.faces.forEach((face, f) => {
    const g = addFace(out, [...face].reverse().map((i) => i + base), f);
    if (out.uvs && mesh.uvs?.[f]) out.uvs[g] = [...mesh.uvs[f]].reverse().map((t) => [...t]);
  });
  for (const [a, b] of mesh.loose ?? []) out.loose.push([a + base, b + base]);
  if (merge) mergeByDistance(out, Math.max(distance, 1e-6), true);
  return out;
}

/** Copies in a row. With `step` (an object's matrix) each copy also turns, scales and moves by it from the one before. */
function arrayMesh(mesh, count, offset, step = null) {
  const out = cloneMesh(mesh);
  const n = mesh.verts.length;
  const each = step ? mulMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...offset, 1], step) : null;
  let place = each;
  for (let c = 1; c < count; c++) {
    const base = out.verts.length;
    for (let i = 0; i < n; i++) addVert(out, each ? mulPoint(place, mesh.verts[i]) : v3.add(mesh.verts[i], v3.mul(offset, c)), i);
    if (each) place = mulMatrix(place, each);
    mesh.faces.forEach((face, f) => {
      const g = addFace(out, face.map((i) => i + base), f);
      if (out.uvs && mesh.uvs?.[f]) out.uvs[g] = mesh.uvs[f].map((t) => [...t]);
    });
    for (const [a, b] of mesh.loose ?? []) out.loose.push([a + base, b + base]);
  }
  return out;
}

/** Offset −1 keeps the surface and thickens inwards, 1 outwards, 0 to both sides. */
function solidifyMesh(mesh, { thickness, offset = -1, evenThickness = false, fillRim = true, onlyRim = false, flip = false }) {
  const out = cloneMesh(mesh);
  const normals = vertexNormals(mesh);
  const n = mesh.verts.length;
  if (evenThickness) {
    // Further at a corner, so that the walls measure the same: one over the mean cosine to the faces around.
    const sum = normals.map(() => [0, 0]);
    mesh.faces.forEach((face) => { const fn = faceNormal(mesh, face); for (const i of face) { sum[i][0] += Math.max(0.1, v3.dot(fn, normals[i])); sum[i][1]++; } });
    normals.forEach((v, i) => { if (sum[i][1]) normals[i] = v3.mul(v, sum[i][1] / sum[i][0]); });
  }
  const [top, bottom] = [(thickness * (offset + 1)) / 2, (thickness * (offset - 1)) / 2];
  for (let i = 0; i < n; i++) addVert(out, v3.add(mesh.verts[i], v3.mul(normals[i], bottom)), i);
  if (top) for (let i = 0; i < n; i++) out.verts[i] = v3.add(mesh.verts[i], v3.mul(normals[i], top));
  if (!onlyRim) mesh.faces.forEach((face, f) => addFace(out, [...face].reverse().map((i) => i + n), f));
  if (!fillRim) return flip ? flipAll(out) : out;
  const edges = edgeMap(mesh);
  mesh.faces.forEach((face, f) => {
    for (let i = 0; i < face.length; i++) {
      const [a, b] = [face[i], face[(i + 1) % face.length]];
      if (edges.get(edgeKey(a, b)).faces.length === 1) addFace(out, [b, a, a + n, b + n], f);
    }
  });
  return flip ? flipAll(onlyRim ? compact(out) : out) : onlyRim ? compact(out) : out;
}
const flipAll = (mesh) => { mesh.faces = mesh.faces.map((f) => [...f].reverse()); if (mesh.uvs) mesh.uvs = mesh.uvs.map((f) => f && [...f].reverse()); return mesh; };

/** Shortest edges first, each vertex once per round, until the face count reaches the ratio. */
export function decimateMesh(mesh, ratio) {
  const out = cloneMesh(mesh);
  const target = Math.max(4, Math.floor(mesh.faces.length * ratio));
  for (let round = 0; round < 64 && out.faces.length > target; round++) {
    const edges = [...edgeMap(out).values()].map((e) => ({ ...e, len: v3.dist(out.verts[e.a], out.verts[e.b]) })).sort((p, q) => p.len - q.len);
    const map = new Int32Array(out.verts.length).map((_, i) => i);
    const used = new Set();
    let removedFaces = 0;
    const need = out.faces.length - target;
    for (const e of edges) {
      if (removedFaces >= need) break;
      if (used.has(e.a) || used.has(e.b)) continue;
      used.add(e.a);
      used.add(e.b);
      out.verts[e.a] = v3.lerp(out.verts[e.a], out.verts[e.b], 0.5);
      map[e.b] = e.a;
      removedFaces += Math.max(1, e.faces.length);
    }
    if (!removedFaces) break;
    out.faces = out.faces.map((face) => {
      const list = [];
      for (const i of face) { const t = map[i]; if (list.at(-1) !== t) list.push(t); }
      while (list.length > 1 && list[0] === list.at(-1)) list.pop();
      return list;
    }).filter((face) => new Set(face).size >= 3);
    out.uvs = null;
    out.faceMat = null;
    compact(out);
  }
  return out;
}

function screwMesh(mesh, { angle, steps, height, axis }) {
  const k = axis === 'X' ? [1, 0, 0] : axis === 'Y' ? [0, 1, 0] : [0, 0, 1];
  const rotate = (p, a) => {
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    return v3.add(v3.add(v3.mul(p, cos), v3.mul(v3.cross(k, p), sin)), v3.mul(k, v3.dot(k, p) * (1 - cos)));
  };
  const edges = [...edgeMap(mesh).values()].map((e) => [e.a, e.b]);
  const n = mesh.verts.length;
  const out = createMesh([], [], { smooth: mesh.smooth });
  const closed = Math.abs(Math.abs(angle) - 360) < 1e-6 && Math.abs(height) < 1e-9;
  const rings = closed ? steps : steps + 1;
  for (let s = 0; s < rings; s++) {
    const t = s / steps;
    for (const v of mesh.verts) out.verts.push(v3.add(rotate(v, (angle * Math.PI / 180) * t), v3.mul(k, height * t)));
  }
  for (let s = 0; s < steps; s++) {
    const [p, q] = [s * n, ((s + 1) % rings) * n];
    for (const [a, b] of edges) out.faces.push([a + p, b + p, b + q, a + q]);
  }
  return out;
}

/**
 * Blender's wireframe: each vertex splits into one pushed out and one pushed in along its normal, each face corner gets a point inset on the
 * face, and every side of every face becomes two quads between them. A side with no face beyond it is closed off.
 */
function wireframeMesh(mesh, thickness) {
  const normals = vertexNormals(mesh);
  const half = thickness / 2;
  const out = createMesh([], []);
  const base = mesh.verts.length;
  mesh.verts.forEach((v, i) => out.verts.push(v3.add(v, v3.mul(normals[i], half))));
  mesh.verts.forEach((v, i) => out.verts.push(v3.sub(v, v3.mul(normals[i], half))));
  const pos = (v) => v;
  const neg = (v) => v + base;
  for (const face of mesh.faces) {
    const n = face.length;
    const corners = face.map((v, i) => {
      const toPrev = v3.norm(v3.sub(mesh.verts[face[(i + n - 1) % n]], mesh.verts[v]));
      const toNext = v3.norm(v3.sub(mesh.verts[face[(i + 1) % n]], mesh.verts[v]));
      const between = v3.add(toPrev, toNext);
      const length = v3.len(between);
      const sinHalf = Math.max(0.05, Math.sqrt(Math.max(0, (1 - v3.dot(toPrev, toNext)) / 2)));
      out.verts.push(length > 1e-9 ? v3.add(mesh.verts[v], v3.mul(between, half / sinHalf / length)) : [...mesh.verts[v]]);
      return out.verts.length - 1;
    });
    face.forEach((v, i) => {
      const j = (i + 1) % n;
      out.faces.push([pos(v), pos(face[j]), corners[j], corners[i]]);
      out.faces.push([neg(face[j]), neg(v), corners[i], corners[j]]);
    });
  }
  for (const e of edgeMap(mesh).values()) if (e.faces.length === 1) out.faces.push([pos(e.a), neg(e.a), neg(e.b), pos(e.b)]);
  return out;
}

/**
 * Moves each vertex of an all-quad mesh to where endless subdivision would take it, as Blender's "use limit surface" does. Vertices on a
 * crease stay: a crease changes the rule and only the plain surface is computed here.
 */
export function toLimitSurface(mesh) {
  const creased = new Set();
  for (const key of Object.keys(mesh.marks?.crease ?? {})) for (const v of key.split('_')) creased.add(Number(v));
  const edgeOthers = mesh.verts.map(() => []);
  const diagonal = mesh.verts.map(() => []);
  const boundary = mesh.verts.map(() => []);
  for (const e of edgeMap(mesh).values()) {
    edgeOthers[e.a].push(e.b);
    edgeOthers[e.b].push(e.a);
    if (e.faces.length === 1) { boundary[e.a].push(e.b); boundary[e.b].push(e.a); }
  }
  for (const face of mesh.faces) if (face.length === 4) face.forEach((v, i) => diagonal[v].push(face[(i + 2) % 4]));
  const out = cloneMesh(mesh);
  out.verts = mesh.verts.map((v, i) => {
    if (creased.has(i)) return v;
    const sumOf = (list) => list.reduce((c, u) => v3.add(c, mesh.verts[u]), [0, 0, 0]);
    if (boundary[i].length) {
      // A corner of an open sheet stays; along a border the curve's own rule applies.
      if (boundary[i].length !== 2 || diagonal[i].length < 2) return v;
      return v3.mul(v3.add(v3.mul(v, 4), sumOf(boundary[i])), 1 / 6);
    }
    const n = edgeOthers[i].length;
    if (n < 3 || diagonal[i].length !== n) return v;
    return v3.mul(v3.add(v3.add(v3.mul(v, n * n), v3.mul(sumOf(edgeOthers[i]), 4)), sumOf(diagonal[i])), 1 / (n * (n + 5)));
  });
  return out;
}

function simpleDeform(mesh, { mode, angle, factor, axis }) {
  const out = cloneMesh(mesh);
  const k = axis === 'X' ? 0 : axis === 'Y' ? 1 : 2;
  const [u, w] = k === 0 ? [1, 2] : k === 1 ? [2, 0] : [0, 1];
  const box = boundingBox(mesh.verts);
  const size = box.max[k] - box.min[k] || 1;
  const rad = (angle * Math.PI) / 180;
  out.verts = mesh.verts.map((v) => {
    const t = (v[k] - box.min[k]) / size - 0.5;
    const p = [...v];
    if (mode === 'TWIST') {
      const a = rad * t;
      p[u] = v[u] * Math.cos(a) - v[w] * Math.sin(a);
      p[w] = v[u] * Math.sin(a) + v[w] * Math.cos(a);
    } else if (mode === 'BEND') {
      if (Math.abs(rad) > 1e-6) {
        const a = rad * t;
        const r = size / rad;
        p[u] = v[u] + r * (1 - Math.cos(a));
        p[k] = r * Math.sin(a);
      }
    } else if (mode === 'TAPER') {
      const s = 1 + factor * (t + 0.5);
      p[u] = v[u] * s;
      p[w] = v[w] * s;
    } else if (mode === 'STRETCH') {
      const s = 1 + factor;
      const side = 1 / Math.sqrt(Math.max(0.01, s));
      p[k] = v[k] * s;
      p[u] = v[u] * side;
      p[w] = v[w] * side;
    }
    return p;
  });
  return out;
}

/** Splits vertices along edges sharper than `angle`: each smooth patch of faces gets its own copy. */
function edgeSplit(mesh, angle) {
  const out = cloneMesh(mesh);
  const edges = edgeMap(mesh);
  const limit = (angle * Math.PI) / 180;
  const sharp = new Set();
  for (const [key, e] of edges) {
    if (e.faces.length !== 2) { sharp.add(key); continue; }
    const dot = v3.dot(faceNormal(mesh, mesh.faces[e.faces[0]]), faceNormal(mesh, mesh.faces[e.faces[1]]));
    if (Math.acos(Math.max(-1, Math.min(1, dot))) > limit) sharp.add(key);
  }
  const faceSets = mesh.verts.map(() => []);
  mesh.faces.forEach((face, f) => { for (const i of face) faceSets[i].push(f); });
  mesh.verts.forEach((_, v) => {
    const list = faceSets[v];
    const seen = new Set();
    let first = true;
    for (const start of list) {
      if (seen.has(start)) continue;
      const patch = [start];
      seen.add(start);
      for (let k = 0; k < patch.length; k++) {
        const face = mesh.faces[patch[k]];
        const i = face.indexOf(v);
        for (const u of [face[(i + 1) % face.length], face[(i + face.length - 1) % face.length]]) {
          const key = edgeKey(v, u);
          if (sharp.has(key)) continue;
          for (const g of edges.get(key).faces) if (!seen.has(g)) { seen.add(g); patch.push(g); }
        }
      }
      if (first) { first = false; continue; }
      const copy = addVert(out, [...mesh.verts[v]], v);
      for (const f of patch) out.faces[f] = out.faces[f].map((i) => (i === v ? copy : i));
    }
  });
  return out;
}

function shrinkwrap(mesh, target, offset) {
  const out = cloneMesh(mesh);
  if (!target?.verts?.length) return out;
  const tris = triangulateIndices(target).map((t) => t.map((i) => target.verts[i]));
  if (!tris.length) return out;
  const normalOf = tris.map(([a, b, c]) => v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))));
  // A coarse grid of triangles keeps this usable on dense targets.
  const box = boundingBox(target.verts);
  const longest = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) || 1;
  const cell = longest / Math.max(1, Math.min(32, Math.ceil(Math.cbrt(tris.length))));
  const cellOf = (x, k) => Math.floor((x - box.min[k]) / cell);
  const grid = new Map();
  tris.forEach(([a, b, c], t) => {
    const lo = [0, 1, 2].map((k) => cellOf(Math.min(a[k], b[k], c[k]), k));
    const hi = [0, 1, 2].map((k) => cellOf(Math.max(a[k], b[k], c[k]), k));
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) {
      const key = `${i},${j},${k}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(t);
    }
  });
  const steps = Math.ceil(longest / cell) + 3;
  out.verts = mesh.verts.map((v) => {
    let best = null;
    let dist = Infinity;
    let bestT = 0;
    const home = [0, 1, 2].map((k) => cellOf(v[k], k));
    // Rings of cells outward: stop once the next ring cannot hold anything nearer.
    for (let r = 0; r <= steps; r++) {
      if (best && (r - 1) * cell > dist) break;
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) for (let k = -r; k <= r; k++) {
        if (Math.max(Math.abs(i), Math.abs(j), Math.abs(k)) !== r) continue;
        for (const t of grid.get(`${home[0] + i},${home[1] + j},${home[2] + k}`) ?? []) {
          const [a, b, c] = tris[t];
          const q = closestOnTriangle(v, a, b, c);
          const d = v3.dist(v, q);
          if (d < dist) { dist = d; best = q; bestT = t; }
        }
      }
    }
    return best ? v3.add(best, v3.mul(normalOf[bestT], offset)) : v;
  });
  return out;
}

const cardinal = (t, k) => [k * (-t * t * t + 2 * t * t - t), (2 - k) * t * t * t + (k - 3) * t * t + 1, (k - 2) * t * t * t + (3 - 2 * k) * t * t + k * t, k * (t * t * t - t * t)];
/** How four points in a row share what lies between the middle two, by the lattice's kind of interpolation. */
const LATTICE_WEIGHTS = {
  KEY_LINEAR: (t) => [0, 1 - t, t, 0],
  KEY_CARDINAL: (t) => cardinal(t, 0.71),
  KEY_CATMULL_ROM: (t) => cardinal(t, 0.5),
  KEY_BSPLINE: (t) => [(1 - t) ** 3 / 6, (t * t * t) / 2 - t * t + 2 / 3, (1 + 3 * (t + t * t - t * t * t)) / 6, (t * t * t) / 6],
};

/** A lattice with a kind of interpolation along each side: it also moves what lies outside it, as its outermost points do. */
function latticeBend(mesh, { res, rest, points, kinds }) {
  const out = cloneMesh(mesh);
  const strides = [1, res[0], res[0] * res[1]];
  const origin = rest[0];
  // One step along each side. A side of one point has none and stays out of it, so any way across the others will do.
  const steps = res.map((n, a) => (n > 1 ? v3.sub(rest[strides[a]], origin) : null));
  const known = steps.filter(Boolean);
  if (!known.length) return out;
  if (known.length === 1) known.push(v3.cross(known[0], Math.abs(known[0][0]) < 0.9 * v3.len(known[0]) ? [1, 0, 0] : [0, 1, 0]));
  if (known.length === 2) known.push(v3.cross(known[0], known[1]));
  const spare = known.slice(steps.filter(Boolean).length);
  const [x, y, z] = steps.map((s) => s ?? spare.shift());
  const det = v3.dot(x, v3.cross(y, z));
  if (Math.abs(det) < 1e-30) return out;
  const inverse = [v3.cross(y, z), v3.cross(z, x), v3.cross(x, y)].map((row) => v3.mul(row, 1 / det));
  const moves = points.map((p, i) => v3.sub(p, rest[i]));
  const weigh = kinds.map((kind) => LATTICE_WEIGHTS[kind] ?? LATTICE_WEIGHTS.KEY_BSPLINE);
  out.verts = mesh.verts.map((v) => {
    const from = v3.sub(v, origin);
    const sides = res.map((n, a) => {
      if (n < 2) return [[0, 1]];
      const at = v3.dot(from, inverse[a]);
      const low = Math.floor(at);
      return weigh[a](at - low).map((w, k) => [Math.max(0, Math.min(n - 1, low - 1 + k)) * strides[a], w]);
    });
    const p = [v[0], v[1], v[2]];
    for (const [k, c] of sides[2]) for (const [j, b] of sides[1]) for (const [i, a] of sides[0]) {
      const w = a * b * c;
      if (!w) continue;
      const m = moves[i + j + k];
      p[0] += m[0] * w; p[1] += m[1] * w; p[2] += m[2] * w;
    }
    return p;
  });
  return out;
}

/** Lattice deformation; `lattice`: { res: [u,v,w], rest: points, points: moved points, kinds? } in the mesh's space. Without `kinds`: trilinear, and only inside it. */
export function latticeDeform(mesh, lattice) {
  if (lattice.kinds) return latticeBend(mesh, lattice);
  const out = cloneMesh(mesh);
  const [nu, nv, nw] = lattice.res;
  const at = (i, j, k) => i + j * nu + k * nu * nv;
  const box = boundingBox(lattice.rest);
  const size = [0, 1, 2].map((a) => box.max[a] - box.min[a] || 1);
  out.verts = mesh.verts.map((v) => {
    const q = [0, 1, 2].map((a) => (v[a] - box.min[a]) / size[a]);
    if (q.some((x) => x < 0 || x > 1)) return v;
    const [fu, fv, fw] = [q[0] * (nu - 1), q[1] * (nv - 1), q[2] * (nw - 1)];
    const [iu, iv, iw] = [Math.min(nu - 2, Math.floor(fu)), Math.min(nv - 2, Math.floor(fv)), Math.min(nw - 2, Math.floor(fw))];
    const [tu, tv, tw] = [fu - iu, fv - iv, fw - iw];
    let offset = [0, 0, 0];
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
      const w = (a ? tu : 1 - tu) * (b ? tv : 1 - tv) * (c ? tw : 1 - tw);
      const i = at(iu + a, iv + b, iw + c);
      offset = v3.add(offset, v3.mul(v3.sub(lattice.points[i], lattice.rest[i]), w));
    }
    return v3.add(v, offset);
  });
  return out;
}

/** Runs one modifier. `ctx` supplies what a modifier needs from the scene: frame, other meshes, armature, node evaluator. */
export function applyModifier(mesh, mod, ctx = {}) {
  if (deformsFully(mod)) return deformFully(mesh, mod, ctx);
  if (mod.full && GENERATE[mod.type]) { const made = GENERATE[mod.type](mesh, mod, ctx); return made === mesh ? cloneMesh(mesh) : made; }
  const out = runModifier(mesh, mod, ctx);
  if (!mod.vertexGroup || !LIMITED.has(mod.type) || (mod.full && OWN_GROUP.has(mod.type)) || mod.type === 'LAPLACIANDEFORM' || out.verts.length !== mesh.verts.length) return out;
  // Held to a vertex group: its weight is how much of the result each vertex takes. A group that is not there changes nothing.
  const w = mesh.vgroups?.find((g) => g.name === mod.vertexGroup)?.w;
  if (!w) return out;
  const part = (i) => (mod.invertGroup ? 1 - (w[i] ?? 0) : w[i] ?? 0);
  out.verts = out.verts.map((v, i) => v3.lerp(mesh.verts[i], v, part(i)));
  if (MODIFIERS[mod.type].group === 'modify') {
    const before = cornersOf(mesh);
    out.cornerNormals = out.cornerNormals?.map((face, f) => face.map((n, k) => v3.norm(v3.lerp(before[f][k], n, part(mesh.faces[f][k])))));
  }
  return out;
}

function runModifier(mesh, mod, ctx) {
  if (MORE_MODIFIERS[mod.type]) return applyMoreModifier(mesh, mod, ctx);
  switch (mod.type) {
    case 'SUBSURF': {
      let out = mesh;
      for (let i = 0; i < Math.min(mod.levels, 6); i++) out = catmullClark(out);
      if (out === mesh) return cloneMesh(mesh);
      return mod.limitSurface === false ? out : toLimitSurface(out);
    }
    case 'MIRROR': {
      // With a mirror object the planes are its own: the mesh goes into its space and back.
      const there = mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
      const back = there && invertAffine(there);
      let out = mesh;
      if (back) { out = cloneMesh(mesh); out.verts = mesh.verts.map((v) => mulPoint(back, v)); }
      [mod.x, mod.y, mod.z].forEach((on, axis) => {
        if (!on) return;
        if (mod.bisect) {
          if (out === mesh) out = cloneMesh(mesh);
          const normal = [0, 0, 0];
          normal[axis] = 1;
          bisect(out, [0, 0, 0], normal, { clear: mod.flip ? 'OUTER' : 'INNER' });
        }
        out = mirrorMesh(out, axis, mod.merge, mod.mergeDistance);
      });
      if (back) out.verts = out.verts.map((v) => mulPoint(there, v));
      return out;
    }
    case 'ARRAY': {
      const offset = [mod.offsetX, mod.offsetY, mod.offsetZ];
      let count = mod.count;
      if (mod.fit === 'FIT_LENGTH') count = Math.max(1, Math.min(1000, Math.floor(mod.fitLength / (v3.len(offset) || 1) + 1e-6) + 1));
      if (mod.fit === 'FIT_CURVE') { const c = mod.curve != null ? ctx.curveInLocal?.(mod.curve) : null; if (c) { const path = c.cyclic ? [...c.points, c.points[0]] : c.points; count = Math.max(1, Math.min(1000, Math.floor(path.slice(1).reduce((s, p, i) => s + v3.dist(p, path[i]), 0) / (v3.len(offset) || 1) + 1e-6))); } }
      const step = mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
      const out = arrayMesh(mesh, count, offset, step);
      if (mod.merge) mergeByDistance(out, Math.max(mod.mergeDistance ?? 0.01, 1e-6), true);
      return out;
    }
    case 'SOLIDIFY': return solidifyMesh(mesh, mod);
    case 'BEVEL': {
      const out = cloneMesh(mesh);
      out.selMode = 'vert';
      // Only edges sharper than the limit angle.
      const edges = edgeMap(out);
      const limit = (mod.angle * Math.PI) / 180;
      const sharpVerts = new Set();
      for (const e of edges.values()) {
        if (e.faces.length !== 2) continue;
        const dot = v3.dot(faceNormal(out, out.faces[e.faces[0]]), faceNormal(out, out.faces[e.faces[1]]));
        if (Math.acos(Math.max(-1, Math.min(1, dot))) >= limit) { sharpVerts.add(e.a); sharpVerts.add(e.b); }
      }
      out.selV = [...sharpVerts];
      if (mod.affect === 'VERTICES') bevelVerts(out, mod.width);
      else bevelEdges(out, mod.width, { segments: mod.segments ?? 1, profile: mod.profile ?? 0.5 });
      out.selV = [];
      out.selF = [];
      return out;
    }
    case 'DECIMATE': return mod.mode === 'PLANAR' ? decimatePlanar(mesh, mod.angle ?? 5) : decimateQuadric(mesh, mod.ratio);
    case 'BOOLEAN': {
      const other = mod.object != null ? ctx.meshInLocal?.(mod.object) : null;
      if (!other || !other.faces.length || !mesh.faces.length) return cloneMesh(mesh);
      const out = booleanMesh(mesh, other, mod.operation, { self: Boolean(mod.selfIntersection), slots: ctx.slots });
      out.smooth = mesh.smooth;
      return out;
    }
    case 'SCREW': return screwMesh(mesh, mod);
    case 'WELD': {
      const out = cloneMesh(mesh);
      mergeByDistance(out, mod.distance, true);
      return out;
    }
    case 'WIREFRAME': return wireframeMesh(mesh, mod.thickness);
    case 'TRIANGULATE': {
      const out = cloneMesh(mesh);
      const faces = [];
      out.faces.forEach((face) => {
        if (face.length === 3) faces.push(face);
        else for (let i = 1; i < face.length - 1; i++) faces.push([face[0], face[i], face[i + 1]]);
      });
      out.faces = faces;
      out.uvs = null;
      out.faceMat = null;
      return out;
    }
    case 'EDGE_SPLIT': return edgeSplit(mesh, mod.angle);
    case 'BUILD': {
      const out = cloneMesh(mesh);
      const t = Math.max(0, Math.min(1, ((ctx.frame ?? 1) - mod.start) / mod.length));
      const n = Math.floor(out.faces.length * t);
      out.faces = out.faces.slice(0, n);
      if (out.uvs) out.uvs = out.uvs.slice(0, n);
      if (out.faceMat) out.faceMat = out.faceMat.slice(0, n);
      out.loose = [];
      return compact(out);
    }
    case 'MASK': {
      const out = cloneMesh(mesh);
      const group = out.vgroups.find((g) => g.name === mod.group);
      if (!group) return out;
      const inside = (i) => (group.w[i] ?? 0) > 0;
      out.faces = out.faces.filter((face) => face.every(inside) !== mod.invert);
      out.uvs = null;
      out.faceMat = null;
      return compact(out);
    }
    case 'DISPLACE': {
      const out = cloneMesh(mesh);
      const normals = vertexNormals(mesh);
      out.verts = mesh.verts.map((v, i) => {
        const h = fbm(v[0] * mod.scale, v[1] * mod.scale, v[2] * mod.scale) - mod.midlevel;
        return v3.add(v, v3.mul(normals[i], h * mod.strength));
      });
      return out;
    }
    case 'VOLUME_TO_MESH': return ctx.volumeMesh?.(mod) ?? createMesh();
    case 'WAVE': {
      const out = cloneMesh(mesh);
      const t = (ctx.frame ?? 1) * mod.speed;
      out.verts = mesh.verts.map((v) => {
        const r = Math.hypot(v[0], v[1]);
        return [v[0], v[1], v[2] + mod.height * Math.sin((r * Math.PI * 2) / mod.width - t)];
      });
      return out;
    }
    case 'SMOOTH': {
      const out = cloneMesh(mesh);
      smoothVerts(out, mod.factor, mod.iterations, false);
      return out;
    }
    case 'SIMPLE_DEFORM': return simpleDeform(mesh, mod);
    case 'CAST': {
      const out = cloneMesh(mesh);
      const box = boundingBox(mesh.verts);
      const center = v3.lerp(box.min, box.max, 0.5);
      const radius = mod.radius || mesh.verts.reduce((s, v) => s + v3.dist(v, center), 0) / (mesh.verts.length || 1);
      out.verts = mesh.verts.map((v) => v3.lerp(v, v3.add(center, v3.mul(v3.norm(v3.sub(v, center)), radius)), mod.factor));
      return out;
    }
    case 'SHRINKWRAP': {
      const target = mod.object != null ? ctx.meshInLocal?.(mod.object) : null;
      if (target?.verts?.length && mod.mode === 'PROJECT') { const out = cloneMesh(mesh); out.verts = projectOntoMesh(mesh.verts, target, mod.axis ?? 'Z', { positive: mod.positive !== false, negative: mod.negative !== false, offset: mod.offset }); return out; }
      if (target?.verts?.length && mod.mode === 'NEAREST_VERTEX') {
        const out = cloneMesh(mesh);
        out.verts = mesh.verts.map((v) => { let best = v; let d = Infinity; for (const u of target.verts) { const k = v3.dist(u, v); if (k < d) { d = k; best = u; } } return [...best]; });
        return out;
      }
      return shrinkwrap(mesh, target, mod.offset);
    }
    case 'LATTICE': {
      const lattice = mod.object != null ? ctx.latticeInLocal?.(mod.object) : null;
      return lattice ? latticeDeform(mesh, lattice) : cloneMesh(mesh);
    }
    case 'ARMATURE': {
      // Several armatures may each bend what came to the first of them; their groups then say how much of each is seen.
      const out = cloneMesh(mesh);
      if (mod.useMultiModifier && ctx.beforeArmature?.length === mesh.verts.length) out.verts = ctx.beforeArmature;
      else ctx.beforeArmature = mesh.verts;
      return ctx.deformByArmature ? ctx.deformByArmature(out, mod.object, mod) : out;
    }
    case 'NODES': return ctx.evalGeometryNodes ? ctx.evalGeometryNodes(mesh, mod) : cloneMesh(mesh);
    case 'REMESH': {
      if (mod.mode && mod.mode !== 'VOXEL') return quadRemesh(mesh, { voxel: mod.voxelSize, mode: mod.mode, sharpness: mod.sharpness ?? 1 });
      return voxelRemesh(mesh, { voxel: mod.voxelSize, smooth: mod.smooth });
    }
    case 'MULTIRES': return multiresEvaluate(mesh, mod, catmullClark, ctx.render ? 'RENDER' : ctx.sculpting ? 'SCULPT' : 'VIEW');
    // Files from before there was a choice keep the flowing surface they were made with.
    case 'SKIN': return mod.method === 'QUADS' ? skinHull(mesh, mod) : skinMesh(mesh, mod);
    case 'OCEAN': return mod.baked ? bakedOcean(mod, ctx) : oceanMesh({ ...mod, time: (((ctx.frame ?? 1) - 1) / (ctx.fps ?? 24)) * mod.speed });
    default: return cloneMesh(mesh);
  }
}

/** Shape keys, then the visible modifiers. The input is not changed. */
export function evaluateMesh(mesh, modifiers = [], ctx = {}, { render = false } = {}) {
  let out = cloneMesh(mesh);
  const mixed = mixedKeys(mesh);
  if (mixed !== mesh.verts) out.verts = mixed.map((v) => [...v]);
  out.shapeKeys = [];
  // A step before the modifiers (Dynamic Paint's weight output), so they can use what it writes.
  if (ctx.beforeAll) out = ctx.beforeAll(out) ?? out;
  ctx = { ...ctx, orco: out.verts, render };
  for (const mod of modifiers) {
    // Asked what reaches this modifier: the caller gets the mesh and the scene it would work with.
    if (ctx.bind?.mod === mod) { ctx.bind.found(out, ctx); return out; }
    if (render ? mod.showRender === false : mod.show === false) continue;
    out = applyModifier(out, mod, ctx);
  }
  if (ctx.afterAll) out = ctx.afterAll(out) ?? out;
  return out;
}

export { bindModifier, selectAll };
