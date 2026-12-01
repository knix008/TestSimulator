// Ready-made shapes, arcs, tables and connectors (src/editor/shapes.js).
import { test, assert } from './harness.js';
import { SHAPES, SHAPE_IDS, shapePath, shapePreview, arcPath, tableParts, edgePoint, connectorPath } from '../../src/editor/shapes.js';
import { pathBounds, normalize } from '../../src/editor/pathdata.js';
import { SHAPE_KINDS } from '../../src/domain/settings.js';

test('shapes: all 18 draw a closed path that fills their box', () => {
  assert.equal(SHAPES.length, 18);
  assert.equal(new Set(SHAPE_IDS).size, 18);
  for (const id of SHAPE_IDS) {
    const d = shapePath(id, 10, 20, 200, 100);
    const b = pathBounds(d);
    assert.ok(b.x >= 9.9 && b.y >= 19.9 && b.x + b.width <= 210.1 && b.y + b.height <= 120.1, `${id} leaves its box: ${JSON.stringify(b)}`);
    assert.ok(b.width > 150 && b.height > 70, `${id} does not fill its box: ${JSON.stringify(b)}`);
    assert.ok(/Z/i.test(d) || id === 'cylinder', `${id} is not closed`);
    assert.match(shapePreview(id), /^<svg[^>]*><path d="M/);
  }
  assert.equal(shapePath('nope', 0, 0, 10, 10), shapePath('triangle', 0, 0, 10, 10));
});

test('arcs: pie, chord and arc start and end where the angles say', () => {
  const pie = normalize(arcPath(0, 0, 200, 100, 0, 90, 'pie'));
  assert.deepEqual([pie[0].x, pie[0].y], [100, 50]); // from the centre
  const arc = normalize(arcPath(0, 0, 200, 100, 0, 90, 'arc'));
  const end = arc[arc.length - 1];
  assert.deepEqual([arc[0].x, arc[0].y], [200, 50]);
  assert.ok(Math.abs(end.x - 100) < 0.01 && Math.abs(end.y - 100) < 0.01, `arc end ${JSON.stringify(end)}`);
  assert.match(arcPath(0, 0, 200, 100, 0, 90, 'chord'), /Z$/);
  assert.doesNotMatch(arcPath(0, 0, 200, 100, 0, 90, 'arc'), /Z/);
  // A whole turn is drawn as two half arcs.
  assert.equal((arcPath(0, 0, 100, 100, 0, 360, 'pie').match(/A/g) ?? []).length, 2);
});

test('tables: a frame and rows − 1 + columns − 1 lines', () => {
  const t = tableParts(0, 0, 300, 200, 4, 3);
  assert.deepEqual(t.frame, { x: '0', y: '0', width: '300', height: '200' });
  assert.equal((t.lines.match(/M/g) ?? []).length, 3 + 2);
  assert.equal(tableParts(0, 0, 10, 10, 1, 1).lines, '');
});

test('connectors: ends on the edges of the boxes, three styles', () => {
  const box = { x: 0, y: 0, width: 100, height: 50 };
  assert.deepEqual(edgePoint(box, { x: 300, y: 25 }), { x: 100, y: 25 });
  assert.deepEqual(edgePoint(box, { x: 50, y: -100 }), { x: 50, y: 0 });
  assert.equal(connectorPath({ x: 0, y: 0 }, { x: 100, y: 40 }), 'M0 0L100 40');
  assert.equal(connectorPath({ x: 0, y: 0 }, { x: 100, y: 40 }, 'elbow'), 'M0 0H50V40H100');
  assert.match(connectorPath({ x: 0, y: 0 }, { x: 100, y: 40 }, 'curve'), /^M0 0C50 0 50 40 100 40$/);
});

test('shapes: the settings know the same shapes as the Rust core', () => {
  assert.deepEqual(SHAPE_KINDS, SHAPE_IDS);
});
