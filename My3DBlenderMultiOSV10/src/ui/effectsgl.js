// Drawings with effects on the graphics card: each is drawn alone with everything in front of it cut out. A view runs the effects as shaders and lays
// the picture on the canvas; a render reads it back and goes on as the other engines do (gpencilfx.js, which the shaders follow line by line).
import * as THREE from 'three';
import { EFFECTS, LIGHT, applyEffects, onto, shownEffects, toEffects } from '../core/gpencilfx.js';
import { MOST, hasBlends, layerSets, layersTogether, partsOfSet } from '../core/gpencilblend.js';
import { drawnData } from '../core/gn/scene.js';
import { getObject } from '../core/doc.js';
import { effectDrawings, frameOf } from './effectspass.js';

/** Where strokes with effects are drawn: no other camera sees them. */
export const EFFECT_LAYER = 10;
const BLOCK_LAYER = 9;
const HIDE_LAYER = 12;
const DEG = Math.PI / 180;

/** Draws one drawing alone into `target`, whose colour is left times its cover. `set`: only these of its layers, behind what lower ones hide. */
function drawAlone(renderer, sync, camera, obj, target, set = null) {
  const { scene } = sync;
  const held = { background: scene.background, override: scene.overrideMaterial, mask: camera.layers.mask, auto: renderer.autoClear, alpha: renderer.getClearAlpha(), colour: renderer.getClearColor(new THREE.Color()), to: renderer.getRenderTarget(), shadows: renderer.shadowMap.autoUpdate };
  const blockers = [];
  const block = (m) => { if (m?.visible) { m.layers.enable(BLOCK_LAYER); blockers.push(m); } };
  for (const item of sync.items.values()) if (item.group.visible) { block(item.mesh); for (const m of item.grease ?? []) if (m.layers.isEnabled(0)) block(m); }
  for (const m of sync.instanceRoot.children) if (!m.userData.hullOf) block(m);
  const own = sync.items.get(obj.id)?.grease ?? [];
  const chosen = new Map(own.map((m) => [m, false]));
  if (set) { chosen.clear(); for (const [p, hides] of partsOfSet(own.map((m) => ({ m, layer: { name: m.userData.layer } })), obj.data, set)) chosen.set(p.m, hides); }
  for (const [m, hides] of chosen) if (!hides) m.layers.set(EFFECT_LAYER + 1);
  const lights = [];
  scene.traverse((o) => { if (o.isLight) { o.layers.enable(EFFECT_LAYER + 1); lights.push(o); } });
  scene.background = null;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  renderer.clear(true, true, true);
  scene.overrideMaterial = depthOnly;
  camera.layers.set(BLOCK_LAYER);
  renderer.render(scene, camera);
  scene.overrideMaterial = null;
  const hiders = [...chosen].filter(([, hides]) => hides).map(([m]) => [m, m.material.depthWrite]);
  if (hiders.length) {
    for (const [m] of hiders) { m.layers.set(HIDE_LAYER); Object.assign(m.material, { colorWrite: false, depthWrite: true }); }
    camera.layers.set(HIDE_LAYER);
    renderer.render(scene, camera);
    for (const [m, depthWrite] of hiders) Object.assign(m.material, { colorWrite: true, depthWrite });
  }
  camera.layers.set(EFFECT_LAYER + 1);
  renderer.render(scene, camera);
  for (const m of own) m.layers.set(EFFECT_LAYER);
  for (const m of blockers) m.layers.disable(BLOCK_LAYER);
  for (const l of lights) l.layers.disable(EFFECT_LAYER + 1);
  camera.layers.mask = held.mask;
  Object.assign(scene, { background: held.background, overrideMaterial: held.override });
  renderer.shadowMap.autoUpdate = held.shadows;
  renderer.setClearColor(held.colour, held.alpha);
  renderer.autoClear = held.auto;
  renderer.setRenderTarget(held.to);
}
const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
const pictureTarget = (w, h) => new THREE.WebGLRenderTarget(w, h, { type: THREE.FloatType, samples: 4 });

/** The light of a render with its drawings on it. `sync` has drawn the scene without them (sync.apart). */
export function drawingsOver(renderer, sync, doc, camera, light) {
  const list = effectDrawings(doc, camera.matrixWorldInverse, { render: true });
  if (!list.length) return light;
  const { width, height } = light;
  const target = pictureTarget(width, height);
  const raw = new Float32Array(width * height * 4);
  let image = light;
  for (const obj of list) {
    const seen = (set) => {
      drawAlone(renderer, sync, camera, obj, target, set);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, raw);
      const data = new Float32Array(raw.length);
      for (let y = 0; y < height; y++) data.set(raw.subarray(y * width * 4, (y + 1) * width * 4), (height - 1 - y) * width * 4);
      return { width, height, data };
    };
    const sets = hasBlends(obj) ? layerSets(drawnData(doc, obj)) : null;
    if (sets && !sets.length) continue;
    image = onto(image, applyEffects(sets ? layersTogether(sets, sets.map(seen)) : toEffects(seen(null)), shownEffects(doc, obj, { render: true }), frameOf(doc, obj, camera, width, height)));
  }
  target.dispose();
  return image;
}

// ─────────────── in a view

const VERTEX = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';
const HEAD = `precision highp float; precision highp int;
layout(location = 0) out vec4 outColor; layout(location = 1) out vec4 outReveal;
uniform sampler2D colour; uniform sampler2D reveal; uniform vec2 size; uniform vec2 at; uniform float unit; uniform vec4 a; uniform vec4 b; uniform vec4 c; uniform vec4 d; uniform int kind; uniform int count;
vec2 here() { return gl_FragCoord.xy; }
vec3 col(vec2 p) { return texture(colour, clamp(p, vec2(0.5), size - 0.5) / size).rgb; }
vec3 rev(vec2 p) { return texture(reveal, clamp(p, vec2(0.5), size - 0.5) / size).rgb; }
float cover(vec3 r) { return 1.0 - (r.r + r.g + r.b) / 3.0; }
float weight(int i, out float x) { x = count < 1 ? 0.0 : float(i) / float(count); return exp(-x * x / 0.245); }
vec2 wave(vec2 p, vec2 from, vec4 w) { bool down = w.w > 0.5; float along = (down ? p.x - from.x : p.y - from.y) / (w.y * unit) + w.z; return down ? vec2(p.x, p.y - w.x * unit * sin(along)) : vec2(p.x + w.x * unit * sin(along), p.y); }
void lay(int mode, inout vec3 color, inout vec3 r, vec3 ink, float t) {
  if (mode == 0) { color = color * (1.0 - t) + ink * t; r *= 1.0 - t; }
  else if (mode == 1) color += ink * t;
  else if (mode == 2) color = max(vec3(0), color - ink * t);
  else if (mode == 3) { vec3 f = 1.0 - t + ink * t; color *= f; r = min(vec3(1), r * f); }
  else if (mode == 4) { vec3 f = 1.0 / max(vec3(1e-6), 1.0 - ink * t); color *= f; r = min(vec3(1), r * f); }
  else { vec3 low = vec3(lessThan(ink, vec3(0.5))); vec3 f = mix(2.0 * ink, 2.0 * (1.0 - ink), low); vec3 more = low * (2.0 * ink - 1.0); color = color * (1.0 - t + t * f) + t * more; r = min(vec3(1), r * (1.0 - t + t * f)); }
}
`;
const END = '\n  outColor = vec4(color, 1.0); outReveal = vec4(r, 1.0);\n}';
/** Reads at another place, as most effects do. */
const moving = (place) => `${HEAD}void main() { vec2 p = here(); bool gone = false;\n${place}\n  vec3 color = gone ? vec3(0) : col(p); vec3 r = gone ? vec3(1) : rev(p);${END}`;
const SHADERS = {
  START: `${HEAD}void main() { vec4 s = texelFetch(colour, ivec2(here()), 0); vec3 color = s.rgb; vec3 r = vec3(1.0 - clamp(s.a, 0.0, 1.0));${END}`,
  EMPTY: `${HEAD}void main() { vec3 color = vec3(0); vec3 r = vec3(1);${END}`,
  // extra: a layer by itself, a.x: how strong it is
  LAYER: `${HEAD}uniform sampler2D extra; void main() { vec3 color = col(here()); vec3 r = rev(here()); vec4 s = texelFetch(extra, ivec2(here()), 0); vec3 ink = s.rgb; float t = clamp(s.a, 0.0, 1.0) * a.x;
  if (t > 0.0) {
    vec3 f = vec3(1.0 - t); vec3 more = vec3(0);
    if (kind == 1) { f = vec3(1); more = ink * t; }
    else if (kind == 2) { f = vec3(1); more = -ink * t; }
    else if (kind == 3) f += ink * a.x;
    else if (kind == 4) f = 1.0 / max(vec3(1.0 / ${MOST}.0), 1.0 - ink * t);
    else if (kind == 5) { vec3 low = vec3(lessThan(ink, vec3(0.5))); f += t * mix(2.0 * ink, 2.0 * (1.0 - ink), low); more = low * t * (2.0 * ink - 1.0); }
    else more = ink * a.x;
    color = color * f + more; r *= f;
  }${END}`,
  // a.xy: the way from the middle to the last reading
  SMEAR: `${HEAD}void main() { vec3 color = vec3(0); vec3 r = vec3(0); float sum = 0.0;
  for (int i = -count; i <= count; i++) { float x; float w = weight(i, x); vec2 p = here() + x * a.xy; color += w * col(p); r += w * rev(p); sum += w; }
  color /= sum; r /= sum;${END}`,
  COLORIZE: `${HEAD}void main() { vec3 color = col(here()); vec3 r = rev(here()); float grey = dot(color, vec3(${LIGHT.join(', ')}));
  if (kind == 3) { color *= a.x; r = 1.0 - (1.0 - r) * a.x; }
  else if (kind == 2) color = grey * (grey <= a.x ? b.rgb : c.rgb);
  else { vec3 to = kind == 0 ? vec3(grey) : kind == 4 ? grey * b.rgb : vec3(dot(color, vec3(0.393, 0.769, 0.189)), dot(color, vec3(0.349, 0.686, 0.168)), dot(color, vec3(0.272, 0.534, 0.131))); color = mix(color, to, a.x); }${END}`,
  FLIP: moving('if (a.x > 0.5) p.x = size.x - p.x; if (a.y > 0.5) p.y = size.y - p.y;'),
  WAVE: moving('p = wave(p, at, a);'),
  SWIRL: moving(`vec2 q = p - a.xy; float far = length(q);
  if (far <= a.z) { float turn = pow(1.0 - far / a.z, 2.0) * a.w; float co = cos(turn), si = sin(turn); p = a.xy + vec2(q.x * co + q.y * si, q.y * co - q.x * si); } else gone = b.x > 0.5;`),
  // What glows, chosen reading by reading: its colour and its cover.
  GLOW: `${HEAD}void main() { vec3 color = vec3(0); float cov = 0.0; float sum = 0.0;
  for (int i = -count; i <= count; i++) { float x; float w = weight(i, x); sum += w; vec2 p = here() + x * a.xy; vec3 s = col(p); vec3 off = abs(s - b.rgb);
    bool on = kind == 0 ? (s.r + s.g + s.b) / 3.0 > a.z : max(off.r, max(off.g, off.b)) < a.z; if (on) { color += w * s * c.rgb; cov += w * cover(rev(p)); } }
  color /= sum; vec3 r = vec3(cov / sum);${END}`,
  // extra: the glow, its second way blurred here. a.z: opacity, a.w: under
  GLOWN: `${HEAD}uniform sampler2D extra; uniform sampler2D extraCover; void main() { vec3 color = col(here()); vec3 r = rev(here()); vec3 g = vec3(0); float t = 0.0; float sum = 0.0;
  for (int i = -count; i <= count; i++) { float x; float w = weight(i, x); sum += w; vec2 p = clamp(here() + x * a.xy, vec2(0.5), size - 0.5) / size; g += w * texture(extra, p).rgb; t += w * texture(extraCover, p).r; }
  g /= sum; t /= sum; float part = a.z * (a.w > 0.5 ? 1.0 - cover(r) : 1.0); vec3 ink = g * part;
  if (kind == 0) { color = color * (1.0 - t * part) + ink; r *= 1.0 - t * part; } else if (kind == 1) color += ink * t; else if (kind == 2) color = max(vec3(0), color - ink * t);
  else if (kind == 3) { vec3 f = 1.0 - t * part + ink; color *= f; r = min(vec3(1), r * f); } else { vec3 f = 1.0 / max(vec3(1e-6), 1.0 - ink * t); color *= f; r = min(vec3(1), r * f); }${END}`,
  // a.xy: the size of a square, a.z: readings beside the middle one each way, b.xy: which way
  PIXEL: `${HEAD}void main() { vec2 p = here(); vec2 m = at + floor((p - at) / a.xy + 0.5) * a.xy;
  if (a.z < -0.5) { m = floor(m) + 0.5; vec3 color = col(m); vec3 r = rev(m); outColor = vec4(color, 1.0); outReveal = vec4(r, 1.0); return; }
  vec2 q = mix(p, m, b.xy); float s = dot(a.xy, b.xy); vec3 color = vec3(0); vec3 r = vec3(0); int k = int(a.z);
  for (int i = -k; i <= k; i++) { vec2 o = q + b.xy * float(i) * s / float(2 * k + 2); color += col(o); r += rev(o); }
  color /= float(2 * k + 1); r /= float(2 * k + 1);${END}`,
  /** How much of what is behind shows at the rim's place. */
  RIM: `${HEAD}void main() { vec3 s = rev(here() + a.xy); vec3 color = vec3((s.r + s.g + s.b) / 3.0); vec3 r = vec3(1);${END}`,
  RIMMED: `${HEAD}uniform sampler2D extra; void main() { vec3 color = col(here()); vec3 r = rev(here()); float own = cover(r); vec3 off = abs(color - b.rgb * own);
  if (max(off.r, max(off.g, off.b)) >= 0.05) lay(kind, color, r, a.rgb, texture(extra, here() / size).r * own);${END}`,
  // a.xy: about, a.zw: offset in pixels, b.xy: scale, b.zw: the turn, c: the wave, d.x: waving
  SHADOW: `${HEAD}void main() { vec2 p = here() - a.xy; vec2 q = (vec2(p.x * b.z - p.y * b.w, p.y * b.z + p.x * b.w) - a.zw) / b.xy;
  if (d.x > 0.5) { vec2 u = wave(vec2(q.x * b.z + q.y * b.w, q.y * b.z - q.x * b.w), vec2(0), c); q = vec2(u.x * b.z - u.y * b.w, u.y * b.z + u.x * b.w); }
  vec3 color = vec3(cover(rev(q + a.xy))); vec3 r = vec3(1);${END}`,
  SHADOWED: `${HEAD}uniform sampler2D extra; void main() { vec3 color = col(here()); vec3 r = rev(here()); lay(0, color, r, a.rgb, texture(extra, here() / size).r * a.a * (1.0 - cover(r)));${END}`,
};
const BLENDS = { REGULAR: 0, NORMAL: 0, ADD: 1, SUBTRACT: 2, MULTIPLY: 3, DIVIDE: 4, OVERLAY: 5, HARDLIGHT: 5 };
/** On the canvas: first what is behind is let through, then the colour is added, as the view shows colours. */
const SHOW = [
  ['uniform sampler2D colour; uniform sampler2D reveal; uniform vec2 size; void main() { gl_FragColor = vec4(texture2D(reveal, gl_FragCoord.xy / size).rgb, 1.0); }', { blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor }],
  ['uniform sampler2D colour; uniform sampler2D reveal; uniform vec2 size; void main() { vec3 s = texture2D(colour, gl_FragCoord.xy / size).rgb; vec3 r = texture2D(reveal, gl_FragCoord.xy / size).rgb; float a = clamp(1.0 - (r.r + r.g + r.b) / 3.0, 0.0, 1.0); a = a > 0.001 ? a : 1.0; gl_FragColor = vec4(s / a, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n gl_FragColor.rgb *= a; }', { blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }],
];

/**
 * Layers that blend are worked out on the light behind them, so the colours of the canvas are taken back to the light they show: the view's look
 * (viewlook.js) step by step from its end. Its curves are found by halving, each of the ways they can bend being one way only.
 */
const LIT = `uniform sampler2D colour; uniform sampler2D reveal; uniform sampler2D canvas; uniform vec2 size;
#ifdef TONE_MAPPING
float lookCurve(float x, int k) { return lookLine(lookLine(x).a)[k]; }
#endif
vec3 lightOf(vec3 c) {
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
#ifdef TONE_MAPPING
  if (lookHow.y != 1.0) {
    c = pow(mix(c * 12.92, 1.055 * pow(max(c, 1e-9), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), vec3(1.0 / lookHow.y));
    c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  }
  if (lookHow.z > 0.5) { c = min(c, 0.999); vec3 p = 2.51 - 2.43 * c, q = 0.03 - 0.59 * c; c = (-q + sqrt(q * q + 4.0 * p * 0.14 * c)) / (2.0 * p) / 0.6; }
  c /= lookHow.x;
  if (lookScale.w > 0.5) c = inverse(transpose(mat3(lookWhite[0].rgb, lookWhite[1].rgb, lookWhite[2].rgb))) * c;
  if (lookBlack.w > 0.5) {
    for (int k = 0; k < 3; k++) {
      float low = -1.0, high = 8.0;
      for (int i = 0; i < 24; i++) { float m = (low + high) * 0.5; if (lookCurve(m, k) < c[k]) low = m; else high = m; }
      c[k] = high;
    }
    c = c / lookScale.rgb + lookBlack.rgb;
  }
#endif
  return c;
}
void main() {
  vec2 p = gl_FragCoord.xy / size; vec3 s = texture2D(colour, p).rgb; vec3 r = texture2D(reveal, p).rgb;
  if (max(max(abs(s.r), abs(s.g)), abs(s.b)) < 1e-5 && max(max(abs(r.r - 1.0), abs(r.g - 1.0)), abs(r.b - 1.0)) < 1e-5) discard;
  gl_FragColor = vec4(max(vec3(0), lightOf(texture2D(canvas, p).rgb) * r + s), 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

export class ViewEffects {
  constructor(renderer) {
    this.renderer = renderer;
    this.materials = new Map();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
  }

  sized(w, h) {
    if (this.picture?.width === w && this.picture.height === h) return;
    this.drop();
    this.picture = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
    this.pairs = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, count: 2, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
  }
  drop() { this.picture?.dispose(); for (const p of this.pairs ?? []) p.dispose(); this.picture = null; }
  dispose() { this.drop(); this.canvas?.dispose(); this.lit?.dispose(); for (const m of this.materials.values()) m.dispose(); this.quad.geometry.dispose(); }

  pass(name, from, to, values = {}) {
    let m = this.materials.get(name);
    if (!m) {
      const uniforms = Object.fromEntries(['colour', 'reveal', 'extra', 'extraCover', 'size', 'at', 'unit', 'a', 'b', 'c', 'd', 'kind', 'count'].map((k) => [k, { value: null }]));
      m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader: SHADERS[name], uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false });
      this.materials.set(name, m);
    }
    const zero = new THREE.Vector4();
    const all = { ...this.common, a: zero, b: zero, c: zero, d: zero, kind: 0, count: 0, extra: null, extraCover: null, colour: from.textures?.[0] ?? from.texture, reveal: from.textures?.[1] ?? null, ...values };
    for (const [k, v] of Object.entries(all)) if (m.uniforms[k]) m.uniforms[k].value = Array.isArray(v) ? new THREE.Vector4(...v, ...Array(4 - v.length).fill(0)) : v;
    this.blit(m, to);
  }
  blit(material, to) {
    const { renderer } = this;
    this.quad.material = material;
    const held = [renderer.autoClear, renderer.shadowMap.enabled];
    renderer.autoClear = false;
    renderer.shadowMap.enabled = false;
    renderer.setRenderTarget(to);
    renderer.render(this.scene, this.camera);
    [renderer.autoClear, renderer.shadowMap.enabled] = held;
  }

  /** Draws the drawings with effects over the canvas. True when there were any. */
  draw(doc, sync, camera, { shown = null } = {}) {
    const list = effectDrawings(doc, camera.matrixWorldInverse).filter((o) => sync.items.get(o.id)?.group.visible && sync.items.get(o.id).grease?.some((m) => m.layers.isEnabled(EFFECT_LAYER)) && (!shown || shown.has(o.id)));
    if (!list.length) return false;
    const { renderer } = this;
    const canvas = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.sized(canvas.x, canvas.y);
    const size = canvas.clone();
    for (const obj of list) {
      const sets = hasBlends(obj) ? layerSets(drawnData(doc, obj)) : null;
      if (!sets) drawAlone(renderer, sync, camera, obj, this.picture);
      const frame = frameOf(doc, obj, camera, size.x, size.y);
      this.common = { size, at: new THREE.Vector2(...frame.at), unit: frame.unit };
      let [now, next, side] = this.pairs;
      const step = (name, values) => { this.pass(name, now, next, values); [now, next] = [next, now]; };
      const smear = (way, n) => { if (n > 0 && (way[0] || way[1])) step('SMEAR', { a: way, count: n }); };
      const ways = (s, turn, unit) => [[s[0] * unit * Math.cos(turn), s[0] * unit * Math.sin(turn)], [-s[1] * unit * Math.sin(turn), s[1] * unit * Math.cos(turn)]];
      if (sets) {
        this.pass('EMPTY', this.picture, now);
        for (const set of sets) { drawAlone(renderer, sync, camera, obj, this.picture, set); step('LAYER', { a: [set.opacity], kind: BLENDS[set.mode], extra: this.picture.texture }); }
      } else this.pass('START', this.picture, now);
      for (const e of shownEffects(doc, obj)) {
        const turn = (e.rotation ?? 0) * DEG;
        const wave = [e.amplitude ?? 0, e.period || 1, e.phase ?? 0, e.orientation === 'HORIZONTAL' ? 1 : 0];
        // A mask beside the picture: made, blurred, then used.
        const aside = (name, values, size2, turn2, n) => {
          this.pass(name, now, side, values);
          const kept = now;
          [now, side] = [side, kept];
          for (const way of ways(size2, turn2, frame.unit)) smear(way, n);
          [now, side] = [kept, now];
        };
        if (e.type === 'BLUR') for (const way of e.useDof ? ways([frame.blur ?? 0, frame.blur ?? 0], turn, 1) : ways(e.size, turn, frame.unit)) smear(way, e.samples);
        else if (e.type === 'COLORIZE') step('COLORIZE', { a: [e.factor], b: e.lowColor, c: e.highColor, kind: EFFECTS.COLORIZE.props.mode.options.indexOf(e.mode) });
        else if (e.type === 'FLIP') step('FLIP', { a: [Number(e.flipX), Number(e.flipY)] });
        else if (e.type === 'WAVE') step('WAVE', { a: wave });
        else if (e.type === 'SWIRL') { const m = getObject(doc, e.object) && frame.placeOf(e.object); if (m) step('SWIRL', { a: [m[0], m[1], e.radius * 0.001 * m[2], e.angle * DEG], b: [Number(e.transparent)] }); } else if (e.type === 'GLOW') {
          const [first, second] = ways(e.size, turn, renderer.getPixelRatio());
          this.pass('GLOW', now, side, { a: [...first, e.threshold], b: e.selectColor, c: e.glowColor, kind: e.mode === 'COLOR' ? 1 : 0, count: e.samples });
          step('GLOWN', { a: [...second, e.opacity, Number(e.glowUnder)], kind: BLENDS[e.blendMode], count: second[0] || second[1] ? e.samples : 0, extra: side.textures[0], extraCover: side.textures[1] });
        } else if (e.type === 'PIXEL') {
          const s = e.size.map((v) => Math.max(1, v * frame.unit));
          if (!e.antialias) step('PIXEL', { a: [...s, -1] });
          else for (const k of [0, 1]) step('PIXEL', { a: [...s, Math.min(2, Math.floor(s[k] / 2))], b: k ? [0, 1] : [1, 0] });
        } else if (e.type === 'RIM') {
          aside('RIM', { a: e.offset.map((v) => v * frame.unit) }, e.blur, 0, e.samples);
          step('RIMMED', { a: e.rimColor, b: e.maskColor, kind: BLENDS[e.mode], extra: side.textures[0] });
        } else if (e.type === 'SHADOW') {
          const about = (e.useObject && frame.placeOf(e.object)) || frame.at;
          aside('SHADOW', { a: [about[0], about[1], e.offset[0] * frame.unit, e.offset[1] * frame.unit], b: [e.scale[0] || 1e-6, e.scale[1] || 1e-6, Math.cos(turn), Math.sin(turn)], c: wave, d: [e.useWave && e.period > 0 ? 1 : 0] }, e.blur, -turn, e.samples);
          step('SHADOWED', { a: e.shadowColor, extra: side.textures[0] });
        }
      }
      this.last = now;
      if (sets) this.showLit(now, size); else this.show(now, size);
    }
    return true;
  }
  /** Over what is on the canvas, as the light it shows. */
  showLit(from, size) {
    this.lit ??= new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader: LIT, uniforms: { colour: { value: null }, reveal: { value: null }, canvas: { value: null }, size: { value: null } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: true });
    if (this.canvas?.image.width !== size.x || this.canvas.image.height !== size.y) { this.canvas?.dispose(); this.canvas = new THREE.FramebufferTexture(size.x, size.y); }
    this.renderer.setRenderTarget(null);
    this.renderer.copyFramebufferToTexture(this.canvas);
    Object.assign(this.lit.uniforms.colour, { value: from.textures[0] });
    this.lit.uniforms.reveal.value = from.textures[1];
    this.lit.uniforms.canvas.value = this.canvas;
    this.lit.uniforms.size.value = size;
    this.blit(this.lit, null);
  }
  show(from, size) {
    this.shown ??= SHOW.map(([fragmentShader, blend]) => new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms: { colour: { value: null }, reveal: { value: null }, size: { value: null } }, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, ...blend }));
    for (const m of this.shown) {
      Object.assign(m.uniforms.colour, { value: from.textures[0] });
      m.uniforms.reveal.value = from.textures[1];
      m.uniforms.size.value = size;
      this.blit(m, null);
    }
  }
}
