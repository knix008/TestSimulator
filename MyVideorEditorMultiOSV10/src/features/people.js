// The people of the gallery: faces are looked for in the user's own pictures, here on this computer, and
// put together by person. What was found is kept (IndexedDB), so a picture is read only once.
import { PHOTO_MODELS, runTask } from '../ai/pack.js';
import { DETECT_SIZE, FACE_SIZE, group, readFaces, straighten, unit } from '../domain/people.js';
import { idbDelete, idbGet, idbSet } from '../platform/idb.js';

const KEY = 'gallery.people.v1';
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const sizeOf = (p) => [p.videoWidth || p.naturalWidth || p.width, p.videoHeight || p.naturalHeight || p.height];

/** Three planes of a canvas in the order `order` (0 = red), as the models take them. */
function planes(canvas, order) {
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
  const n = canvas.width * canvas.height;
  const out = new Float32Array(n * 3);
  for (let p = 0; p < n; p += 1) for (let k = 0; k < 3; k += 1) out[k * n + p] = data[p * 4 + order[k]];
  return out;
}
const net = (model, name, canvas, order, options) => {
  const data = planes(canvas, order);
  return runTask('net', { model: PHOTO_MODELS[model], all: true, inputs: { [name]: { data, dims: [1, 3, canvas.height, canvas.width] } } }, { ...options, transfer: [data.buffer] });
};

/** The faces of a picture: [{ box: [x, y, w, h] as parts of the picture, score, vec }]. */
export async function facesOf(picture, options = {}) {
  const [w, h] = sizeOf(picture);
  const k = Math.min(DETECT_SIZE / w, DETECT_SIZE / h);
  const small = canvasOf(DETECT_SIZE, DETECT_SIZE);
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(picture, 0, 0, w * k, h * k);
  const found = readFaces(await net('faces', 'input', small, [2, 1, 0], options)).filter((f) => f.w > 18 && f.h > 18);
  const out = [];
  for (const face of found.slice(0, 40)) {
    const points = face.points.map(([x, y]) => [x / k, y / k]);
    const [a, b, e, f] = straighten(points);
    const straight = canvasOf(FACE_SIZE, FACE_SIZE);
    const g = straight.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.setTransform(a, b, -b, a, e, f);
    g.drawImage(picture, 0, 0);
    const answer = await net('people', 'data', straight, [0, 1, 2], options);
    out.push({ box: [face.x / k / w, face.y / k / h, face.w / k / w, face.h / k / h], score: face.score, vec: unit(Object.values(answer)[0].data) });
  }
  return out;
}

export class People {
  constructor() { this.files = new Map(); this.names = new Map(); this.loading = null; }

  load() {
    this.loading ??= idbGet(KEY).then((kept) => { if (kept) { this.files = new Map(kept.files); this.names = new Map(kept.names); } }).catch(() => {});
    return this.loading;
  }
  save() { return idbSet(KEY, { files: [...this.files], names: [...this.names] }).catch(() => {}); }
  async forget() { this.files.clear(); this.names.clear(); await idbDelete(KEY).catch(() => {}); }

  mark(item) { return `${item.size}:${item.modified}`; }
  waiting(items) { return items.filter((i) => this.files.get(i.key)?.mark !== this.mark(i)); }

  /** Reads the pictures not read yet. `pictures(item)` answers one or more pictures of it. */
  async scan(items, pictures, { signal, onProgress, find = facesOf } = {}) {
    const list = this.waiting(items);
    let failed = 0;
    for (const [n, item] of list.entries()) {
      if (signal?.aborted) break;
      onProgress?.(n, list.length);
      const faces = [];
      try {
        for (const picture of await pictures(item)) faces.push(...await find(picture, { signal }));
      } catch (error) {
        if (error?.name === 'AbortError') break;
        failed += 1;
        if (failed > 8 && failed === n + 1) throw error; // nothing works: say why
      }
      this.files.set(item.key, { mark: this.mark(item), faces });
      if (n % 25 === 24) { this.regroup(); await this.save(); }
    }
    this.regroup();
    await this.save();
    return { read: list.length, failed };
  }

  get faces() { return [...this.files.values()].flatMap((f) => f.faces); }
  regroup() { group(this.faces, () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`); }

  /** The people in `items`: [{ id, name, keys, cover: { key, box } }], those seen most first. */
  list(items) {
    const people = new Map();
    for (const item of items) for (const face of this.files.get(item.key)?.faces ?? []) {
      const p = people.get(face.person) ?? { id: face.person, name: this.names.get(face.person) ?? '', keys: new Set(), cover: null, best: -1 };
      p.keys.add(item.key);
      const good = face.score * Math.sqrt(face.box[2] * face.box[3]) + (item.kind === 'image' ? 1 : 0);
      if (good > p.best) { p.best = good; p.cover = { key: item.key, box: face.box }; }
      people.set(face.person, p);
    }
    // Someone seen in one picture only is listed once named.
    return [...people.values()].filter((p) => p.keys.size > 1 || p.name || people.size < 12).sort((a, b) => Number(Boolean(b.name)) - Number(Boolean(a.name)) || b.keys.size - a.keys.size);
  }

  async rename(id, name) { if (name.trim()) this.names.set(id, name.trim()); else this.names.delete(id); await this.save(); }
  /** `from` is the same person as `into`. */
  async merge(from, into) {
    for (const face of this.faces) if (face.person === from) face.person = into;
    if (!this.names.has(into) && this.names.has(from)) this.names.set(into, this.names.get(from));
    this.names.delete(from);
    await this.save();
  }
  /** The faces of `id` in these files are of someone else. */
  async notThem(id, keys) {
    for (const key of keys) for (const face of this.files.get(key)?.faces ?? []) if (face.person === id) { face.person = null; face.not = [...(face.not ?? []), id]; }
    this.regroup();
    await this.save();
  }
}
