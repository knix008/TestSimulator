// Parts of a map sewn together where their faces meet, and points of it put on a line.
import { edgeKey } from './mesh.js';
import { uvIslandsOf } from './uvsel.js';

const mean = (list) => [0, 1].map((k) => list.reduce((s, p) => s + p[k], 0) / list.length);

/**
 * Sews islands together at the given corners' points. snap: whole islands move and turn to where they meet (else only their points there do); limit: the farthest
 * apart two points may lie; island: the number of the one that stays; midpoint: both sides go half the way; clearSeams: the seams sewn up go.
 * Returns the number of points sewn.
 */
export function stitchIslands(mesh, faces, corners, { snap = true, limit = Infinity, island = 0, midpoint = false, clearSeams = true } = {}) {
  const islands = uvIslandsOf(mesh, faces);
  const of = new Map(islands.flatMap((list, n) => list.map((f) => [f, n])));
  // Every vertex's places, one for each island.
  const places = new Map();
  for (const f of faces) mesh.faces[f].forEach((v, i) => {
    if (!places.has(v)) places.set(v, new Map());
    const here = places.get(v);
    if (!here.has(of.get(f))) here.set(of.get(f), { uv: [...mesh.uvs[f][i]], corners: [] });
    here.get(of.get(f)).corners.push([f, i]);
  });
  const near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= limit;
  const chosen = new Set(corners.filter(([f]) => of.has(f)).map(([f, i]) => mesh.faces[f][i]).filter((v) => places.get(v).size > 1));
  // The islands that hang together at these points, from the one that stays outwards.
  const links = islands.map(() => new Map());
  for (const v of chosen) { const here = [...places.get(v)]; for (const [a, p] of here) for (const [b, q] of here) if (a !== b && near(p.uv, q.uv)) { if (!links[a].has(b)) links[a].set(b, []); links[a].get(b).push(v); } }
  const now = islands.map(() => (p) => p);
  const level = new Array(islands.length).fill(-1);
  const sides = new Map();
  for (const f of faces) mesh.faces[f].forEach((v, i, face) => { const w = face[(i + 1) % face.length]; const key = edgeKey(v, w); if (chosen.has(v) && chosen.has(w)) { if (!sides.has(key)) sides.set(key, new Set()); sides.get(key).add(of.get(f)); } });
  const turnOf = (pairs) => { let [s, c] = [0, 0]; for (const [from, to] of pairs) { const a = Math.atan2(to[1], to[0]) - Math.atan2(from[1], from[0]); const w = Math.hypot(...from); s += Math.sin(a) * w; c += Math.cos(a) * w; } return pairs.length ? Math.atan2(s, c) : 0; };
  const rigid = (angle, from, to) => { const [c, s] = [Math.cos(angle), Math.sin(angle)]; return (p) => { const [x, y] = [p[0] - from[0], p[1] - from[1]]; return [c * x - s * y + to[0], s * x + c * y + to[1]]; }; };
  const ends = (n, key) => key.split('_').map((v) => places.get(Number(v)).get(n).uv);
  const starts = [Math.min(island, islands.length - 1), ...islands.keys()];
  const order = [];
  for (const start of starts) {
    if (level[start] >= 0 || !links[start].size) continue;
    level[start] = 0;
    const queue = [start];
    while (queue.length) { const a = queue.shift(); order.push(a); for (const b of links[a].keys()) if (level[b] < 0) { level[b] = level[a] + 1; queue.push(b); } }
  }
  const target = new Map();
  if (midpoint) {
    for (const v of chosen) { const here = [...places.get(v)].filter(([a]) => [...links[a].values()].some((l) => l.includes(v))); if (here.length > 1) target.set(v, mean(here.map(([, p]) => p.uv))); }
    for (const a of order) {
      const at = [...target.keys()].filter((v) => places.get(v).has(a));
      const pairs = [...sides].filter(([key, on]) => on.has(a) && on.size > 1 && key.split('_').every((v) => target.has(Number(v)))).map(([key, on]) => {
        const way = (n) => { const [p, q] = ends(n, key); return [q[0] - p[0], q[1] - p[1]]; };
        // Half the way for two, towards the middle direction for more.
        const own = way(a); const others = [...on].map(way); const l = Math.hypot(...own);
        const sum = others.reduce((s, w) => { const k = Math.hypot(...w) || 1; return [s[0] + w[0] / k, s[1] + w[1] / k]; }, [0, 0]);
        return [own, Math.hypot(...sum) > 1e-9 ? sum : [-own[1] * l, own[0] * l]];
      });
      if (at.length) now[a] = rigid(turnOf(pairs), mean(at.map((v) => places.get(v).get(a).uv)), mean(at.map((v) => target.get(v))));
    }
  } else for (const a of order) {
    if (level[a]) {
      // What is already in place decides where this one goes.
      const at = []; const pairs = [];
      for (const [b, list] of links[a]) { if (level[b] >= level[a]) continue; for (const v of list) at.push([places.get(v).get(a).uv, now[b](places.get(v).get(b).uv)]); for (const [key, on] of sides) if (on.has(a) && on.has(b)) { const [p, q] = ends(a, key); const [r, s] = ends(b, key).map(now[b]); pairs.push([[q[0] - p[0], q[1] - p[1]], [s[0] - r[0], s[1] - r[1]]]); } }
      if (snap) now[a] = rigid(turnOf(pairs), mean(at.map(([p]) => p)), mean(at.map(([, q]) => q)));
    }
    for (const list of links[a].values()) for (const v of list) if (!target.has(v)) target.set(v, now[a](places.get(v).get(a).uv));
  }
  if (!target.size) return 0;
  if (snap) for (const a of order) for (const f of islands[a]) mesh.uvs[f] = mesh.uvs[f].map((p) => now[a](p));
  for (const [v, uv] of target) for (const [a, p] of places.get(v)) if ([...links[a].values()].some((l) => l.includes(v))) for (const [f, i] of p.corners) mesh.uvs[f][i] = [...uv];
  if (clearSeams && mesh.marks?.seam) for (const key of Object.keys(mesh.marks.seam)) if (key.split('_').every((v) => target.has(Number(v)))) delete mesh.marks.seam[key];
  return target.size;
}

/** All of these corners where the middle of the box round them is. */
export function weldCorners(mesh, corners) {
  const list = corners.map(([f, i]) => mesh.uvs[f][i]);
  const mid = [0, 1].map((k) => { const at = list.map((p) => p[k]); return (Math.min(...at) + Math.max(...at)) / 2; });
  for (const [f, i] of corners) mesh.uvs[f][i] = [...mid];
}

export const UV_ALIGN = ['ALIGN_S', 'ALIGN_T', 'ALIGN_U', 'ALIGN_AUTO', 'ALIGN_X', 'ALIGN_Y'];
/**
 * Corners in a line: AUTO, X and Y put them in the middle of their box, one above or beside the other (AUTO: whichever takes less moving); S puts a chain of
 * them onto the line between its ends, T along X only and U along Y only. Returns the number of points moved.
 */
export function alignCorners(mesh, corners, axis = 'ALIGN_AUTO') {
  const uv = ([f, i]) => mesh.uvs[f][i];
  if (!corners.length) return 0;
  const [lo, hi] = [Math.min, Math.max].map((fn) => [0, 1].map((k) => corners.reduce((m, c) => fn(m, uv(c)[k]), uv(corners[0])[k])));
  if (!['ALIGN_S', 'ALIGN_T', 'ALIGN_U'].includes(axis)) {
    const k = axis === 'ALIGN_X' ? 0 : axis === 'ALIGN_Y' ? 1 : hi[0] - lo[0] < hi[1] - lo[1] ? 0 : 1;
    for (const c of corners) uv(c)[k] = (lo[k] + hi[k]) / 2;
    return corners.length;
  }
  const keyOf = (c) => `${mesh.faces[c[0]][c[1]]}|${uv(c).map((x) => Math.round(x * 1e5)).join()}`;
  const points = new Map();
  for (const c of corners) { const k = keyOf(c); if (points.has(k)) points.get(k).at.push(c); else points.set(k, { at: [c], near: new Set() }); }
  for (const c of corners) { const n = mesh.faces[c[0]].length; const d = [c[0], (c[1] + 1) % n]; const [a, b] = [keyOf(c), keyOf(d)]; if (points.has(b) && a !== b) { points.get(a).near.add(b); points.get(b).near.add(a); } }
  let moved = 0;
  const seen = new Set();
  for (const [first] of points) {
    if (seen.has(first)) continue;
    const chain = [first]; seen.add(first);
    for (let i = 0; i < chain.length; i++) for (const k of points.get(chain[i]).near) if (!seen.has(k)) { seen.add(k); chain.push(k); }
    const ends = chain.filter((k) => points.get(k).near.size === 1);
    if (ends.length !== 2 || chain.length < 3) continue;
    const [a, b] = ends.map((k) => [...uv(points.get(k).at[0])]);
    const way = [b[0] - a[0], b[1] - a[1]];
    const size = way[0] ** 2 + way[1] ** 2;
    const along = axis === 'ALIGN_T' ? 1 : axis === 'ALIGN_U' ? 0 : -1;
    if (!size || (along >= 0 && Math.abs(way[along]) < 1e-12)) continue;
    for (const k of chain) {
      if (ends.includes(k)) continue;
      const p = uv(points.get(k).at[0]);
      const t = along < 0 ? ((p[0] - a[0]) * way[0] + (p[1] - a[1]) * way[1]) / size : (p[along] - a[along]) / way[along];
      const q = [a[0] + t * way[0], a[1] + t * way[1]];
      for (const c of points.get(k).at) { uv(c)[0] = q[0]; uv(c)[1] = q[1]; }
      moved++;
    }
  }
  return moved;
}
