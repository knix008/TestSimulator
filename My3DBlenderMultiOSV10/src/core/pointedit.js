// What every edit mode made of points has in common - curves, surfaces, lattices, metaballs, hair curves, point clouds: which points there are to
// pick, how they are picked and moved, and the lines drawn between them. The view and the transform operators need not know the type.
import { Matrix4, Vector3 } from 'three';
import { BEZIER, curveCount, curveType, cyclicOf, settleHandles } from './gn/curves.js';
import { joinParts, positions, withAttrs } from './gn/geometry.js';
import { countSelected, ensureHandles, isBezier, readPoints, settle, writePoints } from './curveedit.js';
import { transformPoints } from './curveops.js';
import { hasBezier, middleOf, moveSelected, partOf, picked, selectionDomain, sideOf, storePart, weightsOf, withSelection } from './haircurves.js';
import { moveElements, moveLattice } from './latticeops.js';
import { turnPart } from './hairsurface.js';
import { proportionalWeights } from './meshops.js';

import { joinDrawing, moveDrawing, moveStrokes, openStrokes, pickStrokePoints, settleStrokes, shownPoints, strokePoints, strokeValues } from './gpenciledit.js';

const TYPES = new Set(['CURVE', 'SURFACE', 'LATTICE', 'META', 'CURVES', 'POINTCLOUD', 'GPENCIL']);
export const hasPoints = (obj) => TYPES.has(obj?.type);
const KNOT = 1; const SIDES = [2, 4];
export const patchList = (d) => [...(d.points?.length ? [d] : []), ...(d.more ?? [])];

/** Every point there is to take hold of, in the object's space: [{ key, at, sel, kind: 'knot' | 'left' | 'right', curve }]. Hidden ones are left out. */
export function editPoints(obj) {
  if (obj.type === 'GPENCIL') return strokePoints(obj);
  const d = obj.data; const out = [];
  if (obj.type === 'CURVE') d.splines.forEach((s, curve) => readPoints(s).forEach((p, point) => { if (p.hide) return; out.push({ key: `${curve}:${point}:0`, at: p.co, sel: p.sel & KNOT ? 1 : 0, kind: 'knot', curve, point }); if (p.h && (p.sel || d.showHandles !== false)) p.h.forEach((h, k) => out.push({ key: `${curve}:${point}:${k + 1}`, at: h, sel: p.sel & SIDES[k] ? 1 : 0, kind: k ? 'right' : 'left', curve, point, type: p.ht[k] })); }));
  else if (obj.type === 'SURFACE') patchList(d).forEach((g, curve) => g.points.forEach((p, point) => { if (!g.hide?.[point]) out.push({ key: `${curve}:${point}:0`, at: p, sel: g.sel?.[point] ? 1 : 0, kind: 'knot', curve, point }); }));
  else if (obj.type === 'LATTICE') d.points.forEach((at, point) => out.push({ key: `0:${point}:0`, at, sel: d.sel?.[point] ? 1 : 0, kind: 'knot', curve: 0, point }));
  else if (obj.type === 'META') d.elements.forEach((e, point) => { if (!e.hide) out.push({ key: `0:${point}:0`, at: e.co, sel: e.sel ? 1 : 0, kind: 'knot', curve: 0, point }); });
  else if (obj.type === 'CURVES' || obj.type === 'POINTCLOUD') {
    const part = partOf(obj); const p = positions(part); const w = weightsOf(part); const at = (a, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]; const bez = hasBezier(part); const kinds = bez ? curveType(part) : null; const [L, R] = bez ? ['handle_left', 'handle_right'].map((k) => part.attrs.get(k)?.data) : [];
    const [l, r] = bez ? [sideOf(part, 0), sideOf(part, 1)] : []; const count = part.kind === 'curves' ? curveCount(part) : 1;
    for (let c = 0; c < count; c++) { const [a, b] = part.kind === 'curves' ? [part.start[c], part.start[c + 1]] : [0, part.n]; for (let i = a; i < b; i++) { out.push({ key: `${c}:${i}:0`, at: at(p, i), sel: w[i], kind: 'knot', curve: c, point: i }); if (bez && kinds[c] === BEZIER && L && R) out.push({ key: `${c}:${i}:1`, at: at(L, i), sel: l[i], kind: 'left', curve: c, point: i }, { key: `${c}:${i}:2`, at: at(R, i), sel: r[i], kind: 'right', curve: c, point: i }); } }
  }
  return out;
}

/** The lines of the cage: { line, chosen, handle }, flat pairs of places. */
export function editLines(obj, points = editPoints(obj)) {
  const out = { line: [], chosen: [], handle: [] }; const d = obj.data; const put = (a, b, on) => (on ? out.chosen : out.line).push(a[0], a[1], a[2], b[0], b[1], b[2]);
  if (obj.type === 'SURFACE') {
    for (const g of patchList(d)) { const { pointsU: nu, pointsV: nv } = g; const id = (i, j) => (i % nu) + (j % nv) * nu; const link = (a, b) => { if (!g.hide?.[a] && !g.hide?.[b]) put(g.points[a], g.points[b], g.sel?.[a] && g.sel?.[b]); }; for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { if (i < nu - 1 || (g.cyclicU && nu > 2)) link(id(i, j), id(i + 1, j)); if (j < nv - 1 || (g.cyclicV && nv > 2)) link(id(i, j), id(i, j + 1)); } }
  } else if (obj.type === 'LATTICE') {
    const [nu, nv, nw] = d.res; const id = (i, j, k) => i + nu * (j + nv * k); const link = (a, b) => put(d.points[a], d.points[b], d.sel?.[a] && d.sel?.[b]);
    for (let k = 0; k < nw; k++) for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { if (i + 1 < nu) link(id(i, j, k), id(i + 1, j, k)); if (j + 1 < nv) link(id(i, j, k), id(i, j + 1, k)); if (k + 1 < nw) link(id(i, j, k), id(i, j, k + 1)); }
  } else if (obj.type === 'META') {
    for (const e of d.elements) if (!e.hide) for (let a = 0; a < 3; a++) for (let i = 0; i < 24; i++) { const at = (n) => { const w = (n / 24) * Math.PI * 2; const p = [...e.co]; p[(a + 1) % 3] += Math.cos(w) * e.radius; p[(a + 2) % 3] += Math.sin(w) * e.radius; return p; }; put(at(i), at(i + 1), e.sel); }
  } else if (obj.type === 'GPENCIL') {
    const strokes = openStrokes(obj); const on = strokes.map(() => []); for (const p of points) if (p.kind === 'knot') on[p.curve][p.point] = p.sel; else out.handle.push(...strokes[p.curve].points[p.point], ...p.at);
    strokes.forEach((s, c) => { const n = s.points.length; for (let i = 1; i < n; i++) put(s.points[i - 1], s.points[i], on[c][i - 1] && on[c][i]); if (s.cyclic && n > 2) put(s.points[n - 1], s.points[0], on[c][n - 1] && on[c][0]); });
  } else if (obj.type === 'CURVE' || obj.type === 'CURVES') {
    const knots = new Map(); for (const p of points) { if (p.kind !== 'knot') continue; if (!knots.has(p.curve)) knots.set(p.curve, []); knots.get(p.curve).push(p); }
    const cyc = obj.type === 'CURVE' ? d.splines.map((s) => s.cyclic) : cyclicOf(partOf(obj)); const n = obj.type === 'CURVE' ? d.splines.map((s) => s.points.length) : d.sizes; const types = obj.type === 'CURVES' ? curveType(partOf(obj)) : null;
    const smooth = (c) => (types ? types[c] === BEZIER : isBezier(d.splines[c])); // a Bezier curve shows itself, the others show what pulls them
    for (const [c, row] of knots) { if (smooth(c)) continue; for (let i = 1; i < row.length; i++) if (row[i].point === row[i - 1].point + 1) put(row[i - 1].at, row[i].at, row[i - 1].sel && row[i].sel); if (cyc[c] && row.length === n[c] && row.length > 2) put(row.at(-1).at, row[0].at, row[0].sel && row.at(-1).sel); }
    const at = new Map(points.filter((p) => p.kind === 'knot').map((p) => [`${p.curve}:${p.point}`, p])); for (const p of points) if (p.kind !== 'knot') { const k = at.get(`${p.curve}:${p.point}`); if (k) out.handle.push(...k.at, ...p.at); }
  }
  return out;
}
export const anySelected = (obj) => (obj.type === 'CURVE' ? countSelected(obj.data.splines) > 0 : obj.type === 'CURVES' || obj.type === 'POINTCLOUD' ? (() => { const part = partOf(obj); return picked(part).includes(1) || (hasBezier(part) && (sideOf(part, 0).includes(1) || sideOf(part, 1).includes(1))); })() : editPoints(obj).some((p) => p.sel));

/** Picks points by their keys. `how`: 'set', 'toggle', 'add' or 'sub'. */
export function pickPoints(obj, keys, how = 'set') {
  const d = obj.data; const all = editPoints(obj); const want = new Set(keys); const list = all.filter((p) => want.has(p.key)); const on = how === 'sub' ? 0 : how === 'toggle' ? (list.every((p) => p.sel) ? 0 : 1) : 1;
  const last = list.at(-1); if (obj.type === 'GPENCIL') { pickStrokePoints(obj, list, on, how); return; }
  if (obj.type === 'CURVE') {
    const sel = d.splines.map((s) => s.points.map((_, i) => (how === 'set' ? 0 : s.sel?.[i] ?? 0)));
    for (const p of list) { const bits = p.kind === 'knot' ? (isBezier(d.splines[p.curve]) ? 7 : 1) : p.kind === 'left' ? 2 : 4; sel[p.curve][p.point] = on ? sel[p.curve][p.point] | bits : sel[p.curve][p.point] & ~bits; }
    d.splines.forEach((s, i) => { if (sel[i].some(Boolean)) s.sel = sel[i]; else delete s.sel; }); if (last && on) d.activePoint = { spline: last.curve, point: last.point }; return;
  }
  if (obj.type === 'SURFACE') { const patches = patchList(d); for (const g of patches) g.sel = g.points.map((_, i) => (how === 'set' ? 0 : g.sel?.[i] ? 1 : 0)); for (const p of list) patches[p.curve].sel[p.point] = on; for (const g of patches) if (!g.sel.some(Boolean)) delete g.sel; if (last && on) d.activePoint = { spline: last.curve, point: last.point }; return; }
  if (obj.type === 'LATTICE') { const sel = d.points.map((_, i) => (how === 'set' ? 0 : d.sel?.[i] ? 1 : 0)); for (const p of list) sel[p.point] = on; if (sel.some(Boolean)) d.sel = sel; else delete d.sel; return; }
  if (obj.type === 'META') { if (how === 'set') for (const e of d.elements) delete e.sel; for (const p of list) if (on) d.elements[p.point].sel = 1; else delete d.elements[p.point].sel; if (last && on) d.activeElement = last.point; return; }
  const part = partOf(obj); const domain = part.kind === 'curves' ? selectionDomain(part) : 'POINT'; const sel = picked(part, domain); const sides = domain === 'POINT' && hasBezier(part) ? [sideOf(part, 0).slice(), sideOf(part, 1).slice()] : null;
  if (how === 'set') { sel.fill(0); for (const s of sides ?? []) s.fill(0); }
  for (const p of list) if (domain === 'CURVE') sel[p.curve] = on; else if (p.kind === 'knot') { sel[p.point] = on; for (const s of sides ?? []) s[p.point] = on; } else sides[p.kind === 'left' ? 0 : 1][p.point] = on;
  storePart(obj, withSelection(part, sel, domain, sides));
}

/** The middle of the selection in the object's space, or null when nothing is selected. */
export function pointsMiddle(obj) {
  if (obj.type === 'CURVES' || obj.type === 'POINTCLOUD') { const c = middleOf(partOf(obj)); if (c) return c; }
  const all = editPoints(obj).filter((p) => p.sel); const knots = all.filter((p) => p.kind === 'knot'); const list = knots.length ? knots : all; if (!list.length) return null;
  const c = [0, 1, 2].map((k) => list.reduce((s, p) => s + p.at[k], 0) / list.length); if ((obj.type !== 'CURVE' && obj.type !== 'GPENCIL') || list.length > 1 || knots.length) return c;
  // A handle alone turns about its own point.
  const [p] = list; return [...(obj.type === 'GPENCIL' ? openStrokes(obj) : obj.data.splines)[p.curve].points[p.point]].slice(0, 3);
}

/**
 * Something that moves the selection and can start over: { count, apply(of), cancel() }. `of(w)` gives the matrix in the object's space for a point
 * that goes along with weight w: 1 for what is selected, less for what follows by proportional editing.
 */
export function pointMover(obj, proportional = null) {
  const count = editPoints(obj).filter((p) => p.sel).length; const hair = obj.type === 'CURVES' || obj.type === 'POINTCLOUD'; const start = hair ? partOf(obj) : structuredClone(obj.data);
  const back = () => { if (hair) storePart(obj, start); else { for (const k of Object.keys(obj.data)) delete obj.data[k]; Object.assign(obj.data, structuredClone(start)); } };
  const follow = () => { if (!proportional?.enabled) return []; const knots = editPoints(obj).filter((p) => p.kind === 'knot'); const mesh = { verts: knots.map((p) => p.at.slice(0, 3)), faces: [], loose: [], selV: knots.flatMap((p, i) => (p.sel ? [i] : [])) }; return proportionalWeights(mesh, { ...proportional, connected: false }).map(([i, w]) => ({ ...knots[i], w })); };
  let followers = follow();
  const apply = (of) => {
    const v = new Vector3(); const to = (at, m) => { v.set(at[0], at[1], at[2]).applyMatrix4(m); return [v.x, v.y, v.z]; };
    if (hair) {
      let part = moveSelected(start, of(1).elements); if (followers.length) { const names = ['position', ...(hasBezier(part) ? ['handle_left', 'handle_right'].filter((k) => part.attrs.has(k)) : [])]; const cols = names.map((k) => [k, { ...part.attrs.get(k), data: part.attrs.get(k).data.slice() }]); for (const f of followers) { const m = of(f.w); for (const [, a] of cols) a.data.set(to([a.data[f.point * 3], a.data[f.point * 3 + 1], a.data[f.point * 3 + 2]], m), f.point * 3); } part = withAttrs(part, cols); if (hasBezier(part)) part = settleHandles(part); }
      storePart(obj, part); return;
    }
    back(); const m1 = of(1); const d = obj.data;
    if (obj.type === 'GPENCIL') { const strokes = openStrokes(obj); moveStrokes(strokes, m1); const hit = new Set(); for (const f of followers) { const s = strokes[f.curve]; const m = of(f.w); s.points[f.point] = to(s.points[f.point], m); if (s.handles) s.handles[f.point] = s.handles[f.point].map((h) => to(h, m)); hit.add(s); } settleStrokes(hit); return; }
    if (obj.type === 'CURVE' || obj.type === 'SURFACE') transformPoints(obj, m1); else if (obj.type === 'LATTICE') moveLattice(d, m1); else moveElements(d, m1);
    if (!followers.length) return;
    if (obj.type === 'CURVE') { const rows = new Map(); for (const f of followers) { if (!rows.has(f.curve)) rows.set(f.curve, readPoints(d.splines[f.curve])); const p = rows.get(f.curve)[f.point]; const m = of(f.w); const w = p.co[3]; p.co = [...to(p.co, m), ...(w === undefined ? [] : [w])]; if (p.h) p.h = p.h.map((h) => to(h, m)); } for (const [c, pts] of rows) { const s = d.splines[c]; writePoints(s, isBezier(s) ? settle(pts, s.cyclic) : pts); } } else if (obj.type === 'SURFACE') { const list = patchList(d); for (const f of followers) { const g = list[f.curve]; const p = g.points[f.point]; g.points[f.point] = [...to(p, of(f.w)), p[3] ?? 1]; } } else if (obj.type === 'LATTICE') for (const f of followers) d.points[f.point] = to(d.points[f.point], of(f.w)); else for (const f of followers) d.elements[f.point].co = to(d.elements[f.point].co, of(f.w));
  };
  return { count, apply, cancel: back, refresh: (next) => { back(); proportional = next; followers = follow(); } };
}
/** Moves the selection of an object by a world-space change of places. `at(q, w)` → where q goes with weight w; it has to be affine. */
export function movePoints(obj, world, at, proportional = null) {
  const inv = new Matrix4().copy(world).invert(); const of = (w) => { const o = at([0, 0, 0], w); const [x, y, z] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => at(a, w).map((c, k) => c - o[k])); const m = new Matrix4().set(x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2], 0, 0, 0, 1); return new Matrix4().copy(inv).multiply(m).multiply(world); };
  const mover = pointMover(obj, proportional); if (!mover.count) return false; mover.apply(of); return true;
}

// ─────────────── the whole of it, for Apply Transform and Set Origin
/** Moves every point, chosen or not, hidden or not, by a matrix in the object's space. */
export function moveAllPoints(obj, matrix) {
  const d = obj.data; if (obj.type === 'GPENCIL') { moveDrawing(d, matrix); return; }
  if (obj.type === 'CURVES' || obj.type === 'POINTCLOUD') { const part = partOf(obj); storePart(obj, turnPart(part, matrix)); return; }
  if (obj.type === 'META') { const marks = d.elements.map((e) => [e.sel, e.hide]); for (const e of d.elements) { e.sel = 1; delete e.hide; } moveElements(d, matrix); d.elements.forEach((e, i) => { const [sel, hide] = marks[i]; if (sel) e.sel = sel; else delete e.sel; if (hide) e.hide = hide; }); return; }
  const rows = obj.type === 'CURVE' ? d.splines : obj.type === 'SURFACE' ? patchList(d) : [d]; const was = rows.map((r) => [r.sel, r.hide]); for (const r of rows) { r.sel = r.points.map(() => 7); delete r.hide; }
  if (obj.type === 'LATTICE') { moveLattice(d, matrix); if (d.rest) { const now = d.points; d.points = d.rest; moveLattice(d, matrix); d.rest = d.points; d.points = now; } } else transformPoints(obj, matrix);
  rows.forEach((r, i) => { const [sel, hide] = was[i]; if (sel) r.sel = sel; else delete r.sel; if (hide) r.hide = hide; else delete r.hide; });
}
/** The middle of all its points, or null when there are none. */
export function allPointsMiddle(obj) { const all = obj.type === 'GPENCIL' ? shownPoints(obj).map((at) => ({ at })) : editPoints(obj).filter((p) => p.kind === 'knot'); return all.length ? [0, 1, 2].map((k) => all.reduce((s, p) => s + p.at[k], 0) / all.length) : null; }

/** Adds what another object of the same kind holds to this one's data, through a matrix that leads from its space to here. */
export const JOINABLE = new Set(['CURVE', 'SURFACE', 'CURVES', 'POINTCLOUD', 'GPENCIL']);
export function joinInto(target, obj, matrix) {
  target.materials ??= [];
  const slots = (obj.materials ?? []).map((id) => { const i = target.materials.indexOf(id); return i >= 0 ? i : id ? target.materials.push(id) - 1 : 0; }); const other = { ...obj, data: structuredClone(obj.data) }; moveAllPoints(other, matrix); const slot = (s) => { const to = slots[s.material ?? 0] ?? 0; if (to) s.material = to; else delete s.material; return s; };
  if (obj.type === 'GPENCIL') { joinDrawing(target.data, other.data, (i) => slots[i] ?? 0); return; }
  if (obj.type === 'CURVE') { target.data.splines.push(...other.data.splines.map(slot)); return; }
  if (obj.type === 'SURFACE') { const { more, ...first } = other.data; (target.data.more ??= []).push(...[first, ...(more ?? [])].map(slot)); return; }
  const [a, b] = [partOf(target), partOf({ ...other, materials: obj.materials ?? [] })]; const out = joinParts([a, b]); storePart(target, out); target.materials = [...new Set([...target.materials, ...(out.materials ?? [])])];
}
/** Puts new splines, stated in the world, into the curve that is edited; only they are selected then. */
export function insertSplines(obj, splines, matrix) {
  const extra = { type: 'CURVE', data: ensureHandles({ splines }) }; moveAllPoints(extra, matrix); for (const s of obj.data.splines) delete s.sel; for (const s of extra.data.splines) s.sel = s.points.map(() => (isBezier(s) ? 7 : 1)); obj.data.splines.push(...extra.data.splines); obj.data.activePoint = { spline: obj.data.splines.length - 1, point: 0 };
}

/** Changes a number of every selected point, over and over from the same start: { count, apply(fn), cancel() }. `key`: 'radius' or 'tilt' (radians). */
export function valueMover(obj, key) {
  if (obj.type === 'GPENCIL') return strokeValues(obj, key);
  if (obj.type === 'CURVE') {
    const short = { radius: 'r', tilt: 't', weight: 'g' }[key]; const start = obj.data.splines.map((s) => (s.sel?.some((x) => x & KNOT) ? readPoints(s).map((p) => p[short]) : null)); const count = obj.data.splines.reduce((n, s) => n + (s.sel ?? []).filter((x) => x & KNOT).length, 0);
    const apply = (fn) => obj.data.splines.forEach((s, i) => { if (!start[i]) return; const pts = readPoints(s); pts.forEach((p, k) => { p[short] = p.sel & KNOT ? fn(start[i][k]) : start[i][k]; }); writePoints(s, pts); });
    const at = start.findIndex(Boolean); return { count, first: at < 0 ? null : start[at][obj.data.splines[at].sel.findIndex((x) => x & KNOT)], apply, cancel: () => apply((x) => x) };
  }
  if (obj.type !== 'CURVES' && obj.type !== 'POINTCLOUD') return { count: 0, apply() {}, cancel() {} };
  const start = partOf(obj); const n = positions(start).length / 3; const had = start.attrs.get(key)?.data; const plain = key === 'radius' ? 0.01 : 0; const sel = picked(start); const was = Float64Array.from({ length: n }, (_, i) => had?.[i] ?? plain);
  return { count: sel.reduce((s, x) => s + x, 0), first: sel.includes(1) ? was[sel.indexOf(1)] : null, cancel: () => storePart(obj, start), apply: (fn) => storePart(obj, withAttrs(start, [[key, { ...(start.attrs.get(key) ?? { domain: 'POINT', type: 'VALUE' }), data: was.map((x, i) => (sel[i] ? fn(x) : x)) }]])) };
}
/** The box about the selected points in the object's own space, handles counted, or null. */
export function selectedBox(obj) {
  const list = hasPoints(obj) ? editPoints(obj).filter((p) => p.sel > 0) : []; if (!list.length) return null; const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const p of list) { const r = obj.type === 'META' ? obj.data.elements[p.point].radius : 0; for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p.at[k] - r); max[k] = Math.max(max[k], p.at[k] + r); } } return { min, max };
}
/** The points a panel shows numbers of: the active one when it is selected, else the first that is. */
export function activePoint(obj) {
  if (obj.type === 'CURVE') { const a = obj.data.activePoint; const list = obj.data.splines; if (list[a?.spline]?.sel?.[a.point] & KNOT) return a; for (const [spline, s] of list.entries()) { const point = (s.sel ?? []).findIndex((x) => x & KNOT); if (point >= 0) return { spline, point }; } return null; }
  if (obj.type === 'META') { const i = obj.data.elements[obj.data.activeElement]?.sel ? obj.data.activeElement : obj.data.elements.findIndex((e) => e.sel && !e.hide); return i >= 0 ? { spline: 0, point: i } : null; }
  return null;
}
