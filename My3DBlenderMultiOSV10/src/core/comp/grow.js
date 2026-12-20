// Masks: drawn ones, and ones that grow, shrink and fade.
import { B, V, areaNode, clamp, greyPicture, isPicture, screen } from './kit.js';
import { VEC2 } from './transform.js';
import { smooth } from './smooth-edges.js';

export const FALLOFFS = {
  SMOOTH: (x) => 3 * x * x - 2 * x * x * x, SPHERE: (x) => Math.sqrt(Math.max(0, 2 * x - x * x)), ROOT: (x) => Math.sqrt(x), INVERSE_SQUARE: (x) => x * (2 - x), SHARP: (x) => x * x, LINEAR: (x) => x,
};
const values = (mask) => { const n = mask.width * mask.height; const out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = mask.data[i * 4]; return out; };
const picture = (list, w, h) => greyPicture(w, h, (x, y) => list[y * w + x]);
const better = (grow) => (grow ? (a, b) => a > b : (a, b) => a < b);

/** The largest (or smallest) within a square. */
function squared(mask, r, grow) {
  const { width: w, height: h } = mask;
  const wins = better(grow);
  const pass = (from, count, lines, step, next) => {
    const out = new Float32Array(from.length);
    const queue = new Int32Array(count);
    for (let l = 0; l < lines; l++) {
      const base = l * next;
      let [head, tail] = [0, 0];
      for (let i = 0; i < count + r; i++) {
        if (i < count) { const v = from[base + i * step]; while (tail > head && !wins(from[base + queue[tail - 1] * step], v)) tail--; queue[tail++] = i; }
        const at = i - r;
        if (at < 0) continue;
        while (queue[head] < at - r) head++;
        out[base + at * step] = from[base + queue[head] * step];
      }
    }
    return out;
  };
  return picture(pass(pass(values(mask), w, h, 1, w), h, w, w, 1), w, h);
}
/** The largest (or smallest) within a circle. */
export function reached(mask, r, grow) {
  const { width: w, height: h } = mask;
  const from = values(mask);
  const wins = better(grow);
  const spans = Array.from({ length: 2 * r + 1 }, (_, i) => Math.floor(Math.sqrt(r * r - (i - r) ** 2) + 1e-9));
  return greyPicture(w, h, (x, y) => {
    let best = from[y * w + x];
    for (let j = -r; j <= r; j++) { if (y + j < 0 || y + j >= h) continue; const s = spans[j + r]; const row = (y + j) * w; for (let i = Math.max(0, x - s); i <= Math.min(w - 1, x + s); i++) if (wins(from[row + i], best)) best = from[row + i]; }
    return best;
  });
}
/** Grown or shrunk with an edge that fades. */
export function feathered(mask, r, grow, falloff) {
  const { width: w, height: h } = mask;
  const fall = FALLOFFS[falloff] ?? FALLOFFS.SMOOTH;
  const soft = Float64Array.from({ length: r + 1 }, (_, i) => Math.exp(-0.5 * ((3 * i) / r) ** 2));
  const all = soft.reduce((a, x, i) => a + (i ? 2 * x : x), 0);
  const drop = Float64Array.from({ length: r + 1 }, (_, i) => fall(Math.max(0, (r - i) / r)));
  const pass = (from, count, lines, step, next) => {
    const out = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < count; i++) {
      const base = l * next;
      const own = grow ? from[base + i * step] : 1 - from[base + i * step];
      let [sum, best, at] = [0, own, 1];
      for (let k = -r; k <= r; k++) { const j = clamp(i + k, 0, count - 1); let v = from[base + j * step]; if (!grow) v = 1 - v; sum += v * soft[Math.abs(k)]; const f = drop[Math.abs(k)]; if (v * f > best) { best = v * f; at = f; } }
      const v = at * best + (1 - at) * (sum / all);
      out[base + i * step] = grow ? v : 1 - v;
    }
    return out;
  };
  return picture(pass(pass(values(mask), w, h, 1, w), h, w, w, 1), w, h);
}
/** Grown by a distance from where the mask is above a half, with `soft` pixels to fade in. */
function within(mask, size, soft) {
  const { width: w, height: h } = mask;
  const from = values(mask);
  const r = Math.abs(size) + Math.ceil(soft);
  return greyPicture(w, h, (x, y) => {
    const own = from[y * w + x] > 0.5;
    let near = Infinity;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const q = clamp(y + j, 0, h - 1) * w + clamp(x + i, 0, w - 1); if ((from[q] > 0.5) !== own) near = Math.min(near, i * i + j * j); }
    const far = Math.sqrt(near) * (own ? 1 : -1) + size;
    return far > 0 ? (far >= soft ? 1 : far / soft) : 0;
  });
}

const OPERATIONS = { ADD: (a, v, on) => (on ? Math.max(a, v) : a), SUBTRACT: (a, v, on) => (on ? clamp(a - v) : a), MULTIPLY: (a, v, on) => (on ? a * v : 0), NOT: (a, v, on) => (on ? (a > 0 ? 0 : v) : a) };
const shape = (bl, en, ko, inside) => ({
  en, ko, cat: 'Mask', kinds: ['COMPOSITOR'], bl, comp: 'AREA', outputs: [V('Mask')], props: { mask_type: 'ADD' }, options: { mask_type: Object.keys(OPERATIONS) },
  inputs: [V('Mask', 0, { min: 0, max: 1 }), V('Value', 1, { min: 0, max: 1 }), VEC2('Position', [0.5, 0.5, 0]), VEC2('Size', [0.2, 0.1, 0]), V('Rotation', 0, { angle: true })],
  run: (input, n, ctx) => {
    const [mask, value] = [input('Mask'), input('Value')];
    const [place, size, turn] = ['Position', 'Size', 'Rotation'].map((k, i) => { const x = input(k); return isPicture(x) ? [[0.5, 0.5, 0], [0.2, 0.1, 0], 0][i] : x; });
    const base = isPicture(mask) ? mask : isPicture(value) ? value : screen(ctx);
    const { width: w, height: h } = base;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const apply = OPERATIONS[n.values?.mask_type] ?? OPERATIONS.ADD;
    const at = (x, o) => (isPicture(x) ? x.data[o] : x);
    const out = greyPicture(w, h, (x, y, o) => {
      const [dx, dy] = [x / (w - 1 || 1) - place[0], (((h - 1 - y) / (h - 1 || 1) - place[1]) * h) / w];
      return apply(at(mask, o), at(value, o), inside(cos * dx + sin * dy, cos * dy - sin * dx, size[0] / 2, size[1] / 2));
    });
    if (base.place) out.place = base.place;
    return { Mask: out };
  },
});

/** From the edge of the outer shape (0) to that of the inner one (1), by how near each is. */
function betweenEdges(inner, outer, { near, keep }) {
  const { width: w, height: h } = inner;
  const [a, b] = [values(inner), values(outer)];
  const at = (x, y) => y * w + x;
  const sides = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
  const some = (x, y, test) => sides.some(([i, j]) => { const [p, q] = [x + i, y + j]; return p >= 0 && q >= 0 && p < w && q < h && test(at(p, q)); });
  const [rim, edge] = [[], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = at(x, y);
    const border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
    if (a[q] > 0) { if (some(x, y, (p) => !(a[p] > 0) && (!near || b[p] > 0))) rim.push([x, y]); } else if (b[q] > 0 && (some(x, y, (p) => !(b[p] > 0)) || (keep && border))) edge.push([x, y]);
  }
  const far = (list, x, y) => { let d = Infinity; for (const [i, j] of list) d = Math.min(d, (i - x) ** 2 + (j - y) ** 2); return Math.sqrt(d); };
  return greyPicture(w, h, (x, y) => { const q = at(x, y); if (a[q] > 0) return 1; if (!(b[q] > 0)) return 0; const [p, r] = [far(edge, x, y), far(rim, x, y)]; return p === Infinity ? 1 : r === Infinity ? 0 : p / (p + r); });
}

export function growNodes() {
  const node = (bl, en, ko, inputs, run, extra = {}) => areaNode(en, ko, 'Mask', inputs, [V('Mask')], run, { bl, ...extra });
  return {
    CMP_BOX_MASK: shape('CompositorNodeBoxMask', 'Box Mask', '상자 마스크', (x, y, a, b) => Math.abs(x) < a && Math.abs(y) < b),
    CMP_ELLIPSE_MASK: shape('CompositorNodeEllipseMask', 'Ellipse Mask', '타원 마스크', (x, y, a, b) => (x / a) ** 2 + (y / b) ** 2 < 1),
    CMP_DILATE: { ...node('CompositorNodeDilateErode', 'Dilate/Erode', '팽창/침식', [V('Mask'), V('Size', 0, { whole: true }), V('Falloff Size', 0)], (img, get, n) => {
      const size = Math.round(get('Size'));
      const [r, grow] = [Math.abs(size), size > 0];
      const mode = n.values?.mode ?? 'STEP';
      const soft = get('Falloff Size');
      if (!r && !(mode === 'THRESHOLD' && soft > 0)) return { Mask: img };
      if (mode === 'THRESHOLD') { const grown = within(img, size, soft); return { Mask: soft < 2 ? smooth(grown) : grown }; }
      return { Mask: mode === 'STEP' ? squared(img, r, grow) : mode === 'DISTANCE' ? reached(img, r, grow) : feathered(img, r, grow, n.values?.falloff) };
    }, { props: { mode: 'STEP', falloff: 'SMOOTH' }, options: { mode: ['STEP', 'THRESHOLD', 'DISTANCE', 'FEATHER'], falloff: Object.keys(FALLOFFS) }, shows: (n, key) => key !== 'falloff' || n.values?.mode === 'FEATHER', sockets: (n, all) => ({ inputs: n.values?.mode === 'THRESHOLD' ? all.inputs : all.inputs.slice(0, 2), outputs: all.outputs }) }), cat: 'Filter' },
    CMP_DOUBLE_EDGE: node('CompositorNodeDoubleEdgeMask', 'Double Edge Mask', '이중 가장자리 마스크', [V('Inner Mask', 0.8), V('Outer Mask', 0.8)], (img, get, n) => ({ Mask: betweenEdges(img, get.picture('Outer Mask') ?? greyPicture(img.width, img.height, () => get('Outer Mask')), { near: n.values?.inner_mode === 'ADJACENT_ONLY', keep: n.values?.edge_mode === 'KEEP_IN' }) }),
      { props: { inner_mode: 'ALL', edge_mode: 'BLEED_OUT' }, options: { inner_mode: ['ALL', 'ADJACENT_ONLY'], edge_mode: ['BLEED_OUT', 'KEEP_IN'] } }),
    CMP_ID_MASK: { ...areaNode('ID Mask', 'ID 마스크', 'Mask', [V('ID value', 1), V('Index', 0, { whole: true }), B('Anti-Alias')], [V('Alpha')], (img, get) => {
      const id = Math.round(get('Index'));
      const mask = greyPicture(img.width, img.height, (x, y, o) => Number(Math.round(img.data[o]) === id));
      return { Alpha: get('Anti-Alias') > 0.5 ? smooth(mask) : mask };
    }, { bl: 'CompositorNodeIDMask', flat: (v, get) => ({ Alpha: Number(Math.round(v) === Math.round(get('Index'))) }) }) },
  };
}
