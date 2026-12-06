// The Render workbench's result tab and render jobs. A render project opens in the middle of the window like a
// spreadsheet: a bar (render, quick preview, stop, save, copy, print, turntable), the progress (samples, time) and
// the picture. One renderer of each kind is shared by every project:
//   path tracer   view/pt/pathtracer.js — progressive, tiles drawn a few per animation frame (the window stays
//                 responsive); unbiased light transport with glass, glossy reflections, soft shadows, a denoiser
//   preview       view/render-preview.js — rasterised PBR with shadow maps, for low-end GPUs and the software renderer
// A render keeps going when the tab is left; coming back shows it again. Saving goes through the app's save path
// (PNG, JPEG, WEBP), copying through the clipboard, printing through the app's own print window.
import * as THREE from 'three';
import { PathTracer } from '../view/pt/pathtracer.js';
import { parseHdr, writeHdr } from '../view/pt/env.js';
import { normalizeRenderSettings } from '../view/render.js';
import { PreviewRenderer } from '../view/render-preview.js';
import { faceFrames, projectionUvs } from '../view/pt/projection.js';
import { Scene as ViewScene } from '../view/scene.js';
import { collectScene, projectEnvironment, tracerLightList, boxCentre, turntableCamera, downsampleMap, mapFromRgba, mapFromFloat, envIrradianceUp } from '../wb/render-lib.js';
import { makeZip } from '../cad/vault-zip.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';

const CSS = `
.rv-view { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; background: var(--bg); color: var(--text); font-size: 13px; }
.rv-bar { display: flex; align-items: center; gap: 4px; padding: 4px 8px; background: var(--panel); border-bottom: 1px solid var(--border); flex: none; min-height: 34px; box-sizing: border-box; flex-wrap: wrap; }
.rv-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; margin-right: 8px; white-space: nowrap; }
.rv-title .icon, .rv-btn .icon { width: 18px; height: 18px; }
.rv-btn { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border: 1px solid transparent; border-radius: 5px; background: transparent; color: inherit; cursor: pointer; white-space: nowrap; font: inherit; }
.rv-btn:hover:not(:disabled) { background: var(--hover); border-color: var(--border); }
.rv-btn:disabled { opacity: 0.45; cursor: default; }
.rv-sep { width: 1px; height: 20px; background: var(--border); margin: 0 4px; }
.rv-grow { flex: 1; }
.rv-status { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.rv-progress { height: 3px; background: var(--border); flex: none; }
.rv-progress > div { height: 100%; width: 0; background: var(--accent); transition: width 0.2s; }
.rv-stage { flex: 1; min-height: 0; position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center;
  background-color: var(--surface); background-image: linear-gradient(45deg, rgba(128,128,128,.12) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.12) 75%), linear-gradient(45deg, rgba(128,128,128,.12) 25%, transparent 25%, transparent 75%, rgba(128,128,128,.12) 75%);
  background-size: 20px 20px; background-position: 0 0, 10px 10px; }
.rv-stage canvas { display: block; box-shadow: 0 2px 14px rgba(0,0,0,.35); image-rendering: auto; }
.rv-empty { color: var(--muted); text-align: center; padding: 20px; max-width: 460px; line-height: 1.6; }
.rv-empty .icon { width: 40px; height: 40px; display: block; margin: 0 auto 10px; }
`;
let styled = false;
function addStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const el = document.createElement('style');
  el.dataset.renderView = '';
  el.textContent = CSS;
  document.head.append(el);
}

const tr = (app, ko, en) => (app?.lang?.() === 'ko' ? ko : en);

// ───────────────────────── engine (shared renderers) and the current job

const engine = { tracer: null, preview: null, tracerError: null };
/** The current job: { doc, name, mode, renderer, status, count, total, ms, width, height, error }. */
let job = null;
let view = null;
const tess = new ViewScene(null);
const geometryCache = new WeakMap();
const envCache = new Map();

/** The current render job (tests, the commands' enabled state). */
export const currentJob = () => job;
/** The project of the open render tab, or null. */
export const openProject = () => view?.name ?? null;
export const isRendering = () => Boolean(job && (job.status === 'rendering' || job.status === 'preparing'));

function geometryOf(t) {
  let g = geometryCache.get(t);
  if (g) return g;
  g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(Float32Array.from(t.mesh.vertices), 3));
  if (t.mesh.normals?.length) g.setAttribute('normal', new THREE.Float32BufferAttribute(Float32Array.from(t.mesh.normals), 3));
  else g.computeVertexNormals();
  const tri = t.mesh.triangles;
  g.setIndex(new THREE.BufferAttribute(tri instanceof Uint32Array ? tri : Uint32Array.from(tri), 1));
  geometryCache.set(t, g);
  return g;
}

/**
 * The texture coordinates of a body for its look's projection (projection.js), or null (no pattern or picture,
 * triplanar, or no triangle got coordinates). Kept per tessellation and projection.
 */
const uvCache = new WeakMap();
function uvOf(b) {
  const a = b.look;
  if (!a || !a.texture || a.texture === 'none' || (a.mapping ?? 'uv') === 'triplanar') return null;
  let m = uvCache.get(b.tess);
  if (!m) uvCache.set(b.tess, (m = new Map()));
  if (!m.has(a.mapping)) {
    const r = projectionUvs(b.tess.mesh, a.mapping, { frames: a.mapping === 'uv' ? faceFrames(b.shape) : [], faceIndex: b.tess.faceIndex });
    m.set(a.mapping, r.any ? r : null);
  }
  return m.get(a.mapping);
}

/** The decoded picture of a texture (a data URL), for the quick preview; null when it can not be decoded. */
const pictureCache = new Map();
async function pictureOf(url) {
  if (typeof url !== 'string' || !url.startsWith('data:image/') || typeof Image === 'undefined') return null;
  const key = `${url.length}:${url.slice(-48)}`;
  if (!pictureCache.has(key)) {
    if (pictureCache.size > 16) pictureCache.clear();
    const img = new Image();
    img.src = url;
    pictureCache.set(key, img.decode().then(() => img, () => null));
  }
  return pictureCache.get(key);
}

/** A camera spec ({ position, target, up, ortho, fov, orthoHeight, focus, fNumber }) of the app's current 3D view. */
export function viewCameraSpec(app) {
  const vp = app.viewport;
  if (!vp) return { position: [300, -300, 220], target: [0, 0, 0], up: [0, 0, 1], ortho: false, fov: 35, orthoHeight: 200, focus: 0, fNumber: 0 };
  const cam = vp.camera;
  cam.updateMatrixWorld?.();
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion).normalize();
  return {
    position: cam.position.toArray(), target: vp.target.toArray(), up: up.toArray(), ortho: Boolean(cam.isOrthographicCamera),
    fov: cam.fov ?? 35, orthoHeight: cam.isOrthographicCamera ? (cam.top - cam.bottom) / (cam.zoom || 1) : 200, focus: 0, fNumber: 0,
  };
}

/** A three camera of a camera spec with the picture's aspect. */
function threeCamera(spec, aspect) {
  let cam;
  if (spec.ortho) { const h = spec.orthoHeight / 2; cam = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, -1e7, 1e7); }
  else cam = new THREE.PerspectiveCamera(spec.fov, aspect, 0.1, 1e7);
  cam.position.fromArray(spec.position);
  cam.up.fromArray(spec.up);
  cam.lookAt(new THREE.Vector3().fromArray(spec.target));
  cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  return cam;
}

/** The environment picture of a project (decoded once): its map or null. */
function projectImage(obj) {
  const data = obj?.props?.EnvironmentData;
  if (obj?.props?.Background !== 'image' || typeof data !== 'string' || !data) return null;
  const key = `${data.length}:${data.slice(-48)}`;
  if (!envCache.has(key)) {
    try {
      const bin = atob(data); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      envCache.set(key, { ...parseHdr(bytes.buffer), key });
    } catch { envCache.set(key, null); }
  }
  return envCache.get(key);
}

/** Everything a render needs, from the document: bodies, camera, environment, lights, settings. */
export function renderInput(app, name, { cameraSpec = null, samples = null } = {}) {
  const doc = app.doc();
  const scene = collectScene(doc, name, { tessOf: (r) => tess.bodyOf(r) });
  const s = scene.settings;
  const camSpec = cameraSpec ?? scene.camera ?? viewCameraSpec(app);
  const env = projectEnvironment(doc.get(name).props, { image: projectImage(doc.get(name)) });
  const box = new THREE.Box3(new THREE.Vector3(...scene.box.min), new THREE.Vector3(...scene.box.max));
  return { doc, scene, settings: { ...s, samples: samples ?? s.samples }, camSpec, env, box };
}

function attach(canvas) { view?.showCanvas(canvas); }

async function getTracer() {
  if (engine.tracer) return engine.tracer;
  if (engine.tracerError) throw engine.tracerError;
  try { engine.tracer = new PathTracer(); } catch (error) { engine.tracerError = error; throw error; }
  return engine.tracer;
}
function getPreview() { engine.preview ??= new PreviewRenderer(); return engine.preview; }

/** Prepares a renderer for an input (no drawing yet): returns the renderer. */
async function prepare(app, input, mode, onPhase) {
  const { scene, settings: s, camSpec, env, box } = input;
  const bodies = scene.bodies.map((b) => ({ geometry: geometryOf(b.tess), matrix: new THREE.Matrix4(), appearance: b.look, look: b.look, uv: uvOf(b) }));
  const aspect = s.width / s.height;
  const camera = threeCamera(camSpec, aspect);
  const target = new THREE.Vector3().fromArray(camSpec.target);
  const rotation = (s.envRotation * Math.PI) / 180;
  const sun = env.sun ? { ...env.sun, dir: rotateZ(env.sun.dir, rotation) } : null;
  if (mode === 'pathTracer') {
    const pt = await getTracer();
    const rs = normalizeRenderSettings({
      samples: s.samples, bounces: s.bounces, ground: s.ground, background: 'env', reflections: true, floorReflect: s.groundReflection, floorRoughness: 0.35,
      projection: 'view', dof: camSpec.fNumber > 0 && !camSpec.ortho, fStop: camSpec.fNumber || 2.8, focus: camSpec.focus, sunIntensity: 0, envIntensity: 1,
      envRotation: s.envRotation, exposure: s.exposure, denoise: s.denoise, sceneLights: false, tone: 'aces',
    });
    rs.size = { width: s.width, height: s.height };
    const custom = { ...env.map, key: env.key };
    const res = await pt.setup({
      bodies, camera, target, box, preset: { floor: env.floor, exposure: 1, sun: { az: 0, el: 45, color: '#ffffff', intensity: 0, radius: 1 } }, settings: rs, custom,
      onPhase, lightList: (envUp) => tracerLightList(scene.lights, { sun, envUp }),
    });
    if (!res) return null;
    return pt;
  }
  // The preview draws picture textures itself (same projection as the path tracer): decode them first.
  for (const b of bodies) if (b.look?.texture === 'image') b.picture = await pictureOf(b.look.image);
  const pv = getPreview();
  pv.setup({
    bodies, camera, target, box, lights: scene.lights,
    environment: { map: env.map, sun, rotation, irradianceUp: envIrradianceUp(env.map.data, env.map.width, env.map.height) },
    settings: { width: s.width, height: s.height, samples: Math.min(s.samples, 256), exposure: s.exposure, ground: s.ground, groundColor: env.floor, dof: camSpec.fNumber > 0, fStop: camSpec.fNumber, focus: camSpec.focus },
  });
  return pv;
}
/** A direction turned about Z by `a` radians (the environment's rotation also turns the sky's sun). */
const rotateZ = (d, a) => [d[0] * Math.cos(a) - d[1] * Math.sin(a), d[0] * Math.sin(a) + d[1] * Math.cos(a), d[2]];

/** Starts a render of a project ('pathTracer' or 'preview'); the result tab shows it. Resolves when it is running. */
export async function startRender(app, name, mode = null) {
  stopRender();
  const doc = app.doc();
  if (!doc?.get(name)) return null;
  await app.recompute?.();
  const input = renderInput(app, name);
  let m = mode ?? input.settings.mode;
  const j = { doc, name, mode: m, renderer: null, status: 'preparing', count: 0, total: input.settings.samples, ms: 0, width: input.settings.width, height: input.settings.height, error: null, phase: 'scene' };
  job = j;
  view?.update();
  if (!input.scene.bodies.length) app.notify?.('info', tr(app, '보이는 입체가 없어 배경과 바닥만 렌더링합니다.', 'No visible solids: only the background and the ground are rendered.'));
  let renderer = null;
  try {
    renderer = await prepare(app, input, m, (p) => { j.phase = p.phase; view?.update(); });
  } catch (error) {
    if (m === 'pathTracer') {
      // No WebGL2 / float targets / a shader this GPU can not compile: the preview still works.
      app.notify?.('warning', tr(app, `경로 추적 렌더러를 쓸 수 없어 빠른 미리보기로 렌더링합니다: ${error?.message ?? error}`, `The path tracer is not available here, rendering a quick preview instead: ${error?.message ?? error}`));
      m = 'preview'; j.mode = m; j.total = Math.min(input.settings.samples, 256);
      renderer = await prepare(app, input, m);
    } else throw error;
  }
  if (job !== j) return null;
  if (!renderer) { j.status = 'stopped'; view?.update(); return null; }
  j.renderer = renderer;
  if (m === 'preview') j.total = renderer.settings.samples;
  j.status = 'rendering';
  attach(renderer.canvas);
  renderer.start({
    onProgress: (p) => { if (job !== j) return; j.count = p.count; j.ms = p.ms; j.fraction = p.fraction; view?.update(); },
    onDone: (p) => { if (job !== j) return; j.count = p.count; j.ms = p.ms; j.status = 'done'; view?.update(); app.renderPanels?.(); j.resolve?.(); },
    onError: (e) => { if (job !== j) return; j.status = 'error'; j.error = String(e); view?.update(); app.renderPanels?.(); j.resolve?.(); },
  });
  j.finished = new Promise((resolve) => { j.resolve = resolve; });
  view?.update();
  app.renderPanels?.();
  return j;
}

export function stopRender() {
  if (!job) return;
  job.renderer?.stop();
  if (job.status === 'rendering' || job.status === 'preparing') { job.status = 'stopped'; job.resolve?.(); }
  view?.update();
}

const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
export const IMAGE_TYPES = Object.keys(MIME);

/** The shown picture as a blob of the format (png, jpeg, webp). */
export function imageBlob(format = 'png', quality = 0.93) {
  const canvas = job?.renderer?.canvas;
  if (!canvas || !job.count) return Promise.resolve(null);
  return new Promise((resolve) => canvas.toBlob(resolve, MIME[format] ?? MIME.png, quality));
}
export async function imageBytes(format = 'png') { const b = await imageBlob(format); return b ? new Uint8Array(await b.arrayBuffer()) : null; }
export const hasImage = () => Boolean(job?.renderer?.canvas && job.count > 0);

/** Mean and spread of the shown picture's brightness (a check that something was drawn). */
export function imageStats() {
  const canvas = job?.renderer?.canvas;
  if (!canvas) return null;
  const c = document.createElement('canvas');
  const w = 64; const h = Math.max(1, Math.round((64 * canvas.height) / canvas.width));
  c.width = w; c.height = h;
  const g = c.getContext('2d'); g.drawImage(canvas, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0; let sq = 0;
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] + d[i + 1] + d[i + 2]) / 3; sum += y; sq += y * y; }
  const n = w * h; const mean = sum / n;
  return { mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)), width: canvas.width, height: canvas.height, samples: job.count };
}

export async function saveImage(app, format = 'png') {
  const bytes = await imageBytes(format);
  if (!bytes) { app.notify?.('info', tr(app, '먼저 렌더링하세요.', 'Render a picture first.')); return null; }
  const label = app.doc()?.get(job.name)?.label ?? 'Render';
  return app.saveFile(`${label}.${format === 'jpeg' ? 'jpg' : format}`, bytes, MIME[format] ?? MIME.png, format === 'jpeg' ? 'jpg' : format);
}

export async function copyImage(app) {
  const blob = await imageBlob('png');
  if (!blob) { app.notify?.('info', tr(app, '먼저 렌더링하세요.', 'Render a picture first.')); return false; }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    app.notify?.('success', tr(app, '그림을 클립보드에 복사했습니다.', 'Copied the picture to the clipboard.'));
    return true;
  } catch (error) {
    app.notify?.('error', tr(app, `클립보드에 복사하지 못했습니다: ${error?.message ?? error}`, `Could not copy to the clipboard: ${error?.message ?? error}`));
    return false;
  }
}

/** Prints through the app's own print window. */
export async function printImage(app) {
  const canvas = job?.renderer?.canvas;
  if (!canvas || !job.count) { app.notify?.('info', tr(app, '먼저 렌더링하세요.', 'Render a picture first.')); return null; }
  const image = canvas.toDataURL('image/png');
  const title = app.doc()?.get(job.name)?.label ?? 'Render';
  return app.popups?.open('print', { title, image, imageWidth: canvas.width, imageHeight: canvas.height, setup: {} });
}

const waitFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/**
 * A turntable: `frames` pictures with the camera turned about the vertical axis through the model's middle, each
 * rendered to `samples`; saved as a ZIP of PNG pictures or a WebM video. Returns the saved name (or the bytes when
 * `save` is false).
 */
export async function turntable(app, name, { frames = null, samples = null, format = 'zip', save = true, onFrame = null } = {}) {
  stopRender();
  const base = renderInput(app, name);
  const n = frames ?? base.settings.turntableFrames;
  const spp = samples ?? base.settings.turntableSamples;
  const centre = boxCentre(base.scene.box);
  const mode = base.settings.mode;
  const j = { doc: base.doc, name, mode, renderer: null, status: 'rendering', count: 0, total: spp, ms: 0, width: base.settings.width, height: base.settings.height, turntable: { index: 0, frames: n } };
  job = j;
  view?.update();
  const pictures = [];
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    if (job !== j || j.status !== 'rendering') break;
    j.turntable.index = i;
    const cameraSpec = turntableCamera(base.camSpec, centre, (360 * i) / n);
    const input = renderInput(app, name, { cameraSpec, samples: spp });
    let renderer;
    try { renderer = await prepare(app, input, mode); } catch { renderer = await prepare(app, input, 'preview'); }
    if (!renderer) break;
    j.renderer = renderer;
    attach(renderer.canvas);
    await new Promise((resolve) => renderer.start({
      onProgress: (p) => { j.count = p.count; j.ms = performance.now() - t0; view?.update(); },
      onDone: () => resolve(), onError: () => resolve(),
    }));
    if (job !== j || j.status !== 'rendering') break;
    j.count = renderer.count;
    const bytes = await imageBytes('png');
    if (bytes) pictures.push(bytes);
    onFrame?.(i, n);
    await waitFrame();
  }
  const finished = pictures.length === n;
  j.status = finished ? 'done' : 'stopped';
  view?.update();
  if (!pictures.length) return null;
  const label = app.doc()?.get(name)?.label ?? 'Turntable';
  let data; let file; let mime;
  if (format === 'webm') {
    data = await webmOf(pictures, base.settings.turntableSeconds, base.settings.width, base.settings.height);
    file = `${label}.webm`; mime = 'video/webm';
  } else {
    data = makeZip(pictures.map((bytes, i) => ({ name: `${label}_${String(i).padStart(4, '0')}.png`, content: bytes })));
    file = `${label}.zip`; mime = 'application/zip';
  }
  if (!save) return data;
  return app.saveFile(file, data, mime, format === 'webm' ? 'webm' : 'zip');
}

/** A WebM video of PNG pictures played over `seconds` (MediaRecorder of a canvas). */
async function webmOf(pictures, seconds, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  const images = await Promise.all(pictures.map((b) => createImageBitmap(new Blob([b], { type: 'image/png' }))));
  g.drawImage(images[0], 0, 0);
  const fps = Math.max(1, Math.min(60, Math.round(pictures.length / seconds)));
  const stream = canvas.captureStream(fps);
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => globalThis.MediaRecorder?.isTypeSupported?.(t));
  if (!type) throw new Error('WebM video recording is not supported here');
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8e6 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
  const done = new Promise((resolve) => { rec.onstop = resolve; });
  rec.start();
  for (const img of images) { g.drawImage(img, 0, 0); await new Promise((r) => setTimeout(r, 1000 / fps)); }
  rec.stop();
  await done;
  return new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
}

// ───────────────────────── loading pictures

const toBase64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function decodePicture(bytes, mime) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
  return { rgba: g.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height };
}

/** Reads an HDR, EXR, PNG, JPEG or WEBP equirect picture into a radiance map (at most 1024 wide). */
export async function decodeEnvironment(name, bytes) {
  const ext = String(name).toLowerCase().split('.').pop();
  let map;
  if (ext === 'hdr' || ext === 'pic') map = parseHdr(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  else if (ext === 'exr') {
    const { EXRLoader } = await import('three/examples/jsm/loaders/EXRLoader.js');
    const loader = new EXRLoader(); loader.setDataType(THREE.FloatType);
    const r = loader.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    map = mapFromFloat(r.data, r.width, r.height, { channels: r.data.length / (r.width * r.height), flipY: true });
  } else {
    const p = await decodePicture(bytes, ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
    map = mapFromRgba(p.rgba, p.width, p.height);
  }
  return downsampleMap(map, 1024);
}

/** Asks for an environment picture and stores it in the project (as an RGBE .hdr, base64). */
export async function loadEnvironmentImage(app, name) {
  const files = await app.openFiles({ accept: '.hdr,.exr,.png,.jpg,.jpeg,.webp' });
  const f = files?.[0];
  if (!f) return null;
  const map = await decodeEnvironment(f.name, f.bytes);
  const data = toBase64(new Uint8Array(writeHdr(map)));
  const doc = app.doc();
  app.transact(tr(app, '환경 그림', 'Environment picture'), () => {
    doc.setProp(name, 'EnvironmentData', data);
    doc.setProp(name, 'EnvironmentImage', f.name);
    doc.setProp(name, 'Background', 'image');
  });
  app.notify?.('success', tr(app, `환경 그림을 읽었습니다: ${f.name} (${map.width}×${map.height})`, `Loaded the environment picture ${f.name} (${map.width}×${map.height})`));
  return f.name;
}

/** Asks for a texture picture and stores it (at most 1024 px, as a data URL) in a render material. */
export async function loadTextureImage(app, name) {
  const files = await app.openFiles({ accept: '.png,.jpg,.jpeg,.webp' });
  const f = files?.[0];
  if (!f) return null;
  const ext = f.name.toLowerCase().split('.').pop();
  const bmp = await createImageBitmap(new Blob([f.bytes], { type: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg' }));
  const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const url = c.toDataURL(ext === 'png' ? 'image/png' : 'image/jpeg', 0.9);
  const doc = app.doc();
  app.transact(tr(app, '텍스처 그림', 'Texture picture'), () => { doc.setProp(name, 'TextureData', url); doc.setProp(name, 'TextureImage', f.name); });
  return f.name;
}

// ───────────────────────── the result tab

const BUTTONS = [
  ['render.render', 'renderRender', '렌더링', 'Render'],
  ['render.preview', 'renderPreview', '빠른 미리보기', 'Preview'],
  ['render.stop', 'renderStop', '멈춤', 'Stop'],
  '-',
  ['render.saveImage', 'renderSaveImage', '그림 저장', 'Save'],
  ['render.copyImage', 'renderCopyImage', '복사', 'Copy'],
  ['render.printImage', 'renderPrintImage', '인쇄', 'Print'],
  ['render.turntable', 'renderTurntable', '턴테이블', 'Turntable'],
];

const seconds = (ms) => (ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`);

export class RenderView {
  constructor(host, { app, name }) {
    addStyle();
    this.host = host; this.app = app; this.name = name;
    view = this;
    this.root = document.createElement('div');
    this.root.className = 'rv-view';
    host.append(this.root);
    this.build();
    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(this.stage);
    if (job && job.name === name && job.doc === app.doc() && job.renderer) this.showCanvas(job.renderer.canvas);
    this.update();
  }

  t(ko, en) { return tr(this.app, ko, en); }

  build() {
    const obj = this.app.doc()?.get(this.name);
    const bar = BUTTONS.map((b) => (b === '-' ? '<span class="rv-sep"></span>' : `<button class="rv-btn" data-rv="${b[0]}" title="${escapeHtml(this.t(b[2], b[3]))}">${icon(b[1])}<span>${escapeHtml(this.t(b[2], b[3]))}</span></button>`)).join('');
    this.root.innerHTML = `<div class="rv-bar"><span class="rv-title">${icon('renderProject')}<span>${escapeHtml(obj?.label ?? this.name)}</span></span>${bar}<span class="rv-grow"></span><span class="rv-status" role="status"></span></div>`
      + '<div class="rv-progress"><div></div></div>'
      + `<div class="rv-stage"><div class="rv-empty">${icon('renderRender')}${escapeHtml(this.t('렌더링을 누르면 이 프로젝트의 카메라·조명·재료로 사진 같은 그림을 만듭니다. 빠른 미리보기는 느린 그래픽 카드에서도 곧바로 보입니다.', 'Press Render to make a photorealistic picture with this project\'s camera, lights and materials. Preview shows a quick picture even on slow graphics cards.'))}</div></div>`;
    this.stage = this.root.querySelector('.rv-stage');
    this.status = this.root.querySelector('.rv-status');
    this.bar = this.root.querySelector('.rv-progress > div');
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rv]');
      if (b && !b.disabled) this.app.run?.(b.dataset.rv);
    });
  }

  showCanvas(canvas) {
    if (!canvas || !this.stage) return;
    this.stage.querySelector('.rv-empty')?.remove();
    for (const c of this.stage.querySelectorAll('canvas')) if (c !== canvas) c.remove();
    if (canvas.parentElement !== this.stage) this.stage.append(canvas);
    this.fit();
  }

  fit() {
    const canvas = this.stage?.querySelector('canvas');
    if (!canvas) return;
    const W = this.stage.clientWidth - 24; const H = this.stage.clientHeight - 24;
    const k = Math.min(1, W / canvas.width, H / canvas.height);
    canvas.style.width = `${Math.max(1, Math.floor(canvas.width * k))}px`;
    canvas.style.height = `${Math.max(1, Math.floor(canvas.height * k))}px`;
  }

  update() {
    if (!this.root?.isConnected) return;
    const mine = job && job.name === this.name && job.doc === this.app.doc();
    const running = mine && (job.status === 'rendering' || job.status === 'preparing');
    for (const b of this.root.querySelectorAll('[data-rv]')) {
      const id = b.dataset.rv;
      b.disabled = id === 'render.stop' ? !running : ['render.saveImage', 'render.copyImage', 'render.printImage'].includes(id) ? !(mine && job.count > 0) || Boolean(job?.turntable && running) : running && Boolean(job?.turntable);
    }
    let text = '';
    let fraction = 0;
    if (mine) {
      const kind = job.mode === 'preview' ? this.t('미리보기', 'Preview') : this.t('경로 추적', 'Path tracing');
      if (job.status === 'preparing') text = job.phase === 'compile' ? this.t('셰이더 준비 중…', 'Preparing shaders…') : this.t('장면 준비 중…', 'Preparing the scene…');
      else {
        const state = { rendering: '', done: this.t(' · 완료', ' · done'), stopped: this.t(' · 멈춤', ' · stopped'), error: this.t(' · 오류', ' · error') }[job.status] ?? '';
        const tt = job.turntable ? `${this.t('프레임', 'Frame')} ${job.turntable.index + 1}/${job.turntable.frames} · ` : '';
        text = `${tt}${kind} · ${this.t('샘플', 'Samples')} ${job.count}/${job.total} · ${seconds(job.ms)} · ${job.width}×${job.height}${state}`;
        fraction = job.turntable ? (job.turntable.index + job.count / Math.max(1, job.total)) / job.turntable.frames : job.status === 'done' ? 1 : Math.min(1, job.fraction ?? job.count / Math.max(1, job.total));
      }
      if (job.error) text += ` — ${job.error}`;
    }
    this.status.textContent = text;
    this.bar.style.width = `${(fraction * 100).toFixed(1)}%`;
  }

  /** The context menu: the view's own buttons, then the render setup. */
  contextEntries() {
    return ['render.render', 'render.preview', 'render.stop', '-', 'render.saveImage', 'render.copyImage', 'render.printImage', 'render.turntable', '-', 'render.camera', 'render.material', 'render.environmentImage'];
  }

  destroy() {
    this.resizeObserver?.disconnect();
    // The render keeps going; its canvas waits outside the page until the tab is shown again.
    for (const c of this.stage?.querySelectorAll('canvas') ?? []) c.remove();
    this.root.remove();
    if (view === this) view = null;
  }
}

/** Test hook (E2E): the render jobs of the open window. */
if (typeof window !== 'undefined') window.__myopencadRender = { currentJob, imageBytes, imageStats, hasImage, stopRender, isRendering };
