// CSG script workbench: SCAD code to meshes and kernel solids, customizer values, included files, echo output,
// and the hull / minkowski / resize / mirror / scale operations on other objects.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { isValidShape } from '../../src/core/geom.js';
import '../../src/wb/part.js';
import { runCode, customizerFields, primitiveCode, scadTextOf } from '../../src/wb/scad.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { TYPES } from '../../src/core/types.js';
import { meshVolume } from '../../src/wb/mesh-kit.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
const close = (a, b, rel, what = '') => assert.ok(Math.abs(a - b) <= rel * Math.abs(b), `${what} ${a} vs ${b} (±${rel * 100}%)`);
const volumeOf = (shape) => Math.abs(rep().measureVolume(shape));

async function built(doc, name) {
  const r = await doc.recompute();
  const res = doc.results.get(name);
  assert.ok(res && !res.error, `${name}: ${res?.error} ${JSON.stringify(r.errors)}`);
  return res;
}

test('difference of a cube and a sphere: volume near the analytic value, as mesh and as solid', async () => {
  const doc = newDoc();
  const o = doc.addObject('scad.code', { props: { Code: 'difference(){ cube(10, center = true); sphere(6, $fn = 96); }' } });
  const r = await built(doc, o.name);
  // Sphere of radius 6 minus its six caps outside the cube (height 1 each): V = 1000 − (4/3·π·216 − 6·π·h²(3r−h)/3).
  const caps = 6 * (Math.PI * 1 * 1 * (3 * 6 - 1)) / 3;
  const analytic = 1000 - ((4 / 3) * Math.PI * 216 - caps);
  close(meshVolume(r.mesh), analytic, 0.02, 'mesh volume');
  assert.ok(r.shape, 'Solid mode gives a kernel shape');
  assert.ok(isValidShape(rep(), r.shape), 'valid solid');
  close(volumeOf(r.shape), meshVolume(r.mesh), 1e-4, 'solid volume = mesh volume');
  assert.equal(r.info.watertight, true);
});

test('Mesh mode gives only the mesh; placement moves it', async () => {
  const doc = newDoc();
  const o = doc.addObject('scad.code', { props: { Code: 'cube([2, 3, 4]);', Mode: 'Mesh', Placement: { base: [10, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  const r = await built(doc, o.name);
  assert.equal(r.shape, undefined);
  close(meshVolume(r.mesh), 24, 1e-6, 'volume');
  close(r.info.BoundBox.XMin, 10, 1e-6, 'moved');
});

test('customizer parameters are read and overridden', async () => {
  const code = '/* [Size] */\n// edge\nsize = 10; // [1:50]\nshape = "cube"; // [cube, ball]\ncenter = true;\n/* [Hidden] */\nsecret = 1;\nif (shape == "cube") cube(size, center = center); else sphere(size);\n';
  const fields = customizerFields(code, { size: 4 });
  assert.deepEqual(fields.map((f) => f.key), ['size', 'shape', 'center']);
  const size = fields.find((f) => f.key === 'size');
  assert.equal(size.kind, 'float'); assert.equal(size.value, 4); assert.equal(size.min, 1); assert.equal(size.max, 50); assert.equal(size.group, 'Size');
  assert.equal(fields.find((f) => f.key === 'shape').kind, 'enum');
  const doc = newDoc();
  const o = doc.addObject('scad.code', { props: { Code: code, Parameters: { size: 4 } } });
  let r = await built(doc, o.name);
  close(meshVolume(r.mesh), 64, 1e-6, 'size 4 cube');
  doc.setProp(o.name, 'Parameters', { size: 5 });
  r = await built(doc, o.name);
  close(volumeOf(r.shape), 125, 1e-5, 'size 5 cube solid');
});

test('include and use read files kept in Files; import reads a mesh file', async () => {
  const doc = newDoc();
  const lib = 'module block(s) { cube(s); }\nfunction twice(x) = 2 * x;\n';
  const off = 'OFF\n4 4 0\n0 0 0\n1 0 0\n0 1 0\n0 0 1\n3 0 2 1\n3 0 1 3\n3 0 3 2\n3 1 2 3\n';
  const o = doc.addObject('scad.code', { props: { Code: 'use <lib.scad>\nblock(twice(1.5));\ntranslate([10, 0, 0]) import("tet.off");\n', Files: { 'lib.scad': lib, 'tet.off': off } } });
  const r = await built(doc, o.name);
  close(meshVolume(r.mesh), 27 + 1 / 6, 1e-6, 'cube 3 + tetrahedron');
  // Without the file: an empty result and a warning about it.
  const p = doc.addObject('scad.code', { props: { Code: 'include <missing.scad>\ncube(1);' } });
  const r2 = await built(doc, p.name);
  assert.ok(doc.get(p.name).props.Warnings.some((w) => /missing\.scad/.test(w)), 'missing file warned');
  assert.ok(r2.mesh);
});

test('echo output lands in the Echo property; errors are reported', async () => {
  const doc = newDoc();
  const o = doc.addObject('scad.code', { props: { Code: 'a = 3; echo("a is", a); echo(str("sum=", a + 4)); cube(a);' } });
  await built(doc, o.name);
  assert.deepEqual(doc.get(o.name).props.Echo, ['ECHO: "a is", 3', 'ECHO: "sum=7"']);
  const bad = doc.addObject('scad.code', { props: { Code: 'cube(1' } });
  await doc.recompute();
  assert.ok(doc.results.get(bad.name).error, 'syntax error is an error');
  const empty = doc.addObject('scad.code', { props: { Code: 'x = 1;' } });
  await doc.recompute();
  assert.match(doc.results.get(empty.name).error, /scad\.empty/);
});

test('language coverage: extrusions, offset, hull, minkowski, projection, resize, text, color, $fn', async () => {
  const cases = [
    ['linear_extrude(height = 10, twist = 90, scale = 0.5, slices = 20) square(4, center = true);', (v) => v > 50 && v < 160],
    ['rotate_extrude($fn = 64) translate([5, 0]) circle(1, $fn = 32);', (v) => Math.abs(v - 2 * Math.PI * Math.PI * 5) < 4],
    ['linear_extrude(1) offset(r = 1, $fn = 32) square(10);', (v) => Math.abs(v - (100 + 40 + Math.PI)) < 0.2],
    ['hull() { cube(1); translate([4, 0, 0]) cube(1); }', (v) => Math.abs(v - 5) < 1e-6],
    ['minkowski() { cube(2); cube(1); }', (v) => Math.abs(v - 27) < 1e-6],
    ['linear_extrude(2) projection() sphere(5, $fn = 32);', (v) => v > 140 && v < 160],
    ['resize([10, 20, 30]) cube(1);', (v) => Math.abs(v - 6000) < 1e-3],
    ['linear_extrude(2) text("Hi", size = 10);', (v) => v > 20],
    ['color("red") sphere(r = 2, $fn = 8);', (v) => v > 10 && v < 33.6],
    ['module m(n) { if (n > 0) { cube(1); translate([2, 0, 0]) m(n - 1); } }\nm(3);', (v) => Math.abs(v - 3) < 1e-9],
    ['for (i = [0:2]) translate([i * 3, 0, 0]) cylinder(h = 1, r = 1, $fn = 4);', (v) => Math.abs(v - 6) < 1e-9],
  ];
  for (const [code, ok] of cases) {
    const run = await runCode(code);
    assert.equal(run.error, null, `${code}: ${run.error}`);
    assert.equal(run.dim, 3, code);
    const v = meshVolume(run.mesh);
    assert.ok(ok(v), `${code}: volume ${v}`);
  }
  const red = await runCode('color("red") cube(1);');
  assert.equal(red.color, '#ff0000');
  const flat = await runCode('square(5);');
  assert.equal(flat.dim, 2);
  const doc = newDoc();
  const o = doc.addObject('scad.code', { props: { Code: 'circle(3, $fn = 12);' } });
  const r = await built(doc, o.name);
  assert.equal(r.lines.length, 1); assert.equal(r.lines[0].points.length, 13);
});

test('hull, minkowski, resize, mirror and scale of other objects (mesh and solid)', async () => {
  const doc = newDoc();
  const a = doc.addObject('part.box', { props: { Length: 2, Width: 2, Height: 2 } });
  const b = doc.addObject('part.box', { props: { Length: 2, Width: 2, Height: 2, Placement: { base: [6, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  const hull = doc.addObject('scad.hull', { props: { Shapes: [a.name, b.name] } });
  let r = await built(doc, hull.name);
  close(meshVolume(r.mesh), 32, 1e-6, 'hull');
  close(volumeOf(r.shape), 32, 1e-5, 'hull solid');
  const s = doc.addObject('scad.code', { props: { Code: 'sphere(0.5, $fn = 24);', Mode: 'Mesh' } });
  const mk = doc.addObject('scad.minkowski', { props: { Shapes: [a.name, s.name] } });
  r = await built(doc, mk.name);
  const sv = meshVolume(doc.results.get(s.name).mesh);
  // Box 2 grown by a ball of 0.5: 27 minus the corner / edge rounding (between box 3³ and the exact sum).
  const exact = 8 + 24 * 0.5 + 3 * Math.PI * 0.25 * 2 + sv;
  assert.ok(meshVolume(r.mesh) > exact * 0.97 && meshVolume(r.mesh) < 27, `minkowski ${meshVolume(r.mesh)}`);
  const rs = doc.addObject('scad.resize', { props: { Source: a.name, Size: [4, 0, 0], Auto: true } });
  r = await built(doc, rs.name);
  close(meshVolume(r.mesh), 64, 1e-6, 'resize auto');
  const mi = doc.addObject('scad.mirror', { props: { Source: b.name, Base: [0, 0, 0], Normal: [1, 0, 0] } });
  r = await built(doc, mi.name);
  close(r.info.BoundBox.XMax, -6, 1e-6, 'mirrored'); close(meshVolume(r.mesh), 8, 1e-6, 'mirror keeps volume (outward)');
  const sc = doc.addObject('scad.scale', { props: { Source: a.name, Factors: [2, 1, 3] } });
  r = await built(doc, sc.name);
  close(volumeOf(r.shape), 48, 1e-5, 'scaled');
});

test('SCAD text of objects runs back to the same volume; primitives code', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 3, Width: 4, Height: 5 } });
  await doc.recompute();
  const text = scadTextOf(doc, [box.name]);
  assert.match(text, /polyhedron\(/);
  assert.match(text, /MyOpenCAD/);
  const back = await runCode(text);
  close(meshVolume(back.mesh), 60, 1e-6, 'round trip');
  for (const kind of ['cube', 'sphere', 'cylinder', 'polyhedron', 'text']) {
    const run = await runCode(primitiveCode(kind, { x: 4, y: 4, z: 3, radius: 2, height: 3, segments: 24, text: 'A', size: 8, center: false }));
    assert.equal(run.error, null, kind); assert.ok(meshVolume(run.mesh) > 0, kind);
  }
});

test('the workbench: commands, types and labels in both languages', async () => {
  const wb = WORKBENCHES.get('scad');
  assert.equal(wb.order, 40); assert.equal(wb.icon, 'wbScad');
  for (const [id, t] of TYPES) if (id.startsWith('scad.')) { assert.ok(t.ko && t.en, id); for (const p of t.props) assert.ok(p.ko && p.en, `${id}.${p.key}`); }
  const ids = [...COMMANDS.keys()].filter((k) => k.startsWith('scad.'));
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(c.ko && c.en && c.icon, id); }
  const items = wb.toolbars.flatMap((t) => t.items.flatMap((i) => (typeof i === 'string' ? [i] : i.flyout ?? []))).filter((i) => i !== '-');
  for (const i of items) assert.ok(COMMANDS.has(i), `toolbar item ${i}`);
  // The add command creates an object and opens the code editor; the customizer sets Parameters.
  const doc = newDoc(); const calls = [];
  const app = {
    hasDoc: () => true, doc: () => doc, lang: () => 'en', selectedObjects: () => [...doc.objects.keys()].slice(-1), hasShape: () => false,
    create: (type, { props }) => doc.addObject(type, { props }).name, editText: (n, p) => calls.push(['edit', n, p]),
    form: async ({ fields }) => Object.fromEntries(fields.map((f) => [f.key, f.key === 'size' ? 7 : f.value])),
    transact: (l, fn) => doc.transact(l, fn), recompute: () => doc.recompute(), notify: () => {}, select: () => {},
  };
  const made = await COMMANDS.get('scad.add').run(app);
  assert.deepEqual(calls[0], ['edit', made, 'Code']);
  const values = await COMMANDS.get('scad.customizer').run(app);
  assert.deepEqual(values, { size: 7 });
  close(volumeOf(doc.results.get(made).shape), 343 - Math.PI * 9 * 7, 0.01, 'customized default script');
});
