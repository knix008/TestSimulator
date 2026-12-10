// What the RSA-AES security types need, in plain JavaScript so that it works on http:// pages too
// (the browser's built-in crypto exists only on https:// and localhost): SHA-1, SHA-256, AES-128/256,
// AES-EAX, and RSA with PKCS#1 v1.5 padding on BigInt.

// ───────── hashes

const rotl = (x, n) => (x << n) | (x >>> (32 - n));
const rotr = (x, n) => (x >>> n) | (x << (32 - n));

/** Message blocks with the length padding both hashes use (big-endian bit length). */
function padded(data) {
  const n = data.length;
  const total = Math.ceil((n + 9) / 64) * 64;
  const b = new Uint8Array(total);
  b.set(data);
  b[n] = 0x80;
  const v = new DataView(b.buffer);
  v.setUint32(total - 8, Math.floor(n / 0x20000000));
  v.setUint32(total - 4, (n * 8) >>> 0);
  return v;
}

export function sha1(data) {
  const v = padded(data);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Int32Array(80);
  for (let o = 0; o < v.byteLength; o += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 80; i += 1) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i += 1) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d;
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (rotl(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = t;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0;
  }
  const out = new DataView(new ArrayBuffer(20));
  h.forEach((x, i) => out.setInt32(i * 4, x));
  return new Uint8Array(out.buffer);
}

const K256 = Int32Array.from([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256(data) {
  const v = padded(data);
  const h = Int32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Int32Array(64);
  for (let o = 0; o < v.byteLength; o += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  const out = new DataView(new ArrayBuffer(32));
  h.forEach((x, i) => out.setInt32(i * 4, x));
  return new Uint8Array(out.buffer);
}

export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// ───────── AES (encryption direction only: CTR and CMAC never decrypt a block)

const SBOX = new Uint8Array(256);
const T0 = new Uint32Array(256); const T1 = new Uint32Array(256); const T2 = new Uint32Array(256); const T3 = new Uint32Array(256);
{
  // The S-box from the multiplicative inverse in GF(2^8) and the affine map.
  let p = 1; let q = 1;
  do {
    p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0);
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff;
    if (q & 0x80) q ^= 0x09;
    SBOX[p] = q ^ ((q << 1 | q >> 7) & 0xff) ^ ((q << 2 | q >> 6) & 0xff) ^ ((q << 3 | q >> 5) & 0xff) ^ ((q << 4 | q >> 4) & 0xff) ^ 0x63;
  } while (p !== 1);
  SBOX[0] = 0x63;
  for (let i = 0; i < 256; i += 1) {
    const s = SBOX[i];
    const s2 = ((s << 1) ^ (s & 0x80 ? 0x1b : 0)) & 0xff;
    const s3 = s2 ^ s;
    const t = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    T0[i] = t; T1[i] = ((t >>> 8) | (t << 24)) >>> 0; T2[i] = ((t >>> 16) | (t << 16)) >>> 0; T3[i] = ((t >>> 24) | (t << 8)) >>> 0;
  }
}

export class Aes {
  constructor(key) {
    const nk = key.length / 4;
    if (nk !== 4 && nk !== 8) throw new Error('AES key must be 16 or 32 bytes');
    this.rounds = nk + 6;
    const w = new Uint32Array(4 * (this.rounds + 1));
    for (let i = 0; i < nk; i += 1) w[i] = ((key[i * 4] << 24) | (key[i * 4 + 1] << 16) | (key[i * 4 + 2] << 8) | key[i * 4 + 3]) >>> 0;
    let rcon = 1;
    for (let i = nk; i < w.length; i += 1) {
      let t = w[i - 1];
      if (i % nk === 0) {
        t = ((SBOX[(t >>> 16) & 255] << 24) | (SBOX[(t >>> 8) & 255] << 16) | (SBOX[t & 255] << 8) | SBOX[t >>> 24]) ^ (rcon << 24);
        rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x1b : 0)) & 0xff;
      } else if (nk > 6 && i % nk === 4) {
        t = (SBOX[t >>> 24] << 24) | (SBOX[(t >>> 16) & 255] << 16) | (SBOX[(t >>> 8) & 255] << 8) | SBOX[t & 255];
      }
      w[i] = (w[i - nk] ^ t) >>> 0;
    }
    this.w = w;
  }

  /** Encrypts the 16 bytes at `src[so]` into `dst[d]`. */
  encrypt(src, so, dst, d) {
    const w = this.w;
    let a = (((src[so] << 24) | (src[so + 1] << 16) | (src[so + 2] << 8) | src[so + 3]) ^ w[0]) >>> 0;
    let b = (((src[so + 4] << 24) | (src[so + 5] << 16) | (src[so + 6] << 8) | src[so + 7]) ^ w[1]) >>> 0;
    let c = (((src[so + 8] << 24) | (src[so + 9] << 16) | (src[so + 10] << 8) | src[so + 11]) ^ w[2]) >>> 0;
    let e = (((src[so + 12] << 24) | (src[so + 13] << 16) | (src[so + 14] << 8) | src[so + 15]) ^ w[3]) >>> 0;
    let k = 4;
    for (let r = 1; r < this.rounds; r += 1, k += 4) {
      const a2 = T0[a >>> 24] ^ T1[(b >>> 16) & 255] ^ T2[(c >>> 8) & 255] ^ T3[e & 255] ^ w[k];
      const b2 = T0[b >>> 24] ^ T1[(c >>> 16) & 255] ^ T2[(e >>> 8) & 255] ^ T3[a & 255] ^ w[k + 1];
      const c2 = T0[c >>> 24] ^ T1[(e >>> 16) & 255] ^ T2[(a >>> 8) & 255] ^ T3[b & 255] ^ w[k + 2];
      const e2 = T0[e >>> 24] ^ T1[(a >>> 16) & 255] ^ T2[(b >>> 8) & 255] ^ T3[c & 255] ^ w[k + 3];
      a = a2 >>> 0; b = b2 >>> 0; c = c2 >>> 0; e = e2 >>> 0;
    }
    const last = (x0, x1, x2, x3, kw, o) => {
      const v = ((SBOX[x0 >>> 24] << 24) | (SBOX[(x1 >>> 16) & 255] << 16) | (SBOX[(x2 >>> 8) & 255] << 8) | SBOX[x3 & 255]) ^ kw;
      dst[o] = v >>> 24; dst[o + 1] = (v >>> 16) & 255; dst[o + 2] = (v >>> 8) & 255; dst[o + 3] = v & 255;
    };
    last(a, b, c, e, w[k], d);
    last(b, c, e, a, w[k + 1], d + 4);
    last(c, e, a, b, w[k + 2], d + 8);
    last(e, a, b, c, w[k + 3], d + 12);
  }
}

// ───────── EAX

const dbl = (b) => {
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) out[i] = ((b[i] << 1) | (i < 15 ? b[i + 1] >> 7 : 0)) & 255;
  if (b[0] & 0x80) out[15] ^= 0x87;
  return out;
};

export class Eax {
  constructor(key) {
    this.aes = new Aes(key);
    const l = new Uint8Array(16);
    this.aes.encrypt(l, 0, l, 0);
    this.k1 = dbl(l);
    this.k2 = dbl(this.k1);
  }

  /** OMAC with the tweak t as the first block: CMAC(K, [t]₁₆ ‖ data). */
  omac(t, data) {
    const aes = this.aes;
    const x = new Uint8Array(16);
    x[15] = t;
    const n = data.length;
    if (n === 0) {
      // [t] is the only, complete block.
      for (let i = 0; i < 16; i += 1) x[i] ^= this.k1[i];
      aes.encrypt(x, 0, x, 0);
      return x;
    }
    aes.encrypt(x, 0, x, 0);
    const full = n % 16 === 0;
    const lastStart = full ? n - 16 : n - (n % 16);
    for (let o = 0; o < lastStart; o += 16) {
      for (let i = 0; i < 16; i += 1) x[i] ^= data[o + i];
      aes.encrypt(x, 0, x, 0);
    }
    const k = full ? this.k1 : this.k2;
    for (let i = 0; i < 16; i += 1) {
      const p = lastStart + i;
      const byte = p < n ? data[p] : p === n ? 0x80 : 0;
      x[i] ^= byte ^ k[i];
    }
    aes.encrypt(x, 0, x, 0);
    return x;
  }

  /** CTR mode from the 128-bit big-endian counter `iv`, in place. */
  ctr(iv, data) {
    const ctr = Uint8Array.from(iv);
    const ks = new Uint8Array(16);
    for (let o = 0; o < data.length; o += 16) {
      this.aes.encrypt(ctr, 0, ks, 0);
      const m = Math.min(16, data.length - o);
      for (let i = 0; i < m; i += 1) data[o + i] ^= ks[i];
      for (let i = 15; i >= 0; i -= 1) { ctr[i] = (ctr[i] + 1) & 255; if (ctr[i]) break; }
    }
  }

  /** Returns cipher text ‖ 16-byte tag. */
  seal(nonce, header, plain) {
    const n = this.omac(0, nonce);
    const h = this.omac(1, header);
    const out = new Uint8Array(plain.length + 16);
    out.set(plain);
    const body = out.subarray(0, plain.length);
    this.ctr(n, body);
    const c = this.omac(2, body);
    for (let i = 0; i < 16; i += 1) out[plain.length + i] = n[i] ^ h[i] ^ c[i];
    return out;
  }

  /** Checks the tag and returns the plain text, or null when it does not match. */
  open(nonce, header, cipher, tag) {
    const n = this.omac(0, nonce);
    const h = this.omac(1, header);
    const c = this.omac(2, cipher);
    let diff = 0;
    for (let i = 0; i < 16; i += 1) diff |= tag[i] ^ n[i] ^ h[i] ^ c[i];
    if (diff) return null;
    const plain = Uint8Array.from(cipher);
    this.ctr(n, plain);
    return plain;
  }
}

/** One direction of an RSA-AES session: AES-EAX with a 16-byte little-endian message counter as nonce. */
export class AesChannel {
  constructor(key) {
    this.eax = new Eax(key);
    this.counter = new Uint8Array(16);
  }

  step() { for (let i = 0; i < 16; i += 1) { this.counter[i] = (this.counter[i] + 1) & 255; if (this.counter[i]) break; } }

  /** [u16 length][cipher][tag] for each piece of at most 8192 bytes. */
  seal(data) {
    const parts = [];
    for (let o = 0; o < data.length || (o === 0 && data.length === 0); o += 8192) {
      const chunk = data.subarray(o, Math.min(data.length, o + 8192));
      const head = Uint8Array.of(chunk.length >> 8, chunk.length & 255);
      parts.push(head, this.eax.seal(this.counter, head, chunk));
      this.step();
      if (data.length === 0) break;
    }
    return concat(...parts);
  }

  /** Opens the message at the start of `raw` when it is all there: { plain, used } or null. */
  open(raw) {
    if (raw.length < 2) return null;
    const len = (raw[0] << 8) | raw[1];
    if (raw.length < 2 + len + 16) return null;
    const plain = this.eax.open(this.counter, raw.subarray(0, 2), raw.subarray(2, 2 + len), raw.subarray(2 + len, 2 + len + 16));
    if (!plain) throw new Error('error.cryptoCheck');
    this.step();
    return { plain, used: 2 + len + 16 };
  }
}

// ───────── RSA on BigInt

export const random = (n) => {
  const b = new Uint8Array(n);
  for (let o = 0; o < n; o += 65536) globalThis.crypto.getRandomValues(b.subarray(o, Math.min(n, o + 65536)));
  return b;
};
export const toBig = (bytes) => { let x = 0n; for (const b of bytes) x = (x << 8n) | BigInt(b); return x; };
export const fromBig = (x, size) => {
  const out = new Uint8Array(size);
  for (let i = size - 1; i >= 0; i -= 1) { out[i] = Number(x & 255n); x >>= 8n; }
  return out;
};
export function modPow(base, exp, mod) {
  let r = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return r;
}
function modInverse(a, m) {
  let [r0, r1, s0, s1] = [m, a % m, 0n, 1n];
  while (r1) { const q = r0 / r1; [r0, r1] = [r1, r0 - q * r1]; [s0, s1] = [s1, s0 - q * s1]; }
  return ((s0 % m) + m) % m;
}

const SMALL_PRIMES = (() => { const out = []; for (let n = 3; n < 2000; n += 2) if (out.every((p) => n % p)) out.push(n); return out.map(BigInt); })();

function probablyPrime(n) {
  for (const p of SMALL_PRIMES) if (n % p === 0n) return n === p;
  let d = n - 1n; let s = 0;
  while (!(d & 1n)) { d >>= 1n; s += 1; }
  const bytes = Math.ceil(n.toString(16).length / 2);
  for (let round = 0; round < 24; round += 1) {
    const a = 2n + (toBig(random(bytes)) % (n - 3n));
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let composite = true;
    for (let i = 1; i < s && composite; i += 1) { x = (x * x) % n; if (x === n - 1n) composite = false; }
    if (composite) return false;
  }
  return true;
}

function prime(bits) {
  for (;;) {
    const b = random(bits / 8);
    b[0] |= 0xc0; // the top two bits: the product has all its bits
    b[b.length - 1] |= 1;
    const p = toBig(b);
    if ((p - 1n) % 65537n !== 0n && probablyPrime(p)) return p;
  }
}

export class RsaKey {
  /** A fresh key pair of `bits` (the viewer's own, for one connection). */
  static generate(bits = 1024) {
    const e = 65537n;
    for (;;) {
      const p = prime(bits / 2);
      const q = prime(bits / 2);
      if (p === q) continue;
      const n = p * q;
      if (n.toString(2).length !== bits) continue;
      const d = modInverse(e, (p - 1n) * (q - 1n));
      const key = new RsaKey(n, e, bits / 8);
      Object.assign(key, { d, p, q, dp: d % (p - 1n), dq: d % (q - 1n), qi: modInverse(q, p) });
      return key;
    }
  }

  constructor(n, e, size) { this.n = n; this.e = e; this.size = size; }

  /** PKCS#1 v1.5 encryption (block type 2). */
  encrypt(message) {
    const k = this.size;
    if (message.length > k - 11) throw new Error('RSA message too long');
    const em = new Uint8Array(k);
    em[1] = 2;
    const ps = em.subarray(2, k - message.length - 1);
    let filled = 0;
    while (filled < ps.length) for (const b of random(ps.length)) if (b && filled < ps.length) ps[filled++] = b;
    em.set(message, k - message.length);
    return fromBig(modPow(toBig(em), this.e, this.n), k);
  }

  decrypt(cipher) {
    const c = toBig(cipher);
    // Chinese remainder theorem: two half-size powers.
    const m1 = modPow(c, this.dp, this.p);
    const m2 = modPow(c, this.dq, this.q);
    const h = (this.qi * (((m1 - m2) % this.p) + this.p)) % this.p;
    const em = fromBig(m2 + h * this.q, this.size);
    if (em[0] !== 0 || em[1] !== 2) throw new Error('error.cryptoCheck');
    const zero = em.indexOf(0, 2);
    if (zero < 10) throw new Error('error.cryptoCheck');
    return em.slice(zero + 1);
  }
}
