// Editing the strokes of a drawing: which are there to be edited, what is selected of them, and everything an edit mode does to them. Operators are
// in gpencileditops.js. Nothing here asks for a screen.
import { v3 } from './mesh.js';
import { BEZIER, POLY, curveCount, curveType, cyclicOf, settleHandles } from './gn/curves.js';
import { attrOf, positions, withAttr, withAttrs } from './gn/geometry.js';
import * as H from './haircurves.js';
import { asCurves, evenOut, evenly, lengthsOf, merged, needed, offLine, partOfStrokes, pickPoints, radiusAt, setRadii, settled, strengthAt, strokesOfPart, walked } from './gpencilstroke.js';
import { keysOf, strokesAt } from './gpencil.js';
import { freeName, layerHidden, layerOpen, mapSlots } from './gpencildata.js';
import { activeObject } from './doc.js';

// ─────────────── what is there to edit
/** What is shown now. Places that only know the object ask here for the frame and the materials. */
export const stage = { frame: 1, materials: [] };
export function setStage(doc) { stage.frame = doc.frame; stage.materials = doc.materials ?? []; }

/** Whether a stroke may be changed: not with its material locked or hidden. */
export function strokeOpen(obj, materials = stage.materials) {
  const shut = (obj.materials ?? []).map((id) => { const gp = materials.find((m) => m.id === id)?.gp; return Boolean(gp?.lock || gp?.hide); });
  return shut.includes(true) ? (s) => !shut[s.material ?? 0] : () => true;
}
/** The drawings of a layer that are edited together: the one shown, and with `data.multiFrame` those of its selected keyframes. */
export function editFrames(data, layer, frame) {
  if (!data.multiFrame || !layer.keyed || !layer.selFrames?.length) return [frame];
  const keys = keysOf(layer);
  const now = keys.filter((f) => f <= frame).at(-1);
  return [...new Set([...(now == null ? [] : [now]), ...layer.selFrames.filter((f) => keys.includes(f))])].sort((a, b) => a - b);
}
/** How much of a brush a drawing takes that is edited together with the one shown (`data.multiFalloff`): the further away of those, the less. */
export function frameShare(data, frame) {
  if (!data.multiFrame || !data.multiFalloff) return () => 1;
  const frames = data.layers.flatMap((l) => (layerOpen(data, l) && l.keyed ? editFrames(data, l, frame) : []));
  const now = new Set(data.layers.map((l) => (l.keyed ? drawingFrame(l, frame) : frame)));
  const far = Math.max(1, ...frames.map((f) => Math.abs(f - frame)));
  return (f) => { if (now.has(f)) return 1; const t = 1 - Math.abs(f - frame) / (far + 1); return t * t * (3 - 2 * t); };
}
/** The strokes to edit, layer by layer, at a frame: [{ layer, index, strokes }]. `all`: of every drawing of a layer, each a row of its own. */
export function drawings(obj, { frame = stage.frame, materials = stage.materials, only = null, all = false } = {}) {
  const open = strokeOpen(obj, materials);
  const out = [];
  obj.data.layers.forEach((layer, index) => {
    if (!layerOpen(obj.data, layer) || (only != null && index !== only)) return;
    for (const f of all && layer.keyed ? keysOf(layer) : editFrames(obj.data, layer, frame)) { const strokes = strokesAt(layer, f).filter(open); if (strokes.length) out.push({ layer, index, strokes, frame: f }); }
  });
  return out;
}
export const drawingsOf = (ctx, obj, more = {}) => drawings(obj, { frame: ctx.doc.frame, materials: ctx.doc.materials, ...more });
/** The frame a layer's drawing shown at `frame` was made at; one is begun there when there is none. */
export function drawingFrame(layer, frame) { if (!layer.keyed) return frame; return keysOf(layer).filter((f) => f <= frame).at(-1) ?? frame; }

/** Puts other strokes in the place of some of a layer's. What was made of a stroke stays where it was in the pile; what is new goes on top. */
export function replaceStrokes(layer, old, next, from = old) {
  const rank = new Map(layer.strokes.map((s, i) => [s, i]));
  const gone = new Set(old);
  const rest = layer.strokes.filter((s) => !gone.has(s));
  const out = [];
  let k = 0;
  let last = -1;
  next.forEach((s, i) => {
    const at = rank.get(from[i] ?? null) ?? Infinity;
    if (at >= last && at !== Infinity) { while (k < rest.length && rank.get(rest[k]) < at) out.push(rest[k++]); last = at; } else { while (k < rest.length) out.push(rest[k++]); last = Infinity; }
    out.push(s);
  });
  while (k < rest.length) out.push(rest[k++]);
  layer.strokes = out;
  if (layer.keyed) for (const f of new Set(old.map((s) => s.frame ?? 0))) if (!out.some((s) => (s.frame ?? 0) === f) && !layer.blanks?.includes(f)) (layer.blanks ??= []).push(f);
}
/** Changes a drawing as curves: fn(part) → part, or null. Returns whether anything came of it. */
export function changeCurves(drawing, fn) {
  const before = drawing.strokes;
  const part = fn(partOfStrokes(before));
  if (!part) return false;
  const next = strokesOfPart(part, before);
  const src = part.attrs.get('.src')?.data;
  // Strokes that came out as many as they went in keep being the same ones.
  if (next.length === before.length && next.every((_, i) => src?.[i] === i)) { next.forEach((s, i) => { for (const key of Object.keys(before[i])) if (!(key in s)) delete before[i][key]; Object.assign(before[i], s); }); return true; }
  replaceStrokes(drawing.layer, before, next, next.map((_, i) => before[src?.[i]]));
  drawing.strokes = next;
  return true;
}

// ─────────────── selection
export const picked = (s) => Boolean(s.sel?.some(Boolean));
export const knotPicked = (s, i) => ((s.sel?.[i] ?? 0) & 1) === 1;
export const wholeOf = (s) => (s.kind === 'BEZIER' ? 7 : 1);
export function setSel(s, list) { if (list?.some(Boolean)) s.sel = list; else delete s.sel; }
export const pickWhole = (s, on = true) => setSel(s, on ? s.points.map(() => wholeOf(s)) : null);
export const anyPicked = (list) => list.some((d) => d.strokes.some(picked));
/** Strokes are chosen whole when that is what one chooses. */
export function settleSelection(obj, list) { if (obj.data.selectMode === 'STROKE') for (const d of list) for (const s of d.strokes) if (picked(s)) pickWhole(s); }

const curvesSelect = (fn) => (list) => { let hit = false; for (const d of list) hit = changeCurves(d, fn) || hit; return hit; };
export const selectAll = (list, action) => curvesSelect((p) => H.selectAll(p, action))(list);
export const selectMore = curvesSelect(H.selectMore);
/** Points at the edge of what is selected are let go of; where a stroke ends there is no edge. */
export function selectLess(list) {
  for (const d of list) for (const s of d.strokes) {
    if (!s.sel) continue;
    const n = s.points.length;
    const on = (i) => (i < 0 || i >= n ? (s.cyclic ? s.sel[(i + n) % n] : 1) : s.sel[i]);
    setSel(s, s.sel.map((x, i) => (on(i - 1) && on(i + 1) ? x : 0)));
  }
}
export const selectLinked = curvesSelect(H.selectLinked);
export function selectEnds(list, first, last) { for (const d of list) for (const s of d.strokes) setSel(s, s.points.map((_, i) => (i < first || i >= s.points.length - last ? wholeOf(s) : 0))); }
/** Of points chosen by chance so many stay chosen (or are let go of); with nothing selected, of all. */
export function selectRandom(list, ratio, next, off = false) {
  for (const d of list) {
    const some = d.strokes.some(picked);
    for (const s of d.strokes) setSel(s, s.points.map((_, i) => { const was = some ? s.sel?.[i] ?? 0 : wholeOf(s); return (next() < ratio) === !off ? was : 0; }));
  }
}
/** Every other point of strokes something is selected of. */
export function selectAlternate(list, offEnds) {
  for (const d of list) for (const s of d.strokes) {
    if (!picked(s)) continue;
    const n = s.points.length;
    setSel(s, s.points.map((_, i) => { if (offEnds && (i === 0 || i === n - 1)) return 0; return (offEnds ? i % 2 === 1 : i % 2 === 0) ? wholeOf(s) : 0; }));
  }
}
const colourApart = (a, b) => Math.hypot(...a.slice(0, 4).map((x, k) => x - b[k]));
/** Everything like what is selected. */
export function selectSimilar(list, mode, threshold) {
  if (mode === 'LAYER') { for (const d of list) if (d.strokes.some(picked)) for (const s of d.strokes) pickWhole(s); return; }
  if (mode === 'MATERIAL') { const slots = new Set(list.flatMap((d) => d.strokes.filter(picked).map((s) => s.material ?? 0))); for (const d of list) for (const s of d.strokes) if (slots.has(s.material ?? 0)) pickWhole(s); return; }
  const value = { VERTEX_COLOR: (s, i) => s.colors?.[i] ?? [0, 0, 0, 0], RADIUS: radiusAt, OPACITY: strengthAt }[mode];
  const apart = mode === 'VERTEX_COLOR' ? colourApart : (a, b) => Math.abs(a - b);
  const wanted = list.flatMap((d) => d.strokes.flatMap((s) => s.points.flatMap((_, i) => (knotPicked(s, i) ? [value(s, i)] : []))));
  for (const d of list) for (const s of d.strokes) setSel(s, s.points.map((_, i) => (wanted.some((x) => apart(x, value(s, i)) <= threshold) ? wholeOf(s) : s.sel?.[i] ?? 0)));
}

/** The middle of the selected points, or null. `to`: a change of place each goes through. */
export function middle(list, to = (p) => p) {
  const all = list.flatMap((d) => d.strokes.flatMap((s) => s.points.filter((_, i) => knotPicked(s, i)))).map(to);
  return all.length ? [0, 1, 2].map((k) => all.reduce((t, p) => t + p[k], 0) / all.length) : null;
}

// ─────────────── taking away, adding
const runs = (on, round) => {
  const out = [];
  on.forEach((x, i) => { if (!x) return; if (i && on[i - 1]) out.at(-1).push(i); else out.push([i]); });
  if (round && out.length > 1 && on[0] && on.at(-1)) out[0] = [...out.pop(), ...out[0]];
  return out;
};
/** Stretches of points as rows for `rebuild`. */
const pieces = (part, c, on, mark) => { const a = part.start[c]; const round = Boolean(cyclicOf(part)[c]); return runs(on, round).map((r) => ({ c, pts: r.map((i) => a + i), sel: mark, cyclic: round && r.length === on.length })); };
const flagsOf = (part, c, sel) => Array.from(sel.subarray(part.start[c], part.start[c + 1]), Boolean);
/** Selected points go, and strokes come apart where they were. */
export const removePoints = (part) => {
  const sel = H.picked(part);
  if (!sel.includes(1)) return null;
  const rows = [];
  for (let c = 0; c < curveCount(part); c++) rows.push(...pieces(part, c, flagsOf(part, c, sel).map((x) => !x), 0));
  return settleHandles(H.rebuild(part, rows));
};
/** Points go and their strokes close up. BETWEEN: those between the first and the last selected that are not; UNSELECT: all that are not, of strokes with any. */
export const dissolvePoints = (part, type) => {
  const sel = H.picked(part);
  if (!sel.includes(1)) return null;
  const rows = [];
  for (let c = 0; c < curveCount(part); c++) {
    const on = flagsOf(part, c, sel);
    const [first, last] = [on.indexOf(true), on.lastIndexOf(true)];
    const go = on.map((x, i) => (type === 'POINTS' ? x : first < 0 ? false : type === 'UNSELECT' ? !x : !x && i > first && i < last));
    const pts = go.flatMap((x, i) => (x ? [] : [part.start[c] + i]));
    if (pts.length) rows.push({ c, pts, sel: pts.map((i) => sel[i]) });
  }
  return settleHandles(H.rebuild(part, rows));
};
/** Selected ends grow by a point; from a selected point in between a new stroke of two goes off. Only the new points are selected then. */
export function extrudePoints(part) {
  const sel = H.picked(part);
  if (!sel.includes(1)) return null;
  const [rows, extra] = [[], []];
  for (let c = 0; c < curveCount(part); c++) {
    const [a, b] = [part.start[c], part.start[c + 1]];
    const round = Boolean(cyclicOf(part)[c]);
    const pts = []; const marks = [];
    for (let i = a; i < b; i++) {
      const first = !round && i === a; const last = !round && i === b - 1 && b - a > 1;
      if (sel[i] && first) { pts.push(i); marks.push(1); }
      pts.push(i); marks.push(0);
      if (sel[i] && last) { pts.push(i); marks.push(1); }
      if (sel[i] && !first && !last) extra.push({ c, pts: [i, i], sel: [0, 1], cyclic: false });
    }
    rows.push({ c, pts, sel: marks });
  }
  return H.rebuild(part, [...rows, ...extra]);
}
/** Strokes of no more than `limit` points. */
export function cleanLoose(list, limit) { let hit = 0; for (const d of list) { const keep = d.strokes.filter((s) => s.points.length > limit); if (keep.length === d.strokes.length) continue; hit += d.strokes.length - keep.length; replaceStrokes(d.layer, d.strokes, keep); d.strokes = keep; } return hit; }

/** What is selected, cut out: strokes of their own. */
export function cutOut(strokes, wrap = true) { return strokes.flatMap((s) => { if (!picked(s)) return []; const on = s.points.map((_, i) => knotPicked(s, i)); return runs(on, wrap && s.cyclic).map((r) => { const t = pickPoints(s, r); if (r.length < s.points.length) delete t.cyclic; return structuredClone(t); }); }); }

/** The selected points of each stroke as one stroke. */
export const takePicked = (strokes) => strokes.flatMap((s) => { const at = s.points.flatMap((_, i) => (knotPicked(s, i) ? [i] : [])); if (!at.length) return []; return [structuredClone(pickPoints(s, at))]; });

/** Selected strokes made one, each stretch joined on where it comes nearest to what there is already. */
export function joinStretches(list) {
  const rest = list.slice(1);
  let line = list[0];
  const turn = (s) => { const t = pickPoints(s, s.points.map((_, i) => s.points.length - 1 - i)); if (t.handles) { t.handles = t.handles.map(([a, b]) => [b, a]); t.ht = t.ht?.map(([a, b]) => [b, a]); } return t; };
  const filled = (s, key, plain) => s[key] ?? s.points.map((p) => plain(p));
  while (rest.length) {
    const ends = [line.points[0], line.points.at(-1)];
    let best = null;
    rest.forEach((s, k) => [s.points[0], s.points.at(-1)].forEach((p, j) => ends.forEach((q, i) => { const d = v3.dist(p, q); if (!best || d < best.d) best = { d, k, i, j }; })));
    let next = rest.splice(best.k, 1)[0];
    if (best.i === 0 && best.j === 1) [line, next] = [next, line]; else if (best.i === 0) line = turn(line); else if (best.j === 1) next = turn(next);
    const [a, b] = [line, next];
    const out = { ...a, points: [...a.points, ...b.points] };
    for (const k of LOOKS) delete out[k];
    const radii = [...a.points.map((_, i) => radiusAt(a, i)), ...b.points.map((_, i) => radiusAt(b, i))];
    setRadii(out, radii);
    const plain = { strength: () => 1, colors: () => [0, 0, 0, 0], turns: () => 0, times: () => 0, nw: () => 1, handles: (p) => [[...p], [...p]], ht: () => ['FREE', 'FREE'], sel: () => 0 };
    for (const [key, p] of Object.entries(plain)) if (a[key] || b[key]) out[key] = [...filled(a, key, p), ...filled(b, key, p)];
    const names = new Set([...Object.keys(a.weights ?? {}), ...Object.keys(b.weights ?? {})]);
    if (names.size) out.weights = Object.fromEntries([...names].map((n) => [n, [...(a.weights?.[n] ?? a.points.map(() => 0)), ...(b.weights?.[n] ?? b.points.map(() => 0))]]));
    delete out.cyclic;
    line = out;
  }
  return { ...line, ...Object.fromEntries(LOOKS.map((k) => [k, list[0][k]]).filter(([, v]) => v !== undefined)) };
}
const LOOKS = ['material', 'kind', 'resolution', 'order', 'knots', 'fillTint', 'fillOpacity', 'softness', 'startCap', 'endCap', 'frame'];

// ─────────────── changing strokes
/** A stroke changed by fn, its selection going along as a number so that points in between are selected with the nearer one. */
export function carrySel(s, fn) {
  const { sel, ...rest } = s;
  const next = fn({ ...rest, weights: { ...s.weights, ' sel': s.points.map((_, i) => (sel?.[i] ?? 0) & 1) } });
  const { ' sel': chosen, ...weights } = next.weights ?? {};
  const out = { ...next, weights: Object.keys(weights).length ? weights : undefined, sel: undefined };
  if (chosen?.some((x) => x >= 0.5)) out.sel = chosen.map((x) => (x >= 0.5 ? wholeOf(out) : 0));
  return out;
}
/** A stroke takes over what another is. */
export function become(s, next) { for (const k of Object.keys(s)) if (next[k] === undefined) delete s[k]; for (const [k, v] of Object.entries(next)) if (v !== undefined) s[k] = v; return s; }
export function setSlot(ctx, slot) {
  const obj = activeObject(ctx.doc);
  let hit = 0;
  for (const d of drawingsOf(ctx, obj)) for (const s of d.strokes) if (picked(s)) { s.material = slot; hit++; }
  return hit;
}
export function setCaps(list, type) {
  let hit = 0;
  const put = (s, key, round) => { if (round) s[key] = 'ROUND'; else delete s[key]; };
  for (const d of list) for (const s of d.strokes) {
    if (!picked(s)) continue;
    hit++;
    if (type === 'ROUND' || type === 'FLAT') { put(s, 'startCap', type === 'ROUND'); put(s, 'endCap', type === 'ROUND'); } else { const key = type === 'START' ? 'startCap' : 'endCap'; put(s, key, s[key] !== 'ROUND'); }
  }
  return hit;
}
/** New points between those of a stroke that `on` holds, `cuts` to a piece. */
export function cutStroke(s, on, cuts) {
  const n = s.points.length;
  const round = Boolean(s.cyclic);
  const bent = s.kind === 'BEZIER';
  // Handles that would be worked out anew keep their places.
  const ht = bent ? s.points.map((_, i) => [0, 1].map((k) => { const t = s.ht?.[i]?.[k] ?? 'FREE'; return !round && (k ? i === n - 1 : i === 0) ? t : { AUTO: 'ALIGN', VECTOR: 'FREE' }[t] ?? t; })) : null;
  const from = { ...s, ...(bent ? { ht: ht.map(() => ['ALIGN', 'ALIGN']) } : {}), sel: on.map((x) => (x ? wholeOf(s) : 0)), weights: { ...s.weights, ' sel': s.points.map((_, i) => (s.sel?.[i] ?? 0) & 1) } };
  const next = asCurves([from], (part) => H.subdivide(part, cuts))?.[0];
  if (!next) { if (bent) s.ht = ht; return s; }
  const { ' sel': chosen, ...weights } = next.weights ?? {};
  if (Object.keys(weights).length) next.weights = weights; else delete next.weights;
  setSel(next, (chosen ?? []).map((x) => (x >= 0.5 ? wholeOf(s) : 0)));
  if (bent) { let at = 0; for (let i = 0; i < n; i++) { next.ht[at] = [...ht[i]]; const j = i + 1 < n ? i + 1 : round ? 0 : -1; at += 1 + (j >= 0 && n > 1 && on[i] && on[j] ? cuts : 0); } }
  for (const key of Object.keys(s)) if (!(key in next)) delete s[key];
  return Object.assign(s, next);
}
/** Adds points on the way from the last point back to the first, as far apart as the others are on the whole. */
export function fillClosing(s) {
  const n = s.points.length;
  const line = walked({ ...s, cyclic: undefined });
  const step = lengthsOf(line.points).at(-1) / n;
  if (n < 3 || !(step > 0)) return s;
  return cutStroke(s, s.points.map((_, i) => i === 0 || i === n - 1), Math.max(0, Math.floor(v3.dist(s.points[n - 1], s.points[0]) / step)));
}
export function setCyclic(list, type, fill) {
  let hit = 0;
  for (const d of list) for (const s of d.strokes) {
    if (!picked(s)) continue;
    const was = Boolean(s.cyclic);
    const on = type === 'CLOSE' || (type === 'TOGGLE' && !was);
    if (on) s.cyclic = true; else delete s.cyclic;
    if (on && fill) fillClosing(s); else Object.assign(s, settled(s));
    hit++;
  }
  return hit;
}
/** A closed stroke begins at its selected point. */
export function setStart(list) {
  let hit = 0;
  for (const d of list) for (const s of d.strokes) {
    const at = s.cyclic ? s.points.findIndex((_, i) => knotPicked(s, i)) : -1;
    if (at < 0) continue;
    const n = s.points.length;
    Object.assign(s, pickPoints(s, s.points.map((_, i) => (i + at) % n)));
    hit++;
  }
  return hit;
}
/** Up, down, or all the way in the pile of strokes. */
export function reorderStrokes(list, direction) {
  let hit = false;
  for (const { layer, strokes } of list) {
    const on = strokes.map(picked);
    if (!on.includes(true)) continue;
    const order = strokes.map((_, i) => i);
    if (direction === 'TOP' || direction === 'BOTTOM') order.sort((a, b) => ((on[a] ? 1 : 0) - (on[b] ? 1 : 0)) * (direction === 'TOP' ? 1 : -1) || a - b);
    else {
      const step = direction === 'UP' ? 1 : -1;
      const at = direction === 'UP' ? order.slice().reverse() : order.slice();
      for (const i of at) { const j = i + step; if (on[order[i]] && order[j] !== undefined && !on[order[j]]) [order[i], order[j]] = [order[j], order[i]]; }
    }
    hit = true;
    const places = strokes.map((s) => layer.strokes.indexOf(s));
    order.forEach((from, i) => { layer.strokes[places[i]] = strokes[from]; });
  }
  return hit;
}
export function setRadius(list, radius) { let hit = 0; for (const d of list) for (const s of d.strokes) { if (!picked(s)) continue; setRadii(s, s.points.map((_, i) => radius)); hit++; } return hit; }
export function setOpacity(list, stroke, fill) { let hit = 0; for (const d of list) for (const s of d.strokes) { if (!picked(s)) continue; s.strength = s.points.map((_, i) => stroke); s.fillOpacity = fill; hit++; } return hit; }
export function setResolution(list, n) { let hit = 0; for (const d of list) for (const s of d.strokes) if (picked(s) && s.kind) { s.resolution = n; hit++; } return hit; }
/** New points between the old. `only`: between selected points alone. */
export function subdivideStrokes(list, cuts, only) { let hit = 0; for (const d of list) for (const s of d.strokes) if (picked(s)) { cutStroke(s, s.points.map((_, i) => !only || knotPicked(s, i)), cuts); hit++; } return hit; }

/** Evens out every selected stretch of points, as a line of its own. */
export function smoothStrokes(list, { iterations = 10, factor = 1, ends = false, keep = false, position = true, radius = true, opacity = false } = {}) {
  let hit = 0;
  for (const d of list) for (const s of d.strokes) {
    if (!picked(s)) continue;
    hit++;
    const n = s.points.length;
    const radii = s.points.map((_, i) => radiusAt(s, i));
    const shown = s.points.map((_, i) => strengthAt(s, i));
    for (const run of runs(s.points.map((_, i) => knotPicked(s, i)), false)) {
      if (run.length < 3 && !(ends && run.length > 1)) continue;
      const how = { ends, keep, closed: Boolean(s.cyclic) && run.length === n };
      const even = (get, put, more = {}) => evenOut(run.map(get), iterations, () => factor, { ...how, ...more }).forEach((x, k) => put(run[k], x));
      if (opacity) even((i) => shown[i], (i, x) => { shown[i] = x; }, { keep: false });
      if (radius) even((i) => radii[i], (i, x) => { radii[i] = x; }, { keep: false });
      if (position) { const was = s.points; even((i) => was[i], (i, x) => { if (s.handles) s.handles[i] = s.handles[i].map((h) => h.map((y, k) => y + x[k] - was[i][k])); s.points[i] = x; }); }
    }
    if (opacity) s.strength = shown;
    if (radius) setRadii(s, radii);
    if (position) settleStrokes([s]);
  }
  return hit;
}
/** Fewer points, in one of four ways. Returns how many strokes changed. */
export function simplifyStrokes(list, { mode = 'FIXED', steps = 1, factor = 0.01, length = 0.05, distance = 0.01 } = {}) {
  let hit = 0;
  for (const d of list) for (const s of d.strokes) {
    if (!picked(s)) continue;
    const n = s.points.length;
    let out = null;
    if (mode === 'FIXED') { if (n > 2) { const every = 2 ** steps; out = pickPoints(s, s.points.map((_, i) => i).filter((i) => i % every === 0 || (i === n - 1 && !s.cyclic))); } } else if (mode === 'ADAPTIVE') { const keep = needed(n, factor, (a, b, i) => offLine(s.points[i], s.points[a], s.points[b])); out = pickPoints(s, s.points.map((_, i) => i).filter((i) => keep[i])); } else if (mode === 'SAMPLE') {
      if (n > 1) out = carrySel(s, (t) => { const line = walked(t); return evenly(line, Math.max(s.cyclic ? 1 : 2, Math.ceil(lengthsOf(line.points, Boolean(s.cyclic)).at(-1) / length))); });
    } else out = mergeNear(s, distance, true, merged(s, distance));
    if (!out) continue;
    hit++;
    become(s, out);
  }
  return hit;
}
const averaged = (list) => (typeof list[0] === 'number' ? list.reduce((a, b) => a + b, 0) / list.length : Array.isArray(list[0]) && typeof list[0][0] === 'number' ? list[0].map((_, k) => list.reduce((a, b) => a + b[k], 0) / list.length) : list[0]);
/** Points in a row become one, at their middle, as long as the way from the first of them is shorter than `limit`. `all`: not just selected ones. */
export function mergeNear(s, limit, all = false, given = null) {
  const groups = given ?? [];
  let length = 0;
  if (!given) s.points.forEach((p, i) => {
    length += i ? v3.dist(s.points[i - 1], p) : 0;
    const may = i > 0 && (all || (knotPicked(s, i) && knotPicked(s, i - 1)));
    if (may && length < limit) groups.at(-1).push(i); else { groups.push([i]); length = 0; }
  });
  if (groups.length === s.points.length) return null;
  const out = { ...s, points: groups.map((g) => averaged(g.map((i) => s.points[i]))) };
  for (const key of ['pressure', 'strength', 'colors', 'turns', 'times', 'nw']) if (s[key]) out[key] = groups.map((g) => averaged(g.map((i) => s[key][i])));
  if (s.handles) out.handles = groups.map((g) => [0, 1].map((k) => averaged(g.map((i) => s.handles[i][k]))));
  if (s.ht) out.ht = groups.map((g) => s.ht[g[0]]);
  if (s.sel) out.sel = groups.map((g) => g.reduce((t, i) => t | s.sel[i], 0));
  if (s.weights) out.weights = Object.fromEntries(Object.entries(s.weights).map(([k, w]) => [k, groups.map((g) => averaged(g.map((i) => w[i])))]));
  return out;
}
export { BEZIER, H, POLY, asCurves, attrOf, curveType, positions, walked, withAttr, withAttrs };

// ─────────────── for the editor of points (pointedit.js)
/** The strokes there are to edit, one after another. */
export const openStrokes = (obj) => drawings(obj).flatMap((d) => d.strokes);
export function strokePoints(obj) {
  const out = [];
  const whole = obj.data.selectMode === 'STROKE';
  openStrokes(obj).forEach((s, curve) => s.points.forEach((at, point) => {
    const sel = s.sel?.[point] ?? 0;
    out.push({ key: `${curve}:${point}:0`, at, sel: sel & 1 ? 1 : 0, kind: 'knot', curve, point });
    if (s.kind === 'BEZIER' && s.handles && sel && !whole) s.handles[point].forEach((h, k) => out.push({ key: `${curve}:${point}:${k + 1}`, at: h, sel: sel & (k ? 4 : 2) ? 1 : 0, kind: k ? 'right' : 'left', curve, point }));
  }));
  return out;
}
/** `list`: what was pointed at, as strokePoints gives it. */
export function pickStrokePoints(obj, list, on, how) {
  const strokes = openStrokes(obj);
  const sel = strokes.map((s) => s.points.map((_, i) => (how === 'set' ? 0 : s.sel?.[i] ?? 0)));
  const mode = obj.data.selectMode;
  for (const p of list) {
    const s = strokes[p.curve];
    const put = (i, b) => { sel[p.curve][i] = on ? sel[p.curve][i] | b : sel[p.curve][i] & ~b; };
    if (mode === 'STROKE') s.points.forEach((_, i) => put(i, wholeOf(s)));
    else if (mode === 'SEGMENT') for (const i of segmentAbout(strokes, p.curve, p.point)) put(i, wholeOf(s));
    else put(p.point, p.kind === 'knot' ? wholeOf(s) : p.kind === 'left' ? 2 : 4);
  }
  strokes.forEach((s, c) => setSel(s, sel[c]));
}
/** How a drawing is looked at: its points flat on the screen. Views set it; without one a drawing is seen along its own plane. */
export const looking = { flat: null };
const planeOf = (strokes) => {
  let n = [0, 0, 0];
  for (const s of strokes) s.points.forEach((a, i, all) => { const b = all[(i + 1) % all.length]; n = v3.add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); });
  const drop = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs)));
  return (p) => p.filter((_, k) => k !== drop);
};
/** Where two lines of the plane cross, as shares of each; null when they do not. */
export function crossing(a, b, c, d) {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const det = rx * sy - ry * sx;
  if (Math.abs(det) < 1e-12) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / det;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}
/** The points of a stroke between the places where it meets others (or itself), about one of them. */
export function segmentAbout(strokes, c, at, flat = looking.flat ?? planeOf(strokes)) {
  const all = strokes.map((s) => s.points.map(flat));
  const n = all[c].length;
  const round = Boolean(strokes[c].cyclic);
  const cut = new Uint8Array(n);
  const ends = (line, closed) => line.map((p, i) => [p, line[(i + 1) % line.length], i]).slice(0, closed ? undefined : -1);
  const mine = ends(all[c], round);
  strokes.forEach((s, k) => { for (const [p, q, j] of ends(all[k], s.cyclic)) for (const [a, b, i] of mine) { if (cut[i] || (k === c && (Math.abs(i - j) < 2 || Math.abs(i - j) === n - 1))) continue; if (crossing(a, b, p, q)) cut[i] = 1; } });
  const out = new Set([at]);
  for (let i = at; !cut[i]; ) { const j = i + 1 < n ? i + 1 : round ? 0 : -1; if (j < 0 || out.has(j)) break; out.add(j); i = j; }
  for (let i = at; ; ) { const j = i > 0 ? i - 1 : round ? n - 1 : -1; if (j < 0 || cut[j] || out.has(j)) break; out.add(j); i = j; }
  return [...out].sort((a, b) => a - b);
}
/** Moves the selected points and handles of some strokes by a matrix in the object's space. */
export function moveStrokes(strokes, matrix) {
  for (const s of strokes) {
    if (!picked(s)) continue;
    const next = asCurves([s], (part) => H.moveSelected(part, matrix.elements))[0];
    s.points = next.points;
    if (next.handles) { s.handles = next.handles; s.ht = next.ht; }
  }
}
export function settleStrokes(strokes) { for (const s of strokes) if (s.kind === 'BEZIER') Object.assign(s, settled(s)); }
/** Puts single points and handles somewhere: Map of key (as strokePoints gives it) → place. Handles go with their point unless they have a place of their own. */
export function placeStrokes(obj, places) {
  const hit = new Set();
  openStrokes(obj).forEach((s, curve) => {
    const was = s.points;
    if (!was.some((_, i) => [0, 1, 2].some((k) => places.has(`${curve}:${i}:${k}`)))) return;
    s.points = was.map((p, i) => [...(places.get(`${curve}:${i}:0`) ?? p)]);
    if (s.handles) s.handles = s.handles.map((two, i) => two.map((h, k) => places.get(`${curve}:${i}:${k + 1}`) ?? h.map((x, c) => x + s.points[i][c] - was[i][c])));
    hit.add(s);
  });
  settleStrokes(hit);
}
/** Everything in a drawing, at every frame, by a matrix. */
export function moveDrawing(data, matrix) {
  const e = matrix.elements;
  const to = (p) => [0, 1, 2].map((k) => e[k] * p[0] + e[4 + k] * p[1] + e[8 + k] * p[2] + e[12 + k]);
  const size = Math.cbrt(Math.abs(matrix.determinant()));
  for (const l of data.layers) for (const s of l.strokes) { s.points = s.points.map(to); if (s.handles) s.handles = s.handles.map((h) => h.map(to)); if (Math.abs(size - 1) > 1e-9 && s.width) s.width *= size; }
}
/** Puts another drawing's layers on top of one's own. `slot(i)`: which slot its material i has here. */
export function joinDrawing(data, other, slot) {
  mapSlots(other, slot);
  for (const l of other.layers) for (const s of l.strokes) if (s.material == null && slot(0) !== 0) s.material = slot(0);
  const names = new Map();
  for (const n of [...(other.layerGroups ?? []), ...other.layers]) { const name = freeName(data, n.name); names.set(n, name); (other.layers.includes(n) ? data.layers : (data.layerGroups ??= [])).push({ name, pending: n }); }
  const called = (list, was) => { const n = (list ?? []).find((x) => x.name === was); return n ? names.get(n) : was; };
  const put = (x) => { const { pending: n, name } = x; return { ...n, name, ...(n.group ? { group: called(other.layerGroups, n.group) } : {}), ...(n.parent ? { parent: called(other.layerGroups, n.parent) } : {}), ...(n.masks ? { masks: n.masks.map((m) => ({ ...m, layer: called(other.layers, m.layer) })) } : {}) }; };
  data.layers = data.layers.map((x) => (x.pending ? put(x) : x));
  if (data.layerGroups) data.layerGroups = data.layerGroups.map((x) => (x.pending ? put(x) : x));
  if (data.groups || other.groups) data.groups = [...new Set([...(data.groups ?? []), ...(other.groups ?? [])])];
}
/** All points shown, of every layer that is. */
export const shownPoints = (obj) => obj.data.layers.filter((l) => !layerHidden(obj.data, l)).flatMap((l) => strokesAt(l, stage.frame).flatMap((s) => s.points));
/** Changes a number of every selected point, over and over from the same start. `key`: 'radius' (units) , 'tilt' (the turn of a point, radians) or 'opacity'. */
export function strokeValues(obj, key) {
  const strokes = openStrokes(obj).filter((s) => s.points.some((_, i) => knotPicked(s, i)));
  const read = { radius: radiusAt, opacity: strengthAt }[key] ?? ((s, i) => s.turns?.[i] ?? 0);
  const start = strokes.map((s) => s.points.map((_, i) => read(s, i)));
  const before = strokes.map((s) => ({ width: s.width, pressure: s.pressure, strength: s.strength, turns: s.turns }));
  const back = () => strokes.forEach((s, c) => { for (const [k, v] of Object.entries(before[c])) if (v === undefined) delete s[k]; else s[k] = v; });
  const apply = (fn) => strokes.forEach((s, c) => {
    const next = start[c].map((x, i) => (knotPicked(s, i) ? fn(x) : x));
    if (key === 'radius') { s.width = before[c].width; setRadii(s, next.map((x) => Math.max(0, x))); } else if (key === 'opacity') s.strength = next.map((x) => Math.min(1, Math.max(0, x))); else s.turns = next;
  });
  return { count: strokes.reduce((n, s) => n + s.points.filter((_, i) => knotPicked(s, i)).length, 0), first: strokes[0] ? start[0][strokes[0].points.findIndex((_, i) => knotPicked(strokes[0], i))] : null, apply, cancel: back };
}
