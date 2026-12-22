// CPython (Pyodide) running scripts over the program's bpy: the real standard library, packages with C extensions, pip, and classes
// written in CPython registered as operators, panels, menus and nodes. Pyodide comes from node_modules; the packages it loads are
// kept there after the first time.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { loadPyodide } from 'pyodide';
import { BUILTIN_ADDONS, disableAddon, enableAddon } from '../../src/core/addons.js';
import { fireHandlers, handlers, useTimerClock } from '../../src/core/apphandlers.js';
import { createCPython } from '../../src/core/cpython.js';
import { TREE_TYPES, customLabel, newCustomTree } from '../../src/core/customnodes.js';
import { createDefaultScene, createDocument } from '../../src/core/doc.js';
import { addLink, createNode } from '../../src/core/nodes.js';
import { getOp, run, touch } from '../../src/core/ops.js';
import { createPythonConsole, pythonRuntime, runPython, setPythonRuntime } from '../../src/core/python.js';

let runtime = null;
before(async () => {
  const pyodide = await loadPyodide({ stdout: () => {}, stderr: () => {} });
  runtime = createCPython(pyodide);
  setPythonRuntime(runtime);
});
after(() => setPythonRuntime(null));
const scene = () => { const doc = createDefaultScene(); return { doc, ctx: { doc } }; };
const ok = (ctx, code) => { const r = runPython(ctx, code); assert.ok(r.ok, r.error); return r.output; };

describe('CPython', () => {
  test('scripts run on CPython 3.14 with its own standard library, and change the scene through bpy', () => {
    const { doc, ctx } = scene();
    assert.equal(pythonRuntime(), runtime);
    const out = ok(ctx, `
import sys, json, statistics, dataclasses, bpy
from mathutils import Vector
print(sys.implementation.name, sys.version_info[:2])
@dataclasses.dataclass
class Spot:
    x: float
    y: float
spots = [Spot(i, i * i) for i in range(4)]
print(json.dumps([dataclasses.asdict(s) for s in spots[:2]]), statistics.mean(s.y for s in spots))
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, location=(1, 2, 3))
ball = bpy.context.active_object
ball.location[2] = 4.0
ball.location += Vector((1, 0, 0))
ball.scale = [2.0] * 3
print(ball.name, tuple(ball.location), len(bpy.data.objects), isinstance(ball, bpy.types.Object), isinstance(ball, bpy.types.Mesh))
`);
    assert.deepEqual(out, ['cpython (3, 14)', '[{"x": 0, "y": 0}, {"x": 1, "y": 1}] 3.5', 'UV Sphere (2.0, 2.0, 4.0) 4 True False']);
    const ball = doc.objects.find((o) => o.name === 'UV Sphere');
    assert.deepEqual([ball.location, ball.scale], [[2, 2, 4], [2, 2, 2]]);
  });

  test('operators, panels and menus written in CPython are registered, with properties, reports, poll and invoke', () => {
    const { doc, ctx } = scene();
    const reports = [];
    ctx.report = (kind, en) => reports.push([kind, en]);
    ok(ctx, `
import bpy
class Lift(bpy.types.Operator):
    """Moves the active object up"""
    bl_idname = "object.cp_lift"
    bl_label = "Lift"
    height: bpy.props.FloatProperty(name="Height", default=1.5, min=0.0)
    @classmethod
    def poll(cls, context):
        return context.active_object is not None
    def helper(self):
        return self.height * 2
    def execute(self, context):
        context.active_object.location.z += self.helper()
        self.report({'INFO'}, "lifted %.1f" % self.height)
        return {'FINISHED'}
class Ask(bpy.types.Operator):
    bl_idname = "object.cp_ask"
    bl_label = "Ask"
    def invoke(self, context, event):
        self.report({'WARNING'}, event.type)
        return {'CANCELLED'}
class Tools(bpy.types.Panel):
    bl_idname = "VIEW3D_PT_cp_tools"
    bl_label = "CPython Tools"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "Tool"
    def draw(self, context):
        row = self.layout.row()
        row.label(text="Active: " + context.active_object.name)
        row.operator("object.cp_lift")
for c in (Lift, Ask, Tools):
    bpy.utils.register_class(c)
bpy.ops.object.cp_lift(height=0.5)
`);
    const cube = doc.objects.find((o) => o.name === 'Cube');
    assert.equal(cube.location[2], 1);
    assert.equal(run(ctx, 'object.cp_lift', { height: 2 }), 'FINISHED');
    assert.equal(cube.location[2], 5);
    assert.deepEqual(reports, [['INFO', 'lifted 0.5'], ['INFO', 'lifted 2.0']]);
    assert.deepEqual(getOp('object.cp_lift').props.map((p) => [p.name, p.def, p.min]), [['height', 1.5, 0]]);
    assert.equal(run(ctx, 'object.cp_ask'), 'CANCELLED');
    assert.deepEqual(reports.at(-1), ['INFO', 'NONE']);
    doc.activeId = null;
    assert.throws(() => run(ctx, 'object.cp_lift'), /cannot run in this context/, 'poll() of the class decides');
  });

  test('errors cross both ways with their types: KeyError, AttributeError for hasattr, and the line of the script', () => {
    const { ctx } = scene();
    const out = ok(ctx, `
import bpy
try:
    bpy.data.objects['Nothing']
except KeyError as e:
    print('KeyError', e)
print(hasattr(bpy.context.active_object, 'no_such_thing'), getattr(bpy.context.active_object, 'no_such_thing', 'fallback'))
`);
    assert.deepEqual(out, ["KeyError 'Nothing'", 'False fallback']);
    const r = runPython(ctx, 'import bpy\n\nx = 1\nbpy.data.objects["Nope"].location = (0, 0, 1)\n');
    assert.equal(r.ok, false);
    assert.match(r.error, /^line 4: /);
    const bad = runPython(ctx, 'def f(:\n  pass');
    assert.match(bad.error, /^line 1: SyntaxError/);
  });

  test('a package with C extensions (numpy) is loaded when a script imports it, and its values go into the scene', async () => {
    const { doc, ctx } = scene();
    const code = 'import numpy as np\nimport bpy\no = bpy.data.objects["Cube"]\nv = np.array(o.location) + np.array([1.5, 0, 2])\no.location = v\nprint(type(v).__name__, np.linalg.norm(np.ones(4)))';
    assert.deepEqual(runtime.missing(code), ['numpy']);
    assert.match(runPython(ctx, code).error, /numpy is not loaded yet/);
    assert.deepEqual(await runtime.prepare(code), ['numpy']);
    assert.deepEqual(runtime.missing(code), []);
    assert.deepEqual(ok(ctx, code), ['ndarray 2.0']);
    assert.deepEqual(doc.objects.find((o) => o.name === 'Cube').location, [1.5, 0, 2]);
  });

  test('pip installs through micropip, and what it installed is listed and can be imported', async () => {
    const { ctx } = scene();
    await runtime.pip.install('six');
    assert.ok((await runtime.pip.list()).some((p) => p.name === 'six' && p.version));
    assert.deepEqual(ok(ctx, 'import six\nprint(six.PY3)'), ['True']);
  });

  test('the console keeps its names from line to line and shows values as Python does', () => {
    const { ctx } = scene();
    const c = createPythonConsole(ctx);
    assert.deepEqual(c.run('import bpy; names = [o.name for o in bpy.data.objects]').output, []);
    assert.deepEqual(c.run('sorted(names)').output, ["['Camera', 'Cube', 'Light']"]);
    assert.deepEqual(c.run('2 ** 100').output, ['1267650600228229401496703205376']);
    assert.match(c.run('undefined_name').error, /NameError: name 'undefined_name' is not defined/);
  });

  test('an add-on of the user\'s runs on CPython: its bl_info, its node tree classes, init() and update() driving the scene', () => {
    const { doc, ctx } = scene();
    const mine = { ...BUILTIN_ADDONS.find((a) => a.id === 'node_number_tree'), id: 'cp_numbers', builtin: false };
    try {
      const ops = enableAddon(ctx, mine);
      assert.deepEqual(ops, []);
      assert.equal(TREE_TYPES.get('NumberTreeType').label, 'Number Nodes');
      const tree = newCustomTree(doc, 'NumberTreeType');
      const [v, m, o] = ['NumberValueNode', 'NumberMathNode', 'NumberObjectNode'].map((type, i) => createNode(type, i * 220, 0));
      tree.graph.nodes.push(v, m, o);
      touch(ctx);
      Object.assign(v.values, { value: 3 });
      Object.assign(m.values, { operation: 'MULTIPLY', B: 2 });
      addLink(tree.graph, v.id, 'Value', m.id, 'A');
      addLink(tree.graph, m.id, 'Result', o.id, 'Value');
      touch(ctx);
      assert.deepEqual(doc.objects.find((x) => x.name === 'Cube').scale, [6, 6, 6]);
      assert.equal(customLabel(m), 'Multiply');
      assert.deepEqual(ok(ctx, 'import bpy\nt = bpy.data.node_groups[0]\nprint(type(t).__name__, type(t.nodes[0]).__name__, t.nodes[1].operation)'), ['NumberTree ValueNode MULTIPLY']);
    } finally {
      disableAddon('cp_numbers');
    }
    assert.equal(TREE_TYPES.size, 0);
  });

  test('handlers and timers of CPython functions are called by the program, and bpy.path names files', () => {
    const { doc, ctx } = scene();
    const queue = [];
    useTimerClock({ set: (fn) => queue.push(fn), clear: () => {} });
    const said = [];
    ctx.print = (line) => said.push(line);
    try {
      ok(ctx, `
import bpy
from bpy.app.handlers import persistent
@persistent
def heard(scene, depsgraph):
    print('frame', scene.frame_current)
bpy.app.handlers.frame_change_post.append(heard)
count = [0]
def tick():
    count[0] += 1
    print('tick', count[0])
    return 0.1 if count[0] < 3 else None
bpy.app.timers.register(tick, first_interval=0.5)
print(bpy.path.display_name('my_blend_file.blend'), bpy.path.basename('//textures/wood.png'), bpy.path.ensure_ext('out', '.png'))
`);
      doc.frame = 12;
      fireHandlers('frame_change_post', ctx, 'scene');
      while (queue.length) queue.shift()();
      assert.deepEqual(said, ['frame 12', 'tick 1', 'tick 2', 'tick 3']);
    } finally {
      handlers.frame_change_post.length = 0;
      useTimerClock({ set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) });
    }
    assert.deepEqual(ok({ doc: createDocument() }, "import bpy\nprint(bpy.path.display_name('my_blend_file.blend'), bpy.path.basename('//textures/wood.png'), bpy.path.ensure_ext('out', '.png'))"), ['My Blend File wood.png out.png']);
  });

  test('with no runtime set, the interpreter of this program runs scripts again, with the same reports, poll, handlers and types', () => {
    const { doc, ctx } = scene();
    const reports = [];
    ctx.report = (kind, en) => reports.push([kind, en]);
    setPythonRuntime(null);
    try {
      const out = ok(ctx, `
import sys, bpy
print(sys.version)
class Nudge(bpy.types.Operator):
    bl_idname = "object.bi_nudge"
    bl_label = "Nudge"
    @classmethod
    def poll(cls, context):
        return context.active_object is not None
    def execute(self, context):
        context.active_object.location.x += 1
        self.report({'INFO'}, "nudged")
        return {'FINISHED'}
bpy.utils.register_class(Nudge)
def heard(scene):
    print('heard', scene.frame_current)
bpy.app.handlers.depsgraph_update_post.append(heard)
o = bpy.context.active_object
print(isinstance(o, bpy.types.Object), isinstance(o, bpy.types.ID), isinstance(o.data, bpy.types.Mesh), isinstance(o, bpy.types.Light), bpy.path.basename('//a/b.png'))
`);
      assert.deepEqual(out, ['3.12 (My3DBlender subset)', 'True True True False b.png']);
      const said = [];
      ctx.print = (line) => said.push(line);
      run(ctx, 'object.bi_nudge');
      // The program fires it once for each state it draws (app.js).
      fireHandlers('depsgraph_update_post', ctx, 'scene');
      assert.deepEqual([doc.objects.find((o) => o.name === 'Cube').location[0], reports, said], [1, [['INFO', 'nudged']], ['heard 1']]);
      doc.activeId = null;
      assert.throws(() => run(ctx, 'object.bi_nudge'), /cannot run in this context/);
    } finally {
      handlers.depsgraph_update_post.length = 0;
      setPythonRuntime(runtime);
    }
  });
});
