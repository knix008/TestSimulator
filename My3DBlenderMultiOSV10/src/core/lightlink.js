// Light linking for a path traced scene: for each light, and each thing that glows, which objects it shines on (receivers) and which stop it
// (blockers). Objects go by their number in the scene (scene.triObj), as bytes: 1 for yes.
import { linkTest } from './viewlayers.js';
import { intersect } from './bvh.js';

/** A list of 0 and 1 for the scene's objects (`ids`), or null when the collection takes them all. */
export function linkMask(doc, id, ids) {
  const takes = linkTest(doc, id);
  if (!takes) return null;
  const mask = Uint8Array.from(ids, (x) => Number(takes(x)));
  return mask.includes(0) ? mask : null;
}
/** { receive, block } of an object that gives light, as masks. */
export const linkMasks = (doc, obj, ids) => ({ receive: linkMask(doc, obj.lightLinking?.receivers, ids), block: linkMask(doc, obj.lightLinking?.blockers, ids) });

/** The links of what glows: one entry for each object of the scene, or null when none has any. `glows(i)`: whether an object gives light at all. */
export function glowLinks(doc, ids, glows) {
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  const list = ids.map((id, i) => { const o = byId.get(id); if (!o?.lightLinking || !glows(i)) return null; const m = linkMasks(doc, o, ids); return m.receive || m.block ? m : null; });
  return list.some(Boolean) ? list : null;
}

/**
 * The glowing things with blockers of their own that a ray from a surface would reach if only those blockers stood in the way:
 * [{ h, ro }], the hits on them. The nearest hit of all is told by `first`.
 */
export function linkedGlows(scene, bvh, ro, rd, receiver, rays = 0) {
  const links = scene.glowLinks;
  const open = new Set();
  links.forEach((l, i) => { if (l?.block && (!l.receive || receiver < 0 || l.receive[receiver])) open.add(i); });
  const out = [];
  let p = ro;
  for (let guard = 0; open.size && guard < 256; guard++) {
    const h = intersect(scene, bvh, p[0], p[1], p[2], rd[0], rd[1], rd[2], Infinity, false, {}, rays);
    if (!h) break;
    const at = scene.triObj[h.tri];
    if (open.has(at)) { out.push({ h: { ...h }, ro: p }); open.delete(at); }
    for (const i of open) if (links[i].block[at]) open.delete(i);
    p = [p[0] + rd[0] * (h.t + 1e-4), p[1] + rd[1] * (h.t + 1e-4), p[2] + rd[2] * (h.t + 1e-4)];
  }
  return out;
}

/** What of a document the graphics card's tracer knows nothing of, in words; null when it can draw it all. */
export function beyondTheCard(doc) {
  const cam = doc.objects.find((o) => o.id === doc.activeCamera)?.data;
  return cam?.kind === 'CUSTOM' && cam.script?.source ? ['a camera written as a script', '스크립트로 쓴 카메라'] : null;
}
