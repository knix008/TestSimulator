// Pure front-end modules: settings, macros (text form and recording), find patterns, encodings list, samples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, normalizeSettings, animationPace } from '../../src/domain/settings.js';
import { createRecorder, describeSteps, stepsToText, textToSteps, putMacro } from '../../src/domain/macro.js';
import { ENCODING_CHOICES } from '../../src/editor/encodings.js';
import { PALETTES, PALETTE_IDS } from '../../src/editor/palettes.js';
import { SAMPLES } from '../../src/domain/samples.js';
import { createCore } from './helpers/core.mjs';

test('settings are repaired', () => {
  const s = normalizeSettings({ tabSize: 99, editorFontSize: 2, syntaxPalette: 'klingon', defaultEol: 'x', rulers: [80, 'a', -1, 120], rightTab: 'relations', bottomTab: 'nope' }, 'ko');
  assert.equal(s.tabSize, 16);
  assert.equal(s.editorFontSize, 8);
  assert.equal(s.syntaxPalette, 'default');
  assert.equal(s.defaultEol, 'crlf');
  assert.deepEqual(s.rulers, [80, 120]);
  assert.equal(s.rightTab, 'relations');
  assert.equal(s.bottomTab, 'messages');
  assert.equal(defaultSettings('ko').fallbackEncoding, 'euc-kr');
  assert.equal(defaultSettings('en').fallbackEncoding, 'windows-1252');
  assert.equal(animationPace(100), 3);
});

test('macros: recording keys, text and commands; the text form reads back', () => {
  const r = createRecorder();
  r.start();
  r.key({ key: 'a' }); r.key({ key: 'b' }); r.key({ key: 'Home', shiftKey: true, ctrlKey: true }); r.command('upper'); r.command('macroPlay'); r.key({ key: 'Shift' });
  const steps = r.stop();
  assert.deepEqual(describeSteps(steps), { key: 1, text: 1, command: 1 });
  const text = stepsToText(steps);
  assert.equal(text, 'Text "ab"\nKey Ctrl+Shift+Home\nCommand upper');
  assert.deepEqual(textToSteps(text).map((s) => s.type), ['text', 'key', 'command']);
  assert.throws(() => textToSteps('Jump somewhere'), /line 1/);
  assert.equal(putMacro(putMacro([], 'A', steps), 'a', []).length, 1);
});

test('the settings window lists the same encodings as the core, palettes have both variants', () => {
  const core = createCore();
  assert.deepEqual(ENCODING_CHOICES.map(([id]) => id), core('encodings').map((e) => e.id));
  for (const id of PALETTE_IDS) for (const v of ['light', 'dark']) for (const k of ['keyword', 'comment', 'string', 'function', 'type', 'macro']) assert.ok(PALETTES[id][v][k], `${id}.${v}.${k}`);
});

test('samples: unique ids and files, each has text', () => {
  assert.equal(new Set(SAMPLES.map((s) => s.id)).size, SAMPLES.length);
  assert.equal(new Set(SAMPLES.map((s) => s.file)).size, SAMPLES.length);
  for (const s of SAMPLES) assert.ok(s.text.length > 40, s.id);
});
