// `bpy` with the names real Blender scripts use, over this program's own document. Each thing of the document (an object, a
// mesh, a material, a node, a modifier...) is seen through a facade: names listed for its kind are translated (units too:
// Blender's angles are radians, the document's are degrees), and every other name reads and writes the document's own field,
// so scripts written against the raw fields keep working. A name neither side knows is an AttributeError, and a setting
// Blender has but this program does not is said in the output, never silently swallowed.
import { GLOW_SAMPLING } from './glowlights.js';
import { objectMotion } from './motion.js';
import { sceneAudio } from './speakersound.js';
import { createCurveApi } from './bpycurves.js';
import { createTextureApi } from './bpytextures.js';
import { createKeyingApi } from './bpykeying.js';
import { createRigApi } from './bpyrig.js';
import { HANDLE_NAMES } from './animops.js';
import { activeUVName, addUVMap, removeUVMap, renameUVMap, renderedUVName, setActiveUVMap, setRenderedUVMap, uvMapsOf, uvsOf } from './uvmaps.js';
import { FCURVE_MODIFIERS, autoHandles, curveEnds, deleteKey, insertKey, newFModifier, setInterp, settleEnds, sideType, startCurve } from './anim.js';
import { scriptModifier } from './fmodnames.js';
import {
  CONSTRAINTS, activeObject, addObject, createConstraint, defaultCamera, defaultLight, defaultMaterial, evaluatedMesh, getObject, newId, removeObject, rotationFromQuat, rotationQuat, selectedObjects, setFrame, worldMatrix,
} from './doc.js';
import { MODIFIERS, createModifier } from './modifiers.js';
import { boundingBox, createMesh, cylinderMesh, edgeMap, faceArea, faceCenter, faceNormal, selectedFaces, vertexNormals } from './mesh.js';
import { syncImageNode } from './comp/imagelayers.js';
import { EXTRA_SOCKETS, NODE_TYPES, addLink, createNode, defaultCompositorGraph, defaultGeometryGraph, defaultShaderGraph, defaultWorldGraph, nodeSockets } from './nodes.js';
import { TREE_TYPES, addNodeSocket, clearNodeSockets, customNodeSpec, isCustomTree, newCustomTree, removeNodeSocket, socketDefault, startCustomNode } from './customnodes.js';
import { allOps, bindNow, getOp, run as runOp, touch } from './ops.js';
import { Euler, Matrix, Quaternion, Vector } from './pymath.js';
import { orientationSlotsOf, toolSettingsOf } from './transformops.js';
import { collisionOf } from './clothsettings.js';
import { defaultFieldWeights } from './fields.js';
import { POINT_CACHE_SPEC, jointSpec, particleEditOf, pointCacheOf, rigidWorldSpec, simSpecs, systemsApi, upgradeRigidConstraint } from './bpyphysics.js';
import { createSceneApi } from './bpyscene.js';
import { EFFECTS, EFFECT_TYPES, bpyName, effectsOf } from './gpencilfx.js';
import { addEffect, moveEffect } from './gpencilfxops.js';

const DEG = Math.PI / 180;
/** The document's own value behind a facade. */
export const RAW = Symbol('raw');
/** What a list knows besides its items: { name: value or function, lookup(name), set(index, value), refresh() }. */
export const API = Symbol('api');
/** Where obj["name"] goes. */
export const ITEMS = Symbol('items');
/** What an object's own property is: its record from bpy.props, asked by name. */
export const SPECS = Symbol('specs');
/** The RNA type a facade stands for, and the family it belongs to: { kind: 'Subdivision Surface', family: 'Modifier' } (isinstance). */
export const KIND = Symbol('kind');

export const raw = (v) => (v && typeof v === 'object' ? v[RAW] ?? v : v);
/** Keeps a list that a script holds in step with the document: `nodes = tree.nodes` sees the nodes added later. */
const live = (l, again) => {
  if (Array.isArray(l) && l[API] && !l[API].refresh) {
    l[API].refresh = (held) => { const now = again(); if (now !== held) held.splice(0, held.length, ...now); };
  }
  return l;
};
const liveGetters = (o) => new Proxy(o, { get: (t, key) => { const v = Reflect.get(t, key); return typeof key === 'string' ? live(v, () => Reflect.get(t, key)) : v; } });
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

/** Blender settings that have no counterpart here, and change nothing essential: accepted, and said once. */
const SOFT = new Set(`blend_method shadow_method use_backface_culling use_screen_refraction refraction_depth show_transparent_back surface_render_method diffuse_roughness line_color pass_index use_fake_user
use_auto_smooth auto_smooth_angle use_clamp_overlap limit_method offset_type miter_outer miter_inner use_clip use_axis_bisect use_even_offset use_rim use_quality_normals render_levels quality use_limit_surface boundary_smooth uv_smooth subdivision_type
solver double_threshold offset use_merge_vertices use_smooth_shade render_steps fill_mode dimensions twist_mode align_x align_y space_character space_line space_word offset_x offset_y font shear underline_position use_fill_caps use_path path_duration order_u order_v use_endpoint_u use_endpoint_v use_smooth tilt weight
shadow_buffer_bias shadow_cascade_max_distance use_contact_shadow diffuse_factor specular_factor volume_factor use_soft_falloff shape size_y spread angle display_size show_in_front show_name show_wire show_bounds display_bounds_type shift_x shift_y passepartout_alpha show_passepartout show_composition_thirds aperture_blades aperture_rotation aperture_ratio focus_subtarget use_dof_preview sensor_height sensor_fit lens_unit
filepath image_settings file_format color_mode color_depth use_file_extension use_overwrite use_compositing use_sequencer use_persistent_data threads_mode threads device feature_set preview_samples adaptive_threshold use_adaptive_sampling caustics_reflective caustics_refractive denoiser tile_size use_bloom bloom_intensity bloom_threshold use_gtao gtao_distance use_ssr use_ssr_refraction use_raytracing use_shadows volumetric_tile_size taa_samples
interpolation projection extension noise_dimensions normalize use_clamp clamp_result clamp_factor data_type factor_mode feature distance voronoi_dimensions musgrave_type wave_type bands_direction rings_direction wave_profile gradient_type vector_type color_space space uv_map subsurface_method distribution sky_type sun_elevation sun_rotation sun_disc hide width height use_custom_color color_tag color_mode hue_interpolation
owner_space target_space head_tail use_offset use_x use_y use_z invert_x invert_y invert_z track_axis up_axis use_target_z lock_axis forward_axis use_fixed_location use_transform_limit use_bulge_min use_bulge_max bulge keep_axis
view_settings look display_settings display_device sync_mode use_preview_range frame_step use_nodes is_shadow_catcher cycles use_auto_smooth_normals active_index rotation_axis displacement_method displacement use_screen_refraction bevel_mode use_replace use_boundary use_even use_crease cycles_visibility use_object_offset offset_object use_curve_radius use_stretch fit_type fit_length curve geometry_mode settings use_x use_y use_z roughness_texture noise_scale noise_depth noise_basis noise_type use_freestyle_old tag collision_margin use_margin use_deactivation mesh_source linear_damping lock_location lock_rotation lock_scale`.split(/\s+/));

const VIEWS = ['FILMIC', 'STANDARD', 'AGX'];
const ENGINES = { CYCLES: 'PATH', BLENDER_EEVEE: 'REALTIME', BLENDER_EEVEE_NEXT: 'REALTIME', BLENDER_WORKBENCH: 'REALTIME' };

const newCurveModifier = (type, raise) => { if (!Object.hasOwn(FCURVE_MODIFIERS, type)) raise('TypeError', `enum "${type}" not found in the modifiers of a curve`); return newFModifier(type); };

/** `deps` from the interpreter: raise(type, message), native(name, fn(args, kwargs)), toJS, note(text), PySet. */
export function createBpy(ctx, deps) {
  const { raise, native, toJS, PySet } = deps;
  const said = new Set();
  const note = (text) => { if (!said.has(text)) { said.add(text); deps.note(text); } };
  const num = (x) => Number(toJS(x));
  /** A method whose arguments may come by position or by name; gets them as one object. */
  const M = (name, names, fn) => native(name, (args, kwargs) => {
    const a = {};
    args.forEach((v, i) => { a[names[i] ?? i] = toJS(v); });
    for (const [k, v] of kwargs ?? []) a[k] = toJS(v);
    const out = fn(a);
    return out === undefined ? null : out;
  });

  // ── Views on arrays: a vector whose numbers are the document's, converted on the way
  const vec = (source, { get = (x) => x, set = (x) => x, size = null, order = null } = {}) => {
    const read = Array.from({ length: size ?? source.length }, (_, i) => get(source[i] ?? 0, i));
    const v = order ? Euler.make(read, order) : Vector.from3(read);
    return new Proxy(v, {
      set(target, key, value) {
        if (typeof key === 'string' && /^\d+$/.test(key)) { const x = num(value); target[key] = x; if (Number(key) < source.length) source[key] = set(x, Number(key)); touch(ctx); return true; }
        return Reflect.set(target, key, value);
      },
    });
  };
  const fill = (target, values, set = (x) => x) => { const v = Array.isArray(values) ? values : target.map(() => values); target.forEach((_, i) => { if (v[i] !== undefined) target[i] = set(Number(v[i]), i); }); };
  const vecProp = (key, options) => ({ get: (o) => vec(o[key] ??= [0, 0, 0], options), set: (o, v) => fill(o[key] ??= [0, 0, 0], v, options?.set) });
  const angles = { get: (x) => x * DEG, set: (x) => x / DEG };
  const angle = (key) => ({ get: (o) => o[key] * DEG, set: (o, v) => { o[key] = v / DEG; } });
  const alias = (key) => ({ get: (o) => o[key], set: (o, v) => { o[key] = v; } });
  /** A colour: three numbers here, four there. */
  const color = (read, write = null) => ({ get: (o) => { const c = read(o); return vec(c, { size: 4, get: (x, i) => (i === 3 ? c[3] ?? 1 : x) }); }, set: (o, v) => { fill(read(o), v); write?.(o, v); } });
  const ref = (key) => ({ get: (o) => wrapObject(getObject(ctx.doc, o[key])), set: (o, v) => { o[key] = raw(v)?.id ?? null; } });
  const list = (items, api = {}) => { const l = [...items]; l[API] = api; return l; };

  // ── Facades
  const cache = new WeakMap();
  const facade = (o, kind, spec, { soft = false, items = null, key = kind, family = null } = {}) => {
    if (!o) return null;
    let kinds = cache.get(o);
    if (!kinds) cache.set(o, (kinds = new Map()));
    if (kinds.has(key)) return kinds.get(key);
    const field = (key) => (key in o ? key : camel(key) in o ? camel(key) : null);
    const p = new Proxy(o, {
      has: (_, key) => key === RAW || key === SPECS || key === KIND || key in spec || (typeof key === 'string' ? Boolean(deps.custom?.has(kind, key)) || Boolean(field(key)) || (soft && SOFT.has(key)) : key in o),
      get(_, key) {
        if (key === RAW) return o;
        if (key === KIND) return { kind, family };
        if (key === ITEMS) return items?.(o);
        if (key === SPECS) return (name) => deps.custom?.spec(kind, name);
        if (typeof key !== 'string') return o[key];
        const s = spec[key];
        if (s !== undefined) return s?.get ? live(s.get(o), () => s.get(o)) : s;
        if (deps.custom?.has(kind, key)) return deps.custom.get(kind, o, key);
        const f = field(key);
        return f ? o[f] : undefined;
      },
      set(_, key, value) {
        const v = raw(value);
        const s = spec[key];
        if (s !== undefined) {
          if (!s?.set) raise('AttributeError', `${kind}.${key} is read-only`);
          s.set(o, value);
        } else if (deps.custom?.has(kind, key)) deps.custom.set(kind, o, key, v);
        else {
          const f = field(key);
          if (f) {
            const old = o[f];
            if (typeof old === 'number' && typeof v !== 'number' && typeof v !== 'boolean') raise('TypeError', `${kind}.${key} expected a number`);
            o[f] = Array.isArray(old) && Array.isArray(v) ? old.map((x, i) => v[i] ?? x) : v;
          } else if (SOFT.has(key)) note(`${kind}.${key} has no effect in this program`);
          // A field of the document's own, not set until now: they are the ones with a capital inside.
          else if (/[A-Z]/.test(key)) o[key] = v;
          else raise('AttributeError', `'${kind}' object has no attribute '${key}'`);
        }
        touch(ctx);
        return true;
      },
    });
    kinds.set(key, p);
    return p;
  };

  // ── Animation: the same methods on everything that can be keyed
  const PATHS = { rotation_euler: 'rotation', hide_viewport: 'hide', hide_render: 'hideRender' };
  const keyPaths = (o, path, index, prefix = '') => {
    let p = prefix ? `${prefix}` : PATHS[path] ?? path;
    if (!prefix && o[p] === undefined && o[camel(p)] !== undefined) p = camel(p);
    const value = p.split('.').reduce((v, k) => v?.[k], o);
    if (value === undefined || typeof value === 'string') raise('TypeError', `property "${path}" not found or cannot be animated`);
    if (!Array.isArray(value)) return [p];
    return (index >= 0 ? [index] : value.map((_, i) => i)).map((i) => `${p}.${i}`);
  };
  const animated = (owner, prefix = null) => ({
    keyframe_insert: M('keyframe_insert', ['data_path', 'index', 'frame', 'group'], ({ data_path: path, index = -1, frame = ctx.doc.frame, group = '' }, o = owner()) => {
      for (const p of keyPaths(o, path, index, prefix?.() ?? '')) { const fresh = !o.anim?.fcurves?.[p]; insertKey(o, p, Number(frame)); if (fresh && group) ((o.anim.meta ??= {})[p] ??= {}).group = String(group); }
      touch(ctx);
      return true;
    }),
    keyframe_delete: M('keyframe_delete', ['data_path', 'index', 'frame'], ({ data_path: path, index = -1, frame = ctx.doc.frame }, o = owner()) => {
      let any = false;
      for (const p of keyPaths(o, path, index, prefix?.() ?? '')) any = deleteKey(o, p, Number(frame)) || any;
      return any;
    }),
  });
  const FROM_PATHS = { rotation: 'rotation_euler', hide: 'hide_viewport', hideRender: 'hide_render' };
  const handleName = (type) => Object.keys(HANDLE_NAMES).find((n) => HANDLE_NAMES[n] === type) ?? type;
  const curveView = (owner, path, keys) => {
    const [, stem, at] = path.match(/^(.*?)(?:\.(\d))?$/);
    const turn = stem === 'rotation' ? DEG : 1;
    const settle = () => { autoHandles(keys, curveEnds(owner.anim, path)); settleEnds(owner.anim); };
    const points = keys.map((k) => ({
      get co() { return Vector.from3([k.f, k.v * turn]); }, set co(v) { [k.f, k.v] = [v[0], v[1] / turn]; },
      get interpolation() { return k.interp; }, set interpolation(v) { setInterp(k, v); },
      get easing() { return k.easing ?? 'AUTO'; }, set easing(v) { k.easing = v.replace('EASE_', ''); },
      get back() { return k.back ?? 1.70158; }, set back(v) { k.back = v; },
      get amplitude() { return k.amplitude ?? 0; }, set amplitude(v) { k.amplitude = v; },
      get period() { return k.period ?? 0; }, set period(v) { k.period = v; },
      get handle_left_type() { return handleName(sideType(k, 'L')); }, set handle_left_type(v) { k.typeL = HANDLE_NAMES[v] ?? v; settle(); },
      get handle_right_type() { return handleName(sideType(k, 'R')); }, set handle_right_type(v) { k.typeR = HANDLE_NAMES[v] ?? v; settle(); },
      get handle_left() { return Vector.from3([k.hl?.[0] ?? k.f, (k.hl?.[1] ?? k.v) * turn]); }, set handle_left(v) { k.hl = [v[0], v[1] / turn]; },
      get handle_right() { return Vector.from3([k.hr?.[0] ?? k.f, (k.hr?.[1] ?? k.v) * turn]); }, set handle_right(v) { k.hr = [v[0], v[1] / turn]; },
      get type() { return k.type ?? 'KEYFRAME'; }, set type(v) { if (v === 'KEYFRAME') delete k.type; else k.type = v; },
      get select_control_point() { return Boolean(k.sel); }, set select_control_point(v) { if (v) k.sel = true; else delete k.sel; },
    }));
    const view = {
      data_path: FROM_PATHS[stem] ?? stem, array_index: Number(at ?? 0), update: () => { settle(); touch(ctx); return null; },
      get auto_smoothing() { return owner.anim.meta?.[path]?.smooth ? 'CONT_ACCEL' : 'NONE'; }, set auto_smoothing(v) { const m = ((owner.anim.meta ??= {})[path] ??= {}); if (v === 'CONT_ACCEL') m.smooth = true; else delete m.smooth; settle(); touch(ctx); },
      keyframe_points: list(points, {
        insert: M('insert', ['frame', 'value'], ({ frame, value }) => { insertKey(owner, path, Number(frame), value / turn); touch(ctx); return curveView(owner, path, owner.anim.fcurves[path]).keyframe_points.find((p) => p.co[0] === Number(frame)); }),
        add: M('add', ['count'], () => raise('RuntimeError', 'use keyframe_points.insert(frame, value)')),
      }),
      get extrapolation() { return owner.anim.extrapolation?.[path] ?? 'CONSTANT'; }, set extrapolation(v) { (owner.anim.extrapolation ??= {})[path] = v; touch(ctx); },
      modifiers: list((owner.anim.modifiers?.[path] ?? []).map((m) => scriptModifier(m, () => touch(ctx))), { new: M('new', ['type'], ({ type }) => { const m = newCurveModifier(type, raise); ((owner.anim.modifiers ??= {})[path] ??= []).push(m); touch(ctx); return scriptModifier(m, () => touch(ctx)); }) }),
    };
    return view;
  };
  // Actions made by name: each is the animation of the object it is given to, so its curves are that object's.
  const actions = new Map();
  const actionOwner = new WeakMap();
  const newAction = (name) => {
    const own = { location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], anim: { fcurves: {}, nla: [] } };
    const action = {
      name: freeName([...actions.values()], name), use_fake_user: false,
      get fcurves() { const o = actionOwner.get(action) ?? own; return ownAction(o).fcurves; },
    };
    actionOwner.set(action, own);
    actions.set(action.name, action);
    return action;
  };
  const ownAction = (o) => ({
    name: `${o.name ?? ''}Action`,
    fcurves: list(Object.entries(o.anim.fcurves).map(([p, k]) => curveView(o, p, k)), {
      find: M('find', ['data_path', 'index'], ({ data_path: p, index = 0 }) => { const key = [p, `${PATHS[p] ?? p}.${index}`, PATHS[p]].find((x) => o.anim.fcurves[x]); return key ? curveView(o, key, o.anim.fcurves[key]) : null; }),
      new: M('new', ['data_path', 'index'], ({ data_path: p, index = 0 }) => { const [key] = keyPaths(o, p, index); if (!o.anim.fcurves[key]) startCurve(o.anim, key); return curveView(o, key, (o.anim.fcurves[key] ??= [])); }),
      clear: M('clear', [], () => { o.anim.fcurves = {}; }),
    }),
  });
  const animationData = {
    get: (o) => (o.anim ? {
      get action() { return [...actions.values()].find((a) => actionOwner.get(a) === o) ?? ownAction(o); },
      // An action made by name is the animation the object has here.
      set action(v) {
        if (v === null) { o.anim = null; return; }
        const from = v && actionOwner.get(v);
        if (!from || from === o) return;
        // Curves written before the action was given away come along.
        Object.assign(o.anim.fcurves, structuredClone(from.anim?.fcurves ?? {}));
        actionOwner.set(v, o);
        touch(ctx);
      },
    } : null),
  };
  const animationMethods = {
    animation_data: animationData,
    animation_data_clear: { get: (o) => M('animation_data_clear', [], () => { o.anim = null; }) },
    animation_data_create: { get: (o) => M('animation_data_create', [], () => { o.anim ??= { fcurves: {}, nla: [] }; return animationData.get(o); }) },
    driver_add: { get: (o) => M('driver_add', ['data_path', 'index'], ({ data_path: p, index = -1 }) => {
      const made = keyPaths(o, p, index).map((path) => {
        const d = { path, expression: '0', variables: [] };
        (o.drivers ??= []).push(d);
        const driver = { type: 'SCRIPTED', get expression() { return d.expression; }, set expression(v) { d.expression = String(v); touch(ctx); }, variables: list([], { new: M('new', [], () => { note('variables of a driver are set in the Properties editor; the expression can use frame'); return { name: 'var', type: 'SINGLE_PROP', targets: [{ id: null, data_path: '' }] }; }) }) };
        return { data_path: p, driver };
      });
      return made.length === 1 ? made[0] : list(made);
    }) },
    keyframe_insert: { get: (o) => animated(() => o).keyframe_insert },
    keyframe_delete: { get: (o) => animated(() => o).keyframe_delete },
  };

  // ── Names of data blocks: the document gives its data none, so they live as long as the script
  const dataNames = new WeakMap();
  const dataName = (fallback) => ({ get: (o) => { const user = ctx.doc.objects.find((x) => x.data === o); return (user ? user.dataName : null) ?? dataNames.get(o) ?? user?.name ?? fallback; }, set: (o, v) => { dataNames.set(o, String(v)); for (const x of ctx.doc.objects) if (x.data === o) x.dataName = String(v); } });
  const pendingMaterials = new WeakMap();
  const slotsOf = (data) => ctx.doc.objects.find((x) => x.data === data)?.materials ?? pendingMaterials.get(data) ?? (pendingMaterials.set(data, []), pendingMaterials.get(data));
  const materialOf = (id) => wrapMaterial(ctx.doc.materials.find((m) => m.id === id) ?? null);
  const materialList = (data) => {
    const ids = () => slotsOf(data);
    const api = {
      append: M('append', ['material'], ({ material }) => { ids().push(raw(material)?.id ?? null); touch(ctx); }),
      clear: M('clear', [], () => { ids().length = 0; touch(ctx); }),
      pop: M('pop', ['index'], ({ index = -1 }) => materialOf(ids().splice(index < 0 ? ids().length + index : index, 1)[0])),
      set: (i, v) => { ids()[i] = raw(v)?.id ?? null; touch(ctx); },
      refresh: (l) => { l.length = 0; l.push(...ids().map(materialOf)); },
    };
    const l = list([], api);
    api.refresh(l);
    return l;
  };

  // ── Meshes
  class VertexView {
    constructor(mesh, i) { this.mesh_ = mesh; this.index = i; }
    get co() { return vec(this.mesh_.verts[this.index]); }
    set co(v) { fill(this.mesh_.verts[this.index], v); touch(ctx); }
    get normal() { return Vector.from3(vertexNormals(this.mesh_)[this.index]); }
    get select() { return this.mesh_.selV.includes(this.index); }
    set select(v) { const rest = this.mesh_.selV.filter((i) => i !== this.index); this.mesh_.selV = v ? [...rest, this.index] : rest; }
  }
  class PolygonView {
    constructor(mesh, i) { this.mesh_ = mesh; this.index = i; }
    get vertices() { return [...this.mesh_.faces[this.index]]; }
    get loop_total() { return this.mesh_.faces[this.index].length; }
    get center() { return Vector.from3(faceCenter(this.mesh_, this.mesh_.faces[this.index])); }
    get normal() { return Vector.from3(faceNormal(this.mesh_, this.mesh_.faces[this.index])); }
    get area() { return faceArea(this.mesh_, this.mesh_.faces[this.index]); }
    get material_index() { return this.mesh_.faceMat?.[this.index] ?? 0; }
    set material_index(v) { (this.mesh_.faceMat ??= this.mesh_.faces.map(() => 0))[this.index] = v; touch(ctx); }
    get use_smooth() { return Boolean(this.mesh_.smooth); }
    set use_smooth(v) { this.mesh_.smooth = Boolean(v); touch(ctx); }
    get select() { return selectedFaces(this.mesh_).includes(this.index); }
    set select(v) { const rest = this.mesh_.selF.filter((i) => i !== this.index); this.mesh_.selF = v ? [...rest, this.index] : rest; if (v) this.mesh_.selV = [...new Set([...this.mesh_.selV, ...this.mesh_.faces[this.index]])]; }
  }
  const views = new WeakMap();
  /** One view for each item, made again only when the number of them changed: scripts index these in loops. */
  const viewList = (mesh, key, count, make, api = {}) => {
    let all = views.get(mesh);
    if (!all) views.set(mesh, (all = {}));
    if (all[key]?.length !== count) all[key] = list(Array.from({ length: count }, (_, i) => make(i)), api);
    return all[key];
  };
  const each = (view, name, values, size) => view.forEach((x, i) => { x[name] = size === 1 ? values[i] : values.slice(i * size, i * size + size); });
  const bulk = (get) => ({
    foreach_set: M('foreach_set', ['attr', 'seq'], ({ attr, seq }) => { const l = get(); if (attr === 'use_smooth') { if (l.length) l[0].use_smooth = seq[0]; return; } each(l, attr, seq, attr === 'co' ? 3 : 1); touch(ctx); }),
    foreach_get: native('foreach_get', ([attr, out]) => { const flat = get().flatMap((x) => { const v = x[attr]; return Array.isArray(v) ? [...v] : [v]; }); flat.forEach((v, i) => { out[i] = v; }); return null; }),
  });
  const replaceMesh = (mesh, verts, faces, loose = []) => {
    Object.assign(mesh, createMesh(verts, faces, { loose, smooth: mesh.smooth, selMode: mesh.selMode ?? 'vert' }));
    views.delete(mesh);
    touch(ctx);
  };
  const noop = (name) => ({ get: () => native(name, () => null) });
  const curves = createCurveApi(ctx, { facade, list, vec, fill, M, raise, raw, alias, wrapObject: (o) => wrapObject(o), getObject, touch });
  const shapeKey = (m, k, i) => ({
    name: k.name, get value() { return k.value; }, set value(v) { k.value = v; touch(ctx); },
    get data() { return list(k.verts.map((v) => ({ get co() { return vec(v); }, set co(x) { fill(v, x); touch(ctx); } }))); },
    ...animated(() => m, () => `shapeKeys.${i}.value`),
  });
  const meshSpec = {
    name: dataName('Mesh'),
    vertices: { get: (m) => viewList(m, 'v', m.verts.length, (i) => new VertexView(m, i), { ...bulk(() => meshSpec.vertices.get(m)), add: M('add', ['count'], ({ count }) => { for (let i = 0; i < count; i++) m.verts.push([0, 0, 0]); }) }) },
    polygons: { get: (m) => viewList(m, 'f', m.faces.length, (i) => new PolygonView(m, i), bulk(() => meshSpec.polygons.get(m))) },
    edges: { get: (m) => list([...edgeMap(m).values()].map((e, i) => ({ index: i, vertices: [e.a, e.b], key: [e.a, e.b], select: m.selV.includes(e.a) && m.selV.includes(e.b) }))) },
    materials: { get: materialList },
    from_pydata: { get: (m) => M('from_pydata', ['vertices', 'edges', 'faces'], ({ vertices, edges = [], faces = [] }) => {
      const verts = vertices.map((v) => [Number(v[0]), Number(v[1]), Number(v[2] ?? 0)]);
      for (const f of faces) for (const i of f) if (!(i >= 0 && i < verts.length)) raise('IndexError', `from_pydata: a face uses vertex ${i} of ${verts.length}`);
      const inFaces = new Set(faces.flatMap((f) => f.map((a, i) => { const b = f[(i + 1) % f.length]; return a < b ? `${a}_${b}` : `${b}_${a}`; })));
      replaceMesh(m, verts, faces.map((f) => [...f]), edges.filter(([a, b]) => !inFaces.has(a < b ? `${a}_${b}` : `${b}_${a}`)).map((e) => [...e]));
    }) },
    update: noop('update'), validate: noop('validate'), calc_normals: noop('calc_normals'), calc_loop_triangles: noop('calc_loop_triangles'), update_tag: noop('update_tag'),
    uv_layers: { get: (m) => {
      const layer = (first) => {
        let own = first;
        const at = (fi, ci) => uvsOf(m, own)[fi][ci];
        const loops = () => { let n = 0; return m.faces.flatMap((f, fi) => f.map((_, ci) => { const index = n++; const key = `${fi}:${ci}`; const flag = (store) => ({ get: () => own === activeUVName(m) && Boolean(m[store]?.[key]), set: (v) => { if (own !== activeUVName(m)) return; m[store] ??= {}; if (v) m[store][key] = true; else delete m[store][key]; touch(ctx); } }); const [pin, sel, selEdge] = ['uvPins', 'uvSel', 'uvSelE'].map(flag); return { index, get uv() { return vec(at(fi, ci)); }, set uv(v) { fill(at(fi, ci), v); touch(ctx); }, get pin_uv() { return pin.get(); }, set pin_uv(v) { pin.set(v); }, get select() { return sel.get(); }, set select(v) { sel.set(v); }, get select_edge() { return selEdge.get(); }, set select_edge(v) { selEdge.set(v); } }; })); };
        return {
          get name() { return own; }, set name(v) { own = renameUVMap(m, own, String(v)) || own; touch(ctx); },
          get active() { return own === activeUVName(m); }, set active(v) { if (v) { setActiveUVMap(m, own); touch(ctx); } },
          get active_render() { return own === renderedUVName(m); }, set active_render(v) { if (v) { setRenderedUVMap(m, own); touch(ctx); } },
          get data() { return list(loops()); },
        };
      };
      const all = uvMapsOf(m).map(layer);
      const named = (x) => (x && typeof x === 'object' ? x.name : x);
      return list(all, {
        active: { get: () => all.find((l) => l.active) ?? null, set: (v) => { if (named(v)) { setActiveUVMap(m, named(v)); touch(ctx); } } },
        active_index: { get: () => all.findIndex((l) => l.active), set: (v) => { if (all[v]) { setActiveUVMap(m, all[v].name); touch(ctx); } } },
        new: M('new', ['name', 'do_init'], ({ name = 'UVMap' }) => { const before = activeUVName(m); const made = addUVMap(m, String(name)); if (!made) return null; if (before) setActiveUVMap(m, before); touch(ctx); return layer(made); }),
        remove: M('remove', ['layer'], ({ layer: l }) => { removeUVMap(m, named(l)); touch(ctx); }),
      });
    } },
    loops: { get: (m) => list(m.faces.flatMap((f) => f).map((v, index) => ({ index, vertex_index: v }))) },
    ...curves.attributes('MESH'),
    shape_keys: { get: (m) => (m.shapeKeys?.length ? { key_blocks: list(m.shapeKeys.map((k, i) => shapeKey(m, k, i))) } : null) },
    shade_smooth: { get: (m) => M('shade_smooth', [], () => { m.smooth = true; touch(ctx); }) },
    shade_flat: { get: (m) => M('shade_flat', [], () => { m.smooth = false; touch(ctx); }) },
    clear_geometry: { get: (m) => M('clear_geometry', [], () => replaceMesh(m, [], [])) },
    transform: { get: (m) => M('transform', ['matrix'], ({ matrix }) => { const t = Matrix.ofRows(matrix); m.verts = m.verts.map((v) => [...t.__matmul__(v)]); touch(ctx); }) },
    copy: { get: (m) => M('copy', [], () => wrapData(structuredClone(m), 'MESH')) },
    ...animationMethods,
  };

  // ── Curves and text
  const bezierPoint = curves.pointOf;
  const splinePoints = (s) => list(s.points.map((_, i) => bezierPoint(s, i)), {
    add: M('add', ['count'], ({ count = 1 }) => { for (let i = 0; i < count; i++) { s.points.push([0, 0, 0]); s.handles?.push([[0, 0, 0], [0, 0, 0]]); s.handleTypes?.push(['FREE', 'FREE']); } touch(ctx); }),
    foreach_set: M('foreach_set', ['attr', 'seq'], ({ attr, seq }) => { if (attr !== 'co') return; const k = seq.length / s.points.length; s.points.forEach((p, i) => fill(p, seq.slice(i * k, i * k + 3))); touch(ctx); }),
    refresh: (l) => { if (l.length !== s.points.length) { l.length = 0; l.push(...s.points.map((_, i) => bezierPoint(s, i))); } },
  });
  const splineSpec = {
    type: { get: (s) => s.kind, set: (s, v) => { s.kind = v; } }, order_u: { get: (s) => s.order ?? 4, set: (s, v) => { s.order = v; } }, use_endpoint_u: { get: (s) => Boolean(s.endpoint), set: (s, v) => { s.endpoint = Boolean(v); } }, use_smooth: { get: (s) => s.smooth !== false, set: (s, v) => { if (v) delete s.smooth; else s.smooth = false; } }, material_index: { get: (s) => s.material ?? 0, set: (s, v) => { s.material = v; } }, point_count_u: { get: (s) => s.points.length },
    use_cyclic_u: { get: (s) => Boolean(s.cyclic), set: (s, v) => { s.cyclic = Boolean(v); } },
    points: { get: splinePoints }, bezier_points: { get: splinePoints },
  };
  // `points` of a raw spline is a list of number triples; scripts written against that index them twice, as the views allow.
  const wrapSpline = (s) => facade(s, 'Spline', splineSpec, { soft: true });
  const curveSpec = {
    name: dataName('Curve'),
    splines: { get: (c) => list((c.splines ??= []).map(wrapSpline), {
      new: M('new', ['type'], ({ type = 'POLY' }) => {
        const s = { kind: type, cyclic: false, points: [[0, 0, 0]], ...(type === 'NURBS' ? { order: 4, endpoint: false } : {}) };
        c.splines.push(s);
        return wrapSpline(s);
      }),
      clear: M('clear', [], () => { c.splines.length = 0; }),
      remove: M('remove', ['spline'], ({ spline }) => { c.splines = c.splines.filter((s) => s !== raw(spline)); }),
    }) },
    bevel_depth: { get: (c) => c.bevelDepth ?? 0, set: (c, v) => { c.bevelDepth = v; } },
    resolution_u: { get: (c) => c.resolution ?? 12, set: (c, v) => { c.resolution = v; } },
    bevel_resolution: { get: () => 4, set: () => note('Curve.bevel_resolution has no effect in this program') },
    dimensions: { get: (c) => (c.fill ? '2D' : '3D'), set: (c, v) => { c.fill = v === '2D'; } },
    extrude: { get: (c) => c.extrude ?? 0, set: (c, v) => { if ('extrude' in c) c.extrude = v; else note('Curve.extrude has no effect in this program: use bevel_depth'); } },
    materials: { get: materialList },
    ...animationMethods,
  };

  // ── Lights and cameras
  const tracedLightSpec = { max_bounces: { get: (l) => l.maxBounces ?? 1024, set: (l, v) => { l.maxBounces = Math.max(0, Math.min(1024, Math.trunc(v))); } }, use_multiple_importance_sampling: { get: (l) => l.multipleImportance !== false, set: (l, v) => { l.multipleImportance = Boolean(v); } }, cast_shadow: alias('castShadow'),
    is_portal: { get: (l) => Boolean(l.portal), set: (l, v) => { if (v) l.portal = true; else delete l.portal; } } };
  const lightSpec = {
    name: dataName('Light'), type: alias('kind'), color: vecProp('color'), shadow_soft_size: alias('radius'), spot_size: angle('spotSize'), spot_blend: alias('spotBlend'), use_shadow: alias('castShadow'), cycles: { get: (l) => facade(l, 'CyclesLightSettings', tracedLightSpec, { soft: true }) }, use_soft_falloff: { get: (l) => Boolean(l.softFalloff), set: (l, v) => { l.softFalloff = Boolean(v); } },
    shape: { get: (l) => l.shape ?? 'SQUARE', set: (l, v) => { l.shape = v; } }, size_y: { get: (l) => l.sizeY ?? l.size, set: (l, v) => { l.sizeY = v; } }, spread: { get: (l) => (l.spread ?? 180) * DEG, set: (l, v) => { l.spread = v / DEG; } }, ...animationMethods,
  };
  const cameraSpec = {
    name: dataName('Camera'), type: alias('kind'), sensor_width: alias('sensor'), sensor_height: alias('sensorHeight'), sensor_fit: alias('fit'), shift_x: alias('shiftX'), shift_y: alias('shiftY'),
    panorama_type: alias('panorama'), fisheye_lens: alias('fisheyeLens'), fisheye_fov: angle('fisheyeFov'), latitude_min: angle('latitudeMin'), latitude_max: angle('latitudeMax'), longitude_min: angle('longitudeMin'), longitude_max: angle('longitudeMax'),
    show_passepartout: alias('passepartout'), passepartout_alpha: alias('passepartoutAlpha'), show_background_images: alias('showBackgrounds'),
    angle: { get: (c) => 2 * Math.atan((c.fit === 'VERTICAL' ? c.sensorHeight ?? 24 : c.sensor) / (2 * c.lens)), set: (c, v) => { c.lens = (c.fit === 'VERTICAL' ? c.sensorHeight ?? 24 : c.sensor) / (2 * Math.tan(v / 2)); } },
    dof: { get: (c) => facade(c, 'DepthOfField', {
      use_dof: alias('dofEnabled'), focus_distance: alias('dofFocus'), aperture_fstop: alias('fstop'), aperture_blades: alias('blades'), aperture_rotation: angle('bladeTurn'), aperture_ratio: alias('apertureRatio'),
      focus_object: { get: () => wrapObject(c.dofObject ? getObject(ctx.doc, c.dofObject) : null), set: (_, v) => { c.dofObject = raw(v)?.id ?? null; } },
    }, { soft: true }) },
    ...animationMethods,
  };

  const rigs = createRigApi(ctx, { facade, list, vec, fill, M, raise, raw, angles, dataName, animationMethods, wrapObject: (o) => wrapObject(o), wrapConstraint: (c) => wrapConstraint(c), getObject, touch });
  const { armatureSpec } = rigs;
  const DATA = { ARMATURE: ['Armature', armatureSpec], MESH: ['Mesh', meshSpec], CURVE: ['Curve', curveSpec], SURFACE: ['Curve', curveSpec], TEXT: ['TextCurve', curveSpec], LIGHT: ['Light', lightSpec], CAMERA: ['Camera', cameraSpec], ...Object.fromEntries(Object.entries(curves.specs).map(([type, [kind, spec]]) => [type, [kind, { name: dataName(kind), materials: { get: materialList }, ...spec, ...animationMethods }]])) };
  const kindOfData = new WeakMap();
  const wrapData = (data, type) => {
    if (!data) return null;
    kindOfData.set(data, type);
    const [kind, spec] = DATA[type] ?? [type, { name: dataName(type), ...animationMethods }];
    return facade(data, kind, spec, { soft: true });
  };

  // ── Modifiers and constraints
  const MOD = {
    show_viewport: alias('show'), show_render: alias('showRender'),
    angle_limit: angle('angle'), merge_threshold: { get: (m) => m.mergeDistance ?? m.distance, set: (m, v) => { if ('mergeDistance' in m) m.mergeDistance = v; else m.distance = v; } }, use_mirror_merge: alias('merge'),
    use_axis: { get: (m) => { const v = [m.x, m.y, m.z]; return new Proxy(v, { set(_, k, x) { v[k] = x; if (/^\d$/.test(k)) m['xyz'[k]] = Boolean(x); touch(ctx); return true; } }); }, set: (m, v) => { [m.x, m.y, m.z] = v.map(Boolean); } },
    render_levels: { get: (m) => m.levels, set: () => {} },
    decimate_type: { get: (m) => m.mode, set: (m, v) => { m.mode = v === 'DISSOLVE' ? 'PLANAR' : v; } },
    deform_method: alias('mode'), deform_axis: alias('axis'), screw_offset: alias('height'), mid_level: alias('midlevel'), frame_start: alias('start'), frame_duration: alias('length'), wrap_method: alias('mode'),
    object: { ...ref('object'), set: (m, v) => { m.object = raw(v)?.id ?? null; const o = m.type === 'HOOK' && ctx.doc.objects.find((x) => x.modifiers.includes(m)); if (o && m.object) bindNow(ctx.doc, o, m); } }, target: ref('object'),
    use_rim: alias('fillRim'), use_rim_only: alias('onlyRim'), use_even_offset: alias('evenThickness'), use_flip_normals: alias('flip'), object_from: ref('objectFrom'), object_to: ref('objectTo'), mirror_object: ref('object'), offset_object: ref('object'), use_object_offset: { get: (m) => m.object != null, set: () => {} },
    use_bisect_axis: { get: (m) => [m.bisect, m.bisect, m.bisect], set: (m, v) => { m.bisect = [...v].some(Boolean); } }, fit_type: alias('fit'), use_merge_vertices: alias('merge'), lambda_factor: alias('factor'), lambda_border: alias('border'), use_volume_preserve: alias('preserveVolume'),
    use_only_smooth: alias('onlySmooth'), use_pin_boundary: alias('pinBoundary'), vertex_group_a: alias('group'), vertex_group_b: alias('groupB'), mix_set: alias('mixSet'), use_vert_data: { get: () => true, set: () => {} }, is_bound: { get: (m) => Boolean(m.bound), set: () => {} }, is_bind: { get: (m) => Boolean(m.bound), set: () => {} }, invert_vertex_group: alias('invertGroup'), use_smooth_shade: alias('smooth'), wind_velocity: alias('windSpeed'),
    node_group: { get: (m) => wrapTree(m.graph, m), set: (m, v) => { m.graph = raw(v); } },
  };
  // Array: Blender's relative offset goes by the size of the object, the document's is a distance.
  const arrays = new WeakMap();
  const arrayState = (m) => arrays.get(m) ?? (arrays.set(m, { rel: [1, 0, 0], con: [m.offsetX, m.offsetY, m.offsetZ], useRel: false, useCon: true }), arrays.get(m));
  const arrayApply = (m) => {
    const s = arrayState(m);
    const o = ctx.doc.objects.find((x) => x.modifiers.includes(m));
    const size = o?.data?.verts?.length ? (({ min, max }) => max.map((v, i) => v - min[i]))(boundingBox(o.data.verts)) : [1, 1, 1];
    [m.offsetX, m.offsetY, m.offsetZ] = [0, 1, 2].map((i) => (s.useRel ? s.rel[i] * size[i] : 0) + (s.useCon ? s.con[i] : 0));
    touch(ctx);
  };
  const arrayVec = (key) => ({
    get: (m) => { const s = arrayState(m); return new Proxy(Vector.from3(s[key]), { set(t, k, v) { t[k] = v; if (/^\d$/.test(k)) { s[key][k] = num(v); arrayApply(m); } return true; } }); },
    set: (m, v) => { arrayState(m)[key] = v.map(Number); arrayApply(m); },
  });
  const arrayFlag = (key) => ({ get: (m) => arrayState(m)[key], set: (m, v) => { arrayState(m)[key] = Boolean(v); arrayApply(m); } });
  const ARRAY = { relative_offset_displace: arrayVec('rel'), constant_offset_displace: arrayVec('con'), use_relative_offset: arrayFlag('useRel'), use_constant_offset: arrayFlag('useCon') };
  const wrapModifier = (m) => {
    const spec = {};
    for (const [k, v] of Object.entries(MOD)) if (!(k in m) || ['object'].includes(k)) spec[k] = v;
    if (m.type === 'SIMPLE_DEFORM' || m.type === 'SCREW') spec.angle = angle('angle');
    if (m.type === 'ARRAY') Object.assign(spec, ARRAY);
    Object.assign(spec, looks.modifier(m));
    // Names of the other modifiers are no names of this one.
    const has = { invert_vertex_group: 'invertGroup', use_rim: 'fillRim', use_rim_only: 'onlyRim', use_even_offset: 'evenThickness', use_flip_normals: 'fillRim', object_from: 'objectFrom', object_to: 'objectTo', mirror_object: 'bisect', offset_object: 'fit', use_object_offset: 'fit', use_bisect_axis: 'bisect', fit_type: 'fit', use_merge_vertices: 'fit', lambda_factor: 'preserveVolume', lambda_border: 'border', use_volume_preserve: 'preserveVolume', use_only_smooth: 'onlySmooth', use_pin_boundary: 'pinBoundary', vertex_group_a: 'mixSet', vertex_group_b: 'groupB', mix_set: 'mixSet', is_bound: 'type', render_levels: 'levels', angle_limit: 'angle', merge_threshold: 'type', use_mirror_merge: 'merge', use_axis: 'x', decimate_type: 'ratio', deform_method: 'mode', deform_axis: 'axis', screw_offset: 'steps', mid_level: 'midlevel', frame_start: 'start', frame_duration: 'length', wrap_method: 'positive', object: 'object', target: 'object', use_smooth_shade: 'smooth', wind_velocity: 'windSpeed', node_group: 'graph', show_viewport: 'show', show_render: 'showRender' };
    for (const [k, need] of Object.entries(has)) if (!(need in m)) delete spec[k];
    return facade(m, MODIFIERS[m.type]?.en ?? 'Modifier', { ...spec, ...animationMethods }, { soft: true, family: 'Modifier' });
  };
  const wrapEffect = (o, e) => {
    const keys = [...Object.keys(EFFECTS[e.type].props), 'viewport', 'render', 'editmode'];
    const kinds = EFFECTS[e.type].props;
    const on = (act) => ({ data_path: path, index = -1, frame = ctx.doc.frame }) => { const key = keys.find((k) => bpyName(k) === path) ?? raise('TypeError', `property "${path}" not found or cannot be animated`); for (const p of keyPaths(o, path, index, `effects.${o.effects.indexOf(e)}.${key}`)) act(o, p, Number(frame)); touch(ctx); return true; };
    const spec = Object.fromEntries(keys.map((k) => [bpyName(k), kinds[k]?.kind === 'object' ? ref(k) : kinds[k]?.angle ? angle(k) : kinds[k]?.kind === 'enum' ? { get: (x) => x[k], set: (x, v) => { if (!kinds[k].options.includes(v)) raise('TypeError', `enum "${v}" not found in (${kinds[k].options.join(', ')})`); x[k] = v; } } : k in e && Array.isArray(e[k]) ? null : alias(k)]).filter(([, s]) => s));
    return facade(e, EFFECTS[e.type].en, { ...spec, type: { get: (x) => `FX_${x.type}` }, keyframe_insert: M('keyframe_insert', ['data_path', 'index', 'frame'], on(insertKey)), keyframe_delete: M('keyframe_delete', ['data_path', 'index', 'frame'], on(deleteKey)) }, { soft: true });
  };
  const CON = { target: ref('target'), mute: { get: (c) => !c.enabled, set: (c, v) => { c.enabled = !v; } }, use_curve_follow: alias('followCurve'), rest_length: alias('rest'), ...Object.fromEntries(['x', 'y', 'z'].flatMap((a) => ['min', 'max'].flatMap((e) => [[`${e}_${a}`, alias(`${e}${a.toUpperCase()}`)], [`use_${e}_${a}`, { get: () => true, set: () => {} }]]))) };
  const wrapConstraint = (c) => facade(c, CONSTRAINTS[c.type]?.en ?? 'Constraint', { ...Object.fromEntries(Object.entries(CON).filter(([k]) => (k === 'target' ? 'target' in c : !/^(use_)?(min|max)_/.test(k) || 'minX' in c))), ...animationMethods }, { soft: true, family: 'Constraint' });
  const mutable = (get, set, wrap, make) => {
    const api = {
      new: make,
      remove: M('remove', ['item'], ({ item }) => { set(get().filter((x) => x !== raw(item))); touch(ctx); }),
      clear: M('clear', [], () => { set([]); touch(ctx); }),
    };
    return list(get().map(wrap), api);
  };

  // ── Node trees
  const mixes = new WeakSet();
  const nodeName = (tree, node) => {
    if (node.label) return node.label;
    const same = tree.nodes.filter((x) => x.type === node.type && !x.label);
    const at = same.indexOf(node);
    return `${NODE_TYPES[node.type]?.en ?? node.type}${at > 0 ? `.${String(at).padStart(3, '0')}` : ''}`;
  };
  const SPECIAL = { TEX_MUSGRAVE: 'TEX_NOISE', TEXMUSGRAVE: 'TEX_NOISE',  VAL_TO_RGB: 'COLOR_RAMP', VALTORGB: 'COLOR_RAMP', BSDF_TRANSPARENT: 'TRANSPARENT', HUE_SATURATION: 'HUE_SAT', SEPARATE_RGB: 'SEPARATE_COLOR', COMBINE_RGB: 'COMBINE_COLOR', MIX: 'MIX_RGB', MIXRGB: 'MIX_RGB', SEPARATE_XYZ: 'SEPARATE_XYZ', COMBINE_XYZ: 'COMBINE_XYZ', BSDF_ANISOTROPIC: 'BSDF_GLOSSY', NEW_GEOMETRY: 'GEOMETRY_INFO', SUBSURFACE_SCATTERING: 'BSDF_SSS', BSDF_VELVET: 'BSDF_SHEEN', RGBTOBW: 'RGB_TO_BW', BRIGHT_CONTRAST: 'BRIGHT_CONTRAST', UVMAP: 'UV_MAP', MESH_UV_SPHERE: 'MESH_SPHERE', MESH_ICO_SPHERE: 'MESH_ICO', TRANSFORM: 'TRANSFORM_GEOMETRY', INPUT_POSITION: 'POSITION', INPUT_NORMAL: 'NORMAL', INPUT_INDEX: 'INDEX', INPUT_SCENE_TIME: 'SCENE_TIME', SET_SHADE_SMOOTH: 'SHADE_SMOOTH', DISTRIBUTE_POINTS_ON_FACES: 'DISTRIBUTE_POINTS' };
  const nodeType = (idname, tree) => {
    if (NODE_TYPES[idname]) return idname;
    const stem = String(idname).replace(/^(ShaderNode|CompositorNode|GeometryNode|FunctionNode|TextureNode|Node)/, '');
    const snake = stem.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toUpperCase();
    const flat = snake.replace(/_/g, '');
    const hit = SPECIAL[snake] ?? SPECIAL[flat] ?? Object.keys(NODE_TYPES).find((k) => k === snake || k.replace(/_/g, '') === flat || k === `CMP_${snake}` || k.replace(/_/g, '') === `CMP${flat}`);
    if (!hit) raise('RuntimeError', `Error: Node type ${idname} undefined. Available here: ${Object.entries(NODE_TYPES).filter(([, x]) => x.kinds?.includes(tree.kind)).map(([k]) => k).join(', ')}`);
    return hit;
  };
  // Blender's names of sockets that are called otherwise here.
  const SOCKETS = {
    'Specular IOR Level': 'Specular', 'Transmission Weight': 'Transmission', 'Emission Color': 'Emission', Clearcoat: 'Coat Weight', 'Clearcoat Roughness': 'Coat Roughness', Sheen: 'Sheen Weight', Subsurface: 'Subsurface Weight', Factor: 'Fac', Color1: 'A', Color2: 'B', Shader: 'Shader 1', Angle: 'Angle', Contrast: 'Contrast', Bright: 'Bright',
  };
  const PRINCIPLED = { 'Base Color': 'baseColor', Metallic: 'metallic', Roughness: 'roughness', IOR: 'ior', Specular: 'specular', Transmission: 'transmission', Alpha: 'alpha', Emission: 'emission', 'Emission Strength': 'emissionStrength', ...EXTRA_SOCKETS };
  const socket = (tree, node, def, isOut, owner) => {
    const name = def.name;
    const own = () => {
      // A constant's value is the node's, not its socket's.
      if (isOut && node.type === 'VALUE') return [node.values, 'value'];
      if (isOut && node.type === 'RGB') return [node.values, 'color'];
      // A node of an add-on keeps what its outputs hold apart from its inputs.
      if (isOut && NODE_TYPES[node.type]?.custom) { const key = `out:${name}`; if (node.values[key] === undefined) node.values[key] = socketDefault(def.type); return [node.values, key]; }
      if (node.values[name] === undefined) node.values[name] = structuredClone(def.def ?? (def.type === 'COLOR' ? [0.8, 0.8, 0.8] : def.type === 'VECTOR' ? [0, 0, 0] : 0));
      return [node.values, name];
    };
    const mirror = () => {
      const v = node.values[name];
      // The views that do not read nodes show the same colour.
      if (node.type === 'BSDF_PRINCIPLED' && PRINCIPLED[name] && owner && 'baseColor' in owner) owner[PRINCIPLED[name]] = structuredClone(v);
      if (node.type === 'BACKGROUND' && owner && 'aoDistance' in owner) { if (name === 'Color') owner.color = [...v]; if (name === 'Strength') owner.strength = v; }
      touch(ctx);
    };
    const path = () => { const [, key] = own(); return `${'graph' in (owner ?? {}) ? 'graph' : 'nodes'}.nodes.${tree.nodes.indexOf(node)}.values.${key}`; };
    const s = {
      name, identifier: def.identifier ?? name, type: def.type === 'COLOR' ? 'RGBA' : def.type, bl_idname: def.type, is_output: isOut, node_: node, tree_: tree,
      get node() { return wrapNode(tree, node, owner); },
      get is_linked() { return tree.links.some((l) => (isOut ? l.from === node.id && l.out === name : l.to === node.id && l.in === name)); },
      get links() { return list(tree.links.filter((l) => (isOut ? l.from === node.id && l.out === name : l.to === node.id && l.in === name)).map((l) => wrapLink(tree, l, owner))); },
      get default_value() {
        const [bag, key] = own();
        const v = bag[key];
        if (!Array.isArray(v)) return v;
        return new Proxy(def.type === 'COLOR' ? Vector.from3([v[0], v[1], v[2], v[3] ?? 1]) : Vector.from3(v), { set(t, k, x) { t[k] = x; if (/^\d$/.test(k) && Number(k) < v.length) { v[k] = num(x); mirror(); } return true; } });
      },
      set default_value(v) {
        const [bag, key] = own();
        const old = bag[key];
        if (Array.isArray(old)) { if (Array.isArray(v)) bag[key] = old.map((x, i) => Number(v[i] ?? x)); else raise('TypeError', `${name}.default_value expected a sequence`); } else if (Array.isArray(v)) raise('TypeError', `${name}.default_value expected a number`); else bag[key] = v;
        mirror();
      },
    };
    const a = animated(() => owner, path);
    if (owner) Object.assign(s, { keyframe_insert: a.keyframe_insert, keyframe_delete: a.keyframe_delete });
    return s;
  };
  const socketList = (tree, node, isOut, owner) => {
    const sides = nodeSockets(node);
    const defs = (isOut ? sides.outputs : sides.inputs) ?? [];
    const l = list(defs.map((d) => socket(tree, node, d, isOut, owner)));
    /** A socket Blender has and this node does not: it takes a value, and says so. */
    const missing = (name) => {
      const title = `${nodeName(tree, node)}: input "${name}"`;
      return { name, type: 'VALUE', is_output: false, is_linked: false, node_: node, tree_: tree, unused_: title, get default_value() { return 0; }, set default_value(v) { note(`${title} has no effect in this program`); } };
    };
    l[API] = {
      // The Mix node has one set of sockets for each kind of data: by number, the colours are 6 and 7, their result is 2.
      at: (i) => (node.type === 'MIX_RGB' && mixes.has(node) ? (isOut ? { 0: 0, 1: 0, 2: 0 } : { 0: 0, 2: 1, 3: 2, 4: 1, 5: 2, 6: 1, 7: 2 })[i] ?? i : i),
      lookup: (name) => {
      const real = defs.some((d) => d.name === name) ? name : SOCKETS[name] && defs.some((d) => d.name === SOCKETS[name]) ? SOCKETS[name] : isOut && name === 'Color' && defs.some((d) => d.name === 'Result') ? 'Result' : null;
      if (!real && !isOut && node.type === 'BSDF_PRINCIPLED' && /^(Subsurface|Coat|Tangent|Thin Film|Weight|Specular Tint|Diffuse Roughness)/.test(name)) return missing(name);
      if (!real) raise('KeyError', `'bpy_prop_collection[key]: key "${name}" not found; ${nodeName(tree, node)} has: ${defs.map((d) => d.name).join(', ')}'`);
      return l.find((s) => s.name === real);
    }, get: native('get', ([name, d = null]) => { try { return l[API].lookup(name); } catch { return d; } }) };
    // Nodes of add-ons make their sockets: inputs.new('NodeSocketFloat', 'Value').
    if (NODE_TYPES[node.type]?.custom) {
      Object.assign(l[API], {
        new: M('new', ['type', 'name', 'identifier'], ({ type, name: label, identifier }) => { const made = addNodeSocket(node, isOut, type, label ?? type, identifier ?? label ?? type); touch(ctx); return socket(tree, node, made, isOut, owner); }),
        remove: M('remove', ['socket'], ({ socket: which }) => { removeNodeSocket(tree, node, isOut, which?.name); touch(ctx); }),
        clear: M('clear', [], () => { clearNodeSockets(tree, node, isOut); touch(ctx); }),
      });
    }
    return l;
  };
  const rampView = (node) => {
    const stops = () => node.values.stops;
    const wrap = (s) => ({ raw_: s, get position() { return s.pos; }, set position(v) { s.pos = v; stops().sort((a, b) => a.pos - b.pos); touch(ctx); }, get color() { return vec([...s.color.slice(0, 3), s.alpha ?? 1], { set: (x, i) => { if (i === 3) s.alpha = x; else s.color[i] = x; return x; } }); }, set color(v) { fill(s.color, v); if (Array.isArray(v) && v[3] !== undefined) s.alpha = Number(v[3]); touch(ctx); }, get alpha() { return s.alpha ?? 1; }, set alpha(v) { s.alpha = Number(v); touch(ctx); } });
    const way = (key, def) => ({ get: () => node.values[key] ?? def, set: (v) => { node.values[key] = v; touch(ctx); } });
    return Object.defineProperties({
      get elements() {
        return list(stops().map(wrap), {
          new: M('new', ['position'], ({ position }) => { const s = { pos: position, color: [0.5, 0.5, 0.5] }; stops().push(s); stops().sort((a, b) => a.pos - b.pos); return wrap(s); }),
          remove: M('remove', ['element'], ({ element }) => { node.values.stops = stops().filter((s) => s !== element.raw_); }),
        });
      },
    }, { interpolation: way('interpolation', 'LINEAR'), color_mode: way('color_mode', 'RGB'), hue_interpolation: way('hue_interpolation', 'NEAR') });
  };
  const looks = createTextureApi(ctx, { facade, list, vec, M, note, raise, raw, ref, alias, rampView });
  /** A node as scripts see it: an instance of the add-on's own class for its nodes (the spec's view()), the program's view for the rest. */
  const wrapNode = (tree, node, owner) => { const f = nodeFacade(tree, node, owner); return (NODE_TYPES[node.type]?.custom && customNodeSpec(node.type)?.view?.(tree, node, f)) || f; };
  // A node's view knows its tree: one for each tree it is seen in.
  const treeKeys = new WeakMap();
  let trees = 0;
  const treeKey = (tree) => { if (!treeKeys.has(tree)) treeKeys.set(tree, `Node@${++trees}`); return treeKeys.get(tree); };
  const nodeFacade = (tree, node, owner) => facade(node, 'Node', {
    name: { get: (x) => nodeName(tree, x), set: (x, v) => { x.label = v; } }, label: { get: (x) => x.label ?? '', set: (x, v) => { x.label = v; } },
    bl_idname: { get: (x) => x.type }, bl_label: { get: (x) => NODE_TYPES[x.type]?.en ?? x.type },
    location: { get: (x) => new Proxy(Vector.from3([x.x, -x.y]), { set(t, k, v) { t[k] = v; if (k === '0') x.x = num(v); if (k === '1') x.y = -num(v); return true; } }), set: (x, v) => { x.x = Number(v[0]); x.y = -Number(v[1]); } },
    inputs: { get: (x) => socketList(tree, x, false, owner) }, outputs: { get: (x) => socketList(tree, x, true, owner) },
    select: { get: () => false, set: () => {} }, parent: { get: () => null, set: () => {} },
    ...(node.type === 'COLOR_RAMP' ? { color_ramp: { get: rampView } } : {}),
    ...('blend' in node.values ? { blend_type: { get: (x) => x.values.blend, set: (x, v) => { x.values.blend = v; } } } : {}),
    ...('image' in node.values ? { image: { get: (x) => ctx.doc.images.find((i) => i.id === x.values.image) ?? null, set: (x, v) => { x.values.image = raw(v)?.id ?? null; if (x.type === 'CMP_IMAGE') syncImageNode(ctx.doc, tree, x); } } } : {}),
    ...(node.type === 'TEX_WAVE' ? { bands_direction: { get: (x) => x.values.direction, set: (x, v) => { x.values.direction = v; } }, wave_profile: { get: (x) => x.values.profile, set: (x, v) => { x.values.profile = v; } } } : {}),
    ...Object.fromEntries(Object.keys(NODE_TYPES[node.type]?.props ?? {}).filter((k) => !['stops', 'blend', 'image'].includes(k)).map((k) => [k, { get: (x) => x.values[k], set: (x, v) => {
      const options = NODE_TYPES[x.type].options?.[k];
      const value = { DOT_PRODUCT: 'DOT', CROSS_PRODUCT: 'CROSS' }[v] ?? v;
      if (options && !options.includes(value)) raise('TypeError', `enum "${v}" not found in (${options.join(', ')})`);
      x.values[k] = value;
      if (x.type === 'CMP_IMAGE') syncImageNode(ctx.doc, tree, x);
    } }])),
  }, { soft: true, key: treeKey(tree) });
  const wrapLink = (tree, l, owner) => {
    const side = (id, name, isOut) => { const node = tree.nodes.find((x) => x.id === id); return node ? socketList(tree, node, isOut, owner).find((s) => s.name === name) : null; };
    return { raw_: l, get from_node() { return side(l.from, l.out, true)?.node ?? null; }, get to_node() { return side(l.to, l.in, false)?.node ?? null; }, get from_socket() { return side(l.from, l.out, true); }, get to_socket() { return side(l.to, l.in, false); } };
  };
  const wrapTree = (tree, owner) => { const f = treeFacade(tree, owner); return (isCustomTree(tree.kind) && TREE_TYPES.get(tree.kind)?.view?.(tree, owner, f)) || f; };
  const treeFacade = (tree, owner) => facade(tree, 'NodeTree', {
    name: { get: () => (owner && owner.graph === tree ? owner.name : 'Node Tree'), set: (g, v) => { if (owner && owner.graph === tree) owner.name = String(v); } },
    type: { get: (g) => (isCustomTree(g.kind) ? 'CUSTOM' : g.kind) }, bl_idname: { get: (g) => ({ SHADER: 'ShaderNodeTree', WORLD: 'ShaderNodeTree', LIGHT: 'ShaderNodeTree', GEOMETRY: 'GeometryNodeTree', COMPOSITOR: 'CompositorNodeTree', LINESTYLE: 'ShaderNodeTree' })[g.kind] ?? g.kind },
    nodes: { get: (g) => {
      const api = {
        new: M('new', ['type'], ({ type }) => { const node = createNode(nodeType(type, g), 80 + g.nodes.length * 60, 80); if (/^ShaderNodeMix$/.test(type)) mixes.add(node); if (/Musgrave/.test(type)) note('the Musgrave texture is drawn as noise, as in Blender since 4.1'); g.nodes.push(node); startCustomNode(node, g); touch(ctx); return wrapNode(g, node, owner); }),
        remove: M('remove', ['node'], ({ node }) => { const x = raw(node); g.nodes = g.nodes.filter((y) => y !== x); g.links = g.links.filter((l) => l.from !== x.id && l.to !== x.id); touch(ctx); }),
        clear: M('clear', [], () => { g.nodes = []; g.links = []; touch(ctx); }),
      };
      const l = list(g.nodes.map((x) => wrapNode(g, x, owner)), api);
      return l;
    } },
    interface: { get: () => ({ new_socket: native('new_socket', () => { note('the group already has its Geometry input and output'); return null; }), items_tree: list([]) }) },
    links: { get: (g) => list(g.links.map((l) => wrapLink(g, l, owner)), {
      new: M('new', ['input', 'output'], ({ input, output }) => {
        if (!input?.node_ || !output?.node_) raise('TypeError', 'links.new() needs two sockets');
        const unused = input.unused_ ?? output.unused_;
        if (unused) { note(`${unused} has no effect in this program`); return null; }
        const [from, to] = input.is_output ? [input, output] : [output, input];
        if (!from.is_output || to.is_output) raise('TypeError', 'links.new() needs an output and an input');
        addLink(g, from.node_.id, from.name, to.node_.id, to.name);
        touch(ctx);
        return wrapLink(g, g.links.at(-1), owner);
      }),
      remove: M('remove', ['link'], ({ link }) => { g.links = g.links.filter((l) => l !== link.raw_); touch(ctx); }),
      clear: M('clear', [], () => { g.links = []; touch(ctx); }),
    }) },
  }, { soft: true });

  // ── Materials and the world
  const tree = (make) => ({ get: (m) => { if (!m.nodes) { m.nodes = make(m); m.useNodes = true; } return wrapTree(m.nodes, m); } });
  const useNodes = (make) => ({ get: (m) => Boolean(m.useNodes), set: (m, v) => { m.useNodes = Boolean(v); if (v) m.nodes ??= make(m); } });
  const syncPrincipled = (m) => { const p = m.nodes?.nodes.find((x) => x.type === 'BSDF_PRINCIPLED'); if (p) { p.values['Base Color'] = m.baseColor.slice(0, 3); p.values.Metallic = m.metallic; p.values.Roughness = m.roughness; } };
  const withSync = (key) => ({ get: (m) => m[key], set: (m, v) => { m[key] = v; syncPrincipled(m); } });
  const materialSpec = {
    use_nodes: useNodes((m) => defaultShaderGraph(m)), node_tree: tree((m) => defaultShaderGraph(m)),
    diffuse_color: color((m) => m.baseColor, (m, v) => { if (v[3] !== undefined) m.alpha = v[3]; syncPrincipled(m); }), metallic: withSync('metallic'), roughness: withSync('roughness'), specular_intensity: alias('specular'),
    copy: { get: (m) => M('copy', [], () => { const c = { ...structuredClone(m), id: newId('mat'), name: freeName(ctx.doc.materials, m.name) }; ctx.doc.materials.push(c); return wrapMaterial(c); }) },
    ...animationMethods,
  };
  const SAMPLINGS = GLOW_SAMPLING.map(([id]) => id);
  const glowSpec = { emission_sampling: { get: (m) => m.emissionSampling ?? 'AUTO', set: (m, v) => { if (!SAMPLINGS.includes(v)) raise('TypeError', `enum "${v}" not found in (${SAMPLINGS.join(', ')})`); m.emissionSampling = v; } } };
  Object.assign(materialSpec, { cycles: { get: (m) => facade(m, 'CyclesMaterialSettings', glowSpec, { soft: true }) }, surface_render_method: alias('renderMethod'), use_backface_culling: alias('backfaceCulling'), show_transparent_back: alias('showBack') });
  const wrapMaterial = (m) => facade(m, 'Material', materialSpec, { soft: true });
  const worldSpec = { name: { get: (w) => w.name ?? 'World', set: (w, v) => { w.name = String(v); } }, color: vecProp('color'), use_nodes: useNodes((w) => defaultWorldGraph(w.color, w.strength)), node_tree: tree((w) => defaultWorldGraph(w.color, w.strength)), ...animationMethods };
  const wrapWorld = (w = ctx.doc.world) => facade(w, 'World', worldSpec, { soft: true });
  const freeName = (all, name) => { const taken = new Set(all.map((x) => x.name)); if (!taken.has(name)) return name; const stem = name.replace(/\.\d{3}$/, ''); for (let i = 1; ; i++) { const c = `${stem}.${String(i).padStart(3, '0')}`; if (!taken.has(c)) return c; } };

  // ── Objects
  const select = (o, on) => {
    const doc = ctx.doc;
    doc.selected = on ? [...new Set([...doc.selected, o.id])] : doc.selected.filter((id) => id !== o.id);
    touch(ctx);
  };
  const dimensions = (o) => { const m = evaluatedMesh(ctx.doc, o); if (!m?.verts.length) return [0, 0, 0]; const b = boundingBox(m.verts); return b.max.map((v, i) => (v - b.min[i]) * Math.abs(o.scale[i])); };
  const localMatrix = (o) => worldMatrix(ctx.doc, { ...o, parent: null, constraints: [] });
  const basis = new WeakSet();
  const blurSpec = Object.fromEntries([['use_motion_blur', 'use'], ['use_deform_motion', 'deform'], ['motion_steps', 'steps']].map(([name, key]) => [name, { get: (o) => objectMotion(o)[key], set: (o, v) => { o.motionBlur = { ...objectMotion(o), [key]: key === 'steps' ? Math.max(1, Math.min(7, Math.round(v))) : Boolean(v) }; } }]));
  const simOf = (o, kind) => {
    const set = kind === 'SOFT_BODY' ? o.softBody : kind === 'COLLISION' ? o.collision && Object.assign(o.collision, collisionOf(o.collision)) : o.cloth; if (!set) return null;
    const cacheOf = kind === 'CLOTH' || kind === 'SOFT_BODY' ? { point_cache: { get: () => facade(pointCacheOf(ctx.doc, o, (e) => e.kind === kind), 'PointCache', POINT_CACHE_SPEC, { soft: true }) } } : {};
    return facade(set, kind, { ...simSpecs(ctx.doc, sceneApi.wrapCollection)[kind], ...cacheOf, effector_weights: { get: (x) => facade((x.fieldWeights ??= defaultFieldWeights()), 'EffectorWeights', {}, { soft: true }) } }, { soft: true });
  };
  const objectSpec = {
    cycles: { get: (o) => facade(o, 'CyclesObjectSettings', blurSpec, { soft: true }) },
    location: vecProp('location'), scale: { get: vecProp('scale').get, set: (o, v) => fill(o.scale, v) }, rotation_euler: { get: (o) => vec(o.rotation ??= [0, 0, 0], { ...angles, order: o.rotationMode ?? 'XYZ' }), set: vecProp('rotation', angles).set }, rotation_mode: alias('rotationMode'),
    rotation_quaternion: {
      get: (o) => { const q = rotationQuat(o.rotation, o.rotationMode); return Quaternion.from3([q.w, q.x, q.y, q.z]); },
      set: (o, v) => { o.rotation = rotationFromQuat(rotationQuat([0, 0, 0]).set(Number(v[1]), Number(v[2]), Number(v[3]), Number(v[0])), o.rotationMode); },
    },
    dimensions: { get: (o) => Vector.from3(dimensions(o)), set: (o, v) => { const d = dimensions(o); o.scale = o.scale.map((s, i) => (d[i] > 1e-9 ? (s * v[i]) / d[i] : s)); } },
    matrix_world: { get: (o) => Matrix.ofThree(worldMatrix(ctx.doc, o)), set: (o, v) => {
      const m = Matrix.ofRows(v);
      const own = o.parent && getObject(ctx.doc, o.parent) ? Matrix.ofThree(worldMatrix(ctx.doc, getObject(ctx.doc, o.parent))).inverted().__matmul__(m) : m;
      const [p, q, s] = own.decompose();
      o.location = [...p];
      o.scale = [...s];
      objectSpec.rotation_quaternion.set(o, q);
    } },
    hide_render: alias('hideRender'), hide_select: alias('hideSelect'), display_type: alias('displayType'),
    hide_set: { get: (o) => M('hide_set', ['state'], ({ state }) => { o.hide = Boolean(state); touch(ctx); }) }, hide_get: { get: (o) => M('hide_get', [], () => Boolean(o.hide)) },
    select_set: { get: (o) => M('select_set', ['state'], ({ state }) => select(o, state)) }, select_get: { get: (o) => M('select_get', [], () => ctx.doc.selected.includes(o.id)) },
    parent: { get: (o) => wrapObject(getObject(ctx.doc, o.parent)), set: (o, v) => { const p = raw(v); for (let x = p; x; x = getObject(ctx.doc, x.parent)) if (x === o) raise('RuntimeError', 'an object cannot be its own parent'); o.parent = (typeof p === 'string' ? p : p?.id) ?? null; } },
    children: { get: (o) => list(ctx.doc.objects.filter((x) => x.parent === o.id).map(wrapObject)) },
    data: { get: (o) => wrapData(o.data, o.type), set: (o, v) => { o.data = raw(v); const ids = pendingMaterials.get(o.data); if (ids) o.materials = ids; } },
    active_material: {
      get: (o) => materialOf(o.materials.find(Boolean)),
      set: (o, v) => { const id = raw(v)?.id ?? null; if (o.materials.length) o.materials[0] = id; else o.materials.push(id); },
    },
    material_slots: { get: (o) => list(o.materials.map((id, i) => ({ get name() { return materialOf(o.materials[i])?.name ?? ''; }, get material() { return materialOf(o.materials[i]); }, set material(v) { o.materials[i] = raw(v)?.id ?? null; touch(ctx); }, link: 'DATA' }))) },
    modifiers: { get: (o) => mutable(() => o.modifiers, (l) => { o.modifiers = l; }, wrapModifier, M('new', ['name', 'type'], ({ name, type }) => {
      // In Blender a simulation is a modifier too; here it is a setting of the object.
      const sim = { CLOTH: ['cloth', 'object.cloth_toggle'], SOFT_BODY: ['softBody', 'object.softbody_toggle'], COLLISION: ['collision', 'object.collision_toggle'] }[type];
      if (sim) {
        const before = ctx.doc.activeId;
        ctx.doc.activeId = o.id;
        if (!o[sim[0]]) runOp(ctx, sim[1]);
        ctx.doc.activeId = before;
        return facade({ name: name ?? type, type }, type, { settings: { get: () => simOf(o, type) }, collision_settings: { get: () => simOf(o, type === 'CLOTH' ? 'CLOTH_TOUCH' : type) } }, { soft: true });
      }
      if (!MODIFIERS[type]) raise('TypeError', `enum "${type}" not found in (${Object.keys(MODIFIERS).join(', ')})`);
      const m = createModifier(type);
      m.name = name ?? m.name;
      if (type === 'NODES') m.graph = defaultGeometryGraph();
      o.modifiers.push(m);
      if (type === 'ARRAY') { arrays.set(m, { rel: [1, 0, 0], con: [0, 0, 0], useRel: true, useCon: false }); arrayApply(m); }
      if (type === 'SUBSURF') m.levels = 1;
      touch(ctx);
      return wrapModifier(m);
    })) },
    shader_effects: { get: (o) => mutable(() => effectsOf(o), (l) => { for (const e of effectsOf(o).filter((x) => !l.includes(x))) moveEffect(o, o.effects.indexOf(e), null); }, (e) => wrapEffect(o, e), M('new', ['name', 'type'], ({ name, type }) => {
      const kind = String(type).replace(/^FX_/, '');
      if (o.type !== 'GPENCIL') raise('RuntimeError', `Error: Object type ${o.type} does not support effects`);
      if (!EFFECTS[kind]) raise('TypeError', `enum "${type}" not found in (${EFFECT_TYPES.map((t) => `FX_${t}`).join(', ')})`);
      const e = addEffect(o, kind, name);
      touch(ctx);
      return wrapEffect(o, e);
    })) },
    constraints: { get: (o) => mutable(() => o.constraints, (l) => { o.constraints = l; }, wrapConstraint, M('new', ['type'], ({ type }) => {
      if (!CONSTRAINTS[type]) raise('TypeError', `enum "${type}" not found in (${Object.keys(CONSTRAINTS).join(', ')})`);
      const c = createConstraint(type);
      o.constraints.push(c);
      touch(ctx);
      return wrapConstraint(c);
    })) },
    vertex_groups: { get: (o) => {
      const groups = (o.data?.vgroups ?? []);
      const wrap = (g, i) => ({ name: g.name, index: i, add: M('add', ['index', 'weight', 'type'], ({ index, weight = 1 }) => { for (const v of index) g.w[v] = weight; touch(ctx); }), remove: M('remove', ['index'], ({ index }) => { for (const v of index) delete g.w[v]; }) });
      return list(groups.map(wrap), { new: M('new', ['name'], ({ name = 'Group' }) => { const g = { name, w: {} }; groups.push(g); return wrap(g, groups.length - 1); }) });
    } },
    soft_body: { get: (o) => simOf(o, 'SOFT_BODY') }, collision: { get: (o) => simOf(o, 'COLLISION') },
    rigid_body: { get: (o) => (o.rigidBody ? facade(o.rigidBody, 'RigidBodyObject', simSpecs(ctx.doc, sceneApi.wrapCollection).RIGID_BODY, { soft: true }) : null) },
    rigid_body_constraint: { get: (o) => (o.rigidConstraint ? facade(upgradeRigidConstraint(o.rigidConstraint), 'RigidBodyConstraint', jointSpec(ctx.doc, sceneApi.wrapCollection, ref), { soft: true }) : null) },
    matrix_local: { get: (o) => Matrix.ofThree(localMatrix(o)), set: (o, v) => objectSpec.matrix_basis.set(o, v) },
    matrix_basis: { get: (o) => Matrix.ofThree(localMatrix(o)), set: (o, v) => { const [p, q, s] = Matrix.ofRows(v).decompose(); o.location = [...p]; o.scale = [...s]; objectSpec.rotation_quaternion.set(o, q); } },
    bound_box: { get: (o) => { const b = o.data?.verts?.length ? boundingBox(o.data.verts) : { min: [0, 0, 0], max: [0, 0, 0] }; return list([[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0], [1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]].map((c) => Vector.from3(c.map((k, i) => (k ? b.max[i] : b.min[i]))))); } },
    empty_display_type: { get: (o) => o.data?.display, set: (o, v) => { if (o.data) o.data.display = v; } }, empty_display_size: { get: (o) => o.data?.size, set: (o, v) => { if (o.data) o.data.size = v; } },
    users: { get: () => 1 }, library: { get: () => null }, name_full: { get: (o) => o.name },
    field: { get: (o) => (o.field ? looks.field(o.field) : null), set: (o, v) => { o.field = raw(v); } },
    particle_systems: { get: (o) => { const wrap = (x) => facade(x, 'ParticleSystem', { settings: { get: (s) => facade(s, 'ParticleSettings', { type: alias('kind'), physics_type: alias('physics'), hair_length: alias('hairLength'), hair_step: alias('hairSegments'), frame_start: alias('frameStart'), frame_end: alias('frameEnd'), particle_size: alias('size'), normal_factor: alias('velocity'), instance_object: ref('instanceObject'), ...looks.particles }, { soft: true }) }, use_hair_dynamics: alias('hairDynamics'), point_cache: { get: (x) => facade(pointCacheOf(ctx.doc, o, (e) => e.holder === x), 'PointCache', POINT_CACHE_SPEC, { soft: true }) } }, { soft: true }); return list((o.particles ?? []).map(wrap), systemsApi(o, wrap)); } },
    shape_key_add: { get: (o) => M('shape_key_add', ['name', 'from_mix'], ({ name }) => {
      // The mesh itself is the basis: its key has no entry of its own.
      const keys = (o.data.shapeKeys ??= []);
      if (!keys.length && !basis.has(o.data)) { basis.add(o.data); return { name: name ?? 'Basis', value: 0, data: list(o.data.verts.map((v) => ({ get co() { return vec(v); } }))) }; }
      const k = { name: name ?? `Key ${keys.length + 1}`, value: 0, verts: structuredClone(o.data.verts) };
      keys.push(k);
      touch(ctx);
      return shapeKey(o.data, k, keys.length - 1);
    }) },
    pose: { get: rigs.poseOf },
    to_mesh: { get: (o) => M('to_mesh', [], () => wrapData(structuredClone(evaluatedMesh(ctx.doc, o)), 'MESH')) },
    evaluated_get: { get: (o) => M('evaluated_get', [], () => wrapObject(o)) },
    copy: { get: (o) => M('copy', [], () => {
      const { id, ...rest } = o;
      void id;
      return pending({ ...structuredClone({ ...rest, data: null }), data: o.data });
    }) },
    ...animationMethods,
  };
  const wrapObject = (o) => facade(o, 'Object', objectSpec, { soft: true, items: (x) => (x.customProps ??= {}) });
  /** An object that is not in the scene until a collection links it, as in Blender. */
  const pending = (init) => { const o = addObject(ctx.doc, init); ctx.doc.objects.pop(); return wrapObject(o); };
  const link = (o, collection) => {
    const doc = ctx.doc;
    if (!doc.objects.includes(o)) { o.name = freeName(doc.objects, o.name); doc.objects.push(o); }
    o.collection = collection;
    touch(ctx);
  };
  const objects = (filter = () => true, api = {}) => list(ctx.doc.objects.filter(filter).map(wrapObject), api);

  // ── Collections, scene, context
  const sceneApi = createSceneApi(ctx, { facade, list, M, raise, raw, touch, vecProp, angles, alias, color, freeName, Matrix, wrapObject: (o) => wrapObject(o), wrapWorld: (w) => wrapWorld(w), wrapMaterial: (m) => wrapMaterial(m), link, objects });
  const { wrapCollection } = sceneApi;
  Object.assign(objectSpec, sceneApi.objectSpec);
  const renderSpec = {
    engine: { get: (r) => r.engine, set: (r, v) => { const e = ENGINES[v] ?? v; if (!['PATH', 'GPU', 'REALTIME'].includes(e)) raise('TypeError', `enum "${v}" not found in ('CYCLES', 'BLENDER_EEVEE', 'PATH', 'GPU', 'REALTIME')`); r.engine = e; } },
    resolution_x: alias('width'), resolution_y: alias('height'), resolution_percentage: alias('percent'), film_transparent: alias('filmTransparent'), use_freestyle: { get: (r) => Boolean(r.freestyle?.enabled), set: (r, v) => { r.freestyle.enabled = Boolean(v); } }, filepath: { get: () => '', set: () => {} }, fps: { get: () => ctx.doc.fps, set: (_, v) => { ctx.doc.fps = v; } },
    image_settings: { get: (r) => facade(r, 'ImageFormatSettings', { file_format: { get: (x) => x.format, set: (x, v) => { x.format = v; } } }, { soft: true }) },
  };
  // The open shutter and what an object says of its blur.
  const shut = (key, def, to = (v) => v, from = (v) => v) => ({ get: (r) => to(r.motionBlur?.[key] ?? def), set: (r, v) => { r.motionBlur = { enabled: false, shutter: 0.5, position: 'CENTER', ...r.motionBlur, [key]: from(v) }; } });
  Object.assign(renderSpec, sceneApi.renderSpec, { use_motion_blur: shut('enabled', false, Boolean, Boolean), motion_blur_shutter: shut('shutter', 0.5), motion_blur_position: shut('position', 'CENTER') });
  const samplesSpec = { motion_blur_steps: shut('steps', 8), rolling_shutter_type: shut('rolling', 'NONE'), rolling_shutter_duration: shut('rollingDuration', 0.1), samples: alias('samples'), taa_render_samples: alias('samples'), max_bounces: alias('bounces'), use_denoising: alias('denoise'),
    sample_clamp_direct: { get: (r) => r.clampDirect ?? 0, set: (r, v) => { r.clampDirect = Math.max(0, Number(v)); } }, sample_clamp_indirect: { get: (r) => r.clampIndirect ?? 10, set: (r, v) => { r.clampIndirect = Math.max(0, Number(v)); } } };
  const cursor = () => { const v = vec(ctx.doc.cursor); v[API] = { location: { get: () => vec(ctx.doc.cursor), set: (x) => fill(ctx.doc.cursor, x) } }; return v; };
  const keyingSets = createKeyingApi(ctx, { facade, list, M, raise, raw, wrapObject: (o) => wrapObject(o), getObject, touch });
  const sceneSpec = () => ({
    keying_sets: { get: keyingSets },
    name: { get: (d) => d.scenes.find((s) => s.id === d.activeScene)?.name ?? 'Scene', set: (d, v) => { const s = d.scenes.find((x) => x.id === d.activeScene); if (s) s.name = v; } },
    use_nodes: { get: (d) => Boolean(d.compositorEnabled), set: (d, v) => { d.compositorEnabled = Boolean(v); if (v) d.compositor ??= defaultCompositorGraph(); touch(ctx); } },
    node_tree: { get: (d) => (d.compositor ? wrapTree(d.compositor, null) : null) },
    frame_current: { get: (d) => d.frame, set: (d, v) => setFrame(d, v) },
    frame_set: { get: (d) => M('frame_set', ['frame'], ({ frame }) => setFrame(d, frame)) },
    render: { get: (d) => facade(d.render, 'RenderSettings', renderSpec, { soft: true }) },
    cycles: { get: (d) => facade(d.render, 'CyclesRenderSettings', samplesSpec, { soft: true }) }, eevee: { get: (d) => facade(d.render, 'SceneEEVEE', samplesSpec, { soft: true }) },
    world: { get: () => wrapWorld(), set: (d, v) => { const w = raw(v); if (w) d.world = w; } }, cursor: { get: cursor }, objects: { get: () => objects(() => true, { link: M('link', ['object'], ({ object }) => link(raw(object), ctx.doc.activeCollection)) }) },
    camera: { get: (d) => wrapObject(getObject(d, d.activeCamera)), set: (d, v) => { d.activeCamera = raw(v)?.id ?? null; } },
    collection: { get: (d) => wrapCollection(d.collections[0]) }, gravity: vecProp('gravity'), ...Object.fromEntries([['audio_volume', 'volume'], ['audio_distance_model', 'model'], ['audio_doppler_speed', 'speed'], ['audio_doppler_factor', 'doppler']].map(([name, key]) => [name, { get: (d) => sceneAudio(d)[key], set: (d, v) => { d.audio = { ...sceneAudio(d), [key]: v }; } }])), view_layers: { get: () => sceneApi.layersOf(layerMore()) },
    view_settings: { get: (d) => facade(d.render, 'ColorManagedViewSettings', { view_transform: { get: (r) => r.viewTransform, set: (r, v) => { r.viewTransform = /standard|raw/i.test(v) ? 'STANDARD' : /agx/i.test(v) && VIEWS.includes('AGX') ? 'AGX' : 'FILMIC'; } }, look: { get: () => 'None', set: () => {} } }, { soft: true }) },
    display_settings: { get: () => ({ display_device: 'sRGB' }) }, tool_settings: { get: () => Object.defineProperty(toolSettingsOf(ctx.doc), 'particle_edit', { enumerable: true, value: particleEditOf(ctx.doc, wrapObject) }) },
    rigidbody_world: { get: (d) => (d.rigidWorld ? facade(d.rigidWorld, 'RigidBodyWorld', { ...rigidWorldSpec(d, wrapCollection), point_cache: { get: () => facade(pointCacheOf(d, d.objects.find((x) => x.rigidBody), (e) => e.kind === 'RIGID_BODY'), 'PointCache', POINT_CACHE_SPEC, { soft: true }) } }, { soft: true }) : null) }, transform_orientation_slots: { get: () => orientationSlotsOf(ctx.doc) },
    unit_settings: { get: (d) => facade(d, 'UnitSettings', { system: alias('unitSystem'), scale_length: alias('unitScale') }, { soft: true }) },
  });
  const scene = () => facade(ctx.doc, 'Scene', sceneSpec(), { soft: true });
  /** What the open scene's layer knows of objects. */
  const layerMore = () => ({
    update: { get: () => M('update', [], () => { touch(ctx); }) }, depsgraph: { get: () => null },
    objects: { get: () => { const l = objects(); l[API] = { active: { get: () => wrapObject(activeObject(ctx.doc)), set: (v) => { ctx.doc.activeId = raw(v)?.id ?? null; touch(ctx); } }, selected: { get: () => list(selectedObjects(ctx.doc).map(wrapObject)) } }; return l; } },
    active_layer_collection: { get: () => ({ get collection() { return wrapCollection(ctx.doc.collections.find((c) => c.id === ctx.doc.activeCollection)); } }), set: (l, v) => { const c = raw(v); if (c?.id) ctx.doc.activeCollection = c.id; } },
  });
  const viewLayer = () => sceneApi.activeLayer(layerMore());
  const context = {
    get active_object() { return wrapObject(activeObject(ctx.doc)); }, get object() { return wrapObject(activeObject(ctx.doc)); }, get selected_objects() { return list(selectedObjects(ctx.doc).map(wrapObject)); },
    get selected_editable_objects() { return list(selectedObjects(ctx.doc).map(wrapObject)); },
    get mode() { return ctx.doc.mode; }, get scene() { return scene(); }, get view_layer() { return viewLayer(); }, get collection() { return wrapCollection(ctx.doc.collections.find((c) => c.id === ctx.doc.activeCollection) ?? ctx.doc.collections[0]); },
    evaluated_depsgraph_get: () => ({ update: () => null }), screen: { areas: list([]) }, area: null, region: null, space_data: null, preferences: { addons: list([]) },
    get tool_settings() { return sceneSpec().tool_settings.get(); },
    temp_override: native('temp_override', (args, kwargs) => {
      const o = toJS(kwargs?.get?.('active_object') ?? kwargs?.get?.('object') ?? null);
      const before = ctx.doc.activeId;
      return { __enter__: native('__enter__', () => { if (o) ctx.doc.activeId = raw(o).id; return null; }), __exit__: native('__exit__', () => { if (getObject(ctx.doc, before)) ctx.doc.activeId = before; return null; }) };
    }),
  };

  // ── bpy.data
  const dataOf = (...types) => [...new Map(ctx.doc.objects.filter((o) => types.includes(o.type) && o.data).map((o) => [o.data, o.type])).entries()].map(([d, type]) => wrapData(d, type));
  const gone = { remove: M('remove', ['item', 'do_unlink'], ({ item }) => { const d = raw(item); for (const o of ctx.doc.objects.filter((x) => x.data === d)) removeObject(ctx.doc, o.id); touch(ctx); }) };
  const named = (data, type, name) => { if (name) dataNames.set(data, name); return wrapData(data, type); };
  const curveData = () => ({ splines: [], bevelDepth: 0, resolution: 12 });
  const data = liveGetters({
    get objects() {
      return objects(() => true, {
        new: M('new', ['name', 'object_data'], ({ name, object_data: od = null }) => {
          const d = raw(od);
          const type = d ? kindOfData.get(d) ?? 'MESH' : 'EMPTY';
          const ids = d && pendingMaterials.get(d);
          return pending({ name, type, data: d ?? { display: 'PLAIN_AXES', size: 1 }, ...(dataNames.has(d) ? { dataName: dataNames.get(d) } : {}), ...(ids ? { materials: ids } : {}) });
        }),
        remove: M('remove', ['object', 'do_unlink'], ({ object }) => { removeObject(ctx.doc, raw(object).id); touch(ctx); }),
      });
    },
    get meshes() { return list(dataOf('MESH'), { ...gone, new: M('new', ['name'], ({ name }) => named(createMesh(), 'MESH', name)) }); },
    get curves() { return list(dataOf('CURVE', 'TEXT'), { ...gone, new: M('new', ['name', 'type'], ({ name, type = 'CURVE' }) => (type === 'FONT' ? named({ body: 'Text', size: 1, extrude: 0, font: null }, 'TEXT', name) : named(curveData(), 'CURVE', name))) }); },
    get lights() { return list(dataOf('LIGHT'), { ...gone, new: M('new', ['name', 'type'], ({ name, type = 'POINT' }) => named(defaultLight(type), 'LIGHT', name)) }); },
    get cameras() { return list(dataOf('CAMERA'), { ...gone, new: M('new', ['name'], ({ name }) => named(defaultCamera(), 'CAMERA', name)) }); },
    get materials() {
      return list(ctx.doc.materials.map(wrapMaterial), {
        new: M('new', ['name'], ({ name = 'Material' }) => { const m = defaultMaterial(freeName(ctx.doc.materials, name)); ctx.doc.materials.push(m); touch(ctx); return wrapMaterial(m); }),
        remove: M('remove', ['material', 'do_unlink'], ({ material }) => { const id = raw(material).id; ctx.doc.materials = ctx.doc.materials.filter((m) => m.id !== id); for (const o of ctx.doc.objects) o.materials = o.materials.map((x) => (x === id ? null : x)); touch(ctx); }),
      });
    },
    get collections() { return sceneApi.collections(); },
    get worlds() { return sceneApi.worlds(); },
    get scenes() { return sceneApi.scenes(scene); },
    get armatures() { return list(dataOf('ARMATURE'), { ...gone, new: M('new', ['name'], ({ name }) => named({ bones: [] }, 'ARMATURE', name)) }); },
    get textures() { return looks.textures(); },
    get node_groups() {
      return list((ctx.doc.nodeGroups ?? []).filter((g) => g.graph).map((g) => wrapTree(g.graph, g)), {
        new: M('new', ['name', 'type'], ({ name = 'NodeTree', type = 'GeometryNodeTree' }) => {
          // A tree of a kind an add-on made, kept in the file.
          if (isCustomTree(type)) { const made = newCustomTree(ctx.doc, type, String(name)); touch(ctx); return wrapTree(made.graph, made); }
          if (type !== 'GeometryNodeTree') raise('RuntimeError', `node groups of type ${type} cannot be made by a script here`);
          const made = { id: `grp${Date.now().toString(36)}${(ctx.doc.nodeGroups ?? []).length}`, name: freeName(ctx.doc.nodeGroups ?? [], String(name)), graph: defaultGeometryGraph() };
          (ctx.doc.nodeGroups ??= []).push(made);
          touch(ctx);
          return wrapTree(made.graph, made);
        }),
        remove: M('remove', ['tree'], ({ tree: which }) => { const g = raw(which); ctx.doc.nodeGroups = (ctx.doc.nodeGroups ?? []).filter((x) => x.graph !== g); touch(ctx); }),
      });
    },
    get particles() { return list([]); }, orphans_purge: M('orphans_purge', ['do_local_ids', 'do_linked_ids', 'do_recursive'], (p) => sceneApi.orphansPurge(p)),
    get images() { return ctx.doc.images; }, get texts() { return ctx.doc.texts; }, get actions() { return list([...actions.values()], { new: M('new', ['name'], ({ name = 'Action' }) => newAction(String(name))), remove: M('remove', ['action'], ({ action }) => { actions.delete(action?.name); }) }); },
  });

  // ── Operators: Blender's argument names, and the few operators that go by another name
  const DROP = new Set('align enter_editmode calc_uvs orient_type orient_matrix orient_matrix_type orient_axis_ortho constraint_axis mirror use_proportional_edit proportional_edit_falloff proportional_size use_proportional_connected use_proportional_projected snap use_snap_self center confirm use_global use_clip release_confirm keep_transform use_mesh_edges limit radius2 end_fill_type abso_major_rad abso_minor_rad mode generate_uvs major_rad minor_rad clamp_overlap use_auto_smooth auto_smooth_angle keep_original xmirror report'.split(' '));
  const RENAME = {
    'mesh.primitive_uv_sphere_add': { ring_count: 'rings' }, 'mesh.primitive_torus_add': { major_segments: 'major', minor_segments: 'minor', major_radius: 'majorRadius', minor_radius: 'minorRadius' }, 'mesh.primitive_cone_add': { radius1: 'radius' },
    'mesh.primitive_circle_add': { fill_type: 'fill' }, 'mesh.primitive_grid_add': { x_subdivisions: 'x', y_subdivisions: 'y' }, 'object.light_add': { type: 'kind' }, 'object.empty_add': { type: 'display', radius: 'size' }, 'mesh.bevel': { offset: 'width' }, 'object.forcefield_add': { type: 'kind' }, 'object.effector_add': { type: 'kind' },
  };
  const ALIAS = {
    'curve.primitive_bezier_curve_add': ['object.curve_add', { kind: 'BEZIER' }], 'curve.primitive_bezier_circle_add': ['object.curve_add', { kind: 'CIRCLE' }], 'curve.primitive_nurbs_circle_add': ['object.curve_add', { kind: 'CIRCLE' }], 'curve.primitive_nurbs_curve_add': ['object.curve_add', { kind: 'BEZIER' }], 'curve.primitive_nurbs_path_add': ['object.curve_add', { kind: 'PATH' }],
    'object.effector_add': ['object.forcefield_add', {}], 'object.shade_auto_smooth': ['object.shade_smooth', {}], 'object.shade_smooth_by_angle': ['object.shade_smooth', {}], 'object.convert': ['object.convert_mesh', {}],
  };
  const fail = (text) => raise('RuntimeError', `Error: ${text}`);
  const result = (r) => new PySet([r === 'CANCELLED' ? 'CANCELLED' : 'FINISHED']);
  const exec = (id, props) => {
    const why = ctx.forbid?.(id);
    if (why) fail(why);
    // Nothing selected is nothing done, not an error.
    if (/^object\.(delete|duplicate|shade_smooth|shade_flat|hide_set)$/.test(id) && !ctx.doc.selected.length) return 'CANCELLED';
    return runOp(ctx, id, props);
  };
  const call = (wanted, given) => {
    let [id, kw] = [wanted, { ...given }];
    const moved = kw.TRANSFORM_OT_translate;
    if (id === 'mesh.extrude_region_move' || id === 'mesh.extrude_context_move') { const how = raw(kw.MESH_OT_extrude_region ?? kw.MESH_OT_extrude_context) ?? {}; const r = exec('mesh.extrude_region', { offset: 0, use_normal_flip: Boolean(how.use_normal_flip), use_dissolve_ortho_edges: Boolean(how.use_dissolve_ortho_edges) }); if (moved?.value) exec('transform.translate', { value: moved.value }); return r; }
    if (id === 'object.duplicate_move' || id === 'mesh.duplicate_move') { const r = exec(id.replace('_move', ''), {}); if (moved?.value) exec('transform.translate', { value: moved.value }); return r; }
    if (/^(curve|curves|mball|pointcloud)\.\w+_move$/.test(id)) { kw = Object.fromEntries(Object.entries(kw).filter(([k]) => !/_OT_/.test(k))); if (moved?.value) kw.offset = moved.value.map(Number); }
    if (ALIAS[id]) { kw ={ ...ALIAS[id][1], ...kw }; [id] = ALIAS[id]; }
    const op = getOp(id);
    for (const [from, to] of Object.entries({ ...RENAME[wanted], ...RENAME[id] })) if (from in kw) { kw[to] = kw[from]; delete kw[from]; }
    const o = activeObject(ctx.doc);
    const indexOf = (items, name) => { const i = items.findIndex((x) => x.name === name); if (i < 0) fail(`"${name}" not found`); return i; };
    if (/^object\.modifier_(apply|remove|move_up|move_down)$/.test(id) && typeof kw.modifier === 'string') { kw.index = indexOf(o?.modifiers ?? [], kw.modifier); delete kw.modifier; }
    const bindOp = /^object\.(hook_reset|meshdeform_bind|surfacedeform_bind|correctivesmooth_bind)$/.test(id);
    if (bindOp) {
      const m = o?.modifiers.find((x) => x.name === kw.modifier) ?? fail(`"${kw.modifier}" not found`);
      return result(m.bound && id !== 'object.hook_reset' ? (delete m.bound, undefined) : bindNow(ctx.doc, o, m) ? undefined : 'CANCELLED');
    }
    if (id === 'object.hook_add_newob') return exec('object.hook_add', {});
    if (id === 'object.constraint_remove' && typeof kw.constraint === 'string') { kw.index = indexOf(o?.constraints ?? [], kw.constraint); delete kw.constraint; }
    // Scripts say each time whether what is near follows; left out, it does not.
    if (id.startsWith('transform.') && op?.props.some((p) => p.name === 'use_proportional_edit')) kw.use_proportional_edit ??= false;
    // A positive value turns clockwise seen from the axis's tip, as in the reference.
    if (id === 'transform.rotate') { if (kw.value !== undefined) { kw.angle = -kw.value / DEG; delete kw.value; } if (kw.orient_axis) { kw.axis = kw.orient_axis; delete kw.orient_axis; } }
    if (id === 'transform.resize' && typeof kw.value === 'number') kw.value = [kw.value, kw.value, kw.value];
    if (id === 'object.origin_set' && /MASS|BOUNDS/.test(kw.type ?? '')) kw.type = 'ORIGIN_GEOMETRY';
    if (id === 'object.parent_set' && /^ARMATURE/.test(kw.type ?? '')) kw.type = 'ARMATURE_AUTO';
    if (kw.fill === 'TRIFAN') kw.fill = 'FAN';
    // Where a new object goes, how it is turned (radians) and how large it is.
    const adds = /^mesh\.primitive_|^object\.(light|camera|empty|curve|text|metaball|armature|lattice|gpencil|forcefield|volume|collection_instance)_add$/.test(id);
    const place = adds ? { location: kw.location, rotation: kw.rotation, scale: kw.scale, radius: kw.radius } : {};
    const known = new Set(op.props.map((p) => p.name));
    const cone = id === 'mesh.primitive_cone_add' && kw.radius2 > 0 ? kw.radius2 : null;
    const open = id === 'mesh.primitive_cylinder_add' && kw.end_fill_type === 'NOTHING';
    for (const k of Object.keys(kw)) {
      if (known.has(k) && !(adds && (k === 'rotation' || k === 'scale'))) {
        const p = op.props.find((x) => x.name === k);
        if (p.type === 'enum' && p.options && !p.options.includes(kw[k])) raise('TypeError', `Converting py args to operator properties: enum "${kw[k]}" not found in (${p.options.join(', ')})`);
        kw[k] = raw(kw[k]);
        if (kw[k]?.id && p.type === 'string') kw[k] = kw[k].id;
        if (p.type === 'flags' && kw[k] != null && !Array.isArray(kw[k])) kw[k] = typeof kw[k] === 'string' ? [kw[k]] : [...(kw[k] instanceof PySet ? kw[k].items() : kw[k])];
        // Angles are degrees in the document and its operators, radians in a script.
        if (p.radians && kw[k] != null) kw[k] = Array.isArray(kw[k]) ? kw[k].map((a) => Number(a) / DEG) : Number(kw[k]) / DEG;
        continue;
      }
      if (!(adds && k in place) && !DROP.has(k)) note(`${wanted}(${k}=...) has no effect in this program`);
      delete kw[k];
    }
    if (adds && place.location && known.has('location')) kw.location = place.location.map(Number);
    const editing = ctx.doc.mode === 'EDIT';
    const r = exec(id, kw);
    const made = activeObject(ctx.doc);
    if (adds && !editing && made && r !== 'CANCELLED') {
      if (place.location) made.location = place.location.map(Number);
      if (place.rotation) made.rotation = place.rotation.map((a) => Number(a) / DEG);
      if (place.scale && !(place.scale.every((x) => !Number(x)))) made.scale = place.scale.map(Number);
      if (made.type === 'LIGHT' && place.radius !== undefined) made.data.radius = place.radius;
      if (made.type === 'CURVE' && place.radius !== undefined && place.radius !== 1) made.data.splines = made.data.splines.map((s) => ({ ...s, points: s.points.map((p) => p.map((x) => x * place.radius)) }));
      if (made.type === 'TEXT' && place.radius !== undefined) made.data.size = place.radius;
      if (cone) made.data = cylinderMesh(kw.vertices ?? 32, kw.radius ?? 1, kw.depth ?? 2, true, cone);
      if (open) made.data = cylinderMesh(kw.vertices ?? 32, kw.radius ?? 1, kw.depth ?? 2, false);
      touch(ctx);
    }
    return r;
  };
  const groups = new Set([...allOps().map((op) => op.id.split('.')[0]), ...Object.keys(ALIAS).map((k) => k.split('.')[0])]);
  const EXTRA = new Set(['mesh.extrude_region_move', 'mesh.extrude_context_move', 'object.duplicate_move', 'mesh.duplicate_move']);
  const ops = Object.fromEntries([...groups].map((group) => [group, new Proxy({}, {
    has: (_, name) => typeof name === 'string' && Boolean(getOp(`${group}.${name}`) ?? ALIAS[`${group}.${name}`] ?? EXTRA.has(`${group}.${name}`)),
    get: (_, name) => {
      if (typeof name !== 'string') return undefined;
      const id = `${group}.${name}`;
      const fn = native(name, (args, kwargs) => result(call(id, Object.fromEntries([...(kwargs ?? [])].map(([k, v]) => [k, toJS(v)])))));
      fn.poll = native('poll', () => { const op = getOp(ALIAS[id]?.[0] ?? id); try { return !op?.poll || Boolean(op.poll(ctx)); } catch { return false; } });
      return fn;
    },
  })]));

  return { ops, context, data, wrapObject, wrapNode, wrapTree };
}
