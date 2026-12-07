// The last CAM tools on plain data (no DOM, no kernel): area rings from a section, the drag knife dressup, a
// boundary dressup by any inside test, work offsets (fixtures), a start point honoured by any toolpath, the loop
// of edges through picked ones, and toolbit files and tool libraries.
import { expandMoves } from '../wb/cam-lib.js';
import { offsetLoops, loopArea } from './cam-geom.js';

const EPS = 1e-9;
const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const same2 = (a, b, tol = 1e-6) => d2(a, b) <= tol;
const unit = (a, b) => { const l = d2(a, b); return l < EPS ? null : [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
const along = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t];

// ───────────────────────── area

/**
 * The rings an area operation cuts in a section (material loops: outer CCW, holes CW). profile: one ring a tool
 * radius off the outline, outside or inside; pocket: the region cleared in rings `step` apart, innermost first.
 * Climb milling keeps the material on the tool's right. → [ring ([x, y] …, not closed)].
 */
export function areaRings(loops, { mode = 'profile', side = 'outside', r = 3, step = 2, climb = true } = {}) {
  const region = loops.map((l) => l.map((p) => [p[0], p[1]])).filter((l) => l.length >= 3);
  if (!region.length) return [];
  const flip = (ls, reverse) => (reverse ? ls.map((l) => [...l].reverse()) : ls);
  if (mode === 'pocket') {
    const rings = [];
    let cur = offsetLoops(region, -r);
    for (let k = 0; k < 400 && cur.length; k++) { rings.push(cur); cur = offsetLoops(cur, -Math.max(0.01, step)); }
    // Inside a cleared region the material is outside the tool: CCW keeps it on the right.
    return flip(rings.reverse().flat(), !climb);
  }
  const ring = offsetLoops(region, side === 'inside' ? -r : r);
  // Round material, a CCW ring has the material on its left: climb runs the other way.
  return flip(ring, side === 'inside' ? !climb : climb);
}

// ───────────────────────── drag knife

/**
 * A drag knife's tip trails its swivel axis by `offset`: the axis runs ahead along every cut, and at a corner
 * sharper than `filterAngle` (degrees) it swivels round the corner on an arc of that radius (lifted by
 * `pivotHeight`, then back down). Gentler corners are joined straight.
 */
export function dressDragKnife(moves, { offset = 0.5, filterAngle = 11.5, pivotHeight = 0, arcStep = 10 } = {}) {
  const src = expandMoves(moves);
  if (!(offset > 0)) return src;
  // The horizontal feed moves and their directions.
  const pts = []; let pos = null;
  for (const m of src) { pts.push(pos); if (m.p) pos = m.p; }
  const dirOf = (i) => {
    const m = src[i]; const a = pts[i];
    if (!m || m.k !== 'f' || !m.p || !a || Math.abs(m.p[2] - a[2]) > 1e-9) return null;
    return unit(a, m.p);
  };
  const dirs = src.map((_, i) => dirOf(i));
  // Non-cutting moves keep the knife pointing the way it will cut next (or the way it cut last).
  const shiftFor = (i) => {
    const q = src[i].p;
    for (let j = i + 1; j < src.length; j++) { if (dirs[j]) return same2(pts[j], q) ? dirs[j] : null; if (src[j].p && !same2(src[j].p, q)) break; }
    for (let j = i; j >= 0; j--) { if (dirs[j]) return same2(src[j].p, q) ? dirs[j] : null; if (src[j].p && !same2(src[j].p, q)) break; }
    return null;
  };
  const limit = (Math.max(0, filterAngle) * Math.PI) / 180;
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const m = src[i];
    if (!m.p) { out.push(m); continue; }
    const d = dirs[i];
    if (!d) { const s = shiftFor(i); out.push(s ? { ...m, p: [...along(m.p, s, offset), ...m.p.slice(2)] } : m); continue; }
    const prev = dirs[i - 1] && same2(src[i - 1].p, pts[i]) ? dirs[i - 1] : null;
    const corner = pts[i]; const z = m.p[2];
    if (prev) {
      const turn = Math.atan2(prev[0] * d[1] - prev[1] * d[0], prev[0] * d[0] + prev[1] * d[1]);
      if (Math.abs(turn) > 1e-9) {
        if (Math.abs(turn) < limit) out.push({ k: 'f', p: [...along(corner, d, offset), z], f: m.f });
        else {
          const zs = z + Math.max(0, pivotHeight);
          if (zs > z + 1e-9) out.push({ k: 'f', p: [...along(corner, prev, offset), zs], f: m.f });
          const a0 = Math.atan2(prev[1], prev[0]);
          const n = Math.max(1, Math.ceil(Math.abs(turn) / ((Math.max(1, arcStep) * Math.PI) / 180)));
          for (let k = 1; k <= n; k++) { const a = a0 + (turn * k) / n; out.push({ k: 'f', p: [corner[0] + Math.cos(a) * offset, corner[1] + Math.sin(a) * offset, zs], f: m.f, swivel: true }); }
          if (zs > z + 1e-9) out.push({ k: 'f', p: [...along(corner, d, offset), z], f: m.f });
        }
      }
    }
    out.push({ ...m, p: [...along(m.p, d, offset), ...m.p.slice(2)] });
  }
  return out;
}

// ───────────────────────── boundary by an inside test

/**
 * Only the cuts where `inside(p)` holds (or does not, keepInside false): elsewhere the tool lifts to the path's
 * top height and moves over. Feed moves are split every `step` mm so a cut crossing the boundary stops near it.
 */
export function dressBoundaryBy(moves, inside, { keepInside = true, step = 1 } = {}) {
  const src = expandMoves(moves);
  const top = Math.max(...src.filter((m) => m.p).map((m) => m.p[2]));
  const keep = (p) => Boolean(inside(p)) === keepInside;
  const out = []; let pos = null; let wasOut = false;
  for (const m of src) {
    if (!m.p || m.k === 'r' || m.k === 'raw' || m.k === 'probe' || m.k === 'dwell') { out.push(m); if (m.p) pos = m.p; wasOut = false; continue; }
    const pieces = [];
    const L = pos ? Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1], m.p[2] - pos[2]) : 0;
    const n = pos ? Math.min(2000, Math.max(1, Math.ceil(L / Math.max(0.01, step)))) : 1;
    for (let k = 1; k <= n; k++) pieces.push(k === n ? m.p : m.p.map((v, j) => pos[j] + ((v - pos[j]) * k) / n));
    for (const p of pieces) {
      if (!keep(p)) { if (!wasOut) out.push({ k: 'r', p: [out.at(-1)?.p?.[0] ?? p[0], out.at(-1)?.p?.[1] ?? p[1], top] }); wasOut = true; continue; }
      if (wasOut) { out.push({ k: 'r', p: [p[0], p[1], top] }); wasOut = false; }
      out.push({ ...m, p });
    }
    pos = m.p;
  }
  return out;
}

// ───────────────────────── fixtures

export const FIXTURES = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'];
/** The work offsets of a job in order (unknown ones dropped, each once; G54 when there are none). */
export function fixturesOf(list) {
  const out = [];
  for (const x of Array.isArray(list) ? list : String(list ?? '').split(/[\s,;]+/)) { const k = String(x).trim().toUpperCase(); if (FIXTURES.includes(k) && !out.includes(k)) out.push(k); }
  return out.length ? out : ['G54'];
}

// ───────────────────────── start point

/** Moves split into passes: { lead: rapids, body: the cutting moves up to the next rapid } and the closing rapids. */
export function splitPasses(moves) {
  const passes = []; let lead = []; let body = null;
  for (const m of moves) {
    if (m.k === 'raw' || m.k === 'probe') return null;
    if (m.k === 'r') { if (body) { passes.push({ lead, body }); lead = []; body = null; } lead.push(m); continue; }
    if (m.k === 'cyc') { if (body) { passes.push({ lead, body }); lead = []; } passes.push({ lead, body: [m] }); lead = []; body = null; continue; }
    (body ??= []).push(m);
  }
  if (body) { passes.push({ lead, body }); lead = []; }
  return { passes, tail: lead };
}
const entryOf = (pass) => pass.body[0].p;
/** The depth a pass starts at (drilling cycles all count as one level: their order never cuts deeper first). */
const levelOf = (pass) => (pass.body[0].k === 'cyc' ? -Infinity : pass.body[0].p[2]);
const exitOf = (pass) => { const m = pass.body.at(-1); return m.k === 'cyc' ? [m.p[0], m.p[1], m.init] : m.p; };
const boxOf = (pass) => {
  const pts = pass.body.map((m) => m.p).filter(Boolean);
  return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
};
const inBox = (a, b) => a.x0 >= b.x0 - 1e-9 && a.y0 >= b.y0 - 1e-9 && a.x1 <= b.x1 + 1e-9 && a.y1 <= b.y1 + 1e-9;

/** A pass whose cuts are closed rings at falling heights, all starting where it plunges: the rings, else null. */
function ringsOf(pass, from) {
  if (pass.body.some((m) => m.k !== 'f' || !m.p)) return null;
  const rings = []; let pos = from; let cur = null;
  for (const m of pass.body) {
    if (!pos) return null;
    const vertical = same2(m.p, pos, 1e-9) && m.p[2] < pos[2] - 1e-9;
    if (vertical) { cur = { z: m.p[2], plungeF: m.f, pts: [m.p.slice(0, 2)], f: null }; rings.push(cur); } else if (cur && Math.abs(m.p[2] - cur.z) < 1e-9) { cur.pts.push(m.p.slice(0, 2)); cur.f ??= m.f; } else return null;
    pos = m.p;
  }
  if (!rings.length) return null;
  const start = rings[0].pts[0];
  for (const r of rings) if (r.pts.length < 4 || !same2(r.pts[0], r.pts.at(-1)) || !same2(r.pts[0], start)) return null;
  return rings;
}

/**
 * The toolpath begun as near `point` as it can be without cutting a deeper level first: among the first passes at
 * the starting depth that are separate features (no one inside another), the one nearest the point goes first,
 * and a closed ring (at every depth of its pass) is entered at its corner nearest the point.
 */
export function applyStartPoint(moves, point) {
  const pt = [Number(point?.[0]) || 0, Number(point?.[1]) || 0];
  const split = splitPasses(moves);
  if (!split?.passes.length) return moves;
  const { passes, tail } = split;
  const z0 = levelOf(passes[0]);
  let n = 0; while (n < passes.length && (levelOf(passes[n]) === z0 || Math.abs(levelOf(passes[n]) - z0) < 1e-6)) n++;
  const boxes = passes.slice(0, n).map(boxOf);
  const free = boxes.map((b, i) => boxes.every((c, j) => i === j || (!inBox(b, c) && !inBox(c, b))));
  const nearest = (pass) => Math.min(...pass.body.filter((m) => m.p).map((m) => d2(m.p, pt)));
  let best = 0;
  if (free[0]) for (let i = 1; i < n; i++) if (free[i] && nearest(passes[i]) < nearest(passes[best]) - 1e-9) best = i;
  const order = [best, ...passes.map((_, i) => i).filter((i) => i !== best)];
  const heights = passes.map((p) => ({ travel: Math.max(...p.lead.map((m) => m.p[2]), -Infinity), approach: p.lead.at(-1)?.p[2] ?? null }));
  // The first pass: entered at its corner nearest the point when it is made of closed rings.
  const first = passes[best];
  const lastLead = first.lead.at(-1)?.p ?? null;
  const rings = ringsOf(first, lastLead);
  let body = first.body;
  if (rings) {
    const loop = rings[0].pts.slice(0, -1);
    let j = 0; loop.forEach((p, i) => { if (d2(p, pt) < d2(loop[j], pt) - 1e-12) j = i; });
    const q = loop[j];
    const rotated = [];
    let ok = true;
    for (const r of rings) {
      const L = r.pts.slice(0, -1); const k = L.findIndex((p) => same2(p, q));
      if (k < 0) { ok = false; break; }
      const seq = [...L.slice(k), ...L.slice(0, k), L[k]];
      rotated.push({ k: 'f', p: [q[0], q[1], r.z], f: r.plungeF }, ...seq.slice(1).map((p) => ({ k: 'f', p: [p[0], p[1], r.z], f: r.f })));
    }
    if (ok) body = rotated;
  }
  const out = []; let pos = null;
  order.forEach((idx, k) => {
    const pass = idx === best ? { ...first, body } : passes[idx];
    const S = entryOf(pass);
    const travel = [heights[k].travel, heights[idx].travel, ...heights.map((h) => h.travel)].find(Number.isFinite) ?? S[2];
    const approach = pass.lead.at(-1)?.p[2] ?? null;
    if (pass.lead.length || k === 0) {
      const lead = [];
      if (pos) lead.push([pos[0], pos[1], Math.max(pos[2], travel)]);
      lead.push([S[0], S[1], travel]);
      if (approach != null && approach < travel - 1e-9) lead.push([S[0], S[1], approach]);
      for (const p of lead) if (!pos || Math.hypot(p[0] - pos[0], p[1] - pos[1], p[2] - pos[2]) > 1e-9) { out.push({ k: 'r', p }); pos = p; }
    }
    out.push(...pass.body);
    pos = exitOf(pass);
  });
  for (const m of tail) { const p = [pos[0], pos[1], m.p[2]]; out.push({ ...m, p }); pos = p; }
  return out;
}

// ───────────────────────── edge loops

/**
 * The loop of edges a selection completes: of the faces' wires that hold every picked edge, a horizontal one
 * first, then the one with the fewest edges. candidates: [{ edges: [index], horizontal }] → edge indices or null.
 */
export function chooseLoop(candidates, picked) {
  const want = [...new Set(picked)];
  const fits = candidates.filter((c) => want.every((e) => c.edges.includes(e)));
  if (!fits.length) return null;
  fits.sort((a, b) => Number(b.horizontal) - Number(a.horizontal) || a.edges.length - b.edges.length);
  return fits[0].edges;
}

// ───────────────────────── toolbits and libraries

export const TOOLBIT_KIND = 'mycam-toolbit';
export const LIBRARY_KIND = 'mycam-tool-library';
const BIT_KEYS = ['ToolType', 'Diameter', 'CornerRadius', 'TipAngle', 'Flutes', 'FluteLength', 'Length', 'ShankDiameter', 'Material', 'SpindleSpeed', 'FeedRate', 'PlungeRate'];

/** A toolbit (tool shape and feeds) from the properties of a toolbit object or a tool controller. */
export function toolBitOf(name, props = {}) {
  const parameters = {};
  for (const k of BIT_KEYS) {
    const v = k === 'ToolType' ? props.Shape ?? props.ToolType : props[k];
    if (v != null && v !== '') parameters[k] = v;
  }
  return { kind: TOOLBIT_KIND, version: 1, name: String(name ?? 'Tool'), parameters };
}
export const toolBitText = (bit) => `${JSON.stringify(bit, null, 2)}\n`;
/** A toolbit read from a file's text, or null. */
export function parseToolBit(text) {
  let v;
  try { v = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  if (v?.kind !== TOOLBIT_KIND || typeof v.parameters !== 'object' || !v.parameters) return null;
  const parameters = {};
  for (const k of BIT_KEYS) if (k in v.parameters) parameters[k] = k === 'ToolType' || k === 'Material' ? String(v.parameters[k]) : Number(v.parameters[k]);
  if (!(parameters.Diameter > 0)) return null;
  return { kind: TOOLBIT_KIND, version: 1, name: String(v.name ?? 'Tool'), parameters };
}
/** The tool controller properties of a toolbit. */
export function controllerProps(bit) {
  const p = bit.parameters; const out = {};
  for (const k of ['ToolType', 'Diameter', 'CornerRadius', 'TipAngle', 'Flutes', 'FluteLength', 'SpindleSpeed', 'FeedRate', 'PlungeRate']) if (p[k] != null) out[k] = p[k];
  return out;
}

/** Tool libraries [{ name, bits }] from a file's text (one library or a list), or null. */
export function parseLibraries(text) {
  let v;
  try { v = typeof text === 'string' ? JSON.parse(text) : text; } catch { return null; }
  const list = v?.kind === LIBRARY_KIND ? v.libraries : null;
  if (!Array.isArray(list)) return null;
  return list.map((l) => ({ name: String(l.name ?? 'Library'), bits: (l.bits ?? []).map(parseToolBit).filter(Boolean) })).filter((l) => l.name);
}
export const librariesText = (libs) => `${JSON.stringify({ kind: LIBRARY_KIND, version: 1, libraries: libs }, null, 2)}\n`;
/** Libraries with one merged in (a library of the same name gets the bits it does not have yet). */
export function mergeLibraries(libs, add) {
  const out = libs.map((l) => ({ name: l.name, bits: [...l.bits] }));
  for (const l of add) {
    const have = out.find((x) => x.name === l.name);
    if (!have) { out.push({ name: l.name, bits: [...l.bits] }); continue; }
    for (const b of l.bits) if (!have.bits.some((x) => x.name === b.name)) have.bits.push(b);
  }
  return out;
}

/**
 * The side outline of a tool (in XZ, tip at the origin, up the Z axis): flutes of the cutting diameter, then the
 * shank. → [[x, 0, z] …] closed.
 */
export function toolBitOutline({ type = 'endmill', d = 6, rc = 0, tip = 118, fluteLength = 20, length = 50, shank = 6 } = {}) {
  const r = d / 2; const s = Math.max(0.05, shank / 2); const fl = Math.max(0.1, Math.min(fluteLength, length)); const L = Math.max(fl, length);
  const right = [];
  if (type === 'ball') for (let k = 0; k <= 8; k++) { const a = (-Math.PI / 2) + (k * Math.PI) / 16; right.push([r * Math.cos(a), r + r * Math.sin(a)]); }
  else if (type === 'bullnose' && rc > 0) { right.push([0, 0], [r - rc, 0]); for (let k = 1; k <= 6; k++) { const a = (-Math.PI / 2) + (k * Math.PI) / 12; right.push([r - rc + rc * Math.cos(a), rc + rc * Math.sin(a)]); } }
  else if (['drill', 'chamfer', 'vbit'].includes(type)) right.push([0, 0], [r, r / Math.tan(((tip / 2) * Math.PI) / 180)]);
  else right.push([0, 0], [r, 0]);
  right.push([r, fl], [s, fl], [s, L], [0, L]);
  const half = right.filter((p, i) => i === 0 || !same2(p, right[i - 1], 1e-12));
  const left = half.slice(1, -1).reverse().map(([x, z]) => [-x, z]);
  const pts = [...half, ...left].map(([x, z]) => [x, 0, z]);
  return [...pts, pts[0]];
}

void loopArea;
