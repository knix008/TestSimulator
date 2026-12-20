// Simulations, baked per frame into obj.cache: rigid bodies, cloth / soft bodies (mass-spring), particles.
import { Matrix4, Vector3 } from 'three';
import { boundingBox, closestOnTriangle, edgeKey, edgeMap, isManifold, v3, vertexNormals } from './mesh.js';
import { evaluatedMesh, getObject, isVisible, worldMatrix, worldPosition } from './doc.js';
import { simulateRigid } from './rigid.js';
import { bornBoid, stepCrowd } from './boids.js';
import { FIELD_KINDS, defaultField, fieldForce, fieldsForce, forceOf, gravityWeight, guideHold, guidePlace, guideStep, leadingGuides, prepareField, prepareFields, fieldStrength } from './fields.js';
import { editedStrands, liveStrands } from './hairedit.js';
import { boidSpeedLimit, boidWishes, holdStrand, relaxFluid, thickenFluid } from './particlephys.js';
import { domainCloud, simCache } from './simulation.js';
import { triTree } from './trimesh.js';

export { FIELD_KINDS, defaultField, fieldForce };

export const RIGID_SHAPES = ['BOX', 'SPHERE', 'CAPSULE', 'CYLINDER', 'CONE', 'CONVEX_HULL', 'MESH'];
export const defaultRigidBody = (type = 'ACTIVE') => ({ type, mass: 1, restitution: 0.4, friction: 0.5, shape: 'BOX', damping: 0.04, angularDamping: 0.1, kinematic: false, enabled: true });
// Cloth: `pressure` inflates a closed mesh (Blender's internal air pressure); loose edges are sewing springs when
// `sewing` is on, pulled shut by up to `sewingForce`; self collision keeps vertices off the sheet's own faces as well.
export const defaultCloth = () => ({ stiffness: 0.9, damping: 0.02, mass: 1, pinGroup: '', iterations: 8, gravityScale: 1, selfCollision: false, selfDistance: 0.02, pressure: 0, sewing: false, sewingForce: 1 });
// Soft body: `aero` pushes the faces against the air they move through (Blender's aerodynamics, simple model);
// `selfCollision` keeps vertices `ballSize` apart from those they are not joined to. Fields act on it.
export const defaultSoftBody = () => ({ stiffness: 0.4, goal: 0.2, damping: 0.05, iterations: 4, pressure: 0, aero: 0, selfCollision: false, ballSize: 0.05 });
export const PARTICLE_PHYSICS = ['NEWTON', 'KEYED', 'BOIDS', 'FLUID'];
// `physics`: NEWTON flies by itself; KEYED goes from its birthplace to each object in `keys` in turn over its life; BOIDS flock and FLUID flows, and
// both need baking because each particle depends on the others. `hairDynamics`: baked strands that swing.
// `boids` (boids.js) gives a flock rules of its own in place of the plain flocking; `relations`: [{ object, system, mode }] say which other
// systems are friends or enemies. `hair` is hair shaped by hand (hairedit.js). `fluidSource` shows a baked liquid's particles instead.
// `fieldWeights`: how much each kind of field acts on the system (fields.js).
export const defaultParticles = () => ({
  name: 'Particles', count: 500, frameStart: 1, frameEnd: 100, lifetime: 80, velocity: 2, randomVelocity: 0.5, gravity: 1, size: 0.05, seed: 1, kind: 'EMITTER', hairLength: 0.5, hairSegments: 4,
  bounce: 0.4, children: 0, childRadius: 0.1, renderAs: 'POINT', instanceObject: null, charge: 1,
  physics: 'NEWTON', keys: [], boidDistance: 1, boidSeparate: 1, boidAlign: 1, boidCohere: 1, boidGoal: 1, boidSpeed: 3, goal: null,
  fluidRadius: 0.2, fluidStiffness: 0.5, fluidViscosity: 0.2, hairDynamics: false, hairStiffness: 0.2, hairDamping: 0.1,
  boids: null, relations: [], hair: null, fluidSource: null, fluidDomain: null, fluidShare: 1, fieldWeights: null,
});

function worldAabb(doc, obj) {
  const mesh = obj.type === 'MESH' ? evaluatedMesh(doc, obj) : null;
  const m = worldMatrix(doc, obj);
  if (!mesh?.verts.length) {
    const p = worldPosition(doc, obj);
    return { min: v3.sub(p, [0.5, 0.5, 0.5]), max: v3.add(p, [0.5, 0.5, 0.5]) };
  }
  const q = new Vector3();
  return boundingBox(mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; }));
}

/** Rigid bodies: rigid.js does the work. Writes obj.cache.transform[frame] for every active body and returns how many frames were baked. */
export function bakeRigidBodies(doc, { start = doc.frameStart, end = doc.frameEnd, substeps = 20 } = {}) {
  // The fields of a frame are made ready once for all bodies.
  const ready = new Map();
  let frame = null;
  const force = (d, o, p, v) => {
    if (d.frame !== frame) { ready.clear(); frame = d.frame; }
    if (!ready.has(o)) ready.set(o, prepareField(d, o));
    return forceOf(ready.get(o), p, v);
  };
  return simulateRigid(doc, { start, end, substeps, fieldForce: force });
}

/** Colliders as their real surfaces in world space, each with a coarse grid of its triangles (cloth, soft bodies and particles use these). */
const isCollider = (doc, o, also = null) => Boolean(o.collision || o.rigidBody?.type === 'PASSIVE' || also?.has(o.id)) && o.type === 'MESH' && isVisible(doc, o);
function colliders(doc, exclude, also = null) {
  const out = [];
  const q = new Vector3();
  for (const o of doc.objects) {
    if (o === exclude || !isCollider(doc, o, also)) continue;
    const mesh = evaluatedMesh(doc, o);
    if (!mesh?.faces.length) continue;
    const m = worldMatrix(doc, o);
    const verts = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
    const tris = [];
    for (const f of mesh.faces) for (let i = 1; i + 1 < f.length; i++) {
      const [x, y, z] = [verts[f[0]], verts[f[i]], verts[f[i + 1]]];
      const n = v3.cross(v3.sub(y, x), v3.sub(z, x));
      const l = v3.len(n);
      if (l > 1e-12) tris.push({ a: x, b: y, c: z, n: v3.mul(n, 1 / l) });
    }
    const box = boundingBox(verts);
    const span = Math.max(...v3.sub(box.max, box.min), 1e-3);
    const cell = Math.max(span / Math.max(1, Math.cbrt(tris.length) * 2), 0.05);
    const grid = new Map();
    tris.forEach((t, id) => {
      const lo = [0, 1, 2].map((k) => Math.floor(Math.min(t.a[k], t.b[k], t.c[k]) / cell));
      const hi = [0, 1, 2].map((k) => Math.floor(Math.max(t.a[k], t.b[k], t.c[k]) / cell));
      for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const key = `${x},${y},${z}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(id);
      }
    });
    let tree = null;
    out.push({ id: o.id, get tree() { return tree ??= triTree(verts, mesh.faces); }, box, tris, grid, cell, closed: isManifold(mesh), friction: o.collision?.friction ?? o.rigidBody?.friction ?? 0.5, bounce: o.collision?.bounce ?? 0.3 });
  }
  return out;
}

/**
 * Keeps a point out of the colliders, a margin off their surfaces. `prev` is where it was, which tells crossing a surface from starting behind
 * it; a closed shape has no behind. Returns the surface's normal, or null when nothing was touched. Friction takes away sideways movement.
 */
function pushOut(p, list, margin = 0.01, prev = null) {
  // Something in a corner touches several at once; `hits` holds them all.
  const hits = [];
  for (const c of list) {
    const reach = margin + (prev ? v3.len(v3.sub(p, prev)) : 0);
    if ([0, 1, 2].some((k) => p[k] < c.box.min[k] - reach || p[k] > c.box.max[k] + reach)) continue;
    const lo = [0, 1, 2].map((k) => Math.floor((p[k] - reach) / c.cell));
    const hi = [0, 1, 2].map((k) => Math.floor((p[k] + reach) / c.cell));
    let best = null;
    let bestDistance = Infinity;
    let bestPoint = null;
    for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
      for (const id of c.grid.get(`${x},${y},${z}`) ?? []) {
        const t = c.tris[id];
        const q = closestOnTriangle(p, t.a, t.b, t.c);
        const d = v3.dist(p, q);
        if (d < bestDistance) { bestDistance = d; best = t; bestPoint = q; }
      }
    }
    if (!best || bestDistance > reach) continue;
    const side = v3.dot(v3.sub(p, bestPoint), best.n);
    const prevSide = prev ? v3.dot(v3.sub(prev, bestPoint), best.n) : side;
    let target = null;
    if (side < 0 && (c.closed || prevSide >= 0)) target = 1;
    else if (side >= 0 && bestDistance < margin) target = 1;
    else if (side < 0 && bestDistance < margin) target = -1;
    if (target == null) continue;
    const moved = v3.add(bestPoint, v3.mul(best.n, margin * target));
    p[0] = moved[0]; p[1] = moved[1]; p[2] = moved[2];
    if (prev && c.friction > 0) {
      const delta = v3.sub(p, prev);
      const along = v3.sub(delta, v3.mul(best.n, v3.dot(delta, best.n)));
      const take = Math.min(1, c.friction);
      p[0] -= along[0] * take; p[1] -= along[1] * take; p[2] -= along[2] * take;
    }
    hits.push({ normal: v3.mul(best.n, target), bounce: c.bounce, friction: c.friction });
  }
  return hits.length ? { ...hits[0], hits } : null;
}

/**
 * Aerodynamics: each face resists moving through still air along its normal, by its area and the speed it moves at
 * (the part of its velocity across it), shared among its corners. Edges flying sideways feel nothing.
 */
export function aeroForces(faces, pos, vel, aero) {
  const out = pos.map(() => [0, 0, 0]);
  for (const f of faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      const t = [f[0], f[i], f[i + 1]];
      const n0 = v3.cross(v3.sub(pos[t[1]], pos[t[0]]), v3.sub(pos[t[2]], pos[t[0]]));
      const area = v3.len(n0) / 2;
      if (area < 1e-12) continue;
      const n = v3.mul(n0, 1 / (2 * area));
      const v = v3.mul(v3.add(v3.add(vel[t[0]], vel[t[1]]), vel[t[2]]), 1 / 3);
      const across = v3.dot(v, n);
      const force = v3.mul(n, (-aero * area * across * Math.abs(across)) / 3);
      for (const k of t) out[k] = v3.add(out[k], force);
    }
  }
  return out;
}

/**
 * The air inside a closed cloth: one position-based balloon constraint that moves every vertex along the volume's
 * gradient towards `target` (Müller's pressure constraint). Pinned vertices stay. Returns the volume before the step.
 */
export function inflateStep(faces, pos, pinned, target, strength = 1) {
  const grad = pos.map(() => [0, 0, 0]);
  let volume = 0;
  for (const f of faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      const [a, b, c] = [f[0], f[i], f[i + 1]];
      volume += v3.dot(pos[a], v3.cross(pos[b], pos[c])) / 6;
      grad[a] = v3.add(grad[a], v3.mul(v3.cross(pos[b], pos[c]), 1 / 6));
      grad[b] = v3.add(grad[b], v3.mul(v3.cross(pos[c], pos[a]), 1 / 6));
      grad[c] = v3.add(grad[c], v3.mul(v3.cross(pos[a], pos[b]), 1 / 6));
    }
  }
  let sum = 0;
  grad.forEach((g, i) => { if (!pinned[i]) sum += v3.dot(g, g); });
  if (sum < 1e-18) return volume;
  const lambda = ((target - volume) / sum) * strength;
  grad.forEach((g, i) => { if (!pinned[i]) pos[i] = v3.add(pos[i], v3.mul(g, lambda)); });
  return volume;
}

/**
 * Vertices kept off the sheet's own faces (the faces they are not a corner of), on the side they came from: so a coarse
 * sheet folding onto itself cannot pass through, which keeping vertices apart alone does not stop.
 */
export function separateFromFaces(pos, prev, pinned, faces, distance) {
  const tris = [];
  for (const f of faces) for (let i = 1; i + 1 < f.length; i++) tris.push([f[0], f[i], f[i + 1]]);
  let cell = distance * 4;
  for (const [a, b, c] of tris) cell = Math.max(cell, v3.dist(pos[a], pos[b]), v3.dist(pos[b], pos[c]), v3.dist(pos[c], pos[a]));
  const key = (x, y, z) => `${x},${y},${z}`;
  const grid = new Map();
  tris.forEach((t, id) => {
    const lo = [0, 1, 2].map((k) => Math.floor((Math.min(pos[t[0]][k], pos[t[1]][k], pos[t[2]][k]) - distance) / cell));
    const hi = [0, 1, 2].map((k) => Math.floor((Math.max(pos[t[0]][k], pos[t[1]][k], pos[t[2]][k]) + distance) / cell));
    for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
      const k = key(x, y, z);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(id);
    }
  });
  let moved = 0;
  for (let i = 0; i < pos.length; i++) {
    if (pinned[i]) continue;
    const p = pos[i];
    for (const id of grid.get(key(...[0, 1, 2].map((k) => Math.floor(p[k] / cell)))) ?? []) {
      const t = tris[id];
      if (t.includes(i)) continue;
      const [a, b, c] = t.map((k) => pos[k]);
      const n0 = v3.cross(v3.sub(b, a), v3.sub(c, a));
      const nl = v3.len(n0);
      if (nl < 1e-12) continue;
      const n = v3.mul(n0, 1 / nl);
      const q = closestOnTriangle(p, a, b, c);
      const before = v3.dot(v3.sub(prev[i], a), n);
      const now = v3.dot(v3.sub(p, a), n);
      const crossed = Math.sign(before) !== Math.sign(now) && before !== 0;
      const d = v3.dist(p, q);
      if (!crossed && d >= distance) continue;
      // Inside the triangle's prism only: off its edges a neighbouring face takes over.
      const inPlane = v3.sub(p, v3.mul(n, now));
      if (v3.dist(closestOnTriangle(inPlane, a, b, c), inPlane) > 1e-6 && !(!crossed && d < distance)) continue;
      const side = before === 0 ? (now >= 0 ? 1 : -1) : Math.sign(before);
      const target = v3.add(q, v3.mul(n, side * distance));
      // The vertex takes the push; the face's corners give way by a third each when they are free.
      const push = v3.sub(target, p);
      const give = t.filter((k) => !pinned[k]).length / 3;
      pos[i] = v3.add(p, v3.mul(push, 1 - give / 2));
      for (const k of t) if (!pinned[k]) pos[k] = v3.sub(pos[k], v3.mul(push, 0.5 / 3));
      moved++;
      break;
    }
  }
  return moved;
}

/** Vertices of a sheet keep apart from those they are not joined to. A hash grid finds who is near. */
function separateSelf(pos, pinned, joined, radius) {
  const cell = radius * 2;
  const grid = new Map();
  pos.forEach((p, i) => {
    const key = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)},${Math.floor(p[2] / cell)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });
  const least = radius * 2;
  for (let i = 0; i < pos.length; i++) {
    const p = pos[i];
    const [cx, cy, cz] = [Math.floor(p[0] / cell), Math.floor(p[1] / cell), Math.floor(p[2] / cell)];
    for (let z = cz - 1; z <= cz + 1; z++) for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
      for (const j of grid.get(`${x},${y},${z}`) ?? []) {
        if (j <= i || joined.has(edgeKey(i, j))) continue;
        const d = v3.sub(pos[j], pos[i]);
        const l = v3.len(d);
        if (l >= least || l < 1e-9) continue;
        const push = v3.mul(d, (least - l) / l / (pinned[i] || pinned[j] ? 1 : 2));
        if (!pinned[i]) pos[i] = v3.sub(pos[i], push);
        if (!pinned[j]) pos[j] = v3.add(pos[j], push);
      }
    }
  }
}

/**
 * Position-based cloth: stretch constraints on edges, shear on face diagonals, pinned vertices (a vertex group), wind
 * and collisions. Writes obj.cache.cloth[frame] = vertices in the object's local space.
 */
export function bakeCloth(doc, obj, { start = doc.frameStart, end = doc.frameEnd } = {}) {
  const mesh = obj.data;
  const settings = obj.cloth ?? defaultCloth();
  const m = worldMatrix(doc, obj);
  const inv = new Matrix4().copy(m).invert();
  const q = new Vector3();
  let pos = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
  let prev = pos.map((p) => [...p]);
  const links = [];
  // Loose edges are sewing threads when sewing is on: they pull their ends together instead of keeping a length.
  const faceEdges = new Set();
  for (const face of mesh.faces) face.forEach((a, i) => faceEdges.add(edgeKey(a, face[(i + 1) % face.length])));
  const seams = [];
  for (const e of edgeMap(mesh).values()) {
    if (settings.sewing && !faceEdges.has(edgeKey(e.a, e.b))) seams.push([e.a, e.b]);
    else links.push([e.a, e.b, v3.dist(pos[e.a], pos[e.b]), 1]);
  }
  for (const [a, b] of mesh.loose ?? []) if (settings.sewing && !seams.some((s) => edgeKey(s[0], s[1]) === edgeKey(a, b))) seams.push([a, b]);
  const seen = new Set();
  for (const face of mesh.faces) {
    if (face.length !== 4) continue;
    for (const [a, b] of [[face[0], face[2]], [face[1], face[3]]]) {
      const key = edgeKey(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      links.push([a, b, v3.dist(pos[a], pos[b]), 0.5]);
    }
  }
  const pinGroup = mesh.vgroups?.find((g) => g.name === settings.pinGroup);
  const pinned = pos.map((_, i) => (pinGroup?.w[i] ?? 0) > 0.5);
  const anchor = pos.map((p) => [...p]);
  const dt = 1 / doc.fps;
  const g = v3.mul(doc.gravity, settings.gravityScale * gravityWeight(settings.fieldWeights));
  const fields = prepareFields(doc, { exclude: obj, weights: settings.fieldWeights });
  const walls = colliders(doc, obj);
  const toLocal = () => pos.map((p) => { q.set(p[0], p[1], p[2]).applyMatrix4(inv); return [q.x, q.y, q.z]; });
  obj.cache.cloth = { [start]: toLocal() };
  const k = settings.stiffness;
  const joined = new Set([...links, ...seams].map(([a, b]) => edgeKey(a, b)));
  const closedCloth = Boolean(settings.pressure) && isManifold(mesh);
  const restVolume = closedCloth ? inflateStep(mesh.faces, pos, pinned, 0, 0) : 0;
  // Points only: they must be close enough together that a neighbouring sheet cannot slip between them.
  const meanEdge = links.reduce((sum, l) => sum + (l[3] === 1 ? l[2] : 0), 0) / Math.max(1, links.filter((l) => l[3] === 1).length);
  const selfRadius = Math.max(settings.selfDistance ?? 0.02, meanEdge * 0.45);
  const substeps = 2;
  const sdt = dt / substeps;
  for (let frame = start + 1; frame <= end; frame++) {
    for (let s = 0; s < substeps; s++) {
      const next = pos.map((p, i) => {
        if (pinned[i]) return [...anchor[i]];
        const vel = v3.mul(v3.sub(p, prev[i]), 1 - settings.damping);
        let force = g;
        if (fields.length) force = v3.add(force, fieldsForce(fields, p, v3.mul(vel, 1 / sdt)));
        return v3.add(v3.add(p, vel), v3.mul(force, sdt * sdt));
      });
      prev = pos;
      pos = next;
      for (let it = 0; it < settings.iterations; it++) {
        for (const [a, b, rest, weight] of links) {
          const d = v3.sub(pos[b], pos[a]);
          const len = v3.len(d) || 1e-9;
          const c = v3.mul(d, ((len - rest) / len) * 0.5 * k * weight);
          if (!pinned[a]) pos[a] = v3.add(pos[a], c);
          if (!pinned[b]) pos[b] = v3.sub(pos[b], c);
        }
        // Sewing: each thread closes by at most `sewingForce` of its length per pass.
        for (const [a, b] of seams) {
          const d = v3.sub(pos[b], pos[a]);
          const c = v3.mul(d, 0.5 * Math.min(1, settings.sewingForce ?? 1) * 0.5);
          if (!pinned[a]) pos[a] = v3.add(pos[a], c);
          if (!pinned[b]) pos[b] = v3.sub(pos[b], c);
        }
        // Pressure: the closed cloth holds 10% more air than at rest for every unit (less when negative).
        if (settings.pressure && closedCloth) inflateStep(mesh.faces, pos, pinned, restVolume * Math.max(0.05, 1 + 0.1 * settings.pressure), 0.5);
      }
      for (let i = 0; i < pos.length; i++) if (!pinned[i]) pushOut(pos[i], walls, 0.01, prev[i]);
      if (settings.selfCollision) {
        separateSelf(pos, pinned, joined, selfRadius);
        separateFromFaces(pos, prev, pinned, mesh.faces, settings.selfDistance ?? 0.02);
        for (let i = 0; i < pos.length; i++) if (!pinned[i]) pushOut(pos[i], walls, 0.01, prev[i]);
      }
    }
    obj.cache.cloth[frame] = toLocal();
  }
  return end - start + 1;
}

/** Soft body: like cloth but every vertex is pulled to its rest position by `goal`. */
export function bakeSoftBody(doc, obj, { start = doc.frameStart, end = doc.frameEnd } = {}) {
  const s = obj.softBody ?? defaultSoftBody();
  const mesh = obj.data;
  const links = [...edgeMap(mesh).values()].map((e) => [e.a, e.b, v3.dist(mesh.verts[e.a], mesh.verts[e.b])]);
  const m = worldMatrix(doc, obj);
  const inv = new Matrix4().copy(m).invert();
  const q = new Vector3();
  const rest = mesh.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(m); return [q.x, q.y, q.z]; });
  let pos = rest.map((p) => [...p]);
  let vel = pos.map(() => [0, 0, 0]);
  const dt = 1 / doc.fps;
  const walls = colliders(doc, obj);
  const toLocal = () => pos.map((p) => { q.set(p[0], p[1], p[2]).applyMatrix4(inv); return [q.x, q.y, q.z]; });
  obj.cache.cloth = { [start]: toLocal() };
  const fields = prepareFields(doc, { exclude: obj, weights: s.fieldWeights });
  const gravity = v3.mul(doc.gravity, gravityWeight(s.fieldWeights));
  const joined = new Set(links.map(([a, b]) => edgeKey(a, b)));
  const free = pos.map(() => false);
  for (let frame = start + 1; frame <= end; frame++) {
    // Pressure: outward along each vertex's normal, as if it were full of air.
    const push = s.pressure ? vertexNormals({ ...mesh, verts: pos }).map((n) => v3.mul(n, s.pressure * dt)) : null;
    const drag = s.aero ? aeroForces(mesh.faces, pos, vel, s.aero) : null;
    vel = vel.map((v, i) => {
      const toRest = v3.mul(v3.sub(rest[i], pos[i]), s.goal);
      let force = gravity;
      if (fields.length) force = v3.add(force, fieldsForce(fields, pos[i], v));
      if (drag) force = v3.add(force, drag[i]);
      const moved = v3.add(v, v3.add(v3.mul(force, dt), toRest));
      return v3.mul(push ? v3.add(moved, push[i]) : moved, 1 - s.damping);
    });
    const before = pos;
    pos = pos.map((p, i) => v3.add(p, v3.mul(vel[i], dt)));
    for (let it = 0; it < s.iterations; it++) {
      for (const [a, b, len] of links) {
        const d = v3.sub(pos[b], pos[a]);
        const l = v3.len(d) || 1e-9;
        const c = v3.mul(d, ((l - len) / l) * 0.5 * s.stiffness);
        pos[a] = v3.add(pos[a], c);
        pos[b] = v3.sub(pos[b], c);
      }
    }
    if (s.selfCollision) {
      separateSelf(pos, free, joined, Math.max(1e-4, (s.ballSize ?? 0.05) / 2));
      separateFromFaces(pos, before, free, mesh.faces, Math.max(1e-4, (s.ballSize ?? 0.05) / 2));
      // What the separation moved becomes velocity, as in the edge pass.
      vel = vel.map((v, i) => v3.mul(v3.sub(pos[i], before[i]), 1 / dt));
    }
    pos.forEach((p, i) => {
      const hit = pushOut(p, walls);
      for (const h of hit?.hits ?? []) vel[i] = v3.mul(v3.sub(vel[i], v3.mul(h.normal, v3.dot(vel[i], h.normal))), 1 - h.friction);
    });
    obj.cache.cloth[frame] = toLocal();
  }
  return end - start + 1;
}

/** Repeatable generator (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number 0…1 that belongs to one particle of a system, always the same. */
function chanceOf(seed, i) { let h = Math.imul(i + 1, 374761393) ^ Math.imul((seed ?? 1) + 1, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); h = Math.imul(h ^ (h >>> 16), 2246822519); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; }
/** Writes what is known of a particle beside its place, for whoever draws it: its number, birth (frame), life (frames), speed (a second) and chance. */
function known(p, system, index, birth, velocity, life = system.lifetime) { p.index = index; p.birth = birth; p.life = life; p.velocity = velocity; p.random = chanceOf(system.seed, index); return p; }
const alike = (child, parent) => { for (const k of ['index', 'birth', 'life', 'velocity', 'random']) if (parent[k] !== undefined) child[k] = parent[k]; return child; };

/**
 * Particle positions at a frame, from the emitter's mesh, computed in closed form so any frame can be drawn directly:
 * each particle has a birth frame, a birth point and velocity, then ballistic flight. Hair returns segments instead.
 * Each place also carries `index`, `birth`, `life`, `velocity` and `random` (see known); a strand of hair its `index` and `random`.
 */
export function particlesAt(doc, obj, system, frame = doc.frame) {
  if (system.fluidSource) {
    const domain = (system.fluidDomain && getObject(doc, system.fluidDomain)) || obj;
    const { points, speeds } = domainCloud(domain, system.fluidSource, frame, system.fluidShare ?? 1);
    const { start = 1, end = 1 } = simCache.get(domain.id) ?? {};
    return withChildren(points.map((p, i) => known([p[0], p[1], p[2]], system, i, start, speeds.slice(i * 3, i * 3 + 3), end - start + 1)), system);
  }
  // Hair being combed shows as it is combed, not as it swung.
  const combed = system.kind === 'HAIR' && doc.mode === 'PARTICLE_EDIT' && doc.activeId === obj.id;
  const baked = combed ? null : obj.cache?.particles?.get?.(system);
  if (baked && (system.kind === 'HAIR' ? system.hairDynamics : system.physics !== 'KEYED')) {
    const f = Math.max(baked.start, Math.min(baked.end, Math.round(frame)));
    return withChildren(baked.frames[f - baked.start], system);
  }
  return withChildren(ballistic(doc, obj, system, frame), system);
}

/** Children: several more around each parent, each keeping its own offset. */
function withChildren(list, system) {
  const count = Math.max(0, system.children ?? 0);
  if (!count) return list;
  const out = [...list];
  const random = rng((system.seed ?? 1) + 7);
  const offsets = Array.from({ length: count }, () => {
    const d = v3.norm([random() - 0.5, random() - 0.5, random() - 0.5]);
    return v3.mul(d, random() * (system.childRadius ?? 0.1));
  });
  for (const parent of list) {
    for (const offset of offsets) {
      if (system.kind === 'HAIR') out.push(alike(parent.map((p, i) => v3.add(p, v3.mul(offset, parent.length > 1 ? 1 - (0.5 * i) / (parent.length - 1) : 1))), parent));
      else out.push(alike(v3.add(parent, offset), parent));
    }
  }
  return out;
}

/** What stands and blows around a system, kept ready while a bake runs; only what moved is made again. */
function surroundings(doc, obj, weights, also = null) {
  let known = null;
  const out = {
    walls: [], fields: [], guides: [],
    refresh() {
      const key = doc.objects.filter((o) => o !== obj && isCollider(doc, o, also)).map((o) => `${o.id}:${[...worldMatrix(doc, o).elements].map((x) => x.toFixed(7)).join()}:${o.cache?.cloth || o.data?.shapeKeys?.length || o.modifiers?.length ? doc.frame : 0}`).join('|');
      if (key !== known) { out.walls = colliders(doc, obj, also); known = key; }
      out.fields = prepareFields(doc, { exclude: obj, weights });
      out.guides = leadingGuides(out.fields);
      return out;
    },
  };
  return out.refresh();
}

/**
 * Bakes an emitter frame by frame, so its particles feel force fields and hit colliders. Baked systems are kept beside the object and not
 * saved, like the other simulation caches. With `setFrame` the scene moves along: animated fields, goals and colliders act where they are
 * then. Boids that know other systems are baked together with them; `done` (a Set) remembers those, for a bake of everything.
 * Returns how many frames were baked.
 */
export function bakeParticles(doc, obj, system, { start = doc.frameStart, end = doc.frameEnd, setFrame = null, done = null } = {}) {
  if (system.fluidSource) return 0;
  if (system.kind === 'HAIR') return bakeHair(doc, obj, system, { start, end, setFrame });
  // Keyed ones are known for any frame without it.
  if (system.physics === 'KEYED') return 0;
  if (system.physics === 'BOIDS' && system.boids) return done?.has(system) ? end - start + 1 : bakeCrowd(doc, obj, system, { start, end, setFrame, done });
  const back = doc.frame;
  const around = surroundings(doc, obj, system.fieldWeights);
  const dt = 1 / doc.fps;
  const substeps = 3;
  const flock = system.physics === 'BOIDS';
  const liquid = system.physics === 'FLUID';
  const target = flock && system.goal != null ? getObject(doc, system.goal) : null;
  const g = flock ? [0, 0, 0] : v3.mul(doc.gravity, system.gravity * gravityWeight(system.fieldWeights));
  const seeds = spawnList(doc, obj, system);
  const margin = Math.max(0.005, system.size ?? 0.05);
  const state = seeds.map((s) => ({ p: null, v: null, led: 0, ...s }));
  const charge = system.charge ?? 1;
  const frames = [];
  const ids = [];
  const bounce = (b, { hits }) => {
    for (const hit of hits) {
      const vn = v3.dot(b.v, hit.normal);
      if (vn < 0) b.v = v3.add(v3.mul(v3.sub(b.v, v3.mul(hit.normal, vn)), 1 - hit.friction), v3.mul(hit.normal, -vn * (system.bounce ?? 0.4)));
    }
  };
  const clock = (frame, s) => { for (const ready of around.fields) ready.frame = frame - 1 + s / substeps; };
  /** One frame of those that see each other: all of them move at once. */
  const stepTogether = (frame) => {
    const alive = state.filter((b) => frame >= b.birth && frame - b.birth <= system.lifetime);
    const moving = alive.filter((b) => b.p);
    for (const b of alive) if (!b.p) { b.p = [...b.start]; b.v = [...b.velocity]; }
    const h = dt / substeps;
    for (let s = 0; s < substeps && moving.length; s++) {
      clock(frame, s);
      const wishes = flock ? boidWishes(moving, system, target ? worldPosition(doc, target) : null) : null;
      const before = moving.map((b) => [...b.p]);
      moving.forEach((b, i) => {
        let force = wishes ? wishes[i] : g;
        if (around.fields.length) force = v3.add(force, fieldsForce(around.fields, b.p, b.v, charge));
        if (flock) {
          // Turn away from what lies ahead, before touching it.
          const ahead = v3.add(b.p, v3.mul(b.v, 0.4));
          const wall = pushOut(ahead, around.walls, margin * 2, b.p);
          for (const w of wall?.hits ?? []) force = v3.add(force, v3.mul(w.normal, (system.boidSpeed ?? 3) * 6));
        }
        b.v = v3.add(b.v, v3.mul(force, h));
        if (flock) b.v = boidSpeedLimit(b.v, system);
        b.p = v3.add(b.p, v3.mul(b.v, h));
      });
      const pairs = liquid ? relaxFluid(moving, system) : null;
      moving.forEach((b, i) => {
        const hit = pushOut(b.p, around.walls, margin, before[i]);
        // What crowding moved becomes speed, up to a point.
        if (liquid) { b.v = v3.mul(v3.sub(b.p, before[i]), 1 / h); const l = v3.len(b.v); if (l > 20) b.v = v3.mul(b.v, 20 / l); }
        if (hit) bounce(b, hit);
      });
      if (liquid) thickenFluid(moving, pairs, system.fluidViscosity ?? 0.2);
    }
  };
  for (let frame = start; frame <= end; frame++) {
    if (setFrame) { setFrame(doc, frame); around.refresh(); }
    const shown = [];
    const who = [];
    if (flock || liquid) {
      stepTogether(frame);
      for (const [index, b] of state.entries()) if (b.p && frame >= b.birth && frame - b.birth <= system.lifetime) { shown.push(known([...b.p], system, index, b.birth, [...b.v])); who.push(index); }
      frames.push(shown);
      ids.push(who);
      continue;
    }
    for (const [index, b] of state.entries()) {
      if (frame < b.birth || frame - b.birth > system.lifetime) continue;
      if (!b.p) { b.p = [...b.start]; b.v = [...b.velocity]; }
      if (frame > Math.max(start, Math.ceil(b.birth))) {
        for (let s = 0; s < substeps; s++) {
          const h = dt / substeps;
          let force = g;
          clock(frame, s);
          if (around.fields.length) force = v3.add(force, fieldsForce(around.fields, b.p, b.v, charge, true));
          b.v = v3.add(b.v, v3.mul(force, h));
          const before = b.p;
          let next = v3.add(b.p, v3.mul(b.v, h));
          if (around.guides.length) {
            // A guide leads by the share of the life that is over, and leaves the speed it gave.
            const life = Math.min(1, (frame - 1 + (s + 1) / substeps - b.birth) / Math.max(1e-6, system.lifetime));
            const led = guideStep(around.guides, b.start, next, life, b.led, substeps);
            if (led) { next = led.p; b.v = v3.mul(v3.sub(v3.sub(next, before), led.ride), 1 / h); b.ride = v3.mul(led.ride, 1 / h); } else if (b.ride) { b.v = v3.add(b.v, b.ride); next = v3.add(next, v3.mul(b.ride, h)); b.ride = null; }
            b.led = life;
          }
          const hit = pushOut(next, around.walls, margin, before);
          if (hit) bounce(b, hit);
          b.p = next;
        }
      }
      shown.push(known([...b.p], system, index, b.birth, [...b.v]));
      who.push(index);
    }
    frames.push(shown);
    ids.push(who);
  }
  if (setFrame) setFrame(doc, back);
  return keepBaked(obj, system, { start, end, frames, ids });
}

/** By the system itself: indexes change as systems come and go, and the map dies with the object's cache. */
function keepBaked(obj, system, baked) {
  if (!(obj.cache.particles instanceof Map)) obj.cache.particles = new Map();
  obj.cache.particles.set(system, baked);
  return baked.end - baked.start + 1;
}

/** Boids with rules, and every system they have a relation to: the whole crowd moves at once. */
function bakeCrowd(doc, obj, system, { start, end, setFrame, done }) {
  const all = doc.objects.flatMap((o) => (o.particles ?? []).filter((s) => s.kind !== 'HAIR' && s.physics === 'BOIDS' && s.boids && !s.fluidSource).map((s) => ({ obj: o, system: s })));
  const of = (from, r) => { const o = r.object ? getObject(doc, r.object) : from.obj; const s = o?.particles?.[(r.system ?? 1) - 1]; return all.findIndex((x) => x.system === s); };
  const links = all.map((x) => (x.system.relations ?? []).map((r) => ({ to: of(x, r), mode: r.mode })).filter((r) => r.to >= 0 && r.mode !== 'NEUTRAL'));
  const met = [all.findIndex((x) => x.system === system)];
  for (const i of met) for (let j = 0; j < all.length; j++) if (!met.includes(j) && (links[i].some((r) => r.to === j) || links[j].some((r) => r.to === i))) met.push(j);
  const back = doc.frame;
  const goals = new Set(met.flatMap((i) => (all[i].system.boids.climb ? (all[i].system.boids.states ?? []).flatMap((s) => s.rules.filter((r) => r.type === 'GOAL' && r.object).map((r) => r.object)) : [])));
  const groups = met.map((i, g) => {
    const x = all[i];
    const s = x.system;
    const set = (mode) => new Set(links[i].filter((r) => r.mode === mode).map((r) => met.indexOf(r.to)));
    const around = surroundings(doc, x.obj, s.fieldWeights, goals);
    return {
      ...x, g, b: s.boids, size: Math.max(1e-4, s.size ?? 0.05), seed: s.seed ?? 1, friends: set('FRIEND'), enemies: set('ENEMY'), around,
      gravity: v3.mul(doc.gravity, s.gravity * gravityWeight(s.fieldWeights)), seeds: spawnList(doc, x.obj, s), born: 0, living: [], frames: [], ids: [],
      force: (p, v) => (around.fields.length ? fieldsForce(around.fields, p, v, s.charge ?? 1) : [0, 0, 0]),
      fields: (p) => around.fields.filter((r) => r.kind === 'BOID').map((r) => ({ p: r.origin, v: object(r.obj.id)?.v, strength: r.f.strength * r.weight * fieldStrength(r, p) })),
      get walls() { return around.walls; },
    };
  });
  const random = rng((system.seed ?? 1) * 7919 + 17);
  const was = new Map();
  let now = new Map();
  const object = (id) => {
    if (!now.has(id)) {
      const o = getObject(doc, id);
      const p = o ? worldPosition(doc, o) : null;
      now.set(id, p && { p, v: was.has(id) ? v3.mul(v3.sub(p, was.get(id)), doc.fps) : [0, 0, 0] });
    }
    return now.get(id);
  };
  for (let frame = start; frame <= end; frame++) {
    if (setFrame) setFrame(doc, frame);
    now = new Map();
    for (const group of groups) {
      if (setFrame) {
        group.around.refresh();
        for (const b of group.living) if (b.on) b.on = group.around.walls.find((w) => w.id === b.on.id) ?? null;
      }
      for (const ready of group.around.fields) ready.frame = frame;
    }
    const alive = groups.flatMap((group) => { group.living = group.living.filter((b) => b.alive !== false && frame - b.born <= group.system.lifetime); return group.living; });
    stepCrowd(groups, alive, { time: frame, fps: doc.fps, dt: 1 / doc.fps, steps: 3, random, object });
    for (const [id, o] of now) if (o) was.set(id, o.p);
    // Objects that rules and fields name are followed from the start, so that how fast they move is known when it matters.
    for (const r of groups.flatMap((x) => [...(x.b.states ?? []).flatMap((s) => s.rules.map((rule) => rule.object)), ...x.around.fields.filter((f) => f.kind === 'BOID').map((f) => f.obj.id)])) if (r && object(r)) was.set(r, object(r).p);
    for (const group of groups) {
      group.living = group.living.filter((b) => b.alive !== false);
      group.seeds.forEach((s, index) => { if (index >= group.born && frame >= s.birth) { group.living.push(bornBoid(group.b, s.start, s.velocity, { g: group.g, index, born: s.birth })); group.born = index + 1; } });
      group.frames.push(group.living.map((b) => known([...b.p], group.system, b.index, b.born, [...b.v])));
      group.ids.push(group.living.map((b) => b.index));
    }
  }
  if (setFrame) setFrame(doc, back);
  for (const group of groups) { keepBaked(group.obj, group.system, { start, end, frames: group.frames, ids: group.ids, health: group.living.map((b) => b.health), mode: group.living.map((b) => b.mode) }); done?.add(group.system); }
  return end - start + 1;
}

/** Hair at rest, strand by strand, in world space: as it was shaped by hand or straight out of the surface, then led by curve guides. */
function hairAtRest(doc, obj, system, guides, drop = 0) {
  const n = Math.max(1, system.hairSegments);
  const g = v3.mul(doc.gravity, system.gravity);
  const strands = system.hair ? editedStrands(doc, obj, system) : spawnList(doc, obj, system).map((s) => Array.from({ length: n + 1 }, (_, i) => { const t = (i / n) * system.hairLength; return v3.add(v3.add(s.start, v3.mul(s.dir, t)), v3.mul(g, drop * t * t)); }));
  if (!guides.length) return strands;
  return strands.map((strand) => {
    let moved = [0, 0, 0];
    return strand.map((p, i) => {
      if (!i) return p;
      const u = i / (strand.length - 1);
      let out = v3.add(p, moved);
      for (const ready of guides) {
        const hold = guideHold(ready, strand[0]);
        const led = Math.max(1e-6, 1 - (ready.f.guideFree ?? 0));
        if (hold > 0 && u <= led) out = ready.f.guideAdditive ? v3.add(out, v3.mul(v3.sub(guidePlace(ready, strand[0], u / led), strand[0]), hold)) : v3.lerp(out, guidePlace(ready, strand[0], u / led), hold);
      }
      moved = v3.sub(out, p);
      return out;
    });
  });
}

/**
 * Strands that swing: each is a chain held at its root, pulled back to its resting shape by `hairStiffness` (and by how much each of its points
 * weighs, when it was shaped by hand). The roots follow the surface through `setFrame(doc, frame)` when it is given.
 */
function bakeHair(doc, obj, system, { start, end, setFrame }) {
  const back = doc.frame;
  const around = surroundings(doc, obj, system.fieldWeights);
  const g = v3.mul(doc.gravity, system.gravity * gravityWeight(system.fieldWeights));
  const substeps = 3;
  const h = 1 / doc.fps / substeps;
  const rest = () => hairAtRest(doc, obj, system, around.guides);
  const lengthsOf = (strand) => strand.slice(1).map((p, i) => v3.dist(p, strand[i]));
  const weights = (system.hair ? liveStrands(doc, obj, system) : []).map((s) => s.w ?? null);
  let now = null;
  let before = null;
  let lengths = null;
  const frames = [];
  for (let frame = start; frame <= end; frame++) {
    if (setFrame) { setFrame(doc, frame); around.refresh(); }
    const home = rest();
    if (!now) { now = home.map((s) => s.map((p) => [...p])); before = now.map((s) => s.map((p) => [...p])); lengths = now.map(lengthsOf); } else {
      const pull = Math.min(1, (system.hairStiffness ?? 0.2) * 0.2);
      const keep = 1 - Math.min(1, (system.hairDamping ?? 0.1) * 0.3);
      now.forEach((strand, k) => {
        const root = strand[0];
        for (let s = 1; s <= substeps; s++) {
          const was = strand.map((p) => [...p]);
          strand[0] = v3.lerp(root, home[k][0], s / substeps);
          for (let i = 1; i < strand.length; i++) {
            const move = v3.mul(v3.sub(was[i], before[k][i]), keep);
            let force = g;
            if (around.fields.length) force = v3.add(force, fieldsForce(around.fields, was[i], v3.mul(move, 1 / h), system.charge ?? 1, true));
            const free = v3.add(v3.add(was[i], move), v3.mul(force, h * h));
            strand[i] = v3.lerp(free, home[k][i], pull * (weights[k]?.[i] ?? 1));
            pushOut(strand[i], around.walls, 0.005, was[i]);
          }
          holdStrand(strand, lengths[k]);
          before[k] = was;
        }
      });
    }
    frames.push(now.map((s, i) => Object.assign(s.map((p) => [...p]), { index: i, random: chanceOf(system.seed, i) })));
  }
  if (setFrame) setFrame(doc, back);
  return keepBaked(obj, system, { start, end, frames, ids: frames.map((f) => f.map((_, i) => i)) });
}

/** Where particle `i` is when nothing is baked: (spawned, i, frame) → a point. */
function flightOf(doc, obj, system) {
  if (system.physics === 'BOIDS' || system.physics === 'FLUID') return (s) => s.start;
  if (system.physics === 'KEYED') {
    // Each particle heads for its own place on every target, or for the target itself when that has no surface.
    const stops = (system.keys ?? []).map((id) => getObject(doc, id)).filter((o) => o && o !== obj).map((o) => (o.type === 'MESH' ? spawnList(doc, o, { ...system, velocity: 0, randomVelocity: 0 }).map((s) => s.start) : worldPosition(doc, o)));
    if (stops.length) return (s, i, frame) => {
      const at = (k) => (k <= 0 ? s.start : Array.isArray(stops[Math.min(k, stops.length) - 1][0]) ? stops[Math.min(k, stops.length) - 1][i] : stops[Math.min(k, stops.length) - 1]);
      const t = Math.max(0, Math.min(1, (frame - s.birth) / Math.max(1, system.lifetime))) * stops.length;
      const k = Math.min(stops.length - 1, Math.floor(t));
      const u = t - k;
      const [a, b, c, d] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
      return [0, 1, 2].map((x) => 0.5 * (2 * b[x] + (c[x] - a[x]) * u + (2 * a[x] - 5 * b[x] + 4 * c[x] - d[x]) * u * u + (3 * b[x] - a[x] - 3 * c[x] + d[x]) * u * u * u));
    };
  }
  const g = v3.mul(doc.gravity, system.gravity);
  return (s, _, frame) => { const age = (frame - s.birth) / doc.fps; return v3.add(v3.add(s.start, v3.mul(s.velocity, age)), v3.mul(g, 0.5 * age * age)); };
}

/** Each particle's birth frame, starting point and velocity. */
export function spawnList(doc, obj, system, given = null) {
  const mesh = given ?? (obj.type === 'MESH' ? evaluatedMesh(doc, obj) : null);
  const m = worldMatrix(doc, obj);
  const q = new Vector3();
  const random = rng(system.seed);
  const faces = mesh?.faces ?? [];
  const out = [];
  for (let i = 0; i < system.count; i++) {
    const birth = system.frameStart + (i / Math.max(1, system.count)) * (system.frameEnd - system.frameStart);
    const [r1, r2, r3, r4, r5] = [random(), random(), random(), random(), random()];
    let origin = [0, 0, 0];
    let normal = [0, 0, 1];
    if (faces.length) {
      const face = faces[Math.floor(r1 * faces.length)];
      const a = mesh.verts[face[0]];
      const t = 1 + Math.floor(r2 * (face.length - 2));
      const [b, c] = [mesh.verts[face[t]], mesh.verts[face[t + 1]]];
      const [u, v] = r3 + r4 > 1 ? [1 - r3, 1 - r4] : [r3, r4];
      origin = v3.add(a, v3.add(v3.mul(v3.sub(b, a), u), v3.mul(v3.sub(c, a), v)));
      normal = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
    }
    q.set(origin[0], origin[1], origin[2]).applyMatrix4(m);
    const start = [q.x, q.y, q.z];
    q.set(normal[0], normal[1], normal[2]).transformDirection(m);
    const dir = [q.x, q.y, q.z];
    const jitter = [r5 - 0.5, random() - 0.5, random() - 0.5];
    out.push({ birth, start, dir, velocity: v3.add(v3.mul(dir, system.velocity), v3.mul(jitter, system.randomVelocity * 2)) });
  }
  return out;
}

function ballistic(doc, obj, system, frame) {
  if (system.kind === 'HAIR') {
    const guides = doc.objects.some((o) => o.field?.kind === 'GUIDE') ? leadingGuides(prepareFields(doc, { exclude: obj, weights: system.fieldWeights })) : [];
    return hairAtRest(doc, obj, system, guides, 0.02).map((s, i) => Object.assign(s, { index: i, random: chanceOf(system.seed, i) }));
  }
  const out = [];
  const flight = flightOf(doc, obj, system);
  for (const [i, s] of spawnList(doc, obj, system).entries()) {
    if (frame < s.birth || frame - s.birth > system.lifetime) continue;
    const p = [...flight(s, i, frame)];
    const before = flight(s, i, frame - 0.5);
    const after = flight(s, i, frame + 0.5);
    out.push(known(p, system, i, s.birth, v3.mul(v3.sub(after, before), doc.fps)));
  }
  return out;
}

/** Where each particle of a system started and where it is now, for a mesh that breaks apart with them (world space). */
export function emissionAt(doc, obj, system, frame, mesh) {
  const flight = flightOf(doc, obj, system);
  const baked = system.physics === 'KEYED' ? null : obj.cache?.particles?.get?.(system);
  const at = baked ? Math.max(baked.start, Math.min(baked.end, Math.round(frame))) - baked.start : 0;
  return spawnList(doc, obj, system, mesh).map((s, i) => {
    if (frame < s.birth) return { start: s.start, now: s.start, state: 'UNBORN' };
    let dead = frame - s.birth > system.lifetime;
    let known = baked && !dead ? baked.ids[at].indexOf(i) : -1;
    if (baked && !dead && known < 0 && system.boids) {
      // A boid that lost a fight stays where it fell.
      for (let back = at - 1; back >= 0; back--) { known = baked.ids[back].indexOf(i); if (known >= 0) return { start: s.start, now: baked.frames[back][known], state: 'DEAD' }; }
      dead = true;
    }
    const now = known >= 0 ? baked.frames[at][known] : flight(s, i, Math.min(frame, s.birth + system.lifetime));
    return { start: s.start, now, state: dead ? 'DEAD' : 'ALIVE' };
  });
}

export function clearCaches(doc) {
  for (const o of doc.objects) o.cache = {};
}

export { getObject };
