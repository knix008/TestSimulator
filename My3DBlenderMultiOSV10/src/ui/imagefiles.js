// Pictures of the document and files: opening them (runs of numbered files and tiles too), saving, packing, reloading, and the clipboard. On the
// desktop a picture knows its file (image.path, `//` being the project's folder); in a browser files are chosen and downloaded.
import { FILE_FORMATS, encodePicture } from '../core/comp/files.js';
import { fromBytes, toBytes } from '../core/bytes64.js';
import { newId } from '../core/doc.js';
import { generatedPicture } from '../core/imageedit.js';
import { clipOf, isChanged, isRunning, keepMark, putPixels, tilePixels, clipLength } from '../core/imageops.js';
import { freeName } from '../core/opprops.js';
import { keepPicture } from '../core/picturefile.js';
import { isTauri, invoke, saveBlobFile } from '../platform/native.js';
import { chooseFolder, realPath, writeTreeFiles } from '../platform/treefiles.js';
import { ask } from './dialogs.js';
import { lookOf, lossy } from './fileoutput.js';
import { t } from './i18n.js';
import { decodeImages, encodeImageData } from './render.js';

export const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'exr', 'hdr', 'tif', 'tiff', 'tga'];
export const MOVIES = ['mp4', 'webm', 'mov', 'mkv'];
const baseOf = (path) => String(path).split(/[\\/]/).pop();
const folderOf = (path) => String(path).slice(0, String(path).length - baseOf(path).length);
const endOf = (name) => (/\.([^.]+)$/.exec(name)?.[1] ?? '').toLowerCase();
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Lets the user choose files: [{ name, path?, bytes }]. */
export async function pickFiles(extensions, multiple = true) {
  if (isTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const chosen = await open({ multiple, filters: [{ name: t('Pictures and Movies', '그림과 영상'), extensions }] });
    return Promise.all([chosen ?? []].flat().map(async (path) => ({ name: baseOf(path), path, bytes: fromBytes(await invoke('read_base64_file', { path })) })));
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    Object.assign(input, { type: 'file', multiple, accept: extensions.map((e) => `.${e}`).join(',') });
    input.onchange = async () => resolve(await Promise.all([...(input.files ?? [])].map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

export function createImageFiles(app) {
  const known = new Set(); // paths chosen or agreed to since the program was started
  const shorter = (path, relative = true) => {
    const home = app.projectPath ? folderOf(app.projectPath) : null;
    return relative && home && path.toLowerCase().startsWith(home.toLowerCase()) ? `//${path.slice(home.length)}` : path;
  };
  const names = () => app.doc.images.map((i) => i.name);
  const decode = async () => { app.images = await decodeImages(app.doc, app.images); };
  const measured = (image) => { const e = app.images[image.id]; Object.assign(image, { width: e.width, height: e.height }); if (image.tiles) for (const tile of image.tiles) { const p = tilePixels(e, image, tile.number); if (p) Object.assign(tile, { width: p.width, height: p.height }); } keepMark(image); return image; };

  // ─────────────── opening

  /** Files put together: runs of numbered ones, tiles of one picture, and single ones. */
  function sorted(files, { sequences, tiles }) {
    const groups = new Map();
    for (const f of files) {
      const m = /^(.*?)(\d+)(\.[^.]+)$/.exec(f.name);
      const key = m ? `${m[1]}|${m[3].toLowerCase()}` : `|${f.name}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ file: f, n: m ? Number(m[2]) : null, stem: m?.[1] });
    }
    const out = [];
    for (const list of groups.values()) {
      list.sort((a, b) => a.n - b.n);
      const numbered = list.length > 1 && list.every((x) => x.n !== null);
      if (tiles && list.every((x) => x.n >= 1001 && x.n <= 2000) && list[0].n === 1001 && /[._]$/.test(list[0].stem)) out.push({ kind: 'TILES', list });
      else if (sequences && numbered) out.push({ kind: 'SEQUENCE', list });
      else for (const x of list) out.push({ kind: MOVIES.includes(endOf(x.file.name)) ? 'MOVIE' : 'FILE', list: [x] });
    }
    return out;
  }
  const keep = (file) => (file.bytes ? keepPicture(file.bytes) : { dataUrl: file.dataUrl });
  const place = (file, relative) => { if (!file.path) return {}; known.add(file.path); return { path: shorter(file.path, relative) }; };
  async function addClip(list, relative) {
    const frames = list.map(({ file }) => ({ name: file.name, ...keep(file), ...place(file, relative) }));
    const first = new Image();
    first.src = frames[0].dataUrl;
    await first.decode();
    const clip = { id: newId('clip'), name: list[0].file.name, kind: 'IMAGES', frames, width: first.naturalWidth, height: first.naturalHeight, fps: app.doc.fps, start: 1, length: frames.length, tracks: [] };
    (app.doc.clips ??= []).push(clip);
    return clip;
  }
  async function addMovie(file) {
    const type = endOf(file.name);
    const dataUrl = file.dataUrl ?? `data:video/${type === 'mov' ? 'quicktime' : type === 'mkv' ? 'x-matroska' : type};base64,${toBytes(file.bytes)}`;
    const video = document.createElement('video');
    video.src = dataUrl;
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error(t('This video cannot be read here', '이 영상은 여기에서 읽을 수 없습니다'))); });
    const fps = app.doc.fps || 24;
    const clip = { id: newId('clip'), name: file.name, kind: 'VIDEO', dataUrl, width: video.videoWidth, height: video.videoHeight, fps, length: Math.max(1, Math.floor(video.duration * fps)), start: 1, tracks: [] };
    (app.doc.clips ??= []).push(clip);
    return clip;
  }
  const running = (source, clip, more = {}) => ({ id: newId('img'), name: freeName(names(), clip.name), source, clip: clip.id, dataUrl: '', width: clip.width, height: clip.height, user: { frames: clipLength(clip), start: 1, offset: 0, cyclic: false, autoRefresh: true }, ...more });

  /** Adds files to the document as pictures: the new images. */
  async function add(files, { sequences = true, tiles = true, relative = true, reuse = false } = {}) {
    const made = [];
    for (const { kind, list } of sorted(files, { sequences, tiles })) {
      const { file } = list[0];
      const at = place(file, relative);
      const held = reuse && at.path ? app.doc.images.find((i) => i.path === at.path) : null;
      if (held) { made.push(held); continue; }
      let image;
      if (kind === 'SEQUENCE') image = running('SEQUENCE', await addClip(list, relative), at);
      else if (kind === 'MOVIE') image = running('MOVIE', await addMovie(file), at);
      else {
        image = { id: newId('img'), name: freeName(names(), file.name), ...keep(file), ...at };
        if (kind === 'TILES') {
          image.tiles = list.map((x, i) => ({ number: x.n, label: '', ...(i ? keep(x.file) : {}) }));
          image.activeTile = 1001;
        }
      }
      app.doc.images.push(image);
      made.push(image);
    }
    await decode();
    for (const image of made) measured(image);
    return made;
  }

  // ─────────────── what is shown, as light

  /** A decoded picture as linear colours times alpha. */
  function lightOf(entry) {
    const { width, height, rgba, data, straight } = entry;
    const out = new Float32Array(width * height * 4);
    const own = data;
    for (let i = 0; i < out.length; i += 4) {
      const a = own ? data[i + 3] : rgba[i + 3] / 255;
      for (let c = 0; c < 3; c++) out[i + c] = (own ? data[i + c] : toLinear(rgba[i + c] / 255)) * (own && !straight ? 1 : a);
      out[i + 3] = a;
    }
    return { width, height, data: out };
  }
  const formatOf = (name) => Object.keys(FILE_FORMATS).find((k) => k !== 'OPEN_EXR_MULTILAYER' && (FILE_FORMATS[k].extension === endOf(name) || (k === 'JPEG' && endOf(name) === 'jpeg') || (k === 'TIFF' && endOf(name) === 'tiff'))) ?? null;
  const bytesOf = (light, values) => encodePicture(light, values, { look: values.save_as_render ? lookOf(app.doc.render) : null, lossy });

  // ─────────────── saving

  async function mayWrite(path) {
    if (known.has(realPath(path))) return true;
    const answer = await ask({ title: t('Save Image', '이미지 저장'), message: t(`Write over “${realPath(path)}”?`, `“${realPath(path)}” 파일을 덮어쓸까요?`), buttons: [['cancel', t('Cancel', '취소')], ['write', t('Write', '쓰기'), true]] });
    if (answer === 'write') known.add(realPath(path));
    return answer === 'write';
  }
  const tileName = (path, number) => path.replace(/1001(?=\D*$)/, number);
  /** Writes an image to where it came from; false when it has no such place or the user said no. */
  async function save(image) {
    const format = image.path ? formatOf(image.path) : null;
    const entry = app.images[image.id];
    // Light goes out with all the bits its format has.
    const depthOf = (f) => FILE_FORMATS[f].depths.at(entry?.data ? -1 : 0);
    if (!isTauri && !isRunning(image)) { const own = formatOf(image.name) ?? (entry?.data ? 'OPEN_EXR' : 'PNG'); if (!(await saveAs(image, { format: own, color_mode: 'RGBA', color_depth: depthOf(own), copy: true }))) return false; keepMark(image); return true; }
    if (!format || isRunning(image) || !(await mayWrite(image.path))) return false;
    const values = { format, color_mode: 'RGBA', color_depth: depthOf(format) };
    const files = [];
    for (const number of image.tiles?.map((x) => x.number) ?? [null]) files.push([number ? tileName(image.path, number) : image.path, await bytesOf(lightOf(number ? tilePixels(entry, image, number) : entry), values)]);
    await writeTreeFiles(files);
    if (image.pack) image.pack = packed(image);
    keepMark(image);
    return true;
  }
  /** Writes a picture under a name the user gives: the path, or null. */
  async function saveLight(light, name, values) {
    const { extension, en } = FILE_FORMATS[values.format];
    const bytes = await bytesOf(light, values);
    if (values.filepath && isTauri) { if (!(await mayWrite(values.filepath))) return null; await writeTreeFiles([[values.filepath, bytes]]); return realPath(values.filepath); }
    return saveBlobFile(`${name.replace(/\.[^.]*$/, '')}.${extension}`, new Blob([bytes]), [{ name: en, extensions: [extension] }]);
  }
  async function saveAs(image, values) {
    const entry = app.images[image.id];
    if (image.tiles?.length > 1) {
      // Each tile is a file of its own, with its number in the name.
      const stem = image.name.replace(/\.[^.]*$/, '').replace(/[._]?1001$/, '');
      const { extension } = FILE_FORMATS[values.format];
      const list = [];
      for (const { number } of image.tiles) list.push([`${stem}.${number}.${extension}`, await bytesOf(lightOf(tilePixels(entry, image, number)), values)]);
      const folder = isTauri ? await (app.chooseFolder ?? chooseFolder)() : null;
      if (isTauri && !folder) return null;
      if (folder) await writeTreeFiles(list.map(([n, b]) => [`${folder}/${n}`, b])); else for (const [n, b] of list) await saveBlobFile(n, new Blob([b]));
      const target = folder ? `${folder}/${list[0][0]}` : list[0][0];
      if (!values.copy) settle(image, target, values.relative_path);
      return target;
    }
    const target = await saveLight(lightOf(entry), values.filepath ? baseOf(values.filepath) : image.name, values);
    if (target && !values.copy) settle(image, target, values.relative_path);
    return target;
  }
  function settle(image, target, relative = true) {
    if (isTauri) { known.add(target); image.path = shorter(target, relative); }
    image.name = freeName(app.doc.images.filter((i) => i !== image).map((i) => i.name), baseOf(target));
    if (image.pack) image.pack = packed(image);
    keepMark(image);
  }

  // ─────────────── packing

  /** What is kept of a picture in the document: the preview and the numbers of it and of its tiles. */
  const contentOf = (x) => ({ dataUrl: x.dataUrl, ...(x.file ? { file: x.file } : {}) });
  const packed = (image) => ({ ...contentOf(image), ...(image.tiles?.length > 1 ? { tiles: image.tiles.slice(1).map((x) => ({ number: x.number, ...contentOf(x) })) } : {}) });
  /** Takes a picture and its tiles from files. All are read before any is changed, so that a file that is not there leaves the picture as it was. */
  async function readInto(image, path) {
    const read = [];
    for (const [i, tile] of (image.tiles ?? [null]).entries()) read.push(keepPicture(fromBytes(await invoke('read_base64_file', { path: realPath(i ? tileName(path, tile.number) : path) }))));
    read.forEach((content, i) => { const held = i ? image.tiles[i] : image; delete held.file; Object.assign(held, content); });
  }
  function takeUp(image, { tiles = [], ...own }) {
    delete image.file;
    Object.assign(image, own);
    for (const { number, ...held } of tiles) { const tile = image.tiles?.find((x) => x.number === number); if (tile) { delete tile.file; Object.assign(tile, held); } }
  }
  const pack = (image) => { image.pack = packed(image); keepMark(image); };
  const isThere = (path) => invoke('read_base64_file', { path: realPath(path) }).then(() => true, () => false);
  /** Where a packed picture goes beside the project. */
  const unpackedName = (image) => `//textures/${baseOf(image.path ?? `${image.name.replace(/\.[^.]*$/, '').replace(/[._]?1001$/, '').replace(/[\\/:*?"<>|]/g, '_')}${image.tiles ? '.1001' : ''}.${app.images[image.id]?.data ? 'exr' : 'png'}`)}`;
  /** `place`: where it goes instead; `agreed`: the user was asked already whether files may be written over. */
  async function unpack(image, method, { place: chosen = null, agreed = false } = {}) {
    const content = image.pack?.dataUrl;
    const entry = app.images[image.id];
    const local = unpackedName(image);
    const target = chosen ?? (/ORIGINAL$/.test(method) ? image.path : local);
    if (method !== 'REMOVE') {
      if (!target) return false;
      const format = formatOf(target) ?? 'PNG';
      const own = (picture) => bytesOf(lightOf(picture), { format, color_mode: 'RGBA', color_depth: FILE_FORMATS[format].depths.at(picture.data ? -1 : 0) });
      // A plain picture goes out as it was packed.
      const bytes = () => (format === 'PNG' && !entry.data && content.startsWith('data:image/png;base64,') ? fromBytes(content.slice(content.indexOf(',') + 1)) : own(entry));
      const files = async () => { const out = [[target, await bytes()]]; for (const { number } of (image.tiles ?? []).slice(1)) out.push([tileName(target, number), await own(tilePixels(entry, image, number))]); return out; };
      if (!isTauri) for (const [path, b] of await files()) await saveBlobFile(baseOf(path), new Blob([b]));
      else {
        const there = method.startsWith('USE') && await readInto(image, target).then(() => true, () => false);
        if (!there) { if (!agreed && (method.endsWith('ORIGINAL') || await isThere(target)) && !(await mayWrite(target))) return false; await writeTreeFiles(await files()); }
        known.add(realPath(target));
        image.path = target;
      }
    }
    delete image.pack;
    await decode();
    measured(image);
    return true;
  }

  // ─────────────── taking up anew

  const canReload = (image) => Boolean(image && !isRunning(image) && (image.pack || image.generated || (isTauri && image.path)));
  async function reload(image) {
    if (image.pack) takeUp(image, image.pack);
    else if (isTauri && image.path) {
      await readInto(image, image.path);
    } else if (image.generated) putPixels(app.ctx, image, generatedPicture(image.generated.type, image.width, image.height, image.generated.color, image.generated.float));
    delete image.layers;
    delete image.activeLayer;
    delete app.images[image.id];
    await decode();
    measured(image);
  }
  /** Another file in the place of an image's, which everything that uses the image then shows. */
  async function replace(image, file) {
    for (const key of ['layers', 'activeLayer', 'tiles', 'activeTile', 'file', 'pack', 'generated', 'path', 'source', 'clip', 'user', 'edits', 'seenFrom']) delete image[key];
    const own = names().filter((n) => n !== image.name);
    if (MOVIES.includes(endOf(file.name))) { const { id, name, ...rest } = running('MOVIE', await addMovie(file)); Object.assign(image, rest); } else Object.assign(image, keep(file));
    Object.assign(image, place(file), { name: freeName(own, file.name) });
    delete app.images[image.id];
    await decode();
    measured(image);
  }

  // ─────────────── sequences

  /** Writes the frames that were painted on and puts them into the sequence. */
  async function saveSequence(image) {
    const clip = clipOf(app.doc, image);
    const edits = Object.entries(image.edits ?? {});
    if (!edits.length || clip?.kind !== 'IMAGES') return 0;
    const files = edits.map(([n, edit]) => {
      const end = edit.file ? 'exr' : 'png';
      const name = (clip.frames[n].name ?? `${image.name.replace(/\.[^.]*$/, '')}_${String(Number(n) + 1).padStart(4, '0')}.png`).replace(/\.[^.]*$/, `.${end}`);
      return { path: clip.frames[n].path ?? null, name, end, n, edit, bytes: fromBytes(edit.file ? edit.file.data : edit.dataUrl.slice(edit.dataUrl.indexOf(',') + 1)) };
    });
    let folder = null;
    const home = files[0].path ? folderOf(files[0].path) : null;
    if (isTauri && files.some(({ path, end }) => !path || endOf(path) !== end || folderOf(path) !== home)) { folder = await (app.chooseFolder ?? chooseFolder)(); if (!folder) return 0; } else if (isTauri && !(await mayWrite(files[0].path))) return 0;
    for (const { path, name, bytes, n, edit } of files) {
      const target = folder ? `${folder}/${name}` : path;
      if (isTauri) { await writeTreeFiles([[target, bytes]]); clip.frames[n].path = shorter(target); known.add(realPath(target)); } else await saveBlobFile(name, new Blob([bytes]));
      delete clip.frames[n].file;
      Object.assign(clip.frames[n], edit, { name });
    }
    delete image.edits;
    await decode();
    return files.length;
  }

  // ─────────────── the clipboard

  let kept = null; // for windows that keep the clipboard to themselves
  async function copy(picture) {
    kept = encodeImageData({ width: picture.width, height: picture.height, rgba: picture.display ?? picture.rgba });
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': (await fetch(kept)).blob() })]); } catch { return false; }
    return true;
  }
  async function paste() {
    let bytes = null;
    try {
      for (const item of await navigator.clipboard.read()) { const type = item.types.find((x) => x.startsWith('image/')); if (type) { bytes = new Uint8Array(await (await item.getType(type)).arrayBuffer()); break; } }
    } catch { /* not allowed here */ }
    if (!bytes && !kept) return null;
    const image = { id: newId('img'), name: freeName(names(), 'Pasted Image'), ...(bytes ? keepPicture(bytes) : { dataUrl: kept }) };
    app.doc.images.push(image);
    await decode();
    return measured(image);
  }
  return { add, copy, paste, pack, unpack, unpackedName, reload, canReload, replace, save, saveAs, saveLight, saveSequence, lightOf, decode, measured, changedImages: () => app.doc.images.filter((i) => isChanged(i) || Object.keys(i.edits ?? {}).length) };
}
