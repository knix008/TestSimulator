// What a camera's lens makes of the world: how wide it sees, how far its film is moved aside, the shape of its opening, and the
// panoramic projections. The projections and the opening's shape follow Cycles (Apache-2.0), so that pictures match.
import { v3 } from './mesh.js';
import { customRay } from './customcamera.js';
import { aroundEye } from './views.js';

export const PANORAMAS = ['EQUIRECTANGULAR', 'EQUIANGULAR_CUBEMAP_FACE', 'MIRRORBALL', 'FISHEYE_EQUIDISTANT', 'FISHEYE_EQUISOLID', 'FISHEYE_LENS_POLYNOMIAL', 'CENTRAL_CYLINDRICAL'];
/** Settings a camera may carry beyond the plain ones, and what they are without. Angles in degrees. */
export const LENS_DEFAULTS = {
  fit: 'AUTO', sensorHeight: 24, shiftX: 0, shiftY: 0, blades: 0, bladeTurn: 0, apertureRatio: 1,
  panorama: 'EQUIRECTANGULAR', latitudeMin: -90, latitudeMax: 90, longitudeMin: -180, longitudeMax: 180, fisheyeFov: 180, fisheyeLens: 10.5,
  polynomial: [-1.1735143712967577e-5, -0.019988736953434998, -3.3525322965709175e-6, 3.099275275886036e-6, -2.6064646454854524e-8],
  cylinderMin: -1, cylinderMax: 1, cylinderRadius: 1,
};
/** The lens of an object that is looked through without being a camera: a light sees as wide as its cone, anything else through 35 mm. */
export function lensOfObject(obj) {
  const lens = obj.type === 'LIGHT' ? 16 / Math.tan(((obj.data?.kind === 'SPOT' ? obj.data.spotSize : 45) * Math.PI) / 360) : 35;
  return { kind: 'PERSP', lens, sensor: 36, fit: 'AUTO', shiftX: 0, shiftY: 0, clipStart: 0.1, clipEnd: 100, passepartout: true };
}
const of = (cam, key) => cam?.[key] ?? LENS_DEFAULTS[key];
const RAD = Math.PI / 180;

/** Whether the sensor spans the picture's width (else its height). A camera from before there was a choice spans the width. */
const across = (cam, width, height) => (cam.fit === undefined || cam.fit === 'HORIZONTAL' ? true : cam.fit === 'VERTICAL' ? false : width >= height);

/**
 * { half, shift }: half the picture's width, and how far its middle is moved right and up; for a perspective lens as slopes
 * (at a distance of one), for an orthographic one in scene units.
 */
export function lensOf(cam, width, height) {
  const wide = across(cam, width, height);
  const base = cam.kind === 'ORTHO' ? (cam.orthoScale ?? 6) / 2 : (cam.fit === 'VERTICAL' ? of(cam, 'sensorHeight') : cam.sensor ?? 36) / (2 * (cam.lens ?? 50));
  return { half: wide ? base : (base * width) / height, shift: [2 * base * (cam.shiftX ?? 0), 2 * base * (cam.shiftY ?? 0)] };
}

/** A camera as the engines use it. `m`: its matrix in the world. */
export function cameraDescription(cam, m, width = 1, height = 1) {
  const e = m.elements;
  const lens = cam.lens ?? 50;
  const { half, shift } = lensOf(cam, width, height);
  const kind = cam.kind ?? 'PERSP';
  const out = {
    kind, position: [e[12], e[13], e[14]],
    right: v3.norm([e[0], e[1], e[2]]), up: v3.norm([e[4], e[5], e[6]]), forward: v3.norm([-e[8], -e[9], -e[10]]),
    tanHalf: kind === 'ORTHO' ? (cam.sensor ?? 36) / (2 * lens) : half, orthoScale: kind === 'ORTHO' ? half * 2 : cam.orthoScale ?? 6, shift,
    ...openingOf(cam),
  };
  if (cam.eye) out.eye = cam.eye;
  const wide = across(cam, width, height);
  const size = cam.fit === 'VERTICAL' ? of(cam, 'sensorHeight') : cam.sensor ?? 36;
  const sensor = wide ? [size, (size * height) / width] : [(size * width) / height, size];
  if (kind === 'CUSTOM' && cam.script?.source) { out.script = { source: cam.script.source, values: cam.script.values ?? {} }; out.sensorSize = [...sensor, width, height]; }
  if (kind === 'PANO') {
    out.pano = {
      type: of(cam, 'panorama'), latitude: [of(cam, 'latitudeMin') * RAD, of(cam, 'latitudeMax') * RAD], longitude: [of(cam, 'longitudeMin') * RAD, of(cam, 'longitudeMax') * RAD],
      fov: of(cam, 'fisheyeFov') * RAD, lens: of(cam, 'fisheyeLens'), polynomial: [...of(cam, 'polynomial')], rise: [of(cam, 'cylinderMin') / of(cam, 'cylinderRadius'), of(cam, 'cylinderMax') / of(cam, 'cylinderRadius')],
      sensor, shift: [cam.shiftX ?? 0, cam.shiftY ?? 0],
    };
  }
  return out;
}
/** The opening light comes in through: its radius, shape, and what is sharp. */
export const openingOf = (cam) => ({
  aperture: cam?.dofEnabled ? (cam.kind === 'ORTHO' ? 1 : (cam.lens ?? 50) / 1000) / (2 * Math.max(1e-5, cam.fstop || 2.8)) : 0, focus: cam?.dofFocus ?? 10,
  blades: of(cam, 'blades'), bladeTurn: of(cam, 'bladeTurn') * RAD, ratio: Math.max(0.01, of(cam, 'apertureRatio')),
});

/** A point of the opening, in scene units right and up of its middle, from two random numbers. */
export function lensPoint(cam, u, v) {
  let x;
  let y;
  const n = Math.round(cam.blades ?? 0);
  if (n < 3) {
    const [r, a] = [Math.sqrt(u), 2 * Math.PI * v];
    [x, y] = [r * Math.cos(a), r * Math.sin(a)];
  } else {
    const corner = Math.min(n - 1, Math.floor(u * n));
    const s = Math.sqrt(u * n - corner);
    const [p, q] = [1 - s, v * s];
    const half = Math.PI / n;
    const [a, b] = [(p + q) * Math.cos(half), (p - q) * Math.sin(half)];
    const turn = (cam.bladeTurn ?? 0) + corner * 2 * half;
    [x, y] = [Math.cos(turn) * a - Math.sin(turn) * b, Math.sin(turn) * a + Math.cos(turn) * b];
  }
  return [(x / (cam.ratio ?? 1)) * cam.aperture, y * cam.aperture];
}

// Below, x looks ahead, y to the left, z up.
const mix = (a, b, t) => a + (b - a) * t;
const fisheye = (theta, u, v, r) => { const phi = (v < 0 ? -1 : 1) * Math.acos(Math.max(-1, Math.min(1, r ? u / r : 0))); return [Math.cos(theta), -Math.cos(phi) * Math.sin(theta), Math.sin(phi) * Math.sin(theta)]; };
/** Which way a place on a panoramic picture looks (u right and v up, 0…1): [ahead, left, up], or null where it shows nothing. */
export function panoDirection(pano, u, v) {
  u += pano.shift[0];
  v += pano.shift[1];
  const [w, h] = pano.sensor;
  switch (pano.type) {
    case 'EQUIANGULAR_CUBEMAP_FACE': return v3.norm([1, Math.tan((0.5 - u) * Math.PI * 0.5), Math.tan((v - 0.5) * Math.PI * 0.5)]);
    case 'MIRRORBALL': {
      const [x, z] = [2 * u - 1, 2 * v - 1];
      if (x * x + z * z > 1) return null;
      const y = -Math.sqrt(Math.max(0, 1 - x * x - z * z));
      // The ball is seen from the front, and shows what lies behind whoever looks at it in the middle.
      const d = [-2 * y * x, -2 * y * y + 1, -2 * y * z];
      return [-d[1], -d[0], d[2]];
    }
    case 'FISHEYE_EQUIDISTANT': { const [x, y] = [u * 2 - 1, v * 2 - 1]; const r = Math.hypot(x, y); return r > 1 ? null : fisheye(r * pano.fov * 0.5, x, y, r); }
    case 'FISHEYE_EQUISOLID': { const [x, y] = [(u - 0.5) * w, (v - 0.5) * h]; const r = Math.hypot(x, y); return r > 2 * pano.lens * Math.sin(pano.fov * 0.25) ? null : fisheye(2 * Math.asin(Math.min(1, r / (2 * pano.lens))), x, y, r); }
    case 'FISHEYE_LENS_POLYNOMIAL': { const [x, y] = [(u - 0.5) * w, (v - 0.5) * h]; const r = Math.hypot(x, y); const theta = -pano.polynomial.reduceRight((a, k) => a * r + k, 0); return Math.abs(theta) > 0.5 * pano.fov ? null : fisheye(theta, x, y, r); }
    case 'CENTRAL_CYLINDRICAL': { const a = mix(-pano.longitude[0], -pano.longitude[1], u); return v3.norm([Math.cos(a), Math.sin(a), mix(pano.rise[0], pano.rise[1], v)]); }
    default: { const a = mix(-pano.longitude[0], -pano.longitude[1], u); const b = mix(pano.latitude[0], pano.latitude[1], v); return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)]; }
  }
}
/** Where a panoramic picture shows a direction: the way back of panoDirection. */
export function panoPlace(pano, way) {
  const d = v3.norm(way);
  const [w, h] = pano.sensor;
  const round = (r, x, y) => { const l = Math.hypot(d[1], d[2]) || 1; return [0.5 - (r * d[1]) / l / x, 0.5 + (r * d[2]) / l / y]; };
  const turn = Math.atan2(d[1], d[0]);
  const part = (a, b, x) => (b === a ? 0 : (x - a) / (b - a));
  const theta = Math.acos(Math.max(-1, Math.min(1, d[0])));
  let at;
  if (pano.type === 'EQUIANGULAR_CUBEMAP_FACE') at = [0.5 - (turn * 2) / Math.PI, (Math.atan2(d[2], d[0]) * 2) / Math.PI + 0.5];
  else if (pano.type === 'MIRRORBALL') { const k = 2 * Math.sqrt(Math.max(0, 0.5 * (1 + d[0]))) || 1; at = [0.5 * (1 - d[1] / k), 0.5 * (1 + d[2] / k)]; }
  else if (pano.type === 'FISHEYE_EQUIDISTANT') at = round(theta / pano.fov, 1, 1);
  else if (pano.type === 'FISHEYE_EQUISOLID') at = round(2 * pano.lens * Math.sin(theta / 2), w, h);
  else if (pano.type === 'FISHEYE_LENS_POLYNOMIAL') {
    const k = pano.polynomial;
    let r = (-theta - k[0]) / (k[1] || 1e-9);
    for (let i = 0; i < 20; i++) { const f = -theta - k.reduceRight((a, c) => a * r + c, 0); const slope = ((4 * k[4] * r + 3 * k[3]) * r + 2 * k[2]) * r + k[1]; const step = f / (slope || 1e-9); r += step; if (Math.abs(step) < 1e-6) break; }
    at = round(r, w, h);
  } else if (pano.type === 'CENTRAL_CYLINDRICAL') at = [part(-pano.longitude[0], -pano.longitude[1], turn), part(pano.rise[0], pano.rise[1], d[2] / (Math.hypot(d[0], d[1]) || 1e-9))];
  else at = [part(-pano.longitude[0], -pano.longitude[1], turn), part(pano.latitude[0], pano.latitude[1], Math.asin(d[2]))];
  return [at[0] - pano.shift[0], at[1] - pano.shift[1]];
}

/** The pixel a point falls on, or null behind the camera: the way back of cameraRay. */
export function projectTo(cam, p, width, height) {
  if (cam.script) return null; // a script has no way back
  const d = v3.sub(p, cam.position);
  const z = v3.dot(d, cam.forward);
  if (cam.pano) { const [u, v] = panoPlace(cam.pano, [z, -v3.dot(d, cam.right), v3.dot(d, cam.up)]); return [u * width, (1 - v) * height]; }
  const flat = cam.kind === 'ORTHO';
  if (!flat && z <= 1e-6) return null;
  const k = flat ? 1 : z;
  const half = flat ? cam.orthoScale / 2 : cam.tanHalf;
  const [a, b] = cam.shift ?? [0, 0];
  return [((((v3.dot(d, cam.right) / k - a) / half) + 1) / 2) * width, ((1 - ((v3.dot(d, cam.up) / k - b) * (width / height)) / half) / 2) * height];
}

/** The ray through a place on the picture (pixels, rows down): [from, way], and what it is worth when a script says so; null where a panorama or a script shows nothing. */
export function cameraRay(cam, x, y, width, height, random) {
  const aspect = width / height;
  const sx = (2 * x) / width - 1;
  const sy = 1 - (2 * y) / height;
  const [a, b] = cam.shift ?? [0, 0];
  const world = (right, up, ahead) => v3.add(v3.add(v3.mul(cam.forward, ahead), v3.mul(cam.right, right)), v3.mul(cam.up, up));
  if (cam.script) return customRay(cam, x / width, 1 - y / height, random, () => lensPoint(cam, random(), random()));
  if (cam.pano) {
    // In a view the picture takes only a part, in the middle or moved aside.
    const [w, h, ox = 0, oy = 0] = cam.window ?? [1, 1];
    const [u, v] = [(x / width - 0.5 - ox / 2) / w + 0.5, (0.5 - y / height - oy / 2) / h + 0.5];
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const way = panoDirection(cam.pano, u, v);
    if (!way) return null;
    const [position, d] = cam.eye ? aroundEye(cam, v3.norm(world(-way[1], way[2], way[0]))) : [cam.position, v3.norm(world(-way[1], way[2], way[0]))];
    if (!(cam.aperture > 0)) return [position, d];
    const side = v3.norm(v3.sub(cam.right, v3.mul(d, v3.dot(cam.right, d))));
    const [p, q] = lensPoint(cam, random(), random());
    const off = v3.add(v3.mul(side, p), v3.mul(v3.cross(side, d), q));
    return [v3.add(position, off), v3.norm(v3.sub(v3.mul(d, cam.focus), off))];
  }
  const flat = cam.kind === 'ORTHO';
  const half = flat ? cam.orthoScale / 2 : cam.tanHalf;
  const at = world(sx * half + a, (sy * half) / aspect + b, flat ? 0 : 1);
  const origin = flat ? v3.add(cam.position, at) : cam.position;
  const dir = flat ? cam.forward : v3.norm(at);
  if (!(cam.aperture > 0)) return [origin, dir];
  const sharp = v3.add(origin, flat ? v3.mul(dir, cam.focus) : v3.mul(at, cam.focus));
  const [p, q] = lensPoint(cam, random(), random());
  const from = v3.add(origin, world(p, q, 0));
  return [from, v3.norm(v3.sub(sharp, from))];
}

/** A picture or footage shown with a camera's view, and what a setting it lacks means. `offset`: in widths of the frame. */
export const BACKGROUND_DEFAULTS = { source: 'IMAGE', image: null, clip: null, show: true, alpha: 0.5, depth: 'BACK', method: 'FIT', offset: [0, 0], rotation: 0, scale: 1, flipX: false, flipY: false, undistorted: false };
export const backgroundOf = (b) => ({ ...BACKGROUND_DEFAULTS, ...b });
