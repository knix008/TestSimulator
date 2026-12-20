// Where things were a frame ago and will be a frame on: what the Vector pass is made of.
import { deserialize, serialize, setFrame } from './doc.js';
import { buildRenderScene } from './pathtracer.js';

/** The document at another frame, on its own; what was baked goes along. */
function documentAt(doc, frame) {
  const copy = deserialize(serialize(doc));
  copy.objects.forEach((o, i) => {
    const cache = doc.objects[i]?.cache;
    if (!cache) return;
    o.cache = { ...cache };
    // Baked particles are kept by their system, and the copy has systems of its own.
    if (cache.particles instanceof Map) o.cache.particles = new Map((o.particles ?? []).flatMap((s, k) => { const baked = cache.particles.get(doc.objects[i].particles?.[k]); return baked ? [[s, baked]] : []; }));
  });
  setFrame(copy, frame);
  return copy;
}

/**
 * Adds to a scene to be rendered where its triangles and its camera are one frame earlier and later. When a frame has other triangles (particles
 * were born, a mesh changed) that side counts as still.
 */
export function addMotion(doc, scene, options = {}) {
  const side = (frame) => {
    const other = buildRenderScene(documentAt(doc, frame), { ...options, width: scene.width, height: scene.height });
    return { positions: other.positions.length === scene.positions.length ? other.positions : scene.positions, camera: other.camera };
  };
  scene.motion = { before: side(doc.frame - 1), after: side(doc.frame + 1) };
  return scene;
}
