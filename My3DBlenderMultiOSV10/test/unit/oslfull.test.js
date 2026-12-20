// The script language in full: types, functions, closures, what it asks of the renderer. Numbers marked "reference" were read from the reference renderer.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { compileOSL } from '../../src/core/osl.js';
import { closureShader, scriptNames, scriptPasses, scriptProblem } from '../../src/core/oslnode.js';
import { NODE_TYPES, addLink, createNode, evalShader, evalVolume, nodeSockets } from '../../src/core/nodes.js';
import { gaborNoise, simplexNoise } from '../../src/core/noiseosl.js';
import { makeLobes, lobeDraw, lobeValue } from '../../src/core/lobes.js';
import { buildRenderScene, renderImage } from '../../src/core/pathtracer.js';
import { createDocument, addObject, defaultMaterial, defaultCamera } from '../../src/core/doc.js';
import { uvSphereMesh } from '../../src/core/mesh.js';

const near = (a, b, e = 1e-5) => [].concat(a).forEach((x, i) => assert.ok(Math.abs(x - [].concat(b)[i]) <= e, `${a} is not ${b}`));
const ask = (body, { pars = '', before = '', values = {}, globals = {}, more = {}, type = 'color' } = {}) => compileOSL(`${before} shader T(${pars ? `${pars}, ` : ''}output ${type} o = 0) { ${body} }`).run(values, globals, more).o;
const node = (source, values = {}) => createNode('SCRIPT_OSL', 0, 0, { source, ...values });
const material = (script, out, where = 'Surface') => { const o = createNode('OUTPUT_MATERIAL', 300, 0); return addLink({ kind: 'SHADER', nodes: [script, o], links: [] }, script.id, out, o.id, where); };
const point = { position: [0.2, 0.3, 0.4], normal: [0, 0, 1], view: [0, 0, 1], uv: [0.25, 0.75] };
const seeded = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const emptyBsdf = () => NODE_TYPES.TRANSPARENT.run(() => [1, 1, 1], {}, {}).BSDF;

describe('script language', () => {
  test('structs, arrays and functions that write back', () => {
    near(ask('Q q[2]; q[1].a = 0.3; q[1].b = color(1, 2, 3); Q z = q[1]; z.a += 0.2; float w[3] = {1, 2, 4}; int n = 0; twice(w, n); o = z.b + color(q[1].a, z.a, w[2] + n);', { before: 'struct Q { float a; color b; }; void twice(output float v[3], output int n) { for (int i = 0; i < arraylength(v); i++) { v[i] *= 2; n++; } }' }), [1.3, 2.5, 14]);
  });
  test('whole numbers divide, shift and mask as whole numbers', () => {
    near(ask('int i = 7; o = color(i / 2, i % 4, (i & 3) | (1 << 3));'), [3, 3, 11]);
  });
  test('loops end with break and continue; do runs once at least', () => {
    near(ask('int i = 0; float s = 0; do { i++; if (i == 2) continue; if (i > 4) break; s += i; } while (1); o = s;'), [8, 8, 8]);
  });
  test('names set by the preprocessor, with and without arguments', () => {
    near(ask('o = TWICE(K);', { before: '#define K 3\n#define TWICE(x) ((x) * 2)\n#if K > 2\n#define YES 1\n#endif\n' }), [6, 6, 6]);
  });
  test('matrices turn points, vectors and normals', () => {
    near(ask('matrix m = matrix(2,0,0,0, 0,4,0,0, 0,0,1,0, 1,2,3,1); point p = transform(m, point(1,1,1)); vector w = transform(m, vector(1,1,1)); normal k = transform(m, normal(1,1,1)); o = color(p[0] + w[1], k[1], determinant(m));'), [7, 0.25, 8]);
  });
  test('text is cut, joined, searched and printed', () => {
    const said = [];
    near(ask('string q[3]; int k = split("a,bc,def", q, ","); printf("%d %s\\n", k, q[1]); o = color(strlen(concat(q[2], format("%03d", k))), regex_search("abc", "b+"), stof("0.25") + startswith("abc", "ab"));', { more: { host: { print: (s) => said.push(s) } } }), [6, 1, 1.25]);
    assert.equal(said[0].trim(), '3 bc');
  });
  test('derivatives come from the points beside', () => {
    const at = (x, y) => ({ values: {}, globals: { P: [x, y, 0] } });
    near(ask('float f = P[0] * P[0]; o = color(Dx(f), Dy(f), filterwidth(P[1]));', { globals: { P: [3, 1, 0] }, more: { step: 0.001, shifted: (axis) => (axis === 'x' ? at(3.001, 1) : at(3, 1.001)) } }), [6, 0, 1], 0.01);
  });
  test('splines in every basis, and back again', () => {
    near(ask('float k[6] = {0, 0, 0.2, 0.7, 1, 1}; o = color(spline("linear", 0.5, k), splineinverse("linear", spline("linear", 0.4, k), k), spline("constant", 0.5, k));'), [0.45, 0.4, 0.2]);
  });
  test('simplex and Gabor noise repeat, stay in range, and differ by seed', () => {
    const all = Array.from({ length: 400 }, (_, i) => [i * 0.37, i * 0.21, i * 0.13]);
    for (const f of [(p, s) => simplexNoise(p, s), (p, s) => gaborNoise(p, { seed: s })]) {
      const v = all.map((p) => f(p, 0));
      assert.deepEqual(v, all.map((p) => f(p, 0)));
      assert.ok(Math.max(...v.map(Math.abs)) <= 1.3 && Math.max(...v) > 0.3 && Math.min(...v) < -0.3);
      assert.notDeepEqual(v, all.map((p) => f(p, 1)));
    }
    near(gaborNoise([0.3, 0.4, 0.5], { period: [2, 2, 2] }), gaborNoise([0.3, 0.4, 0.5], { period: [2, 2, 2] }));
  });
  test('colours go through hsv, hsl, YIQ, XYZ and back', () => {
    for (const space of ['hsv', 'hsl', 'YIQ', 'XYZ', 'xyY']) near(ask(`o = transformc("${space}", "rgb", transformc("${space}", color(0.3, 0.6, 0.2)));`), [0.3, 0.6, 0.2], 1e-3);
  });
});

describe('script node', () => {
  test('every kind of parameter is a socket', () => {
    const s = nodeSockets(node('shader T(float a = 1, int b = 2, color c = 0, vector v = 0, string s = "x", normal n = N, closure color k = 0, output closure color o = 0, output string t = "") { o = k; t = s; }'));
    assert.deepEqual(s.inputs.map((x) => x.type), ['VALUE', 'VALUE', 'COLOR', 'VECTOR', 'STRING', 'VECTOR', 'SHADER']);
    assert.equal(s.inputs[5].def, null, 'the normal is the point\'s own');
    assert.deepEqual(s.outputs.map((x) => x.type), ['SHADER', 'STRING']);
  });
  test('it knows the object, the path, the spaces, and what is linked', () => {
    const src = 'shader T(float a = 0, output color o = 0, output color e = 0) { float r; int ok = getattribute("object:random", r); point p = transform("object", P); o = color(r * ok, p[0], isconnected(a)); e = color(raytype("camera"), I[2], u); }';
    const n = node(src);
    const ctx = { ...point, object: { random: 0.7, matrix: [1, 0, 0, 5, 0, 1, 0, 0, 0, 0, 1, 0], inverse: [1, 0, 0, -5, 0, 1, 0, 0, 0, 0, 1, 0] } };
    const glow = createNode('EMISSION', 0, 0);
    const g = material(glow, 'Emission');
    g.nodes.push(n);
    addLink(g, n.id, 'o', glow.id, 'Color');
    near(evalShader(g, ctx).emission, [0.7, -4.8, 0]);
    g.links = g.links.filter((l) => l.out !== 'o');
    addLink(g, n.id, 'e', glow.id, 'Color');
    near(evalShader(g, ctx).emission, [1, 1, 0.25]);
  });
  test('a picture is read by its name, from the top row', () => {
    const images = { i1: { name: 'two.png', width: 1, height: 2, rgba: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) } };
    const g = material(node('shader T(string f = "two.png", output closure color o = 0) { o = (color)texture(f, 0.5, 0.25, "interp", "closest") * emission(); }'), 'o');
    near(evalShader(g, { ...point, images }).emission, [1, 0, 0]);
  });
  test('clear and glowing at once gives all of its glow', () => {
    const s = evalShader(material(node('shader T(output closure color o = 0) { o = transparent() + color(0.6, 0.2, 0.1) * emission(); }'), 'o'), { ...point, random: seeded() });
    assert.equal(s.alpha, 0);
    assert.equal(s.glowing, true);
    near(s.emission, [0.6, 0.2, 0.1]);
  });
  test('of several closures one is followed, and on average they add up', () => {
    const g = material(node('shader T(output closure color o = 0) { o = color(0.6, 0.2, 0.1) * diffuse(N) + color(0.1, 0.1, 0.4) * translucent(N); }'), 'o');
    const random = seeded(7);
    const sum = [0, 0, 0];
    for (let i = 0; i < 20000; i++) { const s = evalShader(g, { ...point, random }); s.filter.forEach((x, k) => { sum[k] += x / 20000; }); }
    near(sum, [0.7, 0.3, 0.5], 0.02);
  });
  test('a closure comes in through a socket and goes out dimmed', () => {
    const n = node('shader T(closure color k = 0, output closure color o = 0) { o = 0.5 * k; }');
    const glow = createNode('EMISSION', 0, 0, { Color: [1, 0.5, 0.2], Strength: 2 });
    const g = material(n, 'o');
    g.nodes.push(glow);
    addLink(g, glow.id, 'Emission', n.id, 'k');
    near(evalShader(g, point).emission, [1, 0.5, 0.2]);
  });
  test('what a layer keeps does not reach the one below', () => {
    const one = (expr) => { const list = compileOSL(`shader T(output closure color o = 0) { o = ${expr}; }`).run({}, { N: [0, 0, 1] }).o; return closureShader(list, { ...point, random: () => 0.999999 }, { types: NODE_TYPES, emptyBsdf }); };
    const all = one('layer(color(0.5) * reflection(N), diffuse(N))').filter[0];
    assert.ok(all > 0.9 && all < 1.1, `half goes to each: ${all}`);
  });
  test('fog from closures: what scatters and what is taken', () => {
    const m = evalVolume(material(node('shader T(output closure color o = 0) { o = color(1.5, 0.8, 0.4) * henyey_greenstein(0.4) + color(0.1, 0.6, 1) * absorption(); }'), 'o', 'Volume'), point);
    near(m.scatter, [1.5, 0.8, 0.4]);
    near(m.total, [1.6, 1.4, 1.4]);
    near(m.anisotropy, 0.4);
  });
  test('a ramp by the angle of light, drawn and asked, agree', () => {
    for (const ramp of [{ colors: [[0.1, 0, 0.4], [1, 0.9, 0.8]] }, { colors: [[0.1, 0, 0.4], [1, 0.9, 0.8]], power: 12 }]) {
      const set = makeLobes({ ...emptyBsdf(), baseColor: [1, 1, 1], alpha: 1, ramp }, [0, 0, 1], [0.6, 0, 0.8]);
      const random = seeded(3);
      let [drawn, asked] = [0, 0];
      const N = 60000;
      for (let i = 0; i < N; i++) {
        drawn += (lobeDraw(set, random)?.weight[0] ?? 0) / N;
        const z = random(); const a = 2 * Math.PI * random(); const r = Math.sqrt(1 - z * z);
        const v = lobeValue(set, [r * Math.cos(a), r * Math.sin(a), z]);
        asked += ((v.diffuse[0] + v.spec[0]) * 2 * Math.PI) / N;
      }
      assert.ok(Math.abs(drawn - asked) / asked < 0.03, `${drawn} against ${asked}`);
    }
  });
  test('a script that fails while running gives nothing and says why', () => {
    const n = node('shader T(output color o = 0) { while (1) o = 1; }');
    assert.equal(scriptProblem(n), null);
    const glow = createNode('EMISSION', 0, 0);
    const g = material(glow, 'Emission');
    g.nodes.push(n);
    addLink(g, n.id, 'o', glow.id, 'Color');
    evalShader(g, point);
    assert.match(scriptProblem(n), /too long/);
  });
  test('what it needs of the scene is found before rendering', () => {
    const n = node('shader T(string layer = "Col", output closure color o = 0) { color c; getattribute(layer, c); getattribute("geom:generated", c); o = c * transparent(); }', { layer: 'Paint' });
    assert.deepEqual(new Set(scriptNames(n)), new Set(['Col', 'Paint', '#generated']));
    assert.equal(scriptPasses(n), true);
    assert.equal(scriptPasses(node('shader T(output closure color o = 0) { o = diffuse(N); }')), false);
  });
  test('rendered: a ball in two closures is as bright as the reference', () => {
    const doc = createDocument();
    doc.objects = [];
    const m = { ...defaultMaterial(), useNodes: true, nodes: material(node('shader T(output closure color o = 0) { o = color(0.2, 0.6, 0.4) * transparent() + color(0.3, 0.1, 0) * diffuse(N); }'), 'o') };
    doc.materials = [m];
    const ball = addObject(doc, { type: 'MESH', name: 'Ball', data: uvSphereMesh(24, 12, 1) });
    ball.materials = [m.id];
    const cam = addObject(doc, { type: 'CAMERA', data: defaultCamera(), location: [0, 0, 5] });
    doc.activeCamera = cam.id;
    Object.assign(doc.world, { useNodes: false, color: [0.5, 0.5, 0.5], strength: 1 });
    Object.assign(doc.render, { samples: 128, bounces: 6 });
    const scene = buildRenderScene(doc, { width: 8, height: 8 });
    scene.images = {};
    const img = renderImage(scene).data;
    const mid = [0, 1, 2].map((k) => (img[(4 * 8 + 4) * 4 + k] + img[(3 * 8 + 3) * 4 + k]) / 2);
    // In front: 0.5·(0.3, 0.1, 0) spread and the clear share twice through, with the far wall's own spread light in between.
    near(mid, [0.5 * (0.3 + 0.2 * (0.3 + 0.2)), 0.5 * (0.1 + 0.6 * (0.1 + 0.6)), 0.5 * 0.4 * 0.4], 0.06);
  });
});
