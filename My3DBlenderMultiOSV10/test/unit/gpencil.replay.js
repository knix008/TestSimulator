// Builds the drawings of gpencil.reference.json, runs its modifiers and commands on them, and sums up what comes out the way the reference was summed up.
import { Matrix4 } from 'three';
import { addObject, createDocument, defaultMaterial, selectOnly, strokeDeformer } from '../../src/core/doc.js';
import { run } from '../../src/core/ops.js';
import { GP_MODIFIERS, applyGPModifiers, createGPModifier, strokesAt } from '../../src/core/gpencil.js';
import { SEGMENTS, newSegment } from '../../src/core/gpencilmods.js';
import { setStage } from '../../src/core/gpenciledit.js';
import { createBone, rollFromAxes } from '../../src/core/armature.js';

const D = 180 / Math.PI;
/** A sum in which every value has a weight by its place, so that a change of any of them, or of their order, shows. */
const weigh = (values) => { let [sum, i] = [0, 0]; const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else sum += Number(v) * (1 + (i++ % 7) * 0.37 + (i % 11) * 0.21); }; walk(values); return Math.round(sum * 1e5) / 1e5; };
/** Rows of strokes to what is kept of them: how many points each has, and one sum for each thing the points hold. `only`: the strokes asked for a thing, where not all are. */
export function digest(rows, keys, only = {}) {
  const out = { n: rows.map((s) => s.p.length).join(' ') };
  for (const k of keys) out[k] = weigh(rows.map((s, i) => ((only[k]?.includes(i) ?? true) ? s[k] ?? 0 : 0)));
  return out;
}
/** What differs between a digest and the one that is wanted: names of what it is, with both values. */
export function apart(got, want, slack = 1) {
  const count = want.n.split(' ').reduce((a, b) => a + Number(b), 0);
  return Object.keys(want).filter((k) => (typeof want[k] === 'number' ? !(Math.abs(got[k] - want[k]) <= slack * 1e-4 * (8 + count)) : got[k] !== want[k])).map((k) => `${k} ${got[k]} ≠ ${want[k]}`);
}

// ─────────────── modifiers
const TYPE = { MULTIPLY: 'MULTIPLE', COLOR: 'HUE_SATURATION', SUBDIV: 'SUBDIVIDE' };
const NAMES = { NEAREST_SURFACEPOINT: 'NEAREST_SURFACE' };
export function modifierStage(base, extras) {
  const doc = createDocument();
  doc.objects = [];
  Object.assign(doc, { frameStart: 1, frameEnd: 250 });
  const mats = base.materials.map((m, i) => { const x = defaultMaterial(`M${i}`); x.gp = { showStroke: m.showStroke, showFill: m.showFill, color: m.color.slice(0, 3), fillColor: m.fill.slice(0, 3), pass: m.pass }; doc.materials.push(x); return x; });
  const stroke = (s, frame) => ({ points: s.points, width: 2, pressure: s.radius.map((r) => r / 0.01), strength: [...s.opacity], material: s.material, ...(s.cyclic ? { cyclic: true } : {}), ...(s.vc ? { colors: s.vc } : {}), ...(s.fillc ? { fillTint: s.fillc } : {}), weights: { W: s.w }, ...(s.times ? { times: s.times, begun: s.begun } : {}), frame });
  const layers = base.layers.map((l) => ({ name: l.name, color: [0, 0, 0], pass: l.pass, group: l.group ?? '', keyed: Boolean(l.frames), strokes: l.frames ? Object.entries(l.frames).flatMap(([f, list]) => list.map((s) => stroke(s, +f))) : l.strokes.map((s) => stroke(s, 1)) }));
  const gp = addObject(doc, { type: 'GPENCIL', name: 'D', materials: mats.map((m) => m.id), data: { layers, activeLayer: 0, modifiers: [], groups: ['W'], layerGroups: [{ name: 'G' }] } });
  const objects = {};
  const put = (name, type, data, place) => { objects[name] = Object.assign(addObject(doc, { type, name, data }), place); };
  put('Tgt', 'EMPTY', {}, { location: [1, 0.5, 0.5], rotation: [0, 0.5 * D, 0.2 * D], scale: [1.2, 1, 0.8] });
  for (const o of structuredClone(extras)) {
    if (o.type === 'LATTICE') o.data.kinds = ['KEY_BSPLINE', 'KEY_BSPLINE', 'KEY_BSPLINE'];
    if (o.type === 'ARMATURE') o.data = { bones: o.data.bones.map((b, _, all) => Object.assign(createBone(b.name, b.head, b.tail, b.parent ? all.findIndex((q) => q.name === b.parent) : null), { useRoll: true, rotationMode: 'XYZ', roll: rollFromAxes(b.head, b.tail, b.matrix.slice(0, 3).map((r) => r[0])), envelope: b.envelope, pose: { location: b.loc, rotation: b.rot.map((v) => v * D), scale: [1, 1, 1] } })) };
    put(o.name, o.type, o.data, { location: o.location, rotation: o.rotation.map((x) => x * D), scale: o.scale });
  }
  doc.activeCamera = objects.Cam?.id ?? null;
  return { doc, gp, mats, objects };
}
/** A modifier with the settings given under the names the reference has for them. */
function modifierOf(stage, c) {
  const type = TYPE[c.type] ?? c.type;
  const m = createGPModifier(type, true);
  if (type === 'DASH') m.segments = [newSegment('DASH')];
  const spec = GP_MODIFIERS[type].props;
  const own = Object.fromEntries(Object.entries(spec).map(([k, p]) => [p.b ?? k, [k, p]]));
  for (let [k, v] of Object.entries(c.props ?? {})) {
    if (k === 'use_layer_group_filter' || (type === 'HOOK' && k === 'use_custom_curve')) continue;
    if (typeof v === 'string' && v[0] === '@') v = stage.objects[v.slice(1)].id;
    if (typeof v === 'string' && v[0] === '#') v = stage.mats[+v.slice(2)].id;
    if (k === 'center') { [m.centerX, m.centerY, m.centerZ] = v; continue; }
    if (k === 'custom_curve') { m.curve = v.map((p) => [...p, 'VECTOR'].join()).join(' '); if (type === 'HOOK' && c.props.falloff_type === 'CURVE') m.falloffCurve = m.curve; continue; }
    if (k === 'color_ramp') { m.ramp = { ...m.ramp, stops: v.map(([pos, col]) => ({ pos, color: col.slice(0, 3), alpha: col[3] })) }; continue; }
    if (!own[k]) throw new Error(`no setting ${k}`);
    const [key, p] = own[k];
    m[key] = p.degrees ? (Array.isArray(v) ? v.map((x) => x * D) : v * D) : NAMES[v] ?? v;
  }
  if (c.segments) { const keys = Object.fromEntries(Object.entries(SEGMENTS[type]).map(([k, p]) => [p.b ?? k, k])); m.segments = c.segments.map((g) => newSegment(type, Object.fromEntries(Object.entries(g).map(([k, v]) => [keys[k], v])))); }
  if (type === 'HOOK') m.bound = { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };
  return m;
}
/** The strokes each layer comes out with. */
export function modified(stage, c) {
  const { doc, gp } = stage;
  const frame = doc.frame = c.frame ?? 1;
  gp.data.modifiers = [modifierOf(stage, c)];
  const deform = strokeDeformer(doc, gp, frame);
  return gp.data.layers.map((l) => applyGPModifiers(gp.data, l, strokesAt(l, frame), frame, deform).strokes.map((s) => ({
    p: s.points, r: s.points.map((_, k) => 0.005 * (s.width ?? 2) * (s.pressure?.[k] ?? 1)), o: s.points.map((_, k) => s.strength?.[k] ?? 1), m: s.material ?? 0, c: Boolean(s.cyclic), vc: s.colors, fc: s.fillTint, fo: s.fillOpacity ?? 1, s: s.softness ?? 0,
  })));
}

// ─────────────── commands
const MODES = { EDIT: 'EDIT', OBJECT: 'OBJECT', VERTEX_GREASE_PENCIL: 'VERTEX_GPENCIL', WEIGHT_GREASE_PENCIL: 'WEIGHT_GPENCIL', SCULPT_GREASE_PENCIL: 'SCULPT_GPENCIL', PAINT_GREASE_PENCIL: 'PAINT_GPENCIL' };
export function commandStage(b, c, order = null) {
  const doc = createDocument();
  Object.assign(doc, { objects: [], materials: [], cursor: [...(b.cursor ?? [0, 0, 0])], frame: c.frame ?? 1 });
  const materials = (b.materials ?? [{}, {}, {}]).map((m, i) => { const x = { ...defaultMaterial(m.name ?? `M${i}`), gp: { hide: m.hide ?? false, lock: m.lock ?? false } }; doc.materials.push(x); return x.id; });
  const layers = b.layers.map((l) => {
    const frames = Object.entries(l.frames);
    const blanks = frames.filter(([, s]) => !s.length).map(([f]) => Number(f));
    return { name: l.name, hide: !!l.hide, lock: !!l.lock, color: [0, 0, 0], ...(l.group ? { group: l.group } : {}), keyed: true, strokes: frames.flatMap(([f, list]) => structuredClone(list).map((s) => { if (s.strength === null) delete s.strength; return { ...s, frame: Number(f) }; })), ...(blanks.length ? { blanks } : {}) };
  });
  if (order) layers.sort((x, y) => order.indexOf(x.name) - order.indexOf(y.name));
  const at = (name) => layers.findIndex((l) => l.name === name);
  const data = { layers, activeLayer: at(c.layer ?? b.layers.at(-1).name), ...(b.groups ? { layerGroups: b.groups.map((g) => ({ name: g.name, ...(g.parent ? { parent: g.parent } : {}) })) } : {}), modifiers: [] };
  const obj = addObject(doc, { type: 'GPENCIL', name: 'D', data, materials, ...(b.location ? { location: b.location } : {}), ...(b.rotation_euler ? { rotation: b.rotation_euler.map((x) => x * D) } : {}), ...(b.scale ? { scale: b.scale } : {}) });
  selectOnly(doc, obj);
  if (c.slot != null) data.activeMaterial = c.slot;
  for (const [name, frames] of Object.entries(c.sel ?? {})) for (const [f, rows] of Object.entries(frames)) layers[at(name)].strokes.filter((s) => s.frame === Number(f)).forEach((s, i) => { if (rows[i].some(Boolean)) s.sel = [...rows[i]]; });
  if (c.select && c.select !== 'POINT') data.selectMode = c.select;
  Object.assign(data, structuredClone(c.data ?? {}));
  if (c.drawing) doc.drawing = { ...doc.drawing, ...structuredClone(c.drawing) };
  doc.mode = MODES[c.mode ?? 'EDIT'];
  setStage(doc);
  return { doc, obj };
}
/** The view the reference was looked at through. */
function viewOf(v) {
  const e = new Matrix4().fromArray(v.view).invert().elements;
  return () => ({ matrix: new Matrix4().fromArray(v.win).multiply(new Matrix4().fromArray(v.view)).toArray(), size: v.size, eye: v.persp ? [e[12], e[13], e[14]] : null, dir: [-e[8], -e[9], -e[10]], turn: [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]] });
}
export const strokeRows = (strokes) => strokes.map((s) => {
  const each = (fn) => s.points.map((_, i) => fn(i));
  return { p: s.points, r: each((i) => (s.width ?? 2) * 0.005 * (s.pressure?.[i] ?? 1)), o: each((i) => s.strength?.[i] ?? 1), m: s.material ?? 0, cyc: !!s.cyclic, kind: ['CATMULL_ROM', 'POLY', 'BEZIER', 'NURBS'].indexOf(s.kind ?? 'POLY'), sel: each((i) => (s.sel?.[i] ?? 0) & 1),
    vc: each((i) => s.colors?.[i] ?? [0, 0, 0, 0]), caps: [s.startCap === 'ROUND' ? 0 : 1, s.endCap === 'ROUND' ? 0 : 1], fc: s.fillTint ?? [0, 0, 0, 0], soft: s.softness ?? 0, rot: each((i) => s.turns?.[i] ?? 0) };
});
/** Runs the commands of a case. Returns the drawing as { layer@frame: rows of strokes }, with what else a case asks for. */
export function commanded(reference, c) {
  const { doc, obj } = commandStage(reference.bases[c.base], c, c.order);
  const ctx = { doc, ...(c.look ? { view: viewOf(reference.views[c.look]) } : {}) };
  const done = c.ops.map(([id, props]) => run(ctx, id, props ?? {}) === 'FINISHED');
  const drawing = doc.objects[0] ?? obj;
  const { data } = drawing;
  const frames = {};
  for (const l of data.layers) for (const f of [...new Set([...l.strokes.map((s) => s.frame), ...(l.blanks ?? [])])].sort((a, b) => a - b)) frames[`${l.name}@${f}`] = strokeRows(l.strokes.filter((s) => s.frame === f));
  return {
    done, frames, cursor: doc.cursor, active: data.activeGroup || !data.layers.length ? null : data.layers[data.activeLayer]?.name,
    mats: drawing.materials.map((id) => { const m = doc.materials.find((x) => x.id === id); return [m.name, !!m.gp?.hide, !!m.gp?.lock]; }),
    groups: (data.layerGroups ?? []).map((g) => [g.name, g.parent || null, !!g.hide, !!g.lock, g.color ?? 'NONE']).sort(),
    tree: data.layers.map((l) => [l.name, l.group || null, !!l.hide, !!l.lock, (l.masks ?? []).map((m) => [m.layer, !!m.hide, !!m.invert]), !!l.useMasks]),
    weights: Object.fromEntries(data.layers.map((l) => [l.name, strokesAt(l, doc.frame).map((s) => Object.fromEntries((data.groups ?? []).map((g) => [g, s.points.map((_, i) => s.weights?.[g]?.[i] ?? 0)])))])),
  };
}
