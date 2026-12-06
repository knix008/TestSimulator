// Mesh, CSG script and point-cloud file formats. Mesh files come in as mesh.feature objects (one per body in the
// file); exporting tessellates shapes (meshes go out as they are). SCAD / CSG files become CSG script objects and
// exported objects become SCAD text of polyhedra. ASC / XYZ / PTS, PCD and face-less PLY files are point clouds.
import { defineFormat, asText, asBytes, stemOf } from './formats.js';
import { codeError } from '../core/document.js';
import {
  stlBinary, writeObj, writeOff, writeAmf, write3mf, writeGltf, writeGlb, writeVrml, readMeshFile,
} from '../cad/mesh-formats.js';
import { decodeScad } from '../cad/scadlang/index.js';
import { packMesh, makeMesh, weldMesh, resultMesh, hexToRgb } from '../wb/mesh-kit.js';
import '../wb/mesh.js';
import { scadTextOf } from '../wb/scad.js';
import { packPoints, readXyz, writeXyz, readPcd, writePcd, readPlyData, writePlyData, cloudOf } from '../wb/points.js';

const num = (v) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6));

// ───────────────────────── STL and SMF codecs (the others are in cad/mesh-formats.js)

/** STL (binary or ASCII) → one welded mesh. */
export function readStl(data) {
  const bytes = asBytes(data);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 512))).trimStart();
  const binary = bytes.length >= 84 && (84 + dv.getUint32(80, true) * 50 === bytes.length || !(head.startsWith('solid') && /facet/.test(head)));
  let V;
  if (binary) {
    const count = dv.getUint32(80, true);
    V = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) {
      const o = 84 + t * 50 + 12;
      if (o + 36 > bytes.length) { V = V.subarray(0, t * 9); break; }
      for (let k = 0; k < 9; k++) V[t * 9 + k] = dv.getFloat32(o + 4 * k, true);
    }
  } else {
    const text = new TextDecoder().decode(bytes); const out = [];
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g;
    for (let m; (m = re.exec(text));) out.push(Number(m[1]), Number(m[2]), Number(m[3]));
    V = Float32Array.from(out.slice(0, out.length - (out.length % 9)));
  }
  const T = new Uint32Array(V.length / 3); for (let i = 0; i < T.length; i++) T[i] = i;
  return weldMesh({ vertices: V, triangles: T }, 1e-6);
}

/** ASCII STL of meshes ([{ name, vertices, triangles }]). */
export function stlAscii(items, name = 'model') {
  const out = [`solid ${name}`];
  for (const it of items) {
    const V = it.vertices; const T = it.triangles;
    for (let i = 0; i < T.length; i += 3) {
      const a = 3 * T[i], b = 3 * T[i + 1], c = 3 * T[i + 2];
      const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      out.push(`  facet normal ${num(nx)} ${num(ny)} ${num(nz)}`, '    outer loop');
      for (const p of [a, b, c]) out.push(`      vertex ${V[p]} ${V[p + 1]} ${V[p + 2]}`);
      out.push('    endloop', '  endfacet');
    }
  }
  out.push(`endsolid ${name}`);
  return `${out.join('\n')}\n`;
}

/** SMF (simple model format): v x y z / f a b c (from 1), polygons fanned. */
export function readSmf(text) {
  const V = []; const T = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const w = raw.trim().split(/\s+/);
    if (w[0] === 'v') V.push(Number(w[1]), Number(w[2]), Number(w[3]));
    else if (w[0] === 'f' || w[0] === 't') { const ids = w.slice(1).map((x) => Number(x) - 1); for (let k = 1; k + 1 < ids.length; k++) T.push(ids[0], ids[k], ids[k + 1]); }
  }
  return makeMesh(Float32Array.from(V), Uint32Array.from(T));
}

export function writeSmf(items) {
  const nv = items.reduce((s, it) => s + it.vertices.length / 3, 0); const nf = items.reduce((s, it) => s + it.triangles.length / 3, 0);
  const out = ['#$SMF 1.0', `#$vertices ${nv}`, `#$faces ${nf}`, '# MyOpenCAD (mm, Z up)'];
  for (const it of items) for (let i = 0; i < it.vertices.length; i += 3) out.push(`v ${it.vertices[i]} ${it.vertices[i + 1]} ${it.vertices[i + 2]}`);
  let base = 1;
  for (const it of items) { for (let i = 0; i < it.triangles.length; i += 3) out.push(`f ${it.triangles[i] + base} ${it.triangles[i + 1] + base} ${it.triangles[i + 2] + base}`); base += it.vertices.length / 3; }
  return `${out.join('\n')}\n`;
}

// ───────────────────────── objects in and out

/** mesh.feature objects for meshes [{ name, mesh }]; returns their names. */
function addMeshes(doc, fileName, list) {
  const stem = stemOf(fileName);
  return list.filter((x) => x.mesh.triangles.length).map(({ name, mesh }, i, all) => {
    const label = all.length === 1 ? stem : `${stem} ${name || i + 1}`;
    return doc.addObject('mesh.feature', { props: { Mesh: packMesh(mesh), Source: String(fileName ?? '') }, label: doc.uniqueLabel(label) }).name;
  });
}

function addPoints(doc, fileName, { points, colors }) {
  if (!points.length) throw codeError('format.noPoints');
  return [doc.addObject('points.feature', { props: { ...packPoints(points, colors), Source: String(fileName ?? '') }, label: doc.uniqueLabel(stemOf(fileName)) }).name];
}

/** The meshes of objects to export: [{ name, vertices, triangles, color }] (shapes tessellated). */
export function exportItems(doc, names) {
  const items = [];
  for (const n of names) {
    const r = doc.results.get(n); const o = doc.get(n);
    if (!r || r.error) continue;
    const m = resultMesh(r);
    if (!m || !m.triangles.length) continue;
    items.push({ name: o?.label ?? n, vertices: m.vertices, triangles: m.triangles, color: hexToRgb(r.color ?? o?.view?.ShapeColor) });
  }
  if (!items.length) throw codeError('format.nothingToExport');
  return items;
}

/** The writers in cad/ name their own app in headers: this app's name instead (text, and the binary STL header). */
function brand(out) {
  if (typeof out === 'string') return out.replace(/MyMechanics/g, 'MyOpenCAD');
  if (out instanceof Uint8Array && out.length >= 84 && new TextDecoder().decode(out.subarray(0, 11)) === 'MyMechanics') {
    const head = new TextEncoder().encode('MyOpenCAD STL (mm, Z up)'); out.fill(0, 0, 80); out.set(head);
  }
  return out;
}

/** Defines a mesh format: `read(data, name)` → [{ name, mesh }], `write(items, ctx)` → text | bytes. */
function meshFormat(id, { ext, ko, en, binary, mime, read, write }) {
  defineFormat(id, {
    ext, ko, en, binary, kind: 'mesh', mime,
    import: read && (async (data, { doc, name }) => addMeshes(doc, name, read(data, name))),
    export: write && (async (names, ctx) => brand(write(exportItems(ctx.doc, names), ctx))),
  });
}

const objects = (name, data) => readMeshFile(name, data).map((o) => ({ name: o.name, mesh: weldMesh(makeMesh(o.verts, o.tris), 1e-6) }));

meshFormat('stl', {
  ext: ['stl'], ko: 'STL 메시', en: 'STL mesh', binary: true, mime: 'model/stl',
  read: (data) => [{ name: '', mesh: readStl(data) }],
  write: (items, { options, name }) => (options?.ascii ? stlAscii(items, stemOf(name)) : stlBinary(items)),
});
meshFormat('obj', { ext: ['obj'], ko: 'OBJ 메시', en: 'Wavefront OBJ', binary: false, mime: 'model/obj', read: (d, n) => objects(n ?? 'x.obj', d), write: (items) => writeObj(items) });
meshFormat('off', { ext: ['off'], ko: 'OFF 메시', en: 'OFF mesh', binary: false, mime: 'text/plain', read: (d) => objects('x.off', d), write: (items) => writeOff(items) });
meshFormat('amf', { ext: ['amf'], ko: 'AMF (적층 제조)', en: 'AMF (additive manufacturing)', binary: true, mime: 'application/x-amf', read: (d) => objects('x.amf', d), write: (items) => writeAmf(items) });
meshFormat('3mf', { ext: ['3mf'], ko: '3MF (3D 제조)', en: '3MF (3D manufacturing)', binary: true, mime: 'model/3mf', read: (d) => objects('x.3mf', d), write: (items) => write3mf(items) });
meshFormat('gltf', { ext: ['gltf'], ko: 'glTF', en: 'glTF', binary: true, mime: 'model/gltf+json', read: (d) => objects('x.gltf', d), write: (items) => writeGltf(items) });
meshFormat('glb', { ext: ['glb'], ko: 'glTF 바이너리 (GLB)', en: 'glTF binary (GLB)', binary: true, mime: 'model/gltf-binary', read: (d) => objects('x.glb', d), write: (items) => writeGlb(items) });
meshFormat('wrl', { ext: ['wrl', 'vrml'], ko: 'VRML', en: 'VRML', binary: false, mime: 'model/vrml', read: (d) => objects('x.wrl', d), write: (items) => writeVrml(items) });
meshFormat('smf', { ext: ['smf'], ko: 'SMF (간단 메시)', en: 'SMF (simple mesh)', binary: false, mime: 'text/plain', read: (d) => [{ name: '', mesh: readSmf(asText(d)) }], write: (items) => writeSmf(items) });

// PLY: a mesh when it has faces, a point cloud otherwise; exports a cloud when every object is one.
defineFormat('ply', {
  ext: ['ply'], ko: 'PLY (메시·점 구름)', en: 'PLY (mesh or points)', binary: true, kind: 'mesh', mime: 'application/x-ply',
  import: async (data, { doc, name }) => {
    const d = readPlyData(asBytes(data));
    if (!d.triangles.length) return addPoints(doc, name, { points: d.vertices, colors: d.colors });
    const mesh = weldMesh({ vertices: d.vertices, triangles: d.triangles }, 1e-6);
    return addMeshes(doc, name, [{ name: '', mesh }]);
  },
  export: async (names, { doc }) => {
    const all = names.map((n) => doc.results.get(n)).filter((r) => r && !r.error);
    if (all.length && all.every((r) => r.pointsFlat)) {
      const clouds = all.map(cloudOf);
      const colored = clouds.every((c) => c.colors);
      const P3 = Float32Array.from(clouds.flatMap((c) => Array.from(c.points)));
      return writePlyData({ vertices: P3, colors: colored ? Uint8Array.from(clouds.flatMap((c) => Array.from(c.colors))) : null });
    }
    const items = exportItems(doc, names);
    let base = 0; const tris = [];
    const nv = items.reduce((s, it) => s + it.vertices.length, 0);
    const V = new Float32Array(nv); const C = new Uint8Array(nv);
    for (const it of items) {
      V.set(it.vertices, base);
      for (let i = 0; i < it.vertices.length; i += 3) for (let k = 0; k < 3; k++) C[base + i + k] = Math.round(it.color[k] * 255);
      for (const t of it.triangles) tris.push(t + base / 3);
      base += it.vertices.length;
    }
    return writePlyData({ vertices: V, colors: C, triangles: Uint32Array.from(tris) });
  },
});

// ───────────────────────── CSG script files

const scadImport = async (data, { doc, name }) => {
  const base = String(name ?? 'model.scad').split(/[\\/]/).pop();
  return [doc.addObject('scad.code', { props: { Code: decodeScad(asBytes(data)), FileName: base }, label: doc.uniqueLabel(stemOf(base)) }).name];
};
const scadExport = async (names, { doc, name }) => scadTextOf(doc, names, { title: stemOf(name ?? doc.label) });

defineFormat('scad', { ext: ['scad'], ko: 'SCAD 스크립트', en: 'SCAD script', binary: true, kind: 'script', mime: 'text/plain', import: scadImport, export: scadExport });
defineFormat('csg', { ext: ['csg'], ko: 'CSG 스크립트', en: 'CSG script', binary: true, kind: 'script', mime: 'text/plain', import: scadImport, export: scadExport });

// ───────────────────────── point clouds

const cloudsOf = (doc, names) => {
  const clouds = names.map((n) => cloudOf(doc.results.get(n))).filter(Boolean);
  if (!clouds.length) throw codeError('format.nothingToExport');
  const colored = clouds.every((c) => c.colors);
  const points = new Float32Array(clouds.reduce((s, c) => s + c.points.length, 0)); const colors = colored ? new Uint8Array(points.length) : null;
  let at = 0;
  for (const c of clouds) { points.set(c.points, at); if (colors) colors.set(c.colors, at); at += c.points.length; }
  return { points, colors };
};

defineFormat('asc', {
  ext: ['asc', 'xyz', 'pts'], ko: 'ASC / XYZ 점 구름', en: 'ASC / XYZ point cloud', binary: false, kind: 'points', mime: 'text/plain',
  import: async (data, { doc, name }) => addPoints(doc, name, readXyz(asText(data))),
  export: async (names, { doc }) => { const c = cloudsOf(doc, names); return writeXyz(c.points, c.colors); },
});

defineFormat('pcd', {
  ext: ['pcd'], ko: 'PCD 점 구름', en: 'PCD point cloud', binary: true, kind: 'points', mime: 'text/plain',
  import: async (data, { doc, name }) => addPoints(doc, name, readPcd(asBytes(data))),
  export: async (names, { doc }) => { const c = cloudsOf(doc, names); return writePcd(c.points, c.colors); },
});

export const MESH_FORMATS_LOADED = true;
