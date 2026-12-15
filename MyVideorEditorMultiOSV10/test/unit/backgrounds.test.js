// The background library (domain/presets-backgrounds.js): categories, counts, names, ids, generator
// kinds that something draws, and the user's own backgrounds (model, validation, save / delete).
import test from 'node:test';
import assert from 'node:assert/strict';
import { BACKGROUNDS, backgroundById, OVERLAYS } from '../../src/domain/presets.js';
import {
  BACKGROUND_CATEGORIES, CUSTOM_MAX, CUSTOM_TYPES, customBackgroundById, customGenerator, defaultCustomBackground, groupBackgrounds, MOTION_IDS,
  newCustomId, normalizeCustomBackground, normalizeCustomBackgrounds, PATTERN_IDS, removeCustomBackground, saveCustomBackground,
} from '../../src/domain/presets-backgrounds.js';
import { EXTRA_KINDS } from '../../src/render/backgrounds.js';
import { normalizeSettings } from '../../src/domain/settings.js';

const ALL = [...BACKGROUNDS, ...OVERLAYS];
/** The kinds render/graphics.js draws itself (its switch). */
const GRAPHICS_KINDS = ['solid', 'linear', 'radial', 'flow', 'aurora', 'waves', 'bokeh', 'bubbles', 'particles', 'stars', 'snow', 'rain', 'dust', 'stripes', 'grid', 'confetti', 'rays', 'noise', 'vignette', 'letterbox', 'border', 'lightLeak', 'camcorder'];

test('every background category has at least 100 items, a multiple of 6 (no part-filled rows)', () => {
  const groups = groupBackgrounds(BACKGROUNDS, OVERLAYS);
  assert.deepEqual(groups.map((g) => g.id), BACKGROUND_CATEGORIES.map((c) => c.id).filter((id) => id !== 'custom'));
  for (const g of groups) {
    assert.ok(g.items.length >= 100, `${g.id}: ${g.items.length}`);
    assert.equal(g.items.length % 6, 0, `${g.id}: ${g.items.length} is not a multiple of 6`);
  }
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), ALL.length);
});

test('background ids are unique, and the first ones still exist (samples, templates and projects use them)', () => {
  const ids = ALL.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['solid0', 'solid15', 'gradient0', 'gradient11', 'flow', 'aurora', 'bokeh', 'particles', 'stars', 'waves', 'stripes', 'grid', 'confetti', 'rays', 'noise', 'bubbles',
    'vignetteOverlay', 'letterbox', 'lightLeak', 'dust', 'snow', 'rain', 'frameBorder', 'recFrame']) assert.ok(backgroundById(id), id);
  assert.equal(backgroundById('aurora').generator.kind, 'aurora');
  assert.equal(backgroundById('nope'), null);
});

test('every item has a Korean and an English name, and names in a category do not repeat', () => {
  for (const b of ALL) {
    assert.ok(typeof b.ko === 'string' && b.ko.trim(), `ko: ${b.id}`);
    assert.ok(typeof b.en === 'string' && b.en.trim(), `en: ${b.id}`);
    assert.ok(/[가-힣]/.test(b.ko), `Korean name: ${b.id} ${b.ko}`);
  }
  for (const g of groupBackgrounds(BACKGROUNDS, OVERLAYS)) {
    const fresh = g.items.filter((b) => b.cat);
    for (const lang of ['ko', 'en']) assert.equal(new Set(fresh.map((b) => b[lang])).size, fresh.length, `${g.id} ${lang} names repeat`);
  }
});

test('every generator is drawn by something, with #rrggbb colours', () => {
  const known = new Set([...GRAPHICS_KINDS, ...EXTRA_KINDS]);
  for (const b of ALL) {
    assert.ok(known.has(b.generator.kind), `${b.id}: ${b.generator.kind}`);
    assert.ok(b.generator.colors.length >= 1, b.id);
    for (const c of b.generator.colors) assert.match(c, /^#[0-9a-f]{6}$/i, `${b.id}: ${c}`);
    if (b.generator.kind === 'pattern') assert.ok(PATTERN_IDS.includes(b.generator.pattern), b.id);
  }
  for (const kind of MOTION_IDS) assert.ok(known.has(kind), kind);
});

test('a custom background: defaults, validation and repair', () => {
  for (const type of CUSTOM_TYPES) {
    const item = normalizeCustomBackground({ ...defaultCustomBackground(type), id: 'custom-a1' });
    assert.equal(item.type, type);
    assert.ok(item.generator.kind);
  }
  assert.equal(normalizeCustomBackground(null), null);
  assert.equal(normalizeCustomBackground({ id: 'bad id', type: 'solid' }), null, 'id must be custom-…');
  assert.equal(normalizeCustomBackground({ id: 'custom-x', type: 'video' }), null, 'unknown type');
  const fixed = normalizeCustomBackground({ id: 'custom-x', type: 'pattern', name: `  ${'n'.repeat(80)} `, colors: ['#ABCDEF', 'red', 7], angle: 999, scale: 0, speed: -4, pattern: 'nope' });
  assert.equal(fixed.name.length, 40);
  assert.deepEqual(fixed.colors.slice(0, 1), ['#abcdef']);
  assert.equal(fixed.colors.length, 3);
  assert.equal(fixed.angle, 360);
  assert.equal(fixed.scale, 0.4);
  assert.equal(fixed.speed, 0);
  assert.equal(fixed.pattern, 'dots');
  assert.equal(fixed.generator.speed, undefined, 'a still pattern has no speed');
});

test('a custom background\'s generator per type', () => {
  const base = { id: 'custom-g', colors: ['#111111', '#222222', '#333333'], angle: 30, scale: 2, speed: 1.5, pattern: 'hexagons', motion: 'pulse' };
  assert.deepEqual(customGenerator({ ...base, type: 'solid' }), { kind: 'solid', colors: ['#111111'] });
  assert.deepEqual(customGenerator({ ...base, type: 'linear' }), { kind: 'gradient', shape: 'linear', colors: ['#111111', '#222222'], angle: 30 });
  assert.deepEqual(customGenerator({ ...base, type: 'radial' }), { kind: 'gradient', shape: 'radial', colors: ['#111111', '#222222'] });
  assert.deepEqual(customGenerator({ ...base, type: 'pattern' }), { kind: 'pattern', pattern: 'hexagons', colors: ['#111111', '#222222'], angle: 30, scale: 2, speed: 1.5 });
  assert.deepEqual(customGenerator({ ...base, type: 'animated' }), { kind: 'pulse', colors: ['#111111', '#222222', '#333333'], speed: 1.5 });
});

test('custom backgrounds are saved, edited, deleted and looked up', () => {
  const id = newCustomId(1700000000000, () => 0.5);
  assert.match(id, /^custom-[a-z0-9-]+$/);
  let list = saveCustomBackground([], { ...defaultCustomBackground('radial'), id, name: '' }, 'My background 1');
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'My background 1');
  list = saveCustomBackground(list, { ...list[0], name: 'Sunrise', colors: ['#ff0000', '#00ff00'] });
  assert.equal(list.length, 1, 'same id replaces');
  assert.equal(list[0].name, 'Sunrise');
  list = saveCustomBackground(list, { ...defaultCustomBackground('solid'), id: 'custom-second', name: 'Plain' });
  assert.deepEqual(list.map((b) => b.name), ['Plain', 'Sunrise'], 'new ones first');
  const found = customBackgroundById(list, id);
  assert.equal(found.ko, 'Sunrise');
  assert.equal(found.en, 'Sunrise');
  assert.deepEqual(found.generator, { kind: 'gradient', shape: 'radial', colors: ['#ff0000', '#00ff00'] });
  assert.equal(customBackgroundById(list, 'aurora'), null);
  list = removeCustomBackground(list, id);
  assert.deepEqual(list.map((b) => b.id), ['custom-second']);
  assert.equal(customBackgroundById(list, id), null);
});

test('the saved list is repaired: bad items dropped, ids unique, at most CUSTOM_MAX', () => {
  const good = { ...defaultCustomBackground('solid'), id: 'custom-1' };
  assert.deepEqual(normalizeCustomBackgrounds('nope'), []);
  assert.equal(normalizeCustomBackgrounds([good, good, { id: 'x' }, null]).length, 1);
  const many = Array.from({ length: CUSTOM_MAX + 20 }, (_, i) => ({ ...good, id: `custom-${i}` }));
  assert.equal(normalizeCustomBackgrounds(many).length, CUSTOM_MAX);
  // In the settings: missing → [], kept when valid.
  assert.deepEqual(normalizeSettings({}).customBackgrounds, []);
  assert.equal(normalizeSettings({ customBackgrounds: [good, { id: 'bad' }] }).customBackgrounds.length, 1);
});
