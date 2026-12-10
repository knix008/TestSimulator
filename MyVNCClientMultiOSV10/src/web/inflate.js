// A zlib stream that goes on over many messages (RFB keeps one per encoding for the whole session).
// The server ends every piece with a sync flush, so each piece holds whole deflate blocks; only the
// last 32 KB of output is kept between pieces for back references.
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A canonical Huffman table: counts per length and symbols in order. */
function table(lengths) {
  const counts = new Uint16Array(16);
  for (const l of lengths) counts[l] += 1;
  counts[0] = 0;
  const offs = new Uint16Array(16);
  for (let i = 1; i < 16; i += 1) offs[i] = offs[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((l, s) => { if (l) symbols[offs[l]++] = s; });
  return { counts, symbols };
}

let FIXED_L = null;
let FIXED_D = null;
function fixed() {
  if (!FIXED_L) {
    const l = new Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
    FIXED_L = table(l);
    FIXED_D = table(new Array(30).fill(5));
  }
  return [FIXED_L, FIXED_D];
}

export class ZlibStream {
  constructor() {
    this.window = new Uint8Array(32768 * 2);
    this.wlen = 0;
    this.header = false;
  }

  reset() { this.wlen = 0; this.header = false; }

  /** Inflates one piece; returns `expected` bytes (or everything produced when expected is unknown). */
  inflate(input, expected = -1) {
    this.src = input;
    this.pos = 0;
    this.bitbuf = 0;
    this.bitcnt = 0;
    let out = new Uint8Array(expected > 0 ? expected : Math.max(1024, input.length * 4));
    let olen = 0;
    const put = (byte) => {
      if (olen >= out.length) { const bigger = new Uint8Array(out.length * 2); bigger.set(out); out = bigger; }
      out[olen++] = byte;
      if (this.wlen >= this.window.length) { this.window.copyWithin(0, this.window.length - 32768); this.wlen = 32768; }
      this.window[this.wlen++] = byte;
    };
    if (!this.header) {
      if (input.length < 2) return out.subarray(0, 0);
      this.pos = 2;
      this.header = true;
    }
    while (this.pos < input.length || this.bitcnt >= 3) {
      if (this.pos >= input.length && this.bitcnt < 8) break;
      const last = this.bits(1);
      const type = this.bits(2);
      if (type === 0) {
        this.bitbuf = 0;
        this.bitcnt = 0;
        if (this.pos + 4 > input.length) break;
        const len = input[this.pos] | (input[this.pos + 1] << 8);
        this.pos += 4;
        for (let i = 0; i < len; i += 1) put(input[this.pos + i]);
        this.pos += len;
      } else if (type === 1 || type === 2) {
        const [lt, dt] = type === 1 ? fixed() : this.dynamic();
        for (;;) {
          const sym = this.decode(lt);
          if (sym < 256) put(sym);
          else if (sym === 256) break;
          else {
            const i = sym - 257;
            const len = LBASE[i] + this.bits(LEXT[i]);
            const d = this.decode(dt);
            const dist = DBASE[d] + this.bits(DEXT[d]);
            if (dist > this.wlen) throw new Error('inflate: distance too far back');
            for (let k = 0; k < len; k += 1) put(this.window[this.wlen - dist]);
          }
        }
      } else {
        throw new Error('inflate: bad block type');
      }
      if (last) break;
    }
    return expected > 0 ? out.subarray(0, Math.min(olen, expected)) : out.subarray(0, olen);
  }

  bits(n) {
    while (this.bitcnt < n) {
      if (this.pos >= this.src.length) throw new Error('inflate: out of input');
      this.bitbuf |= this.src[this.pos++] << this.bitcnt;
      this.bitcnt += 8;
    }
    const v = this.bitbuf & ((1 << n) - 1);
    this.bitbuf >>>= n;
    this.bitcnt -= n;
    return v;
  }

  decode(t) {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len += 1) {
      code |= this.bits(1);
      const count = t.counts[len];
      if (code - count < first) return t.symbols[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('inflate: bad code');
  }

  dynamic() {
    const hlit = this.bits(5) + 257;
    const hdist = this.bits(5) + 1;
    const hclen = this.bits(4) + 4;
    const cl = new Array(19).fill(0);
    for (let i = 0; i < hclen; i += 1) cl[CLORDER[i]] = this.bits(3);
    const ct = table(cl);
    const lengths = [];
    while (lengths.length < hlit + hdist) {
      const sym = this.decode(ct);
      if (sym < 16) lengths.push(sym);
      else if (sym === 16) { const prev = lengths[lengths.length - 1]; for (let n = 3 + this.bits(2); n > 0; n -= 1) lengths.push(prev); }
      else if (sym === 17) for (let n = 3 + this.bits(3); n > 0; n -= 1) lengths.push(0);
      else for (let n = 11 + this.bits(7); n > 0; n -= 1) lengths.push(0);
    }
    return [table(lengths.slice(0, hlit)), table(lengths.slice(hlit))];
  }
}
