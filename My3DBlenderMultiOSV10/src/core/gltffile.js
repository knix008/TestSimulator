// The container of a glTF 2.0 file: JSON and data, the files it names beside itself, accessors in every form, and primitives, plain or packed.
import { fromBytes } from './bytes64.js';
import { decodeDraco } from './draco.js';
import { unpackView } from './meshopt.js';

export const COUNTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const TOP = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
export const KNOWN = new Set(['KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_meshopt_compression', 'KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_lights_punctual', 'KHR_materials_variants', 'EXT_mesh_gpu_instancing', 'EXT_texture_webp',
  'KHR_materials_unlit', 'KHR_materials_emissive_strength', 'KHR_materials_clearcoat', 'KHR_materials_sheen', 'KHR_materials_transmission', 'KHR_materials_volume', 'KHR_materials_ior', 'KHR_materials_specular', 'KHR_materials_anisotropy', 'KHR_materials_iridescence',
  'KHR_materials_dispersion', 'KHR_materials_pbrSpecularGlossiness']);

/** The JSON and the binary part of a .glb or a .gltf. */
export function glTFParts(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let [text, bin] = [data, null];
  if (data.length > 12 && view.getUint32(0, true) === 0x46546c67) {
    text = null;
    for (let at = 12; at + 8 <= data.length;) {
      const [length, type] = [view.getUint32(at, true), view.getUint32(at + 4, true)];
      const body = data.subarray(at + 8, at + 8 + length);
      if (type === 0x4e4f534a) text ??= body; else if (type === 0x004e4942) bin ??= body;
      at += 8 + length;
    }
  }
  let json = null;
  try { json = JSON.parse(new TextDecoder().decode(text ?? new Uint8Array())); } catch { /* told below */ }
  if (!json?.asset) throw new Error('Not a glTF file');
  return { json, bin };
}

export const isOutside = (uri) => typeof uri === 'string' && !/^data:/i.test(uri);
/** A name as the file writes it, without its escapes. */
export const plainName = (uri) => { let name = uri; try { name = decodeURIComponent(uri); } catch { /* as it is written */ } return name.replace(/\\/g, '/').replace(/^\.\//, ''); };
/** Whether a name stays below the folder of the file that says it. */
export const staysBelow = (name) => !/^(\/|[a-z][a-z0-9+.-]*:)|(^|\/)\.\.(\/|$)/i.test(name);
/** The files beside a .gltf that it names: [{ name, kind, safe }]. Only `safe` ones may be looked for. */
export function glTFCompanions(input) {
  const { json } = glTFParts(input);
  const all = [...(json.buffers ?? []).map((b) => [b.uri, 'data']), ...(json.images ?? []).map((i) => [i.uri, 'picture'])];
  const seen = new Set();
  return all.filter(([uri]) => isOutside(uri)).map(([uri, kind]) => ({ name: plainName(uri), kind })).filter((x) => !seen.has(x.name) && seen.add(x.name)).map((x) => ({ ...x, safe: staysBelow(x.name) }));
}
/** Finds given files by the name something else calls them: the whole of it, or else its last part. */
export function fileFinder(files) {
  const held = new Map();
  for (const f of files) held.set(plainName(f.name), f.bytes);
  for (const f of files) { const last = plainName(f.name).split('/').pop(); if (!held.has(last)) held.set(last, f.bytes); }
  return (uri) => { const name = plainName(uri); return held.get(name) ?? held.get(name.split('/').pop()) ?? null; };
}

/** Everything a file keeps in its data, worked out once: { json, view(i), read(i), fetch(uri) }. */
export function openGlTF({ json, bin }, files = []) {
  const fetch = fileFinder(files);
  const missing = [];
  const buffers = (json.buffers ?? []).map((b, i) => {
    if (b.uri == null) return i === 0 ? bin : null;
    if (!isOutside(b.uri)) return fromBytes(b.uri.slice(b.uri.indexOf(',') + 1));
    const bytes = fetch(b.uri);
    if (!bytes) missing.push(plainName(b.uri));
    return bytes;
  });
  if (missing.length) throw new Error(`This .gltf keeps its data in a separate file that was not given: ${missing.join(', ')}. Choose it together with the .gltf.`);
  const early = () => { throw new Error('The data of this glTF ends too early.'); };
  const views = [];
  const view = (index) => views[index] ??= (() => {
    const v = json.bufferViews?.[index];
    if (!v) throw new Error(`This glTF asks for data it does not have (view ${index}).`);
    const packed = v.extensions?.EXT_meshopt_compression ?? v.extensions?.KHR_meshopt_compression;
    const from = packed ?? v;
    const buffer = buffers[from.buffer ?? 0];
    if (!buffer) throw new Error(`The data of this glTF is not there (buffer ${from.buffer ?? 0}).`);
    const start = from.byteOffset ?? 0;
    if (start + from.byteLength > buffer.length) early();
    const bytes = buffer.subarray(start, start + from.byteLength);
    return packed ? unpackView(bytes, packed) : bytes;
  })();
  const take = (bytes, offset, count, n, Kind, stride) => {
    const each = Kind.BYTES_PER_ELEMENT;
    if (count && offset + (count - 1) * stride + n * each > bytes.length) early();
    if (stride === n * each && (bytes.byteOffset + offset) % each === 0) return new Kind(bytes.buffer, bytes.byteOffset + offset, count * n);
    const out = new Kind(count * n);
    const raw = new Uint8Array(out.buffer);
    for (let i = 0; i < count; i++) raw.set(bytes.subarray(offset + i * stride, offset + i * stride + n * each), i * n * each);
    return out;
  };
  const cache = new Map();
  /** Numbers of an accessor as they are meant (normalized ones between -1 and 1), as a flat list. */
  const read = (index) => {
    if (cache.has(index)) return cache.get(index);
    const a = json.accessors?.[index];
    if (!a) throw new Error(`This glTF asks for numbers it does not have (accessor ${index}).`);
    const per = COUNTS[a.type];
    const List = ARRAYS[a.componentType];
    if (!per || !List) throw new Error(`This glTF has numbers of an unknown kind (accessor ${index}).`);
    const size = List.BYTES_PER_ELEMENT;
    // Columns of matrices of small numbers start on whole words.
    const rows = a.type === 'MAT2' ? 2 : a.type === 'MAT3' ? 3 : a.type === 'MAT4' ? 4 : 0;
    const column = rows ? Math.ceil((rows * size) / 4) * (4 / size) : 0;
    const wide = rows ? column * rows : per;
    let out = a.bufferView == null ? new List(a.count * per) : take(view(a.bufferView), a.byteOffset ?? 0, a.count, wide, List, json.bufferViews[a.bufferView].byteStride || wide * size);
    if (wide !== per && a.bufferView != null) { const all = out; out = new List(a.count * per); for (let i = 0; i < a.count; i++) for (let k = 0; k < per; k++) out[i * per + k] = all[i * wide + Math.floor(k / rows) * column + (k % rows)]; }
    if (a.sparse) {
      const { count, indices, values } = a.sparse;
      const Index = ARRAYS[indices.componentType];
      const at = take(view(indices.bufferView), indices.byteOffset ?? 0, count, 1, Index, Index.BYTES_PER_ELEMENT);
      const put = take(view(values.bufferView), values.byteOffset ?? 0, count, per, List, per * size);
      out = out.slice();
      for (let i = 0; i < count; i++) for (let k = 0; k < per; k++) out[at[i] * per + k] = put[i * per + k];
    }
    if (a.normalized && TOP[a.componentType]) { const top = TOP[a.componentType]; out = Float32Array.from(out, (x) => Math.max(x / top, -1)); }
    cache.set(index, out);
    return out;
  };
  return { json, view, read, fetch };
}

/** Numbers a primitive has, from its accessors or its Draco block: { sets: { POSITION: { values, per, float }, … }, indices }. */
export function readPrimitive({ json, view, read }, prim) {
  const plain = (index) => ({ values: read(index), per: COUNTS[json.accessors[index].type], float: json.accessors[index].componentType === 5126 });
  const packed = prim.extensions?.KHR_draco_mesh_compression;
  const sets = {};
  const list = Object.entries(prim.attributes ?? {});
  if (!packed) { for (const [name, index] of list) sets[name] = plain(index); return { sets, indices: prim.indices != null ? read(prim.indices) : null }; }
  const got = decodeDraco(view(packed.bufferView));
  for (const [name, index] of list) {
    const a = json.accessors[index];
    const mine = got.attributes.get(packed.attributes[name]);
    if (!mine) { if (a.bufferView != null) sets[name] = plain(index); continue; }
    const top = a.normalized && !(mine.values instanceof Float32Array) ? TOP[a.componentType] : 0;
    sets[name] = { values: top ? Float32Array.from(mine.values, (x) => Math.max(x / top, -1)) : mine.values, per: mine.components, float: a.componentType === 5126 };
  }
  return { sets, indices: got.indices };
}

/** Triangles, lines and points of a primitive of any mode. */
export function primitiveShapes(mode, indices, count) {
  const list = indices ?? Uint32Array.from({ length: count }, (_, i) => i);
  const n = list.length;
  const [tris, lines] = [[], []];
  const tri = (a, b, c) => { if (a !== b && b !== c && a !== c) tris.push([a, b, c]); };
  if (mode === 0) return { tris, lines, points: list };
  if (mode === 1) for (let i = 0; i + 1 < n; i += 2) lines.push([list[i], list[i + 1]]);
  else if (mode === 2 || mode === 3) { for (let i = 0; i + 1 < n; i++) lines.push([list[i], list[i + 1]]); if (mode === 2 && n > 2) lines.push([list[n - 1], list[0]]); }
  else if (mode === 5) for (let i = 0; i + 2 < n; i++) { if (i % 2) tri(list[i + 1], list[i], list[i + 2]); else tri(list[i], list[i + 1], list[i + 2]); }
  else if (mode === 6) for (let i = 1; i + 1 < n; i++) tri(list[i], list[i + 1], list[0]);
  else for (let i = 0; i + 2 < n; i += 3) tri(list[i], list[i + 1], list[i + 2]);
  return { tris, lines: lines.filter(([a, b]) => a !== b), points: [] };
}
