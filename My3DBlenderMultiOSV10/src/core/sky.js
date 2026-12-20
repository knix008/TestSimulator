// The sky as a colour for a direction: scattered sunlight worked out through the atmosphere, and two fitted daylight models.
// The atmosphere's numbers and its way of adding up the light follow "Display of the Earth taking into account atmospheric
// scattering" (Nishita et al., 1993) as set up in an open renderer (Apache-2.0); directions have z up.
import { SKY_RADIANCE, SKY_SHAPE } from './skydata.js';

const PI = Math.PI;
const GROUND = 6360e3;
const TOP = 6420e3;
const BANDS = 21;
const BAND = 20;
const SUN = [1.45756830, 1.56596306, 1.65148449, 1.71496243, 1.75797984, 1.78256408, 1.79095108, 1.78541550, 1.76815555, 1.74122070, 1.70647127, 1.66556087, 1.61993437, 1.57083597, 1.51932335, 1.46628495, 1.41245853, 1.35844962, 1.30474914, 1.25174963, 1.19975999];
const AIR = [5.424820e-5, 4.418550e-5, 3.635152e-5, 3.017929e-5, 2.526320e-5, 2.130859e-5, 1.809838e-5, 1.547057e-5, 1.330285e-5, 1.150185e-5, 9.995574e-6, 8.728000e-6, 7.655137e-6, 6.742172e-6, 5.961341e-6, 5.290346e-6, 4.711157e-6, 4.209105e-6, 3.772184e-6, 3.390513e-6, 3.055916e-6];
const OZONE = [3.251268e-9, 5.853954e-9, 1.977191e-8, 7.309569e-8, 2.008456e-7, 4.038396e-7, 6.355134e-7, 9.670704e-7, 1.547974e-6, 2.090386e-6, 2.461281e-6, 2.735513e-6, 2.151259e-6, 1.590518e-6, 1.123562e-6, 7.352755e-7, 4.645013e-7, 3.309608e-7, 2.251261e-7, 1.487913e-7, 1.682862e-7];
const DUST = 2e-5;
const EYE = [[0.001368, 0.000039, 0.00645], [0.01431, 0.000396, 0.06785], [0.13438, 0.004, 0.6456], [0.34828, 0.023, 1.74706], [0.2908, 0.06, 1.6692], [0.09564, 0.13902, 0.81295], [0.0049, 0.323, 0.272], [0.06327, 0.71, 0.07825], [0.2904, 0.954, 0.0203], [0.5945, 0.995, 0.0039], [0.9163, 0.87, 0.00165], [1.0622, 0.631, 0.0008], [0.85445, 0.381, 0.00019], [0.4479, 0.175, 0.00002], [0.1649, 0.061, 0], [0.04677, 0.017, 0], [0.011359, 0.004102, 0], [0.002899, 0.001047, 0], [0.00069, 0.000249, 0], [0.000166, 0.00006, 0], [0.0000415, 0.000015, 0]];
// Where along a ray to the edge of the air to look, and what each look counts (Gauss–Laguerre).
const NODES = [0.006811185292, 0.03614807107, 0.09004346519, 0.1706680068, 0.2818362161, 0.4303406404, 0.6296271457, 0.9145252695];
const WEIGHTS = [0.01750893642, 0.04135477391, 0.06678839063, 0.09507698807, 0.1283416365, 0.1707430204, 0.2327233347, 0.3562490486];

const rgb = ([X, Y, Z]) => [Math.max(0, 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z), Math.max(0, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z), Math.max(0, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z)];
const ozoneAt = (h) => (h >= 10000 && h < 25000 ? h / 15000 - 2 / 3 : h >= 25000 && h < 40000 ? 8 / 3 - h / 15000 : 0);
/** Length to the edge of the air from a point along a direction. */
const toEdge = (p, d) => { const b = 2 * (d[0] * p[0] + d[1] * p[1] + d[2] * p[2]); const c = p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - TOP * TOP; return (-b + Math.sqrt(b * b - 4 * c)) / 2; };
const behindGround = (p, d) => { if (d[2] >= 0) return false; const b = 2 * (d[0] * p[0] + d[1] * p[1] + d[2] * p[2]); return b * b - 4 * (p[0] ** 2 + p[1] ** 2 + p[2] ** 2 - GROUND * GROUND) >= 0; };
function depthAlong(p, d, out) {
  const length = toEdge(p, d);
  out[0] = out[1] = out[2] = 0;
  for (let i = 0; i < 8; i++) {
    const s = NODES[i] * length;
    const h = Math.hypot(p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s) - GROUND;
    out[0] += Math.exp(-h / 8000) * WEIGHTS[i];
    out[1] += Math.exp(-h / 1200) * WEIGHTS[i];
    out[2] += ozoneAt(h) * WEIGHTS[i];
  }
  for (let k = 0; k < 3; k++) out[k] *= length;
  return out;
}
const toXYZ = (bands) => { const c = [0, 0, 0]; for (let i = 0; i < BANDS; i++) for (let k = 0; k < 3; k++) c[k] += EYE[i][k] * bands[i] * BAND; return c; };

/** Sunlight scattered once into a ray from a height above the sea. */
function scattered(d, sun, { altitude, air, dust, ozone }) {
  const p = [0, 0, GROUND + altitude];
  const step = toEdge(p, d) / 32;
  const bands = new Float64Array(BANDS);
  const mu = d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2];
  const g = 0.76;
  const phaseAir = (3 / (16 * PI)) * (1 + mu * mu);
  const phaseDust = (3 * (1 - g * g) * (1 + mu * mu)) / (8 * PI * (2 + g * g) * (1 + g * g - 2 * g * mu) ** 1.5);
  const depth = [0, 0, 0];
  const light = [0, 0, 0];
  for (let i = 0; i < 32; i++) {
    const s = (i + 0.5) * step;
    const q = [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];
    const h = Math.hypot(...q) - GROUND;
    const [a, m, o] = [air * Math.exp(-h / 8000), dust * Math.exp(-h / 1200), ozone * ozoneAt(h)];
    depth[0] += step * a; depth[1] += step * m; depth[2] += step * o;
    if (behindGround(q, sun)) continue;
    depthAlong(q, sun, light);
    const [ta, tm, to] = [depth[0] + air * light[0], depth[1] + dust * light[1], depth[2] + ozone * light[2]];
    for (let w = 0; w < BANDS; w++) bands[w] += Math.exp(-(ta * AIR[w] + tm * 1.11 * DUST + to * OZONE[w])) * (phaseAir * a * AIR[w] + phaseDust * m * DUST) * SUN[w] * step;
  }
  return toXYZ(bands);
}

const [WIDE, HIGH] = [96, 96];
function atmosphere(v) {
  const look = { altitude: Math.max(1, Math.min(59999, v.altitude ?? 0)), air: v.air_density ?? 1, dust: v.dust_density ?? 1, ozone: v.ozone_density ?? 1 };
  // The sun goes round over the top: past the zenith it comes down on the other side.
  let up = v.sun_elevation ?? 0.2618;
  let turn = v.sun_rotation ?? 0;
  up = ((up + PI) % (2 * PI) + 2 * PI) % (2 * PI) - PI;
  if (Math.abs(up) > PI / 2) { up = Math.sign(up) * PI - up; turn += PI; }
  const sun = [Math.cos(up), 0, Math.sin(up)];
  // Azimuth away from the sun × height, with more rows near the horizon. Both halves are the same.
  const table = new Float64Array((WIDE + 1) * (HIGH + 1) * 3);
  for (let j = 0; j <= HIGH; j++) {
    const lat = (PI / 2) * (j / HIGH) ** 2;
    for (let i = 0; i <= WIDE; i++) {
      const lon = (PI * i) / WIDE;
      table.set(scattered([Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)], sun, look), (j * (WIDE + 1) + i) * 3);
    }
  }
  const size = v.sun_size ?? 0.009512;
  const half = size / 2;
  const disc = (height) => {
    const h = Math.max(0, height);
    const t = depthAlong([0, 0, GROUND + look.altitude], [Math.cos(h), 0, Math.sin(h)], [0, 0, 0]);
    const solid = 2 * PI * (1 - Math.cos(half)) || 1e-12;
    return toXYZ(SUN.map((x, w) => (x * Math.exp(-(AIR[w] * t[0] * look.air + 1.11 * DUST * t[1] * look.dust))) / solid));
  };
  return { table, up, half, size, strength: v.sun_intensity ?? 1, disc: v.sun_disc !== false && size > 0, low: disc(up - half), high: disc(up + half), sun: [Math.cos(up) * Math.sin(turn), Math.cos(up) * Math.cos(turn), Math.sin(up)], turn };
}
function atmosphereAt(s, d, sunless) {
  if (d[2] < -0.4) return [0, 0, 0];
  const height = Math.max(0, Math.asin(Math.max(-1, Math.min(1, d[2]))));
  if (s.disc && !sunless && d[2] >= 0) {
    const away = 2 * Math.atan2(Math.hypot(d[0] - s.sun[0], d[1] - s.sun[1], d[2] - s.sun[2]), Math.hypot(d[0] + s.sun[0], d[1] + s.sun[1], d[2] + s.sun[2]));
    if (away < s.half && s.up + s.half > 0) {
      const t = s.up - s.half > 0 ? (height - s.up) / s.size + 0.5 : height / (s.up + s.half);
      // The rim of the sun is darker than its middle.
      const k = s.strength * (1 - 0.6 * (1 - Math.sqrt(1 - (away / s.half) ** 2)));
      return rgb(s.low.map((x, c) => (x + (s.high[c] - x) * t) * k));
    }
  }
  let lon = Math.atan2(d[0], d[1]) - s.turn;
  lon = Math.abs(lon - 2 * PI * Math.round(lon / (2 * PI)));
  const [x, y] = [(lon / PI) * WIDE, Math.sqrt(height / (PI / 2)) * HIGH];
  const [i, j] = [Math.min(WIDE - 1, Math.floor(x)), Math.min(HIGH - 1, Math.floor(y))];
  const [fx, fy] = [x - i, y - j];
  const fade = d[2] < 0 ? (1 + d[2] * 2.5) ** 3 : 1;
  const at = (a, b, c) => s.table[(b * (WIDE + 1) + a) * 3 + c];
  return rgb([0, 1, 2].map((c) => fade * ((at(i, j, c) * (1 - fx) + at(i + 1, j, c) * fx) * (1 - fy) + (at(i, j + 1, c) * (1 - fx) + at(i + 1, j + 1, c) * fx) * fy)));
}

const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
/** "A Practical Analytic Model for Daylight" (Preetham et al., 1999). */
function preetham(v) {
  const sun = unit(v.sun_direction ?? [0, 0, 1]);
  const t = Math.acos(Math.max(-1, Math.min(1, sun[2])));
  const T = v.turbidity ?? 2.2;
  const cube = (a, b, c, d) => a * t ** 3 + b * t * t + c * t + d;
  const chi = (4 / 9 - T / 120) * (PI - 2 * t);
  const zenith = [0.06 * ((4.0453 * T - 4.971) * Math.tan(chi) - 0.2155 * T + 2.4192), cube(0.00166, -0.00375, 0.00209, 0) * T * T + cube(-0.02903, 0.06377, -0.03202, 0.00394) * T + cube(0.11693, -0.21196, 0.06052, 0.25886), cube(0.00275, -0.0061, 0.00317, 0) * T * T + cube(-0.04214, 0.0897, -0.04153, 0.00516) * T + cube(0.15346, -0.26756, 0.0667, 0.26688)];
  const shape = [[0.1787 * T - 1.463, -0.3554 * T + 0.4275, -0.0227 * T + 5.3251, 0.1206 * T - 2.5771, -0.067 * T + 0.3703], [-0.0193 * T - 0.2592, -0.0665 * T + 0.0008, -0.0004 * T + 0.2125, -0.0641 * T - 0.8989, -0.0033 * T + 0.0452], [-0.0167 * T - 0.2608, -0.095 * T + 0.0092, -0.0079 * T + 0.2102, -0.0441 * T - 1.6537, -0.0109 * T + 0.0529]];
  const f = (k, cosT, g) => (1 + k[0] * Math.exp(k[1] / cosT)) * (1 + k[2] * Math.exp(k[3] * g) + k[4] * Math.cos(g) ** 2);
  const scale = zenith.map((z, i) => z / f(shape[i], 1, t));
  return (cosT, g) => { const [Y, x, y] = shape.map((k, i) => scale[i] * f(k, cosT, g)); return y ? [(x / y) * Y, Y, ((1 - x - y) / y) * Y] : [0, 0, 0]; };
}
/** The full model of Hosek and Wilkie (2012) with light thrown back by the ground. */
function hosek(v) {
  const sun = unit(v.sun_direction ?? [0, 0, 1]);
  const T = Math.max(1, Math.min(10, v.turbidity ?? 2.2));
  const A = Math.max(0, Math.min(1, v.ground_albedo ?? 0.3));
  const e = Math.max(0, Math.asin(Math.max(-1, Math.min(1, sun[2])))) / (PI / 2);
  const u = Math.cbrt(e);
  const curve = [(1 - u) ** 5, 5 * (1 - u) ** 4 * u, 10 * (1 - u) ** 3 * u * u, 10 * (1 - u) ** 2 * u ** 3, 5 * (1 - u) * u ** 4, u ** 5];
  const low = Math.floor(T);
  const corners = [[0, low, (1 - A) * (low + 1 - T)], [1, low, A * (low + 1 - T)], ...(low < 10 ? [[0, low + 1, (1 - A) * (T - low)], [1, low + 1, A * (T - low)]] : [])];
  const read = (data, n, k) => corners.reduce((sum, [a, t, w]) => sum + w * curve.reduce((s, c, i) => s + c * data[((a * 10 + t - 1) * 6 + i) * n + k], 0), 0);
  const shape = SKY_SHAPE.map((data) => Array.from({ length: 9 }, (_, k) => read(data, 9, k)));
  const radiance = SKY_RADIANCE.map((data) => read(data, 1, 0));
  return (cosT, g) => shape.map((k, i) => { const c = Math.cos(g); return (1 + k[0] * Math.exp(k[1] / (cosT + 0.01))) * (k[2] + k[3] * Math.exp(k[4] * g) + k[5] * c * c + (k[6] * (1 + c * c)) / (1 + k[8] * k[8] - 2 * k[8] * c) ** 1.5 + k[7] * Math.sqrt(cosT)) * radiance[i] * ((2 * PI) / 683); });
}

const KEYS = ['sky_type', 'sun_direction', 'turbidity', 'ground_albedo', 'sun_disc', 'sun_size', 'sun_intensity', 'sun_elevation', 'sun_rotation', 'altitude', 'air_density', 'dust_density', 'ozone_density'];
const made = new Map();
const last = new WeakMap();
/** A sky set up once for its settings. */
export function skyFor(values) {
  const key = JSON.stringify(KEYS.map((k) => values[k]));
  const seen = last.get(values);
  if (seen?.key === key) return seen.sky;
  let sky = made.get(key);
  if (!sky) {
    const type = values.sky_type ?? 'NISHITA';
    if (type === 'NISHITA') { const s = atmosphere(values); sky = { at: (d, sunless) => atmosphereAt(s, d, sunless), sun: s }; } else {
      const f = type === 'PREETHAM' ? preetham(values) : hosek(values);
      const sun = unit(values.sun_direction ?? [0, 0, 1]);
      if (type !== 'PREETHAM' && sun[2] < 0) { const l = Math.hypot(sun[0], sun[1]) || 1; sun[0] /= l; sun[1] /= l; sun[2] = 0; }
      sky = { at: (d) => rgb(f(Math.max(Math.cos(PI / 2 - 0.001), d[2]), Math.acos(Math.max(-1, Math.min(1, d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2]))))) };
    }
    if (made.size > 8) made.delete(made.keys().next().value);
    made.set(key, sky);
  }
  last.set(values, { key, sky });
  return sky;
}
/** The sky's colour towards a unit direction, z up; `sunless` leaves the sun's disc out. */
export const skyColor = (values, d, sunless = false) => skyFor(values).at(d, sunless);
