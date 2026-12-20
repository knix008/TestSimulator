// A surface of quads around the edges of a mesh, like skin on a skeleton: a four-cornered frame at each vertex and at points
// between, sides from frame to frame, a cap at each tip, and at a branch the convex hull of the first frame of every arm.
//
//   mesh.skin[v]       how far the skin is from a vertex: a number, or [x, y] for the two sides of the frame
//   mesh.skinRoot[v]   1 where the frames start from; each piece of the skeleton has one, its first vertex when none is marked
//   mesh.skinLoose[v]  1 for a branch that reaches for its neighbours with one wide hull instead of close frames
import { booleanMesh } from './boolean.js';
import { createBone, createArmature } from './armature.js';
import { createMesh, edgeMap, v3 } from './mesh.js';
import { convexHull } from './rigid.js';

const EPS = 1e-9;
export const skinRadii = (mesh, v, radius = 0.25) => { const r = mesh.skin?.[v] ?? radius; return Array.isArray(r) ? r : [r, r]; };
const meanRadius = (r) => (r[0] + r[1]) / 2;

/** The skeleton's edges in the order they were made, each once. */
function skeletonEdges(mesh) {
  const seen = new Set();
  const out = [];
  const add = (a, b) => { const key = a < b ? `${a}_${b}` : `${b}_${a}`; if (a !== b && !seen.has(key)) { seen.add(key); out.push([a, b]); } };
  for (const [a, b] of mesh.loose ?? []) add(a, b);
  for (const e of edgeMap(mesh).values()) add(e.a, e.b);
  return out;
}

const turn = (v, from, to) => {
  const axis = v3.cross(from, to);
  const sin = v3.len(axis);
  const cos = v3.dot(from, to);
  if (sin < EPS) return v;
  const k = v3.mul(axis, 1 / sin);
  return v3.add(v3.add(v3.mul(v, cos), v3.mul(v3.cross(k, v), sin)), v3.mul(k, v3.dot(k, v) * (1 - cos)));
};
/** The sides of a frame that starts out along a direction: level where it can be. `hand`: which way round its corners go. */
function basisAlong(d) {
  if (Math.hypot(d[0], d[1]) < 1e-6) return { x: [1, 0, 0], y: [0, 1, 0], d, hand: Math.sign(d[2]) };
  const x = v3.norm([-d[1], d[0], 0]);
  return { x, y: v3.cross(d, x), d, hand: 1 };
}
const turned = (basis, d) => ({ x: turn(basis.x, basis.d, d), y: turn(basis.y, basis.d, d), d, hand: basis.hand });

/** The vertices to start from: the marked ones, one for each connected piece. */
export function skinRoots(mesh) {
  const at = mesh.verts.map(() => []);
  for (const [a, b] of skeletonEdges(mesh)) { at[a].push(b); at[b].push(a); }
  const piece = new Int32Array(mesh.verts.length).fill(-1);
  const roots = [];
  for (let v = 0; v < mesh.verts.length; v++) {
    if (piece[v] >= 0) continue;
    const list = [v];
    piece[v] = roots.length;
    for (let i = 0; i < list.length; i++) for (const w of at[list[i]]) if (piece[w] < 0) { piece[w] = roots.length; list.push(w); }
    list.sort((a, b) => a - b);
    roots.push(list.find((w) => mesh.skinRoot?.[w]) ?? v);
  }
  return { roots, piece, at };
}

export function skinHull(mesh, { radius = 0.25, branchSmoothing = 0, symmetryX = true, symmetryY = false, symmetryZ = false, smoothShade = false } = {}) {
  const out = createMesh();
  const edges = skeletonEdges(mesh).filter(([a, b]) => v3.dist(mesh.verts[a], mesh.verts[b]) > EPS);
  const degree = new Int32Array(mesh.verts.length);
  for (const [a, b] of edges) { degree[a]++; degree[b]++; }

  // Points between, so that the sides are about square: closer together where the skeleton is thin.
  const nodes = mesh.verts.map((p, v) => ({ p, r: skinRadii(mesh, v, radius), from: [[v, 1]], to: [] }));
  const join = (a, b) => { nodes[a].to.push(b); nodes[b].to.push(a); };
  for (const [a, b] of edges) {
    const [ra, rb] = [nodes[a].r, nodes[b].r];
    const both = degree[a] > 2 && degree[b] > 2;
    const loose = (degree[a] > 2 && mesh.skinLoose?.[a]) || (degree[b] > 2 && mesh.skinLoose?.[b]);
    const mean = meanRadius(ra) + meanRadius(rb);
    let cuts = loose || mean < EPS ? 0 : Math.min(1000, Math.floor(v3.dist(nodes[a].p, nodes[b].p) / mean + 1e-6));
    if (both) cuts = Math.max(2, cuts);
    const power = meanRadius(ra) > EPS ? (1 + meanRadius(rb) / meanRadius(ra)) / 2 : 1;
    let last = a;
    for (let i = 1; i <= cuts; i++) {
      const t = (i / (cuts + 1)) ** power;
      nodes.push({ p: v3.lerp(nodes[a].p, nodes[b].p, t), r: [0, 1].map((k) => ra[k] + (rb[k] - ra[k]) * t), from: [[a, 1 - t], [b, t]], to: [] });
      join(last, nodes.length - 1);
      last = nodes.length - 1;
    }
    join(last, b);
  }

  const sources = []; // what each corner takes its weights from
  const corner = (p, from) => { out.verts.push(p); sources.push(from); return out.verts.length - 1; };
  const frameAt = (node, centre, basis) => ({
    hand: basis.hand, d: basis.d, r: meanRadius(node.r),
    ring: [[1, -1], [-1, -1], [-1, 1], [1, 1]].map(([a, b]) => corner(v3.add(centre, v3.add(v3.mul(basis.x, a * node.r[0]), v3.mul(basis.y, b * node.r[1]))), node.from)),
  });
  const frames = new Map(); // node → its frame, or for a start between two arms { neighbour: frame }
  const facing = (u, v) => { const f = frames.get(u); return f?.sides ? f.sides.get(v) : f; };
  const dir = (a, b) => v3.norm(v3.sub(nodes[b].p, nodes[a].p));
  const cap = (frame, outward) => { out.faces.push(outward * frame.hand < 0 ? [...frame.ring] : [...frame.ring].reverse()); };
  /** Sides between two frames. `ha`, `hb`: which way their corners go round the way from one to the other. */
  const bridge = (a, b, ha, hb) => {
    const other = ha === hb ? b : [...b].reverse();
    let best = 0;
    let least = Infinity;
    for (let s = 0; s < 4; s++) { const d = a.reduce((sum, v, k) => sum + v3.dist(out.verts[v], out.verts[other[(k + s) % 4]]), 0); if (d < least * (1 - 1e-6)) { least = d; best = s; } }
    for (let k = 0; k < 4; k++) {
      const face = [a[k], a[(k + 1) % 4], other[(k + 1 + best) % 4], other[(k + best) % 4]];
      out.faces.push(ha < 0 ? face : face.reverse());
    }
  };

  // ── Frames, from each start outwards, so that nothing twists
  const { roots } = skinRoots(mesh);
  const basisInto = new Map(); // node → the sides carried along the edge it was reached by
  const done = new Uint8Array(nodes.length);
  const order = [];
  for (const root of roots) {
    const node = nodes[root];
    if (!node.to.length) {
      // A point on its own is a box.
      if (meanRadius(node.r) < EPS) continue;
      const up = { x: [1, 0, 0], y: [0, 1, 0], d: [0, 0, 1], hand: 1 };
      const [low, high] = [-1, 1].map((s) => frameAt(node, v3.add(node.p, [0, 0, s * meanRadius(node.r)]), up));
      cap(low, -1);
      cap(high, 1);
      bridge(low.ring, high.ring, 1, 1);
      continue;
    }
    const queue = [root];
    done[root] = 1;
    const go = (u, v, basis) => { if (!done[v]) { done[v] = 1; basisInto.set(v, { basis, parent: u }); queue.push(v); } };
    for (let q = 0; q < queue.length; q++) {
      const u = queue[q];
      order.push(u);
      const { p, to } = nodes[u];
      const came = basisInto.get(u);
      if (to.length > 2) { for (const v of to) go(u, v, basisAlong(dir(u, v))); continue; }
      if (came) {
        if (to.length === 1) { frames.set(u, frameAt(nodes[u], p, came.basis)); continue; }
        const v = to[0] === came.parent ? to[1] : to[0];
        const d = dir(u, v);
        const middle = v3.add(came.basis.d, d);
        frames.set(u, frameAt(nodes[u], p, v3.len(middle) > 1e-6 ? turned(came.basis, v3.norm(middle)) : came.basis));
        go(u, v, turned(came.basis, d));
      } else if (to.length === 1) {
        const basis = basisAlong(dir(u, to[0]));
        frames.set(u, frameAt(nodes[u], p, basis));
        go(u, to[0], basis);
      } else if (ringed(nodes, u)) {
        // A start on a closed way round: one frame, the same for both directions.
        const ahead = basisAlong(dir(u, to[0]));
        const back = dir(to[1], u);
        const middle = v3.add(ahead.d, back);
        const basis = v3.len(middle) > 1e-6 ? turned(ahead, v3.norm(middle)) : ahead;
        frames.set(u, frameAt(nodes[u], p, basis));
        go(u, to[0], ahead);
        const behind = turned(basis, back);
        go(u, to[1], { ...behind, d: v3.mul(back, -1), hand: -behind.hand });
      } else {
        // A start between two arms has a frame towards each.
        const sides = new Map(to.map((v) => {
          const d = dir(u, v);
          return [v, frameAt(nodes[u], v3.add(p, v3.mul(d, Math.min(meanRadius(nodes[u].r), v3.dist(p, nodes[v].p) * 0.9))), basisAlong(d))];
        }));
        frames.set(u, { sides });
        for (const v of to) go(u, v, basisAlong(dir(u, v)));
      }
    }
  }

  // ── Hulls: corners of two arms that nearly meet become one
  let broken = false;
  for (const u of order) {
    if (nodes[u].to.length < 3) continue;
    const arms = nodes[u].to.map((v) => facing(v, u)).filter((f) => f && f.r > EPS);
    if (arms.length < 3) continue;
    const kept = arms.map((f) => [...f.ring]);
    const was = new Map(arms.flatMap((f) => f.ring.map((i) => [i, [out.verts[i], sources[i]]])));
    for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const [x, y] = [arms[i].ring[a], arms[j].ring[b]];
      if (x === y || arms[i].ring.includes(y) || arms[j].ring.includes(x) || v3.dist(out.verts[x], out.verts[y]) >= Math.min(arms[i].r, arms[j].r)) continue;
      out.verts[x] = v3.lerp(out.verts[x], out.verts[y], 0.5);
      sources[x] = [...sources[x], ...sources[y]].map(([v, w]) => [v, w / 2]);
      for (const f of arms) f.ring = f.ring.map((c) => (c === y ? x : c));
    }
    const faces = hullFaces(out.verts, arms.map((f) => f.ring), [symmetryX, symmetryY, symmetryZ]);
    if (faces) { smoothHull(out, faces, branchSmoothing); out.faces.push(...faces); continue; }
    // Arms too close together for one surface: each is closed by itself, and what overlaps is made one below.
    broken = true;
    arms.forEach((f, i) => { f.ring = kept[i]; });
    for (const [i, [p, from]] of was) { out.verts[i] = p; sources[i] = from; }
    const ids = arms.flatMap((f) => f.ring).map((i) => corner(out.verts[i], sources[i]));
    const hull = convexHull(ids.map((i) => out.verts[i]));
    if (hull) for (const face of hull.faces) out.faces.push(face.v.map((k) => ids.find((i) => v3.dist(out.verts[i], hull.verts[k]) < EPS * 100)));
    arms.forEach((f) => cap(f, nodes[u].to.some((v) => basisInto.get(v)?.parent === u && facing(v, u) === f) ? -1 : 1));
  }

  // ── Sides and caps
  for (const u of order) {
    const at = frames.get(u);
    if (!at) continue;
    if (at.sides) { const [a, b] = [...at.sides.values()]; bridge(a.ring, b.ring, -a.hand, b.hand); }
    const parent = basisInto.get(u)?.parent;
    if (nodes[u].to.length === 1) cap(at, parent === undefined ? -1 : 1);
    for (const v of nodes[u].to) {
      const [a, b] = [facing(u, v), facing(v, u)];
      if (!a || !b) continue;
      if (basisInto.get(v)?.parent === u) bridge(a.ring, b.ring, a.hand * (at.sides || v3.dot(a.d, dir(u, v)) >= 0 ? 1 : -1), b.hand);
      else if (parent !== v && u < v) bridge(a.ring, b.ring, a.hand, -b.hand); // where the two ways round a loop meet
    }
  }

  for (const g of mesh.vgroups ?? []) {
    const w = {};
    sources.forEach((from, i) => { const x = from.reduce((s, [v, share]) => s + (g.w[v] ?? 0) * share, 0); if (x > 0) w[i] = x; });
    out.vgroups.push({ ...g, w });
  }
  out.smooth = Boolean(smoothShade);
  const result = dropUnused(out);
  if (!broken) return result;
  const joined = booleanMesh(result, createMesh(), 'UNION', { self: true });
  joined.smooth = result.smooth;
  return joined;
}

/** Whether a node with two neighbours lies on a way that comes back to it. */
function ringed(nodes, start) {
  const seen = new Set([start, nodes[start].to[0]]);
  const list = [nodes[start].to[0]];
  for (const u of list) for (const v of nodes[u].to) { if (v === start && u !== nodes[start].to[0]) return true; if (!seen.has(v)) { seen.add(v); list.push(v); } }
  return false;
}

function dropUnused(mesh) {
  const at = new Int32Array(mesh.verts.length).fill(-1);
  for (const f of mesh.faces) for (const v of f) at[v] = 0;
  const verts = [];
  for (let i = 0; i < at.length; i++) if (at[i] === 0) { at[i] = verts.length; verts.push(mesh.verts[i]); }
  mesh.verts = verts;
  mesh.faces = mesh.faces.map((f) => f.map((v) => at[v]));
  for (const g of mesh.vgroups) g.w = Object.fromEntries(Object.entries(g.w).filter(([v]) => at[v] >= 0).map(([v, w]) => [at[v], w]));
  return mesh;
}

/**
 * The faces of the hull over some rings of corners, without the rings' own: null when some ring is not a face of it. Pairs of
 * triangles that make a fair quad become one, the fairest first, and none that would be lopsided across a chosen axis.
 */
function hullFaces(verts, rings, symmetry) {
  const ids = [...new Set(rings.flat())];
  const hull = convexHull(ids.map((i) => verts[i]));
  if (!hull) return null;
  const back = hull.verts.map((p) => ids.find((i) => v3.dist(verts[i], p) < 1e-7 * (1 + v3.len(p))));
  if (new Set(back).size !== ids.length) return null;
  const tris = hull.faces.flatMap((f) => { const v = f.v.map((k) => back[k]); return v.slice(2).map((c, i) => [v[0], v[i + 1], c]); });
  const own = rings.map((ring) => tris.filter((t) => t.every((v) => ring.includes(v))));
  if (own.some((list) => list.length !== 2)) return null;
  const left = tris.filter((t) => !own.some((list) => list.includes(t)));
  // With the arms on, every edge must lie between two faces.
  const uses = new Map();
  for (const f of [...rings, ...left]) f.forEach((v, i) => { const w = f[(i + 1) % f.length]; const key = v < w ? `${v}_${w}` : `${w}_${v}`; uses.set(key, (uses.get(key) ?? 0) + 1); });
  if ([...uses.values()].some((n) => n !== 2)) return null;
  const normal = (t) => v3.norm(v3.cross(v3.sub(verts[t[1]], verts[t[0]]), v3.sub(verts[t[2]], verts[t[0]])));
  const size = Math.max(...ids.flatMap((i) => verts[i].map(Math.abs)), EPS);
  const even = (quad) => symmetry.every((on, k) => {
    if (!on) return true;
    const side = quad.map((v) => (Math.abs(verts[v][k]) < size * 1e-5 ? 0 : Math.sign(verts[v][k])));
    if (!(side.includes(1) && side.includes(-1))) return true;
    const mirrored = (p) => p.map((x, a) => (a === k ? -x : x));
    return quad.every((v) => quad.some((w) => v3.dist(mirrored(verts[v]), verts[w]) < size * 1e-4));
  });
  const angleAt = (a, v, b) => Math.acos(Math.max(-1, Math.min(1, v3.dot(v3.norm(v3.sub(verts[a], verts[v])), v3.norm(v3.sub(verts[b], verts[v]))))));
  /** How far a quad's corners are from square, at the worst; too far, or lopsided, and it stays two triangles. */
  const offSquare = (quad) => {
    const off = Math.max(...quad.map((v, n) => Math.abs(angleAt(quad[(n + 3) % 4], v, quad[(n + 1) % 4]) - Math.PI / 2)));
    return off < Math.PI / 4 - 1e-4 && even(quad) ? off : Infinity;
  };
  // Flat parts with more than four corners: the fairest quad is cut out first, then what is left on its sides.
  const faces = [];
  const loose = [];
  const part = (loop) => {
    if (loop.length < 3) return;
    if (loop.length === 3) { loose.push(loop); return; }
    const n = loop.length;
    let best = null;
    let least = Infinity;
    for (let a = 0; a < n - 3; a++) for (let b = a + 1; b < n - 2; b++) for (let c = b + 1; c < n - 1; c++) for (let d = c + 1; d < n; d++) {
      const off = offSquare([loop[a], loop[b], loop[c], loop[d]]);
      if (off < least - 1e-6) { least = off; best = [a, b, c, d]; }
    }
    if (!best) { loose.push([loop[0], loop[1], loop[2]]); part([loop[0], ...loop.slice(2)]); return; }
    faces.push(best.map((k) => loop[k]));
    best.forEach((from, k) => { const to = best[(k + 1) % 4]; part(to > from ? loop.slice(from, to + 1) : [...loop.slice(from), ...loop.slice(0, to + 1)]); });
  };
  const flats = [];
  for (const t of left) { const n = normal(t); const flat = flats.find((f) => v3.dot(f.n, n) > 1 - 1e-7 && Math.abs(v3.dot(n, v3.sub(verts[t[0]], verts[f.tris[0][0]]))) < size * 1e-5); if (flat) flat.tris.push(t); else flats.push({ n, tris: [t] }); }
  for (const { tris: list } of flats) {
    const next = new Map();
    const sides = new Set(list.flatMap((t) => t.map((v, k) => `${v}_${t[(k + 1) % 3]}`)));
    let simple = true;
    for (const t of list) t.forEach((v, k) => { const w = t[(k + 1) % 3]; if (!sides.has(`${w}_${v}`)) { if (next.has(v)) simple = false; next.set(v, w); } });
    const loop = [];
    for (let v = simple ? list[0].find((x) => next.has(x)) : undefined; v !== undefined && !loop.includes(v); v = next.get(v)) loop.push(v);
    if (simple && loop.length === next.size && loop.length === list.length + 2) part(loop); else loose.push(...list);
  }
  // Across a slight bend two triangles may make a quad too.
  const pairs = [];
  loose.forEach((s, i) => loose.forEach((t, j) => {
    if (j <= i) return;
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [s[k], s[(k + 1) % 3], s[(k + 2) % 3]];
      const at = t.indexOf(b);
      if (at < 0 || t[(at + 1) % 3] !== a) continue;
      const quad = [c, a, t[(at + 2) % 3], b];
      const bend = Math.acos(Math.max(-1, Math.min(1, v3.dot(normal(s), normal(t)))));
      const score = Math.max(bend, offSquare(quad));
      if (score < Math.PI / 4) pairs.push({ score, i, j, quad });
    }
  }));
  pairs.sort((a, b) => a.score - b.score || a.i - b.i || a.j - b.j);
  const taken = new Set();
  for (const { i, j, quad } of pairs) if (!taken.has(i) && !taken.has(j)) { taken.add(i); taken.add(j); faces.push(quad); }
  loose.forEach((t, i) => { if (!taken.has(i)) faces.push(t); });
  return faces;
}

/** Draws the corners of a hull together, half the way to the middle of their neighbours at full strength. */
function smoothHull(mesh, faces, factor) {
  if (!(factor > 0)) return;
  const beside = new Map();
  for (const f of faces) f.forEach((v, i) => { for (const w of [f[(i + 1) % f.length], f[(i + f.length - 1) % f.length]]) { if (!beside.has(v)) beside.set(v, new Set()); beside.get(v).add(w); } });
  const moved = [...beside].map(([v, list]) => {
    const p = mesh.verts[v];
    let sum = [0, 0, 0];
    for (const w of list) sum = v3.add(sum, v3.sub(mesh.verts[w], p));
    return [v, v3.add(p, v3.mul(sum, (0.5 * factor) / (list.size + 1)))];
  });
  for (const [v, p] of moved) mesh.verts[v] = p;
}

// ─────────────── the skeleton's own settings

/** Makes chosen vertices the starts of their pieces; the others of a piece stop being one. */
export function markSkinRoots(mesh, verts) {
  const { piece } = skinRoots(mesh);
  mesh.skinRoot ??= {};
  const pieces = new Set(verts.map((v) => piece[v]));
  for (const v of Object.keys(mesh.skinRoot)) if (pieces.has(piece[v])) delete mesh.skinRoot[v];
  const taken = new Set();
  for (const v of verts) if (!taken.has(piece[v])) { taken.add(piece[v]); mesh.skinRoot[v] = 1; }
}

export function markSkinLoose(mesh, verts, on) {
  mesh.skinLoose ??= {};
  for (const v of verts) if (on) mesh.skinLoose[v] = 1; else delete mesh.skinLoose[v];
}

export function equalizeSkin(mesh, verts, radius) {
  mesh.skin ??= {};
  for (const v of verts) mesh.skin[v] = meanRadius(skinRadii(mesh, v, radius));
}

export function resizeSkin(mesh, verts, radius, x, y) {
  mesh.skin ??= {};
  for (const v of verts) { const r = skinRadii(mesh, v, radius); const now = [r[0] * x, r[1] * y]; mesh.skin[v] = now[0] === now[1] ? now[0] : now; }
}

/**
 * Bones along the skeleton's edges, each from the end nearer the start, its parent the bone that ends there. Returns
 * { armature, groups }: a vertex group per bone with both of its edge's ends. Names in `taken` are left alone.
 */
export function skinArmature(mesh, taken = new Set()) {
  const { roots, at } = skinRoots(mesh);
  const armature = createArmature();
  armature.bones = [];
  const groups = [];
  const seen = new Uint8Array(mesh.verts.length);
  const used = new Set();
  let number = 0;
  const freeName = () => { let name; do { name = number ? `Bone.${String(number).padStart(3, '0')}` : 'Bone'; number++; } while (taken.has(name)); return name; };
  for (const root of roots) {
    if (!at[root].length) continue;
    const queue = [[root, null]];
    seen[root] = 1;
    while (queue.length) {
      const [u, parent] = queue.shift();
      for (const v of at[u]) {
        const key = u < v ? `${u}_${v}` : `${v}_${u}`;
        if (used.has(key)) continue;
        used.add(key);
        const name = freeName();
        armature.bones.push(createBone(name, [...mesh.verts[u]], [...mesh.verts[v]], parent));
        groups.push({ name, w: { [u]: 1, [v]: 1 } });
        if (!seen[v]) { seen[v] = 1; queue.push([v, armature.bones.length - 1]); }
      }
    }
  }
  return { armature, groups };
}
