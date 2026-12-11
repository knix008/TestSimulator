// Where pictures, videos, models and datasets come from, the same way on the web and on the desktop:
//   bundled   files that ship with the program (models/, samples/): on the web read with fetch, on the
//             desktop from the program's resource folder (the same files Python uses; not in the page's own files);
//   path      a file on the computer (desktop): read through the Rust side as raw bytes (no base64);
//   file      a File the browser handed over (file input, drag and drop, a picked folder).
// Every picture becomes an ImageBitmap; every video a blob: URL (same origin, so the canvas stays readable).
import * as native from '../platform/native.js';
import { describeDataYaml, isImageName, labelPathOf } from './dataset.js';
import { BUNDLED_MODELS, datasetById, SAMPLE_IMAGES, SAMPLE_VIDEOS } from './catalog.js';

const ROOT = new URL('../../', import.meta.url);
export const bundledUrl = (relative) => new URL(relative, ROOT).href;
export const baseName = (path) => String(path ?? '').split(/[\\/]/).pop();
export const extensionOf = (name) => (String(name).includes('.') ? String(name).split('.').pop().toLowerCase() : '');
export const stripExtension = (name) => String(name).replace(/\.[^.\\/]+$/, '');
export const joinPath = (dir, name) => (dir ? `${String(dir).replace(/[\\/]+$/, '')}/${name}` : name);

async function fetchBytes(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** A file the program ships (models/…, samples/…), by its path relative to the program. */
async function bundledBytes(rel) {
  if (!native.isDesktop()) return fetchBytes(bundledUrl(rel));
  const data = await native.invoke('read_resource', { rel });
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

/** The bytes of a file on the computer (desktop). */
export async function readPath(path) {
  const data = await native.invoke('read_binary', { path });
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

export const readPathText = (path) => native.invoke('read_text_file', { path, op: null });

/** Bytes of anything this module knows: a ref { kind: 'bundled' | 'path' | 'file' | 'url', … }. */
export async function readBytes(ref) {
  if (ref.kind === 'file') return new Uint8Array(await ref.file.arrayBuffer());
  if (ref.kind === 'path') return readPath(ref.path);
  if (ref.kind === 'bundled') return bundledBytes(ref.path);
  if (ref.kind === 'url') return fetchBytes(ref.url);
  if (ref.kind === 'bytes') return ref.bytes;
  throw new Error(`unknown source ${ref.kind}`);
}

export async function readText(ref) {
  if (ref.kind === 'file') return ref.file.text();
  if (ref.kind === 'path') return readPathText(ref.path);
  return new TextDecoder().decode(await readBytes(ref));
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', bmp: 'image/bmp', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo', m4v: 'video/mp4', ogv: 'video/ogg' };
export const mimeOf = (name) => MIME[extensionOf(name)] ?? 'application/octet-stream';

/** A Blob of a ref (pictures and videos). */
export async function readBlob(ref) {
  if (ref.kind === 'file') return ref.file;
  const name = ref.name ?? ref.path ?? ref.url ?? '';
  return new Blob([await readBytes(ref)], { type: mimeOf(name) });
}

/** A picture as an ImageBitmap (EXIF orientation applied, like the reference loader). */
export async function loadBitmap(ref) {
  const blob = await readBlob(ref);
  return createImageBitmap(blob, { imageOrientation: 'from-image' });
}

/** The name shown for a ref. */
export const refName = (ref) => ref.name ?? (ref.kind === 'file' ? ref.file.name : baseName(ref.path ?? ref.url ?? ''));

// ───────────────────────── sample pictures and models

export const sampleImageRefs = () => SAMPLE_IMAGES.map((s) => ({ kind: 'bundled', path: `samples/images/${s.file}`, name: s.file, tasks: s.tasks }));
const allSampleVideos = () => SAMPLE_VIDEOS.map((s) => ({ kind: 'bundled', path: `samples/videos/${s.file}`, name: s.file, id: s.id }));
// The sample videos come with the sources and the web build, not with the installer: offered only when there.
let sampleVideosThere = null;
export const sampleVideoRefs = () => sampleVideosThere ?? [];

/** Finds which sample videos are there (once, at start). */
export async function checkSampleVideos() {
  const all = allSampleVideos();
  // The web build always has them; the desktop program asks for each file.
  if (!native.isDesktop()) return (sampleVideosThere = all);
  const there = await Promise.all(all.map((ref) => native.invoke('resource_exists', { rel: ref.path }).catch(() => false)));
  sampleVideosThere = all.filter((_, i) => there[i]);
  return sampleVideosThere;
}
export const bundledModelRef = (id) => {
  const m = BUNDLED_MODELS.find((b) => b.id === id);
  return m ? { kind: 'bundled', path: `models/${m.file}`, name: m.file } : null;
};

// ───────────────────────── datasets

/**
 * A dataset: its data.yaml (described), and its pictures with their label files, from any place.
 * files: [{ rel, ref }] (rel uses '/'); the root is where data.yaml's `path` points.
 */
export class Dataset {
  constructor({ id, name, yamlText, files, root = '' }) {
    this.id = id;
    this.name = name;
    this.yaml = describeDataYaml(yamlText ?? '');
    this.files = files;
    this.root = root;
    this.byRel = new Map(files.map((f) => [f.rel, f.ref]));
  }

  get task() { return this.yaml.task; }
  get names() { return this.yaml.names.length ? this.yaml.names : this.yaml.map ? Object.values(this.yaml.map) : []; }

  /** The pictures of a split (train / val / test): its folder (or folders), or its list file. */
  images(split = 'val') {
    const entry = this.yaml.splits?.[split];
    const dirs = (Array.isArray(entry) ? entry : entry ? [entry] : []).map((d) => String(d).replace(/^\.\//, '').replace(/\\/g, '/').replace(/\/+$/, ''));
    if (!dirs.length) return [];
    return this.files.filter((f) => isImageName(f.rel) && dirs.some((d) => f.rel === d || f.rel.startsWith(`${d}/`))).sort((a, b) => a.rel.localeCompare(b.rel));
  }

  /** The label file of a picture (detect / segment / pose / obb), or null. */
  labelOf(rel) {
    const ref = this.byRel.get(labelPathOf(rel));
    return ref ?? null;
  }

  /** Classification: the class of a picture is its folder (…/<class>/<picture>). */
  classOf(rel) {
    const parts = rel.split('/');
    const folder = parts[parts.length - 2] ?? '';
    const names = this.names;
    const map = this.yaml.map ?? null;
    const name = map?.[folder] ?? folder;
    const index = names.indexOf(name);
    return index >= 0 ? index : names.indexOf(folder);
  }
}

/** A bundled dataset (samples/datasets/<id>/, listed by its index.json). */
export async function bundledDataset(id) {
  const base = `samples/datasets/${id}/`;
  const list = JSON.parse(new TextDecoder().decode(await bundledBytes(`${base}index.json`)));
  const yamlText = new TextDecoder().decode(await bundledBytes(`${base}data.yaml`));
  const files = list.files.map((rel) => ({ rel, ref: { kind: 'bundled', path: `${base}${rel}`, name: baseName(rel) } }));
  return new Dataset({ id, name: id, yamlText, files });
}

/** A dataset in a folder on the computer (desktop): the folder holds data.yaml. */
export async function folderDataset(dir, { id = null } = {}) {
  const paths = await native.invoke('list_files', { dir, extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff', 'txt', 'yaml', 'yml'] });
  const norm = (p) => String(p).replace(/\\/g, '/');
  const root = norm(dir).replace(/\/+$/, '');
  const yamlPath = paths.map(norm).find((p) => /\/data\.ya?ml$/i.test(p) && p.split('/').length === root.split('/').length + 1)
    ?? paths.map(norm).find((p) => /\.ya?ml$/i.test(p));
  const yamlText = yamlPath ? await readPathText(yamlPath) : '';
  const files = paths.map((p) => {
    const path = norm(p);
    return { rel: path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path, ref: { kind: 'path', path: p, name: baseName(p) } };
  });
  return new Dataset({ id: id ?? root, name: id ?? baseName(root), yamlText: yamlText || guessYaml(files), files, root });
}

/** A dataset from a folder the browser handed over (an input with webkitdirectory). */
export async function fileListDataset(fileList) {
  const items = [...fileList].map((file) => ({ file, rel: (file.webkitRelativePath || file.name).replace(/\\/g, '/') }));
  const top = items[0]?.rel.split('/')[0] ?? 'dataset';
  const strip = (rel) => (rel.startsWith(`${top}/`) ? rel.slice(top.length + 1) : rel);
  const yaml = items.find((i) => /^[^/]+\/data\.ya?ml$/i.test(i.rel)) ?? items.find((i) => /\.ya?ml$/i.test(i.rel));
  const yamlText = yaml ? await yaml.file.text() : '';
  const files = items.map((i) => ({ rel: strip(i.rel), ref: { kind: 'file', file: i.file, name: i.file.name } }));
  return new Dataset({ id: top, name: top, yamlText: yamlText || guessYaml(files), files });
}

/** No data.yaml: a classification folder (train/<class>/…, val/<class>/…) or images/ + labels/. */
function guessYaml(files) {
  const rels = files.map((f) => f.rel);
  const hasLabels = rels.some((r) => /(^|\/)labels\//.test(r) && r.endsWith('.txt'));
  if (hasLabels) {
    const splits = [...new Set(rels.filter((r) => /(^|\/)images\/[^/]+\//.test(r)).map((r) => r.match(/^(.*?images\/[^/]+)\//)[1]))];
    const val = splits.find((s) => /val/.test(s)) ?? splits[0] ?? 'images';
    const train = splits.find((s) => /train/.test(s)) ?? val;
    return `path: .\ntrain: ${train}\nval: ${val}\nnames:\n  0: object\n`;
  }
  const classes = [...new Set(rels.filter((r) => isImageName(r) && r.split('/').length >= 3).map((r) => r.split('/').slice(-2)[0]))].sort();
  const val = rels.some((r) => r.startsWith('val/')) ? 'val' : rels.some((r) => r.startsWith('test/')) ? 'test' : 'train';
  return `path: .\ntrain: train\nval: ${val}\nnames:\n${classes.map((c, i) => `  ${i}: ${c}`).join('\n')}\n`;
}

/** The datasets one can use here: the bundled ones and (desktop) the installed ones. */
export async function openDataset(id, { installedDir = null } = {}) {
  const entry = datasetById(id);
  if (entry?.bundled) return bundledDataset(id);
  if (installedDir) return folderDataset(installedDir, { id });
  throw new Error(`dataset ${id} is not installed`);
}
