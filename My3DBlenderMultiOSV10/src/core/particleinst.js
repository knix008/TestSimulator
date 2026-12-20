// How particles stand: which way each is turned, how it spins, how large it is, and the objects shown in their place.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { GEOMETRY_TYPES, getObject, worldMatrix } from './doc.js';
import { v3 } from './mesh.js';
import { particleChance, particlesAt, spawnList, velocityOver } from './physics.js';
import { collectionTree, inCollections } from './viewlayers.js';

export const ROTATION_AXES = ['NONE', 'NORMAL', 'NORMAL_TANGENT', 'VELOCITY', 'GLOBAL_X', 'GLOBAL_Y', 'GLOBAL_Z', 'OBJECT_X', 'OBJECT_Y', 'OBJECT_Z'];
export const SPIN_AXES = ['NONE', 'VELOCITY', 'HORIZONTAL', 'VERTICAL', 'GLOBAL_X', 'GLOBAL_Y', 'GLOBAL_Z', 'RANDOM'];

const vec = (a) => new Vector3(a[0], a[1], a[2]);
const axisOf = (letter) => ['X', 'Y', 'Z'].map((x) => Number(x === letter));
/** Turns the particle's own X axis along `way`, its Z axis as upright as that leaves it. */
function alongX(way) {
  const x = vec(way);
  if (x.lengthSq() < 1e-18) return new Quaternion();
  x.normalize();
  // Straight up or down there is no "upright": a quarter turn about Y.
  const y = Math.abs(x.z) > 0.999999 ? new Vector3(0, 1, 0) : new Vector3(-x.y, x.x, 0).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
}
const any = (chance) => { const [a, b, c, d] = [0, 1, 2, 3].map((k) => chance(k) * 2 - 1); return new Quaternion(a, b, c, d).normalize(); };

/** A particle's size: the system's, each smaller by its own chance, and by the system's textures when the particle itself is given. */
export const particleSize = (system, index, p = null) => (system.size ?? 0.05) * (p?.grown ?? 1) * (1 - (system.sizeRandom ?? 0) * (system.sizeRandom ? particleChance(system.seed, index, 11) : 0));

/** The way a particle spins at a velocity: an axis times radians a second. */
function spinOf(system, index, velocity) {
  const factor = system.spinFactor ?? 1;
  const mode = system.spin ?? 'NONE';
  if (mode === 'NONE') return [0, 0, 0];
  const flat = v3.cross(velocity, [0, 0, 1]);
  const axis = mode === 'VELOCITY' ? velocity : mode === 'HORIZONTAL' ? flat : mode === 'VERTICAL' ? v3.cross(flat, velocity) : mode === 'RANDOM' ? [0, 1, 2].map((k) => particleChance(system.seed, index, 20 + k) - 0.5) : axisOf(mode.at(-1));
  const l = v3.len(axis);
  return l > 1e-9 ? v3.mul(axis, factor / l) : [0, 0, 0];
}

/** Which way each particle is turned at a frame, and how it spins: (particle, number) → { turn (Quaternion), angular }. */
export function particleTurns(doc, obj, system, frame) {
  const flock = system.physics === 'BOIDS';
  const velocityAt = flock || (system.rotations && system.spinDynamic) ? velocityOver(doc, obj, system) : null;
  if (flock) {
    // A boid looks where it flies and leans into its turns, as far as `bank` says; `pitch`: how far its nose follows up and down.
    const [bank, pitch] = [system.boids?.bank ?? 1, system.boids?.pitch ?? 1];
    return (p) => {
      const v = p.velocity ?? [1, 0, 0];
      const was = velocityAt(p.index, frame - 1) ?? v;
      const along = v3.norm([v[0], v[1], v[2] * pitch]);
      if (!v3.len(along)) return { turn: new Quaternion(), angular: [0, 0, 0] };
      const pull = v3.mul(v3.sub(v, was), doc.fps);
      const sideways = v3.sub(pull, v3.mul(along, v3.dot(pull, along)));
      const x = vec(along);
      const y = new Vector3().crossVectors(vec(v3.add([0, 0, 1], v3.mul([sideways[0], sideways[1], 0], bank / 9.81))), x);
      if (y.lengthSq() < 1e-12) return { turn: alongX(along), angular: [0, 0, 0] };
      y.normalize();
      const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y)));
      const [a, b] = [v3.norm(was), v3.norm(v)];
      const axis = v3.cross(a, b);
      const angle = Math.atan2(v3.len(axis), v3.dot(a, b)) * doc.fps;
      return { turn, angular: v3.mul(v3.norm(axis), angle) };
    };
  }
  if (!system.rotations) return () => ({ turn: new Quaternion(), angular: [0, 0, 0] });
  const born = spawnList(doc, obj, system);
  const world = worldMatrix(doc, obj);
  const mode = system.rotationAxis ?? 'VELOCITY';
  const start = (index, s) => {
    const chance = (k) => particleChance(system.seed, index, k + 1);
    if (mode === 'NORMAL_TANGENT') {
      const x = vec(s?.dir ?? [0, 0, 1]);
      const y = vec(s?.side ?? [1, 0, 0]);
      y.addScaledVector(x, -x.dot(y)).normalize();
      return y.lengthSq() ? new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y))) : alongX(s.dir);
    }
    const way = mode === 'NONE' ? [1, 0, 0] : mode === 'NORMAL' ? s?.dir ?? [0, 0, 1] : mode === 'VELOCITY' ? s?.velocity ?? [1, 0, 0] : mode.startsWith('GLOBAL') ? axisOf(mode.at(-1)) : new Vector3(...axisOf(mode.at(-1))).transformDirection(world).toArray();
    const q = alongX(way);
    if (system.rotationRandom) q.slerp(any(chance), system.rotationRandom);
    const phase = (system.phase ?? 0) + (system.phaseRandom ? system.phaseRandom * chance(7) : 0);
    return q.multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), phase * Math.PI));
  };
  const follows = ['VELOCITY', 'HORIZONTAL', 'VERTICAL'].includes(system.spin);
  return (p, number) => {
    const index = p.index ?? number;
    const s = born[index];
    const turn = start(index, s);
    const first = p.birth ?? s?.birth ?? system.frameStart;
    if (!system.spinDynamic) return { turn, angular: spinOf(system, index, s?.velocity ?? p.velocity ?? [0, 0, 0]) };
    const axis = new Vector3();
    const step = new Quaternion();
    const spin = (w, seconds) => { const l = v3.len(w); if (l > 1e-9 && seconds > 0) turn.premultiply(step.setFromAxisAngle(axis.set(w[0] / l, w[1] / l, w[2] / l), l * seconds)); };
    if (!follows && system.spin && system.spin !== 'NONE') {
      const w = spinOf(system, index, [0, 0, 0]);
      spin(w, (frame - first) / doc.fps);
      return { turn, angular: w };
    }
    // It turns along with its path, and about it as it spins: frame by frame from its birth.
    let was = s?.velocity ?? p.velocity ?? [0, 0, 0];
    let angular = [0, 0, 0];
    for (let f = first; f < frame - 1e-6;) {
      const next = Math.min(frame, Math.floor(f + 1 + 1e-6));
      const now = velocityAt(index, next) ?? was;
      const seconds = (next - f) / doc.fps;
      const [a, b] = [v3.norm(was), v3.norm(now)];
      const side = v3.cross(a, b);
      const l = v3.len(side);
      angular = l > 1e-9 && seconds > 0 ? v3.mul(side, Math.atan2(l, v3.dot(a, b)) / l / seconds) : [0, 0, 0];
      spin(angular, seconds);
      if (system.spin && system.spin !== 'NONE') spin(spinOf(system, index, now), seconds);
      was = now;
      f = next;
    }
    return { turn, angular };
  };
}

/** Which objects a system shows for a particle: sets of { object, matrix (within the set) }, and which set each gets. */
function setsOf(doc, obj, system) {
  if (system.renderAs === 'OBJECT') { const object = getObject(doc, system.instanceObject); return object && object !== obj ? [[{ object, matrix: null }]] : []; }
  if (system.renderAs !== 'COLLECTION' || !system.instanceCollection) return [];
  const inside = collectionTree(doc, system.instanceCollection);
  const list = doc.objects.filter((o) => o !== obj && inCollections(o, inside) && GEOMETRY_TYPES.has(o.type));
  if (!system.wholeCollection && system.useCount && system.instanceCounts?.length) {
    // Each as often as its count says, in the order of the list.
    return system.instanceCounts.flatMap(({ object, count }) => { const o = list.find((x) => x.id === object); return o ? Array.from({ length: Math.max(0, count) }, () => [{ object: o, matrix: null }]) : []; });
  }
  if (!system.wholeCollection) return list.map((object) => [{ object, matrix: null }]);
  const offset = doc.collections.find((c) => c.id === system.instanceCollection)?.instanceOffset ?? [0, 0, 0];
  return list.length ? [list.map((object) => ({ object, matrix: new Matrix4().makeTranslation(-offset[0], -offset[1], -offset[2]).multiply(worldMatrix(doc, object)) }))] : [];
}

// An object without its own rotation stands with its Y axis along the particle's X, as a thing that looks ahead.
const FORWARD = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
/** Every object that stands for a particle of `obj`: { object, matrix, owner, particle, system, number }. */
export function particleInstances(doc, obj, frame = doc.frame) {
  const out = [];
  for (const system of obj.particles ?? []) {
    if (system.kind === 'HAIR') continue;
    const sets = setsOf(doc, obj, system);
    if (!sets.length) continue;
    const turns = particleTurns(doc, obj, system, frame);
    // A system from before particles could turn shows its objects as they are, whatever their scale.
    const old = system.rotations === undefined && system.physics !== 'BOIDS';
    particlesAt(doc, obj, system, frame).forEach((p, number) => {
      const index = p.index ?? number;
      const size = particleSize(system, index, p);
      const { turn, angular } = turns(p, number);
      p.angular = angular;
      p.size = size;
      const set = sets[system.pickRandom ? Math.min(sets.length - 1, Math.floor(particleChance(system.seed, index, 31) * sets.length)) : index % sets.length];
      for (const { object, matrix } of set) {
        const m = new Matrix4();
        if (old) m.makeScale(size, size, size).setPosition(p[0], p[1], p[2]);
        else {
          const q = turn.clone();
          if (!matrix && !system.instanceRotation) q.multiply(FORWARD);
          const at = new Vector3(p[0], p[1], p[2]);
          if (matrix) m.compose(at, q, new Vector3(size, size, size)).multiply(matrix);
          else {
            const [rotation, scale] = [new Quaternion(), new Vector3(1, 1, 1)];
            worldMatrix(doc, object).decompose(new Vector3(), rotation, scale);
            if (system.instanceRotation) q.multiply(rotation);
            m.compose(at, q, system.instanceScale === false ? new Vector3(size, size, size) : scale.multiplyScalar(size));
          }
        }
        out.push({ object, matrix: m, owner: obj, particle: p, system, number });
      }
    });
  }
  return out;
}
