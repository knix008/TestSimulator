// Pictures as files: what the File Output node makes. Pictures come as linear light, colours times alpha, four floats a pixel, upper row first.
// JPEG and WebP need `options.lossy(rgba, width, height, type, quality)` from the window; the rest is made here.

import { murmur3 } from '../passes.js';

/** The formats, with what each can hold. */
export const FILE_FORMATS = {
  PNG: { extension: 'png', en: 'PNG', depths: ['8', '16'], modes: ['BW', 'RGB', 'RGBA'] },
  JPEG: { extension: 'jpg', en: 'JPEG', depths: ['8'], modes: ['BW', 'RGB'], lossy: 'image/jpeg' },
  WEBP: { extension: 'webp', en: 'WebP', depths: ['8'], modes: ['RGB', 'RGBA'], lossy: 'image/webp' },
  BMP: { extension: 'bmp', en: 'BMP', depths: ['8'], modes: ['RGB'] },
  TARGA: { extension: 'tga', en: 'Targa', depths: ['8'], modes: ['BW', 'RGB', 'RGBA'] },
  TIFF: { extension: 'tif', en: 'TIFF', depths: ['8', '16', '32'], modes: ['BW', 'RGB', 'RGBA'] },
  HDR: { extension: 'hdr', en: 'Radiance HDR', depths: ['32'], modes: ['RGB'], linear: true },
  OPEN_EXR: { extension: 'exr', en: 'OpenEXR', depths: ['16', '32'], modes: ['BW', 'RGB', 'RGBA'], linear: true, packed: true },
  OPEN_EXR_MULTILAYER: { extension: 'exr', en: 'OpenEXR MultiLayer', depths: ['16', '32'], modes: ['RGBA'], linear: true, packed: true, layers: true },
};
export const fileDefaults = () => ({ format: 'PNG', color_mode: 'RGBA', color_depth: '8', quality: 90, exr_codec: 'ZIP', save_as_render: true });
/** A format's settings with nothing in them it cannot do. */
export function fileSettings(values) {
  const s = { ...fileDefaults(), ...values };
  const f = FILE_FORMATS[s.format] ?? FILE_FORMATS.PNG;
  return { ...s, format: FILE_FORMATS[s.format] ? s.format : 'PNG', color_mode: f.modes.includes(s.color_mode) ? s.color_mode : f.modes.at(-1), color_depth: f.depths.includes(s.color_depth) ? s.color_depth : f.depths[0] };
}
/** A file's name at a frame: the number goes where there are #s, or after the name. */
export function fileName(path, frame, format) {
  const name = String(path || 'Image').replace(/[<>:"|?*\u0000-\u001f]/g, '_');
  const number = (n) => `${frame < 0 ? '-' : ''}${String(Math.abs(Math.round(frame))).padStart(n, '0')}`;
  const { extension } = FILE_FORMATS[format] ?? FILE_FORMATS.PNG;
  const full = /#/.test(name) ? name.replace(/#+(?!.*#)/, (m) => number(m.length)) : `${name}${number(4)}`;
  return full.toLowerCase().endsWith(`.${extension}`) ? full : `${full}.${extension}`;
}

const clamp1 = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);
const toSrgb = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const grey = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Straight colours as a screen shows them: numbers from 0 to `top`. `look`: the render's way from light to a screen; without it they are only made sRGB. */
function shownValues({ width, height, data }, mode, top, look) {
  const n = mode === 'BW' ? 1 : mode === 'RGB' ? 3 : 4;
  const out = new Float64Array(width * height * n);
  const round = Number.isFinite(top) && top > 1;
  for (let i = 0, o = 0; i < width * height * 4; i += 4, o += n) {
    const a = data[i + 3];
    const k = n === 4 && a ? 1 / a : 1;
    const c = [data[i] * k, data[i + 1] * k, data[i + 2] * k].map((x, j, all) => (look ? look(x, j, all) : toSrgb(Math.max(0, x))));
    if (n === 1) out[o] = grey(...c); else for (let j = 0; j < 3; j++) out[o + j] = c[j];
    if (n === 4) out[o + 3] = a;
    if (round) for (let j = 0; j < n; j++) out[o + j] = Math.floor(clamp1(out[o + j]) * top + 0.5);
  }
  return { values: out, n };
}

/** Bytes put one after the other: numbers are written as their type says. */
class Bytes {
  constructor(little = true) { this.parts = []; this.length = 0; this.little = little; }
  raw(bytes) { const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes); this.parts.push(b); this.length += b.length; return this; }
  text(s) { return this.raw(new TextEncoder().encode(s)); }
  put(size, write) { const v = new DataView(new ArrayBuffer(size)); write(v); return this.raw(new Uint8Array(v.buffer)); }
  u8(x) { return this.raw([x]); }
  u16(x) { return this.put(2, (v) => v.setUint16(0, x, this.little)); }
  u32(x) { return this.put(4, (v) => v.setUint32(0, x, this.little)); }
  f32(x) { return this.put(4, (v) => v.setFloat32(0, x, this.little)); }
  all() { const out = new Uint8Array(this.length); let at = 0; for (const p of this.parts) { out.set(p, at); at += p.length; } return out; }
}
const squeeze = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c >>> 0; });
const crc = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
async function png({ width, height }, { values, n }, depth) {
  const wide = depth === '16';
  const row = width * n * (wide ? 2 : 1);
  const rows = new Uint8Array((row + 1) * height);
  for (let y = 0, i = 0; y < height; y++) for (let k = 0, o = y * (row + 1) + 1; k < width * n; k++) { const v = values[i++]; if (wide) rows[o++] = v >> 8; rows[o++] = v & 255; }
  const out = new Bytes(false).raw([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (name, bytes) => { const body = new Bytes(false).text(name).raw(bytes).all(); out.u32(bytes.length).raw(body).u32(crc(body)); };
  chunk('IHDR', new Bytes(false).u32(width).u32(height).raw([wide ? 16 : 8, n === 1 ? 0 : n === 3 ? 2 : 6, 0, 0, 0]).all());
  chunk('sRGB', new Uint8Array(1));
  chunk('IDAT', await squeeze(rows));
  chunk('IEND', new Uint8Array(0));
  return out.all();
}
function bmp({ width, height }, { values }) {
  const row = (width * 3 + 3) & ~3;
  const pixels = new Uint8Array(row * height);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0, o = (height - 1 - y) * row; x < width; x++, i += 3) { pixels[o++] = values[i + 2]; pixels[o++] = values[i + 1]; pixels[o++] = values[i]; }
  return new Bytes().text('BM').u32(54 + pixels.length).u32(0).u32(54).u32(40).u32(width).u32(height).u16(1).u16(24).u32(0).u32(pixels.length).u32(2835).u32(2835).u32(0).u32(0).raw(pixels).all();
}
function targa({ width, height }, { values, n }) {
  const pixels = new Uint8Array(values.length);
  for (let i = 0; i < pixels.length; i += n) { for (let k = 0; k < n; k++) pixels[i + k] = values[i + k]; if (n > 1) { pixels[i] = values[i + 2]; pixels[i + 2] = values[i]; } }
  return new Bytes().raw([0, 0, n === 1 ? 3 : 2, 0, 0, 0, 0, 0]).u16(0).u16(0).u16(width).u16(height).raw([n * 8, 0x20 | (n === 4 ? 8 : 0)]).raw(pixels).all();
}
function tiff({ width, height }, { values, n }, depth) {
  const size = Number(depth) / 8;
  const pixels = new Uint8Array(values.length * size);
  const v = new DataView(pixels.buffer);
  values.forEach((x, i) => { if (size === 1) pixels[i] = x; else if (size === 2) v.setUint16(i * 2, x, true); else v.setFloat32(i * 4, x, true); });
  const tags = [[256, 4, [width]], [257, 4, [height]], [258, 3, Array(n).fill(size * 8)], [259, 3, [1]], [262, 3, [n === 1 ? 1 : 2]], [273, 4, [0]], [277, 3, [n]], [278, 4, [height]], [279, 4, [pixels.length]], [284, 3, [1]], ...(n === 4 ? [[338, 3, [2]]] : []), [339, 3, Array(n).fill(size === 4 ? 3 : 1)]];
  const start = 8 + 2 + tags.length * 12 + 4;
  let more = start;
  const extra = new Bytes();
  const where = tags.map(([, type, list]) => { const bytes = list.length * (type === 3 ? 2 : 4); if (bytes <= 4) return null; const at = more; list.forEach((x) => (type === 3 ? extra.u16(x) : extra.u32(x))); more += bytes; return at; });
  const out = new Bytes().text('II').u16(42).u32(8).u16(tags.length);
  tags.forEach(([tag, type, list], i) => { out.u16(tag).u16(type).u32(list.length); if (where[i] != null) out.u32(where[i]); else if (tag === 273) out.u32(more); else if (type === 3) { out.u16(list[0]); out.u16(list[1] ?? 0); } else out.u32(list[0]); });
  return out.u32(0).raw(extra.all()).raw(pixels).all();
}
function radiance({ width, height, data }) {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    const c = [data[i], data[i + 1], data[i + 2]].map((x) => Math.max(0, x));
    const most = Math.max(...c);
    if (!(most > 1e-32)) continue;
    const e = Math.floor(Math.log2(most)) + 1;
    const k = 256 / 2 ** e;
    for (let j = 0; j < 3; j++) pixels[i + j] = Math.min(255, c[j] * k);
    pixels[i + 3] = e + 128;
  }
  return new Bytes().text(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`).raw(pixels).all();
}

const real = new Float32Array(1);
const word = new Uint32Array(real.buffer);
/** A number in sixteen bits: the nearest there is, too large ones being the largest. */
export function half(x) {
  real[0] = x;
  const sign = (word[0] >>> 16) & 0x8000;
  const exponent = ((word[0] >>> 23) & 255) - 112;
  const part = word[0] & 0x7fffff;
  if (exponent >= 31) return sign | (((word[0] >>> 23) & 255) === 255 ? (part ? 0x7e00 : 0x7c00) : 0x7bff);
  const even = (value, shift) => { const low = value & ((1 << shift) - 1); const up = value >>> shift; const mid = 1 << (shift - 1); return up + (low > mid || (low === mid && up & 1) ? 1 : 0); };
  if (exponent > 0) return sign | Math.min(0x7bff, even((exponent << 23) | part, 13));
  if (exponent < -10) return sign;
  return sign | even(part | 0x800000, 14 - exponent);
}
/** An OpenEXR file with any number of named channels: { name: { data, at } } reads `data[at + pixel · 4]`. */
export async function exr(width, height, channels, { depth = '16', codec = 'ZIP', notes = {} } = {}) {
  const names = Object.keys(channels).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const sizes = names.map((name) => (depth === '32' || channels[name].full ? 4 : 2));
  const head = new Bytes().raw([0x76, 0x2f, 0x31, 0x01]).u32([...names, ...Object.keys(notes)].some((n) => n.length > 31) ? 0x402 : 2);
  const field = (name, type, body) => head.text(`${name}\0${type}\0`).u32(body.length).raw(body.all());
  const box = () => new Bytes().u32(0).u32(0).u32(width - 1).u32(height - 1);
  const list = new Bytes();
  names.forEach((name, i) => list.text(`${name}\0`).u32(sizes[i] === 4 ? 2 : 1).u32(0).u32(1).u32(1));
  field('channels', 'chlist', list.u8(0));
  field('compression', 'compression', new Bytes().u8(codec === 'NONE' ? 0 : 3));
  field('dataWindow', 'box2i', box());
  field('displayWindow', 'box2i', box());
  field('lineOrder', 'lineOrder', new Bytes().u8(0));
  field('pixelAspectRatio', 'float', new Bytes().f32(1));
  field('screenWindowCenter', 'v2f', new Bytes().f32(0).f32(0));
  field('screenWindowWidth', 'float', new Bytes().f32(1));
  for (const [name, text] of Object.entries(notes)) if (Array.isArray(text)) field(name, 'stringvector', text.reduce((b, s) => b.u32(s.length).text(s), new Bytes())); else field(name, 'string', new Bytes().text(text));
  head.u8(0);
  const rows = codec === 'NONE' ? 1 : 16;
  const blocks = [];
  for (let y0 = 0; y0 < height; y0 += rows) {
    const count = Math.min(rows, height - y0);
    const plain = new Uint8Array(count * width * sizes.reduce((sum, n) => sum + n, 0));
    const v = new DataView(plain.buffer);
    let o = 0;
    for (let y = y0; y < y0 + count; y++) for (let n = 0; n < names.length; n++) { const { data, at } = channels[names[n]]; const size = sizes[n]; for (let x = 0, i = y * width * 4 + at; x < width; x++, i += 4, o += size) { if (size === 4) v.setFloat32(o, data[i], true); else v.setUint16(o, half(data[i]), true); } }
    let body = plain;
    if (codec !== 'NONE') {
      // Odd and even bytes apart, each as the step from the one before.
      const apart = new Uint8Array(plain.length);
      const middle = (plain.length + 1) >> 1;
      for (let i = 0; i < plain.length; i++) apart[(i & 1 ? middle : 0) + (i >> 1)] = plain[i];
      for (let i = apart.length - 1; i > 0; i--) apart[i] = (apart[i] - apart[i - 1] + 384) & 255;
      const small = await squeeze(apart);
      if (small.length < plain.length) body = small;
    }
    blocks.push([y0, body]);
  }
  const out = head;
  let at = out.length + blocks.length * 8;
  for (const [, body] of blocks) { out.u32(at >>> 0).u32(Math.floor(at / 2 ** 32)); at += 8 + body.length; }
  for (const [y, body] of blocks) out.u32(y).u32(body.length).raw(body);
  return out.all();
}

const spread = ({ width, height, data }) => { const out = new Float32Array(width * height * 4); for (let i = 0; i < out.length; i += 4) { out[i] = grey(data[i], data[i + 1], data[i + 2]); } return out; };
/** One picture in the format its settings say, as bytes. */
export async function encodePicture(image, values, { look = null, lossy = null } = {}) {
  const s = fileSettings(values);
  const f = FILE_FORMATS[s.format];
  const { width, height, data } = image;
  if (s.format === 'OPEN_EXR') return exr(width, height, s.color_mode === 'BW' ? { Y: { data: spread(image), at: 0 } } : Object.fromEntries([...s.color_mode].map((c, at) => [c, { data, at }])), { depth: s.color_depth, codec: s.exr_codec });
  if (s.format === 'HDR') return radiance(image);
  const top = s.color_depth === '8' ? 255 : s.color_depth === '16' ? 65535 : 1;
  const shown = shownValues(image, s.format === 'BMP' ? 'RGB' : s.color_mode, top, s.save_as_render ? look : null);
  if (f.lossy) {
    if (!lossy) throw new Error(`${f.en} pictures can only be made in a window`);
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0, o = 0; o < rgba.length; i += shown.n, o += 4) for (let k = 0; k < (shown.n === 4 ? 4 : 3); k++) rgba[o + k] = shown.values[i + (shown.n === 1 ? 0 : k)];
    return lossy(rgba, width, height, f.lossy, s.quality / 100);
  }
  if (s.format === 'BMP') return bmp(image, shown);
  if (s.format === 'TARGA') return targa(image, shown);
  if (s.format === 'TIFF') return tiff(image, shown, s.color_depth);
  return png(image, shown, s.color_depth);
}
const MATTE_PASS = /^(.*\.)?(Crypto(?:Object|Material|Asset))\d\d$/;
/** The names behind the cryptomatte layers among some pictures, the way a file's header tells them. */
function matteNotes(slots, manifests = {}) {
  const notes = {};
  for (const { name } of slots) {
    const [, layer = '', kind] = MATTE_PASS.exec(name) ?? [];
    if (!kind || !manifests[kind]) continue;
    const key = `cryptomatte/${murmur3(`${layer}${kind}`).toString(16).padStart(8, '0').slice(0, 7)}`;
    Object.assign(notes, { [`${key}/name`]: `${layer}${kind}`, [`${key}/hash`]: 'MurmurHash3_32', [`${key}/conversion`]: 'uint32_to_float32', [`${key}/manifest`]: JSON.stringify(manifests[kind]) });
  }
  return notes;
}
/** All pictures of a node in one file, each a layer of its own name; numbers of things always whole. They must be as large as the first. `manifests`: { CryptoObject: { name: hash }… }. */
export function encodeLayers(slots, values, manifests = {}) {
  const s = fileSettings(values);
  const { width, height } = slots[0].image;
  const channels = {};
  for (const { name, image } of slots) {
    if (image.width !== width || image.height !== height) throw new Error(`${name} is ${image.width}×${image.height}, the first layer ${width}×${height}`);
    if (image.grey) channels[`${name}.V`] = { data: image.data, at: 0 }; else [...'RGBA'].forEach((c, at) => { channels[`${name}.${c}`] = { data: image.data, at, full: MATTE_PASS.test(name) }; });
  }
  return exr(width, height, channels, { depth: s.color_depth, codec: s.exr_codec, notes: matteNotes(slots, manifests) });
}

/**
 * The files a run of the compositor asks for: [{ name, folder, bytes }…] for what its File Output nodes took (ctx.sinks.files). `problem(text)` hears of what could not be made.
 */
export async function outputFiles(outputs, frame, { problem = () => {}, ...tools } = {}) {
  const made = [];
  for (const { node, slots, manifests } of outputs) {
    const v = node.values ?? {};
    const folder = v.base_path ?? '';
    const add = async (name, format, encode) => { try { made.push({ name: fileName(name, frame, format), folder, bytes: await encode(), node: node.id }); } catch (error) { problem(`${name}: ${error.message}`); } };
    if (v.format === 'OPEN_EXR_MULTILAYER') { if (slots.length) await add(v.layers_path || 'Layers', v.format, () => encodeLayers(slots, v, manifests)); continue; }
    for (const slot of slots) { const own = slot.own_format ? { ...slot } : v; const format = FILE_FORMATS[own.format]?.layers ? 'OPEN_EXR' : own.format ?? 'PNG'; await add(slot.path || slot.name, format, () => encodePicture(slot.image, { ...own, format }, tools)); }
  }
  return made;
}
