// The compositor on the graphics card. The tree is walked by the same evaluator as on the CPU (groups and all); while it runs, every node that has
// a shader here draws its answer into a floating point texture instead. A picture on the card is read back only when a node without a shader, or with
// inputs its shader does not take, asks for its `data`: that node then runs its CPU function, and its answer is sent up again when it is needed.
import { NODE_TYPES, evalCompositor } from '../core/nodes.js';
import { parseCurve } from '../core/nodes-comp.js';
import { cryptoHash } from '../core/passes.js';
import { clipCamera, distortPoint, undistortPoint } from '../core/lensdist.js';
import { fillCoverage } from '../core/mask.js';
import { screenColours } from '../core/nodes-clip.js';
import { fitHomography } from '../core/camsolve.js';
import { stabilizationAt } from '../core/tracktools.js';

/** Nodes that stay on the CPU, and why. */
export const CPU_NODES = {
  CMP_RENDER_LAYERS: 'hands out pictures that are there already', CMP_OUTPUT: 'hands on its input', CMP_VIEWER: 'hands on its input', CMP_SWITCH: 'picks one of its inputs, no work',
  CMP_MOVIE_CLIP: 'a decoded picture, only made to fit', CMP_MASK: 'drawn from its curves', CMP_TRACK_POS: 'a few numbers',
  CMP_DOUBLE_EDGE: 'its distances go from pixel to pixel in order, forwards and then backwards',
};

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform ivec2 size;
out vec4 o;
vec4 px(sampler2D s, ivec2 q) { return texelFetch(s, q, 0); }
vec4 edge(sampler2D s, ivec2 q) { return texelFetch(s, clamp(q, ivec2(0), textureSize(s, 0) - 1), 0); }
bool inside(ivec2 q, ivec2 n) { return q.x >= 0 && q.y >= 0 && q.x < n.x && q.y < n.y; }
vec4 smp(sampler2D s, vec2 q, bool hold) {
  vec2 b = floor(q), f = q - b;
  ivec2 c = ivec2(clamp(b, vec2(-4.0), vec2(textureSize(s, 0)) + 4.0)), n = textureSize(s, 0);
  vec4 sum = vec4(0.0);
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
    float k = (i == 1 ? f.x : 1.0 - f.x) * (j == 1 ? f.y : 1.0 - f.y);
    if (k <= 0.0) continue;
    ivec2 t = c + ivec2(i, j);
    if (hold) t = clamp(t, ivec2(0), n - 1); else if (!inside(t, n)) continue;
    sum += texelFetch(s, t, 0) * k;
  }
  return sum;
}
float ramp(float a, float b, float x) { return b <= a ? float(x >= b) : clamp((x - a) / (b - a), 0.0, 1.0); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float rem(float a, float b) { return a - b * trunc(a / b); }
float power(float x, float g) { return x <= 0.0 ? (g == 0.0 ? 1.0 : 0.0) : pow(x, g); }
vec3 power(vec3 c, vec3 g) { return vec3(power(c.x, g.x), power(c.y, g.y), power(c.z, g.z)); }
vec3 toHsv(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), d = hi - lo, h = 0.0;
  if (d > 1e-9) {
    if (hi == c.r) { h = (c.g - c.b) / d; if (c.g < c.b) h += 6.0; } else if (hi == c.g) h = (c.b - c.r) / d + 2.0; else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, hi > 0.0 ? d / hi : 0.0, hi);
}
vec3 fromHsv(vec3 c) {
  float i = floor(c.x * 6.0), f = c.x * 6.0 - i, p = c.z * (1.0 - c.y), q = c.z * (1.0 - f * c.y), t = c.z * (1.0 - (1.0 - f) * c.y);
  int k = int(rem(rem(i, 6.0) + 6.0, 6.0) + 0.5) % 6;
  return k == 0 ? vec3(c.z, t, p) : k == 1 ? vec3(q, c.z, p) : k == 2 ? vec3(p, c.z, t) : k == 3 ? vec3(p, q, c.z) : k == 4 ? vec3(t, p, c.z) : vec3(c.z, p, q);
}
vec3 ycc(vec3 c) { return vec3(dot(c, vec3(0.299, 0.587, 0.114)), dot(c, vec3(-0.168736, -0.331264, 0.5)), dot(c, vec3(0.5, -0.418688, -0.081312))); }
`;

const isImage = (x) => Boolean(x) && typeof x === 'object' && x.width > 0 && x.height > 0 && 'data' in x;
const same = (a, b) => a.width === b.width && a.height === b.height;
/** Thrown by a shader node that cannot take what it was given: the CPU function runs instead. */
const CPU = Symbol('run on the CPU');
const PIXEL = 16;

/** A picture on the card. `data` reads it back, once. */
class GpuImage {
  constructor(card, width, height) { this.card = card; this.width = width; this.height = height; this.held = null; }
  get data() { return (this.held ??= this.card.read(this)); }
}

class Card {
  constructor() {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL 2 is not available');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('floating point render targets are not available');
    this.gl = gl;
    this.maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.programs = new Map();
    this.live = new Map();
    this.free = [];
    this.bytes = 0;
    this.budget = 900e6;
    this.clock = 0;
    this.frame = gl.createFramebuffer();
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.vertex = this.compile(gl.VERTEX_SHADER, '#version 300 es\nlayout(location = 0) in vec2 at; void main() { gl_Position = vec4(at, 0.0, 1.0); }');
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.reset();
  }

  reset() { this.report = { gpu: [], cpu: [], failed: [], uploads: 0, downloads: 0, passes: 0 }; }

  compile(type, source) {
    const { gl } = this;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`compositor shader: ${gl.getShaderInfoLog(shader)}`);
    return shader;
  }

  program(source) {
    let held = this.programs.get(source);
    if (held) return held;
    const { gl } = this;
    const p = gl.createProgram();
    const fragment = this.compile(gl.FRAGMENT_SHADER, source);
    gl.attachShader(p, this.vertex);
    gl.attachShader(p, fragment);
    gl.linkProgram(p);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`compositor shader: ${gl.getProgramInfoLog(p)}`);
    held = { p, at: new Map() };
    this.programs.set(source, held);
    return held;
  }

  /** A texture of this size; over the budget, what has waited longest is read back and let go. */
  take(width, height, pinned) {
    const { gl } = this;
    if (width > this.maxSize || height > this.maxSize) throw CPU;
    const i = this.free.findIndex((f) => f.width === width && f.height === height);
    if (i >= 0) return this.free.splice(i, 1)[0].tex;
    const size = width * height * PIXEL;
    while (this.bytes + size > this.budget && this.free.length) { const f = this.free.pop(); gl.deleteTexture(f.tex); this.bytes -= f.width * f.height * PIXEL; }
    while (this.bytes + size > this.budget) {
      let oldest = null;
      for (const entry of this.live.values()) if (!pinned.includes(entry.image) && (!oldest || entry.used < oldest.used)) oldest = entry;
      if (!oldest) break;
      if (oldest.image instanceof GpuImage) void oldest.image.data;
      this.live.delete(oldest.image);
      gl.deleteTexture(oldest.tex);
      this.bytes -= oldest.image.width * oldest.image.height * PIXEL;
    }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, width, height);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.bytes += size;
    return tex;
  }

  /** The texture of any picture, sent up when it is not on the card. */
  texture(image, pinned) {
    let entry = this.live.get(image);
    if (!entry) {
      const { gl } = this;
      const data = image.data instanceof Float32Array ? image.data : Float32Array.from(image.data);
      const tex = this.take(image.width, image.height, pinned);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, image.width, image.height, gl.RGBA, gl.FLOAT, data);
      this.report.uploads++;
      entry = { image, tex };
      this.live.set(image, entry);
    }
    entry.used = ++this.clock;
    return entry.tex;
  }

  /** Lets go of a picture nothing will ask for again: the steps inside one node. */
  drop(...images) {
    for (const image of images) {
      const entry = this.live.get(image);
      if (!entry) continue;
      this.live.delete(image);
      this.free.push({ tex: entry.tex, width: image.width, height: image.height });
    }
  }

  read(image) {
    const { gl } = this;
    const entry = this.live.get(image);
    if (!entry) throw new Error('the picture is gone from the card');
    const data = new Float32Array(image.width * image.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, entry.tex, 0);
    gl.readPixels(0, 0, image.width, image.height, gl.RGBA, gl.FLOAT, data);
    if (image.width * image.height > 1) this.report.downloads++;
    return data;
  }

  /**
   * One pass: `body` sets `o` for the pixel `p` (rows from the top). `images` become samplers; `values` become uniforms: a number is a float, up to four
   * of them a vector, a longer typed array an array of vec4. `cost`: texture reads per pixel, so that a heavy pass is sent in strips and the driver
   * never takes the card for hung.
   */
  draw(body, { images = {}, values = {}, width, height, functions = '', cost = 1 } = {}) {
    const { gl } = this;
    const names = Object.keys(images);
    const first = images[names[0]];
    const [w, h] = [width ?? first.width, height ?? first.height];
    const declare = Object.entries(values).map(([k, v]) => (typeof v === 'number' ? `uniform float ${k};` : v.length > 4 ? `uniform vec4 ${k}[${v.length / 4}];` : `uniform vec${v.length} ${k};`)).join('\n');
    const { p, at } = this.program(`${HEAD}${names.map((n) => `uniform sampler2D ${n};`).join('\n')}\n${declare}\n${functions}\nvoid main() { ivec2 p = ivec2(gl_FragCoord.xy); ${body} }`);
    const place = (name) => { if (!at.has(name)) at.set(name, gl.getUniformLocation(p, name)); return at.get(name); };
    const pinned = Object.values(images);
    const textures = names.map((n) => this.texture(images[n], pinned));
    const out = new GpuImage(this, w, h);
    const tex = this.take(w, h, pinned);
    this.live.set(out, { image: out, tex, used: ++this.clock });
    gl.useProgram(p);
    names.forEach((n, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, textures[i]); gl.uniform1i(place(n), i); });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform2i(place('size'), w, h);
    for (const [k, v] of Object.entries(values)) {
      if (typeof v === 'number') gl.uniform1f(place(k), v);
      else if (v.length > 4) gl.uniform4fv(place(k), v instanceof Float32Array ? v : new Float32Array(v));
      else gl[`uniform${v.length}f`](place(k), ...v);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h);
    const strips = Math.max(1, Math.min(h, Math.ceil((w * h * cost) / 2.5e8)));
    if (strips > 1) gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < strips; i++) {
      if (strips > 1) { const y = Math.floor((i * h) / strips); gl.scissor(0, y, w, Math.floor(((i + 1) * h) / strips) - y); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (strips > 1) gl.flush();
    }
    if (strips > 1) gl.disable(gl.SCISSOR_TEST);
    this.report.passes++;
    return out;
  }

  /** Everything off the card again, its programs kept for the next run. */
  clear() {
    for (const entry of this.live.values()) this.gl.deleteTexture(entry.tex);
    for (const f of this.free) this.gl.deleteTexture(f.tex);
    this.live.clear();
    this.free = [];
    this.bytes = 0;
  }
}

// ─────────────── steps that several nodes share

/** Three box blurs each way, as the CPU has it. */
function blur(card, image, radius) {
  const r = Math.max(0, Math.round(radius));
  if (!r) return image;
  let from = image;
  for (let i = 0; i < 6; i++) {
    const to = card.draw('vec4 s = vec4(0.0); int r = int(R); for (int i = -r; i <= r; i++) s += edge(A, p + i * ivec2(way)); o = s / float(2 * r + 1);', { images: { A: from }, values: { R: r, way: i % 2 ? [0, 1] : [1, 0] }, cost: 2 * r + 1 });
    if (from !== image) card.drop(from);
    from = to;
  }
  return from;
}

/** Grown or shrunk by a round brush. The plain brush reads each of its rows as two runs whose largest value is known beforehand. */
function dilate(card, image, distance, soft) {
  const r = Math.min(64, Math.abs(Math.round(distance)));
  if (!r) return image;
  const grow = distance > 0 ? 1 : 0;
  if (soft) {
    return card.draw(`int r = int(R); float best = px(A, p).r;
      for (int j = -r; j <= r; j++) for (int i = -r; i <= r; i++) {
        if (i * i + j * j > r * r) continue;
        ivec2 q = p + ivec2(i, j);
        if (!inside(q, size)) continue;
        float k = 1.0 - length(vec2(i, j)) / (R + 1.0), v = px(A, q).r;
        best = grow > 0.5 ? max(best, v * k) : min(best, 1.0 - (1.0 - v) * k);
      }
      o = vec4(vec3(best), 1.0);`, { images: { A: image }, values: { R: r, grow }, cost: (2 * r + 1) ** 2 });
  }
  // Runs of 1, 2, 4 … 128 pixels to the right of each pixel: four lengths to a texture.
  const runs = [card.draw(`float v = px(A, p).r, w = 0.0; o = vec4(v); float s = grow > 0.5 ? 1.0 : -1.0;
    for (int i = 1; i < 8; i++) { if (p.x + i < size.x) v = s * max(s * v, s * px(A, p + ivec2(i, 0)).r); if (i == 1) o.g = v; if (i == 3) o.b = v; if (i == 7) o.a = v; }`, { images: { A: image }, values: { grow }, cost: 8 })];
  if (2 * r + 1 >= 16) {
    runs.push(card.draw(`float s = grow > 0.5 ? 1.0 : -1.0, v = px(A, p).a; o = vec4(v);
      for (int i = 1; i < 16; i++) { ivec2 q = p + ivec2(i * 8, 0); if (q.x < size.x) v = s * max(s * v, s * px(A, q).a); if (i == 1) o.r = v; if (i == 3) o.g = v; if (i == 7) o.b = v; if (i == 15) o.a = v; }`, { images: { A: runs[0] }, values: { grow }, cost: 16 }));
  }
  const out = card.draw(`int r = int(R); float s = grow > 0.5 ? 1.0 : -1.0, best = px(A, p).r;
    for (int j = -r; j <= r; j++) {
      int y = p.y + j;
      if (y < 0 || y >= size.y) continue;
      int half_ = int(floor(sqrt(float(r * r - j * j)) + 1e-4));
      int a = max(0, p.x - half_), b = min(size.x - 1, p.x + half_), n = b - a + 1, k = 0;
      while ((2 << k) <= n) k++;
      best = s * max(s * best, max(s * run(ivec2(a, y), k), s * run(ivec2(b - (1 << k) + 1, y), k)));
    }
    o = vec4(vec3(best), 1.0);`, {
    images: { A: image, L0: runs[0], ...(runs[1] ? { L1: runs[1] } : {}) }, values: { R: r, grow }, cost: 2 * (2 * r + 1),
    functions: `float run(ivec2 q, int k) { return k < 4 ? px(L0, q)[k] : ${runs[1] ? 'px(L1, q)[k - 4]' : '0.0'}; }`,
  });
  card.drop(...runs);
  return out;
}

/** The smallest and largest of a channel over the picture, by what `pick` makes of a pixel (two numbers: for the least and for the most). */
function range(card, image, pick) {
  let from = card.draw(`vec4 c = px(A, p); o = vec4(0.0); o.rg = ${pick};`, { images: { A: image } });
  while (from.width > 1 || from.height > 1) {
    const to = card.draw('o = vec4(1e38, -1e38, 0.0, 1.0); for (int j = 0; j < 8; j++) for (int i = 0; i < 8; i++) { ivec2 q = p * 8 + ivec2(i, j); if (!inside(q, textureSize(A, 0))) continue; vec2 v = px(A, q).rg; o.r = min(o.r, v.r); o.g = max(o.g, v.g); }',
      { images: { A: from }, width: Math.ceil(from.width / 8), height: Math.ceil(from.height / 8), cost: 64 });
    card.drop(from);
    from = to;
  }
  const [lo, hi] = from.data;
  card.drop(from);
  return [lo, hi];
}

const KERNELS = {
  SOFTEN: [1, 2, 1, 2, 4, 2, 1, 2, 1].map((x) => x / 16), BOX_SHARPEN: [-1, -1, -1, -1, 9, -1, -1, -1, -1], DIAMOND_SHARPEN: [0, -1, 0, -1, 5, -1, 0, -1, 0],
  LAPLACE: [-1, -1, -1, -1, 8, -1, -1, -1, -1].map((x) => x / 8), SOBEL: [1, 0, -1, 2, 0, -2, 1, 0, -1], PREWITT: [1, 0, -1, 1, 0, -1, 1, 0, -1], KIRSCH: [5, -3, -3, 5, 0, -3, 5, -3, -3], SHADOW: [1, 2, 1, 0, 1, 0, -1, -2, -1],
};
const BLENDS = {
  MIX: 'b', ADD: 'a + b', MULTIPLY: 'a * b', SCREEN: '1.0 - (1.0 - a) * (1.0 - b)', SUBTRACT: 'a - b', OVERLAY: 'mix(1.0 - 2.0 * (1.0 - a) * (1.0 - b), 2.0 * a * b, vec3(lessThan(a, vec3(0.5))))',
  DARKEN: 'min(a, b)', LIGHTEN: 'max(a, b)', DIFFERENCE: 'abs(a - b)',
};
const CHANNEL = { R: 0, G: 1, B: 2 };

/** A node's inputs, taken only as what its shader can use. */
function reader(input, node, ctx) {
  const image = (name) => { const x = input(name); if (!isImage(x)) throw CPU; return x; };
  return {
    node, ctx, image,
    maybe: (name) => { const x = input(name); if (x == null) return null; if (!isImage(x)) throw CPU; return x; },
    num: (name) => { const x = input(name); if (typeof x !== 'number' || !Number.isFinite(x)) throw CPU; return x; },
    color: (name) => { const x = input(name); if (!Array.isArray(x) || x.length < 3 || x.some((v) => !Number.isFinite(v))) throw CPU; return x.slice(0, 3); },
    /** One of a property's options that has a shader. */
    option: (name, def, known) => { const x = node.values?.[name] ?? def; if (!(x in known)) throw CPU; return x; },
  };
}
const like = (a, ...others) => { for (const b of others) if (b && !same(a, b)) throw CPU; };
/** Outputs drawn only when something asks for them. */
const lazy = (makers) => { const out = {}; for (const [name, make] of Object.entries(makers)) { let held; Object.defineProperty(out, name, { enumerable: true, get: () => (held ??= make()) }); } return out; };

/** The clip a node names, or the document's first, and the frame of it that is shown: as nodes-clip.js finds them. */
const clipOf = (r) => { const clips = (r.ctx.doc?.clips ?? []).filter((c) => c.kind !== 'SOUND'); const id = r.node.values?.clip; return clips.find((c) => c.id === id) ?? (id ? null : clips[0]) ?? null; };
const frameIn = (clip, r) => Math.max(0, Math.min(((clip.kind === 'IMAGES' ? clip.frames?.length : clip.length) ?? 0) - 1, Math.round(r.ctx.frame ?? r.ctx.doc?.frame ?? 1) - (clip.start ?? 1)));
const lensMaps = new Map();
/** Where each pixel is read from when a lens's bend is taken out or put in: worked out once, in double precision, and kept for the last few. */
function lensMap(camera, clip, width, height, direction) {
  const key = JSON.stringify([camera, clip.width, clip.height, width, height, direction]);
  if (!lensMaps.has(key)) {
    const [sx, sy] = [width / (clip.width || width), height / (clip.height || height)];
    const own = { ...camera, aspect: ((camera.aspect || 1) * sy) / sx, cx: camera.cx == null ? null : camera.cx * sx, cy: camera.cy == null ? null : camera.cy * sy };
    const at = (direction ?? 'UNDISTORT') === 'UNDISTORT' ? distortPoint : undistortPoint;
    const data = new Float32Array(width * height * 4);
    for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) { const q = at(own, width, height, [x + 0.5, y + 0.5]); data[o] = q[0]; data[o + 1] = q[1]; }
    if (lensMaps.size >= 2) lensMaps.delete(lensMaps.keys().next().value);
    lensMaps.set(key, { width, height, data });
  }
  return lensMaps.get(key);
}

const pointwise = (code, read = () => ({})) => (card, r) => ({ Image: card.draw(`vec4 c = px(A, p); ${code}`, { images: { A: r.image('Image') }, values: read(r) }) });
/** A keyer: `code` sets `k`, how much of the pixel `c` stays. */
const keyer = (code, read, { functions = '', images = () => ({}) } = {}) => (card, r) => {
  const A = r.image('Image');
  const more = images(r, A);
  const matte = card.draw(`vec4 c = px(A, p); float k = 1.0; ${code} o = vec4(vec3(clamp(k, 0.0, 1.0)), 1.0);`, { images: { A, ...more }, values: read(r), functions });
  return lazy({ Matte: () => matte, Image: () => card.draw('o = px(A, p) * px(M, p).r;', { images: { A, M: matte } }) });
};
const around = (channel) => { const k = CHANNEL[channel] ?? 1; return [k, (k + 1) % 3, (k + 2) % 3]; };

const shapeMask = (test, boxed) => (card, r) => {
  const had = r.maybe('Mask');
  const base = had ?? r.ctx.render;
  if (!isImage(base)) throw CPU;
  const [v, cx, cy, w, h, a] = ['Value', 'X', 'Y', 'Width', 'Height', 'Angle'].map(r.num);
  const op = { ADD: 0, SUBTRACT: 1, MULTIPLY: 2, NOT: 3 }[r.option('operation', 'ADD', { ADD: 1, SUBTRACT: 1, MULTIPLY: 1, NOT: 1 })];
  const { width: W, height: H } = base;
  let on = `vec2 d = vec2((float(p.x) + 0.5) / float(size.x) - mid.x, ((float(size.y - p.y) - 0.5) / float(size.y) - mid.y) * (float(size.y) / float(size.x)));
    float x = (d.x * turn.x + d.y * turn.y) / half_.x, y = (-d.x * turn.y + d.y * turn.x) / half_.y; bool on = ${test};`;
  let bounds = [0, 0, 0, 0];
  if (boxed && a === 0) {
    // Upright, its edges are found in full precision here, so that one lying right on a pixel's centre falls on the same side.
    const span = (n, hit) => { let [lo, hi] = [n, -1]; for (let i = 0; i < n; i++) if (hit(i)) { lo = Math.min(lo, i); hi = i; } return [lo, hi]; };
    const [x0, x1] = span(W, (x) => Math.abs(((x + 0.5) / W - cx) / (w / 2)) <= 1);
    const [y0, y1] = span(H, (y) => Math.abs((((H - y - 0.5) / H - cy) * (H / W)) / (h / 2)) <= 1);
    bounds = [x0, x1, y0, y1];
    on = 'vec2 q = vec2(p); bool on = q.x >= bounds.x && q.x <= bounds.y && q.y >= bounds.z && q.y <= bounds.w;';
  }
  return { Mask: card.draw(`${on} float was = had * px(A, p).r, v = value; int op = int(kind);
    float m = op == 1 ? (on ? max(0.0, was - v) : was) : op == 2 ? (on ? was * v : 0.0) : op == 3 ? (on ? (was > 0.0 ? 0.0 : v) : was) : (on ? max(was, v) : was);
    o = vec4(vec3(m), 1.0);`, { images: { A: base }, values: { value: v, mid: [cx, cy], half_: [w / 2, h / 2], turn: [Math.cos(a), Math.sin(a)], had: had ? 1 : 0, kind: op, bounds } }) };
};

const MAX_POINTS = 32;
/** A colour curve's points with the slopes of `curveAt`, four numbers each: x, y, slope on the left, slope on the right. */
function curveTable(text) {
  const p = parseCurve(text).sort((a, b) => a[0] - b[0]);
  if (p.length > MAX_POINTS || p.flat().some((x) => !Number.isFinite(x))) throw CPU;
  const slope = (q, r) => (r[1] - q[1]) / Math.max(1e-9, r[0] - q[0]);
  const tan = (u, v) => (u * v <= 0 ? 0 : (2 * u * v) / (u + v));
  const out = new Float32Array(MAX_POINTS * 4).fill(3e38);
  p.forEach((q, i) => {
    const s = i + 1 < p.length ? slope(q, p[i + 1]) : 0;
    const before = i > 0 ? slope(p[i - 1], q) : 0;
    out.set([q[0], q[1], i + 1 < p.length ? tan(before, s) : before, i > 0 ? tan(before, s) : s], i * 4);
  });
  return { table: out, count: p.length };
}
const CURVE = (name) => `float ${name}(float x) {
  int n = int(${name}N);
  if (x <= ${name}T[0].x) return ${name}T[0].y;
  if (x >= ${name}T[n - 1].x) return ${name}T[n - 1].y;
  int i = 0;
  for (int k = 0; k < n; k++) if (${name}T[k].x > x) { i = k - 1; break; }
  vec4 a = ${name}T[i], b = ${name}T[i + 1];
  float w = b.x - a.x, t = (x - a.x) / w, u = 1.0 - t;
  return a.y * (1.0 + 2.0 * t) * u * u + a.w * w * t * u * u + b.y * t * t * (3.0 - 2.0 * t) + b.z * w * t * t * (t - 1.0);
}`;

/** node type → (card, inputs) => outputs. */
export const GPU_NODES = {
  // ─────────────── colour
  CMP_BRIGHT: pointwise('o = vec4((c.rgb - 0.5) * f + 0.5 + b, c.a);', (r) => ({ b: r.num('Bright'), f: 1 + r.num('Contrast') })),
  CMP_HSV: pointwise('vec3 h = toHsv(max(vec3(0.0), c.rgb)); o = vec4(fromHsv(vec3(rem(h.x + v.x - 0.5 + 1.0, 1.0), clamp(h.y * v.y, 0.0, 1.0), h.z * v.z)), c.a);', (r) => ({ v: [r.num('Hue'), r.num('Saturation'), r.num('Value')] })),
  CMP_INVERT: pointwise('o = vec4(1.0 - c.rgb, c.a);'),
  CMP_MIX: (card, r) => {
    const [A, B] = [r.image('A'), r.maybe('B')];
    if (!B) return { Image: A };
    like(A, B);
    const blend = BLENDS[r.option('blend', 'MIX', BLENDS)];
    return { Image: card.draw(`vec4 c = px(A, p); vec3 a = c.rgb, b = px(B, p).rgb; o = vec4(a + (${blend} - a) * t, c.a);`, { images: { A, B }, values: { t: Math.max(0, Math.min(1, r.num('Fac'))) } }) };
  },
  CMP_ALPHA_OVER: (card, r) => {
    const [A, B] = [r.image('Image'), r.maybe('Foreground')];
    if (!B) return { Image: A };
    like(A, B);
    return { Image: card.draw('vec4 c = px(A, p), f = px(B, p); float a = f.a * k; o = vec4(f.rgb * k + c.rgb * (1.0 - a), a + c.a * (1.0 - a));', { images: { A, B }, values: { k: Math.max(0, Math.min(1, r.num('Fac'))) } }) };
  },
  CMP_GAMMA: (card, r) => { const g = r.num('Gamma'); if (g < 0) throw CPU; return pointwise('o = vec4(power(c.rgb, vec3(g)), c.a);', () => ({ g }))(card, r); },
  CMP_COLOR_BALANCE: pointwise('o = vec4(power(max(vec3(0.0), c.rgb * (2.0 - lift) + lift - 1.0), inv) * gain, c.a);', (r) => ({ lift: r.color('Lift'), inv: r.color('Gamma').map((g) => 1 / Math.max(1e-3, g)), gain: r.color('Gain') })),
  CMP_TONEMAP: pointwise('vec3 v = max(vec3(0.0), c.rgb) * key; o = vec4(v / (1.0 + v), c.a);', (r) => ({ key: r.num('Key') })),
  CMP_EXPOSURE: pointwise('o = vec4(c.rgb * k, c.a);', (r) => ({ k: 2 ** r.num('Exposure') })),
  // x times the steps is worked out in two halves: a colour right below a step must not be rounded up onto it.
  CMP_POSTERIZE: (card, r) => {
    const s = Math.max(2, Math.min(1024, r.num('Steps')));
    const hi = new Float32Array(new Uint32Array([new Uint32Array(new Float32Array([s]).buffer)[0] & 0xfffff000]).buffer)[0];
    return { Image: card.draw('vec4 c = px(A, p); o = vec4(level(c.r), level(c.g), level(c.b), c.a);', { images: { A: r.image('Image') }, values: { sh: hi, sl: s - hi, s }, functions: `float level(float x) {
      float xh = uintBitsToFloat(floatBitsToUint(x) & 0xfffff000u), xl = x - xh, n = floor(x * s + 0.5);
      float d = (((xh * sh - n) + xh * sl) + xl * sh) + xl * sl;
      return (d < 0.0 ? n - 1.0 : n) / s;
    }` }) };
  },
  CMP_CURVES: (card, r) => {
    const t = ['curve', 'curveR', 'curveG', 'curveB'].map((k) => curveTable(r.node.values?.[k]));
    return { Image: card.draw('vec4 c = px(A, p); o = vec4(c.rgb + (vec3(all_(red(c.r)), all_(green(c.g)), all_(blue(c.b))) - c.rgb) * k, c.a);', {
      images: { A: r.image('Image') }, values: { k: r.num('Fac'), ...Object.fromEntries(['all_', 'red', 'green', 'blue'].flatMap((n, i) => [[`${n}T`, t[i].table], [`${n}N`, t[i].count]])) }, functions: ['all_', 'red', 'green', 'blue'].map(CURVE).join('\n'),
    }) };
  },
  CMP_COLOR_CORRECTION: pointwise(`float l = lum(c.rgb), s = 1.0 - ramp(0.1, 0.3, l), h = ramp(0.6, 0.8, l), zone = s * z.x + h * z.z + (1.0 - s - h) * z.y;
    o = vec4(power(max(vec3(0.0), ((l + (c.rgb - l) * m.x - 0.5) * m.y + 0.5) * m.z * zone + m.w), vec3(inv)), c.a);`,
  (r) => ({ m: ['Saturation', 'Contrast', 'Gain', 'Lift'].map(r.num), z: ['Shadows', 'Midtones', 'Highlights'].map(r.num), inv: 1 / Math.max(1e-3, r.num('Gamma')) })),
  CMP_VIGNETTE: pointwise('vec2 d = vec2(p) / vec2(size) - 0.5; o = vec4(c.rgb * (1.0 - k * min(1.0, dot(d, d) * 2.0)), c.a);', (r) => ({ k: r.num('Amount') })),
  CMP_Z_COMBINE: (card, r) => {
    const [A, ZA, B, ZB] = [r.image('Image A'), r.maybe('Depth A'), r.maybe('Image B'), r.maybe('Depth B')];
    if (!B || !ZA || !ZB) return { Image: A };
    like(A, ZA, B, ZB);
    return { Image: card.draw('vec4 c = px(A, p); o = px(ZB, p).r < px(ZA, p).r ? vec4(px(B, p).rgb, c.a) : c;', { images: { A, ZA, B, ZB } }) };
  },
  // ─────────────── filters
  CMP_BLUR: (card, r) => ({ Image: blur(card, r.image('Image'), r.num('Size')) }),
  CMP_GLARE: (card, r) => {
    const A = r.image('Image');
    const bright = card.draw('vec4 c = px(A, p); o = vec4(lum(c.rgb) > limit ? c.rgb : vec3(0.0), c.a);', { images: { A }, values: { limit: r.num('Threshold') } });
    const B = blur(card, bright, r.num('Size'));
    const out = card.draw('vec4 c = px(A, p); o = vec4(c.rgb + px(B, p).rgb * k, c.a);', { images: { A, B }, values: { k: r.num('Strength') } });
    card.drop(bright, B);
    return { Image: out };
  },
  CMP_SHARPEN: (card, r) => {
    const A = r.image('Image');
    const B = blur(card, A, 1);
    const out = card.draw('vec4 c = px(A, p); o = vec4(c.rgb + (c.rgb - px(B, p).rgb) * k, c.a);', { images: { A, B }, values: { k: r.num('Fac') } });
    card.drop(B);
    return { Image: out };
  },
  CMP_DENOISE: (card, r) => { if (r.node.values?.method === 'NEURAL' && r.ctx.denoiser) throw CPU; const s = Math.max(1e-4, r.node.values?.method === 'NEURAL' ? r.node.values.Strength ?? 0.1 : r.num('Strength')); return { Image: card.draw(`vec4 c = px(A, p); vec3 sum = vec3(0.0); float total = 0.0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { ivec2 q = p + ivec2(i, j); if (!inside(q, size)) continue; vec3 v = px(A, q).rgb, d = v - c.rgb; float w = exp(-dot(d, d) / (s * s)); sum += v * w; total += w; }
    o = vec4(sum / total, c.a);`, { images: { A: r.image('Image') }, values: { s }, cost: 25 }) }; },
  CMP_DEFOCUS: (card, r) => {
    const [A, Z] = [r.image('Image'), r.maybe('Depth')];
    if (!Z) return { Image: A };
    like(A, Z);
    const size = Math.max(0, r.num('Size'));
    const [B, C] = [blur(card, A, size / 2), blur(card, A, size)];
    const out = card.draw('vec4 c = px(A, p); float d = px(Z, p).r, k = abs(d) >= 1e30 ? 1.0 : clamp(abs(d - focus) / range, 0.0, 1.0); vec3 a = px(B, p).rgb, b = px(C, p).rgb; o = vec4(k < 0.5 ? c.rgb + (a - c.rgb) * k * 2.0 : a + (b - a) * (k - 0.5) * 2.0, c.a);',
      { images: { A, Z, B, C }, values: { focus: r.num('Focus'), range: Math.max(1e-3, r.num('Range')) } });
    for (const x of [B, C]) if (x !== A) card.drop(x);
    return { Image: out };
  },
  CMP_FILTER: (card, r) => {
    const type = r.option('type', 'SOFTEN', KERNELS);
    const k = KERNELS[type];
    return { Image: card.draw(`vec4 c = px(A, p); vec3 a = vec3(0.0), b = vec3(0.0);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec3 v = edge(A, p + ivec2(i, j)).rgb; a += v * K((j + 1) * 3 + i + 1); b += v * K((i + 1) * 3 + j + 1); }
      if (edges > 0.5) a = sqrt(a * a + b * b);
      o = vec4(c.rgb + (a - c.rgb) * fac, c.a);`, { images: { A: r.image('Image') }, values: { k: new Float32Array([...k, 0, 0, 0]), edges: ['SOBEL', 'PREWITT', 'KIRSCH'].includes(type) ? 1 : 0, fac: Math.max(0, Math.min(1, r.num('Fac'))) }, functions: 'float K(int i) { return k[i / 4][i % 4]; }', cost: 9 }) };
  },
  CMP_BILATERAL: (card, r) => {
    const A = r.image('Image');
    const by = r.maybe('Determinator');
    const B = by && by.width * by.height === A.width * A.height ? by : A;
    like(A, B);
    const R = Math.max(0, Math.min(24, Math.round(r.num('Size'))));
    return { Image: card.draw(`int r = int(R); vec3 m = px(B, p).rgb; vec4 sum = vec4(0.0); float total = 0.0;
      for (int j = -r; j <= r; j++) for (int i = -r; i <= r; i++) { ivec2 q = p + ivec2(i, j); if (!inside(q, size)) continue; vec3 d = px(B, q).rgb - m; float k = exp(-dot(d, d) / s - float(i * i + j * j) / far); total += k; sum += px(A, q) * k; }
      o = sum / total;`, { images: { A, B }, values: { R, s: 2 * Math.max(1e-3, r.num('Threshold')) ** 2, far: 0.5 * (R + 1) ** 2 }, cost: 2 * (2 * R + 1) ** 2 }) };
  },
  CMP_DIRECTIONAL_BLUR: (card, r) => {
    const A = r.image('Image');
    const { width: w, height: h } = A;
    const size = Math.hypot(w, h);
    const [distance, angle, spin, zoom] = ['Distance', 'Angle', 'Spin', 'Zoom'].map(r.num);
    const n = Math.max(1, Math.min(64, Math.ceil(Math.abs(distance) * size + (Math.abs(spin) + Math.abs(zoom)) * size * 0.5)));
    const steps = new Float32Array(64 * 4);
    for (let i = 0; i < n; i++) { const t = n === 1 ? 0 : i / (n - 1); steps.set([Math.cos(spin * t), Math.sin(spin * t), 1 + zoom * t, t], i * 4); }
    return { Image: card.draw(`vec4 sum = vec4(0.0);
      for (int i = 0; i < int(n); i++) { vec4 s = steps[i]; vec2 u = (vec2(p) - mid) / s.z; sum += smp(A, mid + vec2(u.x * s.x - u.y * s.y, u.x * s.y + u.y * s.x) - way * s.w, true); }
      o = sum / n;`, { images: { A }, values: { n, steps, mid: [r.num('X') * w, (1 - r.num('Y')) * h], way: [Math.cos(angle) * distance * size, -Math.sin(angle) * distance * size] }, cost: n * 4 }) };
  },
  CMP_VECTOR_BLUR: (card, r) => {
    const [A, S] = [r.image('Image'), r.maybe('Speed')];
    if (!S) return { Image: A };
    like(A, S);
    const n = Math.max(1, Math.min(128, Math.round(r.num('Samples'))));
    return { Image: card.draw(`vec2 v = px(S, p).rg * vec2(shutter, -shutter);
      if (abs(v.x) + abs(v.y) < 0.25) { o = px(A, p); return; }
      vec4 sum = vec4(0.0);
      for (int i = 0; i < int(n); i++) sum += smp(A, vec2(p) + v * ((float(i) + 0.5) / n - 0.5), true);
      o = sum / n;`, { images: { A, S }, values: { n, shutter: r.num('Shutter') }, cost: n * 4 }) };
  },
  CMP_BOKEH_BLUR: (card, r) => {
    const A = r.image('Image');
    const given = r.maybe('Mask');
    const M = given && given.width * given.height === A.width * A.height ? given : null;
    if (M) like(A, M);
    const R = Math.max(0, Math.min(40, r.num('Size')));
    const blades = Math.round(r.num('Blades'));
    const turn = r.num('Angle');
    // The lens opening as one run of pixels to a row.
    const rows = [];
    let count = 0;
    for (let j = -Math.ceil(R); j <= R; j++) {
      const hits = [];
      for (let i = -Math.ceil(R); i <= R; i++) {
        let reach = R;
        if (blades >= 3) { const a = (2 * Math.PI) / blades; const t = ((((Math.atan2(j, i) - turn) % a) + a) % a) - a / 2; reach = (R * Math.cos(a / 2)) / Math.cos(t); }
        if (Math.hypot(i, j) <= reach + 1e-6) hits.push(i);
      }
      if (!hits.length) continue;
      if (hits.at(-1) - hits[0] + 1 !== hits.length) throw CPU;
      rows.push([j, hits[0], hits.at(-1), 0]);
      count += hits.length;
    }
    if (!rows.length) throw CPU;
    const table = new Float32Array(84 * 4);
    table.set(rows.flat());
    return { Image: card.draw(`vec4 c = px(A, p), sum = vec4(0.0); ${M ? 'float k = clamp(px(M, p).r, 0.0, 1.0);' : 'float k = 1.0;'}
      for (int j = 0; j < int(rows); j++) { ivec3 s = ivec3(table[j].xyz); for (int i = s.y; i <= s.z; i++) sum += edge(A, p + ivec2(i, s.x)); }
      o = c + (sum / count - c) * k;`, { images: { A, ...(M ? { M } : {}) }, values: { table, rows: rows.length, count }, cost: count }) };
  },
  CMP_PIXELATE: (card, r) => {
    const A = r.image('Image');
    const { width: w, height: h } = A;
    const s = Math.max(1, Math.round(r.num('Size')));
    const part = (from, way, width, height, n) => card.draw('vec4 sum = vec4(0.0); ivec2 w = ivec2(way); int s = int(step_), n = textureSize(A, 0)[w.x == 1 ? 0 : 1], a = (w.x == 1 ? p.x : p.y) * s, b = min(n, a + s); for (int i = a; i < b; i++) sum += px(A, w.x == 1 ? ivec2(i, p.y) : ivec2(p.x, i)); o = sum / float(b - a);',
      { images: { A: from }, values: { way, step_: s }, width, height, cost: n });
    const across = part(A, [1, 0], Math.ceil(w / s), h, s);
    const both = part(across, [0, 1], Math.ceil(w / s), Math.ceil(h / s), s);
    const out = card.draw('o = px(B, p / int(s));', { images: { A, B: both }, values: { s } });
    card.drop(across, both);
    return { Image: out };
  },
  CMP_SUN_BEAMS: (card, r) => {
    const A = r.image('Image');
    const { width: w, height: h } = A;
    const reach = r.num('Length') * Math.hypot(w, h);
    return { Image: card.draw(`vec2 d = sun - vec2(p); float far = length(d), len = min(far, reach), n = max(1.0, ceil(len)), total = 0.0; vec2 way = d / (far == 0.0 ? 1.0 : far) * len; vec4 sum = vec4(0.0);
      for (int i = 0; i < int(n); i++) { float t = float(i) / n, k = (1.0 - t) * (1.0 - t); sum += smp(A, vec2(p) + way * t, true) * k; total += k; }
      o = sum / total;`, { images: { A }, values: { sun: [r.num('X') * w, (1 - r.num('Y')) * h], reach }, cost: Math.max(1, Math.min(reach, Math.hypot(w, h))) * 4 }) };
  },
  CMP_DESPECKLE: (card, r) => {
    const share = r.num('Neighbor');
    // How many of 3, 5 or 8 neighbours are more than the share, counted in full precision.
    const least = [3, 5, 8].map((n) => { let k = 0; while (k <= n && !(k / n > share)) k++; return k; });
    const A = r.image('Image');
    if (A.width < 2 || A.height < 2) throw CPU;
    return { Image: card.draw(`vec4 c = px(A, p); vec3 sum = vec3(0.0); int odd = 0, n = 0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { ivec2 q = p + ivec2(i, j); if ((i == 0 && j == 0) || !inside(q, size)) continue; vec3 v = px(A, q).rgb, d = abs(v - c.rgb); n++; if (max(d.r, max(d.g, d.b)) > limit) odd++; sum += v; }
      o = float(odd) >= (n == 3 ? least.x : n == 5 ? least.y : least.z) ? vec4(sum / float(n), c.a) : c;`, { images: { A }, values: { limit: r.num('Threshold'), least }, cost: 9 }) };
  },
  CMP_INPAINT: (card, r) => {
    const A = r.image('Image');
    const steps = Math.min(Math.max(A.width, A.height), Math.max(0, Math.min(4096, Math.round(r.num('Distance')))));
    let from = A;
    for (let i = 0; i < steps; i++) {
      if (i % 16 === 0) { const [least, most] = range(card, from, 'vec2(c.a > 0.5 ? 1.0 : 0.0)'); if (least > 0.5 || most < 0.5) break; }
      const to = card.draw(`vec4 c = px(A, p); o = c;
        if (c.a > 0.5) return;
        vec3 sum = vec3(0.0); float total = 0.0;
        for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { ivec2 q = p + ivec2(i, j); if ((i == 0 && j == 0) || !inside(q, size)) continue; vec4 v = px(A, q); if (v.a > 0.5) { float k = i != 0 && j != 0 ? 0.70710678 : 1.0; sum += v.rgb * k; total += k; } }
        if (total > 0.0) o = vec4(sum / total, 1.0);`, { images: { A: from }, cost: 9 });
      if (from !== A) card.drop(from);
      from = to;
    }
    return { Image: from };
  },
  CMP_KUWAHARA: (card, r) => {
    const A = r.image('Image');
    const R = Math.max(1, Math.min(20, Math.round(r.num('Size'))));
    // Measured from the pixel itself: the differences are small, and which quarter is the calmest is not decided by rounding.
    return { Image: card.draw(`int r = int(R); float least = 1e38; vec3 best = vec3(0.0); vec4 c = px(A, p);
      for (int k = 0; k < 4; k++) {
        ivec2 a = p - ivec2(k % 2 == 0 ? r : 0, k < 2 ? r : 0), lo = max(a, ivec2(0)), hi = min(size, a + r + 1);
        vec3 sum = vec3(0.0); float squares = 0.0, n = float((hi.x - lo.x) * (hi.y - lo.y));
        for (int y = lo.y; y < hi.y; y++) for (int x = lo.x; x < hi.x; x++) { vec3 d = px(A, ivec2(x, y)).rgb - c.rgb; sum += d; squares += dot(d, d); }
        sum /= n;
        float spread = squares / n - dot(sum, sum);
        if (spread < least) { least = spread; best = c.rgb + sum; }
      }
      o = vec4(best, c.a);`, { images: { A }, values: { R }, cost: 4 * (R + 1) ** 2 }) };
  },
  CMP_ANTIALIAS: (card, r) => ({ Image: card.draw(`vec4 c = px(A, p);
    vec4 a = vec4(lum(edge(A, p + ivec2(-1, -1)).rgb), lum(edge(A, p + ivec2(1, -1)).rgb), lum(edge(A, p + ivec2(-1, 1)).rgb), lum(edge(A, p + ivec2(1, 1)).rgb)); float m = lum(c.rgb);
    float lo = min(m, min(min(a.x, a.y), min(a.z, a.w))), hi = max(m, max(max(a.x, a.y), max(a.z, a.w)));
    if (hi - lo < limit) { o = c; return; }
    vec2 d = vec2(-(a.x + a.y - a.z - a.w), a.x + a.z - a.y - a.w);
    d = clamp(d / (min(abs(d.x), abs(d.y)) + max((a.x + a.y + a.z + a.w) * 0.03125, 1.0 / 128.0)), -8.0, 8.0);
    o = (smp(A, vec2(p) - d / 6.0, true) + smp(A, vec2(p) + d / 6.0, true)) / 2.0;`, { images: { A: r.image('Image') }, values: { limit: r.num('Threshold') }, cost: 13 }) }),
  // ─────────────── moving pixels
  CMP_FLIP: (card, r) => { const axis = r.option('axis', 'X', { X: 1, Y: 1, XY: 1 }); return { Image: card.draw('o = px(A, ivec2(flip.x > 0.5 ? size.x - 1 - p.x : p.x, flip.y > 0.5 ? size.y - 1 - p.y : p.y));', { images: { A: r.image('Image') }, values: { flip: [axis.includes('X') ? 1 : 0, axis.includes('Y') ? 1 : 0] } }) }; },
  CMP_TRANSFORM: (card, r) => {
    const a = r.num('Angle');
    return { Image: card.draw('vec2 m = vec2(size) / 2.0, d = vec2(p) - m - shift; ivec2 q = ivec2(floor(vec2(d.x * turn.x + d.y * turn.y, -d.x * turn.y + d.y * turn.x) / scale + m + 0.5)); o = inside(q, size) ? px(A, q) : vec4(0.0);',
      { images: { A: r.image('Image') }, values: { shift: [r.num('X'), r.num('Y')], turn: [Math.cos(a), Math.sin(a)], scale: Math.max(1e-4, r.num('Scale')) } }) };
  },
  CMP_CROP: (card, r) => {
    const A = r.image('Image');
    const box = [['Left', A.width], ['Right', A.width], ['Bottom', A.height], ['Top', A.height]].map(([k, n]) => Math.ceil(r.num(k) * n));
    return { Image: card.draw('vec2 q = vec2(p.x, size.y - 1 - p.y); o = q.x >= box.x && q.x < box.y && q.y >= box.z && q.y < box.w ? px(A, p) : vec4(0.0);', { images: { A }, values: { box } }) };
  },
  CMP_LENS_DISTORT: (card, r) => ({ Image: card.draw(`vec2 n = vec2(size), u = (vec2(p) / n - 0.5) * 2.0; float r2 = dot(u, u); vec4 v = vec4(0.0, 0.0, 0.0, px(A, p).a);
    for (int c = 0; c < 3; c++) { ivec2 q = ivec2(floor((u * (1.0 + (k + spread * float(c - 1) * 0.5) * r2) * 0.5 + 0.5) * n + 0.5)); if (inside(q, size)) v[c] = px(A, q)[c]; } o = v;`, { images: { A: r.image('Image') }, values: { k: r.num('Distortion'), spread: r.num('Dispersion') }, cost: 4 }) }),
  CMP_DISPLACE: (card, r) => {
    const [A, D] = [r.image('Image'), r.maybe('Vector')];
    if (!D) return { Image: A };
    like(A, D);
    return { Image: card.draw('o = smp(A, vec2(p) + px(D, p).rg * vec2(-k.x, k.y), false);', { images: { A, D }, values: { k: [r.num('X Scale'), r.num('Y Scale')] }, cost: 5 }) };
  },
  CMP_MAP_UV: (card, r) => {
    const [A, U] = [r.image('Image'), r.maybe('UV')];
    if (!U) return { Image: A };
    return { Image: card.draw('vec2 u = px(U, p).rg; o = u.x != 0.0 || u.y != 0.0 ? smp(A, vec2(u.x, 1.0 - u.y) * vec2(textureSize(A, 0)) - 0.5, false) : vec4(0.0);', { images: { A, U }, width: U.width, height: U.height, cost: 5 }) };
  },
  CMP_CORNER_PIN: (card, r) => {
    const A = r.image('Image');
    const [x0, y0, x1, y1, x2, y2, x3, y3] = ['Lower Left', 'Lower Right', 'Upper Right', 'Upper Left'].flatMap((k) => [r.num(`${k} X`), r.num(`${k} Y`)]);
    const [sx, sy] = [x0 - x1 + x2 - x3, y0 - y1 + y2 - y3];
    const [a1, a2, b1, b2] = [x1 - x2, x3 - x2, y1 - y2, y3 - y2];
    const den = a1 * b2 - a2 * b1;
    if (Math.abs(den) < 1e-12) throw CPU;
    const [g, k] = [(sx * b2 - a2 * sy) / den, (a1 * sy - sx * b1) / den];
    const m = [x1 - x0 + g * x1, x3 - x0 + k * x3, x0, y1 - y0 + g * y1, y3 - y0 + k * y3, y0, g, k, 1];
    const inv = [m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4], m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5], m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
    const largest = Math.max(...inv.map(Math.abs)) || 1;
    const rows = [0, 3, 6].map((i) => inv.slice(i, i + 3).map((x) => x / largest));
    const place = 'vec3 u = vec3((float(p.x) + 0.5) / float(size.x), 1.0 - (float(p.y) + 0.5) / float(size.y), 1.0); vec2 q = vec2(dot(rs, u), dot(rt, u)) / dot(rq, u); bool on = q.x >= -1e-6 && q.x <= 1.000001 && q.y >= -1e-6 && q.y <= 1.000001;';
    const values = { rs: rows[0], rt: rows[1], rq: rows[2] };
    return lazy({
      Image: () => card.draw(`${place} o = on ? smp(A, vec2(q.x, 1.0 - q.y) * vec2(size) - 0.5, true) : vec4(0.0);`, { images: { A }, values, cost: 4 }),
      Plane: () => card.draw(`${place} o = vec4(vec3(float(on)), 1.0);`, { images: { A }, values }),
    });
  },
  // ─────────────── footage
  CMP_STABILIZE: (card, r) => {
    const A = r.image('Image');
    const clip = clipOf(r);
    if (!clip?.tracks?.length) return { Image: A };
    const { matrix: m } = stabilizationAt(clip, frameIn(clip, r));
    const [sx, sy] = [A.width / clip.width, A.height / clip.height];
    const way = [m[0], (m[1] * sx) / sy, m[2] * sx, (m[3] * sy) / sx, m[4], m[5] * sy];
    const det = way[0] * way[4] - way[1] * way[3];
    const back = r.node.values.direction === 'INVERT' ? way : det ? [way[4] / det, -way[1] / det, (way[1] * way[5] - way[2] * way[4]) / det, -way[3] / det, way[0] / det, (way[2] * way[3] - way[0] * way[5]) / det] : null;
    if (!back) throw CPU;
    const near = r.node.values.filter === 'NEAREST';
    return { Image: card.draw(`vec3 u = vec3(vec2(p) + 0.5, 1.0); vec2 q = vec2(dot(mx, u), dot(my, u)) - 0.5; ${near ? 'ivec2 t = ivec2(floor(q + 0.5)); o = inside(t, size) ? px(A, t) : vec4(0.0);' : 'o = smp(A, q, false);'}`, { images: { A }, values: { mx: back.slice(0, 3), my: back.slice(3, 6) }, cost: 4 }) };
  },
  CMP_MOVIE_DISTORTION: (card, r) => {
    const A = r.image('Image');
    const clip = clipOf(r);
    if (!clip) return { Image: A };
    return { Image: card.draw('vec2 q = px(M, p).rg - 0.5; o = smp(A, q, false);', { images: { A, M: lensMap(clipCamera(clip), clip, A.width, A.height, r.node.values.direction) }, cost: 5 }) };
  },
  CMP_PLANE_TRACK_DEFORM: (card, r) => {
    const A = r.image('Image');
    const clip = clipOf(r);
    const { plane: id, samples = 1, shutter = 0.5 } = r.node.values;
    const plane = (clip?.planes ?? []).find((x) => x.id === id) ?? (id ? null : clip?.planes?.[0]);
    if (!plane) throw CPU;
    const [w, h] = [r.ctx.render?.width ?? clip.width, r.ctx.render?.height ?? clip.height];
    const n = Math.max(1, Math.min(64, Math.round(samples)));
    const at = (r.ctx.frame ?? r.ctx.doc?.frame ?? 1) - (clip.start ?? 1);
    let sum = null;
    for (let i = 0; i < n; i++) {
      const f = n === 1 ? at : at + ((i + 0.5) / n - 0.5) * shutter * 2;
      const [a, b] = [plane.corners[Math.floor(f)], plane.corners[Math.ceil(f)]];
      if (!a && !b) continue;
      const k = f - Math.floor(f);
      const corners = (a ?? b).map((x, j) => [0, 1].map((c) => ((x[c] + ((b ?? a)[j][c] - x[c]) * k) * (c ? h : w)) / (c ? clip.height : clip.width)));
      const H = fitHomography(corners, [[0, 0], [A.width, 0], [A.width, A.height], [0, A.height]]);
      if (!H) throw CPU;
      const largest = Math.max(...H.map(Math.abs)) || 1;
      const [hx, hy, hz] = [0, 3, 6].map((j) => [...H.slice(j, j + 3)].map((x) => x / largest));
      const share = fillCoverage([corners], w, h);
      const cover = { width: w, height: h, data: new Float32Array(w * h * 4) };
      for (let j = 0; j < share.length; j++) cover.data[j * 4] = share[j];
      const area = Math.abs(corners.reduce((t, x, j) => { const q = corners[(j + 1) % 4]; return t + x[0] * q[1] - q[0] * x[1]; }, 0)) / 2;
      const times = Math.max(1, Math.min(4, Math.ceil(Math.sqrt((A.width * A.height) / Math.max(1, area)) - 0.2)));
      // Colour in one picture; the share of the plane goes along in another, as the laid picture's alpha is its own.
      const one = (body, before, images) => card.draw(`float c = px(C, p).r; ${body} o = v / count${before ? ' + px(B, p)' : ''};`, { images: { C: cover, ...images, ...(before ? { B: before } : {}) }, values: { count: n, hx, hy, hz, times }, width: w, height: h, cost: 4 * times * times });
      const image = one('vec4 v = vec4(0.0); vec2 last = vec2(textureSize(A, 0)) - 1.0; if (c > 0.0) for (float j = 0.0; j < times; j += 1.0) for (float i = 0.0; i < times; i += 1.0) { vec3 u = vec3(vec2(p) + (vec2(i, j) + 0.5) / times, 1.0); v += smp(A, clamp(vec2(dot(hx, u), dot(hy, u)) / dot(hz, u) - 0.5, vec2(0.0), last), true) * (c / (times * times)); }', sum?.image, { A });
      const part = one('vec4 v = vec4(c);', sum?.part, {});
      if (sum) card.drop(sum.image, sum.part);
      card.drop(cover);
      sum = { image, part };
    }
    if (!sum) throw CPU;
    return lazy({ Image: () => sum.image, Plane: () => card.draw('o = vec4(vec3(px(A, p).r), 1.0);', { images: { A: sum.part } }) });
  },
  CMP_KEYING_SCREEN: (card, r) => {
    const clip = clipOf(r);
    if (!clip) throw CPU;
    const n = frameIn(clip, r);
    const picture = r.ctx.clipFrame?.(clip, n);
    const spots = picture ? screenColours(clip, n, picture, clip.tracks.filter((t) => !t.hide)) : [];
    if (!spots.length || spots.length > 200) throw CPU;
    const [w, h] = [r.ctx.render?.width ?? clip.width, r.ctx.render?.height ?? clip.height];
    const soft = (Math.max(0, r.num('Smoothness')) * Math.hypot(clip.width, clip.height)) ** 2 + 1e-6;
    const at = { width: spots.length, height: 2, data: new Float32Array(spots.length * 8) };
    spots.forEach((x, i) => { at.data.set([x[0], x[1], 0, 0], i * 4); at.data.set([x[2], x[3], x[4], 0], (spots.length + i) * 4); });
    const Screen = card.draw('vec2 q = (vec2(p) + 0.5) * k; vec4 sum = vec4(0.0); for (int i = 0; i < textureSize(S, 0).x; i++) { vec2 d = px(S, ivec2(i, 0)).rg - q; sum += vec4(px(S, ivec2(i, 1)).rgb, 1.0) / (dot(d, d) + soft); } o = vec4(sum.rgb / sum.a, 1.0);', { images: { S: at }, values: { k: [clip.width / w, clip.height / h], soft }, width: w, height: h, cost: spots.length * 2 });
    card.drop(at);
    return { Screen };
  },
  // ─────────────── keying
  CMP_KEYING: (card, r) => {
    const A = r.image('Image');
    const key = r.color('Key Color');
    const k = key.indexOf(Math.max(...key));
    const [p, q] = [(k + 1) % 3, (k + 2) % 3];
    const b = r.num('Screen Balance');
    const full = Math.max(1e-6, key[k] - (b * Math.min(key[p], key[q]) + (1 - b) * Math.max(key[p], key[q])));
    const [G, C] = [r.maybe('Garbage Matte'), r.maybe('Core Matte')];
    like(A, G, C);
    const index = [k, p, q];
    const pre = r.num('Pre Blur');
    const post = r.num('Post Blur');
    const S = pre > 0 ? blur(card, A, pre) : A;
    let matte = card.draw('vec3 c = px(S, p).rgb; ivec3 i = ivec3(index); float u = c[i.y], v = c[i.z], s = c[i.x] - (b * min(u, v) + (1.0 - b) * max(u, v)); o = vec4(vec3(ramp(clip_.x, clip_.y, 1.0 - max(0.0, s) / full)), 1.0);', { images: { S }, values: { index, b, full, clip_: [r.num('Clip Black'), r.num('Clip White')] } });
    if (S !== A) card.drop(S);
    const next = (made) => { if (made !== matte) { card.drop(matte); matte = made; } };
    next(dilate(card, matte, r.num('Dilate'), false));
    if (post > 0) next(blur(card, matte, post));
    next(card.draw(`float m = clamp(px(M, p).r, 0.0, 1.0)${G ? ' * (1.0 - px(G, p).r)' : ''}; o = vec4(vec3(max(m, ${C ? 'px(C, p).r' : '0.0'})), 1.0);`, { images: { M: matte, ...(G ? { G } : {}), ...(C ? { C } : {}) } }));
    const held = matte;
    const values = { index, amount: r.num('Despill Factor'), db: r.num('Despill Balance') };
    return lazy({ Matte: () => held, Image: () => card.draw('vec4 c = px(A, p); ivec3 i = ivec3(index); float u = c[i.y], v = c[i.z]; c[i.x] -= max(0.0, c[i.x] - (db * min(u, v) + (1.0 - db) * max(u, v))) * amount; o = c * px(M, p).r;', { images: { A, M: held }, values }) });
  },
  CMP_CHROMA_KEY: keyer(`vec3 y = ycc(c.rgb); float u = y.y * turn.x + y.z * turn.y, v = y.z * turn.x - y.y * turn.y, over = u - abs(v) / accept;
    if (over > 0.0) k = abs(v) < cut.x * u || (cut.x < 0.0) ? 0.0 : 1.0 - over * fall;`, (r) => {
    const key = r.color('Key Color');
    const [cb, cr] = [-0.168736 * key[0] - 0.331264 * key[1] + 0.5 * key[2], 0.5 * key[0] - 0.418688 * key[1] - 0.081312 * key[2]];
    const a = Math.atan2(cr, cb);
    const cutoff = r.num('Cutoff') / 2;
    // Where something is over, u is above nought: an angle under the cutoff is a slope under its tangent.
    return { turn: [Math.cos(a), Math.sin(a)], accept: Math.max(1e-6, Math.tan(Math.min(1.55, r.num('Acceptance') / 2))), cut: [cutoff >= Math.PI / 2 ? -1 : cutoff <= 0 ? 0 : Math.tan(cutoff), 0], fall: r.num('Falloff') / Math.max(1e-6, Math.hypot(cb, cr)) };
  }),
  CMP_COLOR_KEY: keyer('vec3 h = toHsv(max(vec3(0.0), c.rgb)); float d = abs(h.x - key.x); if (min(d, 1.0 - d) <= near.x && abs(h.y - key.y) <= near.y && abs(h.z - key.z) <= near.z) k = 0.0;', (r) => {
    const c = r.color('Key Color');
    const [hi, lo] = [Math.max(...c), Math.min(...c)];
    const d = hi - lo;
    const h = d > 1e-9 ? (hi === c[0] ? ((c[1] - c[2]) / d + 6) % 6 : hi === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4) / 6 : 0;
    return { key: [h, hi > 0 ? d / hi : 0, hi], near: [r.num('Hue'), r.num('Saturation'), r.num('Value')] };
  }),
  CMP_DIFFERENCE_KEY: (card, r) => {
    const [A, B] = [r.image('Image'), r.maybe('Key Image')];
    if (!B) throw CPU;
    like(A, B);
    return keyer('vec3 d = abs(c.rgb - px(B, p).rgb); k = ramp(t.x, t.y, (d.r + d.g + d.b) / 3.0);', () => ({ t: [r.num('Tolerance'), r.num('Tolerance') + r.num('Falloff')] }), { images: () => ({ B }) })(card, r);
  },
  CMP_DISTANCE_KEY: (card, r) => {
    const flat = r.option('space', 'RGB', { RGB: 1, YCC: 1 }) === 'YCC';
    return keyer(`vec3 d = ${flat ? 'ycc(c.rgb) - ycc(key); d.x = 0.0' : 'c.rgb - key'}; k = ramp(t.x, t.y, length(d));`, () => ({ key: r.color('Key Color'), t: [r.num('Tolerance'), r.num('Tolerance') + r.num('Falloff')] }))(card, r);
  },
  CMP_LUMA_KEY: keyer('k = ramp(t.x, t.y, dot(c.rgb, vec3(0.299, 0.587, 0.114)));', (r) => ({ t: [r.num('Limit Low'), r.num('Limit High')] })),
  CMP_CHANNEL_KEY: (card, r) => {
    const most = r.option('limit', 'MAX', { MAX: 1, SINGLE: 1 }) === 'MAX';
    return keyer(`ivec3 i = ivec3(index); k = 1.0 - ramp(t.x, t.y, c[i.x] - ${most ? 'max(c[i.y], c[i.z])' : 'c[i.y]'});`, () => ({ index: around(r.node.values?.channel ?? 'G'), t: [r.num('Limit Low'), r.num('Limit High')] }))(card, r);
  },
  CMP_COLOR_SPILL: (card, r) => {
    const mean = r.option('limit', 'MAX', { MAX: 1, AVERAGE: 1 }) === 'AVERAGE';
    return pointwise(`ivec3 i = ivec3(index); c[i.x] -= max(0.0, c[i.x] - ${mean ? '(c[i.y] + c[i.z]) / 2.0' : 'max(c[i.y], c[i.z])'} * ratio) * amount; o = c;`, () => ({ index: around(r.node.values?.channel ?? 'G'), ratio: r.num('Ratio'), amount: r.num('Fac') }))(card, r);
  },
  // ─────────────── mattes
  CMP_BOX_MASK: shapeMask('abs(x) <= 1.0 && abs(y) <= 1.0', true),
  CMP_ELLIPSE_MASK: shapeMask('x * x + y * y <= 1.0', false),
  CMP_DILATE: (card, r) => ({ Mask: dilate(card, r.image('Mask'), r.num('Distance'), r.option('mode', 'STEP', { STEP: 1, DISTANCE: 1 }) === 'DISTANCE') }),
  CMP_ID_MASK: (card, r) => ({ Alpha: card.draw('o = vec4(vec3(float(floor(px(A, p).r + 0.5) == id)), 1.0);', { images: { A: r.image('ID value') }, values: { id: Math.round(r.num('Index')) } }) }),
  CMP_CRYPTOMATTE: (card, r) => {
    const image = r.maybe('Image') ?? r.ctx.render;
    const key = { OBJECT: 'CryptoObject', MATERIAL: 'CryptoMaterial', ASSET: 'CryptoAsset' }[r.option('source', 'OBJECT', { OBJECT: 1, MATERIAL: 1, ASSET: 1 })];
    const layers = [0, 1, 2].map((i) => r.ctx.passes?.light?.[`${key}0${i}`]).filter(Boolean);
    const names = [...new Set(String(r.node.values.matteId ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
    if (!isImage(image) || !layers.length || names.length > 64) throw CPU;
    like(image, ...layers);
    const ids = new Float32Array(64);
    names.forEach((name, i) => { ids[i] = cryptoHash(name); });
    const L = Object.fromEntries(layers.map((l, i) => [`L${i}`, l]));
    const matte = card.draw(`float sum = 0.0; ${layers.map((_, i) => `{ vec4 v = px(L${i}, p); sum += held(v.r) * v.g + held(v.b) * v.a; }`).join(' ')} o = vec4(vec3(sum), 1.0);`, { images: L, values: { ids, n: names.length }, functions: 'float held(float id) { for (int i = 0; i < int(n); i++) if (ids[i / 4][i % 4] == id) return 1.0; return 0.0; }', cost: 3 });
    return lazy({
      Matte: () => matte, Image: () => card.draw('o = px(A, p) * px(M, p).r;', { images: { A: image, M: matte } }),
      Pick: () => card.draw('uint h = floatBitsToUint(px(A, p).r); o = vec4(vec3(uvec3(h, h >> 8u, h >> 16u) & 255u) / 255.0, 1.0);', { images: { A: layers[0] } }),
    });
  },
  // ─────────────── converters
  CMP_RGB_TO_BW: (card, r) => ({ Val: card.draw('o = vec4(vec3(lum(px(A, p).rgb)), 1.0);', { images: { A: r.image('Image') } }) }),
  CMP_SEPARATE: (card, r) => { const A = r.image('Image'); return lazy(Object.fromEntries(['R', 'G', 'B', 'A'].map((n, k) => [n, () => card.draw('o = vec4(vec3(px(A, p)[int(k)]), 1.0);', { images: { A }, values: { k } })]))); },
  CMP_SEPARATE_HSV: (card, r) => { const A = r.image('Image'); return lazy(Object.fromEntries(['H', 'S', 'V'].map((n, k) => [n, () => card.draw('o = vec4(vec3(toHsv(max(vec3(0.0), px(A, p).rgb))[int(k)]), 1.0);', { images: { A }, values: { k } })]))); },
  CMP_COMBINE: (card, r) => ({ Image: combine(card, r, ['R', 'G', 'B', 'A'], 'o = c;') }),
  CMP_COMBINE_HSV: (card, r) => ({ Image: combine(card, r, ['H', 'S', 'V'], 'o = vec4(fromHsv(c.rgb), 1.0);') }),
  CMP_SET_ALPHA: (card, r) => {
    const [A, M] = [r.image('Image'), r.maybe('Alpha')];
    if (!M) return { Image: A };
    like(A, M);
    return { Image: card.draw('o = vec4(px(A, p).rgb, px(M, p).r);', { images: { A, M } }) };
  },
  CMP_NORMALIZE: (card, r) => {
    const A = r.image('Value');
    const [lo, hi] = range(card, A, 'abs(c.r) < 1e9 ? vec2(c.r) : vec2(1e38, -1e38)');
    if (lo > hi) throw CPU;
    return { Value: card.draw('float x = px(A, p).r; o = vec4(vec3(abs(x) < 1e9 ? clamp((x - lo) / span, 0.0, 1.0) : float(x > 0.0)), 1.0);', { images: { A }, values: { lo, span: Math.max(1e-12, hi - lo) } }) };
  },
  CMP_MAP_VALUE: (card, r) => ({ Value: card.draw('o = vec4(vec3(max(v.z, min(v.w, (px(A, p).r + v.x) * v.y))), 1.0);', { images: { A: r.image('Value') }, values: { v: ['Offset', 'Size', 'Min', 'Max'].map(r.num) } }) }),
  CMP_ALPHA_CONVERT: (card, r) => ({ Image: card.draw(`vec4 c = px(A, p); o = vec4(${r.option('mode', 'PREMULTIPLY', { PREMULTIPLY: 1, STRAIGHT: 1 }) === 'STRAIGHT' ? 'c.a > 1e-6 ? c.rgb / c.a : vec3(0.0)' : 'c.rgb * c.a'}, c.a);`, { images: { A: r.image('Image') } }) }),
};

/** Several one-channel pictures put together: what is missing is nought, or one for alpha. */
function combine(card, r, names, code) {
  const parts = names.map((n) => r.maybe(n));
  const first = parts.find(Boolean);
  if (!first) throw CPU;
  like(first, ...parts);
  const images = Object.fromEntries(parts.map((x, i) => [`T${i}`, x]).filter(([, x]) => x));
  return card.draw(`vec4 c = vec4(0.0, 0.0, 0.0, 1.0); ${parts.map((x, i) => (x ? `c[${i}] = px(T${i}, p).r;` : '')).join(' ')} ${code}`, { images });
}

// ─────────────── running a tree

let held = null;
let failure = '';
/** The card, or null where there is none that can hold floating point pictures. */
function getCard() {
  if (held && !held.gl.isContextLost()) return held;
  held = null;
  if (typeof document === 'undefined') { failure = 'no display'; return null; }
  try { held = new Card(); failure = ''; } catch (error) { failure = String(error?.message ?? error); }
  return held;
}
/** How many bytes of pictures the card may hold at once. */
export const setCompositorMemory = (bytes = 900e6) => { const card = getCard(); if (card) card.budget = bytes; };
/** What the last run did: node types on the card and on the CPU, passes, uploads, downloads, and shaders that failed. */
export const gpuCompositorReport = () => ({ ...(held?.report ?? { gpu: [], cpu: [], failed: [], uploads: 0, downloads: 0, passes: 0 }), unavailable: failure || null });

/** The compositor with the card at work. The answer is an ordinary picture, the same as `evalCompositor` gives. */
export function evalCompositorGPU(graph, render, passes = null, extra = {}) {
  const card = getCard();
  if (!card) return evalCompositor(graph, render, passes, extra);
  card.reset();
  const { report } = card;
  const own = new Map();
  let busy = false;
  for (const [type, shader] of Object.entries(GPU_NODES)) {
    const spec = NODE_TYPES[type];
    if (!spec) continue;
    own.set(spec, spec.run);
    const onCpu = spec.run;
    spec.run = (input, node, ctx, tree) => {
      try {
        const out = shader(card, reader(input, node, ctx));
        report.gpu.push(type);
        return out;
      } catch (error) {
        if (error !== CPU) { report.failed.push(`${type}: ${error?.message ?? error}`); if (!busy) { busy = true; console.warn('Compositor node on the CPU instead:', type, error); } }
        report.cpu.push(type);
        return onCpu(input, node, ctx, tree);
      }
    };
  }
  let out = null;
  try {
    const answer = evalCompositor(graph, render, passes, extra);
    out = answer instanceof GpuImage ? { width: answer.width, height: answer.height, data: answer.data } : answer;
  } catch (error) {
    report.failed.push(String(error?.message ?? error));
  } finally {
    for (const [spec, run] of own) spec.run = run;
  }
  const wrong = card.gl.isContextLost() || card.gl.getError() !== card.gl.NO_ERROR;
  card.clear();
  if (out && !wrong) return out;
  // Out of memory, or the card went away: the whole tree again without it.
  report.failed.push('the card could not finish; the CPU did it all');
  if (wrong) held = card.gl.isContextLost() ? null : card;
  return evalCompositor(graph, render, passes, extra);
}
