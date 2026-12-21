// Add-ons: scripts that add operators, in Python or JavaScript. They run with the same rights as any script in this program, so
// an add-on is installed only by the user's own choice. A record: { id, name, language, source, enabled, builtin, info }.
import { getOp, register, unregister } from './ops.js';
import { loadPythonAddon } from './python.js';
import { createApi } from './script.js';
import { createLayout, settle } from './pyui.js';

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
    if (addon.language === 'python') return loadPythonAddon(ctx, addon.source).info ?? {};
    return new Function(addon.source)()?.bl_info ?? {}; // eslint-disable-line no-new-func
  } catch (error) {
    return { error: error.message };
  }
}

/** Turns an add-on on. Returns the operators it added. Throws with a readable message when its code fails. */
export function enableAddon(ctx, addon, print = () => {}) {
  if (loaded.has(addon.id)) disableAddon(addon.id);
  if (addon.language === 'python') {
    const module = loadPythonAddon(ctx, addon.source, print);
    module.register();
    const ops = [...module.registered()];
    loaded.set(addon.id, { unregister: module.unregister, ops, drawn: module.drawn() });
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
  module.register?.(createApi(ctx, print), add, { addPanel, addMenu });
  loaded.set(addon.id, { unregister: () => module.unregister?.(), ops, drawn });
  return ops;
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
