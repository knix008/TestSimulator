// What a brush or a gesture needs to know of the view it works in, all in the object's own space: where points land on the
// screen, the ray under a pixel, how long a pixel is. Screen points count from the top left corner, downward.
import { Matrix4, Vector3 } from 'three';

/** `clip`: the matrix from the object's space to clip space (projection × view × object). `toward`: the direction to the viewer. */
export function localView(clip, width, height, toward = null) {
  const inverse = new Matrix4().copy(clip).invert();
  const m = clip.elements;
  const q = inverse.elements;
  const back = (x, y, z, w) => {
    const k = 1 / (q[3] * x + q[7] * y + q[11] * z + q[15] * w);
    return [(q[0] * x + q[4] * y + q[8] * z + q[12] * w) * k, (q[1] * x + q[5] * y + q[9] * z + q[13] * w) * k, (q[2] * x + q[6] * y + q[10] * z + q[14] * w) * k];
  };
  const flat = (sx, sy) => [(sx / width) * 2 - 1, 1 - (sy / height) * 2];
  const view = {
    width, height, clip, inverse,
    /** [x, y, depth]; depth is the fourth clip coordinate, above zero in front of the eye (1 without perspective). */
    project(p) {
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w;
      const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w;
      return [((x + 1) / 2) * width, ((1 - y) / 2) * height, w];
    },
    ray(sx, sy) {
      const [x, y] = flat(sx, sy);
      const [a, b] = [back(x, y, -1, 1), back(x, y, 1, 1)];
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(...d) || 1;
      return { origin: a, direction: [d[0] / l, d[1] / l, d[2] / l] };
    },
    /** The point under a pixel on the plane through `p` that faces the viewer. */
    onPlane(sx, sy, p) {
      const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
      const [x, y] = flat(sx, sy);
      return back(x * w, y * w, z, w);
    },
    /** How long one pixel is at a point. */
    pixel(p) {
      const [x, y] = view.project(p);
      const [a, b] = [view.onPlane(x, y, p), view.onPlane(x + 1, y, p)];
      return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    },
    toward,
  };
  if (!toward) { const { direction } = view.ray(width / 2, height / 2); view.toward = [-direction[0], -direction[1], -direction[2]]; }
  return view;
}

/** The same from a camera's matrices and an object's world matrix. `eyeBack`: the camera's own +Z axis in the world. */
export function viewOf(projection, worldToCamera, world, width, height) {
  const clip = new Matrix4().multiplyMatrices(projection, worldToCamera).multiply(world);
  const inverse = new Matrix4().copy(world).invert();
  const back = new Vector3(worldToCamera.elements[2], worldToCamera.elements[6], worldToCamera.elements[10]);
  const toward = back.transformDirection(inverse);
  return localView(clip, width, height, [toward.x, toward.y, toward.z]);
}
