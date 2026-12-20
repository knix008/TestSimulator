// Buffer views packed by EXT_meshopt_compression and KHR_meshopt_compression, read. Written from the public specification (both versions of the streams).

const bad = (why) => { throw new Error(`The packed data is not right: ${why}`); };

function attributes(src, count, stride) {
  const version = src[0] - 0xa0;
  if (version !== 0 && version !== 1) bad('an unknown version');
  const channels = stride / 4;
  const out = new Uint8Array(count * stride);
  const tail = src.length - stride - (version ? channels : 0);
  const was = src.slice(tail, tail + stride);
  const modes = version ? src.subarray(tail + stride, tail + stride + channels) : new Uint8Array(channels);
  const most = Math.min(Math.floor(8192 / stride) & ~15, 256);
  const deltas = new Uint8Array(most * stride);
  const LENGTHS = [[0, 1, 2, 4], [1, 2, 4, 8], null, null, [0, 2, 4, 8]];
  let at = 1;
  for (let done = 0; done < count; done += most) {
    const n = Math.min(count - done, most);
    const groups = Math.ceil(n / 16);
    const control = at;
    if (version) at += channels;
    deltas.fill(0);
    for (let k = 0; k < stride; k++) {
      const mode = version ? (src[control + (k >> 2)] >> ((k & 3) * 2)) & 3 : 4;
      if (mode === 2) continue;
      if (mode === 3) { for (let i = 0; i < n; i++) deltas[i * stride + k] = src[at + i]; at += n; continue; }
      const head = at;
      at += Math.ceil(groups / 4);
      for (let g = 0; g < groups; g++) {
        const bits = LENGTHS[mode][(src[head + (g >> 2)] >> ((g & 3) * 2)) & 3];
        const put = (i, v) => { if (g * 16 + i < n) deltas[(g * 16 + i) * stride + k] = v; };
        if (!bits) continue;
        if (bits === 8) { for (let i = 0; i < 16; i++) put(i, src[at + i]); at += 16; continue; }
        const top = (1 << bits) - 1;
        let more = at + bits * 2;
        for (let i = 0; i < 16; i++) {
          const b = src[at + ((i * bits) >> 3)];
          const v = bits === 1 ? (b >> (i & 7)) & 1 : (b >> (8 - bits - ((i * bits) & 7))) & top;
          put(i, v === top ? src[more++] : v);
        }
        at = more;
      }
    }
    if (at > tail) bad('it ends too early');
    for (let c = 0; c < channels; c++) {
      const kind = modes[c] & 15;
      const base = c * 4;
      for (let i = 0; i < n; i++) {
        const from = i * stride + base;
        const to = (done + i) * stride + base;
        if (kind === 0) for (let k = 0; k < 4; k++) { const d = deltas[from + k]; was[base + k] += d & 1 ? ~(d >> 1) : d >> 1; } else if (kind === 1) for (let k = 0; k < 4; k += 2) {
          const d = deltas[from + k] | (deltas[from + k + 1] << 8);
          const v = (was[base + k] | (was[base + k + 1] << 8)) + (d & 1 ? ~(d >> 1) : d >> 1);
          was[base + k] = v; was[base + k + 1] = v >> 8;
        } else if (kind === 2) {
          const d = deltas[from] | (deltas[from + 1] << 8) | (deltas[from + 2] << 16) | (deltas[from + 3] << 24);
          const r = modes[c] >> 4;
          const x = (d << r) | (r ? d >>> (32 - r) : 0);
          for (let k = 0; k < 4; k++) was[base + k] ^= x >>> (8 * k);
        } else bad('an unknown channel');
        for (let k = 0; k < 4; k++) out[to + k] = was[base + k];
      }
    }
  }
  return out;
}

function varint(src, from) {
  let [v, at, shift] = [0, from, 0];
  for (;;) { const b = src[at++]; if (b === undefined) bad('it ends too early'); v |= (b & 127) << shift; shift += 7; if (b < 128) return [v >>> 0, at]; }
}
const store = (count, stride) => (stride === 2 ? new Uint16Array(count) : new Uint32Array(count));

function triangles(src, count, stride) {
  if (src[0] !== 0xe1) bad('not a list of triangles');
  const out = store(count, stride);
  const aux = src.subarray(src.length - 16);
  let at = 1 + count / 3;
  let [fresh, last] = [0, 0];
  const edges = new Uint32Array(32);
  const verts = new Uint32Array(16);
  let [e, v] = [0, 0];
  const edge = (a, b) => { edges[e * 2] = a; edges[e * 2 + 1] = b; e = (e + 1) & 15; };
  const vert = (a) => { verts[v] = a; v = (v + 1) & 15; };
  const recent = (i) => verts[(v - 1 - i) & 15];
  const given = () => { let d; [d, at] = varint(src, at); last = (last + (d & 1 ? ~(d >>> 1) : d >>> 1)) >>> 0; return last; };
  for (let i = 0; i < count; i += 3) {
    const code = src[1 + i / 3];
    const [x, y] = [code >> 4, code & 15];
    let [a, b, c] = [0, 0, 0];
    if (x < 15) {
      const k = ((e - 1 - x) & 15) * 2;
      [a, b] = [edges[k], edges[k + 1]];
      if (y === 0) { c = fresh++; vert(c); } else if (y < 13) c = recent(y); else { if (y === 15) c = given(); else c = last = (last + (y === 13 ? -1 : 1)) >>> 0; vert(c); }
      edge(c, b); edge(a, c);
    } else {
      const table = y < 14;
      const zw = table ? aux[y] : src[at++];
      const [z, w] = [zw >> 4, zw & 15];
      if (!table && zw === 0) fresh = 0;
      a = y === 15 ? given() : fresh++;
      b = z === 0 ? fresh++ : z === 15 ? given() : recent(z - 1);
      c = w === 0 ? fresh++ : w === 15 ? given() : recent(w - 1);
      edge(b, a); edge(c, b); edge(a, c);
      vert(a);
      if (z === 0 || z === 15) vert(b);
      if (w === 0 || w === 15) vert(c);
    }
    out[i] = a; out[i + 1] = b; out[i + 2] = c;
  }
  return new Uint8Array(out.buffer);
}
function plainIndices(src, count, stride) {
  if (src[0] !== 0xd1) bad('not a list of indices');
  const out = store(count, stride);
  const last = [0, 0];
  let at = 1;
  for (let i = 0; i < count; i++) {
    let d;
    [d, at] = varint(src, at);
    last[d & 1] = (last[d & 1] + (d & 2 ? ~(d >>> 2) : d >>> 2)) >>> 0;
    out[i] = last[d & 1];
  }
  return new Uint8Array(out.buffer);
}

const away = (x) => Math.sign(x) * Math.floor(Math.abs(x) + 0.5);
const FILTERS = {
  OCTAHEDRAL(bytes, stride) {
    const list = stride === 4 ? new Int8Array(bytes.buffer) : new Int16Array(bytes.buffer);
    const top = stride === 4 ? 127 : 32767;
    for (let i = 0; i < list.length; i += 4) {
      const one = list[i + 2];
      let [x, y] = [list[i] / one, list[i + 1] / one];
      const z = 1 - Math.abs(x) - Math.abs(y);
      const t = Math.min(z, 0);
      x += x >= 0 ? t : -t;
      y += y >= 0 ? t : -t;
      const long = Math.hypot(x, y, z) || 1;
      list[i] = away((x / long) * top); list[i + 1] = away((y / long) * top); list[i + 2] = away((z / long) * top);
    }
  },
  QUATERNION(bytes) {
    const list = new Int16Array(bytes.buffer);
    for (let i = 0; i < list.length; i += 4) {
      const one = (list[i + 3] | 3) * Math.SQRT2;
      const most = list[i + 3] & 3;
      const [x, y, z] = [list[i] / one, list[i + 1] / one, list[i + 2] / one];
      const w = Math.sqrt(Math.max(0, 1 - x * x - y * y - z * z));
      [x, y, z, w].forEach((v, k) => { list[i + ((most + 1 + k) & 3)] = away(v * 32767); });
    }
  },
  EXPONENTIAL(bytes) {
    const [whole, real] = [new Int32Array(bytes.buffer), new Float32Array(bytes.buffer)];
    for (let i = 0; i < whole.length; i++) real[i] = 2 ** (whole[i] >> 24) * ((whole[i] << 8) >> 8);
  },
  COLOR(bytes, stride) {
    const list = stride === 4 ? bytes : new Uint16Array(bytes.buffer);
    const signed = stride === 4 ? new Int8Array(bytes.buffer) : new Int16Array(bytes.buffer);
    const top = stride === 4 ? 255 : 65535;
    for (let i = 0; i < list.length; i += 4) {
      const all = 2 ** (Math.floor(Math.log2(list[i + 3])) + 1) - 1;
      const [y, co, cg] = [list[i], signed[i + 1], signed[i + 2]];
      const a = list[i + 3] & (all >> 1);
      [y + co - cg, y + cg, y - co - cg, (a << 1) | (a & 1)].forEach((v, k) => { list[i + k] = away((v * top) / all); });
    }
  },
};

/** The bytes of a buffer view as they were: `x` is the extension's { count, byteStride, mode, filter }. */
export function unpackView(src, x) {
  const { count, byteStride: stride } = x;
  const out = x.mode === 'TRIANGLES' ? triangles(src, count, stride) : x.mode === 'INDICES' ? plainIndices(src, count, stride) : attributes(src, count, stride);
  if (x.filter && x.filter !== 'NONE') (FILTERS[x.filter] ?? (() => bad(`the filter ${x.filter} is not known`)))(out, stride);
  return out;
}
