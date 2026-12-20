// The witness of the geometry nodes: trees that were built and evaluated in the reference program, and the same trees here. A case keeps what came out as
// a digest: how many of everything, and for each attribute a weighted sum of its values. Used by gnnodes.test.js; the cases are in gnwitness.data.js.
import * as N from '../../src/core/nodes.js';
import * as I from '../../src/core/gn/index.js';
import * as E from '../../src/core/gn/eval.js';
import * as GEO from '../../src/core/gn/geometry.js';
import * as T from '../../src/core/gn/types.js';
import * as S from '../../src/core/gn/sockets.js';
import * as NG from '../../src/core/gn/nodes-geometry.js';
import { putFile } from '../../src/core/gn/files.js';

const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const SH = {}; for (const [id, t] of Object.entries(N.NODE_TYPES)) for (const b of [t.bl].flat()) if (b && /^ShaderNode/.test(b)) SH[b] = id;
SH.ShaderNodeCombineRGB = I.idOf.get('FunctionNodeCombineColor'); SH.ShaderNodeSeparateRGB = I.idOf.get('FunctionNodeSeparateColor');
const NAMES = { ShaderNodeMath: { in: { Value: 'A', Value_001: 'B', Value_002: 'C' } }, ShaderNodeVectorMath: { in: { Vector: 'A', Vector_001: 'B', Vector_002: 'C' } }, ShaderNodeMixRGB: { in: { Color1: 'A', Color2: 'B' }, out: { Color: 'Result' }, set: { blend_type: 'blend' } }, ShaderNodeCombineRGB: { in: { R: 'Red', G: 'Green', B: 'Blue' }, out: { Image: 'Color' } }, ShaderNodeSeparateRGB: { in: { Image: 'Color' }, out: { R: 'Red', G: 'Green', B: 'Blue' } } };
const NM = { sensor_width: 'sensor', sensor_height: 'sensorHeight', shift_x: 'shiftX', shift_y: 'shiftY', clip_start: 'clipStart', clip_end: 'clipEnd', ortho_scale: 'orthoScale', sensor_fit: 'fit', type: 'kind' };
const cam = (p) => Object.fromEntries(Object.entries(p).map(([k, v]) => [NM[k] ?? k, v]));
export function graphOf(c) {
  const nodes = []; const links = [];
  const inputs = (c.inputs ?? []).map((s) => ({ name: s.name, type: s.type, def: s.def })); const outputs = c.outputs ?? [{ name: 'Geometry', type: 'GEOMETRY' }];
  nodes.push({ id: 'in', type: c.inner ? 'NG_INPUT' : 'GROUP_INPUT', sockets: inputs, values: {} }, { id: 'out', type: c.inner ? 'NG_OUTPUT' : 'GROUP_OUTPUT', sockets: outputs, values: {} });
  for (const [k, d] of Object.entries(c.nodes)) {
    if (d.group) { const g = { ...d.group, inner: true }; nodes.push({ id: k, type: 'GROUP', values: { ...d.in }, group: { inputs: (g.inputs ?? []), outputs: g.outputs ?? [{ name: 'Geometry', type: 'GEOMETRY' }], graph: graphOf(g) } }); continue; }
    const type = I.idOf.get(d.bl) ?? SH[d.bl]; if (!type) throw new Error('no type ' + d.bl);
    const nm = NAMES[d.bl] ?? {}; const spec = N.NODE_TYPES[type]; const values = structuredClone(spec.props ?? {});
    for (const [p, v] of Object.entries(d.props ?? {})) {
      if (p === 'curve') { const cs = d.bl === 'ShaderNodeFloatCurve' ? 'C' : d.bl === 'ShaderNodeRGBCurve' ? 'RGBC' : 'XYZ'; for (const [i, pts] of Object.entries(v)) values.curves[cs[i]] = pts; continue; }
      if (p === 'ramp') { values.stops = v.map(([pos, c]) => ({ pos, color: c.slice(0, 3), alpha: c[3] })); continue; }
      values[nm.set?.[p] ?? p] = v;
    }
    for (const [k2, v] of Object.entries(d.items ?? {})) values[k2] = k2 === 'index_switch_items' ? v.map((_, i) => i) : v;
    for (const [k2, v] of Object.entries(d.in ?? {})) values[nm.in?.[k2] ?? k2] = v;
    for (const [k2, v] of Object.entries(d.outv ?? {})) { values[k2] = v; if (d.bl === 'ShaderNodeValue') values.value = v; }
    if (d.pair) values.paired_output = d.pair;
    nodes.push({ id: k, type, values });
  }
  for (const l of c.links) { const [a, b] = l.split('>'); const i = a.indexOf('.'); const j = b.indexOf('.'); const [an, ao, bn, bi] = [a.slice(0, i), a.slice(i + 1), b.slice(0, j), b.slice(j + 1)]; links.push({ from: an, out: NAMES[c.nodes[an]?.bl]?.out?.[ao] ?? ao, to: bn, in: NAMES[c.nodes[bn]?.bl]?.in?.[bi] ?? bi }); }
  // Blender puts the wire made last first where many go in.
  links.reverse(); return I.syncZones({ kind: 'GEOMETRY', engine: 2, interface: { inputs, outputs }, nodes, links });
}
function partOf(d) {
  const attrs = new Map();
  for (const [name, [dom, t, vals]] of Object.entries(d.attrs ?? {})) { const type = S.typeOf(t); const w = T.WIDTH[type]; const data = T.column(type, vals.length); vals.forEach((v, i) => { if (w === 1) data[i] = v; else v.forEach((x, k) => { data[i * w + k] = x; }); }); attrs.set(name, GEO.attrOf(dom, type, NG.narrowed(data, t), ['FLOAT2', 'BYTE_COLOR', 'INT8'].includes(t) ? t : undefined)); }
  if (d.type === 'CURVES') return GEO.curvesPart(GEO.startsOf(d.sizes), attrs.get('position').data, { attrs });
  const m = GEO.meshFromLists(d.verts.flat(), d.faces, (d.edges ?? []).flat(), { attrs, materials: d.mats ?? [] });
  return d.smooth === false ? GEO.withAttr(m, 'sharp_face', GEO.attrOf('FACE', 'BOOLEAN', new Uint8Array(m.topo.nf).fill(1))) : m;
}
const OUTAS = { VALUE: 'FLOAT', INT: 'INT', BOOLEAN: 'BOOLEAN', VECTOR: 'FLOAT_VECTOR', COLOR: 'FLOAT_COLOR', ROTATION: 'QUATERNION', MATRIX: 'FLOAT4X4' };
const attrs = (p, skip = () => false) => Object.fromEntries([...p.attrs].filter(([k]) => !k.startsWith('.') && !skip(k)).map(([k, a]) => [k, [a.domain, a.as ?? OUTAS[a.type], a.as === 'FLOAT2' ? Array.from(a.data).filter((_, i) => i % 3 < 2) : Array.from(a.data)]]));
export function dump(s) {
  const r = { name: s.name ?? '' };
  if (s.mesh && s.mesh.topo.nv) { const t = s.mesh.topo; r.mesh = { v: t.nv, e: Array.from(t.edges), f: Array.from({ length: t.nf }, (_, f) => Array.from(t.cornerVert.subarray(t.faceStart[f], t.faceStart[f + 1]))), a: attrs(s.mesh), m: s.mesh.materials }; const cn = s.mesh.attrs.get('custom_normal'); if (cn) r.mesh.cn = Array.from(GEO.cornerNormals(s.mesh)); }
  if (s.curves && s.curves.start.length > 1) r.curves = { s: Array.from({ length: s.curves.start.length - 1 }, (_, c) => s.curves.start[c + 1] - s.curves.start[c]), a: attrs(s.curves), m: s.curves.materials };
  if (s.points?.n) r.points = { n: s.points.n, a: attrs(s.points), m: s.points.materials };
  if (s.instances?.n) r.inst = { n: s.instances.n, h: Array.from(s.instances.handles), a: { ...attrs(s.instances), '.reference_index': undefined }, refs: s.instances.refs.map((x) => (!x ? null : x.object ? { object: x.object } : x.collection ? { collection: x.collection } : dump(x.set))) };
  if (s.gp?.layers.length) r.gp = { m: s.gp.materials, a: attrs(s.gp), layers: s.gp.layers.map((l) => ({ name: l.name, opacity: l.opacity ?? 1, t: Array.from(l.matrix ?? ONE).map((x) => +x.toFixed(5) + 0).join(), s: Array.from({ length: l.curves.start.length - 1 }, (_, c) => l.curves.start[c + 1] - l.curves.start[c]), a: attrs(l.curves) })) };
  if (s.volume?.grids.length) r.vol = s.volume.grids.map((g) => ({ name: g.name, t: g.type ?? g.grid.type, m: g.grid.matrix ? Array.from(g.grid.matrix) : [] }));
  return r;
}
const imgs = (j) => Object.fromEntries(Object.entries(j.images ?? {}).map(([k, d]) => [k, { id: k, name: k, width: d.w, height: d.h, data: Float32Array.from({ length: d.px.length }, (_, i) => { const y = Math.floor(i / 4 / d.w); return d.px[((d.h - 1 - y) * d.w + (Math.floor(i / 4) % d.w)) * 4 + i % 4]; }), float: true, colorspace: 'Non-Color' }]));

/** What a witness of `data` sees: its objects as a document, and their geometry. */
export function stage(data) {
  for (const [path, text] of Object.entries(data.files)) putFile(path, Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
  const objects = Object.entries(data.objects).map(([id, d]) => ({ id, name: id, type: d.type === 'CURVES' ? 'CURVE' : d.type, location: d.location ?? [0, 0, 0], rotation: (d.rotation ?? [0, 0, 0]).map((x) => (x * 180) / Math.PI), scale: d.scale ?? [1, 1, 1], collection: d.collection, data: d.props ? cam(d.props) : {}, d }));
  const sets = new Map();
  const setOfObject = (o) => {
    if (!o.d.verts && !o.d.sizes) return { name: '' };
    if (!sets.has(o.id)) sets.set(o.id, { [o.d.sizes ? 'curves' : 'mesh']: partOf(o.d), name: '' });
    return sets.get(o.id);
  };
  const doc = { fps: 24, frameStart: 1, objects, collections: [{ id: 'Coll', name: 'Coll', parent: null }], images: imgs(data), activeCamera: 'CamV', camera: 'CamV' };
  return { doc, setOfObject };
}
/** Runs a case: what comes out, for each of its frames. */
export function runCase({ doc, setOfObject }, c) {
  const graph = graphOf({ inputs: [{ name: 'Geometry', type: 'GEOMETRY' }], ...c });
  const states = new Map();
  const object = doc.objects.find((o) => o.id === (c.base ?? 'Base'));
  const inputs = {};
  for (const [k, v] of Object.entries(c.set ?? {})) {
    const m = /^(.*)_(use_attribute|attribute_name)$/.exec(k);
    if (m) inputs[m[1]] = { attribute: m[2] === 'attribute_name' ? v : inputs[m[1]]?.attribute ?? '' }; else if (inputs[k]?.attribute === undefined) inputs[k] = v;
  }
  return (c.frames ?? [1]).map((frame) => {
    const r = E.runTree(graph, setOfObject(object), { doc, frame, object, setOfObject, states, strict: true, inputs, images: doc.images });
    return dump(I.storeOutputs ? I.storeOutputs(r, c.outattr ?? {}) : r.set);
  });
}

const weight = (i) => 1 + ((i * 37) % 11) / 11;
/** [sum, size]: `size` says how big the numbers were, for how near is near enough. Turns count the same with either sign. */
function sumOf(type, v) {
  let sum = 0; let size = 0;
  if (type === 'QUATERNION') {
    for (let i = 0; i + 3 < v.length; i += 4) {
      const [a, b, c, d] = [v[i], v[i + 1], v[i + 2], v[i + 3]];
      sum += (weight(i / 4) * (a * a + 2 * a * b + 3 * a * c + 5 * a * d + 7 * b * c + 11 * b * d + 13 * c * d)) / (a * a + b * b + c * c + d * d || 1);
    }
    return [sum, v.length * 4];
  }
  for (let i = 0; i < v.length; i++) { const x = Number.isFinite(v[i]) ? v[i] : 0; sum += weight(i) * x; size += Math.max(1, Math.abs(x)); }
  return [sum, size];
}
const KIND = { INT8: 'INT', INT16_2D: 'INT', INT32_2D: 'INT' };
const counted = ([k, v]) => v && !k.startsWith('.') && k !== 'custom_normal' && !(k === 'sharp_face' && !v[2].some((x) => x));
const named = (a, loose) => Object.entries(a ?? {}).filter(counted).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, [domain, type, v]]) => (loose ? [k, domain] : [k, domain, KIND[type] ?? type, v.length, ...sumOf(type, v)]));
const ring = (edges) => { let h = 0; for (let i = 0; i < edges.length; i += 2) h = (h * 31 + Math.min(edges[i], edges[i + 1]) * 7 + Math.max(edges[i], edges[i + 1]) * 13) % 1000003; return h; };
const loops = (faces) => { let h = 0; for (const f of faces) { for (const v of f) h = (h * 31 + v + 1) % 1000003; h = (h * 17 + f.length) % 1000003; } return h; };
/** What the instances stand for, each thing once. The reference program does not tell which instance has which. */
function refsOf(inst, loose) {
  const used = inst.h ? new Set(inst.h) : null;
  return { refs: inst.refs.filter((_, i) => !used || used.has(i)).map((x) => (!x ? null : x.object ? { object: x.object } : x.collection ? { collection: x.collection } : digest(x, loose))) };
}
/** The digest of a result. `loose`: solids, whose corners and faces may be in another order. */
export function digest(r, loose = false) {
  const out = {};
  if (r.name) out.name = r.name;
  if (r.mesh) {
    const p = r.mesh.a.position[2];
    out.mesh = [r.mesh.v, r.mesh.e.length / 2, r.mesh.f.length, ...(loose ? [0, 1, 2].map((k) => p.filter((_, i) => i % 3 === k).reduce((s, x) => s + x, 0)) : [ring(r.mesh.e), loops(r.mesh.f)])];
    out.a = named(r.mesh.a, loose); out.m = r.mesh.m;
    if (r.mesh.cn) out.cn = sumOf('FLOAT_VECTOR', r.mesh.cn);
  }
  if (r.curves) out.curves = [r.curves.s, r.curves.m, named(r.curves.a)];
  if (r.points) out.points = [r.points.n, r.points.m, named(r.points.a)];
  if (r.inst) out.inst = [r.inst.n, named(Object.fromEntries(Object.entries(r.inst.a).filter(([k]) => k !== 'position').map(([k, v]) => [k, v && ['INSTANCE', ...v.slice(1)]]))), refsOf(r.inst, loose)];
  if (r.gp) out.gp = [named(r.gp.a), r.gp.layers.map((l) => [l.name, l.opacity, l.s, named(l.a)])];
  if (r.vol) out.vol = r.vol.map((g) => [g.name, g.t]);
  return out;
}

const isSum = (a) => Array.isArray(a) && a.length === 6 && typeof a[0] === 'string' && typeof a[4] === 'number';
const nearOf = (type, size) => (type === 'INT' || type === 'BOOLEAN' ? 1e-6 * size : Math.max(2e-3, (type === 'BYTE_COLOR' ? 3e-3 : 2e-4) * size));
/** Where two digests differ: '' when they do not. */
export function differs(a, b, at = '') {
  if (isSum(a) && isSum(b)) {
    for (let i = 0; i < 4; i++) if (a[i] !== b[i]) return `${at}/${b[0]}: ${a.slice(0, 4)} for ${b.slice(0, 4)}`;
    return Math.abs(a[4] - b[4]) > nearOf(b[2], b[5]) ? `${at}/${b[0]}: ${a[4]} for ${b[4]}` : '';
  }
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) > (Number.isInteger(b) ? 1e-6 : 2e-3 * Math.max(1, Math.abs(b))) ? `${at}: ${a} for ${b}` : '';
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (a.refs && b.refs) { for (const x of a.refs) { const d = b.refs.map((y) => differs(x, y, `${at}/ref`)); if (!d.includes('')) return d[0] ?? `${at}: no such instance`; } return ''; }
    if (at.endsWith('/cn')) return Math.abs(a[0] - b[0]) > 3e-3 * b[1] ? `${at}: ${a[0]} for ${b[0]}` : '';
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = differs(a[k], b[k], `${at}/${k}`); if (d) return d; }
    return '';
  }
  return a === b || (a == null && b == null) ? '' : `${at}: ${JSON.stringify(a)?.slice(0, 80)} for ${JSON.stringify(b)?.slice(0, 80)}`;
}
