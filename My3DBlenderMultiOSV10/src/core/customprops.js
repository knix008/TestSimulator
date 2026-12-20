// Values of the user's own on objects, data, materials, bones, the scene and the world: `customProps` holds them, `customDefaults` what they go back to,
// and `customPropsUI` how they are edited: { [name]: { type, min, max, softMin, softMax, step, precision, description, subtype, length } }.
import { bool, choice, given, int, num, text as words } from './opprops.js';
import { contextValue } from './contextops.js';
import { parseLiteral, showLiteral } from './literals.js';

export const PROP_TYPES = ['FLOAT', 'FLOAT_ARRAY', 'INT', 'INT_ARRAY', 'BOOL', 'BOOL_ARRAY', 'STRING', 'DATA_BLOCK', 'PYTHON'];
export const SUBTYPES = { FLOAT: ['NONE', 'PIXEL', 'PERCENTAGE', 'FACTOR', 'ANGLE', 'DISTANCE', 'POWER', 'TEMPERATURE'], FLOAT_ARRAY: ['NONE', 'COLOR', 'COLOR_GAMMA', 'TRANSLATION', 'DIRECTION', 'VELOCITY', 'ACCELERATION', 'EULER', 'QUATERNION', 'AXISANGLE', 'XYZ'] };
export const ui = (holder, key) => holder.customPropsUI?.[key] ?? {};
export function typeOfValue(v, hint) {
  if (hint && PROP_TYPES.includes(hint)) return hint;
  if (typeof v === 'boolean') return 'BOOL';
  if (typeof v === 'number') return 'FLOAT';
  if (typeof v === 'string') return 'STRING';
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === 'boolean')) return 'BOOL_ARRAY';
  return Array.isArray(v) && v.length && v.every((x) => typeof x === 'number') ? 'FLOAT_ARRAY' : 'PYTHON';
}
const isArray = (type) => /_ARRAY$/.test(type);
/** A value as another type, as near as it gets; `length` for lists. */
export function convertValue(v, type, length = 3) {
  const one = { FLOAT: (x) => Number(x) || 0, INT: (x) => Math.round(Number(x) || 0), BOOL: (x) => Boolean(x) && x !== 'False' }[type.replace('_ARRAY', '')];
  const first = Array.isArray(v) ? v[0] : v;
  if (isArray(type)) return Array.from({ length }, (_, i) => one(Array.isArray(v) ? v[i] ?? 0 : typeof v === 'object' ? 0 : v));
  if (type === 'STRING') return typeof v === 'string' ? v : Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v) : String(v ?? '');
  if (type === 'DATA_BLOCK') return typeof v === 'string' ? v : null;
  if (type === 'PYTHON') return v;
  return one(typeof first === 'object' ? 0 : first);
}
const held = (v, { min = -Infinity, max = Infinity }) => (Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? Math.min(max, Math.max(min, x)) : x)) : typeof v === 'number' ? Math.min(max, Math.max(min, v)) : v);
export function addProperty(holder) {
  const props = (holder.customProps ??= {});
  let name = 'prop';
  for (let i = 1; name in props; i++) name = `prop${i}`;
  props[name] = 1;
  (holder.customDefaults ??= {})[name] = 1;
  (holder.customPropsUI ??= {})[name] = { type: 'FLOAT', softMin: 0, softMax: 1 };
  return name;
}
export function removeProperty(holder, name) {
  if (!(name in (holder.customProps ?? {}))) return false;
  for (const bag of ['customProps', 'customDefaults', 'customPropsUI']) if (holder[bag]) delete holder[bag][name];
  for (const path of Object.keys(holder.anim?.fcurves ?? {})) if (path === `customProps.${name}` || path.startsWith(`customProps.${name}.`)) delete holder.anim.fcurves[path];
  return true;
}
/** Takes new settings for a property: its name, its type, what it may be. The value comes along; keys and drivers follow a new name. */
export function editProperty(holder, old, s) {
  const props = holder.customProps;
  if (!props || !(old in props)) return 'There is no such property';
  const name = s.name || old;
  if (name !== old && name in props) return 'A property of this name is there already';
  const { type } = s;
  const number = /FLOAT|INT/.test(type);
  const range = number ? { min: s.min ?? -Infinity, max: s.max ?? Infinity } : {};
  if (number && range.min > range.max) return 'The smallest value is above the largest one';
  const keep = { type, description: s.description ?? '', ...(isArray(type) ? { length: s.length } : {}), ...(s.subtype && s.subtype !== 'NONE' ? { subtype: s.subtype } : {}) };
  if (number) { for (const k of ['min', 'max']) if (Number.isFinite(range[k])) keep[k] = range[k]; keep.softMin = s.useSoft ? Math.max(range.min, s.softMin) : range.min; keep.softMax = s.useSoft ? Math.min(range.max, s.softMax) : range.max; for (const k of ['softMin', 'softMax']) if (!Number.isFinite(keep[k])) delete keep[k]; keep.step = s.step ?? 0.1; if (/FLOAT/.test(type)) keep.precision = s.precision ?? 3; }
  const put = (bag, value) => { holder[bag] = Object.fromEntries(Object.entries(holder[bag] ?? {}).map(([k, v]) => (k === old ? [name, value] : [k, v]))); if (!(name in holder[bag])) holder[bag][name] = value; };
  put('customProps', held(convertValue(props[old], type, s.length), range));
  put('customDefaults', held(convertValue(s.def ?? props[old], type, s.length), range));
  put('customPropsUI', keep);
  if (name !== old) {
    const move = (path) => (path === `customProps.${old}` ? `customProps.${name}` : path.startsWith(`customProps.${old}.`) ? `customProps.${name}${path.slice(`customProps.${old}`.length)}` : path);
    if (holder.anim) for (const bag of ['fcurves', 'meta', 'modifiers', 'extrapolation']) if (holder.anim[bag]) holder.anim[bag] = Object.fromEntries(Object.entries(holder.anim[bag]).map(([p, x]) => [move(p), x]));
    for (const d of holder.drivers ?? []) d.path = move(d.path);
  }
  return '';
}
export function registerCustomPropOps(register) {
  const path = { ...words('data_path', 'Data Path', '데이터 경로', 'object'), hidden: true };
  const name = { ...words('property_name', 'Property Name', '속성 이름'), hidden: true };
  const holderOf = (ctx, p) => { if (p.data_path.startsWith('material:')) return ctx.doc.materials.find((m) => m.id === p.data_path.slice(9)) ?? null; if (p.data_path.startsWith('collection:')) return ctx.doc.collections.find((c) => c.id === p.data_path.slice(11)) ?? null; const x = contextValue(ctx, p.data_path || 'object')?.value; return x && typeof x === 'object' && !Array.isArray(x) ? x : null; };
  const op = (id, en, ko, icon, exec, props = []) => register({ id: `wm.properties_${id}`, en, ko, icon, props: [path, ...props], exec: (ctx, p) => { const h = holderOf(ctx, p); return h ? exec(h, p, ctx) : 'CANCELLED'; } });
  op('add', 'Add Property', '속성 추가', 'add', (h) => { addProperty(h); });
  op('remove', 'Remove Property', '속성 제거', 'remove', (h, p) => (removeProperty(h, p.property_name) ? undefined : 'CANCELLED'), [name]);
  op('edit_value', 'Edit Property Value', '속성 값 편집', 'pencil', (h, p) => {
    if (!(p.property_name in (h.customProps ?? {}))) return 'CANCELLED';
    const v = parseLiteral(p.eval_string);
    if (v === undefined) throw new Error('This is not a value: write a number, a text in quotes, True, False, or a list');
    const u = ui(h, p.property_name);
    h.customProps[p.property_name] = u.type && u.type !== 'PYTHON' ? held(convertValue(v, u.type, u.length ?? (Array.isArray(v) ? v.length : 3)), u) : v;
    return undefined;
  }, [name, words('eval_string', 'Value', '값')]);
  const numeric = (p) => /FLOAT|INT/.test(p.property_type);
  const list = (p) => /_ARRAY$/.test(p.property_type);
  const when = (prop, test) => ({ ...prop, when: test });
  op('edit', 'Edit Property', '속성 편집', 'settings', (h, p) => {
    const type = p.property_type;
    const real = /FLOAT/.test(type);
    const [a, b, c, d, e] = real ? [p.min_float, p.max_float, p.soft_min_float, p.soft_max_float, p.step_float] : [p.min_int, p.max_int, p.soft_min_int, p.soft_max_int, p.step_int];
    const def = parseLiteral(p.default_value);
    const why = editProperty(h, p.property_name, { name: p.new_name, type, description: p.description, useSoft: p.use_soft_limits, length: p.array_length, min: a <= -1e30 ? -Infinity : a, max: b >= 1e30 ? Infinity : b, softMin: c, softMax: d, step: e, precision: p.precision, subtype: p.subtype, def: def === undefined ? (p.default_value || undefined) : def });
    if (why) throw new Error(why);
  }, [
    name, words('new_name', 'Property Name', '속성 이름'), choice('property_type', 'Type', '종류', 'FLOAT', PROP_TYPES), words('default_value', 'Default Value', '기본값'),
    when(int('array_length', 'Array Length', '개수', 3, 1, 32), list),
    when(num('min_float', 'Min', '최솟값', -1e30), (p) => numeric(p) && /FLOAT/.test(p.property_type)), when(num('max_float', 'Max', '최댓값', 1e30), (p) => numeric(p) && /FLOAT/.test(p.property_type)),
    when(int('min_int', 'Min', '최솟값', -1e30), (p) => /INT/.test(p.property_type)), when(int('max_int', 'Max', '최댓값', 1e30), (p) => /INT/.test(p.property_type)),
    when(bool('use_soft_limits', 'Soft Limits', '부드러운 한계'), numeric),
    when(num('soft_min_float', 'Soft Min', '부드러운 최솟값', 0), (p) => p.use_soft_limits && /FLOAT/.test(p.property_type)), when(num('soft_max_float', 'Soft Max', '부드러운 최댓값', 1), (p) => p.use_soft_limits && /FLOAT/.test(p.property_type)),
    when(int('soft_min_int', 'Soft Min', '부드러운 최솟값', 0), (p) => p.use_soft_limits && /INT/.test(p.property_type)), when(int('soft_max_int', 'Soft Max', '부드러운 최댓값', 1), (p) => p.use_soft_limits && /INT/.test(p.property_type)),
    when(num('step_float', 'Step', '단계', 0.1, 0.001), (p) => /FLOAT/.test(p.property_type)), when(int('step_int', 'Step', '단계', 1, 1), (p) => /INT/.test(p.property_type)),
    when(int('precision', 'Precision', '자릿수', 3, 0, 8), (p) => /FLOAT/.test(p.property_type)),
    { ...when(choice('subtype', 'Subtype', '세부 종류', 'NONE', [...new Set([...SUBTYPES.FLOAT, ...SUBTYPES.FLOAT_ARRAY])]), (p) => /FLOAT/.test(p.property_type)), choose: (p) => SUBTYPES[p.property_type] ?? ['NONE'] },
    words('description', 'Description', '설명'), given('is_overridable_library', false),
  ]);
  register({ id: 'wm.properties_context_change', en: 'Show Properties Tab', ko: '속성 탭 보기', icon: 'ed-properties', undo: false, props: [given('context', '')], exec: (ctx, p) => (ctx.showPropertiesTab?.(p.context) ? undefined : 'CANCELLED') });
}
/** What the settings dialog of a property starts with. */
export function propertySettings(holder, name) {
  const u = ui(holder, name);
  const v = holder.customProps[name];
  const type = typeOfValue(v, u.type);
  const real = /FLOAT/.test(type);
  const ends = real ? '_float' : '_int';
  return {
    property_name: name, new_name: name, property_type: type, default_value: showLiteral(holder.customDefaults?.[name] ?? v), array_length: Array.isArray(v) ? v.length : 3, description: u.description ?? '', subtype: u.subtype ?? 'NONE', precision: u.precision ?? 3,
    [`min${ends}`]: u.min ?? -1e30, [`max${ends}`]: u.max ?? 1e30, use_soft_limits: (u.softMin !== undefined && u.softMin !== u.min) || (u.softMax !== undefined && u.softMax !== u.max), [`soft_min${ends}`]: u.softMin ?? 0, [`soft_max${ends}`]: u.softMax ?? 1, [`step${ends}`]: u.step ?? (real ? 0.1 : 1),
  };
}
