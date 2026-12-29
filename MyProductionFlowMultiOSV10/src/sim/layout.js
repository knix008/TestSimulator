// Where entities stand: no two of them may cover each other, whatever their
// shape and number. Sizes are in metres; both the 2D and the 3D view draw an
// entity no larger than its footprint times the scale given here.
//  · Waiting lines (WaitingArea) keep every entity at its real size. When the
//    block is full the area grows over the free floor around it, never over
//    another block, a conveyor, a road or another waiting line.
//  · Work inside a machine (lineUp) has a fixed space and shrinks to fit it.
import { BLOCK_TYPES, baseOf, pathPoints } from './blocks.js';


/** [length along the heading, width] of each shape: the larger of its 2D and 3D drawings. */
const FOOTPRINTS = {
  box: [0.46, 0.46], carton: [0.46, 0.46], part: [0.5, 0.5], bottle: [0.5, 0.5], person: [0.5, 0.6], patient: [0.52, 0.6],
  pallet: [0.8, 0.68], bag: [0.46, 0.46], car: [4.25, 1.8], truck: [7, 2.4], bus: [10, 2.4], train: [18.1, 3], container: [6, 2.42],
};
export const footprint = (shape) => FOOTPRINTS[shape] ?? FOOTPRINTS.box;
/** Free space between neighbours at full size. */
const GAP = 0.16;

/** The scale that lets a shape stand in a cell of length × width (never above 1). */
export function fitScale(shape, length, width) {
  const [l, w] = footprint(shape);
  return Math.min(1, length / l, width / w);
}

/**
 * Lays the entities out in rows inside a w × h area centred on (0, 0): the first one at the right end, the line
 * growing to the left, then into more rows. When they do not fit at full size they all shrink just enough.
 * `slots` reserves places for more entities than there are now. Returns { at(i) → [x, y], scale(shape) }.
 */
export function lineUp(entities, w, h, slots = entities.length) {
  let cl = 0; let cw = 0;
  for (const e of entities) { const [a, b] = footprint(e.shape); if (a > cl) cl = a; if (b > cw) cw = b; }
  cl += GAP; cw += GAP;
  const n = Math.max(1, slots);
  // The number of columns that keeps the scale highest; the longest line wins a tie.
  let cols = 1; let s = 0;
  for (let c = 1; c <= n; c++) {
    const byLength = w / (cl * c);
    if (byLength < s) break;
    const k = Math.min(1, byLength, h / (cw * Math.ceil(n / c)));
    if (k >= s) { s = k; cols = c; }
  }
  // A single entity has nobody to cover: it keeps its size.
  if (n === 1) return { at: () => [Math.max(0, w / 2 - cl / 2), 0], scale: () => 1 };
  const rows = Math.ceil(n / cols); const px = cl * s; const py = cw * s;
  return {
    at: (i) => [w / 2 - px * ((i % cols) + 0.5), (Math.floor(i / cols) - (rows - 1) / 2) * py],
    scale: (shape) => fitScale(shape, px * 0.96, py * 0.96),
  };
}

// ───────────────────────── waiting lines on the floor

/** A turned rectangle: centre, half length, half width, direction. */
const rect = (x, y, l, w, angle = 0, extra = null) => ({ x, y, hl: l / 2, hw: w / 2, c: Math.cos(angle), s: Math.sin(angle), ...extra });
/** A strip of floor [[x0, y0], [x1, y1], width] that stays clear. */
const strip = ([[x0, y0], [x1, y1], width]) => rect((x0 + x1) / 2, (y0 + y1) / 2, Math.hypot(x1 - x0, y1 - y0) + width, width, Math.atan2(y1 - y0, x1 - x0));
function rectsOverlap(a, b, eps = 1e-3) {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const reach = (q, nx, ny) => q.hl * Math.abs(q.c * nx + q.s * ny) + q.hw * Math.abs(-q.s * nx + q.c * ny);
  const apart = (nx, ny) => Math.abs(dx * nx + dy * ny) >= reach(a, nx, ny) + reach(b, nx, ny) - eps;
  return !(apart(a.c, a.s) || apart(-a.s, a.c) || apart(b.c, b.s) || apart(-b.s, b.c));
}

/** What stands on the floor: the blocks of the model and the places taken by waiting lines. */
export class Floor {
  constructor(model) {
    this.bins = new Map(); this.size = 4;
    for (const b of model.blocks) {
      const spec = BLOCK_TYPES[b.type]; const base = baseOf(b.type);
      if (!spec || base === 'zone' || base === 'label' || b.type === 'floorMarking') continue;
      if (spec.path) {
        const pts = pathPoints(b);
        const width = base === 'road' ? Math.max(1, Number(b.props?.lanes) || 1) * 3.5 : Number(b.props?.width) || Number(b.props?.thickness) || 1;
        for (let i = 1; i < pts.length; i++) {
          const [x0, y0] = pts[i - 1]; const [x1, y1] = pts[i];
          this.add(rect((x0 + x1) / 2, (y0 + y1) / 2, Math.hypot(x1 - x0, y1 - y0) + width, width, Math.atan2(y1 - y0, x1 - x0), { block: b.id }));
        }
      } else this.add(rect(b.x, b.y, (b.w ?? spec.w) + 0.1, (b.h ?? spec.h) + 0.1, ((b.rot ?? 0) * Math.PI) / 180, { block: b.id }));
    }
  }
  /** The bins a rectangle touches. */
  keys(q) {
    const ex = Math.abs(q.hl * q.c) + Math.abs(q.hw * q.s); const ey = Math.abs(q.hl * q.s) + Math.abs(q.hw * q.c);
    const out = []; const k = this.size;
    for (let i = Math.floor((q.x - ex) / k); i <= Math.floor((q.x + ex) / k); i++) for (let j = Math.floor((q.y - ey) / k); j <= Math.floor((q.y + ey) / k); j++) out.push(`${i},${j}`);
    return out;
  }
  add(q) { for (const key of this.keys(q)) { const list = this.bins.get(key); if (list) list.push(q); else this.bins.set(key, [q]); } }
  remove(q) { for (const key of this.keys(q)) { const list = this.bins.get(key); const i = list ? list.indexOf(q) : -1; if (i >= 0) list.splice(i, 1); } }
  /** Is the place free (the block `own` does not count)? */
  free(q, own) { return this.keys(q).every((key) => (this.bins.get(key) ?? []).every((o) => (o.block != null && o.block === own) || !rectsOverlap(q, o))); }
}

/**
 * Parking places [[x, y]] for n vehicles of one size: rows beside the block, the nearest free floor first, and kept
 * free from then on; the strip right beside the block keeps its name readable. Fewer than n when the floor around the block is full.
 */
export function parkingPlaces(floor, node, n, length, width, lanes = []) {
  const l = length + 0.4; const w = width + 0.6; const strips = lanes.map(strip); const cells = [];
  const cols = Math.max(12, n); const rows = 12;
  for (let r = 0; r < rows; r++) for (let c = -cols; c <= cols; c++) for (const side of [1, -1]) { const x = c * l; const y = side * (node.h / 2 + 1 + w * (r + 0.5)); cells.push([Math.hypot(x, y) + (side < 0 ? 0.01 : 0), x, y]); }
  cells.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [, x, y] of cells) {
    if (out.length === n) break;
    const at = node.local(x, y); const q = rect(...at, l, w, node.angle);
    if (strips.some((o) => rectsOverlap(q, o)) || !floor.free(q)) continue;
    floor.add(q); out.push(at);
  }
  return out;
}

/**
 * One waiting line. Its places are a grid of equal cells: first those inside the block (the head of the line at
 * the output end), then the free cells around them, the nearest first. A place never moves once it is given out,
 * so the line does not jump when it grows. `home` is the area in block coordinates, `avoid` lists rectangles
 * [x0, y0, x1, y1] of the block that must stay clear, `lanes` strips of the floor [[x0, y0], [x1, y1], width].
 */
export class WaitingArea {
  constructor(floor, node, home, { avoid = [], lanes = [] } = {}) {
    this.floor = floor; this.node = node; this.home = home; this.avoid = avoid;
    this.lanes = lanes.map(strip);
    this.l = 0; this.w = 0; this.used = 0; this.reset();
  }
  reset() {
    for (const p of this.places ?? []) this.floor.remove(p.rect);
    this.places = []; this.seen = new Set(); this.edge = []; this.started = false;
  }
  /** A place for n entities of these shapes: the largest one sets the size of the cells. */
  fit(entities) {
    let l = this.l; let w = this.w;
    for (const e of entities) { const [a, b] = footprint(e.shape); l = Math.max(l, a + 0.08); w = Math.max(w, b + 0.08); }
    if (l > this.l || w > this.w) { this.reset(); this.l = l; this.w = w; }
    this.used = entities.length;
    if (!this.started && entities.length) this.start();
    while (this.places.length < entities.length) this.grow();
    return this.places;
  }
  start() {
    this.started = true;
    const { lx, ly, w, h } = this.home;
    this.cols = Math.max(1, Math.floor(w / this.l + 1e-6)); this.rows = Math.max(1, Math.floor(h / this.w + 1e-6));
    // Rows are centred in the area, columns start at the output end (a cell longer than the area is centred).
    this.x0 = this.cols * this.l > w ? lx : lx + w / 2 - this.l / 2;
    this.y0 = ly - ((this.rows - 1) * this.w) / 2;
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) { this.seen.add(`${c},${r}`); const q = this.cell(c, r); if (this.open(c, r, q)) this.take(c, r, q, true); }
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) this.around(c, r);
  }
  cell(c, r) {
    const [x, y] = this.node.local(this.x0 - c * this.l, this.y0 + r * this.w);
    return rect(x, y, this.l, this.w, this.node.angle);
  }
  /** May somebody stand in this cell? */
  open(c, r, q, own = this.node.id) {
    const lx = this.x0 - c * this.l; const ly = this.y0 + r * this.w;
    return this.avoid.every(([ax, ay, bx, by]) => lx + this.l / 2 <= ax || lx - this.l / 2 >= bx || ly + this.w / 2 <= ay || ly - this.w / 2 >= by)
      && this.lanes.every((o) => !rectsOverlap(q, o)) && this.floor.free(q, own);
  }
  take(c, r, q, inside) { this.floor.add(q); this.places.push({ x: q.x, y: q.y, ly: this.y0 + r * this.w, rect: q, inside }); }
  /** Puts the neighbours of a cell on the list of places to try, nearest first (rows before columns). */
  around(c, r) {
    for (const [i, j] of [[c, r + 1], [c, r - 1], [c + 1, r], [c - 1, r]]) {
      const key = `${i},${j}`;
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      const dc = i < 0 ? -i : Math.max(0, i - this.cols + 1); const dr = j < 0 ? -j : Math.max(0, j - this.rows + 1);
      this.edge.push({ c: i, r: j, cost: dr * this.w + 3 * dc * this.l + (j < 0 ? 0.01 : 0) + Math.abs(i) * 1e-4 });
    }
  }
  grow() {
    while (this.edge.length) {
      let k = 0;
      for (let i = 1; i < this.edge.length; i++) if (this.edge[i].cost < this.edge[k].cost) k = i;
      const { c, r } = this.edge[k]; this.edge[k] = this.edge[this.edge.length - 1]; this.edge.pop();
      const q = this.cell(c, r);
      if (this.open(c, r, q)) { this.take(c, r, q, false); this.around(c, r); return; }
    }
    this.jump();
    this.grow();
  }
  /** Walled in on every side: go on at the nearest free cell beyond the obstacles. */
  jump() {
    for (let ring = 1; ring < 2000; ring++) {
      for (let c = -ring; c < this.cols + ring; c++) for (let r = -ring; r < this.rows + ring; r++) {
        if (c > -ring && c < this.cols + ring - 1 && r > -ring && r < this.rows + ring - 1) { r = this.rows + ring - 2; continue; }
        const key = `${c},${r}`;
        if (this.seen.has(key) || !this.open(c, r, this.cell(c, r), null)) continue;
        this.seen.add(key); this.edge.push({ c, r, cost: 0 });
        return;
      }
    }
    throw new Error('no free floor');
  }
  /** How far the places in use reach across the block's direction: [top, bottom] in block coordinates. */
  reach() { let a = Infinity; let b = -Infinity; for (let i = 0; i < this.used; i++) { const y = this.places[i].ly; if (y < a) a = y; if (y > b) b = y; } return [a - this.w / 2, b + this.w / 2]; }
  /** The places in use outside the block: [{ x, y, l, w, heading }]. */
  overflow() { const out = []; for (let i = 0; i < this.used; i++) { const p = this.places[i]; if (!p.inside) out.push({ x: p.x, y: p.y, l: this.l, w: this.w, heading: this.node.angle }); } return out; }
}
