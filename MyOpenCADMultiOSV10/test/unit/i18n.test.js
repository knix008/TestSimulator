// Every text key the UI uses exists in Korean and English, with the same {placeholders}; dynamic keys
// (settings choices, backgrounds, print options, tutorial steps …) are expanded from the lists they come from.
// The dictionaries are the merged ones the app uses (i18n/ko.js + i18n/cad-ko.js, and the English pair).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DICTIONARIES } from '../../src/i18n.js';
import { ANIMATIONS, BACKGROUND_FITS, FONT_WEIGHTS, DISPLAY_STYLES, MESH_QUALITIES, ORBIT_MODES, UNIT_SYSTEM_IDS, WORKBENCH_IDS } from '../../src/domain/settings.js';
import { CUSTOM_KEYS } from '../../src/themes.js';
import { FITS, MARGINS } from '../../src/print/render.js';

const { ko, en } = DICTIONARIES;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sources = [];
const walk = (dir) => {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isDirectory()) { if (name !== 'i18n') walk(file); } else if (name.endsWith('.js')) sources.push(file);
  }
};
walk(path.join(root, 'src'));
const text = sources.map((file) => fs.readFileSync(file, 'utf8')).join('\n');

/** Namespaces whose literal keys are checked (the code's own). */
const NAMESPACES = ['about', 'action', 'color', 'common', 'confirm', 'doc', 'drop', 'error', 'menu', 'notice', 'print', 'progress', 'recent', 'settings', 'start', 'status', 'tabs', 'tip', 'tutorial', 'welcome'];

/** Every quoted string in the sources that looks like a key of a known namespace. */
function literalKeys() {
  const keys = new Set();
  for (const match of text.matchAll(/'([a-z][a-zA-Z]*\.[a-zA-Z0-9_.]+)'/g)) {
    const key = match[1];
    if (!NAMESPACES.includes(key.split('.')[0])) continue;
    if (/\.(js|css|png|svg|html|json|mjs|myocad|myocadt|xml|csv|md|ico|pdf|zip|step|stl)$/.test(key)) continue;
    if (/\.$/.test(key)) continue;
    keys.add(key);
  }
  return keys;
}

const tutorialText = fs.readFileSync(path.join(root, 'src', 'ui', 'tutorial.js'), 'utf8');
const STEP_IDS = [...tutorialText.matchAll(/\{ id: '(\w+)', chapter: '(\w+)'/g)].map((m) => m[1]);
const CHAPTERS = JSON.parse(/export const CHAPTERS = (\[[^\]]+\])/.exec(tutorialText)[1].replace(/'/g, '"'));

function dynamicKeys() {
  const keys = [];
  const add = (prefix, list, suffix = '') => list.forEach((item) => keys.push(`${prefix}.${item}${suffix}`));
  add('animation', ANIMATIONS); add('settings.fit', BACKGROUND_FITS); add('settings.weight', FONT_WEIGHTS); add('settings', ['normal', 'italic']);
  add('bgKind', ['animated', 'image', 'none']); add('colorKey', CUSTOM_KEYS);
  add('print.margin', Object.keys(MARGINS)); add('print.fit', FITS);
  add('settings.style', DISPLAY_STYLES); add('settings.quality', MESH_QUALITIES); add('settings.orbit', ORBIT_MODES);
  add('settings.unit', UNIT_SYSTEM_IDS); add('settings.wb', WORKBENCH_IDS);
  add('tutorial', STEP_IDS, '.title'); add('tutorial', STEP_IDS, '.text'); add('tutorial.chapter', CHAPTERS);
  return keys;
}

const placeholders = (value) => [...String(value).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('Korean and English have exactly the same keys', () => {
  const missingEn = Object.keys(ko).filter((key) => !(key in en));
  const missingKo = Object.keys(en).filter((key) => !(key in ko));
  assert.deepEqual(missingEn, [], 'keys missing in English');
  assert.deepEqual(missingKo, [], 'keys missing in Korean');
});

test('every key used in the source exists in both languages', () => {
  const missing = [...literalKeys(), ...dynamicKeys()].filter((key) => !(key in ko) || !(key in en));
  assert.deepEqual([...new Set(missing)].sort(), []);
});

test('placeholders match between the languages and texts are not empty', () => {
  for (const key of Object.keys(ko)) {
    assert.deepEqual(placeholders(ko[key]), placeholders(en[key]), `{placeholders} of ${key}`);
    assert.ok(String(ko[key]).trim() && String(en[key]).trim(), `${key} has text`);
  }
});

test('Korean texts are Korean and English texts are English', () => {
  const hangul = /[가-힣]/;
  const exceptions = new Set(['app.name', 'field.id', 'about.version']);
  let koreanCount = 0;
  for (const key of Object.keys(ko)) {
    if (hangul.test(ko[key])) koreanCount += 1;
    if (exceptions.has(key)) continue;
    if (hangul.test(en[key])) assert.ok(/한국어|가나다|태극/.test(en[key]) || key === 'tip.language', `English text of ${key} contains Hangul: ${en[key]}`);
  }
  assert.ok(koreanCount > Object.keys(ko).length * 0.8, 'most Korean texts are in Hangul');
});

test('every tutorial step has a title and a text in both languages', () => {
  assert.ok(STEP_IDS.length >= 40, `the tutorial covers the features (${STEP_IDS.length} steps)`);
  for (const id of STEP_IDS) {
    assert.ok(ko[`tutorial.${id}.text`].length > 30, `ko text of ${id}`);
    assert.ok(en[`tutorial.${id}.text`].length > 30, `en text of ${id}`);
  }
});
