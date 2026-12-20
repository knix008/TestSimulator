// Bendy bones: a bone cut into segments along a curve between its neighbours' directions. boneSegments gives the matrix of each cut in the bone's own
// space, and segmentAt which two of them a point answers to. Settings are in bone.bbone (rest) and bone.pose.bbone… (posed), angles in degrees.
import { Matrix4, Vector3 } from 'three';
import { columnSizes, rolledFrame } from './bonepose.js';

const DEG = Math.PI / 180;
export const HANDLE_TYPES = ['AUTO', 'ABSOLUTE', 'RELATIVE', 'TANGENT'];
export const BBONE_DEFAULTS = {
  segments: 1, mapping: 'STRAIGHT', x: 0.1, z: 0.1, handleIn: 'AUTO', handleOut: 'AUTO', boneIn: '', boneOut: '', scaleHandleIn: [false, false, false], easeHandleIn: false, scaleHandleOut: [false, false, false], easeHandleOut: false,
  rollIn: 0, rollOut: 0, endRollIn: false, curveInX: 0, curveInZ: 0, curveOutX: 0, curveOutZ: 0, easeIn: 1, easeOut: 1, scaleIn: [1, 1, 1], scaleOut: [1, 1, 1], scaleEasing: false,
};
/** What a pose adds to the rest settings: angles, offsets and eases are added, sizes multiply. */
export const BBONE_POSE = { bboneRollIn: 0, bboneRollOut: 0, bboneCurveInX: 0, bboneCurveInZ: 0, bboneCurveOutX: 0, bboneCurveOutZ: 0, bboneEaseIn: 0, bboneEaseOut: 0, bboneScaleIn: [1, 1, 1], bboneScaleOut: [1, 1, 1] };
export const isBendy = (bone) => (bone.bbone?.segments ?? 1) > 1;
/** Gives a bone all its bendy settings, so that a panel can show them and keys can hold them. */
export function readyBendy(bone) {
  bone.bbone = { ...structuredClone(BBONE_DEFAULTS), ...bone.bbone };
  for (const [k, v] of Object.entries(BBONE_POSE)) bone.pose[k] ??= structuredClone(v);
  return bone;
}

const lengthOf = (b) => Math.hypot(b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]);
const at = (m) => new Vector3().setFromMatrixPosition(m);
const tip = (m, b) => new Vector3(0, lengthOf(b), 0).applyMatrix4(m);

/** The bone each handle looks at: the connected neighbours, or the ones named. */
function neighbours(arm, i) {
  const bone = arm.bones[i];
  const s = bone.bbone;
  const named = (name) => { const k = arm.bones.findIndex((b) => b.name === name); return k >= 0 && k !== i ? k : null; };
  let out = null;
  if ((s.handleOut ?? 'AUTO') === 'AUTO') arm.bones.forEach((b, k) => { if (b.parent === i && b.connected) out = k; });
  else out = named(s.boneOut);
  return [(s.handleIn ?? 'AUTO') === 'AUTO' ? (bone.connected ? bone.parent : null) : named(s.boneIn), out];
}

/** Y and W of the quaternion nearest to a matrix whose axes may lean: which of the four ways to read it is taken matters then. */
function twistPart(m) {
  const s = columnSizes(m).map((v) => v || 1);
  const e = m.elements;
  const c = (k, r) => e[k * 4 + r] / s[k];
  let [y, w] = [0, 0];
  if (c(2, 2) < 0) {
    if (c(0, 0) > c(1, 1)) { y = c(0, 1) + c(1, 0); w = c(1, 2) - c(2, 1); } else { y = 1 - c(0, 0) + c(1, 1) - c(2, 2); w = c(2, 0) - c(0, 2); }
  } else if (c(0, 0) < -c(1, 1)) { y = c(1, 2) + c(2, 1); w = c(0, 1) - c(1, 0); } else { y = c(2, 0) - c(0, 2); w = 1 + c(0, 0) + c(1, 1) + c(2, 2); }
  return w < 0 ? [-y, -w] : [y, w];
}

/** How a frame is rolled about a direction it is seen along. */
function rollAbout(m, way) {
  const { x, z } = rolledFrame(way, 0);
  const own = m.clone().setPosition(0, 0, 0);
  const [qy, qw] = twistPart(new Matrix4().makeBasis(x, way, z).transpose().multiply(own));
  return 2 * Math.atan2(qy, qw);
}

/** The length of a handle for a chord of one, so that two like it make an arc of a circle between two directions. */
function arcHandle(a, b) {
  const turn = Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) / 2;
  return turn < 1e-4 ? 1 / 3 : (2 / 3) * Math.tan(turn / 2) / Math.sin(turn);
}

const STEPS = 32;
const bezier = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };
const slope = (a, b, c, d, t) => { const u = 1 - t; return 3 * (u * u * (b - a) + 2 * u * t * (c - b) + t * t * (d - c)); };

/**
 * The matrices of a bone's cuts in its own space, the first at its head and the last at its tail. `poses` are the bones as posed (null: as they rest),
 * `rests` as they rest.
 */
export function boneSegments(arm, i, poses, rests) {
  const bone = arm.bones[i];
  const s = { ...BBONE_DEFAULTS, ...bone.bbone };
  const n = Math.max(1, Math.min(32, Math.round(s.segments)));
  const posed = Boolean(poses);
  const where = poses ?? rests;
  const add = (b, name) => ({ ...BBONE_DEFAULTS, ...b.bbone })[name] + (posed ? b.pose[`bbone${name[0].toUpperCase()}${name.slice(1)}`] ?? 0 : 0);
  const size = (name) => s[name].map((x, k) => x * (posed ? bone.pose[`bbone${name[0].toUpperCase()}${name.slice(1)}`]?.[k] ?? 1 : 1));
  let length = lengthOf(bone);
  // A bone scaled unevenly bends in a space without its scale, or the curve would be pressed flat.
  const own3 = columnSizes(where[i]);
  const uneven = posed && (Math.abs(own3[0] - own3[1]) > 1e-6 || Math.abs(own3[1] - own3[2]) > 1e-6) ? own3 : null;
  const frame = where[i].clone();
  if (uneven) { length *= uneven[1]; frame.scale(new Vector3(...uneven.map((x) => 1 / x))); }
  const inverse = frame.clone().invert();
  const [before, after] = neighbours(arm, i);
  const bends = (k, type) => k != null && (type === 'AUTO' || type === 'ABSOLUTE') && isBendy(arm.bones[k]);

  let h1 = new Vector3(0, 1, 0);
  let h2 = new Vector3(0, 1, 0);
  let [roll1, roll2] = [0, 0];
  const head = at(where[i]);
  const tail = tip(where[i], bone);
  if (before != null) {
    const b = arm.bones[before];
    const type = s.handleIn ?? 'AUTO';
    if (type === 'RELATIVE') h1 = head.clone().sub(at(where[before]).sub(new Vector3(...b.head)));
    else if (type === 'TANGENT') h1 = at(where[before]).add(head).sub(tip(where[before], b));
    else h1 = at(where[before]);
    h1.applyMatrix4(inverse);
    if (bends(before, type)) h1.y -= length;
    h1 = h1.lengthSq() > 1e-14 ? h1.normalize().negate() : new Vector3(0, 1, 0);
    if (!bends(before, type)) roll1 = rollAbout(inverse.clone().multiply(where[before]), h1);
  }
  if (after != null) {
    const b = arm.bones[after];
    const type = s.handleOut ?? 'AUTO';
    if (type === 'RELATIVE') h2 = tail.clone().add(at(where[after]).sub(new Vector3(...b.head)));
    else if (type === 'TANGENT') h2 = tip(where[after], b).add(tail).sub(at(where[after]));
    else h2 = tip(where[after], b);
    h2.applyMatrix4(inverse);
    if (!bends(after, type)) h2.y -= length;
    h2 = h2.lengthSq() > 1e-14 ? h2.normalize() : new Vector3(0, 1, 0);
    roll2 = rollAbout(inverse.clone().multiply(where[after]), h2);
  }

  const [sizeIn, sizeOut] = [size('scaleIn'), size('scaleOut')];
  // How much longer the finished handles become by the sizes that were asked to count.
  let [moreIn, moreOut] = s.scaleEasing ? [sizeIn[1], sizeOut[1]] : [1, 1];
  const borrow = (k, axes, ease, into, e) => {
    if (k == null || !posed || !(axes?.some(Boolean) || ease)) return e;
    const its = arm.bones[k].pose.scale;
    axes?.forEach((on, a) => { if (on) into[a] *= its[a]; });
    return ease ? e * its[1] : e;
  };
  if (!bends(before, s.handleIn ?? 'AUTO')) moreIn = borrow(before, s.scaleHandleIn, s.easeHandleIn, sizeIn, moreIn);
  moreOut = borrow(after, s.scaleHandleOut, s.easeHandleOut, sizeOut, moreOut);

  const arc = length * arcHandle(h1, h2);
  h1.multiplyScalar(add(bone, 'easeIn') * arc);
  h2.multiplyScalar(-add(bone, 'easeOut') * arc);
  roll1 += add(bone, 'rollIn') * DEG;
  if (s.endRollIn && before != null) roll1 += add(arm.bones[before], 'rollOut') * DEG;
  roll2 += add(bone, 'rollOut') * DEG;
  const [sx, sz] = [uneven?.[0] ?? 1, uneven?.[2] ?? 1];
  h1.x += add(bone, 'curveInX') * sx; h1.z += add(bone, 'curveInZ') * sz;
  h2.x += add(bone, 'curveOutX') * sx; h2.z += add(bone, 'curveOutZ') * sz;
  h1.multiplyScalar(moreIn);
  h2.multiplyScalar(moreOut);

  // The curve, in steps of the same parameter, then cut at even lengths.
  const points = [[0, h1.x, h2.x, 0], [0, h1.y, length + h2.y, length], [0, h1.z, h2.z, 0]];
  const line = Array.from({ length: STEPS + 1 }, (_, k) => points.map((p) => bezier(...p, k / STEPS)));
  const along = [0];
  for (let k = 0; k < STEPS; k++) along.push(along[k] + Math.hypot(line[k + 1][0] - line[k][0], line[k + 1][1] - line[k][1], line[k + 1][2] - line[k][2]));
  // Each piece is longer than the one before by the same factor, so that the last is to the first as the sizes along the bone are.
  const grow = n > 1 && sizeIn[1] > 0 && sizeOut[1] > 0 ? (sizeOut[1] / sizeIn[1]) ** (1 / (n - 1)) : 1;
  const cuts = [0];
  for (let c = 0; c < n; c++) cuts.push(cuts[c] + grow ** c);
  const out = [];
  let k = 0;
  for (let c = 0; c <= n; c++) {
    const f = c / n;
    const wanted = (cuts[c] / cuts[n]) * along[STEPS];
    while (k < STEPS - 1 && along[k + 1] < wanted) k++;
    const share = c === n ? 1 : Math.max(0, Math.min(1, (wanted - along[k]) / (along[k + 1] - along[k] || 1)));
    const t = (k + share) / STEPS;
    const p = points.map((q) => bezier(...q, t));
    const way = new Vector3(...points.slice(0, 3).map((q) => slope(...q, t)));
    // At an end with hardly any handle, the way the curve is about to turn counts too.
    if (c === 0 || c === n) {
      const [a, b, d] = c ? [3, 2, 1] : [0, 1, 2];
      const [first, second] = [new Vector3(), new Vector3()].map((v, o) => v.fromArray(points.map((q) => (o ? q[d] - 2 * q[b] + q[a] : q[b] - q[a]))));
      const lack = 0.1 - first.length() / (second.length() || 1);
      if (lack > 0) way.copy(first).addScaledVector(second, lack).multiplyScalar(c ? -1 : 1);
    }
    if (way.lengthSq() < 1e-14) way.set(0, 1, 0); else way.normalize();
    const { x, z } = rolledFrame(way, roll1 + (roll2 - roll1) * f);
    const m = new Matrix4().makeBasis(x, way, z).setPosition(p[0], p[1], p[2]);
    if (uneven) m.premultiply(new Matrix4().makeScale(...uneven.map((v) => 1 / v))).multiply(new Matrix4().makeScale(...uneven));
    m.scale(new Vector3(sizeIn[0] + (sizeOut[0] - sizeIn[0]) * f, 1, sizeIn[2] + (sizeOut[2] - sizeIn[2]) * f));
    out.push(m);
  }
  return out;
}

/** How hard a cut draws the points near it, by their distance in parts of its reach: fitted to measured points, which it meets within 2e-5. */
function pull(far) {
  const v = 1 - far;
  return v <= 0 ? 0 : (v * v * v) / (v * v * v + (1 - v) * (v * v + 0.12587 * v + 0.0002564));
}
/**
 * Where a curve bends sharply its cuts cross, and a point may be close to a cut while it was placed segments away from it. Such a point is drawn to the cut:
 * the more so the nearer it is, in itself and against the way that many segments take. `spot` and `cut` count segments along the bone.
 */
function drawn(spot, cut, away, step, reach) {
  const way = Math.abs(spot - cut) * step;
  if (way <= away) return spot;
  const q = 1 - away / way;
  return cut + (spot - cut) * (1 - ((3 * q * q) / (1 + 2 * q)) * pull(away / reach));
}
const WIDEST = 2 / 9; // of the bone's length: how far the cut that is tried first reaches.
/** The mean straight length of the segments at rest, for segmentAt. */
export const segmentStep = (rest) => rest.reduce((sum, m, k) => (k ? sum + at(m).distanceTo(at(rest[k - 1])) : 0), 0) / (rest.length - 1);

/** Which cut a point of the resting bone lies past and how far on to the next one: [index, share]. `rest` are the cuts at rest, in bone space like the point. */
export function segmentAt(p, mapping, rest, length, step = segmentStep(rest)) {
  const n = rest.length - 1;
  if (mapping !== 'CURVED') {
    const t = Math.max(0, Math.min(1, length > 0 ? p.y / length : 0)) * n;
    const k = Math.min(n - 1, Math.floor(t));
    return [k, t - k];
  }
  const past = (k) => { const e = rest[k].elements; return (p.x - e[12]) * e[4] + (p.y - e[13]) * e[5] + (p.z - e[14]) * e[6]; };
  let [lo, hi] = [0, n];
  // By halves; of two middle cuts the one nearer to the bone's end, or away from both ends the one next to the cut tried before.
  const tried = [];
  while (hi - lo > 1) {
    const upper = tried.length && (hi === n || (lo > 0 && tried.at(-2) === hi)) ? 1 : 0;
    const mid = (lo + hi + upper) >> 1;
    const far = past(mid);
    tried.push(mid, Math.abs(far));
    if (far >= 0) lo = mid;
    else hi = mid;
  }
  const [a, b] = [Math.max(0, past(lo)), Math.max(0, -past(hi))];
  let spot = lo + (a + b > 0 ? a / (a + b) : b === 0 && hi < n ? 1 : 0);
  if (!(length > 0 && step > 0)) return [lo, spot - lo];
  // Cuts draw the point in the order back from the last one tried; the ends of the bone, never tried, come first. The later a cut was tried, the less far
  // it reaches: down from the widest to one segment.
  const narrow = Math.min(1, (1.001 * step) / (WIDEST * length)) ** (1 / Math.floor(Math.log2(n + 1)));
  let reach = WIDEST * length * narrow ** (tried.length / 2);
  if (lo === 0) spot = drawn(spot, 0, a, step, reach);
  if (hi === n) spot = drawn(spot, n, b, step, reach);
  for (let k = tried.length - 2; k >= 0; k -= 2) {
    reach /= narrow;
    spot = drawn(spot, tried[k], tried[k + 1], step, reach);
  }
  const cut = Math.max(0, Math.min(n - 1, Math.floor(spot)));
  return [cut, spot - cut];
}
