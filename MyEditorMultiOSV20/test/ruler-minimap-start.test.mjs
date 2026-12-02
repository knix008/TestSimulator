// Column ruler (lib/ruler.js), the minimap inside the code area and the start page card board.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rulerColumnOf, rulerLeft, RULER_MAX } from '../src/lib/ruler.js';
import { SETTINGS_DEFAULTS, RESET_KEYS, pickSettings } from '../src/lib/settings.js';
import { autoArrange, cardsOf, overlaps } from '../src/lib/startlayout.js';
import { START_CARD_SPAN } from '../src/lib/startboard.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

test('the column ruler is on at column 80 by default and is reset with the other preferences', () => {
  assert.equal(SETTINGS_DEFAULTS.columnRuler, true);
  assert.equal(SETTINGS_DEFAULTS.rulerColumn, 80);
  assert.ok(RESET_KEYS.includes('columnRuler') && RESET_KEYS.includes('rulerColumn'));
  assert.match(read('core', 'session.js'), /columnRuler: true,[\s\S]*?rulerColumn: 80,/);
  assert.equal(rulerColumnOf(pickSettings({})), 80);
});

test('the ruler column comes from the settings, made valid', () => {
  assert.equal(rulerColumnOf({ columnRuler: true, rulerColumn: 120 }), 120);
  assert.equal(rulerColumnOf({ columnRuler: false, rulerColumn: 120 }), 0);
  assert.equal(rulerColumnOf({ columnRuler: true, rulerColumn: 0 }), 0);
  assert.equal(rulerColumnOf({ columnRuler: true, rulerColumn: 'x' }), 0);
  assert.equal(rulerColumnOf({ columnRuler: true, rulerColumn: 99999 }), RULER_MAX);
  assert.equal(rulerLeft(40, 6, 7.5, 80), 646);
});

test('settings › editor offers the ruler switch and its column', () => {
  const dlg = read('src', 'dialogs', 'SettingsDialog.jsx');
  assert.match(dlg, /<Check id="columnRuler"/);
  assert.match(dlg, /onChange\(\{ rulerColumn: n \}\)/);
  const editor = read('src', 'lib', 'editor.js');
  assert.match(editor, /comp\.ruler\.of\(columnRuler\(rulerColumnOf\(settings\)\)\)/);
  assert.match(editor, /comp\.ruler\.reconfigure\(columnRuler\(rulerColumnOf\(settings\)\)\)/);
});

test('the minimap sits inside the code area, left of the scroll bar', () => {
  const pane = read('src', 'components', 'EditorPane.jsx');
  assert.match(pane, /<div className="cm-host" ref=\{hostRef\}>[\s\S]*?<Minimap[\s\S]*?<\/div>/);
  const map = read('src', 'components', 'Minimap.jsx');
  assert.match(map, /sd\.offsetWidth - sd\.clientWidth/);
  const css = read('src', 'styles.css');
  assert.match(css, /\.minimap \{ position: absolute;/);
  assert.match(css, /\.editor-body\.has-minimap \.cm-content \{ padding-right:/);
});

test('the start page is a board of movable, resizable cards with auto arrange', () => {
  const page = read('src', 'components', 'StartPage.jsx');
  for (const id of Object.keys(START_CARD_SPAN)) assert.match(page, new RegExp(`<Card id="${id}"`));
  assert.match(page, /data-card-handle=\{id\}/);
  assert.match(page, /data-card-resize=\{id\}/);
  assert.match(page, /board\.current\?\.arrange\(\)/);
  assert.match(page, /saveLayout\.current\?\.\(\{ startLayout \}\)/);
  const ids = Object.keys(START_CARD_SPAN);
  const cards = autoArrange(ids, START_CARD_SPAN, { begin: 14, tasks: 16, recent: 10, scenes: 8 });
  for (const a of ids) for (const b of ids) if (a < b) assert.equal(overlaps(cards[a], cards[b]), false, `${a} / ${b}`);
  // A saved layout from another version starts over with the default arrangement.
  assert.deepEqual(Object.keys(cardsOf({ version: -1, cards: {} }, ids, START_CARD_SPAN)).sort(), [...ids].sort());
});
