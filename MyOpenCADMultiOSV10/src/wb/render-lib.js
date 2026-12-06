// The pure side of the Render workbench (no DOM, no GPU; the unit tests run it in Node):
//   render materials   presets (plastic, paints, metals, glass, rubber, wood, ceramic …) and the full physically
//                      based look of an object: its render material view, else its Material-workbench material,
//                      else its own colour
//   sky and background a procedural daylight sky (Perez / Preetham sky model) with the sun from a date, time and
//                      place or from two angles; plain colour, gradient and picture (equirectangular) backgrounds;
//                      all as float radiance maps (Z up) the path tracer samples
//   lights             point, spot, rectangle (area) and sun lights in the path tracer's uniform layout, and their
//                      gizmos (lines) for the 3D view
//   cameras            saved cameras, the turntable orbit
//   the scene          what a render project shows: bodies with looks, lights, camera, settings
//
// Units: lengths mm, angles degrees, Z up. Light power is in watts of a "studio" scale: POWER_SCALE turns a watt
// into the tracer's radiant units so a 500 W lamp 300 mm away lights a white part about as brightly as the sun.
import { srgbToLinear } from '../view/pt/env.js';
import { PROJECTIONS as TEXTURE_PROJECTIONS } from '../view/pt/projection.js';
import { equirectToDir, envCdf, envIrradianceUp } from '../view/pt/sampling.js';
import { solarPosition, sunDirection } from '../cad/sun.js';
import { applyPoint, applyVector } from '../core/placement.js';
import { materialObjectOf, libraryOf } from './material-lib.js';
import { familyOf, MATERIALS } from '../cad/materials.js';

const PI = Math.PI;
const rad = (d) => (d * PI) / 180;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, d) => (v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v, d) => (HEX.test(String(v ?? '')) ? String(v).toLowerCase() : d);
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

// ───────────────────────── render materials

/** Procedural patterns a render material can carry (solid textures: CAD meshes need no UVs). */
export const PATTERNS = ['none', 'wood', 'brushed', 'checker', 'carbon', 'cast'];
const PATTERN_TEXTURE = { none: 'none', wood: 'wood', brushed: 'brushed', checker: 'checker', carbon: 'carbon', cast: 'cast' };

/**
 * Presets: the values a preset gives (Metallic, Roughness, Transmission, Clearcoat in 0…100, IOR, Pattern) and
 * the colour new materials of that preset start with. 'custom' keeps the values as they are; 'material' takes
 * the look from the object's Material-workbench material.
 */
export const RENDER_PRESETS = {
  plastic: { ko: '플라스틱', en: 'Plastic', color: '#d04a3a', Metallic: 0, Roughness: 35, Transmission: 0, Clearcoat: 0, IOR: 1.46, Pattern: 'none', specular: 0.9 },
  glossyPaint: { ko: '유광 도장', en: 'Glossy paint', color: '#1f5fae', Metallic: 10, Roughness: 30, Transmission: 0, Clearcoat: 100, IOR: 1.5, Pattern: 'none', specular: 1 },
  mattePaint: { ko: '무광 도장', en: 'Matte paint', color: '#5b6b4a', Metallic: 0, Roughness: 80, Transmission: 0, Clearcoat: 0, IOR: 1.5, Pattern: 'none', specular: 0.5 },
  brushedMetal: { ko: '헤어라인 금속', en: 'Brushed metal', color: '#c9ccd1', Metallic: 100, Roughness: 30, Transmission: 0, Clearcoat: 0, IOR: 1.5, Pattern: 'brushed', specular: 1 },
  polishedMetal: { ko: '광택 금속', en: 'Polished metal', color: '#e3e5e8', Metallic: 100, Roughness: 5, Transmission: 0, Clearcoat: 0, IOR: 1.5, Pattern: 'none', specular: 1 },
  glass: { ko: '유리', en: 'Glass', color: '#f2fafb', Metallic: 0, Roughness: 0, Transmission: 100, Clearcoat: 0, IOR: 1.52, Pattern: 'none', specular: 1, absorb: 150 },
  rubber: { ko: '고무', en: 'Rubber', color: '#2a2b2e', Metallic: 0, Roughness: 90, Transmission: 0, Clearcoat: 0, IOR: 1.5, Pattern: 'none', specular: 0.35 },
  wood: { ko: '나무', en: 'Wood', color: '#a8743f', Metallic: 0, Roughness: 60, Transmission: 0, Clearcoat: 20, IOR: 1.5, Pattern: 'wood', specular: 0.8 },
  ceramic: { ko: '도자기', en: 'Ceramic', color: '#f1ede4', Metallic: 0, Roughness: 12, Transmission: 0, Clearcoat: 60, IOR: 1.55, Pattern: 'none', specular: 1 },
  custom: { ko: '직접 지정', en: 'Custom' },
  material: { ko: '재료 워크벤치의 재료', en: 'From the Material workbench' },
};
export const PRESET_IDS = Object.keys(RENDER_PRESETS);
/** The presets that set values (all but custom and material). */
export const VALUE_PRESETS = PRESET_IDS.filter((id) => id !== 'custom' && id !== 'material');

/** The props a preset sets on a render material (for its creation and when the preset changes). */
export function presetProps(id, { withColor = false } = {}) {
  const p = RENDER_PRESETS[id];
  if (!p || !VALUE_PRESETS.includes(id)) return {};
  const out = { Metallic: p.Metallic, Roughness: p.Roughness, Transmission: p.Transmission, Clearcoat: p.Clearcoat, IOR: p.IOR, Pattern: p.Pattern };
  if (withColor) out.Color = p.color;
  return out;
}

const baseLook = (color) => ({
  class: 'plastic', color, metalness: 0, roughness: 0.45, transmission: 0, ior: 1.46, specular: 0.9, clearcoat: 0, clearcoatRoughness: 0.1,
  emissive: '#000000', emissiveIntensity: 0, absorb: 0, texture: 'none', textureScale: 1, image: null, mapping: 'triplanar', preset: 'auto',
});

const classOf = (a) => (a.transmission > 0.5 ? 'glass' : a.metalness > 0.5 ? 'metal' : a.texture === 'wood' ? 'wood' : a.roughness > 0.85 ? 'rubber' : 'plastic');

/** The look of an object with no render material and no engineering material: its colour as a semi-gloss plastic. */
export const defaultLook = (color = '#ccccd4') => ({ ...baseLook(hex(color, '#ccccd4')), class: 'plastic' });

/** The look of a Material-workbench material (mat.material props): its colour, metallic, roughness; glass and wood by family. */
export function lookOfMaterial(props = {}) {
  const lib = libraryOf(props.LibraryId);
  const raw = lib ? MATERIALS.find((m) => m.id === lib.id) : null;
  const family = raw ? familyOf(raw) : '';
  const a = baseLook(hex(props.Color, '#ccccd4'));
  a.metalness = clamp(num(props.Metallic, 0) / 100, 0, 1);
  a.roughness = clamp(num(props.Roughness, 50) / 100, 0, 1);
  if (a.metalness > 0.5) a.roughness = Math.min(0.6, a.roughness * 0.75);
  const clear = num(props.Transparency, 0) / 100;
  if (family === 'glass' || clear > 0.5) { a.transmission = 1; a.roughness = Math.min(a.roughness, 0.05); a.ior = 1.52; a.absorb = 150; }
  else if (family === 'wood') { a.texture = 'wood'; a.clearcoat = 0.15; }
  else if (family === 'elastomer') { a.roughness = Math.max(0.85, a.roughness); a.specular = 0.35; }
  else if (family === 'ceramic') { a.roughness = Math.min(a.roughness, 0.2); a.clearcoat = 0.5; }
  a.class = classOf(a);
  return a;
}

/**
 * The look of a render material (render.material props) for an object whose own colour is `objectColor`.
 * A preset other than custom gives its values; the colour, emission and the texture are always the material's.
 */
export function lookOfRenderMaterial(props = {}, { objectColor = null, engineering = null } = {}) {
  if (props.Preset === 'material') {
    const a = engineering ? lookOfMaterial(engineering) : defaultLook(objectColor ?? '#ccccd4');
    if (TEXTURE_PROJECTIONS.includes(props.Projection)) a.mapping = props.Projection;
    return withEmission(a, props);
  }
  const preset = VALUE_PRESETS.includes(props.Preset) ? RENDER_PRESETS[props.Preset] : null;
  const v = (key, d) => (preset ? preset[key] : num(props[key], d));
  const color = props.UseObjectColor && objectColor ? hex(objectColor, '#ccccd4') : hex(props.Color, '#ccccd4');
  const a = baseLook(color);
  a.metalness = clamp(v('Metallic', 0) / 100, 0, 1);
  a.roughness = clamp(v('Roughness', 40) / 100, 0, 1);
  a.transmission = clamp(v('Transmission', 0) / 100, 0, 1);
  a.clearcoat = clamp(v('Clearcoat', 0) / 100, 0, 1);
  a.clearcoatRoughness = 0.06;
  a.ior = clamp(v('IOR', 1.5), 1, 3);
  a.specular = preset?.specular ?? 1;
  if (a.transmission > 0) a.absorb = preset?.absorb ?? 150;
  const pattern = PATTERNS.includes(preset ? preset.Pattern : props.Pattern) ? (preset ? preset.Pattern : props.Pattern) : 'none';
  a.texture = PATTERN_TEXTURE[pattern];
  a.textureScale = clamp(num(props.TextureScale, 1), 0.01, 100);
  a.mapping = TEXTURE_PROJECTIONS.includes(props.Projection) ? props.Projection : 'triplanar';
  if (typeof props.TextureData === 'string' && props.TextureData.startsWith('data:image/')) { a.texture = 'image'; a.image = props.TextureData; }
  a.preset = props.Preset ?? 'custom';
  a.class = classOf(a);
  return withEmission(a, props);
}

function withEmission(a, props) {
  const strength = Math.max(0, num(props.EmissionStrength, 0));
  if (strength > 0) { a.emissive = hex(props.EmissionColor, '#ffffff'); a.emissiveIntensity = strength; if (a.transmission <= 0) a.class = 'emissive'; }
  return a;
}

/** Problems of a look (an empty list when every value is in range): the tests check every preset with this. */
export function lookProblems(a) {
  const out = [];
  const in01 = (k) => { if (!(a[k] >= 0 && a[k] <= 1)) out.push(`${k} ${a[k]}`); };
  ['metalness', 'roughness', 'transmission', 'clearcoat', 'clearcoatRoughness', 'specular'].forEach(in01);
  if (!(a.ior >= 1 && a.ior <= 3)) out.push(`ior ${a.ior}`);
  if (!HEX.test(a.color)) out.push(`color ${a.color}`);
  if (!HEX.test(a.emissive)) out.push(`emissive ${a.emissive}`);
  if (!(a.textureScale > 0)) out.push(`textureScale ${a.textureScale}`);
  if (!['none', 'image', ...Object.values(PATTERN_TEXTURE)].includes(a.texture)) out.push(`texture ${a.texture}`);
  return out;
}

// ───────────────────────── sun and sky

/** Perez sky distribution F(θ, γ) with coefficients c = [A, B, C, D, E]. */
export const perez = (theta, gamma, c) => (1 + c[0] * Math.exp(c[1] / Math.max(0.01, Math.cos(theta)))) * (1 + c[2] * Math.exp(c[3] * gamma) + c[4] * Math.cos(gamma) ** 2);

/** The sky model's coefficients and zenith values (luminance kcd/m², chromaticity x, y) for turbidity T and the sun's zenith angle θs (radians). */
export function skyModel(T, thetaS) {
  const t = clamp(T, 1.7, 10);
  const ts = clamp(thetaS, 0, PI / 2 - 0.02);
  const chi = (4 / 9 - t / 120) * (PI - 2 * ts);
  const Yz = Math.max(0.01, (4.0453 * t - 4.9710) * Math.tan(chi) - 0.2155 * t + 2.4192);
  const t3 = ts ** 3; const t2 = ts ** 2;
  const xz = t * t * (0.00166 * t3 - 0.00375 * t2 + 0.00209 * ts) + t * (-0.02903 * t3 + 0.06377 * t2 - 0.03202 * ts + 0.00394) + (0.11693 * t3 - 0.21196 * t2 + 0.06052 * ts + 0.25886);
  const yz = t * t * (0.00275 * t3 - 0.00610 * t2 + 0.00317 * ts) + t * (-0.04214 * t3 + 0.08970 * t2 - 0.04153 * ts + 0.00516) + (0.15346 * t3 - 0.26756 * t2 + 0.06670 * ts + 0.26688);
  return {
    thetaS: ts, Yz, xz, yz,
    cY: [0.1787 * t - 1.4630, -0.3554 * t + 0.4275, -0.0227 * t + 5.3251, 0.1206 * t - 2.5771, -0.0670 * t + 0.3703],
    cx: [-0.0193 * t - 0.2592, -0.0665 * t + 0.0008, -0.0004 * t + 0.2125, -0.0641 * t - 0.8989, -0.0033 * t + 0.0452],
    cy: [-0.0167 * t - 0.2608, -0.0950 * t + 0.0092, -0.0079 * t + 0.2102, -0.0441 * t - 1.6537, -0.0109 * t + 0.0529],
  };
}

/** CIE xyY → linear sRGB. */
export function xyYToRgb(x, y, Y) {
  const X = (x / Math.max(1e-6, y)) * Y; const Z = ((1 - x - y) / Math.max(1e-6, y)) * Y;
  return [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.2040 * Y + 1.0570 * Z].map((v) => Math.max(0, v));
}

/** The sky radiance scale: kcd/m² of the model → the tracer's radiance units. */
export const SKY_SCALE = 0.025;
/** The sun's irradiance at normal incidence above the atmosphere, in the tracer's units. */
export const SUN_IRRADIANCE = 3.4;

/**
 * Radiance (linear rgb) of the clear sky in direction d (unit, Z up) with the sun toward sunDir, for turbidity T.
 * Below the horizon the sky's lowest row continues; when the sun is under the horizon the sky fades to night.
 */
export function skyRadiance(d, sunDir, T = 3, model = null) {
  const elev = Math.asin(clamp(sunDir[2], -1, 1));
  const m = model ?? skyModel(T, PI / 2 - Math.max(0, elev));
  const dz = Math.max(0.001, d[2]);
  const theta = Math.acos(dz);
  const sd = norm([sunDir[0], sunDir[1], Math.max(0.0, sunDir[2])]);
  const gamma = Math.acos(clamp((d[0] * sd[0] + d[1] * sd[1] + dz * sd[2]) / Math.hypot(d[0], d[1], dz), -1, 1));
  const ratio = (c, z) => z * perez(theta, gamma, c) / perez(0, m.thetaS, c);
  const Y = ratio(m.cY, m.Yz); const x = ratio(m.cx, m.xz); const y = ratio(m.cy, m.yz);
  const day = smoothstep(rad(-6), rad(4), elev);
  const rgb = xyYToRgb(x, y, Y).map((v) => v * SKY_SCALE * day);
  const night = [0.0015, 0.0025, 0.006];
  return rgb.map((v, i) => v + night[i] * (1 - day));
}

/** Air mass toward an elevation (degrees): 1 at the zenith, about 38 at the horizon (Kasten–Young). */
export function airMass(elevationDeg) {
  const z = 90 - clamp(elevationDeg, -1, 90);
  return 1 / (Math.cos(rad(Math.min(89.9, z))) + 0.50572 * Math.max(0.1, 96.07995 - z) ** -1.6364);
}

/** The sun's irradiance (linear rgb, at normal incidence) at an elevation through air of turbidity T: whiter high up, redder and dimmer low. */
export function sunIrradiance(elevationDeg, T = 3, strength = 1) {
  const m = airMass(elevationDeg);
  const k = [0.08, 0.15, 0.30].map((v) => v * (0.6 + T * 0.14));
  const above = smoothstep(-1.5, 2.5, elevationDeg);
  return k.map((ki) => SUN_IRRADIANCE * strength * Math.exp(-ki * m) * above);
}

/**
 * The sun of a render project: { dir (toward the sun, model axes), azimuth (° from north, clockwise), elevation },
 * from the date / time / place (SunMode 'time') or from the two angles (SunMode 'angles').
 */
export function projectSun(p = {}) {
  let azimuth; let elevation;
  if (p.SunMode === 'angles') { azimuth = num(p.SunAzimuth, 135); elevation = num(p.SunElevation, 45); }
  else {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(p.Date ?? '')) ? p.Date : '2026-06-21';
    const time = /^\d{1,2}:\d{2}$/.test(String(p.Time ?? '')) ? p.Time : '15:00';
    const s = solarPosition(num(p.Latitude, 37.57), num(p.Longitude, 126.98), date, time, num(p.TimeZone, 9));
    azimuth = s.azimuth; elevation = s.elevation;
  }
  return { azimuth, elevation, dir: sunDirection(azimuth, elevation, num(p.North, 0)) };
}

// ───────────────────────── environment maps (equirect, RGBA float, row 0 = zenith)

function fillMap(width, height, fn) {
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = fn(equirectToDir((x + 0.5) / width, (y + 0.5) / height));
      const o = (y * width + x) * 4;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 1;
    }
  }
  return { data, width, height };
}

/** The clear-sky map: sky above the horizon, below it the ground lit by sun and sky (the ground colour's albedo). */
export function skyMap({ sunDir, turbidity = 3, strength = 1, ground = '#8a8478', width = 256, height = 128 }) {
  const elev = Math.asin(clamp(sunDir[2], -1, 1));
  const model = skyModel(turbidity, PI / 2 - Math.max(0, elev));
  const albedo = srgbToLinear(ground);
  // The horizon at right angles to the sun (no glow): the colour the sky continues with below it.
  const side = norm(cross([0, 0, 1], Math.hypot(sunDir[0], sunDir[1]) > 1e-6 ? sunDir : [1, 0, 0]));
  const horizon = skyRadiance([side[0], side[1], 0.0001], sunDir, turbidity, model);
  const sunE = sunIrradiance((elev * 180) / PI, turbidity, 1);
  const zen = skyRadiance([0, 0, 1], sunDir, turbidity, model);
  const skyE = [0, 1, 2].map((i) => PI * (zen[i] * 0.5 + horizon[i] * 0.5));
  const groundL = albedo.map((a, i) => (a * (sunE[i] * Math.max(0, sunDir[2]) + skyE[i])) / PI);
  return fillMap(width, height, (d) => {
    if (d[2] >= 0) return skyRadiance(d, sunDir, turbidity, model).map((v) => v * strength);
    const k = smoothstep(0, 0.08, -d[2]);
    return horizon.map((h, i) => (h * (1 - k) + groundL[i] * k) * strength);
  });
}

/** One colour all round. */
export const colorMap = (color, strength = 1, { width = 64, height = 32 } = {}) => { const c = srgbToLinear(hex(color, '#ffffff')).map((v) => v * strength); return fillMap(width, height, () => c); };

/** A vertical gradient: `top` at the zenith to `bottom` at the nadir, smoothest around the horizon. */
export function gradientMap(top, bottom, strength = 1, { width = 64, height = 64 } = {}) {
  const a = srgbToLinear(hex(top, '#ffffff')); const b = srgbToLinear(hex(bottom, '#000000'));
  return fillMap(width, height, (d) => { const k = smoothstep(-0.6, 0.6, d[2]); return [0, 1, 2].map((i) => (b[i] + (a[i] - b[i]) * k) * strength); });
}

/** A map scaled by `strength`. */
export function scaledMap(map, strength = 1) {
  if (strength === 1) return map;
  const data = new Float32Array(map.data.length);
  for (let i = 0; i < data.length; i += 4) { data[i] = map.data[i] * strength; data[i + 1] = map.data[i + 1] * strength; data[i + 2] = map.data[i + 2] * strength; data[i + 3] = 1; }
  return { ...map, data };
}

/** A smaller copy of a map (box filter), at most maxWidth wide (an equirect keeps its 2 : 1 shape). */
export function downsampleMap(map, maxWidth = 1024) {
  if (map.width <= maxWidth) return map;
  const f = Math.ceil(map.width / maxWidth);
  const w = Math.floor(map.width / f); const h = Math.max(1, Math.floor(map.height / f));
  const data = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const acc = [0, 0, 0]; let n = 0;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const sx = x * f + i; const sy = y * f + j;
        if (sx >= map.width || sy >= map.height) continue;
        const o = (sy * map.width + sx) * 4;
        acc[0] += map.data[o]; acc[1] += map.data[o + 1]; acc[2] += map.data[o + 2]; n++;
      }
      const o = (y * w + x) * 4;
      data[o] = acc[0] / n; data[o + 1] = acc[1] / n; data[o + 2] = acc[2] / n; data[o + 3] = 1;
    }
  }
  return { data, width: w, height: h };
}

/** An 8-bit sRGB picture (RGBA bytes, rows from the top) as a linear radiance map. */
export function mapFromRgba(rgba, width, height) {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  const data = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = lut[rgba[i * 4]]; data[i * 4 + 1] = lut[rgba[i * 4 + 1]]; data[i * 4 + 2] = lut[rgba[i * 4 + 2]]; data[i * 4 + 3] = 1; }
  return { data, width, height };
}

/** Float RGBA (or RGB) pixels whose rows start at the bottom (decoded EXR) as a map with the zenith on row 0. */
export function mapFromFloat(pixels, width, height, { channels = 4, flipY = true } = {}) {
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = flipY ? height - 1 - y : y;
    for (let x = 0; x < width; x++) {
      const s = (sy * width + x) * channels; const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) { const v = Number(pixels[s + c]); data[o + c] = Number.isFinite(v) ? Math.max(0, v) : 0; }
      data[o + 3] = 1;
    }
  }
  return { data, width, height };
}

/** Mean radiance of a map (rgb): the tests and the picture-background preview use it. */
export function mapMean(map) {
  const acc = [0, 0, 0]; const n = map.width * map.height;
  for (let i = 0; i < n; i++) { acc[0] += map.data[i * 4]; acc[1] += map.data[i * 4 + 1]; acc[2] += map.data[i * 4 + 2]; }
  return acc.map((v) => v / n);
}

export { envCdf, envIrradianceUp };

// ───────────────────────── project settings

export const BACKGROUNDS = ['sky', 'color', 'gradient', 'image'];
export const GROUNDS = ['shadow', 'floor', 'none'];
export const RENDER_MODES = ['pathTracer', 'preview'];
export const CAMERA_SOURCES = ['view', 'camera'];
export const SUN_MODES = ['time', 'angles'];
export const PROJECTIONS = ['perspective', 'orthographic'];

/** A render project's props as plain settings with every value in range. */
export function projectSettings(p = {}) {
  const pick = (v, list, d) => (list.includes(v) ? v : d);
  return {
    width: Math.round(clamp(num(p.Width, 800), 16, 4096)), height: Math.round(clamp(num(p.Height, 600), 16, 4096)),
    samples: Math.round(clamp(num(p.Samples, 128), 1, 65536)), bounces: Math.round(clamp(num(p.MaxBounces, 8), 1, 32)),
    denoise: p.Denoise !== false, mode: pick(p.Mode, RENDER_MODES, 'pathTracer'), exposure: clamp(num(p.Exposure, 1), 0.01, 100),
    cameraSource: pick(p.CameraSource, CAMERA_SOURCES, 'view'), camera: typeof p.Camera === 'string' && p.Camera ? p.Camera : null,
    background: pick(p.Background, BACKGROUNDS, 'sky'), backgroundColor: hex(p.BackgroundColor, '#dfe4ea'),
    gradientTop: hex(p.GradientTop, '#f4f6f9'), gradientBottom: hex(p.GradientBottom, '#7c8796'),
    envStrength: clamp(num(p.EnvironmentStrength, 1), 0, 100), envRotation: clamp(num(p.EnvironmentRotation, 0), -360, 360),
    turbidity: clamp(num(p.Turbidity, 3), 1.7, 10), sunStrength: clamp(num(p.SunStrength, 1), 0, 100),
    ground: pick(p.Ground, GROUNDS, 'shadow'), groundColor: hex(p.GroundColor, '#b9b4aa'), groundReflection: clamp(num(p.GroundReflection, 5), 0, 100) / 100,
    turntableFrames: Math.round(clamp(num(p.TurntableFrames, 36), 2, 720)), turntableSamples: Math.round(clamp(num(p.TurntableSamples, 16), 1, 4096)),
    turntableSeconds: clamp(num(p.TurntableSeconds, 6), 0.5, 600),
  };
}

/**
 * The environment of a project: { map (radiance, already × strength), sun: null | { dir, irradiance, cosMax }, floor,
 * key (cache key) }. `image` is the loaded picture map for the 'image' background.
 */
export function projectEnvironment(p = {}, { image = null } = {}) {
  const s = projectSettings(p);
  if (s.background === 'sky') {
    const sun = projectSun(p);
    const e = sunIrradiance(sun.elevation, s.turbidity, s.sunStrength);
    const map = skyMap({ sunDir: sun.dir, turbidity: s.turbidity, strength: s.envStrength, ground: s.groundColor });
    return { map, sun: e.some((v) => v > 1e-5) ? { dir: sun.dir, irradiance: e, cosMax: Math.cos(rad(0.53 / 2) * 3) } : null, floor: s.groundColor, key: `sky:${sun.dir.map((v) => v.toFixed(4))}:${s.turbidity}:${s.envStrength}:${s.groundColor}:${s.sunStrength}` };
  }
  if (s.background === 'image' && image) return { map: scaledMap(image, s.envStrength), sun: null, floor: s.groundColor, key: `img:${image.key ?? `${image.width}x${image.height}`}:${s.envStrength}` };
  if (s.background === 'gradient') return { map: gradientMap(s.gradientTop, s.gradientBottom, s.envStrength), sun: null, floor: s.groundColor, key: `grad:${s.gradientTop}:${s.gradientBottom}:${s.envStrength}` };
  return { map: colorMap(s.backgroundColor, s.envStrength), sun: null, floor: s.groundColor, key: `col:${s.backgroundColor}:${s.envStrength}` };
}

// ───────────────────────── lights

export const LIGHT_TYPES = ['render.pointLight', 'render.spotLight', 'render.areaLight', 'render.sunLight'];
/** Tracer radiant units per watt (see the header). */
export const POWER_SCALE = 5000;

/** Direction toward the sun of a sun light (azimuth from +X toward +Y, elevation above the XY plane). */
export const sunLightDir = (az, el) => [Math.cos(rad(el)) * Math.cos(rad(az)), Math.cos(rad(el)) * Math.sin(rad(az)), Math.sin(rad(el))];

/** A light object as a plain spec: { kind, color, power | strength, position, direction (where it shines), … }. */
export function lightSpec(obj) {
  const p = obj.props ?? {};
  const pl = p.Placement ?? { base: [0, 0, 0], axis: [0, 0, 1], angle: 0 };
  const position = applyPoint(pl, [0, 0, 0]);
  const down = norm(applyVector(pl, [0, 0, -1]));
  const base = { name: obj.name, on: p.On !== false, color: hex(p.Color, '#ffffff') };
  switch (obj.type) {
    case 'render.pointLight': return { ...base, kind: 'point', position, power: Math.max(0, num(p.Power, 500)), radius: Math.max(0, num(p.Radius, 5)) };
    case 'render.spotLight': return { ...base, kind: 'spot', position, direction: down, power: Math.max(0, num(p.Power, 800)), radius: Math.max(0, num(p.Radius, 5)), angle: clamp(num(p.ConeAngle, 30), 1, 89), softness: clamp(num(p.Softness, 30), 0, 100) / 100 };
    case 'render.areaLight': return { ...base, kind: 'area', position, direction: down, xAxis: norm(applyVector(pl, [1, 0, 0])), yAxis: norm(applyVector(pl, [0, 1, 0])), width: Math.max(0.1, num(p.Width, 200)), height: Math.max(0.1, num(p.Height, 200)), power: Math.max(0, num(p.Power, 100)) };
    case 'render.sunLight': return { ...base, kind: 'sun', position, toLight: sunLightDir(num(p.Azimuth, 135), num(p.Elevation, 45)), strength: Math.max(0, num(p.Strength, 3)), angle: clamp(num(p.AngularDiameter, 1), 0.05, 30) };
    default: return null;
  }
}

/**
 * The path tracer's light list (uniform layout { A: [type, x, y, z], B, C, D }) of light specs and an optional sky
 * sun, and the unoccluded irradiance an upward ground point gets (the shadow catcher's reference).
 */
export function tracerLightList(specs, { sun = null, envUp = [0, 0, 0], max = 16 } = {}) {
  const lights = []; const up = [...envUp];
  const directional = (dir, e, cosMax) => { lights.push({ A: [0, ...dir], B: [...e, cosMax], C: [0, 0, 0, 0], D: [0, 0, 0, 0] }); for (let k = 0; k < 3; k++) up[k] += e[k] * Math.max(0, dir[2]); };
  if (sun) directional(norm(sun.dir), sun.irradiance, sun.cosMax);
  for (const l of specs) {
    if (!l || l.on === false || lights.length >= max) continue;
    const c = srgbToLinear(l.color);
    if (l.kind === 'sun') directional(norm(l.toLight), c.map((v) => v * l.strength), Math.cos(rad(l.angle / 2)));
    else if (l.kind === 'point' || l.kind === 'spot') {
      const I = c.map((v) => (v * l.power * POWER_SCALE) / (4 * PI));
      if (l.kind === 'point') lights.push({ A: [1, ...l.position], B: [...I, l.radius], C: [0, 0, 0, 0], D: [0, 0, 0, 0] });
      else {
        const outer = rad(l.angle);
        lights.push({ A: [2, ...l.position], B: [...I, l.radius], C: [...norm(l.direction), Math.cos(outer)], D: [Math.cos(outer * (1 - l.softness * 0.95)), 0, 0, 0] });
      }
    } else if (l.kind === 'area') {
      // cross(eu, ev) is the side it shines to (its local −Z): eu along local Y, ev along local X.
      const eu = l.yAxis.map((v) => v * l.height); const ev = l.xAxis.map((v) => v * l.width);
      const corner = l.position.map((v, i) => v - (eu[i] + ev[i]) / 2);
      const L = c.map((v) => (v * l.power * POWER_SCALE) / (PI * l.width * l.height));
      lights.push({ A: [3, ...corner], B: [...L, 0], C: [...eu, 0], D: [...ev, 0] });
    }
  }
  return { lights, catcherU: up };
}

/** Gizmo lines of a light in the 3D view (the result's `lines`): a star, a cone, a framed panel or a sun with rays. */
export function lightGizmo(spec, size = 1) {
  const col = spec.on === false ? '#7a7f88' : spec.color;
  const lines = [];
  const add = (points, extra = {}) => lines.push({ points, color: col, width: 2, ...extra });
  const p = spec.position;
  const circle = (c, a, b, r, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const t = (2 * PI * i) / n; return c.map((v, k) => v + (a[k] * Math.cos(t) + b[k] * Math.sin(t)) * r); });
  const s = 12 * size;
  if (spec.kind === 'point' || spec.kind === 'spot') {
    for (const ax of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) add([p.map((v, k) => v - ax[k] * s * 0.6), p.map((v, k) => v + ax[k] * s * 0.6)]);
    add(circle(p, [1, 0, 0], [0, 1, 0], Math.max(spec.radius, s * 0.35)));
    add(circle(p, [1, 0, 0], [0, 0, 1], Math.max(spec.radius, s * 0.35)));
  }
  if (spec.kind === 'spot') {
    const d = spec.direction; let a = cross(d, [0, 0, 1]); if (Math.hypot(...a) < 1e-6) a = [1, 0, 0]; a = norm(a); const b = norm(cross(d, a));
    const len = s * 5; const r = Math.tan(rad(spec.angle)) * len; const c = p.map((v, k) => v + d[k] * len);
    add(circle(c, a, b, r, 32), { construction: false });
    for (let i = 0; i < 4; i++) { const t = (PI / 2) * i; add([p, c.map((v, k) => v + (a[k] * Math.cos(t) + b[k] * Math.sin(t)) * r)]); }
  }
  if (spec.kind === 'area') {
    const hx = spec.xAxis.map((v) => (v * spec.width) / 2); const hy = spec.yAxis.map((v) => (v * spec.height) / 2);
    const q = (sx, sy) => p.map((v, k) => v + hx[k] * sx + hy[k] * sy);
    add([q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), q(-1, -1)]);
    add([q(-1, -1), q(1, 1)]); add([q(1, -1), q(-1, 1)]);
    const len = Math.max(spec.width, spec.height) * 0.4;
    const tip = p.map((v, k) => v + spec.direction[k] * len);
    add([p, tip]);
  }
  if (spec.kind === 'sun') {
    const d = norm(spec.toLight); let a = cross(d, [0, 0, 1]); if (Math.hypot(...a) < 1e-6) a = [1, 0, 0]; a = norm(a); const b = norm(cross(d, a));
    add(circle(p, a, b, s));
    for (let i = 0; i < 8; i++) { const t = (PI / 4) * i; const u = a.map((v, k) => v * Math.cos(t) + b[k] * Math.sin(t)); add([p.map((v, k) => v + u[k] * s * 1.3), p.map((v, k) => v + u[k] * s * 1.8)]); }
    // The way the light goes: away from the sun.
    add([p, p.map((v, k) => v - d[k] * s * 5)]);
    const tip = p.map((v, k) => v - d[k] * s * 5);
    add([tip, tip.map((v, k) => v + (d[k] * 1.2 + a[k] * 0.6) * s)]); add([tip, tip.map((v, k) => v + (d[k] * 1.2 - a[k] * 0.6) * s)]);
  }
  return lines;
}

// ───────────────────────── cameras

/** A saved camera object's props as a plain camera: { position, target, up, ortho, fov, orthoHeight, focus, fNumber }. */
export function cameraSpec(p = {}) {
  const v = (a, d) => (Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? a.map(Number) : d);
  return {
    position: v(p.Position, [300, -300, 220]), target: v(p.Target, [0, 0, 0]), up: v(p.Up, [0, 0, 1]),
    ortho: p.Projection === 'orthographic', fov: clamp(num(p.FieldOfView, 35), 1, 150), orthoHeight: Math.max(1e-3, num(p.OrthoHeight, 200)),
    focus: Math.max(0, num(p.FocusDistance, 0)), fNumber: Math.max(0, num(p.FNumber, 0)),
  };
}

/** The camera turned by `degrees` about the vertical axis through `centre` (the turntable). */
export function turntableCamera(cam, centre, degrees) {
  const a = rad(degrees); const c = Math.cos(a); const s = Math.sin(a);
  const turn = (q) => { const x = q[0] - centre[0]; const y = q[1] - centre[1]; return [centre[0] + x * c - y * s, centre[1] + x * s + y * c, q[2]]; };
  const turnV = (q) => [q[0] * c - q[1] * s, q[0] * s + q[1] * c, q[2]];
  return { ...cam, position: turn(cam.position), target: turn(cam.target), up: turnV(cam.up) };
}

/** Gizmo lines of a saved camera: a pyramid from the eye toward the target, an up mark. */
export function cameraGizmo(spec, color = '#4fa3e0') {
  const f = norm(spec.target.map((v, i) => v - spec.position[i]));
  let r = cross(f, spec.up); if (Math.hypot(...r) < 1e-6) r = [1, 0, 0]; r = norm(r);
  const u = norm(cross(r, f));
  const dist = Math.hypot(...spec.target.map((v, i) => v - spec.position[i]));
  const d = Math.min(60, dist * 0.25);
  const h = spec.ortho ? spec.orthoHeight / 2 * 0.25 : Math.tan(rad(spec.fov / 2)) * d; const w = h * 1.4;
  const c = spec.position.map((v, i) => v + f[i] * d);
  const q = (sx, sy) => c.map((v, i) => v + r[i] * w * sx + u[i] * h * sy);
  const e = spec.position;
  const lines = [
    { points: [q(-1, -1), q(1, -1), q(1, 1), q(-1, 1), q(-1, -1)], color, width: 2 },
    { points: [e, q(-1, -1)], color, width: 2 }, { points: [e, q(1, -1)], color, width: 2 }, { points: [e, q(1, 1)], color, width: 2 }, { points: [e, q(-1, 1)], color, width: 2 },
    { points: [q(-0.4, 1.1), q(0, 1.5), q(0.4, 1.1), q(-0.4, 1.1)], color, width: 2 },
    { points: [e, spec.target], color, width: 1, construction: true },
  ];
  return lines;
}

// ───────────────────────── the scene of a project

export const RENDER_TYPES = new Set(['render.project', 'render.material', 'render.camera', ...LIGHT_TYPES]);

/** The objects of a project's Group by kind: { materials, lights, cameras }. */
export function projectMembers(doc, project) {
  const names = project?.props?.Group ?? [];
  const objs = names.map((n) => doc.get(n)).filter(Boolean);
  return {
    materials: objs.filter((o) => o.type === 'render.material'),
    lights: objs.filter((o) => LIGHT_TYPES.includes(o.type)),
    cameras: objs.filter((o) => o.type === 'render.camera'),
  };
}

/** The look of every object: its render material (the last one of the project listing it), its Material-workbench material, or its colour. */
export function lookOf(doc, name, materials = []) {
  const obj = doc.get(name);
  const color = obj?.view?.ShapeColor ?? '#ccccd4';
  const engineering = materialObjectOf(doc, name)?.props ?? null;
  let view = null;
  for (const m of materials) if ((m.props.Objects ?? []).includes(name)) view = m;
  if (!view) {
    // A feature inside a body takes the body's render material.
    const parent = doc.parentOf?.(name);
    if (parent) for (const m of materials) if ((m.props.Objects ?? []).includes(parent.name)) view = m;
  }
  if (view) return lookOfRenderMaterial(view.props, { objectColor: color, engineering });
  if (engineering) return lookOfMaterial(engineering);
  return defaultLook(color);
}

/**
 * What a project renders: { settings, bodies: [{ name, tess (mesh: vertices, normals, triangles), shape (the kernel
 * shape or null: its faces' coordinates), look }], lights
 * (specs), camera (a saved camera spec or null: the current view), box ({ min, max }) }. `tessOf(result)` gives an
 * object's triangle mesh (the 3D view's tessellation) or null.
 */
export function collectScene(doc, projectName, { tessOf }) {
  const project = doc.get(projectName);
  const settings = projectSettings(project?.props);
  const { materials, lights } = projectMembers(doc, project);
  const bodies = [];
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (const obj of doc.list()) {
    if (RENDER_TYPES.has(obj.type) || obj.view?.Visibility === false) continue;
    const r = doc.results.get(obj.name);
    if (!r || r.error) continue;
    if (!r.shape && !r.mesh?.vertices?.length) continue;
    if (r.lines && !r.shape?.faces?.length && !r.mesh) continue;
    const tess = tessOf(r);
    if (!tess?.mesh?.triangles?.length) continue;
    const v = tess.mesh.vertices;
    for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { if (v[i + k] < min[k]) min[k] = v[i + k]; if (v[i + k] > max[k]) max[k] = v[i + k]; }
    bodies.push({ name: obj.name, tess, shape: r.shape ?? null, look: lookOf(doc, obj.name, materials) });
  }
  const box = Number.isFinite(min[0]) ? { min, max } : { min: [-50, -50, 0], max: [50, 50, 50] };
  let camera = null;
  if (settings.cameraSource === 'camera' && settings.camera && doc.get(settings.camera)?.type === 'render.camera') camera = cameraSpec(doc.get(settings.camera).props);
  return { settings, bodies, lights: lights.map(lightSpec).filter(Boolean), camera, box };
}

/**
 * The renderer's flat buffers of a collected scene (what the GPU textures hold, before the BVH order):
 * { positions (9 floats a triangle), normals (9), body (triangle → body index), looks, count }.
 */
export function sceneBuffers(scene) {
  let count = 0;
  for (const b of scene.bodies) count += Math.floor(b.tess.mesh.triangles.length / 3);
  const positions = new Float32Array(count * 9); const normals = new Float32Array(count * 9); const body = new Uint32Array(count);
  let t = 0;
  scene.bodies.forEach((b, bi) => {
    const { vertices: V, normals: N, triangles: T } = b.tess.mesh;
    for (let k = 0; k + 2 < T.length; k += 3, t++) {
      body[t] = bi;
      for (let c = 0; c < 3; c++) {
        const i = T[k + c];
        for (let a = 0; a < 3; a++) { positions[t * 9 + c * 3 + a] = V[i * 3 + a]; normals[t * 9 + c * 3 + a] = N?.[i * 3 + a] ?? 0; }
      }
    }
  });
  return { positions, normals, body, looks: scene.bodies.map((b) => b.look), count };
}

/** Bounding box helpers of a { min, max } box. */
export const boxCentre = (b) => b.min.map((v, i) => (v + b.max[i]) / 2);
export const boxSize = (b) => Math.hypot(...b.max.map((v, i) => v - b.min[i])) || 100;
