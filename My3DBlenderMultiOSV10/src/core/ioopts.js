// OBJ, STL and PLY with their settings: which way is up and forward, size, what is written of a mesh and what is read. Text and bytes only; no files.
// Parts to write are { name, mesh, matrix (16 numbers, columns), materials: [material or null], splines? }; those read are { name, mesh, materials: [{ name, … }], matrix }.
import { Matrix3, Matrix4, Vector3 } from 'three';
import { mergeByDistance } from './meshops.js';
import { createMesh, faceNormal, splitNormals, triangulateFace, v3 } from './mesh.js';

export const AXES = ['X', 'Y', 'Z', 'NEGATIVE_X', 'NEGATIVE_Y', 'NEGATIVE_Z'];
const axisOf = (name) => { const v = [0, 0, 0]; v['XYZ'.indexOf(name.at(-1))] = name.startsWith('NEG') ? -1 : 1; return v; };
/** An up that lies along forward is none: another is taken, as the file window does. */
export const settledAxes = (forward, up) => (forward.at(-1) === up.at(-1) ? [forward, forward.at(-1) === 'Z' ? 'Y' : 'Z'] : [forward, up]);
/** Turns what has Y forward and Z up into what the file has. */
export function axisMatrix(forward = 'Y', up = 'Z', scale = 1) {
  const [f, u] = settledAxes(forward, up).map(axisOf);
  const x = v3.cross(f, u);
  return new Matrix4().set(x[0], f[0], u[0], 0, x[1], f[1], u[1], 0, x[2], f[2], u[2], 0, 0, 0, 0, 1).multiply(new Matrix4().makeScale(scale, scale, scale));
}
/** The other way: a file's vertices into this program's. */
export const fromFile = (forward, up, scale = 1) => axisMatrix(forward, up).invert().premultiply(new Matrix4().makeScale(scale, scale, scale));

const num6 = (x) => (Math.abs(x) < 5e-7 ? 0 : x).toFixed(6);
const num4 = (x) => (Math.abs(x) < 5e-5 ? 0 : x).toFixed(4);
const toSrgb = (c) => (c <= 0.0031308 ? Math.max(0, c) * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const isSmooth = (mesh, f) => Boolean(mesh.faceSmooth?.[f] ?? mesh.smooth);
/** Normals of vertices, each face counted by the angle it has there. */
function angleNormals(mesh) {
  const out = mesh.verts.map(() => [0, 0, 0]);
  for (const face of mesh.faces) {
    const n = faceNormal(mesh, face);
    face.forEach((i, k) => {
      const p = mesh.verts[i];
      const [a, b] = [face[(k + 1) % face.length], face[(k + face.length - 1) % face.length]].map((j) => v3.norm(v3.sub(mesh.verts[j], p)));
      const w = Math.acos(Math.max(-1, Math.min(1, v3.dot(a, b))));
      for (let d = 0; d < 3; d++) out[i][d] += n[d] * w;
    });
  }
  return out.map(v3.norm);
}
/** The normal of every corner, whatever the mesh keeps of its own. */
export function cornerNormalsOf(mesh) {
  if (mesh.cornerNormals) return mesh.cornerNormals;
  const round = mesh.faceSmooth || (mesh.smooth && mesh.marks?.sharp) ? splitNormals(mesh) : null;
  const vn = mesh.smooth && !round ? angleNormals(mesh) : null;
  return mesh.faces.map((face, f) => { const n = isSmooth(mesh, f) ? null : faceNormal(mesh, face); return face.map((i, k) => n ?? round?.[f][k] ?? vn[i]); });
}
/** A mesh of triangles alone, its corners' values and its faces' kept. */
export function triangulated(mesh) {
  const normals = cornerNormalsOf(mesh);
  const out = { ...mesh, faces: [], uvs: mesh.uvs ? [] : null, faceMat: mesh.faceMat ? [] : null, faceSmooth: mesh.faceSmooth ? [] : undefined, cornerNormals: [] };
  const late = [];
  const put = (f, pieces) => {
    const face = mesh.faces[f];
    for (const t of pieces) {
      out.faces.push(t.map((k) => face[k]));
      out.cornerNormals.push(t.map((k) => normals[f][k]));
      if (out.uvs) out.uvs.push(mesh.uvs[f] ? t.map((k) => mesh.uvs[f][k]) : null);
      if (out.faceMat) out.faceMat.push(mesh.faceMat[f] ?? 0);
      if (out.faceSmooth) out.faceSmooth.push(isSmooth(mesh, f));
    }
  };
  // Four corners are cut where the cut is shorter; the second halves come after all the others.
  const span = (face, i, j) => { const d = v3.sub(mesh.verts[face[i]], mesh.verts[face[j]]); return v3.dot(d, d); };
  mesh.faces.forEach((face, f) => {
    const [first, ...rest] = face.length !== 4 ? triangulateFace(mesh, face) : span(face, 1, 3) <= span(face, 0, 2) * 1.00001 ? [[1, 3, 0], [1, 2, 3]] : [[0, 2, 3], [0, 1, 2]];
    if (first) put(f, [first]);
    if (rest.length) late.push([f, rest]);
  });
  for (const x of late) put(...x);
  return out;
}
/** The parts in the file's space: vertices turned, normals with them, faces turned round where a part is mirrored. */
function placed(parts, { forward_axis, up_axis, global_scale = 1, unit = 1, triangulate = false, normals = true }) {
  const turn = axisMatrix(forward_axis, up_axis, global_scale * unit);
  const p = new Vector3();
  return parts.map((part) => {
    const m = turn.clone().multiply(part.matrix ? new Matrix4().fromArray(part.matrix.elements ?? part.matrix) : new Matrix4());
    let mesh = triangulate ? triangulated(part.mesh) : part.mesh;
    const turned = new Matrix3().getNormalMatrix(m);
    const corner = normals ? cornerNormalsOf(mesh).map((list) => list.map((n) => p.set(...n).applyMatrix3(turned).normalize().toArray())) : null;
    const vertex = normals ? angleNormals(part.mesh).map((n) => p.set(...n).applyMatrix3(turned).normalize().toArray()) : null;
    const back = m.determinant() < 0;
    const flip = (list) => (back ? list?.map((x) => (x ? [...x].reverse() : x)) : list);
    mesh = { ...mesh, verts: mesh.verts.map((v) => p.set(...v).applyMatrix4(m).toArray()), faces: flip(mesh.faces), uvs: flip(mesh.uvs), corner: flip(corner), vertex, cornerNormals: undefined };
    return { ...part, mesh, turn: m };
  });
}

// ─────────────── OBJ
const word = (s) => String(s || 'None').replace(/\s/g, '_');
/** A curve's control points and knots. */
function writeSplines(part, out) {
  const p = new Vector3();
  const put = (v) => p.set(...v).applyMatrix4(part.turn).toArray();
  let count = 0;
  for (const s of part.splines) {
    const kind = s.kind ?? 'POLY';
    const last = s.points.length - 1;
    const degree = kind === 'BEZIER' ? 3 : kind === 'NURBS' ? Math.max(1, (s.order ?? 4) - 1) : 1;
    const row = kind === 'BEZIER' ? s.points.flatMap((q, i) => [i || s.cyclic ? s.handles?.[i]?.[0] ?? q : null, q, i < last || s.cyclic ? s.handles?.[i]?.[1] ?? q : null].filter(Boolean).map(put)) : s.points.map(put);
    for (const v of row) out.push(`v ${v.map(num6).join(' ')}`);
    const ids = row.map((_, i) => i - row.length);
    if (s.cyclic) ids.push(...ids.slice(0, degree));
    const n = ids.length + degree + 1;
    const knots = Array.from({ length: n }, (_, i) => (kind !== 'NURBS' || s.endpoint ? Math.max(0, Math.min(1, (i - degree) / (ids.length - degree))) : i / (n - 1)));
    out.push('cstype bspline', `deg ${degree}`, `curv ${num6(0)} ${num6(1)} ${ids.join(' ')}`, `parm u ${knots.map(num6).join(' ')}`, 'end');
    count += row.length;
  }
  return count;
}
/** { obj, mtl }: the text of the file and of the one with its materials ('' for none). */
export function writeOBJ(parts, o = {}) {
  const { export_uv = true, export_normals = true, export_colors = false, export_materials = true, export_pbr_extensions = false, export_object_groups = false, export_material_groups = false, export_vertex_groups = false, export_smooth_groups = false, smooth_group_bitflags = false, export_curves_as_nurbs = false, export_triangulated_mesh = false, forward_axis = 'NEGATIVE_Z', up_axis = 'Y', global_scale = 1, name = 'untitled' } = o;
  const out = ['# My3DBlender OBJ'];
  const used = new Map();
  if (export_materials) out.push(`mtllib ${name}.mtl`);
  let [bv, bt, bn] = [1, 1, 1];
  for (const part of placed(parts, { forward_axis, up_axis, global_scale, triangulate: export_triangulated_mesh, normals: export_normals })) {
    const { mesh } = part;
    out.push(export_object_groups ? `g ${word(part.name)}${part.dataName ? `_${word(part.dataName)}` : ''}` : `o ${word(part.name)}`);
    if (export_curves_as_nurbs && part.splines?.length) { bv += writeSplines(part, out); continue; }
    mesh.verts.forEach((v, i) => out.push(`v ${v.map(num6).join(' ')}${export_colors && mesh.colors ? ` ${(mesh.colors[i] ?? [1, 1, 1]).slice(0, 3).map((c) => num4(toSrgb(c))).join(' ')}` : ''}`));
    const [tn, tt] = [new Map(), new Map()];
    if (export_normals) for (const list of mesh.corner) for (const n of list) { const key = n.map(num4).join(' '); if (!tn.has(key)) { tn.set(key, bn + tn.size); out.push(`vn ${key}`); } }
    const hasUv = export_uv && mesh.uvs?.some(Boolean);
    const uvKey = (f, k) => `${mesh.faces[f][k]}|${mesh.uvs[f][k].map(num6).join(' ')}`;
    if (hasUv) mesh.uvs.forEach((list, f) => list?.forEach((uv, k) => { const key = uvKey(f, k); if (!tt.has(key)) { tt.set(key, bt + tt.size); out.push(`vt ${num6(uv[0])} ${num6(uv[1])}`); } }));
    const groups = export_smooth_groups ? smoothGroups(mesh, smooth_group_bitflags) : null;
    const order = mesh.faces.map((_, f) => f);
    if (export_materials) order.sort((a, b) => (mesh.faceMat?.[a] ?? 0) - (mesh.faceMat?.[b] ?? 0) || a - b);
    let [sm, mat, group] = [null, null, null];
    for (const f of order) {
      const s = groups ? groups[f] : Number(isSmooth(mesh, f));
      if (export_vertex_groups && mesh.vgroups?.length) {
        const total = mesh.vgroups.map((g) => mesh.faces[f].reduce((sum, i) => sum + (g.w[i] ?? 0), 0));
        const most = total.indexOf(Math.max(...total));
        const g = total[most] > 0 ? mesh.vgroups[most].name : 'off';
        if (g !== group) { group = g; out.push(`g ${word(g)}`); }
      }
      if (s !== sm) { sm = s; out.push(`s ${s}`); }
      const slot = part.materials?.[mesh.faceMat?.[f] ?? 0] ?? null;
      if (export_materials && mat !== (slot?.name ?? '')) {
        mat = slot?.name ?? '';
        if (slot) used.set(word(slot.name), slot);
        if (export_material_groups && part.materials?.some(Boolean)) out.push(`g ${word(part.name)}_${word(slot?.name)}`);
        if (part.materials?.some(Boolean)) out.push(`usemtl ${word(slot?.name)}`);
      }
      out.push(`f ${mesh.faces[f].map((i, k) => {
        const uv = hasUv && mesh.uvs[f] ? tt.get(uvKey(f, k)) : '';
        const n = export_normals ? tn.get(mesh.corner[f][k].map(num4).join(' ')) : '';
        return `${i + bv}${uv || n ? `/${uv}` : ''}${n ? `/${n}` : ''}`;
      }).join(' ')}`);
    }
    for (const [a, b] of mesh.loose ?? []) out.push(`l ${a + bv} ${b + bv}`);
    bv += mesh.verts.length; bt += tt.size; bn += tn.size;
  }
  return { obj: `${out.join('\n')}\n`, mtl: export_materials ? writeMTL([...used], export_pbr_extensions) : '' };
}
/** Faces joined across edges that are not sharp: a number each, 0 for flat ones; as bits when asked. */
function smoothGroups(mesh, bits) {
  const edges = new Map();
  const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  mesh.faces.forEach((face, f) => face.forEach((a, i) => { const k = key(a, face[(i + 1) % face.length]); if (!edges.has(k)) edges.set(k, []); edges.get(k).push(f); }));
  const out = new Array(mesh.faces.length).fill(0);
  let count = 0;
  mesh.faces.forEach((_, start) => {
    if (out[start] || !isSmooth(mesh, start)) return;
    const id = ++count;
    const todo = [start];
    out[start] = id;
    while (todo.length) {
      const face = mesh.faces[todo.pop()];
      face.forEach((a, i) => { const k = key(a, face[(i + 1) % face.length]); const both = edges.get(k); if (both.length === 2 && !mesh.marks?.sharp?.[k]) for (const g of both) if (!out[g] && isSmooth(mesh, g)) { out[g] = id; todo.push(g); } });
    }
  });
  return bits ? out.map((x) => (x ? 2 ** ((x - 1) % 32) : 0)) : out;
}
function writeMTL(list, pbr) {
  const out = ['# My3DBlender MTL', ''];
  const row = (name, v) => out.push(`${name} ${(Array.isArray(v) ? v : [v]).map(num6).join(' ')}`);
  for (const [name, m] of list) {
    const metallic = m.metallic ?? 0;
    const rough = m.roughness ?? 0.5;
    const alpha = m.alpha ?? 1;
    const spec = m.specular ?? 0.5;
    out.push(`newmtl ${name}`);
    row('Ns', (1 - Math.min(1, rough)) ** 2 * 1000);
    row('Ka', metallic > 0 ? [metallic, metallic, metallic] : [1, 1, 1]);
    row('Kd', (m.baseColor ?? [0.8, 0.8, 0.8]).slice(0, 3));
    row('Ks', [spec, spec, spec]);
    row('Ke', (m.emission ?? [0, 0, 0]).slice(0, 3).map((c) => c * (m.emissionStrength ?? 1)));
    row('Ni', m.ior ?? 1.5);
    row('d', alpha);
    if (pbr) { row('Pr', rough); row('Pm', metallic); row('Ps', m.sheen ?? 0); row('Pc', m.coat ?? 0); row('Pcr', m.coatRoughness ?? 0.03); row('aniso', m.anisotropic ?? 0); row('anisor', m.anisotropicRotation ?? 0); }
    out.push(`illum ${alpha < 1 ? (metallic > 0 ? 6 : 9) : metallic > 0 ? 3 : 2}`, '');
  }
  return `${out.join('\n')}\n`;
}
/** Materials of an MTL file by name. */
export function readMTL(text) {
  const out = new Map();
  let m = null;
  for (const line of String(text).split(/\r?\n/)) {
    const [kind, ...rest] = line.trim().split(/\s+/);
    const v = rest.map(Number);
    if (kind === 'newmtl') { m = { name: rest.join(' '), baseColor: [0.8, 0.8, 0.8], metallic: 0, roughness: 0.5 }; out.set(m.name, m); continue; }
    if (!m) continue;
    if (kind === 'Kd') m.baseColor = v.slice(0, 3);
    else if (kind === 'Ns') m.roughness = 1 - Math.sqrt(Math.min(1, Math.max(0, v[0] / 1000)));
    else if (kind === 'Pr') m.roughness = v[0];
    else if (kind === 'Pm') m.metallic = v[0];
    else if (kind === 'illum' && [3, 6, 7].includes(v[0])) m.metallic ||= 1;
    else if (kind === 'Ke' && v.some((c) => c > 0)) m.emission = v.slice(0, 3);
    else if (kind === 'd') m.alpha = v[0];
    else if (kind === 'Tr') m.alpha = 1 - v[0];
    else if (kind === 'Ni') m.ior = v[0];
  }
  return out;
}
/** The names of the material files an OBJ file asks for. */
export const materialFiles = (text) => [...String(text).matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)].map((m) => m[1]);
/** The objects of an OBJ file as it has them; `matrix` of each puts it into this program's space. */
export function readOBJ(text, o = {}) {
  const { global_scale = 1, clamp_size = 0, forward_axis = 'NEGATIVE_Z', up_axis = 'Y', use_split_objects = true, use_split_groups = false, import_vertex_groups = false, validate_meshes = true, materials = new Map(), name = 'Object' } = o;
  const [V, T, N, C] = [[], [], [], []];
  const objects = [];
  let cur = null;
  let [title, group, mat, smooth] = [name, '', null, false];
  const fresh = () => { cur = { name: title, mesh: createMesh(), map: new Map(), slots: [], normals: [], smooth: [], groups: new Map() }; cur.mesh.uvs = []; cur.mesh.faceMat = []; objects.push(cur); };
  const at = (raw, list) => { const n = Number(raw); return n < 0 ? list.length + n : n - 1; };
  const vert = (raw) => {
    const i = at(raw, V);
    if (!V[i]) throw new Error(`The file names vertex ${raw}, which it does not have`);
    if (!cur.map.has(i)) { cur.map.set(i, cur.mesh.verts.length); cur.mesh.verts.push([...V[i]]); if (C.length) (cur.mesh.colors ??= []).push(C[i] ?? [1, 1, 1]); }
    return cur.map.get(i);
  };
  for (const raw of String(text).replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const [kind, ...rest] = line.split(/\s+/);
    switch (kind) {
      case 'v': { const v = rest.map(Number); V.push(v.slice(0, 3)); if (v.length >= 6) C[V.length - 1] = v.slice(3, 6).map(toLinear); break; }
      case 'vt': T.push([Number(rest[0]), Number(rest[1] ?? 0)]); break;
      case 'vn': N.push(rest.slice(0, 3).map(Number)); break;
      case 'o': if (use_split_objects) { title = rest.join(' ') || name; cur = null; } break;
      case 'g': group = rest.join(' '); if (use_split_groups && group && group !== 'off') { title = group; cur = null; } break;
      case 's': smooth = rest[0] !== '0' && rest[0] !== 'off'; break;
      case 'usemtl': mat = rest.join(' '); break;
      case 'f': {
        if (!cur) fresh();
        const parts = rest.map((p) => p.split('/'));
        let face = parts.map((p) => vert(p[0]));
        let keep = parts;
        // A corner that comes twice makes no face; what is left of it may.
        if (validate_meshes) { const ok = face.map((i, k) => face.indexOf(i) === k); if (ok.includes(false)) { keep = parts.filter((_, k) => ok[k]); face = face.filter((_, k) => ok[k]); } }
        if (face.length < 3) break;
        const { mesh } = cur;
        mesh.faces.push(face);
        mesh.uvs.push(keep.every((p) => p[1] && T[at(p[1], T)]) ? keep.map((p) => [...T[at(p[1], T)]]) : null);
        cur.normals.push(keep.every((p) => p[2] && N[at(p[2], N)]) ? keep.map((p) => v3.norm(N[at(p[2], N)])) : null);
        cur.smooth.push(smooth);
        let slot = mat === null ? -1 : cur.slots.indexOf(mat);
        if (mat !== null && slot < 0) { slot = cur.slots.length; cur.slots.push(mat); }
        mesh.faceMat.push(Math.max(0, slot));
        if (import_vertex_groups && group && group !== 'off') { if (!cur.groups.has(group)) cur.groups.set(group, {}); for (const i of face) cur.groups.get(group)[i] = 1; }
        break;
      }
      case 'l': { if (!cur) fresh(); const ids = rest.map((p) => vert(p.split('/')[0])); for (let i = 0; i + 1 < ids.length; i++) cur.mesh.loose.push([ids[i], ids[i + 1]]); break; }
      default:
    }
  }
  if (!objects.length && V.length) { fresh(); cur.mesh.verts = V; }
  const matrix = fromFile(forward_axis, up_axis, global_scale);
  const out = objects.filter((x) => x.mesh.verts.length).map((x) => {
    const { mesh } = x;
    // Vertices as the file has them, not as its faces come to them.
    const order = [...x.map].sort((a, b) => a[0] - b[0]).map(([, i]) => i);
    if (order.length === mesh.verts.length && order.some((i, k) => i !== k)) {
      const to = new Map(order.map((i, k) => [i, k]));
      const turn = (list) => list.map((i) => to.get(i));
      mesh.verts = order.map((i) => mesh.verts[i]);
      if (mesh.colors) mesh.colors = order.map((i) => mesh.colors[i]);
      mesh.faces = mesh.faces.map(turn);
      mesh.loose = mesh.loose.map(turn);
      for (const [n, w] of x.groups) x.groups.set(n, Object.fromEntries(Object.entries(w).map(([i, v]) => [to.get(Number(i)), v])));
    }
    if (!mesh.uvs.some(Boolean)) mesh.uvs = null;
    if (x.slots.length < 2) mesh.faceMat = null;
    const some = x.smooth.filter(Boolean).length;
    mesh.smooth = some > 0 && some === x.smooth.length;
    if (some && !mesh.smooth) mesh.faceSmooth = x.smooth;
    // Normals that only say what the faces say anyway are not kept.
    if (x.normals.length && x.normals.every(Boolean)) { const own = cornerNormalsOf(mesh); if (x.normals.some((list, f) => list.some((n, k) => v3.dist(n, own[f][k]) > 0.02))) mesh.cornerNormals = x.normals; }
    mesh.vgroups = [...x.groups].map(([n, w]) => ({ name: n, w }));
    return { name: x.name, mesh, materials: x.slots.map((s) => materials.get(s) ?? { name: s }), matrix: matrix.clone() };
  });
  if (clamp_size > 0 && out.length) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const x of out) for (const v of x.mesh.verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
    const size = Math.max(...hi.map((h, k) => h - lo[k]));
    if (size > clamp_size) for (const x of out) x.matrix = fromFile(forward_axis, up_axis, clamp_size / size);
  }
  return out;
}

// ─────────────── STL
export function writeSTL(parts, { ascii_format = false, forward_axis = 'Y', up_axis = 'Z', global_scale = 1, unit = 1 } = {}) {
  const tris = [];
  for (const { mesh } of placed(parts, { forward_axis, up_axis, global_scale, unit, normals: false })) {
    for (const face of mesh.faces) for (const t of triangulateFace(mesh, face)) { const [a, b, c] = t.map((k) => mesh.verts[face[k]]); tris.push([v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a))), a, b, c]); }
  }
  if (ascii_format) return new TextEncoder().encode(`solid \n${tris.map(([n, ...p]) => `facet normal ${n.map(num6).join(' ')}\n outer loop\n${p.map((v) => `  vertex ${v.map(num6).join(' ')}\n`).join('')} endloop\nendfacet\n`).join('')}endsolid \n`);
  const out = new Uint8Array(84 + tris.length * 50);
  const view = new DataView(out.buffer);
  out.set(new TextEncoder().encode('My3DBlender STL'));
  view.setUint32(80, tris.length, true);
  tris.forEach((t, i) => t.flat().forEach((x, k) => view.setFloat32(84 + i * 50 + k * 4, x, true)));
  return out;
}
/** What importSTL read, with the facets' own normals when they are asked for. */
export function finishSTL(part, bytes, { global_scale = 1, unit = 1, forward_axis = 'Y', up_axis = 'Z', use_facet_normal = false, use_mesh_validate = true } = {}) {
  const { mesh } = part;
  if (use_facet_normal) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const binary = data.length >= 84 && data.length === 84 + view.getUint32(80, true) * 50;
    const normals = binary ? mesh.faces.map((_, i) => [0, 4, 8].map((k) => view.getFloat32(84 + i * 50 + k, true))) : [...new TextDecoder().decode(data).matchAll(/normal\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => m.slice(1, 4).map(Number));
    if (normals.length === mesh.faces.length) mesh.cornerNormals = mesh.faces.map((face, f) => { const n = v3.len(normals[f]) > 1e-9 ? v3.norm(normals[f]) : faceNormal(mesh, face); return face.map(() => [...n]); });
  }
  if (use_mesh_validate) {
    const seen = new Set();
    const keep = mesh.faces.map((f) => { const key = [...f].sort((a, b) => a - b).join(); const ok = new Set(f).size === f.length && !seen.has(key); seen.add(key); return ok; });
    if (keep.includes(false)) { mesh.faces = mesh.faces.filter((_, f) => keep[f]); if (mesh.cornerNormals) mesh.cornerNormals = mesh.cornerNormals.filter((_, f) => keep[f]); }
  }
  return { name: part.name, mesh, materials: [], matrix: fromFile(forward_axis, up_axis, global_scale * unit) };
}

// ─────────────── PLY
const WIDE = { float: 4, uchar: 1 };
const numbers = (mesh) => Object.entries(mesh.attributes ?? {}).map(([k, a]) => [k, Array.isArray(a) ? a : a?.values]).filter(([, a]) => Array.isArray(a) && a.length === mesh.verts.length && typeof a[0] === 'number');
export function writePLY(parts, o = {}) {
  const { forward_axis = 'Y', up_axis = 'Z', global_scale = 1, export_uv = true, export_normals = false, export_colors = 'SRGB', export_attributes = true, export_triangulated_mesh = false, ascii_format = false } = o;
  const list = placed(parts, { forward_axis, up_axis, global_scale, triangulate: export_triangulated_mesh, normals: export_normals });
  const uvs = export_uv && list.some((x) => x.mesh.uvs?.some(Boolean));
  const colors = export_colors !== 'NONE' && list.some((x) => x.mesh.colors);
  const own = export_attributes ? [...new Set(list.flatMap((x) => numbers(x.mesh).map(([k]) => k)))] : [];
  const props = [['x', 'float'], ['y', 'float'], ['z', 'float'], ...(export_normals ? [['nx', 'float'], ['ny', 'float'], ['nz', 'float']] : []), ...(colors ? ['red', 'green', 'blue', 'alpha'].map((n) => [n, 'uchar']) : []), ...(uvs ? [['s', 'float'], ['t', 'float']] : []), ...own.map((n) => [n.replace(/\s/g, '_'), 'float'])];
  const [rows, faces, edges] = [[], [], []];
  for (const { mesh } of list) {
    // A vertex whose corners have different places on the map is written once for each.
    const [known, first] = [new Map(), new Map()];
    const vn = export_normals ? mesh.vertex : null;
    const mine = new Map(numbers(mesh));
    const add = (i, uv) => {
      const key = uvs && uv ? `${i}|${uv.map(num6).join(' ')}` : `${i}|`;
      if (!known.has(key)) {
        known.set(key, rows.length);
        if (!first.has(i)) first.set(i, rows.length);
        const c = mesh.colors?.[i] ?? [0, 0, 0, 0];
        rows.push([...mesh.verts[i], ...(vn ? vn[i] : []), ...(colors ? [...c.slice(0, 3).map((x) => Math.trunc(Math.min(1, Math.max(0, export_colors === 'SRGB' ? toSrgb(x) : x)) * 255 + 1e-5)), Math.trunc((c[3] ?? 1) * 255 + 1e-5)] : []), ...(uvs ? uv ?? [0, 0] : []), ...own.map((n) => mine.get(n)?.[i] ?? 0)]);
      }
      return known.get(key);
    };
    if (!uvs) mesh.verts.forEach((_, i) => add(i, null));
    mesh.faces.forEach((face, f) => faces.push(face.map((i, k) => add(i, mesh.uvs?.[f]?.[k]))));
    mesh.verts.forEach((_, i) => { if (!first.has(i)) add(i, null); });
    for (const [a, b] of mesh.loose ?? []) edges.push([first.get(a), first.get(b)]);
  }
  const head = ['ply', `format ${ascii_format ? 'ascii' : 'binary_little_endian'} 1.0`, 'comment My3DBlender', `element vertex ${rows.length}`, ...props.map(([n, type]) => `property ${type} ${n}`), ...(faces.length ? [`element face ${faces.length}`, 'property list uchar uint vertex_indices'] : []), ...(edges.length ? [`element edge ${edges.length}`, 'property int vertex1', 'property int vertex2'] : []), 'end_header', ''].join('\n');
  if (ascii_format) return new TextEncoder().encode(`${head}${[...rows.map((r) => r.map((x, i) => (props[i][1] === 'uchar' ? x : String(Number(x.toPrecision(7))))).join(' ')), ...faces.map((f) => `${f.length} ${f.join(' ')}`), ...edges.map((e) => e.join(' '))].join('\n')}\n`);
  const start = new TextEncoder().encode(head);
  const wide = props.reduce((n, [, type]) => n + WIDE[type], 0);
  const out = new Uint8Array(start.length + rows.length * wide + faces.reduce((n, f) => n + 1 + f.length * 4, 0) + edges.length * 8);
  out.set(start);
  const view = new DataView(out.buffer);
  let at = start.length;
  for (const r of rows) r.forEach((x, i) => { if (props[i][1] === 'uchar') view.setUint8(at, x); else view.setFloat32(at, x, true); at += WIDE[props[i][1]]; });
  for (const f of faces) { view.setUint8(at, f.length); at += 1; for (const i of f) { view.setUint32(at, i, true); at += 4; } }
  for (const e of edges) for (const i of e) { view.setInt32(at, i, true); at += 4; }
  return out;
}

const KIND = { char: ['Int8', 1], int8: ['Int8', 1], uchar: ['Uint8', 1], uint8: ['Uint8', 1], short: ['Int16', 2], int16: ['Int16', 2], ushort: ['Uint16', 2], uint16: ['Uint16', 2], int: ['Int32', 4], int32: ['Int32', 4], uint: ['Uint32', 4], uint32: ['Uint32', 4], float: ['Float32', 4], float32: ['Float32', 4], double: ['Float64', 8], float64: ['Float64', 8] };
const PLAIN = ['x', 'y', 'z', 'nx', 'ny', 'nz', 'red', 'green', 'blue', 'alpha'];
/** Reads a PLY file of any kind: places, normals, colours, map, faces, edges, strips of triangles and whatever other numbers its vertices have. */
export function readPLY(bytes, { name = 'PLY', global_scale = 1, unit = 1, forward_axis = 'Y', up_axis = 'Z', merge_verts = false, import_colors = 'SRGB', import_attributes = true } = {}) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const text = new TextDecoder('latin1').decode(data.subarray(0, Math.min(data.length, 65536)));
  const end = text.indexOf('end_header');
  if (!text.startsWith('ply') || end < 0) throw new Error('Not a PLY file');
  const from = end + text.slice(end).indexOf('\n') + 1;
  const elements = [];
  for (const line of text.slice(0, end).split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === 'element') elements.push({ name: p[1], count: Number(p[2]), props: [] });
    else if (p[0] === 'property') elements.at(-1).props.push(p[1] === 'list' ? { name: p[4], list: p[2], type: p[3] } : { name: p[2], type: p[1] });
  }
  let read;
  if (/format ascii/.test(text)) {
    const words = new TextDecoder().decode(data.subarray(from)).split(/\s+/).filter(Boolean);
    let i = 0;
    read = () => { if (i >= words.length) throw new Error('The file ends too early'); return Number(words[i++]); };
  } else {
    const little = /binary_little/.test(text);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let at = from;
    read = (type) => { const [k, n] = KIND[type]; const v = view[`get${k}`](at, little); at += n; return v; };
  }
  const mesh = createMesh();
  let [normals, uv] = [null, null];
  for (const e of elements) {
    const has = (n) => e.props.some((p) => p.name === n);
    const pair = [['s', 't'], ['u', 'v'], ['texture_u', 'texture_v']].find((x) => x.every(has));
    const more = e.name === 'vertex' && import_attributes ? e.props.filter((p) => !p.list && !PLAIN.includes(p.name) && !pair?.includes(p.name)) : [];
    if (e.name === 'vertex') { if (has('nx')) normals = []; if (pair) uv = []; if (has('red') && import_colors !== 'NONE') mesh.colors = []; for (const p of more) (mesh.attributes ??= {})[p.name] = []; }
    const whole = /^u?(char|int8)$/.test(e.props.find((p) => p.name === 'red')?.type ?? '');
    for (let i = 0; i < e.count; i++) {
      const row = {};
      for (const p of e.props) { if (!p.list) row[p.name] = read(p.type); else { const n = read(p.list); const list = []; for (let k = 0; k < n; k++) list.push(read(p.type)); row[p.name] = list; } }
      const ids = row.vertex_indices ?? row.vertex_index ?? [];
      if (e.name === 'vertex') {
        mesh.verts.push([row.x, row.y, row.z]);
        normals?.push([row.nx, row.ny, row.nz]);
        if (pair) uv.push([row[pair[0]], row[pair[1]]]);
        if (mesh.colors) mesh.colors.push([row.red, row.green, row.blue].map((c) => { const x = whole ? c / 255 : c; return import_colors === 'SRGB' ? toLinear(x) : x; }));
        for (const p of more) mesh.attributes[p.name].push(row[p.name]);
      } else if (e.name === 'face') { if (ids.length > 2) mesh.faces.push(ids); } else if (e.name === 'edge') mesh.loose.push([row.vertex1, row.vertex2]);
      else if (e.name === 'tristrips') { let run = []; for (const v of ids) { if (v < 0) { run = []; continue; } run.push(v); const n = run.length; if (n > 2) mesh.faces.push(n % 2 ? run.slice(-3) : [run[n - 2], run[n - 3], run[n - 1]]); } }
    }
  }
  if (uv) mesh.uvs = mesh.faces.map((f) => f.map((i) => [...uv[i]]));
  if (normals) { mesh.smooth = true; mesh.cornerNormals = mesh.faces.map((f) => f.map((i) => v3.norm(normals[i]))); }
  if (merge_verts) { delete mesh.cornerNormals; mergeByDistance(mesh, 0.0001, true); }
  return { name, mesh, materials: [], matrix: fromFile(forward_axis, up_axis, global_scale * unit) };
}
