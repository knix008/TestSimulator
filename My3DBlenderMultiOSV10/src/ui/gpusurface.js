// How a surface travels between the programs of the GPU path tracer: the fields a material program writes for a pixel, packed into as few
// layers as the scene's materials need, and read back by the programs that shade.
import { SURFACE_EXTRAS } from '../core/surface.js';

/** Always there: field → default. `normal` is the shading normal, already on the ray's side. */
export const SURFACE_BASE = { baseColor: [0, 0, 0], metallic: 0, roughness: 1, specular: 0, ior: 1.45, transmission: 0, emission: [0, 0, 0], alpha: 1, normal: [0, 0, 1] };
/**
 * What only trees can say. Zero means "none" for the vectors, a first number below zero for the colours that may be missing. `portal`: 1, or 2 when
 * it also turns the ray. `glowing`: it glows also where light passes. `toon`: 1 on the surface, 2 around the mirror direction. `hair`: 1 reflection, 2 transmission, 3 principled; `hairTone` is
 * how much the fibre absorbs (3) or its colour (1, 2); `tangent` also says which way a strand runs. `mirrors`, `walk`: places in the lists below.
 */
export const TREE_FIELDS = {
  weight: 1, tint: [1, 1, 1], holdout: 0, portal: 0, portalColor: [1, 1, 1], portalPosition: [0, 0, 0], portalDirection: [0, 0, 0], coatNormal: [0, 0, 0], tangent: [0, 0, 0],
  diffuseRoughness: 0, subsurfaceAnisotropy: 0, walk: 0, subsurfaceIor: 0, subsurfaceRoughness: -1, specularTint: [1, 1, 1], thinFilm: 0, thinFilmIor: 1.33, edgeTint: [-1, -1, -1], conductorN: [-1, -1, -1], conductorK: [0, 0, 0],
  mirrors: 0, evenMirror: 0, stretchBy: 0, throughTint: [-1, -1, -1], reflectTint: [-1, -1, -1], onlyRefract: 0, velvet: 0, glowBelow: 0, glowing: 0, toon: 0, toonSize: 0, toonSmooth: 0,
  hair: 0, hairTone: [0, 0, 0], hairLobes: [1, 1, 1], hairCoat: 0, hairU: 0.3, hairV: 0.3, hairOffset: 0, hairIor: 1.55, hairAspect: 1, hairThick: 0.002,
};
export const MIRRORS = ['MULTI_GGX', 'GGX', 'BECKMANN', 'ASHIKHMIN_SHIRLEY'];
export const WALKS = ['RANDOM_WALK', 'BURLEY', 'RANDOM_WALK_SKIN'];
export const SURFACE_FIELDS = { ...SURFACE_BASE, ...SURFACE_EXTRAS, ...TREE_FIELDS };
const isVec = (x) => Array.isArray(x);
export const glsl = (x) => { const s = Number(x).toPrecision(9); const v = Number.isFinite(Number(s)) ? String(Number(s)) : '0'; return /[.e]/.test(v) ? v : `${v}.0`; };
export const glslValue = (x) => (isVec(x) ? `vec3(${x.map(glsl).join(', ')})` : glsl(x));

/** The fields that matter when these lobes are in use. */
export function fieldsFor(used) {
  return Object.keys(SURFACE_FIELDS).filter((k) => k in SURFACE_BASE || used.has(k));
}

/** Where each number of each field goes: [{ name, at: [component…] }], vectors first so that they stay within a layer. */
export function surfaceLayout(fields) {
  const free = [];
  const places = [];
  const ordered = [...fields.filter((k) => isVec(SURFACE_FIELDS[k])), ...fields.filter((k) => !isVec(SURFACE_FIELDS[k]))];
  let next = 0;
  for (const name of ordered) {
    if (isVec(SURFACE_FIELDS[name])) { places.push({ name, at: [next, next + 1, next + 2] }); free.push(next + 3); next += 4; } else {
      if (!free.length) { free.push(next, next + 1, next + 2, next + 3); next += 4; }
      places.push({ name, at: [free.shift()] });
    }
  }
  return { places, layers: next / 4 };
}

export const SURFACE_STRUCT = `
struct Surf { ${Object.entries(SURFACE_FIELDS).map(([k, v]) => `${isVec(v) ? 'vec3' : 'float'} ${k};`).join(' ')} bool bent; };
Surf emptySurf() { Surf s; ${Object.entries(SURFACE_FIELDS).map(([k, v]) => `s.${k} = ${glslValue(v)};`).join(' ')} s.bent = false; return s; }`;

const swizzle = (at) => at.map((i) => 'xyzw'[i % 4]).join('');
/** Reading a surface: loadSurf(). `f.fields` is the scene's list; `struct`: whether the type itself is still to be declared. */
export function surfaceCode(f, struct = true) {
  const { places } = surfaceLayout(f.fields);
  const layers = [...new Set(places.map((p) => Math.floor(p.at[0] / 4)))];
  return `${struct ? SURFACE_STRUCT : ''}
uniform sampler2DArray uSurf;
Surf loadSurf() { Surf s = emptySurf(); ${layers.map((l) => `vec4 l${l} = layer(uSurf, ${l});`).join(' ')} ${places.map((p) => `s.${p.name} = l${Math.floor(p.at[0] / 4)}.${swizzle(p.at)};`).join(' ')} return s; }`;
}
/** Writing one: the statements for all its layers. */
export function surfaceWrites(fields) {
  const { places, layers } = surfaceLayout(fields);
  return [...Array.from({ length: layers }, (_, i) => `O${i} = vec4(0);`), ...places.map((p) => `O${Math.floor(p.at[0] / 4)}.${swizzle(p.at)} = s.${p.name};`)].join(' ');
}
