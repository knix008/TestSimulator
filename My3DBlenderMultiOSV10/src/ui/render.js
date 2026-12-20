// Turning the scene into an image: the path tracer across workers, or the real-time renderer on the GPU; then denoise,
// compositor and display. Row by row, so the Image Editor fills in as it goes and Cancel takes effect at once.
import * as THREE from 'three';
import { getObject, setFrame, worldMatrix } from '../core/doc.js';
import { evalCompositor } from '../core/nodes.js';
import { denoiseSettings, plainNormals, settleDenoise } from '../core/nodes-denoise.js';
import { buildRenderScene, denoiseImage, lightPassBuffers, lightPassImages, toDisplay } from '../core/pathtracer.js';
import { addMotion } from '../core/motion.js';
import { SceneSync } from './sync.js';
import { drawFreestyle } from '../core/freestyle.js';
import { renderPathGPU } from './gpupath.js';
import { heldClipFrame, loadCompositorFrames } from './clipframes.js';
import { evalCompositorGPU } from './gpucomp.js';
import { RealtimeRenderer, realtimeWanted, renderCamera } from './realtime.js';
import { finishNow } from './realtime-nodes.js';
import { denoise } from '../platform/denoiser.js';
import { loadVolumeFrames } from '../platform/volumes.js';

/** Decodes the document's images for shading (kept by id). */
export async function decodeImages(doc, cache = {}) {
  await loadCompositorFrames(doc);
  await loadVolumeFrames(doc);
  const decode = async (dataUrl) => {
    const element = new Image();
    element.src = dataUrl;
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const g = canvas.getContext('2d');
    g.drawImage(element, 0, 0);
    return { src: dataUrl, width: canvas.width, height: canvas.height, rgba: g.getImageData(0, 0, canvas.width, canvas.height).data };
  };
  for (const image of doc.images) {
    const held = cache[image.id]?.layers;
    if (cache[image.id]?.src !== image.dataUrl) { cache[image.id] = await decode(image.dataUrl); if (held) cache[image.id].layers = held; }
    cache[image.id].name = image.name;
    if (!image.layers) { delete cache[image.id].layers; continue; }
    const layers = (cache[image.id].layers ??= {});
    for (const l of image.layers) if (layers[l.id]?.src !== l.dataUrl) layers[l.id] = await decode(l.dataUrl);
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
const wantsGuide = (doc) => { const d = denoiseSettings(doc.render); return Boolean((doc.render.denoise && d.method === 'NEURAL' && d.passes !== 'NONE') || doc.viewLayers?.[0]?.usePass?.denoisingData); };

const ownsNoise = (r) => r.engine === 'PATH' || r.engine === 'GPU';
const linesOn = (doc, image) => (doc.render.freestyle?.enabled ? drawFreestyle(doc, buildRenderScene(doc, { width: image.width, height: image.height }), image) : image);
const composite = (doc, image, passes, denoiser = null) => (doc.render.compositorDevice === 'GPU' ? evalCompositorGPU : evalCompositor)(doc.compositor, image, passes, { doc, clipFrame: heldClipFrame, denoiser });

/** From the engine's light to the finished picture. `signal` stops a denoise; `onProgress(fraction)` tells how far it is. */
async function finish(doc, linear, passes, { signal = null, onProgress = null } = {}) {
  const r = doc.render;
  const d = denoiseSettings(r);
  const run = ({ quality = d.quality, ...request }) => denoise(request, { quality, device: d.device, threads: threadLimit, signal, onProgress });
  let image = linear;
  let warning = null;
  if (passes) passes = { ...passes, noisy: linear };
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
  image = linesOn(doc, image);
  if (doc.compositorEnabled && doc.compositor) image = await settleDenoise((denoiser) => composite(doc, image, passes, denoiser), run);
  return { ...shown(doc, image, passes), warning };
}

/** The same at once, for the real-time engine without passes of its own: nothing in it waits for the denoiser. */
function finishAtOnce(doc, linear, passes) {
  let image = linesOn(doc, linear);
  if (doc.compositorEnabled && doc.compositor) image = composite(doc, image, passes);
  return shown(doc, image, passes);
}

function shown(doc, image, passes) {
  const r = doc.render;
  const display = toDisplay(image, { exposure: r.exposure, gamma: r.gamma, viewTransform: r.viewTransform });
  return { width: image.width, height: image.height, linear: image, display, passes };
}

/** Path tracing with one worker per spare CPU. `onRow(fraction, partial)` as rows come in. Returns { promise, cancel }. */
let threadLimit = 0;
/** How many workers the path tracer may use; 0 means one per spare CPU. */
export const setRenderThreads = (n) => { threadLimit = Math.max(0, Math.round(Number(n) || 0)); };
export function renderPath(doc, images, { onProgress } = {}) {
  if (doc.render.engine === 'GPU') {
    const abort = new AbortController();
    const job = renderPathGPU(doc, images, { onProgress: (fraction) => onProgress?.(fraction, { width: 1, height: 1, display: new Uint8ClampedArray(4) }) });
    return { promise: job.promise.then((image) => finish(doc, image, image.passes ?? null, { signal: abort.signal, onProgress: (f) => onProgress?.(f, { denoising: true }) })), cancel: () => { job.cancel(); abort.abort(); } };
  }
  const scene = buildRenderScene(doc, { images });
  scene.images = images;
  if (doc.viewLayers?.[0]?.usePass?.vector) addMotion(doc, scene, { images });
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
  const count = threadLimit || Math.max(1, Math.min(16, (navigator.hardwareConcurrency || 4) - 1));
  const workers = [];
  let cancelled = false;
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  let next = 0;
  let done = 0;
  const preview = new Uint8ClampedArray(width * height * 4);
  const stop = () => { for (const w of workers) w.terminate(); workers.length = 0; };
  const feed = (worker) => {
    if (cancelled || next >= height) return;
    worker.postMessage({ type: 'row', y: next++ });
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
      preview.set(toDisplay({ width, height: 1, data: data.subarray(offset, offset + width * 4) }, { exposure: scene.settings.exposure, gamma: scene.settings.gamma, viewTransform: scene.settings.viewTransform }), offset);
      done++;
      onProgress?.(done / height, { width, height, display: preview });
      if (done === height) {
        stop();
        const lit = lightPassImages(scene, light, samples);
        settle.resolve(finish(doc, { width, height, data }, { depth, normal, ...more, ...guide, aovs: named, light: lit, lightGroups: lit.lightGroups, cryptoManifest: lit.cryptoManifest }, { signal: abort.signal, onProgress: (f) => onProgress?.(f, { denoising: true }) }));
      } else feed(worker);
    };
    worker.postMessage({ type: 'init', scene, guide: Boolean(guide) });
  }
  return { promise, cancel: () => { cancelled = true; abort.abort(); stop(); settle.reject(Object.assign(new Error('Cancelled'), { cancelled: true })); } };
}

/** A real-time frame that does not keep the window waiting: { promise, cancel }, as renderPath. */
export function startRealtime(doc, images, { onProgress } = {}) {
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
export const renderRealtime = (doc, images) => finishNow(realtimeSteps(doc, images, finishAtOnce));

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
  if (realtimeWanted(doc, { rendering: true })) {
    sync.realtime = new RealtimeRenderer(renderer);
    try {
      sync.sync(doc, { shading: 'RENDERED', selection: false, images, renderMode: true });
      sync.syncLights(doc, true);
      const linear = yield* sync.realtime.picturing(doc, sync, renderCamera(doc, width, height), { width, height, images, transparent: r.filmTransparent });
      return ending(doc, linear, null);
    } finally {
      sync.realtime.dispose();
      sync.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
    }
  }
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
  sync.dispose();
  renderer.dispose();
  renderer.forceContextLoss?.();
  return ending(doc, { width, height, data }, null);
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
