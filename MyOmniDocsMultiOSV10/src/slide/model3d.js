// 3D models on slides: binary glTF (and glTF with its data inside, and OBJ, both turned into binary glTF when
// inserted) read into triangles, drawn with the page's own WebGL. A model's element keeps the file (src), how
// it is turned (model3d.rx/ry/rz, degrees), how large it is (zoom) and a picture of it (model3d.poster), which
// is what slides show; the editor and the show draw it live while it is turned or animated.

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

/** The views to pick: tilt (x), turn (y) in degrees. */
export const VIEWS = [
  ['front', 0, 0], ['back', 0, 180], ['left', 0, 90], ['right', 0, -90], ['top', 90, 0], ['bottom', -90, 0],
  ['aboveFrontLeft', 25, 35], ['aboveFrontRight', 25, -35], ['belowFrontLeft', -25, 35], ['belowFrontRight', -25, -35],
  ['aboveBackLeft', 25, 145], ['aboveBackRight', 25, -145],
];
/** The effects only models have. */
export const MODEL_EFFECTS = new Set(['turntable', 'swing', 'jumpTurn', 'arrive', 'leave']);

// ───────────────────────── reading

const textOf = (bytes) => new TextDecoder().decode(bytes);
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };

/** A glTF file's JSON and binary buffer (binary glTF, or glTF whose buffers are data URLs). */
function gltfParts(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 20 && view.getUint32(0, true) === GLB_MAGIC) {
    let at = 12; let json = null; let bin = null;
    while (at + 8 <= bytes.length) {
      const len = view.getUint32(at, true); const kind = view.getUint32(at + 4, true);
      const chunk = bytes.subarray(at + 8, at + 8 + len);
      if (kind === JSON_CHUNK) json = JSON.parse(textOf(chunk).replace(/\0+$/, ''));
      else if (kind === BIN_CHUNK) bin = chunk;
      at += 8 + len;
    }
    if (!json) throw new Error('no glTF JSON');
    return { json, buffers: [bin] };
  }
  const json = JSON.parse(textOf(bytes));
  const buffers = (json.buffers ?? []).map((b) => {
    const m = /^data:[^,]*;base64,(.*)$/.exec(b.uri ?? '');
    if (!m) throw new Error('external glTF buffers');
    const raw = atob(m[1]); const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  });
  return { json, buffers };
}

function accessor(parts, index) {
  const a = parts.json.accessors[index];
  const n = COMPONENTS[a.type] ?? 1;
  const Kind = ARRAYS[a.componentType] ?? Float32Array;
  const out = new Float32Array(a.count * n);
  if (a.bufferView === undefined) return { data: out, n };
  const bv = parts.json.bufferViews[a.bufferView];
  const buf = parts.buffers[bv.buffer ?? 0];
  const size = Kind.BYTES_PER_ELEMENT;
  const stride = bv.byteStride || n * size;
  const base = buf.byteOffset + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
  const dv = new DataView(buf.buffer);
  const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType] ?? 'getFloat32';
  const max = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType];
  for (let i = 0; i < a.count; i++) {
    for (let c = 0; c < n; c++) {
      let v = dv[get](base + i * stride + c * size, true);
      if (a.normalized && max) v /= max;
      out[i * n + c] = v;
    }
  }
  return { data: out, n };
}

const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function nodeMatrix(node) {
  if (node.matrix) return node.matrix.slice();
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}
const apply = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const applyDir = (m, x, y, z) => { const v = [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]; const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };

/** Flat normals of triangles. */
function faceNormals(pos) {
  const out = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 9) {
    const ux = pos[i + 3] - pos[i]; const uy = pos[i + 4] - pos[i + 1]; const uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i]; const vy = pos[i + 7] - pos[i + 1]; const vz = pos[i + 8] - pos[i + 2];
    let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (let k = 0; k < 3; k++) out.set([nx, ny, nz], i + k * 3);
  }
  return out;
}

/**
 * A model's triangles: { parts: [{ pos, normal, color: [r,g,b,a] }], min, max }, positions already placed by
 * the scene's nodes (unindexed, three coordinates a corner).
 */
export function readGltf(bytes) {
  const g = gltfParts(bytes);
  const parts = [];
  const materials = g.json.materials ?? [];
  const meshes = g.json.meshes ?? [];
  const visit = (index, parent) => {
    const node = g.json.nodes[index];
    const m = mul(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      for (const prim of meshes[node.mesh]?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes?.POSITION === undefined) continue;
        const p = accessor(g, prim.attributes.POSITION);
        const nrm = prim.attributes.NORMAL !== undefined ? accessor(g, prim.attributes.NORMAL) : null;
        const col = prim.attributes.COLOR_0 !== undefined ? accessor(g, prim.attributes.COLOR_0) : null;
        const idx = prim.indices !== undefined ? accessor(g, prim.indices).data : Float32Array.from({ length: p.data.length / 3 }, (_, i) => i);
        const pos = new Float32Array(idx.length * 3); const normal = new Float32Array(idx.length * 3);
        const colors = col ? new Float32Array(idx.length * 4) : null;
        for (let i = 0; i < idx.length; i++) {
          const v = idx[i];
          pos.set(apply(m, p.data[v * 3], p.data[v * 3 + 1], p.data[v * 3 + 2]), i * 3);
          if (nrm) normal.set(applyDir(m, nrm.data[v * 3], nrm.data[v * 3 + 1], nrm.data[v * 3 + 2]), i * 3);
          if (colors) for (let c = 0; c < 4; c++) colors[i * 4 + c] = c < col.n ? col.data[v * col.n + c] : 1;
        }
        const mat = materials[prim.material ?? -1]?.pbrMetallicRoughness;
        parts.push({ pos, normal: nrm ? normal : faceNormals(pos), colors, color: mat?.baseColorFactor ?? [0.8, 0.8, 0.8, 1] });
      }
    }
    for (const c of node.children ?? []) visit(c, m);
  };
  const scene = g.json.scenes?.[g.json.scene ?? 0];
  const roots = scene?.nodes ?? (g.json.nodes ?? []).map((_, i) => i).filter((i) => !(g.json.nodes ?? []).some((n) => n.children?.includes(i)));
  for (const r of roots) visit(r, identity());
  return bounded(parts);
}

function bounded(parts) {
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.pos.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], p.pos[i + c]); max[c] = Math.max(max[c], p.pos[i + c]); }
  if (!parts.length || !Number.isFinite(min[0])) throw new Error('the model has no triangles');
  return { parts, min, max };
}

/** An OBJ file's triangles (its own normals, else flat ones; faces of more corners as fans). */
export function readObj(text) {
  const v = []; const vn = []; const pos = []; const normal = []; let hasNormals = true;
  const at = (list, i, n) => { const k = Number(i); return k < 0 ? list.length / n + k : k - 1; };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const [head, ...rest] = line.split(/\s+/);
    if (head === 'v') v.push(...rest.slice(0, 3).map(Number));
    else if (head === 'vn') vn.push(...rest.slice(0, 3).map(Number));
    else if (head === 'f' && rest.length >= 3) {
      const corners = rest.map((c) => c.split('/'));
      for (let i = 1; i + 1 < corners.length; i++) {
        for (const c of [corners[0], corners[i], corners[i + 1]]) {
          const p = at(v, c[0], 3);
          pos.push(v[p * 3], v[p * 3 + 1], v[p * 3 + 2]);
          if (c[2]) { const q = at(vn, c[2], 3); normal.push(vn[q * 3], vn[q * 3 + 1], vn[q * 3 + 2]); } else hasNormals = false;
        }
      }
    }
  }
  const p = Float32Array.from(pos);
  return bounded([{ pos: p, normal: hasNormals && normal.length === pos.length ? Float32Array.from(normal) : faceNormals(p), colors: null, color: [0.75, 0.75, 0.78, 1] }]);
}

/** A model as binary glTF (one mesh of its parts, each with its colour). */
export function writeGlb(model) {
  const views = []; const accessors = []; const primitives = []; const materials = [];
  const chunks = []; let length = 0;
  const add = (array, target) => {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target });
    chunks.push(bytes); length += bytes.length;
    const pad = (4 - (length % 4)) % 4; if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
    return views.length - 1;
  };
  for (const part of model.parts) {
    const n = part.pos.length / 3;
    const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < part.pos.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], part.pos[i + c]); max[c] = Math.max(max[c], part.pos[i + c]); }
    accessors.push({ bufferView: add(part.pos, 34962), componentType: 5126, count: n, type: 'VEC3', min, max });
    accessors.push({ bufferView: add(part.normal, 34962), componentType: 5126, count: n, type: 'VEC3' });
    const attributes = { POSITION: accessors.length - 2, NORMAL: accessors.length - 1 };
    if (part.colors) { accessors.push({ bufferView: add(part.colors, 34962), componentType: 5126, count: n, type: 'VEC4' }); attributes.COLOR_0 = accessors.length - 1; }
    materials.push({ pbrMetallicRoughness: { baseColorFactor: part.color, metallicFactor: 0, roughnessFactor: 0.8 } });
    primitives.push({ attributes, material: materials.length - 1, mode: 4 });
  }
  const json = { asset: { version: '2.0', generator: 'MyOmniDocs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives }], materials, accessors, bufferViews: views, buffers: [{ byteLength: length }] };
  let text = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (text.length % 4)) % 4;
  if (jsonPad) { const t = new Uint8Array(text.length + jsonPad).fill(0x20); t.set(text); text = t; }
  const total = 12 + 8 + text.length + 8 + length;
  const out = new Uint8Array(total); const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, text.length, true); dv.setUint32(16, JSON_CHUNK, true); out.set(text, 20);
  let at = 20 + text.length;
  dv.setUint32(at, length, true); dv.setUint32(at + 4, BIN_CHUNK, true); at += 8;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** A chosen file as binary glTF: { bytes, model } (OBJ and glTF are turned into it). */
export function asGlb(name, bytes) {
  const ext = /\.([^.]+)$/.exec(name.toLowerCase())?.[1] ?? '';
  if (ext === 'obj') { const model = readObj(textOf(bytes)); return { bytes: writeGlb(model), model }; }
  const model = readGltf(bytes);
  const glb = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC;
  return { bytes: glb ? bytes : writeGlb(model), model };
}

const cache = new Map();
/** The triangles of a model element's file (kept by its source). */
export function modelOf(src) {
  if (!src) return null;
  if (cache.has(src)) return cache.get(src);
  let model = null;
  try {
    const b64 = src.slice(src.indexOf(',') + 1);
    const raw = atob(b64); const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    model = readGltf(bytes);
  } catch { model = null; }
  if (cache.size > 16) cache.delete(cache.keys().next().value);
  cache.set(src, model);
  return model;
}

// ───────────────────────── drawing

const VERTEX = `attribute vec3 p; attribute vec3 n; attribute vec4 c; uniform mat4 m; uniform mat3 r; varying vec3 vn; varying vec4 vc;
void main() { vn = r * n; vc = c; gl_Position = m * vec4(p, 1.0); }`;
const FRAGMENT = `precision mediump float; varying vec3 vn; varying vec4 vc; uniform vec4 tint;
void main() { vec3 l = normalize(vec3(0.4, 0.7, 1.0)); float d = max(dot(normalize(vn), l), 0.0); float b = max(dot(normalize(vn), normalize(vec3(-0.6, -0.2, 0.5))), 0.0);
vec4 base = vc * tint; gl_FragColor = vec4(base.rgb * (0.38 + 0.62 * d + 0.18 * b), base.a); }`;

let shared = null;
function context() {
  if (shared) return shared;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: true, alpha: true });
  if (!gl) return null;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  shared = { canvas, gl, prog, buffers: new WeakMap() };
  return shared;
}

const rad = (d) => (d * Math.PI) / 180;
/** The turn as a 3×3 matrix (columns): x, then y, then z. */
function rotation(rx, ry, rz) {
  const [a, b, c] = [rad(rx), rad(ry), rad(rz)];
  const X = [1, 0, 0, 0, Math.cos(a), Math.sin(a), 0, -Math.sin(a), Math.cos(a)];
  const Y = [Math.cos(b), 0, -Math.sin(b), 0, 1, 0, Math.sin(b), 0, Math.cos(b)];
  const Z = [Math.cos(c), Math.sin(c), 0, -Math.sin(c), Math.cos(c), 0, 0, 0, 1];
  const m3 = (p, q) => { const o = new Array(9); for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) o[col * 3 + row] = p[row] * q[col * 3] + p[3 + row] * q[col * 3 + 1] + p[6 + row] * q[col * 3 + 2]; return o; };
  return m3(Z, m3(Y, X));
}

/** Draws a model into the shared canvas at w×h px with a pose; returns that canvas (null without WebGL). */
export function drawModel(model, pose, w, h) {
  const ctx = context();
  if (!ctx || !model) return null;
  const { gl, prog, canvas } = ctx;
  const W = Math.max(1, Math.round(w)); const H = Math.max(1, Math.round(h));
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  gl.viewport(0, 0, W, H);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(prog);
  const r = rotation(pose.rx ?? 0, pose.ry ?? 0, pose.rz ?? 0);
  const c = model.min.map((v, i) => (v + model.max[i]) / 2);
  const radius = Math.max(1e-6, Math.hypot(...model.max.map((v, i) => v - model.min[i])) / 2);
  const k = (pose.zoom || 1) / radius;
  const aspect = W / H;
  const sx = aspect >= 1 ? k / aspect : k; const sy = aspect >= 1 ? k : k * aspect;
  // Orthographic with a little depth: model centred, turned, fitted to the frame.
  const m = [
    r[0] * sx, r[1] * sy, -r[2] * k * 0.5, 0,
    r[3] * sx, r[4] * sy, -r[5] * k * 0.5, 0,
    r[6] * sx, r[7] * sy, -r[8] * k * 0.5, 0,
    0, 0, 0, 1,
  ];
  const t = [-c[0], -c[1], -c[2]];
  m[12] = m[0] * t[0] + m[4] * t[1] + m[8] * t[2];
  m[13] = m[1] * t[0] + m[5] * t[1] + m[9] * t[2];
  m[14] = m[2] * t[0] + m[6] * t[1] + m[10] * t[2];
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'm'), false, new Float32Array(m));
  gl.uniformMatrix3fv(gl.getUniformLocation(prog, 'r'), false, new Float32Array(r));
  const lp = gl.getAttribLocation(prog, 'p'); const ln = gl.getAttribLocation(prog, 'n'); const lc = gl.getAttribLocation(prog, 'c');
  let bufs = ctx.buffers.get(model);
  if (!bufs) {
    bufs = model.parts.map((p) => {
      const mk = (data) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
      return { p: mk(p.pos), n: mk(p.normal), c: p.colors ? mk(p.colors) : null, count: p.pos.length / 3, color: p.color };
    });
    ctx.buffers.set(model, bufs);
  }
  for (const b of bufs) {
    gl.bindBuffer(gl.ARRAY_BUFFER, b.p); gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.n); gl.enableVertexAttribArray(ln); gl.vertexAttribPointer(ln, 3, gl.FLOAT, false, 0, 0);
    if (b.c) { gl.bindBuffer(gl.ARRAY_BUFFER, b.c); gl.enableVertexAttribArray(lc); gl.vertexAttribPointer(lc, 4, gl.FLOAT, false, 0, 0); } else { gl.disableVertexAttribArray(lc); gl.vertexAttrib4f(lc, 1, 1, 1, 1); }
    gl.uniform4fv(gl.getUniformLocation(prog, 'tint'), new Float32Array(b.color));
    gl.drawArrays(gl.TRIANGLES, 0, b.count);
  }
  return canvas;
}

/** A picture (PNG data URL) of a model element as it stands, `px` wide at most. */
export function posterOf(el, px = 640) {
  const model = modelOf(el.src);
  const k = Math.min(2, px / Math.max(1, el.w));
  const canvas = drawModel(model, { ...el.model3d }, el.w * k, el.h * k);
  return canvas ? canvas.toDataURL('image/png') : null;
}

/** Draws a model element live over its picture node (the show's effects, turning by hand); `pose` adds to its turn. */
export function paintLive(node, el, pose = {}) {
  const img = node?.querySelector?.('img.sp-model') ?? (node?.matches?.('img.sp-model') ? node : null);
  if (!img) return false;
  const model = modelOf(el.src);
  const m = el.model3d ?? {};
  const w = img.clientWidth || el.w; const h = img.clientHeight || el.h;
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const gl = drawModel(model, { rx: (m.rx ?? 0) + (pose.rx ?? 0), ry: (m.ry ?? 0) + (pose.ry ?? 0), rz: (m.rz ?? 0) + (pose.rz ?? 0), zoom: (m.zoom || 1) * (pose.zoom ?? 1) }, w * dpr, h * dpr);
  if (!gl) return false;
  let live = img.nextElementSibling?.classList?.contains('sp-model-live') ? img.nextElementSibling : null;
  if (!live) {
    live = document.createElement('canvas');
    live.className = 'sp-model-live';
    img.after(live);
  }
  if (live.width !== gl.width || live.height !== gl.height) { live.width = gl.width; live.height = gl.height; }
  const c2 = live.getContext('2d');
  c2.clearRect(0, 0, live.width, live.height);
  c2.drawImage(gl, 0, 0);
  img.style.visibility = 'hidden';
  return true;
}

/** Back to the picture. */
export function endLive(node) {
  const img = node?.querySelector?.('img.sp-model');
  if (!img) return;
  img.style.visibility = '';
  if (img.nextElementSibling?.classList?.contains('sp-model-live')) img.nextElementSibling.remove();
}

/** How a model's own effect turns and moves it at `t` (0…1): { pose, dy (part of its height), scale, opacity }. */
export function modelEffectAt(effect, t) {
  const out = { pose: {}, dy: 0, scale: 1, opacity: 1 };
  if (effect === 'turntable') out.pose.ry = 360 * t;
  else if (effect === 'swing') out.pose.ry = 35 * Math.sin(2 * Math.PI * t);
  else if (effect === 'jumpTurn') { out.pose.ry = 360 * t; out.dy = -0.35 * Math.sin(Math.PI * t); }
  else if (effect === 'arrive' || effect === 'leave') {
    // In: from far and below, turning to its place (out is the same backwards).
    out.pose.ry = -200 * (1 - t);
    out.scale = 0.35 + 0.65 * t;
    out.dy = 0.6 * (1 - t);
    out.opacity = Math.min(1, t * 2);
  }
  return out;
}
