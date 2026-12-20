// What the surface, texture, sky and volume modules answer, against numbers measured in the reference renderer or known exactly,
// and what a node tree does with muted nodes, reroutes and frames.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addLink, createNode, evalShader, liveGraph, mutedLinks } from '../../src/core/nodes.js';
import { curveValue } from '../../src/core/nodes-shade.js';
import { conductorF, dielectricF, f0Of, iorOf, meanF } from '../../src/core/microfacet.js';
import { lobeDraw, lobeValue, makeLobes } from '../../src/core/lobes.js';
import { checkerAt } from '../../src/core/noisetex.js';

const close = (a, b, e, message) => assert.ok(Math.abs(a - b) <= e, `${message ?? ''} ${a} vs ${b}`);
const seeded = (s = 1) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };

describe('mirrors and glass', () => {
  test('light straight on glass: four per cent comes back, all of it at the rim', () => {
    close(dielectricF(1, 1.5), 0.04, 1e-9);
    close(dielectricF(1e-6, 1.5), 1, 1e-4);
    close(iorOf(f0Of(1.7)), 1.7, 1e-9);
  });
  test('from inside, past the critical angle, nothing leaves', () => {
    const limit = Math.sqrt(1 - (1 / 1.5) ** 2);
    close(dielectricF(limit * 0.99, 1 / 1.5), 1, 1e-9);
    assert.ok(dielectricF(limit * 1.05, 1 / 1.5) < 1);
  });
  test('the mean over all directions is the integral', () => {
    let sum = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) { const c = (i + 0.5) / n; sum += dielectricF(c, 1.45) * 2 * c; }
    close(meanF(1.45), sum / n, 4e-3); // a fit, as the reference uses
  });
  test('a conductor without absorption is a dielectric', () => close(conductorF(1.5, 0, 1), 0.04, 1e-9));
});

describe('lobes', () => {
  const n = [0, 0, 1];
  const view = [Math.sin(0.6), 0, Math.cos(0.6)];
  const surface = (more) => ({ baseColor: [0.8, 0.8, 0.8], metallic: 0, roughness: 0.5, specular: 0.5, ior: 1.5, transmission: 0, alpha: 1, emission: [0, 0, 0], ...more });
  /** The share of light sent on, once by drawing ways and once by asking for the value of evenly spread ways. */
  const both = (surf) => {
    const set = makeLobes(surf, n, view, {});
    const random = seeded(7);
    let drawn = 0;
    let asked = 0;
    const count = 60000;
    for (let i = 0; i < count; i++) {
      const way = lobeDraw(set, random);
      if (way && way.d[2] > 0 && !way.below) drawn += way.weight[0];
      const z = random();
      const p = random() * 2 * Math.PI;
      const s = Math.sqrt(1 - z * z);
      const v = lobeValue(set, [s * Math.cos(p), s * Math.sin(p), z], {});
      asked += (v.diffuse[0] + v.spec[0]) * 2 * Math.PI;
    }
    return [drawn / count, asked / count];
  };
  for (const [name, more] of [['a plain surface', {}], ['rough metal', { metallic: 1 }], ['sheen', { sheen: 1, sheenRoughness: 0.5, sheenTint: [1, 1, 1] }], ['a coat', { coat: 1, coatRoughness: 0.4, coatIor: 1.5 }]]) {
    test(`${name}: what is drawn and what is asked agree, and no light is made`, () => {
      const [drawn, asked] = both(surface(more));
      close(drawn, asked, 0.03);
      assert.ok(drawn < 1.01 && drawn > 0.4, String(drawn));
    });
  }
  test('a white metal keeps all the light, rough or smooth', () => {
    for (const roughness of [0.2, 0.9]) close(both(surface({ baseColor: [1, 1, 1], metallic: 1, roughness }))[0], 1, 0.03);
  });
});

describe('curves and checks', () => {
  test('a curve passes through its points and never overshoots', () => {
    const p = [[0, 0], [0.3, 0.8], [0.6, 0.8], [1, 1]];
    for (const [x, y] of p) close(curveValue(p, x), y, 1e-12);
    for (let i = 0; i <= 50; i++) { const y = curveValue(p, i / 50); assert.ok(y >= -1e-9 && y <= 1 + 1e-9); }
    close(curveValue(p, 0.45), 0.8, 1e-9, 'flat between equal points');
  });
  test('checks change from one unit to the next', () => assert.notEqual(Boolean(checkerAt([0.5, 0.5, 0.5])), Boolean(checkerAt([1.5, 0.5, 0.5]))));
});

describe('muted nodes, reroutes and frames', () => {
  const tree = () => {
    const red = createNode('RGB', 0, 0, { color: [1, 0, 0] });
    const turn = createNode('INVERT', 0, 0);
    const dot = createNode('REROUTE', 0, 0, { type: 'COLOR' });
    const bsdf = createNode('BSDF_DIFFUSE', 0, 0);
    const out = createNode('OUTPUT_MATERIAL', 0, 0);
    const frame = createNode('FRAME', 0, 0);
    const g = { kind: 'SHADER', nodes: [frame, red, turn, dot, bsdf, out], links: [] };
    addLink(g, red.id, 'Color', turn.id, 'Color');
    addLink(g, turn.id, 'Color', dot.id, 'Input');
    addLink(g, dot.id, 'Output', bsdf.id, 'Color');
    addLink(g, bsdf.id, 'BSDF', out.id, 'Surface');
    return { g, turn, red };
  };
  test('a reroute hands on what comes in', () => assert.deepEqual(evalShader(tree().g, {}).baseColor, [0, 1, 1]));
  test('a muted node hands on its input of the same kind', () => {
    const { g, turn } = tree();
    turn.muted = true;
    assert.deepEqual(mutedLinks(g, turn).map(([o, i]) => [o.name, i.name]), [['Color', 'Color']]);
    assert.deepEqual(evalShader(g, {}).baseColor, [1, 0, 0]);
  });
  test('the tree for other code has none of them and means the same', () => {
    for (const cut of [false, true]) {
      const { g, turn } = tree();
      turn.muted = true;
      if (cut) { g.links = g.links.filter((l) => l.to !== turn.id); turn.values.Color = [0.1, 0.2, 0.3]; }
      const flat = liveGraph(g);
      assert.ok(flat.nodes.every((n) => !n.muted && n.type !== 'REROUTE' && n.type !== 'FRAME'));
      assert.deepEqual(evalShader(flat, {}).baseColor, evalShader(g, {}).baseColor);
    }
  });
  test('a tree without them is handed back as it is', () => { const g = { nodes: [createNode('RGB')], links: [] }; assert.equal(liveGraph(g), g); });
});
