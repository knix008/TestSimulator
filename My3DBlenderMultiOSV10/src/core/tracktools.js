// What a track can do beyond a patch that slides: patterns that turn, grow and lean with what they follow, markers set by hand,
// looking for features, planes held by several tracks, and holding a whole picture still by them.
//
// Places are pixels from the upper left corner: the middle of the first pixel is (0.5, 0.5). Frames count from 0 in the clip.
// On top of { id, name, points } a track may have: model, match, pattern (four corners round the marker), search ([x0, y0, x1, y1]
// round it), shapes { frame: corners } where the pattern has changed, keys { frame: true } for markers placed by hand, off
// { frame: true } for markers switched off, minCorrelation, margin, channels, weight, steadyWeight (in stabilization), hide, lock, sel;
// prepass: look over the whole search area first; normalize: light and contrast may change; frameLimit: how many frames one run goes on
// for, 0 for all; useMask with areas: outlines round the marker, [[[x, y]…]…], outside which the pattern does not count.
// A clip's own areas lie still on the picture.
import { applyHomography, fitHomography } from './camsolve.js';
import { newId } from './doc.js';
import { fillCoverage } from './mask.js';

export const MOTION_MODELS = ['LOCATION', 'LOCATION_ROTATION', 'LOCATION_SCALE', 'LOCATION_ROTATION_SCALE', 'AFFINE', 'PERSPECTIVE'];
export const TRACK_MATCHES = ['KEYFRAME', 'PREVIOUS'];
export const box = (half) => [[-half, -half], [half, -half], [half, half], [-half, half]];
export const trackDefaults = () => ({ model: 'LOCATION', match: 'KEYFRAME', pattern: box(8), search: [-28, -28, 28, 28], minCorrelation: 0.7, margin: 0, red: true, green: true, blue: true, weight: 1, steadyWeight: 1, prepass: true, normalize: true, frameLimit: 0, useMask: false });
/** A track's settings, with the defaults for those it does not have. */
export const trackSettings = (track) => ({ ...trackDefaults(), ...track });

/** "Track", then "Track.001" and so on: the first that is free. */
const nextName = (list, base) => { const taken = new Set(list.map((x) => x.name)); for (let n = 0; ; n++) { const name = n ? `${base}.${String(n).padStart(3, '0')}` : base; if (!taken.has(name)) return name; } };

export const createMarkerTrack = (clip, frame, place, settings = {}) => {
  const track = { id: newId('trk'), name: nextName(clip.tracks, 'Track'), points: { [frame]: [...place] }, keys: { [frame]: true }, score: 1, ...structuredClone(settings) };
  clip.tracks.push(track);
  return track;
};
/** A track's place at a frame, or null where it has none or it is switched off. */
export const markerAt = (track, frame) => (track.off?.[frame] ? null : track.points[frame] ?? null);
/** The pattern's corners, round the marker, at a frame: as last seen on the way from the frame it was set at. */
export function patternAt(track, frame) {
  const base = track.pattern ?? trackDefaults().pattern;
  if (!track.shapes) return base;
  if (track.shapes[frame]) return track.shapes[frame];
  let best = null;
  for (const f of Object.keys(track.shapes).map(Number)) if (best == null || Math.abs(f - frame) < Math.abs(best - frame)) best = f;
  return best == null ? base : track.shapes[best];
}
/** Sets the pattern's corners at a frame by hand; the search area grows to hold them. */
export function setPattern(track, frame, corners) {
  const quad = corners.map((p) => [...p]);
  if (track.shapes && Object.keys(track.shapes).length) track.shapes[frame] = quad; else track.pattern = quad;
  const [xs, ys] = [0, 1].map((k) => quad.map((p) => p[k]));
  const s = trackSettings(track).search;
  track.search = [Math.min(s[0], ...xs), Math.min(s[1], ...ys), Math.max(s[2], ...xs), Math.max(s[3], ...ys)];
}
export const trackFrames = (track) => Object.keys(track.points).map(Number).sort((a, b) => a - b);

/** Puts a marker somewhere by hand: from then on tracking compares with the picture there. */
export function setMarker(track, frame, place) {
  track.points[frame] = [...place];
  (track.keys ??= {})[frame] = true;
  if (track.off) delete track.off[frame];
}
export function deleteMarker(track, frame) {
  for (const name of ['points', 'keys', 'off', 'shapes']) if (track[name]) delete track[name][frame];
}
export function switchMarker(track, frame, action = 'TOGGLE') {
  if (!track.points[frame]) return false;
  const [was, off] = [Boolean(track.off?.[frame]), action === 'TOGGLE' ? !track.off?.[frame] : action === 'DISABLE'];
  if (was === off) return false;
  track.off ??= {};
  if (off) track.off[frame] = true; else delete track.off[frame];
  return true;
}
/** Clears a track's path: 'UPTO' the frame, what is 'REMAINED' after it, or 'ALL' but the marker at it. */
export function clearTrackPath(track, frame, action = 'REMAINED') {
  let count = 0;
  for (const f of trackFrames(track)) if (action === 'UPTO' ? f < frame : action === 'REMAINED' ? f > frame : f !== frame) { deleteMarker(track, f); count++; }
  return count;
}
/**
 * Makes one track of several. Where two have markers it goes over from one to the other: from the one that was there the frame before, or from
 * the joined one when `into` begins there. The others go from the clip.
 */
export function joinTracks(clip, tracks, into = tracks[0]) {
  const all = [into, ...tracks.filter((t) => t !== into)];
  if (all.length < 2) return null;
  for (const other of all.slice(1)) {
    const frames = [...new Set([into, other].flatMap(trackFrames))].sort((a, b) => a - b);
    const on = (t, f) => Boolean(markerAt(t, f));
    const next = { points: {}, keys: {}, off: {}, shapes: {}, scores: {} };
    for (const f of frames) {
      const both = on(into, f) && on(other, f);
      const from = on(into, f) || (!on(other, f) && into.points[f]) ? into : other;
      for (const name of Object.keys(next)) if (from[name]?.[f] !== undefined) next[name][f] = from[name][f];
      next.shapes[f] ??= (from === into ? other : into).shapes?.[f];
      if (!next.shapes[f]) delete next.shapes[f];
      if (!both) continue;
      let [first, last] = [f, f];
      while (on(into, first - 1) && on(other, first - 1)) first--;
      while (on(into, last + 1) && on(other, last + 1)) last++;
      const [a, b] = on(into, first - 1) ? [into, other] : [other, into];
      const k = last > first ? (f - first) / (last - first) : 0.5;
      next.points[f] = [0, 1].map((i) => a.points[f][i] + (b.points[f][i] - a.points[f][i]) * k);
    }
    for (const [name, values] of Object.entries(next)) if (Object.keys(values).length || into[name]) into[name] = values;
  }
  const gone = new Set(all.slice(1).map((t) => t.id));
  clip.tracks = clip.tracks.filter((t) => !gone.has(t.id));
  for (const plane of clip.planes ?? []) plane.tracks = [...new Set(plane.tracks.map((id) => (gone.has(id) ? into.id : id)))];
  return into;
}

// ─────────────── pictures

const prepared = new WeakMap();
/** A frame's brightness from the chosen colours, a little smoothed: noise and hard pixel steps mislead the sub-pixel search. */
function brightness(frame, { red = true, green = true, blue = true }) {
  const key = `${red}${green}${blue}`;
  let kept = prepared.get(frame);
  if (!kept) prepared.set(frame, (kept = {}));
  if (kept[key]) return kept[key];
  const { width: w, height: h, rgba } = frame;
  let luma = frame.luma;
  if (rgba && (!luma || !(red && green && blue))) {
    const [r, g, b] = [red ? 0.299 : 0, green ? 0.587 : 0, blue ? 0.114 : 0];
    const k = 1 / (r + g + b || 1);
    luma = new Float32Array(w * h);
    for (let i = 0; i < luma.length; i++) luma[i] = (rgba[i * 4] * r + rgba[i * 4 + 1] * g + rgba[i * 4 + 2] * b) * k;
  }
  const half = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * w + x; half[o] = (luma[x ? o - 1 : o] + 2 * luma[o] + luma[x < w - 1 ? o + 1 : o]) / 4; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * w + x; out[o] = (half[y ? o - w : o] + 2 * half[o] + half[y < h - 1 ? o + w : o]) / 4; }
  kept[key] = { width: w, height: h, data: out };
  return kept[key];
}
/** Brightness at a place, between pixels; NaN outside. */
function read({ width: w, height: h, data }, x, y) {
  const [fx, fy] = [x - 0.5, y - 0.5];
  if (!(fx >= 0 && fy >= 0 && fx <= w - 1 && fy <= h - 1)) return NaN;
  const [x0, y0] = [Math.min(w - 2, Math.floor(fx)), Math.min(h - 2, Math.floor(fy))];
  const [a, b] = [fx - x0, fy - y0];
  const o = y0 * w + x0;
  return (data[o] * (1 - a) + data[o + 1] * a) * (1 - b) + (data[o + w] * (1 - a) + data[o + w + 1] * a) * b;
}

const SQUARE = [[0, 0], [1, 0], [1, 1], [0, 1]];
/** Places over a pattern, round its marker: at most 41 each way, about a pixel apart. */
function patternGrid(quad) {
  const H = fitHomography(SQUARE, quad);
  const size = (a, b) => Math.hypot(quad[a][0] - quad[b][0], quad[a][1] - quad[b][1]);
  const [nx, ny] = [Math.max(size(0, 1), size(3, 2)), Math.max(size(0, 3), size(1, 2))].map((x) => Math.max(5, Math.min(41, Math.round(x) + 1)));
  const out = new Float64Array(nx * ny * 2);
  for (let j = 0, o = 0; j < ny; j++) for (let i = 0; i < nx; i++, o += 2) { const p = applyHomography(H, [i / (nx - 1), j / (ny - 1)]); out[o] = p[0]; out[o + 1] = p[1]; }
  return out;
}
export const insideArea = (areas, x, y) => areas.some((area) => { let hit = false; area.forEach((a, i) => { const b = area[(i + 1) % area.length]; if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit; }); return hit; });
/** The places of a pattern that count: those inside the track's own areas, when it goes by them. */
function maskedGrid(track, quad) {
  const grid = patternGrid(quad);
  if (!track.useMask || !track.areas?.length) return grid;
  const out = [];
  for (let i = 0; i < grid.length; i += 2) if (insideArea(track.areas, grid[i], grid[i + 1])) out.push(grid[i], grid[i + 1]);
  return Float64Array.from(out);
}
function correlation(a, b) {
  const n = a.length;
  let [ma, mb] = [0, 0];
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < n; i++) { const [x, y] = [a[i] - ma, b[i] - mb]; ab += x * y; aa += x * x; bb += y * y; }
  return aa > 1e-6 && bb > 1e-6 ? ab / Math.sqrt(aa * bb) : -1;
}
/** Solves a small system in place; null when it has no answer. */
function solveSmall(m, n) {
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[p][i])) p = r;
    if (Math.abs(m[p][i]) < 1e-12) return null;
    [m[i], m[p]] = [m[p], m[i]];
    for (let r = 0; r < n; r++) { if (r === i) continue; const k = m[r][i] / m[i][i]; for (let c = i; c <= n; c++) m[r][c] -= k * m[i][c]; }
  }
  return m.map((r, i) => r[n] / r[i]);
}

const FREEDOM = { LOCATION: 2, LOCATION_ROTATION: 3, LOCATION_SCALE: 3, LOCATION_ROTATION_SCALE: 4, AFFINE: 6, PERSPECTIVE: 8 };
/**
 * Finds a pattern of one picture in another. `grid`: places round `from` in the first; `warp`: the homography that takes them to
 * places round `near` in the second; `search`: how far to look, [x0, y0, x1, y1]. Returns { place, warp, score } or null.
 */
function findPattern(first, second, grid, from, warp, near, search, { model, prepass = true, normalize = true }) {
  const n = grid.length / 2;
  if (n < 9) return null; // Next to nothing to go by.
  const wanted = new Float64Array(n);
  for (let i = 0; i < n; i++) { wanted[i] = read(first, from[0] + grid[i * 2], from[1] + grid[i * 2 + 1]); if (Number.isNaN(wanted[i])) return null; }
  const moved = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) { const p = applyHomography(warp, [grid[i * 2], grid[i * 2 + 1]]); moved[i * 2] = p[0] + near[0]; moved[i * 2 + 1] = p[1] + near[1]; }
  // Whole steps first, over the search area, with every few samples where the pattern is large.
  const [x0, y0, x1, y1] = [Math.round(search[0]), Math.round(search[1]), Math.round(search[2]), Math.round(search[3])];
  const skip = Math.max(1, Math.floor(n / 260));
  const some = [];
  for (let i = 0; i < n; i += skip) some.push(i);
  const step = (x1 - x0) * (y1 - y0) * some.length > 3e6 ? 2 : 1;
  const a = new Float64Array(some.length);
  const b = new Float64Array(some.length);
  some.forEach((i, k) => { a[k] = wanted[i]; });
  const { width, height, data } = second;
  let best = { score: -2, dx: 0, dy: 0 };
  let maxima = [];
  const tryAt = (dx, dy) => {
    for (let k = 0; k < some.length; k++) {
      const i = some[k] * 2;
      const [x, y] = [Math.floor(moved[i] + dx), Math.floor(moved[i + 1] + dy)];
      if (x < 0 || y < 0 || x >= width || y >= height) return -2;
      b[k] = data[y * width + x];
    }
    const score = correlation(a, b);
    if (score > best.score) best = { score, dx, dy };
    return score;
  };
  if (prepass) {
    const across = Math.floor((x1 - x0) / step) + 1;
    const scores = [];
    for (let dy = y0; dy <= y1; dy += step) for (let dx = x0; dx <= x1; dx += step) scores.push(tryAt(dx, dy));
    // Between whole steps a likeness nearby can look better than the thing itself: every peak that comes close is looked into.
    scores.forEach((v, i) => {
      if (v < best.score - 0.08 || v <= -1) return;
      const x = i % across;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) if ((j || k) && x + k >= 0 && x + k < across && (scores[i + j * across + k] ?? -2) > v) return;
      maxima.push({ score: v, dx: x0 + x * step, dy: y0 + Math.floor(i / across) * step });
    });
    maxima = maxima.sort((u, v) => v.score - u.score || Math.hypot(u.dx, u.dy) - Math.hypot(v.dx, v.dy)).slice(0, 4);
    if (step > 1) maxima = maxima.map(({ dx, dy }) => { best = { score: -2, dx, dy }; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) tryAt(dx + i, dy + j); return best; });
  } else { tryAt(0, 0); maxima = [best]; }
  const found = maxima.filter((m) => m.score > -1).map((m) => settlePattern({ second, grid, wanted, warp, near, search, best: m, model, prepass, normalize })).filter(Boolean);
  return found.reduce((x, y) => (!x || y.score > x.score + 1e-4 ? y : x), null);
}
/** From a whole step near the pattern to its exact place, turn and size. */
function settlePattern({ second, grid, wanted, warp, near, search, best, model, prepass, normalize }) {
  const n = wanted.length;
  // Then the pattern is moved, and bent as far as the model allows, until the pictures agree; light and contrast may differ.
  const k = 1 / warp[8];
  let p = [warp[2] * k + near[0] + best.dx, warp[5] * k + near[1] + best.dy, warp[0] * k, warp[1] * k, warp[3] * k, warp[4] * k, warp[6] * k, warp[7] * k];
  // Written as x = (a u + b v) / (g u + h v + 1) + t, so that a move is a move whatever the lean.
  p[2] -= warp[2] * k * p[6]; p[3] -= warp[2] * k * p[7]; p[4] -= warp[5] * k * p[6]; p[5] -= warp[5] * k * p[7];
  const free = FREEDOM[model] ?? 2;
  const sample = new Float64Array(n);
  const J = new Float64Array(free + 2);
  const look = (q) => { for (let i = 0; i < n; i++) { const [u, v] = [grid[i * 2], grid[i * 2 + 1]]; const d = 1 + q[6] * u + q[7] * v; sample[i] = read(second, (q[2] * u + q[3] * v) / d + q[0], (q[4] * u + q[5] * v) / d + q[1]); if (Number.isNaN(sample[i])) return -Infinity; } if (normalize) return correlation(wanted, sample); let sum = 0; for (let i = 0; i < n; i++) sum += (wanted[i] - sample[i]) ** 2; return -sum / n; };
  let score = look(p);
  if (score === -Infinity) return null;
  const start = p;
  let damping = 1e-4;
  for (let round = 0; round < 40; round++) {
    const size = normalize ? free + 2 : free; // Gain and lift are found as well.
    const m = Array.from({ length: size }, () => new Array(size + 1).fill(0));
    look(p);
    let [sa, sb, saa, sab] = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) { sa += sample[i]; sb += wanted[i]; saa += sample[i] * sample[i]; sab += sample[i] * wanted[i]; }
    const spread = saa - (sa * sa) / n;
    const gain = normalize && spread > 1e-9 ? (sab - (sa * sb) / n) / spread : 1;
    const lift = normalize ? (sb - gain * sa) / n : 0;
    for (let i = 0; i < n; i++) {
      const [u, v] = [grid[i * 2], grid[i * 2 + 1]];
      const d = 1 + p[6] * u + p[7] * v;
      const [X, Y] = [(p[2] * u + p[3] * v) / d, (p[4] * u + p[5] * v) / d];
      const [x, y] = [X + p[0], Y + p[1]];
      const value = sample[i];
      const at = (px, py) => { const r = read(second, px, py); return Number.isNaN(r) ? value : r; };
      const gx = (at(x + 0.5, y) - at(x - 0.5, y)) * gain;
      const gy = (at(x, y + 0.5) - at(x, y - 0.5)) * gain;
      J[0] = gx; J[1] = gy;
      const [turn, grow] = [gy * X - gx * Y, gx * X + gy * Y];
      if (model === 'LOCATION_ROTATION') J[2] = turn; else if (model === 'LOCATION_SCALE') J[2] = grow; else if (model === 'LOCATION_ROTATION_SCALE') { J[2] = turn; J[3] = grow; } else if (free >= 6) {
        J[2] = (gx * u) / d; J[3] = (gx * v) / d; J[4] = (gy * u) / d; J[5] = (gy * v) / d;
        if (free === 8) { J[6] = (-grow * u) / d; J[7] = (-grow * v) / d; }
      }
      if (normalize) { J[free] = value; J[free + 1] = 1; }
      const error = wanted[i] - gain * value - lift;
      for (let r = 0; r < size; r++) { m[r][size] += J[r] * error; for (let c = 0; c < size; c++) m[r][c] += J[r] * J[c]; }
    }
    const kept = m.map((r) => [...r]);
    let better = false;
    let shift = 0;
    for (let attempt = 0; attempt < 12 && damping < 1e4; attempt++) {
      const trial = kept.map((r, i) => r.map((x, c) => (c === i ? x * (1 + damping) + 1e-9 : x)));
      const s = solveSmall(trial, size);
      if (s) {
        const q = [...p];
        q[0] += s[0]; q[1] += s[1];
        if (free === 3 || free === 4) {
          const [angle, scale] = model === 'LOCATION_SCALE' ? [0, Math.exp(s[2])] : [s[2], free === 4 ? Math.exp(s[3]) : 1];
          const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
          [q[2], q[3], q[4], q[5]] = [cos * p[2] - sin * p[4], cos * p[3] - sin * p[5], sin * p[2] + cos * p[4], sin * p[3] + cos * p[5]];
        } else for (let c = 2; c < free; c++) q[c] += s[c];
        const next = look(q);
        if (next > score) { shift = Math.hypot(q[0] - p[0], q[1] - p[1]); better = next - score > 1e-9; p = q; score = next; damping *= 0.2; break; }
      }
      damping = Math.max(damping * 10, 1e-6);
    }
    if (!better || (shift < 1e-4 && round > 3 && score > (normalize ? 0.9999999 : -1e-5))) break;
  }
  // A jump far from the best whole step is the search going astray, not a better answer.
  const astray = Math.hypot(p[0] - start[0], p[1] - start[1]);
  if (prepass ? astray > 4 : p[0] < near[0] + search[0] || p[0] > near[0] + search[2] || p[1] < near[1] + search[1] || p[1] > near[1] + search[3]) { p = start; score = best.score; } else if (!normalize) { look(p); score = correlation(wanted, sample); }
  return { place: [p[0], p[1]], warp: [p[2], p[3], 0, p[4], p[5], 0, p[6], p[7], 1], score };
}

/** The frame a track is compared with on its way from a frame: the last marker set by hand, or just the frame before. */
export function referenceFrame(track, from, direction = 1) {
  if ((track.match ?? 'KEYFRAME') === 'PREVIOUS') return from;
  const keys = Object.keys(track.keys ?? {}).map(Number).filter((f) => track.points[f] && (direction > 0 ? f <= from : f >= from));
  return keys.length ? keys.reduce((a, b) => (Math.abs(b - from) < Math.abs(a - from) ? b : a)) : from;
}
/**
 * Follows a track from one frame to a neighbour, adding its marker there. `frameAt(n)` gives { width, height, luma, rgba? } for both
 * and for the reference frame. Returns the score, or null when it is lost: a lost track is better than a wrong one.
 */
export function followStep(track, frameAt, from, to) {
  const place = markerAt(track, from);
  if (!place || (track.keys?.[to] && markerAt(track, to))) return null; // A marker set by hand is never moved by tracking.
  const s = trackSettings(track);
  const reference = referenceFrame(track, from, to - from);
  const [first, second] = [frameAt(reference), frameAt(to)];
  if (!first || !second) return null;
  const quad = patternAt(track, reference);
  const warp = reference === from ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : fitHomography(quad, patternAt(track, from));
  if (!warp) return null;
  const hit = findPattern(brightness(first, s), brightness(second, s), maskedGrid(track, quad), track.points[reference], warp, place, s.search, s);
  if (!hit || hit.score < s.minCorrelation) return null;
  const [x, y] = hit.place;
  const edge = s.margin ?? 0;
  if (x < edge || y < edge || x > second.width - edge || y > second.height - edge) return null;
  if (track.keys?.[to]) delete track.keys[to];
  if (track.off?.[to]) delete track.off[to];
  track.points[to] = [x, y];
  if (s.model !== 'LOCATION') { track.shapes ??= { [reference]: quad.map((p) => [...p]) }; track.shapes[to] = quad.map((p) => applyHomography(hit.warp, p)); }
  (track.scores ??= {})[to] = Math.round(hit.score * 1e4) / 1e4;
  track.score = hit.score;
  return hit.score;
}
/** Follows a track over a run of frames; stops before a marker set by hand. Returns how many frames were added. */
export function followTrack(track, frameAt, from, to) {
  const step = to >= from ? 1 : -1;
  let added = 0;
  for (let f = from; f !== to; f += step) { if (followStep(track, frameAt, f, f + step) == null) break; added++; }
  return added;
}
/** The frame a marker is refined against: the nearest one set by hand before it, or after it; failing that, the nearest marker. */
export function refineReference(track, frame, backwards = false) {
  const side = trackFrames(track).filter((f) => (backwards ? f > frame : f < frame));
  const keys = side.filter((f) => track.keys?.[f]);
  const all = keys.length ? keys : side;
  return all.length ? all.reduce((a, b) => (Math.abs(b - frame) < Math.abs(a - frame) ? b : a)) : null;
}
/** Moves the marker of a frame onto what its reference shows. */
export function refineMarker(track, frameAt, frame, backwards = false) {
  const reference = refineReference(track, frame, backwards);
  if (reference == null || !track.points[frame]) return null;
  const s = trackSettings(track);
  const [first, second] = [frameAt(reference), frameAt(frame)];
  if (!first || !second) return null;
  const quad = patternAt(track, reference);
  const warp = fitHomography(quad, patternAt(track, frame));
  const hit = warp && findPattern(brightness(first, s), brightness(second, s), maskedGrid(track, quad), track.points[reference], warp, track.points[frame], [-6, -6, 6, 6], s);
  if (!hit) return null;
  track.points[frame] = hit.place;
  if (s.model !== 'LOCATION') { track.shapes ??= { [reference]: quad.map((p) => [...p]) }; track.shapes[frame] = quad.map((p) => applyHomography(hit.warp, p)); }
  return hit.score;
}

/**
 * Corners worth tracking: places whose surroundings change in every direction, strongest first. `threshold` is a share of the
 * strongest; none is nearer than `distance` to another or to `taken`, nor than `margin` to the picture's edge. `placement`: INSIDE or OUTSIDE
 * of the `areas`, or anywhere in the FRAME.
 */
export function detectFeatures(frame, { threshold = 0.05, distance = 60, margin = 16, count = 100, taken = [], placement = 'FRAME', areas = [] } = {}) {
  const { width: w, height: h, data } = brightness(frame, {});
  const score = new Float32Array(w * h);
  // Sums over the rows first, then down the columns, keep the window's cost apart from its size.
  const r = 3;
  const part = [0, 1, 2].map(() => new Float32Array(w * h));
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const o = y * w + x; const [gx, gy] = [(data[o + 1] - data[o - 1]) / 2, (data[o + w] - data[o - w]) / 2]; part[0][o] = gx * gx; part[1][o] = gx * gy; part[2][o] = gy * gy; }
  const sum = part.map((p) => {
    const row = new Float32Array(w * h);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = r; x < w - r; x++) { let s = 0; for (let k = -r; k <= r; k++) s += p[y * w + x + k]; row[y * w + x] = s; }
    for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) { let s = 0; for (let k = -r; k <= r; k++) s += row[(y + k) * w + x]; out[y * w + x] = s; }
    return out;
  });
  const edge = Math.max(r + 1, Math.round(margin));
  let top = 0;
  for (let y = edge; y < h - edge; y++) for (let x = edge; x < w - edge; x++) { const o = y * w + x; const [a, b, c] = [sum[0][o], sum[1][o], sum[2][o]]; const e = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b); score[o] = e; if (e > top) top = e; }
  if (top < 1) return [];
  const found = [];
  for (let y = edge; y < h - edge; y++) for (let x = edge; x < w - edge; x++) {
    const o = y * w + x;
    const s = score[o];
    if (s < threshold * top || s < score[o - 1] || s <= score[o + 1] || s < score[o - w] || s <= score[o + w]) continue;
    if (placement !== 'FRAME' && insideArea(areas, x + 0.5, y + 0.5) !== (placement === 'INSIDE')) continue;
    found.push([s, x + 0.5, y + 0.5]);
  }
  found.sort((a, b) => b[0] - a[0]);
  const kept = [];
  const near = [...taken];
  for (const [, x, y] of found) {
    if (kept.length >= count) break;
    if (near.some((p) => Math.hypot(p[0] - x, p[1] - y) < distance)) continue;
    kept.push([x, y]);
    near.push([x, y]);
  }
  return kept;
}

// ─────────────── planes

/** A plane through at least 4 tracks: the box round them at a frame, carried to the others by how the tracks move. */
export function createPlane(clip, tracks, frame) {
  const places = tracks.map((t) => markerAt(t, frame)).filter(Boolean);
  if (places.length < 4) return null;
  clip.planes ??= [];
  const [xs, ys] = [0, 1].map((k) => places.map((p) => p[k]));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const plane = { id: newId('pln'), name: nextName(clip.planes, 'Plane Track'), tracks: tracks.map((t) => t.id), keys: { [frame]: corners }, corners: {}, image: null, opacity: 1, hide: false };
  clip.planes.push(plane);
  solvePlane(clip, plane);
  return plane;
}
/** The homography between two frames from the tracks of a plane; null with fewer than 4 in common. Ones that disagree are left out. */
function planeMotion(tracks, a, b) {
  let pairs = tracks.map((t) => [markerAt(t, a), markerAt(t, b)]).filter(([p, q]) => p && q);
  if (pairs.length < 4) return null;
  let H = null;
  for (let round = 0; round < 4; round++) {
    H = fitHomography(pairs.map(([p]) => p), pairs.map(([, q]) => q));
    if (!H || pairs.length < 6) break;
    const off = pairs.map(([p, q]) => { const u = applyHomography(H, p); return Math.hypot(u[0] - q[0], u[1] - q[1]); });
    const limit = Math.max(1, 3 * [...off].sort((x, y) => x - y)[off.length >> 1]);
    const kept = pairs.filter((_, i) => off[i] <= limit);
    if (kept.length < 5 || kept.length === pairs.length) break;
    pairs = kept;
  }
  return H;
}
/** Works out a plane's corners at every frame its tracks reach, from the corners set by hand; between two of those it blends. */
export function solvePlane(clip, plane) {
  const tracks = plane.tracks.map((id) => clip.tracks.find((t) => t.id === id)).filter(Boolean);
  const keys = Object.keys(plane.keys).map(Number).sort((a, b) => a - b);
  const frames = [...new Set(tracks.flatMap(trackFrames))].sort((a, b) => a - b);
  const runs = keys.map((key) => {
    const run = { [key]: plane.keys[key] };
    for (const direction of [1, -1]) {
      // Straight from the set frame while 4 tracks last that long, else a frame at a time.
      const order = direction > 0 ? frames.filter((f) => f > key) : frames.filter((f) => f < key).reverse();
      let previous = key;
      for (const f of order) {
        const far = planeMotion(tracks, key, f);
        const step = far ? null : planeMotion(tracks, previous, f);
        if (!far && !step) break;
        run[f] = far ? plane.keys[key].map((p) => applyHomography(far, p)) : run[previous].map((p) => applyHomography(step, p));
        previous = f;
      }
    }
    return run;
  });
  const corners = {};
  for (const f of new Set([...frames, ...keys])) {
    const after = keys.findIndex((k) => k >= f);
    const [i, j] = after < 0 ? [keys.length - 1, keys.length - 1] : keys[after] === f || after === 0 ? [after, after] : [after - 1, after];
    const [a, b] = [runs[i]?.[f], runs[j]?.[f]];
    if (a && b && i !== j) { const k = (f - keys[i]) / (keys[j] - keys[i]); corners[f] = a.map((p, n) => [p[0] + (b[n][0] - p[0]) * k, p[1] + (b[n][1] - p[1]) * k]); } else if (a ?? b) corners[f] = (a ?? b).map((p) => [...p]);
  }
  plane.corners = corners;
  return corners;
}
/** Sets a plane's corners by hand at a frame, and carries them along. */
export function setPlaneCorners(clip, plane, frame, corners) { plane.keys[frame] = corners.map((p) => [...p]); solvePlane(clip, plane); }

/**
 * A picture laid on four corners ([x, y] in pixels: upper left, upper right, lower right, lower left), in perspective. `image` and
 * the result are { width, height, data } with four floats a pixel. Returns { image, plane }: the laid picture, with its share of
 * each pixel as alpha (its colours multiplied by it), and that share alone.
 */
export function warpToCorners(image, corners, width, height) {
  const out = new Float32Array(width * height * 4);
  const cover = fillCoverage([corners], width, height);
  const H = fitHomography(corners, [[0, 0], [image.width, 0], [image.width, image.height], [0, image.height]]);
  if (!H) return { image: { width, height, data: out }, plane: cover };
  const { width: w, height: h, data } = image;
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[0]))));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(...corners.map((p) => p[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((p) => p[1]))));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(...corners.map((p) => p[1]))));
  // A picture larger than its place is read several times a pixel, or fine detail would flicker.
  const area = Math.abs(corners.reduce((s, p, i) => { const q = corners[(i + 1) % 4]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const n = Math.max(1, Math.min(4, Math.ceil(Math.sqrt((w * h) / Math.max(1, area)) - 0.2)));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const share = cover[y * width + x];
    if (!share) continue;
    const o = (y * width + x) * 4;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const [px, py] = [x + (i + 0.5) / n, y + (j + 0.5) / n];
      const d = H[6] * px + H[7] * py + H[8];
      const u = Math.max(0, Math.min(w - 1, (H[0] * px + H[1] * py + H[2]) / d - 0.5));
      const v = Math.max(0, Math.min(h - 1, (H[3] * px + H[4] * py + H[5]) / d - 0.5));
      const [a, b] = [Math.min(Math.floor(u), Math.max(0, w - 2)), Math.min(Math.floor(v), Math.max(0, h - 2))];
      const [fx, fy] = [u - a, v - b];
      const s = (b * w + a) * 4;
      const [right, down] = [w > 1 ? 4 : 0, h > 1 ? w * 4 : 0];
      for (let c = 0; c < 4; c++) out[o + c] += ((data[s + c] * (1 - fx) + data[s + right + c] * fx) * (1 - fy) + (data[s + down + c] * (1 - fx) + data[s + down + right + c] * fx) * fy) * (share / (n * n));
    }
  }
  return { image: { width, height, data: out }, plane: cover };
}

// ─────────────── stabilization

/**
 * `use` false leaves the picture as it is. The added turn and scale go `around` the middle of the TRACKS, where the picture is held, or around the
 * MIDDLE of the picture, as in documents that do not say.
 */
export const defaultStabilization = () => ({ use: true, around: 'TRACKS', tracks: null, rotationTracks: null, anchor: 0, useRotation: false, useScale: false, autoscale: false, maxScale: 2, influenceLocation: 1, influenceRotation: 1, influenceScale: 1, offsetX: 0, offsetY: 0, angle: 0, scale: 1 });
export const stabilizationSettings = (clip) => ({ ...defaultStabilization(), ...(clip?.stabilization ? { around: 'MIDDLE', ...clip.stabilization } : {}) });

/** Every chosen track's rest place: where it is at the anchor frame, or where it would be, by the tracks already placed. */
function restPlaces(tracks, anchor, motion) {
  const rest = new Map();
  for (const t of tracks) { const p = markerAt(t, anchor); if (p) rest.set(t.id, p); }
  if (!rest.size) for (const t of tracks) { const f = trackFrames(t).find((x) => markerAt(t, x)); if (f != null) { rest.set(t.id, markerAt(t, f)); break; } }
  for (let found = true; found && rest.size < tracks.length;) {
    found = false;
    for (const t of tracks) {
      if (rest.has(t.id)) continue;
      const frames = trackFrames(t).filter((f) => markerAt(t, f) && tracks.some((o) => rest.has(o.id) && markerAt(o, f)));
      if (!frames.length) continue;
      const f = frames.reduce((a, b) => (Math.abs(b - anchor) < Math.abs(a - anchor) ? b : a));
      rest.set(t.id, apply(motion(f, rest), markerAt(t, f)));
      found = true;
    }
  }
  return rest;
}
const apply = (m, [x, y]) => [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]];
const invertAffine = (m) => { const d = m[0] * m[4] - m[1] * m[3]; const [a, b, c, e] = [m[4] / d, -m[1] / d, -m[3] / d, m[0] / d]; return [a, b, -(a * m[2] + b * m[5]), c, e, -(c * m[2] + e * m[5])]; };

const steadyWeight = (t) => t.steadyWeight ?? 1;
/** The turn, growth and move that bring the tracks back to their rest at a frame, in full: [a, b, tx, c, d, ty]. */
function holdStill(place, turn, rest, frame, s) {
  const seen = place.filter((t) => rest.has(t.id) && markerAt(t, frame));
  if (!seen.length) return null;
  // Each track counts by its own weight; with none left over they all count alike.
  const share = seen.some((t) => steadyWeight(t) > 0) ? steadyWeight : () => 1;
  const all = seen.reduce((sum, t) => sum + share(t), 0);
  const mean = (at) => [0, 1].map((k) => seen.reduce((sum, t) => sum + at(t)[k] * share(t), 0) / all);
  const [now, then] = [mean((t) => markerAt(t, frame)), mean((t) => rest.get(t.id))];
  let [angle, grow] = [0, 1];
  const arms = turn.filter((t) => rest.has(t.id) && markerAt(t, frame));
  if ((s.useRotation || s.useScale) && arms.length) {
    // The farther a track is from the middle, the surer it tells the turn; close to it a pixel of noise would be a large one.
    const high = s.height || 1;
    const bias = high / 100;
    let [sum, turned, grown] = [0, 0, 0];
    for (const t of arms) {
      const [p, r] = [markerAt(t, frame), rest.get(t.id)];
      const [ax, ay, bx, by] = [p[0] - now[0], p[1] - now[1], r[0] - then[0], r[1] - then[1]];
      const [near, far] = [Math.hypot(ax, ay), Math.hypot(bx, by)];
      const weight = steadyWeight(t) * (1 - Math.exp(-((near / high) ** 2)));
      if (!(weight > 1e-12)) continue;
      sum += weight;
      turned += weight * Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
      grown += weight * Math.log((far + bias) / (near + bias));
    }
    if (sum) { if (s.useRotation) angle = turned / sum; if (s.useScale) grow = Math.exp(grown / sum); }
  }
  angle *= s.influenceRotation;
  grow = grow ** s.influenceScale;
  const [c, d] = [Math.cos(angle) * grow, Math.sin(angle) * grow];
  // Round the tracks' middle: that is the place known to be still.
  const to = [0, 1].map((k) => now[k] + (then[k] - now[k]) * s.influenceLocation);
  return { matrix: [c, -d, to[0] - (c * now[0] - d * now[1]), d, c, to[1] - (d * now[0] + c * now[1])], angle, grow, now, to };
}

/** All a clip's stabilization at once: frame → { matrix, angle, scale, x, y }. `matrix` takes a place of the clip to where it is shown. */
export function stabilizationPath(clip) {
  const s = { ...stabilizationSettings(clip), height: clip.height };
  const pick = (ids) => (ids?.length ? ids.map((id) => clip.tracks.find((t) => t.id === id)).filter(Boolean) : null);
  const place = pick(s.tracks) ?? clip.tracks;
  const turn = pick(s.rotationTracks) ?? place;
  const all = [...new Set([...place, ...turn])];
  const full = { ...s, influenceLocation: 1, influenceRotation: 1, influenceScale: 1 };
  const rest = restPlaces(all, s.anchor, (f, known) => holdStill(place, turn, known, f, full)?.matrix ?? [1, 0, 0, 0, 1, 0]);
  const path = new Map();
  for (const f of new Set(all.flatMap(trackFrames))) { const held = holdStill(place, turn, rest, f, s); if (held) path.set(f, held); }
  const { width: w = 0, height: h = 0 } = clip;
  if (!s.use) return new Map();
  if (s.around === 'TRACKS') return aroundTracks(path, s, w, h);
  // How much larger the picture must be for its edges never to show.
  let zoom = 1;
  if (s.autoscale && w && h) {
    for (const { matrix } of path.values()) {
      const back = invertAffine(matrix);
      const c = apply(back, [w / 2, h / 2]);
      let t = 1;
      for (const corner of [[0, 0], [w, 0], [w, h], [0, h]]) {
        const q = apply(back, corner);
        [[c[0], q[0], w], [c[1], q[1], h]].forEach(([from, to, size]) => { if (to < 0) t = Math.min(t, from / (from - to)); if (to > size) t = Math.min(t, (size - from) / (to - from)); });
      }
      zoom = Math.max(zoom, t > 0 ? 1 / t : Infinity);
    }
    zoom = Math.min(zoom, Math.max(1, s.maxScale));
  }
  const out = new Map();
  const [cos, sin] = [Math.cos(s.angle) * s.scale * zoom, Math.sin(s.angle) * s.scale * zoom];
  const aim = [cos, -sin, w / 2 + s.offsetX - (cos * w - sin * h) / 2, sin, cos, h / 2 + s.offsetY - (sin * w + cos * h) / 2];
  for (const [f, { matrix: m, angle, grow }] of path) {
    const matrix = [aim[0] * m[0] + aim[1] * m[3], aim[0] * m[1] + aim[1] * m[4], aim[0] * m[2] + aim[1] * m[5] + aim[2], aim[3] * m[0] + aim[4] * m[3], aim[3] * m[1] + aim[4] * m[4], aim[3] * m[2] + aim[4] * m[5] + aim[5]];
    const middle = apply(matrix, [w / 2, h / 2]);
    out.set(f, { matrix, angle: angle + s.angle, scale: grow * s.scale * zoom, x: middle[0] - w / 2, y: middle[1] - h / 2 });
  }
  return out;
}
/** The path with the added move, turn and scale round where the tracks are held; hiding the edges settles the scale instead. */
function aroundTracks(path, s, w, h) {
  const placed = (held, scale) => {
    const [c, d] = [Math.cos(held.angle + s.angle) * held.grow * scale, Math.sin(held.angle + s.angle) * held.grow * scale];
    const { now, to } = held;
    return [c, -d, to[0] + s.offsetX - (c * now[0] - d * now[1]), d, c, to[1] + s.offsetY - (d * now[0] + c * now[1])];
  };
  let { scale } = s;
  if (s.autoscale && w && h) {
    // As the scale grows each corner of the frame sees a place nearer the held one: the first at which all see the picture.
    let t = 1;
    for (const held of path.values()) {
      const back = invertAffine(placed(held, 1));
      for (const corner of [[0, 0], [w, 0], [w, h], [0, h]]) apply(back, corner).forEach((to, k) => { const [from, size] = [held.now[k], k ? h : w]; if (to < 0) t = Math.min(t, from / (from - to)); if (to > size) t = Math.min(t, (size - from) / (to - from)); });
    }
    scale = Math.min(t > 0 ? 1 / t : Infinity, Math.max(1, s.maxScale));
  }
  const out = new Map();
  for (const [f, held] of path) {
    const matrix = placed(held, scale);
    const middle = apply(matrix, [w / 2, h / 2]);
    out.set(f, { matrix, angle: held.angle + s.angle, scale: held.grow * scale, x: middle[0] - w / 2, y: middle[1] - h / 2 });
  }
  return out;
}
const STILL = { matrix: [1, 0, 0, 0, 1, 0], angle: 0, scale: 1, x: 0, y: 0 };
/** One frame of it; beyond the tracks the nearest frame that has them holds. */
export function stabilizationAt(clip, frame, path = stabilizationPath(clip)) {
  if (path.has(frame)) return path.get(frame);
  let best = null;
  for (const f of path.keys()) if (best == null || Math.abs(f - frame) < Math.abs(best - frame)) best = f;
  return best == null ? STILL : path.get(best);
}
/** A picture moved by a matrix that takes its places to where they are shown. Bytes or floats, four a pixel; clear outside. */
export function moveImage(image, matrix, { filter = 'BILINEAR', invert = false } = {}) {
  const { width: w, height: h, data } = image;
  const m = invert ? matrix : invertAffine(matrix);
  const out = new data.constructor(data.length);
  const round = data instanceof Uint8Array ? 0.5 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [px, py] = [m[0] * (x + 0.5) + m[1] * (y + 0.5) + m[2] - 0.5, m[3] * (x + 0.5) + m[4] * (y + 0.5) + m[5] - 0.5];
    const o = (y * w + x) * 4;
    if (filter === 'NEAREST') { const [a, b] = [Math.round(px), Math.round(py)]; if (a >= 0 && b >= 0 && a < w && b < h) for (let c = 0; c < 4; c++) out[o + c] = data[(b * w + a) * 4 + c]; continue; }
    const [x0, y0] = [Math.floor(px + 1e-6), Math.floor(py + 1e-6)];
    if (!(x0 >= -1 && y0 >= -1 && x0 < w && y0 < h)) continue;
    const [fx, fy] = [Math.max(0, px - x0), Math.max(0, py - y0)];
    for (let c = 0; c < 4; c++) {
      let s = 0;
      if (y0 >= 0) { if (x0 >= 0) s += data[(y0 * w + x0) * 4 + c] * (1 - fx) * (1 - fy); if (x0 + 1 < w) s += data[(y0 * w + x0 + 1) * 4 + c] * fx * (1 - fy); }
      if (y0 + 1 < h) { if (x0 >= 0) s += data[((y0 + 1) * w + x0) * 4 + c] * (1 - fx) * fy; if (x0 + 1 < w) s += data[((y0 + 1) * w + x0 + 1) * 4 + c] * fx * fy; }
      out[o + c] = s + round;
    }
  }
  return { width: w, height: h, data: out };
}

