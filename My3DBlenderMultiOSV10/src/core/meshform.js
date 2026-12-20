// Operations that shape a mesh as a whole or along its edges: both sides alike, walls and wires, rings cut finer, loops beside loops, smoothing,
// the order of vertices and faces, and the values carried in them.
import { addVert, edgeKey, edgeMap, faceCenter, faceNormal, filterFaces, removeVerts, selVSet, selectExactly, selectedEdges, selectedFaces, v3 } from './mesh.js';
import { connectInFace, extrudeSelection, insertOnEdge } from './meshedit.js';
import { angleNormals, copyMarks, faceKit, insertAll, mixVert, plainNormals, reorder, shellFactors, tidyEdges, weld } from './meshkit.js';
import { angleOf, edgesAt, faceKeys, keyEnds, selectElements } from './meshsel.js';

const SIDES = { NEGATIVE_X: [0, -1], POSITIVE_X: [0, 1], NEGATIVE_Y: [1, -1], POSITIVE_Y: [1, 1], NEGATIVE_Z: [2, -1], POSITIVE_Z: [2, 1] };
const pickAll = (mesh, verts, faces = null) => {
  const set = new Set(verts);
  selectElements(mesh, { verts: [...set], edges: [...edgeMap(mesh)].flatMap(([key, e]) => (set.has(e.a) && set.has(e.b) ? [key] : [])), faces: faces ?? mesh.faces.flatMap((face, f) => (face.every((v) => set.has(v)) ? [f] : [])) });
};

// ─────────────── both sides alike

/** Cuts the selected faces and edges where they cross the plane across `axis` through the origin. Vertices nearer to it than `near` go onto it. */
export function cutAtMiddle(mesh, axis, near = 1e-4) {
  const sel = selVSet(mesh);
  const faces = new Set(selectedFaces(mesh));
  for (const v of sel) if (Math.abs(mesh.verts[v][axis]) <= near) { mesh.verts[v] = [...mesh.verts[v]]; mesh.verts[v][axis] = 0; }
  const at = (v) => mesh.verts[v][axis];
  const chosen = selectedEdges(mesh);
  const lines = new Set(chosen.map((e) => edgeKey(e.a, e.b)));
  for (const e of chosen) {
    const [a, b] = [at(e.a), at(e.b)];
    if (a * b >= 0) continue;
    const v = mixVert(mesh, e.a, e.b, a / (a - b));
    mesh.verts[v][axis] = 0;
    insertOnEdge(mesh, e.a, e.b, v, a / (a - b));
    sel.add(v);
    lines.add(edgeKey(e.a, v)); lines.add(edgeKey(v, e.b));
  }
  const todo = [...faces];
  while (todo.length) {
    const f = todo.pop();
    const face = mesh.faces[f];
    if (!face.some((v) => at(v) > 0) || !face.some((v) => at(v) < 0)) continue;
    // Corners on the plane in order along it; the pieces between two of them that run inside the face are cuts.
    const on = face.filter((v) => at(v) === 0);
    const along = v3.cross(faceNormal(mesh, face), [axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0]);
    on.sort((p, q) => v3.dot(v3.sub(mesh.verts[p], mesh.verts[q]), along));
    for (let i = 0; i + 1 < on.length; i++) {
      const [p, q] = [face.indexOf(on[i]), face.indexOf(on[i + 1])];
      const n = face.length;
      const [a, b] = [face[(p + 1) % n], face[(p + n - 1) % n]];
      if ((p + 1) % n === q || (q + 1) % n === p || at(a) * at(b) >= 0) continue;
      const g = connectInFace(mesh, f, on[i], on[i + 1]);
      if (g !== null) { faces.add(g); todo.push(f, g); lines.add(edgeKey(on[i], on[i + 1])); }
      break;
    }
  }
  return { sel, faces, lines };
}

/** Makes one side of the selection the mirror image of the other: what is on the far side goes, and a copy of the near side takes its place. */
export function symmetrize(mesh, direction = 'NEGATIVE_X', near = 1e-4) {
  const [axis, sign] = SIDES[direction];
  const { sel, faces, lines } = cutAtMiddle(mesh, axis, near);
  if (!sel.size) return false;
  const side = (v) => mesh.verts[v][axis] * sign;
  const far = new Set([...sel].filter((v) => side(v) < 0));
  // What hangs on the side that goes, goes with it, chosen or not.
  const gone = new Set(mesh.faces.flatMap((face, f) => (face.some((v) => far.has(v)) ? [f] : [])));
  const kept = [...faces].filter((f) => !gone.has(f));
  const kit = faceKit(mesh);
  const twin = new Map();
  const twinOf = (v) => {
    if (side(v) === 0) return v;
    if (!twin.has(v)) { const p = [...mesh.verts[v]]; p[axis] = -p[axis]; const w = kit.copy(v, p); twin.set(v, w); for (const key of mesh.shapeKeys ?? []) { key.verts[w] = [...key.verts[v]]; key.verts[w][axis] *= -1; } }
    return twin.get(v);
  };
  const edges = edgeMap(mesh);
  const doubled = new Set(kept);
  for (const e of edges.values()) if (e.faces.length && e.faces.every((f) => gone.has(f)) && !far.has(e.a) && !far.has(e.b)) (mesh.loose ??= []).push([e.a, e.b]);
  for (const [key, e] of edges) {
    if (!sel.has(e.a) || !sel.has(e.b) || side(e.a) < 0 || side(e.b) < 0 || (side(e.a) === 0 && side(e.b) === 0)) continue;
    if (!lines.has(key)) continue;
    if (!e.faces.some((f) => doubled.has(f))) (mesh.loose ??= []).push([twinOf(e.a), twinOf(e.b)]);
    copyMarks(mesh, key, edgeKey(twinOf(e.a), twinOf(e.b)));
  }
  for (const f of kept) {
    const face = mesh.faces[f];
    if (face.every((v) => side(v) === 0)) continue;
    const n = face.length;
    const g = kit.add([...face].reverse().map(twinOf), f, face.map((_, i) => n - 1 - i));
    const normals = mesh.cornerNormals?.[f];
    if (normals) mesh.cornerNormals[g] = [...normals].reverse().map((v) => { const m = [...v]; m[axis] = -m[axis]; return m; });
  }
  for (const v of sel) if (side(v) >= 0) twinOf(v);
  mesh.loose = (mesh.loose ?? []).filter(([a, b]) => !((far.has(a) && sel.has(b)) || (far.has(b) && sel.has(a))));
  const all = new Set([...sel].filter((v) => !far.has(v)).concat([...twin.values()]).map((v) => mesh.verts[v]));
  // What was made to meet the middle is not chosen with the rest.
  const ends = [...lines].flatMap((key) => { const [a, b] = keyEnds(key); if (far.has(a) || far.has(b)) return []; return [[a, b], [twinOf(a), twinOf(b)]]; }).map(([a, b]) => [mesh.verts[a], mesh.verts[b]]);
  const made = new Set([...twin].flatMap(([v, w]) => (v === w ? [] : [mesh.verts[w]])));
  filterFaces(mesh, (f) => !gone.has(f));
  const used = new Set(mesh.faces.flat());
  for (const [a, b] of mesh.loose ?? []) { used.add(a); used.add(b); }
  removeVerts(mesh, (v) => far.has(v) && !used.has(v));
  tidyEdges(mesh);
  pickAll(mesh, mesh.verts.flatMap((p, v) => (all.has(p) ? [v] : [])));
  if (mesh.selMode !== 'vert') {
    const fresh = mesh.verts.map((p) => made.has(p));
    const apart = (list) => list.every((v) => fresh[v]) || !list.some((v) => fresh[v]);
    const on = new Set(mesh.selV);
    const order = new Map(mesh.verts.map((p, v) => [p, v]));
    const still = edgeMap(mesh);
    const keys = ends.map((list) => list.map((p) => order.get(p))).filter(([a, b]) => a !== undefined && b !== undefined && apart([a, b])).map(([a, b]) => edgeKey(a, b)).filter((key) => still.has(key));
    selectExactly(mesh, { verts: [...on], edges: keys, faces: mesh.faces.flatMap((face, f) => (face.every((v) => on.has(v)) && apart(face) ? [f] : [])) });
  }
  return true;
}

/** Pairs each vertex with the one nearest to its mirror image, at most `far` away: -1 without one, itself on the middle. */
export function nearestAcross(verts, axis, far) {
  const cells = new Map();
  const size = Math.max(far, 1e-6);
  const id = (p) => p.map((x) => Math.floor(x / size));
  verts.forEach((p, i) => { const key = id(p).join(); if (!cells.has(key)) cells.set(key, []); cells.get(key).push(i); });
  return verts.map((p) => {
    const m = [...p]; m[axis] = -m[axis];
    const [x, y, z] = id(m);
    let best = -1;
    let d = far;
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const w of cells.get([x + i, y + j, z + k].join()) ?? []) { const r = v3.dist(verts[w], m); if (r < d || (r === d && best < 0)) { d = r; best = w; } }
    return best;
  });
}

/** Moves vertices that are nearly mirror images of each other so that they are. Returns { mirrored, middle, missing }. */
export function snapToSymmetry(mesh, direction = 'NEGATIVE_X', far = 0.05, factor = 0.5, center = true) {
  const [axis, sign] = SIDES[direction];
  const sel = selVSet(mesh);
  const pair = nearestAcross(mesh.verts, axis, far);
  const out = { mirrored: 0, middle: 0, missing: 0 };
  const done = new Set();
  for (const v of sel) {
    if (done.has(v)) continue;
    const w = pair[v];
    if (w < 0) { out.missing++; continue; }
    if (w === v || (pair[w] !== v && pair[w] !== -1 && pair[pair[w]] === w && pair[w] !== v && !sel.has(w))) {
      if (w === v) { if (center) { mesh.verts[v] = [...mesh.verts[v]]; mesh.verts[v][axis] = 0; } out.middle++; }
      continue;
    }
    if (pair[w] !== v) { out.missing++; continue; }
    const [a, b] = mesh.verts[v][axis] * sign > mesh.verts[w][axis] * sign ? [v, w] : [w, v];
    const flip = (p) => { const m = [...p]; m[axis] = -m[axis]; return m; };
    const to = v3.lerp(flip(mesh.verts[b]), mesh.verts[a], factor);
    const other = flip(to);
    mesh.verts[a] = to; mesh.verts[b] = other;
    done.add(v); done.add(w);
    out.mirrored++;
  }
  return out;
}

/**
 * Gives faces on the side of the X axis the `direction` names the UVs of their mirror images, themselves mirrored about the middle of the picture; with UVs selected, only between
 * faces all of whose UVs are. Returns how many.
 */
export function mirrorUVs(mesh, direction = 'POSITIVE', precision = 3) {
  if (!mesh.uvs) return 0;
  const near = 10 ** -precision;
  const at = new Map();
  const id = (p) => p.map((x) => Math.round(x / near)).join();
  mesh.verts.forEach((p, v) => at.set(id(p), v));
  const twin = mesh.verts.map(([x, y, z]) => at.get(id([-x, y, z])) ?? -1);
  const byVerts = new Map(mesh.faces.map((face, f) => [[...face].sort((a, b) => a - b).join(), f]));
  const chosen = new Set(selectedFaces(mesh));
  const picked = mesh.uvSel && Object.keys(mesh.uvSel).length ? mesh.uvSel : null;
  const whole = (f) => !picked || mesh.faces[f].every((_, i) => picked[`${f}:${i}`]);
  let count = 0;
  const before = mesh.uvs.slice();
  mesh.faces.forEach((face, f) => {
    const x = faceCenter(mesh, face)[0];
    if (!chosen.has(f) || (direction === 'POSITIVE' ? x < 0 : x > 0)) return;
    const other = face.map((v) => twin[v]);
    const g = byVerts.get([...other].sort((a, b) => a - b).join());
    if (g === undefined || other.includes(-1) || !before[g] || !whole(f) || !whole(g)) return;
    mesh.uvs[f] = other.map((v) => { const [s, t] = before[g][mesh.faces[g].indexOf(v)]; return [1 - s, t]; });
    count++;
  });
  return count;
}

// ─────────────── walls and wires

/** Gives the selected surface a thickness: a second skin that far below it, and walls round its rim. */
export function solidifySelected(mesh, thickness = 0.01) {
  const faces = selectedFaces(mesh);
  if (!faces.length) return false;
  const was = new Set(faces.flatMap((f) => mesh.faces[f]));
  const region = faces.map((f) => mesh.faces[f]);
  const edges = edgeMap(mesh);
  const inside = new Set(faces);
  // Normals by how sharply the surface bends over each edge; an edge of the rim counts as a right angle.
  const own = mesh.faces.map((face, f) => (inside.has(f) ? faceNormal(mesh, face) : null));
  const normals = mesh.verts.map(() => [0, 0, 0]);
  for (const [, e] of edges) {
    const on = e.faces.filter((f) => inside.has(f));
    if (!on.length) continue;
    const bend = on.length === 2 ? angleOf(own[on[0]], own[on[1]]) : Math.PI / 2;
    if (!bend) continue;
    const n = v3.mul(on.length === 2 ? v3.norm(v3.add(own[on[0]], own[on[1]])) : own[on[0]], bend);
    for (const v of [e.a, e.b]) normals[v] = v3.add(normals[v], n);
  }
  for (const f of faces) for (const v of mesh.faces[f]) { normals[v] = v3.norm(normals[v]); if (!v3.len(normals[v])) normals[v] = own[f]; }
  const shell = shellFactors(mesh, region, normals);
  const kit = faceKit(mesh);
  const dup = new Map();
  for (const v of was) dup.set(v, kit.copy(v));
  const made = [];
  for (const f of faces) made.push(kit.add([...mesh.faces[f]].reverse().map((v) => dup.get(v)), f, mesh.faces[f].map((_, i) => mesh.faces[f].length - 1 - i)));
  for (const f of faces) { const face = kit.old.faces[f]; face.forEach((a, i) => { const b = face[(i + 1) % face.length]; if (edges.get(edgeKey(a, b)).faces.filter((g) => inside.has(g)).length === 1) kit.add([b, a, dup.get(a), dup.get(b)], f); }); }
  for (const [key, e] of edges) if (dup.has(e.a) && dup.has(e.b)) copyMarks(mesh, key, edgeKey(dup.get(e.a), dup.get(e.b)));
  for (const v of was) mesh.verts[dup.get(v)] = v3.sub(mesh.verts[v], v3.mul(normals[v], thickness * shell[v]));
  selectElements(mesh, { faces: made, edges: made.flatMap((f) => faceKeys(mesh.faces[f])), verts: made.flatMap((f) => mesh.faces[f]) });
  return true;
}

/** Bars along the edges of the selected faces. `offset` shifts them along the normals: -1 inside, 1 outside. */
export function wireframeSelected(mesh, { thickness = 0.01, offset = 0.01, boundary = true, even = true, relative = false, replace = true, crease = false, creaseWeight = 0.01 } = {}) {
  const faces = selectedFaces(mesh);
  if (!faces.length) return false;
  const region = new Set(faces);
  const rings = faces.map((f) => [...mesh.faces[f]]);
  const edges = edgeMap(mesh);
  const normals = angleNormals(mesh);
  const kit = faceKit(mesh);
  const low = -((1 - offset) / 2) * thickness;
  const high = thickness + low;
  const middle = (low + high) / 2;
  const verts = [...new Set(rings.flat())];
  const around = edgesAt(mesh, edges);
  const size = new Map(verts.map((v) => [v, relative ? around[v].reduce((s, key) => { const e = edges.get(key); return s + v3.dist(mesh.verts[e.a], mesh.verts[e.b]); }, 0) / around[v].length : 1]));
  const pos = new Map();
  const neg = new Map();
  const base = mesh.verts.map((p) => [...p]);
  for (const v of verts) {
    const k = size.get(v);
    neg.set(v, replace ? v : kit.copy(v));
    pos.set(v, kit.copy(v, v3.add(base[v], v3.mul(normals[v], high * k))));
  }
  const rim = new Map();
  for (const [, e] of edges) if (e.faces.filter((f) => region.has(f)).length === 1) { for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) { if (!rim.has(a)) rim.set(a, []); rim.get(a).push([b, e.faces.find((f) => region.has(f))]); } }
  // The corner of the opening inside a face.
  const inner = (a, p, b, n) => { const [x, y] = [v3.norm(v3.sub(a, p)), v3.norm(v3.sub(b, p))]; const flat = angleOf(x, y); let t = v3.norm(v3.add(x, y)); if (!v3.len(t) || Math.PI - flat < 1e-5) t = v3.norm(v3.cross(n, v3.sub(b, a))); if (v3.dot(v3.cross(y, x), n) < 0) t = v3.mul(t, -1); return [t, even ? 1 / Math.max(1e-3, Math.sin(flat / 2)) : 1]; };
  const made = [];
  const outer = new Map();
  if (boundary) for (const [v, list] of rim) {
    if (list.length !== 2) { outer.set(v, null); continue; }
    // Out of the faces on both edges of the rim.
    const ways = list.map(([w, f]) => { const face = kit.old.faces[f]; const t = v3.cross(faceNormal({ verts: base }, face), v3.norm(v3.sub(base[w], base[v]))); return face[(face.indexOf(v) + 1) % face.length] === w ? v3.mul(t, -1) : t; });
    const t = v3.norm(v3.add(...ways));
    const k = even ? 1 / Math.max(1e-3, v3.dot(ways[0], t)) : 1;
    outer.set(v, kit.copy(v, v3.add(v3.add(base[v], v3.mul(t, (thickness / 2) * k * size.get(v))), v3.mul(normals[v], middle * size.get(v)))));
  }
  for (const [i, f] of faces.entries()) {
    const ring = rings[i];
    const n = faceNormal({ verts: base }, ring);
    const holes = ring.map((v, k) => { const [t, s] = inner(base[ring[(k + ring.length - 1) % ring.length]], base[v], base[ring[(k + 1) % ring.length]], n); return kit.copy(v, v3.add(v3.add(base[v], v3.mul(t, (thickness / 2) * s * size.get(v))), v3.mul(normals[v], middle * size.get(v)))); });
    ring.forEach((v, k) => {
      const j = (k + 1) % ring.length;
      const w = ring[j];
      made.push(kit.add([pos.get(v), pos.get(w), holes[j], holes[k]], f), kit.add([neg.get(w), neg.get(v), holes[k], holes[j]], f));
      if (edges.get(edgeKey(v, w)).faces.filter((g) => region.has(g)).length !== 1) return;
      if (boundary && outer.get(v) != null && outer.get(w) != null) made.push(kit.add([pos.get(w), pos.get(v), outer.get(v), outer.get(w)], f), kit.add([neg.get(v), neg.get(w), outer.get(w), outer.get(v)], f));
    });
  }
  for (const v of verts) mesh.verts[neg.get(v)] = v3.add(base[v], v3.mul(normals[v], low * size.get(v)));
  if (crease) for (const [, e] of edges) if (pos.has(e.a) && pos.has(e.b)) for (const side of [pos, neg]) ((mesh.marks ??= {}).crease ??= {})[edgeKey(side.get(e.a), side.get(e.b))] = creaseWeight;
  const refs = made.map((f) => mesh.faces[f]);
  if (replace) filterFaces(mesh, (f) => !region.has(f));
  tidyEdges(mesh);
  const set = new Set(refs);
  const now = mesh.faces.flatMap((face, f) => (set.has(face) ? [f] : []));
  selectElements(mesh, { faces: now, edges: now.flatMap((f) => faceKeys(mesh.faces[f])), verts: now.flatMap((f) => mesh.faces[f]) });
  return true;
}

// ─────────────── rings and loops

const PROFILES = {
  SMOOTH: (t) => 3 * t * t - 2 * t * t * t, SPHERE: (t) => Math.sqrt(Math.max(0, 2 * t - t * t)), ROOT: (t) => Math.sqrt(t), INVERSE_SQUARE: (t) => t * (2 - t), SHARP: (t) => t * t, LINEAR: (t) => t,
};

/**
 * Cuts the selected ring of edges `cuts` times. `how`: LINEAR spaces the cuts evenly, PATH bends them in an arc from loop to loop, SURFACE follows the
 * faces beyond. `smooth`: how strongly; `profile`: how much thicker (or thinner) the tube gets in the middle, over `shape`.
 */
export function subdivideRing(mesh, { cuts = 10, how = 'PATH', smooth = 1, profile = 0, shape = 'SMOOTH' } = {}) {
  const chosen = new Set(selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)));
  const edges = edgeMap(mesh);
  // Quads with two opposite edges chosen join ring edges to each other.
  const quads = mesh.faces.flatMap((face, f) => (face.length === 4 && [0, 1].some((i) => chosen.has(edgeKey(face[i], face[i + 1])) && chosen.has(edgeKey(face[i + 2], face[(i + 3) % 4])) && !chosen.has(edgeKey(face[i + 1], face[i + 2])) && !chosen.has(edgeKey(face[(i + 3) % 4], face[i]))) ? [f] : []));
  if (!quads.length || !cuts) return false;
  const side = new Map();
  const rungs = [];
  const done = new Set();
  for (const first of quads) {
    if (done.has(first)) continue;
    const ring = [];
    const queue = [first];
    done.add(first);
    const put = (a, b) => { const key = edgeKey(a, b); if (!side.has(key)) { side.set(key, [a, b]); ring.push(key); } };
    while (queue.length) {
      const f = queue.shift();
      const face = mesh.faces[f];
      const i = chosen.has(edgeKey(face[0], face[1])) ? 0 : 1;
      const [a, b, c, d] = [face[i], face[i + 1], face[i + 2], face[(i + 3) % 4]];
      const known = side.get(edgeKey(a, b)) ?? side.get(edgeKey(d, c));
      const turned = known && (known[0] === b || known[0] === c);
      if (turned) { put(b, a); put(c, d); } else { put(a, b); put(d, c); }
      for (const key of [edgeKey(a, b), edgeKey(c, d)]) for (const g of edges.get(key).faces) if (!done.has(g) && quads.includes(g)) { done.add(g); queue.push(g); }
    }
    rungs.push(ring);
  }
  // The way a surface leaves the loop at a vertex: on from the faces beyond, or along the ring's own where there are none.
  const inRing = new Set(quads);
  const away = new Map();
  const leave = (v, w) => {
    if (away.has(v)) return away.get(v);
    const loopEdges = around[v].filter((key) => !chosen.has(key) && edges.get(key).faces.some((f) => inRing.has(f)));
    const sum = (inside) => loopEdges.reduce((s, key) => {
      const e = edges.get(key);
      for (const f of e.faces) if (inRing.has(f) === inside) {
        const face = mesh.faces[f];
        const [a, b] = face[(face.indexOf(e.a) + 1) % face.length] === e.b ? [e.a, e.b] : [e.b, e.a];
        const t = v3.cross(faceNormal(mesh, face), v3.norm(v3.sub(mesh.verts[b], mesh.verts[a])));
        s = v3.add(s, inside ? t : v3.mul(t, -1));
      }
      return s;
    }, [0, 0, 0]);
    let d = v3.norm(sum(false));
    if (!v3.len(d)) d = v3.norm(sum(true));
    if (!v3.len(d)) d = v3.norm(v3.sub(mesh.verts[w], mesh.verts[v]));
    away.set(v, d);
    return d;
  };
  const around = edgesAt(mesh, edges);
  const cutAt = new Map();
  for (const ring of rungs) {
    const ends = [0, 1].map((k) => ring.map((key) => side.get(key)[k]));
    const loop = ends.map((list) => {
      // Its middle, long edges counting for more, and its plane, turned towards the other one.
      const order = orderRing(mesh, ring, side, quads, list);
      let [c, total] = [[0, 0, 0], 0];
      order.forEach((v, i) => { const w = v3.dist(mesh.verts[v], mesh.verts[order.at(i - 1)]) + v3.dist(mesh.verts[v], mesh.verts[order[(i + 1) % order.length]]); c = v3.add(c, v3.mul(mesh.verts[v], w)); total += w; });
      c = v3.mul(c, 1 / (total || 1));
      const n = order.reduce((s, v, i) => v3.add(s, v3.cross(v3.sub(mesh.verts[v], c), v3.sub(mesh.verts[order[(i + 1) % order.length]], c))), [0, 0, 0]);
      return { c, n: v3.norm(n) };
    });
    const across = v3.sub(loop[1].c, loop[0].c);
    const dist = v3.len(across);
    for (const l of loop) if (!v3.len(l.n)) l.n = v3.norm(across);
    for (const l of loop) if (v3.dot(l.n, across) < 0) l.n = v3.mul(l.n, -1);
    const handle = handleLength(dist, -v3.dot(loop[0].n, loop[1].n)) * smooth;
    const curve = (t, p0, d0, p1, d1) => { const u = 1 - t; const [b, c] = [v3.add(p0, d0), v3.sub(p1, d1)]; return [0, 1, 2].map((k) => u * u * u * p0[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * p1[k]); };
    const path = [loop[0].c, v3.mul(loop[0].n, handle), loop[1].c, v3.mul(loop[1].n, handle)];
    const stops = Array.from({ length: cuts + 2 }, (_, i) => curve(i / (cuts + 1), ...path));
    const heading = (i) => v3.norm(v3.add(v3.norm(v3.sub(stops[i], stops[i - 1])), v3.norm(v3.sub(stops[i + 1], stops[i]))));
    for (const key of ring) {
      const [a, b] = side.get(key);
      const [p, q] = [mesh.verts[a], mesh.verts[b]];
      const list = [];
      for (let i = 1; i <= cuts; i++) {
        const t = i / (cuts + 1);
        let at = v3.lerp(p, q, t);
        if (how === 'PATH') {
          const [c, n] = [stops[i], heading(i)];
          const [r0, r1] = [turnTo(v3.sub(p, loop[0].c), loop[0].n, n), turnTo(v3.sub(q, loop[1].c), loop[1].n, n)];
          at = v3.add(c, v3.lerp(r0, r1, t));
        } else if (how === 'SURFACE') {
          const [out, back] = [leave(a, b), leave(b, a)];
          const far = handleLength(v3.dist(p, q), v3.dot(out, back)) * smooth;
          at = curve(t, p, v3.mul(out, far), q, v3.mul(back, -far));
        }
        if (profile) { const half = t < 0.5 ? t * 2 : (1 - t) * 2; const c = how === 'PATH' ? curve(t, ...path) : v3.lerp(loop[0].c, loop[1].c, t); at = v3.add(c, v3.mul(v3.sub(at, c), 1 + profile * PROFILES[shape](half))); }
        list.push(at);
      }
      cutAt.set(key, list);
    }
  }
  const made = new Map();
  for (const [key, list] of cutAt) {
    const [a, b] = side.get(key);
    const line = list.map((p, i) => mixVert(mesh, a, b, (i + 1) / (cuts + 1), p));
    made.set(key, line);
    let from = a;
    line.forEach((v, i) => { insertOnEdge(mesh, from, b, v, 1 / (cuts + 1 - i)); from = v; });
  }
  const keys = [];
  const refs = quads.map((f) => [...mesh.faces[f]]);
  quads.forEach((f, q) => {
    let now = f;
    const on = [...made].filter(([, line]) => refs[q].includes(line[0]));
    if (on.length !== 2) return;
    const [A, B] = [on[0][1], on[1][1]];
    for (let i = 0; i < cuts; i++) { const at = [now, mesh.faces.length - 1].find((g) => mesh.faces[g].includes(A[i]) && mesh.faces[g].includes(B[i])); const g = connectInFace(mesh, at, A[i], B[i]); keys.push(edgeKey(A[i], B[i])); if (g !== null && i + 1 < cuts) now = [at, g].find((x) => mesh.faces[x].includes(A[i + 1]) && mesh.faces[x].includes(B[i + 1])) ?? now; }
  });
  tidyEdges(mesh);
  const rails = [...made].flatMap(([key, line]) => { const [a, b] = side.get(key); const run = [a, ...line, b]; return run.slice(1).map((v, i) => edgeKey(run[i], v)); });
  const verts = new Set(rails.flatMap(keyEnds));
  // In edge mode the pieces of the chosen edges stay chosen, but of their points only the old ends, as in the reference program.
  if (mesh.selMode === 'edge') selectExactly(mesh, { verts: [...new Set([...made.keys()].flatMap((key) => side.get(key)))], edges: rails, ends: false }); else pickAll(mesh, verts);
  return true;
}
/** How far the handles of a curve between two ends reach. `facing`: the cosine between the ways out of both, -1 when they point at each other. */
function handleLength(dist, facing) {
  const t = Math.min(1, 1 + facing);
  return (dist / 2) * ((4 / 3) * t + 0.75 * (1 - t));
}
/** The vertices of one side of a ring in the order they follow each other. */
function orderRing(mesh, ring, side, quads, list) {
  const set = new Set(list);
  const next = new Map();
  for (const f of quads) { const face = mesh.faces[f]; face.forEach((v, i) => { const w = face[(i + 1) % 4]; if (set.has(v) && set.has(w)) { if (!next.has(v)) next.set(v, []); if (!next.has(w)) next.set(w, []); next.get(v).push(w); next.get(w).push(v); } }); }
  const out = [];
  let v = [...next.keys()].find((x) => next.get(x).length === 1) ?? list[0];
  let from = null;
  while (v !== undefined && !out.includes(v)) { out.push(v); const w = (next.get(v) ?? []).find((x) => x !== from && !out.includes(x)); from = v; v = w; }
  return out;
}
/** Turns a vector by the shortest turn that takes one direction to another. */
function turnTo(r, from, to) {
  const axis = v3.cross(from, to);
  const sin = v3.len(axis);
  const cos = v3.dot(from, to);
  if (sin < 1e-9) return r;
  const k = v3.mul(axis, 1 / sin);
  return v3.add(v3.add(v3.mul(r, cos), v3.mul(v3.cross(k, r), sin)), v3.mul(k, v3.dot(k, r) * (1 - cos)));
}

/**
 * A loop on either side of the selected edges, at `slide` of the way along the edges that leave them (0: on top of them, ready to be slid).
 * `cap`: where a selected line ends, its two new loops are joined round the end.
 */
export function offsetLoops(mesh, { cap = false, slide = 0 } = {}) {
  const picked = selectedEdges(mesh);
  if (!picked.length) return false;
  const chosen = new Set(picked.map((e) => edgeKey(e.a, e.b)));
  const edges = edgeMap(mesh);
  const around = edgesAt(mesh, edges);
  const line = new Map();
  for (const e of picked) for (const v of [e.a, e.b]) line.set(v, (line.get(v) ?? 0) + 1);
  // A vertex on every edge that leaves the line; at its ends only on those beside it, unless they are to be closed.
  const onEdge = new Map();
  const leaving = new Map();
  for (const [v, count] of line) {
    const beside = new Set(around[v].filter((key) => chosen.has(key)).flatMap((key) => edges.get(key).faces));
    for (const key of around[v]) {
      if (chosen.has(key)) continue;
      const e = edges.get(key);
      if (count === 1 && !cap && !e.faces.some((f) => beside.has(f))) continue;
      const w = e.a === v ? e.b : e.a;
      const t = line.has(w) ? Math.min(slide, 0.5) : slide;
      const n = mixVert(mesh, v, w, t);
      leaving.set(n, v);
      if (!onEdge.has(key)) onEdge.set(key, []);
      onEdge.get(key).push([v < w ? t : 1 - t, n, v < w ? 0 : 1]);
    }
  }
  for (const [key, list] of onEdge) onEdge.set(key, list.sort((p, q) => p[0] - q[0] || p[2] - q[2]).map(([t, n], k) => [t + k * 1e-12, n]));
  insertAll(mesh, onEdge);
  const fresh = [];
  const count = mesh.faces.length;
  for (let f = 0; f < count; f++) {
    for (let again = true; again;) {
      again = false;
      const face = mesh.faces[f];
      const n = face.length;
      for (let i = 0; i < n && !again; i++) {
        const v = leaving.get(face[i]);
        if (v === undefined || face[(i + 1) % n] !== v) continue;
        // The stretch of the line up to the next new vertex.
        const run = [v];
        while (run.length < n && chosen.has(edgeKey(run.at(-1), face[(i + 1 + run.length) % n]))) run.push(face[(i + 1 + run.length) % n]);
        const last = face[(i + 1 + run.length) % n];
        if (last === face[i] || leaving.get(last) !== run.at(-1) || run.length + 2 >= n) continue;
        const inner = run.slice(1, -1).map((w, k) => {
          const d = v3.add(v3.sub(mesh.verts[run[k]], mesh.verts[w]), v3.sub(mesh.verts[run[k + 2]], mesh.verts[w]));
          return mixVert(mesh, w, w, 0, v3.add(mesh.verts[w], v3.mul(d, slide)));
        });
        const kit = faceKit(mesh);
        inner.forEach((w, k) => { if (!slide) kit.alias.set(w, run[k + 1]); });
        const rest = [];
        for (let k = (i + 1 + run.length) % n; k !== i; k = (k + 1) % n) rest.push(face[k]);
        rest.push(face[i]);
        kit.set(f, [...rest, ...inner]);
        kit.add([face[i], ...run, last, ...[...inner].reverse()], f);
        const path = [face[i], ...inner, last];
        for (let k = 1; k < path.length; k++) fresh.push(edgeKey(path[k - 1], path[k]));
        again = true;
      }
    }
  }
  tidyEdges(mesh);
  if (mesh.selMode === 'face') mesh.selMode = 'edge';
  selectElements(mesh, { edges: [...new Set(fresh)], verts: mesh.selMode === 'vert' ? [...new Set(fresh.flatMap(keyEnds))] : [] });
  return fresh.length;
}

// ─────────────── order

/** Puts the selected vertices, faces or loose edges into another order; the rest keep their numbers. `keyOf` of a place gives what to sort by. */
export function sortElements(mesh, type, elements, { reverse = false, seed = 0, keyOf = null } = {}) {
  const selV = selVSet(mesh);
  const selF = new Set(selectedFaces(mesh));
  const random = (n) => { let x = (seed * 7919 + 12345) >>> 0; return Array.from({ length: n }, () => { x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) >>> 0; x ^= x >>> 13; return (x >>> 0) / 4294967296; }); };
  const orderOf = (count, chosen, place, extra) => {
    const ids = Array.from({ length: count }, (_, i) => i);
    const on = ids.filter((i) => chosen.has(i));
    if (type === 'SELECTED') { const [p, q] = [on, ids.filter((i) => !chosen.has(i))]; return reverse ? [...q, ...p] : [...p, ...q]; }
    let sorted;
    if (type === 'REVERSE') sorted = [...on].reverse();
    else {
      const rnd = type === 'RANDOMIZE' ? random(on.length) : null;
      const value = new Map(on.map((i, k) => [i, rnd ? rnd[k] : type === 'MATERIAL' ? extra?.(i) ?? 0 : keyOf(place(i))]));
      sorted = [...on].sort((a, b) => (value.get(a) - value.get(b)) * (reverse ? -1 : 1) || a - b);
    }
    const out = [...ids];
    on.forEach((slot, k) => { out[slot] = sorted[k]; });
    return out;
  };
  let done = false;
  if (elements.includes('VERT') && type !== 'MATERIAL') { reorder(mesh, orderOf(mesh.verts.length, selV, (i) => mesh.verts[i]), null); done = true; }
  if (elements.includes('FACE')) { reorder(mesh, null, orderOf(mesh.faces.length, selF, (f) => faceCenter(mesh, mesh.faces[f]), (f) => mesh.faceMat?.[f] ?? 0)); done = true; }
  if (elements.includes('EDGE') && type !== 'MATERIAL' && mesh.loose?.length) { const now = selVSet(mesh); const chosen = new Set(mesh.loose.flatMap(([a, b], i) => (now.has(a) && now.has(b) ? [i] : []))); mesh.loose = orderOf(mesh.loose.length, chosen, (i) => v3.lerp(mesh.verts[mesh.loose[i][0]], mesh.verts[mesh.loose[i][1]], 0.5)).map((i) => mesh.loose[i]); done = true; }
  return done;
}

// ─────────────── shading and normals

/** Selected faces become smooth or flat by themselves. */
export function shadeFaces(mesh, smooth, faces = selectedFaces(mesh)) {
  if (!faces.length) return false;
  const list = mesh.faces.map((_, f) => Boolean(mesh.faceSmooth?.[f] ?? mesh.smooth));
  for (const f of faces) list[f] = smooth;
  if (list.every((x) => x === list[0])) { [mesh.smooth] = list; delete mesh.faceSmooth; } else mesh.faceSmooth = list;
  return true;
}

/** Edges that bend more than `limit` (radians) become sharp. `extend`: those that are sharp already stay so. */
export function sharpByAngle(mesh, limit, extend = false) {
  let count = 0;
  for (const e of selectedEdges(mesh)) {
    if (e.faces.length !== 2) continue;
    const key = edgeKey(e.a, e.b);
    const sharp = angleOf(faceNormal(mesh, mesh.faces[e.faces[0]]), faceNormal(mesh, mesh.faces[e.faces[1]])) > limit || (extend && Boolean(mesh.marks?.sharp?.[key]));
    if (sharp) ((mesh.marks ??= {}).sharp ??= {})[key] = true; else if (mesh.marks?.sharp) delete mesh.marks.sharp[key];
    count++;
  }
  return count;
}

/** The corners round a vertex in groups that share a normal: nothing sharp and no flat face between them. */
export function cornerFans(mesh, v, list, { flat = true } = {}) {
  const parent = new Map(list.map((c) => [c, c]));
  const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
  const smooth = (f) => Boolean(mesh.faceSmooth?.[f] ?? mesh.smooth);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const [p, q] = [list[i], list[j]];
    if (flat && (!smooth(p.f) || !smooth(q.f))) continue;
    const ends = (c) => { const face = mesh.faces[c.f]; return [face[(c.k + 1) % face.length], face[(c.k + face.length - 1) % face.length]]; };
    const other = ends(q);
    for (const w of ends(p)) if (other.includes(w) && !mesh.marks?.sharp?.[edgeKey(v, w)]) parent.set(find(q), find(p));
  }
  const out = new Map();
  for (const c of list) { const r = find(c); if (!out.has(r)) out.set(r, []); out.get(r).push(c); }
  return [...out.values()];
}

/**
 * The corners whose normals an operator changes: all at the selected vertices; with edges selected those beside one of them, with faces selected
 * those inside them. `around`: every corner at those vertices whatever is selected.
 */
export function editedCorners(mesh, around = false) {
  const verts = selVSet(mesh);
  const faces = mesh.selMode === 'face' && !around ? new Set(selectedFaces(mesh)) : null;
  const edges = mesh.selMode === 'edge' && !around ? new Set(selectedEdges(mesh).map((e) => edgeKey(e.a, e.b))) : null;
  const out = new Map();
  mesh.faces.forEach((face, f) => {
    if (faces && !faces.has(f)) return;
    face.forEach((v, k) => {
      if (!verts.has(v)) return;
      if (edges && !edges.has(edgeKey(v, face[(k + 1) % face.length])) && !edges.has(edgeKey(v, face[(k + face.length - 1) % face.length]))) return;
      if (!out.has(v)) out.set(v, []);
      out.get(v).push({ f, k });
    });
  });
  return out;
}
const cornersByVertex = (mesh) => {
  const at = mesh.verts.map(() => []);
  mesh.faces.forEach((face, f) => face.forEach((v, k) => at[v].push({ f, k })));
  return at;
};
/** Every corner has a normal of its own from here on. */
export function ownNormals(mesh) {
  if (!mesh.cornerNormals) mesh.cornerNormals = plainNormals(mesh);
  return mesh.cornerNormals;
}

/**
 * Gives the normals at each selected vertex to `fn(v, corners, normals)`, which returns one for all of them or a list. Corners that share a normal
 * with a changed one get it too.
 */
export function changeNormals(mesh, fn, around = false) {
  const corners = editedCorners(mesh, around);
  if (!corners.size) return false;
  const normals = ownNormals(mesh);
  const before = normals.map((list) => list.map((n) => [...n]));
  const at = cornersByVertex(mesh);
  for (const [v, list] of corners) {
    const out = fn(v, list, before);
    if (!out) continue;
    const made = list.map((_, i) => v3.norm(Array.isArray(out[0]) ? out[i] : out));
    for (const fan of cornerFans(mesh, v, at[v])) {
      const i = list.findIndex((c, j) => v3.len(made[j]) && fan.some((d) => d.f === c.f && d.k === c.k));
      if (i >= 0) for (const c of fan) normals[c.f][c.k] = [...made[i]];
    }
  }
  return true;
}

/** Averages the faces round each selected vertex into one normal. `how`: FACE_AREA and CORNER_ANGLE, the big (or wide) ones first; CUSTOM_NORMAL, what smooth shading gives. */
export function averageNormals(mesh, how = 'CUSTOM_NORMAL', weight = 50, threshold = 0.01) {
  const normals = mesh.faces.map((face) => faceNormal(mesh, face));
  const area = (f) => { const face = mesh.faces[f]; let s = [0, 0, 0]; for (let i = 1; i + 1 < face.length; i++) s = v3.add(s, v3.cross(v3.sub(mesh.verts[face[i]], mesh.verts[face[0]]), v3.sub(mesh.verts[face[i + 1]], mesh.verts[face[0]]))); return v3.len(s) / 2; };
  let base = weight / 50;
  if (weight === 100) base = 32767; else if (weight === 1) base = 1 / 32767; else if ((base - 1) * 25 > 1) base = (base - 1) * 25;
  const plain = how === 'CUSTOM_NORMAL' ? plainNormals(mesh) : null;
  const at = cornersByVertex(mesh);
  return changeNormals(mesh, (v, list) => {
    if (plain) return list.map((c) => plain[c.f][c.k]);
    const out = new Array(list.length);
    for (const fan of cornerFans(mesh, v, at[v])) {
      const value = (c) => { if (how === 'FACE_AREA') return area(c.f); const face = mesh.faces[c.f]; const way = (d) => v3.norm(v3.sub(mesh.verts[face[(c.k + d + face.length) % face.length]], mesh.verts[v])); return angleOf(way(1), way(-1)); };
      const order = fan.map((c) => [value(c), c]).sort((p, q) => q[0] - p[0]);
      let [current, step, sum] = [order[0][0], 0, [0, 0, 0]];
      for (const [x, c] of order) { if (Math.abs(1 / current - 1 / x) > threshold) { step++; current = x; } sum = v3.add(sum, v3.mul(normals[c.f], x / base ** step)); }
      for (const c of fan) { const i = list.findIndex((x) => x.f === c.f && x.k === c.k); if (i >= 0) out[i] = sum; }
    }
    return out;
  }, true);
}

/** Selected edges stop being sharp, and the corners round each selected vertex that this joins get the mean of their normals. */
export function mergeNormals(mesh) {
  ownNormals(mesh);
  for (const e of selectedEdges(mesh)) if (mesh.marks?.sharp) delete mesh.marks.sharp[edgeKey(e.a, e.b)];
  const at = cornersByVertex(mesh);
  return changeNormals(mesh, (v, list, before) => {
    const out = new Map(cornerFans(mesh, v, at[v]).flatMap((fan) => { const sum = fan.reduce((s, c) => v3.add(s, before[c.f][c.k]), [0, 0, 0]); return fan.map((c) => [`${c.f}:${c.k}`, sum]); }));
    return list.map((c) => out.get(`${c.f}:${c.k}`));
  }, true);
}
/** Selected edges become sharp, and the faces on their two sides get normals of their own there. */
export function splitNormalsAt(mesh) {
  const edges = selectedEdges(mesh);
  if (edges.length) { const sharp = (mesh.marks ??= {}).sharp ??= {}; for (const e of edges) sharp[edgeKey(e.a, e.b)] = true; }
  const normals = mesh.faces.map((face) => faceNormal(mesh, face));
  const at = cornersByVertex(mesh);
  return changeNormals(mesh, (v, list) => {
    const fans = cornerFans(mesh, v, at[v]).map((fan) => [fan, fan.reduce((s, c) => v3.add(s, normals[c.f]), [0, 0, 0])]);
    return list.map((c) => fans.find(([fan]) => fan.some((d) => d.f === c.f && d.k === c.k))[1]);
  }, true);
}
/** Each normal goes `factor` of the way to the mean of all corners of the faces round its vertex. */
export function smoothNormals(mesh, factor = 0.5) {
  const around = mesh.verts.map(() => []);
  mesh.faces.forEach((face, f) => { for (const v of face) around[v].push(f); });
  return changeNormals(mesh, (v, list, before) => {
    const sum = v3.norm(around[v].reduce((s, f) => before[f].reduce((q, n) => v3.add(q, n), s), [0, 0, 0]));
    return list.map((c) => v3.add(v3.mul(before[c.f][c.k], 1 - factor), v3.mul(sum, factor)));
  });
}
/** Normals at the selected faces' vertices follow those faces alone. `keepSharp`: only as far as no sharp edge parts the corners, and a corner between two sharp edges keeps its own. */
export function normalsFromFaces(mesh, keepSharp = false) {
  const faces = new Set(selectedFaces(mesh));
  if (!faces.size) return false;
  const normals = ownNormals(mesh);
  const at = new Map();
  mesh.faces.forEach((face, f) => face.forEach((v, k) => { if (!at.has(v)) at.set(v, []); at.get(v).push({ f, k }); }));
  for (const v of new Set([...faces].flatMap((f) => mesh.faces[f]))) {
    const sum = at.get(v).filter((c) => faces.has(c.f)).reduce((s, c) => { const face = mesh.faces[c.f]; const way = (d) => v3.norm(v3.sub(mesh.verts[face[(c.k + d + face.length) % face.length]], mesh.verts[v])); return v3.add(s, v3.mul(faceNormal(mesh, face), angleOf(way(1), way(-1)))); }, [0, 0, 0]);
    const n = v3.norm(sum);
    if (!v3.len(n)) continue;
    const shut = ({ f, k }) => { const face = mesh.faces[f]; return [1, face.length - 1].every((d) => mesh.marks?.sharp?.[edgeKey(v, face[(k + d) % face.length])]); };
    for (const fan of keepSharp ? cornerFans(mesh, v, at.get(v), { flat: false }) : [at.get(v)]) if (fan.some((c) => faces.has(c.f))) for (const c of fan) if (!keepSharp || !shut(c)) normals[c.f][c.k] = [...n];
  }
  return true;
}

// ─────────────── values in faces and corners

/** Moves the values of a face's corners on by one, or turns their order round. `lists`: per face a list with one value per corner. */
export function turnCorners(faces, lists, how) {
  for (const list of lists) for (const f of faces) {
    const row = list?.[f];
    if (!row) continue;
    list[f] = how === 'REVERSE' ? [...row].reverse() : how === 'CW' ? [row.at(-1), ...row.slice(0, -1)] : [...row.slice(1), row[0]];
  }
}

/** Gives the selected places of a record { domain, values } one value. */
export function fillValue(mesh, rec, value, store) {
  const verts = selVSet(mesh);
  const faces = new Set(selectedFaces(mesh));
  const edges = new Set(selectedEdges(mesh).map((e) => edgeKey(e.a, e.b)));
  const values = [...rec.values];
  let hit = 0;
  const put = (i) => { values[i] = Array.isArray(value) ? [...value] : value; hit++; };
  if (rec.domain === 'POINT') for (const v of verts) put(v);
  else if (rec.domain === 'FACE') for (const f of faces) put(f);
  else if (rec.domain === 'EDGE') [...edgeMap(mesh).keys()].forEach((key, i) => { if (edges.has(key)) put(i); });
  else { let at = 0; mesh.faces.forEach((face, f) => face.forEach((v) => { if (mesh.selMode === 'face' ? faces.has(f) : verts.has(v)) put(at); at++; })); }
  if (hit) store(values);
  return hit;
}
export const selectKeys = (mesh, keys) => selectElements(mesh, { edges: keys, verts: [...new Set(keys.flatMap(keyEnds))] });

// ─────────────── normals towards something

/** Turns normals to a point (object space): each to it, all in step from their middle (`align`), or a mix with their own (`spherize`). */
export function pointNormals(mesh, target, { invert = false, align = false, spherize = false, spherize_strength: strength = 0.1 } = {}) {
  const sel = [...editedCorners(mesh)].map(([v]) => mesh.verts[v]);
  if (!sel.length) return false;
  const middle = v3.mul(sel.reduce((s, p) => v3.add(s, p), [0, 0, 0]), 1 / sel.length);
  return changeNormals(mesh, (v, list, before) => list.map((c) => {
    let n = v3.sub(target, align ? middle : mesh.verts[v]);
    if (spherize) n = v3.add(v3.mul(v3.norm(v3.sub(target, mesh.verts[v])), strength), v3.mul(before[c.f][c.k], 1 - strength));
    return invert ? v3.mul(n, -1) : n;
  }));
}
/** The normal all edited corners share, or null. */
export function oneNormal(mesh, absolute = false) {
  const list = [...editedCorners(mesh)];
  if (!list.length) return null;
  const normals = mesh.cornerNormals ?? plainNormals(mesh);
  const [v, corners] = list[0];
  const n = normals[corners[0].f][corners[0].k];
  if (!list.every(([, cs]) => cs.every((c) => v3.dist(normals[c.f][c.k], n) < 1e-4))) return null;
  return absolute ? v3.add(n, mesh.verts[v]) : [...n];
}
export function useNormal(mesh, mode, vector, absolute = false) {
  const plain = mode === 'RESET' ? plainNormals({ ...mesh, cornerNormals: undefined }) : null;
  return changeNormals(mesh, (v, list, before) => list.map((c) => {
    const n = before[c.f][c.k];
    if (mode === 'RESET') return plain[c.f][c.k];
    if (mode === 'PASTE') return absolute ? v3.sub(vector, mesh.verts[v]) : vector;
    return mode === 'ADD' ? v3.add(n, vector) : n.map((x, k) => x * vector[k]);
  }));
}

/** New positions after smoothing the selected vertices by the surface's curvature. */
export function smoothLaplacian(mesh, sel, p, deform) {
  const group = '@laplacian';
  const share = { ...mesh, vgroups: [...(mesh.vgroups ?? []), { name: group, w: Object.fromEntries([...sel].map((v) => [v, 1])) }] };
  const out = deform(share, { type: 'LAPLACIANSMOOTH', full: true, borderAlone: true, vertexGroup: group, factor: p.lambda_factor, border: p.lambda_border, iterations: p.repeat, x: p.use_x, y: p.use_y, z: p.use_z, preserveVolume: p.preserve_volume, normalized: false }).verts;
  return mesh.verts.map((was, v) => (sel.has(v) ? out[v] : was));
}

// ─────────────── extruding and tearing by hand

/** Tears the selection open and picks the side that lies towards a way. `fill`: faces close the gap. */
export function ripToward(mesh, rip, { toward, fill = false }) {
  const before = mesh.verts.length;
  const was = mesh.faces.map((face) => [...face]);
  const line = selectedEdges(mesh).map((e) => [e.a, e.b]);
  if (!rip(mesh)) return false;
  const pairs = new Map();
  mesh.faces.forEach((face, f) => face.forEach((v, i) => { if (v >= before) pairs.set(v, was[f][i]); }));
  // The side whose faces lie further the way of the pull moves on.
  const lean = (v) => { const d = toward(v); return mesh.faces.reduce((s, face) => (face.includes(v) ? s + v3.dot(v3.norm(v3.sub(faceCenter(mesh, face), mesh.verts[v])), d) : s), 0) / Math.max(1, mesh.faces.filter((face) => face.includes(v)).length); };
  let sum = 0;
  for (const [copy, v] of pairs) sum += lean(copy) - lean(v);
  if (fill) {
    const edges = edgeMap(mesh);
    const open = (a, b) => edges.get(edgeKey(a, b))?.faces.length === 1;
    const like = (a, b) => edges.get(edgeKey(a, b)).faces[0];
    const kit = faceKit(mesh);
    const runs = (a, b) => { const face = kit.old.faces[like(a, b)]; return face[(face.indexOf(a) + 1) % face.length] === b; };
    for (const [copy, v] of pairs) {
      for (const [key, e] of edges) {
        if (e.faces.length !== 1 || (e.a !== copy && e.b !== copy)) continue;
        const w = e.a === copy ? e.b : e.a;
        const other = pairs.get(w);
        if (other !== undefined) { if (copy < w && open(v, other)) kit.add(runs(copy, w) ? [w, copy, v, other] : [copy, w, other, v], like(copy, w)); } else if (open(v, w)) kit.add(runs(copy, w) ? [w, copy, v] : [copy, w, v], e.faces[0]);
      }
    }
  }
  if (mesh.selMode === 'face') mesh.selMode = 'vert';
  const side = new Map([...pairs].map(([copy, v]) => [v, sum >= 0 ? copy : v]));
  const ripped = line.filter(([a, b]) => side.has(a) || side.has(b)).map(([a, b]) => edgeKey(side.get(a) ?? a, side.get(b) ?? b));
  selectElements(mesh, { verts: [...side.values()], edges: ripped, faces: [] });
  return true;
}

/** Joins what was just moved with what it came to lie on: vertices with vertices, vertices with edges, edges with faces. */
export function joinInto(mesh, near = 0.001) {
  const sel = selVSet(mesh);
  const at = new Map();
  for (const v of sel) { let best = null; mesh.verts.forEach((p, w) => { if (sel.has(w)) return; const d = v3.dist(p, mesh.verts[v]); if (d <= near && (!best || d < best[1])) best = [w, d]; }); if (best) at.set(v, best[0]); }
  if (at.size) {
    // What lands on a face just like it takes its place.
    const moved = new Set(mesh.faces.filter((face) => face.every((v) => sel.has(v))).map((face) => face.map((v) => at.get(v) ?? v).sort((a, b) => a - b).join()));
    const under = new Set(mesh.faces.flatMap((face, f) => (face.every((v) => !sel.has(v)) && moved.has([...face].sort((a, b) => a - b).join()) ? [f] : [])));
    if (under.size) filterFaces(mesh, (f) => !under.has(f));
    const marks = [...sel].map((v) => mesh.verts[at.get(v) ?? v]);
    weld(mesh, (v) => at.get(v) ?? v);
    const set = new Set(marks);
    sel.clear();
    mesh.verts.forEach((p, v) => { if (set.has(p)) sel.add(v); });
  }
  // Vertices on edges: the moved ones on the rest, and the rest on edges that moved.
  const onEdge = new Map();
  for (const [key, e] of edgeMap(mesh)) {
    const moved = sel.has(e.a) || sel.has(e.b);
    const [p, q] = [mesh.verts[e.a < e.b ? e.a : e.b], mesh.verts[e.a < e.b ? e.b : e.a]];
    const d = v3.sub(q, p);
    const l = v3.dot(d, d);
    mesh.verts.forEach((x, v) => { if (v === e.a || v === e.b || (!moved && !sel.has(v))) return; const t = v3.dot(v3.sub(x, p), d) / l; if (t <= 0 || t >= 1 || v3.dist(x, v3.add(p, v3.mul(d, t))) > near) return; if (!onEdge.has(key)) onEdge.set(key, []); onEdge.get(key).push([t, v]); });
  }
  insertAll(mesh, onEdge);
  // A face that came back on itself loses the fold.
  const kit = faceKit(mesh);
  const empty = new Set();
  mesh.faces.forEach((face, f) => { let ring = face; for (let again = true; again && ring.length > 2;) { again = false; for (let i = 0; i < ring.length; i++) { const n = ring.length; if (ring[(i + n - 1) % n] === ring[(i + 1) % n]) { const [a, b] = [i, (i + 1) % n]; ring = ring.filter((_, k) => k !== a && k !== b); again = true; break; } } } if (ring.length < 3) empty.add(f); else if (ring !== face) kit.set(f, ring, f); });
  if (empty.size) filterFaces(mesh, (f) => !empty.has(f));
  // Edges that run across a face split it.
  const keys = [...edgeMap(mesh)];
  for (const [, e] of keys) for (let f = 0, n = mesh.faces.length; f < n; f++) { const face = mesh.faces[f]; if (e.faces.includes(f) || !face.includes(e.a) || !face.includes(e.b)) continue; connectInFace(mesh, f, e.a, e.b); }
  // Two faces on the same corners leave one, or none when they close nothing.
  const seen = new Map();
  const gone = new Set();
  mesh.faces.forEach((face, f) => { const id = [...face].sort((a, b) => a - b).join(); if (seen.has(id)) gone.add(f); else seen.set(id, f); });
  if (gone.size) filterFaces(mesh, (f) => !gone.has(f));
  tidyEdges(mesh);
  const left = new Set([...mesh.faces.flat(), ...(mesh.loose ?? []).flat()]);
  const marks = new Set([...sel].map((v) => mesh.verts[v]));
  removeVerts(mesh, (v) => !left.has(v) && sel.has(v));
  pickAll(mesh, mesh.verts.flatMap((p, v) => (marks.has(p) ? [v] : [])));
}

/** Extrudes the selection so that its middle lands on a point; without one a vertex appears there. `turn`: what is left behind leans half the way. */
export function extrudeTo(mesh, to, { turn = true, dir = [0, 0, -1] } = {}) {
  const sel = [...selVSet(mesh)];
  if (!sel.length) { const v = addVert(mesh, [...to]); if (mesh.selMode === 'face') mesh.selMode = 'vert'; pickAll(mesh, [v], []); return true; }
  const lo = [0, 1, 2].map((k) => Math.min(...sel.map((v) => mesh.verts[v][k])));
  const hi = [0, 1, 2].map((k) => Math.max(...sel.map((v) => mesh.verts[v][k])));
  const c = v3.lerp(lo, hi, 0.5);
  const way = v3.sub(to, c);
  // The way an open line faces in the view: across its edges, away from the face behind.
  let n = [0, 0, 0];
  for (const e of selectedEdges(mesh)) { const d = v3.sub(mesh.verts[e.b], mesh.verts[e.a]); let s = v3.cross(d, dir); if (e.faces.length === 1 && v3.dot(s, v3.sub(faceCenter(mesh, mesh.faces[e.faces[0]]), mesh.verts[e.a])) > 0) s = v3.mul(s, -1); if (e.faces.length < 2) n = v3.add(n, e.faces.length || v3.dot(s, way) > 0 ? s : v3.mul(s, -1)); }
  n = v3.norm(n);
  const goal = v3.norm(way);
  const axis = v3.norm(v3.cross(n, goal));
  const half = v3.len(n) && v3.len(axis) ? Math.acos(Math.max(-1, Math.min(1, v3.dot(n, goal)))) / 2 : 0;
  const spin = () => { for (const v of selVSet(mesh)) { const r = v3.sub(mesh.verts[v], c); const [s, k] = [Math.sin(half), Math.cos(half)]; mesh.verts[v] = v3.add(c, v3.add(v3.add(v3.mul(r, k), v3.mul(v3.cross(axis, r), s)), v3.mul(axis, v3.dot(axis, r) * (1 - k)))); } };
  if (turn && half) spin();
  extrudeSelection(mesh);
  if (half) spin();
  for (const v of selVSet(mesh)) mesh.verts[v] = v3.add(mesh.verts[v], way);
  return true;
}

/** Puts another mesh in, selected. */
export function joinMesh(mesh, other) {
  const base = mesh.verts.length;
  const like = mesh.faces.length;
  for (const p of other.verts) addVert(mesh, [...p]);
  const kit = faceKit(mesh);
  other.faces.forEach((face, f) => { const g = kit.add(face.map((v) => v + base)); if (mesh.uvs || other.uvs) { mesh.uvs ??= mesh.faces.map((x) => x.map(() => [0, 0])); mesh.uvs[g] = other.uvs?.[f] ? other.uvs[f].map((p) => [...p]) : face.map(() => [0, 0]); } });
  selectElements(mesh, { verts: other.verts.map((_, i) => base + i), edges: mesh.faces.slice(like).flatMap(faceKeys), faces: other.faces.map((_, i) => like + i) });
}
