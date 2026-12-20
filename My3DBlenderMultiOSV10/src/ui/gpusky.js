// Skies, lamp profiles and point clouds as tables for the GLSL side: what core/sky.js, ies.js and shadepoint.js work out, as numbers by fours.
import { parseIES } from '../core/ies.js';
import { skyFor } from '../core/sky.js';
import { SKY_RADIANCE, SKY_SHAPE } from '../core/skydata.js';

const PI = Math.PI;
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };

/** An atmosphere: five rows of its sun, then the table of 97 × 97 colours (XYZ). */
export function atmosphereRows(values) {
  const s = skyFor(values).sun;
  const out = [...s.sun, s.half, ...s.low, s.up, ...s.high, s.size, s.strength, s.turn, s.disc ? 1 : 0, 0];
  for (let i = 0; i < s.table.length; i += 3) out.push(s.table[i], s.table[i + 1], s.table[i + 2], 0);
  return out;
}

/** The two fitted daylight models as coefficients: the sun, then three texels for each of X/Y/Z or Y/x/y. Fits: Preetham et al. 1999, Hosek and Wilkie 2012. */
export function daylightRows(v) {
  const sun = unit(v.sun_direction ?? [0, 0, 1]);
  if (v.sky_type === 'PREETHAM') {
    const t = Math.acos(Math.max(-1, Math.min(1, sun[2])));
    const T = v.turbidity ?? 2.2;
    const cube = (a, b, c, d) => a * t ** 3 + b * t * t + c * t + d;
    const chi = (4 / 9 - T / 120) * (PI - 2 * t);
    const zenith = [0.06 * ((4.0453 * T - 4.971) * Math.tan(chi) - 0.2155 * T + 2.4192), cube(0.00166, -0.00375, 0.00209, 0) * T * T + cube(-0.02903, 0.06377, -0.03202, 0.00394) * T + cube(0.11693, -0.21196, 0.06052, 0.25886), cube(0.00275, -0.0061, 0.00317, 0) * T * T + cube(-0.04214, 0.0897, -0.04153, 0.00516) * T + cube(0.15346, -0.26756, 0.0667, 0.26688)];
    const shape = [[0.1787 * T - 1.463, -0.3554 * T + 0.4275, -0.0227 * T + 5.3251, 0.1206 * T - 2.5771, -0.067 * T + 0.3703], [-0.0193 * T - 0.2592, -0.0665 * T + 0.0008, -0.0004 * T + 0.2125, -0.0641 * T - 0.8989, -0.0033 * T + 0.0452], [-0.0167 * T - 0.2608, -0.095 * T + 0.0092, -0.0079 * T + 0.2102, -0.0441 * T - 1.6537, -0.0109 * T + 0.0529]];
    const f = (k, cosT, g) => (1 + k[0] * Math.exp(k[1] / cosT)) * (1 + k[2] * Math.exp(k[3] * g) + k[4] * Math.cos(g) ** 2);
    return [...sun, 0, ...shape.flatMap((k, i) => [...k, zenith[i] / f(k, 1, t), 0, 0, 0, 0, 0, 0])];
  }
  const T = Math.max(1, Math.min(10, v.turbidity ?? 2.2));
  const A = Math.max(0, Math.min(1, v.ground_albedo ?? 0.3));
  const u = Math.cbrt(Math.max(0, Math.asin(Math.max(-1, Math.min(1, sun[2])))) / (PI / 2));
  const curve = [(1 - u) ** 5, 5 * (1 - u) ** 4 * u, 10 * (1 - u) ** 3 * u * u, 10 * (1 - u) ** 2 * u ** 3, 5 * (1 - u) * u ** 4, u ** 5];
  const low = Math.floor(T);
  const corners = [[0, low, (1 - A) * (low + 1 - T)], [1, low, A * (low + 1 - T)], ...(low < 10 ? [[0, low + 1, (1 - A) * (T - low)], [1, low + 1, A * (T - low)]] : [])];
  const read = (data, n, k) => corners.reduce((sum, [a, t, w]) => sum + w * curve.reduce((s, c, i) => s + c * data[((a * 10 + t - 1) * 6 + i) * n + k], 0), 0);
  if (sun[2] < 0) { const l = Math.hypot(sun[0], sun[1]) || 1; sun[0] /= l; sun[1] /= l; sun[2] = 0; }
  return [...sun, 1, ...[0, 1, 2].flatMap((c) => [...Array.from({ length: 9 }, (_, k) => read(SKY_SHAPE[c], 9, k)), read(SKY_RADIANCE[c], 1, 0) * ((2 * PI) / 683), 0, 0])];
}

/** A lamp profile: (heights, turns, whether it goes all round), the angles one a texel, then the light row by row. Null for a text that is none. */
export function profileRows(text) {
  const data = parseIES(text ?? '');
  if (!data) return null;
  const { v, h, at } = data;
  const full = Math.abs(h[0]) < 1e-4 && Math.abs(h.at(-1) - 2 * PI) < 1e-4;
  return [v.length, h.length, full ? 1 : 0, 0, ...[...v, ...h, ...at.flat()].flatMap((x) => [x, 0, 0, 0])];
}

/** Points by boxes of one radius, found through a list of buckets: (radius, mask), where each bucket begins, then place, colour and box of each. */
export function cloudRows({ radius, points, colors }) {
  const n = points.length / 3;
  let size = 1;
  while (size < n) size *= 2;
  const box = (i) => [0, 1, 2].map((k) => Math.floor(points[i * 3 + k] / radius));
  const bucket = ([x, y, z]) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
  const order = Array.from({ length: n }, (_, i) => i).map((i) => [bucket(box(i)), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [radius, size, n, 0];
  for (let b = 0, k = 0; b <= size; b++) { while (k < n && order[k][0] < b) k++; out.push(k, 0, 0, 0); }
  for (const [, i] of order) out.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2], 0, colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2], 0, ...box(i), 0);
  return out;
}

export const SKY_LIBRARY = {
  xyz: { code: 'vec3 fromXYZ(vec3 c) { return vec3(dot(c, vec3(3.2404542, -1.5371385, -0.4985314)), dot(c, vec3(-0.969266, 1.8760108, 0.041556)), dot(c, vec3(0.0556434, -0.2040259, 1.0572252))); }' },
  atmosphere: { needs: ['xyz'], code: `
vec3 atmosphereAt(int at, vec3 d, bool sunless) {
  if (d.z < -0.4) return vec3(0);
  vec4 S = fetch(uData, at), L = fetch(uData, at + 1), H = fetch(uData, at + 2), P = fetch(uData, at + 3);
  float height = max(0.0, asin(clamp(d.z, -1.0, 1.0)));
  if (P.z > 0.5 && !sunless && d.z >= 0.0) {
    float away = 2.0 * atan(length(d - S.xyz), length(d + S.xyz));
    if (away < S.w && L.w + S.w > 0.0) {
      float t = L.w - S.w > 0.0 ? (height - L.w) / H.w + 0.5 : height / (L.w + S.w), q = away / S.w;
      return max(vec3(0), fromXYZ((L.xyz + (H.xyz - L.xyz) * t) * P.x * (1.0 - 0.6 * (1.0 - sqrt(1.0 - q * q)))));
    }
  }
  float lon = (d.x == 0.0 && d.y == 0.0 ? 0.0 : atan(d.x, d.y)) - P.y; lon = abs(lon - 2.0 * PI * floor(lon / (2.0 * PI) + 0.5));
  float x = lon / PI * 96.0, y = sqrt(height / (PI / 2.0)) * 96.0; int i = min(95, int(x)), j = min(95, int(y)), k = at + 4 + j * 97 + i;
  vec3 c = mix(mix(fetch(uData, k).xyz, fetch(uData, k + 1).xyz, x - float(i)), mix(fetch(uData, k + 97).xyz, fetch(uData, k + 98).xyz, x - float(i)), y - float(j));
  float fade = d.z < 0.0 ? 1.0 + d.z * 2.5 : 1.0;
  return max(vec3(0), fromXYZ(c * fade * fade * fade));
}` },
  daylight: { needs: ['xyz'], code: `
vec3 daylightAt(int at, vec3 d) {
  vec4 S = fetch(uData, at); float z = max(0.0009999998, d.z), g = acos(clamp(dot(d, S.xyz), -1.0, 1.0)), c = cos(g); vec3 o;
  for (int i = 0; i < 3; i++) {
    vec4 a = fetch(uData, at + 1 + i * 3), b = fetch(uData, at + 2 + i * 3), e = fetch(uData, at + 3 + i * 3);
    if (S.w < 0.5) o[i] = b.y * (1.0 + a.x * exp(a.y / z)) * (1.0 + a.z * exp(a.w * g) + b.x * c * c);
    else o[i] = (1.0 + a.x * exp(a.y / (z + 0.01))) * (a.z + a.w * exp(b.x * g) + b.y * c * c + b.z * (1.0 + c * c) / pow(1.0 + e.x * e.x - 2.0 * e.x * c, 1.5) + b.w * sqrt(z)) * e.y;
  }
  if (S.w < 0.5) o = o.z != 0.0 ? vec3(o.y / o.z * o.x, o.x, (1.0 - o.y - o.z) / o.z * o.x) : vec3(0);
  return max(vec3(0), fromXYZ(o));
}` },
  profile: { code: `
float through4(vec4 p, float t) { return p.y + 0.5 * t * (p.z - p.x + t * (2.0 * p.x - 5.0 * p.y + 4.0 * p.z - p.w + t * (3.0 * (p.y - p.z) + p.w - p.x))); }
float profileAt(int at, vec3 d) {
  vec4 S = fetch(uData, at); int nv = int(S.x), nh = int(S.y), V = at + 1, H = V + nv, A = H + nh; bool full = S.z > 0.5;
  float up = acos(clamp(-d.z, -1.0, 1.0)), turn = (d.x == 0.0 && d.y == 0.0 ? 0.0 : atan(d.x, d.y)) + PI;
  if (up < fetch(uData, V).x || up >= fetch(uData, V + nv - 1).x + 1e-6 || turn < fetch(uData, H).x - 1e-6 || turn > fetch(uData, H + nh - 1).x + 1e-6) return 0.0;
  int i = 0, j = 0; float u = 0.0, w = 0.0;
  while (i < nh - 2 && turn >= fetch(uData, H + i + 1).x) i++;
  while (j < nv - 2 && up >= fetch(uData, V + j + 1).x) j++;
  if (nh > 1) { float a = fetch(uData, H + i).x; u = clamp((turn - a) / (fetch(uData, H + i + 1).x - a), 0.0, 1.0); }
  if (nv > 1) { float a = fetch(uData, V + j).x; w = clamp((up - a) / (fetch(uData, V + j + 1).x - a), 0.0, 1.0); }
  vec4 rows;
  for (int k = 0; k < 4; k++) {
    int r = i + k - 1; r = r < 0 ? (full ? nh - 2 : 0) : r >= nh ? (full ? 1 % nh : nh - 1) : r;
    vec4 q; for (int m = 0; m < 4; m++) q[m] = fetch(uData, A + r * nv + clamp(j + m - 1, 0, nv - 1)).x;
    rows[k] = through4(q, w);
  }
  return max(0.0, through4(rows, u));
}` },
  cloud: { code: `
/** The colour of the points around a place, and how dense they are there. */
vec4 cloudAt(int at, vec3 p) {
  vec4 S = fetch(uData, at); float r = S.x, sum = 0.0; int size = int(S.y), P = at + 2 + size; ivec3 c = ivec3(floor(p / r)); vec3 tone = vec3(0);
  for (int k = 0; k < 27 * uOnce; k++) {
    ivec3 q = c + ivec3(k / 9, k / 3 % 3, k % 3) - 1; int b = (q.x * 73856093 ^ q.y * 19349663 ^ q.z * 83492791) & (size - 1);
    for (int i = int(fetch(uData, at + 1 + b).x), end = int(fetch(uData, at + 2 + b).x); i < end; i++) {
      if (ivec3(fetch(uData, P + i * 3 + 2).xyz) != q) continue;
      float d = distance(fetch(uData, P + i * 3).xyz, p) / r;
      if (d >= 1.0) continue;
      float w = (1.0 - d) * (1.0 - d) * (1.0 + 2.0 * d); sum += w; tone += w * fetch(uData, P + i * 3 + 1).xyz;
    }
  }
  return vec4(sum > 0.0 ? tone / sum : tone, sum);
}` },
};
