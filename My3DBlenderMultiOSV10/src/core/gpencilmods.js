// What a drawing's modifiers do with all their settings. One of them works on the strokes of one layer at a time: it takes a list and gives a list. Those
// made before a modifier had them all (no `full` on it) keep their own, shorter ways in gpencil.js.
import { curvePoints, mapped } from './curvemap.js';
import { invert, mulMatrix, mulPoint } from './moddeform.js';
import { blendPlain, blendTurns, envelopeShare } from './constraints.js';
import { LINE_ART_PROPS } from './lineartprops.js';
import { v3 } from './mesh.js';
import { hsvToRgb, rgbToHsv } from './nodes.js';
import { rampAt } from './nodes-shade.js';
import { copyStroke, evenOut, evenly, lengthsOf, merged, mixPoints, needed, offLine, pickPoints, radiusAt, rowsAt, setRadii, strengthAt } from './gpencilstroke.js';
import { Vector3 } from 'three';

// ─────────────── settings
const RISING = '0,0 1,1';
const on = (def = true, more = {}) => ({ def, ...more });
const unit = (def = 1, more = {}) => ({ def, min: 0, max: 1, step: 0.05, ...more });
const real = (def, step = 0.1, more = {}) => ({ def, step, ...more });
const whole = (def, min, max, more = {}) => ({ def, min, max, step: 1, int: true, ...more });
const ANY = { def: null, object: true };
const RAD = Math.PI / 180;

/** Which strokes a modifier works on; every one with `layers` and `materials` has these. */
const LAYERS = {
  layer: { def: '', layer: true, b: 'tree_node_filter' }, invertLayer: on(false, { when: (m) => m.layer, b: 'invert_layer_filter' }),
  useLayerPass: on(false, { b: 'use_layer_pass_filter' }), layerPass: whole(0, 0, 100, { when: (m) => m.useLayerPass, b: 'layer_pass_filter' }), invertLayerPass: on(false, { when: (m) => m.useLayerPass, b: 'invert_layer_pass_filter' }),
};
const MATERIALS = {
  material: { def: null, material: true, b: 'material_filter' }, invertMaterial: on(false, { when: (m) => m.material != null, b: 'invert_material_filter' }),
  useMaterialPass: on(false, { b: 'use_material_pass_filter' }), materialPass: whole(0, 0, 100, { when: (m) => m.useMaterialPass, b: 'material_pass_filter' }), invertMaterialPass: on(false, { when: (m) => m.useMaterialPass, b: 'invert_material_pass_filter' }),
};
const WEIGHTS = { group: { def: '', group: true, b: 'vertex_group_name' }, invertGroup: on(false, { when: (m) => m.group, b: 'invert_vertex_group' }) };
const CURVE = { useCurve: on(false, { b: 'use_custom_curve' }), curve: { def: RISING, curve: true, when: (m) => m.useCurve, b: 'custom_curve' } };
const STROKES = { ...LAYERS, ...MATERIALS };
export const INFLUENCE = { ...STROKES, ...WEIGHTS, ...CURVE };

const DASH_SEGMENT = { name: { def: 'Segment' }, dash: whole(2, 1, 32767), gap: whole(1, 0, 32767), radius: unit(1), opacity: unit(1), material: { def: -1, min: -1, max: 32767, step: 1, int: true, slot: true, b: 'material_index' }, cyclic: on(false, { b: 'use_cyclic' }) };
const TIME_SEGMENT = { name: { def: 'Segment' }, start: whole(1, 0, 32767, { b: 'segment_start' }), end: whole(2, 0, 32767, { b: 'segment_end' }), repeat: whole(1, 1, 32767, { b: 'segment_repeat' }), mode: { def: 'NORMAL', options: ['NORMAL', 'REVERSE', 'PINGPONG'], b: 'segment_mode' } };
export const SEGMENTS = { DASH: DASH_SEGMENT, TIME: TIME_SEGMENT };
/** A hook holds on from where its object is now: its strength falls off around that place. */
export const centreHook = (m) => { if (m.bound?.matrix) [m.centerX, m.centerY, m.centerZ] = m.bound.matrix.slice(12, 15); };
export const newSegment = (type, more = {}) => ({ ...Object.fromEntries(Object.entries(SEGMENTS[type]).map(([k, p]) => [k, p.def])), ...more });

const randomly = { useRandom: on(true, { b: 'use_random' }), seed: whole(1, 0, 10000, { when: (m) => m.useRandom }), randomMode: { def: 'STEP', options: ['STEP', 'KEYFRAME'], when: (m) => m.useRandom, b: 'random_mode' }, stepFrames: whole(4, 1, 100, { when: (m) => m.useRandom && (m.randomMode ?? 'STEP') === 'STEP', b: 'step' }) };
const is = (key, ...values) => ({ when: (m) => values.includes(m[key]) });

/** Type → { props, influence }. `b`: what the same setting is called in the other program. */
export const FULL = {
  THICKNESS: { influence: INFLUENCE, props: { factor: real(1, 0.1, { min: 0, when: (m) => !m.uniform, b: 'thickness_factor' }), uniform: on(false, { b: 'use_uniform_thickness' }), thickness: real(0.02, 0.005, { min: 0, when: (m) => m.uniform }), weightAsFactor: on(false, { when: (m) => m.group, b: 'use_weight_factor' }) } },
  OFFSET: { influence: { ...STROKES, ...WEIGHTS }, props: {
    location: { def: [0, 0, 0] }, rotation: { def: [0, 0, 0], degrees: true }, scale: { def: [0, 0, 0] }, mode: { def: 'RANDOM', options: ['RANDOM', 'LAYER', 'STROKE', 'MATERIAL'], b: 'offset_mode' },
    strokeLocation: { def: [0, 0, 0], b: 'stroke_location' }, strokeRotation: { def: [0, 0, 0], degrees: true, b: 'stroke_rotation' }, strokeScale: { def: [0, 0, 0], b: 'stroke_scale' },
    uniformScale: on(false, { ...is('mode', 'RANDOM'), b: 'use_uniform_random_scale' }), seed: whole(0, 0, 10000, is('mode', 'RANDOM')), strokeStep: whole(1, 1, 500, { ...is('mode', 'LAYER', 'STROKE', 'MATERIAL'), b: 'stroke_step' }), strokeStart: whole(0, 0, 10000, { ...is('mode', 'LAYER', 'STROKE', 'MATERIAL'), b: 'stroke_start_offset' }),
  } },
  NOISE: { influence: INFLUENCE, props: { factor: unit(0.5), strengthFactor: unit(0, { b: 'factor_strength' }), thicknessFactor: unit(0, { b: 'factor_thickness' }), uvFactor: unit(0, { b: 'factor_uvs' }), noiseScale: unit(0, { b: 'noise_scale' }), noiseOffset: real(0, 0.1, { min: 0, max: 100, b: 'noise_offset' }), ...randomly } },
  SMOOTH: { influence: INFLUENCE, props: { factor: unit(1), steps: whole(1, 1, 1000, { b: 'step' }), position: on(true, { b: 'use_edit_position' }), strength: on(false, { b: 'use_edit_strength' }), thickness: on(false, { b: 'use_edit_thickness' }), uv: on(false, { b: 'use_edit_uv' }), keepShape: on(false, { b: 'use_keep_shape' }), smoothEnds: on(false, { b: 'use_smooth_ends' }) } },
  SIMPLIFY: { influence: { ...STROKES, ...WEIGHTS }, props: { mode: { def: 'FIXED', options: ['FIXED', 'ADAPTIVE', 'SAMPLE', 'MERGE'] }, step: whole(1, 1, 50, is('mode', 'FIXED')), tolerance: real(0, 0.005, { min: 0, max: 5, ...is('mode', 'ADAPTIVE'), b: 'factor' }), length: real(0.1, 0.01, { min: 0.005, max: 1, ...is('mode', 'SAMPLE') }), sharp: { def: 0, min: 0, max: 180, step: 5, degrees: true, ...is('mode', 'SAMPLE'), b: 'sharp_threshold' }, distance: real(0.1, 0.01, { min: 0, max: 1, ...is('mode', 'MERGE') }) } },
  SUBDIVIDE: { influence: STROKES, props: { levels: whole(1, 0, 6, { b: 'level' }), subdivisionType: { def: 'CATMULL_CLARK', options: ['CATMULL_CLARK', 'SIMPLE'], b: 'subdivision_type' } } },
  ARRAY: { influence: STROKES, props: {
    count: whole(2, 1, 50), replaceMaterial: { def: 0, min: 0, max: 32767, step: 1, int: true, slot: 1, b: 'replace_material' }, useRelative: on(true, { b: 'use_relative_offset' }), relative: { def: [1, 0, 0], when: (m) => m.useRelative, b: 'relative_offset' }, useConstant: on(false, { b: 'use_constant_offset' }), constant: { def: [0, 0, 0], when: (m) => m.useConstant, b: 'constant_offset' },
    useObject: on(false, { b: 'use_object_offset' }), object: { ...ANY, when: (m) => m.useObject, b: 'offset_object' }, randomLocation: { def: [0, 0, 0], b: 'random_offset' }, randomRotation: { def: [0, 0, 0], degrees: true, b: 'random_rotation' }, randomScale: { def: [0, 0, 0], b: 'random_scale' }, uniformScale: on(false, { b: 'use_uniform_random_scale' }), seed: whole(1, 0, 10000),
  } },
  MIRROR: { influence: STROKES, props: { object: ANY, x: on(true, { b: 'use_axis_x' }), y: on(false, { b: 'use_axis_y' }), z: on(false, { b: 'use_axis_z' }) } },
  BUILD: { influence: STROKES, props: {
    mode: { def: 'SEQUENTIAL', options: ['SEQUENTIAL', 'CONCURRENT', 'ADDITIVE'] }, transition: { def: 'GROW', options: ['GROW', 'SHRINK', 'FADE'] }, align: { def: 'START', options: ['START', 'END'], ...is('mode', 'CONCURRENT'), b: 'concurrent_time_alignment' },
    timeMode: { def: 'FRAMES', options: ['DRAWSPEED', 'FRAMES', 'PERCENTAGE'], b: 'time_mode' }, delay: real(0, 1, { min: 0, max: 200, ...is('timeMode', 'FRAMES'), b: 'start_delay' }), length: real(100, 1, { min: 1, max: 1000, when: (m) => (m.timeMode ?? 'FRAMES') === 'FRAMES' }), speed: { def: 1.2, min: 0, max: 5, step: 0.1, ...is('timeMode', 'DRAWSPEED'), b: 'speed_factor' }, maxGap: { def: 0.5, min: 0, max: 4, step: 0.1, ...is('timeMode', 'DRAWSPEED'), b: 'speed_maxgap' },
    usePercentage: on(false, { b: 'use_percentage', when: () => false }), percentage: unit(0, { ...is('timeMode', 'PERCENTAGE'), b: 'percentage_factor' }), object: ANY,
    useRange: on(false, { b: 'use_restrict_frame_range' }), rangeStart: real(1, 1, { when: (m) => m.useRange, b: 'frame_start' }), rangeEnd: real(125, 1, { when: (m) => m.useRange, b: 'frame_end' }),
    useFading: on(false, { b: 'use_fading' }), fade: unit(0, { when: (m) => m.useFading, b: 'fade_factor' }), fadeThickness: unit(0, { when: (m) => m.useFading, b: 'fade_thickness_strength' }), fadeOpacity: unit(0, { when: (m) => m.useFading, b: 'fade_opacity_strength' }), targetGroup: { def: '', group: true, when: (m) => m.useFading, b: 'target_vertex_group' },
  } },
  TINT: { influence: INFLUENCE, props: { colorMode: { def: 'BOTH', options: ['BOTH', 'STROKE', 'FILL'], b: 'color_mode' }, tintMode: { def: 'UNIFORM', options: ['UNIFORM', 'GRADIENT'], b: 'tint_mode' }, color: { def: [1, 1, 1], color: true, ...is('tintMode', 'UNIFORM') }, ramp: { def: { stops: [{ pos: 0, color: [0, 0, 0], alpha: 1 }, { pos: 1, color: [1, 1, 1], alpha: 1 }], interpolation: 'LINEAR', color_mode: 'RGB' }, ramp: true, ...is('tintMode', 'GRADIENT'), b: 'color_ramp' }, object: { ...ANY, ...is('tintMode', 'GRADIENT') }, radius: real(1, 0.1, { min: 0.001, ...is('tintMode', 'GRADIENT') }), factor: { def: 0.5, min: 0, max: 2, step: 0.05, when: (m) => !m.weightAsFactor }, weightAsFactor: on(false, { when: (m) => m.group, b: 'use_weight_as_factor' }) } },
  LENGTH: { influence: STROKES, props: {
    mode: { def: 'RELATIVE', options: ['RELATIVE', 'ABSOLUTE'] }, startFactor: real(0.1, 0.05, { min: -10, max: 10, ...is('mode', 'RELATIVE'), b: 'start_factor' }), endFactor: real(0.1, 0.05, { min: -10, max: 10, ...is('mode', 'RELATIVE'), b: 'end_factor' }), startLength: real(0.1, 0.05, { min: -100, max: 100, ...is('mode', 'ABSOLUTE'), b: 'start_length' }), endLength: real(0.1, 0.05, { min: -100, max: 100, ...is('mode', 'ABSOLUTE'), b: 'end_length' }),
    overshoot: unit(0.1, { b: 'overshoot_factor' }), randomize: on(false, { b: 'use_random' }), randomStart: real(0, 0.05, { min: -10, max: 10, when: (m) => m.randomize, b: 'random_start_factor' }), randomEnd: real(0, 0.05, { min: -10, max: 10, when: (m) => m.randomize, b: 'random_end_factor' }), randomOffset: real(0, 0.1, { min: 0, max: 100, when: (m) => m.randomize, b: 'random_offset' }), seed: whole(0, 0, 10000, { when: (m) => m.randomize }), stepFrames: whole(4, 1, 100, { when: (m) => m.randomize, b: 'step' }),
    useCurvature: on(true, { b: 'use_curvature' }), density: real(30, 1, { min: 0.1, max: 1000, when: (m) => m.useCurvature, b: 'point_density' }), segmentInfluence: unit(0, { when: (m) => m.useCurvature, b: 'segment_influence' }), maxAngle: { def: 170, min: 0, max: 179.5, step: 5, degrees: true, when: (m) => m.useCurvature, b: 'max_angle' }, invertCurvature: on(false, { when: (m) => m.useCurvature, b: 'invert_curvature' }),
  } },
  DASH: { influence: STROKES, props: { offset: whole(0, undefined, undefined, { b: 'dash_offset' }), segments: { def: [newSegment('DASH')], segments: 'DASH' } } },
  MULTIPLE: { influence: STROKES, props: { duplicates: whole(3, 1, 10), distance: unit(0.1, { step: 0.01 }), offset: real(0, 0.05, { min: -1, max: 1 }), useFade: on(false, { b: 'use_fade' }), fadeThickness: unit(0.5, { when: (m) => m.useFade, b: 'fading_thickness' }), fadeOpacity: unit(0.5, { when: (m) => m.useFade, b: 'fading_opacity' }), fadeCenter: unit(0.5, { when: (m) => m.useFade, b: 'fading_center' }) } },
  TIME: { influence: LAYERS, props: {
    mode: { def: 'NORMAL', options: ['NORMAL', 'REVERSE', 'FIX', 'PINGPONG', 'CHAIN'] }, offset: whole(1, -32768, 32767), scale: { def: 1, min: 0.001, max: 100, step: 0.1, when: (m) => m.mode !== 'FIX', b: 'frame_scale' }, keepLoop: on(true, { when: (m) => m.mode !== 'FIX', b: 'use_keep_loop' }),
    useRange: on(false, { when: (m) => m.mode !== 'FIX' && m.mode !== 'CHAIN', b: 'use_custom_frame_range' }), rangeStart: whole(1, 0, 1048574, { when: (m) => m.useRange && m.mode !== 'FIX' && m.mode !== 'CHAIN', b: 'frame_start' }), rangeEnd: whole(250, 0, 1048574, { when: (m) => m.useRange && m.mode !== 'FIX' && m.mode !== 'CHAIN', b: 'frame_end' }), segments: { def: [newSegment('TIME')], segments: 'TIME', ...is('mode', 'CHAIN') },
  } },
  HUE_SATURATION: { influence: { ...STROKES, ...CURVE }, props: { colorMode: { def: 'BOTH', options: ['BOTH', 'STROKE', 'FILL'], b: 'color_mode' }, hue: unit(0.5, { step: 0.01 }), saturation: { def: 1, min: 0, max: 2, step: 0.05 }, value: { def: 1, min: 0, max: 2, step: 0.05 } } },
  ENVELOPE: { influence: { ...STROKES, ...WEIGHTS }, props: { mode: { def: 'SEGMENTS', options: ['DEFORM', 'SEGMENTS', 'FILLS'] }, spread: whole(10, 1, undefined), skip: whole(0, 0, undefined, is('mode', 'SEGMENTS', 'FILLS')), replaceMaterial: { def: -1, min: -1, max: 32767, step: 1, int: true, slot: true, ...is('mode', 'SEGMENTS', 'FILLS'), b: 'mat_nr' }, thickness: unit(1), strength: unit(1, is('mode', 'SEGMENTS', 'FILLS')) } },
  ARMATURE: { influence: WEIGHTS, props: { object: { def: null, object: 'ARMATURE' }, useVertexGroups: on(true, { b: 'use_vertex_groups' }), useBoneEnvelopes: on(false, { b: 'use_bone_envelopes' }), preserveVolume: on(false, { b: 'use_deform_preserve_volume' }) } },
  LATTICE: { influence: { ...STROKES, ...WEIGHTS }, props: { object: { def: null, object: 'LATTICE' }, strength: unit(1) } },
  HOOK: { influence: { ...STROKES, ...WEIGHTS }, props: {
    object: ANY, bone: { def: '', bone: 'object', rig: true, b: 'subtarget' }, strength: unit(0.5), falloffType: { def: 'SMOOTH', options: ['NONE', 'CURVE', 'SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR', 'CONSTANT'], b: 'falloff_type' }, radius: real(0, 0.1, { min: 0, max: 100, when: (m) => m.falloffType !== 'NONE', b: 'falloff_radius' }), falloffCurve: { def: RISING, curve: true, ...is('falloffType', 'CURVE'), b: 'custom_curve' },
    centerX: real(0), centerY: real(0), centerZ: real(0), falloffUniform: on(false, { b: 'use_falloff_uniform' }),
  } },
  SHRINKWRAP: { influence: { ...STROKES, ...WEIGHTS }, props: {
    mode: { def: 'NEAREST_SURFACE', options: ['NEAREST_SURFACE', 'PROJECT', 'NEAREST_VERTEX', 'TARGET_PROJECT'], b: 'wrap_method' }, wrapMode: { def: 'ON_SURFACE', options: ['ON_SURFACE', 'INSIDE', 'OUTSIDE', 'OUTSIDE_SURFACE', 'ABOVE_SURFACE'], when: (m) => m.mode !== 'NEAREST_VERTEX', b: 'wrap_mode' }, object: { def: null, object: 'MESH', b: 'target' }, offset: real(0.05, 0.01, { min: -100, max: 100 }),
    projectX: on(false, { ...is('mode', 'PROJECT'), b: 'use_project_x' }), projectY: on(false, { ...is('mode', 'PROJECT'), b: 'use_project_y' }), projectZ: on(false, { ...is('mode', 'PROJECT'), b: 'use_project_z' }), positive: on(true, { ...is('mode', 'PROJECT'), b: 'use_positive_direction' }), negative: on(false, { ...is('mode', 'PROJECT'), b: 'use_negative_direction' }), projectLimit: real(0, 0.1, { min: 0, max: 100, ...is('mode', 'PROJECT'), b: 'project_limit' }), subsurfLevels: whole(0, 0, 6, { when: () => false, b: 'subsurf_levels' }),
    cullFace: { def: 'OFF', options: ['OFF', 'FRONT', 'BACK'], ...is('mode', 'PROJECT'), b: 'cull_face' }, invertCull: on(false, { when: (m) => m.mode === 'PROJECT' && m.negative && m.cullFace !== 'OFF', b: 'use_invert_cull' }), auxiliaryTarget: { def: null, object: 'MESH', ...is('mode', 'PROJECT'), b: 'auxiliary_target' }, smoothFactor: unit(0.05, { b: 'smooth_factor' }), smoothSteps: whole(1, 1, 10, { b: 'smooth_step' }),
  } },
  OUTLINE: { influence: STROKES, props: { thickness: whole(1, 1, 1000), keepShape: on(true, { b: 'use_keep_shape' }), subdivision: whole(3, 0, 10), sampleLength: real(0, 0.05, { min: 0, max: 100, b: 'sample_length' }), outlineMaterial: { def: null, material: true, b: 'outline_material' }, object: ANY } },
  OPACITY: { influence: INFLUENCE, props: { colorMode: { def: 'BOTH', options: ['BOTH', 'STROKE', 'FILL', 'HARDNESS'], b: 'color_mode' }, uniform: on(false, { when: (m) => m.colorMode !== 'HARDNESS', b: 'use_uniform_opacity' }), factor: { def: 1, min: 0, max: 2, step: 0.05, when: (m) => m.colorMode !== 'HARDNESS' && !m.weightAsFactor, b: 'color_factor' }, hardness: real(1, 0.05, { min: 0, ...is('colorMode', 'HARDNESS'), b: 'hardness_factor' }), weightAsFactor: on(false, { when: (m) => m.group && m.colorMode !== 'HARDNESS', b: 'use_weight_as_factor' }) } },
  LINEART: { props: LINE_ART_PROPS },
  // These had all of their own from the start; what was missing is who takes part.
  TEXTURE: { influence: STROKES }, WEIGHT_ANGLE: { influence: { ...STROKES, ...WEIGHTS } }, WEIGHT_PROXIMITY: { influence: { ...STROKES, ...WEIGHTS } },
};
/** Gives the first table of modifiers these settings; `old` keeps the first ones. */
export function fullest(table) {
  for (const [type, { props, influence = {} }] of Object.entries(FULL)) { const spec = table[type]; table[type] = { ...spec, old: spec.props, props: { ...(props ?? spec.props), ...influence }, influence: Object.keys(influence) }; }
}

// ─────────────── who takes part
const groupsOver = (data, layer) => { const out = []; for (let name = layer.group; name && !out.includes(name);) { out.push(name); name = (data.layerGroups ?? []).find((g) => g.name === name)?.parent; } return out; };
export { groupsOver };
/** Whether a modifier works on a layer. Its filter names a layer, or a group with all in it. */
export function onLayer(data, layer, m) {
  if (m.layer && !((layer.name === m.layer || groupsOver(data, layer).includes(m.layer)) !== Boolean(m.invertLayer))) return false;
  return !m.useLayerPass || (((layer.pass ?? 0) === (m.layerPass ?? 0)) !== Boolean(m.invertLayerPass));
}
/** Whether it works on a stroke, by what the stroke is drawn with. */
export function onStroke(stroke, m, deform) {
  if (m.material == null && !m.useMaterialPass) return true;
  const mat = deform?.style?.(stroke.material ?? null);
  if (m.material != null && (mat?.id === m.material) === Boolean(m.invertMaterial)) return false;
  return !m.useMaterialPass || (((mat?.pass ?? 0) === (m.materialPass ?? 0)) !== Boolean(m.invertMaterialPass));
}
const hasGroup = (data, name) => (data.groups ?? []).some((g) => (g?.name ?? g) === name) || data.layers.some((l) => l.strokes.some((s) => s.weights?.[name]));

// ─────────────── chance, the same every time
const chance = (a, b = 0, c = 0) => { let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 2147483587 | 0)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); h = Math.imul(h ^ (h >>> 16), 1911520717); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
const seedOf = (m, ctx) => (m.seed ?? 0) + (m.useRandom === false ? 0 : (m.randomMode === 'KEYFRAME' ? ctx.start : Math.floor(ctx.frame / Math.max(1, m.stepFrames ?? 1))) * 7919);

// ─────────────── moves
const spin = (r) => { const [x, y, z] = r.map((a) => a * RAD); const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)]; return [cy * cz, cy * sz, -sy, sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy, cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy]; };
const movement = (at, turn, size) => { const r = spin(turn); return [...[0, 1, 2].flatMap((k) => [r[k * 3] * size[k], r[k * 3 + 1] * size[k], r[k * 3 + 2] * size[k], 0]), ...at, 1]; };
const moved = (stroke, m) => { const s = copyStroke(stroke); s.points = s.points.map((p) => mulPoint(m, p)); if (s.handles) s.handles = s.handles.map((h) => h.map((p) => mulPoint(m, p))); return s; };
const shift = (at) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...at, 1];
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const mix3 = (a, b, t) => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t);
const widen = (s, how) => setRadii(s, s.points.map((_, i) => how(radiusAt(s, i), i)));
const fade = (s, how) => { s.strength = s.points.map((_, i) => how(strengthAt(s, i), i)); s.fading = true; return s; };

/** Which way the stroke runs through each point: the mean of the ways of its two pieces. */
export function waysOf(s) {
  const p = s.points;
  const n = p.length;
  const piece = (i) => { const [a, b] = s.cyclic ? [((i % n) + n) % n, (((i + 1) % n) + n) % n] : [i, i + 1]; return a < 0 || b >= n ? null : v3.norm(v3.sub(p[b], p[a])); };
  return p.map((_, i) => { const [a, b] = [piece(i - 1), piece(i)]; return a && b ? v3.norm(v3.add(a, b)) : a ?? b ?? [1, 0, 0]; });
}
/** The way a stroke's flat side looks. */
export function planeNormal(s) {
  let n = [0, 0, 0];
  const p = s.points;
  for (let i = 0; i < p.length; i++) { const [a, b] = [p[i], p[(i + 1) % p.length]]; n = v3.add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  const l = v3.len(n);
  if (l > 1e-9) return v3.mul(n, 1 / l);
  const d = v3.norm(v3.sub(p[p.length - 1], p[0]));
  return Math.hypot(d[0], d[1]) > 1e-6 ? v3.norm([d[1], -d[0], 0]) : [1, 0, 0];
}

// ─────────────── one by one
const DOES = {
  THICKNESS(s, m, { weight, along }) {
    return widen(s, (r, i) => { const w = weight(i); if (w <= 0) return r; if (m.uniform) return r + (m.thickness * along(i) - r) * w; return m.weightAsFactor ? r * w : r * (1 + (m.factor - 1) * w * along(i)); });
  },
  OFFSET(s, m, { weight, index, count, ctx }) {
    const each = [m.strokeLocation, m.strokeRotation, m.strokeScale];
    let part;
    if (m.mode === 'RANDOM') {
      const r = [0, 1, 2].map((a) => [0, 1, 2].map((k) => chance(ctx.seed + (m.seed ?? 0) * 31, index, a * 3 + (a === 2 && m.uniformScale ? 0 : k)) * 2 - 1));
      part = each.map((v, a) => v.map((x, k) => x * r[a][k]));
    } else {
      const [size, at] = m.mode === 'LAYER' ? [ctx.data.layers.length, ctx.layerIndex] : m.mode === 'MATERIAL' ? [Math.max(1, ctx.slots), s.material ?? 0] : [count, index];
      const step = Math.max(1, m.strokeStep);
      const share = (size - 1 - ((Math.floor(at / step) * step + m.strokeStart * step) % size)) / size;
      part = each.map((v) => v.map((x) => x * share));
    }
    const grow = (w) => 1 + ((m.scale[0] + m.scale[1] + m.scale[2]) / 3) * w;
    const plain = (v) => v.every((x) => !x);
    const own = part.every(plain) ? null : movement(part[0], part[1], part[2].map((x) => 1 + x));
    const whole = [m.location, m.rotation, m.scale].every(plain);
    const was = s.points;
    s.points = was.map((p, i) => {
      let q = own ? mulPoint(own, p) : p;
      const w = weight(i);
      if (!whole && w > 0) q = mulPoint(movement(v3.mul(m.location, w), v3.mul(m.rotation, w), m.scale.map((x) => 1 + x * w)), q);
      return q;
    });
    return widen(s, (r, i) => Math.max(0, r * grow(weight(i))));
  },
  NOISE(s, m, { weight, along, index, ctx }) {
    const seed = seedOf(m, ctx);
    // The pattern runs along the stroke as fast as the scale says; with no scale a stroke moves as one.
    const at = (kind, i) => { const x = i * (m.noiseScale ?? 0) + (m.noiseOffset ?? 0); const k = Math.floor(x); const t = x - k; const r = (j) => chance(seed + kind * 101, index, j); return r(k) + (r(k + 1) - r(k)) * t; };
    const share = (i) => weight(i) * along(i);
    if (m.factor > 0) {
      const n = planeNormal(s);
      const ways = waysOf(s);
      s.points = s.points.map((p, i) => v3.add(p, v3.mul(v3.norm(v3.cross(n, ways[i])), at(1, i) * share(i) * m.factor * 0.1)));
    }
    if (m.thicknessFactor > 0) widen(s, (r, i) => Math.max(0, r * (1 + (at(3, i) * 2 - 1) * share(i) * m.thicknessFactor)));
    if (m.strengthFactor > 0) fade(s, (o, i) => Math.max(0, o * (1 - at(4, i) * share(i) * m.strengthFactor)));
    if (m.uvFactor > 0) s.turns = s.points.map((_, i) => (s.turns?.[i] ?? 0) + (at(5, i) * 2 - 1) * share(i) * m.uvFactor * (Math.PI / 2));
    return s;
  },
  SMOOTH(s, m, { weight, along }) { return smoothed(s, m, (i) => m.factor * weight(i) * along(i)); },
  SIMPLIFY(s, m, { weight }) {
    const n = s.points.length;
    if (n < 2) return s;
    const held = (i) => weight(i) <= 0;
    if (m.mode === 'FIXED') { const every = 2 ** m.step; return pickPoints(s, s.points.map((_, i) => i).filter((i) => i % every === 0 || i === n - 1 || held(i))); }
    if (m.mode === 'ADAPTIVE') { if (!(m.tolerance > 0)) return s; const keep = needed(n, m.tolerance, (a, b, i) => offLine(s.points[i], s.points[a], s.points[b])); const row = s.points.map((_, i) => i).filter((i) => keep[i] || held(i)); if (s.cyclic && row.length > 1 && !held(row.at(-1)) && offLine(s.points[row.at(-1)], s.points[row.at(-1) - 1], s.points[0]) <= m.tolerance) row.pop(); return pickPoints(s, row); }
    if (m.mode === 'MERGE') {
      const groups = merged(s, m.distance, s.points.map((_, i) => !held(i)));
      if (groups.length === n) return s;
      const out = mixPoints(s, groups.map((g) => [g[0], g.at(-1), 0.5]));
      // More than two in a row: their true middle.
      const mean = (g, get) => g.reduce((a, i) => a + get(i), 0) / g.length;
      groups.forEach((g, k) => { if (g.length > 2) out.points[k] = [0, 1, 2].map((c) => mean(g, (i) => s.points[i][c])); });
      if (s.pressure) setRadii(out, groups.map((g) => mean(g, (i) => radiusAt(s, i))));
      if (s.strength) out.strength = groups.map((g) => mean(g, (i) => strengthAt(s, i)));
      return out;
    }
    const count = (points, closed) => Math.floor(lengthsOf(points, closed).at(-1) / Math.max(0.005, m.length)) + 1;
    // As in the reference, the angle for sharp corners is kept with the modifier but has no part in where the new points come.
    return evenly(s, Math.max(2, count(s.points, s.cyclic)));
  },
  SUBDIVIDE(s, m) {
    if (m.subdivisionType === 'SIMPLE') return split(s, m.levels ** 2 + 1);
    let out = s; for (let k = 0; k < m.levels; k++) out = halved(out, true);
    return out;
  },
  LENGTH(s, m, { index, ctx }) {
    if (s.points.length < 2 || s.area) return s;
    const total = lengthsOf(s.points).at(-1);
    let ends = m.mode === 'ABSOLUTE' ? [m.startLength, m.endLength] : [m.startFactor * total, m.endFactor * total];
    if (m.randomize) {
      const seed = (m.seed ?? 0) + Math.floor(ctx.frame / Math.max(1, m.stepFrames)) * 7919;
      const x = (kind) => { const t = index + (m.randomOffset ?? 0); const k = Math.floor(t); const r = (j) => chance(seed, kind, j); return r(k) + (r(k + 1) - r(k)) * (t - k); };
      ends = ends.map((e, k) => e + x(k + 1) * (k ? m.randomEnd : m.randomStart) * (m.mode === 'ABSOLUTE' ? 1 : total));
    }
    return stretched(s, ends, m);
  },
  DASH(s, m, { weight }) {
    const n = s.points.length;
    const list = m.segments?.length ? m.segments : [];
    const period = list.reduce((a, g) => a + g.dash + g.gap, 0);
    if (s.area || !period || !weight) return s;
    const out = [];
    const offset = ((Math.trunc(m.offset ?? 0) % period) + period) % period;
    for (let at = -offset, k = 0; at < n; at += list[k].dash + list[k].gap, k = (k + 1) % list.length) {
      const g = list[k];
      const [a, b] = [Math.max(0, at), at + g.dash];
      const row = [];
      for (let i = a; i < (s.cyclic ? Math.min(b, a + n) : Math.min(b, n)); i++) row.push(i % n);
      if (!row.length) continue;
      const piece = pickPoints(s, row);
      if (g.cyclic) piece.cyclic = true; else delete piece.cyclic;
      if (g.radius !== 1) widen(piece, (r) => r * g.radius);
      if (g.opacity !== 1) fade(piece, (o) => o * g.opacity);
      if (g.material >= 0) piece.material = g.material;
      out.push(piece);
    }
    return out;
  },
  HUE_SATURATION(s, m, { along, ctx }) {
    const turn = (c, w) => { const [h, q, v] = rgbToHsv(c); const x = h + m.hue * w - 0.5; return hsvToRgb([x - Math.floor(x), clamp01(q * m.saturation * w), v * m.value * w]); };
    if (m.colorMode !== 'FILL') paint(s, ctx, (c, i) => turn(c, along(i)));
    if (m.colorMode !== 'STROKE') pour(s, ctx, (c) => turn(c, 1));
    return s;
  },
  TINT(s, m, { weight, along, ctx }) {
    const n = s.points.length;
    const force = (f) => f > 1 && fade(s, (o) => clamp01(o + f - 1));
    if (m.tintMode === 'GRADIENT') {
      const there = m.object == null ? null : ctx.deform?.space?.(m.object);
      const back = there && invert(there);
      if (!back) return s;
      const look = (p) => rampAt(m.ramp, clamp01(v3.len(mulPoint(back, p)) / Math.max(1e-6, m.radius)), { rgbToHsv, hsvToRgb });
      const f = m.weightAsFactor ? 1 : m.factor;
      const places = s.points;
      const base = (c, p) => { const r = look(p); return mix3(c, r, r[3] * f); };
      if (m.colorMode !== 'FILL') { paint(s, ctx, (c, i) => base(c, places[i])); s.colors = s.colors.map((c, i) => [c[0], c[1], c[2], f * weight(i) * along(i)]); force(f); }
      if (m.colorMode !== 'STROKE') { pour(s, ctx, (c) => base(c, places[0])); s.fillTint[3] = f * weight(0); }
      return s;
    }
    const f = (i) => (m.weightAsFactor ? weight(i) : m.factor * weight(i)) * along(i);
    if (m.colorMode !== 'FILL') { paint(s, ctx, (c, i) => mix3(c, m.color, f(i))); force(m.weightAsFactor ? 1 : m.factor); }
    if (m.colorMode !== 'STROKE' && n) pour(s, ctx, (c) => mix3(c, m.color, m.weightAsFactor ? weight(0) : m.factor * weight(0)));
    return s;
  },
  OPACITY(s, m, { weight, along }) {
    if (m.colorMode === 'HARDNESS') { s.softness = clamp01(1 - (1 - (s.softness ?? 0)) * m.hardness); return s; }
    if (m.colorMode !== 'FILL') fade(s, (o, i) => { const w = weight(i); if (w <= 0) return o; if (m.weightAsFactor) return w; return m.uniform ? clamp01(m.factor * along(i)) : clamp01(o + (m.factor * along(i) - 1) * w); });
    if (m.colorMode !== 'STROKE' && weight(0) > 0) s.fillOpacity = clamp01(m.weightAsFactor ? weight(0) : m.factor);
    return s;
  },
  OUTLINE(s, m, { ctx }) { return s.area || s.points.length < 2 ? s : outlineOf(s, m, ctx); },
  TEXTURE(s, m) {
    if (m.mode !== 'FILL') { s.uv = { fit: m.fitMethod === 'FIT_STROKE', offset: m.uvOffset, scale: m.uvScale }; s.turn = (s.turn ?? 0) + m.alignmentRotation * RAD; }
    if (m.mode !== 'STROKE') s.fillUv = { rotation: m.fillRotation * RAD, offset: m.fillOffset, scale: m.fillScale };
    return s;
  },
};

/** A stroke's colours changed, each point's own or the one it is drawn with. */
function paint(s, ctx, how) {
  const plain = ctx.strokeColor(s);
  s.colors = s.points.map((_, i) => { const c = s.colors?.[i]; const own = c && c[3] > 0; return [...how(own ? c.slice(0, 3) : plain, i), own ? c[3] : 1]; });
}
const pour = (s, ctx, how) => { const c = s.fillTint; const own = c && c[3] > 0; s.fillTint = [...how(own ? c.slice(0, 3) : ctx.fillColor(s)), own ? c[3] : 1]; };

export function smoothed(s, m, share) {
  if (s.points.length < 3) return s;
  const how = { ends: Boolean(m.smoothEnds), keep: Boolean(m.keepShape), closed: Boolean(s.cyclic) };
  if (m.position !== false) s.points = evenOut(s.points, m.steps, share, how);
  if (m.thickness) setRadii(s, evenOut(s.points.map((_, i) => radiusAt(s, i)), m.steps, share, { ...how, keep: false }));
  if (m.strength) fade(s, ((list) => (_, i) => list[i])(evenOut(s.points.map((_, i) => strengthAt(s, i)), m.steps, share, { ...how, keep: false })));
  if (m.uv && s.turns) s.turns = evenOut(s.turns, m.steps, share, { ...how, keep: false });
  return s;
}

/** Every piece cut into as many. */
export function split(s, pieces) {
  const n = s.points.length;
  if (n < 2 || pieces < 2) return s;
  const rows = [];
  for (let i = 0; i < n; i++) { rows.push([i, i, 0]); if (i + 1 < n || s.cyclic) for (let k = 1; k < pieces; k++) rows.push([i, (i + 1) % n, k / pieces]); }
  return mixPoints(s, rows);
}
/** Twice as many pieces; `round` pulls the points that were there towards their neighbours. */
export function halved(s, round) {
  const n = s.points.length;
  if (n < 2) return s;
  const rows = [];
  for (let i = 0; i < n; i++) { rows.push([i, i, 0]); if (i + 1 < n || s.cyclic) rows.push([i, (i + 1) % n, 0.5]); }
  const out = mixPoints(s, rows);
  if (round) {
    const p = out.points;
    const count = p.length;
    out.points = p.map((x, i) => (i % 2 || (!s.cyclic && (i === 0 || i === count - 1)) ? x : v3.add(v3.mul(x, 0.5), v3.mul(v3.add(p[(i + count - 1) % count], p[(i + 1) % count]), 0.25))));
  }
  return out;
}

// ─────────────── longer and shorter

const turnAbout = (v, axis, a) => v3.add(v3.add(v3.mul(v, Math.cos(a)), v3.mul(v3.cross(axis, v), Math.sin(a))), v3.mul(axis, v3.dot(axis, v) * (1 - Math.cos(a))));
/** New places past the end of a line, `length` further: straight on, or bending the way its last part does. `points` runs towards the end. */
function beyond(points, length, m) {
  const n = points.length;
  const back = (i) => points[n - 1 - i];
  const used = Math.max(1, (n - 1) * m.overshoot);
  if (!m.useCurvature) {
    const k = Math.min(n - 2, Math.floor(used - 1e-9));
    const from = mix3(back(k), back(k + 1), used - k);
    return { end: v3.add(back(0), v3.mul(v3.norm(v3.sub(back(0), from)), length)) };
  }
  let sum = [0, 0, 0];
  let run = 0;
  const influence = m.segmentInfluence ?? 0;
  // Of the farthest corner only as much counts as the reach goes into it.
  const reach = Math.max(1, (n - 2) * m.overshoot);
  for (let i = 1; i <= Math.min(n - 2, Math.ceil(reach - 1e-9)); i++) {
    const part = Math.min(1, reach - i + 1);
    const [a, b] = [v3.sub(back(i - 1), back(i)), v3.sub(back(i), back(i + 1))];
    const [la, lb] = [v3.len(a), v3.len(b)];
    if (la < 1e-9 || lb < 1e-9) continue;
    const [p, q] = [v3.mul(b, 1 / lb), v3.mul(a, 1 / la)];
    const bend = part * Math.acos(Math.max(-1, Math.min(1, v3.dot(p, q))));
    const size = (la + lb) / 2;
    run += part * size * size ** influence;
    if (bend > m.maxAngle * RAD) continue;
    const axis = v3.cross(p, q);
    const l = v3.len(axis);
    if (l > 1e-9) sum = v3.add(sum, v3.mul(axis, (bend * (size * part) ** influence) / l));
  }
  const bend = run > 0 ? v3.len(sum) / run : 0;
  const axis = bend > 1e-9 ? v3.norm(sum) : [0, 0, 1];
  const count = Math.max(1, Math.ceil(length * m.density));
  const step = length / count;
  const last = v3.sub(back(0), back(1));
  const sign = m.invertCurvature ? -1 : 1;
  const lead = v3.len(last) / 2 + (step / 2 - v3.len(last) / 2) * influence;
  const heading = (at) => turnAbout(v3.norm(last), axis, sign * bend * (lead + at));
  const out = [];
  for (let k = 1, p = back(0); k <= count; k++) { const a = (bend * step) / 2; p = v3.add(p, v3.mul(heading(step * (k - 0.5)), step * (a > 1e-6 ? Math.sin(a) / a : 1))); out.push(p); }
  return { more: out };
}
/** A stroke's two ends taken further out, or drawn back where a length is below nothing. Empty when nothing is left. */
export function stretched(s, [start, end], m) {
  const p = s.points;
  const rows = p.map((_, i) => [i, i, 0]);
  const places = p.map((x) => x);
  // Without curvature an end that is drawn back first moves back along the way it runs, and is then cut by the lengths the line had before.
  const extra = [];
  [start, end].forEach((length, k) => {
    // The second end looks back at a start that has moved already.
    const now = extra[0]?.end ? [extra[0].end, ...p.slice(1)] : p;
    extra.push(length > 0 || (length < 0 && !m.useCurvature) ? beyond(k ? now : [...p].reverse(), length, m) : null);
  });
  const total = lengthsOf(p).at(-1);
  const moved = p.map((x, i) => (extra[1]?.end && end < 0 && i === p.length - 1 ? extra[1].end : extra[0]?.end && start < 0 && i === 0 ? extra[0].end : null));
  if (extra[1]?.end && end > 0) places[p.length - 1] = extra[1].end;
  if (extra[0]?.end && start > 0) places[0] = extra[0].end;
  if (extra[1]?.more) for (const x of extra[1].more) { places.push(x); rows.push([p.length - 1, p.length - 1, 0]); }
  if (extra[0]?.more) for (const x of extra[0].more) { places.unshift(x); rows.unshift([0, 0, 0]); }
  if (extra[1]?.more) for (const _ of extra[1].more) moved.push(null);
  if (extra[0]?.more) for (const _ of extra[0].more) moved.unshift(null);
  let out = extra[0] || extra[1] ? { ...mixPoints(s, rows), points: places } : s;
  let [a, b] = [Math.max(0, -start), Math.max(0, -end)];
  if (!a && !b) return out;
  const now = lengthsOf(out.points);
  const whole = extra[0] || extra[1] ? now.at(-1) : total;
  // A share is one of what the line is by then, when it grew with its bend.
  if (m.mode !== 'ABSOLUTE' && m.useCurvature && total > 0) [a, b] = [(a * whole) / total, (b * whole) / total];
  if (a + b > whole + 1e-6) return [];
  const [from, to] = [a, whole - b];
  if (to - from < 1e-6) { const row = rowsAt(out.points, [from]); out = mixPoints({ ...out, points: out.points.map((x, i) => moved[i] ?? x) }, row); delete out.cyclic; return out; }
  const inner = now.map((x, i) => [x, i]).filter(([x]) => x > from + 1e-9 && x < to - 1e-9).map(([, i]) => [i, i, 0]);
  const ends = rowsAt(out.points, [from, to]);
  if (moved.some(Boolean)) out = { ...out, points: out.points.map((x, i) => moved[i] ?? x) };
  out = mixPoints(out, [ends[0], ...inner, ends[1]]);
  delete out.cyclic;
  return out;
}

// ─────────────── the line around a stroke
/** What a stroke covers as seen, as a closed line: along one side, round the end, back along the other. */
export function outlineOf(s, m, ctx) {
  const viewer = ctx.deform?.viewer ?? null;
  const plane = planeNormal(s);
  const toEye = viewer ? (viewer.back ?? viewer.way ?? v3.cross(viewer.right, viewer.up)) : plane;
  const n = v3.norm(toEye);
  const right = viewer?.right ?? v3.norm(Math.abs(n[2]) < 0.9 ? v3.cross([0, 0, 1], n) : v3.cross([0, 1, 0], n));
  const up = v3.cross(n, right);
  const flat = (v) => [v3.dot(v, right), v3.dot(v, up)];
  const src = s.cyclic ? pickPoints(s, [...s.points.keys(), 0]) : s;
  const p = src.points;
  const line = m.line ?? m.thickness * 0.0005;
  const off = m.offset ?? (m.keepShape ? -line : 0);
  const radius = (i) => Math.max(0, radiusAt(src, i) * ctx.size + off);
  const round = 2 ** (m.subdivision + 1) + 1;
  const ways = p.slice(1).map((q, i) => { const [x, y] = flat(v3.sub(q, p[i])); return Math.atan2(y, x); });
  const spots = [];
  const spot = (i, a, r = radius(i)) => spots.push([i, v3.add(p[i], v3.add(v3.mul(right, Math.cos(a) * r), v3.mul(up, Math.sin(a) * r)))]);
  const cap = (i, from, shape, n = round) => { if (m.caps && shape !== 'ROUND') { spot(i, from); spot(i, from + Math.PI); } else for (let j = 0; j < n; j++) spot(i, from + (j * Math.PI) / (n - 1)); };
  const wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  const side = (list, over) => {
    for (const i of list) {
      const [a, b] = over ? [ways[i] + Math.PI, ways[i - 1] + Math.PI] : [ways[i - 1], ways[i]];
      const bend = wrap(b - a);
      // On the outside of a bend the line goes round it; inside, its two sides meet.
      const count = radius(i) > 0 || !m.caps ? Math.max(1, Math.floor((bend * round) / Math.PI)) : 1;
      if (bend < 0) spot(i, a + bend / 2 - Math.PI / 2, radius(i) / Math.max(0.01, Math.cos(bend / 2)));
      else for (let j = 0; j < count; j++) spot(i, a - Math.PI / 2 + (count > 1 ? (bend * j) / (count - 1) : 0));
    }
  };
  const inner = Array.from({ length: Math.max(0, p.length - 2) }, (_, i) => i + 1);
  cap(0, ways[0] + Math.PI / 2, src.startCap);
  side(inner, false);
  cap(p.length - 1, ways.at(-1) - Math.PI / 2, src.endCap);
  side(inner.reverse(), true);
  let out = pickPoints(src, spots.map(([i]) => i));
  out.points = spots.map(([, q]) => q);
  for (const key of ['handles', 'ht', 'kind', 'nw', 'order', 'knots', 'fillUv']) delete out[key];
  out.cyclic = true;
  const at = m.object == null ? null : ctx.deform?.space?.(m.object);
  if (at) { let [best, k] = [Infinity, 0]; out.points.forEach((q, i) => { const d = v3.dist(q, [at[12], at[13], at[14]]); if (d < best) { best = d; k = i; } }); if (k) out = pickPoints(out, out.points.map((_, i) => (i + k) % out.points.length)); }
  if (m.sampleLength > 0) out = evenly(out, Math.max(3, Math.floor(lengthsOf(out.points, true).at(-1) / m.sampleLength) + 1));
  setRadii(out, out.points.map(() => line / (ctx.size || 1)));
  const slot = m.outlineMaterial == null ? -1 : ctx.deform?.slot?.(m.outlineMaterial) ?? -1;
  if (slot >= 0) out.material = slot;
  return out;
}

// ─────────────── all strokes of a layer at once
const ALL = {
  ARRAY(list, m, ctx) {
    let step = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const go = [0, 0, 0];
    if (m.useRelative) {
      const [lo, hi] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
      for (const s of ctx.whole) s.points.forEach((p, i) => { const r = radiusAt(s, i); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - r); hi[k] = Math.max(hi[k], p[k] + r); } });
      m.relative.forEach((x, k) => { if (x) go[k] += x * Math.max(0, hi[k] - lo[k]); });
    }
    const there = m.useObject && m.object != null ? ctx.deform?.space?.(m.object) : null;
    const fixed = m.useConstant ? m.constant : [0, 0, 0];
    step = there ? mulMatrix(shift(fixed), there) : shift(v3.add(go, fixed));
    const copies = [];
    let at = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const random = [m.randomLocation, m.randomRotation, m.randomScale].some((v) => v.some(Boolean));
    for (let n = 1; n < m.count; n++) {
      const was = at;
      at = mulMatrix(at, step);
      // Next to an object the other offsets add up from copy to copy, as they do in the reference: the fixed one draws on how far the copy before it
      // went (by the first share of the size), the one by size grows by itself.
      if (there) for (let k = 0; k < 3; k++) at[12 + k] += go[k] * n + (m.useConstant ? was[12 + k] * m.relative[0] : 0);
      let now = at;
      if (random) {
        const r = (a, k) => chance((m.seed ?? 0) * 31 + ctx.seed, n, a * 3 + (a === 2 && m.uniformScale ? 0 : k)) * 2 - 1;
        now = mulMatrix(now, movement(m.randomLocation.map((x, k) => x * r(0, k)), m.randomRotation.map((x, k) => x * r(1, k)), m.randomScale.map((x, k) => 1 + x * r(2, k))));
      }
      for (const s of list) { const c = moved(s, now); if (m.replaceMaterial > 0) c.material = m.replaceMaterial - 1; copies.push(c); }
    }
    return [...list, ...copies];
  },
  MIRROR(list, m, ctx) {
    const there = m.object == null ? null : ctx.deform?.space?.(m.object);
    const back = there && invert(there);
    const copies = [];
    for (let x = 0; x <= Number(m.x); x++) for (let y = 0; y <= Number(m.y); y++) for (let z = 0; z <= Number(m.z); z++) {
      if (!x && !y && !z) continue;
      let flip = [x ? -1 : 1, 0, 0, 0, 0, y ? -1 : 1, 0, 0, 0, 0, z ? -1 : 1, 0, 0, 0, 0, 1];
      if (back) flip = mulMatrix(mulMatrix(there, flip), back);
      for (const s of list) copies.push(moved(s, flip));
    }
    return [...list, ...copies];
  },
  MULTIPLE(list, m) {
    if (m.duplicates < 2) return list;
    const out = Array.from({ length: m.duplicates }, () => []);
    const aside = Math.sqrt(3) * Math.abs(m.offset) * Math.sign(m.offset) * 2 * m.distance;
    for (const s of list) {
      if (s.area) { out[0].push(s); continue; }
      const n = planeNormal(s);
      const across = waysOf(s).map((w) => v3.cross(n, w));
      for (let k = 0; k < m.duplicates; k++) {
        const t = 1 - k / (m.duplicates - 1);
        const c = copyStroke(s);
        const by = aside + m.distance * (2 * t - 1);
        c.points = s.points.map((p, i) => v3.add(p, v3.mul(across[i], -by)));
        if (m.useFade) { const away = Math.abs(t - m.fadeCenter); widen(c, (r) => r * (1 - m.fadeThickness * away)); fade(c, (o) => o * (1 - m.fadeOpacity * away)); }
        out[k].push(c);
      }
    }
    return out.flat();
  },
  ENVELOPE(list, m, ctx) {
    if (m.mode === 'DEFORM') return list.map((s, i) => (s.area ? s : enveloped(s, m, ctx.weightOf(s, i))));
    const made = [];
    for (const s of list) {
      if (s.area) { if (m.mode === 'FILLS') made.push(s); continue; }
      const n = s.points.length;
      const reach = s.cyclic ? Math.min(m.spread, Math.floor(n / 2)) : m.spread;
      const at = (i) => (s.cyclic ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
      const skip = m.skip ?? 0;
      for (let i = -reach; i < n - 1; i += skip + 1) {
        const row = [];
        if (m.mode === 'SEGMENTS') row.push(at(i), at(i + reach));
        else { for (let k = skip + 1; k >= 0; k--) row.push(at(i + k)); for (let k = skip + 1; k >= 0; k--) row.push(at(i + reach + k)); }
        const c = pickPoints(s, row);
        delete c.cyclic;
        widen(c, (r) => r * m.thickness);
        fade(c, (o) => o * m.strength);
        if (m.replaceMaterial >= 0) c.material = m.replaceMaterial;
        made.push(c);
      }
    }
    // With the chords among them no stroke is closed.
    if (m.mode === 'SEGMENTS') for (const s of list) delete s.cyclic;
    return m.mode === 'SEGMENTS' ? [...list, ...made] : made;
  },
  BUILD(list, m, ctx) { return built(list, m, ctx); },
  ARMATURE(list, m, ctx) {
    const bones = m.object == null ? null : ctx.deform?.rig?.(m.object);
    if (!bones?.length) return list;
    const byName = new Map(bones.map((b) => [b.name, b]));
    const p = new Vector3();
    return list.map((s) => {
      const groups = m.useVertexGroups === false ? [] : Object.entries(s.weights ?? {}).filter(([name]) => byName.has(name));
      const was = s.points;
      s.points = was.map((x, i) => {
        p.set(x[0], x[1], x[2]);
        let pulls = groups.map(([name, w]) => ({ ...byName.get(name), weight: w[i] ?? 0 })).filter((b) => b.weight > 0);
        if (!pulls.length && m.useBoneEnvelopes) pulls = bones.map((b) => ({ ...b, weight: envelopeShare(p.clone().applyMatrix4(b.toRig).toArray(), b) * (b.envelope?.weight ?? 1) })).filter((b) => b.weight > 0);
        const total = pulls.reduce((a, b) => a + b.weight, 0);
        return total > 0 ? place((m.preserveVolume ? blendTurns : blendPlain)(pulls, total, p), x) : x;
      });
      return s;
    });
  },
  SHRINKWRAP(list, m, ctx) {
    // Strokes have no way they face: a projection needs to be told one.
    const was = list.map((s) => s.points);
    const out = m.mode === 'PROJECT' && !m.projectX && !m.projectY && !m.projectZ ? list : byOther(list, m, ctx);
    out.forEach((s, k) => { const { weight } = ctx.weightOf(s); s.points = s.points.map((p, i) => mix3(was[k][i], p, weight(i))); });
    if (!(m.smoothFactor > 0) || m.object == null || !ctx.deform) return out;
    return out.map((s, k) => { const w = ctx.weightOf(s, k); return smoothed(s, { steps: m.smoothSteps, smoothEnds: false, keepShape: true }, () => m.smoothFactor); });
  },
  LATTICE: (list, m, ctx) => byOther(list, m, ctx),
  HOOK(list, m, ctx) {
    const was = list.map((s) => s.points);
    const back = m.falloffUniform && m.bound?.matrix ? invert(m.bound.matrix) : null;
    const turned = (p) => (back ? v3.sub(mulPoint(back, p), mulPoint(back, [0, 0, 0])) : p);
    const centre = turned([m.centerX, m.centerY, m.centerZ]);
    const left = fadingOut(m);
    byOther(list, { ...m, strength: 1, falloffType: 'NONE' }, ctx).forEach((s, k) => { s.points = s.points.map((p, i) => mix3(was[k][i], p, m.strength * left(v3.dist(turned(was[k][i]), centre)))); });
    return list;
  },
};
/** What is left of a hook's pull some way off its centre. The root of the distance counts, so it reaches farther than one on a mesh. */
function fadingOut(m) {
  if (m.falloffType === 'NONE' || !(m.radius > 0)) return () => 1;
  const bends = m.falloffType === 'CURVE' ? curvePoints(m.falloffCurve) : null;
  const shape = { SMOOTH: (x) => x * x * (3 - 2 * x), SPHERE: (x) => Math.sqrt(Math.max(0, 2 * x - x * x)), ROOT: Math.sqrt, INVERSE_SQUARE: (x) => x * (2 - x), SHARP: (x) => x * x, LINEAR: (x) => x, CONSTANT: () => 1, CURVE: (x) => mapped(bends, x) }[m.falloffType] ?? (() => 1);
  return (distance) => { const d = Math.sqrt(distance) / m.radius; return d >= 1 ? 0 : d < 1e-9 ? 1 : shape(1 - d); };
}
const place = (m, x) => new Vector3(...x).applyMatrix4(m).toArray();

/** Those that follow another object are the ones meshes have: all points at once go through the same. */
function byOther(list, m, ctx) {
  if (!ctx.deform || m.object == null) return list;
  const { layer, group, curve, useCurve, ...own } = m;
  const at = ctx.deform(list.flatMap((s) => s.points), [], { ...own, full: true });
  let k = 0;
  for (const s of list) { s.points = s.points.map(() => at[k++]); }
  return list;
}

/** Between the chords that pass a point: as wide as they reach, in their middle. */
function enveloped(s, m, { weight }) {
  const n = s.points.length;
  const reach = s.cyclic ? Math.min(m.spread % n, n - (m.spread % n)) : m.spread;
  if (reach < 1 || n < 3) return s;
  const normal = planeNormal(s);
  const ways = waysOf(s);
  const at = (i) => (s.cyclic ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  const p = s.points;
  const radii = p.map((_, i) => radiusAt(s, i));
  const next = p.map((x, i) => {
    if (!s.cyclic && (i === 0 || i === n - 1)) return x;
    const across = v3.cross(normal, ways[i]);
    let [lo, hi] = [[0, 0, 0], [0, 0, 0]];
    let [least, most] = [0, 0];
    for (let k = 1; k <= reach; k++) {
      const [a, b] = [p[at(i - k)], p[at(i - k + reach + 1)]];
      const d = v3.sub(b, a);
      const l = v3.len(d);
      if (l < 1e-9) continue;
      const way = v3.mul(d, 1 / l);
      const lean = v3.dot(way, ways[i]);
      if (Math.abs(lean) < 1e-6) continue;
      // Where the chord goes by beside the point; one that leans is met half way between straight down to it and straight across.
      const along = v3.dot(v3.sub(x, a), ways[i]) / lean;
      if (along < 1e-6 * l || along > (1 - 1e-6) * l) continue;
      const off = v3.sub(v3.add(a, v3.mul(way, along)), x);
      const far = ((v3.len(off) * 2 * Math.abs(lean)) / (1 + Math.abs(lean))) * (v3.dot(off, across) < 0 ? -1 : 1);
      if (far < least) { least = far; lo = off; }
      if (far > most) { most = far; hi = off; }
    }
    const w = weight(i);
    const apart = v3.len(v3.sub(hi, lo));
    if (apart < 1e-9) { radii[i] *= 1 + (m.thickness - 1) * w; return x; }
    // No wider than the round that touches here and reaches the next corner on that side.
    let half = (most - least) / 2;
    const middle = v3.add(lo, hi);
    const size = v3.len(middle);
    if (size > 1e-9) for (let k = -reach; k <= reach; k++) {
      const v = v3.sub(p[at(i + k)], x);
      const deep = v3.dot(v, middle) / size;
      if (deep > 1e-9) half = Math.min(half, v3.dot(v, v) / (2 * deep));
    }
    radii[i] = radii[i] * (1 + (m.thickness - 1) * w) + half * w;
    return v3.add(x, v3.mul(middle, (half / apart) * w));
  });
  s.points = next;
  return setRadii(s, radii);
}

// ─────────────── growing with time
/** How much of a drawing is there by now: 0 … 1 and more where a fade trails behind. */
function progress(list, m, ctx) {
  if (m.timeMode === 'PERCENTAGE' || m.usePercentage) return m.percentage;
  const since = ctx.frame - ctx.start;
  // Strokes nobody timed while they were drawn come as fast as by frames.
  if (m.timeMode === 'DRAWSPEED' && list.some((s) => s.times)) return drawnBy(list, m.maxGap, (since / ctx.fps) * m.speed) / Math.max(1, list.reduce((a, s) => a + s.points.length, 0));
  return (since - (m.delay ?? 0)) / Math.max(1e-6, Math.min(m.length, ctx.next - ctx.start));
}
const single = Math.fround;
const PER_STROKE = ['material', 'cyclic', 'fillTint', 'fillOpacity', 'softness', 'startCap', 'endCap', 'width'];
function built(list, m, ctx) {
  if (m.useRange && (ctx.frame < m.rangeStart || ctx.frame > m.rangeEnd)) return list;
  const there = m.object == null ? null : ctx.deform?.space?.(m.object);
  let strokes = list;
  if (there) {
    // Strokes come by how near they begin to the object.
    const o = [there[12], there[13], there[14]];
    strokes = list.map((s) => [s, v3.dist(s.points[0], o)]).sort((a, b) => a[1] - b[1]).map(([s]) => s);
  }
  const kept = m.mode === 'ADDITIVE' && ctx.before < strokes.length ? strokes.slice(0, ctx.before) : [];
  if (kept.length) strokes = strokes.slice(kept.length);
  const total = strokes.reduce((a, s) => a + s.points.length, 0);
  if (!total) return kept;
  const { transition } = m;
  const trail = m.useFading ? m.fade : 0;
  let share = clamp01(progress(strokes, m, ctx));
  if (transition !== 'GROW') share = single(1 - single(share));
  const eps = transition === 'GROW' || m.mode === 'CONCURRENT' ? 1e-5 : 0;
  const show = (s, count, start) => {
    const n = s.points.length;
    const c = Math.max(0, Math.min(n, count));
    if (!c) return null;
    // What fades goes from its beginning on; one stroke after another is then drawn from its end.
    const tail = transition === 'FADE';
    const along = tail && m.mode === 'CONCURRENT';
    const row = Array.from({ length: c }, (_, i) => (along ? n - c + i : tail ? n - 1 - i : i));
    const out = c === n && transition !== 'FADE' ? s : pickPoints(s, row);
    if (trail > 0 && count > start) {
      const gone = row.map((_, i) => clamp01(((along ? c - i : i) - start) / (count - start)));
      if (m.fadeThickness) widen(out, (r, i) => r * (1 - gone[i] * m.fadeThickness));
      if (m.fadeOpacity) fade(out, (o, i) => o * (1 - gone[i] * m.fadeOpacity));
      if (m.targetGroup) (out.weights ??= {})[m.targetGroup] = gone.map((x) => 1 - x);
    }
    return out;
  };
  if (m.mode === 'CONCURRENT') {
    const lengths = strokes.map((s) => lengthsOf(s.points, s.cyclic).at(-1));
    const most = Math.max(...lengths) || 1;
    const out = strokes.map((s, k) => {
      const n = s.points.length;
      const l = lengths[k] || 1e-9;
      // Those that go away at the same time as the longest are those that come with it, seen backwards.
      const at = (x) => ((m.align === 'END') === (transition === 'GROW') ? (x * most - (most - l)) / l : x * (most / l));
      return show(s, Math.floor(at(share * (1 + trail)) * n + eps), Math.trunc(at(share * (1 + trail) - trail) * n));
    });
    return [...kept, ...out.filter(Boolean)];
  }
  // Those that go away do so by numbers of single precision, as they always have: a share that ends on a point loses that point.
  const shown = transition === 'GROW' ? share * total * (1 + trail) : single(single(share * total) * single(1 + trail));
  let left = Math.floor(shown + eps);
  let start = Math.trunc(shown - total * trail);
  const out = [];
  const order = transition === 'FADE' ? [...strokes].reverse() : strokes;
  for (const [k, s] of order.entries()) {
    if (left <= 0) break;
    const piece = show(s, left, start);
    // Strokes that go last first take the places of the first ones, and with them what those are drawn with.
    if (piece && order !== strokes) for (const key of PER_STROKE) { const v = strokes[k][key]; if (v === undefined) delete piece[key]; else piece[key] = v; }
    if (piece) out.push(piece);
    left -= s.points.length;
    start -= s.points.length;
  }
  return [...kept, ...out];
}
/** How many points are there after `now` seconds when all are drawn as they once were, pauses between strokes no longer than `maxGap`. */
function drawnBy(strokes, maxGap, now) {
  let [clock, count, last] = [0, 0, null];
  for (const s of strokes) {
    const times = s.times ?? [];
    const begun = s.begun ?? 0;
    if (last != null) clock += Math.min(maxGap, Math.max(0, begun - last));
    for (let i = 0; i < s.points.length; i++) if (clock + (times[i] ?? 0) < now - 1e-9) count++;
    const took = times.at(-1) ?? 0;
    clock += took;
    last = begun + took;
  }
  return count;
}

// ─────────────── another time
/** Which frame's drawing a time modifier shows at a frame, or null for none. */
export function frameShown(m, frame, range) {
  if (m.mode === 'FIX') return m.offset;
  const t = Math.trunc(frame * m.scale) + m.offset;
  const wrap = (x, n) => ((x % n) + n) % n;
  if (m.mode === 'CHAIN') {
    const list = (m.segments ?? []).map((g) => ({ ...g, span: Math.abs(g.end - g.start) + 1 })).map((g) => ({ ...g, run: g.mode === 'PINGPONG' ? Math.max(1, 2 * g.span - 2) : g.span }));
    const total = list.reduce((a, g) => a + g.run * g.repeat, 0);
    if (!total) return t;
    let at = t - 1;
    at = m.keepLoop ? wrap(at, total) : Math.max(0, Math.min(total - 1, at));
    for (const g of list) {
      if (at >= g.run * g.repeat) { at -= g.run * g.repeat; continue; }
      const k = at % g.run;
      const way = Math.sign(g.end - g.start) || 1;
      if (g.mode === 'REVERSE') return g.end - way * k;
      return g.start + way * (g.mode === 'PINGPONG' && k >= g.span ? 2 * g.span - 2 - k : k);
    }
    return t;
  }
  const [a, b] = m.useRange ? [m.rangeStart, m.rangeEnd] : range;
  const n = Math.max(1, b - a + 1);
  if (m.mode === 'PINGPONG') {
    const turn = Math.max(1, 2 * (n - 1));
    if (!m.keepLoop && t < a) return null;
    const k = m.keepLoop ? wrap(t - a, turn) : Math.min(turn, t - a);
    return a + (k < n ? k : turn - k);
  }
  let k = t - a;
  if (m.keepLoop) k = wrap(k, n); else if (k < 0) return null; else k = Math.min(n - 1, k);
  return m.mode === 'REVERSE' ? b - k : a + k;
}

// ─────────────── the way in
/**
 * A layer's strokes as one modifier leaves them. `ctx`: { data, layer, frame, start, next, before, size, deform, strokeColor, fillColor }: the frame and
 * the drawing's own first and last one, how many strokes the drawing before it had, how much wider the layer draws, and what strokes are drawn with.
 */
export function applyFull(list, m, ctx) {
  const { layer } = ctx;
  const data = ctx.data = { layers: [layer], ...ctx.data };
  ctx.layerIndex = data.layers.indexOf(layer);
  ctx.seed = ctx.layerIndex * 1009 + (data.modifiers ?? []).indexOf(m) * 9176;
  ctx.slots = ctx.deform?.slots?.() ?? 1;
  ctx.whole = list;
  const spec = FULL[m.type];
  const weighted = spec?.influence && 'group' in spec.influence && m.group && hasGroup(data, m.group);
  const bends = m.useCurve && spec?.influence && 'curve' in spec.influence ? curvePoints(m.curve) : null;
  ctx.weightOf = (s) => {
    const w = weighted ? s.weights?.[m.group] : null;
    const weight = weighted ? (i) => (m.invertGroup ? 1 - (w?.[i] ?? 0) : w?.[i] ?? 0) : () => 1;
    const span = Math.max(1, s.points.length - 1);
    const along = bends ? (i) => mapped(bends, i / span) : () => 1;
    return { weight, along };
  };
  const takes = list.map((s) => onStroke(s, m, ctx.deform));
  const mine = list.filter((_, i) => takes[i]).map(copyStroke);
  if (!mine.length) return list;
  let done;
  if (ALL[m.type]) {
    const was = GATED.has(m.type) && (weighted || bends) ? mine.map((s) => s.points) : null;
    done = ALL[m.type](mine, m, ctx);
    if (was) done.forEach((s, k) => { const { weight, along } = ctx.weightOf(s); s.points = s.points.map((p, i) => mix3(was[k][i], p, weight(i) * along(i))); });
    if (done === mine || (done.length === mine.length && !NEW.has(m.type))) { let k = 0; return list.map((s, i) => (takes[i] ? done[k++] : s)); }
    return [...(KEEPS.has(m.type) ? mixOrder(list, takes, done, mine.length) : [...list.filter((_, i) => !takes[i]), ...done])];
  }
  const does = DOES[m.type];
  if (!does) return list;
  let k = -1;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    if (!takes[i]) { out.push(list[i]); continue; }
    k++;
    const got = does(mine[k], m, { ...ctx.weightOf(mine[k]), index: i, count: list.length, ctx });
    if (Array.isArray(got)) out.push(...got); else if (got) out.push(got);
  }
  return out;
}
/** Those whose moves are held back afterwards by weights and a curve. */
const GATED = new Set(['ARMATURE', 'LATTICE', 'HOOK']);
const NEW = new Set(['BUILD', 'ENVELOPE', 'MULTIPLE']);
/** Those that leave what was there and add to it. */
const KEEPS = new Set(['ARRAY', 'MIRROR']);
const mixOrder = (list, takes, done, count) => { let k = 0; return [...list.map((s, i) => (takes[i] ? done[k++] : s)), ...done.slice(count)]; };
export { ALL, DOES };
