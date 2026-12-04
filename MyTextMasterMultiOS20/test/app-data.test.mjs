// Data the app ships: dictionaries, icons, templates, samples, start board layout, help documents.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ko from '../src/i18n/ko.js';
import en from '../src/i18n/en.js';
import { ICON_NAMES } from '../src/icons.js';
import { EDITOR_ICONS } from '../src/icons-editor.js';
import { TEMPLATES, templateText } from '../src/domain/templates.js';
import { SAMPLES, SAMPLE_GROUPS } from '../src/domain/samples.js';
import { kindOf } from '../src/domain/doctypes.js';
import { autoArrange, cardsOf, overlaps, place, layoutValue, COLS, FIXED_CARDS } from '../src/ui/startlayout.js';
import { START_CARD_SPAN as APP_START_CARD_SPAN } from '../src/ui/startboard.js';
import { ANIMATIONS } from '../src/domain/settings.js';
import { DARK_THEMES, LIGHT_THEMES, luminance } from '../src/themes.js';
import { spawnSync } from 'node:child_process';

const START_CARD_SPAN = { hero: 3, actions: 2, recent: 1, templates: 3, samples: 3, background: 3 };
const root = new URL('..', import.meta.url);
const source = (dir) => fs.readdirSync(new URL(dir, root), { recursive: true }).filter((f) => /\.js$/.test(f)).map((f) => fs.readFileSync(new URL(`${dir}/${f.replace(/\\/g, '/')}`, root), 'utf8')).join('\n');

test('Korean and English have the same keys and no empty text', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort());
  for (const [key, value] of [...Object.entries(ko), ...Object.entries(en)]) assert.ok(String(value).trim(), key);
});

test('every literal translation key used in the source exists', () => {
  const code = source('src');
  const keys = new Set([...code.matchAll(/\bt\(\s*'([a-zA-Z][\w.]*)'/g)].map((m) => m[1]));
  const labels = [...code.matchAll(/label: '([a-z]+\.[\w.]+)'/g)].map((m) => m[1]);
  assert.ok(keys.size > 100);
  for (const key of [...keys, ...labels]) assert.ok(key in ko, `missing key ${key}`);
});

test('every icon used by name exists, and editor icons are new names', () => {
  const code = source('src');
  const used = new Set([...code.matchAll(/\bicon\(\s*'([a-zA-Z0-9]+)'/g), ...code.matchAll(/\bicon: '([a-zA-Z0-9]+)'/g)].map((m) => m[1]));
  assert.ok(used.size > 50);
  for (const name of used) assert.ok(ICON_NAMES.includes(name), `missing icon ${name}`);
  assert.ok(Object.keys(EDITOR_ICONS).length > 40);
});

test('templates: three kinds, both languages, no {date} left', () => {
  for (const template of TEMPLATES) {
    assert.ok(['markdown', 'html', 'text'].includes(template.kind), template.id);
    assert.equal(template.ko.length, 2);
    assert.equal(template.en.length, 2);
    for (const language of ['ko', 'en']) assert.doesNotMatch(templateText(template, language), /\{date\}/);
  }
  assert.equal(new Set(TEMPLATES.map((t) => t.id)).size, TEMPLATES.length);
});

test('samples: each group has some, file names give the right kind', () => {
  for (const group of SAMPLE_GROUPS) assert.ok(SAMPLES.some((s) => s.group === group.id), group.id);
  for (const sample of SAMPLES) {
    assert.equal(kindOf(sample.file), sample.group, sample.file);
    assert.ok(sample.text.length > 100, sample.id);
  }
});

test('samples/ folder matches the sample list (npm run samples)', () => {
  for (const sample of SAMPLES) {
    const file = new URL(`samples/${sample.file}`, root);
    assert.ok(fs.existsSync(file), `samples/${sample.file} is missing — run npm run samples`);
    assert.equal(fs.readFileSync(file, 'utf8'), sample.text, `samples/${sample.file} is out of date — run npm run samples`);
  }
});

test('start board: default arrangement and moves never overlap cards', () => {
  const ids = Object.keys(START_CARD_SPAN);
  const check = (cards) => {
    const list = Object.values(cards);
    for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) assert.ok(!overlaps(list[i], list[j]));
  };
  const arranged = autoArrange(ids, START_CARD_SPAN, { hero: 6, actions: 10, recent: 8 });
  check(arranged);
  check(place(arranged, 'recent', { col: 0, row: 0 }));
  check(place(arranged, 'samples', { w: 1, h: 30, fit: false }));
  check(cardsOf(layoutValue(arranged), ids, START_CARD_SPAN));
});

test("the user's guide exists in both languages under doc/ (the tutorial was dropped)", () => {
  for (const name of ['UsersGuide.md', 'UsersGuide.en.md']) {
    const text = fs.readFileSync(new URL(`doc/${name}`, root), 'utf8');
    assert.match(text, /^# /, name);
    assert.ok(text.length > 2000, `${name} is too short`);
  }
});

test('start board: the program name card is fixed — top, full width, never moved, resized or pushed', () => {
  const ids = Object.keys(START_CARD_SPAN);
  const measured = { hero: 6, actions: 10, recent: 8 };
  const heroAt = (cards) => { const h = cards.hero; return h.col === 0 && h.row === 0 && h.w === COLS; };
  assert.ok(FIXED_CARDS.has('hero'));
  assert.deepEqual(Object.keys(APP_START_CARD_SPAN).sort(), [...ids].sort(), 'the app has no theme card any more');
  const arranged = autoArrange(ids, START_CARD_SPAN, measured);
  assert.ok(heroAt(arranged));
  // Moving or resizing the hero itself does nothing.
  assert.deepEqual(place(arranged, 'hero', { col: 1, row: 9, w: 1, h: 30, fit: false }), arranged);
  // A card dropped on top of the hero goes below it; the hero stays where it is.
  for (const id of ['actions', 'recent', 'background']) {
    const moved = place(arranged, id, { col: 0, row: 0 });
    assert.ok(heroAt(moved), `${id} moved the hero`);
    assert.ok(moved[id].row >= moved.hero.h, `${id} sits on the hero`);
  }
  // A saved layout that put the hero elsewhere is corrected.
  const saved = layoutValue({ ...arranged, hero: { col: 1, row: 20, w: 1, h: 6, fit: true } });
  assert.ok(heroAt(cardsOf(saved, ids, START_CARD_SPAN, measured)));
});

test('start page backgrounds fill whole rows of eight (24), each with a name and an icon', () => {
  assert.equal(ANIMATIONS.length, 24);
  assert.equal(ANIMATIONS.length % 8, 0);
  assert.equal(new Set(ANIMATIONS).size, ANIMATIONS.length);
  assert.ok(!ANIMATIONS.includes('sunrays'), 'sun rays were replaced');
  for (const kind of ['fireworks', 'petals', 'clouds', 'lanterns']) assert.ok(ANIMATIONS.includes(kind), kind);
  const code = fs.readFileSync(new URL('src/ui/background.js', root), 'utf8');
  for (const kind of ANIMATIONS) {
    assert.ok(`animation.${kind}` in ko && `animation.${kind}` in en, `name of ${kind}`);
    assert.ok(ICON_NAMES.includes(`anim${kind[0].toUpperCase()}${kind.slice(1)}`), `icon of ${kind}`);
    assert.ok(code.includes(`  ${kind}(c, w, h, time, colors) {`), `drawing of ${kind}`);
  }
});

test('dark themes: the editing area is the panel colour, not a lighter tinted block', () => {
  for (const theme of DARK_THEMES) assert.equal(theme.colors.chart, theme.colors.surface, theme.id);
  // Light themes keep a near-white page.
  for (const theme of LIGHT_THEMES) assert.ok(luminance(theme.colors.chart) > 0.85, theme.id);
});

test('panel collapse / expand and the user dictionary have icons of their own', () => {
  for (const name of ['panelArrowCollapseLeft', 'panelArrowExpandLeft', 'panelArrowCollapseRight', 'panelArrowExpandRight', 'panelArrowCollapseDown', 'dictionaryAdd', 'dictionaryRemove']) assert.ok(ICON_NAMES.includes(name), name);
  for (const key of ['dictionary.userWords', 'dictionary.noMatch', 'dictionary.manageTip', 'spell.inDictionary', 'spell.removeFromDictionary', 'notice.dictionaryRemoved']) assert.ok(key in ko && key in en, key);
});

test('npm run clean / clean:all exist and --dry-run deletes nothing', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
  assert.equal(pkg.scripts.clean, 'node scripts/clean.mjs');
  assert.equal(pkg.scripts['clean:all'], 'node scripts/clean.mjs --all');
  const cwd = new URL('.', root);
  const before = ['dist', 'node_modules'].map((d) => fs.existsSync(new URL(d, root)));
  const run = spawnSync(process.execPath, ['scripts/clean.mjs', '--all', '--dry-run'], { cwd, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /\] removed /);
  if (before[1]) assert.match(run.stdout, /would remove node_modules/);
  assert.deepEqual(['dist', 'node_modules'].map((d) => fs.existsSync(new URL(d, root))), before);
});

test('start page speed and card opacity run 0–100; 100 is the old 200 % (twice normal) and old saved speeds are halved once', async () => {
  const { normalizeSettings, DEFAULTS } = await import('../src/domain/settings.js');
  const { speedOf } = await import('../src/ui/background.js');
  assert.equal(DEFAULTS.animationSpeed, 50);
  assert.equal(speedOf(100), 2);
  assert.equal(speedOf(50), 1);
  assert.equal(speedOf(0), 0);
  // Saved before the change (no scale mark): 200 % → 100, 100 % → 50, 300 % → 100 (the top).
  assert.equal(normalizeSettings({ animationSpeed: 200 }).animationSpeed, 100);
  assert.equal(normalizeSettings({ animationSpeed: 100 }).animationSpeed, 50);
  assert.equal(normalizeSettings({ animationSpeed: 300 }).animationSpeed, 100);
  // Saved on the new scale: kept; stored again it stays the same.
  const once = normalizeSettings({ animationSpeed: 40, animationSpeedScale: 2 });
  assert.equal(once.animationSpeed, 40);
  assert.equal(normalizeSettings(once).animationSpeed, 40);
  assert.equal(normalizeSettings({ startCardOpacity: 0 }).startCardOpacity, 0);
  assert.equal(normalizeSettings({ startCardOpacity: 150 }).startCardOpacity, 100);
});

test("the user's guide has pictures: every one exists, both languages show the same ones, every chapter about the screen has one", () => {
  const pictures = {};
  for (const [lang, name] of [['ko', 'UsersGuide.md'], ['en', 'UsersGuide.en.md']]) {
    // Examples in code spans (`![alt](images/chart.png)`) are not pictures of the guide.
    const text = fs.readFileSync(new URL(`doc/${name}`, root), 'utf8').replace(/``[^`]*``|`[^`\n]*`/g, '');
    const refs = [...text.matchAll(/!\[[^\]]*\]\((images\/[^)]+)\)/g)].map((m) => m[1]);
    assert.ok(refs.length >= 25, `${name}: only ${refs.length} pictures`);
    for (const ref of refs) {
      assert.ok(ref.startsWith(`images/${lang}/`), `${name} uses another language's picture: ${ref}`);
      assert.ok(fs.existsSync(new URL(`doc/${ref}`, root)), `${name}: ${ref} is missing — run npm run doc:images`);
      assert.ok(fs.statSync(new URL(`doc/${ref}`, root)).size > 5000, `${ref} is too small to be a screen`);
    }
    // Chapters 2–18 are about the screen: each has at least one picture. (1 install, 19 troubleshooting, 20 about have none.)
    const chapters = text.split(/\n(?=## )/).slice(1);
    for (const chapter of chapters) {
      const number = Number(/^## (\d+)\./.exec(chapter)?.[1]);
      if (number >= 2 && number <= 18) assert.match(chapter, /!\[[^\]]*\]\(images\//, `${name} chapter ${number} has no picture`);
    }
    // No picture file is left unused.
    const files = fs.readdirSync(new URL(`doc/images/${lang}/`, root)).filter((f) => f.endsWith('.webp'));
    for (const file of files) assert.ok(refs.includes(`images/${lang}/${file}`), `doc/images/${lang}/${file} is not used in ${name}`);
    pictures[lang] = refs.map((ref) => ref.split('/').pop());
  }
  assert.deepEqual(pictures.ko, pictures.en, 'the Korean and English guides show different pictures');
});

test('new document kind: plain text by default; the old stored default (markdown) moves to text once, a later choice stays', async () => {
  const { normalizeSettings } = await import('../src/domain/settings.js');
  assert.equal(normalizeSettings({}).defaultKind, 'text');
  assert.equal(normalizeSettings({ defaultKind: 'markdown' }).defaultKind, 'text', 'settings saved by 1.0.0 keep Markdown');
  assert.equal(normalizeSettings({ defaultKind: 'html' }).defaultKind, 'html', 'an old HTML choice was lost');
  const chosen = normalizeSettings({ ...normalizeSettings({}), defaultKind: 'markdown' });
  assert.equal(normalizeSettings(chosen).defaultKind, 'markdown', 'Markdown chosen after 1.0.2 was reset');
});
