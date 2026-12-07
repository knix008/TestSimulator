// The last Sketcher tools, on the plain sketch data (no DOM): malformed and partially redundant constraints, the
// horizontal and vertical axes as selectable (fixed) helper lines, internal alignment geometry switched on and off
// (ellipse axes and foci, B-spline pole circles), what the B-spline information overlay draws (degree, knots with
// their multiplicities, pole weights) and copying elements with their constraints from one sketch into another.
import { byId, ORIGIN, POINT_KEYS, DIMENSIONS, newSketchId, pointsOf, removeEntities, analyse, cloneSketch, addConstraint } from './sketch.js';
import { diagnoseSketch } from './sketch-diagnose.js';
import { addInternalAlignment, hsplineOf } from './sketch-parity.js';
import { evaluateRational, knotList } from './bspline.js';

const CURVES_WITH_CENTRE = ['circle', 'arc', 'ellipse', 'ellipseArc'];
const ROUND = ['circle', 'arc'];
/** What each kind of constraint needs its references to be (a missing rule: only that they exist). */
const NEEDS = {
  radius: { a: ROUND }, diameter: { a: ROUND }, arcLength: { a: ['arc'] },
  angle: { a: ['line'], b: ['line'] },
  parallel: { a: ['line'], b: ['line'] }, perpendicular: { a: ['line'], b: ['line'] }, collinear: { a: ['line'], b: ['line'] },
  concentric: { a: CURVES_WITH_CENTRE, b: CURVES_WITH_CENTRE }, coradial: { a: ROUND, b: ROUND },
  pointOnLine: { a: ['point'], b: ['line'] }, pointOnCircle: { a: ['point'], b: [...CURVES_WITH_CENTRE, 'spline', 'conic'] },
  midpoint: { a: ['point'], b: ['line', 'arc'] },
  internalAlignment: { b: ['ellipse', 'ellipseArc', 'spline'] },
};
const TWO = new Set(['parallel', 'perpendicular', 'tangent', 'equal', 'concentric', 'coincident', 'collinear', 'coradial', 'merge', 'equalCurvature', 'smooth', 'angle']);

/** Why a constraint is malformed (a reference that is gone, of the wrong kind, the same twice, a bad value), or null. */
export function malformedReason(sketch, c) {
  if (!c.a) return 'no reference';
  for (const k of ['a', 'b', 'c']) if (c[k] && c[k] !== ORIGIN && !byId(sketch, c[k])) return `${k} is missing`;
  const need = NEEDS[c.type];
  if (need) for (const k of ['a', 'b']) { const e = c[k] ? byId(sketch, c[k]) : null; if (need[k] && e && !need[k].includes(e.type)) return `${k} is a ${e.type}`; }
  if (TWO.has(c.type) && c.b && c.a === c.b) return 'the same element twice';
  if (TWO.has(c.type) && !c.b) return 'a second element is missing';
  if (c.type === 'fix' && !(Number.isFinite(c.x) && Number.isFinite(c.y))) return 'no place to fix at';
  if (DIMENSIONS.includes(c.type)) {
    if (!Number.isFinite(Number(c.value))) return 'no value';
    if ((c.type === 'radius' || c.type === 'diameter') && !(Number(c.value) > 0)) return 'not above zero';
  }
  return null;
}
/** The constraints whose references are gone or of the wrong kind (they can only be deleted). */
export const malformedConstraints = (sketch) => sketch.constraints.filter((c) => malformedReason(sketch, c)).map((c) => c.id);

/**
 * Partially redundant constraints: part of what they say is already said by others (taking one away lowers the
 * redundancy but frees the sketch too), unlike fully redundant ones (taking one away changes nothing else).
 */
export function partiallyRedundantConstraints(sketch) {
  const a = analyse(sketch);
  const red = Number(a.redundant) || 0;
  if (!red) return [];
  const full = new Set(diagnoseSketch(sketch).redundant);
  const out = [];
  for (const c of sketch.constraints) {
    if (c.driven || c.suppressed || full.has(c.id)) continue;
    const t = cloneSketch(sketch);
    t.constraints = t.constraints.filter((k) => k.id !== c.id);
    const r = analyse(t);
    if ((Number(r.redundant) || 0) < red && r.dof > a.dof) out.push(c.id);
  }
  return out;
}

// ───────────────────────── the axes as elements

export const AXIS_IDS = { h: 'HAxis', v: 'VAxis' };
/**
 * The sketch's horizontal ('h') or vertical ('v') axis as a fixed construction line through the origin (made the
 * first time it is asked for, long enough to cover the sketch), so it can be selected and constrained against.
 */
export function ensureAxis(sketch, which) {
  const id = AXIS_IDS[which];
  const have = byId(sketch, id);
  let L = 50;
  for (const e of sketch.entities) if (e.type === 'point' && !e.axisPoint) L = Math.max(L, Math.abs(e.x) * 1.25, Math.abs(e.y) * 1.25);
  const ends = which === 'h' ? [[-L, 0], [L, 0]] : [[0, -L], [0, L]];
  if (have) return have;
  const pts = ends.map(([x, y], i) => { const p = { id: `${id}${i + 1}`, type: 'point', x, y, fixed: true, construction: true, axisPoint: true }; sketch.entities.push(p); return p.id; });
  const line = { id, type: 'line', p1: pts[0], p2: pts[1], construction: true, external: true, fixed: true, axis: which };
  sketch.entities.push(line);
  return line;
}

// ───────────────────────── internal alignment geometry on and off

/** The helper elements and constraints tied to a curve by internal alignment. */
export function alignmentOf(sketch, id) {
  const cs = sketch.constraints.filter((c) => c.type === 'internalAlignment' && c.b === id);
  return { constraints: cs.map((c) => c.id), elements: cs.map((c) => c.a) };
}

/** A B-spline's pole circles: one construction circle centred on each control point (its size shows the weight). */
export function addPoleCircles(sketch, id) {
  const e = byId(sketch, id);
  if (e?.type !== 'spline') return [];
  const poles = [...new Set(e.pts)];
  let lo = [Infinity, Infinity]; let hi = [-Infinity, -Infinity];
  for (const p of poles.map((q) => byId(sketch, q))) { lo = [Math.min(lo[0], p.x), Math.min(lo[1], p.y)]; hi = [Math.max(hi[0], p.x), Math.max(hi[1], p.y)]; }
  const r = Math.max(0.2, Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) / 20);
  return poles.map((pole, index) => {
    const circle = { id: newSketchId('c'), type: 'circle', c: pole, r, construction: true, fixedRadius: true };
    sketch.entities.push(circle);
    addConstraint(sketch, { type: 'internalAlignment', a: circle.id, b: id, role: 'pole', index });
    return circle;
  });
}

/**
 * Restore internal alignment geometry, as a switch: a curve that has its helpers (ellipse axes and foci, B-spline
 * pole circles) loses them, one without gets them. → { added } or { removed } (element counts).
 */
export function toggleInternalAlignment(sketch, id) {
  const e = byId(sketch, id);
  if (!e) return null;
  const have = alignmentOf(sketch, id);
  if (have.elements.length) {
    sketch.constraints = sketch.constraints.filter((c) => !have.constraints.includes(c.id));
    // The helpers go, but never a B-spline's own control points (the pole circles' centres).
    const keep = new Set(pointsOf(e));
    const gone = have.elements.filter((x) => !keep.has(x));
    for (const x of gone) { const h = byId(sketch, x); if (h?.type === 'point') h.standalone = false; }
    removeEntities(sketch, gone);
    return { removed: have.elements.length };
  }
  if (['ellipse', 'ellipseArc'].includes(e.type)) { addInternalAlignment(sketch, id); return { added: 4 }; }
  if (e.type === 'spline') return { added: addPoleCircles(sketch, id).length };
  return null;
}

// ───────────────────────── B-spline information on the canvas

/**
 * What the B-spline information overlay shows for a spline: its degree (and where to write it), its distinct knots
 * with their multiplicities (and the curve points at them), and every pole with its weight (Set pole weight).
 */
export function bsplineOverlay(sketch, e) {
  const s = hsplineOf(sketch, e);
  const evaluate = evaluateRational;
  const knots = knotList(s.knots);
  const u0 = s.knots[s.degree]; const u1 = s.knots[s.knots.length - s.degree - 1];
  const mid = evaluate(s, (u0 + u1) / 2);
  return {
    degree: s.degree,
    degreeAt: mid,
    knots: knots.filter((k) => k.u >= u0 - 1e-9 && k.u <= u1 + 1e-9).map((k) => ({ u: k.u, m: k.m, at: evaluate(s, Math.min(u1, Math.max(u0, k.u))) })),
    poles: s.ctrl.map((q, i) => ({ index: i, at: [q[0] / q[2], q[1] / q[2]], weight: Number(q[2].toPrecision(12)) })),
  };
}

// ───────────────────────── copy between sketches

/**
 * The selected elements with every point they use and the constraints among them (a clipboard copy). Constraints
 * on the origin keep it (it is in every sketch). The origin itself and the axes are never copied.
 */
export function copyElements(sketch, ids) {
  const want = new Set();
  for (const id of ids) {
    const e = byId(sketch, id);
    if (!e || id === ORIGIN || e.axis || e.axisPoint) continue;
    want.add(id);
    for (const p of pointsOf(e)) if (p !== ORIGIN) want.add(p);
  }
  const entities = sketch.entities.filter((e) => want.has(e.id)).map((e) => JSON.parse(JSON.stringify(e)));
  const inside = (x) => !x || want.has(x) || x === ORIGIN;
  const constraints = sketch.constraints.filter((c) => [c.a, c.b, c.c].every(inside) && [c.a, c.b, c.c].some((x) => x && want.has(x))).map((c) => JSON.parse(JSON.stringify(c)));
  return { kind: 'sketch-elements', entities, constraints };
}

/** Pastes copied elements into a sketch (new ids, moved by dx, dy; external ones become plain). → the new ids. */
export function pasteElements(sketch, clip, { dx = 0, dy = 0 } = {}) {
  if (!clip?.entities?.length) return [];
  const map = new Map([[ORIGIN, ORIGIN]]);
  for (const e of clip.entities) map.set(e.id, newSketchId(e.type === 'point' ? 'p' : e.type[0]));
  const ren = (id) => map.get(id) ?? id;
  const added = [];
  for (const src of clip.entities) {
    const e = JSON.parse(JSON.stringify(src));
    e.id = ren(e.id);
    for (const k of POINT_KEYS) if (e[k]) e[k] = ren(e[k]);
    if (Array.isArray(e.pts)) e.pts = e.pts.map(ren);
    if (e.type === 'point') { e.x += dx; e.y += dy; }
    delete e.external; delete e.layer;
    if (src.external) { delete e.fixed; }
    sketch.entities.push(e);
    added.push(e.id);
  }
  for (const src of clip.constraints ?? []) {
    if (src.type === 'internalAlignment' && !map.has(src.b)) continue;
    const c = JSON.parse(JSON.stringify(src));
    c.id = newSketchId('k');
    for (const k of ['a', 'b', 'c']) if (c[k]) c[k] = ren(c[k]);
    if (c.pts) c.pts = Object.fromEntries(Object.entries(c.pts).map(([k, v]) => [ren(k), [v[0] + dx, v[1] + dy]]));
    // Distances to the origin, fixes and blocks would pin the copy where the original was: only shape constraints come along with an offset.
    if ((dx || dy) && (c.type === 'fix' || c.type === 'block' || [c.a, c.b, c.c].includes(ORIGIN))) continue;
    sketch.constraints.push(c);
  }
  return added;
}

/** Whether a text is a copied set of sketch elements (from the system clipboard). */
export function parseElements(text) {
  try { const v = JSON.parse(text); return v?.kind === 'sketch-elements' && Array.isArray(v.entities) ? v : null; } catch { return null; }
}
