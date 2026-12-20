// The lamps of the path tracer as things with a size: a point on one drawn from a place, and one met by a ray. Both tell the light that comes along the way and
// the chance per solid angle with which the first would have picked it, so that the two can be weighed against each other.
//
//   light  { kind, color, energy, position, direction, u, v, radius, spot, blend, shape, size, sizeY, spread, soft }: spot and spread half angles in radians;
//   soft: a point or spot lamp is a disc that turns to whatever it lights, not a ball, so that nothing near it grows too bright
import { v3 } from './mesh.js';

const FAR = 1e6;
const round = (light) => light.shape === 'DISK' || light.shape === 'ELLIPSE';
/** How long an area lamp is along its two sides. */
export const lampSides = (light) => [light.size, light.shape === 'RECTANGLE' || light.shape === 'ELLIPSE' ? light.sizeY ?? light.size : light.size].map((x) => Math.max(1e-6, x));
const areaOf = (light) => { const [a, b] = lampSides(light); return round(light) ? (Math.PI / 4) * a * b : a * b; };
const turn = (d) => { const s = d[2] < 0 ? -1 : 1; const a = -1 / (s + d[2]); const b = d[0] * d[1] * a; return [[1 + s * d[0] * d[0] * a, s * b, -s * d[0]], [b, s + d[1] * d[1] * a, -d[1]]]; };
const aim = (d, across, along, phi) => { const [x, y] = turn(d); const [c, s] = [Math.cos(phi) * across, Math.sin(phi) * across]; return [0, 1, 2].map((k) => x[k] * c + y[k] * s + d[k] * along); };
const tinted = (light, k) => light.color.map((c) => c * k);

/** What a spot lets through of the light that leaves at this angle (as a cosine) from its middle. */
export function spotShare(light, cos) {
  const edge = Math.cos(light.spot);
  if (cos <= edge) return 0;
  const x = Math.min(1, (cos - edge) / Math.max(1e-6, (1 - edge) * light.blend));
  return x * x * (3 - 2 * x);
}
/** A lamp seen through a grid of straight tubes: less and less towards the side, nothing past the angle, and as much in all as without one. */
export function spreadShare(light, cos) {
  const half = light.spread ?? Math.PI / 2;
  if (half >= Math.PI / 2 - 1e-4) return 1;
  const h = Math.max(1e-3, half);
  const t = Math.tan(h);
  return Math.max(0, (t - Math.sqrt(Math.max(0, 1 - cos * cos)) / Math.max(1e-9, cos)) / (h < 0.03 ? (h * h * h) / 3 : t - h));
}
const ballLight = (light) => light.energy / (4 * Math.PI * Math.PI * light.radius * light.radius);
const areaLight = (light) => light.energy / (Math.PI * areaOf(light));
const sunWidth = (light) => Math.min(light.radius, Math.PI / 2 - 1e-3);

function sunAlong(light, wide) {
  return { radiance: tinted(light, light.energy / (Math.PI * Math.sin(wide) ** 2)), pdf: 1 / (2 * Math.PI * (1 - Math.cos(wide))) };
}
function discAlong(light, ro, rd) {
  const d = v3.sub(light.position, ro);
  const far = v3.len(d);
  const cos = far > 1e-9 ? v3.dot(d, rd) / far : 0;
  if (!(cos > 1e-6)) return null;
  const t = far / cos;
  if (t * t - far * far > light.radius * light.radius * 1.0001) return null;
  const share = light.kind === 'SPOT' ? spotShare(light, -v3.dot(light.direction, rd)) : 1;
  return { t, radiance: tinted(light, ballLight(light) * share), pdf: (t * t) / (cos * Math.PI * light.radius * light.radius) };
}
function ballAlong(light, ro, rd) {
  const d = v3.sub(light.position, ro);
  const far2 = v3.dot(d, d);
  const r2 = light.radius * light.radius;
  const mid = v3.dot(d, rd);
  const inside = far2 <= r2;
  if (!inside && mid <= 0) return null;
  const gap = Math.max(0, far2 - mid * mid);
  // A hair beside the ball is the rounding of a way drawn to its edge.
  if (gap > r2 * 1.0001 + 1e-12) return null;
  const half = Math.sqrt(Math.max(0, r2 - gap));
  const t = inside ? mid + half : mid - half;
  if (!(t > 0)) return null;
  const share = light.kind === 'SPOT' ? spotShare(light, -v3.dot(light.direction, rd)) : 1;
  const s2 = r2 / far2;
  return { t, radiance: tinted(light, ballLight(light) * share), pdf: inside ? 1 / (4 * Math.PI) : 1 / (2 * Math.PI * (s2 < 1e-6 ? s2 / 2 : 1 - Math.sqrt(1 - s2))) };
}

/** A way to the lamp from a place: { toLight, dist, radiance, pdf }. A lamp without a size has pdf 0, and `radiance` is then what arrives in all; null where there is none. */
export function sampleLamp(light, pos, random) {
  if (light.kind === 'SUN') {
    const back = v3.mul(light.direction, -1);
    const wide = sunWidth(light);
    if (!(wide > 1e-5)) return { toLight: back, dist: FAR, radiance: tinted(light, light.energy), pdf: 0 };
    const cos = 1 - random() * (1 - Math.cos(wide));
    return { toLight: aim(back, Math.sqrt(Math.max(0, 1 - cos * cos)), cos, 2 * Math.PI * random()), dist: FAR, ...sunAlong(light, wide) };
  }
  if (light.kind === 'AREA') {
    const [a, b] = lampSides(light);
    let [x, y] = [random() - 0.5, random() - 0.5];
    if (round(light)) { const r = Math.sqrt(x + 0.5) / 2; const phi = 2 * Math.PI * (y + 0.5); [x, y] = [r * Math.cos(phi), r * Math.sin(phi)]; }
    const d = v3.sub(v3.add(light.position, v3.add(v3.mul(light.u, x * a), v3.mul(light.v, y * b))), pos);
    const dist = v3.len(d);
    if (dist < 1e-6) return null;
    const toLight = v3.mul(d, 1 / dist);
    const cos = -v3.dot(light.direction, toLight);
    if (!(cos > 1e-6)) return { toLight, dist, radiance: [0, 0, 0], pdf: 1 };
    return { toLight, dist, radiance: tinted(light, areaLight(light) * spreadShare(light, cos)), pdf: (dist * dist) / (cos * areaOf(light)) };
  }
  const d = v3.sub(light.position, pos);
  const far = v3.len(d);
  const { radius } = light;
  if (!(radius > 1e-5)) {
    if (far < 1e-6) return null;
    const toLight = v3.mul(d, 1 / far);
    const share = light.kind === 'SPOT' ? spotShare(light, -v3.dot(light.direction, toLight)) : 1;
    return { toLight, dist: far, radiance: tinted(light, (light.energy * share) / (4 * Math.PI * far * far)), pdf: 0 };
  }
  if (light.soft) {
    if (far < 1e-6) return null;
    const r = Math.sqrt(random()) * radius;
    const long = Math.hypot(far, r);
    const toLight = aim(v3.mul(d, 1 / far), r / long, far / long, 2 * Math.PI * random());
    const hit = discAlong(light, pos, toLight);
    return hit && { toLight, dist: hit.t, radiance: hit.radiance, pdf: hit.pdf };
  }
  // From outside, a way inside the cone the ball fills; from within it, any way at all.
  let toLight;
  if (far > radius) {
    const s = radius / far;
    const cos = 1 - random() * (s < 1e-3 ? (s * s) / 2 : 1 - Math.sqrt(1 - s * s));
    toLight = aim(v3.mul(d, 1 / far), Math.sqrt(Math.max(0, 1 - cos * cos)), cos, 2 * Math.PI * random());
  } else { const z = 1 - 2 * random(); toLight = aim([0, 0, 1], Math.sqrt(Math.max(0, 1 - z * z)), z, 2 * Math.PI * random()); }
  const hit = ballAlong(light, pos, toLight);
  return hit && { toLight, dist: hit.t, radiance: hit.radiance, pdf: hit.pdf };
}

/** The lamp where a ray meets it before `tMax`: { t, radiance, pdf }, or null. */
export function lampHit(light, ro, rd, tMax = Infinity) {
  if (light.kind === 'SUN') {
    const wide = sunWidth(light);
    return tMax < FAR || !(wide > 1e-5) || -v3.dot(light.direction, rd) < Math.cos(wide) ? null : { t: FAR, ...sunAlong(light, wide) };
  }
  if (light.kind === 'AREA') {
    const cos = -v3.dot(light.direction, rd);
    if (!(cos > 1e-6)) return null;
    const t = v3.dot(light.direction, v3.sub(light.position, ro)) / -cos;
    if (!(t > 1e-6) || t >= tMax) return null;
    const p = v3.sub(v3.add(ro, v3.mul(rd, t)), light.position);
    const [a, b] = lampSides(light);
    const [x, y] = [v3.dot(p, light.u) / a, v3.dot(p, light.v) / b];
    if (round(light) ? x * x + y * y > 0.25 : Math.abs(x) > 0.5 || Math.abs(y) > 0.5) return null;
    return { t, radiance: tinted(light, areaLight(light) * spreadShare(light, cos)), pdf: (t * t) / (cos * areaOf(light)) };
  }
  if (!(light.radius > 1e-5)) return null;
  const hit = (light.soft ? discAlong : ballAlong)(light, ro, rd);
  return hit && hit.t < tMax ? hit : null;
}
