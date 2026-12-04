// The Notepad++ tools added in 1.0.2: sessions, projects, clipboard history, the character table,
// shortcut overrides, character sets and the plugin interface's documentation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLIP_MAX, addToProject, asciiRows, clipPreview, newProject, parseProject, parseSession, projectText, pushClip, removeFromProject, sessionText } from '../src/domain/workspace.js';
import { keyConflicts, overridesOf, sameKey } from '../src/domain/keys.js';
import { CHARSETS, CHARSET_GROUPS, charsetName } from '../src/domain/charsets.js';

test('session file: only saved files, the active one marked; parsing refuses other JSON', () => {
  const docs = [{ id: 1, path: 'C:/a.md', kind: 'markdown' }, { id: 2, path: null, kind: 'text' }, { id: 3, path: 'C:/b.txt', kind: 'text' }, { id: 4, path: 'x', web: true, kind: 'text' }];
  const files = parseSession(sessionText(docs, 3));
  assert.deepEqual(files, [{ path: 'C:/a.md', kind: 'markdown', active: false }, { path: 'C:/b.txt', kind: 'text', active: true }]);
  assert.throws(() => parseSession('{"type":"project","files":[]}'));
  assert.throws(() => parseSession('not json'));
});

test('projects: add without duplicates (case-insensitive), remove, and round-trip through a project file', () => {
  let p = newProject('Docs');
  p = addToProject(p, [{ path: 'C:/A.md' }, { path: 'c:/a.md' }, { path: 'C:/dir', dir: true }, { nope: 1 }]);
  assert.deepEqual(p.items, [{ path: 'C:/A.md', dir: false }, { path: 'C:/dir', dir: true }]);
  p = removeFromProject(p, 'C:/A.md');
  assert.deepEqual(p.items, [{ path: 'C:/dir', dir: true }]);
  const back = parseProject(projectText(p));
  assert.equal(back.name, 'Docs');
  assert.deepEqual(back.items, p.items);
  assert.notEqual(back.id, p.id, 'an imported project gets its own id');
  assert.throws(() => parseProject('{"type":"session"}'));
});

test('clipboard history: newest first, a repeat moves up, blanks skipped, at most CLIP_MAX', () => {
  let list = [];
  list = pushClip(list, 'a');
  list = pushClip(list, 'b');
  list = pushClip(list, 'a');
  assert.deepEqual(list, ['a', 'b']);
  assert.equal(pushClip(list, '   '), list);
  for (let i = 0; i < 60; i += 1) list = pushClip(list, `t${i}`);
  assert.equal(list.length, CLIP_MAX);
  assert.equal(clipPreview('one\n  two'), 'one two');
});

test('character table: 256 rows with control names, Windows-1252 letters at 128–159 and HTML names', () => {
  const rows = asciiRows();
  assert.equal(rows.length, 256);
  assert.equal(rows[0].shown, 'NUL');
  assert.equal(rows[9].shown, 'TAB');
  assert.equal(rows[65].char, 'A');
  assert.equal(rows[128].char, '€');
  assert.equal(rows[128].entity, '&euro;');
  assert.equal(rows[169].entity, '&copy;');
  assert.equal(rows[233].entity, '&eacute;');
  assert.equal(rows[255].entity, '&yuml;');
  assert.equal(rows[60].entity, '&lt;');
});

test('shortcut keys: same key in any modifier order, overrides keep only changes, conflicts are found', () => {
  assert.ok(sameKey('Ctrl+Shift+K', 'Shift+Ctrl+K'));
  const defaults = { a: 'Ctrl+A', b: '', c: 'F2' };
  assert.deepEqual(overridesOf({ a: 'Ctrl+A', b: 'Ctrl+B', c: '' }, defaults), { b: 'Ctrl+B', c: '' });
  assert.deepEqual(keyConflicts({ a: 'Ctrl+Shift+K', b: 'Shift+Ctrl+K', c: 'F2', d: '' }), [['Ctrl+Shift+K', ['a', 'b']]]);
});

test('character sets: the menu lists exactly the sets the Rust side reads and writes', () => {
  const rust = fs.readFileSync(new URL('../src-tauri/src/files.rs', import.meta.url), 'utf8');
  const list = rust.slice(rust.indexOf('pub const CHARSETS'), rust.indexOf('];', rust.indexOf('pub const CHARSETS')));
  const rustSets = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...CHARSETS].sort(), rustSets);
  assert.equal(new Set(CHARSETS).size, CHARSETS.length, 'a set is listed twice');
  for (const g of CHARSET_GROUPS) assert.ok(g.ko && g.en && g.sets.length, g.id);
  assert.equal(charsetName('shift_jis'), 'Shift_JIS');
});

test('plugin guide (both languages) documents every context field and every result', async () => {
  const { PLUGIN_CONTEXT, PLUGIN_RESULTS, PLUGIN_TEMPLATE } = await import('../src/ui/plugins.js');
  for (const file of ['PluginGuide.md', 'PluginGuide.en.md']) {
    const text = fs.readFileSync(new URL(`../doc/${file}`, import.meta.url), 'utf8');
    for (const name of [...PLUGIN_CONTEXT, ...PLUGIN_RESULTS]) assert.ok(text.includes(`\`${name}\``), `${file} lacks ${name}`);
    assert.ok(text.includes('onOpen') && text.includes('onSave') && text.includes('apiVersion'), file);
  }
  // The template is a working plugin.
  const plugin = (await import(`data:text/javascript;base64,${Buffer.from(PLUGIN_TEMPLATE).toString('base64')}`)).default;
  assert.equal(plugin.apiVersion, 2);
  assert.deepEqual(plugin.commands[0].run({ selection: { text: 'ab' } }), { replaceSelection: 'AB' });
  assert.equal(plugin.onSave({ text: 'a  \nb', fileName: 'x' }).text, 'a\nb');
});

test('installer hooks: UTF-8 with BOM, add the three Explorer entries on install and remove them on uninstall', () => {
  const bytes = fs.readFileSync(new URL('../src-tauri/windows/hooks.nsh', import.meta.url));
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const text = bytes.toString('utf8');
  for (const base of ['"*"', '"Directory"', '"Directory\\Background"']) assert.ok(text.includes(`MTM_SHELL_ENTRY ${base}`), base);
  for (const key of ['*\\shell\\MyTextMaster', 'Directory\\shell\\MyTextMaster', 'Directory\\Background\\shell\\MyTextMaster']) assert.ok(text.includes(`DeleteRegKey HKCU "Software\\Classes\\${key}"`), key);
  const conf = JSON.parse(fs.readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.equal(conf.bundle.windows.nsis.installerHooks, 'windows/hooks.nsh');
});
