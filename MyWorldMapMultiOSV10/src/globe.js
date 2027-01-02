// The whole earth, turning: map tiles on a ball, day and night, borders, names, and over it marks,
// ways and the area that becomes 3D. Lengths are radii of the earth, so the ground lies at 1.
import { pictureOr, sizeOf, Later } from './net.js';
import { ask, full } from './engine.js';
import { L, length } from './i18n.js';
import { toMap, fromMap, metres, bounds, LEAST, MOST } from './map2d.js';
import { inks } from './measure.js';
import { writeNames } from './names.js';

const RAD = Math.PI / 180; const TAU = Math.PI * 2; const EARTH = 6371008.8;
/** As near as one comes: some 600 m over the ground. */
export const NEAREST = 0.0001;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const turnOf = (lon) => ((lon + 540) % 360 + 360) % 360 - 180;
/** The place on the ball. */
export const onBall = (lon, lat) => { const [a, b] = [lon * RAD, lat * RAD]; const c = Math.cos(b); return [c * Math.cos(a), c * Math.sin(a), Math.sin(b)]; };
const fromBall = ([x, y, z]) => ({ lon: Math.atan2(y, x) / RAD, lat: Math.asin(clamp(z, -1, 1)) / RAD });
/** Where the sun stands over the earth at a moment, as a place on the ball. */
export function sunAt(t) { const s = ask('sun', { t, lon: 0, lat: 0 }); const [a, h] = [s.azimuth * RAD, s.altitude * RAD]; return [Math.sin(h), Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h)]; }

const HEAD = '#version 300 es\nprecision highp float;\n';
const BACK = [`${HEAD}out vec2 p; void main() { p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }`, `${HEAD}
in vec2 p; out vec4 o; uniform vec2 uK, uMove; uniform float uD, uLit, uStars; uniform vec3 uSunV, uE, uN, uZ, uSea;
float hash(vec3 v) { v = fract(v * vec3(0.1031, 0.1030, 0.0973)); v += dot(v, v.yzx + 33.33); return fract((v.x + v.y) * v.z); }
void main() {
  vec3 r = normalize(vec3((p - uMove) * uK, -1.0));
  float t = -r.z * uD; vec3 c = vec3(0.0, 0.0, uD) + r * t; float b = length(c);
  vec3 w = uE * r.x + uN * r.y + uZ * r.z;
  vec3 col = mix(vec3(0.012, 0.018, 0.045), vec3(0.03, 0.045, 0.10), 0.5 + 0.5 * w.z);
  for (int i = 0; i < 2; i++) { vec3 q = w * (i == 0 ? 95.0 : 190.0); vec3 k = floor(q); float h = hash(k + float(i) * 17.0); if (h > 0.985) { vec3 s = k + 0.25 + 0.5 * vec3(hash(k + 1.7), hash(k + 3.1), hash(k + 7.9)); float d = length(q - s); col += uStars * vec3(0.9 + 0.1 * hash(k + 5.0), 0.95, 1.0) * smoothstep(0.22, 0.02, d) * (0.35 + 0.65 * hash(k + 9.0)); } }
  float day = mix(1.0, smoothstep(-0.35, 0.25, dot(c / b, uSunV)), uLit);
  if (b >= 1.0) { float g = exp(-(b - 1.0) * 26.0); col += vec3(0.22, 0.50, 1.0) * g * 0.85 * day + vec3(0.5, 0.75, 1.0) * exp(-(b - 1.0) * 140.0) * 0.45 * day; }
  else col = uSea * mix(0.16, 1.0, day);
  o = vec4(col, 1.0);
}`];
const TILE = [`${HEAD}layout(location = 0) in vec3 aAt; layout(location = 1) in vec2 aUv; out vec2 uv; out vec3 n;
uniform vec3 uMid, uOff, uE, uN, uZ; uniform vec2 uK, uMove; uniform vec3 uPart;
void main() { n = uMid + aAt; vec3 v = uOff + vec3(dot(aAt, uE), dot(aAt, uN), dot(aAt, uZ)); uv = aUv * uPart.z + uPart.xy; gl_Position = vec4(v.xy / uK - uMove * v.z, 0.0, -v.z); }`, `${HEAD}
in vec2 uv; in vec3 n; out vec4 o; uniform sampler2D uMap; uniform vec3 uSun, uZ; uniform float uD, uLit, uClear;
void main() {
  if (dot(n, uZ) * uD < 1.0) discard;
  vec3 m = normalize(n); vec3 c = texture(uMap, uv).rgb;
  float s = dot(m, uSun); float day = mix(1.0, smoothstep(-0.12, 0.20, s), uLit);
  c *= mix(vec3(0.26, 0.31, 0.46), vec3(1.0), day);
  c = mix(c, c * vec3(1.06, 0.93, 0.80), uLit * smoothstep(0.25, 0.0, abs(s - 0.05)) * 0.7);
  float e = 1.0 - clamp(dot(m, normalize(uZ * uD - m)), 0.0, 1.0);
  c = mix(c, vec3(0.45, 0.68, 1.0), pow(e, 3.5) * 0.62 * mix(0.25, 1.0, day) * uClear);
  o = vec4(c, 1.0);
}`];
const LINE = [`${HEAD}layout(location = 0) in vec3 aA; layout(location = 1) in vec3 aB; out float over; out float side;
uniform vec3 uE, uN, uZ; uniform vec2 uK, uMove, uPx; uniform float uD, uWide;
vec4 put(vec3 q) { vec3 v = vec3(dot(q, uE), dot(q, uN), dot(q, uZ) - uD); return vec4(v.xy / uK - uMove * v.z, 0.0, -v.z); }
void main() {
  float end = float(gl_VertexID & 1), s = float(gl_VertexID >> 1) * 2.0 - 1.0;
  vec4 a = put(aA), b = put(aB); vec2 d = (b.xy / b.w - a.xy / a.w) * uPx; float l = length(d); d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
  vec4 p = end > 0.5 ? b : a; over = dot(end > 0.5 ? aB : aA, uZ) * uD - 1.0; side = s * (uWide * 0.5 + 1.0);
  p.xy += (vec2(-d.y, d.x) * side + d * (end * 2.0 - 1.0) * uWide * 0.3) / uPx * p.w; gl_Position = p;
}`, `${HEAD}in float over; in float side; out vec4 o; uniform vec4 uColor; uniform float uWide;
void main() { if (over < 0.0) discard; o = vec4(uColor.rgb, 1.0) * uColor.a * clamp(uWide * 0.5 + 0.5 - abs(side), 0.0, 1.0); }`];

/** The borders as short pieces on the ball: long ones are bent along it. */
function pieces(lines) {
  const points = lines.floats(); const out = []; let k = 0;
  for (const n of lines.ok) {
    for (let i = 1; i < n; i++) {
      const [x0, y0, x1, y1] = [points[(k + i - 1) * 2], points[(k + i - 1) * 2 + 1], points[(k + i) * 2], points[(k + i) * 2 + 1]];
      const m = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / 1.5)); let a = onBall(x0, y0);
      for (let j = 1; j <= m; j++) { const b = onBall(x0 + (x1 - x0) * j / m, y0 + (y1 - y0) * j / m); out.push(...a, ...b); a = b; }
    }
    k += n;
  }
  return new Float32Array(out);
}
let borders = null;

export class Globe {
  /** looks: tool, names, borders, sunlit, side, degrees, most. Callbacks: pick(place, event), menu(place, event), hover(place),
   *  area(region, done), moved(), key(source), failed(source, error). `quiet`: a picture nobody touches. */
  constructor(host, looks, on = {}, { quiet = false } = {}) {
    this.host = host; this.looks = looks; this.on = on; this.quiet = quiet;
    this.canvas = document.createElement('canvas'); this.over = document.createElement('canvas'); this.over.className = 'measures';
    this.canvas.tabIndex = quiet ? -1 : 0; this.canvas.setAttribute('aria-label', L('지구본', 'Globe'));
    host.append(this.canvas, this.over);
    this.camera = { lon: 127, lat: 25, far: 2.6 }; this.move = [0, 0];
    this.sun = [1, 0, 0]; this.tiles = new Map(); this.shapes = new Map(); this.later = new Later(() => this.draw()); this.list = [];
    this.begin();
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.lost = false; for (const t of this.tiles.values()) t.stop?.abort(); this.tiles.clear(); this.shapes.clear(); this.begin(); this.draw(); });
    if (!quiet) this.hands();
    this.watch = new ResizeObserver(() => this.resize()); this.watch.observe(host);
  }
  begin() {
    const g = this.g = this.canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
    if (!g) throw new Error('WebGL 2 is missing');
    this.fine = g.getExtension('EXT_texture_filter_anisotropic');
    const program = ([v, f]) => {
      const p = g.createProgram();
      for (const [kind, text] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]]) { const s = g.createShader(kind); g.shaderSource(s, text); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(s)); g.attachShader(p, s); }
      g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS) && !g.isContextLost()) throw new Error(g.getProgramInfoLog(p));
      const u = {}; for (let i = g.getProgramParameter(p, g.ACTIVE_UNIFORMS) ?? 0; i--;) { const a = g.getActiveUniform(p, i); u[a.name] = [g.getUniformLocation(p, a.name), a.type]; }
      return { p, u };
    };
    this.p = { back: program(BACK), tile: program(TILE), line: program(LINE) };
    this.empty = g.createVertexArray(); this.index = new Map(); this.lines = {};
  }
  use({ p, u }, values) {
    const g = this.g; g.useProgram(p);
    for (const [k, v] of Object.entries(values)) { const a = u[k]; if (!a) continue; const [l, t] = a; if (t === g.FLOAT) g.uniform1f(l, v); else if (t === g.FLOAT_VEC2) g.uniform2fv(l, v); else if (t === g.FLOAT_VEC3) g.uniform3fv(l, v); else if (t === g.FLOAT_VEC4) g.uniform4fv(l, v); else g.uniform1i(l, v); }
  }

  // ───────────── the camera

  resize() { const { clientWidth: w, clientHeight: h } = this.host; if (!w || !h) return; const r = this.ratio = Math.min(devicePixelRatio || 1, 2); this.w = w; this.h = h; for (const c of [this.canvas, this.over]) { c.width = Math.round(w * r); c.height = Math.round(h * r); } this.frame(); }
  /** East, north and up where the camera stands; its distance from the middle; the half sides of the picture at distance 1. */
  basis() {
    const { lon, lat, far } = this.camera; const [a, b] = [lon * RAD, lat * RAD]; const k = Math.tan(20 * RAD);
    return { e: [-Math.sin(a), Math.cos(a), 0], n: [-Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b)], z: onBall(lon, lat), d: 1 + far, k: [k * this.w / this.h, k] };
  }
  /** [x, y] on the picture, or null behind the edge of the earth. */
  toScreen(lon, lat, b = this.basis()) { const q = onBall(lon, lat); const s = dot(q, b.z); if (s * b.d < 1) return null; const v = b.d - s; return [(dot(q, b.e) / v / b.k[0] + this.move[0] + 1) * this.w / 2, (1 - dot(q, b.n) / v / b.k[1] - this.move[1]) * this.h / 2]; }
  /** The place under a point of the picture; null beside the earth. */
  toPlace(px, py) {
    const b = this.basis(); const [x, y] = [(px / this.w * 2 - 1 - this.move[0]) * b.k[0], (1 - py / this.h * 2 - this.move[1]) * b.k[1]]; const a = x * x + y * y + 1; const c = b.d * b.d - a * (b.d * b.d - 1);
    if (c < 0) return null;
    const t = (b.d - Math.sqrt(c)) / a; const [u, v, w] = [t * x, t * y, b.d - t];
    return fromBall([0, 1, 2].map((i) => b.e[i] * u + b.n[i] * v + b.z[i] * w));
  }
  /** Pixels a metre in the middle, and how large the world is drawn as the zoom of a flat map. */
  scale() { return this.h / 2 / Math.tan(20 * RAD) / this.camera.far / EARTH; }
  level() { return Math.log2(this.scale() * TAU * EARTH / 256) - clamp((this.camera.far - 0.4) * 0.35, 0, 0.75); }
  limit() { const c = this.camera; c.lon = turnOf(c.lon); c.lat = clamp(c.lat, -89, 89); c.far = clamp(c.far, NEAREST, 6); }
  changed() { this.limit(); this.draw(); this.on.moved?.(); }
  zoomBy(f, px, py) {
    const had = px === undefined ? null : this.toPlace(px, py); this.camera.far *= f; this.limit();
    // What lies under the mouse stays there, as far as the ball allows.
    if (had) { const now = this.toPlace(px, py); if (now) { this.camera.lon += clamp(turnOf(had.lon - now.lon), -20, 20); this.camera.lat += had.lat - now.lat; } }
    this.changed();
  }
  /** Flies to a place; `wide` metres across. Long ways rise on their way. */
  show(lon, lat, wide, { at = false } = {}) {
    cancelAnimationFrame(this.going); this.spinning = false;
    const c = this.camera; const f = wide ? clamp(wide * 1.3 / EARTH / 2 / Math.tan(20 * RAD) * Math.max(1, this.h / (this.w || 1)), NEAREST, 2.6) : c.far; const from = { ...c }; const dl = turnOf(lon - c.lon);
    if (at || this.looks.still || !this.w || this.hidden) { Object.assign(c, { lon, lat, far: f }); this.changed(); return; }
    const way = Math.acos(clamp(dot(onBall(c.lon, c.lat), onBall(lon, lat)), -1, 1)); const rise = Math.max(0, way * 0.9 - Math.max(from.far, f)); const long = 500 + 900 * Math.min(1, way); const start = performance.now();
    const go = (now) => { const t = clamp((now - start) / long, 0, 1); const s = t * t * (3 - 2 * t); c.lon = from.lon + dl * s; c.lat = from.lat + (lat - from.lat) * s; c.far = from.far * (f / from.far) ** s + rise * Math.sin(Math.PI * s) ** 2; this.changed(); if (t < 1) this.going = requestAnimationFrame(go); };
    this.going = requestAnimationFrame(go);
  }
  /** Turns by itself, `speed` degrees a second. */
  spin(speed) {
    cancelAnimationFrame(this.going); this.spinning = speed !== 0; if (!speed) return;
    let was = performance.now(); const go = (now) => { if (!this.spinning) return; if (!this.hidden && !document.hidden) { this.camera.lon -= speed * Math.min(100, now - was) / 1000; this.limit(); this.draw(); } was = now; this.going = requestAnimationFrame(go); };
    this.going = requestAnimationFrame(go);
  }

  // ───────────── the hands

  /** The area between two places of the globe. */
  between(a, b, square) {
    const [x, y] = toMap(a.lon, a.lat); let [u, v] = toMap(b.lon, b.lat); u -= Math.round(u - x);
    if (square) { const m = Math.max(Math.abs(u - x), Math.abs(v - y)); u = x + Math.sign(u - x || 1) * m; v = y + Math.sign(v - y || 1) * m; }
    const [lon, lat] = fromMap((x + u) / 2, (y + v) / 2); const [sx, sy] = metres(lat);
    return { lon: turnOf(lon), lat, w: clamp(Math.abs(u - x) * sx, LEAST, MOST), h: clamp(Math.abs(v - y) * sy, LEAST, MOST) };
  }
  hands() {
    const c = this.canvas; const at = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const touches = new Map(); let held = null;
    const turn = (dx, dy) => { const k = this.camera.far / (this.h / 2 / Math.tan(20 * RAD)) / RAD; this.camera.lon -= dx * k / Math.max(0.2, Math.cos(this.camera.lat * RAD)); this.camera.lat += dy * k; };
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId); cancelAnimationFrame(this.going); this.spinning = false;
      const p = at(e); touches.set(e.pointerId, p); held = { from: p, p, button: e.button, moved: false, speed: [0, 0], time: performance.now() };
      if (e.button === 0 && this.looks.tool === 'area-new' && !e.ctrlKey && !e.metaKey) held.fresh = this.toPlace(...p);
    });
    c.addEventListener('pointermove', (e) => {
      const p = at(e);
      if (!held) { c.style.cursor = this.looks.tool === 'area-new' ? 'crosshair' : this.looks.tool === 'select' ? 'grab' : 'crosshair'; this.on.hover?.(this.toPlace(...p)); return; }
      if (touches.size === 2) { const [a, b] = [...touches.values()]; touches.set(e.pointerId, p); const [q, r] = [...touches.values()]; const d = (x, y) => Math.hypot(x[0] - y[0], x[1] - y[1]) || 1; held.moved = true; this.zoomBy(d(a, b) / d(q, r), (q[0] + r[0]) / 2, (q[1] + r[1]) / 2); return; }
      if (!held.moved && Math.hypot(p[0] - held.from[0], p[1] - held.from[1]) < 4) return;
      held.moved = true; const d = [p[0] - held.p[0], p[1] - held.p[1]]; held.p = p;
      if (held.fresh) { const q = this.toPlace(...p); if (q) { this.area = this.between(held.fresh, q, e.shiftKey); this.on.area?.(this.area, false); this.draw(); } return; }
      const now = performance.now(); const t = Math.max(1, now - held.time); held.time = now; held.speed = held.speed.map((v, i) => v * 0.5 + d[i] / t * 0.5);
      c.style.cursor = 'grabbing'; turn(...d); this.changed();
    });
    const up = (e) => {
      touches.delete(e.pointerId); const was = held; if (!touches.size) held = null; if (!was || e.type === 'pointercancel') return;
      if (was.moved) {
        if (was.fresh) { if (this.area) this.on.area?.(this.area, true); return; }
        // It turns on a little, as a real one does.
        if (this.looks.still || performance.now() - was.time > 60 || Math.hypot(...was.speed) < 0.15) return;
        let last = performance.now(); let s = was.speed; const go = (now) => { const t = Math.min(50, now - last); last = now; s = s.map((v) => v * Math.exp(-t / 260)); turn(s[0] * t, s[1] * t); this.changed(); if (Math.hypot(...s) > 0.02) this.going = requestAnimationFrame(go); }; this.going = requestAnimationFrame(go); return;
      }
      const place = this.toPlace(...at(e)); if (was.button === 2) this.on.menu?.(place, e); else if (was.button === 0) this.on.pick?.(place, e);
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', () => this.on.hover?.(null)); c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('dblclick', (e) => { const p = this.toPlace(...at(e)); if (p && this.looks.tool === 'select') this.show(p.lon, p.lat, this.w / this.scale() * 0.35); });
    c.addEventListener('wheel', (e) => { e.preventDefault(); cancelAnimationFrame(this.going); this.spinning = false; this.zoomBy(Math.exp(clamp(e.deltaY, -240, 240) * 0.0022 * (this.looks.zoomSpeed ?? 100) / 100 * (this.looks.wheelTurn ? -1 : 1)), ...at(e)); }, { passive: false });
    c.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; const f = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
      if (f) { e.preventDefault(); e.stopPropagation(); turn(...f); this.changed(); } else if (['+', '=', '-'].includes(e.key)) { e.preventDefault(); this.zoomBy(e.key === '-' ? 1.4 : 1 / 1.4); }
    });
  }

  // ───────────── tiles

  setSource(s) { if (s?.id === this.source?.id && s?.url === this.source?.url) return; this.source = s; this.later.clear(); this.draw(); }
  /** Whose tiles are laid at a depth: a map that ends early hands over to a `finer` one after level `upto`. */
  from(z) { const s = this.source; return s.finer && z > s.upto ? s.finer : s; }
  key(z, x, y) { return `${this.from(z).id}|${z}/${x}/${y}`; }
  /** Where a tile lies: its middle, how far it reaches, and the net that is drawn. */
  shape(z, x, y) {
    const key = `${z}/${x}/${y}`; let s = this.shapes.get(key); if (s) return s;
    const n = 2 ** z; const at = (u, v) => onBall(((x + u) / n - 0.5) * 360, fromMap(0.5, (y + v) / n)[1]); const mid = at(0.5, 0.5); let wide = 0;
    for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) wide = Math.max(wide, Math.acos(clamp(dot(at(u, v), mid), -1, 1)));
    if (y === 0) wide = Math.max(wide, Math.acos(clamp(mid[2], -1, 1))); if (y === n - 1) wide = Math.max(wide, Math.acos(clamp(-mid[2], -1, 1)));
    s = { mid, wide, at, n, x, y, z, low: Math.cos(fromMap(0.5, (y + 0.5) / n)[1] * RAD) }; this.shapes.set(key, s); return s;
  }
  net(s) {
    if (s.vao) return s;
    const g = this.g; const m = s.z < 4 ? 32 : s.z < 7 ? 16 : 8; const rows = []; if (s.y === 0) rows.push([-1, 0]); for (let j = 0; j <= m; j++) rows.push([j / m, j / m]); if (s.y === s.n - 1) rows.push([2, 1]);
    const d = new Float32Array(rows.length * (m + 1) * 5); let k = 0;
    for (const [v, t] of rows) for (let i = 0; i <= m; i++) { const p = v < 0 ? [0, 0, 1] : v > 1 ? [0, 0, -1] : s.at(i / m, v); d[k++] = p[0] - s.mid[0]; d[k++] = p[1] - s.mid[1]; d[k++] = p[2] - s.mid[2]; d[k++] = i / m; d[k++] = t; }
    const id = `${m}|${rows.length}`; if (!this.index.has(id)) { const ix = []; for (let j = 0; j + 1 < rows.length; j++) for (let i = 0; i < m; i++) { const a = j * (m + 1) + i; ix.push(a, a + m + 1, a + 1, a + 1, a + m + 1, a + m + 2); } const b = g.createBuffer(); g.bindVertexArray(null); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, b); g.bufferData(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), g.STATIC_DRAW); this.index.set(id, [b, ix.length]); }
    s.vao = g.createVertexArray(); s.buffer = g.createBuffer(); g.bindVertexArray(s.vao); g.bindBuffer(g.ARRAY_BUFFER, s.buffer); g.bufferData(g.ARRAY_BUFFER, d, g.STATIC_DRAW);
    g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 3, g.FLOAT, false, 20, 0); g.enableVertexAttribArray(1); g.vertexAttribPointer(1, 2, g.FLOAT, false, 20, 12);
    const [b, n] = this.index.get(id); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, b); s.count = n; return s;
  }
  /** The tiles that make up what is seen, each about as fine as the picture. */
  choose(b) {
    const s = this.source; const most = (s.finer ?? s).max; const size = (z) => sizeOf(this.from(z)) / Math.min(1.5, this.ratio); const edge = Math.acos(1 / b.d); const f = this.h / 2 / b.k[1];
    const t = Math.atan(Math.hypot(b.k[0] * (1 + Math.abs(this.move[0])), b.k[1] * (1 + Math.abs(this.move[1])))); const r = Math.sin(t) * b.d; const seen = r < 1 ? Math.asin(r) - t : edge; const out = [];
    const go = (z, x, y) => {
      const q = this.shape(z, x, y); const a = Math.acos(clamp(dot(q.mid, b.z), -1, 1)); if (a - q.wide > Math.min(edge, seen)) return;
      const near = Math.max(0, a - q.wide); const away = Math.sqrt(Math.max(1e-12, b.d * b.d + 1 - 2 * b.d * Math.cos(near)));
      if (z < 2 || z < most && TAU / q.n * q.low * f / away > size(z) * 1.35 && out.length < 400) { for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) go(z + 1, x * 2 + i, y * 2 + j); } else out.push([away, q]);
    };
    go(0, 0, 0); return out.sort((i, j) => i[0] - j[0]).map((o) => o[1]);
  }
  /** Not there, or only something in its place. */
  lacks(key) { const t = this.tiles.get(key); return !t || Boolean(t.stand && !t.stop); }
  async load(key, z, x, y) {
    const had = this.tiles.get(key); const t = { stop: new AbortController(), used: performance.now(), map: had?.map, stand: had?.stand }; const s = this.from(z); this.tiles.set(key, t);
    try {
      const [i, e] = await pictureOr(s, z, x, y, { key: this.on.key?.(s) ?? '', signal: t.stop.signal }); if (this.tiles.get(key) !== t || this.lost) { i.close?.(); return; }
      if (e) {
        // The atlas stands in only where nothing of the map itself is there to be enlarged; either way it is asked for again.
        this.on.failed?.(s, e); this.later.miss(key); let real = false; for (let k = 1; k <= z; k++) { const u = this.tiles.get(this.key(z - k, x >> k, y >> k)); real ||= Boolean(u?.map && !u.stand); }
        if (t.map || real) { i.close?.(); t.stop = null; if (!t.map) this.tiles.delete(key); this.draw(); return; }
      } else this.later.came(key);
      const g = this.g; if (t.map) g.deleteTexture(t.map); t.stand = Boolean(e); t.map = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t.map); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, i); g.generateMipmap(g.TEXTURE_2D); i.close?.();
      if (this.fine) g.texParameterf(g.TEXTURE_2D, this.fine.TEXTURE_MAX_ANISOTROPY_EXT, 8); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR); for (const w of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, w, g.CLAMP_TO_EDGE);
      t.stop = null; this.draw();
    } catch (e) { if (this.tiles.get(key) === t) { if (t.map) t.stop = null; else this.tiles.delete(key); } if (e.name !== 'AbortError') { this.later.miss(key); this.on.failed?.(s, e); } }
  }
  /** Nothing is on its way any more. */
  get calm() { return ![...this.tiles.values()].some((t) => t.stop) && !this.asked; }

  // ───────────── drawing

  draw() { if (this.asked || this.hidden) return; this.asked = requestAnimationFrame(() => { this.asked = 0; this.frame(); }); }
  frame() {
    if (!this.w || this.lost || !this.source) return;
    const g = this.g; const o = this.looks; const b = this.basis(); // Light from the side stays beside the one who looks.
    const sun = o.side ? b.z.map((v, i) => 0.34 * v - 0.9 * b.e[i] + 0.27 * b.n[i]) : this.sun; const lit = o.sunlit ? 1 : 0;
    g.viewport(0, 0, this.canvas.width, this.canvas.height); g.disable(g.DEPTH_TEST); g.disable(g.CULL_FACE); g.disable(g.BLEND);
    const same = { uE: b.e, uN: b.n, uZ: b.z, uD: b.d, uK: b.k, uMove: this.move, uSun: sun, uLit: lit, uClear: clamp(b.d - 1, 0.05, 1), uPx: [this.canvas.width / 2, this.canvas.height / 2] };
    g.bindVertexArray(this.empty); this.use(this.p.back, { ...same, uSunV: [dot(sun, b.e), dot(sun, b.n), dot(sun, b.z)], uStars: 1, uSea: [0.09, 0.19, 0.33] }); g.drawArrays(g.TRIANGLES, 0, 3);
    const need = new Set(); const want = []; const first = new Map(); g.activeTexture(g.TEXTURE0);
    // The four coarsest stand in everywhere while the fine ones come.
    for (let i = 0; i < 4; i++) { const key = this.key(1, i & 1, i >> 1); need.add(key); if (this.lacks(key)) want.push([key, 1, i & 1, i >> 1]); }
    for (const q of this.choose(b)) {
      const key = this.key(q.z, q.x, q.y); need.add(key); let part = null; let by = q.z;
      if (this.lacks(key)) want.push([key, q.z, q.x, q.y]);
      for (let k = 0; k <= q.z; k++) { const up = k ? this.key(q.z - k, q.x >> k, q.y >> k) : key; const t = this.tiles.get(up); if (t?.map) { need.add(up); const f = 2 ** k; part = [t, (q.x % f) / f, (q.y % f) / f, 1 / f]; by = k; break; } }
      // Far from sharp: one between comes first, so that it clears step by step.
      if (by > 2 && q.z > 3) { const a = [q.z - 2, q.x >> 2, q.y >> 2]; const k = this.key(...a); need.add(k); if (this.lacks(k)) first.set(k, [k, ...a]); }
      if (!part) continue;
      this.net(q); g.bindTexture(g.TEXTURE_2D, part[0].map); g.bindVertexArray(q.vao);
      this.use(this.p.tile, { ...same, uMid: q.mid, uOff: [dot(q.mid, b.e), dot(q.mid, b.n), dot(q.mid, b.z) - b.d], uPart: part.slice(1), uMap: 0 }); g.drawElements(g.TRIANGLES, q.count, g.UNSIGNED_SHORT, 0);
    }
    const now = performance.now();
    for (const [k, t] of this.tiles) { if (need.has(k)) t.used = now; else if (t.stop) { t.stop.abort(); if (t.map) t.stop = null; else this.tiles.delete(k); } }
    if (this.tiles.size > 420) for (const [k, t] of [...this.tiles].filter(([k, t]) => t.map && !need.has(k)).sort((i, j) => i[1].used - j[1].used).slice(0, 120)) { g.deleteTexture(t.map); this.tiles.delete(k); }
    if (this.shapes.size > 1500) { for (const s of this.shapes.values()) if (s.vao) { g.deleteVertexArray(s.vao); g.deleteBuffer(s.buffer); } this.shapes.clear(); }
    // The last asked is the first served: what lies nearest goes last.
    for (const w of [...first.values(), ...want].reverse()) if (this.later.ready(w[0])) this.load(...w);
    g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    if (o.borders && !this.source.atlas) this.stroke('all', () => (borders ??= pieces(full('atlas-lines'))), same, 1, this.source.photo ? [1, 1, 1, 0.5] : [0.25, 0.2, 0.3, 0.7]);
    if (this.country !== undefined && this.country !== null) { if (this.lines.one?.of !== this.country) { this.drop('one'); this.lines.one = null; } this.stroke('one', () => pieces(full('atlas-lines', { country: this.country })), same, 3.6, [1, 0.78, 0.16, 1]); if (this.lines.one) this.lines.one.of = this.country; }
    if (!this.quiet || o.names) this.write(b);
  }
  drop(k) { const l = this.lines[k]; if (l) { this.g.deleteBuffer(l.b); this.g.deleteVertexArray(l.v); delete this.lines[k]; } }
  stroke(k, make, same, wide, color) {
    const g = this.g;
    if (!this.lines[k]) { const d = make(); const b = g.createBuffer(); const v = g.createVertexArray(); g.bindVertexArray(v); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, d, g.STATIC_DRAW); for (const i of [0, 1]) { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, 3, g.FLOAT, false, 24, i * 12); g.vertexAttribDivisor(i, 1); } this.lines[k] = { b, v, n: d.length / 6 }; }
    g.bindVertexArray(this.lines[k].v); this.use(this.p.line, { ...same, uWide: wide * this.ratio, uColor: color }); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, this.lines[k].n);
  }
  /** A way over the ball: its pieces in view, as a path. */
  path(g, points, b, by = 2) {
    g.beginPath(); let on = false;
    for (let i = 0; i < points.length; i++) {
      const p = points[i]; const a = points[i - 1] ?? p; const dl = turnOf(p[0] - a[0]); const n = i ? clamp(Math.ceil(Math.max(Math.abs(dl), Math.abs(p[1] - a[1])) / by), 1, 90) : 1;
      for (let k = i ? 1 : 0; k <= (i ? n : 0); k++) { const q = this.toScreen(a[0] + dl * k / n, a[1] + (p[1] - a[1]) * k / n, b); if (!q) { on = false; continue; } if (on) g.lineTo(...q); else g.moveTo(...q); on = true; }
    }
  }
  write(b) {
    const g = this.over.getContext('2d'); const { w, h, looks: o } = this; const ink = this.ink ??= inks(); g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0); g.clearRect(0, 0, w, h);
    if (o.degrees) {
      const step = this.camera.far > 1 ? 15 : this.camera.far > 0.35 ? 10 : this.camera.far > 0.12 ? 5 : this.camera.far > 0.03 ? 1 : 0.25; const { lon, lat } = this.camera; const wide = Math.min(180, step * 14); g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.34)';
      const [x0, y0] = [Math.round(lon / step) * step, Math.round(lat / step) * step];
      for (let v = -wide; v <= wide; v += step) { this.path(g, [[x0 + v, Math.max(-88, y0 - wide)], [x0 + v, y0], [x0 + v, Math.min(88, y0 + wide)]], b); g.stroke(); if (Math.abs(y0 + v) < 89) { const l = []; for (let u = -wide; u <= wide; u += Math.max(step, wide / 12)) l.push([x0 + u, y0 + v]); this.path(g, l, b); g.stroke(); } }
      g.strokeStyle = 'rgba(255,210,90,.75)'; g.lineWidth = 1.4; this.path(g, Array.from({ length: 13 }, (_, i) => [lon - 90 + i * 15, 0]), b); g.stroke();
    }
    const taken = [];
    if (this.area) this.frameArea(g, ink, b, taken);
    this.things(g, ink, b);
    // Names near the edge of the ball lie too flat to be read.
    const least = (1 + 0.18 * clamp(b.d - 1, 0, 1)) / b.d;
    if (o.names) this.written = writeNames(g, { level: this.level(), w, h, font: ink.font, most: o.most ?? 90, taken, at: (lon, lat) => { const q = onBall(lon, lat); return dot(q, b.z) < least ? null : this.toScreen(lon, lat, b); } });
  }
  frameArea(g, ink, b, taken) {
    const q = bounds(this.area); const c = [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]], [q[0], q[1]]].map((p) => fromMap(...p)); g.save(); g.lineJoin = 'round';
    this.path(g, c, b, 0.5); g.fillStyle = 'rgba(47,111,237,.20)'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 4.5; g.stroke(); g.strokeStyle = '#2f6fed'; g.lineWidth = 2.4; g.stroke();
    const m = this.toScreen(this.area.lon, this.area.lat, b); const a = this.toScreen(...c[0], b); const d = this.toScreen(...c[2], b);
    if (m) {
      // Seen from far away an area is a dot: a pin shows where it is.
      if (!a || !d || Math.hypot(a[0] - d[0], a[1] - d[1]) < 26) { g.fillStyle = '#2f6fed'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(m[0], m[1] - 17, 9, Math.PI * 0.82, Math.PI * 2.18); g.lineTo(...m); g.closePath(); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(m[0], m[1] - 17, 3.4, 0, 7); g.fill(); }
      const t = `${length(this.area.w)} × ${length(this.area.h)}`; g.font = `600 11px ${ink.font}`; g.textAlign = 'center'; g.textBaseline = 'middle'; const tw = g.measureText(t).width + 14; const ty = Math.max(12, Math.min(a?.[1] ?? m[1], m[1]) - (d && a && Math.hypot(a[0] - d[0], a[1] - d[1]) >= 26 ? 14 : 40));
      g.fillStyle = '#2f6fed'; g.beginPath(); g.roundRect(m[0] - tw / 2, ty - 9, tw, 18, 5); g.fill(); g.fillStyle = '#fff'; g.fillText(t, m[0], ty + 0.5); taken.push([m[0] - tw / 2, ty - 9, m[0] + tw / 2, ty + 9]);
    }
    g.restore();
  }
  /** Marks, measures and ways: the same list as on the flat map. */
  things(g, ink, b) {
    g.save(); g.lineJoin = g.lineCap = 'round'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const s of this.list) {
      if (s.kind === 'mark') { const p = this.toScreen(...s.points[0], b); if (!p) continue; const [x, y] = p; g.fillStyle = s.color; g.strokeStyle = '#fff'; g.lineWidth = s.on ? 3 : 1.6; g.beginPath(); g.arc(x, y - 13, 7.5, Math.PI * 0.82, Math.PI * 2.18); g.lineTo(x, y); g.closePath(); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y - 13, 2.8, 0, 7); g.fill(); if (s.name) { g.font = `600 12px ${ink.font}`; g.lineWidth = 3.5; g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeText(s.name, x, y - 31); g.fillStyle = '#1b2433'; g.fillText(s.name, x, y - 31); } continue; }
      this.path(g, s.kind === 'area' && s.points.length > 2 ? [...s.points, s.points[0]] : s.points, b); if (s.kind === 'area') { g.fillStyle = `${s.color}33`; g.fill(); }
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = s.on ? 6 : 5; g.stroke(); g.strokeStyle = s.color; g.lineWidth = s.on ? 4 : 3; g.stroke();
      const q = s.dots === false ? [] : s.points.map((p) => this.toScreen(...p, b)).filter(Boolean); for (const [x, y] of q) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = s.color; g.lineWidth = 2; g.stroke(); }
      const e = q.at(-1); if (s.text && e) { g.font = `600 11.5px ${ink.font}`; const tw = g.measureText(s.text).width + 12; g.fillStyle = s.color; g.beginPath(); g.roundRect(e[0] - tw / 2, e[1] - 26, tw, 18, 5); g.fill(); g.fillStyle = '#fff'; g.fillText(s.text, e[0], e[1] - 16.5); }
    }
    const p = this.spot && this.toScreen(...this.spot, b); if (p) { g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(...p, 6, 0, 7); g.stroke(); g.strokeStyle = '#e0261b'; g.lineWidth = 2; g.stroke(); }
    g.restore();
  }
  /** What is to be seen, as one picture. */
  picture() { this.frame(); const c = document.createElement('canvas'); c.width = this.canvas.width; c.height = this.canvas.height; const g = c.getContext('2d'); g.drawImage(this.canvas, 0, 0); g.drawImage(this.over, 0, 0); return c; }
}
