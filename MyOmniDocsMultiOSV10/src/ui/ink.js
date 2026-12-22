// Ink: strokes written with a pen, a finger or the mouse, on any page (the shared stroke engine).
//
// How to use it (word processor pages, sheets, slides):
//   import { inkSurface, inkBox, inkPng, eraseStrokes, hitStroke, inkBar } from '../ui/ink.js';
//   const surface = inkSurface(host, { tool: () => state, toPoint: (e) => ({ x, y }), onStroke, onErase, onDone });
//     host      a positioned element: a transparent canvas is laid over it and takes the pointer
//     tool()    → { tool: 'pen' | 'pencil' | 'highlighter' | 'eraser' | 'lasso' | 'action', color, width, erase: 'stroke' | 'point',
//                 shapes (Ink to shape), ruler: { on, x, y, angle } }
//     toPoint   the pointer event → the page's own units (points); they are what strokes are kept in
//     toScreen  ({ x, y }) → px in the host, and scale() → px a unit: for drawing the stroke under way
//     onStroke(stroke) after each stroke; onErase({ x, y }, radius) while the eraser moves
//   surface.close() takes the canvas away.
//   inkBar(host, { state, onChange, onDone, onText, onReplay, onMath }) is the floating bar (pen, pencil, highlighter,
//   eraser, lasso, action pen, colours, widths, Ink to shape, the ruler; with onText a button that turns the writing
//   into text: inktext.js; onReplay, onMath: Ink replay and Ink to math).
//   The lasso gives its loop to onLasso, the action pen its gesture to onAction (scratch out, loop, line through), and
//   with Ink to shape on a stroke read as a shape goes to onShape (recognizeShape, actionGesture: pure functions).
//   inkReplay(host, items) draws strokes again in the order they were written.
//
// A stroke is { tool, color, width, points: [{ x, y, p }] } (p: the pen's pressure 0–1; none: even); tool: pen, pencil
// (drawn grainy, kept as a pen-like line in files) or highlighter.
// A picture of strokes keeps its data as a drawing: { ink: true, box: [x0, y0, x1, y1], strokes } — the
// same data as the drawing canvas's, so .docx and .odt get real shapes (docscore graphics.rs).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

export const INK_COLORS = ['#000000', '#1f4e9c', '#c00000', '#00803c', '#7030a0', '#e07a00'];
export const HIGHLIGHT_COLORS = ['#ffe600', '#7dff6b', '#6be4ff', '#ff9ad5', '#ffb35c', '#c9b6ff'];
export const INK_WIDTHS = [1, 2, 3, 5];
export const HIGHLIGHT_WIDTHS = [8, 12, 16, 24];
/** How much of the page shows through a highlighter (the core writes the same opacity). */
export const HIGHLIGHT_OPACITY = 0.45;
export const inkState = () => ({ tool: 'pen', color: INK_COLORS[0], width: 2, highlight: HIGHLIGHT_COLORS[0], highlightWidth: 12, erase: 'stroke', shapes: false, ruler: null });

const round = (v) => Math.round(v * 100) / 100;
/** How wide a pen of `width` is at pressure p: 0.4 to 1.4 times. (The core's graphics.rs takes the same.) */
export const pressureWidth = (width, p) => (p === undefined ? width : width * (0.4 + Math.min(1, Math.max(0, p))));

/** Draws one stroke on a 2D context (its units are the stroke's). */
export function drawInk(g, s) {
  const pts = s.points;
  if (!pts?.length) return;
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = s.color;
  g.fillStyle = s.color;
  if (s.tool === 'highlighter') { g.globalAlpha *= HIGHLIGHT_OPACITY; g.lineCap = 'butt'; }
  if (s.tool === 'pencil') { drawPencil(g, s); g.restore(); return; }
  // The lasso and the action pen's gestures while they are drawn: a thin dashed or plain line.
  if (s.tool === 'lasso') g.setLineDash([s.width * 4, s.width * 3]);
  const pressed = s.tool === 'pen' && pts.some((p) => p.p !== undefined);
  if (pts.length === 1) {
    g.beginPath();
    g.arc(pts[0].x, pts[0].y, pressureWidth(s.width, pts[0].p) / 2, 0, Math.PI * 2);
    g.fill();
  } else if (!pressed) {
    // Through the middles of the points: a smooth line.
    g.lineWidth = s.width;
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i += 1) g.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
    g.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    g.stroke();
  } else {
    let from = pts[0];
    for (let i = 1; i < pts.length; i += 1) {
      const last = i === pts.length - 1;
      const to = last ? pts[i] : { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
      g.lineWidth = pressureWidth(s.width, ((pts[i - 1].p ?? 0.5) + (pts[i].p ?? 0.5)) / 2);
      g.beginPath();
      g.moveTo(from.x, from.y);
      g.quadraticCurveTo(pts[i].x, pts[i].y, to.x, to.y);
      g.stroke();
      from = to;
    }
  }
  g.restore();
}

/** The box the strokes cover: [x0, y0, x1, y1], or null when there are none. */
export function inkBox(strokes) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes) {
    const r = (s.width * 1.4) / 2 + 1;
    for (const p of s.points) { x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); }
  }
  return x1 > x0 ? [x0, y0, x1, y1].map(round) : null;
}

/** The strokes as a transparent PNG (data URL) cut to `box`, `scale` pixels a unit. */
export function inkPng(strokes, box = inkBox(strokes), scale = 3) {
  if (!box) return '';
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  const k = Math.min(scale, 6000 / Math.max(w, h, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const g = canvas.getContext('2d');
  g.scale(canvas.width / w, canvas.height / h);
  g.translate(-box[0], -box[1]);
  for (const s of strokes) drawInk(g, s);
  return canvas.toDataURL('image/png');
}

/** The data kept with the picture (points rounded, so the file stays small). */
export const inkData = (strokes, box = inkBox(strokes)) => ({ ink: true, box, strokes: strokes.map((s) => ({ tool: s.tool, color: s.color, width: s.width, points: s.points.map((p) => ({ x: round(p.x), y: round(p.y), ...(p.p === undefined ? {} : { p: round(p.p) }) })) })) });

const segment = (p, a, b) => {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len = dx * dx + dy * dy;
  const u = len ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy);
};
/** Whether the eraser at `at` (radius r) touches the stroke. */
export const hitStroke = (s, at, r) => (s.points.length === 1 ? Math.hypot(at.x - s.points[0].x, at.y - s.points[0].y) <= r + s.width / 2 : s.points.some((p, i) => i > 0 && segment(at, s.points[i - 1], p) <= r + s.width / 2));

/** The strokes without what the eraser touches: whole strokes, or ('point') only the part under it. null: nothing touched. */
export function eraseStrokes(strokes, at, r, mode = 'stroke') {
  if (!strokes.some((s) => hitStroke(s, at, r))) return null;
  if (mode !== 'point') return strokes.filter((s) => !hitStroke(s, at, r));
  const out = [];
  for (const s of strokes) {
    if (!hitStroke(s, at, r)) { out.push(s); continue; }
    // Long segments get points on the way, so the cut is where the eraser is.
    const dense = [];
    s.points.forEach((p, i) => {
      const a = s.points[i - 1];
      if (a) { const n = Math.min(200, Math.ceil(Math.hypot(p.x - a.x, p.y - a.y) / Math.max(0.5, r / 3))); for (let k = 1; k < n; k += 1) dense.push({ x: a.x + ((p.x - a.x) * k) / n, y: a.y + ((p.y - a.y) * k) / n, ...(p.p === undefined ? {} : { p: p.p }) }); }
      dense.push(p);
    });
    let part = [];
    const keep = () => { if (part.length > 1) out.push({ ...s, points: part }); part = []; };
    for (const p of dense) { if (Math.hypot(p.x - at.x, p.y - at.y) <= r + s.width / 2) keep(); else part.push(p); }
    keep();
  }
  return out;
}

// ───────────────────────── the pencil

/** A small number from a position, the same every time (the pencil's grain does not flicker). */
const grain = (x, y, i) => { const v = Math.sin(x * 12.9898 + y * 78.233 + i * 37.719) * 43758.5453; return v - Math.floor(v); };

/** A pencil line: a light core and grains of lead along it, thicker where the pen pressed harder. */
function drawPencil(g, s) {
  const pts = s.points;
  const alpha = g.globalAlpha;
  g.globalAlpha = alpha * 0.55;
  g.lineWidth = s.width * 0.7;
  g.beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i].x, pts[i].y);
  if (pts.length === 1) g.lineTo(pts[0].x + 0.01, pts[0].y);
  g.stroke();
  // The grains: dots spread over the width, more of them in the middle.
  const step = Math.max(0.35, s.width / 3);
  let n = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i]; const b = pts[i + 1] ?? a;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const count = i === pts.length - 1 ? 1 : Math.max(1, Math.ceil(len / step));
    const [nx, ny] = len ? [-(b.y - a.y) / len, (b.x - a.x) / len] : [0, 1];
    const w = pressureWidth(s.width, a.p);
    for (let k = 0; k < count; k += 1) {
      const u = k / count;
      const [x, y] = [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
      for (let d = 0; d < 2; d += 1) {
        n += 1;
        const off = (grain(x, y, n) + grain(y, x, n) - 1) * w * 0.55;
        g.globalAlpha = alpha * (0.35 + grain(x, y, n + 7) * 0.5);
        const r = Math.max(0.15, w * (0.12 + grain(x, x, n) * 0.16));
        g.fillRect(x + nx * off - r / 2, y + ny * off - r / 2, r, r);
      }
    }
  }
  g.globalAlpha = alpha;
}

// ───────────────────────── reading strokes: shapes and gestures (pure functions, no page needed)

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** How far p lies from the line through a and b. */
const fromLine = (p, a, b) => { const len = dist(a, b); return len ? Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len : dist(p, a); };
/** The length of a run of points. */
export const pathLength = (pts) => pts.reduce((n, p, i) => n + (i ? dist(pts[i - 1], p) : 0), 0);
const boxOfPoints = (pts) => pts.reduce((b, p) => [Math.min(b[0], p.x), Math.min(b[1], p.y), Math.max(b[2], p.x), Math.max(b[3], p.y)], [Infinity, Infinity, -Infinity, -Infinity]);

/** The corners of a line of points (Ramer–Douglas–Peucker): the points that matter, within eps. */
export function simplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let worst = 0; let at = 0;
  for (let i = 1; i < pts.length - 1; i += 1) { const d = fromLine(pts[i], pts[0], pts[pts.length - 1]); if (d > worst) { worst = d; at = i; } }
  if (worst <= eps) return [pts[0], pts[pts.length - 1]];
  const a = simplify(pts.slice(0, at + 1), eps);
  return [...a.slice(0, -1), ...simplify(pts.slice(at), eps)];
}

/** Whether a point is inside a polygon (even–odd). */
export function pointInPolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]; const b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Whether most of a stroke lies in the loop. */
export const strokeInside = (stroke, poly) => stroke.points.filter((p) => pointInPolygon(p, poly)).length >= Math.max(1, stroke.points.length * 0.7);
/** Whether a box's middle lies in the loop. */
export const boxInside = (x, y, w, h, poly) => pointInPolygon({ x: x + w / 2, y: y + h / 2 }, poly);

/** Mean distance of the points from a closed outline, over its size. */
function outlineError(pts, outline) {
  const [x0, y0, x1, y1] = boxOfPoints(pts);
  const size = Math.max(1, Math.hypot(x1 - x0, y1 - y0));
  const segDist = (p, a, b) => { const [dx, dy] = [b.x - a.x, b.y - a.y]; const l = dx * dx + dy * dy; const u = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy); };
  let sum = 0;
  for (const p of pts) { let best = Infinity; for (let i = 0; i < outline.length; i += 1) best = Math.min(best, segDist(p, outline[i], outline[(i + 1) % outline.length])); sum += best; }
  return sum / pts.length / size;
}
const ellipsePoints = (cx, cy, rx, ry, n = 48) => Array.from({ length: n + 1 }, (_, i) => ({ x: round(cx + rx * Math.cos((i / n) * Math.PI * 2)), y: round(cy + ry * Math.sin((i / n) * Math.PI * 2)) }));

/**
 * A stroke read as a shape: { kind: 'line' | 'arrow' | 'triangle' | 'rect' | 'ellipse' | 'polygon', points, box, sides? }
 * — `points` is the clean outline (closed ones end where they start; an arrow is the shaft then its head). null: no shape.
 */
export function recognizeShape(input) {
  const pts = (input ?? []).map((p) => ({ x: p.x, y: p.y }));
  if (pts.length < 3) return null;
  const [x0, y0, x1, y1] = boxOfPoints(pts);
  const size = Math.hypot(x1 - x0, y1 - y0);
  if (size < 6) return null;
  const length = pathLength(pts);
  const first = pts[0]; const last = pts[pts.length - 1];
  const closed = dist(first, last) < size * 0.22 && length > size * 1.6;
  if (!closed) {
    const chord = dist(first, last);
    const bend = Math.max(...pts.map((p) => fromLine(p, first, last)));
    if (chord > size * 0.8 && bend < chord * 0.08) return { kind: 'line', points: [first, last].map((p) => ({ x: round(p.x), y: round(p.y) })), box: [x0, y0, x1, y1].map(round) };
    // An arrow in one stroke: a straight shaft to the farthest point, then a short head that turns back.
    let tipAt = 0;
    pts.forEach((p, i) => { if (dist(first, p) > dist(first, pts[tipAt])) tipAt = i; });
    const tip = pts[tipAt];
    const shaft = pts.slice(0, tipAt + 1);
    const head = pts.slice(tipAt);
    const shaftLen = dist(first, tip);
    if (shaftLen > size * 0.6 && head.length > 2 && Math.max(...shaft.map((p) => fromLine(p, first, tip))) < shaftLen * 0.1) {
      const headLen = pathLength(head);
      const back = Math.max(...head.map((p) => dist(p, tip)));
      if (headLen > shaftLen * 0.12 && headLen < shaftLen * 1.2 && back < shaftLen * 0.5) {
        const ang = Math.atan2(tip.y - first.y, tip.x - first.x);
        const k = Math.min(back, shaftLen * 0.3);
        const side = (s) => ({ x: round(tip.x - k * Math.cos(ang + s * 0.5)), y: round(tip.y - k * Math.sin(ang + s * 0.5)) });
        const t0 = { x: round(tip.x), y: round(tip.y) };
        return { kind: 'arrow', points: [{ x: round(first.x), y: round(first.y) }, t0, side(1), t0, side(-1)], box: [x0, y0, x1, y1].map(round) };
      }
    }
    return null;
  }
  // A closed shape: its corners, against an ellipse through its box.
  const loop = [...pts.slice(0, -1), first];
  let corners = simplify(loop, size * 0.07);
  if (corners.length > 1 && dist(corners[0], corners[corners.length - 1]) < size * 0.15) corners = corners.slice(0, -1);
  // Corners close together are one.
  corners = corners.filter((c, i) => i === 0 || dist(c, corners[i - 1]) > size * 0.12);
  // A corner where the line goes on straight is none.
  const straight = (list, i) => { const a = list[(i + list.length - 1) % list.length]; const b = list[(i + 1) % list.length]; return fromLine(list[i], a, b) < size * 0.05; };
  corners = corners.filter((_, i, list) => list.length <= 3 || !straight(list, i));
  const [cx, cy, rx, ry] = [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2];
  const ellipseErr = outlineError(pts, ellipsePoints(cx, cy, rx, ry));
  const poly = corners.length >= 3 && corners.length <= 8 ? corners : null;
  const polyErr = poly ? outlineError(pts, poly) : Infinity;
  const box = [x0, y0, x1, y1].map(round);
  const even = Math.abs(rx - ry) < Math.max(rx, ry) * 0.12;
  if (!poly || (ellipseErr < polyErr * 0.8 && corners.length > 4) || (ellipseErr < 0.03 && corners.length > 3 && polyErr > ellipseErr)) {
    if (ellipseErr > 0.09) return null;
    const r = (rx + ry) / 2;
    const [ex, ey] = even ? [r, r] : [rx, ry];
    return { kind: 'ellipse', points: ellipsePoints(cx, cy, ex, ey), box: even ? [cx - r, cy - r, cx + r, cy + r].map(round) : box };
  }
  if (polyErr > 0.08) return null;
  const close = (list) => [...list, list[0]].map((p) => ({ x: round(p.x), y: round(p.y) }));
  if (poly.length === 3) return { kind: 'triangle', points: close(poly), box, sides: 3 };
  if (poly.length === 4) {
    // Sides along the axes: a rectangle (a square when nearly so).
    const level = poly.every((p, i) => { const q = poly[(i + 1) % 4]; const a = Math.abs(Math.atan2(q.y - p.y, q.x - p.x)) % (Math.PI / 2); return Math.min(a, Math.PI / 2 - a) < 0.2; });
    if (level) {
      const s = (x1 - x0 + y1 - y0) / 2;
      const b = even ? [cx - s / 2, cy - s / 2, cx + s / 2, cy + s / 2] : [x0, y0, x1, y1];
      return { kind: 'rect', points: close([{ x: b[0], y: b[1] }, { x: b[2], y: b[1] }, { x: b[2], y: b[3] }, { x: b[0], y: b[3] }]), box: b.map(round), sides: 4 };
    }
    return { kind: 'polygon', points: close(poly), box, sides: 4 };
  }
  // Five or more corners: the regular polygon about the middle, its first corner where it was drawn.
  const n = poly.length;
  const [mx, my] = [poly.reduce((a, p) => a + p.x, 0) / n, poly.reduce((a, p) => a + p.y, 0) / n];
  const radius = poly.reduce((a, p) => a + Math.hypot(p.x - mx, p.y - my), 0) / n;
  const start = Math.atan2(poly[0].y - my, poly[0].x - mx);
  const regular = Array.from({ length: n }, (_, i) => ({ x: mx + radius * Math.cos(start + (i / n) * Math.PI * 2), y: my + radius * Math.sin(start + (i / n) * Math.PI * 2) }));
  return { kind: 'polygon', points: close(regular), box: boxOfPoints(regular).map(round), sides: n };
}

/**
 * What the action pen's stroke means: 'scratch' (back and forth over something: delete it), 'loop' (around
 * things: pick them), 'line' (straight through text: strike it out), or null.
 */
export function actionGesture(input) {
  const pts = input ?? [];
  if (pts.length < 2) return null;
  const [x0, y0, x1, y1] = boxOfPoints(pts);
  const size = Math.hypot(x1 - x0, y1 - y0);
  if (size < 4) return null;
  const length = pathLength(pts);
  // Turns back along the longer side of the box.
  const horizontal = x1 - x0 >= y1 - y0;
  const along = (p) => (horizontal ? p.x : p.y);
  const step = Math.max(2, (horizontal ? x1 - x0 : y1 - y0) * 0.12);
  let turns = 0; let dir = 0; let from = along(pts[0]);
  for (const p of pts) {
    const d = along(p) - from;
    if (Math.abs(d) < step) continue;
    const s = Math.sign(d);
    if (dir && s !== dir) turns += 1;
    dir = s; from = along(p);
  }
  if (turns >= 3 && length > size * 2.2) return 'scratch';
  const first = pts[0]; const last = pts[pts.length - 1];
  if (dist(first, last) < size * 0.3 && length > size * 1.8) return 'loop';
  const chord = dist(first, last);
  if (chord > size * 0.85 && Math.max(...pts.map((p) => fromLine(p, first, last))) < chord * 0.1) return 'line';
  return null;
}

// ───────────────────────── the drawing ruler

/** The ruler's size on the screen (px): it stays this size at every zoom. */
export const RULER_PX = { length: 560, thickness: 56 };

/**
 * A stroke that starts at p beside the ruler runs along its edge: → (point) => the point put on that edge, or null
 * when p is away from it. ruler: { on, x, y, angle } in page units (its middle); k: px a unit; width: the pen's.
 */
export function rulerSnap(ruler, p, k, width = 0) {
  if (!ruler?.on || ruler.x === undefined) return null;
  const a = ((ruler.angle ?? 0) * Math.PI) / 180;
  const [ux, uy] = [Math.cos(a), Math.sin(a)];
  const [nx, ny] = [-uy, ux];
  const half = RULER_PX.thickness / 2 / k;
  const along = (p.x - ruler.x) * ux + (p.y - ruler.y) * uy;
  const across = (p.x - ruler.x) * nx + (p.y - ruler.y) * ny;
  if (Math.abs(along) > RULER_PX.length / 2 / k + 10 / k || Math.abs(across) > half + 22 / k) return null;
  const off = Math.sign(across || 1) * (half + width / 2);
  return (q) => { const u = (q.x - ruler.x) * ux + (q.y - ruler.y) * uy; return { ...q, x: round(ruler.x + ux * u + nx * off), y: round(ruler.y + uy * u + ny * off) }; };
}

/** The ruler on the page: dragged to move, turned with the wheel (Shift: 15°) or its knob; shows its angle. */
function rulerView(host, state, { toScreen, scale, toPage }) {
  const el = document.createElement('div');
  el.className = 'ink-ruler';
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', t('inkgap.ruler'));
  el.title = t('inkgap.rulerHint');
  el.innerHTML = `<div class="ink-ruler-marks">${Array.from({ length: 57 }, (_, i) => `<i style="left:${((i / 56) * 100).toFixed(3)}%;height:${i % 10 === 0 ? 16 : i % 5 === 0 ? 11 : 7}px"></i>`).join('')}</div><span class="ink-ruler-angle"></span><button type="button" class="ink-ruler-turn" data-ink-ruler-turn title="${escapeHtml(t('inkgap.rulerTurn'))}" aria-label="${escapeHtml(t('inkgap.rulerTurn'))}">${icon('inkgapTurn')}</button>`;
  host.appendChild(el);
  const r = () => state.ruler;
  const place = () => {
    const ruler = r();
    el.hidden = !ruler?.on;
    if (!ruler?.on) return;
    if (ruler.x === undefined) { const c = toPage({ x: host.clientWidth / 2, y: host.clientHeight / 2 }); ruler.x = round(c.x); ruler.y = round(c.y); }
    const c = toScreen({ x: ruler.x, y: ruler.y });
    Object.assign(el.style, { left: `${c.x - RULER_PX.length / 2}px`, top: `${c.y - RULER_PX.thickness / 2}px`, width: `${RULER_PX.length}px`, height: `${RULER_PX.thickness}px`, transform: `rotate(${ruler.angle ?? 0}deg)` });
    el.setAttribute('aria-valuenow', String(Math.round(ruler.angle ?? 0)));
    el.querySelector('.ink-ruler-angle').textContent = `${Math.round((((ruler.angle ?? 0) % 360) + 360) % 360)}°`;
  };
  const turnTo = (deg) => { r().angle = Math.round(deg * 10) / 10; place(); };
  el.addEventListener('wheel', (event) => { event.preventDefault(); event.stopPropagation(); turnTo((r().angle ?? 0) + Math.sign(event.deltaY) * (event.shiftKey ? 15 : 1)); }, { passive: false });
  el.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault(); event.stopPropagation();
    try { el.setPointerCapture(event.pointerId); } catch { /* a pointer made by a test */ }
    const turning = Boolean(event.target.closest('[data-ink-ruler-turn]'));
    const start = { x: event.clientX, y: event.clientY, rx: r().x, ry: r().y };
    const move = (e) => {
      if (turning) {
        const b = host.getBoundingClientRect(); const c = toScreen({ x: r().x, y: r().y });
        turnTo((Math.atan2(e.clientY - b.top - c.y, e.clientX - b.left - c.x) * 180) / Math.PI);
        return;
      }
      const k = scale() || 1;
      r().x = round(start.rx + (e.clientX - start.x) / k); r().y = round(start.ry + (e.clientY - start.y) / k);
      place();
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  place();
  return { el, place, close: () => el.remove() };
}

// ───────────────────────── the surface

/** How the lasso's and the action pen's lines look while they are drawn (px; they are not kept). */
const GUIDES = { lasso: { color: '#1a73e8', width: 1.4 }, action: { color: '#d93025', width: 2 } };

/**
 * A transparent canvas over `host` that turns the pointer into strokes (see the top of this file). Also:
 *   onLasso(points)          the lasso's loop (page units)
 *   onAction(kind, stroke)   the action pen's gesture (actionGesture's kind)
 *   onShape(shape, stroke)   with Ink to shape on (state.shapes), a stroke read as a shape; true: taken, else the
 *                            stroke is kept with the clean outline as its points
 * state.ruler ({ on, x, y, angle }) shows the drawing ruler. → { canvas, refresh() (after the state changed), close() }
 */
export function inkSurface(host, { tool, toPoint, toScreen, scale = () => 1, onStroke, onErase, onDone, onLasso, onAction, onShape }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ink-surface';
  canvas.setAttribute('aria-label', t('ink.surface'));
  host.appendChild(canvas);
  const g = canvas.getContext('2d');
  const ratio = globalThis.devicePixelRatio || 1;
  const toPage = (q) => { const o = toScreen({ x: 0, y: 0 }); const k = scale() || 1; return { x: (q.x - o.x) / k, y: (q.y - o.y) / k }; };
  const ruler = toScreen ? rulerView(host, tool(), { toScreen, scale, toPage }) : null;
  const fit = () => {
    const [w, h] = [host.clientWidth, host.clientHeight];
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
    ruler?.place();
  };
  const sizes = new ResizeObserver(fit);
  sizes.observe(host);
  fit();
  let current = null;
  const clear = () => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); };
  const show = () => {
    clear();
    if (!current?.stroke) return;
    const k = scale();
    g.scale(ratio, ratio);
    const guide = GUIDES[current.stroke.tool];
    drawInk(g, { ...current.stroke, width: guide ? guide.width : current.stroke.width * k, points: current.stroke.points.map((p) => ({ ...toScreen(p), p: p.p })) });
  };
  const radius = () => (tool().erase === 'point' ? 5 : 3);
  const pointOf = (event) => { const p = toPoint(event); return event.pointerType === 'pen' && event.pressure > 0 ? { ...p, p: event.pressure } : p; };
  const down = (event) => {
    if (event.button !== 0 && event.button !== 5) return;
    event.preventDefault();
    event.stopPropagation();
    try { canvas.setPointerCapture(event.pointerId); } catch { /* a pointer made by a test */ }
    const s = tool();
    // The eraser end of a pen erases with any tool.
    const erasing = s.tool === 'eraser' || (event.buttons & 32) !== 0;
    if (erasing) { const at = toPoint(event); current = { id: event.pointerId, erasing, at }; onErase?.(at, radius()); return; }
    const guide = GUIDES[s.tool];
    const stroke = guide
      ? { tool: s.tool, color: guide.color, width: guide.width / (scale() || 1), points: [toPoint(event)] }
      : { tool: s.tool, color: s.tool === 'highlighter' ? s.highlight ?? s.color : s.color, width: s.tool === 'highlighter' ? s.highlightWidth ?? s.width : s.width, points: [pointOf(event)] };
    // A stroke that starts against the ruler runs along its edge.
    const snap = guide ? null : rulerSnap(s.ruler, stroke.points[0], scale() || 1, stroke.width);
    if (snap) stroke.points = stroke.points.map(snap);
    current = { id: event.pointerId, stroke, snap };
    show();
  };
  const move = (event) => {
    if (!current || event.pointerId !== current.id) return;
    event.preventDefault();
    const list = event.getCoalescedEvents?.() ?? [];
    for (const e of list.length ? list : [event]) {
      if (current.erasing) {
        // A quick move leaves gaps between the events: the way between them is erased too.
        const [a, b] = [current.at, toPoint(e)];
        const n = Math.max(1, Math.min(400, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / radius())));
        for (let i = 1; i <= n; i += 1) onErase?.({ ...b, x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }, radius());
        current.at = b;
        continue;
      }
      const p = current.snap ? current.snap(pointOf(e)) : pointOf(e);
      const last = current.stroke.points[current.stroke.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) * scale() >= 0.7) current.stroke.points.push(p);
      // A highlighter runs straight along a line of text with Shift down.
      if (event.shiftKey && !current.snap) current.stroke.points = [current.stroke.points[0], { ...p, y: current.stroke.tool === 'highlighter' ? current.stroke.points[0].y : p.y }];
    }
    show();
  };
  const up = (event) => {
    if (!current || event.pointerId !== current.id) return;
    const done = current;
    current = null;
    clear();
    if (!done.stroke) { onDone?.(); return; }
    const st = done.stroke;
    if (st.tool === 'lasso') { onLasso?.(st.points); return; }
    if (st.tool === 'action') { onAction?.(actionGesture(st.points), st); return; }
    if (tool().shapes && !done.snap && ['pen', 'pencil'].includes(st.tool)) {
      const shape = recognizeShape(st.points);
      if (shape && onShape?.(shape, st)) return;
      if (shape) { onStroke?.({ ...st, points: shape.points.map((q) => ({ x: q.x, y: q.y })) }); return; }
    }
    onStroke?.(st);
  };
  const cancel = () => { current = null; clear(); };
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.dataset.tool = tool().tool;
  return { canvas, refresh() { canvas.dataset.tool = tool().tool; ruler?.place(); }, close() { sizes.disconnect(); canvas.remove(); ruler?.close(); } };
}

// ───────────────────────── replaying strokes

/**
 * Draws strokes again one after another as they were written, on a canvas over `host`, with a small bar
 * (play / pause, from the start, done; Esc ends it). items: [{ strokes, toScreen(p) → px in host, scale (px a unit) }].
 * → { el, bar, play(), pause(), restart(), close(), done (a Promise: when it ends), total, position(), playing() }
 */
export function inkReplay(host, items, { speed = 90, barHost = host } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'ink-replay';
  host.appendChild(canvas);
  const ratio = globalThis.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(host.clientWidth * ratio)); canvas.height = Math.max(1, Math.round(host.clientHeight * ratio));
  Object.assign(canvas.style, { width: `${host.clientWidth}px`, height: `${host.clientHeight}px` });
  const g = canvas.getContext('2d');
  const list = items.flatMap((it) => it.strokes.map((s) => ({ ...s, width: s.width * it.scale, points: s.points.map((p) => ({ ...it.toScreen(p), p: p.p })) })));
  const total = list.reduce((n, s) => n + Math.max(1, s.points.length), 0);
  let at = 0; let playing = false; let frame = 0; let last = 0; let ended;
  const done = new Promise((resolve) => { ended = resolve; });
  const bar = document.createElement('div');
  bar.className = 'mode-bar ink-replay-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('inkgap.replay'));
  const b = (attr, glyph, title) => `<button type="button" class="tool-button" ${attr} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${icon(glyph)}</button>`;
  bar.innerHTML = `${b('data-replay-play', 'inkgapPause', t('inkgap.pause'))}${b('data-replay-restart', 'inkgapRestart', t('inkgap.restart'))}<span class="ink-replay-meter" title="${escapeHtml(t('inkgap.replay'))}"><i></i></span><button type="button" class="mode-choice primary" data-replay-close title="${escapeHtml(t('ink.done'))}">${icon('check')}<span>${escapeHtml(t('ink.done'))}</span></button>`;
  const draw = () => {
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, canvas.width, canvas.height); g.scale(ratio, ratio);
    let left = Math.floor(at);
    for (const s of list) {
      if (left <= 0) break;
      drawInk(g, { ...s, points: s.points.slice(0, Math.min(s.points.length, left)) });
      left -= Math.max(1, s.points.length);
    }
    const playButton = bar.querySelector('[data-replay-play]');
    playButton.innerHTML = icon(playing ? 'inkgapPause' : 'inkgapPlay');
    playButton.title = t(playing ? 'inkgap.pause' : 'inkgap.play');
    playButton.setAttribute('aria-label', playButton.title);
    bar.querySelector('.ink-replay-meter > i').style.width = `${total ? (Math.min(at, total) / total) * 100 : 100}%`;
  };
  const tick = (now) => {
    if (!playing) return;
    at += ((now - (last || now)) / 1000) * speed;
    last = now;
    if (at >= total) { at = total; playing = false; }
    draw();
    if (playing) frame = requestAnimationFrame(tick);
  };
  const play = () => { if (at >= total) at = 0; playing = true; last = 0; cancelAnimationFrame(frame); frame = requestAnimationFrame(tick); draw(); };
  const pause = () => { playing = false; cancelAnimationFrame(frame); draw(); };
  const restart = () => { at = 0; play(); };
  const keys = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
  function close() { pause(); canvas.remove(); bar.remove(); document.removeEventListener('keydown', keys, true); ended(); }
  bar.addEventListener('mousedown', (event) => event.preventDefault());
  bar.addEventListener('click', (event) => {
    const d = event.target.closest('button')?.dataset;
    if (!d) return;
    event.stopPropagation();
    if (d.replayPlay !== undefined) { if (playing) pause(); else play(); }
    if (d.replayRestart !== undefined) restart();
    if (d.replayClose !== undefined) close();
  });
  document.addEventListener('keydown', keys, true);
  barHost.appendChild(bar);
  play();
  return { el: canvas, bar, play, pause, restart, close, done, total, position: () => at, playing: () => playing };
}

// ───────────────────────── the bar

const TOOLS = [['pen', 'inkPen'], ['pencil', 'inkgapPencil'], ['highlighter', 'inkHighlighter'], ['eraser', 'inkEraser'], ['lasso', 'inkgapLasso'], ['action', 'inkgapAction']];
const TOOL_TIPS = { pencil: 'inkgap.pencil', lasso: 'inkgap.lasso', action: 'inkgap.actionPen' };

/**
 * The floating bar of a drawing mode: tools, colours, widths, Ink to shape, the ruler, To text and Done.
 * state: inkState(); onChange(state) after a choice; with onReplay / onMath / onText their buttons too.
 */
export function inkBar(host, { state, onChange, onDone, onText, onReplay, onMath }) {
  const bar = document.createElement('div');
  bar.className = 'mode-bar ink-bar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', t('cmd.ink'));
  const draw = () => {
    const mark = state.tool === 'highlighter';
    const button = (attr, on, title, body, cls = 'tool-button', style = '') => `<button type="button" class="${cls} ${on ? 'active' : ''}"${style ? ` style="${style}"` : ''} ${attr} title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}" aria-pressed="${on}">${body}</button>`;
    const colors = mark ? HIGHLIGHT_COLORS : INK_COLORS;
    const widths = mark ? HIGHLIGHT_WIDTHS : INK_WIDTHS;
    const picking = state.tool === 'lasso' || state.tool === 'action';
    const extra = state.tool === 'eraser'
      ? ['stroke', 'point'].map((id) => button(`data-ink-erase="${id}"`, state.erase === id, t(`ink.erase.${id}`), `<span>${escapeHtml(t(`ink.erase.${id}`))}</span>`, 'mode-choice')).join('')
      : picking ? `<span class="mode-hint" title="${escapeHtml(t(state.tool === 'lasso' ? 'inkgap.lassoHint' : 'inkgap.actionHint'))}">${escapeHtml(t(state.tool === 'lasso' ? 'inkgap.lassoHint' : 'inkgap.actionHint'))}</span>`
        : `${colors.map((c) => button(`data-ink-color="${c}"`, (mark ? state.highlight : state.color) === c, c, '', 'mode-color', `--mode-color:${c}`)).join('')}<span class="mode-sep"></span>${widths.map((w) => button(`data-ink-width="${w}"`, (mark ? state.highlightWidth : state.width) === w, t('ink.width', { n: w }), `<i style="height:${Math.min(14, Math.max(1, mark ? w / 2 : w))}px"></i>`, 'mode-width')).join('')}`;
    const toggles = [
      button('data-ink-shapes', Boolean(state.shapes), t('inkgap.toShapeTip'), icon('inkgapShape')),
      button('data-ink-ruler', Boolean(state.ruler?.on), t('inkgap.rulerTip'), icon('inkgapRuler')),
      onReplay ? button('data-ink-replay', false, t('inkgap.replayTip'), icon('inkgapReplay')) : '',
      onMath ? button('data-ink-math', false, t('inkgap.toMathTip'), icon('inkgapMath')) : '',
    ].join('');
    bar.innerHTML = `${TOOLS.map(([id, glyph]) => button(`data-ink-tool="${id}"`, state.tool === id, t(TOOL_TIPS[id] ?? `ink.${id}`), icon(glyph))).join('')}<span class="mode-sep"></span>${extra}<span class="mode-sep"></span>${toggles}<span class="mode-sep"></span>${onText ? button('data-ink-text', false, t('ink.text.hint'), `${icon('inkText')}<span>${escapeHtml(t('ink.text.bar'))}</span>`, 'mode-choice') : ''}<button type="button" class="mode-choice primary" data-ink-done title="${escapeHtml(t('ink.done'))}">${icon('check')}<span>${escapeHtml(t('ink.done'))}</span></button>`;
  };
  draw();
  bar.addEventListener('mousedown', (event) => event.preventDefault());
  bar.addEventListener('click', (event) => {
    const d = event.target.closest('button')?.dataset;
    if (!d) return;
    event.stopPropagation();
    if (d.inkDone !== undefined) { onDone?.(); return; }
    if (d.inkText !== undefined) { onText?.(); return; }
    if (d.inkReplay !== undefined) { onReplay?.(); return; }
    if (d.inkMath !== undefined) { onMath?.(); return; }
    if (d.inkShapes !== undefined) state.shapes = !state.shapes;
    if (d.inkRuler !== undefined) state.ruler = { ...(state.ruler ?? { angle: 0 }), on: !state.ruler?.on };
    if (d.inkTool) state.tool = d.inkTool;
    if (d.inkErase) state.erase = d.inkErase;
    if (d.inkColor) { if (state.tool === 'highlighter') state.highlight = d.inkColor; else state.color = d.inkColor; }
    if (d.inkWidth) { if (state.tool === 'highlighter') state.highlightWidth = Number(d.inkWidth); else state.width = Number(d.inkWidth); }
    draw();
    onChange?.(state);
  });
  host.appendChild(bar);
  return { el: bar, draw, close: () => bar.remove() };
}
