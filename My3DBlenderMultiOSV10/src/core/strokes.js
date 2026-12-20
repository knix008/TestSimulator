// Strokes out of a view map: view edges are selected, chained, split, sorted and made into strokes, which shaders then bend, colour and widen.
// Points are in pixels from the lower left corner, as the view map has them. Painting them into a picture is strokepaint.js's.
import { v3 } from './mesh.js';
import { NATURE } from './viewmap.js';

const lerp = (a, b, t) => a + (b - a) * t;
const lerp2 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const dist2 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** A seeded random number generator: 0 … 1. */
export function seeded(seed) {
  let s = (Math.floor(seed) * 2654435761 + 0x9e3779b9) >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Gradient noise in one, two and three dimensions from a seed, about −1 … 1, and its sums over octaves. */
export class Noise {
  constructor(seed = 0) {
    const rand = seeded(seed);
    const unit = (n) => { const v = Array.from({ length: n }, () => rand() * 2 - 1); const l = Math.hypot(...v) || 1; return n === 1 ? v : v.map((x) => x / l); };
    this.g1 = Array.from({ length: 256 }, () => unit(1)[0]);
    this.g2 = Array.from({ length: 256 }, () => unit(2));
    this.g3 = Array.from({ length: 256 }, () => unit(3));
    this.perm = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [this.perm[i], this.perm[j]] = [this.perm[j], this.perm[i]]; }
  }
  at(i) { return this.perm[i & 255]; }
  noise1(x) {
    const i = Math.floor(x);
    const f = x - i;
    return lerp(f * this.g1[this.at(i)], (f - 1) * this.g1[this.at(i + 1)], f * f * (3 - 2 * f));
  }
  noise2(x, y) {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [f, g] = [x - i, y - j];
    const [s, t] = [f * f * (3 - 2 * f), g * g * (3 - 2 * g)];
    const k = (a, b) => { const v = this.g2[this.at(this.at(i + a) + j + b)]; return v[0] * (f - a) + v[1] * (g - b); };
    return lerp(lerp(k(0, 0), k(1, 0), s), lerp(k(0, 1), k(1, 1), s), t);
  }
  noise3(x, y, z) {
    const [i, j, l] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [f, g, h] = [x - i, y - j, z - l];
    const [s, t, u] = [f, g, h].map((q) => q * q * (3 - 2 * q));
    const k = (a, b, c) => { const v = this.g3[this.at(this.at(this.at(i + a) + j + b) + l + c)]; return v[0] * (f - a) + v[1] * (g - b) + v[2] * (h - c); };
    const plane = (c) => lerp(lerp(k(0, 0, c), k(1, 0, c), s), lerp(k(0, 1, c), k(1, 1, c), s), t);
    return lerp(plane(0), plane(1), u);
  }
  sum(fn, p, freq, amp, octaves) {
    let [out, f, a] = [0, freq, amp];
    for (let o = 0; o < Math.max(1, octaves); o++) { out += a * fn.apply(this, p.map((x) => x * f)); f *= 2; a /= 2; }
    return out;
  }
  turbulence1(x, freq, amp, octaves = 4) { return this.sum(this.noise1, [x], freq, amp, octaves); }
  turbulence2(p, freq, amp, octaves = 4) { return this.sum(this.noise2, p, freq, amp, octaves); }
  turbulence3(p, freq, amp, octaves = 4) { return this.sum(this.noise3, p, freq, amp, octaves); }
}

/** A point of a chain or stroke: where it is, which feature edges come before and after it, and how it is drawn. */
export class StrokeVertex {
  constructor(p2, p3, before, after) {
    this.p2 = p2; this.p3 = p3; this.before = before; this.after = after;
    this.sv = null; // the view map's vertex when it is one, not a place between two
    this.t = 0;
    this.s = 0; // length from the start, in pixels
    this.u = 0; // the same as a share of the whole
    this.color = [0.2, 0.2, 0.2]; this.alpha = 1; this.thickness = [0.5, 0.5]; this.visible = true;
    this.attrs = null;
  }
  get edge() { return this.after ?? this.before; }
  clone() { const c = new StrokeVertex([...this.p2], this.p3, this.before, this.after); c.sv = this.sv; c.t = this.t; c.s = this.s; c.u = this.u; c.copyLook(this); return c; }
  copyLook(v) { this.color = [...v.color]; this.alpha = v.alpha; this.thickness = [...v.thickness]; this.visible = v.visible; this.attrs = v.attrs ? { ...v.attrs } : null; return this; }
}

/** The point at a share of the way between two, which lie on one feature edge unless something moved them. */
export function between(a, b, t) {
  const e = a.after ?? b.before;
  const v = new StrokeVertex(lerp2(a.p2, b.p2, t), v3.lerp(a.p3, b.p3, t), e, e);
  v.t = t;
  v.s = lerp(a.s, b.s, t);
  v.u = lerp(a.u, b.u, t);
  v.color = v3.lerp(a.color, b.color, t);
  v.alpha = lerp(a.alpha, b.alpha, t);
  v.thickness = lerp2(a.thickness, b.thickness, t);
  v.visible = a.visible;
  if (a.attrs || b.attrs) { v.attrs = {}; for (const k of Object.keys({ ...a.attrs, ...b.attrs })) { const [p, q] = [a.attrs?.[k] ?? 0, b.attrs?.[k] ?? 0]; v.attrs[k] = Array.isArray(p) ? p.map((x, i) => lerp(x, q[i] ?? x, t)) : lerp(p, q, t); } }
  return v;
}

/** Lengths along the points, as pixels and as shares of the whole. Returns the whole. */
export function measure(verts) {
  let s = 0;
  verts.forEach((v, i) => { if (i) s += dist2(verts[i - 1].p2, v.p2); v.s = s; });
  for (const v of verts) v.u = s ? v.s / s : 0;
  return s;
}

/** More points: every segment gets one each `step` pixels, its own ends stay. */
export function resampled(verts, step) {
  if (!(step > 0) || verts.length < 2) return verts;
  const out = [];
  for (let i = 0; i + 1 < verts.length; i++) {
    const [a, b] = [verts[i], verts[i + 1]];
    out.push(a);
    const l = dist2(a.p2, b.p2);
    // A last piece that would be next to nothing is not cut off.
    const n = Math.min(100000, Math.ceil((l * 0.99) / step));
    for (let k = 1; k < n; k++) out.push(between(a, b, (k * step) / l));
  }
  out.push(verts.at(-1));
  return out;
}

let strokeId = 0;
export class Stroke {
  constructor(verts) { this.verts = verts; this.id = strokeId++; this.medium = 'OPAQUE'; this.caps = 'BUTT'; this.texture = null; this.tips = false; this.nodes = null; this.spacing = 1; this.update(); }
  update() { this.length = measure(this.verts); return this; }
  resample(step) { this.verts = resampled(this.verts, step); return this.update(); }
  /** At least so many points: every segment gets as many new ones, the first few one more. */
  resampleEven(n) {
    const missing = n - this.verts.length;
    const sides = this.verts.length - 1;
    if (missing <= 0 || sides < 1 || !this.length) return this;
    this.verts = this.verts.flatMap((v, i) => { const c = i < sides ? Math.floor(missing / sides) + (i < missing % sides ? 1 : 0) : 0; return [v, ...Array.from({ length: c }, (_, k) => between(v, this.verts[i + 1], (k + 1) / (c + 1)))]; });
    return this.update();
  }
  /** At least so many points, the new ones spread along the longest segments. */
  resampleTo(n) {
    const missing = n - this.verts.length;
    if (missing <= 0 || this.verts.length < 2 || !this.length) return this;
    const more = this.verts.slice(1).map((v, i) => (dist2(this.verts[i].p2, v.p2) / this.length) * missing);
    const counts = more.map(Math.floor);
    let left = missing - counts.reduce((a, b) => a + b, 0);
    for (const i of more.map((_, k) => k).sort((a, b) => more[b] - counts[b] - (more[a] - counts[a]))) if (left-- > 0) counts[i]++;
    const out = [];
    counts.forEach((c, i) => { out.push(this.verts[i]); for (let k = 1; k <= c; k++) out.push(between(this.verts[i], this.verts[i + 1], k / (c + 1))); });
    out.push(this.verts.at(-1));
    this.verts = out;
    return this.update();
  }
}

/** A chain: view edges one after another, and the points along them. */
export class Chain {
  constructor(links, verts = null) { this.links = links; this.verts = verts ?? pointsOf(links); this.length = measure(this.verts); this.id = strokeId++; }
}
export function pointsOf(links) {
  const out = [];
  for (const { edge, forward } of links) {
    const list = forward ? edge.fedges : [...edge.fedges].reverse();
    for (const e of list) {
      const [a, b] = forward ? [e.a, e.b] : [e.b, e.a];
      const last = out.at(-1);
      if (!last) { const v = new StrokeVertex([...a.p2], a.p3, null, e); v.sv = a; out.push(v); } else last.after = e;
      const v = new StrokeVertex([...b.p2], b.p3, e, null);
      v.sv = b;
      out.push(v);
    }
  }
  return out;
}

const NATURES = [NATURE.SILHOUETTE, NATURE.BORDER, NATURE.CREASE, NATURE.MATERIAL_BOUNDARY, NATURE.EDGE_MARK, NATURE.SUGGESTIVE_CONTOUR, NATURE.VALLEY, NATURE.RIDGE];

/** How a chain goes on from an edge. `next(vertex, edge, chain)` names the edge to follow, or null. */
export class Follower {
  constructor({ selection = true, unvisited = true } = {}) { this.selection = selection; this.unvisited = unvisited; this.forward = true; this.current = null; }
  /** The edges at a vertex that may be taken. */
  around(vertex, edge) {
    return vertex.edges.filter((x) => x.edge !== edge && (!this.selection || x.edge.selected) && (!this.unvisited || !x.edge.chained));
  }
  init() {}
  next() { return null; }
}

/** Of the edges at a vertex the one met first going round clockwise from the one that comes in, whatever object it is of. */
const turnAt = (vertex, edge, list) => inTurn(vertex, edge, list)[0]?.edge ?? null;
/** The edges at a vertex in the order they are met going round it clockwise from the one that comes in. */
export function inTurn(vertex, edge, list) {
  const way = (x, out) => { const pts = x.svertices; const [a, b] = out ? [pts[0], pts[1]] : [pts.at(-1), pts.at(-2)]; return Math.atan2(b.p2[1] - a.p2[1], b.p2[0] - a.p2[0]); };
  const from = way(edge, !vertex.edges.find((x) => x.edge === edge)?.incoming);
  return list.map((x) => ({ x, turn: (from - way(x.edge, !x.incoming) + 4 * Math.PI) % (2 * Math.PI) || 2 * Math.PI })).sort((a, b) => a.turn - b.turn).map((o) => o.x);
}

/** The line runs on: through a crossing to its other half, at a corner to the only edge of its own kind. */
export class AlongNature extends Follower {
  constructor(options = {}) { super(options); this.sameObject = options.sameObject ?? true; }
  fits(edge) { return (!this.selection || edge.selected) && (!this.unvisited || !edge.chained); }
  next(vertex, edge) {
    if (!this.sameObject) return turnAt(vertex, edge, this.around(vertex, edge));
    if (vertex.kind === 'T') { const mate = vertex.mate(edge); return mate && this.fits(mate) ? mate : null; }
    let one = null;
    for (const n of NATURES) {
      if (!(edge.nature & n)) continue;
      let count = 0;
      for (const x of this.around(vertex, edge)) if (x.edge.nature & n) { one = x.edge; count++; }
      return count === 1 ? one : null;
    }
    return null;
  }
}

/** The same with lines gone over again and again, as a pencil does: where it can not go on it comes back. */
export class Sketchy extends AlongNature {
  constructor(rounds = 3, options = {}) { super({ ...options, unvisited: false }); this.rounds = rounds; }
  fits(edge) { return (!this.selection || edge.selected) && edge.chained < this.rounds; }
  around(vertex, edge) { return vertex.edges.filter((x) => x.edge !== edge && (!this.selection || x.edge.selected)); }
  next(vertex, edge) {
    const on = super.next(vertex, edge);
    if (on && this.fits(on)) return on;
    return edge.chained < this.rounds ? edge : null;
  }
}

/** What becomes of a view map on its way to strokes. */
export class LineEngine {
  constructor(map, { strokes = [] } = {}) { this.map = map; this.strokes = strokes; this.clear(); }
  clear() { this.selected = []; this.chains = []; for (const e of this.map.viewEdges) { e.selected = false; e.chained = 0; } return this; }
  select(keep) { this.selected = this.map.viewEdges.filter((e) => { e.selected = Boolean(keep(e)); return e.selected; }); this.selected.forEach((e) => { e.chained = 0; }); return this; }
  /** Chains that run from each selected edge, to both ends or only onwards, until the follower or `stop` ends them. */
  chain(follower, stop = () => false, both = true) {
    const made = [];
    for (const start of this.selected) {
      if (start.chained || stop(start)) continue;
      const links = [{ edge: start, forward: true }];
      start.chained++;
      const run = (forward) => {
        follower.forward = forward;
        follower.begin = start;
        follower.current = start;
        follower.init(start);
        let edge = start;
        let way = forward; // whether the edge is walked from its first vertex to its last
        for (let guard = 0; guard < 200000; guard++) {
          const vertex = way ? edge.last : edge.first;
          if (!vertex) break;
          follower.current = edge;
          follower.vertex = vertex;
          const next = follower.next(vertex, edge, links);
          if (!next || stop(next)) break;
          // Coming back along the same edge turns round; a ring is gone round again the way it was.
          way = next === edge ? (edge.closed ? way : !way) : next.closed ? way : next.first === vertex;
          edge = next;
          edge.chained++;
          if (forward) links.push({ edge, forward: way }); else links.unshift({ edge, forward: !way });
        }
      };
      run(true);
      if (both) run(false);
      made.push(new Chain(links));
    }
    this.chains = made;
    return this;
  }
  /** Cuts chains wherever `at(points, i)` says; with a second test a piece ends there and the next begins where the first one holds again. */
  split(at, { stop = null, sampling = 0 } = {}) {
    const out = [];
    for (const chain of this.chains) {
      const verts = sampling ? resampled(chain.verts, sampling) : chain.verts;
      measure(verts);
      if (verts.length < 2) continue;
      const cut = (from, to) => { if (to > from) { const part = verts.slice(from, to + 1).map((v) => v.clone()); part[0].before = null; part.at(-1).after = null; out.push(new Chain(chain.links, part)); } };
      let from = 0;
      if (!stop) {
        for (let i = 1; i < verts.length - 1; i++) if (at(verts, i, from)) { cut(from, i); from = i; }
        cut(from, verts.length - 1);
        continue;
      }
      for (;;) {
        let to = from + 1;
        while (to < verts.length - 1 && !stop(verts, to, from)) to++;
        cut(from, Math.min(to, verts.length - 1));
        let next = from + 1;
        while (next < verts.length - 1 && !at(verts, next, from)) next++;
        if (next >= verts.length - 1) break;
        from = next;
      }
    }
    this.chains = out;
    return this;
  }
  /** Cuts each chain in two where `measureAt` is least, and the halves again, while `keep` does not call a piece whole. */
  splitRecursive(measureAt, whole, { at = () => true, sampling = 0 } = {}) {
    const out = [];
    const cut = (verts, links) => {
      measure(verts);
      const chain = new Chain(links, verts);
      if (verts.length < 3 || whole(chain)) { out.push(chain); return; }
      let [best, least] = [-1, Infinity];
      for (let i = 1; i < verts.length - 1; i++) { if (!at(verts, i)) continue; const m = measureAt(verts, i); if (m < least) { least = m; best = i; } }
      if (best < 0) { out.push(chain); return; }
      const parts = [verts.slice(0, best + 1), verts.slice(best)].map((p) => p.map((v) => v.clone()));
      parts[0].at(-1).after = null;
      parts[1][0].before = null;
      for (const p of parts) cut(p, links);
    };
    for (const chain of this.chains) cut((sampling ? resampled(chain.verts, sampling) : chain.verts).map((v) => v.clone()), chain.links);
    this.chains = out;
    return this;
  }
  sort(less) { this.chains = stableSort(this.chains, less); return this; }
  create(keep, shaders) {
    for (const chain of this.chains) {
      if (!keep(chain) || chain.verts.length < 2) continue;
      const stroke = new Stroke(chain.verts.map((v) => v.clone()));
      stroke.chain = chain;
      for (const shade of shaders) { if (stroke.verts.length < 2) break; shade(stroke); }
      if (stroke.verts.length > 1) this.strokes.push(stroke);
    }
    return this;
  }
}

/** Sorts with a "comes before" test, which need not be consistent: merging never gets lost. */
export function stableSort(list, less) {
  if (list.length < 2) return [...list];
  const mid = list.length >> 1;
  const [a, b] = [stableSort(list.slice(0, mid), less), stableSort(list.slice(mid), less)];
  const out = [];
  let [i, j] = [0, 0];
  while (i < a.length && j < b.length) out.push(less(b[j], a[i]) ? b[j++] : a[i++]);
  return [...out, ...a.slice(i), ...b.slice(j)];
}

// ───────────────────────────────────────────── what is known at a point of a line

/** The direction the line takes at a point: the mean of the two segments there. */
export function tangentAt(verts, i) {
  const unit = (a, b) => { const d = [b.p2[0] - a.p2[0], b.p2[1] - a.p2[1]]; const l = Math.hypot(...d); return l > 1e-9 ? [d[0] / l, d[1] / l] : null; };
  const before = i > 0 ? unit(verts[i - 1], verts[i]) : null;
  const after = i + 1 < verts.length ? unit(verts[i], verts[i + 1]) : null;
  if (!before || !after) return before ?? after ?? [1, 0];
  const d = [before[0] + after[0], before[1] + after[1]];
  const l = Math.hypot(...d);
  return l > 1e-6 ? [d[0] / l, d[1] / l] : after;
}
/** To the left of the way the line goes. */
export const normalAt = (verts, i) => { const t = tangentAt(verts, i); return [-t[1], t[0]]; };

/** The angle a line makes at a point, in radians: π where it runs straight on. */
export function angleAt(verts, i) {
  if (!i || i >= verts.length - 1) return Math.PI;
  const [a, p, b] = [verts[i - 1].p2, verts[i].p2, verts[i + 1].p2];
  const [u, v] = [[a[0] - p[0], a[1] - p[1]], [b[0] - p[0], b[1] - p[1]]];
  const l = Math.hypot(...u) * Math.hypot(...v);
  return l ? Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / l))) : Math.PI;
}

/** The triangle a point of a line belongs to: the face the line bounds, the one that faces the eye first. */
export const faceOf = (map, e) => map.tris[e?.left >= 0 ? e.left : e?.right] ?? null;
export const materialAt = (map, e) => (e ? map.materialOf(e.left >= 0 ? e.left : e.right) : null);
/** The angle between the faces at an edge, in radians: π across a flat surface. */
export const creaseAngle = (map, e) => {
  const [a, b] = [map.tris[e?.left], map.tris[e?.right]];
  return a && b && !e.smooth ? Math.PI - Math.acos(Math.max(-1, Math.min(1, v3.dot(a.n, b.n)))) : null;
};
