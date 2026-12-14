// Draw package: Ink to Shape recogniser on synthetic hand-drawn strokes (with noise), lasso hit
// tests, erasers, stroke smoothing, the ruler, replay timing, ink elements and their rendering,
// show ink → ink elements.
import assert from 'node:assert/strict';
import { recognizeShape, isCaret, resample } from '../../src/js/draw/recognize.js';
import * as G from '../../src/js/draw/inkGeom.js';
import { makeElement, normalizeDoc, newDoc } from '../../src/js/core/model.js';
import { inkSvg } from '../../src/js/render/ink.js';
import { STRINGS } from '../../src/js/core/strings.js';

// deterministic noise
let seed = 12345;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const jitter = (pts, amp) => pts.map(([x, y]) => [x + (rnd() - 0.5) * 2 * amp, y + (rnd() - 0.5) * 2 * amp, 0.5, 0]);
/** A hand-drawn closed polygon: points along the edges, a little overshoot at the end. */
function polyStroke(vertices, { per = 14, amp = 2.5, overshoot = 0.08 } = {}) {
  const out = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const a = vertices[i], b = vertices[(i + 1) % n];
    for (let k = 0; k < per; k++) { const u = k / per; out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]); }
  }
  const a = vertices[0], b = vertices[1 % n];
  out.push([a[0] + (b[0] - a[0]) * overshoot, a[1] + (b[1] - a[1]) * overshoot]);
  return jitter(out, amp);
}
function ellipseStroke(cx, cy, rx, ry, { n = 60, amp = 2.5, rot = 0 } = {}) {
  const out = [];
  const r = (rot * Math.PI) / 180;
  for (let i = 0; i <= n + 3; i++) {
    const a = (i / n) * Math.PI * 2;
    const x = Math.cos(a) * rx, y = Math.sin(a) * ry;
    out.push([cx + x * Math.cos(r) - y * Math.sin(r), cy + x * Math.sin(r) + y * Math.cos(r)]);
  }
  return jitter(out, amp);
}
const lineStroke = (x0, y0, x1, y1, n = 30, amp = 1.5) => jitter(Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]), amp);
const regular = (n, cx, cy, r, start = -90) => Array.from({ length: n }, (_, i) => { const a = ((start + (360 / n) * i) * Math.PI) / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });

export const tests = [
  { name: '[F:DRAW-020] Ink to Shape: lines and arrows (single stroke, head drawn last or first)', run: () => {
    const l = recognizeShape(lineStroke(100, 100, 400, 104));
    assert.equal(l?.kind, 'line');
    assert.equal(l.a.y, l.b.y, 'nearly horizontal lines are straightened');
    const d = recognizeShape(lineStroke(100, 100, 300, 260));
    assert.equal(d?.kind, 'line');
    // arrow: shaft, then a barb up, back to the tip, a barb down
    const arrow = jitter([...lineStroke(100, 300, 400, 300, 30, 0).map((q) => [q[0], q[1]]), [380, 285], [370, 278], [385, 290], [400, 300], [385, 312], [370, 322]], 1.2);
    const a = recognizeShape(arrow);
    assert.equal(a?.kind, 'arrow', JSON.stringify(a));
    assert.ok(Math.abs(a.b.x - 400) < 12 && Math.abs(a.a.x - 100) < 12, 'the head is at the far end');
    // head first, then the shaft from the tip back to the tail
    const rev = jitter([[130, 90], [115, 98], [100, 100], [115, 103], [130, 112], [100, 100], ...lineStroke(100, 100, 100 + 260, 100, 30, 0).map((q) => [q[0], q[1]])], 1);
    const r = recognizeShape(rev);
    assert.equal(r?.kind, 'arrow', JSON.stringify(r));
    assert.ok(r.b.x < r.a.x, 'head at the start of the stroke');
  } },
  { name: '[F:DRAW-020] Ink to Shape: rectangles, squares, rotated rectangles and diamonds', run: () => {
    const r = recognizeShape(polyStroke([[100, 100], [400, 100], [400, 250], [100, 250]]));
    assert.equal(r?.kind, 'rectangle', JSON.stringify(r));
    assert.equal(r.shape, 'rect');
    assert.ok(Math.abs(r.w - 300) < 20 && Math.abs(r.h - 150) < 20, `size ${r.w}×${r.h}`);
    const s = recognizeShape(polyStroke([[100, 100], [300, 100], [300, 296], [100, 300]]));
    assert.equal(s?.kind, 'square');
    assert.equal(Math.round(s.w), Math.round(s.h), 'a square is square');
    const rr = recognizeShape(polyStroke(regular(4, 300, 300, 150, 20).map(([x, y], i) => [x, y + (i % 2 ? 0 : 0)])));
    // a rectangle turned by 20° (corners on a circle at 20°, 110° … → a square turned by 20° … 65°)
    assert.ok(['square', 'rectangle', 'diamond'].includes(rr?.kind), JSON.stringify(rr));
    const dm = recognizeShape(polyStroke([[250, 100], [400, 220], [250, 340], [100, 220]]));
    assert.equal(dm?.kind, 'diamond', JSON.stringify(dm));
    assert.equal(dm.shape, 'diamond');
  } },
  { name: '[F:DRAW-020] Ink to Shape: triangles (isosceles, right, upside down) and other polygons', run: () => {
    const t1 = recognizeShape(polyStroke([[250, 100], [400, 350], [100, 350]]));
    assert.equal(t1?.kind, 'triangle'); assert.equal(t1.shape, 'triangle'); assert.ok(Math.abs(t1.adj[0] - 0.5) < 0.1, `apex ${t1.adj}`); assert.ok(!t1.flipV);
    const t2 = recognizeShape(polyStroke([[100, 100], [100, 350], [400, 350]]));
    assert.equal(t2?.shape, 'rtTriangle', JSON.stringify(t2));
    const t3 = recognizeShape(polyStroke([[100, 100], [400, 100], [250, 330]]));
    assert.equal(t3?.shape, 'triangle'); assert.ok(t3.flipV, 'upside down');
    const pg = recognizeShape(polyStroke([[160, 100], [460, 100], [400, 260], [100, 260]]));
    assert.equal(pg?.kind, 'parallelogram', JSON.stringify(pg));
    const tz = recognizeShape(polyStroke([[180, 100], [380, 100], [460, 260], [100, 260]]));
    assert.equal(tz?.kind, 'trapezoid', JSON.stringify(tz));
  } },
  { name: '[F:DRAW-020] Ink to Shape: circles, ellipses, pentagons, hexagons, octagons and stars', run: () => {
    const c = recognizeShape(ellipseStroke(300, 300, 120, 118));
    assert.equal(c?.kind, 'circle', JSON.stringify(c)); assert.equal(c.shape, 'ellipse'); assert.equal(Math.round(c.w), Math.round(c.h));
    const e = recognizeShape(ellipseStroke(300, 300, 200, 90));
    assert.equal(e?.kind, 'ellipse'); assert.ok(Math.abs(e.w - 400) < 30 && Math.abs(e.h - 180) < 30, `${e.w}×${e.h}`);
    const er = recognizeShape(ellipseStroke(300, 300, 200, 80, { rot: 30 }));
    assert.equal(er?.kind, 'ellipse'); assert.ok(Math.abs(Math.abs(er.rot) - 30) < 8, `rot ${er.rot}`);
    const p5 = recognizeShape(polyStroke(regular(5, 300, 300, 150)));
    assert.equal(p5?.kind, 'pentagon', JSON.stringify(p5)); assert.equal(p5.shape, 'pentagon');
    const p6 = recognizeShape(polyStroke(regular(6, 300, 300, 150, 0)));
    assert.equal(p6?.kind, 'hexagon', JSON.stringify(p6));
    const p8 = recognizeShape(polyStroke(regular(8, 300, 300, 160, 22.5), { per: 10 }));
    assert.equal(p8?.kind, 'octagon', JSON.stringify(p8));
    // star outline: ten corners, radii alternate
    const star = regular(10, 300, 300, 160).map(([x, y], i) => (i % 2 ? [300 + (x - 300) * 0.4, 300 + (y - 300) * 0.4] : [x, y]));
    const s1 = recognizeShape(polyStroke(star, { per: 8, amp: 1.5 }));
    assert.equal(s1?.kind, 'star', JSON.stringify(s1)); assert.equal(s1.shape, 'star5');
    // pentagram: one crossing line through every second corner
    const v = regular(5, 300, 300, 160);
    const s2 = recognizeShape(polyStroke([v[0], v[2], v[4], v[1], v[3]], { per: 16, amp: 1.5 }));
    assert.equal(s2?.kind, 'star', JSON.stringify(s2));
  } },
  { name: '[F:DRAW-020] Ink to Shape: handwriting and scribbles are left as ink; noise does not change the result', run: () => {
    // a cursive "w" and a tiny dot
    const w = jitter([[0, 0], [10, 40], [20, 10], [30, 40], [40, 0], [50, 30], [55, 5]].map(([x, y]) => [x * 2 + 100, y * 2 + 100]), 1);
    assert.equal(recognizeShape(w), null, 'a "w" stays ink');
    assert.equal(recognizeShape([[10, 10, 0.5, 0], [11, 11, 0.5, 0]]), null, 'a dot stays ink');
    // the same rectangle with heavier noise is still a rectangle
    for (const amp of [1, 3, 5]) assert.equal(recognizeShape(polyStroke([[100, 100], [420, 100], [420, 280], [100, 280]], { amp }))?.kind, 'rectangle', `noise ${amp}`);
    for (const amp of [1, 3, 5]) assert.equal(recognizeShape(ellipseStroke(300, 300, 150, 150, { amp }))?.kind, 'circle', `noise ${amp}`);
    // a caret (separate arrow head) is recognised as such
    const caret = isCaret([[380, 280], [400, 300], [380, 320]]);
    assert.ok(caret && Math.abs(caret.tip.x - 400) < 1, 'caret tip');
    assert.equal(isCaret(lineStroke(0, 0, 100, 0)), null);
    assert.equal(resample([[0, 0], [100, 0]], 11).length, 11);
  } },
  { name: '[F:DRAW-017] lasso hit test: points in a loop, strokes mostly inside, boxes fully inside (rotated too)', run: () => {
    const loop = [[0, 0], [200, 0], [200, 200], [0, 200]];
    assert.ok(G.pointInPolygon(100, 100, loop)); assert.ok(!G.pointInPolygon(250, 100, loop));
    const star = [[100, 0], [130, 70], [200, 80], [140, 120], [160, 200], [100, 150], [40, 200], [60, 120], [0, 80], [70, 70]];
    assert.ok(G.pointInPolygon(100, 100, star)); assert.ok(!G.pointInPolygon(20, 20, star), 'concave loops work');
    const inside = Array.from({ length: 20 }, (_, i) => [20 + i * 5, 50, 0.5, 0]);
    const half = Array.from({ length: 20 }, (_, i) => [150 + i * 5, 50, 0.5, 0]);
    assert.equal(G.lassoFraction(inside, loop), 1);
    assert.ok(Math.abs(G.lassoFraction(half, loop) - 0.55) < 0.06, `half ${G.lassoFraction(half, loop)}`);
    assert.ok(G.boxInLasso({ x: 20, y: 20, w: 100, h: 50 }, loop));
    assert.ok(!G.boxInLasso({ x: 150, y: 20, w: 100, h: 50 }, loop));
    assert.ok(G.boxInLasso({ x: 20, y: 80, w: 170, h: 40, rot: 45 }, loop), 'a rotated box inside');
    assert.ok(!G.boxInLasso({ x: -20, y: 80, w: 240, h: 40, rot: 10 }, loop), 'a rotated box reaching outside');
  } },
  { name: '[F:DRAW-005] stroke smoothing lowers jitter, keeps the ends; simplification keeps the shape', run: () => {
    const noisy = jitter(Array.from({ length: 80 }, (_, i) => [i * 4, 100 + Math.sin(i / 8) * 30]), 3);
    const sm = G.smoothPoints(noisy, 0.5), sm2 = G.smoothPoints(noisy, 1);
    assert.ok(G.roughness(sm) < G.roughness(noisy) * 0.5, `${G.roughness(sm)} vs ${G.roughness(noisy)}`);
    assert.ok(G.roughness(sm2) < G.roughness(sm), 'more smoothing is smoother');
    assert.deepEqual(sm[0].slice(0, 2), noisy[0].slice(0, 2)); assert.deepEqual(sm.at(-1).slice(0, 2), noisy.at(-1).slice(0, 2));
    assert.deepEqual(G.smoothPoints(noisy, 0), noisy, '0% leaves it as drawn');
    const simp = G.simplifyPoints(sm, 0.5);
    assert.ok(simp.length < sm.length / 2 && simp.length > 5, `simplified to ${simp.length}`);
    assert.ok(Math.abs(G.pathLength(simp) - G.pathLength(sm)) / G.pathLength(sm) < 0.05, 'length kept');
    // pressure → width, outlines
    assert.equal(G.pressureWidth(4, 0.5), 4);
    assert.ok(G.pressureWidth(4, 1) > 5 && G.pressureWidth(4, 0) < 2);
    assert.equal(G.pressureWidth(15, 1, 'highlighter'), 15, 'highlighters ignore pressure');
    const d = G.outlinePath([[0, 0, 0.2], [50, 0, 0.8], [100, 0, 0.5]], (i) => [2, 8, 4][i]);
    assert.ok(/^M/.test(d) && /Z$/.test(d) && d.includes('A'), 'closed outline with round caps');
  } },
  { name: '[F:DRAW-009][F:DRAW-010][F:DRAW-011] erasers: whole strokes, points (splitting) and segments up to crossings', run: () => {
    const a = { tool: 'pen', color: '#000', width: 2, pts: Array.from({ length: 11 }, (_, i) => [i * 20, 100, 0.5, i * 10]) };
    const b = { tool: 'pen', color: '#f00', width: 2, pts: [[100, 0, 0.5, 0], [100, 200, 0.5, 100]] };
    const c = { tool: 'pen', color: '#00f', width: 2, pts: [[0, 300, 0.5, 0], [200, 300, 0.5, 50]] };
    assert.equal(G.eraseStroke([a, b, c], 40, 100, 5).length, 2, 'stroke eraser removes the touched stroke');
    assert.equal(G.eraseStroke([a, b, c], 40, 160, 5).length, 3, 'a miss removes nothing');
    const p = G.erasePoint([a], 50, 100, 12);
    assert.equal(p.length, 2, 'point eraser splits the stroke in two');
    assert.ok(p[0].pts.at(-1)[0] <= 38 + 0.5 && p[1].pts[0][0] >= 62 - 0.5, 'the hole is the eraser width');
    assert.ok(p[1].pts[0][3] > 0, 'times are kept (interpolated)');
    // segment eraser: a crossed at x=100 by b; touching a at x=150 removes x 100..200 only
    const s = G.eraseSegment([a, b], 150, 100, 4);
    const rest = s.find((x) => x.color === '#000');
    assert.ok(rest, 'the other piece stays');
    assert.ok(Math.abs(rest.pts.at(-1)[0] - 100) < 1, `cut at the crossing: ${rest.pts.at(-1)[0]}`);
    assert.ok(s.some((x) => x.color === '#f00'), 'the crossing stroke stays');
    const s2 = G.eraseSegment([c], 50, 300, 4);
    assert.equal(s2.length, 0, 'no crossing: the whole stroke goes');
    // self-crossing loop
    const loop = { tool: 'pen', color: '#0a0', width: 2, pts: [[0, 0, 0.5, 0], [100, 100, 0.5, 1], [100, 0, 0.5, 2], [0, 100, 0.5, 3]] };
    assert.ok(G.crossings(loop, [loop]).length >= 1, 'self crossings found');
    assert.ok(G.eraseSegment([loop], 98, 50, 4).length >= 1, 'erasing one segment of a self-crossing stroke keeps the rest');
  } },
  { name: '[F:DRAW-013] ruler: projection on the edge, strokes that start near it are straightened along it', run: () => {
    const r = { x: 200, y: 200, angle: 30 };
    const q = G.rulerProject(300, 260, r);
    const a = (30 * Math.PI) / 180;
    assert.ok(Math.abs((q.y - 200) / (q.x - 200) - Math.tan(a)) < 1e-6, 'on the edge line');
    const wobbly = jitter(Array.from({ length: 30 }, (_, i) => [210 + i * 10 * Math.cos(a), 205 + i * 10 * Math.sin(a)]), 4);
    const snapped = G.snapToRuler(wobbly, r, 24);
    for (const p of snapped) assert.ok(G.rulerProject(p[0], p[1], r).dist < 1e-6);
    const far = [[500, 50, 0.5, 0], [520, 60, 0.5, 1]];
    assert.deepEqual(G.snapToRuler(far, r, 24), far, 'far from the edge: free drawing');
  } },
  { name: '[F:DRAW-024] replay timing: partial strokes at a time, uniform retiming for Line Draw / timeless ink', run: () => {
    const strokes = [{ tool: 'pen', pts: [[0, 0, 0.5, 0], [10, 0, 0.5, 100]] }, { tool: 'pen', pts: [[0, 10, 0.5, 300], [10, 10, 0.5, 500]] }];
    assert.equal(G.inkDuration(strokes), 500);
    assert.equal(G.strokesAt(strokes, -1).length, 0);
    const mid = G.strokesAt(strokes, 50);
    assert.equal(mid.length, 1); assert.ok(Math.abs(mid[0].pts.at(-1)[0] - 5) < 1e-9, 'interpolated half way');
    assert.equal(G.strokesAt(strokes, 400).length, 2);
    assert.equal(G.strokesAt(strokes, 400)[1].pts.at(-1)[0], 5);
    const u = G.retimeUniform(strokes, 1000);
    assert.equal(u[1].pts.at(-1)[3], 1000); assert.equal(u[0].pts.at(-1)[3], 500, 'by length');
    const flat = [{ tool: 'pen', pts: [[0, 0, 0.5, 0], [10, 0, 0.5, 0]] }];
    assert.ok(G.inkDuration(G.replayStrokes(flat)) >= 1000, 'ink without times replays at an even speed');
  } },
  { name: '[F:DRAW-001][F:DRAW-002][F:DRAW-003][F:DRAW-004] ink elements: defaults, coordinates, rendering of pens, pencil, highlighter and effects', run: () => {
    const abs = [{ tool: 'pen', color: '#ff0000', width: 4, effect: 'none', pts: [[100, 100, 0.5, 1000], [200, 150, 0.5, 1100]] }, { tool: 'pen', color: '#0000ff', width: 4, effect: 'galaxy', pts: [[100, 200, 0.2, 1300], [200, 200, 0.9, 1400]] }];
    const fields = G.inkFromSlideStrokes(abs);
    const el = makeElement('ink', fields);
    assert.equal(el.type, 'ink'); assert.equal(el.view.w, el.w);
    assert.ok(Math.abs(el.x - 98) < 0.6 && Math.abs(el.y - 98) < 0.6, 'box = points + half the width');
    assert.equal(el.strokes[0].pts[0][3], 0, 'times start at 0');
    const back = G.toSlideStrokes(el);
    assert.ok(Math.abs(back[0].pts[1][0] - 200) < 0.02 && Math.abs(back[1].pts[0][1] - 200) < 0.02, 'round trip to slide coordinates');
    // scaled / rotated element: points follow
    const big = { ...el, w: el.w * 2, h: el.h * 2 };
    assert.ok(Math.abs(G.toSlideStrokes(big)[0].pts[1][0] - (el.x + (200 - el.x) * 2)) < 0.05);
    assert.ok(Math.abs(G.toSlideStrokes(big)[0].width - 8) < 1e-9, 'widths scale with the object');
    const rot = { ...el, rot: 180 };
    const rp = G.toSlideStrokes(rot)[0].pts[0];
    assert.ok(Math.abs(rp[0] - (2 * (el.x + el.w / 2) - 100)) < 0.05, 'rotation about the centre');
    // rendering
    const svg = inkSvg(el, { idPrefix: 't' });
    assert.ok(svg.includes('ink-svg') && (svg.match(/class="ink-s"/g) || []).length === 2, 'one path per stroke');
    assert.ok(svg.includes('stroke="#ff0000"') && svg.includes('stroke-linecap="round"'), 'even pen stroke: round centre line');
    assert.ok(/<path class="ink-s" d="M[^"]+Z" fill="url\(#t-g1\)"/.test(svg), 'pressure + galaxy: filled outline with the gradient');
    assert.ok(svg.includes('<pattern'), 'galaxy sparkles');
    const hl = inkSvg(makeElement('ink', G.inkFromSlideStrokes([{ tool: 'highlighter', color: '#ffff00', width: 15, pts: [[0, 0, 0.5, 0], [100, 0, 0.5, 9]] }])), { idPrefix: 'h' });
    assert.ok(hl.includes('mix-blend-mode:multiply') && /<path class="ink-s" d="M[^"]+Z" fill="#ffff00" opacity="0.5"/.test(hl), 'highlighter look: a translucent chisel-tip fill, multiplied (show package)');
    const pc = inkSvg(makeElement('ink', G.inkFromSlideStrokes([{ tool: 'pencil', color: '#333333', width: 2, pts: [[0, 0, 0.5, 0], [100, 30, 0.5, 9]] }])), { idPrefix: 'p' });
    assert.ok(pc.includes('feTurbulence') && pc.includes('filter="url(#p-pencil)"'), 'pencil grain');
    for (const fx of G.INK_EFFECTS) assert.ok(STRINGS[`draw.fx.${fx}`], fx);
    // normalizeDoc fills in ink defaults
    const d = newDoc();
    d.slides[0].elements.push({ id: 'k', type: 'ink', x: 1, y: 2, w: 30, h: 40, strokes: [{ pts: [[1, 2], [3, 4]] }] });
    normalizeDoc(d);
    const k = d.slides[0].elements.at(-1);
    assert.deepEqual(k.view, { w: 30, h: 40 }); assert.equal(k.strokes[0].tool, 'pen'); assert.equal(k.strokes[0].pts[0].length, 4);
  } },
  { name: '[F:DRAW-026] slide-show ink kept at the end becomes ink objects (pressure, timing, highlighter)', run: () => {
    const show = [{ color: '#ff3b30', width: 5, alpha: 1, kind: 'pen', pts: [{ x: 10, y: 10, p: 0.7, t: 5000 }, { x: 60, y: 40, p: 0.3, t: 5200 }] },
      { color: '#ffff00', width: 22, alpha: 0.45, kind: 'highlighter', pts: [{ x: 100, y: 100 }, { x: 300, y: 100 }] }, { color: '#000', width: 5, kind: 'pen', pts: [{ x: 1, y: 1 }] }];
    const out = G.showStrokesToInk(show);
    assert.equal(out.length, 2, 'single points are dropped');
    const e0 = makeElement('ink', out[0]);
    assert.equal(e0.strokes[0].pts[1][3], 200, 'timing kept');
    assert.equal(e0.strokes[0].pts[0][2], 0.7, 'pressure kept');
    assert.equal(out[1].strokes[0].tool, 'highlighter'); assert.equal(out[1].strokes[0].opacity, 0.45);   // the show highlighter's opacity is kept
    assert.ok(out[1].strokes[0].pts[1][3] > 0, 'points without times get an even pace');
  } },
];
