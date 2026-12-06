// Add-on manager: the catalogue that comes with the program, reading add-ons from script files, folders and ZIPs,
// and the manager itself on a headless program (install asks for trust once, a macro becomes a command on the
// Add-ons toolbar, disable / uninstall take it away). The JavaScript add-ons run on a real document here; the
// Python ones run in addons-pyodide.test.js.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { STD_TOOLBARS } from '../../src/wb/std.js';
import { hasIcon } from '../../src/icons.js';
import { CATALOGUE, catalogueEntry } from '../../src/addons/catalogue.js';
import {
  validateAddon, normalizeAddon, parseScriptMeta, parsePackageXml, addonFromFiles, addonFromBytes, compareVersions, rawUrl, unzip, slug, createAddonManager,
} from '../../src/addons/manager.js';

before(async () => { await loadKernel(); });

// Other programs' names, kept encoded so the names themselves never appear in the source.
const THIRD_PARTY = new RegExp(['ZnJlZWNhZA==', 'YXV0b2Rlc2s=', 'c29saWR3b3Jrcw==', 'Y2F0aWE=', 'ZnVzaW9uIDM2MA==', 'b25zaGFwZQ==', 'c2tldGNodXA=', 'cmhpbm8=', 'bWF0cGxvdGxpYg==', 'ZXhjZWw=']
  .map((s) => Buffer.from(s, 'base64').toString()).join('|'), 'i');

test('the catalogue has six to eight valid add-ons with their own icons and both languages', () => {
  assert.ok(CATALOGUE.length >= 6 && CATALOGUE.length <= 8, `${CATALOGUE.length} add-ons`);
  const ids = CATALOGUE.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  const icons = CATALOGUE.map((a) => a.icon);
  assert.equal(new Set(icons).size, icons.length, 'one icon each');
  for (const a of CATALOGUE) {
    assert.deepEqual(validateAddon(normalizeAddon(a)), [], a.id);
    assert.ok(hasIcon(a.icon), `${a.id}: icon ${a.icon}`);
    assert.ok(/[가-힣]/.test(a.name.ko) && /[가-힣]/.test(a.description.ko), `${a.id}: Korean`);
    assert.ok(!/[가-힣]/.test(a.name.en) && !/[가-힣]/.test(a.description.en), `${a.id}: English`);
    for (const text of [a.name.en, a.name.ko, a.description.en, a.description.ko, ...Object.values(a.files)]) assert.ok(!THIRD_PARTY.test(text), `${a.id}: no other program's names`);
    assert.equal(catalogueEntry(a.id), a);
  }
  assert.ok(CATALOGUE.some((a) => a.kind === 'workbench'), 'a workbench');
  assert.ok(CATALOGUE.some((a) => a.language === 'js'), 'a JavaScript macro');
  assert.ok(CATALOGUE.filter((a) => a.language === 'python' && a.kind === 'macro').length >= 3, 'Python macros');
});

test('script headers, package descriptions and versions are read', () => {
  const py = "# Hello: says hello.\n__Name__ = 'Hello world'\n__Version__ = '1.2.0'\n__Author__ = 'Someone'\n__Requires__ = 'Part, Sketcher'\nprint('hi')\n";
  assert.deepEqual(parseScriptMeta(py, 'hello.py'), { name: 'Hello world', version: '1.2.0', author: 'Someone', description: 'says hello.', dependencies: ['Part', 'Sketcher'] });
  const js = '// @name Count objects\n// @version 0.3\n// @description Prints how many objects there are.\nprint(doc.list().length);\n';
  const m = parseScriptMeta(js, 'count.js');
  assert.equal(m.name, 'Count objects'); assert.equal(m.version, '0.3'); assert.equal(m.description, 'Prints how many objects there are.');
  assert.equal(parseScriptMeta('x = 1\n', 'my_tool-2.py').name, 'my tool 2');
  const xml = '<package><name>Gear tools</name><version>2.0.1</version><description>Gears\n and racks</description><maintainer>A</maintainer><depend>Part</depend></package>';
  assert.deepEqual(parsePackageXml(xml), { name: 'Gear tools', version: '2.0.1', description: 'Gears and racks', author: 'A', dependencies: ['Part'] });
  assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
  assert.ok(compareVersions('1.0', '1.0.0') === 0);
  assert.ok(compareVersions('0.9', '1.0') < 0);
  assert.equal(slug('Gear Tools (v2)'), 'gear-tools-v2');
});

test('a repository folder becomes a workbench, a single script a macro', () => {
  const wb = addonFromFiles({
    'tools-main/init_gui.py': "Gui.addWorkbench(None)\n",
    'tools-main/package.xml': '<package><name>Gear tools</name><version>2.0.1</version><description>Gears</description><author>A</author></package>',
    'tools-main/lib/gears.py': 'x = 1\n',
    'tools-main/README.md': '# readme',
    'tools-main/logo.png': 'binary',
  }, { url: 'https://example.org/tools' });
  assert.equal(wb.id, 'gear-tools'); assert.equal(wb.kind, 'workbench'); assert.equal(wb.language, 'python');
  assert.equal(wb.main, 'init_gui.py'); assert.equal(wb.version, '2.0.1');
  assert.deepEqual(Object.keys(wb.files).sort(), ['README.md', 'init_gui.py', 'lib/gears.py', 'package.xml']);
  assert.deepEqual(validateAddon(wb), []);
  const macro = addonFromFiles({ 'count.js': '// @name Count objects\nprint(1);\n' }, { fileName: 'count.js' });
  assert.equal(macro.kind, 'macro'); assert.equal(macro.language, 'js'); assert.equal(macro.id, 'count-objects');
  const manifest = addonFromFiles({ 'addon.json': JSON.stringify({ id: 'mine', name: { ko: '내 것', en: 'Mine' }, version: '3.0', main: 'b.py' }), 'a.py': 'a = 1', 'b.py': 'b = 2' });
  assert.equal(manifest.id, 'mine'); assert.equal(manifest.main, 'b.py'); assert.equal(manifest.name.ko, '내 것');
  assert.throws(() => addonFromFiles({ 'notes.txt': 'no script' }));
});

test('web addresses of scripts and repositories become download addresses', () => {
  assert.equal(rawUrl('https://github.com/a/b/blob/main/x.py'), 'https://raw.githubusercontent.com/a/b/main/x.py');
  assert.equal(rawUrl('https://github.com/a/b'), 'https://codeload.github.com/a/b/zip/refs/heads/main');
  assert.equal(rawUrl('https://example.org/m.py'), 'https://example.org/m.py');
});

/** A headless program for the manager: one document, settings, a trust answer and a JavaScript runner like app.js. */
function headlessApp({ answer = 'trust' } = {}) {
  const doc = new CadDocument({ name: 'Addons' }); doc.kernel = rep; doc.language = 'en';
  let settings = { trustedScriptFolders: [] };
  const printed = []; const asked = []; const saved = [];
  const api = {
    lang: () => 'en',
    doc: () => doc,
    settings: () => settings,
    updateSettings: (patch) => { settings = { ...settings, ...patch }; },
    ask: async (spec) => { asked.push(spec); return answer; },
    renderAll: () => {},
    transact: (label, fn) => fn(),
    recompute: async () => doc.recompute(),
    saveFile: async (name, data) => { saved.push({ name, data }); return name; },
    runScript: async (code) => {
      const fn = new Function('app', 'doc', 'R', 'print', `return (async () => { ${code} })();`);
      return fn(api, doc, rep(), (v) => printed.push(String(v)));
    },
  };
  return { api, doc, printed, asked, saved, settings: () => settings };
}

test('the manager installs a JavaScript macro, asks for trust once, runs it and takes it away again', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  try {
    const h = headlessApp();
    const m = createAddonManager(h.api);
    m.startup();
    const a = await m.install('text-on-path');
    assert.equal(a.source, 'builtin'); assert.equal(a.enabled, true);
    assert.ok(COMMANDS.get('addon.text-on-path'), 'a command');
    assert.deepEqual(STD_TOOLBARS.find((t) => t.id === 'std.addons')?.items, ['addon.text-on-path']);
    const n = await m.run('text-on-path');
    assert.equal(n, 'MyOpenCAD'.length);
    assert.equal(h.asked.length, 1, 'asked once');
    assert.deepEqual(h.settings().trustedScriptFolders, ['addon:builtin']);
    const letters = h.doc.list().filter((o) => o.type === 'draft.shapeString');
    assert.equal(letters.length, 9);
    for (const o of letters) assert.ok(h.doc.results.get(o.name)?.shape, `${o.name} has a shape`);
    // Kept in storage: a new manager (the next start) knows it and makes its command again.
    assert.ok(JSON.parse(store.get('myopencad.addons.v1')).installed['text-on-path']);
    COMMANDS.delete('addon.text-on-path');
    const again = createAddonManager(h.api); again.startup();
    assert.ok(COMMANDS.get('addon.text-on-path'), 'made again at start');
    assert.equal(again.list().find((r) => r.id === 'text-on-path').installed.version, '1.0.0');
    // Disable, enable, uninstall.
    assert.equal(await again.setEnabled('text-on-path', false), false);
    assert.equal(COMMANDS.get('addon.text-on-path'), undefined);
    assert.equal(STD_TOOLBARS.find((t) => t.id === 'std.addons'), undefined);
    assert.equal(await again.setEnabled('text-on-path', true), true);
    assert.ok(COMMANDS.get('addon.text-on-path'));
    assert.equal(await again.uninstall('text-on-path'), true);
    assert.equal(COMMANDS.get('addon.text-on-path'), undefined);
    assert.deepEqual(JSON.parse(store.get('myopencad.addons.v1')).installed, {});
  } finally { delete globalThis.localStorage; }
});

test('a macro does not run when trust is refused', async () => {
  const h = headlessApp({ answer: 'cancel' });
  const m = createAddonManager(h.api);
  await m.install('text-on-path');
  assert.equal(await m.run('text-on-path'), null);
  assert.equal(h.doc.list().length, 0);
  assert.deepEqual(h.settings().trustedScriptFolders, []);
  await m.uninstall('text-on-path');
});

test('the STL export add-on saves one STL per visible solid in a ZIP that reads back', async () => {
  const h = headlessApp();
  h.doc.addObject('part.box', { label: 'Block', props: { Length: 10, Width: 10, Height: 10 } });
  h.doc.addObject('part.cylinder', { label: 'Pin', props: { Radius: 3, Height: 12, Placement: { base: [20, 0, 0], axis: [0, 0, 1], angle: 0 } } });
  const m = createAddonManager(h.api);
  await m.install('export-stl');
  assert.equal(await m.run('export-stl'), 2);
  assert.equal(h.saved.length, 1);
  assert.match(h.saved[0].name, /-stl\.zip$/);
  const files = await unzip(h.saved[0].data);
  assert.deepEqual(files.map((f) => f.name).sort(), ['Block.stl', 'Pin.stl']);
  for (const f of files) assert.equal(f.bytes.length, 84 + 50 * new DataView(f.bytes.buffer, f.bytes.byteOffset).getUint32(80, true), f.name + ' is a binary STL');
  await m.uninstall('export-stl');
});

test('an add-on read from a ZIP of a repository', async () => {
  // A stored ZIP made the same way as the STL export add-on makes its ZIP.
  const enc = new TextEncoder();
  const entries = [['repo-main/init_gui.py', "__Name__ = 'Zip bench'\n__Version__ = '0.5'\nprint('ok')\n"], ['repo-main/README.md', '# Zip bench']];
  const parts = []; const central = []; let offset = 0;
  const u16 = (v) => [v & 255, (v >>> 8) & 255]; const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  for (const [n, t] of entries) {
    const name = enc.encode(n); const data = enc.encode(t);
    const head = [...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)];
    parts.push(Uint8Array.from(head), name, data);
    central.push(Uint8Array.from([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name);
    offset += head.length + name.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const all = [...parts, ...central, Uint8Array.from([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length), ...u32(size), ...u32(offset), ...u16(0)])];
  const zip = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0; for (const p of all) { zip.set(p, at); at += p.length; }
  const a = await addonFromBytes(zip, 'https://example.org/repo');
  assert.equal(a.kind, 'workbench'); assert.equal(a.name.en, 'Zip bench'); assert.equal(a.version, '0.5'); assert.equal(a.url, 'https://example.org/repo');
  // A single script from an address.
  const s = await addonFromBytes(enc.encode("__Name__ = 'One'\nx = 1\n"), 'https://example.org/one.py');
  assert.equal(s.kind, 'macro'); assert.equal(s.main, 'one.py');
});
