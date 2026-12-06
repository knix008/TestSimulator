// The property editor names every property group and every enum choice in Korean and English
// (src/i18n/prop-words.js): no raw ids such as "TwoDistances" or "H_Axis" reach the panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../src/wb/index.js';
import { TYPES, VIEW_PROPS } from '../../src/core/types.js';
import { groupName, optionName, humanize, isKeptAsIs, PROP_WORDS } from '../../src/i18n/prop-words.js';
import { objectForm } from '../../src/ui/task.js';

const ALL_PROPS = [...[...TYPES].flatMap(([id, t]) => (t.props ?? []).map((p) => [id, p])), ...(VIEW_PROPS ?? []).map((p) => ['view', p])];

/** Choices whose Korean name is intentionally the id itself (besides the thread-size rule M<number>). */
const SAME_ALLOWED = new Set(['X', 'Y', 'Z', 'XY', 'XZ', 'YZ', 'I', 'H', 'C', 'L', 'T', 'A0', 'A1', 'A2', 'A3', 'A4',
  'C0', 'G1', 'G2', 'mm', 'cm', 'm', 'in', 'ft', 'IFC2X3', 'IFC4', 'CSG', 'IFC']);
const allowedSame = (v) => SAME_ALLOWED.has(v) || /^M\d+(\.\d+)?$/.test(v);

/** Every static enum choice that has no optionLabels of its own: [value, where]. */
function unlabelledChoices() {
  const out = new Map();
  for (const [id, p] of ALL_PROPS) {
    if (p.kind !== 'enum' || !Array.isArray(p.options)) continue;
    for (const o of p.options) if (!p.optionLabels?.[o]) out.set(String(o), `${id}.${p.key}`);
  }
  return out;
}

test('every property group has a Korean name', () => {
  const groups = new Set(ALL_PROPS.map(([, p]) => p.group));
  assert.ok(groups.size > 150, `only ${groups.size} groups found`);
  const missing = [...groups].filter((g) => groupName(g, 'ko') === g && !allowedSame(g));
  assert.deepEqual(missing, [], `groups without a Korean name: ${missing.join(', ')}`);
  for (const g of groups) assert.equal(groupName(g, 'en'), g);
});

test('every enum choice has a Korean name (or is intentionally kept as is)', () => {
  const choices = unlabelledChoices();
  assert.ok(choices.size > 200, `only ${choices.size} choices found`);
  const missing = [...choices].filter(([v]) => optionName(v, 'ko') === v && !allowedSame(v)).map(([v, w]) => `${v} (${w})`);
  assert.deepEqual(missing, [], `choices without a Korean name: ${missing.join(', ')}`);
  for (const [v] of choices) if (allowedSame(v)) assert.ok(isKeptAsIs(v) || Object.hasOwn(PROP_WORDS.OPTION_KO, v), `${v} is neither listed nor kept by rule`);
});

test('enum choices with their own optionLabels have both languages', () => {
  for (const [id, p] of ALL_PROPS) {
    if (p.kind !== 'enum' || !p.optionLabels || !Array.isArray(p.options)) continue;
    for (const o of p.options) {
      const l = p.optionLabels[o];
      if (!l) continue;
      assert.ok(l.ko && l.en, `${id}.${p.key}: ${o} lacks a Korean or English label`);
    }
  }
});

test('English choice names have no underscores or camel humps', () => {
  for (const [v, where] of unlabelledChoices()) {
    const en = optionName(v, 'en');
    if (isKeptAsIs(v)) { assert.equal(en, v); continue; }
    assert.ok(!en.includes('_'), `${v} (${where}) → "${en}" has an underscore`);
    assert.ok(!/[a-z][A-Z]/.test(en), `${v} (${where}) → "${en}" has a camel hump`);
    assert.match(en, /^[A-Za-z0-9]/, `${v} → "${en}"`);
  }
});

test('humanize turns ids into words', () => {
  assert.equal(humanize('TwoDistances'), 'Two distances');
  assert.equal(humanize('H_Axis'), 'H axis');
  assert.equal(humanize('ObjectXY'), 'Object XY');
  assert.equal(humanize('UpToFirst'), 'Up to first');
  assert.equal(humanize('Top-Left'), 'Top left');
  assert.equal(humanize('XY'), 'XY');
  assert.equal(humanize('M1.6'), 'M1.6');
  assert.equal(humanize('mm'), 'mm');
  assert.equal(optionName('TwoDistances', 'ko'), '두 거리');
  assert.equal(optionName('H_Axis', 'ko'), '가로 축');
  assert.equal(groupName('Linear pattern', 'ko'), '선형 패턴');
});

test('object task forms name their enum choices', () => {
  const form = objectForm({ type: 'pd.chamfer', label: 'Chamfer', props: {} }, { L: 'ko' });
  const f = form.fields.find((x) => x.key === 'ChamferType');
  if (!f) return; // the chamfer has no task-marked type field
  const two = f.options.find((o) => o.value === 'TwoDistances');
  assert.equal(two.ko, '두 거리');
  assert.equal(two.en, 'Two distances');
});
