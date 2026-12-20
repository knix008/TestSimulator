// Doing something to the parts of a geometry, to those inside its instances too.
import { gpPart, isEmptySet, withAttr } from './geometry.js';
import { setOfRef } from './realize.js';
import { ATTRIBUTE } from './inputs.js';
import { Ctx, ctxOf } from './field.js';
import { domainSize } from './geometry.js';

/** fn(set) for a geometry and for every one its instances show. The instances themselves are left as they are. */
export function deep(set, fn) {
  const { instances, ...rest } = set;
  const out = isEmptySet(rest) ? { ...rest } : { ...fn(rest) };
  if (instances) { let changed = false; const refs = instances.refs.map((r) => { const inner = setOfRef(r); if (!inner) return r; changed = true; return { set: deep(inner, fn) }; }); out.instances = changed ? { ...withAttr(instances, '.none', null), refs } : instances; }
  return out;
}
/** Like deep(), for one kind of part. fn gives the new part, or null for none of it. */
export const deepPart = (set, kind, fn) => deep(set, (s) => { if (!s[kind]) return s; const made = fn(s[kind]); const out = { ...s }; if (made) out[kind] = made; else delete out[kind]; return out; });
/** Every layer's lines through fn(curves, layerIndex). Fields asked there see the layer's own values as well. */
export const eachLayer = (gp, fn) => gpPart(gp.layers.map((l, index) => ({ ...l, curves: plain(fn({ ...plain(l.curves), layer: { gp, index } }, index)) })), gp.attrs, gp.materials, gp.depth);
const plain = (part) => { const { layer, ...rest } = part; for (const k of Object.keys(rest)) if (k.startsWith('$')) delete rest[k]; return rest; };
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
