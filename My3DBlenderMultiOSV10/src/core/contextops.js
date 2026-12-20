// Operators that change a setting named by its path, for keys, menus and add-ons: 'object.show_wire', 'scene.render.resolution_x', 'tool_settings.use_snap',
// 'space_data.show_region_ui'. A path is only names and indices: nothing in it is run. Names are Blender's where the two differ, else the document's own.
import { activeBone } from './bonekit.js';
import { parseLiteral } from './literals.js';
import { GP_SCULPT_TOOLS } from './gpencil.js';
import { CONSTRAINTS, activeObject, getMaterial, setFrame } from './doc.js';
import { MODIFIERS } from './modifiers.js';
import { bool, choice, given, num, text as words } from './opprops.js';

const DEG = Math.PI / 180;
const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const same = (key) => ({ get: (o) => o[key], set: (o, v) => { o[key] = v; } });
const degrees = (key) => ({ get: (o) => (Array.isArray(o[key]) ? o[key].map((x) => x * DEG) : o[key] * DEG), set: (o, v) => { o[key] = Array.isArray(v) ? v.map((x) => x / DEG) : v / DEG; }, unit: DEG });
/** Blender's names for what is called something else here, by what they are asked of. */
const NAMES = {
  object: { rotation_euler: degrees('rotation'), display_type: same('displayType'), hide_render: same('hideRender'), hide_select: same('hideSelect'), hide_viewport: same('hide'), rotation_mode: same('rotationMode'), show_in_front: same('inFront'), show_name: same('showName'), show_axis: same('showAxis'), show_wire: same('showWire'), show_bounds: same('showBounds'), display_bounds_type: same('boundsType'), active_material_index: same('activeSlot') },
  scene: { frame_current: { get: (d) => d.frame, set: (d, v) => setFrame(d, Math.round(v)) }, camera: { get: (d) => d.activeCamera, set: (d, v) => { d.activeCamera = v; }, id: 'objects' }, use_preview_range: { get: (d) => Boolean(d.previewRange), set: (d, v) => { d.previewRange = v ? d.previewRange ?? [d.frameStart, d.frameEnd] : null; } } },
  render: { resolution_x: same('width'), resolution_y: same('height'), resolution_percentage: same('percent'), film_transparent: same('filmTransparent'), use_motion_blur: { get: (r) => Boolean(r.motionBlur?.enabled), set: (r, v) => { r.motionBlur.enabled = Boolean(v); } }, use_freestyle: { get: (r) => Boolean(r.freestyle?.enabled), set: (r, v) => { r.freestyle.enabled = Boolean(v); } }, use_sequencer: same('useSequencer') },
  tool_settings: {
    use_snap: { get: (d) => d.snap.enabled, set: (d, v) => { d.snap.enabled = Boolean(v); } }, use_proportional_edit: { get: (d) => d.proportional.enabled, set: (d, v) => { d.proportional.enabled = Boolean(v); } },
    use_proportional_connected: { get: (d) => d.proportional.connected, set: (d, v) => { d.proportional.connected = Boolean(v); } }, proportional_size: { get: (d) => d.proportional.size, set: (d, v) => { d.proportional.size = Math.max(1e-4, v); } },
    proportional_edit_falloff: { get: (d) => d.proportional.falloff, set: (d, v) => { d.proportional.falloff = v; }, options: ['SMOOTH', 'SPHERE', 'ROOT', 'INVERSE_SQUARE', 'SHARP', 'LINEAR', 'CONSTANT', 'RANDOM'] },
  },
  data: { angle: degrees('angle') },
};
const ENUMS = {
  displayType: ['BOUNDS', 'WIRE', 'SOLID', 'TEXTURED'], rotationMode: ['QUATERNION', 'XYZ', 'XZY', 'YXZ', 'YZX', 'ZXY', 'ZYX', 'AXIS_ANGLE'], engine: ['PATH', 'GPU', 'REALTIME'], viewTransform: ['FILMIC', 'STANDARD', 'AGX'],
  shading: ['WIREFRAME', 'SOLID', 'MATERIAL', 'RENDERED'], unitSystem: ['NONE', 'METRIC', 'IMPERIAL'], kind: null, tool: GP_SCULPT_TOOLS,
};
const PATH = /^[A-Za-z_]\w*(?:\.[A-Za-z_0-9]\w*|\["[^"]*"\]|\['[^']*'\]|\[-?\d+\])*$/;
const stepsOf = (path) => [...path.matchAll(/\["([^"]*)"\]|\['([^']*)'\]|\[(-?\d+)\]|([A-Za-z_0-9]\w*)/g)].map((m) => ({ name: m[1] ?? m[2] ?? (m[3] !== undefined ? Number(m[3]) : m[4]), item: m[1] !== undefined || m[2] !== undefined }));

const bone = (obj) => (obj?.type === 'ARMATURE' ? obj.data.bones[activeBone(obj.data)] ?? null : null);
/** What a path starts from, and which names it goes by. */
function rootOf(ctx, name) {
  const { doc } = ctx;
  const obj = activeObject(doc);
  const roots = {
    object: () => [obj, 'object'], active_object: () => [obj, 'object'], material: () => [getMaterial(doc, obj?.materials?.[obj.activeSlot ?? 0] ?? obj?.materials?.[0]), 'material'], scene: () => [doc, 'scene'], world: () => [doc.world, 'world'], active_bone: () => [bone(obj), 'bone'], active_pose_bone: () => [bone(obj), 'bone'],
    tool_settings: () => [doc, 'tool_settings'], space_data: () => [ctx.spaceData?.() ?? null, 'space'], preferences: () => [ctx.preferences?.() ?? null, 'preferences'], area: () => [ctx.areaData?.() ?? null, 'area'],
    light: () => [obj?.type === 'LIGHT' ? obj.data : null, 'data'], camera: () => [obj?.type === 'CAMERA' ? obj.data : null, 'data'], mesh: () => [obj?.type === 'MESH' ? obj.data : null, 'data'], curve: () => [obj?.type === 'CURVE' ? obj.data : null, 'data'], armature: () => [obj?.type === 'ARMATURE' ? obj.data : null, 'data'],
  };
  return Object.hasOwn(roots, name) ? roots[name]() : [null, ''];
}
const KIND = { data: 'data', render: 'render', tool_settings: 'tool_settings', active_material: 'material' };
const stepInto = (ctx, at, kind, { name, item }) => {
  if (at == null) return [undefined, ''];
  if (item && at.customProps) return [at.customProps[name], '', at.customProps, name];
  if (typeof name === 'number' && Array.isArray(at)) { const i = name < 0 ? at.length + name : name; return [at[i], at[i]?.type && at[i]?.location ? 'object' : '', at, i]; }
  if (item && Array.isArray(at)) { const i = at.findIndex((x) => x.name === name); return [at[i], kind === 'objects' ? 'object' : '', at, i]; }
  if (kind === 'scene' && name === 'tool_settings') return [ctx.doc, 'tool_settings'];
  if (kind === 'object' && name === 'active_material') return [getMaterial(ctx.doc, at.materials?.[at.activeSlot ?? 0]), 'material'];
  if (kind === 'scene' && name === 'world') return [at.world, 'world'];
  const rule = Object.hasOwn(NAMES[kind] ?? {}, name) ? NAMES[kind][name] : null;
  if (rule) return [rule.get(at), '', at, name, rule];
  if (at.__spec?.[name]) return [at.__spec[name].get(), '', at, name, { get: () => at.__spec[name].get(), set: (_, v) => at.__spec[name].set(v), options: at.__spec[name].options }];
  const has = (k) => typeof at === 'object' && k in at && !(k in Object.prototype);
  const key = has(name) ? name : has(camel(name)) ? camel(name) : null;
  return key === null ? [undefined, '', at, camel(name)] : [at[key], KIND[name] ?? (key === 'objects' ? 'objects' : ''), at, key];
};
/** Something named by a path, to read and to set; null when there is no such thing. */
export function contextValue(ctx, path) {
  if (!PATH.test(path)) return null;
  const steps = stepsOf(path);
  let [at, kind] = rootOf(ctx, steps[0].name);
  let last = null;
  for (const step of steps.slice(1)) {
    const [next, nextKind, holder, key, rule] = stepInto(ctx, at, kind, step);
    if (next === undefined) return null;
    last = { holder, key, rule };
    at = next; kind = nextKind;
  }
  if (!last?.holder) return at == null ? null : { value: at, readOnly: true };
  const { holder, key, rule } = last;
  const spec = !rule && (MODIFIERS[holder.type]?.props?.[key] ?? CONSTRAINTS[holder.type]?.[key]);
  const own = holder === activeObject(ctx.doc)?.customProps ? activeObject(ctx.doc).customPropsUI?.[key] : null;
  return {
    get value() { return rule ? rule.get(holder) : holder[key]; },
    set(v) { if (rule) rule.set(holder, v); else holder[key] = v; },
    options: rule?.options ?? spec?.options ?? ENUMS[rule ? camel(steps.at(-1).name) : key] ?? null, min: spec?.min ?? own?.min, max: spec?.max ?? own?.max, holder, key, id: rule?.id,
  };
}
export function registerContextOps(register) {
  const path = words('data_path', 'Data Path', '데이터 경로');
  const op = (id, en, ko, icon, exec, props = []) => register({
    id: `wm.context_${id}`, en, ko, icon, props: [path, ...props].map((p) => ({ ...p, hidden: true })),
    exec: (ctx, p) => { const v = contextValue(ctx, p.data_path); if (!v || v.readOnly) return 'CANCELLED'; return exec(v, p, ctx); },
  });
  const put = (v, next) => { if (Object.is(v.value, next)) return 'CANCELLED'; v.set(next); return undefined; };
  const held = (v, x) => Math.min(v.max ?? Infinity, Math.max(v.min ?? -Infinity, x));
  op('toggle', 'Context Toggle', '켜고 끄기', 'check', (v, p) => put(v, !v.value), [given('module', '')]);
  op('toggle_enum', 'Context Toggle Values', '두 값 바꿔 쓰기', 'sync', (v, p) => put(v, v.value === p.value_1 ? p.value_2 : p.value_1), [given('value_1', ''), given('value_2', '')]);
  op('set_boolean', 'Context Set Boolean', '켜짐 설정', 'check', (v, p) => put(v, Boolean(p.value)), [bool('value', 'Value', '값', true)]);
  op('set_int', 'Context Set', '정수 설정', 'pencil', (v, p) => put(v, held(v, Math.round(p.relative ? v.value + p.value : p.value))), [given('value', 0), given('relative', false)]);
  op('set_float', 'Context Set Float', '실수 설정', 'pencil', (v, p) => put(v, held(v, p.relative ? v.value + p.value : p.value)), [num('value', 'Value', '값', 0), given('relative', false)]);
  op('set_string', 'Context Set String', '글 설정', 'pencil', (v, p) => put(v, String(p.value)), [given('value', '')]);
  op('set_enum', 'Context Set Enum', '고르기 설정', 'pencil', (v, p) => (v.options && !v.options.includes(p.value) ? 'CANCELLED' : put(v, p.value)), [given('value', '')]);
  op('set_value', 'Context Set Value', '값 설정', 'pencil', (v, p, ctx) => { const x = parseLiteral(p.value) ?? contextValue(ctx, p.value)?.value; return x === undefined ? 'CANCELLED' : put(v, structuredClone(x)); }, [given('value', '')]);
  op('set_id', 'Set Library ID', '데이터 블록 설정', 'link', (v, p, { doc }) => {
    const lists = v.id ? [doc[v.id]] : [doc.objects, doc.materials, doc.images, doc.collections, doc.texts, doc.actions, doc.textures].filter(Array.isArray);
    const hit = lists.flat().find((x) => x.name === p.value || x.id === p.value);
    if (!hit && p.value !== '') return 'CANCELLED';
    return put(v, hit?.id ?? null);
  }, [given('value', '')]);
  op('scale_float', 'Context Scale Float', '실수 곱하기', 'tool-scale', (v, p) => put(v, held(v, v.value * p.value)), [num('value', 'Value', '값', 1)]);
  op('scale_int', 'Context Scale Int', '정수 곱하기', 'tool-scale', (v, p) => {
    if (p.value === 1) return 'CANCELLED';
    const next = Math.trunc(v.value * p.value);
    return put(v, held(v, p.always_step && next === v.value ? v.value + (p.value > 1 ? 1 : -1) : p.always_step ? (p.value > 1 ? Math.max(next, v.value + 1) : Math.min(next, v.value - 1)) : next));
  }, [num('value', 'Value', '값', 1), given('always_step', true)]);
  op('cycle_int', 'Context Int Cycle', '정수 돌려 바꾸기', 'sync', (v, p) => {
    const next = held(v, v.value + (p.reverse ? -1 : 1));
    if (next !== v.value) return put(v, next);
    const round = p.reverse ? v.max : v.min;
    return p.wrap && Number.isFinite(round) ? put(v, round) : 'CANCELLED';
  }, [given('reverse', false), given('wrap', false)]);
  op('cycle_enum', 'Context Enum Cycle', '고르기 돌려 바꾸기', 'sync', (v, p) => {
    const list = v.options; const i = list?.indexOf(v.value) ?? -1;
    if (i < 0) return 'CANCELLED';
    const to = i + (p.reverse ? -1 : 1);
    if ((to < 0 || to >= list.length) && !p.wrap) return 'CANCELLED';
    return put(v, list[(to + list.length) % list.length]);
  }, [given('reverse', false), given('wrap', false)]);
  op('cycle_array', 'Context Array Cycle', '목록 돌리기', 'sync', (v, p) => { if (!Array.isArray(v.value) || v.value.length < 2) return 'CANCELLED'; const a = [...v.value]; if (p.reverse) a.unshift(a.pop()); else a.push(a.shift()); v.set(a); return undefined; }, [given('reverse', false)]);

  /** The things a list path names, each with one of its values: those that have none are left out. */
  const each = (ctx, p) => {
    const list = /^selected_(editable_)?objects$/.test(p.data_path_iter) ? ctx.doc.objects.filter((o) => ctx.doc.selected.includes(o.id)) : contextValue(ctx, p.data_path_iter)?.value;
    if (!Array.isArray(list)) return [];
    // Each one takes the place of the active object while its path is looked up.
    return list.map((item) => contextValue({ doc: Object.create(ctx.doc, { objects: { value: [item] }, activeId: { value: item.id } }) }, `object.${p.data_path_item}`)).filter((v) => v && !v.readOnly);
  };
  register({
    id: 'wm.context_collection_boolean_set', en: 'Context Collection Boolean Set', ko: '여럿을 켜고 끄기', icon: 'check', props: [given('data_path_iter', ''), given('data_path_item', ''), { ...choice('type', 'Type', '종류', 'TOGGLE', ['TOGGLE', 'ENABLE', 'DISABLE']), hidden: true }],
    exec: (ctx, p) => {
      const list = each(ctx, p).filter((v) => typeof v.value === 'boolean');
      if (!list.length) return 'CANCELLED';
      const on = p.type === 'ENABLE' ? true : p.type === 'DISABLE' ? false : !list.some((v) => v.value);
      for (const v of list) v.set(on);
      return undefined;
    },
  });
  register({
    id: 'wm.context_modal_mouse', en: 'Context Modal Mouse', ko: '끌어서 값 바꾸기', icon: 'mouse', props: [given('data_path_iter', ''), given('data_path_item', ''), given('header_text', ''), { ...num('input_scale', 'Scale', '배율', 0.01), hidden: true }, given('invert', false), given('initial_x', 0), { ...num('delta', 'Delta', '움직임', 0), hidden: true }],
    exec: (ctx, p) => {
      const list = each(ctx, p).filter((v) => typeof v.value === 'number');
      if (!list.length) return 'CANCELLED';
      if (!p.delta) return ctx.dragValues?.(list, p) ? undefined : 'CANCELLED';
      for (const v of list) v.set(held(v, v.value + (p.invert ? -1 : 1) * p.delta * p.input_scale));
      return undefined;
    },
  });
  for (const [id, en, ko, pie] of [['menu_enum', 'Context Enum Menu', '고르기 메뉴', false], ['pie_enum', 'Context Enum Pie', '고르기 파이 메뉴', true]]) register({
    id: `wm.context_${id}`, en, ko, icon: 'down', undo: false, props: [{ ...path, hidden: true }],
    exec: (ctx, p) => { const v = contextValue(ctx, p.data_path); return v?.options && ctx.chooseEnum?.({ path: p.data_path, options: v.options, value: v.value, pie }) ? undefined : 'CANCELLED'; },
  });
}
