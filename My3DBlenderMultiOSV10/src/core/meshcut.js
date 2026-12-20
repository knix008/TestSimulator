// Lines cut into faces: where faces run through each other, and where a line drawn in a view falls on them.
import { addVert, edgeKey, edgeMap, faceNormal, filterFaces, selectNone, selectedFaces, setEdgeSelection, setFaceSelection, triangulateFace, v3 } from './mesh.js';
import { splitAlong } from './meshedit.js';
import { copyMarks, faceKit, insertAll, polygonWeights, tidyEdges } from './meshkit.js';

const sizeOf = (mesh) => { const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity]; for (const p of mesh.verts) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } return mesh.verts.length ? v3.dist(lo, hi) || 1 : 1; };
const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Two directions across a normal, so that (x, y, n) is right handed. */
function flatAxes(n) {
  const k = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
  const x = v3.norm(v3.cross(k, n));
  return [x, v3.cross(n, x)];
}
const inPolygon = (ring, p) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [a, b] = [ring[i], ring[j]]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside; }
  return inside;
};

/** A face as flat pieces: itself, or its triangles when it is bent. */
function piecesOf(mesh, f, eps) {
  const face = mesh.faces[f];
  const n = faceNormal(mesh, face);
  const o = mesh.verts[face[0]];
  const make = (ring, normal) => {
    const pts = ring.map((v) => mesh.verts[v]);
    const [x, y] = flatAxes(normal);
    return { f, pts, n: normal, o: pts[0], flat: pts.map((p) => [v3.dot(p, x), v3.dot(p, y)]), to: (p) => [v3.dot(p, x), v3.dot(p, y)], lo: [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])) - eps), hi: [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])) + eps) };
  };
  if (face.length === 3 || face.every((v) => Math.abs(v3.dot(v3.sub(mesh.verts[v], o), n)) <= eps)) return [make(face, n)];
  return triangulateFace(mesh, face).map((t) => t.map((i) => face[i])).map((t) => make(t, faceNormal(mesh, t))).filter((piece) => v3.len(piece.n));
}

/** Where a piece lies on a plane: stretches of a line, each as two points. `along`: the line's direction. */
function acrossPlane(piece, o, n, along, eps) {
  const side = piece.pts.map((p) => { const d = v3.dot(v3.sub(p, o), n); return Math.abs(d) <= eps ? 0 : d; });
  const hits = [];
  piece.pts.forEach((p, i) => {
    const j = (i + 1) % piece.pts.length;
    if (side[i] === 0) hits.push(p);
    // Both faces at an edge must find the very same point: always reckon from the same end.
    if (side[i] * side[j] < 0) { const [a, b, s, t] = before(p, piece.pts[j]) ? [p, piece.pts[j], side[i], side[j]] : [piece.pts[j], p, side[j], side[i]]; hits.push(v3.lerp(a, b, s / (s - t))); }
  });
  const list = hits.map((p) => [v3.dot(p, along), p]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let i = 0; i + 1 < list.length; i++) {
    const [s, t] = [list[i], list[i + 1]];
    if (t[0] - s[0] <= eps) continue;
    const middle = v3.lerp(s[1], t[1], 0.5);
    if (inPolygon(piece.flat, piece.to(middle)) || onRim(piece, middle, eps)) out.push([s, t]);
  }
  return out;
}
const before = (a, b) => (a[0] !== b[0] ? a[0] < b[0] : a[1] !== b[1] ? a[1] < b[1] : a[2] < b[2]);
const offLine = (p, a, b) => { const d = v3.sub(b, a); const l = v3.dot(d, d); const t = l ? Math.max(0, Math.min(1, v3.dot(v3.sub(p, a), d) / l)) : 0; return [v3.dist(p, v3.add(a, v3.mul(d, t))), t]; };
const onRim = (piece, p, eps) => piece.pts.some((a, i) => offLine(p, a, piece.pts[(i + 1) % piece.pts.length])[0] <= eps);

/**
 * Draws lines into faces. `cuts`: [{ f, a, b }] with ends on face `f`. Faces are split where the lines part them; ends that lead nowhere are dropped.
 * Returns { keys: the new edges, from: per face the one it came from, cut: how many faces were split }.
 */
export function imprint(mesh, cuts, eps = sizeOf(mesh) * 1e-6) {
  const from = new Map(mesh.faces.map((_, f) => [f, f]));
  const byFace = new Map();
  for (const c of cuts) if (v3.dist(c.a, c.b) > eps) { if (!byFace.has(c.f)) byFace.set(c.f, []); byFace.get(c.f).push([c.a, c.b]); }
  // Lines of a face that cross each other are cut there first.
  for (const [f, list] of byFace) if (list.length > 1) byFace.set(f, crossings(mesh, f, list, eps));
  // Every end becomes a vertex: one that is there, one on an edge, or one inside.
  const cells = new Map();
  const size = eps * 8;
  const cell = (p, i = 0, j = 0, k = 0) => `${Math.floor(p[0] / size) + i},${Math.floor(p[1] / size) + j},${Math.floor(p[2] / size) + k}`;
  const put = (p, v) => { const key = cell(p); if (!cells.has(key)) cells.set(key, []); cells.get(key).push(v); };
  const find = (p) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (const v of cells.get(cell(p, i, j, k)) ?? []) if (v3.dist(mesh.verts[v], p) <= eps * 2) return v; return -1; };
  for (const v of new Set([...byFace.keys()].flatMap((f) => mesh.faces[f]))) put(mesh.verts[v], v);
  const onEdge = new Map();
  const vertexAt = (p, f) => {
    let v = find(p);
    const there = v >= 0;
    const face = mesh.faces[f];
    if (there && face.includes(v)) return v;
    let best = null;
    face.forEach((a, i) => { const b = face[(i + 1) % face.length]; const [d, t] = offLine(p, mesh.verts[a], mesh.verts[b]); if (d <= eps * 2 && (!best || d < best.d)) best = { a, b, d, t }; });
    if (best) {
      if (!there) v = blend(mesh, [best.a, best.b], [1 - best.t, best.t], p);
      const key = edgeKey(best.a, best.b);
      if (!onEdge.has(key)) onEdge.set(key, []);
      if (!onEdge.get(key).some((x) => x[1] === v)) onEdge.get(key).push([best.a < best.b ? best.t : 1 - best.t, v]);
    } else if (!there) v = blend(mesh, face, polygonWeights(face.map((w) => mesh.verts[w]), p), p);
    if (!there) put(p, v);
    return v;
  };
  const lines = new Map();
  for (const [f, list] of byFace) lines.set(f, list.map(([a, b]) => [vertexAt(a, f), vertexAt(b, f)]).filter(([a, b]) => a !== b));
  insertAll(mesh, onEdge);
  const kit = faceKit(mesh);
  const keys = new Set();
  let cut = 0;
  for (const [f, list] of lines) {
    const ring = mesh.faces[f];
    const { rings, used } = trace(mesh, ring, list, eps);
    for (const key of used) keys.add(key);
    if (rings.length < 2) continue;
    cut++;
    kit.set(f, rings[0], f);
    for (const r of rings.slice(1)) from.set(kit.add(r, f), f);
  }
  const real = edgeMap(mesh);
  for (const key of keys) if (!real.has(key)) keys.delete(key);
  tidyEdges(mesh);
  return { keys, from, cut };
}

/** A vertex mixed from others at a place of its own: weights, colours and shape keys along. */
function blend(mesh, verts, weights, p) {
  const v = addVert(mesh, [...p], verts[weights.indexOf(Math.max(...weights))]);
  const mix = (list) => { const out = new Array(list[verts[0]]?.length ?? 3).fill(0); verts.forEach((w, i) => { for (let k = 0; k < out.length; k++) out[k] += (list[w]?.[k] ?? 0) * weights[i]; }); return out; };
  if (mesh.colors) mesh.colors[v] = mix(mesh.colors);
  for (const key of mesh.shapeKeys ?? []) { const d = [0, 0, 0]; verts.forEach((w, i) => { for (let k = 0; k < 3; k++) d[k] += (key.verts[w][k] - mesh.verts[w][k]) * weights[i]; }); key.verts[v] = v3.add(p, d); }
  for (const g of mesh.vgroups ?? []) { const s = verts.reduce((sum, w, i) => sum + (g.w[w] ?? 0) * weights[i], 0); if (s > 1e-7 || verts.some((w) => g.w[w] !== undefined)) g.w[v] = s; else delete g.w[v]; }
  if (mesh.mask) mesh.mask[v] = verts.reduce((sum, w, i) => sum + (mesh.mask[w] ?? 0) * weights[i], 0);
  return v;
}

/** Lines in a face cut where they cross or touch each other. */
function crossings(mesh, f, list, eps) {
  const n = faceNormal(mesh, mesh.faces[f]);
  const [x, y] = flatAxes(n);
  const flat = (p) => [v3.dot(p, x), v3.dot(p, y)];
  const parts = list.map(([a, b]) => ({ a, b, p: flat(a), q: flat(b), at: [0, 1] }));
  for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
    const [s, t] = [parts[i], parts[j]];
    if (Math.max(s.p[0], s.q[0]) + eps < Math.min(t.p[0], t.q[0]) || Math.max(t.p[0], t.q[0]) + eps < Math.min(s.p[0], s.q[0]) || Math.max(s.p[1], s.q[1]) + eps < Math.min(t.p[1], t.q[1]) || Math.max(t.p[1], t.q[1]) + eps < Math.min(s.p[1], s.q[1])) continue;
    const [dx, dy, ex, ey] = [s.q[0] - s.p[0], s.q[1] - s.p[1], t.q[0] - t.p[0], t.q[1] - t.p[1]];
    const [ls, lt] = [Math.hypot(dx, dy), Math.hypot(ex, ey)];
    const bottom = dx * ey - dy * ex;
    const touch = (one, other, l) => { for (const p of [other.p, other.q]) { const k = ((p[0] - one.p[0]) * (one.q[0] - one.p[0]) + (p[1] - one.p[1]) * (one.q[1] - one.p[1])) / (l * l); if (k > 0 && k < 1 && Math.hypot(one.p[0] + (one.q[0] - one.p[0]) * k - p[0], one.p[1] + (one.q[1] - one.p[1]) * k - p[1]) <= eps) one.at.push(k); } };
    touch(s, t, ls); touch(t, s, lt);
    if (Math.abs(bottom) <= 1e-9 * ls * lt) continue;
    const a = ((t.p[0] - s.p[0]) * ey - (t.p[1] - s.p[1]) * ex) / bottom;
    const b = ((t.p[0] - s.p[0]) * dy - (t.p[1] - s.p[1]) * dx) / bottom;
    if (a * ls > eps && (1 - a) * ls > eps && b * lt > eps && (1 - b) * lt > eps) { s.at.push(a); t.at.push(b); }
  }
  return parts.flatMap(({ a, b, at }) => { const k = [...new Set(at)].sort((p, q) => p - q); return k.slice(1).map((t, i) => [v3.lerp(a, b, k[i]), v3.lerp(a, b, t)]); }).filter(([a, b]) => v3.dist(a, b) > eps);
}

/** The rings a face falls into when lines between its corners and vertices inside it are drawn. */
function trace(mesh, ring, list, eps) {
  const n = faceNormal(mesh, ring);
  const [x, y] = flatAxes(n);
  const at = new Map();
  const flat = (v) => { if (!at.has(v)) at.set(v, [v3.dot(mesh.verts[v], x), v3.dot(mesh.verts[v], y)]); return at.get(v); };
  const next = new Map();
  const link = (a, b) => { if (!next.has(a)) next.set(a, new Set()); if (!next.has(b)) next.set(b, new Set()); next.get(a).add(b); next.get(b).add(a); };
  ring.forEach((a, i) => link(a, ring[(i + 1) % ring.length]));
  const rim = new Set(ring);
  const border = new Set(ring.map((a, i) => edgeKey(a, ring[(i + 1) % ring.length])));
  const used = new Set();
  // A line over several corners in a row is as many lines.
  const corners = [...new Set([...ring, ...list.flat()])];
  for (const [a, b] of list) {
    const on = [a, b];
    const [p, q] = [mesh.verts[a], mesh.verts[b]];
    for (const v of corners) if (v !== a && v !== b) { const [d, t] = offLine(mesh.verts[v], p, q); if (d <= eps * 2 && t > 0 && t < 1) on.push(v); }
    const d = v3.sub(q, p);
    on.sort((s, t) => v3.dot(v3.sub(mesh.verts[s], mesh.verts[t]), d));
    for (let i = 0; i + 1 < on.length; i++) { const key = edgeKey(on[i], on[i + 1]); if (border.has(key)) { used.add(key); continue; } link(on[i], on[i + 1]); used.add(key); }
  }
  // Ends that lead nowhere.
  const loose = [...next.keys()].filter((v) => !rim.has(v) && next.get(v).size < 2);
  while (loose.length) { const v = loose.pop(); for (const w of next.get(v) ?? []) { next.get(w).delete(v); used.delete(edgeKey(v, w)); if (!rim.has(w) && next.get(w).size < 2) loose.push(w); } next.delete(v); }
  // Closed lines that hang free get two bridges to what is round them.
  for (;;) {
    const seen = new Set();
    const walk = (start) => { const out = new Set([start]); const todo = [start]; while (todo.length) for (const w of next.get(todo.pop())) if (!out.has(w)) { out.add(w); todo.push(w); } return out; };
    for (const v of walk(ring[0])) seen.add(v);
    const free = [...next.keys()].find((v) => !seen.has(v));
    if (free === undefined) break;
    const island = [...walk(free)].sort((a, b) => flat(a)[0] - flat(b)[0] || flat(a)[1] - flat(b)[1]);
    const lines = [...next].flatMap(([a, set]) => [...set].filter((b) => a < b).map((b) => [a, b]));
    const clear = (a, b) => lines.every(([c, d]) => { if (c === a || c === b || d === a || d === b) { const o = c === a || c === b ? d : c; if (o === a || o === b) return false; const dist = distTo(flat(o), flat(a), flat(b)); return dist > eps * 2; } const [p, q, r, s] = [flat(a), flat(b), flat(c), flat(d)]; return !(cross2(p, q, r) * cross2(p, q, s) <= 0 && cross2(r, s, p) * cross2(r, s, q) <= 0); });
    const joined = [];
    for (const [start, way] of [[0, 1], [island.length - 1, -1]]) {
      let best = null;
      for (let i = start; i >= 0 && i < island.length && !best; i += way) { const a = island[i]; if (joined.some((j) => j.includes(a))) continue; for (const b of next.keys()) { if (island.includes(b) || joined.some((j) => j.includes(b))) continue; const d = Math.hypot(flat(a)[0] - flat(b)[0], flat(a)[1] - flat(b)[1]); if ((!best || d < best[2]) && clear(a, b)) best = [a, b, d]; } }
      if (best) { joined.push(best.slice(0, 2)); lines.push(best.slice(0, 2)); link(best[0], best[1]); }
    }
    if (!joined.length) { for (const v of island) next.delete(v); for (const key of [...used]) if (key.split('_').some((v) => island.includes(Number(v)))) used.delete(key); }
  }
  const turn = new Map();
  for (const [v, set] of next) { const [px, py] = flat(v); turn.set(v, [...set].sort((a, b) => Math.atan2(flat(a)[1] - py, flat(a)[0] - px) - Math.atan2(flat(b)[1] - py, flat(b)[0] - px))); }
  const gone = new Set();
  const rings = [];
  for (const [a, set] of next) for (const b of set) {
    if (gone.has(`${a}>${b}`)) continue;
    const out = [];
    let [u, v] = [a, b];
    while (!gone.has(`${u}>${v}`)) { gone.add(`${u}>${v}`); out.push(u); const around = turn.get(v); const w = around[(around.indexOf(u) + around.length - 1) % around.length]; u = v; v = w; }
    let area = 0;
    for (let i = 1; i + 1 < out.length; i++) area += cross2(flat(out[0]), flat(out[i]), flat(out[i + 1]));
    if (out.length > 2 && area > 0) rings.push(out);
  }
  return { rings: rings.length ? rings : [ring], used };
}
const distTo = (p, a, b) => { const d = [b[0] - a[0], b[1] - a[1]]; const l = d[0] * d[0] + d[1] * d[1]; const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l)) : 0; return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t); };

// ─────────────── faces through faces

/**
 * Cuts faces where they run through each other: the selected ones through the rest, or with `self` through one another. `separate`: ALL opens every cut,
 * CUT parts the two sides from each other, NONE leaves them joined. The cuts are selected. Returns false when nothing meets.
 */
export function intersectFaces(mesh, { self = false, separate = 'CUT', threshold = 0, overlap = true } = {}) {
  const eps = Math.max(threshold, sizeOf(mesh) * 1e-6);
  const chosen = new Set(selectedFaces(mesh));
  const hidden = new Set(mesh.hideF ?? []);
  const pieces = mesh.faces.flatMap((_, f) => (hidden.has(f) || (self && !chosen.has(f)) ? [] : piecesOf(mesh, f, eps)));
  pieces.sort((a, b) => a.lo[0] - b.lo[0]);
  const cuts = [];
  const active = [];
  for (const g of pieces) {
    for (let i = active.length - 1; i >= 0; i--) if (active[i].hi[0] < g.lo[0]) active.splice(i, 1);
    for (const f of active) {
      if (f.f === g.f || (!self && chosen.has(f.f) === chosen.has(g.f))) continue;
      if (f.hi[1] < g.lo[1] || g.hi[1] < f.lo[1] || f.hi[2] < g.lo[2] || g.hi[2] < f.lo[2]) continue;
      const same = self ? mesh.faces[f.f].filter((v) => mesh.faces[g.f].includes(v)).map((v) => mesh.verts[v]) : [];
      // Two faces meeting at the edge they share do not cross there.
      meet(f, g, eps, overlap, (a, b) => (same.length > 1 && same.some((p, i) => same.slice(i + 1).some((q) => offLine(a, p, q)[0] <= eps && offLine(b, p, q)[0] <= eps))) || cuts.push({ f: f.f, a, b }, { f: g.f, a, b }));
    }
    active.push(g);
  }
  if (!cuts.length) return false;
  const { keys, from } = imprint(mesh, cuts, eps);
  // Faces that lie on each other are one face now.
  const seen = new Set();
  const twice = new Set(mesh.faces.flatMap((face, f) => { const key = [...face].sort((a, b) => a - b).join(); if (!seen.has(key)) { seen.add(key); return []; } return [f]; }));
  const sideOf = mesh.faces.map((_, f) => chosen.has(from.get(f))).filter((_, f) => !twice.has(f));
  if (twice.size) filterFaces(mesh, (f) => !twice.has(f));
  let alias = new Map();
  if (separate === 'ALL' || (self && separate === 'CUT')) alias = splitAlong(mesh, keys);
  else if (separate === 'CUT') {
    const other = new Set(mesh.faces.filter((_, f) => !sideOf[f]).flat());
    const kit = faceKit(mesh);
    const copies = new Map();
    mesh.faces.forEach((face, f) => {
      if (!sideOf[f] || !face.some((v) => other.has(v))) return;
      const ring = face.map((v) => { if (!other.has(v)) return v; if (!copies.has(v)) { const c = kit.copy(v); copies.set(v, c); alias.set(c, v); } return copies.get(v); });
      face.forEach((v, i) => { const k = (i + 1) % face.length; copyMarks(mesh, edgeKey(v, face[k]), edgeKey(ring[i], ring[k])); });
      kit.set(f, ring);
    });
    tidyEdges(mesh);
  }
  const root = (v) => { while (alias.has(v)) v = alias.get(v); return v; };
  const now = [...edgeMap(mesh)].flatMap(([key, e]) => (keys.has(edgeKey(root(e.a), root(e.b))) ? [key] : []));
  // In face mode there is nothing to choose of a cut.
  if (mesh.selMode === 'face') selectNone(mesh); else setEdgeSelection(mesh, now);
  return true;
}

function meet(f, g, eps, overlap, give) {
  const line = v3.cross(f.n, g.n);
  const bend = v3.len(line);
  if (bend > 1e-6) {
    const along = v3.mul(line, 1 / bend);
    const [P, Q] = [acrossPlane(f, g.o, g.n, along, eps), acrossPlane(g, f.o, f.n, along, eps)];
    for (const [a, b] of P) for (const [c, d] of Q) { const s = a[0] > c[0] ? a : c; const t = b[0] < d[0] ? b : d; if (t[0] - s[0] > eps) give(s[1], t[1]); }
    return;
  }
  if (!overlap || Math.abs(v3.dot(v3.sub(g.o, f.o), f.n)) > eps) return;
  // In one plane: the rim of each over the other.
  for (const [p, q] of [[f, g], [g, f]]) {
    p.pts.forEach((a, i) => {
      const b = p.pts[(i + 1) % p.pts.length];
      const d = v3.sub(b, a);
      const len = v3.len(d);
      if (len <= eps) return;
      const across = v3.mul(v3.cross(q.n, d), 1 / len);
      for (const [s, t] of acrossPlane(q, a, across, v3.mul(d, 1 / len), eps)) {
        const base = v3.dot(a, d) / len;
        const [x, y] = [Math.max(s[0], base), Math.min(t[0], base + len)];
        if (y - x > eps) give(x === s[0] ? s[1] : a, y === t[0] ? t[1] : b);
      }
    });
  }
}

// ─────────────── lines seen in a view

/** How far a point lies along a line of the view, 0 at its start and 1 at its end. */
function alongView(view, P, Q) {
  if (view.eye) {
    const [a, b] = [v3.sub(P, view.eye), v3.sub(Q, view.eye)];
    const [aa, ab, bb] = [v3.dot(a, a), v3.dot(a, b), v3.dot(b, b)];
    const det = aa * bb - ab * ab;
    return (x) => { const d = v3.sub(x, view.eye); const [da, db] = [v3.dot(d, a), v3.dot(d, b)]; const [s, t] = [(da * bb - db * ab) / det, (db * aa - da * ab) / det]; return s + t <= 0 ? NaN : t / (s + t); };
  }
  const way = v3.sub(Q, P);
  const q = v3.sub(way, v3.mul(view.dir, v3.dot(way, view.dir)));
  const l = v3.dot(q, q);
  return (x) => v3.dot(v3.sub(x, P), q) / l;
}
const rayOf = (view, p) => (view.eye ? { o: view.eye, d: v3.norm(v3.sub(p, view.eye)) } : { o: p, d: view.dir });

/**
 * Cuts lines into a mesh as a view sees them. `chains`: [{ points, closed }] in object space, anywhere along the line of sight. `view`: { eye } for a
 * perspective one, { dir } (away from the viewer) for a parallel one. `through`: faces behind others and turned away too. Returns what imprint does,
 * or null when nothing was hit.
 */
export function cutInView(mesh, chains, view, { through = false, faces = null } = {}) {
  const eps = sizeOf(mesh) * 1e-6;
  const hidden = new Set(mesh.hideF ?? []);
  const seen = (f, n) => through || v3.dot(n, view.eye ? v3.sub(mesh.verts[mesh.faces[f][0]], view.eye) : view.dir) < -1e-9;
  const pieces = mesh.faces.flatMap((face, f) => (hidden.has(f) || (faces && !faces.has(f)) || !seen(f, faceNormal(mesh, face)) ? [] : piecesOf(mesh, f, eps)));
  const block = through ? [] : mesh.faces.flatMap((_, f) => (hidden.has(f) ? [] : piecesOf(mesh, f, eps)));
  const covered = (x, f) => {
    const ray = rayOf(view, x);
    const far = view.eye ? v3.dist(x, view.eye) : 0;
    return block.some((b) => { if (b.f === f) return false; const slope = v3.dot(b.n, ray.d); if (Math.abs(slope) < 1e-9) return false; const t = v3.dot(v3.sub(b.o, ray.o), b.n) / slope; return (view.eye ? t > eps && t < far - eps * 20 : t < -eps * 20) && inPolygon(b.flat, b.to(v3.add(ray.o, v3.mul(ray.d, t)))); });
  };
  const cuts = [];
  for (const { points, closed } of chains) for (let i = 0; i + (closed ? 0 : 1) < points.length; i++) {
    const [P, Q] = [points[i], points[(i + 1) % points.length]];
    const normal = v3.norm(view.eye ? v3.cross(v3.sub(P, view.eye), v3.sub(Q, view.eye)) : v3.cross(view.dir, v3.sub(Q, P)));
    if (!v3.len(normal)) continue;
    const share = alongView(view, P, Q);
    for (const piece of pieces) {
      const line = v3.cross(piece.n, normal);
      if (v3.len(line) < 1e-9) continue;
      const drop = (p) => { const ray = rayOf(view, p); const t = v3.dot(v3.sub(piece.o, ray.o), piece.n) / v3.dot(piece.n, ray.d); return v3.add(ray.o, v3.mul(ray.d, t)); };
      for (const [[, a], [, b]] of acrossPlane(piece, P, normal, v3.norm(line), eps)) {
        let [s, t, p, q] = [share(a), share(b), a, b];
        if (s > t) [s, t, p, q] = [t, s, q, p];
        if (!(t > 1e-9 && s < 1 - 1e-9)) continue;
        if (s < 0) p = drop(P);
        if (t > 1) q = drop(Q);
        if (v3.dist(p, q) <= eps || (!through && covered(v3.lerp(p, q, 0.5), piece.f))) continue;
        cuts.push({ f: piece.f, a: p, b: q });
      }
    }
  }
  return cuts.length ? imprint(mesh, cuts, eps) : null;
}

/** Cuts outlines into a mesh and selects the faces that came to lie inside them. Returns false when they miss it. */
export function projectOutlines(mesh, chains, view, { through = false } = {}) {
  const done = cutInView(mesh, chains, view, { through });
  if (!done) return false;
  const [x, y] = flatAxes(v3.norm(view.dir));
  // Points as the view sees them, flat.
  const flat = (p) => { if (!view.eye) return [v3.dot(p, x), v3.dot(p, y)]; const d = v3.sub(p, view.eye); const z = v3.dot(d, view.dir); return [v3.dot(d, x) / z, v3.dot(d, y) / z]; };
  const rings = chains.filter((c) => c.closed && c.points.length > 2).map((c) => c.points.map(flat));
  const within = (f) => { const face = mesh.faces[f]; const t = (triangulateFace(mesh, face)[0] ?? [0, 1, 2]).map((i) => face[i]); const c = flat(v3.mul(t.reduce((s, v) => v3.add(s, mesh.verts[v]), [0, 0, 0]), 1 / t.length)); return rings.reduce((on, r) => (inPolygon(r, c) ? !on : on), false); };
  const edges = edgeMap(mesh);
  const picked = new Set();
  const start = [...new Set([...done.keys].flatMap((key) => edges.get(key)?.faces ?? []))].filter((f) => (through || v3.dot(faceNormal(mesh, mesh.faces[f]), view.eye ? v3.sub(mesh.verts[mesh.faces[f][0]], view.eye) : view.dir) < 0) && within(f));
  for (const f of start) picked.add(f);
  while (start.length) { const face = mesh.faces[start.pop()]; face.forEach((a, i) => { const key = edgeKey(a, face[(i + 1) % face.length]); if (done.keys.has(key)) return; for (const g of edges.get(key).faces) if (!picked.has(g) && within(g)) { picked.add(g); start.push(g); } }); }
  // Edge mode afterwards, as in the reference program, with what lies inside chosen.
  mesh.selMode = 'edge';
  setFaceSelection(mesh, [...picked]);
  return true;
}

/** The rim and the loose edges of a mesh as lines. */
export function outlinesOf(mesh) {
  const edges = [...edgeMap(mesh).values()];
  const rim = edges.filter((e) => e.faces.length < 2);
  const next = new Map();
  for (const e of rim) for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) { if (!next.has(a)) next.set(a, []); next.get(a).push(b); }
  const done = new Set();
  const out = [];
  const run = (start) => { const list = [start]; let v = start; for (;;) { const w = next.get(v).find((k) => !done.has(edgeKey(v, k))); if (w === undefined) break; done.add(edgeKey(v, w)); if (w === start) return { verts: list, closed: true }; list.push(w); v = w; if (next.get(v).length !== 2) break; } return { verts: list, closed: false }; };
  for (const v of next.keys()) if (next.get(v).length !== 2) while (next.get(v).some((k) => !done.has(edgeKey(v, k)))) out.push(run(v));
  for (const v of next.keys()) while (next.get(v).some((k) => !done.has(edgeKey(v, k)))) out.push(run(v));
  return out.filter((r) => r.verts.length > 1).map((r) => ({ points: r.verts.map((v) => mesh.verts[v]), closed: r.closed }));
}
