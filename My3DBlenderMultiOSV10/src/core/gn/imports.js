// Files as geometry: OBJ, PLY, STL, CSV, text and volumes, read the way a tree takes them.
import { importSTL } from '../io.js';
import { readVDB } from '../vdb.js';
import { attrOf, faceNormals, instancesPart, meshFromLists, pointsPart, readEdges, setOf, volumePart, withAttr } from './geometry.js';
import { fromByte, IDENTITY, unit } from './types.js';
import { gridOfFile } from './volumes.js';

const textOf = (bytes) => new TextDecoder().decode(bytes);
const stem = (path) => path.split(/[\\/]/).pop().replace(/\.[^.]*$/, '');
const flags = (n, v) => new Uint8Array(n).fill(v);

/** A mesh whose corners were given normals of their own. */
const withNormals = (part, normals) => withAttr(withAttr(withAttr(part, 'sharp_face', attrOf('FACE', 'BOOLEAN', flags(part.topo.nf, 0))), 'sharp_edge', attrOf('EDGE', 'BOOLEAN', flags(part.topo.ne, 0))), 'custom_normal', attrOf('CORNER', 'VECTOR', normals));

export function objSet(bytes, path) {
  const [v, vt, vn] = [[], [], []]; const objects = []; let now = null; let smooth = false; let material = null;
  const begin = (name) => { now = { name, faces: [], loose: [], materials: [] }; objects.push(now); };
  const at = (list, raw) => { const n = Number(raw); return n < 0 ? list.length + n : n - 1; };
  for (const raw of textOf(bytes).replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const [kind, ...rest] = raw.trim().split(/\s+/);
    if (kind === 'v') v.push(rest.slice(0, 3).map(Number)); else if (kind === 'vt') vt.push(rest.slice(0, 2).map(Number)); else if (kind === 'vn') vn.push(unit(rest.slice(0, 3).map(Number)));
    else if (kind === 'o') begin(rest.join(' ')); else if (kind === 's') smooth = rest[0] !== 'off' && rest[0] !== '0'; else if (kind === 'usemtl') material = rest.join(' ');
    else if (kind === 'f' || kind === 'l') {
      if (!now) begin(stem(path));
      const parts = rest.map((p) => p.split('/'));
      if (kind === 'l') { for (let i = 0; i + 1 < parts.length; i++) now.loose.push([at(v, parts[i][0]), at(v, parts[i + 1][0])]); continue; }
      if (parts.length < 3) continue;
      let m = now.materials.indexOf(material); if (m < 0) { m = now.materials.length; now.materials.push(material); }
      now.faces.push({ v: parts.map((p) => at(v, p[0])), t: parts.every((p) => p[1]) ? parts.map((p) => at(vt, p[1])) : null, n: parts.every((p) => p[2]) ? parts.map((p) => at(vn, p[2])) : null, smooth, m });
    }
  }
  const made = objects.filter((o) => o.faces.length || o.loose.length).map((o) => {
    const used = [...new Set([...o.faces.flatMap((f) => f.v), ...o.loose.flat()])].filter((i) => v[i]).sort((a, b) => a - b); const place = new Map(used.map((i, k) => [i, k]));
    const faces = o.faces.filter((f) => f.v.every((i) => place.has(i)) && new Set(f.v).size === f.v.length);
    const own = faces.map((f) => f.v.map((i) => place.get(i)));
    let part = meshFromLists(used.flatMap((i) => v[i]), own, readEdges(own, o.loose.filter((e) => e.every((i) => place.has(i))).map((e) => e.map((i) => place.get(i)))));
    part = withAttr(part, 'material_index', attrOf('FACE', 'INT', Int32Array.from(faces, (f) => f.m)));
    part = withAttr(part, 'sharp_face', attrOf('FACE', 'BOOLEAN', Uint8Array.from(faces, (f) => (f.smooth ? 0 : 1))));
    if (faces.some((f) => f.t)) part = withAttr(part, 'UVMap', attrOf('CORNER', 'VECTOR', Float64Array.from(faces.flatMap((f) => f.v.flatMap((_, k) => [...(vt[f.t?.[k]] ?? [0, 0]), 0]))), 'FLOAT2'));
    if (faces.length && vn.length) { const flat = faceNormals(part); part = withNormals(part, Float64Array.from(faces.flatMap((f, k) => f.v.flatMap((_, c) => vn[f.n?.[c]] ?? Array.from(flat.subarray(k * 3, k * 3 + 3)))))); }
    return setOf(part, o.name);
  });
  return made.length ? setOf(instancesPart(made.map((set) => ({ set })), Int32Array.from(made, (_, i) => i), Float64Array.from(made.flatMap(() => IDENTITY)))) : { name: '' };
}

export function stlSet(bytes) {
  const { mesh } = [importSTL(bytes)].flat()[0] ?? {};
  if (!mesh) return { name: '' };
  const faces = mesh.faces.filter((f) => new Set(f).size === f.length);
  return setOf(withAttr(meshFromLists(mesh.verts.flat(), faces, readEdges(faces)), 'sharp_face', attrOf('FACE', 'BOOLEAN', flags(faces.length, 1))));
}

const SIZES = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
const READ = { char: 'getInt8', int8: 'getInt8', uchar: 'getUint8', uint8: 'getUint8', short: 'getInt16', int16: 'getInt16', ushort: 'getUint16', uint16: 'getUint16', int: 'getInt32', int32: 'getInt32', uint: 'getUint32', uint32: 'getUint32', float: 'getFloat32', float32: 'getFloat32', double: 'getFloat64', float64: 'getFloat64' };
export function plySet(bytes) {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 65536)));
  const cut = start.indexOf('end_header'); if (!start.startsWith('ply') || cut < 0) throw new Error('This is not a PLY file');
  const elements = []; let format = 'ascii';
  for (const line of start.slice(0, cut).split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'format') [, format] = p; else if (p[0] === 'element') elements.push({ name: p[1], count: Number(p[2]), props: [] });
    else if (p[0] === 'property') elements.at(-1)?.props.push(p[1] === 'list' ? { name: p[4], list: p[2], type: p[3] } : { name: p[2], type: p[1] });
  }
  let at = start.indexOf('\n', cut) + 1; let next;
  if (format === 'ascii') { const words = textOf(bytes.subarray(at)).split(/\s+/).filter(Boolean); let i = 0; next = () => Number(words[i++]); }
  else { const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const little = format === 'binary_little_endian'; next = (type) => { const x = view[READ[type]](at, little); at += SIZES[type]; return x; }; }
  const rows = {};
  for (const e of elements) rows[e.name] = Array.from({ length: e.count }, () => { const row = {}; for (const p of e.props) row[p.name] = p.list ? Array.from({ length: next(p.list) }, () => next(p.type)) : next(p.type); return row; });
  const points = rows.vertex ?? []; const props = elements.find((e) => e.name === 'vertex')?.props ?? []; const has = (...names) => names.every((n) => props.some((p) => p.name === n));
  const faces = (rows.face ?? []).map((f) => f.vertex_indices ?? f.vertex_index ?? []).filter((f) => f.length > 2);
  let part = meshFromLists(points.flatMap((p) => [p.x, p.y, p.z]), faces, readEdges(faces, (rows.edge ?? []).map((e) => [e.vertex1, e.vertex2])));
  part = withAttr(part, 'sharp_face', attrOf('FACE', 'BOOLEAN', flags(faces.length, 1)));
  const taken = new Set(['x', 'y', 'z', 'nx', 'ny', 'nz', 'red', 'green', 'blue', 'alpha', 's', 't', 'u', 'v']);
  if (has('red', 'green', 'blue')) {
    const whole = SIZES[props.find((p) => p.name === 'red').type] === 1;
    part = withAttr(part, 'Col', attrOf('POINT', 'COLOR', Float64Array.from(points.flatMap((p) => [p.red, p.green, p.blue, p.alpha ?? (whole ? 255 : 1)].map((x, k) => (whole ? (k === 3 ? x / 255 : fromByte(x)) : x))))));
  }
  const uv = has('s', 't') ? ['s', 't'] : has('u', 'v') ? ['u', 'v'] : null;
  if (uv) part = withAttr(part, 'UVMap', attrOf('CORNER', 'VECTOR', Float64Array.from(faces.flat().flatMap((i) => [points[i][uv[0]], points[i][uv[1]], 0])), 'FLOAT2'));
  for (const p of props) if (!p.list && !taken.has(p.name)) part = withAttr(part, p.name, attrOf('POINT', 'VALUE', Float64Array.from(points, (q) => q[p.name])));
  if (has('nx', 'ny', 'nz')) part = withNormals(part, Float64Array.from(faces.flat().flatMap((i) => unit([points[i].nx, points[i].ny, points[i].nz]))));
  return setOf(part);
}

/** A row of a table, with its quotes undone. */
function cells(line, delimiter) {
  const out = []; let text = ''; let quoted = false; let wasQuoted = false;
  const put = () => { out.push(wasQuoted ? { text } : text); text = ''; wasQuoted = false; };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c === '"') { if (line[i + 1] === '"') { text += '"'; i++; } else quoted = false; } else text += c; } else if (c === '"' && !text) { quoted = true; wasQuoted = true; } else if (c === delimiter) put(); else text += c;
  }
  put();
  return out;
}
export function csvSet(bytes, delimiter) {
  if (delimiter.length !== 1) throw new Error('Delimiter must be a single character');
  const lines = textOf(bytes).split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error('The file is empty');
  const names = cells(lines[0], delimiter).map((c) => c.text ?? c);
  const rows = lines.slice(1).map((l) => cells(l, delimiter));
  const attrs = new Map([['position', attrOf('POINT', 'VECTOR', new Float64Array(rows.length * 3))]]);
  names.forEach((name, k) => {
    const list = rows.map((r) => (typeof r[k] === 'string' ? r[k].trim() : null));
    if (!name || list.some((x) => !x || !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(x))) return;
    const whole = list.every((x) => /^[-+]?\d+$/.test(x));
    attrs.set(name, whole ? attrOf('POINT', 'INT', Int32Array.from(list, Number)) : attrOf('POINT', 'VALUE', Float64Array.from(list, Number)));
  });
  return rows.length ? setOf(pointsPart(rows.length, attrs)) : { name: '' };
}

export const vdbSet = (bytes) => { const grids = readVDB(bytes).grids.filter((g) => !g.error && g.transform && !g.transform.frustum && g.kind).map((g) => ({ name: g.name, grid: gridOfFile(g) })); return grids.length ? setOf(volumePart(grids)) : { name: '' }; };
export { textOf };
