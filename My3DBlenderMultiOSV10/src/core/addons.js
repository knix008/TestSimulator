// Add-ons: scripts that add operators, in Python or JavaScript. They run with the same rights as any script in this program, so
// an add-on is installed only by the user's own choice. A record: { id, name, language, source, enabled, builtin, info }.
import { getOp, register, unregister } from './ops.js';
import { loadPythonAddon } from './python.js';
import { createApi } from './script.js';
import { createLayout, settle } from './pyui.js';
import { registerNodeCategories, registerNodeType, registerSocketType, registerTreeType, unregisterNodeCategories, unregisterNodeType, unregisterSocketType, unregisterTreeType } from './customnodes.js';

export const BUILTIN_ADDONS = [
  {
    id: 'add_mesh_gear', name: 'Add Gear', builtin: true, language: 'python',
    source: `bl_info = {
    "name": "Add Gear",
    "author": "SHKWON",
    "version": (1, 0),
    "category": "Add Mesh",
    "description": "Adds a gear with teeth you can set",
}

import bpy
import math


class ADD_OT_gear(bpy.types.Operator):
    bl_idname = "mesh.gear_add"
    bl_label = "Gear"

    teeth: bpy.props.IntProperty(name="Teeth", default=12, min=3, max=128)
    radius: bpy.props.FloatProperty(name="Radius", default=1.0, min=0.01)
    depth: bpy.props.FloatProperty(name="Tooth Depth", default=0.2, min=0.0)
    width: bpy.props.FloatProperty(name="Width", default=0.4, min=0.0)

    def execute(self, context):
        verts = []
        faces = []
        count = self.teeth * 4
        for side in (0, 1):
            z = (side - 0.5) * self.width
            for i in range(count):
                a = 2 * math.pi * i / count
                r = self.radius + (self.depth if i % 4 in (1, 2) else 0)
                verts.append((r * math.cos(a), r * math.sin(a), z))
        for i in range(count):
            j = (i + 1) % count
            faces.append((i, j, j + count, i + count))
        faces.append(tuple(range(count - 1, -1, -1)))
        faces.append(tuple(range(count, count * 2)))
        bpy.ops.object.mesh_from_data(name="Gear", verts=verts, faces=faces)
        return {'FINISHED'}


def menu(self, context):
    self.layout.operator("mesh.gear_add")


def register():
    bpy.utils.register_class(ADD_OT_gear)
    bpy.types.VIEW3D_MT_mesh_add.append(menu)


def unregister():
    bpy.types.VIEW3D_MT_mesh_add.remove(menu)
    bpy.utils.unregister_class(ADD_OT_gear)
`,
  },
  {
    id: 'object_scatter', name: 'Scatter Copies', builtin: true, language: 'python',
    source: `bl_info = {
    "name": "Scatter Copies",
    "author": "SHKWON",
    "version": (1, 0),
    "category": "Object",
    "description": "Copies the active object to random places on the ground",
}

import bpy
import random


class OBJECT_OT_scatter(bpy.types.Operator):
    bl_idname = "object.scatter_copies"
    bl_label = "Scatter Copies"

    count: bpy.props.IntProperty(name="Count", default=10, min=1, max=1000)
    area: bpy.props.FloatProperty(name="Area", default=10.0, min=0.0)
    seed: bpy.props.IntProperty(name="Seed", default=1)

    def execute(self, context):
        source = context.active_object
        if source is None:
            return {'CANCELLED'}
        random.seed(self.seed)
        home = list(source.location)
        for i in range(self.count):
            bpy.ops.object.duplicate(linked=True)
            copy = context.active_object
            copy.location = (random.uniform(-self.area, self.area), random.uniform(-self.area, self.area), home[2])
            copy.rotation = (0, 0, random.uniform(0, 360))
        return {'FINISHED'}


class ScatterSettings(bpy.types.PropertyGroup):
    count: bpy.props.IntProperty(name="Count", default=10, min=1, max=1000)
    area: bpy.props.FloatProperty(name="Area", default=10.0, min=0.0)
    seed: bpy.props.IntProperty(name="Seed", default=1)


class VIEW3D_PT_scatter(bpy.types.Panel):
    bl_label = "Scatter Copies"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "Scatter"

    def draw(self, context):
        layout = self.layout
        settings = context.scene.scatter
        source = context.active_object
        layout.label(text="Source: " + (source.name if source else "nothing selected"))
        col = layout.column()
        col.prop(settings, "count")
        col.prop(settings, "area")
        col.prop(settings, "seed")
        row = layout.row()
        row.enabled = source is not None
        op = row.operator("object.scatter_copies", text="Scatter")
        op.count = settings.count
        op.area = settings.area
        op.seed = settings.seed


def register():
    bpy.utils.register_class(OBJECT_OT_scatter)
    bpy.utils.register_class(ScatterSettings)
    bpy.types.Scene.scatter = bpy.props.PointerProperty(type=ScatterSettings)
    bpy.utils.register_class(VIEW3D_PT_scatter)


def unregister():
    bpy.utils.unregister_class(VIEW3D_PT_scatter)
    del bpy.types.Scene.scatter
    bpy.utils.unregister_class(OBJECT_OT_scatter)
`,
  },
  {
    id: 'node_number_tree', name: 'Number Nodes', builtin: true, language: 'python',
    source: `bl_info = {
    "name": "Number Nodes",
    "author": "SHKWON",
    "version": (1, 0),
    "category": "Node",
    "description": "A node tree of its own: numbers and maths that set an object's size, height or turn",
}

import bpy
import math
import nodeitems_utils
from nodeitems_utils import NodeCategory, NodeItem


class NumberTree(bpy.types.NodeTree):
    bl_idname = "NumberTreeType"
    bl_label = "Number Nodes"
    bl_icon = "NODETREE"

    def update(self):
        # Each node works its outputs out once the nodes before it have.
        done = set()
        for _ in range(len(self.nodes)):
            for node in self.nodes:
                if node.name in done:
                    continue
                if all(not s.is_linked or s.links[0].from_node.name in done for s in node.inputs):
                    node.compute()
                    done.add(node.name)


class NumberSocket(bpy.types.NodeSocket):
    bl_idname = "NumberSocketType"
    bl_label = "Number"

    default_value: bpy.props.FloatProperty(name="Value", default=0.0)

    @classmethod
    def draw_color_simple(cls):
        return (1.0, 0.6, 0.2, 1.0)


class NumberNode:
    @classmethod
    def poll(cls, ntree):
        return ntree.bl_idname == "NumberTreeType"

    def read(self, name):
        socket = self.inputs[name]
        if socket.is_linked:
            return socket.links[0].from_socket.default_value
        return socket.default_value


class ValueNode(NumberNode, bpy.types.Node):
    bl_idname = "NumberValueNode"
    bl_label = "Number"

    value: bpy.props.FloatProperty(name="Value", default=1.0)

    def init(self, context):
        self.outputs.new("NumberSocketType", "Value")

    def draw_buttons(self, context, layout):
        layout.prop(self, "value")

    def compute(self):
        self.outputs["Value"].default_value = self.value


class MathNode(NumberNode, bpy.types.Node):
    bl_idname = "NumberMathNode"
    bl_label = "Math"

    operation: bpy.props.EnumProperty(name="Operation", items=[("ADD", "Add", ""), ("SUBTRACT", "Subtract", ""), ("MULTIPLY", "Multiply", ""), ("DIVIDE", "Divide", ""), ("POWER", "Power", ""), ("SINE", "Sine", "")], default="ADD")

    def init(self, context):
        self.inputs.new("NumberSocketType", "A")
        self.inputs.new("NumberSocketType", "B")
        self.outputs.new("NumberSocketType", "Result")

    def draw_buttons(self, context, layout):
        layout.prop(self, "operation", text="")

    def draw_label(self):
        return self.operation.title()

    def compute(self):
        a = self.read("A")
        b = self.read("B")
        op = self.operation
        if op == "ADD":
            r = a + b
        elif op == "SUBTRACT":
            r = a - b
        elif op == "MULTIPLY":
            r = a * b
        elif op == "DIVIDE":
            r = a / b if b else 0.0
        elif op == "POWER":
            r = a ** b if a > 0 else 0.0
        else:
            r = math.sin(a)
        self.outputs["Result"].default_value = r


class ObjectNode(NumberNode, bpy.types.Node):
    bl_idname = "NumberObjectNode"
    bl_label = "Set Object"

    target: bpy.props.StringProperty(name="Object", default="Cube")
    channel: bpy.props.EnumProperty(name="Channel", items=[("SCALE", "Size", ""), ("HEIGHT", "Height", ""), ("TURN", "Turn", "")], default="SCALE")

    def init(self, context):
        self.inputs.new("NumberSocketType", "Value")
        self.inputs["Value"].default_value = 1.0

    def draw_buttons(self, context, layout):
        layout.prop(self, "target")
        layout.prop(self, "channel", text="")

    def compute(self):
        obj = bpy.data.objects.get(self.target)
        if obj is None:
            return
        v = self.read("Value")
        if self.channel == "SCALE":
            obj.scale = (v, v, v)
        elif self.channel == "HEIGHT":
            obj.location = (obj.location[0], obj.location[1], v)
        else:
            obj.rotation_euler = (obj.rotation_euler[0], obj.rotation_euler[1], math.radians(v))


class NumberCategory(NodeCategory):
    @classmethod
    def poll(cls, context):
        return context.space_data.tree_type == "NumberTreeType"


categories = [
    NumberCategory("NUMBER_INPUT", "Input", items=[NodeItem("NumberValueNode")]),
    NumberCategory("NUMBER_MATH", "Math", items=[NodeItem("NumberMathNode")]),
    NumberCategory("NUMBER_OUTPUT", "Output", items=[NodeItem("NumberObjectNode")]),
]
classes = (NumberTree, NumberSocket, ValueNode, MathNode, ObjectNode)


def register():
    for cls in classes:
        bpy.utils.register_class(cls)
    nodeitems_utils.register_node_categories("NUMBER_NODES", categories)


def unregister():
    nodeitems_utils.unregister_node_categories("NUMBER_NODES")
    for cls in reversed(classes):
        bpy.utils.unregister_class(cls)
`,
  },
  {
    id: 'mesh_stats', name: 'Mesh Statistics', builtin: true, language: 'javascript',
    source: `const bl_info = { name: 'Mesh Statistics', author: 'SHKWON', version: [1, 0], category: 'Mesh', description: 'Prints the size of each selected mesh to the Info log' };
function register(bpy, addOperator) {
  addOperator({
    id: 'mesh.statistics_print', en: 'Print Mesh Statistics', ko: '메시 통계 출력',
    exec: () => {
      for (const o of bpy.context.selected_objects) {
        if (o.type === 'MESH') bpy.print(o.name + ': ' + o.data.verts.length + ' vertices, ' + o.data.faces.length + ' faces');
      }
    },
  });
}
return { bl_info, register };
`,
  },
];

const loaded = new Map();

/** Reads an add-on's description without keeping it. */
export function addonInfo(ctx, addon) {
  try {
    if (addon.language === 'python') return loadPythonAddon(ctx, addon.source, () => {}, { builtin: addon.builtin }).info ?? {};
    return new Function(addon.source)()?.bl_info ?? {}; // eslint-disable-line no-new-func
  } catch (error) {
    return { error: error.message };
  }
}

/** Turns an add-on on. Returns the operators it added. Throws with a readable message when its code fails. */
export function enableAddon(ctx, addon, print = () => {}) {
  if (loaded.has(addon.id)) disableAddon(addon.id);
  if (addon.language === 'python') {
    const module = loadPythonAddon(ctx, addon.source, print, { builtin: addon.builtin });
    module.register();
    const ops = [...module.registered()];
    loaded.set(addon.id, { unregister: () => { try { module.unregister(); } finally { dropMade(module.madeNodes()); } }, ops, drawn: module.drawn() });
    return ops;
  }
  const module = new Function(addon.source)(); // eslint-disable-line no-new-func
  const ops = [];
  const add = (op) => { if (getOp(op.id)) unregister(op.id); register({ addon: true, ...op }); ops.push(op.id); };
  const drawn = { panels: [], menus: [], appended: [] };
  const drawJs = (fn) => () => {
    const items = [];
    const io = { native: (name, f) => (...args) => { const last = args.at(-1); const named = args.length > 1 && last && Object.getPrototypeOf(last) === Object.prototype ? args.pop() : name === 'label' || name === 'row' || name === 'column' || name === 'box' ? (typeof last === 'string' ? { text: args.pop() } : args.pop() ?? {}) : {}; return f(args, new Map(Object.entries(named))); }, get: (o, k) => o[k], set: (o, k, v) => { o[k] = v; }, spec: () => null };
    try { fn(createLayout(io, items), ctx); } catch (error) { items.push({ k: 'label', text: error.message, alert: true }); }
    return settle(items);
  };
  const addPanel = (p) => drawn.panels.push({ id: p.id ?? p.title, title: p.title ?? 'Panel', category: p.category ?? '', space: p.space ?? 'VIEW_3D', context: p.context ?? '', region: 'UI', order: p.order ?? 0, closed: Boolean(p.closed), visible: () => !p.poll || Boolean(p.poll(ctx)), draw: drawJs(p.draw) });
  const addMenu = (menu, draw) => drawn.appended.push({ menu, draw: drawJs(draw) });
  // Kinds of node trees, their nodes, sockets and Add menu entries.
  const made = { trees: [], nodes: [], sockets: [], categories: [] };
  const addNodeTree = (spec) => { registerTreeType({ ...spec, addon: addon.id }); made.trees.push(spec.id); };
  const addSocket = (spec) => { registerSocketType({ ...spec, addon: addon.id }); made.sockets.push(spec.id); };
  const addNode = (spec) => {
    const draw = spec.draw && ((node, graph) => { const items = []; const io = { native: (name, f) => (...args) => { const last = args.at(-1); const named = args.length > 1 && last && Object.getPrototypeOf(last) === Object.prototype ? args.pop() : {}; return f(args, new Map(Object.entries(named))); }, get: (o, k) => o[k], set: (o, k, v) => { o[k] = v; }, spec: (o, k) => (o === node.values ? spec.specs?.[k] ?? null : null) }; spec.draw(createLayout(io, items), node, graph, ctx); return settle(items); });
    registerNodeType({ ...spec, draw, addon: addon.id });
    made.nodes.push(spec.id);
  };
  const addNodeCategories = (id, list) => { registerNodeCategories(id, list); made.categories.push(id); };
  module.register?.(createApi(ctx, print), add, { addPanel, addMenu, addNodeTree, addNode, addSocket, addNodeCategories });
  loaded.set(addon.id, { unregister: () => { module.unregister?.(); dropMade(made); }, ops, drawn });
  return ops;
}

/** Takes away the tree, node and socket types and the categories an add-on made. */
function dropMade(made) {
  for (const id of made?.categories ?? []) unregisterNodeCategories(id);
  for (const id of made?.nodes ?? []) unregisterNodeType(id);
  for (const id of made?.sockets ?? []) unregisterSocketType(id);
  for (const id of made?.trees ?? []) unregisterTreeType(id);
}

export function disableAddon(id) {
  const entry = loaded.get(id);
  if (!entry) return;
  loaded.delete(id);
  try { entry.unregister(); } finally { for (const op of entry.ops) if (getOp(op)) unregister(op); }
}

export const isEnabled = (id) => loaded.has(id);
/**
 * The panels of the add-ons that are on, for one editor: 'VIEW_3D', 'PROPERTIES', 'NODE_EDITOR', 'IMAGE_EDITOR', 'SEQUENCE_EDITOR', 'CLIP_EDITOR', 'TEXT_EDITOR'.
 * `context`: the tab of the properties editor, by the reference's name (bl_context: 'object', 'material', ...); a panel that names none shows on every tab.
 */
export const addonPanels = (space = 'VIEW_3D', context = null) => [...loaded.values()].flatMap((e) => e.drawn?.panels ?? []).filter((p) => p.space === space && (context == null || !p.context || p.context === context) && p.visible()).sort((a, b) => a.order - b.order);
/** A menu class by its name, for layout.menu(). */
export const addonMenu = (id) => [...loaded.values()].flatMap((e) => e.drawn?.menus ?? []).find((m) => m.id === id);
/** What add-ons appended to the program's menus whose name fits, as layout records. */
export const addonMenuItems = (pattern) => [...loaded.values()].flatMap((e) => e.drawn?.appended ?? []).filter((a) => pattern.test(a.menu)).flatMap((a) => a.draw());
export const addonMenus = () => [...loaded.values()].flatMap((e) => e.drawn?.menus ?? []);
export const addonOperators = () => [...loaded.values()].flatMap((e) => e.ops).filter(getOp);

/** A file's text as an add-on record. */
export function addonFromFile(name, text) {
  const language = /\.py$/i.test(name) ? 'python' : /\.m?js$/i.test(name) ? 'javascript' : null;
  if (!language) throw new Error('An add-on is a .py or .js file');
  return { id: `user_${name.replace(/\W+/g, '_').toLowerCase()}`, name: name.replace(/\.[^.]+$/, ''), language, source: text, builtin: false };
}
