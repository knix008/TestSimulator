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
    // Always between the left and right panels: inside the centre column, under the screen.
    assert.match(app, /<nav id="left"><\/nav>.*<div id="center"><main id="view"><\/main><div class="splitter bottom-split"[^>]*><\/div><section id="bottom"[^>]*><\/section><\/div>.*<aside id="right">/);
    assert.match(app, /class="splitter bottom-split"/);
    assert.match(css, /#app\.fold-bottom \.bottom-split/);
  });
});

describe('Card markers', () => {
  test('a card that moves shows three lines; one that resizes shows a triangle of dots', async () => {
    const { icon, gripIcon } = await import('../../src/icons.js');
    assert.equal((icon('move').match(/M4 \d+h16/g) || []).length, 3);
    assert.equal((gripIcon().match(/<circle /g) || []).length, 6);
    const cards = readFileSync(new URL('../../src/ui/cardgrid.js', import.meta.url), 'utf8');
    const start = readFileSync(new URL('../../src/ui/start.js', import.meta.url), 'utf8');
    for (const source of [cards, start]) {
      assert.match(source, /icon\('move'\)/);
      assert.match(source, /gripIcon\(\)/);
    }
  });
});

describe('Window resize grip', () => {
  test('the grip in the lower-right corner may resize the window (the shell allows startResizeDragging)', () => {
    const capability = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
    assert.ok(capability.permissions.includes('core:window:allow-start-resize-dragging'));
    const native = readFileSync(new URL('../../src/platform/native.js', import.meta.url), 'utf8');
    assert.match(native, /startResizeDragging\('SouthEast'\)/);
    assert.match(app, /\[data-resize-grip\]'\)\?\.addEventListener\('pointerdown'/);
  });
});

describe('Settings window', () => {
  test('a fixed-size window with tabs down the left (each tab is laid out to fit, so no scroll bar)', () => {
    assert.match(lib, /\("settings", 1000\.0, 700\.0, 1000\.0, 700\.0, false\)/);
    assert.match(css, /\.settings-window-page \{[^}]*grid-template-columns: 210px minmax\(0, 1fr\);[^}]*overflow: hidden;/);
    assert.match(css, /body\.settings-window, body\.settings-window #app[^{]*\{ min-width: 0 !important; \}/);
    assert.doesNotMatch(css, /\.schema-table-wrap \{[^}]*overflow: auto/);
  });
});

describe('Chat window frame', () => {
  test('the OS title bar is off and the page draws one like the main window, themed and never scrolling sideways', () => {
    const talk = readFileSync(new URL('../../src/talk/main.js', import.meta.url), 'utf8');
    const talkCss = readFileSync(new URL('../../src/talk/talk.css', import.meta.url), 'utf8');
    const builder = lib.slice(lib.indexOf('fn open_talk_window'), lib.indexOf('fn open_main_window'));
    assert.match(builder, /\.decorations\(false\)/);
    assert.match(builder, /\.shadow\(true\)/);
    assert.match(talk, /class="titlebar" data-window-drag/);
    for (const action of ['minimize', 'maximize', 'close']) assert.ok(talk.includes(`button('${action}'`), action);
    assert.match(talk, /windowControl\(win\.dataset\.window\)/);
    assert.match(talk, /dragWindow\(\)/);
    // The same measures as the main window's menu bar.
    assert.match(talkCss, /\.titlebar \{[^}]*min-height: 34px;[^}]*background: var\(--toolbar\);[^}]*border-bottom: 1px solid var\(--border\)/);
    assert.match(talkCss, /\.titlebar \.window-button \{ width: 46px;/);
    assert.match(talkCss, /\.titlebar \.window-button\.close:hover \{ background: #c42b1c;/);
    // The theme of the main program, followed live.
    assert.match(talk, /applyTheme\(resolveTheme\(settings\.theme/);
    assert.match(talk, /addEventListener\('storage'/);
    assert.match(talkCss, /html, body, #app, \.app, \.body, \.stage, \.stage-page, \.messages, \.rooms, \.people \{ overflow-x: hidden; \}/);
  });
});
