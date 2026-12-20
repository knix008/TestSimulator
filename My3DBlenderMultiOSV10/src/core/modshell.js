// Modifiers that build round a profile or a surface: turned profiles, walls with a thickness, and frames of bars.
import { assemble, facesOf } from './assemble.js';
import { compact, edgeKey, edgeMap, faceNormal, v3 } from './mesh.js';
import { weightIn, weldInto } from './modgen.js';
import { angleNormals } from './shrink.js';

const RAD = Math.PI / 180;
const AXES = { X: 0, Y: 1, Z: 2 };

// ─────────────── a profile turned round an axis
/** The chains edges make: [[edge, from, to], …] each, whether it comes back to its start, and whether it is the first one at a fork. */
function chains(edges, n) {
  const links = Array.from({ length: n }, () => []);
  edges.forEach(([a, b], i) => { links[a].push(i); links[b].push(i); });
  const done = new Uint8Array(edges.length);
  const taken = new Uint8Array(n);
  const out = [];
  const other = (i, v) => (edges[i][0] === v ? edges[i][1] : edges[i][0]);
  for (let s = 0; s < edges.length; s++) {
    if (done[s]) continue;
    let [v, e] = [edges[s][0], s];
    let round = false;
    for (;;) { const next = links[v].length === 2 ? links[v].find((x) => x !== e) : undefined; if (next === undefined) break; if (next === s) { round = true; v = edges[s][0]; break; } e = next; v = other(e, v); }
    const list = []; let free = !taken[v];
    for (;;) { if (links[v].length > 2) taken[v] = 1; const i = links[v].find((x) => !done[x]); if (i === undefined) break; done[i] = 1; const w = other(i, v); list.push([i, v, w]); v = w; if (links[v].length > 2) { if (taken[v]) free = false; taken[v] = 1; break; } }
    out.push({ list, round, free });
  }
  return out;
}
/** Which way round each edge of the profile goes, by how its chain runs past the place furthest from the axis. `at`: distance and height. */
function outward(edges, at, n, far) {
  const out = edges.slice();
  for (const { list, round, free } of chains(edges, n)) {
    let k = -1; // the furthest place, the last of equals
    const ring = [list[0][1], ...list.map((x) => x[2])]; if (round) ring.pop();
    ring.forEach((v, i) => { if (k < 0 || at[v][0] > at[ring[k]][0] || (at[v][0] === at[ring[k]][0] && v > ring[k])) k = i; });
    const rise = (j) => { const [p, q] = [at[ring[k]], at[ring[(j + ring.length) % ring.length]]]; return (q[1] - p[1]) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1); };
    const [before, after] = [round || k > 0 ? rise(k - 1) : null, round || k < ring.length - 1 ? rise(k + 1) : null];
    if (!free) { for (const [i] of list) out[i] = far < 0 ? [edges[i][1], edges[i][0]] : edges[i]; continue; }
    const turn = (before === null ? after > 0 : after === null ? before < 0 : before * after < 0 ? before < 0 : before > after);
    for (const [i, a, b] of list) out[i] = turn ? [b, a] : [a, b];
  }
  return out;
}
export function screw(mesh, mod, ctx) {
  const n = mesh.verts.length;
  if (!n) return mesh;
  const rounds = Math.max(1, mod.iterations ?? 1);
  const each = Math.max(2, ctx.render ? mod.renderSteps ?? mod.steps : mod.steps);
  const steps = each * rounds;
  const there = mod.object != null ? ctx.matrixInLocal?.(mod.object) : null;
  const axis = there ? v3.norm(there.slice(AXES[mod.axis] * 4, AXES[mod.axis] * 4 + 3)) : [0, 1, 2].map((k) => Number(k === AXES[mod.axis]));
  const centre = there ? there.slice(12, 15) : [0, 0, 0];
  let angle = mod.angle * RAD;
  let height = mod.height;
  if (there && mod.objectHeight) height = v3.dot(centre, axis);
  const closed = rounds === 1 && Math.abs(Math.abs(angle) - 2 * Math.PI) < 1e-5 && Math.abs(height) < 1e-6;
  angle *= rounds; height *= rounds;
  const rings = closed ? steps : steps + 1;
  const local = mesh.verts.map((v) => v3.sub(v, centre));
  const turn = (p, a) => { const [c, s] = [Math.cos(a), Math.sin(a)]; return v3.add(v3.add(v3.mul(p, c), v3.mul(v3.cross(axis, p), s)), v3.mul(axis, v3.dot(axis, p) * (1 - c))); };
  const verts = [];
  for (let s = 0; s < rings; s++) { const t = s / steps; for (const p of local) verts.push(v3.add(v3.add(turn(p, angle * t), centre), v3.mul(axis, height * t))); }
  // Edges go the way round their last face does.
  const held = new Map();
  mesh.faces.forEach((f, i) => f.forEach((a, k) => { const b = f[(k + 1) % f.length]; held.set(edgeKey(a, b), [a, b, i, k]); }));
  let edges = [...held.values()];
  for (const [a, b] of mesh.loose ?? []) edges.push([a, b]);
  const far = local.map((p) => { const z = v3.dot(p, axis); return [v3.len(v3.sub(p, v3.mul(axis, z))), z]; });
  if (mod.useNormalCalculate) { const side = outward(edges, far, n, angle); edges = edges.map((e, i) => (angle < 0 ? [side[i][1], side[i][0]] : side[i]).concat(e.slice(2))); }
  const alone = []; // what no edge holds draws a line
  const on = new Uint8Array(n); for (const [a, b] of edges) on[a] = on[b] = 1;
  for (let i = 0; i < n; i++) if (!on[i]) for (let s = 0; s < steps; s++) alone.push([s * n + i, ((s + 1) % rings) * n + i]);
  const faces = [];
  for (const [a, b, f, k] of edges) {
    const c = f === undefined ? undefined : [k, k + 1, k + 1, k].map((x) => x % mesh.faces[f].length);
    for (let s = 0; s < steps; s++) {
      const [p, q] = [s * n, ((s + 1) % rings) * n];
      const x = { v: [a + p, b + p, b + q, a + q], f, c: c && [...c], t: [s, s, s + 1, s + 1] };
      if (mod.useNormalFlip) { x.v.reverse(); x.c?.reverse(); x.t.reverse(); }
      faces.push(x);
    }
  }
  const from = Array.from({ length: verts.length }, (_, i) => i % n);
  let out = assemble(mesh, verts, from, faces, alone, { edgeFrom: () => null });
  const low = Math.min(...far.map((p) => p[1])); const tall = Math.max(...far.map((p) => p[1])) - low;
  for (const [k, l] of [out, ...(out.uvLayers ?? [])].entries()) {
    const own = k ? mesh.uvLayers[k - 1].uvs : mesh.uvs;
    if (!own) continue;
    // Each vertex has the place of its last corner, or stands as high in the map as it does in space.
    const at = far.map((p) => [0, mod.useStretchV ? (tall ? (p[1] - low) / tall : 0) : p[1]]);
    mesh.faces.forEach((f, i) => f.forEach((v, c) => { if (own[i]?.[c]) at[v] = own[i][c]; }));
    const share = mod.useStretchU ? 1 : angle / (2 * Math.PI);
    l.uvs = faces.map((x) => x.v.map((v, c) => [at[v % n][0] + (x.t[c] / steps) * share, at[v % n][1]]));
  }
  out.smooth = mod.useSmoothShade !== false;
  if (out.smooth) out.faceSmooth = undefined;
  if (mod.merge && Math.abs(height) < 1e-6) {
    const to = verts.map((_, i) => (far[i % n][0] <= mod.mergeDistance ? i % n : i));
    if (to.some((x, i) => x !== i)) out = weldInto(out, to);
  }
  return out;
}
// ─────────────── a wall of some thickness
const angleAt = (mesh, f, k) => { const [a, b, c] = [mesh.verts[f[(k + f.length - 1) % f.length]], mesh.verts[f[k]], mesh.verts[f[(k + 1) % f.length]]]; return between(v3.norm(v3.sub(a, b)), v3.norm(v3.sub(c, b))); };
/** The angle between two directions. */
const between = (a, b) => 2 * Math.asin(Math.min(1, v3.dist(a, b) / 2));
/** Normals that lie in the middle between the faces at each edge, more so the sharper it is. */
function edgeNormals(mesh, normals, flat) {
  const sum = mesh.verts.map(() => [0, 0, 0]);
  for (const e of edgeMap(mesh).values()) {
    let n = null;
    if (e.faces.length === 1) n = v3.mul(flat[e.faces[0]], Math.PI / 2);
    else if (e.faces.length === 2) { const [p, q] = [flat[e.faces[0]], flat[e.faces[1]]]; const a = between(p, q); if (a > 0) n = v3.mul(v3.norm(v3.add(p, q)), a); }
    if (n) for (const i of [e.a, e.b]) sum[i] = v3.add(sum[i], n);
  }
  return sum.map((n, i) => (v3.len(n) > 1e-12 ? v3.norm(n) : normals[i]));
}
const stretch = (c) => (c < 1e-8 ? 1 : 1 / c);
/**
 * What holds each vertex back from going further than the room round it: for the outer and the inner wall. With `flat`, walls that open at an
 * edge leave more room.
 */
function roomAt(mesh, most, flat) {
  const n = mesh.verts.length;
  const short = new Float64Array(n).fill(Infinity);
  const inner = new Float64Array(n).fill(Math.PI / 2);
  for (const e of edgeMap(mesh).values()) {
    const d = v3.dist(mesh.verts[e.a], mesh.verts[e.b]);
    let a = 0;
    if (flat && e.faces.length === 2) {
      const [p, q] = e.faces; const f = mesh.faces[p]; const ahead = f[(f.indexOf(e.a) + 1) % f.length] === e.b;
      const way = v3.norm(ahead ? v3.sub(mesh.verts[e.b], mesh.verts[e.a]) : v3.sub(mesh.verts[e.a], mesh.verts[e.b]));
      const [x, y] = [p, q].map((g) => v3.sub(flat[g], v3.mul(way, v3.dot(flat[g], way))));
      a = Math.atan2(v3.dot(v3.cross(x, y), way), v3.dot(x, y));
      if (a < 0) a += 2 * Math.PI;
    }
    for (const i of [e.a, e.b]) { short[i] = Math.min(short[i], d); inner[i] = Math.max(inner[i], a); }
  }
  const held = (room) => (room < most ? room / most : 1);
  if (!flat) { const all = short.map(held); return [all, all]; }
  return [-1, 1].map((side) => short.map((s, i) => { const c = Math.cos(side < 0 ? Math.PI - inner[i] / 2 : inner[i] / 2); return c > 0 ? held(s / c) : 1; }));
}
export function solidify(mesh, mod, ctx) {
  if (!mesh.verts.length) return mesh;
  return simpleWall(mesh, mod, ctx);
}
function simpleWall(mesh, mod, ctx) {
  const n = mesh.verts.length;
  const flat = mesh.faces.map((f) => faceNormal(mesh, f));
  let normals = angleNormals(mesh);
  if (mod.qualityNormals) normals = edgeNormals(mesh, normals, flat);
  const { thickness, offset } = mod;
  const far = new Float64Array(n).fill(1);
  if (mod.evenThickness) {
    const sum = new Float64Array(n); const all = new Float64Array(n);
    mesh.faces.forEach((f, i) => f.forEach((v, k) => { const a = Math.PI - angleAt(mesh, f, k); sum[v] += a * stretch(Math.abs(v3.dot(normals[v], flat[i]))); all[v] += a; }));
    for (let i = 0; i < n; i++) if (all[i]) far[i] = sum[i] / all[i];
  }
  const weight = weightIn(mesh, mod.vertexGroup, mod.invertGroup);
  const held = Boolean(mod.vertexGroup) && mesh.vgroups.some((g) => g.name === mod.vertexGroup);
  const least = held ? mod.groupFactor ?? 0 : 0;
  const share = Float64Array.from({ length: n }, (_, i) => weight(i) * (1 - least) + least);
  const room = mod.clamp > 0 ? roomAt(mesh, Math.abs(thickness) * mod.clamp, mod.clampAngle ? flat : null) : null;
  const walls = [(thickness * (offset + 1)) / 2, (thickness * (offset - 1)) / 2].map((d, k) => [d, room?.[k]]);
  if (thickness < 0 !== Boolean(mod.flip)) walls.reverse(); // turned inside out, the walls change places
  const verts = [];
  for (const [d, held] of walls) for (let i = 0; i < n; i++) verts.push(v3.add(mesh.verts[i], v3.mul(normals[i], d * far[i] * (held?.[i] ?? 1) * share[i])));
  const mat = (f, by) => Math.max(0, (mesh.faceMat?.[f] ?? 0) + by);
  const faces = [];
  faces.push(...facesOf(mesh));
  if (!mod.onlyRim) faces.push(...facesOf(mesh, (i) => i + n, true, (f) => ({ mat: mat(f, mod.materialOffset ?? 0) })));
  const edges = edgeMap(mesh);
  const open = [];
  if (mod.fillRim) mesh.faces.forEach((f, i) => f.forEach((a, k) => {
    const b = f[(k + 1) % f.length];
    if (edges.get(edgeKey(a, b)).faces.length !== 1) return;
    const c = [(k + 1) % f.length, k, k, (k + 1) % f.length];
    const v = [b, a, a + n, b + n];
    open.push([a, b]);
    faces.push({ v, f: i, c, mat: mat(i, mod.materialOffsetRim ?? 0) });
  }));
  const loose = mesh.loose ?? [];
  const out = assemble(mesh, verts, Array.from({ length: n * 2 }, (_, i) => i % n), faces, [...loose, ...(mod.onlyRim ? [] : loose.map(([a, b]) => [a + n, b + n]))]);
  const crease = (pairs, value) => { if (value > 0) for (const [a, b] of pairs) { const list = ((out.marks ??= {}).crease ??= {}); const k = edgeKey(a, b); list[k] = Math.min(1, (list[k] ?? 0) + value); } };
  const border = [...new Set(open.flat())];
  crease(open, mod.creaseOuter); crease(open.map(([a, b]) => [a + n, b + n]), mod.creaseInner); crease(border.map((a) => [a, a + n]), mod.creaseRim);
  if (mod.bevelConvex) {
    const list = ((out.marks ??= {}).bevel ??= {});
    for (const e of edges.values()) {
      if (e.faces.length !== 2) continue;
      const [p, q] = e.faces; const f = mesh.faces[p]; const ahead = f[(f.indexOf(e.a) + 1) % f.length] === e.b;
      const turn = v3.dot(v3.cross(flat[p], flat[q]), v3.sub(mesh.verts[ahead ? e.b : e.a], mesh.verts[ahead ? e.a : e.b]));
      if (Math.abs(turn) < 1e-9) continue;
      const k = turn > 0 === mod.bevelConvex > 0 ? edgeKey(e.a, e.b) : edgeKey(e.a + n, e.b + n);
      const value = Math.max(0, Math.min(1, (list[k] ?? 0) + mod.bevelConvex));
      if (value) list[k] = value; else delete list[k];
    }
  }
  const named = (name, list) => { const g = name && out.vgroups.find((x) => x.name === name); if (g) for (const i of list) g.w[i] = 1; };
  named(mod.shellGroup, Array.from({ length: n }, (_, i) => i + n)); named(mod.rimGroup, border.flatMap((i) => [i, i + n]));
  return mod.onlyRim ? compact(out) : out;
}

// ─────────────── bars along the edges
/** Which way into the face its corner points, and how much longer the diagonal is than the sides are far. */
function inCorner(mesh, f, k, n) {
  const at = mesh.verts[f[k]];
  const [p, q] = [v3.norm(v3.sub(at, mesh.verts[f[(k + f.length - 1) % f.length]])), v3.norm(v3.sub(mesh.verts[f[(k + 1) % f.length]], at))];
  let way = v3.sub(q, p);
  const turn = v3.dot(v3.cross(p, q), n);
  if (v3.len(way) < 1e-5) way = v3.cross(n, q); else if (turn < 0) way = v3.mul(way, -1);
  return [v3.norm(way), stretch(Math.sqrt(Math.max(0, (1 + v3.dot(p, q)) / 2)))];
}
export function wireframe(mesh, mod, ctx) {
  if (!mesh.faces.length) return mesh;
  const n = mesh.verts.length;
  const { thickness } = mod;
  const normals = angleNormals(mesh);
  const flat = mesh.faces.map((f) => faceNormal(mesh, f));
  const edges = edgeMap(mesh);
  const weight = weightIn(mesh, mod.vertexGroup, mod.invertGroup);
  const held = Boolean(mod.vertexGroup) && mesh.vgroups.some((g) => g.name === mod.vertexGroup);
  const least = held ? mod.groupFactor ?? 0 : 0;
  const wide = Float64Array.from({ length: n }, (_, i) => weight(i) * (1 - least) + least);
  if (mod.relativeOffset) {
    const sum = new Float64Array(n); const count = new Int32Array(n);
    for (const e of edges.values()) { const d = v3.dist(mesh.verts[e.a], mesh.verts[e.b]); for (const i of [e.a, e.b]) { sum[i] += d; count[i]++; } }
    for (let i = 0; i < n; i++) if (count[i]) wide[i] *= sum[i] / count[i];
  }
  const [low, high] = [(thickness * (mod.offset - 1)) / 2, (thickness * (mod.offset + 1)) / 2];
  const middle = (i) => v3.add(mesh.verts[i], v3.mul(normals[i], ((low + high) / 2) * wide[i]));
  const verts = mod.replace === false ? mesh.verts.map((v) => [...v]) : [];
  const from = verts.map((_, i) => i);
  const put = (p, i) => { verts.push(p); from.push(i); return verts.length - 1; };
  const used = new Set(mesh.faces.flat());
  const [inner, outer] = [new Int32Array(n), new Int32Array(n)];
  for (let i = 0; i < n; i++) if (used.has(i)) { inner[i] = put(v3.add(mesh.verts[i], v3.mul(normals[i], low * wide[i])), i); outer[i] = put(v3.add(mesh.verts[i], v3.mul(normals[i], high * wide[i])), i); }
  const open = (a, b) => edges.get(edgeKey(a, b)).faces.length === 1;
  // Where the surface ends, a point beyond its border.
  const ways = new Map();
  if (mod.boundary) mesh.faces.forEach((f, i) => f.forEach((a, k) => { const b = f[(k + 1) % f.length]; if (!open(a, b)) return; const way = v3.norm(v3.sub(mesh.verts[b], mesh.verts[a])); for (const v of [a, b]) { const l = ways.get(v); if (l) l.push([way, flat[i]]); else ways.set(v, [[way, flat[i]]]); } }));
  const beyond = new Map();
  const outside = (v) => {
    if (!beyond.has(v)) {
      // From the two sides of the border there (the first two, where more meet).
      const [[p, one], [q, two]] = ways.get(v); const up = v3.norm(v3.add(one, two));
      const sum = v3.norm(v3.cross(v3.add(p, q), up));
      const far = mod.evenThickness ? stretch(Math.abs(v3.dot(sum, v3.norm(v3.cross(q, up))))) : 1;
      beyond.set(v, put(v3.add(middle(v), v3.mul(sum, (thickness / 2) * wide[v] * far)), v));
    }
    return beyond.get(v);
  };
  const faces = mod.replace === false ? facesOf(mesh) : [];
  const crease = [];
  mesh.faces.forEach((f, i) => {
    const mat = Math.max(0, (mesh.faceMat?.[i] ?? 0) + (mod.materialOffset ?? 0));
    const m = f.length;
    const points = f.map((v, k) => {
      const [way, far] = inCorner(mesh, f, k, flat[i]);
      const p = put(v3.add(middle(v), v3.mul(way, (thickness / 2) * wide[v] * (mod.evenThickness ? far : 1))), v);
      const b = f[(k + 1) % m];
      if (mod.boundary && open(v, b)) { outside(v); outside(b); }
      return p;
    });
    const bars = (p, q, a, b, ka, kb) => {
      faces.push({ v: [p, q, inner[b], inner[a]], f: i, c: [ka, kb, kb, ka], mat }, { v: [q, p, outer[a], outer[b]], f: i, c: [kb, ka, ka, kb], mat });
      for (const [x, y] of [[p, inner[a]], [p, outer[a]], [q, inner[b]], [q, outer[b]]]) crease.push(edgeKey(x, y));
    };
    f.forEach((a, k) => {
      const j = (k + 1) % m; const b = f[j];
      bars(points[k], points[j], a, b, k, j);
      if (mod.boundary && open(a, b)) bars(outside(b), outside(a), b, a, j, k);
    });
  });
  const out = assemble(mesh, verts, from, faces, mod.replace === false ? mesh.loose ?? [] : [], { edgeFrom: (a, b) => (mod.replace === false && a < n && b < n ? [a, b] : null) });
  if (mod.useCrease) { const list = ((out.marks ??= {}).crease ??= {}); for (const k of crease) list[k] = Math.min(1, mod.creaseWeight); }
  return out;
}
