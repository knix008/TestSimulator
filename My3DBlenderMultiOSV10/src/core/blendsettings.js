// What a .blend file says about modifiers and constraints, in this program's own settings (simulations: blendphysics.js).
//
// blendsettingtable.js knows where each setting is kept. The maps below say what each of ours is made from: a name of Blender's, or a function of
// them. A setting without a line is found by its name (use_even_offset → useEvenOffset or evenOffset), so one added to a modifier here is read from then
// on. Whatever the file changed and nothing here took is named by `unused`, so the caller can say so.
import { follow, record } from './blendfile.js';
import { SETTINGS } from './blendsettingtable.js';
import { GP_MODIFIERS, createGPModifier } from './gpencil.js';
import { MODIFIERS, createModifier } from './modifiers.js';
import { fbm } from './noise.js';

const DEG = 180 / Math.PI;
/** A 32-bit number as it was typed: 0.1 and not 0.10000000149. */
export const tidy = (x) => (typeof x === 'number' ? (Number.isFinite(x) ? Number(x.toPrecision(7)) : x) : Array.isArray(x) ? x.map(tidy) : x);
export const camel = (name) => name.replace(/_(\w)/g, (_, c) => c.toUpperCase());
export const recordAt = (file, pointer) => { const b = follow(file, pointer); return b ? record(file, file.structs[b.index], b.data) : null; };
const isNull = (pointer) => pointer == null || /^0*$/.test(String(pointer));

const TRIPLES = { use_axis: [8, 16, 32], use_bisect_axis: [256, 512, 1024], use_bisect_flip_axis: [2048, 4096, 8192], flip_axis: [1, 2, 4] };
export const same = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a)) : a === b);

/** The settings of one struct: `s.name` reads one (and counts it as used), `peek` reads without counting, `unused` names what is not as new. */
export function settingsOf(rec, key) {
  const [, rows] = SETTINGS[key];
  const used = new Set();
  const read = (name) => {
    const row = rows[name];
    if (!row) return undefined;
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
    if (how) return how[v] ?? def;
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
const WEIGHT_FALLOFFS = ['LINEAR', 'SHARP', 'SMOOTH', 'ROOT', 'ICON_SPHERE', 'RANDOM', 'STEP'];
/** One switch here for all axes: true when the file has it on for those that count. */
const agreed = (axes, flags, c, name) => {
  const asked = flags.filter((_, k) => axes[k]);
  if (asked.some(Boolean) && !asked.every(Boolean)) c.say(`${name} on some axes only`);
  return asked.some(Boolean);
};
const uvData = (s) => s.use_loop_data && s.data_types_loops.includes('UV');

// ─────────────── modifiers

/** Ours ← Blender's. Fields of the same name, and `vertexGroup`/`invertGroup`, need no line. */
const MODIFIER_MAPS = {
  SUBSURF: { levels: 'levels', limitSurface: 'use_limit_surface' },
  MIRROR: {
    x: (s) => s.use_axis[0], y: (s) => s.use_axis[1], z: (s) => s.use_axis[2], merge: 'use_mirror_merge', mergeDistance: 'merge_threshold', object: link('mirror_object'),
    bisect: (s, c) => agreed(s.use_axis, s.use_bisect_axis, c, 'use_bisect_axis'),
    flip: (s, c) => agreed(s.use_axis.map((on, k) => on && s.use_bisect_axis[k]), s.use_bisect_flip_axis, c, 'use_bisect_flip_axis'),
  },
  ARRAY: {
    count: 'count', fit: 'fit_type', fitLength: 'fit_length', curve: link('curve'), merge: 'use_merge_vertices', mergeDistance: 'merge_threshold',
    object: (s, c) => (s.use_object_offset ? c.link(s.offset_object) : null),
  },
  SOLIDIFY: { thickness: 'thickness', offset: 'offset', evenThickness: 'use_even_offset', fillRim: 'use_rim', onlyRim: 'use_rim_only', flip: 'use_flip_normals' },
  BEVEL: {
    width: 'width', segments: 'segments', profile: 'profile', affect: 'affect',
    angle: (s, c) => { const [limit, a] = [s.limit_method, s.angle_limit]; if (limit === 'ANGLE' || 'limitMethod' in c.target) return a; if (limit !== 'NONE') c.say(`limit_method ${limit}`); return 0; },
  },
  DECIMATE: { mode: (s) => (s.decimate_type === 'DISSOLVE' ? 'PLANAR' : s.decimate_type), ratio: 'ratio', angle: 'angle_limit' },
  BOOLEAN: { operation: 'operation', object: link('object'), selfIntersection: (s) => s.solver === 'EXACT' && s.use_self },
  SKIN: { branchSmoothing: 'branch_smoothing', symmetryX: 'use_x_symmetry', symmetryY: 'use_y_symmetry', symmetryZ: 'use_z_symmetry', smoothShade: 'use_smooth_shade' },
  SCREW: { angle: 'angle', steps: 'steps', height: 'screw_offset', axis: 'axis' },
  WELD: { distance: 'merge_threshold' },
  WIREFRAME: { thickness: 'thickness' },
  EDGE_SPLIT: { angle: (s) => (s.use_edge_angle ? s.split_angle : 180) },
  BUILD: { start: 'frame_start', length: 'frame_duration' },
  MASK: { group: 'vertex_group', invert: 'invert_vertex_group' },
  OCEAN: {
    resolution: (s) => s.viewport_resolution ** 2, size: (s) => s.spatial_size * s.size, waveScale: 'wave_scale', windSpeed: 'wind_velocity', windAngle: 'wave_direction', choppiness: 'choppiness', seed: 'random_seed',
    useFoam: 'use_foam', foamCoverage: 'foam_coverage', spectrum: 'spectrum', fetch: 'fetch_jonswap', sharpenPeak: 'sharpen_peak_jonswap', depth: 'depth', useSpray: 'use_spray', invertSpray: 'invert_spray',
  },
  WAVE: { height: 'height', width: 'width', speed: 'speed' },
  SMOOTH: { factor: 'factor', iterations: 'iterations' },
  SIMPLE_DEFORM: { mode: 'deform_method', angle: (s) => (['TWIST', 'BEND'].includes(s.deform_method) ? s.angle : 45), factor: 'factor', axis: 'deform_axis' },
  CAST: { factor: 'factor', radius: 'radius' },
  SHRINKWRAP: {
    object: link('target'), offset: 'offset', mode: choose('wrap_method', ['NEAREST_SURFACE', 'NEAREST_VERTEX', 'PROJECT'], { NEAREST_SURFACEPOINT: 'NEAREST_SURFACE' }),
    axis: (s, c) => {
      const on = ['x', 'y', 'z'].filter((a) => s[`use_project_${a}`]);
      if (c.target.mode === 'PROJECT' && on.length !== 1) c.say(on.length ? 'projection along several axes' : 'projection along the normals');
      return (on[0] ?? 'z').toUpperCase();
    },
    positive: 'use_positive_direction', negative: 'use_negative_direction',
  },
  LATTICE: { object: link('object') },
  ARMATURE: { object: link('object') },
  CURVE: { object: link('object'), axis: 'deform_axis' },
  HOOK: {
    object: link('object'), strength: 'strength', radius: (s) => (s.falloff_type === 'NONE' ? 0 : s.falloff_radius),
    falloffType: (s, c) => (s.falloff_type === 'NONE' ? 'CONSTANT' : falloff(HOOK_FALLOFFS)(s, c)),
  },
  WARP: {
    objectFrom: link('object_from'), objectTo: link('object_to'), strength: 'strength', radius: (s) => (s.falloff_type === 'NONE' ? 1e6 : s.falloff_radius),
    falloffType: (s, c) => (s.falloff_type === 'NONE' ? 'CONSTANT' : falloff(HOOK_FALLOFFS)(s, c)),
  },
  LAPLACIANSMOOTH: { factor: 'lambda_factor', border: 'lambda_border', iterations: 'iterations', x: 'use_x', y: 'use_y', z: 'use_z', preserveVolume: 'use_volume_preserve' },
  CORRECTIVE_SMOOTH: { factor: 'factor', iterations: 'iterations', restSource: 'rest_source', onlySmooth: 'use_only_smooth', pinBoundary: 'use_pin_boundary' },
  MESH_DEFORM: { object: link('object') },
  VOLUME_TO_MESH: { object: link('object'), gridName: 'grid_name', threshold: 'threshold', adaptivity: 'adaptivity', smoothShade: 'use_smooth_shade', resolutionMode: 'resolution_mode', voxelAmount: 'voxel_amount', voxelSize: 'voxel_size' },
  MESH_TO_VOLUME: { object: link('object'), density: 'density', interiorBand: 'interior_band_width', resolutionMode: 'resolution_mode', voxelAmount: 'voxel_amount', voxelSize: 'voxel_size' },
  SURFACE_DEFORM: { object: link('target'), strength: 'strength' },
  EXPLODE: { showUnborn: 'show_unborn', showDead: 'show_dead' },
  PARTICLE_INSTANCE: { object: link('object'), system: 'particle_system_index', amount: 'particle_amount' },
  WEIGHTED_NORMAL: { mode: 'mode', weight: 'weight', threshold: 'thresh', keepSharp: 'keep_sharp' },
  NORMAL_EDIT: { mode: 'mode', object: link('target'), mixFactor: 'mix_factor', mixMode: 'mix_mode', parallel: 'use_direction_parallel' },
  DATA_TRANSFER: {
    object: link('object'), vertexGroups: (s) => s.use_vert_data && s.data_types_verts.includes('VGROUP_WEIGHTS'), mixFactor: 'mix_factor', maxDistance: (s) => (s.use_max_distance ? s.max_distance : 0),
    colors: (s) => (s.use_loop_data && s.data_types_loops.includes('COLOR_CORNER')) || (s.use_vert_data && s.data_types_verts.includes('COLOR_VERTEX')),
    uvs: uvData, normals: (s) => s.use_loop_data && s.data_types_loops.includes('CUSTOM_NORMAL'),
  },
  UV_PROJECT: {
    object: (s, c) => { const list = (c.rec.get('projectors') ?? []).map((p) => c.link(p)).filter(Boolean); if (s.projector_count > 1) c.say(`${s.projector_count} projectors, the first is used`); return list[0] ?? null; },
    aspectX: (s, c) => tidy(c.rec.get('aspectx') ?? 1), aspectY: (s, c) => tidy(c.rec.get('aspecty') ?? 1), scaleX: 'scale_x', scaleY: 'scale_y',
  },
  UV_WARP: {
    offsetU: (s) => s.offset[0], offsetV: (s) => s.offset[1], scaleU: (s) => s.scale[0], scaleV: (s) => s.scale[1], angle: 'rotation', centerU: (s) => s.center[0], centerV: (s) => s.center[1],
    objectFrom: link('object_from'), objectTo: link('object_to'),
  },
  VERTEX_WEIGHT_EDIT: { group: 'vertex_group', falloffType: falloff(WEIGHT_FALLOFFS), invert: 'invert_falloff', defaultWeight: 'default_weight', useAdd: 'use_add', addThreshold: 'add_threshold', useRemove: 'use_remove', removeThreshold: 'remove_threshold' },
  VERTEX_WEIGHT_MIX: { group: 'vertex_group_a', groupB: 'vertex_group_b', defaultWeight: 'default_weight_a', defaultWeightB: 'default_weight_b', mixSet: 'mix_set', mixMode: 'mix_mode', mixFactor: 'mask_constant' },
  VERTEX_WEIGHT_PROXIMITY: { group: 'vertex_group', object: link('target'), mode: 'proximity_mode', minDistance: 'min_dist', maxDistance: 'max_dist', falloffType: falloff(WEIGHT_FALLOFFS) },
};

/** Settings not worth naming: how something is shown or computed, or another word for one that was read. */
const QUIET = {
  SUBSURF: ['render_levels', 'quality', 'uv_smooth'], MULTIRES: ['quality', 'uv_smooth'], MIRROR: ['use_clip', 'bisect_threshold'],
  ARRAY: ['use_constant_offset', 'constant_offset_displace', 'use_relative_offset', 'relative_offset_displace'], SCREW: ['render_steps'], BEVEL: ['width_pct', 'loop_slide'],
  BOOLEAN: ['solver', 'double_threshold', 'use_hole_tolerant'], OCEAN: ['resolution', 'frame_start', 'frame_end', 'foam_layer_name', 'spray_layer_name', 'use_normals', 'bake_foam_fade'],
  SIMPLE_DEFORM: ['angle', 'factor'], HOOK: ['center'], SURFACE_DEFORM: ['falloff', 'use_sparse_bind'], MESH_DEFORM: ['precision', 'use_dynamic_bind'],
};

/** How many separate pieces a mesh is in. */
function pieces(mesh) {
  const up = mesh.verts.map((_, i) => i);
  const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (const face of mesh.faces) for (const v of face) up[root(v)] = root(face[0]);
  return new Set(mesh.faces.map((face) => root(face[0]))).size;
}

/** Modifiers that need more than names and values. Each returns the modifier, or null when it cannot be carried over. */
const SPECIAL = {
  DECIMATE: (mod) => (optionsOf('DECIMATE', 'mode')?.includes(mod.mode) ?? true ? mod : null),
  SKIN: (mod) => { mod.method = 'QUADS'; return mod; },
  MULTIRES: (mod, bag, c) => { mod.levels = c.rec.get('lvl') ?? 1; mod.total = c.rec.get('totlvl') ?? 1; mod.sculptLevels = c.rec.get('sculptlvl') ?? mod.total; mod.renderLevels = c.rec.get('renderlvl') ?? mod.total; return mod; },
  REMESH: (mod, { s }, c) => {
    mod.mode = s.mode;
    if (mod.mode === 'SHARP') mod.sharpness = s.sharpness;
    else void s.sharpness;
    const [depth, scale, size] = [s.octree_depth, s.scale, s.voxel_size];
    void s.use_smooth_shade;
    // Blender drops small loose pieces; here they stay, which only shows where there are any.
    const drops = s.use_remove_disconnected && s.threshold > 0;
    if (drops && mod.mode !== 'VOXEL' && c.mesh && pieces(c.mesh) > 1) c.say('use_remove_disconnected');
    mod.smooth = mod.mode === 'VOXEL';
    // Octree cells: the longest side, widened by its scale setting, halved depth times.
    mod.voxelSize = mod.mode === 'VOXEL' ? size : Math.max(...c.size()) / Math.max(1e-6, scale) / 2 ** depth;
    return mod;
  },
  DISPLACE: (mod, { s }, c) => {
    mod.strength = s.strength;
    mod.midlevel = s.mid_level;
    const texture = c.name(c.rec.get('texture'));
    if (texture) c.say(`texture ${texture} (this program's noise stands in for it)`);
    // Without a texture the whole surface moves by the same amount: noise so wide that it is one value, with that value taken off.
    else { mod.scale = 0; mod.midlevel = tidy(fbm(0, 0, 0) - (1 - s.mid_level)); }
    return mod;
  },
  ARRAY: (mod, { s }, c) => {
    const constant = s.use_constant_offset ? s.constant_offset_displace : [0, 0, 0];
    const relative = s.use_relative_offset ? s.relative_offset_displace : [0, 0, 0];
    const set = (size) => ['X', 'Y', 'Z'].forEach((a, k) => { mod[`offset${a}`] = constant[k] + relative[k] * size[k]; });
    set(relative.some(Boolean) ? c.size() : [0, 0, 0]);
    // What reaches it may be another size than the mesh itself; that is known once every object is in its place.
    if (relative.some(Boolean)) c.later?.(mod, set);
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
export function readModifier(rec, c) {
  const kind = KINDS.get(rec.structName);
  if (!kind || !MODIFIERS[kind] || kind === 'NODES') return null;
  const bag = settingsOf(rec, `MOD|${kind}`);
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
};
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
  CHILD_OF: ['set_inverse_pending'], LIMIT_DISTANCE: ['distance'], FLOOR: ['offset'], LIMIT_SCALE: ['min_x', 'max_x', 'use_min_x', 'use_max_x'], STRETCH_TO: ['rest_length', 'volume'],
  LIMIT_ROTATION: ['use_limit_x', 'use_limit_y', 'use_limit_z', 'min_x', 'min_y', 'min_z', 'max_x', 'max_y', 'max_z'],
  LIMIT_LOCATION: ['use_min_x', 'use_min_y', 'use_min_z', 'use_max_x', 'use_max_y', 'use_max_z', 'min_x', 'min_y', 'min_z', 'max_x', 'max_y', 'max_z'],
  SHRINKWRAP: ['target', 'shrinkwrap_type', 'distance', 'project_axis'], SPLINE_IK: ['chain_count', 'use_curve_radius'], IK: ['iterations', 'pole_target', 'pole_angle', 'chain_count', 'use_tail'],
  ACTION: ['transform_channel', 'min', 'max', 'frame_start', 'frame_end', 'mix_mode', 'last_slot_identifier', 'use_eval_time', 'eval_time'],
};
/** Ours ← theirs, for the fields an object's constraint may have whatever its kind. */
const CONSTRAINT_FIELDS = { useX: 'use_x', useY: 'use_y', useZ: 'use_z', followCurve: 'use_curve_follow' };
const OWN = new Set(['target', 'subtarget', 'influence', 'axis', 'lock', 'volume', 'min', 'max', 'distance', 'rest', 'mode', 'channel', 'mix', 'action', 'offset', 'space', 'minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ', 'chain', 'frameStart', 'frameEnd', 'evalTime', 'useEvalTime', 'pole', 'weight']);
const CONSTRAINT_QUIET = /^(euler_order|to_euler_order|from_rotation_mode|last_slot|use_legacy|use_transform_limit)/;

/**
 * Fills what a constraint has beyond what its reader knows, by name, and names what the file changed that it has no place for.
 * `made` is ours, of `kind`; `d` its data in the file and `con` the entry it hangs on.
 */
export function finishConstraint(made, kind, d, con, c) {
  const key = `CON|${kind === 'TRANSFORMATION' ? 'TRANSFORM' : kind}`;
  if (!SETTINGS[key]) return;
  const bag = settingsOf(d, key);
  const take = (name) => void bag.s[name];
  const extra = [];
  take('target');
  if ('subtarget' in made) take('subtarget');
  (CONSTRAINT_READ[kind] ?? []).forEach(take);
  if (kind === 'TRANSFORMATION') bag.names.filter((n) => /^(map_from|map_to$|from_m|to_m)/.test(n)).forEach(take);
  for (const [ours, name] of Object.entries(CONSTRAINT_FIELDS)) if (ours in made && bag.names.includes(name)) made[ours] = bag.s[name];
  if (kind === 'MAINTAIN_VOLUME') { made.volume = bag.s.volume; made.axis = bag.s.free_axis.slice(-1); }
  if (kind === 'FOLLOW_PATH') {
    // A place along the path is a share of it here. A path with a time of its own says where its riders are, less the offset in frames.
    const path = c.path?.(bag.s.target) ?? { time: 0, length: 100 };
    const [fixed, frames] = [bag.s.offset_factor, bag.s.offset];
    made.offset = tidy(bag.s.use_fixed_location ? fixed : (path.time - frames) / path.length);
  }
  // An object turns its −Z to what it tracks; a bone, or whatever has an axis of its own, says which.
  if (kind === 'DAMPED_TRACK' && !('axis' in made) && bag.peek('track_axis') !== 'TRACK_NEGATIVE_Z') extra.push(`track_axis ${bag.s.track_axis}`);
  if ('space' in made || 'axis' in made) { take('track_axis'); take('lock_axis'); }
  fill(made, bag, Object.fromEntries(Object.keys(made).filter((k) => OWN.has(k) || k in CONSTRAINT_FIELDS).map((k) => [k, () => undefined])), c);
  const notes = [...extra, ...bag.unused((n) => CONSTRAINT_QUIET.test(n))];
  if ((con.get('ownspace') ?? 0) && !('space' in made) && kind !== 'ACTION') notes.push('owner space');
  if ((con.get('tarspace') ?? 0) && !('space' in made) && !('targetSpace' in made)) notes.push('target space');
  if ((con.get('headtail') ?? 0) > 0) notes.push('head_tail');
  report(c, c.label, notes);
}
