import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const css = readFileSync(new URL('../../src/styles.css', import.meta.url), 'utf8');
const lib = readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');
const app = readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');

describe('Window layout', () => {
  test('menu labels never wrap: the bar goes compact instead, and the page never widens past the window', () => {
    assert.match(css, /\.menubar-item \{[^}]*flex: none;[^}]*white-space: nowrap;/);
    assert.match(css, /#menubar \{[^}]*min-width: 0; overflow-x: clip; overflow-y: visible;/);
    assert.match(css, /#app \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    assert.match(css, /#menubar\.compact \.menubar-item > \.icon/);
    assert.match(app, /function fitMenubar\(\)/);
  });

  test('the main window is at least as wide as the compact menu bar and the window buttons (measured 1142 px)', () => {
    const width = Number(/pub const MAIN_MIN_WIDTH: f64 = ([\d.]+);/.exec(lib)?.[1]);
    assert.ok(width >= 1142, `MAIN_MIN_WIDTH is ${width}`);
    assert.match(lib, /\.min_inner_size\(MAIN_MIN_WIDTH, /);
  });

  test('the bottom panel has its own switch, splitter and place between the work area and the status bar', () => {
    assert.match(app, /<section id="bottom"/);
    assert.match(app, /class="splitter bottom-split"/);
    assert.match(css, /#app\.no-bottom #bottom/);
  });
});
