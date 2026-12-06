// Icons: every command has its own picture (no two commands share one), every icon a command, workbench,
// toolbar flyout, object type, sample or the code names exists, and the colours follow the meaning.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { animationIcon, ICON_NAMES, icon, hasIcon } from '../../src/icons.js';
import { ICON_TONES, toneOf } from '../../src/icon-tones.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { TYPES } from '../../src/core/types.js';
import { SAMPLES, SAMPLE_GROUPS } from '../../src/samples/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('every command has an icon that exists', () => {
  assert.ok(COMMANDS.size >= 300, `found ${COMMANDS.size} commands`);
  const missing = [...COMMANDS].filter(([, c]) => !c.icon || !hasIcon(c.icon)).map(([id, c]) => `${id}:${c.icon}`);
  assert.deepEqual(missing, []);
});

test('no two commands share an icon', () => {
  const byIcon = new Map();
  for (const [id, c] of COMMANDS) (byIcon.get(c.icon) ?? byIcon.set(c.icon, []).get(c.icon)).push(id);
  const shared = [...byIcon].filter(([, ids]) => ids.length > 1).map(([name, ids]) => `${name}: ${ids.join(', ')}`);
  assert.deepEqual(shared, []);
});

test('workbenches, their toolbars, flyouts and menus use icons that exist', () => {
  const missing = [];
  const visit = (items, where) => {
    for (const it of items ?? []) {
      if (typeof it === 'string') { if (it !== '-' && !COMMANDS.has(it)) missing.push(`${where}: unknown command ${it}`); continue; }
      if (it.icon && !hasIcon(it.icon)) missing.push(`${where}: ${it.icon}`);
      if (it.flyout) visit(it.flyout, where);
      if (it.sub) { if (it.sub.icon && !hasIcon(it.sub.icon)) missing.push(`${where}: ${it.sub.icon}`); visit(it.sub.items, where); }
      if (it.items) visit(it.items, where);
    }
  };
  for (const [id, wb] of WORKBENCHES) {
    if (!hasIcon(wb.icon)) missing.push(`${id}: ${wb.icon}`);
    for (const bar of wb.toolbars ?? []) visit(bar.items, `${id}/${bar.id}`);
    for (const menu of wb.menus ?? []) visit(menu.items, `${id}/${menu.id}`);
  }
  assert.deepEqual(missing, []);
  const icons = [...WORKBENCHES.values()].map((w) => w.icon);
  assert.equal(new Set(icons).size, icons.length, 'each workbench its own icon');
});

test('object types and samples have icons that exist', () => {
  const missing = [];
  for (const [id, def] of TYPES) if (def.icon && !hasIcon(def.icon)) missing.push(`type ${id}: ${def.icon}`);
  for (const s of SAMPLES) if (!hasIcon(s.icon)) missing.push(`sample ${s.id}: ${s.icon}`);
  for (const g of SAMPLE_GROUPS) if (!hasIcon(g.icon)) missing.push(`group ${g.id}: ${g.icon}`);
  assert.deepEqual(missing, []);
});

test('every icon the shell code names exists', () => {
  const missing = new Set();
  for (const file of ['app.js', 'ui/tree.js', 'ui/props.js', 'ui/task.js', 'ui/startpage.js', 'ui/tutorial.js', 'popup.js']) {
    const text = fs.readFileSync(path.join(root, 'src', file), 'utf8');
    for (const m of text.matchAll(/\bicon\('([A-Za-z0-9]+)'/g)) if (!hasIcon(m[1])) missing.add(`${file}: ${m[1]}`);
  }
  assert.deepEqual([...missing], []);
});

test('icons are well-formed SVG with a fallback', () => {
  for (const name of ICON_NAMES) {
    const svg = icon(name);
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), name);
    assert.equal((svg.match(/<svg/g) ?? []).length, 1, `${name}: one svg element`);
  }
  assert.ok(icon('no-such-icon').includes('<circle'), 'unknown names show a dot');
});

test('every moving background has its own icon', async () => {
  const { ANIMATIONS } = await import('../../src/domain/settings.js');
  const names = ANIMATIONS.map(animationIcon);
  for (const name of names) assert.ok(ICON_NAMES.includes(name), name);
  const pictures = names.map((name) => icon(name));
  assert.equal(new Set(pictures).size, pictures.length);
});

test('every icon has a colour of its own: a known hue, for light and dark themes', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
  const lightBlock = /:root \{\s*--tone-blue[^}]*\}/.exec(css)?.[0] ?? '';
  const darkBlock = /:root\[data-mode="dark"\] \{[^}]*\}/.exec(css)?.[0] ?? '';
  for (const tone of ICON_TONES) {
    assert.match(lightBlock, new RegExp(`--tone-${tone}: #`), `${tone} on light themes`);
    assert.match(darkBlock, new RegExp(`--tone-${tone}: #`), `${tone} on dark themes`);
    assert.ok(css.includes(`.icon[data-tone="${tone}"]`), `a rule for ${tone}`);
  }
  const used = new Map();
  for (const name of ICON_NAMES) {
    const tone = toneOf(name);
    assert.ok(ICON_TONES.includes(tone), `${name}: ${tone}`);
    assert.equal(toneOf(name), tone, 'always the same');
    used.set(tone, (used.get(tone) ?? 0) + 1);
    const svg = icon(name);
    assert.ok(svg.startsWith('<svg class="icon"'), 'the drop-down lists replace this start');
    assert.ok(svg.includes(`data-tone="${tone}"`) && svg.includes(`data-icon="${name}"`), `${name}: marked`);
    assert.ok(svg.includes('stroke="currentColor"'), 'drawn in its colour');
  }
  assert.equal(used.size, ICON_TONES.length, 'all hues are in use');
  for (const [tone, count] of used) assert.ok(count < ICON_NAMES.length / 3, `${tone} has ${count} of ${ICON_NAMES.length}: not one colour for most icons`);
});

test('colours follow the meaning, and an unknown icon still draws', () => {
  for (const [name, tone] of [['trash', 'red'], ['close', 'red'], ['folderOpen', 'amber'], ['save', 'indigo'], ['fileNew', 'green'], ['gear', 'slate'], ['palette', 'pink'], ['info', 'blue']]) assert.equal(toneOf(name), tone, name);
  assert.ok(icon('no-such-icon').includes('data-icon="dot"'));
});

test('an icon on the accent colour takes the text colour, and error icons stay red', () => {
  const css = fs.readFileSync(path.join(root, 'src', 'styles.css'), 'utf8');
  assert.match(css, /\.button\.primary \.icon\[data-tone\][^{]*\{ color: inherit !important; \}/);
  assert.match(css, /\.result-row\.error \.icon\[data-tone\] \{ color: var\(--danger\) !important; \}/);
});
