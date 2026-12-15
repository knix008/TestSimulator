// Colour adjustments, filter looks, picture effects and the green-screen key of one clip, on the GPU
// (WebGL 1, which every webview has). One canvas and one program are reused for every clip of every
// frame: apply() draws the source through the shader and returns that canvas, which the compositor
// then draws (moved, scaled, faded) onto the frame. When WebGL is missing, apply() returns null and
// the compositor falls back to the 2D canvas filter (fewer effects).
import { EXTRA_EFFECTS, filterById, SHADER_EFFECTS } from '../domain/presets.js';
import { MoreEffects } from './effects-more.js';
import { LUT_SIDE, unpackLut } from '../domain/lut.js';

const VERTEX = `attribute vec2 p; varying vec2 uv; void main(){ uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;

// Effects are applied in a fixed order; each is off when its amount is 0.
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv;
uniform sampler2D src;
uniform vec2 size;
uniform float time;
uniform float brightness, contrast, saturation, exposure, temperature, tint, hue, highlights, shadows, vignette, grain, sharpen, fade;
uniform vec3 tone; uniform float toneAmount;
uniform vec3 splitShadow, splitHigh; uniform float splitOn;
uniform float glow, posterize;
uniform float fx[${SHADER_EFFECTS.length}];
uniform sampler2D lut; uniform float lutAmount;
uniform float chromaOn; uniform vec3 chromaColor; uniform float similarity, smoothness, spill;

float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 rgb2hsv(vec3 c){ vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0); vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g)); vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r)); float d = q.x - min(q.w, q.y); return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
// The colour table: 33 pictures of red across green side by side, one row of them for each blue.
vec3 graded(vec3 c){
  c = clamp(c, 0.0, 1.0); float g = c.g * 32.0; float g0 = min(floor(g), 31.0);
  float x = c.r * 32.0 + 0.5; float y = (c.b * 32.0 + 0.5) / 33.0;
  return mix(texture2D(lut, vec2((g0 * 33.0 + x) / 1089.0, y)).rgb, texture2D(lut, vec2(((g0 + 1.0) * 33.0 + x) / 1089.0, y)).rgb, g - g0);
}
vec4 tex(vec2 p){ return texture2D(src, clamp(p, vec2(0.0), vec2(1.0))); }

vec2 warp(vec2 p){
  // mirror, kaleidoscope, wave, fisheye, pixelate, glitch rows, VHS wobble
  if (fx[13] > 0.0) { p.x = p.x > 0.5 ? 1.0 - p.x : p.x; }
  if (fx[14] > 0.0) { vec2 c = p - 0.5; float a = atan(c.y, c.x); float r = length(c); float seg = 6.2831853 / floor(3.0 + fx[14] * 9.0); a = mod(a, seg); a = abs(a - seg * 0.5); p = 0.5 + r * vec2(cos(a), sin(a)); }
  if (fx[15] > 0.0) { p.x += sin(p.y * 24.0 + time * 4.0) * 0.012 * fx[15]; p.y += cos(p.x * 18.0 + time * 3.0) * 0.008 * fx[15]; }
  if (fx[16] > 0.0) { vec2 c = p - 0.5; float r = length(c); p = 0.5 + c * (1.0 - fx[16] * 0.6 * (0.5 - r * r)); }
  if (fx[2] > 0.0) { float cells = mix(160.0, 12.0, fx[2]); vec2 cell = vec2(cells, cells * size.y / size.x); p = (floor(p * cell) + 0.5) / cell; }
  if (fx[3] > 0.0) { float row = floor(p.y * 24.0); float on = step(1.0 - fx[3] * 0.35, rand(vec2(row, floor(time * 12.0)))); p.x += on * (rand(vec2(row, time)) - 0.5) * 0.12 * fx[3]; }
  if (fx[5] > 0.0) { p.x += sin(p.y * 220.0 + time * 30.0) * 0.0012 * fx[5] + (rand(vec2(floor(p.y * 90.0), floor(time * 20.0))) - 0.5) * 0.004 * fx[5]; }
  return p;
}

vec4 sample(vec2 p){
  vec4 c = tex(p);
  vec2 px = 1.0 / size;
  if (fx[0] > 0.0) { // blur: 13 taps on a ring, radius by amount
    float r = fx[0] * 14.0; vec4 sum = c; float n = 1.0;
    for (int i = 0; i < 12; i++) { float a = float(i) * 0.5235988; vec2 o = vec2(cos(a), sin(a)) * px * r; sum += tex(p + o) + tex(p + o * 0.5); n += 2.0; }
    c = sum / n;
  }
  if (fx[8] > 0.0 || glow > 0.0) { // glow: bright parts bleed
    float g = max(fx[8], glow); vec4 b = vec4(0.0);
    for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398; b += tex(p + vec2(cos(a), sin(a)) * px * 10.0); }
    b /= 8.0; c.rgb += max(b.rgb - 0.55, 0.0) * 1.6 * g;
  }
  if (fx[4] > 0.0 || fx[3] > 0.0 || fx[5] > 0.0) { // colour channels apart
    float o = (fx[4] * 0.012 + fx[3] * 0.008 + fx[5] * 0.004);
    c.r = tex(p + vec2(o, 0.0)).r; c.b = tex(p - vec2(o, 0.0)).b;
  }
  if (sharpen > 0.0 || fx[1] > 0.0) {
    float s = max(sharpen / 100.0, fx[1]) * 1.5;
    vec4 n = tex(p + vec2(px.x, 0.0)) + tex(p - vec2(px.x, 0.0)) + tex(p + vec2(0.0, px.y)) + tex(p - vec2(0.0, px.y));
    c.rgb = c.rgb + (c.rgb * 4.0 - n.rgb) * s * 0.25;
  }
  if (fx[11] > 0.0) { // edges
    float gx = luma(tex(p + vec2(px.x, 0.0)).rgb) - luma(tex(p - vec2(px.x, 0.0)).rgb);
    float gy = luma(tex(p + vec2(0.0, px.y)).rgb) - luma(tex(p - vec2(0.0, px.y)).rgb);
    float e = clamp(length(vec2(gx, gy)) * 4.0, 0.0, 1.0);
    c.rgb = mix(c.rgb, vec3(e), fx[11]);
  }
  return c;
}

void main(){
  vec2 p = warp(uv);
  vec4 c = sample(p);
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : c.rgb;
  // green screen: distance in chroma (CbCr) space from the key colour
  if (chromaOn > 0.5) {
    float cb = -0.169 * rgb.r - 0.331 * rgb.g + 0.5 * rgb.b; float cr = 0.5 * rgb.r - 0.419 * rgb.g - 0.081 * rgb.b;
    float kb = -0.169 * chromaColor.r - 0.331 * chromaColor.g + 0.5 * chromaColor.b; float kr = 0.5 * chromaColor.r - 0.419 * chromaColor.g - 0.081 * chromaColor.b;
    float d = distance(vec2(cb, cr), vec2(kb, kr));
    float edge = similarity * 0.4;
    float a = smoothstep(edge, edge + smoothness * 0.2 + 0.001, d);
    c.a *= a;
    float s = clamp(1.0 - a, 0.0, 1.0) * spill; float m = luma(rgb); rgb = mix(rgb, vec3(m), s);
  }
  rgb *= exp2(exposure / 50.0);
  rgb += brightness / 250.0;
  rgb = (rgb - 0.5) * (1.0 + contrast / 100.0) + 0.5;
  float l = luma(rgb);
  rgb += (shadows / 200.0) * (1.0 - smoothstep(0.0, 0.5, l)) + (highlights / 200.0) * smoothstep(0.5, 1.0, l);
  rgb.r += temperature / 400.0; rgb.b -= temperature / 400.0; rgb.g += tint / 500.0;
  if (hue != 0.0) { vec3 h = rgb2hsv(clamp(rgb, 0.0, 1.0)); h.x = fract(h.x + hue / 360.0); rgb = hsv2rgb(h); }
  l = luma(rgb);
  rgb = mix(vec3(l), rgb, 1.0 + saturation / 100.0);
  if (toneAmount > 0.0) rgb = mix(rgb, tone * (0.25 + l * 1.1), toneAmount);
  if (splitOn > 0.5) { rgb = mix(rgb, rgb * 0.6 + splitShadow * 0.4, (1.0 - smoothstep(0.0, 0.5, l)) * 0.35); rgb = mix(rgb, rgb * 0.6 + splitHigh * 0.4, smoothstep(0.5, 1.0, l) * 0.35); }
  if (fade > 0.0) rgb = mix(rgb, vec3(0.5) + (rgb - 0.5) * 0.7 + 0.08, fade / 100.0);
  if (lutAmount > 0.0) rgb = mix(rgb, graded(rgb), lutAmount);
  if (posterize > 0.0 || fx[10] > 0.0) { float lv = posterize > 0.0 ? posterize : mix(12.0, 3.0, fx[10]); rgb = floor(rgb * lv + 0.5) / lv; }
  if (fx[9] > 0.0) rgb = mix(rgb, 1.0 - rgb, fx[9]);
  if (fx[19] > 0.0) { float d2 = luma(rgb); rgb = mix(rgb, mix(vec3(0.15, 0.05, 0.45), vec3(1.0, 0.55, 0.25), d2), fx[19]); }
  if (fx[12] > 0.0) { vec2 g = uv * size / mix(3.0, 14.0, fx[12]); vec2 f = fract(g) - 0.5; float d3 = length(f); float r2 = (1.0 - luma(rgb)) * 0.6; rgb = mix(rgb, vec3(step(r2, d3)) * rgb + vec3(step(d3, r2)) * 0.05, fx[12]); }
  if (fx[18] > 0.0) rgb *= 1.0 - fx[18] * 0.35 * step(0.5, fract(uv.y * size.y / 3.0));
  if (fx[17] > 0.0) rgb *= 1.0 - fx[17] * 0.35 * rand(vec2(floor(time * 18.0), 1.0));
  float v = max(vignette / 100.0, fx[7]);
  if (v > 0.0) { vec2 q = uv - 0.5; rgb *= 1.0 - v * smoothstep(0.25, 0.85, length(q) * 1.25); }
  if (v < 0.0) { vec2 q = uv - 0.5; rgb = mix(rgb, vec3(1.0), -v * smoothstep(0.25, 0.85, length(q) * 1.25)); }
  float gr = max(grain / 100.0, max(fx[6], fx[5] * 0.5));
  if (gr > 0.0) rgb += (rand(uv * size + time * 61.0) - 0.5) * 0.22 * gr;
  if (fx[5] > 0.0) rgb *= 0.92 + 0.08 * sin(uv.y * size.y * 1.4 + time * 8.0);
  rgb = clamp(rgb, 0.0, 1.0);
  gl_FragColor = vec4(rgb * c.a, c.a);
}`;

const ADJUST_KEYS = ['brightness', 'contrast', 'saturation', 'exposure', 'temperature', 'tint', 'hue', 'highlights', 'shadows', 'vignette', 'grain', 'sharpen', 'fade'];
const hex = (color) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? '');
  const n = m ? parseInt(m[1], 16) : 0x00ff00;
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};

/** Does a clip need the shader at all (any adjustment, look, shader effect or key)? */
export function needsEffects(clip) {
  if (clip.filter && clip.filter !== 'none') return true;
  if (clip.chroma) return true;
  if (clip.lut && clip.lutAmount > 0) return true;
  if (clip.effects?.some((e) => (SHADER_EFFECTS.includes(e.id) || EXTRA_EFFECTS.includes(e.id)) && e.amount > 0)) return true;
  return ADJUST_KEYS.some((k) => (clip.adjust?.[k] ?? 0) !== 0);
}

/** The combined adjustments of a clip: its own plus its filter look (scaled by the filter amount). */
export function combinedAdjust(clip) {
  const look = filterById(clip.filter);
  const amount = clip.filterAmount ?? 1;
  const out = {};
  for (const key of ADJUST_KEYS) out[key] = (clip.adjust?.[key] ?? 0) + (look.adjust?.[key] ?? 0) * amount;
  return { adjust: out, look, amount };
}

export class GlEffects {
  constructor() {
    this.canvas = globalThis.document?.createElement('canvas');
    this.gl = this.canvas?.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true }) ?? null;
    if (!this.gl) return;
    const gl = this.gl;
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    try {
      const program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link');
      this.program = program;
    } catch (error) {
      this.error = error;
      this.gl = null;
      return;
    }
    gl.useProgram(this.program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.program, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    this.uniforms = new Map();
    this.tables = new Map(); // LUT id → texture
    this.luts = [];
    gl.uniform1i(this.u('lut'), 1);
  }

  /** Binds the table `id` of the project (the second texture); false when there is none. */
  table(id) {
    const gl = this.gl;
    const entry = id && this.luts?.find((l) => l.id === id);
    if (!entry) return false;
    let texture = this.tables.get(id);
    if (texture === undefined) {
      const bytes = unpackLut(entry.data);
      texture = bytes ? gl.createTexture() : null;
      this.tables.set(id, texture);
      if (!texture) return false;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, LUT_SIDE * LUT_SIDE, LUT_SIDE, 0, gl.RGB, gl.UNSIGNED_BYTE, bytes);
      for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
      for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
    } else if (texture) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texture); }
    gl.activeTexture(gl.TEXTURE0);
    return Boolean(texture);
  }

  get ready() { return Boolean(this.gl); }

  /** Gives the graphics memory back now (a browser allows only a few of these at a time). */
  dispose() {
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    this.more?.gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }

  u(name) {
    if (!this.uniforms.has(name)) this.uniforms.set(name, this.gl.getUniformLocation(this.program, name));
    return this.uniforms.get(name);
  }

  /**
   * Draws `source` (video, image, canvas) of `width` × `height` through the clip's look; returns the
   * GL canvas (valid until the next call) or null without WebGL.
   */
  apply(source, width, height, clip, time = 0, virtual = null) {
    const gl = this.gl;
    if (!gl || !width || !height) return null;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch {
      return null;
    }
    const { adjust, look, amount } = combinedAdjust(clip);
    gl.uniform1f(this.u('lutAmount'), this.table(clip.lut) ? clip.lutAmount ?? 1 : 0);
    for (const key of ADJUST_KEYS) gl.uniform1f(this.u(key), adjust[key]);
    gl.uniform2f(this.u('size'), ...(virtual ?? [w, h])); // `virtual`: another size the effects are worked out for
    gl.uniform1f(this.u('time'), time);
    const tone = look.tone ?? [0, 0, 0];
    gl.uniform3f(this.u('tone'), tone[0] / 255, tone[1] / 255, tone[2] / 255);
    gl.uniform1f(this.u('toneAmount'), (look.toneAmount ?? 0) * amount);
    gl.uniform1f(this.u('splitOn'), look.split ? amount : 0);
    const split = look.split ?? { shadows: [0, 0, 0], highlights: [0, 0, 0] };
    gl.uniform3f(this.u('splitShadow'), ...split.shadows.map((v) => v / 255));
    gl.uniform3f(this.u('splitHigh'), ...split.highlights.map((v) => v / 255));
    gl.uniform1f(this.u('glow'), (look.glow ?? 0) * amount);
    gl.uniform1f(this.u('posterize'), look.posterize ?? 0);
    const amounts = SHADER_EFFECTS.map((id) => clip.effects?.find((e) => e.id === id)?.amount ?? 0);
    gl.uniform1fv(this.u('fx[0]'), new Float32Array(amounts));
    gl.uniform1f(this.u('chromaOn'), clip.chroma ? 1 : 0);
    gl.uniform3f(this.u('chromaColor'), ...hex(clip.chroma?.color));
    gl.uniform1f(this.u('similarity'), clip.chroma?.similarity ?? 0.4);
    gl.uniform1f(this.u('smoothness'), clip.chroma?.smoothness ?? 0.1);
    gl.uniform1f(this.u('spill'), clip.chroma?.spill ?? 0.3);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const more = clip.effects?.filter((x) => EXTRA_EFFECTS.includes(x.id));
    if (!more?.length) return this.canvas;
    this.more ??= new MoreEffects();
    return this.more.apply(this.canvas, w, h, more, time, virtual);
  }
}

/** The 2D canvas filter that comes closest without WebGL (brightness, contrast, saturation, hue, blur, grey, sepia, invert). */
export function cssFilterOf(clip) {
  const { adjust, look } = combinedAdjust(clip);
  const parts = [];
  if (adjust.brightness || adjust.exposure) parts.push(`brightness(${1 + adjust.brightness / 250 + adjust.exposure / 100})`);
  if (adjust.contrast) parts.push(`contrast(${1 + adjust.contrast / 100})`);
  if (adjust.saturation) parts.push(`saturate(${Math.max(0, 1 + adjust.saturation / 100)})`);
  if (adjust.hue) parts.push(`hue-rotate(${adjust.hue}deg)`);
  if (look.id === 'sepia') parts.push('sepia(0.8)');
  const blur = clip.effects?.find((e) => e.id === 'blur');
  if (blur) parts.push(`blur(${blur.amount * 8}px)`);
  if (clip.effects?.some((e) => e.id === 'invert')) parts.push('invert(1)');
  return parts.join(' ') || 'none';
}
