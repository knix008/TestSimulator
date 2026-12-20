// A mesh of a glTF file, all its primitives, as one mesh here: corners with their own normals, coordinates and colours; weights, morph targets, loose edges and points.
import { primitiveShapes, readPrimitive } from './gltffile.js';
import { createMesh, v3 } from './mesh.js';
import { freeName } from './opprops.js';

const vecZ = (v) => [v[0], -v[2] || 0, v[1]];
const numbered = (name, n) => (n ? `${name}.${String(n).padStart(3, '0')}` : name);
const countOf = (has, name) => { let n = 0; while (has[`${name}_${n}`]) n++; return n; };

/**
 * `set`: import_shading, merge_vertices, import_merge_material_slots. `material(index, coloured)` gives a material, `variantNames` the names of the file's
 * variants, `bind` (gltfskin.js) how a skin puts the vertices. Returns { mesh, materials: [id per slot], variants: [{ name: id } per slot] }.
 */
export function buildMesh(file, node, { set, material, variantNames, bind }) {
  const { json, read } = file;
  const source = json.meshes[node.mesh];
  const mesh = createMesh();
  const [normals, joints, weights] = [[], [], []];
  const [faceMat, flat, corner, start] = [[], [], [], []]; // per face: its slot, whether it has no normals, the numbers of its primitive, where those begin
  const [materials, variants] = [[], []];
  const targets = Array.from({ length: Math.max(0, ...source.primitives.map((p) => p.targets?.length ?? 0)) }, () => []);
  const blocks = new Map();
  const extra = new Map();
  const wantedPoints = [];
  for (const prim of source.primitives) {
    if (prim.attributes?.POSITION == null) continue;
    // Primitives that use the same numbers share their vertices.
    const packed = prim.extensions?.KHR_draco_mesh_compression;
    const key = JSON.stringify([prim.attributes, prim.targets ?? 0, packed ?? 0]);
    let block = blocks.get(key);
    const { sets: has, indices } = block && packed ? block : readPrimitive(file, prim);
    if (!block) {
      const pos = has.POSITION.values;
      const base = mesh.verts.length;
      block = { base, sets: has, indices, count: pos.length / 3 };
      blocks.set(key, block);
      for (let i = 0; i < pos.length; i += 3) mesh.verts.push([pos[i], pos[i + 1], pos[i + 2]]);
      if (has.NORMAL) { const n = has.NORMAL.values; for (let i = 0; i < n.length; i += 3) normals[base + i / 3] = [n[i], n[i + 1], n[i + 2]]; }
      for (let n = 0; has[`JOINTS_${n}`] && has[`WEIGHTS_${n}`]; n++) {
        const [j, w] = [has[`JOINTS_${n}`].values, has[`WEIGHTS_${n}`].values];
        for (let i = 0; i < block.count; i++) { (joints[base + i] ??= []).push(...j.subarray(i * 4, i * 4 + 4)); (weights[base + i] ??= []).push(...w.subarray(i * 4, i * 4 + 4)); }
      }
      (prim.targets ?? []).forEach((t, n) => { if (t.POSITION == null) return; const d = read(t.POSITION); for (let i = 0; i < d.length; i += 3) targets[n][base + i / 3] = [d[i], d[i + 1], d[i + 2]]; });
      for (const name of Object.keys(has)) if (name.startsWith('_')) { const old = extra.get(name); extra.set(name, { per: has[name].per, float: has[name].float || Boolean(old?.float) }); }
    }
    const { base } = block;
    const coloured = has.COLOR_0 != null;
    const id = prim.material != null || coloured ? material(prim.material ?? null, coloured).id : null;
    const choices = {};
    for (const m of prim.extensions?.KHR_materials_variants?.mappings ?? []) for (const v of m.variants ?? []) if (variantNames[v] != null) choices[variantNames[v]] = material(m.material, coloured).id;
    let slot = set.import_merge_material_slots ? materials.findIndex((x, n) => x === id && JSON.stringify(variants[n]) === JSON.stringify(choices)) : -1;
    if (slot < 0) { slot = materials.length; materials.push(id); variants.push(choices); }
    const { tris, lines, points } = primitiveShapes(prim.mode ?? 4, indices, block.count);
    for (const t of tris) { mesh.faces.push([t[0] + base, t[1] + base, t[2] + base]); faceMat.push(slot); corner.push(has); flat.push(!has.NORMAL); start.push(base); }
    for (const [a, b] of lines) mesh.loose.push([a + base, b + base]);
    for (const p of points) wantedPoints.push(p + base);
  }
  if (materials.every((id) => id == null)) { materials.length = 0; variants.length = 0; }
  const all = [...blocks.values()];

  // Corners: coordinates and colours belong to them, not to vertices.
  const atCorners = (name, make, none) => mesh.faces.map((f, k) => { const s = corner[k][name]; return f.map((v) => (s ? make(s, (v - start[k]) * s.per) : none)); });
  let layers = Array.from({ length: Math.max(0, ...all.map((b) => countOf(b.sets, 'TEXCOORD'))) }, (_, n) => atCorners(`TEXCOORD_${n}`, (s, at) => [s.values[at], 1 - s.values[at + 1]], [0, 0]));
  let colors = Array.from({ length: Math.max(0, ...all.map((b) => countOf(b.sets, 'COLOR'))) }, (_, n) => atCorners(`COLOR_${n}`, (s, at) => [s.values[at], s.values[at + 1], s.values[at + 2], s.per > 3 ? s.values[at + 3] : 1], [1, 1, 1, 1]));
  const rows = [...extra].map(([name, { per, float }]) => {
    const values = [];
    for (const b of all) for (let i = 0; i < b.count; i++) { const s = b.sets[name]; values[b.base + i] = per === 1 ? s?.values[i] ?? 0 : Array.from({ length: per }, (_, c) => s?.values[i * per + c] ?? 0); }
    return { name, values, type: per === 1 ? (float ? 'FLOAT' : 'INT') : per === 2 ? 'FLOAT2' : per === 3 ? 'FLOAT_VECTOR' : 'FLOAT_COLOR' };
  });

  if (bind && joints.length) {
    const m = bind.matrices.map((x) => x.elements);
    const carried = (v, k, move) => {
      if (!joints[k]) return v;
      const out = [0, 0, 0];
      let sum = 0;
      for (let n = 0; n < joints[k].length; n++) {
        const [w, e] = [weights[k][n], m[joints[k][n]]];
        if (!(w > 0) || !e) continue;
        sum += w;
        for (let c = 0; c < 3; c++) out[c] += w * (e[c] * v[0] + e[4 + c] * v[1] + e[8 + c] * v[2] + move * e[12 + c]);
      }
      return sum > 0 ? (Math.abs(sum - 1) > 1e-6 ? out.map((x) => x / sum) : out) : v;
    };
    for (let k = 0; k < mesh.verts.length; k++) {
      mesh.verts[k] = carried(mesh.verts[k], k, 1);
      if (normals[k]) normals[k] = v3.norm(carried(normals[k], k, 0));
      for (const t of targets) if (t[k]) t[k] = carried(t[k], k, 0);
    }
  }

  // Vertices nothing uses stay out; the same one written twice becomes one when asked.
  const wanted = new Uint8Array(mesh.verts.length);
  for (const f of mesh.faces) for (const v of f) wanted[v] = 1;
  for (const [a, b] of mesh.loose) { wanted[a] = 1; wanted[b] = 1; }
  for (const p of wantedPoints) wanted[p] = 1;
  const to = new Int32Array(mesh.verts.length).fill(-1);
  const from = [];
  const held = new Map();
  for (let v = 0; v < mesh.verts.length; v++) {
    if (!wanted[v]) continue;
    if (set.merge_vertices) {
      const key = JSON.stringify([mesh.verts[v].map((x) => Math.fround(x) || 0), joints[v], weights[v], targets.map((t) => t[v]), rows.map((r) => r.values[v])]);
      const like = held.get(key) ?? held.set(key, []).get(key);
      const twin = like.find((k) => !normals[v] === !normals[from[k]] && (!normals[v] || v3.dist(normals[v], normals[from[k]]) < 1e-4));
      if (twin !== undefined) { to[v] = twin; continue; }
      like.push(from.length);
    }
    to[v] = from.length;
    from.push(v);
  }
  const own = set.import_shading === 'NORMALS' && normals.length > 0;
  let cornerNormals = own ? mesh.faces.map((f) => f.map((v) => vecZ(normals[v] ?? [0, 0, 0]))) : null;
  mesh.faces = mesh.faces.map((f) => f.map((v) => to[v]));
  mesh.loose = mesh.loose.map(([a, b]) => [to[a], to[b]]).filter(([a, b]) => a !== b);
  const places = from.map((v) => mesh.verts[v]);
  mesh.verts = places.map(vecZ);
  if (set.merge_vertices) {
    const ok = mesh.faces.map((f) => f[0] !== f[1] && f[1] !== f[2] && f[0] !== f[2]);
    const only = (list) => list.filter((_, k) => ok[k]);
    if (ok.includes(false)) {
      for (const list of [faceMat, flat]) list.splice(0, list.length, ...only(list));
      [layers, colors] = [layers.map(only), colors.map(only)];
      if (cornerNormals) cornerNormals = only(cornerNormals);
      mesh.faces = only(mesh.faces);
    }
  }
  if (layers.length) {
    [mesh.uvs] = layers;
    if (layers.length > 1) { mesh.uvLayers = layers.map((uv, n) => ({ name: numbered('UVMap', n), uvs: n ? uv : null })); mesh.uvActive = 0; }
  }
  colors.forEach((list, n) => { (mesh.attributes ??= {})[numbered('Color', n)] = { domain: 'CORNER', type: 'BYTE_COLOR', values: list.flat() }; if (!n) mesh.activeColor = 'Color'; });
  for (const { name, values, type } of rows) (mesh.attributes ??= {})[name] = { domain: 'POINT', type, values: from.map((v) => values[v]) };
  if (faceMat.some(Boolean)) mesh.faceMat = faceMat;

  // Smooth where a corner's normal is not the face's own.
  if (set.import_shading === 'SMOOTH') mesh.smooth = mesh.faces.length > 0;
  else if (cornerNormals) {
    const round = mesh.faces.map((f, k) => {
      if (flat[k]) return false;
      const [a, b, c] = f.map((v) => mesh.verts[v]);
      const n = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
      return cornerNormals[k].some((x) => v3.dot(n, x) <= 0.9999999);
    });
    mesh.smooth = round.includes(true);
    if (mesh.smooth) {
      if (round.includes(false)) mesh.faceSmooth = round;
      mesh.cornerNormals = cornerNormals.map((list) => (list.every((n) => v3.len(n) > 1e-6) ? list.map(v3.norm) : null));
    }
  }
  if (bind && joints.length) {
    mesh.vgroups = bind.names.map((name) => ({ name, w: {} }));
    from.forEach((v, k) => joints[v]?.forEach((j, n) => { const w = weights[v][n]; const g = mesh.vgroups[j]; if (w > 0 && g) g.w[k] = (g.w[k] ?? 0) + w; }));
  }
  const values = node.weights ?? source.weights ?? [];
  const taken = ['Basis'];
  mesh.shapeKeys = targets.map((t, n) => {
    const name = freeName(taken, source.extras?.targetNames?.[n] ?? `target_${n}`);
    taken.push(name);
    return { name, value: values[n] ?? 0, verts: from.map((v, k) => (t[v] ? vecZ(v3.add(places[k], t[v])) : [...mesh.verts[k]])) };
  });
  return { mesh, materials, variants };
}
