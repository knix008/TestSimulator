// The edges of a mesh as drawing and picking need them every frame: made once, and kept for as long as the faces join the same corners.
import { edgeMap } from './mesh.js';

const held = new WeakMap(); // the list of faces → what was made of it

/** A number for how the corners are joined: it changes when any face or loose edge does. Reading it costs far less than making the edges. */
export function topologyOf(mesh) {
  let n = 0x811c9dc5 ^ mesh.faces.length;
  for (const f of mesh.faces) {
    for (let i = 0; i < f.length; i++) n = Math.imul(n ^ f[i], 0x01000193);
    n = Math.imul(n ^ 0x5bd1e995, 0x01000193);
  }
  for (const e of mesh.loose ?? []) n = Math.imul(Math.imul(n ^ e[0], 0x01000193) ^ e[1], 0x01000193);
  return n;
}

/** The edges of a mesh: { map (as edgeMap gives it), keys, list, print }. They are shared: look, do not change. */
export function sharedEdges(mesh, print = topologyOf(mesh)) {
  const was = held.get(mesh.faces);
  if (was && was.print === print && was.count === mesh.faces.length) return was;
  const map = edgeMap(mesh);
  const made = { print, count: mesh.faces.length, map, keys: [...map.keys()], list: [...map.values()] };
  held.set(mesh.faces, made);
  return made;
}
