// Choosing points of hair in Particle Edit, and the tools that work on what is chosen. A strand says which of its points are selected (`sel`, one
// 0 or 1 for each, absent when none is) and whether it is hidden (`hide`). Every function writes new strands, so what undo keeps stays as it was.
import { Vector3 } from 'three';
import { worldMatrix } from './doc.js';
import { ground, localStrands, makeEditable, rootAt, frameOf, storeStrands } from './hairedit.js';
import { v3 } from './mesh.js';
import { proportionalWeights } from './meshops.js';
import { seededRandom } from './seededrandom.js';
import { triTree } from './trimesh.js';

export const SELECT_MODES = ['PATH', 'POINT', 'TIP'];
const marks = (s) => (s.sel?.length === s.pts.length ? s.sel : Array(s.pts.length).fill(0));
const some = (s) => !s.hide && Boolean(s.sel?.some(Boolean));
const withMarks = (s, sel) => { const { sel: _, ...rest } = s; return sel.some(Boolean) ? { ...rest, sel: sel.map(Number) } : rest; };
export const selectedStrands = (system) => (system.hair?.strands ?? []).filter(some);
export const countSelected = (system) => selectedStrands(system).reduce((n, s) => n + s.sel.filter(Boolean).length, 0);

/** Gives every strand that is not hidden new marks: change(marks, strand, number) → marks. True when anything came out different. */
function remark(system, change) {
  let changed = false;
  const strands = system.hair.strands.map((s, i) => {
    if (s.hide) return s;
    const was = marks(s);
    const now = change(was, s, i);
    if (now.every((x, k) => Boolean(x) === Boolean(was[k]))) return s;
    changed = true;
    return withMarks(s, now);
  });
  if (changed) system.hair = { ...system.hair, strands };
  return changed;
}
const decided = (action, was) => (action === 'SELECT' ? 1 : action === 'DESELECT' ? 0 : was ? 0 : 1);

export function selectAll(system, action) {
  const to = action === 'TOGGLE' ? (system.hair.strands.some(some) ? 'DESELECT' : 'SELECT') : action;
  return remark(system, (m) => m.map((x) => decided(to, x)));
}
/** The roots or the tips; the rest of each strand is left as it is. */
export const selectEnds = (system, action, tip) => remark(system, (m) => m.map((x, k) => (k === (tip ? m.length - 1 : 0) ? decided(action, x) : x)));
export const selectMore = (system) => remark(system, (m) => m.map((x, k) => Number(x || m[k - 1] || m[k + 1] || 0)));
export const selectLess = (system) => remark(system, (m) => m.map((x, k) => Number(x && (m[k - 1] ?? 1) && (m[k + 1] ?? 1))));
export const selectLinked = (system) => remark(system, (m) => m.map(() => Number(m.some(Boolean))));
export const selectStrand = (system, index, on) => remark(system, (m, s, i) => (i === index ? m.map(() => Number(on)) : m));
export function selectRandom(system, { ratio, seed, action, type }) {
  const random = seededRandom(seed);
  const on = Number(action === 'SELECT');
  return remark(system, (m) => { if (type === 'HAIR') return random() < ratio ? m.map(() => on) : m; return m.map((x) => (random() < ratio ? on : x)); });
}
/** Points found in the view: `found` holds [strand, point]. `mode` is SET, EXTEND, SUBTRACT, TOGGLE or AND. With `whole`, a found point takes its whole strand. */
export function selectPoints(system, found, mode = 'SET', whole = false) {
  const hit = new Map();
  for (const [s, k] of found) { if (!hit.has(s)) hit.set(s, new Set()); hit.get(s).add(k); }
  return remark(system, (m, s, i) => m.map((x, k) => {
    const on = whole ? hit.has(i) : Boolean(hit.get(i)?.has(k));
    return Number(mode === 'SET' ? on : mode === 'EXTEND' ? x || on : mode === 'SUBTRACT' ? x && !on : mode === 'AND' ? x && on : on ? !x : x);
  }));
}

export function hideStrands(system, unselected) {
  const goes = (s) => !s.hide && some(s) !== unselected;
  if (!system.hair.strands.some(goes)) return false;
  system.hair = { ...system.hair, strands: system.hair.strands.map((s) => { if (!goes(s)) return s; const { sel, ...rest } = s; return { ...rest, hide: true }; }) };
  return true;
}
export function revealStrands(system, select) {
  if (!system.hair.strands.some((s) => s.hide)) return false;
  system.hair = { ...system.hair, strands: system.hair.strands.map((s) => { if (!s.hide) return s; const { hide, ...rest } = s; return withMarks(rest, marks(s).map(() => Number(select))); }) };
  return true;
}

// ─────────────── tools

const weightsOf = (s) => (s.w?.length === s.pts.length ? s.w : Array(s.pts.length).fill(1));
const store = (doc, obj, system, list) => { system.hair = { ...system.hair, strands: storeStrands(ground(doc, obj), list, system.hair.loose ? worldMatrix(doc, obj) : null) }; };
const only = (system, keeps) => { const strands = system.hair.strands.filter(keeps); if (strands.length === system.hair.strands.length) return false; system.hair = { ...system.hair, strands }; return true; };
/** Rewrites the strands that have something selected: change({ pts, w, sel, root }) → the same, or null to leave it out. */
function rework(doc, obj, system, change) {
  const laid = localStrands(doc, obj, system);
  let changed = false;
  const out = [];
  const fresh = [];
  system.hair.strands.forEach((s, i) => {
    if (!some(s) || !laid[i]) { out.push(s); return; }
    const made = change({ pts: laid[i], w: weightsOf(s), sel: marks(s), root: s }, i);
    if (made === undefined) { out.push(s); return; }
    changed = true;
    if (made) { fresh.push([out.length, made]); out.push(null); }
  });
  if (!changed) return false;
  const stored = storeStrands(ground(doc, obj), fresh.map(([, m]) => m), system.hair.loose ? worldMatrix(doc, obj) : null);
  fresh.forEach(([at], k) => { out[at] = stored[k]; });
  system.hair = { ...system.hair, strands: out };
  return true;
}

/** Selected points, or every strand with one. A strand that lost its root grows from where its next point was; one of a single point is gone. */
export function deleteHair(doc, obj, system, type) {
  if (type === 'PARTICLE') return only(system, (s) => !some(s));
  return rework(doc, obj, system, ({ pts, w, sel, root }) => {
    const keep = pts.map((_, k) => k).filter((k) => !sel[k]);
    if (keep.length < 2) return null;
    return { pts: keep.map((k) => pts[k]), w: keep.map((k) => w[k]), root: sel[0] && !system.hair.loose ? null : root, sel: null, hide: false };
  });
}

const MIDDLE = [-0.08875, 0.58875, 0.58875, -0.08875];
/** A new point between every two selected neighbours, on a smooth line through the strand. */
export const subdivideHair = (doc, obj, system) => rework(doc, obj, system, ({ pts, w, sel, root }) => {
  const out = { pts: [], w: [], sel: [], root };
  pts.forEach((p, k) => {
    out.pts.push(p); out.w.push(w[k]); out.sel.push(sel[k]);
    if (!sel[k] || !sel[k + 1]) return;
    const four = [pts[k - 1] ?? p, p, pts[k + 1], pts[k + 2] ?? pts[k + 1]];
    out.pts.push([0, 1, 2].map((a) => four.reduce((sum, q, i) => sum + q[a] * MIDDLE[i], 0)));
    out.w.push(0); out.sel.push(1);
  });
  return out.pts.length === pts.length ? undefined : out;
});

/** Takes away selected strands that stand no farther than `threshold` from a later one. Returns how many. */
export function removeDoubles(doc, obj, system, threshold) {
  const laid = localStrands(doc, obj, system);
  const list = system.hair.strands.map((s, i) => [s, laid[i]?.[0]]).filter(([s, p]) => p && some(s));
  const gone = new Set(list.filter(([, p], i) => list.slice(i + 1).some(([, q]) => v3.dist(p, q) < threshold)).map(([s]) => s));
  only(system, (s) => !gone.has(s));
  return gone.size;
}

/** Leans the weights of the selected points towards `weight`. */
export function setWeights(system, weight, factor) {
  if (!system.hair.strands.some(some)) return false;
  system.hair = { ...system.hair, strands: system.hair.strands.map((s) => (some(s) ? { ...s, w: weightsOf(s).map((w, k) => (s.sel[k] ? Math.round((w + (weight - w) * factor) * 1e6) / 1e6 : w)) } : s)) };
  return true;
}

const lengthOf = (pts) => pts.slice(1).reduce((sum, p, i) => sum + v3.dist(p, pts[i]), 0);
/** Every selected strand as long as they are on average. */
export function unifyLengths(doc, obj, system) {
  const laid = localStrands(doc, obj, system);
  const lengths = system.hair.strands.map((s, i) => (some(s) && laid[i] ? lengthOf(laid[i]) : null));
  const chosen = lengths.filter((l) => l !== null);
  if (!chosen.length) return false;
  const mean = chosen.reduce((a, b) => a + b, 0) / chosen.length;
  return rework(doc, obj, system, ({ pts, w, sel, root }, i) => (lengths[i] > 1e-12 ? { w, sel, root, pts: pts.map((p) => v3.add(pts[0], v3.mul(v3.sub(p, pts[0]), mean / lengths[i]))) } : undefined));
}

/** Cuts the selected strands where they leave a shape (`tree` in this object's space); one that stands outside of it goes. */
export function cutByShape(doc, obj, system, tree) {
  return rework(doc, obj, system, ({ pts, w, sel, root }) => {
    if (!tree.inside(pts[0])) return null;
    for (let k = 0; k + 1 < pts.length; k++) {
      const hit = tree.ray(pts[k], v3.sub(pts[k + 1], pts[k]), 1);
      if (!hit) continue;
      const at = k + hit.t;
      if (at < 1e-6) return null;
      // As many points as before, spread over what is left.
      const on = (x) => { const a = Math.min(pts.length - 2, Math.floor(x)); return v3.lerp(pts[a], pts[a + 1], x - a); };
      return { pts: pts.map((_, i) => on((at * i) / (pts.length - 1))), w, sel, root };
    }
    return undefined;
  });
}

// ─────────────── off the surface and on it again, and onto others

/** Lets go of the surface: the hair stays where it is in the world while the object moves on. */
export function disconnectHair(doc, obj, system) {
  makeEditable(doc, obj, system);
  if (!system.hair || system.hair.loose) return false;
  const laid = localStrands(doc, obj, system);
  const list = system.hair.strands.map((s, i) => laid[i] && { pts: laid[i], w: weightsOf(s), root: s }).filter(Boolean);
  system.hair = { ...system.hair, loose: true };
  store(doc, obj, system, list);
  return true;
}
/** Ties loose hair to the nearest places of the surface, keeping the way it points. */
export function connectHair(doc, obj, system) {
  if (!system.hair?.loose || !obj.data?.faces?.length) return false;
  const mesh = ground(doc, obj);
  const tree = triTree(mesh.verts, mesh.faces);
  const laid = localStrands(doc, obj, system);
  const list = system.hair.strands.map((s, i) => { const way = v3.sub(tree.closest(laid[i][0]).point, laid[i][0]); return { pts: laid[i].map((p) => v3.add(p, way)), w: weightsOf(s), root: null, sel: s.sel, hide: s.hide }; });
  const { loose, ...rest } = system.hair;
  system.hair = rest;
  store(doc, obj, system, list);
  return true;
}

/** The strands of one object's system for another object: each at the nearest place of its surface, standing on it as it stood on the first. */
export function strandsOnto(doc, from, system, to, space) {
  const own = { ...system, hair: system.hair ? { ...system.hair } : null };
  makeEditable(doc, from, own);
  if (!own.hair || !to.data?.faces?.length) return null;
  const [a, b] = [ground(doc, from), ground(doc, to)];
  const tree = triTree(b.verts, b.faces);
  const [m, n] = [worldMatrix(doc, from), worldMatrix(doc, to)];
  const across = space === 'WORLD' ? n.clone().invert().multiply(m) : null;
  const scale = across ? Math.cbrt(Math.abs(across.determinant())) : 1;
  const laid = localStrands(doc, from, own);
  const moved = (p) => { if (!across) return p; const e = across.elements; return [0, 1, 2].map((k) => e[k] * p[0] + e[4 + k] * p[1] + e[8 + k] * p[2] + e[12 + k]); };
  return own.hair.strands.map((s, i) => {
    if (!laid[i]) return null;
    const at = rootAt(tree, b.faces, moved(laid[i][0]));
    const frame = own.hair.loose ? { at: laid[i][0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } : frameOf(a.verts, a.faces[s.f], s.t, s.b);
    const pts = laid[i].map((p) => { const d = v3.mul(v3.sub(p, frame.at), scale); return [v3.dot(d, frame.x), v3.dot(d, frame.y), v3.dot(d, frame.z)].map((x) => Math.round(x * 1e6) / 1e6); });
    return { f: at.f, t: at.t, b: at.b.map((x) => Math.round(x * 1e6) / 1e6), pts, w: [...weightsOf(s)] };
  }).filter(Boolean);
}

/**
 * Moves the selected points of hair: `apply(of)` takes them from where they stood by the matrices of the object's space `of(weight)`, as often as a drag
 * goes on; `cancel()` puts everything back. With `keepRoots` the roots stay where they grow, with `keepLengths` no segment is stretched. Points near the
 * selection follow when `proportional` says so.
 */
export function strandMover(doc, obj, system, { keepRoots = true, keepLengths = true, proportional = null } = {}) {
  const start = system.hair;
  const laid = localStrands(doc, obj, system);
  const points = [];
  start.strands.forEach((s, i) => { if (!s.hide && laid[i]) laid[i].forEach((p, k) => { if (k || !keepRoots) points.push({ i, k, p, on: Boolean(s.sel?.[k]) }); }); });
  const weigh = () => {
    const all = points.filter((x) => x.on).map((x) => [x, 1]);
    if (proportional?.enabled && all.length) for (const [n, w] of proportionalWeights({ verts: points.map((x) => x.p), faces: [], loose: [], selV: points.flatMap((x, n) => (x.on ? [n] : [])) }, { ...proportional, connected: false })) all.push([points[n], w]);
    const rows = new Map();
    for (const [x, w] of all) { if (!rows.has(x.i)) rows.set(x.i, []); rows.get(x.i).push([x.k, w]); }
    return rows;
  };
  let rows = weigh();
  const q = new Vector3();
  const apply = (of) => {
    const made = [...rows].map(([i, moved]) => {
      const pts = laid[i].map((p) => [...p]);
      for (const [k, w] of moved) pts[k] = q.set(...laid[i][k]).applyMatrix4(of(w)).toArray();
      if (keepLengths) for (let k = 1; k < pts.length; k++) { const d = v3.sub(pts[k], pts[k - 1]); const l = v3.len(d); pts[k] = v3.add(pts[k - 1], l > 1e-12 ? v3.mul(d, v3.dist(laid[i][k], laid[i][k - 1]) / l) : d); }
      const s = start.strands[i];
      return [i, { pts, w: s.w, sel: s.sel, root: keepRoots ? s : undefined }];
    });
    const stored = storeStrands(ground(doc, obj), made.map(([, m]) => m), start.loose ? worldMatrix(doc, obj) : null);
    const strands = [...start.strands];
    made.forEach(([i], n) => { strands[i] = stored[n]; });
    system.hair = { ...start, strands };
  };
  return { count: points.filter((x) => x.on).length, middle: () => { const on = points.filter((x) => x.on); return on.length ? v3.mul(on.reduce((sum, x) => v3.add(sum, x.p), [0, 0, 0]), 1 / on.length) : null; }, apply, cancel: () => { system.hair = start; }, refresh: (next) => { system.hair = start; proportional = next; rows = weigh(); } };
}
