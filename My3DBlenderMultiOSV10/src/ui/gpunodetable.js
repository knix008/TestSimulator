// The translations themselves: what each shader node says, in GLSL. Each entry gets a writer (gpunodes.js) and the name of the output asked
// for. The `run` functions of core/nodes*.js are the reference, down to their order of operations where that shows.
import { nodeSockets } from '../core/nodes.js';
import { shadeTables } from '../core/gn/mapping.js';
import { MATH_OPS, OLD_VECTOR, VECTOR_OPS } from '../core/nodes-shade.js';
import { MODES, NodeUnsupported, GLSL_LIBRARY, addTranslations, f, v } from './gpunodes.js';
import { GEOMETRY_LIBRARY, CODE_LIBRARY, curveRows, rampPart, rampRows } from './gpunodeparts.js';
import { NOISE_LIBRARY, edgePart, fractalPart, gaborPart, noisePart, spherePart, voronoiPart } from './gpunoise.js';
import { SKY_LIBRARY, atmosphereRows, cloudRows, daylightRows, profileRows } from './gpusky.js';
import { glsl, MIRRORS, WALKS } from './gpusurface.js';
import { translateOSL } from './gpuosl.js';

/** The CPU side's permutation table (core/noise.js), made the same way, twice over. */
export function permutation() {
  const p = Array.from({ length: 256 }, (_, i) => i);
  let s = 12345;
  for (let i = 255; i > 0; i--) { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; const j = s % (i + 1); [p[i], p[j]] = [p[j], p[i]]; }
  return [...p, ...p];
}
/** Lookups of gradient noise as a 256 × 258 picture: perm[perm[x + i] + y + j] for a cell's four columns, then (perm[i], perm[i + 1]) for 512 i. */
export function noiseTables() {
  const perm = permutation();
  const out = new Uint8Array(256 * 258 * 4);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const [a, b] = [perm[x] + y, perm[x + 1] + y];
    out.set([perm[a], perm[a + 1], perm[b], perm[b + 1]], (y * 256 + x) * 4);
  }
  for (let i = 0; i < 512; i++) out.set([perm[i], perm[Math.min(511, i + 1)], 0, 0], (256 * 256 + i) * 4);
  return out;
}

// ─────────────── pieces the translations share
const part = (g, name, make) => { GLSL_LIBRARY[name] ??= make?.() ?? NOISE_LIBRARY[name]; for (const n of GLSL_LIBRARY[name].needs ?? []) part(g, n); g.use(name); return name; };
/** A part of gpunoise.js, with the parts it needs. */
const noise = (g, name) => part(g, name);
const here = (g) => g.vOr('Vector', 'c.position');
const normalIn = (g, name = 'Normal') => { const n = g.vOr(name, null); return n ? `unit(${n})` : 'c.normal'; };
const bent = (g, name = 'Normal') => () => g.vOr(name, null);
const has = (g, name) => nodeSockets(g.node).inputs.some((s) => s.name === name);
const clamped = (x) => `clamp(${x}, 0.0, 1.0)`;
const gray = (x) => v(`vec3(${x})`);
const ZERO = 'vec3(0)';
const only = (g, mode) => { if (g.mode !== mode) throw new NodeUnsupported(g.node.type, `in a ${g.mode.toLowerCase()}`); };
/** Whether the place is a point on a surface or at least somewhere in space. */
const placed = (g) => g.mode !== 'WORLD';

/** The number of a collected layer of values, or −1. `flat`: whether it must be more than a number (a UV map). */
function layerOf(g, name) { const all = Object.keys(g.scene.layers ?? {}); const at = all.indexOf(name); return g.solid ? at : -1; }
const mapOf = (g, name) => { const at = name && name !== 'UVMap' ? layerOf(g, name) : -1; return at >= 0 && g.scene.layers[name].size > 1 ? at : -1; };

/** The tangent of a surface that names none: around an axis of its object. */
const around = (g, axis = 'Z') => { g.use('radial'); return `radialTangent(c, ${'XYZ'.indexOf(axis)})`; };
const strandTangent = (g) => { g.use('infos'); return 'strandOf(c)'; };
const tangentIn = (g) => g.vOr('Tangent', null) ?? (placed(g) ? around(g) : ZERO);
const mirrorsOf = (g, otherwise = 'MULTI_GGX') => { const i = MIRRORS.indexOf(g.val('distribution', otherwise)); return i > 0 ? glsl(i) : null; };

/** A lobe and its settings, left out when its weight is surely nothing. */
const lobe = (g, weight, socket, rest) => (g.off(socket) ? {} : { [weight]: () => clamped(g.f(socket)), ...rest });

const PRINCIPLED = (g) => {
  const walk = WALKS.indexOf(g.val('subsurface_method', 'RANDOM_WALK'));
  return g.surface({
    baseColor: () => g.v('Base Color'), metallic: () => g.f('Metallic'), roughness: () => g.f('Roughness'), ior: () => g.f('IOR'), specular: () => g.f('Specular'), transmission: () => g.f('Transmission'),
    alpha: () => g.f('Alpha'), emission: () => `${g.v('Emission')} * ${g.f('Emission Strength')}`, normal: bent(g), glowBelow: '1.0', mirrors: mirrorsOf(g),
    ...lobe(g, 'coat', 'Coat Weight', { coatRoughness: () => g.f('Coat Roughness'), coatIor: () => g.f('Coat IOR'), coatTint: () => g.v('Coat Tint'), coatNormal: bent(g, 'Coat Normal') }),
    ...lobe(g, 'sheen', 'Sheen Weight', { sheenRoughness: () => g.f('Sheen Roughness'), sheenTint: () => g.v('Sheen Tint') }),
    ...lobe(g, 'subsurface', 'Subsurface Weight', {
      subsurfaceRadius: () => g.v('Subsurface Radius'), subsurfaceScale: () => g.f('Subsurface Scale'), walk: walk > 0 ? glsl(walk) : null, subsurfaceIor: WALKS[walk] === 'RANDOM_WALK_SKIN' ? () => g.f('Subsurface IOR') : null,
      subsurfaceAnisotropy: g.constant('Subsurface Anisotropy') ? () => g.fOr('Subsurface Anisotropy', null) : g.linked('Subsurface Anisotropy') ? () => g.f('Subsurface Anisotropy') : null,
    }),
    ...lobe(g, 'anisotropic', 'Anisotropic', { anisotropicRotation: () => g.f('Anisotropic Rotation'), tangent: () => tangentIn(g) }),
    ...(g.off('Diffuse Roughness') ? {} : { diffuseRoughness: () => `max(0.0, ${g.f('Diffuse Roughness')})` }),
    ...(g.constant('Specular Tint')?.every?.((x) => x === 1) ? {} : { specularTint: () => g.v('Specular Tint') }),
    ...film(g),
  });
};
const film = (g) => (g.off('Thin Film Thickness') ? {} : { thinFilm: () => { const x = g.f('Thin Film Thickness'); return `${x} > 0.1 ? ${x} : 0.0`; }, thinFilmIor: () => g.f('Thin Film IOR') });

const GLOSSY = (g) => {
  const still = g.constant('Anisotropy');
  const a = () => g.once('a', () => g.let('f', `clamp(${g.f('Anisotropy')}, -0.99, 0.99)`).c);
  return g.surface({
    baseColor: () => g.v('Color'), metallic: '1.0', evenMirror: '1.0', roughness: () => g.f('Roughness'), specular: '1.0', mirrors: mirrorsOf(g), normal: bent(g),
    ...(typeof still === 'number' && Math.abs(still) <= 1e-4 ? {} : { stretchBy: () => `abs(${a()}) <= 1e-4 ? 0.0 : ${a()} < 0.0 ? 1.0 / (1.0 + ${a()}) : 1.0 - ${a()}`, anisotropicRotation: () => g.f('Rotation'), tangent: () => tangentIn(g) }),
  });
};
const METALLIC = (g) => {
  const physical = g.val('fresnel_type') === 'PHYSICAL_CONDUCTOR';
  const base = () => g.once('base', () => { if (!physical) return g.v('Base Color'); g.use('conductor'); return g.let('v', `metalAt(${g.v('IOR')}, ${g.v('Extinction')}, 1.0)`).c; });
  return g.surface({
    baseColor: base, metallic: '1.0', roughness: () => g.f('Roughness'), specular: '1.0', mirrors: mirrorsOf(g), normal: bent(g),
    edgeTint: () => (physical ? `min(vec3(1), metalAt(${g.v('IOR')}, ${g.v('Extinction')}, 1.0 / 7.0) / max(vec3(1e-6), ${base()} + (1.0 - ${base()}) * ${glsl((6 / 7) ** 5)}))` : g.v('Edge Tint')),
    ...(physical ? { conductorN: () => `max(vec3(0), ${g.v('IOR')})`, conductorK: () => `max(vec3(0), ${g.v('Extinction')})` } : {}),
    ...lobe(g, 'anisotropic', 'Anisotropy', { anisotropicRotation: () => g.f('Rotation'), tangent: () => tangentIn(g) }),
  });
};
const thickness = (g) => () => { g.use('infos'); return 'strandThick(c)'; };
const HAIR = (g) => g.surface({
  baseColor: () => g.v('Color'), hair: g.val('component') === 'Transmission' ? '2.0' : '1.0', hairTone: () => g.v('Color'), hairOffset: () => g.f('Offset'), hairU: () => `max(0.001, ${g.f('RoughnessU')})`, hairV: () => `max(0.001, ${g.f('RoughnessV')})`,
  tangent: () => g.vOr('Tangent', null) ?? (g.solid ? strandTangent(g) : null), hairThick: g.solid ? thickness(g) : null,
});
const HAIR_PRINCIPLED = (g) => {
  const huang = g.val('model') === 'HUANG';
  const how = g.val('parametrization', 'COLOR');
  g.use('fibre');
  const dice = () => g.once('dice', () => g.fOr('Random', null) ?? (g.solid ? (g.use('infos', 'places'), g.let('f', 'diceOf(c)').c) : '0.5'));
  const wild = () => g.once('wild', () => (g.off('Random Roughness') && !g.linked('Random Roughness') ? '1.0' : g.let('f', `1.0 + 2.0 * (${dice()} - 0.5) * ${g.f('Random Roughness')}`).c));
  const rough = () => g.once('rough', () => g.let('f', clamped(`${g.f('Roughness')} * ${wild()}`)).c);
  const radial = () => (huang ? rough() : g.once('radial', () => g.let('f', clamped(`${g.f('Radial Roughness')} * ${wild()}`)).c));
  const sigma = () => g.once('sigma', () => {
    if (how === 'ABSORPTION') return g.v('Absorption Coefficient');
    if (how === 'COLOR') return g.let('v', `fibreOf(${g.v('Color')}, ${radial()})`).c;
    const amount = g.let('f', `-log(max(1.0 - max(0.0, ${g.f('Melanin')} * (1.0 + 2.0 * (${dice()} - 0.5) * ${g.f('Random Color')})), 1e-4))`).c;
    const red = g.f('Melanin Redness');
    return g.let('v', `${amount} * mix(vec3(0.506, 0.841, 1.653), vec3(0.343, 0.733, 1.924), ${red}) + fibreOf(${g.v('Tint')}, ${radial()})`).c;
  });
  return g.surface({
    hair: '3.0', hairTone: sigma, baseColor: () => `exp(-sqrt(max(vec3(0), ${sigma()})) * fibreWidth(${radial()}))`, hairU: () => `max(0.001, ${rough()})`, hairV: () => `max(0.001, ${radial()})`, hairOffset: () => g.f('Offset'), hairIor: () => g.f('IOR'),
    hairCoat: huang ? null : () => clamped(g.f('Coat')), hairLobes: huang ? () => `vec3(${g.f('Reflection')}, ${g.f('Transmission')}, ${g.f('Secondary Reflection')})` : null, hairAspect: huang ? () => `clamp(${g.f('Aspect Ratio')}, 0.05, 1.0)` : null,
    tangent: g.solid ? () => strandTangent(g) : null, hairThick: g.solid ? thickness(g) : null,
  });
};
const SSS = (g) => {
  const walk = Math.max(0, WALKS.indexOf(g.val('falloff', 'RANDOM_WALK')));
  return g.surface({
    baseColor: () => g.v('Color'), subsurface: '1.0', subsurfaceScale: () => g.f('Scale'), subsurfaceRadius: () => g.v('Radius'), walk: walk ? glsl(walk) : null, normal: bent(g),
    subsurfaceIor: has(g, 'IOR') ? () => g.f('IOR') : null, subsurfaceRoughness: has(g, 'Roughness') ? () => clamped(g.f('Roughness')) : null, subsurfaceAnisotropy: has(g, 'Anisotropy') && (g.linked('Anisotropy') || g.constant('Anisotropy')) ? () => g.f('Anisotropy') : null,
  });
};

// ─────────────── two surfaces, or two media, as one
const leaning = (g, a, b, wa, wb) => { g.use('leaning'); return `leaning(${a}, ${b}, ${wa}, ${wb})`; };
const MIX_SHADER = (g) => {
  const t = g.let('f', clamped(g.f('Fac'))).c;
  if (g.mode === 'VOLUME') {
    const [a, b] = [g.keep(g.m('Shader 1')).c, g.keep(g.m('Shader 2')).c];
    const m = g.let('m', a);
    g.line(`${m.c}.scatter = mix(${a}.scatter, ${b}.scatter, ${t}); ${m.c}.total = mix(${a}.total, ${b}.total, ${t}); ${m.c}.glow = mix(${a}.glow, ${b}.glow, ${t}); ${m.c}.g = ${leaning(g, a, b, `1.0 - ${t}`, t)};`);
    return m;
  }
  const [a, b] = [g.keep(g.s('Shader 1')).c, g.keep(g.s('Shader 2')).c];
  const s = g.let('s', a);
  if (g.solid) { g.bag.either = true; g.line(`if (rnd() < ${t}) ${s.c} = ${b};`); }
  else g.line(`${s.c}.emission = mix(${a}.emission, ${b}.emission, ${t}); ${s.c}.baseColor = mix(${a}.baseColor, ${b}.baseColor, ${t}); ${s.c}.alpha = mix(${a}.alpha, ${b}.alpha, ${t});`);
  return s;
};
const ADD_SHADER = (g) => {
  if (g.mode === 'VOLUME') {
    const [a, b] = [g.keep(g.m('Shader 1')).c, g.keep(g.m('Shader 2')).c];
    const m = g.let('m', a);
    g.line(`${m.c}.scatter += ${b}.scatter; ${m.c}.total += ${b}.total; ${m.c}.glow += ${b}.glow; ${m.c}.g = ${leaning(g, a, b, '1.0', '1.0')};`);
    return m;
  }
  if (!g.linked('Shader 1') || !g.linked('Shader 2')) return g.s(g.linked('Shader 1') ? 'Shader 1' : 'Shader 2');
  const [a, b] = [g.keep(g.s('Shader 1')).c, g.keep(g.s('Shader 2')).c];
  if (!g.solid) { const s = g.let('s', a); g.line(`${s.c}.emission += ${b}.emission; ${s.c}.baseColor += ${b}.baseColor;`); return s; }
  g.use('added');
  g.bag.either = true;
  for (const k of ['weight', 'emission', 'glowing']) g.bag.fields.add(k);
  return g.let('s', `addSurf(${a}, ${b})`);
};
const SHADER_TO_RGB = (g, out) => {
  const s = g.keep(g.s('Shader')).c;
  if (out === 'Alpha') return f(`${s}.alpha`);
  if (g.mode !== 'SURFACE') return v(`${s}.baseColor + ${s}.emission`);
  g.bag.light = true;
  return v(`litBy(c, ${s}) + ${s}.emission`);
};

// ─────────────── media
const medium = (g, scatter, absorb, glow, lean) => {
  only(g, 'VOLUME');
  const m = g.let('m', 'noMed()');
  g.line(`${m.c}.scatter = ${scatter}; ${m.c}.total = ${m.c}.scatter + ${absorb};${glow ? ` ${m.c}.glow = ${glow};` : ''}${lean ? ` ${m.c}.g = ${lean};` : ''}`);
  return m;
};
const VOLUME_PRINCIPLED = (g) => {
  const d = g.let('f', `max(0.0, ${g.f('Density')})`).c;
  const c = g.let('v', clamped(g.v('Color'))).c;
  const glow = g.let('v', `${g.v('Emission Color')} * ${g.f('Emission Strength')}`).c;
  if (!g.off('Blackbody Intensity')) { const hot = g.f('Blackbody Intensity'); g.use('blackbody'); g.line(`if (${hot} > 0.0 && ${g.f('Temperature')} > 0.0) { float T = ${g.f('Temperature')}; ${glow} += max(vec3(0), blackbody(T)) * ${g.v('Blackbody Tint')} * (${glsl((5.670373e-8 * 1e-6) / Math.PI)} * (1.0 - ${hot}) + ${hot} * ${glsl((5.670373e-2) / Math.PI)} * pow(T * 1e-3, 4.0)) * ${hot}; }`); }
  return medium(g, `${d} * ${c}`, `${d} * (1.0 - ${c}) * (1.0 - sqrt(${clamped(g.v('Absorption Color'))}))`, glow, g.f('Anisotropy'));
};

// ─────────────── bumps
const BUMP = (g) => {
  const n = normalIn(g);
  if (!placed(g) || !g.linked('Height')) return v(`unit(${n})`);
  const up = g.let('v', n).c;
  const move = g.sub('Height');
  g.use(g.solid ? 'nudged' : 'moved', 'sides');
  const t = g.let('v', `sideOf(${up})`).c;
  const b = g.let('v', `cross(${up}, ${t})`).c;
  const at = (dir, s, i) => move(g.solid ? `nudged(c, ${dir}, ${s})` : `moved(c, ${dir}, ${s}, ${i})`);
  const slope = (dir, i) => `(${at(dir, '5e-4', i)} - ${at(dir, '-5e-4', i)}) / 1e-3`;
  const k = g.let('f', `${g.f('Strength')} * ${g.val('invert') ? '-' : ''}${g.f('Distance')}`).c;
  return v(`unit(${up} - (${t} * (${slope(t, 0)}) + ${b} * (${slope(b, 1)})) * ${k})`);
};
const NORMAL_MAP = (g) => {
  const space = g.val('space', 'TANGENT');
  const s = g.let('f', g.f('Strength')).c;
  const c = g.let('v', `${g.v('Color')} * 2.0 - 1.0`).c;
  g.use('sides');
  if (space === 'TANGENT') {
    const plain = `unit(c.normal * ${c}.z + ${s} * (sideOf(c.normal) * ${c}.x + cross(c.normal, sideOf(c.normal)) * ${c}.y))`;
    if (!g.val('space') || !g.solid) return v(plain);
    g.use('along');
    const n = g.let('v', plain).c;
    const k = `max(0.0, ${s})`;
    g.line(`{ vec3 t; float w; if (sideways(c, ${mapOf(g, g.val('uv_map'))}, t, w)) ${n} = unit((t * ${c}.x + cross(c.normal, t) * w * ${c}.y) * ${k} + c.normal * (${k} <= 1.0 ? 1.0 + (${c}.z - 1.0) * ${k} : ${c}.z)); }`);
    return v(n);
  }
  if (space.startsWith('BLENDER')) g.line(`${c}.yz = -${c}.yz;`);
  if (space.endsWith('OBJECT')) g.use('places');
  const m = g.let('v', space.endsWith('OBJECT') && g.solid ? `normalOut(c, unit(${c}))` : `unit(${c})`).c;
  g.line(`if (c.backfacing) ${m} = -${m};`);
  return v(`max(0.0, ${s}) == 1.0 ? ${m} : unit(c.normal + (${m} - c.normal) * max(0.0, ${s}))`);
};
const VECTOR_DISPLACEMENT = (g) => {
  const d = g.let('v', `(${g.v('Vector')} - ${g.f('Midlevel')}) * ${g.f('Scale')}`).c;
  const space = g.val('space', 'TANGENT');
  if (space === 'WORLD') return v(d);
  if (space === 'OBJECT') { if (!g.solid) return v(d); g.use('places'); return v(`toWorld(c, ${d}, 0.0)`); }
  g.use('sides');
  const t = g.let('v', 'sideOf(c.normal)').c;
  if (g.solid) { g.use('along'); g.line(`{ vec3 t; float w; if (sideways(c, -1, t, w)) ${t} = t; }`); }
  return v(`${t} * ${d}.x + c.normal * ${d}.y + cross(c.normal, ${t}) * ${d}.z`);
};

// ─────────────── the place
const TEX_COORD = (g, out) => {
  if (g.mode === 'WORLD') { if (out === 'Camera') { g.use('camera'); return v('toCamera(c.normal, 0.0)'); } return v(out === 'UV' || out === 'Window' ? ZERO : 'c.normal'); }
  switch (out) {
    case 'UV': return v('vec3(c.uv, 0.0)');
    case 'Normal': if (!g.solid) return v('c.normal'); g.use('places'); return v('normalIn(c, c.normal)');
    case 'Object': {
      if (!g.solid) return v('c.position');
      g.use('places');
      const other = g.val('object') ? (g.scene.places ?? []).map((p) => p.id).lastIndexOf(g.val('object')) : -1;
      return v(other >= 0 ? `placeRows(${other}, 6, c.position, 1.0)` : 'toLocal(c, c.position, 1.0)');
    }
    case 'Generated': {
      if (!g.solid) return v('c.position');
      g.use('places');
      const at = layerOf(g, '#generated');
      if (at < 0) return v('boxed(c, c.position)');
      g.use('layers');
      return v(`hasLayer(${at}, c) ? layerAt(${at}, c).xyz : boxed(c, c.position)`);
    }
    case 'Camera': if (!g.solid) return v('c.position'); g.use('camera'); return v('toCamera(c.position, 1.0) * vec3(1, 1, -1)');
    case 'Window': return v(g.solid ? 'vec3(c.screen, 0.0)' : ZERO);
    default: return v('c.normal * 2.0 * dot(c.normal, c.view) - c.view');
  }
};
const GEOMETRY_INFO = (g, out) => {
  const world = g.mode === 'WORLD';
  const value = (name, otherwise) => { const at = layerOf(g, name); if (at < 0) return f(otherwise); g.use('layers'); return f(`hasLayer(${at}, c) ? layerAt(${at}, c).x : ${otherwise}`); };
  switch (out) {
    case 'Position': return v(world ? 'c.normal' : 'c.position');
    case 'Normal': return v('c.normal');
    case 'True Normal': if (!g.solid) return v('c.normal'); g.use('corners'); return v('flatNormal(c)');
    case 'Incoming': return v(world ? 'c.normal' : 'c.view');
    case 'Parametric': return v(g.solid ? 'vec3(c.w.xy, 0.0)' : ZERO);
    case 'Backfacing': return f('float(c.backfacing)');
    case 'Pointiness': return value('#pointiness', '0.5');
    case 'Random Per Island': return value('#island', '0.0');
    default: {
      const plain = 'abs(c.normal.x) + abs(c.normal.y) > 1e-6 ? unit(cross(vec3(0, 0, 1), c.normal)) : vec3(1, 0, 0)';
      if (!g.solid) return v(plain);
      const at = layerOf(g, '#generated');
      const t = g.let('v', strandTangent(g)).c;
      if (at >= 0) { g.use('layers'); return v(`${t} != vec3(0) ? ${t} : hasLayer(${at}, c) ? ${around(g)} : ${plain}`); }
      return v(`${t} != vec3(0) ? ${t} : ${plain}`);
    }
  }
};
const OBJECT_DATA = (g, out) => {
  if (!g.solid) return out === 'Location' ? v(ZERO) : out === 'Color' ? v('vec3(1)') : f(out === 'Alpha' ? '1.0' : '0.0');
  g.use('places');
  switch (out) {
    case 'Location': return v('placeOfObject(c, 0).xyz');
    case 'Color': return v('c.place < 0 ? vec3(1) : placeOfObject(c, 1).xyz');
    case 'Alpha': return f('c.place < 0 ? 1.0 : placeOfObject(c, 1).w');
    case 'Object Index': return f('placeOfObject(c, 0).w');
    case 'Random': return f('placeOfObject(c, 2).x');
    default: g.use('materialIndex'); return f('materialIndex(c)');
  }
};
const PARTICLES = { Index: ['f', 0, 'y'], Random: ['f', 2, 'w'], Age: ['f', 0, 'z'], Lifetime: ['f', 0, 'w'], Location: ['v', 1, 'xyz'], Size: ['f', 1, 'w'], Velocity: ['v', 2, 'xyz'], 'Angular Velocity': ['v', 3, 'xyz'], Radius: ['f', 1, 'w'] };
const particle = (g, out) => { const [t, row, at] = PARTICLES[out]; if (!g.solid) return { t, c: t === 'f' ? '0.0' : ZERO }; g.use('infos'); return { t, c: `infoOf(c, 2, ${row}).${at}` }; };
const HAIR_INFO = (g, out) => {
  if (out === 'Tangent Normal') return v('c.normal');
  if (!g.solid) return f('0.0');
  g.use('infos');
  return f({ 'Is Strand': 'infoOf(c, 1, 0).x', Intercept: 'infoOf(c, 1, 0).y', Length: 'infoOf(c, 1, 0).z', Thickness: 'infoOf(c, 1, 0).w', Random: 'infoOf(c, 1, 1).w' }[out]);
};
/** Named values: of a corner, of an object, of the scene. As (colour, alpha); nothing is black and clear. */
const named = (g) => {
  const name = g.val('attribute_name', '');
  const type = g.val('attribute_type', 'GEOMETRY');
  const four = (x) => (Array.isArray(x) ? [x[0] ?? 0, x[1] ?? 0, x[2] ?? 0, x[3] ?? 1] : [0, 1, 2].map(() => Number(x ?? 0) || 0).concat(x == null ? 0 : 1));
  if (type === 'GEOMETRY') return layered(g, name);
  if (type === 'VIEW_LAYER') return { t: 'q', c: g.bag.four(four(g.solid || g.mode === 'WORLD' ? g.scene.props?.[name] : null)) };
  if (!g.solid) return { t: 'q', c: 'vec4(0)' };
  const places = g.scene.places ?? [];
  if (!places.some((p) => p.props?.[name] != null)) return { t: 'q', c: 'vec4(0)' };
  return g.let('q', `c.place < 0 ? vec4(0) : fetch(uData, ${g.bag.table(places.flatMap((p) => four(p.props?.[name])))} + c.place)`);
};
const layered = (g, name) => { const at = layerOf(g, name); if (at < 0) return { t: 'q', c: 'vec4(0)' }; g.use('layers'); return g.let('q', g.scene.layers[name].size === 1 ? `hasLayer(${at}, c) ? vec4(layerAt(${at}, c).xxx, 1) : vec4(0)` : `hasLayer(${at}, c) ? layerAt(${at}, c) : vec4(0)`); };
const ATTRIBUTE = (g, out) => { const q = g.once('q', () => named(g)).c; return out === 'Alpha' ? f(`(${q}).w`) : out === 'Fac' ? f(`((${q}).x + (${q}).y + (${q}).z) / 3.0`) : v(`(${q}).xyz`); };
const TANGENT = (g) => {
  if (!placed(g)) return v(ZERO);
  const radial = around(g, g.val('axis', 'Z'));
  if (g.val('direction_type') !== 'UV_MAP' || !g.solid) return v(radial);
  g.use('along');
  const t = g.let('v', radial).c;
  g.line(`{ vec3 t; float w; if (sideways(c, ${mapOf(g, g.val('uv_map'))}, t, w)) ${t} = unit(cross(c.normal, unit(cross(t, c.normal)))); }`);
  return v(t);
};
const RAYS = { 'Is Camera Ray': 'c.ray.kind == CAMERA', 'Is Shadow Ray': 'c.ray.kind == SHADOW', 'Is Diffuse Ray': 'c.ray.kind == DIFFUSE', 'Is Glossy Ray': 'c.ray.kind == GLOSSY', 'Is Singular Ray': 'c.ray.singular', 'Is Reflection Ray': 'c.ray.kind == DIFFUSE || c.ray.kind == GLOSSY', 'Is Transmission Ray': 'c.ray.kind == TRANSMISSION', 'Is Volume Scatter Ray': 'c.ray.kind == VOLUME' };
const COUNTS = { 'Ray Length': 'c.rayLength', 'Ray Depth': 'c.depth', 'Diffuse Depth': 'c.ray.counts.x', 'Glossy Depth': 'c.ray.counts.y', 'Transparent Depth': 'c.ray.counts.z', 'Transmission Depth': 'c.ray.counts.w' };
const CAMERA_DATA = (g, out) => {
  if (g.solid) { g.use('camera'); const p = g.once('p', () => g.let('v', 'toCamera(c.position, 1.0)').c); return out === 'View Vector' ? v(`unit(${p} * vec3(1, 1, -1))`) : f(out === 'View Distance' ? `length(${p})` : `abs(${p}.z)`); }
  return out === 'View Vector' ? v(g.mode === 'WORLD' ? 'vec3(0, 0, 1)' : 'c.view') : f('c.rayLength');
};
const AMBIENT_OCCLUSION = (g, out) => {
  if (!g.solid) return out === 'AO' ? f('1.0') : v(g.v('Color'));
  const open = g.once('open', () => {
    g.use('occluded');
    g.bag.traces = true;
    const count = Math.max(1, Math.round(g.val('samples', 16)));
    const n = g.let('v', `${g.val('inside') ? '-' : ''}${normalIn(g)}`).c;
    const far = g.let('f', `${g.f('Distance')} == 0.0 ? 1e6 : ${g.f('Distance')}`).c;
    const sum = g.let('f', '0.0').c;
    g.line(`for (int i = 0; i < ${count} * uOnce; i++) if (!occluded(c, ${n}, ${far}, ${Boolean(g.val('only_local'))})) ${sum} += 1.0;`);
    return g.let('f', `${sum} / ${glsl(count)}`).c;
  });
  return out === 'AO' ? f(open) : v(`${g.v('Color')} * ${open}`);
};
const BEVEL = (g) => {
  const n = normalIn(g);
  if (!g.solid || g.off('Radius')) return v(n);
  g.use('around');
  g.bag.traces = true;
  const sum = g.let('v', ZERO).c;
  const r = g.f('Radius');
  g.line(`if (${r} > 0.0) for (int i = 0; i < ${Math.round(g.val('samples', 4))} * uOnce; i++) ${sum} += normalsAround(c, ${r});`);
  return v(`length(${sum}) > 1e-6 ? unit(${sum}) : ${n}`);
};

// ─────────────── textures
const DIMS = { '1D': 1, '2D': 2, '3D': 3, '4D': 4 };
const pointIn = (g, dim) => (dim === '1D' ? g.f('W') : dim === '2D' ? `${here(g)}.xy` : dim === '4D' ? `vec4(${here(g)}, ${g.f('W')})` : here(g));
const kindOf = (n) => ({ 1: 'float', 2: 'vec2', 3: 'vec3', 4: 'vec4' })[n];
/** A name for a point of any number of coordinates. */
const point = (g, n, code) => { const name = g.bag.name('p'); g.line(`${kindOf(n)} ${name} = ${code};`); return name; };
const oldFbm = (g, p) => { g.use('oldNoise'); return `oldFbm(${p}, int(clamp(floor(${g.f('Detail')} + 0.5), 1.0, 8.0)), ${g.f('Roughness')})`; };
const TEX_NOISE = (g, out) => {
  const dim = g.val('noise_dimensions');
  if (!dim) { const p = g.once('p', () => g.let('v', `${here(g)} * ${g.f('Scale')}`).c); const one = g.once('f', () => g.let('f', oldFbm(g, p)).c); return out === 'Fac' ? f(one) : v(`vec3(${one}, ${oldFbm(g, `${p} + vec3(7, 0, 0)`)}, ${oldFbm(g, `${p} + vec3(0, 13, 0)`)})`); }
  const n = DIMS[dim];
  const type = g.val('noise_type', 'FBM');
  noise(g, fractalPart(type, n)); noise(g, noisePart(type, n));
  const p = g.once('p', () => point(g, n, `distort((${pointIn(g, dim)}) * ${g.f('Scale')}, ${g.f('Distortion')}, 0)`));
  const opt = (name, otherwise) => (has(g, name) ? g.f(name) : otherwise);
  const call = (at) => `fractal${type}(${at}, ${g.f('Detail')}, max(0.0, ${g.f('Roughness')}), ${opt('Lacunarity', '2.0')}, ${opt('Offset', '0.0')}, ${opt('Gain', '1.0')}, ${g.val('normalize') !== false})`;
  const one = g.once('f', () => g.let('f', call(p)).c);
  return out === 'Fac' ? f(one) : v(`vec3(${one}, ${call(`farShift(${p}, ${glsl(n)})`)}, ${call(`farShift(${p}, ${glsl(n + 1)})`)})`);
};
const TEX_VORONOI = (g, out) => {
  const dim = g.val('voronoi_dimensions');
  if (!dim) { g.use('oldCells'); const d = g.once('d', () => g.let('f', `oldCells(${here(g)} * ${g.f('Scale')})`).c); return out === 'Distance' ? f(d) : out === 'Color' ? gray(d) : out === 'Position' ? v(ZERO) : f('0.0'); }
  const n = DIMS[dim];
  const feature = g.val('feature', 'F1');
  const opt = (name, otherwise) => (has(g, name) ? g.f(name) : otherwise);
  const nothing = out === 'Color' || out === 'Position' ? v(ZERO) : f('0.0');
  const p = g.once('p', () => point(g, n, pointIn(g, dim)));
  if (feature === 'N_SPHERE_RADIUS') { noise(g, spherePart(n)); return out === 'Radius' ? f(`sphereOf(${p} * ${g.f('Scale')}, ${g.f('Randomness')})`) : nothing; }
  const layers = `${g.f('Detail')}, ${g.f('Roughness')}, ${g.f('Lacunarity')}`;
  if (feature === 'DISTANCE_TO_EDGE') { noise(g, edgePart(n)); return out === 'Distance' ? f(`edges(${p} * ${g.f('Scale')}, ${layers}, ${g.f('Randomness')}, ${Boolean(g.val('normalize'))})`) : nothing; }
  const metric = n === 1 ? 'MANHATTAN' : g.val('distance', 'EUCLIDEAN');
  noise(g, voronoiPart(feature, metric, n));
  const cell = g.once('cell', () => { const name = g.bag.name('cell'); g.line(`Cells${n} ${name} = cells${feature}${metric}(${p}, ${g.f('Scale')}, ${layers}, ${opt('Smoothness', '1.0')}, ${opt('Exponent', '0.5')}, ${g.f('Randomness')}, ${Boolean(g.val('normalize'))});`); return name; });
  switch (out) {
    case 'Distance': return f(`${cell}.distance`);
    case 'Color': return v(`${cell}.tone`);
    case 'Position': return v(n === 1 ? ZERO : n === 2 ? `vec3(${cell}.at, 0.0)` : `${cell}.at.xyz`);
    case 'W': return f(n === 1 ? `${cell}.at` : n === 4 ? `${cell}.at.w` : '0.0');
    default: return nothing;
  }
};
const TEX_WAVE = (g, out) => {
  const one = g.once('f', () => {
    const s = g.f('Scale');
    const type = g.val('wave_type');
    if (!type) {
      const p = g.let('v', `${here(g)} * ${s}`).c;
      const dir = g.val('direction', 'X');
      const n = g.let('f', `PI * (${{ Y: `${p}.y`, Z: `${p}.z`, DIAGONAL: `(${p}.x + ${p}.y + ${p}.z) / 1.5`, RINGS: `length(${p}) * 2.0` }[dir] ?? `${p}.x`})`).c;
      if (!(g.constant('Distortion') === 0)) { g.use('oldNoise'); g.line(`${n} += ${g.f('Distortion')} * (oldFbm(${p}, int(max(1.0, floor(${g.f('Detail')} + 0.5))), 0.5) * 2.0 - 1.0);`); }
      const how = g.val('profile', 'SINE');
      return g.let('f', how === 'SAW' ? `fract(${n} / (2.0 * PI))` : how === 'TRIANGLE' ? `abs(fract(${n} / (2.0 * PI)) * 2.0 - 1.0)` : `0.5 + 0.5 * sin(${n} - PI / 2.0)`).c;
    }
    part(g, 'nudge');
    const p = g.let('v', `nudge(${here(g)} * ${s})`).c;
    const [bands, rings] = [g.val('bands_direction', 'X'), g.val('rings_direction', 'X')];
    const n = g.let('f', type === 'BANDS' ? (bands === 'X' ? `${p}.x * 20.0` : bands === 'Y' ? `${p}.y * 20.0` : bands === 'Z' ? `${p}.z * 20.0` : `(${p}.x + ${p}.y + ${p}.z) * 10.0`) : `length(${p} * vec3(${['X', 'Y', 'Z'].map((k) => (rings === k ? '0' : '1')).join(', ')})) * 20.0`).c;
    g.line(`${n} += ${g.f('Phase Offset')};`);
    if (!(g.constant('Distortion') === 0)) { noise(g, fractalPart('FBM', 3)); g.line(`${n} += ${g.f('Distortion')} * (fractalFBM(${p} * ${g.f('Detail Scale')}, ${g.f('Detail')}, ${g.f('Detail Roughness')}, 2.0, 0.0, 1.0, true) * 2.0 - 1.0);`); }
    const how = g.val('wave_profile', 'SIN');
    return g.let('f', how === 'SIN' ? `0.5 + 0.5 * sin(${n} - PI / 2.0)` : how === 'SAW' ? `fract(${n} / (2.0 * PI))` : `abs(${n} / (2.0 * PI) - floor(${n} / (2.0 * PI) + 0.5)) * 2.0`).c;
  });
  return out === 'Fac' ? f(one) : gray(one);
};
const TEX_MAGIC = (g, out) => {
  const c = g.once('c', () => {
    const [p, s, d] = [here(g), g.f('Scale'), g.f('Distortion')];
    if (g.val('turbulence_depth') === undefined) { const q = g.let('v', `${p} * ${s} * 5.0`).c; return g.let('v', `cos(vec3(sin(${q}.x + ${q}.y + ${q}.z), cos(-${q}.x + ${q}.y - ${q}.z), -cos(-${q}.x - ${q}.y + ${q}.z)) * ${d} * 3.14) * 0.5 + 0.5`).c; }
    part(g, 'magic');
    return g.let('v', `magicAt(${p} * ${s}, ${Math.round(g.val('turbulence_depth'))}, ${d})`).c;
  });
  return out === 'Color' ? v(c) : f(`(${c}.x + ${c}.y + ${c}.z) / 3.0`);
};
const TEX_BRICK = (g, out) => {
  if (g.val('offset_frequency') === undefined) throw new NodeUnsupported('TEX_BRICK', 'as it was before');
  part(g, 'brick');
  const b = g.once('b', () => { const name = g.bag.name('b'); g.line(`vec2 ${name} = brickAt((${here(g)} * ${g.f('Scale')}).xy, ${g.f('Mortar Size')}, ${g.f('Mortar Smooth')}, ${g.f('Bias')}, max(1e-5, ${g.f('Brick Width')}), max(1e-5, ${g.f('Row Height')}), ${g.num(g.val('offset', 0.5))}, ${Math.round(g.val('offset_frequency', 2))}, ${g.num(g.val('squash', 1))}, ${Math.round(g.val('squash_frequency', 2))});`); return name; });
  return out === 'Fac' ? f(`${b}.x`) : v(`mix(mix(${g.v('Color1')}, ${g.v('Color2')}, ${b}.y), ${g.v('Mortar')}, ${b}.x)`);
};
const TEX_CHECKER = (g, out) => { g.use('checker'); const one = g.once('o', () => g.let('f', `float(checkerAt(${here(g)} * ${g.f('Scale')}))`).c); return out === 'Fac' ? f(one) : v(`${one} > 0.5 ? ${g.v('Color1')} : ${g.v('Color2')}`); };
const TEX_GRADIENT = (g, out) => {
  const p = g.let('v', here(g)).c;
  const r = `max(0.999999 - length(${p}), 0.0)`;
  const code = { QUADRATIC: `pow(max(${p}.x, 0.0), 2.0)`, EASING: `smoothstep(0.0, 1.0, ${p}.x)`, DIAGONAL: `(${p}.x + ${p}.y) / 2.0`, RADIAL: `(${p}.x == 0.0 && ${p}.y == 0.0 ? 0.0 : atan(${p}.y, ${p}.x)) / (2.0 * PI) + 0.5`, SPHERICAL: r, QUADRATIC_SPHERE: `${r} * ${r}` }[g.val('gradient_type', 'LINEAR')] ?? `${p}.x`;
  return out === 'Fac' ? f(clamped(code)) : gray(clamped(code));
};
const TEX_WHITE_NOISE = (g, out) => {
  const dim = g.val('noise_dimensions');
  if (!dim) throw new NodeUnsupported('TEX_WHITE_NOISE', 'as it was before');
  noise(g, 'hash');
  // Two unlike roundings of a place give unlike dice.
  g.bag.dice = true;
  const p = g.once('p', () => point(g, DIMS[dim], pointIn(g, dim)));
  return out === 'Color' ? v(`randColor(${p})`) : f(`rand(${p})`);
};
const TEX_GABOR = (g, out) => {
  const flat = g.val('gabor_type', '2D') === '2D';
  noise(g, gaborPart(flat ? 2 : 3));
  const sum = g.once('s', () => { const name = g.bag.name('w'); g.line(`vec2 ${name} = gaborSum((${here(g)} * ${g.f('Scale')})${flat ? '.xy' : ''}, ${g.f('Frequency')}, 1.0 - ${clamped(g.f('Anisotropy'))}, ${flat ? g.f('Orientation') : '0.0'}, ${flat ? 'vec3(1, 0, 0)' : `unit(${g.v('Orientation 3D')})`});`); return name; });
  const spread = flat ? Math.sqrt(1) : Math.sqrt(4 / (4 * Math.SQRT2));
  return f(out === 'Value' ? `${sum}.y / ${glsl(6 * spread)} * 0.5 + 0.5` : out === 'Phase' ? `((${sum} == vec2(0) ? 0.0 : atan(${sum}.y, ${sum}.x)) + PI) / (2.0 * PI)` : `length(${sum}) / ${glsl(6 * spread)}`);
};
const INTERPOLATION = { Closest: 1, Cubic: 2, Smart: 2 };
const EXTENSION = { EXTEND: 1, CLIP: 2, MIRROR: 3 };
/** Looks a picture up: (picture, where) → code, or null without the picture. */
const sampler = (g) => {
  const img = g.bag.image(g.val('image'));
  if (!img) return null;
  const floats = Boolean(g.scene.images[g.val('image')].data);
  g.use(floats ? 'floatPicture' : 'bytePicture');
  return (uv, { interpolation = g.val('interpolation', 'Linear'), extension = g.val('extension', 'REPEAT'), raw = floats || g.val('colorspace') === 'Non-Color' } = {}) => `picture${floats ? 'F' : 'B'}(${img}, ${uv}, ${INTERPOLATION[interpolation] ?? 0}, ${EXTENSION[extension] ?? 0}, ${raw})`;
};
/** Looks a picture of numbered tiles up: the tile that holds the place, magenta where none is. */
const tiledSampler = (g) => {
  const id = g.val('image');
  const tiles = Object.entries(g.scene.images[id].tiles).map(([n, tile]) => ({ place: n - 1001, floats: Boolean(tile?.data), at: tile ? g.bag.image(id, n) : null })).filter((x) => x.at);
  return (uv, { interpolation = g.val('interpolation') || 'Linear', extension = g.val('extension') || 'REPEAT', raw = g.val('colorspace') === 'Non-Color' } = {}) => {
    const p = g.let('v', `vec3(${uv}, 0.0)`).c;
    const place = g.let('v', `trunc(${p})`).c;
    const n = g.let('f', `${place}.x >= 0.0 && ${place}.x < 10.0 && ${place}.y >= 0.0 ? ${place}.x + ${place}.y * 10.0 : -1.0`).c;
    const q = g.let('q', 'vec4(1, 0, 1, 1)').c;
    for (const floats of [false, true]) {
      const mine = tiles.filter((x) => x.floats === floats);
      if (!mine.length) continue;
      g.use(floats ? 'floatPicture' : 'bytePicture');
      const img = g.let('q', mine.reduceRight((rest, x) => `${n} == ${x.place}.0 ? ${x.at} : ${rest}`, 'vec4(-1)')).c;
      g.line(`if (${img}.z > 0.0) ${q} = picture${floats ? 'F' : 'B'}(${img}, ${p}.xy - ${place}.xy, ${INTERPOLATION[interpolation] ?? 0}, ${EXTENSION[extension] ?? 0}, ${floats || raw});`);
    }
    return q;
  };
};
const TEX_IMAGE = (g, out) => {
  const look = sampler(g);
  if (!look) return out === 'Alpha' ? f('1.0') : v('vec3(1, 0, 1)');
  const q = g.once('q', () => {
    const p = g.let('v', g.vOr('Vector', 'vec3(c.uv, 0.0)')).c;
    const how = g.val('projection', 'FLAT');
    // A node from before has the nearest pixel, rows counted from the top.
    const held = g.scene.images[g.val('image')];
    if (!g.val('interpolation') && !held.tiles && !held.data) return g.let('q', look(`fract(${p}.xy)`, { interpolation: 'Closest', extension: 'REPEAT', raw: false })).c;
    if (how === 'BOX') {
      g.use('box', 'places');
      const n = g.let('v', g.solid ? 'normalIn(c, c.normal)' : 'c.normal').c;
      const k = g.let('v', `boxWeights(${n}, ${g.num(g.val('projection_blend', 0))})`).c;
      const sum = g.let('q', 'vec4(0)').c;
      [['x', `vec2(${n}.x < 0.0 ? 1.0 - ${p}.y : ${p}.y, ${p}.z)`], ['y', `vec2(${n}.y > 0.0 ? 1.0 - ${p}.x : ${p}.x, ${p}.z)`], ['z', `vec2(${n}.z > 0.0 ? 1.0 - ${p}.y : ${p}.y, ${p}.x)`]].forEach(([i, uv]) => g.line(`if (${k}.${i} > 0.0) ${sum} += ${look(uv)} * ${k}.${i};`));
      return sum;
    }
    if (how === 'SPHERE' || how === 'TUBE') { g.use('wrapped'); return g.let('q', (held.tiles ? tiledSampler(g) : look)(`wrappedUV(${p} - 0.5, ${how === 'TUBE'})`)).c; }
    return g.let('q', (held.tiles ? tiledSampler(g) : look)(`${p}.xy`)).c;
  });
  return out === 'Alpha' ? f(`${q}.w`) : v(`${q}.xyz`);
};
const TEX_ENVIRONMENT = (g) => {
  const look = sampler(g);
  if (!look) return v('vec3(1, 0, 1)');
  const d = g.let('v', `unit(${g.vOr('Vector', 'c.normal')})`).c;
  if (!g.val('projection')) return v(`${look(`vec2(fract((${d}.x == 0.0 && ${d}.y == 0.0 ? 0.0 : atan(${d}.y, ${d}.x)) / (2.0 * PI) + 0.5), 1.0 - acos(clamp(${d}.z, -1.0, 1.0)) / PI)`, { interpolation: 'Closest', extension: 'EXTEND', raw: false })}.xyz`);
  g.use('sphere');
  return v(`${look(`${g.val('projection') === 'MIRROR_BALL' ? 'ballUV' : 'sphereUV'}(${d})`, { extension: 'REPEAT' })}.xyz`);
};
const TEX_SKY = (g) => {
  const d = g.let('v', `unit(${g.vOr('Vector', 'c.normal')})`).c;
  const type = g.val('sky_type');
  if (!type || type === 'GRADIENT') return v(`${d}.z >= 0.0 ? mix(${g.v('Horizon')}, ${g.v('Zenith')}, pow(${d}.z, 0.6)) : mix(${g.v('Horizon')}, ${g.v('Ground')}, min(1.0, -${d}.z * 4.0))`);
  if (type === 'NISHITA') { g.use('atmosphere'); return v(`atmosphereAt(${g.bag.table(atmosphereRows(g.node.values))}, ${d}, gNoSun)`); }
  g.use('daylight');
  return v(`daylightAt(${g.bag.table(daylightRows(g.node.values))}, ${d})`);
};
const TEX_IES = (g) => {
  const rows = profileRows(g.val('source', ''));
  if (!rows) return f('0.0');
  g.use('profile');
  return f(`profileAt(${g.bag.table(rows)}, unit(${g.vOr('Vector', g.mode === 'LIGHT' ? 'c.normal' : 'vec3(0, 0, -1)')})) * ${g.f('Strength')}`);
};
const TEX_POINT_DENSITY = (g, out) => {
  const cloud = g.solid ? g.scene.clouds?.[g.node.id] : null;
  if (!cloud?.points?.length) return out === 'Color' ? v(ZERO) : f('0.0');
  g.use('cloud');
  const q = g.once('q', () => g.let('q', `cloudAt(${g.bag.table(cloudRows(cloud))}, ${here(g)})`).c);
  return out === 'Color' ? v(`${q}.xyz`) : f(`${q}.w`);
};

// ─────────────── colours
const curve = (g, points, x) => { if (!points.length) return x; g.use('curve'); return `curveAt(${g.bag.table(curveRows(points))}, ${points.length}, ${x})`; };
const [LINE, WIDE] = [[[0, 0], [1, 1]], [[-1, -1], [1, 1]]];
/** A node's curves at `list`, each its own after the one of them all; files from before `extend` go the other way round. */
const curvesOf = (g, names, list, all = null, floor = 0) => {
  const k = g.val('curves', {}); const how = g.node.values?.extend ?? 'OLD'; const line = floor ? WIDE : LINE;
  if (how === 'OLD') return list.map((x, i) => { const y = curve(g, k[names[i]] ?? line, x); return all ? curve(g, k[all] ?? line, y) : y; });
  g.use('curves'); const made = shadeTables(k, names, all, how, floor);
  return list.map((x, i) => `curvesAt(${g.bag.table([made.low, made.span, how === 'HORIZONTAL' ? 0 : 1, 0, ...made.tables[i]])}, ${x})`);
};
const MIXES = {
  MIX: (a, b) => b, DARKEN: (a, b) => `min(${a}, ${b})`, MULTIPLY: (a, b) => `${a} * ${b}`, LIGHTEN: (a, b) => `max(${a}, ${b})`, ADD: (a, b) => `${a} + ${b}`, SOFT_LIGHT: (a, b) => `(1.0 - ${a}) * ${b} * ${a} + ${a} * (1.0 - (1.0 - ${b}) * (1.0 - ${a}))`,
  LINEAR_LIGHT: (a, b) => `${a} + 2.0 * ${b} - 1.0`, DIFFERENCE: (a, b) => `abs(${a} - ${b})`, SUBTRACT: (a, b) => `${a} - ${b}`, DIVIDE: (a, b) => `apart(${a}, ${b}, ${a})`,
};
const blended = (g, mode, a, b, t, hold) => {
  const [x, y] = [g.let('v', a).c, g.let('v', b).c];
  let code;
  if (mode === 'EXCLUSION') code = `max(vec3(0), ${x} + (${y} - 2.0 * ${x} * ${y}) * ${t})`; else if (MIXES[mode]) { g.use('safe'); code = `${x} + (${MIXES[mode](x, y)} - ${x}) * ${t}`; } else { g.use('blends'); code = `blend${mode}(${x}, ${y}, ${t})`; }
  return v(hold ? clamped(code) : code);
};
const MIX = (g) => {
  const type = g.val('data_type', 'FLOAT');
  const hold = g.val('clamp_factor') !== false;
  if (type === 'VECTOR' && g.val('factor_mode') === 'NON_UNIFORM') { const t = g.v('Factor'); const a = g.v('A'); return v(`${a} + (${g.v('B')} - ${a}) * ${hold ? clamped(t) : t}`); }
  const t = g.let('f', hold ? clamped(g.f('Factor')) : g.f('Factor')).c;
  if (type === 'RGBA') return blended(g, g.val('blend_type', 'MIX'), g.v('A'), g.v('B'), t, g.val('clamp_result'));
  if (type === 'VECTOR') return v(`mix(${g.v('A')}, ${g.v('B')}, ${t})`);
  if (type === 'ROTATION') { const [a, b] = ['A', 'B'].map((n) => { const x = g.input(n); if (x?.t !== 'q') throw new NodeUnsupported('MIX', n); return g.keep(x).c; }); g.use('slerp'); return { t: 'q', c: `slerp(${a}, ${b}, ${t})` }; }
  return f(`${g.f('A')} * (1.0 - ${t}) + ${g.f('B')} * ${t}`);
};
const COLOR_RAMP = (g, out) => {
  const q = g.once('q', () => {
    const rows = rampRows(g.node.values);
    if (!rows.length) throw new NodeUnsupported('COLOR_RAMP', 'no stops');
    const mode = g.val('color_mode', 'RGB');
    const name = rampPart(GLSL_LIBRARY, mode, mode === 'RGB' ? g.val('interpolation', 'LINEAR') : g.val('hue_interpolation', 'NEAR'));
    g.use(name);
    return g.let('q', `${name}(${g.bag.table(rows)}, ${rows.length / 8}, ${g.f('Fac')})`).c;
  });
  return out === 'Alpha' ? f(`${q}.w`) : v(`${q}.xyz`);
};
const HUES = { HSV: ['toHSV', 'fromHSV'], HSL: ['toHSL', 'fromHSL'] };

// ─────────────── numbers and vectors
const M = {
  ADD: 'A + B', SUBTRACT: 'A - B', MULTIPLY: 'A * B', DIVIDE: 'apart(A, B, 0.0)', MULTIPLY_ADD: 'A * B + C', POWER: 'power(A, B)', LOGARITHM: 'A > 0.0 && B > 0.0 && B != 1.0 ? log(A) / log(B) : 0.0', SQRT: 'sqrt(max(0.0, A))', INVERSE_SQRT: 'A > 0.0 ? 1.0 / sqrt(A) : 0.0', ABSOLUTE: 'abs(A)', EXPONENT: 'exp(A)',
  MINIMUM: 'min(A, B)', MAXIMUM: 'max(A, B)', LESS_THAN: 'float(A < B)', GREATER_THAN: 'float(A > B)', SIGN: 'sign(A)', COMPARE: 'float(abs(A - B) <= max(C, 1e-5))', SMOOTH_MIN: 'least(A, B, C)', SMOOTH_MAX: '-least(-A, -B, C)',
  ROUND: 'floor(A + 0.5)', FLOOR: 'floor(A)', CEIL: 'ceil(A)', TRUNC: 'trunc(A)', FRACT: 'fract(A)', MODULO: 'rest(A, B)', FLOORED_MODULO: 'A - floor(apart(A, B, 0.0)) * B * float(B != 0.0) - A * float(B == 0.0)', WRAP: 'wrapped(A, B, C)', SNAP: 'floor(apart(A, B, 0.0)) * B', PINGPONG: 'pingpong(A, B)',
  SINE: 'sin(A)', COSINE: 'cos(A)', TANGENT: 'tan(A)', ARCSINE: 'asin(clamp(A, -1.0, 1.0))', ARCCOSINE: 'acos(clamp(A, -1.0, 1.0))', ARCTANGENT: 'atan(A)', ARCTAN2: 'A == 0.0 && B == 0.0 ? 0.0 : atan(A, B)', SINH: 'sinh(A)', COSH: 'cosh(A)', TANH: 'tanh(clamp(A, -20.0, 20.0))', RADIANS: 'radians(A)', DEGREES: 'degrees(A)',
};
const VM = {
  ADD: 'A + B', SUBTRACT: 'A - B', MULTIPLY: 'A * B', DIVIDE: 'apart(A, B, vec3(0))', MULTIPLY_ADD: 'A * B + C', CROSS_PRODUCT: 'cross(A, B)', PROJECT: 'dot(B, B) != 0.0 ? B * (dot(A, B) / dot(B, B)) : vec3(0)', REFLECT: 'A - unit(B) * 2.0 * dot(A, unit(B))', REFRACT: 'refract(A, unit(B), S)', FACEFORWARD: 'dot(C, B) < 0.0 ? A : -A',
  DOT_PRODUCT: 'dot(A, B)', DISTANCE: 'distance(A, B)', LENGTH: 'length(A)', SCALE: 'A * S', NORMALIZE: 'unit(A)', ABSOLUTE: 'abs(A)', POWER: 'vec3(power(A.x, B.x), power(A.y, B.y), power(A.z, B.z))', SIGN: 'sign(A)', MINIMUM: 'min(A, B)', MAXIMUM: 'max(A, B)', FLOOR: 'floor(A)', CEIL: 'ceil(A)', FRACTION: 'fract(A)',
  MODULO: 'vec3(rest(A.x, B.x), rest(A.y, B.y), rest(A.z, B.z))', WRAP: 'vec3(wrapped(A.x, B.x, C.x), wrapped(A.y, B.y, C.y), wrapped(A.z, B.z, C.z))', SNAP: 'floor(apart(A, B, vec3(0))) * B', SINE: 'sin(A)', COSINE: 'cos(A)', TANGENT: 'tan(A)',
};
const fill = (text, names) => text.replace(/\b[ABCS]\b/g, (k) => names[k] ?? k);
const MATH = (g) => {
  const op = MATH_OPS[g.val('operation', 'ADD')] ? g.val('operation', 'ADD') : 'ADD';
  g.use('safe');
  const n = MATH_OPS[op][0];
  const names = Object.fromEntries(['A', 'B', 'C'].slice(0, n).map((k) => [k, g.let('f', g.f(k)).c]));
  const code = fill(M[op], names);
  return f(g.val('use_clamp') ? clamped(code) : code);
};
const VECTOR_MATH = (g, out) => {
  const asked = g.val('operation', 'ADD');
  const op = VECTOR_OPS[OLD_VECTOR[asked] ?? asked] ? OLD_VECTOR[asked] ?? asked : 'ADD';
  const [takes, number] = VECTOR_OPS[op];
  if (Boolean(number) !== (out === 'Value')) return out === 'Value' ? f('0.0') : v(ZERO);
  g.use('safe');
  // Scale used to read its factor from B.
  const old = asked === 'SCALE' && g.val('Scale') === undefined && g.val('B');
  const names = {};
  for (const k of takes) names[k] = k === 'S' ? (old ? `${g.v('B')}.x` : g.f('Scale')) : g.let('v', g.v(k)).c;
  return { t: number ? 'f' : 'v', c: fill(VM[op], names) };
};
const MAP_RANGE = (g) => {
  g.use('ranges');
  const how = { LINEAR: 0, STEPPED: 1, SMOOTHSTEP: 2, SMOOTHERSTEP: 3 }[g.val('interpolation_type', 'LINEAR')] ?? 3;
  const hold = g.val('clamp', 'TRUE') === 'TRUE' || g.val('clamp') === true;
  const names = ['From Min', 'From Max', 'To Min', 'To Max'];
  const wide = g.val('data_type') === 'FLOAT_VECTOR';
  const read = (name) => (wide ? g.v(name) : g.f(name));
  const x = [read(wide ? 'Vector' : 'Value'), ...names.map(read), how === 1 ? read('Steps') : wide ? ZERO : '0.0'].map((c) => g.keep({ t: wide ? 'v' : 'f', c }).c);
  if (!wide) return f(`ranged(${x.join(', ')}, ${how}, ${hold})`);
  return v(`vec3(${['x', 'y', 'z'].map((k) => `ranged(${x.map((c) => (c === ZERO ? '0.0' : `${c}.${k}`)).join(', ')}, ${how}, ${hold})`).join(', ')})`);
};
const MAPPING = (g) => {
  g.use('turns', 'safe');
  const [p, r, s] = [g.v('Vector'), g.v('Rotation'), g.v('Scale')];
  switch (g.val('vector_type', 'POINT')) {
    case 'TEXTURE': return v(`apart(eulerBack(${p} - ${g.v('Location')}, ${r}), ${s}, vec3(0))`);
    case 'VECTOR': return v(`eulerTurn(${p} * ${s}, ${r})`);
    case 'NORMAL': return v(`unit(eulerTurn(apart(${p}, ${s}, vec3(0)), ${r}))`);
    default: return v(`eulerTurn(${p} * ${s}, ${r}) + ${g.v('Location')}`);
  }
};
const VECTOR_ROTATE = (g) => {
  g.use('turns');
  const type = g.val('rotation_type', 'AXIS_ANGLE');
  const [p, c] = [g.v('Vector'), g.v('Center')];
  if (type === 'EULER_XYZ') return v(`${g.val('invert') ? 'eulerBack' : 'eulerTurn'}(${p} - ${c}, ${g.v('Rotation')}) + ${c}`);
  const axis = { X_AXIS: 'vec3(1, 0, 0)', Y_AXIS: 'vec3(0, 1, 0)', Z_AXIS: 'vec3(0, 0, 1)' }[type] ?? `unit(${g.v('Axis')})`;
  return v(`aboutAxis(${p} - ${c}, ${axis}, ${g.val('invert') ? '-' : ''}${g.f('Angle')}) + ${c}`);
};
const VECTOR_TRANSFORM = (g) => {
  const [type, from, to] = [g.val('vector_type', 'VECTOR'), g.val('convert_from', 'WORLD'), g.val('convert_to', 'OBJECT')];
  let p = g.v('Vector');
  if (from === to) return v(p);
  const w = type === 'POINT' ? '1.0' : '0.0';
  const step = (code) => { p = g.let('v', code).c; };
  if (from === 'OBJECT' && g.solid) { g.use('places'); step(type === 'NORMAL' ? `normalOut(c, ${p})` : `toWorld(c, ${p}, ${w})`); } else if (from === 'CAMERA' && (g.solid || g.mode === 'WORLD')) { g.use('camera'); step(`fromCamera(${p} * vec3(1, 1, -1), ${w})`); }
  if (to === 'OBJECT' && g.solid) { g.use('places'); step(type === 'NORMAL' ? `normalIn(c, ${p})` : `toLocal(c, ${p}, ${w})`); } else if (to === 'CAMERA' && (g.solid || g.mode === 'WORLD')) { g.use('camera'); step(`toCamera(${p}, ${w}) * vec3(1, 1, -1)`); }
  return v(type === 'NORMAL' ? `unit(${p})` : p);
};
const facing = (g) => (g.mode === 'WORLD' || (g.mode === 'VOLUME') ? '1.0' : `dot(c.view, ${normalIn(g)})`);

addTranslations({
  BSDF_PRINCIPLED: PRINCIPLED, BSDF_GLOSSY: GLOSSY, BSDF_METALLIC: METALLIC, BSDF_HAIR: HAIR, BSDF_HAIR_PRINCIPLED: HAIR_PRINCIPLED, BSDF_SSS: SSS, MIX_SHADER, ADD_SHADER, SHADER_TO_RGB,
  BSDF_DIFFUSE: (g) => g.surface({ baseColor: () => g.v('Color'), normal: bent(g), ...(g.off('Roughness') ? {} : { diffuseRoughness: () => `max(0.0, ${g.f('Roughness')})` }) }),
  BSDF_GLASS: (g) => g.surface({ baseColor: () => g.v('Color'), throughTint: () => g.v('Color'), reflectTint: () => g.v('Color'), roughness: () => g.f('Roughness'), ior: () => g.f('IOR'), transmission: '1.0', specular: '0.5', mirrors: mirrorsOf(g), normal: bent(g), ...film(g) }),
  BSDF_REFRACTION: (g) => g.surface({ baseColor: () => g.v('Color'), throughTint: () => g.v('Color'), roughness: () => g.f('Roughness'), ior: () => g.f('IOR'), transmission: '1.0', onlyRefract: '1.0', mirrors: mirrorsOf(g, 'BECKMANN'), normal: bent(g) }),
  BSDF_TRANSLUCENT: (g) => g.surface({ baseColor: () => g.v('Color'), translucent: '1.0', normal: bent(g) }),
  BSDF_SHEEN: (g) => g.surface({ sheen: '1.0', sheenTint: () => g.v('Color'), sheenRoughness: () => g.f('Roughness'), velvet: g.val('distribution') === 'ASHIKHMIN' ? '1.0' : null, normal: bent(g) }),
  BSDF_TOON: (g) => g.surface({ baseColor: () => g.v('Color'), toon: g.val('component') === 'GLOSSY' ? '2.0' : '1.0', toonSize: () => `${clamped(g.f('Size'))} * PI / 2.0`, toonSmooth: () => `${clamped(g.f('Smooth'))} * PI / 2.0`, normal: bent(g) }),
  BSDF_RAY_PORTAL: (g) => g.surface({ portal: g.linked('Direction') ? '2.0' : '1.0', portalColor: () => g.v('Color'), portalPosition: () => g.vOr('Position', 'c.position'), portalDirection: () => g.vOr('Direction', null) }),
  BSDF_SPECULAR: (g) => {
    const most = () => g.once('most', () => g.let('f', `max(max(${g.v('Specular')}.x, ${g.v('Specular')}.y), max(${g.v('Specular')}.z, 1e-6))`).c);
    return g.surface({ baseColor: () => g.v('Base Color'), ior: '1.5', roughness: () => g.f('Roughness'), specular: () => `${most()} / 0.08`, specularTint: () => `${g.v('Specular')} / ${most()}`, emission: () => g.v('Emissive Color'), alpha: () => `1.0 - ${clamped(g.f('Transparency'))}`, normal: bent(g), ...lobe(g, 'coat', 'Clear Coat', { coatRoughness: () => g.f('Clear Coat Roughness') }), coatNormal: bent(g, 'Clear Coat Normal') });
  },
  EMISSION: (g) => g.surface({ emission: () => `${g.v('Color')} * ${g.f('Strength')}` }),
  BACKGROUND: (g) => g.surface({ emission: () => `${g.v('Color')} * ${g.f('Strength')}` }),
  TRANSPARENT: (g) => g.surface({ alpha: '0.0', tint: () => g.v('Color') }),
  HOLDOUT: (g) => g.surface({ alpha: '0.0', holdout: '1.0' }),
  VOLUME_PRINCIPLED,
  VOLUME_SCATTER: (g) => medium(g, `max(vec3(0), ${g.v('Color')}) * max(0.0, ${g.f('Density')})`, ZERO, null, has(g, 'Anisotropy') ? g.f('Anisotropy') : null),
  VOLUME_ABSORPTION: (g) => medium(g, ZERO, `max(vec3(0), 1.0 - ${g.v('Color')}) * max(0.0, ${g.f('Density')})`),
  VOLUME_COEFFICIENTS: (g) => medium(g, `max(vec3(0), ${g.v('Scatter Coefficients')})`, `max(vec3(0), ${g.v('Absorption Coefficients')})`, g.v('Emission Coefficients'), has(g, 'Anisotropy') ? g.f('Anisotropy') : null),
  DISPLACEMENT: (g) => v(`unit(${normalIn(g)}) * (${g.f('Height')} - ${g.f('Midlevel')}) * ${g.f('Scale')}`),
  VECTOR_DISPLACEMENT, BUMP, NORMAL_MAP, BEVEL, AMBIENT_OCCLUSION, TEX_COORD, GEOMETRY_INFO, OBJECT_DATA, HAIR_INFO, ATTRIBUTE, TANGENT, CAMERA_DATA,
  NORMAL_VALUE: (g, out) => { const d = g.keep(v(`unit(${g.vec(g.val('direction', [0, 0, 1]))})`)).c; return out === 'Normal' ? v(d) : f(`dot(${d}, unit(${g.v('Normal')}))`); },
  PARTICLE_INFO: particle,
  POINT_INFO: (g, out) => { if (out !== 'Position') return particle(g, out); if (!g.solid) return v('c.position'); g.use('infos'); return v('infoOf(c, 2, 0).x > 0.0 ? infoOf(c, 2, 1).xyz : c.position'); },
  VOLUME_INFO: (g, out) => (out === 'Color' ? v(ZERO) : f('0.0')),
  VERTEX_COLOR: (g, out) => { const q = g.once('q', () => layered(g, g.val('layer_name') || '#color')).c; return out === 'Alpha' ? f(`(${q}).w`) : v(`(${q}).xyz`); },
  UV_MAP: (g) => {
    const name = g.val('uv_map');
    if (!name || !g.solid) return v('vec3(c.uv, 0.0)');
    if (name !== 'UVMap' && layerOf(g, name) < 0) return v('vec3(c.uv, 0.0)');
    g.use('along');
    return v(`vec3(uvFrom(c, ${mapOf(g, name)}), 0.0)`);
  },
  FRESNEL: (g) => { g.use('clear'); const eta = g.let('f', `max(1e-5, ${g.f('IOR')})`).c; return f(`clearShare(${facing(g)}, c.backfacing ? 1.0 / ${eta} : ${eta})`); },
  LAYER_WEIGHT: (g, out) => {
    const cos = g.let('f', `abs(${facing(g)})`).c;
    const b = g.let('f', `clamp(${g.f('Blend')}, 0.0, 1.0 - 1e-5)`).c;
    if (out === 'Fresnel') { g.use('clear'); return f(`clearShare(${cos}, c.backfacing ? max(1.0 - ${b}, 1e-5) : 1.0 / max(1.0 - ${b}, 1e-5))`); }
    g.use('safe');
    return f(`1.0 - (${b} == 0.5 ? ${cos} : power(${cos}, ${b} < 0.5 ? 2.0 * ${b} : 0.5 / (1.0 - ${b})))`);
  },
  LIGHT_PATH: (g, out) => f(RAYS[out] ? `float(${RAYS[out]})` : COUNTS[out]),
  LIGHT_FALLOFF: (g, out) => {
    const r = g.mode === 'WORLD' || g.mode === 'VOLUME' ? '1.0' : 'c.rayLength';
    const s = g.once('s', () => g.let('f', `${g.f('Strength')} * (${g.f('Smooth')} > 0.0 ? ${r} * ${r} / (${g.f('Smooth')} + ${r} * ${r}) : 1.0)`).c);
    return f(out === 'Quadratic' ? s : out === 'Linear' ? `${s} * ${r}` : `${s} * ${r} * ${r}`);
  },
  WIREFRAME: (g) => { if (!g.solid) return f('0.0'); g.use('corners', 'camera'); return f(`float(nearestEdge(c) < ${g.f('Size')}${g.val('use_pixel_size') ? ' * pixelNow() * max(0.0, c.rayLength)' : ''} / 2.0)`); },
  TEX_NOISE, TEX_VORONOI, TEX_WAVE, TEX_MAGIC, TEX_BRICK, TEX_CHECKER, TEX_GRADIENT, TEX_WHITE_NOISE, TEX_GABOR, TEX_IMAGE, TEX_ENVIRONMENT, TEX_SKY, TEX_IES, TEX_POINT_DENSITY,
  MIX_RGB: (g) => blended(g, g.val('blend', 'MIX'), g.v('A'), g.v('B'), g.let('f', clamped(g.f('Fac'))).c, g.val('use_clamp')),
  MIX, COLOR_RAMP,
  INVERT: (g) => { const c = g.v('Color'); return v(`${c} + (1.0 - 2.0 * ${c}) * ${g.f('Fac')}`); },
  HUE_SAT: (g) => { g.use('hsv'); const c = g.v('Color'); const h = g.let('v', `toHSV(${c})`).c; return v(`max(vec3(0), ${c} + (fromHSV(vec3(fract(${h}.x + ${g.f('Hue')} + 0.5), ${clamped(`${h}.y * ${g.f('Saturation')}`)}, ${h}.z * ${g.f('Value')})) - ${c}) * ${g.f('Fac')})`); },
  BRIGHT_CONTRAST: (g) => v(`max(vec3(0), (1.0 + ${g.f('Contrast')}) * ${g.v('Color')} + ${g.f('Bright')} - ${g.f('Contrast')} * 0.5)`),
  GAMMA: (g) => { g.use('safe'); const [c, k] = [g.v('Color'), g.f('Gamma')]; return v(`vec3(power(max(0.0, ${c}.x), ${k}), power(max(0.0, ${c}.y), ${k}), power(max(0.0, ${c}.z), ${k}))`); },
  RGB_CURVES: (g) => { const c = g.v('Color'); return v(`${c} + (vec3(${curvesOf(g, ['R', 'G', 'B'], ['x', 'y', 'z'].map((a) => `${c}.${a}`), 'C').join(', ')}) - ${c}) * ${g.f('Fac')}`); },
  VECTOR_CURVES: (g) => { const c = g.v('Vector'); return v(`${c} + (vec3(${curvesOf(g, ['X', 'Y', 'Z'], ['x', 'y', 'z'].map((a) => `${c}.${a}`), null, -1).join(', ')}) - ${c}) * ${g.f('Fac')}`); },
  FLOAT_CURVE: (g) => { const x = g.f('Value'); return f(`${x} + (${curvesOf(g, ['C'], [x])[0]} - ${x}) * ${g.f('Factor')}`); },
  MATH, VECTOR_MATH, MAP_RANGE, MAPPING, VECTOR_ROTATE, VECTOR_TRANSFORM,
  COMBINE_XYZ: (g) => v(`vec3(${g.f('X')}, ${g.f('Y')}, ${g.f('Z')})`),
  SEPARATE_XYZ: (g, out) => f(`${g.v('Vector')}.${out.toLowerCase()}`),
  COMBINE_COLOR: (g) => { const c = `vec3(${g.f('Red')}, ${g.f('Green')}, ${g.f('Blue')})`; const way = HUES[g.val('mode')]; if (way) g.use(g.val('mode').toLowerCase()); return v(way ? `${way[1]}(${c})` : c); },
  SEPARATE_COLOR: (g, out) => { const way = HUES[g.val('mode')]; const c = g.once('c', () => { if (!way) return g.v('Color'); g.use(g.val('mode').toLowerCase()); return g.let('v', `${way[0]}(${g.v('Color')})`).c; }); return f(`${c}.${{ Red: 'x', Green: 'y', Blue: 'z' }[out]}`); },
  RGB_TO_BW: (g) => f(`lum(${g.v('Color')})`),
  BLACKBODY: (g) => { g.use(g.val('exact') ? 'blackbody' : 'oldBody'); return v(`${g.val('exact') ? 'blackbody' : 'oldBody'}(${g.f('Temperature')})`); },
  WAVELENGTH: (g) => { g.use(g.val('exact') ? 'spectrum' : 'oldWave'); return v(`${g.val('exact') ? 'spectrum' : 'oldWave'}(${g.f('Wavelength')})`); },
  CLAMP: (g) => { const [a, b] = [g.f('Min'), g.f('Max')]; return f(g.val('clamp_type') === 'RANGE' ? `min(max(${a}, ${b}), max(min(${a}, ${b}), ${g.f('Value')}))` : `min(${b}, max(${a}, ${g.f('Value')}))`); },
  SQUEEZE: (g) => f(`1.0 / (1.0 + exp(clamp(-(${g.f('Value')} - ${g.f('Center')}) * ${g.f('Width')}, -80.0, 80.0)))`),
  VALUE: (g) => f(g.num(g.val('value', 0.5))),
  RGB: (g) => v(g.vec(g.val('color', [0.5, 0.5, 0.5]))),
  SCRIPT_OSL: (g, out) => translateOSL(g, out),
}, { ...GEOMETRY_LIBRARY, ...CODE_LIBRARY, ...SKY_LIBRARY, ...NOISE_LIBRARY });
void MODES;
