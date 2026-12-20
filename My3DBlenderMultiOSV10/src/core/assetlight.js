// Large things made light enough to have a small picture drawn of them: points that lie close together become one. What it works on is not changed.
// The work is a generator that stops now and then, so that it can be done in slices (`inSlices`) or at once (`atOnce`).
import { packThing } from './assetpacks.js';
import { createMesh } from './mesh.js';
import { objectsIn } from './viewlayers.js';

/** More points than this are drawn lightened, and then with about so many. */
export const HEAVY = 150000;
const LIGHT = 12000;
const SLICE = 8192;
/** Modifiers that make the shape and cost little; the others are for the mesh as it was. */
const KEPT = ['MIRROR', 'ARRAY'];

/** The mesh with one point for each cell of a grid that has any, `cells` along its longest side. */
export function* lightMesh(mesh, cells) {
  const { verts, faces } = mesh;
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
    if (i % SLICE === SLICE - 1) yield;
  }
  const side = Math.max(1e-12, max[0] - min[0], max[1] - min[1], max[2] - min[2]) / cells;
  const at = (v, k) => Math.min(cells - 1, Math.floor((v[k] - min[k]) / side));
  const cellOf = new Map();
  const to = new Uint32Array(verts.length);
  const sums = [];
  const first = [];
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i];
    const key = (at(v, 0) * cells + at(v, 1)) * cells + at(v, 2);
    let n = cellOf.get(key);
    if (n === undefined) { cellOf.set(key, (n = sums.length)); sums.push([0, 0, 0, 0]); first.push(i); }
    const s = sums[n];
    s[0] += v[0]; s[1] += v[1]; s[2] += v[2]; s[3]++;
    to[i] = n;
    if (i % SLICE === SLICE - 1) yield;
  }
  const out = [];
  const faceMat = mesh.faceMat ? [] : null;
  const seen = new Set();
  for (let f = 0; f < faces.length; f++) {
    const face = [];
    for (const i of faces[f]) if (!face.includes(to[i])) face.push(to[i]);
    if (face.length > 2) {
      const key = [...face].sort((a, b) => a - b).join();
      if (!seen.has(key)) { seen.add(key); out.push(face); faceMat?.push(mesh.faceMat[f] ?? 0); }
    }
    if (f % SLICE === SLICE - 1) yield;
  }
  return createMesh(sums.map(([x, y, z, n]) => [x / n, y / n, z / n]), out, { faceMat, smooth: mesh.smooth, ...(mesh.colors ? { colors: first.map((i) => mesh.colors[i]) } : {}) });
}

const points = (o) => (Array.isArray(o?.data?.verts) ? o.data.verts.length : 0);
/** Objects with their meshes made light, each in proportion to what it is of the whole; null when they are light enough. */
function* lightObjects(list) {
  const total = list.reduce((n, o) => n + points(o), 0);
  if (total <= HEAVY) return null;
  const made = new Map();
  const out = new Map();
  for (const o of list) {
    const cells = Math.max(3, Math.min(64, Math.round(Math.sqrt((LIGHT * points(o)) / total / 2))));
    const light = { modifiers: (o.modifiers ?? []).filter((m) => KEPT.includes(m.type)), particles: [] };
    // In a pack, one whose mesh is that of another only names it.
    if (o.data?.$shared) { out.set(o, { ...o, ...light }); continue; }
    if (points(o) < cells * cells * 2) { out.set(o, o); continue; }
    if (!made.has(o.data)) made.set(o.data, yield* lightMesh(o.data, cells));
    out.set(o, { ...o, ...light, data: made.get(o.data) });
  }
  return out;
}

/** An asset as it is drawn: itself, or with light meshes in the place of heavy ones. `doc`: the file, for an asset that is in it. */
export function* lightAsset(asset, doc = null) {
  if (asset.kind !== 'OBJECT' && asset.kind !== 'COLLECTION') return asset;
  const { id, name, kind } = asset;
  if (asset.block && doc) {
    const light = yield* lightObjects(kind === 'OBJECT' ? [asset.block] : objectsIn(doc, asset.block.id, true));
    if (!light) return asset;
    // Anything else that comes along is not in the picture.
    const objects = doc.objects.map((o) => light.get(o) ?? (points(o) > LIGHT ? { ...o, data: createMesh() } : o));
    return { id, name, kind, pack: packThing({ ...doc, objects }, kind, light.get(asset.block) ?? asset.block) };
  }
  if (asset.object) { const light = yield* lightObjects([asset.object]); return light ? { ...asset, object: light.get(asset.object) } : asset; }
  const { pack } = asset;
  const light = pack?.blocks.OBJECT ? yield* lightObjects(pack.blocks.OBJECT) : null;
  return light ? { id, name, kind, pack: { ...pack, blocks: { ...pack.blocks, OBJECT: pack.blocks.OBJECT.map((o) => light.get(o)) } } } : asset;
}

export function atOnce(work) { let step = work.next(); while (!step.done) step = work.next(); return step.value; }
/** Does it a few milliseconds at a time; `wanted()` says whether it still has to be done, else null comes out. */
export async function inSlices(work, wanted = () => true, ms = 8) {
  for (;;) {
    const end = performance.now() + ms;
    while (performance.now() < end) { const step = work.next(); if (step.done) return step.value; }
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    if (!wanted()) return null;
  }
}
