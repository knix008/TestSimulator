// The view layers of other scenes that the compositor reads, as documents to render beside the scene's own.
import { scenesRead, sceneKey } from '../core/comp/renderlayers.js';
import { setFrame } from '../core/doc.js';
import { copyOf } from '../core/motion.js';
import { SCENE_FIELDS } from '../core/scenes.js';
import { layerDocument, renderedLayers } from '../core/viewlayers.js';

/** Another scene as a document of its own at this one's frame, drawn at this one's size. The scene itself stays as it is. */
function sceneAt(doc, id, state) {
  const { width, height, percent } = doc.render;
  const copy = copyOf({ ...doc, ...Object.fromEntries(SCENE_FIELDS.map((key) => [key, state[key]])), activeScene: id, compositorEnabled: false, compositor: null });
  Object.assign(copy.render, { width, height, percent });
  setFrame(copy, doc.frame);
  return copy;
}

/** What other scenes must draw before a document's compositor can run. `_part` is what the picture is called for the Render Layers nodes. */
export function otherScenes(doc) {
  const made = new Map();
  return scenesRead(doc).flatMap(({ scene, layer, state }) => {
    if (!made.has(scene)) made.set(scene, sceneAt(doc, scene, state));
    const copy = made.get(scene);
    const from = layer ? copy.viewLayers?.find((l) => l.id === layer) : renderedLayers(copy)[0];
    return from && copy.objects.some((o) => o.id === copy.activeCamera) ? [{ ...layerDocument(copy, from), _part: sceneKey(scene, layer) }] : [];
  });
}
