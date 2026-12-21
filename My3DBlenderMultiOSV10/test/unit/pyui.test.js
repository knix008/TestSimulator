// Panels and menus that add-ons draw, their properties, and yield inside expressions.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultScene, deserialize, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { run } from '../../src/core/ops.js';
import { BUILTIN_ADDONS, addonFromFile, addonMenuItems, addonPanels, disableAddon, enableAddon } from '../../src/core/addons.js';
import { runPython } from '../../src/core/python.js';

const context = () => { const ctx = { doc: createDefaultScene(), history: new History(8), notify() {} }; ctx.history.reset(ctx.doc); return ctx; };
const source = `import bpy

class Settings(bpy.types.PropertyGroup):
    size: bpy.props.FloatProperty(name="Size", default=2.0, min=0.1, max=5)
    kind: bpy.props.EnumProperty(items=[("A", "First", ""), ("B", "Second", "")])
    tint: bpy.props.FloatVectorProperty(subtype='COLOR', default=(1, 0, 0))

class DEMO_PT_main(bpy.types.Panel):
    bl_label = "Demo"
    bl_category = "Tools"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    @classmethod
    def poll(cls, context):
        return context.object is not None
    def draw(self, context):
        s = context.scene.demo
        self.layout.label(text=context.object.name)
        box = self.layout.box()
        box.prop(s, "size", slider=True)
        box.prop(s, "kind")
        box.prop(s, "tint")
        row = box.row()
        row.enabled = False
        row.prop(context.object, "location", text="Place")
        op = self.layout.operator("mesh.primitive_cube_add", text="Cube")
        op.size = s.size
        self.layout.prop(context.scene, "demo_on")

def more(self, context):
    self.layout.separator()
    self.layout.operator("mesh.primitive_cone_add")

def register():
    bpy.utils.register_class(Settings)
    bpy.utils.register_class(DEMO_PT_main)
    bpy.types.Scene.demo = bpy.props.PointerProperty(type=Settings)
    bpy.types.Scene.demo_on = bpy.props.BoolProperty(name="On", default=True)
    bpy.types.VIEW3D_MT_add.append(more)

def unregister():
    bpy.types.VIEW3D_MT_add.remove(more)
    del bpy.types.Scene.demo
    bpy.utils.unregister_class(DEMO_PT_main)
`;

describe('add-on panels', () => {
  test('a panel draws labels, properties, rows and operators; what is typed lands in the document and is saved with it', () => {
    const ctx = context();
    const addon = addonFromFile('demo.py', source);
    enableAddon(ctx, addon);
    const [panel] = addonPanels('VIEW_3D');
    assert.deepEqual([panel.title, panel.category], ['Demo', 'Tools']);
    const items = panel.draw();
    assert.deepEqual(items.map((i) => i.k), ['label', 'box', 'op', 'prop']);
    assert.equal(items[0].text, 'Cube');
    const [size, kind, tint, row] = items[1].items;
    assert.deepEqual([size.text, size.value, size.spec.min, size.spec.max, size.spec.slider], ['Size', 2, 0.1, 5, true]);
    assert.deepEqual([kind.value, kind.spec.options], ['A', ['A', 'B']]);
    assert.deepEqual([tint.spec.type, tint.value], ['color', [1, 0, 0]]);
    assert.ok(row.disabled && row.items[0].spec.type === 'vec3' && row.items[0].text === 'Place');
    assert.equal(items[3].value, true);
    size.set(3.5);
    items[3].set(false);
    row.items[0].set([1, 2, 3]);
    assert.deepEqual(ctx.doc.objects.find((o) => o.name === 'Cube').location, [1, 2, 3]);
    assert.equal(deserialize(serialize(ctx.doc)).customProps.demo.size, 3.5);
    const again = panel.draw();
    assert.deepEqual([again[1].items[0].value, again[2].props.size, again[3].value], [3.5, 3.5, false]);
    ctx.doc.activeId = null;
    ctx.doc.objects.forEach((o) => { o.selected = false; });
    assert.equal(addonPanels('VIEW_3D').length, 0, 'poll hides it');
    disableAddon(addon.id);
  });
  test('menus: what is appended comes out, and goes when the add-on is turned off', () => {
    const ctx = context();
    const addon = addonFromFile('demo.py', source);
    enableAddon(ctx, addon);
    assert.deepEqual(addonMenuItems(/^VIEW3D_MT_add$/).map((i) => i.k), ['separator', 'op']);
    disableAddon(addon.id);
    assert.equal(addonMenuItems(/./).length, 0);
    assert.equal(addonPanels().length, 0);
  });
  test('a mistake in draw shows in the panel, with its line, and breaks nothing', () => {
    const ctx = context();
    const addon = addonFromFile('bad.py', source.replace('self.layout.label(text=context.object.name)', 'self.layout.label(text=context.object.nonsense)'));
    enableAddon(ctx, addon);
    const items = addonPanels()[0].draw();
    assert.ok(items[0].alert && /nonsense/.test(items[0].text), JSON.stringify(items));
    disableAddon(addon.id);
  });
  test('the built-in scatter panel sets its operator up', () => {
    const ctx = context();
    enableAddon(ctx, BUILTIN_ADDONS.find((a) => a.id === 'object_scatter'));
    const draw = () => addonPanels()[0].draw();
    draw()[1].items[0].set(4);
    const op = draw()[2].items[0];
    assert.deepEqual([op.id, op.props.count], ['object.scatter_copies', 4]);
    const before = ctx.doc.objects.length;
    run(ctx, op.id, op.props);
    assert.equal(ctx.doc.objects.length, before + 4);
    disableAddon('object_scatter');
  });
  test('panels go to the editor they name, and in the properties editor to the tab they name', () => {
    const ctx = context();
    const addon = addonFromFile('places.py', `import bpy
class MAT_PT_tint(bpy.types.Panel):
    bl_label = "Tint"
    bl_space_type = 'PROPERTIES'
    bl_region_type = 'WINDOW'
    bl_context = "material"
    def draw(self, context):
        self.layout.label(text="on materials")
class ANY_PT_note(bpy.types.Panel):
    bl_label = "Note"
    bl_space_type = 'PROPERTIES'
    bl_region_type = 'WINDOW'
    def draw(self, context):
        self.layout.label(text="on every tab")
class NODE_PT_help(bpy.types.Panel):
    bl_label = "Node Help"
    bl_space_type = 'NODE_EDITOR'
    bl_region_type = 'UI'
    def draw(self, context):
        self.layout.label(text="nodes")
class IMAGE_PT_help(bpy.types.Panel):
    bl_label = "Image Help"
    bl_space_type = 'IMAGE_EDITOR'
    bl_region_type = 'UI'
    def draw(self, context):
        self.layout.label(text="pictures")
def register():
    for c in (MAT_PT_tint, ANY_PT_note, NODE_PT_help, IMAGE_PT_help):
        bpy.utils.register_class(c)
def unregister():
    pass
`);
    enableAddon(ctx, addon);
    const titles = (space, tab) => addonPanels(space, tab).map((p) => p.title);
    assert.deepEqual(titles('PROPERTIES', 'material'), ['Tint', 'Note']);
    assert.deepEqual(titles('PROPERTIES', 'object'), ['Note'], 'a panel of another tab stays there');
    assert.deepEqual(titles('NODE_EDITOR'), ['Node Help']);
    assert.deepEqual(titles('IMAGE_EDITOR'), ['Image Help']);
    assert.deepEqual(titles('VIEW_3D'), [], 'none in the 3D view');
    assert.equal(addonPanels('NODE_EDITOR')[0].draw()[0].text, 'nodes');
    disableAddon(addon.id);
    const js = addonFromFile('jsplaces.js', `return { bl_info: { name: 'P' }, register(bpy, add, ui) {
      ui.addPanel({ title: 'Seq', space: 'SEQUENCE_EDITOR', draw(l) { l.label('strips'); } });
      ui.addPanel({ title: 'World Tab', space: 'PROPERTIES', context: 'world', draw(l) { l.label('sky'); } }); } };`);
    enableAddon(ctx, js);
    assert.deepEqual([titles('SEQUENCE_EDITOR'), titles('PROPERTIES', 'world'), titles('PROPERTIES', 'render')], [['Seq'], ['World Tab'], []]);
    disableAddon(js.id);
  });
  test('an add-on in JavaScript adds a panel and menu entries too', () => {
    const ctx = context();
    const addon = addonFromFile('js.js', `return { bl_info: { name: 'J' }, register(bpy, add, ui) {
      ui.addPanel({ title: 'J', draw(l, c) { l.label('hello'); const r = l.row(); r.prop(c.doc.world, 'strength'); l.operator('mesh.primitive_cube_add', { text: 'C' }).size = 3; } });
      ui.addMenu('VIEW3D_MT_mesh_add', (l) => l.operator('mesh.primitive_cube_add')); } };`);
    enableAddon(ctx, addon);
    const items = addonPanels()[0].draw();
    assert.deepEqual([items[0].text, items[1].items[0].k, items[2].text, items[2].props.size], ['hello', 'prop', 'C', 3]);
    assert.equal(addonMenuItems(/mesh_add/).length, 1);
    disableAddon(addon.id);
  });
});

describe('yield inside expressions', () => {
  const output = (code) => { const r = runPython(context(), code); assert.ok(r.ok, r.error); return r.output; };
  test('in sums, calls, lists, conditions and loops, in the order written', () => {
    assert.deepEqual(output(`def g():
    total = 1 + (yield 'a') * (yield 'b')
    print('total', total, [1, (yield 'c'), 3])
    if (yield 'd') > 5:
        print('big', max(2, (yield 'e')))
    while (yield 'more'):
        print('round')
    for x in (yield 'list'):
        print('x', x)
    print(False and (yield 'never'), 'yes' if (yield 'q') else 'no')

it = g()
seen = [next(it)]
for v in (2, 3, 9, 7, 8, True, False, [4, 5], True):
    try:
        seen.append(it.send(v))
    except StopIteration:
        seen.append('end')
print(seen)
`), ['total 7 [1, 9, 3]', 'big 8', 'round', 'x 4', 'x 5', 'False yes', "['a', 'b', 'c', 'd', 'e', 'more', 'more', 'list', 'q', 'end']"]);
  });
});
