// What a gizmo moves: the value its Value input comes from, followed back through the sums in between.
import { coerce, cross, dot, eulerOfQuat, IDENTITY, len, matDir, matMul, matOf, matParts, matPoint, quatMul, quatOfAxis, quatTurn, scale, sub, unit } from './types.js';

const OWN_VALUE = { VALUE: 'value', INPUT_INT: 'integer', INPUT_VECTOR: 'vector', INPUT_ROTATION: 'rotation_euler' };
const BACK = { ADD: (y, o) => y - o, SUBTRACT: (y, o, left) => (left ? y + o : o - y), MULTIPLY: (y, o) => (o ? y / o : null), DIVIDE: (y, o, left) => (left ? y * o : y ? o / y : null), SCALE: (y, o) => (o ? y / o : null) };

/** { node, name, type, steps } for a value in a tree, { input, … } for one of the modifier's, { parts } for a transform put together; null when nothing can be moved. */
export function gizmoTarget(n, name, steps = []) {
  const { scope } = n; const links = scope.linksInto(n.node.id, name);
  if (!links) return { node: n.node, name, type: n.socket(name)?.type ?? 'VALUE', steps };
  const l = links[links.length - 1]; const from = n.from(l.from); if (!from) return null;
  const { type } = from.node;
  if (type === 'REROUTE') return gizmoTarget(from, 'Input', steps);
  if (OWN_VALUE[type]) return { node: from.node, name: OWN_VALUE[type], type: from.socketOut(l.out)?.type ?? 'VALUE', steps };
  if (type === 'GROUP_INPUT' || type === 'NG_INPUT') return scope.host ? gizmoTarget(scope.host, l.out, steps) : { input: l.out, type: from.socketOut(l.out)?.type ?? 'VALUE', steps };
  if (type === 'MATH' || type === 'VECTOR_MATH' || type === 'INTEGER_MATH') {
    const op = from.node.values?.operation ?? 'ADD'; if (!BACK[op]) return null;
    const [a, b] = type === 'INTEGER_MATH' ? ['Value', 'Value_001'] : ['A', op === 'SCALE' ? 'Scale' : 'B'];
    const left = from.linked(a) || !from.linked(b) || op === 'SCALE';
    return gizmoTarget(from, left ? a : b, [...steps, { op, other: from.s(left ? b : a), left }]);
  }
  if (type === 'SEPARATE_XYZ') { const k = ['X', 'Y', 'Z'].indexOf(l.out); return gizmoTarget(from, from.sockets.inputs[0].name, [...steps, { op: 'PART', k, whole: from.s(from.sockets.inputs[0].name) }]); }
  if (type === 'COMBINE_TRANSFORM') return { parts: { t: gizmoTarget(from, 'Translation'), r: gizmoTarget(from, 'Rotation'), s: gizmoTarget(from, 'Scale') } };
  return null;
}

/** What to write where so that a gizmo's value becomes `value`: a list of { node | input, name, value }. */
export function gizmoEdits(target, value) {
  if (!target) return [];
  if (target.parts) { const { t, q, s } = matParts(value); return [...gizmoEdits(target.parts.t, t), ...gizmoEdits(target.parts.r, eulerOfQuat(q)), ...gizmoEdits(target.parts.s, s)]; }
  let v = value;
  for (const step of target.steps) {
    if (step.op === 'PART') { const out = [...step.whole]; out[step.k] = v; v = out; continue; }
    const one = (y, o) => BACK[step.op](y, o, step.left);
    v = Array.isArray(v) ? v.map((y, k) => one(y, Array.isArray(step.other) ? step.other[k] : step.other)) : one(v, step.other);
    if ([v].flat().some((x) => x === null || !Number.isFinite(x))) return [];
  }
  if (target.type === 'ROTATION') { if (!Array.isArray(v) || v.length !== 3) return []; } else if (target.type === 'INT') v = Math.round(Number(v)); else v = coerce(target.type, v);
  return [{ ...(target.node ? { node: target.node, name: target.name } : { input: target.input, name: target.input }), value: v }];
}

/**
 * What a drag amounts to: a length, an angle, or a factor for a SCALE handle, whose own length is `reach`. `total`: how far the pointer went along the handle.
 * Ctrl keeps to whole steps (0.1, 5°), with Shift to finer ones (0.01, 1°; a factor has only the one).
 */
export function dragAmount(h, total, reach, { ctrl = false, shift = false } = {}) {
  const factor = h.part === 'SCALE'; let amount = factor ? 1 + total / reach : total;
  if (ctrl) { const grid = h.shape === 'DIAL' ? Math.PI / (shift ? 180 : 36) : factor ? 0.1 : h.per * (shift ? 0.01 : 0.1); amount = Math.round(amount / grid) * grid; }
  return factor ? Math.max(0.001, amount) : amount;
}

// ─────────────── handles to drag
/**
 * The handles a gizmo shows: [{ shape, axis, color, origin, dir, per, radius? }] in the world. shape: ARROW, CROSS, BOX or DIAL; dir: where it points, or what it
 * turns about; per: how long one unit of its value is there; part: TRANSLATE, ROTATE, SCALE or null for a plain number. `world`: the object's matrix.
 */
export function gizmoHandles(g, world = IDENTITY) {
  const m = g.matrix ? matMul(world, g.matrix) : Array.from(world); const origin = matPoint(m, g.position);
  const along = (dir) => { const d = matDir(m, unit(dir)); const per = len(d); return per > 1e-9 ? { dir: scale(d, 1 / per), per } : null; };
  // What is turned about stays at right angles to its ring, however the object is stretched.
  const about = (axis) => { const [x, y, z] = ring(axis); const [a, b] = [matDir(m, x), matDir(m, y)]; const d = unit(cross(a, b)); return len(d) ? { dir: d, per: 1, sides: [a, b] } : along(z); };
  if (g.kind === 'LINEAR') { const to = along(g.direction); return to ? [{ shape: g.style ?? 'ARROW', part: null, color: g.color, origin, ...to }] : []; }
  if (g.kind === 'DIAL') { if (!len(g.up)) return []; const to = about(g.up); return to ? [{ shape: 'DIAL', part: null, color: g.color, origin, radius: g.radius, screenSpace: g.screenSpace, ...to }] : []; }
  const out = [];
  for (const [k, axis] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]].entries()) {
    const dir = quatTurn(g.rotation, axis); const name = 'xyz'[k]; const color = 'XYZ'[k]; const on = (what) => g.use?.[`use_${what}_${name}`] !== false; const straight = along(dir);
    if (on('translation') && straight) out.push({ shape: 'ARROW', part: 'TRANSLATE', axis: k, color, origin, ...straight });
    if (on('scale') && straight) out.push({ shape: 'BOX', part: 'SCALE', axis: k, color, origin, ...straight });
    if (on('rotation')) out.push({ shape: 'DIAL', part: 'ROTATE', axis: k, color, origin, radius: 1, screenSpace: true, ...about(dir) });
  }
  return out;
}
/** Three directions at right angles, the last along `axis`. */
export function ring(axis) { const z = unit(axis); const x = unit(cross(Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], z)); return [x, cross(z, x), z]; }
/**
 * The value of a gizmo after a drag: `amount` is a length in the world along an arrow, a factor for the scale of a transform, an angle for a ring.
 */
export function gizmoValue(g, handle, amount) {
  if (handle.part === null) return Number(g.value) + (handle.shape === 'DIAL' ? amount * handle.per : amount / handle.per);
  const { t, q, s } = matParts(g.value); const axis = quatTurn(g.rotation, [0, 1, 2].map((k) => Number(k === handle.axis)));
  if (handle.part === 'TRANSLATE') return matOf(t.map((x, k) => x + (axis[k] * amount) / handle.per), q, s);
  if (handle.part === 'ROTATE') return matOf(t, quatMul(quatOfAxis(axis, amount * handle.per), q), s);
  // The scale lies along the value's own axes: the one nearest to the handle takes it.
  const own = [0, 1, 2].map((k) => Math.abs(dot(quatTurn(q, [0, 1, 2].map((j) => Number(j === k))), axis))); const to = own.indexOf(Math.max(...own));
  return matOf(t, q, s.map((x, k) => (k === to ? x * amount : x)));
}
/** How far along the line through `origin` (dir a unit) the ray comes nearest; null when it looks straight down the line. */
export function nearestAlong(origin, dir, from, look) {
  const b = dot(dir, look); const c = dot(look, look); const d = c - b * b; if (d < 1e-4 * c) return null;
  const w = sub(origin, from); return (b * dot(look, w) - c * dot(dir, w)) / d;
}
/** The angle about `dir` at which a ray meets the plane through `origin`; null when it runs along that plane. */
export function angleAbout(origin, dir, from, look) {
  const k = dot(dir, look); if (Math.abs(k) < 0.08 * len(look)) return null;
  const at = sub(matPointOn(from, look, dot(sub(origin, from), dir) / k), origin); const [x, y] = ring(dir); return len(at) ? Math.atan2(dot(at, y), dot(at, x)) : null;
}
const matPointOn = (from, look, t) => [from[0] + look[0] * t, from[1] + look[1] * t, from[2] + look[2] * t];
/** Whether a gizmo can be dragged, and where its value goes: 'INPUT' to the modifier, 'NODE' into the tree, null nowhere. A modifier input that reads an attribute cannot. */
export function gizmoGoal(g, mod) {
  const ends = (x) => (!x ? [] : x.parts ? Object.values(x.parts).flatMap(ends) : [x]); const all = ends(g.target); if (!all.length) return null;
  if (all.some((x) => x.input && typeof mod?.inputs?.[x.input] === 'object' && mod.inputs[x.input]?.attribute !== undefined)) return null;
  return all.some((x) => x.input) ? 'INPUT' : 'NODE';
}
/** Whether a gizmo shows: those of the active modifier that lead to its inputs, and those pinned or picked in the tree that is open. */
export function gizmoShown(g, mod, { active = false, picked = null } = {}) {
  const goal = gizmoGoal(g, mod); if (!goal) return false;
  if (active && goal === 'INPUT') return true;
  const ends = (x) => (!x ? [] : x.parts ? Object.values(x.parts).flatMap(ends) : [x]);
  return Boolean(g.pinned || (picked && (picked.has(g.node) || ends(g.target).some((x) => x.node && picked.has(x.node.id)))));
}
