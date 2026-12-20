// What one mesh carries, put on another of a different shape: for each vertex, edge, corner or face of the target the place in the source it goes by, and
// then the values there. Places are found in the source's space; `toSource` brings the target into it.
import { Matrix4 } from 'three';
import { cornerOffsets } from './attributes.js';
import { edgeKey, edgeMap, faceNormal, v3 } from './mesh.js';
import { seamOnWay, seamWays, waySteps } from './seamways.js';
import { angleNormals } from './meshkit.js';
import { angleCorners } from './modcarry.js';
import { activeColor, colorsOf, getValue } from './namedvalues.js';
import { DATA_TYPES, MAPPINGS, MIXES } from './transferkinds.js';
import { pointTree, triTree } from './trimesh.js';

export { DATA_TYPES, MAPPINGS, MIXES };
const LAYERED = new Set(['VGROUP_WEIGHTS', 'COLOR_VERTEX', 'COLOR_CORNER', 'UV']);
const FAR = 1e18;

const smoothOf = (mesh, f) => (mesh.faceSmooth ? Boolean(mesh.faceSmooth[f]) : Boolean(mesh.smooth));
/** Normals of every corner as they are shaded. */
export function shadedCorners(mesh) {
  if (mesh.cornerNormals) return mesh.cornerNormals;
  return angleCorners(mesh);
}

/** How much each corner of a polygon counts at a point in it (mean value coordinates). */
function polyWeights(corners, p) {
  const n = corners.length;
  const to = corners.map((c) => v3.sub(c, p));
  const far = to.map(v3.len);
  const at = far.findIndex((d) => d < 1e-7);
  if (at >= 0) return corners.map((_, i) => Number(i === at));
  const half = to.map((a, i) => {
    const b = to[(i + 1) % n];
    const across = v3.len(v3.cross(a, b));
    // On the side between two corners only those count.
    return across < 1e-9 * far[i] * far[(i + 1) % n] && v3.dot(a, b) < 0 ? Infinity : across / (far[i] * far[(i + 1) % n] + v3.dot(a, b));
  });
  const side = half.indexOf(Infinity);
  if (side >= 0) { const [a, b] = [far[side], far[(side + 1) % n]]; return corners.map((_, i) => (i === side ? b / (a + b) : i === (side + 1) % n ? a / (a + b) : 0)); }
  const w = half.map((h, i) => (h + half[(i + n - 1) % n]) / far[i]);
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / sum);
}

/** A target mesh's points and directions in the source's space. */
function placed(mesh, toSource) {
  if (!toSource) return { verts: mesh.verts, turn: (n) => n };
  const e = toSource.elements ?? toSource;
  // Directions go as places do, as in the reference, also where the scale is not the same along all axes.
  const turn = (n) => v3.norm([0, 1, 2].map((k) => e[k] * n[0] + e[4 + k] * n[1] + e[8 + k] * n[2]));
  return { verts: mesh.verts.map((v) => [0, 1, 2].map((k) => e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2] + e[12 + k])), turn };
}

/** The questions the source answers, each worked out when first asked. */
function asked(source) {
  const held = {};
  const once = (key, make) => (held[key] ??= { value: make() }).value;
  const points = (list) => pointTree(Float64Array.from(list.flat()));
  return {
    edges: () => once('edges', () => [...edgeMap(source).values()]),
    verts: () => once('verts', () => points(source.verts)),
    surface: () => once('surface', () => triTree(source.verts, source.faces)),
    // An edge is a triangle without width.
    wires() { return once('wires', () => triTree(source.verts, this.edges().map((e) => [e.a, e.b, e.b]))); },
    middles() { return once('middles', () => this.edges().map((e) => v3.lerp(source.verts[e.a], source.verts[e.b], 0.5))); },
    around() { return once('around', () => { const out = source.verts.map(() => []); this.edges().forEach((e, i) => { out[e.a].push(i); out[e.b].push(i); }); return out; }); },
    faceNormals: () => once('faceNormals', () => source.faces.map((f) => faceNormal(source, f))),
    corners: () => once('corners', () => shadedCorners(source)),
    starts: () => once('starts', () => cornerOffsets(source)),
    cornersOfVert: () => once('cornersOfVert', () => { const out = source.verts.map(() => []); source.faces.forEach((face, f) => face.forEach((v, k) => out[v].push([f, k]))); return out; }),
  };
}

/** What a ray meets, going both ways along a direction: the nearer of the two. With a radius it is as thick as that. */
function project(tree, p, n, reach, radius = 0) {
  let best = null;
  for (const d of [n, v3.mul(n, -1)]) {
    const far = best ? Math.min(reach, best.distance) : reach;
    const hit = radius > 0 ? thick(tree, p, d, far, radius) : tree.ray(p, d, far);
    const distance = hit && (hit.t ?? hit.distance);
    if (hit && (!best || distance < best.distance)) best = { ...hit, distance };
  }
  return best;
}
/** A ball rolled along a ray until it touches: the face it touches, and where the ball is then. */
function thick(tree, o, d, far, radius) {
  const limit = Number.isFinite(far) ? far : 1e4 * (1 + v3.dist(tree.box.min, tree.box.max) + v3.dist(o, tree.box.min));
  for (let t = 0, i = 0; t <= limit && i < 256; i++) {
    const near = tree.closest(v3.add(o, v3.mul(d, t)));
    if (!near) return null;
    if (near.distance <= radius * (1 + 1e-6)) return { ...near, t, point: v3.add(o, v3.mul(d, t)) };
    t += near.distance - radius;
  }
  return null;
}
const nearestOf = (tree, p, reach) => tree.nearest(p[0], p[1], p[2], reach, 1)[0] ?? null;
const least = (list, cost) => { let [best, at] = [Infinity, -1]; list.forEach((x, i) => { const c = cost(x, i); if (c < best) { best = c; at = i; } }); return at; };

/** For each element of the target { i: [elements of the source], w: [how much each counts] }, or null where there is none near enough. */
export function mapElements(kind, target, source, { mapping, reach = Infinity, radius = 0, toSource = null, islands = null, steps = 0 } = {}) {
  const at = placed(target, toSource);
  const ask = asked(source);
  const one = (i) => ({ i: [i], w: [1] });
  const surface = () => ask.surface();
  const inFace = (f, p) => polyWeights(source.faces[f].map((v) => source.verts[v]), p);
  if (kind === 'VERT') {
    const normals = mapping.endsWith('VNORPROJ') ? angleNormals(target).map(at.turn) : null;
    return at.verts.map((p, v) => {
      if (mapping === 'TOPOLOGY') return v < source.verts.length ? one(v) : null;
      if (mapping === 'NEAREST') { const hit = nearestOf(ask.verts(), p, reach); return hit && one(hit.i); }
      if (mapping.startsWith('EDGE')) {
        const hit = ask.wires()?.closest(p, reach);
        if (!hit) return null;
        const { a, b } = ask.edges()[hit.face];
        const [pa, pb] = [source.verts[a], source.verts[b]];
        if (mapping === 'EDGE_NEAREST') return one(v3.dist(p, pa) <= v3.dist(p, pb) ? a : b);
        const t = Math.max(0, Math.min(1, v3.dot(v3.sub(p, pa), v3.sub(pb, pa)) / Math.max(1e-30, v3.dot(v3.sub(pb, pa), v3.sub(pb, pa)))));
        return { i: [a, b], w: [1 - t, t] };
      }
      const hit = mapping === 'POLYINTERP_VNORPROJ' ? surface() && project(surface(), p, normals[v], reach, radius) : surface()?.closest(p, reach);
      if (!hit) return null;
      const face = source.faces[hit.face];
      if (mapping === 'POLY_NEAREST') return one(face[least(face, (x) => v3.dist(source.verts[x], p))]);
      return { i: [...face], w: inFace(hit.face, hit.point) };
    });
  }
  if (kind === 'EDGE') {
    const normals = mapping.endsWith('VNORPROJ') ? angleNormals(target).map(at.turn) : null;
    return [...edgeMap(target).values()].map((e, n) => {
      if (mapping === 'TOPOLOGY') return n < ask.edges().length ? one(n) : null;
      const [p, q] = [at.verts[e.a], at.verts[e.b]];
      const middle = v3.lerp(p, q, 0.5);
      if (mapping === 'VERT_NEAREST') {
        const ends = [p, q].map((x) => nearestOf(ask.verts(), x, reach));
        if (!ends[0] || !ends[1]) return null;
        let [best, found] = [Infinity, -1];
        ends.forEach((end, k) => {
          // The far end is compared where it is in its own space, as the reference does.
          const other = target.verts[k ? e.a : e.b];
          for (const i of ask.around()[end.i]) { const s = ask.edges()[i]; const cost = v3.dist(source.verts[s.a === end.i ? s.b : s.a], other) + v3.dist(source.verts[end.i], k ? q : p); if (cost < best) { best = cost; found = i; } }
        });
        return found < 0 ? null : one(found);
      }
      if (mapping === 'NEAREST') { const hit = ask.wires()?.closest(middle, reach); return hit ? one(hit.face) : null; }
      if (mapping === 'POLY_NEAREST') {
        const hit = surface()?.closest(middle, reach);
        if (!hit) return null;
        const face = source.faces[hit.face];
        const keys = new Set(face.map((v, k) => edgeKey(v, face[(k + 1) % face.length])));
        const own = ask.edges().map((s, i) => i).filter((i) => keys.has(edgeKey(ask.edges()[i].a, ask.edges()[i].b)));
        return one(own[least(own, (i) => v3.dist(ask.middles()[i], middle))]);
      }
      // Rays from all along the edge, as many as it is long in ray widths. Without a width they meet no edge.
      if (!(radius > 0)) return null;
      const count = Math.max(1, Math.min(100, Math.round(v3.dist(p, q) / (2 * radius))));
      const hits = new Map();
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        const hit = project(ask.wires(), v3.lerp(p, q, t), v3.norm(v3.lerp(normals[e.a], normals[e.b], t)), reach, radius);
        if (hit) hits.set(hit.face, (hits.get(hit.face) ?? 0) + 1);
      }
      const sum = [...hits.values()].reduce((a, b) => a + b, 0);
      // Where most of the edge has nothing over it, it has nothing.
      return sum < count / 2 ? null : { i: [...hits.keys()], w: [...hits.values()].map((x) => x / sum) };
    });
  }
  if (kind === 'FACE') {
    return target.faces.map((face, f) => {
      if (mapping === 'TOPOLOGY') return f < source.faces.length ? one(f) : null;
      const p = face.reduce((s, v) => v3.add(s, v3.mul(at.verts[v], 1 / face.length)), [0, 0, 0]);
      const n = at.turn(faceNormal(target, face));
      if (mapping === 'NEAREST') { const hit = surface()?.closest(p, reach); return hit ? one(hit.face) : null; }
      if (mapping === 'NORMAL') { const hit = surface() && project(surface(), p, n, reach, radius); return hit ? one(hit.face) : null; }
      const hits = new Map();
      let cast = 0;
      for (const q of spread(face.map((v) => at.verts[v]), radius)) { cast++; const hit = surface() && project(surface(), q, n, reach, radius); if (hit) hits.set(hit.face, (hits.get(hit.face) ?? 0) + 1); }
      const sum = [...hits.values()].reduce((a, b) => a + b, 0);
      return sum < cast / 2 || !sum ? null : { i: [...hits.keys()], w: [...hits.values()].map((x) => x / sum) };
    });
  }
  return mapCorners(target, source, { at, ask, mapping, reach, radius, islands, steps, one, inFace });
}

/** Points spread evenly over a polygon, at least twenty. */
function spread(corners, radius) {
  const out = [];
  const size = [1, 2].reduce((s, k) => (k + 1 < corners.length ? s + v3.len(v3.cross(v3.sub(corners[k], corners[0]), v3.sub(corners[k + 1], corners[0]))) / 2 : s), 0);
  const rows = Math.max(4, Math.min(20, radius > 0 ? Math.ceil(Math.sqrt(size) / (2 * radius)) : 4));
  for (let k = 1; k + 1 < corners.length; k++) for (let i = 0; i < rows; i++) for (let j = 0; j < rows; j++) {
    let [u, v] = [(i + 0.5) / rows, (j + 0.5) / rows];
    if (u + v > 1) [u, v] = [1 - u, 1 - v];
    out.push([0, 1, 2].map((c) => corners[0][c] + (corners[k][c] - corners[0][c]) * u + (corners[k + 1][c] - corners[0][c]) * v));
  }
  return out;
}

/**
 * Corners of the target, face by face. With `islands` (a number for every face of the source) all corners of a face take from one island, and none from
 * beyond a seam inside it as seen from the corner before: ways of up to `steps` faces are looked at (seamways.js).
 */
function mapCorners(target, source, { at, ask, mapping, reach, radius, islands, steps, one, inFace }) {
  const starts = ask.starts();
  const total = starts[source.faces.length];
  if (mapping === 'TOPOLOGY') { let n = -1; return target.faces.flatMap((face) => face.map(() => (++n < total ? one(n) : null))); }
  const shaded = mapping === 'POLYINTERP_NEAREST' || mapping === 'NEAREST_POLY' ? null : mapping === 'NEAREST_POLYNOR' ? target.faces.map((face) => { const n = faceNormal(target, face); return face.map(() => n); }) : shadedCorners(target);
  const groups = islands ? [...new Set(islands)].sort((a, b) => a - b) : [null];
  const trees = groups.map((g) => (g === null ? ask.surface() : triTree(source.verts, source.faces.map((f, i) => (islands[i] === g ? f : [])))));
  const inGroup = groups.map((g) => (g === null ? () => true : (f) => islands[f] === g));
  const near = groups.map((g) => {
    if (g === null) return ask.verts();
    const used = new Set(source.faces.flatMap((f, i) => (islands[i] === g ? f : [])));
    const ids = [...used].sort((a, b) => a - b);
    const tree = pointTree(Float64Array.from(ids.flatMap((i) => source.verts[i])));
    return { nearest: (...a) => tree.nearest(...a).map((h) => ({ ...h, i: ids[h.i] })) };
  });
  // A place on an edge or a corner is in several faces: the first of them has it.
  const firstOf = (hit, g) => {
    if (!hit) return hit;
    const size = v3.dist(trees[g].box.min, trees[g].box.max) * 1e-6;
    const on = hit.verts.filter((v) => v3.dist(source.verts[v], hit.point) <= size);
    const rim = on.length ? on : hit.verts.filter((v, k) => { const [a, b] = [source.verts[hit.verts[(k + 1) % 3]], source.verts[hit.verts[(k + 2) % 3]]]; const way = v3.norm(v3.sub(b, a)); const to = v3.sub(hit.point, a); return v3.len(v3.sub(to, v3.mul(way, v3.dot(to, way)))) <= size; }).flatMap((v) => hit.verts.filter((x) => x !== v)).slice(0, 2);
    if (!rim.length) return hit;
    const shared = ask.cornersOfVert()[rim[0]].map(([f]) => f).filter((f) => inGroup[g](f) && rim.every((v) => source.faces[f].includes(v)));
    return shared.length ? { ...hit, face: Math.min(...shared) } : hit;
  };
  const find = (g, p, n) => {
    if (mapping === 'NEAREST_NORMAL' || mapping === 'NEAREST_POLYNOR') {
      const hit = nearestOf(near[g], p, reach);
      if (!hit) return null;
      const list = ask.cornersOfVert()[hit.i].filter(([f]) => inGroup[g](f));
      let [best, next, found] = [-Infinity, -Infinity, null];
      // Corners shaded alike go by how their faces lie.
      for (const [f, k] of list) {
        const flat = v3.dot(ask.faceNormals()[f], n);
        const dot = mapping === 'NEAREST_NORMAL' ? v3.dot(ask.corners()[f][k], n) : flat;
        if (dot > best + 1e-6 || (dot > best - 1e-6 && flat > next)) { best = dot; next = flat; found = [f, k]; }
      }
      return found && { distance: v3.dist(source.verts[hit.i], p), share: (1 + best) / 2, face: found[0], take: one(starts[found[0]] + found[1]) };
    }
    // A corner whose ray meets nothing takes from the nearest face.
    const ray = mapping === 'POLYINTERP_LNORPROJ' && trees[g] ? project(trees[g], p, n, reach, radius) : null;
    const hit = trees[g] && (ray ?? firstOf(trees[g].closest(p, reach), g));
    if (!hit) return null;
    const face = source.faces[hit.face];
    const base = starts[hit.face];
    if (mapping === 'NEAREST_POLY') return { distance: hit.distance, share: 1, face: hit.face, take: one(base + least(face, (v) => v3.dist(source.verts[v], p))) };
    return { distance: hit.distance, share: ray || mapping !== 'POLYINTERP_LNORPROJ' ? 1 : 1e-6, face: hit.face, take: { i: face.map((_, k) => base + k), w: inFace(hit.face, hit.point) } };
  };
  const ways = islands && steps ? seamWays(source, islands) : null;
  const alone = new Map();
  const onFace = (f, p) => { if (!alone.has(f)) alone.set(f, triTree(source.verts, source.faces.map((x, i) => (i === f ? x : [])))); return alone.get(f).closest(p, Infinity).point; };
  // By corner it takes from the face before the seam; by face it keeps its own, read where that other face comes nearest.
  const held = (h, before, p) => {
    if (mapping === 'NEAREST_NORMAL' || mapping === 'NEAREST_POLYNOR') return one(starts[before] + least(source.faces[before], (v) => v3.dist(source.verts[v], p)));
    const q = onFace(before, p);
    const own = source.faces[h.face];
    if (mapping === 'NEAREST_POLY') return one(starts[h.face] + least(own, (v) => v3.dist(source.verts[v], q)));
    return { i: own.map((_, i) => starts[h.face] + i), w: inFace(h.face, q) };
  };
  const ends = (face, row) => {
    let last = null;
    row.forEach((h, k) => {
      if (!h) return;
      const before = last === null ? null : seamOnWay(ways, last, h.face, steps);
      last = before ?? h.face;
      if (before !== null) h.take = held(h, before, at.verts[face[k]]);
    });
  };
  return target.faces.flatMap((face, f) => {
    let [best, row] = [-Infinity, null];
    groups.forEach((_, g) => {
      const hits = face.map((v, k) => find(g, at.verts[v], shaded ? at.turn(shaded[f][k]) : null));
      const score = hits.reduce((s, h) => s + (h ? (h.distance > 1e-12 ? h.share / h.distance : FAR) : 0), 0) / face.length;
      if (score > best || !row) { best = score; row = hits; }
    });
    if (ways) ends(face, row);
    return row.map((h) => h?.take ?? null);
  });
}

// ─────────────── the values

/** Faces with no seam between them, by number. */
export function seamIslands(mesh) {
  const parent = mesh.faces.map((_, i) => i);
  const root = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  for (const [key, e] of edgeMap(mesh)) if (!mesh.marks?.seam?.[key]) for (const g of e.faces.slice(1)) parent[root(g)] = root(e.faces[0]);
  return mesh.faces.map((_, f) => root(f));
}
const uvNames = (mesh) => (mesh.uvs ? mesh.uvLayers?.map((l) => l.name) ?? ['UVMap'] : []);
const uvActive = (mesh) => (mesh.uvLayers ? mesh.uvActive ?? 0 : 0);
const uvsAt = (mesh, i) => (i === uvActive(mesh) ? mesh.uvs : mesh.uvLayers[i].uvs);
const cover = (mesh) => ({ type: 'MESH', data: mesh });
const coloursAt = (mesh, domain) => colorsOf(cover(mesh)).filter((a) => a.domain === domain).map((a) => a.name);
const newUVs = (mesh) => mesh.faces.map((f) => f.map(() => [0, 0]));

/** The layers of a kind a mesh has: { names, active, add(name), remove(i), values(i), store(i, values) }; values are one per element, undefined for none. */
function layersOf(mesh, type) {
  const domain = { COLOR_VERTEX: 'POINT', COLOR_CORNER: 'CORNER' }[type];
  if (type === 'VGROUP_WEIGHTS') {
    const list = (mesh.vgroups ??= []);
    return {
      names: () => list.map((g) => g.name), active: () => Math.min(mesh.activeGroup ?? 0, list.length - 1), add: (name) => list.push({ name, w: {} }) - 1,
      remove: (i) => { list.splice(i, 1); mesh.activeGroup = Math.max(0, Math.min(mesh.activeGroup ?? 0, list.length - 1)); }, values: (i) => mesh.verts.map((_, v) => list[i].w[v]),
      store: (i, values) => { list[i].w = Object.fromEntries(values.flatMap((x, v) => (x === undefined ? [] : [[v, x]]))); }, locked: (i) => Boolean(list[i].lock),
    };
  }
  if (type === 'UV') return {
    names: () => uvNames(mesh), active: () => uvActive(mesh),
    add: (name) => {
      if (!mesh.uvs) { mesh.uvs = newUVs(mesh); if (name !== 'UVMap') { mesh.uvLayers = [{ name }]; mesh.uvActive = 0; } return 0; }
      mesh.uvLayers ??= [{ name: 'UVMap' }];
      mesh.uvActive ??= 0;
      return mesh.uvLayers.push({ name, uvs: newUVs(mesh) }) - 1;
    },
    remove: (i) => {
      if (!mesh.uvLayers || mesh.uvLayers.length < 2) { mesh.uvs = null; delete mesh.uvLayers; delete mesh.uvActive; return; }
      const now = mesh.uvActive ?? 0;
      const next = i === now ? Math.max(0, now - 1) : now > i ? now - 1 : now;
      mesh.uvLayers[now].uvs = mesh.uvs;
      mesh.uvLayers.splice(i, 1);
      mesh.uvActive = next;
      mesh.uvs = mesh.uvLayers[next].uvs;
      delete mesh.uvLayers[next].uvs;
    },
    values: (i) => uvsAt(mesh, i).flatMap((f, n) => mesh.faces[n].map((_, k) => f?.[k] ?? [0, 0])),
    store: (i, values) => { let n = 0; const next = mesh.faces.map((f) => f.map(() => [...values[n++]])); if (i === uvActive(mesh)) mesh.uvs = next; else mesh.uvLayers[i].uvs = next; },
  };
  const names = () => coloursAt(mesh, domain);
  const size = domain === 'POINT' ? mesh.verts.length : cornerOffsets(mesh)[mesh.faces.length];
  return {
    names, active: () => Math.max(0, names().indexOf(activeColor(cover(mesh))?.name)),
    add: (name) => { if (domain === 'POINT' && !mesh.colors && !colorsOf(cover(mesh)).length) { mesh.colors = mesh.verts.map(() => [1, 1, 1]); if (name !== 'Color') mesh.colorName = name; } else (mesh.attributes ??= {})[name] = { domain, type: 'FLOAT_COLOR', values: Array.from({ length: size }, () => [1, 1, 1, 1]) }; return names().indexOf(name); },
    remove: (i) => { const name = names()[i]; if (mesh.attributes?.[name]) delete mesh.attributes[name]; else { mesh.colors = null; delete mesh.colorName; } },
    values: (i) => getValue(cover(mesh), names()[i]).values,
    store: (i, values) => { const name = names()[i]; if (mesh.attributes?.[name]) mesh.attributes[name].values = values; else mesh.colors = values.map((c) => (c[3] === undefined || c[3] === 1 ? c.slice(0, 3) : c)); },
  };
}

/** Pairs of layers, source to target. `from`: ACTIVE, ALL, or the names of groups; `to`: ACTIVE, NAME or INDEX. */
export function pairLayers(target, source, type, { from = 'ACTIVE', to = 'ACTIVE', create = true, remove = false, names = null } = {}) {
  const [src, dst] = [layersOf(source, type), layersOf(target, type)];
  const all = src.names();
  if (!all.length) return { src, dst, pairs: [] };
  const list = from === 'ACTIVE' ? [src.active()] : all.map((_, i) => i).filter((i) => !names || names.has(all[i]));
  const make = (name) => (create ? dst.add(name) : -1);
  const pairs = list.map((i) => {
    if (from === 'ACTIVE' && to === 'ACTIVE') return [i, dst.names().length ? dst.active() : make(all[i])];
    if (to === 'INDEX') { while (create && dst.names().length <= i) dst.add(all[dst.names().length]); return [i, i < dst.names().length ? i : -1]; }
    const at = dst.names().indexOf(all[i]);
    return [i, at >= 0 ? at : make(all[i])];
  }).filter(([, j]) => j >= 0);
  if (remove) {
    const kept = new Set(pairs.map(([, j]) => dst.names()[j]));
    for (let j = dst.names().length - 1; j >= 0; j--) if (!kept.has(dst.names()[j])) dst.remove(j);
    for (const pair of pairs) pair[1] = [...kept].length ? dst.names().indexOf(to === 'NAME' ? all[pair[0]] : dst.names()[Math.min(pair[1], dst.names().length - 1)]) : -1;
  }
  return { src, dst, pairs };
}

/** A number mixed into the one there. */
function mixNumber(old, now, mode, factor) {
  if (mode === 'ABOVE_THRESHOLD') return old < factor ? old : now;
  if (mode === 'BELOW_THRESHOLD') return old > factor ? old : now;
  const made = mode === 'ADD' ? old + now : mode === 'SUB' ? old - now : mode === 'MUL' ? old * now : now;
  if (factor === 1) return made;
  return old + (made - old) * factor;
}
function mixColour(old, now, mode, factor) {
  const light = (old[0] + old[1] + old[2]) / 3;
  if ((mode === 'ABOVE_THRESHOLD' && light < factor) || (mode === 'BELOW_THRESHOLD' && light > factor)) return old;
  if (mode.endsWith('THRESHOLD')) return now;
  const whole = now.map((x, k) => (k === 3 ? x : mode === 'ADD' ? old[k] + x : mode === 'SUB' ? Math.max(0, old[k] - x) : mode === 'MUL' ? old[k] * x : x));
  return old.map((x, k) => x + ((k === 3 && mode !== 'REPLACE' && mode !== 'MIX' ? x : whole[k]) - x) * factor);
}
const sumAt = (take, values, n) => { const out = new Array(n).fill(0); take.i.forEach((i, k) => { const v = values[i]; if (v) for (let c = 0; c < n; c++) out[c] += (v[c] ?? 1) * take.w[k]; }); return out; };
const numberAt = (take, values) => take.i.reduce((s, i, k) => s + Number(values[i] ?? 0) * take.w[k], 0);

const MARKS = { SHARP_EDGE: ['sharp', true], SEAM: ['seam', true], FREESTYLE_EDGE: ['freestyle', true], CREASE: ['crease', false], BEVEL_WEIGHT_EDGE: ['bevel', false] };

/**
 * Puts data of `source` on `target`, in place. `settings` go by the operator's names: data_type (one or many), vert_mapping, edge_mapping, loop_mapping,
 * poly_mapping, islands_precision, use_create, use_max_distance, max_distance, ray_radius, layers_select_src, layers_select_dst, mix_mode, mix_factor. `weights`: a share of the
 * factor for each vertex of the target; `deform`: the names of the groups bones work with. Returns how many kinds of data went over.
 */
export function transferData(target, source, settings, { toSource = null, weights = null, deform = null, selected = null } = {}) {
  const types = [settings.data_type].flat().filter((x) => DATA_TYPES[x]);
  const create = settings.use_create !== false;
  const mode = settings.mix_mode ?? 'REPLACE';
  const factor = settings.mix_factor ?? 1;
  const ways = { VERT: settings.vert_mapping ?? 'NEAREST', EDGE: settings.edge_mapping ?? 'NEAREST', CORNER: settings.loop_mapping ?? 'NEAREST_POLYNOR', FACE: settings.poly_mapping ?? 'NEAREST' };
  const places = new Map();
  const mapOf = (kind, islands = null, key = kind) => {
    if (!places.has(key)) places.set(key, mapElements(kind, target, source, { mapping: ways[kind], reach: settings.use_max_distance ? settings.max_distance ?? 1 : Infinity, radius: settings.ray_radius ?? 0, toSource, islands, steps: waySteps(settings.islands_precision ?? 0.1) }));
    return places.get(key);
  };
  const edges = () => [...edgeMap(target).values()];
  const mean = (list) => (weights ? list.reduce((s, v) => s + weights[v], 0) / list.length : 1);
  const share = (kind) => {
    if (!weights) return () => factor;
    if (kind === 'VERT') return (i) => factor * weights[i];
    const list = kind === 'EDGE' ? edges().map((e) => mean([e.a, e.b])) : kind === 'FACE' ? target.faces.map(mean) : target.faces.flatMap((f) => f.map((v) => weights[v]));
    return (i) => factor * list[i];
  };
  let done = 0;
  for (const type of types) {
    const kind = DATA_TYPES[type];
    const part = share(kind);
    if (LAYERED.has(type)) {
      const from = settings.layers_select_src ?? 'ACTIVE';
      const names = from === 'BONE_DEFORM' ? new Set(deform ?? []) : from === 'BONE_SELECT' ? new Set(selected ?? []) : null;
      const { src, dst, pairs } = pairLayers(target, source, type, { from, to: settings.layers_select_dst ?? 'ACTIVE', create, names });
      for (const [i, j] of pairs) {
        if (dst.locked?.(j)) continue;
        const values = src.values(i);
        const places = type === 'UV' && ways.CORNER !== 'TOPOLOGY' ? mapOf('CORNER', seamIslands(source), 'islands') : mapOf(kind);
        const old = dst.values(j);
        dst.store(j, old.map((x, n) => {
          const take = places[n];
          if (!take) return x;
          if (type !== 'VGROUP_WEIGHTS') return type === 'UV' ? sumAt(take, values, 2).map((v, k) => mixNumber(x[k], v, mode, part(n))) : mixColour([x[0], x[1], x[2], x[3] ?? 1], sumAt(take, values, 4), mode, part(n));
          if (x === undefined && (take.i.every((i, k) => values[i] === undefined || !(take.w[k] > 0)) || (mode === 'ABOVE_THRESHOLD' && factor > 0))) return x;
          // Mix goes halfway at full strength, as weights have always done.
          return Math.max(0, Math.min(1, mixNumber(x ?? 0, numberAt(take, values), mode, mode === 'MIX' ? part(n) / 2 : part(n))));
        }));
        done++;
      }
      continue;
    }
    if (MARKS[type]) {
      const [mark, flag] = MARKS[type];
      const held = source.marks?.[mark];
      if (!held && !target.marks?.[mark]) continue;
      if (!flag && !target.marks?.[mark] && !create) continue;
      const values = [...edgeMap(source).keys()].map((k) => held?.[k] ?? 0);
      const list = mapOf('EDGE');
      const mine = { ...target.marks?.[mark] };
      edges().forEach((e, n) => {
        if (!list[n]) return;
        const key = edgeKey(e.a, e.b);
        const now = numberAt(list[n], values);
        const next = flag ? (part(n) >= 0.5 ? now >= 0.5 : Boolean(mine[key])) : mixNumber(Number(mine[key] ?? 0), now, 'REPLACE', part(n));
        if (next) mine[key] = next; else delete mine[key];
      });
      (target.marks ??= {})[mark] = mine;
      done++;
      continue;
    }
    if (type === 'BEVEL_WEIGHT_VERT') {
      const held = source.attributes?.bevel_weight_vert;
      const own = target.attributes?.bevel_weight_vert;
      if (!held || (!own && !create)) continue;
      const [values, mine] = [held.values ?? held, own?.values ?? own ?? target.verts.map(() => 0)];
      (target.attributes ??= {}).bevel_weight_vert = { domain: 'POINT', type: 'FLOAT', values: mapOf('VERT').map((take, n) => (take ? mixNumber(mine[n] ?? 0, numberAt(take, values), 'REPLACE', part(n)) : mine[n] ?? 0)) };
      done++;
    } else if (type === 'CUSTOM_NORMAL') {
      const values = shadedCorners(source).flat();
      const [mine, back] = [shadedCorners(target), toSource ? backTurn(toSource) : (n) => n];
      const list = mapOf('CORNER');
      let n = -1;
      target.cornerNormals = mine.map((row) => row.map((old) => { const take = list[++n]; return take ? blendNormal(old, back(v3.norm(sumAt(take, values, 3))), mode, part(n)) : [...old]; }));
      done++;
    } else if (type === 'SMOOTH') {
      const values = source.faces.map((_, f) => Number(smoothOf(source, f)));
      target.faceSmooth = mapOf('FACE').map((take, f) => (take && part(f) >= 0.5 ? numberAt(take, values) >= 0.5 : smoothOf(target, f)));
      if (target.faceSmooth.every((x) => x === target.faceSmooth[0])) { target.smooth = Boolean(target.faceSmooth[0]); delete target.faceSmooth; }
      done++;
    } else if (type === 'FREESTYLE_FACE') {
      const values = source.faces.map((_, f) => Number(Boolean(source.faceMarks?.[f])));
      const marks = mapOf('FACE').map((take, f) => (take && part(f) >= 0.5 ? numberAt(take, values) >= 0.5 : Boolean(target.faceMarks?.[f])));
      if (marks.some(Boolean)) target.faceMarks = marks; else delete target.faceMarks;
      done++;
    }
  }
  return done;
}
/** Directions of the source as the target has them. */
function backTurn(m) { const e = new Matrix4().fromArray(m.elements ?? m).invert().elements; return (n) => v3.norm([0, 1, 2].map((k) => e[k] * n[0] + e[4 + k] * n[1] + e[8 + k] * n[2])); }
function blendNormal(old, now, mode, factor) {
  const made = mode === 'ADD' ? v3.add(old, now) : mode === 'SUB' ? v3.sub(old, now) : mode === 'MUL' ? old.map((x, k) => x * now[k]) : now;
  const to = v3.len(made) > 1e-9 ? v3.norm(made) : old;
  return v3.norm(v3.lerp(old, to, mode.endsWith('THRESHOLD') ? 1 : factor));
}

// ─────────────── fitting one shape on another

/** The middle of points and the three directions they spread along, the widest first. */
function spreadOf(verts) {
  const middle = [0, 1, 2].map((k) => verts.reduce((s, v) => s + v[k], 0) / verts.length);
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const v of verts) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i][j] += ((v[i] - middle[i]) * (v[j] - middle[j])) / verts.length;
  // Jacobi: turns away the numbers off the diagonal until there are none.
  const q = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(c[i][j]) < 1e-15) continue;
    const a = Math.atan2(2 * c[i][j], c[j][j] - c[i][i]) / 2;
    const [s, k] = [Math.sin(a), Math.cos(a)];
    for (let n = 0; n < 3; n++) { const [x, y] = [c[n][i], c[n][j]]; c[n][i] = k * x - s * y; c[n][j] = s * x + k * y; }
    for (let n = 0; n < 3; n++) { const [x, y] = [c[i][n], c[j][n]]; c[i][n] = k * x - s * y; c[j][n] = s * x + k * y; }
    for (let n = 0; n < 3; n++) { const [x, y] = [q[n][i], q[n][j]]; q[n][i] = k * x - s * y; q[n][j] = s * x + k * y; }
  }
  const order = [0, 1, 2].sort((a, b) => c[b][b] - c[a][a]);
  return { middle, axes: order.map((i) => [q[0][i], q[1][i], q[2][i]]), sizes: order.map((i) => Math.sqrt(Math.max(1e-12, c[i][i]))) };
}
/** The matrix (16 numbers, columns first) that lays one mesh best on another, or null for shapes without three directions. */
export function bestFit(target, source) {
  if (!target.verts.length || !source.verts.length) return null;
  const [a, b] = [spreadOf(target.verts), spreadOf(source.verts)];
  const tree = pointTree(Float64Array.from(source.verts.flat()));
  let [best, found] = [-Infinity, null];
  for (let flip = 0; flip < 8; flip++) {
    const signs = [0, 1, 2].map((k) => ((flip >> k) & 1 ? -1 : 1));
    const m = new Array(16).fill(0);
    for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) for (let k = 0; k < 3; k++) m[col * 4 + row] += b.axes[k][row] * signs[k] * (b.sizes[k] / a.sizes[k]) * a.axes[k][col];
    for (let row = 0; row < 3; row++) m[12 + row] = b.middle[row] - [0, 1, 2].reduce((s, col) => s + m[col * 4 + row] * a.middle[col], 0);
    m[15] = 1;
    const score = target.verts.reduce((s, v) => { const p = [0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k]); return s + 1 / Math.max(1e-9, v3.dist(source.verts[nearestOf(tree, p, Infinity).i], p)); }, 0);
    if (score > best + 1e-9) { best = score; found = m; }
  }
  return found;
}
