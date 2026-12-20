// Meshes in Draco's compressed form (bitstream 2.2), read. Written from the public bitstream specification; no file access, no WebAssembly.
// decodeDraco(bytes) → { points, indices: Uint32Array, attributes: Map(id → { components, type, normalized, values: one row per point }) }.

const next = (c) => (c % 3 === 2 ? c - 2 : c + 1);
const prev = (c) => (c % 3 === 0 ? c + 2 : c - 1);
export const DRACO_ARRAYS = { 1: Int8Array, 2: Uint8Array, 3: Int16Array, 4: Uint16Array, 5: Int32Array, 6: Uint32Array, 9: Float32Array, 10: Float64Array, 11: Uint8Array };

class Bytes {
  constructor(data) { this.data = data; this.at = 0; this.view = new DataView(data.buffer, data.byteOffset, data.byteLength); }

  u8() { if (this.at >= this.data.length) throw new Error('The compressed mesh ends too early'); return this.data[this.at++]; }

  i8() { return (this.u8() << 24) >> 24; }

  u16() { this.at += 2; return this.view.getUint16(this.at - 2, true); }

  i32() { this.at += 4; return this.view.getInt32(this.at - 4, true); }

  u32() { this.at += 4; return this.view.getUint32(this.at - 4, true); }

  f32() { this.at += 4; return this.view.getFloat32(this.at - 4, true); }

  leb() { let [out, scale] = [0, 1]; for (;;) { const b = this.u8(); out += (b & 127) * scale; if (b < 128) return out; scale *= 128; } }

  take(n) { if (this.at + n > this.data.length) throw new Error('The compressed mesh ends too early'); this.at += n; return this.data.subarray(this.at - n, this.at); }
}
/** Bits, the low ones of each byte first. */
class Bits {
  constructor(data, at = 0) { this.data = data; this.bit = at * 8; }

  read(n) { let out = 0; for (let i = 0; i < n; i++, this.bit++) out += ((this.data[this.bit >> 3] >> (this.bit & 7)) & 1) * 2 ** i; return out; }
}
/** The entropy coder's state, read backwards from the end of its bytes. */
class Ans {
  constructor(buf, base) {
    this.buf = buf;
    const n = buf.length;
    if (!n) { this.at = 0; this.state = base; return; }
    const size = (buf[n - 1] >> 6) + 1;
    let x = 0;
    for (let i = 0; i < size; i++) x += buf[n - size + i] * 256 ** i;
    this.at = n - size;
    this.state = (x % 2 ** (size * 8 - 2)) + base;
  }

  bit(zero) {
    const p = 256 - zero;
    if (this.state < 4096 && this.at > 0) this.state = this.state * 256 + this.buf[--this.at];
    const rest = this.state & 255;
    const whole = (this.state >>> 8) * p;
    if (rest < p) { this.state = whole + rest; return 1; }
    this.state = this.state - whole - p;
    return 0;
  }

  symbol(t) {
    while (this.state < t.base && this.at > 0) this.state = this.state * 256 + this.buf[--this.at];
    const rest = this.state % t.precision;
    const s = t.lut[rest];
    this.state = Math.floor(this.state / t.precision) * t.prob[s] + rest - t.cum[s];
    return s;
  }
}
function symbolTable(r, precision) {
  const count = r.leb();
  const prob = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const b = r.u8();
    const token = b & 3;
    if (token === 3) { i += b >> 2; continue; }
    let p = b >> 2;
    for (let j = 0; j < token; j++) p += r.u8() * 2 ** (8 * (j + 1) - 2);
    prob[i] = p;
  }
  const cum = new Uint32Array(count);
  const lut = new Uint32Array(precision);
  let at = 0;
  for (let i = 0; i < count; i++) { cum[i] = at; lut.fill(i, at, at + prob[i]); at += prob[i]; }
  return { prob, cum, lut, precision, base: precision * 4 };
}
export const ransBits = (length) => Math.max(12, Math.min(20, Math.floor((3 * length) / 2)));
function symbols(r, count, components) {
  const out = new Uint32Array(count);
  if (!count) return out;
  if (r.u8() === 0) {
    const table = symbolTable(r, 4096);
    const ans = new Ans(r.take(r.leb()), table.base);
    const bits = new Bits(r.data, r.at);
    for (let i = 0; i < count; i += components) { const n = ans.symbol(table); for (let j = 0; j < components; j++) out[i + j] = bits.read(n); }
    r.at = Math.ceil(bits.bit / 8);
    return out;
  }
  const table = symbolTable(r, 2 ** ransBits(r.u8()));
  const ans = new Ans(r.take(r.leb()), table.base);
  for (let i = 0; i < count; i++) out[i] = ans.symbol(table);
  return out;
}
const unzig = (x) => (x & 1 ? -((x - 1) / 2) - 1 : x / 2);

function skipMetadata(r) {
  const element = () => {
    for (let n = r.leb(); n > 0; n--) { r.take(r.u8()); r.take(r.u8()); }
    for (let n = r.leb(); n > 0; n--) { r.take(r.u8()); element(); }
  };
  for (let n = r.leb(); n > 0; n--) { r.leb(); element(); }
  element();
}

/** Corners, what lies across each, and the vertex each is at: of the positions, or of an attribute cut along its seams. */
class Corners {
  constructor(opposite, vertex) { this.opp = opposite; this.vertex = vertex; this.seam = null; this.first = null; this.onSeam = null; this.base = this; }

  opposite(c) { return this.seam?.[c] ? -1 : this.opp[c]; }

  right(c) { return this.opposite(next(c)); }

  left(c) { return this.opposite(prev(c)); }

  swingRight(c) { const o = this.opposite(prev(c)); return o < 0 ? -1 : prev(o); }

  swingLeft(c) { const o = this.opposite(next(c)); return o < 0 ? -1 : next(o); }

  boundary(v) {
    const c = this.first[v] ?? -1;
    return c < 0 || (this.onSeam ? this.onSeam[this.base.vertex[c]] === 1 : this.swingLeft(c) < 0);
  }
}

function edgebreaker(r) {
  const valence = r.u8();
  if (valence !== 0 && valence !== 2) throw new Error('A kind of compressed mesh that is no longer in use');
  const vertexCount = r.leb();
  const faces = r.leb();
  const layers = r.u8();
  const symbolCount = r.leb();
  const room = vertexCount + r.leb();
  const splits = [];
  let last = 0;
  for (let n = r.leb(); n > 0; n--) { const source = r.leb() + last; splits.push({ source, split: source - r.leb() }); last = source; }
  const edges = new Bits(r.data, r.at);
  for (const s of splits) s.right = edges.read(1);
  r.at = Math.ceil(edges.bit / 8);

  const plain = valence === 0 ? new Bits(r.take(r.leb())) : null;
  const startZero = r.u8();
  const start = new Ans(r.take(r.leb()), 4096);
  const seams = Array.from({ length: layers }, () => ({ zero: r.u8(), ans: new Ans(r.take(r.leb()), 4096) }));
  const contexts = [];
  if (!plain) for (let i = 0; i < 6; i++) { const n = r.leb(); contexts.push({ left: n, list: symbols(r, n, 1) }); }

  const opp = new Int32Array(faces * 3).fill(-1);
  const vertex = new Int32Array(faces * 3).fill(-1);
  const first = new Int32Array(room).fill(-1);
  const hole = new Uint8Array(room).fill(1);
  const degree = new Int32Array(room);
  const table = new Corners(opp, vertex);
  table.first = first;
  const join = (a, b) => { opp[a] = b; opp[b] = a; };
  const map = (c, v) => { vertex[c] = v; first[v] = c; };
  const stack = [];
  const waiting = new Map();
  let added = -1;
  let context = -1;
  for (let i = 0; i < symbolCount; i++) {
    let symbol;
    if (plain) { symbol = plain.read(1); if (symbol) symbol |= plain.read(2) << 1; } else symbol = context < 0 ? 7 : [0, 1, 3, 5, 7][contexts[context].list[--contexts[context].left]];
    const c = i * 3;
    let [v, n, p] = [0, 0, 0];
    if (symbol === 0) {
      const a = stack.at(-1);
      let b = prev(a);
      while (opp[b] >= 0) b = prev(opp[b]);
      [v, n, p] = [vertex[next(a)], vertex[next(b)], vertex[prev(a)]];
      join(a, c + 1); join(b, c + 2);
      stack[stack.length - 1] = c;
      degree[n]++; degree[p]++;
      hole[v] = 0;
      map(c, v); map(c + 1, n); map(c + 2, p);
    } else if (symbol === 1) {
      const b = stack.pop();
      if (waiting.has(i)) stack.push(waiting.get(i));
      const a = stack.at(-1);
      [v, n, p] = [vertex[prev(a)], vertex[next(a)], vertex[prev(b)]];
      join(a, c + 2); join(b, c + 1);
      stack[stack.length - 1] = c;
      const gone = vertex[next(b)];
      degree[v] += degree[gone];
      degree[n]++; degree[p]++;
      map(c, v); map(c + 1, n); map(c + 2, p);
      if (gone !== v) {
        for (let at = next(b), guard = 0; at >= 0 && guard <= faces * 3; at = table.swingLeft(at), guard++) map(at, v);
        first[gone] = -1;
      }
    } else if (symbol === 7) {
      stack.push(c);
      [v, n, p] = [added + 1, added + 2, added + 3];
      added += 3;
      degree[v] += 2; degree[n] += 2; degree[p] += 2;
      map(c, v); map(c + 1, n); map(c + 2, p);
    } else {
      const a = stack.at(-1);
      join(symbol === 5 ? c + 2 : c + 1, a);
      stack[stack.length - 1] = c;
      const fresh = ++added;
      if (symbol === 5) [v, n, p] = [vertex[prev(a)], vertex[next(a)], fresh]; else [v, n, p] = [vertex[next(a)], fresh, vertex[prev(a)]];
      degree[v]++; degree[n]++; degree[p]++; degree[fresh]++;
      map(c, v); map(c + 1, n); map(c + 2, p);
    }
    context = Math.max(2, Math.min(7, degree[n])) - 2;
    if (symbol > 1) {
      const id = symbolCount - i - 1;
      while (splits.length && splits.at(-1).source === id) { const s = splits.pop(); const top = stack.at(-1); waiting.set(symbolCount - s.split - 1, s.right ? next(top) : prev(top)); }
    }
  }
  for (let at = symbolCount * 3; stack.length;) {
    const a = stack.pop();
    if (!start.bit(startZero)) continue;
    let b = prev(a);
    while (opp[b] >= 0) b = prev(opp[b]);
    let c = next(a);
    while (opp[c] >= 0) c = next(opp[c]);
    const [x, y, z] = [vertex[next(b)], vertex[next(c)], vertex[next(a)]];
    join(at, a); join(at + 1, b); join(at + 2, c);
    map(at, x); map(at + 1, y); map(at + 2, z);
    hole[x] = 0; hole[y] = 0; hole[z] = 0;
    at += 3;
  }
  const cut = seams.map(({ zero, ans }) => {
    const t = new Corners(opp, new Int32Array(faces * 3).fill(-1));
    Object.assign(t, { seam: new Uint8Array(faces * 3), onSeam: new Uint8Array(room), base: table, zero, ans });
    return t;
  });
  if (cut.length) for (let c = 0; c < faces * 3; c++) {
    const o = opp[c];
    if (o >= 0 && o < c) continue;
    for (const t of cut) {
      if (o >= 0 && !t.ans.bit(t.zero)) continue;
      t.seam[c] = 1;
      t.onSeam[vertex[next(c)]] = 1; t.onSeam[vertex[prev(c)]] = 1;
      if (o >= 0) { t.seam[o] = 1; t.onSeam[vertex[next(o)]] = 1; t.onSeam[vertex[prev(o)]] = 1; }
    }
  }
  for (let v = 0; v < room; v++) {
    if (!hole[v] || first[v] < 0) continue;
    let c = first[v];
    for (let at = table.swingLeft(c); at >= 0 && at !== first[v]; at = table.swingLeft(at)) c = at;
    first[v] = c;
  }
  for (const t of cut) {
    const firsts = [];
    for (let v = 0; v < room; v++) {
      let c = first[v];
      if (c < 0) continue;
      let id = firsts.length;
      if (t.onSeam[v]) for (let at = t.swingLeft(c); at >= 0; at = t.swingLeft(at)) c = at;
      t.vertex[c] = id;
      firsts.push(c);
      for (let at = table.swingRight(c); at >= 0 && at !== c; at = table.swingRight(at)) {
        if (t.seam[next(at)]) { id = firsts.length; firsts.push(at); }
        t.vertex[at] = id;
      }
    }
    t.first = Int32Array.from(firsts);
  }
  // Points: a vertex is one for every way its attributes meet around it.
  const point = new Int32Array(faces * 3).fill(-1);
  let points = 0;
  for (let v = 0; v < room; v++) {
    let c = first[v];
    if (c < 0) continue;
    if (!hole[v]) for (const t of cut) {
      if (!t.onSeam[v]) continue;
      let found = -1;
      for (let at = table.swingRight(c); at !== c && at >= 0; at = table.swingRight(at)) if (t.vertex[at] !== t.vertex[c]) { found = at; break; }
      if (found >= 0) { c = found; break; }
    }
    point[c] = points++;
    for (let at = table.swingRight(c), was = c; at >= 0 && at !== c; was = at, at = table.swingRight(at)) point[at] = cut.some((t) => t.vertex[at] !== t.vertex[was]) ? points++ : point[was];
  }
  return { faces, points, point, table, cut };
}

/** The order the values of a table were written in: { corners: the corner of each value, value: the value of each vertex }. */
function traverse(t, faces, byDegree) {
  const seen = new Uint8Array(faces);
  const done = new Uint8Array(faces * 3);
  const value = new Int32Array(faces * 3).fill(-1);
  const corners = [];
  const visit = (c) => { const v = t.vertex[c]; if (done[v]) return false; done[v] = 1; value[v] = corners.length; corners.push(c); return true; };
  const open = (c) => c >= 0 && !seen[Math.floor(c / 3)];
  if (!byDegree) {
    for (let f = 0; f < faces; f++) {
      if (seen[f]) continue;
      const stack = [f * 3];
      visit(f * 3 + 1); visit(f * 3 + 2);
      while (stack.length) {
        let c = stack.at(-1);
        if (!open(c)) { stack.pop(); continue; }
        for (;;) {
          seen[Math.floor(c / 3)] = 1;
          const v = t.vertex[c];
          if (visit(c) && !t.boundary(v)) { c = t.right(c); continue; }
          const [right, left] = [t.right(c), t.left(c)];
          if (!open(right)) { if (!open(left)) { stack.pop(); break; } c = left; } else if (!open(left)) c = right; else { stack[stack.length - 1] = left; stack.push(right); break; }
        }
      }
    }
    return { corners, value };
  }
  const degree = new Int32Array(faces * 3);
  for (let f = 0; f < faces; f++) {
    const stacks = [[f * 3], [], []];
    let best = 0;
    if (!seen[f]) { visit(f * 3 + 1); visit(f * 3 + 2); visit(f * 3); }
    const priority = (c) => { const v = t.vertex[c]; return done[v] ? 0 : ++degree[v] > 1 ? 1 : 2; };
    const put = (c, p) => { stacks[p].push(c); if (p < best) best = p; };
    for (;;) {
      while (best < 3 && !stacks[best].length) best++;
      if (best > 2) break;
      let c = stacks[best].pop();
      if (!open(c)) continue;
      for (;;) {
        seen[Math.floor(c / 3)] = 1;
        visit(c);
        const [right, left] = [t.right(c), t.left(c)];
        const rightOpen = open(right);
        if (open(left)) { const p = priority(left); if (!rightOpen && p <= best) { c = left; continue; } put(left, p); }
        if (rightOpen) { const p = priority(right); if (p <= best) { c = right; continue; } put(right, p); }
        break;
      }
    }
  }
  return { corners, value };
}

/** For writing: the corners of connectivity just made, and the order its values go in. */
export function edgebreakerOrder(bytes) {
  const shape = edgebreaker(new Bytes(bytes));
  return { table: shape.table, ...traverse(shape.table, shape.faces, false) };
}

// ─────────────── octahedral normals
const trunc = Math.trunc;
export function octahedral(max) {
  const quantized = 2 ** (Math.floor(Math.log2(max)) + 1) - 1;
  const top = quantized - 1;
  const center = top / 2;
  const wrap = (x) => (x > center ? x - quantized : x < -center ? x + quantized : x);
  const flip = (s, t) => {
    let [a, b] = s >= 0 && t >= 0 ? [1, 1] : s <= 0 && t <= 0 ? [-1, -1] : [s > 0 ? 1 : -1, t > 0 ? 1 : -1];
    const same = a * b >= 0;
    a *= center; b *= center;
    const [x, y] = [2 * s - a, 2 * t - b];
    return same ? [trunc((-y + a) / 2), trunc((-x + b) / 2)] : [trunc((y + a) / 2), trunc((x + b) / 2)];
  };
  const turns = ([x, y]) => (x === 0 ? (y === 0 ? 0 : y > 0 ? 3 : 1) : x > 0 ? (y >= 0 ? 2 : 1) : y <= 0 ? 0 : 3);
  const turn = ([x, y], n) => (n === 1 ? [y, -x] : n === 2 ? [-x, -y] : n === 3 ? [-y, x] : [x, y]);
  const low = ([x, y]) => (x === 0 && y === 0) || (x < 0 && y <= 0);
  const canonical = (s, t) => {
    if ((s === 0 && t === 0) || (s === 0 && t === top) || (s === top && t === 0)) return [top, top];
    if (s === 0 && t > center) return [s, 2 * center - t];
    if (s === top && t < center) return [s, 2 * center - t];
    if (t === top && s < center) return [2 * center - s, t];
    if (t === 0 && s > center) return [2 * center - s, t];
    return [s, t];
  };
  return {
    quantized, top, center, canonical,
    /** The value a correction makes of a prediction. */
    original(ps, pt, cs, ct) {
      let p = [ps - center, pt - center];
      const inside = Math.abs(p[0]) + Math.abs(p[1]) <= center;
      if (!inside) p = flip(...p);
      const n = low(p) ? 0 : turns(p);
      p = turn(p, n);
      let o = turn([wrap(p[0] + cs), wrap(p[1] + ct)], (4 - n) % 4);
      if (!inside) o = flip(...o);
      return [o[0] + center, o[1] + center];
    },
    /** The correction that makes a value of a prediction: never negative. */
    correction(os, ot, ps, pt) {
      let [o, p] = [[os - center, ot - center], [ps - center, pt - center]];
      if (Math.abs(p[0]) + Math.abs(p[1]) > center) { o = flip(...o); p = flip(...p); }
      if (!low(p)) { const n = turns(p); o = turn(o, n); p = turn(p, n); }
      const up = (x) => (x < 0 ? x + quantized : x);
      return [up(o[0] - p[0]), up(o[1] - p[1])];
    },
    /** A whole-number direction that adds up to `center`, from any whole-number one. */
    whole(v) {
      const sum = Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2]);
      if (!sum) return [center, 0, 0];
      const [x, y] = [trunc((v[0] * center) / sum), trunc((v[1] * center) / sum)];
      const z = center - Math.abs(x) - Math.abs(y);
      return [x, y, v[2] >= 0 ? z : -z];
    },
    coords([x, y, z]) {
      if (x >= 0) return canonical(y + center, z + center);
      return canonical(y < 0 ? Math.abs(z) : top - Math.abs(z), z < 0 ? Math.abs(y) : top - Math.abs(y));
    },
    unit(is, it) {
      const [a, b] = [is / top, it / top];
      let [s, t, sign] = [a, b, 1];
      if (!(s + t >= 0.5 && s + t <= 1.5 && s - t >= -0.5 && s - t <= 0.5)) {
        sign = -1;
        if (s + t <= 0.5) [s, t] = [0.5 - b, 0.5 - a]; else if (s + t >= 1.5) [s, t] = [1.5 - b, 1.5 - a]; else if (s - t <= -0.5) [s, t] = [b - 0.5, a + 0.5]; else [s, t] = [b + 0.5, a - 0.5];
      }
      const [p, m] = [s + t, s - t];
      const [y, z, x] = [2 * s - 1, 2 * t - 1, Math.min(2 * p - 1, 3 - 2 * p, 2 * m + 1, 1 - 2 * m) * sign];
      const n = Math.hypot(x, y, z);
      return n < 1e-3 ? [0, 0, 0] : [x / n, y / n, z / n];
    },
  };
}

// ─────────────── predictions
/** The square root of a · b cut to a whole number, right where doubles no longer are. */
function rootOf(a, b) {
  const x = a * b;
  if (x < 2 ** 52) return Math.floor(Math.sqrt(x));
  const exact = BigInt(a) * BigInt(b);
  let root = BigInt(Math.floor(Math.sqrt(x)));
  while (root * root > exact) root--;
  while ((root + 1n) * (root + 1n) <= exact) root++;
  return Number(root);
}
/** Two guesses for a texture coordinate from its triangle in space: on one side of the known edge and on the other. Null where the two known ones are one. */
export function uvGuesses(tip, n, p, nu, pu) {
  if (nu[0] === pu[0] && nu[1] === pu[1]) return [pu, pu, false];
  const pn = [p[0] - n[0], p[1] - n[1], p[2] - n[2]];
  const long = pn[0] * pn[0] + pn[1] * pn[1] + pn[2] * pn[2];
  if (!long) return null;
  const along = (tip[0] - n[0]) * pn[0] + (tip[1] - n[1]) * pn[1] + (tip[2] - n[2]) * pn[2];
  const uv = [pu[0] - nu[0], pu[1] - nu[1]];
  const x = [uv[0] * along + nu[0] * long, uv[1] * along + nu[1] * long];
  const off = [0, 1, 2].map((k) => tip[k] - (n[k] + trunc((pn[k] * along) / long)));
  const high = rootOf(off[0] * off[0] + off[1] * off[1] + off[2] * off[2], long);
  return [[trunc((x[0] + uv[1] * high) / long), trunc((x[1] - uv[0] * high) / long)], [trunc((x[0] - uv[1] * high) / long), trunc((x[1] + uv[0] * high) / long)], true];
}
/** The normal of the faces around a corner's vertex, from whole-number places. */
export function areaNormal(t, corner, place) {
  const at = place(corner);
  const sum = [0, 0, 0];
  const add = (c) => {
    const [a, b] = [place(next(c)), place(prev(c))];
    const [ux, uy, uz, vx, vy, vz] = [a[0] - at[0], a[1] - at[1], a[2] - at[2], b[0] - at[0], b[1] - at[1], b[2] - at[2]];
    sum[0] += uy * vz - uz * vy; sum[1] += uz * vx - ux * vz; sum[2] += ux * vy - uy * vx;
  };
  let c = corner;
  let closed = false;
  while (c >= 0) { add(c); c = t.swingLeft(c); if (c === corner) { closed = true; break; } }
  if (!closed) for (c = t.swingRight(corner); c >= 0; c = t.swingRight(c)) add(c);
  const size = Math.abs(sum[0]) + Math.abs(sum[1]) + Math.abs(sum[2]);
  if (size > 2 ** 29) { const q = Math.floor(size / 2 ** 29); for (let k = 0; k < 3; k++) sum[k] = trunc(sum[k] / q); }
  return sum;
}

function attributeValues(r, a, dec, place) {
  const n = a.kind === 3 ? 2 : a.components;
  const count = dec.count;
  if (a.kind === 0) {
    const Kind = DRACO_ARRAYS[a.type];
    if (!Kind) throw new Error('A kind of value that is not known');
    const raw = r.take(count * n * Kind.BYTES_PER_ELEMENT).slice();
    return new Kind(raw.buffer);
  }
  const method = r.i8();
  const transform = method === -2 ? 0 : r.i8();
  const total = count * n;
  let values;
  if (r.u8()) values = symbols(r, total, n); else {
    const size = r.u8();
    values = new Uint32Array(total);
    for (let i = 0; i < total; i++) { let x = 0; for (let k = 0; k < size; k++) x += r.u8() * 256 ** k; values[i] = x; }
  }
  const out = new Int32Array(total);
  if (transform === 3 || transform === 2) out.set(values); else for (let i = 0; i < total; i++) out[i] = unzig(values[i]);
  if (method === -2) return out;

  const creases = [];
  let sides = null;
  let flips = null;
  if (method === 4) for (let i = 0; i < 4; i++) { const flags = r.leb(); const list = new Uint8Array(flags); if (flags) { const zero = r.u8(); const ans = new Ans(r.take(r.leb()), 4096); for (let j = 0; j < flags; j++) list[j] = ans.bit(zero); } creases.push({ list, at: 0 }); }
  if (method === 5) { const num = r.u32(); const zero = r.u8(); const ans = new Ans(r.take(r.leb()), 4096); sides = new Uint8Array(num); let was = 1; for (let i = 0; i < num; i++) { if (!ans.bit(zero)) was = 1 - was; sides[i] = was; } }
  let oct = null;
  let [low, high] = [0, 0];
  if (transform === 3) { oct = octahedral(r.i32()); r.i32(); } else if (transform === 1) { low = r.i32(); high = r.i32(); } else throw new Error('A prediction that is not known');
  if (method === 6) { const zero = r.u8(); const ans = new Ans(r.take(r.leb()), 4096); flips = new Uint8Array(count); for (let i = 0; i < count; i++) flips[i] = ans.bit(zero); }
  const span = 1 + high - low;
  const guess = new Float64Array(n);
  const settle = (i) => {
    if (oct) { [out[i], out[i + 1]] = oct.original(guess[0], guess[1], out[i], out[i + 1]); return; }
    for (let k = 0; k < n; k++) { let x = Math.max(low, Math.min(high, guess[k])) + out[i + k]; if (x > high) x -= span; else if (x < low) x += span; out[i + k] = x; }
  };
  const copy = (from) => { for (let k = 0; k < n; k++) guess[k] = from < 0 ? 0 : out[from * n + k]; };
  const { table, corners, value } = dec;
  const across = (p, c, into, add) => {
    const o = table.opposite(c);
    if (o < 0) return false;
    const [a0, b0, c0] = [value[table.vertex[o]], value[table.vertex[next(o)]], value[table.vertex[prev(o)]]];
    if (a0 >= p || b0 >= p || c0 >= p) return false;
    for (let k = 0; k < n; k++) into[add + k] = out[b0 * n + k] + out[c0 * n + k] - out[a0 * n + k];
    return true;
  };
  let side = sides ? sides.length : 0;
  const many = new Float64Array(4 * n);
  for (let p = 0; p < count; p++) {
    if (method === 0 || !table) copy(p - 1);
    else if (method === 1) { if (!p || !across(p, corners[p], guess, 0)) copy(p - 1); } else if (method === 4) {
      let found = 0;
      if (p) {
        let c = corners[p];
        let left = true;
        while (c >= 0) {
          if (across(p, c, many, found * n) && ++found === 4) break;
          c = left ? table.swingLeft(c) : table.swingRight(c);
          if (c === corners[p]) break;
          if (c < 0 && left) { left = false; c = table.swingRight(corners[p]); }
        }
      }
      let used = 0;
      guess.fill(0);
      for (let i = 0; i < found; i++) { const list = creases[found - 1]; if (list.list[list.at++]) continue; used++; for (let k = 0; k < n; k++) guess[k] += many[i * n + k]; }
      if (used) for (let k = 0; k < n; k++) guess[k] = trunc(guess[k] / used); else copy(p - 1);
    } else if (method === 5) {
      const c = corners[p];
      const [a0, b0] = [value[table.vertex[next(c)]], value[table.vertex[prev(c)]]];
      let two = null;
      if (a0 < p && b0 < p) two = uvGuesses(place(c), place(next(c)), place(prev(c)), [out[a0 * 2], out[a0 * 2 + 1]], [out[b0 * 2], out[b0 * 2 + 1]]);
      if (two) { const g = two[2] ? two[sides[--side] ? 0 : 1] : two[0]; guess[0] = g[0]; guess[1] = g[1]; } else copy(a0 < p ? a0 : p - 1);
    } else if (method === 6) {
      const v = oct.whole(areaNormal(table, corners[p], place));
      const g = oct.coords(flips[p] ? v.map((x) => -x) : v);
      guess[0] = g[0]; guess[1] = g[1];
    } else throw new Error('A prediction that is not known');
    settle(p * n);
  }
  a.oct = oct;
  return out;
}

export function decodeDraco(bytes) {
  const r = new Bytes(bytes);
  if (String.fromCharCode(...r.take(5)) !== 'DRACO') throw new Error('This is not a Draco mesh');
  const version = r.u8() * 10 + r.u8();
  if (r.u8() !== 1) throw new Error('This Draco data holds points, not a mesh');
  const method = r.u8();
  if (version < 22) throw new Error(`Draco data of version ${version / 10} is older than what can be read`);
  if (r.u16() & 0x8000) skipMetadata(r);
  let shape = null;
  let points;
  let indices;
  if (method === 1) {
    shape = edgebreaker(r);
    points = shape.points;
    indices = Uint32Array.from(shape.point);
  } else {
    const faces = r.leb();
    points = r.leb();
    indices = new Uint32Array(faces * 3);
    if (r.u8() === 0) { const s = symbols(r, faces * 3, 1); let last = 0; for (let i = 0; i < s.length; i++) { const d = Math.floor(s[i] / 2); last += s[i] & 1 ? -d : d; indices[i] = last; } } else for (let i = 0; i < faces * 3; i++) indices[i] = points < 256 ? r.u8() : points < 65536 ? r.u16() : points < 2 ** 21 ? r.leb() : r.u32();
  }
  const decoders = Array.from({ length: r.u8() }, () => ({ table: null }));
  if (shape) for (const d of decoders) {
    const layer = r.i8();
    const corner = r.u8() === 1;
    d.table = corner && layer >= 0 ? shape.cut[layer] : shape.table;
    d.byDegree = r.u8() === 1;
  }
  for (const d of decoders) {
    d.list = Array.from({ length: r.leb() }, () => ({ role: r.u8(), type: r.u8(), components: r.u8(), normalized: r.u8() > 0, id: r.leb() }));
    for (const a of d.list) a.kind = r.u8();
  }
  const attributes = new Map();
  let place = null;
  for (const d of decoders) {
    if (shape) Object.assign(d, traverse(d.table, shape.faces, d.byDegree)); else d.corners = { length: points };
    d.count = d.corners.length;
    const raw = d.list.map((a) => {
      const values = attributeValues(r, a, d, place);
      if (a.role === 0 && !place && shape) { const { vertex } = d.table; const { value } = d; place = (c) => { const i = value[vertex[c]] * 3; return [values[i], values[i + 1], values[i + 2]]; }; }
      return values;
    });
    const rowOf = shape ? new Uint32Array(points) : null;
    if (rowOf) for (let c = 0; c < indices.length; c++) rowOf[indices[c]] = d.value[d.table.vertex[c]];
    d.list.forEach((a, i) => {
      const n = a.components;
      let values = raw[i];
      let row = null;
      if (a.kind === 2) {
        const low = Array.from({ length: n }, () => r.f32());
        const step = r.f32() / (2 ** (a.bits = r.u8()) - 1);
        row = (from, to, out) => { for (let k = 0; k < n; k++) out[to + k] = values[from * n + k] * step + low[k]; };
      } else if (a.kind === 3) {
        const oct = octahedral(2 ** r.u8() - 1);
        row = (from, to, out) => { const u = oct.unit(values[from * 2], values[from * 2 + 1]); out[to] = u[0]; out[to + 1] = u[1]; out[to + 2] = u[2]; };
      } else row = (from, to, out) => { for (let k = 0; k < n; k++) out[to + k] = values[from * n + k]; };
      const out = new (DRACO_ARRAYS[a.type] ?? Float32Array)(points * n);
      for (let p = 0; p < points; p++) row(rowOf ? rowOf[p] : p, p * n, out);
      attributes.set(a.id, { role: a.role, components: n, type: a.type, normalized: a.normalized, values: out });
    });
  }
  return { points, indices, attributes };
}
