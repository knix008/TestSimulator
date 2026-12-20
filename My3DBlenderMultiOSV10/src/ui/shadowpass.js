// The Shadow pass of a render by any engine, worked out beside the window.
import { movingScene } from '../core/motion.js';
import { shadowImage, shadowRow, shadowTree } from '../core/shadowpass.js';
import { activeLayer } from '../core/viewlayers.js';

export const wantsShadow = (doc) => Boolean(activeLayer(doc)?.usePass?.shadow);
const samplesOf = (doc) => Math.max(4, Math.min(64, doc.render.engine === 'REALTIME' ? 16 : doc.render.samples ?? 16));
const sceneOf = (doc, { width, height }, images) => Object.assign(movingScene(doc, { width, height, images }), { images });
/** The passes with the Shadow pass, when the view layer asks for it. `threads`: how many workers at most. */
export async function withShadow(doc, image, passes, { images = {}, signal = null, threads = 0 } = {}) {
  if (!wantsShadow(doc) || passes?.lightShadow) return passes;
  const { width, height } = image;
  const scene = sceneOf(doc, image, images);
  const rows = [];
  const workers = [];
  const stop = () => { for (const w of workers) w.terminate(); };
  try {
    await new Promise((resolve, reject) => {
      let [next, done] = [0, 0];
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('Cancelled'), { cancelled: true })));
      const count = Math.min(height, doc.render.threads || threads || Math.max(1, Math.min(16, (navigator.hardwareConcurrency || 4) - 1)));
      for (let i = 0; i < count; i++) {
        const w = new Worker(new URL('../platform/shadow-worker.js', import.meta.url), { type: 'module' });
        workers.push(w);
        w.onerror = (e) => reject(new Error(e.message || 'The shadow worker failed'));
        w.onmessage = ({ data: m }) => {
          if (m.row) { rows[m.y] = m.row; done++; }
          if (done === height) resolve(); else if (next < height) w.postMessage({ y: next++, samples: samplesOf(doc) });
        };
        w.postMessage({ scene });
      }
    });
  } finally { stop(); }
  return { ...passes, lightShadow: shadowImage(rows, width, height) };
}
/** The same at once, for a frame that cannot wait. */
export function withShadowNow(doc, image, passes, images = {}) {
  if (!wantsShadow(doc)) return passes;
  const scene = sceneOf(doc, image, images);
  const tree = shadowTree(scene);
  return { ...passes, lightShadow: shadowImage(Array.from({ length: image.height }, (_, y) => shadowRow(scene, tree, y, { samples: 4 })), image.width, image.height) };
}
