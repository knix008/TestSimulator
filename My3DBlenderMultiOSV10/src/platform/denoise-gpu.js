// The same network on the graphics card through WebGPU, in a worker: one compute pass a step, four channels to a vector.
import { taskInput, taskOutput, tilesFor } from '../core/denoise.js';

let opened = null;
const MOST = 2048;

async function open() {
  if (!globalThis.navigator?.gpu) throw new Error('WebGPU is not available');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) throw new Error('no graphics card for WebGPU');
  const limits = { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize };
  const device = await adapter.requestDevice({ requiredLimits: limits });
  const card = { device, name: adapter.info?.description || adapter.info?.vendor || '', room: Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize), pipes: new Map(), nets: new Map(), lost: null };
  device.lost.then((why) => { card.lost = new Error(`the graphics card was lost: ${why.message}`); if (opened === card) opened = null; });
  return card;
}

const four = (n) => Math.ceil(n / 4);

const CONV = (a, b, c, w, h) => `
@group(0) @binding(0) var<storage, read> A: array<vec4f>;
@group(0) @binding(1) var<storage, read> W: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> K: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> O: array<vec4f>;
${b ? '@group(0) @binding(4) var<storage, read> B: array<vec4f>;' : ''}
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${w}u || id.y >= ${h}u) { return; }
  var sum = K[id.z];
  let first = id.z * ${9 * (a + b)}u;
  for (var t = 0u; t < 9u; t++) {
    // One less than the place, so that the row above the first wraps round to a large number.
    let x = id.x + t % 3u - 1u;
    let y = id.y + t / 3u - 1u;
    if (x >= ${w}u || y >= ${h}u) { continue; }
    let p = y * ${w}u + x;
    let m = first + t * ${a + b}u;
    for (var i = 0u; i < ${a}u; i++) { sum += W[m + i] * A[p * ${a}u + i]; }
    ${b ? `for (var i = 0u; i < ${b}u; i++) { sum += W[m + ${a}u + i] * B[p * ${b}u + i]; }` : ''}
  }
  O[(id.y * ${w}u + id.x) * ${c}u + id.z] = max(sum, vec4f(0.0));
}`;
const POOL = (c, w, h) => `
@group(0) @binding(0) var<storage, read> A: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> O: array<vec4f>;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${w >> 1}u || id.y >= ${h >> 1}u) { return; }
  let p = (id.y * 2u * ${w}u + id.x * 2u) * ${c}u + id.z;
  O[(id.y * ${w >> 1}u + id.x) * ${c}u + id.z] = max(max(A[p], A[p + ${c}u]), max(A[p + ${w * c}u], A[p + ${w * c + c}u]));
}`;
const GROW = (c, w, h) => `
@group(0) @binding(0) var<storage, read> A: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> O: array<vec4f>;
@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${w * 2}u || id.y >= ${h * 2}u) { return; }
  O[(id.y * ${w * 2}u + id.x) * ${c}u + id.z] = A[((id.y >> 1u) * ${w}u + (id.x >> 1u)) * ${c}u + id.z];
}`;

/** The weights as 4×4 blocks: for each 4 outputs, each of 9 places, each 4 inputs. */
function upload(card, net) {
  if (card.nets.has(net)) return card.nets.get(net);
  const { device } = card;
  const put = (data) => { const b = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); device.queue.writeBuffer(b, 0, data); return b; };
  const widths = new Map([['input', net.channels]]);
  const steps = net.steps.map((s) => {
    const [outs, ins] = s.weight.dims;
    const real = widths.get(s.from);
    widths.set(s.name, outs);
    const [a, b, c] = [four(real), s.skip ? four(widths.get(s.skip)) : 0, four(outs)];
    const weights = new Float32Array(c * 9 * (a + b) * 16);
    const bias = new Float32Array(c * 4);
    bias.set(s.bias);
    for (let o = 0; o < outs; o++) for (let i = 0; i < ins; i++) {
      const slot = i < real ? i : a * 4 + i - real;
      for (let t = 0; t < 9; t++) weights[(((o >> 2) * 9 + t) * (a + b) + (slot >> 2)) * 16 + (slot & 3) * 4 + (o & 3)] = s.weight.data[(o * ins + i) * 9 + t];
    }
    return { ...s, a, b, c, weights: put(weights), biases: put(bias) };
  });
  const made = { steps, widest: Math.max(...steps.map((s) => s.c)) * 16, bytes: steps.reduce((n, s) => n + s.weights.size, 0) };
  card.nets.set(net, made);
  return made;
}

async function pipeline(card, source) {
  if (!card.pipes.has(source)) {
    const module = card.device.createShaderModule({ code: source });
    card.pipes.set(source, card.device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } }));
  }
  return card.pipes.get(source);
}

async function area(card, net, input, w, h) {
  const { device } = card;
  const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
  const [all, free] = [[], new Map()];
  const tensor = (cols, rows, c) => {
    const size = cols * rows * c * 16;
    const found = free.get(size)?.pop();
    if (found) return found;
    const b = device.createBuffer({ size, usage });
    all.push(b);
    return b;
  };
  const let_go = (b) => { if (!free.has(b.size)) free.set(b.size, []); free.get(b.size).push(b); };
  const result = { buffer: null };
  try {
    const c0 = four(net.channels);
    const first = tensor(w, h, c0);
    const padded = new Float32Array(w * h * c0 * 4);
    for (let i = 0, p = 0, q = 0; i < w * h; i++, p += net.channels, q += c0 * 4) for (let k = 0; k < net.channels; k++) padded[q + k] = input[p + k];
    device.queue.writeBuffer(first, 0, padded);
    const held = new Map([['input', { b: first, w, h }]]);
    const last = new Map();
    net.steps.forEach((s, i) => { last.set(s.from, i); if (s.skip) last.set(s.skip, i); });
    // Compile everything side by side first.
    const work = [];
    const sizes = new Map([['input', [w, h]]]);
    for (const s of net.steps) {
      const [x, y] = sizes.get(s.from);
      const after = s.after === 'POOL' ? POOL(s.c, x, y) : s.after === 'UP' ? GROW(s.c, x, y) : null;
      work.push({ conv: pipeline(card, CONV(s.a, s.b, s.c, x, y)), after: after && pipeline(card, after) });
      sizes.set(s.name, s.after === 'POOL' ? [x / 2, y / 2] : s.after === 'UP' ? [x * 2, y * 2] : [x, y]);
    }
    const ready = [];
    for (const p of work) ready.push({ conv: await p.conv, after: await p.after });
    let out;
    for (const [i, s] of net.steps.entries()) {
      const a = held.get(s.from);
      const b = s.skip ? held.get(s.skip) : null;
      const encoder = device.createCommandEncoder();
      const go = (pipe, entries, x, y) => {
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipe);
        pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.map(([binding, buffer]) => ({ binding, resource: { buffer } })) }));
        pass.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8), s.c);
        pass.end();
      };
      out = { b: tensor(a.w, a.h, s.c), w: a.w, h: a.h };
      go(ready[i].conv, [[0, a.b], [1, s.weights], [2, s.biases], [3, out.b], ...(b ? [[4, b.b]] : [])], a.w, a.h);
      if (s.after) {
        const [x, y] = s.after === 'POOL' ? [a.w / 2, a.h / 2] : [a.w * 2, a.h * 2];
        const next = { b: tensor(x, y, s.c), w: x, h: y };
        go(ready[i].after, [[0, out.b], [3, next.b]], x, y);
        let_go(out.b);
        out = next;
      }
      device.queue.submit([encoder.finish()]);
      for (const name of new Set([s.from, s.skip])) if (name && last.get(name) === i) { let_go(held.get(name).b); held.delete(name); }
      held.set(s.name, out);
    }
    const read = device.createBuffer({ size: out.b.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    all.push(read);
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(out.b, 0, read, 0, out.b.size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(read.getMappedRange());
    const rgb = new Float32Array(w * h * 3);
    const c = out.b.size / (w * h * 4);
    for (let i = 0, p = 0, q = 0; i < w * h; i++, p += c, q += 3) { rgb[q] = data[p]; rgb[q + 1] = data[p + 1]; rgb[q + 2] = data[p + 2]; }
    result.rgb = rgb;
  } finally { for (const b of all) b.destroy(); }
  return result.rgb;
}

/** Runs a task (see core/denoise.js) on the card; throws when that cannot be done. `onStep(fraction)` after every area. */
export async function runOnCard(task, net, onStep) {
  const card = (opened ??= await open());
  const { device } = card;
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('validation');
  const out = { width: task.width, height: task.height, data: new Float32Array(task.width * task.height * 4) };
  let trouble = null;
  try {
    const loaded = upload(card, net);
    const most = Math.min(MOST, Math.floor(Math.sqrt(card.room / loaded.widest) / 16) * 16);
    if (most < 512) throw new Error('the graphics card cannot hold the picture');
    const tiles = tilesFor(task.width, task.height, net.reach, most);
    for (const [i, t] of tiles.entries()) {
      taskOutput(task, await area(card, { ...net, steps: loaded.steps }, taskInput(task, t.x, t.y, t.w, t.h), t.w, t.h), t, t.from, out);
      onStep?.((i + 1) / tiles.length);
    }
  } catch (error) { trouble = error; }
  for (const scope of [await device.popErrorScope().catch(() => null), await device.popErrorScope().catch(() => null)]) if (scope) trouble ??= new Error(scope.message);
  if (card.lost) trouble ??= card.lost;
  if (trouble) throw trouble;
  return { out, name: card.name };
}
