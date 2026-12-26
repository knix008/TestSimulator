// The 3D view: bodies with their edges, sketches, planes and axes; turning, moving, zooming; what
// lies under the pointer. Drawn with WebGL 2. Everything that can be picked has a number: drawing
// the numbers instead of colours into a hidden picture tells what is under the pointer.
import { add, sub, mul, dot, cross, len, unit, times, looking, flat, deep, through } from './math.js';

const SOLID = `#version 300 es
precision highp float; precision highp sampler2D;
in vec3 at; in vec3 normal; in float id; in vec3 tint;
uniform mat4 view, all, move; uniform sampler2D marks; uniform float shift;
out vec3 n; out vec3 c; out vec3 here; flat out float number; flat out float mark;
void main() { vec4 now = move * vec4(at, 1.0); n = mat3(view) * mat3(move) * normal; c = tint; here = now.xyz; number = id; mark = texelFetch(marks, ivec2(int(id) & 2047, int(id) >> 11), 0).r * 255.0; gl_Position = all * now; gl_Position.z += shift * gl_Position.w; }`;
const SHADE = `#version 300 es
precision highp float;
in vec3 n; in vec3 c; in vec3 here; flat in float number; flat in float mark;
uniform bool picking, plain; uniform float clear, mode; uniform mat4 view; uniform vec3 hover, chosen; uniform vec4 cut;
out vec4 o;
void main() {
  if (dot(vec4(here, 1.0), cut) < 0.0) discard;
  if (picking) { o = vec4(mod(number, 256.0), mod(floor(number / 256.0), 256.0), floor(number / 65536.0), 255.0) / 255.0; return; }
  vec3 base = mark > 1.5 ? mix(c, chosen, 0.72) : mark > 0.5 ? mix(c, hover, 0.45) : c;
  if (plain) { o = vec4(base, clear); return; }
  vec3 u = normalize(n) * (gl_FrontFacing ? 1.0 : -1.0);
  float key = max(dot(u, normalize(vec3(0.35, 0.55, 0.75))), 0.0), fill = max(dot(u, normalize(vec3(-0.7, 0.1, 0.4))), 0.0);
  float shine = pow(max(dot(u, normalize(vec3(0.2, 0.35, 0.95))), 0.0), 48.0);
  if (!gl_FrontFacing && cut != vec4(0.0, 0.0, 0.0, 1.0)) base = mix(base, vec3(0.85, 0.45, 0.2), 0.35);
  if (mode > 0.5) {
    vec3 up = normalize(transpose(mat3(view)) * n); // back from the eye to the model
    vec3 eye = normalize(n) * (n.z < 0.0 ? -1.0 : 1.0);
    float light = 0.55 + 0.45 * abs(eye.z);
    if (mode < 1.5) { float s = sin(atan(eye.y, eye.x + 1.6) * 34.0 + eye.x * 9.0); o = vec4(vec3(smoothstep(-0.15, 0.15, s)) * light, clear); return; }
    if (mode < 2.5) { o = vec4((up.z > 0.0175 ? vec3(0.25, 0.75, 0.35) : up.z < -0.0175 ? vec3(0.9, 0.3, 0.25) : vec3(0.95, 0.8, 0.25)) * light, clear); return; }
    if (mode < 3.5) { vec3 q = reflect(vec3(0.0, 0.0, -1.0), eye); float h = q.y * 0.5 + 0.5; vec3 sky = h > 0.5 ? mix(vec3(0.95, 0.97, 1.0), vec3(0.25, 0.45, 0.8), (h - 0.5) * 2.0) : mix(vec3(0.16, 0.14, 0.12), vec3(0.6, 0.55, 0.48), h * 2.0); sky += vec3(smoothstep(0.86, 0.9, abs(sin(q.x * 6.0)))) * 0.35 * step(0.5, h); o = vec4(mix(base, sky, 0.75), clear); return; }
    if (mode < 4.5) { float k = length(vec2(length(dFdx(n)), length(dFdy(n)))) / max(length(vec2(length(dFdx(here)), length(dFdy(here)))), 1e-9); float t = clamp(k * 12.0 / (1.0 + k * 12.0), 0.0, 1.0); o = vec4((t < 0.5 ? mix(vec3(0.2, 0.35, 0.85), vec3(0.3, 0.8, 0.4), t * 2.0) : mix(vec3(0.3, 0.8, 0.4), vec3(0.9, 0.25, 0.2), t * 2.0 - 1.0)) * light, clear); return; }
    base = up.z < -0.001 ? vec3(0.9, 0.3, 0.25) : base;
  }
  o = vec4(base * (0.44 + 0.5 * key + 0.24 * fill) + 0.16 * shine, clear);
}`;
// A line as wide as wanted: each piece is a strip of two triangles facing the screen.
const LINE = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 corner; in vec3 a; in vec3 b; in float id; in vec3 tint;
uniform mat4 all, move; uniform vec2 size; uniform float wide, shift; uniform bool picking; uniform sampler2D marks;
out vec3 c; out vec3 here; flat out float number; flat out float mark;
void main() {
  vec4 u = move * vec4(a, 1.0), v = move * vec4(b, 1.0), p = all * u, q = all * v;
  number = id; c = tint; mark = texelFetch(marks, ivec2(int(id) & 2047, int(id) >> 11), 0).r * 255.0; here = mix(u, v, corner.x).xyz;
  if (p.w < 0.0001 || q.w < 0.0001) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 s = p.xy / p.w * size, e = q.xy / q.w * size, d = e - s; float l = length(d); d = l > 0.0001 ? d / l : vec2(1.0, 0.0);
  float w = (mark > 0.5 && !picking ? wide + 1.6 : wide);
  vec4 r = mix(p, q, corner.x);
  vec2 o = (vec2(-d.y, d.x) * corner.y + d * (corner.x * 2.0 - 1.0) * 0.5) * w;
  gl_Position = r + vec4(o / size * r.w, -shift * r.w, 0.0);
}`;
const INK = `#version 300 es
precision highp float;
in vec3 c; in vec3 here; flat in float number; flat in float mark;
uniform bool picking; uniform vec3 hover, chosen; uniform vec4 cut;
out vec4 o;
void main() {
  if (dot(vec4(here, 1.0), cut) < 0.0) discard;
  o = picking ? vec4(mod(number, 256.0), mod(floor(number / 256.0), 256.0), floor(number / 65536.0), 255.0) / 255.0 : vec4(mark > 1.5 ? chosen : mark > 0.5 ? hover : c, 1.0);
}`;

const HERE = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
/** Three rows of four as the graphics card wants them. */
const still = (m) => (m ? new Float32Array([m[0], m[4], m[8], 0, m[1], m[5], m[9], 0, m[2], m[6], m[10], 0, m[3], m[7], m[11], 1]) : HERE);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
export const SIDES = { front: [0, 0], back: [Math.PI, 0], right: [Math.PI / 2, 0], left: [-Math.PI / 2, 0], top: [0, Math.PI / 2], bottom: [0, -Math.PI / 2], home: [Math.PI / 5, Math.PI / 6] };

export class View3 {
  /** `heard`: { hover(item), click(item, event, point), menu(item, event), moved() }. */
  constructor(host, heard) {
    this.host = host;
    this.heard = heard;
    this.canvas = document.createElement('canvas');
    this.canvas.tabIndex = 0;
    host.append(this.canvas);
    const gl = this.gl = this.canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL 2');
    this.solid = this.program(SOLID, SHADE);
    this.ink = this.program(LINE, INK);
    this.marks = gl.createTexture();
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -0.5, 1, -0.5, 0, 0.5, 1, 0.5]), gl.STATIC_DRAW);
    this.cam = { at: [0, 0, 0], yaw: SIDES.home[0], pitch: SIDES.home[1], far: 200, flat: true };
    this.items = [null];
    this.state = new Uint8Array(2048);
    this.parts = [];
    this.hovered = 0;
    this.wants = new Set(['face', 'edge', 'body', 'curve', 'point', 'profile', 'plane', 'axis']);
    this.look = { edges: true, faces: true, grid: true, clear: 1 };
    this.cut = [0, 0, 0, 1];
    this.colours({ bg: '#ffffff', text: '#222222', accent: '#2f6fe0' }, false);
    this.wire();
    new ResizeObserver(() => this.size()).observe(host);
    this.size();
  }
  program(v, f) {
    const { gl } = this;
    const p = gl.createProgram();
    for (const [kind, code] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(kind); gl.shaderSource(s, code); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); at[name] = gl.getUniformLocation(p, name); }
    return { p, at };
  }
  colours(c, dark) {
    this.dark = dark;
    this.paint = { back: rgb(c.bg ?? '#ffffff'), edge: dark ? [0.05, 0.06, 0.08] : [0.13, 0.16, 0.2], curve: dark ? [0.45, 0.66, 1] : [0.12, 0.36, 0.85], helper: [0.85, 0.55, 0.15], fixed: dark ? [0.92, 0.94, 0.98] : [0.1, 0.12, 0.16], grid: dark ? [0.24, 0.28, 0.35] : [0.84, 0.87, 0.91], note: dark ? [0.6, 0.75, 0.9] : [0.35, 0.42, 0.52], hover: [0.98, 0.72, 0.25], chosen: [0.12, 0.5, 0.98] };
    this.draw();
  }

  // ───────────── what is shown

  /** `s` as engine.js gives it; `fixed(sketch)` tells whether it can still move. */
  show(s) {
    this.clear(this.parts);
    this.last = s;
    this.poses = null;
    this.items = [null];
    this.parts = this.build(s, false);
    this.fresh();
  }
  /** What a command would make, over what is there; null takes it away. */
  ghost(s) {
    if (this.shadow) this.clear(this.shadow);
    const keep = this.items;
    this.items = [null];
    this.shadow = s ? this.build(s, true) : null;
    this.items = keep;
    this.draw();
  }
  /** Lines from the pointer while drawing: lists of points in space. */
  rubber(all, tint = this.paint.hover) {
    if (this.band) this.clear([this.band]);
    const v = [];
    for (const l of all ?? []) for (let i = 1; i < l.length; i++) v.push(...l[i - 1], ...l[i], 0, ...tint);
    this.band = v.length ? this.strokes(new Float32Array(v), 'band') : null;
    this.draw();
  }
  /** Lines that stay until they are taken away: dimensions, combs. Under a name each. */
  notes(name, all, tint = this.paint.note) {
    this.noted ??= {};
    if (this.noted[name]) this.clear([this.noted[name]]);
    const v = [];
    for (const l of all ?? []) for (let i = 1; i < l.length; i++) v.push(...l[i - 1], ...l[i], 0, ...tint);
    this.noted[name] = v.length ? this.strokes(new Float32Array(v), 'band') : null;
    this.draw();
  }
  /** The points of an edge. */
  /** Where bodies are while they move: a list of names, each with a turn and a way, or null. */
  pose(all) { if (!all && !this.poses) return; this.poses = all; this.draw(); }
  points(item) {
    const e = this.last?.bodies.find((b) => b.name === item.body)?.edges[item.index];
    if (!e) return [];
    const [from, count] = e[0];
    const p = this.last.n.subarray(from, from + count);
    return Array.from({ length: count / 3 }, (_, i) => [...p.subarray(i * 3, i * 3 + 3)]);
  }
  clear(parts) { for (const p of parts) { this.gl.deleteVertexArray(p.vao); for (const b of p.buffers) this.gl.deleteBuffer(b); } }
  number(item) { return this.items.push(item) - 1; }

  build(s, ghost) {
    const { n } = s;
    const take = ([from, count]) => n.subarray(from, from + count);
    const parts = [];
    const lines = { curve: [], guide: [], axis: [], border: [], point: [] };
    const line = (to, pts, id, tint) => { for (let i = 3; i < pts.length; i += 3) to.push(pts[i - 3], pts[i - 2], pts[i - 1], pts[i], pts[i + 1], pts[i + 2], id, ...tint); };
    let low = [Infinity, Infinity, Infinity];
    let high = [-Infinity, -Infinity, -Infinity];
    const grow = (p) => { for (let i = 0; i < p.length; i++) { const k = i % 3; if (p[i] < low[k]) low[k] = p[i]; if (p[i] > high[k]) high[k] = p[i]; } };
    for (const b of s.bodies) {
      const [at, normal, corner, face] = [take(b.at), take(b.normal), take(b.corner), take(b.face)];
      grow(at);
      const looks = new Map(b.looks);
      const tone = this.look.mixed ? MIX[s.bodies.indexOf(b) % MIX.length] : b.color;
      const ids = new Map();
      const v = new Float32Array(corner.length * 10);
      for (let i = 0; i < corner.length; i++) {
        const p = corner[i] * 3;
        const f = face[Math.floor(i / 3)] ?? 0;
        if (!ids.has(f)) ids.set(f, this.number(b.weld ? { type: 'weld', id: b.weld, name: b.name } : { type: 'face', body: b.name, index: f, tri: i }));
        v.set([at[p], at[p + 1], at[p + 2], normal[p], normal[p + 1], normal[p + 2], ids.get(f), ...(looks.get(f) ?? tone)], i * 10);
      }
      parts.push(this.mesh(v, { kind: 'body', clear: b.opacity, body: b.name }));
      const ends = new Set();
      const own = { edge: [], vertex: [] };
      b.edges.forEach(([place, smooth], index) => {
        const p = take(place);
        if (smooth) return;
        if (b.weld) { line(own.edge, p, 0, this.paint.edge); return; }
        const [a, z] = [[...p.slice(0, 3)], [...p.slice(-3)]];
        line(own.edge, p, this.number({ type: 'edge', body: b.name, index, point: along(p), ...(straight(p) ? { dir: unit(sub(z, a)) } : {}) }), this.paint.edge);
        for (const q of [a, z]) { const key = q.map((v) => Math.round(v * 1e3)).join(); if (!ends.has(key)) { ends.add(key); this.spot(own.vertex, q, this.number({ type: 'vertex', body: b.name, point: q })); } }
      });
      for (const [kind, l] of Object.entries(own)) if (l.length) parts.push({ ...this.strokes(new Float32Array(l), kind), body: b.name });
    }
    for (const k of s.sketches) {
      const [o, x, y] = k.plane.map(xyz);
      k.profiles.forEach((r, index) => {
        const id = this.number({ type: 'profile', sketch: k.id, index });
        const flatter = r.loops.map((l) => { const p = take(l); const out = []; for (let i = 0; i < p.length; i += 3) { const d = sub([p[i], p[i + 1], p[i + 2]], o); out.push([dot(d, x), dot(d, y)]); } return out; });
        const up = cross(x, y);
        const v = [];
        for (const [a, b] of fill(flatter)) v.push(...add(o, add(mul(x, a), mul(y, b))), ...up, id, ...this.paint.curve);
        parts.push(this.mesh(new Float32Array(v), { kind: 'profile' }));
      });
      for (const c of k.curves) { const p = take(c.at); grow(p); line(lines.curve, p, this.number({ type: 'curve', id: c.id, sketch: k.id }), c.helper ? this.paint.helper : k.free ? this.paint.curve : this.paint.fixed); }
      if (k.active) for (const [id, q] of k.points) { const [a, b] = Array.isArray(q) ? q : [q.x, q.y]; const p = add(o, add(mul(x, a), mul(y, b))); this.spot(lines.point, p, this.number({ type: 'point', id, sketch: k.id, point: p, uv: [a, b] })); }
    }
    this.box = Number.isFinite(low[0]) ? [low, high] : this.box && ghost ? this.box : null;
    const big = this.box ? Math.max(20, len(sub(high, low)) * 0.35) : 30;
    if (!ghost) {
      for (const [name, x, y, tint] of [['XY', [1, 0, 0], [0, 1, 0], [0.25, 0.45, 0.9]], ['XZ', [1, 0, 0], [0, 0, 1], [0.3, 0.7, 0.4]], ['YZ', [0, 1, 0], [0, 0, 1], [0.85, 0.35, 0.35]]]) this.sheet(parts, lines, { type: 'plane', name }, [0, 0, 0], x, y, big, tint, PLANES[name]);
      for (const [name, d, tint] of [['X', [1, 0, 0], [0.85, 0.25, 0.25]], ['Y', [0, 1, 0], [0.2, 0.65, 0.3]], ['Z', [0, 0, 1], [0.2, 0.4, 0.95]]]) line(lines.axis, [...mul(d, -big), ...mul(d, big)], this.number({ type: 'axis', name, dir: d, point: [0, 0, 0] }), tint);
      for (const g of s.guides) {
        if (g.plane) { const [o, x, y] = g.plane.map(xyz); this.sheet(parts, lines, { type: 'plane', name: g.name, feature: g.feature }, o, x, y, big * 0.8, [0.9, 0.6, 0.2]); }
        if (g.axis) { const [o, d] = g.axis.map(xyz); line(lines.guide, [...sub(o, mul(unit(d), big)), ...add(o, mul(unit(d), big))], this.number({ type: 'axis', name: g.name, feature: g.feature, dir: unit(d), point: o }), [0.9, 0.6, 0.2]); }
        if (g.point) this.spot(lines.point, xyz(g.point), this.number({ type: 'construction_point', name: g.name, feature: g.feature, point: xyz(g.point) }));
      }
    }
    for (const [kind, l] of Object.entries(lines)) if (l.length) parts.push(this.strokes(new Float32Array(l), kind));
    return parts;
  }
  sheet(parts, lines, item, o, x, y, big, tint, normal = cross(x, y)) {
    const id = this.number({ ...item, point: o, normal, x, y });
    const at = (a, b) => add(o, add(mul(x, a * big), mul(y, b * big)));
    const c = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
    const n = cross(x, y);
    const ground = !item.feature;
    parts.push(this.mesh(new Float32Array([0, 1, 2, 0, 2, 3].flatMap((i) => [...c[i], ...n, id, ...tint])), { kind: ground ? 'ground' : 'plane' }));
    for (let i = 0; i < 4; i++) lines[ground ? 'border' : 'guide'].push(...c[i], ...c[(i + 1) % 4], id, ...tint);
  }
  /** A point is a line without length: the shader gives it its width. */
  spot(to, p, id) { to.push(...p, ...p, id, ...this.paint.chosen); }

  mesh(v, more) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    const b = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    for (const [name, k, from] of [['at', 3, 0], ['normal', 3, 3], ['id', 1, 6], ['tint', 3, 7]]) { const l = gl.getAttribLocation(this.solid.p, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, 40, from * 4); }
    gl.bindVertexArray(null);
    return { vao, buffers: [b], count: v.length / 10, ...more };
  }
  strokes(v, kind) {
    const { gl } = this;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const corner = gl.getAttribLocation(this.ink.p, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 8, 0);
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    for (const [name, k, from] of [['a', 3, 0], ['b', 3, 3], ['id', 1, 6], ['tint', 3, 7]]) { const l = gl.getAttribLocation(this.ink.p, name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, k, gl.FLOAT, false, 40, from * 4); gl.vertexAttribDivisor(l, 1); }
    gl.bindVertexArray(null);
    return { vao, buffers: [b], count: v.length / 10, kind, line: true };
  }

  // ───────────── marks

  /** The list of what is selected, as items or as the engine names them. */
  choose(list) {
    this.chosen = list;
    this.fresh();
  }
  fresh() {
    const rows = Math.max(1, Math.ceil(this.items.length / 2048));
    if (this.state.length !== rows * 2048) this.state = new Uint8Array(rows * 2048);
    this.state.fill(0);
    const key = (i) => [i.type?.replace('sketch_', ''), i.body ?? i.sketch ?? '', i.index ?? i.id ?? '', i.name ?? ''].join('|');
    const on = new Set((this.chosen ?? []).map(key));
    if (on.size) this.items.forEach((i, at) => { if (i && (on.has(key(i)) || i.body && on.has(`body|||${i.body}`))) this.state[at] = 2; });
    if (this.hovered && !this.state[this.hovered]) this.state[this.hovered] = 1;
    this.draw();
  }

  // ───────────── the camera

  axes({ yaw, pitch } = this.cam) {
    const z = [Math.sin(yaw) * Math.cos(pitch), -Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch)];
    const x = [Math.cos(yaw), Math.sin(yaw), 0];
    return { x, y: cross(z, x), z };
  }
  matrices() {
    const { x, y, z } = this.axes();
    const { at, far, flat: plain } = this.cam;
    const span = Math.max(far * 4, (this.box ? len(sub(this.box[1], this.box[0])) : 0) * 3 + len(at) * 2 + 100);
    const eye = add(at, mul(z, plain ? span : far * 1.9));
    const side = this.w / this.h;
    const view = looking(eye, x, y, z);
    // A page of `far` millimetres in height, straight or in perspective.
    const lens = plain ? flat(far * side, far, 0, span * 2) : deep(0.51, side, far * 0.02, far * 1.9 + span);
    return { view, all: times(lens, view), eye, x, y, z };
  }
  fit(items = this.box) {
    if (items) {
      // As large as the corners allow, seen from where the view is turning to.
      const [a, b] = items;
      const { x, y } = this.axes(this.goal);
      const c = Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((k) => (i >> k & 1 ? b[k] : a[k])));
      const [u, v] = [x, y].map((d) => { const l = c.map((p) => dot(p, d)); return [Math.min(...l), Math.max(...l)]; });
      const z = cross(x, y);
      this.cam.at = [0, 1, 2].map((k) => x[k] * (u[0] + u[1]) / 2 + y[k] * (v[0] + v[1]) / 2 + z[k] * dot(mul(add(a, b), 0.5), z));
      this.cam.far = Math.max(1, v[1] - v[0], (u[1] - u[0]) * this.h / this.w) * 1.32;
    } else { this.cam.at = [0, 0, 0]; this.cam.far = 120; }
    this.draw();
  }
  turn(side) { const s = SIDES[side]; if (s) this.glide({ yaw: s[0], pitch: s[1] }); }
  /** Straight onto a plane, for drawing a sketch. */
  face(z) { this.glide({ yaw: Math.abs(z[2]) > 0.999 ? 0 : Math.atan2(z[0], -z[1]), pitch: Math.asin(Math.max(-1, Math.min(1, z[2]))) }); }
  glide(to) {
    this.goal = to;
    const from = { yaw: this.cam.yaw, pitch: this.cam.pitch };
    const by = ((to.yaw - from.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) { Object.assign(this.cam, to); this.goal = undefined; this.draw(); return; }
    const begin = performance.now();
    const run = ++this.gliding || (this.gliding = 1);
    const step = (now) => { if (run !== this.gliding) return; const t = Math.min(1, (now - begin) / 260); const k = t * t * (3 - 2 * t); this.cam.yaw = from.yaw + by * k; this.cam.pitch = from.pitch + (to.pitch - from.pitch) * k; this.draw(); if (t < 1) requestAnimationFrame(step); else { this.cam.yaw = to.yaw; this.goal = undefined; this.draw(); } };
    requestAnimationFrame(step);
  }
  zoom(by, px, py) {
    const was = px === undefined ? null : this.ground(px, py);
    this.cam.far = Math.min(1e7, Math.max(1e-3, this.cam.far / by));
    if (was) { const now = this.ground(px, py); this.cam.at = add(this.cam.at, sub(was, now)); }
    this.draw();
  }
  /** The place under a pixel, on the plane through the middle of the view that faces the eye. */
  ground(px, py) {
    const { x, y } = this.axes();
    const k = this.cam.far / this.h;
    return add(this.cam.at, add(mul(x, (px - this.w / 2) * k), mul(y, (this.h / 2 - py) * k)));
  }
  /** The line of sight through a pixel. */
  ray(px, py) {
    const { z, eye } = this.matrices();
    const p = this.ground(px, py);
    return this.cam.flat ? { from: add(p, mul(z, 1e4)), way: mul(z, -1) } : { from: eye, way: unit(sub(p, eye)) };
  }
  /** Where a pixel meets a plane { origin, x, y }: its two coordinates there, or null. */
  onPlane(px, py, [o, x, y]) {
    const { from, way } = this.ray(px, py);
    const n = cross(x, y);
    const k = dot(way, n);
    if (Math.abs(k) < 1e-6) return null;
    const d = sub(add(from, mul(way, dot(sub(o, from), n) / k)), o);
    return [dot(d, x), dot(d, y)];
  }
  screen(p) { const [x, y] = through(this.matrices().all, p); return [(x + 1) / 2 * this.w, (1 - y) / 2 * this.h]; }

  // ───────────── drawing

  size() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    const k = this.scale = window.devicePixelRatio || 1;
    [this.w, this.h] = [w, h];
    this.canvas.width = Math.round(w * k); this.canvas.height = Math.round(h * k);
    this.paintNow();
  }
  draw() { if (!this.wanted) { this.wanted = true; requestAnimationFrame(() => this.paintNow()); } }
  paintNow() {
    this.wanted = false;
    if (!this.w) return;
    this.pass(false);
    this.heard.moved?.();
  }
  pass(picking) {
    const { gl } = this;
    const m = this.matrices();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const b = picking ? [0, 0, 0] : this.paint.back;
    gl.clearColor(...b, picking ? 0 : 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.marks);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 2048, this.state.length / 2048, 0, gl.RED, gl.UNSIGNED_BYTE, this.state);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    const use = ({ p, at }, more, body) => {
      gl.useProgram(p);
      gl.uniformMatrix4fv(at.move, false, still(this.poses?.get(body)));
      gl.uniformMatrix4fv(at.all, false, m.all);
      if (at.view) gl.uniformMatrix4fv(at.view, false, m.view);
      gl.uniform1i(at.marks, 0); gl.uniform1i(at.picking, picking ? 1 : 0); gl.uniform4fv(at.cut, this.cut);
      if (at.hover) { gl.uniform3fv(at.hover, this.paint.hover); gl.uniform3fv(at.chosen, this.paint.chosen); }
      if (at.size) gl.uniform2f(at.size, this.canvas.width / 2, this.canvas.height / 2);
      for (const [k, v] of Object.entries(more)) if (at[k]) (typeof v === 'boolean' ? gl.uniform1i(at[k], v ? 1 : 0) : gl.uniform1f(at[k], v));
    };
    const meshes = (parts, kind, more) => { for (const p of parts) if (p.kind === kind && p.count) { use(this.solid, { shift: 0, ...more, clear: more.clear ?? p.clear * this.look.clear }, p.body); gl.bindVertexArray(p.vao); gl.drawArrays(gl.TRIANGLES, 0, p.count); } };
    const lines = (parts, kind, wide, shift) => { for (const p of parts) if (p.line && p.kind === kind) { use(this.ink, { wide: wide * this.scale * (picking ? 4 : 1), shift }, p.body); gl.bindVertexArray(p.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.count); } };
    const w = this.wants;
    if (!picking && this.look.grid) this.floor(use);
    // What is only shown beforehand cannot be picked.
    const see = picking ? this.parts : this.shadow ?? this.parts;
    // Bodies hide what is behind them, even where only their edges can be picked.
    if (picking && !(w.has('face') || w.has('body'))) gl.colorMask(false, false, false, false);
    const faint = !picking && (this.look.clear < 1 || see.some((p) => p.kind === 'body' && p.clear < 1));
    if (faint) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
    if (this.look.faces || picking) meshes(see, 'body', { plain: false, mode: this.look.mode ?? 0 });
    gl.colorMask(true, true, true, true);
    if (!picking || w.has('edge')) if (this.look.edges || picking) lines(see, 'edge', 1.3, 0.0004);
    const both = (kind, wide, shift) => { lines(see, kind, wide, shift); if (this.shadow && !picking) lines(this.parts, kind, wide, shift); };
    if (!picking || w.has('curve')) both('curve', 2, 0.0008);
    if (!picking || w.has('point') || w.has('construction_point')) both('point', 6, 0.0012);
    if (w.has('vertex')) lines(this.parts, 'vertex', 6, 0.0012);
    if (!picking) {
      const { trace, ...rest } = this.noted ?? {};
      lines(Object.values(rest).filter(Boolean), 'band', 1.1, 0.0018);
      // The way of a point runs inside the parts too.
      if (trace) { gl.disable(gl.DEPTH_TEST); lines([trace], 'band', 2.4, 0); gl.enable(gl.DEPTH_TEST); }
      if (this.band) lines([this.band], 'band', 1.6, 0.002); }
    // The ground planes are there to begin with, and when a command asks for one.
    const solid = this.parts.some((p) => p.kind === 'body');
    const ground = !this.plane && (this.look.planes || !solid || this.asks?.has('plane'));
    const axes = this.plane || ground || this.asks?.has('axis');
    if (!picking || w.has('axis')) { lines(this.parts, 'guide', 1, 0.0002); if (axes) lines(this.parts, 'axis', 1, 0.0002); }
    if (!picking && ground) lines(this.parts, 'border', 1, 0.0002);
    if (!picking) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    if (!picking || w.has('profile')) meshes(see, 'profile', { plain: true, clear: 0.22, shift: -0.0003 });
    if (!picking || w.has('plane')) { meshes(this.parts, 'plane', { plain: true, clear: 0.07 }); if (ground) meshes(this.parts, 'ground', { plain: true, clear: 0.07 }); }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
  /** The ground, or the plane of the sketch at work: a grid that follows the zoom. */
  floor(use) {
    const { gl } = this;
    // Under the bodies, so that it does not lie over those that reach below nothing.
    const [o, x, y] = this.plane ?? [[0, 0, Math.min(0, this.box?.[0][2] ?? 0, this.poses ? this.deep ?? 0 : 0)], [1, 0, 0], [0, 1, 0]];
    const step = 10 ** Math.floor(Math.log10(this.cam.far / 6));
    const key = JSON.stringify([o, x, y, step, this.dark, Math.round(this.cam.far / step)]);
    if (this.gridKey !== key) {
      if (this.gridPart) this.clear([this.gridPart]);
      this.gridKey = key;
      const n = Math.min(60, Math.ceil(this.cam.far / step) + 2);
      const v = [];
      const at = (a, b) => add(o, add(mul(x, a * step), mul(y, b * step)));
      for (let i = -n; i <= n; i++) { const c = i % 10 ? this.paint.grid : this.paint.grid.map((k) => (this.dark ? k * 1.3 : k * 0.86)); v.push(...at(i, -n), ...at(i, n), 0, ...c, ...at(-n, i), ...at(n, i), 0, ...c); }
      this.gridPart = this.strokes(new Float32Array(v), 'grid');
    }
    use(this.ink, { wide: this.scale, shift: -0.0006 });
    gl.bindVertexArray(this.gridPart.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.gridPart.count);
  }

  // ───────────── what is under the pointer

  /** The item at a pixel: points before lines before faces, and the nearest of a kind. */
  pick(px, py) {
    const { gl } = this;
    if (!this.hidden || this.hidden.w !== this.canvas.width || this.hidden.h !== this.canvas.height) {
      if (this.hidden) { gl.deleteFramebuffer(this.hidden.f); gl.deleteRenderbuffer(this.hidden.c); gl.deleteRenderbuffer(this.hidden.d); }
      const [f, c, d] = [gl.createFramebuffer(), gl.createRenderbuffer(), gl.createRenderbuffer()];
      this.hidden = { f, c, d, w: this.canvas.width, h: this.canvas.height };
      gl.bindRenderbuffer(gl.RENDERBUFFER, c); gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, this.hidden.w, this.hidden.h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, this.hidden.w, this.hidden.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    }
    const r = Math.round(5 * this.scale);
    const [cx, cy] = [Math.round(px * this.scale), Math.round((this.h - py) * this.scale)];
    const wide = 2 * r + 1;
    const b = new Uint8Array(wide * wide * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hidden.f);
    this.pass(true);
    gl.readPixels(cx - r, cy - r, wide, wide, gl.RGBA, gl.UNSIGNED_BYTE, b);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    let best = 0;
    let rank = Infinity;
    const order = { vertex: 0, point: 0, construction_point: 0, curve: 1, edge: 1, axis: 2, face: 3, profile: 3, plane: 4 };
    for (let j = 0; j < wide; j++) for (let i = 0; i < wide; i++) {
      const k = (j * wide + i) * 4;
      const id = b[k] + b[k + 1] * 256 + b[k + 2] * 65536;
      const item = this.items[id];
      if (!item) continue;
      const o = order[item.type];
      const far = Math.hypot(i - r, j - r);
      // Areas count only right under the pointer, lines and points also beside it.
      if (o >= 3 && far > 0.5 || far > r) continue;
      if (o * 100 + far < rank) { rank = o * 100 + far; best = id; }
    }
    return best;
  }
  /** Where the line of sight meets the triangles of a face. */
  onFace(px, py, item) {
    const { from, way } = this.ray(px, py);
    const b = this.last.bodies.find((x) => x.name === item.body);
    if (!b) return null;
    const { n } = this.last;
    let near = Infinity;
    let up = null;
    const at = (i) => { const p = b.at[0] + n[b.corner[0] + i] * 3; return [n[p], n[p + 1], n[p + 2]]; };
    for (let t = 0; t < b.face[1]; t++) {
      if (n[b.face[0] + t] !== item.index) continue;
      const [p, q, r] = [at(t * 3), at(t * 3 + 1), at(t * 3 + 2)];
      const [e, f] = [sub(q, p), sub(r, p)];
      const h = cross(way, f);
      const d = dot(e, h);
      if (Math.abs(d) < 1e-14) continue;
      const s = sub(from, p);
      const u = dot(s, h) / d;
      const c = cross(s, e);
      const v = dot(way, c) / d;
      const k = dot(f, c) / d;
      if (u >= -1e-9 && v >= -1e-9 && u + v <= 1 + 1e-9 && k > 0 && k < near) { near = k; up = unit(cross(e, f)); }
    }
    return Number.isFinite(near) ? { point: add(from, mul(way, near)), normal: dot(up, way) > 0 ? mul(up, -1) : up } : null;
  }

  wire() {
    const c = this.canvas;
    const place = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    let held = null;
    c.addEventListener('pointerdown', (e) => {
      c.focus({ preventScroll: true });
      const [x, y] = place(e);
      held = { x, y, from: [x, y], button: e.button, how: e.button === 1 ? (e.shiftKey ? 'turn' : 'move') : e.button === 2 ? 'turn' : e.altKey || e.shiftKey && !this.busyHand ? 'turn' : 'left', moved: false };
      try { c.setPointerCapture(e.pointerId); } catch { /* a made-up pointer */ }
      if (e.button === 1) e.preventDefault();
      if (held.how === 'left' && this.heard.press?.(this.items[this.hovered] ?? null, e, [x, y])) held.how = 'hand';
    });
    c.addEventListener('pointermove', (e) => {
      const [x, y] = place(e);
      if (!held) { this.over(x, y, e); return; }
      const [dx, dy] = [x - held.x, y - held.y];
      if (!held.moved && Math.hypot(x - held.from[0], y - held.from[1]) < 4) return;
      held.moved = true;
      [held.x, held.y] = [x, y];
      if (held.how === 'hand') { this.heard.drag?.([x, y], e); return; }
      if (held.how === 'move') { const a = this.axes(); const k = this.cam.far / this.h; this.cam.at = add(this.cam.at, add(mul(a.x, -dx * k), mul(a.y, dy * k))); } else { this.gliding = (this.gliding ?? 0) + 1; this.cam.yaw -= dx * 0.008; this.cam.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.cam.pitch + dy * 0.008)); }
      this.draw();
    });
    const up = (e) => {
      if (!held) return;
      const { moved, how, button } = held;
      held = null;
      const at = place(e);
      if (how === 'hand') { this.heard.drop?.(at, e, moved); return; }
      if (moved) return;
      this.over(...at, e);
      if (button === 0) this.heard.click(this.items[this.hovered] ?? null, e, at);
      if (button === 2) this.heard.menu(this.items[this.hovered] ?? null, e, at);
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', () => { held = null; });
    c.addEventListener('pointerleave', () => { if (!held) this.mark(0); });
    c.addEventListener('dblclick', (e) => this.heard.twice?.(this.items[this.hovered] ?? null, e));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => { e.preventDefault(); const [x, y] = place(e); this.zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), x, y); }, { passive: false });
  }
  over(x, y, e) {
    this.mark(this.pick(x, y));
    this.heard.hover?.(this.items[this.hovered] ?? null, [x, y], e);
  }
  mark(id) { if (id !== this.hovered) { this.hovered = id; this.fresh(); } }
}

/** The way the ground planes face: XZ is looked at from the front. */
const PLANES = { XY: [0, 0, 1], XZ: [0, -1, 0], YZ: [1, 0, 0] };
const straight = (p) => { if (p.length < 6) return false; const a = [...p.slice(0, 3)]; const d = sub([...p.slice(-3)], a); const l = len(d); if (l < 1e-9) return false; for (let i = 3; i < p.length - 3; i += 3) if (len(cross(sub([p[i], p[i + 1], p[i + 2]], a), d)) / l > l * 1e-4) return false; return true; };
const MIX = [[0.93, 0.55, 0.42], [0.45, 0.68, 0.93], [0.55, 0.82, 0.5], [0.93, 0.8, 0.4], [0.75, 0.58, 0.9], [0.4, 0.82, 0.8], [0.93, 0.6, 0.75], [0.7, 0.72, 0.6]];
const xyz = (p) => (Array.isArray(p) ? p : [p.x, p.y, p.z]);
/** A point in the middle of a polyline: names an edge for the engine. */
function along(p) {
  const n = p.length / 3;
  if (n > 2) { const i = Math.floor(n / 2) * 3; return [p[i], p[i + 1], p[i + 2]]; }
  return [(p[0] + p[3]) / 2, (p[1] + p[4]) / 2, (p[2] + p[5]) / 2];
}

/** Triangles of an area with holes, as a flat list of corners. Holes are joined to the outside by a
 *  bridge, then ears are cut off one by one. */
export function fill(loops) {
  const area = (l) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const clean = loops.map((l) => l.filter((p, i) => { const q = l[(i + 1) % l.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-9; })).filter((l) => l.length > 2);
  if (!clean.length) return [];
  let ring = area(clean[0]) < 0 ? [...clean[0]].reverse() : [...clean[0]];
  const holes = clean.slice(1).map((l) => (area(l) > 0 ? [...l].reverse() : l)).sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const crossing = (a, b, c, d) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
  for (const h of holes) {
    let from = 0;
    h.forEach((p, i) => { if (p[0] > h[from][0]) from = i; });
    const p = h[from];
    const near = ring.map((q, i) => [Math.hypot(q[0] - p[0], q[1] - p[1]), i]).sort((a, b) => a[0] - b[0]);
    const free = ([, i]) => ring.every((q, k) => !crossing(p, ring[i], q, ring[(k + 1) % ring.length]));
    const to = (near.find(free) ?? near[0])[1];
    ring = [...ring.slice(0, to + 1), ...h.slice(from), ...h.slice(0, from + 1), ...ring.slice(to)];
  }
  const out = [];
  const inside = (a, b, c, p) => turn(a, b, p) >= -1e-12 && turn(b, c, p) >= -1e-12 && turn(c, a, p) >= -1e-12;
  let left = ring.map((_, i) => i);
  let stuck = 0;
  while (left.length > 3 && stuck < left.length) {
    const n = left.length;
    const i = stuck % n;
    const [a, b, c] = [ring[left[(i + n - 1) % n]], ring[left[i]], ring[left[(i + 1) % n]]];
    const same = (p) => [a, b, c].some((q) => q[0] === p[0] && q[1] === p[1]);
    if (turn(a, b, c) > 1e-14 && !left.some((k) => !same(ring[k]) && inside(a, b, c, ring[k]))) { out.push(a, b, c); left.splice(i, 1); stuck = 0; } else stuck++;
  }
  if (left.length === 3) out.push(...left.map((k) => ring[k]));
  return out;
}
