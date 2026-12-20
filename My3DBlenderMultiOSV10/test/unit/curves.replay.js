// Plays edits of curves, hair curves, lattices and texts whose results were measured in Blender 4.5 (curves.data.js): each player returns what differs.
import * as Curves from '../../src/core/curveedit.js';
import * as Hair from '../../src/core/haircurves.js';
import * as Patch from '../../src/core/patchedit.js';
import * as Text from '../../src/core/textedit.js';
import { addObject, createDocument } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';

const near = (a, b, e) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => near(x, b[i], e)) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= e * Math.max(1, Math.abs(b)) : a === b);

const L = (d) => d.splines;
const CURVE = {
  decimate: (d, p) => Curves.decimate(d, p.ratio), cyclic_toggle: (d) => Curves.setCyclic(d), de_select_first: (d) => Curves.selectEnd(L(d), false), de_select_last: (d) => Curves.selectEnd(L(d), true), delete: (d, p) => (p.type === 'SEGMENT' ? Curves.deleteSegments(d) : Curves.deletePoints(d)), dissolve_verts: (d) => Curves.dissolvePoints(d),
  duplicate: (d) => Curves.duplicate(d), extrude: (d) => Curves.extrude(d), handle_type_set: (d, p) => Curves.setHandleType(d, p.type), hide: (d, p) => Curves.hidePoints(L(d), p.unselected), reveal: (d, p) => Curves.revealPoints(L(d), p.select ?? true), make_segment: (d) => Curves.makeSegment(d),
  normals_make_consistent: (d, p) => Curves.straightenHandles(d, p.calc_length), radius_set: (d, p) => Curves.setPointValue(d, 'r', p.radius), spline_weight_set: (d, p) => Curves.setPointValue(d, 'g', p.weight), tilt_clear: (d) => Curves.setPointValue(d, 't', 0), select_all: (d, p) => Curves.selectAll(L(d), p.action),
  select_less: (d) => Curves.selectLess(L(d)), select_more: (d) => Curves.selectMore(L(d)), select_next: (d) => Curves.selectAlong(L(d), 1), select_previous: (d) => Curves.selectAlong(L(d), -1), select_linked: (d) => Curves.selectLinked(L(d)), separate: (d) => { d.other = Curves.takeSelected(d); }, split: (d) => Curves.split(d),
  shade_flat: (d) => Curves.setSmooth(d, false), shade_smooth: (d) => Curves.setSmooth(d, true), smooth: (d) => Curves.smooth(d), smooth_radius: (d) => Curves.smoothValue(d, 'r'), smooth_tilt: (d) => Curves.smoothValue(d, 't'), smooth_weight: (d) => Curves.smoothValue(d, 'g'),
  spline_type_set: (d, p) => Curves.setSplineType(d, p.type, p.use_handles), subdivide: (d, p) => Curves.subdivide(d, p.number_cuts), switch_direction: (d) => Curves.switchDirection(d), vertex_add: (d, p) => Curves.addPoint(d, p.location),
};
const KIND = (h) => (h === 'AUTO_CLAMPED' ? 'AUTO' : h);
function splineOf(s) {
  const out = { kind: s.type, points: s.co.map((c) => [...c]), cyclic: Boolean(s.cyclic), order: s.order ?? 4 };
  if (s.h) { out.handles = s.h.map((h) => h.map((x) => [...x])); out.handleTypes = s.co.map((_, i) => (s.ht?.[i] ?? ['FREE', 'FREE']).map(KIND)); }
  for (const k of ['sel', 'radius', 'tilt', 'goal', 'hide']) if (s[k]) out[k] = [...s[k]]; if (out.goal) out.goal = out.goal.map((x) => Math.max(0.01, x)); return out;
}
function splineDiff(s, w) {
  const pts = Curves.readPoints(s); const bad = []; if (s.kind !== w.type) bad.push('kind'); if (Boolean(s.cyclic) !== w.cyclic) bad.push('cyclic'); if (pts.length !== w.co.length) return [...bad, `${pts.length} points, not ${w.co.length}`];
  const place = (c) => (s.kind === 'BEZIER' ? c.slice(0, 3) : [...c.slice(0, 3), c[3] ?? 1]); const same = (name, a, b) => { if (!near(a, b, 2e-4)) bad.push(name); };
  same('places', pts.map((p) => place(p.co)), w.co.map(place)); same('selection', pts.map((p) => p.sel), w.sel); if (w.h) same('handles', pts.map((p) => p.h), w.h); if (w.ht) same('handle types', pts.map((p) => p.ht), w.ht.map((x) => x.map(KIND)));
  same('radius', pts.map((p) => p.r), w.radius); same('tilt', pts.map((p) => p.t), w.tilt); same('weight', pts.map((p) => p.g), w.goal); if ((s.smooth !== false) !== w.smooth) bad.push('smooth'); return bad;
}
export function playCurve({ op, p, before, after }) {
  if (!CURVE[op]) return ['unknown']; const data = { splines: before.map(splineOf) }; if (op === 'handle_type_set') data.splines.forEach(Curves.settleSpline); CURVE[op](data, p);
  const got = [...data.splines, ...(data.other ?? [])]; const left = [...after]; const bad = [];
  for (const s of got) { let best = null; left.forEach((w, j) => { const d = splineDiff(s, w); if (!best || d.length < best.d.length) best = { d, j }; }); if (!best) { bad.push('one too many'); continue; } left.splice(best.j, 1); bad.push(...best.d); }
  return left.length ? [...bad, `${left.length} missing`] : bad;
}

const HAIR = {
  select_all: (p, k) => Hair.selectAll(p, k.action), select_ends: (p, k) => Hair.selectEnds(p, k.amount_start, k.amount_end), select_more: Hair.selectMore, select_less: Hair.selectLess, select_linked: Hair.selectLinked, cyclic_toggle: Hair.toggleCyclic, delete: Hair.removeSelected, duplicate: Hair.duplicate, extrude: Hair.extrude, split: Hair.split, separate: Hair.separate,
  subdivide: (p, k) => Hair.subdivide(p, k.number_cuts), switch_direction: Hair.switchDirection, tilt_clear: Hair.clearTilt, handle_type_set: (p, k) => Hair.setHandles(p, k.type), set_selection_domain: (p, k) => Hair.setDomain(p, k.domain), curve_type_set: (p, k) => Hair.setCurveType(p, k.type, k.use_handles),
};
const PLAIN = { cyclic: 0, resolution: 12, curve_type: 0, radius: 0.01, tilt: 0, nurbs_weight: 1, nurbs_order: 4, knots_mode: 0, handle_type_left: 0, handle_type_right: 0 };
function hairDiff(d, w, quiet = false) {
  if (w.sizes && String(d.sizes) !== String(w.sizes)) return [`sizes ${d.sizes}, not ${w.sizes}`]; const bad = []; const types = w.attributes.curve_type?.values; const curveOf = w.sizes?.flatMap((n, c) => Array(n).fill(c)); const typeAt = (i) => types?.[curveOf?.[i]] ?? 0;
  for (const name of new Set([...Object.keys(d.attributes), ...Object.keys(w.attributes)])) {
    if (name === '.select_vert') continue; const [a, b] = [d.attributes[name], w.attributes[name]]; const n = (a ?? b).values.length;
    if (name.startsWith('.sel')) { if (!quiet && ((a && b && a.domain !== b.domain) || Array.from({ length: n }, (_, i) => Boolean(a ? a.values[i] : 1) !== Boolean(b ? b.values[i] : 1)).some(Boolean))) bad.push(name); continue; }
    for (let i = 0; i < n; i++) {
      if ((name.startsWith('handle') && typeAt(i) !== 2) || (name === 'nurbs_weight' && typeAt(i) !== 3) || ((name === 'nurbs_order' || name === 'knots_mode') && types?.[i] !== 3)) continue;
      const num = (x) => (Array.isArray(x) ? x : Number(x)); if (!near(num(a ? a.values[i] : PLAIN[name]), num(b ? b.values[i] : PLAIN[name]), 2e-3)) { bad.push(`${name}[${i}]`); break; }
    }
  }
  return bad;
}
export function playHair({ type, op, p, before, after, others }) {
  if (!HAIR[op]) return ['unknown']; const result = HAIR[op](Hair.partOfData(type, before), p); if (!result) return hairDiff(before, after);
  return op === 'separate' ? [...hairDiff(Hair.dataOfPart(result.rest), after), ...hairDiff(Hair.dataOfPart(result.taken), others[0], true)] : hairDiff(Hair.dataOfPart(result), after);
}

export function playLattice({ op, p, size, rest, co, sel, after }) {
  const doc = createDocument(); const lattice = addObject(doc, { type: 'LATTICE', name: 'L', data: { res: size, rest, points: co, sel } }); Object.assign(doc, { activeId: lattice.id, selected: [lattice.id], mode: 'EDIT' }); run({ doc }, `lattice.${op}`, p);
  return [...(near(lattice.data.points, after.co, 2e-4) ? [] : ['places']), ...(after.sel.every((x, i) => Boolean(x) === Boolean(lattice.data.sel?.[i])) ? [] : ['selection'])];
}

/** Types and moves in a text, then puts a bar where the caret is. */
export function playText({ body, pos, ops, after, looks }) {
  const d = { body, caret: pos }; let clip = null;
  const does = { move: (p) => Text.moveCaret(d, p.type), move_select: (p) => Text.moveCaret(d, p.type, { select: true }), delete: (p) => Text.deleteText(d, p.type), select_word: () => Text.selectWord(d), select_all: () => Text.selectAllText(d), change_character: (p) => Text.changeCharacter(d, p.delta), change_spacing: (p) => Text.changeSpacing(d, p.delta), line_break: () => Text.insertText(d, '\n'), text_insert: (p) => Text.insertText(d, p.text), case_toggle: () => Text.setCase(d, 'TOGGLE'), case_set: (p) => Text.setCase(d, p.case), style_toggle: (p) => Text.setStyle(d, p.style), style_set: (p) => Text.setStyle(d, p.style, !(p.clear ?? false)), text_copy: () => { clip = Text.copyText(d); }, text_cut: () => { clip = Text.copyText(d); if (clip) Text.deleteText(d, 'SELECTION'); }, text_paste: () => clip && Text.insertText(d, clip.text, clip.looks) };
  for (const [id, p] of ops) { if (!does[id]) return ['unknown']; does[id](p); } if (looks === undefined) Text.insertText(d, '|');
  const shown = Array.from(d.body, (_, i) => { const c = d.chars?.[i] ?? {}; return (c.b ? 'b' : '') + (c.i ? 'i' : '') + (c.u ? 'u' : '') + (c.s ? 's' : '') + (c.kern ? c.kern : ''); }).join(',');
  return [...(d.body === after ? [] : [`"${d.body}", not "${after}"`]), ...(looks === undefined || looks === shown ? [] : [`looks ${shown}, not ${looks}`])];
}

// ─────────────── surfaces: patches { u, v, cyclic [u, v], order [u, v], co, sel, hide, radius, goal }
const separatePatches = (d) => { const r = Patch.cutPatches(d, false); if (r.ok) Patch.storePatches(d, [...Patch.patchesOf(d), ...r.out]); };
const PATCH = {
  delete: (d, p) => (p.type === 'VERT' ? Patch.deletePatches(d) : Patch.deletePatchSegments(d)), duplicate: (d) => Patch.duplicatePatches(d), extrude: (d) => Patch.extrudePatches(d), subdivide: (d, p) => Patch.subdividePatches(d, p.number_cuts), split: (d) => Patch.cutPatches(d), separate: separatePatches,
  switch_direction: (d) => Patch.switchPatches(d), cyclic_toggle: (d, p) => Patch.setPatchCyclic(d, p.direction.at(-1)), select_more: (d) => Patch.selectMorePatches(d), select_less: (d) => Patch.selectLessPatches(d), select_linked: (d) => Patch.selectLinkedPatches(d), select_all: (d, p) => Patch.selectPatches(d, p.action),
  select_similar: (d, p) => Patch.selectSimilarPatches(d, p), smooth: (d) => Patch.smoothPatches(d), smooth_radius: (d) => Patch.smoothPatchValue(d, 'r'), smooth_weight: (d) => Patch.smoothPatchValue(d, 'g'), make_segment: (d) => Patch.joinPatches(d),
};
const gridOf = (s) => ({ pointsU: s.u, pointsV: s.v, points: s.co, cyclicU: s.cyclic[0], cyclicV: s.cyclic[1], orderU: s.order[0], orderV: s.order[1], sel: s.sel, hide: s.hide, radius: s.radius, goal: s.goal });
export function playPatch({ op, p, before, after }) {
  if (!PATCH[op]) return ['unknown']; const data = Patch.storePatches({}, before.map(gridOf)); PATCH[op](data, p); const got = Patch.patchesOf(data); if (got.length !== after.length) return [`${got.length} patches, not ${after.length}`];
  return got.flatMap((g, k) => {
    const w = after[k]; if (g.pointsU !== w.u || g.pointsV !== w.v) return [`${g.pointsU} × ${g.pointsV}, not ${w.u} × ${w.v}`]; const all = (x) => w.co.map(() => x); const bad = []; const same = (name, a, b) => { if (!near(a, b, 1e-4)) bad.push(name); };
    same('places', g.points, w.co); same('selection', g.sel ?? all(0), w.sel); same('hidden', g.hide ?? all(0), w.hide); same('radius', g.radius ?? all(1), w.radius); same('weight', g.goal ?? all(0.01), w.goal); same('closed', [!!g.cyclicU, !!g.cyclicV], w.cyclic);
    if (g.pointsU > 1) same('order U', g.orderU, w.order[0]); if (g.pointsV > 1) same('order V', g.orderV, w.order[1]); return bad;
  });
}

// ─────────────── metaballs: which of six elements are selected and hidden; afterwards in the order they stand
const ELEMENTS = [['BALL', 1, 2, 0], ['BALL', 1.05, 2.3, 0], ['CUBE', 2, 2, 0.5], ['PLANE', 1.2, 4, 0.55], ['BALL', 3, 2.05, 1.5], ['ELLIPSOID', 2.1, 9, 0]];
export function playMeta({ sel, hide, ops, after }) {
  const doc = createDocument(); const elements = ELEMENTS.map(([kind, radius, stiffness, a], i) => ({ kind, co: [i * 2, 0, 0], radius, stiffness, rotation: [0, 0, Math.sin(a / 2), Math.cos(a / 2)], ...(sel.includes(i) ? { sel: 1 } : {}), ...(hide.includes(i) ? { hide: 1 } : {}) }));
  const o = addObject(doc, { type: 'META', name: 'M', data: { elements, threshold: 0.6 } }); Object.assign(doc, { activeId: o.id, selected: [o.id], mode: 'EDIT' }); for (const [op, p] of ops) { try { run({ doc }, `mball.${op}`, { ...p }); } catch { /* nothing to do it on */ } }
  const got = o.data.elements.map((e) => `${e.co[0] / 2}${e.sel ? '*' : ''}${e.hide ? 'h' : ''}`).join(' '); return got === after ? [] : [`${got}, not ${after}`];
}
