// A scene of the path tracer as numbers for the graphics card: triangles and their BVH, lights, objects, media and pictures laid out in textures
// as gpushaders.js, gpulight.js and gpunodeparts.js read them.
import { evalWorld } from '../core/nodes.js';
import { SHEEN } from '../core/sheendata.js';
import { asksRay } from '../core/glowlights.js';
import { cameraRows, everyNode } from '../core/shadepoint.js';
import { skyFor } from '../core/sky.js';
import { pickExtras } from '../core/surface.js';
import { GpuUnsupported, breathe } from './gpudevice.js';
import { SKY_SIZE, VOLUME_TEXELS, phaseRows } from './gpulight.js';
import { INFO_TEXELS, LAYER_TEXELS } from './gpunodeparts.js';
export { packSceneForGPU } from './gpupack.js';
import { SURFACE_FIELDS } from './gpusurface.js';
import { t } from './i18n.js';

const PICTURE_ROW = 4096;

/** Descriptions of a camera on its way. */
export const cameraRowsAt = (cameras) => cameras.flatMap((c) => [...c.position, c.tanHalf ?? 0, ...c.right, c.shift?.[0] ?? 0, ...c.up, c.shift?.[1] ?? 0, ...c.forward, 0]);

/** Tables one after the other in one list of texels. */
export class DataList {
  constructor() { this.parts = []; this.length = 0; this.add([0, 0, 0, 0]); }

  /** Adds numbers (made up to whole texels); returns the index of their first texel, never zero. */
  add(values) { const at = this.length; this.parts.push([at, values]); this.length += Math.ceil(values.length / 4); return at; }

  build() {
    // Beyond this a float does not hold every index.
    if (this.length > 2 ** 24) throw new GpuUnsupported(t('The scene is too large for this graphics card.', '장면이 이 그래픽 카드에 너무 큽니다.'));
    const out = new Float32Array(this.length * 4);
    for (const [at, values] of this.parts) out.set(values, at * 4);
    return out;
  }
}

/** Every grid in one 3D texture: density in red, flame in green; where each begins. Grids stand side by side in columns of `limit`. */
export function packVolumes(volumes, limit = 2048) {
  const places = [];
  let [x, z, wide, width, height, depth] = [0, 0, 0, 1, 1, 1];
  for (const v of volumes) {
    const [nx, ny, nz] = v.n;
    if (z + nz > limit) { x += wide; z = 0; wide = 0; }
    places.push([x, 0, z]);
    wide = Math.max(wide, nx);
    width = Math.max(width, x + nx); height = Math.max(height, ny); depth = Math.max(depth, z + nz);
    z += nz;
  }
  if (Math.max(width, height, depth) > limit) throw new GpuUnsupported(t('The volumes are too large for this graphics card.', '볼륨이 이 그래픽 카드에 너무 큽니다.'));
  // Grids are 0…255; one that holds fractions keeps them.
  const whole = (a) => !a || a instanceof Uint8Array || a instanceof Uint8ClampedArray || a.every((v) => v === Math.round(v) && v >= 0 && v <= 255);
  const bytes = volumes.every((v) => whole(v.density) && whole(v.flame));
  const data = bytes ? new Uint8Array(width * height * depth * 4) : new Float32Array(width * height * depth * 4);
  const scale = bytes ? 1 : 1 / 255;
  volumes.forEach((v, i) => {
    const [nx, ny, nz] = v.n;
    const [ox, , oz] = places[i];
    for (let c = 0, k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let a = 0; a < nx; a++, c++) {
      const to = (((oz + k) * height + j) * width + ox + a) * 4;
      data[to] = v.density[c] * scale;
      data[to + 1] = v.flame ? v.flame[c] * scale : 0;
    }
  });
  return { width, height, depth, data, places, format: bytes ? 'rgba8' : 'f' };
}

/** Pictures end to end in layers of a texture, read pixel by pixel as the CPU side does: no picture is resized. `rgba` bytes, or `data` floats. */
export function packPictures(pictures, Store = Uint8Array) {
  const most = Math.max(PICTURE_ROW * PICTURE_ROW, ...pictures.map((p) => p.width * p.height));
  let [layers, at] = [1, 0];
  const places = pictures.map((p) => {
    const size = p.width * p.height;
    if (at + size > most) { layers++; at = 0; }
    const place = [layers - 1, at, p.width, p.height];
    at += size;
    return place;
  });
  const used = layers > 1 ? most : Math.max(1, at);
  const width = Math.min(PICTURE_ROW, used);
  const height = Math.ceil(used / width);
  const data = new Store(width * height * layers * 4);
  pictures.forEach((p, i) => data.set((Store === Float32Array ? p.data : p.rgba).subarray(0, p.width * p.height * 4), (places[i][0] * width * height + places[i][1]) * 4));
  return { width, height, layers, data, places };
}

/** A material without a tree: the numbers of the fields in use, one after the other. */
export const plainRow = (m, fields) => {
  const extras = pickExtras(m);
  return fields.filter((k) => k !== 'normal').flatMap((k) => { const x = extras[k] ?? m[k] ?? SURFACE_FIELDS[k]; return Array.isArray(x) ? [...x] : [Number(x)]; });
};

export const placeRow = (p, own = -1) => [...p.location, p.index, ...p.color, p.alpha, p.random, p.min ? 1 : 0, own + 1, 0, ...p.matrix, ...p.inverse, ...(p.min ?? [0, 0, 0]), 0, ...(p.max ?? [0, 0, 0]), 0];
export function infoRow(info) {
  const out = new Array(INFO_TEXELS * 4).fill(0);
  if (info?.hair) { const h = info.hair; [1, h.intercept, h.length, h.thickness, ...h.tangent, h.random].forEach((x, i) => { out[i] = x; }); }
  if (info?.particle) { const p = info.particle; [2, p.index, p.age, p.lifetime, ...p.location, p.size, ...p.velocity, p.random, ...p.angular, 0].forEach((x, i) => { out[i] = x; }); }
  return out;
}

/** Named values at the corners of every triangle, layer after layer. */
export function layerRows(scene, order) {
  const layers = Object.values(scene.layers ?? {});
  const out = new Float32Array(layers.length * order.length * LAYER_TEXELS * 4);
  layers.forEach(({ size, data, has }, l) => {
    for (let i = 0; i < order.length; i++) {
      const at = (l * order.length + i) * LAYER_TEXELS * 4;
      const s = order[i] * 3;
      for (let k = 0; k < 3; k++) for (let c = 0; c < 4; c++) out[at + k * 4 + c] = c < size ? data[(s + k) * size + c] : c === 3 ? 1 : 0;
      out[at + 12] = has[s];
    }
  });
  return out;
}

/** How the cells of a medium move: their number and the shutter's offset, their box, the way into it, then how far each goes. */
function blurRows(b, moves = 0) {
  const { min, max } = b.box ?? b;
  const out = new Float32Array((6 + b.n[0] * b.n[1] * b.n[2]) * 4);
  out.set([...b.n, b.offset, ...min, b.inverse ? 1 : 0, ...max, moves, ...(b.inverse ?? [])]);
  for (let c = 0; c * 3 < b.field.length; c++) out.set(b.field.subarray(c * 3, c * 3 + 3), (6 + c) * 4);
  return out;
}
/** Every medium: its record, with its grid or cells placed. Returns { rows, grids } and adds cells and scattering tables to the list. */
export function packMedia(scene, list, max3D) {
  const media = [...(scene.volumes ?? []), ...(scene.worldVolume ? [scene.worldVolume] : [])];
  const gridded = media.filter((v) => !v.everywhere && !v.medium);
  const grids = gridded.length ? packVolumes(gridded, max3D) : null;
  const phases = new Map();
  const phase = (p) => { if (!p) return 0; const key = JSON.stringify(p); if (!phases.has(key)) phases.set(key, list.add(phaseRows(p))); return phases.get(key); };
  const moves = new Map((scene.shutter?.volumes ?? []).map((m) => [scene.volumes[m.index], { way: list.add(m.inverse), blur: m.blur ? list.add(m.blur) : 0 }]));
  const rows = media.flatMap((v) => {
    const own = moves.get(v);
    const row = new Array(VOLUME_TEXELS * 4).fill(0);
    const put = (texel, ...values) => values.forEach((x, i) => { row[texel * 4 + i] = x; });
    const still = [0, 0, 0];
    put(0, ...(v.everywhere ? still : (v.box ?? v).min), v.sigma);
    put(1, ...(v.everywhere ? still : (v.box ?? v).max), v.everywhere ? (v.cell ? 2 : 3) : v.medium ? 1 : 0);
    put(4, ...(v.albedo ?? still), v.cell ? v.cell[9] : v.anisotropy ?? 0);
    put(5, ...(v.emission ?? still), v.inverse || own ? 1 : 0);
    put(6, ...(v.flameColor ?? still), phase(v.phase));
    if (v.cell) { put(7, ...v.cell.slice(0, 3)); put(8, ...v.cell.slice(3, 6)); put(9, ...v.cell.slice(6, 9)); }
    if (v.inverse) put(10, ...v.inverse);
    if (v.everywhere) return row;
    put(7, v.blur ? list.add(blurRows(v.blur, own?.blur)) : 0, own?.way ?? 0, v.rays ?? 63, v.object ?? -1);
    put(2, ...v.n, (v.absorb ? 1 : 0) + (v.flame ? 2 : 0));
    if (v.medium) {
      const cells = v.medium.length / 10;
      const out = new Float32Array(cells * 12);
      for (let c = 0; c < cells; c++) { const m = v.medium.subarray(c * 10, c * 10 + 10); out.set([m[0], m[1], m[2], m[9], m[3], m[4], m[5], 0, m[6], m[7], m[8], 0], c * 12); }
      put(3, list.add(out), 0, 0);
    } else put(3, ...grids.places[gridded.indexOf(v)]);
    return row;
  });
  return { rows, grids };
}

/** The microfibre sheen's table as texels (its two shape numbers and its share). */
export const sheenRows = () => Array.from({ length: 1024 }, (_, i) => [SHEEN[i], SHEEN[1024 + i], SHEEN[2048 + i], 0]).flat();

/** The world's light in a direction, as the CPU engine's worldColor. */
export function worldColour(scene, dir, ray = null, depth = 0, noSun = false) {
  const w = scene.world;
  if (w.nodes) {
    const cam = cameraRows(scene.camera);
    const c = evalWorld(w.nodes, { normal: dir, images: scene.images, depth, ray, noSun, camera: cam.to, cameraBack: cam.from, sceneProps: scene.props });
    if (c) return c;
  }
  return w.color.map((c) => c * w.strength);
}

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
/**
 * Where a world's light comes from when some of it comes from small bright places, as the CPU engine's skyLight: the sun of a sky as a light of its
 * own, `table`, texels of (share of all before this cell, share of this cell), and the scene's portals; `asks`: whether its tree asks the ray.
 * Null for even worlds without portals.
 */
export async function skyLight(scene, cancelled = () => false) {
  const nodes = [...everyNode(scene.world?.nodes)];
  const found = nodes.some((n) => ['TEX_ENVIRONMENT', 'TEX_IMAGE', 'TEX_SKY'].includes(n.type)) ? await brightPlaces(scene, nodes, cancelled) : null;
  if (cancelled()) return null;
  const portals = scene.portals && !(scene.world?.strength === 0 && !nodes.length) ? scene.portals : null;
  if (!found && !portals) return null;
  return { sun: null, table: null, ...found, portals, asks: Boolean(scene.world?.nodes && asksRay(scene.world.nodes)) };
}
async function brightPlaces(scene, nodes, cancelled) {
  const DIFFUSE = { kind: 'DIFFUSE' };
  let sun = null;
  for (const n of nodes) {
    const v = n.values ?? {};
    if (n.type !== 'TEX_SKY' || v.sky_type !== 'NISHITA' || v.sun_disc === false || sun) continue;
    const s = skyFor(v).sun;
    if (s.up + s.half <= 0) continue;
    const without = worldColour(scene, s.sun, DIFFUSE, 1, true);
    const glow = worldColour(scene, s.sun, DIFFUSE, 1).map((x, k) => Math.max(0, x - without[k]));
    if (lum(glow) > 0) sun = { color: glow, energy: 0.8 * 2 * Math.PI * (1 - Math.cos(s.half)), radius: s.half, direction: s.sun.map((x) => -x), group: scene.world.group ?? -1 };
  }
  const [W, H] = SKY_SIZE;
  const weight = new Float64Array(W * H);
  let [sum, most, paused] = [0, 0, performance.now()];
  for (let j = 0; j < H; j++) {
    const area = Math.sin(((j + 0.5) / H) * Math.PI);
    for (let i = 0; i < W; i++) {
      let l = 0;
      for (const [x, y] of [[0.25, 0.3], [0.75, 0.5], [0.4, 0.8]]) { const [a, b] = [((i + x) / W) * 2 * Math.PI, ((j + y) / H) * Math.PI]; l += lum(worldColour(scene, [Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a), Math.cos(b)], DIFFUSE, 1, Boolean(sun))) / 3; }
      weight[j * W + i] = Math.max(0, l) * area;
      sum += weight[j * W + i];
      most = Math.max(most, l);
    }
    if (performance.now() - paused > 12) { await breathe(); if (cancelled()) return null; paused = performance.now(); }
  }
  const even = W * H * (2 / Math.PI);
  let table = null;
  if (sum > 0 && most > (sum / even) * 4) {
    table = new Float32Array((W * H + 1) * 4);
    let total = 0;
    for (let c = 0; c < W * H; c++) { const w = (0.95 * weight[c]) / sum + (0.05 * Math.sin(((Math.floor(c / W) + 0.5) / H) * Math.PI)) / even; table[c * 4] = total; table[c * 4 + 1] = w; total += w; }
    table[W * H * 4] = total;
  }
  return sun || table ? { sun, table } : null;
}
