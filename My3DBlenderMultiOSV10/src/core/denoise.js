// A neural denoiser: runs the trained U-Nets of Open Image Denoise (weights: Apache 2.0, public/denoise/LICENSE.txt) with an inference
// engine of our own. A picture goes through as rows of pixels with their channels side by side; the convolutions run in WebAssembly SIMD
// made here for the sizes at hand, or in plain JavaScript where that is missing. A picture can be cut into strips that work side by side and
// only hand each other the rows at their borders, so any number of workers gives the very same answer.

export const DENOISE_PASSES = ['NONE', 'ALBEDO', 'ALBEDO_NORMAL'];
export const PREFILTERS = ['NONE', 'FAST', 'ACCURATE'];
export const QUALITIES = ['HIGH', 'BALANCED', 'FAST'];
const ALIGN = 16;
const HDR_MAX = 65504;

// ─────────────── weights

function halves(view, at, count) {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const h = view.getUint16(at + i * 2, true);
    const e = (h >> 10) & 31;
    const m = h & 1023;
    out[i] = (h & 0x8000 ? -1 : 1) * (e === 0 ? m * 2 ** -24 : e === 31 ? (m ? NaN : Infinity) : (1 + m / 1024) * 2 ** (e - 15));
  }
  return out;
}

/** Reads a weights file (TZA, version 2): Map name → { dims, data }. */
export function parseWeights(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bad = (why) => { throw new Error(`Denoiser weights: ${why}`); };
  if (bytes.length < 12 || view.getUint16(0, true) !== 0x41d7) bad('not a weights file');
  if (bytes[2] !== 2) bad(`version ${bytes[2]} is not supported`);
  let at = Number(view.getBigUint64(4, true));
  const need = (n) => { if (at + n > bytes.length) bad('the file is cut short'); };
  need(4);
  const count = view.getUint32(at, true);
  at += 4;
  const out = new Map();
  for (let i = 0; i < count; i++) {
    need(2);
    const length = view.getUint16(at, true);
    at += 2;
    need(length + 1);
    const name = String.fromCharCode(...bytes.subarray(at, at + length));
    at += length;
    const rank = bytes[at++];
    need(rank * 5 + 9);
    const dims = [];
    for (let d = 0; d < rank; d++) { dims.push(view.getUint32(at, true)); at += 4; }
    const layout = String.fromCharCode(...bytes.subarray(at, at + rank));
    at += rank;
    if (layout !== 'x' && layout !== 'oihw') bad(`unknown layout ${layout}`);
    const type = String.fromCharCode(bytes[at++]);
    const offset = Number(view.getBigUint64(at, true));
    at += 8;
    const size = dims.reduce((a, b) => a * b, 1);
    if (!size || offset + size * (type === 'h' ? 2 : 4) > bytes.length) bad('a tensor lies outside the file');
    let data;
    if (type === 'h') data = halves(view, offset, size);
    else if (type === 'f') { data = new Float32Array(size); for (let k = 0; k < size; k++) data[k] = view.getFloat32(offset + k * 4, true); } else bad(`unknown number type ${type}`);
    out.set(name, { dims, data });
  }
  return out;
}

/** The network a weights file is for: { steps, channels in, reach (how far a pixel sees), weights }. */
export function buildNet(weights) {
  const large = weights.has('enc_conv1b.weight');
  const steps = [];
  const conv = (name, from, after = null, skip = null) => {
    const w = weights.get(`${name}.weight`);
    const b = weights.get(`${name}.bias`);
    if (!w || !b || w.dims.length !== 4 || w.dims[2] !== 3 || w.dims[3] !== 3 || b.data.length !== w.dims[0]) throw new Error(`Denoiser weights: ${name} is missing or has an unknown shape`);
    steps.push({ name, from, skip, after, weight: w, bias: b.data });
    return name;
  };
  let x;
  const pools = [];
  if (large) {
    x = 'input';
    for (let k = 1; k <= 4; k++) { x = conv(`enc_conv${k}a`, x); x = conv(`enc_conv${k}b`, x, 'POOL'); pools.push(x); }
  } else {
    x = conv('enc_conv0', 'input');
    for (let k = 1; k <= 4; k++) { x = conv(`enc_conv${k}`, x, 'POOL'); pools.push(x); }
  }
  x = conv('enc_conv5a', x);
  x = conv('enc_conv5b', x, 'UP');
  for (let k = 4; k >= 1; k--) {
    x = conv(`dec_conv${k}a`, x, null, k > 1 ? pools[k - 2] : 'input');
    x = conv(`dec_conv${k}b`, x, k > 1 ? 'UP' : null);
  }
  conv(large ? 'dec_conv1c' : 'dec_conv0', x);
  return { steps, large, channels: steps[0].weight.dims[1], reach: large ? 112 : 96, packed: null };
}

const up8 = (n) => Math.ceil(n / 8) * 8;

/** The weights of every step in the order the kernels read them: for each 8 outputs their bias, then row by row every input of 3 pixels. */
function packNet(net) {
  if (net.packed) return net.packed;
  const widths = new Map([['input', net.channels]]);
  const stored = new Map([['input', net.channels]]);
  let floats = 0;
  const steps = net.steps.map((s) => {
    const [outs, ins] = s.weight.dims;
    const [a, b] = [stored.get(s.from), s.skip ? stored.get(s.skip) : 0];
    const realA = widths.get(s.from);
    if (ins !== realA + (s.skip ? widths.get(s.skip) : 0)) throw new Error(`Denoiser weights: ${s.name} does not fit the step before it`);
    const c = up8(outs);
    widths.set(s.name, outs);
    stored.set(s.name, c);
    const step = { ...s, a, b, c, at: floats, size: c * (1 + 9 * (a + b)) };
    floats += step.size;
    return { ...step, outs, ins, realA };
  });
  const data = new Float32Array(floats);
  for (const s of steps) {
    let at = s.at;
    for (let block = 0; block < s.c; block += 8) {
      for (let k = 0; k < 8; k++) data[at++] = block + k < s.outs ? s.bias[block + k] : 0;
      for (let dy = 0; dy < 3; dy++) for (const [first, real, wide] of [[0, s.realA, s.a], [s.realA, s.ins - s.realA, s.b]]) {
        for (let dx = 0; dx < 3; dx++) for (let i = 0; i < wide; i++) for (let k = 0; k < 8; k++) {
          data[at++] = i < real && block + k < s.outs ? s.weight.data[(((block + k) * s.ins + first + i) * 3 + dy) * 3 + dx] : 0;
        }
      }
    }
  }
  return (net.packed = { steps, data });
}

// ─────────────── kernels

const leb = (n) => { const out = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; out.push(b); } while (n); return out; };
const sleb = (n) => { const out = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) { out.push(b); return out; } out.push(b | 128); } };
const simd = (op, ...rest) => [0xfd, ...leb(op), ...rest.flat()];
const section = (id, body) => [id, ...leb(body.length), ...body];

/** A module with f(a, strideA, b, strideB, weights, out, n) and one(…): 4 pixels, or 1, at a time through a 3×3 convolution with 8 outputs, cut at 0. */
function kernelModule(a, b, c, fused) {
  const get = (i) => [0x20, ...leb(i)];
  const set = (i) => [0x21, ...leb(i)];
  const tee = (i) => [0x22, ...leb(i)];
  const i32 = (n) => [0x41, ...sleb(n)];
  const ADD = [0x6a];
  const bump = (i, n) => [...get(i), ...i32(n), ...ADD, ...set(i)];
  const load = (offset) => simd(0x00, 2, leb(offset));
  const splat = (offset) => simd(0x09, 2, leb(offset));
  const store = (offset) => simd(0x0b, 2, leb(offset));
  const code = (pixels) => {
    const [PTR, W, K, ACC] = [7, 8, 9, 10];
    const [W0, W1, S] = [ACC + pixels * 2, ACC + pixels * 2 + 1, ACC + pixels * 2 + 2];
    const run = (base, stride, dy, wide) => {
      const body = [...get(base), ...(dy ? [...get(stride), ...i32(dy), 0x6c, ...ADD] : []), ...set(PTR), ...i32(wide), ...set(K), 0x03, 0x40];
      // Three inputs a turn: a run is three pixels long, so this always comes out even.
      for (let u = 0; u < 3; u++) {
        body.push(...get(W), ...load(u * 32), ...set(W0), ...get(W), ...load(u * 32 + 16), ...set(W1));
        for (let p = 0; p < pixels; p++) {
          const [lo, hi] = [ACC + p * 2, ACC + p * 2 + 1];
          body.push(...get(PTR), ...splat((p * wide + u) * 4), ...set(S));
          for (const [acc, w] of [[lo, W0], [hi, W1]]) body.push(...(fused ? [...get(S), ...get(w), ...get(acc), ...simd(0x105)] : [...get(S), ...get(w), ...simd(0xe6), ...get(acc), ...simd(0xe4)]), ...set(acc));
        }
      }
      body.push(...bump(PTR, 12), ...bump(W, 96), ...get(K), ...i32(1), 0x6b, ...tee(K), 0x0d, 0x00, 0x0b);
      return body;
    };
    const body = [0x03, 0x40];
    for (let p = 0; p < pixels; p++) body.push(...get(4), ...load(0), ...set(ACC + p * 2), ...get(4), ...load(16), ...set(ACC + p * 2 + 1));
    body.push(...get(4), ...i32(32), ...ADD, ...set(W));
    for (let dy = 0; dy < 3; dy++) { body.push(...run(0, 1, dy, a)); if (b) body.push(...run(2, 3, dy, b)); }
    for (let p = 0; p < pixels; p++) for (let h = 0; h < 2; h++) body.push(...get(5), ...get(ACC + p * 2 + h), ...simd(0x0c, new Array(16).fill(0)), ...simd(0xe9), ...store(p * c * 4 + h * 16));
    body.push(...bump(0, pixels * a * 4), ...(b ? bump(2, pixels * b * 4) : []), ...bump(5, pixels * c * 4), ...get(6), ...i32(1), 0x6b, ...tee(6), 0x0d, 0x00, 0x0b, 0x0b);
    const locals = [2, ...leb(3), 0x7f, ...leb(pixels * 2 + 3), 0x7b];
    return [...leb(locals.length + body.length), ...locals, ...body];
  };
  const names = (s) => [s.length, ...[...s].map((ch) => ch.charCodeAt(0))];
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, 7, ...new Array(7).fill(0x7f), 0]),
    ...section(2, [1, ...names('e'), ...names('m'), 2, 0, 1]),
    ...section(3, [2, 0, 0]),
    ...section(7, [2, ...names('four'), 0, 0, ...names('one'), 0, 1]),
    ...section(10, [2, ...code(4), ...code(1)]),
  ]);
}

let able = null;
/** What this machine's WebAssembly can do: 'FUSED' (multiply and add at once), 'SIMD' or 'NONE'. */
export function denoiseSpeed() {
  if (able === null) {
    const works = (fused) => { try { return WebAssembly.validate(kernelModule(8, 8, 8, fused)); } catch { return false; } };
    able = works(true) ? 'FUSED' : works(false) ? 'SIMD' : 'NONE';
  }
  return able;
}

/** The same convolution without WebAssembly. */
function plainKernel(f, a, b, c) {
  const acc = new Float64Array(8);
  return (pa, sa, pb, sb, w, out, n) => {
    [pa, sa, pb, sb, w, out] = [pa >> 2, sa >> 2, pb >> 2, sb >> 2, w >> 2, out >> 2];
    for (let x = 0; x < n; x++, pa += a, pb += b, out += c) {
      for (let k = 0; k < 8; k++) acc[k] = f[w + k];
      let at = w + 8;
      for (let dy = 0; dy < 3; dy++) for (const [from, wide] of [[pa + dy * sa, a * 3], [pb + dy * sb, b * 3]]) for (let i = 0; i < wide; i++, at += 8) {
        const v = f[from + i];
        if (v !== 0) for (let k = 0; k < 8; k++) acc[k] += v * f[at + k];
      }
      for (let k = 0; k < 8; k++) f[out + k] = acc[k] > 0 ? acc[k] : 0;
    }
  };
}

/** Working memory, which engines that take turns can share. */
export class Arena {
  constructor(speed = denoiseSpeed()) {
    this.speed = speed;
    this.memory = speed === 'NONE' ? null : new WebAssembly.Memory({ initial: 1 });
    this.f32 = this.memory ? new Float32Array(this.memory.buffer) : new Float32Array(1024);
    this.owner = null;
  }

  /** Makes sure there are so many bytes; what was there stays. */
  room(bytes) {
    if (bytes <= this.f32.length * 4) return;
    if (this.memory) { this.memory.grow(Math.ceil((bytes - this.f32.length * 4) / 65536)); this.f32 = new Float32Array(this.memory.buffer); } else { const next = new Float32Array(Math.ceil(bytes / 4)); next.set(this.f32); this.f32 = next; }
  }
}

/** Holds a network ready to run: its weights and its kernels. */
export class Engine {
  constructor(net, arena = new Arena()) {
    this.net = net;
    this.arena = arena;
    this.plan = packNet(net);
    this.start = Math.ceil((this.plan.data.length * 4 + 64) / 64) * 64;
    const { memory, speed } = arena;
    const made = new Map();
    this.kernels = this.plan.steps.map((s) => {
      const key = `${s.a}|${s.b}|${s.c}`;
      if (!made.has(key)) made.set(key, memory ? new WebAssembly.Instance(new WebAssembly.Module(kernelModule(s.a, s.b, s.c, speed === 'FUSED')), { e: { m: memory } }).exports : null);
      return made.get(key);
    });
    this.spans = [];
  }

  get f32() { return this.arena.f32; }

  /** A tensor of h rows of w pixels with c channels, with an empty pixel all around it. */
  tensor(w, h, c) {
    const bytes = Math.ceil(((w + 2) * (h + 2) * c * 4) / 64) * 64;
    let at = this.start;
    let i = 0;
    for (; i < this.spans.length && this.spans[i].at - at < bytes; i++) at = this.spans[i].at + this.spans[i].bytes;
    const t = { w, h, c, at, bytes, line: (w + 2) * c };
    this.spans.splice(i, 0, t);
    this.arena.room(at + bytes);
    const f = this.f32;
    const base = at / 4;
    f.fill(0, base, base + t.line);
    f.fill(0, base + (h + 1) * t.line, base + (h + 2) * t.line);
    for (let y = 1; y <= h; y++) { f.fill(0, base + y * t.line, base + y * t.line + c); f.fill(0, base + (y + 1) * t.line - c, base + (y + 1) * t.line); }
    return t;
  }

  free(t) { this.spans.splice(this.spans.indexOf(t), 1); }

  convolve(index, a, b) {
    const s = this.plan.steps[index];
    const out = this.tensor(a.w, a.h, s.c);
    const kernel = this.kernels[index];
    const plain = kernel ? null : plainKernel(this.f32, s.a, s.b, s.c);
    const block = 4 * 8 * (1 + 9 * (s.a + s.b));
    const weights = (s.at + 16) * 4;
    const CHUNK = 64;
    for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x += CHUNK) {
      const n = Math.min(CHUNK, a.w - x);
      const [pa, pb] = [a.at + (y * a.line + x * a.c) * 4, b ? b.at + (y * b.line + x * b.c) * 4 : 0];
      const to = out.at + ((y + 1) * out.line + (x + 1) * out.c) * 4;
      const [sa, sb] = [a.line * 4, b ? b.line * 4 : 0];
      for (let k = 0; k * 8 < s.c; k++) {
        const w = weights + k * block;
        if (plain) { plain(pa, sa, pb, sb, w, to + k * 32, n); continue; }
        const fours = n >> 2;
        if (fours) kernel.four(pa, sa, pb, sb, w, to + k * 32, fours);
        if (n & 3) { const d = fours * 4; kernel.one(pa + d * a.c * 4, sa, b ? pb + d * b.c * 4 : 0, sb, w, to + k * 32 + d * out.c * 4, n & 3); }
      }
    }
    return out;
  }

  /** Half the size: the largest of each 2×2. */
  pool(t) {
    const out = this.tensor(t.w >> 1, t.h >> 1, t.c);
    const { f32: f } = this;
    const { c } = t;
    for (let y = 0; y < out.h; y++) {
      let p = t.at / 4 + (y * 2 + 1) * t.line + c;
      let q = out.at / 4 + (y + 1) * out.line + c;
      const l = t.line;
      for (let x = 0; x < out.w; x++, p += c) for (let i = 0; i < c; i++, p++, q++) {
        const [a0, a1, a2, a3] = [f[p], f[p + c], f[p + l], f[p + l + c]];
        const u = a0 > a1 ? a0 : a1;
        const v = a2 > a3 ? a2 : a3;
        f[q] = u > v ? u : v;
      }
    }
    return out;
  }

  /** Twice the size: every pixel four times. */
  grow(t) {
    const out = this.tensor(t.w * 2, t.h * 2, t.c);
    const { f32: f } = this;
    const { c } = t;
    for (let y = 0; y < t.h; y++) {
      let p = t.at / 4 + (y + 1) * t.line + c;
      const row = out.at / 4 + (y * 2 + 1) * out.line;
      let q = row + c;
      for (let x = 0; x < t.w; x++, p += c, q += c * 2) for (let i = 0; i < c; i++) f[q + i] = f[q + i + c] = f[p + i];
      f.copyWithin(row + out.line, row, row + out.line);
    }
    return out;
  }

  /**
   * Runs the network on the rows `input` (w × h × channels). After each step it yields the tensor that the next one reads, whose border rows the
   * caller fills from the strips above and below (nothing to do when there are none). Returns w × h × 3.
   */
  * run(input, w, h) {
    this.spans.length = 0;
    this.arena.room(this.start);
    if (this.arena.owner !== this) { this.f32.set(this.plan.data, 16); this.arena.owner = this; }
    const { channels } = this.net;
    const steps = this.plan.steps;
    const last = new Map();
    steps.forEach((s, i) => { last.set(s.from, i); if (s.skip) last.set(s.skip, i); });
    const held = new Map();
    const first = this.tensor(w, h, channels);
    for (let y = 0; y < h; y++) this.f32.set(input.subarray(y * w * channels, (y + 1) * w * channels), first.at / 4 + (y + 1) * first.line + channels);
    yield first;
    held.set('input', first);
    let out = first;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      out = this.convolve(i, held.get(s.from), s.skip ? held.get(s.skip) : null);
      for (const name of [s.from, s.skip]) if (name && last.get(name) === i) { this.free(held.get(name)); held.delete(name); }
      if (s.after) { const was = out; out = s.after === 'POOL' ? this.pool(was) : this.grow(was); this.free(was); }
      if (i < steps.length - 1) yield out;
      held.set(s.name, out);
    }
    const rgb = new Float32Array(w * h * 3);
    for (let y = 0, q = 0; y < h; y++) for (let x = 0, p = out.at / 4 + (y + 1) * out.line + out.c; x < w; x++, p += out.c) { rgb[q++] = this.f32[p]; rgb[q++] = this.f32[p + 1]; rgb[q++] = this.f32[p + 2]; }
    return rgb;
  }
}

/** The border rows of a tensor, to send: its own first or last, and where its neighbour's go. */
export const borderRow = (engine, t, y) => engine.f32.subarray(t.at / 4 + (y + 1) * t.line, t.at / 4 + (y + 2) * t.line);

// ─────────────── pictures in and out

const puForward = (y) => (y <= 1.57945760e-06 ? 1.41283765e+03 * y : y <= 3.22087631e-02 ? 1.64593172 * y ** 4.31384981e-01 - 2.94139609e-03 : 1.92653254e-01 * Math.log(y + 6.26026094e-03) + 9.98620152e-01);
const puInverse = (x) => (x <= 2.23151711e-03 ? x / 1.41283765e+03 : x <= 3.70974749e-01 ? ((x + 2.94139609e-03) / 1.64593172) ** (1 / 4.31384981e-01) : Math.exp((x - 9.98620152e-01) / 1.92653254e-01) - 6.26026094e-03);
const PU_MAX = puForward(HDR_MAX);
const srgbForward = (y) => (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055);
const srgbInverse = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const sane = (v, low, high) => (v > low ? (v < high ? v : high) : v === v ? low : 0); // eslint-disable-line no-self-compare

/** How much brighter a picture has to be for a middle grey of 0.18: its blocks of at most 16×16 averaged, then their logarithms. */
export function autoExposure({ width: w, height: h, data }) {
  const [bh, bw] = [Math.ceil(h / 16), Math.ceil(w / 16)];
  let [sum, count] = [0, 0];
  for (let i = 0; i < bh; i++) for (let j = 0; j < bw; j++) {
    const [y0, y1, x0, x1] = [Math.floor((i * h) / bh), Math.floor(((i + 1) * h) / bh), Math.floor((j * w) / bw), Math.floor(((j + 1) * w) / bw)];
    let light = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const p = (y * w + x) * 4; light += 0.212671 * sane(data[p], 0, HDR_MAX) + 0.715160 * sane(data[p + 1], 0, HDR_MAX) + 0.072169 * sane(data[p + 2], 0, HDR_MAX); }
    light /= (y1 - y0) * (x1 - x0);
    if (light > 1e-8) { sum += Math.log2(light); count++; }
  }
  return count ? 0.18 / 2 ** (sum / count) : 1;
}

/**
 * What to run for a request: { kind (the weights), channels, curve, scale }. `color`, `albedo`, `normal`: pictures (RGBA floats; normals −1…1); without a
 * colour the albedo or the normals themselves are cleaned. `clean`: the helper passes have no noise.
 */
export function denoiseTask({ color = null, albedo = null, normal = null, hdr = true, clean = false }) {
  const main = color ?? albedo ?? normal;
  if (!main) throw new Error('Nothing to denoise');
  for (const image of [color, albedo, normal]) if (image && (image.width !== main.width || image.height !== main.height)) throw new Error('The pictures to denoise differ in size');
  if (color && normal && !albedo) normal = null;
  const signed = !color && !albedo;
  const light = color ? (hdr ? 'hdr' : 'ldr') : null;
  const kind = !color ? (albedo ? 'alb' : 'nrm') : albedo && normal ? (clean ? `${light}_calb_cnrm` : `${light}_alb_nrm`) : albedo ? `${light}_alb` : light;
  const high = Boolean(color && hdr);
  return { kind, width: main.width, height: main.height, main, albedo: color ? albedo : null, normal: color ? normal : null, curve: signed ? 'LINEAR' : high ? 'PU' : 'SRGB', high, signed, scale: high ? autoExposure(main) : 1 };
}

/** The network's input for rows y0…y1 and columns x0…x1 of a task, in an area of w × h (empty beyond the picture). */
export function taskInput(task, x0, y0, w, h) {
  const { main, albedo, normal, curve, high, signed, scale } = task;
  const channels = 3 + (albedo ? 3 : 0) + (normal ? 3 : 0);
  const out = new Float32Array(w * h * channels);
  const [cols, rows] = [Math.min(w, main.width - x0), Math.min(h, main.height - y0)];
  for (let y = 0; y < rows; y++) {
    let q = y * w * channels;
    let p = ((y0 + y) * main.width + x0) * 4;
    for (let x = 0; x < cols; x++, p += 4) {
      for (let c = 0; c < 3; c++) {
        const v = sane(main.data[p + c] * scale, signed ? -1 : 0, high ? HDR_MAX : 1);
        out[q++] = signed ? v * 0.5 + 0.5 : curve === 'PU' ? puForward(v) / PU_MAX : srgbForward(v);
      }
      if (albedo) for (let c = 0; c < 3; c++) out[q++] = sane(albedo.data[p + c], 0, 1);
      if (normal) for (let c = 0; c < 3; c++) out[q++] = sane(normal.data[p + c], -1, 1) * 0.5 + 0.5;
    }
  }
  return out;
}

/** Puts the network's answer for an area back into a picture: rows y0…y1, columns x0…x1 of it; alpha stays the source's. */
export function taskOutput(task, rgb, area, from, out) {
  const { curve, high, signed, scale, main } = task;
  for (let y = from.y0; y < from.y1; y++) {
    let p = ((y - area.y) * area.w + (from.x0 - area.x)) * 3;
    let q = (y * main.width + from.x0) * 4;
    for (let x = from.x0; x < from.x1; x++, q += 4) {
      for (let c = 0; c < 3; c++) {
        let v = sane(rgb[p++], 0, HDR_MAX);
        v = curve === 'PU' ? puInverse(v * PU_MAX) : curve === 'SRGB' ? srgbInverse(v) : v;
        if (signed) v = v * 2 - 1;
        if (!high) v = Math.min(1, v);
        out.data[q + c] = v / scale;
      }
      out.data[q + 3] = main.data[q + 3];
    }
  }
}

/** Cuts a picture into areas no larger than `most` pixels a side, each with enough around it that the cuts cannot be seen (the answer is the same). */
export function tilesFor(width, height, reach, most) {
  const cut = (length) => {
    const full = Math.ceil(length / ALIGN) * ALIGN;
    if (full <= most) return [{ at: 0, size: full, from: 0, to: length }];
    const inner = Math.max(ALIGN, Math.floor((most - 2 * reach) / ALIGN) * ALIGN);
    const out = [];
    for (let from = 0; from < length; from += inner) {
      const at = Math.max(0, from - reach);
      const to = Math.min(length, from + inner);
      out.push({ at, size: Math.min(full, Math.ceil((to + reach) / ALIGN) * ALIGN) - at, from, to });
    }
    return out;
  };
  const columns = cut(width);
  return cut(height).flatMap((r) => columns.map((c) => ({ x: c.at, y: r.at, w: c.size, h: r.size, from: { x0: c.from, x1: c.to, y0: r.from, y1: r.to } })));
}

/** Denoises in this thread. `engineFor(kind)` gives an Engine for a kind of weights. Returns a new picture. */
export function denoiseNow(request, engineFor, { most = 1024, onProgress = null } = {}) {
  const task = denoiseTask(request);
  const engine = engineFor(task.kind);
  const out = { width: task.width, height: task.height, data: new Float32Array(task.width * task.height * 4) };
  const tiles = tilesFor(task.width, task.height, engine.net.reach, most);
  tiles.forEach((t, i) => {
    const steps = engine.run(taskInput(task, t.x, t.y, t.w, t.h), t.w, t.h);
    let turn;
    do turn = steps.next(); while (!turn.done);
    taskOutput(task, turn.value, t, t.from, out);
    onProgress?.((i + 1) / tiles.length);
  });
  return out;
}

/**
 * The runs a denoise takes, in order: each { name, request } may name the answers of runs before it. Noisy helper passes are cleaned first when the
 * prefilter is ACCURATE; with FAST the network is told that they are noisy; NONE says that they are clean already.
 */
export function denoiseRuns({ color, albedo = null, normal = null, hdr = true, prefilter = 'ACCURATE' }) {
  const runs = [];
  if (prefilter === 'ACCURATE') {
    if (albedo) runs.push({ name: 'albedo', request: () => ({ albedo }) });
    if (albedo && normal) runs.push({ name: 'normal', request: () => ({ normal }) });
  }
  runs.push({ name: 'color', request: (done) => ({ color, albedo: done.albedo ?? albedo, normal: done.normal ?? normal, hdr, clean: prefilter !== 'FAST' }) });
  return runs;
}

/** The file of a kind of weights at a quality. What has no version of its own at a quality takes the middle one. */
const LARGE = new Set(['hdr_calb_cnrm']);
const SMALL = new Set(['hdr', 'hdr_alb', 'hdr_alb_nrm', 'hdr_calb_cnrm']);
export const weightsFile = (kind, quality = 'HIGH') => `rt_${kind}${quality === 'HIGH' && LARGE.has(kind) ? '_large' : quality === 'FAST' && SMALL.has(kind) ? '_small' : ''}.tza`;
