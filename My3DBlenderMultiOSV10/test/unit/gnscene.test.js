// Geometry node trees at work: in a modifier, in zones, baked, as tools, and drawn.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addObject, createDocument, evaluatedMesh, setFrame } from '../../src/core/doc.js';
import { cubeMesh } from '../../src/core/mesh.js';
import { createModifier } from '../../src/core/modifiers.js';
import { createNode, evalGeometryNodes, nodeSockets } from '../../src/core/nodes.js';
import { run } from '../../src/core/ops.js';
import { buildRenderScene } from '../../src/core/pathtracer.js';
import { sceneInstances } from '../../src/core/scenes.js';
import { sceneVolumes } from '../../src/core/simulation.js';
import { bakeables, bakeFile } from '../../src/core/gn/bakes.js';
import { forgetFiles, putFile } from '../../src/core/gn/files.js';
import { isFirstTree } from '../../src/core/gn/index.js';
import { addItem, addZone, changeItem, changeSocket, interfaceOf, menuEntries, removeItem } from '../../src/core/gn/items.js';
import { drawnData, lastRun, objectSet } from '../../src/core/gn/scene.js';
import { deserialize, serialize } from '../../src/core/doc.js';

const near = (a, b, tolerance = 1e-4) => assert.ok(Math.abs(a - b) <= tolerance, `${a} against ${b}`);
const GEO = { name: 'Geometry', type: 'GEOMETRY' };
/** An object with a tree: build(N, L, in, out, graph) adds nodes and wires them. Gives { doc, obj, mod, graph }. */
function scene(build, { type = 'MESH', data = cubeMesh(2), inputs = [], outputs = [], name = 'A', doc = createDocument() } = {}) {
  doc.objects = doc.objects.filter((o) => o.name !== 'Cube');
  const obj = addObject(doc, { type, name, data, materials: [] });
  const mod = createModifier('NODES');
  const [from, to] = [createNode('GROUP_INPUT', 0, 0), createNode('GROUP_OUTPUT', 900, 0)];
  const graph = { kind: 'GEOMETRY', engine: 2, interface: { inputs: [GEO, ...inputs], outputs: [GEO, ...outputs] }, nodes: [from, to], links: [] };
  from.sockets = graph.interface.inputs; to.sockets = graph.interface.outputs;
  const N = (kind, values) => { const n = createNode(kind, 0, 0, values ?? {}); graph.nodes.push(n); return n; };
  const L = (a, out, b, into) => graph.links.push({ from: a.id, out, to: b.id, in: into });
  build(N, L, from, to, graph);
  mod.graph = graph; obj.modifiers = [mod]; doc.activeId = obj.id; doc.selection = [obj.id]; obj.selected = true;
  return { doc, obj, mod, graph };
}
const moved = (N, L, offset = [0, 0, 0.5]) => { const n = N('SET_POSITION', { Offset: offset }); return (from, to) => { L(...from, n, 'Geometry'); L(n, 'Geometry', ...to); }; };
const ctxOf = (doc, more = {}) => ({ doc, history: { push() {}, amend() {} }, undo() {}, notify() {}, ...more });

describe('geometry nodes modifier', () => {
  test('inputs are settings of the modifier: values, an attribute in place of a value, and defaults', () => {
    const { doc, obj, mod } = scene((N, L, i, o) => { const s = N('SET_POSITION'); const c = N('COMBINE_XYZ'); L(i, 'Geometry', s, 'Geometry'); L(i, 'Up', c, 'Z'); L(c, 'Vector', s, 'Offset'); L(s, 'Geometry', o, 'Geometry'); }, { inputs: [{ name: 'Up', type: 'VALUE', def: 0.25 }] });
    near(evaluatedMesh(doc, obj).verts[0][2], -0.75);
    mod.inputs = { Up: 2 }; near(evaluatedMesh(doc, obj).verts[0][2], 1);
    obj.data.attributes = { lift: { domain: 'POINT', type: 'FLOAT', values: obj.data.verts.map((_, i) => i) } };
    mod.inputs = { Up: { attribute: 'lift' } }; evaluatedMesh(doc, obj).verts.forEach((v, i) => near(v[2], obj.data.verts[i][2] + i));
  });
  test('output attributes get the name the modifier gives them, on their domain', () => {
    const { doc, obj, mod } = scene((N, L, i, o) => { const x = N('INDEX'); L(i, 'Geometry', o, 'Geometry'); L(x, 'Index', o, 'Number'); }, { outputs: [{ name: 'Number', type: 'INT', domain: 'FACE' }] });
    assert.equal(evaluatedMesh(doc, obj).attributes?.number, undefined);
    mod.outputs = { Number: 'number' }; const a = evaluatedMesh(doc, obj).attributes.number;
    assert.equal(a.domain, 'FACE'); assert.deepEqual(Array.from(a.values), [0, 1, 2, 3, 4, 5]);
  });
  test('the mesh keeps its materials, uv, colours, creases, sharp edges and vertex groups', () => {
    const data = cubeMesh(2); data.uvs = data.faces.map((f) => f.map((_, k) => [k / 4, 0.5])); data.colors = data.verts.map((_, i) => [i / 8, 0, 1]); data.faceMat = [0, 1, 0, 1, 0, 1];
    data.vgroups = [{ name: 'top', w: { 4: 1, 5: 0.5 } }]; data.marks = { crease: { '0_1': 0.5 }, sharp: { '0_1': true }, seam: { '1_2': true } }; data.smooth = true;
    const { doc, obj } = scene((N, L, i, o) => moved(N, L)([i, 'Geometry'], [o, 'Geometry']), { data });
    const m = evaluatedMesh(doc, obj);
    assert.deepEqual(m.uvs, data.uvs); assert.deepEqual(m.faceMat, data.faceMat); assert.deepEqual(m.vgroups, data.vgroups); assert.equal(m.smooth, true);
    m.colors.forEach((c, i) => near(c[0], i / 8)); near(m.marks.crease['0_1'], 0.5); assert.ok(m.marks.sharp['0_1'] && m.marks.seam['1_2']);
  });
  test('a material set by a node comes with the result', () => {
    const doc = createDocument(); doc.materials = [...(doc.materials ?? []), { id: 'red', name: 'Red', baseColor: [1, 0, 0] }];
    const { obj } = scene((N, L, i, o) => { const s = N('GN_SET_MATERIAL', { Material: 'red' }); L(i, 'Geometry', s, 'Geometry'); L(s, 'Geometry', o, 'Geometry'); }, { doc });
    assert.ok([...evaluatedMesh(doc, obj, { apart: {} }).materials].includes('red'));
  });
  test('a link that is muted counts as none', () => {
    const { doc, obj, graph } = scene((N, L, i, o) => { const s = N('SET_POSITION', { Offset: [0, 0, 1] }); const v = N('COMBINE_XYZ', { X: 5 }); L(i, 'Geometry', s, 'Geometry'); L(v, 'Vector', s, 'Offset'); L(s, 'Geometry', o, 'Geometry'); });
    near(evaluatedMesh(doc, obj).verts[0][0], 4); graph.links[1].muted = true; near(evaluatedMesh(doc, obj).verts[0][0], -1); near(evaluatedMesh(doc, obj).verts[0][2], 0);
  });
  test('a tree of the first set, whose nodes have the old ids, gives what it gave', () => {
    const [from, box, join, to] = [createNode('GROUP_INPUT', 0, 0), createNode('MESH_CUBE', 0, 0), createNode('JOIN_GEOMETRY', 0, 0), createNode('GROUP_OUTPUT', 0, 0)];
    const graph = { kind: 'GEOMETRY', nodes: [from, box, join, to], links: [{ from: from.id, out: 'Geometry', to: join.id, in: 'A' }, { from: box.id, out: 'Mesh', to: join.id, in: 'B' }, { from: join.id, out: 'Geometry', to: to.id, in: 'Geometry' }] };
    assert.equal(isFirstTree(graph), true); assert.equal(evalGeometryNodes(graph, cubeMesh(2)).verts.length, 16);
  });
  test('a viewer shows what it takes in, only where it is asked for', () => {
    const { doc, obj, graph } = scene((N, L, i, o) => { const v = N('VIEWER', { active: true }); const c = N('MESH_UV_SPHERE', { Segments: 8, Rings: 4 }); L(c, 'Mesh', v, 'Geometry'); L(i, 'Geometry', o, 'Geometry'); });
    assert.equal(evaluatedMesh(doc, obj).verts.length, 8); assert.equal(evaluatedMesh(doc, obj, { view: true }).verts.length, 26);
    delete graph.nodes.find((n) => n.type === 'VIEWER').values.active; assert.equal(evaluatedMesh(doc, obj, { view: true }).verts.length, 8);
  });
  test('warnings of nodes are kept with the modifier', () => {
    const { doc, obj, mod } = scene((N, L, i, o) => { const s = N('REMOVE_ATTRIBUTE', { Name: 'nothing' }); L(i, 'Geometry', s, 'Geometry'); L(s, 'Geometry', o, 'Geometry'); });
    evaluatedMesh(doc, obj); assert.match(lastRun(mod).warnings[0].message, /does not exist: "nothing"/);
  });
});

describe('what trees make is drawn', () => {
  const onPoints = (N, L, i, o) => { const s = N('GN_INSTANCE_ON_POINTS', { Scale: [0.2, 0.2, 0.2] }); const c = N('GN_MESH_CUBE'); L(i, 'Geometry', s, 'Points'); L(c, 'Mesh', s, 'Instance'); L(s, 'Instances', o, 'Geometry'); };
  test('instances stay instances: one mesh, drawn at every place', () => {
    const { doc, obj } = scene(onPoints);
    const list = sceneInstances(doc, { nodes: true }).filter((x) => x.owner === obj);
    assert.equal(list.length, 8); assert.equal(new Set(list.map((x) => x.object.data)).size, 1); assert.equal(evaluatedMesh(doc, obj, { apart: {} })?.verts.length ?? 0, 0);
    assert.equal(evaluatedMesh(doc, obj).verts.length, 64);
  });
  test('curves, points and volumes reach the renderer', () => {
    const doc = createDocument();
    scene((N, L, i, o) => { const c = N('MESH_TO_CURVE'); L(i, 'Geometry', c, 'Mesh'); L(c, 'Curve', o, 'Geometry'); }, { doc, name: 'C' });
    assert.ok(buildRenderScene(doc, { width: 8, height: 8 }).triMat.length > 12, 'tubes');
    scene((N, L, i, o) => { const c = N('GN_MESH_TO_POINTS', { Radius: 0.1 }); L(i, 'Geometry', c, 'Mesh'); L(c, 'Points', o, 'Geometry'); }, { doc, name: 'P' });
    assert.ok(evaluatedMesh(doc, doc.objects.at(-1)).verts.length > 8 * 6, 'balls');
    scene((N, L, i, o) => { const c = N('MESH_TO_VOLUME'); L(i, 'Geometry', c, 'Mesh'); L(c, 'Volume', o, 'Geometry'); }, { doc, name: 'V' });
    assert.equal(sceneVolumes(doc).length, 1);
  });
  test('a curve object goes through a tree as a curve', () => {
    const data = { splines: [{ kind: 'BEZIER', points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], cyclic: false }], bevelDepth: 0.1, resolution: 12 };
    const { doc, obj } = scene((N, L, i, o) => L(i, 'Geometry', o, 'Geometry'), { type: 'CURVE', data });
    const through = evaluatedMesh(doc, obj); const plain = evaluatedMesh(doc, { ...obj, modifiers: [] });
    assert.equal(through.verts.length, plain.verts.length); through.verts.forEach((v, i) => v.forEach((x, k) => near(x, plain.verts[i][k])));
  });
  test('a drawing goes through a tree as layers of curves', () => {
    const data = { layers: [{ name: 'L', color: [1, 0, 0], strokes: [{ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], width: 4, frame: 1 }] }] };
    const { doc, obj } = scene((N, L, i, o) => { const c = N('TRANSFORM_GEOMETRY', { Translation: [0, 0, 1] }); L(i, 'Geometry', c, 'Geometry'); L(c, 'Geometry', o, 'Geometry'); }, { type: 'GPENCIL', data });
    assert.deepEqual(drawnData(doc, obj, 1).layers[0].strokes[0].points.map((p) => p.slice(0, 3)), [[0, 0, 1], [1, 0, 1], [1, 1, 1]]);
  });
});

describe('zones with several items', () => {
  test('a repeat zone carries geometry, a number and a vector at once', () => {
    const { doc, obj } = scene((N, L, i, o, g) => {
      const [a, b] = addZone(g, 'REPEAT'); addItem(g, b, 'repeat_items', { type: 'FLOAT', name: 'Sum' }); addItem(g, b, 'repeat_items', { type: 'VECTOR', name: 'Step' });
      a.values.Iterations = 4; a.values.Sum = 1; a.values.Step = [0, 0, 1]; g.links = g.links.filter((l) => l.from !== a.id);
      const add = N('MATH', { operation: 'MULTIPLY', B: 2 }); const s = N('SET_POSITION'); const c = N('COMBINE_XYZ');
      L(i, 'Geometry', a, 'Geometry'); L(a, 'Geometry', s, 'Geometry'); L(a, 'Step', s, 'Offset'); L(s, 'Geometry', b, 'Geometry'); L(a, 'Sum', add, 'A'); L(add, 'Value', b, 'Sum'); L(a, 'Step', b, 'Step');
      const t = N('SET_POSITION'); L(b, 'Geometry', t, 'Geometry'); L(b, 'Sum', c, 'X'); L(c, 'Vector', t, 'Offset'); L(t, 'Geometry', o, 'Geometry');
    });
    const m = evaluatedMesh(doc, obj); near(m.verts[0][2], 3); near(m.verts[0][0], 15);
  });
  test('for each element: every face on its own, and a value left on the original', () => {
    const { doc, obj } = scene((N, L, i, o, g) => {
      const [a, b] = addZone(g, 'FOREACH_GEOMETRY_ELEMENT'); b.values.domain = 'FACE'; addItem(g, b, 'main_items', { type: 'INT', name: 'Twice' });
      g.links = g.links.filter((l) => l.from !== a.id); const m = N('MATH', { operation: 'MULTIPLY', B: 2 });
      L(i, 'Geometry', a, 'Geometry'); L(a, 'Index', m, 'A'); L(m, 'Value', b, 'Twice');
      const s = N('STORE_NAMED_ATTRIBUTE', { data_type: 'INT', domain: 'FACE', Name: 'twice' }); L(b, 'Geometry', s, 'Geometry'); L(b, 'Twice', s, 'Value'); L(s, 'Geometry', o, 'Geometry');
    });
    assert.deepEqual(Array.from(evaluatedMesh(doc, obj).attributes.twice.values), [0, 2, 4, 6, 8, 10]);
  });
  test('a closure gives its value where it is run', () => {
    const { doc, obj } = scene((N, L, i, o, g) => {
      const [a, b] = addZone(g, 'CLOSURE'); addItem(g, b, 'input_items', { type: 'FLOAT', name: 'In' }); addItem(g, b, 'output_items', { type: 'FLOAT', name: 'Out' });
      const m = N('MATH', { operation: 'MULTIPLY', B: 3 }); L(a, 'In', m, 'A'); L(m, 'Value', b, 'Out');
      const e = N('EVALUATE_CLOSURE', { input_items: [{ name: 'In', type: 'FLOAT' }], output_items: [{ name: 'Out', type: 'FLOAT' }], In: 2 }); L(b, 'Closure', e, 'Closure');
      const c = N('COMBINE_XYZ'); L(e, 'Out', c, 'Z'); const s = N('SET_POSITION'); L(i, 'Geometry', s, 'Geometry'); L(c, 'Vector', s, 'Offset'); L(s, 'Geometry', o, 'Geometry');
    });
    near(evaluatedMesh(doc, obj).verts[0][2], 5);
  });
  const simulation = () => scene((N, L, i, o, g) => {
    const [a, b] = addZone(g, 'SIMULATION'); g.links = g.links.filter((l) => l.from !== a.id); addItem(g, b, 'state_items', { type: 'FLOAT', name: 'Age' });
    L(i, 'Geometry', a, 'Geometry'); moved(N, L, [0, 0, 0.5])([a, 'Geometry'], [b, 'Geometry']);
    const m = N('MATH', { operation: 'ADD', B: 1 }); L(a, 'Age', m, 'A'); L(m, 'Value', b, 'Age');
    const c = N('COMBINE_XYZ'); const s = N('SET_POSITION'); L(b, 'Geometry', s, 'Geometry'); L(b, 'Age', c, 'X'); L(c, 'Vector', s, 'Offset'); L(s, 'Geometry', o, 'Geometry');
  });
  const at = (doc, obj, frame) => { setFrame(doc, frame); const v = evaluatedMesh(doc, obj).verts[0]; return [v[0], v[2]]; };
  test('a simulation keeps geometry and a number from frame to frame, whatever the order frames are asked in', () => {
    const { doc, obj } = simulation();
    assert.deepEqual(at(doc, obj, 1), [0, -0.5]); assert.deepEqual(at(doc, obj, 5), [4, 1.5]); assert.deepEqual(at(doc, obj, 2), [1, 0]); assert.deepEqual(at(doc, obj, 5), [4, 1.5]);
  });
  test('baked into the document: saved and read again, frames that were not baked hold the nearest before', () => {
    const { doc, obj, mod, graph } = simulation(); const [{ path }] = bakeables(graph);
    mod.bakes = { [path]: { mode: 'ANIMATION', target: 'PACKED', directory: '', custom: true, start: 1, end: 4 } };
    run(ctxOf(doc), 'object.geometry_node_bake_single', { path });
    assert.deepEqual(Object.keys(mod.bakes[path].frames), ['1', '2', '3', '4']); assert.deepEqual(at(doc, obj, 3), [2, 0.5]); assert.deepEqual(at(doc, obj, 9), [3, 1]);
    const again = deserialize(serialize(doc)); const copy = again.objects.find((o) => o.name === 'A'); assert.deepEqual(at(again, copy, 3), [2, 0.5]);
    // What is upstream no longer counts; without the bake it does again.
    graph.nodes.find((n) => n.type === 'SET_POSITION').values.Offset = [0, 0, 2]; assert.deepEqual(at(doc, obj, 3), [2, 0.5]);
    run(ctxOf(doc), 'object.geometry_node_bake_delete_single', { path }); assert.equal(mod.bakes[path].frames, undefined); assert.deepEqual(at(doc, obj, 3), [2, 5]);
  });
  test('baked to files, forgotten, read back, packed, and taken out to files again', () => {
    const { doc, obj, mod, graph } = simulation(); const [{ path }] = bakeables(graph); const disk = new Map();
    const ctx = ctxOf(doc, { writeFiles: (list) => list.forEach(([p, b]) => disk.set(p, b)), readFiles: (paths, then) => { for (const p of paths) putFile(p, disk.get(p)); then(); } });
    mod.bakes = { [path]: { mode: 'ANIMATION', target: 'DISK', directory: '//bake', custom: true, start: 1, end: 3 } };
    run(ctx, 'object.geometry_node_bake_single', { path });
    assert.deepEqual([...disk.keys()], [1, 2, 3].map((f) => bakeFile(mod.bakes[path], path, f))); assert.deepEqual(mod.bakes[path].frames, [1, 2, 3]); assert.deepEqual(at(doc, obj, 2), [1, 0]);
    forgetFiles(); for (const [p, b] of disk) putFile(p, b); assert.deepEqual(at(doc, obj, 3), [2, 0.5]);
    run(ctx, 'object.geometry_node_bake_pack_single', { path }); assert.equal(mod.bakes[path].target, 'PACKED'); forgetFiles(); assert.deepEqual(at(doc, obj, 3), [2, 0.5]);
    disk.clear(); run(ctx, 'object.geometry_node_bake_unpack_single', { path }); assert.equal(disk.size, 3); assert.equal(mod.bakes[path].target, 'DISK'); assert.deepEqual(at(doc, obj, 3), [2, 0.5]);
  });
  test('a bake node holds one frame still', () => {
    const { doc, obj, mod, graph } = scene((N, L, i, o) => { const t = N('SCENE_TIME'); const c = N('COMBINE_XYZ'); const s = N('SET_POSITION'); const b = N('BAKE'); L(t, 'Frame', c, 'Z'); L(i, 'Geometry', s, 'Geometry'); L(c, 'Vector', s, 'Offset'); L(s, 'Geometry', b, 'Geometry'); L(b, 'Geometry', o, 'Geometry'); });
    const [{ path }] = bakeables(graph); setFrame(doc, 7); mod.bakes = { [path]: { mode: 'STILL', target: 'PACKED', directory: '' } }; run(ctxOf(doc), 'object.geometry_node_bake_single', { path });
    assert.deepEqual(at(doc, obj, 20), [-1, 6]);
  });
});

describe('the tree itself', () => {
  test('items: a new name keeps its wires, a removed one takes them along', () => {
    const { graph } = scene((N, L, i, o, g) => { const [a, b] = addZone(g, 'REPEAT'); addItem(g, b, 'repeat_items', { type: 'FLOAT', name: 'Sum' }); L(a, 'Sum', b, 'Sum'); });
    const end = graph.nodes.find((n) => n.type === 'REPEAT_OUTPUT'); const start = graph.nodes.find((n) => n.type === 'REPEAT_INPUT');
    changeItem(graph, start, 'repeat_items', 1, { name: 'Total' }); assert.ok(graph.links.some((l) => l.out === 'Total' && l.in === 'Total')); assert.ok(nodeSockets(start).inputs.some((s) => s.name === 'Total'));
    removeItem(graph, end, 'repeat_items', 1); assert.ok(!graph.links.some((l) => l.out === 'Total')); assert.ok(!nodeSockets(end).outputs.some((s) => s.name === 'Total'));
  });
  test('sockets: added, renamed with the wires and the values the modifier has, removed', () => {
    const { doc, mod, graph } = scene((N, L, i, o) => L(i, 'Geometry', o, 'Geometry'));
    run(ctxOf(doc), 'node.interface_item_new', { in_out: 'INPUT', socket_type: 'FLOAT', name: 'Size' }); mod.inputs = { Size: 3 };
    changeSocket(graph, 'inputs', 1, { name: 'Width', min: 0, max: 5 }, [mod]); assert.deepEqual(mod.inputs, { Width: 3 }); assert.deepEqual(interfaceOf(graph).inputs[1].max, 5);
    run(ctxOf(doc), 'node.interface_item_remove', { in_out: 'INPUT', item: 1 }); assert.deepEqual(interfaceOf(graph).inputs.map((s) => s.name), ['Geometry']);
  });
  test('a menu input offers the entries of the switch it leads to', () => {
    const { graph } = scene((N, L, i) => { const s = N('MENU_SWITCH', { enum_items: [{ name: 'Box' }, { name: 'Ball' }] }); L(i, 'Kind', s, 'Menu'); }, { inputs: [{ name: 'Kind', type: 'MENU' }] });
    assert.deepEqual(menuEntries(graph, 'Kind'), ['Box', 'Ball']);
  });
  test('a group run as a tool changes the mesh, with what is selected in Edit Mode', () => {
    const doc = createDocument(); doc.objects = []; const obj = addObject(doc, { type: 'MESH', name: 'M', data: cubeMesh(2), materials: [] }); doc.activeId = obj.id; doc.selection = [obj.id]; obj.selected = true;
    run(ctxOf(doc), 'node.new_geometry_node_group_tool', { name: 'Lift' }); const g = doc.nodeGroups.at(-1); const [a, b] = ['NG_INPUT', 'NG_OUTPUT'].map((x) => g.graph.nodes.find((n) => n.type === x));
    const pick = createNode('TOOL_SELECTION', 0, 0); const s = createNode('SET_POSITION', 0, 0, { Offset: [0, 0, 3] }); g.graph.nodes.push(pick, s);
    g.graph.links = [{ from: a.id, out: 'Geometry', to: s.id, in: 'Geometry' }, { from: pick.id, out: 'Boolean', to: s.id, in: 'Selection' }, { from: s.id, out: 'Geometry', to: b.id, in: 'Geometry' }];
    doc.mode = 'EDIT'; obj.data.selMode = 'vert'; obj.data.selV = [0, 2]; obj.data.selF = [];
    run(ctxOf(doc), 'geometry.execute_node_group', { name: 'Lift' });
    const before = cubeMesh(2).verts; obj.data.verts.forEach((v, i) => near(v[2], before[i][2] + ([0, 2].includes(i) ? 3 : 0))); assert.deepEqual([...obj.data.selV].sort(), [0, 2]);
  });
});

test('a NURBS curve with fewer points than its order becomes a Bézier curve of one point', async () => {
  const { asKind } = await import('../../src/core/gn/nodes-curve.js'); const { attrOf, curvesPart } = await import('../../src/core/gn/geometry.js');
  const short = curvesPart(Int32Array.of(0, 2), Float64Array.of(1, 2, 3, 4, 5, 6), { attrs: new Map([['curve_type', attrOf('CURVE', 'INT', Int32Array.of(3), 'INT8')], ['nurbs_order', attrOf('CURVE', 'INT', Int32Array.of(4), 'INT8')]]) });
  const out = asKind(short, [1], 2); assert.deepEqual([...out.start], [0, 1]); assert.deepEqual([...out.attrs.get('position').data], [1, 2, 3]);
});

test('a render waits for the files trees read; one that cannot be read is a warning', async () => {
  const { settleTreeFiles } = await import('../../src/platform/treefiles.js');
  const { doc, obj, mod } = scene((N, L, i, o) => { const s = N('IMPORT_STL', { Path: 'nowhere.stl' }); L(s, 'Mesh', o, 'Geometry'); });
  await settleTreeFiles(doc); assert.equal(evaluatedMesh(doc, obj).verts.length, 0); assert.match(lastRun(mod).warnings[0]?.message ?? '', /Cannot open the file|browser/);
});
test('an object whose cache holds nothing yet keeps its own kind: a curve stays a curve', () => {
  const doc = createDocument(); const points = [[0, 0, 0], [1, 0, 0]].map((co) => ({ co, left: [...co], right: [...co], handle: 'VECTOR' }));
  const curve = addObject(doc, { type: 'CURVE', name: 'C', data: { splines: [{ type: 'BEZIER', points, closed: false }], resolution: 4 }, materials: [] });
  for (const cache of [{}, undefined]) { curve.cache = cache; const set = objectSet(doc, curve); assert.equal(set.curves?.start.length, 2); assert.equal(set.mesh, undefined); }
});
