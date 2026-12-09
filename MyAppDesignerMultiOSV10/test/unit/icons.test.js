// Icons: every command has its own picture (only the file-format pictures are shared by Import,
// Export and Copy as), every icon anything uses exists (commands, menus, tools, layer kinds,
// templates, samples, lists), the menu headings have distinct icons and no list falls back to a dot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { animationIcon, ICON_NAMES, icon } from '../../src/icons.js';
import { ICON_TONES, toneOf } from '../../src/icon-tones.js';
import { TEMPLATES } from '../../src/domain/templates.js';
import { SAMPLE_GROUPS, SAMPLE_PROJECTS } from '../../src/domain/samples.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = (file) => fs.readFileSync(path.join(root, 'src', ...file.split('/')), 'utf8');
const commandsJs = source('commands.js');

/** The commands table of commands.js: id → icon (the submenu table and generated tool commands left out). */
function commandIcons() {
  const block = commandsJs.slice(commandsJs.indexOf('export const commands = {'), commandsJs.indexOf('export const SUBMENUS'));
  const out = new Map();
  for (const match of block.matchAll(/^\s+'?([\w:]+)'?: \{ icon: '(\w+)'/gm)) out.set(match[1], match[2]);
  return out;
}

/** Every .js file of src/. */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (fs.statSync(file).isDirectory()) walk(file);
      else if (name.endsWith('.js')) out.push([path.relative(root, file), fs.readFileSync(file, 'utf8')]);
    }
  };
  walk(path.join(root, 'src'));
  return out;
}

test('the command table is complete', () => {
  const icons = commandIcons();
  assert.ok(icons.size >= 140, `found ${icons.size} commands`);
});

test('no two commands share an icon (file formats and drop-down openers aside)', () => {
  // The same file format is imported, exported and copied: its picture is the format's.
  const formats = new Set(['svgFile', 'codeCss', 'exportImage']);
  const byIcon = new Map();
  for (const [id, name] of commandIcons()) {
    if (formats.has(name) || name === 'chevronDown' || /Menu$/.test(id)) continue;
    if (!byIcon.has(name)) byIcon.set(name, []);
    byIcon.get(name).push(id);
  }
  const shared = [...byIcon].filter(([, ids]) => ids.length > 1).map(([name, ids]) => `${name}: ${ids.join(', ')}`);
  assert.deepEqual(shared, []);
});

test('every icon a command, menu, tool, template, sample or the code uses exists', async () => {
  const missing = [...commandIcons()].filter(([, name]) => !ICON_NAMES.includes(name)).map(([id, name]) => `${id} → ${name}`);
  assert.deepEqual(missing, []);
  for (const [id, , glyph] of TEMPLATES) assert.ok(ICON_NAMES.includes(glyph), `template ${id} → ${glyph}`);
  for (const s of [...SAMPLE_PROJECTS, ...SAMPLE_GROUPS]) assert.ok(ICON_NAMES.includes(s.icon), `sample ${s.id} → ${s.icon}`);
  const used = new Map();
  for (const [file, text] of sources()) {
    for (const pattern of [/icon\('(\w+)'/g, /icon: '(\w+)'/g, /data-icon="(\w+)"/g, /\bglyph: '(\w+)'/g]) {
      for (const match of text.matchAll(pattern)) if (!used.has(match[1])) used.set(match[1], file);
    }
  }
  const unknown = [...used].filter(([name]) => !ICON_NAMES.includes(name)).map(([name, file]) => `${name} (${file})`);
  assert.deepEqual(unknown, []);
});

test('every tool and layer kind has an icon', async () => {
  const { TOOLS } = await import('../../src/editor/canvas.js');
  const { LAYER_ICONS } = await import('../../src/editor/panels.js');
  const { TYPES } = await import('../../src/design/model.js');
  for (const [id, tool] of Object.entries(TOOLS)) assert.ok(ICON_NAMES.includes(tool.icon), `tool ${id} → ${tool.icon}`);
  for (const type of TYPES) assert.ok(ICON_NAMES.includes(LAYER_ICONS[type]), `layer ${type} → ${LAYER_ICONS[type]}`);
});

test('menu headings have their own icons', () => {
  const menus = /export const MENU_ICONS = \{([^}]+)\}/.exec(commandsJs)[1];
  const icons = [...menus.matchAll(/(\w+): '(\w+)'/g)].map((m) => m[2]);
  assert.equal(new Set(icons).size, icons.length);
  assert.equal(icons.length, 7);
  for (const name of icons) assert.ok(ICON_NAMES.includes(name), name);
});

test('the toolbar shows only commands, each once', () => {
  const toolbar = /export const TOOLBAR = (\[[\s\S]*?\]);/.exec(commandsJs)[1];
  // Split buttons, tool groups and the zoom stepper are drawn by app.js around commands.
  const ids = [...toolbar.matchAll(/'([\w:]+)'/g)].map((m) => m[1]).filter((id) => id !== 'zoom' && !/Split$/.test(id) && !id.startsWith('group:') && !id.startsWith('tool:'));
  const commands = commandIcons();
  for (const id of ids) assert.ok(commands.has(id), `toolbar button ${id} is a command`);
  const all = [...toolbar.matchAll(/'([\w:]+)'/g)].map((m) => m[1]);
  assert.equal(new Set(all).size, all.length);
});

test('a common list value always has an icon of its own (no dot in a drop-down)', () => {
  const dropdown = source('ui/dropdown.js');
  const table = /const VALUE_ICONS = \{([\s\S]*?)\};/.exec(dropdown)[1];
  const names = [...table.matchAll(/:\s*'(\w+)'/g)].map((m) => m[1]);
  assert.ok(names.length > 20);
  for (const name of names) assert.ok(ICON_NAMES.includes(name), name);
  // Every list of the design panels names its own icon (the select helper's default), so none falls back to the dot.
  const panels = source('editor/panels.js');
  assert.match(panels, /const select = \(path, value, options, \{ title = '', cls = '', icon: listIcon = 'list' \} = \{\}\)/);
  assert.match(panels, /data-icon="\$\{h\(listIcon\)\}"/);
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
  const css = source('styles.css');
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
  const css = source('styles.css');
  assert.match(css, /\.button\.primary \.icon\[data-tone\][^{]*\{ color: inherit !important; \}/);
  assert.match(css, /\.result-row\.error \.icon\[data-tone\] \{ color: var\(--danger\) !important; \}/);
});
