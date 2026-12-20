// The sculpted detail of a Multiresolution modifier in a .blend file. The file keeps a square grid of offsets for every corner of every face, each in
// the axes of the smooth limit surface under it; here it becomes an offset for each vertex of the highest level.
import { follow, record } from './blendfile.js';
import { v3 } from './mesh.js';
import { catmullClark } from './modifiers.js';

const DISPLACEMENTS = 19;

/** The vertices round each one in order: { faces, edges: […], across: […], closed }. */
function rings(mesh) {
  const around = mesh.verts.map(() => new Map());
  for (const face of mesh.faces) face.forEach((v, i) => { const [next, far, before] = [face[(i + 1) % 4], face[(i + 2) % 4], face[(i + 3) % 4]]; around[v].set(next, { far, before }); });
  return around.map((steps) => {
    const befores = new Set([...steps.values()].map((s) => s.before));
    const open = [...steps.keys()].find((k) => !befores.has(k));
    const start = open ?? steps.keys().next().value;
    const [edges, across] = [[start], []];
    for (let at = start; steps.has(at) && across.length < steps.size;) { const s = steps.get(at); across.push(s.far); at = s.before; if (at === start) break; edges.push(at); }
    return { edges, across, closed: open === undefined };
  });
}

const total = (verts, terms) => { const p = [0, 0, 0]; for (const [v, w] of terms) for (let k = 0; k < 3; k++) p[k] += verts[v][k] * w; return p; };

/** Where a vertex comes to rest when subdivision never ends. */
function limitPoint(verts, v, { edges, across, closed }) {
  if (!edges.length || !across.length) return verts[v];
  if (!closed) return total(verts, [[v, 4 / 6], [edges[0], 1 / 6], [edges.at(-1), 1 / 6]]);
  const n = edges.length;
  const k = 1 / (n * (n + 5));
  return total(verts, [[v, n * n * k], ...edges.map((e) => [e, 4 * k]), ...across.map((f) => [f, k])]);
}

/** Which way the limit surface leaves a vertex towards one of its neighbours (its length means nothing). */
function limitWay(verts, v, ring, to) {
  const { edges, across, closed } = ring;
  const at = edges.indexOf(to);
  const n = edges.length;
  if (closed) {
    const turn = (2 * Math.PI) / n;
    const a = 1 + Math.cos(turn) + Math.cos(turn / 2) * Math.sqrt(2 * (9 + Math.cos(turn)));
    return total(verts, [...edges.map((e, i) => [e, a * Math.cos((i - at) * turn)]), ...across.map((f, i) => [f, Math.cos((i - at) * turn) + Math.cos((i + 1 - at) * turn)])]);
  }
  if (n === 3 && at === 1) return total(verts, [[across[0], 1], [to, 4], [across[1], 1], [edges[0], -1], [v, -4], [edges[2], -1]]);
  if (n > 2 && (at === 0 || at === n - 1)) return v3.sub(verts[to], verts[at ? edges[0] : edges.at(-1)]);
  return v3.sub(verts[to], verts[v]);
}

/** Offsets in the object's space for each vertex of level `levels`, or null when nothing was sculpted. `me`: the mesh in the file, `base`: here. */
export function readSculptedDetail(file, me, base, levels) {
  const layers = me.sub('corner_data') ?? me.sub('ldata');
  const list = layers && follow(file, layers.get('layers'));
  if (!list || !(levels > 0)) return null;
  const struct = file.structs[list.index];
  const layer = Array.from({ length: layers.get('totlayer') ?? 0 }, (_, i) => record(file, struct, list.data + i * struct.size)).find((l) => l.get('type') === DISPLACEMENTS);
  const block = layer && follow(file, layer.get('data'));
  if (!block) return null;
  const kind = file.structs[block.index];
  const corners = base.faces.reduce((s, f) => s + f.length, 0);
  const wide = 2 ** (levels - 1) + 1;
  const grids = [];
  let some = false;
  for (let c = 0; c < corners; c++) {
    const grid = record(file, kind, block.data + c * kind.size);
    const data = follow(file, grid.get('disps'));
    const side = Math.round(Math.sqrt(grid.get('totdisp') ?? 0));
    if (!data || side < wide) { grids.push(null); continue; }
    const step = (side - 1) / (wide - 1);
    const at = (x, y) => { const o = data.data + (y * step * side + x * step) * 12; return [0, 1, 2].map((k) => file.view.getFloat32(o + k * 4, file.little)); };
    grids.push(at);
    for (let i = 0; i < wide * wide && !some; i++) some = at(i % wide, Math.floor(i / wide)).some((x) => Math.abs(x) > 1e-9);
  }
  if (!some) return null;

  // The top level, with the place of every face corner in the grid it belongs to: (0, 0) is the middle of the face, the far corner its vertex.
  let mesh = { ...base, uvs: null, colors: null };
  let cells = base.faces.map(() => null);
  const last = wide - 1;
  for (let k = 0; k < levels; k++) {
    let corner = 0;
    const next = [];
    mesh.faces.forEach((face, f) => {
      const cell = cells[f];
      const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      face.forEach((_, i) => {
        if (!k) { next.push({ corner: corner++, at: [[last, last], [last, 0], [0, 0], [0, last]] }); return; }
        const p = cell.at;
        next.push({ corner: cell.corner, at: [p[i], mid(p[i], p[(i + 1) % 4]), mid(p[0], p[2]), mid(p[(i + 3) % 4], p[i])] });
      });
    });
    mesh = catmullClark(mesh);
    cells = next;
  }
  const { verts } = mesh;
  const ring = rings(mesh);
  const limit = verts.map((_, v) => limitPoint(verts, v, ring[v]));
  const vertexAt = grids.map(() => new Int32Array(wide * wide).fill(-1));
  mesh.faces.forEach((face, f) => face.forEach((v, i) => { const [x, y] = cells[f].at[i]; vertexAt[cells[f].corner][y * wide + x] = v; }));

  const sum = verts.map(() => [0, 0, 0]);
  const times = new Int32Array(verts.length);
  grids.forEach((at, c) => {
    if (!at) return;
    const way = (v, x, y, dx, dy) => {
      const [nx, ny] = [x + dx, y + dy];
      if (nx <= last && ny <= last) return v3.norm(limitWay(verts, v, ring[v], vertexAt[c][ny * wide + nx]));
      return v3.mul(v3.norm(limitWay(verts, v, ring[v], vertexAt[c][(y - dy) * wide + x - dx])), -1);
    };
    for (let y = 0; y < wide; y++) for (let x = 0; x < wide; x++) {
      const v = vertexAt[c][y * wide + x];
      const [along, up] = [way(v, x, y, 1, 0), way(v, x, y, 0, 1)];
      const out = v3.norm(v3.cross(up, along));
      const d = at(x, y);
      sum[v] = v3.add(sum[v], v3.add(v3.mul(along, d[0]), v3.add(v3.mul(up, d[1]), v3.mul(out, d[2]))));
      times[v]++;
    }
  });
  return verts.map((p, v) => { const d = v3.add(v3.sub(limit[v], p), times[v] ? v3.mul(sum[v], 1 / times[v]) : [0, 0, 0]); return d.map((x) => Number(x.toPrecision(7))); });
}
