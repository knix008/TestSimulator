// Nodes that reach into the document or the program around the tree: objects, collections, cameras, pictures, files, text,
// choices between whole inputs, viewers, warnings, gizmos and what a tool is told by its user.
import { samplePicture } from '../nodes-shade.js';
import { NodeRun } from './eval.js';
import { inspectedScope } from './nodes-zone.js';
import { textureImage } from '../textures.js';
import { attrOf, domainSize, emptySet, instancesPart, moveSet, setOf, withAttr } from './geometry.js';
import { asField, constant, ctxOf, evaluate, Field, perElement, single, source } from './field.js';
import { ATTRIBUTE, POSITION, readNamed } from './inputs.js';
import { deep, deepPart, eachPart, hidden } from './each.js';
import { fileOf } from './files.js';
import { gizmoTarget } from './gizmos.js';
import { csvSet, objSet, plySet, stlSet, textOf, vdbSet } from './imports.js';
import { textInstances } from './letters.js';
import { typeOf } from './sockets.js';
import { coerce, IDENTITY, isFieldType, matInv, matMul, matOf, matParts, quatOfEuler, zeroOf } from './types.js';

const G = 'GeometryNode';
const NOWHERE = [0, 0, 0];
const C = (type, v = zeroOf(type)) => constant(type, v);

// ─────────────── things of the document
const objectOf = (n, id) => (id ? n.run.doc?.objects?.find((o) => o.id === id) ?? null : null);
/** An object's place in the world: 16 numbers. */
export function worldOf(run, object) {
  if (!object) return IDENTITY;
  if (run.ctx.world) return run.ctx.world(object);
  return matOf(object.location ?? NOWHERE, quatOfEuler((object.rotation ?? NOWHERE).map((a) => (a * Math.PI) / 180)), object.scale ?? [1, 1, 1]);
}
const insideSelf = (run, m) => matMul(matInv(worldOf(run, run.object)) ?? IDENTITY, m);
const setOfObject = (run, object) => { run.uses.add(object.id); return run.ctx.setOfObject?.(object) ?? emptySet(); };
export const refOfObject = (run, object) => ({ object: object.id, get: () => setOfObject(run, object) });

function objectInfo(n) {
  const object = objectOf(n, n.s('Object'));
  if (!object) return { Transform: C('MATRIX'), Location: C('VECTOR'), Rotation: C('ROTATION'), Scale: C('VECTOR'), Geometry: emptySet() };
  n.run.uses.add(object.id);
  const relative = n.p.transform_space === 'RELATIVE';
  const own = worldOf(n.run, object); const m = relative ? insideSelf(n.run, own) : own;
  const { t, q, s } = matParts(m);
  return (name) => {
    if (name === 'Transform') return C('MATRIX', Array.from(m));
    if (name === 'Location') return C('VECTOR', t);
    if (name === 'Rotation') return C('ROTATION', q);
    if (name === 'Scale') return C('VECTOR', s);
    if (object.id === n.run.object?.id) { n.warn('Geometry cannot be retrieved from the modifier object'); return emptySet(); }
    if (n.s('As Instance')) return { ...setOf(instancesPart([refOfObject(n.run, object)], new Int32Array(1), Float64Array.from(relative ? m : IDENTITY))), name: object.name };
    const set = { ...setOfObject(n.run, object), name: object.name };
    return relative ? moveSet(set, m) : set;
  };
}

/** What a collection holds at its top: its collections, then its objects, by name. */
function childrenOf(doc, id) {
  const list = [...(doc.collections ?? []).filter((c) => c.parent === id).map((c) => ({ name: c.name, collection: c })), ...(doc.objects ?? []).filter((o) => o.collection === id).map((o) => ({ name: o.name, object: o }))];
  return list.sort((a, b) => (Boolean(a.object) - Boolean(b.object)) || a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
}
export function refOfCollection(run, collection) {
  return {
    collection: collection.id,
    get: () => {
      const offset = collection.instanceOffset ?? NOWHERE;
      const parts = childrenOf(run.doc, collection.id).filter((c) => !c.object || c.object.id !== run.object?.id).map((c) => (c.object ? [refOfObject(run, c.object), worldOf(run, c.object)] : [refOfCollection(run, c.collection), IDENTITY]));
      if (!parts.length) return emptySet();
      const at = new Float64Array(parts.length * 16);
      parts.forEach(([, m], i) => { at.set(m, i * 16); for (let k = 0; k < 3; k++) at[i * 16 + 12 + k] -= offset[k]; });
      return setOf(instancesPart(parts.map(([r]) => r), Int32Array.from(parts, (_, i) => i), at));
    },
  };
}
function collectionInfo(n) {
  const { run } = n;
  const id = n.s('Collection'); const collection = id && run.doc?.collections?.find((c) => c.id === id);
  if (!collection) return { Instances: emptySet() };
  const inside = (list, c) => { list.add(c); for (const x of run.doc.collections) if (x.parent === c && !list.has(x.id)) inside(list, x.id); return list; };
  const all = inside(new Set(), id);
  for (const o of run.doc.objects) if (all.has(o.collection)) run.uses.add(o.id);
  const relative = n.p.transform_space === 'RELATIVE'; const back = relative ? insideSelf(run, IDENTITY) : IDENTITY;
  if (!n.s('Separate Children')) return { Instances: { ...setOf(instancesPart([refOfCollection(run, collection)], new Int32Array(1), Float64Array.from(back))), name: collection.name } };
  const reset = n.s('Reset Children'); const offset = collection.instanceOffset ?? NOWHERE;
  const list = childrenOf(run.doc, id);
  if (!list.length) return { Instances: { name: collection.name } };
  const places = list.flatMap((c) => {
    if (reset) return IDENTITY;
    const m = c.object ? Array.from(worldOf(run, c.object)) : [...IDENTITY];
    for (let k = 0; k < 3; k++) m[12 + k] -= offset[k];
    return relative ? Array.from(matMul(back, m)) : m;
  });
  const refs = list.map((c) => (c.object ? refOfObject(run, c.object) : refOfCollection(run, c.collection)));
  return { Instances: { ...setOf(instancesPart(refs, Int32Array.from(list, (_, i) => i), Float64Array.from(places))), name: collection.name } };
}

/** The matrix a camera draws a picture of these proportions with. */
export function cameraMatrix(d, width, height) {
  const fit = (d.fit ?? 'AUTO') === 'AUTO' ? (width >= height ? 'HORIZONTAL' : 'VERTICAL') : d.fit;
  const size = fit === 'HORIZONTAL' ? width : height;
  const [near, far] = [d.clipStart ?? 0.1, d.clipEnd ?? 1000];
  const [a, b] = [size / width, size / height]; const [sx, sy] = [2 * (d.shiftX ?? 0) * a, 2 * (d.shiftY ?? 0) * b];
  if (d.kind === 'ORTHO') { const k = 2 / (d.orthoScale ?? 6); return [k * a, 0, 0, 0, 0, k * b, 0, 0, 0, 0, -2 / (far - near), 0, -sx, -sy, -(far + near) / (far - near), 1]; }
  const k = (2 * (d.lens ?? 50)) / (d.fit === 'VERTICAL' ? d.sensorHeight ?? 24 : d.sensor ?? 36);
  return [k * a, 0, 0, 0, 0, k * b, 0, 0, sx, sy, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0];
}
function cameraInfo(n) {
  const object = objectOf(n, n.s('Camera'));
  if (object?.type !== 'CAMERA') return {};
  const d = object.data ?? {};
  n.run.uses.add(object.id);
  const r = n.run.doc.render ?? {}; const [w, h] = [(r.width ?? 1920) * (r.pixelAspectX ?? 1), (r.height ?? 1080) * (r.pixelAspectY ?? 1)];
  const focus = d.dofObject ? objectOf(n, d.dofObject) : null;
  const far = focus ? Math.abs(matMul(matInv(worldOf(n.run, object)) ?? IDENTITY, worldOf(n.run, focus))[14]) : d.dofFocus ?? 10;
  return { 'Projection Matrix': C('MATRIX', cameraMatrix(d, w, h)), 'Focal Length': d.lens ?? 50, Sensor: [d.sensor ?? 36, d.sensorHeight ?? 24, 0], Shift: [d.shiftX ?? 0, d.shiftY ?? 0, 0], 'Clip Start': d.clipStart ?? 0.1, 'Clip End': d.clipEnd ?? 1000, 'Focus Distance': far, 'Is Orthographic': C('BOOLEAN', d.kind === 'ORTHO' ? 1 : 0), 'Orthographic Scale': d.orthoScale ?? 6 };
}

// ─────────────── pictures
let pictures = textureImage;
/** Where the pixels of the document's pictures are: id → { width, height, rgba | data }. */
export const setPictures = (find) => { pictures = find; };
function pictureOf(n, frame) {
  const id = n.s('Image'); if (!id) return null;
  const own = n.run.images;
  let image = (own instanceof Map ? own.get(id) : Array.isArray(own) ? null : own?.[id]) ?? pictures(id, frame);
  if (image?.frames?.length) image = { ...image, ...image.frames[Math.max(0, Math.min(image.frames.length - 1, frame - 1))] };
  return image?.width && (image.rgba || image.data) ? image : null;
}
const seeThrough = new WeakMap();
function hasAlpha(image) {
  const px = image.data ?? image.rgba;
  let a = seeThrough.get(px);
  if (a === undefined) { a = false; const full = image.data ? 1 : 255; for (let i = 3; i < px.length && !a; i += 4) a = px[i] < full; seeThrough.set(px, a); }
  return a;
}
function imageInfo(n) {
  const image = pictureOf(n, n.s('Frame'));
  if (!image) return {};
  const I = (v) => C('INT', v);
  return { Width: I(image.width), Height: I(image.height), 'Has Alpha': C('BOOLEAN', image.hasAlpha ?? hasAlpha(image) ? 1 : 0), 'Frame Count': I(image.frames?.length ?? image.frameCount ?? 1), FPS: image.fps ?? 0 };
}
/** A picture read the way geometry nodes do: past a clipped edge the pixels inside still count, and whole negative pixels belong to the tile before. */
function readPicture(image, u, v, how) {
  const { width: w, height: h } = image;
  if (how.interpolation === 'Closest') {
    let [x, y] = [u * w, v * h].map((c) => Math.trunc(c) - (c < 0 ? 1 : 0));
    if (how.extension === 'CLIP') { if (x < 0 || y < 0 || x > w || y > h) return [0, 0, 0, 0]; [x, y] = [Math.min(x, w - 1), Math.min(y, h - 1)]; }
    return samplePicture(image, (x + 0.5) / w, (y + 0.5) / h, how);
  }
  if (how.extension !== 'CLIP' || (u >= 0 && v >= 0 && u <= 1 && v <= 1)) return samplePicture(image, u, v, how);
  const [x, y] = [u * w - 0.5, v * h - 0.5]; const [ix, iy] = [Math.floor(x), Math.floor(y)]; const cubic = how.interpolation !== 'Linear';
  if (ix < -2 || iy < -2 || ix > w || iy > h) return [0, 0, 0, 0];
  const weight = (t) => (cubic ? [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t * t + 4) / 6, (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6, t ** 3 / 6] : [1 - t, t]);
  const [wx, wy] = [weight(x - ix), weight(y - iy)]; const back = cubic ? 1 : 0; const out = [0, 0, 0, 0];
  for (let j = 0; j < wy.length; j++) for (let i = 0; i < wx.length; i++) { const [a, b] = [ix + i - back, iy + j - back]; if (a < 0 || b < 0 || a >= w || b >= h) continue; const c = samplePicture(image, (a + 0.5) / w, (b + 0.5) / h, { ...how, interpolation: 'Closest' }); for (let k = 0; k < 4; k++) out[k] += c[k] * wx[i] * wy[j]; }
  return out;
}
function imageTexture(n) {
  const image = pictureOf(n, n.s('Frame'));
  if (!image) return { Color: C('COLOR', [0, 0, 0, 1]), Alpha: 1 };
  const how = { interpolation: n.p.interpolation, extension: n.p.extension, raw: image.colorspace === 'Non-Color' || image.raw };
  const [color, alpha] = perElement([n.linked('Vector') ? n.f('Vector') : POSITION], ['COLOR', 'VALUE'], (v) => { const c = readPicture(image, v[0], v[1], how); return [c, c[3]]; });
  return { Color: color, Alpha: alpha };
}

// ─────────────── choices
/** One of several inputs: element by element where that can be, and only the one that is taken otherwise. */
function choose(n, type, index, names) {
  const at = isFieldType(type) && !index.isConst ? null : single(index);
  if (at !== null) {
    const name = names[at];
    if (name === undefined) return { Output: isFieldType(type) ? C(type) : type === 'GEOMETRY' ? emptySet() : zeroOf(type) };
    return { Output: isFieldType(type) ? n.f(name, type) : n.raw(name) };
  }
  const none = zeroOf(type);
  return { Output: perElement([index, ...names.map((x) => n.f(x, type))], [type], (i, ...values) => values[i] ?? none)[0] };
}
const switchNode = (n) => choose(n, typeOf(n.p.input_type), n.f('Switch', 'BOOLEAN'), ['False', 'True']);
const indexSwitch = (n) => choose(n, typeOf(n.p.data_type), n.f('Index', 'INT'), (n.p.index_switch_items ?? [0, 1]).map((_, i) => String(i)));
function menuSwitch(n) {
  const names = (n.p.enum_items ?? [{ name: 'A' }, { name: 'B' }]).map((x) => x.name);
  const picked = n.linked('Menu') || n.node.values?.Menu !== undefined ? n.s('Menu') : names[0];
  return choose(n, typeOf(n.p.data_type), C('INT', names.indexOf(picked)), names);
}

// ─────────────── bundles
function combineBundle(n) {
  const out = {};
  for (const { name, type } of n.p.bundle_items ?? []) out[name] = isFieldType(typeOf(type)) ? n.f(name) : n.raw(name);
  return { Bundle: { bundle: out } };
}
function separateBundle(n) {
  const held = n.raw('Bundle')?.bundle; const out = {};
  for (const item of n.p.bundle_items ?? []) {
    const type = typeOf(item.type); const v = held?.[item.name];
    if (v === undefined && held) n.warn(`Value not found in bundle: "${item.name}"`, 'WARNING');
    out[item.name] = !isFieldType(type) ? v ?? (type === 'GEOMETRY' ? emptySet() : zeroOf(type)) : v === undefined ? C(type) : asField(v instanceof Field ? v : coerce(type, v), type);
  }
  return out;
}

// ─────────────── text and files
function stringToCurves(n) {
  const { p } = n;
  const kept = textInstances(n.s('String').replaceAll('\r\n', '\n'), { font: p.font, size: n.s('Size'), charSpacing: n.s('Character Spacing'), wordSpacing: n.s('Word Spacing'), lineSpacing: n.s('Line Spacing'), width: n.s('Text Box Width'), height: p.overflow === 'OVERFLOW' ? 0 : n.s('Text Box Height'), overflow: p.overflow, alignX: p.align_x, alignY: p.align_y, pivot: p.pivot_mode });
  const [line, pivot] = [hidden(n, 'Line', 'INT'), hidden(n, 'Pivot Point', 'VECTOR')];
  let part = kept.instances;
  if (part && n.wants('Line')) part = withAttr(part, line.id, attrOf('INSTANCE', 'INT', kept.line));
  if (part && n.wants('Pivot Point')) part = withAttr(part, pivot.id, attrOf('INSTANCE', 'VECTOR', kept.pivot));
  return { 'Curve Instances': part ? setOf(part) : emptySet(), Remainder: kept.rest, Line: line.field, 'Pivot Point': pivot.field };
}
const PARSED = new WeakMap();
const importer = (out, read, none = emptySet()) => (n) => {
  const path = n.s('Path');
  const held = path ? fileOf(path, n.run.doc) : null;
  if (path) n.run.files = true;
  if (held && !held.bytes) n.warn(`Cannot open the file: ${path}`);
  if (!held?.bytes) return { [out]: none };
  const more = n.socket('Delimiter') ? n.s('Delimiter') : path;
  let kept = PARSED.get(held.bytes); if (!kept) PARSED.set(held.bytes, kept = new Map());
  const key = `${out}\n${more}`;
  if (!kept.has(key)) { try { kept.set(key, { value: read(held.bytes, more) }); } catch (e) { kept.set(key, { error: e.message }); } }
  const { value, error } = kept.get(key);
  if (error) n.warn(error);
  return { [out]: error ? none : value };
};

// ─────────────── looking in, warnings, gizmos
function viewer(n) {
  // Inside a zone it shows the round that is being inspected; a round that never ran shows nothing.
  if (!n.scope.round) { const at = inspectedScope(n.scope, n.node.id); if (!at) return {}; if (at !== n.scope) return viewer(new NodeRun(at, n.node, n.spec)); }
  const type = typeOf(n.p.data_type); const f = isFieldType(type);
  n.run.viewers ??= new Map();
  n.run.viewers.set(n.key, { node: n.node.id, set: n.geo('Geometry'), field: f && n.linked('Value') ? n.f('Value', type) : null, value: f ? single(n.f('Value', type)) : n.raw('Value'), type, domain: n.p.domain, shown: Boolean(n.node.values?.active) });
  return {};
}
/** A viewer's geometry with its value on it as the attribute "viewer", on the domain asked for. */
export function viewedSet({ set, field, domain }) {
  if (!field) return set;
  return deep(set, (s) => {
    const out = { ...s };
    for (const kind of ['mesh', 'curves', 'points']) if (s[kind]) { const d = domain === 'AUTO' || domainSize(s[kind], domain) === undefined ? 'POINT' : domain; out[kind] = withAttr(s[kind], 'viewer', attrOf(d, field.type, evaluate(field, ctxOf(s[kind], d)).slice())); }
    return out;
  });
}
function warning(n) { const f = n.f('Show', 'BOOLEAN'); if (single(f)) n.warn(n.s('Message'), n.p.warning_type); return { Show: f }; }
const GIZMO = {
  LINEAR: (n) => ({ direction: n.s('Direction'), color: n.p.color_id, style: n.p.draw_style }),
  DIAL: (n) => ({ up: n.s('Up'), screenSpace: Boolean(n.s('Screen Space')), radius: n.s('Radius'), color: n.p.color_id }),
  TRANSFORM: (n) => ({ rotation: n.s('Rotation'), use: Object.fromEntries(Object.entries(n.p).filter(([k]) => k.startsWith('use_'))) }),
};
const gizmo = (kind) => (n) => {
  const made = { kind, pinned: Boolean(n.node.values?.pinned), node: n.node.id, key: n.key, value: n.s('Value'), position: n.s('Position'), ...GIZMO[kind](n), target: gizmoTarget(n, 'Value') };
  n.run.gizmos.push(made); return { Transform: { ...emptySet(), gizmos: [{ of: made, m: [...IDENTITY] }] } };
};

// ─────────────── tools
const toolOf = (n) => { const t = n.run.ctx.tool ?? null; if (!t) n.warn('Node must be run as tool'); return t; };
export const SELECT = { mesh: { POINT: '.select_vert', EDGE: '.select_edge', FACE: '.select_poly' }, curves: { POINT: '.selection', CURVE: '.selection' }, points: { POINT: '.selection' } };
function cursor(n) {
  const t = toolOf(n); if (!t) return {};
  const { t: at, q } = matParts(insideSelf(n.run, matOf(t.cursor?.location ?? NOWHERE, t.cursor?.rotation ?? [1, 0, 0, 0], [1, 1, 1])));
  return { Location: C('VECTOR', at), Rotation: C('ROTATION', q) };
}
function toolSelection(n) {
  if (!toolOf(n)) return {};
  const read = (type) => source(type, (ctx) => {
    const mask = type === 'VALUE' ? readNamed(ctx, '.sculpt_mask', 'VALUE') : null;
    if (mask) return mask.map((x) => 1 - x);
    const name = SELECT[ctx.part?.kind]?.[ctx.domain === 'CORNER' ? 'POINT' : ctx.domain];
    // Nothing says what is picked: all of it is.
    return name ? readNamed(ctx, name, type) ?? evaluate(C(type, 1), ctx).slice() : null;
  });
  return { Boolean: read('BOOLEAN'), Float: read('VALUE') };
}
function activeElement(n) { const i = toolOf(n)?.active?.[n.p.domain] ?? -1; return { Index: C('INT', Math.max(0, i)), Exists: C('BOOLEAN', i >= 0 ? 1 : 0) }; }
const FACE_SET = '.sculpt_face_set';
const faceSet = (n) => (toolOf(n) ? { 'Face Set': ATTRIBUTE(FACE_SET, 'INT'), Exists: source('BOOLEAN', (ctx) => new Uint8Array(ctx.n).fill(ctx.part?.attrs.has(FACE_SET) ? 1 : 0)) } : {});
function setFaceSet(n) {
  if (!toolOf(n)) return { Mesh: emptySet() };
  return { Mesh: deepPart(n.geo('Mesh'), 'mesh', (mesh) => {
    const ctx = ctxOf(mesh, 'FACE'); const on = evaluate(n.f('Selection'), ctx); const v = evaluate(n.f('Face Set'), ctx);
    const old = mesh.attrs.get(FACE_SET)?.data;
    return withAttr(mesh, FACE_SET, attrOf('FACE', 'INT', Int32Array.from(v, (x, i) => (on[i] ? x : old?.[i] ?? 1))));
  }) };
}
function setSelection(n) {
  if (!toolOf(n)) return { Geometry: emptySet() };
  const { domain } = n.p; const soft = n.p.selection_type === 'FLOAT'; const type = soft ? 'VALUE' : 'BOOLEAN';
  return { Geometry: deep(n.geo('Geometry'), (set) => eachPart(set, domain, (part, ctx) => {
    const name = SELECT[part.kind]?.[domain]; if (!name) return part;
    const data = evaluate(n.f('Selection', type), ctx);
    if (part.kind !== 'mesh') return withAttr(part, name, attrOf(domain, type, data.slice()));
    if (soft && domain === 'POINT') return withAttr(part, '.sculpt_mask', attrOf('POINT', 'VALUE', data.map((x) => 1 - x)));
    let out = part; for (const other of Object.values(SELECT.mesh)) out = withAttr(out, other, null);
    return withAttr(out, name, attrOf(domain, 'BOOLEAN', Uint8Array.from(data, (x) => (x > 0 ? 1 : 0))));
  })) };
}
function mouse(n) {
  const t = toolOf(n); const [x, y] = t?.mouse ?? [0, 0]; const [w, h] = t?.region ?? [0, 0];
  return { 'Mouse X': C('INT', Math.round(x)), 'Mouse Y': C('INT', Math.round(y)), 'Region Width': C('INT', Math.round(w)), 'Region Height': C('INT', Math.round(h)) };
}
function viewportTransform(n) {
  const v = n.run.ctx.viewport;
  if (!v) { toolOf(n); return {}; }
  return { Projection: C('MATRIX', [...v.projection]), View: C('MATRIX', matMul(v.view, worldOf(n.run, n.run.object))), 'Is Orthographic': C('BOOLEAN', v.ortho ? 1 : 0) };
}

const asked = { asked: true };
/** Outputs a node left out are nothing of their type. */
const whole = (gn) => (n) => { const out = gn(n); return { ...Object.fromEntries(n.sockets.outputs.map((s) => [s.name, isFieldType(s.type) ? C(s.type) : zeroOf(s.type)])), ...out }; };
export const sceneNodes = {
  [`${G}ObjectInfo`]: objectInfo, [`${G}CollectionInfo`]: collectionInfo, [`${G}CameraInfo`]: whole(cameraInfo),
  [`${G}InputActiveCamera`]: (n) => ({ 'Active Camera': n.run.doc?.activeCamera ?? null }), [`${G}SelfObject`]: (n) => ({ 'Self Object': n.run.object?.id ?? null }),
  [`${G}InputObject`]: (n) => ({ Object: n.p.object ?? null }), [`${G}InputCollection`]: (n) => ({ Collection: n.p.collection ?? null }), [`${G}InputImage`]: (n) => ({ Image: n.p.image ?? null }), [`${G}InputMaterial`]: (n) => ({ Material: n.p.material ?? null }),
  [`${G}InputSceneTime`]: (n) => ({ Seconds: C('VALUE', n.run.frame / (n.run.doc?.fps || 24)), Frame: C('VALUE', n.run.frame) }),
  [`${G}IsViewport`]: (n) => ({ 'Is Viewport': C('BOOLEAN', n.run.ctx.render ? 0 : 1) }),
  [`${G}ImageInfo`]: whole(imageInfo), [`${G}ImageTexture`]: imageTexture,
  [`${G}Switch`]: switchNode, [`${G}IndexSwitch`]: indexSwitch, [`${G}MenuSwitch`]: menuSwitch,
  [`${G}CombineBundle`]: combineBundle, [`${G}SeparateBundle`]: separateBundle, [`${G}StringToCurves`]: stringToCurves,
  [`${G}ImportOBJ`]: importer('Instances', objSet), [`${G}ImportPLY`]: importer('Mesh', plySet), [`${G}ImportSTL`]: importer('Mesh', stlSet), [`${G}ImportCSV`]: importer('Point Cloud', csvSet), [`${G}ImportVDB`]: importer('Volume', vdbSet), [`${G}ImportText`]: importer('String', textOf, ''),
  [`${G}Viewer`]: viewer, [`${G}Viewer:spec`]: asked, [`${G}Warning`]: warning, [`${G}Warning:spec`]: asked,
  [`${G}GizmoLinear`]: gizmo('LINEAR'), [`${G}GizmoLinear:spec`]: asked, [`${G}GizmoDial`]: gizmo('DIAL'), [`${G}GizmoDial:spec`]: asked, [`${G}GizmoTransform`]: gizmo('TRANSFORM'), [`${G}GizmoTransform:spec`]: asked,
  [`${G}Tool3DCursor`]: whole(cursor), [`${G}ToolSelection`]: whole(toolSelection), [`${G}ToolActiveElement`]: activeElement, [`${G}ToolFaceSet`]: whole(faceSet), [`${G}ToolSetFaceSet`]: setFaceSet, [`${G}ToolSetSelection`]: setSelection, [`${G}ToolMousePosition`]: mouse, [`${G}ViewportTransform`]: whole(viewportTransform),
};
