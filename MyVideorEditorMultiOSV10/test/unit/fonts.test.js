import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FONT_KIND_ICONS, fontIcon, fontKind, fontOptionAttrs } from '../../src/domain/fonts.js';
import { FONTS } from '../../src/domain/presets.js';
import { VIDEO_ICONS } from '../../src/icons-video.js';

test('fonts get a kind from their family list or name', () => {
  const kinds = Object.fromEntries(FONTS.map(([value, label]) => [label, fontKind(value)]));
  assert.deepEqual(kinds, { System: 'system', Sans: 'sans', Serif: 'serif', Mono: 'mono', Impact: 'display', Script: 'script', 고딕: 'hangul', 명조: 'serif' });
  assert.equal(fontKind('"Consolas"'), 'mono');
  assert.equal(fontKind('"Brush Script MT"'), 'script');
  assert.equal(fontKind('"Times New Roman"'), 'serif');
  assert.equal(fontKind('"Gulim"'), 'hangul');
  assert.equal(fontKind('"Verdana"'), 'sans');
});

test('every font kind has an icon, and options carry it with their font', () => {
  for (const name of Object.values(FONT_KIND_ICONS)) assert.ok(VIDEO_ICONS[name], name);
  assert.equal(fontIcon(''), 'fontSystem');
  assert.equal(fontOptionAttrs('"Courier New", monospace'), 'data-icon="fontMono" style="font-family: \'Courier New\', monospace"');
});
