// Which stroke of a drawing lies before which in a path traced picture, when all of it is brought to one depth.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addObject, createDocument, defaultCamera, defaultMaterial } from '../../src/core/doc.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';

test('Strokes that stand apart in depth hide each other in the order they were drawn, whatever that depth is', () => {
  for (const depths of [[-1, 1, 3, 0.5], [3, 1, -1, 2], [0.5, -1, 3, 1], [1, 3, 2, -1]]) {
    const doc = createDocument();
    doc.objects = [];
    const colors = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 1]];
    const materials = colors.map((fillColor, i) => { const m = { ...defaultMaterial(`M${i}`), gp: { showStroke: false, showFill: true, fillColor } }; doc.materials.push(m); return m.id; });
    const square = (at) => [[-1, at, -1], [1, at, -1], [1, at, 1], [-1, at, 1]];
    const strokes = depths.map((at, i) => ({ points: square(at), cyclic: true, width: 1, material: i }));
    addObject(doc, { type: 'GPENCIL', name: 'Drawing', data: { depthOrder: '2D', layers: [{ name: 'Layer', hide: false, color: [0, 0, 0], strokes }], activeLayer: 0 }, materials });
    const cam = addObject(doc, { type: 'CAMERA', name: 'Cam', data: defaultCamera(), location: [0, -10, 0], rotation: [90, 0, 0] });
    doc.activeCamera = cam.id;
    Object.assign(doc.render, { width: 16, height: 16, percent: 100 });
    const { data } = renderImage(buildRenderScene(doc), { samples: 4 });
    const i = (8 * 16 + 8) * 4;
    assert.deepEqual([...data.slice(i, i + 3)].map((x) => Math.round(x * 100) / 100), [1, 1, 1], depths.join());
  }
});
