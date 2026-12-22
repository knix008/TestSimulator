// Opening .blend files: what Blender wrote is compared with what it says of it (blendimport.data.js), and what no present Blender writes any more is put
// together here, struct by struct. Nothing here needs Blender.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { listOf, openBlend, record } from '../../src/core/blendfile.js';
import { BLEND_NODES } from '../../src/core/blendnodetable.js';
import { nodeLists, nodeTypeFor } from '../../src/core/blendnodes.js';
import { clipEars, importBlendScene } from '../../src/core/blendscene.js';
import { addObject, createDocument, deserialize, evaluatedMesh, getObject, serialize, worldMatrix } from '../../src/core/doc.js';
import { localStrands } from '../../src/core/hairedit.js';
import { createMesh } from '../../src/core/mesh.js';
import { latticeDeform } from '../../src/core/modifiers.js';
import { NODE_TYPES, createNode, evalCompositor, evalShader } from '../../src/core/nodes.js';
import { SEQUENCE_MODES } from '../../src/core/volumeobj.js';
import * as data from './blendimport.data.js';

const near = (a, b, eps = 1e-4, what = '') => {
  if (Array.isArray(a) || Array.isArray(b)) { assert.equal(a.length, b.length, what); a.forEach((x, i) => near(x, b[i], eps, `${what}[${i}]`)); return; }
  assert.ok(Math.abs(a - b) <= eps, `${what} ${a} is not near ${b} (±${eps})`);
};
const opened = new Map();
/** One of the scenes as a document, with its objects by name. */
const open = (name) => {
  if (!opened.has(name)) {
    const doc = createDocument();
    const made = importBlendScene(doc, gunzipSync(Buffer.from(data[name].file, 'base64')));
    opened.set(name, { doc, left: made.left, blender: data[name].blender, of: Object.fromEntries(made.map((o) => [o.name, o])) });
  }
  return opened.get(name);
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
/** Counts, area, box, mean and how far the faces look outwards: the numbers kept from Blender. */
function measure({ verts, faces }) {
  const parts = faces.map((f) => {
    const a = f.reduce((s, v, i) => { const c = cross(verts[v], verts[f[(i + 1) % f.length]]); return s.map((x, k) => x + c[k] / 2); }, [0, 0, 0]);
    return { a, size: Math.hypot(...a), c: [0, 1, 2].map((k) => f.reduce((s, v) => s + verts[v][k], 0) / f.length) };
  });
  const area = parts.reduce((s, p) => s + p.size, 0);
  const middle = [0, 1, 2].map((k) => parts.reduce((s, p) => s + p.c[k] * p.size, 0) / Math.max(1e-9, area));
  const each = (fn) => [0, 1, 2].map((k) => fn(verts.map((v) => v[k])));
  return { v: verts.length, f: faces.length, area, lo: each((x) => Math.min(...x)), hi: each((x) => Math.max(...x)), mean: each((x) => x.reduce((s, y) => s + y, 0) / x.length), out: parts.reduce((s, p) => s + dot(p.a, sub(p.c, middle)), 0) };
}
/** An object, evaluated here, against the same object evaluated by Blender. */
const sameAsBlender = (scene, name, eps = 2e-4) => {
  const { doc, of, blender } = open(scene);
  const [got, want] = [measure(evaluatedMesh(doc, of[name], { frame: 1 })), blender[name]];
  assert.deepEqual([got.v, got.f], [want.v, want.f], `${name}: counts`);
  for (const k of ['area', 'lo', 'hi', 'mean', 'out']) near(got[k], want[k], eps * (k === 'area' || k === 'out' ? Math.max(1, want.area) : 1), `${name} ${k}`);
};
const only = (graph, type) => { const found = graph.nodes.filter((n) => n.type === type); assert.equal(found.length, 1, `one ${type}`); return found[0]; };
const feeds = (graph, to, socket) => { const l = graph.links.find((x) => x.to === to.id && x.in === socket); return l ? [graph.nodes.find((n) => n.id === l.from), l.out] : null; };

describe('.blend: node trees', () => {
  const material = () => open('look').doc.materials.find((m) => m.name === 'Deep');

  test('a shader tree comes with its nodes, settings, values and wires', () => {
    const g = material().nodes;
    const bsdf = only(g, 'BSDF_PRINCIPLED');
    assert.deepEqual(feeds(g, bsdf, 'Emission'), [only(g, 'COLOR_RAMP'), 'Color']);
    assert.equal(feeds(g, only(g, 'COLOR_RAMP'), 'Fac')[0], only(g, 'TEX_NOISE'));
    assert.equal(only(g, 'TEX_NOISE').values.Scale, 7);
    const math = only(g, 'MATH').values;
    assert.deepEqual([math.operation, math.A, math.B, math.C], ['MULTIPLY_ADD', 2, 0.3, 0.1]);
    assert.deepEqual(open('look').left, []);
  });

  test('a node group comes as a group: its sockets, defaults, limits, inner tree and the values of its user', () => {
    const { doc } = open('look');
    const group = only(material().nodes, 'GROUP');
    assert.equal(group.values.Amount, 1.5);
    assert.deepEqual(group.group.inputs, [{ name: 'Color', type: 'COLOR', def: [0, 0, 0] }, { name: 'Amount', type: 'VALUE', def: 0.4, min: 0, max: 2 }]);
    const mix = only(group.group.graph, 'MIX');
    assert.deepEqual([mix.values.data_type, mix.values.blend_type, mix.values.B], ['RGBA', 'MULTIPLY', [0.2, 0.5, 0.8]]);
    assert.equal(feeds(group.group.graph, mix, 'Factor')[0].type, 'NG_INPUT');
    assert.deepEqual(doc.nodeGroups.map((x) => x.name), ['Tint']);
    // White multiplied by (.2 .5 .8), its factor of 1.5 held at 1.
    const glow = { kind: 'SHADER', nodes: [{ ...structuredClone(group), values: { Amount: 1.5, Color: [1, 1, 1] } }, { id: 'e', type: 'EMISSION', values: { Strength: 1 } }, { id: 'o', type: 'OUTPUT_MATERIAL', values: {} }], links: [{ from: group.id, out: 'Color', to: 'e', in: 'Color' }, { from: 'e', out: 'Emission', to: 'o', in: 'Surface' }] };
    near(evalShader(glow, { position: [0, 0, 0], normal: [0, 0, 1], uv: [0, 0] }).emission, [0.2, 0.5, 0.8], 1e-6);
  });

  test('muted nodes, labels, folded nodes, frames and reroutes are kept; a muted wire and a reroute that nothing feeds carry nothing', () => {
    const g = material().nodes;
    const off = only(g, 'INVERT');
    assert.deepEqual([off.muted, off.collapsed, off.label], [true, true, 'Off']);
    const frame = only(g, 'FRAME');
    assert.deepEqual([frame.label, frame.values.color], ['Group A', [0.5, 0.25, 0.125]]);
    assert.equal(only(g, 'GROUP').frame, frame.id);
    assert.equal(feeds(g, off, 'Color')[0].type, 'REROUTE');
    const bsdf = only(g, 'BSDF_PRINCIPLED');
    assert.equal(feeds(g, bsdf, 'Metallic'), null);
    assert.equal(feeds(g, bsdf, 'Roughness'), null);
    assert.deepEqual([bsdf.values.Metallic, bsdf.values.Roughness], [0, 0.77]);
  });

  test('colour ramps keep their stops and interpolation, curves their points', () => {
    const g = material().nodes;
    const ramp = only(g, 'COLOR_RAMP').values;
    assert.equal(ramp.interpolation, 'EASE');
    assert.deepEqual(ramp.stops.map((s) => [s.pos, ...s.color]), [[0, 0, 0, 0], [0.3, 1, 0.5, 0], [1, 1, 1, 1]]);
    const { curves } = only(g, 'RGB_CURVES').values;
    assert.deepEqual([curves.C, curves.R], [[[0, 0.1], [0.5, 0.8], [1, 1]], [[0, 0], [1, 1]]]);
  });

  test('a packed picture comes along and its node shows it', () => {
    const { doc } = open('look');
    const image = only(material().nodes, 'TEX_IMAGE').values;
    assert.equal(image.interpolation, 'Closest');
    const there = doc.images.find((x) => x.id === image.image);
    assert.equal(there.name, 'Dots');
    const bytes = Buffer.from(there.dataUrl.split(',')[1], 'base64');
    assert.deepEqual([bytes.subarray(1, 4).toString(), bytes.readUInt32BE(16), bytes.readUInt32BE(20)], ['PNG', 4, 4]);
  });

  test('a plain material still gives its colour and metal as before', () => {
    const { doc, of } = open('look');
    assert.deepEqual(of.Ob.materials.map((id) => doc.materials.find((m) => m.id === id).name), ['Deep', 'Plain']);
    const plain = doc.materials.find((m) => m.name === 'Plain');
    assert.deepEqual([plain.baseColor, plain.metallic, plain.roughness], [[0.1, 0.2, 0.3], 0.4, 0.5]);
  });

  test('the world has its sky, a light its falloff tree, and a light with one plain emission becomes a plain light', () => {
    const { doc, of } = open('look');
    const sky = only(doc.world.nodes, 'TEX_SKY');
    assert.deepEqual([sky.values.sky_type, sky.values.turbidity], ['PREETHAM', 4]);
    assert.equal(feeds(doc.world.nodes, only(doc.world.nodes, 'BACKGROUND'), 'Color')[0], sky);
    const warm = of.Warm.data;
    assert.equal(warm.useNodes, true);
    assert.deepEqual([only(warm.nodes, 'LIGHT_FALLOFF').values.Strength, feeds(warm.nodes, only(warm.nodes, 'EMISSION'), 'Strength')[1]], [5, 'Linear']);
    assert.deepEqual([of.Sun.data.color, of.Sun.data.energy, of.Sun.data.radius, of.Sun.data.nodes], [[1, 0.5, 0.25], 6, 0.1, undefined]);
  });

  test('the compositor comes with its nodes: a flip from two switches, a crop in pixels', () => {
    const { doc } = open('look');
    const g = doc.compositor;
    assert.equal(doc.compositorEnabled, true);
    assert.deepEqual(['Flip X', 'Flip Y'].map((k) => only(g, 'CMP_FLIP').values[k]), [0, 1]);
    const crop = only(g, 'CMP_CROP');
    near(['X', 'Y', 'Width', 'Height'].map((k) => crop.values[k]), [100, 50, 500, 200], 1e-3);
    assert.equal(feeds(g, only(g, 'CMP_OUTPUT'), 'Image')[0], crop);
  });

  test('every Blender shader node has a node here, and every node that names a Blender one is found by it', () => {
    const shader = Object.keys(BLEND_NODES).filter((id) => id.startsWith('ShaderNode') && !/Group$/.test(id));
    assert.ok(shader.length > 80);
    assert.deepEqual(shader.filter((id) => !['SHADER', 'WORLD', 'LIGHT', 'LINESTYLE'].some((kind) => nodeTypeFor(id, kind))), []);
    for (const [type, spec] of Object.entries(NODE_TYPES)) for (const bl of [spec.bl ?? []].flat()) assert.ok(spec.kinds.some((k) => nodeTypeFor(bl, k)), `${type}: ${bl}`);
    assert.equal(nodeTypeFor('CompositorNodeBlur', 'COMPOSITOR'), 'CMP_BLUR');
    assert.equal(nodeTypeFor('NoSuchNode', 'SHADER'), null);
  });

  test('a colour wired or typed into a picture socket is a picture of that colour, and a picture given for a factor works pixel by pixel', () => {
    const picture = { width: 2, height: 1, data: new Float32Array([0.1, 0.2, 0.3, 1, 0.4, 0.5, 0.6, 1]) };
    const [layers, mix, out, red, apart, twice] = [['CMP_RENDER_LAYERS'], ['CMP_MIX', { Fac: 0.5, B: [1, 0, 0] }], ['CMP_OUTPUT'], ['RGB', { color: [1, 0, 0] }], ['CMP_SEPARATE'], ['MATH', { operation: 'MULTIPLY', B: 2 }]].map(([type, values]) => createNode(type, 0, 0, values));
    const wire = (a, from, b, to) => ({ from: a.id, out: from, to: b.id, in: to });
    const g = { kind: 'COMPOSITOR', nodes: [layers, mix, out, red, apart, twice], links: [wire(layers, 'Image', mix, 'A'), wire(mix, 'Image', out, 'Image')] };
    const half = [0.55, 0.1, 0.15, 1, 0.7, 0.25, 0.3, 1];
    near([...evalCompositor(g, picture).data], half, 1e-6, 'typed');
    g.links.push(wire(red, 'Color', mix, 'B'));
    near([...evalCompositor(g, picture).data], half, 1e-6, 'wired');
    g.links.push(wire(layers, 'Image', apart, 'Image'), wire(apart, 'Red', twice, 'A'), wire(twice, 'Value', mix, 'Fac'));
    near([...evalCompositor(g, picture).data], [0.28, 0.16, 0.24, 1, 0.88, 0.1, 0.12, 1], 1e-6, 'masked');
  });
});

describe('.blend: shapes', () => {
  test('a Bézier curve keeps handles, radius and tilt, and its tube is the same in Blender', () => {
    const tube = open('shapes').of.Tube;
    assert.equal(tube.type, 'CURVE');
    const [s] = tube.data.splines;
    assert.deepEqual([s.kind, s.radius, s.tilt, s.handles[1]], ['BEZIER', [1, 2, 0.5], [0, 0.5, 1], [[0.5, 1, 0], [1.5, 1, 0.3]]]);
    sameAsBlender('shapes', 'Tube');
  });
  test('a flat curve with a hole, thickness and a rounded edge is filled as Blender fills it', () => {
    const { data: plate } = open('shapes').of.Plate;
    assert.deepEqual([plate.dimensions, plate.extrude, plate.bevelDepth, plate.splines.map((s) => s.kind)], ['2D', 0.2, 0.05, ['POLY', 'POLY']]);
    sameAsBlender('shapes', 'Plate');
  });
  test('NURBS curves keep weights, order and knots, and pass through the same points', () => {
    const [s] = open('shapes').of.Nurbs.data.splines;
    assert.deepEqual([s.kind, s.order, s.endpoint, s.points[2]], ['NURBS', 3, true, [2, 0, 0.4, 3]]);
    sameAsBlender('shapes', 'Nurbs');
    sameAsBlender('shapes', 'Wire');
  });
  test('a NURBS surface is a surface object with the same face count, area and outside', () => {
    const ring = open('shapes').of.Ring;
    assert.deepEqual([ring.type, ring.data.pointsU, ring.data.pointsV, ring.data.cyclicU, ring.data.cyclicV], ['SURFACE', 8, 8, true, true]);
    sameAsBlender('shapes', 'Ring');
  });
  test('text is a text object with its letters, depth, bevel, spacing and alignment', () => {
    const word = open('shapes').of.Word;
    assert.equal(word.type, 'TEXT');
    const { body, extrude, bevelDepth, align, alignY, characterSpacing, resolution } = word.data;
    assert.deepEqual([body, extrude, bevelDepth, align, alignY, characterSpacing, resolution], ['Ab\nc d', 0.1, 0.02, 'CENTER', 'CENTER', 1.2, 2]);
  });
  test('metaballs come with their balls, boxes and holes, and melt into nearly the same size', () => {
    const { of, blender, doc } = open('shapes');
    assert.equal(of.Blob.type, 'META');
    assert.deepEqual(of.Blob.data.elements.map((e) => [e.kind ?? 'BALL', Boolean(e.negative)]), [['BALL', false], ['CUBE', false], ['BALL', true]]);
    const got = measure(evaluatedMesh(doc, of.Blob, { frame: 1 }));
    near(got.area / blender.Blob.area, 1, 0.03, 'area');
    near([...got.lo, ...got.hi], [...blender.Blob.lo, ...blender.Blob.hi], 0.03, 'box');
  });
});

describe('.blend: modifiers, constraints and collections', () => {
  test('a lattice bends by its own interpolation in each direction, to the point where Blender has it', () => {
    assert.deepEqual(open('scene').of.Lat.data.kinds, ['KEY_LINEAR', 'KEY_BSPLINE', 'KEY_CARDINAL']);
    assert.deepEqual(open('scene').of.Lat.data.res, [3, 2, 4]);
    sameAsBlender('scene', 'Bent');
  });
  test('a lattice made here, with no interpolation of its own, still bends as it did', () => {
    const rest = [];
    for (const z of [-1, 1]) for (const y of [-1, 1]) for (const x of [-1, 1]) rest.push([x, y, z]);
    const lattice = { res: [2, 2, 2], rest, points: rest.map(([x, y, z]) => [x * (z > 0 ? 2 : 1), y, z]) };
    near(latticeDeform({ verts: [[0.5, 0, 0], [0.25, 0.5, -0.5]], faces: [], loose: [] }, lattice).verts, [[0.75, 0, 0], [0.3125, 0.5, -0.5]], 1e-9);
  });
  test('several modifiers on an object give the same shape as in Blender: subdivision with a row of copies, and a cut', () => {
    assert.deepEqual(open('scene').of.Row.modifiers.map((m) => m.type), ['SUBSURF', 'ARRAY']);
    sameAsBlender('scene', 'Row');
    sameAsBlender('scene', 'Cutted');
  });
  test('a mesh bound to a cage follows it from where it was bound', () => sameAsBlender('scene', 'Caged', 2e-3));
  test('detail sculpted into a multiresolution mesh is there', () => {
    const [m] = open('scene').of.Carved.modifiers;
    assert.deepEqual([m.type, m.levels, m.total, m.disp.length], ['MULTIRES', 2, 2, 98]);
    sameAsBlender('scene', 'Carved');
  });
  test('constrained objects stand where Blender has them, with the inverse of Child Of and limits that are off', () => {
    const { doc, of, blender } = open('scene');
    for (const name of ['cl', 'cr', 'll', 'ls', 'co', 'off', 'T', 'Inst', 'Lat', 'Cage']) {
      const e = worldMatrix(doc, of[name]).elements;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) near(e[c * 4 + r], blender[name].m[r][c], 2e-5, `${name} ${r} ${c}`);
    }
    assert.equal(of.co.constraints[0].inverse.length, 16);
  });
  test('collections keep their nesting and hiding, and an empty shows a collection that is in no scene', () => {
    const { doc, of } = open('scene');
    const at = (name) => doc.collections.find((c) => c.name === name);
    assert.equal(at('Hidden').parent, at('Parts').id);
    assert.equal(at('Hidden').hideViewport, true);
    assert.equal(of.InParts.collection, at('Parts').id);
    assert.equal(of.InLoose.collection, at('Loose').id);
    assert.equal(at('Loose').exclude, true);
    assert.deepEqual(at('Loose').instanceOffset, [1, 0, 0]);
    assert.equal(of.Inst.data.instanceCollection, at('Loose').id);
  });
  test('a geometry nodes modifier brings its tree, its interface and what was typed into it', () => {
    const { of } = open('scene');
    const [m] = of.Noded.modifiers;
    assert.deepEqual(m.inputs, { F: 0.75, V: [1, 2, 3], C: [0.1, 0.2, 0.3], S: 'hello', O: of.T.id, W: { attribute: 'weight' } });
    assert.deepEqual(m.graph.interface.inputs.map((x) => `${x.name}:${x.type}`), ['Geometry:GEOMETRY', 'F:VALUE', 'V:VECTOR', 'C:COLOR', 'S:STRING', 'O:OBJECT', 'W:VALUE']);
    assert.equal(m.graph.links.length, 1);
    sameAsBlender('scene', 'Noded');
  });
  test('a value typed into a geometry nodes modifier moves the mesh: its own, the default of the tree, or an attribute', () => {
    const doc = createDocument();
    const obj = addObject(doc, { type: 'MESH', name: 'Tri', data: createMesh([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]]) });
    const graph = { kind: 'GEOMETRY', interface: { inputs: [{ name: 'Geometry', type: 'GEOMETRY' }, { name: 'By', type: 'VECTOR', def: [0, 0, 1] }], outputs: [{ name: 'Geometry', type: 'GEOMETRY' }] }, nodes: [
      { id: 'a', type: 'GROUP_INPUT', x: 0, y: 0, values: {}, sockets: [{ name: 'Geometry', type: 'GEOMETRY' }, { name: 'By', type: 'VECTOR' }] }, createNode('SET_POSITION', 0, 0, {}, 'b'), { id: 'c', type: 'GROUP_OUTPUT', x: 0, y: 0, values: {}, sockets: [{ name: 'Geometry', type: 'GEOMETRY' }] },
    ], links: [] };
    graph.nodes[1].id = 'b';
    graph.links = [['a', 'Geometry', 'b', 'Geometry'], ['a', 'By', 'b', 'Offset'], ['b', 'Geometry', 'c', 'Geometry']].map(([from, out, to, into]) => ({ from, out, to, in: into }));
    const heights = (inputs) => { obj.modifiers = [{ type: 'NODES', name: 'n', show: true, showRender: true, graph, inputs }]; return evaluatedMesh(doc, obj, { frame: 1 }).verts.map((v) => v[2]); };
    assert.deepEqual(heights({}), [1, 1, 1]);
    assert.deepEqual(heights({ By: [0, 0, 2.5] }), [2.5, 2.5, 2.5]);
    assert.deepEqual(heights({ By: { attribute: 'none of that name' } }), [0, 0, 0]);
  });
  test('a file with nothing strange in it leaves nothing to tell, and what it made is saved and opened again', () => {
    const plain = (x) => JSON.parse(JSON.stringify(x));
    for (const name of ['look', 'shapes', 'scene', 'motion']) {
      const { doc, left } = open(name);
      assert.deepEqual(left, [], name);
      const again = deserialize(serialize(doc));
      assert.equal(again.objects.length, doc.objects.length);
      for (const o of doc.objects) if (o.type !== 'MESH') assert.deepEqual(plain(getObject(again, o.id).data), plain(o.data), o.name);
    }
  });
  test('the number and the custom properties of an object come along', () => {
    const { of } = open('look');
    assert.deepEqual([of.Ob.passIndex, of.Ob.customProps], [3, { speed: 2.5, word: 'hi' }]);
  });
});

describe('.blend: motion and drawings', () => {
  test('cloth, force fields and rigid bodies keep their settings', () => {
    const { of } = open('motion');
    assert.equal(of.Cloth.cloth.pinGroup, 'Pin');
    assert.deepEqual(of.Cloth.data.vgroups, [{ name: 'Pin', w: { 0: 1, 1: 1 } }]);
    const { kind, strength, useMax, maxDistance } = of.Wind.field;
    assert.deepEqual([kind, strength, useMax, maxDistance], ['WIND', 3, true, 12]);
    assert.deepEqual([of.Body.rigidBody.type, of.Body.rigidBody.mass, of.Body.rigidBody.friction], ['ACTIVE', 3, 0.3]);
  });
  test('particle systems keep their count, times and speed', () => {
    const [p] = open('motion').of.Emit.particles;
    assert.deepEqual([p.kind, p.count, p.frameStart, p.frameEnd, p.lifetime, p.velocity], ['EMITTER', 77, 5, 50, 33, 2.5]);
  });
  test('combed hair stands where it was combed', () => {
    const { doc, of } = open('motion');
    const strands = localStrands(doc, of.Comb, of.Comb.particles[0]);
    assert.equal(strands.length, 4);
    // Combed in Blender to x = .2 i − .3 + .05 k², y = .2 i − .3 + .05 k, z = .2 k for key k of hair i. The root stays on the surface.
    strands.forEach((s, i) => s.forEach((p, k) => { if (k) near(p, [0.2 * i - 0.3 + 0.05 * k * k, 0.2 * i - 0.3 + 0.05 * k, 0.2 * k], 1e-5, `hair ${i}, key ${k}`); }));
  });
  test('a face with many corners is cut into triangles that cover it, also where it bends inwards', () => {
    const points = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 2, 0], [1, 1, 0], [0, 2, 0]];
    const ears = clipEars(points);
    assert.equal(ears.length, 4);
    near(ears.reduce((s, ear) => { const [p, q, r] = ear.map((i) => points[i]); return s + Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2; }, 0), 3, 1e-9, 'area');
  });
  test('a grease pencil drawing has its layers, frames, lines, fills, opacity and the place of its layer', () => {
    const { doc, of } = open('motion');
    const { layers } = of.Draw.data;
    assert.deepEqual(layers.map((l) => [l.name, l.hide]), [['Lines', false], ['Off', true]]);
    const [lines] = layers;
    assert.deepEqual([lines.opacity, lines.keyed], [0.75, true]);
    const [around, later] = lines.strokes;
    assert.deepEqual([around.points, around.cyclic, around.width, around.strength[0], around.material, around.frame], [[[0, 0, 3], [1, 0, 3], [1, 1, 3]], true, 4, 0.5, 0, 1]);
    assert.deepEqual([later.points, later.frame], [[[0, 0, 3], [0, 0, 8]], 10]);
    const ink = doc.materials.find((m) => m.id === of.Draw.materials[0]).gp;
    assert.deepEqual([ink.color, ink.alpha, ink.showFill, ink.fillColor, ink.fillAlpha], [[1, 0, 0], 0.5, true, [0, 1, 0], 0.25]);
  });
});

describe('.blend: scripts, zones, skin', () => {
  test('a script node has the text it uses as its source, and values of every kind of socket', () => {
    const { doc } = open('more');
    const g = doc.materials.find((m) => m.name === 'Scripted').nodes;
    const script = only(g, 'SCRIPT_OSL');
    assert.match(script.values.source, /^shader mine\(float Amount = 0\.3/);
    assert.deepEqual([script.values.Amount, script.values.Name, script.values.Count], [0.5, 'Other', 2]);
    assert.equal(feeds(g, script, 'In')[0].type, 'BSDF_PRINCIPLED');
    assert.deepEqual(feeds(g, only(g, 'OUTPUT_MATERIAL'), 'Surface'), [script, 'Surf']);
  });
  test('skin keeps both radii of a vertex, its root, its wide branches and all settings of the modifier', () => {
    const { data: mesh, modifiers: [m] } = open('more').of.Skin;
    assert.deepEqual([mesh.skin, mesh.skinRoot, mesh.skinLoose], [{ 0: [0.25, 0.5], 1: 0.25, 2: 0.25, 3: 0.25 }, { 2: 1 }, { 1: 1 }]);
    near(m.branchSmoothing, 0.4, 1e-6);
    assert.deepEqual([m.method, m.smoothShade, m.symmetryX, m.symmetryY, m.symmetryZ], ['QUADS', true, false, true, false]);
  });
  test('a cut that may cross itself and a sharp remesh keep those settings', () => {
    const { of } = open('more');
    assert.equal(of.Self.modifiers[0].selfIntersection, true);
    assert.equal(open('scene').of.Cutted.modifiers[0].selfIntersection, false);
    assert.deepEqual([of.Cut.modifiers[0].mode, of.Cut.modifiers[0].sharpness], ['SHARP', 1.5]);
  });
  test('the lists that make sockets of geometry nodes are read: zones, captured values and menus', () => {
    const file = openBlend(gunzipSync(Buffer.from(data.more.file, 'base64')));
    const block = file.blocks.find((b) => b.code === 'NT' && record(file, file.structs[b.index], b.data).sub('id').get('name') === 'NTZones');
    const lists = Object.fromEntries(listOf(file, record(file, file.structs[block.index], block.data).sub('nodes')).map((n) => [n.get('idname'), nodeLists(file, n)]));
    assert.deepEqual(lists.GeometryNodeRepeatOutput, { repeat_items: [{ name: 'Geometry', type: 'GEOMETRY' }, { name: 'Sum', type: 'VALUE' }] });
    assert.deepEqual(lists.GeometryNodeCaptureAttribute, { capture_items: [{ name: 'Where', type: 'FLOAT_VECTOR' }] });
    assert.deepEqual(lists.GeometryNodeMenuSwitch.enum_items.map((x) => x.name), ['Low', 'High']);
    const z = open('more').of.Self.modifiers[1];
    assert.deepEqual(z.inputs, { Pick: 'High' });
    // With the node types of the full geometry engine the zone is whole: both ends, their items, the wires through them.
    if (!NODE_TYPES.CAPTURE_ATTRIBUTE) return;
    const [start, end] = [only(z.graph, 'REPEAT_INPUT'), only(z.graph, 'REPEAT_OUTPUT')];
    assert.equal(start.values.paired_output, end.id);
    assert.deepEqual([start.values.repeat_items, start.values.Iterations, start.values.Sum], [end.values.repeat_items, 4, 1.5]);
    assert.equal(feeds(z.graph, end, 'Sum')[0].type, 'MENU_SWITCH');
    assert.equal(feeds(z.graph, start, 'Geometry')[0].type, 'CAPTURE_ATTRIBUTE');
    assert.deepEqual(open('more').left, []);
  });
});

// ─────────────── files no present Blender writes

const SIZES = { char: 1, short: 2, int: 4, float: 4, void: 0 };
/** Writes a .blend: `structs` { Name: ['float co[3]', 'void *next', 'ID id'…] }, `blocks` [{ code, name, type, rows }] whose pointers name another block as '@name'. */
function writeBlend(version, structs, blocks) {
  const types = Object.keys(SIZES);
  const names = [];
  const table = {};
  const place = (list, x) => { const i = list.indexOf(x); return i < 0 ? list.push(x) - 1 : i; };
  for (const name of Object.keys(structs)) place(types, name);
  for (const [name, fields] of Object.entries(structs)) {
    let at = 0;
    const rows = fields.map((line) => {
      const [type, raw] = line.split(' ');
      const [, star, key, count] = /^(\*?)(\w+)(?:\[(\d+)\])?$/.exec(raw);
      const field = { type, raw, key, pointer: Boolean(star), size: star ? 8 : SIZES[type] ?? table[type].size, at };
      at += field.size * Number(count ?? 1);
      place(types, type);
      place(names, raw);
      return field;
    });
    table[name] = { fields: rows, size: at };
  }
  const address = new Map(blocks.map((b, i) => [b.name, BigInt(16 * (i + 2))]));
  const put = (buf, at, type, values) => {
    for (const f of table[type].fields) {
      const value = values[f.key];
      if (value == null) continue;
      if (!f.pointer && table[f.type]) { put(buf, at + f.at, f.type, value); continue; }
      if (typeof value === 'string' && !f.pointer) { buf.write(value, at + f.at); continue; }
      [value].flat().forEach((x, i) => {
        const o = at + f.at + i * f.size;
        if (f.pointer) buf.writeBigUInt64LE(address.get(x.slice(1)), o);
        else ({ float: (v) => buf.writeFloatLE(v, o), int: (v) => buf.writeInt32LE(v, o), short: (v) => buf.writeInt16LE(v, o), char: (v) => buf.writeUInt8(v, o) })[f.type](x);
      });
    }
  };
  const int = (x) => { const b = Buffer.alloc(4); b.writeInt32LE(x); return b; };
  const short = (x) => { const b = Buffer.alloc(2); b.writeInt16LE(x); return b; };
  const head = (code, length, old, type, count) => { const b = Buffer.alloc(24); b.write(code); b.writeUInt32LE(length, 4); b.writeBigUInt64LE(old, 8); b.writeUInt32LE(type, 16); b.writeUInt32LE(count, 20); return b; };
  const parts = [Buffer.from(`BLENDER-v${version}`)];
  const order = Object.keys(structs);
  for (const b of blocks) {
    const bytes = Buffer.alloc(b.pointers ? 8 * b.pointers.length : table[b.type].size * b.rows.length);
    if (b.pointers) b.pointers.forEach((x, i) => bytes.writeBigUInt64LE(address.get(x.slice(1)), i * 8));
    else b.rows.forEach((row, i) => put(bytes, i * table[b.type].size, b.type, row));
    parts.push(head(b.code ?? 'DATA', bytes.length, address.get(b.name), b.type ? order.indexOf(b.type) : 0, b.rows?.length ?? 1), bytes);
  }
  const padded = (list) => { const all = Buffer.concat(list); return Buffer.concat([all, Buffer.alloc((4 - (all.length % 4)) % 4)]); };
  const dna = Buffer.concat([
    padded([Buffer.from('SDNANAME'), int(names.length), ...names.map((n) => Buffer.from(`${n}\0`))]), padded([Buffer.from('TYPE'), int(types.length), ...types.map((n) => Buffer.from(`${n}\0`))]),
    padded([Buffer.from('TLEN'), ...types.map((t) => short(SIZES[t] ?? table[t].size))]), Buffer.from('STRC'), int(order.length),
    ...order.flatMap((s) => [short(types.indexOf(s)), short(table[s].fields.length), ...table[s].fields.flatMap((f) => [short(types.indexOf(f.type)), short(names.indexOf(f.raw))])]),
  ]);
  return Buffer.concat([...parts, head('DNA1', dna.length, 1n, 0, 1), dna, head('ENDB', 0, 0n, 0, 0)]);
}
const BASE = { Link: ['void *next', 'void *prev'], ListBase: ['void *first', 'void *last'], ID: ['void *next', 'void *prev', 'char name[66]', 'char pad[2]'] };
const OBJECT = ['ID id', 'short type', 'short rotmode', 'int totcol', 'void *data', 'float loc[3]', 'float size[3]', 'float rot[3]', 'float parentinv[16]', 'ListBase modifiers'];
const still = { rotmode: 1, size: [1, 1, 1], loc: [0, 0, 0] };
const list = (...names) => ({ first: `@${names[0]}`, last: `@${names.at(-1)}` });

describe('.blend: older files', () => {
  test('grease pencil strokes of before 4.3 keep their place, thickness, frames and material', () => {
    const file = writeBlend(293, {
      ...BASE, Object: OBJECT,
      bGPDspoint: ['float x', 'float y', 'float z', 'float pressure', 'float strength'],
      bGPDstroke: ['void *next', 'void *prev', 'void *points', 'int totpoints', 'short thickness', 'short flag', 'int mat_nr', 'float vert_color_fill[4]'],
      bGPDframe: ['void *next', 'void *prev', 'ListBase strokes', 'int framenum'],
      bGPDlayer: ['void *next', 'void *prev', 'ListBase frames', 'char info[128]', 'int flag', 'float opacity', 'short line_change', 'short pad', 'float location[3]', 'float rotation[3]', 'float scale[3]'],
      bGPdata: ['ID id', 'ListBase layers', 'float pixfactor', 'int totcol', 'void *mat'],
      MaterialGPencilStyle: ['float stroke_rgba[4]', 'float fill_rgba[4]', 'int flag', 'int mode', 'int stroke_style', 'int fill_style'],
      Material: ['ID id', 'void *gp_style'],
    }, [
      { code: 'OB', name: 'ob', type: 'Object', rows: [{ id: { name: 'OBSketch' }, type: 26, data: '@gp', ...still }] },
      { code: 'GD', name: 'gp', type: 'bGPdata', rows: [{ id: { name: 'GDSketch' }, layers: list('a', 'b'), pixfactor: 1, totcol: 1, mat: '@mats' }] },
      { name: 'mats', pointers: ['@ma'] },
      { code: 'MA', name: 'ma', type: 'Material', rows: [{ id: { name: 'MAInk' }, gp_style: '@style' }] },
      { name: 'style', type: 'MaterialGPencilStyle', rows: [{ stroke_rgba: [0.25, 0.5, 0.75, 1], fill_rgba: [1, 0, 0, 1], flag: 256 }] },
      { name: 'a', type: 'bGPDlayer', rows: [{ next: '@b', frames: list('f1', 'f9'), info: 'Ink', opacity: 0.5, line_change: 10, location: [0, 0, 2], scale: [1, 1, 1] }] },
      { name: 'b', type: 'bGPDlayer', rows: [{ info: 'Hidden', flag: 1, opacity: 1 }] },
      { name: 'f1', type: 'bGPDframe', rows: [{ next: '@f9', strokes: list('s1'), framenum: 1 }] },
      { name: 'f9', type: 'bGPDframe', rows: [{ framenum: 9 }] },
      { name: 's1', type: 'bGPDstroke', rows: [{ points: '@p1', totpoints: 3, thickness: 30, flag: 1 }] },
      { name: 'p1', type: 'bGPDspoint', rows: [[0, 0, 0, 1], [1, 0, 0, 0.5], [1, 1, 0, 1]].map(([x, y, z, pressure]) => ({ x, y, z, pressure, strength: 1 })) },
    ]);
    const made = importBlendScene(createDocument(), file);
    assert.deepEqual([made[0].type, made[0].name], ['GPENCIL', 'Sketch']);
    const [ink, hidden] = made[0].data.layers;
    assert.deepEqual([ink.name, ink.opacity, ink.color, ink.keyed, hidden.hide], ['Ink', 0.5, [0.25, 0.5, 0.75], true, true]);
    const [line, gap] = ink.strokes;
    assert.deepEqual([line.points, line.frame, line.pressure], [[[0, 0, 2], [1, 0, 2], [1, 1, 2]], 1, [1, 0.5, 1]]);
    // 30 and the layer's 10 more, in thousandths of a metre across; a width of 1 here is a hundredth.
    assert.equal(line.width, 4);
    assert.deepEqual([gap.frame, gap.points.length, gap.width], [9, 1, 0]);
  });

  test('a geometry nodes modifier of 3.x gets its values from Input_2 and the like', () => {
    const socket = (name, identifier, idname, type, next, more = {}) => ({ name: identifier, type: 'bNodeSocket', rows: [{ ...(next ? { next: `@${next}` } : {}), identifier, name, idname, type, ...more }] });
    const file = writeBlend(306, {
      ...BASE, Object: OBJECT,
      Mesh: ['ID id', 'int totvert', 'int totpoly', 'int totloop', 'int totedge'],
      IDPropertyData: ['void *pointer', 'ListBase group', 'int val', 'int val2'],
      IDProperty: ['void *next', 'void *prev', 'char type', 'char subtype', 'short flag', 'char name[64]', 'int saved', 'IDPropertyData data', 'int len', 'int totallen'],
      bNodeSocketValueFloat: ['int subtype', 'float value', 'float min', 'float max'],
      bNodeSocket: ['void *next', 'void *prev', 'char identifier[64]', 'char name[64]', 'char idname[64]', 'short type', 'short flag', 'int pad', 'void *default_value'],
      bNodeTree: ['ID id', 'ListBase nodes', 'ListBase links', 'ListBase inputs', 'ListBase outputs'],
      ModifierData: ['void *next', 'void *prev', 'int type', 'int mode', 'char name[64]'],
      NodesModifierSettings: ['void *properties'],
      NodesModifierData: ['ModifierData modifier', 'void *node_group', 'NodesModifierSettings settings'],
    }, [
      { code: 'OB', name: 'ob', type: 'Object', rows: [{ id: { name: 'OBGrown' }, type: 1, data: '@me', modifiers: list('md'), ...still }] },
      { code: 'ME', name: 'me', type: 'Mesh', rows: [{ id: { name: 'MEGrown' } }] },
      { name: 'md', type: 'NodesModifierData', rows: [{ modifier: { type: 57, mode: 3, name: 'Grow' }, node_group: '@tree', settings: { properties: '@bag' } }] },
      { code: 'NT', name: 'tree', type: 'bNodeTree', rows: [{ id: { name: 'NTGrow' }, inputs: list('Input_0', 'Input_2', 'Input_3'), outputs: list('Output_1') }] },
      socket('Geometry', 'Input_0', 'NodeSocketGeometry', 10, 'Input_2'),
      socket('Height', 'Input_2', 'NodeSocketFloat', 0, 'Input_3', { default_value: '@two' }),
      socket('Width', 'Input_3', 'NodeSocketFloat', 0, null, { default_value: '@two' }),
      socket('Geometry', 'Output_1', 'NodeSocketGeometry', 10),
      { name: 'two', type: 'bNodeSocketValueFloat', rows: [{ value: 2, min: 0, max: 10 }] },
      { name: 'bag', type: 'IDProperty', rows: [{ type: 6, data: { group: list('p2') }, len: 1 }] },
      { name: 'p2', type: 'IDProperty', rows: [{ type: 2, name: 'Input_2', data: { val: new Int32Array(new Float32Array([3.5]).buffer)[0] } }] },
    ]);
    const made = importBlendScene(createDocument(), file);
    const [m] = made[0].modifiers;
    assert.deepEqual([m.type, m.name, m.inputs], ['NODES', 'Grow', { Height: 3.5, Width: 2 }]);
    assert.deepEqual(m.graph.interface.inputs[1], { name: 'Height', type: 'VALUE', def: 2, min: 0, max: 10 });
  });
});

describe('.blend: cameras', () => {
  const DOF = ['void *focus_object', 'float focus_distance', 'float aperture_fstop', 'float aperture_rotation', 'float aperture_ratio', 'int aperture_blades', 'short flag', 'short pad'];
  const NOW = ['ID id', 'char type', 'char dtx', 'short flag', 'float passepartalpha', 'float lens', 'float sensor_x', 'float sensor_y', 'float shiftx', 'float shifty', 'char sensor_fit', 'char panorama_type', 'short pad2',
    'float fisheye_fov', 'float fisheye_lens', 'float longitude_min', 'float longitude_max', 'float central_cylindrical_range_u_min', 'float central_cylindrical_range_u_max', 'float central_cylindrical_range_v_min', 'float central_cylindrical_range_v_max', 'float central_cylindrical_radius', 'int pad3', 'CameraDOFSettings dof', 'ListBase bg_images'];
  const BACKGROUND = ['void *next', 'void *prev', 'void *ima', 'void *clip', 'float offset[2]', 'float scale', 'float rotation', 'float alpha', 'short flag', 'short source'];
  const near = (a, b, e = 1e-4) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
  /** One camera whose block has these values, among `more` blocks. */
  const shot = (row, more = []) => {
    const made = importBlendScene(createDocument(), writeBlend(405, { ...BASE, Object: OBJECT, CameraDOFSettings: DOF, Camera: NOW, CameraBGImage: BACKGROUND }, [
      { code: 'OB', name: 'ob', type: 'Object', rows: [{ id: { name: 'OBEye' }, type: 11, data: '@ca', ...still, loc: [1, 0, 2] }] },
      { code: 'CA', name: 'ca', type: 'Camera', rows: [{ id: { name: 'CAEye' }, flag: 4, passepartalpha: 0.5, lens: 35, sensor_x: 36, sensor_y: 24, ...row }] }, ...more,
    ]));
    return { data: made.find((o) => o.type === 'CAMERA').data, left: made.left };
  };

  test('each panorama of a camera is the one Blender numbers so, a cylinder with its own range around', () => {
    const kinds = [0, 1, 2, 3, 4, 5, 6].map((n) => shot({ type: 2, panorama_type: n }).data.panorama);
    assert.deepEqual(kinds, ['EQUIRECTANGULAR', 'FISHEYE_EQUIDISTANT', 'FISHEYE_EQUISOLID', 'MIRRORBALL', 'FISHEYE_LENS_POLYNOMIAL', 'EQUIANGULAR_CUBEMAP_FACE', 'CENTRAL_CYLINDRICAL']);
    const around = { longitude_min: -1.1, longitude_max: 1.3, central_cylindrical_range_u_min: -0.7, central_cylindrical_range_u_max: 0.9, central_cylindrical_range_v_min: -0.5, central_cylindrical_range_v_max: 0.8, central_cylindrical_radius: 2, fisheye_fov: 2.5, fisheye_lens: 12 };
    const [flat, round] = [shot({ type: 2, panorama_type: 0, ...around }).data, shot({ type: 2, panorama_type: 6, ...around }).data];
    near(flat.longitudeMin, -63.02536); near(flat.longitudeMax, 74.48451); near(flat.fisheyeFov, 143.2394); assert.equal(flat.fisheyeLens, 12);
    near(round.longitudeMin, -40.10704); near(round.longitudeMax, 51.5662);
    assert.deepEqual([round.cylinderMin, round.cylinderMax, round.cylinderRadius], [-0.5, 0.8, 2]);
  });

  test('a camera keeps its film, its opening, its frame, guides and safe areas', () => {
    const { data, left } = shot({ type: 0, sensor_fit: 2, sensor_y: 20, shiftx: 0.1, shifty: -0.2, dof: { focus_distance: 3, aperture_fstop: 1.4, aperture_rotation: 0.35, aperture_ratio: 1.5, aperture_blades: 5, flag: 1 }, flag: 8, passepartalpha: 0.8, dtx: 1 | 4 | 8 });
    assert.deepEqual([data.kind, data.lens, data.fit, data.sensorHeight, data.shiftX, data.shiftY], ['PERSP', 35, 'VERTICAL', 20, 0.1, -0.2]);
    assert.deepEqual([data.dofEnabled, data.dofFocus, data.fstop, data.blades, data.apertureRatio], [true, 3, 1.4, 5, 1.5]);
    near(data.bladeTurn, 20.05352);
    assert.deepEqual([data.passepartout, data.passepartoutAlpha, data.safeAreas, data.guides], [false, 0.8, true, ['CENTER', 'THIRDS', 'GOLDEN']]);
    assert.deepEqual(left, []);
    assert.deepEqual(shot({ flag: 4, dtx: 2 }).data.guides, ['DIAGONAL']);
    assert.match(shot({ flag: 4, dtx: 16 }).left.join(), /triangles/);
  });

  test('a camera that keeps an object sharp follows it, as far as it is along the line of sight', () => {
    const target = { code: 'OB', name: 'to', type: 'Object', rows: [{ id: { name: 'OBTarget' }, ...still, loc: [4, 4, -7] }] };
    const { data, left } = shot({ dof: { focus_object: '@to', focus_distance: 3, aperture_fstop: 2, aperture_ratio: 1, flag: 1 } }, [target]);
    near(data.dofFocus, 9);
    assert.ok(data.dofObject);
    assert.deepEqual(left, []);
  });

  test('pictures behind a camera keep their place, fit, depth and flips; one that shows no movie clip has none', () => {
    const { data, left } = shot({ flag: 4 | 1024, bg_images: list('b1', 'b2') }, [
      { name: 'b1', type: 'CameraBGImage', rows: [{ next: '@b2', offset: [0.1, -0.2], scale: 1.5, rotation: 0.5, alpha: 0.3, flag: 754 }] },
      { name: 'b2', type: 'CameraBGImage', rows: [{ scale: 1, alpha: 0.5, flag: 2 | 4 | 8 | 32 | 256 | 512, source: 1 }] },
    ]);
    const [a, b] = data.backgrounds;
    assert.equal(data.showBackgrounds, true);
    assert.deepEqual([a.source, a.show, a.alpha, a.depth, a.method, a.offset, a.scale, a.flipX, a.flipY], ['IMAGE', true, 0.3, 'FRONT', 'CROP', [0.1, -0.2], 1.5, true, false]);
    near(a.rotation, -28.64789);
    assert.deepEqual([b.source, b.show, b.depth, b.method, b.flipX, b.flipY], ['CLIP', false, 'BACK', 'FIT', false, true]);
    assert.equal(b.clip ?? null, null);
    assert.deepEqual(left, []);
  });

  test('an older camera finds its panorama and opening among the properties the renderer kept, unchanged ones at their defaults', () => {
    const real = (x) => { const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, x, true); return { val: v.getInt32(0, true), val2: v.getInt32(4, true) }; };
    const prop = (name, next, type, data) => ({ name, type: 'IDProperty', rows: [{ name, type, data, ...(next ? { next: `@${next}` } : {}) }] });
    const open = (kind) => importBlendScene(createDocument(), writeBlend(279, {
      ...BASE, ID: [...BASE.ID, 'int pad4', 'void *properties'], Object: OBJECT,
      IDPropertyData: ['void *pointer', 'ListBase group', 'int val', 'int val2'],
      IDProperty: ['void *next', 'void *prev', 'char type', 'char subtype', 'short flag', 'char name[64]', 'int saved', 'IDPropertyData data', 'int len', 'int totallen'],
      Camera: ['ID id', 'char type', 'char dtx', 'short flag', 'float passepartalpha', 'float clipsta', 'float clipend', 'float lens', 'float sensor_x', 'float sensor_y', 'float YF_dofdist', 'void *dof_ob'],
    }, [
      { code: 'OB', name: 'ob', type: 'Object', rows: [{ id: { name: 'OBEye' }, type: 11, data: '@ca', ...still }] },
      { code: 'CA', name: 'ca', type: 'Camera', rows: [{ id: { name: 'CAEye', properties: '@all' }, type: kind, flag: 4, passepartalpha: 0.5, clipsta: 0.2, clipend: 50, lens: 50, sensor_x: 36, sensor_y: 24, YF_dofdist: 7 }] },
      prop('all', null, 6, { group: list('cycles') }), prop('cycles', null, 6, { group: list('panorama_type', 'aperture_rotation') }),
      prop('panorama_type', 'fisheye_fov', 1, { val: 1 }), prop('fisheye_fov', 'aperture_size', 8, real(2.5)), prop('aperture_size', 'aperture_blades', 8, real(0.0125)), prop('aperture_blades', 'aperture_rotation', 1, { val: 6 }), prop('aperture_rotation', null, 8, real(0.5)),
    ]))[0].data;
    const wide = open(2);
    assert.deepEqual([wide.kind, wide.panorama, wide.fisheyeLens, wide.longitudeMin, wide.clipStart, wide.clipEnd], ['PANO', 'FISHEYE_EQUIDISTANT', 10.5, -180, 0.2, 50]);
    near(wide.fisheyeFov, 143.2394);
    // A radius of 12.5 mm behind 50 mm is f/2.
    assert.deepEqual([wide.dofEnabled, wide.fstop, wide.dofFocus, wide.blades], [true, 2, 7, 6]);
    near(wide.bladeTurn, 28.64789);
    assert.equal(open(0).panorama, undefined);
  });
});

describe('.blend: the other kinds of object', () => {
  test('hair curves, point clouds, light probes, volumes and speakers come as objects of their own kind, none as an empty', () => {
    const layer = (type, name, data) => ({ type, name, data: `@${data}` });
    const file = writeBlend(405, {
      ...BASE, Object: OBJECT,
      CustomDataLayer: ['int type', 'int flag', 'char name[68]', 'void *data'],
      CustomData: ['void *layers', 'int totlayer'],
      CurvesGeometry: ['int point_num', 'int curve_num', 'void *curve_offsets', 'CustomData point_data', 'CustomData curve_data'],
      Curves: ['ID id', 'CurvesGeometry geometry', 'int flag', 'float surface_collision_distance', 'char selection_domain'],
      PointCloud: ['ID id', 'int totpoint', 'CustomData pdata'],
      LightProbe: ['ID id', 'char type', 'char flag', 'char attenuation_type', 'char parallax_type', 'float distinf', 'float distpar', 'float falloff', 'float clipsta', 'float clipend', 'float intensity'],
      VolumeRender: ['int space', 'float clipping'],
      Volume: ['ID id', 'char filepath[1024]', 'char is_sequence', 'char sequence_mode', 'char pad[2]', 'int frame_start', 'int frame_duration', 'int frame_offset', 'VolumeRender render'],
      Speaker: ['ID id', 'float volume', 'float pitch', 'float distance_reference', 'float cone_angle_outer', 'short flag'],
      Float3: ['float v[3]'], Float1: ['float v'], Int1: ['int v'],
    }, [
      { code: 'OB', name: 'o1', type: 'Object', rows: [{ id: { name: 'OBHair' }, type: 27, data: '@cv', ...still }] },
      { code: 'OB', name: 'o2', type: 'Object', rows: [{ id: { name: 'OBDots' }, type: 28, data: '@pt', ...still }] },
      { code: 'OB', name: 'o3', type: 'Object', rows: [{ id: { name: 'OBProbe' }, type: 13, data: '@lp', ...still }] },
      { code: 'OB', name: 'o4', type: 'Object', rows: [{ id: { name: 'OBFog' }, type: 29, data: '@vo', ...still }] },
      { code: 'OB', name: 'o5', type: 'Object', rows: [{ id: { name: 'OBSpeaker' }, type: 12, data: '@sk', ...still }] },
      { code: 'CV', name: 'cv', type: 'Curves', rows: [{ id: { name: 'CVHair' }, geometry: { point_num: 5, curve_num: 2, curve_offsets: '@offs', point_data: { layers: '@cvl', totlayer: 2 } }, flag: 4, surface_collision_distance: 0.01, selection_domain: 1 }] },
      { name: 'offs', type: 'Int1', rows: [0, 2, 5].map((v) => ({ v })) },
      { name: 'cvl', type: 'CustomDataLayer', rows: [layer(48, 'position', 'cvp'), layer(10, 'radius', 'cvr')] },
      { name: 'cvp', type: 'Float3', rows: [[0, 0, 0], [0, 0, 1], [1, 0, 0], [1, 0, 0.5], [1, 0, 1]].map((v) => ({ v })) },
      { name: 'cvr', type: 'Float1', rows: [0.1, 0.05, 0.2, 0.1, 0.05].map((v) => ({ v })) },
      { code: 'PT', name: 'pt', type: 'PointCloud', rows: [{ id: { name: 'PTDots' }, totpoint: 3, pdata: { layers: '@ptl', totlayer: 2 } }] },
      { name: 'ptl', type: 'CustomDataLayer', rows: [layer(48, 'position', 'ptp'), layer(10, 'radius', 'ptr')] },
      { name: 'ptp', type: 'Float3', rows: [[0, 0, 0], [2, 0, 0], [0, 2, 0]].map((v) => ({ v })) },
      { name: 'ptr', type: 'Float1', rows: [0.25, 0.5, 0.75].map((v) => ({ v })) },
      { code: 'LP', name: 'lp', type: 'LightProbe', rows: [{ id: { name: 'LPProbe' }, type: 0, attenuation_type: 1, distinf: 3, distpar: 4, falloff: 0.5, clipsta: 0.2, clipend: 30, intensity: 2 }] },
      { code: 'VO', name: 'vo', type: 'Volume', rows: [{ id: { name: 'VOFog' }, filepath: '//smoke_####.vdb', is_sequence: 1, sequence_mode: 2, frame_start: 5, frame_duration: 40, frame_offset: 1, render: { space: 1, clipping: 0.01 } }] },
      { code: 'SK', name: 'sk', type: 'Speaker', rows: [{ id: { name: 'SKSpeaker' }, volume: 0.5, pitch: 1.5, distance_reference: 2, cone_angle_outer: 90, flag: 2 }] },
    ]);
    const made = importBlendScene(createDocument(), file);
    const of = Object.fromEntries(made.map((o) => [o.name, o]));
    assert.deepEqual(made.map((o) => [o.name, o.type]), [['Hair', 'CURVES'], ['Dots', 'POINTCLOUD'], ['Probe', 'LIGHT_PROBE'], ['Fog', 'VOLUME'], ['Speaker', 'SPEAKER']]);
    assert.deepEqual(made.left.filter((x) => /empty/.test(x)), []);
    const hair = of.Hair.data;
    assert.deepEqual([hair.sizes, hair.attributes.position.values[3], hair.attributes.radius.values, hair.selectionDomain, hair.surfaceCollision, hair.surfaceCollisionDistance], [[2, 3], [1, 0, 0.5], [0.1, 0.05, 0.2, 0.1, 0.05], 'CURVE', true, 0.01]);
    const dots = of.Dots.data.attributes;
    assert.deepEqual([dots.position.values, dots.radius.values], [[[0, 0, 0], [2, 0, 0], [0, 2, 0]], [0.25, 0.5, 0.75]]);
    const probe = of.Probe.data;
    assert.deepEqual([probe.kind, probe.influence, probe.distance, probe.parallaxDistance, probe.falloff, probe.clipStart, probe.clipEnd, probe.intensity], ['SPHERE', 'BOX', 3, 4, 0.5, 0.2, 30, 2]);
    const fog = of.Fog.data;
    assert.deepEqual([fog.isSequence, fog.sequenceMode, fog.frameStart, fog.frameDuration, fog.frameOffset, fog.space, fog.clipping], [true, SEQUENCE_MODES[2], 5, 40, 1, 'WORLD', 0.01]);
    const speaker = of.Speaker.data;
    assert.deepEqual([speaker.volume, speaker.pitch, speaker.distanceReference, speaker.coneAngleOuter, speaker.muted], [0.5, 1.5, 2, 90, true]);
  });
});
