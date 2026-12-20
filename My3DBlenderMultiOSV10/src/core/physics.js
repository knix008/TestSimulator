// Simulations, baked per frame into obj.cache: rigid bodies, cloth / soft bodies (mass-spring), particles.
import { Matrix4, Vector3 } from 'three';
import { boundingBox, closestOnTriangle, isManifold, v3 } from './mesh.js';
import { evaluatedMesh, getObject, isVisible, worldMatrix, worldPosition } from './doc.js';
import { simulateRigid } from './rigid.js';
import { bornBoid, stepCrowd } from './boids.js';
import { bakeCloth } from './clothbake.js';
import { defaultCloth } from './clothsettings.js';
import { bakeSoftBody } from './softbake.js';
import { defaultSoftBody } from './softsettings.js';
import { FIELD_KINDS, defaultField, fieldForce, fieldsForce, forceOf, gravityWeight, guideHold, guidePlace, guideStep, leadingGuides, prepareField, prepareFields, fieldStrength } from './fields.js';
import { collectionTree, inCollections } from './viewlayers.js';
import { editedStrands, liveStrands } from './hairedit.js';
import { boidSpeedLimit, boidWishes, holdStrand, relaxFluid, thickenFluid } from './particlephys.js';
import { CHILD_INFLUENCES, particleTextures } from './particletex.js';
import { defaultChildShape, shapedPoint, shapedStrand, shapesChildren } from './childshape.js';
import { domainCloud, simCache } from './simulation.js';
import { triTree } from './trimesh.js';

export { FIELD_KINDS, bakeCloth, bakeSoftBody, defaultCloth, defaultField, defaultSoftBody, fieldForce };

// The world of rigid bodies. A scene without the word keeps the program's own pace (20 steps a frame); null: there is none, and nothing falls.
export { RIGID_SHAPES, defaultRigidBody, defaultRigidWorld } from './rigidsettings.js';
export const PARTICLE_PHYSICS = ['NEWTON', 'KEYED', 'BOIDS', 'FLUID'];
// `physics`: NEWTON flies by itself; KEYED goes from its birthplace to each object in `keys` in turn over its life; BOIDS flock and FLUID flows, and
// both need baking because each particle depends on the others. `hairDynamics`: baked strands that swing.
// `boids` (boids.js) gives a flock rules of its own in place of the plain flocking; `relations`: [{ object, system, mode }] say which other
// systems are friends or enemies. `hair` is hair shaped by hand (hairedit.js). `fluidSource` shows a baked liquid's particles instead.
// `rotations` and the settings after it say which way particles are turned (particleinst.js).
// `fieldWeights`: how much each kind of field acts on the system (fields.js).
export const defaultParticles = () => ({
  name: 'Particles', count: 500, frameStart: 1, frameEnd: 100, lifetime: 80, velocity: 2, randomVelocity: 0.5, gravity: 1, size: 0.05, seed: 1, kind: 'EMITTER', hairLength: 0.5, hairSegments: 4,
  bounce: 0.4, damping: 0, textures: [], children: 0, childRadius: 0.1, ...defaultChildShape(), renderAs: 'POINT', instanceObject: null, charge: 1,
  sizeRandom: 0, rotations: false, rotationAxis: 'VELOCITY', rotationRandom: 0, phase: 0, phaseRandom: 0, spin: 'NONE', spinFactor: 1, spinDynamic: false,
  instanceCollection: null, wholeCollection: false, pickRandom: false, instanceRotation: false, instanceScale: true,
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
export function bakeRigidBodies(doc, { start = doc.frameStart, end = doc.frameEnd, substeps = doc.rigidWorld?.substeps ?? 20 } = {}) {
  const world = doc.rigidWorld;
  if (world === null || world?.enabled === false) { for (const o of doc.objects) if (o.rigidBody) delete o.cache?.transform; return 0; }
  if (world) for (const o of doc.objects) if (o.rigidBody) delete o.cache?.transform;
  const w = world?.fieldWeights;
  const near = w?.collection ? collectionTree(doc, w.collection) : null;
  // The fields of a frame are made ready once for all bodies.
  const ready = new Map();
  let frame = null;
  const force = (d, o, p, v) => {
    if (d.frame !== frame) { ready.clear(); frame = d.frame; }
    const share = w ? (near && !inCollections(o, near) ? 0 : (w.all ?? 1) * (w[o.field.kind] ?? 1)) : 1;
    if (!share) return [0, 0, 0];
    if (!ready.has(o)) ready.set(o, prepareField(d, o));
    const f = forceOf(ready.get(o), p, v);
    return share === 1 ? f : v3.mul(f, share);
  };
  return simulateRigid(doc, { start, end, substeps, fieldForce: force, world: world ?? null, gravityScale: gravityWeight(w) });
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
/** Another such number, one for each `k`. */
export const particleChance = (seed, i, k = 0) => chanceOf((seed ?? 1) + k * 7919, i);
/** Writes what is known of a particle beside its place, for whoever draws it: its number, birth (frame), life (frames), speed (a second) and chance. */
function known(p, system, index, birth, velocity, life = system.lifetime) { p.index = index; p.birth = birth; p.life = life; p.velocity = velocity; p.random = chanceOf(system.seed, index); return p; }
/** The same for one that was spawned, its size at a frame included. */
const knownOf = (p, system, index, s, velocity, frame) => { known(p, system, index, s.birth, velocity, lifeOf(system, s)); if (s.grown) p.grown = s.grown(frame); return p; };
const lifeOf = (system, s) => system.lifetime * (s.life ?? 1);
/** What is left of a speed after one frame of damping. */
const keptSpeed = (doc, system, s) => Math.max(0, 1 - (system.damping ?? 0) * (s.damp ?? 1) * (25 / doc.fps));
/** How fast one particle flies at a frame: (index, frame) → velocity, or null before its birth. */
export function velocityOver(doc, obj, system) {
  const baked = system.physics === 'KEYED' ? null : obj.cache?.particles?.get?.(system);
  if (baked) return (index, frame) => { const f = Math.round(frame) - baked.start; const at = baked.ids?.[f]?.indexOf(index) ?? -1; return at < 0 ? null : baked.frames[f][at].velocity; };
  const flight = flightOf(doc, obj, system);
  const born = spawnList(doc, obj, system);
  return (index, frame) => { const s = born[index]; return !s || frame < s.birth ? null : v3.mul(v3.sub(flight(s, index, frame + 0.5), flight(s, index, frame - 0.5)), doc.fps); };
}
const alike = (child, parent) => { for (const k of ['index', 'birth', 'life', 'velocity', 'random', 'grown']) if (parent[k] !== undefined) child[k] = parent[k]; return child; };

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
    return withChildren(points.map((p, i) => known([p[0], p[1], p[2]], system, i, start, speeds.slice(i * 3, i * 3 + 3), end - start + 1)), system, doc, obj, frame);
  }
  // Hair being combed shows as it is combed, not as it swung.
  const combed = system.kind === 'HAIR' && doc.mode === 'PARTICLE_EDIT' && doc.activeId === obj.id;
  const baked = combed ? null : obj.cache?.particles?.get?.(system);
  if (baked && (system.kind === 'HAIR' ? system.hairDynamics : system.physics !== 'KEYED')) {
    const f = Math.max(baked.start, Math.min(baked.end, Math.round(frame)));
    return withChildren(baked.frames[f - baked.start], system, doc, obj, frame);
  }
  return withChildren(ballistic(doc, obj, system, frame), system, doc, obj, frame);
}

/** A polyline with `count` points, evenly spread over its own. */
const respread = (points, count) => Array.from({ length: count }, (_, i) => { const x = (i * (points.length - 1)) / (count - 1); const k = Math.min(points.length - 2, Math.floor(x)); return v3.lerp(points[k], points[k + 1], x - k); });

/** What shapes the children of a system: (their parent, the parent's place in the list, the child's number, its points as they are) → its points. */
function childShaper(doc, obj, system) {
  if (!shapesChildren(system)) return null;
  const mesh = obj.type === 'MESH' && system.textures?.length ? evaluatedMesh(doc, obj) : null;
  const textures = particleTextures(doc, obj, system, mesh);
  const m = worldMatrix(doc, obj);
  const back = m.clone().invert();
  const axes = [0, 1, 2].map((k) => v3.norm(m.elements.slice(k * 4, k * 4 + 3)));
  const q = new Vector3();
  const local = (p) => q.set(p[0], p[1], p[2]).applyMatrix4(back).toArray();
  // Where the parent stands on its surface, for textures that go by the UV map.
  let roots = null;
  const uvOf = (index) => {
    if (!system.textures?.some((s) => s.coords === 'UV')) return null;
    roots ??= system.hair ? liveStrands(doc, obj, system) : spawnList(doc, obj, system).filter((s) => system.kind !== 'HAIR' || !s.gone);
    const r = roots[index];
    if (!r || r.place) return r?.place?.uv ?? null;
    return (map) => { const w = ((map && mesh?.uvLayers?.find((l) => l.name === map)?.uvs) || mesh?.uvs)?.[r.f]; return w && [0, 1].map((k) => w[0][k] * r.b[0] + w[r.t + 1][k] * r.b[1] + w[r.t + 2][k] * r.b[2]); };
  };
  return (parent, index, child, points, share = 0, age = null) => {
    const number = index * 1009 + child;
    const tex = textures ? textures({ world: points[0], local: local(points[0]), uv: uvOf(index), share, age: age ?? 0 }, CHILD_INFLUENCES) : null;
    const c = { s: system, tex, axes, chance: [0, 1, 2, 3].map((k) => 2 * particleChance(system.seed, number, 51 + k) - 1), home: local(points[0]) };
    if (system.kind === 'HAIR') return shapedStrand(points, parent, c);
    const v = parent.velocity && v3.len(parent.velocity) > 1e-9 ? v3.norm(parent.velocity) : [0, 0, 1];
    return [shapedPoint(points[0], parent, v, age ?? 0, { ...c, start: v3.sub(points[0], parent) })];
  };
}

/** Children: several more around each parent, each keeping its own offset. */
function withChildren(list, system, doc, obj, frame) {
  const count = Math.max(0, system.children ?? 0);
  if (!count) return list;
  const out = [...list];
  const random = rng((system.seed ?? 1) + 7);
  const offsets = Array.from({ length: count }, () => {
    const d = v3.norm([random() - 0.5, random() - 0.5, random() - 0.5]);
    return v3.mul(d, random() * (system.childRadius ?? 0.1));
  });
  const shape = childShaper(doc, obj, system);
  // Waves need more points than a straight hair has.
  const fine = system.kind === 'HAIR' && shape && ((system.kink ?? 'NONE') !== 'NONE' || system.rough || system.roughRandom || system.twist || system.clumpShape) ? Math.min(129, Math.max(17, Math.ceil((system.kinkFrequency ?? 2) * 8) + 1)) : 0;
  list.forEach((parent, at) => {
    const path = fine > parent.length ? respread(parent, fine) : parent;
    offsets.forEach((offset, k) => {
      if (system.kind === 'HAIR') {
        const points = path.map((p, i) => v3.add(p, v3.mul(offset, path.length > 1 ? 1 - (0.5 * i) / (path.length - 1) : 1)));
        out.push(alike(shape ? shape(path, parent.index ?? at, k, points, at / list.length) : points, parent));
      } else {
        const p = v3.add(parent, offset);
        out.push(alike(shape ? shape(parent, parent.index ?? at, k, [p], at / list.length, parent.birth === undefined ? 0 : Math.max(0, Math.min(1, (frame - parent.birth) / Math.max(1e-6, parent.life))))[0] : p, parent));
      }
    });
  });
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
    const alive = state.filter((b) => frame >= b.birth && frame - b.birth <= lifeOf(system, b));
    const moving = alive.filter((b) => b.p);
    for (const b of alive) if (!b.p) { b.p = [...b.start]; b.v = [...b.velocity]; }
    const h = dt / substeps;
    for (let s = 0; s < substeps && moving.length; s++) {
      clock(frame, s);
      const wishes = flock ? boidWishes(moving, system, target ? worldPosition(doc, target) : null) : null;
      const before = moving.map((b) => [...b.p]);
      moving.forEach((b, i) => {
        let force = wishes ? wishes[i] : b.gravity === undefined ? g : v3.mul(g, b.gravity);
        if (around.fields.length) force = v3.add(force, v3.mul(fieldsForce(around.fields, b.p, b.v, charge, false, system.size ?? 0.05), b.field ?? 1));
        if (flock) {
          // Turn away from what lies ahead, before touching it.
          const ahead = v3.add(b.p, v3.mul(b.v, 0.4));
          const wall = pushOut(ahead, around.walls, margin * 2, b.p);
          for (const w of wall?.hits ?? []) force = v3.add(force, v3.mul(w.normal, (system.boidSpeed ?? 3) * 6));
        }
        b.v = v3.mul(v3.add(b.v, v3.mul(force, h)), keptSpeed(doc, system, b) ** (1 / substeps));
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
      for (const [index, b] of state.entries()) if (b.p && frame >= b.birth && frame - b.birth <= lifeOf(system, b)) { shown.push(knownOf([...b.p], system, index, b, [...b.v], frame)); who.push(index); }
      frames.push(shown);
      ids.push(who);
      continue;
    }
    for (const [index, b] of state.entries()) {
      if (frame < b.birth || frame - b.birth > lifeOf(system, b)) continue;
      if (!b.p) { b.p = [...b.start]; b.v = [...b.velocity]; }
      if (frame > Math.max(start, Math.ceil(b.birth))) {
        for (let s = 0; s < substeps; s++) {
          const h = dt / substeps;
          let force = b.gravity === undefined ? g : v3.mul(g, b.gravity);
          clock(frame, s);
          if (around.fields.length) force = v3.add(force, v3.mul(fieldsForce(around.fields, b.p, b.v, charge, true, system.size ?? 0.05), b.field ?? 1));
          b.v = v3.mul(v3.add(b.v, v3.mul(force, h)), system.damping ? keptSpeed(doc, system, b) ** (1 / substeps) : 1);
          const before = b.p;
          let next = v3.add(b.p, v3.mul(b.v, h));
          if (around.guides.length) {
            // A guide leads by the share of the life that is over, and leaves the speed it gave.
            const life = Math.min(1, (frame - 1 + (s + 1) / substeps - b.birth) / Math.max(1e-6, lifeOf(system, b)));
            const led = guideStep(around.guides, b.start, next, life, b.led, substeps);
            if (led) { next = led.p; b.v = v3.mul(v3.sub(v3.sub(next, before), led.ride), 1 / h); b.ride = v3.mul(led.ride, 1 / h); } else if (b.ride) { b.v = v3.add(b.v, b.ride); next = v3.add(next, v3.mul(b.ride, h)); b.ride = null; }
            b.led = life;
          }
          const hit = pushOut(next, around.walls, margin, before);
          if (hit) bounce(b, hit);
          b.p = next;
        }
      }
      shown.push(knownOf([...b.p], system, index, b, [...b.v], frame));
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
      force: (p, v) => (around.fields.length ? fieldsForce(around.fields, p, v, s.charge ?? 1, false, s.size ?? 0.05) : [0, 0, 0]),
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
    const alive = groups.flatMap((group) => { group.living = group.living.filter((b) => b.alive !== false && frame - b.born <= lifeOf(group.system, group.seeds[b.index])); return group.living; });
    stepCrowd(groups, alive, { time: frame, fps: doc.fps, dt: 1 / doc.fps, steps: 3, random, object });
    for (const [id, o] of now) if (o) was.set(id, o.p);
    // Objects that rules and fields name are followed from the start, so that how fast they move is known when it matters.
    for (const r of groups.flatMap((x) => [...(x.b.states ?? []).flatMap((s) => s.rules.map((rule) => rule.object)), ...x.around.fields.filter((f) => f.kind === 'BOID').map((f) => f.obj.id)])) if (r && object(r)) was.set(r, object(r).p);
    for (const group of groups) {
      group.living = group.living.filter((b) => b.alive !== false);
      group.seeds.forEach((s, index) => { if (index >= group.born && frame >= s.birth) { group.living.push(bornBoid(group.b, s.start, s.velocity, { g: group.g, index, born: s.birth })); group.born = index + 1; } });
      group.frames.push(group.living.map((b) => knownOf([...b.p], group.system, b.index, group.seeds[b.index], [...b.v], frame)));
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
  const strands = system.hair ? editedStrands(doc, obj, system) : spawnList(doc, obj, system).filter((s) => !s.gone).map((s) => Array.from({ length: n + 1 }, (_, i) => { const t = (i / n) * system.hairLength; return v3.add(v3.add(s.start, v3.mul(s.dir, t)), v3.mul(g, drop * t * t)); }));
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
            if (around.fields.length) force = v3.add(force, fieldsForce(around.fields, was[i], v3.mul(move, 1 / h), system.charge ?? 1, true, system.size ?? 0.05));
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
      const t = Math.max(0, Math.min(1, (frame - s.birth) / Math.max(1, lifeOf(system, s)))) * stops.length;
      const k = Math.min(stops.length - 1, Math.floor(t));
      const u = t - k;
      const [a, b, c, d] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
      return [0, 1, 2].map((x) => 0.5 * (2 * b[x] + (c[x] - a[x]) * u + (2 * a[x] - 5 * b[x] + 4 * c[x] - d[x]) * u * u + (3 * b[x] - a[x] - 3 * c[x] + d[x]) * u * u * u));
    };
  }
  const g = v3.mul(doc.gravity, system.gravity);
  if (system.damping) return (s, _, frame) => {
    // Damped flight: the speed fades by the same share every moment.
    const age = Math.max(0, (frame - s.birth) / doc.fps);
    const kept = keptSpeed(doc, system, s);
    if (!kept) return s.start;
    const k = -Math.log(kept) * doc.fps;
    const [far, fall] = k < 1e-9 ? [age, (age * age) / 2] : [(1 - Math.exp(-k * age)) / k, (age - (1 - Math.exp(-k * age)) / k) / k];
    return v3.add(v3.add(s.start, v3.mul(s.velocity, far)), v3.mul(g, (s.gravity ?? 1) * fall));
  };
  if (system.textures?.length) return (s, _, frame) => { const age = (frame - s.birth) / doc.fps; return v3.add(v3.add(s.start, v3.mul(s.velocity, age)), v3.mul(g, 0.5 * age * age * (s.gravity ?? 1))); };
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
  const textures = particleTextures(doc, obj, system, mesh);
  for (let i = 0; i < system.count; i++) {
    const birth = system.frameStart + (i / Math.max(1, system.count)) * (system.frameEnd - system.frameStart);
    const [r1, r2, r3, r4, r5] = [random(), random(), random(), random(), random()];
    let origin = [0, 0, 0];
    let normal = [0, 0, 1];
    let edge = [1, 0, 0];
    let uv = null;
    if (faces.length) {
      const f = Math.floor(r1 * faces.length);
      const face = faces[f];
      const a = mesh.verts[face[0]];
      const t = 1 + Math.floor(r2 * (face.length - 2));
      const [b, c] = [mesh.verts[face[t]], mesh.verts[face[t + 1]]];
      const [u, v] = r3 + r4 > 1 ? [1 - r3, 1 - r4] : [r3, r4];
      origin = v3.add(a, v3.add(v3.mul(v3.sub(b, a), u), v3.mul(v3.sub(c, a), v)));
      if (textures) uv = (map) => { const w = ((map && mesh.uvLayers?.find((l) => l.name === map)?.uvs) || mesh.uvs)?.[f]; return w && [0, 1].map((k) => w[0][k] + (w[t][k] - w[0][k]) * u + (w[t + 1][k] - w[0][k]) * v); };
      normal = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
      edge = v3.sub(mesh.verts[face[1]], a);
    }
    q.set(origin[0], origin[1], origin[2]).applyMatrix4(m);
    const start = [q.x, q.y, q.z];
    q.set(normal[0], normal[1], normal[2]).transformDirection(m);
    const dir = [q.x, q.y, q.z];
    q.set(edge[0], edge[1], edge[2]).transformDirection(m);
    const side = [q.x, q.y, q.z];
    const jitter = [r5 - 0.5, random() - 0.5, random() - 0.5];
    const s = { birth, start, dir, side, velocity: v3.add(v3.mul(dir, system.velocity), v3.mul(jitter, system.randomVelocity * 2)) };
    if (textures) byTextures(s, system, i, textures, { world: start, local: origin, uv, share: i / Math.max(1, system.count), time: i / Math.max(1, system.count) });
    out.push(s);
  }
  return out;
}

/** What the system's textures change about a particle as it is spawned. One that their density leaves out is never born. */
function byTextures(s, system, i, textures, place) {
  const by = textures(place, ['time', 'life', 'density', 'velocity', 'field', 'gravity', 'damp']);
  if (system.kind !== 'HAIR') {
    s.birth = system.frameStart + by.time * (system.frameEnd - system.frameStart);
    s.velocity = v3.mul(s.velocity, by.velocity);
    Object.assign(s, { life: by.life, field: by.field, gravity: by.gravity, damp: by.damp });
    const { birth } = s;
    s.grown = (frame) => textures({ ...place, age: Math.max(0, Math.min(1, (frame - birth) / Math.max(1e-6, system.lifetime * by.life))) }, ['size']).size;
  }
  if (particleChance(system.seed, i, 41) >= by.density) { s.birth = Infinity; s.gone = true; }
  s.place = place;
}

function ballistic(doc, obj, system, frame) {
  if (system.kind === 'HAIR') {
    const guides = doc.objects.some((o) => o.field?.kind === 'GUIDE') ? leadingGuides(prepareFields(doc, { exclude: obj, weights: system.fieldWeights })) : [];
    return hairAtRest(doc, obj, system, guides, 0.02).map((s, i) => Object.assign(s, { index: i, random: chanceOf(system.seed, i) }));
  }
  const out = [];
  const flight = flightOf(doc, obj, system);
  for (const [i, s] of spawnList(doc, obj, system).entries()) {
    if (frame < s.birth || frame - s.birth > lifeOf(system, s)) continue;
    const p = [...flight(s, i, frame)];
    const before = flight(s, i, frame - 0.5);
    const after = flight(s, i, frame + 0.5);
    out.push(knownOf(p, system, i, s, v3.mul(v3.sub(after, before), doc.fps), frame));
  }
  return out;
}

/** Where each particle of a system started and where it is now, for a mesh that breaks apart with them (world space). */
export function emissionAt(doc, obj, system, frame, mesh) {
  const flight = flightOf(doc, obj, system);
  const baked = system.physics === 'KEYED' ? null : obj.cache?.particles?.get?.(system);
  const at = baked ? Math.max(baked.start, Math.min(baked.end, Math.round(frame))) - baked.start : 0;
  return spawnList(doc, obj, system, mesh).map((s, i) => {
    if (frame < s.birth) return { start: s.start, now: s.start, state: 'UNBORN', age: 0 };
    let dead = frame - s.birth > lifeOf(system, s);
    let known = baked && !dead ? baked.ids[at].indexOf(i) : -1;
    if (baked && !dead && known < 0 && system.boids) {
      // A boid that lost a fight stays where it fell.
      for (let back = at - 1; back >= 0; back--) { known = baked.ids[back].indexOf(i); if (known >= 0) return { start: s.start, now: baked.frames[back][known], state: 'DEAD', age: 1 }; }
      dead = true;
    }
    const now = known >= 0 ? baked.frames[at][known] : flight(s, i, Math.min(frame, s.birth + lifeOf(system, s)));
    return { start: s.start, now, state: dead ? 'DEAD' : 'ALIVE', age: dead ? 1 : Math.min(1, (frame - s.birth) / Math.max(1e-6, lifeOf(system, s))) };
  });
}

export function clearCaches(doc) {
  for (const o of doc.objects) o.cache = {};
}

export { getObject };
