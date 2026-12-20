// Editing NURBS patches: the control points of a surface as a grid, row by row (U runs along a row).
// The first patch is the surface's own data (nurbs.js); further ones are in `data.more` in the same form. A patch with one row is a line.
// Per point, only when there is something to keep: sel, hide, radius, goal.
import { v3 } from './mesh.js';
import * as C from './curveedit.js';

const KEYS = ['pointsU', 'pointsV', 'points', 'orderU', 'orderV', 'cyclicU', 'cyclicV', 'resolutionU', 'resolutionV', 'endpointU', 'endpointV', 'bezierU', 'bezierV', 'smooth', 'trims', 'sel', 'hide', 'radius', 'goal', 'material'];
const pick = (o) => Object.fromEntries(KEYS.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
/** The patches of a surface, the first one a view of the data itself. */
export const patchesOf = (data) => [...(data.points?.length ? [pick(data)] : []), ...(data.more ?? [])];
export function storePatches(data, list) {
  const [first, ...more] = list; for (const k of KEYS) delete data[k];
  Object.assign(data, first ? pick(first) : { pointsU: 0, pointsV: 0, points: [] }); if (more.length) data.more = more; else delete data.more; return data;
}
const flip = { U: 'V', V: 'U' };
const copy = (p) => ({ ...p, co: [...p.co] });

/** A patch as { rows: [[{ co, sel, hide, r, g }]], …its settings }. */
function open(p) {
  const rows = []; for (let j = 0; j < p.pointsV; j++) rows.push(Array.from({ length: p.pointsU }, (_, i) => { const k = j * p.pointsU + i; const c = p.points[k]; return { co: [c[0], c[1], c[2], c[3] ?? 1], sel: p.sel?.[k] ?? 0, hide: p.hide?.[k] ?? 0, r: p.radius?.[k] ?? 1, g: p.goal?.[k] ?? 0.01 }; }));
  const rest = pick(p); for (const k of ['points', 'pointsU', 'pointsV', 'sel', 'hide', 'radius', 'goal']) delete rest[k]; return { rows, ...rest };
}
function close(g) {
  let { rows, ...rest } = g; if (rows.length > 1 && rows[0].length === 1) ({ rows, ...rest } = turn(g));
  const flat = rows.flat(); const out = { ...rest, pointsU: rows[0].length, pointsV: rows.length, points: flat.map((p) => p.co) };
  for (const k of 'UV') if (out[`order${k}`] !== undefined) out[`order${k}`] = Math.max(2, Math.min(out[`order${k}`], out[`points${k}`]));
  for (const [key, from, plain] of [['sel', 'sel', 0], ['hide', 'hide', 0], ['radius', 'r', 1], ['goal', 'g', 0.01]]) if (flat.some((p) => p[from] !== plain)) out[key] = flat.map((p) => p[from]);
  return out;
}
/** Rows become columns, with every setting of U and V exchanged. */
function turn(g) {
  const out = { rows: g.rows[0].map((_, i) => g.rows.map((row) => row[i])) };
  for (const [k, v] of Object.entries(g)) if (k !== 'rows') { const m = /^(order|cyclic|resolution|endpoint|bezier)([UV])$/.exec(k); out[m ? m[1] + flip[m[2]] : k] = v; } return out;
}
const on = (p) => p.sel && !p.hide;
const fullRows = (g) => g.rows.map((row) => row.every(on));
const anyOn = (g) => g.rows.some((row) => row.some(on));
/** Runs of neighbouring true flags as lists of indices. */
function runs(flags, wrap = false) { const out = []; flags.forEach((f, i) => { if (f) { if (i && flags[i - 1]) out.at(-1).push(i); else out.push([i]); } }); if (wrap && out.length > 1 && out[0][0] === 0 && out.at(-1).at(-1) === flags.length - 1) out[0] = [...out.pop(), ...out[0]]; return out; }
/** On a closed patch the run that holds the first line comes last. */
const lateFirst = (list, cyclic) => (cyclic && list.length > 1 && list[0].includes(0) ? [...list.slice(1), list[0]] : list);
const mark = (row, sel) => row.map((p) => ({ ...copy(p), sel }));
/** Runs `fn` on whichever way round has whole lines selected: the rows or, turned, the columns. */
function alongLines(g, fn, after = (x) => x) {
  if (fullRows(g).some(Boolean)) return fn(g); const t = turn(g); if (!fullRows(t).some(Boolean)) return null;
  const out = fn(t); return out && (Array.isArray(out) ? out.map((x) => after(turn(x))) : after(turn(out)));
}
/** Whether the selection is nothing but whole rows, or nothing but whole columns. */
const clean = (g) => g.rows.every((row) => row.every(on) || !row.some(on)); const wholeLines = (g) => clean(g) || clean(turn(g));
/** Whether every selected point lies on a row or a column that is selected from end to end. */
const onLines = (g) => { const full = fullRows(g); const cols = g.rows[0].map((_, i) => g.rows.every((row) => on(row[i]))); return g.rows.every((row, j) => row.every((p, i) => !on(p) || full[j] || cols[i])); };
/** Applies a change to every patch with a selection. `fn` gives a patch, a list of patches, or null to leave it as it is. */
function change(data, fn) {
  let hit = 0; const list = patchesOf(data).flatMap((p) => { const g = open(p); if (!anyOn(g)) return [p]; const out = fn(g); if (!out) return [p]; hit++; return (Array.isArray(out) ? out : [out]).map(close); });
  if (hit) storePatches(data, list); return hit;
}

// ─────────────── choosing
const select = (data, fn) => { const list = patchesOf(data); list.forEach((p, k) => { const g = open(p); fn(g, k); for (const row of g.rows) for (const q of row) if (q.hide) q.sel = 0; list[k] = close(g); }); storePatches(data, list); };
const each = (g, fn) => g.rows.forEach((row, j) => row.forEach((p, i) => fn(p, i, j)));
export const patchSelection = (data) => patchesOf(data).reduce((n, p) => n + (p.sel ?? []).filter((x, i) => x && !p.hide?.[i]).length, 0);
export function selectPatches(data, action = 'TOGGLE') { if (action === 'TOGGLE') action = patchSelection(data) ? 'DESELECT' : 'SELECT'; select(data, (g) => each(g, (p) => { p.sel = action === 'SELECT' ? 1 : action === 'DESELECT' ? 0 : p.sel ? 0 : 1; })); }
const beside = (g, was, i, j) => [was[j]?.[i - 1], was[j]?.[i + 1], was[j - 1]?.[i], was[j + 1]?.[i]].filter((x) => x !== undefined);
/** The very first point is not reached from the row after it. */
export function selectMorePatches(data) { select(data, (g) => { const was = g.rows.map((row) => row.map((p) => p.sel)); each(g, (p, i, j) => { if (!p.sel && (i || j ? beside(g, was, i, j).some(Boolean) : was[0][1])) p.sel = 1; }); }); }
export function selectLessPatches(data) { select(data, (g) => { const was = g.rows.map((row) => row.map((p) => p.sel)); each(g, (p, i, j) => { if (p.sel && !beside(g, was, i, j).every(Boolean)) p.sel = 0; }); }); }
export function selectLinkedPatches(data) { select(data, (g) => { if (anyOn(g)) each(g, (p) => { p.sel = 1; }); }); }
export function selectPatch(data, at, off = false) { select(data, (g, k) => { if (k === at) each(g, (p) => { p.sel = off ? 0 : 1; }); }); }
export function selectRandomPatches(data, { ratio = 0.5, off = false, next }) { select(data, (g) => each(g, (p) => { if (next() < ratio) p.sel = off ? 0 : 1; })); }
/** The row of the active point; once more gives the column through it. */
export function selectRow(data, active) {
  const p = active && patchesOf(data)[active.spline]; if (!p) return false; const [ai, aj] = [active.point % p.pointsU, Math.floor(active.point / p.pointsU)];
  select(data, (g, k) => { const rowNow = k === active.spline && g.rows[aj].every(on) && !g.rows.every((row) => row[ai].sel); each(g, (q, i, j) => { q.sel = k === active.spline && (rowNow ? i === ai : j === aj) ? 1 : 0; }); }); return true;
}
export function selectNthPatch(data, { skip = 1, nth = 1, offset = 0, active }) {
  const p = active && patchesOf(data)[active.spline]; if (!p) return false; const [ai, aj] = [active.point % p.pointsU, Math.floor(active.point / p.pointsU)]; const span = skip + nth;
  select(data, (g, k) => each(g, (q, i, j) => { const at = (((i - ai + (j - aj) + offset) % span) + span) % span; if (k !== active.spline || at < skip) q.sel = 0; })); return true;
}
/** The way the points run, taken as one list row after row; only the first row closes on itself. */
function turnsOf({ rows, cyclicU }) {
  const all = rows.flat(); const u = rows[0].length; const last = all.length - 1; const unit = (a, b) => v3.norm(v3.sub(all[b].co, all[a].co));
  return all.map((_, i) => { if (i === last && i !== u - 1) return [0, 0, 0]; const [p, q] = [i ? i - 1 : cyclicU ? u - 1 : 0, i === u - 1 ? (cyclicU ? 0 : i) : i + 1]; return v3.norm(v3.add(p === i ? [0, 0, 0] : unit(p, i), q === i ? [0, 0, 0] : unit(i, q))); });
}
function similarTurns(data, compare, threshold) {
  const turns = patchesOf(data).map((p) => turnsOf(open(p))); const wanted = patchesOf(data).flatMap((p, k) => { const now = turns[k]; return open(p).rows.flat().flatMap((q, i) => (on(q) ? [now[i]] : [])); });
  if (!wanted.length) return false; const like = C.turnedLike(wanted, compare, threshold); const list = patchesOf(data).map((p, k) => { const g = open(p); g.rows.flat().forEach((q, i) => { if (!q.hide && like(turns[k][i], false)) q.sel = 1; }); return close(g); });
  storePatches(data, list); return true;
}
export function selectSimilarPatches(data, { type = 'WEIGHT', compare = 'EQUAL', threshold = 0.1 }) {
  const key = { RADIUS: 'r', WEIGHT: 'g' }[type]; if (type === 'DIRECTION') return similarTurns(data, compare, threshold); if (!key) { if (!patchSelection(data)) return false; selectPatches(data, 'SELECT'); return true; }
  const wanted = patchesOf(data).flatMap((p) => open(p).rows.flat().filter(on).map((q) => q[key])); if (!wanted.length) return false; const like = C.likeValues(wanted, compare, threshold);
  select(data, (g) => each(g, (q) => { if (like(q[key])) q.sel = 1; })); return true;
}
export function hidePatches(data, unselected = false) { const list = patchesOf(data).map((p) => { const g = open(p); each(g, (q) => { if (Boolean(q.sel) !== unselected) { q.hide = 1; q.sel = 0; } }); return close(g); }); storePatches(data, list); }
export function revealPatches(data, select = true) { const list = patchesOf(data).map((p) => { const g = open(p); each(g, (q) => { if (q.hide) { q.hide = 0; q.sel = select ? 1 : 0; } }); return close(g); }); storePatches(data, list); }

// ─────────────── taking away and adding
const line = (g) => g.rows.length === 1;
/** Does something to a patch of one row as a NURBS spline. */
function asLine(g, fn) {
  const data = { splines: [C.writePoints({ kind: 'NURBS', points: [], cyclic: Boolean(g.cyclicU), order: g.orderU ?? 4 }, g.rows[0].map((p) => ({ ...copy(p), t: 0, h: null, ht: null })))] }; fn(data);
  return { ...g, rows: [C.readPoints(data.splines[0]).map(({ co, sel, hide, r, g: goal }) => ({ co: [...co], sel: sel ? 1 : 0, hide, r, g: goal }))] };
}
export function deletePatches(data) {
  return change(data, (g) => {
    if (g.rows.every((row) => row.every(on))) return [];
    if (line(g)) return { ...g, rows: [g.rows[0].filter((p) => !on(p))] };
    if (!wholeLines(g)) return null; return alongLines(g, (a) => { const gone = fullRows(a); return { ...a, rows: a.rows.filter((_, j) => !gone[j]) }; }, (x) => (strip(x) === x ? x : { ...strip(x), orderU: x.orderV, orderV: x.orderU }));
  });
}
/** Rows in groups once the stretches between two whole selected rows are taken out. */
function groups(g, full) {
  const n = g.rows.length; const wrap = g.cyclicV; const cut = (j) => full[j] && full[(j + 1) % n]; const gone = []; for (let j = 0; j < (wrap ? n : n - 1); j++) if (cut(j)) gone.push(j); if (!gone.length) return null;
  const out = []; const start = wrap ? (gone[0] + 1) % n : 0; let now = [start]; for (let k = 0; k < n - 1; k++) { const j = (start + k) % n; if (cut(j)) { out.push(now); now = []; } now.push((j + 1) % n); } out.push(now); return out;
}
export function deletePatchSegments(data) {
  return change(data, (g) => {
    if (g.rows.every((row) => row.every(on))) return [];
    if (!wholeLines(g)) return null; return alongLines(g, (a) => { const parts = groups(a, fullRows(a)); if (!parts) return null; if (parts[0].length === 1 && parts[0][0] === 0) parts.push(parts.shift()); const n = a.rows.length; return parts.filter((list) => list.length > 1 || (!a.cyclicV && (list[0] === 0 || list[0] === n - 1))).map((list) => ({ ...a, cyclicV: false, rows: list.map((j) => a.rows[j]) })); }, strip);
  });
}
/** A single column becomes a patch of one row. Its settings stay with the letters they had. */
const strip = (g) => (g.rows.length > 1 && g.rows[0].length === 1 ? { ...g, rows: [g.rows.map((row) => row[0])] } : g);
/** The selection as patches of their own, or null when there is none to make: the columns must have equally many points selected. A piece starts where
 *  the point above is not selected, is as wide as the selection runs on and as high as its first column does; a point alone makes none. */
function blocks(g) {
  const piece = (a, list) => ({ ...a, trims: undefined, cyclicV: Boolean(a.cyclicV) && list.length === a.rows.length, rows: list.map((j) => mark(a.rows[j], 1)) });
  if (line(g)) { const t = turn(g); return runs(fullRows(t), t.cyclicV).map((list) => turn(piece(t, list))); }
  for (const [a, back] of [[g, (x) => x], [turn(g), turn]]) { const full = fullRows(a); if (full.some(Boolean) && clean(a)) return lateFirst(runs(full, a.cyclicV), a.cyclicV).map((list) => strip(back(piece(a, list)))); }
  const [u, v] = [g.rows[0].length, g.rows.length]; const at = (i, j) => i < u && j < v && on(g.rows[j][i]); const sums = new Set(g.rows[0].map((_, i) => g.rows.filter((row) => on(row[i])).length).filter(Boolean));
  if (sums.size !== 1) return null; const out = [];
  for (let j = 0; j < v; j++) for (let i = 0; i < u; i++) {
    if (!at(i, j) || (j && at(i, j - 1))) continue; let [w, h] = [1, 1]; while (at(i + w, j)) w++; while (at(i, j + h)) h++;
    if (w * h > 1) out.push(strip({ ...g, trims: undefined, cyclicU: Boolean(g.cyclicU) && w === u, cyclicV: Boolean(g.cyclicV) && h === v, rows: g.rows.slice(j, j + h).map((row) => row.slice(i, i + w).map(copy)) })); i += w - 1;
  }
  return out;
}
/** Copies the selected blocks of each patch. Gives 0 when there is none to copy; where there were only points alone, the selection goes. */
export function duplicatePatches(data) {
  let lone = false; const made = []; const list = patchesOf(data).map(open); for (const g of list) if (anyOn(g)) { const b = blocks(g); if (b?.length) made.push(...b); else if (b) lone = true; }
  if (lone || made.length) storePatches(data, [...list.map((g) => ({ ...g, rows: g.rows.map((row) => mark(row, 0)) })), ...made].map(close)); return made.length;
}
export function extrudePatches(data) {
  const grow = (g, full = fullRows(g)) => {
    const n = g.rows.length; if (full.every(Boolean) && n > 1) return { ...g, rows: g.rows.map((row) => mark(row, 0)) }; const out = [];
    if (n === 1) out.push(mark(g.rows[0], 0), mark(g.rows[0], 1));
    else { const before = new Set(); const after = new Set(); for (const run of runs(full)) { const [a, b] = [run[0], run.at(-1)]; if (a > 0 || run.length > 1) before.add(a); if (b < n - 1 || run.length > 1) after.add(b); } g.rows.forEach((row, j) => { if (before.has(j)) out.push(mark(row, 0)); out.push(row); if (after.has(j)) out.push(mark(row, 0)); }); }
    return { ...g, rows: out, ...(n === 1 ? { orderV: Math.max(2, g.orderV ?? 2), cyclicV: false } : {}) };
  };
  return change(data, (g) => { if (line(g) && !fullRows(g)[0]) { const t = turn(g); return turn(grow(t)); } if (line(g)) return grow(g); if (!onLines(g)) return g; const rows = fullRows(g); const cols = fullRows(turn(g)); if (rows.every(Boolean) || !cols.some(Boolean)) return grow(g, rows); if (!rows.some(Boolean)) return turn(grow(turn(g), cols));
    // Both ways at once: what is copied in one direction stays selected where it lies on a line of the other.
    const old = new Set(g.rows.filter((_, j) => rows[j])); const tall = grow(g, rows); const tops = tall.rows.map((row) => old.has(row)); tall.rows.forEach((row) => row.forEach((p, i) => { p.sel = old.has(row) || cols[i] ? 1 : 0; }));
    const across = new Set(turn(tall).rows.flat()); const wide = turn(grow(turn(tall), cols)); wide.rows.forEach((row, j) => row.forEach((p) => { if (!across.has(p)) p.sel = tops[j] ? 1 : 0; })); return wide;
  });
}
/** Takes the selected rows or columns off as patches of their own. Gives { ok, out }: the taken ones, not yet stored when `keep` is false. */
export function cutPatches(data, keep = true) {
  let bad = false; const rest = []; const out = [];
  for (const p of patchesOf(data)) {
    const g = open(p); if (!anyOn(g)) { rest.push(g); continue; } if (g.rows.every((row) => row.every(on))) { out.push(g); continue; }
    let turned = false; let a = g; if (!fullRows(g).some(Boolean) || line(g)) { a = turn(g); turned = true; } const full = fullRows(a); const whole = a.rows.every((row, j) => full[j] || !row.some(on)); if (!whole || !full.some(Boolean)) { bad = true; rest.push({ ...g, rows: g.rows.map((row) => mark(row, 0)) }); continue; }
    const back = (x) => (turned ? turn(x) : x); for (const run of lateFirst(runs(full, a.cyclicV), a.cyclicV)) { const x = back({ ...a, trims: undefined, cyclicV: false, rows: run.map((j) => mark(a.rows[j], 1)) }); out.push(line(g) ? x : strip(x)); }
    const parts = groups(a, full); if (!parts) rest.push(back({ ...a, rows: a.rows.map((row) => mark(row, 0)) })); else for (const list of parts) if (list.length > 1) rest.push(back({ ...a, cyclicV: false, rows: list.map((j) => mark(a.rows[j], 0)) }));
  }
  if (bad && !out.length) return { ok: false, out: [] }; storePatches(data, [...rest, ...(keep ? out : [])].map(close)); return { ok: true, out: out.map(close) };
}
export function subdividePatches(data, cuts = 1) {
  // Places run from the one line to the next; radius and weight run the other way round.
  const mix = (a, b, t) => ({ co: a.co.map((x, k) => x + (b.co[k] - x) * t), sel: 1, hide: 0, r: b.r + (a.r - b.r) * t, g: b.g + (a.g - b.g) * t });
  const fill = (g) => { const full = fullRows(g); const out = []; g.rows.forEach((row, j) => { out.push(row); if (full[j] && full[j + 1]) for (let c = 1; c <= cuts; c++) out.push(row.map((p, i) => mix(p, g.rows[j + 1][i], c / (cuts + 1)))); }); return { ...g, rows: out }; };
  return change(data, (g) => { if (line(g)) return asLine(g, (d) => C.subdivide(d, cuts)); if (g.rows.every((row) => row.every(on))) return turn(fill(turn(fill(g)))); const full = fullRows(g); return full.some((f, j) => f && full[j + 1]) ? fill(g) : turn(fill(turn(g))); });
}
export function switchPatches(data) { return change(data, (g) => ({ ...g, rows: g.rows.map((row) => row.slice().reverse()) })); }
export function setPatchCyclic(data, along) { return change(data, (g) => ((k) => ({ ...g, [k]: !g[k] }))(`cyclic${line(g) ? 'U' : along}`)); }
export function setPatchValue(data, key, value) { return change(data, (g) => { each(g, (p) => { if (on(p)) p[key] = value; }); return g; }); }
/** Smoothing follows the first row of a patch as if it were a curve; the rows after it stay as they are. */
const firstRow = (g, fn) => ({ ...g, rows: [...asLine({ ...g, rows: [g.rows[0]] }, fn).rows, ...g.rows.slice(1)] });
export function smoothPatches(data) { return change(data, (g) => firstRow(g, (d) => C.smooth(d))); }
export function smoothPatchValue(data, key) { return change(data, (g) => firstRow(g, (d) => C.smoothValue(d, key, g.rows[1]?.[0][key]))); }
export function setPatchSmooth(data, smooth, whole = false) {
  const as = ({ smooth: _, ...rest }) => (smooth ? rest : { ...rest, smooth: false }); if (!whole) return change(data, as);
  const list = patchesOf(data); storePatches(data, list.map(as)); return list.length;
}

/** Joins the two patches that each have an edge selected. Gives an error word or null. */
export function joinPatches(data) {
  const list = patchesOf(data).map(open); const edges = []; let lines = list.filter((g) => anyOn(g) && line(g));
  if (lines.length > 1 && lines.every((g) => fullRows(g)[0])) {
    // Whole lines side by side become one surface, each in turn the nearest to the last.
    if (new Set(lines.map((g) => g.rows[0].length)).size > 1) return 'resolution';
    const first = lines[0]; const row = [first.rows[0]]; lines = lines.slice(1); const gap = (a, b) => a.reduce((s, p, i) => s + v3.dist(p.co, b[i].co), 0);
    while (lines.length) { let best = null; for (const g of lines) for (const r of [g.rows[0], g.rows[0].slice().reverse()]) for (const start of [true, false]) { const d = gap(start ? row[0] : row.at(-1), r); if (!best || d < best.d) best = { d, g, r, start }; } if (best.start) row.unshift(best.r); else row.push(best.r); lines.splice(lines.indexOf(best.g), 1); }
    const rest = list.filter((g) => !(anyOn(g) && line(g))); storePatches(data, [...rest, { ...first, rows: row, orderV: Math.min(4, row.length), cyclicV: false }].map(close)); return null;
  }
  for (const g of list) {
    if (!anyOn(g)) continue; const t = turn(g); const tries = [[g, g.cyclicV], [t, t.cyclicV]];
    let hit = null; for (const [a, round] of tries) { if (round || hit) continue; const full = fullRows(a); const n = full.length; const count = full.filter(Boolean).length; if (count === 1 && (full[0] || full[n - 1])) hit = { g, a, last: full[n - 1] }; } if (hit) edges.push(hit);
  }
  if (edges.length !== 2) return 'few'; const [x, y] = edges; if (x.a.rows[0].length !== y.a.rows[0].length) return 'resolution';
  const [first, second] = [y.last ? y.a.rows : y.a.rows.slice().reverse(), x.last ? x.a.rows.slice().reverse() : x.a.rows]; const gap = (a, b) => a.reduce((s, p, i) => s + v3.dist(p.co, b[i].co), 0);
  const rows = gap(first.at(-1), second[0]) <= gap(first.at(-1), second[0].slice().reverse()) ? second : second.map((row) => row.slice().reverse());
  const made = { ...x.a, trims: undefined, cyclicV: false, rows: [...first, ...rows] }; storePatches(data, [...list.filter((g) => g !== y.g).map((g) => (g === x.g ? made : g))].map(close)); return null;
}
/** Turns a selected line once round an axis: a surface of true circles. Places are in the object's own space. */
export function spinPatches(data, center, axis) {
  const n = v3.norm(axis); if (!v3.len(n)) return 0; const half = Math.SQRT1_2;
  const turned = (p, k) => {
    const d = v3.sub(p.co, center); const up = v3.mul(n, v3.dot(d, n)); const out = v3.sub(d, up); const side = v3.cross(n, out); const a = (k * Math.PI) / 4; const wide = k % 2 ? Math.SQRT2 : 1;
    return { ...copy(p), co: [...v3.add(center, v3.add(up, v3.add(v3.mul(out, Math.cos(a) * wide), v3.mul(side, Math.sin(a) * wide)))), p.co[3] * (k % 2 ? half : 1)], sel: k === 7 ? 1 : 0 };
  };
  return change(data, (g) => alongLines(g, (a) => { const at = fullRows(a).findIndex(Boolean); const row = a.rows[at]; const made = { ...a, trims: undefined, rows: Array.from({ length: 8 }, (_, k) => row.map((p) => turned(p, k))), orderV: 3, cyclicV: true, endpointU: a.endpointU ?? false, bezierU: a.bezierU ?? false, endpointV: true, bezierV: true }; return line(a) ? made : [{ ...a, rows: a.rows.map((r) => mark(r, 0)) }, made]; }));
}
/** A new control point: the selected end of a line grows, nothing selected starts a line. */
export function addPatchPoint(data, at) {
  const list = patchesOf(data).map(open); const held = list.filter((g) => anyOn(g) && line(g));
  if (!patchSelection(data)) { storePatches(data, [...list, { orderU: 4, orderV: 4, cyclicU: false, cyclicV: false, resolutionU: 4, resolutionV: 4, endpointU: false, endpointV: false, rows: [[{ co: [...at, 1], sel: 1, hide: 0, r: 1, g: 0.01 }]] }].map(close)); return true; }
  if (held.length !== 1) return false; const row = held[0].rows[0]; const end = on(row.at(-1)) ? 1 : on(row[0]) ? -1 : 0; if (!end || row.filter(on).length !== 1) return false;
  const from = end > 0 ? row.at(-1) : row[0]; from.sel = 0; const made = { ...copy(from), co: [...at, from.co[3]], sel: 1 }; if (end > 0) row.push(made); else row.unshift(made); storePatches(data, list.map(close)); return true;
}

// ─────────────── ready-made ones
const h = Math.SQRT1_2; const RING = [[0, -1, 1], [1, -1, h], [1, 0, 1], [1, 1, h], [0, 1, 1], [-1, 1, h], [-1, 0, 1], [-1, -1, h]];
/** CIRCLE and CURVE are lines, the others surfaces of true circles. They wind so that their faces look outward. */
export function patchPrimitive(kind, radius = 1) {
  const base = (nu, nv, fn, more) => { const points = []; for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const p = fn(i, j); points.push([p[0] * radius, p[1] * radius, p[2] * radius, p[3]]); } return { pointsU: nu, pointsV: nv, points, orderU: Math.min(4, nu), orderV: Math.min(4, Math.max(1, nv)), cyclicU: false, cyclicV: false, resolutionU: 4, resolutionV: 4, endpointU: false, endpointV: false, bezierU: false, bezierV: false, ...more }; };
  const round = (k) => ({ [`order${k}`]: 3, [`cyclic${k}`]: true, [`endpoint${k}`]: true, [`bezier${k}`]: true });
  if (kind === 'CIRCLE') return base(8, 1, (i) => [RING[i][0], RING[i][1], 0, RING[i][2]], round('U'));
  if (kind === 'CURVE') return base(4, 1, (i) => [[-1.5, 0, 0, 1], [-1, 1, 0, 1], [1, 1, 0, 1], [1.5, 0, 0, 1]][i]);
  if (kind === 'CYLINDER') return base(8, 2, (i, j) => [RING[i][0], RING[i][1], j * 2 - 1, RING[i][2]], round('U'));
  if (kind === 'SPHERE') return base(8, 5, (i, j) => { const [r, z, w] = [[0, -1, 1], [1, -1, h], [1, 0, 1], [1, 1, h], [0, 1, 1]][j]; return [RING[i][0] * r, RING[i][1] * r, z, RING[i][2] * w]; }, { ...round('U'), orderV: 3, endpointV: true, bezierV: true });
  if (kind === 'TORUS') return base(8, 8, (i, j) => { const r = 0.75 + RING[j][0] * 0.25; return [RING[i][0] * r, RING[i][1] * r, RING[j][1] * 0.25, RING[i][2] * RING[j][2]]; }, { ...round('U'), ...round('V') });
  return base(4, 4, (i, j) => [i - 1.5, j - 1.5, i % 3 && j % 3 ? 1 : 0, 1]);
}
