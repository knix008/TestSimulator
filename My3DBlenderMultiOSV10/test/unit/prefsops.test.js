// Preferences: key configurations, theme files, studio lights, and the files that a project uses.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { toBytes } from '../../src/core/bytes64.js';
import { absolutePath, contentOf, findFile, isElsewhere, letGo, makeAbsolute, makeRelative, movePaths, outsidePaths, projectFiles, relativePath, takeIn } from '../../src/core/docfiles.js';
import { createDefaultScene, deserialize, serialize } from '../../src/core/doc.js';
import { comboFromEvent } from '../../src/core/keymap.js';
import { activeConfig, addItem, dropConfig, isPlainConfig, itemFor, keepConfig, keyClashes, keyOf, readConfig, removeItem, restoreKey, restoreKeys, useConfig, writeConfig } from '../../src/core/keyconfig.js';
import { getOp } from '../../src/core/ops.js';
import '../../src/core/meshops.js';
import { cleanLight, lightAt, lightBall, lightNumbers, readLight, standardLight, writeLight } from '../../src/core/studiolight.js';
import { readTheme, writeTheme } from '../../src/core/themefile.js';
import { THEMES } from '../../src/core/themes.js';

const near = (a, b, e = 1e-9) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= e, `${a} is not ${b}`));
const yes = () => true;

describe('key configurations', () => {
  test('a key has one way of being written, and what is no key is told', () => {
    assert.equal(keyOf('shift + ctrl+a'), 'Ctrl+Shift+A');
    assert.equal(keyOf('Ctrl++'), 'Ctrl++');
    assert.equal(keyOf('F12'), 'F12');
    for (const bad of ['', 'Ctrl+', 'Hyper+A', 'F99', 'Click', 'R R', null, 7, 'A'.repeat(99)]) assert.equal(keyOf(bad), null, String(bad));
    for (const e of [{ key: '+', shiftKey: true }, { key: ' ' }, { key: 'ArrowLeft', altKey: true }, { key: 'ㅁ' }, { key: 'PageUp' }]) assert.equal(keyOf(comboFromEvent(e)), comboFromEvent(e), e.key);
  });

  test('a shortcut of one\'s own keeps only the settings that differ, and is removed again', () => {
    const s = {};
    assert.equal(addItem(s, { op: 'mesh.nothing_like_it', key: 'K' }), null);
    assert.equal(addItem(s, { op: 'mesh.subdivide', key: 'Click' }), null);
    const was = Object.fromEntries(getOp('mesh.subdivide').props.map((p) => [p.name, p.def]));
    const item = addItem(s, { op: 'mesh.subdivide', key: 'ctrl+k', props: { ...was, number_cuts: 3, no_such_setting: 1 } });
    assert.deepEqual(item, { id: 1, op: 'mesh.subdivide', key: 'Ctrl+K', props: { number_cuts: 3 }, where: '', on: true });
    assert.equal(removeItem(s, 9), false);
    assert.equal(removeItem(s, 1), true);
    assert.deepEqual(s.keyItems, []);
  });

  test('a shortcut of an editor comes before one that works everywhere, and one switched off is passed by', () => {
    const items = [{ op: 'a', key: 'K', where: '', on: true }, { op: 'b', key: 'K', where: 'uv', on: true }, { op: 'c', key: 'L', where: '', on: false }];
    assert.equal(itemFor(items, 'K', 'uv', yes).op, 'b');
    assert.equal(itemFor(items, 'K', 'view3d', yes).op, 'a');
    assert.equal(itemFor(items, 'K', 'uv', (id) => id !== 'b').op, 'a');
    assert.equal(itemFor(items, 'L', 'uv', yes), null);
  });

  test('configurations are kept by name, chosen and removed; tables of older versions still count', () => {
    const s = { keymap: { 'mesh.subdivide': 'K' }, keymaps: { Old: { 'mesh.subdivide': 'J' } } };
    addItem(s, { op: 'mesh.subdivide', key: 'L', props: { number_cuts: 2 } });
    assert.equal(activeConfig(s), '');
    assert.equal(keepConfig(s, '  Mine '), 'Mine');
    assert.equal(keepConfig(s, '  '), null);
    assert.equal(activeConfig(s), 'Mine');
    assert.ok(useConfig(s, 'Old'));
    assert.deepEqual([s.keymap, s.keyItems, getOp('mesh.subdivide').key], [{ 'mesh.subdivide': 'J' }, [], 'J']);
    assert.equal(useConfig(s, 'Nothing'), false);
    useConfig(s, 'Mine');
    assert.equal(s.keyItems[0].props.number_cuts, 2);
    assert.ok(dropConfig(s, 'Mine'));
    assert.ok(isPlainConfig(s), 'the one in use goes back to the program\'s keys');
    assert.deepEqual(Object.keys(s.keymaps), ['Old']);
  });

  test('keys are restored one by one, by group, and all at once', () => {
    const s = { keymap: { 'mesh.subdivide': 'K', 'mesh.delete': '', 'object.delete': 'J' } };
    addItem(s, { op: 'mesh.subdivide', key: 'L' });
    assert.ok(restoreKey(s, 'mesh.subdivide'));
    assert.equal(restoreKey(s, 'mesh.subdivide'), false);
    assert.equal(restoreKeys(s, 'mesh'), 2);
    assert.deepEqual([s.keymap, s.keyItems], [{ 'object.delete': 'J' }, []]);
    assert.equal(restoreKeys(s), 1);
    assert.ok(isPlainConfig(s));
  });

  test('clashes are told for the user\'s keys alone, and not between two editors', () => {
    assert.deepEqual(keyClashes({}), []);
    const s = { keymap: { 'mesh.subdivide': 'Ctrl+Alt+Shift+K' } };
    addItem(s, { op: 'mesh.delete', key: 'Ctrl+Alt+Shift+K', where: 'view3d' });
    addItem(s, { op: 'mesh.delete', key: 'Ctrl+Alt+Shift+J', where: 'view3d' });
    addItem(s, { op: 'mesh.subdivide', key: 'Ctrl+Alt+Shift+J', where: 'uv' });
    const found = keyClashes(s);
    assert.equal(found.length, 1);
    assert.deepEqual([found[0].key, found[0].wins.op, found[0].others[0].op], ['Ctrl+Alt+Shift+K', 'mesh.delete', 'mesh.subdivide']);
  });

  test('a configuration written to a file comes back the same; rows that do not fit are left out and told', () => {
    const s = { keymap: { 'mesh.subdivide': 'K', 'mesh.delete': '' } };
    addItem(s, { op: 'mesh.subdivide', key: 'L', props: { number_cuts: 4 }, where: 'view3d' });
    const text = writeConfig(s, 'Mine');
    const back = readConfig(text, { places: ['view3d'] });
    assert.deepEqual([back.name, back.keys, back.items, back.left], ['Mine', s.keymap, s.keyItems, []]);
    const file = JSON.parse(text);
    file.keys['mesh.nothing'] = 'K';
    file.keys['object.delete'] = 'Wheel Up';
    file.items.push({ op: 'mesh.subdivide', key: 'M', props: { number_cuts: 'many' } }, { op: 'mesh.subdivide', key: 'M', where: 'moon' }, { op: 'import os', key: 'M' }, 'row', null);
    const some = readConfig(JSON.stringify(file), { places: ['view3d'] });
    assert.deepEqual([some.keys, some.items.length, some.left.length], [s.keymap, 1, 7]);
    for (const bad of ['import bpy', '[]', '{"format":"other"}', '']) assert.throws(() => readConfig(bad), /not a key configuration/);
    assert.throws(() => readConfig('{"format":"my3d.keymap","version":2}'), /newer/);
  });
});

describe('theme files', () => {
  test('a theme comes back from its own file; colors that are none are left out', () => {
    const t = { name: 'Mine', mode: 'light', colors: { ...THEMES.find((x) => x.mode === 'light').colors, accent: '#12ab34' } };
    const back = readTheme(writeTheme(t), 'x.json');
    assert.deepEqual([back.name, back.mode, back.colors.accent], ['Mine', 'light', '#12ab34']);
    const odd = readTheme('{"format":"my3d.theme","colors":{"accent":"#ABCDEF","bg":"url(x)"}}', 'a/Odd_One.json');
    assert.deepEqual([odd.name, odd.taken, odd.colors.accent], ['Odd One', ['accent'], '#abcdef']);
    assert.throws(() => readTheme('{"format":"my3d.theme","colors":{"bg":"red"}}'), /no colors/);
    assert.throws(() => readTheme('hello'), /not a theme/);
  });

  test('colors of an XML theme are mapped to ours, and definitions in it are refused', () => {
    const xml = (side) => `<bpy><Theme><user_interface><ThemeUserInterface><wcol_tool><ThemeWidgetColors inner="#dbdbdbff" inner_sel='#5680c2ff'/></wcol_tool></ThemeUserInterface></user_interface><properties><ThemeProperties><space><ThemeSpaceGeneric back="${side}" text="#000000"></ThemeSpaceGeneric></space></ThemeProperties></properties></Theme></bpy>`;
    const t = readTheme(xml('#b3b3b3'), 'Light_Grey.xml');
    assert.deepEqual([t.name, t.mode, t.colors.panel, t.colors.accent, t.colors.button, t.colors.text], ['Light Grey', 'light', '#b3b3b3', '#5680c2', '#dbdbdb', '#000000']);
    const dark = readTheme(xml('#202020'), 'd.xml');
    assert.equal(dark.mode, 'dark');
    assert.equal(dark.colors.text, '#f0f0f0', 'black on near black would not be read');
    assert.throws(() => readTheme('<!DOCTYPE x [<!ENTITY a "b">]><bpy/>'), /definitions/);
    assert.throws(() => readTheme('<bpy><Theme></bpy>'), /broken/);
    assert.throws(() => readTheme('<svg></svg>'), /no theme/);
  });
});

describe('studio lights', () => {
  test('a lamp lights what faces it, soft ones reach round, and one switched off does nothing', () => {
    const one = (more) => cleanLight({ lamps: [{ on: true, direction: [0, 0, 1], color: [1, 0.5, 0], shine: [0, 0, 0], smooth: 0, ...more }], ambient: [0.1, 0.1, 0.1] });
    near(lightAt(one(), [0, 0, 1]).color, [1.1, 0.6, 0.1]);
    near(lightAt(one(), [1, 0, 0]).color, [0.1, 0.1, 0.1]);
    near(lightAt(one({ smooth: 1 }), [1, 0, 0]).color, [0.35, 0.225, 0.1]);
    near(lightAt(one({ on: false }), [0, 0, 1]).color, [0.1, 0.1, 0.1]);
    assert.deepEqual(lightNumbers(one({ on: false })).color[0], [0, 0, 0]);
    assert.ok(lightAt(one({ shine: [1, 1, 1] }), [0, 0, 1]).shine[0] > 0.9);
  });

  test('a light is cleaned: four lamps, numbers within bounds, a direction that points somewhere', () => {
    const l = cleanLight({ lamps: [{ direction: [0, 0, 0], color: [99, 'x', -1], smooth: NaN }], ambient: 'no' });
    assert.equal(l.lamps.length, 4);
    assert.deepEqual([l.lamps[0].direction, l.lamps[0].color, l.lamps[0].smooth, l.ambient], [[0, 0, 1], [10, 0, 0], 0, [0, 0, 0]]);
  });

  test('a light comes back from its own file, and from a plain list of numbers', () => {
    const light = { name: 'Mine', ...cleanLight(standardLight()) };
    assert.deepEqual(readLight(writeLight(light)), light);
    const sl = readLight('version 1\nlight_ambient.x 0.25\nlight[1].flag 1\nlight[1].smooth 0.5\nlight[1].col.y 0.75\nlight[1].spec.z 0.5\nlight[1].vec.x -1.0\nlight[9].col.x 3\n', 'C:\\x\\rim.sl');
    assert.deepEqual([sl.name, sl.ambient, sl.lamps.map((l) => l.on)], ['rim', [0.25, 0, 0], [false, true, false, false]]);
    assert.deepEqual(sl.lamps[1], { on: true, direction: [-1, 0, 0], color: [0, 0.75, 0], shine: [0, 0, 0.5], smooth: 0.5 });
    for (const bad of ['{}', 'hello', '{"format":"my3d.studiolight"}']) assert.throws(() => readLight(bad), /not a studio light/);
  });

  test('the ball is lit from the side the lamp is on', () => {
    const p = lightBall(cleanLight({ lamps: [{ on: true, direction: [1, 0, 0.2], color: [1, 1, 1] }] }), 32);
    const at = (x, y) => p[(y * 32 + x) * 4];
    assert.ok(at(27, 16) > at(5, 16) + 80);
    assert.equal(p[3], 0, 'nothing outside it');
  });
});

describe('files of a project', () => {
  test('paths count from the folder of the project, across folders but not across drives', () => {
    assert.equal(relativePath('D:\\work\\tex\\a.png', 'd:\\work\\p.json'), '//tex/a.png');
    assert.equal(relativePath('D:\\tex\\a.png', 'D:\\work\\deep\\p.json'), '//../../tex/a.png');
    assert.equal(relativePath('E:\\a.png', 'D:\\p.json'), null);
    assert.equal(relativePath('/home/x/a.png', '/home/y/p.json'), '//../x/a.png');
    assert.equal(absolutePath('//../../tex/a.png', 'D:\\work\\deep\\p.json'), 'D:\\tex\\a.png');
    assert.equal(absolutePath('//a.png', '/home/y/p.json'), '/home/y/a.png');
    assert.ok(isElsewhere('\\\\other\\share\\a.png', 'D:\\p.json'));
    assert.ok(!isElsewhere('D:\\a.png', 'D:\\p.json'));
  });

  const withFiles = () => {
    const doc = createDefaultScene();
    doc.images = [{ id: 1, name: 'a.png', path: 'D:\\tex\\a.png' }, { id: 2, name: 'b.png', path: 'E:\\b.png' }, { id: 3, name: 'c.png', path: 'D:\\c.png', pack: {} }];
    doc.clips = [{ id: 4, kind: 'SOUND', name: 'hum.wav', dataUrl: `data:audio/wav;base64,${toBytes(Uint8Array.of(1, 2, 3))}` }];
    doc.packedFiles = { 'D:\\data\\points.csv': toBytes(Uint8Array.of(7, 8)) };
    return doc;
  };
  test('all paths are made relative and whole again, and follow a project saved elsewhere', () => {
    const doc = withFiles();
    assert.deepEqual(makeRelative(doc, 'D:\\work\\p.json'), { changed: 1, left: ['E:\\b.png'] });
    assert.equal(doc.images[0].path, '//../tex/a.png');
    assert.equal(doc.images[2].path, 'D:\\c.png', 'a packed one is left');
    assert.equal(movePaths(doc, 'D:\\work\\p.json', 'D:\\tex\\p.json'), 1);
    assert.equal(doc.images[0].path, '//a.png');
    assert.equal(makeAbsolute(doc, 'D:\\tex\\p.json').changed, 1);
    assert.equal(doc.images[0].path, 'D:\\tex\\a.png');
    assert.equal(outsidePaths(doc).length, 2);
  });

  test('a packed sound and a packed file go out and come in again with the same bytes, also after the document was saved', () => {
    const doc = deserialize(serialize(withFiles()));
    assert.deepEqual(projectFiles(doc).map((f) => [f.kind, f.packed]), [['IMAGE', false], ['IMAGE', false], ['IMAGE', true], ['SOUND', true], ['TREE', true]]);
    const sound = findFile(doc, 'SOUND', 'hum.wav');
    const made = contentOf(doc, sound);
    assert.deepEqual([made.folder, made.files[0].name, [...made.files[0].bytes]], ['sounds', 'hum.wav', [1, 2, 3]]);
    letGo(doc, sound, '//sounds/', made.files);
    assert.deepEqual([findFile(doc, 'SOUND', 'hum.wav').packed, doc.clips[0].path], [false, '//sounds/hum.wav']);
    takeIn(doc, findFile(doc, 'SOUND', 'hum.wav'), made.files);
    assert.ok(findFile(doc, 'SOUND', 'hum.wav').packed);
    const tree = findFile(doc, 'TREE', 'points.csv');
    const out = contentOf(doc, tree);
    assert.deepEqual([...out.files[0].bytes], [7, 8]);
    letGo(doc, tree, '//files/', out.files);
    assert.deepEqual(doc.packedFiles, {});
  });

  test('a file is written out under a name that stays in its folder', () => {
    const doc = withFiles();
    doc.clips[0].name = '..\\..\\startup\\evil:run?.wav';
    assert.equal(contentOf(doc, findFile(doc, 'SOUND', doc.clips[0].id)).files[0].name, 'evil_run_.wav');
  });
});
