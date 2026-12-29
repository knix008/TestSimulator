// Aisle network for vehicles (AGVs, forklifts): the "aisle" blocks of a model
// become a graph of points about 3 m apart. Vehicles take the shortest way along
// it and must own the next point before they drive to it, so two of them are
// never at the same place: the one behind waits (zone control, as real AGV
// fleets do it). In a two-way aisle each direction has its own lane; a junction
// belongs to one vehicle at a time, and a vehicle enters it only when it can also
// leave it again. When vehicles wait for each other in a
// circle, one is let through and the gridlock is counted.
import { baseOf, pathPoints } from './blocks.js';

const STEP = 3;
const JOIN = 0.4;

export class AisleNetwork {
  constructor(model, sim) {
    this.sim = sim; this.nodes = []; this.holders = new Map(); this.waits = new Map(); this.waitKey = new Map();
    this.routes = new Map(); this.gridlocks = 0;
    const segs = [];
    for (const b of model.blocks) {
      if (baseOf(b.type) !== 'aisle') continue;
      const pts = pathPoints(b);
      for (let i = 1; i < pts.length; i++) if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) > 1e-6) segs.push({ a: pts[i - 1], b: pts[i], both: b.props.direction !== 'oneway', width: Number(b.props.width) || 2, cuts: [0, 1] });
    }
    // Where segments cross or touch they are cut, so vehicles can turn there.
    for (let i = 0; i < segs.length; i++) for (let j = 0; j < segs.length; j++) if (i !== j) cut(segs[i], segs[j]);
    for (const s of segs) {
      const len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      const cuts = [...new Set(s.cuts.map((c) => +c.toFixed(6)))].sort((x, y) => x - y).filter((c, i, all) => i === 0 || (c - all[i - 1]) * len > 1e-3);
      for (let i = 1; i < cuts.length; i++) {
        const n = Math.max(1, Math.floor(((cuts[i] - cuts[i - 1]) * len) / STEP));
        let from = this.node(at(s, cuts[i - 1]));
        for (let k = 1; k <= n; k++) { const to = this.node(at(s, cuts[i - 1] + ((cuts[i] - cuts[i - 1]) * k) / n)); this.link(from, to, s); from = to; }
      }
    }
    // Crossings and corners belong to one vehicle at a time: the lanes meet there.
    for (const n of this.nodes) { const [p, q] = [...n.near].map((i) => this.nodes[i]); n.junction = n.near.size > 2 || (n.near.size === 2 && ((p.x - n.x) * (q.x - n.x) + (p.y - n.y) * (q.y - n.y)) > -0.9 * Math.hypot(p.x - n.x, p.y - n.y) * Math.hypot(q.x - n.x, q.y - n.y)); }
  }
  get empty() { return !this.nodes.length; }
  node([x, y]) {
    let n = this.nodes.find((q) => Math.hypot(q.x - x, q.y - y) < JOIN);
    if (!n) { n = { id: this.nodes.length, x, y, out: [], near: new Set() }; this.nodes.push(n); }
    return n;
  }
  link(a, b, s) {
    if (a === b) return;
    const d = Math.hypot(b.x - a.x, b.y - a.y); const off = s.both ? s.width / 4 : 0;
    a.out.push({ to: b, d, off }); a.near.add(b.id); b.near.add(a.id);
    if (s.both) b.out.push({ to: a, d, off });
  }
  nearest(x, y) { let best = null; let bd = Infinity; for (const n of this.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } } return best && { node: best, d: bd }; }
  /** Shortest way between two points of the network (Dijkstra, remembered): [{ node, edge }] or null. */
  path(from, to) {
    const key = `${from.id}>${to.id}`;
    if (this.routes.has(key)) return this.routes.get(key);
    const dist = new Map([[from, 0]]); const prev = new Map(); const done = new Set(); const heap = [[0, from]];
    while (heap.length) {
      const [d, n] = popMin(heap);
      if (done.has(n)) continue;
      done.add(n);
      if (n === to) break;
      for (const e of n.out) { const nd = d + e.d; if (nd < (dist.get(e.to) ?? Infinity)) { dist.set(e.to, nd); prev.set(e.to, { from: n, edge: e }); pushMin(heap, [nd, e.to]); } }
    }
    let out = null;
    if (from === to || prev.has(to)) { out = []; for (let n = to; n !== from; n = prev.get(n).from) out.unshift({ node: n, from: prev.get(n).from, edge: prev.get(n).edge }); }
    this.routes.set(key, out);
    return out;
  }
  /** Points to drive through from (x0, y0) to (x1, y1): [{ x, y, key }]; null when the aisles do not connect them. */
  steps(x0, y0, x1, y1, dock) {
    const end = { x: x1, y: y1, key: dock };
    const a = this.nearest(x0, y0); const b = this.nearest(x1, y1);
    if (!a || a.node === b.node || Math.hypot(x1 - x0, y1 - y0) <= Math.max(1.5, Math.min(a.d, b.d))) return [end];
    const way = this.path(a.node, b.node);
    if (!way) return null;
    const first = way[0];
    const out = [];
    const unit = ([x, y]) => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    // The lane keeps to the right, also around a corner.
    const point = (n, dir, off, turn = dir) => {
      const [ux, uy] = unit(dir); const [wx, wy] = unit(turn); const dot = ux * wx + uy * wy; const k = dot > -0.5 ? off / (1 + dot) : 0;
      return { x: n.x - (uy + wy) * k, y: n.y + (ux + wx) * k, junction: n.junction, key: n.junction ? `n${n.id}` : `n${n.id}:${Math.round((Math.atan2(uy, ux) / Math.PI) * 4 + 8) % 8}` };
    };
    if (Math.hypot(a.node.x - x0, a.node.y - y0) > 1) out.push(point(a.node, [first.node.x - a.node.x, first.node.y - a.node.y], first.edge.off));
    way.forEach((s, i) => { const next = way[i + 1]; out.push(point(s.node, [s.node.x - s.from.x, s.node.y - s.from.y], s.edge.off, next ? [next.node.x - s.node.x, next.node.y - s.node.y] : undefined)); });
    out.push(end);
    return out;
  }
  // ── ownership of points
  /** Takes all these points for v at once, or none of them and calls `go` when to try again. True when v may drive. */
  acquire(keys, v, go) {
    const taken = keys.find((k) => { const set = this.holders.get(k); return set && set.size && !set.has(v); });
    if (taken) {
      this.waitKey.set(v, taken);
      if (!this.circle(v)) { const list = this.waits.get(taken); if (list) list.push({ v, go }); else this.waits.set(taken, [{ v, go }]); return false; }
      this.waitKey.delete(v); this.gridlocks += 1;
    }
    for (const k of keys) { const set = this.holders.get(k); if (set) set.add(v); else this.holders.set(k, new Set([v])); }
    return true;
  }
  /** Does waiting for its point lead v back to itself? */
  circle(v) {
    const seen = new Set(); const todo = [v];
    while (todo.length) for (const o of this.holders.get(this.waitKey.get(todo.pop())) ?? []) { if (o === v) return true; if (!seen.has(o) && this.waitKey.has(o)) { seen.add(o); todo.push(o); } }
    return false;
  }
  release(key, v) {
    const set = this.holders.get(key);
    if (!set?.delete(v) || set.size) return;
    const list = this.waits.get(key);
    if (!list?.length) return;
    // Who waited longest tries first.
    this.waits.delete(key);
    for (const w of list.sort((a, b) => a.v.held - b.v.held)) { this.waitKey.delete(w.v); this.sim.after(0, w.go); }
  }
  cancel(v) {
    const key = this.waitKey.get(v);
    if (!key) return;
    this.waitKey.delete(v);
    this.waits.set(key, (this.waits.get(key) ?? []).filter((w) => w.v !== v));
  }
}

const at = (s, f) => [s.a[0] + (s.b[0] - s.a[0]) * f, s.a[1] + (s.b[1] - s.a[1]) * f];
/** Marks on s where t's ends touch it or t crosses it. */
function cut(s, t) {
  const dx = s.b[0] - s.a[0]; const dy = s.b[1] - s.a[1]; const l2 = dx * dx + dy * dy;
  for (const q of [t.a, t.b]) {
    const f = Math.max(0, Math.min(1, ((q[0] - s.a[0]) * dx + (q[1] - s.a[1]) * dy) / l2));
    const [px, py] = at(s, f);
    if (Math.hypot(px - q[0], py - q[1]) < JOIN) s.cuts.push(f);
  }
  const ex = t.b[0] - t.a[0]; const ey = t.b[1] - t.a[1]; const det = dx * ey - dy * ex;
  if (Math.abs(det) < 1e-9) return;
  const f = ((t.a[0] - s.a[0]) * ey - (t.a[1] - s.a[1]) * ex) / det; const g = ((t.a[0] - s.a[0]) * dy - (t.a[1] - s.a[1]) * dx) / det;
  if (f >= 0 && f <= 1 && g >= 0 && g <= 1) s.cuts.push(f);
}
function pushMin(h, x) { h.push(x); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }
function popMin(h) {
  const top = h[0]; const last = h.pop();
  if (h.length) { h[0] = last; let i = 0; for (;;) { const l = 2 * i + 1; if (l >= h.length) break; const c = l + 1 < h.length && h[l + 1][0] < h[l][0] ? l + 1 : l; if (h[i][0] <= h[c][0]) break; [h[i], h[c]] = [h[c], h[i]]; i = c; } }
  return top;
}
