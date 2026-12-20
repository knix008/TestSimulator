// Doing something to the parts of a geometry, to those inside its instances too.
import { gpPart, instancesPart, isEmptySet, joinParts, withAttr } from './geometry.js';
import { IDENTITY } from './types.js';
import { setOfRef } from './realize.js';
import { ATTRIBUTE } from './inputs.js';
import { Ctx, ctxOf } from './field.js';
import { domainSize } from './geometry.js';

/** fn(set) for a geometry and for every one its instances show. The instances themselves are left as they are. */
export function deep(set, fn) {
  const { instances, ...rest } = set;
  const out = isEmptySet(rest) ? { ...rest } : { ...fn(rest) };
  if (instances) { let changed = false; const refs = instances.refs.map((r) => { const inner = setOfRef(r); if (!inner) return r; changed = true; return { set: deep(inner, fn) }; }); const kept = changed ? { ...withAttr(instances, '.none', null), refs } : instances; out.instances = out.instances ? joinParts([kept, out.instances]) : kept; }
  return out;
}
/** Like deep(), for one kind of part. fn gives the new part, or null for none of it. */
export const deepPart = (set, kind, fn) => deep(set, (s) => { if (!s[kind]) return s; const made = fn(s[kind]); const out = { ...s }; if (made) out[kind] = made; else delete out[kind]; return out; });
/** Every layer's lines through fn(curves, layerIndex). Fields asked there see the layer's own values as well. */
export const eachLayer = (gp, fn) => gpPart(gp.layers.map((l, index) => ({ ...l, curves: plain(fn({ ...plain(l.curves), layer: { gp, index } }, index)) })), gp.attrs, gp.materials, gp.depth);
const plain = (part) => { const { layer, ...rest } = part; for (const k of Object.keys(rest)) if (k.startsWith('$')) delete rest[k]; return rest; };
/** What fn(curves) makes of the lines of each layer, as one instance a layer. */
export function byLayer(gp, kind, fn, { attrs = true, moved = false } = {}) {
  const refs = gp.layers.map((l) => { const part = l.curves.start.length > 1 ? fn({ ...l.curves, materials: l.curves.materials?.length ? l.curves.materials : gp.materials }) : null; return part ? { set: { name: '', [kind]: part } } : null; });
  return instancesPart(refs, Int32Array.from(refs, (_, i) => i), Float64Array.from(gp.layers.flatMap((l) => Array.from(moved && l.matrix ? l.matrix : IDENTITY))), attrs ? new Map([...gp.attrs].map(([k, a]) => [k, { ...a, domain: 'INSTANCE' }])) : new Map());
}
/** Each kind of part that has `domain`, gp by its layers' lines. */
export function eachPart(set, domain, fn) {
  const out = { ...set };
  for (const kind of ['mesh', 'curves', 'points', 'instances']) if (set[kind] && domainSize(set[kind], domain) !== undefined) out[kind] = fn(set[kind], ctxOf(set[kind], domain));
  if (set.gp) { if (domain === 'LAYER') out.gp = fn(set.gp, ctxOf(set.gp, 'LAYER')); else if (domain === 'POINT' || domain === 'CURVE') out.gp = eachLayer(set.gp, (c) => fn(c, ctxOf(c, domain))); }
  return out;
}
/** A column only the tree knows of, and the field that reads it. */
export const hidden = (n, name, type) => { const id = `.a/${n.key}/${name}`; return { id, field: ATTRIBUTE(id, type) }; };
export { Ctx };
