// Small compressors and decompressors that the file formats share: LZ4 blocks, BloscLZ blocks, and zlib streams with fixed Huffman codes.

/** Unpacks an LZ4 block to `size` bytes. */
export function lz4Block(src, size) {
  const out = new Uint8Array(size);
  let [p, q] = [0, 0];
  const more = (n) => { if (n === 15) { let b; do { b = src[p++]; n += b; } while (b === 255); } return n; };
  while (p < src.length) {
    const token = src[p++];
    const plain = more(token >> 4);
    if (!(p + plain <= src.length && q + plain <= size)) throw new Error('LZ4: the block is damaged');
    out.set(src.subarray(p, p + plain), q);
    p += plain; q += plain;
    if (p >= src.length) break;
    const back = src[p] | (src[p + 1] << 8);
    p += 2;
    const length = more(token & 15) + 4;
    if (!(back && back <= q && q + length <= size)) throw new Error('LZ4: the block is damaged');
    for (let i = 0; i < length; i++, q++) out[q] = out[q - back];
  }
  if (q !== size) throw new Error('LZ4: the block is damaged');
  return out;
}

/** Packs bytes as one LZ4 block. */
export function lz4Pack(src) {
  const out = new Uint8Array(src.length + Math.ceil(src.length / 255) + 16);
  const table = new Int32Array(4096).fill(-1);
  const n = src.length;
  let [q, start] = [0, 0];
  const long = (x) => { for (x -= 15; x >= 255; x -= 255) out[q++] = 255; out[q++] = x; };
  const put = (end, length, back) => {
    const plain = end - start;
    out[q++] = (Math.min(15, plain) << 4) | (length ? Math.min(15, length - 4) : 0);
    if (plain >= 15) long(plain);
    out.set(src.subarray(start, end), q);
    q += plain;
    if (!length) return;
    out[q++] = back & 255; out[q++] = back >> 8;
    if (length - 4 >= 15) long(length - 4);
  };
  // The format wants the last five bytes plain and the last match to begin twelve before the end.
  for (let p = 0; p < n - 12;) {
    const word = src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24);
    const h = Math.imul(word, 0x9e3779b1) >>> 20;
    const from = table[h];
    table[h] = p;
    if (from < 0 || p - from > 65535 || src[from] !== src[p] || src[from + 1] !== src[p + 1] || src[from + 2] !== src[p + 2] || src[from + 3] !== src[p + 3]) { p++; continue; }
    let length = 4;
    while (p + length < n - 5 && src[from + length] === src[p + length]) length++;
    put(p, length, p - from);
    p += length;
    start = p;
  }
  put(n, 0, 0);
  return out.slice(0, q);
}

/** Unpacks a BloscLZ block to `size` bytes. */
export function blosclzBlock(src, size) {
  const out = new Uint8Array(size);
  let [p, q] = [0, 0];
  let code = src[p++] & 31;
  for (;;) {
    if (code >= 32) {
      let length = (code >> 5) + 2;
      let back = (code & 31) << 8;
      let b;
      if (length === 9) do { b = src[p++]; length += b; } while (b === 255);
      b = src[p++];
      if (b === 255 && back === 7936) { back = ((src[p] << 8) | src[p + 1]) + 8191; p += 2; } else back += b;
      back++;
      if (!(back <= q && q + length <= size)) throw new Error('BloscLZ: the block is damaged');
      for (let i = 0; i < length; i++, q++) out[q] = out[q - back];
    } else {
      code++;
      if (!(q + code <= size && p + code <= src.length)) throw new Error('BloscLZ: the block is damaged');
      for (let i = 0; i < code; i++) out[q++] = src[p++];
    }
    if (p >= src.length) break;
    code = src[p++];
  }
  if (q !== size) throw new Error('BloscLZ: the block is damaged');
  return out;
}

const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const DISTANCES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const turned = (value, n) => { let r = 0; for (let i = 0; i < n; i++) r |= ((value >> i) & 1) << (n - 1 - i); return r; };
const place = (table, x) => { let i = table.length - 1; while (table[i] > x) i--; return i; };

/** Packs bytes as a zlib stream: LZ77 and the fixed Huffman codes of RFC 1951. */
export function deflateZlib(src) {
  let out = new Uint8Array(src.length + (src.length >> 2) + 64);
  let [q, bits, count] = [0, 0, 0];
  const put = (value, n) => {
    bits |= value << count;
    count += n;
    while (count >= 8) { if (q >= out.length) { const next = new Uint8Array(out.length * 2); next.set(out); out = next; } out[q++] = bits & 255; bits >>>= 8; count -= 8; }
  };
  const symbol = (s) => { if (s < 144) put(turned(48 + s, 8), 8); else if (s < 256) put(turned(256 + s, 9), 9); else if (s < 280) put(turned(s - 256, 7), 7); else put(turned(s - 88, 8), 8); };
  out[q++] = 0x78; out[q++] = 0x9c;
  put(3, 3);
  const heads = new Int32Array(32768).fill(-1);
  const prev = new Int32Array(src.length);
  const hash = (p) => Math.imul(src[p] | (src[p + 1] << 8) | (src[p + 2] << 16), 0x9e3779b1) >>> 17;
  for (let p = 0; p < src.length;) {
    let [best, back] = [0, 0];
    if (p + 3 <= src.length) {
      const most = Math.min(258, src.length - p);
      for (let from = heads[hash(p)], tries = 0; from >= 0 && p - from <= 32768 && tries < 24 && best < most; from = prev[from], tries++) {
        let length = 0;
        while (length < most && src[from + length] === src[p + length]) length++;
        if (length > best) { best = length; back = p - from; }
      }
    }
    if (best >= 3) {
      const l = place(LENGTHS, best);
      symbol(257 + l);
      if (l >= 8 && l < 28) put(best - LENGTHS[l], (l - 4) >> 2);
      const d = place(DISTANCES, back);
      put(turned(d, 5), 5);
      if (d >= 4) put(back - DISTANCES[d], (d - 2) >> 1);
    } else symbol(src[p]);
    for (const end = p + (best >= 3 ? best : 1); p < end; p++) if (p + 3 <= src.length) { const h = hash(p); prev[p] = heads[h]; heads[h] = p; }
  }
  symbol(256);
  if (count) put(0, 8 - count);
  let [a, b] = [1, 0];
  for (let i = 0; i < src.length; i++) { a = (a + src[i]) % 65521; b = (b + a) % 65521; }
  const end = new Uint8Array(q + 4);
  end.set(out.subarray(0, q));
  end.set([b >> 8, b & 255, a >> 8, a & 255], q);
  return end;
}
