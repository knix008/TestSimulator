// Macro recording of sketch edits: what the user drew and constrained in the sketcher between entering and
// leaving a sketch, as script lines — sketch.addGeometry(...) and sketch.addConstraint(...) in Python
// (Sketcher API) and in JavaScript (app.sketch(name)). The lines are checked before they are kept: they are
// replayed on a copy of the sketch as it was, and must give the same geometry (positions, construction) and
// the same degrees of freedom. Edits the lines cannot say (deleted or trimmed curves, splines, text, a dragged
// point, relations scripts do not have) are recorded as the sketch's whole geometry instead.
import { cloneSketch, solveSketch, analyse, byId, ORIGIN } from '../cad/sketch.js';
import { geometryList, addSketchGeometry, sketchConstraint } from './host.js';
import { pyLiteral } from './record.js';

const DEG = Math.PI / 180;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? `${Math.round(n * 1e9) / 1e9}` : '0'; };
const str = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Script geometry ({ type, p1, p2 | center, radius, a0, a1 | p, construction }) of a sketch curve, or null. */
function scriptGeometry(g, e) {
  const P = (id) => { const p = byId(g, id); return p ? [p.x, p.y] : null; };
  const construction = Boolean(e.construction);
  if (e.type === 'line') { const a = P(e.p1); const b = P(e.p2); return a && b ? { type: 'line', p1: a, p2: b, construction } : null; }
  if (e.type === 'circle') { const c = P(e.c); return c ? { type: 'circle', center: c, radius: Number(e.r), construction } : null; }
  if (e.type === 'arc') {
    const c = P(e.c); const a = P(e.p1); const b = P(e.p2);
    if (!c || !a || !b) return null;
    return { type: 'arc', center: c, radius: Math.hypot(a[0] - c[0], a[1] - c[1]), a0: Math.atan2(a[1] - c[1], a[0] - c[0]), a1: Math.atan2(b[1] - c[1], b[0] - c[0]), construction };
  }
  if (e.type === 'point') { const p = [e.x, e.y]; return { type: 'point', p, construction }; }
  return null;
}

/** Where each point id is in the script's numbering: id → [geometry index, position (1 start, 2 end, 3 centre)]. */
function pointSlots(list) {
  const slots = new Map([[ORIGIN, [-1, 1]]]);
  const put = (id, at) => { if (id && !slots.has(id)) slots.set(id, at); };
  list.forEach((e, i) => {
    if (e.type === 'point') put(e.id, [i, 1]);
    else if (e.type === 'circle') put(e.c, [i, 3]);
    else { put(e.p1, [i, 1]); put(e.p2, [i, 2]); if (e.type === 'arc') put(e.c, [i, 3]); }
  });
  return slots;
}

/** Every (geometry, position) of a point id other than its first one (curves sharing an end). */
function sharedSlots(list) {
  const seen = new Map();
  const extra = [];
  list.forEach((e, i) => {
    const pts = e.type === 'point' ? [[e.id, 1]] : e.type === 'circle' ? [[e.c, 3]] : [[e.p1, 1], [e.p2, 2], ...(e.type === 'arc' ? [[e.c, 3]] : [])];
    for (const [id, pos] of pts) {
      if (!id) continue;
      if (id === ORIGIN) { extra.push({ first: [-1, 1], at: [i, pos], index: i }); continue; }
      if (seen.has(id)) extra.push({ first: seen.get(id), at: [i, pos], index: i });
      else seen.set(id, [i, pos]);
    }
  });
  return extra;
}

/** A sketch relation or dimension as a script constraint { type, args }, or null when scripts have no such one. */
function scriptConstraint(g, list, slots, c) {
  const index = new Map(list.map((e, i) => [e.id, i]));
  const isPoint = (id) => id === ORIGIN || byId(g, id)?.type === 'point';
  const pt = (id) => slots.get(id) ?? null;
  const geo = (id) => (index.has(id) ? index.get(id) : null);
  const two = (type) => (geo(c.a) != null && geo(c.b) != null ? { type, args: [geo(c.a), geo(c.b)] } : null);
  const sign = c.sign === -1 ? -1 : 1;
  if (c.name || c.expr || c.driven) return null;
  switch (c.type) {
    case 'coincident': { const a = pt(c.a); const b = pt(c.b); return a && b ? { type: 'Coincident', args: [...a, ...b] } : null; }
    case 'horizontal': case 'vertical': {
      const type = c.type === 'horizontal' ? 'Horizontal' : 'Vertical';
      if (c.b) { const a = pt(c.a); const b = pt(c.b); return a && b ? { type, args: [...a, ...b] } : null; }
      return geo(c.a) != null && byId(g, c.a)?.type === 'line' ? { type, args: [geo(c.a)] } : null;
    }
    case 'parallel': return two('Parallel');
    case 'perpendicular': return two('Perpendicular');
    case 'equal': return two('Equal');
    case 'concentric': return two('Concentric');
    case 'coradial': return two('Coradial');
    case 'collinear': return two('Collinear');
    case 'tangent': return c.internal ? null : two('Tangent');
    case 'pointOnLine': case 'pointOnCircle': { const a = pt(c.a); return a && geo(c.b) != null ? { type: 'PointOnObject', args: [...a, geo(c.b)] } : null; }
    case 'symmetric': { const a = pt(c.a); const b = pt(c.b); return a && b && geo(c.c) != null ? { type: 'Symmetric', args: [...a, ...b, geo(c.c)] } : null; }
    case 'fix': { const a = pt(c.a); return a ? { type: 'Fixed', args: a } : null; }
    case 'radius': return geo(c.a) != null ? { type: 'Radius', args: [geo(c.a), Number(c.value)] } : null;
    case 'diameter': return geo(c.a) != null ? { type: 'Diameter', args: [geo(c.a), Number(c.value)] } : null;
    case 'distance': {
      const v = Number(c.value);
      if (!c.b) return geo(c.a) != null && byId(g, c.a)?.type === 'line' ? { type: 'Distance', args: [geo(c.a), v] } : null;
      if (isPoint(c.a) && isPoint(c.b)) { const a = pt(c.a); const b = pt(c.b); return a && b ? { type: 'Distance', args: [...a, ...b, v] } : null; }
      if (isPoint(c.a) && geo(c.b) != null) { const a = pt(c.a); return a ? { type: 'Distance', args: [...a, geo(c.b), v] } : null; }
      if (geo(c.a) != null && geo(c.b) != null) return { type: 'Distance', args: [geo(c.a), geo(c.b), v] };
      return null;
    }
    case 'hdistance': case 'vdistance': {
      const type = c.type === 'hdistance' ? 'DistanceX' : 'DistanceY';
      const v = Number(c.value) * sign;
      if (!c.b) return geo(c.a) != null && byId(g, c.a)?.type === 'line' ? { type, args: [geo(c.a), v] } : null;
      if (c.a === ORIGIN && isPoint(c.b)) { const b = pt(c.b); return b ? { type, args: [...b, v] } : null; }
      if (isPoint(c.a) && isPoint(c.b)) { const a = pt(c.a); const b = pt(c.b); return a && b ? { type, args: [...a, ...b, v] } : null; }
      return null;
    }
    case 'angle': return geo(c.a) != null && geo(c.b) != null ? { type: 'Angle', args: [geo(c.a), geo(c.b), sign * Number(c.value) * DEG] } : null;
    default: return null;
  }
}

/** The sketch as the checks compare it: each curve's type, construction and points (and radius). */
function shapeOf(g) {
  const P = (id) => { const p = byId(g, id); return p ? [p.x, p.y] : null; };
  return geometryList(g).map((e) => ({
    type: e.type, construction: Boolean(e.construction),
    pts: e.type === 'point' ? [[e.x, e.y]] : ['p1', 'p2', 'c'].filter((k) => e[k]).map((k) => P(e[k])),
    r: e.type === 'circle' ? Number(e.r) : null,
  }));
}

function sameShape(a, b, tol) {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    if (x.type !== y.type || x.construction !== y.construction || x.pts.length !== y.pts.length) return false;
    if (x.r != null && Math.abs(x.r - y.r) > tol) return false;
    return x.pts.every((p, k) => p && y.pts[k] && Math.abs(p[0] - y.pts[k][0]) <= tol && Math.abs(p[1] - y.pts[k][1]) <= tol);
  });
}

/** Replays steps the way the script calls do (host.js): each addGeometry / addConstraint call solves after it. */
export function replaySketchSteps(before, steps) {
  const g = cloneSketch(before);
  for (const step of steps) {
    if (step.geo) addSketchGeometry(g, step.geo);
    else sketchConstraint(g, step.con.type, step.con.args);
    solveSketch(g);
  }
  return g;
}

/**
 * The steps that turn sketch geometry `before` into `after`: [{ geo } | { con }] (script geometry and
 * constraints), or null when they cannot (then the whole geometry is recorded).
 */
export function sketchSteps(before, after) {
  if (!before || !after) return null;
  // Additions only: everything that was there is still there, as it was (points may have moved — the check
  // below decides).
  const afterById = new Map(after.entities.map((e) => [e.id, e]));
  for (const e of before.entities) {
    const now = afterById.get(e.id);
    if (!now || now.type !== e.type) return null;
    if (e.type !== 'point') { const { x: _x, y: _y, ...a } = e; const { x: _x2, y: _y2, ...b } = now; if (!same(a, b)) return null; }
  }
  const consById = new Map(after.constraints.map((c) => [c.id, c]));
  for (const c of before.constraints) if (!same(c, consById.get(c.id))) return null;
  const oldList = geometryList(before);
  const list = geometryList(after);
  if (list.slice(0, oldList.length).some((e, i) => e.id !== oldList[i].id)) return null;
  const fresh = list.slice(oldList.length);
  const steps = [];
  for (const e of fresh) { const geo = scriptGeometry(after, e); if (!geo) return null; steps.push({ geo }); }
  // Curves that share an end point in the sketch: coincident ends in the script (each script curve has its own).
  for (const s of sharedSlots(list)) if (s.index >= oldList.length) steps.push({ con: { type: 'Coincident', args: [...s.first, ...s.at] } });
  const slots = pointSlots(list);
  const oldIds = new Set(before.constraints.map((c) => c.id));
  for (const c of after.constraints) {
    if (oldIds.has(c.id)) continue;
    const con = scriptConstraint(after, list, slots, c);
    if (!con) return null;
    steps.push({ con });
  }
  if (!steps.length) return [];
  // The check: the steps replayed on the sketch as it was give this sketch.
  try {
    const g = replaySketchSteps(before, steps);
    const scale = Math.max(1, ...shapeOf(after).flatMap((x) => x.pts.flat().map(Math.abs)));
    if (!sameShape(shapeOf(g), shapeOf(after), 1e-6 * scale)) return null;
    if (analyse(g).dof !== analyse(after).dof) return null;
  } catch {
    return null;
  }
  return steps;
}

const vec = (p) => `App.Vector(${num(p[0])}, ${num(p[1])}, 0)`;
function pyGeometry(geo) {
  if (geo.type === 'line') return `Part.LineSegment(${vec(geo.p1)}, ${vec(geo.p2)})`;
  if (geo.type === 'circle') return `Part.Circle(${vec(geo.center)}, App.Vector(0, 0, 1), ${num(geo.radius)})`;
  if (geo.type === 'arc') return `Part.ArcOfCircle(Part.Circle(${vec(geo.center)}, App.Vector(0, 0, 1), ${num(geo.radius)}), ${num(geo.a0)}, ${num(geo.a1)})`;
  return `Part.Point(${vec(geo.p)})`;
}
const jsGeometry = (geo) => JSON.stringify(Object.fromEntries(Object.entries(geo).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => Number(num(x))) : typeof v === 'number' ? Number(num(v)) : v])));

/** Python lines for a sketch edit (`name`: the sketch object). */
export function pySketchEdit(name, before, after) {
  const steps = sketchSteps(before, after);
  const head = `_sketch = App.ActiveDocument.getObject(${str(name)})`;
  if (steps && !steps.length) return '';
  if (!steps) return `${head}\n_sketch.Geometry = ${pyLiteral(after)}\nApp.ActiveDocument.recompute()`;
  const lines = ['import Part', 'import Sketcher', head];
  for (const s of steps) {
    if (s.geo) lines.push(`_sketch.addGeometry(${pyGeometry(s.geo)}${s.geo.construction ? ', True' : ''})`);
    else lines.push(`_sketch.addConstraint(Sketcher.Constraint(${[str(s.con.type), ...s.con.args.map(num)].join(', ')}))`);
  }
  lines.push('App.ActiveDocument.recompute()');
  return lines.join('\n');
}

/** JavaScript lines for a sketch edit (app.sketch(name) in app.js). */
export function jsSketchEdit(name, before, after) {
  const steps = sketchSteps(before, after);
  if (steps && !steps.length) return '';
  const head = `const _sketch = app.sketch(${JSON.stringify(name)});`;
  if (!steps) return `app.doc().setProp(${JSON.stringify(name)}, 'Geometry', ${JSON.stringify(after)});`;
  const lines = [`{ ${head}`];
  for (const s of steps) {
    if (s.geo) lines.push(`  _sketch.addGeometry(${jsGeometry(s.geo)});`);
    else lines.push(`  _sketch.addConstraint(${JSON.stringify(s.con.type)}, ${s.con.args.map((x) => Number(num(x))).join(', ')});`);
  }
  lines.push('}');
  return lines.join('\n');
}
