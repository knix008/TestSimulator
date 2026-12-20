// UVs by projection: from the sides of a cube, from round a cylinder or a ball, and from as many sides as the surface faces.
import { edgeKey, faceArea, faceNormal, v3 } from './mesh.js';
import { packInto } from './uvpack.js';
import { uvIslandsOf } from './uvsel.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/** The middle of some faces' points: 'MEDIAN' of the faces' middles, 'BOUNDS' of the box round them, or a place given. */
function middleOf(mesh, faces, center) {
  if (Array.isArray(center)) return center;
  const points = faces.flatMap((f) => mesh.faces[f]).map((v) => mesh.verts[v]);
  if (center === 'BOUNDS') return [0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (const p of points) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return (lo + hi) / 2; });
  return [0, 1, 2].map((k) => faces.reduce((s, f) => s + mesh.faces[f].reduce((t, v) => t + mesh.verts[v][k], 0) / mesh.faces[f].length, 0) / faces.length);
}
/** What can be done to projected UVs afterwards: the picture's shape made up for, all of them stretched over the square, or cut off at its edges. */
export function fitProjected(mesh, faces, { aspect = 1, scale = false, clip = false } = {}) {
  if (aspect !== 1) for (const f of faces) for (const p of mesh.uvs[f]) { if (aspect > 1) p[0] = (p[0] - 0.5) / aspect + 0.5; else p[1] = (p[1] - 0.5) * aspect + 0.5; }
  if (scale) {
    const [lo, hi] = [[Infinity, Infinity], [-Infinity, -Infinity]];
    for (const f of faces) for (const p of mesh.uvs[f]) for (let k = 0; k < 2; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    for (const f of faces) for (const p of mesh.uvs[f]) for (let k = 0; k < 2; k++) p[k] = (p[k] - lo[k]) / (hi[k] - lo[k] || 1);
  } else if (clip) for (const f of faces) for (const p of mesh.uvs[f]) for (let k = 0; k < 2; k++) p[k] = Math.min(1, Math.max(0, p[k]));
}

/** Every face from the side of the cube it faces most. `size`: that of the cube whose side fills the square, as large as the faces reach when left out. Gives the size. */
export function cubeProject(mesh, faces, { size = null, center = 'MEDIAN', ...fit } = {}) {
  const mid = middleOf(mesh, faces, center);
  const reach = [0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (const f of faces) for (const v of mesh.faces[f]) { lo = Math.min(lo, mesh.verts[v][k]); hi = Math.max(hi, mesh.verts[v][k]); } return hi - lo; });
  const side = size ?? (Math.max(...reach) || 1);
  for (const f of faces) {
    const n = faceNormal(mesh, mesh.faces[f]).map(Math.abs);
    const [a, b] = n[2] >= n[0] && n[2] >= n[1] ? [0, 1] : n[1] >= n[0] && n[1] >= n[2] ? [0, 2] : [1, 2];
    mesh.uvs[f] = mesh.faces[f].map((v) => [0.5 + (mesh.verts[v][a] - mid[a]) / side, 0.5 + (mesh.verts[v][b] - mid[b]) / side]);
  }
  fitProjected(mesh, faces, fit);
  return side;
}

/**
 * From round a cylinder ('CYLINDER') or a ball ('SPHERE'). turn: the directions in which the object is seen, three rows (as it is when left out); direction: the
 * axis along the object's own height, up in the view (VIEW_ON_EQUATOR) or towards the eye (VIEW_ON_POLES); align: which way the seam lies; pole: FAN spreads what meets at a pole, PINCH draws it together; seams: faces
 * go on past the edge of the square where they meet, and are cut at seams only.
 */
export function roundProject(mesh, faces, { shape = 'CYLINDER', turn = null, direction = 'ALIGN_TO_OBJECT', align = 'POLAR_ZX', pole = 'PINCH', seams = false, radius = 1, center = 'MEDIAN', ...fit } = {}) {
  const side = { ALIGN_TO_OBJECT: [0, 90], VIEW_ON_EQUATOR: [180, 90], VIEW_ON_POLES: [90, 180] }[direction][align === 'POLAR_ZY' ? 1 : 0] * RAD;
  const up = direction === 'VIEW_ON_EQUATOR' ? -90 * RAD : 0;
  const [cs, ss, cu, su] = [Math.cos(side), Math.sin(side), Math.cos(up), Math.sin(up)];
  const size = direction === 'ALIGN_TO_OBJECT' ? 1 : radius;
  const mid = middleOf(mesh, faces, center);
  for (const f of faces) {
    const at = mesh.faces[f].map((v) => {
      let p = v3.sub(mesh.verts[v], mid);
      if (turn) p = turn.map((row) => v3.dot(row, p));
      p = [p[0] * cs - p[1] * ss, p[0] * ss + p[1] * cs, p[2]];
      return [p[0] / size, (p[1] * cu - p[2] * su) / size, (p[1] * su + p[2] * cu) / size];
    });
    const plain = at.map(([x, y, z]) => Math.hypot(x, y) > (shape === 'SPHERE' ? 2e-4 : 1e-6) * (Math.hypot(x, y, z) || 1));
    mesh.uvs[f] = at.map(([x, y, z], i) => [plain[i] ? (1 - Math.atan2(x, y) / Math.PI) / 2 : 0.5, shape === 'SPHERE' ? 1 - Math.acos(Math.max(-1, Math.min(1, z / (Math.hypot(x, y, z) || 1)))) / Math.PI : (z + 1) / 2]);
    unwound(mesh.uvs[f], plain, pole === 'FAN');
  }
  if (seams) joinRound(mesh, faces);
  fitProjected(mesh, faces, fit);
}
/** Faces moved whole turns so that they meet across every edge without a seam, each part going on from its first face. */
function joinRound(mesh, faces) {
  const at = new Map();
  for (const f of faces) mesh.faces[f].forEach((v, i, face) => { const w = face[(i + 1) % face.length]; const key = edgeKey(v, w); if (mesh.marks?.seam?.[key]) return; if (at.has(key)) at.get(key).push([f, i]); else at.set(key, [[f, i]]); });
  const done = new Set();
  for (const first of faces) {
    if (done.has(first)) continue;
    done.add(first);
    const queue = [first];
    while (queue.length) {
      const f = queue.shift();
      const face = mesh.faces[f];
      face.forEach((v, i) => {
        const j = (i + 1) % face.length;
        for (const [g, k] of at.get(edgeKey(v, face[j])) ?? []) {
          if (done.has(g)) continue;
          const other = mesh.faces[g];
          const l = other[k] === v ? k : (k + 1) % other.length;
          const m = l === k ? (k + 1) % other.length : k;
          const apart = Math.round((mesh.uvs[f][i][0] + mesh.uvs[f][j][0] - mesh.uvs[g][l][0] - mesh.uvs[g][m][0]) / 2);
          if (apart) for (const p of mesh.uvs[g]) p[0] += apart;
          done.add(g); queue.push(g);
        }
      });
    }
  }
}
/** A face that lies across the seam goes on past the edge; with `fan` a corner on a pole lies in the middle of the others. */
function unwound(uv, plain, fan) {
  let right = -Infinity;
  for (const p of uv) { if (p[0] >= 1) p[0] -= 1; right = Math.max(right, p[0]); }
  let left = Infinity;
  for (const p of uv) if (right <= p[0] + 0.5) left = Math.min(left, p[0]);
  for (const p of uv) if (p[0] + 0.5 < right && 2 * p[0] + 1 < left + right) p[0] += 1;
  if (!fan || plain.every(Boolean)) return;
  const us = uv.filter((_, i) => plain[i]).map((p) => p[0]);
  if (us.length) uv.forEach((p, i) => { if (!plain[i]) p[0] = (Math.min(...us) + Math.max(...us)) / 2; });
}

/** The directions from which faces are best seen, each within `limit` of what it shows. `weight`: how much a face's area counts. */
function viewpoints(normals, areas, limit, weight) {
  const [half, full] = [Math.cos(limit / 2), Math.cos(limit)];
  const order = normals.map((_, i) => i).sort((a, b) => areas[b] - areas[a] || a - b);
  const free = new Set(order);
  const out = [];
  let toward = normals[order[0]];
  while (toward) {
    let sum = [0, 0, 0];
    for (const i of [...free]) if (v3.dot(normals[i], toward) > half) { free.delete(i); sum = v3.add(sum, v3.mul(normals[i], weight <= 0 ? 1 : weight >= 1 ? areas[i] : areas[i] * weight + 1 - weight)); }
    if (v3.len(sum) > 1e-12) out.push(v3.norm(sum));
    // Next the face that is seen worst so far.
    let [worst, least] = [null, 1];
    for (const i of order) { if (!free.has(i)) continue; const seen = Math.max(-1, ...out.map((n) => v3.dot(n, normals[i]))); if (seen < least) { least = seen; worst = i; } }
    toward = worst !== null && least < full ? normals[worst] : null;
  }
  return out;
}
/** Flat coordinates of points seen along a normal. */
function across(n) {
  const l = Math.hypot(n[0], n[1]);
  if (l < 1e-7) return n[2] < 0 ? (p) => [-p[0], p[1]] : (p) => [p[0], p[1]];
  const x = [n[1] / l, -n[0] / l, 0];
  const y = v3.cross(n, x);
  return (p) => [v3.dot(p, x), v3.dot(p, y)];
}
/** Faces laid flat as seen from a few sides, what hangs together kept together, and packed. limit: how far a face may lean from its side, in radians. */
export function smartProject(mesh, faces, { limit = 66 * RAD, weight = 0, marginMethod = 'SCALED', margin = 0, rotateMethod = 'AXIS_ALIGNED_Y', aspect = 1, scale = false } = {}) {
  const real = faces.filter((f) => faceArea(mesh, mesh.faces[f]) > 1e-12);
  for (const f of faces) mesh.uvs[f] = mesh.faces[f].map(() => [0, 0]);
  if (!real.length) return 0;
  const normals = real.map((f) => faceNormal(mesh, mesh.faces[f]));
  const sides = viewpoints(normals, real.map((f) => faceArea(mesh, mesh.faces[f])), limit, weight);
  const flat = sides.map(across);
  const groups = sides.map(() => []);
  real.forEach((f, i) => {
    let [best, most] = [0, -Infinity];
    sides.forEach((n, k) => { const d = v3.dot(n, normals[i]); if (d > most) { most = d; best = k; } });
    groups[best].push(f);
    mesh.uvs[f] = mesh.faces[f].map((v) => flat[best](mesh.verts[v]));
  });
  const islands = groups.flatMap((list) => (list.length ? uvIslandsOf(mesh, list) : []));
  packInto(mesh, islands, { x: 0, y: 0, w: aspect, h: 1 }, { rotateMethod, marginMethod, margin, shape: 'CONCAVE' });
  if (aspect !== 1) for (const f of faces) for (const p of mesh.uvs[f]) p[0] /= aspect;
  if (scale) fitProjected(mesh, real, { scale: true });
  return islands.length;
}
