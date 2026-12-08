import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setLanguage } from '../../src/i18n.js';
import { renderMarkdown } from '../../src/domain/markdown.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';
import { backgroundTransparency, DEFAULTS } from '../../src/domain/settings.js';
import { renderStart } from '../../src/ui/start.js';
import { sampleWorkspace } from '../../src/domain/sample.js';
import { renderView } from '../../src/ui/pages.js';

describe('Headings 1 to 6', () => {
  test('every level renders and survives the round trip through the document editor', () => {
    const source = ['# One', '## Two', '### Three', '#### Four', '##### Five', '###### Six'].join('\n\n');
    const html = renderMarkdown(source);
    for (let level = 1; level <= 6; level += 1) assert.match(html, new RegExp(`<h${level}>`));
    assert.equal(htmlToMarkdown(html).trim(), source);
  });
});

describe('Start background transparency', () => {
  test('kept between 0 and 90 %, opaque by default', () => {
    assert.equal(DEFAULTS.backgroundTransparency, 0);
    assert.equal(backgroundTransparency('35'), 35);
    assert.equal(backgroundTransparency(150), 100);
    assert.equal(backgroundTransparency(100), 100);
    assert.equal(backgroundTransparency(-5), 0);
    assert.equal(backgroundTransparency('x'), 0);
  });

  test('the start page and Settings → Start page both offer it, and the canvas follows it', () => {
    setLanguage('en');
    const ws = sampleWorkspace(Date.parse('2026-11-15T12:00:00Z'));
    const settings = { backgroundTransparency: 40, language: 'en', recent: [], theme: 'light' };
    const start = renderStart({ ws, ui: { loginUser: ws.users[0].id }, settings, user: ws.users[0] });
    assert.match(start, /data-bg="transparency"/);
    assert.match(start, /class="start-bg"[^>]*style="opacity:0\.6"/);
    ws.users[0].admin = true;
    const panel = renderView({ ws, project: ws.projects[0], user: ws.users[0], ui: { view: 'settings', settingsTab: 'start', screenFind: {} }, settings, now: Date.now() });
    assert.match(panel, /data-bg="transparency" [^>]*><output>40%<\/output>/);
  });
});

describe('Chatting window size marker', () => {
  test('a dotted triangle in the bottom-right corner that resizes the window', async () => {
    const { readFileSync } = await import('node:fs');
    const talk = readFileSync(new URL('../../src/talk/main.js', import.meta.url), 'utf8');
    const css = readFileSync(new URL('../../src/talk/talk.css', import.meta.url), 'utf8');
    assert.match(talk, /grip\.innerHTML = gripIcon\(\)/);
    assert.match(talk, /resizeWindow\(\)/);
    assert.match(css, /\.talk-grip \{ position: fixed; right: 0; bottom: 0;/);
  });

  test('no title line inside the window (the product name is not shown again under the title bar)', async () => {
    const { readFileSync } = await import('node:fs');
    const talk = readFileSync(new URL('../../src/talk/main.js', import.meta.url), 'utf8');
    assert.doesNotMatch(talk, /<header class="top">/);
  });

  test('only Work and a clicked notice bring up the main window; notices, people and the profile stay in the chat', async () => {
    const { readFileSync } = await import('node:fs');
    const talk = readFileSync(new URL('../../src/talk/main.js', import.meta.url), 'utf8');
    const calls = talk.match(/openMain\([^)]*\)/g) || [];
    assert.deepEqual(calls, ["openMain({ view: 'board' })", "openMain(message?.target || { view: 'notifications' })"]);
    assert.match(talk, /work: '작업',/);
  });
});

describe('Start background speed', () => {
  test('0 to 100; an older 0-300 % setting is scaled to it; 100 is three times the normal pace', async () => {
    const { backgroundPace, backgroundSpeed: speed, refreshSettings: loadSettings } = await import('../../src/domain/settings.js');
    assert.equal(DEFAULTS.backgroundSpeed, 33);
    assert.equal(speed(150), 100);
    assert.equal(speed(-3), 0);
    assert.equal(backgroundPace(100), 3);
    assert.equal(backgroundPace(0), 0);
    assert.ok(Math.abs(backgroundPace(33) - 1) < 0.02, 'the default is about the old 100 %');
    const store = new Map();
    globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) };
    for (const key of ['myworkspace-settings']) store.set(key, JSON.stringify({ backgroundSpeed: 300 }));
    assert.equal(loadSettings().backgroundSpeed, 100);
    store.set('myworkspace-settings', JSON.stringify({ backgroundSpeed: 150 }));
    assert.equal(loadSettings().backgroundSpeed, 50);
    store.set('myworkspace-settings', JSON.stringify({ backgroundSpeed: 40, backgroundSpeedScale: 100 }));
    assert.equal(loadSettings().backgroundSpeed, 40);
  });

  test('the start page and the settings offer 0 to 100', () => {
    setLanguage('en');
    const ws = sampleWorkspace(Date.parse('2026-11-15T12:00:00Z'));
    const settings = { backgroundSpeed: 60, language: 'en', recent: [], theme: 'light' };
    const start = renderStart({ ws, ui: { loginUser: ws.users[0].id }, settings, user: ws.users[0] });
    assert.match(start, /min="0" max="100" step="1" value="60" data-bg="speed"/);
  });
});
