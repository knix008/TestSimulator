// A view of the scene as numbers: { target, dist, yaw, pitch, roll, persp } with angles in degrees, and everything that turns, moves, frames or
// aligns one; also fitting a scene camera around things. No drawing here.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { lensOf } from './lens.js';

const DEG = Math.PI / 180;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
/** Half of what a view sees up and down, as a slope: 45° in all. */
export const SLOPE = Math.tan(22.5 * DEG);

export const viewDir = ({ yaw, pitch }) => { const [a, b] = [yaw * DEG, pitch * DEG]; return new Vector3(Math.sin(a) * Math.cos(b), -Math.cos(a) * Math.cos(b), Math.sin(b)); };
/** How the eye stands for a view: looking at the target, upright, then rolled. */
export const viewQuat = (v) => {
  const up = new Vector3(0, 0, Math.cos(v.pitch * DEG) >= 0 ? 1 : -1);
  const q = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(viewDir(v), new Vector3(), up));
  return v.roll ? q.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), v.roll * DEG)) : q;
};
/** Yaw, pitch and roll of an eye turned any way at all. `yaw`: what to keep when it looks straight up or down. */
export function anglesOf(q, yaw = 0) {
  const z = new Vector3(0, 0, 1).applyQuaternion(q);
  const up = new Vector3(0, 1, 0).applyQuaternion(q);
  const out = { yaw, pitch: clamp(Math.asin(clamp(z.z, -1, 1)) / DEG, -89.99, 89.99), roll: 0 };
  if (Math.hypot(z.x, z.y) > 1e-5) out.yaw = Math.atan2(z.x, -z.y) / DEG;
  const flat = viewQuat(out);
  out.roll = Math.atan2(-up.dot(new Vector3(1, 0, 0).applyQuaternion(flat)), up.dot(new Vector3(0, 1, 0).applyQuaternion(flat))) / DEG;
  if (Math.abs(out.roll) < 1e-4) out.roll = 0;
  // Looking straight down there is one angle too many: it all goes to the yaw.
  if (Math.abs(out.pitch) > 89.98 && out.roll) { out.yaw = wrap(out.yaw + (out.pitch > 0 ? out.roll : -out.roll)); out.roll = 0; }
  return out;
}
const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const about = (axis, deg) => new Quaternion().setFromAxisAngle(new Vector3(...axis), deg * DEG);

export const AXIS_VIEWS = { FRONT: [0, 0], BACK: [180, 0], RIGHT: [90, 0], LEFT: [-90, 0], TOP: [0, 89.99], BOTTOM: [0, -89.99] };
const AXIS_QUATS = {
  FRONT: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], BACK: [0, Math.SQRT1_2, Math.SQRT1_2, 0], RIGHT: [0.5, 0.5, 0.5, 0.5], LEFT: [0.5, -0.5, -0.5, 0.5], TOP: [0, 0, 0, 1], BOTTOM: [1, 0, 0, 0],
};
const axisQuat = (type) => new Quaternion(...AXIS_QUATS[type]);

/** A step round the target: left and right about the world's up, up and down about the view's own right. */
export function orbitStep(v, type, angle = 15) {
  if (type === 'ORBITLEFT' || type === 'ORBITRIGHT') return { ...v, yaw: wrap(v.yaw + (type === 'ORBITLEFT' ? -angle : angle)) };
  const by = type === 'ORBITUP' ? angle : -angle;
  if (!v.roll) return { ...v, pitch: wrap(v.pitch + by) };
  return { ...v, ...anglesOf(viewQuat(v).multiply(about([1, 0, 0], -by)), v.yaw) };
}
export const rollStep = (v, angle) => ({ ...v, roll: wrap((v.roll ?? 0) + angle) });
const right = (v) => new Vector3(1, 0, 0).applyQuaternion(viewQuat(v));
const up = (v) => new Vector3(0, 1, 0).applyQuaternion(viewQuat(v));
/** Moves what is seen by pixels: to the right, and down. */
export function panBy(v, dx, dy, height) {
  const unit = (2 * v.dist * SLOPE) / height;
  return { ...v, target: new Vector3(...v.target).addScaledVector(right(v), -dx * unit).addScaledVector(up(v), dy * unit).toArray() };
}
/** Goes to what is ahead without changing the distance: 0.8 units a step, as the steps of the reference are. */
export const dollyBy = (v, delta, way = viewDir(v).negate()) => ({ ...v, target: new Vector3(...v.target).addScaledVector(way, Math.sign(delta) * 0.8).toArray() });

/** Looking along an axis: the world's, the active thing's (`own`: its axes as a quaternion), or one counted from where the view looks now. */
export function axisView(v, type, { own = null, relative = false } = {}) {
  if (relative) {
    const now = viewQuat(v);
    let best = null;
    for (const side of Object.keys(AXIS_QUATS)) for (let k = 0; k < 4; k++) { const q = axisQuat(side).multiply(about([0, 0, 1], k * 90)); if (!best || Math.abs(q.dot(now)) > Math.abs(best.dot(now)) + 1e-9) best = q; }
    return { ...v, ...anglesOf(best.multiply(axisQuat(type).invert()).multiply(axisQuat('FRONT')), v.yaw), persp: false };
  }
  if (own) return { ...v, ...anglesOf(own.clone().multiply(axisQuat(type)), v.yaw), persp: false };
  const [yaw, pitch] = AXIS_VIEWS[type];
  return { ...v, yaw, pitch, roll: 0, persp: false };
}
/** Around a box, with a little room. */
export function frameBox(v, box) {
  const radius = Math.max(0.5, Math.hypot(...box.max.map((m, k) => m - box.min[k])) / 2);
  return { ...v, target: box.min.map((m, k) => (m + box.max[k]) / 2), dist: Math.max(0.5, radius / SLOPE) * 1.15 };
}
/** What a rectangle of the view holds fills the view: `share` is how much of the view it takes, `at` its middle in the world. */
export const zoomInto = (v, at, share, out = false) => ({ ...v, target: [...at], dist: clamp(out ? v.dist / share : v.dist * share, 0.05, 1e5) });

/** The matrix of an eye that sees what the view does. */
export const eyeMatrix = (v) => new Matrix4().compose(new Vector3(...v.target).addScaledVector(viewDir(v), v.dist), viewQuat(v), new Vector3(1, 1, 1));

/**
 * Where a camera has to stand, looking the way it does, for points to just fill its picture: { position, scale } (`scale`: an orthographic
 * camera's new width), or null without points. `turn`: its quaternion.
 */
export function cameraAround(data, turn, points, width, height) {
  if (!points.length) return null;
  const back = turn.clone().invert();
  const own = points.map((p) => new Vector3(...p).applyQuaternion(back));
  const { half, shift } = lensOf(data, width, height);
  const tall = (half * height) / width;
  const at = new Vector3();
  let scale = null;
  if (data.kind === 'ORTHO') {
    const side = (k) => [Math.min(...own.map((p) => p.getComponent(k))), Math.max(...own.map((p) => p.getComponent(k)))];
    const [x, y, z] = [side(0), side(1), side(2)];
    const grow = Math.max((x[1] - x[0]) / (2 * half), (y[1] - y[0]) / (2 * tall));
    scale = (data.orthoScale ?? 6) * grow;
    at.set((x[0] + x[1]) / 2 - shift[0] * grow, (y[0] + y[1]) / 2 - shift[1] * grow, z[1] + 1 + (data.clipStart ?? 0.1));
  } else {
    // On both sides the outermost point lies on the picture's edge; the farther of the two places holds everything.
    const along = (k, h, s) => {
      const hi = Math.max(...own.map((p) => p.getComponent(k) + (s + h) * p.z));
      const lo = Math.min(...own.map((p) => p.getComponent(k) + (s - h) * p.z));
      const z = (hi - lo) / (2 * h);
      return [hi - (s + h) * z, z];
    };
    const [x, zx] = along(0, half, shift[0]);
    const [y, zy] = along(1, tall, shift[1]);
    const z = Math.max(zx, zy);
    at.set(x - shift[0] * (z - zx), y - shift[1] * (z - zy), z);
  }
  return { position: at.applyQuaternion(turn).toArray(), scale };
}
