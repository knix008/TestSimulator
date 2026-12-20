// Pictures of many layers: the view layers, passes and views an opened OpenEXR file holds, and the mattes in it. They are read of a holder: an image of
// the document, or the picture of a film; both keep their file the same way (see picturefile.js).
import { channelNames, cryptomattes, layerPicture, readExr } from '../exr.js';
import { fileBytes, holdsFile } from '../picturefile.js';
import { clipLength, clipOf, isRunning, userFrame } from '../runningimages.js';
import { frameOf, frameThere } from './footage.js';
import { N, P, V } from './kit.js';
import { layerPasses } from './renderlayers.js';

export const MATTE_KINDS = { OBJECT: 'CryptoObject', MATERIAL: 'CryptoMaterial', ASSET: 'CryptoAsset' };

// ─────────────── the files behind the pictures

const opened = new WeakMap(); // file → its layers, without their pixels
/** What a file holds, or null where there is none to read. */
function namesOf(holder) {
  const file = holder?.file;
  if (file?.kind !== 'EXR' || !holdsFile(holder)) return null;
  if (!opened.has(file)) { const bytes = fileBytes(holder); if (!bytes) return null; let held = null; try { held = readExr(bytes, { only: () => false }); } catch { /* its preview is all there is */ } opened.set(file, held); }
  return opened.get(file);
}
const ROOM = 512 * 1024 * 1024; // Bytes of read layers kept.
const WHOLE = 256 * 1024 * 1024; // A view layer up to this size is read at once, a larger one a pass at a time.
const pool = new Map(); // what was read → { layers, size }, the least lately used first
const numbers = new WeakMap();
let files = 0;
let held = 0;
/** Reads the layers of a file that `want` wants: [{ layer, pass, view, picture }…]. `key` names them among others of that file. */
function read(holder, key, want) {
  const names = namesOf(holder);
  if (!names) return [];
  if (!numbers.has(holder.file)) numbers.set(holder.file, ++files);
  const id = `${numbers.get(holder.file)}|${key}`;
  const had = pool.get(id);
  if (had) { pool.delete(id); pool.set(id, had); return had.layers; }
  const bytes = fileBytes(holder);
  if (!bytes) return [];
  const layers = readExr(bytes, { only: (name) => want(channelNames(name, names.views)) }).layers.filter((l) => Object.values(l.channels).every(Boolean)).map((l) => { const picture = layerPicture(l); if (Object.keys(l.channels).length === 1) picture.grey = true; return { layer: l.layer, pass: l.pass, view: l.view, picture }; });
  const size = layers.reduce((n, l) => n + l.picture.data.byteLength, 0);
  pool.set(id, { layers, size });
  held += size;
  for (const [k, e] of pool) { if (held <= ROOM || k === id) break; pool.delete(k); held -= e.size; }
  return layers;
}
/** How much is kept of what was read, in bytes, and of how many reads. */
export const layersHeld = () => ({ size: held, reads: pool.size });

const isPlain = (file) => !file.layers.some((l) => l.layer || l.pass);
const unique = (list) => [...new Set(list)];
const passName = (file, l) => l.pass || (isPlain(file) ? 'Image' : 'Combined');
const isMain = (name) => name === 'Combined' || name === 'Image';

/** What a holder offers: { layers, views, passes(layer) → [[name, 'P' | 'N' | 'V']…] }, or null for a plain one. */
export function imageLayers(holder) {
  const file = namesOf(holder);
  if (!file || (isPlain(file) && file.views.length < 2)) return null;
  const passes = (layer) => {
    const list = file.layers.filter((l) => l.layer === layer);
    return unique(list.map((l) => passName(file, l))).map((name) => { const channels = Object.keys(list.find((l) => passName(file, l) === name).channels); return [name, channels.length === 1 ? 'V' : channels.some((c) => /^[XUxu]$/.test(c)) ? 'N' : 'P']; }).sort(([a], [b]) => Number(b === 'Combined') - Number(a === 'Combined'));
  };
  return { layers: unique(file.layers.map((l) => l.layer)), views: file.views, passes };
}
/** The mattes a file has: [{ name, manifest }…]. */
export const imageMattes = (holder) => { const file = namesOf(holder); return file ? cryptomattes(file).map(({ name, manifest }) => ({ name, manifest })).sort((a, b) => (a.name < b.name ? -1 : 1)) : []; };

// ─────────────── the picture at a frame

const imageNamed = (doc, id) => doc?.images?.find((i) => i.id === id);
/** What an image shows at a frame: itself, or a picture of its film; null where that was painted on. */
function shownOf(doc, image, frame) {
  if (!isRunning(image)) return image ?? null;
  const clip = clipOf(doc, image);
  const n = userFrame(image.user, clipLength(clip), frame);
  return n === null || image.edits?.[n] ? null : clip?.frames?.[n] ?? null;
}
/** The film picture or image a node reads at the frame being drawn. An image that is not refreshed stays at the picture it was decoded at. */
function holderOf(node, ctx) {
  const v = node.values;
  if (v.clip) return ctx.doc?.clips?.find((c) => c.id === v.clip)?.frames?.[frameThere(v, frameOf(ctx)) - 1] ?? null;
  const image = imageNamed(ctx.doc, v.image);
  const at = isRunning(image) && image.user?.autoRefresh === false ? ctx.images?.[image.id]?.frame : undefined;
  return at != null ? (image.edits?.[at] ? null : clipOf(ctx.doc, image)?.frames?.[at] ?? null) : shownOf(ctx.doc, image, frameOf(ctx));
}
const firstFile = (clip) => clip?.frames?.find((f) => f.file) ?? null;
/** What tells the layers an image offers: itself, or the first picture of its film that has a file. */
export const headOf = (doc, image) => (isRunning(image) ? firstFile(clipOf(doc, image)) : image ?? null);
/** The same of what a node reads. */
export const nodeHead = (doc, node) => (node.values.clip ? firstFile(doc.clips?.find((c) => c.id === node.values.clip)) : headOf(doc, imageNamed(doc, node.values.image)));

/** The view a node wants: the one it names, or the one being rendered; the first where there is none so called. */
const seenView = (file, wanted, ctx) => [wanted === 'ALL' ? ctx?.view : wanted, ctx?.view].find((v) => v && file.views.includes(v)) ?? file.views[0] ?? '';
/** A pass of a holder, or null. */
export function imagePass(holder, { layer, view = 'ALL' }, name, ctx) {
  const file = namesOf(holder);
  if (!file) return null;
  const from = file.layers.some((l) => l.layer === layer) ? layer : file.layers[0]?.layer;
  const here = seenView(file, view, ctx);
  const list = file.layers.filter((l) => l.layer === from && l.view === here);
  if (!list.some((l) => passName(file, l) === name)) return null;
  const whole = list.reduce((n, l) => n + l.width * l.height * 16, 0) <= WHOLE;
  const layers = read(holder, JSON.stringify([from, here, whole ? null : name]), (c) => c.layer === from && (!c.view || c.view === here) && (whole || passName(file, c) === name));
  return layers.find((l) => l.layer === from && l.view === here && passName(file, l) === name)?.picture ?? null;
}
/** The pictures one matte of a holder is kept in, the most seen things first. */
function matteLayers(holder, name, view, ctx) {
  const file = namesOf(holder);
  const mattes = imageMattes(holder);
  const { name: matte } = mattes.find((m) => m.name === name) ?? mattes[0] ?? {};
  if (!matte) return [];
  const here = seenView(file, view ?? 'ALL', ctx);
  const full = (l) => (l.layer ? `${l.layer}.${l.pass}` : l.pass);
  const its = (l) => full(l).length === matte.length + 2 && full(l).startsWith(matte) && /\d\d$/.test(full(l));
  return read(holder, JSON.stringify(['matte', matte, here]), (c) => its(c) && (!c.view || c.view === here)).filter((l) => l.view === here && its(l)).sort((a, b) => (full(a) < full(b) ? -1 : 1)).map((l) => l.picture);
}

// ─────────────── what nodes read

/** An output of an Image node that shows layers; null where the file lacks it. */
export const nodePass = (node, name, ctx) => imagePass(holderOf(node, ctx), node.values, name, ctx);
/** The matte pictures of a Cryptomatte node that reads its image. */
export const nodeMatte = (node, ctx) => matteLayers(holderOf(node, ctx), node.values.matte, node.values.view, ctx);
/** What a Cryptomatte node sees of a render or of its image, as the passes it is picked from: { passes, kind }. */
export function mattePasses(node, ctx) {
  const v = node.values;
  if (v.from !== 'IMAGE') return { passes: layerPasses(node, ctx).passes, kind: MATTE_KINDS[v.source] ?? MATTE_KINDS.OBJECT };
  const holder = holderOf(node, ctx);
  const mattes = imageMattes(holder);
  const matte = mattes.find((m) => m.name === v.matte) ?? mattes[0];
  return { passes: matte && { light: { [`${matte.name}00`]: matteLayers(holder, matte.name, v.view, ctx)[0] }, cryptoManifest: { [matte.name]: matte.manifest } }, kind: matte?.name ?? '' };
}
/** The picture that goes with the matte a node reads from its image. */
export function mattePicture(node, ctx) {
  const holder = holderOf(node, ctx);
  const mattes = imageMattes(holder);
  const matte = mattes.find((m) => m.name === node.values.matte) ?? mattes[0];
  return matte ? imagePass(holder, { layer: matte.name.replace(/\.?[^.]*$/, ''), view: node.values.view }, 'Combined', ctx) : null;
}

const toShown = (c) => (c <= 0.0031308 ? (c > 0 ? c * 12.92 : 0) : 1.055 * c ** (1 / 2.4) - 0.055);
/** Which part of its file an image shows where it is not the main one, as a word to compare; '' else. `show`: { layer, pass, view }. */
export const shownPart = ({ show }) => (show ? JSON.stringify([show.layer ?? '', show.pass ?? '', show.view ?? '']) : '');
/** Puts the layer, pass and view an image is set to show on its decoded entry, in place of the main picture. `holder`: the image, or the picture of its film. */
export function showPart(holder, image, entry) {
  const { show } = image;
  const offer = show && imageLayers(holder);
  if (!offer) return entry;
  const layer = offer.layers.includes(show.layer) ? show.layer : offer.layers[0];
  const picture = imagePass(holder, { layer, view: show.view || 'ALL' }, show.pass || offer.passes(layer)[0][0], null);
  if (!picture) return entry;
  const data = Float32Array.from(picture.data);
  const rgba = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    for (let c = 0; c < 3; c++) { if (a && a !== 1) data[i + c] /= a; rgba[i + c] = 255 * toShown(data[i + c]); }
    rgba[i + 3] = image.alphaMode === 'NONE' ? 255 : 255 * a;
  }
  return Object.assign(entry, { width: picture.width, height: picture.height, data, rgba, straight: true });
}

const KIND = { P, N, V };
/** The outputs of an Image node: one for each pass of the layer it shows. */
export const passSockets = (passes) => passes.flatMap(([name, kind]) => (isMain(name) ? [P(name), V('Alpha')] : [KIND[kind](name)]));

/**
 * Brings an Image node up to what its image or film holds: the layers are in the file, which sockets cannot see. Wires on the plain picture go on
 * to the main pass, and back. A film that is not to be refreshed stays at the picture it showed, until its own settings change.
 */
export function syncImageNode(doc, graph, node) {
  const v = node.values;
  const has = imageLayers(nodeHead(doc, node));
  if (has) {
    if (!has.layers.includes(v.layer)) [v.layer] = has.layers;
    const passes = has.passes(v.layer);
    if (JSON.stringify(passes) !== JSON.stringify(v.passes)) v.passes = passes;
    if (v.view !== 'ALL' && !has.views.includes(v.view)) v.view = 'ALL';
  } else delete v.passes;
  const main = v.passes?.some(([name]) => name === 'Combined') ? 'Combined' : 'Image';
  for (const l of graph?.links ?? []) if (l.from === node.id && isMain(l.out) && l.out !== main && !v.passes?.some(([name]) => name === l.out)) l.out = main;
  if (v.use_auto_refresh === false && v.clip) {
    const of = [v.clip, v.frame_duration, v.frame_start, v.frame_offset, v.use_cyclic].join('|');
    if (v.held?.of !== of) v.held = { of, frame: frameThere({ ...v, held: null }, doc.frame ?? 1) };
  } else delete v.held;
}
const everyTree = (graph) => (graph ? [graph, ...(graph.nodes ?? []).flatMap((n) => (n.group?.graph ? everyTree(n.group.graph) : []))] : []);
/** Every Image node of the document's compositor, after anything in the document changed. */
export function syncImageNodes(doc) {
  for (const graph of [doc.compositor, ...(doc.nodeGroups ?? []).filter((g) => g.graph?.kind === 'COMPOSITOR').map((g) => g.graph)].flatMap(everyTree)) for (const node of graph.nodes ?? []) if (node.type === 'CMP_IMAGE') syncImageNode(doc, graph, node);
}
