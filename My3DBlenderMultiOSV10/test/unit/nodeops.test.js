// The operators of the Node Editor, against what Blender 4.5 does with the same tree (read from it in background mode).
import { describe, test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultScene as startupScene, defaultMaterial, serialize, deserialize } from '../../src/core/doc.js';
import { exportGLTFScene } from '../../src/core/gltf.js';
import { History } from '../../src/core/history.js';
import { NODE_TYPES, addLink, createNode, evalShader, nodeSockets, defaultGeometryGraph } from '../../src/core/nodes.js';
import { canRun, getOp, run } from '../../src/core/ops.js';
import { activeNode, pick, pickedNodes, setActive, spaceOf } from '../../src/core/treespace.js';
import { activeItem, shownFace } from '../../src/core/treeface.js';

/** Noise → Math → Math → Principled → output, the noise's colour into the base colour, and one Math alone. */
function scene() {
  const doc = startupScene();
  const obj = doc.objects.find((o) => o.type === 'MESH');
  const n = { a: createNode('TEX_NOISE', -800, 0), b: createNode('MATH', -550, 0), c: createNode('MATH', -300, 0), d: createNode('BSDF_PRINCIPLED', 0, 0), o: createNode('OUTPUT_MATERIAL', 300, 0), z: createNode('MATH', -800, -400) };
  const fac = nodeSockets(n.a).outputs.find((s) => s.type === 'VALUE').name;
  const [in0, in1] = nodeSockets(n.b).inputs.map((s) => s.name);
  const out = nodeSockets(n.b).outputs[0].name;
  const graph = { kind: 'SHADER', nodes: Object.values(n), links: [] };
  addLink(graph, n.a.id, fac, n.b.id, in0); addLink(graph, n.b.id, out, n.c.id, in1); addLink(graph, n.c.id, out, n.d.id, 'Roughness'); addLink(graph, n.d.id, 'BSDF', n.o.id, 'Surface'); addLink(graph, n.a.id, 'Color', n.d.id, 'Base Color');
  const mat = { ...defaultMaterial('M'), useNodes: true, nodes: graph };
  doc.materials.push(mat); obj.materials = [mat.id]; doc.activeId = obj.id; doc.selected = [obj.id];
  const ctx = { doc, history: new History() }; ctx.history.reset(doc);
  const name = (x) => Object.keys(n).find((k) => n[k].id === x) ?? x;
  const on = (...keys) => { pick(ctx.doc, graph, keys.map((k) => n[k])); if (keys.length) setActive(ctx.doc, n[keys[0]]); };
  return { ctx, doc, graph, n, fac, in0, in1, out, on, op: (id, p) => run(ctx, `node.${id}`, p), picked: () => pickedNodes(ctx.doc, graph).map((x) => name(x.id)).sort().join(), links: () => graph.links.map((l) => `${name(l.from)}.${l.out}>${name(l.to)}.${l.in}${l.muted ? '!' : ''}`).sort(), name };
}

describe('what leaves the program', () => {
  const glb = (bytes) => { const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true)))); };
  test('a glTF Material Output group puts occlusion, thickness and shine into the file', () => {
    const { ctx, doc, graph, op } = scene();
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    doc.images.push({ id: 'i1', name: 'ao.png', width: 1, height: 1, dataUrl });
    op('gltf_settings_node_operator');
    const node = graph.nodes.find((n) => n.type === 'GROUP');
    Object.assign(node.values, { Specular: 0.25, Thickness: 2 });
    const [tex, split] = [createNode('TEX_IMAGE', 0, 0, { image: 'i1' }), createNode('SEPARATE_COLOR', 0, 0)];
    graph.nodes.push(tex, split);
    addLink(graph, tex.id, 'Color', split.id, 'Color'); addLink(graph, split.id, 'Red', node.id, 'Occlusion');
    const json = glb(exportGLTFScene(ctx.doc));
    const out = json.materials.find((m) => m.name === 'M');
    assert.equal(json.images[json.textures[out.occlusionTexture.index].source].name, 'ao.png');
    assert.deepEqual([out.extensions.KHR_materials_specular.specularFactor, out.extensions.KHR_materials_volume.thicknessFactor], [0.25, 2]);
    assert.ok(json.extensionsUsed.includes('KHR_materials_volume') && json.extensionsUsed.includes('KHR_lights_punctual'));
    graph.links.forEach((l) => { l.muted = true; });
    assert.equal(glb(exportGLTFScene(ctx.doc)).materials.find((m) => m.name === 'M').occlusionTexture, undefined, 'not through a muted link');
  });
});

describe('picking nodes', () => {
  test('all, none, the other ones, in a box, a circle and a loop', () => {
    const s = scene();
    s.op('select_all', { action: 'SELECT' }); assert.equal(s.picked(), 'a,b,c,d,o,z');
    s.op('select_all'); assert.equal(s.picked(), '', 'toggling with something picked picks none');
    s.on('a'); s.op('select_all', { action: 'INVERT' }); assert.equal(s.picked(), 'b,c,d,o,z');
    s.op('select_box', { xmin: -820, xmax: -540, ymin: -50, ymax: 20 }); assert.equal(s.picked(), 'a,b');
    s.op('select_box', { xmin: -310, xmax: -290, ymin: -50, ymax: 20, mode: 'ADD' }); assert.equal(s.picked(), 'a,b,c');
    s.op('select_box', { xmin: -820, xmax: -790, ymin: -50, ymax: 20, mode: 'SUB' }); assert.equal(s.picked(), 'b,c');
    s.op('select_circle', { x: -810, y: -410, radius: 20 }); assert.equal(s.picked(), 'z');
    s.op('select_lasso', { path: [[-560, -10], [-60, -10], [-60, 300], [-560, 300]] }); assert.equal(s.picked(), 'b,c');
    assert.equal(s.op('select_lasso', { path: [[-560, -10], [-60, -10], [-60, 300], [-560, 300]] }), 'CANCELLED');
  });
  test('along the links one step at a time, and by what nodes have in common', () => {
    const s = scene();
    s.on('b'); s.op('select_linked_to'); assert.equal(s.picked(), 'b,c');
    s.on('b'); s.op('select_linked_from'); assert.equal(s.picked(), 'a,b');
    s.on('b'); s.op('select_grouped', { type: 'TYPE' }); assert.equal(s.picked(), 'b,c,z');
    s.on('a'); assert.equal(s.op('select_grouped', { type: 'TYPE' }), 'CANCELLED', 'the only one of its kind is picked already');
    Object.assign(s.n.a, { useColor: true, color: [1, 0, 0] }); Object.assign(s.n.d, { useColor: true, color: [1, 0, 0] });
    s.op('select_grouped', { type: 'COLOR' }); assert.equal(s.picked(), 'a,d');
    s.on('b'); s.op('select_grouped', { type: 'COLOR' }); assert.equal(s.picked(), 'b,c,o,z', 'without a colour of their own nodes match too');
    s.n.b.label = 'Wall.base'; s.n.z.label = 'Wall.top'; s.n.c.label = 'Roof.top';
    s.on('b'); s.op('select_grouped', { type: 'PREFIX' }); assert.equal(s.picked(), 'b,z');
    s.on('z'); s.op('select_grouped', { type: 'SUFFIX' }); assert.equal(s.picked(), 'c,z');
  });
  test('one of the same kind after another, in the order they are used, and by name', () => {
    const s = scene();
    s.on('b'); s.op('select_same_type_step'); assert.equal(s.picked(), 'c'); s.op('select_same_type_step'); assert.equal(s.picked(), 'z');
    assert.equal(s.op('select_same_type_step'), 'CANCELLED'); s.op('select_same_type_step', { prev: true }); assert.equal(s.picked(), 'c');
    s.op('find_node', { name: 'princ' }); assert.equal(s.picked(), 'd');
    assert.equal(s.op('find_node', { name: 'nothing like it' }), 'CANCELLED');
  });
  test('a press on a node: alone, added, taken away; and on nothing', () => {
    const s = scene();
    s.op('select', { location: [-790, 5] }); assert.equal(s.picked(), 'a');
    s.op('select', { location: [-540, 5], extend: true }); assert.equal(s.picked(), 'a,b');
    s.op('select', { location: [-540, 5], toggle: true }); assert.equal(s.picked(), 'a');
    assert.equal(s.op('select', { location: [5000, 5000] }), 'CANCELLED');
    s.op('select', { location: [5000, 5000], deselect_all: true }); assert.equal(s.picked(), '');
  });
  test('what is picked is no step of undo, and is in the document', () => {
    const s = scene(); s.on('b'); s.op('select_linked_to');
    assert.equal(s.ctx.history.canUndo, false);
    const again = deserialize(serialize(s.doc)); assert.equal(pickedNodes(again, again.materials.at(-1).nodes).length, 2);
  });
});

describe('links', () => {
  test('taking nodes out joins what they had on either side', () => {
    let s = scene(); s.on('b', 'c'); s.op('delete_reconnect'); assert.deepEqual(s.links(), [`a.Color>d.Base Color`, `a.${s.fac}>d.Roughness`, 'd.BSDF>o.Surface'].sort());
    s = scene(); s.on('c'); s.op('delete_reconnect'); assert.ok(s.links().includes(`b.${s.out}>d.Roughness`));
    s = scene(); s.on('d'); s.op('delete_reconnect'); assert.equal(s.links().length, 2, 'a surface has nothing to hand on');
    s = scene(); s.on('b'); s.op('delete'); assert.equal(s.links().length, 3); assert.equal(s.graph.nodes.length, 5);
    s = scene(); s.on('b', 'c'); s.op('links_detach'); assert.ok(s.links().includes(`a.${s.fac}>d.Roughness`)); assert.equal(s.graph.nodes.length, 6); assert.equal(s.links().length, 3);
  });
  test('making links takes the first free input that has an output of its kind', () => {
    const s = scene(); s.graph.links = [];
    s.on('a', 'b', 'd'); s.op('link_make');
    assert.deepEqual(s.links(), [`a.${s.fac}>b.${s.in0}`, `b.${s.out}>d.Metallic`].sort());
    s.op('link_make'); assert.ok(s.links().includes(`a.${s.fac}>b.${s.in1}`)); assert.ok(s.links().includes(`b.${s.out}>d.Roughness`));
    const t = scene(); t.graph.links = []; t.on('a', 'd'); t.op('link_make'); t.op('link_make');
    const tints = nodeSockets(t.n.d).inputs.filter((i) => i.type === 'COLOR').map((i) => `a.Color>d.${i.name}`);
    assert.deepEqual(t.links(), tints.slice(0, 2).sort(), 'colours go into colours, one after another');
  });
  test('cut, mute and lead links around where a drawn way crosses them', () => {
    let s = scene(); s.graph.links = s.graph.links.filter((l) => l.to === s.n.o.id); const way = { path: [[257, -100], [257, 900]] };
    s.op('links_mute', way); assert.deepEqual(s.links(), ['d.BSDF>o.Surface!']); s.op('links_mute', way); assert.deepEqual(s.links(), ['d.BSDF>o.Surface']);
    s.op('add_reroute', way); assert.equal(s.graph.links.length, 2); const dot = s.graph.nodes.find((n) => n.type === 'REROUTE'); assert.equal(dot.values.type, 'SHADER'); assert.ok(Math.abs(dot.x + 6 - 257) < 12, 'it stands where the way crossed');
    s = scene(); s.graph.links = s.graph.links.filter((l) => l.to === s.n.o.id); s.op('links_cut', way); assert.equal(s.graph.links.length, 0);
    assert.equal(s.op('links_cut', way), 'CANCELLED');
  });
  test('a muted link is as if it were not there', () => {
    const s = scene(); s.n.d.values.Roughness = 0.25; const at = () => evalShader(s.graph, { uv: [0.3, 0.3], position: [0.3, 0.3, 0.3], normal: [0, 0, 1] }).roughness;
    assert.notEqual(at(), 0.25); s.graph.links.find((l) => l.in === 'Roughness').muted = true; assert.equal(at(), 0.25);
  });
  test('two sockets by name; never in a circle', () => {
    const s = scene(); s.op('link', { from_node: s.n.z.id, to_node: s.n.b.id, to_socket: s.in1 }); assert.ok(s.links().includes(`z.${s.out}>b.${s.in1}`));
    assert.equal(s.op('link', { from_node: s.n.c.id, to_node: s.n.b.id }), 'CANCELLED');
    s.op('link', { detach: true, to_node: s.n.b.id, to_socket: s.in1 }); assert.equal(s.links().some((l) => l.startsWith('z.')), false);
  });
  test('a node put on a link takes it through, and what follows makes room', () => {
    const s = scene(); const i = s.graph.links.findIndex((l) => l.in === 'Surface'); s.on('z');
    const j = s.graph.links.findIndex((l) => l.to === s.n.c.id); s.op('translate_attach', { value: [400, 400], insert: j });
    assert.ok(s.links().includes(`b.${s.out}>z.${s.in0}`)); assert.ok(s.links().includes(`z.${s.out}>c.${s.in1}`)); assert.ok(i >= 0);
    s.op('insert_offset', { node: s.n.z.id }); assert.ok(s.n.z.x >= s.n.b.x + 214 + 80); assert.ok(s.n.c.x >= s.n.z.x + 214 + 80); assert.ok(s.n.o.x > s.n.d.x);
  });
});

describe('copies, frames and switches', () => {
  test('copies stand where the nodes stand, linked among themselves; with their inputs if asked', () => {
    let s = scene(); s.on('b', 'c'); s.op('duplicate'); assert.equal(s.graph.nodes.length, 8); assert.equal(s.graph.links.length, 6); const made = pickedNodes(s.doc, s.graph); assert.equal(made.length, 2); assert.deepEqual(made.map((n) => n.x), [-550, -300]); assert.ok(made.includes(activeNode(s.doc, s.graph)));
    s = scene(); s.on('b'); s.op('duplicate', { keep_inputs: true }); assert.equal(s.graph.links.filter((l) => l.from === s.n.a.id && l.out === s.fac).length, 2);
    s = scene(); s.on('b'); s.op('duplicate_move', { value: [10, 20] }); assert.deepEqual([pickedNodes(s.doc, s.graph)[0].x, pickedNodes(s.doc, s.graph)[0].y], [-540, 20]);
    assert.equal(s.ctx.history.undoStack.length, 1, 'one step of undo');
  });
  test('the clipboard: the middle goes where it is asked to', () => {
    const s = scene(); s.on('b', 'c'); s.op('clipboard_copy'); s.op('clipboard_paste', { offset: [1000, 1000] });
    const made = pickedNodes(s.doc, s.graph); assert.equal(made.length, 2); assert.equal(s.graph.links.length, 6); assert.equal((made[0].x + made[1].x + 214) / 2, 1000);
  });
  test('frames: around nodes, in one another, left and entered', () => {
    const s = scene(); s.on('b', 'c'); s.op('join'); const f = activeNode(s.doc, s.graph); assert.equal(f.type, 'FRAME'); assert.equal(s.n.b.frame, f.id); assert.ok(f.x < -550 && f.x + f.values.width > -300 + 214);
    s.on('b'); s.op('join'); const g = activeNode(s.doc, s.graph); assert.equal(g.frame, f.id); assert.equal(s.n.b.frame, g.id);
    s.on('b'); s.op('detach'); assert.equal(s.n.b.frame, undefined); s.op('attach'); assert.equal(s.n.b.frame, g.id, 'the innermost one under it');
    pick(s.doc, s.graph, [s.n.z, f]); setActive(s.doc, f); s.op('parent_set'); assert.equal(s.n.z.frame, f.id); assert.ok(f.y <= s.n.z.y);
    pick(s.doc, s.graph, [f]); s.op('delete'); assert.equal(g.frame, undefined); assert.equal(s.n.c.frame, undefined);
  });
  test('switches go on for all when any is off', () => {
    const s = scene(); s.n.b.muted = true; s.on('b', 'c', 'o'); s.op('mute_toggle'); assert.equal(s.n.c.muted, true); assert.equal(s.n.o.muted, undefined, 'an output cannot be muted'); s.op('mute_toggle'); assert.equal(s.n.b.muted, undefined);
    s.op('hide_toggle'); assert.equal(s.n.b.collapsed, true); s.op('options_toggle'); assert.equal(s.n.b.hideOptions, true); s.op('preview_toggle'); assert.equal(s.n.b.preview, true); assert.equal(s.n.o.preview, undefined);
    s.on('b'); s.op('hide_socket_toggle'); assert.deepEqual(s.n.b.hiddenSockets.out, []); assert.equal(s.n.b.hiddenSockets.in.includes(s.in0), false); assert.ok(s.n.b.hiddenSockets.in.includes(s.in1)); s.op('hide_socket_toggle'); assert.equal(s.n.b.hiddenSockets, undefined);
    s.op('collapse_hide_unused_toggle'); assert.equal(s.n.b.collapsed, undefined); s.op('collapse_hide_unused_toggle'); assert.ok(s.n.b.collapsed && s.n.b.hiddenSockets);
    s.n.b.useColor = true; s.n.b.color = [0.1, 0.2, 0.3]; s.on('b', 'c'); s.op('node_copy_color'); assert.deepEqual(s.n.c.color, [0.1, 0.2, 0.3]); s.op('node_color_preset_add', { name: 'Deep' }); assert.equal(s.ctx.nodeColorPresets.length, 1); s.op('node_color_preset_add', { remove_active: true }); assert.equal(s.ctx.nodeColorPresets.length, 0);
    s.op('resize', { node: s.n.b.id, width: 5 }); assert.equal(s.n.b.width, 100);
  });
});

describe('groups', () => {
  const val = (s) => evalShader(s.graph, { uv: [0.3, 0.3], position: [0.31, 0.2, 0.7], normal: [0, 0, 1] }).roughness;
  test('made of nodes, with what crosses the edge as sockets; the picture stays', () => {
    const s = scene(); const was = val(s); s.on('b', 'c'); s.op('group_make'); const g = activeNode(s.doc, s.graph); assert.equal(g.group.name, 'NodeGroup'); assert.deepEqual([g.group.inputs.length, g.group.outputs.length], [1, 1]); assert.equal(val(s), was); assert.equal(s.doc.nodeGroups.length, 1);
    s.op('group_edit'); assert.equal(spaceOf(s.ctx).graph, g.group.graph); s.op('tree_path_parent'); assert.equal(spaceOf(s.ctx).graph, s.graph); assert.equal(pickedNodes(s.doc, s.graph)[0], g);
    s.op('group_ungroup'); assert.equal(pickedNodes(s.doc, s.graph).length, 2); assert.equal(val(s), was); assert.equal(s.graph.nodes.length, 6);
  });
  test('one node alone shows all its sockets, with what was typed in them', () => {
    const s = scene(); s.n.z.values[s.in0] = 0.7; s.on('z'); s.op('group_make'); const g = activeNode(s.doc, s.graph); assert.equal(g.group.name, NODE_TYPES.MATH.en); assert.equal(g.group.inputs.length, nodeSockets(s.n.z).inputs.length); assert.equal(g.values[g.group.inputs[0].name], 0.7);
  });
  test('two uses of one group can both be taken apart', () => {
    const s = scene(); s.on('b', 'c'); s.op('group_make'); s.op('duplicate'); s.op('select_all', { action: 'SELECT' }); s.op('group_ungroup'); assert.equal(new Set(s.graph.nodes.map((n) => n.id)).size, s.graph.nodes.length); assert.equal(s.graph.nodes.filter((n) => n.type === 'MATH').length, 5);
  });
  test('more nodes put in, and taken out again as copies or for good', () => {
    const s = scene(); const was = val(s); s.on('c'); s.op('group_make'); const g = activeNode(s.doc, s.graph); pick(s.doc, s.graph, [g, s.n.b]); s.op('group_insert'); assert.equal(s.graph.nodes.includes(s.n.b), false); assert.ok(g.group.graph.nodes.some((n) => n.id === s.n.b.id)); assert.equal(val(s), was, 'the picture stays');
    s.op('group_edit'); pick(s.doc, g.group.graph, [g.group.graph.nodes.find((n) => n.type === 'MATH')]); s.op('group_separate', { type: 'COPY' }); assert.equal(g.group.graph.nodes.filter((n) => n.type === 'MATH').length, 2); assert.equal(s.graph.nodes.filter((n) => n.type === 'MATH').length, 2);
    pick(s.doc, s.graph, [g]); s.op('group_edit'); pick(s.doc, g.group.graph, [g.group.graph.nodes.find((n) => n.type === 'MATH')]); s.op('group_separate', { type: 'MOVE' }); assert.equal(g.group.graph.nodes.filter((n) => n.type === 'MATH').length, 1);
  });
  test('empty groups, groups by name, and the width new ones get', () => {
    const s = scene(); s.op('add_empty_group', { x: 5, y: 6 }); const g = activeNode(s.doc, s.graph); assert.deepEqual([g.x, g.y, g.group.inputs.length, g.group.graph.nodes.map((n) => n.x)], [5, 6, 0, [-340, 200]]);
    g.width = 300; s.op('default_group_width_set'); s.op('add_group', { name: 'NodeGroup', x: 0, y: 0 }); assert.equal(activeNode(s.doc, s.graph).width, 300);
    assert.equal(canRun(s.ctx, 'node.add_group_asset'), false); s.op('group_asset_mark', { name: 'NodeGroup' }); s.op('add_group_asset', { relative_asset_identifier: 'NodeTree/NodeGroup' }); assert.equal(s.graph.nodes.filter((n) => n.type === 'GROUP').length, 3);
    s.op('group_edit'); assert.equal(canRun(s.ctx, 'node.add_group'), false, 'a group cannot hold itself');
  });
});

describe('what goes into a group', () => {
  const inside = () => { const s = scene(); s.on('b', 'c'); s.op('group_make'); s.op('group_edit'); const g = spaceOf(s.ctx).hosts[0]; return { ...s, g, face: () => g.group.graph.interface, list: () => shownFace(g.group.graph.interface).map((x) => `${'  '.repeat(x.depth)}${x.kind[0]}:${x.item.name}`) }; };
  test('new sockets stand by the active one; panels take what is made in them', () => {
    const s = inside(); s.op('interface_item_new', { item_type: 'INPUT' }); assert.equal(activeItem(s.face()).item.name, 'Socket'); assert.equal(s.g.group.inputs.length, 2); assert.equal(nodeSockets(s.g).inputs.length, 2);
    s.op('interface_item_new', { item_type: 'PANEL' }); assert.equal(activeItem(s.face()).kind, 'PANEL'); s.op('interface_item_new', { item_type: 'INPUT', socket_type: 'BOOLEAN' }); assert.equal(activeItem(s.face()).item.panel, 1);
    assert.deepEqual(s.list().map((x) => x.replace(/^(\s*)([IO]):(?!Socket).*/, '$1$2')), ['O', 'I', 'I:Socket', 'P:Panel', '  I:Socket.001']);
  });
  test('a switch in a panel head takes the panel name, and lets go again', () => {
    const s = inside(); s.op('interface_item_new', { item_type: 'PANEL' }); s.op('interface_item_new', { item_type: 'INPUT' }); s.op('interface_item_new', { item_type: 'INPUT', socket_type: 'BOOLEAN' }); s.op('interface_item_make_panel_toggle');
    const t = s.g.group.inputs.find((x) => x.panelToggle); assert.equal(t.name, 'Panel'); assert.equal(s.g.group.inputs.filter((x) => x.panel)[0], t, 'first in its panel'); assert.equal(activeItem(s.face()).kind, 'PANEL');
    s.op('interface_item_unlink_panel_toggle'); assert.equal(s.g.group.inputs.some((x) => x.panelToggle), false); assert.equal(activeItem(s.face()).kind, 'INPUT');
  });
  test('copies, and a panel that goes leaves what was in it', () => {
    const s = inside(); s.op('interface_item_new', { item_type: 'PANEL' }); s.op('interface_item_new', { item_type: 'INPUT' }); s.op('interface_item_duplicate'); assert.equal(s.g.group.inputs.filter((x) => x.panel === 1).length, 2);
    const at = shownFace(s.face()).findIndex((x) => x.kind === 'PANEL'); s.op('interface_item_duplicate', { active: at }); assert.equal(s.face().panels.length, 2); assert.equal(s.g.group.inputs.filter((x) => x.panel === 2).length, 2);
    s.op('interface_item_remove', { active: at }); assert.equal(s.face().panels.length, 1); assert.equal(s.g.group.inputs.filter((x) => !x.panel).length, 3);
  });
  test('names and places: links outside and inside follow, in every use', () => {
    const s = inside(); s.op('interface_item_new', { item_type: 'INPUT' }); const { name } = s.g.group.inputs[0]; s.op('interface_item_rename', { item: 0, name: 'Height' });
    assert.ok(s.graph.links.some((l) => l.to === s.g.id && l.in === 'Height')); assert.ok(s.g.group.graph.links.some((l) => l.out === 'Height')); assert.notEqual(name, 'Height');
    s.op('interface_item_move', { item: 0, to: 1 }); assert.deepEqual(s.g.group.inputs.map((x) => x.name), ['Socket', 'Height']); s.op('interface_item_remove', { item: 1 }); assert.equal(s.graph.links.some((l) => l.to === s.g.id), false);
    s.op('add_group_input_node', { socket_identifier: 'Socket' }); const n = activeNode(s.doc, spaceOf(s.ctx).graph); assert.equal(n.type, 'NG_INPUT'); assert.deepEqual(n.hiddenSockets.out, []);
  });
});

describe('adding nodes and seeing them', () => {
  test('a node by Blender name with settings; a colour with or without gamma; a picture', () => {
    const s = scene(); s.op('add_node', { type: 'ShaderNodeMath', settings: [{ name: 'operation', value: "'MULTIPLY'" }], x: 1, y: 2 }); assert.equal(activeNode(s.doc, s.graph).values.operation, 'MULTIPLY');
    s.op('add_node', { type: 'ShaderNodeTexNoise', visible_output: 'Color' }); assert.ok(activeNode(s.doc, s.graph).hiddenSockets.out.includes(s.fac));
    s.op('add_color', { color: [0.5, 0, 1, 1], gamma: true }); assert.ok(Math.abs(activeNode(s.doc, s.graph).values.color[0] - 0.21404) < 1e-4);
    s.doc.images.push({ id: 'img1', name: 'Bricks' }); s.op('add_image', { name: 'Bricks' }); assert.equal(activeNode(s.doc, s.graph).values.image, 'img1'); assert.equal(s.op('add_node', { type: 'NoSuchNode' }), 'CANCELLED'); assert.equal(s.op('add_node', {}), 'CANCELLED', 'without a kind there is a menu, and none here');
  });
  test('a node linked to the output, also from within a group; its outputs in turn', () => {
    const s = scene(); s.on('a'); s.op('connect_to_output'); const top = () => s.graph.links.find((l) => l.to === s.n.o.id && l.in === 'Surface'); const first = top().out; s.op('connect_to_output'); assert.notEqual(top().out, first);
    const seen = evalShader(s.graph, { uv: [0.3, 0.3], position: [0.3, 0.2, 0.7], normal: [0, 0, 1] }); assert.ok(seen.emission.some((x) => x > 0), 'a colour glows');
    const t = scene(); t.on('b', 'c'); t.op('group_make'); t.op('group_edit'); const g = spaceOf(t.ctx).hosts[0]; pick(t.doc, g.group.graph, [g.group.graph.nodes.find((n) => n.type === 'MATH')]); t.op('connect_to_output'); assert.equal(t.graph.links.find((l) => l.to === t.n.o.id && l.in === 'Surface').from, g.id); assert.equal(g.group.outputs.length, 2);
    t.op('tree_path_parent'); t.on('d'); t.op('connect_to_output'); assert.equal(t.graph.links.find((l) => l.to === t.n.o.id && l.in === 'Surface').from, t.n.d.id); assert.equal(g.group.outputs.length, 1, 'the socket for looking in goes again');
  });
  const geo = () => { const doc = startupScene(); const obj = doc.objects.find((o) => o.type === 'MESH'); doc.activeId = obj.id; doc.selected = [obj.id]; const ctx = { doc, history: new History(), nodeSpace: { state: { tree: 'GEOMETRY', groupPath: [] } } }; ctx.history.reset(doc); return { doc, obj, ctx, op: (id, p) => run(ctx, `node.${id}`, p), graph: () => spaceOf(ctx).graph }; };
  test('a modifier with a new tree, a new tree for it, and viewers', () => {
    const s = geo(); s.op('new_geometry_nodes_modifier'); assert.equal(s.obj.modifiers.at(-1).name, 'GeometryNodes'); assert.deepEqual(s.graph().nodes.map((n) => [n.x, n.y]), [[-340, 0], [200, 0]]); const was = s.graph(); s.op('new_geometry_node_group_assign'); assert.notEqual(s.graph(), was);
    s.op('add_node', { type: 'GeometryNodeInputPosition' }); s.op('link_viewer'); const v = s.graph().nodes.find((n) => n.type === 'VIEWER'); assert.equal(v.values.active, true); assert.equal(v.values.data_type, 'FLOAT_VECTOR'); assert.ok(s.graph().links.some((l) => l.to === v.id && l.in === 'Geometry'), 'it is seen on a geometry');
    pick(s.doc, s.graph(), [v]); s.op('deactivate_viewer'); assert.equal(v.values.active, false); s.op('activate_viewer'); assert.equal(v.values.active, true);
    s.op('add_object'); assert.equal(activeNode(s.doc, s.graph()).values.Object, s.obj.id); s.op('add_collection'); s.op('add_import_node', { directory: 'C:/x', files: [{ name: 'a.obj' }, { name: 'b.csv' }, { name: 'c.zip' }] }); assert.deepEqual(pickedNodes(s.doc, s.graph()).map((n) => [n.type, n.values.Path]), [['IMPORT_OBJ', 'C:/x/a.obj'], ['IMPORT_CSV', 'C:/x/b.csv']]);
    assert.equal(canRun(s.ctx, 'node.add_mask'), false); void defaultGeometryGraph;
  });
  test('compositor: viewers by key, file sockets, matte layers, the viewer region', () => {
    const s = geo(); run(s.ctx, 'compositor.use_nodes'); s.ctx.nodeSpace.state.tree = 'COMPOSITOR'; const [rl] = s.graph().nodes; pick(s.doc, s.graph(), [rl]); s.op('viewer_shortcut_set', { viewer_index: 1 }); s.op('add_node', { type: 'CMP_BLUR' }); s.op('viewer_shortcut_set', { viewer_index: 2 });
    const views = s.graph().nodes.filter((n) => n.type === 'CMP_VIEWER'); assert.deepEqual(views.map((n) => n.shortcut).sort(), [1, 2]); s.op('viewer_shortcut_get', { viewer_index: 1 }); assert.deepEqual(views.map((n) => Boolean(n.values.active)), views.map((n) => n.shortcut === 1));
    s.op('add_node', { type: 'CompositorNodeOutputFile' }); const f = activeNode(s.doc, s.graph()); s.op('output_file_add_socket'); assert.deepEqual(f.values.slots.map((x) => x.name), ['Image', 'Image_001']); s.op('output_file_move_active_socket', { direction: 'UP' }); assert.deepEqual([f.values.slots[0].name, f.values.activeSlot], ['Image_001', 0]); s.op('output_file_remove_active_socket'); assert.deepEqual([f.values.slots.length, f.values.activeSlot], [1, 0]);
    s.op('add_node', { type: 'CompositorNodeCryptomatte' }); const c = activeNode(s.doc, s.graph()); s.op('cryptomatte_layer_add'); assert.ok(nodeSockets(c).inputs.some((x) => x.name === 'Crypto 03')); s.op('cryptomatte_layer_remove'); s.op('cryptomatte_layer_remove'); assert.equal(c.values.layers, 2);
    s.op('viewer_border', { xmin: 0.75, xmax: 0.25, ymin: 0, ymax: 0.5 }); assert.deepEqual(s.doc.compositorBorder, { x0: 0.25, y0: 0, x1: 0.75, y1: 0.5 }); s.op('clear_viewer_border'); assert.equal(s.doc.compositorBorder, null);
  });
  test('the glTF output group is made once; a script node takes its text again', () => {
    const s = scene(); s.op('gltf_settings_node_operator'); s.op('gltf_settings_node_operator'); assert.equal(s.doc.nodeGroups.length, 1); assert.deepEqual(activeNode(s.doc, s.graph).group.inputs.map((x) => x.name), ['Occlusion', 'Thickness', 'Specular', 'Specular Color']);
    s.op('add_node', { type: 'ShaderNodeScript' }); const n = activeNode(s.doc, s.graph); s.doc.texts.push({ id: 't1', name: 'x.osl', body: 'shader A(float Far = 2, output color Out = 0) { Out = Far; }' }); n.values.text = 't1'; addLink(s.graph, s.n.z.id, s.out, n.id, 'Scale'); s.op('shader_script_update'); assert.deepEqual(nodeSockets(n).inputs.map((x) => x.name), ['Far']); assert.equal(s.graph.links.some((l) => l.to === n.id), false);
    s.op('new_node_tree', { type: 'GEOMETRY', name: 'Hey' }); assert.equal(s.doc.nodeGroups.at(-1).name, 'Hey');
  });
  test('every one of these operators has both names', () => { for (const id of ['select', 'links_cut', 'join', 'group_make', 'add_node', 'viewer_border']) { const o = getOp(`node.${id}`); assert.ok(o.en && o.ko && o.icon); } });
});
before(() => {});

test('a new frame fits itself to what it holds; one of an older document keeps its size', async () => {
  const { createNode } = await import('../../src/core/nodes.js');
  assert.equal(createNode('FRAME').shrink, true);
  assert.equal(createNode('MATH').shrink, undefined);
  const { createDefaultScene, serialize, deserialize } = await import('../../src/core/doc.js');
  const doc = createDefaultScene(); const mat = doc.materials[0];
  mat.nodes = { nodes: [{ id: 'old', type: 'FRAME', x: 0, y: 0, values: { width: 300, height: 200 } }], links: [] };
  const back = deserialize(serialize(doc)).materials[0].nodes.nodes.find((n) => n.id === 'old');
  assert.deepEqual([back.shrink, back.values.width], [undefined, 300]);
});
