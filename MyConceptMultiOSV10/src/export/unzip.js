// Reading ZIP files (Import › ZIP: Notion and other Markdown exports). Stored and deflated entries;
// deflate is undone by a small inflate (RFC 1951) so it works synchronously in every webview and in Node.

const decoder = new TextDecoder();

/** [{ name, data: Uint8Array }] for every file in the archive (folders skipped). */
export function unzip(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // End of central directory: the last 0x06054b50 within the final 64 KiB.
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw Object.assign(new Error('format.notZip'), { code: 'format.notZip' });
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const rawName = data.subarray(at + 46, at + 46 + nameLength);
    const name = flags & 0x800 ? decoder.decode(rawName) : decodeCp437OrUtf8(rawName);
    at += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    const localName = view.getUint16(local + 26, true);
    const localExtra = view.getUint16(local + 28, true);
    const start = local + 30 + localName + localExtra;
    const raw = data.subarray(start, start + compressed);
    if (method === 0) out.push({ name, data: raw.slice() });
    else if (method === 8) out.push({ name, data: inflate(raw) });
  }
  return out;
}

function decodeCp437OrUtf8(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return String.fromCharCode(...bytes); }
}

// ───────────────────────── inflate

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function buildTree(lengths) {
  const counts = new Uint16Array(16);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offsets[i] = offsets[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  lengths.forEach((l, symbol) => { if (l) symbols[offsets[l]++] = symbol; });
  return { counts, symbols };
}

/** Raw deflate data → bytes. */
export function inflate(input) {
  let pos = 0;
  let bit = 0;
  let out = new Uint8Array(Math.max(1024, input.length * 4));
  let size = 0;
  const ensure = (n) => {
    if (size + n <= out.length) return;
    const bigger = new Uint8Array(Math.max(out.length * 2, size + n));
    bigger.set(out.subarray(0, size));
    out = bigger;
  };
  const bits = (n) => {
    let value = 0;
    for (let i = 0; i < n; i++) {
      if (pos >= input.length) throw new Error('format.badZip');
      value |= ((input[pos] >> bit) & 1) << i;
      if (++bit === 8) { bit = 0; pos++; }
    }
    return value;
  };
  const decode = (tree) => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = tree.counts[len];
      if (code - count < first) return tree.symbols[index + (code - first)];
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('format.badZip');
  };
  const fixedLit = buildTree([...Array(144).fill(8), ...Array(112).fill(9), ...Array(24).fill(7), ...Array(8).fill(8)]);
  const fixedDist = buildTree(Array(30).fill(5));
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      if (bit) { bit = 0; pos++; }
      const len = input[pos] | (input[pos + 1] << 8);
      pos += 4;
      ensure(len);
      out.set(input.subarray(pos, pos + len), size);
      size += len;
      pos += len;
      continue;
    }
    let lit = fixedLit;
    let dist = fixedDist;
    if (type === 2) {
      const hlit = bits(5) + 257;
      const hdist = bits(5) + 1;
      const hclen = bits(4) + 4;
      const cl = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) cl[CL_ORDER[i]] = bits(3);
      const clTree = buildTree(cl);
      const lengths = [];
      while (lengths.length < hlit + hdist) {
        const symbol = decode(clTree);
        if (symbol < 16) lengths.push(symbol);
        else if (symbol === 16) { const prev = lengths[lengths.length - 1]; for (let r = bits(2) + 3; r > 0; r--) lengths.push(prev); }
        else if (symbol === 17) for (let r = bits(3) + 3; r > 0; r--) lengths.push(0);
        else for (let r = bits(7) + 11; r > 0; r--) lengths.push(0);
      }
      lit = buildTree(lengths.slice(0, hlit));
      dist = buildTree(lengths.slice(hlit));
    } else if (type === 3) throw new Error('format.badZip');
    for (;;) {
      const symbol = decode(lit);
      if (symbol < 256) { ensure(1); out[size++] = symbol; continue; }
      if (symbol === 256) break;
      const li = symbol - 257;
      const length = LENGTH_BASE[li] + bits(LENGTH_EXTRA[li]);
      const di = decode(dist);
      const distance = DIST_BASE[di] + bits(DIST_EXTRA[di]);
      ensure(length);
      for (let i = 0; i < length; i++) { out[size] = out[size - distance]; size++; }
    }
  }
  return out.slice(0, size);
}
