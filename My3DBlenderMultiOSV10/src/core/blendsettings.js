// What a .blend file says about modifiers and constraints, in this program's own settings (simulations: blendphysics.js).
//
// blendsettingtable.js knows where each setting is kept. The maps below say what each of ours is made from: a name of Blender's, or a function of
// them. A setting without a line is found by its name (use_even_offset → useEvenOffset or evenOffset), so one added to a modifier here is read from then
// on. Whatever the file changed and nothing here took is named by `unused`, so the caller can say so.
import { follow, record } from './blendfile.js';
import { DRAWING_LINE_MAPS } from './blendlineart.js';
import { readCurveMapping, readRamp } from './blendnodes.js';
import { readProfile } from './blendshapes.js';
import { SETTINGS } from './blendsettingtable.js';
import { curveText } from './curvemap.js';
import { GP_MODIFIERS, createGPModifier } from './gpencil.js';
import { PROJECTORS } from './modcarry.js';
import { MODIFIERS, createModifier } from './modifiers.js';
import { DATA_TYPES, TRANSFER_TYPES } from './transferkinds.js';

const DEG = 180 / Math.PI;
/** A 32-bit number as it was typed: 0.1 and not 0.10000000149. */
export const tidy = (x) => (typeof x === 'number' ? (Number.isFinite(x) ? Number(x.toPrecision(7)) : x) : Array.isArray(x) ? x.map(tidy) : x);
export const camel = (name) => name.replace(/_(\w)/g, (_, c) => c.toUpperCase());
export const recordAt = (file, pointer) => { const b = follow(file, pointer); return b ? record(file, file.structs[b.index], b.data) : null; };
const isNull = (pointer) => pointer == null || /^0*$/.test(String(pointer));

const TRIPLES = { use_axis: [8, 16, 32], use_bisect_axis: [256, 512, 1024], use_bisect_flip_axis: [2048, 4096, 8192], flip_axis: [1, 2, 4] };
export const same = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a)) : a === b);

function overridden([, how = 0, , extra], { index, value }, kept) {
  if (extra === 'set' || how === '*' || (how && typeof how !== 'number')) return kept;
  const v = extra === 'bits' || (typeof how === 'number' && how) ? Boolean(value) : extra === 'deg' ? value * DEG : value;
  return Array.isArray(kept) ? kept.map((x, i) => (i === index ? v : x)) : v;
}
/**
 * What a key on a setting of the file moves here: [[key, a, b]] for `a + b·value`, found by building the thing (`build(over)`) with a few values in its
 * place. Settings that do not follow in a straight line are left out.
 */
export function movedBy(build, name, index) {
  const [none, one, two] = [0, 1, 2].map((value) => build({ name, index, value }));
  const out = [];
  for (const key of Object.keys(one ?? {})) {
    const [p, q, r] = [none[key], one[key], two[key]];
    if (typeof p === 'boolean' && typeof q === 'boolean' && p !== q) out.push([key, Number(p), Number(q) - Number(p)]);
    else if ([p, q, r].every((x) => typeof x === 'number') && p !== q && Math.abs(r - 2 * q + p) < 1e-5 * Math.max(1, Math.abs(r))) out.push([key, p, q - p]);
  }
  return out;
}

/** The settings of one struct: `s.name` reads one (and counts it as used), `peek` reads without counting, `unused` names what is not as new. `over`
 * ({ name, index, value }) puts another value in the place of one, as a key would. */
export function settingsOf(rec, key, over = null) {
  const [, rows] = SETTINGS[key];
  const used = new Set();
  const read = (name) => {
    const row = rows[name];
    if (!row) return undefined;
    if (name === over?.name) return overridden(row, over, kept(name));
    return kept(name);
  };
  const kept = (name) => {
    const row = rows[name];
    const [where, how = 0, def, extra] = row;
    const [path, index] = (where || name).split('#');
    const parts = path.split('.');
    const holder = parts.slice(0, -1).reduce((r, p) => r?.sub(p), rec);
    let v = holder?.get(parts.at(-1));
    if (extra === 'bits') return v == null ? def : (TRIPLES[name] ?? def.map((_, i) => 2 ** i)).map((bit) => (v & bit) !== 0);
    if (extra === 'set') return v == null ? def : Object.entries(how).filter(([bit]) => v & Number(bit)).map(([, word]) => word);
    if (how === '*') return isNull(v) ? null : v;
    if (v == null) return initial(name);
    if (index != null) v = v[Number(index)];
    if (typeof how === 'number' && how) return ((v & Math.abs(how)) !== 0) !== (how < 0);
    // Some share their number with switches.
    if (how) return how[v] ?? how[v & Object.keys(how).reduce((m, k) => m | Number(k), 0)] ?? def;
    if (extra === 'deg') return tidy(Array.isArray(v) ? v.map((x) => x * DEG) : v * DEG);
    if (typeof extra === 'number') v *= extra;
    return tidy(v);
  };
  /** What a new one has. A row without it: off, none, 0 or no text. */
  function initial(name) {
    const [, how = 0, def, extra] = rows[name];
    if (how === '*') return null;
    if (typeof how === 'number' && how) return Boolean(def);
    if (extra === 'deg') return Array.isArray(def) ? def.map((x) => x * DEG) : (def ?? 0) * DEG;
    return def;
  }
  const s = new Proxy({}, {
    get: (_, name) => { if (typeof name !== 'string' || !rows[name]) return undefined; used.add(name); return read(name); },
    has: (_, name) => name in rows,
  });
  const asNew = (name) => { const [v, first] = [read(name), initial(name)]; return first === undefined ? !v : same(v, first); };
  return { s, names: Object.keys(rows), used, peek: read, isLink: (name) => rows[name]?.[1] === '*', unused: (quiet = () => false) => Object.keys(rows).filter((n) => !used.has(n) && !quiet(n) && !asNew(n)) };
}

/** Fills `target` from the settings: by its map first, then every field left by its name. */
export function fill(target, bag, map = {}, c = {}) {
  const { s } = bag;
  for (const [key, from] of Object.entries(map)) {
    const v = typeof from === 'function' ? from(s, c) : s[from];
    if (v !== undefined) target[key] = v;
  }
  const byName = new Map();
  for (const name of bag.names) if (name.startsWith('use_')) byName.set(camel(name.slice(4)), name);
  for (const name of bag.names) byName.set(camel(name), name);
  for (const key of Object.keys(target)) {
    if (key in map || ['type', 'name', 'show', 'showRender', 'id', 'enabled'].includes(key)) continue;
    const name = key === 'invertGroup' ? 'invert_vertex_group' : byName.get(key);
    if (!name || bag.used.has(name) || !bag.names.includes(name)) continue;
    const raw = bag.peek(name);
    if (bag.isLink(name)) { const id = raw && c.link?.(raw); if (id) { target[key] = id; void s[name]; } continue; }
    if (raw === undefined || (target[key] != null && typeof raw !== typeof target[key])) continue;
    const options = c.options?.(key);
    if (options && !options.includes(raw)) continue;
    target[key] = s[name];
  }
  return target;
}

export const link = (name) => (s, c) => c.link(s[name]);
const choose = (name, allowed, rename = {}) => (s, c) => {
  const v = s[name];
  const ours = rename[v] ?? v;
  if (allowed.includes(ours)) return ours;
  c.say(`${name} ${v}`);
  return undefined;
};
const falloff = (allowed) => choose('falloff_type', allowed, { ICON_SPHERECURVE: 'ICON_SPHERE' });
const HOOK_FALLOFFS = ['LINEAR', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'CONSTANT', 'INVERSE_SQUARE'];
/** One switch here for all axes: true when the file has it on for those that count. */
const agreed = (axes, flags, c, name) => {
  const asked = flags.filter((_, k) => axes[k]);
  if (asked.some(Boolean) && !asked.every(Boolean)) c.say(`${name} on some axes only`);
  return asked.some(Boolean);
};

// ─────────────── modifiers

/** Ours ← Blender's. Fields of the same name, and `vertexGroup`/`invertGroup`, need no line. */
/** A curve drawn by hand, from its pointer in the file. */
const handCurve = (field) => (s, c) => { const at = recordAt(c.file, c.rec.get(field)); const points = at && readCurveMapping(c.file, at)[0]; return points ? curveText(points.map((p) => [p.x, p.y, p.handle])) : undefined; };
const texture = (name = 'texture') => (s, c) => { const raw = s[name]; return raw ? c.texture?.(raw) ?? '' : ''; };
const TEXTURED = { texture: texture(), textureCoords: 'texture_coords', textureObject: link('texture_coords_object'), textureBone: 'texture_coords_bone', textureUv: 'uv_layer' };
const MASKED = {
  maskStrength: 'mask_constant', maskGroup: 'mask_vertex_group', maskGroupInvert: 'invert_mask_vertex_group', maskTexture: texture('mask_texture'), maskChannel: (s) => ({ INT: 'INTENSITY', SAT: 'SATURATION', VAL: 'VALUE' })[s.mask_tex_use_channel] ?? s.mask_tex_use_channel, maskCoords: 'mask_tex_mapping',
  maskObject: link('mask_tex_map_object'), maskBone: 'mask_tex_map_bone', maskUv: 'mask_tex_uv_layer',
};
const weightFalloff = (field) => ({ falloffType: (s) => (s.falloff_type === 'ICON_SPHERECURVE' ? 'ICON_SPHERE' : s.falloff_type), falloffCurve: handCurve(field), invert: 'invert_falloff', normalize: 'normalize' });
/** Which layer the first kind of layers a transfer has on comes from: its number, or what the negative ones stand for. */
const layerRow = (s, c) => (c.rec.get('layers_select_src') ?? [])[s.data_types_loops.includes('UV') ? 3 : s.data_types_loops.includes('COLOR_CORNER') ? 2 : 4] ?? -2;
const MODIFIER_MAPS = {
  DISPLACE: { midlevel: 'mid_level', ...TEXTURED },
  SUBSURF: { levels: 'levels', limitSurface: 'use_limit_surface', useCreases: 'use_creases', quality: 'quality' },
  MIRROR: {
    x: (s) => s.use_axis[0], y: (s) => s.use_axis[1], z: (s) => s.use_axis[2], merge: 'use_mirror_merge', mergeDistance: 'merge_threshold', object: link('mirror_object'),
    ...Object.fromEntries(['X', 'Y', 'Z'].flatMap((a, k) => [[`bisect${a}`, (s) => s.use_bisect_axis[k]], [`flip${a}`, (s) => s.use_bisect_flip_axis[k]]])),
    mirrorGroups: 'use_mirror_vertex_groups',
  },
  ARRAY: {
    count: 'count', fit: 'fit_type', fitLength: 'fit_length', curve: link('curve'), merge: 'use_merge_vertices', mergeDistance: 'merge_threshold',
    useRelativeOffset: 'use_relative_offset', useConstantOffset: 'use_constant_offset', useObjectOffset: 'use_object_offset', object: link('offset_object'), mergeEnds: 'use_merge_vertices_cap', startCap: link('start_cap'), endCap: link('end_cap'),
    ...Object.fromEntries(['X', 'Y', 'Z'].flatMap((a, k) => [[`offset${a}`, (s) => s.constant_offset_displace[k]], [`relative${a}`, (s) => s.relative_offset_displace[k]]])),
  },
  SOLIDIFY: { thickness: 'thickness', offset: 'offset', evenThickness: 'use_even_offset', fillRim: 'use_rim', onlyRim: 'use_rim_only', flip: 'use_flip_normals',
    qualityNormals: 'use_quality_normals', groupFactor: 'thickness_vertex_group', flatFaces: 'use_flat_faces', clamp: 'thickness_clamp', clampAngle: 'use_thickness_angle_clamp', creaseInner: 'edge_crease_inner', creaseOuter: 'edge_crease_outer', creaseRim: 'edge_crease_rim',
    shellGroup: 'shell_vertex_group', rimGroup: 'rim_vertex_group',
  },
  BEVEL: {
    width: 'width', widthPct: 'width_pct', offsetType: 'offset_type', segments: 'segments', profile: 'profile', affect: 'affect', limitMethod: 'limit_method', edgeWeight: 'edge_weight', vertexWeight: 'vertex_weight', loopSlide: 'loop_slide',
    customProfile: (s, c) => readProfile(c.file, c.rec.get('custom_profile')) ?? undefined, faceStrengthMode: (s) => s.face_strength_mode.replace('FSTR_', ''), miterOuter: (s) => s.miter_outer.replace('MITER_', ''), miterInner: (s) => s.miter_inner.replace('MITER_', ''),
    angle: (s, c) => { const [limit, a] = [s.limit_method, s.angle_limit]; if (limit === 'ANGLE' || 'limitMethod' in c.target) return a; if (limit !== 'NONE') c.say(`limit_method ${limit}`); return 0; },
  },
  DECIMATE: { mode: (s) => (s.decimate_type === 'DISSOLVE' ? 'PLANAR' : s.decimate_type), ratio: 'ratio', angle: 'angle_limit', triangulate: 'use_collapse_triangulate', symmetry: 'use_symmetry', groupFactor: 'vertex_group_factor', boundaries: 'use_dissolve_boundaries', ...Object.fromEntries(['Normal', 'Material', 'Seam', 'Sharp', 'Uv'].map((k) => [`delimit${k}`, (s) => s.delimit.includes(k.toUpperCase())])) },
  BOOLEAN: { operation: 'operation', object: link('object'), selfIntersection: (s) => s.solver === 'EXACT' && s.use_self },
  SKIN: { branchSmoothing: 'branch_smoothing', symmetryX: 'use_x_symmetry', symmetryY: 'use_y_symmetry', symmetryZ: 'use_z_symmetry', smoothShade: 'use_smooth_shade' },
  SCREW: { angle: 'angle', steps: 'steps', height: 'screw_offset', axis: 'axis', object: link('object'), objectHeight: 'use_object_screw_offset', merge: 'use_merge_vertices', mergeDistance: 'merge_threshold' },
  WELD: { distance: 'merge_threshold' },
  WIREFRAME: { thickness: 'thickness', replace: 'use_replace', boundary: 'use_boundary', evenThickness: 'use_even_offset', relativeOffset: 'use_relative_offset', useCrease: 'use_crease', groupFactor: 'thickness_vertex_group' },
  EDGE_SPLIT: { angle: 'split_angle', useAngle: 'use_edge_angle', useSharp: 'use_edge_sharp' },
  BUILD: { start: 'frame_start', length: 'frame_duration', random: 'use_random_order', reverse: 'use_reverse' },
  MASK: { group: 'vertex_group', invert: 'invert_vertex_group', object: link('armature'), smooth: 'use_smooth' },
  TRIANGULATE: { keepNormals: 'keep_custom_normals' },
  REMESH: { mode: 'mode', voxelSize: 'voxel_size', adaptivity: 'adaptivity', octreeDepth: 'octree_depth', scale: 'scale', sharpness: 'sharpness', removeDisconnected: 'use_remove_disconnected', threshold: 'threshold', useSmoothShade: 'use_smooth_shade' },
  OCEAN: {
    time: 'time', speed: () => 0, foamWhitens: () => false, waveScale: 'wave_scale', windSpeed: 'wind_velocity', windAngle: 'wave_direction', choppiness: 'choppiness', seed: 'random_seed',
    useFoam: 'use_foam', foamCoverage: 'foam_coverage', frameStart: 'frame_start', frameEnd: 'frame_end', foamFade: 'bake_foam_fade', spectrum: 'spectrum', fetch: 'fetch_jonswap', sharpenPeak: 'sharpen_peak_jonswap', depth: 'depth', useSpray: 'use_spray', invertSpray: 'invert_spray',
  },
  WAVE: { height: 'height', width: 'width', speed: 'speed', startPositionObject: link('start_position_object'), falloffRadius: 'falloff_radius', ...TEXTURED },
  SMOOTH: { factor: 'factor', iterations: 'iterations' },
  SIMPLE_DEFORM: { mode: 'deform_method', angle: (s) => (['TWIST', 'BEND'].includes(s.deform_method) ? s.angle : 45), factor: 'factor', axis: 'deform_axis', origin: link('origin'), limitStart: (s) => s.limits[0], limitEnd: (s) => s.limits[1] },
  CAST: { factor: 'factor', radius: 'radius', sizeFromRadius: 'use_radius_as_size', object: link('object') },
  SHRINKWRAP: {
    object: link('target'), offset: 'offset', mode: (s) => (s.wrap_method === 'NEAREST_SURFACEPOINT' ? 'NEAREST_SURFACE' : s.wrap_method), auxiliaryTarget: link('auxiliary_target'),
    projectX: 'use_project_x', projectY: 'use_project_y', projectZ: 'use_project_z', positive: 'use_positive_direction', negative: 'use_negative_direction',
  },
  LATTICE: { object: link('object'), strength: 'strength' },
  ARMATURE: { object: link('object') },
  CURVE: { object: link('object'), axis: 'deform_axis' },
  HOOK: {
    object: link('object'), bone: 'subtarget', strength: 'strength', radius: 'falloff_radius', falloffType: 'falloff_type', falloffCurve: handCurve('curfalloff'), falloffUniform: 'use_falloff_uniform',
    centerX: (s) => s.center[0], centerY: (s) => s.center[1], centerZ: (s) => s.center[2],
  },
  WARP: {
    objectFrom: link('object_from'), objectTo: link('object_to'), strength: 'strength', radius: 'falloff_radius', falloffType: 'falloff_type', falloffCurve: handCurve('curfalloff'), volumePreserve: 'use_volume_preserve',
    boneFrom: 'bone_from', boneTo: 'bone_to', ...TEXTURED,
  },
  LAPLACIANSMOOTH: { normalized: 'use_normalized', factor: 'lambda_factor', border: 'lambda_border', iterations: 'iterations', x: 'use_x', y: 'use_y', z: 'use_z', preserveVolume: 'use_volume_preserve' },
  CORRECTIVE_SMOOTH: { factor: 'factor', iterations: 'iterations', restSource: 'rest_source', onlySmooth: 'use_only_smooth', pinBoundary: 'use_pin_boundary' },
  LAPLACIANDEFORM: { iterations: 'iterations' },
  MESH_DEFORM: { object: link('object') },
  VOLUME_TO_MESH: { object: link('object'), gridName: 'grid_name', threshold: 'threshold', adaptivity: 'adaptivity', smoothShade: 'use_smooth_shade', resolutionMode: 'resolution_mode', voxelAmount: 'voxel_amount', voxelSize: 'voxel_size' },
  MESH_TO_VOLUME: { object: link('object'), density: 'density', interiorBand: 'interior_band_width', resolutionMode: 'resolution_mode', voxelAmount: 'voxel_amount', voxelSize: 'voxel_size' },
  SURFACE_DEFORM: { object: link('target'), strength: 'strength' },
  EXPLODE: { edgeCut: 'use_edge_cut' },
  PARTICLE_INSTANCE: { object: link('object'), system: 'particle_system_index', amount: 'particle_amount', amountOffset: 'particle_offset', indexLayer: 'index_layer_name', valueLayer: 'value_layer_name', preserveShape: 'use_preserve_shape', trackAxis: (s, c) => ['POS_X', 'POS_Y', 'POS_Z', 'NEG_X', 'NEG_Y', 'NEG_Z'][c.ob?.get('trackflag') ?? 1] ?? 'POS_Y' },
  WEIGHTED_NORMAL: { mode: 'mode', weight: 'weight', threshold: 'thresh', keepSharp: 'keep_sharp', faceInfluence: 'use_face_influence' },
  NORMAL_EDIT: { mode: 'mode', object: link('target'), mixFactor: 'mix_factor', mixMode: 'mix_mode', parallel: 'use_direction_parallel', mixLimit: 'mix_limit', keepWinding: 'no_polynors_fix', offsetX: (s) => s.offset[0], offsetY: (s) => s.offset[1], offsetZ: (s) => s.offset[2] },
  DATA_TRANSFER: {
    object: link('object'), createLayers: () => false, maxDistance: 'max_distance', mixMode: (s, c) => ({ 1: 'ABOVE_THRESHOLD', 2: 'BELOW_THRESHOLD', 16: 'MIX', 17: 'ADD', 18: 'SUB', 19: 'MUL' })[c.rec.get('mix_mode')] ?? 'REPLACE',
    groupsFrom: (s, c) => ({ '-1': 'ACTIVE', '-3': 'BONE_SELECT', '-4': 'BONE_DEFORM' })[c.rec.get('layers_select_src')?.[0]] ?? ((c.rec.get('layers_select_src')?.[0] ?? -2) >= 0 ? 'NAMED' : 'ALL'), sourceGroup: (s, c) => { const i = c.rec.get('layers_select_src')?.[0] ?? -2; return i >= 0 ? `#${i}` : ''; },
    layersFrom: (s, c) => { const i = layerRow(s, c); return i >= 0 ? 'NAMED' : i === -1 ? 'ACTIVE' : 'ALL'; }, sourceLayer: (s, c) => { const i = layerRow(s, c); return i >= 0 ? `#${i}` : ''; }, groupsTo: 'layers_vgroup_select_dst',
    ...Object.fromEntries(Object.entries(TRANSFER_TYPES).map(([key, type]) => { const of = { VERT: 'vert', EDGE: 'edge', CORNER: 'loop', FACE: 'poly' }[DATA_TYPES[type]]; return [key, (s) => s[`use_${of}_data`] && s[`data_types_${of}s`].includes(type)]; })),
    vertMapping: 'vert_mapping', edgeMapping: 'edge_mapping', cornerMapping: 'loop_mapping', faceMapping: 'poly_mapping', rayRadius: 'ray_radius', islandsPrecision: 'islands_precision',
    layersTo: (s) => (s.data_types_loops.includes('UV') ? s.layers_uv_select_dst : s.data_types_loops.includes('COLOR_CORNER') ? s.layers_vcol_loop_select_dst : s.layers_vcol_vert_select_dst),
  },
  UV_PROJECT: {
    projectors: 'projector_count', ...Object.fromEntries(PROJECTORS.map((key, i) => [key, (s, c) => c.link(c.rec.pointers('projectors')[i]) ?? undefined])),
    aspectX: (s, c) => tidy(c.rec.get('aspectx') ?? 1), aspectY: (s, c) => tidy(c.rec.get('aspecty') ?? 1), scaleX: 'scale_x', scaleY: 'scale_y',
  },
  UV_WARP: {
    offsetU: (s) => s.offset[0], offsetV: (s) => s.offset[1], scaleU: (s) => s.scale[0], scaleV: (s) => s.scale[1], angle: 'rotation', centerU: (s) => s.center[0], centerV: (s) => s.center[1],
    objectFrom: link('object_from'), objectTo: link('object_to'),
  },
  VERTEX_WEIGHT_EDIT: { group: 'vertex_group', ...weightFalloff('cmap_curve'), ...MASKED, defaultWeight: 'default_weight', useAdd: 'use_add', addThreshold: 'add_threshold', useRemove: 'use_remove', removeThreshold: 'remove_threshold' },
  VERTEX_WEIGHT_MIX: { group: 'vertex_group_a', groupB: 'vertex_group_b', defaultWeight: 'default_weight_a', defaultWeightB: 'default_weight_b', mixSet: 'mix_set', mixMode: 'mix_mode', invertA: 'invert_vertex_group_a', invertB: 'invert_vertex_group_b', normalize: 'normalize', ...MASKED },
  VERTEX_WEIGHT_PROXIMITY: { group: 'vertex_group', object: link('target'), mode: 'proximity_mode', minDistance: 'min_dist', maxDistance: 'max_dist', byVertex: (s) => s.proximity_geometry.includes('VERTEX'), byEdge: (s) => s.proximity_geometry.includes('EDGE'), byFace: (s) => s.proximity_geometry.includes('FACE'), ...weightFalloff('cmap_curve'), ...MASKED },
};

/** Settings not worth naming: how something is shown or computed, or another word for one that was read. */
const QUIET = {
  MULTIRES: ['quality', 'uv_smooth'],
  BOOLEAN: ['solver', 'double_threshold', 'use_hole_tolerant'], OCEAN: ['frame_start', 'frame_end', 'use_normals', 'bake_foam_fade'],
  SIMPLE_DEFORM: ['angle', 'factor'], HOOK: ['center'], SURFACE_DEFORM: ['falloff', 'use_sparse_bind'], MESH_DEFORM: ['precision', 'use_dynamic_bind'],
};


/** Modifiers that need more than names and values. Each returns the modifier, or null when it cannot be carried over. */
const SPECIAL = {
  SKIN: (mod) => { mod.method = 'QUADS'; return mod; },
  MULTIRES: (mod, bag, c) => { mod.levels = c.rec.get('lvl') ?? 1; mod.total = c.rec.get('totlvl') ?? 1; mod.sculptLevels = c.rec.get('sculptlvl') ?? mod.total; mod.renderLevels = c.rec.get('renderlvl') ?? mod.total; return mod; },
  DISPLACE: (mod, { s }, c) => {
    mod.strength = s.strength;
    mod.midlevel = s.mid_level;
    const used = c.name(c.rec.get('texture'));
    mod.pattern = 'NONE';
    if (used && !mod.texture) { c.say(`texture ${used} (this program's noise stands in for it)`); mod.pattern = 'NOISE'; }
    return mod;
  },
};

const optionsOf = (type, key) => { const o = MODIFIERS[type]?.props?.[key]?.options; return Array.isArray(o) ? o.map((x) => (Array.isArray(x) ? x[0] : x)) : null; };
/** Struct name in the file → Blender's name of the modifier. */
const KINDS = new Map(Object.entries(SETTINGS).filter(([key]) => key.startsWith('MOD|')).map(([key, [struct]]) => [struct, key.slice(4)]));

export const report = (c, label, notes) => { if (notes.length) c.left.add(`${label}: not used here: ${[...new Set(notes)].join(', ')}`); };

/** A setting that does nothing because the switch it belongs to is off, or nothing is named where it would apply. */
const SWITCH = {
  merge_threshold: 'use_merge_vertices', use_merge_vertices_cap: 'use_merge_vertices', constant_offset_displace: 'use_constant_offset', invert_vertex_group: 'vertex_group', invert_vertex_group_a: 'vertex_group_a',
  invert_vertex_group_b: 'vertex_group_b', invert_mask_vertex_group: 'mask_vertex_group', thickness_vertex_group: 'vertex_group', crease_weight: 'use_crease', max_distance: 'use_max_distance', mask_constant: 'mask_vertex_group',
};
const dependent = (bag, name) => { const by = SWITCH[name]; return Boolean(by) && bag.names.includes(by) && !bag.peek(by); };

/**
 * One modifier of the file as one of this program's, or null when it has none like it. `c`: { file, link(pointer) → object id, name(pointer) → the name
 * of a data block, size() → the extents of the mesh, later(mod, set) for what has to wait for the whole scene, left (a Set of texts), label }.
 */
export function readModifier(rec, c, over = null) {
  const kind = KINDS.get(rec.structName);
  if (!kind || !MODIFIERS[kind] || kind === 'NODES') return null;
  const bag = settingsOf(rec, `MOD|${kind}`, over);
  const mod = createModifier(kind);
  const notes = [];
  const inner = { ...c, rec, target: mod, say: (text) => notes.push(text), options: (key) => optionsOf(kind, key) };
  fill(mod, bag, MODIFIER_MAPS[kind], inner);
  const out = SPECIAL[kind] ? SPECIAL[kind](mod, bag, inner) : mod;
  if (!out) return null;
  const quiet = new Set(QUIET[kind] ?? []);
  report(c, c.label, [...notes, ...bag.unused((n) => quiet.has(n) || n.startsWith('mask_tex') || /^(texture_coords|uv_layer)/.test(n) || dependent(bag, n))]);
  return out;
}

// ─────────────── modifiers of drawings

const dashes = (c) => {
  const b = follow(c.file, c.rec.get('segments_array') ?? c.rec.get('segments'));
  if (!b) return [];
  const struct = c.file.structs[b.index];
  return Array.from({ length: c.rec.get('segments_num') ?? c.rec.get('segments_len') ?? 1 }, (_, i) => record(c.file, struct, b.data + i * struct.size));
};
const GP_MAPS = {
  GREASE_PENCIL_THICKNESS: ['THICKNESS', { factor: (s) => (s.use_uniform_thickness ? undefined : s.thickness_factor) }],
  GREASE_PENCIL_OFFSET: ['OFFSET', { location: 'location', scale: (s, c) => { const v = s.scale; if (!same(v[0], v[1]) || !same(v[0], v[2])) c.say('scale differing by axis'); return tidy(1 + v[0]); } }],
  GREASE_PENCIL_NOISE: ['NOISE', { factor: (s) => tidy(s.factor * 0.1), seed: 'seed', stepFrames: (s) => (s.use_random ? s.step : 0) }],
  GREASE_PENCIL_SMOOTH: ['SMOOTH', { factor: 'factor', steps: 'step' }],
  GREASE_PENCIL_SIMPLIFY: ['SIMPLIFY', { tolerance: (s, c) => { if (s.mode !== 'ADAPTIVE') { c.say(`mode ${s.mode}`); return undefined; } return s.factor; } }],
  GREASE_PENCIL_SUBDIV: ['SUBDIVIDE', { levels: 'level' }],
  GREASE_PENCIL_ARRAY: ['ARRAY', {
    count: 'count',
    offset: (s, c) => {
      const [constant, relative] = [s.use_constant_offset ? s.constant_offset : [0, 0, 0], s.use_relative_offset ? s.relative_offset : [0, 0, 0]];
      const size = relative.some(Boolean) ? c.size() : [0, 0, 0];
      return constant.map((x, k) => tidy(x + relative[k] * size[k]));
    },
  }],
  GREASE_PENCIL_MIRROR: ['MIRROR', { x: 'use_axis_x', y: 'use_axis_y', z: 'use_axis_z' }],
  GREASE_PENCIL_BUILD: ['BUILD', { start: (s) => 1 + s.start_delay, length: 'length' }],
  GREASE_PENCIL_TINT: ['TINT', { color: 'color', factor: 'factor' }],
  GREASE_PENCIL_LENGTH: ['LENGTH', { startFactor: 'start_factor', endFactor: 'end_factor' }],
  GREASE_PENCIL_MULTIPLY: ['MULTIPLE', { count: 'duplicates', distance: 'distance', fade: (s) => (s.use_fade ? s.fading_opacity : 0) }],
  GREASE_PENCIL_TIME: ['TIME', { frames: 'offset', speed: 'frame_scale' }],
  GREASE_PENCIL_COLOR: ['HUE_SATURATION', { hue: (s) => tidy(s.hue - 0.5), saturation: 'saturation', value: 'value' }],
  GREASE_PENCIL_ENVELOPE: ['ENVELOPE', { spread: 'spread', thickness: 'thickness' }],
  GREASE_PENCIL_ARMATURE: ['ARMATURE', { object: link('object') }],
  GREASE_PENCIL_LATTICE: ['LATTICE', { object: link('object') }],
  GREASE_PENCIL_HOOK: ['HOOK', { object: link('object'), strength: 'strength', radius: 'falloff_radius', falloffType: (s, c) => (s.falloff_type === 'NONE' ? 'CONSTANT' : falloff(HOOK_FALLOFFS)(s, c)) }],
  GREASE_PENCIL_SHRINKWRAP: ['SHRINKWRAP', { object: link('target'), offset: 'offset' }],
  GREASE_PENCIL_OUTLINE: ['OUTLINE', { thickness: 'thickness' }],
  GREASE_PENCIL_OPACITY: ['OPACITY', { factor: (s) => (s.use_uniform_opacity ? undefined : s.color_factor) }],
  GREASE_PENCIL_DASH: ['DASH', {
    offset: 'dash_offset', gap: (s, c) => dashes(c)[0]?.get('gap'),
    dash: (s, c) => { const list = dashes(c); if (list.length > 1) c.say(`${list.length} dash segments, the first is used`); return list[0]?.get('dash'); },
  }],
  ...DRAWING_LINE_MAPS,
};
/** What settings are made from that are no plain values in the file. */
const pointed = (field) => (_, c) => { const at = field.includes('.') ? c.rec.sub(field.split('.')[0])?.get(field.split('.')[1]) : c.rec.get(field); return isNull(at) ? null : c.material?.(at) ?? null; };
const PIECES = {
  DASH: (r) => ({ name: r.get('name'), dash: r.get('dash'), gap: r.get('gap'), radius: tidy(r.get('radius')), opacity: tidy(r.get('opacity')), material: r.get('mat_nr'), cyclic: Boolean((r.get('flag') ?? 0) & 1) }),
  TIME: (r) => ({ name: r.get('name'), start: r.get('segment_start'), end: r.get('segment_end'), repeat: r.get('segment_repeat'), mode: ['NORMAL', 'REVERSE', 'PINGPONG'][r.get('segment_mode')] ?? 'NORMAL' }),
};
/** Every setting a drawing's modifier has here, from the file's setting of the name it goes by there (`b`, gpencilmods.js). */
function drawingMap(ours) {
  const handmade = (s, c) => { const at = recordAt(c.file, c.rec.sub('influence')?.get('custom_curve')); const points = at && readCurveMapping(c.file, at)[0]; return points ? curveText(points.map((p) => [p.x, p.y, p.handle])) : undefined; };
  return Object.fromEntries(Object.entries(GP_MODIFIERS[ours].props).map(([key, p]) => {
    const name = p.b ?? key;
    if (p.material) return [key, pointed(key === 'material' ? 'influence.material' : name)];
    if (p.curve) return [key, handmade];
    if (p.ramp) return [key, (_, c) => { const band = recordAt(c.file, c.rec.get(name)); return band ? readRamp(band) : undefined; }];
    if (p.segments) return [key, (_, c) => dashes(c).map(PIECES[p.segments])];
    if (p.object !== undefined) return [key, (s, c) => c.link(s[name]) ?? null];
    if (/^center[XYZ]$/.test(key)) return [key, (s) => s.center?.['XYZ'.indexOf(key[6])]];
    if (name === 'wrap_method') return [key, (s) => (s.wrap_method === 'NEAREST_SURFACEPOINT' ? 'NEAREST_SURFACE' : s.wrap_method)];
    return [key, (s) => { const v = s[name]; return typeof p.def === 'string' && v == null ? undefined : v; }];
  }));
}
const FULL_QUIET = /^(use_layer_group_filter|segment_active_index|use_custom_curve)$/;
const GP_QUIET = /^(use_random|step|seed|segment_influence|max_angle|point_density|overshoot_factor|start_length|end_length|center|noise_scale|random_mode)$/;
/** Drawings' modifiers from before Blender 4.3 say the same in other words, and kept their limits beside their settings. */
const OLD_KINDS = { WeightProx: 'WeightProximity' };
const OLD_LIMITS = { layer_name: 'layername', vertex_group_name: 'vgname' };
const olderRecord = (rec) => ({
  ...rec, structName: rec.structName, get: (n) => rec.get(n), has: (n) => rec.has(n),
  sub: (n) => (n === 'influence' ? { get: (f) => (OLD_LIMITS[f] ? rec.get(OLD_LIMITS[f]) : undefined), sub: () => null } : rec.sub(n)),
});

/** The same for a drawing's modifier. */
export function readDrawingModifier(rec, c) {
  const old = /^(\w+)GpencilModifierData$/.exec(rec.structName);
  const kind = KINDS.get(old ? `GreasePencil${OLD_KINDS[old[1]] ?? old[1]}ModifierData` : rec.structName);
  const [ours, map] = GP_MAPS[kind] ?? [];
  if (!ours || !GP_MODIFIERS[ours]) return null;
  const bag = settingsOf(old ? olderRecord(rec) : rec, `MOD|${kind}`);
  if (!old && ours !== 'LINEART') {
    const full = createGPModifier(ours, true);
    const said = [];
    const { influence } = GP_MODIFIERS[ours];
    const every = drawingMap(ours);
    // Line art's neighbours had a map of their own; what they lack is who takes part.
    const own = DRAWING_LINE_MAPS[kind] ? { ...Object.fromEntries(influence.map((k) => [k, every[k]])), ...map } : every;
    fill(full, bag, own, { ...c, rec, target: full, say: (text) => said.push(text), options: (key) => GP_MODIFIERS[ours].props[key]?.options ?? null });
    report(c, c.label, [...said, ...bag.unused((n) => FULL_QUIET.test(n) || dependent(bag, n))]);
    return full;
  }
  const mod = createGPModifier(ours);
  const notes = [];
  const options = (key) => { const o = GP_MODIFIERS[ours].props?.[key]?.options; return Array.isArray(o) ? o : null; };
  fill(mod, bag, { layer: 'tree_node_filter', ...map }, { ...c, rec, target: mod, say: (text) => notes.push(text), options });
  report(c, c.label, [...notes, ...bag.unused((n) => GP_QUIET.test(n) || dependent(bag, n))]);
  return mod;
}

// ─────────────── constraints

/** What blendscene.js has read of a constraint by itself, by Blender's names, so that only the rest is named. */
const CONSTRAINT_READ = {
  ARMATURE: ['use_deform_preserve_volume', 'use_bone_envelopes', 'use_current_location'],
  SPLINE_IK: ['chain_count', 'use_curve_radius', 'use_chain_offset', 'use_even_divisions', 'xz_scale_mode', 'y_scale_mode', 'use_original_scale', 'bulge', 'use_bulge_min', 'use_bulge_max', 'bulge_min', 'bulge_max', 'bulge_smooth'], IK: ['iterations', 'pole_target', 'pole_angle', 'chain_count', 'use_tail'],
  ACTION: ['transform_channel', 'min', 'max', 'frame_start', 'frame_end', 'mix_mode', 'last_slot_identifier', 'use_eval_time', 'eval_time'],
};
const SPACES = { 0: 'WORLD', 1: 'LOCAL', 2: 'POSE', 3: 'LOCAL_WITH_PARENT', 5: 'CUSTOM', 6: 'LOCAL_OWNER_ORIENT' };
/** TRACK_NEGATIVE_X, NEG_X and NX → -X; FORWARD_Y, UP_Y, SAMEVOL_Y… → Y. */
const signed = (word) => (/(NEGATIVE_|NEG_|^N)[XYZ]$/.test(word) ? `-${word.at(-1)}` : word.at(-1));
const asAxis = (name) => (s) => signed(s[name]);
const each3 = (ours, theirs) => Object.fromEntries(['X', 'Y', 'Z'].map((a) => [`${ours}${a}`, theirs.replace('?', a.toLowerCase())]));
const ENDS = { LOCATION: '', ROTATION: '_rot', SCALE: '_scale' };
const rangeOf = (side) => Object.fromEntries(['X', 'Y', 'Z'].flatMap((a) => ['min', 'max'].map((end) => [`${side}${end === 'min' ? 'Min' : 'Max'}${a}`, (s) => s[`${side}_${end}_${a.toLowerCase()}${ENDS[s[`map_${side}`]]}`]])));
const SWITCHES = { ...each3('use', 'use_?'), ...each3('invert', 'invert_?') };
/** The clip a constraint names, or the scene's: '' is the one being worked on. */
const clipOf = (s, c) => (s.use_active_clip ? c.footage?.scene ?? '' : c.footage?.clip(c.raw.get('clip')) ?? 'none');
/** Ours ← Blender's, for the kinds constraints.js works out. */
const CONSTRAINT_MAPS = {
  COPY_LOCATION: { ...SWITCHES, useOffset: 'use_offset' },
  COPY_ROTATION: { ...SWITCHES, eulerOrder: 'euler_order', mix: 'mix_mode' },
  COPY_SCALE: { ...each3('use', 'use_?'), power: 'power', uniform: 'use_make_uniform', useOffset: 'use_offset', addScale: 'use_add' },
  COPY_TRANSFORMS: { removeShear: 'remove_target_shear', mix: 'mix_mode' },
  TRACK_TO: { axis: asAxis('track_axis'), up: asAxis('up_axis'), useTargetZ: 'use_target_z' },
  DAMPED_TRACK: { axis: asAxis('track_axis') },
  LOCKED_TRACK: { axis: asAxis('track_axis'), lock: asAxis('lock_axis') },
  LIMIT_LOCATION: { ...each3('useMin', 'use_min_?'), ...each3('useMax', 'use_max_?'), ...each3('min', 'min_?'), ...each3('max', 'max_?') },
  LIMIT_ROTATION: { ...each3('use', 'use_limit_?'), ...each3('min', 'min_?'), ...each3('max', 'max_?'), eulerOrder: 'euler_order', plainLimit: 'use_legacy_behavior' },
  LIMIT_SCALE: { ...each3('useMin', 'use_min_?'), ...each3('useMax', 'use_max_?'), ...each3('min', 'min_?'), ...each3('max', 'max_?') },
  LIMIT_DISTANCE: { distance: 'distance', limitMode: (s) => s.limit_mode.replace('LIMITDIST_', '') },
  CHILD_OF: { ...each3('useLocation', 'use_location_?'), ...each3('useRotation', 'use_rotation_?'), ...each3('useScale', 'use_scale_?') },
  FLOOR: { offset: 'offset', side: asAxis('floor_location'), useRotation: 'use_rotation' },
  STRETCH_TO: { rest: 'rest_length', volumeMode: 'volume', keepAxis: 'keep_axis', bulge: 'bulge', useBulgeMin: 'use_bulge_min', bulgeMin: 'bulge_min', useBulgeMax: 'use_bulge_max', bulgeMax: (_, c) => tidy(c.raw.get('bulge_max')), bulgeSmooth: 'bulge_smooth' },
  MAINTAIN_VOLUME: { volume: 'volume', axis: asAxis('free_axis'), mode: 'mode' },
  PIVOT: { ...Object.fromEntries(['X', 'Y', 'Z'].map((a, i) => [`offset${a}`, (s) => s.offset[i]])), useRelative: 'use_relative_location', rotationRange: (s) => (s.rotation_range === 'ALWAYS_ACTIVE' ? 'ALWAYS' : signed(s.rotation_range)) },
  FOLLOW_PATH: { followCurve: 'use_curve_follow', axis: asAxis('forward_axis'), up: asAxis('up_axis'), useRadius: 'use_curve_radius', offset: (s, c) => { const path = c.path?.(s.target) ?? { time: 0, length: 100 }; const [fixed, frames] = [s.offset_factor, s.offset]; return tidy(s.use_fixed_location ? fixed : (path.time - frames) / path.length); } },
  CLAMP_TO: { mainAxis: (s) => s.main_axis.replace('CLAMPTO_', ''), cyclic: 'use_cyclic' },
  TRANSFORMATION: {
    extrapolate: 'use_motion_extrapolate', fromType: 'map_from', toType: 'map_to', fromRotation: 'from_rotation_mode', eulerOrder: 'to_euler_order', ...rangeOf('from'), ...rangeOf('to'), mixLocation: 'mix_mode', mixRotation: 'mix_mode_rot', mixScale: 'mix_mode_scale',
    ...Object.fromEntries(['X', 'Y', 'Z'].map((a, i) => [`map${a}`, (s, c) => { void s.map_to_x_from; return 'XYZ'[c.raw.small('map')?.[i] ?? i] ?? a; }])),
  },
  CAMERA_SOLVER: { clip: clipOf },
  OBJECT_SOLVER: { clip: clipOf, object: 'object', camera: (s, c) => (s.camera ? c.link(s.camera) : null), inverse: (s, c) => { const m = tidy(c.raw.get('invmat') ?? []); return m.some((x, i) => Math.abs(x - (i % 5 ? 0 : 1)) > 1e-6) ? m : null; }, pending: (s) => s.set_inverse_pending || undefined },
  FOLLOW_TRACK: {
    clip: clipOf, object: 'object', track: 'track', camera: (s, c) => (s.camera ? c.link(s.camera) : null), depthObject: (s, c) => (s.depth_object ? c.link(s.depth_object) : null), depth: () => 0, use3D: 'use_3d_position', frameMethod: 'frame_method', undistorted: 'use_undistorted_position',
  },
  SHRINKWRAP: {
    mode: 'shrinkwrap_type', wrap: 'wrap_mode', distance: 'distance', axis: asAxis('project_axis'), axisSpace: (_, c) => { const space = SPACES[c.raw.get('projAxisSpace') ?? 0] ?? 'WORLD'; return space === 'CUSTOM' ? 'WORLD' : space; }, limit: 'project_limit', opposite: 'use_project_opposite', cull: 'cull_face', invertCull: 'use_invert_cull', trackNormal: 'use_track_normal', trackAxis: asAxis('track_axis'),
  },
};
/** These work in the world whatever the file says. */
const WORLD_ONLY = new Set(['DAMPED_TRACK', 'LOCKED_TRACK', 'CHILD_OF', 'STRETCH_TO', 'PIVOT', 'FOLLOW_PATH', 'CLAMP_TO', 'SHRINKWRAP', 'CAMERA_SOLVER', 'OBJECT_SOLVER', 'FOLLOW_TRACK']);
/** Ours ← theirs, for the fields an object's constraint may have whatever its kind. */
const CONSTRAINT_FIELDS = {};
const OWN = new Set(['target', 'subtarget', 'influence', 'axis', 'lock', 'volume', 'min', 'max', 'distance', 'rest', 'mode', 'channel', 'mix', 'action', 'offset', 'space', 'minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ', 'chain', 'frameStart', 'frameEnd', 'evalTime', 'useEvalTime', 'pole', 'weight']);
const CONSTRAINT_QUIET = /^(last_slot|use_transform_limit|set_inverse_pending|project_axis_space)|^use_offset$/;

/**
 * Fills what a constraint has beyond what its reader knows, by name, and names what the file changed that it has no place for.
 * `made` is ours, of `kind`; `d` its data in the file and `con` the entry it hangs on.
 */
export function finishConstraint(made, kind, d, con, c, over = null) {
  const key = `CON|${kind === 'TRANSFORMATION' ? 'TRANSFORM' : kind}`;
  if (!SETTINGS[key]) return;
  const bag = settingsOf(d, key, over);
  if (CONSTRAINT_MAPS[kind]) {
    const here = { ...c, raw: d };
    if ('target' in made) made.target = bag.s.target ? c.link(bag.s.target) : null;
    if ('subtarget' in made) made.subtarget = bag.s.subtarget ?? '';
    if (kind === 'CHILD_OF') {
      // Where the target stood when the two were tied; kept only when it is not the middle of the world.
      const inverse = d.get('invmat');
      if (inverse?.some((x, i) => Math.abs(x - (i % 5 ? 0 : 1)) > 1e-6)) made.inverse = tidy(inverse);
      if (bag.s.set_inverse_pending) made.pending = true;
    }
    for (const [ours, from] of Object.entries(CONSTRAINT_MAPS[kind])) { const v = typeof from === 'function' ? from(bag.s, here) : bag.s[from]; if (v !== undefined) made[ours] = v; }
    if ('headTail' in made) made.headTail = tidy(con.get('headtail') ?? 0);
    if (!WORLD_ONLY.has(kind)) {
      made.ownerSpace = SPACES[con.get('ownspace') ?? 0] ?? 'WORLD';
      if ('targetSpace' in made) made.targetSpace = SPACES[con.get('tarspace') ?? 0] ?? 'WORLD';
    }
    if (con.get('space_object') && 'spaceObject' in made) { made.spaceObject = c.link(con.get('space_object')); made.spaceBone = con.get('space_subtarget') ?? ''; }
    report(c, c.label, bag.unused((n) => CONSTRAINT_QUIET.test(n) || (kind === 'TRANSFORMATION' && /^(from|to)_(min|max)_[xyz]|^mix_mode/.test(n))));
    return;
  }
  const take = (name) => void bag.s[name];
  const extra = [];
  take('target');
  if ('subtarget' in made) take('subtarget');
  (CONSTRAINT_READ[kind] ?? []).forEach(take);
  for (const [ours, name] of Object.entries(CONSTRAINT_FIELDS)) if (ours in made && bag.names.includes(name)) made[ours] = bag.s[name];
  if ('space' in made || 'axis' in made) { take('track_axis'); take('lock_axis'); }
  fill(made, bag, Object.fromEntries(Object.keys(made).filter((k) => OWN.has(k) || k in CONSTRAINT_FIELDS).map((k) => [k, () => undefined])), c);
  const notes = [...extra, ...bag.unused((n) => CONSTRAINT_QUIET.test(n))];
  if ((con.get('ownspace') ?? 0) && !('space' in made) && kind !== 'ACTION') notes.push('owner space');
  if ((con.get('tarspace') ?? 0) && !('space' in made) && !('targetSpace' in made)) notes.push('target space');
  if ((con.get('headtail') ?? 0) > 0) notes.push('head_tail');
  report(c, c.label, notes);
}
