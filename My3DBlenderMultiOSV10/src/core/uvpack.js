// Packing: parts of a UV map moved, turned and scaled to fill a square without lying over each other. Parts are packed by their outlines, as masks
// of small cells, or by their boxes when there are many.
import { v3 } from './mesh.js';
import { boxOf, mapUVs } from './uvedit.js';
import { areaUVOf, earsOf, overlapPairs, selectedUVFaces, uvIslandsOf } from './uvsel.js';

const QUARTER = Math.PI / 2;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export function hullOf(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = (list) => { const out = []; for (const q of list) { while (out.length > 1 && cross(out.at(-2), out.at(-1), q) <= 1e-14) out.pop(); out.push(q); } out.pop(); return out; };
  return [...half(p), ...half(p.reverse())];
}
const turned = (p, a) => { const [c, s] = [Math.cos(a), Math.sin(a)]; return [p[0] * c - p[1] * s, p[0] * s + p[1] * c]; };

/** The turn that gives a shape its smallest box. `lay`: 'X' lies, 'Y' stands, null either. */
export function bestTurn(points, lay = null) {
  const hull = hullOf(points);
  let best = { area: Infinity, angle: 0 };
  const tryAt = (angle) => {
    const [lo, hi] = boxOf(hull.map((p) => turned(p, angle)));
    const [w, h] = [hi[0] - lo[0], hi[1] - lo[1]];
    if (w * h < best.area * (1 - 1e-6)) best = { area: w * h, angle, w, h };
  };
  tryAt(0);
  hull.forEach((p, i) => { const q = hull[(i + 1) % hull.length]; if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-12) { let a = -Math.atan2(q[1] - p[1], q[0] - p[0]) % QUARTER; if (a > QUARTER / 2) a -= QUARTER; if (a <= -QUARTER / 2) a += QUARTER; tryAt(a); } });
  if ((lay === 'X' && best.h > best.w * (1 + 1e-9)) || (lay === 'Y' && best.w > best.h * (1 + 1e-9))) best.angle += QUARTER;
  return best.angle;
}

// ─────────────── boxes

/** Boxes [w, h] into a width, lowest and then leftmost place first (the skyline). Returns places and the height used, or null above `limit`. */
function skyline(boxes, width, limit = Infinity) {
  let line = [[0, 0, width]]; // x, y, width
  const out = new Array(boxes.length);
  let top = 0;
  for (const { n, w, h } of boxes) {
    let best = null;
    for (let i = 0; i < line.length; i++) {
      const x = line[i][0];
      if (x + w > width + 1e-9) break;
      let y = 0;
      for (let j = i, left = w; left > 1e-12 && j < line.length; j++) { y = Math.max(y, line[j][1]); left -= line[j][2]; }
      if (!best || y < best.y - 1e-12) best = { x, y };
    }
    if (!best || best.y + h > limit + 1e-9) return null;
    out[n] = [best.x, best.y];
    top = Math.max(top, best.y + h);
    const next = [];
    for (const [x, y, w2] of line) {
      if (x + w2 <= best.x + 1e-12 || x >= best.x + w - 1e-12) { next.push([x, y, w2]); continue; }
      if (x < best.x) next.push([x, y, best.x - x]);
      if (x + w2 > best.x + w + 1e-12) next.push([best.x + w, y, x + w2 - best.x - w]);
    }
    next.push([best.x, best.y + h, w]);
    line = next.sort((a, b) => a[0] - b[0]);
  }
  return { places: out, top };
}
const ORDERS = [(a, b) => b.h - a.h || b.w - a.w, (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h), (a, b) => b.w - a.w || b.h - a.h, (a, b) => b.w * b.h - a.w * a.h, (a, b) => b.w + b.h - a.w - a.h];
/** The largest scale at which the boxes go into w × h. `grow(scale)`: boxes at that scale. Returns { scale, places, boxes }. */
function fitBoxes(make, w, h, high, steps = 22) {
  const attempt = (scale) => {
    const list = make(scale);
    if (!list) return null;
    for (const order of ORDERS) { const sorted = list.map((b, n) => ({ ...b, n })).sort(order); const r = skyline(sorted, w, h); if (r) return { scale, places: r.places, boxes: list }; const u = skyline(sorted.map((b) => ({ n: b.n, w: b.h, h: b.w })), h, w); if (u) return { scale, places: u.places.map(([x, y]) => [y, x]), boxes: list }; }
    return null;
  };
  let best = attempt(high);
  if (best) return best;
  let [lo, hi] = [0, high];
  for (let i = 0; i < steps; i++) { const mid = (lo + hi) / 2; const r = attempt(mid); if (r) { best = r; lo = mid; } else hi = mid; }
  // A larger size may fit where a smaller one did not.
  for (let k = 12; best && k > 0; k--) { const r = attempt(Math.min(high, best.scale * (1 + k * 0.015))); if (r) return r; }
  return best;
}

// ─────────────── outlines as masks

class Board {
  constructor(w, h) { this.w = w; this.h = h; this.words = (w >> 5) + 2; this.bits = new Uint32Array(this.words * h); }
  set(x0, x1, y) { for (let x = Math.max(0, x0); x < Math.min(this.w, x1);) { const end = Math.min(x1, this.w, (x | 31) + 1); const n = end - x; this.bits[y * this.words + (x >> 5)] |= (n === 32 ? 0xffffffff : ((1 << n) - 1)) << (x & 31); x = end; } }
}
/** The cells a shape touches, widened by `pad` cells. */
function maskOf(tris, cell, pad) {
  const [lo, hi] = boxOf(tris.flat());
  const [w, h] = [Math.ceil((hi[0] - lo[0]) / cell + pad * 2 + 1e-9) || 1, Math.ceil((hi[1] - lo[1]) / cell + pad * 2 + 1e-9) || 1];
  const left = new Float64Array(h).fill(Infinity);
  const runs = Array.from({ length: h }, () => []);
  for (const t of tris) {
    const p = t.map(([x, y]) => [(x - lo[0]) / cell + pad, (y - lo[1]) / cell + pad]);
    const [y0, y1] = [Math.max(0, Math.floor(Math.min(...p.map((q) => q[1])) - pad)), Math.min(h - 1, Math.floor(Math.max(...p.map((q) => q[1])) + pad))];
    for (let y = y0; y <= y1; y++) {
      // The part of the triangle within reach of this row of cells.
      const [a, b] = [y - pad, y + 1 + pad];
      let [x0, x1] = [Infinity, -Infinity];
      for (let i = 0; i < 3; i++) {
        const [q, r] = [p[i], p[(i + 1) % 3]];
        if (q[1] >= a && q[1] <= b) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); }
        for (const at of [a, b]) if ((q[1] < at) !== (r[1] < at)) { const x = q[0] + ((r[0] - q[0]) * (at - q[1])) / (r[1] - q[1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
      }
      if (x0 > x1) continue;
      runs[y].push([Math.max(0, Math.floor(x0 - pad + 1e-9)), Math.min(w, Math.ceil(x1 + pad - 1e-9))]);
    }
  }
  const board = new Board(w, h);
  runs.forEach((list, y) => { for (const [x0, x1] of list) { board.set(x0, Math.max(x0 + 1, x1), y); left[y] = Math.min(left[y], x0); } });
  return { w, h, words: (w + 31) >> 5, row: board.words, bits: board.bits, lo, pad };
}
/** Whether a mask meets what is on the board at a place. */
function hits(board, mask, x, y, first) {
  const [shift, at] = [x & 31, x >> 5];
  const test = (r) => {
    const base = (y + r) * board.words + at;
    for (let k = 0; k < mask.words; k++) {
      const bits = mask.bits[r * mask.row + k];
      if (!bits) continue;
      if (board.bits[base + k] & (bits << shift)) return true;
      if (shift && board.bits[base + k + 1] & (bits >>> (32 - shift))) return true;
    }
    return false;
  };
  // The row that was in the way last time is the likeliest to be again.
  if (first.row < mask.h && test(first.row)) return true;
  for (let r = 0; r < mask.h; r++) if (r !== first.row && test(r)) { first.row = r; return true; }
  return false;
}
function stamp(board, mask, x, y) {
  const [shift, at] = [x & 31, x >> 5];
  for (let r = 0; r < mask.h; r++) for (let k = 0; k < mask.words; k++) {
    const bits = mask.bits[r * mask.row + k];
    if (!bits) continue;
    const base = (y + r) * board.words + at + k;
    board.bits[base] |= bits << shift;
    if (shift) board.bits[base + 1] |= bits >>> (32 - shift);
  }
}

/**
 * Finds places for shapes in a w × h field at one scale. `shapes`: [{ turns: [{ angle, tris }], area }], biggest first. Returns per shape
 * { angle, at: [x, y] of its low corner }, or null when one does not fit.
 */
function placeShapes(shapes, w, h, scale, pad, cells, held) {
  const cell = Math.max(w, h) / cells;
  const board = new Board(Math.round(w / cell), Math.round(h / cell));
  if (held.length) { const full = maskOf([...held.flat(), [[0, 0], [0, 0], [0, 0]], [[w, h], [w, h], [w, h]]], cell, 0); for (let y = 0; y < Math.min(board.h, full.h); y++) for (let x = 0; x < Math.min(board.w, full.w); x++) if (full.bits[y * full.row + (x >> 5)] & (1 << (x & 31)) && !(x === 0 && y === 0)) board.set(x, x + 1, y); }
  const out = [];
  const memory = new Map();
  for (const shape of shapes) {
    let best = null;
    for (const turn of shape.turns) {
      const mask = maskOf(turn.tris.map((t) => t.map((p) => [p[0] * scale, p[1] * scale])), cell, pad / cell);
      if (mask.w > board.w || mask.h > board.h) continue;
      const key = `${turn.key}`;
      const first = { row: 0 };
      const from = memory.get(key) ?? 0;
      search: for (let y = from; y + mask.h <= board.h; y++) {
        if (best && y + mask.h > best.top) break;
        for (let x = 0; x + mask.w <= board.w; x++) if (!hits(board, mask, x, y, first)) {
          const top = y + mask.h;
          if (!best || top < best.top || (top === best.top && x < best.x)) best = { x, y, top, mask, turn };
          break search;
        }
      }
    }
    if (!best) return null;
    stamp(board, best.mask, best.x, best.y);
    memory.set(`${best.turn.key}`, best.y);
    out.push({ angle: best.turn.angle, at: [best.x * cell + pad, best.y * cell + pad] });
  }
  return out;
}

/**
 * Packs islands (lists of faces) of a map into a box { x, y, w, h }. Islands in `fixed` stay and take up room; `keepScale` and `keepTurn` hold islands
 * that may move but not be scaled or turned. Returns the scale used.
 */
export function packInto(mesh, islands, box, { rotate = true, rotateMethod = 'ANY', scale = true, marginMethod = 'SCALED', margin = 0.001, shape = 'CONCAVE', fixed = [], keepScale = new Set(), keepTurn = new Set() } = {}) {
  if (!islands.length) return 1;
  const parts = islands.map((faces, n) => {
    const points = faces.flatMap((f) => mesh.uvs[f]);
    const own = rotate && !keepTurn.has(n);
    const base = own && rotateMethod !== 'CARDINAL' ? bestTurn(points, rotateMethod === 'AXIS_ALIGNED_X' ? 'X' : rotateMethod === 'AXIS_ALIGNED_Y' ? 'Y' : null) : 0;
    const extra = !own || rotateMethod.length > 12 ? [0] : shape === 'AABB' ? [0, QUARTER] : [0, QUARTER, 2 * QUARTER, 3 * QUARTER];
    const ring = shape === 'AABB' ? null : shape === 'CONVEX' ? hullOf(points) : null;
    const tris = shape === 'AABB' ? null : ring ? ring.slice(2).map((_, i) => [ring[0], ring[i + 1], ring[i + 2]]) : faces.flatMap((f) => earsOf(mesh.uvs[f]).map((t) => t.map((i) => mesh.uvs[f][i])));
    const turns = extra.map((a) => {
      const angle = base + a;
      const turn = (p) => (angle ? turned(p, angle) : p);
      const [lo, hi] = boxOf(points.map(turn));
      const size = [hi[0] - lo[0], hi[1] - lo[1]];
      const flat = tris ? tris.map((t) => t.map((p) => { const q = turn(p); return [q[0] - lo[0], q[1] - lo[1]]; })) : [[[0, 0], [size[0], 0], size], [[0, 0], size, [0, size[1]]]];
      return { angle, lo, size, tris: flat, key: '' };
    });
    for (const t of turns) t.key = `${t.size.map((x) => x.toPrecision(5)).join()},${t.tris.length},${(t.tris[0] ?? []).flat().map((x) => x.toPrecision(4)).join()}`;
    const area = faces.reduce((s, f) => s + Math.abs(areaUVOf(mesh.uvs[f])), 0);
    return { n, faces, turns, area, bulk: turns[0].size[0] * turns[0].size[1], held: keepScale.has(n) };
  });
  const free = [...parts].sort((a, b) => b.bulk - a.bulk || a.n - b.n);
  const held = fixed.map((faces) => faces.flatMap((f) => earsOf(mesh.uvs[f]).map((t) => t.map((i) => [mesh.uvs[f][i][0] - box.x, mesh.uvs[f][i][1] - box.y]))));
  // The gap round each island at a scale: a share of the whole, of the islands' own size, or as it is.
  const spread = 0.1 * parts.reduce((s, p) => s + Math.sqrt(p.bulk), 0);
  const padAt = (s) => (marginMethod === 'SCALED' ? margin * s * spread : marginMethod === 'ADD' ? margin * s : margin);
  const total = parts.reduce((s, p) => s + p.bulk, 0) || 1e-12;
  const widest = Math.min(...free.map((p) => Math.max(...p.turns.map((t) => Math.min(box.w / (t.size[0] || 1e-12), box.h / (t.size[1] || 1e-12))))));
  const high = scale ? Math.min(widest, shape === 'AABB' ? Math.sqrt((box.w * box.h) / total) * 1.0001 : Infinity) : 1;
  const sizeFor = (p, s) => (p.held ? 1 : s);
  let field = [box.w, box.h];
  const boxed = (top = high) => fitBoxes((s) => {
    const pad = padAt(s);
    const list = free.map((p) => {
      // Lying down packs best on a skyline.
      const t = p.turns.length > 1 ? [...p.turns].sort((a, b) => a.size[1] - b.size[1])[0] : p.turns[0];
      const k = sizeFor(p, s);
      return { w: t.size[0] * k + pad * 2, h: t.size[1] * k + pad * 2, t, k, pad };
    });
    return list.some((b) => b.w > field[0] + 1e-9 || b.h > field[1] + 1e-9) ? null : list;
  }, field[0], field[1], top);
  let answer = null;
  const fromBoxes = (r) => r && { scale: r.scale, places: r.places.map((at, i) => ({ angle: r.boxes[i].t.angle, at: [at[0] + r.boxes[i].pad, at[1] + r.boxes[i].pad] })) };
  if (!scale) {
    // At their own size: as many fields as it takes.
    for (let grow = 1; !answer && grow < 4096; grow *= 1.25) { field = [box.w * grow, box.h * grow]; answer = held.length ? (() => { const r = placeShapes(free, field[0], field[1], 1, padAt(1), 256, held); return r && { scale: 1, places: r }; })() : fromBoxes(boxed(1)?.scale === 1 ? boxed(1) : null); }
  } else if (!held.length) answer = fromBoxes(boxed());
  const exact = shape !== 'AABB' || held.length;
  if (scale && exact && parts.length <= 400) {
    const cells = parts.length > 120 ? 192 : parts.length > 40 ? 256 : 384;
    // Where the cells cannot beat the boxes the boxes stay.
    const test = (s) => placeShapes(free, box.w, box.h, s, padAt(s), cells, held);
    let [lo, hi] = [answer?.scale ?? 0, Math.min(widest, Math.sqrt((box.w * box.h) / (parts.reduce((s, p) => s + p.area, 0) || 1e-12)))];
    if (!lo) { for (let s = hi; s > hi * 1e-3; s *= 0.7) { const r = test(s); if (r) { answer = { scale: s, places: r }; lo = s; break; } hi = s; } }
    for (let i = 0; i < 9 && hi / (lo || 1e-12) > 1.004; i++) { const mid = (lo + hi) / 2; const r = test(mid); if (r) { answer = { scale: mid, places: r }; lo = mid; } else hi = mid; }
  }
  if (!answer) return 0;
  free.forEach((p, i) => {
    const { angle, at } = answer.places[i];
    const turn = p.turns.find((t) => t.angle === angle);
    const k = sizeFor(p, answer.scale);
    mapUVs(mesh, p.faces, (q) => { const r = angle ? turned(q, angle) : q; return [box.x + at[0] + (r[0] - turn.lo[0]) * k, box.y + at[1] + (r[1] - turn.lo[1]) * k]; });
  });
  return answer.scale;
}

const nearestTile = (tiles, p) => tiles.reduce((best, t) => { const d = Math.hypot(t[0] + 0.5 - p[0], t[1] + 0.5 - p[1]); return d < best.d ? { t, d } : best; }, { t: [0, 0], d: Infinity }).t;

/** Packs the selected islands. See packInto for the settings; also `merge` (islands that lie over each other go together), `pin` with `pinMethod`, `udim`. */
export function packSelected(doc, mesh, { merge = false, pin = false, pinMethod = 'LOCKED', udim = 'CLOSEST_UDIM', tile = [0, 0], tiles = [[0, 0]], aspect = 1, ...how } = {}) {
  const faces = selectedUVFaces(doc, mesh);
  let islands = uvIslandsOf(mesh, faces);
  if (!islands.length) return 0;
  if (merge) {
    const of = new Map(islands.flatMap((list, n) => list.map((f) => [f, n])));
    const own = islands.map((_, n) => n);
    const find = (x) => { while (own[x] !== x) x = own[x]; return x; };
    for (const [f, g] of overlapPairs(mesh, faces)) own[find(of.get(g))] = find(of.get(f));
    const groups = new Map();
    islands.forEach((list, n) => { const r = find(n); groups.set(r, [...(groups.get(r) ?? []), ...list]); });
    islands = [...groups.values()];
  }
  const points = faces.flatMap((f) => mesh.uvs[f]);
  const [lo, hi] = boxOf(points);
  const corner = udim === 'ACTIVE_UDIM' ? tile : nearestTile(tiles, [0, 1].map((k) => (lo[k] + hi[k]) / 2));
  // A picture wider than high: packed as it looks.
  if (aspect !== 1) mapUVs(mesh, faces, ([x, y]) => [x * aspect, y]);
  const box = udim === 'ORIGINAL_AABB' ? { x: lo[0] * aspect, y: lo[1], w: (hi[0] - lo[0]) * aspect || 1, h: hi[1] - lo[1] || 1 } : { x: corner[0] * aspect, y: corner[1], w: aspect, h: 1 };
  const pinned = (list) => list.some((f) => mesh.faces[f].some((_, i) => mesh.uvPins?.[`${f}:${i}`]));
  const fixed = pin && pinMethod === 'LOCKED' ? islands.filter(pinned) : [];
  const free = islands.filter((l) => !fixed.includes(l));
  const some = new Set(free.flatMap((l, n) => (pin && pinned(l) ? [n] : [])));
  const scale = packInto(mesh, free, box, { ...how, fixed, keepScale: pinMethod.includes('SCALE') ? some : new Set(), keepTurn: pinMethod.includes('ROTATION') ? some : new Set() });
  if (aspect !== 1) mapUVs(mesh, faces, ([x, y]) => [x / aspect, y]);
  return scale;
}

// ─────────────── light maps

/**
 * Gives every face a rectangle of its own, sized like the face, two triangles to one, all packed into the square: no face shares a spot with another.
 * `items`: [{ mesh, faces, scale }]. `quality`: how hard it looks for the best fit. `margin`: the gap, as a share of an even cell.
 */
export function lightmap(items, { margin = 0.1, quality = 12 } = {}) {
  const boxes = [];
  const halves = [];
  for (const { mesh, faces, scale = [1, 1, 1] } of items) {
    mesh.uvs ??= mesh.faces.map((face) => face.map(() => [0, 0]));
    const at = (v) => mesh.verts[v].map((x, k) => x * scale[k]);
    for (const f of faces) {
      const ring = mesh.faces[f];
      const p = ring.map(at);
      const side = (i, j) => v3.dist(p[i], p[j]);
      if (ring.length === 4) boxes.push({ w: (side(0, 1) + side(2, 3)) / 2, h: (side(1, 2) + side(3, 0)) / 2, put: [[mesh, f, (w, h) => [[0, 0], [w, 0], [w, h], [0, h]]]] });
      else if (ring.length === 3) {
        // The widest corner goes into the square one.
        const k = [0, 1, 2].sort((a, b) => side((b + 1) % 3, (b + 2) % 3) - side((a + 1) % 3, (a + 2) % 3))[0];
        halves.push({ mesh, f, k, w: side(k, (k + 1) % 3), h: side(k, (k + 2) % 3) });
      } else {
        // Larger faces lie flat as they are.
        const n = v3.norm(p.reduce((s, q, i) => v3.add(s, v3.cross(v3.sub(q, p[0]), v3.sub(p[(i + 1) % p.length], p[0]))), [0, 0, 0]));
        const x = v3.norm(v3.sub(p[1], p[0]));
        const y = v3.cross(n, x);
        const raw = p.map((q) => [v3.dot(v3.sub(q, p[0]), x), v3.dot(v3.sub(q, p[0]), y)]);
        const turn = bestTurn(raw);
        const flat = raw.map((q) => turned(q, turn));
        const [lo, hi] = boxOf(flat);
        const size = [hi[0] - lo[0] || 1e-9, hi[1] - lo[1] || 1e-9];
        boxes.push({ w: size[0], h: size[1], put: [[mesh, f, (w, h) => flat.map((q) => [((q[0] - lo[0]) / size[0]) * w, ((q[1] - lo[1]) / size[1]) * h])]] });
      }
    }
  }
  // Triangles of like size share a rectangle, one from each corner.
  for (const t of halves) if (t.h > t.w) { [t.w, t.h] = [t.h, t.w]; t.flip = true; }
  halves.sort((a, b) => Number(Boolean(a.flip)) - Number(Boolean(b.flip)) || b.w - a.w || b.h - a.h);
  const corner = (t, other) => (w, h, pad) => {
    // The slanted sides keep a gap between them.
    const cut = Math.min(0.45, pad / Math.max(1e-9, Math.hypot(w, h) ? (w * h) / Math.hypot(w, h) : 1));
    const [a, b] = [w * (1 - cut * 1.0001), h * (1 - cut * 1.0001)];
    const spots = t.flip ? [[0, h], [0, h - b], [a, h]] : [[0, 0], [a, 0], [0, b]];
    const out = [];
    spots.forEach((q, i) => { out[(t.k + i) % 3] = other ? [w - q[0], h - q[1]] : q; });
    return out;
  };
  for (let i = 0; i < halves.length;) {
    const a = halves[i++];
    const b = halves[i]?.flip === a.flip ? halves[i++] : undefined;
    boxes.push({ w: Math.max(a.w, b?.w ?? 0), h: Math.max(a.h, b?.h ?? 0), put: [[a.mesh, a.f, corner(a, false)], ...(b ? [[b.mesh, b.f, corner(b, true)]] : [])] });
  }
  if (!boxes.length) return 0;
  const least = Math.max(...boxes.map((b) => Math.max(b.w, b.h))) * 1e-4 || 1e-6;
  for (const b of boxes) { b.w = Math.max(b.w, least); b.h = Math.max(b.h, least); if (b.h > b.w) { b.up = true; [b.w, b.h] = [b.h, b.w]; } }
  const total = boxes.reduce((s, b) => s + b.w * b.h, 0);
  const gap = margin * 0.01;
  const r = fitBoxes((s) => { const list = boxes.map((b) => ({ w: b.w * s + gap * 2, h: b.h * s + gap * 2 })); return list.some((b) => b.w > 1 || b.h > 1) ? null : list; }, 1, 1, Math.sqrt(1 / total), 6 + quality);
  if (!r) return 0;
  boxes.forEach((b, n) => {
    const [x, y] = r.places[n];
    const [w, h] = [b.w * r.scale, b.h * r.scale];
    for (const [mesh, f, spots] of b.put) mesh.uvs[f] = (b.up ? spots(h, w, gap).map(([u, v]) => [w - v, u]) : spots(w, h, gap)).map(([u, v]) => [x + gap + u, y + gap + v]);
  });
  return boxes.length;
}
