// The modifiers that make geometry, with all their settings. Those from files before the settings existed stay with modifiers.js.
import { assemble, facesOf, halved, joined, part } from './assemble.js';
import { edgeKey, edgeMap, faceNormal, v3 } from './mesh.js';
import { attrOf, fromAppMesh, toAppMesh } from './gn/geometry.js';
import { mergeVerts, weldMesh } from './gn/merge.js';
import { splitEdges } from './gn/extrude.js';
import { subdivide } from './gn/subdiv.js';
import { triangulated } from './gn/nodes-topology.js';
import { collapse } from './decimate.js';
import { planar, unsubdivide } from './dissolve.js';
import { remeshed } from './modremesh.js';
import { screw, solidify, wireframe } from './modshell.js';
import { bakedOcean } from './oceanbake.js';
import { oceanOf } from './sea.js';
import { bevelled } from './bevel.js';
import { defaultProfile, profilePoints } from './bevelprofile.js';
import { invert, mulMatrix, mulPoint } from './moddeform.js';

const RAD = Math.PI / 180;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const groupOf = (mesh, name) => (name ? mesh.vgroups?.find((g) => g.name === name)?.w ?? null : null);
/** How much a vertex group lets through: 1 without one, and with one that is not there. */
export const weightIn = (mesh, name, inverted) => { const w = groupOf(mesh, name); return w ? (i) => (inverted ? 1 - (w[i] ?? 0) : w[i] ?? 0) : () => 1; };

// ─────────────── through the geometry engine
const HELD_FACE = ['faceSets', 'faceStrength', 'faceMarks'];
/** A mesh for the geometry engine, with what that knows nothing of kept in columns whose names start with a dot. */
export function partOf(mesh) {
  const p = fromAppMesh({ ...mesh, cornerNormals: null });
  const t = p.topo;
  for (const [kind, list] of Object.entries(mesh.marks ?? {})) {
    if (['sharp', 'seam', 'crease'].includes(kind)) continue;
    const data = new Float64Array(t.ne);
    for (let e = 0; e < t.ne; e++) data[e] = Number(list[edgeKey(t.edges[e * 2], t.edges[e * 2 + 1])] ?? 0);
    p.attrs.set(`.mark:${kind}`, attrOf('EDGE', 'VALUE', data));
  }
  const corners = (lists, w) => { const data = new Float64Array(t.nc * w); lists.forEach((f, i) => f?.forEach((c, k) => { if (c) for (let q = 0; q < w; q++) data[(t.faceStart[i] + k) * w + q] = c[q] ?? 0; })); return data; };
  (mesh.uvLayers ?? []).forEach((l, i) => { if (l.uvs) p.attrs.set(`.uv:${i}`, attrOf('CORNER', 'VECTOR', corners(l.uvs, 3), 'FLOAT2')); });
  if (mesh.cornerNormals) p.attrs.set('.normal', attrOf('CORNER', 'VECTOR', corners(mesh.cornerNormals, 3)));
  if (mesh.faceSmooth) p.attrs.set('.smooth', attrOf('FACE', 'INT', Int32Array.from({ length: t.nf }, (_, i) => Number(Boolean(mesh.faceSmooth[i])))));
  for (const k of HELD_FACE) if (mesh[k]) p.attrs.set(`.${k}`, attrOf('FACE', 'INT', Int32Array.from({ length: t.nf }, (_, i) => Number(mesh[k][i] ?? 0))));
  return p;
}
/** Back again; `like`: the mesh it was. */
export function meshOf(p, like) {
  const out = toAppMesh(p);
  const t = p.topo;
  out.smooth = Boolean(like.smooth);
  out.selV = []; out.selF = [];
  if (like.uvLayers) out.uvLayers = like.uvLayers.map((l) => ({ ...l }));
  if (like.uvActive !== undefined) out.uvActive = like.uvActive;
  if (like.materials) out.materials = like.materials;
  // Every group stays, also one without a vertex.
  const groups = out.vgroups;
  out.vgroups = (like.vgroups ?? []).map((g) => ({ ...g, w: groups.find((x) => x.name === g.name)?.w ?? {} }));
  const rings = (a) => out.faces.map((f, i) => f.map((_, k) => Array.from(a.data.subarray((t.faceStart[i] + k) * 3, (t.faceStart[i] + k) * 3 + (a.as ? 2 : 3)))));
  for (const [name, a] of p.attrs) {
    if (name.startsWith('.mark:')) { const list = {}; for (let e = 0; e < t.ne; e++) if (a.data[e] > 0) { const kind = like.marks[name.slice(6)]; const flag = Object.values(kind)[0] === true; list[edgeKey(t.edges[e * 2], t.edges[e * 2 + 1])] = flag ? true : a.data[e]; } (out.marks ??= {})[name.slice(6)] = list; }
    else if (name.startsWith('.uv:')) out.uvLayers[Number(name.slice(4))].uvs = rings(a);
    else if (name === '.normal') out.cornerNormals = rings(a).map((f) => f.map(v3.norm));
    else if (name === '.smooth') out.faceSmooth = Array.from(a.data, Boolean);
    else if (HELD_FACE.includes(name.slice(1))) out[name.slice(1)] = name === '.faceMarks' ? Array.from(a.data, Boolean) : Array.from(a.data);
  }
  return out;
}
const through = (mesh, fn) => { const p = partOf(mesh); const q = fn(p); return q === p ? mesh : meshOf(q, mesh); };
/** Vertices put into the ones `to` names, which stay where they are. */
export function weldInto(mesh, to) {
  if (to.every((x, i) => x === i)) return mesh;
  return through({ ...mesh, verts: mesh.verts.map((_, i) => mesh.verts[to[i]]) }, (p) => weldMesh(p, Int32Array.from(to)));
}
const normalKept = (mesh, keep) => (keep || !mesh.cornerNormals ? mesh : { ...mesh, cornerNormals: undefined });

// ─────────────── finer
export function subsurf(mesh, mod, ctx) {
  const level = Math.min(ctx.render ? mod.renderLevels ?? mod.levels : mod.levels, 6);
  const own = normalKept(mesh, mod.useCustomNormals);
  if (level < 1) return own;
  return through(own, (p) => {
    if (mod.subdivisionType === 'SIMPLE') return subdivide(p, level);
    const crease = (name) => (mod.useCreases === false ? null : p.attrs.get(name)?.data ?? null);
    return subdivide(p, level, { edgeCrease: crease('crease_edge'), vertCrease: crease('crease_vert'), corners: mod.boundarySmooth === 'PRESERVE_CORNERS', limit: mod.limitSurface !== false, steps: mod.quality ?? 3, uv: mod.uvSmooth ?? 'PRESERVE_BOUNDARIES' });
  });
}

// ─────────────── mirrored
const SIDES = [[/([._\- ])L(?=\.\d+$|$)/, '$1R'], [/([._\- ])R(?=\.\d+$|$)/, '$1L'], [/([._\- ])l(?=\.\d+$|$)/, '$1r'], [/([._\- ])r(?=\.\d+$|$)/, '$1l'], [/^L([._\- ])/, 'R$1'], [/^R([._\- ])/, 'L$1'], [/^l([._\- ])/, 'r$1'], [/^r([._\- ])/, 'l$1'], [/^Left|Left(?=\.\d+$|$)/, 'Right'], [/^Right|Right(?=\.\d+$|$)/, 'Left'], [/^left|left(?=\.\d+$|$)/, 'right'], [/^right|right(?=\.\d+$|$)/, 'left']];
/** The name of the same thing on the other side. */
export const otherSide = (name) => { for (const [from, to] of SIDES) if (from.test(name)) return name.replace(from, to); return name; };
export function mirror(mesh, mod, ctx) {
  const there = mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
  const back = there && invert(there);
  let out = back ? { ...mesh, verts: mesh.verts.map((v) => mulPoint(back, v)) } : mesh;
  ['X', 'Y', 'Z'].forEach((name, axis) => {
    if (!mod[name.toLowerCase()]) return;
    if (mod[`bisect${name}`]) out = halved(out, axis, mod[`flip${name}`] ? -1 : 1, mod.bisectThreshold ?? 0.001);
    const n = out.verts.length;
    const verts = [...out.verts.map((v) => [...v]), ...out.verts.map((v) => v.map((x, k) => (k === axis ? -x : x)))];
    const from = Array.from({ length: n * 2 }, (_, i) => i % n);
    const faces = [...facesOf(out), ...facesOf(out, (i) => i + n, true)];
    const nf = out.faces.length;
    const made = assemble(out, verts, from, faces, [...(out.loose ?? []), ...(out.loose ?? []).map(([a, b]) => [a + n, b + n])]);
    const turned = (u) => { const x = u - Math.floor(u); return mod.mirrorUdim ? Math.floor(u) + 1 - x : 1 - u; };
    const uv = (t) => (t ? [(mod.mirrorU ? turned(t[0]) + (mod.mirrorOffsetU ?? 0) : t[0]) + (mod.offsetU ?? 0), (mod.mirrorV ? turned(t[1]) + (mod.mirrorOffsetV ?? 0) : t[1]) + (mod.offsetV ?? 0)] : t);
    if (mod.mirrorU || mod.mirrorV || mod.offsetU || mod.offsetV) for (const l of [made, ...(made.uvLayers ?? [])]) if (l.uvs) l.uvs = l.uvs.map((f, i) => (i < nf || !f ? f : f.map(uv)));
    if (made.cornerNormals) made.cornerNormals = made.cornerNormals.map((f, i) => (i < nf || !f ? f : f.map((v) => v.map((x, k) => (k === axis ? -x : x)))));
    if (mod.mirrorGroups !== false) {
      const old = made.vgroups.map((g) => ({ ...g.w }));
      made.vgroups.forEach((g, i) => {
        const j = made.vgroups.findIndex((x) => x.name === otherSide(g.name));
        if (j < 0 || j === i) return;
        for (let v = n; v < n * 2; v++) { if (old[j][v] != null) g.w[v] = old[j][v]; else delete g.w[v]; }
      });
    }
    if (mod.merge !== false) {
      const far = mod.mergeDistance ?? 0.001;
      const to = from.map((_, i) => i);
      for (let i = 0; i < n; i++) if (v3.dist(made.verts[i], made.verts[i + n]) <= far) { to[i + n] = i; made.verts[i][axis] = 0; }
      out = weldInto(made, to);
    } else out = made;
  });
  if (back) out = { ...out, verts: out.verts.map((v) => mulPoint(there, v)) };
  return out === mesh ? mesh : out;
}

// ─────────────── in a row
/** The nearest vertex among some of them within a distance, the first of equals. */
function finder(verts, from, to, far) {
  const size = Math.max(far, 1e-9);
  const cell = (x) => Math.floor(x / size);
  const grid = new Map();
  for (let i = from; i < to; i++) { const k = verts[i].map(cell).join(); const g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]); }
  return (p) => {
    let [best, d] = [-1, far];
    const c = p.map(cell);
    for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) for (const i of grid.get(`${c[0] + x},${c[1] + y},${c[2] + z}`) ?? []) { const r = v3.dist(p, verts[i]); if (r < d || (r === d && (best < 0 || i < best))) { best = i; d = r; } }
    return best;
  };
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export function array(mesh, mod, ctx) {
  const n = mesh.verts.length;
  if (!n) return mesh;
  const size = [0, 1, 2].map((k) => { let [lo, hi] = [Infinity, -Infinity]; for (const v of mesh.verts) { lo = Math.min(lo, v[k]); hi = Math.max(hi, v[k]); } return hi - lo; });
  const move = [0, 0, 0];
  if (mod.useConstantOffset) { move[0] += mod.offsetX; move[1] += mod.offsetY; move[2] += mod.offsetZ; }
  if (mod.useRelativeOffset) ['relativeX', 'relativeY', 'relativeZ'].forEach((k, i) => { move[i] += size[i] * mod[k]; });
  const there = mod.useObjectOffset && mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
  const each = mulMatrix([...IDENTITY.slice(0, 12), ...move, 1], there ?? IDENTITY);
  const reach = Math.hypot(each[12], each[13], each[14]);
  let length = mod.fitLength;
  if (mod.fit === 'FIT_CURVE') { const path = mod.curve != null ? ctx.pathInLocal?.(mod.curve) : null; length = path ? path.length * Math.cbrt(Math.abs(determinant(path.scale ?? path.fromCurve))) : 0; }
  let count = mod.fit === 'FIXED_COUNT' ? mod.count : reach > 1e-6 ? Math.floor((length + 1e-6) / reach) + 1 : 1;
  count = Math.max(1, Math.min(count, 100000));
  const powers = [IDENTITY];
  for (let c = 1; c <= count; c++) powers.push(mulMatrix(powers[c - 1], each));
  const copies = (fn) => Array.from({ length: count }, (_, c) => fn(c));
  const verts = copies((c) => mesh.verts.map((v) => (c ? mulPoint(powers[c], v) : [...v]))).flat();
  let out = assemble(mesh, verts, Array.from({ length: n * count }, (_, i) => i % n), copies((c) => facesOf(mesh, (i) => i + c * n)).flat(), copies((c) => (mesh.loose ?? []).map(([a, b]) => [a + c * n, b + c * n])).flat());
  const nf = mesh.faces.length;
  if (mod.offsetU || mod.offsetV) for (const l of [out, ...(out.uvLayers ?? [])]) if (l.uvs) l.uvs = l.uvs.map((f, i) => f?.map((t) => t && [t[0] + (mod.offsetU ?? 0) * Math.floor(i / nf), t[1] + (mod.offsetV ?? 0) * Math.floor(i / nf)]) ?? null);
  if (out.cornerNormals) out.cornerNormals = out.cornerNormals.map((f, i) => { const m = powers[Math.floor(i / nf)]; return f?.map((v) => v3.norm([0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2]))) ?? null; });
  const far = Math.max(mod.mergeDistance ?? 0.01, 0);
  const to = Array.from({ length: n * count }, (_, i) => i);
  const root = (i) => { while (to[i] !== i) i = to[i]; return i; };
  if (mod.merge) {
    // Between neighbours only; which vertex meets which is the same for each pair of them.
    const near = finder(verts, 0, n, far);
    const meets = count > 1 ? Array.from({ length: n }, (_, i) => near(verts[n + i])) : [];
    for (let c = 1; c < count; c++) for (let i = 0; i < n; i++) {
      if (meets[i] < 0) continue;
      const target = root((c - 1) * n + meets[i]);
      if (target === (c - 1) * n + meets[i] || v3.dist(verts[c * n + i], verts[target]) <= far) to[c * n + i] = target;
    }
    if (mod.mergeEnds && count > 1) {
      const back = finder(verts, (count - 1) * n, count * n, far);
      for (let i = 0; i < n; i++) { const j = back(verts[i]); if (j >= 0 && root(j) !== i && to[i] === i) to[root(j)] = i; }
    }
  }
  const caps = [];
  for (const [key, m] of [['startCap', invert(each)], ['endCap', powers[count]]]) {
    const cap = mod[key] != null ? ctx.meshOwn?.(mod[key]) : null;
    if (!cap?.verts.length || !m) continue;
    const base = out.verts.length;
    out = joined(out, { ...cap, verts: cap.verts.map((v) => mulPoint(m, v)), ...(cap.cornerNormals ? { cornerNormals: cap.cornerNormals.map((f) => f?.map((v) => v3.norm([0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2]))) ?? null) } : {}) });
    caps.push([base, out.verts.length, key === 'startCap' ? 0 : count - 1]);
  }
  for (const [a, b, c] of caps) {
    const near = mod.merge ? finder(out.verts, c * n, (c + 1) * n, far) : null;
    for (let i = a; i < b; i++) { const j = near ? near(out.verts[i]) : -1; to.push(j < 0 ? i : root(j)); }
  }
  return mod.merge ? weldInto(out, to.map((_, i) => root(i))) : out;
}
const determinant = (m) => m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);

// ─────────────── fewer pieces
export function weld(mesh, mod) {
  const w = weightIn(mesh, mod.vertexGroup, mod.invertGroup);
  const held = Boolean(groupOf(mesh, mod.vertexGroup));
  const list = []; mesh.verts.forEach((_, i) => { if (!held || w(i) > 0) list.push(i); });
  return through(mesh, (p) => {
    if (mod.mode !== 'CONNECTED') return mergeVerts(p, list, mod.distance);
    const { start } = p.topo.edgeCorners;
    return mergeVerts(p, list, mod.distance, true, mod.looseEdges ? (e) => start[e + 1] === start[e] : null);
  });
}

export function mask(mesh, mod, ctx) {
  let w = null;
  if (mod.mode === 'ARMATURE') { const bones = mod.object != null ? ctx.selectedBones?.(mod.object) : null; if (!bones) return mesh; const own = mesh.vgroups.filter((g) => bones.has(g.name)); w = (i) => own.reduce((s, g) => Math.max(s, g.w[i] ?? 0), 0); }
  else { const g = groupOf(mesh, mod.group); if (!g) return mesh; w = (i) => g[i] ?? 0; }
  const limit = mod.threshold ?? 0;
  const kept = (i) => (mod.invert ? w(i) <= limit : w(i) > limit);
  if (mod.smooth && mod.mode !== 'ARMATURE') {
    // Cut where the weight passes the threshold: a plane through a mesh that stands for the weights.
    const d = mesh.verts.map((_, i) => (w(i) - limit) * (mod.invert ? -1 : 1));
    return maskCut(mesh, d);
  }
  const faces = []; mesh.faces.forEach((f, i) => { if (f.every(kept)) faces.push(i); });
  const used = new Set(); for (const f of faces) mesh.faces[f].forEach((a, k, list) => used.add(edgeKey(a, list[(k + 1) % list.length])));
  const loose = []; for (const [key, e] of edgeMap(mesh)) if (!used.has(key) && kept(e.a) && kept(e.b)) loose.push([e.a, e.b]);
  return part(mesh, kept, faces, loose);
}
/** What has a value above 0 of a mesh, cut between its vertices. */
function maskCut(mesh, d) {
  const verts = []; const from = []; const number = new Map();
  const at = (i) => { if (!number.has(i)) { number.set(i, verts.length); verts.push([...mesh.verts[i]]); from.push(i); } return number.get(i); };
  const cut = (a, b) => { const [x, y] = a < b ? [a, b] : [b, a]; const k = `${x}_${y}`; if (!number.has(k)) { const t = d[x] / (d[x] - d[y]); number.set(k, verts.length); verts.push(v3.lerp(mesh.verts[x], mesh.verts[y], t)); from.push([x, y, t]); } return number.get(k); };
  d.forEach((x, i) => { if (x > 0) at(i); });
  const faces = []; const used = new Set();
  mesh.faces.forEach((face, f) => {
    const n = face.length; const start = face.findIndex((i, k) => d[i] > 0 && d[face[(k + n - 1) % n]] <= 0);
    if (start < 0) { if (d[face[0]] > 0) faces.push({ v: face.map(at), f, c: face.map((_, k) => k) }); return; }
    // Each stretch of kept corners is a face of its own.
    for (let s = 0; s < n; s++) {
      const k0 = (start + s) % n;
      if (!(d[face[k0]] > 0 && d[face[(k0 + n - 1) % n]] <= 0)) continue;
      const v = []; const c = []; const p = (k0 + n - 1) % n;
      const add = (a, b) => { v.push(cut(face[a], face[b])); c.push([a, b, d[face[a]] / (d[face[a]] - d[face[b]])]); };
      add(p, k0);
      let k = k0; while (d[face[k]] > 0) { v.push(at(face[k])); c.push(k); k = (k + 1) % n; }
      add((k + n - 1) % n, k);
      if (v.length > 2) faces.push({ v, f, c });
    }
  });
  for (const x of faces) x.v.forEach((a, k) => used.add(edgeKey(a, x.v[(k + 1) % x.v.length])));
  const loose = [];
  for (const e of edgeMap(mesh).values()) {
    if (e.faces.length && !(d[e.a] > 0 || d[e.b] > 0)) continue;
    if (!(d[e.a] > 0) && !(d[e.b] > 0)) continue;
    const pair = d[e.a] > 0 && d[e.b] > 0 ? [at(e.a), at(e.b)] : d[e.a] > 0 ? [at(e.a), cut(e.a, e.b)] : [cut(e.a, e.b), at(e.b)];
    if (!used.has(edgeKey(...pair))) loose.push(pair);
  }
  return assemble(mesh, verts, from, faces, loose);
}

export function triangulate(mesh, mod) {
  const least = mod.minVertices ?? 4;
  const list = []; mesh.faces.forEach((f, i) => { if (f.length > 3 && f.length >= least) list.push(i); });
  const own = normalKept(mesh, mod.keepNormals);
  return list.length ? through(own, (p) => triangulated(p, list, mod.quadMethod ?? 'SHORTEST_DIAGONAL', mod.ngonMethod ?? 'BEAUTY', true)) : own;
}

export function edgeSplit(mesh, mod) {
  const limit = Math.cos(mod.angle * RAD + 1e-8);
  return through(mesh, (p) => {
    const t = p.topo; const list = [];
    for (let e = 0; e < t.ne; e++) {
      const [s, end] = [t.edgeCorners.start[e], t.edgeCorners.start[e + 1]];
      if (end - s < 2) continue;
      const key = edgeKey(t.edges[e * 2], t.edges[e * 2 + 1]);
      const faces = Array.from(t.edgeCorners.items.subarray(s, end), (c) => t.cornerFace[c]);
      if ((mod.useSharp !== false && mesh.marks?.sharp?.[key]) || (mod.useAngle !== false && (faces.length > 2 || v3.dot(faceNormal(mesh, mesh.faces[faces[0]]), faceNormal(mesh, mesh.faces[faces[1]])) < limit))) list.push(e);
    }
    return list.length ? splitEdges(p, list) : p;
  });
}

/** An order of n things by chance, the same for the same seed. */
function shuffled(n, seed) {
  const M = (1n << 48n) - 1n;
  let x = ((BigInt(seed >>> 0) << 16n) + 0x330En) & M;
  const list = Array.from({ length: n }, (_, i) => i);
  for (let i = n; i-- > 0;) { x = (x * 0x5DEECE66Dn + 0xBn) & M; const j = Number((x >> 17n) % BigInt(n)); [list[i], list[j]] = [list[j], list[i]]; }
  return list;
}
export function build(mesh, mod, ctx) {
  let share = clamp01(((ctx.frame ?? 1) - mod.start) / mod.length);
  if (mod.reverse) share = 1 - share;
  const edges = edgeMap(mesh);
  // Too little for a face: edges grow; too little for an edge: points.
  const counts = [mesh.faces.length, edges.size, mesh.verts.length];
  const what = counts.findIndex((c, i) => i === 2 || Math.floor(c * share) > 0);
  const count = counts[what];
  const n = Math.floor(count * share);
  const order = mod.random ? shuffled(count, mod.seed) : null;
  const pick = Array.from({ length: n }, (_, i) => (order ? order[i] : i));
  if (what === 2) { const on = new Set(pick); return part(mesh, (i) => on.has(i), [], []); }
  const all = [...edges.values()];
  if (what === 1) { const on = new Set(pick.flatMap((i) => [all[i].a, all[i].b])); return part(mesh, (i) => on.has(i), [], pick.map((i) => [all[i].a, all[i].b])); }
  const on = new Set(pick.flatMap((f) => mesh.faces[f]));
  const used = new Set(); for (const f of pick) mesh.faces[f].forEach((a, k, list) => used.add(edgeKey(a, list[(k + 1) % list.length])));
  return part(mesh, (i) => on.has(i), pick, all.filter((e) => on.has(e.a) && on.has(e.b) && !used.has(edgeKey(e.a, e.b))).map((e) => [e.a, e.b]));
}

export function decimate(mesh, mod) {
  if (mesh.faces.length <= 3) return mesh;
  if (mod.mode === 'COLLAPSE') {
    const g = groupOf(mesh, mod.vertexGroup);
    const w = g && mod.groupFactor > 0 ? Float64Array.from(mesh.verts, (_, i) => (mod.invertGroup ? 1 - (g[i] ?? 0) : g[i] ?? 0)) : null;
    return collapse(mesh, mod, w);
  }
  if (mod.mode === 'UNSUBDIV') return mod.iterations > 0 ? unsubdivide(mesh, mod.iterations) : mesh;
  return planar(mesh, { angle: mod.angle, boundaries: mod.boundaries, keep: { normal: mod.delimitNormal, material: mod.delimitMaterial, seam: mod.delimitSeam, sharp: mod.delimitSharp, uv: mod.delimitUv } });
}

export function ocean(mesh, mod, ctx) {
  const at = (s, frame) => oceanOf(mesh, s, (s.time ?? 0) + ((frame - 1) / (ctx.fps ?? 24)) * (s.speed ?? 0), ctx.render);
  return mod.baked ? bakedOcean(mod, ctx, at) : at(mod, ctx.frame ?? 1);
}

/** A value of every edge or vertex by the name of its layer. */
const edgeLayer = (mesh, name) => { if (!name || name === 'bevel_weight_edge') return (key) => Number(mesh.marks?.bevel?.[key] ?? 0); const a = mesh.attributes?.[name]; if (!a || a.domain !== 'EDGE') return () => 0; const list = a.values ?? a; const at = new Map([...edgeMap(mesh).keys()].map((k, i) => [k, i])); return (key) => Number(list[at.get(key)] ?? 0); };
const vertLayer = (mesh, name) => { const a = mesh.attributes?.[name || 'bevel_weight_vert']; const list = a?.values ?? a; return (i) => Number(list?.[i] ?? 0); };
export function bevel(mesh, mod) {
  const limit = mod.limitMethod; const vertices = mod.affect === 'VERTICES';
  const w = limit === 'VGROUP' && mod.vertexGroup ? weightIn(mesh, mod.vertexGroup, mod.invertGroup) : null;
  let edgeWeight = () => 1; let vertWeight = () => 1;
  if (limit === 'WEIGHT') { edgeWeight = edgeLayer(mesh, mod.edgeWeight); vertWeight = vertLayer(mesh, mod.vertexWeight); }
  else if (limit === 'ANGLE') { const cos = Math.cos(mod.angle * RAD + 1e-7); edgeWeight = (key, e) => Number(v3.dot(faceNormal(mesh, mesh.faces[e.faces[0]]), faceNormal(mesh, mesh.faces[e.faces[1]])) < cos); }
  if (w) { vertWeight = (i) => (w(i) >= 0.5 ? w(i) : 0); edgeWeight = (key, e) => Number(w(e.a) >= 0.5 && w(e.b) >= 0.5); }
  const own = mod.profileType === 'CUSTOM' ? mod.customProfile ?? defaultProfile() : null;
  return bevelled(mesh, {
    width: mod.offsetType === 'PERCENT' ? mod.widthPct : mod.width, offsetType: mod.offsetType, segments: mod.segments, shape: mod.profile, vertices, edgeWeight, vertWeight, loopSlide: mod.loopSlide !== false, clamped: mod.useClampOverlap !== false,
    curve: own ? (n) => profilePoints(own, n) : null, outer: mod.miterOuter, inner: mod.miterInner, spread: mod.spread, cutoff: mod.vmeshMethod === 'CUTOFF',
    material: mod.material, seam: mod.markSeam, sharp: mod.markSharp, harden: mod.hardenNormals, strength: mod.faceStrengthMode,
  });
}

/** Type → (mesh, modifier, context) => mesh. The mesh given may come back as it is, and is never changed. */
export const GENERATE = { OCEAN: ocean, BEVEL: bevel, SUBSURF: subsurf, MIRROR: mirror, ARRAY: array, WELD: weld, MASK: mask, TRIANGULATE: triangulate, EDGE_SPLIT: edgeSplit, BUILD: build, SCREW: screw, SOLIDIFY: solidify, WIREFRAME: wireframe, DECIMATE: decimate, REMESH: remeshed };
