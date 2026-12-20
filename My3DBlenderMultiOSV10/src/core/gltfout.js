// What a glTF file is put together from: numbers into accessors and views, pictures, and the three kinds of file it can be (one binary, apart, or all in its text).
import { toBytes } from './bytes64.js';

const PER = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const TYPE = new Map([[Int8Array, 5120], [Uint8Array, 5121], [Uint8ClampedArray, 5121], [Int16Array, 5122], [Uint16Array, 5123], [Uint32Array, 5125], [Float32Array, 5126]]);
const VERTICES = 34962;
const CORNERS = 34963;
const raw = (list) => new Uint8Array(list.buffer, list.byteOffset, list.byteLength);
/** A name that is good for a file. */
export const fileName = (name) => (name || 'image').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^\.+/, '') || 'image';

export class Out {
  constructor(asset) {
    this.json = { asset, extensionsUsed: [], extensionsRequired: [], scene: 0, scenes: [], nodes: [], materials: [], meshes: [], textures: [], images: [], samplers: [], skins: [], animations: [], cameras: [], accessors: [], bufferViews: [] };
    this.chunks = [];
    this.size = 0;
    this.pictures = []; // { name, bytes, mime }, for files apart
  }

  use(name, needed = false) {
    for (const list of needed ? [this.json.extensionsUsed, this.json.extensionsRequired] : [this.json.extensionsUsed]) if (!list.includes(name)) list.push(name);
  }

  view(bytes, target) {
    const pad = (4 - (bytes.length % 4)) % 4;
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: bytes.length, ...(target ? { target } : {}) });
    this.chunks.push(bytes);
    if (pad) this.chunks.push(new Uint8Array(pad));
    this.size += bytes.length + pad;
    return this.json.bufferViews.length - 1;
  }

  /** `how`: kind 'vertices' | 'corners', normalized, bounds, bare (its numbers are kept elsewhere), sparse ('try', or 'omit' to leave an empty one without numbers). */
  accessor(list, type, how = {}) {
    const per = PER[type];
    const count = list.length / per;
    const a = { componentType: TYPE.get(list.constructor), count, type, ...(how.normalized ? { normalized: true } : {}) };
    if (how.bounds && count) {
      [a.min, a.max] = [new Array(per).fill(Infinity), new Array(per).fill(-Infinity)];
      for (let i = 0, k = 0; i < list.length; i++, k = k + 1 === per ? 0 : k + 1) { if (list[i] < a.min[k]) a.min[k] = list[i]; if (list[i] > a.max[k]) a.max[k] = list[i]; }
    }
    this.json.accessors.push(a);
    const index = this.json.accessors.length - 1;
    if (how.sparse && count) {
      const rows = [];
      for (let i = 0; i < count; i++) { for (let k = 0; k < per; k++) if (list[i * per + k] !== 0) { rows.push(i); break; } }
      if (!rows.length && how.sparse === 'omit') return index;
      const Small = (rows.at(-1) ?? 0) < 65536 ? Uint16Array : Uint32Array;
      const width = list.BYTES_PER_ELEMENT * per;
      if (!rows.length) rows.push(0);
      if (rows.length * (Small.BYTES_PER_ELEMENT + width) < count * width) {
        const values = new list.constructor(rows.length * per);
        rows.forEach((row, i) => values.set(list.subarray(row * per, row * per + per), i * per));
        a.sparse = { count: rows.length, indices: { bufferView: this.view(raw(Small.from(rows))), componentType: TYPE.get(Small) }, values: { bufferView: this.view(raw(values)) } };
        return index;
      }
    }
    if (!how.bare) a.bufferView = this.view(raw(list), how.kind === 'vertices' ? VERTICES : how.kind === 'corners' ? CORNERS : undefined);
    return index;
  }

  picture(name, bytes, mime) {
    this.pictures.push({ name, bytes, mime });
    this.json.images.push({ name, mimeType: mime });
    return this.json.images.length - 1;
  }

  /** format: 'GLB' → bytes; 'GLTF_EMBEDDED' and 'GLTF_SEPARATE' → { files: [{ name, bytes }] }, the .gltf first. */
  finish(format, { name = 'scene', folder = '' } = {}) {
    const { json } = this;
    const files = [];
    if (format === 'GLTF_SEPARATE') {
      const taken = new Set();
      const inside = folder.split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..').map(fileName).join('/');
      this.pictures.forEach((p, i) => {
        const ext = { 'image/jpeg': '.jpg', 'image/webp': '.webp' }[p.mime] ?? '.png';
        const stem = fileName(p.name).replace(/\.(png|jpe?g|webp|bmp|tga|tiff?|exr|hdr)$/i, '');
        let file = stem + ext;
        for (let n = 1; taken.has(file.toLowerCase()); n++) file = `${stem}-${n}${ext}`;
        taken.add(file.toLowerCase());
        const path = inside ? `${inside}/${file}` : file;
        files.push({ name: path, bytes: p.bytes });
        json.images[i].uri = path.split('/').map(encodeURIComponent).join('/');
      });
    } else this.pictures.forEach((p, i) => { if (format === 'GLTF_EMBEDDED') json.images[i].uri = `data:${p.mime};base64,${toBytes(p.bytes)}`; else json.images[i].bufferView = this.view(p.bytes); });
    if (this.size) json.buffers = [{ byteLength: this.size }];
    for (const key of Object.keys(json)) if (Array.isArray(json[key]) && !json[key].length && key !== 'scenes') delete json[key];
    const whole = (at, length) => { const out = new Uint8Array(length); for (const c of this.chunks) { out.set(c, at); at += c.length; } return out; };
    if (format === 'GLB') {
      const text = new TextEncoder().encode(JSON.stringify(json));
      const room = text.length + ((4 - (text.length % 4)) % 4);
      const out = whole(28 + room, this.size ? 28 + room + this.size : 20 + room);
      const v = new DataView(out.buffer);
      [0x46546c67, 2, out.length, room, 0x4e4f534a].forEach((x, i) => v.setUint32(i * 4, x, true));
      out.fill(0x20, 20, 20 + room);
      out.set(text, 20);
      if (this.size) { v.setUint32(20 + room, this.size, true); v.setUint32(24 + room, 0x004e4942, true); }
      return out;
    }
    const base = fileName(name);
    if (this.size) {
      const bytes = whole(0, this.size);
      if (format === 'GLTF_EMBEDDED') json.buffers[0].uri = `data:application/octet-stream;base64,${toBytes(bytes)}`;
      else { json.buffers[0].uri = encodeURIComponent(`${base}.bin`); files.unshift({ name: `${base}.bin`, bytes }); }
    }
    files.unshift({ name: `${base}.gltf`, bytes: new TextEncoder().encode(JSON.stringify(json, null, '\t')) });
    return { files };
  }
}
