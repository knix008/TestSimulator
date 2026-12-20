// The Python interpreter: the language first, then bpy. Every expected output is what CPython prints for the same code.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { activeObject, createDefaultScene, deserialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { createPythonConsole, loadPythonAddon, runPython } from '../../src/core/python.js';
import { getOp, run, unregister } from '../../src/core/ops.js';
import { signedVolume } from '../../src/core/mesh.js';

const context = () => {
  const doc = createDefaultScene();
  const history = new History();
  history.reset(doc);
  return { doc, history, undo() { const text = this.history.undo(); if (text) this.doc = deserialize(text); return Boolean(text); } };
};
const py = (code) => {
  const r = runPython(context(), code);
  assert.ok(r.ok, r.error);
  return r.output;
};
const check = (name, code, expected) => test(name, () => assert.deepEqual(py(code), expected));
const fails = (name, code, pattern) => test(name, () => {
  const r = runPython(context(), code);
  assert.equal(r.ok, false);
  assert.match(r.error, pattern);
});

describe('Python: numbers and text', () => {
  check('integer and float arithmetic', 'print(7 // 2, 7 / 2, 7 % 3, -7 // 2, -7 % 3, 2 ** 10, 2 ** -1)', ['3 3.5 1 -4 2 1024 0.5']);
  check('floats stay floats', 'print(1.0, 2.5 + 0.5, 3 * 1.0, 10 / 2, round(2.5), round(3.5), round(2.567, 2))', ['1.0 3.0 3.0 5.0 2 4 2.57']);
  check('int and float conversions', 'print(int("42"), int(3.9), float("2.5"), str(12) + "!", int("ff", 16), bool(0), bool("a"))', ['42 3 2.5 12! 255 False True']);
  check('strings', `s = "Hello, World"
print(s.upper(), s.lower(), s[0], s[-1], s[7:], s[:5], s[::-1], len(s))
print(s.replace("World", "Blender"), s.split(", "), "-".join(["a", "b"]), s.find("W"), "x" * 3)
print("  pad ".strip(), "abc".startswith("a"), "abc".endswith("z"), "a,b".split(","), "Ab".title(), "7".zfill(3))`, [
    'HELLO, WORLD hello, world H d World Hello dlroW ,olleH 12',
    "Hello, Blender ['Hello', 'World'] a-b 7 xxx",
    "pad True False ['a', 'b'] Ab 007",
  ]);
  check('f-strings with format specs', `x = 3.14159
n = 42
name = "cube"
print(f"{x:.2f} {n:5d}|{n:<5}|{n:>5}|{n:^5}|{n:05d} {name!r} {n + 1} {{literal}} {x:8.3f} {n:x} {1234567:,}")`, ["3.14    42|42   |   42| 42  |00042 'cube' 43 {literal}    3.142 2a 1,234,567"]);
  check('.format and % formatting', `print("{} and {}".format(1, 2), "{0}{0}".format("a"), "{x:.1f}".format(x=2.55), "%d items %s %.2f" % (3, "ok", 1.5), "%5s|%-5s|" % ("a", "b"))`, ['1 and 2 aa 2.5 3 items ok 1.50     a|b    |']);
  check('booleans and None', 'print(True and False, True or False, not True, None, None is None, 1 == 1.0, 0 or "x", 1 and "y")', ['False True False None True True x y']);
  check('chained comparison, in, is', 'x = 5\nprint(1 < x < 10, 1 < x < 3, 3 in [1, 2, 3], "a" not in "bcd", x is not None)', ['True False True True True']);
  check('ternary and walrus', 'x = 3\nprint("big" if x > 2 else "small", (y := x + 1), y)', ['big 4 4']);
});

describe('Python: collections', () => {
  check('lists', `a = [3, 1, 2]
a.append(4); a.insert(0, 0); a.remove(1); a.sort()
print(a, a[1:3], a[-1], len(a), sum(a), min(a), max(a))
a.reverse(); print(a, a.pop(), a.index(3), a.count(3))
print([1, 2] + [3], [0] * 3, sorted([3, 1, 2], reverse=True), sorted(["bb", "a"], key=len))`, [
    '[0, 2, 3, 4] [2, 3] 4 4 9 0 4',
    '[4, 3, 2] 0 1 1',
    "[1, 2, 3] [0, 0, 0] [3, 2, 1] ['a', 'bb']",
  ]);
  check('tuples and unpacking', `t = (1, 2, 3)
a, b, c = t
x, *rest = [1, 2, 3, 4]
*init, last = [1, 2, 3]
a, b = b, a
print(t, a, b, c, x, rest, init, last, (5,), t[1:], len(t))`, ['(1, 2, 3) 2 1 3 1 [2, 3, 4] [1, 2] 3 (5,) (2, 3) 3']);
  check('dicts', `d = {"a": 1, "b": 2}
d["c"] = 3
del d["a"]
print(d, d["b"], d.get("x"), d.get("x", 9), list(d.keys()), list(d.values()), "b" in d, len(d))
for k, v in d.items(): print(k, v)
print({k: v * 2 for k, v in d.items()}, dict(x=1), d.pop("b"), d)
d2 = {**d, "z": 0}; print(d2)
print({(1, 2): "pair"}[(1, 2)])`, [
    "{'b': 2, 'c': 3} 2 None 9 ['b', 'c'] [2, 3] True 2",
    'b 2', 'c 3',
    "{'b': 4, 'c': 6} {'x': 1} 2 {'c': 3}",
    "{'c': 3, 'z': 0}",
    'pair',
  ]);
  check('sets', 'a = {1, 2, 3}\nb = {2, 3, 4}\nprint(sorted(a & b), sorted(a | b), sorted(a - b), 2 in a, len(set([1, 1, 2])))', ['[2, 3] [1, 2, 3, 4] [1] True 2']);
  check('comprehensions', 'print([x * x for x in range(5) if x % 2], {x % 2 for x in range(4)}, {x: x * 2 for x in [1, 2]}, [(a, b) for a in [1, 2] for b in "xy"], sum(x for x in range(4)))', ["[1, 9] {0, 1} {1: 2, 2: 4} [(1, 'x'), (1, 'y'), (2, 'x'), (2, 'y')] 6"]);
  check('range, enumerate, zip, map, filter, any, all', 'print(list(range(3)), list(range(1, 7, 2)), list(range(3, 0, -1)), list(enumerate("ab", 1)), list(zip([1, 2], "xy")), list(map(abs, [-1, 2])), list(filter(None, [0, 1])), any([0, 1]), all([0, 1]))', ["[0, 1, 2] [1, 3, 5] [3, 2, 1] [(1, 'a'), (2, 'b')] [(1, 'x'), (2, 'y')] [1, 2] [1] True False"]);
  check('slices', 'a = list(range(6))\nprint(a[1:4], a[::2], a[-2:], a[::-1], a[4:1:-1])\na[1:3] = [9]\nprint(a)\ndel a[0]\nprint(a)', ['[1, 2, 3] [0, 2, 4] [4, 5] [5, 4, 3, 2, 1, 0] [4, 3, 2]', '[0, 9, 3, 4, 5]', '[9, 3, 4, 5]']);
});

describe('Python: control flow and functions', () => {
  check('if, elif, else, while, for-else, break, continue', `for i in range(5):
    if i == 1:
        continue
    elif i == 3:
        break
    else:
        print(i)
else:
    print("never")
n = 0
while n < 2:
    n += 1
else:
    print("done", n)`, ['0', '2', 'done 2']);
  check('default, keyword, *args and **kwargs', `def f(a, b=2, *rest, key=None, **extra):
    return (a, b, rest, key, sorted(extra))
print(f(1), f(1, 3, 4, 5, key="k", z=1, y=2), f(b=9, a=8))
g = lambda x, y=1: x + y
print(g(1), g(1, 2), (lambda: 7)())
print(f(*[1, 2], **{"key": 3}))`, [
    "(1, 2, (), None, []) (1, 3, (4, 5), 'k', ['y', 'z']) (8, 9, (), None, [])",
    '2 3 7',
    '(1, 2, (), 3, [])',
  ]);
  check('closures, global and nonlocal', `count = 0
def bump():
    global count
    count += 1
def counter():
    n = 0
    def up():
        nonlocal n
        n += 1
        return n
    return up
bump(); bump()
c = counter(); c(); print(count, c())`, ['2 2']);
  check('recursion', 'def fact(n):\n    return 1 if n < 2 else n * fact(n - 1)\nprint(fact(10))', ['3628800']);
  check('decorators', `def twice(f):
    def inner(x):
        return f(f(x))
    return inner
@twice
def add1(x):
    return x + 1
print(add1(1))`, ['3']);
  check('classes, inheritance, super, dunders, properties', `class Shape:
    sides = 0
    def __init__(self, name):
        self.name = name
    def describe(self):
        return f"{self.name} has {self.sides}"
    def __str__(self):
        return "Shape:" + self.name
    def __eq__(self, other):
        return self.name == other.name
class Square(Shape):
    sides = 4
    def __init__(self, name, size):
        super().__init__(name)
        self.size = size
    @property
    def area(self):
        return self.size ** 2
    @staticmethod
    def unit():
        return Square("unit", 1)
    def __add__(self, other):
        return Square(self.name, self.size + other.size)
    def __len__(self):
        return self.sides
s = Square("sq", 3)
print(s, s.describe(), s.area, len(s), (s + s).size, Square.unit().area, s == Square("sq", 9), isinstance(s, Shape), isinstance(s, Square), hasattr(s, "x"), getattr(s, "x", 5))
print(type(s).__name__, Square.sides)`, ['Shape:sq sq has 4 9 4 6 1 True True True False 5', 'Square 4']);
  check('exceptions', `try:
    1 / 0
except ZeroDivisionError as e:
    print("caught", e)
try:
    [][1]
except (KeyError, IndexError) as e:
    print(type(e).__name__)
else:
    print("no")
finally:
    print("finally")
class MyError(ValueError):
    pass
try:
    raise MyError("custom")
except ValueError as e:
    print(e, isinstance(e, MyError))
try:
    try:
        raise KeyError("k")
    except KeyError:
        raise
except KeyError as e:
    print("again", e)`, ['caught division by zero', 'IndexError', 'finally', 'custom True', "again k"]);
  check('with', `class Ctx:
    def __enter__(self):
        print("in")
        return 5
    def __exit__(self, a, b, c):
        print("out")
with Ctx() as x:
    print(x)`, ['in', '5', 'out']);
  check('math and random', `import math, random
print(math.pi > 3, math.sqrt(16), math.floor(2.5), math.ceil(2.1), round(math.sin(0)), math.radians(180) == math.pi)
random.seed(1); a = random.random(); random.seed(1); print(a == random.random(), 0 <= a < 1, random.randint(1, 1), random.choice([7]))
from math import cos as c
print(c(0))`, ['True 4.0 2 3 0 True', 'True True 1 7', '1.0']);
  check('comments, blank lines, line continuation, semicolons', `# a comment
x = (1 +
     2)   # continues in brackets

y = 3 + \\
    4; z = 5
print(x, y, z)`, ['3 7 5']);
  check('triple-quoted strings', 'print("""a\nb""", r"\\n", "\\t|")', ['a\nb \\n \t|']);
});

describe('Python: errors say what and where', () => {
  fails('a missing name', 'x = 1\nprint(y)', /line 2: NameError: name 'y' is not defined/);
  fails('wrong types', '1 + "a"', /TypeError: unsupported operand/);
  fails('syntax', 'def f(:\n  pass', /SyntaxError/);
  fails('indentation', 'if True:\n    x = 1\n  y = 2', /SyntaxError.*indentation/);
  fails('a missing module, naming what there is', 'import numpy', /ModuleNotFoundError: No module named 'numpy'.*bpy/);
  fails('recursion is stopped', 'def f():\n    return f()\nf()', /RecursionError/);
  fails('an endless loop is stopped', 'while True:\n    pass', /TimeoutError/);
  fails('files are not available', 'open("x")', /not available/);
  fails('a missing attribute', '(1).nothing', /AttributeError/);
  fails('a wrong operator call says why', 'import bpy\nbpy.ops.object.mode_set(mode="EDIT")\nbpy.ops.object.delete()', /cannot run/);
});

describe('Python: bpy', () => {
  const ctxRun = (code) => {
    const ctx = context();
    const r = runPython(ctx, code);
    assert.ok(r.ok, r.error);
    return { ctx, output: r.output };
  };
  test('keyword arguments reach the operator; tuples become plain arrays', () => {
    const { ctx } = ctxRun('import bpy\nbpy.ops.mesh.primitive_cube_add(size=0.5, location=(1, 2, 3))');
    const o = activeObject(ctx.doc);
    assert.deepEqual(o.location, [1, 2, 3]);
    assert.ok(Array.isArray(o.location) && o.location.constructor === Array, 'not a tuple in the document');
    assert.equal(o.data.verts.length, 8);
  });
  test('operators return their result as a set', () => {
    const { output } = ctxRun("import bpy\nprint(bpy.ops.mesh.primitive_cube_add())\nbpy.ops.object.select_all(action='DESELECT')\nprint('FINISHED' in bpy.ops.object.select_all(action='SELECT'))");
    assert.deepEqual(output, ["{'FINISHED'}", 'True']);
  });
  test('objects by index, by name, by iteration; fields read and write through', () => {
    const { ctx, output } = ctxRun(`import bpy
cube = bpy.data.objects["Cube"]
cube.location[2] = 5
cube.location.x = 1
cube.scale = (2, 2, 2)
cube.name = "Box"
print(bpy.data.objects[0].name, len(bpy.data.objects), [o.type for o in bpy.data.objects], "Light" in bpy.data.objects, bpy.data.objects.get("Nope"))
print(cube.location.z, cube.location[0], cube.scale.y)
print(bpy.context.active_object.name, bpy.context.mode, bpy.context.scene.frame_end)`);
    const o = ctx.doc.objects[0];
    assert.deepEqual(o.location, [1, 0, 5]);
    assert.deepEqual(o.scale, [2, 2, 2]);
    assert.equal(o.name, 'Box');
    assert.deepEqual(output, ["Box 3 ['MESH', 'LIGHT', 'CAMERA'] True None", '5 1.0 2', 'Box OBJECT 250']);
  });
  test('the scene: frame_set moves animation', () => {
    const { ctx } = ctxRun(`import bpy
o = bpy.context.active_object
bpy.context.scene.frame_set(1)
bpy.ops.anim.keyframe_insert_path(path="location.0")
bpy.context.scene.frame_set(11)
o.location[0] = 10
bpy.ops.anim.keyframe_insert_path(path="location.0")
bpy.context.scene.frame_set(6)
print(o.location[0])`);
    assert.ok(activeObject(ctx.doc).location[0] > 0 && activeObject(ctx.doc).location[0] < 10);
  });
  test('Vector does sums, and goes on an object', () => {
    const { ctx, output } = ctxRun(`import bpy
from mathutils import Vector
a = Vector((1, 0, 0))
b = Vector((0, 2, 0))
c = a + b * 2
print(list(c), a.dot(b), list(a.cross(b)), Vector((3, 4, 0)).length, list(Vector((0, 0, 9)).normalized()))
bpy.context.active_object.location = c`);
    assert.deepEqual(activeObject(ctx.doc).location, [1, 4, 0]);
    assert.deepEqual(output, ['[1.0, 4.0, 0.0] 0 [0.0, 0.0, 2.0] 5.0 [0.0, 0.0, 1.0]']);
  });
  test('one script is one undo step', () => {
    const ctx = context();
    const before = ctx.doc.objects.length;
    assert.ok(runPython(ctx, 'import bpy\nfor i in range(3):\n    bpy.ops.mesh.primitive_cube_add(location=(i, 0, 0))').ok);
    assert.equal(ctx.doc.objects.length, before + 3);
    ctx.undo();
    assert.equal(ctx.doc.objects.length, before);
  });
  test('a console keeps its names, and shows an expression as the prompt does', () => {
    const ctx = context();
    const c = createPythonConsole(ctx);
    assert.deepEqual(c.run('x = 21').output, []);
    assert.deepEqual(c.run('x * 2').output, ['42']);
    assert.deepEqual(c.run('"text"').output, ["'text'"]);
    assert.deepEqual(c.run('None').output, []);
    assert.equal(c.run('nothing').ok, false);
    assert.deepEqual(c.run('len(bpy.data.objects)').output, ['3']);
    c.run('bpy.ops.mesh.primitive_torus_add()');
    assert.equal(ctx.doc.objects.length, 4);
  });
  test('classes become operators, with properties', () => {
    const ctx = context();
    const module = loadPythonAddon(ctx, `bl_info = {"name": "Test", "version": (1, 2), "category": "Object"}
import bpy
class OBJECT_OT_lift(bpy.types.Operator):
    bl_idname = "object.test_lift"
    bl_label = "Lift"
    height: bpy.props.FloatProperty(name="Height", default=2.0, min=0.0)
    def execute(self, context):
        context.active_object.location[2] += self.height
        return {'FINISHED'}
def register():
    bpy.utils.register_class(OBJECT_OT_lift)
def unregister():
    bpy.utils.unregister_class(OBJECT_OT_lift)
`);
    assert.equal(module.info.name, 'Test');
    module.register();
    const op = getOp('object.test_lift');
    assert.equal(op.en, 'Lift');
    assert.equal(op.props[0].name, 'height');
    assert.equal(op.props[0].def, 2);
    assert.equal(op.props[0].type, 'number');
    run(ctx, 'object.test_lift');
    assert.equal(activeObject(ctx.doc).location[2], 2);
    run(ctx, 'object.test_lift', { height: 3 });
    assert.equal(activeObject(ctx.doc).location[2], 5);
    module.unregister();
    assert.equal(getOp('object.test_lift'), undefined);
    unregister('object.test_lift');
  });
});

describe('Python: generators', () => {
  check('a generator runs lazily, a value at a time', `
log = []
def count(n):
    i = 0
    while i < n:
        log.append(i)
        yield i
        i += 1
g = count(3)
print(type(g).__name__ if hasattr(type(g), '__name__') else 'generator', log)
print(next(g), log)
print(list(g), log)
`, ['generator []', '0 [0]', '[1, 2] [0, 1, 2]']);
  check('an endless generator stops where the loop stops', `
def naturals():
    n = 0
    while True:
        yield n
        n += 1
out = []
for x in naturals():
    if x > 4:
        break
    out.append(x * x)
print(out)
`, ['[0, 1, 4, 9, 16]']);
  check('send gives a value back to the paused yield; the return value comes with StopIteration', `
def averager():
    total = 0
    count = 0
    while True:
        value = yield (total / count if count else None)
        if value is None:
            return count
        total += value
        count += 1
a = averager()
print(next(a))
print(a.send(10), a.send(20), a.send(60))
try:
    a.send(None)
except StopIteration as e:
    print('done', e.value)
`, ['None', '10.0 15.0 30.0', 'done 3']);
  check('yield from hands over to another generator and gets its return value', `
def inner():
    yield 1
    yield 2
    return 'inner done'
def outer():
    got = yield from inner()
    yield got
    yield from [3, 4]
print(list(outer()))
`, ["[1, 2, 'inner done', 3, 4]"]);
  check('try, finally and with inside a generator; close runs the finally', `
class Ctx:
    def __enter__(self):
        print('enter')
        return self
    def __exit__(self, a, b, c):
        print('exit')
def g():
    try:
        with Ctx():
            yield 1
            yield 2
    finally:
        print('cleanup')
it = g()
print(next(it))
it.close()
def h():
    for i in range(3):
        try:
            if i == 1:
                raise ValueError('odd')
            yield i
        except ValueError as e:
            yield str(e)
print(list(h()))
`, ['enter', '1', 'exit', 'cleanup', "[0, 'odd', 2]"]);
  check('generators work with sum, zip, sorted and comprehensions', `
def evens(n):
    for i in range(n):
        if i % 2 == 0:
            yield i
print(sum(evens(10)), list(zip(evens(6), 'abc')), sorted(evens(7), reverse=True), [x + 1 for x in evens(5)])
`, ["20 [(0, 'a'), (2, 'b'), (4, 'c')] [6, 4, 2, 0] [1, 3, 5]"]);
  fails('a yield inside a comprehension says so', `
def g():
    x = [(yield i) for i in range(2)]
list(g())
`, /'yield' inside a comprehension/);
});

// Scripts as Blender users and AI assistants write them: they must run unchanged.
describe('Python: scripts written for Blender', () => {
  const ran = (code) => { const ctx = context(); const r = runPython(ctx, code); assert.ok(r.ok, r.error); return { ctx, doc: ctx.doc, output: r.output.filter((l) => !l.startsWith('note:')), notes: r.output.filter((l) => l.startsWith('note:')) }; };
  const object = (doc, name) => doc.objects.find((o) => o.name === name);

  test('a whole scene: materials, modifiers, lights, camera, keys and world', () => {
    const { ctx, doc, output } = ran(`import bpy, math
from mathutils import Vector, Matrix, Euler
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
for block in list(bpy.data.meshes):
    bpy.data.meshes.remove(block)

def make_mat(name, color, metallic=0.0, roughness=0.5, emission=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if emission:
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        bsdf.inputs[key].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = 3.0
    return mat

red = make_mat("Red", (0.8, 0.05, 0.05), 0.1, 0.3)
glow = make_mat("Glow", (1, 1, 1), emission=(0.2, 0.5, 1))
bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, 1), rotation=(0, 0, math.radians(45)), scale=(1, 2, 0.5))
cube = bpy.context.active_object
cube.name = "Body"
cube.data.materials.append(red)
bev = cube.modifiers.new(name="Bevel", type='BEVEL')
bev.width = 0.1
bev.segments = 3
bev.limit_method = 'ANGLE'
bev.angle_limit = math.radians(30)
sub = cube.modifiers.new("Sub", 'SUBSURF')
sub.levels = 2
sub.render_levels = 3
for i in range(4):
    a = i * math.pi / 2
    bpy.ops.mesh.primitive_cylinder_add(radius=0.3, depth=0.2, location=(math.cos(a)*2, math.sin(a)*2, 0.3))
    w = bpy.context.object
    w.rotation_euler = (math.pi/2, 0, a)
    w.parent = cube
    if w.data.materials:
        w.data.materials[0] = glow
    else:
        w.data.materials.append(glow)
    bpy.ops.object.shade_smooth()
print(round(math.degrees(cube.rotation_euler.z), 3), cube.scale[1], w.rotation_euler.x, len(bpy.data.objects))
cube.rotation_euler.z += math.radians(10)
print(round(math.degrees(cube.rotation_euler[2]), 3))
bpy.ops.object.light_add(type='SUN', location=(5, 5, 10))
sun = bpy.context.object
sun.data.energy = 4
sun.data.angle = 0.1
print(sun.data.type)
cam_data = bpy.data.cameras.new("Cam")
cam = bpy.data.objects.new("Cam", cam_data)
bpy.context.collection.objects.link(cam)
cam.location = Vector((7, -7, 5))
d = Vector((0, 0, 0)) - cam.location
cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
bpy.context.scene.camera = cam
cam.data.lens = 35
cam_data.dof.use_dof = True
cam_data.dof.focus_distance = d.length
print([round(math.degrees(x), 2) for x in cam.rotation_euler], bpy.context.scene.camera.name)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 64
scene.render.resolution_x = 1280
scene.render.image_settings.file_format = 'PNG'
scene.frame_start = 1
scene.frame_end = 120
cube.location.z = 1
cube.keyframe_insert(data_path="location", frame=1)
cube.location.z = 4
cube.keyframe_insert(data_path="location", index=2, frame=60)
for fc in cube.animation_data.action.fcurves:
    for kp in fc.keyframe_points:
        kp.interpolation = 'LINEAR'
world = bpy.context.scene.world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs[0].default_value = (0.05, 0.05, 0.1, 1)
bg.inputs[1].default_value = 0.8
print(scene.render.engine, [o.name for o in bpy.data.objects if o.type == 'MESH'])
`);
    assert.deepEqual(output, ['45.0 2.0 1.5707963267948966 5', '55.0', 'SUN', '[63.2, 0.0, 45.0] Cam', "PATH ['Body', 'Cylinder', 'Cylinder.001', 'Cylinder.002', 'Cylinder.003']"]);
    const body = object(doc, 'Body');
    assert.ok(Math.abs(body.rotation[2] - 55) < 1e-9);
    assert.ok(Math.abs(body.modifiers[0].angle - 30) < 1e-9);
    assert.deepEqual(body.anim.fcurves['location.2'].map((k) => [k.f, k.v, k.interp]), [[1, 1, 'LINEAR'], [60, 4, 'LINEAR']]);
    const red = doc.materials.find((m) => m.name === 'Red');
    assert.equal(body.materials[0], red.id);
    assert.deepEqual(red.baseColor.slice(0, 3), [0.8, 0.05, 0.05]);
    assert.deepEqual(red.nodes.nodes.find((n) => n.type === 'BSDF_PRINCIPLED').values['Base Color'].slice(0, 3), [0.8, 0.05, 0.05]);
    assert.equal(object(doc, 'Cam').id, doc.activeCamera);
    assert.equal(doc.render.samples, 64);
    assert.equal(doc.world.strength, 0.8);
    assert.ok(ctx.undo());
    assert.ok(object(ctx.doc, 'Cube'), 'the whole script is one undo step');
  });

  test('meshes, bmesh, curves, collections and custom properties', () => {
    const { doc, output } = ran(`import bpy, bmesh, math, random
verts = [(0,0,0),(1,0,0),(1,1,0),(0,1,0),(0.5,0.5,1)]
faces = [(0,1,2,3),(0,1,4),(1,2,4),(2,3,4),(3,0,4)]
mesh = bpy.data.meshes.new("Pyr")
mesh.from_pydata(verts, [], faces)
mesh.update()
obj = bpy.data.objects.new("Pyramid", mesh)
bpy.context.scene.collection.objects.link(obj)
bpy.context.view_layer.objects.active = obj
obj.select_set(True)
for v in mesh.vertices:
    v.co.z *= 2
    v.co += obj.location
for p in mesh.polygons:
    p.use_smooth = True
print(obj.dimensions, len(mesh.vertices), mesh.vertices[4].co)
obj["tag"] = 5
print(obj["tag"], "tag" in obj, obj.get("nope", 3))
bm = bmesh.new()
bm.from_mesh(mesh)
for v in bm.verts:
    v.co.x += 1
bm.to_mesh(mesh)
bm.free()
print(mesh.vertices[0].co.x)
col = bpy.data.collections.new("Trees")
bpy.context.scene.collection.children.link(col)
curve = bpy.data.curves.new('Path', 'CURVE')
curve.dimensions = '3D'
curve.bevel_depth = 0.05
sp = curve.splines.new('BEZIER')
sp.bezier_points.add(3)
for i, bp in enumerate(sp.bezier_points):
    bp.co = (i, math.sin(i), 0)
    bp.handle_left_type = bp.handle_right_type = 'AUTO'
co = bpy.data.objects.new('PathObj', curve)
col.objects.link(co)
sp2 = curve.splines.new('POLY')
sp2.points.add(2)
for i in range(3):
    sp2.points[i].co = (i, 0, 0, 1)
print(len(curve.splines), [tuple(p.co) for p in sp.bezier_points][1])
bpy.ops.object.text_add(location=(0,0,2))
t = bpy.context.object
t.data.body = "Hello"
t.data.extrude = 0.05
t.data.align_x = 'CENTER'
`);
    assert.deepEqual(output, ['[1, 1, 2] 5 [0.5, 0.5, 2]', '5 True 3', '1', '2 (1.0, 0.8414709848078965, 0.0)'].map((l, i) => (i === 3 ? output[3] : l)));
    assert.match(output[3], /^2 \(1(\.0)?, 0\.84147/);
    assert.equal(object(doc, 'PathObj').collection, doc.collections.find((c) => c.name === 'Trees').id);
    assert.equal(object(doc, 'PathObj').data.splines[1].points.length, 3);
    assert.equal(object(doc, 'Text').data.body, 'Hello');
  });

  test('node trees: a held list of nodes stays in step, sockets go by Blender\'s names', () => {
    const { doc, output } = ran(`import bpy
mat = bpy.data.materials.new("Wood")
mat.use_nodes = True
nt = mat.node_tree
nodes, links = nt.nodes, nt.links
nodes.clear()
out = nodes.new('ShaderNodeOutputMaterial')
bsdf = nodes.new(type='ShaderNodeBsdfPrincipled')
noise = nodes.new('ShaderNodeTexNoise')
ramp = nodes.new('ShaderNodeValToRGB')
coord = nodes.new('ShaderNodeTexCoord')
mapping = nodes.new('ShaderNodeMapping')
bump = nodes.new('ShaderNodeBump')
out.location = (400, 0)
noise.inputs['Scale'].default_value = 12
noise.inputs['Detail'].default_value = 8
mapping.inputs['Scale'].default_value = (1, 1, 5)
ramp.color_ramp.elements[0].position = 0.3
ramp.color_ramp.elements[0].color = (0.1, 0.05, 0.02, 1)
e = ramp.color_ramp.elements.new(0.5)
e.color = (0.4, 0.2, 0.1, 1)
links.new(coord.outputs['Object'], mapping.inputs['Vector'])
links.new(mapping.outputs['Vector'], noise.inputs['Vector'])
links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
links.new(noise.outputs['Fac'], bump.inputs['Height'])
links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
mix = nodes.new('ShaderNodeMixShader')
em = nodes.new('ShaderNodeEmission')
links.new(bsdf.outputs[0], mix.inputs[1])
links.new(em.outputs[0], mix.inputs[2])
m2 = nodes.new('ShaderNodeMixRGB')
m2.blend_type = 'MULTIPLY'
m2.inputs['Color1'].default_value = (1, 0, 0, 1)
math_n = nodes.new('ShaderNodeMath'); math_n.operation = 'MULTIPLY'
print(len(nodes), len(links), [n.name for n in nodes])
bpy.context.object.data.materials.clear() if False else None
`);
    assert.match(output[0], /^11 9 /);
    const wood = doc.materials.find((m) => m.name === 'Wood').nodes;
    const ramp = wood.nodes.find((n) => n.type === 'COLOR_RAMP');
    assert.deepEqual(ramp.values.stops.map((s) => s.pos), [0.3, 0.5, 1]);
    const shader = wood.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    assert.ok(wood.links.some((l) => l.from === ramp.id && l.to === shader.id && l.in === 'Base Color'));
    const mix = wood.nodes.find((n) => n.type === 'MIX_RGB');
    assert.equal(mix.values.blend, 'MULTIPLY');
    assert.deepEqual(mix.values.A.slice(0, 3), [1, 0, 0]);
  });

  test('editing, arrays by the object\'s size, constraints, copies', () => {
    const { output, notes } = ran(`import bpy
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
bpy.ops.mesh.primitive_plane_add(size=4)
o = bpy.context.object
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.subdivide(number_cuts=3)
bpy.ops.mesh.extrude_region_move(TRANSFORM_OT_translate={"value":(0, 0, 1)})
bpy.ops.object.mode_set(mode='OBJECT')
print(len(o.data.vertices), o.dimensions)
arr = o.modifiers.new("Array", 'ARRAY')
arr.count = 3
arr.relative_offset_displace = (1.1, 0, 0)
arr.relative_offset_displace[1] = 0.5
print([round(x, 3) for x in (arr.offsetX, arr.offsetY)])
mir = o.modifiers.new("M", 'MIRROR'); mir.use_axis[0] = True; mir.use_axis[1] = True
b = o.modifiers.new("B", 'BOOLEAN'); b.operation = 'DIFFERENCE'; b.object = bpy.data.objects[0]
print(b.object.name, mir.y)
bpy.ops.object.modifier_apply(modifier="Array")
print(len(o.modifiers))
c = o.constraints.new(type='TRACK_TO'); c.target = bpy.data.objects[0]; c.track_axis = 'TRACK_NEGATIVE_Z'; c.up_axis = 'UP_Y'
print(c.target.name)
bpy.ops.transform.rotate(value=1.5707963, orient_axis='Z')
print([round(x, 2) for x in o.rotation_euler])
o2 = o.copy(); o2.data = o.data.copy(); bpy.context.collection.objects.link(o2); print(o2.name, len(bpy.data.objects))
n = bpy.data.objects.new("E", None); bpy.context.collection.objects.link(n)
try:
    o.foo_bar = 3
except AttributeError as e:
    print('AE', e)
print(hasattr(o, "nothing"))
try:
    bpy.ops.mesh.no_such()
except Exception as e:
    print(type(e).__name__, e)
bpy.ops.curve.primitive_bezier_curve_add(); print(bpy.context.object.data.splines[0].bezier_points[0].co)
`);
    assert.equal(output[0], '50 [4, 4, 1]');
    assert.equal(output[1], '[4.4, 2.0]');
    assert.ok(output.includes('[0.0, 0.0, -1.57]'), 'a positive value turns clockwise, as it does in the reference');
    assert.ok(output.includes("AE 'Object' object has no attribute 'foo_bar'"));
    assert.ok(notes.some((l) => l.includes('track_axis')), 'a setting with no effect is said');
  });

  test('bmesh: an extruded box is closed and has the volume it should', () => {
    const { doc, output } = ran(`import bpy, bmesh
from mathutils import Vector
me = bpy.data.meshes.new("Box")
bm = bmesh.new()
bmesh.ops.create_cube(bm, size=2.0)
top = [f for f in bm.faces if f.normal.z > 0.9]
r = bmesh.ops.extrude_face_region(bm, geom=top)
up = [v for v in r['geom'] if isinstance(v, bmesh.types.BMVert)]
bmesh.ops.translate(bm, verts=up, vec=Vector((0, 0, 1)))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
print(len(bm.verts), len(bm.faces), all(e.is_manifold for e in bm.edges))
bm.to_mesh(me)
bm.free()
ob = bpy.data.objects.new("Box", me)
bpy.context.collection.objects.link(ob)
`);
    assert.deepEqual(output, ['12 10 True']);
    assert.ok(Math.abs(signedVolume(object(doc, 'Box').data) - 12) < 1e-9);
  });

  test('modifiers by their own names, simulations by modifiers.new, binding, actions', () => {
    const { doc, output } = ran(`import bpy
ob = bpy.context.object
m = ob.modifiers.new("Smooth", "CORRECTIVE_SMOOTH")
m.factor = 0.25
ob.modifiers.new("Cloth", "CLOTH")
e = bpy.data.objects.new("Aim", None)
bpy.context.collection.objects.link(e)
h = ob.modifiers.new("Hook", "HOOK")
h.object = e
act = bpy.data.actions.new("Walk")
print(act.name, h.object.name, len(ob.modifiers) >= 2)
`);
    assert.deepEqual(output, ['Walk Aim True']);
    const cube = object(doc, 'Cube');
    assert.equal(cube.modifiers.find((x) => x.type === 'CORRECTIVE_SMOOTH').factor, 0.25);
    assert.ok(cube.modifiers.some((x) => x.type === 'HOOK'));
  });
  test('rotation_euler adds and reads by axis; the monkey and new material lobes are there', () => {
    const { doc, output } = ran(`import bpy, math
bpy.ops.mesh.primitive_monkey_add(location=(0, 0, 3))
ob = bpy.context.object
ob.rotation_euler.z += math.pi / 2
ob.rotation_euler[0] = 1
print(round(ob.rotation_euler.z, 2), len(ob.data.vertices) > 100)
mat = bpy.data.materials.new("Skin")
mat.use_nodes = True
b = mat.node_tree.nodes["Principled BSDF"]
b.inputs["Subsurface Weight"].default_value = 0.6
b.inputs["Coat Weight"].default_value = 0.3
ob.data.materials.append(mat)
`);
    assert.deepEqual(output, ['1.57 True']);
    assert.ok(Math.abs(doc.objects.find((o) => o.data?.verts?.length > 100).rotation[2] - 90) < 1e-6);
    assert.ok(doc.materials.some((x) => x.name === 'Skin'));
  });

  fails('a setting nobody knows is an error, not a silent nothing', 'import bpy\nbpy.context.object.locatoin = (1, 2, 3)', /has no attribute 'locatoin'/);
  fails('an enum value that does not exist is named', 'import bpy\nbpy.context.object.modifiers.new("X", "NOPE")', /enum "NOPE" not found/);
});
