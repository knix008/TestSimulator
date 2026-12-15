// QR codes (ISO/IEC 18004): a text (as UTF-8 bytes) in the smallest version that holds it, with the
// error correction level asked for, as a square of booleans or as an SVG picture. No package needed.
// The same file is in the client (src/ui/qr.js) and in the server's console (gui/src/ui/qr.js).

/** Error correction words per block and blocks, per version 1–40, for the levels L, M, Q, H. */
const WORDS = {
  L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const BLOCKS = {
  L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
const LEVEL_BITS = { L: 1, M: 0, Q: 3, H: 2 };

// ───────── arithmetic in GF(256), x^8 + x^4 + x^3 + x^2 + 1
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ (x & 0x80 ? 0x11d : 0); }
for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function remainder(data, n) {
  // The generator (x - 1)(x - 2)(x - 4)…, highest power first without its leading 1.
  let gen = [1];
  for (let i = 0; i < n; i += 1) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const out = new Array(n).fill(0);
  for (const byte of data) {
    const factor = byte ^ out.shift();
    out.push(0);
    for (let i = 0; i < n; i += 1) out[i] ^= mul(gen[i + 1], factor);
  }
  return out;
}

/** Modules for data and error correction (the fixed patterns, format and version areas taken off). */
function rawModules(version) {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}
const dataWords = (version, level) => Math.floor(rawModules(version) / 8) - WORDS[level][version - 1] * BLOCKS[level][version - 1];

function alignPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let pos = version * 4 + 10; out.length < count; pos -= step) out.splice(1, 0, pos);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** How hard a picture is to read (the smaller, the better): long runs, blocks, finder look-alikes, balance. */
function penalty(m) {
  const n = m.length;
  let score = 0;
  let dark = 0;
  for (let a = 0; a < n; a += 1) {
    for (const at of [(b) => m[a][b], (b) => m[b][a]]) {
      let run = 1;
      let line = at(0) ? '1' : '0';
      for (let b = 1; b < n; b += 1) {
        line += at(b) ? '1' : '0';
        if (at(b) === at(b - 1)) { run += 1; if (run === 5) score += 3; else if (run > 5) score += 1; } else run = 1;
      }
      for (const look of ['10111010000', '00001011101']) for (let i = line.indexOf(look); i >= 0; i = line.indexOf(look, i + 1)) score += 40;
    }
    for (let b = 0; b < n; b += 1) {
      if (m[a][b]) dark += 1;
      if (a && b && m[a][b] === m[a - 1][b] && m[a][b] === m[a][b - 1] && m[a][b] === m[a - 1][b - 1]) score += 3;
    }
  }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

/** The text as a square of booleans (true: dark), without the quiet border. Throws when it is too long. */
export function qrMatrix(text, level = 'M') {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  const fits = (v) => 4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataWords(v, level) * 8;
  while (version <= 40 && !fits(version)) version += 1;
  if (version > 40) throw new RangeError('too long for a QR code');

  // ───────── the data words: byte mode, length, bytes, end, padding
  const bits = [];
  const put = (value, n) => { for (let i = n - 1; i >= 0; i -= 1) bits.push((value >> i) & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const room = dataWords(version, level) * 8;
  put(0, Math.min(4, room - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));

  // ───────── blocks with their error correction, interleaved
  const blocks = BLOCKS[level][version - 1];
  const ecc = WORDS[level][version - 1];
  const raw = Math.floor(rawModules(version) / 8);
  const shorts = blocks - (raw % blocks);
  const shortLength = Math.floor(raw / blocks) - ecc;
  const parts = [];
  for (let i = 0, at = 0; i < blocks; i += 1) {
    const piece = data.slice(at, at + shortLength + (i < shorts ? 0 : 1));
    at += piece.length;
    parts.push({ piece, check: remainder(piece, ecc) });
  }
  const words = [];
  for (let i = 0; i <= shortLength; i += 1) for (const p of parts) if (i < p.piece.length) words.push(p.piece[i]);
  for (let i = 0; i < ecc; i += 1) for (const p of parts) words.push(p.check[i]);

  // ───────── the fixed patterns
  const size = version * 4 + 17;
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = Boolean(dark); fixed[y][x] = true; } };
  for (let i = 0; i < size; i += 1) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  }
  const align = alignPositions(version);
  align.forEach((cx, i) => align.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) return;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const format = (mask) => {
    const value = (LEVEL_BITS[level] << 3) | mask;
    let rem = value;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const all = ((value << 10) | rem) ^ 0x5412;
    const bit = (i) => (all >> i) & 1;
    for (let i = 0; i <= 5; i += 1) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i += 1) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i += 1) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i += 1) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
    const all = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) { const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, (all >> i) & 1); set(b, a, (all >> i) & 1); }
  }

  // ───────── the words, in columns of two from the right, up and down
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i += 1) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - i : i;
      for (const x of [right, right - 1]) {
        if (fixed[y][x] || k >= words.length * 8) continue;
        m[y][x] = ((words[k >> 3] >> (7 - (k & 7))) & 1) === 1;
        k += 1;
      }
    }
  }

  // ───────── the mask that reads best
  const flip = (mask) => { for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) if (!fixed[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x]; };
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    flip(mask);
    format(mask);
    const p = penalty(m);
    if (p < least) { least = p; best = mask; }
    flip(mask);
  }
  flip(best);
  format(best);
  return m;
}

/** The text as an SVG picture: black on white with the quiet border, whatever the theme. */
export function qrSvg(text, { level = 'M', size = 200, label = '' } = {}) {
  const m = qrMatrix(text, level);
  const n = m.length + 8;
  let path = '';
  m.forEach((line, y) => line.forEach((dark, x) => { if (dark) path += `M${x + 4} ${y + 4}h1v1h-1z`; }));
  const name = label.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" class="qr" width="${size}" height="${size}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="${name}"><rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
