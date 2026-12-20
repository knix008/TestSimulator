// Drawings with effects, or with layers that blend, in renders: each is drawn by itself, with everything in front of it cut out, goes through its effects, and is laid over the
// finished light, the farthest first.
import { Matrix4, Vector3 } from 'three';
import { cameraData, getObject, isVisible, worldMatrix } from '../core/doc.js';
import { applyEffects, effectFrame, onto, projector, shownEffects, toEffects } from '../core/gpencilfx.js';
import { hasBlends, layerSets, layersTogether, standsApart } from '../core/gpencilblend.js';
import { drawnData } from '../core/gn/scene.js';
import { layerParts } from '../core/layerparts.js';
import { renderCamera } from './realtime.js';

const drawn = (doc, render) => (layerParts(doc).pencil ? doc.objects.filter((o) => o.type === 'GPENCIL' && isVisible(doc, o) && !(render && o.hideRender) && standsApart(doc, o, { render })) : []);
/** The drawings with effects or layers that blend, the farthest from the eye first. `view`: world to camera. */
export function effectDrawings(doc, view, { render = false } = {}) {
  const p = new Vector3();
  const far = (o) => p.setFromMatrixPosition(worldMatrix(doc, o)).applyMatrix4(view).z;
  return drawn(doc, render).map((o) => [far(o), o]).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
}
/** The document for an engine, without the drawings that are laid over its picture later; the document itself when there are none. */
export function withoutDrawings(doc, { render = true } = {}) {
  const gone = new Set(drawn(doc, render));
  return gone.size ? { ...doc, _whole: doc, objects: doc.objects.map((o) => (gone.has(o) ? { ...o, hideRender: true } : o)) } : doc;
}
/** One drawing alone, with holes where others stand in front of it. `set`: only these of its layers, which the processor draws without chance. */
function alone(doc, obj, others, set = null) {
  const r = doc.render;
  return {
    ...doc, _whole: undefined, world: { ...doc.world, color: [0, 0, 0], strength: 0, useNodes: false }, compositorEnabled: false,
    render: { ...r, filmTransparent: true, denoise: false, useCropBorder: false, freestyle: { ...r.freestyle, enabled: false }, samples: Math.min(64, r.samples ?? 32), bounces: 1, ...(set ? { engine: 'PATH' } : {}) },
    viewLayers: doc.viewLayers?.map((l) => ({ ...l, usePass: {}, samples: 0 })),
    objects: doc.objects.map((o) => (o === obj ? { ...o, effects: undefined, ...(set ? { data: { ...o.data, only: set } } : {}) } : o.type === 'LIGHT' || o.type === 'CAMERA' ? o : others.includes(o) ? { ...o, hideRender: true } : { ...o, holdout: true })),
  };
}
/** Where an object's effects are in the picture of a camera. */
export function frameOf(doc, obj, camera, width, height) {
  const project = projector(camera.matrixWorldInverse, camera.projectionMatrix, width, height);
  const place = (o) => new Vector3().setFromMatrixPosition(worldMatrix(doc, o)).toArray();
  const frame = effectFrame(project, worldMatrix(doc, obj), width, height, { placeOf: (id) => { const o = getObject(doc, id); return o ? project(place(o)) : null; } });
  const eye = getObject(doc, doc.activeCamera);
  const lens = eye && cameraData(doc, eye);
  if (lens?.dofEnabled) {
    const depth = -new Vector3(...place(obj)).applyMatrix4(camera.matrixWorldInverse).z;
    const radius = (lens.kind === 'ORTHO' ? 1 : (lens.lens ?? 50) / 1000) / (2 * Math.max(1e-5, lens.fstop || 2.8));
    const focus = Math.max(1e-3, lens.dofObject && getObject(doc, lens.dofObject) ? -new Vector3(...place(getObject(doc, lens.dofObject))).applyMatrix4(camera.matrixWorldInverse).z : lens.dofFocus ?? 10);
    frame.blur = ((radius * Math.abs(depth - focus)) / focus) * project(place(obj))[2];
  }
  return frame;
}
/** The render with its drawings on it. `trace(doc)`: promise of the light of a document, { width, height, data }. */
export async function withDrawings(doc, image, trace) {
  const whole = doc._whole;
  if (!whole) return image;
  const { width, height } = image;
  const camera = renderCamera(whole, width, height);
  const list = effectDrawings(whole, camera.matrixWorldInverse ?? new Matrix4(), { render: true });
  for (const obj of list) {
    let pic = null;
    if (hasBlends(obj)) {
      const sets = layerSets(drawnData(whole, obj, whole.frame, true));
      const lights = [];
      for (const set of sets) lights.push(await trace(alone(whole, obj, list, set)));
      if (!sets.length) continue;
      pic = layersTogether(sets, lights);
    } else pic = toEffects(await trace(alone(whole, obj, list)));
    image = onto(image, applyEffects(pic, shownEffects(whole, obj, { render: true }), frameOf(whole, obj, camera, width, height)));
  }
  return image;
}
