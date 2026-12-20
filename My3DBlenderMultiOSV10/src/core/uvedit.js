// Changes to a UV map: islands turned, evened out and scattered, corners merged, snapped and torn, maps copied from part to part, quads laid out
// along an active one, and the map seen from a view.
import { edgeKey, edgeMap, faceArea, selectedFaces, v3 } from './mesh.js';
import { faceKeys, keyEnds } from './meshsel.js';
import { areaUVOf, earsOf, flatUVs, selectedCorners, selectedUVFaces, setCorners, uvFaces, uvIslandsOf } from './uvsel.js';

const NEAR = 1e-4;
export const boxOf = (points) => { const lo = [Infinity, Infinity]; const hi = [-Infinity, -Infinity]; for (const p of points) for (let k = 0; k < 2; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } return [lo, hi]; };
const centerOf = (points) => { const [lo, hi] = boxOf(points); return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2]; };
/** Moves the corners of some faces by a function of their place. */
export const mapUVs = (mesh, faces, fn) => { for (const f of faces) mesh.uvs[f] = mesh.uvs[f].map(fn); };
const ringsOf = (mesh, faces) => faces.flatMap((f) => mesh.uvs[f]);
/** Islands of the faces that are selected whole. */
export const selectedIslands = (doc, mesh) => uvIslandsOf(mesh, selectedUVFaces(doc, mesh));

// ─────────────── turning islands

/**
 * Turns every selected island so that it stands straight. `method`: AUTO (its edges, long ones count for more), EDGE (the selected edges) or GEOMETRY
 * (the `axis` of the model points up in the map). `aspect`: the picture's width over its height.
 */
export function alignRotation(doc, mesh, { method = 'AUTO', axis = 'X', aspect = 1, rows = null } = {}) {
  const chosen = new Set(selectedCorners(doc, mesh).map(([f, i]) => `${f}:${i}`));
  const marked = (f, i) => (mesh.uvSelE && !doc.uvSync ? Boolean(mesh.uvSelE[`${f}:${i}`]) : chosen.has(`${f}:${i}`) && chosen.has(`${f}:${(i + 1) % mesh.faces[f].length}`));
  const all = uvIslandsOf(mesh, uvFaces(doc, mesh));
  let count = 0;
  for (const part of all) {
    if (!part.some((f) => mesh.faces[f].some((_, i) => (method === 'EDGE' ? marked(f, i) : chosen.has(`${f}:${i}`))))) continue;
    let angle = 0;
    if (method === 'GEOMETRY') {
      const row = rows?.[axis] ?? { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] }[axis];
      let [su, sv] = [0, 0];
      for (const f of part) {
        const [ring, uv] = [mesh.faces[f], mesh.uvs[f]];
        for (let i = 2; i < ring.length; i++) {
          const [a, b] = [[(uv[i - 1][0] - uv[0][0]) * aspect, uv[i - 1][1] - uv[0][1]], [(uv[i][0] - uv[0][0]) * aspect, uv[i][1] - uv[0][1]]];
          const det = a[0] * b[1] - a[1] * b[0];
          if (Math.abs(det) < 1e-14) continue;
          const [p, q] = [v3.sub(mesh.verts[ring[i - 1]], mesh.verts[ring[0]]), v3.sub(mesh.verts[ring[i]], mesh.verts[ring[0]])];
          const size = v3.len(v3.cross(p, q));
          // How the model moves along U and V here.
          su += ((v3.dot(p, row) * b[1] - v3.dot(q, row) * a[1]) / det) * size;
          sv += ((v3.dot(q, row) * a[0] - v3.dot(p, row) * b[0]) / det) * size;
        }
      }
      if (!su && !sv) continue;
      angle = Math.atan2(su, sv);
    } else {
      // Directions a quarter turn apart count as one; selected edges are to stand, whichever way they run.
      const fold = method === 'EDGE' ? 2 : 4;
      let [c, s] = [0, 0];
      for (const f of part) {
        const uv = mesh.uvs[f];
        uv.forEach((p, i) => {
          const j = (i + 1) % uv.length;
          if (method === 'EDGE' && !marked(f, i)) return;
          const [dx, dy] = [(uv[j][0] - p[0]) * aspect, uv[j][1] - p[1]];
          const a = fold * Math.atan2(dy, dx);
          c += Math.cos(a); s += Math.sin(a);
        });
      }
      if (Math.abs(c) + Math.abs(s) < 1e-12) continue;
      angle = -Math.atan2(s, c) / fold;
      if (method === 'EDGE') { angle += Math.PI / 2; if (angle > Math.PI / 2) angle -= Math.PI; }
    }
    count++;
    if (Math.abs(angle) < 1e-12) continue;
    const mid = centerOf(ringsOf(mesh, part));
    const [co, si] = [Math.cos(angle), Math.sin(angle)];
    mapUVs(mesh, part, ([x, y]) => { const [dx, dy] = [(x - mid[0]) * aspect, y - mid[1]]; return [mid[0] + (dx * co - dy * si) / aspect, mid[1] + dx * si + dy * co]; });
  }
  return count;
}

/** Moves, turns and scales each selected island by chance. `rand`: () => 0…1. */
export function scatterIslands(doc, mesh, { loc = [0, 0], rot = 0, scale = [1, 1], even = false, useLoc = true, useRot = true, useScale = true }, rand, aspect = 1) {
  const islands = selectedIslands(doc, mesh);
  for (const island of islands) {
    const any = () => rand() * 2 - 1;
    const move = useLoc ? [any() * loc[0], any() * loc[1]] : [any() && 0, any() && 0];
    const turn = any() * (useRot ? rot : 0);
    const [a, b] = [any(), any()];
    const part = (s, x) => (useScale ? 1 + x * Math.abs(s - 1) * Math.sign(s - 1 || 1) : 1);
    const size = [part(scale[0], a), even ? part(scale[0], a) : part(scale[1], b)];
    const mid = centerOf(ringsOf(mesh, island));
    const [co, si] = [Math.cos(turn), Math.sin(turn)];
    mapUVs(mesh, island, ([x, y]) => { const [dx, dy] = [(x - mid[0]) * size[0] * aspect, (y - mid[1]) * size[1]]; return [mid[0] + move[0] + (dx * co - dy * si) / aspect, mid[1] + move[1] + dx * si + dy * co]; });
  }
  return islands.length;
}

/** Scales selected islands so that all show the model at one size. `scaleUV`: also evens out both directions of each, `shear`: and the slant between them. */
export function averageScale(doc, mesh, { scaleUV = false, shear = false, scale = [1, 1, 1] } = {}) {
  const islands = selectedIslands(doc, mesh);
  if (!islands.length) return 0;
  const sized = { verts: mesh.verts.map((v) => v.map((x, k) => x * scale[k])), faces: mesh.faces };
  if (scaleUV || shear) for (const island of islands) {
    // How the model runs along U and V in each triangle, and how much of it that is.
    const runs = island.flatMap((f) => earsOf(mesh.uvs[f]).flatMap(([i, j, k]) => {
      const [ring, at] = [mesh.faces[f], mesh.uvs[f]];
      const [a, b] = [[at[j][0] - at[i][0], at[j][1] - at[i][1]], [at[k][0] - at[i][0], at[k][1] - at[i][1]]];
      const det = a[0] * b[1] - a[1] * b[0];
      const [p, q] = [v3.sub(sized.verts[ring[j]], sized.verts[ring[i]]), v3.sub(sized.verts[ring[k]], sized.verts[ring[i]])];
      const size = v3.len(v3.cross(p, q)) / 2;
      return Math.abs(det) < 1e-14 || !size ? [] : [{ u: v3.mul(v3.sub(v3.mul(p, b[1]), v3.mul(q, a[1])), 1 / det), v: v3.mul(v3.sub(v3.mul(q, a[0]), v3.mul(p, b[0])), 1 / det), size }];
    }));
    if (!runs.length) continue;
    const leant = (r, s) => v3.sub(r.v, v3.mul(r.u, s));
    let slant = 0;
    if (shear) {
      // The slant that leaves U and V square to each other on the whole.
      const off = (s) => runs.reduce((sum, r) => { const v = leant(r, s); return sum + (r.size * v3.dot(r.u, v)) / (v3.len(r.u) * v3.len(v) || 1); }, 0);
      let [lo, hi] = [-10, 10];
      for (let n = 0; n < 50; n++) { const s = (lo + hi) / 2; if (off(s) > 0) lo = s; else hi = s; }
      slant = (lo + hi) / 2;
    }
    const k = scaleUV ? Math.sqrt(runs.reduce((sum, r) => sum + r.size * v3.len(r.u), 0) / (runs.reduce((sum, r) => sum + r.size * v3.len(leant(r, slant)), 0) || 1)) : 1;
    const mid = centerOf(ringsOf(mesh, island));
    mapUVs(mesh, island, ([x, y]) => [mid[0] + (x - mid[0] + (y - mid[1]) * slant) * k, mid[1] + (y - mid[1]) / k]);
    const now = centerOf(ringsOf(mesh, island));
    mapUVs(mesh, island, ([x, y]) => [x + mid[0] - now[0], y + mid[1] - now[1]]);
  }
  const sizes = islands.map((island) => [island.reduce((s, f) => s + faceArea(sized, mesh.faces[f]), 0), island.reduce((s, f) => s + Math.abs(areaUVOf(mesh.uvs[f])), 0)]);
  const [real, flat] = [0, 1].map((k) => sizes.reduce((s, x) => s + x[k], 0));
  if (!real || !flat) return 0;
  islands.forEach((island, n) => {
    const [r, u] = sizes[n];
    if (!r || !u) return;
    const k = Math.sqrt((r / u) * (flat / real));
    const mid = centerOf(ringsOf(mesh, island));
    mapUVs(mesh, island, ([x, y]) => [mid[0] + (x - mid[0]) * k, mid[1] + (y - mid[1]) * k]);
  });
  return islands.length;
}

// ─────────────── merging and snapping

/** Numbers of the points in the order of a tree that halves them by X and Y in turn: who is first to gather others does not hang on the numbers of the faces. */
function halvedOrder(points) {
  const order = points.map((_, i) => i);
  const halve = (first, count, axis) => {
    if (count < 2) return;
    const middle = first + (count >> 1);
    let [left, right] = [first, first + count - 1];
    const swap = (a, b) => { const n = order[a]; order[a] = order[b]; order[b] = n; };
    while (right > left) {
      const pivot = points[order[right]][axis];
      let [i, j] = [left - 1, right];
      for (;;) {
        do i++; while (points[order[i]][axis] < pivot);
        do j--; while (j > left && points[order[j]][axis] > pivot);
        if (i >= j) break;
        swap(i, j);
      }
      swap(i, right);
      if (i >= middle) right = i - 1;
      if (i <= middle) left = i + 1;
    }
    halve(first, middle - first, 1 - axis);
    halve(middle + 1, first + count - middle - 1, 1 - axis);
  };
  halve(0, points.length, 0);
  return order;
}

/** Merges selected corners closer than `threshold`. `unselected`: onto unselected ones near by, `shared`: only corners of one vertex of the mesh. */
export function mergeNear(doc, mesh, { threshold = 0.02, unselected = false, shared = false } = {}) {
  const faces = uvFaces(doc, mesh);
  const flat = flatUVs(mesh, faces);
  const row = new Map(faces.map((f, k) => [f, k]));
  const on = [...new Set(selectedCorners(doc, mesh).map(([f, i]) => flat.mesh.faces[row.get(f)][i]))];
  const at = flat.mesh.verts;
  const vertOf = (p) => { const [f, i] = flat.corners[p][0]; return mesh.faces[f][i]; };
  const far = (p, q) => Math.hypot(at[p][0] - at[q][0], at[p][1] - at[q][1]);
  const put = (p, uv) => { for (const [f, i] of flat.corners[p]) mesh.uvs[f][i] = [...uv]; };
  const size = Math.max(threshold, 1e-9);
  const cells = new Map();
  const cell = (p, dx = 0, dy = 0) => `${Math.floor(at[p][0] / size) + dx},${Math.floor(at[p][1] / size) + dy}`;
  const add = (p) => { const key = cell(p); if (!cells.has(key)) cells.set(key, []); cells.get(key).push(p); };
  const near = function* near(p) { for (let dx = -1; dx < 2; dx++) for (let dy = -1; dy < 2; dy++) yield* cells.get(cell(p, dx, dy)) ?? []; };
  let merged = 0;
  if (unselected) {
    const chosen = new Set(on);
    at.forEach((_, p) => { if (!chosen.has(p)) add(p); });
    for (const p of on) {
      let best = null;
      for (const q of near(p)) { if (shared && vertOf(p) !== vertOf(q)) continue; const d = far(p, q); if (d <= threshold && (!best || d < best[1])) best = [q, d]; }
      if (best) { put(p, at[best[0]]); merged++; }
    }
    return merged;
  }
  for (const p of on) add(p);
  const done = new Set();
  const corners = selectedCorners(doc, mesh);
  const turn = shared ? on : new Set(halvedOrder(corners.map(([f, i]) => mesh.uvs[f][i].map(Math.fround))).map((n) => flat.mesh.faces[row.get(corners[n][0])][corners[n][1]]));
  for (const p of turn) {
    if (done.has(p)) continue;
    const group = [...new Set(near(p))].filter((q) => q !== p && !done.has(q) && far(p, q) <= threshold && (!shared || vertOf(p) === vertOf(q)));
    if (!group.length) continue;
    const all = [p, ...group];
    const count = all.reduce((s, q) => s + flat.corners[q].length, 0);
    const mid = [0, 1].map((k) => all.reduce((s, q) => s + at[q][k] * flat.corners[q].length, 0) / count);
    for (const q of all) { done.add(q); put(q, mid); }
    merged += group.length;
  }
  return merged;
}

/** The middle of the selected corners: of their box, or their mean. */
export function selectionCenter(doc, mesh, pivot = 'CENTER') {
  const list = selectedCorners(doc, mesh).map(([f, i]) => mesh.uvs[f][i]);
  if (!list.length) return null;
  return pivot === 'MEDIAN' ? [0, 1].map((k) => list.reduce((s, p) => s + p[k], 0) / list.length) : centerOf(list);
}

/** Snaps the selected corners. `target`: PIXELS, CURSOR, CURSOR_OFFSET or ADJACENT_UNSELECTED. `size`: of the picture. */
export function snapCorners(doc, mesh, target, { size = [256, 256], cursor = [0, 0], pivot = 'CENTER' } = {}) {
  const list = selectedCorners(doc, mesh);
  if (!list.length) return 0;
  if (target === 'ADJACENT_UNSELECTED') {
    const chosen = new Set(list.map(([f, i]) => `${f}:${i}`));
    const sum = new Map();
    for (const f of uvFaces(doc, mesh)) mesh.faces[f].forEach((v, i) => { if (chosen.has(`${f}:${i}`)) return; const s = sum.get(v) ?? [0, 0, 0]; sum.set(v, [s[0] + mesh.uvs[f][i][0], s[1] + mesh.uvs[f][i][1], s[2] + 1]); });
    let count = 0;
    for (const [f, i] of list) { const s = sum.get(mesh.faces[f][i]); if (s) { mesh.uvs[f][i] = [s[0] / s[2], s[1] / s[2]]; count++; } }
    return count;
  }
  const mid = target === 'CURSOR_OFFSET' ? selectionCenter(doc, mesh, pivot) : null;
  for (const [f, i] of list) {
    const uv = mesh.uvs[f][i];
    mesh.uvs[f][i] = target === 'PIXELS' ? [Math.round(uv[0] * size[0]) / size[0], Math.round(uv[1] * size[1]) / size[1]] : target === 'CURSOR' ? [...cursor] : [uv[0] + cursor[0] - mid[0], uv[1] + cursor[1] - mid[1]];
  }
  return list.length;
}

// ─────────────── tearing

/** The corners round a point in order, with the edge (a key of the flat mesh) after each: parted where the island ends. */
function fanRound(flat, row, edges, p) {
  const m = flat.mesh;
  const all = flat.corners[p].map(([f, i]) => { const k = row.get(f); const ring = m.faces[k]; return { f, i, k, after: edgeKey(p, ring[(i + 1) % ring.length]), before: edgeKey(p, ring[(i + ring.length - 1) % ring.length]) }; });
  const left = new Set(all);
  const out = [];
  while (left.size) {
    // From a side on the rim where there is one, then on across each edge.
    let c = [...left].find((x) => ![...left].some((y) => y !== x && y.after === x.before)) ?? left.values().next().value;
    const run = [];
    for (; c; c = edges.get(c.after).faces.length === 2 ? [...left].find((y) => y.before === run.at(-1).after) : undefined) { left.delete(c); run.push(c); }
    out.push(run);
  }
  return out;
}
const centerOfRing = (ring) => [0, 1].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / ring.length);
/** Tears the selection out of the map towards a place: the side that lies there stays selected and comes off the other. */
export function ripUVs(doc, mesh, toward) {
  if (doc.uvSync || !mesh.uvSel) return false;
  const faces = uvFaces(doc, mesh);
  const flat = flatUVs(mesh, faces);
  const row = new Map(faces.map((f, k) => [f, k]));
  const m = flat.mesh;
  const edges = edgeMap(m);
  const chosen = new Set(selectedCorners(doc, mesh).map(([f, i]) => m.faces[row.get(f)][i]));
  const whole = new Set(selectedUVFaces(doc, mesh).filter((f) => mesh.faces[f].every((_, i) => mesh.uvSelE?.[`${f}:${i}`])));
  const line = new Set();
  for (const f of faces) mesh.faces[f].forEach((_, i) => { if (mesh.uvSelE?.[`${f}:${i}`]) line.add(faceKeys(m.faces[row.get(f)])[i]); });
  const dir = (p, key) => { const [a, b] = keyEnds(key); const q = m.verts[a === p ? b : a]; return Math.atan2(q[1] - m.verts[p][1], q[0] - m.verts[p][0]); };
  const apart = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const width = (p, c) => apart(dir(p, c.after), dir(p, c.before));
  const keep = [];
  // The two sides of a torn line: corners joined across each selected edge at its far end.
  const sides = [];
  const sideOf = new Map();
  const own = [];
  const find = (x) => { while (own[x] !== x) x = own[x]; return x; };
  for (const p of chosen) {
    const runs = fanRound(flat, row, edges, p);
    const cuts = runs.flat().filter((c) => line.has(c.after) || line.has(c.before));
    if (!cuts.length) {
      // A point on its own: the half round the edge that points towards the place.
      const list = runs.flat();
      if (list.length < 2) continue;
      const goal = Math.atan2(toward[1] - m.verts[p][1], toward[0] - m.verts[p][0]);
      const inner = list.filter((c) => list.some((d) => d.before === c.after));
      if (!inner.length) { keep.push(list.sort((a, b) => Math.min(apart(dir(p, a.after), goal), apart(dir(p, a.before), goal)) - Math.min(apart(dir(p, b.after), goal), apart(dir(p, b.before), goal)))[0]); continue; }
      const start = inner.sort((a, b) => apart(dir(p, a.after), goal) - apart(dir(p, b.after), goal))[0];
      const next = (c) => list.find((d) => d.before === c.after);
      const back = (c) => list.find((d) => d.after === c.before);
      const total = list.reduce((sum, c) => sum + width(p, c), 0);
      const part = [start, next(start)];
      let size = part.reduce((sum, c) => sum + width(p, c), 0);
      for (let [a, b] = part, on = true; on;) {
        on = false;
        for (const [c, end] of [[next(b), 1], [back(a), 0]]) if (c && !part.includes(c) && part.length < list.length - 1 && size + width(p, c) <= total / 2 + 1e-3) { part.push(c); size += width(p, c); if (end) b = c; else a = c; on = true; }
      }
      keep.push(...(part.length < list.length ? part : [start]));
      continue;
    }
    for (const run of runs) {
      const marks = run.flatMap((c, n) => (line.has(c.after) && (n + 1 < run.length || run[0].before === c.after) ? [n] : []));
      const closed = run[0].before === run.at(-1).after;
      const stops = new Set(marks);
      // Where the line ends inside the map the tear goes on to the other side.
      if (closed && marks.length === 1) {
        const around = run.map((_, n) => run[(marks[0] + 1 + n) % run.length]);
        if (around.length > 1) stops.add(run.indexOf(around[(around.length >> 1) - 1]));
      }
      const first = closed && stops.size ? ([...stops][0] + 1) % run.length : 0;
      let group = null;
      run.forEach((_, n) => {
        const at = (first + n) % run.length;
        if (group === null) { group = sides.length; sides.push([]); own.push(group); }
        sides[group].push({ ...run[at], p });
        sideOf.set(`${run[at].f}:${run[at].i}`, group);
        if (stops.has(at)) group = null;
      });
    }
  }
  const used = new Map();
  for (const key of line) {
    const [a, b] = keyEnds(key);
    for (const k of edges.get(key).faces) {
      const f = flat.faces[k];
      const at = (p) => sideOf.get(`${f}:${m.faces[k].indexOf(p)}`);
      if (at(a) !== undefined && at(b) !== undefined) own[find(at(a))] = find(at(b));
    }
  }
  sides.forEach((_, n) => { const r = find(n); if (!used.has(r)) used.set(r, []); used.get(r).push(n); });
  // Sides meet along the edges they share; of each pair the one at the place stays.
  const settled = new Set();
  const linked = new Map();
  for (const key of line) for (const v of keyEnds(key)) { if (!linked.has(v)) linked.set(v, []); linked.get(v).push(key); }
  for (const first of line) {
    if (settled.has(first)) continue;
    const part = [first];
    settled.add(first);
    for (let n = 0; n < part.length; n++) for (const v of keyEnds(part[n])) for (const key of linked.get(v)) if (!settled.has(key)) { settled.add(key); part.push(key); }
    const groups = new Set(part.flatMap((key) => edges.get(key).faces.map((k) => find(sideOf.get(`${flat.faces[k]}:${m.faces[k].indexOf(keyEnds(key)[0])}`)))));
    const held = [...groups].filter((g) => used.get(g).some((n) => sides[n].some((c) => whole.has(c.f))));
    let pick = held;
    if (!held.length) {
      // The side whose faces lean towards the place, seen from the middle of the line.
      const on = new Set(part);
      const beside = [...groups].map((g) => ({ g, list: used.get(g).flatMap((n) => sides[n]).filter((c) => on.has(c.after) || on.has(c.before)) }));
      const all = [...groups].flatMap((g) => used.get(g).flatMap((n) => sides[n]));
      const from = [0, 1].map((d) => toward[d] - all.reduce((sum, c) => sum + m.verts[c.p][d], 0) / all.length);
      const lean = ({ list }) => list.reduce((sum, c) => { const mid = centerOfRing(m.faces[c.k].map((q) => m.verts[q])); return sum + from[0] * (mid[0] - m.verts[c.p][0]) + from[1] * (mid[1] - m.verts[c.p][1]); }, 0);
      pick = [beside.reduce((best, x) => (lean(x) > lean(best) ? x : best)).g];
    }
    for (const g of pick) for (const n of used.get(g)) keep.push(...sides[n]);
  }
  // Along the rim of an island there is nothing to tear.
  if (!keep.length || new Set(keep.map(({ f, i }) => `${f}:${i}`)).size === Object.keys(mesh.uvSel).length) return false;
  setCorners(mesh, keep.map(({ f, i }) => [f, i]));
  return true;
}

// ─────────────── seams

/** Marks the selected edges of the map as seams in the mesh, or takes the marks off. */
export function markSeams(doc, mesh, clear = false) {
  const chosen = new Set(selectedCorners(doc, mesh).map(([f, i]) => `${f}:${i}`));
  const keys = new Set();
  for (const f of uvFaces(doc, mesh)) faceKeys(mesh.faces[f]).forEach((key, i, all) => { if (doc.uvSync || !mesh.uvSelE ? chosen.has(`${f}:${i}`) && chosen.has(`${f}:${(i + 1) % all.length}`) : mesh.uvSelE[`${f}:${i}`]) keys.add(key); });
  if (!keys.size) return 0;
  const seam = ((mesh.marks ??= {}).seam ??= {});
  for (const key of keys) if (clear) delete seam[key]; else seam[key] = true;
  return keys.size;
}

/** Marks the edges where the map is torn. */
export function seamsFromIslands(doc, mesh, { seams = true, sharp = false } = {}) {
  const faces = uvFaces(doc, mesh);
  const shown = new Set(faces);
  const at = (f, v) => mesh.uvs[f][mesh.faces[f].indexOf(v)];
  const same = (p, q) => Math.abs(p[0] - q[0]) <= NEAR && Math.abs(p[1] - q[1]) <= NEAR;
  let count = 0;
  for (const [key, e] of edgeMap(mesh)) {
    if (!e.faces.some((f) => shown.has(f))) continue;
    const torn = e.faces.length > 1 && e.faces.slice(1).some((g) => !mesh.uvs[g] || !same(at(e.faces[0], e.a), at(g, e.a)) || !same(at(e.faces[0], e.b), at(g, e.b)));
    mesh.marks ??= {};
    for (const [on, kind] of [[seams, 'seam'], [sharp, 'sharp']]) {
      if (!on) continue;
      const marks = (mesh.marks[kind] ??= {});
      if (torn) { marks[key] = true; count++; }
    }
  }
  return count;
}

// ─────────────── copying

let clipboard = null;
/** Walks over a part of the mesh from one corner, always in the same order: the faces met, how each was entered, and a signature of it all. */
function walk(mesh, inside, edges, f0, i0) {
  const order = [[f0, i0]];
  const at = new Map([[f0, 0]]);
  const sign = [];
  const index = new Map();
  for (let n = 0; n < order.length; n++) {
    const [f, start] = order[n];
    const face = mesh.faces[f];
    sign.push(`f${face.length}`);
    for (let k = 0; k < face.length; k++) {
      const i = (start + k) % face.length;
      const v = face[i];
      if (!index.has(v)) index.set(v, index.size);
      sign.push(index.get(v));
      const w = face[(i + 1) % face.length];
      for (const g of edges.get(edgeKey(v, w)).faces) {
        if (g === f || !inside.has(g) || at.has(g)) continue;
        at.set(g, order.length);
        const other = mesh.faces[g];
        const a = other.indexOf(v);
        order.push([g, other[(a + 1) % other.length] === w ? a : other.indexOf(w)]);
      }
    }
  }
  return { order, sign: sign.join() };
}
const partsOf = (mesh, faces, edges) => {
  const left = new Set(faces);
  const out = [];
  while (left.size) {
    const list = [left.values().next().value];
    left.delete(list[0]);
    for (let n = 0; n < list.length; n++) for (const key of faceKeys(mesh.faces[list[n]])) for (const g of edges.get(key).faces) if (left.delete(g)) list.push(g);
    out.push(list);
  }
  return out;
};
/** Keeps the maps of the selected faces, part by part. Returns how many parts. */
export function copyUVs(doc, mesh) {
  const faces = selectedUVFaces(doc, mesh);
  if (!faces.length) return 0;
  const edges = edgeMap(mesh);
  clipboard = partsOf(mesh, faces, edges).map((part) => {
    const inside = new Set(part);
    const { order, sign } = walk(mesh, inside, edges, part[0], 0);
    return { sign, faces: part.length, uvs: order.map(([f, start]) => mesh.faces[f].map((_, k) => [...mesh.uvs[f][(start + k) % mesh.faces[f].length]])) };
  });
  return clipboard.length;
}
/** Puts the kept maps on selected parts that are built the same way. Returns { pasted, missed }, or null when nothing was copied. */
export function pasteUVs(doc, mesh) {
  if (!clipboard) return null;
  const edges = edgeMap(mesh);
  const faces = selectedUVFaces(doc, mesh);
  let [pasted, missed] = [0, 0];
  for (const part of partsOf(mesh, faces, edges)) {
    const inside = new Set(part);
    const fits = clipboard.filter((c) => c.faces === part.length);
    let hit = null;
    for (const f of fits.length ? part : []) {
      for (let i = 0; i < mesh.faces[f].length && !hit; i++) {
        if (!fits.some((c) => c.sign.startsWith(`f${mesh.faces[f].length},`))) break;
        const { order, sign } = walk(mesh, inside, edges, f, i);
        const c = fits.find((x) => x.sign === sign);
        if (c) hit = { order, c };
      }
      if (hit) break;
    }
    if (!hit) { missed++; continue; }
    pasted++;
    hit.order.forEach(([f, start], n) => { const size = mesh.faces[f].length; for (let k = 0; k < size; k++) mesh.uvs[f][(start + k) % size] = [...hit.c.uvs[n][k]]; });
  }
  return { pasted, missed };
}

// ─────────────── laying out

/** Lays the selected quads out on from the active one. `mode`: EVEN, LENGTH (by the edge passed over) or LENGTH_AVERAGE (by the mean over a whole ring). */
export function followQuads(mesh, active, mode = 'LENGTH_AVERAGE', faces = selectedFaces(mesh)) {
  const quads = new Set(faces.filter((f) => mesh.faces[f].length === 4));
  quads.add(active);
  const edges = edgeMap(mesh);
  const seams = mesh.marks?.seam ?? {};
  const length = new Map();
  for (const [key, e] of edges) length.set(key, v3.dist(mesh.verts[e.a], mesh.verts[e.b]));
  if (mode === 'LENGTH_AVERAGE') {
    // Edges across from each other in a strip of quads share their mean length.
    const own = new Map([...edges.keys()].map((key) => [key, key]));
    const find = (x) => { while (own.get(x) !== x) { own.set(x, own.get(own.get(x))); x = own.get(x); } return x; };
    for (const f of quads) { const k = faceKeys(mesh.faces[f]); own.set(find(k[2]), find(k[0])); own.set(find(k[3]), find(k[1])); }
    const sum = new Map();
    for (const key of own.keys()) { const r = find(key); const s = sum.get(r) ?? [0, 0]; sum.set(r, [s[0] + length.get(key), s[1] + 1]); }
    for (const key of own.keys()) { const s = sum.get(find(key)); length.set(key, s[0] / s[1]); }
  }
  const done = new Set([active]);
  const queue = [active];
  for (let n = 0; n < queue.length; n++) {
    const f = queue[n];
    const ring = mesh.faces[f];
    const uv = mesh.uvs[f];
    for (let i = 0; i < 4; i++) {
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => (i + k) % 4);
      const key = edgeKey(ring[a], ring[b]);
      if (seams[key]) continue;
      for (const g of edges.get(key).faces) {
        if (done.has(g) || !quads.has(g)) continue;
        done.add(g);
        queue.push(g);
        const other = mesh.faces[g];
        const at = (v) => other.indexOf(v);
        const [pa, pb] = [at(ring[a]), at(ring[b])];
        // The vertices across: next to a, and next to b.
        const beside = (p, q) => ((p + 1) % 4 === q ? (p + 3) % 4 : (p + 1) % 4);
        const [qa, qb] = [beside(pa, pb), beside(pb, pa)];
        const on = (p, q) => length.get(edgeKey(p, q));
        const rate = mode === 'EVEN' ? 1 : (on(other[qa], other[pa]) + on(other[qb], other[pb])) / (on(ring[a], ring[d]) + on(ring[b], ring[c]) || 1);
        const out = [];
        out[pa] = [...uv[a]]; out[pb] = [...uv[b]];
        out[qa] = [0, 1].map((k) => uv[a][k] + (uv[a][k] - uv[d][k]) * rate);
        out[qb] = [0, 1].map((k) => uv[b][k] + (uv[b][k] - uv[c][k]) * rate);
        mesh.uvs[g] = out;
      }
    }
  }
  return done.size - 1;
}

/** Gives faces the map a view sees. `project(v)`: where a vertex lies, already flat. `aspect` widens by the picture's shape. */
export function projectFaces(mesh, faces, project, { aspect = 1, clip = false, fill = false } = {}) {
  mesh.uvs ??= mesh.faces.map((face) => face.map(() => [0, 0]));
  for (const f of faces) mesh.uvs[f] = mesh.faces[f].map((v) => project(mesh.verts[v]));
  fitProjection(mesh, faces, { aspect, clip, fill });
}
/** What the projections share: widths by the picture's shape, then all of it into the square, or only what sticks out cut back to its rim. */
export function fitProjection(mesh, faces, { aspect = 1, clip = false, fill = false } = {}) {
  if (aspect !== 1) mapUVs(mesh, faces, ([x, y]) => (aspect > 1 ? [(x - 0.5) / aspect + 0.5, y] : [x, (y - 0.5) * aspect + 0.5]));
  if (fill) {
    const [lo, hi] = boxOf(ringsOf(mesh, faces));
    const [w, h] = [hi[0] - lo[0] || 1, hi[1] - lo[1] || 1];
    mapUVs(mesh, faces, ([x, y]) => [(x - lo[0]) / w, (y - lo[1]) / h]);
  } else if (clip) mapUVs(mesh, faces, (p) => p.map((x) => Math.max(0, Math.min(1, x))));
}

// ─────────────── moving, turning, sizing

export const UV_PIVOTS = ['CENTER', 'MEDIAN', 'CURSOR', 'INDIVIDUAL_ORIGINS'];
/** The groups of corners that turn about one point each: { corners, center }. */
export function pivotGroups(doc, mesh, pivot = doc.uvPivot ?? 'CENTER') {
  const corners = selectedCorners(doc, mesh);
  if (!corners.length) return [];
  if (pivot === 'CURSOR') return [{ corners, center: [...(doc.uvCursor ?? [0, 0])] }];
  if (pivot !== 'INDIVIDUAL_ORIGINS') return [{ corners, center: selectionCenter(doc, mesh, pivot) }];
  return uvIslandsOf(mesh, [...new Set(corners.map(([f]) => f))]).map((part) => {
    const own = new Set(part);
    const list = corners.filter(([f]) => own.has(f));
    return { corners: list, center: centerOf(list.map(([f, i]) => mesh.uvs[f][i])) };
  });
}
/** Scales the selected corners, turns them by `angle` (degrees, counterclockwise) and moves them. `aspect`: the picture's width over its height. */
export function transformUVs(doc, mesh, { move = [0, 0], angle = 0, scale = [1, 1], pivot, aspect = 1 } = {}) {
  const turn = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  let count = 0;
  for (const { corners, center } of pivotGroups(doc, mesh, pivot)) for (const [f, i] of corners) {
    const p = mesh.uvs[f][i];
    const [x, y] = [(p[0] - center[0]) * scale[0] * aspect, (p[1] - center[1]) * scale[1]];
    mesh.uvs[f][i] = [center[0] + (x * cos - y * sin) / aspect + move[0], center[1] + x * sin + y * cos + move[1]];
    count++;
  }
  return count;
}
