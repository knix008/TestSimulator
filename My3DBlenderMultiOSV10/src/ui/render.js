// Turning the scene into an image: the path tracer across workers, or the real-time renderer on the GPU; then denoise,
// compositor and display. Row by row, so the Image Editor fills in as it goes and Cancel takes effect at once.
import * as THREE from 'three';
import { getObject, setFrame, worldMatrix } from '../core/doc.js';
import { evalCompositor } from '../core/nodes.js';
import { denoiseSettings, plainNormals, settleDenoise } from '../core/nodes-denoise.js';
import { realtimeSettings } from '../core/lightprobes.js';
import { withShadow, withShadowNow } from './shadowpass.js';
import { buildRenderScene, denoiseImage, lightPassBuffers, lightPassImages, motionOf, toDisplay } from '../core/pathtracer.js';
import { addMotion, copyOf, frameAt, goTo, movingScene, shutterTable } from '../core/motion.js';
import { momentOf } from '../core/shutter.js';
import { SceneSync } from './sync.js';
import { withDrawings, withoutDrawings } from './effectspass.js';
import { drawingsOver } from './effectsgl.js';
import { drawFreestyle, freestylePass } from '../core/freestyle.js';
import { renderPathGPU } from './gpupath.js';
import { clipFrame, heldClipFrame, loadCompositorFrames } from './clipframes.js';
import { evalCompositorGPU } from './gpucomp.js';
import { RealtimeRenderer, realtimeWanted, renderCamera } from './realtime.js';
import { finishNow } from './realtime-nodes.js';
import { t } from './i18n.js';
import { isPlain, joinLayers, joinViews, partDocument, renderPlan } from './renderparts.js';
import { beyondTheCard } from '../core/lightlink.js';
import { withLight } from '../core/picturefile.js';
import { showPart, shownPart } from '../core/comp/imagelayers.js';
import { activeLayer } from '../core/viewlayers.js';
import { renderedViews, viewDocument } from '../core/views.js';
import { denoise } from '../platform/denoiser.js';
import { loadVolumeFrames } from '../platform/volumes.js';
import { regionPasses, regionPicture, regionPixels } from '../core/renderregion.js';
import { urlName } from '../core/latepictures.js';
import { clipLength, clipOf, frameKey, isRunning, userFrame } from '../core/runningimages.js';

/** A picture whose alpha is not to be used shows all of its colours. */
function solid(image, entry) {
  if (image.alphaMode !== 'NONE') return entry;
  for (let i = 3; i < entry.rgba.length; i += 4) entry.rgba[i] = 255;
  return Object.assign(entry, { solid: true });
}
/** The numbers of a picture's file beside it. */
function inLight(image, holder, entry) {
  const had = entry.data;
  withLight(holder, entry);
  if (entry.data && entry.data !== had && image.alphaMode === 'NONE') for (let i = 3; i < entry.data.length; i += 4) entry.data[i] = 1;
  return entry;
}
/** The tiles of a picture: the first is the picture itself. */
async function decodeTiles(image, entry, decode) {
  if (!image.tiles) { delete entry.tiles; return; }
  const was = entry.tiles ?? {};
  const tiles = {};
  for (const [i, t] of image.tiles.entries()) {
    const url = urlName(i ? t : image);
    tiles[t.number] = i ? (was[t.number]?.src === url && was[t.number].from === t.file?.data ? was[t.number] : inLight(image, t, solid(image, await decode(t.dataUrl, url)))) : { src: url, width: entry.width, height: entry.height, rgba: entry.rgba, ...(entry.data ? { data: entry.data, straight: entry.straight, from: entry.from } : {}) };
  }
  if (Object.keys(was).join() !== Object.keys(tiles).join() || Object.keys(tiles).some((n, i) => i && was[n] !== tiles[n])) entry.tilesChanged = (entry.tilesChanged ?? 0) + 1;
  entry.tiles = tiles;
}
/** The picture of a sequence or a movie at the document's frame; the places painted on it before go over it. */
async function decodeRunning(doc, image, cache, decode) {
  const clip = clipOf(doc, image);
  const had = cache[image.id];
  const n = userFrame(image.user, clipLength(clip), doc.frame);
  const src = `${frameKey(image, n)}|${shownPart(image)}`;
  if (had?.src === src || (had && image.user?.autoRefresh === false && had.of === image.clip && had.part === shownPart(image))) return;
  let entry = null;
  if (n !== null && image.edits?.[n]) entry = inLight(image, image.edits[n], await decode(image.edits[n].dataUrl));
  else if (n !== null && clip) { const f = await clipFrame(clip, n).catch((error) => { console.warn(error); return null; }); if (f) entry = { width: f.width, height: f.height, rgba: new Uint8ClampedArray(f.rgba), ...(f.data ? { data: image.alphaMode === 'NONE' ? f.data.map((x, i) => (i % 4 === 3 ? 1 : x)) : f.data, straight: true } : {}) }; }
  entry ??= { width: image.width ?? 1, height: image.height ?? 1, rgba: new Uint8ClampedArray((image.width ?? 1) * (image.height ?? 1) * 4) };
  if (n !== null && !image.edits?.[n] && clip?.frames?.[n]) showPart(clip.frames[n], image, entry);
  cache[image.id] = { ...solid(image, entry), src, part: shownPart(image), of: image.clip, frame: n, name: image.name, version: 0 };
}

/** Decodes the document's images for shading (kept by id). */
const TURN = Symbol('turn');
export async function decodeImages(doc, cache = {}) {
  // A later document (undo, redo in quick steps) must not get the pictures of an earlier one that were still being read.
  Object.defineProperty(cache, TURN, { value: doc, configurable: true, enumerable: false });
  const passed = () => cache[TURN] !== doc;
  await loadCompositorFrames(doc);
  await loadVolumeFrames(doc);
  const decode = async (dataUrl, name = dataUrl) => {
    const element = new Image();
    element.src = dataUrl;
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const g = canvas.getContext('2d');
    g.drawImage(element, 0, 0);
    return { src: name, width: canvas.width, height: canvas.height, rgba: g.getImageData(0, 0, canvas.width, canvas.height).data };
  };
  for (const image of doc.images) {
    if (isRunning(image)) { await decodeRunning(doc, image, cache, decode); continue; }
    const held = cache[image.id]?.layers;
    const part = shownPart(image);
    if (cache[image.id]?.src !== urlName(image) || (cache[image.id].part ?? '') !== part || (cache[image.id].solid ?? false) !== (image.alphaMode === 'NONE')) { const made = await decode(image.dataUrl, urlName(image)); if (passed()) return cache; cache[image.id] = solid(image, made); if (held) cache[image.id].layers = held; }
    cache[image.id].name = image.name;
    inLight(image, image, cache[image.id]);
    if (cache[image.id].part !== part) { if (part) showPart(image, image, cache[image.id]); cache[image.id].part = part; }
    await decodeTiles(image, cache[image.id], decode);
    if (passed()) return cache;
    if (!image.layers) { delete cache[image.id].layers; continue; }
    const layers = (cache[image.id].layers ??= {});
    for (const l of image.layers) if (layers[l.id]?.src !== urlName(l)) { const made = await decode(l.dataUrl, urlName(l)); if (passed()) return cache; layers[l.id] = made; }
  }
  return cache;
}

/** A picture as a compressed PNG data URL. */
export function encodeImageData(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.rgba), image.width, image.height), 0, 0);
  return canvas.toDataURL('image/png');
}

/** What the denoiser needs to know of the first surfaces: gathered only when something reads it. */
const wantsGuide = (doc) => { const d = denoiseSettings(doc.render); return Boolean((doc.render.denoise && d.method === 'NEURAL' && d.passes !== 'NONE') || activeLayer(doc)?.usePass?.denoisingData); };

const ownsNoise = (r) => r.engine === 'PATH' || r.engine === 'GPU';
/** The picture with its lines, or with the lines as a pass of their own; `troubles` are the errors of style modules. */
function linesOn(doc, image, passes, images = {}) {
  const f = doc.render.freestyle;
  const troubles = [];
  if (!f?.enabled) return { image, passes, troubles };
  const scene = buildRenderScene(doc, { width: image.width, height: image.height, images });
  if (!f.asPass) return { image: drawFreestyle(doc, scene, image, f, { images, troubles }), passes, troubles };
  return { image, passes: { ...passes, freestyle: freestylePass(doc, scene, image, { images, troubles }) }, troubles };
}
const troubled = (troubles) => (troubles.length ? { notice: t(`Line style module — ${troubles.join('; ')}`, `선 스타일 모듈 — ${troubles.join('; ')}`) } : {});
/** A picture with nothing outside a part of it: { x0, y0, x1, y1 }, 0 to 1, y going up. */
function regionOf(image, { x0, y0, x1, y1 }) {
  const { width: w, height: high } = image;
  const out = { ...image, data: new Float32Array(image.data.length) };
  const [from, to] = [Math.round(x0 * w) * 4, Math.round(x1 * w) * 4];
  for (let y = Math.round((1 - y1) * high); y < Math.round((1 - y0) * high); y++) out.data.set(image.data.subarray(y * w * 4 + from, y * w * 4 + to), y * w * 4 + from);
  return out;
}
let viewed = null;
/** What the compositor's Viewer node showed last: { node, image }, or null. */
export const lastViewer = () => viewed;
/** Runs the compositor. What its Viewer and File Output nodes took goes into `sinks`, anew each time. */
function composite(doc, image, passes, { images, denoiser = null, sinks }) {
  Object.assign(sinks, { files: [], viewer: null });
  const out = (doc.render.compositorDevice === 'GPU' ? evalCompositorGPU : evalCompositor)(doc.compositor, image, passes, { doc, images, clipFrame: heldClipFrame, denoiser, sinks, view: doc._eye?.name });
  // Outside the viewer's region nothing is shown.
  if (sinks.viewer?.image && doc.compositorBorder) sinks.viewer = { ...sinks.viewer, image: regionOf(sinks.viewer.image, doc.compositorBorder) };
  viewed = sinks.viewer;
  return out;
}

/** The part of a picture that is rendered: the rest of it clear, or cut away. */
function partOf(doc, image, passes) {
  const box = regionPixels(doc.render, image.width, image.height);
  if (!box) return { image, passes };
  const crop = Boolean(doc.render.useCropBorder);
  return { image: regionPicture(image, box, crop), passes: regionPasses(passes, image.width, image.height, box, crop) };
}
/** From the engine's light to the finished picture. `signal` stops a denoise; `onProgress(fraction)` tells how far it is. */
async function finish(doc, linear, passes, { signal = null, onProgress = null, images = {} } = {}) {
  const r = doc.render;
  const d = denoiseSettings(r);
  const run = ({ quality = d.quality, ...request }) => denoise(request, { quality, device: d.device, threads: threadLimit, signal, onProgress });
  let image = linear;
  let warning = null;
  const sinks = {};
  if (passes) passes = { ...passes, noisy: linear };
  passes = await withShadow(doc, linear, passes, { images, signal, threads: threadLimit });
  if (ownsNoise(r) && r.denoise) {
    const helps = (name, plain) => (d.passes === 'NONE' || (name === 'normal' && d.passes !== 'ALBEDO_NORMAL') ? null : plain);
    try {
      if (d.method === 'NEURAL') image = await run({ color: linear, albedo: helps('albedo', passes?.denoisingAlbedo ?? passes?.albedo), normal: helps('normal', passes?.denoisingNormal ?? (passes?.normal && plainNormals(passes.normal))), hdr: true, prefilter: d.prefilter });
      else image = denoiseImage(image, 1, 0.35);
    } catch (error) {
      // A finished render is not thrown away because its denoiser failed.
      if (error.cancelled) throw error;
      warning = error.message;
      image = denoiseImage(linear, 1, 0.35);
    }
  }
  // The drawings with effects, each a picture of its own.
  image = await withDrawings(doc, image, async (d) => { const job = tracePart(d, images); signal?.addEventListener('abort', job.cancel); return (await job.promise).raw.image; });
  const lined = linesOn(doc, image, passes, images);
  ({ image, passes } = partOf(doc, lined.image, lined.passes));
  const raw = { image, passes };
  if (doc.compositorEnabled && doc.compositor) image = await settleDenoise((denoiser) => composite(doc, image, passes, { images, denoiser, sinks }), run);
  return { ...shown(doc, image, passes), ...sinks, raw, warning, ...troubled(lined.troubles) };
}

/** The same at once, for the real-time engine without passes of its own: nothing in it waits for the denoiser. */
function finishAtOnce(doc, linear, plain, { images = {} } = {}) {
  const lined = linesOn(doc, linear, withShadowNow(doc, linear, plain, images), images);
  const { troubles } = lined;
  let { image, passes } = partOf(doc, lined.image, lined.passes);
  const sinks = {};
  const raw = { image, passes };
  if (doc.compositorEnabled && doc.compositor) image = composite(doc, image, passes, { images, sinks });
  return { ...shown(doc, image, passes), ...sinks, raw, ...troubled(troubles) };
}

/** The compositor once more over what was rendered before, or over the picture given: the new result. */
export async function recomposite(doc, result, images = {}) {
  if (result.views) {
    const known = renderedViews(doc);
    const views = [];
    for (const v of result.views) { const view = known.find((x) => x?.name === v.name); views.push({ ...v, result: view && v.result.raw ? await recomposite(viewDocument(doc, view), v.result, images) : v.result }); }
    return joinViews(doc, views);
  }
  const d = denoiseSettings(doc.render);
  const run = ({ quality = d.quality, ...request }) => denoise(request, { quality, device: d.device, threads: threadLimit });
  const { image, passes } = result.raw;
  const sinks = {};
  const out = doc.compositorEnabled && doc.compositor ? await settleDenoise((denoiser) => composite(doc, image, passes, { images, denoiser, sinks }), run) : image;
  return { ...result, ...shown(doc, out, passes), ...sinks, raw: result.raw };
}

/** What the way from light to what is seen hangs on. */
export const lookKey = ({ render: r }) => JSON.stringify([r.exposure, r.gamma, r.viewTransform, r.viewCurves?.use ? r.viewCurves : 0, r.whiteBalance?.use ? r.whiteBalance : 0]);
/** Shows a finished render through the settings of now. */
export function relook(doc, result) {
  if (!result?.linear || result.look === undefined || result.look === lookKey(doc)) return result;
  return Object.assign(result, { display: toDisplay(result.linear, doc.render), look: lookKey(doc) });
}
function shown(doc, image, passes) {
  const r = doc.render;
  const display = toDisplay(image, { exposure: r.exposure, gamma: r.gamma, viewTransform: r.viewTransform, viewCurves: r.viewCurves, whiteBalance: r.whiteBalance });
  return { width: image.width, height: image.height, linear: image, display, passes, look: lookKey(doc) };
}

let threadLimit = 0;
/** How many workers the path tracer may use; 0 means one per spare CPU. */
export const setRenderThreads = (n) => { threadLimit = Math.max(0, Math.round(Number(n) || 0)); };
/** Path tracing with one worker per spare CPU. `onProgress(fraction, partial)` as rows come in. Returns { promise, cancel }. */
export const renderPath = (doc, images, options = {}) => renderParts(doc, images, tracePart, options);

/** Everything a render draws, one after the other: { promise, cancel }. `draw`: the engine's way to one view layer of one view. */
function renderParts(doc, images, draw, { onProgress, ...options } = {}) {
  const plan = renderPlan(doc);
  if (isPlain(plan)) return draw(plan[0].layers[0], images, { onProgress, ...options });
  const abort = new AbortController();
  const count = plan.reduce((sum, v) => sum + v.layers.length, 0);
  let [done, running, cancelled] = [0, null, false];
  const promise = (async () => {
    const views = [];
    for (const { view, doc: seen, layers } of plan) {
      const results = [];
      for (const part of layers) {
        if (cancelled) throw Object.assign(new Error('Cancelled'), { cancelled: true });
        running = engineOf(part, draw)(layers.length > 1 ? partDocument(part) : part, images, { ...options, onProgress: (f, partial) => onProgress?.((done + f) / count, partial) });
        results.push(await running.promise);
        done++;
      }
      views.push({ name: view?.name, suffix: view?.suffix, result: layers.length > 1 ? await ending(seen, layers, results, { images, signal: abort.signal }) : results[0] });
    }
    return plan[0].view ? joinViews(doc, views) : views[0].result;
  })();
  return { promise, cancel: () => { cancelled = true; abort.abort(); running?.cancel(); } };
}
/** Another scene is drawn by the engine of its own. */
const engineOf = (part, draw) => (!part._part ? draw : part.render.engine === 'REALTIME' ? paintPart : tracePart);
/** View layers put together by the compositor. */
async function ending(doc, layers, results, { images, signal }) {
  const joined = joinLayers(layers, results);
  const sinks = {};
  const d = denoiseSettings(doc.render);
  const run = ({ quality = d.quality, ...request }) => denoise(request, { quality, device: d.device, threads: threadLimit, signal });
  const image = doc.compositorEnabled && doc.compositor ? await settleDenoise((denoiser) => composite(doc, joined.image, joined.passes, { images, denoiser, sinks }), run) : joined.image;
  return withWords({ ...shown(doc, image, joined.passes), ...sinks, raw: joined }, results);
}
function endingAtOnce(doc, layers, results, { images }) {
  const joined = joinLayers(layers, results);
  const sinks = {};
  const image = doc.compositorEnabled && doc.compositor ? composite(doc, joined.image, joined.passes, { images, sinks }) : joined.image;
  return withWords({ ...shown(doc, image, joined.passes), ...sinks, raw: joined }, results);
}
const withWords = (result, parts) => { for (const key of ['notice', 'warning']) { const said = [...new Set(parts.map((p) => p[key]).filter(Boolean))]; if (said.length) result[key] = said.join('\n'); } return result; };

function tracePart(doc, images, { onProgress, engine = doc.render.engine } = {}) {
  doc = withoutDrawings(doc);
  const beyond = engine === 'GPU' ? beyondTheCard(doc) : null;
  if (beyond) {
    const job = tracePart(doc, images, { onProgress, engine: 'PATH' });
    const notice = t(`The CPU rendered this scene, as the graphics card does not know ${beyond[0]} yet.`, `그래픽 카드 엔진이 아직 ${beyond[1]}을(를) 지원하지 않아 CPU로 렌더했습니다.`);
    return { ...job, promise: job.promise.then((result) => ({ ...result, notice: [notice, result.notice].filter(Boolean).join('\n') })) };
  }
  if (engine === 'GPU') {
    const abort = new AbortController();
    const job = renderPathGPU(doc, images, { onProgress, guide: wantsGuide(doc) });
    let instead = null;
    let cancelled = false;
    const promise = job.promise.then((image) => finish(doc, image, image.passes ?? null, { images, signal: abort.signal, onProgress: (f) => onProgress?.(f, { denoising: true }) }), async (error) => {
      // What the card has no way to draw the same is drawn by the CPU, and the result says so.
      if (!error.unsupported || cancelled) throw error;
      instead = tracePart(doc, images, { onProgress, engine: 'PATH' });
      const result = await instead.promise;
      const why = t(`The graphics card cannot render this scene, so the CPU did: ${error.message}`, `그래픽 카드로 이 장면을 렌더할 수 없어 CPU로 렌더했습니다: ${error.message}`);
      return { ...result, notice: [why, result.notice].filter(Boolean).join('\n') };
    });
    return { promise, cancel: () => { cancelled = true; job.cancel(); abort.abort(); instead?.cancel(); } };
  }
  const scene = movingScene(doc, { images });
  scene.images = images;
  if (activeLayer(doc)?.usePass?.vector) addMotion(doc, scene, { images });
  const { width, height } = scene;
  const samples = scene.settings.samples;
  const data = new Float32Array(width * height * 4);
  const depth = { width, height, data: new Float32Array(width * height * 4) };
  const normal = { width, height, data: new Float32Array(width * height * 4) };
  // The other passes: where each pixel is, its texture place, plain colour and glow, and its material's number.
  const more = Object.fromEntries(['position', 'uv', 'albedo', 'emission', 'materialIndex', 'objectIndex', 'shadow', 'vector'].map((name) => [name, { width, height, data: new Float32Array(width * height * 4) }]));
  const named = Object.fromEntries((scene.aovs ?? []).map((name) => [name, { width, height, data: new Float32Array(width * height * 4) }]));
  // Light passes, light groups and cryptomatte, gathered row by row.
  const light = lightPassBuffers(scene, width * height);
  const guide = wantsGuide(doc) ? { denoisingAlbedo: { width, height, data: new Float32Array(width * height * 4) }, denoisingNormal: { width, height, data: new Float32Array(width * height * 4) } } : null;
  const abort = new AbortController();
  const count = doc.render.threads || threadLimit || Math.max(1, Math.min(16, (navigator.hardwareConcurrency || 4) - 1));
  const workers = [];
  let cancelled = false;
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  const [left, top, right, bottom] = regionPixels(doc.render, width, height) ?? [0, 0, width, height];
  let next = top;
  let done = 0;
  const preview = new Uint8ClampedArray(width * height * 4);
  const stop = () => { for (const w of workers) w.terminate(); workers.length = 0; };
  const feed = (worker) => {
    if (cancelled || next >= bottom) return;
    worker.postMessage({ type: 'row', y: next++, x0: left, x1: right });
  };
  for (let i = 0; i < count; i++) {
    const worker = new Worker(new URL('../platform/render-worker.js', import.meta.url), { type: 'module' });
    workers.push(worker);
    worker.onerror = (e) => { stop(); settle.reject(new Error(e.message || 'The render worker failed')); };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'ready') { feed(worker); return; }
      const offset = m.y * width * 4;
      for (let k = 0; k < m.data.length; k++) data[offset + k] = m.data[k] / samples;
      if (m.light) for (const key of Object.keys(light)) light[key].set(m.light[key], (m.light[key].length / width) * m.y * width);
      for (let x = 0; x < width; x++) {
        const p = (m.y * width + x) * 4;
        depth.data.fill(m.depth[x], p, p + 3);
        depth.data[p + 3] = 1;
        normal.data[p] = m.normal[x * 3] * 0.5 + 0.5;
        normal.data[p + 1] = m.normal[x * 3 + 1] * 0.5 + 0.5;
        normal.data[p + 2] = m.normal[x * 3 + 2] * 0.5 + 0.5;
        normal.data[p + 3] = 1;
        if (m.guide) for (const [name, rows] of [['denoisingAlbedo', m.guide.albedo], ['denoisingNormal', m.guide.normal]]) {
          for (let k = 0; k < 3; k++) guide[name].data[p + k] = rows[x * 3 + k] / samples;
          guide[name].data[p + 3] = 1;
        }
        if (m.extra) {
          for (const [name, n] of [['position', 3], ['uv', 2], ['albedo', 3], ['emission', 3]]) {
            for (let k = 0; k < n; k++) more[name].data[p + k] = m.extra[name][x * n + k];
            more[name].data[p + 3] = 1;
          }
          more.materialIndex.data.fill(m.extra.materialIndex[x], p, p + 3);
          more.materialIndex.data[p + 3] = 1;
          more.objectIndex.data.fill(m.extra.objectIndex?.[x] ?? 0, p, p + 3);
          more.objectIndex.data[p + 3] = 1;
          more.shadow.data.fill(m.extra.shadow[x], p, p + 3);
          more.shadow.data[p + 3] = 1;
          // Four numbers: how far it came since the last frame, and how far it goes by the next.
          more.vector.data.set(m.extra.vector.subarray(x * 4, x * 4 + 4), p);
          Object.values(named).forEach((image, k, all) => { image.data.set(m.extra.named.subarray((x * all.length + k) * 3, (x * all.length + k) * 3 + 3), p); image.data[p + 3] = 1; });
        }
      }
      preview.set(toDisplay({ width, height: 1, data: data.subarray(offset, offset + width * 4) }, { exposure: scene.settings.exposure, gamma: scene.settings.gamma, viewTransform: scene.settings.viewTransform, viewCurves: scene.settings.viewCurves, whiteBalance: scene.settings.whiteBalance }), offset);
      done++;
      onProgress?.(done / (bottom - top), { width, height, display: preview });
      if (done === bottom - top) {
        stop();
        const lit = lightPassImages(scene, light, samples);
        settle.resolve(finish(doc, { width, height, data }, { depth, normal, ...more, ...guide, aovs: named, light: lit, lightGroups: lit.lightGroups, cryptoManifest: lit.cryptoManifest }, { images, signal: abort.signal, onProgress: (f) => onProgress?.(f, { denoising: true }) }));
      } else feed(worker);
    };
    worker.postMessage({ type: 'init', scene, guide: Boolean(guide) });
  }
  return { promise, cancel: () => { cancelled = true; abort.abort(); stop(); settle.reject(Object.assign(new Error('Cancelled'), { cancelled: true })); } };
}

/** A real-time frame that does not keep the window waiting: { promise, cancel }, as renderPath. */
export const startRealtime = (doc, images, options = {}) => renderParts(doc, images, paintPart, options);
function paintPart(doc, images, { onProgress } = {}) {
  const work = realtimeSteps(doc, images);
  let cancelled = false;
  const promise = (async () => {
    for (;;) {
      const until = performance.now() + 30;
      let step;
      do step = work.next(); while (!step.done && performance.now() < until);
      if (step.done) return step.value;
      onProgress?.(Math.min(1, Number(step.value) || 0));
      await new Promise((resolve) => setTimeout(resolve));
      if (cancelled) { work.return(); throw Object.assign(new Error('Cancelled'), { cancelled: true }); }
    }
  })();
  return { promise, cancel: () => { cancelled = true; } };
}

/** A real-time frame through three.js at the render size, with the scene's own lights and shadows. */
export function renderRealtime(doc, images) {
  const draw = (part) => finishNow(realtimeSteps(part, images, finishAtOnce));
  const plan = renderPlan(doc);
  if (isPlain(plan)) return draw(plan[0].layers[0]);
  const views = plan.map(({ view, doc: seen, layers }) => { const results = layers.map((l) => draw(layers.length > 1 ? partDocument(l) : l)); return { name: view?.name, suffix: view?.suffix, result: layers.length > 1 ? endingAtOnce(seen, layers, results, { images }) : results[0] }; });
  return plan[0].view ? joinViews(doc, views) : views[0].result;
}

/**
 * A real-time picture while the shutter is open: `draw(document, share)` at each of its steps, and the mean of them. One picture when motion is not blurred.
 * `share`: which of the samples a step draws.
 */
function* momentsOf(doc, draw) {
  const motion = motionOf(doc);
  if (!motion) return yield* draw(doc, {});
  const steps = Math.max(1, Math.min(128, Math.round(doc.render.motionBlur.steps ?? 8)));
  const table = motion.open ? shutterTable(motion.open) : null;
  const copy = copyOf(doc);
  const caches = copy.objects.map((o) => o.cache);
  const samples = Math.max(1, Math.ceil(realtimeSettings(doc).samples / steps));
  let mean = null;
  for (let i = 0; i < steps; i++) {
    const work = draw(goTo(copy, caches, frameAt(doc, motion, momentOf({ table, rolling: null }, (i + 0.5) / steps, 0))), { samples, first: i * samples, of: steps * samples });
    let step = work.next();
    for (; !step.done; step = work.next()) yield (i + Math.min(0.99, Number(step.value) || 0)) / steps;
    const { width, height, data } = step.value;
    mean ??= { width, height, data: new Float32Array(data.length) };
    for (let k = 0; k < data.length; k++) mean.data[k] += data[k] / steps;
    yield (i + 1) / steps;
  }
  return mean;
}

function* realtimeSteps(doc, images, ending = finish) {
  const r = doc.render;
  const width = Math.max(1, Math.round((r.width * r.percent) / 100));
  const height = Math.max(1, Math.round((r.height * r.percent) / 100));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: true });
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.debug.checkShaderErrors = false;
  const sync = new SceneSync();
  if (realtimeWanted(doc, { rendering: true }) || motionOf(doc)) {
    sync.realtime = new RealtimeRenderer(renderer);
    sync.apart = true;
    try {
      const linear = yield* momentsOf(doc, function* (now, share) {
        sync.sync(now, { shading: 'RENDERED', selection: false, images, renderMode: true });
        sync.syncLights(now, true);
        const eye = renderCamera(now, width, height);
        const light = yield* sync.realtime.picturing(now, sync, eye, { width, height, images, transparent: r.filmTransparent, ...share });
        return drawingsOver(renderer, sync, now, eye, light);
      });
      return ending(doc, linear, null, { images });
    } finally {
      sync.realtime.dispose();
      sync.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    }
  }
  sync.apart = true;
  sync.sync(doc, { shading: 'RENDERED', selection: false, images, renderMode: true });
  sync.syncLights(doc, true);
  const c = doc.world.color;
  if (!r.filmTransparent) sync.scene.background = new THREE.Color(c[0] * doc.world.strength, c[1] * doc.world.strength, c[2] * doc.world.strength);
  const camera = renderCamera(doc, width, height);
  renderer.render(sync.scene, camera);
  // Read back the linear colour.
  const gl = renderer.getContext();
  const raw = new Uint8Array(width * height * 4);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [from, to] = [((height - 1 - y) * width + x) * 4, (y * width + x) * 4];
      for (let k = 0; k < 4; k++) data[to + k] = raw[from + k] / 255;
    }
  }
  const light = drawingsOver(renderer, sync, doc, camera, { width, height, data });
  sync.dispose();
  renderer.dispose();
  renderer.forceContextLoss?.();
  return ending(doc, light, null, { images });
}

/** Every frame of the range, one after the other; each result goes to `onFrame`. */
export async function renderSequence(doc, images, { onFrame, onProgress, isCancelled }) {
  const { frameStart, frameEnd, frameStep } = doc;
  const saved = doc.frame;
  try {
    const frames = [];
    for (let f = frameStart; f <= frameEnd; f += Math.max(1, frameStep)) frames.push(f);
    for (const [index, frame] of frames.entries()) {
      if (isCancelled()) return false;
      setFrame(doc, frame);
      await loadCompositorFrames(doc);
      await loadVolumeFrames(doc);
      if (doc.images.some(isRunning)) await decodeImages(doc, images);
      const result = doc.render.engine === 'REALTIME' ? await startRealtime(doc, images).promise : await renderPath(doc, images).promise;
      await onFrame(frame, result);
      onProgress?.((index + 1) / frames.length, frame);
    }
    return true;
  } finally {
    setFrame(doc, saved);
  }
}

/** A render result as a PNG blob (Korean-safe: no file name handling here). */
/** The finished picture on a canvas of its own size. */
export function resultToCanvas(result) {
  const canvas = document.createElement('canvas');
  canvas.width = result.width;
  canvas.height = result.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(result.display), result.width, result.height), 0, 0);
  return canvas;
}

export function resultToPng(result) {
  const canvas = document.createElement('canvas');
  canvas.width = result.width;
  canvas.height = result.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(result.display), result.width, result.height), 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}
