// Editing the splines of a curve: plain functions on `data.splines`, without the document around them.
// Beside what drawing reads (curvegeo.js) a spline keeps, only when there is something to keep:
//   sel: one number for each point, 1 its knot, 2 its left handle, 4 its right one (polygons and NURBS only use 1)
//   hide: 1 for a point that is out of sight · handleTypes: [[left, right]] FREE | ALIGNED | VECTOR | AUTO
//   goal: the soft-body weight of a point · smooth: false draws it with flat faces.
import { fitOne } from './cubicfit.js';
import { v3 } from './mesh.js';

export const HANDLE_KINDS = ['FREE', 'ALIGNED', 'VECTOR', 'AUTO'];
const AUTO_REACH = 2.5614;
const distSq = (a, b) => { const d = v3.sub(a, b); return v3.dot(d, d); };
const xyz = (p) => [p[0], p[1], p[2]];
const all = (bezier) => (bezier ? 7 : 1);
export const isBezier = (s) => s.kind === 'BEZIER';

/** A spline's points as records { co, h, ht, r, t, g, sel, hide }. A Bézier without handles gets the ones it is drawn with. */
export function readPoints(s) {
  const bez = isBezier(s); const n = s.points.length;
  const handles = bez ? s.handles ?? impliedHandles(s) : null;
  return s.points.map((co, i) => ({
    co: [...co], h: bez ? [[...handles[i][0]], [...handles[i][1]]] : null, ht: bez ? [...(s.handleTypes?.[i] ?? (s.handles ? ['FREE', 'FREE'] : n < 3 ? ['VECTOR', 'VECTOR'] : ['ALIGNED', 'ALIGNED']))] : null,
    r: s.radius?.[i] ?? 1, t: s.tilt?.[i] ?? 0, g: s.goal?.[i] ?? 0.01, sel: s.sel?.[i] ?? 0, hide: s.hide?.[i] ? 1 : 0,
  }));
}

/** The handles that draw exactly what a Bézier spline without any is drawn as. */
export function impliedHandles(s) {
  const p = s.points.map(xyz); const n = p.length; const closed = s.cyclic && n > 2;
  if (n < 3) return p.map((c, i) => [v3.lerp(c, p[Math.max(0, i - 1)], 1 / 3), v3.lerp(c, p[Math.min(n - 1, i + 1)], 1 / 3)]);
  return p.map((c, i) => { const a = closed ? p[(i + n - 1) % n] : p[Math.max(0, i - 1)]; const b = closed ? p[(i + 1) % n] : p[Math.min(n - 1, i + 1)]; const d = v3.mul(v3.sub(b, a), 1 / 6); return [v3.sub(c, d), v3.add(c, d)]; });
}

const keep = (s, key, list, plain) => { if (list.some((x) => x !== plain)) s[key] = list; else delete s[key]; };
/** Puts point records back in a spline. */
export function writePoints(s, pts) {
  s.points = pts.map((p) => p.co);
  if (isBezier(s)) { s.handles = pts.map((p) => p.h); s.handleTypes = pts.map((p) => p.ht); } else { delete s.handles; delete s.handleTypes; }
  keep(s, 'radius', pts.map((p) => p.r), 1); keep(s, 'tilt', pts.map((p) => p.t), 0); keep(s, 'goal', pts.map((p) => p.g), 0.01);
  keep(s, 'sel', pts.map((p) => p.sel), 0); keep(s, 'hide', pts.map((p) => p.hide), 0);
  return s;
}
const withPoints = (s, pts, extra = {}) => { const next = { ...s, ...extra }; for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]; return writePoints(next, pts); };
const copyPoint = (p) => ({ ...p, co: [...p.co], h: p.h && [[...p.h[0]], [...p.h[1]]], ht: p.ht && [...p.ht] });
export const moveRecord = (p, d) => { for (let k = 0; k < 3; k++) p.co[k] += d[k]; if (p.h) p.h = p.h.map((h) => v3.add(h, d)); };

/** Gives every spline explicit handles, so that each point can be taken hold of. Nothing changes in the picture. */
export function ensureHandles(data) {
  for (const s of data.splines ?? []) if (isBezier(s) && !s.handles) writePoints(s, readPoints(s));
  return data;
}

/** Handles that are not free follow their neighbours: automatic ones run smoothly, vectors point at the next point, aligned ones stay in line. */
export function settle(pts, cyclic, only = null) {
  const n = pts.length; if (n < 2 && !cyclic) return pts;
  for (let i = 0; i < n; i++) {
    const p = pts[i]; if (!p.h || (only && !only(p, i))) continue;
    let a = cyclic ? pts[(i + n - 1) % n].co : pts[i - 1]?.co; let b = cyclic ? pts[(i + 1) % n].co : pts[i + 1]?.co;
    if (!a && !b) continue;
    const c = xyz(p.co); a ??= v3.sub(v3.mul(c, 2), xyz(b)); b ??= v3.sub(v3.mul(c, 2), xyz(a));
    const [da, db] = [v3.sub(c, xyz(a)), v3.sub(xyz(b), c)]; let [la, lb] = [v3.len(da) || 1, v3.len(db) || 1];
    if (p.ht.includes('AUTO')) {
      const way = v3.add(v3.mul(db, 1 / lb), v3.mul(da, 1 / la)); const reach = v3.len(way) * AUTO_REACH;
      if (reach > 0) { if (la > 5 * lb) la = 5 * lb; if (lb > 5 * la) lb = 5 * la; if (p.ht[0] === 'AUTO') p.h[0] = v3.sub(c, v3.mul(way, la / reach)); if (p.ht[1] === 'AUTO') p.h[1] = v3.add(c, v3.mul(way, lb / reach)); }
    }
    if (p.ht[0] === 'VECTOR') p.h[0] = v3.sub(c, v3.mul(da, 1 / 3));
    if (p.ht[1] === 'VECTOR') p.h[1] = v3.add(c, v3.mul(db, 1 / 3));
    alignHandles(p);
  }
  return pts;
}

/** Puts aligned handles in one line, each keeping its length. The side that is held (or the one that cannot move) leads; a free one beside it
 *  lets it be. */
export function alignHandles(p, lead = null) {
  if (p.ht.includes('FREE')) return;
  const c = xyz(p.co);
  const follow = (k) => { if (p.ht[k] !== 'ALIGNED') return; const from = v3.sub(c, p.h[1 - k]); const d = v3.len(from); const own = v3.len(v3.sub(p.h[k], c)); if (d > 1e-9) p.h[k] = v3.add(c, v3.mul(from, own / d)); };
  const left = lead != null ? lead === 0 : p.sel & 2 || p.ht[0] !== 'ALIGNED';
  if (left) { follow(1); if (p.ht[1] !== 'ALIGNED') follow(0); } else { follow(0); if (p.ht[0] !== 'ALIGNED') follow(1); }
}
/** Settles a whole spline after its points moved. */
export function settleSpline(s) { return isBezier(s) && s.handles ? writePoints(s, settle(readPoints(s), s.cyclic)) : s; }

const picked = (p) => p.sel && !p.hide;
/** The selected points in runs of neighbours: lists of indices. `wrap` joins the run at the end with the one at the start. */
function runsOf(pts, wrap, test = picked) {
  const out = []; const n = pts.length;
  for (let i = 0; i < n; i++) if (test(pts[i])) { if (i && test(pts[i - 1])) out.at(-1).push(i); else out.push([i]); }
  if (wrap && out.length > 1 && out[0][0] === 0 && out.at(-1).at(-1) === n - 1) out[0] = [...out.pop(), ...out[0]];
  return out;
}
const anyPicked = (s) => (s.sel ?? []).some((x, i) => x && !s.hide?.[i]);
/** Runs a change over every spline (or only those with a selection) and stores the points again. */
function overPoints(splines, fn, { only = false } = {}) {
  let hit = 0;
  for (const s of splines) { if (only && !anyPicked(s)) continue; const pts = readPoints(s); if (fn(pts, s) === false) continue; writePoints(s, pts); hit++; }
  return hit;
}

// ─────────────── choosing points
export const countSelected = (splines) => splines.reduce((sum, s) => sum + (s.sel ?? []).filter((x, i) => x && !s.hide?.[i]).length, 0);
const setSel = (s, fn) => { const whole = all(isBezier(s)); const now = s.points.map((_, i) => s.sel?.[i] ?? 0); keep(s, 'sel', now.map((x, i) => (s.hide?.[i] ? 0 : fn(x, i, whole, now))), 0); };

export function selectAll(splines, action = 'TOGGLE') {
  if (action === 'TOGGLE') action = splines.some(anyPicked) ? 'DESELECT' : 'SELECT';
  for (const s of splines) setSel(s, (x, i, whole) => (action === 'SELECT' ? whole : action === 'DESELECT' ? 0 : x ? 0 : whole));
}
export function selectEnd(splines, last) { for (const s of splines) { const at = last ? s.points.length - 1 : 0; setSel(s, (x, i, whole) => (i === at ? (x ? 0 : whole) : x)); } }
/** Selects (or lets go of) the neighbours: both, the next ones or the ones before. An open row has no neighbour past its end. */
export function selectMore(splines) { for (const s of splines) setSel(s, (x, i, whole, now) => (x || now[i - 1] || now[i + 1] ? whole : 0)); }
/** On polygons and NURBS a point stays when the one before it was just let go of: a pair loses only its first point. */
export function selectLess(splines) { for (const s of splines) { const n = s.points.length; const bez = isBezier(s); let dropped = false; setSel(s, (x, i, whole, now) => { const stays = x && ((!bez && dropped) || ((i === 0 || now[i - 1]) && (i === n - 1 || now[i + 1]) && n > 1)); dropped = Boolean(x && !stays); return stays ? x : 0; }); } }
export function selectAlong(splines, step) { for (const s of splines) setSel(s, (x, i, whole, now) => (x || now[i - step] ? whole : 0)); }
export function selectLinked(splines) { for (const s of splines) if (anyPicked(s)) setSel(s, (x, i, whole) => whole); }
export function selectSpline(s, off = false) { setSel(s, (x, i, whole) => (off ? 0 : whole)); }
export function selectRandom(splines, { ratio = 0.5, off = false, next }) { for (const s of splines) setSel(s, (x, i, whole) => (next() < ratio ? (off ? 0 : whole) : x)); }

/** Lets go of points in a steady beat, counted from the active point. */
export function selectNth(splines, { skip = 1, nth = 1, offset = 0, active = null }) {
  const s = active && splines[active.spline]; if (!s) return false;
  const span = skip + nth;
  setSel(s, (x, i) => { const at = (((i - active.point + offset) % span) + span) % span; return at < skip ? 0 : x; });
  for (const o of splines) if (o !== s) setSel(o, () => 0);
  return true;
}

const unit0 = (d) => (v3.len(d) > 0 ? v3.norm(d) : [0, 0, 0]);
const tangentAt = (pts, i, s) => { const n = pts.length; const c = xyz(pts[i].co); if (pts[i].h) return unit0(v3.add(unit0(v3.sub(c, pts[i].h[0])), unit0(v3.sub(pts[i].h[1], c)))); const at = (k) => xyz(pts[s.cyclic ? (k + n) % n : Math.max(0, Math.min(n - 1, k))].co); return unit0(v3.add(unit0(v3.sub(c, at(i - 1))), unit0(v3.sub(at(i + 1), c)))); };
const f32 = Math.fround;
/** How a value is held against the selected ones: `(value) → is it like them`. EQUAL asks for one within the threshold, GREATER is measured from
 *  the smallest of the selected values and LESS from the middle one. */
export function likeValues(wanted, compare, threshold) {
  const th = f32(threshold); if (compare === 'EQUAL') return (v) => wanted.some((w) => Math.abs(f32(f32(v) - f32(w))) <= th);
  const list = [...new Set(wanted.map(f32))].sort((a, b) => a - b); const [low, mid] = [list[0], list[list.length >> 1]]; return (v) => (compare === 'GREATER' ? f32(f32(v) - low) + th >= 0 : f32(f32(v) - mid) - th <= 0);
}
/** A direction is held against the one nearest to it among the selected ones: how much further it is turned than the threshold allows. GREATER
 *  and LESS count that way round on Bézier splines and the other way round on the rest. */
export const turnedLike = (wanted, compare, threshold) => (v, bezier) => {
  let [best, far] = [null, Infinity]; for (const w of wanted) { const e = distSq(v, w); if (e < far) [best, far] = [w, e]; }
  const d = (Math.cos((threshold * Math.PI) / 2) - Math.abs(v3.dot(v, best))) * (bezier ? 1 : -1); return compare === 'EQUAL' ? Math.abs(d) <= threshold : compare === 'GREATER' ? d + threshold >= 0 : d - threshold <= 0;
};
/** Selects what is like the selection: the same kind of spline, radius, weight or direction. */
export function selectSimilar(splines, { type = 'WEIGHT', compare = 'EQUAL', threshold = 0.1 }) {
  const value = (s, pts, i) => (type === 'TYPE' ? s.kind ?? 'POLY' : type === 'RADIUS' ? pts[i].r : type === 'WEIGHT' ? pts[i].g : tangentAt(pts, i, s));
  const rows = splines.map((s) => readPoints(s)); const wanted = [];
  rows.forEach((pts, k) => pts.forEach((p, i) => { if (picked(p)) wanted.push(value(splines[k], pts, i)); }));
  if (!wanted.length) return false;
  const turned = turnedLike(wanted, compare, threshold); const near = type === 'TYPE' || type === 'DIRECTION' ? null : likeValues(wanted, compare, threshold);
  // Polygons are the plain kind: they never count as alike.
  const like = (v, s) => (type === 'DIRECTION' ? turned(v, isBezier(s)) : type === 'TYPE' ? v !== 'POLY' && wanted.includes(v) : near(v));
  splines.forEach((s, k) => setSel(s, (x, i, whole) => (x || like(value(s, rows[k], i), s) ? whole : 0)));
  return true;
}
/** The points between the active point and another one of the same spline, the shorter way round. */
export function selectPath(splines, from, to) {
  const s = splines[to.spline]; const n = s.points.length;
  if (!from || from.spline !== to.spline) { setSel(s, (x, i, whole) => (i === to.point ? whole : x)); return; }
  let [a, b] = [from.point, to.point]; const on = new Set();
  const forward = (b - a + n) % n; const step = s.cyclic ? (forward <= n - forward ? 1 : -1) : Math.sign(b - a) || 1;
  for (let i = a; ; i = (i + step + n) % n) { on.add(i); if (i === b) break; }
  setSel(s, (x, i, whole) => (on.has(i) ? whole : x));
}

export function hidePoints(splines, unselected = false) {
  for (const s of splines) { const was = s.sel ?? []; const gone = s.points.map((_, i) => (s.hide?.[i] || Boolean(was[i]) !== unselected ? 1 : 0)); keep(s, 'hide', gone, 0); setSel(s, (x) => x); }
}
export function revealPoints(splines, select = true) {
  for (const s of splines) { const was = s.hide; if (!was) continue; delete s.hide; setSel(s, (x, i, whole) => (was[i] ? (select ? whole : 0) : select ? x : x)); }
}

// ─────────────── taking away
export function deletePoints(data) {
  data.splines = data.splines.flatMap((s) => { if (!anyPicked(s)) return [s]; const pts = readPoints(s).filter((p) => !picked(p)); return pts.length ? [withPoints(s, s.kind === 'BEZIER' ? settle(pts, s.cyclic) : pts)] : []; });
}
/** A spline in chains once some of the stretches between neighbours are taken out. `cut(i)` says whether the one after i goes. */
function chains(n, cyclic, cut) {
  const last = cyclic ? n : n - 1; const gone = []; for (let i = 0; i < last; i++) if (cut(i, (i + 1) % n)) gone.push(i);
  if (!gone.length) return null;
  const out = []; const start = cyclic ? (gone.at(-1) + 1) % n : 0; let now = [start];
  for (let k = 0; k < n - 1; k++) { const i = (start + k) % n; const j = (i + 1) % n; if (cut(i, j)) { out.push(now); now = [j]; } else now.push(j); }
  out.push(now); return out;
}
export function deleteSegments(data) {
  data.splines = data.splines.flatMap((s) => {
    const pts = readPoints(s); if (pts.length < 2) return [s]; const parts = chains(pts.length, s.cyclic, (i, j) => picked(pts[i]) && picked(pts[j]));
    if (!parts) return [s]; if (pts.every(picked)) return [];
    return parts.filter((list) => list.length > 1 || (!s.cyclic && (list[0] === 0 || list[0] === pts.length - 1))).map((list) => withPoints(s, list.map((i) => copyPoint(pts[i])), { cyclic: false })).map((p, k, l) => (s.cyclic && p.points[0] !== undefined ? settleSpline(p) : p));
  });
}
const cubic = (a, b, t) => { const u = 1 - t; const [w0, w1, w2, w3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]; return [0, 1, 2].map((k) => w0 * a.co[k] + w1 * a.h[1][k] + w2 * b.h[0][k] + w3 * b.co[k]); };
/** Places along the stretch from one point to another, over everything between. */
const tracePoints = (pts, list, steps) => { const out = []; for (let k = 0; k + 1 < list.length; k++) for (let s = k ? 1 : 0; s <= steps; s++) out.push(cubic(pts[list[k]], pts[list[k + 1]], s / steps)); return out; };

/** The two handle lengths whose cubic runs closest to a row of places, the directions at its ends being given. */
export function fitCubic(row, ta, tb, fine = false) {
  const [a, b] = [row[0], row.at(-1)]; const n = row.length; const at = [0]; for (let i = 1; i < n; i++) at.push(at[i - 1] + v3.dist(row[i], row[i - 1]));
  const length = at[n - 1] || 1; let u = at.map((x) => x / length); let best = null; const third = v3.dist(a, b) / 3;
  const measure = (la, lb) => {
    const [p1, p2] = [v3.add(a, v3.mul(ta, la)), v3.add(b, v3.mul(tb, lb))]; const A = { co: a, h: [a, p1] }; const B = { co: b, h: [p2, b] }; let worst = 0; const place = [];
    for (let i = 0; i < n; i++) {
      let t = u[i];
      for (let k = 0; k < 4; k++) { const e = v3.sub(cubic(A, B, t), row[i]); const w = 1 - t; const d1 = [0, 1, 2].map((c) => 3 * w * w * (p1[c] - a[c]) + 6 * w * t * (p2[c] - p1[c]) + 3 * t * t * (b[c] - p2[c])); const d2 = [0, 1, 2].map((c) => 6 * w * (p2[c] - 2 * p1[c] + a[c]) + 6 * t * (b[c] - 2 * p2[c] + p1[c])); const f = v3.dot(e, d1); const g = v3.dot(d1, d1) + v3.dot(e, d2); if (Math.abs(g) < 1e-12) break; t = Math.min(1, Math.max(0, t - f / g)); }
      place.push(t); worst = Math.max(worst, distSq(cubic(A, B, t), row[i]));
    }
    if (!best || worst < best.error) best = { la, lb, error: worst };
    return place;
  };
  measure(third, third); measure(length / 3, length / 3);
  for (let round = 0; round < 12; round++) {
    let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const t = u[i]; const w = 1 - t; const [b1, b2] = [3 * w * w * t, 3 * w * t * t]; const [a0, a1] = [v3.mul(ta, b1), v3.mul(tb, b2)];
      const rest = v3.sub(row[i], v3.add(v3.mul(a, w * w * w + b1), v3.mul(b, t * t * t + b2)));
      c00 += v3.dot(a0, a0); c01 += v3.dot(a0, a1); c11 += v3.dot(a1, a1); x0 += v3.dot(a0, rest); x1 += v3.dot(a1, rest);
    }
    const det = c00 * c11 - c01 * c01; let [la, lb] = Math.abs(det) > 1e-12 ? [(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det] : [third, third];
    if (!(la > 1e-4 * third) || !(lb > 1e-4 * third)) { const one = (x0 + x1) / (c00 + 2 * c01 + c11 || 1); [la, lb] = one > 0 ? [one, one] : [third, third]; }
    u = measure(la, lb);
  }
  if (fine) for (let step = 0.5; step > 0.02; step *= 0.6) for (let hit = true, k = 0; hit && k < 4; k++) { hit = false; for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) { const was = best.error; measure(Math.max(1e-3 * third, best.la * (1 + x * step)), Math.max(1e-3 * third, best.lb * (1 + y * step))); if (best.error < was) hit = true; } }
  return best;
}
const unitOr = (d, other) => (v3.len(d) > 1e-9 ? v3.norm(d) : v3.len(other) > 1e-9 ? v3.norm(other) : [0, 0, 1]);
/** The cubic from one point to another that follows what lay between them; `dirs` are the directions their handles keep. */
function bridge(pts, list, dirs, steps) {
  const row = tracePoints(pts, list, steps); const [i, j] = [list[0], list.at(-1)]; return fitOne(row, dirs[i][1], dirs[j][0]);
}
const handleDirs = (p) => [0, 1].map((k) => { const d = v3.sub(p.h[k], xyz(p.co)); return v3.len(d) > 0 ? v3.norm(d) : d; });
/** A handle that was set by hand no longer follows its neighbours. */
const loosen = (p, k) => { p.ht[k] = { AUTO: 'ALIGNED', VECTOR: 'FREE' }[p.ht[k]] ?? p.ht[k]; };
const spanOf = (i, j, n) => { const list = [i]; for (let k = (i + 1) % n; k !== j; k = (k + 1) % n) list.push(k); list.push(j); return list; };
/** Takes the marked points out and bends what is left so that the shape stays. `both`: a point that is bent on one side stops being automatic on the
 *  other as well. */
function takeOut(pts, cyclic, gone, steps, both = false) {
  const n = pts.length; const left = [...pts.keys()].filter((i) => !gone.has(i)); const dirs = pts.map(handleDirs); const done = [];
  for (const [k, i] of left.entries()) {
    const last = k + 1 === left.length; if (last && !cyclic) continue; const j = left[(k + 1) % left.length]; const list = spanOf(i, j, n); if (list.length > 2) done.push([i, j, bridge(pts, list, dirs, steps)]);
  }
  for (const [i, j, fit] of done) { pts[i].h[1] = fit.left; pts[j].h[0] = fit.right; loosen(pts[i], 1); loosen(pts[j], 0); if (both) for (const p of [pts[i], pts[j]]) p.ht = p.ht.map((t) => (t === 'AUTO' ? 'ALIGNED' : t)); }
  const stay = left.map((i) => pts[i]); if (!both) settle(stay, cyclic); return { left: stay, bent: new Set(done.flatMap(([i, j]) => [pts[i], pts[j]])) };
}
const stepsOf = (data, s) => Math.max(1, (s.resolution || data.resolution || 12) - 1);
export function dissolvePoints(data) {
  data.splines = data.splines.flatMap((s) => {
    if (!anyPicked(s)) return [s]; const pts = readPoints(s); const gone = new Set(pts.flatMap((p, i) => (picked(p) ? [i] : [])));
    const left = isBezier(s) ? takeOut(pts, s.cyclic, gone, stepsOf(data, s)).left : pts.filter((_, i) => !gone.has(i)); return left.length ? [withPoints(s, left)] : [];
  });
}
/** Thins Bézier splines to a share of their selected points: the ones that matter least for the shape go first. */
export function decimate(data, ratio) {
  let hit = 0;
  for (const s of data.splines) {
    if (!isBezier(s) || !anyPicked(s)) continue;
    const pts = readPoints(s); const n = pts.length; const steps = stepsOf(data, s) + 1; const chosen = pts.flatMap((p, i) => (picked(p) ? [i] : []));
    const dirs = pts.map(handleDirs); const target = Math.max(s.cyclic ? 2 : 0, Math.floor(n * ratio)); const free = chosen.filter((i) => s.cyclic || (i > 0 && i < n - 1));
    const next = pts.map((_, i) => (i + 1) % n); const back = pts.map((_, i) => (i + n - 1) % n); let left = n;
    const cost = (i) => bridge(pts, spanOf(back[i], next[i], n), dirs, steps).error; const costs = new Map(free.map((i) => [i, cost(i)])); const gone = new Set();
    while (left > target && costs.size) { let pick = -1; let low = Infinity; for (const [i, c] of costs) if (c < low) [pick, low] = [i, c]; if (pick < 0) break; costs.delete(pick); gone.add(pick); left--; const [a, b] = [back[pick], next[pick]]; next[a] = b; back[b] = a; for (const k of [a, b]) if (costs.has(k)) costs.set(k, cost(k)); }
    if (gone.size) { writePoints(s, takeOut(pts, s.cyclic, gone, steps, true).left); hit++; }
  }
  return hit;
}

// ─────────────── making more
const twin = (p, sel = p.sel) => Object.assign(copyPoint(p), { sel });
/** Copies what is selected into splines of its own, which are selected instead. */
export function duplicate(data) {
  const more = [];
  for (const s of data.splines) {
    if (!anyPicked(s)) continue; const pts = readPoints(s); const bez = isBezier(s); const whole = pts.every(picked);
    for (const run of runsOf(pts, s.cyclic)) more.push(withPoints(s, run.map((i) => twin(pts[i], all(bez))), { cyclic: whole && s.cyclic }));
    setSel(s, () => 0);
  }
  data.splines.push(...more); return more.length;
}
/** Doubles the ends of each selected run, so that moving the selection draws new stretches behind it. */
export function extrude(data) {
  let hit = 0;
  for (const s of data.splines) {
    if (!anyPicked(s)) continue; const pts = readPoints(s); const n = pts.length; const bez = isBezier(s); const wrap = s.cyclic && bez;
    if (wrap && n > 1 && pts.every(picked)) continue;
    if (n === 1) { writePoints(s, [twin(pts[0], 0), Object.assign(pts[0], { sel: all(bez) })]); hit++; continue; }
    const out = []; const ends = new Map();
    for (const run of runsOf(pts, wrap)) {
      const [a, b] = [run[0], run.at(-1)]; const [atStart, atEnd] = [!wrap && a === 0, !wrap && b === n - 1];
      const both = run.length > 1; ends.set(a, { ...ends.get(a), before: !atStart || both }); ends.set(b, { ...ends.get(b), after: !atEnd || both });
    }
    pts.forEach((p, i) => { const e = ends.get(i); if (e?.before) out.push(twin(p, 0)); out.push(Object.assign(p, picked(p) ? { sel: all(bez) } : {})); if (e?.after) { if (wrap && i === n - 1) out.unshift(twin(p, 0)); else out.push(twin(p, 0)); } });
    writePoints(s, out); hit++;
  }
  return hit;
}
const writtenPoints = withPoints;
/** The selection as splines of its own, and what stays behind. */
function cutOut(s) {
  const pts = readPoints(s); const bez = isBezier(s); if (pts.every(picked)) return { out: [s], rest: [] }; const withPoints = (from, list, more) => writtenPoints(from, bez ? settle(list, more.cyclic ?? from.cyclic) : list, more);
  const open = { cyclic: false };
  const out = runsOf(pts, s.cyclic).map((run) => withPoints(s, run.map((i) => twin(pts[i], all(bez))), open));
  const parts = pts.length > 1 ? chains(pts.length, s.cyclic, (i, j) => picked(pts[i]) && picked(pts[j])) : null;
  const rest = (parts ?? [pts.map((_, i) => i)]).filter((list) => !parts || list.length > 1).map((list) => withPoints(s, list.map((i) => twin(pts[i], 0)), parts ? open : {}));
  return { out, rest };
}
export function split(data) { const rest = []; const out = []; for (const s of data.splines) { if (!anyPicked(s)) { rest.push(s); continue; } const c = cutOut(s); rest.push(...c.rest); out.push(...c.out); } data.splines = [...rest, ...out]; return out.length; }
/** Like split, but hands the cut-out splines back instead of keeping them. */
export function takeSelected(data) { const rest = []; const out = []; for (const s of data.splines) { if (!anyPicked(s)) { rest.push(s); continue; } const c = cutOut(s); rest.push(...c.rest); out.push(...c.out); } data.splines = rest; return out; }

const between = (a, b, t) => a.map((x, k) => x + ((b[k] ?? x) - x) * t);
/** New points in every stretch whose two ends are selected. */
export function subdivide(data, cuts = 1) {
  let hit = 0;
  for (const s of data.splines) {
    const pts = readPoints(s); const n = pts.length; const bez = isBezier(s); const out = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i]; out.push(a); const j = i + 1 < n ? i + 1 : s.cyclic ? 0 : -1; if (j < 0 || !picked(a) || !picked(pts[j]) || j === i) continue;
      const b = pts[j]; hit++; const ht = b.ht && [...b.ht]; let rest = { co: a.co, h: a.h && [a.h[0], a.h[1]] }; let last = a; const bh = b.h ? [...b.h] : null;
      for (let c = 1; c <= cuts; c++) {
        const f = c / (cuts + 1); const v = bez ? f : 1 - f; const mid = { r: a.r + (b.r - a.r) * v, t: a.t + (b.t - a.t) * v, g: a.g + (b.g - a.g) * v, sel: all(bez), hide: 0, ht: null, h: null };
        if (bez) {
          const t = 1 / (cuts + 2 - c); const [p0, p1, p2, p3] = [rest.co, rest.h[1], bh[0], b.co]; const [q0, q1, q2] = [v3.lerp(p0, p1, t), v3.lerp(p1, p2, t), v3.lerp(p2, p3, t)]; const [r0, r1] = [v3.lerp(q0, q1, t), v3.lerp(q1, q2, t)];
          last.h[1] = q0; mid.co = v3.lerp(r0, r1, t); mid.h = [r0, r1]; mid.ht = [...ht]; bh[0] = q2; rest = mid; last = mid;
        } else mid.co = between(a.co, b.co, f);
        out.push(mid);
      }
      if (bez) b.h[0] = bh[0];
    }
    if (out.length !== n) writePoints(s, bez ? settle(out, s.cyclic) : out);
  }
  return hit;
}
/** A new point on a stretch without changing the shape: `at` is 0 … 1 between point i and the next one. */
export function insertPoint(s, i, at) {
  const pts = readPoints(s); const n = pts.length; const j = (i + 1) % n; const [a, b] = [pts[i], pts[j]]; const mix = (k) => a[k] + (b[k] - a[k]) * at;
  const mid = { r: mix('r'), t: mix('t'), g: mix('g'), hide: 0, sel: all(isBezier(s)), h: null, ht: null };
  if (isBezier(s)) { const [q0, q1, q2] = [v3.lerp(a.co, a.h[1], at), v3.lerp(a.h[1], b.h[0], at), v3.lerp(b.h[0], b.co, at)]; const [r0, r1] = [v3.lerp(q0, q1, at), v3.lerp(q1, q2, at)]; a.h[1] = q0; b.h[0] = q2; mid.h = [r0, r1]; mid.co = v3.lerp(r0, r1, at); mid.ht = ['ALIGNED', 'ALIGNED']; for (const p of [a, b]) p.ht = p.ht.map((h) => (h === 'AUTO' ? 'ALIGNED' : h === 'VECTOR' ? 'FREE' : h)); } else mid.co = between(a.co, b.co, at);
  for (const p of pts) p.sel = 0; pts.splice(i + 1, 0, mid); writePoints(s, pts); return i + 1;
}

/** Joins the two splines that each have an end selected, or closes the one with both ends selected. Gives an error text or null. */
export function makeSegment(data) {
  const ends = [];
  for (const s of data.splines) {
    if (s.cyclic || !anyPicked(s)) continue; const n = s.points.length; const [first, last] = [s.sel[0] && !s.hide?.[0], s.sel[n - 1] && !s.hide?.[n - 1]];
    if (n === 1 && first) ends.push({ s, at: 'ONE' }); else if (first && last) ends.push({ s, at: 'BOTH' }); else if (first || last) ends.push({ s, at: first ? 'START' : 'END' });
  }
  if (!ends.length) return 'ends';
  const [a, b] = ends; if (!b || a.at === 'BOTH') { if (a.at !== 'BOTH' || a.s.points.length < 2) return 'ends'; a.s.cyclic = true; settleSpline(a.s); return null; }
  if ((a.s.kind ?? 'POLY') !== (b.s.kind ?? 'POLY')) return 'kinds';
  const [pa, pb] = [readPoints(a.s), readPoints(b.s)]; const start = (e) => e.at === 'START' || e.at === 'BOTH';
  const pts = start(a) ? (start(b) ? [...backwards(pb), ...pa] : [...pb, ...pa]) : b.at === 'END' ? [...pa, ...backwards(pb)] : [...pa, ...pb];
  writePoints(a.s, settle(pts, false)); data.splines.splice(data.splines.indexOf(b.s), 1); return null;
}
const backwards = (pts) => pts.slice().reverse().map((p) => ({ ...p, h: p.h && [p.h[1], p.h[0]], ht: p.ht && [p.ht[1], p.ht[0]], sel: (p.sel & 1) | (p.sel & 2 ? 4 : 0) | (p.sel & 4 ? 2 : 0), t: -p.t }));
export function switchDirection(data) { return overPoints(data.splines, (pts) => { pts.splice(0, pts.length, ...backwards(pts)); }, { only: true }); }

/** A point further on, in line with what is selected: an end grows, anything else is pulled out. Nothing selected (or nothing that can grow)
 *  starts a new spline. */
export function addPoint(data, at, { kind = null, resolution } = {}) {
  const some = data.splines.filter(anyPicked); const bezH = (c) => [v3.sub(c, [1, 0, 0]), v3.add(c, [1, 0, 0])];
  if (!some.length || some.every((s) => s.cyclic && isBezier(s) && s.points.length > 1 && readPoints(s).every(picked))) {
    const model = kind ? null : data.splines[data.activePoint?.spline ?? 0] ?? data.splines[0]; const like = model?.kind ?? kind ?? 'BEZIER'; const bez = like === 'BEZIER'; const [first] = model ? readPoints(model) : [];
    const s = withPoints(model ?? { kind: like, points: [], cyclic: false, ...(resolution ? { resolution } : {}), ...(like === 'NURBS' ? { order: 4 } : {}) }, [{ co: bez ? [...at] : [...at, 1], h: bez ? bezH(at) : null, ht: bez ? ['AUTO', 'AUTO'] : null, r: first?.r ?? 1, t: first?.t ?? 0, g: first?.g ?? 0.01, sel: all(bez), hide: 0 }]);
    data.splines.push(s); return s;
  }
  let sum = [0, 0, 0]; let n = 0; for (const s of some) for (const p of readPoints(s)) if (picked(p)) { sum = v3.add(sum, xyz(p.co)); n++; }
  const d = v3.sub(at, v3.mul(sum, 1 / n));
  for (const s of some) {
    const part = { splines: [s] }; extrude(part); const pts = readPoints(s); for (const p of pts) if (picked(p)) moveRecord(p, d);
    if (isBezier(s)) { if (!s.cyclic) for (const i of new Set([0, pts.length - 1])) if (picked(pts[i])) { const was = pts[i].ht; pts[i].ht = ['AUTO', 'AUTO']; settle(pts, false, (_, k) => k === i); pts[i].ht = was; } settle(pts, s.cyclic); }
    writePoints(s, pts);
  }
  return some.at(-1);
}

// ─────────────── settings of points
export function setHandleType(data, type) {
  const bits = [2, 4]; const held = (p, k) => p.sel & bits[k] || p.sel === 1 || p.sel & 1;
  let want = type;
  if (type === 'TOGGLE_FREE_ALIGN') { let mixed = false; for (const s of data.splines) if (isBezier(s)) for (const p of readPoints(s)) if (picked(p)) for (const k of [0, 1]) if (held(p, k) && p.ht[k] !== 'FREE') mixed = true; want = mixed ? 'FREE' : 'ALIGNED'; }
  want = { AUTOMATIC: 'AUTO', FREE_ALIGN: 'FREE', ALIGN: 'ALIGNED' }[want] ?? want;
  return overPoints(data.splines, (pts, s) => {
    if (!isBezier(s)) return false;
    for (const p of pts) { if (!picked(p)) continue; const on = [held(p, 0), held(p, 1)]; for (const k of [0, 1]) if (on[k]) p.ht[k] = want;
      // One automatic handle beside another kind cannot be; a vector lets an aligned one go.
      if (p.ht[0] !== p.ht[1]) { if (p.ht.includes('AUTO')) p.ht = p.ht.map((h) => (want === 'AUTO' || h !== 'AUTO' ? (want === 'AUTO' ? 'FREE' : h) : want === 'VECTOR' ? 'FREE' : 'ALIGNED')); else if (want === 'VECTOR') p.ht = p.ht.map((h) => (h === 'ALIGNED' ? 'FREE' : h)); } }
    settle(pts, s.cyclic); return true;
  }, { only: true });
}
/** Changes the kind of the selected splines. Gives null or the reason it cannot be. */
export function setSplineType(data, type, useHandles = false) {
  let few = false;
  for (const s of data.splines) {
    const from = s.kind ?? 'POLY'; if (!anyPicked(s) || from === type) continue;
    let pts = readPoints(s); if ((from === 'BEZIER') !== (type === 'BEZIER')) for (const p of pts) p.t = 0;
    if (from === 'BEZIER') {
      pts = useHandles ? pts.flatMap((p) => [p.h[0], xyz(p.co), p.h[1]].map((c, k) => ({ ...copyPoint(p), co: [...c, 1], h: null, ht: null, sel: p.sel & [2, 1, 4][k] ? 1 : 0 }))) : pts.map((p) => ({ ...p, co: [...xyz(p.co), 1], h: null, ht: null, sel: p.sel ? 1 : 0 }));
      if (type === 'NURBS') Object.assign(s, { order: 4, endpoint: false, bezierKnots: true });
    } else if (type === 'BEZIER') {
      if (from === 'NURBS') {
        if (pts.length < 6) { few = true; continue; }
        const out = []; for (let i = 0; i + 2 < pts.length; i += 3) out.push({ ...pts[i + 1], r: pts[i + 2].r, g: pts[i + 2].g, co: xyz(pts[i + 1].co), h: [xyz(pts[i].co), xyz(pts[i + 2].co)], ht: ['FREE', 'FREE'], sel: 7 }); pts = out;
      } else { pts = pts.map((p) => ({ ...p, co: xyz(p.co), h: [xyz(p.co), xyz(p.co)], ht: ['VECTOR', 'VECTOR'], sel: p.sel ? 7 : 0 })); settle(pts, s.cyclic); }
    } else if (type === 'NURBS') { s.order ??= 4; pts.forEach((p) => { p.co[3] = 1; }); }
    s.kind = type; writePoints(s, pts);
    if (type !== 'NURBS') { delete s.bezierKnots; }
  }
  return few ? 'few' : null;
}
export function setCyclic(data, value = null) { let hit = 0; for (const s of data.splines) if (anyPicked(s)) { s.cyclic = value ?? !s.cyclic; settleSpline(s); hit++; } return hit; }
export function setPointValue(data, key, value) { return overPoints(data.splines, (pts) => { for (const p of pts) if (picked(p)) p[key] = value; }, { only: true }); }
/** `whole`: every spline, not only those with a selected point. */
export function setSmooth(data, smooth, whole = false) { let hit = 0; for (const s of data.splines) if (whole || anyPicked(s)) { if (smooth) delete s.smooth; else s.smooth = false; hit++; } return hit; }
/** Moves each selected point a sixth of the way to the middle of its neighbours. */
export function smooth(data) {
  return overPoints(data.splines, (pts, s) => {
    const was = pts.map((p) => xyz(p.co)); const n = pts.length;
    pts.forEach((p, i) => { if (!picked(p) || (!s.cyclic && (i === 0 || i === n - 1))) return; const mid = v3.mul(v3.add(was[(i + n - 1) % n], was[(i + 1) % n]), 0.5); moveRecord(p, v3.mul(v3.sub(mid, was[i]), 1 / 6)); });
    if (isBezier(s)) settle(pts, s.cyclic);
  }, { only: true });
}
/** Runs a value evenly from the point before each selected run to the point after it. An end of the spline keeps its own when its neighbour is
 *  selected too. A point alone becomes the mean of its neighbours, on a Bézier spline the same as the one before it.
 *  `next` is the value that stands after the last point, for the first row of a sheet. */
export function smoothValue(data, key, next) {
  return overPoints(data.splines, (pts, s) => {
    const n = pts.length; if (n < 2) return false;
    for (const run of runsOf(pts, false)) {
      if (run.length === 1) { const [i] = run; const [a, b] = [pts[i - 1]?.[key], pts[i + 1]?.[key] ?? next]; pts[i][key] = a === undefined ? b : b === undefined || isBezier(s) ? a : (a + b) / 2; continue; }
      const [a, b] = [Math.max(0, run[0] - 1), Math.min(n - 1, run.at(-1) + 1)]; const [va, vb] = [pts[a][key], pts[b][key]];
      for (let i = a + 1; i < b; i++) pts[i][key] = va + ((vb - va) * (i - a)) / (b - a);
    }
    return true;
  }, { only: true });
}
/** Turns the handles the way an automatic one would point; their lengths stay unless `length` is set. */
export function straightenHandles(data, length = false) {
  return overPoints(data.splines, (pts, s) => {
    if (!isBezier(s)) return false;
    const auto = settle(pts.map((p) => Object.assign(copyPoint(p), { ht: ['AUTO', 'AUTO'] })), s.cyclic);
    pts.forEach((p, i) => { if (!picked(p)) return; const c = xyz(p.co); p.h = p.h.map((h, k) => { const d = v3.sub(auto[i].h[k], c); const now = v3.len(v3.sub(h, c)); const l = v3.len(d); return length || l < 1e-9 ? auto[i].h[k] : v3.add(c, v3.mul(d, now / l)); }); });
    settle(pts, s.cyclic); return true;
  }, { only: true });
}

// ─────────────── a stroke by hand
const turnAngle = (a, b, c) => { const [u, v] = [v3.sub(b, a), v3.sub(c, b)]; const l = v3.len(u) * v3.len(v); return l > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, v3.dot(u, v) / l))) : 0; };
/** A drawn row of places as the fewest Bézier points that stay within `error` of it, with corners where it turns sharply. */
export function fitStroke(row, { error = 0.01, corner = 1.22173, cyclic = false, refit = true } = {}) {
  const list = row.filter((p, i) => !i || v3.dist(p, row[i - 1]) > 1e-9).map(xyz); if (cyclic && list.length > 3 && v3.dist(list[0], list.at(-1)) > 1e-9) list.push([...list[0]]);
  const n = list.length; if (n < 2) return list.map((co) => ({ co, h: [[...co], [...co]], ht: ['FREE', 'FREE'], at: 0 }));
  const corners = [0]; if (corner < Math.PI) for (let i = 1; i < n - 1; i++) { const reach = (d) => { let k = i; let far = 0; while (k + d >= 0 && k + d < n && far < error * 2) { far += v3.dist(list[k], list[k + d]); k += d; } return list[k]; }; if (turnAngle(reach(-1), list[i], reach(1)) > corner && i - corners.at(-1) > 1) corners.push(i); } corners.push(n - 1);
  const closedSmooth = cyclic && turnAngle(list[n - 2], list[0], list[1]) <= corner;
  const way = (i, d) => { let k = i; let far = 0; while (k + d >= 0 && k + d < n && (far < error * 2 || k === i)) { far += v3.dist(list[k], list[k + d]); k += d; } return unitOr(v3.sub(list[k], list[i]), [1, 0, 0]); };
  const middle = (i) => unitOr(v3.sub(way(i, 1), way(i, -1)), way(i, 1)); const seam = closedSmooth ? unitOr(v3.sub(way(0, 1), way(n - 1, -1)), way(0, 1)) : null;
  const knots = []; const limit = error * error;
  const piece = (a, b, ta, tb, depth) => {
    const fit = b - a < 2 ? { la: v3.dist(list[a], list[b]) / 3, lb: v3.dist(list[a], list[b]) / 3, error: 0 } : fitCubic(list.slice(a, b + 1), ta, tb);
    if (fit.error <= limit || b - a < 2 || depth > 24) return [{ a, b, right: v3.add(list[a], v3.mul(ta, fit.la)), left: v3.add(list[b], v3.mul(tb, fit.lb)), ta, tb }];
    let m = (a + b) >> 1; let far = -1; const A = { co: list[a], h: [0, v3.add(list[a], v3.mul(ta, fit.la))] }; const B = { co: list[b], h: [v3.add(list[b], v3.mul(tb, fit.lb)), 0] }; const trace = Array.from({ length: 33 }, (_, k) => cubic(A, B, k / 32));
    for (let i = a + 1; i < b; i++) { let near = Infinity; for (const t of trace) near = Math.min(near, distSq(t, list[i])); if (near > far) [far, m] = [near, i]; }
    const t = middle(m); return [...piece(a, m, ta, v3.mul(t, -1), depth + 1), ...piece(m, b, t, tb, depth + 1)];
  };
  let pieces = [];
  for (let c = 0; c + 1 < corners.length; c++) {
    const [a, b] = [corners[c], corners[c + 1]]; const ta = a === 0 && seam ? seam : way(a, 1); const tb = b === n - 1 && seam ? v3.mul(seam, -1) : way(b, -1);
    let part = piece(a, b, ta, tb, 0);
    // Once over again from the pieces: two neighbours become one where a single cubic is close enough.
    if (refit) for (let i = 0; i + 1 < part.length;) { const [p, q] = [part[i], part[i + 1]]; const fit = fitCubic(list.slice(p.a, q.b + 1), p.ta, q.tb); if (fit.error <= limit) part.splice(i, 2, { a: p.a, b: q.b, ta: p.ta, tb: q.tb, right: v3.add(list[p.a], v3.mul(p.ta, fit.la)), left: v3.add(list[q.b], v3.mul(q.tb, fit.lb)) }); else i++; }
    pieces = [...pieces, ...part];
  }
  const sharp = new Set(corners);
  pieces.forEach((p, i) => { const before = pieces[i - 1]; const kind = sharp.has(p.a) ? 'FREE' : 'ALIGNED'; knots.push({ co: list[p.a], h: [before ? before.left : v3.sub(v3.mul(list[p.a], 2), p.right), p.right], ht: [kind, kind], at: p.a }); });
  const end = pieces.at(-1);
  if (cyclic) { knots[0].h[0] = end.left; if (closedSmooth) knots[0].ht = ['ALIGNED', 'ALIGNED']; } else knots.push({ co: list[n - 1], h: [end.left, v3.sub(v3.mul(list[n - 1], 2), end.left)], ht: ['FREE', 'FREE'], at: n - 1 });
  return knots;
}
/** Adds a drawn stroke as a spline. `row`: { co, pressure }. */
export function drawSpline(data, row, { kind = 'BEZIER', error = 0.01, corner = 1.22173, cyclic = false, refit = true, radius = [1, 1] } = {}) {
  const size = (i) => radius[0] + (radius[1] - radius[0]) * (row[Math.min(i, row.length - 1)]?.pressure ?? 1); for (const s of data.splines) setSel(s, () => 0);
  const plain = (co, i) => ({ co: [...co, 1], h: null, ht: null, r: size(i), t: 0, g: 0.01, sel: 1, hide: 0 });
  const pts = kind === 'BEZIER' ? fitStroke(row.map((p) => p.co), { error, corner, cyclic, refit }).map((k) => ({ co: [...k.co], h: k.h, ht: k.ht, r: size(k.at), t: 0, g: 0.01, sel: 7, hide: 0 })) : thin(row.map((p) => xyz(p.co)), error).map((i) => plain(row[i].co, i));
  if (!pts.length) return null; const s = { kind, points: [], cyclic, ...(kind === 'NURBS' ? { order: Math.min(4, pts.length), endpoint: !cyclic } : {}) }; writePoints(s, pts); data.splines.push(s); return s;
}
/** The places of a row that matter when it may be off by `error`. */
export function thin(row, error) {
  const keepIt = new Set([0, row.length - 1]); const todo = [[0, row.length - 1]];
  while (todo.length) { const [a, b] = todo.pop(); let [far, at] = [error, -1]; const d = v3.sub(row[b], row[a]); const l = v3.dot(d, d) || 1; for (let i = a + 1; i < b; i++) { const t = Math.max(0, Math.min(1, v3.dot(v3.sub(row[i], row[a]), d) / l)); const e = v3.dist(row[i], v3.add(row[a], v3.mul(d, t))); if (e > far) [far, at] = [e, i]; } if (at > 0) { keepIt.add(at); todo.push([a, at], [at, b]); } }
  return [...keepIt].filter((i) => i >= 0).sort((a, b) => a - b);
}
/** The nearest place of a spline to a ray or point: `score(place)` is what should be small. */
export function nearestOnSpline(s, score) {
  const pts = readPoints(s); const n = pts.length; let best = { d: Infinity, i: 0, t: 0 }; const place = (i, t) => { const [a, b] = [pts[i], pts[(i + 1) % n]]; return a.h ? cubic(a, b, t) : v3.lerp(a.co, b.co, t); };
  for (let i = 0; i < (s.cyclic ? n : n - 1); i++) for (let k = 0; k <= 16; k++) { const d = score(place(i, k / 16)); if (d < best.d) best = { d, i, t: k / 16 }; }
  let step = 1 / 16; for (let r = 0; r < 12; r++) { step /= 2; for (const t of [best.t - step, best.t + step]) if (t >= 0 && t <= 1 && n > 1) { const d = score(place(best.i, t)); if (d < best.d) best = { d, i: best.i, t }; } }
  return best;
}
