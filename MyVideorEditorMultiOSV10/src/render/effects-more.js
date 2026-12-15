// The larger set of picture effects: one small shader each, compiled when first used, run after the
// main shader (effects-gl.js). Several at once are chained on the same canvas.
const VERTEX = 'attribute vec2 p; varying vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
// Colours are straight (not premultiplied) inside an effect; `uv` starts at the bottom left.
const HEAD = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 uv; uniform sampler2D src; uniform vec2 size; uniform float time, k, flip;
#define PI 3.14159265
float rand(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 q){ vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f); return mix(mix(rand(i), rand(i + vec2(1, 0)), f.x), mix(rand(i + vec2(0, 1)), rand(i + vec2(1, 1)), f.x), f.y); }
float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
vec4 raw(vec2 p){ p = clamp(p, vec2(0.0), vec2(1.0)); if (flip > 0.5) p.y = 1.0 - p.y; return texture2D(src, p); }
vec3 tex(vec2 p){ vec4 c = raw(p); return c.a > 0.0 ? c.rgb / c.a : c.rgb; }
vec3 hue(float h){ return clamp(abs(fract(vec3(h) + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
vec3 blurred(vec2 p, float r){ vec3 s = tex(p); for (int i = 0; i < 12; i++) { float a = float(i) * 0.5236; vec2 o = vec2(cos(a), sin(a)) * r / size; s += tex(p + o) + tex(p + o * 0.5); } return s / 25.0; }
float edge(vec2 p, float w){ vec2 o = w / size; float a = luma(tex(p + vec2(-o.x, -o.y))), b = luma(tex(p + vec2(0.0, -o.y))), c = luma(tex(p + vec2(o.x, -o.y))), d = luma(tex(p + vec2(-o.x, 0.0))), e = luma(tex(p + vec2(o.x, 0.0))), f = luma(tex(p + vec2(-o.x, o.y))), g = luma(tex(p + vec2(0.0, o.y))), h = luma(tex(p + vec2(o.x, o.y))); return length(vec2(a + 2.0*d + f - c - 2.0*e - h, a + 2.0*b + c - f - 2.0*g - h)); }
vec3 quarter(vec2 p, vec2 dir, out float spread){ vec3 m = vec3(0.0), s = vec3(0.0); for (int i = 0; i <= 3; i++) for (int j = 0; j <= 3; j++) { vec3 c = tex(p + vec2(float(i), float(j)) * dir); m += c; s += c * c; } m /= 16.0; vec3 v = abs(s / 16.0 - m * m); spread = v.r + v.g + v.b; return m; }
vec3 oil(vec2 p, float r){ vec2 d = r / size; float a, b; vec3 best = quarter(p, d, a); vec3 c = quarter(p, -d, b); if (b < a) { a = b; best = c; } c = quarter(p, vec2(d.x, -d.y), b); if (b < a) { a = b; best = c; } c = quarter(p, vec2(-d.x, d.y), b); if (b < a) best = c; return best; }
mat2 turn(float t){ return mat2(cos(t), sin(t), -sin(t), cos(t)); }
`;
const aspect = 'vec2 a = vec2(size.x / size.y, 1.0);';
/** id → the body of `vec3 fx(vec2 p)`: k is the amount 0…1, time in seconds. */
const FX = {
  tiltShift: 'float d = smoothstep(0.08, 0.45, abs(p.y - 0.5)); return blurred(p, d * k * 26.0 * size.y / 1080.0);',
  radialBlur: 'vec3 s = vec3(0.0); for (int i = 0; i < 24; i++) s += tex(0.5 + (p - 0.5) * (1.0 - k * 0.35 * float(i) / 24.0)); return s / 24.0;',
  motionBlurH: 'vec3 s = vec3(0.0); for (int i = -12; i < 12; i++) s += tex(p + vec2(float(i) / 24.0 * k * 0.14, 0.0)); return s / 24.0;',
  spinBlur: `${aspect} vec2 c = (p - 0.5) * a; vec3 s = vec3(0.0); for (int i = -12; i < 12; i++) s += tex(0.5 + turn(float(i) / 24.0 * k * 0.5) * c / a); return s / 24.0;`,
  bokehBlur: 'float r = k * 24.0 * size.y / 1080.0; vec3 s = vec3(0.0); float w = 0.0; for (int i = 0; i < 48; i++) { float q = float(i); vec2 o = vec2(cos(q * 2.4), sin(q * 2.4)) * sqrt(q / 48.0) * r / size; vec3 c = tex(p + o); float g = 0.2 + pow(luma(c), 4.0) * 6.0; s += c * g; w += g; } return s / w;',
  softFocus: 'vec3 c = tex(p), b = blurred(p, 14.0 * size.y / 1080.0 + 4.0); return mix(c, 1.0 - (1.0 - c) * (1.0 - b * 0.75), k);',
  lensFlare: `${aspect} vec2 l = vec2(0.5 + 0.32 * cos(time * 0.25), 0.76 + 0.05 * sin(time * 0.4)); vec2 d = (p - l) * a; float r = length(d); vec3 o = vec3(1.0, 0.86, 0.6) * (0.05 / (r + 0.06) + 0.35 * exp(-abs(d.y) * 90.0) * exp(-r * 2.5)); for (int i = 1; i < 6; i++) { float f = float(i); vec2 q = (p - mix(l, 1.0 - l, f * 0.27)) * a; float z = 0.02 + 0.018 * mod(f * 3.0, 4.0); o += hue(f * 0.17) * 0.16 * (1.0 - smoothstep(z * 0.72, z, length(q))); } return tex(p) + o * k;`,
  lightLeaks: 'float a1 = noise(vec2(p.x * 1.6 + time * 0.25, p.y * 1.2 - time * 0.1)), b1 = noise(vec2(p.y * 1.4 - time * 0.18, p.x + 7.0)); float m = pow(a1, 2.0) * (1.0 - smoothstep(0.0, 0.75, p.x)) + pow(b1, 2.0) * smoothstep(0.3, 1.0, p.x); vec3 l = mix(vec3(1.0, 0.35, 0.1), vec3(1.0, 0.75, 0.3), b1) * m * 1.7 * k; return 1.0 - (1.0 - tex(p)) * (1.0 - clamp(l, 0.0, 1.0));',
  godRays: 'vec2 d = (p - vec2(0.5, 1.12)) / 28.0 * 0.8; vec2 q = p; float s = 0.0, w = 1.0; for (int i = 0; i < 28; i++) { q -= d; s += max(luma(tex(q)) - 0.55, 0.0) * w; w *= 0.95; } return tex(p) + vec3(1.0, 0.92, 0.72) * s * 0.2 * k;',
  starGlow: 'vec3 c = tex(p), s = vec3(0.0); for (int i = 1; i < 14; i++) { float f = float(i); vec2 o = f * 4.0 * size.y / 1080.0 / size; s += (max(tex(p + o) - 0.75, 0.0) + max(tex(p - o) - 0.75, 0.0) + max(tex(p + vec2(o.x, -o.y)) - 0.75, 0.0) + max(tex(p + vec2(-o.x, o.y)) - 0.75, 0.0)) * pow(0.8, f); } return c + s * 1.5 * k;',
  anamorphic: 'vec3 s = vec3(0.0); for (int i = -16; i < 16; i++) { float f = float(i) / 16.0; s += max(tex(p + vec2(f * 0.3, 0.0)) - 0.7, 0.0) * (1.0 - abs(f)); } return tex(p) + s * vec3(0.25, 0.5, 1.0) * 0.55 * k;',
  chromaEdge: 'vec2 d = (p - 0.5) * dot(p - 0.5, p - 0.5) * 0.18 * k; return vec3(tex(p + d).r, tex(p).g, tex(p - d).b);',
  crt: 'vec2 c = p - 0.5; vec2 q = 0.5 + c * (1.0 + dot(c, c) * 0.28 * k); if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec3(0.0); vec3 o = vec3(tex(q + vec2(0.0012 * k, 0.0)).r, tex(q).g, tex(q - vec2(0.0012 * k, 0.0)).b); o *= 1.0 - 0.28 * k * (0.5 + 0.5 * sin(q.y * 1400.0)); float m = mod(gl_FragCoord.x, 3.0); o *= mix(vec3(1.0), vec3(m < 1.0 ? 1.2 : 0.85, m >= 1.0 && m < 2.0 ? 1.2 : 0.85, m >= 2.0 ? 1.2 : 0.85), 0.6 * k); return o * (1.0 - dot(c, c) * 0.9 * k) * (1.0 + 0.1 * k);',
  lcd: 'float n = max(3.0, mix(8.0, 18.0, k) * size.y / 1080.0); vec3 c = tex((floor(p * size / n) + 0.5) * n / size); vec2 f = fract(p * size / n); vec3 m = vec3(step(f.x, 0.33), step(0.33, f.x) * step(f.x, 0.66), step(0.66, f.x)); return c * (m * 1.7 + 0.35) * (0.6 + 0.4 * smoothstep(0.0, 0.15, f.y) * (1.0 - smoothstep(0.85, 1.0, f.y)));',
  gameboy: 'vec2 g = vec2(160.0, 160.0 * size.y / size.x); float l = luma(tex((floor(p * g) + 0.5) / g)); l += (mod(floor(p.x * g.x) + floor(p.y * g.y), 2.0) - 0.5) * 0.1; vec3 c = l > 0.72 ? vec3(0.61, 0.74, 0.06) : l > 0.47 ? vec3(0.45, 0.58, 0.06) : l > 0.22 ? vec3(0.19, 0.38, 0.19) : vec3(0.06, 0.22, 0.06); return mix(tex(p), c, k);',
  oldFilm: 'float f = floor(time * 16.0); vec2 q = p + vec2(rand(vec2(f, 1.0)) - 0.5, rand(vec2(f, 2.0)) - 0.5) * 0.006 * k; vec3 c = mix(tex(q), luma(tex(q)) * vec3(1.08, 0.94, 0.72), k); for (int i = 0; i < 3; i++) { float x = rand(vec2(f, 5.0 + float(i))); if (rand(vec2(f, 9.0 + float(i))) > 0.55) c += 0.4 * k * (1.0 - smoothstep(0.0, 0.0014, abs(p.x - x - 0.002 * sin(p.y * 9.0)))); } vec2 s = vec2(rand(vec2(f, 20.0)), rand(vec2(f, 21.0))); c -= 0.6 * k * (1.0 - smoothstep(0.004, 0.012, length((p - s) * vec2(size.x / size.y, 1.0)))); c += (rand(p * size + f) - 0.5) * 0.18 * k; return c * (0.9 + 0.14 * rand(vec2(f, 3.0))) * (1.0 - k * 0.9 * dot(p - 0.5, p - 0.5));',
  badSignal: 'float b = floor(p.y * 28.0), f = floor(time * 10.0); float on = step(1.0 - 0.45 * k, rand(vec2(b, f))); vec2 q = p + vec2(on * (rand(vec2(b, f + 3.0)) - 0.5) * 0.2, 0.0); vec3 c = vec3(tex(q + vec2(0.012 * k, 0.0)).r, tex(q).g, tex(q - vec2(0.012 * k, 0.0)).b); float bar = 1.0 - smoothstep(0.0, 0.08, abs(fract(p.y + time * 0.2) - 0.5)); return c + bar * 0.2 * k + (rand(p * size + f) - 0.5) * 0.35 * k * max(on, bar);',
  interlaced: 'float odd = mod(floor(p.y * size.y / max(2.0, size.y / 360.0)), 2.0); return tex(p + vec2((odd - 0.5) * 0.02 * k, 0.0)) * (1.0 - 0.14 * k * (1.0 - odd));',
  dither: 'float s = max(1.0, size.y / 300.0); vec2 c = mod(floor(p * size / s), 4.0); float m = mod(c.x * 2.0 + c.y * 3.0 + floor(c.y / 2.0) * 5.0 + floor(c.x / 2.0) * 9.0, 16.0) / 16.0; vec3 t = tex((floor(p * size / s) + 0.5) * s / size); return mix(t, floor(t * 3.0 + m) / 3.0, k);',
  thermal: 'float l = luma(blurred(p, 3.0)); vec3 c = l < 0.25 ? mix(vec3(0.02, 0.0, 0.2), vec3(0.4, 0.0, 0.6), l * 4.0) : l < 0.5 ? mix(vec3(0.4, 0.0, 0.6), vec3(0.95, 0.2, 0.2), l * 4.0 - 1.0) : l < 0.75 ? mix(vec3(0.95, 0.2, 0.2), vec3(1.0, 0.8, 0.1), l * 4.0 - 2.0) : mix(vec3(1.0, 0.8, 0.1), vec3(1.0), l * 4.0 - 3.0); return mix(tex(p), c, k);',
  nightScope: `${aspect} float l = pow(luma(tex(p)), 0.7); vec3 c = vec3(0.12, 1.0, 0.25) * (l * 1.1 + (rand(p * size + time * 60.0) - 0.5) * 0.25) * (0.9 + 0.1 * sin(p.y * size.y)); c *= 1.0 - smoothstep(0.48, 0.56, length((p - 0.5) * a)); return mix(tex(p), c, k);`,
  xray: 'float l = smoothstep(0.1, 0.95, 1.0 - luma(tex(p))) + edge(p, 1.5) * 0.25; return mix(tex(p), l * vec3(0.72, 0.9, 1.0), k);',
  pencil: 'float e = edge(p, max(1.0, size.y / 800.0)); float l = luma(tex(p)); float h = noise(vec2((p.x * size.x + p.y * size.y) * 0.4, (p.x * size.x - p.y * size.y) * 0.04)); float s = (1.0 - clamp(e * 1.5, 0.0, 1.0)) * mix(1.0, 0.65 + 0.5 * h, 1.0 - smoothstep(0.2, 0.7, l)); return mix(tex(p), s * vec3(0.98, 0.97, 0.94), k);',
  ink: 'float e = edge(p, max(1.0, size.y / 700.0)); float l = luma(blurred(p, 2.0)); float s = step(e, 0.42) * step(0.18 + 0.1 * noise(p * 90.0), l); return mix(tex(p), vec3(s), k);',
  oil: 'return oil(p, 0.5 + 2.6 * k * size.y / 1080.0) * 1.04;',
  watercolour: 'vec2 q = p + (vec2(noise(p * 14.0), noise(p * 14.0 + 9.0)) - 0.5) * 0.012 * k; vec3 c = oil(q, 1.4 + 1.6 * size.y / 1080.0); c = mix(c, floor(c * 7.0 + 0.5) / 7.0, 0.4) * 0.75 + 0.27 - 0.14 * clamp(edge(p, 2.0), 0.0, 1.0); return mix(tex(p), c * (0.94 + 0.1 * noise(p * size * 0.35)), k);',
  cartoon: 'vec3 c = oil(p, 1.0 + size.y / 1080.0); float l = luma(c); c *= (floor(l * 5.0 + 0.5) / 5.0 + 0.05) / max(l, 0.03); c = mix(vec3(luma(c)), c, 1.35) * (1.0 - smoothstep(0.35, 0.75, edge(p, max(1.0, size.y / 720.0)))); return mix(tex(p), c, k);',
  popArt: 'vec2 c = floor(p * 2.0); float l = luma(tex(fract(p * 2.0))); float h = (c.x + c.y * 2.0) * 0.25; return mix(tex(p), l > 0.6 ? hue(h + 0.05) : l > 0.3 ? hue(h + 0.45) : vec3(0.08, 0.05, 0.12), k);',
  mosaicTiles: 'float n = mix(14.0, 56.0, k) * size.y / 1080.0; vec2 g = p * size / n, f = fract(g); vec3 c = tex((floor(g) + 0.5) * n / size); float b = smoothstep(0.0, 0.1, min(min(f.x, f.y), min(1.0 - f.x, 1.0 - f.y))); return c * (0.5 + 0.5 * b) * (1.0 + 0.16 * (f.y - 0.5));',
  hexTiles: 'float n = mix(12.0, 48.0, k) * size.y / 1080.0; vec2 q = p * size / n; vec2 s = vec2(1.0, 1.7320508); vec2 a = mod(q, s) - s * 0.5, b = mod(q - s * 0.5, s) - s * 0.5; vec2 g = dot(a, a) < dot(b, b) ? a : b; vec3 c = tex((q - g) * n / size); float d = max(abs(g.x), dot(abs(g), normalize(s))); return c * (1.0 - 0.4 * smoothstep(0.44, 0.5, d));',
  stainedGlass: 'float n = mix(50.0, 16.0, k); vec2 z = vec2(n, n * size.y / size.x); vec2 q = p * z, best = vec2(0.0); float d1 = 9.0, d2 = 9.0; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) { vec2 o = floor(q) + vec2(float(x), float(y)); vec2 c = o + vec2(rand(o), rand(o + 7.0)); float d = distance(q, c); if (d < d1) { d2 = d1; d1 = d; best = c; } else if (d < d2) d2 = d; } return tex(best / z) * 1.25 * smoothstep(0.03, 0.12, d2 - d1);',
  crosshatch: 'float l = luma(tex(p)); float s = max(5.0, size.y / 130.0), w = s * 0.22; float u = p.x * size.x + p.y * size.y, v = p.x * size.x - p.y * size.y; float o = 1.0; if (l < 0.85 && mod(u, s) < w) o = 0.0; if (l < 0.6 && mod(v, s) < w) o = 0.0; if (l < 0.4 && mod(u + s * 0.5, s) < w) o = 0.0; if (l < 0.22 && mod(v + s * 0.5, s) < w) o = 0.0; return mix(tex(p), mix(vec3(0.1, 0.1, 0.18), vec3(0.97, 0.95, 0.9), o), k);',
  emboss: 'vec2 o = max(1.0, size.y / 800.0) / size; float d = luma(tex(p + vec2(-o.x, o.y))) - luma(tex(p + vec2(o.x, -o.y))); return mix(tex(p), vec3(0.5 + d * 1.8), k);',
  neonEdges: 'float w = max(1.0, size.y / 700.0); float e = edge(p, w) + 0.5 * edge(p, w * 3.0); vec3 c = tex(p); float m = max(max(c.r, c.g), c.b); vec3 n = mix(hue(p.x * 0.5 + p.y * 0.3 + time * 0.08), c / max(m, 0.05), 0.5); return mix(c, n * clamp(e, 0.0, 1.6) + c * 0.1, k);',
  asciiDots: 'float n = max(5.0, mix(6.0, 18.0, k) * size.y / 1080.0); vec3 c = tex((floor(p * size / n) + 0.5) * n / size); float l = sqrt(luma(c)) * 0.55; float d = length(fract(p * size / n) - 0.5); return c / max(luma(c), 0.12) * 0.75 * (1.0 - smoothstep(l - 0.12, l, d));',
  threshold: 'float t = mix(0.25, 0.7, k); return vec3(smoothstep(t - 0.02, t + 0.02, luma(blurred(p, 1.5))));',
  swirl: `${aspect} vec2 c = (p - 0.5) * a; return tex(0.5 + turn(k * 5.0 * pow(max(0.0, 1.0 - length(c) / 0.62), 2.0)) * c / a);`,
  bulge: `${aspect} vec2 c = (p - 0.5) * a; float r = length(c) / 0.6; if (r < 1.0) c *= mix(1.0, max(r, 0.15), (1.0 - r * r) * k); return tex(0.5 + c / a);`,
  pinch: `${aspect} vec2 c = (p - 0.5) * a; float r = length(c) / 0.62; if (r < 1.0) c *= 1.0 + k * 1.1 * pow(1.0 - r, 1.5); return tex(0.5 + c / a);`,
  ripple: `${aspect} vec2 c = (p - 0.5) * a; float r = length(c); float s = sin(r * 60.0 - time * 5.0); return tex(p + normalize(c + 0.0001) * s * 0.012 * k * exp(-r * 1.6) / a) + s * 0.03 * k;`,
  mirrorV: 'return tex(vec2(p.x, p.y < 0.5 ? 1.0 - p.y : p.y));',
  mirrorFour: 'return tex(0.5 - abs(p - 0.5));',
  tileRepeat: 'vec2 q = p * floor(2.0 + k * 5.0); vec2 f = fract(q); if (mod(floor(q.x), 2.0) > 0.5) f.x = 1.0 - f.x; if (mod(floor(q.y), 2.0) > 0.5) f.y = 1.0 - f.y; return tex(f);',
  glassBlocks: 'float n = mix(60.0, 12.0, k); vec2 f = fract(p * vec2(n, n * size.y / size.x)) - 0.5; vec3 c = tex(p - f * 0.06 * k); float b = 1.0 - smoothstep(0.42, 0.5, max(abs(f.x), abs(f.y))); return c * (0.8 + 0.2 * b) + 0.12 * (1.0 - smoothstep(0.0, 0.1, abs(f.x + f.y + 0.4))) * b;',
  frosted: 'vec2 q = floor(p * size / 2.0); return tex(p + (vec2(rand(q), rand(q + 5.0)) - 0.5) * 0.05 * k) * 0.95 + 0.04;',
  shear: 'return tex(vec2(fract(p.x + (p.y - 0.5) * 0.8 * k), p.y));',
  tunnel: `${aspect} vec2 c = (p - 0.5) * a; float r = length(c); float e = 0.46 - 0.3 * k; if (r < e) return tex(p); return tex(0.5 + c / r * e / a) * (1.0 - smoothstep(0.0, 0.9, r - e) * 0.75);`,
  heatHaze: 'float y = p.y * 22.0 - time * 3.0; vec2 o = vec2(noise(vec2(p.x * 16.0, y)) - 0.5, noise(vec2(p.x * 16.0 + 5.0, y)) - 0.5); return tex(p + o * 0.02 * k * (1.0 - smoothstep(0.1, 1.0, p.y)));',
  strobe: 'float f = step(0.5, fract(time * (2.0 + k * 4.0))); return mix(tex(p), vec3(1.0), f * 0.75 * k);',
  rgbWave: 'return vec3(tex(p + vec2(sin(p.y * 10.0 + time * 4.0) * 0.02 * k, 0.0)).r, tex(p).g, tex(p + vec2(sin(p.y * 13.0 - time * 3.0) * 0.02 * k, 0.0)).b);',
  hueCycle: 'vec3 c = tex(p); float t = time * 1.4; vec3 ax = vec3(0.57735); vec3 r = c * cos(t) + cross(ax, c) * sin(t) + ax * dot(ax, c) * (1.0 - cos(t)); return mix(c, r, k);',
  rainGlass: `${aspect} vec2 q = p; float wet = 0.0; for (int i = 0; i < 3; i++) { float f = float(i); vec2 g = p * a * (9.0 + f * 6.0); g.y += time * (0.5 + 0.3 * f) + rand(vec2(floor(g.x), f)) * 9.0; vec2 id = floor(g); vec2 c = fract(g) - vec2(0.3 + 0.4 * rand(id), 0.5); float d = length(c * vec2(1.0, 0.65)); if (rand(id + 3.0) > 0.5 && d < 0.17) { q = p + c * 0.1 * (1.0 + k); wet = 0.1 * (1.0 - d / 0.17); } } return wet > 0.0 ? tex(q) + wet : blurred(p, 10.0 * k * size.y / 1080.0);`,
  underwater: 'vec2 q = p + vec2(sin(p.y * 9.0 + time * 1.6), cos(p.x * 8.0 + time * 1.3)) * 0.012 * k; vec3 c = tex(q); float l = pow(noise(q * 9.0 + time * 0.7) * noise(q * 13.0 - time * 0.5), 2.0) * 2.4; return mix(c, c * vec3(0.35, 0.82, 0.95) + vec3(0.0, 0.07, 0.12) + l * vec3(0.4, 0.75, 0.8), k);',
  breathe: 'return tex(0.5 + (p - 0.5) * (1.0 - 0.12 * k * (0.5 + 0.5 * sin(time * 2.2))));',
  sway: `${aspect} return tex(0.5 + turn(sin(time * 1.6) * 0.1 * k) * ((p - 0.5) * a) / a * (1.0 - 0.16 * k));`,
  scanSweep: 'float d = p.x + p.y * 0.35 - fract(time * 0.35) * 1.9 + 0.3; float l = 1.0 - smoothstep(0.0, 0.16, abs(d)); return tex(p) * (1.0 + l * 1.3 * k) + l * 0.12 * k;',
};
export const MORE_SHADERS = Object.keys(FX);
export const fragmentOf = (id) => `${HEAD}\nvec3 fx(vec2 p){ ${FX[id]} }\nvoid main(){ float al = raw(uv).a; gl_FragColor = vec4(clamp(fx(uv), 0.0, 1.0) * al, al); }`;

export class MoreEffects {
  constructor() { this.programs = new Map(); this.canvas = null; this.errors = []; }

  start() {
    if (this.canvas) return;
    this.canvas = document.createElement('canvas');
    this.gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, alpha: true });
    const { gl } = this;
    if (!gl) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE);
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  program(id) {
    if (this.programs.has(id)) return this.programs.get(id);
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragmentOf(id)]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) this.errors.push(`${id}: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(program, s);
    }
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    const entry = gl.getProgramParameter(program, gl.LINK_STATUS) ? { program, at: Object.fromEntries(['size', 'time', 'k', 'flip'].map((n) => [n, gl.getUniformLocation(program, n)])) } : null;
    this.programs.set(id, entry);
    return entry;
  }

  /** `source` with the effects of `list` ([{ id, amount }]), one after another; the source itself when there is nothing to do. */
  apply(source, width, height, list, time = 0, virtual = null) {
    const wanted = list?.filter((x) => FX[x.id] && x.amount > 0) ?? [];
    if (!wanted.length) return source;
    this.start();
    const { gl } = this;
    if (!gl) return source;
    const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    gl.viewport(0, 0, w, h);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); } catch { return source; }
    let drawn = false; // an uploaded picture starts at the top, one copied from the canvas at the bottom
    for (const x of wanted) {
      const entry = this.program(x.id);
      if (!entry) continue;
      if (drawn) gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 0, 0, w, h, 0);
      gl.useProgram(entry.program);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(entry.at.size, ...(virtual ?? [w, h]));
      gl.uniform1f(entry.at.time, time % 600);
      gl.uniform1f(entry.at.k, x.amount);
      gl.uniform1f(entry.at.flip, drawn ? 0 : 1);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawn = true;
    }
    return drawn ? this.canvas : source;
  }
}
