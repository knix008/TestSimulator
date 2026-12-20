// Drawing on what is in the scene: where a line of sight first meets a surface.
import { evaluatedMesh, worldMatrix } from './doc.js';
import { buildBVH, intersect } from './bvh.js';
import { v3 } from './mesh.js';

const SOLID = ['MESH', 'CURVE', 'SURFACE', 'TEXT', 'META'];
/** The triangles of everything seen but drawings, in the space `back` leads into. */
export function surfacesOf(doc, back, only = null) {
  const out = [];
  for (const o of only ?? doc.objects) {
    if (o.hide || !SOLID.includes(o.type)) continue;
    const mesh = evaluatedMesh(doc, o);
    if (!mesh?.faces?.length) continue;
    const e = back.clone().multiply(worldMatrix(doc, o)).elements;
    const at = mesh.verts.map((p) => [0, 1, 2].map((k) => e[k] * p[0] + e[4 + k] * p[1] + e[8 + k] * p[2] + e[12 + k]));
    for (const f of mesh.faces) for (let k = 1; k + 1 < f.length; k++) out.push(...at[f[0]], ...at[f[k]], ...at[f[k + 1]]);
  }
  return Float32Array.from(out);
}
/** A function that gives the place under a pixel, `offset` above the surface there; null where there is none. */
export function nextSurface(ctx, obj, view, offset = 0) {
  const back = worldMatrix(ctx.doc, obj).clone().invert();
  const positions = surfacesOf(ctx.doc, back);
  const bvh = positions.length ? buildBVH(positions) : null;
  return (sx, sy) => {
    if (!bvh) return null;
    const { origin, direction } = view.ray(sx, sy);
    const hit = intersect({ positions }, bvh, ...origin, ...direction, Infinity);
    if (!hit) return null;
    const p = v3.add(origin, v3.mul(direction, hit.t));
    if (!offset) return p;
    const c = [0, 3, 6].map((k) => Array.from(positions.subarray(hit.tri * 9 + k, hit.tri * 9 + k + 3)));
    const n = v3.norm(v3.cross(v3.sub(c[1], c[0]), v3.sub(c[2], c[0])));
    return v3.add(p, v3.mul(n, v3.dot(n, direction) > 0 ? -offset : offset));
  };
}
