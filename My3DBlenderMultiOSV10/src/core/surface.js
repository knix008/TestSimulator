// What a surface can do beyond base colour, metal, gloss and glass: a clear coat, sheen, light that travels under the
// surface, light that comes through, and stretched highlights. Every field is optional; without them a surface is as before.
import { v3 } from './mesh.js';

/** Field → its default. Weights are 0…1; `subsurfaceRadius` is how far red, green and blue travel, times the scale. */
export const SURFACE_EXTRAS = {
  coat: 0, coatRoughness: 0.03, coatIor: 1.5, coatTint: [1, 1, 1], sheen: 0, sheenRoughness: 0.5, sheenTint: [1, 1, 1],
  subsurface: 0, subsurfaceRadius: [1, 0.2, 0.1], subsurfaceScale: 0.05, translucent: 0, anisotropic: 0, anisotropicRotation: 0,
};
const WEIGHTS = { coat: ['coatRoughness', 'coatIor', 'coatTint'], sheen: ['sheenRoughness', 'sheenTint'], subsurface: ['subsurfaceRadius', 'subsurfaceScale'], anisotropic: ['anisotropicRotation'] };

/** The extras of a material or node answer that are in use, filled in with defaults. */
export function pickExtras(from) {
  const out = {};
  for (const key of ['coat', 'sheen', 'subsurface', 'translucent', 'anisotropic']) {
    if (!(from[key] > 0)) continue;
    out[key] = Math.min(1, from[key]);
    for (const k of WEIGHTS[key] ?? []) out[k] = from[k] ?? SURFACE_EXTRAS[k];
  }
  return out;
}

/** Two surfaces blended: a lobe only one of them has keeps its own look at a smaller weight. */
export function mixExtras(a, b, t) {
  const out = {};
  for (const key of ['coat', 'sheen', 'subsurface', 'translucent', 'anisotropic']) {
    const [x, y] = [(a[key] ?? 0) * (1 - t), (b[key] ?? 0) * t];
    if (x + y <= 0) continue;
    out[key] = x + y;
    const k = y / (x + y);
    for (const name of WEIGHTS[key] ?? []) {
      const [p, q] = [a[name] ?? SURFACE_EXTRAS[name], b[name] ?? SURFACE_EXTRAS[name]];
      out[name] = Array.isArray(p) ? p.map((v, i) => v + (q[i] - v) * k) : p + (q - p) * k;
    }
  }
  return out;
}

/** Two surfaces on top of each other: the stronger lobe of each kind. */
export const addExtras = (a, b) => ({ ...pickExtras(a), ...Object.fromEntries(Object.entries(pickExtras(b)).filter(([k]) => { const of = Object.keys(WEIGHTS).find((w) => w === k || WEIGHTS[w].includes(k)) ?? k; return (b[of] ?? 0) > (a[of] ?? 0); })) });

const INV_PI = 1 / Math.PI;

/** The sheen lobe: Charlie's distribution with Ashikhmin's visibility. How bright one direction makes another. */
export function sheenValue(nl, nv, nh, roughness) {
  if (nl <= 0 || nv <= 0) return 0;
  const inv = 1 / Math.max(0.07, roughness);
  const sin = Math.sqrt(Math.max(0, 1 - nh * nh));
  return ((2 + inv) * sin ** inv * 0.5 * INV_PI) / (4 * (nl + nv - nl * nv));
}

// How much light sheen sends back for a view angle, summed over every direction once per roughness.
const sheenTables = new Map();
export function sheenAlbedo(nv, roughness) {
  const r = Math.round(Math.max(0.07, Math.min(1, roughness)) * 32);
  let table = sheenTables.get(r);
  if (!table) {
    table = Array.from({ length: 17 }, (_, i) => {
      const cv = Math.max(0.02, i / 16);
      const sv = Math.sqrt(1 - cv * cv);
      let sum = 0;
      const [A, B] = [48, 32];
      for (let a = 0; a < A; a++) for (let b = 0; b < B; b++) {
        const z = (b + 0.5) / B;
        const s = Math.sqrt(1 - z * z);
        const phi = ((a + 0.5) / A) * 2 * Math.PI;
        const h = v3.norm([s * Math.cos(phi) + sv, s * Math.sin(phi), z + cv]);
        sum += sheenValue(z, cv, h[2], r / 32) * z;
      }
      return Math.min(1, (sum * 2 * Math.PI) / (A * B));
    });
    sheenTables.set(r, table);
  }
  const x = Math.max(0, Math.min(1, nv)) * 16;
  const i = Math.min(15, Math.floor(x));
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}

/** The direction a stretched highlight runs along: around the world's up, turned by `rotation` (a whole turn is 1). */
export function tangentOf(n, rotation = 0) {
  const up = Math.abs(n[2]) < 0.999 ? [0, 0, 1] : [0, 1, 0];
  const t = v3.norm(v3.cross(up, n));
  if (!rotation) return t;
  const b = v3.cross(n, t);
  const a = rotation * 2 * Math.PI;
  return v3.add(v3.mul(t, Math.cos(a)), v3.mul(b, Math.sin(a)));
}
/** Roughness along and across the tangent. */
export function stretch(roughness, anisotropic) {
  const a = Math.max(0.001, roughness * roughness);
  const aspect = Math.sqrt(1 - 0.9 * Math.min(1, anisotropic));
  return [Math.min(1, a / aspect), Math.max(0.001, a * aspect)];
}

/**
 * What a medium must be for its surface to show colour `albedo`, per channel: the scattering share and the extinction, for light that keeps its
 * way by `g` (Chiang et al. 2016, Wrenninge et al. 2017), and what the light starts with where the colour is too dark for such a medium.
 */
export function subsurfaceMedium(albedo, radius, g = 0) {
  const p = (...c) => c.reduceRight((x, k) => x * g + k, 0);
  const A = p(1.8260523782, -1.28451056436, -1.79904629312, 9.19393289202, -22.8215585862, 32.0234874259, -23.6264803333, 7.21067002658);
  const B = 4.98511194385 + 0.127355959438 * Math.exp(p(0, 31.1491581433, -201.847017512, 841.576016723, -2018.09288505, 2731.71560286, -1935.41424244, 559.009054474));
  const C = p(1.09686102424, -0.394704063468, 1.05258115941, -8.83963712726, 28.8643230661, -46.8802913581, 38.5402837518, -12.7181042538);
  const D = p(0.496310210422, 0.360146581622, -2.15139309747, 17.8896899217, -55.2984010333, 82.065982243, -58.5106008578, 15.8478295021);
  const E = 4.23190299701 + 0.00310603949088 * Math.exp(p(0, 76.7316253952, -594.356773233, 2448.8834203, -5576.68528998, 7116.60171912, -4763.54467887, 1303.5318055));
  const F = p(2.40602999408, -2.51814844609, 9.18494908356, -79.2191708682, 259.082868209, -403.613804597, 302.85712436, -87.4370473567);
  const [alpha, sigma, weight] = [[], [], []];
  for (let k = 0; k < 3; k++) {
    const x = Math.max(0, albedo[k]);
    const t = x ** 0.25;
    const a = Math.max(0, Math.min(0.999999, (1 - t) * A * Math.atan(B * x) ** C + t * D * Math.atan(E * x) ** F));
    weight.push(a < 0.2 ? a / 0.2 : 1);
    alpha.push(Math.max(0.2, a));
    sigma.push(1 / Math.max(1e-6, radius[k]) / (1 - g));
  }
  return { alpha, sigma, weight };
}
/** How far light goes in skin, from how far it seems to go: by the dipole's answer for the colour and the index. */
export function skinReach(albedo, radius, ior) {
  const inv = 1 / ior;
  const Fdr = inv * (-1.44 * inv + 0.71) + 0.668 + 0.0636 * ior;
  const k = ((4 / 3) * (1 + Fdr)) / (1 - Fdr);
  return radius.map((r, c) => {
    const rd = albedo[c];
    let [lo, hi] = [0, 1];
    if (rd < 1e-4) hi = 0; else if (rd >= 0.995) lo = 0.999999;
    else for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; const s = Math.sqrt(3 * (1 - m)); if (0.5 * m * (1 + Math.exp(-k * s)) * Math.exp(-s) < rd) lo = m; else hi = m; }
    return r * Math.sqrt(3 * (1 - (lo + hi) / 2));
  });
}
// The profile light leaves around where it went in (Christensen and Burley 2015), cut off at 16 times its length.
const CUT = 16;
const SHARE = 0.9963790093708328;
export const profileReach = (albedo, radius) => radius.map((r, c) => Math.max(1e-7, r / (4 * Math.PI) / (1.9 - albedo[c] + 3.5 * (albedo[c] - 0.8) ** 2)));
export const profileValue = (d, r) => { if (r >= CUT * d || r <= 0) return 0; const e = Math.exp(-r / (3 * d)); return (e ** 3 + e) / (4 * d * SHARE); };
export function profileRadius(d, u) {
  const x = u * SHARE;
  let r = x <= 0.9 ? Math.exp(x * x * 2.4) - 1 : 15;
  for (let i = 0; i < 10; i++) { const e = Math.exp(-r / 3); const f = 1 - 0.25 * e ** 3 - 0.75 * e - x; const s = 0.25 * e ** 3 + 0.25 * e; if (Math.abs(f) < 1e-7 || !s) break; r = Math.max(0, r - f / s); }
  return { r: r * d, height: Math.sqrt(Math.max(0, (CUT * d) ** 2 - (r * d) ** 2)) };
}
