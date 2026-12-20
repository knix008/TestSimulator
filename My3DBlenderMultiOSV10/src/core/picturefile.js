// Pictures the window cannot show by itself: OpenEXR, Radiance HDR, TIFF and TGA, read into numbers. The document keeps the file beside a plain preview.
import { isExr, layerPicture, mainLayer, readExr } from './exr.js';
import { inflateZlib } from './inflate.js';
import { encodePNGDataUrl } from './paint.js';
import { exrOf } from './lightfile.js';
import { isWidePng, readPng16 } from './png16.js';

const toLinear = (c) => (c <= 0.04045 ? (c < 0 ? 0 : c / 12.92) : ((c + 0.055) / 1.055) ** 2.4);
const toShown = (c) => (c <= 0.0031308 ? (c > 0 ? c * 12.92 : 0) : 1.055 * c ** (1 / 2.4) - 0.055);

// ─────────────── Radiance
function radiance(b) {
  let at = 0;
  const line = () => { const from = at; while (at < b.length && b[at] !== 10) at++; return String.fromCharCode(...b.subarray(from, at++)); };
  let size = null;
  while (at < b.length && !size) size = /^([-+])([XY])\s+(\d+)\s+([-+])([XY])\s+(\d+)$/.exec(line().trim());
  if (!size) throw new Error('The size of the Radiance picture is missing');
  const rows = Number(size[3]); const row = Number(size[6]); const turned = size[2] === 'X';
  const [width, height] = turned ? [rows, row] : [row, rows];
  const data = new Float32Array(width * height * 4).fill(1); const px = new Uint8Array(row * 4);
  const early = () => { throw new Error('The Radiance picture ends too early'); };
  for (let j = 0; j < rows; j++) {
    if (row >= 8 && row < 32768 && b[at] === 2 && b[at + 1] === 2 && ((b[at + 2] << 8) | b[at + 3]) === row) {
      at += 4;
      for (let c = 0; c < 4; c++) for (let x = 0; x < row;) {
        let n = b[at++]; if (n === undefined) early();
        if (n > 128) { n -= 128; const v = b[at++]; while (n-- && x < row) px[x++ * 4 + c] = v; } else while (n-- && x < row) px[x++ * 4 + c] = b[at++];
      }
    } else {
      let shift = 0;
      for (let x = 0; x < row;) {
        const p = b.subarray(at, at + 4); at += 4; if (p.length < 4) early();
        if (p[0] === 1 && p[1] === 1 && p[2] === 1 && x) { for (let n = p[3] << shift; n > 0 && x < row; n--, x++) px.copyWithin(x * 4, x * 4 - 4, x * 4); shift += 8; } else { px.set(p, x++ * 4); shift = 0; }
      }
    }
    for (let i = 0; i < row; i++) {
      const k = px[i * 4 + 3] ? 2 ** (px[i * 4 + 3] - 136) : 0;
      let [x, y] = turned ? [j, i] : [i, j];
      if (size[turned ? 1 : 4] === '-') x = width - 1 - x;
      if (size[turned ? 4 : 1] === '+') y = height - 1 - y;
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = px[i * 4 + c] * k;
    }
  }
  return { width, height, data, kind: 'HDR', space: 'Linear Rec.709' };
}

// ─────────────── TGA
function targa(b) {
  const word = (i) => b[i] | (b[i + 1] << 8);
  const [idLength, map, type] = b; const [width, height, depth, flags] = [word(12), word(14), b[16], b[17]]; const base = type & 7; const packed = type > 8;
  let at = 18 + idLength; const mapDepth = b[7]; const mapBytes = (mapDepth + 7) >> 3; const first = word(3); const palette = at;
  if (map) at += word(5) * mapBytes;
  const rgba = new Uint8ClampedArray(width * height * 4); const size = (depth + 7) >> 3;
  const colour = (i, d, o) => {
    if (d === 15 || d === 16) { const v = word(i); const up = (x) => (x << 3) | (x >> 2); rgba[o] = up((v >> 10) & 31); rgba[o + 1] = up((v >> 5) & 31); rgba[o + 2] = up(v & 31); rgba[o + 3] = 255; } else { rgba[o] = b[i + 2]; rgba[o + 1] = b[i + 1]; rgba[o + 2] = b[i]; rgba[o + 3] = d === 32 ? b[i + 3] : 255; }
  };
  const one = (i, o) => {
    if (base === 2) colour(i, depth, o); else if (base === 1) colour(palette + ((depth === 8 ? b[i] : word(i)) - first) * mapBytes, mapDepth, o); else { rgba[o] = rgba[o + 1] = rgba[o + 2] = b[i]; rgba[o + 3] = depth === 16 ? b[i + 1] : 255; }
  };
  let left = 0; let same = false; const total = width * height;
  for (let n = 0; n < total; n++) {
    if (packed && !left) { const c = b[at++]; left = (c & 127) + 1; same = c > 127; }
    const x = n % width; const y = (n - x) / width; one(at, ((flags & 32 ? y : height - 1 - y) * width + (flags & 16 ? width - 1 - x : x)) * 4);
    if (!packed) at += size; else { left--; if (!same || !left) at += size; }
  }
  // A file that says nothing of alpha and holds none at all is solid.
  if (depth === 32 && !(flags & 15)) { let any = false; for (let i = 3; i < rgba.length && !any; i += 4) any = rgba[i] > 0; if (!any) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255; }
  return { width, height, rgba, kind: 'TGA', space: 'sRGB' };
}

// ─────────────── TIFF
/** Codes of nine to twelve bits for strings seen before: each string stands in the output already, at `from`, `long` bytes. */
function lzw(src, size) {
  const out = new Uint8Array(size); const from = new Int32Array(4096); const long = new Int32Array(4096);
  let [o, next, bits, hold, have, prev, prevLong, i] = [0, 258, 9, 0, 0, -1, 0, 0];
  // Very old files keep their codes the other way round.
  const old = src[0] === 0 && src[1] & 1;
  while (o < size) {
    while (have < bits) { if (i >= src.length) return out; const b = src[i++]; if (old) hold |= b << have; else hold = (hold << 8) | b; have += 8; }
    let code; have -= bits;
    if (old) { code = hold & ((1 << bits) - 1); hold >>>= bits; } else { code = (hold >>> have) & ((1 << bits) - 1); hold &= (1 << have) - 1; }
    if (code === 257) break;
    if (code === 256) { next = 258; bits = 9; prev = -1; continue; }
    const at = o;
    if (code < 256) out[o++] = code;
    else if (code < next) for (let k = 0; k < long[code] && o < size; k++) out[o++] = out[from[code] + k];
    else { if (prev < 0) throw new Error('The TIFF picture is damaged'); for (let k = 0; k < prevLong && o < size; k++) out[o++] = out[prev + k]; if (o < size) out[o++] = out[prev]; }
    if (prev >= 0 && next < 4096) { from[next] = prev; long[next++] = prevLong + 1; }
    prev = at; prevLong = o - at;
    if (next + (old ? 0 : 1) >= 1 << bits && bits < 12) bits++;
  }
  return out;
}
function packbits(src, size) {
  const out = new Uint8Array(size); let o = 0;
  for (let i = 0; i < src.length && o < size;) { const n = (src[i++] << 24) >> 24; if (n >= 0) { out.set(src.subarray(i, i + Math.min(n + 1, size - o)), o); i += n + 1; o += n + 1; } else if (n > -128) { out.fill(src[i++], o, o + 1 - n); o += 1 - n; } }
  return out;
}
const half = (x) => { const e = (x >> 10) & 31; const m = x & 1023; return (x & 0x8000 ? -1 : 1) * (e ? (e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15)) : m * 2 ** -24); };
const WIDE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };
function tags(b, v, small) {
  const big = v.getUint16(2, small) === 43; const out = new Map();
  const long = (i) => v.getUint32(i + (small ? 0 : 4), small) + v.getUint32(i + (small ? 4 : 0), small) * 2 ** 32;
  let at = big ? long(8) : v.getUint32(4, small); const count = big ? long(at) : v.getUint16(at, small); at += big ? 8 : 2;
  const read = { 3: (q) => v.getUint16(q, small), 4: (q) => v.getUint32(q, small), 5: (q) => v.getUint32(q, small) / v.getUint32(q + 4, small), 8: (q) => v.getInt16(q, small), 9: (q) => v.getInt32(q, small), 11: (q) => v.getFloat32(q, small), 12: (q) => v.getFloat64(q, small), 13: (q) => v.getUint32(q, small), 16: long, 18: long };
  for (let i = 0; i < count; i++, at += big ? 20 : 12) {
    const type = v.getUint16(at + 2, small); const n = big ? long(at + 4) : v.getUint32(at + 4, small); const w = WIDE[type] ?? 1; const here = at + (big ? 12 : 8);
    const p = n * w <= (big ? 8 : 4) ? here : big ? long(here) : v.getUint32(here, small); const one = read[type] ?? ((q) => b[q]);
    out.set(v.getUint16(at, small), Array.from({ length: n }, (_, k) => one(p + k * w)));
  }
  return out;
}
function tiff(b) {
  const small = b[0] === 0x49; const t = tags(b, new DataView(b.buffer, b.byteOffset, b.byteLength), small);
  const one = (tag, def) => t.get(tag)?.[0] ?? def;
  const [w, h, codec, look, per, planar, guess, form, turn, bits] = [one(256), one(257), one(259, 1), one(262, 1), one(277, 1), one(284, 1), one(317, 1), one(339, 1), one(274, 1), one(258, 1)];
  if (t.get(258)?.some((x) => x !== bits)) throw new Error('This TIFF picture has channels of different depths');
  if (![1, 5, 8, 32773, 32946].includes(codec)) throw new Error(`This TIFF picture is packed in a way that is not read here (${{ 2: 'fax', 3: 'fax', 4: 'fax', 6: 'JPEG', 7: 'JPEG' }[codec] ?? codec})`);
  if (![0, 1, 2, 3, 5].includes(look)) throw new Error(`The colours of this TIFF picture are of a kind that is not read here (${{ 6: 'YCbCr', 8: 'Lab' }[look] ?? look})`);
  const tiled = t.has(322); const tw = tiled ? one(322) : w; const th = tiled ? one(323) : Math.min(one(278, h), h); const [over, down] = [Math.ceil(w / tw), Math.ceil(h / th)];
  const places = t.get(tiled ? 324 : 273); const sizes = t.get(tiled ? 325 : 279); const layers = planar === 2 ? per : 1; const inOne = planar === 2 ? 1 : per;
  const values = new Float64Array(w * h * per); const rowBytes = Math.ceil((tw * inOne * bits) / 8); const bytes = bits >> 3; const top = form === 3 ? 1 : 2 ** bits - 1;
  for (let n = 0; n < layers * over * down; n++) {
    const tx = n % over; const ty = Math.floor(n / over) % down; const layer = Math.floor(n / (over * down));
    const rows = tiled ? th : Math.min(th, h - ty * th); const size = rows * rowBytes; const src = b.subarray(places[n], places[n] + (sizes?.[n] ?? b.length));
    const d = new Uint8Array(size); d.set((codec === 1 ? src : codec === 5 ? lzw(src, size) : codec === 32773 ? packbits(src, size) : inflateZlib(src, size)).subarray(0, size));
    if (one(266, 1) === 2) for (let i = 0; i < size; i++) { let r = 0; for (let k = 0; k < 8; k++) if (d[i] & (1 << k)) r |= 128 >> k; d[i] = r; }
    const q = new DataView(d.buffer); let little = small;
    if (guess === 2 && bytes) for (let y = 0; y < rows; y++) for (let i = inOne; i < tw * inOne; i++) {
      const o = y * rowBytes + i * bytes; const p = o - inOne * bytes;
      if (bytes === 1) d[o] += d[p]; else if (bytes === 2) q.setUint16(o, q.getUint16(o, small) + q.getUint16(p, small), small); else if (bytes === 4) q.setUint32(o, q.getUint32(o, small) + q.getUint32(p, small), small);
    }
    if (guess === 3) {
      // The bytes of the numbers lie apart, the highest first, each as the step from its neighbour.
      const each = tw * inOne; little = false;
      for (let y = 0; y < rows; y++) { const r = d.subarray(y * rowBytes, (y + 1) * rowBytes); for (let i = inOne; i < rowBytes; i++) r[i] += r[i - inOne]; const line = r.slice(); for (let i = 0; i < each; i++) for (let k = 0; k < bytes; k++) r[i * bytes + k] = line[k * each + i]; }
    }
    const read = form === 3 ? { 16: (o) => half(q.getUint16(o, little)), 32: (o) => q.getFloat32(o, little), 64: (o) => q.getFloat64(o, little) }[bits] : { 8: (o) => d[o], 16: (o) => q.getUint16(o, little), 32: (o) => q.getUint32(o, little) }[bits];
    if (!read && (bits > 8 || form === 3)) throw new Error(`This TIFF picture has ${bits} bits a channel, which is not read here`);
    for (let y = 0; y < rows && ty * th + y < h; y++) for (let x = 0; x < tw && tx * tw + x < w; x++) for (let c = 0; c < inOne; c++) {
      const i = x * inOne + c; const at = y * rowBytes;
      values[((ty * th + y) * w + tx * tw + x) * per + (layers > 1 ? layer : c)] = read ? read(at + i * bytes) : (d[at + ((i * bits) >> 3)] >> (8 - bits - ((i * bits) & 7))) & top;
    }
  }
  const flip = turn > 4; const [width, height] = flip ? [h, w] : [w, h];
  const data = new Float32Array(width * height * 4); const map = t.get(320); const colours = look === 5 ? 4 : look === 2 ? 3 : 1; const alpha = per > colours ? colours : -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let [X, Y] = [x, y]; if ([2, 3, 7, 8].includes(turn)) X = w - 1 - x; if ([3, 4, 6, 7].includes(turn)) Y = h - 1 - y; if (flip) [X, Y] = [Y, X];
    const i = (y * w + x) * per; const o = (Y * width + X) * 4; const g = (k) => values[i + k] / top;
    if (look === 3) for (let c = 0; c < 3; c++) data[o + c] = map[values[i] + c * 2 ** bits] / 65535;
    else if (look === 5) for (let c = 0; c < 3; c++) data[o + c] = (1 - g(c)) * (1 - g(3));
    else for (let c = 0; c < 3; c++) { const z = g(colours === 3 ? c : 0); data[o + c] = look === 0 ? 1 - z : z; }
    data[o + 3] = alpha >= 0 ? g(alpha) : 1;
  }
  const out = { width, height, kind: 'TIFF', space: 'sRGB', premultiplied: form !== 3 && t.get(338)?.[0] === 1 };
  return form !== 3 && bits <= 8 ? { ...out, rgba: Uint8ClampedArray.from(data, (x) => x * 255) } : { ...out, data };
}

// ─────────────── all of them
/** The kind of a picture file by its first bytes: one the window shows itself (mime), or one read here (kind); TGA has no mark of its own. */
export function pictureKind(b) {
  const starts = (...x) => x.every((v, i) => b[i] === v);
  if (isWidePng(b)) return { kind: 'PNG' };
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png' };
  if (starts(0xff, 0xd8)) return { mime: 'image/jpeg' };
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57) return { mime: 'image/webp' };
  if (starts(0x42, 0x4d)) return { mime: 'image/bmp' };
  if (starts(0x47, 0x49, 0x46)) return { mime: 'image/gif' };
  if (isExr(b)) return { kind: 'EXR' };
  if (starts(0x23, 0x3f)) return { kind: 'HDR' };
  if ((starts(0x49, 0x49) && (b[2] === 42 || b[2] === 43)) || (starts(0x4d, 0x4d) && (b[3] === 42 || b[3] === 43))) return { kind: 'TIFF' };
  if (b.length > 18 && [1, 2, 3, 9, 10, 11].includes(b[2]) && b[1] < 2 && [8, 15, 16, 24, 32].includes(b[16]) && (b[12] | b[13]) && (b[14] | b[15])) return { kind: 'TGA' };
  return { other: starts(0x38, 0x42, 0x50, 0x53) ? 'PSD' : starts(0, 0, 0, 12) || starts(0xff, 0x4f, 0xff, 0x51) ? 'JPEG 2000' : starts(0x53, 0x44, 0x50, 0x58) || starts(0x58, 0x50, 0x44, 0x53) ? 'DPX' : starts(0x44, 0x44, 0x53) ? 'DDS' : starts(1, 0xda) ? 'SGI' : 'unknown' };
}
/** A picture file as numbers: { kind, space, width, height } and either `rgba` (bytes as shown) or `data` (float RGBA as the file has them). The top line comes first. */
export function readPicture(bytes) {
  const { kind, other } = pictureKind(bytes);
  if (kind === 'PNG') return readPng16(bytes);
  if (kind === 'HDR') return radiance(bytes);
  if (kind === 'TIFF') return tiff(bytes);
  if (kind === 'TGA') return targa(bytes);
  if (kind !== 'EXR') throw new Error(`This picture is in a format that is not read here (${other ?? 'shown by the window itself'})`);
  const layer = mainLayer(readExr(bytes)); if (!layer) throw new Error('This OpenEXR file holds no picture');
  return { ...layerPicture(layer), kind, space: 'Linear Rec.709', premultiplied: true };
}
/** Light in linear numbers, its colours not mixed with alpha, from a picture with float values; null for one of bytes. */
export function lightOf(picture, space = picture.space) {
  if (!picture.data) return null;
  const data = Float32Array.from(picture.data);
  if (picture.premultiplied) for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]; if (a && a !== 1) for (let c = 0; c < 3; c++) data[i + c] /= a; }
  if (space === 'sRGB') for (let i = 0; i < data.length; i++) if (i % 4 < 3) data[i] = toLinear(data[i]);
  return data;
}
function preview({ width, height, rgba }, light) {
  if (!light) return rgba;
  const out = new Uint8ClampedArray(width * height * 4); for (let i = 0; i < out.length; i++) out[i] = 255 * (i % 4 < 3 ? toShown(light[i]) : light[i]);
  return out;
}
const pack = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const unpack = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
/** A short mark of a text, to tell whether it is still the same. */
const mark = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return `${s.length.toString(36)}-${(h >>> 0).toString(36)}`; };
/** What the document keeps of a picture file: { dataUrl, width?, height?, file? }. Bytes become a plain picture; a file with more than that stays beside its preview. */
export function keepPicture(bytes, space = null) {
  const { mime, kind, other } = pictureKind(bytes);
  if (mime) return { dataUrl: `data:${mime};base64,${pack(bytes)}` };
  if (!kind) throw new Error(`This picture is in a format that is not read here (${other})`);
  const picture = readPicture(bytes); const light = lightOf(picture, space ?? picture.space);
  const dataUrl = encodePNGDataUrl({ width: picture.width, height: picture.height, rgba: preview(picture, light) });
  return light ? { dataUrl, file: { kind, data: pack(bytes), of: mark(dataUrl), ...(space && space !== picture.space ? { space } : {}) } } : { dataUrl };
}
/** Light as bytes for a screen. */
export const shownLight = ({ width, height, data }) => preview({ width, height }, data);
/** What the document keeps of a picture of light, { width, height, data }: its linear colours, not times alpha, as a file beside a plain preview. `encode`: makes the preview's text; `changed`: see exrOf. */
export function keepLight(picture, encode = encodePNGDataUrl, changed = {}) {
  const { width, height, rgba = shownLight(picture) } = picture;
  const dataUrl = encode({ width, height, rgba });
  return { dataUrl, file: { kind: 'EXR', data: pack(exrOf(picture, changed)), of: mark(dataUrl) } };
}
const marks = new WeakMap();
/** Whether the file a picture came from still is what it shows: not once it was painted on. */
export function holdsFile(image) {
  const f = image?.file; if (!f?.data || !image.dataUrl) return false;
  const was = marks.get(f); if (was?.[0] === image.dataUrl) return was[1];
  const same = mark(image.dataUrl) === f.of; marks.set(f, [image.dataUrl, same]); return same;
}
/** The bytes of the file a picture came from, or null. */
export const fileBytes = (image) => (holdsFile(image) ? unpack(image.file.data) : null);
/** Puts the linear numbers of a picture's file on its decoded entry: `data`, with `straight` saying that its colours are not times alpha. */
export function withLight(image, entry) {
  if (!holdsFile(image)) { if (entry.from) for (const k of ['data', 'straight', 'from']) delete entry[k]; return entry; }
  if (entry.from === image.file.data) return entry;
  const picture = readPicture(fileBytes(image));
  return Object.assign(entry, { data: lightOf(picture, image.file.space ?? picture.space), straight: true, from: image.file.data });
}
