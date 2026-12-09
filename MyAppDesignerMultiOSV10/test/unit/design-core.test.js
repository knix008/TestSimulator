// The design model and its editing: layers and their tree, geometry (matrices, paths, bounds),
// colours and paints, text measuring, boolean operations, and the edits of the Object menu
// (group, frame, align, distribute, tidy up, flip, order, duplicate, copy and paste, mask, flatten).
import assert from 'node:assert/strict';
import test from 'node:test';
import * as M from '../../src/design/model.js';
import * as E from '../../src/design/edit.js';
import * as G from '../../src/design/geometry.js';
import * as P from '../../src/design/paint.js';
import * as T from '../../src/design/text.js';
import * as B from '../../src/design/boolean.js';

/** A page with one frame holding the given layers. */
function setup(...children) {
  const doc = M.createDocument('Test');
  const frame = M.createNode('FRAME', { name: 'Screen', x: 0, y: 0, width: 400, height: 300 });
  frame.children.push(...children);
  doc.pages[0].children.push(frame);
  return { doc, page: doc.pages[0], frame };
}
const rect = (name, x, y, w, h, props = {}) => M.createNode('RECTANGLE', { name, x, y, width: w, height: h, ...props });

test('layers: every kind can be made, ids are unique, containers hold children', () => {
  const ids = new Set();
  for (const type of M.TYPES) {
    const n = M.createNode(type);
    assert.equal(n.type, type);
    assert.ok(n.id && !ids.has(n.id), `${type} has its own id`);
    ids.add(n.id);
    assert.equal(Array.isArray(n.children), M.CONTAINERS.has(type), `${type}: children only on containers`);
  }
  assert.equal(M.createNode('RECTANGLE').fills[0].color, '#D9D9D9', 'a new shape is light grey like in the tool');
});

test('the tree: locate, ancestors, siblings, reparent keeping the place on the page', () => {
  const a = rect('a', 10, 20, 50, 50);
  const { doc, page, frame } = setup(a);
  const inner = M.createNode('FRAME', { name: 'Inner', x: 100, y: 100, width: 200, height: 150 });
  frame.children.push(inner);
  assert.equal(M.locate(doc, a.id).parent, frame);
  assert.equal(M.pageOf(doc, a.id), page);
  assert.deepEqual(M.ancestors(doc, a.id).map((n) => n.name), ['Screen']);
  assert.equal(M.topFrameOf(doc, a.id), frame);
  M.reparent(doc, a.id, inner.id);
  assert.equal(M.locate(doc, a.id).parent, inner);
  assert.deepEqual([a.x, a.y], [-90, -80], 'the layer stays where it was on the page');
  assert.deepEqual(M.absolutePosition(doc, a.id), { x: 10, y: 20 });
  M.removeNodes(doc, [inner.id]);
  assert.equal(M.findNode(doc, a.id), null, 'removing a frame removes what it holds');
});

test('names: unique names and the next number', () => {
  const siblings = [rect('Rectangle', 0, 0, 1, 1), rect('Rectangle 2', 0, 0, 1, 1)];
  assert.equal(M.uniqueName(siblings, 'Rectangle'), 'Rectangle 3');
  assert.equal(M.uniqueName(siblings, 'Ellipse'), 'Ellipse');
});

test('statistics count pages, layers, components and instances', () => {
  const { doc } = setup(rect('a', 0, 0, 10, 10), M.createNode('COMPONENT', { name: 'C' }));
  const s = M.statistics(doc);
  assert.equal(s.pages, 1);
  assert.equal(s.byType.COMPONENT, 1);
  assert.ok(s.layers >= 3);
});

test('geometry: matrices compose and invert, rotation keeps the centre', () => {
  const m = G.multiply(G.translate(10, 20), G.scale(2, 3));
  assert.deepEqual(G.apply(m, { x: 1, y: 1 }), { x: 12, y: 23 });
  const back = G.apply(G.invert(m), { x: 12, y: 23 });
  assert.ok(Math.abs(back.x - 1) < 1e-9 && Math.abs(back.y - 1) < 1e-9);
  const node = { x: 0, y: 0, width: 100, height: 50, rotation: 90 };
  const box = G.transformedBox(G.nodeMatrix(node), 100, 50);
  assert.ok(Math.abs(box.width - 50) < 1e-6 && Math.abs(box.height - 100) < 1e-6, 'a quarter turn swaps width and height');
  assert.deepEqual(G.unionBoxes([{ x: 0, y: 0, width: 10, height: 10 }, { x: 20, y: 5, width: 10, height: 10 }]), { x: 0, y: 0, width: 30, height: 15 });
  assert.ok(G.intersects({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }));
  assert.ok(!G.intersects({ x: 0, y: 0, width: 10, height: 10 }, { x: 11, y: 0, width: 10, height: 10 }));
});

test('geometry: shape paths, SVG path text both ways, bounds', () => {
  const d = G.pathToD(G.rectPath(100, 50, [10, 10, 10, 10]));
  assert.match(d, /^M/);
  const parsed = G.parsePathD('M0 0 L100 0 L100 50 Z');
  const b = G.pathBounds(parsed);
  assert.deepEqual([b.x, b.y, b.width, b.height], [0, 0, 100, 50]);
  const curve = G.pathBounds(G.parsePathD('M0 0 C 0 100 100 100 100 0'));
  assert.ok(curve.height > 70 && curve.height < 76, `a curve's bounds follow the curve, not its handles (${curve.height})`);
  const arc = G.pathBounds(G.parsePathD('M0 50 A50 50 0 0 1 100 50'));
  assert.ok(Math.abs(arc.y) < 0.5 && Math.abs(arc.width - 100) < 0.5, 'arcs become curves');
  const star = G.polygonPath(100, 100, 5, 0.4);
  assert.ok(G.segments(star).length >= 10, 'a five-point star has ten corners');
  assert.ok(G.pointInPolygons(G.flattenPath(G.ellipsePath(100, 100)), { x: 50, y: 50 }));
  assert.ok(!G.pointInPolygons(G.flattenPath(G.ellipsePath(100, 100)), { x: 2, y: 2 }), 'a corner is outside the circle');
});

test('paints: colours in every notation, contrast, gradients', () => {
  assert.deepEqual(P.parseColor('#FF8000'), { r: 255, g: 128, b: 0, a: 1 });
  assert.equal(P.toHex(P.parseColor('rgb(0, 128, 255)')), '#0080FF');
  assert.equal(P.normalizeHex('abc'), '#AABBCC');
  const hsl = P.rgbToHsl({ r: 255, g: 0, b: 0 });
  assert.deepEqual(P.hslToRgb(hsl.h, hsl.s, hsl.l), { r: 255, g: 0, b: 0 });
  const hsb = P.rgbToHsb({ r: 0, g: 0, b: 255 });
  assert.deepEqual(Object.values(P.hsbToRgb(hsb.h, hsb.s, hsb.b)).map(Math.round), [0, 0, 255]);
  assert.ok(Math.abs(P.contrastRatio('#000000', '#FFFFFF') - 21) < 0.01);
  assert.equal(P.contrastRatio('#777777', '#777777'), 1);
  assert.equal(P.mixColors('#000000', '#FFFFFF', 0.5).toUpperCase().slice(0, 3), '#80');
  const g = P.defaultGradient('linear', '#2F6BFF');
  assert.equal(g.type, 'linear');
  assert.equal(g.stops.length, 2);
  for (const type of ['radial', 'angular', 'diamond', 'solid']) assert.equal(P.convertPaint(g, type).type, type);
  assert.match(P.paintCss(g), /linear-gradient/);
  assert.deepEqual(P.visiblePaints([{ type: 'solid', visible: false }, { type: 'solid', color: '#000', opacity: 1 }]).length, 1);
});

test('text: wrapping, auto width, line height, case, styled runs', () => {
  const node = M.createNode('TEXT', { characters: 'one two three four five six seven', width: 80, fontSize: 16, textAutoResize: 'height' });
  const wrapped = T.layoutText(node);
  assert.ok(wrapped.lines.length > 1, 'a narrow box wraps');
  const wide = T.layoutText({ ...node, textAutoResize: 'width' });
  assert.equal(wide.lines.length, 1, 'auto width never wraps');
  assert.ok(wide.width > 80);
  assert.equal(T.lineHeightPx({ lineHeight: { unit: 'px', value: 30 } }, 16), 30);
  assert.equal(T.lineHeightPx({ lineHeight: { unit: 'percent', value: 150 } }, 20), 30);
  assert.equal(T.applyCase('hello world', 'upper'), 'HELLO WORLD');
  assert.equal(T.applyCase('hello world', 'title'), 'Hello World');
  const styled = M.createNode('TEXT', { characters: 'Hello world', fontWeight: 400 });
  T.setSpanStyle(styled, 0, 5, { fontWeight: 700 });
  assert.equal(T.styleAt(styled, 2).fontWeight, 700);
  assert.equal(T.styleAt(styled, 8).fontWeight, 400);
  assert.equal(T.WEIGHT_NAMES[700], 'Bold');
});

test('boolean operations: union, subtract, intersect and exclude give the expected areas', () => {
  const op = (operation) => {
    const n = M.createNode('BOOLEAN', { booleanOperation: operation, width: 150, height: 100 });
    n.children.push(rect('a', 0, 0, 100, 100), rect('b', 50, 0, 100, 100));
    return G.pathBounds(B.booleanPath(n));
  };
  const near = (box, [x, w]) => Math.abs(box.x - x) < 0.6 && Math.abs(box.width - w) < 0.6;
  assert.ok(near(op('union'), [0, 150]), 'union covers both');
  assert.ok(near(op('subtract'), [0, 50]), 'subtract leaves the left half');
  assert.ok(near(op('intersect'), [50, 50]), 'intersect keeps the overlap');
  assert.ok(near(op('exclude'), [0, 150]), 'exclude keeps both outer parts');
});

test('group, frame and ungroup keep every layer where it was', () => {
  const a = rect('a', 10, 10, 50, 50);
  const b = rect('b', 100, 40, 50, 30);
  const { doc, frame } = setup(a, b);
  const g = E.groupLayers(doc, [a.id, b.id]);
  assert.equal(g.type, 'GROUP');
  assert.deepEqual([g.x, g.y, g.width, g.height], [10, 10, 140, 60], 'the group is as large as what it holds');
  assert.deepEqual(M.absolutePosition(doc, b.id), { x: 100, y: 40 });
  E.ungroup(doc, [g.id]);
  assert.deepEqual(frame.children.map((n) => n.name), ['a', 'b']);
  assert.deepEqual(M.absolutePosition(doc, b.id), { x: 100, y: 40 });
  const f = E.frameLayers(doc, [a.id, b.id]);
  assert.equal(f.type, 'FRAME');
  assert.deepEqual(M.absolutePosition(doc, a.id), { x: 10, y: 10 });
});

test('align, distribute and tidy up', () => {
  const a = rect('a', 10, 10, 50, 50);
  const b = rect('b', 100, 40, 50, 30);
  const c = rect('c', 300, 0, 20, 20);
  const { doc } = setup(a, b, c);
  E.align(doc, [a.id, b.id, c.id], 'left');
  assert.deepEqual([a.x, b.x, c.x], [10, 10, 10]);
  E.align(doc, [a.id, b.id, c.id], 'bottom');
  assert.deepEqual([a.y + a.height, b.y + b.height, c.y + c.height], [70, 70, 70]);
  a.x = 0; b.x = 100; c.x = 300;
  E.distribute(doc, [a.id, b.id, c.id], 'h');
  const gap1 = b.x - (a.x + a.width);
  const gap2 = c.x - (b.x + b.width);
  assert.ok(Math.abs(gap1 - gap2) < 0.01, `equal gaps (${gap1}, ${gap2})`);
  E.tidyUp(doc, [a.id, b.id, c.id]);
  assert.equal(new Set([a.y, b.y, c.y]).size, 1, 'tidied into one row');
});

test('order, flip, duplicate, delete', () => {
  const a = rect('a', 0, 0, 10, 10);
  const b = rect('b', 20, 0, 10, 10);
  const { doc, frame } = setup(a, b);
  E.reorder(doc, [a.id], 'front');
  assert.deepEqual(frame.children.map((n) => n.name), ['b', 'a']);
  E.reorder(doc, [a.id], 'back');
  assert.deepEqual(frame.children.map((n) => n.name), ['a', 'b']);
  E.flip(doc, [a.id], 'h');
  assert.equal(a.flipX, true);
  const copies = E.duplicate(doc, [b.id], { dx: 10, dy: 0 });
  assert.equal(frame.children.length, 3);
  const copy = M.findNode(doc, copies[0]?.id ?? copies[0]);
  assert.ok(copy && copy.id !== b.id && copy.x === 30, 'a copy beside it, with a new id');
  E.deleteLayers(doc, [b.id]);
  assert.equal(M.findNode(doc, b.id), null);
});

test('copy and paste through the clipboard text', () => {
  const a = rect('a', 10, 10, 50, 50, { fills: [M.solid('#FF0000')] });
  const { doc, page, frame } = setup(a);
  const clip = E.copyLayers(doc, [a.id]);
  const text = typeof clip === 'string' ? clip : JSON.stringify(clip);
  assert.ok(text.includes(E.CLIP_MARK), 'marked as ours');
  const read = E.readClipboard(text);
  assert.ok(read, 'read back');
  const pasted = E.pasteLayers(doc, page.id, frame.id, read, { offset: 10 });
  assert.equal(frame.children.length, 2);
  const p = M.findNode(doc, pasted[0]?.id ?? pasted[0]);
  assert.equal(p.fills[0].color, '#FF0000');
  assert.notEqual(p.id, a.id);
  assert.equal(E.readClipboard('plain words'), null, 'other text is not a layer');
});

test('mask and flatten', () => {
  const shape = M.createNode('ELLIPSE', { name: 'mask', x: 0, y: 0, width: 50, height: 50 });
  const a = rect('photo', 0, 0, 80, 80);
  const { doc } = setup(shape, a);
  const group = E.maskLayers(doc, [shape.id, a.id]);
  const holder = M.findNode(doc, group?.id ?? group);
  assert.ok(holder, 'a group holds the mask');
  assert.ok(holder.children.some((n) => n.isMask), 'the bottom layer masks the rest');
  const b = rect('b', 0, 0, 10, 10);
  const c = rect('c', 5, 5, 10, 10);
  const s2 = setup(b, c);
  const flat = E.flatten(s2.doc, [b.id, c.id]);
  assert.equal(flat.length, 1, 'two layers become one vector');
  const vector = M.findNode(s2.doc, flat[0]);
  assert.equal(vector?.type, 'VECTOR');
  assert.deepEqual([vector.x, vector.y, vector.width, vector.height], [0, 0, 15, 15], 'covering both');
  assert.equal(s2.frame.children.length, 1);
});
