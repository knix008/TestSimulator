// package designfile — still-image writers for slide export (DOM-free): BMP (24-bit), TIFF (baseline
// RGB, one strip), EMF (EMR_HEADER + EMR_STRETCHDIBITS + EMR_EOF). GIF uses media/gifEncoder.js,
// SVG pictures/vectorSvg.js.

/** RGBA → bottom-up BGR rows padded to 4 bytes (DIB bits); alpha is flattened onto `bg`. */
export function dibBits(rgba, w, h, bg = [255, 255, 255]) {
  const stride = Math.ceil((w * 3) / 4) * 4;
  const out = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * stride;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, a = rgba[i + 3] / 255;
      out[row + x * 3] = Math.round(rgba[i + 2] * a + bg[2] * (1 - a));
      out[row + x * 3 + 1] = Math.round(rgba[i + 1] * a + bg[1] * (1 - a));
      out[row + x * 3 + 2] = Math.round(rgba[i] * a + bg[0] * (1 - a));
    }
  }
  return { bits: out, stride };
}
function infoHeader(dv, o, w, h, size, ppm = 3780) {
  dv.setUint32(o, 40, true); dv.setInt32(o + 4, w, true); dv.setInt32(o + 8, h, true);
  dv.setUint16(o + 12, 1, true); dv.setUint16(o + 14, 24, true); dv.setUint32(o + 16, 0, true);
  dv.setUint32(o + 20, size, true); dv.setInt32(o + 24, ppm, true); dv.setInt32(o + 28, ppm, true);
  dv.setUint32(o + 32, 0, true); dv.setUint32(o + 36, 0, true);
}
export function encodeBmp(rgba, w, h) {
  const { bits } = dibBits(rgba, w, h);
  const out = new Uint8Array(54 + bits.length);
  const dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d;
  dv.setUint32(2, out.length, true); dv.setUint32(10, 54, true);
  infoHeader(dv, 14, w, h, bits.length);
  out.set(bits, 54);
  return out;
}

export function encodeTiff(rgba, w, h, dpi = 96) {
  const n = w * h;
  const px = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) { const a = rgba[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) px[i * 3 + c] = Math.round(rgba[i * 4 + c] * a + 255 * (1 - a)); }
  const tags = [
    [256, 4, 1, w], [257, 4, 1, h], [258, 3, 3, 'bps'], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 'data'],
    [277, 3, 1, 3], [278, 4, 1, h], [279, 4, 1, px.length], [282, 5, 1, 'xres'], [283, 5, 1, 'yres'], [284, 3, 1, 1], [296, 3, 1, 2],
  ];
  const ifdOff = 8, ifdSize = 2 + tags.length * 12 + 4;
  const bpsOff = ifdOff + ifdSize, xresOff = bpsOff + 6 + 2, yresOff = xresOff + 8, dataOff = yresOff + 8;
  const out = new Uint8Array(dataOff + px.length);
  const dv = new DataView(out.buffer);
  out[0] = 0x49; out[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, ifdOff, true);
  dv.setUint16(ifdOff, tags.length, true);
  tags.forEach(([tag, type, count, v], i) => {
    const o = ifdOff + 2 + i * 12;
    dv.setUint16(o, tag, true); dv.setUint16(o + 2, type, true); dv.setUint32(o + 4, count, true);
    const val = v === 'bps' ? bpsOff : v === 'data' ? dataOff : v === 'xres' ? xresOff : v === 'yres' ? yresOff : v;
    if (type === 3 && count === 1) dv.setUint16(o + 8, val, true); else dv.setUint32(o + 8, val, true);
  });
  dv.setUint32(ifdOff + 2 + tags.length * 12, 0, true);
  for (let i = 0; i < 3; i++) dv.setUint16(bpsOff + i * 2, 8, true);
  dv.setUint32(xresOff, dpi, true); dv.setUint32(xresOff + 4, 1, true);
  dv.setUint32(yresOff, dpi, true); dv.setUint32(yresOff + 4, 1, true);
  out.set(px, dataOff);
  return out;
}

/** EMF holding the picture as one EMR_STRETCHDIBITS record (96 dpi reference device). */
export function encodeEmf(rgba, w, h, { destW = w, destH = h } = {}) {
  const { bits } = dibBits(rgba, w, h);
  const HEADER = 108, SDB = 80 + 40 + bits.length, EOF = 20;
  const total = HEADER + SDB + EOF;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  const mm100 = (px) => Math.round((px * 2540) / 96);
  // EMR_HEADER
  dv.setUint32(0, 1, true); dv.setUint32(4, HEADER, true);
  dv.setInt32(8, 0, true); dv.setInt32(12, 0, true); dv.setInt32(16, destW - 1, true); dv.setInt32(20, destH - 1, true);   // rclBounds
  dv.setInt32(24, 0, true); dv.setInt32(28, 0, true); dv.setInt32(32, mm100(destW), true); dv.setInt32(36, mm100(destH), true);   // rclFrame (0.01 mm)
  dv.setUint32(40, 0x464d4520, true); dv.setUint32(44, 0x00010000, true); dv.setUint32(48, total, true); dv.setUint32(52, 3, true);
  dv.setUint16(56, 1, true); dv.setUint16(58, 0, true); dv.setUint32(60, 0, true); dv.setUint32(64, 0, true); dv.setUint32(68, 0, true);
  dv.setInt32(72, 1920, true); dv.setInt32(76, 1080, true); dv.setInt32(80, 508, true); dv.setInt32(84, 286, true);   // reference device px / mm
  dv.setUint32(88, 0, true); dv.setUint32(92, 0, true); dv.setUint32(96, 0, true);   // no pixel format, not OpenGL
  dv.setInt32(100, 508000, true); dv.setInt32(104, 285750, true);   // szlMicrometers
  // EMR_STRETCHDIBITS
  let o = HEADER;
  dv.setUint32(o, 81, true); dv.setUint32(o + 4, SDB, true);
  dv.setInt32(o + 8, 0, true); dv.setInt32(o + 12, 0, true); dv.setInt32(o + 16, destW - 1, true); dv.setInt32(o + 20, destH - 1, true);
  dv.setInt32(o + 24, 0, true); dv.setInt32(o + 28, 0, true);   // xDest, yDest
  dv.setInt32(o + 32, 0, true); dv.setInt32(o + 36, 0, true); dv.setInt32(o + 40, w, true); dv.setInt32(o + 44, h, true);   // src rect
  dv.setUint32(o + 48, 80, true); dv.setUint32(o + 52, 40, true); dv.setUint32(o + 56, 120, true); dv.setUint32(o + 60, bits.length, true);
  dv.setUint32(o + 64, 0, true); dv.setUint32(o + 68, 0x00cc0020, true);   // DIB_RGB_COLORS, SRCCOPY
  dv.setInt32(o + 72, destW, true); dv.setInt32(o + 76, destH, true);
  infoHeader(dv, o + 80, w, h, bits.length);
  out.set(bits, o + 120);
  // EMR_EOF
  o += SDB;
  dv.setUint32(o, 14, true); dv.setUint32(o + 4, EOF, true); dv.setUint32(o + 8, 0, true); dv.setUint32(o + 12, 16, true); dv.setUint32(o + 16, EOF, true);
  return out;
}

/** Records of an EMF (type, size) — used by the tests. */
export function emfRecords(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  for (let o = 0; o + 8 <= b.length;) { const type = dv.getUint32(o, true), size = dv.getUint32(o + 4, true); out.push({ type, size, offset: o }); if (!size) break; o += size; }
  return out;
}
