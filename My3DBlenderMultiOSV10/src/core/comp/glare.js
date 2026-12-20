// Light that spills from what is bright: rings of glow, streaks, stars, fog and the ghosts a lens throws back.
import { spreadBy } from './spread.js';
import { B, C, P, V, areaNode, blank, clamp, four, make, sampler } from './kit.js';
import { separable } from './blur.js';

const STEPS = { HIGH: 1, MEDIUM: 2, LOW: 4 };

/** What of a picture is brighter than the threshold, at a size the quality sets. */
function brightParts(img, { threshold, knee, most }, step) {
  const out = blank(Math.max(1, Math.floor(img.width / step)), Math.max(1, Math.floor(img.height / step)));
  const read = sampler(img, 'BILINEAR', null, true);
  const t = new Float64Array(4);
  for (let y = 0, o = 0; y < out.height; y++) for (let x = 0; x < out.width; x++, o += 4) {
    read(((x + 0.5) / out.width) * img.width, ((y + 0.5) / out.height) * img.height, t, 0);
    const value = Math.max(t[0], t[1], t[2]);
    const over = value - threshold;
    const soft = knee > 0 && over < knee ? (over <= -knee ? 0 : (over + knee) ** 2 / (4 * knee)) : Math.max(0, over);
    const k = value > 0 ? Math.min(soft, most) / value : 0;
    for (let c = 0; c < 3; c++) out.data[o + c] = Math.max(0, t[c]) * k;
    out.data[o + 3] = 1;
  }
  return out;
}
const resized = (img, width, height, hold = true) => {
  if (img.width === width && img.height === height) return img;
  const read = sampler(img, 'BILINEAR', null, hold);
  const out = blank(width, height);
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) read(((x + 0.5) / width) * img.width, ((y + 0.5) / height) * img.height, out.data, o);
  return out;
};
const plus = (into, img, k = 1) => { for (let i = 0; i < into.data.length; i++) into.data[i] += img.data[i] * k; return into; };

// ─────────────── bloom: halved again and again, then spread back out on the way up

function halved(img, first) {
  const out = blank(Math.ceil(img.width / 2), Math.ceil(img.height / 2));
  const read = sampler(img, 'BILINEAR', null, true);
  const t = Array.from({ length: 13 }, () => new Float64Array(4));
  const spots = [[0, 0], [-1, 1], [1, 1], [-1, -1], [1, -1], [-2, 0], [2, 0], [0, 2], [0, -2], [-2, 2], [2, 2], [-2, -2], [2, -2]];
  const groups = [[[1, 2, 3, 4], 0.5], [[9, 7, 5, 0], 0.125], [[7, 10, 0, 6], 0.125], [[5, 0, 11, 8], 0.125], [[0, 6, 8, 12], 0.125]];
  for (let y = 0, o = 0; y < out.height; y++) for (let x = 0; x < out.width; x++, o += 4) {
    const [u, v] = [((x + 0.5) / out.width) * img.width, ((y + 0.5) / out.height) * img.height];
    spots.forEach(([i, j], k) => read(u + i, v + j, t[k], 0));
    // The first time, what is very bright counts for less, so that single pixels do not flicker.
    for (const [ids, share] of groups) {
      let [r, g, b, a, all] = [0, 0, 0, 0, 0];
      for (const i of ids) { const p = t[i]; const k = first ? 1 / (1 + Math.max(p[0], p[1], p[2])) : 1; r += p[0] * k; g += p[1] * k; b += p[2] * k; a += p[3] * k; all += k; }
      const s = share / all;
      out.data[o] += r * s; out.data[o + 1] += g * s; out.data[o + 2] += b * s; out.data[o + 3] += a * s;
    }
  }
  return out;
}
function spreadInto(into, small) {
  const read = sampler(small, 'BILINEAR', null, true);
  const t = new Float64Array(4);
  for (let y = 0, o = 0; y < into.height; y++) for (let x = 0; x < into.width; x++, o += 4) {
    const [u, v] = [((x + 0.5) / into.width) * small.width, ((y + 0.5) / into.height) * small.height];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { read(u + i / 2, v + j / 2, t, 0); const k = ((2 - Math.abs(i)) * (2 - Math.abs(j))) / 16; for (let c = 0; c < 4; c++) into.data[o + c] += t[c] * k; }
  }
}
function bloom(img, size) {
  const count = Math.max(1, Math.floor(Math.log2(Math.min(img.width, img.height) * size)));
  const chain = [make(img, (d) => d.set(img.data))];
  for (let i = 1; i < count; i++) chain.push(halved(chain[i - 1], i === 1));
  for (let i = count - 1; i > 0; i--) spreadInto(chain[i - 1], chain[i]);
  return make(img, (d) => { const s = chain[0].data; for (let i = 0; i < d.length; i++) d[i] = s[i] / count; });
}

// ─────────────── streaks

function streaks(img, { count, turn, iterations, fade, tint }) {
  const { width: w, height: h } = img;
  const all = blank(w, h);
  const t = new Float64Array(4);
  for (let s = 0; s < count; s++) {
    const angle = turn + (2 * Math.PI * s) / count;
    const [vx, vy] = [Math.cos(angle), Math.sin(angle)];
    let from = img;
    for (let n = 0; n < iterations; n++) {
      const far = 4 ** n;
      const k = fade ** far;
      const less = 1 - tint ** (n + 1);
      const read = sampler(from, 'BILINEAR');
      const shades = [[1, less, less], [less, less, 1], [less, 1, less]];
      from = make(from, (d) => {
        const src = from.data;
        for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
          let [r, g, b] = [src[o], src[o + 1], src[o + 2]];
          for (let i = 1, f = k; i < 4; i++, f *= k) { read(x + 0.5 + vx * far * i, y + 0.5 - vy * far * i, t, 0); const m = shades[i - 1]; r += t[0] * m[0] * f; g += t[1] * m[1] * f; b += t[2] * m[2] * f; }
          d[o] = r / 2; d[o + 1] = g / 2; d[o + 2] = b / 2; d[o + 3] = 1;
        }
      });
    }
    plus(all, from, 1 / (6 - iterations));
  }
  return all;
}

// ─────────────── a plain star of four rays

function star(img, { iterations, fade, diagonal }) {
  const { width: w, height: h } = img;
  const ray = (dx, dy) => {
    const p = make(img, (d) => d.set(img.data));
    const d = p.data;
    const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : (y * w + x) * 4);
    for (let i = 1; i < iterations; i++) for (const way of [1, -1]) for (let q = way > 0 ? 0 : w * h - 1; q >= 0 && q < w * h; q += way) {
      const [x, y] = [q % w, h - 1 - Math.floor(q / w)];
      const [o, a, b] = [(y * w + x) * 4, at(x - dx * i, y - dy * i), at(x + dx * i, y + dy * i)];
      for (let c = 0; c < 3; c++) d[o + c] = d[o + c] * (1 - fade) + ((a < 0 ? 0 : d[a + c]) + (b < 0 ? 0 : d[b + c])) * (fade / 2);
    }
    return p;
  };
  const [a, b] = diagonal ? [ray(1, 1), ray(1, -1)] : [ray(1, 0), ray(0, 1)];
  return plus(a, b);
}

// ─────────────── ghosts

function ghosts(img, { iterations, tint, step }) {
  const { width: w, height: h } = img;
  const [near, far] = [separable(img, 16 / step, 16 / step), separable(img, 32 / step, 32 / step)];
  const mask = (u, v) => Math.max(0, 1 - Math.hypot(2 * u - 1, 2 * v - 1));
  const t = new Float64Array(4);
  const pass = (list) => make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) for (const [read, scale, colour] of list) {
      const [u, v] = [((x + 0.5) / w - 0.5) * scale + 0.5, ((y + 0.5) / h - 0.5) * scale + 0.5];
      const m = mask(u, v);
      if (!m) continue;
      read(u * w, v * h, t, 0);
      for (let c = 0; c < 3; c++) d[o + c] += t[c] * m * colour[c];
    }
  });
  const [a, b] = [sampler(near, 'BILINEAR'), sampler(far, 'BILINEAR')];
  const base = pass([[a, 2.13, [1, 1, 1]], [b, -0.97, [1, 1, 1]]]);
  const less = 1 - tint;
  const shades = [[1, 1, 1], [1, less, less], [less, less, 1], [less, 1, less]].map((s) => s.map((x) => x / 4));
  let [from, all] = [base, null];
  for (let n = 1; n < iterations; n++) { const read = sampler(from, 'BILINEAR'); const list = []; for (let p = 0; p < 4; p++) { const i = n * 4 + p; const s = 2.1 * (1 - (i + (iterations & 1 ? 0.5 : 0)) / (iterations * 4)); list.push([read, i & 1 ? -0.99 / s : s, shades[p]]); } const made = pass(list); all = all ? plus(all, made) : made; from = all; }
  return all;
}

// ─────────────── fog glow

function fog(img, size) {
  const reach = Math.floor(Math.trunc(Math.max(img.width, img.height) * size) / 2);
  if (reach < 1) return img;
  const bell = Float64Array.from({ length: reach + 1 }, (_, i) => Math.cos((Math.PI * i) / reach / 2) ** 2);
  const steep = (2 * reach + 1) / 4 / reach ** 2;
  return make(img, (d) => { spreadBy(img, reach, (x, y) => Math.exp(-9 * ((x * x + y * y) * steep) ** 0.125) * bell[x] * bell[y], d); for (let o = 3; o < d.length; o += 4) d[o] = 1; });
}

export const GLARES = { BLOOM: (img, v) => bloom(img, v.size), GHOSTS: ghosts, STREAKS: streaks, FOG_GLOW: (img, v) => fog(img, v.size), SIMPLE_STAR: star };
/** What only some kinds of glare have. */
const OWN = { BLOOM: ['Size'], FOG_GLOW: ['Size'], STREAKS: ['Streaks', 'Streaks Angle', 'Iterations', 'Fade', 'Color Modulation'], GHOSTS: ['Iterations', 'Color Modulation'], SIMPLE_STAR: ['Iterations', 'Fade', 'Diagonal Star'] };
export function glareNodes({ rgbToHsv, hsvToRgb }) {
  return {
    CMP_GLARE: areaNode('Glare', '글레어', 'Filter', [
      P('Image'), V('Highlights Threshold', 1, { min: 0 }), V('Highlights Smoothness', 0.1, { min: 0, max: 1 }), B('Clamp Highlights'), V('Maximum Highlights', 10, { min: 0 }), V('Strength', 1, { min: 0, max: 1 }), V('Saturation', 1, { min: 0, max: 1 }), C('Tint', [1, 1, 1, 1]),
      V('Size', 0.5, { min: 0, max: 1 }), V('Streaks', 4, { whole: true }), V('Streaks Angle', 0, { angle: true }), V('Iterations', 3, { whole: true }), V('Fade', 0.9, { min: 0, max: 1 }), V('Color Modulation', 0.25, { min: 0, max: 1 }), B('Diagonal Star', 1),
    ], [P('Image'), P('Glare'), P('Highlights')], (img, get, n) => {
      const type = n.values?.glare_type ?? 'STREAKS';
      const step = STEPS[n.values?.quality ?? 'MEDIUM'] ?? 2;
      const bright = brightParts(img, { threshold: Math.max(0, get('Highlights Threshold')), knee: Math.min(clamp(get('Highlights Smoothness')), Math.max(0, get('Highlights Threshold'))), most: get('Clamp Highlights') > 0.5 ? Math.max(0, get('Maximum Highlights')) : Infinity }, step);
      const glow = GLARES[type](bright, { step, size: clamp(get('Size')), count: clamp(Math.round(get('Streaks')), 1, 16), turn: get('Streaks Angle'), iterations: clamp(Math.round(get('Iterations')), 2, 5), fade: clamp(get('Fade'), 0.75, 1), tint: clamp(get('Color Modulation')), diagonal: get('Diagonal Star') > 0.5 });
      const [k, vivid, tint] = [Math.max(0, get('Strength')), Math.max(0, get('Saturation')), four(get('Tint'))];
      const full = resized(glow, img.width, img.height);
      const glare = make(img, (d) => {
        for (let o = 0; o < d.length; o += 4) {
          const q = rgbToHsv([full.data[o], full.data[o + 1], full.data[o + 2]]);
          const p = hsvToRgb([q[0], clamp(q[1] * vivid), q[2]]);
          for (let c = 0; c < 3; c++) d[o + c] = p[c] * tint[c] * k;
          d[o + 3] = 1;
        }
      });
      return { Image: make(img, (d) => { for (let o = 0; o < d.length; o += 4) { for (let c = 0; c < 3; c++) d[o + c] = img.data[o + c] + glare.data[o + c]; d[o + 3] = img.data[o + 3]; } }), Glare: glare, Highlights: resized(bright, img.width, img.height) };
    }, { bl: 'CompositorNodeGlare', props: { glare_type: 'STREAKS', quality: 'MEDIUM' }, options: { glare_type: ['BLOOM', 'GHOSTS', 'STREAKS', 'FOG_GLOW', 'SIMPLE_STAR'], quality: ['HIGH', 'MEDIUM', 'LOW'] },
      sockets: (n, all) => { const own = OWN[n.values?.glare_type ?? 'STREAKS'] ?? []; return { inputs: all.inputs.filter((s, i) => i < 8 || own.includes(s.name)), outputs: all.outputs }; } }),
  };
}
