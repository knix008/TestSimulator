// Values that outlive one evaluation: what a simulation hands from frame to frame, and what a bake keeps, in memory and as bytes.
import { isFieldType, zeroOf } from './types.js';
import { asField, constant, ctxOf, evaluate, single } from './field.js';
import { attrOf, curvesPart, emptySet, gpPart, instancesPart, PARTS, pointsPart, Topo, volumePart, withAttr } from './geometry.js';
import { ATTRIBUTE } from './inputs.js';
import { refOfCollection, refOfObject } from './nodes-scene.js';
import { typeOf } from './sockets.js';
import { Grid } from './volumes.js';

const DOMAINS = { mesh: ['POINT', 'EDGE', 'FACE', 'CORNER'], curves: ['POINT', 'CURVE'], points: ['POINT'], instances: ['INSTANCE'], gp: ['LAYER'] };
/** A field written on every part of a set that has the domain, under a name only the tree knows. */
export function captured(set, id, type, domain, field) {
  const out = { ...set };
  for (const kind of Object.keys(DOMAINS)) if (set[kind] && DOMAINS[kind].includes(domain)) { const part = set[kind]; out[kind] = withAttr(part, id, attrOf(domain, type, evaluate(field, ctxOf(part, domain)).slice())); }
  return out;
}

/**
 * The values of a list of items with nothing left to work out: fields are written on the geometry before them in the list.
 * `read(item)` gives a value; what comes back holds { set }, { value }, { attribute } or { raw } for each name.
 */
export function settled(key, items, read) {
  const out = {}; let last = null;
  for (const item of items) {
    const type = typeOf(item.type); const v = read(item);
    if (type === 'GEOMETRY') { out[item.name] = { set: v ?? emptySet() }; last = item.name; } else if (!isFieldType(type)) out[item.name] = { raw: v ?? null };
    else {
      const field = asField(v ?? zeroOf(type), type);
      if (field.isConst) out[item.name] = { type, value: field.value };
      else if (last === null) out[item.name] = { type, value: single(field) };
      else { const id = `.a/${key}/${item.name}`; out[last] = { set: captured(out[last].set, id, type, item.domain ?? item.attribute_domain ?? 'POINT', field) }; out[item.name] = { type, attribute: id }; }
    }
  }
  return out;
}
/** Kept values as nodes take them. Objects in instances are looked up again. */
export function revived(values, run) {
  const out = {};
  for (const [name, v] of Object.entries(values)) out[name] = 'set' in v ? bound(v.set, run) : 'attribute' in v ? ATTRIBUTE(v.attribute, v.type) : 'raw' in v ? v.raw : constant(v.type, v.value);
  return out;
}
export function bound(set, run) {
  const inst = set?.instances; if (!inst) return set;
  let other = false;
  const refs = inst.refs.map((r) => {
    if (r?.set) { const inner = bound(r.set, run); if (inner !== r.set) { other = true; return { set: inner }; } return r; }
    if (!r?.object && !r?.collection) return r;
    other = true;
    if (r.object) { const o = run.doc?.objects?.find((x) => x.id === r.object); return o ? refOfObject(run, o) : null; }
    const c = run.doc?.collections?.find((x) => x.id === r.collection); return c ? refOfCollection(run, c) : null;
  });
  return other ? { ...set, instances: { ...withAttr(inst, '.none', null), refs } } : set;
}

/** A number for everything in a set's columns, to see whether it is still the same. */
export function printOf(set) {
  let h = 2166136261; const eat = (x) => { h = Math.imul(h ^ x, 16777619); };
  const bits = new Float64Array(1); const words = new Uint32Array(bits.buffer);
  const data = (d) => { eat(d.length); for (let i = 0; i < d.length; i++) { bits[0] = d[i]; eat(words[0]); eat(words[1]); } };
  const part = (p) => { for (const [name, a] of p.attrs) { for (let i = 0; i < name.length; i++) eat(name.charCodeAt(i)); data(a.data); } if (p.topo) { data(p.topo.edges); data(p.topo.faceStart); data(p.topo.cornerVert); } if (p.start) data(p.start); if (p.layers) p.layers.forEach((l) => part(l.curves)); };
  for (const kind of PARTS) if (set[kind] && kind !== 'volume') part(set[kind]);
  return h >>> 0;
}

// ─────────────── as bytes
const ARRAYS = { f4: Float32Array, f8: Float64Array, i4: Int32Array, u1: Uint8Array };
const MAGIC = 0x314e4742; // "BGN1"
/** Settled values as one run of bytes: a JSON head, then the columns. */
export function encodeValues(values) {
  const blocks = []; let size = 0;
  const put = (data, as = null) => {
    const kind = as ?? (data instanceof Int32Array ? 'i4' : data instanceof Uint8Array ? 'u1' : 'f4'); const raw = kind === 'f4' ? Float32Array.from(data) : kind === 'i4' ? Int32Array.from(data) : data; const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    blocks.push([size, bytes]); const at = size; size += (bytes.length + 7) & ~7; return [kind, at, raw.length];
  };
  const attrs = (map) => [...map].map(([name, a]) => [name, a.domain, a.type, put(a.data), a.as ?? null, a.vg ? 1 : 0]);
  const curves = (p) => ({ start: put(p.start), attrs: attrs(p.attrs), materials: p.materials });
  const grid = ({ name, grid: g }) => { const b = g.block; return { name, type: g.gridType, matrix: Array.from(g.matrix), background: g.background, cls: g.cls, block: b && { min: b.min, n: b.n, wide: b.wide, data: put(b.data), mask: put(b.mask) } }; };
  const ref = (r) => (r?.set ? { set: setOut(r.set) } : r?.object ? { object: r.object } : r?.collection ? { collection: r.collection } : null);
  const setOut = (s) => {
    const o = { name: s.name ?? '' };
    if (s.mesh) { const t = s.mesh.topo; o.mesh = { nv: t.nv, edges: put(t.edges), faceStart: put(t.faceStart), cornerVert: put(t.cornerVert), cornerEdge: put(t.cornerEdge), attrs: attrs(s.mesh.attrs), materials: s.mesh.materials, extra: s.mesh.extra?.topo === t ? { rest: s.mesh.extra.rest, smooth: s.mesh.extra.smooth } : null }; }
    if (s.curves) o.curves = curves(s.curves);
    if (s.points) o.points = { n: s.points.n, attrs: attrs(s.points.attrs), materials: s.points.materials };
    if (s.instances) o.instances = { refs: s.instances.refs.map(ref), handles: put(s.instances.handles), attrs: attrs(s.instances.attrs) };
    if (s.volume) o.volume = s.volume.grids.map(grid);
    if (s.gp) o.gp = { depth: s.gp.depth, materials: s.gp.materials, attrs: attrs(s.gp.attrs), layers: s.gp.layers.map(({ curves: c, ...l }) => ({ ...l, curves: curves(c) })) };
    return o;
  };
  const head = {};
  for (const [name, v] of Object.entries(values)) head[name] = 'set' in v ? { set: setOut(v.set) } : 'raw' in v ? { raw: typeof v.raw === 'object' ? null : v.raw } : v;
  const text = new TextEncoder().encode(JSON.stringify(head)); const base = (12 + text.length + 7) & ~7;
  const out = new Uint8Array(base + size); new DataView(out.buffer).setUint32(0, MAGIC, true); new DataView(out.buffer).setUint32(4, text.length, true); new DataView(out.buffer).setUint32(8, base, true);
  out.set(text, 12); for (const [at, bytes] of blocks) out.set(bytes, base + at);
  return out;
}
export function decodeValues(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || view.getUint32(0, true) !== MAGIC) throw new Error('This is not a bake of geometry nodes');
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + view.getUint32(4, true)))); const base = view.getUint32(8, true);
  const get = ([kind, at, n]) => { const A = ARRAYS[kind]; const raw = bytes.slice(base + at, base + at + n * A.BYTES_PER_ELEMENT); const data = new A(raw.buffer, 0, n); return kind === 'f4' ? Float64Array.from(data) : data; };
  const attrs = (list) => new Map(list.map(([name, domain, type, data, as, vg]) => [name, { ...attrOf(domain, type, get(data), as ?? undefined), ...(vg ? { vg: true } : {}) }]));
  const curves = (c) => ({ ...curvesPart(get(c.start), new Float64Array(0), { materials: c.materials }), attrs: attrs(c.attrs) });
  const setIn = (o) => {
    const s = { name: o.name };
    if (o.mesh) { const m = o.mesh; const topo = new Topo(m.nv, get(m.edges), get(m.faceStart), get(m.cornerVert), get(m.cornerEdge)); s.mesh = { kind: 'mesh', topo, attrs: attrs(m.attrs), materials: m.materials, extra: m.extra ? { topo, ...m.extra } : null }; }
    if (o.curves) s.curves = curves(o.curves);
    if (o.points) s.points = pointsPart(o.points.n, attrs(o.points.attrs), o.points.materials);
    if (o.instances) { const a = attrs(o.instances.attrs); s.instances = instancesPart(o.instances.refs.map((r) => (r?.set ? { set: setIn(r.set) } : r)), get(o.instances.handles), a.get('instance_transform').data, a); }
    if (o.volume) s.volume = volumePart(o.volume.map(({ name, block: b, ...g }) => ({ name, grid: new Grid(g.type, g.matrix, g.background, b && { ...b, data: g.type === 'VALUE' || g.type === 'VECTOR' ? Float32Array.from(get(b.data)) : get(b.data), mask: get(b.mask) }, g.cls) })));
    if (o.gp) s.gp = gpPart(o.gp.layers.map((l) => ({ ...l, curves: curves(l.curves) })), attrs(o.gp.attrs), o.gp.materials, o.gp.depth);
    return s;
  };
  const out = {}; for (const [name, v] of Object.entries(head)) out[name] = v.set ? { set: setIn(v.set) } : v;
  return out;
}
