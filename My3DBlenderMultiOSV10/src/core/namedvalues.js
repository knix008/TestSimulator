// The named values ("attributes") of meshes, hair curves and point clouds, and which of them is the active one, the colour painted on and the colour rendered.
//   mesh.attributes[name] = { domain, type, values }; hair and points keep all of theirs in data.attributes, position and radius included.
//   data.activeAttribute, data.activeColor, data.renderColor: names. A mesh's `colors` (one per vertex) is a colour attribute like the others, called
//   mesh.colorName ('Color' when absent); it is the active one whenever that one lives on vertices.
import './nodes.js';
import { edgeMap } from './mesh.js';
import { adapt, attrOf, fromAppMesh, withAttr } from './gn/geometry.js';
import { coerce, column, converter, fromByte, readAt, toByte, DATA_TYPES, WIDTH, zeroOf } from './gn/types.js';
import { dataOfPart, isHairLike, partOf, storePart, weightsOf } from './haircurves.js';

export const DOMAINS_OF = { MESH: ['POINT', 'EDGE', 'FACE', 'CORNER'], CURVES: ['POINT', 'CURVE'], POINTCLOUD: ['POINT'] };
export const VALUE_TYPES = ['FLOAT', 'INT', 'FLOAT_VECTOR', 'FLOAT_COLOR', 'BYTE_COLOR', 'STRING', 'BOOLEAN', 'FLOAT2', 'INT8', 'INT16_2D', 'INT32_2D', 'QUATERNION', 'FLOAT4X4'];
const NEEDED = new Set(['position', 'radius', 'curve_type', 'material_index']);
export const hasValues = (o) => o?.type in DOMAINS_OF;
export const COLOR_OPTIONS = { domains: ['POINT', 'CORNER'], types: ['FLOAT_COLOR', 'BYTE_COLOR'] };
export const isColorType = (type) => type === 'FLOAT_COLOR' || type === 'BYTE_COLOR';
export const colorNameOf = (mesh) => mesh.colorName ?? 'Color';
const typeOf = (a) => a.type ?? (Array.isArray(a) || ArrayBuffer.isView(a) ? (Array.isArray(a[0]) ? (a[0].length === 4 ? 'FLOAT_COLOR' : 'FLOAT_VECTOR') : 'FLOAT') : 'FLOAT');
const valuesOf = (a) => a.values ?? a;

export function countOn(obj, domain) {
  const d = obj.data; if (obj.type === 'MESH') return domain === 'POINT' ? d.verts.length : domain === 'FACE' ? d.faces.length : domain === 'CORNER' ? d.faces.reduce((n, f) => n + f.length, 0) : edgeMap(d).size;
  return domain === 'CURVE' ? d.sizes.length : d.attributes.position?.values.length ?? 0;
}
/** What there is: [{ name, domain, type, color, fixed }]; `fixed` ones cannot be taken away. */
export function listValues(obj) {
  const d = obj.data; const out = [];
  if (obj.type === 'MESH' && d.colors) out.push({ name: colorNameOf(d), domain: 'POINT', type: d.colorType ?? 'FLOAT_COLOR', color: true });
  for (const [name, a] of Object.entries(d.attributes ?? {})) { if (name.startsWith('.')) continue; const type = typeOf(a); const domain = a.domain ?? 'POINT'; out.push({ name, domain, type, color: isColorType(type) && (domain === 'POINT' || domain === 'CORNER'), ...(isHairLike(obj) && NEEDED.has(name) && name !== 'radius' ? { fixed: true } : {}) }); }
  return obj.type === 'MESH' ? out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) : out;
}
export const colorsOf = (obj) => (obj.type === 'MESH' ? listValues(obj).filter((a) => a.color) : []);
export const activeValue = (obj) => { const list = listValues(obj); return list.find((a) => a.name === obj.data.activeAttribute) ?? list[0] ?? null; };
export const activeColor = (obj) => { const list = colorsOf(obj); return list.find((a) => a.name === obj.data.activeColor) ?? list[0] ?? null; };
/** The colour a material reads when it asks for none by name. */
export const renderedColor = (obj) => { const list = colorsOf(obj); return list.find((a) => a.name === obj.data.renderColor) ?? activeColor(obj); };
const taken = (obj) => new Set([...listValues(obj).map((a) => a.name), ...(obj.data.vgroups ?? []).map((g) => g.name), ...(obj.type === 'MESH' ? ['position', ...(obj.data.uvs ? ['UVMap'] : []), ...(obj.data.uvLayers ?? []).map((l) => l.name)] : [])]);
export function freeName(obj, want, fallback = 'Attribute') { const used = taken(obj); const name = want?.trim() || fallback; if (!used.has(name)) return name; const base = name.replace(/\.\d{3,}$/, ''); for (let i = 1; ; i++) { const next = `${base}.${String(i).padStart(3, '0')}`; if (!used.has(next)) return next; } }

/** An attribute's record by name, colours of vertices too: { domain, type, values }, or null. */
export function getValue(obj, name) {
  const d = obj.data; if (obj.type === 'MESH' && d.colors && name === colorNameOf(d) && !d.attributes?.[name]) return { domain: 'POINT', type: d.colorType ?? 'FLOAT_COLOR', values: d.verts.map((_, i) => { const c = d.colors[i] ?? [1, 1, 1]; return [c[0], c[1], c[2], c[3] ?? 1]; }) };
  const a = d.attributes?.[name]; return a ? { domain: a.domain ?? 'POINT', type: typeOf(a), values: valuesOf(a) } : null;
}
const lone = (list) => list.map((c) => (c[3] === undefined || c[3] === 1 ? c.slice(0, 3) : [...c]));
/** Writes a record under a name, in its place among the others. The active colour lives in mesh.colors while it is one per vertex. */
function putValue(obj, name, rec) {
  const d = obj.data; if (d.colors && name === colorNameOf(d)) { if (isColorType(rec.type) && rec.domain === 'POINT') { d.colors = lone(rec.values); if (rec.type === 'BYTE_COLOR') d.colorType = rec.type; else delete d.colorType; return; } stowColors(d, false); }
  (d.attributes ??= {})[name] = rec;
}
/** Puts mesh.colors among the named ones (or drops them), so that another can be the active colour. */
function stowColors(d, keep = true) {
  if (!d.colors) return; if (keep) (d.attributes ??= {})[colorNameOf(d)] = { domain: 'POINT', type: d.colorType ?? 'FLOAT_COLOR', values: d.verts.map((_, i) => { const c = d.colors[i] ?? [1, 1, 1]; return [c[0], c[1], c[2], c[3] ?? 1]; }) };
  d.colors = null; delete d.colorName; delete d.colorType;
}
const tidyStore = (obj) => { if (obj.type === 'MESH' && obj.data.attributes && !Object.keys(obj.data.attributes).length) delete obj.data.attributes; };
export function setActiveColor(obj, name) {
  const d = obj.data; const a = colorsOf(obj).find((x) => x.name === name); if (!a) return false; d.activeColor = name;
  if (!(d.colors && colorNameOf(d) === name)) { stowColors(d); const rec = d.attributes[name]; if (a.domain === 'POINT') { delete d.attributes[name]; d.colors = lone(valuesOf(rec)); if (name !== 'Color') d.colorName = name; if (rec.type === 'BYTE_COLOR') d.colorType = rec.type; } }
  tidyStore(obj); return true;
}
export function setActiveValue(obj, name) { const a = listValues(obj).find((x) => x.name === name); if (!a) return false; obj.data.activeAttribute = name; if (a.color) setActiveColor(obj, name); return true; }

const blank = (type) => { const t = DATA_TYPES[type]; const z = t === 'STRING' ? '' : zeroOf(t); return type === 'BOOLEAN' ? false : ['FLOAT2', 'INT16_2D', 'INT32_2D'].includes(type) ? [0, 0] : z; };
/** A new attribute, all zero or all `value`, and the active one from then on. Returns its name. */
export function addValue(obj, { name = '', domain = 'POINT', type = 'FLOAT', value = null } = {}) {
  if (!DOMAINS_OF[obj.type].includes(domain) || !(type in DATA_TYPES)) return null; const own = freeName(obj, name, isColorType(type) && value ? 'Color' : 'Attribute'); const n = countOn(obj, domain); const v = value ?? blank(type);
  (obj.data.attributes ??= {})[own] = { domain, type, values: Array.from({ length: n }, () => (Array.isArray(v) ? [...v] : v)) }; setActiveValue(obj, own); return own;
}
export function removeValue(obj, name) {
  const d = obj.data; const list = listValues(obj); const at = list.findIndex((a) => a.name === name); if (at < 0 || list[at].fixed) return false; const gone = list[at];
  if (d.colors && name === colorNameOf(d) && !d.attributes?.[name]) stowColors(d, false); else delete d.attributes[name]; tidyStore(obj);
  const rest = list.filter((a) => a.name !== name); const beside = rest[Math.min(at, rest.length - 1)]; if (d.activeAttribute === name) { if (beside) d.activeAttribute = beside.name; else delete d.activeAttribute; }
  if (!gone.color) return true; const tints = rest.filter((a) => a.color);
  if (d.renderColor === name) delete d.renderColor; if (d.activeColor === name || !d.colors) { delete d.activeColor; if (tints.length) setActiveColor(obj, (beside?.color ? beside : tints[0]).name); } return true;
}
export function renameValue(obj, name, to) {
  const d = obj.data; const a = listValues(obj).find((x) => x.name === name); if (!a || a.fixed || !to.trim() || to === name) return false; const next = freeName(obj, to);
  if (d.colors && name === colorNameOf(d) && !d.attributes?.[name]) { if (next === 'Color') delete d.colorName; else d.colorName = next; } else d.attributes = Object.fromEntries(Object.entries(d.attributes).map(([k, x]) => [k === name ? next : k, x]));
  for (const k of ['activeAttribute', 'activeColor', 'renderColor']) if (d[k] === name) d[k] = next; return next;
}
export function duplicateColor(obj) { const a = activeColor(obj); if (!a) return null; const rec = structuredClone(getValue(obj, a.name)); const name = freeName(obj, a.name); (obj.data.attributes ??= {})[name] = rec; setActiveValue(obj, name); return name; }

/** The object as a part with columns (gn/geometry.js), the attribute asked for among them. */
function partWith(obj, name) {
  if (isHairLike(obj)) return partOf(obj); const { colors, colorName, colorType, attributes, vgroups, ...mesh } = obj.data; const rec = getValue(obj, name); return fromAppMesh({ ...mesh, vgroups: [], attributes: rec ? { [name]: rec } : {} });
}
const narrow = { FLOAT2: 2, INT16_2D: 2, INT32_2D: 2 }; const clampInt = { INT8: [-128, 127], INT16_2D: [-32768, 32767] };
/** Columns as the list a document keeps, rounded to what the type can hold. */
export function listAs(type, data) {
  const t = DATA_TYPES[type]; const w = WIDTH[t]; const n = data.length / w; const [lo, hi] = clampInt[type] ?? [-2147483648, 2147483647]; const whole = /^INT/.test(type);
  const fit = (x) => (whole ? Math.max(lo, Math.min(hi, Math.trunc(x))) : type === 'FLOAT4X4' || type === 'FLOAT_COLOR' ? x : x);
  if (w === 1) return Array.from(data, (x) => (type === 'BOOLEAN' ? Boolean(x) : fit(x)));
  return Array.from({ length: n }, (_, i) => { const v = readAt(data, w, i); return type === 'BYTE_COLOR' ? [...v.slice(0, 3).map((x) => fromByte(toByte(x))), Math.round(Math.max(0, Math.min(1, v[3])) * 255) / 255] : v.slice(0, narrow[type] ?? w).map(fit); });
}
/** Moves an attribute to another domain and type; its values go along as far as they can. */
export function convertValue(obj, name, domain, type) {
  const rec = getValue(obj, name); if (!rec || !DOMAINS_OF[obj.type].includes(domain)) return false; if (rec.domain === domain && rec.type === type) return true;
  if (rec.type === 'STRING' || type === 'STRING') return false; const part = partWith(obj, name); const a = part.attrs.get(name); if (!a) return false; let data = a.domain === domain ? a.data : adapt(part, a.data, a.type, a.domain, domain, a.as);
  const to = DATA_TYPES[type]; const turn = converter(a.type, to); if (!turn) return false;
  if (a.type !== to) { const n = data.length / WIDTH[a.type]; const out = column(to, n); const w = WIDTH[to]; for (let i = 0; i < n; i++) { const v = turn(readAt(data, WIDTH[a.type], i)); if (w === 1) out[i] = v; else for (let k = 0; k < w; k++) out[i * w + k] = v[k]; } data = out; }
  const active = obj.data.activeColor === name || (obj.data.colors && colorNameOf(obj.data) === name); putValue(obj, name, { domain, type, values: listAs(type, data) }); if (active) { if (isColorType(type)) setActiveColor(obj, name); else { delete obj.data.activeColor; const next = colorsOf(obj)[0]; if (next) setActiveColor(obj, next.name); } } return true;
}
/** An attribute as a vertex group of the same name. */
export function toVertexGroup(obj, name) {
  const part = partWith(obj, name); const a = part.attrs.get(name); if (!a || obj.type !== 'MESH') return false; const turn = converter(a.type, 'VALUE'); if (!turn) return false; const data = adapt(part, a.data, a.type, a.domain, 'POINT', a.as); const w = {};
  for (let i = 0; i < obj.data.verts.length; i++) { const x = turn(readAt(data, WIDTH[a.type], i)); if (x > 0) w[i] = Math.min(1, x); }
  removeValue(obj, name); (obj.data.vgroups ??= []).push({ name, w }); return true;
}

// ─────────────── one value for what is selected
export const VALUE_PROPS = { FLOAT: 'value_float', FLOAT2: 'value_float_vector_2d', FLOAT_VECTOR: 'value_float_vector_3d', INT: 'value_int', INT8: 'value_int', INT16_2D: 'value_int_vector_2d', INT32_2D: 'value_int_vector_2d', FLOAT_COLOR: 'value_color', BYTE_COLOR: 'value_color', BOOLEAN: 'value_bool' };
/** Gives the active attribute of hair or points the value of its type in `p` wherever something is selected. */
export function setSelected(obj, p) {
  const a = activeValue(obj); const key = a && VALUE_PROPS[a.type]; if (!key) return false; const part = partOf(obj); const c = part.attrs.get(a.name); if (!c) return false; const sel = weightsOf(part, a.domain); const v = coerce(c.type, p[key]); const w = WIDTH[c.type]; const data = c.data.slice(); let hit = 0;
  for (let i = 0; i < sel.length; i++) if (sel[i] > 0) { hit++; if (w === 1) data[i] = v; else for (let k = 0; k < w; k++) data[i * w + k] = v[k]; } if (!hit) return false;
  storePart(obj, withAttr(part, a.name, attrOf(c.domain, c.type, data, c.as))); return true;
}

export { cornerColors } from './mesh.js';
export { paintCorners } from './attributes.js';
