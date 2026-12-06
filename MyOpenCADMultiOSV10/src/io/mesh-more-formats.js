// More mesh formats: ASCII STL (its own choice in the export list), X3D and compressed X3DZ (read and write),
// NAS / BDF bulk data (GRID and CTRIA3 / CQUAD4 cards; read and write), Asymptote ASY drawings and Python
// scripts with the mesh data (write). Point clouds: E57 (read and write, src/wb/points-e57.js).
import { gzipSync, gunzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { defineFormat, asText, asBytes, stemOf } from './formats.js';
import { codeError } from '../core/document.js';
import { packMesh, makeMesh, weldMesh } from '../wb/mesh-kit.js';
import { packPoints, cloudOf } from '../wb/points.js';
import { exportItems, stlAscii } from './mesh-formats.js';
import { readE57, writeE57 } from '../wb/points-e57.js';

const num = (v) => { const r = Math.round(Number(v) * 1e6) / 1e6; return Object.is(r, -0) ? '0' : String(r); };
const enc = (s) => new TextEncoder().encode(s);

function addMesh(doc, fileName, mesh, label = null) {
  if (!mesh.triangles.length) throw codeError('format.empty', fileName);
  return [doc.addObject('mesh.feature', { props: { Mesh: packMesh(mesh), Source: String(fileName ?? '') }, label: doc.uniqueLabel(label || stemOf(fileName)) }).name];
}

/** One mesh of all items (indices moved on). */
function joined(items) {
  const V = []; const T = []; let base = 0;
  for (const it of items) { for (const v of it.vertices) V.push(v); for (const t of it.triangles) T.push(t + base); base += it.vertices.length / 3; }
  return { vertices: V, triangles: T };
}

// ───────────────────────── ASCII STL

defineFormat('stla', {
  ext: ['stla'], ko: 'STL 메시 (텍스트)', en: 'STL mesh (ASCII)', binary: false, kind: 'mesh', mime: 'model/stl',
  export: async (names, { doc, name }) => stlAscii(exportItems(doc, names), stemOf(name)),
});

// ───────────────────────── X3D

/** X3D text of mesh items: one Shape with an IndexedFaceSet and a Material colour each. */
export function writeX3d(items) {
  const shapes = items.map((it) => {
    const pts = []; for (let i = 0; i < it.vertices.length; i += 3) pts.push(`${num(it.vertices[i])} ${num(it.vertices[i + 1])} ${num(it.vertices[i + 2])}`);
    const idx = []; for (let i = 0; i < it.triangles.length; i += 3) idx.push(`${it.triangles[i]} ${it.triangles[i + 1]} ${it.triangles[i + 2]} -1`);
    const c = (it.color ?? [0.8, 0.8, 0.83]).map((v) => num(v)).join(' ');
    return `    <Shape DEF="${String(it.name ?? 'Mesh').replace(/[^A-Za-z0-9_]/g, '_')}">\n      <Appearance><Material diffuseColor="${c}"/></Appearance>\n      <IndexedFaceSet solid="false" coordIndex="${idx.join(' ')}">\n        <Coordinate point="${pts.join(', ')}"/>\n      </IndexedFaceSet>\n    </Shape>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE X3D PUBLIC "ISO//Web3D//DTD X3D 3.3//EN" "http://www.web3d.org/specifications/x3d-3.3.dtd">\n<X3D profile="Interchange" version="3.3">\n  <head><meta name="generator" content="MyOpenCAD (mm, Z up)"/></head>\n  <Scene>\n${shapes.join('\n')}\n  </Scene>\n</X3D>\n`;
}

/** The meshes of X3D text: every IndexedFaceSet (polygons fanned) and IndexedTriangleSet. */
export function readX3d(text) {
  const out = [];
  const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1] ?? '';
  const nums = (s) => s.split(/[\s,]+/).filter(Boolean).map(Number);
  for (const m of String(text).matchAll(/<(IndexedFaceSet|IndexedTriangleSet)\b([^>]*)>([\s\S]*?)<\/\1>/gi)) {
    const coord = /<Coordinate\b[^>]*>/i.exec(m[3])?.[0] ?? '';
    const V = nums(attr(coord, 'point'));
    const T = [];
    if (/^IndexedTriangleSet$/i.test(m[1])) T.push(...nums(attr(m[2], 'index')));
    else {
      let poly = [];
      for (const i of [...nums(attr(m[2], 'coordIndex')), -1]) {
        if (i >= 0) { poly.push(i); continue; }
        for (let k = 1; k + 1 < poly.length; k++) T.push(poly[0], poly[k], poly[k + 1]);
        poly = [];
      }
    }
    if (V.length >= 9 && T.length >= 3) out.push(weldMesh(makeMesh(V, T), 1e-9));
  }
  return out;
}

defineFormat('x3d', {
  ext: ['x3d'], ko: 'X3D 장면', en: 'X3D scene', binary: false, kind: 'mesh', mime: 'model/x3d+xml',
  import: async (data, { doc, name }) => { const list = readX3d(asText(data)); if (!list.length) throw codeError('format.empty', name); return list.flatMap((m, i) => addMesh(doc, name, m, list.length > 1 ? `${stemOf(name)} ${i + 1}` : null)); },
  export: async (names, { doc }) => writeX3d(exportItems(doc, names)),
});
defineFormat('x3dz', {
  ext: ['x3dz'], ko: 'X3D 압축 장면', en: 'X3D compressed (X3DZ)', binary: true, kind: 'mesh', mime: 'model/x3d+xml',
  import: async (data, { doc, name }) => { const list = readX3d(new TextDecoder().decode(gunzipSync(asBytes(data)))); if (!list.length) throw codeError('format.empty', name); return list.flatMap((m) => addMesh(doc, name, m)); },
  export: async (names, { doc }) => gzipSync(enc(writeX3d(exportItems(doc, names)))),
});

// ───────────────────────── NAS / BDF bulk data

/** Fields of a bulk data card (free field with commas, small 8-wide or large 16-wide fixed fields with "*" continuation). */
function cardFields(lines, i) {
  const line = lines[i];
  if (line.includes(',')) return { fields: line.split(',').map((s) => s.trim()), next: i + 1 };
  const large = /^[A-Z0-9]+\*/i.test(line);
  const w = large ? 16 : 8;
  const take = (l, n) => { const f = []; for (let k = 0; k < n; k++) f.push(l.slice(8 + k * w, 8 + (k + 1) * w).trim()); return f; };
  const fields = [line.slice(0, 8).replace('*', '').trim(), ...take(line, large ? 4 : 8)];
  let j = i + 1;
  while (j < lines.length && /^[*+]/.test(lines[j])) { fields.push(...take(lines[j], large ? 4 : 8)); j++; }
  return { fields, next: j };
}
/** A bulk-data number ("1.5-3" means 1.5e-3). */
const nasNum = (s) => { const t = String(s ?? '').trim(); if (!t) return 0; const n = Number(t); if (Number.isFinite(n)) return n; return Number(t.replace(/([0-9.])([+-])(\d+)$/, '$1e$2$3')); };

/** The mesh of NAS / BDF text: GRID points, CTRIA3 and CQUAD4 (split) elements. */
export function readNas(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('$'));
  const grid = new Map(); const elems = [];
  for (let i = 0; i < lines.length;) {
    const { fields, next } = cardFields(lines, i); i = next;
    const card = fields[0].toUpperCase();
    if (card === 'GRID') grid.set(Number(fields[1]), [nasNum(fields[3]), nasNum(fields[4]), nasNum(fields[5])]);
    else if (card === 'CTRIA3') elems.push([fields[3], fields[4], fields[5]].map(Number));
    else if (card === 'CQUAD4') { const q = [fields[3], fields[4], fields[5], fields[6]].map(Number); elems.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]); }
  }
  const index = new Map(); const V = [];
  for (const [id, p] of grid) { index.set(id, V.length / 3); V.push(...p); }
  const T = [];
  for (const e of elems) if (e.every((id) => index.has(id))) T.push(...e.map((id) => index.get(id)));
  return makeMesh(V, T);
}

/** NAS bulk data (free field): GRID and CTRIA3 cards. */
export function writeNas(items) {
  const out = ['$ Mesh exported by MyOpenCAD (mm)', 'BEGIN BULK'];
  const { vertices: V, triangles: T } = joined(items);
  for (let i = 0; i < V.length; i += 3) out.push(`GRID,${i / 3 + 1},,${num(V[i])},${num(V[i + 1])},${num(V[i + 2])}`);
  for (let i = 0; i < T.length; i += 3) out.push(`CTRIA3,${i / 3 + 1},1,${T[i] + 1},${T[i + 1] + 1},${T[i + 2] + 1}`);
  out.push('ENDDATA');
  return `${out.join('\n')}\n`;
}

defineFormat('nas', {
  ext: ['nas', 'bdf'], ko: 'NAS 벌크 데이터', en: 'NAS bulk data', binary: false, kind: 'mesh', mime: 'text/plain',
  import: async (data, { doc, name }) => addMesh(doc, name, weldMesh(readNas(asText(data)), 0)),
  export: async (names, { doc }) => writeNas(exportItems(doc, names)),
});

// ───────────────────────── Asymptote and Python

/** An Asymptote 3D drawing: each facet a filled surface in its object's colour. */
export function writeAsy(items) {
  const out = ['// Mesh exported by MyOpenCAD (mm, Z up)', 'import three;', 'size(10cm);', 'currentprojection = orthographic(1, -1, 1);', ''];
  for (const it of items) {
    const c = (it.color ?? [0.8, 0.8, 0.83]).map((v) => num(v)).join(', ');
    out.push(`// ${String(it.name ?? 'Mesh').replace(/\n/g, ' ')}`, `pen p = rgb(${c});`);
    const P = (i) => `(${num(it.vertices[3 * i])}, ${num(it.vertices[3 * i + 1])}, ${num(it.vertices[3 * i + 2])})`;
    for (let i = 0; i < it.triangles.length; i += 3) out.push(`draw(surface(${P(it.triangles[i])}--${P(it.triangles[i + 1])}--${P(it.triangles[i + 2])}--cycle), p);`);
  }
  return `${out.join('\n')}\n`;
}

/** A Python script holding the mesh (points and facets); it shows the mesh when a Mesh module is there. */
export function writePy(items) {
  const { vertices: V, triangles: T } = joined(items);
  const pts = []; for (let i = 0; i < V.length; i += 3) pts.push(`    (${num(V[i])}, ${num(V[i + 1])}, ${num(V[i + 2])}),`);
  const fs = []; for (let i = 0; i < T.length; i += 3) fs.push(`    (${T[i]}, ${T[i + 1]}, ${T[i + 2]}),`);
  return ['# Mesh exported by MyOpenCAD (mm, Z up)', 'vertices = [', ...pts, ']', 'facets = [', ...fs, ']', '', '', 'def triangles():', '    return [[vertices[i] for i in f] for f in facets]', '', '',
    'if __name__ == "__main__":', '    try:', '        import Mesh', '        Mesh.show(Mesh.Mesh(triangles()))', '    except ImportError:', '        print(len(vertices), "points,", len(facets), "facets")', ''].join('\n');
}

defineFormat('asy', { ext: ['asy'], ko: 'Asymptote 그림', en: 'Asymptote drawing', binary: false, kind: 'mesh', mime: 'text/plain', export: async (names, { doc }) => writeAsy(exportItems(doc, names)) });
defineFormat('meshpy', { ext: ['py'], ko: 'Python 메시 스크립트', en: 'Python mesh script', binary: false, kind: 'mesh', mime: 'text/x-python', export: async (names, { doc }) => writePy(exportItems(doc, names)) });

// ───────────────────────── E57 point clouds

defineFormat('e57', {
  ext: ['e57'], ko: 'E57 점 구름', en: 'E57 point cloud', binary: true, kind: 'points', mime: 'application/octet-stream',
  import: async (data, { doc, name }) => {
    const scans = readE57(asBytes(data));
    if (!scans.length) throw codeError('format.noPoints');
    return scans.map((s, i) => doc.addObject('points.feature', { props: { ...packPoints(s.points, s.colors), Source: String(name ?? '') }, label: doc.uniqueLabel(scans.length > 1 ? `${stemOf(name)} ${s.name || i + 1}` : stemOf(name)) }).name);
  },
  export: async (names, { doc }) => {
    const clouds = names.map((n) => ({ name: doc.get(n)?.label ?? n, ...cloudOf(doc.results.get(n)) })).filter((c) => c.points?.length);
    if (!clouds.length) throw codeError('format.nothingToExport');
    return writeE57(clouds);
  },
});

export const MESH_MORE_FORMATS_LOADED = true;
