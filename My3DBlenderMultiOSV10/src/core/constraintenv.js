// What constraints.js asks about the scene: where targets are, in the space asked for, for an object's constraints and for a bone's.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { boneFrame, bonePoseMatrices, restBoneMatrix } from './armature.js';
import { intoFrame, outOfFrame } from './bonepose.js';
import { constraintPath, evaluatedArmature, evaluatedMesh, getObject, localMatrix, parentMatrix, worldMatrix } from './doc.js';
import { childParent, groupMatrix, solveConstraint } from './constraints.js';
import { angleNormals, standOff, surfaceQueries } from './shrink.js';
import { filmMatrix } from './trackconstraints.js';

/** Armatures being worked out, so that two that look at each other end. */
const busy = new Set();
const queries = new WeakMap();
const queriesOf = (mesh) => { if (!queries.has(mesh)) queries.set(mesh, surfaceQueries(mesh, { smooth: true })); return queries.get(mesh); };

/** The bones of an armature as their own constraints leave them; as posed where that is being worked out already. */
function posed(doc, rig) {
  if (busy.has(rig.id)) return rig.data;
  busy.add(rig.id);
  try { return evaluatedArmature(doc, rig); } finally { busy.delete(rig.id); }
}

/** The order of a rotation kept as three angles; the first one for the other ways of keeping it. */
const orderNamed = (mode) => (/^[XYZ]{3}$/.test(mode ?? '') ? mode : 'XYZ');
const restOf = (b) => (b ? restBoneMatrix(b) : new Matrix4());
const turnOnly = (m) => { const out = m.clone(); const e = out.elements; for (const k of [0, 4, 8]) { const l = Math.hypot(e[k], e[k + 1], e[k + 2]) || 1; e[k] /= l; e[k + 1] /= l; e[k + 2] /= l; } return out.setPosition(0, 0, 0); };

/**
 * `owner`: the object, or the armature holding the bone. `bone`: { arm, index } with the armature's bones as far as they are worked out.
 * `seen`: the objects whose matrices are being worked out.
 */
export function constraintEnv(doc, owner, { seen = new Set(), bone = null, world = null } = {}) {
  const worldOf = (obj) => (obj.id === owner.id && world ? world.clone() : worldMatrix(doc, obj, new Set(seen)));
  const rigs = new Map();
  const bonesOf = (rig) => {
    if (bone && rig.id === owner.id) return { arm: bone.arm, poses: bonePoseMatrices(bone.arm) };
    if (!rigs.has(rig.id)) { const arm = posed(doc, rig); rigs.set(rig.id, { arm, poses: bonePoseMatrices(arm) }); }
    return rigs.get(rig.id);
  };
  /** What an object's own space is, as a matrix from it to the world. */
  const ownSpace = (obj) => {
    const parent = obj.parent ? getObject(doc, obj.parent) : null;
    if (parent) return parentMatrix(doc, obj, parent, new Set(seen)).multiply(obj.parentInverse ? new Matrix4().fromArray(obj.parentInverse) : new Matrix4());
    return turnOnly(localMatrix(obj));
  };
  /** The matrix that takes a bone's space to the world. */
  const boneSpace = (rig, { arm, poses }, i, space) => {
    const at = worldOf(rig);
    const b = arm.bones[i];
    if (space === 'POSE') return at;
    if (space === 'LOCAL_WITH_PARENT') return at.multiply(restBoneMatrix(b));
    return { at, frame: boneFrame(arm, i, poses) };
  };
  const frames = (space, c, obj, rigBones, index) => {
    if (space === 'WORLD') return new Matrix4();
    if (space === 'CUSTOM') return subject(c.spaceObject, c.spaceBone, 0)?.world ?? new Matrix4();
    if (rigBones) return boneSpace(obj, rigBones, index, space);
    return space === 'POSE' ? worldOf(obj) : ownSpace(obj);
  };
  // A bone's own space is no single matrix: what it takes over may differ for its turn, its size and its place.
  const enter = (f, m) => (f.frame ? intoFrame(f.frame, f.at.clone().invert().multiply(m)) : f.clone().invert().multiply(m));
  const leave = (f, m) => (f.frame ? f.at.clone().multiply(outOfFrame(f.frame, m)) : f.clone().multiply(m));
  const mine = (space, c) => frames(space, c, owner, bone && { arm: bone.arm, poses: bonePoseMatrices(bone.arm) }, bone?.index);

  /** What a constraint points at: an object, one of its bones (a share along it), or a vertex group. */
  function subject(id, part, along = 0) {
    const obj = id ? getObject(doc, id) : null;
    if (!obj || (seen.has(id) && !(bone && id === owner.id))) return null;
    if (part && obj.type === 'ARMATURE') {
      const rig = bonesOf(obj);
      const index = rig.arm.bones.findIndex((b) => b.name === part);
      if (index < 0 || (bone && obj.id === owner.id && index === bone.index)) return null;
      const m = worldOf(obj).multiply(rig.poses[index]);
      if (along) { const b = rig.arm.bones[index]; m.setPosition(new Vector3(0, along * Math.hypot(...b.tail.map((x, k) => x - b.head[k])), 0).applyMatrix4(m)); }
      return { obj, rig, index, world: m };
    }
    if (part && obj.type === 'MESH') {
      const mesh = evaluatedMesh(doc, obj, { frame: doc.frame, seen: new Set([...seen, id]) });
      const m = mesh && groupMatrix(mesh, angleNormals(mesh), part, worldOf(obj));
      if (m) return { obj, world: m };
    }
    return { obj, world: worldOf(obj) };
  }

  const env = {
    rig: bone ? worldOf(owner) : null,
    order: orderNamed(bone ? bone.arm.bones[bone.index].rotationMode : owner.rotationMode),
    into: (m, space, c) => (space === 'WORLD' ? m.clone() : enter(mine(space, c), m)),
    outOf: (m, space, c) => (space === 'WORLD' ? m : leave(mine(space, c), m)),
    /** What a movie clip's solve or track makes of the owner's matrix. */
    film: (c, M) => filmMatrix(doc, c, M, { worldOf, seen: bone ? new Set([...seen, owner.id]) : seen }),
    targetWorld: (c) => subject(c.target, c.subtarget, c.headTail ?? 0)?.world ?? null,
    target(c) {
      const it = subject(c.target, c.subtarget, c.headTail ?? 0);
      if (!it) return null;
      const space = c.targetSpace ?? 'WORLD';
      if (space === 'WORLD') return it.world;
      if (space !== 'LOCAL_OWNER_ORIENT') return enter(frames(space, c, it.obj, it.rig, it.index), it.world);
      // Its own change from rest, told in the owner's rest axes.
      const local = enter(frames('LOCAL', c, it.obj, it.rig, it.index), it.world);
      const axes = turnOnly(restOf(bone && bone.arm.bones[bone.index])).invert().multiply(turnOnly(restOf(it.rig?.arm.bones[it.index])));
      return axes.clone().multiply(local).multiply(axes.invert());
    },
    /** What a bone does to what hangs on it, in the world; and itself, in its armature. */
    change(t) {
      const obj = t.target ? getObject(doc, t.target) : null;
      if (obj?.type !== 'ARMATURE' || (seen.has(obj.id) && !(bone && obj.id === owner.id))) return null;
      const { arm, poses } = bonesOf(obj);
      const index = arm.bones.findIndex((b) => b.name === t.subtarget);
      if (index < 0) return null;
      const at = worldOf(obj);
      const toRig = at.clone().invert();
      const rest = restBoneMatrix(arm.bones[index]);
      return { matrix: at.clone().multiply(poses[index]).multiply(rest.clone().invert()).multiply(toRig), rest: at.multiply(rest), toRig, head: arm.bones[index].head, tail: arm.bones[index].tail, envelope: arm.bones[index].envelope };
    },
    envelopePoint: (c) => (bone && !c.currentLocation ? new Vector3(...bone.arm.bones[bone.index].head).applyMatrix4(worldOf(owner)) : null),
    targetOrder: (c) => { const it = subject(c.target, c.subtarget); const mode = it?.rig ? it.rig.arm.bones[it.index].rotationMode : it?.obj.rotationMode; return orderNamed(mode); },
    length: bone ? Math.hypot(...bone.arm.bones[bone.index].tail.map((x, k) => x - bone.arm.bones[bone.index].head[k])) : undefined,
    path(id) {
      const obj = id ? getObject(doc, id) : null;
      if (!obj || obj.type !== 'CURVE' || seen.has(id)) return null;
      const path = constraintPath(obj.data);
      return path && { path, world: worldOf(obj) };
    },
    pathAt(id, share, facing) {
      const on = env.path(id);
      if (!on) return null;
      const s = on.path.cyclic ? share - Math.floor(share) : share;
      const { point, way, up, radius } = on.path.at(share === 1 ? 1 : s);
      const m = new Matrix4();
      if (facing) m.copy(alongPath(way, up, ...facing));
      return { matrix: on.world.multiply(m.setPosition(...point)), radius };
    },
    nearestOnPath(id, p) {
      const on = env.path(id);
      if (!on) return null;
      const pts = on.path.points.map((q) => new Vector3(...q).applyMatrix4(on.world));
      let [best, far] = [pts[0], Infinity];
      for (let i = 0; i + (on.path.cyclic ? 0 : 1) < pts.length; i++) {
        const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
        const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(b.clone().sub(a)) / Math.max(1e-12, b.distanceToSquared(a))));
        const q = a.clone().lerp(b, t);
        const d = q.distanceToSquared(p);
        if (d < far) { far = d; best = q; }
      }
      return best;
    },
    pathBounds(id) {
      if (!env.path(id)) return null;
      // About the control points, each with its radius, in the curve's own space whatever its transform: what the reference measures by.
      const held = getObject(doc, id).data.splines.flatMap((s) => s.points.flatMap((p, i) => { const r = s.radius?.[i] ?? 1; return [p.map((x) => x - r), p.map((x) => x + r), ...(s.handles?.[i] ?? [])]; }));
      return [Math.min, Math.max].map((pick) => [0, 1, 2].map((k) => held.reduce((v, q) => pick(v, q[k] ?? v), pick === Math.min ? Infinity : -Infinity)));
    },
    shrink(c, M) {
      const obj = c.target ? getObject(doc, c.target) : null;
      if (!obj || obj.type !== 'MESH' || seen.has(obj.id)) return null;
      const mesh = evaluatedMesh(doc, obj, { frame: doc.frame, seen: new Set([...seen, obj.id]) });
      if (!mesh?.verts.length) return null;
      const at = worldOf(obj);
      const back = at.clone().invert();
      const here = new Vector3().setFromMatrixPosition(M).applyMatrix4(back).toArray();
      const on = queriesOf(mesh);
      const mode = c.mode ?? 'NEAREST_SURFACE';
      let hit = null;
      if (mode === 'PROJECT') {
        const axis = c.axis ?? '-Z';
        const way = new Vector3(...['X', 'Y', 'Z'].map((a) => (axis.endsWith(a) ? (axis.startsWith('-') ? -1 : 1) : 0)));
        // Brought into the owner's own space, and turned with the owner.
        const basis = (m) => new Matrix3().setFromMatrix4(m);
        const space = c.axisSpace ?? 'WORLD';
        const own = bone || owner.parent ? mine('LOCAL', c) : localMatrix(owner);
        if (space !== 'LOCAL') way.applyMatrix3(basis(own.invert().multiply(mine(space, c)))).normalize();
        const direction = way.applyMatrix3(basis(back.clone().multiply(M)));
        direction.normalize();
        const far = c.limit > 0 ? c.limit : Infinity;
        const cull = c.cull ?? 'OFF';
        hit = on.along(here, direction.toArray(), { far, cull });
        if (c.opposite) {
          const other = on.along(here, direction.negate().toArray(), { far: hit ? hit.distance : far, cull: c.invertCull && cull !== 'OFF' ? (cull === 'FRONT' ? 'BACK' : 'FRONT') : cull });
          hit = other ?? hit;
        }
      } else hit = mode === 'NEAREST_VERTEX' ? on.vertex(here) : mode === 'TARGET_PROJECT' ? on.through(here) : on.nearest(here);
      if (!hit) return null;
      let scale = 1;
      if (mode === 'PROJECT') {
        // The distance is one in the owner's own space, whichever way it goes: it grows with the owner's scale.
        const off = c.wrap === 'ABOVE_SURFACE' ? hit.above() : here.map((x, k) => x - hit.point[k]);
        const way = new Vector3(...off).normalize().applyMatrix3(new Matrix3().setFromMatrix4(M.clone().invert().multiply(at)));
        scale = way.length() > 1e-9 ? 1 / way.length() : 1;
      }
      const point = new Vector3(...standOff(here, hit, (c.distance ?? 0) * scale, c.wrap ?? 'ON_SURFACE')).applyMatrix4(at).toArray();
      const normal = c.trackNormal && hit.normal ? new Vector3(...hit.above()).transformDirection(at).toArray() : null;
      return { point, normal };
    },
  };
  return env;
}

/** Axes of a thing that runs along a path: one along it, one as near to the path's own up as it can be. */
function alongPath(way, up, axis, upAxis) {
  const [a, b] = ['XYZ'.indexOf(axis.at(-1)), 'XYZ'.indexOf(upAxis)];
  if (a === b) return new Matrix4();
  const front = new Vector3(...way).multiplyScalar(axis.startsWith('-') ? -1 : 1);
  const side = new Vector3(...up);
  const third = (a + 1) % 3 === b ? front.clone().cross(side) : side.clone().cross(front);
  const columns = [];
  columns[a] = front; columns[b] = side; columns[3 - a - b] = third;
  return new Matrix4().makeBasis(...columns);
}

/** An object's matrix after one of its constraints. */
export const constrainObject = (doc, obj, c, m, seen) => solveConstraint(c, m, constraintEnv(doc, obj, { seen }));

/** Ties a Child Of to its target as they stand: the owner stays where it is now and follows from there. `bone`: { arm, index }. */
export function tieChildOf(doc, owner, c, bone = null) {
  const env = constraintEnv(doc, owner, { bone, world: bone ? worldMatrix(doc, owner) : null });
  const T = env.targetWorld(c);
  if (T) c.inverse = childParent(c, T, env.targetOrder(c)).clone().invert().multiply(env.rig ?? new Matrix4()).elements.slice();
  return Boolean(T);
}
