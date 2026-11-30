// CAD import (STEP and IGES) against files and exact volumes from real FreeCAD (test/fixtures/cad, made by
// scripts/make-cad-fixtures.mjs): every solid comes out closed, with FreeCAD's volume and area, in place.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readStep, meshStats } from '../../src/sim/cad/step.js';
import { readIges } from '../../src/sim/cad/iges.js';
import { parsePart21 } from '../../src/sim/cad/part21.js';
import { readCad, cadKind } from '../../src/sim/cad/index.js';

const dir = new URL('../fixtures/cad/', import.meta.url);
const ref = JSON.parse(fs.readFileSync(new URL('volumes.json', dir), 'utf8'));
const text = (name) => fs.readFileSync(new URL(name, dir), 'utf8');

function measure(result) {
  let volume = 0; let area = 0; let open = 0; let failed = 0;
  for (const s of result.solids) { const m = meshStats(s.positions); volume += m.volume; area += m.area; open += m.openEdges; failed += s.failed; }
  return { volume, area, open, failed, solids: result.solids.length };
}

function centroid(pos) {
  let v = 0; const c = [0, 0, 0];
  for (let i = 0; i < pos.length; i += 9) {
    const a = [pos[i], pos[i + 1], pos[i + 2]]; const b = [pos[i + 3], pos[i + 4], pos[i + 5]]; const d = [pos[i + 6], pos[i + 7], pos[i + 8]];
    const w = (a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0])) / 6;
    v += w;
    for (let k = 0; k < 3; k++) c[k] += (w * (a[k] + b[k] + d[k])) / 4;
  }
  return c.map((x) => x / v);
}

for (const [name, r] of Object.entries(ref)) {
  for (const [kind, read] of [['step', readStep], ['iges', readIges]]) {
    if (!fs.existsSync(new URL(`${name}.${kind}`, dir))) continue;
    test(`${kind.toUpperCase()} ${name}: closed solids with FreeCAD's volume and area`, () => {
      const m = measure(read(text(`${name}.${kind}`)));
      assert.equal(m.failed, 0, 'every face cut into triangles');
      assert.equal(m.open, 0, 'no open edges');
      if (kind === 'step') assert.equal(m.solids, r.solids, 'solids');
      // Chords inside curved faces: a little under, never far off.
      assert.ok(Math.abs(m.volume / r.volume - 1) < 0.01, `volume ${m.volume} vs ${r.volume}`);
      assert.ok(Math.abs(m.area / r.area - 1) < 0.015, `area ${m.area} vs ${r.area}`);
    });
  }
}

test('STEP assembly: one part placed twice, turned and moved like FreeCAD placed it', () => {
  const r = readStep(text('assembly.step'));
  assert.equal(r.solids.length, 3);
  // Part and instance names (the plate's second use has its own name).
  assert.deepEqual(r.solids.map((s) => s.name).sort(), ['Bracket', 'PlateA', 'PlateB']);
  const got = r.solids.map((s) => centroid(s.positions));
  for (const want of ref.assembly.centroids) {
    const best = Math.min(...got.map((g) => Math.hypot(g[0] - want[0], g[1] - want[1], g[2] - want[2])));
    assert.ok(best < 0.05, `centre ${want} (nearest ${best})`);
  }
});

test('STEP units: inches and metres become millimetres', () => {
  const base = text('cone.step');
  const mm = measure(readStep(base)).volume;
  // The same file in inches: a conversion-based unit of 25.4 mm.
  const unitLine = /#(\d+) = \( LENGTH_UNIT\(\) NAMED_UNIT\(\*\) SI_UNIT\(\.MILLI\.,\.METRE\.\) \);/.exec(base);
  assert.ok(unitLine, 'the millimetre unit');
  const inch = base.replace(unitLine[0], `#${unitLine[1]} = ( CONVERSION_BASED_UNIT('INCH',#9001) LENGTH_UNIT() NAMED_UNIT(#9002) );\n#9001 = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#9003);\n#9002 = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);\n#9003 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );`);
  const vi = measure(readStep(inch)).volume;
  assert.ok(Math.abs(vi / (mm * 25.4 ** 3) - 1) < 1e-6, `inch ${vi}`);
  const metre = base.replace(unitLine[0], `#${unitLine[1]} = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT($,.METRE.) );`);
  const vm = measure(readStep(metre)).volume;
  assert.ok(Math.abs(vm / (mm * 1e9) - 1) < 1e-6, `metre ${vm}`);
});

test('STEP careless writers: wrong plane directions and face senses still give a closed solid', () => {
  // Twelve triangles of a 40 mm cube whose planes all claim +Z and whose faces point any way.
  const p = [[-20, -20, -20], [20, -20, -20], [20, 20, -20], [-20, 20, -20], [-20, -20, 20], [20, -20, 20], [20, 20, 20], [-20, 20, 20]];
  const tris = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  let id = 1; const lines = [];
  const add = (s) => { lines.push(`#${id} = ${s};`); return id++; };
  const pts = p.map((q) => add(`CARTESIAN_POINT('',(${q.join(',')}))`));
  const vps = pts.map((q) => add(`VERTEX_POINT('',#${q})`));
  const faces = tris.map((t, k) => {
    const edges = [0, 1, 2].map((j) => { const a = t[j]; const b = t[(j + 1) % 3]; const dirn = add(`DIRECTION('',(1,0,0))`); const vec = add(`VECTOR('',#${dirn},1.)`); const line = add(`LINE('',#${pts[a]},#${vec})`); const e = add(`EDGE_CURVE('',#${vps[a]},#${vps[b]},#${line},.T.)`); return add(`ORIENTED_EDGE('',*,*,#${e},.T.)`); });
    const loop = add(`EDGE_LOOP('',(${edges.map((e) => `#${e}`).join(',')}))`);
    const bound = add(`FACE_OUTER_BOUND('',#${loop},.T.)`);
    const o = add(`CARTESIAN_POINT('',(0,0,0))`); const z = add(`DIRECTION('',(0,0,1))`); const x = add(`DIRECTION('',(1,0,0))`);
    const ax = add(`AXIS2_PLACEMENT_3D('',#${o},#${z},#${x})`); const pl = add(`PLANE('',#${ax})`);
    return add(`ADVANCED_FACE('',(#${bound}),#${pl},${k % 3 ? '.T.' : '.F.'})`);
  });
  const shell = add(`CLOSED_SHELL('',(${faces.map((f) => `#${f}`).join(',')}))`);
  add(`MANIFOLD_SOLID_BREP('cube',#${shell})`);
  const file = `ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
  const r = readStep(file);
  const m = measure(r);
  assert.equal(m.open, 0);
  assert.ok(Math.abs(m.volume - 64000) < 1e-6, `volume ${m.volume}`);
  assert.equal(r.solids[0].name, 'cube');
});

test('Part 21 reader: strings, encodings, complex instances, comments', () => {
  const { data } = parsePart21("ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n/* a comment */\n#1 = PRODUCT('It''s \\X2\\D55CAE00\\X0\\','x','',(#2));\n#2 = ( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) );\n#3 = MEASURE(LENGTH_MEASURE(2.5E1),$,*);\nENDSEC;\nEND-ISO-10303-21;\n");
  assert.equal(data.get(1).args[0], "It's 한글");
  assert.deepEqual(data.get(2).parts.SI_UNIT, [{ e: 'MILLI' }, { e: 'METRE' }]);
  assert.deepEqual(data.get(3).args, [{ t: 'LENGTH_MEASURE', v: 25 }, null, undefined]);
});

test('CAD files by extension; damaged and empty files are refused', () => {
  assert.equal(cadKind('Part.STEP'), 'step');
  assert.equal(cadKind('a.stp'), 'step');
  assert.equal(cadKind('b.iges'), 'iges');
  assert.equal(cadKind('c.IGS'), 'iges');
  assert.equal(cadKind('d.stl'), null);
  assert.throws(() => readCad('x.step', 'not a step file'), /cad\.notStep/);
  assert.throws(() => readCad('x.step', 'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n#1 = PRODUCT(\'a\',\'b\',\'\',());\nENDSEC;\n'), /cad\.noSolids/);
  assert.throws(() => readCad('x.iges', 'hello'), /cad\.notIges/);
  const r = readCad('cone.step', text('cone.step'));
  assert.equal(r.solids.length, 1);
  assert.ok(r.solids[0].positions.length > 0);
});
