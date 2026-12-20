// The lobes on top of the base surface (src/core/surface.js), checked where they can be reasoned about: in an even white world a
// surface that takes nothing shows white, and one that takes light shows its own colour.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addObject, createDocument, defaultCamera, defaultLight, defaultMaterial } from '../../src/core/doc.js';
import { cubeMesh, planeMesh, uvSphereMesh } from '../../src/core/mesh.js';
import { addLink, createNode, defaultShaderGraph, evalShader } from '../../src/core/nodes.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { mixExtras, sheenAlbedo, subsurfaceMedium } from '../../src/core/surface.js';

/** The mean colour of the middle of a picture of one object seen from above. */
function seen(material, { mesh = uvSphereMesh(48, 24, 1), world = [1, 1, 1], samples = 160, size = 12, lens = 120, lights = [], rotation = [0, 0, 0], part = 0.5, camera = [0, 0, 6], turn = [0, 0, 0] } = {}) {
  const doc = createDocument();
  const mat = { ...defaultMaterial(), specular: 0, roughness: 1, ...material };
  doc.materials = [mat];
  doc.world.color = world;
  doc.world.strength = 1;
  Object.assign(doc.render, { samples, bounces: 24, denoise: false, seed: 3 });
  addObject(doc, { type: 'MESH', name: 'Thing', data: mesh, materials: [mat.id], rotation });
  for (const l of lights) addObject(doc, { type: 'LIGHT', name: 'L', ...l, data: { ...defaultLight(l.kind), ...l.data } });
  const cam = addObject(doc, { type: 'CAMERA', name: 'C', location: camera, rotation: turn, data: { ...defaultCamera(), lens } });
  doc.activeCamera = cam.id;
  const img = renderImage(buildRenderScene(doc, { width: size, height: size }));
  const sum = [0, 0, 0];
  let n = 0;
  const [a, b] = [Math.floor(size * (0.5 - part / 2)), Math.ceil(size * (0.5 + part / 2))];
  for (let y = a; y < b; y++) for (let x = a; x < b; x++) { for (let k = 0; k < 3; k++) sum[k] += img.data[(y * size + x) * 4 + k]; n++; }
  return sum.map((v) => v / n);
}
const near = (a, b, eps, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not within ${eps} of ${b}`);

describe('surface lobes', () => {
  test('in an even white world nothing that takes no light stands out: coat, sheen, translucent, subsurface', () => {
    const white = { baseColor: [1, 1, 1] };
    for (const [name, extra, eps] of [['plain', {}, 0.03], ['coat', { coat: 1, coatRoughness: 0 }, 0.04], ['translucent sheet', { translucent: 1 }, 0.04], ['subsurface', { subsurface: 1, subsurfaceRadius: [1, 1, 1], subsurfaceScale: 0.1 }, 0.14]]) {
      const mesh = name === 'translucent sheet' ? planeMesh(4) : undefined;
      const c = seen({ ...white, ...extra }, mesh ? { mesh } : {});
      for (let k = 0; k < 3; k++) near(c[k], 1, eps, name);
    }
    // Sheen's answer to a full world is its own albedo plus what the base sends back of the rest: never more than white.
    const c = seen({ ...white, sheen: 1 }, { samples: 400 });
    near(c[0], 1, 0.06, 'sheen');
  });
  test('subsurface gives the base colour back: the medium is made from it', () => {
    const c = seen({ baseColor: [0.8, 0.4, 0.2], subsurface: 1, subsurfaceRadius: [1, 1, 1], subsurfaceScale: 0.01 }, { samples: 300 });
    // Light bent into the surface goes deeper than light let in evenly, for which the medium is made: a little less comes back (as in the reference renderer).
    near(c[0], 0.77, 0.03);
    near(c[1], 0.36, 0.03);
    near(c[2], 0.17, 0.03);
    const { alpha, sigma } = subsurfaceMedium([0.8, 0.4, 0.2], [1, 0.2, 0.1]);
    assert.ok(alpha[0] > alpha[1] && alpha[1] > alpha[2] && sigma[0] < sigma[1] && sigma[1] < sigma[2]);
  });
  test('subsurface lights the dark side of a thin slab, plain diffuse does not', () => {
    const slab = { mesh: (() => { const m = cubeMesh(2); m.verts = m.verts.map((v) => [v[0], v[1], v[2] * 0.02]); return m; })(), world: [0, 0, 0], samples: 400, lights: [{ kind: 'SUN', rotation: [180, 0, 0], data: { energy: 5 } }] };
    const plain = seen({ baseColor: [0.9, 0.9, 0.9] }, slab);
    const under = seen({ baseColor: [0.9, 0.9, 0.9], subsurface: 1, subsurfaceRadius: [1, 1, 1], subsurfaceScale: 1 }, slab);
    assert.ok(plain[0] < 1e-6, `plain ${plain[0]}`);
    assert.ok(under[0] > 0.05, `under ${under[0]}`);
  });
  test('translucent shows light from behind', () => {
    const behind = { mesh: planeMesh(4), world: [0, 0, 0], lights: [{ kind: 'SUN', rotation: [180, 0, 0], data: { energy: 2 } }] };
    assert.ok(seen({ baseColor: [0.8, 0.8, 0.8] }, behind)[0] < 1e-6);
    // A sun of strength 2 through a sheet of 0.8: 2 × 0.8 / π.
    near(seen({ baseColor: [0.8, 0.8, 0.8], translucent: 1 }, behind)[0], (2 * 0.8) / Math.PI, 0.01);
  });
  test('a coat mirrors over a black base by its own index of refraction', () => {
    // Straight on, glass of 1.5 sends back 4 %.
    near(seen({ baseColor: [0, 0, 0], coat: 1, coatRoughness: 0 }, { mesh: planeMesh(4), samples: 3000, size: 8 })[0], 0.04, 0.01);
    near(seen({ baseColor: [0, 0, 0] }, { mesh: planeMesh(4) })[0], 0, 1e-6);
  });
  test('sheen grows towards the edge of the view', () => {
    assert.ok(sheenAlbedo(0.1, 0.5) > 2 * sheenAlbedo(1, 0.5), `${sheenAlbedo(0.1, 0.5)} ${sheenAlbedo(1, 0.5)}`);
    for (const r of [0.1, 0.3, 0.5, 1]) for (const v of [0, 0.2, 0.6, 1]) assert.ok(sheenAlbedo(v, r) >= 0 && sheenAlbedo(v, r) <= 1);
  });
  test('an anisotropic highlight is longer one way, and turning it turns the highlight', () => {
    const shape = (extra) => {
      const spread = (camera, turn) => seen({ baseColor: [0.9, 0.9, 0.9], metallic: 1, roughness: 0.35, ...extra }, { mesh: planeMesh(8), world: [0, 0, 0], samples: 60, camera, turn, lights: [{ kind: 'SUN', rotation: [0, 0, 0], data: { energy: 3, radius: 0 } }], part: 0.2 })[0];
      // Looking down at the plane 25° off, along X and along Y.
      const a = (25 * Math.PI) / 180;
      return [spread([6 * Math.sin(a), 0, 6 * Math.cos(a)], [0, 25, 0]), spread([0, -6 * Math.sin(a), 6 * Math.cos(a)], [25, 0, 0])];
    };
    const [x0, y0] = shape({});
    near(x0 / y0, 1, 0.15, 'round');
    const [x1, y1] = shape({ anisotropic: 0.9 });
    const [x2, y2] = shape({ anisotropic: 0.9, anisotropicRotation: 0.25 });
    assert.ok(Math.max(x1 / y1, y1 / x1) > 1.5, `${x1} ${y1}`);
    assert.ok((x1 > y1) !== (x2 > y2), `${x1} ${y1} ${x2} ${y2}`);
  });
  test('the Principled node carries them, Mix Shader blends them, and a material keeps them when it gets nodes', () => {
    const mat = { ...defaultMaterial(), coat: 0.6, sheen: 0.3, subsurface: 0.2 };
    const graph = defaultShaderGraph(mat);
    const s = evalShader(graph, {});
    assert.equal(s.coat, 0.6);
    assert.equal(s.sheen, 0.3);
    assert.deepEqual(s.subsurfaceRadius, [1, 0.2, 0.1]);
    const sss = createNode('BSDF_SSS', 0, 300);
    const mix = createNode('MIX_SHADER', 400, 200, { Fac: 0.25 });
    graph.nodes.push(sss, mix);
    const [bsdf, out] = graph.nodes;
    graph.links = [];
    addLink(graph, bsdf.id, 'BSDF', mix.id, 'Shader 1');
    addLink(graph, sss.id, 'BSDF', mix.id, 'Shader 2');
    addLink(graph, mix.id, 'Shader', out.id, 'Surface');
    const m = evalShader(graph, {});
    near(m.coat, 0.45, 1e-9);
    near(m.subsurface, 0.2 * 0.75 + 0.25, 1e-9);
    assert.deepEqual(mixExtras({}, {}, 0.5), {});
  });
});
