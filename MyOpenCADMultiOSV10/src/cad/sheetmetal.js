// The sheet metal model (no kernel): a sheet metal part as flat walls ("panels") joined by bends, so that the
// formed part and its flat pattern come from the same numbers.
//
// A panel is a 2D region in its own frame { o, x, y, n } (world vectors): outline loops (the first is the outer one,
// counter-clockwise), cut loops (holes, reliefs, trims), added loops, clip half-planes and form tools. The material
// lies from h = 0 to h = T along n. A loop is a list of segments { a: [u, v], b: [u, v], m?: [u, v] } (m: a point in
// the middle of an arc; a line without it).
//
// A bend joins a parent panel to a child panel along a line of the parent: an outline edge (edge index) or a free
// line { a, d } (fold on a line). In the edge's own coordinates — t along the edge from its start A, w outward
// (right of the edge direction), h along n — the bend starts at w = s, spans t ∈ [a0, a1], turns by θ about an axis
// along the edge with inner radius R, toward +n ("up": the inner face is the top face) or toward −n ("down").
// The child panel's frame starts where the bend ends: x' leaves the bend, y' runs along the edge (= t), n' is the
// turned normal. Flat, the bend is a strip of width BA = π/180·θ·(R + K·T) (the neutral line's length) and the
// child lies in the parent's plane past it.
import { codeError } from '../core/document.js';
import { ruleAllowance, DEFAULT_K_ROWS } from './sheet-gauge.js';

// ───────────────────────── vectors

export const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
export const unit3 = (a) => { const l = len3(a); return l > 1e-15 ? mul3(a, 1 / l) : [0, 0, 0]; };
const add2 = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mul2 = (a, k) => [a[0] * k, a[1] * k];
const dot2 = (a, b) => a[0] * b[0] + a[1] * b[1];
const len2 = (a) => Math.hypot(a[0], a[1]);
const unit2 = (a) => { const l = len2(a); return l > 1e-15 ? mul2(a, 1 / l) : [0, 0]; };
/** The outward side of an edge running along d (to its right; the inside of a counter-clockwise loop is on the left). */
export const rightOf = (d) => [d[1], -d[0]];
const RAD = Math.PI / 180;
const clone = (v) => JSON.parse(JSON.stringify(v));

// ───────────────────────── materials and bend allowance

/** K-factors by material (the neutral line's position as a share of the thickness). */
export const SHEET_MATERIALS = {
  steel: { k: 0.44, ko: '강판', en: 'Steel' },
  stainless: { k: 0.45, ko: '스테인리스강', en: 'Stainless steel' },
  galvanized: { k: 0.44, ko: '아연 도금 강판', en: 'Galvanized steel' },
  aluminum: { k: 0.43, ko: '알루미늄', en: 'Aluminium' },
  copper: { k: 0.42, ko: '구리', en: 'Copper' },
  brass: { k: 0.42, ko: '황동', en: 'Brass' },
};
export const K_MODES = ['part', 'material', 'table'];
/** The default K-factor table as text: "r/T:K" pairs. */
export const DEFAULT_K_TABLE = DEFAULT_K_ROWS.map((r) => `${r.ratio}:${r.k}`).join(', ');

/** "0.5:0.33, 1:0.38" → [{ ratio, k }] sorted by ratio (bad pairs dropped). */
export function parseKTable(text) {
  const rows = String(text ?? '').split(/[,;\n]+/).map((p) => p.split(':').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite) && p[0] >= 0).map(([ratio, k]) => ({ ratio, k: Math.max(0, Math.min(1, k)) }));
  return rows.sort((a, b) => a.ratio - b.ratio);
}

/** The bend rule of a model: a K number, or a K-by-(R/T) table. */
function ruleOf(model) {
  if (model.kMode === 'material') return SHEET_MATERIALS[model.material]?.k ?? model.K;
  if (model.kMode === 'table') { const rows = model.kTable?.length ? model.kTable : DEFAULT_K_ROWS; return { method: 'kTable', k: model.K, rows }; }
  return model.K;
}

/** The bend allowance of one bend (θ degrees, inner radius r) of a model: π/180·θ·(R + K·T). */
export const bendAllowance = (model, theta, r) => ruleAllowance(ruleOf(model), theta, r, model.T);

/** The K-factor a model uses for a bend of radius r. */
export function kFactorOf(model, theta, r) {
  const th = Math.abs(theta) * RAD;
  return th > 0 ? (bendAllowance(model, theta, r) / th - r) / model.T : model.K;
}

// ───────────────────────── model

/** A new model: thickness T, default radius R, K-factor K, how K is found, material, K table, the root frame. */
export function newModel({ thickness = 2, radius = 2, k = 0.44, kMode = 'part', material = 'steel', kTable = '', frame }) {
  if (!(thickness > 0)) throw codeError('badValue', 'thickness');
  return {
    T: thickness, R: Math.max(0, radius), K: Math.max(0, Math.min(1, k)), kMode: K_MODES.includes(kMode) ? kMode : 'part', material,
    kTable: parseKTable(kTable), frame, panels: [], bends: [], next: 1,
  };
}

export const panelOf = (model, id) => model.panels.find((p) => p.id === id) ?? null;
export const rootPanel = (model) => model.panels.find((p) => p.parent == null);
export const copyModel = (model) => clone(model);

function addPanel(model, outline, extra = {}) {
  const p = { id: model.next++, outline, cuts: [], adds: [], clips: [], forms: [], parent: null, ...extra };
  model.panels.push(p);
  return p;
}

/** A rectangle loop (counter-clockwise) [u0, u1] × [v0, v1]: edges 0 bottom (v0), 1 right (u1), 2 top (v1), 3 left (u0). */
export const rectLoop = (u0, v0, u1, v1) => [
  { a: [u0, v0], b: [u1, v0] }, { a: [u1, v0], b: [u1, v1] }, { a: [u1, v1], b: [u0, v1] }, { a: [u0, v1], b: [u0, v0] },
];

/** Points along a loop (arcs in pieces). */
export function loopPoints(loop, pieces = 16) {
  const out = [];
  for (const s of loop) {
    if (!s.m) { out.push(s.a); continue; }
    const c = arcCentre(s.a, s.m, s.b);
    if (!c) { out.push(s.a); continue; }
    const r = len2(sub2(s.a, c));
    const ang = (p) => Math.atan2(p[1] - c[1], p[0] - c[0]);
    const a0 = ang(s.a); let am = ang(s.m); let a1 = ang(s.b);
    // Counter-clockwise from a through m to b, or the other way.
    const norm = (x) => { while (x < a0) x += 2 * Math.PI; while (x >= a0 + 2 * Math.PI) x -= 2 * Math.PI; return x; };
    am = norm(am); a1 = norm(a1);
    const sweep = am <= a1 ? a1 - a0 : a1 - a0 - 2 * Math.PI;
    for (let i = 0; i < pieces; i++) { const t = a0 + (sweep * i) / pieces; out.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]); }
  }
  return out;
}

/** The centre of the circle through three points (null when they are in a line). */
export function arcCentre(a, m, b) {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-15) return null;
  const sq = (p) => p[0] * p[0] + p[1] * p[1];
  return [(sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d, (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d];
}

export function polygonArea2(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i]; const q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; }
  return s / 2;
}

export function pointInPolygon2([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]; const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const reverseLoop = (loop) => loop.slice().reverse().map((s) => ({ a: s.b, b: s.a, ...(s.m ? { m: s.m } : {}) }));
/** A loop turned counter-clockwise. */
export const ccwLoop = (loop) => (polygonArea2(loopPoints(loop)) < 0 ? reverseLoop(loop) : loop);
const mapLoop = (loop, f) => loop.map((s) => ({ a: f(s.a), b: f(s.b), ...(s.m ? { m: f(s.m) } : {}) }));

// ───────────────────────── frames

export const toWorld = (F, [u, v, h = 0]) => add3(F.o, add3(mul3(F.x, u), add3(mul3(F.y, v), mul3(F.n, h))));
export const toLocal = (F, p) => { const d = sub3(p, F.o); return [dot3(d, F.x), dot3(d, F.y), dot3(d, F.n)]; };
export const dirWorld = (F, [u, v]) => add3(mul3(F.x, u), mul3(F.y, v));

/** Where a bend sits on its parent (panel coordinates): start A, direction d, outward w, the edge's length. */
export function attachOf(model, bend) {
  if (bend.edge != null) {
    const seg = panelOf(model, bend.parent).outline[0][bend.edge];
    const d = unit2(sub2(seg.b, seg.a));
    return { A: seg.a, d, w: rightOf(d), len: len2(sub2(seg.b, seg.a)) };
  }
  return { A: bend.line.a, d: bend.line.d, w: rightOf(bend.line.d), len: bend.line.len ?? 0 };
}

/** The bend's own world axes in a parent frame F: A (start), W (outward), D (along), N (normal). */
export function bendAxes(F, at) {
  return { A: toWorld(F, [at.A[0], at.A[1], 0]), W: dirWorld(F, at.w), D: dirWorld(F, at.d), N: F.n };
}

/** The child's frame after a bend, formed or flat. */
export function childFrame(model, F, bend, flat = false) {
  const at = attachOf(model, bend);
  const { A, W, D, N } = bendAxes(F, at);
  const T = model.T; const R = bend.R; const th = bend.theta * RAD; const s = bend.s;
  let o; let x; let n;
  if (flat) {
    o = add3(A, mul3(W, s + bendAllowance(model, bend.theta, R))); x = W; n = N;
  } else if (bend.up) {
    o = add3(A, add3(mul3(W, s + (R + T) * Math.sin(th)), mul3(N, T + R - (R + T) * Math.cos(th))));
    x = add3(mul3(W, Math.cos(th)), mul3(N, Math.sin(th)));
    n = add3(mul3(W, -Math.sin(th)), mul3(N, Math.cos(th)));
  } else {
    o = add3(A, add3(mul3(W, s + R * Math.sin(th)), mul3(N, R * Math.cos(th) - R)));
    x = add3(mul3(W, Math.cos(th)), mul3(N, -Math.sin(th)));
    n = add3(mul3(W, Math.sin(th)), mul3(N, Math.cos(th)));
  }
  x = unit3(x); n = unit3(n);
  return { o, x, y: unit3(cross3(n, x)), n, D };
}

/** Every panel's frames: id → { formed, flat } (the flat pattern lies in the root panel's plane). */
export function panelFrames(model) {
  const frames = new Map();
  const root = rootPanel(model);
  if (!root) return frames;
  frames.set(root.id, { formed: model.frame, flat: model.frame });
  const visit = (pid, depth) => {
    if (depth > 500) return;
    for (const b of model.bends) {
      if (b.parent !== pid || frames.has(b.child)) continue;
      const P = frames.get(pid);
      frames.set(b.child, { formed: childFrame(model, P.formed, b, false), flat: childFrame(model, P.flat, b, true) });
      visit(b.child, depth + 1);
    }
  };
  visit(root.id, 0);
  return frames;
}

// ───────────────────────── panel regions

/** Whether a panel point is on the kept side of the panel's clip lines. */
export const insideClips = (panel, p, tol = 1e-7) => panel.clips.every((c) => dot2(sub2(p, c.p), c.n) <= tol);

/** The t-range of an edge line (A + d t) kept by a panel's clip lines. */
function clipRange(panel, A, d, lo, hi) {
  for (const c of panel.clips) {
    const k = dot2(d, c.n); const base = dot2(sub2(A, c.p), c.n);
    if (Math.abs(k) < 1e-12) { if (base > 1e-9) return [1, 0]; continue; }
    const t = -base / k;
    if (k > 0) hi = Math.min(hi, t); else lo = Math.max(lo, t);
  }
  return [lo, hi];
}

/** A cut / add loop given in an edge's (t, w) coordinates, in panel coordinates. */
const edgeLoop = (at, pts) => pts.map((q, i) => {
  const P = (r) => add2(at.A, add2(mul2(at.d, r[0]), mul2(at.w, r[1])));
  const nxt = pts[(i + 1) % pts.length];
  if (q.arcTo) return null;
  return { a: P(q), b: P(nxt.arcTo ? nxt.arcTo : nxt), ...(nxt.arcTo ? { m: P(nxt.mid) } : {}) };
}).filter(Boolean);

/** A rectangle in (t, w) coordinates of an edge as a panel loop. */
const edgeRect = (at, t0, w0, t1, w1) => mapLoop(rectLoop(t0, w0, t1, w1), (q) => add2(at.A, add2(mul2(at.d, q[0]), mul2(at.w, q[1]))));

/** A relief cut beside a bend end: rectangular, or with a round end (a slot). */
function reliefLoop(at, t0, t1, wIn, wOut, round) {
  if (!round || t1 - t0 < 1e-9) return edgeRect(at, t0, wIn, t1, wOut);
  const r = (t1 - t0) / 2;
  const P = (q) => add2(at.A, add2(mul2(at.d, q[0]), mul2(at.w, q[1])));
  const loop = [
    { a: [t0, wOut], b: [t0, wIn + r] },
    { a: [t0, wIn + r], b: [t1, wIn + r], m: [t0 + r, wIn] },
    { a: [t1, wIn + r], b: [t1, wOut] },
    { a: [t1, wOut], b: [t0, wOut] },
  ];
  return ccwLoop(mapLoop(loop, P));
}

// ───────────────────────── features on the model

/** The outer-loop edges of a panel that meet at its vertices: [{ prev, next }] by vertex = start of edge i. */
function neighbourEdges(panel, ei) {
  const n = panel.outline[0].length;
  return { before: (ei - 1 + n) % n, after: (ei + 1) % n };
}

/** Setbacks of a bend: how far its start moves into the wall for each position. */
export function startOffset(position, { R, T, theta, offset = 0 }) {
  const big = theta >= 179.999;
  const tanH = big ? 1 : Math.tan((theta * RAD) / 2);
  switch (position) {
    case 'materialInside': return -(R + T) * tanH;
    case 'thicknessOutside': return -R * tanH;
    case 'offset': return offset;
    default: return 0;
  }
}

/** The straight length of a wall from its given length and how the length is measured. */
export function straightLength(lengthType, L, { R, T, theta }) {
  if (theta >= 179.999 || lengthType === 'straight') return L;
  const tanH = Math.tan((theta * RAD) / 2);
  return lengthType === 'inner' ? L - R * tanH : L - (R + T) * tanH;
}

/**
 * A wall (flange) on an outline edge of a panel. o: { length, lengthType ('straight' | 'outer' | 'inner'), angle,
 * radius, position ('materialOutside' | 'materialInside' | 'thicknessOutside' | 'offset'), offset, gap1, gap2, ext1,
 * ext2, relief ('none' | 'rect' | 'round'), reliefWidth, reliefDepth, up, kind, s (a start offset of its own) }.
 * Returns the bend.
 */
export function addWall(model, pid, ei, o) {
  const P = panelOf(model, pid);
  const seg = P?.outline[0]?.[ei];
  if (!seg) throw codeError('badReference', `edge ${ei + 1}`);
  if (seg.m) throw codeError('badValue', 'the edge is not straight');
  const T = model.T; const R = Math.max(0, o.radius ?? model.R); const theta = Number(o.angle ?? 90);
  if (!(theta > 0.01 && theta < 359)) throw codeError('badValue', 'angle');
  const bend0 = { parent: pid, edge: ei };
  const at = attachOf(model, bend0);
  const s = o.s ?? startOffset(o.position, { R, T, theta, offset: o.offset ?? 0 });
  const Ls = o.straight ?? straightLength(o.lengthType ?? 'straight', o.length ?? 10, { R, T, theta });
  if (!(Ls > 1e-6)) throw codeError('badValue', 'the wall is too short for its bend');
  let a0 = (o.gap1 ?? 0) - (o.ext1 ?? 0); let a1 = at.len - (o.gap2 ?? 0) + (o.ext2 ?? 0);
  // Not past the panel's clip lines (a panel split by a fold).
  [a0, a1] = clipRange(P, at.A, at.d, a0, a1);
  // A neighbouring wall that starts inside the panel (s < 0) already took the corner: stop at its start line.
  const shrunk = [false, false];
  if (s < -1e-9) {
    const nb = neighbourEdges(P, ei);
    for (const b of model.bends) {
      if (b.parent !== pid || b.edge == null || b.s >= -1e-9 || (b.edge !== nb.before && b.edge !== nb.after)) continue;
      const na = attachOf(model, b);
      const k = dot2(at.d, na.w); const c = dot2(sub2(at.A, na.A), na.w);
      if (Math.abs(k) < 1e-9) continue;
      const t = (b.s - c) / k;
      if (k < 0 && t > a0) { a0 = t; shrunk[0] = true; }
      if (k > 0 && t < a1) { a1 = t; shrunk[1] = true; }
    }
  }
  if (!(a1 - a0 > 1e-6)) throw codeError('badValue', 'the wall has no width');
  const BIG = Math.max(0, s) + T + 1;
  if (s < -1e-9) {
    // The wall starts inside the panel: trim the panel back to the bend's start (all along when it runs to the ends).
    const t0 = a0 <= 1e-9 && !shrunk[0] ? a0 - (T + Math.abs(s) + 1) : a0;
    const t1 = a1 >= at.len - 1e-9 && !shrunk[1] ? a1 + (T + Math.abs(s) + 1) : a1;
    P.cuts.push(edgeRect(at, t0, s, t1, BIG));
  } else if (s > 1e-9) {
    // Started off the edge: the panel grows to the bend.
    P.adds.push(edgeRect(at, a0, -1e-9, a1, s));
  }
  // Reliefs beside the bend where the wall ends inside the edge.
  const relief = o.relief ?? 'none';
  if (relief !== 'none') {
    const rw = Math.max(1e-3, o.reliefWidth ?? T); const rd = Math.max(0, o.reliefDepth ?? T);
    const wIn = Math.min(s, 0) - rd;
    if (a0 > 1e-6 && !shrunk[0]) P.cuts.push(reliefLoop(at, a0 - rw, a0, wIn, BIG, relief === 'round'));
    if (a1 < at.len - 1e-6 && !shrunk[1]) P.cuts.push(reliefLoop(at, a1, a1 + rw, wIn, BIG, relief === 'round'));
  }
  const child = addPanel(model, [rectLoop(0, a0, Ls, a1)], { wall: true });
  const bend = { id: model.next++, parent: pid, child: child.id, edge: ei, line: null, s, a0, a1, theta, R, up: o.up !== false, kind: o.kind ?? 'wall' };
  child.parent = bend.id;
  model.bends.push(bend);
  return bend;
}

/** Moves an outline edge of a panel outward by L (negative: inward); straight neighbours follow. */
export function extendEdge(model, pid, ei, L) {
  const P = panelOf(model, pid);
  const loop = P?.outline[0];
  const seg = loop?.[ei];
  if (!seg) throw codeError('badReference', `edge ${ei + 1}`);
  if (seg.m) throw codeError('badValue', 'the edge is not straight');
  const n = loop.length;
  const prev = loop[(ei - 1 + n) % n]; const next = loop[(ei + 1) % n];
  if (prev.m || next.m) throw codeError('badValue', 'the edges beside it are not straight');
  const w = rightOf(unit2(sub2(seg.b, seg.a)));
  // Slide the end points along the neighbouring edges so that they stay straight lines.
  const along = (nb, end) => {
    const dn = unit2(sub2(nb.b, nb.a));
    const k = dot2(dn, w);
    return Math.abs(k) > 1e-6 ? mul2(dn, (end ? -L : L) / k) : mul2(w, L);
  };
  const da = along(prev, true); const db = along(next, false);
  // prev runs into seg.a: moving along prev's direction; next leaves seg.b.
  const na = add2(seg.a, mul2(da, -1)); const nbp = add2(seg.b, db);
  const lenAfter = len2(sub2(nbp, na));
  if (!(lenAfter > 1e-6) || len2(sub2(nbp, next.b)) < 1e-9 || len2(sub2(na, prev.a)) < 1e-9) throw codeError('badValue', 'the face cannot move that far');
  seg.a = na; seg.b = nbp; prev.b = na; next.a = nbp;
  return seg;
}

/**
 * Folds a panel along a line (panel coordinates Q + d·t; the side to the right of d turns). o: { angle, radius, up,
 * position ('center' | 'start' | 'end': where the line is on the bend) }. Returns the bend.
 */
export function foldPanel(model, pid, Q, d, o) {
  const P = panelOf(model, pid);
  if (!P) throw codeError('badReference', `panel ${pid}`);
  d = unit2(d);
  const w = rightOf(d);
  const R = Math.max(0, o.radius ?? model.R); const theta = Number(o.angle ?? 90);
  if (!(theta > 0.01 && theta < 359)) throw codeError('badValue', 'angle');
  const BA = bendAllowance(model, theta, R);
  const s = o.position === 'start' ? 0 : o.position === 'end' ? -BA : -BA / 2;
  // Where the line crosses the panel (its outer loop, on the kept side of the panel's clip lines).
  const mid = add2(Q, mul2(w, s + BA / 2));
  const pts = loopPoints(P.outline[0], 48);
  const ts = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]; const q = pts[(i + 1) % pts.length];
    const sp = dot2(sub2(p, mid), w); const sq = dot2(sub2(q, mid), w);
    if ((sp > 0) === (sq > 0) || Math.abs(sp - sq) < 1e-15) continue;
    const r = sp / (sp - sq);
    ts.push(dot2(sub2(add2(p, mul2(sub2(q, p), r)), mid), d));
  }
  if (ts.length < 2) throw codeError('badValue', 'the line does not cross the wall');
  let [a0, a1] = clipRange(P, mid, d, Math.min(...ts), Math.max(...ts));
  if (!(a1 - a0 > 1e-6)) throw codeError('badValue', 'the line does not cross the wall');
  // The bend's t is measured from Q; mid is Q moved across, so the range holds.
  const map = (p) => { const r = sub2(p, Q); return [dot2(r, w) - (s + BA), dot2(r, d)]; };
  const mapDir = (v) => [dot2(v, w), dot2(v, d)];
  const child = addPanel(model, P.outline.map((l) => mapLoop(l, map)), {
    cuts: P.cuts.map((l) => mapLoop(l, map)),
    adds: P.adds.map((l) => mapLoop(l, map)),
    clips: [...P.clips.map((c) => ({ p: map(c.p), n: mapDir(c.n) })), { p: [0, 0], n: [-1, 0] }],
    forms: [],
  });
  // Forms on the turning side go with it.
  const keep = [];
  for (const f of P.forms) {
    if (dot2(sub2([f.x, f.y], Q), w) > s + BA / 2) { const q = map([f.x, f.y]); const a = (f.rotation ?? 0) * RAD; const dir = mapDir([Math.cos(a), Math.sin(a)]); child.forms.push({ ...f, x: q[0], y: q[1], rotation: Math.atan2(dir[1], dir[0]) / RAD }); } else keep.push(f);
  }
  P.forms = keep;
  P.clips.push({ p: add2(Q, mul2(w, s)), n: w });
  // Bends on the turning side move to the new panel.
  for (const b of model.bends) {
    if (b.parent !== pid) continue;
    const at = attachOf(model, b);
    const m = add2(at.A, mul2(at.d, (b.a0 + b.a1) / 2));
    if (dot2(sub2(m, Q), w) <= s + BA / 2) continue;
    b.parent = child.id;
    if (b.line) b.line = { a: map(b.line.a), d: mapDir(b.line.d), len: b.line.len };
  }
  const bend = { id: model.next++, parent: pid, child: child.id, edge: null, line: { a: Q, d, len: 0 }, s, a0, a1, theta, R, up: o.up !== false, kind: o.kind ?? 'fold' };
  child.parent = bend.id;
  model.bends.push(bend);
  return bend;
}

/** The rise of a jog's far wall (its h = 0 face) above the near wall's, for a middle length m. */
export function jogRise(T, R, theta, up, m) {
  // In the (w, h) plane of the first bend: the first bend, the middle wall m, the second bend back.
  const th = theta * RAD;
  const frame1 = up ? { o: [(R + T) * Math.sin(th), T + R - (R + T) * Math.cos(th)], x: [Math.cos(th), Math.sin(th)], n: [-Math.sin(th), Math.cos(th)] }
    : { o: [R * Math.sin(th), R * Math.cos(th) - R], x: [Math.cos(th), -Math.sin(th)], n: [Math.sin(th), Math.cos(th)] };
  const end1 = add2(frame1.o, mul2(frame1.x, m));
  // The second bend turns the other way, back to parallel.
  const o2 = up ? add2(end1, add2(mul2(frame1.x, R * Math.sin(th)), mul2(frame1.n, R * Math.cos(th) - R)))
    : add2(end1, add2(mul2(frame1.x, (R + T) * Math.sin(th)), mul2(frame1.n, T + R - (R + T) * Math.cos(th))));
  return o2[1];
}

/**
 * A jog: two opposite bends along a line so that the far side steps by `offset` (the sheet face to the same face).
 * o: { offset, angle, radius, up, position }.
 */
export function addJog(model, pid, Q, d, o) {
  const T = model.T; const R = Math.max(0, o.radius ?? model.R); const theta = Number(o.angle ?? 90);
  if (!(theta > 0.5 && theta < 179.5)) throw codeError('badValue', 'angle');
  const H = Math.abs(Number(o.offset ?? 10));
  const r0 = Math.abs(jogRise(T, R, theta, o.up !== false, 0));
  const slope = Math.sin(theta * RAD);
  const m = (H - r0) / slope;
  if (!(m >= -1e-9)) throw codeError('badValue', `the offset is smaller than the bends need (${Math.round(r0 * 1000) / 1000})`);
  const first = foldPanel(model, pid, Q, d, { angle: theta, radius: R, up: o.up !== false, position: o.position, kind: 'jog' });
  // In the middle panel the second line is at x' = m, along y'.
  const second = foldPanel(model, first.child, [Math.max(0, m), 0], [0, 1], { angle: theta, radius: R, up: o.up === false, position: 'start', kind: 'jog' });
  return [first, second];
}

/** Hem geometry: { theta, R, straight, position } of a hem type. */
export function hemShape(type, { T, length, gap = 0, radius = 0 }) {
  if (type === 'closed') { const R = Math.max(0.01, 0.05 * T); return { theta: 180, R, straight: length }; }
  if (type === 'teardrop') {
    // Past 180° so that the tip comes back toward the sheet and stops just short of it.
    const R = Math.max(0.01, radius); const g = 0.05 * T;
    const f = (phi) => R * (1 + Math.cos(phi)) - length * Math.sin(phi) - g;
    let lo = 1e-4; let hi = Math.PI / 2;
    if (f(lo) < 0) return { theta: 180, R, straight: length };
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; }
    return { theta: 180 + (lo * 180) / Math.PI, R, straight: length };
  }
  return { theta: 180, R: Math.max(0.01, gap / 2), straight: length };
}

/** A hem on an outline edge. o: { type, length, gap, radius, inside, up }. */
export function addHem(model, pid, ei, o) {
  const h = hemShape(o.type ?? 'open', { T: model.T, length: o.length ?? 8, gap: o.gap ?? model.T, radius: o.radius ?? model.T });
  const s = o.inside ? -(h.R + model.T) : 0;
  return addWall(model, pid, ei, { radius: h.R, angle: h.theta, straight: h.straight, s, up: o.up, kind: 'hem', gap1: o.gap1 ?? 0, gap2: o.gap2 ?? 0 });
}

/** The vertices of a panel where two edge bends meet: [{ panel, i (edge into the vertex), j (edge out), bi, bj }]. */
export function bendCorners(model) {
  const out = [];
  for (const P of model.panels) {
    const loop = P.outline[0];
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const atEnd = (b) => b.a1 >= attachOf(model, b).len - Math.max(1e-6, Math.abs(b.s) * 1.001 + 1e-6);
      const atStart = (b) => b.a0 <= Math.max(1e-6, Math.abs(b.s) * 1.001 + 1e-6);
      const bi = model.bends.find((b) => b.parent === P.id && b.edge === i && atEnd(b));
      const bj = model.bends.find((b) => b.parent === P.id && b.edge === j && atStart(b));
      if (bi && bj) out.push({ panel: P.id, i, j, bi, bj });
    }
  }
  return out;
}

/** Moves a wall's side (0: its a0 side, 2: its a1 side) by e (positive: longer). */
function stretchWall(model, bend, side, e) {
  const C = panelOf(model, bend.child);
  if (!C?.wall || Math.abs(e) < 1e-12) return;
  extendEdge(model, C.id, side, e);
}

/** Corner reliefs where two bends meet: a round or square cut of `size`, the bends pulled back from it. */
export function addCornerReliefs(model, { shape = 'round', size = 4 } = {}) {
  let count = 0;
  for (const c of bendCorners(model)) {
    const P = panelOf(model, c.panel);
    const ai = attachOf(model, c.bi); const aj = attachOf(model, c.bj);
    const ci = c.bi.s + bendAllowance(model, c.bi.theta, c.bi.R) / 2;
    const cj = c.bj.s + bendAllowance(model, c.bj.theta, c.bj.R) / 2;
    // The point where the two bends' middle lines cross.
    const centre = lineCross(add2(ai.A, mul2(ai.w, ci)), ai.d, add2(aj.A, mul2(aj.w, cj)), aj.d);
    if (!centre) continue;
    const r = size / 2;
    if (shape === 'square') {
      const u = ai.d; const v = ai.w;
      const pts = [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => add2(centre, add2(mul2(u, x), mul2(v, y))));
      P.cuts.push(ccwLoop(pts.map((p, k) => ({ a: p, b: pts[(k + 1) % 4] }))));
    } else {
      const pt = (a) => add2(centre, [r * Math.cos(a), r * Math.sin(a)]);
      P.cuts.push([{ a: pt(0), b: pt(Math.PI), m: pt(Math.PI / 2) }, { a: pt(Math.PI), b: pt(0), m: pt(1.5 * Math.PI) }]);
    }
    // Pull both bends (and their walls) back to the edge of the relief.
    const ti = dot2(sub2(centre, ai.A), ai.d) - r; // bend i ends at the vertex: its a1 side
    if (ti < c.bi.a1) { const e = ti - c.bi.a1; c.bi.a1 = ti; stretchWall(model, c.bi, 2, e); }
    const tj = dot2(sub2(centre, aj.A), aj.d) + r; // bend j starts at the vertex: its a0 side
    if (tj > c.bj.a0) { const e = c.bj.a0 - tj; c.bj.a0 = tj; stretchWall(model, c.bj, 0, e); }
    count++;
  }
  return count;
}

function lineCross(p, u, q, v) {
  const det = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(det) < 1e-12) return null;
  const t = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / det;
  return add2(p, mul2(u, t));
}

/**
 * Closes or opens the corners where two 90° walls meet: type 'closed' (the first wall reaches over the second's
 * end), 'overlap' (the other way round) or 'open' (both stop short of each other); `gap` between them.
 */
export function closeCorners(model, { type = 'closed', gap = 0.2 } = {}) {
  let count = 0;
  for (const c of bendCorners(model)) {
    const { bi, bj } = c;
    if (Math.abs(bi.theta - 90) > 1 || Math.abs(bj.theta - 90) > 1 || bi.up !== bj.up) continue;
    if (!panelOf(model, bi.child)?.wall || !panelOf(model, bj.child)?.wall) continue;
    const ai = attachOf(model, bi); const aj = attachOf(model, bj);
    const T = model.T;
    // Wall i's end (its a1 side) in wall j's outward coordinate, and wall j's start (a0 side) in wall i's.
    const ki = dot2(ai.d, aj.w); const kj = -dot2(aj.d, ai.w);
    if (Math.abs(ki) < 1e-6 || Math.abs(kj) < 1e-6) continue;
    const endI = dot2(sub2(add2(ai.A, mul2(ai.d, bi.a1)), aj.A), aj.w);
    const endJ = dot2(sub2(add2(aj.A, mul2(aj.d, bj.a0)), ai.A), ai.w);
    const innerI = bi.s + bi.R; const outerI = innerI + T;
    const innerJ = bj.s + bj.R; const outerJ = innerJ + T;
    let targetI; let targetJ;
    if (type === 'open') { targetI = innerJ - gap; targetJ = innerI - gap; } else if (type === 'overlap') { targetI = innerJ - gap; targetJ = outerI; } else { targetI = outerJ; targetJ = innerI - gap; }
    stretchWall(model, bi, 2, (targetI - endI) / ki);
    stretchWall(model, bj, 0, (targetJ - endJ) / kj);
    count++;
  }
  return count;
}

/** A form tool on a panel: { type ('emboss' | 'dimple' | 'louver' | 'lance'), x, y, rotation, length, width, depth, down }. */
export function addForm(model, pid, form) {
  const P = panelOf(model, pid);
  if (!P) throw codeError('badReference', `panel ${pid}`);
  if (!(form.depth > 0) || !(form.length > 0) || !(form.width > 0)) throw codeError('badValue', 'form size');
  if (form.type !== 'louver' && form.type !== 'lance' && Math.min(form.length, form.width) <= 2 * model.T) throw codeError('badValue', 'the form is too small for the thickness');
  P.forms.push({ ...form });
  return form;
}

// ───────────────────────── reading picks

/**
 * The panel edge a picked straight edge lies on (its two end points p, q in world coordinates): { panel, edge,
 * top } or null. Edges on the top (h = T) or bottom (h = 0) face of a wall.
 */
export function findEdge(model, frames, p, q, tol = 1e-4) {
  for (const P of model.panels) {
    const F = frames.get(P.id)?.formed;
    if (!F) continue;
    const lp = toLocal(F, p); const lq = toLocal(F, q);
    if (Math.abs(lp[2] - lq[2]) > tol) continue;
    const top = Math.abs(lp[2] - model.T) < tol;
    if (!top && Math.abs(lp[2]) > tol) continue;
    const loop = P.outline[0];
    for (let i = 0; i < loop.length; i++) {
      const s = loop[i];
      if (s.m) continue;
      const d = unit2(sub2(s.b, s.a)); const L = len2(sub2(s.b, s.a)); const w = rightOf(d);
      const off = (r) => Math.abs(dot2(sub2(r, s.a), w));
      if (off(lp) > tol || off(lq) > tol) continue;
      const tp = dot2(sub2(lp, s.a), d); const tq = dot2(sub2(lq, s.a), d);
      if (Math.max(tp, tq) < -tol || Math.min(tp, tq) > L + tol) continue;
      const m = mul2(add2(lp, lq), 0.5);
      if (!insideClips(P, m, tol)) continue;
      return { panel: P.id, edge: i, top };
    }
  }
  return null;
}

/** The panel edge whose side face holds a point c (world) with the face normal nrm: { panel, edge } or null. */
export function findSideFace(model, frames, c, nrm, tol = 1e-4) {
  for (const P of model.panels) {
    const F = frames.get(P.id)?.formed;
    if (!F) continue;
    const lc = toLocal(F, c);
    if (lc[2] < -tol || lc[2] > model.T + tol) continue;
    const ln = [dot3(nrm, F.x), dot3(nrm, F.y)];
    const loop = P.outline[0];
    for (let i = 0; i < loop.length; i++) {
      const s = loop[i];
      if (s.m) continue;
      const d = unit2(sub2(s.b, s.a)); const w = rightOf(d);
      if (Math.abs(dot2(ln, w)) < 0.999) continue;
      if (Math.abs(dot2(sub2(lc, s.a), w)) > tol) continue;
      return { panel: P.id, edge: i };
    }
  }
  return null;
}

/** The wall whose top or bottom face holds the point c (world): { panel, top, uv } or null. */
export function findPanelFace(model, frames, c, tol = 1e-4) {
  for (const P of model.panels) {
    const F = frames.get(P.id)?.formed;
    if (!F) continue;
    const lc = toLocal(F, c);
    const top = Math.abs(lc[2] - model.T) < tol;
    if (!top && Math.abs(lc[2]) > tol) continue;
    const uv = [lc[0], lc[1]];
    if (!pointInPolygon2(uv, loopPoints(P.outline[0])) || !insideClips(P, uv, tol)) continue;
    return { panel: P.id, top, uv };
  }
  return null;
}

// ───────────────────────── flat pattern numbers

/** The bends with their numbers: [{ id, kind, angle, radius, k, allowance, length (along the bend), up }]. */
export function bendTable(model) {
  return model.bends.map((b) => ({
    id: b.id, kind: b.kind, angle: b.theta, radius: b.R, k: kFactorOf(model, b.theta, b.R), allowance: bendAllowance(model, b.theta, b.R), length: b.a1 - b.a0, up: b.up,
  }));
}

/**
 * The flat pattern's extent in the root frame (from the outlines and bend strips; cuts ignored): { min: [u, v],
 * max: [u, v], size: [du, dv] }.
 */
export function flatExtent(model, frames = panelFrames(model)) {
  const root = model.frame;
  const us = []; const vs = [];
  const push = (p) => { const l = toLocal(root, p); us.push(l[0]); vs.push(l[1]); };
  for (const P of model.panels) {
    const F = frames.get(P.id)?.flat;
    if (!F) continue;
    for (const loop of [P.outline[0], ...P.adds]) for (const q of clippedPolygon(loopPoints(loop, 32), P.clips)) push(toWorld(F, [q[0], q[1], 0]));
  }
  for (const b of model.bends) {
    const F = frames.get(b.parent)?.flat;
    if (!F) continue;
    const { A, W, D } = bendAxes(F, attachOf(model, b));
    const BA = bendAllowance(model, b.theta, b.R);
    for (const [w, t] of [[b.s, b.a0], [b.s + BA, b.a0], [b.s + BA, b.a1], [b.s, b.a1]]) push(add3(A, add3(mul3(W, w), mul3(D, t))));
  }
  const min = [Math.min(...us), Math.min(...vs)]; const max = [Math.max(...us), Math.max(...vs)];
  return { min, max, size: [max[0] - min[0], max[1] - min[1]] };
}

/** A polygon cut by the clip half-planes (Sutherland–Hodgman). */
function clippedPolygon(pts, clips) {
  let out = pts;
  for (const c of clips) {
    const inn = (p) => dot2(sub2(p, c.p), c.n) <= 1e-9;
    const next = [];
    for (let i = 0; i < out.length; i++) {
      const p = out[i]; const q = out[(i + 1) % out.length];
      const ip = inn(p); const iq = inn(q);
      if (ip) next.push(p);
      if (ip !== iq) {
        const sp = dot2(sub2(p, c.p), c.n); const sq = dot2(sub2(q, c.p), c.n);
        next.push(add2(p, mul2(sub2(q, p), sp / (sp - sq))));
      }
    }
    out = next;
    if (!out.length) break;
  }
  return out;
}

/** The flat pattern's area (outer outlines and bend strips, less holes and cuts that lie inside): an estimate for checks. */
export function flatAreaEstimate(model) {
  let area = 0;
  for (const P of model.panels) {
    area += Math.abs(polygonArea2(clippedPolygon(loopPoints(P.outline[0], 64), P.clips)));
    for (const h of P.outline.slice(1)) area -= Math.abs(polygonArea2(clippedPolygon(loopPoints(h, 64), P.clips)));
  }
  for (const b of model.bends) area += bendAllowance(model, b.theta, b.R) * (b.a1 - b.a0);
  return area;
}

// ───────────────────────── base walls

/**
 * A model from a closed profile: the outline loops (sketch coordinates: first the outer loop, then holes) in the
 * sketch frame { origin, xDir, normal }; reversed: the material below the sketch.
 */
export function plateModel(loops, frame, defaults, reversed = false) {
  const n = unit3(frame.normal); const x = unit3(frame.xDir); const y = unit3(cross3(n, x));
  const o = reversed ? add3(frame.origin, mul3(n, -defaults.thickness)) : [...frame.origin];
  const model = newModel({ ...defaults, frame: { o, x, y, n } });
  const [outer, ...holes] = loops;
  addPanel(model, [ccwLoop(outer), ...holes.map((h) => reverseLoop(ccwLoop(h)))]);
  return model;
}

/**
 * A model from an open polyline (sketch points [[x, y], …] in the frame): straight walls joined by bends of the
 * default radius, `width` wide across the sketch plane. The sketch line is the sheet's face on the side away from
 * the material; reversed: the material on the other side; midplane: the width centred on the sketch.
 */
export function profileModel(points, frame, defaults, { width = 20, reversed = false, midplane = false } = {}) {
  const pts = points.filter((p, i) => i === 0 || len2(sub2(p, points[i - 1])) > 1e-9);
  if (pts.length < 2) throw codeError('noEdges');
  const T = defaults.thickness; const R = Math.max(0, defaults.radius);
  const Ns = unit3(frame.normal); const X = unit3(frame.xDir); const Y = unit3(cross3(Ns, X));
  const P3 = (p) => add3(frame.origin, add3(mul3(X, p[0]), mul3(Y, p[1])));
  const segs = pts.slice(1).map((p, i) => ({ a: pts[i], b: p, d: unit2(sub2(p, pts[i])), L: len2(sub2(p, pts[i])) }));
  // The turn at each inner vertex: θ and whether it turns toward the material ("up").
  const turns = [];
  for (let i = 1; i < segs.length; i++) {
    const u = segs[i - 1].d; const v = segs[i].d;
    const cr = u[0] * v[1] - u[1] * v[0];
    const theta = Math.acos(Math.max(-1, Math.min(1, dot2(u, v)))) / RAD;
    if (theta < 1e-6) { turns.push(null); continue; }
    if (theta > 179) throw codeError('badValue', 'the profile turns back on itself');
    const left = cr > 0;
    turns.push({ theta, up: reversed ? !left : left });
  }
  const setback = (t) => (!t ? 0 : (t.up ? (R + T) : R) * Math.tan((t.theta * RAD) / 2));
  const straights = segs.map((s, i) => s.L - setback(turns[i - 1]) - setback(turns[i]));
  if (straights.some((L) => !(L > 1e-6))) throw codeError('badValue', 'a side of the profile is too short for its bends');
  // The first wall's frame: x along the first side, n toward the material.
  const x0 = unit3(sub3(P3(segs[0].b), P3(segs[0].a)));
  const n0 = reversed ? unit3(cross3(x0, Ns)) : unit3(cross3(Ns, x0));
  const y0 = unit3(cross3(n0, x0));
  // y0 is −Ns (material on the left) or +Ns (on the right); the width runs along +Ns.
  const along = dot3(y0, Ns) > 0 ? [0, width] : [-width, 0];
  const v0 = midplane ? [-width / 2, width / 2] : along;
  const model = newModel({ ...defaults, frame: { o: P3(segs[0].a), x: x0, y: y0, n: n0 } });
  let panel = addPanel(model, [rectLoop(0, v0[0], straights[0], v0[1])]);
  for (let i = 1; i < segs.length; i++) {
    const t = turns[i - 1];
    if (!t) { extendEdge(model, panel.id, 1, straights[i]); continue; }
    const b = addWall(model, panel.id, 1, { radius: R, angle: t.theta, straight: straights[i], s: 0, up: t.up, kind: 'profile' });
    panel = panelOf(model, b.child);
  }
  return model;
}

/** Re-checks a model after an edit (a bend's child must exist, a wall must keep a width). */
export function checkModel(model) {
  for (const b of model.bends) {
    if (!panelOf(model, b.parent) || !panelOf(model, b.child)) throw codeError('badReference', `bend ${b.id}`);
    if (!(b.a1 - b.a0 > 1e-6)) throw codeError('badValue', 'a bend has no width');
  }
  return model;
}
