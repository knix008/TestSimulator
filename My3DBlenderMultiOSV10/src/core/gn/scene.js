// Between trees and the document: what an object gives to a tree as geometry, and what a tree's geometry is in the scene.
// A tree's result has a base (its mesh, curves, points and drawn lines, one mesh to the rest of the program), instances and a volume.
// Whoever only asks for an object's mesh gets everything made real; those who draw take the instances apart (sceneInstances with `nodes`).
import { evalGeometryNodes } from '../nodes.js';
import { Matrix4 } from 'three';
import { curveToMesh, evaluatedMesh, GEOMETRY_TYPES, getObject, sampleSpline, worldMatrix } from '../doc.js';
import { createMesh } from '../mesh.js';
import { fullCurveMesh } from '../curvegeo.js';
import { textCurve } from '../text3d.js';
import { strokesAt } from '../gpencil.js';
import { layerHidden } from '../gpencildata.js';
import { richStrokes, strokesOfTree, treePart } from '../gpencilstroke.js';
import { partOf } from '../haircurves.js';
import { partsToMesh } from '../hairmesh.js';
import { volumeGrids } from '../volumeobj.js';
import { isBaking } from './bakes.js';
import { BEZIER, CATMULL, curveCount, curveType, cyclicOf, NURBS, numberAt, POLY, resolutionOf, settleHandles } from './curves.js';
import { runTree } from './eval.js';
import { filesVersion } from './files.js';
import { viewedSet } from './nodes-scene.js';
import { adapt, attrOf, curvesPart, emptySet, fromAppMesh, gpPart, isEmptySet, joinParts, linesOfLayer, movePart, positions, setOf, startsOf, toAppMesh, volumePart, withAttr } from './geometry.js';
import { isFirstTree, storeOutputs } from './index.js';
import { realizeSet, setOfRef } from './realize.js';
import { printOf } from './states.js';
import { IDENTITY, matMul, WIDTH } from './types.js';
import { gridOfFile } from './volumes.js';

// ─────────────── curves and drawings of the document, as parts and back
const full = (n, x, Make = Int32Array) => new Make(n).fill(x);

/** A curve object's splines as curves. Points have their handles, radius and tilt; a Bézier spline without handles is a smooth line through its points. */
export function partOfCurve(data, materials = []) {
  const splines = (data.splines ?? []).filter((s) => s.points.length); const count = splines.length;
  const start = startsOf(splines.map((s) => s.points.length)); const n = start[count];
  const type = splines.map((s) => (s.kind === 'NURBS' ? NURBS : s.handles?.length === s.points.length ? BEZIER : s.kind === 'BEZIER' ? CATMULL : POLY));
  const at = new Float64Array(n * 3); const radius = full(n, 1, Float64Array); const tilt = new Float64Array(n); const weight = full(n, 1, Float64Array); const [left, right] = [new Float64Array(n * 3), new Float64Array(n * 3)];
  splines.forEach((s, c) => s.points.forEach((p, i) => {
    const k = start[c] + i; for (let q = 0; q < 3; q++) { at[k * 3 + q] = p[q] ?? 0; left[k * 3 + q] = (s.handles?.[i]?.[0] ?? p)[q] ?? 0; right[k * 3 + q] = (s.handles?.[i]?.[1] ?? p)[q] ?? 0; }
    radius[k] = s.radius?.[i] ?? 1; tilt[k] = s.tilt?.[i] ?? 0; weight[k] = p[3] ?? 1;
  }));
  const C = (list, as) => attrOf('CURVE', 'INT', Int32Array.from(list), as);
  const attrs = new Map([['curve_type', C(type, 'INT8')], ['radius', attrOf('POINT', 'VALUE', radius)], ['tilt', attrOf('POINT', 'VALUE', tilt)], ['resolution', C(splines.map((s) => Math.max(1, s.resolution || data.resolution || 12)))], ['cyclic', attrOf('CURVE', 'BOOLEAN', Uint8Array.from(splines, (s) => Number(Boolean(s.cyclic))))], ['normal_mode', C(splines.map(() => (data.twist === 'Z_UP' || data.dimensions === '2D' ? 1 : 0)), 'INT8')]]);
  if (type.includes(BEZIER)) { attrs.set('handle_left', attrOf('POINT', 'VECTOR', left)); attrs.set('handle_right', attrOf('POINT', 'VECTOR', right)); for (const name of ['handle_type_left', 'handle_type_right']) attrs.set(name, attrOf('POINT', 'INT', new Int32Array(n), 'INT8')); }
  if (type.includes(NURBS)) { attrs.set('nurbs_weight', attrOf('POINT', 'VALUE', weight)); attrs.set('nurbs_order', C(splines.map((s) => s.order ?? 4), 'INT8')); attrs.set('knots_mode', C(splines.map((s) => (s.bezierKnots ? (s.endpoint ? 3 : 2) : s.endpoint ? 1 : 0)), 'INT8')); }
  if (splines.some((s) => s.material)) attrs.set('material_index', C(splines.map((s) => s.material ?? 0)));
  return curvesPart(start, at, { attrs, materials });
}

/** Curves as a curve object's data. `base`: the object's own, for what curves do not say (bevel, fill). */
export function curveOfPart(source, base) {
  const part = settleHandles(source); const p = positions(part); const type = curveType(part); const cyclic = cyclicOf(part); const steps = resolutionOf(part);
  const read = (name) => part.attrs.get(name); const radius = numberAt(part, 'radius', 1); const tilt = numberAt(part, 'tilt', 0); const weight = numberAt(part, 'nurbs_weight', 1); const mat = read('material_index')?.data;
  const three = (data, i) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]]; const splines = [];
  for (let c = 0; c < curveCount(part); c++) {
    const own = []; for (let i = part.start[c]; i < part.start[c + 1]; i++) own.push(i);
    const s = { kind: type[c] === NURBS ? 'NURBS' : type[c] === POLY ? 'POLY' : 'BEZIER', cyclic: Boolean(cyclic[c]), points: own.map((i) => three(p, i)) };
    if (type[c] !== POLY) s.resolution = steps[c];
    if (type[c] === BEZIER) s.handles = own.map((i) => [three(read('handle_left').data, i), three(read('handle_right').data, i)]);
    if (type[c] === NURBS) { const knots = read('knots_mode')?.data[c] ?? 0; s.order = read('nurbs_order')?.data[c] ?? 4; s.endpoint = knots === 1 || knots === 3; s.bezierKnots = knots >= 2; own.forEach((i, k) => { if (weight[i] !== 1) s.points[k].push(weight[i]); }); }
    if (own.some((i) => Math.abs(radius[i] - 1) > 1e-9)) s.radius = own.map((i) => radius[i]);
    if (own.some((i) => Math.abs(tilt[i]) > 1e-9)) s.tilt = own.map((i) => tilt[i]);
    if (mat?.[c]) s.material = mat[c];
    splines.push(s);
  }
  return { ...base, splines };
}

/** The lines of a drawing at a frame: a layer for each of its layers, a curve for each stroke. */
export function partOfDrawing(data, frame, materials = []) {
  const layers = (data.layers ?? []).filter((l) => !layerHidden(data, l)).map((l) => {
    const strokes = strokesAt(l, frame).filter((s) => s.points.length && !s.area);
    if (richStrokes(strokes)) return { name: l.name ?? '', opacity: l.opacity ?? 1, curves: treePart(strokes) };
    const start = startsOf(strokes.map((s) => s.points.length)); const n = start[strokes.length];
    const at = new Float64Array(n * 3); const radius = new Float64Array(n); const opacity = new Float64Array(n); const tint = new Float64Array(n * 4); let any = false;
    strokes.forEach((s, c) => s.points.forEach((q, i) => { const k = start[c] + i; at.set([q[0], q[1], q[2] ?? 0], k * 3); radius[k] = (s.width ?? 2) * 0.005 * (s.pressure?.[i] ?? 1); opacity[k] = s.strength?.[i] ?? 1; if (s.colors?.[i]) { any = true; tint.set([...s.colors[i], 1].slice(0, 4), k * 4); } }));
    const attrs = new Map([['curve_type', attrOf('CURVE', 'INT', full(strokes.length, POLY), 'INT8')], ['radius', attrOf('POINT', 'VALUE', radius)], ['opacity', attrOf('POINT', 'VALUE', opacity)], ['cyclic', attrOf('CURVE', 'BOOLEAN', Uint8Array.from(strokes, (s) => Number(Boolean(s.cyclic))))]]);
    if (any) attrs.set('vertex_color', attrOf('POINT', 'COLOR', tint));
    return { name: l.name ?? '', opacity: l.opacity ?? 1, curves: curvesPart(start, at, { attrs }) };
  });
  return gpPart(layers, new Map(), materials);
}

/** Layers as a drawing's, shown at any frame. Those of a name the drawing has keep its look. */
export function drawingOfPart(gp, base) {
  const known = new Map((base?.layers ?? []).map((l) => [l.name, l]));
  const layers = gp.layers.map((l) => {
    const part = linesOfLayer(l); const p = positions(part); const radius = numberAt(part, 'radius', 0.01); const opacity = numberAt(part, 'opacity', 1); const cyclic = cyclicOf(part); const tint = part.attrs.get('vertex_color')?.data; const fill = part.attrs.get('fill_color')?.data;
    const look = known.get(l.name) ?? { name: l.name, color: [0, 0, 0] };
    if (part.attrs.get('material_index')?.domain === 'CURVE') return { ...look, name: l.name, hide: false, opacity: l.opacity ?? 1, keyed: false, strokes: strokesOfTree(part, base?.groups ?? []) };
    const strokes = [];
    for (let c = 0; c < curveCount(part); c++) {
      const own = []; for (let i = part.start[c]; i < part.start[c + 1]; i++) own.push(i);
      const most = Math.max(1e-9, ...own.map((i) => radius[i])); const points = own.map((i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]); const s = { points, width: most * 200 };
      if (own.some((i) => radius[i] !== most)) s.pressure = own.map((i) => radius[i] / most);
      if (own.some((i) => opacity[i] !== 1)) s.strength = own.map((i) => opacity[i]);
      if (tint && own.some((i) => tint[i * 4 + 3] > 0)) s.colors = own.map((i) => Array.from(tint.subarray(i * 4, i * 4 + 4)));
      if (cyclic[c] && points.length > 2) { s.points = [...points, [...points[0]]]; for (const key of ['pressure', 'strength', 'colors']) if (s[key]) s[key] = [...s[key], s[key][0]]; }
      if (fill && fill[c * 4 + 3] > 0) s.fillColor = Array.from(fill.subarray(c * 4, c * 4 + 3));
      strokes.push(s);
    }
    return { ...look, name: l.name, hide: false, opacity: l.opacity ?? 1, keyed: false, strokes };
  });
  return { ...base, layers };
}

// ─────────────── an object as geometry
const visible = (mod, render) => (render ? mod.showRender !== false : mod.show !== false);
/** A modifier whose tree this engine runs. */
export const isTree = (mod) => mod.type === 'NODES' && Boolean(mod.graph) && !isFirstTree(mod.graph);
const trees = (obj, render) => (obj.asIs ? [] : (obj.modifiers ?? []).filter((m) => isTree(m) && visible(m, render)));

/** What an object's data is, before any modifier. Null where that is a mesh the caller has at hand. */
function ownSet(doc, obj, frame) {
  const pathOf = (id) => { const o = id ? getObject(doc, id) : null; return o?.type === 'CURVE' ? o.data : null; };
  switch (obj.type) {
    case 'CURVE': return setOf(partOfCurve(obj.data, obj.materials));
    case 'TEXT': { const curve = textCurve(obj.data, { path: pathOf(obj.data.onCurve), samplePath: sampleSpline, bezier: true }); const part = partOfCurve(curve, obj.materials); return setOf(curve.lift ? movePart(part, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, curve.lift, 1]) : part); }
    case 'CURVES': case 'POINTCLOUD': return setOf(partOf(obj));
    case 'GPENCIL': return setOf(partOfDrawing(obj.data, frame, obj.materials));
    case 'VOLUME': { const grids = []; for (const g of volumeGrids(doc, { ...obj, modifiers: (obj.modifiers ?? []).filter((m) => m.type !== 'NODES') }, frame)) { if (g.transform && !g.transform.frustum && g.kind) grids.push({ name: g.name, grid: gridOfFile(g) }); } return grids.length ? setOf(volumePart(grids)) : emptySet(); }
    default: return null;
  }
}

const filled = (cache) => Object.keys(cache ?? {}).length > 0;
/** Everything an object shows, as geometry in its own space. */
export function objectSet(doc, obj, { frame = doc.frame, render = false, view = false, seen = new Set([obj.id]) } = {}) {
  if (!obj?.data) return emptySet();
  if (GEOMETRY_TYPES.has(obj.type)) {
    const moving = (obj.modifiers ?? []).some((m) => visible(m, render)) || filled(obj.cache) || obj.fluid || obj.dynamicPaint;
    if (!moving) { const own = ownSet(doc, obj, frame); if (own) return own; }
    const sink = {}; const mesh = evaluatedMesh(doc, obj, { frame, render, view, seen, apart: sink });
    return sink.set ?? (mesh ? setOf(fromAppMesh(mesh, mesh.materials ?? obj.materials)) : emptySet());
  }
  if (obj.type !== 'GPENCIL' && obj.type !== 'VOLUME') return emptySet();
  const stack = new TreeStack(doc, obj, { frame, render, seen });
  for (const mod of trees(obj, render)) stack.run(null, mod);
  return stack.rest ?? ownSet(doc, obj, frame);
}

// ─────────────── running the trees of a modifier stack
const KEPT = new WeakMap(); // modifier → { view, render }: what its tree gave last, and what for
const STATES = new WeakMap(); // modifier → its simulations
const LAST = new WeakMap(); // modifier → { warnings, viewers, gizmos, uses, outputs } of its last run
/** What a modifier's tree left behind when it ran last: { warnings, viewers, gizmos, uses }, or null. */
export const lastRun = (mod) => LAST.get(mod) ?? null;
/** Forgets the frames a simulation went through, so that it starts over. */
export function resetStates(mod) { STATES.delete(mod); KEPT.delete(mod); }
/** The frames a modifier's simulations are known for: [first, last], or null. */
export function stateFrames(mod) { const all = [...(STATES.get(mod)?.values() ?? [])].flatMap((s) => [...s.frames.keys()]); return all.length ? [Math.min(...all), Math.max(...all)] : null; }

/** What the viewer that is switched on sees, its value on it; null when none is. */
function viewedBy(mod) { const v = [...((KEPT.get(mod)?.view ?? LAST.get(mod))?.viewers?.values() ?? [])].find((x) => x.shown); return v ? viewedSet(v) : null; }
/** A viewed mesh in the colours of its value. */
function painted(part) {
  const a = part.attrs.get('viewer'); const mesh = toAppMesh(part); if (!a) return mesh; const w = WIDTH[a.type]; const data = adapt(part, Float64Array.from(a.data), a.type === 'BOOLEAN' || a.type === 'INT' ? 'VALUE' : a.type, a.domain, 'POINT');
  mesh.colors = mesh.verts.map((_, i) => (w < 3 ? Array(3).fill(data[i]) : [data[i * w], data[i * w + 1], data[i * w + 2]]).map((x) => Math.max(0, Math.min(1, x)))); mesh.viewed = true; return mesh;
}

const placesOf = (doc, obj, ids) => [obj, ...[...ids].map((id) => getObject(doc, id)).filter(Boolean)].map((o) => worldMatrix(doc, o).elements.join()).join(';');

/** Runs a modifier's tree for a geometry. The result is kept until something it depends on changes. */
export function runModifier(doc, obj, mod, input, { frame = doc.frame, render = false, seen = new Set([obj.id]), tool = null } = {}) {
  const baking = isBaking({ ctx: { modifier: mod } }); const keep = doc._rev != null && !baking && !tool;
  const key = keep && JSON.stringify([doc._rev, frame, filesVersion(), printOf(input), mod.graph, mod.inputs ?? 0, mod.outputs ?? 0, Object.entries(mod.bakes ?? {}).map(([p, b]) => [p, b.target, b.directory, b.frames ? Object.keys(b.frames).length : -1])]);
  const side = render ? 'render' : 'view'; const held = keep && KEPT.get(mod)?.[side];
  if (held?.key === key && held.places === placesOf(doc, obj, held.uses)) return held.set;
  if (!STATES.has(mod)) STATES.set(mod, new Map());
  const result = runTree(mod.graph, input, {
    doc, frame, object: obj, inputs: mod.inputs, materials: obj.materials ?? [], modifier: mod, bakes: mod.bakes ?? null, states: STATES.get(mod), render, tool,
    world: (o) => Array.from(worldMatrix(doc, o).elements),
    setOfObject: (o) => (seen.has(o.id) ? emptySet() : objectSet(doc, o, { frame, render, seen: new Set([...seen, o.id]) })),
  });
  const set = storeOutputs(result, mod.outputs); const { run } = result;
  // A gizmo fastened to the geometry stands where that came to lie.
  const fastened = new Map(); for (const g of set?.gizmos ?? []) if (!fastened.has(g.of)) fastened.set(g.of, g.m); if (set?.gizmos) delete set.gizmos;
  LAST.set(mod, { warnings: run.warnings, viewers: run.viewers ?? null, gizmos: run.gizmos.map((g) => ({ ...g, matrix: fastened.get(g) ?? null })), uses: run.uses, outputs: result.outputs });
  if (keep) KEPT.set(mod, { ...KEPT.get(mod), [side]: { key, set, viewers: run.viewers ?? null, uses: [...run.uses], places: placesOf(doc, obj, run.uses) } });
  return set;
}

/** What is in a geometry beside its mesh goes past the modifiers that only know meshes. One of these is made for every run through an object's modifiers. */
export class TreeStack {
  constructor(doc, obj, options) { this.doc = doc; this.obj = obj; this.options = options; this.rest = null; this.materials = obj.materials ?? []; this.kept = null; }
  run(mesh, mod) {
    const { doc, obj, options } = this;
    if (mesh && isFirstTree(mod.graph)) return evalGeometryNodes(mod.graph, mesh, { frame: options.frame, doc, object: obj, inputs: mod.inputs });
    let input;
    // Curves and the like meet the first tree as what they are, unless a modifier has made a mesh of them.
    if (!this.rest && (obj.modifiers ?? []).find((m) => visible(m, options.render)) === mod) input = ownSet(doc, obj, options.frame);
    if (!input) { input = { ...(this.rest ?? emptySet()) }; if (mesh && (mesh.verts.length || isEmptySet(input))) input.mesh = fromAppMesh(mesh, this.materials); }
    const set = runModifier(doc, obj, mod, input, options);
    if (options.view) this.viewed = viewedBy(mod) ?? this.viewed;
    this.rest = mesh ? { ...set, mesh: undefined } : set; if (set.mesh) this.materials = set.mesh.materials?.length ? set.mesh.materials : this.materials;
    return set.mesh && mesh ? toAppMesh(set.mesh) : createMesh();
  }
  /** The mesh others see, once all modifiers are done. `sink` asks for the instances apart: it gets the whole geometry as `set`. */
  finish(mesh, sink = null) {
    if (!this.rest) return mesh;
    if (this.viewed) { const { mesh: seen, ...others } = this.viewed; this.rest = { ...others, mesh: undefined }; mesh = seen ? painted(seen) : createMesh(); this.materials = seen?.materials?.length ? seen.materials : this.materials; }
    const { rest, obj, materials } = this; const own = mesh.verts.length > 0;
    if (sink) { let whole; Object.defineProperty(sink, 'set', { get: () => (whole ??= { ...rest, mesh: own ? fromAppMesh(mesh, materials) : undefined }) }); }
    if (!rest.curves && !rest.points && !rest.gp && (sink || !rest.instances)) return dressed(mesh, materials, obj);
    let set = { ...rest, mesh: own ? fromAppMesh(mesh, materials) : undefined };
    if (sink) set.instances = undefined; else if (set.instances) set = realizeSet(set);
    return shownMesh(set, obj, this.doc);
  }
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function dressed(mesh, materials, obj) { delete mesh.materials; if (!same(materials, obj?.materials ?? [])) mesh.materials = [...materials]; return mesh; }

/** A mesh to be kept as an object's data: what only goes with showing it stays behind. */
export function ownData(mesh) { const { materials, ...rest } = mesh; return structuredClone(rest); }

/** One mesh of everything in a geometry but its instances and volumes. Curves of a curve or text object take its bevel and fill; others are round strands. */
export function shownMesh(set, obj = null, doc = null) {
  const { mesh, points, gp } = set; let { curves } = set; const parts = mesh ? [mesh] : []; let flat = null;
  if (curves && curveCount(curves) && (obj?.type === 'CURVE' || obj?.type === 'TEXT')) {
    const base = obj.type === 'TEXT' ? textCurve(obj.data, { bezier: true }) : obj.data; const curve = curveOfPart(curves, { ...base, splines: [] });
    const shapeOf = (id) => { const o = id && doc ? getObject(doc, id) : null; return o?.type === 'CURVE' && o !== obj ? o.data : null; };
    flat = obj.type === 'TEXT' ? fullCurveMesh(curve, sampleSpline) : curveToMesh(curve, { bevel: shapeOf(curve.bevelObject), taper: shapeOf(curve.taperObject) });
    if (obj.type === 'TEXT') flat.smooth = false;
    parts.push(fromAppMesh(flat, curves.materials)); curves = null;
  }
  if (gp) { const lines = gp.layers.filter((l) => curveCount(l.curves)).map((l) => withAttr({ ...linesOfLayer(l), materials: gp.materials }, 'radius', attrOf('POINT', 'VALUE', Float64Array.from(numberAt(l.curves, 'radius', 0.01))))); if (lines.length) curves = joinParts([...(curves ? [curves] : []), ...lines]); }
  if ((curves && curveCount(curves)) || points?.n) {
    const round = partsToMesh({ ...(curves ? { curves } : {}), ...(points ? { points } : {}) });
    if (!parts.length) return round.materials && same(round.materials, obj?.materials ?? []) ? Object.assign(round, { materials: undefined }) : round;
    parts.push(fromAppMesh(round, round.materials ?? []));
  }
  if (!parts.length) return createMesh();
  if (parts.length === 1 && flat) return dressed(flat, curves ? [] : set.curves.materials, obj);
  const one = parts.length === 1 ? parts[0] : joinParts(parts);
  return dressed(toAppMesh(one), one.materials?.length ? one.materials : obj?.materials ?? [], obj);
}

// ─────────────── a tree's instances and volumes in the scene
const isPlain = (name, a) => !name.startsWith('.') && !a.anon && name !== 'instance_transform' && name !== 'id';
const asMatrix = (m) => new Matrix4().fromArray(Array.from(m));

/** What each kind of instance is made of: [{ object, matrix }] and [{ grids, matrix }], each of a set once. */
function leavesOf(doc, owner, ref, options, seen, tag) {
  const out = { objects: [], volumes: [] }; if (!ref) return out;
  if (ref.object) {
    const real = getObject(doc, ref.object); if (!real) return out;
    const set = setOfRef(ref) ?? emptySet(); const { instances, volume, ...rest } = set;
    if (!isEmptySet(rest)) out.objects.push({ object: standIn(doc, real, rest, real.id), matrix: null });
    if (volume) out.volumes.push({ grids: volume.grids, object: real, matrix: null });
    if (instances) addInstances(doc, real, instances, null, options, seen, tag, out);
    return out;
  }
  const set = setOfRef(ref); if (!set) return out; const { instances, volume, ...rest } = set;
  if (!isEmptySet(rest)) out.objects.push({ object: standIn(doc, owner, rest, `${owner.id}/gn/${tag}`, true), matrix: null });
  if (volume) out.volumes.push({ grids: volume.grids, object: owner, matrix: null });
  if (instances) addInstances(doc, owner, instances, null, options, seen, tag, out);
  return out;
}
/** An object that stands for a piece of geometry: its data is shown as it is. */
const STANDS = new WeakMap();
function standIn(doc, object, rest, id, plain = false) {
  const first = rest.mesh ?? rest.curves ?? rest.points ?? rest.gp; const held = STANDS.get(first); if (held?.id === id && held.like === object) return held.made;
  const mesh = shownMesh(rest, plain ? { materials: object.materials } : object, doc);
  const made = { ...object, id, type: 'MESH', data: mesh, materials: mesh.materials ?? object.materials ?? [], modifiers: [], particles: [], cache: null, asIs: true };
  STANDS.set(first, { id, like: object, made }); return made;
}
function addInstances(doc, owner, part, matrix, options, seen, tag, out) {
  const at = part.attrs.get('instance_transform').data; const named = [...part.attrs].filter(([name, a]) => isPlain(name, a));
  const leaves = part.refs.map((ref, k) => { if (!ref || seen.has(ref)) return null; return leavesOf(doc, owner, ref, options, new Set([...seen, ref]), `${tag}${tag ? '.' : ''}${k}`); });
  for (let i = 0; i < part.n; i++) {
    const leaf = leaves[part.handles[i]]; if (!leaf) continue;
    const own = at.subarray(i * 16, i * 16 + 16); const m = matrix ? matMul(matrix, own) : own;
    let props = null; if (named.length) { props = {}; for (const [name, a] of named) { const w = WIDTH[a.type]; props[name] = w === 1 ? Number(a.data[i]) : Array.from(a.data.subarray(i * w, i * w + w)); } }
    for (const x of leaf.objects) out.objects.push({ object: props ? { ...x.object, customProps: { ...(x.object.customProps ?? {}), ...props, ...(x.props ?? {}) } } : x.object, matrix: x.matrix ? matMul(m, x.matrix) : m, ...(props ? { props } : {}) });
    for (const x of leaf.volumes) out.volumes.push({ ...x, matrix: x.matrix ? matMul(m, x.matrix) : m });
  }
  return out;
}

/** The instances the trees of one object make: { objects: [{ object, matrix }], volumes: [{ grids, object, matrix }] } in the object's space. Things that are no mesh stand beside a drawing or volume as instances too. */
export function treeParts(doc, owner, options = {}) {
  const out = { objects: [], volumes: [] };
  if (!trees(owner, options.render).length) return out;
  const set = objectSet(doc, owner, options);
  if (!GEOMETRY_TYPES.has(owner.type)) {
    const { instances, volume, gp, ...rest } = set; if (owner.type !== 'GPENCIL' && gp) rest.gp = gp;
    if (!isEmptySet(rest)) out.objects.push({ object: standIn(doc, owner, rest, `${owner.id}/gn/own`), matrix: IDENTITY });
  }
  if (set.volume) out.volumes.push({ grids: set.volume.grids, object: owner, matrix: IDENTITY });
  if (set.instances) addInstances(doc, owner, set.instances, null, options, new Set(), '', out);
  return out;
}
/** The same for sceneInstances: { object, matrix (in the world), owner }. */
export function treeInstances(doc, owner, options) {
  const world = worldMatrix(doc, owner);
  return treeParts(doc, owner, options).objects.map(({ object, matrix }, place) => ({ object, matrix: world.clone().multiply(asMatrix(matrix)), owner, place }));
}

const SERIAL = new WeakMap(); let serial = 0;
/** Volumes that trees make, as volume objects. */
export function treeVolumes(doc, owner, options) {
  return treeParts(doc, owner, options).volumes.map(({ grids, object, matrix }, k) => {
    if (!SERIAL.has(grids)) SERIAL.set(grids, ++serial);
    const list = grids.map(({ name, grid }) => (matrix === IDENTITY ? grid : grid.moved(matrix)).toFile(name));
    const look = object.type === 'VOLUME' ? object.data : { res: 128 };
    return { ...owner, id: `${owner.id}/gn/v${k}`, type: 'VOLUME', materials: object.materials ?? [], modifiers: [], asIs: true, data: { ...look, kind: 'FILE', path: null, packed: null, grids: list, serial: `${SERIAL.get(grids)}|${Array.from(matrix).join()}` } };
  });
}
/** Whether any tree works on an object. */
export const hasTrees = (obj, render = false) => trees(obj, render).length > 0;

/** A drawing's data as its trees leave it. */
export function drawnData(doc, obj, frame = doc.frame, render = false) {
  if (!hasTrees(obj, render)) return obj.data;
  const { gp } = objectSet(doc, obj, { frame, render });
  return drawingOfPart(gp ?? gpPart([]), obj.data);
}
