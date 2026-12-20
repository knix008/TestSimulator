// Meshes as primitives of a glTF file: a vertex for every different corner, coordinates, colours, tangents, weights of joints, morph targets, and Draco when asked.
import { attributeReader, renderColorName } from './attributes.js';
import { encodeDraco } from './dracowrite.js';
import { faceNormal, hasMarks, splitNormals, triangulateFace, v3, vertexNormals } from './mesh.js';
import { basisNameOf } from './shapekeys.js';
import { renderedUVName, uvMapsOf, uvsOf } from './uvmaps.js';

const COLOR = /COLOR$/;
/** (face, corner, vertex) → the normal there, as the mesh is shaded. `bare`: without normals given by hand, which belong to the shape they were given for. */
export function normalsOf(mesh, bare = false) {
  const corners = (!bare && mesh.cornerNormals) || (mesh.faceSmooth || (mesh.smooth && hasMarks(mesh, 'sharp')) ? splitNormals(mesh) : null);
  const round = mesh.smooth && !corners ? vertexNormals(mesh) : null;
  const flat = mesh.faces.map((f) => (round ? null : faceNormal(mesh, f)));
  return (f, c, v) => corners?.[f]?.[c] ?? (round ? round[v] : flat[f]);
}
/** The maps of a mesh in the order a file has them: the one renders use comes first. */
export const mapsInOrder = (mesh) => { const first = renderedUVName(mesh); return first ? [first, ...uvMapsOf(mesh).filter((n) => n !== first)] : []; };
export const colorNames = (mesh) => [...(mesh.colors ? [mesh.colorName ?? 'Color'] : []), ...Object.entries(mesh.attributes ?? {}).filter(([, a]) => COLOR.test(a?.type ?? '')).map(([n]) => n)];

/**
 * Writes the primitives of a mesh. `set`: the exporter's settings; `material(slot, uvNames)` → { index, colors, mappings } of a slot; `turn`: (x, y, z) into the file's axes;
 * `skin`: { names, still } when bones hold it, `still` being the joint of what none of them holds; `keys`: the shape keys that go along. Returns { primitives, names } or null when there is nothing in it.
 */
export function writeMesh(out, mesh, { set, material, turn, skin = null, keys = [] }) {
  const maps = set.export_texcoords ? mapsInOrder(mesh) : [];
  const uvs = maps.map((name) => uvsOf(mesh, name));
  const normal = set.export_normals || set.export_tangents ? normalsOf(mesh) : null;
  const tangent = set.export_tangents && uvs[0] ? tangentsOf(mesh, uvs[0], normal) : null;
  const slots = new Map();
  mesh.faces.forEach((_, f) => { const s = mesh.faceMat?.[f] ?? 0; if (!slots.has(s)) slots.set(s, []); slots.get(s).push(f); });
  const order = [...slots.keys()].sort((a, b) => a - b);
  const used = new Map(order.map((s) => [s, material(s, maps)]));
  const colored = colorsOf(mesh, set, [...used.values()]);
  const named = !set.export_attributes ? [] : Object.entries(mesh.attributes ?? {}).filter(([n, a]) => n.startsWith('_') && ['POINT', 'CORNER', undefined].includes(a.domain) && typeof (a.values ?? a)[0] !== 'string').map(([name, a]) => {
    const read = attributeReader(mesh, name);
    const one = (a.values ?? a)[0];
    const per = Array.isArray(one) || ArrayBuffer.isView(one) ? one.length : 1;
    return per > 4 ? null : { name: name.toUpperCase(), per, read: (f, c, v) => { const x = read(f, c, v); return per === 1 ? [Number(x) || 0] : [...x]; } };
  }).filter(Boolean);
  const groups = skin ? groupsOf(mesh, skin, set) : null;
  const shapes = keys.map((key) => {
    const below = mesh.shapeKeys.find((k) => k.name === key.relative && k !== key);
    const base = key.relative && key.relative !== basisNameOf(mesh) && below ? below.verts : mesh.verts;
    const move = mesh.verts.map((p, v) => { const [a, b] = [base[v] ?? p, key.verts[v] ?? p]; return [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; });
    const bent = { ...mesh, verts: mesh.verts.map((p, v) => v3.add(p, move[v])) };
    const [was, now] = [normalsOf(mesh, true), normalsOf(bent, true)];
    const [from, to] = tangent && set.export_morph_tangent ? [tangentsOf(mesh, uvs[0], was), tangentsOf(bent, uvs[0], now)] : [];
    return { move, ...(set.export_morph_normal && set.export_normals ? { normal: (f, c, v) => v3.sub(now(f, c, v), was(f, c, v)) } : {}), ...(to ? { tangent: (f, c) => v3.sub(to[f][c], from[f][c]) } : {}) };
  });

  // Every different corner is a vertex: the place, and whatever the corner says of itself, compared as it will be written.
  const width = (normal ? 3 : 0) + (tangent ? 4 : 0) + uvs.length * 2 + colored.length * 4 + named.reduce((n, a) => n + a.per, 0) + shapes.reduce((n, s) => n + (s.normal ? 3 : 0) + (s.tangent ? 3 : 0), 0);
  const row = new Float32Array(width);
  const pool = () => ({ from: [], rows: [], first: new Int32Array(mesh.verts.length).fill(-1), next: [] });
  const corner = (p, f, c) => {
    const v = mesh.faces[f][c];
    let k = 0;
    const three = (x) => { const t = turn(x[0], x[1], x[2]); row[k++] = t[0]; row[k++] = t[1]; row[k++] = t[2]; };
    if (normal) { const n = normal(f, c, v); three(Math.abs(v3.dot(n, n) - 1) < 1e-6 ? n : v3.norm(n)); }
    if (tangent) { three(tangent[f][c]); row[k++] = tangent[f][c][3]; }
    for (const uv of uvs) { const x = uv?.[f]?.[c]; row[k++] = x ? x[0] : 0; row[k++] = x ? 1 - x[1] : 1; }
    for (const read of colored) { const x = read(f, c, v); for (let n = 0; n < 4; n++) row[k++] = Math.round(Math.max(0, Math.min(1, x[n] ?? 1)) * 65535); }
    for (const a of named) for (const x of a.read(f, c, v)) row[k++] = x;
    for (const s of shapes) for (const part of [s.normal, s.tangent]) if (part) three(part(f, c, v).map((x) => (Math.abs(x) < 1e-6 ? 0 : x)));
    for (let i = p.first[v]; i >= 0; i = p.next[i]) { let same = true; for (let n = 0, at = i * width; n < width && same; n++) same = p.rows[at + n] === row[n]; if (same) return i; }
    const i = p.from.length;
    p.from.push(v);
    for (let n = 0; n < width; n++) p.rows.push(row[n]);
    p.next.push(p.first[v]);
    p.first[v] = i;
    return i;
  };
  const places = (verts, of, small = 0) => { const list = new Float32Array(verts.length * 3); verts.forEach((v, i) => { const t = turn(...of[v]); for (let n = 0; n < 3; n++) list[i * 3 + n] = Math.abs(t[n]) < small ? 0 : t[n]; }); return list; };
  const held = (verts) => {
    const made = [];
    for (let g = 0; groups && g < groups.sets; g++) {
      const [joints, weights] = [new (skin.names.length < 256 ? Uint8Array : Uint16Array)(verts.length * 4), new Float32Array(verts.length * 4)];
      verts.forEach((v, i) => { for (let n = 0; n < 4; n++) { const x = groups.of[v][g * 4 + n]; if (x) [joints[i * 4 + n], weights[i * 4 + n]] = x; } });
      made.push({ name: `JOINTS_${g}`, type: 'VEC4', list: joints, role: 4, bits: 0 }, { name: `WEIGHTS_${g}`, type: 'VEC4', list: weights, role: 4, bits: set.export_draco_generic_quantization });
    }
    return made;
  };
  const lists = (p) => {
    const count = p.from.length;
    const made = [{ name: 'POSITION', type: 'VEC3', list: places(p.from, mesh.verts), role: 0, bits: set.export_draco_position_quantization }];
    let at = 0;
    const take = (per, List = Float32Array) => { const list = new List(count * per); for (let i = 0; i < count; i++) for (let n = 0; n < per; n++) list[i * per + n] = p.rows[i * width + at + n]; at += per; return list; };
    if (normal) { const list = take(3); if (set.export_normals) made.push({ name: 'NORMAL', type: 'VEC3', list, role: 1, bits: set.export_draco_normal_quantization }); }
    if (tangent) made.push({ name: 'TANGENT', type: 'VEC4', list: take(4), role: 4, bits: set.export_draco_generic_quantization });
    uvs.forEach((_, n) => made.push({ name: `TEXCOORD_${n}`, type: 'VEC2', list: take(2), role: 3, bits: set.export_draco_texcoord_quantization }));
    colored.forEach((_, n) => made.push({ name: `COLOR_${n}`, type: 'VEC4', list: take(4, Uint16Array), normalized: true, role: 2, bits: set.export_draco_color_quantization }));
    named.forEach((a) => made.push({ name: a.name, type: ['SCALAR', 'VEC2', 'VEC3', 'VEC4'][a.per - 1], list: take(a.per), role: 4, bits: set.export_draco_generic_quantization }));
    made.push(...held(p.from));
    return { made, targets: shapes.map((s) => ({ POSITION: places(p.from, s.move, 1e-7), ...(s.normal ? { NORMAL: take(3) } : {}), ...(s.tangent ? { TANGENT: take(3) } : {}) })), count };
  };
  const sparse = set.export_try_omit_sparse_sk ? 'omit' : set.export_try_sparse_sk ? 'try' : null;
  const put = ({ made, targets }, rows = null) => ({
    attributes: Object.fromEntries(made.map((m) => [m.name, out.accessor(m.list, m.type, { kind: 'vertices', normalized: m.normalized, bounds: m.name === 'POSITION', bare: Boolean(rows) })])),
    ...(targets.length ? { targets: targets.map((t) => Object.fromEntries(Object.entries(t).map(([name, list]) => [name, out.accessor(rows ? inOrder(list, rows) : list, 'VEC3', { kind: 'vertices', bounds: name === 'POSITION', sparse })]))) } : {}),
  });
  const corners = (list, count, bare = false) => out.accessor(count < 65536 ? Uint16Array.from(list) : Uint32Array.from(list), 'SCALAR', { kind: 'corners', bare });
  const withMaterial = (s) => { const m = used.get(s) ?? material(s, maps); return { ...(m.index != null ? { material: m.index } : {}), ...(m.mappings ? { extensions: { KHR_materials_variants: { mappings: m.mappings } } } : {}) }; };

  const primitives = [];
  const one = set.export_shared_accessors && !set.export_draco_mesh_compression_enable ? pool() : null;
  const indexed = order.map((s) => {
    const p = one ?? pool();
    const list = [];
    for (const f of slots.get(s)) for (const t of triangulateFace(mesh, mesh.faces[f])) for (const c of t) list.push(corner(p, f, c));
    return [s, p, list];
  });
  const all = one?.from.length ? lists(one) : null;
  const shared = all ? put(all) : null;
  for (const [s, p, list] of indexed) {
    if (!list.length) continue;
    const here = all ?? lists(p);
    const primitive = { ...withMaterial(s) };
    if (set.export_draco_mesh_compression_enable) {
      const packed = encodeDraco({ indices: list, attributes: here.made.map((m, id) => ({ role: m.role, id, components: m.list.length / here.count, values: m.list, bits: m.bits, normalized: m.normalized })) }, Math.min(6, set.export_draco_mesh_compression_level));
      Object.assign(primitive, put(here, packed.rows), { indices: corners(list, here.count, true), mode: 4 });
      primitive.extensions = { ...primitive.extensions, KHR_draco_mesh_compression: { bufferView: out.view(packed), attributes: Object.fromEntries(here.made.map((m, id) => [m.name, id])) } };
      out.use('KHR_draco_mesh_compression', true);
    } else Object.assign(primitive, shared ?? put(here), { indices: corners(list, here.count), mode: 4 });
    primitives.push(primitive);
  }

  // Edges and points of no face, in the first material.
  const bare = (verts) => put({ made: [{ name: 'POSITION', type: 'VEC3', list: places(verts, mesh.verts) }, ...held(verts)], targets: shapes.map((s) => ({ POSITION: places(verts, s.move) })) });
  const loose = mesh.loose ?? [];
  if (set.use_mesh_edges && loose.length) {
    const verts = [...new Set(loose.flat())];
    const to = new Map(verts.map((v, i) => [v, i]));
    primitives.push({ ...withMaterial(0), ...bare(verts), indices: corners(loose.flatMap(([a, b]) => [to.get(a), to.get(b)]), verts.length), mode: 1 });
  }
  if (set.use_mesh_vertices) {
    const taken = new Uint8Array(mesh.verts.length);
    for (const f of [...mesh.faces, ...loose]) for (const v of f) taken[v] = 1;
    const verts = [];
    taken.forEach((t, v) => { if (!t) verts.push(v); });
    if (verts.length) primitives.push({ ...withMaterial(0), ...bare(verts), mode: 0 });
  }
  return primitives.length ? { primitives, names: keys.map((k) => k.name) } : null;
}

const inOrder = (list, rows) => { const to = new Float32Array(list.length); rows.forEach((r, i) => to.set(list.subarray(r * 3, r * 3 + 3), i * 3)); return to; };

/** Which colours go along, as (face, corner, vertex) → [r, g, b, a]. */
function colorsOf(mesh, set, materials) {
  const names = colorNames(mesh);
  if (set.export_vertex_color === 'NONE' || !names.length) return [];
  const active = renderColorName(mesh);
  let first = null;
  if (set.export_vertex_color === 'ACTIVE') first = active;
  else if (set.export_vertex_color === 'NAME') first = names.includes(set.export_vertex_color_name) ? set.export_vertex_color_name : null;
  else {
    first = materials.flatMap((m) => m.colors ?? []).map((n) => n || active).find((n) => names.includes(n)) ?? null;
    if (!first && set.export_active_vertex_color_when_no_material && !materials.some((m) => m.index != null)) first = active;
  }
  const reads = [...(first ? [first] : []), ...(set.export_all_vertex_colors ? names.filter((n) => n !== first) : [])].map((n) => { const read = attributeReader(mesh, n); return (f, c, v) => read(f, c, v) ?? [1, 1, 1, 1]; });
  // The first is what viewers multiply the surface with: white when nothing of the surface asks for colours.
  return reads.length && !first ? [() => [1, 1, 1, 1], ...reads] : reads;
}

/** For every vertex its joints and how much each holds, the strongest first; they add up to one. */
function groupsOf(mesh, { names, still }, set) {
  const at = new Map(names.map((n, i) => [n, i]));
  const of = mesh.verts.map(() => []);
  for (const g of mesh.vgroups ?? []) { const j = at.get(g.name); if (j != null) for (const [v, w] of Object.entries(g.w)) if (w > 0 && of[v]) of[v].push([j, w]); }
  const most = set.export_all_influences ? Infinity : Math.max(1, set.export_influence_nb);
  let sets = 1;
  for (const list of of) {
    list.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (list.length > most) list.length = most;
    const sum = list.reduce((s, x) => s + x[1], 0);
    if (sum > 0) for (const x of list) x[1] /= sum; else list.push([still ?? 0, 1]);
    sets = Math.max(sets, Math.ceil(list.length / 4));
  }
  return { of, sets };
}

/** Tangents at corners, [x, y, z, side]: the way a map's u goes, gathered over the faces that meet smoothly and lie the same way on the map. */
export function tangentsOf(mesh, uvs, normal) {
  const sums = new Map();
  const faces = mesh.faces.map((f, k) => {
    const uv = uvs[k];
    let [t, side] = [[0, 0, 0], 0];
    if (uv) for (let i = 1; i + 1 < f.length; i++) {
      const [a, b, c] = [mesh.verts[f[0]], mesh.verts[f[i]], mesh.verts[f[i + 1]]];
      const [p, q] = [v3.sub(b, a), v3.sub(c, a)];
      const [u1, w1, u2, w2] = [uv[i][0] - uv[0][0], uv[i][1] - uv[0][1], uv[i + 1][0] - uv[0][0], uv[i + 1][1] - uv[0][1]];
      const area = u1 * w2 - u2 * w1;
      side += area;
      t = v3.add(t, v3.mul(v3.sub(v3.mul(p, w2), v3.mul(q, w1)), Math.sign(area)));
    }
    return { t: v3.len(t) > 1e-20 ? v3.norm(t) : null, side: side < 0 ? -1 : 1 };
  });
  const keyOf = (f, c) => { const v = mesh.faces[f][c]; const n = normal(f, c, v); return `${v}|${faces[f].side}|${n.map((x) => Math.round(x * 1e4)).join()}|${(uvs[f]?.[c] ?? [0, 0]).map((x) => Math.round(x * 1e5)).join()}`; };
  const flat = (t, n) => v3.sub(t, v3.mul(n, v3.dot(t, n)));
  mesh.faces.forEach((f, k) => f.forEach((v, c) => {
    if (!faces[k].t) return;
    const [a, b] = [v3.sub(mesh.verts[f[(c + f.length - 1) % f.length]], mesh.verts[v]), v3.sub(mesh.verts[f[(c + 1) % f.length]], mesh.verts[v])];
    const angle = Math.atan2(v3.len(v3.cross(a, b)), v3.dot(a, b));
    const on = flat(faces[k].t, normal(k, c, v));
    const key = keyOf(k, c);
    if (v3.len(on) > 1e-9) sums.set(key, v3.add(sums.get(key) ?? [0, 0, 0], v3.mul(v3.norm(on), angle)));
  }));
  return mesh.faces.map((f, k) => f.map((v, c) => {
    const n = normal(k, c, v);
    let t = sums.get(keyOf(k, c));
    if (!t || v3.len(t) < 1e-9) t = v3.cross(Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], n);
    return [...v3.norm(t), faces[k].side];
  }));
}
