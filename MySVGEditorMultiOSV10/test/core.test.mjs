// Unit tests of the pure editor modules: matrices, path data, colours, history, settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../src/editor/geom.js';
import * as p from '../src/editor/pathdata.js';
import { parseColor, toHex, normalizeHex, rgbToHsl, hslToRgb, PALETTE } from '../src/editor/colors.js';
import { History } from '../src/editor/history.js';
import { normalizeSettings, DEFAULTS, TOOL_IDS } from '../src/domain/settings.js';
import { TEMPLATES } from '../src/domain/templates.js';
import { kindOf, untitledName, withExt, defaultExt } from '../src/domain/doctypes.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearPoint = (a, b, eps = 1e-6) => near(a.x, b.x, eps) && near(a.y, b.y, eps);

test('matrix: multiply, invert and apply round-trip', () => {
  const m = g.compose(g.translate(10, 5), g.rotate(30), g.scale(2, 3));
  const q = g.apply(g.invert(m), g.apply(m, { x: 7, y: -4 }));
  assert.ok(nearPoint(q, { x: 7, y: -4 }));
});

test('matrix: parseTransform reads every SVG transform form', () => {
  const m = g.parseTransform('translate(10 20) rotate(90) scale(2)');
  assert.ok(nearPoint(g.apply(m, { x: 1, y: 0 }), { x: 10, y: 22 }));
  const r = g.parseTransform('rotate(90 50 50)');
  assert.ok(nearPoint(g.apply(r, { x: 100, y: 50 }), { x: 50, y: 100 }));
  assert.ok(g.isIdentity(g.parseTransform('')));
  const k = g.parseTransform('matrix(1,0,0,1,3,4) skewX(45)');
  assert.ok(nearPoint(g.apply(k, { x: 0, y: 1 }), { x: 4, y: 5 }));
});

test('matrix: transformString is short and decompose gives the angle', () => {
  assert.equal(g.transformString(g.translate(5, 0)), 'translate(5)');
  assert.equal(g.transformString(g.IDENTITY), '');
  assert.match(g.transformString(g.rotate(45)), /^matrix\(/);
  assert.ok(near(g.decompose(g.rotate(30)).rotation, 30));
});

test('geometry: rectangles, snapping angles and anchors', () => {
  assert.deepEqual(g.rectFromPoints({ x: 5, y: 9 }, { x: 1, y: 2 }), { x: 1, y: 2, width: 4, height: 7 });
  assert.deepEqual(g.unionRect({ x: 0, y: 0, width: 1, height: 1 }, { x: 2, y: 3, width: 1, height: 1 }), { x: 0, y: 0, width: 3, height: 4 });
  const s = g.snapAngle({ x: 0, y: 0 }, { x: 10, y: 1 }, 15);
  assert.ok(near(s.y, 0, 1e-9));
  assert.deepEqual(g.anchorPoint({ x: 0, y: 0, width: 10, height: 20 }, 'br'), { x: 10, y: 20 });
  assert.equal(g.fmt(1.23456, 2), '1.23');
  assert.equal(g.fmt(-0.0001, 2), '0');
});

test('path: parse handles packed numbers, flags and implicit linetos', () => {
  const cmds = p.parsePath('M10-20l5.5.5 3 3a5 5 0 1010 0z');
  assert.deepEqual(cmds.map((c) => c.cmd), ['M', 'l', 'l', 'a', 'z']);
  assert.deepEqual(cmds[0].args, [10, -20]);
  assert.deepEqual(cmds[1].args, [5.5, 0.5]);
  assert.deepEqual(cmds[3].args, [5, 5, 0, 1, 0, 10, 0]);
});

test('path: normalize makes absolute M L C Z (arcs, quadratics, H/V, S/T)', () => {
  const segs = p.normalize('M0 0 H10 V10 h-10 Q5 20 10 30 T20 30 S30 40 40 40 A10 10 0 0 1 60 40 Z');
  assert.ok(segs.every((s) => ['M', 'L', 'C', 'Z'].includes(s.type)));
  assert.deepEqual(segs[1], { type: 'L', x: 10, y: 0 });
  assert.deepEqual(segs[3], { type: 'L', x: 0, y: 10 });
  const last = segs.filter((s) => s.type !== 'Z').pop();
  assert.ok(nearPoint(last, { x: 60, y: 40 }));
});

test('path: an arc becomes cubics that pass through its end and its far point', () => {
  const segs = p.normalize('M0 0 A50 50 0 0 1 100 0');
  const b = p.segmentsBounds(segs);
  assert.ok(near(b.width, 100, 1e-6));
  assert.ok(near(b.y, -50, 0.05) || near(b.y + b.height, 50, 0.05));
});

test('path: bounds of a curve include its extremes', () => {
  const b = p.pathBounds('M0 0 C0 100 100 100 100 0');
  assert.ok(near(b.height, 75, 1e-6));
});

test('path: transform moves every point', () => {
  const d = p.transformPath('M0 0 L10 0 C10 10 0 10 0 0 Z', g.translate(5, 5));
  assert.equal(d, 'M5 5 L15 5 C15 15 5 15 5 5 Z');
});

test('nodes: round trip of a closed curve, insert and delete', () => {
  const d = 'M0 0 C10 -10 20 -10 30 0 L30 30 L0 30 Z';
  const subs = p.toNodes(d);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].closed, true);
  assert.equal(subs[0].nodes.length, 4);
  assert.equal(p.nodesToPath(subs), 'M0 0 C10 -10 20 -10 30 0 L30 30 L0 30 Z');
  const i = p.insertNode(subs, 0, 0, 0.5);
  assert.equal(i, 1);
  assert.equal(subs[0].nodes.length, 5);
  assert.ok(near(subs[0].nodes[1].x, 15));
  const after = p.deleteNodes(subs, [{ sub: 0, index: 1 }]);
  assert.equal(after[0].nodes.length, 4);
});

test('nodes: a closing curve that ends on the first node is one node; kinds are detected', () => {
  const subs = p.toNodes(p.serialize(p.ellipsePath(0, 0, 10, 10)));
  assert.equal(subs[0].nodes.length, 4);
  assert.ok(subs[0].nodes.every((n) => n.kind === 'symmetric'));
  const nearest = p.nearestSegment(subs, { x: 10.5, y: 0.2 });
  assert.ok(nearest.distance < 1);
});

test('nodes: reverse keeps the shape and flips the direction', () => {
  const rev = p.reversePath('M0 0 L10 0 L10 10');
  assert.equal(rev, 'M10 10 L10 0 L0 0');
});

test('shapes: rounded rect, star points, spiral and freehand smoothing', () => {
  const rr = p.serialize(p.rectPath(0, 0, 100, 50, 10));
  assert.match(rr, /^M10 0 L90 0 C/);
  const pts = p.starPoints(0, 0, 5, 10, 5);
  assert.equal(pts.length, 10);
  assert.ok(near(pts[0].y, -10));
  assert.equal(p.starPoints(0, 0, 6, 10, 5, -90, false).length, 6);
  assert.ok(p.spiralPath(0, 0, 0, 50, 2).length > 10);
  const line = Array.from({ length: 50 }, (_, i) => ({ x: i, y: Math.sin(i / 5) }));
  assert.ok(p.simplifyPoints(line, 0.5).length < 50);
  assert.equal(p.freehandPath(line, 50)[0].type, 'M');
  assert.deepEqual(p.parsePoints('1,2 3 4'), [{ x: 1, y: 2 }, { x: 3, y: 4 }]);
});

test('colours: parse names, hex, rgb(), hsl() and convert back', () => {
  assert.equal(toHex(parseColor('red')), '#ff0000');
  assert.equal(toHex(parseColor('#abc')), '#aabbcc');
  assert.equal(parseColor('#ff000080').a.toFixed(2), '0.50');
  assert.equal(normalizeHex('rgb(0, 128, 255)'), '#0080ff');
  assert.equal(normalizeHex('hsl(120, 100%, 50%)'), '#00ff00');
  assert.equal(parseColor('none'), null);
  assert.equal(parseColor('url(#g)'), null);
  const hsl = rgbToHsl({ r: 255, g: 0, b: 0 });
  assert.deepEqual(hslToRgb(hsl.h, hsl.s, hsl.l), { r: 255, g: 0, b: 0 });
  assert.ok(PALETTE.length > 40 && PALETTE.every((c) => /^#[0-9a-f]{6}$/.test(c)));
});

test('history: push, undo, redo, the same text twice and the limit', () => {
  const h = new History(4);
  h.reset('a');
  const s0 = h.serial;
  assert.equal(h.push('x', 'b'), true);
  assert.equal(h.push('x', 'b'), false);
  assert.notEqual(h.serial, s0);
  assert.equal(h.undo().text, 'a');
  assert.equal(h.serial, s0);
  assert.equal(h.redo().text, 'b');
  for (const t of ['c', 'd', 'e', 'f']) h.push('x', t);
  assert.equal(h.steps.length, 4);
  assert.equal(h.steps[0].text, 'a');
  h.undo();
  h.push('y', 'z');
  assert.equal(h.canRedo, false);
});

test('settings: broken values fall back, tool options are complete', () => {
  const s = normalizeSettings({ gridSize: 'x', theme: 'nope', tool: 'pen', toolOptions: { star: { corners: 1 } }, swatches: ['#123456', 'red'] });
  assert.equal(s.gridSize, DEFAULTS.gridSize);
  assert.equal(s.theme, DEFAULTS.theme);
  assert.equal(s.tool, 'pen');
  assert.equal(s.toolOptions.star.corners, 3);
  assert.deepEqual(s.swatches, ['#123456']);
  assert.equal(normalizeSettings(null).tool, 'select');
  assert.equal(TOOL_IDS.length, 23);
  assert.equal(normalizeSettings({ toolOptions: { shape: { kind: "nope" }, table: { rows: 999 } } }).toolOptions.shape.kind, "triangle");
  assert.equal(normalizeSettings({ toolOptions: { table: { rows: 999 } } }).toolOptions.table.rows, 50);
});

test('documents: kinds, names and templates', () => {
  assert.equal(kindOf('a/b.SVG'), 'svg');
  assert.equal(kindOf('x.svgz'), 'svgz');
  assert.equal(kindOf('p.jpeg'), 'image');
  assert.equal(kindOf('notes.txt'), 'other');
  assert.equal(untitledName(['Untitled-1.svg']), 'Untitled-2.svg');
  assert.equal(withExt('logo.png', 'svg'), 'logo.svg');
  assert.equal(defaultExt('svgz'), 'svgz');
  assert.equal(TEMPLATES.length, 20);
  assert.ok(TEMPLATES.every((t) => t.width > 0 && t.height > 0 && t.ko[0] && t.en[0]));
});
