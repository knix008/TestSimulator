// What a view layer leaves out of its picture, whole kinds at a time: layer.without = { sky, solid, strand, volumes, pencil, motionBlur }, true when off.
//   sky      the world: it is black and gives no light, its air too
//   solid    every surface, with the fog and smoke inside one; a surface's hair stays
//   strand   hair curves and particle hair
//   volumes  volume objects
import { activeLayer } from './viewlayers.js';

export const LAYER_PARTS = ['sky', 'solid', 'strand', 'volumes', 'pencil', 'motionBlur'];
const ALL = Object.freeze(Object.fromEntries(LAYER_PARTS.map((k) => [k, true])));
/** { sky, solid, … }: what is drawn. */
export function layerParts(doc, layer = activeLayer(doc)) {
  const off = layer?.without;
  return off && LAYER_PARTS.some((k) => off[k]) ? Object.fromEntries(LAYER_PARTS.map((k) => [k, !off[k]])) : ALL;
}
export function setLayerPart(layer, part, on) {
  if (on) { if (layer.without) { delete layer.without[part]; if (!Object.keys(layer.without).length) delete layer.without; } } else (layer.without ??= {})[part] = true;
}

const dark = new WeakMap();
/** The world as a layer has it: the same one, or the dark one with its distances. */
export function layerWorld(layer, world) {
  if (!layer?.without?.sky || !world) return world;
  if (!dark.has(world)) dark.set(world, {});
  return Object.assign(dark.get(world), { ...world, color: [0, 0, 0], strength: 0, useNodes: false });
}
/** The document with that world, for views that show the picture as it will be rendered. */
export const underSky = (doc) => (activeLayer(doc)?.without?.sky ? { ...doc, world: layerWorld(activeLayer(doc), doc.world) } : doc);

/** Which kinds an object is of, as it stands: null for what no switch is about. */
export const partOfObject = (obj) => ({ GPENCIL: 'pencil', VOLUME: 'volumes', CURVES: 'strand', POINTCLOUD: null })[obj?.type] ?? (['GPENCIL', 'VOLUME', 'CURVES', 'POINTCLOUD'].includes(obj?.type) ? null : 'solid');
/** Whether a volume of sceneVolumes is drawn: one inside a mesh goes with the mesh. */
export const showsVolume = (parts, obj) => parts[obj?.type === 'VOLUME' ? 'volumes' : 'solid'];

/** For each face of a mesh whether it is drawn, or true for all and false for none. Geometry nodes may put hair beside surfaces. */
export function drawnFaces(parts, obj, mesh) {
  if (parts.solid && parts.strand) return true;
  const own = partOfObject(obj);
  const strands = mesh?._strands;
  if (!strands?.length || own === 'strand') return own === null || parts[own];
  const keep = new Uint8Array(mesh.faces.length).fill(parts.solid ? 1 : 0);
  for (const s of strands) keep.fill(parts.strand ? 1 : 0, s.first, s.first + s.count);
  return keep;
}
/** The triangles of toTriangles on the faces kept. */
export function keptTriangles(tri, keep) {
  const take = [];
  tri.triFace.forEach((f, k) => { if (keep[f]) take.push(k); });
  const out = { ...tri };
  const count = tri.triMat.length;
  for (const [name, list] of Object.entries(tri)) {
    const per = list?.length / count;
    if (!count || !Number.isInteger(per) || per === 0) continue;
    const next = new (Array.isArray(list) ? Array : list.constructor)(take.length * per);
    take.forEach((k, i) => { for (let j = 0; j < per; j++) next[i * per + j] = list[k * per + j]; });
    out[name] = next;
  }
  return out;
}
