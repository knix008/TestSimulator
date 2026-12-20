// Fields that read the place they are asked at: position, index, normal, named attributes.
import { controlFrames } from './curves.js';
import { meshNormals, normalDomain, pointAt, positions, domainSize, hasDomain } from './geometry.js';
import { ctxOf, evaluate, makeOp, source } from './field.js';
import { converter, gather, matParts, readAt, WIDTH } from './types.js';

/** A field worked out on one domain of the part it is asked on, then seen from the domain asked. */
export const onOwn = (type, kind, domain, make) => at(source(type, (ctx) => {
  if (!ctx.part || (kind && ctx.part.kind !== kind)) return null;
  const data = make(ctx.part, ctx);
  return data && (ctx.domain === domain ? data : ctx.adapt(type, data, domain));
}), () => domain);
/** Says on which domain of a part a source has its values by nature. */
const at = (field, home) => { field.op.home = home; return field; };
/** The one domain everything a field reads lives on, or null. */
export function fieldDomain(field, part) {
  const seen = new Set(); const homes = new Set(); const walk = (f) => { if (!f.op || seen.has(f.op)) return; seen.add(f.op); if (f.op.home) { const h = f.op.home(part); homes.add(h ?? '?'); } else if (!f.op.deps.length) homes.add('?'); f.op.deps.forEach(walk); };
  walk(field); const [one] = homes; return homes.size === 1 && one !== '?' ? one : null;
}

const layerOf = (ctx) => ctx.part?.kind === 'gp';
export const POSITION = at(source('VECTOR', (ctx) => {
  const { part, domain } = ctx;
  if (!part) return ctx.position ?? null;
  if (part.kind === 'instances') { const t = positions(part); const out = new Float64Array(part.n * 3); for (let i = 0; i < part.n; i++) out.set([t[i * 16 + 12], t[i * 16 + 13], t[i * 16 + 14]], i * 3); return out; }
  if (layerOf(ctx) || part.kind === 'volume') return null;
  return domain === 'POINT' ? positions(part) : ctx.adapt('VECTOR', positions(part), 'POINT');
}), (part) => (part.kind === 'instances' ? 'INSTANCE' : 'POINT'));
export const INDEX = source('INT', (ctx) => ctx.bare ? null : Int32Array.from({ length: ctx.n }, (_, i) => i + (ctx.first ?? 0)));
export const ID = source('INT', (ctx) => {
  const a = ctx.part?.attrs.get('id');
  if (a && (ctx.domain === 'POINT' || ctx.domain === 'INSTANCE')) { const data = a.domain === ctx.domain ? a.data : ctx.adapt(a.type, a.data, a.domain); if (data) return a.type === 'INT' ? data : Int32Array.from(data); }
  return evaluate(INDEX, ctx);
});
export const NORMAL = at(source('VECTOR', (ctx) => {
  const { part, domain } = ctx;
  if (part?.kind === 'mesh') return meshNormals(part, domain);
  if (part?.kind === 'curves') { const { n } = controlFrames(part); return domain === 'POINT' ? n : ctx.adapt('VECTOR', n, 'POINT'); }
  return null;
}), (part) => (part.kind === 'mesh' ? normalDomain(part) : 'POINT'));
export const INSTANCE = source('MATRIX', (ctx) => (ctx.part?.kind === 'instances' ? positions(ctx.part) : null));
export const HANDLE = source('VECTOR', (ctx) => { const side = ctx.side ?? 'left'; const a = ctx.part?.attrs.get(`handle_${side}`); return a?.type === 'VECTOR' ? a.data : ctx.part ? positions(ctx.part) : null; });

/** A named attribute as a type. Attributes live on one domain and are seen from all the others of their part. */
const readers = new Map();
export function ATTRIBUTE(name, type) {
  const key = `${type}\n${name}`;
  let f = readers.get(key);
  if (!f) { f = at(source(type, (ctx) => readNamed(ctx, name, type)), (part) => part.attrs.get(name)?.domain); if (readers.size > 5000) readers.clear(); readers.set(key, f); }
  return f;
}
export function readNamed(ctx, name, type) {
  const { part } = ctx;
  let a = part?.attrs.get(name);
  let data = a?.data;
  // A stroke sees what its layer carries.
  if (!a && part?.layer) { const l = part.layer.gp.attrs.get(name); if (l) { const w = WIDTH[l.type]; a = l; data = gather(l.data, w, new Int32Array(ctx.n).fill(part.layer.index)); return turned(a.type, type, data); } }
  if (!a) return null;
  data = a.domain === ctx.domain ? data : ctx.adapt(a.type, data, a.domain, a.as);
  return data && turned(a.type, type, data);
}
export function turned(from, to, data) {
  if (from === to) return data;
  const c = converter(from, to); if (!c) return null;
  const [a, b] = [WIDTH[from], WIDTH[to]]; const n = data.length / a;
  const out = to === 'INT' ? new Int32Array(n) : to === 'BOOLEAN' ? new Uint8Array(n) : new Float64Array(n * b);
  for (let i = 0; i < n; i++) { const v = c(readAt(data, a, i)); if (b === 1) out[i] = v; else out.set(v, i * b); }
  return out;
}
export const EXISTS = (name) => source('BOOLEAN', (ctx) => new Uint8Array(ctx.n).fill(ctx.part?.attrs.has(name) || ctx.part?.layer?.gp.attrs.has(name) ? 1 : 0));

/** A column with a fallback for each element when it is not there. */
export const numberField = (name, type, fallback, kind = null) => source(type, (ctx) => {
  if (!ctx.part || (kind && ctx.part.kind !== kind)) return null;
  const got = readNamed(ctx, name, type);
  if (got) return got;
  const w = WIDTH[type]; const out = type === 'INT' ? new Int32Array(ctx.n) : type === 'BOOLEAN' ? new Uint8Array(ctx.n) : new Float64Array(ctx.n * w);
  if (fallback) out.fill(fallback);
  return out;
});

/** Values asked at other elements: `index` counts elements of `domain`. Out of range gives nothing. */
export const pickAt = (field, index, domain, { clamp = false } = {}) => makeOp([index], [field.type], (ctx, [at]) => {
  if (!ctx.part || !hasDomain(ctx.part, domain)) return [null];
  const size = domainSize(ctx.part, domain);
  const data = evaluate(field, ctxOf(ctx.part, domain));
  return [gather(data, WIDTH[field.type], Int32Array.from(at, (i) => (clamp ? (size ? Math.max(0, Math.min(size - 1, i)) : -1) : i >= 0 && i < size ? i : -1)), field.type)];
})[0];
export { matParts, pointAt };
