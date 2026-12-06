// CAM workbench basics (no DOM): tool controllers, the machining model of a part (sections, holes, flat
// levels, the mesh for 3D work), the stock of a job, and the move list a toolpath is made of.
//
// Coordinates are the model's (Z up into the spindle, millimetres); the job's origin and units only change
// what the post processor writes. A toolpath is a list of moves:
//   { k: 'r', p: [x, y, z] }                       rapid
//   { k: 'f', p: [x, y, z], f }                    feed (mm/min)
//   { k: 'cyc', cycle: 'drill' | 'peck', p: [x, y, zBottom], r, init, q, f, dwell }   canned drilling cycle
// expandMoves() turns cycles into plain moves the way a control runs them (back to the initial plane).
import { kernelSection } from '../cad/cam-kernel.js';
import { weldMesh, TriangleGrid, loopArea, reverseLoop, cleanLoop } from '../cad/cam-geom.js';

export const EPS = 1e-6;
export const round = (v, k = 1e6) => Math.round(v * k) / k;

// ───────────────────────── tools

export const TOOL_TYPES = ['endmill', 'ball', 'bullnose', 'drill', 'chamfer', 'vbit'];
export const TOOL_NAMES = {
  endmill: ['평 엔드밀', 'Flat end mill'], ball: ['볼 엔드밀', 'Ball end mill'], bullnose: ['코너 R 엔드밀', 'Bull nose end mill'],
  drill: ['드릴', 'Drill'], chamfer: ['모따기 공구', 'Chamfer mill'], vbit: ['V 비트', 'V-bit'],
};

/** A tool controller's props → the tool the generators use. */
export function toolOf(props = {}) {
  const type = TOOL_TYPES.includes(props.ToolType) ? props.ToolType : 'endmill';
  const d = Math.max(0.01, Number(props.Diameter) || 6);
  const tip = Number(props.TipAngle) || (type === 'drill' ? 118 : type === 'vbit' ? 60 : 90);
  return {
    number: Math.max(1, Math.round(Number(props.ToolNumber) || 1)), type, d, r: d / 2,
    rc: type === 'ball' ? d / 2 : type === 'bullnose' ? Math.min(d / 2, Math.max(0, Number(props.CornerRadius) || 0)) : 0,
    tip, flutes: Math.max(1, Math.round(Number(props.Flutes) || 2)), fluteLength: Number(props.FluteLength) || 3 * d,
    rpm: Math.max(1, Number(props.SpindleSpeed) || 10000), feed: Math.max(1, Number(props.FeedRate) || 600), plunge: Math.max(1, Number(props.PlungeRate) || 200),
  };
}

/** The cutter's shape for the drop cutter and the stock simulation. */
export function cutterOf(tool) {
  if (tool.type === 'ball') return { type: 'ball', r: tool.r, rc: tool.r };
  if (tool.type === 'bullnose') return { type: 'bull', r: tool.r, rc: tool.rc };
  if (tool.type === 'drill' || tool.type === 'chamfer' || tool.type === 'vbit') return { type: 'drill', r: tool.r, tip: tool.tip };
  return { type: 'flat', r: tool.r, rc: 0 };
}

/** Length of a pointed tool's tip (0 for flat-bottomed ones). */
export const tipLength = (tool) => (['drill', 'chamfer', 'vbit'].includes(tool.type) ? tool.r / Math.tan(((tool.tip / 2) * Math.PI) / 180) : 0);

/** Chip load (mm per tooth) of a feed. */
export const chipLoad = (tool) => tool.feed / (tool.rpm * tool.flutes);

// ───────────────────────── the part

/** The machining model of a solid (cached on the shape): bounds, sections, flat levels, holes, mesh. */
export function machiningModel(shape) {
  if (!shape) throw new Error('no shape');
  if (shape.__camModel) return shape.__camModel;
  const [lo, hi] = shape.boundingBox.bounds;
  const size = Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
  const sections = new Map();
  let welded = null; let grid = null; let holes = null; let levels = null;
  const model = {
    shape, lo, hi, size, eps: Math.max(1e-3, size * 1e-5),
    /** The section at z: closed loops, material on the left (outer CCW, holes CW). */
    section(z) {
      const k = round(z, 1e5);
      if (!sections.has(k)) { let loops = []; try { loops = kernelSection(shape, z, { tol: Math.max(0.002, size * 2e-5) }); } catch { loops = []; } sections.set(k, loops); }
      return sections.get(k);
    },
    /** Heights of the horizontal planar faces: [{ z, up }]. */
    levels() {
      if (levels) return levels;
      const map = new Map();
      for (const f of shape.faces) {
        if (f.geomType !== 'PLANE') continue;
        try { const c = f.center; const n = f.normalAt(c); const l = Math.hypot(n.x, n.y, n.z) || 1; if (Math.abs(n.z / l) > 0.999) map.set(round(c.z, 1e4), { z: round(c.z, 1e4), up: n.z > 0 }); } catch { /* skip */ }
      }
      levels = [...map.values()].sort((a, b) => b.z - a.z);
      return levels;
    },
    /** Vertical cylindrical holes: [{ face, x, y, r, top, bottom, through }]. */
    holes() { return (holes ??= findHoles(shape, lo[2], this.eps)); },
    welded() { if (!welded) { const m = shape.mesh({ tolerance: Math.max(0.005, size * 2e-4), angularTolerance: 0.1 }); welded = weldMesh(m); } return welded; },
    grid() { return (grid ??= new TriangleGrid(this.welded())); },
  };
  try { Object.defineProperty(shape, '__camModel', { value: model, enumerable: false, configurable: true }); } catch { /* frozen */ }
  return model;
}

/** Circle through three points (2D) → { x, y, r } or null. */
export function circleOf(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const s = (p) => p[0] * p[0] + p[1] * p[1];
  const x = (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
  const y = (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
  return { x, y, r: Math.hypot(a[0] - x, a[1] - y) };
}

/** A cylindrical face → a vertical hole { x, y, r, top, bottom } or null (not vertical, or a boss). */
export function holeOfFace(face, zmin = -Infinity, eps = 1e-3) {
  if (face.geomType !== 'CYLINDRE') return null;
  try {
    const pts = [0, 0.33, 0.66].map((u) => face.pointOnSurface(u, 0.5));
    if (Math.max(...pts.map((p) => Math.abs(p.z - pts[0].z))) > 1e-6) return null;
    const c = circleOf(...pts.map((p) => [p.x, p.y]));
    if (!c) return null;
    const n = face.normalAt(pts[0]);
    if (Math.abs(n.z) > 1e-6 * Math.hypot(n.x, n.y, n.z)) return null;
    const inward = n.x * (c.x - pts[0].x) + n.y * (c.y - pts[0].y) > 0;
    if (!inward) return null;
    const [blo, bhi] = face.boundingBox.bounds;
    return { x: round(c.x, 1e6), y: round(c.y, 1e6), r: round(c.r, 1e6), top: bhi[2], bottom: blo[2], through: blo[2] <= zmin + eps };
  } catch { return null; }
}

function findHoles(shape, zmin, eps) {
  const out = [];
  shape.faces.forEach((f, i) => {
    const h = holeOfFace(f, zmin, eps);
    if (!h) return;
    // Pieces of one hole (a cylinder split in two halves) are merged.
    const same = out.find((o) => Math.hypot(o.x - h.x, o.y - h.y) < 1e-4 && Math.abs(o.r - h.r) < 1e-4 && o.bottom <= h.top + eps && h.bottom <= o.top + eps);
    if (same) { same.top = Math.max(same.top, h.top); same.bottom = Math.min(same.bottom, h.bottom); same.through ||= h.through; same.faces.push(`Face${i + 1}`); }
    else out.push({ ...h, faces: [`Face${i + 1}`] });
  });
  return out;
}

/**
 * Material of the part at z and everywhere above it (a tool can not go under an overhang): the sections just
 * above z, under every flat level higher up, every `step` mm and just under the top. Overlapping loops read
 * as their union (positive fill rule).
 */
export function shadowLoops(model, z, step = 2) {
  const top = model.hi[2];
  if (z >= top - model.eps) return [];
  const e = model.eps * 4;
  const heights = new Set([round(z + e), round(top - e)]);
  for (const l of model.levels()) if (l.z > z + e && l.z < top) heights.add(round(l.z - e));
  for (let h = top - step; h > z + e; h -= step) heights.add(round(h));
  const out = []; const seen = new Set();
  for (const h of [...heights].sort((a, b) => a - b)) {
    for (const loop of model.section(h)) {
      const key = loop.length + ':' + loop.slice(0, 3).map((p) => `${round(p[0], 1e3)},${round(p[1], 1e3)}`).join(';') + ':' + round(loopArea(loop), 1e2);
      if (seen.has(key)) continue;
      seen.add(key); out.push(loop);
    }
  }
  return out;
}

/** The planar face's wires as XY loops: { outer (CCW), inner: [CW], z }. */
export function faceLoops(face) {
  const ring = (wire) => {
    const pts = [];
    for (const e of wire.edges) {
      const n = e.geomType === 'LINE' ? 1 : 48;
      const seg = [];
      for (let i = 0; i <= n; i++) { const p = e.pointAt(i / n); seg.push([p.x, p.y, p.z]); }
      pts.push(seg);
    }
    // Chain the edges end to end.
    const chain = pts.shift();
    while (pts.length) {
      const tail = chain[chain.length - 1];
      let idx = pts.findIndex((s) => Math.hypot(s[0][0] - tail[0], s[0][1] - tail[1]) < 1e-5);
      if (idx >= 0) { chain.push(...pts.splice(idx, 1)[0].slice(1)); continue; }
      idx = pts.findIndex((s) => Math.hypot(s.at(-1)[0] - tail[0], s.at(-1)[1] - tail[1]) < 1e-5);
      if (idx >= 0) { chain.push(...pts.splice(idx, 1)[0].reverse().slice(1)); continue; }
      chain.push(...pts.shift());
    }
    return cleanLoop(chain.map((p) => [p[0], p[1]]), 1e-7);
  };
  // outerWire() and innerWires() use the face up: work on copies.
  const z = face.center.z;
  const outer = ring(face.clone().outerWire());
  const inner = (face.clone().innerWires?.() ?? []).map(ring).filter((l) => l.length >= 3);
  return { outer: loopArea(outer) < 0 ? reverseLoop(outer) : outer, inner: inner.map((l) => (loopArea(l) > 0 ? reverseLoop(l) : l)), z };
}

// ───────────────────────── stock

/** The stock of a job around the model's box: { kind: 'box', x0 … z1 } or { kind: 'cylinder', cx, cy, r, z0, z1 }. */
export function stockOf(props, lo, hi) {
  const m = Math.max(0, Number(props.StockMargin) || 0);
  const top = Math.max(0, Number(props.StockTop) || 0); const bottom = Math.max(0, Number(props.StockBottom) || 0);
  if (props.StockType === 'cylinder') {
    const cx = (lo[0] + hi[0]) / 2; const cy = (lo[1] + hi[1]) / 2;
    return { kind: 'cylinder', cx, cy, r: Math.hypot(hi[0] - lo[0], hi[1] - lo[1]) / 2 + m, z0: lo[2] - bottom, z1: hi[2] + top };
  }
  return { kind: 'box', x0: lo[0] - m, y0: lo[1] - m, z0: lo[2] - bottom, x1: hi[0] + m, y1: hi[1] + m, z1: hi[2] + top };
}

/**
 * A stock made from an existing solid (optionally grown by `offset` all round): { kind: 'solid', x0 … z1 (its box),
 * mesh (welded triangles, for the simulation), volume, offset }. Heights and the simulation's grid use its box; the
 * simulation keeps only the material inside the solid.
 */
export function solidStock(R, shape, offset = 0) {
  let s = shape;
  const off = Math.max(0, Number(offset) || 0);
  if (off > 1e-9) s = R.makeOffset(shape, off);
  const [lo, hi] = s.boundingBox.bounds;
  const size = Math.max(1, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
  const mesh = weldMesh(s.mesh({ tolerance: Math.max(0.005, size * 2e-4), angularTolerance: 0.1 }));
  let volume = null;
  try { volume = R.measureVolume(s); } catch { volume = null; }
  return { kind: 'solid', x0: lo[0], y0: lo[1], z0: lo[2], x1: hi[0], y1: hi[1], z1: hi[2], mesh, volume, offset: off };
}

/** The box around a stock. */
export const stockBox = (s) => (s.kind === 'cylinder' ? { x0: s.cx - s.r, y0: s.cy - s.r, z0: s.z0, x1: s.cx + s.r, y1: s.cy + s.r, z1: s.z1 } : s);

export const stockVolume = (s) => (s.kind === 'solid' && Number.isFinite(s.volume) ? s.volume : s.kind === 'cylinder' ? Math.PI * s.r * s.r * (s.z1 - s.z0) : (s.x1 - s.x0) * (s.y1 - s.y0) * (s.z1 - s.z0));

/** Where the program's zero is, in model coordinates. */
export const ORIGINS = ['stockTopCenter', 'stockTopCorner', 'stockBottomCorner', 'model'];
export function originOf(stock, mode) {
  const b = stockBox(stock);
  if (mode === 'stockTopCorner') return [b.x0, b.y0, b.z1];
  if (mode === 'stockBottomCorner') return [b.x0, b.y0, b.z0];
  if (mode === 'model') return [0, 0, 0];
  return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, b.z1];
}

/** Wire-frame lines of the stock (for the view). */
export function stockLines(s, color = '#8a96a8') {
  if (s.kind === 'cylinder') {
    const ring = (z) => Array.from({ length: 65 }, (_, i) => { const a = (2 * Math.PI * i) / 64; return [s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a), z]; });
    const sides = [0, 1, 2, 3].map((k) => { const a = (k * Math.PI) / 2; const x = s.cx + s.r * Math.cos(a); const y = s.cy + s.r * Math.sin(a); return { points: [[x, y, s.z0], [x, y, s.z1]], color, width: 1 }; });
    return [{ points: ring(s.z0), color, width: 1 }, { points: ring(s.z1), color, width: 1 }, ...sides];
  }
  const { x0, y0, z0, x1, y1, z1 } = s;
  const rect = (z) => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, z]];
  return [{ points: rect(z0), color, width: 1 }, { points: rect(z1), color, width: 1 }, ...[[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ points: [[x, y, z0], [x, y, z1]], color, width: 1 }))];
}

// ───────────────────────── moves

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** A toolpath under construction: knows the clearance and safe heights and the tool's feeds. */
export class PathBuilder {
  constructor({ tool, clearance, safe, top = -Infinity }) {
    // top: the stock's top — rapids come down no lower than 1 mm over it (or over the target), feeds go on.
    this.tool = tool; this.clearance = clearance; this.safe = safe; this.top = top;
    this.moves = []; this.pos = null;
  }
  rapid(p) { if (!this.pos || dist3(p, this.pos) > 1e-9) { this.moves.push({ k: 'r', p: [...p] }); this.pos = [...p]; } }
  feed(p, f = null) {
    if (this.pos && dist3(p, this.pos) < 1e-9) return;
    const down = this.pos && p[2] < this.pos[2] - 1e-9 && Math.hypot(p[0] - this.pos[0], p[1] - this.pos[1]) < 1e-9;
    this.moves.push({ k: 'f', p: [...p], f: f ?? (down ? this.tool.plunge : this.tool.feed) });
    this.pos = [...p];
  }
  /** Up to the safe height, across, and down (rapid to just above `z`, then feed). */
  moveTo(x, y, z, { stay = false } = {}) {
    if (this.pos && stay) { this.feed([x, y, z]); return; }
    if (!this.pos) this.rapid([x, y, this.clearance]);
    else if (Math.hypot(this.pos[0] - x, this.pos[1] - y) > 1e-9) { this.rapid([this.pos[0], this.pos[1], Math.max(this.pos[2], this.safe)]); this.rapid([x, y, this.safe]); }
    const approach = Math.min(this.safe, Math.max(z, this.top) + 1);
    if (this.pos[2] > approach + 1e-9) this.rapid([x, y, Math.max(approach, z)]);
    this.feed([x, y, z]);
  }
  cycle(c) { if (!this.pos) this.rapid([c.p[0], c.p[1], this.clearance]); this.moves.push({ k: 'cyc', ...c }); this.pos = [c.p[0], c.p[1], c.init]; }
  finish() { if (this.pos) this.rapid([this.pos[0], this.pos[1], this.clearance]); return this.moves; }
}

/** Canned cycles expanded into plain moves (G98: back to the initial plane). */
export function expandMoves(moves) {
  const out = [];
  for (const m of moves) {
    if (m.k !== 'cyc') { out.push(m); continue; }
    const [x, y, zb] = m.p;
    out.push({ k: 'r', p: [x, y, m.init] });
    out.push({ k: 'r', p: [x, y, m.r] });
    if (m.cycle === 'peck' && m.q > 0) {
      let z = m.r;
      while (z - m.q > zb + 1e-9) {
        const next = z - m.q;
        out.push({ k: 'f', p: [x, y, next], f: m.f });
        out.push({ k: 'r', p: [x, y, m.r] });
        out.push({ k: 'r', p: [x, y, next + 0.5] });
        z = next;
      }
    }
    out.push({ k: 'f', p: [x, y, zb], f: m.f });
    // A tapping cycle feeds back out (the spindle reverses) before the rapid.
    if (m.cycle === 'tap') out.push({ k: 'f', p: [x, y, m.r], f: m.f });
    if (m.dwell > 0) out.push({ k: 'dwell', p: [x, y, zb], s: m.dwell });
    out.push({ k: 'r', p: [x, y, m.init] });
  }
  return out;
}

/** Colours of the toolpath lines. */
export const PATH_COLORS = { rapid: '#e5484d', feed: '#2fb344', plunge: '#f2a000' };

/** Moves → view lines: rapids, plunges and cuts in their own colours. */
export function movesToLines(moves, start = null) {
  const lines = []; let pos = start; let cur = null;
  for (const m of expandMoves(moves)) {
    if (!m.p || m.k === 'dwell') continue;
    if (!pos) { pos = m.p; continue; }
    const kind = m.k === 'r' ? 'rapid' : m.p[2] < pos[2] - 1e-9 && Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1]) < 1e-9 ? 'plunge' : 'feed';
    if (!cur || cur.kind !== kind) { cur = { kind, points: [pos] }; lines.push(cur); }
    cur.points.push(m.p);
    pos = m.p;
  }
  return lines.map((l) => ({ points: l.points, color: PATH_COLORS[l.kind], width: l.kind === 'feed' ? 2 : 1 }));
}

/** Feed and rapid lengths (mm) and the time (s) at the moves' feeds and the rapid rate (mm/min). */
export function pathStats(moves, rapidRate = 5000, start = null) {
  let feed = 0; let rapid = 0; let time = 0; let pos = start;
  for (const m of expandMoves(moves)) {
    if (m.k === 'dwell') { time += m.s; continue; }
    if (!m.p) continue;
    if (pos) {
      const L = dist3(pos, m.p);
      if (m.k === 'r') { rapid += L; time += (L / rapidRate) * 60; } else { feed += L; time += (L / Math.max(1, m.f ?? 100)) * 60; }
    }
    pos = m.p;
  }
  return { feed, rapid, time };
}

/** Bounds of the moves' points. */
export function movesBounds(moves) {
  const lo = [Infinity, Infinity, Infinity]; const hi = [-Infinity, -Infinity, -Infinity];
  for (const m of expandMoves(moves)) if (m.p) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.p[k]); hi[k] = Math.max(hi[k], m.p[k]); }
  return { lo, hi };
}

/** Heights from just under `top` down to `bottom` in equal steps no deeper than `step`. */
export function stepLevels(top, bottom, step) {
  if (!(top > bottom + 1e-9)) return [bottom];
  const n = Math.max(1, Math.ceil((top - bottom) / Math.max(0.01, step) - 1e-9));
  return Array.from({ length: n }, (_, k) => round(top - ((k + 1) * (top - bottom)) / n));
}
