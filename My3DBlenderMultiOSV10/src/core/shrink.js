// Onto a surface: the nearest point, a vertex, along a line, or where the surface's own smooth normal passes through; and how far from it and on which side
// to stay. The Shrinkwrap modifier and constraint share it.
import { closestOnTriangle, faceNormal, v3 } from './mesh.js';

export const WRAP_SIDES = ['ON_SURFACE', 'INSIDE', 'OUTSIDE', 'OUTSIDE_SURFACE', 'ABOVE_SURFACE'];

/** Vertex normals in which each face counts by its angle there. */
export function angleNormals(mesh) {
  const out = mesh.verts.map(() => [0, 0, 0]);
  for (const face of mesh.faces) {
    const n = faceNormal(mesh, face);
    face.forEach((v, k) => {
      const to = (i) => v3.norm(v3.sub(mesh.verts[face[(k + i + face.length) % face.length]], mesh.verts[v]));
      const angle = Math.acos(Math.max(-1, Math.min(1, v3.dot(to(-1), to(1)))));
      for (let c = 0; c < 3; c++) out[v][c] += n[c] * angle;
    });
  }
  return out.map((n, i) => (v3.len(n) > 1e-12 ? v3.norm(n) : v3.len(mesh.verts[i]) > 0 ? v3.norm(mesh.verts[i]) : [0, 0, 1]));
}

const gap = (node, p) => { let s = 0; for (let k = 0; k < 3; k++) { const d = Math.max(node.lo[k] - p[k], 0, p[k] - node.hi[k]); s += d * d; } return s; };
function crosses(node, p, inv, far) {
  let [a, b] = [0, far];
  for (let k = 0; k < 3; k++) {
    let [t0, t1] = [(node.lo[k] - 1e-7 - p[k]) * inv[k], (node.hi[k] + 1e-7 - p[k]) * inv[k]];
    if (t0 > t1) [t0, t1] = [t1, t0];
    if (t0 > a) a = t0;
    if (t1 < b) b = t1;
    if (a > b) return false;
  }
  return true;
}

/**
 * Queries on a mesh: nearest(p), vertex(p), along(p, way, { far, cull }), through(p); each answers { point, normal, distance, above() } or null.
 * `smooth`: whether its shading normals, which `above` gives, bend over its faces.
 */
export function surfaceQueries(mesh, { smooth = Boolean(mesh.smooth) } = {}) {
  const tris = [];
  const flat = mesh.faces.map((face) => faceNormal(mesh, face));
  mesh.faces.forEach((face, f) => {
    for (let i = 1; i < face.length - 1; i++) {
      const v = [face[0], face[i], face[i + 1]];
      const p = v.map((n) => mesh.verts[n]);
      const normal = v3.cross(v3.sub(p[1], p[0]), v3.sub(p[2], p[0]));
      const size = v3.len(normal);
      if (size < 1e-18) continue;
      tris.push({ f, v, corners: [0, i, i + 1], p, n: v3.mul(normal, 1 / size), lo: [0, 1, 2].map((k) => Math.min(p[0][k], p[1][k], p[2][k])), hi: [0, 1, 2].map((k) => Math.max(p[0][k], p[1][k], p[2][k])) });
    }
  });
  const build = (list) => {
    const lo = [0, 1, 2].map((k) => list.reduce((s, t) => Math.min(s, t.lo[k]), Infinity));
    const hi = [0, 1, 2].map((k) => list.reduce((s, t) => Math.max(s, t.hi[k]), -Infinity));
    if (list.length <= 6) return { lo, hi, list };
    const axis = [0, 1, 2].reduce((best, k) => (hi[k] - lo[k] > hi[best] - lo[best] ? k : best), 0);
    const sorted = [...list].sort((a, b) => a.lo[axis] + a.hi[axis] - b.lo[axis] - b.hi[axis]);
    const half = sorted.length >> 1;
    return { lo, hi, kids: [build(sorted.slice(0, half)), build(sorted.slice(half))] };
  };
  const root = tris.length ? build(tris) : null;
  let points = null;
  const shares = (t, q) => {
    const [ab, ac, aq] = [v3.sub(t.p[1], t.p[0]), v3.sub(t.p[2], t.p[0]), v3.sub(q, t.p[0])];
    const [d00, d01, d11, d20, d21] = [v3.dot(ab, ab), v3.dot(ab, ac), v3.dot(ac, ac), v3.dot(aq, ab), v3.dot(aq, ac)];
    const den = d00 * d11 - d01 * d01;
    const [v, w] = [(d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den];
    return [1 - v - w, v, w];
  };
  const mix = (list, w) => v3.norm([0, 1, 2].map((k) => list.reduce((s, n, i) => s + n[k] * w[i], 0)));
  const found = (t, q, distance, normal = t.n) => ({
    point: q, normal, distance, face: t.f,
    /** The normal as it is shaded there. */
    above: () => { const own = mesh.cornerNormals?.[t.f]; if (!own && !smooth) return flat[t.f]; points ??= angleNormals(mesh); return mix(own ? t.corners.map((c) => own[c]) : t.v.map((v) => points[v]), shares(t, q)); },
  });
  const search = (p, onTri) => {
    let best = Infinity;
    const visit = (node) => {
      if (node.list) { for (const t of node.list) best = Math.min(best, onTri(t, best)); return; }
      const [a, b] = node.kids.map((n) => [gap(n, p), n]);
      for (const [d, n] of a[0] <= b[0] ? [a, b] : [b, a]) if (d < best) visit(n);
    };
    if (root) visit(root);
  };
  const api = {
    nearest(p) {
      let hit = null;
      search(p, (t, best) => { const q = closestOnTriangle(p, ...t.p); const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < best) hit = [t, q, d]; return d; });
      return hit && found(hit[0], hit[1], Math.sqrt(hit[2]));
    },
    vertex(p) {
      let [best, d] = [null, Infinity];
      mesh.verts.forEach((v, i) => { const k = (p[0] - v[0]) ** 2 + (p[1] - v[1]) ** 2 + (p[2] - v[2]) ** 2; if (k < d) { d = k; best = i; } });
      return best == null ? null : { point: [...mesh.verts[best]], distance: Math.sqrt(d), normal: null, above: () => null };
    },
    /** The first face met; with `cull` nothing, when that is one seen from its 'FRONT' or its 'BACK'. */
    along(p, way, { far = Infinity, cull = 'OFF' } = {}) {
      if (!root) return null;
      const d = v3.norm(way);
      const inv = d.map((x) => 1 / (Math.abs(x) < 1e-12 ? 1e-12 : x));
      let hit = null;
      let reach = far;
      const visit = (node) => {
        if (!crosses(node, p, inv, reach)) return;
        if (!node.list) { node.kids.forEach(visit); return; }
        for (const t of node.list) {
          const slope = v3.dot(t.n, d);
          if (Math.abs(slope) < 1e-12) continue;
          const at = v3.dot(v3.sub(t.p[0], p), t.n) / slope;
          if (at < 0 || at >= reach) continue;
          const q = v3.add(p, v3.mul(d, at));
          const w = shares(t, q);
          if (w.some((x) => x < -1e-6)) continue;
          reach = at;
          hit = [t, q, at];
        }
      };
      visit(root);
      const slope = hit && v3.dot(hit[0].n, d);
      return hit && !((cull === 'FRONT' && slope < 0) || (cull === 'BACK' && slope > 0)) ? found(...hit) : null;
    },
    /** The nearest place whose normal, smooth over the whole surface, points at `p` or away from it. The nearest place of all where there is none. */
    through(p) {
      points ??= angleNormals(mesh);
      let hit = null;
      search(p, (t, best) => {
        const n = t.v.map((i) => points[i]);
        // p = q(v, w) + h·n(v, w): three equations for v, w and h, solved by Newton steps from the nearest point.
        const start = shares(t, closestOnTriangle(p, ...t.p));
        let [v, w] = [start[1], start[2]];
        const [pb, pc, nb, nc] = [v3.sub(t.p[1], t.p[0]), v3.sub(t.p[2], t.p[0]), v3.sub(n[1], n[0]), v3.sub(n[2], n[0])];
        let h = v3.dot(v3.sub(p, v3.add(t.p[0], v3.add(v3.mul(pb, v), v3.mul(pc, w)))), t.n);
        for (let k = 0; k < 20; k++) {
          const normal = v3.add(n[0], v3.add(v3.mul(nb, v), v3.mul(nc, w)));
          const q = v3.add(t.p[0], v3.add(v3.mul(pb, v), v3.mul(pc, w)));
          const r = v3.sub(p, v3.add(q, v3.mul(normal, h)));
          if (v3.len(r) < 1e-10) break;
          const [a, b] = [v3.add(pb, v3.mul(nb, h)), v3.add(pc, v3.mul(nc, h))];
          const det = v3.dot(a, v3.cross(b, normal));
          if (Math.abs(det) < 1e-14) return Infinity;
          v += v3.dot(r, v3.cross(b, normal)) / det;
          w += v3.dot(a, v3.cross(r, normal)) / det;
          h += v3.dot(a, v3.cross(b, r)) / det;
        }
        if (!(v > -1e-6 && w > -1e-6 && v + w < 1 + 1e-6)) return Infinity;
        const q = v3.add(t.p[0], v3.add(v3.mul(pb, v), v3.mul(pc, w)));
        const way = v3.sub(p, q);
        const normal = mix(n, [1 - v - w, v, w]);
        const d = v3.dot(way, way);
        if (d > 1e-12 && Math.abs(v3.dot(way, normal)) < Math.sqrt(d) * 0.999) return Infinity;
        if (d < best) hit = [t, q, Math.sqrt(d), normal];
        return d;
      });
      return hit ? found(...hit) : api.nearest(p);
    },
  };
  return api;
}

/** Where to stand for a point that met the surface at `hit`, `distance` away from it, on the side asked for. */
export function standOff(p, hit, distance, side = 'ON_SURFACE') {
  if (!hit.normal) {
    // Towards a vertex, stopping short of it.
    return hit.distance > 1e-9 ? v3.lerp(p, hit.point, (hit.distance - distance) / hit.distance) : p;
  }
  if (side === 'ABOVE_SURFACE') return distance ? v3.add(hit.point, v3.mul(hit.above(), distance)) : hit.point;
  const away = v3.sub(p, hit.point);
  const d = v3.len(away);
  const force = side === 'INSIDE' ? -1 : side === 'ON_SURFACE' ? 0 : 1;
  const snap = side === 'ON_SURFACE' || side === 'OUTSIDE_SURFACE';
  if (d < 1e-7) return snap || distance > 0 ? v3.add(hit.point, v3.mul(hit.normal, distance * (force || 1))) : p;
  if (side === 'ON_SURFACE') return v3.add(hit.point, v3.mul(away, distance / d));
  const own = v3.dot(away, hit.normal) < 0 ? -1 : 1;
  return snap || own * force * d < distance ? v3.add(hit.point, v3.mul(away, (own * force * distance) / d)) : p;
}
