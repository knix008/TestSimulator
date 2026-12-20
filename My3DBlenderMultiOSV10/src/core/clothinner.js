// Springs through the inside of a closed cloth: each corner looks inwards, a little aside at random, and is joined to what it meets there.
import { v3 } from './mesh.js';
import { seededRandom } from './seededrandom.js';
import { triTree } from './trimesh.js';

/** Normals of corners, each face counting by the angle it has there. */
export function cornerNormals(x, faces) {
  const out = new Float64Array(x.length); const at = (i) => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]];
  const dir = (a, b) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; const l = Math.hypot(...d) || 1; return d.map((c) => c / l); };
  for (const f of faces) {
    const n = [0, 0, 0];
    f.forEach((a, i) => { const p = at(a), q = at(f[(i + 1) % f.length]); n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]); });
    const l = Math.hypot(...n) || 1;
    f.forEach((a, i) => { const p = at(a); const u = dir(p, at(f[(i + 1) % f.length])), w = dir(p, at(f[(i + f.length - 1) % f.length])); const turn = Math.acos(Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1] + u[2] * w[2]))); for (let k = 0; k < 3; k++) out[a * 3 + k] += (n[k] / l) * turn; });
  }
  for (let i = 0; i < out.length; i += 3) { const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1; for (let k = 0; k < 3; k++) out[i + k] /= l; }
  return out;
}

/** Pairs [a, b] of corners. `x` at rest (flat), `tris` of the faces; `length`: the longest (0: any), `aside`: how far from straight in, `check`: only where the far side faces away. */
export function innerPairs(x, faces, tris, { length, aside, check }) {
  // In single precision, as a look may start on the wrong side of its own face by no more than a rounding: then it leads nowhere.
  const single = Math.fround; const random = seededRandom(0); const normals = cornerNormals(x, faces); const n = x.length / 3; const out = []; const seen = new Set(); const reach = single(Math.sin(aside));
  const verts = Array.from({ length: n }, (_, i) => [single(x[i * 3]), single(x[i * 3 + 1]), single(x[i * 3 + 2])]); const tree = triTree(verts, tris); if (!tree) return out;
  for (let i = 0; i < n; i++) {
    const r = [single(0.5 - random()), single(0.5 - random()), single(0.5 - random())]; const rl = Math.hypot(...r) || 1;
    const d = r.map((c, k) => single(single(-normals[i * 3 + k]) + single(single(c / rl) * reach))); const l = Math.hypot(...d) || 1; for (let k = 0; k < 3; k++) d[k] = single(d[k] / l);
    const o = verts[i].map((c, k) => single(c + single(d[k] * 1.1920929e-7)));
    const met = tree.ray(o, d, length || Infinity);
    if (!met || tris[met.face].includes(i) || (check && v3.dot(d, met.normal) < 0)) continue;
    const to = tris[met.face][0];
    const key = i < to ? `${i},${to}` : `${to},${i}`; if (seen.has(key)) continue;
    seen.add(key); out.push([i, to]);
  }
  return out;
}
