// Settings defaults, reset keys, and independent bottom-panel flags.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  SETTINGS_DEFAULTS, SETTING_KEYS, RESET_KEYS, resetPatch, pickSettings,
  visibleBottomTabs, activeBottomTab, toggleBottomPanel, hideBottomPanel,
  BOTTOM_PANEL_FLAGS, FONT_SUGGESTIONS, mdColWeights, equalMdContent,
} from '../src/lib/settings.js';

const require = createRequire(import.meta.url);
const { DEFAULTS } = require('../core/session');

for (const key of SETTING_KEYS) {
  test(`settings default fills ${key}`, () => {
    assert.ok(Object.prototype.hasOwnProperty.call(SETTINGS_DEFAULTS, key), key);
    const picked = pickSettings({});
    assert.deepEqual(picked[key], SETTINGS_DEFAULTS[key]);
  });
}

for (const key of RESET_KEYS) {
  test(`reset key ${key} is a known setting`, () => {
    assert.ok(SETTING_KEYS.includes(key), key);
    const patch = resetPatch();
    assert.ok(Object.prototype.hasOwnProperty.call(patch, key));
  });
}

test('pickSettings turns a lone termVisible session into the matching tab flag', () => {
  const term = pickSettings({ termVisible: true, bottomTab: 'terminal' });
  assert.equal(term.showTerminal, true);
  assert.equal(term.showLog, false);
  assert.equal(term.showLint, false);
  const log = pickSettings({ termVisible: true, bottomTab: 'log' });
  assert.equal(log.showLog, true);
  const lint = pickSettings({ termVisible: true, bottomTab: 'lint' });
  assert.equal(lint.showLint, true);
});

test('pickSettings keeps independent flags and derives termVisible', () => {
  const on = pickSettings({ showTerminal: true, showLog: true, showLint: false });
  assert.equal(on.termVisible, true);
  const off = pickSettings({ showTerminal: false, showLog: false, showLint: false });
  assert.equal(off.termVisible, false);
});

const ALL_TABS = ['terminal', 'log', 'lint'];
const FLAG_COMBOS = [
  [false, false, false, []],
  [true, false, false, ALL_TABS],
  [false, true, false, ALL_TABS],
  [false, false, true, ALL_TABS],
  [true, true, false, ALL_TABS],
  [true, false, true, ALL_TABS],
  [false, true, true, ALL_TABS],
  [true, true, true, ALL_TABS],
];

for (const [showTerminal, showLog, showLint, tabs] of FLAG_COMBOS) {
  test(`visible bottom tabs for T=${showTerminal} L=${showLog} P=${showLint}`, () => {
    assert.deepEqual(visibleBottomTabs({ showTerminal, showLog, showLint }), tabs);
    const active = activeBottomTab({ showTerminal, showLog, showLint, bottomTab: 'terminal' });
    if (!tabs.length) assert.equal(active, 'terminal');
    else assert.ok(tabs.includes(active));
  });
}

for (const [tab, flag] of Object.entries(BOTTOM_PANEL_FLAGS)) {
  test(`toggle ${tab} turns the panel on then off`, () => {
    const on = toggleBottomPanel({ showTerminal: false, showLog: false, showLint: false }, tab);
    assert.equal(on[flag], true);
    assert.equal(on.termVisible, true);
    assert.equal(on.bottomTab, tab);
    const off = toggleBottomPanel({ ...on, showTerminal: tab === 'terminal', showLog: tab === 'log', showLint: tab === 'lint' }, tab);
    assert.equal(off[flag], false);
  });
}

test('hideBottomPanel clears every tab flag', () => {
  assert.deepEqual(hideBottomPanel(), {
    showTerminal: false, showLog: false, showLint: false, termVisible: false,
  });
});

test('session defaults keep the three bottom-panel flags off', () => {
  assert.equal(DEFAULTS.showTerminal, false);
  assert.equal(DEFAULTS.showLog, false);
  assert.equal(DEFAULTS.showLint, false);
  assert.equal(DEFAULTS.sessionVersion, 9);   // v9: start-page speeds 0–100%
});

test('markdown content columns open at the same weight and keep the structure weight', () => {
  assert.deepEqual(mdColWeights(null), { outline: 0.45, editor: 1, wysiwyg: 1, preview: 1 });
  assert.deepEqual(mdColWeights({ outline: 0, editor: -2, wysiwyg: 'no', preview: 1.5 }), { outline: 0.45, editor: 1, wysiwyg: 1, preview: 1.5 });
  const next = equalMdContent({ outline: 0.4, editor: 2, wysiwyg: 0.5, preview: 3 });
  assert.equal(next.outline, 0.4);
  assert.equal(next.editor, 1);
  assert.equal(next.wysiwyg, 1);
  assert.equal(next.preview, 1);
  assert.equal(DEFAULTS.mdColWeights.editor, DEFAULTS.mdColWeights.wysiwyg);
  assert.equal(DEFAULTS.mdColWeights.wysiwyg, DEFAULTS.mdColWeights.preview);
});

test('font suggestions include a Korean coding font and Consolas', () => {
  assert.ok(FONT_SUGGESTIONS.includes('D2Coding'));
  assert.ok(FONT_SUGGESTIONS.includes('Consolas'));
  assert.ok(FONT_SUGGESTIONS.length >= 10);
});

test('always-show-start-page is off by default and offered in settings and on the start page', async () => {
  const fs = await import('node:fs');
  assert.equal(SETTINGS_DEFAULTS.showStartOnLaunch, false);
  assert.equal(DEFAULTS.showStartOnLaunch, false);
  assert.equal(pickSettings({ showStartOnLaunch: true }).showStartOnLaunch, true);
  assert.ok(RESET_KEYS.includes('showStartOnLaunch'));
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/dialogs/SettingsDialog.jsx'), /<Check id="showStartOnLaunch"/);
  assert.match(read('../src/components/StartPage.jsx'), /onSettings\(\{ showStartOnLaunch: e\.target\.checked \}\)/);
  assert.match(read('../src/App.jsx'), /if \(!tabs\.length \|\| s\.showStartOnLaunch\) setStartOpen\(true\)/);
});

test('the session format version is the same in the UI, the Node service and the desktop shell (startup hand-over)', async () => {
  const { SESSION_VERSION } = await import('../src/lib/settings.js');
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal(SESSION_VERSION, DEFAULTS.sessionVersion);
  const rust = read('../src-tauri/src/lib.rs');
  assert.match(rust, new RegExp(`const SESSION_VERSION: u64 = ${SESSION_VERSION};`));
  assert.ok(rust.includes('window.__MED_SESSION__={handed};'), 'the shell hands the session to the page');
  assert.ok(read('../src/App.jsx').includes("handed && Number(handed.sessionVersion) >= SESSION_VERSION ? handed : await call('session.get')"), 'the page uses it when current');
});
