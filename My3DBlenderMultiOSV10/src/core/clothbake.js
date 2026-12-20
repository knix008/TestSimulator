// Cloth of a scene, baked: where its mesh and what it meets are in each frame, and what the sheet (clothsim.js) makes of it.
import { Matrix4, Vector3 } from 'three';
import { innerPairs } from './clothinner.js';
import { makeWall, meetAll } from './clothcontact.js';
import { collisionOf, upgradeCloth } from './clothsettings.js';
import { ClothSheet } from './clothsim.js';
import { evaluatedMesh, isVisible, setFrame, simulatedInput, worldMatrix } from './doc.js';
import { forceOf, gravityWeight, prepareFields } from './fields.js';
import { edgeKey } from './mesh.js';
import { objectCollections } from './viewlayers.js';

const at = new Vector3();
/** Places of a mesh's corners in the world, one number after the other. */
export function worldCorners(verts, matrix) { const out = new Float64Array(verts.length * 3); verts.forEach((v, i) => { at.set(v[0], v[1], v[2]).applyMatrix4(matrix).toArray(out, i * 3); }); return out; }
/** The same corners in an object's own space again, as a mesh keeps them. */
export function ownCorners(x, inverse) { const out = []; for (let i = 0; i < x.length; i += 3) { at.set(x[i], x[i + 1], x[i + 2]).applyMatrix4(inverse); out.push([at.x, at.y, at.z]); } return out; }
export const trianglesOf = (faces) => faces.flatMap((f) => Array.from({ length: f.length - 2 }, (_, i) => [f[0], f[i + 1], f[i + 2]]));
/** Every edge of a mesh once, those of faces first. */
export function edgesOf(mesh) {
  const seen = new Set(); const out = []; const add = (a, b) => { const k = edgeKey(a, b); if (a !== b && !seen.has(k)) { seen.add(k); out.push(a < b ? [a, b] : [b, a]); } };
  for (const f of mesh.faces) f.forEach((a, i) => add(a, f[(i + 1) % f.length])); for (const [a, b] of mesh.loose ?? []) add(a, b); return out;
}
/** A vertex group's weights, or null. */
export const weightsOf = (mesh, name) => { const g = name ? mesh.vgroups?.find((v) => v.name === name) : null; return g ? Float64Array.from({ length: mesh.verts.length }, (_, i) => g.w[i] ?? 0) : null; };

/** Objects that stand in the way of one, in a collection if one is named. */
export const obstacles = (doc, exclude, collection = null) => doc.objects.filter((o) => o !== exclude && (o.collision || o.rigidBody?.type === 'PASSIVE') && o.type === 'MESH' && isVisible(doc, o) && (!collection || objectCollections(o).includes(collection)));
/** Whether anything of a scene changes by itself from frame to frame: a still one need not be looked at again. */
const moves = (doc) => [doc, doc.world, ...doc.objects, ...doc.objects.map((o) => o.data)].some((t) => t?.anim || t?.drivers?.length) || doc.objects.some((o) => o.cache?.cloth || o.cache?.points || o.cache?.transform || o.particles?.length || o.fluid || o.dynamicPaint || o.modifiers?.some((m) => m.type === 'NODES' || m.type === 'WAVE' || m.type === 'BUILD' || m.type === 'OCEAN'));

/** Calls `each(frame)` for the frames of a bake, with the scene standing at each if anything in it moves, and brings the scene back. */
export function overFrames(doc, start, end, each) {
  const back = doc.frame; const alive = moves(doc);
  try { for (let frame = start; frame <= end; frame++) { if (alive && doc.frame !== frame) setFrame(doc, frame); each(frame, alive); } } finally { if (alive && doc.frame !== back) setFrame(doc, back); }
}

/** Writes obj.cache.cloth[frame] = the corners in the object's own space, and gives the number of frames. */
export function bakeCloth(doc, obj, { start = doc.frameStart, end = doc.frameEnd } = {}) {
  const set = upgradeCloth(obj.cloth ?? {}); const frames = {}; (obj.cache ??= {}); delete obj.cache.cloth;
  let sheet = null, count = 0; const walls = new Map();
  overFrames(doc, start, end, (frame, alive) => {
    const mesh = frame === start || alive ? simulatedInput(doc, obj) : null; const space = worldMatrix(doc, obj); const inverse = new Matrix4().copy(space).invert();
    const to = mesh ? worldCorners(mesh.verts, space) : sheet.to;
    const things = !set.collision ? [] : frame === start || alive ? obstacles(doc, obj, set.collisionCollection) : null;
    const seen = things?.map((o) => {
      const m = evaluatedMesh(doc, o); const x = worldCorners(m?.verts ?? [], worldMatrix(doc, o)); const old = walls.get(o.id);
      if (old && old.after.length === x.length) { old.before = old.after; old.after = x; return old; }
      const c = collisionOf(o.collision ?? { friction: o.rigidBody?.friction }); const wall = { before: x, after: x, wall: makeWall(Float64Array.from(x), trianglesOf(m?.faces ?? []), { thickness: c.thicknessOuter, friction: c.clothFriction, oneSided: c.oneSided, byFace: c.byNormal }) };
      walls.set(o.id, wall); return wall;
    }) ?? [...walls.values()];
    if (!sheet) {
      const named = { pin: 'pinGroup', struct: 'structGroup', shear: 'shearGroup', bend: 'bendGroup', shrink: 'shrinkGroup', internal: 'internalGroup', pressure: 'pressureGroup', noTouch: 'collisionGroup', noSelf: 'selfGroup' };
      const weights = Object.fromEntries(Object.entries(named).map(([k, name]) => [k, weightsOf(mesh, set[name])]).filter(([, w]) => w));
      const key = set.restKey ? obj.data.shapeKeys?.find((k) => k.name === set.restKey) : null;
      const rest = key && key.verts.length === mesh.verts.length ? worldCorners(key.verts, space) : to; const faces = mesh.faces; count = mesh.verts.length;
      const inner = set.internal ? innerPairs(rest, faces, trianglesOf(faces), { length: set.internalLength, aside: (set.internalDiversion * Math.PI) / 180, check: set.internalCheck }) : [];
      sheet = new ClothSheet({ x: to, rest, faces, edges: edgesOf(mesh), set, weights, inner }); frames[frame] = mesh.verts.map((v) => [...v]); return;
    }
    if (mesh && to.length !== count * 3) { frames[frame] = ownCorners(sheet.sys.x, inverse); return; } // a mesh that grows or shrinks is no cloth
    if (set.dynamicMesh && mesh && !set.restKey) sheet.reshape(to);
    const fields = prepareFields(doc, { exclude: obj, weights: set.fieldWeights }); const g = gravityWeight(set.fieldWeights);
    const meet = seen.length || set.selfCollision ? (s, dt, t1, t0) => {
      for (const w of seen) {
        const { before, after, wall } = w; if (before === after && w.settled) continue;
        for (let i = 0; i < after.length; i++) { const d = after[i] - before[i]; wall.x[i] = before[i] + d * t1; wall.v[i] = (d * (t1 - t0)) / dt; }
        wall.boxes.fit(wall.x); w.settled = before === after;
      }
      meetAll(s, dt, seen.map((w) => w.wall));
    } : null;
    sheet.frame(to, {
      gravity: doc.gravity.map((c) => c * g), fps: doc.fps, meet,
      field: fields.length ? (p, speed, wind, force) => {
        for (const ready of fields) {
          const f = forceOf(ready, p, speed); const out = ready.kind === 'WIND' ? wind : force; for (let k = 0; k < 3; k++) out[k] += f[k];
        }
      } : null,
    });
    frames[frame] = ownCorners(sheet.sys.x, inverse);
  });
  obj.cache.cloth = frames;
  return end - start + 1;
}
