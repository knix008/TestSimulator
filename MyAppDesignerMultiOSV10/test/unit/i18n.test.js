// Every text key the UI uses exists in Korean and English with the same {placeholders}, and every
// key of the dictionaries is used. Keys built at run time (`tool.${id}`, `blend.${mode}`, tutorial
// steps …) are expanded from the very lists they come from.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ko from '../../src/i18n/ko.js';
import en from '../../src/i18n/en.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = path.join(root, 'src');

/** [relative path, text] of every .js and .html file of src/ (dictionaries and vendored code left out). */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      if (fs.statSync(file).isDirectory()) { if (!['vendor', 'i18n'].includes(name)) walk(file); } else if (/\.(js|html)$/.test(name)) out.push([path.relative(src, file), fs.readFileSync(file, 'utf8')]);
    }
  };
  walk(src);
  return out;
}

/** Paths into layer data that look like keys ('constraints.h', 'fills.0' …). */
const DATA_PATHS = /^(constraints|effects|layoutGrids|exports|interactions|fills|strokes|cornerRadii|overflowDirection|layoutMode)\./;
const FILE_NAMES = /\.(js|css|html|json|png|svg|md|fig|mjs|rs|ico|jpg|webp|pdf|txt|zip|xml|mapd|mapdt)$/i;

/** Every key the program can ask for: quoted keys of a known namespace, and the generated ones. */
async function usedKeys() {
  const keys = new Map();
  const add = (key, where) => { if (!keys.has(key)) keys.set(key, where); };
  const texts = sources();
  const prefixes = new Set(Object.keys(en).map((k) => k.split('.')[0]));
  for (const [, text] of texts) for (const m of text.matchAll(/\bt\(\s*['"`]([a-zA-Z]+)\./g)) prefixes.add(m[1]);
  for (const [rel, text] of texts) {
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/['"]([a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z0-9_-]+)+)['"]/g)) {
        const key = m[1];
        if (!prefixes.has(key.split('.')[0]) || DATA_PATHS.test(key) || FILE_NAMES.test(key)) continue;
        add(key, `${rel}:${i + 1}`);
      }
    });
  }
  const each = (prefix, list, suffix = '') => list.forEach((v) => add(`${prefix}${v}${suffix}`, 'generated'));
  const cmds = await import('../../src/commands.js');
  each('menu.', Object.keys(cmds.MENUS));
  each('submenu.', Object.keys(cmds.SUBMENUS));
  each('toolGroup.', Object.keys(cmds.TOOL_GROUPS));
  for (const c of Object.values(cmds.commands)) if (c.label) add(c.label, 'commands');
  for (const k of Object.keys(en)) if (k.startsWith('tip.') && cmds.commands[k.slice(4)]) add(k, 'tip');
  const { TOOLS } = await import('../../src/editor/canvas.js');
  each('tool.', Object.keys(TOOLS));
  const settings = await import('../../src/domain/settings.js');
  each('animation.', settings.ANIMATIONS);
  each('bgKind.', settings.BACKGROUND_KINDS);
  each('settings.fit.', settings.BACKGROUND_FITS);
  each('settings.weight.', settings.FONT_WEIGHTS);
  each('settings.', settings.FONT_STYLES);
  each('panel.', [...settings.LEFT_TABS, ...settings.RIGHT_TABS]);
  each('panel.short.', settings.RIGHT_TABS);
  each('code.', settings.CODE_LANGUAGE_IDS);
  const transition = await import('../../src/ui/transition.js');
  each('fx.kind.', transition.TRANSITION_KINDS);
  each('fx.tip.', transition.TRANSITION_KINDS);
  each('fx.ease.', transition.TRANSITION_EASES);
  each('fx.depth.', transition.TRANSITION_DEPTHS);
  each('fx.speed.', transition.SCREEN_SPEEDS.map(([id]) => id));
  const { POPUPS } = await import('../../src/platform/popups.js');
  each('fx.popup.', [...Object.keys(POPUPS), 'player']); // the player window has a popup effect too
  const themes = await import('../../src/themes.js');
  each('colorKey.', themes.CUSTOM_KEYS);
  const proto = await import('../../src/design/prototype.js');
  each('trigger.', proto.TRIGGERS);
  each('action.proto.', proto.ACTIONS);
  each('transition.', proto.TRANSITIONS);
  each('direction.', proto.DIRECTIONS);
  each('easing.', proto.EASINGS);
  each('overlay.', proto.OVERLAY_POSITIONS);
  each('presetGroup.', proto.FRAME_PRESETS.map((g) => g.group));
  const model = await import('../../src/design/model.js');
  each('blend.', ['passThrough', ...model.BLEND_MODES]);
  each('constraint.h.', model.CONSTRAINTS_H);
  each('constraint.v.', model.CONSTRAINTS_V);
  each('op.boolean.', model.BOOLEAN_OPS);
  const paint = await import('../../src/design/paint.js');
  each('paint.scale.', paint.SCALE_MODES);
  each('paint.filter.', paint.IMAGE_FILTERS);
  each('paint.', ['solid', 'linear', 'radial', 'angular', 'diamond', 'image', 'video']);
  const styles = await import('../../src/design/styles.js');
  each('styles.', styles.STYLE_TYPES);
  const variables = await import('../../src/design/variables.js');
  each('variables.type.', variables.VARIABLE_TYPES);
  each('textCase.', ['original', 'upper', 'lower', 'title', 'smallCaps']);
  each('stats.', ['pages', 'layers', 'components', 'instances', 'styles', 'variables', 'images', 'comments']);
  each('find.', ['inNames', 'inText', 'matchCase', 'allPages']);
  each('image.area.', ['content', 'page', 'selection']);
  const print = await import('../../src/print/render.js');
  each('print.range.', print.RANGES);
  each('print.margin.', Object.keys(print.MARGINS));
  each('print.fit.', print.FITS);
  const tutorial = await import('../../src/ui/tutorial.js');
  each('tutorial.chapter.', tutorial.CHAPTERS);
  for (const s of tutorial.STEPS) { add(`tutorial.${s.id}.title`, 'tutorial'); add(`tutorial.${s.id}.text`, 'tutorial'); }
  return keys;
}

const placeholders = (value) => [...String(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('Korean and English have exactly the same keys', () => {
  assert.deepEqual(Object.keys(ko).filter((key) => !(key in en)), [], 'keys missing in English');
  assert.deepEqual(Object.keys(en).filter((key) => !(key in ko)), [], 'keys missing in Korean');
});

test('every key the program uses exists in both languages', async () => {
  const keys = await usedKeys();
  const missing = [...keys].filter(([key]) => !(key in ko) || !(key in en)).map(([key, where]) => `${key} (${where})`);
  assert.deepEqual(missing.sort(), []);
});

test('every key of the dictionaries is used', async () => {
  const keys = await usedKeys();
  assert.deepEqual(Object.keys(en).filter((key) => !keys.has(key)), []);
});

test('placeholders match between the languages and texts are not empty', () => {
  for (const key of Object.keys(ko)) {
    assert.deepEqual(placeholders(ko[key]), placeholders(en[key]), `{placeholders} of ${key}`);
    assert.ok(String(ko[key]).trim() && String(en[key]).trim(), `${key} has text`);
  }
});

test('Korean texts are Korean and English texts are English', () => {
  const hangul = /[가-힣]/;
  let koreanCount = 0;
  for (const key of Object.keys(ko)) {
    if (hangul.test(ko[key])) koreanCount += 1;
    // The language list names Korean in Korean, and the font sample shows Hangul letters.
    if (hangul.test(en[key])) assert.ok(/한국어|가나다/.test(en[key]), `English text of ${key} contains Hangul: ${en[key]}`);
  }
  assert.ok(koreanCount > Object.keys(ko).length * 0.75, `most Korean texts are in Hangul (${koreanCount} of ${Object.keys(ko).length})`);
});

test('the dictionaries are sorted, so a new key has one place', () => {
  for (const [name, dict] of [['ko', ko], ['en', en]]) {
    const keys = Object.keys(dict);
    assert.deepEqual(keys, [...keys].sort((a, b) => a.localeCompare(b, 'en')), `${name}.js is in key order`);
  }
});

test('every tutorial step has a title and a text in both languages', async () => {
  const { STEPS } = await import('../../src/ui/tutorial.js');
  assert.ok(STEPS.length >= 30, `the tutorial covers the features (${STEPS.length} steps)`);
  for (const { id } of STEPS) {
    assert.ok(ko[`tutorial.${id}.title`] && en[`tutorial.${id}.title`], `title of ${id}`);
    assert.ok(ko[`tutorial.${id}.text`].length > 30, `ko text of ${id}`);
    assert.ok(en[`tutorial.${id}.text`].length > 30, `en text of ${id}`);
  }
});
