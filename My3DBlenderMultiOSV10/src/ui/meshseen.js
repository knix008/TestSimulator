// Where the corners of an edited mesh are on the screen, and which of them its own surface covers: for clicks and regions on meshes of any size.
// What is covered is read from one picture of the surface's depth instead of sending a ray to every corner.
import * as THREE from 'three';
import { triangulateFace } from '../core/mesh.js';

const depthMaterial = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  vertexShader: 'varying float away;\nvoid main() { vec4 p = modelViewMatrix * vec4(position, 1.0); away = -p.z; gl_Position = projectionMatrix * p; }',
  fragmentShader: 'varying float away;\nvoid main() { gl_FragColor = vec4(away, 0.0, 0.0, 1.0); }',
});
const proxy = new THREE.Mesh(new THREE.BufferGeometry(), depthMaterial);
proxy.matrixAutoUpdate = false;
proxy.frustumCulled = false;
const stage = new THREE.Scene();
stage.matrixWorldAutoUpdate = false;
stage.add(proxy);

/** Pictures of depth, one kept for each view until something in it moves. */
export class DepthPictures {
  constructor(renderer) { this.renderer = renderer; this.target = null; this.key = ''; this.data = null; }

  of(mesh, camera, w, h) {
    const key = [mesh.geometry.uuid, mesh.geometry.getAttribute('position').version, w, h, ...mesh.matrixWorld.elements, ...camera.matrixWorldInverse.elements, ...camera.projectionMatrix.elements].join();
    if (key === this.key) return this.data;
    const { renderer } = this;
    if (!this.target || this.target.width !== w || this.target.height !== h) { this.target?.dispose(); this.target = new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); this.data = new Float32Array(w * h * 4); }
    const was = { target: renderer.getRenderTarget(), alpha: renderer.getClearAlpha(), auto: renderer.autoClear, shadows: renderer.shadowMap.enabled };
    proxy.geometry = mesh.geometry;
    proxy.matrixWorld.copy(mesh.matrixWorld);
    renderer.shadowMap.enabled = false;
    renderer.autoClear = true;
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(this.target);
    renderer.render(stage, camera);
    renderer.readRenderTargetPixels(this.target, 0, 0, w, h, this.data);
    renderer.setRenderTarget(was.target);
    renderer.setClearAlpha(was.alpha);
    renderer.autoClear = was.auto;
    renderer.shadowMap.enabled = was.shadows;
    this.key = key;
    return this.data;
  }

  dispose() { this.target?.dispose(); this.target = null; this.key = ''; }
}

/**
 * An edited mesh as a view shows it. `world`: the object's matrix; `surface`: what is drawn of it, or null when nothing is covered (X-ray, wires).
 * at(p, out): the place on the screen of a point of the mesh, { x, y, z, away }; covered(s): whether the surface hides a place.
 */
export function meshSeen({ mesh, world, camera, w, h, surface, pictures }) {
  const look = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, world);
  const m = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, look).elements;
  const v = look.elements;
  const at = (p, out = {}) => {
    const [x, y, z] = p;
    const k = m[3] * x + m[7] * y + m[11] * z + m[15];
    out.x = (((m[0] * x + m[4] * y + m[8] * z + m[12]) / k + 1) / 2) * w;
    out.y = ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / k) / 2) * h;
    out.z = (m[2] * x + m[6] * y + m[10] * z + m[14]) / k;
    out.away = -(v[2] * x + v[6] * y + v[10] * z + v[14]);
    return out;
  };
  let picture = null;
  const covered = (s) => {
    if (!surface) return false;
    const [x, y] = [Math.floor(s.x), Math.floor(h - s.y)];
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    picture ??= pictures.of(surface, camera, w, h);
    const limit = s.away - Math.max(0.005, Math.abs(s.away) * 0.002);
    // The surface runs on between the pixels: what shows beside the place counts as well.
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { const o = (j * w + i) * 4; if (picture[o + 3] === 0 || picture[o] >= limit) return false; }
    return true;
  };
  let places = null;
  /** All corners on the screen: three numbers each, x, y and z, and how far away they are. */
  const all = () => {
    if (places) return places;
    const n = mesh.verts.length;
    const on = new Float32Array(n * 3);
    const away = new Float32Array(n);
    const s = {};
    for (let i = 0; i < n; i++) { at(mesh.verts[i], s); on[i * 3] = s.x; on[i * 3 + 1] = s.y; on[i * 3 + 2] = s.z; away[i] = s.away; }
    places = { on, away, of: (i, out = {}) => { out.x = on[i * 3]; out.y = on[i * 3 + 1]; out.z = on[i * 3 + 2]; out.away = away[i]; return out; } };
    return places;
  };
  return { at, covered, all };
}

/** The first of many candidates [distance, thing] that is not covered, the nearest first. */
export function nearest(list, covered) {
  list.sort((a, b) => a[0] - b[0]);
  for (const [, thing] of list) if (!covered(thing)) return thing;
  return null;
}

/** The nearest face a ray through the mesh's own space meets: { face, t }, t as long as the ray's direction is. `gone`: faces that are hidden. */
export function faceOnRay(mesh, [ox, oy, oz], [dx, dy, dz], gone) {
  let best = -1;
  let near = Infinity;
  const { verts, faces } = mesh;
  const test = (a, b, c, f) => {
    const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
    const vx = c[0] - a[0]; const vy = c[1] - a[1]; const vz = c[2] - a[2];
    const px = dy * vz - dz * vy; const py = dz * vx - dx * vz; const pz = dx * vy - dy * vx;
    const det = ux * px + uy * py + uz * pz;
    if (det === 0) return;
    const sx = ox - a[0]; const sy = oy - a[1]; const sz = oz - a[2];
    const u = (sx * px + sy * py + sz * pz) / det;
    if (!(u >= 0 && u <= 1)) return;
    const qx = sy * uz - sz * uy; const qy = sz * ux - sx * uz; const qz = sx * uy - sy * ux;
    const v = (dx * qx + dy * qy + dz * qz) / det;
    if (!(v >= 0 && u + v <= 1)) return;
    const t = (vx * qx + vy * qy + vz * qz) / det;
    if (t > 0 && t < near) { near = t; best = f; }
  };
  for (let f = 0; f < faces.length; f++) {
    const face = faces[f];
    if (gone?.has(f)) continue;
    if (face.length === 3) test(verts[face[0]], verts[face[1]], verts[face[2]], f);
    else for (const [i, j, k] of triangulated(mesh, face)) test(verts[face[i]], verts[face[j]], verts[face[k]], f);
  }
  return best < 0 ? null : { face: best, t: near };
}
const FAN = [[0, 1, 2], [0, 2, 3]];
/** A flat four-sided face is met the same however it is cut. */
const triangulated = (mesh, face) => (face.length === 4 && convex(mesh, face) ? FAN : triangulateFace(mesh, face));
function convex({ verts }, [i, j, k, l]) {
  const [a, b, c, d] = [verts[i], verts[j], verts[k], verts[l]];
  const x = c[0] - a[0]; const y = c[1] - a[1]; const z = c[2] - a[2];
  const p = b[0] - a[0]; const q = b[1] - a[1]; const r = b[2] - a[2];
  const s = d[0] - a[0]; const t = d[1] - a[1]; const u = d[2] - a[2];
  return (y * r - z * q) * (y * u - z * t) + (z * p - x * r) * (z * s - x * u) + (x * q - y * p) * (x * t - y * s) <= 0;
}
