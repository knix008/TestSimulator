// Points workbench: point clouds kept in the document (imported scans, points sampled from shapes and meshes),
// merged, exported. Also the point-cloud codecs (ASC / XYZ / CSV text, PCD ascii and binary, PLY) that the file
// formats in io/mesh-formats.js use.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { placementMatrix, isIdentity, normalizePlacement } from '../core/placement.js';
import { defineCommand, defineWorkbench, createCommand } from './registry.js';
import { bytesToB64, b64ToBytes, f32ToB64, b64ToF32, resultMesh, meshBounds } from './mesh-kit.js';
import { importFiles, exportSelection } from './mesh.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const num = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6));

// ───────────────────────── stored clouds

/** A cloud as the data a points.feature keeps: Points (base64 Float32 xyz) and Colors (base64 Uint8 rgb, or ''). */
export function packPoints(points, colors = null) {
  const out = { Points: f32ToB64(points) };
  out.Colors = colors && colors.length === points.length ? bytesToB64(colors instanceof Uint8Array ? colors : Uint8Array.from(colors, (v) => Math.round(Math.max(0, Math.min(1, v)) * 255))) : '';
  return out;
}
export const unpackPoints = (text) => b64ToF32(text ?? '');
export const unpackColors = (text) => (text ? b64ToBytes(text) : null);

/** [[x, y, z]] of a flat list. */
export function nestedPoints(P3) {
  const out = new Array(P3.length / 3);
  for (let i = 0; i < out.length; i++) out[i] = [P3[3 * i], P3[3 * i + 1], P3[3 * i + 2]];
  return out;
}

function placePoints(P3, placement) {
  if (isIdentity(placement)) return P3;
  const m = placementMatrix(normalizePlacement(placement)); const out = new Float32Array(P3.length);
  for (let i = 0; i < P3.length; i += 3) {
    const x = P3[i], y = P3[i + 1], z = P3[i + 2];
    out[i] = m[0] * x + m[1] * y + m[2] * z + m[3]; out[i + 1] = m[4] * x + m[5] * y + m[6] * z + m[7]; out[i + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
  }
  return out;
}

/** A points result: nested points (as the viewer draws them), the flat list, colours (0…1 floats) and facts. */
export function pointsResult(P3, colors = null, extra = {}) {
  const b = meshBounds({ vertices: P3 });
  const pointColors = colors ? Float32Array.from(colors, (v) => v / 255) : null;
  return { points: nestedPoints(P3), pointsFlat: P3, pointColors, info: { count: P3.length / 3, bounds: { min: b.min, max: b.max, size: b.size }, colored: Boolean(colors) }, ...extra };
}

defineType('points.feature', {
  wb: 'points', icon: 'ptsFeature', ko: '점 구름', en: 'Points', base: 'Points', kind: 'points',
  props: [
    P('Points', 'data', '', L('점 데이터', 'Point data', 'Points', { hidden: true })),
    P('Colors', 'data', '', L('색 데이터', 'Color data', 'Points', { hidden: true })),
    P('Structured', 'bool', false, L('격자 구조', 'Structured', 'Points')),
    P('Width', 'int', 0, L('격자 너비', 'Grid width', 'Points', { min: 0 })),
    P('Height', 'int', 0, L('격자 높이', 'Grid height', 'Points', { min: 0 })),
    P('Source', 'string', '', L('출처', 'Source', 'Points', { readOnly: true })),
  ],
  build: (o) => {
    const P3 = unpackPoints(o.props.Points);
    if (!P3.length) throw codeError('points.empty');
    const n = P3.length / 3;
    if (o.props.Structured && o.props.Width * o.props.Height !== n) throw codeError('points.badGrid', `${o.props.Width} × ${o.props.Height} ≠ ${n}`);
    const colors = unpackColors(o.props.Colors);
    return pointsResult(placePoints(P3, o.props.Placement), colors?.length === P3.length ? colors : null, { structured: o.props.Structured ? { width: o.props.Width, height: o.props.Height } : null });
  },
});

/** Points on the surface of a mesh, about `d` apart (each facet sampled on a barycentric grid, then thinned). */
export function samplePoints(mesh, d, limit = 4e6) {
  const V = mesh.vertices; const T = mesh.triangles;
  const out = []; const seen = new Set(); const cell = d * 0.5;
  const add = (x, y, z) => {
    const k = `${Math.round(x / cell)},${Math.round(y / cell)},${Math.round(z / cell)}`;
    if (seen.has(k)) return; seen.add(k); out.push(x, y, z);
    if (out.length > limit * 3) throw codeError('points.tooMany', String(limit));
  };
  const dist = (p, q) => Math.hypot(V[q] - V[p], V[q + 1] - V[p + 1], V[q + 2] - V[p + 2]);
  for (let t = 0; t < T.length; t += 3) {
    // From the corner opposite the longest edge, stepping about d along the two legs.
    let a = 3 * T[t], b = 3 * T[t + 1], c = 3 * T[t + 2];
    const ab = dist(a, b), bc = dist(b, c), ca = dist(c, a);
    if (ab >= bc && ab >= ca) [a, b, c] = [c, a, b];
    else if (ca >= ab && ca >= bc) [a, b, c] = [b, c, a];
    const ku = Math.max(1, Math.ceil(dist(a, b) / d)); const kv = Math.max(1, Math.ceil(dist(a, c) / d));
    for (let i = 0; i <= ku; i++) for (let j = 0; j <= kv; j++) {
      const u = i / ku, v = j / kv;
      if (u + v > 1 + 1e-9) break;
      const w = 1 - u - v;
      add(w * V[a] + u * V[b] + v * V[c], w * V[a + 1] + u * V[b + 1] + v * V[c + 1], w * V[a + 2] + u * V[b + 2] + v * V[c + 2]);
    }
  }
  return Float32Array.from(out);
}

defineType('points.fromShape', {
  wb: 'points', icon: 'ptsFromShape', ko: '모양에서 점', en: 'Points from shape', base: 'PointsFromShape', kind: 'points', placement: false,
  props: [
    P('Source', 'link', null, L('원본', 'Source', 'Points')),
    P('Mode', 'enum', 'Sampled', L('방식', 'Mode', 'Points', { options: ['Sampled', 'Vertices'] })),
    P('Distance', 'length', 1, L('점 간격', 'Distance', 'Points', { min: 1e-4 })),
  ],
  children: (o) => [o.props.Source].filter(Boolean),
  build: (o, ctx) => {
    const r = ctx.result(o.props.Source);
    if (r.pointsFlat) return pointsResult(Float32Array.from(r.pointsFlat));
    const mesh = resultMesh(r);
    if (!mesh) throw codeError('noShape', o.props.Source);
    return pointsResult(o.props.Mode === 'Vertices' ? Float32Array.from(mesh.vertices) : samplePoints(mesh, o.props.Distance));
  },
});

defineType('points.merge', {
  wb: 'points', icon: 'ptsMerge', ko: '점 구름 합치기', en: 'Merge points', base: 'MergedPoints', kind: 'points', placement: false,
  props: [P('Sources', 'linkList', [], L('점 구름', 'Sources', 'Points'))],
  children: (o) => o.props.Sources,
  hides: (o) => o.props.Sources,
  build: (o, ctx) => {
    const parts = o.props.Sources.map((n) => ctx.result(n));
    if (parts.some((r) => !r.pointsFlat)) throw codeError('points.notPoints');
    const total = parts.reduce((s, r) => s + r.pointsFlat.length, 0);
    const P3 = new Float32Array(total); let at = 0;
    const colored = parts.every((r) => r.pointColors);
    const C = colored ? new Uint8Array(total) : null;
    for (const r of parts) { P3.set(r.pointsFlat, at); if (C) for (let i = 0; i < r.pointColors.length; i++) C[at + i] = Math.round(r.pointColors[i] * 255); at += r.pointsFlat.length; }
    return pointsResult(P3, C);
  },
});

// ───────────────────────── codecs

/**
 * ASC / XYZ / CSV / TXT: a point per line, numbers split by spaces, commas, semicolons or tabs; a header line of
 * names (x, y, z, r/red, g/green, b/blue, …) picks the columns, otherwise the first three are x, y, z and the next
 * three (when present) the colour (0…255, or 0…1). Lines that are not numbers are skipped.
 */
export function readXyz(text) {
  const lines = String(text).split(/\r?\n/);
  let cols = { x: 0, y: 1, z: 2, r: 3, g: 4, b: 5 }; let header = false;
  const pts = []; const cols3 = []; let withColor = null; let maxColor = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line[0] === '#' || line.startsWith('//')) continue;
    const w = line.split(/[\s,;]+/);
    if (!header && w.some((x) => /^[A-Za-z_"']/.test(x))) {
      const names = w.map((x) => x.replace(/["']/g, '').toLowerCase());
      const find = (...k) => names.findIndex((n) => k.includes(n));
      if (find('x') >= 0) { cols = { x: find('x', '//x'), y: find('y'), z: find('z'), r: find('r', 'red', 'diffuse_red'), g: find('g', 'green', 'diffuse_green'), b: find('b', 'blue', 'diffuse_blue') }; header = true; }
      continue;
    }
    const v = w.map(Number);
    const x = v[cols.x], y = v[cols.y], z = v[cols.z];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    pts.push(x, y, Number.isFinite(z) ? z : 0);
    const has = cols.r >= 0 && cols.b >= 0 && cols.b < v.length && [v[cols.r], v[cols.g], v[cols.b]].every(Number.isFinite);
    if (withColor === null) withColor = has;
    if (withColor) { const c = has ? [v[cols.r], v[cols.g], v[cols.b]] : [0, 0, 0]; cols3.push(...c); maxColor = Math.max(maxColor, ...c); }
  }
  const points = Float32Array.from(pts);
  let colors = null;
  if (withColor && cols3.length === pts.length) { const k = maxColor <= 1 ? 255 : 1; colors = Uint8Array.from(cols3, (c) => Math.max(0, Math.min(255, Math.round(c * k)))); }
  return { points, colors };
}

/** ASC / XYZ text: "x y z" or "x y z r g b" (0…255) per line. */
export function writeXyz(points, colors = null, { separator = ' ', header = false } = {}) {
  const out = [];
  if (header) out.push(colors ? ['x', 'y', 'z', 'r', 'g', 'b'].join(separator) : ['x', 'y', 'z'].join(separator));
  for (let i = 0; i < points.length; i += 3) {
    const row = [num(points[i]), num(points[i + 1]), num(points[i + 2])];
    if (colors) row.push(colors[i], colors[i + 1], colors[i + 2]);
    out.push(row.join(separator));
  }
  return `${out.join('\n')}\n`;
}

/** PCD (point cloud data) ascii or binary (uncompressed): x y z and an rgb / rgba field when present. */
export function readPcd(data) {
  const bytes = typeof data === 'string' ? enc(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  const head = dec(bytes.subarray(0, Math.min(bytes.length, 8192)));
  const m = /^DATA\s+(\S+)[^\n]*\n/m.exec(head);
  if (!m) throw codeError('format.badPcd', 'no DATA line');
  const headerText = head.slice(0, m.index + m[0].length);
  const field = (k) => (new RegExp(`^${k}\\s+(.*)$`, 'm').exec(headerText)?.[1] ?? '').trim().split(/\s+/).filter(Boolean);
  const fields = field('FIELDS').map((f) => f.toLowerCase());
  const sizes = field('SIZE').map(Number); const types = field('TYPE'); const counts = field('COUNT').map(Number);
  const n = Number(field('POINTS')[0] ?? (Number(field('WIDTH')[0]) * Number(field('HEIGHT')[0] || 1)));
  const ix = fields.indexOf('x'), iy = fields.indexOf('y'), iz = fields.indexOf('z');
  const ic = fields.findIndex((f) => f === 'rgb' || f === 'rgba');
  if (ix < 0 || iy < 0) throw codeError('format.badPcd', 'no x y fields');
  const pts = new Float32Array(n * 3); const colors = ic >= 0 ? new Uint8Array(n * 3) : null;
  const packed = (v, type) => {
    let u = v;
    if (type === 'F') { const dv = new DataView(new ArrayBuffer(4)); dv.setFloat32(0, v, true); u = dv.getUint32(0, true); }
    return [(u >>> 16) & 255, (u >>> 8) & 255, u & 255];
  };
  const kind = m[1].toLowerCase();
  if (kind === 'ascii') {
    const rows = dec(bytes.subarray(enc(headerText).length)).split(/\r?\n/);
    let k = 0;
    for (const row of rows) {
      if (k >= n) break;
      const w = row.trim().split(/\s+/); if (w.length < fields.length || !w[0]) continue;
      pts[3 * k] = Number(w[ix]); pts[3 * k + 1] = Number(w[iy]); pts[3 * k + 2] = iz >= 0 ? Number(w[iz]) : 0;
      if (colors) { const c = packed(Number(w[ic]), types[ic]); colors.set(c, 3 * k); }
      k++;
    }
    return { points: pts.subarray(0, 3 * k), colors: colors?.subarray(0, 3 * k) ?? null };
  }
  if (kind !== 'binary') throw codeError('format.badPcd', `DATA ${kind} is not supported`);
  const offsets = []; let stride = 0;
  for (let i = 0; i < fields.length; i++) { offsets.push(stride); stride += (sizes[i] || 4) * (counts[i] || 1); }
  const dv = new DataView(bytes.buffer, bytes.byteOffset + enc(headerText).length);
  const read = (p, i) => {
    const o = p * stride + offsets[i]; const s = sizes[i]; const t = types[i];
    if (t === 'F') return s === 8 ? dv.getFloat64(o, true) : dv.getFloat32(o, true);
    if (t === 'U') return s === 1 ? dv.getUint8(o) : s === 2 ? dv.getUint16(o, true) : dv.getUint32(o, true);
    return s === 1 ? dv.getInt8(o) : s === 2 ? dv.getInt16(o, true) : dv.getInt32(o, true);
  };
  for (let p = 0; p < n; p++) {
    pts[3 * p] = read(p, ix); pts[3 * p + 1] = read(p, iy); pts[3 * p + 2] = iz >= 0 ? read(p, iz) : 0;
    if (colors) colors.set(packed(read(p, ic), types[ic]), 3 * p);
  }
  return { points: pts, colors };
}

/** PCD ascii (version 0.7): x y z and, with colours, a packed rgb field (unsigned). */
export function writePcd(points, colors = null) {
  const n = points.length / 3;
  const head = ['# .PCD v0.7 - Point Cloud Data file format', 'VERSION 0.7', `FIELDS x y z${colors ? ' rgb' : ''}`, `SIZE 4 4 4${colors ? ' 4' : ''}`, `TYPE F F F${colors ? ' U' : ''}`, `COUNT 1 1 1${colors ? ' 1' : ''}`, `WIDTH ${n}`, 'HEIGHT 1', 'VIEWPOINT 0 0 0 1 0 0 0', `POINTS ${n}`, 'DATA ascii'];
  const rows = [];
  for (let i = 0; i < points.length; i += 3) {
    let row = `${num(points[i])} ${num(points[i + 1])} ${num(points[i + 2])}`;
    if (colors) row += ` ${((colors[i] << 16) | (colors[i + 1] << 8) | colors[i + 2]) >>> 0}`;
    rows.push(row);
  }
  return `${head.join('\n')}\n${rows.join('\n')}\n`;
}

/**
 * PLY (ascii, binary little or big endian): the vertex element (x, y, z and red/green/blue when present) and the
 * faces (polygons fanned into triangles). Returns { vertices: Float32Array, colors: Uint8Array | null, triangles: Uint32Array }.
 */
export function readPlyData(data) {
  const b = typeof data === 'string' ? enc(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  const s = dec(b.subarray(0, Math.min(b.length, 16384)));
  const at = s.indexOf('end_header');
  if (!s.startsWith('ply') || at < 0) throw codeError('format.badPly');
  const nl = s.indexOf('\n', at);
  const headEnd = enc(s.slice(0, nl + 1)).length;
  const header = s.slice(0, at).split(/\r?\n/);
  const format = header.find((l) => l.startsWith('format'))?.split(/\s+/)[1] ?? 'ascii';
  const elements = []; let el = null;
  for (const l of header) {
    const p = l.trim().split(/\s+/);
    if (p[0] === 'element') { el = { name: p[1], count: Number(p[2]), props: [] }; elements.push(el); }
    else if (p[0] === 'property' && el) el.props.push(p[1] === 'list' ? { list: true, countType: p[2], type: p[3], name: p[4] } : { type: p[1], name: p[2] });
  }
  const vEl = elements.find((e) => e.name === 'vertex');
  const nv = vEl?.count ?? 0;
  const V = new Float32Array(nv * 3);
  const names = vEl?.props.map((p) => p.name) ?? [];
  const cr = names.findIndex((n) => n === 'red' || n === 'r' || n === 'diffuse_red');
  const cg = names.findIndex((n) => n === 'green' || n === 'g' || n === 'diffuse_green');
  const cb = names.findIndex((n) => n === 'blue' || n === 'b' || n === 'diffuse_blue');
  const C = cr >= 0 && cg >= 0 && cb >= 0 ? new Uint8Array(nv * 3) : null;
  const colorScaleOf = (p) => (/float|double/.test(vEl.props[p].type) ? 255 : 1);
  const T = [];
  const SIZE = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
  const onVertex = (i, rec) => {
    V[3 * i] = rec.x; V[3 * i + 1] = rec.y; V[3 * i + 2] = rec.z ?? 0;
    if (C) { C[3 * i] = Math.round(rec[names[cr]] * colorScaleOf(cr)); C[3 * i + 1] = Math.round(rec[names[cg]] * colorScaleOf(cg)); C[3 * i + 2] = Math.round(rec[names[cb]] * colorScaleOf(cb)); }
  };
  const onFace = (ids) => { for (let k = 1; k + 1 < ids.length; k++) T.push(ids[0], ids[k], ids[k + 1]); };
  if (format === 'ascii') {
    const tokens = dec(b.subarray(headEnd)).trim().split(/\s+/).map(Number); let t = 0;
    for (const e of elements) for (let i = 0; i < e.count; i++) {
      const rec = {};
      for (const p of e.props) { if (p.list) { const n = tokens[t++]; rec[p.name] = tokens.slice(t, t + n); t += n; } else rec[p.name] = tokens[t++]; }
      if (e === vEl) onVertex(i, rec); else if (e.name === 'face') onFace(rec.vertex_indices ?? rec.vertex_index ?? []);
    }
  } else {
    const le = format !== 'binary_big_endian';
    const dv = new DataView(b.buffer, b.byteOffset + headEnd, b.byteLength - headEnd); let o = 0;
    const read = (type) => {
      let x;
      switch (type) {
        case 'char': case 'int8': x = dv.getInt8(o); break;
        case 'uchar': case 'uint8': x = dv.getUint8(o); break;
        case 'short': case 'int16': x = dv.getInt16(o, le); break;
        case 'ushort': case 'uint16': x = dv.getUint16(o, le); break;
        case 'int': case 'int32': x = dv.getInt32(o, le); break;
        case 'uint': case 'uint32': x = dv.getUint32(o, le); break;
        case 'float': case 'float32': x = dv.getFloat32(o, le); break;
        default: x = dv.getFloat64(o, le);
      }
      o += SIZE[type] ?? 8; return x;
    };
    for (const e of elements) for (let i = 0; i < e.count; i++) {
      const rec = {};
      for (const p of e.props) { if (p.list) { const n = read(p.countType); const l = new Array(n); for (let k = 0; k < n; k++) l[k] = read(p.type); rec[p.name] = l; } else rec[p.name] = read(p.type); }
      if (e === vEl) onVertex(i, rec); else if (e.name === 'face') onFace(rec.vertex_indices ?? rec.vertex_index ?? []);
    }
  }
  return { vertices: V, colors: C, triangles: Uint32Array.from(T) };
}

/** Binary little-endian PLY: vertices (with uchar colours when given) and the triangles (when given). */
export function writePlyData({ vertices, colors = null, triangles = null }) {
  const nv = vertices.length / 3; const nf = triangles ? triangles.length / 3 : 0;
  const head = ['ply', 'format binary_little_endian 1.0', 'comment MyOpenCAD (mm, Z up)', `element vertex ${nv}`, 'property float x', 'property float y', 'property float z'];
  if (colors) head.push('property uchar red', 'property uchar green', 'property uchar blue');
  if (nf) head.push(`element face ${nf}`, 'property list uchar int vertex_indices');
  head.push('end_header', '');
  const h = enc(head.join('\n'));
  const vs = colors ? 15 : 12;
  const out = new Uint8Array(h.length + nv * vs + nf * 13); out.set(h);
  const dv = new DataView(out.buffer, h.length);
  let o = 0;
  for (let i = 0; i < nv; i++) {
    dv.setFloat32(o, vertices[3 * i], true); dv.setFloat32(o + 4, vertices[3 * i + 1], true); dv.setFloat32(o + 8, vertices[3 * i + 2], true); o += 12;
    if (colors) { dv.setUint8(o, colors[3 * i]); dv.setUint8(o + 1, colors[3 * i + 1]); dv.setUint8(o + 2, colors[3 * i + 2]); o += 3; }
  }
  for (let f = 0; f < nf; f++) { dv.setUint8(o, 3); dv.setInt32(o + 1, triangles[3 * f], true); dv.setInt32(o + 5, triangles[3 * f + 1], true); dv.setInt32(o + 9, triangles[3 * f + 2], true); o += 13; }
  return out;
}

/** The cloud of an object's result (points, or a mesh's / shape's vertices), colours 0…255 or null. */
export function cloudOf(r) {
  if (r?.pointsFlat) return { points: r.pointsFlat, colors: r.pointColors ? Uint8Array.from(r.pointColors, (v) => Math.round(v * 255)) : null };
  const m = resultMesh(r);
  return m ? { points: m.vertices, colors: null } : null;
}

// ───────────────────────── commands

const sel = (app) => app.selectedObjects();
const resultOf = (app, n) => app.doc()?.results?.get(n) ?? null;
const selPoints = (app) => sel(app).filter((n) => resultOf(app, n)?.pointsFlat);
const selConvertible = (app) => sel(app).filter((n) => { const r = resultOf(app, n); return r && !r.pointsFlat && (r.mesh || r.shape); });
const tr = (app, ko, en) => (app.lang() === 'ko' ? ko : en);

export const POINT_EXTS = ['asc', 'xyz', 'csv', 'pcd', 'ply', 'e57'];

defineCommand('points.import', {
  icon: 'ptsImport', ko: '점 구름 가져오기', en: 'Import points', tipKo: 'ASC, XYZ, CSV, PCD, PLY, E57 점 구름 파일을 가져옵니다.', tipEn: 'Imports ASC, XYZ, CSV, PCD, PLY or E57 point clouds.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const files = await app.openFiles({ accept: POINT_EXTS.map((e) => `.${e}`), multiple: true });
    if (!files?.length) return null;
    return importFiles(app, files);
  },
});

defineCommand('points.export', {
  icon: 'ptsExport', ko: '점 구름 내보내기', en: 'Export points', tipKo: '선택한 점 구름을 ASC, PCD, PLY, E57 파일로 내보냅니다.', tipEn: 'Exports the selected point clouds as ASC, PCD, PLY or E57 files.',
  enabled: (app) => selPoints(app).length >= 1,
  run: (app) => exportSelection(app, selPoints(app), ['asc', 'xyz', 'pcd', 'ply', 'e57'], tr(app, '점 구름 내보내기', 'Export points')),
});

createCommand('points.convert', 'points.fromShape', {
  icon: 'ptsConvert', ko: '점 구름으로 바꾸기', en: 'Convert to points', tipKo: '선택한 메시의 꼭짓점 또는 모양 표면의 점들로 점 구름을 만듭니다.', tipEn: 'Makes a point cloud of the selected mesh vertices or of points sampled on a shape.',
  needs: (app) => selConvertible(app).length >= 1,
  from: (app) => { const n = selConvertible(app)[0]; return { Source: n, Mode: resultOf(app, n)?.mesh ? 'Vertices' : 'Sampled' }; },
});

createCommand('points.merge', 'points.merge', { needs: (app) => selPoints(app).length >= 2, from: (app) => ({ Sources: selPoints(app) }), hide: (p) => p.Sources, task: false });

defineCommand('points.structure', {
  icon: 'ptsStructure', ko: '격자 구조 지정', en: 'Make structured', tipKo: '점 구름을 너비 × 높이 격자로 지정합니다.', tipEn: 'Marks a point cloud as a width × height grid.',
  enabled: (app) => sel(app).some((n) => app.doc()?.get(n)?.type === 'points.feature'),
  run: async (app) => {
    const doc = app.doc();
    const n = sel(app).find((x) => doc.get(x)?.type === 'points.feature');
    const count = unpackPoints(doc.get(n).props.Points).length / 3;
    const w0 = Math.max(1, Math.round(Math.sqrt(count)));
    const res = await app.form({ title: tr(app, '격자 구조 지정', 'Make structured'), fields: [{ key: 'width', kind: 'int', label: tr(app, '너비', 'Width'), value: w0, min: 1 }, { key: 'height', kind: 'int', label: tr(app, '높이', 'Height'), value: Math.round(count / w0), min: 1 }] });
    if (!res) return null;
    app.transact(tr(app, '격자 구조 지정', 'Make structured'), () => { doc.setProp(n, 'Width', res.width); doc.setProp(n, 'Height', res.height); doc.setProp(n, 'Structured', true); });
    await app.recompute();
    return n;
  },
});

defineWorkbench('points', {
  icon: 'wbPoints', ko: '점 구름', en: 'Points', order: 55,
  toolbars: [{ id: 'points.tools', ko: '점 구름 도구', en: 'Point tools', items: ['points.import', 'points.export', '-', 'points.convert', 'points.polygonCut', 'points.merge', 'points.structure'] }],
  menus: [{ id: 'points', ko: '점 구름', en: 'Points', items: ['points.import', 'points.export', '-', 'points.convert', 'points.polygonCut', 'points.merge', 'points.structure'] }],
});

export const POINTS_LOADED = true;
