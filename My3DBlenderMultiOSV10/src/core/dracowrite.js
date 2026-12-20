// Meshes written in Draco's compressed form (bitstream 2.2), from the public specification. What is made here is read back with draco.js to learn the order
// in which its values go, so the two always agree.
import { areaNormal, edgebreakerOrder, octahedral, ransBits, uvGuesses } from './draco.js';

const next = (c) => (c % 3 === 2 ? c - 2 : c + 1);
const prev = (c) => (c % 3 === 0 ? c + 2 : c - 1);

class Out {
  constructor() { this.list = []; }

  u8(x) { this.list.push(x & 255); return this; }

  bytes(b) { for (const x of b) this.list.push(x); return this; }

  leb(x) { for (let v = x; ;) { const b = v % 128; v = Math.floor(v / 128); this.list.push(v ? b | 128 : b); if (!v) return this; } }

  i32(x) { for (let i = 0; i < 4; i++) this.list.push((x >> (8 * i)) & 255); return this; }

  f32(x) { return this.bytes(new Uint8Array(Float32Array.of(x).buffer)); }
}
class BitsOut {
  constructor() { this.list = []; this.n = 0; }

  put(value, bits) { for (let i = 0; i < bits; i++, this.n++) { if (!(this.n & 7)) this.list.push(0); if (Math.floor(value / 2 ** i) % 2) this.list[this.n >> 3] |= 1 << (this.n & 7); } }
}
function endOf(out, left) {
  const size = left < 2 ** 6 ? 1 : left < 2 ** 14 ? 2 : left < 2 ** 22 ? 3 : 4;
  const x = left + (size - 1) * 2 ** (size * 8 - 2);
  for (let i = 0; i < size; i++) out.push(Math.floor(x / 256 ** i) % 256);
  return out;
}
/** Yes and no, as bytes after the chance of a no. */
function bitStream(list) {
  const zeros = list.reduce((n, b) => n + (b ? 0 : 1), 0);
  const zero = list.length ? Math.max(1, Math.min(255, Math.round((zeros / list.length) * 256))) : 128;
  const out = [];
  let state = 4096;
  for (let i = list.length - 1; i >= 0; i--) {
    const size = list[i] ? 256 - zero : zero;
    if (state >= 4096 * size) { out.push(state % 256); state = Math.floor(state / 256); }
    state = Math.floor(state / size) * 256 + (state % size) + (list[i] ? 0 : 256 - zero);
  }
  return { zero, bytes: endOf(out, state - 4096) };
}
const putBits = (o, list) => { const s = bitStream(list); o.u8(s.zero).leb(s.bytes.length).bytes(s.bytes); };

/** How often each is there, so that they add up to `precision` and none that is there gets nothing. */
function shares(list, size, precision) {
  const count = new Float64Array(size);
  for (const s of list) count[s]++;
  const prob = new Uint32Array(size);
  let sum = 0;
  let big = 0;
  for (let i = 0; i < size; i++) { if (!count[i]) continue; prob[i] = Math.max(1, Math.round((count[i] / list.length) * precision)); sum += prob[i]; if (prob[i] > prob[big]) big = i; }
  if (sum > precision) {
    const order = [...prob.keys()].filter((i) => prob[i] > 1).sort((a, b) => prob[b] - prob[a]);
    while (sum > precision) for (const i of order) { if (sum <= precision) break; const cut = Math.min(prob[i] - 1, Math.max(1, Math.floor((prob[i] * (sum - precision)) / sum)), sum - precision); prob[i] -= cut; sum -= cut; }
  } else prob[big] += precision - sum;
  return prob;
}
function putTable(o, prob) {
  o.leb(prob.length);
  for (let i = 0; i < prob.length; i++) {
    const p = prob[i];
    if (!p) { let run = 0; while (run < 63 && i + run + 1 < prob.length && !prob[i + run + 1]) run++; o.u8((run << 2) | 3); i += run; continue; }
    const more = p < 64 ? 0 : p < 2 ** 14 ? 1 : 2;
    o.u8(((p & 63) << 2) | more);
    for (let k = 0; k < more; k++) o.u8(p >> (6 + 8 * k));
  }
}
function rans(list, prob, precision) {
  const cum = new Uint32Array(prob.length);
  for (let i = 1; i < prob.length; i++) cum[i] = cum[i - 1] + prob[i - 1];
  const out = [];
  let state = precision * 4;
  for (let i = list.length - 1; i >= 0; i--) {
    const p = prob[list[i]];
    while (state >= 1024 * p) { out.push(state % 256); state = Math.floor(state / 256); }
    state = Math.floor(state / p) * precision + (state % p) + cum[list[i]];
  }
  return endOf(out, state - precision * 4);
}
const bitsOf = (x) => (x ? Math.floor(Math.log2(x)) + 1 : 0);
/** Whole numbers from 0 up, `per` to a row: by their values or, where those are too many, by how long each row is. */
export function putSymbols(o, list, per) {
  if (!list.length) return;
  const top = list.reduce((a, b) => Math.max(a, b), 0);
  let raw = null;
  if (top < 2 ** 18) {
    const length = Math.max(1, Math.min(18, bitsOf(new Set(list).size)));
    const precision = 2 ** ransBits(length);
    const prob = shares(list, top + 1, precision);
    raw = new Out().u8(1).u8(length);
    putTable(raw, prob);
    const bytes = rans(list, prob, precision);
    raw.leb(bytes.length).bytes(bytes);
  }
  const tags = [];
  const bits = new BitsOut();
  for (let i = 0; i < list.length; i += per) {
    let n = 0;
    for (let k = 0; k < per; k++) n = Math.max(n, bitsOf(list[i + k]));
    n = Math.max(1, n);
    tags.push(n);
    for (let k = 0; k < per; k++) bits.put(list[i + k], n);
  }
  const tagged = new Out().u8(0);
  const prob = shares(tags, Math.max(...new Set(tags)) + 1, 4096);
  putTable(tagged, prob);
  const bytes = rans(tags, prob, 4096);
  tagged.leb(bytes.length).bytes(bytes).bytes(bits.list);
  o.bytes((raw && raw.list.length <= tagged.list.length ? raw : tagged).list);
}
const zig = (x) => (x < 0 ? -2 * x - 1 : 2 * x);

/** Corners of a mesh: what lies across each, and a vertex for every fan of faces, so that no two fans share one. Faces without an area are left out. */
function cornersOf(indices) {
  const list = [];
  for (let i = 0; i < indices.length; i += 3) if (indices[i] !== indices[i + 1] && indices[i + 1] !== indices[i + 2] && indices[i] !== indices[i + 2]) list.push(indices[i], indices[i + 1], indices[i + 2]);
  const row = Uint32Array.from(list);
  const opp = new Int32Array(row.length).fill(-1);
  const open = new Map();
  const span = row.reduce((a, b) => Math.max(a, b), 0) + 1;
  for (let c = 0; c < row.length; c++) {
    const [a, b] = [row[next(c)], row[prev(c)]];
    const there = open.get(b * span + a);
    if (there !== undefined) { opp[c] = there; opp[there] = c; open.delete(b * span + a); } else if (!open.has(a * span + b)) open.set(a * span + b, c);
  }
  const t = { row, opp, swingLeft: (c) => { const o = opp[next(c)]; return o < 0 ? -1 : next(o); }, swingRight: (c) => { const o = opp[prev(c)]; return o < 0 ? -1 : prev(o); }, right: (c) => opp[next(c)], left: (c) => opp[prev(c)] };
  const vertex = new Int32Array(row.length).fill(-1);
  const border = [];
  for (let c = 0; c < row.length; c++) {
    if (vertex[c] >= 0) continue;
    let from = c;
    let edge = false;
    for (let at = t.swingLeft(c); at !== c; at = t.swingLeft(at)) { if (at < 0) { edge = true; break; } from = at; }
    const id = border.length;
    border.push(edge);
    vertex[from] = id;
    for (let at = t.swingRight(from); at >= 0 && at !== from; at = t.swingRight(at)) vertex[at] = id;
  }
  return { ...t, vertex, border };
}

/** The faces in the order the reader will meet them, as corners, and the bytes that say how they hang together. */
function connectivity(t) {
  const faces = t.row.length / 3;
  const { opp, vertex, border } = t;
  const faceDone = new Uint8Array(faces);
  const done = new Uint8Array(border.length);
  const hole = new Int32Array(border.length).fill(-1);
  let holes = 0;
  // A hole's vertices: along its edges from any of them.
  const onward = (c) => { let at = next(c); while (opp[at] >= 0) at = next(opp[at]); return at; };
  for (let c = 0; c < opp.length; c++) {
    if (opp[c] >= 0 || hole[vertex[next(c)]] >= 0) continue;
    for (let at = c; hole[vertex[next(at)]] < 0; at = onward(at)) hole[vertex[next(at)]] = holes;
    holes++;
  }
  const holeDone = new Uint8Array(holes);
  const alongHole = (from, first) => {
    let at = prev(from);
    while (opp[at] >= 0) at = next(opp[at]);
    const v0 = vertex[from];
    if (first) done[v0] = 1;
    holeDone[hole[v0]] = 1;
    for (let v = vertex[prev(at)]; v !== v0; v = vertex[prev(at)]) { done[v] = 1; at = onward(at); }
  };
  const symbols = [];
  const corners = [];
  const inner = [];
  const starts = [];
  const splits = [];
  const splitAt = new Map();
  let splitCount = 0;
  const seen = (c) => c < 0 || faceDone[Math.floor(c / 3)] === 1;
  const meet = (c, right) => { if (c < 0) return; const f = Math.floor(c / 3); if (splitAt.has(f)) splits.push({ source: symbols.length, split: splitAt.get(f), right }); };
  const walk = (start) => {
    const stack = [start];
    while (stack.length) {
      let c = stack.at(-1);
      if (seen(c)) { stack.pop(); continue; }
      for (;;) {
        faceDone[Math.floor(c / 3)] = 1;
        corners.push(c);
        const v = vertex[c];
        if (!done[v]) { done[v] = 1; if (hole[v] < 0) { symbols.push(0); c = opp[next(c)]; continue; } }
        const [right, left] = [opp[next(c)], opp[prev(c)]];
        if (seen(right)) {
          meet(right, 1);
          if (seen(left)) { meet(left, 0); symbols.push(7); stack.pop(); break; }
          symbols.push(5); c = left;
        } else if (seen(left)) { meet(left, 0); symbols.push(3); c = right; } else {
          if (hole[v] >= 0 && !holeDone[hole[v]]) alongHole(c, false);
          splitCount++;
          splitAt.set(Math.floor(c / 3), symbols.length);
          symbols.push(1);
          stack[stack.length - 1] = left; stack.push(right);
          break;
        }
      }
    }
  };
  for (let f = 0; f < faces; f++) {
    if (faceDone[f]) continue;
    let start = -1;
    for (let i = 0; i < 3 && start < 0; i++) {
      const c = f * 3 + i;
      if (opp[c] < 0) start = c; else if (hole[vertex[c]] >= 0) { let at = c; for (let r = at; r >= 0; r = t.swingRight(r)) at = r; start = prev(at); }
    }
    starts.push(start < 0 ? 1 : 0);
    if (start < 0) {
      const c = f * 3;
      for (let i = 0; i < 3; i++) done[vertex[c + i]] = 1;
      faceDone[f] = 1;
      inner.push(next(c));
      const o = opp[next(c)];
      if (!seen(o)) walk(o);
    } else { alongHole(next(start), true); walk(start); }
  }
  corners.reverse();
  corners.push(...inner);
  const o = new Out();
  o.u8(0).leb(border.length).leb(faces).u8(0).leb(symbols.length).leb(splitCount).leb(splits.length);
  let last = 0;
  for (const s of splits) { o.leb(s.source - last).leb(s.source - s.split); last = s.source; }
  const edges = new BitsOut();
  for (const s of splits) edges.put(s.right, 1);
  o.bytes(edges.list);
  const bits = new BitsOut();
  for (let i = symbols.length - 1; i >= 0; i--) bits.put(symbols[i], symbols[i] ? 3 : 1);
  o.leb(bits.list.length).bytes(bits.list);
  putBits(o, starts);
  return { bytes: o.list, corners };
}

/** `attributes`: [{ role, id, components, values, bits (how finely numbers are kept; 0 keeps whole ones as they are) }], the places first.
 * `level` 0 keeps the order of the faces and only packs; above it the faces are put in an order that needs little to say. */
export function encodeDraco({ indices, attributes }, level = 6) {
  const points = attributes[0].values.length / attributes[0].components;
  const o = new Out().bytes([68, 82, 65, 67, 79, 2, 2, 1]);
  let rows;
  let order = null;
  if (level > 0 && indices.length) {
    const t = cornersOf(indices);
    if (t.row.length) {
      const c = connectivity(t);
      order = edgebreakerOrder(Uint8Array.from(c.bytes));
      o.u8(1).u8(0).u8(0).bytes(c.bytes);
      rows = order.corners.map((at) => { const from = c.corners[Math.floor(at / 3)]; return t.row[from - (from % 3) + ((from + at) % 3)]; });
    }
  }
  if (!order) {
    rows = Array.from({ length: points }, (_, i) => i);
    o.u8(0).u8(0).u8(0).leb(indices.length / 3).leb(points).u8(0);
    let last = 0;
    putSymbols(o, Array.from(indices, (x) => { const d = x - last; last = x; return d < 0 ? -2 * d + 1 : 2 * d; }), 1);
  }
  o.u8(1);
  if (order) o.u8(255).u8(0).u8(0);
  // Only fractions are made coarser; whole numbers stay as they are.
  const kinds = attributes.map((a) => (a.role === 1 ? 3 : a.bits && a.values instanceof Float32Array ? 2 : 1));
  const TYPE = { Uint8Array: 2, Uint16Array: 4, Uint32Array: 6, Float32Array: 9 };
  o.leb(attributes.length);
  attributes.forEach((a) => o.u8(a.role).u8(TYPE[a.values.constructor.name] ?? 9).u8(a.components).u8(a.normalized ? 1 : 0).leb(a.id));
  for (const k of kinds) o.u8(k);
  const count = rows.length;
  const value = order?.value;
  const table = order?.table;
  let place = null;
  const after = new Out();
  attributes.forEach((a, index) => {
    const n = a.components;
    if (kinds[index] === 3) {
      const oct = octahedral(2 ** a.bits - 1);
      const whole = new Int32Array(count * 2);
      rows.forEach((row, i) => {
        const v = [a.values[row * 3], a.values[row * 3 + 1], a.values[row * 3 + 2]];
        const sum = Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]);
        const w = sum < 1e-6 ? [oct.center, 0, 0] : [Math.round((v[0] / sum) * oct.center), Math.round((v[1] / sum) * oct.center), 0];
        if (Math.abs(w[0]) + Math.abs(w[1]) > oct.center) w[1] -= Math.sign(w[1]) * (Math.abs(w[0]) + Math.abs(w[1]) - oct.center);
        w[2] = (oct.center - Math.abs(w[0]) - Math.abs(w[1])) * (v[2] < 0 ? -1 : 1);
        const c = oct.coords(w);
        whole[i * 2] = c[0]; whole[i * 2 + 1] = c[1];
      });
      const tries = [];
      const plain = new Out().u8(0).u8(3).u8(1);
      const fixes = [];
      for (let i = 0; i < count; i++) fixes.push(...oct.correction(whole[i * 2], whole[i * 2 + 1], i ? whole[i * 2 - 2] : 0, i ? whole[i * 2 - 1] : 0));
      putSymbols(plain, fixes, 2);
      plain.i32(2 ** a.bits - 1).i32(oct.center);
      tries.push(plain);
      if (order && place && level >= 4) {
        const flips = [];
        const list = [];
        const small = (c) => Math.abs(c[0] > oct.center ? oct.quantized - c[0] : c[0]) + Math.abs(c[1] > oct.center ? oct.quantized - c[1] : c[1]);
        for (let i = 0; i < count; i++) {
          const v = oct.whole(areaNormal(table, order.corners[i], place));
          const [p, q] = [oct.coords(v), oct.coords(v.map((x) => -x))];
          const [c, d] = [oct.correction(whole[i * 2], whole[i * 2 + 1], ...p), oct.correction(whole[i * 2], whole[i * 2 + 1], ...q)];
          const turned = small(d) < small(c);
          flips.push(turned ? 1 : 0);
          list.push(...(turned ? d : c));
        }
        const w = new Out().u8(6).u8(3).u8(1);
        putSymbols(w, list, 2);
        w.i32(2 ** a.bits - 1).i32(oct.center);
        putBits(w, flips);
        tries.push(w);
      }
      o.bytes(tries.reduce((x, y) => (y.list.length < x.list.length ? y : x)).list);
      after.u8(a.bits);
      return;
    }
    const whole = new Float64Array(count * n);
    if (kinds[index] === 2) {
      const low = new Array(n).fill(Infinity);
      const high = new Array(n).fill(-Infinity);
      for (let i = 0; i < a.values.length; i++) { low[i % n] = Math.min(low[i % n], a.values[i]); high[i % n] = Math.max(high[i % n], a.values[i]); }
      const range = Math.max(...high.map((h, k) => h - low[k])) || 1;
      const top = 2 ** a.bits - 1;
      rows.forEach((row, i) => { for (let k = 0; k < n; k++) whole[i * n + k] = Math.floor(((a.values[row * n + k] - low[k]) / range) * top + 0.5); });
      for (const x of low) after.f32(x);
      after.f32(range).u8(a.bits);
    } else rows.forEach((row, i) => { for (let k = 0; k < n; k++) whole[i * n + k] = a.values[row * n + k]; });
    const [low, high] = whole.reduce(([l, h], x) => [Math.min(l, x), Math.max(h, x)], [Infinity, -Infinity]);
    const span = 1 + high - low;
    const fix = (guess, x) => { let d = x - Math.max(low, Math.min(high, guess)); if (d > span / 2) d -= span; else if (d < -span / 2) d += span; return zig(d); };
    const make = (method, guesses) => { const w = new Out().u8(method).u8(1).u8(1); const list = new Array(count * n); for (let i = 0; i < count; i++) { const g = guesses(i); for (let k = 0; k < n; k++) list[i * n + k] = fix(g[k], whole[i * n + k]); } putSymbols(w, list, n); return w; };
    const row = (i) => (i < 0 ? new Float64Array(n) : whole.subarray(i * n, i * n + n));
    const tries = [];
    tries.push(make(0, (i) => row(i - 1)).i32(low).i32(high));
    if (order) {
      tries.push(make(1, (i) => {
        const c = i ? table.opposite(order.corners[i]) : -1;
        if (c < 0) return row(i - 1);
        const [p, q, r] = [value[table.vertex[c]], value[table.vertex[next(c)]], value[table.vertex[prev(c)]]];
        return p < i && q < i && r < i ? Array.from({ length: n }, (_, k) => whole[q * n + k] + whole[r * n + k] - whole[p * n + k]) : row(i - 1);
      }).i32(low).i32(high));
      if (a.role === 3 && n === 2 && place && level >= 4) {
        const sides = [];
        const w = make(5, (i) => {
          const c = order.corners[i];
          const [p, q] = [value[table.vertex[next(c)]], value[table.vertex[prev(c)]]];
          const two = p < i && q < i ? uvGuesses(place(c), place(next(c)), place(prev(c)), row(p), row(q)) : null;
          if (!two) return p < i ? row(p) : row(i - 1);
          if (!two[2]) return two[0];
          const far = (g) => (g[0] - whole[i * 2]) ** 2 + (g[1] - whole[i * 2 + 1]) ** 2;
          const side = far(two[0]) < far(two[1]) ? 1 : 0;
          sides.push(side);
          return two[side ? 0 : 1];
        });
        // Read from the last to the first, each as whether it is like the one before.
        sides.reverse();
        w.i32(sides.length);
        putBits(w, sides.map((s, i) => (s === (i ? sides[i - 1] : 1) ? 1 : 0)));
        tries.push(w.i32(low).i32(high));
      }
    }
    o.bytes(tries.reduce((x, y) => (y.list.length < x.list.length ? y : x)).list);
    if (a.role === 0 && order) place = (c) => { const i = value[table.vertex[c]] * 3; return [whole[i], whole[i + 1], whole[i + 2]]; };
  });
  // `rows`: which of the points given is the nth one read back; points come in the order the faces are told in, their values in one of their own.
  return Object.assign(Uint8Array.from([...o.list, ...after.list]), { rows: value ? Array.from(value).filter((i) => i >= 0).map((i) => rows[i]) : rows });
}
