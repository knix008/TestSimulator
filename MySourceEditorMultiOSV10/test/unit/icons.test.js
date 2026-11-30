// Icons: a different item never shows the same icon (the same item may, wherever it appears), no two icons the UI
// uses draw the same picture, and the generated command families (case styles, line endings, tab sizes, syntax
// colour schemes), the menus and the submenus each have pictures of their own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { iconUses, sharedIcons } from '../../scripts/icon-uses.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { ICON_NAMES, icon, hasIcon } = await import('../../src/icons.js');
const { syntaxPaletteIcon } = await import('../../src/icons-items.js');
const { PALETTE_IDS } = await import('../../src/editor/palettes.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const app = fs.readFileSync(path.join(root, 'src', 'app.js'), 'utf8');
const body = (name) => icon(name).replace(/^<svg[^>]*>/, '');

test('no icon stands for two different items', async () => {
  const shared = (await sharedIcons()).map(({ icon: name, items }) => `${name}: ${items.map((x) => `${x.item} (${x.where[0]})`).join(', ')}`);
  assert.deepEqual(shared, []);
});

test('every icon the code pairs with an item exists', async () => {
  const uses = await iconUses();
  assert.ok(uses.length > 500, `found ${uses.length} icon uses`);
  assert.deepEqual([...new Set(uses.map((u) => u.icon).filter((n) => !hasIcon(n)))], []);
});

const generated = [
  ...['title', 'sentence', 'invert', 'camel', 'pascal', 'snake', 'kebab', 'constant'].map((op) => `case${op[0].toUpperCase()}${op.slice(1)}`),
  ...['crlf', 'lf', 'cr'].map((e) => `eol${e[0].toUpperCase()}${e.slice(1)}`),
  ...[2, 3, 4, 8].map((n) => `tabSize${n}`),
  ...PALETTE_IDS.map(syntaxPaletteIcon),
];

test('generated commands have an icon each: case styles, line endings, tab sizes, syntax colour schemes', () => {
  for (const name of generated) assert.ok(hasIcon(name), name);
  assert.equal(new Set(generated.map(body)).size, generated.length);
  assert.match(app, /icon: `case\$\{op\[0\]\.toUpperCase\(\)\}/);
  assert.match(app, /icon: syntaxPaletteIcon\(p\)/);
});

test('menus and submenus have icons of their own', () => {
  const menus = [.../const MENU_ICONS = \{([^}]+)\}/.exec(app)[1].matchAll(/(\w+): '(\w+)'/g)].map((m) => [m[1], m[2]]);
  assert.equal(new Set(menus.map(([, name]) => name)).size, menus.length, 'menu headings');
  const block = app.slice(app.indexOf('const SUBMENUS = {'), app.indexOf('const sub = (key)'));
  const subs = [...block.matchAll(/^\s+(\w+): \{ icon: '(\w+)'/gm)].map((m) => [m[1], m[2]]);
  assert.ok(subs.length >= 25, `found ${subs.length} submenus`);
  // The full language list is the language submenu again; the project submenu is the Project menu.
  const same = { languagesAll: 'languages', projectMenu: 'menu:project' };
  const owner = new Map(menus.map(([id, name]) => [name, `menu:${id}`]));
  for (const [id, name] of subs) {
    if (owner.has(name)) assert.equal(owner.get(name), same[id], `submenu ${id} shows the icon of ${owner.get(name)} (${name})`);
    else owner.set(name, id);
  }
  // A submenu that is one item's commands (Bookmarks, Encode, Comment, Export) may show that item's icon.
  const commands = app.slice(app.indexOf('const commands = {'), app.indexOf('function commandEnabled'));
  const commandIcons = new Map([...commands.matchAll(/^\s+(\w+): \{ icon: '(\w+)'/gm)].map((m) => [m[2], m[1]]));
  const itemGroup = new Set(['bookmarksMenu', 'encode', 'comment', 'exportAs']);
  const clash = subs.filter(([id, name]) => commandIcons.has(name) && !itemGroup.has(id)).map(([id, name]) => `${id} → ${commandIcons.get(name)} (${name})`);
  assert.deepEqual(clash, []);
});

test('no two icons in use draw the same picture', async () => {
  const src = [];
  const walk = (dir) => { for (const n of fs.readdirSync(dir)) { const p = path.join(dir, n); if (fs.statSync(p).isDirectory()) walk(p); else if (n.endsWith('.js') && !/^icons|icon-tones/.test(n)) src.push(fs.readFileSync(p, 'utf8')); } };
  walk(path.join(root, 'src'));
  const text = src.join('\n');
  // Icons the code draws: the names paired with an item, icon('x') calls, data-icon="x" and the icon tables.
  const named = new Set([...(await iconUses()).filter((u) => u.key).map((u) => u.icon), ...[...text.matchAll(/icon\('(\w+)'|data-icon="(\w+)"|\b(?:icon|glyph|okIcon):\s*'(\w+)'/g)].map((m) => m[1] ?? m[2] ?? m[3])]);
  const used = ICON_NAMES.filter((n) => named.has(n)).concat(generated);
  const byPicture = new Map();
  for (const name of new Set(used)) { const b = body(name); byPicture.set(b, [...(byPicture.get(b) ?? []), name]); }
  assert.deepEqual([...byPicture.values()].filter((names) => names.length > 1), []);
});
