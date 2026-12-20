// What the compositor's nodes are made with: pictures, where they lie, and the two ways a node works (pixel by pixel, or on a whole picture).
//
//   picture = { width, height, data: linear RGBA floats, top row first, place?, filter?, wrap?, grey?, solid? }
//
// A number is a picture whose three colours are alike; a vector is one with x, y, z in them. Anything that has no place of its own (a typed value, what comes
// of typed values alone) stays a number or a list and is never spread out. `place` is how a picture lies in the space around the middle of the frame, in
// pixels with y up: [a, b, tx, c, d, ty]. `grey`: one number to a pixel; `solid`: no alpha of its own, so that it is whole also where nothing lies. Moving, turning and scaling only change it; the pixels are read once, when a node needs them.

export const isPicture = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x) && x.width > 0 && 'data' in x;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lumOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export const V = (name, def = 0, extra = {}) => ({ name, type: 'VALUE', def, ...extra });
export const P = (name, def = [1, 1, 1, 1], extra = {}) => ({ name, type: 'IMAGE', def, ...extra });
export const C = (name, def = [1, 1, 1, 1], extra = {}) => ({ name, type: 'COLOR', def, ...extra });
export const N = (name, def = [0, 0, 0], extra = {}) => ({ name, type: 'VECTOR', def, ...extra });
/** A switch on a socket: 0 or 1. */
export const B = (name, def = 0, extra = {}) => ({ name, type: 'VALUE', def, bool: true, ...extra });

export const blank = (width, height) => ({ width, height, data: new Float32Array(width * height * 4) });

// ─────────────── one kind of thing for another

const greys = new WeakMap();
/** Steps the graphics card can take over while it runs a tree. */
export const steps = {
  /** A picture as one number to each pixel: a colour's brightness, or the mean of a vector's parts. */
  grey(img, parts = 0) {
    const key = greys.get(img);
    if (key?.parts === parts) return key.out;
    const out = blank(img.width, img.height);
    const [s, d] = [img.data, out.data];
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i + 1] = d[i + 2] = parts === 0 ? lumOf(s[i], s[i + 1], s[i + 2]) : parts === 2 ? (s[i] + s[i + 1]) / 2 : parts === 4 ? (s[i] + s[i + 1] + s[i + 2] + s[i + 3]) / 4 : (s[i] + s[i + 1] + s[i + 2]) / 3;
      d[i + 3] = 1;
    }
    out.grey = true;
    greys.set(img, { parts, out });
    return out;
  },
  realize: null,
};
const keepPlace = (from, to) => { if (from.place) to.place = from.place; if (from.filter) to.filter = from.filter; if (from.wrap) to.wrap = from.wrap; return to; };

/** What a socket gets from one of another kind. `from`, `to`: sockets. */
export function convertFor(value, from, to) {
  if (value == null || !to) return value;
  const many = from?.type === 'VECTOR' ? from.dims ?? 3 : 0;
  if (to.type === 'VALUE' || to.type === 'INT' || to.type === 'BOOLEAN' || to.type === 'FLOAT') {
    if (typeof value === 'number') return value;
    if (Array.isArray(value)) return many ? value.slice(0, many).reduce((a, b) => a + b, 0) / many : lumOf(...value);
    if (!isPicture(value) || value.grey || from?.type === 'VALUE') return value;
    return keepPlace(value, steps.grey(value, many));
  }
  if (typeof value === 'number' && (to.type === 'COLOR' || to.type === 'VECTOR' || to.type === 'IMAGE')) return [value, value, value];
  if (Array.isArray(value) && many && to.type !== 'VECTOR') return [value[0], value[1], many > 2 ? value[2] ?? 0 : 0];
  return value;
}

// ─────────────── where pictures lie

export const IDENTITY = [1, 0, 0, 0, 1, 0];
/** First b, then a. */
export const over = (a, b) => [a[0] * b[0] + a[1] * b[3], a[0] * b[1] + a[1] * b[4], a[0] * b[2] + a[1] * b[5] + a[2], a[3] * b[0] + a[4] * b[3], a[3] * b[1] + a[4] * b[4], a[3] * b[2] + a[4] * b[5] + a[5]];
export function back(m) {
  const det = m[0] * m[4] - m[1] * m[3];
  if (!det) return null;
  return [m[4] / det, -m[1] / det, (m[1] * m[5] - m[2] * m[4]) / det, -m[3] / det, m[0] / det, (m[2] * m[3] - m[0] * m[5]) / det];
}
const straight = (m) => !m || (Math.abs(m[0] - 1) < 1e-5 && Math.abs(m[4] - 1) < 1e-5 && Math.abs(m[1]) < 1e-5 && Math.abs(m[3]) < 1e-5);
export const samePlace = (a, b) => a === b || (a ?? IDENTITY).every((x, i) => Math.abs(x - (b ?? IDENTITY)[i]) < 1e-6);
export const sameSize = (a, b) => a.width === b.width && a.height === b.height;

/** A picture over the pixels of another, with a place of its own. */
export function lie(img, more) {
  const base = img.base ?? img;
  return { width: base.width, height: base.height, base, get data() { return base.data; }, ...(img.grey ? { grey: true } : {}), ...(img.solid ? { solid: true } : {}), ...more };
}

const f32 = Math.fround;
/** The upright frame a picture needs once it is turned or scaled: whole pixels around all of it. */
export function uprightFrame(img) {
  const m = img.place;
  if (straight(m)) return { width: img.width, height: img.height, place: m && (m[2] || m[5]) ? [1, 0, m[2], 0, 1, m[5]] : null };
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const [px, py] = [(u * img.width) / 2, (v * img.height) / 2];
    const [x, y] = [f32(f32(f32(m[0]) * px) + f32(f32(m[1]) * py)), f32(f32(f32(m[3]) * px) + f32(f32(m[4]) * py))];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const size = (a, b) => clamp(Math.ceil(b) - Math.floor(a), 1, 65536);
  return { width: size(x0, x1), height: size(y0, y1), place: m[2] || m[5] ? [1, 0, m[2], 0, 1, m[5]] : null };
}

/** Reads a picture at places counted in its pixels (centres at halves), y down. `mode`: NEAREST, BILINEAR, BICUBIC. Outside is nothing, or goes round again with `wrap`. */
export function sampler(img, mode = 'BILINEAR', wrap = null, hold = false) {
  const { width: w, height: h, data } = img;
  const [wx, wy] = wrap ?? [false, false];
  const column = (x) => (x >= 0 && x < w ? x : wx ? ((x % w) + w) % w : hold ? (x < 0 ? 0 : w - 1) : -1);
  const row = (y) => (y >= 0 && y < h ? y : wy ? ((y % h) + h) % h : hold ? (y < 0 ? 0 : h - 1) : -1);
  if (mode === 'NEAREST') return (x, y, out, o) => { const [i, j] = [column(Math.floor(x)), row(Math.ceil(y) - 1)]; if (i < 0 || j < 0) { out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0; return; } const s = (j * w + i) * 4; out[o] = data[s]; out[o + 1] = data[s + 1]; out[o + 2] = data[s + 2]; out[o + 3] = data[s + 3]; };
  const cubic = mode === 'BICUBIC';
  const weights = (f) => { const f2 = f * f; const f3 = f2 * f; return [-f3 / 6 + f2 / 2 - f / 2 + 1 / 6, f3 / 2 - f2 + 2 / 3, -f3 / 2 + f2 / 2 + f / 2 + 1 / 6, f3 / 6]; };
  return (x, y, out, o) => {
    const [u, v] = [x - 0.5, y - 0.5];
    const [x0, y0] = [Math.floor(u), Math.floor(v)];
    let [a, b, c, d] = [0, 0, 0, 0];
    if (cubic) {
      const [kx, ky] = [weights(u - x0), weights(v - y0)];
      for (let j = 0; j < 4; j++) { const r = row(y0 + j - 1); if (r < 0) continue; for (let i = 0; i < 4; i++) { const q = column(x0 + i - 1); if (q < 0) continue; const k = kx[i] * ky[j]; const s = (r * w + q) * 4; a += data[s] * k; b += data[s + 1] * k; c += data[s + 2] * k; d += data[s + 3] * k; } }
    } else {
      const [fx, fy] = [u - x0, v - y0];
      for (let j = 0; j < 2; j++) { const r = row(y0 + j); if (r < 0) continue; for (let i = 0; i < 2; i++) { const q = column(x0 + i); if (q < 0) continue; const k = (i ? fx : 1 - fx) * (j ? fy : 1 - fy); if (k === 0) continue; const s = (r * w + q) * 4; a += data[s] * k; b += data[s + 1] * k; c += data[s + 2] * k; d += data[s + 3] * k; } }
    }
    out[o] = a; out[o + 1] = b; out[o + 2] = c; out[o + 3] = d;
  };
}

/** A picture as seen in another frame: { width, height, place }. */
export function realize(img, frame) {
  if (sameSize(img, frame) && samePlace(img.place, frame.place)) {
    if (!img.place && !frame.place && !img.filter && !img.wrap) return img;
    return lie(img, frame.place ? { place: frame.place } : {});
  }
  const out = blank(frame.width, frame.height);
  if (frame.place) out.place = frame.place;
  if (img.grey) out.grey = true;
  if (img.solid) out.solid = true;
  const inverse = back(img.place ?? IDENTITY);
  if (!inverse) return out;
  const m = over(inverse, frame.place ?? IDENTITY);
  const mode = img.filter ?? 'BILINEAR';
  const read = sampler(img, mode, img.wrap);
  const [w, h] = [frame.width, frame.height];
  // Where an odd size meets an even one the pixels are half a step apart: they go together as they are, to the left and below.
  const beside = (a, b) => (mode === 'NEAREST' ? ((a ^ b) & 1 ? -1e-5 : 1e-5) : ((a ^ b) & 1) / 2);
  const [right, up] = [beside(img.width, w), beside(img.height, h)];
  // From a pixel of the frame, y down, to one of the picture, y down.
  for (let y = 0, o = 0; y < h; y++) {
    const v = h / 2 - y - 0.5;
    for (let x = 0; x < w; x++, o += 4) {
      const u = x + 0.5 - w / 2;
      read(m[0] * u + m[1] * v + m[2] + img.width / 2 + right, img.height / 2 - up - (m[3] * u + m[4] * v + m[5]), out.data, o);
    }
  }
  if (img.grey || img.solid) for (let o = 3; o < out.data.length; o += 4) out.data[o] = 1;
  return out;
}

/** The size of what is rendered: a point where nothing is. */
export const screen = (ctx) => ctx?.render ?? { width: 1, height: 1 };
/** The same pixels lying elsewhere. */
export const moved = (img, m, filter, wrap = null) => lie(img, { place: over(m, img.place ?? IDENTITY), filter, ...(wrap ? { wrap } : {}) });

// ─────────────── two ways of working

/**
 * A node that works out each pixel by itself. `make(node, ctx, frame)` gives `(v, out, x, y)`: `v` holds the inputs in order (a number, or a list of four for colours
 * and vectors) and `out` gets the outputs in order in the same way. With nothing but typed values it gives values.
 */
export function pixelNode(en, ko, cat, inputs, outputs, make, extra = {}) {
  return {
    en, ko, cat, kinds: ['COMPOSITOR'], inputs, outputs, comp: 'PIXEL', ...extra,
    run(input, node, ctx) {
      const sockets = extra.sockets ? extra.sockets(node, this) : { inputs, outputs };
      const given = sockets.inputs.map((s) => input(s.name) ?? s.def ?? 0);
      const first = given.find(isPicture);
      const wide = sockets.inputs.map((s) => s.type !== 'VALUE');
      const v = given.map((x, i) => (isPicture(x) ? (wide[i] ? new Float64Array(4) : 0) : wide[i] ? four(x) : typeof x === 'number' ? x : lumOf(...x)));
      const outs = sockets.outputs.map((s) => (s.type === 'VALUE' ? 0 : new Float64Array(4)));
      const each = make(node, ctx, first ?? { width: 1, height: 1 }, v);
      if (!first) {
        for (let i = 0; i < outs.length; i++) if (outs[i].length) outs[i][3] = 1;
        each(v, outs, 0, 0);
        return Object.fromEntries(sockets.outputs.map((s, i) => [s.name, s.type === 'VALUE' ? outs[i] : [...outs[i]].slice(0, s.type === 'VECTOR' ? Math.max(3, s.dims ?? 3) : 4)]));
      }
      const { width, height } = first;
      const reads = given.map((x, i) => (isPicture(x) ? { i, d: x.data, wide: wide[i] } : null)).filter(Boolean);
      const made = sockets.outputs.map((s) => { const p = blank(width, height); if (s.type === 'VALUE') p.grey = true; return p; });
      const into = made.map((p) => p.data);
      const alone = sockets.outputs.map((s) => s.type === 'VALUE');
      for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) {
        for (let k = 0; k < reads.length; k++) { const r = reads[k]; if (r.wide) { const t = v[r.i]; t[0] = r.d[o]; t[1] = r.d[o + 1]; t[2] = r.d[o + 2]; t[3] = r.d[o + 3]; } else v[r.i] = r.d[o]; }
        for (let k = 0; k < outs.length; k++) if (!alone[k]) outs[k][3] = 1;
        each(v, outs, x, y);
        for (let k = 0; k < outs.length; k++) { const d = into[k]; if (alone[k]) { d[o] = d[o + 1] = d[o + 2] = outs[k]; d[o + 3] = 1; } else { const t = outs[k]; d[o] = t[0]; d[o + 1] = t[1]; d[o + 2] = t[2]; d[o + 3] = t[3]; } }
      }
      return Object.fromEntries(sockets.outputs.map((s, i) => [s.name, made[i]]));
    },
  };
}
export const four = (x) => (typeof x === 'number' ? Float64Array.of(x, x, x, 1) : Float64Array.of(x[0] ?? 0, x[1] ?? 0, x[2] ?? 0, x[3] ?? 1));

/**
 * A node that works on a whole picture: the first input. `run(img, get, node, ctx)` gives the outputs. `get(name)` is what a socket says: a number where one is asked for (a
 * picture there counts as what the socket starts with), `get.any(name)` whatever it is. A typed value comes out as it went in, unless `flat` says otherwise.
 */
export function areaNode(en, ko, cat, inputs, outputs, run, extra = {}) {
  return {
    en, ko, cat, kinds: ['COMPOSITOR'], inputs, outputs, comp: 'AREA', ...extra,
    run(input, node, ctx) {
      const sockets = extra.sockets ? extra.sockets(node, this) : { inputs, outputs };
      // Sockets that do not show now still have what they start with.
      const start = (name) => (sockets.inputs.find((s) => s.name === name) ?? inputs.find((s) => s.name === name))?.def;
      const any = (name) => input(name) ?? start(name);
      const get = (name) => { const x = any(name); return isPicture(x) ? start(name) : x; };
      get.any = any;
      get.picture = (name) => { const x = any(name); return isPicture(x) ? x : null; };
      const main = any(extra.main ?? sockets.inputs[0].name);
      if (!isPicture(main)) return extra.flat ? extra.flat(main, get, node, ctx) : Object.fromEntries(sockets.outputs.map((s) => [s.name, main]));
      return run(main, get, node, ctx);
    },
  };
}
/** A picture made from another's size: `fill(data, width, height)`. */
export const make = (img, fill) => { const out = blank(img.width, img.height); fill(out.data, img.width, img.height); return out; };
export const greyPicture = (width, height, read) => { const out = blank(width, height); out.grey = true; const d = out.data; for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++, o += 4) { d[o] = d[o + 1] = d[o + 2] = read(x, y, o); d[o + 3] = 1; } return out; };
/** A picture of one value. */
export function filled(value, width, height) {
  const out = blank(width, height);
  const [r, g, b, a] = four(value);
  for (let i = 0; i < out.data.length; i += 4) { out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b; out.data[i + 3] = a; }
  if (typeof value === 'number') out.grey = true;
  return out;
}
