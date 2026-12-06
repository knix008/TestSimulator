import assert from 'node:assert/strict';
import test from 'node:test';
import { icon, ICON_NAMES } from '../../src/icons.js';
import { ICON_TONES, toneOf } from '../../src/icon-tones.js';

test('every icon is drawn in a colour of its own (icon-tones.js)', () => {
  const used = new Set();
  for (const name of ICON_NAMES) {
    const html = icon(name);
    const tone = html.match(/data-tone="([a-z]+)"/)?.[1];
    assert.ok(ICON_TONES.includes(tone), `${name}: ${tone}`);
    assert.equal(tone, toneOf(name), name);
    used.add(tone);
  }
  assert.ok(used.size >= 10, `many hues in use (${[...used].join(', ')})`);
});

test('icon colours follow their meaning', () => {
  assert.equal(toneOf('trash'), 'red');
  assert.equal(toneOf('exit'), 'red');
  assert.equal(toneOf('open'), 'amber');
  assert.equal(toneOf('save'), 'indigo');
  assert.equal(toneOf('newDrawing'), 'green');
  assert.equal(toneOf('undo'), 'sky');
  assert.equal(toneOf('gear'), 'slate');
  // CAD objects are pictures: "solidCut" is not coloured like the clipboard's cut.
  assert.notEqual(toneOf('solidCut'), toneOf('cut'));
});

test('an unknown icon falls back to the dot, still coloured', () => {
  assert.match(icon('no-such-icon'), /data-icon="dot" data-tone="[a-z]+"/);
});
