// Fields: values that are worked out only where they are asked for — once for every element of a domain of some part.
// A field is one output of an op; an op has the fields it reads and a run(ctx, columns) that gives its output columns.
import { adapt, cached, domainSize } from './geometry.js';
import { coerce, column, converter, filled, readAt, WIDTH, zeroOf } from './types.js';

export class Field {
  constructor(type, op, out = 0) { this.type = type; this.op = op; this.out = out; }
  get isConst() { return this.op === null; }
}
export const constant = (type, value) => { const f = new Field(type, null); f.value = value; return f; };
export const isField = (x) => x instanceof Field;

/** Where a field is worked out: n elements of a domain, of a part or of nothing. */
export class Ctx {
  constructor(part, domain, n, more = {}) { this.part = part; this.domain = domain; this.n = n; this.kept = new Map(); Object.assign(this, more); }
  adapt(type, data, from, as) { return adapt(this.part, data, type, from, this.domain, as); }
}
/** The place for a domain of a part; the same one each time, so that what was worked out there is kept. */
export const ctxOf = (part, domain) => cached(part, `ctx_${domain}`, () => new Ctx(part, domain, domainSize(part, domain)));
/** A place that has only numbers: the points of a node that makes them. */
export const bareCtx = (n, domain = 'POINT') => new Ctx(null, domain, n);

/** An op over whole columns; `types` are its outputs'. Gives the output fields. */
export function makeOp(deps, types, run) {
  const op = { deps, types, run };
  return types.map((t, i) => new Field(t, op, i));
}
/** A field read straight from where it is asked for: run(ctx) → column, or null for nothing there. */
export const source = (type, run) => makeOp([], [type], (ctx) => [run(ctx)])[0];

export function evaluate(field, ctx) {
  if (field.op === null) return filled(field.type, field.value, ctx.n);
  const kept = ctx.kept.get(field.op);
  if (kept) return kept[field.out];
  const op = field.op;
  const columns = op.run(ctx, op.deps.map((d) => evaluate(d, ctx)));
  for (let i = 0; i < op.types.length; i++) columns[i] ??= filled(op.types[i], zeroOf(op.types[i]), ctx.n);
  ctx.kept.set(op, columns);
  return columns[field.out];
}
/** One value for the lot: what the field says where there is nothing to ask about. */
export function single(field) {
  if (field.op === null) return field.value;
  const w = WIDTH[field.type];
  return readAt(evaluate(field, new Ctx(null, 'POINT', 1)), w, 0);
}

/**
 * fn for each element. Values of one number come as numbers, the rest as lists made for that call. With one output fn gives
 * its value; with more, a list of them. Given nothing but constants, the answer is constant too.
 */
export function perElement(inputs, types, fn) {
  if (inputs.every((f) => f.isConst)) {
    const r = fn(...inputs.map((f) => f.value));
    return types.length === 1 ? [constant(types[0], r)] : types.map((t, i) => constant(t, r[i]));
  }
  const widths = inputs.map((f) => WIDTH[f.type]);
  return makeOp(inputs, types, (ctx, cols) => {
    const n = ctx.n;
    const out = types.map((t) => column(t, n));
    const k = inputs.length;
    if (types.length === 1 && WIDTH[types[0]] === 1 && widths.every((w) => w === 1) && k <= 3) {
      const [a, b, c] = cols; const o = out[0];
      if (k === 1) for (let i = 0; i < n; i++) o[i] = fn(a[i]);
      else if (k === 2) for (let i = 0; i < n; i++) o[i] = fn(a[i], b[i]);
      else for (let i = 0; i < n; i++) o[i] = fn(a[i], b[i], c[i]);
      return out;
    }
    const args = new Array(k);
    const w1 = types.map((t) => WIDTH[t]);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < k; j++) args[j] = readAt(cols[j], widths[j], i);
      const r = fn(...args);
      for (let o = 0; o < types.length; o++) {
        const v = types.length === 1 ? r : r[o];
        if (w1[o] === 1) out[o][i] = v;
        else { const d = out[o]; const w = w1[o]; for (let q = 0; q < w; q++) d[i * w + q] = v[q]; }
      }
    }
    return out;
  });
}

/** A field as another type; what cannot be turned into it gives that type's nothing. */
export function toType(field, type) {
  if (field.type === type) return field;
  const c = converter(field.type, type);
  return c ? perElement([field], [type], c)[0] : constant(type, zeroOf(type));
}
export const asField = (x, type) => (isField(x) ? toType(x, type) : constant(type, coerce(type, x)));

/** A field worked out on one domain, as any other domain sees it. `pick(ctx)` may send it to another part. */
export const onDomain = (field, domain) => (field.isConst ? field : homed(domain, makeOp([], [field.type], (ctx) => {
  if (!ctx.part) return [null];
  if (ctx.domain === domain) return [evaluate(field, ctx)];
  if (domainSize(ctx.part, domain) === undefined) return [null];
  return [adapt(ctx.part, evaluate(field, ctxOf(ctx.part, domain)), field.type, domain, ctx.domain)];
})[0]));
const homed = (domain, field) => { field.op.home = () => domain; return field; };

/** Which elements a selection field picks: their numbers. */
export function selected(field, ctx) {
  if (field.isConst) return field.value ? Int32Array.from({ length: ctx.n }, (_, i) => i) : new Int32Array(0);
  const data = evaluate(field, ctx);
  let n = 0; for (let i = 0; i < data.length; i++) if (data[i]) n++;
  const out = new Int32Array(n); n = 0;
  for (let i = 0; i < data.length; i++) if (data[i]) out[n++] = i;
  return out;
}
