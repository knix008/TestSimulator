// A ray through a mesh of many triangles: one pass over its numbers without making anything on the way, for picking in scenes of half a million faces.
// It finds what THREE.Mesh.raycast finds for plain geometry, in the same form.
import * as THREE from 'three';

const back = new THREE.Matrix4();
const local = new THREE.Ray();
const sphere = new THREE.Sphere();

const PART = 512 * 9; // numbers in one part of the list

/** The box of every part of the list, so that a ray passes over what it cannot meet. Made the second time the same places are asked for: a brush changes them at every dab. */
const boxes = new WeakMap();
function boxesOf(at, p) {
  const held = boxes.get(at);
  if (!held || held.version !== at.version || held.array !== p) { boxes.set(at, { version: at.version, array: p, list: null }); return null; }
  if (held.list) return held.list;
  const list = held.list = new Float32Array(Math.ceil(p.length / PART) * 6);
  for (let n = 0, i = 0; i < p.length; n += 6) {
    let x0 = Infinity; let y0 = Infinity; let z0 = Infinity; let x1 = -Infinity; let y1 = -Infinity; let z1 = -Infinity;
    for (const end = Math.min(p.length, i + PART); i < end; i += 3) {
      const x = p[i]; const y = p[i + 1]; const z = p[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    list[n] = x0; list[n + 1] = y0; list[n + 2] = z0; list[n + 3] = x1; list[n + 4] = y1; list[n + 5] = z1;
  }
  return list;
}
/** Does the ray miss the box? A little room is left for rounding. */
function misses(b, n, o, d) {
  let from = 0;
  let to = Infinity;
  for (let k = 0; k < 3; k++) {
    const room = 1e-5 * (Math.abs(b[n + k]) + Math.abs(b[n + 3 + k]) + 1e-3);
    const lo = b[n + k] - room - o[k];
    const hi = b[n + 3 + k] + room - o[k];
    if (d[k] === 0) { if (lo > 0 || hi < 0) return true; continue; }
    const s = lo / d[k];
    const e = hi / d[k];
    from = Math.max(from, Math.min(s, e));
    to = Math.min(to, Math.max(s, e));
  }
  return from > to;
}

export function quickRaycast(raycaster, found) {
  const g = this.geometry;
  const at = g.getAttribute('position');
  if (!this.material || g.index || !at?.array || at.isInterleavedBufferAttribute) { THREE.Mesh.prototype.raycast.call(this, raycaster, found); return; }
  if (!g.boundingSphere) g.computeBoundingSphere();
  if (!raycaster.ray.intersectsSphere(sphere.copy(g.boundingSphere).applyMatrix4(this.matrixWorld))) return;
  local.copy(raycaster.ray).applyMatrix4(back.copy(this.matrixWorld).invert());
  const { array: p } = at;
  const { x: ox, y: oy, z: oz } = local.origin;
  const { x: dx, y: dy, z: dz } = local.direction;
  const many = Array.isArray(this.material);
  const end = Math.min(at.count, g.drawRange.start + g.drawRange.count) * 3;
  const parts = p.length > PART * 4 && g.drawRange.start === 0 ? boxesOf(at, p) : null;
  const [o, d] = [[ox, oy, oz], [dx, dy, dz]];
  for (let i = g.drawRange.start * 3; i < end; i += 9) {
    if (parts && i % PART === 0) { while (i < end && misses(parts, (i / PART) * 6, o, d)) i += PART; if (i >= end) break; }
    const ax = p[i]; const ay = p[i + 1]; const az = p[i + 2];
    const ux = p[i + 3] - ax; const uy = p[i + 4] - ay; const uz = p[i + 5] - az;
    const vx = p[i + 6] - ax; const vy = p[i + 7] - ay; const vz = p[i + 8] - az;
    const px = dy * vz - dz * vy; const py = dz * vx - dx * vz; const pz = dx * vy - dy * vx;
    const det = ux * px + uy * py + uz * pz;
    if (det === 0) continue;
    const inv = 1 / det;
    const sx = ox - ax; const sy = oy - ay; const sz = oz - az;
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (!(u >= 0 && u <= 1)) continue;
    const qx = sy * uz - sz * uy; const qy = sz * ux - sx * uz; const qz = sx * uy - sy * ux;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (!(v >= 0 && u + v <= 1)) continue;
    const t = (vx * qx + vy * qy + vz * qz) * inv;
    if (!(t >= 0)) continue;
    const group = many ? g.groups.find((x) => i / 3 >= x.start && i / 3 < x.start + x.count) : null;
    const material = many ? this.material[group?.materialIndex ?? 0] : this.material;
    if (!material || (material.side === THREE.FrontSide && det < 0) || (material.side === THREE.BackSide && det > 0)) continue;
    const point = new THREE.Vector3(ox + dx * t, oy + dy * t, oz + dz * t).applyMatrix4(this.matrixWorld);
    const distance = raycaster.ray.origin.distanceTo(point);
    if (distance < raycaster.near || distance > raycaster.far) continue;
    const [a, b, c] = [i / 3, i / 3 + 1, i / 3 + 2];
    const normal = new THREE.Vector3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx).normalize();
    const uv = g.getAttribute('uv');
    const mix = uv && new THREE.Vector2().fromBufferAttribute(uv, a).multiplyScalar(1 - u - v).addScaledVector(new THREE.Vector2().fromBufferAttribute(uv, b), u).addScaledVector(new THREE.Vector2().fromBufferAttribute(uv, c), v);
    found.push({ distance, point, object: this, face: { a, b, c, normal, materialIndex: group?.materialIndex ?? 0 }, faceIndex: a / 3, ...(mix ? { uv: mix } : {}), barycoord: new THREE.Vector3(1 - u - v, u, v) });
  }
}
