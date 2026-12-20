// Spline IK: a chain of bones laid along a curve, with what that does to their lengths and thickness. Checked against Blender 4.5 (test/unit/rigging.test.js).
import { Matrix4, Quaternion, Vector3 } from 'three';
import { columnSizes } from './bonepose.js';

const bulges = (c) => c.xzScaleMode === 'VOLUME_PRESERVE';
export const SPLINE_IK_PROPS = {
  target: { def: null, object: 'CURVE' }, chain: { def: 2, min: 1, step: 1, int: true }, useEvenDivisions: { def: false }, useChainOffset: { def: false }, useCurveRadius: { def: true },
  yScaleMode: { def: 'FIT_CURVE', options: ['NONE', 'FIT_CURVE', 'BONE_ORIGINAL'] }, xzScaleMode: { def: 'NONE', options: ['NONE', 'BONE_ORIGINAL', 'INVERSE_PRESERVE', 'VOLUME_PRESERVE'] }, useOriginalScale: { def: false, when: (c) => c.xzScaleMode === 'INVERSE_PRESERVE' || bulges(c) },
  bulge: { def: 1, min: 0, max: 100, step: 0.05, when: bulges }, useBulgeMin: { def: false, when: bulges }, bulgeMin: { def: 1, min: 0, max: 1, step: 0.05, when: (c) => bulges(c) && c.useBulgeMin }, useBulgeMax: { def: false, when: bulges }, bulgeMax: { def: 1, min: 1, max: 100, step: 0.05, when: (c) => bulges(c) && c.useBulgeMax },
  bulgeSmooth: { def: 0, min: 0, max: 1, step: 0.05, when: (c) => bulges(c) && (c.useBulgeMin || c.useBulgeMax) }, influence: { def: 1, min: 0, max: 1, step: 0.05 },
};

/**
 * Where a line gets `far` away from a point that lies `gone` along it, looked for from the piece on that lies `by` further. Its first piece counts as a whole line, and so does
 * its last one, beyond its end: { at: the place, run: how far along the line that is, piece, share: of that piece }. `along` is how far each corner is.
 */
function leaves(points, along, gone, by, p, far) {
  const last = points.length - 2;
  let i = 0;
  while (i < last && along[i + 1] < gone + by) i++;
  for (; i <= last; i++) {
    const a = new Vector3(...points[i]);
    const d = new Vector3(...points[i + 1]).sub(a);
    const off = a.clone().sub(p);
    const [A, B, C] = [d.lengthSq(), 2 * off.dot(d), off.lengthSq() - far * far];
    const under = B * B - 4 * A * C;
    if (A < 1e-20 || under < 0) continue;
    let t = (-B + Math.sqrt(under)) / (2 * A);
    if (t > 1 && i < last) continue;
    // Off the end the line crosses the distance on both sides, and the crossing nearer to the piece's start counts.
    const other = (-B - Math.sqrt(under)) / (2 * A);
    if (t > 1 && along[i] > gone && Math.abs(other) < t) t = other;
    return { at: a.addScaledVector(d, t), run: along[i] + (along[i + 1] - along[i]) * Math.abs(t), piece: i, share: Math.abs(t) };
  }
  return { at: new Vector3(...points.at(-1)), run: along.at(-1), piece: last, share: 1 };
}

/**
 * The matrices of a chain laid along a path, root first. `poseOf(k, before)` is how bone k of the chain stands once the one before it was turned so,
 * `lengths` the bones' rest lengths; `path.at(share)` gives { point, radius } and `to` takes the path into armature space.
 */
export function layAlong(c, path, to, poseOf, lengths) {
  const n = lengths.length;
  const part = c.influence ?? 1;
  const total = lengths.reduce((a, b) => a + b, 0) || 1;
  const at = (share) => { const s = path.at(share); return { p: new Vector3(...s.point).applyMatrix4(to), radius: s.radius ?? 1 }; };
  const line = path.points.map((p) => new Vector3(...p).applyMatrix4(to).toArray());
  const shares = [0];
  // NONE and BONE_ORIGINAL keep the bones' lengths, so a short chain does not reach the curve's end.
  const keeps = c.yScaleMode !== 'FIT_CURVE';
  let run = 0;
  for (let k = 0; k < n; k++) { run += c.useEvenDivisions ? 1 / n : lengths[k] / total; shares.push(run); }
  const along = [0];
  for (let i = 0; i + 1 < line.length; i++) along.push(along[i] + Math.hypot(...line[i].map((x, a) => x - line[i + 1][a])));
  const offset = c.useChainOffset ? new Vector3().setFromMatrixPosition(poseOf(0, null)).sub(at(0).p) : new Vector3();
  const reach = along.at(-1) || 1;
  // How far along the curve the bone being laid starts, where the bones keep their lengths.
  let gone = 0;
  let thick = at(0).radius;
  let head = at(0).p;
  const out = [];
  // A bone answers to how the one before it was turned and moved, not to how the curve stretched that.
  let turned = null;
  let joint = null;
  for (let k = 0; k < n; k++) {
    const pose = poseOf(k, turned);
    const sizes = columnSizes(pose);
    const wanted = lengths[k] * (c.yScaleMode === 'BONE_ORIGINAL' ? sizes[1] : 1);
    let tail;
    const start = thick;
    // The share of a bone's turn the curve gives it: one that reaches past the curve's end gets part of it, those after it nothing.
    let held = 1;
    if (keeps && gone >= reach - 1e-9) {
      // It hangs where the bone before it was drawn to end.
      if (joint) pose.setPosition(new Vector3().setFromMatrixPosition(pose).add(joint).sub(new Vector3(0, lengths[k - 1], 0).applyMatrix4(turned)));
      turned = pose;
      out.push(pose.clone());
      joint = new Vector3(0, lengths[k], 0).applyMatrix4(pose);
      continue;
    }
    if (keeps) {
      const hit = leaves(line, along, gone, ((shares[k + 1] - shares[k]) * total * wanted) / (lengths[k] || 1), head, wanted);
      if (hit.run > reach) held = (reach - gone) / (hit.run - gone);
      tail = hit.at; gone = hit.run;
      const [a, b] = [hit.piece, hit.piece + 1].map((i) => at(along[i] / reach).radius);
      thick = a + (b - a) * (held < 1 ? 1 : hit.share);
    } else ({ p: tail, radius: thick } = at(shares[k + 1]));
    const radius = (start + thick) / 2;
    const spot = head.clone().add(offset);
    const end = tail.clone().add(offset);
    const way = end.clone().sub(spot);
    held *= part;
    if (part < 1) spot.lerpVectors(new Vector3().setFromMatrixPosition(pose), spot, part);
    const long = way.length();
    const m = pose.clone().scale(new Vector3(1 / (sizes[0] || 1), 1 / (sizes[1] || 1), 1 / (sizes[2] || 1))).setPosition(0, 0, 0);
    if (long > 1e-12) m.premultiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().slerp(new Quaternion().setFromUnitVectors(new Vector3().setFromMatrixColumn(m, 1).normalize(), way.divideScalar(long)), held)));
    turned = m.clone().scale(new Vector3(...sizes)).setPosition(spot);
    const own = c.useOriginalScale ? sizes : [1, 1, 1];
    const fit = tail.distanceTo(head) / (lengths[k] || 1);
    const drawn = fit / (own[1] || 1);
    let y = c.yScaleMode === 'FIT_CURVE' ? fit : c.yScaleMode === 'BONE_ORIGINAL' ? sizes[1] : 1;
    let [x, z] = [1, 1];
    if (c.xzScaleMode === 'BONE_ORIGINAL') { x = sizes[0]; z = sizes[2]; } else if (c.xzScaleMode === 'INVERSE_PRESERVE') x = z = drawn ? 1 / Math.abs(drawn) : 1;
    else if (c.xzScaleMode === 'VOLUME_PRESERVE') {
      let b = (drawn ? 1 / Math.abs(drawn) : 1) ** c.bulge;
      const soft = c.bulgeSmooth ?? 0;
      if (b > 1 && c.useBulgeMax) { const top = Math.max(c.bulgeMax, 1); const hard = Math.min(b, top); const range = top - 1; b = hard * (1 - soft) + (1 + (range ? (range * Math.atan((b - 1) / range) * 2) / Math.PI : 0)) * soft; }
      if (b < 1 && c.useBulgeMin) { const low = Math.max(0, Math.min(1, c.bulgeMin)); const hard = Math.max(b, low); const range = 1 - low; b = hard * (1 - soft) + (1 - (range ? (range * Math.atan((1 - b) / range) * 2) / Math.PI : 0)) * soft; }
      x = z = Math.sqrt(b);
    }
    if (c.xzScaleMode === 'INVERSE_PRESERVE' || c.xzScaleMode === 'VOLUME_PRESERVE') { x *= own[0]; z *= own[2]; }
    if (c.useCurveRadius) { x *= radius; z *= radius; }
    if (held < 1) [x, y, z] = [x, y, z].map((v, a) => sizes[a] + (v - sizes[a]) * held);
    // Part of the way, the chain is still held together.
    out.push(m.scale(new Vector3(x, y, z)).setPosition(part < 1 && k ? joint : spot));
    joint = new Vector3(0, lengths[k], 0).applyMatrix4(m);
    head = tail;
  }
  return out;
}
