// What a Render Layers node hands out, and which scenes besides its own a compositor tree reads.
import { blank } from './kit.js';

const alphas = new WeakMap(); // picture → its alpha as a grey picture
/** How much of each pixel of a render is covered. */
export function alphaOf(image) {
  if (!image?.data) return 1;
  if (!alphas.has(image)) {
    const alpha = blank(image.width, image.height);
    for (let i = 0; i < alpha.data.length; i += 4) { alpha.data.fill(image.data[i + 3], i, i + 3); alpha.data[i + 3] = 1; }
    alpha.grey = true;
    alphas.set(image, alpha);
  }
  return alphas.get(image);
}

/** Another scene a node names, as kept in the document; null for the one at hand, undefined for one that is gone. */
export const otherScene = (doc, id) => (!id || id === doc.activeScene ? null : doc.scenes?.find((s) => s.id === id)?.state ?? undefined);
/** What another scene's view layer is called among the pictures of a render. */
export const sceneKey = (scene, layer) => `${scene}|${layer || ''}`;

/** The picture and passes of the scene and view layer a node names, or of the render itself. */
export function layerPasses(node, ctx) {
  const layers = ctx.passes?.layers;
  const { scene, layer: id } = node.values ?? {};
  if (scene && ctx.doc && scene !== ctx.doc.activeScene) { const its = layers?.[sceneKey(scene, id)]; return { render: its?.image, passes: its?.passes }; }
  if (!id) return ctx;
  // One that was not drawn, or is there no more, is empty.
  if (layers && Object.keys(layers).some((key) => !key.includes('|'))) return { render: layers[id]?.image, passes: layers[id]?.passes };
  return ctx.doc && ctx.doc.activeViewLayer !== id ? {} : ctx;
}

const everyNode = (graph) => (graph?.nodes ?? []).flatMap((n) => (n.muted ? [] : n.type === 'GROUP' ? everyNode(n.group?.graph) : [n]));
/** The view layers of other scenes a document's tree reads: [{ scene, layer, state }], none when it reads only its own. */
export function scenesRead(doc) {
  const out = new Map();
  if (doc.compositorEnabled && doc.compositor) for (const node of everyNode(doc.compositor)) {
    if (node.type !== 'CMP_RENDER_LAYERS' && !(node.type === 'CMP_CRYPTOMATTE' && node.values?.from !== 'IMAGE')) continue;
    const { scene, layer } = node.values ?? {};
    const state = otherScene(doc, scene);
    if (state) out.set(sceneKey(scene, layer), { scene, layer, state });
  }
  return [...out.values()];
}
