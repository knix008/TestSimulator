// Bytes written bit by bit, and the checksums of sound files.

/** Bits with the highest first, as most formats have them. */
export class BitWriter {
  constructor(size = 4096) { this.bytes = new Uint8Array(size); this.at = 0; this.left = 8; this.held = 0; }
  get bits() { return this.at * 8 + 8 - this.left; }
  room(n) { if (this.at + n < this.bytes.length) return; const more = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n + 64)); more.set(this.bytes); this.bytes = more; }
  /** The lowest `n` (up to 32) bits of `v`. */
  put(v, n) {
    if (this.at + 8 > this.bytes.length) this.room(8);
    while (n > 0) {
      const take = Math.min(n, this.left);
      this.held = (this.held << take) | (Math.floor(v / 2 ** (n - take)) & ((1 << take) - 1));
      this.left -= take;
      n -= take;
      if (!this.left) { this.bytes[this.at++] = this.held; this.held = 0; this.left = 8; }
    }
  }
  zeros(n) { for (; n > 24; n -= 24) this.put(0, 24); this.put(0, n); }
  align() { if (this.left < 8) this.put(0, this.left); }
  done() { this.align(); return this.bytes.slice(0, this.at); }
}

/** Bits with the lowest first (Vorbis). */
export class LowBitWriter {
  constructor(size = 4096) { this.bytes = new Uint8Array(size); this.bits = 0; }
  put(v, n) {
    if ((this.bits >> 3) + 8 > this.bytes.length) { const more = new Uint8Array(this.bytes.length * 2); more.set(this.bytes); this.bytes = more; }
    for (let i = 0; i < n;) {
      const at = this.bits & 7;
      const take = Math.min(8 - at, n - i);
      this.bytes[this.bits >> 3] |= (Math.floor(v / 2 ** i) & ((1 << take) - 1)) << at;
      this.bits += take;
      i += take;
    }
  }
  text(s) { for (const c of s) this.put(c.charCodeAt(0), 8); }
  done() { return this.bytes.slice(0, (this.bits + 7) >> 3); }
}

/** A table and a function for a checksum of `width` bits that starts at zero, with the highest bit first. */
export function crcOf(width, poly) {
  const top = 2 ** (width - 1);
  const mask = 2 ** width - 1;
  const table = Array.from({ length: 256 }, (_, i) => { let c = i * 2 ** (width - 8); for (let k = 0; k < 8; k++) c = c >= top ? ((c * 2) % 2 ** width ^ poly) >>> 0 : c * 2; return c >>> 0; });
  return (bytes, from = 0, to = bytes.length, start = 0) => {
    let c = start;
    for (let i = from; i < to; i++) c = ((((c * 256) % 2 ** width) ^ table[(Math.floor(c / 2 ** (width - 8)) ^ bytes[i]) & 255]) & mask) >>> 0;
    return c;
  };
}

export function join(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Lets the window breathe now and then; false when the work is to stop. */
export function breather({ isCancelled = () => false, onProgress = () => {} } = {}) {
  let last = 0;
  return async (share) => {
    const now = globalThis.performance?.now?.() ?? Date.now();
    if (now - last < 50) return true;
    last = now;
    onProgress(share);
    await new Promise((r) => { setTimeout(r); });
    return !isCancelled();
  };
}
