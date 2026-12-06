// CAM operations and dressups (no DOM): each generator turns an operation's inputs into moves (cam-lib.js).
//
// Input of a generator: { model (machiningModel), stock, tool (toolOf), clearance, safe, p (the operation's
// props), faces ([{ name, face }] picked on the model), holes ([hole] picked or found), polylines ([[x, y, z]…]
// of engraved curves) }. Output: { moves, warnings }.
//
// 2.5D regions use the polygon offsetting of cam-geom.js: loops with material on the left (outer CCW, holes CW),
// a tool centre may go where the region shrunk by the tool radius (plus the stock to leave) still is.
import { offsetLoops, clipPolyline, insideRegion, loopArea, reverseLoop, rectLoop, circleLoop, loopLength, dropCutter, cleanLoop } from '../cad/cam-geom.js';
import { PathBuilder, stepLevels, shadowLoops, faceLoops, stockBox, cutterOf, tipLength, expandMoves, round } from './cam-lib.js';

const D2R = Math.PI / 180;
const num = (v, def) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : def);
const dist2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ccw = (l) => (loopArea(l) < 0 ? reverseLoop(l) : l);
const cw = (l) => (loopArea(l) > 0 ? reverseLoop(l) : l);

/** Start and final depth: the operation's own values, or the automatic ones. */
function depths(I, autoStart, autoFinal) {
  const p = I.p;
  if (p.AutoDepths === false) return { start: Number(p.StartDepth), final: Number(p.FinalDepth) };
  return { start: autoStart, final: autoFinal };
}

const builder = (I) => new PathBuilder({ tool: I.tool, clearance: I.clearance, safe: I.safe, top: stockBox(I.stock).z1 });
const stepdownOf = (I) => Math.max(0.01, Number(I.p.StepDown) || I.tool.d);
const stepoverOf = (I) => Math.max(0.01, ((Number(I.p.StepOver) || 50) / 100) * I.tool.d);
const allowanceOf = (I) => Math.max(0, Number(I.p.StockToLeave) || 0);

/** The loop started at the point nearest `from` and run in the cutting direction. */
function startNearest(loop, from) {
  if (!from) return loop;
  let best = 0; let bd = Infinity;
  loop.forEach((q, i) => { const d = dist2(q, from); if (d < bd) { bd = d; best = i; } });
  return [...loop.slice(best), ...loop.slice(0, best)];
}

/** One closed loop at height z (the tool goes down at its first point, round and back to it). */
function cutLoop(pb, loop, z, { stay = false } = {}) {
  pb.moveTo(loop[0][0], loop[0][1], z, { stay });
  for (let i = 1; i < loop.length; i++) pb.feed([loop[i][0], loop[i][1], z]);
  pb.feed([loop[0][0], loop[0][1], z]);
}

/** Is the straight segment a → b inside the region (so the tool may feed across instead of lifting)? */
function segmentInside(a, b, region) {
  if (dist2(a, b) < 1e-9) return true;
  const pieces = clipPolyline([a, b], region);
  return pieces.length === 1 && dist2(pieces[0][0], a) < 1e-6 && dist2(pieces[0].at(-1), b) < 1e-6;
}

/** Climb or conventional: the loops' direction for a cut with the material on `materialSide` ('left' or 'right' of an outer CCW loop). */
function orient(loop, { inside, climb }) {
  // Spindle clockwise: climb milling keeps the material on the right of the travel. Inside a region (a pocket)
  // the material is outside the loop: CCW travel; around a part the material is inside: CW travel.
  const wantCCW = inside ? climb : !climb;
  return wantCCW ? ccw(loop) : cw(loop);
}

// ───────────────────────── facing

export function genFacing(I) {
  const { model, stock, tool } = I;
  const b = stockBox(stock);
  const { start, final } = depths(I, b.z1, model.hi[2] + allowanceOf(I));
  const pb = builder(I);
  const step = stepoverOf(I); const r = tool.r;
  const levels = start > final + 1e-9 ? stepLevels(start, final, stepdownOf(I)) : [];
  const angle = (Number(I.p.Angle) || 0) * D2R;
  const ux = [Math.cos(angle), Math.sin(angle)]; const uy = [-Math.sin(angle), Math.cos(angle)];
  // Raster lines across the stock (in the pattern's frame), the tool centre running r past the stock's edges.
  const corners = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
  const s = corners.map((c) => c[0] * ux[0] + c[1] * ux[1]); const t = corners.map((c) => c[0] * uy[0] + c[1] * uy[1]);
  const s0 = Math.min(...s) - r - 1; const s1 = Math.max(...s) + r + 1;
  const t0 = Math.min(...t) + r * 0.5; const t1 = Math.max(...t) - r * 0.5;
  const rows = []; for (let v = t0; ; v += step) { rows.push(Math.min(v, Math.max(t0, t1))); if (v >= t1 - 1e-9) break; }
  const clip = stock.kind === 'cylinder' ? [circleLoop(stock.cx, stock.cy, stock.r + r * 0.5)] : null;
  for (const z of levels) {
    let flip = false; let first = true;
    for (const v of rows) {
      const a = [s0 * ux[0] + v * uy[0], s0 * ux[1] + v * uy[1]]; const c = [s1 * ux[0] + v * uy[0], s1 * ux[1] + v * uy[1]];
      const pieces = clip ? clipPolyline([a, c], clip) : [[a, c]];
      for (const piece of pieces) {
        const [p0, p1] = flip ? [piece.at(-1), piece[0]] : [piece[0], piece.at(-1)];
        // Next row from the end of the last (outside the stock: a straight feed across is safe).
        pb.moveTo(p0[0], p0[1], z, { stay: !first && !clip });
        pb.feed([p1[0], p1[1], z]);
        first = false;
      }
      flip = !flip;
    }
  }
  return { moves: pb.finish(), warnings: [] };
}

// ───────────────────────── profile

/** The loops a profile or chamfer follows: from picked faces, or the model's outline (shadow at the bottom). */
function outlineLoops(I, z, { holes = false } = {}) {
  if (I.faces?.length) {
    const out = [];
    for (const { face } of I.faces) {
      try { const fl = faceLoops(face); out.push(fl.outer); if (holes) out.push(...fl.inner); } catch { /* not planar */ }
    }
    return out;
  }
  const loops = shadowLoops(I.model, z);
  return holes ? loops : loops.filter((l) => loopArea(l) > 0);
}

/** Tab centres: `count` points evenly along a closed loop. */
export function tabCenters(loop, count) {
  const L = loopLength(loop);
  if (!(count > 0) || L <= 0) return [];
  const out = [];
  for (let k = 0; k < count; k++) {
    let s = ((k + 0.5) * L) / count;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i]; const b = loop[(i + 1) % loop.length]; const d = dist2(a, b);
      if (s <= d || i === loop.length - 1) { const t = d > 0 ? Math.min(1, s / d) : 0; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); break; }
      s -= d;
    }
  }
  return out;
}

export function genProfile(I) {
  const { model, stock, tool } = I;
  const inside = I.p.Side === 'inside';
  const climb = I.p.Direction !== 'conventional';
  const allow = allowanceOf(I);
  const faceZ = I.faces?.length ? Math.min(...I.faces.map(({ face }) => face.center.z)) : null;
  const { start, final } = depths(I, stockBox(stock).z1, inside && faceZ != null ? faceZ : model.lo[2]);
  const src = outlineLoops(I, final);
  if (!src.length) throw new Error('nothing to profile');
  const off = (tool.r + allow) * (inside ? -1 : 1);
  const paths = offsetLoops(src.map(ccw), off).map((l) => orient(cleanLoop(l), { inside, climb }));
  if (!paths.length) throw new Error('the tool does not fit');
  const levels = stepLevels(start, final, stepdownOf(I));
  const pb = builder(I);
  for (const loop of paths) {
    const ordered = startNearest(loop, pb.pos);
    levels.forEach((z, k) => cutLoop(pb, ordered, z, { stay: k > 0 }));
  }
  let moves = pb.finish();
  const tabs = Math.round(Number(I.p.Tabs) || 0);
  if (tabs > 0 && !inside) {
    const centers = paths.flatMap((l) => tabCenters(l, tabs));
    moves = applyTabs(moves, centers, (Number(I.p.TabWidth) || 4) / 2 + tool.r, final + (Number(I.p.TabHeight) || 2));
  }
  return { moves, warnings: [], loops: paths };
}

// ───────────────────────── tabs (also a dressup)

/** Feed moves below `ztab` lifted to it within `half` (XY) of a tab centre. */
export function applyTabs(moves, centers, half, ztab) {
  if (!centers.length) return moves;
  const inTab = (x, y) => centers.some((c) => Math.hypot(x - c[0], y - c[1]) < half);
  const out = []; let pos = null;
  for (const m of moves) {
    if (m.k !== 'f' || !pos || (m.p[2] >= ztab && pos[2] >= ztab)) { out.push(m); if (m.p) pos = m.p; continue; }
    const L = Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1]);
    const n = Math.max(1, Math.ceil(L / 0.25));
    let last = null;
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      const x = pos[0] + (m.p[0] - pos[0]) * t; const y = pos[1] + (m.p[1] - pos[1]) * t; let z = pos[2] + (m.p[2] - pos[2]) * t;
      const lifted = inTab(x, y) && z < ztab;
      if (lifted) z = ztab;
      // Keep only the points where the height changes (and the end).
      if (last !== null && last !== lifted) {
        const px = pos[0] + (m.p[0] - pos[0]) * ((s - 1) / n); const py = pos[1] + (m.p[1] - pos[1]) * ((s - 1) / n); const pz0 = pos[2] + (m.p[2] - pos[2]) * ((s - 1) / n);
        out.push({ ...m, p: [px, py, last ? ztab : pz0] });
        out.push({ ...m, p: [px, py, lifted ? ztab : pz0] });
      }
      if (s === n) out.push({ ...m, p: [x, y, z] });
      last = lifted;
    }
    pos = m.p;
  }
  return out;
}

/** Passes: runs of horizontal feed moves (with their start point) → [{ points, z, closed }]. */
export function passesOf(moves) {
  const out = []; let pos = null; let cur = null;
  for (const m of expandMoves(moves)) {
    if (!m.p) continue;
    const horizontal = m.k === 'f' && pos && Math.abs(m.p[2] - pos[2]) < 1e-9;
    if (horizontal) { if (!cur) { cur = { points: [pos], z: pos[2] }; out.push(cur); } cur.points.push(m.p); } else cur = null;
    pos = m.p;
  }
  for (const p of out) p.closed = p.points.length > 3 && dist2(p.points[0], p.points.at(-1)) < 1e-6;
  return out;
}

export function dressTabs(moves, { count = 4, width = 4, height = 2, tool }) {
  const passes = passesOf(moves).filter((p) => p.closed);
  if (!passes.length) return moves;
  const zmin = Math.min(...passes.map((p) => p.z));
  const bottom = passes.filter((p) => Math.abs(p.z - zmin) < 1e-6);
  const seen = []; const centers = [];
  for (const p of bottom) {
    const loop = p.points.slice(0, -1);
    const key = `${round(loopArea(loop), 1e3)}`;
    if (seen.includes(key)) continue;
    seen.push(key); centers.push(...tabCenters(loop, count));
  }
  return applyTabs(moves, centers, width / 2 + tool.r, zmin + height);
}

// ───────────────────────── pocket

/** The pocket's region: picked floor faces' outlines (islands from their holes), or the model's open areas. */
function pocketRegion(I) {
  if (!I.faces?.length) throw new Error('pick the pocket floor faces');
  return I.faces.map(({ face }) => { const fl = faceLoops(face); return { loops: [fl.outer, ...fl.inner], z: fl.z }; });
}

/** Cuts nested rings (innermost first), feeding across when the link stays inside `region`. */
function cutRings(pb, rings, z, region, climb) {
  let first = true;
  for (const ring of [...rings].reverse()) {
    for (const raw of ring) {
      const loop = startNearest(orient(raw, { inside: true, climb }), pb.pos);
      const stay = !first && pb.pos && Math.abs(pb.pos[2] - z) < 1e-9 && segmentInside(pb.pos, loop[0], region);
      cutLoop(pb, loop, z, { stay });
      first = false;
    }
  }
}

/** Zig-zag rows clipped to the region, linked by feeds when they stay inside. */
function cutZigzag(pb, region, z, step, angleDeg) {
  const a = angleDeg * D2R; const ux = [Math.cos(a), Math.sin(a)]; const uy = [-Math.sin(a), Math.cos(a)];
  const pts = region.flat();
  if (!pts.length) return;
  const s = pts.map((q) => q[0] * ux[0] + q[1] * ux[1]); const t = pts.map((q) => q[0] * uy[0] + q[1] * uy[1]);
  const s0 = Math.min(...s) - 1; const s1 = Math.max(...s) + 1; const t0 = Math.min(...t); const t1 = Math.max(...t);
  let flip = false;
  for (let v = t0 + step * 0.5; v < t1; v += step) {
    const a0 = [s0 * ux[0] + v * uy[0], s0 * ux[1] + v * uy[1]]; const a1 = [s1 * ux[0] + v * uy[0], s1 * ux[1] + v * uy[1]];
    let pieces = clipPolyline([a0, a1], region);
    if (flip) pieces = pieces.reverse().map((pc) => [...pc].reverse());
    for (const pc of pieces) {
      const stay = pb.pos && Math.abs(pb.pos[2] - z) < 1e-9 && segmentInside(pb.pos, pc[0], region);
      pb.moveTo(pc[0][0], pc[0][1], z, { stay });
      pb.feed([pc.at(-1)[0], pc.at(-1)[1], z]);
    }
    flip = !flip;
  }
}

export function genPocket(I) {
  const { tool, stock } = I;
  const climb = I.p.Direction !== 'conventional';
  const allow = allowanceOf(I); const step = stepoverOf(I);
  const pb = builder(I); const warnings = [];
  for (const reg of pocketRegion(I)) {
    const { start, final } = depths(I, Math.min(stockBox(stock).z1, I.model.hi[2]), reg.z + (Number(I.p.FloorStock) || 0));
    const toolRegion = offsetLoops(reg.loops, -(tool.r + allow));
    if (!toolRegion.length) { warnings.push('tool too large for the pocket'); continue; }
    for (const z of stepLevels(start, final, stepdownOf(I))) {
      if (I.p.Pattern === 'zigzag') {
        cutZigzag(pb, toolRegion, z, step, Number(I.p.Angle) || 0);
        // A finishing pass round the walls.
        for (const raw of toolRegion) cutLoop(pb, startNearest(orient(raw, { inside: true, climb }), pb.pos), z);
      } else {
        const rings = [toolRegion];
        for (let k = 0; k < 400; k++) { const next = offsetLoops(rings.at(-1), -step); if (!next.length) break; rings.push(next); }
        cutRings(pb, rings, z, toolRegion, climb);
      }
    }
  }
  return { moves: pb.finish(), warnings };
}

// ───────────────────────── adaptive clearing

/**
 * Clearing with a bounded engagement: at every level the tool works in from the stock's outline in rings
 * `stepover` apart (offsets of the stock outline, clipped to where the tool may go — outside the part's shadow
 * grown by the tool radius), so it never takes more than the stepover sideways; the last pass follows the part.
 */
export function genAdaptive(I) {
  const { model, stock, tool } = I;
  const allow = allowanceOf(I); const step = stepoverOf(I);
  const b = stockBox(stock);
  const { start, final } = depths(I, b.z1, Math.max(b.z0, model.lo[2]) + (Number(I.p.FloorStock) || 0));
  const pb = builder(I);
  const outline = (d) => (stock.kind === 'cylinder' ? [circleLoop(stock.cx, stock.cy, stock.r + d)] : [rectLoop(b.x0 - d, b.y0 - d, b.x1 + d, b.y1 + d)]);
  const climb = I.p.Direction !== 'conventional';
  for (const z of stepLevels(start, final, stepdownOf(I))) {
    // Only the part's outer outlines: holes and pockets inside it are other operations' work.
    const islands = shadowLoops(model, z).filter((l) => loopArea(l) > 0);
    const grown = islands.length ? offsetLoops(islands, tool.r + allow) : [];
    const allowed = [...outline(tool.r + 2), ...grown.map(reverseLoop)];
    // Rings from the stock outline (r outside it) inwards.
    const rings = [];
    for (let d = tool.r; ; d -= step) {
      const ring = offsetLoops(outline(0), d);
      if (!ring.length) break;
      rings.push(ring);
      if (rings.length > 2000) break;
    }
    for (const ring of rings) {
      for (const raw of ring) {
        const loop = orient(raw, { inside: false, climb });
        const pieces = clipPolyline([...loop, loop[0]], allowed);
        for (const pc of pieces) {
          const stay = pb.pos && Math.abs(pb.pos[2] - z) < 1e-9 && segmentInside(pb.pos, pc[0], allowed);
          pb.moveTo(pc[0][0], pc[0][1], z, { stay });
          for (let i = 1; i < pc.length; i++) pb.feed([pc[i][0], pc[i][1], z]);
        }
      }
    }
    // The last pass round the part.
    for (const raw of grown) {
      const inner = loopArea(raw) < 0;
      cutLoop(pb, startNearest(orient(raw, { inside: inner, climb }), pb.pos), z);
    }
  }
  return { moves: pb.finish(), warnings: [] };
}

// ───────────────────────── holes: drilling, helix, thread milling

const nearestOrder = (list, from = [0, 0]) => {
  const rest = [...list]; const out = []; let at = from;
  while (rest.length) { let bi = 0; let bd = Infinity; rest.forEach((h, i) => { const d = Math.hypot(h.x - at[0], h.y - at[1]); if (d < bd) { bd = d; bi = i; } }); const h = rest.splice(bi, 1)[0]; out.push(h); at = [h.x, h.y]; }
  return out;
};

export function genDrilling(I) {
  const { tool } = I;
  const holes = nearestOrder(I.holes ?? []);
  if (!holes.length) throw new Error('no holes to drill');
  const pb = builder(I);
  const peck = Math.max(0, Number(I.p.PeckDepth) || 0);
  const breakThrough = Math.max(0, num(I.p.BreakThrough, 1));
  const retract = Math.max(0, Number(I.p.RetractHeight) || 1);
  for (const h of holes) {
    const bottom = h.through ? h.bottom - breakThrough - tipLength(tool) : h.bottom;
    pb.cycle({ cycle: peck > 0 ? 'peck' : 'drill', p: [h.x, h.y, round(bottom)], r: round(h.top + retract), init: I.safe, q: peck, f: tool.plunge, dwell: Math.max(0, Number(I.p.Dwell) || 0) });
  }
  return { moves: pb.finish(), warnings: [] };
}

/** Points of a helix about (cx, cy) of radius rh from z0 to z1, `pitch` per turn, CCW when ccwDir. */
function helixPoints(cx, cy, rh, z0, z1, pitch, ccwDir, a0 = 0) {
  const turns = Math.abs(z1 - z0) / Math.max(1e-3, pitch);
  const n = Math.max(8, Math.ceil(turns * 72));
  const s = ccwDir ? 1 : -1; const out = [];
  for (let i = 1; i <= n; i++) { const t = i / n; const a = a0 + s * 2 * Math.PI * turns * t; out.push([cx + rh * Math.cos(a), cy + rh * Math.sin(a), z0 + (z1 - z0) * t]); }
  return { points: out, end: a0 + s * 2 * Math.PI * turns };
}

function circlePoints(cx, cy, rh, z, ccwDir, a0) {
  const s = ccwDir ? 1 : -1;
  return Array.from({ length: 72 }, (_, i) => { const a = a0 + (s * 2 * Math.PI * (i + 1)) / 72; return [cx + rh * Math.cos(a), cy + rh * Math.sin(a), z]; });
}

export function genHelix(I) {
  const { tool } = I;
  const climb = I.p.Direction !== 'conventional';
  const pb = builder(I); const warnings = [];
  const holes = nearestOrder(I.holes ?? []);
  if (!holes.length) throw new Error('no holes');
  const pitch = stepdownOf(I);
  for (const h of holes) {
    const rh = h.r - tool.r - allowanceOf(I);
    if (rh <= 1e-3) { warnings.push(`hole Ø${round(2 * h.r, 1e3)}: tool too large`); continue; }
    const bottom = h.through ? h.bottom - (Number(I.p.BreakThrough) || 0.5) : h.bottom;
    const top = h.top + 0.5;
    pb.moveTo(h.x + rh, h.y, top);
    const hx = helixPoints(h.x, h.y, rh, top, bottom, pitch, climb, 0);
    for (const q of hx.points) pb.feed(q, tool.feed);
    for (const q of circlePoints(h.x, h.y, rh, bottom, climb, hx.end)) pb.feed(q, tool.feed);
    pb.feed([h.x, h.y, bottom]);
    pb.rapid([h.x, h.y, I.safe]);
  }
  return { moves: pb.finish(), warnings };
}

export function genThread(I) {
  const { tool } = I;
  const pb = builder(I); const warnings = [];
  const holes = nearestOrder(I.holes ?? []);
  if (!holes.length) throw new Error('no holes');
  const pitch = Math.max(0.1, Number(I.p.Pitch) || 1.5);
  const internal = I.p.ThreadType !== 'external';
  for (const h of holes) {
    // Internal: the hole is the minor diameter; the thread's major diameter is minor + 1.0825 P (ISO metric).
    const major = Number(I.p.MajorDiameter) > 0 ? Number(I.p.MajorDiameter) : 2 * h.r + 1.0825 * pitch;
    const rh = internal ? major / 2 - tool.r : major / 2 + tool.r;
    if (internal && rh <= 1e-3) { warnings.push(`hole Ø${round(2 * h.r, 1e3)}: tool too large`); continue; }
    const bottom = h.bottom + (h.through ? 0 : pitch); const top = h.top;
    // Right-hand thread climbing up: counter-clockwise inside (climb milling).
    const right = I.p.Hand !== 'left';
    pb.moveTo(h.x, h.y, bottom);
    pb.feed([h.x + rh, h.y, bottom], tool.feed * 0.5);
    const hx = helixPoints(h.x, h.y, rh, bottom, top, pitch, right, 0);
    for (const q of hx.points) pb.feed(q, tool.feed);
    pb.feed([h.x, h.y, top], tool.feed * 0.5);
    pb.rapid([h.x, h.y, I.safe]);
  }
  return { moves: pb.finish(), warnings };
}

// ───────────────────────── engrave

export function genEngrave(I) {
  const lines = I.polylines ?? [];
  if (!lines.length) throw new Error('pick sketches or draft curves to engrave');
  const { start, final } = depths(I, I.model.hi[2], I.model.hi[2] - Math.max(0.01, Number(I.p.Depth) || 0.5));
  const pb = builder(I);
  const levels = stepLevels(start, final, stepdownOf(I));
  for (const pl of lines) {
    if (pl.length < 2) continue;
    const closed = dist2(pl[0], pl.at(-1)) < 1e-6;
    levels.forEach((z, k) => {
      const seq = k % 2 === 1 && !closed ? [...pl].reverse() : pl;
      pb.moveTo(seq[0][0], seq[0][1], z, { stay: k > 0 });
      for (let i = 1; i < seq.length; i++) pb.feed([seq[i][0], seq[i][1], z]);
    });
  }
  return { moves: pb.finish(), warnings: [] };
}

// ───────────────────────── chamfer / deburr

export function genChamfer(I) {
  const { tool, model } = I;
  if (!['chamfer', 'vbit', 'drill'].includes(tool.type)) throw new Error('a chamfer mill or V-bit is needed');
  const w = Math.max(0.01, Number(I.p.ChamferWidth) || 1);
  const extra = Math.max(0, num(I.p.ExtraDepth, 0.5));
  const k = Math.tan(((tool.tip / 2) * Math.PI) / 180);
  // The tip goes so deep that the cone is w + extra wide at the edge's height; its centre then runs `extra`
  // away from the edge, and the cone cuts a chamfer w wide.
  const depth = (w + extra) / k;
  const off = depth * k - w;
  if (depth * k > tool.r + 1e-9) throw new Error('the chamfer is wider than the tool');
  const pb = builder(I);
  const climb = I.p.Direction !== 'conventional';
  const faceZ = I.faces?.length ? I.faces.map(({ face }) => face.center.z) : null;
  const zEdge = faceZ ? Math.max(...faceZ) : model.hi[2];
  const loops = I.faces?.length ? outlineLoops(I, zEdge, { holes: true }) : model.section(zEdge - model.eps * 10);
  const paths = off > 1e-6 ? offsetLoops(loops, off) : loops.map((l) => [...l]);
  for (const raw of paths) {
    const hole = loopArea(raw) < 0;
    cutLoop(pb, startNearest(orient(raw, { inside: hole, climb }), pb.pos), zEdge - depth);
  }
  return { moves: pb.finish(), warnings: [] };
}

// ───────────────────────── 3D surface

/** The cutter-location height grid over a box: drop cutter at each node. */
function heightGrid(I, x0, y0, x1, y1, h, floor) {
  const grid = I.model.grid(); const cutter = cutterOf(I.tool);
  if (cutter.type === 'drill') cutter.type = 'flat';
  const nx = Math.max(2, Math.ceil((x1 - x0) / h) + 1); const ny = Math.max(2, Math.ceil((y1 - y0) / h) + 1);
  const hx = (x1 - x0) / (nx - 1); const hy = (y1 - y0) / (ny - 1);
  const z = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = Math.max(floor, dropCutter(grid, cutter, x0 + i * hx, y0 + j * hy, floor));
  return { nx, ny, hx, hy, x0, y0, z };
}

/** Contours of f = 0 of a grid (marching squares) chained into polylines. */
export function contours(g, level) {
  const { nx, ny, hx, hy, x0, y0, z } = g;
  const f = (i, j) => z[j * nx + i] - level;
  const pt = (id) => {
    const [kind, i, j] = id;
    if (kind === 'h') { const a = f(i, j); const b = f(i + 1, j); const t = a / (a - b); return [x0 + (i + t) * hx, y0 + j * hy]; }
    const a = f(i, j); const b = f(i, j + 1); const t = a / (a - b); return [x0 + i * hx, y0 + (j + t) * hy];
  };
  const key = (id) => id.join(',');
  const segs = [];
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    const v = [f(i, j), f(i + 1, j), f(i + 1, j + 1), f(i, j + 1)].map((x) => x > 0);
    const code = (v[0] ? 1 : 0) | (v[1] ? 2 : 0) | (v[2] ? 4 : 0) | (v[3] ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const e = { b: ['h', i, j], r: ['v', i + 1, j], t: ['h', i, j + 1], l: ['v', i, j] };
    const cases = { 1: [['l', 'b']], 2: [['b', 'r']], 3: [['l', 'r']], 4: [['r', 't']], 5: [['l', 't'], ['r', 'b']], 6: [['b', 't']], 7: [['l', 't']], 8: [['t', 'l']], 9: [['t', 'b']], 10: [['b', 'l'], ['t', 'r']], 11: [['t', 'r']], 12: [['r', 'l']], 13: [['r', 'b']], 14: [['b', 'l']] };
    for (const [a, b] of cases[code]) segs.push([e[a], e[b]]);
  }
  // Chain by shared edge ids.
  const at = new Map();
  segs.forEach((s, i) => { for (const id of s) { const k = key(id); if (!at.has(k)) at.set(k, []); at.get(k).push(i); } });
  const used = new Array(segs.length).fill(false); const out = [];
  for (let s = 0; s < segs.length; s++) {
    if (used[s]) continue;
    used[s] = true;
    const chain = [segs[s][0], segs[s][1]];
    for (let grow = true; grow;) {
      grow = false;
      const tail = key(chain.at(-1));
      for (const i of at.get(tail) ?? []) { if (used[i]) continue; used[i] = true; chain.push(key(segs[i][0]) === tail ? segs[i][1] : segs[i][0]); grow = true; break; }
    }
    out.push(chain.map(pt));
  }
  return out;
}

export function genSurface(I) {
  const { model, tool, stock } = I;
  const b = stockBox(stock);
  const allow = allowanceOf(I);
  const { final } = depths(I, b.z1, Math.max(b.z0, model.lo[2]));
  const sample = Math.max(0.05, Number(I.p.SampleInterval) || 1);
  const step = stepoverOf(I);
  const m = tool.r + sample;
  const x0 = Math.max(b.x0 - tool.r, model.lo[0] - m); const x1 = Math.min(b.x1 + tool.r, model.hi[0] + m);
  const y0 = Math.max(b.y0 - tool.r, model.lo[1] - m); const y1 = Math.min(b.y1 + tool.r, model.hi[1] + m);
  const pb = builder(I);
  if (I.p.Strategy === 'waterline') {
    const g = heightGrid(I, x0, y0, x1, y1, sample, final - 1);
    const top = Math.max(...g.z);
    const levels = stepLevels(top, final, stepdownOf(I)).filter((z) => z >= final - 1e-9);
    for (const z of levels) {
      for (const c of contours(g, z)) {
        if (c.length < 3) continue;
        pb.moveTo(c[0][0], c[0][1], z + allow);
        for (let i = 1; i < c.length; i++) pb.feed([c[i][0], c[i][1], z + allow]);
      }
    }
    return { moves: pb.finish(), warnings: [] };
  }
  // Drop cutter: zig-zag rows along X (angle 0) or Y (angle 90).
  const alongY = Math.abs(((Number(I.p.Angle) || 0) % 180) - 90) < 45;
  const grid = model.grid(); const cutter = cutterOf(tool);
  if (cutter.type === 'drill') cutter.type = 'flat';
  const zAt = (x, y) => Math.max(final, dropCutter(grid, cutter, x, y, final)) + allow;
  const [u0, u1, v0, v1] = alongY ? [y0, y1, x0, x1] : [x0, x1, y0, y1];
  const P = (u, v) => (alongY ? [v, u] : [u, v]);
  const nu = Math.max(2, Math.ceil((u1 - u0) / sample) + 1);
  let flip = false; let first = true;
  for (let v = v0; v <= v1 + 1e-9; v += step) {
    const row = Array.from({ length: nu }, (_, k) => u0 + ((u1 - u0) * k) / (nu - 1));
    if (flip) row.reverse();
    // The step to the next row is sampled too, so it never cuts into the part.
    if (!first) {
      const [px, py] = [pb.pos[0], pb.pos[1]]; const [qx, qy] = P(row[0], v);
      const n = Math.max(1, Math.ceil(Math.hypot(qx - px, qy - py) / sample));
      for (let s = 1; s <= n; s++) { const x = px + ((qx - px) * s) / n; const y = py + ((qy - py) * s) / n; pb.feed([x, y, zAt(x, y)]); }
    }
    for (const u of row) { const [x, y] = P(u, v); if (first) { pb.moveTo(x, y, zAt(x, y)); first = false; } else pb.feed([x, y, zAt(x, y)]); }
    flip = !flip;
  }
  return { moves: simplify(pb.finish()), warnings: [] };
}

/** Collinear feed points dropped (within 1 µm). */
export function simplify(moves, tol = 1e-3) {
  const out = [];
  for (const m of moves) {
    const a = out[out.length - 2]; const b = out[out.length - 1];
    if (m.k === 'f' && b?.k === 'f' && a?.p && b.f === m.f) {
      const d = [m.p[0] - a.p[0], m.p[1] - a.p[1], m.p[2] - a.p[2]]; const L = Math.hypot(...d);
      if (L > 0) {
        const w = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]]; const t = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / (L * L);
        const off = Math.hypot(w[0] - d[0] * t, w[1] - d[1] * t, w[2] - d[2] * t);
        if (t > 0 && t < 1 && off < tol) { out[out.length - 1] = m; continue; }
      }
    }
    out.push(m);
  }
  return out;
}

export const GENERATORS = { facing: genFacing, profile: genProfile, pocket: genPocket, adaptive: genAdaptive, drilling: genDrilling, helix: genHelix, thread: genThread, engrave: genEngrave, chamfer: genChamfer, surface: genSurface };

// ───────────────────────── dressups

const isPlunge = (pos, m) => m.k === 'f' && pos && m.p[2] < pos[2] - 1e-9 && Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1]) < 1e-9;
const isHorizontalFeed = (pos, m) => m?.k === 'f' && pos && Math.abs(m.p[2] - pos[2]) < 1e-9 && Math.hypot(m.p[0] - pos[0], m.p[1] - pos[1]) > 1e-9;

/** Straight plunges replaced by a zig-zag ramp along the next cut at `angle` degrees. */
export function dressRamp(moves, { angle = 5, maxLength = 20 } = {}) {
  const out = []; let pos = null;
  const k = Math.tan(Math.max(0.5, Math.min(89, angle)) * D2R);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (isPlunge(pos, m) && isHorizontalFeed(m.p, moves[i + 1])) {
      const P = m.p; const Q = moves[i + 1].p;
      const d = Math.hypot(Q[0] - P[0], Q[1] - P[1]); const L = Math.min(d, maxLength);
      const u = [(Q[0] - P[0]) / d, (Q[1] - P[1]) / d];
      const H = (pos[2] - P[2]) / k;
      let n = Math.max(2, Math.ceil(H / L)); if (n % 2) n++;
      for (let s = 1; s <= n; s++) {
        const away = s % 2 === 1;
        out.push({ k: 'f', f: moves[i + 1].f, p: [P[0] + (away ? u[0] * L : 0), P[1] + (away ? u[1] * L : 0), pos[2] - ((pos[2] - P[2]) * s) / n] });
      }
      pos = P;
      continue;
    }
    out.push(m);
    if (m.p) pos = m.k === 'cyc' ? [m.p[0], m.p[1], m.init] : m.p;
  }
  return out;
}

/** A quarter arc of radius R tangent to direction d at point P, on `side` ('left' / 'right'), before (lead-in) or after it. */
function leadArc(P, d, R, side, after) {
  const left = [-d[1], d[0]]; const s = side === 'right' ? -1 : 1;
  const m = [left[0] * s, left[1] * s];
  const C = [P[0] + m[0] * R, P[1] + m[1] * R];
  const v = [P[0] - C[0], P[1] - C[1]];
  const sigma = Math.sign(-v[1] * d[0] + v[0] * d[1]) || 1;
  const rot = (a) => [C[0] + v[0] * Math.cos(a) - v[1] * Math.sin(a), C[1] + v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  const n = 12; const pts = [];
  for (let i = 0; i <= n; i++) { const t = (Math.PI / 2) * (i / n); pts.push(rot(sigma * (after ? t : t - Math.PI / 2))); }
  return pts;
}

/** Arcs tangent to the first and last cut of every pass (the tool goes down and up away from the wall). */
export function dressLead(moves, { radius = 3, side = 'left', leadIn = true, leadOut = true } = {}) {
  const out = []; let pos = null;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (leadIn && isPlunge(pos, m) && isHorizontalFeed(m.p, moves[i + 1])) {
      const P = m.p; const Q = moves[i + 1].p; const L = Math.hypot(Q[0] - P[0], Q[1] - P[1]);
      const arc = leadArc(P, [(Q[0] - P[0]) / L, (Q[1] - P[1]) / L], radius, side, false);
      const A = arc[0];
      // The rapids down to this point come down over the arc's start instead.
      for (let j = out.length - 1; j >= 0 && out[j].k === 'r' && Math.hypot(out[j].p[0] - P[0], out[j].p[1] - P[1]) < 1e-9; j--) out[j] = { ...out[j], p: [A[0], A[1], out[j].p[2]] };
      out.push({ k: 'f', f: m.f, p: [A[0], A[1], P[2]] });
      for (let a = 1; a < arc.length; a++) out.push({ k: 'f', f: moves[i + 1].f, p: [arc[a][0], arc[a][1], P[2]] });
      pos = P; continue;
    }
    out.push(m);
    const prev = pos;
    if (m.p) pos = m.k === 'cyc' ? [m.p[0], m.p[1], m.init] : m.p;
    const next = moves[i + 1];
    if (leadOut && isHorizontalFeed(prev, m) && next?.p && next.k !== 'cyc' && next.p[2] > m.p[2] + 1e-9 && Math.hypot(next.p[0] - m.p[0], next.p[1] - m.p[1]) < 1e-9) {
      const E = m.p; const L = Math.hypot(E[0] - prev[0], E[1] - prev[1]);
      const arc = leadArc(E, [(E[0] - prev[0]) / L, (E[1] - prev[1]) / L], radius, side, true);
      for (let a = 1; a < arc.length; a++) out.push({ k: 'f', f: m.f, p: [arc[a][0], arc[a][1], E[2]] });
      const B = arc.at(-1);
      // The moves going up from E leave from the arc's end.
      for (let j = i + 1; j < moves.length && moves[j].p && moves[j].k !== 'cyc' && Math.hypot(moves[j].p[0] - E[0], moves[j].p[1] - E[1]) < 1e-9; j++) {
        out.push({ ...moves[j], p: [B[0], B[1], moves[j].p[2]] }); pos = out.at(-1).p; i = j;
      }
    }
  }
  return out;
}

/** Dog-bones: at the sharp corners of closed passes the tool goes out along the bisector into the corner. */
export function dressDogbone(moves, { tool }) {
  const r = tool.r;
  const passes = passesOf(moves).filter((p) => p.closed);
  // Corner points (by key) → the extra out-and-back move.
  const extra = new Map();
  for (const p of passes) {
    const loop = p.points.slice(0, -1);
    const sgn = Math.sign(loopArea(loop));
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const A = loop[(i - 1 + n) % n]; const V = loop[i]; const B = loop[(i + 1) % n];
      const a = [V[0] - A[0], V[1] - A[1]]; const c = [B[0] - V[0], B[1] - V[1]];
      const la = Math.hypot(...a); const lc = Math.hypot(...c);
      if (la < 1e-9 || lc < 1e-9) continue;
      const au = [a[0] / la, a[1] / la]; const cu = [c[0] / lc, c[1] / lc];
      const turn = au[0] * cu[1] - au[1] * cu[0]; const phi = Math.acos(Math.max(-1, Math.min(1, au[0] * cu[0] + au[1] * cu[1])));
      if (phi < 20 * D2R || Math.sign(turn) !== sgn) continue;
      const b = [au[0] - cu[0], au[1] - cu[1]]; const lb = Math.hypot(...b);
      const L = r * (1 / Math.sin((Math.PI - phi) / 2) - 1);
      extra.set(`${round(V[0], 1e5)},${round(V[1], 1e5)},${round(p.z, 1e5)}`, [V[0] + (b[0] / lb) * L, V[1] + (b[1] / lb) * L]);
    }
  }
  if (!extra.size) return moves;
  const out = []; const done = new Set();
  for (const m of moves) {
    out.push(m);
    if (m.k !== 'f') continue;
    const key = `${round(m.p[0], 1e5)},${round(m.p[1], 1e5)},${round(m.p[2], 1e5)}`;
    const e = extra.get(key);
    if (!e) continue;
    const once = `${key}:${out.length}`;
    if (done.has(once)) continue;
    done.add(once);
    out.push({ k: 'f', f: m.f, p: [e[0], e[1], m.p[2]] }, { k: 'f', f: m.f, p: [...m.p] });
  }
  return out;
}

export { insideRegion };
