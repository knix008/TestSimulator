// Dynamic Paint: canvases that take colour, wetness, dents and waves from what moves over them, baked frame by frame into `simCache`,
// and their pictures over the canvas's UVs.
import { Matrix4, Vector3 } from 'three';
import { evaluatedMesh, setFrame, worldMatrix } from './doc.js';
import { v3, vertexNormals } from './mesh.js';
import { particlesAt } from './physics.js';
import { simCache, simChanged, worldVerts } from './simulation.js';
import { pointTree, triTree } from './trimesh.js';

/** What of a brush paints: its inside, a distance around its surface, both, or its particles. Old files measured from its box. */
export const PAINT_SOURCES = ['VOLUME', 'DISTANCE', 'VOLUME_DISTANCE', 'PARTICLES'];
export const PAINT_FALLOFFS = ['LINEAR', 'SMOOTH', 'CONSTANT', 'RAMP'];
/** The maps of an image sequence, by the names their files get. */
export const PAINT_MAPS = { paint: 'paintmap', wet: 'wetmap', displace: 'displacemap', wave: 'wavemap' };

/**
 * The surfaces of a canvas. The first is the canvas's own record, the others stand in its `more`; `bare` says that it has none. Each has a `name` and can
 * be switched off (`off`). `outputA` and `outputB` name colour attributes of the mesh that also get its paint and its wetness.
 */
export const canvasSurfaces = (obj) => { const p = obj.dynamicPaint; return p?.role === 'CANVAS' && !p.bare ? [p, ...(p.more ?? [])] : []; };
export const surfaceName = (surface, index) => surface.name ?? (index ? `Surface.${String(index).padStart(3, '0')}` : 'Surface');
/** The brush of an object: it may be a canvas as well. */
export const paintBrush = (obj) => (obj.dynamicPaint?.role === 'BRUSH' ? obj.dynamicPaint : obj.dynamicPaint?.brush ?? null);
/** What was baked for a surface, by its place in the list. */
export const paintKey = (canvas, index) => (index ? `${canvas.id}/${index}` : canvas.id);

/** A ramp [{ pos, color, alpha }] at x: [r, g, b, alpha]. */
export function rampAt(ramp, x) {
  const stops = [...(ramp ?? [])].sort((a, b) => a.pos - b.pos);
  if (!stops.length) return [1, 1, 1, 1 - x];
  const full = (s) => [...s.color.slice(0, 3), s.alpha ?? 1];
  const next = stops.findIndex((s) => s.pos >= x);
  if (next === 0) return full(stops[0]);
  if (next < 0) return full(stops[stops.length - 1]);
  const [a, b] = [stops[next - 1], stops[next]];
  const k = (x - a.pos) / Math.max(1e-9, b.pos - a.pos);
  return full(a).map((v, i) => v + (full(b)[i] - v) * k);
}

/** A brush at this frame, ready to be asked about places: (p) → how far off it is, 0 at full paint and 1 where it ends, or -1 out of reach. */
function brushReach(doc, brush) {
  const b = paintBrush(brush);
  const reach = Math.max(1e-6, b.radius ?? 0.5);
  if (b.source === 'PARTICLES') {
    const system = brush.particles?.[(b.system ?? 1) - 1];
    const list = system ? particlesAt(doc, brush, system, doc.frame) : [];
    if (!list.length) return null;
    const tree = pointTree(Float64Array.from(system.kind === 'HAIR' ? list.flat(2) : list.flat()));
    const solid = b.particleSize ? system.size ?? 0.05 : b.particleRadius ?? 0.2;
    const soft = Math.max(0, b.particleSmooth ?? 0);
    return (p) => {
      const [near] = tree.nearest(p[0], p[1], p[2], solid + soft, 1);
      if (!near) return -1;
      return near.d <= solid ? 0 : near.d < solid + soft ? (near.d - solid) / soft : -1;
    };
  }
  const verts = worldVerts(doc, brush);
  if (!verts.length) return null;
  if (!b.source || b.source === 'BOX') {
    const box = boxOf(verts);
    return (p) => { const d = Math.hypot(...[0, 1, 2].map((k) => Math.max(box.min[k] - p[k], 0, p[k] - box.max[k]))); return d < reach ? d / reach : -1; };
  }
  const tree = triTree(verts, evaluatedMesh(doc, brush, { frame: doc.frame }).faces);
  if (!tree) return null;
  return (p) => {
    if (b.source !== 'DISTANCE' && tree.inside(p)) return 0;
    if (b.source === 'VOLUME') return -1;
    const near = tree.closest(p, reach);
    return near && near.distance < reach ? near.distance / reach : -1;
  };
}
const boxOf = (verts) => ({ min: [0, 1, 2].map((k) => verts.reduce((m, v) => Math.min(m, v[k]), Infinity)), max: [0, 1, 2].map((k) => verts.reduce((m, v) => Math.max(m, v[k]), -Infinity)) });

/** How much and what a brush paints at a distance x (0…1): [r, g, b, amount]. */
export function brushPaint(b, x) {
  if (b.falloff === 'RAMP') return rampAt(b.ramp, x);
  const y = 1 - x;
  return [...b.color, b.falloff === 'CONSTANT' ? 1 : b.falloff === 'SMOOTH' ? y * y * (3 - 2 * y) : y];
}

/**
 * Drags paint along with a brush that moved by `move`: each touched vertex takes from the neighbours the brush came from, in steps no longer
 * than an edge. `touch` is how strongly it is touched (0…1).
 */
function smudge(canvas, { color, wet }, touch, move) {
  const { places, around } = canvas;
  const length = v3.len(move);
  if (length < 1e-9) return;
  const steps = Math.min(24, Math.max(1, Math.ceil(length / canvas.edge)));
  const part = v3.mul(move, 1 / steps);
  for (let s = 0; s < steps; s++) {
    const [was, wasWet] = [color.slice(), wet.slice()];
    for (let i = 0; i < touch.length; i++) {
      if (!(touch[i] > 0)) continue;
      const from = around[i].map((j) => { const e = v3.sub(places[i], places[j]); return [j, Math.max(0, v3.dot(e, part) / Math.max(1e-12, v3.dot(e, e)))]; });
      const all = from.reduce((sum, [, w]) => sum + w, 0);
      const k = touch[i] * Math.min(1, 1 / Math.max(1, all));
      for (const [j, w] of from) { for (let c = 0; c < 3; c++) color[i * 3 + c] += (was[j * 3 + c] - was[i * 3 + c]) * w * k; wet[i] += (wasWet[j] - wasWet[i]) * w * k; }
    }
  }
}

function meanEdge(mesh, matrix) {
  const at = mesh.verts.map((v) => new Vector3(...v).applyMatrix4(matrix));
  let [sum, count] = [0, 0];
  for (const f of mesh.faces) for (let i = 0; i < f.length; i++) { sum += at[f[i]].distanceTo(at[f[(i + 1) % f.length]]); count++; }
  return Math.max(1e-6, sum / Math.max(1, count));
}

/** Bakes a canvas, all its surfaces or the one at `surface`. Returns what the first of them got. */
export function bakeDynamicPaint(doc, canvas, { start = doc.frameStart, end = doc.frameEnd, surface = null } = {}) {
  let first = null;
  canvasSurfaces(canvas).forEach((s, index) => {
    if (surface === null ? s.off : surface !== index) return;
    const made = bakeSurface(doc, canvas, s, { start, end });
    simCache.set(paintKey(canvas, index), made);
    first ??= made;
  });
  simChanged();
  return first;
}

/** One surface: brushes leave colour where they pass (and an optional dent); paint can fade or spread. */
function bakeSurface(doc, canvas, settings, { start, end }) {
  const back = doc.frame;
  const mesh = canvas.data;
  const count = mesh.verts.length;
  const brushes = doc.objects.filter((o) => o !== canvas && paintBrush(o));
  const base = settings.base ?? [1, 1, 1];
  const wet = new Float32Array(count);
  const color = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) color[i * 3 + c] = base[c];
  const around = mesh.verts.map(() => []);
  for (const f of mesh.faces) for (let i = 0; i < f.length; i++) { around[f[i]].push(f[(i + 1) % f.length]); around[f[(i + 1) % f.length]].push(f[i]); }
  const frames = {};
  const inverse = new Matrix4();
  inverse.copy(worldMatrix(doc, canvas));
  // The mean length of an edge in the world: how far a smudge carries paint in one step.
  const edge = meanEdge(mesh, inverse);
  const p = new Vector3();
  const waves = settings.surface === 'WAVE';
  const height = new Float32Array(count);
  const rise = new Float32Array(count);
  const lastPlace = new Map();
  for (let f = start; f <= end; f++) {
    setFrame(doc, f);
    inverse.copy(worldMatrix(doc, canvas));
    const pressed = new Float32Array(count);
    const places = mesh.verts.map((v) => { p.set(v[0], v[1], v[2]).applyMatrix4(inverse); return [p.x, p.y, p.z]; });
    for (const brush of brushes) {
      const b = paintBrush(brush);
      const here = new Vector3().setFromMatrixPosition(worldMatrix(doc, brush)).toArray();
      const move = v3.sub(here, lastPlace.get(brush.id) ?? here);
      lastPlace.set(brush.id, here);
      const reachOf = brushReach(doc, brush);
      if (!reachOf) continue;
      const touch = b.smudge > 0 ? new Float32Array(count) : null;
      const strength = b.strength ?? 1;
      const hits = [];
      for (let i = 0; i < count; i++) {
        const x = reachOf(places[i]);
        if (x < 0) continue;
        const [r, g, bl, amount] = brushPaint(b, x);
        if (touch) touch[i] = Math.min(1, amount * b.smudge);
        hits.push([i, amount * strength, r, g, bl]);
      }
      if (touch) smudge({ places, around, edge }, { color, wet }, touch, move);
      for (const [i, k, ...paint] of hits) {
        wet[i] = Math.min(1, wet[i] + k);
        pressed[i] = Math.max(pressed[i], k);
        for (let c = 0; c < 3; c++) color[i * 3 + c] += (paint[c] - color[i * 3 + c]) * k;
      }
    }
    if (settings.spread > 0) {
      const next = color.slice();
      const nextWet = wet.slice();
      for (let i = 0; i < count; i++) {
        for (const j of around[i]) {
          if (wet[j] <= wet[i]) continue;
          const k = settings.spread * (wet[j] - wet[i]) * 0.25;
          nextWet[i] += k;
          for (let c = 0; c < 3; c++) next[i * 3 + c] += (color[j * 3 + c] - color[i * 3 + c]) * k;
        }
      }
      color.set(next);
      wet.set(nextWet);
    }
    if (settings.fade > 0) {
      for (let i = 0; i < count; i++) {
        wet[i] *= 1 - settings.fade;
        for (let c = 0; c < 3; c++) color[i * 3 + c] += (base[c] - color[i * 3 + c]) * settings.fade;
      }
    }
    if (waves) {
      // A wave surface: brushes hold it down while they touch it, and the dip spreads over the mesh's edges as a damped wave, a few steps a frame.
      const speed = Math.min(0.5, settings.waveSpeed ?? 0.4);
      const hold = () => { for (let i = 0; i < count; i++) if (pressed[i] > 0) { height[i] = Math.min(height[i], -pressed[i] * (settings.waveStrength ?? 0.3)); rise[i] = 0; } };
      hold();
      for (let step = 0; step < 4; step++) {
        for (let i = 0; i < count; i++) {
          // Summed over edges, so that what one vertex gives another receives: the water's level is kept.
          let sum = 0;
          for (const j of around[i]) sum += height[j] - height[i];
          rise[i] = (rise[i] + speed * sum / 8) * (1 - (settings.waveDamping ?? 0.04));
        }
        for (let i = 0; i < count; i++) height[i] += rise[i];
        hold();
      }
    }
    frames[f] = { color: color.slice(), wet: wet.slice(), ...(waves ? { wave: height.slice() } : {}) };
  }
  setFrame(doc, back);
  return { kind: 'PAINT', start, end, frames };
}

/**
 * Dynamic Paint's image sequence output: every baked frame drawn over the canvas's UV layout as a picture, the paint
 * colour (`paintmap`), the wetness in grey (`wetmap`), or how far the surface is moved (`displacemap`, `wavemap`): grey 0.5 is at rest and
 * `range` is as far as white and black reach, in 16 bits (image.grey16). Names are as Blender writes them, paintmap0001.png… A few pixels of
 * margin keep seams from showing the background. Returns [{ frame, name, image }] (image: { width, height, rgba }).
 */
export function dynamicPaintImages(canvas, { surface = 0, size = canvasSurfaces(canvas)[surface]?.imageSize ?? 256, map = 'paintmap', margin = 2, range = canvasSurfaces(canvas)[surface]?.imageRange ?? 1 } = {}) {
  const cache = simCache.get(paintKey(canvas, surface));
  const settings = canvasSurfaces(canvas)[surface];
  // A second surface says whose pictures they are.
  const whose = surface ? `_${surfaceName(settings, surface).replace(/[^\p{L}\p{N}]+/gu, '-')}_` : '';
  const mesh = canvas.data;
  if (cache?.kind !== 'PAINT' || !mesh.uvs?.length) return [];
  const deep = map === 'displacemap' || map === 'wavemap';
  if (map === 'wavemap' && !cache.frames[cache.start].wave) return [];
  const out = [];
  for (let frame = cache.start; frame <= cache.end; frame++) {
    const data = cache.frames[frame];
    const rgba = new Uint8ClampedArray(size * size * 4);
    const filled = new Uint8Array(size * size);
    const grey16 = deep ? new Uint16Array(size * size) : null;
    const moved = (i) => 0.5 + ((map === 'wavemap' ? data.wave[i] : (settings?.displace ?? 0) * data.wet[i]) / (2 * Math.max(1e-9, range)));
    const value = (i) => (deep ? [moved(i), moved(i), moved(i)] : map === 'wetmap' ? [data.wet[i], data.wet[i], data.wet[i]] : [data.color[i * 3], data.color[i * 3 + 1], data.color[i * 3 + 2]]);
    mesh.faces.forEach((face, fi) => {
      const uv = mesh.uvs[fi];
      if (!uv) return;
      for (let k = 1; k + 1 < face.length; k++) {
        const corners = [0, k, k + 1];
        const P = corners.map((c) => [uv[c][0] * size - 0.5, (1 - uv[c][1]) * size - 0.5]);
        const C = corners.map((c) => value(face[c]));
        const det = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
        if (Math.abs(det) < 1e-12) continue;
        const lo = [Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))), Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1])))];
        const hi = [Math.min(size - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]))), Math.min(size - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1])))];
        for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
          const b1 = ((x - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (y - P[0][1])) / det;
          const b2 = ((P[1][0] - P[0][0]) * (y - P[0][1]) - (x - P[0][0]) * (P[1][1] - P[0][1])) / det;
          const b0 = 1 - b1 - b2;
          if (b0 < -1e-6 || b1 < -1e-6 || b2 < -1e-6) continue;
          const i = y * size + x;
          for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(Math.max(0, Math.min(1, b0 * C[0][c] + b1 * C[1][c] + b2 * C[2][c])) * 255);
          rgba[i * 4 + 3] = 255;
          if (deep) grey16[i] = Math.round(Math.max(0, Math.min(1, b0 * C[0][0] + b1 * C[1][0] + b2 * C[2][0])) * 65535);
          filled[i] = 1;
        }
      }
    });
    // Margin: empty pixels next to painted ones take their colour, a ring at a time.
    for (let ring = 0; ring < margin; ring++) {
      const add = [];
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (filled[i]) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= size || ny >= size || !filled[ny * size + nx]) continue;
          add.push([i, ny * size + nx]);
          break;
        }
      }
      for (const [i, j] of add) { for (let c = 0; c < 4; c++) rgba[i * 4 + c] = rgba[j * 4 + c]; if (deep) grey16[i] = grey16[j]; filled[i] = 1; }
    }
    // Beyond the islands nothing is moved.
    if (deep) for (let i = 0; i < filled.length; i++) if (!filled[i]) { grey16[i] = 32768; rgba.fill(128, i * 4, i * 4 + 3); rgba[i * 4 + 3] = 255; }
    out.push({ frame, name: `${map}${whose}${String(frame).padStart(4, '0')}.png`, image: { width: size, height: size, rgba, ...(deep ? { grey16 } : {}) } });
  }
  return out;
}

/**
 * Applies a baked canvas to the evaluated mesh of a frame: colours, and a dent along the normals where wet. A WEIGHT
 * surface writes the wetness into a vertex group instead (`outputGroup`, "dp_weight"), for other modifiers to use.
 */
export function applyDynamicPaint(canvas, mesh, frame, only = null) {
  const surfaces = canvasSurfaces(canvas);
  // The first that takes paint is the one the surface shows; the others are read by their names.
  const shown = surfaces.findIndex((s) => !s.off && (s.surface ?? 'PAINT') === 'PAINT');
  surfaces.forEach((s, index) => { if (!s.off && (only === null || (only === 'WEIGHT') === (s.surface === 'WEIGHT'))) applySurface(s, simCache.get(paintKey(canvas, index)), canvas.data, mesh, frame, index === shown); });
  return mesh;
}

/** Colours a colour attribute that the mesh has, whichever it lives on. */
function paintAttribute(base, mesh, name, colorOf) {
  const held = name && base.attributes?.[name];
  if (!held) return;
  const values = held.domain === 'CORNER' ? mesh.faces.flatMap((f) => f.map(colorOf)) : mesh.verts.map((_, i) => colorOf(i));
  mesh.attributes = { ...mesh.attributes, [name]: { ...held, values } };
}

function applySurface(settings, cache, base, mesh, frame, shown) {
  if (cache?.kind !== 'PAINT' || cache.frames[cache.start].wet.length !== mesh.verts.length) return mesh;
  const data = cache.frames[Math.max(cache.start, Math.min(cache.end, Math.round(frame)))];
  if (settings.surface === 'WEIGHT') {
    const name = settings.outputGroup || 'dp_weight';
    const w = Array.from(data.wet, (x) => Math.max(0, Math.min(1, x)));
    mesh.vgroups = [...(mesh.vgroups ?? []).filter((g) => g.name !== name), { name, w }];
    return mesh;
  }
  if (data.wave) {
    // A wave surface moves; it is not painted.
    const normals = vertexNormals(mesh);
    mesh.verts = mesh.verts.map((v, i) => v3.add(v, v3.mul(normals[i], data.wave[i])));
    return mesh;
  }
  if (shown) mesh.colors = mesh.verts.map((_, i) => [data.color[i * 3], data.color[i * 3 + 1], data.color[i * 3 + 2]]);
  paintAttribute(base, mesh, settings.outputA, (i) => [data.color[i * 3], data.color[i * 3 + 1], data.color[i * 3 + 2], 1]);
  paintAttribute(base, mesh, settings.outputB, (i) => [data.wet[i], data.wet[i], data.wet[i], 1]);
  const amount = settings.displace ?? 0;
  if (amount) {
    const normals = vertexNormals(mesh);
    mesh.verts = mesh.verts.map((v, i) => v3.add(v, v3.mul(normals[i], amount * data.wet[i])));
  }
  return mesh;
}

/** The whole image sequence of a canvas: the maps its settings ask for, as far as its surface has them. */
export function paintSequence(canvas, only = null) {
  return canvasSurfaces(canvas).flatMap((s, index) => (s.off || (only !== null && only !== index) ? [] : surfaceSequence(canvas, s, index)));
}
function surfaceSequence(canvas, s, surface) {
  const has = { paint: s.surface !== 'WAVE', wet: s.surface !== 'WAVE', displace: s.surface !== 'WAVE' && Boolean(s.displace), wave: s.surface === 'WAVE' };
  return Object.entries(PAINT_MAPS).filter(([key]) => has[key] && s.imageMaps?.[key] !== false).flatMap(([, map]) => dynamicPaintImages(canvas, { map, surface }));
}

const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };

/** A grey PNG of 16 bits a pixel, uncompressed: displacement needs more than 256 steps. */
export function encodeGreyPNG({ width, height, grey16 }) {
  const row = width * 2 + 1;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const g = grey16[y * width + x]; raw[y * row + 1 + x * 2] = g >> 8; raw[y * row + 2 + x * 2] = g & 255; }
  const z = [Uint8Array.of(0x78, 1)];
  for (let at = 0; at < raw.length; at += 65535) { const part = raw.subarray(at, at + 65535); const n = part.length; z.push(Uint8Array.of(at + n >= raw.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255), part); }
  let [s1, s2] = [1, 0];
  for (const x of raw) { s1 = (s1 + x) % 65521; s2 = (s2 + s1) % 65521; }
  z.push(Uint8Array.of(s2 >> 8, s2 & 255, s1 >> 8, s1 & 255));
  const join = (parts) => { const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const word = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  const chunk = (type, data) => { const body = join([new TextEncoder().encode(type), data]); return join([word(data.length), body, word(crc32(body))]); };
  return join([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', join([word(width), word(height), Uint8Array.of(16, 0, 0, 0, 0)])), chunk('IDAT', join(z)), chunk('IEND', new Uint8Array(0))]);
}
