// A mesh or a drawing following an armature: weights from vertex groups and envelopes, bones cut into segments, and a blend that keeps the volume.
// Settings are those of the Armature modifier; left out they do what the modifier did before it had any. Checked against Blender 4.5 (test/unit/rigging.test.js).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { boneSegments, isBendy, segmentAt, segmentStep } from './bbone.js';
import { columnSizes } from './bonepose.js';

/** How near a point is to a bone's envelope: 1 within its radius, falling to 0 over its distance. Points are typed arrays at offset `o`. */
export function envelopeAt(x, y, z, bone) {
  const e = { head: 0.1, tail: 0.05, distance: 0.25, ...bone.envelope };
  const [a, b] = [bone.head, bone.tail];
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const p = [x - a[0], y - a[1], z - a[2]];
  const long = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const t = long > 0 ? (p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) / long : 0;
  const k = Math.max(0, Math.min(1, t));
  const away = Math.hypot(p[0] - d[0] * k, p[1] - d[1] * k, p[2] - d[2] * k) - (e.head + (e.tail - e.head) * k);
  if (away <= 0) return 1;
  return away >= e.distance ? 0 : 1 - (away / e.distance) ** 2;
}

/** The turn in a change, for blending by rotation: the bone's axes after it made square, Y staying, then X. */
function turnPart(m, rest) {
  const [x, y, z] = [new Vector3(), new Vector3(), new Vector3()];
  m.clone().multiply(rest).extractBasis(x, y, z);
  const hand = x.dot(z.clone().cross(y)) > 0 ? -1 : 1;
  y.normalize();
  x.addScaledVector(y, -y.dot(x)).normalize();
  const now = new Matrix4().makeBasis(x, y, z.crossVectors(x, y).multiplyScalar(hand));
  return new Quaternion().setFromRotationMatrix(now.multiply(rest.clone().scale(new Vector3(...columnSizes(rest).map((s) => 1 / s))).setPosition(0, 0, 0).transpose())).normalize();
}

/** What each bone does to the points that follow it. `poses` and `rests` are in armature space. */
export function skinOf(arm, poses, rests, volume = false) {
  return arm.bones.map((bone, i) => {
    const parts = isBendy(bone) ? (() => {
      const [now, before] = [boneSegments(arm, i, poses, rests), boneSegments(arm, i, null, rests)];
      const back = rests[i].clone().invert();
      return { rest: before, step: segmentStep(before), mats: now.map((m, k) => poses[i].clone().multiply(m).multiply(before[k].clone().invert()).multiply(back)), back };
    })() : { mats: [poses[i].clone().multiply(rests[i].clone().invert())] };
    return { bone, ...parts, length: Math.hypot(bone.tail[0] - bone.head[0], bone.tail[1] - bone.head[1], bone.tail[2] - bone.head[2]), turns: volume ? parts.mats.map((m, k) => turnPart(m, parts.rest ? rests[i].clone().multiply(parts.rest[k]) : rests[i])) : null };
  });
}

const SKIN = { useVertexGroups: true, useBoneEnvelopes: false, useDeformPreserveVolume: false };
/**
 * Points moved by a skin. `points` are [x, y, z] in the mesh's space, `groups` its vertex groups: those named after a bone are its weights, in whatever order
 * they stand, and where none is, the order counts.
 */
export function skinPoints(points, groups, skin, toArm, options = {}) {
  const { useVertexGroups, useBoneEnvelopes, useDeformPreserveVolume } = { ...SKIN, ...options };
  const fromArm = toArm.clone().invert();
  const named = groups.some((g) => skin.some((s) => s.bone.name === g.name));
  const byName = new Map(skin.map((s) => [s.bone.name, s]));
  const follows = groups.map((g, i) => (named ? byName.get(g.name) : skin[i])).map((s) => (s && s.bone.deform !== false ? s : null));
  const some = useVertexGroups && follows.some(Boolean);
  const [p, at, local] = [new Vector3(), new Vector3(), new Vector3()];
  const sum = new Float64Array(3);
  const turn = new Float64Array(8);
  let total = 0;
  const one = (m, q, w) => {
    at.copy(p).applyMatrix4(m);
    if (!q) { sum[0] += at.x * w; sum[1] += at.y * w; sum[2] += at.z * w; return; }
    // The turn, then the move that still takes this point where the bone does.
    const [x, y, z] = [at.x, at.y, at.z];
    at.copy(p).applyQuaternion(q);
    const [tx, ty, tz] = [x - at.x, y - at.y, z - at.z];
    const s = turn[0] * q.w + turn[1] * q.x + turn[2] * q.y + turn[3] * q.z < 0 ? -w : w;
    turn[0] += s * q.w; turn[1] += s * q.x; turn[2] += s * q.y; turn[3] += s * q.z;
    turn[4] -= s * 0.5 * (tx * q.x + ty * q.y + tz * q.z);
    turn[5] += s * 0.5 * (tx * q.w + ty * q.z - tz * q.y);
    turn[6] += s * 0.5 * (-tx * q.z + ty * q.w + tz * q.x);
    turn[7] += s * 0.5 * (tx * q.y - ty * q.x + tz * q.w);
  };
  const add = (s, w) => {
    if (!w) return;
    total += w;
    if (s.mats.length === 1) { one(s.mats[0], s.turns?.[0], w); return; }
    const [k, share] = segmentAt(local.copy(p).applyMatrix4(s.back), s.bone.bbone.mapping, s.rest, s.length, s.step);
    one(s.mats[k], s.turns?.[k], w * (1 - share));
    one(s.mats[k + 1], s.turns?.[k + 1], w * share);
  };
  return points.map((v, i) => {
    p.set(v[0], v[1], v[2]).applyMatrix4(toArm);
    total = 0; sum.fill(0); turn.fill(0);
    let led = false;
    if (some) for (let g = 0; g < follows.length; g++) {
      const s = follows[g];
      const w = s && groups[g].w[i];
      if (!w) continue;
      led = true;
      add(s, s.bone.envelope?.multiply ? w * envelopeAt(p.x, p.y, p.z, s.bone) : w);
    }
    if (useBoneEnvelopes && !led) for (const s of skin) if (s.bone.deform !== false) add(s, envelopeAt(p.x, p.y, p.z, s.bone) * (s.bone.envelope?.weight ?? 1));
    if (total <= 1e-4) return v;
    if (useDeformPreserveVolume) {
      const n = Math.hypot(turn[0], turn[1], turn[2], turn[3]) || 1;
      const [w, x, y, z, dw, dx, dy, dz] = Array.from(turn, (u) => u / n);
      p.applyQuaternion(new Quaternion(x, y, z, w));
      p.x += 2 * (-dw * x + dx * w - dy * z + dz * y);
      p.y += 2 * (-dw * y + dx * z + dy * w - dz * x);
      p.z += 2 * (-dw * z - dx * y + dy * x + dz * w);
    } else p.set(sum[0] / total, sum[1] / total, sum[2] / total);
    p.applyMatrix4(fromArm);
    return [p.x, p.y, p.z];
  });
}
