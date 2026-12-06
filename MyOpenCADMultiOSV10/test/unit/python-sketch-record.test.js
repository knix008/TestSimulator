// Recording sketch edits as macro lines (src/py/record-sketch.js): what the user drew and constrained becomes
// sketch.addGeometry / sketch.addConstraint lines (Python and JavaScript); replaying them gives the same sketch.
// Python runs in replay mode here (no WebAssembly stack switching needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { headlessEnv, pythonSources, root } from './python-helpers.mjs';
import { createPyHost, geometryList } from '../../src/py/host.js';
import { startPython, replayHostCall } from '../../src/py/runtime.js';
import { sketchSteps, pySketchEdit, jsSketchEdit } from '../../src/py/record-sketch.js';
import { createSketchGeometry, cloneSketch, addLine, addCircle, addArc, addRelation, addConstraint, dimensionFor, solveSketch, analyse, removeEntities, byId, ORIGIN } from '../../src/cad/sketch.js';

/** What the user did in the sketcher: a closed rectangle drawn as a chain (shared corners) from the origin,
 * horizontal / vertical relations, a length and a height, a circle with a diameter and an arc. */
function userEdit(before) {
  const s = cloneSketch(before);
  const l0 = addLine(s, 0, 0, 30, 0, { from: ORIGIN });
  const l1 = addLine(s, 0, 0, 30, 12, { from: l0.p2 });
  const l2 = addLine(s, 0, 0, 0, 12, { from: l1.p2 });
  addLine(s, 0, 0, 0, 0, { from: l2.p2, to: l0.p1 });
  addRelation(s, 'horizontal', [l0.id]);
  addRelation(s, 'horizontal', [l2.id]);
  addRelation(s, 'vertical', [l1.id]);
  for (const ids of [[l0.id], [l1.id]]) { const c = dimensionFor(s, ids); c.value = ids[0] === l0.id ? 40 : 15; addConstraint(s, c); }
  const circle = addCircle(s, 20, 7, 3);
  const d = dimensionFor(s, [circle.id]); d.value = 5; addConstraint(s, d);
  addArc(s, 10, 30, 4, 0, Math.PI / 2, { construction: true });
  solveSketch(s);
  return s;
}

const shape = (g) => geometryList(g).map((e) => ({
  type: e.type, construction: Boolean(e.construction),
  pts: ['p1', 'p2', 'c'].filter((k) => e[k]).map((k) => [byId(g, e[k]).x, byId(g, e[k]).y]).concat(e.type === 'point' ? [[e.x, e.y]] : []),
  r: e.r ?? null,
}));
function sameSketch(a, b) {
  const x = shape(a); const y = shape(b);
  assert.equal(x.length, y.length, 'geometry count');
  x.forEach((g, i) => {
    assert.equal(g.type, y[i].type, `geometry ${i} type`);
    assert.equal(g.construction, y[i].construction, `geometry ${i} construction`);
    if (g.r != null) assert.ok(Math.abs(g.r - y[i].r) < 1e-6, `geometry ${i} radius ${g.r} ≠ ${y[i].r}`);
    g.pts.forEach((p, k) => assert.ok(Math.hypot(p[0] - y[i].pts[k][0], p[1] - y[i].pts[k][1]) < 1e-6, `geometry ${i} point ${k}: ${p} ≠ ${y[i].pts[k]}`));
  });
  assert.equal(analyse(a).dof, analyse(b).dof, 'degrees of freedom');
}

let py = null;
async function python() {
  if (py) return py;
  const { loadPyodide } = await import(pathToFileURL(path.join(root, 'node_modules', 'pyodide', 'pyodide.mjs')).href);
  const env = headlessEnv();
  const host = createPyHost(env);
  const bridge = replayHostCall(host);
  const out = [];
  const session = await startPython(loadPyodide, {
    indexURL: `${path.join(root, 'node_modules', 'pyodide')}${path.sep}`, sources: pythonSources(), hostCall: bridge.call, out: (text) => out.push(text),
  });
  session.replay(bridge.take);
  py = { session, env, host, out };
  return py;
}

test('a sketch edit becomes addGeometry / addConstraint steps that replay to the same sketch', () => {
  const before = createSketchGeometry();
  const after = userEdit(before);
  const steps = sketchSteps(before, after);
  assert.ok(steps, 'the edit can be said as steps');
  assert.equal(steps.filter((s) => s.geo).length, 6, 'four lines, a circle and an arc');
  assert.ok(steps.some((s) => s.con?.type === 'Coincident'), 'shared corners become coincident ends');
  assert.ok(steps.some((s) => s.con?.type === 'Diameter' && s.con.args[1] === 5));
  const py = pySketchEdit('Sketch', before, after);
  assert.match(py, /^_sketch\.addGeometry\(Part\.LineSegment\(App\.Vector\(0, 0, 0\), App\.Vector\(40, 0, 0\)\)\)$/m);
  assert.match(py, /_sketch\.addGeometry\(Part\.ArcOfCircle\(.*\), True\)/);
  assert.match(py, /_sketch\.addConstraint\(Sketcher\.Constraint\('Horizontal', 0\)\)/);
  assert.match(py, /_sketch\.addConstraint\(Sketcher\.Constraint\('Coincident', -1, 1, 0, 1\)\)/);
  assert.match(jsSketchEdit('Sketch', before, after), /_sketch\.addConstraint\("Distance", 0, 40\);/);
  // Nothing changed: no lines.
  assert.equal(pySketchEdit('Sketch', after, after), '');
});

test('edits the steps cannot say (a deleted curve) are recorded as the whole geometry', () => {
  const before = userEdit(createSketchGeometry());
  const after = cloneSketch(before);
  removeEntities(after, [geometryList(after).at(-1).id]);
  assert.equal(sketchSteps(before, after), null);
  assert.match(pySketchEdit('Sketch', before, after), /^_sketch\.Geometry = \{/m);
  assert.match(jsSketchEdit('Sketch', before, after), /app\.doc\(\)\.setProp\("Sketch", 'Geometry', \{/);
});

test('recorded JavaScript lines replay through app.sketch(name) to the same sketch', async () => {
  const before = createSketchGeometry();
  const after = userEdit(before);
  const env = headlessEnv();
  const host = createPyHost(env);
  const doc = await env.newDocument('Js');
  doc.addObject('sketch', { name: 'Sketch', props: { Geometry: cloneSketch(before) } });
  const id = host.idOf(doc);
  const app = {
    sketch: (name) => ({
      addGeometry: (geo, construction = false) => host.ops['sketch.addGeometry']({ id, name, geos: [{ ...geo, construction: Boolean(construction || geo.construction) }] })[0],
      addConstraint: (type, ...args) => host.ops['sketch.addConstraint']({ id, name, list: [{ type, args }] })[0],
    }),
    doc: () => doc,
  };
  new Function('app', jsSketchEdit('Sketch', before, after))(app);
  sameSketch(doc.get('Sketch').props.Geometry, after);
});

test('recorded Python lines replay through the Sketcher API to the same sketch (and the whole-geometry form too)', { timeout: 180000 }, async () => {
  const { session, env } = await python();
  const before = createSketchGeometry();
  const after = userEdit(before);
  const run = async (code) => { const r = await session.run(code, { filename: 'recorded.py', fresh: true }); assert.equal(r.ok, true, r.error); };
  await run("doc = App.newDocument('Rec')\ndoc.addObject('Sketcher::SketchObject', 'Sketch')");
  await run(pySketchEdit('Sketch', before, after));
  const doc = env.state.active;
  sameSketch(doc.get('Sketch').props.Geometry, after);
  // Then a curve deleted: the whole geometry, exactly.
  const later = cloneSketch(after);
  removeEntities(later, [geometryList(later).at(-1).id]);
  await run(pySketchEdit('Sketch', after, later));
  sameSketch(doc.get('Sketch').props.Geometry, later);
});
