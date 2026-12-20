// A held mesh goes along with undo: what the step changed is put into it, so that nothing has to be made anew for the rest.
import { colorsOf } from './paintlayers.js';
import { flatWeights } from './paintstroke.js';
import { meanColors } from './attributes.js';

const FIXED = ['faces', 'uvs', 'faceMat', 'shapeKeys', 'smooth'];
const short = (a) => !Array.isArray(a) || a.length < 1024;
const alike = (a, b) => a === b || (short(a) && short(b) && JSON.stringify(a ?? null) === JSON.stringify(b ?? null));

/** Puts another state of its mesh into a held one: `mesh` has the same faces. Returns false when it differs in more than strokes change. */
export function followMesh(live, mesh) {
  if (live.remade || live.rest || live.kept) return false;
  const { saved: was } = live;
  if (mesh.verts.length !== live.vertCount || mesh.faces.length !== was.count) return false;
  if (FIXED.some((key) => !alike(was[key], mesh[key])) || !alike(was.loose, mesh.loose)) return false;
  const verts = new Set();
  const faces = new Set();
  const moved = [];
  const { pos, dirty } = live;
  for (let v = 0; v < live.vertCount; v++) {
    const p = mesh.verts[v];
    if (p[0] === pos[v * 3] && p[1] === pos[v * 3 + 1] && p[2] === pos[v * 3 + 2]) continue;
    pos[v * 3] = p[0]; pos[v * 3 + 1] = p[1]; pos[v * 3 + 2] = p[2];
    moved.push(v);
  }
  live.mesh = mesh;
  if (!alike(was.mask, mesh.mask)) {
    const now = mesh.mask ? Array.from({ length: live.vertCount }, (_, i) => mesh.mask[i] ?? 0) : null;
    for (let v = 0; v < live.vertCount; v++) if ((live.mask?.[v] ?? 0) !== (now?.[v] ?? 0)) verts.add(v);
    live.mask = now;
  }
  if (!alike(was.hideV, mesh.hideV) || !alike(was.hideF, mesh.hideF)) {
    const gone = new Uint8Array(mesh.faces.length);
    for (const f of mesh.hideF ?? []) gone[f] = 1;
    live.hideV.fill(0);
    for (const v of mesh.hideV ?? []) live.hideV[v] = 1;
    for (let t = 0; t < live.triCount; t++) if (live.hideT[t] !== gone[live.face[t]]) { live.hideT[t] = gone[live.face[t]]; dirty.add(t); }
  }
  const sets = mesh.faceSets;
  if (!alike(was.faceSets, sets)) {
    if (!sets) { live.sets = null; for (let t = 0; t < live.triCount; t++) dirty.add(t); } else {
      const fresh = !live.sets;
      live.sets ??= new Int32Array(live.triCount).fill(1);
      for (let t = 0; t < live.triCount; t++) { const s = sets[live.face[t]] ?? 1; if (fresh || live.sets[t] !== s) { live.sets[t] = s; dirty.add(t); } }
    }
  }
  const layer = colorsOf(mesh, false);
  const before = was.colors ?? was.painted ?? null;
  const values = layer?.values ?? null;
  if (before !== values && !alike(before, values)) {
    if (!before || !values || before.length !== values.length) for (let t = 0; t < live.triCount; t++) dirty.add(t);
    else if (layer.corners) { let at = 0; for (let f = 0; f < mesh.faces.length; f++) for (let k = 0; k < mesh.faces[f].length; k++, at++) if (before[at] !== values[at]) faces.add(f); }
    else for (let v = 0; v < values.length; v++) if (before[v] !== values[v]) verts.add(v);
    live.colors = mesh.colors ? mesh.colors.slice() : meanColors(mesh);
  }
  if (was.vgroups !== mesh.vgroups) (mesh.vgroups ?? []).forEach((g, i) => {
    const last = was.vgroups?.[i];
    if (last && last !== g && last.w === g.w) return;
    const a = last ? flatWeights(live, last).now.slice() : null;
    const b = flatWeights(live, g).now;
    for (let v = 0; v < live.vertCount; v++) if (!a || a[v] !== b[v]) verts.add(v);
  });
  if (faces.size) for (let t = 0; t < live.triCount; t++) if (faces.has(live.face[t])) dirty.add(t);
  for (const v of verts) for (let c = live.head[v]; c >= 0; c = live.next[c]) dirty.add((c / 3) | 0);
  if (moved.length) live.settle(moved);
  live.movedVerts.clear();
  live.maskChanged = live.setsChanged = live.colorsChanged = live.hideChanged = false;
  live.persistent = null;
  live.saved = live.savedState();
  return true;
}
