// Object types: every document object has a type (e.g. 'part.box', 'pd.pad', 'sketch') that says which
// properties it has, how it is built from them (build), what it links to, what it shows under itself in the
// model tree and which workbench made it. Workbenches register their types with defineType.
//
// Property kinds (value stored in obj.props[key]):
//   length (mm) · angle (deg) · float · int · percent · bool · string · text (several lines) · enum (options)
//   vector [x, y, z] · placement { base, axis, angle } · color '#rrggbb' · file (a path or a data: URL)
//   link (object name | null) · linkList [names] · linkSub { obj, subs: ['Face1', 'Edge2'] } · linkSubList [{ obj, subs }]
//   floatList [numbers] · vectorList [[x, y, z], …] · stringList [texts] · data (any JSON, not shown)
import { IDENTITY } from './placement.js';

export const TYPES = new Map();
export const PROPERTY_KINDS = ['length', 'angle', 'float', 'int', 'percent', 'bool', 'string', 'text', 'enum', 'vector', 'placement', 'color', 'file', 'link', 'linkList', 'linkSub', 'linkSubList', 'floatList', 'vectorList', 'stringList', 'data', 'material'];
export const LINK_KINDS = new Set(['link', 'linkList', 'linkSub', 'linkSubList']);
export const NUMBER_KINDS = new Set(['length', 'angle', 'float', 'int', 'percent']);

/**
 * A property definition: P('Length', 'length', 10, { group: 'Box', min: 0, ko: '길이', en: 'Length' }).
 * Options: group, min, max, step, options (enum values), hidden (true, or (obj, doc) → true), readOnly, tip ({ ko, en }), ko / en (label),
 * unit, linkTypes (which object types a link may point at), task (shown in the task panel when creating).
 */
export function P(key, kind, value, options = {}) {
  if (!PROPERTY_KINDS.includes(kind)) throw new Error(`unknown property kind ${kind}`);
  return { key, kind, default: value, group: options.group ?? 'Base', ...options };
}

/** The placement every positioned object has (group "Base"). */
export const PLACEMENT = P('Placement', 'placement', IDENTITY, { group: 'Base', ko: '배치', en: 'Placement' });

/** View properties every object shows (the "View" tab of the property editor). */
export const VIEW_PROPS = [
  P('Visibility', 'bool', true, { group: 'Display', ko: '보임', en: 'Visibility' }),
  P('DisplayMode', 'enum', 'Flat Lines', { group: 'Display', options: ['Flat Lines', 'Shaded', 'Wireframe', 'Points'], ko: '표시 모드', en: 'Display mode' }),
  P('ShapeColor', 'color', '#ccccd4', { group: 'Object style', ko: '모양 색', en: 'Shape color' }),
  P('LineColor', 'color', '#1a1a1a', { group: 'Object style', ko: '선 색', en: 'Line color' }),
  P('PointColor', 'color', '#1a1a1a', { group: 'Object style', ko: '점 색', en: 'Point color' }),
  P('Transparency', 'percent', 0, { group: 'Object style', min: 0, max: 100, ko: '투명도', en: 'Transparency' }),
  P('LineWidth', 'float', 2, { group: 'Object style', min: 0.5, max: 10, step: 0.5, ko: '선 굵기', en: 'Line width' }),
  P('PointSize', 'float', 2, { group: 'Object style', min: 1, max: 20, step: 1, ko: '점 크기', en: 'Point size' }),
  P('Selectable', 'bool', true, { group: 'Selection', ko: '선택 가능', en: 'Selectable' }),
  P('Deviation', 'percent', 0.5, { group: 'Object style', min: 0.01, max: 10, step: 0.1, ko: '편차', en: 'Deviation' }),
];

/**
 * Registers a type. def: { wb, icon, ko, en (the type's name), base (English name for new objects, e.g. 'Box'),
 * props: [P(...)], placement (default true), build(obj, ctx) → result, children(obj, doc) → names,
 * hides(obj) → names hidden when it is made, kind ('shape' | 'sketch' | 'mesh' | 'points' | 'group' | 'sheet'
 * | 'page' | 'annotation' | 'data'), group (true: can hold other objects through its 'Group' property) }.
 */
export function defineType(id, def) {
  const props = [...(def.placement === false ? [] : [PLACEMENT]), ...(def.props ?? [])];
  const seen = new Set();
  for (const p of props) { if (seen.has(p.key)) throw new Error(`${id}: property ${p.key} twice`); seen.add(p.key); }
  const full = { kind: 'shape', icon: 'cube', base: id.split('.').pop().replace(/^./, (c) => c.toUpperCase()), ...def, id, props, propMap: new Map(props.map((p) => [p.key, p])) };
  TYPES.set(id, full);
  return full;
}

export const typeOf = (id) => TYPES.get(id) ?? null;
export const propDef = (type, key) => TYPES.get(type)?.propMap.get(key) ?? VIEW_PROPS.find((p) => p.key === key) ?? null;

/** A fresh copy of a default value (vectors and placements are arrays/objects: never share them). */
export const cloneValue = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

export function defaultProps(type) {
  const def = typeOf(type);
  if (!def) throw new Error(`unknown type ${type}`);
  return Object.fromEntries(def.props.map((p) => [p.key, cloneValue(p.default)]));
}

export const defaultView = () => Object.fromEntries(VIEW_PROPS.map((p) => [p.key, cloneValue(p.default)]));

/** The object names a property value links to. */
export function linkNames(kind, value) {
  if (value == null) return [];
  switch (kind) {
    case 'link': return typeof value === 'string' && value ? [value] : [];
    case 'linkList': return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v) : [];
    case 'linkSub': return value?.obj ? [value.obj] : [];
    case 'linkSubList': return Array.isArray(value) ? value.map((v) => v?.obj).filter(Boolean) : [];
    default: return [];
  }
}

/** Coerces a value to its property kind (the property editor and scripts hand in text and odd shapes). */
export function coerce(def, value) {
  const k = def.kind;
  if (k === 'length' || k === 'angle' || k === 'float' || k === 'percent') {
    let n = Number(value);
    if (!Number.isFinite(n)) n = Number(def.default) || 0;
    if (def.min != null) n = Math.max(def.min, n);
    if (def.max != null) n = Math.min(def.max, n);
    return n;
  }
  if (k === 'int') { let n = Math.round(Number(value)); if (!Number.isFinite(n)) n = def.default; if (def.min != null) n = Math.max(def.min, n); if (def.max != null) n = Math.min(def.max, n); return n; }
  if (k === 'bool') return value === true || value === 'true' || value === 1 || value === '1';
  if (k === 'enum') {
    const opts = typeof def.options === 'function' ? def.options() : def.options;
    if (opts?.includes(value)) return value;
    // openOptions: the choices depend on the object's data (an imported result's field names): any name is kept.
    return def.openOptions && typeof value === 'string' && value ? value : def.default;
  }
  if (k === 'string' || k === 'text' || k === 'file' || k === 'material') return value == null ? '' : String(value);
  if (k === 'color') return /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : def.default;
  if (k === 'vector') return Array.isArray(value) ? [0, 1, 2].map((i) => Number(value[i]) || 0) : cloneValue(def.default);
  if (k === 'link') return typeof value === 'string' && value ? value : null;
  if (k === 'linkList' || k === 'stringList') return Array.isArray(value) ? value.filter((v) => typeof v === 'string') : [];
  if (k === 'floatList') return Array.isArray(value) ? value.map(Number).filter(Number.isFinite) : [];
  if (k === 'vectorList') return Array.isArray(value) ? value.filter(Array.isArray).map((p) => [0, 1, 2].map((i) => Number(p[i]) || 0)) : [];
  if (k === 'linkSub') return value?.obj ? { obj: String(value.obj), subs: Array.isArray(value.subs) ? value.subs.map(String) : [] } : null;
  if (k === 'linkSubList') return Array.isArray(value) ? value.filter((v) => v?.obj).map((v) => ({ obj: String(v.obj), subs: Array.isArray(v.subs) ? v.subs.map(String) : [] })) : [];
  return cloneValue(value);
}

/** The name of a type in the language. */
export const typeLabel = (type, language = 'ko') => { const d = typeOf(type); return d ? (language === 'ko' ? d.ko : d.en) ?? d.en ?? type : type; };
export const propLabel = (def, language = 'ko') => (language === 'ko' ? def.ko : def.en) ?? def.en ?? def.key;
