// Changes of a shared document, the same algebra as the server's (src/docs.rs): a list of steps
// {i: text, a?} (insert), {k: n, a?} (keep n, setting attributes; null takes one away), {d: n} (delete).
// Lengths count UTF-16 units, as a browser does. A document is a list of inserts that ends with a line
// end; what a line is (heading, list item …) is an attribute of its line end.

const size = (s) => (s.i !== undefined ? s.i.length : s.k ?? s.d);
const EMPTY = Object.freeze({});

/** Attributes in one order, so that equal ones read the same; undefined when there are none. */
export function attrsOf(a) {
  const keys = Object.keys(a ?? EMPTY).sort();
  return keys.length ? Object.fromEntries(keys.map((k) => [k, a[k]])) : undefined;
}
export function sameAttrs(a, b) {
  if (a === b) return true;
  const x = Object.keys(a ?? EMPTY);
  const y = Object.keys(b ?? EMPTY);
  return x.length === y.length && x.every((k) => a[k] === b?.[k]);
}

export const insert = (i, a) => { const at = attrsOf(a); return at ? { i, a: at } : { i }; };
export const keep = (k, a) => { const at = attrsOf(a); return at ? { k, a: at } : { k }; };

/** Adds a step, joined to the last one where they are alike (an insert goes before a delete at the same place). */
export function push(list, s) {
  if (!size(s)) return list;
  const last = list[list.length - 1];
  if (last) {
    if (last.d !== undefined && s.d !== undefined) { list[list.length - 1] = { d: last.d + s.d }; return list; }
    if (last.k !== undefined && s.k !== undefined && sameAttrs(last.a, s.a)) { list[list.length - 1] = keep(last.k + s.k, last.a); return list; }
    if (last.i !== undefined && s.i !== undefined && sameAttrs(last.a, s.a)) { list[list.length - 1] = insert(last.i + s.i, last.a); return list; }
    if (last.d !== undefined && s.i !== undefined) { list.pop(); push(list, s); list.push(last); return list; }
  }
  list.push(s);
  return list;
}

/** Steps that keep the rest as it is say nothing. */
export function trim(list) {
  while (list.length && list[list.length - 1].k !== undefined && !list[list.length - 1].a) list.pop();
  return list;
}

/** A list of steps read piece by piece. */
class Steps {
  constructor(list) { this.list = list; this.at = 0; this.done = 0; }
  get left() { const s = this.list[this.at]; return s ? size(s) - this.done : 0; }
  get kind() { const s = this.list[this.at]; return !s ? '' : s.i !== undefined ? 'i' : s.k !== undefined ? 'k' : 'd'; }
  take(n = Infinity) {
    const s = this.list[this.at];
    const from = this.done;
    const count = Math.min(n, size(s) - from);
    if (from + count >= size(s)) { this.at += 1; this.done = 0; } else this.done += count;
    if (s.i !== undefined) return from === 0 && count === s.i.length ? s : insert(s.i.slice(from, from + count), s.a);
    return s.k !== undefined ? keep(count, s.a) : { d: count };
  }
}

/** The length of a document (its inserts). */
export const lengthOf = (doc) => doc.reduce((n, s) => n + (s.i?.length ?? 0), 0);
export const textOf = (doc) => doc.map((s) => s.i ?? '').join('');

function setAttrs(have, set, keepNull) {
  if (!set) return have;
  const out = { ...have, ...set };
  if (!keepNull) for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  return out;
}

/** `a`, then `b`: one change (or, when `a` is a document, the document after `b`). */
export function compose(a, b) {
  const x = new Steps(a);
  const y = new Steps(b);
  const out = [];
  while (x.kind || y.kind) {
    if (y.kind === 'i') { push(out, y.take()); continue; }
    if (x.kind === 'd') { push(out, x.take()); continue; }
    if (!y.kind) { push(out, x.take()); continue; }
    if (!x.kind) { push(out, y.take()); continue; }
    const n = Math.min(x.left, y.left);
    const p = x.take(n);
    const q = y.take(n);
    if (q.k !== undefined) push(out, p.i !== undefined ? insert(p.i, setAttrs(p.a, q.a, false)) : keep(n, setAttrs(p.a, q.a, true)));
    else if (p.k !== undefined) push(out, q);
  }
  return trim(out);
}

/** `b`, made against the same text as `a`, as it is after `a` was applied. `first`: of two inserts at
 *  the same place (or two values of an attribute) a's counts as the earlier. */
export function transform(a, b, first) {
  const x = new Steps(a);
  const y = new Steps(b);
  const out = [];
  while (y.kind) {
    if (x.kind === 'i' && (first || y.kind !== 'i')) { push(out, { k: x.take().i.length }); continue; }
    if (y.kind === 'i' || !x.kind) { push(out, y.take()); continue; }
    const n = Math.min(x.left, y.left);
    const p = x.take(n);
    const q = y.take(n);
    if (p.d !== undefined) continue;
    if (q.d !== undefined) { push(out, q); continue; }
    let left = q.a;
    if (first && p.a && q.a) left = Object.fromEntries(Object.entries(q.a).filter(([k]) => !(k in p.a)));
    push(out, keep(n, left));
  }
  return trim(out);
}

/** The change that takes `change` (made against the document `base`) back. */
export function invert(change, base) {
  const doc = new Steps(base);
  const out = [];
  for (const s of change) {
    if (s.i !== undefined) { push(out, { d: s.i.length }); continue; }
    let left = size(s);
    while (left > 0 && doc.kind) {
      const piece = doc.take(left);
      left -= piece.i.length;
      if (s.d !== undefined) push(out, piece);
      else push(out, keep(piece.i.length, s.a && Object.fromEntries(Object.keys(s.a).filter((k) => (piece.a?.[k] ?? null) !== s.a[k]).map((k) => [k, piece.a?.[k] ?? null]))));
    }
  }
  return trim(out);
}

const high = (text, i) => { const c = text.charCodeAt(i); return c >= 0xd800 && c <= 0xdbff; };
const low = (text, i) => { const c = text.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; };

/** The change that makes the document `to` out of `from`: what is alike at both ends stays. */
export function diff(from, to) {
  const x = textOf(from);
  const y = textOf(to);
  const spans = (doc) => { const out = []; for (const s of doc) for (let i = 0; i < s.i.length; i += 1) out.push(s.a); return out; };
  const ax = spans(from);
  const ay = spans(to);
  const same = (i, j) => x[i] === y[j] && sameAttrs(ax[i], ay[j]);
  const most = Math.min(x.length, y.length);
  let head = 0;
  while (head < most && same(head, head)) head += 1;
  if (head && high(x, head - 1)) head -= 1;
  let tail = 0;
  while (tail < most - head && same(x.length - 1 - tail, y.length - 1 - tail)) tail += 1;
  if (tail && low(x, x.length - tail)) tail -= 1;
  const out = [];
  push(out, { k: head });
  // Where only attributes changed, the text stays (others may be writing in it).
  if (x.length === y.length && x.slice(head, x.length - tail) === y.slice(head, y.length - tail)) {
    for (let i = head; i < x.length - tail; i += 1) {
      const set = {};
      for (const k of Object.keys(ax[i] ?? EMPTY)) if (!(k in (ay[i] ?? EMPTY))) set[k] = null;
      for (const [k, v] of Object.entries(ay[i] ?? EMPTY)) if (ax[i]?.[k] !== v) set[k] = v;
      push(out, keep(1, set));
    }
    return trim(out);
  }
  for (let i = head; i < y.length - tail; i += 1) push(out, insert(y[i], ay[i]));
  push(out, { d: x.length - tail - head });
  return trim(out);
}

/** Where a place in the text is after a change. `after`: text inserted right there goes before it. */
export function moved(change, at, after = true) {
  let old = 0;
  let next = 0;
  for (const s of change) {
    if (old > at || (!after && old === at)) break;
    if (s.k !== undefined) {
      if (old + s.k > at) return next + (at - old);
      old += s.k;
      next += s.k;
    } else if (s.i !== undefined) next += s.i.length;
    else {
      if (old + s.d > at) return next;
      old += s.d;
    }
  }
  return next + Math.max(0, at - old);
}

/** A part of a document. */
export function slice(doc, from, to = Infinity) {
  const out = [];
  let at = 0;
  for (const s of doc) {
    const end = at + s.i.length;
    if (end > from && at < to) push(out, insert(s.i.slice(Math.max(0, from - at), Math.min(s.i.length, to - at)), s.a));
    at = end;
    if (at >= to) break;
  }
  return out;
}

/** The document's lines: [{ from, to (the place of its line end), runs: [{ i, a }], a (of the line) }]. */
export function linesOf(doc) {
  const out = [];
  let runs = [];
  let from = 0;
  let at = 0;
  for (const s of doc) {
    let start = 0;
    for (let nl = s.i.indexOf('\n'); nl >= 0; nl = s.i.indexOf('\n', start)) {
      if (nl > start) runs.push(insert(s.i.slice(start, nl), inlineOf(s.a)));
      out.push({ from, to: at + nl, runs, a: s.a ?? EMPTY });
      runs = [];
      from = at + nl + 1;
      start = nl + 1;
    }
    if (start < s.i.length) runs.push(insert(s.i.slice(start), inlineOf(s.a)));
    at += s.i.length;
  }
  if (runs.length) out.push({ from, to: at, runs, a: EMPTY });
  return out;
}

export const INLINE = ['b', 'i', 'u', 's', 'c', 'link', 'fg', 'bg'];
export const LINE = ['h', 'list', 'quote', 'pre', 'align', 'indent'];
const only = (names) => (a) => attrsOf(Object.fromEntries(Object.entries(a ?? EMPTY).filter(([k]) => names.includes(k))));
export const inlineOf = only(INLINE);
export const lineOf = only(LINE);
