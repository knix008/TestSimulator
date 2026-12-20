// Hair curves and point clouds as objects of their own.
//   CURVES data      { sizes: [points of each curve], attributes: { name: { domain: 'POINT' | 'CURVE', type, values } }, selectionDomain, surface, surfaceUV, … }
//   POINTCLOUD data  { attributes }
// `position`, `radius`, `tilt`, `curve_type` (0 Catmull-Rom, 1 poly, 2 Bézier, 3 NURBS), `cyclic`, `resolution`, `handle_left`, … are attributes like any
// other; `.selection` is the selection, and everything counts as selected while there is none. Editing works on the typed columns geometry nodes use.
import './nodes.js'; // first: the node modules load each other in the order it sets
import { ALIGN, AUTO, BEZIER, CATMULL, NURBS, POLY, VECTOR, catmull, curveCount, curveType, cyclicOf, newCurves, settleHandles } from './gn/curves.js';
import { adapt, attrOf, carry, curvesPart, domainSize, joinParts, listOf, pickIndex, pointsPart, positions, withAttr, withAttrs } from './gn/geometry.js';
import { DATA_TYPES, STORED_AS, WIDTH, column, matPoint } from './gn/types.js';
import { asKind } from './gn/nodes-curve.js';

export const CURVE_TYPES = ['CATMULL_ROM', 'POLY', 'BEZIER', 'NURBS'];
export const HANDLE_TYPES = ['FREE', 'AUTO', 'VECTOR', 'ALIGN'];
export const isHairLike = (o) => o?.type === 'CURVES' || o?.type === 'POINTCLOUD';
const SMALL = new Set(['curve_type', 'handle_type_left', 'handle_type_right', 'normal_mode', 'nurbs_order', 'knots_mode']);

// ─────────────── the document's way of keeping them, and typed columns
/** A stored attribute as a typed column, or null for what has no numbers. */
export function columnOf(a, n) {
  const type = DATA_TYPES[a.type]; if (!type || type === 'STRING') return null;
  const w = WIDTH[type]; const data = column(type, n); const v = a.values ?? [];
  if (w === 1) for (let i = 0; i < n; i++) data[i] = Number(v[i] ?? 0);
  else for (let i = 0; i < n; i++) { const x = v[i]; for (let k = 0; k < w; k++) data[i * w + k] = x ? Number(x[k] ?? (type === 'COLOR' && k === 3 ? 1 : 0)) : type === 'ROTATION' && k === 0 ? 1 : 0; }
  return attrOf(a.domain ?? 'POINT', type, data, a.type === STORED_AS[type] ? undefined : a.type);
}
/** An object's data as a part of a geometry (gn/geometry.js). */
export function partOfData(type, data, materials = []) {
  const all = data.attributes ?? {}; const curves = type === 'CURVES'; const attrs = new Map();
  const start = new Int32Array((data.sizes?.length ?? 0) + 1); (data.sizes ?? []).forEach((n, i) => { start[i + 1] = start[i] + n; });
  const sizes = curves ? { POINT: start[start.length - 1], CURVE: start.length - 1 } : { POINT: all.position?.values?.length ?? 0 };
  for (const [name, a] of Object.entries(all)) { const n = sizes[a.domain ?? 'POINT']; const made = n === undefined ? null : columnOf(a, n); if (made) attrs.set(name, made); }
  if (curves) return curvesPart(start, attrs.get('position')?.data ?? new Float64Array(sizes.POINT * 3), { attrs, materials });
  if (!attrs.has('position')) attrs.set('position', attrOf('POINT', 'VECTOR', new Float64Array(0)));
  return pointsPart(sizes.POINT, attrs, materials);
}
/** The other way. `before`: the data it replaces, which keeps its settings. */
export function dataOfPart(part, before = null) {
  const attributes = {}; const old = before?.attributes ?? {};
  const kept = Object.keys(old).filter((n) => part.attrs.has(n) || (old[n].type === 'STRING' && old[n].values?.length === domainSize(part, old[n].domain)));
  for (const name of [...kept, ...[...part.attrs.keys()].filter((n) => !old[n])]) {
    const a = part.attrs.get(name); if (!a) { attributes[name] = old[name]; continue; } if (a.anon) continue;
    attributes[name] = { domain: a.domain, type: a.as ?? (a.type === 'INT' && SMALL.has(name) ? 'INT8' : STORED_AS[a.type]), values: a.type === 'BOOLEAN' ? Array.from(a.data) : listOf(a) };
  }
  const { attributes: _a, sizes: _s, ...rest } = before ?? {};
  return { ...rest, ...(part.kind === 'curves' ? { sizes: Array.from({ length: curveCount(part) }, (_, c) => part.start[c + 1] - part.start[c]) } : {}), attributes };
}
export const partOf = (obj) => partOfData(obj.type, obj.data, obj.materials ?? []);
export function storePart(obj, part) { const out = dataOfPart(part, obj.data); for (const k of Object.keys(obj.data)) if (!(k in out)) delete obj.data[k]; Object.assign(obj.data, out); }

/** Curves from lists: [{ points, radius?, cyclic? }]. */
export function hairData(list, { type = CATMULL, radius = null, extra = {} } = {}) {
  const attributes = { position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: list.flatMap((c) => c.points.map((p) => [...p])) } };
  if (radius != null || list.some((c) => c.radius)) attributes.radius = { domain: 'POINT', type: 'FLOAT', values: list.flatMap((c) => c.points.map((_, i) => c.radius?.[i] ?? radius ?? 0.01)) };
  if (type !== CATMULL) attributes.curve_type = { domain: 'CURVE', type: 'INT8', values: list.map(() => type) };
  if (list.some((c) => c.cyclic)) attributes.cyclic = { domain: 'CURVE', type: 'BOOLEAN', values: list.map((c) => Number(Boolean(c.cyclic))) };
  return { sizes: list.map((c) => c.points.length), attributes, ...extra };
}
export const pointData = (points, radius = null) => ({ attributes: { position: { domain: 'POINT', type: 'FLOAT_VECTOR', values: points.map((p) => [...p]) }, ...(radius != null ? { radius: { domain: 'POINT', type: 'FLOAT', values: points.map((_, i) => (Array.isArray(radius) ? radius[i] : radius)) } } : {}) } });

// ─────────────── selection
export const SEL = '.selection';
const SIDES = ['.selection_handle_left', '.selection_handle_right'];
const ones = (n) => new Uint8Array(n).fill(1);
const spans = (part, fn) => { for (let c = 0; c < curveCount(part); c++) fn(part.start[c], part.start[c + 1], c); };
const has = (list) => list.includes(1);
/** How strongly each point (or curve) is selected: 0 to 1. A curve counts as selected with any of its points. */
export function weightsOf(part, domain = 'POINT') {
  const a = part.attrs.get(SEL); const n = domainSize(part, domain); if (!a) return ones(n);
  if (domain === 'CURVE' && a.domain === 'POINT') { const out = new Float64Array(n); spans(part, (p, q, c) => { for (let i = p; i < q; i++) out[c] = Math.max(out[c], a.data[i]); }); return out; }
  return adapt(part, a.data, a.type, a.domain, domain);
}
export const picked = (part, domain = 'POINT') => Uint8Array.from(weightsOf(part, domain), (x) => (x > 0 ? 1 : 0));
/** Whether the handles on one side are selected, point by point. They all are while nothing is written down. */
export const sideOf = (part, side, domain = 'POINT') => { const a = part.attrs.get(SIDES[side]); return a ? Uint8Array.from(adapt(part, a.data, a.type, a.domain, domain), (x) => (x > 0 ? 1 : 0)) : ones(domainSize(part, domain)); };
export const hasBezier = (part) => part.kind === 'curves' && curveType(part).includes(BEZIER);
export const selectionDomain = (part) => part.attrs.get(SEL)?.domain ?? 'POINT';
/** `sides`: the same for the handles on the left and the right; they follow the points without it, and stay as they are with 'KEEP'. */
export function withSelection(part, sel, domain = 'POINT', sides = null) {
  const bool = sel instanceof Uint8Array; const out = withAttr(part, SEL, attrOf(domain, bool ? 'BOOLEAN' : 'VALUE', sel));
  if (sides === 'KEEP') return out; if (bool && hasBezier(part)) return withAttrs(out, SIDES.map((n, k) => [n, attrOf(domain, 'BOOLEAN', sides?.[k] ?? sel.slice())]));
  return withAttrs(out, SIDES.filter((n) => out.attrs.has(n)).map((n) => [n, null]));
}
/** A selection worked out from the one there is: fn(sel, domain) changes it in place. */
const reselect = (part, fn, sides = null) => { const domain = selectionDomain(part); const sel = picked(part, domain); fn(sel, domain); return withSelection(part, sel, domain, sides); };
export function selectAll(part, action = 'TOGGLE') {
  const domain = selectionDomain(part); const lists = [picked(part, domain), ...(hasBezier(part) ? [sideOf(part, 0, domain), sideOf(part, 1, domain)] : [])];
  const act = action === 'TOGGLE' ? (lists.some(has) ? 'DESELECT' : 'SELECT') : action;
  const now = lists.map((l) => l.map((x) => (act === 'SELECT' ? 1 : act === 'DESELECT' ? 0 : 1 - x))); return withSelection(part, now[0], domain, now.slice(1));
}
/** Each selected element stays so with a chance of `probability`. */
export const selectRandom = (part, probability, next) => reselect(part, (sel) => { for (let i = 0; i < sel.length; i++) if (next() >= probability) sel[i] = 0; });
/** Of what is selected (of everything, with nothing selected) only the points at the ends stay selected. The handles are left alone, as in the two below. */
export const selectEnds = (part, first, last) => reselect(part, (sel) => { if (!has(sel)) sel.fill(1); spans(part, (a, b) => { for (let i = a; i < b; i++) if (!(i - a < first || b - i <= last)) sel[i] = 0; }); }, 'KEEP');
const spread = (part, grow) => reselect(part, (sel) => {
  const was = sel.slice(); const cyc = cyclicOf(part);
  // Shrinking takes both ends of a closed curve too; growing then joins its ends: with one selected, the other is as well.
  spans(part, (a, b, c) => { const at = (i) => (i >= a && i < b ? was[i] : 0); for (let i = a; i < b; i++) { const [p, q] = [at(i - 1), at(i + 1)]; if (grow) { if (p || q) sel[i] = 1; } else if (!p || !q) sel[i] = 0; } if (grow && cyc[c] && (sel[a] || sel[b - 1])) sel[a] = sel[b - 1] = 1; });
}, 'KEEP');
export const selectMore = (part) => spread(part, true);
export const selectLess = (part) => spread(part, false);
export const selectLinked = (part) => withSelection(part, adapt(part, picked(part, 'CURVE'), 'BOOLEAN', 'CURVE', 'POINT'));
export const selectCurve = (part, c, off = false) => reselect(part, (sel, domain) => { if (domain === 'CURVE') sel[c] = off ? 0 : 1; else sel.fill(off ? 0 : 1, part.start[c], part.start[c + 1]); });
export function setDomain(part, domain) {
  const list = [SEL, ...SIDES].flatMap((n) => { const a = part.attrs.get(n); if (!a || a.domain === domain) return []; const bool = a.type === 'BOOLEAN' ? a.data : Uint8Array.from(a.data, (x) => (x > 0 ? 1 : 0)); return [[n, attrOf(domain, 'BOOLEAN', Uint8Array.from(adapt(part, bool, 'BOOLEAN', a.domain, domain)))]]; });
  return list.length ? withAttrs(part, list) : part;
}

// ─────────────── taking apart and putting together
/** New curves out of old points: rows [{ c, pts: [old points], sel?, cyclic? }]. */
export function rebuild(part, rows) {
  const start = new Int32Array(rows.length + 1); rows.forEach((r, k) => { start[k + 1] = start[k] + r.pts.length; }); const n = start[rows.length];
  const [points, curves] = [new Int32Array(n), new Int32Array(rows.length)]; rows.forEach((r, k) => { points.set(r.pts, start[k]); curves[k] = r.c; });
  let out = { kind: 'curves', start, attrs: carry(part.attrs, { POINT: points, CURVE: curves }), materials: part.materials };
  if (rows.some((r) => r.cyclic !== undefined)) { const cyc = cyclicOf(part); const data = Uint8Array.from(rows, (r) => ((r.cyclic ?? cyc[r.c]) ? 1 : 0)); if (has(data) || part.attrs.has('cyclic')) out = withAttr(out, 'cyclic', attrOf('CURVE', 'BOOLEAN', data)); }
  if (rows.some((r) => r.sel !== undefined)) { const sel = new Uint8Array(n); rows.forEach((r, k) => { if (typeof r.sel === 'number') sel.fill(r.sel, start[k], start[k + 1]); else if (r.sel) sel.set(r.sel, start[k]); }); out = withSelection(out, sel); }
  return out;
}
const rangeOf = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const whole = (part, c, sel) => ({ c, pts: rangeOf(part.start[c], part.start[c + 1]), sel });
/** Runs of selected points of a curve; on a closed one the last may go on at the beginning. */
function runsOf(part, sel, c) {
  const [a, b] = [part.start[c], part.start[c + 1]]; const runs = [];
  for (let i = a; i < b; i++) if (sel[i]) { if (i > a && sel[i - 1]) runs.at(-1).push(i); else runs.push([i]); }
  if (cyclicOf(part)[c] && runs.length > 1 && runs[0][0] === a && runs.at(-1).at(-1) === b - 1) runs[0] = [...runs.pop(), ...runs[0]];
  return runs;
}
const wraps = ({ pts }) => Number(pts[0] > pts.at(-1)); // the run over the end of a closed curve is the last of them
const onCurves = (part) => part.kind === 'curves' && selectionDomain(part) === 'CURVE';
const takenRows = (part, sel, c, mark) => { const n = part.start[c + 1] - part.start[c]; return runsOf(part, sel, c).map((pts) => ({ c, pts, sel: mark, cyclic: pts.length === n && Boolean(cyclicOf(part)[c]) })).sort((x, y) => wraps(x) - wraps(y)); };
/** What is left of a curve when the stretches between selected points go. */
function restOf(part, sel, c) {
  const [a, b] = [part.start[c], part.start[c + 1]]; const n = b - a; const round = Boolean(cyclicOf(part)[c]); if (n === 1) return sel[a] ? [] : [whole(part, c, 0)];
  const open = Array.from({ length: round ? n : n - 1 }, (_, i) => !(sel[a + i] && sel[a + ((i + 1) % n)])); if (open.every(Boolean)) return [whole(part, c, 0)];
  const runs = []; open.forEach((x, i) => { if (!x) return; if (i && open[i - 1]) runs.at(-1).push(a + ((i + 1) % n)); else runs.push([a + i, a + ((i + 1) % n)]); });
  if (round && runs.length > 1 && open[0] && open[n - 1]) { const last = runs.pop(); runs[0] = [...last, ...runs[0].slice(1)]; }
  if (lastAlone(part, sel, c)) { const k = runs[0].indexOf(b - 1); if (k > 0 && k < runs[0].length - 1) { runs.push(runs[0].slice(k)); runs[0] = runs[0].slice(0, k + 1); } } else if (runs.length > 1 && sel[b - 1] && !sel[a]) runs.sort((x, y) => wraps({ pts: x }) - wraps({ pts: y }));
  return runs.map((pts) => ({ c, pts, sel: 0, cyclic: false }));
}
/** The last point of a closed curve, selected alone, starts a curve anew: what follows it, or itself only when nothing was cut elsewhere. */
function lastAlone(part, sel, c) { const [a, b] = [part.start[c], part.start[c + 1]]; return cyclicOf(part)[c] && b - a > 1 && sel[b - 1] && !sel[b - 2] && !sel[a]; }
const leftRows = (part, sel, c) => { const rows = restOf(part, sel, c); const b = part.start[c + 1]; return lastAlone(part, sel, c) && rows.length === 1 && rows[0].pts.length === b - part.start[c] ? [...rows, { c, pts: [b - 1], sel: 0 }] : rows; };
export function removeSelected(part) {
  if (part.kind === 'points') { const keep = pickIndex(picked(part).map((x) => 1 - x)); if (keep.length === part.n) return null; return withSelection(pointsPart(keep.length, carry(part.attrs, { POINT: keep }), part.materials), new Uint8Array(keep.length)); }
  const rows = [];
  if (onCurves(part)) { const gone = picked(part, 'CURVE'); if (!has(gone)) return null; spans(part, (a, b, c) => { if (!gone[c]) rows.push(whole(part, c)); }); return withSelection(rebuild(part, rows), new Uint8Array(rows.length), 'CURVE', 'KEEP'); }
  const sel = picked(part); if (!has(sel)) return null; spans(part, (a, b, c) => { const pts = rangeOf(a, b).filter((i) => !sel[i]); if (pts.length) rows.push({ c, pts, sel: 0 }); }); return rebuild(part, rows);
}
/** The selected points alone: curves of their own, in the order they come. */
export function takeSelected(part) {
  if (part.kind === 'points') { const keep = pickIndex(picked(part)); return withSelection(pointsPart(keep.length, carry(part.attrs, { POINT: keep }), part.materials), ones(keep.length)); }
  const rows = []; if (onCurves(part)) { const want = picked(part, 'CURVE'); spans(part, (a, b, c) => { if (want[c]) rows.push(whole(part, c)); }); return withSelection(rebuild(part, rows), ones(rows.length), 'CURVE'); }
  const sel = picked(part); spans(part, (a, b, c) => rows.push(...takenRows(part, sel, c, 1))); return rebuild(part, rows);
}
export function split(part) {
  if (onCurves(part)) return null; const sel = picked(part); if (!has(sel)) return null; const rows = [];
  spans(part, (a, b, c) => { rows.push(...takenRows(part, sel, c, 1), ...leftRows(part, sel, c)); }); return settleHandles(rebuild(part, rows));
}
export function separate(part) {
  const domain = part.kind === 'curves' ? selectionDomain(part) : 'POINT'; if (!has(picked(part, domain))) return null; const taken = takeSelected(part);
  if (part.kind === 'points' || domain === 'CURVE') return { taken, rest: removeSelected(part) };
  const sel = picked(part); const rows = []; spans(part, (a, b, c) => rows.push(...leftRows(part, sel, c))); return { taken: settleHandles(taken), rest: settleHandles(rebuild(part, rows)) };
}
export function duplicate(part) {
  const domain = part.kind === 'curves' ? selectionDomain(part) : 'POINT'; if (!has(picked(part, domain))) return null;
  return joinParts([withSelection(part, new Uint8Array(domainSize(part, domain)), domain), takeSelected(part)]);
}
/** Selected points go on as new ones beside them: an end grows, a point in between gets a loop. */
export function extrude(part) {
  if (onCurves(part)) return null; const sel = picked(part); if (!has(sel)) return null; const rows = [];
  spans(part, (a, b, c) => {
    const pts = []; const marks = []; const put = (i, s) => { pts.push(i); marks.push(s); };
    for (let i = a; i < b; i++) { if (!sel[i]) { put(i, 0); continue; } const starts = i === a || !sel[i - 1]; const ends = i === b - 1 || !sel[i + 1]; const lone = starts && ends; if (starts && !(lone && i === a)) put(i, 0); put(i, 1); if (ends && !(lone && i === b - 1 && i !== a)) put(i, 0); }
    rows.push({ c, pts, sel: marks });
  });
  return rebuild(part, rows);
}

// ─────────────── changing what there is
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const at3 = (d, i) => [d[i * 3], d[i * 3 + 1], d[i * 3 + 2]];
export function subdivide(part, cuts) {
  const sel = picked(part); const type = curveType(part); const cyc = cyclicOf(part); const p = positions(part); const [L, R] = ['handle_left', 'handle_right'].map((k) => part.attrs.get(k)?.data ?? p);
  const rows = []; const mix = []; const set = []; const handles = []; let made = 0;
  spans(part, (a, b, c) => {
    const pts = []; const first = mix.length; const n = b - a; const place = (i) => (cyc[c] ? a + ((((i - a) % n) + n) % n) : Math.max(a, Math.min(b - 1, i)));
    for (let i = a; i < b; i++) {
      const j = i + 1 < b ? i + 1 : a; pts.push(i); mix.push(null); if ((i + 1 === b && !cyc[c]) || n < 2 || !sel[i] || !sel[j]) continue;
      let rest = [at3(p, i), at3(R, i), at3(L, j), at3(p, j)];
      for (let q = 1; q <= cuts; q++) {
        const t = q / (cuts + 1); const at = mix.length; pts.push(i); made++;
        if (type[c] === CATMULL && (n > 2 || cyc[c])) { const f = catmull(t); mix.push([i - 1, i, j, i + 2].map((x, m) => [place(x), f[m]])); } else mix.push([[i, 1 - t], [j, t]]);
        if (type[c] !== BEZIER) continue;
        const u = 1 / (cuts + 2 - q); const [x0, x1, x2] = [lerp(rest[0], rest[1], u), lerp(rest[1], rest[2], u), lerp(rest[2], rest[3], u)]; const [y0, y1] = [lerp(x0, x1, u), lerp(x1, x2, u)]; const z = lerp(y0, y1, u);
        handles.push([at - 1, 1, x0], [at, 0, y0], [at, 1, y1]); set.push([at, z]); rest = [z, y1, x2, rest[3]];
      }
      if (type[c] === BEZIER) handles.push([i + 1 === b ? first : mix.length, 0, rest[2]]);
    }
    rows.push({ c, pts });
  });
  if (!made && !(has(sel) && type.includes(BEZIER))) return null; const out = rebuild(part, rows);
  for (const [name, a] of out.attrs) {
    if (a.domain !== 'POINT') continue; const w = WIDTH[a.type]; const from = part.attrs.get(name).data;
    mix.forEach((m, i) => { if (!m) return; for (let k = 0; k < w; k++) { const x = m.reduce((s, [q, f]) => s + from[q * w + k] * f, 0); a.data[i * w + k] = a.type === 'BOOLEAN' ? (x > 1e-6 ? 1 : 0) : a.type === 'INT' ? Math.round(x) : x; } });
  }
  const data = out.attrs.get('position').data; for (const [i, v] of set) data.set(v, i * 3); if (!type.includes(BEZIER)) return out;
  const n = domainSize(out, 'POINT'); const [hl, hr] = ['handle_left', 'handle_right'].map((k) => out.attrs.get(k) ?? attrOf('POINT', 'VECTOR', data.slice())); const [tl, tr] = ['handle_type_left', 'handle_type_right'].map((k) => out.attrs.get(k) ?? attrOf('POINT', 'INT', new Int32Array(n), 'INT8'));
  for (const [i, side, v] of handles) (side ? hr : hl).data.set(v, i * 3);
  // Every stretch of every Bézier curve keeps its shape from here on, divided or not.
  spans(out, (a, b, c) => { if (type[c] !== BEZIER || b - a < 2) return; for (let i = a; i < b; i++) { if (i > a || cyc[c]) tl.data[i] = ALIGN; if (i < b - 1 || cyc[c]) tr.data[i] = ALIGN; } });
  return settleHandles(withAttrs(out, [['handle_left', hl], ['handle_right', hr], ['handle_type_left', tl], ['handle_type_right', tr]]));
}
export function switchDirection(part) {
  const any = picked(part, 'CURVE'); if (!has(any)) return null; const rows = []; spans(part, (a, b, c) => { const pts = rangeOf(a, b); rows.push({ c, pts: any[c] ? pts.reverse() : pts }); }); let out = rebuild(part, rows);
  for (const pair of [['handle_left', 'handle_right'], ['handle_type_left', 'handle_type_right'], SIDES]) {
    const [x, y] = pair.map((k) => out.attrs.get(k)); if (!x || !y || x.domain !== 'POINT') continue; const w = WIDTH[x.type]; const [p, q] = [x.data.slice(), y.data.slice()];
    spans(out, (a, b, c) => { if (any[c]) { p.set(y.data.subarray(a * w, b * w), a * w); q.set(x.data.subarray(a * w, b * w), a * w); } }); out = withAttrs(out, [[pair[0], { ...x, data: p }], [pair[1], { ...y, data: q }]]);
  }
  return out;
}
export function toggleCyclic(part) { const any = picked(part, 'CURVE'); if (!has(any)) return null; const cyc = cyclicOf(part); return settleHandles(withAttr(part, 'cyclic', attrOf('CURVE', 'BOOLEAN', Uint8Array.from(any, (x, c) => (Boolean(x) === Boolean(cyc[c]) ? 0 : 1))))); }
export function clearTilt(part) { const a = part.attrs.get('tilt'); const sel = picked(part); if (!a || !has(sel)) return null; return withAttr(part, 'tilt', { ...a, data: a.data.map((x, i) => (sel[i] ? 0 : x)) }); }
export function setHandles(part, kind) {
  const type = curveType(part); const n = domainSize(part, 'POINT'); const to = HANDLE_TYPES.indexOf(kind); let hit = false;
  const cols = ['handle_type_left', 'handle_type_right'].map((name, side) => { const data = Int32Array.from(part.attrs.get(name)?.data ?? new Int32Array(n)); const sel = sideOf(part, side); spans(part, (a, b, c) => { if (type[c] === BEZIER) for (let i = a; i < b; i++) if (sel[i]) { data[i] = to; hit = true; } }); return [name, attrOf('POINT', 'INT', data, 'INT8')]; });
  if (!hit) return type.includes(BEZIER) ? settleHandles(part) : null; const fresh = ['handle_left', 'handle_right'].filter((k) => !part.attrs.has(k)).map((k) => [k, attrOf('POINT', 'VECTOR', positions(part).slice())]); return settleHandles(withAttrs(part, [...cols, ...fresh]));
}
/** `handlesToo`: the handles of Bézier curves become points of their own when they turn into polygons. */
export function setCurveType(part, kind, handlesToo = false) {
  const to = CURVE_TYPES.indexOf(kind); const any = picked(part, 'CURVE'); if (!has(any)) return null; let from = part; const was = curveType(part); const open = any.map((x, c) => (x && was[c] === BEZIER ? 1 : 0));
  if (handlesToo && (to === POLY || to === CATMULL) && has(open)) {
    const rows = []; const set = []; const sources = ['handle_left', 'position', 'handle_right'].map((k) => part.attrs.get(k)?.data ?? positions(part)); let at = 0;
    spans(part, (a, b, c) => { if (!open[c]) { rows.push(whole(part, c)); at += b - a; return; } const pts = []; for (let i = a; i < b; i++) { pts.push(i, i, i); for (const d of sources) set.push([at++, d.subarray(i * 3, i * 3 + 3)]); } rows.push({ c, pts }); });
    from = rebuild(part, rows); const data = from.attrs.get('position').data; for (const [i, v] of set) data.set(v, i * 3);
  }
  if (to === BEZIER && has(open)) { // those that are Bézier curves already get their handles worked out again
    const put = settleHandles(part); from = withAttrs(part, ['handle_left', 'handle_right'].filter((k) => put.attrs.has(k) && part.attrs.has(k)).map((k) => { const data = part.attrs.get(k).data.slice(); spans(part, (a, b, c) => { if (open[c]) data.set(put.attrs.get(k).data.subarray(a * 3, b * 3), a * 3); }); return [k, { ...part.attrs.get(k), data }]; }));
  }
  if (to !== NURBS || handlesToo) return asKind(from, any, to);
  // The points themselves become the control points; an open curve still begins and ends on them.
  const n = curveCount(part); const cyc = cyclicOf(part); const col = (name, def, fresh) => attrOf('CURVE', 'INT', Int32Array.from({ length: n }, (_, c) => (any[c] && was[c] !== NURBS ? fresh(c) : part.attrs.get(name)?.data[c] ?? def)), 'INT8');
  return withAttrs(part, [['curve_type', col('curve_type', CATMULL, () => NURBS)], ['nurbs_order', col('nurbs_order', 4, () => 4)], ['knots_mode', col('knots_mode', 0, (c) => (cyc[c] ? 0 : 1))]]);
}
/** Moves what is selected by a matrix in the object's space, each as far as it is selected. A handle can go alone. */
export function moveSelected(part, matrix, weights = null) {
  const w = weights ?? weightsOf(part); const turn = (data, share) => { const out = data.slice(); for (let i = 0; i < share.length; i++) if (share[i]) out.set(lerp(at3(data, i), matPoint(matrix, at3(data, i)), share[i]), i * 3); return out; };
  const out = withAttr(part, 'position', { ...part.attrs.get('position'), data: turn(positions(part), w) }); if (!part.attrs.has('handle_left') || !hasBezier(part)) return out;
  const types = ['handle_type_left', 'handle_type_right'].map((k) => attrOf('POINT', 'INT', Int32Array.from(part.attrs.get(k)?.data ?? new Int32Array(w.length)), 'INT8'));
  const next = [0, 1].map((s) => {
    const sel = sideOf(part, s); const share = Float64Array.from(w, (x, i) => (x ? Number(x) : sel[i] ? 1 : 0));
    // A handle moved on its own is no longer worked out from its neighbours.
    for (let i = 0; i < w.length; i++) if (!w[i] && sel[i]) { for (const t of types) if (t.data[i] === AUTO) t.data[i] = ALIGN; if (types[s].data[i] === VECTOR) types[s].data[i] = 0; }
    const name = ['handle_left', 'handle_right'][s]; return [name, { ...part.attrs.get(name), data: turn(part.attrs.get(name).data, share) }];
  });
  return settleHandles(withAttrs(out, [...next, ['handle_type_left', types[0]], ['handle_type_right', types[1]]]));
}
/** The middle of what is selected, or null. */
export function middleOf(part) { const w = weightsOf(part); const p = positions(part); const c = [0, 0, 0]; let n = 0; for (let i = 0; i < w.length; i++) if (w[i]) { n++; for (let k = 0; k < 3; k++) c[k] += p[i * 3 + k]; } return n ? c.map((x) => x / n) : null; }
/** More curves beside those there are; only they are selected then. */
export function addCurves(part, more) {
  const domain = selectionDomain(part); const fresh = withSelection(more, ones(domainSize(more, domain)), domain); if (!curveCount(part)) return fresh;
  return settleHandles(joinParts([withSelection(part, new Uint8Array(domainSize(part, domain)), domain), fresh]));
}
const vectors = (l) => attrOf('POINT', 'VECTOR', Float64Array.from(l.flat())); const kindsAt = (n, kind) => attrOf('POINT', 'INT', new Int32Array(n).fill(kind), 'INT8'); const even = (n) => attrOf('POINT', 'VALUE', new Float64Array(n).fill(1));
export const bezierSegment = (r = 1) => newCurves([2], [-r, 0, 0, r, 0, 0], BEZIER, { attrs: [['handle_left', vectors([[-1.5 * r, -0.5 * r, 0], [0, 0, 0]])], ['handle_right', vectors([[-0.5 * r, 0.5 * r, 0], [2 * r, 0, 0]])], ['handle_type_left', kindsAt(2, ALIGN)], ['handle_type_right', kindsAt(2, ALIGN)], ['radius', even(2)]] });
export function bezierCircle(r = 1) { const k = 0.55213 * r; return newCurves([4], [-r, 0, 0, 0, r, 0, r, 0, 0, 0, -r, 0], BEZIER, { cyclic: [1], attrs: [['handle_left', vectors([[-r, -k, 0], [-k, r, 0], [r, k, 0], [k, -r, 0]])], ['handle_right', vectors([[-r, k, 0], [k, r, 0], [r, -k, 0], [-k, -r, 0]])], ['handle_type_left', kindsAt(4, AUTO)], ['handle_type_right', kindsAt(4, AUTO)], ['radius', even(4)]] }); }
