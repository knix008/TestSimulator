// What an object's geometry holds, as a table: a column for each named value, a row for each point, edge, face and so on; and the operators that choose,
// filter and arrange it. ctx.sheet is how the Spreadsheet in use is set; it is no part of the document.
import { Matrix4, Quaternion, Vector3, Euler } from 'three';
import { GEOMETRY_TYPES, activeObject, getObject } from './doc.js';
import { domainSize, emptySet, fromAppMesh, setOf } from './gn/geometry.js';
import { viewedSet } from './gn/nodes-scene.js';
import { lastRun, objectSet, partOfCurve, partOfDrawing } from './gn/scene.js';
import { WIDTH } from './gn/types.js';
import { given } from './opprops.js';

export const COMPONENTS = { mesh: ['POINT', 'EDGE', 'FACE', 'CORNER'], points: ['POINT'], instances: ['INSTANCE'], volume: [], curves: ['POINT', 'CURVE'], gp: ['LAYER'] };
// The numbers scripts name them with.
const COMPONENT_NUMBERS = ['mesh', 'points', 'instances', 'volume', 'curves', 'mesh', 'gp'];
const DOMAIN_NUMBERS = ['POINT', 'EDGE', 'FACE', 'CORNER', 'CURVE', 'INSTANCE', 'LAYER'];
export const defaultSheet = () => ({ source: 'E', component: 'mesh', domain: 'POINT', pin: null, filters: [], useFilter: true, onlySelected: false, widths: {}, order: [] });
export const sheetOf = (ctx) => (ctx.sheet ??= defaultSheet());
/** Whether an object has geometry a table can show. */
export const tabled = (obj) => Boolean(obj?.data) && (GEOMETRY_TYPES.has(obj.type) || obj.type === 'GPENCIL' || obj.type === 'VOLUME');
export const sheetObject = (doc, s) => (s.pin ? getObject(doc, s.pin) : null) ?? activeObject(doc);

/** The geometry the table reads: as it ends up, as the object's data has it, or as a viewer node saw it. */
export function sheetSet(doc, obj, source = 'E') {
  if (!tabled(obj)) return emptySet();
  if (source === 'V') for (const mod of [...(obj.modifiers ?? [])].reverse()) { const v = [...(lastRun(mod)?.viewers?.values() ?? [])].find((x) => x.shown); if (v) return viewedSet(v); }
  if (source !== 'O') return objectSet(doc, obj);
  if (obj.type === 'CURVE') return setOf(partOfCurve(obj.data, obj.materials));
  if (obj.type === 'GPENCIL') return setOf(partOfDrawing(obj.data, doc.frame, obj.materials));
  if (obj.data.verts) return setOf(fromAppMesh(obj.data, obj.materials));
  return objectSet(doc, { ...obj, modifiers: [] });
}
const FIRST = ['position', 'radius'];
const typeName = (a) => (a.as === 'FLOAT2' ? 'FLOAT2' : a.type);
const matrixParts = (data, i) => {
  const [p, q, s] = [new Vector3(), new Quaternion(), new Vector3()];
  new Matrix4().fromArray(data, i * 16).decompose(p, q, s);
  const e = new Euler().setFromQuaternion(q);
  return { position: p.toArray(), Rotation: [e.x + 0, e.y + 0, e.z + 0], Scale: s.toArray() };
};
const refName = (doc, ref) => (ref?.object ? getObject(doc, typeof ref.object === 'string' ? ref.object : ref.object.id)?.name : ref?.collection ? (doc.collections.find((c) => c.id === (ref.collection.id ?? ref.collection))?.name) : null) ?? 'Geometry';

/** { rows, columns: [{ name, type, width (numbers in one value), at(row) }] } of one domain of one part; null when the geometry has none. */
export function sheetTable(doc, set, component, domain) {
  const part = set?.[component];
  const rows = part ? domainSize(part, domain) : undefined;
  if (rows === undefined) return null;
  const columns = [];
  const add = (name, type, at, width = WIDTH[type] ?? 1) => columns.push({ name, type, width, at });
  if (component === 'mesh') {
    const { topo } = part;
    if (domain === 'EDGE') add('Vertices', 'INT2', (i) => [topo.edges[i * 2], topo.edges[i * 2 + 1]], 2);
    if (domain === 'FACE') { add('Corners', 'INT', (i) => topo.faceStart[i + 1] - topo.faceStart[i]); add('Vertices', 'STRING', (i) => Array.from(topo.cornerVert.slice(topo.faceStart[i], topo.faceStart[i + 1])).join(' ')); }
    if (domain === 'CORNER') add('Vertex', 'INT', (i) => topo.cornerVert[i]);
  }
  if (component === 'curves' && domain === 'CURVE') add('Points', 'INT', (i) => part.start[i + 1] - part.start[i]);
  if (component === 'gp') { add('Name', 'STRING', (i) => part.layers[i].name); add('Opacity', 'VALUE', (i) => part.layers[i].opacity ?? 1); }
  if (component === 'instances') {
    add('Name', 'STRING', (i) => refName(doc, part.refs[part.handles[i]]));
    const data = part.attrs.get('instance_transform')?.data;
    let last = [-1, null];
    const of = (i) => { if (last[0] !== i) last = [i, matrixParts(data, i)]; return last[1]; };
    if (data) for (const key of ['position', 'Rotation', 'Scale']) add(key, 'VECTOR', (i) => of(i)[key]);
  }
  const attrs = [...part.attrs].filter(([name, a]) => a.domain === domain && name[0] !== '.' && name !== 'instance_transform').sort(([a], [b]) => { const [p, q] = [FIRST.indexOf(a), FIRST.indexOf(b)]; return (p < 0 ? 9 : p) - (q < 0 ? 9 : q); });
  for (const [name, a] of attrs) {
    const w = WIDTH[a.type] ?? 1; const shown = a.as === 'FLOAT2' ? 2 : w;
    add(name, typeName(a), w === 1 ? (a.type === 'BOOLEAN' ? (i) => Boolean(a.data[i]) : (i) => a.data[i]) : (i) => Array.from({ length: shown }, (_, k) => a.data[i * w + k]), shown);
  }
  return { rows, columns };
}
/** The columns as the user put them; those never moved stay where they came. */
export function arranged(columns, order = []) {
  const at = new Map(order.map((name, i) => [name, i]));
  if (!at.size) return columns;
  return columns.map((c, i) => ({ c, i })).sort((a, b) => { const [p, q] = [at.get(a.c.name), at.get(b.c.name)]; return p !== undefined && q !== undefined ? p - q : p !== undefined ? p - b.i : q !== undefined ? a.i - q : a.i - b.i; }).map((x) => x.c);
}

// ─────────────── row filters: { enabled, column, operation ('EQUAL' | 'GREATER' | 'LESS'), value, threshold }
export const filterOperations = (type) => (['BOOLEAN', 'STRING'].includes(type) ? ['EQUAL'] : ['EQUAL', 'GREATER', 'LESS']);
export const newFilter = (column = '') => ({ enabled: true, column, operation: 'EQUAL', value: null, threshold: 0.01 });
export const filterStart = ({ type, width }) => (type === 'BOOLEAN' ? true : type === 'STRING' ? '' : width > 1 ? Array(width).fill(0) : 0);
export function passes(v, { operation, value, threshold }, type) {
  if (type === 'BOOLEAN') return Boolean(v) === Boolean(value);
  if (type === 'STRING') return String(v) === String(value);
  if (Array.isArray(v)) {
    const want = Array.isArray(value) ? value : v.map(() => Number(value) || 0);
    if (operation === 'GREATER') return v.every((x, i) => x > (want[i] ?? 0));
    if (operation === 'LESS') return v.every((x, i) => x < (want[i] ?? 0));
    return v.reduce((sum, x, i) => sum + (x - (want[i] ?? 0)) ** 2, 0) <= (type === 'INT2' ? 0 : threshold ** 2);
  }
  const want = Number(value) || 0;
  return operation === 'GREATER' ? v > want : operation === 'LESS' ? v < want : type === 'INT' ? v === Math.round(want) : Math.abs(v - want) <= threshold;
}
/** The rows that are left, as a list of their numbers; null for all of them. */
export function filteredRows(table, s, selected = null) {
  const rules = s.useFilter === false ? [] : (s.filters ?? []).flatMap((f) => { const c = table.columns.find((x) => x.name === f.column); return f.enabled && c ? [[f, c]] : []; });
  if (!rules.length && !selected) return null;
  const out = [];
  for (let i = 0; i < table.rows; i++) if ((!selected || selected(i)) && rules.every(([f, c]) => passes(c.at(i), { ...f, value: f.value ?? filterStart(c) }, c.type))) out.push(i);
  return out;
}
/** Which rows are selected in edit mode: a test of a row, or null where nothing is picked by hand. */
export function selectedTest(doc, obj, component, domain) {
  if (doc.mode !== 'EDIT' || doc.activeId !== obj?.id || component !== 'mesh' || !obj.data?.verts) return null;
  const { data } = obj;
  const verts = new Set(data.selV ?? []);
  const faces = new Set(data.selF ?? []);
  if (domain === 'POINT') return (i) => verts.has(i);
  if (domain === 'FACE') return (i) => faces.has(i) || (faces.size === 0 && data.faces[i]?.every((v) => verts.has(v)));
  return null;
}

export function registerSheetOps(register) {
  const op = (id, en, ko, icon, exec, props = [], more = {}) => register({ id: `spreadsheet.${id}`, en, ko, icon, undo: false, props, exec: (ctx, p) => exec(sheetOf(ctx), p, ctx), ...more });
  const tableNow = (ctx, s) => { const obj = sheetObject(ctx.doc, s); return obj && sheetTable(ctx.doc, sheetSet(ctx.doc, obj, s.source), s.component, s.domain); };
  op('add_row_filter_rule', 'Add Row Filter', '행 필터 추가', 'add', (s, p, ctx) => { s.filters.push(newFilter(tableNow(ctx, s)?.columns[0]?.name ?? 'position')); s.useFilter = true; });
  op('remove_row_filter_rule', 'Remove Row Filter', '행 필터 제거', 'remove', (s, p) => { if (!s.filters[p.index]) return 'CANCELLED'; s.filters.splice(p.index, 1); return undefined; }, [given('index', 0)], { poll: (ctx) => sheetOf(ctx).filters.length > 0 });
  op('change_spreadsheet_data_source', 'Change Visible Data Source', '보이는 데이터 바꾸기', 'data', (s, p) => {
    const component = COMPONENT_NUMBERS[p.component_type]; const domain = DOMAIN_NUMBERS[p.attribute_domain_type];
    if (!component) return 'CANCELLED';
    s.component = component;
    s.domain = COMPONENTS[component].includes(domain) ? domain : COMPONENTS[component][0] ?? 'POINT';
    return undefined;
  }, [given('component_type', 0), given('attribute_domain_type', 0)]);
  op('toggle_pin', 'Toggle Pin', '고정 전환', 'lock', (s, p, ctx) => { if (s.pin) { s.pin = null; return undefined; } const o = activeObject(ctx.doc); if (!o) return 'CANCELLED'; s.pin = o.id; return undefined; });
  op('fit_column', 'Fit Column', '열 너비 맞추기', 'tool-scale', (s, p, ctx) => {
    const t = tableNow(ctx, s); const c = t?.columns.find((x) => x.name === p.column);
    if (!c) return 'CANCELLED';
    let most = 0;
    for (let i = 0; i < Math.min(t.rows, 1000); i++) most = Math.max(most, cellText(c.at(i), c.type).length);
    s.widths[c.name] = Math.max(p.measure || 0, 40, Math.round(Math.max(most, c.name.length) * 7 + 16));
    return undefined;
  }, [given('column', ''), given('measure', 0)]);
  op('resize_column', 'Resize Column', '열 너비 조절', 'resize', (s, p) => { if (!p.column) return 'CANCELLED'; s.widths[p.column] = Math.max(30, Math.min(1000, Math.round(p.width))); return undefined; }, [given('column', ''), given('width', 80)]);
  op('reorder_columns', 'Reorder Columns', '열 순서 바꾸기', 'move4', (s, p, ctx) => {
    const t = tableNow(ctx, s);
    if (!t) return 'CANCELLED';
    const names = arranged(t.columns, s.order).map((c) => c.name);
    const from = names.indexOf(p.column);
    const to = Math.max(0, Math.min(names.length - 1, p.to));
    if (from < 0 || from === to) return 'CANCELLED';
    names.splice(to, 0, names.splice(from, 1)[0]);
    s.order = names;
    return undefined;
  }, [given('column', ''), given('to', 0)]);
}
const number = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(3).replace(/^-(0\.0+)$/, '$1'));
export const cellText = (v, type) => (typeof v === 'boolean' ? (v ? '✓' : '') : type === 'STRING' ? String(v) : Array.isArray(v) ? v.map((x) => (type === 'INT2' ? String(x) : x.toFixed(3))).join('  ') : type === 'INT' ? String(v) : number(v));
