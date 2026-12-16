// The pictures of X windows as the server sends them (web/src/pixels.rs).

/** Packed pixels as R G B A bytes. */
export function unpack(b, at, n) {
  const out = new Uint8ClampedArray(n * 4);
  const seen = new Uint8Array(256);
  let r = 0; let g = 0; let bl = 0; let a = 255;
  let i = at;
  let o = 0;
  const end = n * 4;
  while (o < end) {
    const c = b[i++];
    if (c >= 0xc0 && c < 0xfe) {
      for (let k = (c & 63) + 1; k > 0 && o < end; k -= 1) { out[o] = r; out[o + 1] = g; out[o + 2] = bl; out[o + 3] = a; o += 4; }
      continue;
    }
    if (c < 0x40) { const s = c * 4; r = seen[s]; g = seen[s + 1]; bl = seen[s + 2]; a = seen[s + 3]; }
    else if (c < 0x80) { r = (r + ((c >> 4) & 3) - 2) & 255; g = (g + ((c >> 2) & 3) - 2) & 255; bl = (bl + (c & 3) - 2) & 255; }
    else if (c < 0xc0) { const d = (c & 63) - 32; const s = b[i++]; r = (r + d + (s >> 4) - 8) & 255; g = (g + d) & 255; bl = (bl + d + (s & 15) - 8) & 255; }
    else { r = b[i++]; g = b[i++]; bl = b[i++]; if (c === 0xff) a = b[i++]; }
    const s = ((r * 3 + g * 5 + bl * 7 + a * 11) & 63) * 4;
    seen[s] = r; seen[s + 1] = g; seen[s + 2] = bl; seen[s + 3] = a;
    out[o] = r; out[o + 1] = g; out[o + 2] = bl; out[o + 3] = a;
    o += 4;
  }
  return out;
}

/** One message with pixels: where they belong, and the picture. `last` ends what was sent together. */
export function picture(buffer) {
  const h = new DataView(buffer);
  const word = (i) => h.getUint32(i * 4, true);
  const [w, high] = [word(5), word(6)];
  const n = w * high;
  const pixels = (word(0) & 255) === 0 ? new Uint8ClampedArray(buffer, 32, n * 4) : unpack(new Uint8Array(buffer), 32, n);
  return { last: (word(0) >> 8) === 1, d: word(1), win: word(2), x: h.getInt32(12, true), y: h.getInt32(16, true), w, h: high, image: new ImageData(pixels, w, high) };
}
