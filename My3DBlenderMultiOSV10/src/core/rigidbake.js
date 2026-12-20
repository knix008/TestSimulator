// The rigid bodies of a scene, reckoned frame by frame: shapes from its objects, joints from its constraints, and the places they come to.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { evaluatedMesh, rotationFromQuat, setFrame, worldMatrix } from './doc.js';
import { MODIFIERS } from './modifiers.js';
import { convexHull } from './rigid.js';
import { defaultRigidBody, defaultRigidConstraint, jointSettings, upgradeRigidConstraint } from './rigidsettings.js';
import { boxShape, capsuleShape, compoundShape, coneShape, cylinderShape, hullShape, meshShape, sphereShape } from './rigidshapes.js';
import { RigidWorld, makeBody, matrixOf } from './rigidsolver.js';
import { collectionTree, inCollections } from './viewlayers.js';

const MARGIN = 0.04;

/** Where an object is, how it is turned and how large it is. */
export function poseOf(matrix) {
  const [at, q, size] = [new Vector3(), new Quaternion(), new Vector3()];
  new Matrix4().copy(matrix).decompose(at, q, size);
  return { at: [at.x, at.y, at.z], q: [q.x, q.y, q.z, q.w], size: [size.x, size.y, size.z] };
}
const meshOf = (doc, obj, source) => {
  if (obj.type !== 'MESH') return null;
  if (source === 'BASE') return obj.data;
  if (source === 'FINAL' || !obj.modifiers?.length) return evaluatedMesh(doc, obj);
  // Only what comes before the first one that makes geometry.
  const end = obj.modifiers.findIndex((m) => m.show !== false && MODIFIERS[m.type]?.group !== 'deform');
  return evaluatedMesh(doc, end < 0 ? obj : { ...obj, modifiers: obj.modifiers.slice(0, end) });
};
const sized = (verts, size) => verts.map((v) => [v[0] * size[0], v[1] * size[1], v[2] * size[2]]);

/** A hull with its sides moved in by a margin; null when nothing is left then. */
export function shrunkHull(points, margin) {
  const hull = convexHull(points);
  if (!hull) return null;
  const planes = hull.faces.map((f) => { const n = f.n; const p = hull.verts[f.v ? f.v[0] : f[0]]; return { n, d: n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - margin }; });
  // The middle of what is left: pushed away from every side that is too near.
  let c = hull.verts.reduce((m, v) => m.map((x, k) => x + v[k] / hull.verts.length), [0, 0, 0]);
  const room = (p) => planes.reduce((m, f) => { const r = f.d - (f.n[0] * p[0] + f.n[1] * p[1] + f.n[2] * p[2]); return r < m.r ? { r, f } : m; }, { r: Infinity, f: null });
  let best = room(c);
  let step = margin + Math.abs(best.r);
  for (let i = 0; i < 200 && step > 1e-7; i++) { const p = c.map((x, k) => x - best.f.n[k] * step); const r = room(p); if (r.r > best.r) { c = p; best = r; } else step /= 2; }
  if (!(best.r > 1e-6)) return null;
  const around = convexHull(planes.map((f) => { const r = f.d - (f.n[0] * c[0] + f.n[1] * c[1] + f.n[2] * c[2]); return f.n.map((x) => x / r); }));
  if (!around) return null;
  return around.faces.map((f) => { const p = around.verts[f.v ? f.v[0] : f[0]]; const d = f.n[0] * p[0] + f.n[1] * p[1] + f.n[2] * p[2]; return f.n.map((x, k) => c[k] + x / d); });
}

/** The collision shape of one object, its size taken in. */
function shapeOf(doc, obj, rb, size) {
  const margin = rb.useMargin ? Math.max(0, rb.margin) : MARGIN;
  if (rb.shape === 'CONVEX_HULL' || rb.shape === 'MESH') {
    const mesh = meshOf(doc, obj, rb.source);
    const verts = sized(mesh?.verts ?? [], size);
    if (rb.shape === 'MESH' && mesh?.faces.length) {
      const moving = rb.type === 'ACTIVE';
      const triangles = mesh.faces.flatMap((f) => Array.from({ length: Math.max(0, f.length - 2) }, (_, i) => [f[0], f[i + 1], f[i + 2]])).flat();
      return meshShape(verts.flat(), triangles, margin, moving);
    }
    if (verts.length) {
      const hull = convexHull(verts);
      const inside = hull && !rb.useMargin ? shrunkHull(verts, MARGIN) : null;
      return hullShape((inside ?? hull?.verts ?? verts).flat(), inside ? MARGIN : rb.useMargin ? margin : 0);
    }
  }
  const verts = sized((obj.type === 'MESH' ? evaluatedMesh(doc, obj)?.verts : null) ?? [], size);
  const half = verts.length ? [0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (const v of verts) { if (v[k] < lo) lo = v[k]; if (v[k] > hi) hi = v[k]; } return (hi - lo) / 2; }) : [0.5, 0.5, 0.5];
  const wide = Math.max(half[0], half[1]);
  switch (rb.shape) {
    case 'SPHERE': return sphereShape(Math.max(...half));
    case 'CAPSULE': return capsuleShape(wide, Math.max(0, (half[2] - wide) * 2));
    case 'CYLINDER': return cylinderShape(wide, half[2], margin);
    case 'CONE': return coneShape(wide, half[2] * 2, margin);
    default: return boxShape(half, margin);
  }
}

/** The objects whose shapes make up a compound: its children with a body. They do not move on their own. */
const piecesOf = (doc, obj) => (obj.rigidBody?.shape === 'COMPOUND' ? doc.objects.filter((o) => o.parent === obj.id && o.rigidBody) : []);
const settingsOf = (obj) => ({ ...defaultRigidBody(), ...obj.rigidBody });
const inverse = ([x, y, z, w]) => [-x, -y, -z, w];
const times = (a, b) => { const q = new Quaternion(...a).multiply(new Quaternion(...b)); return [q.x, q.y, q.z, q.w]; };
const turnedBy = (q, p) => { const v = new Vector3(...p).applyQuaternion(new Quaternion(...q)); return [v.x, v.y, v.z]; };

function bodyOf(doc, obj) {
  const rb = settingsOf(obj);
  const pose = poseOf(worldMatrix(doc, obj));
  const pieces = piecesOf(doc, obj);
  const shape = pieces.length ? compoundShape(pieces.map((o) => {
    const p = poseOf(worldMatrix(doc, o));
    const back = inverse(pose.q);
    return { shape: shapeOf(doc, o, settingsOf(o), p.size), at: turnedBy(back, p.at.map((x, k) => x - pose.at[k])), turn: matrixOf(times(back, p.q)) };
  })) : shapeOf(doc, obj, rb, pose.size);
  const free = rb.type === 'ACTIVE' && !rb.kinematic && rb.enabled;
  const body = makeBody({
    shape, at: pose.at, q: pose.q, mass: free ? Math.max(0.001, rb.mass) : 0, led: rb.kinematic, friction: rb.friction, bounce: rb.restitution, damping: rb.damping, spin: rb.angularDamping,
    sleeps: rb.sleeps ? { linear: rb.sleepLinear, angular: rb.sleepAngular } : null, asleep: rb.sleeps && rb.startAsleep, groups: rb.groups ?? 1,
  });
  return Object.assign(body, { obj, rb, rotation: [...obj.rotation] });
}

/** Moves what is led on its way through a frame, with the speed it has there. */
function lead(b, at, q, h) {
  b.v = at.map((x, k) => (x - b.at[k]) / h);
  const d = times(q, inverse(b.q));
  const s = d[3] < 0 ? -1 : 1;
  const l = Math.hypot(d[0], d[1], d[2]);
  const angle = 2 * Math.atan2(l, d[3] * s);
  b.w = l > 1e-12 ? [0, 1, 2].map((k) => (s * d[k] * angle) / (l * h)) : [0, 0, 0];
  b.at = at; b.q = q; b.turn = matrixOf(q);
}

/**
 * Reckons every rigid body into obj.cache.transform[frame] as { location, rotation in degrees }. `fieldForce(field, at, velocity)`: what a force field does
 * to a body; those with the laws of `exact` push with a force, for as long as a frame takes.
 */
export function simulateRigid(doc, { start = doc.frameStart, end = doc.frameEnd, substeps = 20, fieldForce = null, world: settings = null, gravityScale = 1 } = {}) {
  // Only what is in the world's collection takes part, when it has one; the pieces of a compound move with it.
  const inside = (id) => { if (!id) return () => true; const tree = collectionTree(doc, id); return (o) => inCollections(o, tree); };
  const [takes, binds] = [inside(settings?.collection), inside(settings?.constraints)];
  const piece = new Set(doc.objects.flatMap((o) => piecesOf(doc, o)));
  const bodies = doc.objects.filter((o) => o.rigidBody && takes(o) && !piece.has(o) && !o.hide).map((o) => bodyOf(doc, o));
  const byObject = new Map(bodies.map((b) => [b.obj.id, b]));
  const ground = makeBody({ shape: boxShape([0.5, 0.5, 0.5]), at: [0, 0, 0], q: [0, 0, 0, 1], groups: 0 });
  const joints = [];
  const apart = [];
  let grounded = false;
  for (const o of doc.objects) {
    const c = o.rigidConstraint && upgradeRigidConstraint({ ...defaultRigidConstraint(o.rigidConstraint.type), limitLinX: undefined, ...o.rigidConstraint });
    if (!c?.enabled || !binds(o)) continue;
    const [a, b] = [byObject.get(c.object1), byObject.get(c.object2)];
    if (!a && !b) continue;
    // A joint with one body holds it to the world.
    if (!a || !b) grounded = true;
    const pose = poseOf(worldMatrix(doc, o));
    joints.push({ a: a ?? ground, b: b ?? ground, at: pose.at, turn: matrixOf(pose.q), settings: jointSettings(c), breaking: c.breaking ? c.breakingThreshold : null, own: c.ownIterations ? Math.max(1, Math.round(c.iterations)) : null });
    if (c.disableCollisions && a && b) apart.push([a, b]);
  }
  const all = grounded ? [...bodies, ground] : bodies;
  all.forEach((b, i) => { b.index = i; });
  const solver = new RigidWorld({ bodies: all, joints, apart, gravity: doc.gravity.map((x) => x * gravityScale), rounds: Math.max(1, Math.round(settings?.iterations ?? 10)), split: Boolean(settings?.splitImpulse) });
  const pace = settings?.timeScale ?? 1;
  const whole = pace / doc.fps;
  const h = whole / substeps;
  const fields = fieldForce ? doc.objects.filter((o) => o.field) : [];
  const recorded = bodies.filter((b) => b.light);
  for (const b of bodies) (b.obj.cache ??= {}).transform = {};
  for (const b of bodies) if (!b.light) delete b.obj.cache.transform;
  const record = (frame) => {
    for (const b of recorded) {
      const mode = b.obj.rotationMode;
      b.rotation = rotationFromQuat(new Quaternion(...b.q), mode).map((x, k) => x + Math.round((b.rotation[k] - x) / 360) * 360);
      b.obj.cache.transform[frame] = { location: [...b.at], rotation: b.rotation, ...(mode === 'QUATERNION' ? { quaternion: [b.q[3], b.q[0], b.q[1], b.q[2]] } : {}) };
    }
  };
  record(start);
  const led = bodies.filter((b) => b.led);
  const bending = bodies.filter((b) => b.rb.deforming && b.rb.shape === 'MESH' && b.rb.source === 'DEFORM' && !b.light);
  const back = doc.frame;
  for (let frame = start + 1; frame <= end; frame++) {
    // Where time stands still, so does everything.
    if (!(h > 0)) { record(frame); continue; }
    const ways = [];
    if (led.length || bending.length || fields.length) setFrame(doc, frame);
    for (const b of led) { const to = poseOf(worldMatrix(doc, b.obj)); ways.push({ b, from: { at: b.at, q: b.q }, to }); }
    for (const b of bending) b.shape = shapeOf(doc, b.obj, b.rb, poseOf(worldMatrix(doc, b.obj)).size);
    for (let s = 1; s <= substeps; s++) {
      const k = s / substeps;
      for (const { b, from, to } of ways) { const q = new Quaternion(...from.q).slerp(new Quaternion(...to.q), k); lead(b, from.at.map((x, i) => x + (to.at[i] - x) * k), [q.x, q.y, q.z, q.w], h); }
      if (fields.length) for (const b of recorded) {
        b.force = [0, 0, 0];
        for (const f of fields) { if (f === b.obj) continue; const push = fieldForce(doc, f, b.at, b.v); const k = f.field.exact ? 1 / doc.fps : 1 / b.light; for (let i = 0; i < 3; i++) b.force[i] += push[i] * k; }
      }
      solver.step(h);
    }
    record(frame);
  }
  if (led.length || bending.length || fields.length) setFrame(doc, back);
  return end - start + 1;
}
