// Lens distortion: where a straight-line (pinhole) camera would have put what a real lens put somewhere else, and back.
//
// A clip's camera is { sensor (mm), lens (mm), aspect (a pixel's width over its height), cx, cy (the optical centre in pixels, or
// null for the middle), model, k1, k2, k3, k4, p1, p2 }. Places are in pixels from the upper left corner, x right and y down, so
// the middle of the picture is (width / 2, height / 2). An undistorted picture is what the scene's camera sees: square to the
// same size, with the optical centre in its middle.

export const DISTORTION_MODELS = ['POLYNOMIAL', 'DIVISION', 'DIVISION_INVERSE', 'BROWN'];
/** The coefficients each model has. */
export const DISTORTION_TERMS = { POLYNOMIAL: ['k1', 'k2', 'k3'], DIVISION: ['k1', 'k2'], DIVISION_INVERSE: ['k1', 'k2'], BROWN: ['k1', 'k2', 'k3', 'k4', 'p1', 'p2'] };

export const defaultClipCamera = () => ({ sensor: 36, lens: 35, aspect: 1, cx: null, cy: null, model: 'POLYNOMIAL', k1: 0, k2: 0, k3: 0, k4: 0, p1: 0, p2: 0 });
/** A clip's camera with every field, whatever the file had. */
export const clipCamera = (clip) => ({ ...defaultClipCamera(), ...(clip?.camera ?? {}) });

/** Pixels per unit of slope, and the optical centre: what turns places into directions. */
export function intrinsicsOf(camera, width, height) {
  const f = ((camera.lens || 35) * width) / (camera.sensor || 36);
  return { f, fy: f * (camera.aspect || 1), cx: camera.cx ?? width / 2, cy: camera.cy ?? height / 2 };
}

/**
 * Where the optical centre is in the picture with the lens undone: in the middle, or, with `still` (clips of files that have it so), where it was
 * filmed; the camera that shows such a solve is shifted by as much.
 */
export const straightMiddle = (camera, width, height) => (camera.still ? [camera.cx ?? width / 2, camera.cy ?? height / 2] : [width / 2, height / 2]);
export const isDistorted = (camera) => (DISTORTION_TERMS[camera.model] ?? []).some((k) => camera[k]);

/** Where the lens puts a direction (x, y are slopes). Writes into `out`. */
export function distortNormalized(camera, x, y, out = [0, 0]) {
  const { k1 = 0, k2 = 0, k3 = 0 } = camera;
  const r2 = x * x + y * y;
  if (camera.model === 'DIVISION') {
    // The model gives the straight place from the bent one; its radius is found by Newton's method.
    const ru = Math.sqrt(r2);
    if (ru < 1e-12 || (!k1 && !k2)) { out[0] = x; out[1] = y; return out; }
    let rd = ru;
    for (let i = 0; i < 30; i++) {
      const q = rd * rd;
      const bend = 1 + k1 * q + k2 * q * q;
      const off = rd / bend - ru;
      const slope = (bend - rd * (2 * k1 * rd + 4 * k2 * q * rd)) / (bend * bend);
      if (Math.abs(slope) < 1e-9) break;
      const next = rd - off / slope;
      if (!(next > 0) || Math.abs(next - rd) < 1e-14) { if (next > 0) rd = next; break; }
      rd = next;
    }
    out[0] = (x * rd) / ru;
    out[1] = (y * rd) / ru;
    return out;
  }
  if (camera.model === 'DIVISION_INVERSE') {
    // The other way about: the bent place comes straight from the straight one.
    const bend = 1 + r2 * (k1 + r2 * k2);
    out[0] = x / bend;
    out[1] = y / bend;
    return out;
  }
  if (camera.model === 'BROWN') {
    const { k4 = 0, p1 = 0, p2 = 0 } = camera;
    const radial = 1 + r2 * (k1 + r2 * (k2 + r2 * (k3 + r2 * k4)));
    out[0] = x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x);
    out[1] = y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y;
    return out;
  }
  const radial = 1 + r2 * (k1 + r2 * (k2 + r2 * k3));
  out[0] = x * radial;
  out[1] = y * radial;
  return out;
}

/** The direction a bent place came from. */
export function undistortNormalized(camera, x, y, out = [0, 0]) {
  if (camera.model === 'DIVISION') {
    const r2 = x * x + y * y;
    const bend = 1 + r2 * ((camera.k1 ?? 0) + r2 * (camera.k2 ?? 0));
    out[0] = x / bend;
    out[1] = y / bend;
    return out;
  }
  let [u, v] = [x, y];
  const p = [0, 0];
  const a = [0, 0];
  const b = [0, 0];
  for (let i = 0; i < 30; i++) {
    distortNormalized(camera, u, v, p);
    const [ex, ey] = [p[0] - x, p[1] - y];
    if (Math.abs(ex) + Math.abs(ey) < 1e-14) break;
    const e = 1e-6;
    distortNormalized(camera, u + e, v, a);
    distortNormalized(camera, u, v + e, b);
    const [m00, m10, m01, m11] = [(a[0] - p[0]) / e, (a[1] - p[1]) / e, (b[0] - p[0]) / e, (b[1] - p[1]) / e];
    const det = m00 * m11 - m01 * m10;
    if (Math.abs(det) < 1e-9) break;
    let [du, dv] = [(m11 * ex - m01 * ey) / det, (m00 * ey - m10 * ex) / det];
    // Past the turning point of the polynomial there is no answer: small steps keep the nearest one.
    const size = Math.hypot(du, dv);
    if (size > 0.5) { du *= 0.5 / size; dv *= 0.5 / size; }
    u -= du;
    v -= dv;
  }
  out[0] = u;
  out[1] = v;
  return out;
}

/** The place in the undistorted picture of a place in the clip. */
export function undistortPoint(camera, width, height, [x, y]) {
  const { f, fy, cx, cy } = intrinsicsOf(camera, width, height);
  const p = undistortNormalized(camera, (x - cx) / f, (y - cy) / fy);
  const [mx, my] = straightMiddle(camera, width, height);
  return [p[0] * f + mx, p[1] * fy + my];
}
/** The place in the clip of a place in the undistorted picture. */
export function distortPoint(camera, width, height, [x, y]) {
  const { f, fy, cx, cy } = intrinsicsOf(camera, width, height);
  const [mx, my] = straightMiddle(camera, width, height);
  const p = distortNormalized(camera, (x - mx) / f, (y - my) / fy);
  return [p[0] * f + cx, p[1] * fy + cy];
}

const maps = new Map();
/** Where each pixel of the result is read from, as [x, y] pairs in pixels (centres at halves); kept for the last few cameras. */
function distortionMap(camera, width, height, mode) {
  const { sensor, lens, aspect, cx, cy, model, k1, k2, k3, k4, p1, p2, still } = camera;
  const key = JSON.stringify([sensor, lens, aspect, cx, cy, model, k1, k2, k3, k4, p1, p2, still, width, height, mode]);
  if (maps.has(key)) return maps.get(key);
  const map = new Float32Array(width * height * 2);
  const at = mode === 'UNDISTORT' ? distortPoint : undistortPoint;
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 2) { const p = at(camera, width, height, [x + 0.5, y + 0.5]); map[o] = p[0]; map[o + 1] = p[1]; }
  if (maps.size >= 4) maps.delete(maps.keys().next().value);
  maps.set(key, map);
  return map;
}

/**
 * A picture with its lens distortion taken out ('UNDISTORT') or put in ('DISTORT'). `image` is { width, height, data } with four
 * numbers a pixel (bytes or floats); what lies outside the source is clear. `clip` gives the size the camera's
 * numbers are for, when the picture is another size.
 */
export function distortImage(image, camera, mode = 'UNDISTORT', clip = image) {
  const { width, height, data } = image;
  const [sx, sy] = [width / (clip.width || width), height / (clip.height || height)];
  const own = { ...camera, aspect: ((camera.aspect || 1) * sy) / sx, cx: camera.cx == null ? null : camera.cx * sx, cy: camera.cy == null ? null : camera.cy * sy };
  const map = distortionMap(own, width, height, mode);
  const out = new data.constructor(data.length);
  const round = data instanceof Uint8Array;
  for (let i = 0, n = width * height; i < n; i++) {
    const [x, y] = [map[i * 2] - 0.5, map[i * 2 + 1] - 0.5];
    const [x0, y0] = [Math.floor(x), Math.floor(y)];
    if (!(x0 >= -1 && y0 >= -1 && x0 < width && y0 < height)) continue;
    const [fx, fy] = [x - x0, y - y0];
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      if (y0 >= 0) { if (x0 >= 0) sum += data[(y0 * width + x0) * 4 + c] * (1 - fx) * (1 - fy); if (x0 + 1 < width) sum += data[(y0 * width + x0 + 1) * 4 + c] * fx * (1 - fy); }
      if (y0 + 1 < height) { if (x0 >= 0) sum += data[((y0 + 1) * width + x0) * 4 + c] * (1 - fx) * fy; if (x0 + 1 < width) sum += data[((y0 + 1) * width + x0 + 1) * 4 + c] * fx * fy; }
      out[i * 4 + c] = round ? sum + 0.5 : sum;
    }
  }
  return { width, height, data: out };
}

/** Where a place of a clip is on the picture plane of the scene's camera: half the picture's width is 1, y up, the lens's bend out. */
export function clipPlace(clip, place) {
  const [w, h] = [clip.width || 1, clip.height || 1];
  const camera = clipCamera(clip);
  const [x, y] = isDistorted(camera) || camera.cx != null || camera.cy != null ? undistortPoint(camera, w, h, place) : place;
  return [(x / w) * 2 - 1, (h - 2 * y) / w / (camera.aspect || 1)];
}
