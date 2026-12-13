// The icon picker's sets: every program icon in a category, many emoji in categories, choices cleaned,
// and icons that follow renamed files and folders.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanItemIcon, EMOJI, EMOJI_CATEGORY_IDS, iconCategories, ICON_CATEGORY_IDS, moveItemIcons } from '../../src/domain/iconsets.js';
import { ICON_NAMES, hasIcon } from '../../src/icons.js';

test('icon sets: every program icon is in exactly one category, and the categories are not empty', () => {
  const cats = iconCategories();
  const all = Object.values(cats).flat();
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, ICON_NAMES.filter((n) => !/^recentDir\d+$/.test(n)).length);
  for (const id of ICON_CATEGORY_IDS) assert.ok(cats[id].length > 5, `${id} has icons`);
  assert.ok(all.length > 400);
});

test('icon sets: emoji in nine categories, more than a thousand, no duplicates inside a category', () => {
  assert.equal(EMOJI_CATEGORY_IDS.length, 9);
  for (const id of EMOJI_CATEGORY_IDS) {
    assert.ok(EMOJI[id].length >= 80, `${id}: ${EMOJI[id].length}`);
    assert.equal(new Set(EMOJI[id]).size, EMOJI[id].length);
    assert.ok(EMOJI[id].every((e) => /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣|[㊗㊙]/u.test(e)), id);
  }
  assert.ok(Object.values(EMOJI).flat().length > 1000);
});

test('icon sets: choices are cleaned and follow renames', () => {
  assert.deepEqual(cleanItemIcon({ kind: 'icon', value: 'chart', color: '#e5484d' }, hasIcon), { kind: 'icon', value: 'chart', color: '#e5484d' });
  assert.deepEqual(cleanItemIcon({ kind: 'icon', value: 'chart', color: 'red; x' }, hasIcon), { kind: 'icon', value: 'chart' });
  assert.equal(cleanItemIcon({ kind: 'icon', value: 'noSuchIcon' }, hasIcon), null);
  assert.equal(cleanItemIcon({ kind: 'emoji', value: '<b>' }), null);
  assert.deepEqual(cleanItemIcon({ kind: 'emoji', value: '🍎' }), { kind: 'emoji', value: '🍎' });
  const map = { 'A/x.md': { kind: 'emoji', value: '🍎' }, A: { kind: 'icon', value: 'folder' }, 'B.md': { kind: 'emoji', value: '⭐' } };
  assert.deepEqual(moveItemIcons(map, [['A', 'C']]), { 'C/x.md': map['A/x.md'], C: map.A, 'B.md': map['B.md'] });
});
