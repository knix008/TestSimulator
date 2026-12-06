// Automatic dimensions for drawing views: the overall size (one dimension per model direction across the views),
// the diameters of holes (each size once, "n×" when it repeats), the radii of fillets and arcs, and the positions of
// the holes from the view's left and bottom edges (baseline: every position from the edge; chain: one after the
// other). Every dimension is attached to the model's vertices and circular edges, so it follows model changes like a
// dimension placed by hand. Placing: linear dimensions stack outside the view's outline (above or below, right or
// left; the first side that is free of other views, dimensions and notes), radius and diameter labels go outside the
// outline along the first free direction. No DOM, no kernel: it works on a composed page (techdraw-compose.js).
import { axisOf, boxesOverlap } from './techdraw-geom.js';
import { textWidth } from '../cad/text-metrics.js';

export const AUTO_GAP = 8;   // page mm from the view's outline to the first dimension line
export const AUTO_STEP = 7;  // page mm between stacked dimension lines
const SIZE = 3.5;
const EPS = 1e-4;
const GROUP_ORDER = ['Front', 'Top', 'Right', 'Left', 'Bottom', 'Rear', 'Main'];

/** A view frame's outline box on the page (page mm, y down). */
export function framePageBox(f) {
  const b = f.proj.box;
  const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(f.T.toPage);
  return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
}

const refKey = (view, sub, type, refs) => `${view}|${sub}|${type}|${(refs ?? []).flatMap((r) => (r.subs ?? []).map((s) => `${r.obj}.${s}`)).sort().join(',')}`;

/** [{ obj, sub }, …] → linkSubList references in order ({ obj, subs }, the same object's subs together when next to each other). */
function refsOf(list) {
  const out = [];
  for (const { obj, sub } of list) {
    const last = out[out.length - 1];
    if (last && last.obj === obj) last.subs.push(sub); else out.push({ obj, subs: [sub] });
  }
  return out;
}

/** The vertex lying on the line axis = value (0: u, 1: v) farthest toward `prefer` (+1 / −1) along the other axis. */
function edgeVertex(verts, axis, value, prefer) {
  let best = null;
  for (const v of verts) {
    if (!v.obj || !v.sub || Math.abs(v.uv[axis] - value) > EPS) continue;
    if (!best || (v.uv[1 - axis] - best.uv[1 - axis]) * prefer > 0) best = v;
  }
  return best;
}

/** Distinct circles of a view (the two edges of a hole seen end on are one circle). */
function distinctCircles(list) {
  const seen = new Map();
  for (const c of list ?? []) {
    if (!c.obj || !c.sub) continue;
    const k = `${Math.round(c.c[0] / EPS)}|${Math.round(c.c[1] / EPS)}|${Math.round(c.r / EPS)}|${c.full !== false}`;
    if (!seen.has(k)) seen.set(k, c);
  }
  return [...seen.values()];
}

/** Distinct values (within EPS), sorted, each with the first item that has it. */
function distinctBy(items, value) {
  const out = [];
  for (const it of [...items].sort((a, b) => value(a) - value(b))) if (!out.length || Math.abs(value(it) - value(out[out.length - 1])) > EPS) out.push(it);
  return out;
}

/**
 * Plans automatic dimensions for view frames of a composed page.
 * `targets`: frames (model.frames values) to dimension; `options`: { style: 'Baseline' | 'Chain', overall, holes,
 * radii (booleans, default true), existing: [{ View, SubView, DimType, References, value }] (dimensions already on
 * the page: their directions and sizes are not dimensioned again) }.
 * Returns [{ props, box }]: the td.dimension properties and the page box its text takes.
 */
export function planAutoDimensions(model, targets, options = {}) {
  const { style = 'Baseline', overall = true, holes = true, radii = true, existing = [] } = options;
  const frames = [...model.frames.values()];
  const viewOwners = new Set(frames.map((f) => f.name));
  const W = model.width; const H = model.height;
  // What must stay clear: every view's outline, the texts of dimensions and the other annotations.
  const obstacles = frames.map(framePageBox);
  for (const pr of model.prims) {
    if (!pr.owner || pr.owner === model.page || viewOwners.has(pr.owner) || pr.screen) continue;
    if (pr.t === 'text' || pr.layer !== 'DIMENSIONS') obstacles.push(primBoxOf(pr));
  }
  const placed = [];
  const free = (box) => box.x0 >= 10 && box.y0 >= 10 && box.x1 <= W - 10 && box.y1 <= H - 10
    && !obstacles.some((o) => boxesOverlap(box, o, 0.5)) && !placed.some((o) => boxesOverlap(box, o, 0.8));

  const ordered = [...targets].sort((a, b) => GROUP_ORDER.indexOf(a.sub) - GROUP_ORDER.indexOf(b.sub));
  const subOf = (f) => (f.sub === 'Main' ? '' : f.sub);
  // Directions and sizes already dimensioned.
  const axesDone = new Set(); const diaDone = new Set(); const radDone = new Set(); const keys = new Set();
  for (const e of existing) {
    keys.add(refKey(e.View, e.SubView ?? '', e.DimType, e.References));
    if (e.DimType === 'Diameter' && Number.isFinite(e.value)) diaDone.add(Math.round(e.value / 2 / EPS));
    if (e.DimType === 'Radius' && Number.isFinite(e.value)) radDone.add(Math.round(e.value / EPS));
    const f = frames.find((x) => x.name === e.View && (subOf(x) === (e.SubView ?? '') || x.sub === e.SubView));
    if (!f || !Number.isFinite(e.value)) continue;
    const b = f.proj.box;
    if (e.DimType === 'DistanceX' && Math.abs(e.value - (b.x1 - b.x0)) < 1e-3) { const k = axisOf(f.proj.basis.x); if (k !== null) axesDone.add(k); }
    if (e.DimType === 'DistanceY' && Math.abs(e.value - (b.y1 - b.y0)) < 1e-3) { const k = axisOf(f.proj.basis.y); if (k !== null) axesDone.add(k); }
  }

  const out = [];
  const push = (f, props, box) => {
    const k = refKey(f.name, subOf(f), props.DimType, props.References);
    if (props.References && keys.has(k)) return;
    keys.add(k);
    placed.push(box);
    out.push({ props: { View: f.name, SubView: subOf(f), ...props }, box });
  };

  for (const f of ordered) {
    if (Math.abs(f.T.rotation ?? 0) > 1e-9) continue;
    const ku = axisOf(f.proj.basis.x); const kv = axisOf(f.proj.basis.y);
    if (ku === null || kv === null) continue; // oblique (isometric) views get no automatic dimensions
    const vb = framePageBox(f);
    const level = { top: 0, bottom: 0, left: 0, right: 0 };
    const box = f.proj.box; const verts = f.proj.verts ?? [];
    const toPage = f.T.toPage;

    /** A free line position for a horizontal ('x') or vertical ('y') dimension spanning page [lo, hi]: { side, at }. */
    const lineSpot = (kind, lo, hi, sides, levels = 1) => {
      for (const side of sides) {
        for (let k = level[side]; k < level[side] + 8; k++) {
          const boxes = [];
          for (let j = 0; j < levels; j++) {
            const d = AUTO_GAP + (k + j) * AUTO_STEP;
            const at = side === 'top' ? vb.y0 - d : side === 'bottom' ? vb.y1 + d : side === 'left' ? vb.x0 - d : vb.x1 + d;
            boxes.push(kind === 'x' ? { x0: lo - 1, x1: hi + 1, y0: at - SIZE - 2, y1: at + 0.6 } : { x0: at - SIZE - 2, x1: at + 0.6, y0: lo - 1, y1: hi + 1 });
          }
          if (boxes.every(free)) return { side, k };
        }
      }
      return { side: sides[0], k: level[sides[0]] };
    };
    const linePos = (side, k) => { const d = AUTO_GAP + k * AUTO_STEP; return side === 'top' ? vb.y0 - d : side === 'bottom' ? vb.y1 + d : side === 'left' ? vb.x0 - d : vb.x1 + d; };
    /** A linear dimension between two picks ({ ref, uv }) on a line position. */
    const linear = (kind, a, b, side, k) => {
      const at = linePos(side, k);
      const pa = toPage(a.uv); const pb = toPage(b.uv);
      const props = kind === 'x'
        ? { DimType: 'DistanceX', Offset: Math.min(pa[1], pb[1]) - at }
        : { DimType: 'DistanceY', Offset: at - Math.max(pa[0], pb[0]) };
      if (a.ref && b.ref) props.References = refsOf([a.ref, b.ref]); else props.Points = [[...a.uv, 0], [...b.uv, 0]];
      const lo = kind === 'x' ? Math.min(pa[0], pb[0]) : Math.min(pa[1], pb[1]); const hi = kind === 'x' ? Math.max(pa[0], pb[0]) : Math.max(pa[1], pb[1]);
      const tb = kind === 'x' ? { x0: lo - 1, x1: hi + 1, y0: at - SIZE - 2, y1: at + 0.6 } : { x0: at - SIZE - 2, x1: at + 0.6, y0: lo - 1, y1: hi + 1 };
      push(f, props, tb);
    };
    const pick = (v) => ({ uv: v.uv, ref: { obj: v.obj, sub: v.sub } });
    const sidesX = ['top', 'bottom']; const sidesY = ['right', 'left'];
    const preferOf = (side) => (side === 'top' || side === 'right' ? 1 : -1);

    const all = distinctCircles(f.proj.circles);
    const full = all.filter((c) => c.full !== false);
    const arcs = all.filter((c) => c.full === false);

    // Hole positions from the left edge (x) and the bottom edge (y).
    if (holes && full.length) {
      for (const [kind, axis, edge, sides] of [['x', 0, box.x0, sidesX], ['y', 1, box.y0, sidesY]]) {
        const centres = distinctBy(full, (c) => c.c[axis]).filter((c) => Math.abs(c.c[axis] - edge) > EPS);
        if (!centres.length) continue;
        const pageSpan = (c) => toPage(c.c)[kind === 'x' ? 0 : 1];
        const edgePage = toPage(axis === 0 ? [edge, box.y0] : [box.x0, edge])[kind === 'x' ? 0 : 1];
        const lo = Math.min(edgePage, ...centres.map(pageSpan)); const hi = Math.max(edgePage, ...centres.map(pageSpan));
        const chain = style === 'Chain';
        const spot = lineSpot(kind, lo, hi, sides, chain ? 1 : centres.length);
        const ref = edgeVertex(verts, axis, edge, preferOf(spot.side));
        if (!ref) continue;
        const points = [pick(ref), ...centres.map((c) => ({ uv: c.c, ref: { obj: c.obj, sub: c.sub } }))];
        if (chain) for (let i = 0; i + 1 < points.length; i++) linear(kind, points[i], points[i + 1], spot.side, spot.k);
        else centres.forEach((c, i) => linear(kind, points[0], points[i + 1], spot.side, spot.k + i));
        level[spot.side] = spot.k + (chain ? 1 : centres.length);
      }
    }

    // Overall size: one dimension per model direction.
    if (overall) {
      for (const [kind, axis, kAxis, lo, hi, sides] of [['x', 0, ku, box.x0, box.x1, sidesX], ['y', 1, kv, box.y0, box.y1, sidesY]]) {
        if (axesDone.has(kAxis)) continue;
        const span = [toPage(axis === 0 ? [lo, box.y0] : [box.x0, lo]), toPage(axis === 0 ? [hi, box.y0] : [box.x0, hi])].map((p) => p[kind === 'x' ? 0 : 1]);
        const spot = lineSpot(kind, Math.min(...span), Math.max(...span), sides);
        const pref = preferOf(spot.side);
        const a = edgeVertex(verts, axis, lo, pref); const b = edgeVertex(verts, axis, hi, pref);
        const edgeOther = axis === 0 ? (pref > 0 ? box.y1 : box.y0) : (pref > 0 ? box.x1 : box.x0);
        const fixed = (v) => ({ uv: axis === 0 ? [v, edgeOther] : [edgeOther, v] });
        if (a && b) linear(kind, pick(a), pick(b), spot.side, spot.k);
        else linear(kind, fixed(lo), fixed(hi), spot.side, spot.k);
        level[spot.side] = spot.k + 1;
        axesDone.add(kAxis);
      }
    }

    // Diameters of holes and radii of arcs: each size once.
    const radial = (type, groups, done, angles) => {
      for (const g of groups) {
        const key = Math.round(g.r / EPS);
        if (done.has(key)) continue;
        done.add(key);
        const c = g.first; const n = g.count;
        const prefix = n > 1 ? `${n}×${type === 'Diameter' ? '⌀' : 'R'}` : '';
        const text = `${prefix || (type === 'Diameter' ? '⌀' : 'R')}${Math.round((type === 'Diameter' ? 2 * g.r : g.r) * 100) / 100}`;
        const spot = radialSpot(f, vb, c, angles(c), textWidth(text, SIZE), free);
        const props = { DimType: type, References: [{ obj: c.obj, subs: [c.sub] }], TextAngle: spot.angle, Offset: spot.offset };
        if (prefix) props.Prefix = prefix;
        push(f, props, spot.box);
      }
    };
    const grouped = (list) => {
      const m = new Map();
      for (const c of list) { const k = Math.round(c.r / EPS); const g = m.get(k) ?? { r: c.r, first: c, count: 0 }; g.count += 1; m.set(k, g); }
      return [...m.values()].sort((a, b) => b.r - a.r);
    };
    if (holes) radial('Diameter', grouped(full), diaDone, () => [45, 135, -45, -135, 60, 120, -60, -120, 30, 150, -30, -150]);
    if (radii) {
      radial('Radius', grouped(arcs), radDone, (c) => {
        if (!c.mid) return [45];
        const d = f.T.dirToPage([c.mid[0] - c.c[0], c.mid[1] - c.c[1]]);
        const a = (Math.atan2(-d[1], d[0]) * 180) / Math.PI;
        return [a, a + 15, a - 15, a + 30, a - 30];
      });
    }
  }
  return out;
}

/** Where a radius / diameter label goes: the first angle whose label clears everything, outside the view. */
function radialSpot(f, vb, circle, angles, tw, free) {
  const cp = f.T.toPage(circle.c); const rp = circle.r * f.scale;
  let first = null; let best = null;
  for (const deg of angles) {
    const a = (deg * Math.PI) / 180; const d = [Math.cos(a), -Math.sin(a)];
    // How far the ray from the centre runs inside the view's outline.
    const tx = d[0] > 1e-9 ? (vb.x1 - cp[0]) / d[0] : d[0] < -1e-9 ? (vb.x0 - cp[0]) / d[0] : Infinity;
    const ty = d[1] > 1e-9 ? (vb.y1 - cp[1]) / d[1] : d[1] < -1e-9 ? (vb.y0 - cp[1]) / d[1] : Infinity;
    const exit = Math.max(0, Math.min(tx, ty));
    const base = Math.max(2, exit - rp + 4);
    for (let k = 0; k < 6; k++) {
      const offset = base + k * AUTO_STEP * 0.7;
      const end = [cp[0] + d[0] * (rp + offset), cp[1] + d[1] * (rp + offset)];
      const shelf = end[0] + (d[0] >= 0 ? 1 : -1) * (tw + 2);
      const box = { x0: Math.min(end[0], shelf), x1: Math.max(end[0], shelf), y0: end[1] - SIZE - 1.5, y1: end[1] + 0.5 };
      const spot = { angle: Math.round(deg * 100) / 100, offset: Math.round(offset * 100) / 100, box };
      first ??= spot;
      // The shortest free leader wins (the first angle on a tie).
      if (free(box)) { if (!best || offset + rp < best.offset + rp - 1e-6) best = spot; break; }
    }
  }
  return best ?? first;
}

/** The page box of a primitive (texts by their measured width). */
function primBoxOf(pr) {
  if (pr.t === 'circle') return { x0: pr.c[0] - pr.r, y0: pr.c[1] - pr.r, x1: pr.c[0] + pr.r, y1: pr.c[1] + pr.r };
  if (pr.t === 'text') {
    const w = textWidth(pr.text, pr.size); const h = pr.size;
    const x = pr.anchor === 'middle' ? -w / 2 : pr.anchor === 'end' ? -w : 0;
    // The text's box around its point (x right, y down), turned counter-clockwise on the page by rot.
    const a = ((pr.rot ?? 0) * Math.PI) / 180; const cs = Math.cos(a); const sn = Math.sin(a);
    const pts = [[x, -h], [x + w, -h], [x + w, h * 0.25], [x, h * 0.25]].map(([lx, ly]) => [pr.p[0] + lx * cs + ly * sn, pr.p[1] - lx * sn + ly * cs]);
    return { x0: Math.min(...pts.map((p) => p[0])), y0: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])) };
  }
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const [x, y] of pr.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

/** The text boxes of a composed page's dimensions: Map owner → [box] (for overlap checks). */
export function dimensionTextBoxes(model, doc) {
  const out = new Map();
  for (const pr of model.prims) {
    if (pr.t !== 'text' || pr.screen || doc.get(pr.owner)?.type !== 'td.dimension') continue;
    if (!out.has(pr.owner)) out.set(pr.owner, []);
    out.get(pr.owner).push(primBoxOf(pr));
  }
  return out;
}
