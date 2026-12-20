// Evening out a layout that lies flat already: one point after the other tries a step in some direction and keeps what stretches the surface less.
// (After Yoshizawa, Belyaev and Seidel's fast stretch-minimizing parameterization, 2004.)
import { beautify } from './gn/nodes-topology.js';
import { earClip2 } from './gn/spatial.js';
import { patches, rims, tabled } from './flatten.js';
import { faceNormal, v3 } from './mesh.js';
import { seededRandom } from './seededrandom.js';

const TRIES = 20;
/** A polygon's triangles as it lies in space, seen along its normal. Corner numbers. */
export function cutFace(mesh, f) {
  if (mesh.faces[f].length === 3) return [[0, 1, 2]];
  const n = faceNormal(mesh, mesh.faces[f]);
  const l = Math.hypot(n[0], n[1]);
  const x = l < 1e-12 ? [1, 0, 0] : [n[1] / l, -n[0] / l, 0];
  const y = v3.cross(n, x);
  const flat = mesh.faces[f].map((v) => [v3.dot(mesh.verts[v], x), v3.dot(mesh.verts[v], y)]);
  return beautify(flat, earClip2(flat).map((tri) => [...tri]));
}
/**
 * The map as points and triangles, by parts that hang together: [{ faces, points: [{ uv, co, corners }], triangles }], the points in the order in which
 * they are gone through.
 */
export function uvParts(mesh, faces) {
  const cuts = faces.map((f) => cutFace(mesh, f));
  const all = cuts.flatMap((list, k) => list.map((tri) => tri.map((i) => [faces[k], i])));
  const order = Array.from(tabled(cuts.flatMap((list, k) => list.map(() => faces[k]))), (i) => all[i]);
  const ids = new Map();
  const own = [];
  const find = (x) => { while (own[x] !== x) { own[x] = own[own[x]]; x = own[x]; } return x; };
  const idOf = ([f, i]) => { const [u, v] = mesh.uvs[f][i]; const key = `${mesh.faces[f][i]}|${Math.round(u * 1e5)}|${Math.round(v * 1e5)}`; let id = ids.get(key); if (id === undefined) { id = own.length; ids.set(key, id); own.push(id); } return id; };
  for (const tri of order) { const [a, b, c] = tri.map(idOf); for (const x of [b, c]) { const [p, q] = [find(a), find(x)]; if (p !== q) own[q] = p; } }
  const parts = new Map();
  const at = new Map();
  for (const tri of order) {
    const root = find(idOf(tri[0]));
    let part = parts.get(root);
    if (!part) parts.set(root, part = { faces: new Set(), points: [], triangles: [] });
    part.faces.add(tri[0][0]);
    part.triangles.push(tri.map((c) => { const id = idOf(c); if (!at.has(id)) { at.set(id, part.points.length); part.points.push({ uv: [...mesh.uvs[c[0]][c[1]]], co: mesh.verts[mesh.faces[c[0]][c[1]]], corners: [] }); } return at.get(id); }));
  }
  for (const f of faces) mesh.faces[f].forEach((_, i) => { const id = idOf([f, i]); parts.get(find(id)).points[at.get(id)].corners.push([f, i]); });
  return [...parts.values()].map((p) => ({ ...p, faces: [...p.faces] }));
}

/** The middle of the two stretches of a triangle; one that is turned over is as bad as can be, a little less so the smaller it is. */
function stretchOf(a, b, c, weight) {
  const [p, q, r] = [a.uv, b.uv, c.uv];
  const area = ((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2;
  if (!(area > 0)) return 1e8 * (1 + Math.hypot(p[0] - q[0], p[1] - q[1]) + Math.hypot(q[0] - r[0], q[1] - r[1]) + Math.hypot(r[0] - p[0], r[1] - p[1]));
  let sum = 0;
  for (let k = 0; k < 3; k++) {
    const s = a.co[k] * (q[1] - r[1]) + b.co[k] * (r[1] - p[1]) + c.co[k] * (p[1] - q[1]);
    const t = a.co[k] * (r[0] - q[0]) + b.co[k] * (p[0] - r[0]) + c.co[k] * (q[0] - p[0]);
    sum += s * s + t * t;
  }
  return Math.sqrt(0.5 * sum) / (2 * area) * weight;
}

/**
 * Goes over the points `iterations` times. held(f, i): corners that stay; fill: holes count as surface, a little; blend: how much of the old layout is mixed
 * back in. The rim of a part stays where it is. Returns { before, after }: the mean stretch, 1 for none.
 */
export function smoothStretch(mesh, faces, { iterations = 50, fill = true, blend = 0, held = () => false } = {}) {
  const parts = uvParts(mesh, faces);
  const random = seededRandom(31415926, false);
  const work = parts.map((part) => {
    const { points, triangles } = part;
    const space = points.map((p) => p.co);
    let [there, here] = [0, 0];
    for (const [a, b, c] of triangles) { there += v3.len(v3.cross(v3.sub(space[b], space[a]), v3.sub(space[c], space[a]))); const [p, q, r] = [points[a].uv, points[b].uv, points[c].uv]; here += Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])); }
    const scale = here > 0 && there > 0 ? Math.sqrt(there / here) : 1;
    for (const p of points) { p.old = [...p.uv]; p.uv = [p.uv[0] * scale, p.uv[1] * scale]; p.around = []; p.reach = []; p.stay = p.corners.some(([f, i]) => held(f, i)); }
    const rings = rims(triangles);
    const filled = fill ? patches(triangles, rings, space) : [];
    for (const ring of rims([...triangles, ...filled])) for (const i of ring) points[i].stay = true;
    for (const [list, weight] of [[triangles, 1], [filled, 0.2]]) for (const tri of list) tri.forEach((i, k) => points[i].around.push([points[tri[(k + 1) % 3]], points[tri[(k + 2) % 3]], weight]));
    return { ...part, scale, free: [...part.points].reverse().filter((p) => !p.stay && p.around.length) };
  });
  const total = (p) => { let s = 0; for (const [a, b, w] of p.around) s += stretchOf(p, a, b, w); return s; };
  const mean = () => { let [s, w] = [0, 0]; for (const { points, triangles } of work) for (const [a, b, c] of triangles) { const area = v3.len(v3.cross(v3.sub(points[b].co, points[a].co), v3.sub(points[c].co, points[a].co))); s += area * Math.min(1e3, stretchOf(points[a], points[b], points[c], 1)); w += area; } return w ? s / w : 1; };
  const before = mean();
  for (let round = 0; round < iterations; round++) for (const { free } of work) for (const p of free) {
    const first = total(p);
    const from = p.uv;
    let reach = 0;
    for (const [a] of p.around) reach += Math.hypot(a.uv[0] - from[0], a.uv[1] - from[1]);
    reach /= 2 * p.around.length;
    const angle = random() * 2 * Math.PI;
    const way = [reach * Math.cos(angle), reach * Math.sin(angle)];
    const tryAt = (t) => { p.uv = [from[0] + t * way[0], from[1] + t * way[1]]; return total(p); };
    let [low, high, mid] = [0, 1, 0.5];
    let [atLow, atHigh] = [first, tryAt(1)];
    let now = tryAt(mid);
    for (let i = 0; i < TRIES; i++) {
      if (atLow < atHigh) { high = mid; atHigh = now; } else { low = mid; atLow = now; }
      mid = (low + high) / 2;
      now = tryAt(mid);
    }
    if (now >= first) p.uv = from;
  }
  const after = mean();
  for (const { points, scale } of work) for (const p of points) { const uv = [0, 1].map((k) => (p.uv[k] / scale) * (1 - blend) + p.old[k] * blend); if (!p.stay) for (const [f, i] of p.corners) mesh.uvs[f][i] = [...uv]; }
  return { before, after };
}
