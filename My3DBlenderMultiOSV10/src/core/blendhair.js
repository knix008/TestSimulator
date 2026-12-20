// Hair curves, point clouds and the named values of meshes out of a .blend file.
import { columnsOf, readCurvesGeometry, textOf } from './blendshapes.js';
import { record, follow } from './blendfile.js';
import { edgeMap } from './mesh.js';
import { setActiveColor } from './namedvalues.js';
import { fromByte } from './gn/types.js';

const clean = (x) => (typeof x === 'number' ? Number(x.toPrecision(7)) : x);
// Types as custom-data layers number them, and as the attributes of later files do ("s…").
const TYPES = { 10: 'FLOAT', 11: 'INT', 17: 'BYTE_COLOR', 21: 'INT16_2D', 45: 'INT8', 46: 'INT32_2D', 47: 'FLOAT_COLOR', 48: 'FLOAT_VECTOR', 49: 'FLOAT2', 50: 'BOOLEAN', 52: 'QUATERNION', s0: 'BOOLEAN', s1: 'INT8', s2: 'INT16_2D', s3: 'INT', s4: 'INT32_2D', s5: 'FLOAT', s6: 'FLOAT2', s7: 'FLOAT_VECTOR', s9: 'BYTE_COLOR', s10: 'FLOAT_COLOR', s11: 'QUATERNION' };
/** Columns of a file as attributes: { name: { domain, type, values } }. */
function attributesOf(columns, domain, skip = () => false) {
  const out = {};
  for (const [name, values] of columns) {
    const type = TYPES[columns.types?.[name]]; if (!type || skip(name, type)) continue;
    out[name] = { domain, type, values: values.map((v) => (type === 'BOOLEAN' ? Number(Boolean(v)) : type === 'BYTE_COLOR' ? [...v.slice(0, 3).map(fromByte), clean(v[3] / 255)] : Array.isArray(v) ? v.map(clean) : clean(v))) };
  }
  return out;
}

/** A hair curves object's data. `link`: the object a pointer leads to. */
export function readHair(file, data, { link }) {
  const g = readCurvesGeometry(file, data.sub('geometry')); const count = g.starts.length - 1; const out = { sizes: Array.from({ length: Math.max(0, count) }, (_, c) => g.starts[c + 1] - g.starts[c]), attributes: { ...attributesOf(g.points, 'POINT'), ...attributesOf(g.curves, 'CURVE') } };
  out.attributes.position ??= { domain: 'POINT', type: 'FLOAT_VECTOR', values: [] }; const surface = data.get('surface') ? link(data.get('surface')) : null; if (surface) out.surface = surface; const uv = textOf(file, data.get('surface_uv_map')); if (uv) out.surfaceUVMap = uv;
  if (data.get('selection_domain') === 4 || data.get('selection_domain') === 1) out.selectionDomain = 'CURVE'; const flag = data.get('flag') ?? 0; if (flag & 4) { out.surfaceCollision = true; out.surfaceCollisionDistance = clean(data.get('surface_collision_distance') ?? 0.005); }
  return out;
}
export function readCloud(file, data) {
  const attributes = attributesOf(columnsOf(file, data.sub('pdata'), data.sub('attribute_storage'), 0, data.get('totpoint') ?? 0), 'POINT'); attributes.position ??= { domain: 'POINT', type: 'FLOAT_VECTOR', values: [] }; return { attributes };
}

const KNOWN = new Set(['position', 'sharp_face', 'sharp_edge', 'material_index', 'uv_seam', 'custom_normal', 'crease_edge', 'crease_vert', 'bevel_weight_vert', 'bevel_weight_edge']);
const set = (me, ...names) => { for (const n of names) { const s = me.sub(n); if (s) return s; } return null; };
/** Puts the named values of a file's mesh on the mesh that was made of it, colours among them. Only when both count the same. */
export function addMeshValues(file, block, mesh) {
  const me = record(file, file.structs[block.index], block.data); const storage = me.sub('attribute_storage'); const corners = mesh.faces.reduce((n, f) => n + f.length, 0); const n = (...names) => names.map((k) => me.get(k)).find((x) => x !== undefined) ?? 0; const [nv, ne, nf, nc] = [n('totvert', 'verts_num'), n('totedge', 'edges_num'), n('totpoly', 'faces_num'), n('totloop', 'corners_num')];
  if (nv !== mesh.verts.length || nf !== mesh.faces.length || nc !== corners || !follow(file, me.get('face_offset_indices') ?? me.get('poly_offset_indices'))) return;
  const skip = (name) => name.startsWith('.') || KNOWN.has(name) || name in (mesh.attributes ?? {}); const found = {};
  for (const [domain, number, count, names] of [['POINT', 0, nv, ['vert_data', 'vdata']], ['EDGE', 1, ne, ['edge_data', 'edata']], ['FACE', 2, nf, ['face_data', 'pdata']], ['CORNER', 3, nc, ['corner_data', 'ldata']]]) {
    const columns = columnsOf(file, set(me, ...names), storage, number, count); const own = attributesOf(columns, domain, (name, type) => skip(name) || (domain === 'CORNER' && type === 'FLOAT2')); if (domain !== 'EDGE') { Object.assign(found, own); continue; }
    // Edges are counted as the document counts them: in the order the faces name them.
    const ends = columns.get('.edge_verts'); if (!ends || !Object.keys(own).length) continue; const at = new Map(ends.map(([a, b], e) => [a < b ? `${a}_${b}` : `${b}_${a}`, e])); const order = [...edgeMap(mesh).keys()].map((k) => at.get(k)); if (order.some((e) => e === undefined)) continue; for (const [name, a] of Object.entries(own)) found[name] = { ...a, values: order.map((e) => a.values[e]) };
  }
  if (!Object.keys(found).length) return; mesh.attributes = { ...mesh.attributes, ...found }; const colours = Object.keys(found).filter((k) => /COLOR$/.test(found[k].type) && ['POINT', 'CORNER'].includes(found[k].domain)); if (!colours.length) return;
  const [active, shown] = ['active_color_attribute', 'default_color_attribute'].map((k) => textOf(file, me.get(k))); setActiveColor({ type: 'MESH', data: mesh }, colours.includes(active) ? active : colours[0]); if (colours.includes(shown)) mesh.renderColor = shown;
}
