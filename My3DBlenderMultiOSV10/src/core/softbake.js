// Soft bodies of a scene, baked: where the mesh and what it meets are in each frame, and what the body (softsim.js) makes of it.
import { Matrix4 } from 'three';
import { edgesOf, obstacles, overFrames, ownCorners, trianglesOf, weightsOf, worldCorners } from './clothbake.js';
import { collisionOf } from './clothsettings.js';
import { evaluatedMesh, simulatedInput, worldMatrix } from './doc.js';
import { fieldsForce, gravityWeight, prepareFields } from './fields.js';
import { makeSoftWall } from './softcontact.js';
import { upgradeSoftBody, defaultSoftBody } from './softsettings.js';
import { SoftSheet } from './softsim.js';

/** Writes obj.cache.cloth[frame] = the corners in the object's own space, and gives the number of frames. */
export function bakeSoftBody(doc, obj, { start = doc.frameStart, end = doc.frameEnd } = {}) {
  const set = { ...defaultSoftBody(), ...upgradeSoftBody(obj.softBody ?? {}, { fps: doc.fps }) }; const frames = {}; (obj.cache ??= {}); delete obj.cache.cloth;
  let sheet = null, last = null; const walls = new Map();
  overFrames(doc, start, end, (frame, alive) => {
    const mesh = frame === start || alive ? simulatedInput(doc, obj) : last; last = mesh; const space = worldMatrix(doc, obj); const inverse = new Matrix4().copy(space).invert();
    if (frame === start) { frames[frame] = mesh.verts.map((v) => [...v]); return; }
    const to = worldCorners(mesh.verts, space).map(Math.fround);
    // It starts from where everything is a frame later, at rest.
    sheet ??= new SoftSheet({ x: to, faces: mesh.faces, edges: edgesOf(mesh), set, weights: { goal: weightsOf(mesh, set.goalGroup), mass: weightsOf(mesh, set.massGroup), spring: weightsOf(mesh, set.springGroup) } });
    if (to.length !== sheet.n * 3) { frames[frame] = ownCorners(sheet.x, inverse); return; } // a mesh that grows or shrinks is no soft body
    if (frame === start + 1 || alive) for (const o of obstacles(doc, obj, set.collisionCollection)) {
      const m = evaluatedMesh(doc, o); const x = worldCorners(m?.verts ?? [], worldMatrix(doc, o)).map(Math.fround); const old = walls.get(o.id);
      if (old && old.x.length === x.length) { old.before = old.after; old.after = x; old.at = NaN; old.settled = false; continue; }
      const c = collisionOf(o.collision); walls.set(o.id, makeSoftWall(x, trianglesOf(m?.faces ?? []), { outer: c.thicknessOuter, inner: c.thicknessInner, damping: c.damping }));
    }
    const fields = prepareFields(doc, { exclude: obj, weights: set.fieldWeights }); const g = gravityWeight(set.fieldWeights);
    sheet.frame(to, {
      gravity: doc.gravity.map((c) => c * g), fps: doc.fps, walls: [...walls.values()],
      field: fields.length ? (p, speed) => fieldsForce(fields, p, speed) : null,
    });
    frames[frame] = ownCorners(sheet.x, inverse);
  });
  obj.cache.cloth = frames;
  return end - start + 1;
}
