// The window's operators that need no screen: texts, console, reports, the table, settings by path, names, presets, the tree of areas.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { insertKey } from '../../src/core/anim.js';
import { canJoin, closeArea, joinAreas, leaves, moveEdge, placesOf, plainScreen, splitArea, swapAreas } from '../../src/core/areas.js';
import { applySteps, newStep, stepError } from '../../src/core/batchrename.js';
import { asScript, consoleOf } from '../../src/core/consoleops.js';
import { contextValue } from '../../src/core/contextops.js';
import { convertValue, propertySettings } from '../../src/core/customprops.js';
import { activeObject, addObject, createDefaultScene, defaultMaterial, deserialize, getObject, selectOnly, serialize } from '../../src/core/doc.js';
import { History } from '../../src/core/history.js';
import { copiedDriver } from '../../src/core/keyingops.js';
import { parseLiteral } from '../../src/core/literals.js';
import { getOp, register, run } from '../../src/core/ops.js';
import { pathForScripts, startValue } from '../../src/core/propops.js';
import { executeLine, goesOn, namesIn, registerScriptOps } from '../../src/core/scriptops.js';
import { arranged, filteredRows, passes, sheetObject, sheetOf, sheetSet, sheetTable } from '../../src/core/sheetops.js';
import { colourise, completions, languageOf, offsetOf, placeOf } from '../../src/core/textbuffer.js';
import { activeText, clipboardOf, placeNamed, textView } from '../../src/core/textbufferops.js';
import { brokenStrings, memoryOf, pyCall } from '../../src/core/windowops.js';
import { BODIES, TEXT_CASES } from './windowops.data.js';

if (!getOp('text.run_script')) registerScriptOps(register);
const context = () => { const doc = createDefaultScene(); const history = new History(32); history.reset(doc); const ctx = { doc, history, lastOp: null }; ctx.undo = () => { const s = history.undo(); if (s != null) ctx.doc = deserialize(s); }; return ctx; };
const writing = (body = '', name = 'a.py') => { const ctx = context(); run(ctx, 'text.new', { name, body }); return ctx; };
const put = (ctx, l0, c0, l1 = l0, c1 = c0) => { const t = activeText(ctx.doc); t.anchor = offsetOf(t.body, l0, c0); t.caret = offsetOf(t.body, l1, c1); return t; };

describe('texts', () => {
  test(`${TEXT_CASES.length} edits give the reference's text and selection, through the operators`, () => {
    for (const [b, sel, ops, find, body, cur, caret] of TEXT_CASES) {
      const ctx = writing(BODIES[b]);
      const t = put(ctx, ...sel);
      Object.assign(textView(ctx), { overwrite: false, find: find?.[0] ?? '', replace: find?.[1] ?? '', matchCase: find?.[2] ?? false, wrap: find?.[3] ?? true, all: false });
      for (const [id, p] of ops) run(ctx, id, p);
      assert.deepEqual([t.body, placeOf(t.body, t.anchor), placeOf(t.body, t.caret)], [body || BODIES[b], cur, caret], JSON.stringify([ops, sel]));
    }
  });
  test('a text is made, kept in the file with its cursor, undone and deleted; nodes that read it let go', () => {
    const ctx = writing('one\ntwo', 'notes.txt');
    run(ctx, 'text.new');
    run(ctx, 'text.new');
    assert.deepEqual(ctx.doc.texts.map((x) => x.name), ['notes.txt', 'Text', 'Text.001']);
    ctx.undo();
    assert.equal(ctx.doc.texts.length, 2);
    ctx.doc.activeText = ctx.doc.texts[0].id;
    run(ctx, 'text.move', { type: 'FILE_BOTTOM' });
    const back = deserialize(serialize(ctx.doc));
    assert.deepEqual([back.texts[0].caret, back.activeText], [7, ctx.doc.texts[0].id]);
    ctx.doc.materials[0].nodes = { nodes: [{ id: 'n', type: 'SCRIPT_OSL', values: { text: ctx.doc.texts[0].id, source: '' } }], links: [] };
    run(ctx, 'text.update_shader');
    assert.equal(ctx.doc.materials[0].nodes.nodes[0].values.source, 'one\ntwo');
    run(ctx, 'text.unlink');
    assert.equal(ctx.doc.texts.length, 1);
    assert.equal(ctx.doc.materials[0].nodes.nodes[0].values.text, '');
  });
  test('cut, copy and paste; a clipboard that answers later is a step of its own', async () => {
    const ctx = writing('abc def');
    const t = put(ctx, 0, 0, 0, 3);
    run(ctx, 'text.cut');
    assert.equal(t.body, ' def');
    run(ctx, 'text.move', { type: 'LINE_END' });
    run(ctx, 'text.paste');
    assert.equal(t.body, ' defabc');
    clipboardOf(ctx).read = () => Promise.resolve('!');
    assert.equal(run(ctx, 'text.paste'), 'CANCELLED');
    await null; await null;
    assert.equal(t.body, ' defabc!');
    assert.equal(ctx.history.entries().items.at(-1), 'Paste');
  });
  test('finding goes on into other texts; replacing all in all of them counts', () => {
    const ctx = writing('cat\ndog cat', 'a.txt');
    run(ctx, 'text.new', { name: 'b.txt', body: 'a cat' });
    ctx.doc.activeText = ctx.doc.texts[0].id;
    Object.assign(textView(ctx), { find: 'cat', replace: 'cow', all: true });
    put(ctx, 1, 7);
    run(ctx, 'text.find');
    assert.equal(activeText(ctx.doc).name, 'b.txt');
    run(ctx, 'text.replace', { all: true });
    assert.deepEqual(ctx.doc.texts.map((x) => x.body), ['cow\ndog cow', 'a cow']);
    assert.equal(textView(ctx).replaced, 3);
  });
  test('jumps: by line, by digits typed one after another, and to a place a message names', () => {
    const ctx = writing(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'));
    const t = activeText(ctx.doc);
    const line = () => placeOf(activeText(ctx.doc).body, activeText(ctx.doc).caret)[0] + 1;
    run(ctx, 'text.jump', { line: 12 });
    assert.equal(line(), 12);
    run(ctx, 'text.line_number', { digit: '2', time: 5000 });
    run(ctx, 'text.line_number', { digit: '7', time: 5400 });
    assert.equal(line(), 27);
    run(ctx, 'text.line_number', { digit: '3', time: 9000 });
    assert.equal(line(), 3);
    run(ctx, 'text.new', { name: 'log.txt', body: '  File "C:/x/a.py", line 9' });
    run(ctx, 'text.jump_to_file_at_point');
    assert.deepEqual([activeText(ctx.doc).id, line()], [t.id, 9]);
    assert.deepEqual(placeNamed('core/b.js:12:5 oops'), { filepath: 'core/b.js', line: 12, column: 5 });
  });
  test('a word is finished as far as all that fit agree, from the text and the language', () => {
    const ctx = writing('verylongname = 1\nvery');
    put(ctx, 1, 4);
    run(ctx, 'text.autocomplete');
    assert.equal(activeText(ctx.doc).body, 'verylongname = 1\nverylongname');
    assert.ok(completions('imp', 3, 'py').list.includes('import'));
    ctx.completeName = (path) => namesIn(ctx, path);
    const t = activeText(ctx.doc); t.body = 'bpy.ops.mesh.primitive_mon'; t.anchor = t.caret = t.body.length;
    run(ctx, 'text.indent_or_autocomplete');
    assert.equal(t.body, 'bpy.ops.mesh.primitive_monkey_add');
  });
  test('colours: the pieces make the text again, strings and comments are whole', () => {
    const body = 'def f(x):\n    """two\n    lines"""\n    return "a # b", 0x1F  # end\n';
    const parts = colourise(body, 'py');
    assert.equal(parts.map((p) => p.text).join(''), body);
    assert.ok(parts.some((p) => p.kind === 'str' && p.text === '"""two\n    lines"""'));
    assert.ok(parts.some((p) => p.kind === 'rem' && p.text === '# end'));
    assert.deepEqual([languageOf('a.py'), languageOf('b.js'), languageOf('c.osl'), languageOf('d.txt')], ['py', 'js', 'osl', '']);
  });
  test('a text becomes a text object, or one for each line, a step lower each', () => {
    const ctx = writing('ab\ncd');
    run(ctx, 'text.to_3d_object');
    assert.equal(activeObject(ctx.doc).data.body, 'ab\ncd');
    run(ctx, 'text.to_3d_object', { split_lines: true });
    const made = ctx.doc.selected.map((id) => getObject(ctx.doc, id));
    assert.deepEqual(made.map((o) => [o.data.body, o.location[1]]), [['ab', 0], ['cd', -1]]);
  });
  test('running a text: Python and JavaScript by their names; a failing one says so', () => {
    const ctx = writing('import bpy\nbpy.ops.mesh.primitive_cube_add()\nprint(len(bpy.data.objects))', 'run.py');
    let out = null;
    ctx.afterScript = (t, r) => { out = r; };
    const before = ctx.doc.objects.length;
    run(ctx, 'text.run_script');
    assert.deepEqual([ctx.doc.objects.length, out.output], [before + 1, [String(before + 1)]]);
    run(ctx, 'text.new', { name: 'bad.js', body: 'throw new Error("no")' });
    run(ctx, 'text.run_script');
    assert.match(out.error, /no/);
  });
});

describe('the console', () => {
  const type = (ctx, line) => { run(ctx, 'console.insert', { text: line }); return executeLine(ctx); };
  test('a line runs and answers; a block waits for its empty line, and the next line is indented for it', () => {
    const ctx = context();
    type(ctx, '1 + 5');
    const c = consoleOf(ctx);
    assert.deepEqual(c.lines.map((l) => [l.type, l.text]), [['INPUT', '>>> 1 + 5'], ['OUTPUT', '6']]);
    type(ctx, 'for i in range(3):');
    assert.equal(c.body, '    ');
    type(ctx, 'print(i)');
    assert.equal(c.lines.filter((l) => l.type === 'OUTPUT').length, 1);
    run(ctx, 'console.clear_line');
    executeLine(ctx);
    assert.deepEqual(c.lines.filter((l) => l.type === 'OUTPUT').map((l) => l.text), ['6', '0', '1', '2']);
    type(ctx, '(1 +');
    type(ctx, '2)');
    assert.equal(c.lines.at(-1).text, '3');
    type(ctx, '1 / 0');
    assert.equal(c.lines.at(-1).type, 'ERROR');
    assert.equal(asScript(c).split('\n')[1], '#~ 6');
    assert.ok(goesOn(['def f():', '  return 1']) && !goesOn(['def f():', '  return 1', '']) && !goesOn(['x = "("']));
  });
  test('earlier commands come back both ways, and the unfinished line with them', () => {
    const ctx = context();
    type(ctx, '1'); type(ctx, '2');
    run(ctx, 'console.insert', { text: 'half' });
    const c = consoleOf(ctx);
    const seen = [true, true, false, false].map((reverse) => { run(ctx, 'console.history_cycle', { reverse }); return c.body; });
    assert.deepEqual(seen, ['2', '1', '2', 'half']);
    assert.equal(run(ctx, 'console.history_cycle', { reverse: false }), 'CANCELLED');
    run(ctx, 'console.history_append', { text: '1', remove_duplicates: true });
    assert.deepEqual(c.history, ['2', '1']);
  });
  test('completing names; copying as a script; the other language; clearing; the banner', () => {
    const ctx = context();
    ctx.completeName = (path, language) => namesIn(ctx, path, language);
    const c = consoleOf(ctx);
    run(ctx, 'console.insert', { text: 'bpy.con' });
    run(ctx, 'console.autocomplete');
    assert.equal(c.body, 'bpy.context');
    run(ctx, 'console.clear_line');
    run(ctx, 'console.language', { language: 'javascript' });
    type(ctx, 'bpy.data.objects.length');
    assert.equal(c.lines.at(-1).text, '3');
    run(ctx, 'console.copy_as_script');
    assert.equal(clipboardOf(ctx).text.split('\n').at(-1), '//~ 3');
    run(ctx, 'console.clear', { scrollback: true, history: true });
    assert.deepEqual([c.lines, c.history], [[], []]);
    run(ctx, 'console.banner');
    assert.equal(c.lines.length, 2);
  });
});

describe('reports', () => {
  test('picked, inverted, boxed, copied as scripts say them, replayed and deleted', () => {
    const ctx = context();
    ctx.reports = [{ text: 'hello', kind: 'info' }, { text: 'x', kind: 'info', op: 'mesh.primitive_cube_add', props: { size: 1.5 } }, { text: 'bad', kind: 'error' }];
    run(ctx, 'info.select_pick', { report_index: 1 });
    run(ctx, 'info.report_copy');
    assert.equal(clipboardOf(ctx).text, 'bpy.ops.mesh.primitive_cube_add(size=1.5)');
    const n = ctx.doc.objects.length;
    run(ctx, 'info.report_replay');
    assert.equal(ctx.doc.objects.length, n + 1);
    run(ctx, 'info.select_all', { action: 'INVERT' });
    assert.deepEqual(ctx.reports.map((r) => Boolean(r.sel)), [true, false, true]);
    run(ctx, 'info.select_box', { ymin: 0, ymax: 1, mode: 'SUB' });
    assert.deepEqual(ctx.reports.map((r) => Boolean(r.sel)), [false, false, true]);
    run(ctx, 'info.report_delete');
    assert.equal(ctx.reports.length, 2);
    assert.equal(pyCall('a.b', { on: true, v: [1, 0.5], s: "it's", none: null }), "bpy.ops.a.b(on=True, v=(1, 0.5), s='it\\'s', none=None)");
  });
});

describe('the table of a geometry', () => {
  test('a cube: 8 points, 12 edges, 6 faces, 24 corners, with their own columns', () => {
    const { doc } = context();
    const cube = doc.objects[0];
    const set = sheetSet(doc, cube, 'E');
    assert.deepEqual(['POINT', 'EDGE', 'FACE', 'CORNER'].map((d) => sheetTable(doc, set, 'mesh', d).rows), [8, 12, 6, 24]);
    const t = sheetTable(doc, set, 'mesh', 'POINT');
    assert.equal(t.columns[0].name, 'position');
    assert.deepEqual(t.columns[0].at(0), cube.data.verts[0]);
    assert.equal(sheetTable(doc, set, 'mesh', 'FACE').columns.find((c) => c.name === 'Vertices').at(0), cube.data.faces[0].join(' '));
    assert.equal(sheetTable(doc, set, 'curves', 'POINT'), null);
  });
  test('as it ends up and as it was: a subdivided cube has 26 points and 8', () => {
    const ctx = context();
    run(ctx, 'object.modifier_add', { type: 'SUBSURF' });
    const cube = activeObject(ctx.doc); cube.modifiers[0].levels = 1;
    assert.deepEqual(['E', 'O'].map((s) => sheetTable(ctx.doc, sheetSet(ctx.doc, cube, s), 'mesh', 'POINT').rows), [26, 8]);
  });
  test('row filters by number, list and switch; several at once; off', () => {
    const ctx = context();
    const s = sheetOf(ctx);
    run(ctx, 'spreadsheet.add_row_filter_rule');
    assert.equal(s.filters[0].column, 'position');
    const t = sheetTable(ctx.doc, sheetSet(ctx.doc, ctx.doc.objects[0]), 'mesh', 'POINT');
    Object.assign(s.filters[0], { operation: 'GREATER', value: [0, 0, -9] });
    assert.equal(filteredRows(t, s).length, 2);
    Object.assign(s.filters[0], { operation: 'EQUAL', value: [1, 1, 1.005], threshold: 0.01 });
    assert.equal(filteredRows(t, s).length, 1);
    s.useFilter = false;
    assert.equal(filteredRows(t, s), null);
    run(ctx, 'spreadsheet.remove_row_filter_rule', { index: 0 });
    assert.equal(s.filters.length, 0);
    assert.ok(passes(true, { operation: 'EQUAL', value: true }, 'BOOLEAN') && passes(3, { operation: 'LESS', value: 4 }, 'INT') && !passes(3, { operation: 'EQUAL', value: 4, threshold: 5 }, 'INT'));
  });
  test('pinned to one object; columns wide, fitted and in another order', () => {
    const ctx = context();
    const s = sheetOf(ctx);
    run(ctx, 'spreadsheet.toggle_pin');
    selectOnly(ctx.doc, ctx.doc.objects[1]);
    assert.equal(sheetObject(ctx.doc, s).name, 'Cube');
    run(ctx, 'spreadsheet.change_spreadsheet_data_source', { component_type: 0, attribute_domain_type: 2 });
    assert.equal(s.domain, 'FACE');
    run(ctx, 'spreadsheet.resize_column', { column: 'Corners', width: 5 });
    assert.equal(s.widths.Corners, 30);
    run(ctx, 'spreadsheet.fit_column', { column: 'Vertices' });
    assert.ok(s.widths.Vertices >= 40);
    run(ctx, 'spreadsheet.reorder_columns', { column: 'Vertices', to: 0 });
    const t = sheetTable(ctx.doc, sheetSet(ctx.doc, ctx.doc.objects[0]), 'mesh', 'FACE');
    assert.deepEqual(arranged(t.columns, s.order).slice(0, 2).map((c) => c.name), ['Vertices', 'Corners']);
  });
  test('instances of a tree are rows with their name and place', () => {
    const { doc } = context();
    const data = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1]);
    const set = { instances: { kind: 'instances', n: 2, refs: [{ object: doc.objects[0].id }], handles: [0, 0], attrs: new Map([['instance_transform', { domain: 'INSTANCE', type: 'MATRIX', data }]]) } };
    const t = sheetTable(doc, set, 'instances', 'INSTANCE');
    assert.deepEqual(t.columns.map((c) => [c.name, c.at(0)]), [['Name', 'Cube'], ['position', [5, 6, 7]], ['Rotation', [0, 0, 0]], ['Scale', [1, 1, 1]]]);
    assert.deepEqual(t.columns[3].at(1), [2, 2, 2]);
  });
});

describe('settings by their path', () => {
  test('switches, numbers, names to choose from, with the names and units scripts know', () => {
    const ctx = context();
    const o = activeObject(ctx.doc);
    run(ctx, 'wm.context_toggle', { data_path: 'tool_settings.use_snap' });
    assert.equal(ctx.doc.snap.enabled, true);
    run(ctx, 'wm.context_set_int', { data_path: 'scene.render.resolution_x', value: 80, relative: true });
    assert.equal(ctx.doc.render.width, 2000);
    run(ctx, 'wm.context_scale_int', { data_path: 'scene.render.resolution_x', value: 0.5 });
    assert.equal(ctx.doc.render.width, 1000);
    run(ctx, 'wm.context_cycle_enum', { data_path: 'object.display_type', wrap: true });
    assert.equal(o.displayType, 'BOUNDS');
    assert.equal(run(ctx, 'wm.context_cycle_enum', { data_path: 'object.display_type', reverse: true }), 'CANCELLED');
    run(ctx, 'wm.context_toggle_enum', { data_path: 'object.display_type', value_1: 'WIRE', value_2: 'SOLID' });
    assert.equal(o.displayType, 'WIRE');
    run(ctx, 'wm.context_set_value', { data_path: 'object.rotation_euler', value: '(0, 0, 3.141592653589793)' });
    assert.deepEqual(o.rotation.map(Math.round), [0, 0, 180]);
    run(ctx, 'wm.context_cycle_array', { data_path: 'object.rotation_euler' });
    assert.deepEqual(o.rotation.map(Math.round), [0, 180, 0]);
    run(ctx, 'wm.context_set_id', { data_path: 'scene.camera', value: 'Cube' });
    assert.equal(ctx.doc.activeCamera, ctx.doc.objects[0].id);
    assert.equal(run(ctx, 'wm.context_set_enum', { data_path: 'object.display_type', value: 'NONE' }), 'CANCELLED');
  });
  test('a path is names only: calls, operators and unknown names are refused', () => {
    const ctx = context();
    for (const path of ['object.location.push(1)', 'object;1', 'constructor.constructor', 'object.constructor', 'object.no_such', '__proto__.x', '']) assert.equal(contextValue(ctx, path), null, path);
  });
  test('modifier settings keep to their limits; the same switch on everything selected', () => {
    const ctx = context();
    run(ctx, 'object.modifier_add', { type: 'SUBSURF' });
    const { modifiers: [mod], customProps } = activeObject(ctx.doc);
    customProps.speed = 2;
    run(ctx, 'wm.context_set_int', { data_path: 'object.modifiers[0].levels', value: 99 });
    assert.equal(mod.levels, 6);
    run(ctx, 'wm.context_cycle_int', { data_path: `object.modifiers["${mod.name}"].levels`, wrap: true });
    assert.equal(mod.levels, 0);
    run(ctx, 'wm.context_scale_float', { data_path: 'object["speed"]', value: 1.5 });
    assert.equal(customProps.speed, 3);
    ctx.doc.selected = ctx.doc.objects.map((o) => o.id);
    ctx.doc.objects[1].hideRender = true;
    const seen = () => ctx.doc.objects.map((o) => o.hideRender);
    run(ctx, 'wm.context_collection_boolean_set', { data_path_iter: 'selected_objects', data_path_item: 'hide_render' });
    assert.deepEqual(seen(), [false, false, false]);
    run(ctx, 'wm.context_collection_boolean_set', { data_path_iter: 'selected_objects', data_path_item: 'hide_render', type: 'ENABLE' });
    assert.deepEqual(seen(), [true, true, true]);
    run(ctx, 'wm.context_modal_mouse', { data_path_iter: 'selected_objects', data_path_item: 'location[2]', delta: 100, input_scale: 0.02 });
    assert.ok(Math.abs(ctx.doc.objects[0].location[2] - 2) < 1e-9);
  });
});

describe('properties of the user', () => {
  test('made, given a type and limits under a new name, with keys and drivers following; removed', () => {
    const ctx = context();
    const o = activeObject(ctx.doc);
    run(ctx, 'wm.properties_add', { data_path: 'object' });
    run(ctx, 'wm.properties_add', { data_path: 'object' });
    assert.deepEqual(o.customProps, { prop: 1, prop1: 1 });
    insertKey(o, 'customProps.prop', 1);
    o.drivers = [{ path: 'customProps.prop', type: 'SCRIPTED', expression: '1', variables: [] }];
    run(ctx, 'wm.properties_edit', { property_name: 'prop', new_name: 'count', property_type: 'INT', min_int: 2, max_int: 5, default_value: '4' });
    assert.deepEqual([o.customProps, o.customDefaults.count, Object.keys(o.anim.fcurves), o.drivers[0].path], [{ count: 2, prop1: 1 }, 4, ['customProps.count'], 'customProps.count']);
    run(ctx, 'wm.properties_edit_value', { property_name: 'count', eval_string: '99' });
    assert.equal(o.customProps.count, 5);
    o.drivers = [];
    run(ctx, 'ui.reset_default_button', { ref: `obj:${o.id}`, path: 'customProps.count' });
    assert.equal(o.customProps.count, 4);
    run(ctx, 'wm.properties_edit', { ...propertySettings(o, 'prop1'), property_type: 'FLOAT_ARRAY', array_length: 2 });
    assert.deepEqual(o.customProps.prop1, [1, 1]);
    run(ctx, 'wm.properties_remove', { property_name: 'count' });
    assert.deepEqual([Object.keys(o.customProps), Object.keys(o.anim.fcurves)], [['prop1'], []]);
    assert.throws(() => run(ctx, 'wm.properties_edit_value', { property_name: 'prop1', eval_string: 'process.exit()' }), /not a value/);
  });
  test('values change type as near as they get; values are read, never run', () => {
    assert.deepEqual([convertValue('2.6', 'INT'), convertValue(0, 'BOOL'), convertValue(1.5, 'FLOAT_ARRAY', 2), convertValue([1, 2], 'FLOAT'), convertValue(3, 'STRING')], [3, false, [1.5, 1.5], 1, '3']);
    assert.deepEqual([parseLiteral("{'a': (1, 2), 'b': None}"), parseLiteral('(1, 2, 3)'), parseLiteral("'it\\'s'"), parseLiteral('f()'), parseLiteral('1 + 1'), parseLiteral('(4)'), parseLiteral('(4,)')], [{ a: [1, 2], b: null }, [1, 2, 3], "it's", undefined, undefined, 4, [4]]);
  });
});

describe('what a right click on a property offers', () => {
  test('back to what it was at first: objects, lights, modifiers, materials; one number or all', () => {
    const ctx = context();
    const [cube, light] = ctx.doc.objects;
    cube.location = [1, 2, 3]; cube.scale = [2, 2, 2]; light.data.energy = 5;
    run(ctx, 'ui.reset_default_button', { ref: `obj:${cube.id}`, path: 'location.1', all: false });
    assert.deepEqual(cube.location, [1, 0, 3]);
    run(ctx, 'ui.reset_default_button', { ref: `obj:${cube.id}`, path: 'scale.0' });
    assert.deepEqual(cube.scale, [1, 1, 1]);
    run(ctx, 'ui.reset_default_button', { ref: `data:${light.id}`, path: 'energy' });
    assert.equal(light.data.energy, 100);
    run(ctx, 'object.modifier_add', { type: 'BEVEL' });
    const mod = activeObject(ctx.doc).modifiers[0]; mod.segments = 9;
    run(ctx, 'ui.reset_default_button', { ref: `obj:${cube.id}`, path: 'modifiers.0.segments' });
    assert.equal(mod.segments, 1);
    assert.equal(startValue(ctx.doc, ctx.doc.materials[0], 'roughness').value, defaultMaterial().roughness);
    assert.equal(startValue(ctx.doc, ctx.doc, 'render.samples').value, 32);
  });
  test('its path, short and whole', () => {
    const ctx = context();
    const [cube, light] = ctx.doc.objects;
    run(ctx, 'ui.copy_data_path_button', { ref: `obj:${cube.id}`, path: 'location.1' });
    assert.equal(clipboardOf(ctx).text, 'location[1]');
    run(ctx, 'ui.copy_data_path_button', { ref: `obj:${cube.id}`, path: 'location.1', full_path: true });
    assert.equal(clipboardOf(ctx).text, 'bpy.data.objects["Cube"].location[1]');
    assert.equal(pathForScripts(ctx.doc, light.data, 'energy', true), 'bpy.data.lights["Light"].energy');
    assert.equal(pathForScripts(ctx.doc, ctx.doc, 'render.samples', true), 'bpy.data.scenes["Scene"].render.samples');
  });
  test('the same value for everything selected: objects, and modifiers of the same name', () => {
    const ctx = context();
    const [cube, light, camera] = ctx.doc.objects;
    ctx.doc.selected = [cube.id, light.id, camera.id];
    cube.location = [7, 8, 9];
    run(ctx, 'ui.copy_to_selected_button', { ref: `obj:${cube.id}`, path: 'location.2', all: false });
    assert.deepEqual([light.location[2], camera.location[2], light.location[0]], [9, 9, 4.08]);
    run(ctx, 'ui.copy_to_selected_button', { ref: `obj:${cube.id}`, path: 'location.2' });
    assert.deepEqual(light.location, [7, 8, 9]);
    const other = addObject(ctx.doc, { type: 'MESH', data: structuredClone(cube.data) });
    cube.modifiers = [{ type: 'BEVEL', name: 'A', width: 0.5 }]; other.modifiers = [{ type: 'ARRAY', name: 'B' }, { type: 'BEVEL', name: 'A', width: 0.1 }];
    ctx.doc.selected = [cube.id, other.id];
    run(ctx, 'ui.copy_to_selected_button', { ref: `obj:${cube.id}`, path: 'modifiers.0.width' });
    assert.equal(other.modifiers[1].width, 0.5);
  });
  test('a driver that reads a property, pasted on another, follows it; drivers copied to the selected', () => {
    const ctx = context();
    const [cube, light] = ctx.doc.objects;
    run(ctx, 'ui.copy_as_driver_button', { ref: `obj:${cube.id}`, path: 'location.0' });
    assert.deepEqual(copiedDriver().variables[0], { name: 'value', object: cube.id, path: 'location.0' });
    run(ctx, 'anim.paste_driver_button', { ref: `obj:${light.id}`, path: 'location.2' });
    cube.location[0] = 4.5;
    run(ctx, 'screen.frame_set', { frame: 2 });
    assert.equal(light.location[2], 4.5);
    ctx.doc.selected = [light.id, ctx.doc.objects[2].id];
    run(ctx, 'ui.copy_driver_to_selected_button', { ref: `obj:${light.id}`, path: 'location.2' });
    assert.equal(ctx.doc.objects[2].location[2], 4.5);
    run(ctx, 'ui.eyedropper_driver', { ref: `obj:${light.id}`, path: 'scale.0', mapping_type: 'MATCH', from_ref: `obj:${cube.id}`, from_path: 'location.0' });
    assert.deepEqual(light.drivers.filter((d) => d.path.startsWith('scale')).map((d) => d.variables[0].path), ['location.0', 'location.1', 'location.2']);
  });
  test('things dropped: a colour and a material', () => {
    const ctx = context();
    const [cube] = ctx.doc.objects;
    run(ctx, 'ui.drop_color', { ref: `mat:${ctx.doc.materials[0].id}`, path: 'baseColor.0', color: [0.5, 0.25, 0, 1] });
    assert.deepEqual(ctx.doc.materials[0].baseColor, [0.5, 0.25, 0]);
    const m = defaultMaterial('Red'); ctx.doc.materials.push(m);
    run(ctx, 'ui.drop_material', { material: 'Red' });
    assert.equal(cube.materials[0], m.id);
  });
});

describe('many names at once', () => {
  test('steps: before, after, new, strip, replace with patterns and groups, letter case', () => {
    const go = (name, ...steps) => applySteps(name, steps.map((s) => ({ ...newStep(s.type), ...s })));
    assert.equal(go('Cube', { type: 'SET', method: 'PREFIX', name: 'L_' }, { type: 'SET', method: 'SUFFIX', name: '.x' }), 'L_Cube.x');
    assert.equal(go('  12Cube.001', { type: 'STRIP', chars: ['SPACE', 'DIGIT', 'PUNCT'] }), 'Cube');
    assert.equal(go('Cube12', { type: 'STRIP', chars: ['DIGIT'], part: ['START'] }), 'Cube12');
    assert.equal(go('a.b', { type: 'REPLACE', find: '.', replace: '-' }), 'a-b');
    assert.equal(go('Cube', { type: 'REPLACE', find: 'cube', replace: 'Box', matchCase: false }), 'Box');
    assert.equal(go('arm_left', { type: 'REPLACE', find: '([a-z]+)_([a-z]+)', replace: '\\2 \\1', regex: true, regexReplace: true }), 'left arm');
    assert.equal(go('my cube', { type: 'CASE', method: 'TITLE' }), 'My Cube');
    assert.ok(stepError({ type: 'REPLACE', regex: true, find: '(' }));
  });
  test('objects, their data, and bones with what goes by their names', () => {
    const ctx = context();
    ctx.doc.selected = ctx.doc.objects.slice(0, 2).map((o) => o.id);
    run(ctx, 'wm.batch_rename', { data_type: 'OBJECT', actions: [{ type: 'SET', method: 'NEW', name: 'Thing' }] });
    assert.deepEqual(ctx.doc.objects.map((o) => o.name), ['Thing', 'Thing.001', 'Camera']);
    run(ctx, 'wm.batch_rename', { data_type: 'CAMERA', data_source: 'ALL', actions: [{ type: 'CASE', method: 'UPPER' }] });
    assert.equal(ctx.doc.objects[2].dataName, 'CAMERA');
    run(ctx, 'object.armature_add');
    const arm = activeObject(ctx.doc);
    ctx.doc.objects[0].parent = arm.id; ctx.doc.objects[0].parentBone = arm.data.bones[0].name;
    run(ctx, 'wm.batch_rename', { data_type: 'BONE', data_source: 'ALL', actions: [{ type: 'SET', method: 'NEW', name: 'Hip' }] });
    assert.deepEqual([arm.data.bones[0].name, ctx.doc.objects[0].parentBone], ['Hip', 'Hip']);
  });
});

describe('doing again, going back, jumping', () => {
  test('repeat the last, and one from the list; its settings back to their defaults', () => {
    const ctx = context();
    run(ctx, 'mesh.primitive_cube_add', { size: 4 });
    run(ctx, 'screen.repeat_last');
    assert.equal(ctx.doc.objects.length, 5);
    run(ctx, 'object.duplicate');
    run(ctx, 'screen.repeat_history', { index: 1 });
    assert.equal(ctx.doc.objects.length, 7);
    const width = () => Math.max(...activeObject(ctx.doc).data.verts.map((v) => v[0])) * 2;
    assert.equal(width(), 4);
    run(ctx, 'wm.operator_defaults');
    assert.equal(width(), 2);
  });
  test('the undo history through operators', () => {
    const ctx = context();
    const n = () => ctx.doc.objects.length;
    run(ctx, 'mesh.primitive_cube_add'); run(ctx, 'mesh.primitive_cube_add');
    run(ctx, 'ed.undo');
    assert.equal(n(), 4);
    run(ctx, 'ed.redo');
    assert.equal(n(), 5);
    run(ctx, 'ed.undo_history', { item: 0 });
    assert.equal(n(), 3);
    assert.throws(() => run(ctx, 'ed.undo'), /cannot run/);
    run(ctx, 'ed.redo');
    ctx.doc.objects[0].hide = true;
    run(ctx, 'ed.undo_push', { message: 'Mine' });
    assert.equal(ctx.history.entries().items.at(-1), 'Mine');
  });
  test('from key to key and from marker to marker; none further is no step', () => {
    const ctx = context();
    const o = activeObject(ctx.doc);
    for (const f of [5, 20]) insertKey(o, 'location.0', f);
    insertKey(ctx.doc.materials[0], 'roughness', 12);
    const go = (id, next) => { const r = run(ctx, id, { next }); return r === 'CANCELLED' ? r : ctx.doc.frame; };
    assert.deepEqual([go('screen.keyframe_jump', true), go('screen.keyframe_jump', true), go('screen.keyframe_jump', true), go('screen.keyframe_jump', true), go('screen.keyframe_jump', false)], [5, 12, 20, 'CANCELLED', 12]);
    ctx.doc.markers = [{ frame: 30 }, { frame: 3 }];
    assert.deepEqual([go('screen.marker_jump', true), go('screen.marker_jump', false), go('screen.marker_jump', false)], [30, 3, 'CANCELLED']);
  });
});

describe('presets, lists, data-blocks and what is said of the file', () => {
  test('an operator keeps settings under a name, takes them again, and forgets settings it no longer has', () => {
    const ctx = context();
    let saves = 0;
    ctx.saveStore = () => { saves++; };
    run(ctx, 'mesh.primitive_cube_add', { size: 6 });
    run(ctx, 'wm.operator_preset_add', { name: 'Big' });
    assert.equal(ctx.store.presets['mesh.primitive_cube_add'].Big.size, 6);
    run(ctx, 'mesh.primitive_cube_add');
    run(ctx, 'script.execute_preset', { filepath: 'Big' });
    assert.equal(Math.max(...activeObject(ctx.doc).data.verts.map((v) => v[0])), 3);
    assert.equal(ctx.doc.objects.length, 5);
    ctx.store.presets['mesh.primitive_cube_add'].Big.gone = 1;
    run(ctx, 'wm.operator_presets_cleanup');
    assert.equal('gone' in ctx.store.presets['mesh.primitive_cube_add'].Big, false);
    run(ctx, 'wm.operator_preset_add', { name: 'Big', operator: 'mesh.primitive_cube_add', remove_active: true });
    assert.deepEqual([ctx.store.presets, saves], [{}, 3]);
  });
  test('entries of a list by its path: added, moved round the end, removed', () => {
    const ctx = context();
    const o = activeObject(ctx.doc);
    ctx.doc.markers = [{ name: 'a', frame: 1 }, { name: 'b', frame: 2 }];
    o.customProps.at = 1;
    const p = { list_path: 'scene.markers', active_index_path: 'object["at"]' };
    const names = () => ctx.doc.markers.map((m) => m.name).join(' ');
    run(ctx, 'uilist.entry_add', p);
    assert.deepEqual([names(), o.customProps.at], ['a b b.001', 2]);
    run(ctx, 'uilist.entry_move', { ...p, direction: 'DOWN' });
    assert.deepEqual([names(), o.customProps.at], ['b.001 a b', 0]);
    run(ctx, 'uilist.entry_remove', p);
    assert.deepEqual([names(), o.customProps.at], ['a b', 0]);
  });
  test('a fake user, letting go of a material, previews', () => {
    const ctx = context();
    const m = ctx.doc.materials[0];
    run(ctx, 'ed.lib_id_fake_user_toggle', { kind: 'MATERIAL', id: m.id });
    assert.equal(m.fakeUser, true);
    m.preview = { dataUrl: 'x' };
    run(ctx, 'wm.previews_clear', { id_type: 'SHADING' });
    assert.equal(m.preview, undefined);
    run(ctx, 'ed.lib_id_unlink', { kind: 'MATERIAL', id: m.id });
    assert.deepEqual([activeObject(ctx.doc).materials, ctx.doc.materials.length], [[null], 1]);
  });
  test('broken characters are found and put right; sizes are by kind; the list of operators is a text', () => {
    const ctx = context();
    ctx.doc.objects[0].name = 'a\ud800b';
    assert.equal(brokenStrings(ctx.doc, false), 1);
    run(ctx, 'wm.blend_strings_utf8_validate');
    assert.equal(ctx.doc.objects[0].name, 'a?b');
    assert.ok(memoryOf(ctx.doc).some(([kind, n]) => kind === 'MESH' && n === 1));
    run(ctx, 'wm.operator_cheat_sheet');
    assert.match(activeText(ctx.doc).body, /bpy\.ops\.mesh\.primitive_cube_add\(/);
  });
});

describe('the tree of areas', () => {
  const make = () => ({ split: 'h', ratio: 0.75, a: { split: 'v', ratio: 0.5, a: { editor: 'view3d' }, b: { editor: 'timeline' } }, b: { editor: 'outliner' } });
  const row = (n) => leaves(n).map((x) => x.editor).join(' ');
  test('splitting, closing, swapping', () => {
    const tree = make();
    const [view, time, out] = leaves(tree);
    splitArea(view, 'h', 0.25);
    assert.equal(row(tree), 'view3d view3d timeline outliner');
    swapAreas(time, out);
    assert.equal(row(tree), 'view3d view3d outliner timeline');
    closeArea(tree, leaves(tree)[0]);
    assert.equal(row(tree), 'view3d outliner timeline');
    assert.equal(closeArea({ editor: 'x' }, {}), false);
  });
  test('joining needs a whole shared edge, also across two halves', () => {
    const tree = make();
    const [view, time, out] = leaves(tree);
    assert.equal(canJoin(tree, view, out), false);
    assert.ok(joinAreas(tree, view, time));
    assert.equal(row(tree), 'view3d outliner');
    const grid = { split: 'h', ratio: 0.5, a: { split: 'v', ratio: 0.4, a: { editor: 'a' }, b: { editor: 'b' } }, b: { split: 'v', ratio: 0.4, a: { editor: 'c' }, b: { editor: 'd' } } };
    const [a, , c] = leaves(grid);
    assert.ok(joinAreas(grid, a, c));
    assert.deepEqual(placesOf(grid).map((p) => [p.node.editor, p.x, p.y, p.w, p.h].join(' ')).sort(), ['a 0 0 1 0.4', 'b 0 0.4 0.5 0.6', 'd 0.5 0.4 0.5 0.6']);
  });
  test('moving an edge, and a screen as plain data', () => {
    const tree = make();
    moveEdge(tree, leaves(tree)[0], -0.25, 0.1);
    assert.deepEqual([tree.ratio, tree.a.ratio], [0.5, 0.6]);
    leaves(tree)[0].state = { zoom: 2, _el: {}, fn() {} };
    const plain = plainScreen(tree);
    assert.deepEqual(plain.a.a, { editor: 'view3d', state: { zoom: 2 } });
    assert.deepEqual(JSON.parse(JSON.stringify(plain)), plain);
  });
});
