// Things that glow as lights of the path tracer: a list of their triangles, each drawn as often as its size times its brightness, with the chance per solid
// angle that a way to one is picked. Rays that bounce find the same light; rays.js shareOf weighs the two.
import { evalShader } from './nodes.js';
import { everyNode, pointContext } from './shadepoint.js';
import { now, setMoment, settle } from './shutter.js';

/** A material's `emissionSampling`: whether what glows is looked for, and on which of its sides. */
export const GLOW_SAMPLING = [['AUTO', 'Auto', '자동'], ['NONE', 'None', '없음'], ['FRONT', 'Front', '앞면'], ['BACK', 'Back', '뒷면'], ['FRONT_BACK', 'Front and Back', '앞뒤']];
const SIDES = { NONE: 0, FRONT: 1, BACK: 2, FRONT_BACK: 3 };
/** Auto leaves what is dimmer than this to the rays that bounce. */
const DIM = 0.5;
// How many triangles of one material are looked at, at most; one that is dark at the first few of them is taken as dark. Either way nothing is lost: what
// is not on the list, or on it with too small a share, is found by the rays that bounce, in full.
const LOOKS = 256;
const FIRST = 24;

/** Whether a tree's light depends on the ray that meets it. */
export const asksRay = (graph) => [...everyNode(graph)].some((n) => n.type === 'LIGHT_PATH' || (n.type === 'SCRIPT_OSL' && JSON.stringify(n.values ?? {}).includes('raytype')));
const asksLight = (graph) => [...everyNode(graph)].some((n) => n.type === 'SHADER_TO_RGB');

/** A triangle as it stands: two corners' ways from the first, its normal on its front, its size. */
export function facing(scene, tri) {
  const { positions: p, normals } = scene;
  const o = tri * 9;
  const a = [p[o + 3] - p[o], p[o + 4] - p[o + 1], p[o + 5] - p[o + 2]];
  const b = [p[o + 6] - p[o], p[o + 7] - p[o + 1], p[o + 8] - p[o + 2]];
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const size = Math.hypot(...n);
  const k = size > 0 ? (n[0] * normals[o] + n[1] * normals[o + 1] + n[2] * normals[o + 2] < 0 ? -1 : 1) / size : 0;
  return { a, b, n: n.map((x) => x * k), area: size / 2 };
}
/** What a material gives off by a tree or its plain numbers, as a share of what there is to see. */
export const glowOf = (s) => (s?.emission ?? [0, 0, 0]).map((x) => x * (s.weight ?? 1) * (s.glowing ? 1 : Math.max(0, Math.min(1, s.alpha ?? 1))));

/** How bright one triangle is, looked at straight from its front and, for trees, at a few places. */
function brightness(scene, bvh, material, tri, sides) {
  if (!material.nodes) return Math.max(...glowOf(material));
  const [o, { n }] = [tri * 9, facing(scene, tri)];
  let sum = 0;
  const places = [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2]];
  for (const [u, v] of places) {
    const w = 1 - u - v;
    const p = [0, 1, 2].map((k) => scene.positions[o + k] * w + scene.positions[o + 3 + k] * u + scene.positions[o + 6 + k] * v);
    const q = tri * 6;
    const uv = [0, 1].map((k) => scene.uvs[q + k] * w + scene.uvs[q + 2 + k] * u + scene.uvs[q + 4 + k] * v);
    const front = sides !== SIDES.BACK;
    const ctx = pointContext(scene, bvh, { tri, u, v }, { p, n: front ? n : n.map((x) => -x), uv, rd: n.map((x) => (front ? -x : x)), length: 1, depth: 1, ray: { kind: 'DIFFUSE', singular: false, diffuse: 1, glossy: 0, transparent: 0, transmission: 0 }, entering: front });
    sum += Math.max(0, ...glowOf(evalShader(material.nodes, ctx)).map((x) => (Number.isFinite(x) ? x : 0)));
  }
  return sum / places.length;
}

const LISTS = new WeakMap();
/**
 * The list of a scene: { tris (by number), total (what comes before each, then all), share (of each), at (triangle → place, −1), sides and asks (per material) },
 * or null when nothing glows that is to be looked for.
 */
export function glowLights(scene, bvh) {
  if (LISTS.has(scene)) return LISTS.get(scene);
  let out = null;
  const { materials, triMat } = scene;
  const sides = materials.map((m) => ((m.nodes ? !asksLight(m.nodes) : m.emission?.some((x) => x > 0)) ? SIDES[m.sampling] ?? SIDES.FRONT_BACK : 0));
  if (sides.some(Boolean)) {
    const count = new Array(materials.length).fill(0);
    for (const m of triMat) count[m]++;
    const tris = [];
    const power = [];
    const bright = materials.map(() => ({ sum: 0, area: 0, most: 0, level: 0 }));
    // What moves is taken as it stands in the middle of the time the shutter is open.
    const [moves, before] = [scene.shutter?.row, now];
    if (moves) setMoment(0.5);
    const each = (fn) => { const seen = new Array(materials.length).fill(0); for (let t = 0; t < triMat.length; t++) { const m = triMat[t]; if (!sides[m]) continue; if (moves) settle(scene, t); fn(t, m, seen[m]++); } };
    const looked = new Map();
    each((t, m, i) => {
      const stride = Math.max(1, Math.ceil(count[m] / (materials[m].nodes ? LOOKS : 1)));
      if (i % stride) return;
      const { area } = facing(scene, t);
      const x = brightness(scene, bvh, materials[m], t, sides[m]);
      looked.set(t, x);
      const b = bright[m];
      b.sum += x * area; b.area += area; b.most = Math.max(b.most, x); b.looks = (b.looks ?? 0) + 1;
      if (b.looks === FIRST && !(b.most > 0) && materials[m].nodes) sides[m] = 0;
    });
    bright.forEach((b, m) => { b.level = b.area > 0 ? b.sum / b.area : 0; if ((materials[m].sampling ?? 'AUTO') === 'AUTO' && !(b.most > DIM)) sides[m] = 0; });
    each((t, m) => {
      const { area } = facing(scene, t);
      // What lies between the looks may be brighter than they say.
      const x = area * (materials[m].nodes && looked.has(t) ? 0.75 * looked.get(t) + 0.25 * bright[m].level : bright[m].level);
      if (x > 0 && Number.isFinite(x)) { tris.push(t); power.push(x); }
    });
    if (moves) setMoment(before);
    const all = power.reduce((s, x) => s + x, 0);
    if (all > 0) {
      const total = new Float64Array(tris.length + 1);
      const share = Float32Array.from(power, (x) => x / all);
      power.forEach((x, i) => { total[i + 1] = total[i] + x / all; });
      total[tris.length] = 1;
      const at = new Int32Array(triMat.length).fill(-1);
      tris.forEach((t, i) => { at[t] = i; });
      out = { tris: Int32Array.from(tris), total, share, at, sides, asks: materials.map((m) => Boolean(m.nodes && asksRay(m.nodes))) };
    }
  }
  LISTS.set(scene, out);
  return out;
}

/** How often a way from a place is picked because of this triangle, `t` along it: per solid angle, among the glowing ones alone. */
export function glowChance(scene, list, tri, rd, t) {
  const i = list.at[tri];
  if (i < 0) return 0;
  const { n, area } = facing(scene, tri);
  const cos = -(n[0] * rd[0] + n[1] * rd[1] + n[2] * rd[2]);
  if (!(Math.abs(cos) > 1e-6) || !(list.sides[scene.triMat[tri]] & (cos > 0 ? 1 : 2))) return 0;
  return (list.share[i] * t * t) / (Math.abs(cos) * area);
}

/** A place on one of them drawn for a point: { tri, u, v, toLight, dist, pdf }, or null when that side is not looked for. */
export function drawGlow(scene, list, pos, random) {
  const r = random();
  let [lo, hi] = [0, list.tris.length - 1];
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (list.total[m] <= r) lo = m; else hi = m - 1; }
  const tri = list.tris[lo];
  const s = Math.sqrt(random());
  const u = s * random();
  const v = s - u;
  if (scene.shutter?.row) settle(scene, tri);
  const { a, b } = facing(scene, tri);
  const o = tri * 9;
  const d = [0, 1, 2].map((k) => scene.positions[o + k] + a[k] * u + b[k] * v - pos[k]);
  const dist = Math.hypot(...d);
  if (!(dist > 1e-6)) return null;
  const toLight = d.map((x) => x / dist);
  const pdf = glowChance(scene, list, tri, toLight, dist);
  return pdf > 0 ? { tri, u, v, toLight, dist, pdf } : null;
}
