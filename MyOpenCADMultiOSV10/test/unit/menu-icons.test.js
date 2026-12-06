// Menus never show one picture for two different entries: commands, context menu extras, submenus,
// workbenches and menu headers each have a picture of their own (an extra that means the same as a
// command — text Copy and Copy — shows that command's picture). Every context menu entry the code names
// exists, and every right click of the main window gets a menu of ours.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { groupIcon, hasIcon } from '../../src/icons.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { STD_MENUS } from '../../src/wb/std.js';
import { MENU_EXTRAS } from '../../src/ui/menu-extras.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const MENU_SOURCES = ['src/app.js', 'src/ui/context-menus.js', 'src/ui/sheet-view.js', 'src/ui/page-view.js', 'src/ui/image-view.js', 'src/ui/plot-view.js', 'src/ui/render-view.js', 'src/ui/schedule-view.js', 'src/popup.js', 'src/viewer.js'];

/** picture → the meanings that show it */
function owners() {
  const map = new Map();
  const add = (icon, who) => { if (icon) (map.get(icon) ?? map.set(icon, new Set()).get(icon)).add(who); };
  for (const [id, c] of COMMANDS) add(c.icon, id);
  for (const [id, x] of Object.entries(MENU_EXTRAS)) add(x.icon, x.same ?? `extra ${id}`);
  for (const [id, wb] of WORKBENCHES) add(wb.icon, `workbench ${id}`);
  const visit = (items) => {
    for (const it of items ?? []) {
      if (it?.sub) { add(groupIcon(it.sub.icon), `submenu ${it.sub.en}`); visit(it.sub.items); }
      else if (it?.flyout) visit(it.flyout);
    }
  };
  const menus = [...Object.values(STD_MENUS).flat(), ...[...WORKBENCHES.values()].flatMap((wb) => wb.menus ?? [])];
  for (const m of menus) { add(m.icon, `menu ${m.en}`); visit(m.items); }
  for (const file of MENU_SOURCES) {
    for (const m of read(file).matchAll(/sub: \{ ko: '[^']*', en: '([^']+)', icon: '(\w+)'/g)) add(groupIcon(m[2]), `submenu ${m[1]}`);
  }
  return map;
}

test('no two menu entries of different meaning share a picture', () => {
  const shared = [...owners()].filter(([, who]) => who.size > 1).map(([icon, who]) => `${icon}: ${[...who].join(', ')}`);
  assert.deepEqual(shared, []);
});

test('a submenu or toolbar group never shows the picture of a command', () => {
  const commandIcons = new Set([...COMMANDS.values()].map((c) => c.icon));
  const bad = [];
  for (const wb of WORKBENCHES.values()) {
    const visit = (items) => { for (const it of items ?? []) { if (it?.flyout) { if (commandIcons.has(groupIcon(it.icon))) bad.push(it.en); visit(it.flyout); } if (it?.sub) { if (commandIcons.has(groupIcon(it.sub.icon))) bad.push(it.sub.en); visit(it.sub.items); } } };
    for (const tb of wb.toolbars ?? []) visit(tb.items ?? tb);
    for (const m of wb.menus ?? []) visit(m.items);
  }
  assert.deepEqual(bad, []);
  assert.ok(hasIcon(groupIcon('pdPad')) && groupIcon('pdPad') !== 'pdPad', 'group pictures exist');
});

test('extras: pictures exist, an extra that means a command shows its picture, every named entry exists', () => {
  for (const [id, x] of Object.entries(MENU_EXTRAS)) {
    assert.ok(hasIcon(x.icon), `${id}: ${x.icon}`);
    assert.ok(x.ko && x.en && /[가-힣]/.test(x.ko) && !/[가-힣]/.test(x.en), `${id}: ko/en labels`);
    if (x.same) assert.equal(x.icon, COMMANDS.get(x.same)?.icon, `${id} means ${x.same}`);
  }
  for (const file of MENU_SOURCES) {
    const text = read(file);
    for (const m of text.matchAll(/\{ x: '([\w.]+)'/g)) assert.ok(MENU_EXTRAS[m[1]], `${file}: ${m[1]}`);
    for (const m of text.matchAll(/extraItem\('([\w.]+)'/g)) assert.ok(MENU_EXTRAS[m[1]], `${file}: ${m[1]}`);
  }
});

test('commands the context menus name exist', () => {
  const missing = [];
  for (const file of MENU_SOURCES.filter((f) => f.includes('/ui/'))) {
    const whole = read(file);
    const text = file.endsWith('context-menus.js') ? whole : (/contextEntries\([^)]*\) \{[\s\S]*?\n  \}\n/.exec(whole)?.[0] ?? '');
    assert.ok(text, `${file}: a contextEntries method`);
    const lists = [...text.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]);
    for (const list of lists) for (const m of list.matchAll(/'((?:std|view|tools|help|macro|sketch|sheet|td|render|plot|image|arch|scad|window)\.[\w.]+)'/g)) if (!COMMANDS.has(m[1]) && !MENU_EXTRAS[m[1]]) missing.push(`${file}: ${m[1]}`);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('the main window shows no browser menu: every right click opens one of ours', () => {
  const app = read('src/app.js');
  const handler = /root\.addEventListener\('contextmenu', \(event\) => \{([\s\S]*?)\n  \}\);/.exec(app)?.[1] ?? '';
  assert.match(handler, /event\.preventDefault\(\);/);
  assert.match(handler, /openContextMenu\(event\)/);
  assert.doesNotMatch(handler, /return undefined;\s*\n\s*event\.preventDefault/, 'nothing returns before the browser menu is stopped');
});
