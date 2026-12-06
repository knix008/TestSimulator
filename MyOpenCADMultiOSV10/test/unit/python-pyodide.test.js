// Python scripting end to end under Node: the real Python (Pyodide from node_modules) with the program's
// modules, talking to the host over a headless program. Scripts wait on the program with WebAssembly stack
// switching; Node versions that keep it behind a flag run these tests again in a child with the flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { headlessEnv, nodeHasJspi, startNodePython } from './python-helpers.mjs';
import { CadDocument } from '../../src/core/document.js';
import { rep } from '../../src/cad/kernel.js';
import { pyCreate, pySetProp, pyMacro, pyCommand } from '../../src/py/record.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

if (!nodeHasJspi() && !process.env.MYOPENCAD_PY_CHILD) {
  test('Python under Node (run again with WebAssembly stack switching)', { timeout: 600000 }, () => {
    const r = spawnSync(process.execPath, ['--experimental-wasm-jspi', '--test-reporter=tap', fileURLToPath(import.meta.url)], { encoding: 'utf8', timeout: 590000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')), MYOPENCAD_PY_CHILD: '1' } });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    const failed = out.split('\n').filter((l) => /^\s*not ok /.test(l));
    assert.equal(r.status, 0, `the Python tests failed:\n${failed.join('\n')}\n${out.slice(-4000)}`);
    assert.match(out, /# pass [1-9]/);
  });
} else {
  let py = null;
  const session = async () => { py ??= await startNodePython(); return py; };
  /** Runs a script (exec mode) and fails with its traceback. */
  const run = async (code, options = {}) => {
    const { session: s } = await session();
    const r = await s.run(code, { filename: '<test>', ...options });
    if (!r.ok && !options.allowError) assert.fail(r.error);
    return r;
  };
  const printed = async () => { const { out } = await session(); const text = out.map((o) => o.text).join('\n'); out.length = 0; return text; };

  test('Python starts with the modules and can wait on the program', { timeout: 120000 }, async () => {
    const { session: s } = await session();
    assert.equal(s.canWait, true);
    await run('import App, Gui, Part, Sketcher, Mesh, Draft, Spreadsheet, Units\nprint(App.Version()[0], len(App.supportedTypes()) > 200)');
    assert.match(await printed(), /^1 True$/m);
  });

  test('a script makes a box, cuts a cylinder, changes a property, recomputes and checks the volume', { timeout: 120000 }, async () => {
    const { env } = await session();
    await run(`
doc = App.newDocument('Cut')
box = doc.addObject('Part::Box', 'Box')
box.Length = 30
box.Width = '2 cm'
box.Height = Units.Quantity(10, 'mm')
cyl = doc.addObject('Part::Cylinder', 'Hole')
cyl.Radius = 4
cyl.Height = 40
cyl.Placement = App.Placement(App.Vector(15, 10, -5), App.Rotation())
cut = doc.addObject('Part::Cut', 'Cut')
cut.Base = box
cut.Tool = cyl
doc.recompute()
v1 = cut.Shape.Volume
box.Height = 20                      # a property changed: the cut follows after recompute
doc.recompute()
v2 = cut.Shape.Volume
print(round(v1, 4), round(v2, 4), cut.Shape.ShapeType, box.Width, box.Length.Value, box.TypeId)
assert not box.ViewObject.Visibility and not cyl.ViewObject.Visibility   # the inputs are hidden
`);
    const [v1, v2, type, width, , length, typeId] = (await printed()).trim().split(/\s+/);
    near(Number(v1), 30 * 20 * 10 - Math.PI * 16 * 10, 1e-6);
    near(Number(v2), 30 * 20 * 20 - Math.PI * 16 * 20, 1e-6);
    assert.equal(type, 'Solid');
    assert.equal(width, '20');
    assert.equal(length, '30.0');
    assert.equal(typeId, 'Part::Box');
    const doc = env.state.active;
    assert.deepEqual(doc.order, ['Box', 'Hole', 'Cut']);
    near(doc.shapeInfo('Cut').Volume, 30 * 20 * 20 - Math.PI * 16 * 20, 1e-6);
  });

  test('Part shapes in Python: booleans, fillets, topology, moves, Part.show and file export', { timeout: 120000 }, async () => {
    const { env } = await session();
    await run(`
App.newDocument('Shapes')
b = Part.makeBox(20, 20, 10)
h = Part.makeCylinder(4, 30, App.Vector(10, 10, -5))
s = b.cut(h)
f = s.makeFillet(1, b.Edges[:4])
assert len(b.Faces) == 6 and len(b.Edges) == 12 and len(b.Vertexes) == 8
assert f.Volume < s.Volume
bb = s.BoundBox
assert abs(bb.XLength - 20) < 1e-6 and abs(bb.ZMax - 10) < 1e-6
s.translate(App.Vector(0, 0, 5))
assert abs(s.BoundBox.ZMin - 5) < 1e-6
w = Part.makePolygon([App.Vector(0, 0, 0), App.Vector(10, 0, 0), App.Vector(10, 5, 0)], True)
face = Part.Face(w)
assert abs(face.Area - 25) < 1e-6
solid = face.extrude(App.Vector(0, 0, 2))
assert abs(solid.Volume - 50) < 1e-6
u = Part.makeSphere(2).fuse(Part.makeSphere(2, App.Vector(3, 0, 0)))
assert u.ShapeType == 'Solid'
obj = Part.show(s, 'Result')
App.ActiveDocument.recompute()
print(obj.TypeId, round(obj.Shape.Volume, 3))
s.exportStep('result.step')
pts, tris = Part.makeBox(1, 1, 1).tessellate(0.1)
print(len(tris))
`);
    const text = await printed();
    assert.match(text, /^Part::Feature (\d+\.\d+)$/m);
    near(Number(/Part::Feature (\S+)/.exec(text)[1]), 4000 - Math.PI * 16 * 10, 1e-6);
    assert.match(text, /^12$/m);
    assert.ok(env.state.files.has('result.step'));
  });

  test('sketches in Python: geometry, constraints and a pad from the sketch', { timeout: 120000 }, async () => {
    await run(`
doc = App.newDocument('Sketchy')
sk = doc.addObject('Sketcher::SketchObject', 'Sketch')
V = App.Vector
lines = [Part.LineSegment(V(0, 0, 0), V(10, 0, 0)), Part.LineSegment(V(10, 0, 0), V(10, 5, 0)),
         Part.LineSegment(V(10, 5, 0), V(0, 5, 0)), Part.LineSegment(V(0, 5, 0), V(0, 0, 0))]
assert sk.addGeometry(lines) == [0, 1, 2, 3]
C = Sketcher.Constraint
sk.addConstraint([C('Coincident', 0, 2, 1, 1), C('Coincident', 1, 2, 2, 1), C('Coincident', 2, 2, 3, 1), C('Coincident', 3, 2, 0, 1),
                  C('Horizontal', 0), C('Horizontal', 2), C('Vertical', 1), C('Vertical', 3), C('Coincident', 0, 1, -1, 1)])
i = sk.addConstraint(C('DistanceX', 0, 40))
sk.addConstraint(C('DistanceY', 1, 15))
assert sk.solve() == 0 and sk.DegreesOfFreedom == 0, sk.DegreesOfFreedom
sk.setDatum(i, 50)
hole = sk.addGeometry(Part.Circle(V(25, 7, 0), V(0, 0, 1), 3))
sk.addConstraint(C('Radius', hole, 3))
assert sk.GeometryCount == 5 and sk.ConstraintCount == 12
body = doc.addObject('PartDesign::Body', 'Body')
pad = doc.addObject('PartDesign::Pad', 'Pad')
pad.Profile = sk
pad.Length = 6
body.addObject(sk)
body.addObject(pad)
doc.recompute()
print(round(pad.Shape.Volume, 3))
`);
    near(Number((await printed()).trim()), 50 * 15 * 6 - Math.PI * 9 * 6, 1e-5);
  });

  test('spreadsheets, expressions, Draft objects, groups, meshes and transactions', { timeout: 120000 }, async () => {
    await run(`
doc = App.newDocument('Mixed')
sh = doc.addObject('Spreadsheet::Sheet', 'Sheet')
sh.set('A1', '12')
sh.setAlias('A1', 'size')
box = doc.addObject('Part::Box', 'Box')
box.setExpression('Length', 'Sheet.size * 2')
doc.recompute()
assert sh.get('A1') == 12 and sh.size == 12
assert box.Length == 24, box.Length
rect = Draft.make_rectangle(40, 20)
circ = Draft.make_circle(5, placement=App.Placement(App.Vector(20, 10, 0), App.Rotation()))
Draft.move(circ, App.Vector(5, 0, 0))
assert circ.Placement.Base == App.Vector(25, 10, 0)
Draft.rotate(rect, 90)
arr = Draft.make_ortho_array(circ, App.Vector(12, 0, 0), App.Vector(0, 12, 0), App.Vector(0, 0, 0), 3, 2, 1)
g = doc.addObject('App::DocumentObjectGroup', 'Group')
g.addObject(rect)
assert [o.Name for o in g.Group] == [rect.Name]
m = Mesh.Mesh(Part.makeBox(2, 3, 4).tessellate(0.1))
assert m.CountFacets == 12 and abs(m.Volume - 24) < 1e-6
mo = Mesh.show(m, 'Brick')
doc.openTransaction('two')
a = doc.addObject('Part::Sphere', 'Ball')
b = doc.addObject('Part::Cone', 'Cone')
doc.commitTransaction()
n = len(doc.Objects)
doc.undo()
assert len(doc.Objects) == n - 2
doc.redo()
assert len(doc.Objects) == n
doc.recompute()
print(len(doc.Objects), arr.TypeId, mo.TypeId, round(rect.Placement.Rotation.getYawPitchRoll()[0], 6))
`);
    assert.match((await printed()).trim(), /^\d+ Draft::Array Mesh::Feature 90\.0$/);
  });

  test('vectors, rotations, placements, matrices and quantities behave like the usual scripting types', { timeout: 120000 }, async () => {
    await run(`
import math
V, R, P, M = App.Vector, App.Rotation, App.Placement, App.Matrix
v = V(1, 2, 3)
assert v + V(1, 1, 1) == V(2, 3, 4) and v * 2 == V(2, 4, 6) and v.dot(V(1, 0, 0)) == 1
assert V(1, 0, 0).cross(V(0, 1, 0)) == V(0, 0, 1) and abs(V(3, 4, 0).Length - 5) < 1e-12
r = R(V(0, 0, 1), 90)
assert r.multVec(V(1, 0, 0)).isEqual(V(0, 1, 0), 1e-9) and abs(r.Angle - math.pi / 2) < 1e-12
assert R(90, 0, 0).isSame(r)
p = P(V(10, 0, 0), r)
assert p.multVec(V(1, 0, 0)).isEqual(V(10, 1, 0), 1e-9)
assert (p * p.inverse()).isIdentity(1e-9)
m = p.toMatrix()
assert m.multVec(V(1, 0, 0)).isEqual(V(10, 1, 0), 1e-9) and (m * m.inverse()).isUnity(1e-9)
q = Units.Quantity('1 ft 3 in')
assert abs(q - 381) < 1e-9 and q.Unit.Name == 'mm' and abs(q.getValueAs('in') - 15) < 1e-9
assert abs(Units.Quantity('90 °') - 90) < 1e-12 and str(Units.Quantity(2, 'cm')) == '20 mm'
print('ok')
`);
    assert.equal((await printed()).trim(), 'ok');
  });

  test('the console: last value printed, tracebacks with line numbers, completion and complete input', { timeout: 120000 }, async () => {
    const { session: s } = await session();
    await run('x = 6 * 7\nx', { mode: 'console', filename: '<console>' });
    assert.equal((await printed()).trim(), '42');
    const bad = await run('a = 1\nb = 2\nApp.ActiveDocument.getObject("Box").NoSuchProperty', { mode: 'console', filename: '<console>', allowError: true });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /File "<console>", line 3/);
    assert.match(bad.error, /AttributeError: .*NoSuchProperty/);
    assert.ok(!bad.error.includes('/myapp/'), 'the bridge\'s own frames are left out');
    const syntax = await run('def f(:\n  pass', { allowError: true });
    assert.match(syntax.error, /SyntaxError/);
    assert.equal(s.isComplete('for i in range(3):'), false);
    assert.equal(s.isComplete('for i in range(3):\n    print(i)'), false, 'a block waits for an empty line');
    assert.equal(s.isComplete('for i in range(3):\n    print(i)\n'), true);
    assert.equal(s.isComplete('x = (1,'), false);
    assert.equal(s.isComplete('x = 1\ny = 2'), true, 'several statements pasted at once');
    assert.ok((await s.complete('App.newDoc')).includes('App.newDocument'));
    assert.ok((await s.complete('Part.make')).includes('Part.makeBox'));
    assert.ok((await s.complete('Ske')).includes('Sketcher'));
    await run('bx = App.ActiveDocument.addObject("Part::Box", "CompleteMe")');
    assert.ok((await s.complete('bx.Len')).includes('bx.Length'), 'properties of document objects complete too');
  });

  test('Gui in Python: selection, the view, commands and an add-on command run from the program', { timeout: 120000 }, async () => {
    const { env, session: s } = await session();
    await run(`
doc = App.newDocument('Gui')
b = doc.addObject('Part::Box', 'Box')
doc.recompute()
Gui.Selection.clearSelection()
Gui.Selection.addSelection(b, 'Face2')
sel = Gui.Selection.getSelectionEx()
assert sel[0].Object == b and sel[0].SubElementNames == ('Face2',) and sel[0].SubObjects[0].ShapeType == 'Face'
assert Gui.Selection.getSelection() == [b]
Gui.activeView().viewIsometric()
Gui.SendMsgToActiveView('ViewFit')
Gui.runCommand('Std_ViewTop')
class Hello:
    def GetResources(self):
        return {'MenuText': 'Hello', 'ToolTip': 'Says hello', 'Pixmap': 'bulb'}
    def Activated(self):
        App.ActiveDocument.addObject('Part::Sphere', 'FromCommand')
Gui.addCommand('My_Hello', Hello())
class Bench(Gui.Workbench):
    MenuText = 'My bench'
    def Initialize(self):
        self.appendToolbar('Mine', ['My_Hello', 'Part_Box'])
Gui.addWorkbench(Bench())
`);
    assert.deepEqual(env.state.views.slice(-2).map((v) => v.action), ['iso', 'fit']);
    assert.equal(env.state.commands.at(-1), 'view.top');
    assert.equal(env.state.defined.at(-1).name, 'My_Hello');
    assert.deepEqual(env.state.workbenches.at(-1).toolbars, [{ name: 'Mine', items: ['My_Hello', 'Part_Box'] }]);
    const r = await s.invoke('My_Hello');
    assert.equal(r.ok, true, r.error);
    assert.ok(env.state.active.get('FromCommand'), 'the add-on command ran');
    // Gui.runCommand runs an added command in Python (no round trip to the program, which would wait on this script).
    const again = await s.run("Gui.runCommand('My_Hello')\nassert len(App.ActiveDocument.findObjects('Part::Sphere')) == 2", { mode: 'exec' });
    assert.equal(again.ok, true, again.error);
  });

  test('a recorded macro (Python) replays to the same document', { timeout: 120000 }, async () => {
    // What the user did, recorded as the app records it…
    const steps = [
      pyCreate('part.box', { Length: 25, Width: 12, Height: 8 }, 'Box'),
      pyCreate('part.cylinder', { Radius: 3, Height: 20, Placement: { base: [12, 6, -5], axis: [0, 0, 1], angle: 0 } }, 'Cylinder'),
      pyCreate('part.cut', { Base: 'Box', Tool: 'Cylinder' }, 'Cut'),
      pySetProp('part.box', 'Box', 'Height', 10),
      pySetProp('part.box', 'Box', 'ShapeColor', '#336699', { view: true }),
      pyCommand('view.fit'),
    ];
    const macro = pyMacro(steps, { date: 'test' });
    // …made directly in a document of its own…
    const direct = new CadDocument({ name: 'Direct' });
    direct.kernel = rep; direct.language = 'en';
    direct.addObject('part.box', { props: { Length: 25, Width: 12, Height: 10 } });
    direct.addObject('part.cylinder', { props: { Radius: 3, Height: 20, Placement: { base: [12, 6, -5], axis: [0, 0, 1], angle: 0 } } });
    direct.addObject('part.cut', { props: { Base: 'Box', Tool: 'Cylinder' } });
    await direct.recompute({ kernel: rep });
    // …and replayed by Python into a new document.
    const { env } = await session();
    await run("App.newDocument('Replay')");
    await run(macro, { filename: 'recorded.py', fresh: true });
    const doc = env.state.active;
    await doc.recompute({ kernel: rep });
    assert.deepEqual(doc.order, ['Box', 'Cylinder', 'Cut']);
    for (const n of doc.order) assert.equal(doc.get(n).type, direct.get(n).type, n);
    assert.deepEqual(doc.get('Box').props, direct.get('Box').props);
    assert.deepEqual(doc.get('Cylinder').props.Placement, direct.get('Cylinder').props.Placement);
    assert.deepEqual(doc.get('Cut').props, direct.get('Cut').props);
    assert.equal(doc.get('Box').view.ShapeColor, '#336699');
    near(doc.shapeInfo('Cut').Volume, direct.shapeInfo('Cut').Volume, 1e-9);
    assert.equal(env.state.commands.at(-1), 'view.fit');
  });

  test('errors from the program arrive as Python exceptions a script can catch', { timeout: 120000 }, async () => {
    await run(`
doc = App.newDocument('Errors')
try:
    doc.addObject('Part::NotAThing', 'X')
except ValueError as e:
    print('ValueError', 'unknown type' in str(e))
b = doc.addObject('Part::Box', 'Box')
try:
    b.Radius = 3
except AttributeError:
    print('AttributeError')
try:
    App.getDocument('Nope')
except NameError:
    print('NameError')
`);
    assert.equal((await printed()).trim(), 'ValueError True\nAttributeError\nNameError');
  });

  test('headless env keeps what the scripts did apart per test file', () => {
    assert.ok(headlessEnv().state.docs.length === 0);
  });
}
