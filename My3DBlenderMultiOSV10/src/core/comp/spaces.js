// Colour spaces: from any of them to any other. The plain ones are a matrix and a curve; the ones that form an image for a screen are worked out
// on a grid of colours and read between its points, as screens' tables are.
import { P, pixelNode } from './kit.js';

// ─────────────── matrices, row by row. Each goes from linear light with the colours of an sRGB screen.

const MATRICES = {
  'Linear Rec.709': [1, 0, 0, 0, 1, 0, 0, 0, 1],
  'Linear CIE-XYZ D65': [0.412458569, 0.357575536, 0.180437431, 0.212673947, 0.715151072, 0.072174974, 0.019333996, 0.119191848, 0.950303793],
  'Linear CIE-XYZ E': [0.438498139, 0.392139554, 0.169363946, 0.222854838, 0.70867157, 0.06847363, 0.017320903, 0.110459939, 0.872218788],
  'Linear DCI-P3 D65': [0.822601199, 0.177534536, 0, 0.033199023, 0.966763616, 0, 0.017088028, 0.072406635, 0.910439193],
  'Linear Rec.2020': [0.627511501, 0.329277277, 0.043302968, 0.069107555, 0.919503272, 0.011359407, 0.016396573, 0.088024236, 0.895513296],
  'ACES2065-1': [0.439705253, 0.382979274, 0.177335709, 0.089791201, 0.813419402, 0.096760876, 0.017544053, 0.111543804, 0.870703042],
  ACEScg: [0.613198161, 0.339514792, 0.047368068, 0.070205256, 0.916331291, 0.013449167, 0.020618981, 0.109567076, 0.86960566],
  'Linear FilmLight E-Gamut': [0.559463024, 0.304775804, 0.135812938, 0.07623326, 0.787952423, 0.135774851, 0.065537512, 0.164542735, 0.769741535],
};
const times = (m, c, out = [0, 0, 0]) => { const [r, g, b] = c; out[0] = m[0] * r + m[1] * g + m[2] * b; out[1] = m[3] * r + m[4] * g + m[5] * b; out[2] = m[6] * r + m[7] * g + m[8] * b; return out; };
const after = (a, b) => Array.from({ length: 9 }, (_, i) => [0, 1, 2].reduce((s, k) => s + a[Math.floor(i / 3) * 3 + k] * b[k * 3 + (i % 3)], 0));
function inverse(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((x) => x / det);
}
const BACK = Object.fromEntries(Object.entries(MATRICES).map(([k, m]) => [k, inverse(m)]));
const GAMUT = MATRICES['Linear FilmLight E-Gamut'];
const WIDE = MATRICES['Linear Rec.2020'];
const each = (f) => (c) => { c[0] = f(c[0]); c[1] = f(c[1]); c[2] = f(c[2]); return c; };
const clip = (x) => (x > 0 ? (x < 1 ? x : 1) : 0);

// ─────────────── curves of screens

const SRGB = { to: (x) => (x <= 0.0031306684425005883 ? x * 12.923210180787853 : 1.055 * x ** (1 / 2.4) - 0.055), from: (x) => (x <= 0.04045 ? x / 12.923210180787853 : ((x + 0.055) / 1.055) ** 2.4) };
const POWER = { to: (x) => (x > 0 ? x ** (1 / 2.4) : 0), from: (x) => (x > 0 ? x ** 2.4 : 0) };
const stops = (low, high) => ({ to: (x) => (Math.log2(Math.max(x, 1.17549435e-38)) - low) / (high - low), from: (x) => 2 ** (x * (high - low) + low) });
const FILM_STOPS = stops(-12.473931188, 12.526068812);
const FILM_SHORT = stops(-12.473931188, 4.026068812);
const FORM_STOPS = stops(-12.47393, 12.5260688117);
const FORM_SHORT = stops(-12.47393, 4.026069);

// ─────────────── a grid of colours

/** `form(colour)` at n × n × n points, read between them by the four corners of the tetrahedron a colour lies in. */
function gridOf(n, form) {
  // Each corner is worked out when a colour first comes near it: a whole grid can take a second.
  let table = null;
  let known = null;
  const corner = (o) => {
    const i = o / 3;
    if (known[i]) return;
    known[i] = 1;
    const c = form([(i % n) / (n - 1), (Math.floor(i / n) % n) / (n - 1), Math.floor(i / (n * n)) / (n - 1)]);
    table[o] = c[0]; table[o + 1] = c[1]; table[o + 2] = c[2];
  };
  return (c) => {
    if (!table) { table = new Float32Array(n * n * n * 3); known = new Uint8Array(n * n * n); }
    const [x, y, z] = [clip(c[0]) * (n - 1), clip(c[1]) * (n - 1), clip(c[2]) * (n - 1)];
    const [i, j, k] = [Math.min(n - 2, Math.floor(x)), Math.min(n - 2, Math.floor(y)), Math.min(n - 2, Math.floor(z))];
    const [u, v, w] = [x - i, y - j, z - k];
    const at = (i + (j + k * n) * n) * 3;
    const [R, G, B] = [3, n * 3, n * n * 3];
    // From the near corner to the far one, along the side that goes furthest first.
    const [s1, s2, t1, t2, t3] = u >= v ? (v >= w ? [R, R + G, u, v, w] : u >= w ? [R, R + B, u, w, v] : [B, B + R, w, u, v]) : u >= w ? [G, G + R, v, u, w] : v >= w ? [G, G + B, v, w, u] : [B, B + G, w, v, u];
    const far = at + R + G + B;
    corner(at); corner(at + s1); corner(at + s2); corner(far);
    for (let p = 0; p < 3; p++) c[p] = table[at + p] * (1 - t1) + table[at + s1 + p] * (t1 - t2) + table[at + s2 + p] * (t2 - t3) + table[far + p] * t3;
    return c;
  };
}

/** The colour a grid turns into another, found step by step from a first guess; the nearest there is where the grid has none. */
function undone(forward, goal, guess) {
  let at = guess.map(clip);
  let [best, least] = [at, Infinity];
  const h = 1e-5;
  for (let round = 0; round < 30; round++) {
    const now = forward([...at]);
    const miss = now.map((x, i) => goal[i] - x);
    const far = Math.hypot(...miss);
    if (far < least) { least = far; best = at; }
    if (far < 1e-7) break;
    const columns = [0, 1, 2].map((i) => { const q = [...at]; const step = q[i] > 0.5 ? -h : h; q[i] += step; return forward(q).map((x, k) => (x - now[k]) / step); });
    const m = [0, 1, 2].flatMap((row) => columns.map((c) => c[row]));
    const move = times(inverse(m), miss);
    if (!move.every(Number.isFinite)) break;
    const most = Math.max(...move.map(Math.abs));
    const k = Math.min(1, 0.1 / most);
    at = at.map((x, i) => clip(x + move[i] * k));
  }
  return best;
}

// ─────────────── an image formed with a soft toe and shoulder

const LIGHT = [0.2658180370250449, 0.59846986045365, 0.1357121025213052];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** A colour outside of what a screen can show, brought in by adding white and kept as bright as it was. */
function broughtIn(c, light) {
  const bright = (q) => { const top = Math.max(q[0], q[1], q[2]); const rest = [top - q[0], top - q[1], top - q[2]]; return Math.max(rest[0], rest[1], rest[2]) - dot(rest, light) + dot(q, light); };
  const low = Math.min(c[0], c[1], c[2]);
  const was = bright(c);
  const up = low < 0 ? [c[0] - low, c[1] - low, c[2] - low] : c;
  const now = bright(up);
  const k = now > was ? was / Math.max(now, 1e-30) : 1;
  return [up[0] * k, up[1] * k, up[2] * k];
}
const TURNED = [0.856627153315983, 0.0951212405381588, 0.0482516061458583, 0.137318972929847, 0.761241990602591, 0.101439036467562, 0.11189821299995, 0.0767994186031903, 0.811302368396859];
const OUTSET = [0.89979688, 0.08719966, 0.01300346, 0.11142101, 0.87557553, 0.01300346, 0.11142101, 0.08719965, 0.80137934].map((x, i, m) => x / (m[i - (i % 3)] + m[i - (i % 3) + 1] + m[i - (i % 3) + 2]));
const PIVOT = [10 / 16.5, 0.18 ** (1 / 2.4)];
const SLOPE = 2.4;
const bend = (x, y) => ((SLOPE * x) ** -1.5 * ((SLOPE * (x / y)) ** 1.5 - 1)) ** (-1 / 1.5);
const [TOE, SHOULDER] = [-bend(PIVOT[0], PIVOT[1]), bend(1 - PIVOT[0], 1 - PIVOT[1])];
const formed = (x) => { const s = x < PIVOT[0] ? TOE : SHOULDER; const t = Math.max(0, (SLOPE * (x - PIVOT[0])) / s); return Math.max(0, (s * t) / (1 + t ** 1.5) ** (1 / 1.5) + PIVOT[1]); };
const unformed = (y) => { if (y <= 0) return 0; if (y >= 1) return 1; const s = y < PIVOT[1] ? TOE : SHOULDER; const q = (y - PIVOT[1]) / s; return q <= 0 ? PIVOT[0] : clip((s * (q ** -1.5 - 1) ** (-1 / 1.5)) / SLOPE + PIVOT[0]); };
const hueOf = ([r, g, b]) => { const top = Math.max(r, g, b); const d = top - Math.min(r, g, b); if (!d) return 0; const h = top === r ? (g - b) / d : top === g ? 2 + (b - r) / d : 4 + (r - g) / d; return h < 0 ? h + 6 : h; };
/** A colour with another hue, its largest and smallest parts as they are. */
function hued(c, h) {
  const top = Math.max(c[0], c[1], c[2]);
  const low = Math.min(c[0], c[1], c[2]);
  const part = (n) => { const k = (((n - h) % 6) + 6) % 6; return low + (top - low) * clip(k < 3 ? 2 - k : k - 4); };
  return [part(0), part(2), part(4)];
}
const apart = (a, b) => { const d = b - a; return d > 3 ? d - 6 : d < -3 ? d + 6 : d; };
/** From light in the E gamut to the image, in linear light of a Rec.2020 screen. */
const TO_WIDE = after(WIDE, BACK['Linear FilmLight E-Gamut']);
const FROM_WIDE = inverse(TO_WIDE);
const SET = after(TURNED, WIDE);
const UNSET = inverse(SET);
const FROM_OUTSET = inverse(OUTSET);
function imageOf(stop) {
  const c = times(TURNED, broughtIn(times(TO_WIDE, stop.map(FORM_STOPS.from)), LIGHT));
  const y = c.map((x) => formed(clip((Math.log2(Math.max(x, 1e-10) / 0.18) + 10) / 16.5)) ** 2.4);
  const was = hueOf(c);
  return times(FROM_OUTSET, hued(y, was + apart(was, hueOf(y)) * 0.4));
}
const shownOn = (screen) => { const m = after(MATRICES[screen], BACK['Linear Rec.2020']); const light = times(inverse([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]), LIGHT); return (c) => broughtIn(times(m, imageOf(c)), light).map((x) => clip(x) ** (1 / 2.4)); };
const FROM_TURNED = inverse(TURNED);
/** What light an image was formed from: the same steps backwards. The hue lies between the same two colours before and after, and is found by halving. */
function lightOf(code) {
  const y = times(OUTSET, code.map((x) => x ** 2.4)).map(clip);
  const back = (x) => 0.18 * 2 ** (unformed(x ** (1 / 2.4)) * 16.5 - 10);
  const order = [0, 1, 2].sort((p, q) => y[q] - y[p]);
  const [top, mid, low] = order.map((k) => y[k]);
  const [high, deep] = [back(top), back(low)];
  const c = [0, 0, 0];
  c[order[0]] = high; c[order[2]] = deep; c[order[1]] = high;
  if (top > low && high > deep) {
    const share = (mid - low) / (top - low);
    let [a, b, was] = [0, 1, 0];
    for (let i = 0; i < 20; i++) { const m = (a + b) / 2; was = (back(low + (top - low) * m) - deep) / (high - deep); if (was * 0.6 + m * 0.4 < share) a = m; else b = m; }
    c[order[1]] = deep + (high - deep) * was;
  }
  return times(FROM_TURNED, c).map((x) => clip((Math.log2(Math.max(x, 1e-10) / 0.18) + 10) / 16.5));
}
const GRIDS = {
  bright: gridOf(37, (c) => times(FROM_WIDE, broughtIn(times(TO_WIDE, c.map(FORM_STOPS.from)), LIGHT)).map((x) => FORM_STOPS.to(x))),
  wide: gridOf(57, (c) => imageOf(c).map((x) => clip(x) ** (1 / 2.4))),
  sRGB: gridOf(57, shownOn('Linear Rec.709')),
  P3: gridOf(57, shownOn('Linear DCI-P3 D65')),
  back: gridOf(57, lightOf),
  film: gridOf(33, faded),
  neutralPast: gridOf(59, (c) => { const at = c.map((x) => Math.round(x * 58) - 1); const on = at.map((x) => Math.max(0, Math.min(56, x)) / 56); const v = neutral(on.map((x) => 2 ** (x * 19 - 9))); return at.some((x) => x < 0 || x > 56) ? v.map((x) => 0.5 + (x - 0.5) * 4) : v; }),
  unmade: gridOf(57, (c) => undone(GRIDS.neutralPast, c, unneutral(c).map((x) => (clip((Math.log2(Math.max(x, 2 ** -9)) + 9) / 19) * 56 + 1) / 58)).map((x) => clip((x * 58 - 1) / 56))),
  neutral: gridOf(57, (c) => neutral(c.map((x) => 2 ** (x * 19 - 9)))),
};

// ─────────────── a film's response

/** How much of its brightest part the others take on, as a power of e, at each 32nd of the stops from 21 on. */
const FADE = [-8.0584, -6.5857, -5.6823, -4.9399, -4.267, -3.6287, -3.0089, -2.3995, -1.7958, -1.1956, -0.5972, 0];
function faded(c) {
  const at = Math.round(Math.max(...c) * 32) - 21;
  if (at < 0) return c.map((x) => Math.max(x, 0.0001758));
  const k = Math.exp(FADE[at]);
  const light = c.map(FILM_STOPS.from);
  const top = Math.max(...light);
  return light.map((x) => clip(FILM_STOPS.to(x + (top - x) * k)));
}
const RESPONSE = { heights: [0, 0.00274, 0.00653, 0.0118, 0.01904, 0.02907, 0.0428, 0.06132, 0.08635, 0.1195, 0.16228, 0.21676, 0.28353, 0.36165, 0.44978, 0.54219, 0.63444, 0.72109, 0.79716, 0.86083, 0.91056, 0.94773, 0.97367, 0.99037, 1], line: null };
/** The response as a smooth line through its heights at even steps. */
function response(x) {
  const n = RESPONSE.heights.length - 1;
  if (!RESPONSE.line) { const y = RESPONSE.heights; const s = y.slice(1).map((v, i) => v - y[i]); const m = y.map((_, i) => (i && i < n ? (s[i - 1] + s[i]) / 2 : 0)); m[0] = 1.5 * s[0] - m[1] / 2; m[n] = 1.5 * s[n - 1] - m[n - 1] / 2; RESPONSE.line = m; }
  const p = clip(x) * n;
  const i = Math.min(n - 1, Math.floor(p));
  const t = p - i;
  const [y, m] = [RESPONSE.heights, RESPONSE.line];
  return (2 * t ** 3 - 3 * t * t + 1) * y[i] + (t ** 3 - 2 * t * t + t) * m[i] + (3 * t * t - 2 * t ** 3) * y[i + 1] + (t ** 3 - t * t) * m[i + 1];
}
const unresponse = (y) => { let [a, b] = [0, 1]; if (y <= 0) return 0; if (y >= 1) return 1; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (response(m) < y) a = m; else b = m; } return (a + b) / 2; };

// ─────────────── a screen that keeps colours as they are, but for highlights

const HIGH = 0.8 - 0.04;
function neutral(c) {
  const low = Math.min(...c);
  const off = low < 0.08 ? low - 6.25 * low * low : 0.04;
  const q = c.map((x) => x - off);
  const peak = Math.max(...q);
  if (peak < HIGH) return q;
  const now = 1 - (1 - HIGH) ** 2 / (peak + 1 - 2 * HIGH);
  const g = 1 - 1 / (0.15 * (peak - now) + 1);
  return q.map((x) => (x * now * (1 - g)) / peak + now * g);
}
function unneutral([r, g0, b]) {
  const peak = Math.min(Math.max(r, g0, b), 0.99994);
  let q = [r, g0, b].map(clip);
  if (peak >= HIGH) { const was = (1 - HIGH) ** 2 / (1 - peak) - 1 + 2 * HIGH; const g = 1 - 1 / (0.15 * (was - peak) + 1); q = q.map((x) => ((x - peak * g) / (1 - g)) * (was / peak)); }
  const low = Math.min(...q);
  const off = low < 0.04 ? Math.sqrt(Math.max(0, low) / 6.25) - low : 0.04;
  return q.map((x) => x + off);
}

// ─────────────── the spaces: each to and from linear sRGB light

const linear = (name) => ({ to: (c) => times(MATRICES[name], c, c), from: (c) => times(BACK[name], c, c) });
const screen = (name, curve) => ({ to: (c) => each(curve.to)(times(MATRICES[name], c, c)), from: (c) => times(BACK[name], each(curve.from)(c), c) });
const fromWide = (c) => times(BACK['Linear Rec.2020'], each(FORM_SHORT.from)(GRIDS.back(c)), c);
const formedStops = (c) => each(FORM_STOPS.to)(times(GAMUT, c, c));
/** An image made for a screen, read back by way of the image made for the widest one. */
const formedFor = (grid, name, curve) => ({
  to: (c) => { GRIDS[grid](formedStops(c)); return curve === POWER ? c : each((x) => curve.to(POWER.from(x)))(c); },
  from: (c) => fromWide(each(POWER.to)(times(WIDE, times(BACK[name], each(curve.from)(c), c), c))),
});
const filmLog = { to: (c) => each((x) => x / 0.66)(GRIDS.film(each(FILM_STOPS.to)(c))), from: each(FILM_SHORT.from) };
export const SPACES = {
  'ACES2065-1': linear('ACES2065-1'), ACEScg: linear('ACEScg'),
  'AgX Base Display P3': formedFor('P3', 'Linear DCI-P3 D65', SRGB), 'AgX Base Rec.1886': formedFor('sRGB', 'Linear Rec.709', POWER),
  'AgX Base Rec.2020': { to: (c) => GRIDS.wide(formedStops(c)), from: fromWide }, 'AgX Base sRGB': formedFor('sRGB', 'Linear Rec.709', SRGB),
  'AgX Log': {
    to: (c) => { GRIDS.bright(formedStops(c)); times(BACK['Linear FilmLight E-Gamut'], each(FORM_STOPS.from)(c), c); return each(FORM_STOPS.to)(times(SET, c, c)); },
    from: (c) => times(UNSET, each(FORM_STOPS.from)(c), c),
  },
  'Display P3': screen('Linear DCI-P3 D65', SRGB), 'Filmic Log': filmLog, 'Filmic sRGB': { to: (c) => each(response)(filmLog.to(c)), from: (c) => filmLog.from(each(unresponse)(c)) },
  'Khronos PBR Neutral sRGB': { to: (c) => each(SRGB.to)(GRIDS.neutral(each((x) => (Math.log2(Math.max(x, 1.17549435e-38)) + 9) / 19)(c))), from: (c) => each((x) => 2 ** (x * 19 - 9))(GRIDS.unmade(each(SRGB.from)(c))) },
  'Linear CIE-XYZ D65': linear('Linear CIE-XYZ D65'), 'Linear CIE-XYZ E': linear('Linear CIE-XYZ E'), 'Linear DCI-P3 D65': linear('Linear DCI-P3 D65'), 'Linear FilmLight E-Gamut': linear('Linear FilmLight E-Gamut'),
  'Linear Rec.2020': linear('Linear Rec.2020'), 'Linear Rec.709': null, 'Non-Color': null, 'Rec.1886': screen('Linear Rec.709', POWER), 'Rec.2020': screen('Linear Rec.2020', POWER), sRGB: screen('Linear Rec.709', SRGB),
};
/** A step that takes a list of three from one space to another, in place; null where nothing changes. */
export function between(from, to) {
  if (from === to || from === 'Non-Color' || to === 'Non-Color') return null;
  const [a, b] = [SPACES[from]?.from, SPACES[to]?.to];
  return a && b ? (c) => b(a(c)) : a ?? b ?? null;
}

export function spaceNodes() {
  const names = Object.keys(SPACES);
  return {
    CMP_CONVERT_COLOR_SPACE: pixelNode('Convert Colorspace', '색 공간 변환', 'Color', [P('Image')], [P('Image')], (node) => {
      const step = between(node.values?.from_color_space ?? 'Linear Rec.709', node.values?.to_color_space ?? 'Linear Rec.709');
      return ([c], [o]) => { o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; o[3] = c[3]; if (step) step(o); };
    }, { bl: 'CompositorNodeConvertColorSpace', props: { from_color_space: 'Linear Rec.709', to_color_space: 'Linear Rec.709' }, options: { from_color_space: names, to_color_space: names } }),
  };
}
