// The graphics card for the path tracer: one WebGL 2 context kept between renders, so that programs compiled for one frame of an
// animation serve the next; compiling without blocking; waiting for the card without blocking.
import { t } from './i18n.js';

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
const KEPT_PROGRAMS = 160;

/** Something this card, browser or the GLSL side cannot do: the caller may render on the CPU engine instead. */
export class GpuUnsupported extends Error {
  constructor(message) { super(message); this.unsupported = true; }
}

// A message channel comes back at once; timers are held back to 4 ms and more.
const channel = typeof document === 'undefined' ? null : new MessageChannel();
const waiting = [];
if (channel) channel.port1.onmessage = () => waiting.shift()?.();
/** Lets the interface run, then goes on. */
export const breathe = () => new Promise((resolve) => { if (!channel || document.hidden) setTimeout(resolve, 0); else { waiting.push(resolve); channel.port2.postMessage(0); } });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let device = null;
let queue = Promise.resolve();

function openDevice() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl || !gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('EXT_float_blend')) throw new GpuUnsupported(t('This graphics card or browser cannot add up floating point pictures.', '이 그래픽 카드나 브라우저는 실수 그림을 더할 수 없습니다.'));
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.DITHER);
  return { gl, parallel: gl.getExtension('KHR_parallel_shader_compile'), programs: new Map(), maxOutputs: Math.min(8, gl.getParameter(gl.MAX_DRAW_BUFFERS), gl.getParameter(gl.MAX_COLOR_ATTACHMENTS)), maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE), max3D: gl.getParameter(gl.MAX_3D_TEXTURE_SIZE), maxLayers: gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), maxUniforms: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) };
}

/** The shared device, opened when first needed and again after the card was lost. Throws GpuUnsupported. */
export function gpuDevice() {
  if (!device || device.gl.isContextLost()) device = openDevice();
  return device;
}

/** Runs one job at a time on the device. */
export function withDevice(job) {
  const run = queue.then(() => job(gpuDevice()));
  queue = run.catch(() => {});
  return run;
}

const numbered = (source) => source.split('\n').map((line, i) => `${String(i + 1).padStart(4)} ${line}`).join('\n');

/**
 * Programs for these fragment sources, compiled side by side where the browser can, without holding up the interface.
 * Returns a Map source → { program, at(name) → location }.
 */
export async function buildPrograms(dev, sources, cancelled = () => false) {
  const { gl, programs, parallel } = dev;
  const fresh = [];
  for (const source of new Set(sources)) {
    const held = programs.get(source);
    if (held) { programs.delete(source); programs.set(source, held); continue; }
    const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
    const program = gl.createProgram();
    const parts = [shader(gl.VERTEX_SHADER, VERTEX), shader(gl.FRAGMENT_SHADER, source)];
    for (const s of parts) gl.attachShader(program, s);
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    fresh.push({ source, program, parts });
    if (!parallel) await breathe();
  }
  gl.flush();
  for (const item of fresh) {
    if (parallel) while (!gl.isContextLost() && !gl.getProgramParameter(item.program, parallel.COMPLETION_STATUS_KHR)) { if (cancelled()) break; await pause(4); }
    if (cancelled()) { for (const i of fresh) if (!programs.has(i.source)) gl.deleteProgram(i.program); throw Object.assign(new Error('Cancelled'), { cancelled: true }); }
    if (!gl.getProgramParameter(item.program, gl.LINK_STATUS)) {
      const log = item.parts.map((s) => gl.getShaderInfoLog(s)).join('\n') + (gl.getProgramInfoLog(item.program) ?? '');
      throw Object.assign(new GpuUnsupported(t(`A shader could not be built: ${log.trim().slice(0, 400)}`, `셰이더를 만들지 못했습니다: ${log.trim().slice(0, 400)}`)), { listing: numbered(item.source) });
    }
    for (const s of item.parts) gl.deleteShader(s);
    const places = new Map();
    const at = (name) => { if (!places.has(name)) places.set(name, gl.getUniformLocation(item.program, name)); return places.get(name); };
    programs.set(item.source, { program: item.program, at });
    if (!parallel) await breathe();
  }
  return { get: (source) => programs.get(source) };
}

/** Old programs go once a render is over. */
export function trimPrograms(dev) {
  for (const [source, item] of dev.programs) { if (dev.programs.size <= KEPT_PROGRAMS) break; dev.gl.deleteProgram(item.program); dev.programs.delete(source); }
}

/** Waits until the card has done everything asked so far. */
export async function cardDone(dev) {
  const { gl } = dev;
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  for (let i = 0; !gl.isContextLost(); i++) {
    const state = gl.clientWaitSync(fence, 0, 0);
    if (state === gl.ALREADY_SIGNALED || state === gl.CONDITION_SATISFIED) break;
    if (state === gl.WAIT_FAILED) break;
    await (i < 8 ? breathe() : pause(2));
  }
  gl.deleteSync(fence);
  if (gl.isContextLost()) throw new GpuUnsupported(t('The graphics card was reset.', '그래픽 카드가 초기화되었습니다.'));
}

const FORMATS = { f: ['RGBA32F', 'RGBA', 'FLOAT'], srgb: ['SRGB8_ALPHA8', 'RGBA', 'UNSIGNED_BYTE'], rgba8: ['RGBA8', 'RGBA', 'UNSIGNED_BYTE'], u8: ['RGBA8UI', 'RGBA_INTEGER', 'UNSIGNED_BYTE'] };
/** A texture of numbers read one by one. `depth` gives a 3D texture or, with `array`, layers. */
export function makeTexture(dev, width, height, data, { format = 'f', depth = 0, array = false } = {}) {
  const { gl } = dev;
  const [internal, layout, type] = FORMATS[format].map((k) => gl[k]);
  const target = depth ? (array ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_3D) : gl.TEXTURE_2D;
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + 15);
  gl.bindTexture(target, texture);
  if (data) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  if (depth) { gl.texStorage3D(target, 1, internal, width, height, depth); if (data) gl.texSubImage3D(target, 0, 0, 0, 0, width, height, depth, layout, type, data); } else { gl.texStorage2D(target, 1, internal, width, height); if (data) gl.texSubImage2D(target, 0, 0, 0, width, height, layout, type, data); }
  for (const k of ['MIN', 'MAG']) gl.texParameteri(target, gl[`TEXTURE_${k}_FILTER`], gl.NEAREST);
  for (const k of ['S', 'T']) gl.texParameteri(target, gl[`TEXTURE_WRAP_${k}`], gl.CLAMP_TO_EDGE);
  return { texture, target, width, height, depth };
}

/** Numbers by fours as a 2D texture read by index (`fetch` in the shaders). */
export function dataTexture(dev, values, perRow = 4096) {
  const pixels = Math.max(1, Math.ceil(values.length / 4));
  const width = Math.min(dev.maxTexture, Math.max(1, Math.min(pixels, Math.max(perRow, Math.ceil(Math.sqrt(pixels))))));
  const height = Math.ceil(pixels / width);
  if (height > dev.maxTexture) throw new GpuUnsupported(t('The scene is too large for this graphics card.', '장면이 이 그래픽 카드에 너무 큽니다.'));
  let data = values;
  if (values.length !== width * height * 4) { data = new Float32Array(width * height * 4); data.set(values); }
  return makeTexture(dev, width, height, data);
}

/** Layers to draw into: `count` RGBA float pictures, in framebuffers of as many as the card writes at once. */
export function makeTarget(dev, width, height, count) {
  const { gl } = dev;
  const texture = makeTexture(dev, width, height, null, { depth: Math.max(1, count), array: true });
  const buffers = [];
  for (let first = 0; first < count; first += dev.maxOutputs) {
    const n = Math.min(dev.maxOutputs, count - first);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    for (let i = 0; i < n; i++) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, texture.texture, 0, first + i);
    gl.drawBuffers(Array.from({ length: n }, (_, i) => gl.COLOR_ATTACHMENT0 + i));
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new GpuUnsupported(t('This graphics card cannot draw into floating point layers.', '이 그래픽 카드는 실수 레이어에 그릴 수 없습니다.'));
    buffers.push({ buffer, n });
  }
  return { ...texture, buffers, count };
}
export function freeTarget(dev, target) {
  for (const b of target.buffers ?? []) dev.gl.deleteFramebuffer(b.buffer);
  dev.gl.deleteTexture(target.texture);
}

/** Every layer of a target as floats, read back without stalling. */
export async function readTarget(dev, target, width, height) {
  const { gl } = dev;
  const pack = gl.createBuffer();
  const bytes = width * height * 16;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes * target.count, gl.STREAM_READ);
  let layer = 0;
  for (const { buffer, n } of target.buffers) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    for (let i = 0; i < n; i++, layer++) { gl.readBuffer(gl.COLOR_ATTACHMENT0 + i); gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, layer * bytes); }
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
  }
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  await cardDone(dev);
  const out = new Float32Array(width * height * 4 * target.count);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.deleteBuffer(pack);
  const span = width * height * 4;
  return Array.from({ length: target.count }, (_, i) => out.subarray(i * span, (i + 1) * span));
}
