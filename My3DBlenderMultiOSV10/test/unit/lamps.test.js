// Lamps with a size and a shape, against what another renderer gives on a white floor: four squares of 0.5 m, with direct light only.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { exportDAEScene, importDAEScene } from '../../src/core/daescene.js';
import { addObject, createDocument, defaultLight } from '../../src/core/doc.js';
import { lampHit, sampleLamp } from '../../src/core/lamps.js';
import { buildRenderScene } from '../../src/core/pathtracer.js';
import { exportUSDScene, importUSDScene } from '../../src/core/usdscene.js';

const SQUARES = [[0, 0], [-2, 0.5], [1, -2.5], [2, 2]];
// kind, place, turn in radians, energy, then radius and softness, spot and blend, or shape, sides and spread; and what the other gives.
const LAMPS = {
  'a soft point lamp': { kind: 'POINT', at: [1, 0, 1.5], radius: 1, soft: true, want: [0.5724, 0.1039, 0.1681, 0.1298] },
  'a ball': { kind: 'POINT', at: [1, 0, 1.5], radius: 1, want: [0.7709, 0.1146, 0.1906, 0.1446] },
  'a wide spot': { kind: 'SPOT', turn: [0.4, 0, 0], radius: 0.6, soft: true, spot: 0.6, blend: 0.4, want: [0.4885, 0.0255, 0, 0.0001] },
  'a wide sun': { kind: 'SUN', turn: [0.9, 0, 0], energy: 3, radius: 0.5, want: [0.5941, 0.5931, 0.5939, 0.5937] },
  'a square': { kind: 'AREA', turn: [0.5, 0.2, 0], size: 3, want: [1.3882, 0.7262, 0.1214, 0.2854] },
  'a rectangle': { kind: 'AREA', turn: [0, 0, 0.4], shape: 'RECTANGLE', size: 3, sizeY: 0.5, want: [1.8092, 0.7164, 0.3228, 0.2655] },
  'a disk': { kind: 'AREA', shape: 'DISK', size: 2, want: [1.9246, 0.7326, 0.39, 0.2212] },
  'an ellipse': { kind: 'AREA', turn: [0.3, 0, 0.4], shape: 'ELLIPSE', size: 3, sizeY: 1, want: [1.8436, 0.8217, 0.1983, 0.2808] },
  'a square that lets light out within 45 degrees': { kind: 'AREA', size: 1, spread: Math.PI / 8, want: [17.627, 0, 0, 0] },
  'an ellipse that lets light out within 90 degrees': { kind: 'AREA', turn: [0.3, 0.1, 0], shape: 'ELLIPSE', size: 2, sizeY: 1, spread: Math.PI / 4, want: [6.2309, 1.5931, 0, 0.0137] },
};
function lampOf({ at = [0, 0, 2], turn = [0, 0, 0], ...more }) {
  const m = new Matrix4().makeRotationZ(turn[2]).multiply(new Matrix4().makeRotationY(turn[1])).multiply(new Matrix4().makeRotationX(turn[0]));
  const to = (x, y, z) => new Vector3(x, y, z).applyMatrix4(m).toArray();
  return { color: [1, 1, 1], energy: 100, radius: 0, spot: 0.5, blend: 0.15, shape: 'SQUARE', spread: Math.PI / 2, ...more, position: at, direction: to(0, 0, -1), u: to(1, 0, 0), v: to(0, 1, 0) };
}
const dice = () => { let s = 7; return () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };

describe('lamps: shapes and sizes', () => {
  for (const [name, { want, ...lamp }] of Object.entries(LAMPS)) {
    test(`${name} lights a floor as the reference does, drawn from and met by rays`, () => {
      const light = lampOf(lamp);
      const random = dice();
      const n = 40000;
      SQUARES.forEach(([x, y], k) => {
        let [drawn, met] = [0, 0];
        for (let i = 0; i < n; i++) {
          const pos = [x + random() / 2, y + random() / 2, 0];
          const s = sampleLamp(light, pos, random);
          if (s && s.toLight[2] > 0) drawn += (s.radiance[0] * s.toLight[2]) / (s.pdf || 1) / Math.PI / n;
          const z = Math.sqrt(1 - random());
          const a = 2 * Math.PI * random();
          const r = Math.sqrt(1 - z * z);
          const hit = lampHit(light, pos, [r * Math.cos(a), r * Math.sin(a), z]);
          if (hit) met += hit.radiance[0] / n;
        }
        assert.ok(Math.abs(drawn - want[k]) < 0.02 * want[k] + 0.002, `drawn at ${k}: ${drawn}, ${want[k]}`);
        assert.ok(Math.abs(met - want[k]) < 0.12 * want[k] + 0.02, `met at ${k}: ${met}, ${want[k]}`);
      });
    });
  }
  test('both ways tell the same chance', () => {
    const random = dice();
    for (const { want, ...lamp } of Object.values(LAMPS)) {
      const light = lampOf(lamp);
      const pos = [0.4, -0.3, 0];
      const s = sampleLamp(light, pos, random);
      const hit = lampHit(light, pos, s.toLight);
      if (!hit) { assert.equal(Math.max(...s.radiance), 0); continue; }
      assert.ok(Math.abs(hit.pdf / s.pdf - 1) < 1e-3 && Math.abs(hit.t - s.dist) < 1e-3 * s.dist, `${light.kind}: ${hit.pdf}, ${s.pdf}`);
    }
  });
  test('a lamp of an older document is a square that spreads all around, or a ball', () => {
    const doc = createDocument();
    addObject(doc, { type: 'LIGHT', name: 'Old', data: { kind: 'AREA', color: [1, 1, 1], energy: 5, radius: 0, spotSize: 45, spotBlend: 0.15, size: 2 } });
    const light = buildRenderScene(doc).lights.at(-1);
    assert.deepEqual([light.shape, light.size, light.sizeY, light.spread, light.soft], ['SQUARE', 2, 2, Math.PI / 2, false]);
  });
  test('the shape of an area light goes through Collada and USD', () => {
    const doc = createDocument();
    doc.objects.length = 0;
    addObject(doc, { type: 'LIGHT', name: 'R', data: { ...defaultLight('AREA'), shape: 'RECTANGLE', size: 2, sizeY: 0.5 } });
    addObject(doc, { type: 'LIGHT', name: 'D', data: { ...defaultLight('AREA'), shape: 'DISK', size: 3 } });
    const shapes = (d) => d.objects.filter((o) => o.type === 'LIGHT').map(({ data: l }) => [l.shape, l.size, l.shape === 'RECTANGLE' ? l.sizeY : null].join()).sort();
    const back = createDocument(); back.objects.length = 0;
    const dae = exportDAEScene(doc);
    importDAEScene(back, dae.text ?? dae);
    assert.deepEqual(shapes(back), ['DISK,3,', 'RECTANGLE,2,0.5']);
    const usd = createDocument(); usd.objects.length = 0;
    const out = exportUSDScene(doc);
    importUSDScene(usd, new TextEncoder().encode(out));
    assert.deepEqual(shapes(usd), ['DISK,3,', 'RECTANGLE,2,0.5']);
  });
});
