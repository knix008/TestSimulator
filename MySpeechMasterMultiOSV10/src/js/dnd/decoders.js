// package dnd: small picture decoders the webview lacks — TGA, PCX, PNM/PAM, DDS (uncompressed, BC1–BC3),
// Photoshop composite (PSD/PSB, 8/16 bit, RGB / grey / CMYK / indexed), camera RAW embedded JPEG preview,
// CUR → ICO. Every decoder returns { w, h, data: Uint8ClampedArray (RGBA) }. DOM-free (unit tests).

const rgba = (w, h) => ({ w, h, data: new Uint8ClampedArray(w * h * 4) });
const u16le = (u8, p) => u8[p] | (u8[p + 1] << 8);
const u32le = (u8, p) => (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0;
const u16be = (u8, p) => (u8[p] << 8) | u8[p + 1];
const u32be = (u8, p) => ((u8[p] << 24) | (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]) >>> 0;
function check(w, h) { if (!(w > 0 && h > 0) || w * h > 120e6) throw new Error(`bad picture size ${w} × ${h}`); }

// ── TGA (Truevision): colour-mapped, true colour, grey, each raw or RLE ──
export function decodeTga(u8) {
  const idLen = u8[0], cmapType = u8[1], type = u8[2];
  const cmapStart = u16le(u8, 3), cmapLen = u16le(u8, 5), cmapDepth = u8[7];
  const w = u16le(u8, 12), h = u16le(u8, 14), bpp = u8[16], desc = u8[17];
  check(w, h);
  if (![1, 2, 3, 9, 10, 11].includes(type)) throw new Error(`TGA type ${type} is not supported`);
  let p = 18 + idLen;
  const cmap = [];
  if (cmapType === 1) {
    const cb = Math.ceil(cmapDepth / 8);
    for (let i = 0; i < cmapLen; i++, p += cb) cmap[cmapStart + i] = px(u8, p, cmapDepth);
  }
  const base = type & 7, rle = type & 8, pb = Math.ceil(bpp / 8);
  const n = w * h, pixels = new Array(n);
  const read = () => {
    let c;
    if (base === 1) c = cmap[bpp === 16 ? u16le(u8, p) : u8[p]] || [0, 0, 0, 255];
    else if (base === 3) { const g = u8[p]; c = [g, g, g, bpp === 16 ? u8[p + 1] : 255]; }
    else c = px(u8, p, bpp);
    p += pb;
    return c;
  };
  for (let i = 0; i < n;) {
    if (rle) {
      const hdr = u8[p++], cnt = (hdr & 0x7f) + 1;
      if (hdr & 0x80) { const c = read(); for (let k = 0; k < cnt && i < n; k++) pixels[i++] = c; }
      else for (let k = 0; k < cnt && i < n; k++) pixels[i++] = read();
    } else pixels[i++] = read();
    if (p > u8.length + pb) throw new Error('TGA data ends early');
  }
  const out = rgba(w, h);
  const top = desc & 0x20, right = desc & 0x10;
  const alphaBits = desc & 0x0f;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = pixels[y * w + x] || [0, 0, 0, 255];
    const dy = top ? y : h - 1 - y, dx = right ? w - 1 - x : x;
    const o = (dy * w + dx) * 4;
    out.data[o] = c[0]; out.data[o + 1] = c[1]; out.data[o + 2] = c[2]; out.data[o + 3] = (bpp === 32 || (bpp === 16 && base !== 3)) && alphaBits ? c[3] : base === 3 && bpp === 16 ? c[3] : 255;
  }
  return out;
}
function px(u8, p, bits) {
  if (bits === 15 || bits === 16) { const v = u16le(u8, p); return [((v >> 10) & 31) * 255 / 31 | 0, ((v >> 5) & 31) * 255 / 31 | 0, (v & 31) * 255 / 31 | 0, bits === 16 ? (v & 0x8000 ? 255 : 0) : 255]; }
  if (bits === 24) return [u8[p + 2], u8[p + 1], u8[p], 255];
  if (bits === 32) return [u8[p + 2], u8[p + 1], u8[p], u8[p + 3]];
  const g = u8[p]; return [g, g, g, 255];
}

// ── PCX (ZSoft): 1-bit mono, 16 colours (4 planes), 256 colours, 24/32-bit planes ──
export function decodePcx(u8) {
  if (u8[0] !== 0x0a) throw new Error('not a PCX file');
  const enc = u8[2], bits = u8[3];
  const w = u16le(u8, 8) - u16le(u8, 4) + 1, h = u16le(u8, 10) - u16le(u8, 6) + 1;
  const planes = u8[65], bpl = u16le(u8, 66);
  check(w, h);
  const line = bpl * planes;
  const raw = new Uint8Array(line * h);
  let p = 128, o = 0;
  while (o < raw.length && p < u8.length) {
    const b = u8[p++];
    if (enc === 1 && (b & 0xc0) === 0xc0) { const v = u8[p++]; for (let k = b & 0x3f; k > 0 && o < raw.length; k--) raw[o++] = v; } else raw[o++] = b;
  }
  const out = rgba(w, h);
  const ega = u8.subarray(16, 64);
  let pal256 = null;
  if (bits === 8 && planes === 1) { const at = u8.length - 769; pal256 = u8[at] === 0x0c ? u8.subarray(at + 1) : ega; }
  for (let y = 0; y < h; y++) {
    const row = raw.subarray(y * line, (y + 1) * line);
    for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4;
      let r, g, b, a = 255;
      if (bits === 8 && planes === 1) { const i = row[x] * 3; r = pal256[i]; g = pal256[i + 1]; b = pal256[i + 2]; }
      else if (bits === 8 && planes >= 3) { r = row[x]; g = row[bpl + x]; b = row[2 * bpl + x]; if (planes === 4) a = row[3 * bpl + x]; }
      else if (bits === 1) {
        let idx = 0;
        for (let pl = 0; pl < planes; pl++) idx |= ((row[pl * bpl + (x >> 3)] >> (7 - (x & 7))) & 1) << pl;
        if (planes === 1) { r = g = b = idx ? 255 : 0; } else { r = ega[idx * 3]; g = ega[idx * 3 + 1]; b = ega[idx * 3 + 2]; }
      } else if (bits === 4 && planes === 1) { const idx = (row[x >> 1] >> ((x & 1) ? 0 : 4)) & 15; r = ega[idx * 3]; g = ega[idx * 3 + 1]; b = ega[idx * 3 + 2]; }
      else throw new Error(`PCX ${bits}-bit × ${planes} planes is not supported`);
      out.data[d] = r; out.data[d + 1] = g; out.data[d + 2] = b; out.data[d + 3] = a;
    }
  }
  return out;
}

// ── PNM: P1–P6 and PAM (P7) ──
export function decodePnm(u8) {
  const kind = String.fromCharCode(u8[0], u8[1]);
  let p = 2;
  const token = () => {
    for (;;) {
      while (p < u8.length && /\s/.test(String.fromCharCode(u8[p]))) p++;
      if (u8[p] === 0x23) { while (p < u8.length && u8[p] !== 0x0a) p++; continue; }
      break;
    }
    let s = '';
    while (p < u8.length && !/\s/.test(String.fromCharCode(u8[p]))) s += String.fromCharCode(u8[p++]);
    return s;
  };
  let w, h, max = 1, depth = 1, tupl = '';
  if (kind === 'P7') {
    for (;;) {
      const k = token();
      if (k === 'ENDHDR' || !k) break;
      const v = token();
      if (k === 'WIDTH') w = +v; else if (k === 'HEIGHT') h = +v; else if (k === 'DEPTH') depth = +v; else if (k === 'MAXVAL') max = +v; else if (k === 'TUPLTYPE') tupl = v;
    }
    p++;
  } else {
    w = +token(); h = +token();
    if (kind !== 'P1' && kind !== 'P4') max = +token();
    depth = kind === 'P3' || kind === 'P6' ? 3 : 1;
    p++;   // the single white-space after the header
  }
  check(w, h);
  const out = rgba(w, h);
  const wide = max > 255;
  const scale = (v) => (v * 255 / max) | 0;
  const ascii = kind === 'P1' || kind === 'P2' || kind === 'P3';
  let bitRow = Math.ceil(w / 8);
  for (let i = 0; i < w * h; i++) {
    const d = i * 4;
    let c = [];
    if (kind === 'P1') { const v = +token(); c = [v ? 0 : 255]; }
    else if (kind === 'P4') { const y = (i / w) | 0, x = i % w; const v = (u8[p + y * bitRow + (x >> 3)] >> (7 - (x & 7))) & 1; c = [v ? 0 : 255]; }
    else for (let k = 0; k < depth; k++) {
      let v;
      if (ascii) v = +token(); else if (wide) { v = u16be(u8, p); p += 2; } else v = u8[p++];
      c.push(scale(v));
    }
    const grey = depth === 1 || depth === 2 || /GRAYSCALE|BLACKANDWHITE/.test(tupl);
    if (grey) { out.data[d] = out.data[d + 1] = out.data[d + 2] = c[0]; out.data[d + 3] = depth === 2 ? c[1] : 255; }
    else { out.data[d] = c[0]; out.data[d + 1] = c[1]; out.data[d + 2] = c[2]; out.data[d + 3] = depth >= 4 ? c[3] : 255; }
  }
  return out;
}

// ── DDS: uncompressed (bit masks) and BC1 / BC2 / BC3 (DXT1 / DXT3 / DXT5) ──
export function decodeDds(u8) {
  if (String.fromCharCode(...u8.subarray(0, 4)) !== 'DDS ') throw new Error('not a DDS file');
  const h = u32le(u8, 12), w = u32le(u8, 16);
  check(w, h);
  const pfFlags = u32le(u8, 80), four = String.fromCharCode(...u8.subarray(84, 88));
  const out = rgba(w, h);
  let p = 128;
  if (pfFlags & 4) {
    if (four === 'DX10') throw new Error('DDS DX10 textures are not supported');
    const bc = { DXT1: 1, DXT2: 2, DXT3: 2, DXT4: 3, DXT5: 3 }[four];
    if (!bc) throw new Error(`DDS ${four} is not supported`);
    const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4), size = bc === 1 ? 8 : 16;
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++, p += size) {
      const alpha = new Array(16).fill(255);
      let cp = p;
      if (bc === 2) { for (let i = 0; i < 16; i++) alpha[i] = ((u8[p + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17; cp = p + 8; }
      if (bc === 3) {
        const a0 = u8[p], a1 = u8[p + 1];
        const pal = [a0, a1];
        if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7 | 0);
        else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5 | 0); pal.push(0, 255); }
        let bitsLo = u8[p + 2] | (u8[p + 3] << 8) | (u8[p + 4] << 16), bitsHi = u8[p + 5] | (u8[p + 6] << 8) | (u8[p + 7] << 16);
        for (let i = 0; i < 16; i++) { const v = i < 8 ? (bitsLo >> (3 * i)) & 7 : (bitsHi >> (3 * (i - 8))) & 7; alpha[i] = pal[v]; }
        cp = p + 8;
      }
      const c0 = u16le(u8, cp), c1 = u16le(u8, cp + 2);
      const c = (v) => [((v >> 11) & 31) * 255 / 31 | 0, ((v >> 5) & 63) * 255 / 63 | 0, (v & 31) * 255 / 31 | 0];
      const a = c(c0), b = c(c1);
      const pal = [[...a, 255], [...b, 255]];
      if (c0 > c1 || bc !== 1) { pal.push([(2 * a[0] + b[0]) / 3 | 0, (2 * a[1] + b[1]) / 3 | 0, (2 * a[2] + b[2]) / 3 | 0, 255], [(a[0] + 2 * b[0]) / 3 | 0, (a[1] + 2 * b[1]) / 3 | 0, (a[2] + 2 * b[2]) / 3 | 0, 255]); }
      else pal.push([(a[0] + b[0]) / 2 | 0, (a[1] + b[1]) / 2 | 0, (a[2] + b[2]) / 2 | 0, 255], [0, 0, 0, 0]);
      const idx = u32le(u8, cp + 4);
      for (let i = 0; i < 16; i++) {
        const x = bx * 4 + (i & 3), y = by * 4 + (i >> 2);
        if (x >= w || y >= h) continue;
        const col = pal[(idx >> (2 * i)) & 3], d = (y * w + x) * 4;
        out.data[d] = col[0]; out.data[d + 1] = col[1]; out.data[d + 2] = col[2]; out.data[d + 3] = bc === 1 ? col[3] : alpha[i];
      }
    }
    return out;
  }
  const bits = u32le(u8, 88), masks = [92, 96, 100, 104].map((o) => u32le(u8, o));
  const hasAlpha = pfFlags & 1, bytes = bits / 8;
  if (![8, 16, 24, 32].includes(bits)) throw new Error(`DDS ${bits}-bit is not supported`);
  const chan = (v, m) => { if (!m) return null; let s = 0; while (!((m >>> s) & 1)) s++; const max = m >>> s; return Math.round(((v & m) >>> s) * 255 / max); };
  for (let i = 0; i < w * h; i++, p += bytes) {
    let v = 0;
    for (let k = 0; k < bytes; k++) v |= u8[p + k] << (8 * k);
    v >>>= 0;
    const d = i * 4;
    if (pfFlags & 0x20000) { const g = chan(v, masks[0]) ?? 0; out.data[d] = out.data[d + 1] = out.data[d + 2] = g; }
    else { out.data[d] = chan(v, masks[0]) ?? 0; out.data[d + 1] = chan(v, masks[1]) ?? 0; out.data[d + 2] = chan(v, masks[2]) ?? 0; }
    out.data[d + 3] = hasAlpha ? (chan(v, masks[3]) ?? 255) : 255;
  }
  return out;
}

// ── Photoshop: the flattened composite at the end of the file ──
export function decodePsd(u8) {
  if (String.fromCharCode(...u8.subarray(0, 4)) !== '8BPS') throw new Error('not a Photoshop file');
  const big = u16be(u8, 4) === 2;
  const channels = u16be(u8, 12), h = u32be(u8, 14), w = u32be(u8, 18), depth = u16be(u8, 22), mode = u16be(u8, 24);
  check(w, h);
  if (![1, 8, 16].includes(depth)) throw new Error(`Photoshop ${depth}-bit is not supported`);
  let p = 26;
  const cmLen = u32be(u8, p); const palette = u8.subarray(p + 4, p + 4 + cmLen); p += 4 + cmLen;
  p += 4 + u32be(u8, p);   // image resources
  if (big) p += 8 + u32be(u8, p) * 2 ** 32 + u32be(u8, p + 4); else p += 4 + u32be(u8, p);   // layers and masks
  const comp = u16be(u8, p); p += 2;
  const rowBytes = depth === 1 ? Math.ceil(w / 8) : w * (depth / 8);
  const plane = rowBytes * h;
  const nch = Math.min(channels, mode === 4 ? 5 : mode === 3 ? 4 : 2);
  const data = new Uint8Array(plane * nch);
  if (comp === 0) data.set(u8.subarray(p, p + data.length));
  else if (comp === 1) {
    const cnt = [];
    for (let i = 0; i < channels * h; i++) { cnt.push(big ? u32be(u8, p) : u16be(u8, p)); p += big ? 4 : 2; }
    let o = 0;
    for (let i = 0; i < nch * h; i++) {
      const end = p + cnt[i];
      let q = p, row = o;
      while (q < end && o < row + rowBytes) {
        const n = (u8[q] << 24) >> 24; q++;
        if (n >= 0) { for (let k = 0; k <= n; k++) data[o++] = u8[q++]; }
        else if (n !== -128) { const v = u8[q++]; for (let k = 0; k < 1 - n; k++) data[o++] = v; }
      }
      p = end; o = row + rowBytes;
    }
  } else throw new Error('Photoshop ZIP-compressed composites are not supported');
  const at = (c, i) => (depth === 16 ? data[c * plane + i * 2] : depth === 1 ? (((data[c * plane + ((i / w) | 0) * rowBytes + ((i % w) >> 3)] >> (7 - (i % w & 7))) & 1) ? 0 : 255) : data[c * plane + i]);
  const out = rgba(w, h);
  for (let i = 0; i < w * h; i++) {
    const d = i * 4;
    let r, g, b, a = 255;
    if (mode === 3) { r = at(0, i); g = at(1, i); b = at(2, i); if (channels >= 4) a = at(3, i); }
    else if (mode === 4) { const c = at(0, i), m = at(1, i), y = at(2, i), k = at(3, i); r = c * k / 255; g = m * k / 255; b = y * k / 255; if (channels >= 5) a = at(4, i); }
    else if (mode === 2) { const v = at(0, i); r = palette[v]; g = palette[256 + v]; b = palette[512 + v]; }
    else { r = g = b = at(0, i); if (channels >= 2 && mode === 1) a = at(1, i); }
    out.data[d] = r; out.data[d + 1] = g; out.data[d + 2] = b; out.data[d + 3] = a;
  }
  return out;
}

// ── camera RAW: the largest embedded JPEG preview ──
/** The bytes of the largest complete JPEG stream inside `u8` (RAW files keep full-size previews), or null. */
export function embeddedJpeg(u8, minBytes = 2048) {
  let best = null;
  for (let i = 0; i + 3 < u8.length; i++) {
    if (u8[i] !== 0xff || u8[i + 1] !== 0xd8 || u8[i + 2] !== 0xff) continue;
    const end = jpegEnd(u8, i);
    if (end && (!best || end - i > best[1] - best[0])) best = [i, end];
    if (end) i = end - 1;
  }
  return best && best[1] - best[0] >= minBytes ? u8.subarray(best[0], best[1]) : null;
}
function jpegEnd(u8, start) {
  let p = start + 2;
  while (p + 2 <= u8.length) {
    if (u8[p] !== 0xff) return null;
    const m = u8[p + 1];
    if (m === 0xff) { p++; continue; }
    if (m === 0xd9) return p + 2;
    if (m >= 0xd0 && m <= 0xd7) { p += 2; continue; }
    if (p + 4 > u8.length) return null;
    const len = u16be(u8, p + 2);
    if (len < 2) return null;
    p += 2 + len;
    if (m === 0xda) {   // entropy-coded data up to the next marker that is not a stuffed byte / restart
      while (p + 1 < u8.length) {
        if (u8[p] === 0xff && u8[p + 1] !== 0 && !(u8[p + 1] >= 0xd0 && u8[p + 1] <= 0xd7)) break;
        p++;
      }
    }
  }
  return null;
}

/** .cur → .ico bytes (the same container; the browser engine only reads type 1). */
export function curToIco(u8) { const c = u8.slice(); c[2] = 1; return c; }

/** The image count of a TIFF (IFD chain length); 1 when it cannot be read. */
export function tiffPageCount(u8) {
  try {
    const le = u8[0] === 0x49;
    const r16 = (p) => (le ? u16le(u8, p) : u16be(u8, p)), r32 = (p) => (le ? u32le(u8, p) : u32be(u8, p));
    let off = r32(4), n = 0;
    const seen = new Set();
    while (off && off + 2 < u8.length && !seen.has(off) && n < 1000) { seen.add(off); n++; off = r32(off + 2 + r16(off) * 12); }
    return Math.max(1, n);
  } catch { return 1; }
}
