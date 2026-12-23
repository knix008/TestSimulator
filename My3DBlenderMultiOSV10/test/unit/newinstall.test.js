import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { applyInstallLanguage, applyInstallReset } from '../../src/core/newinstall.js';

const read = (file) => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } }; };

describe('preferences after installing again', () => {
  const defaults = () => ({ language: 'ko', theme: 'studio', undoSteps: 64, keymap: {}, addons: { enabled: [], user: [] } });

  test('preferences go back to their defaults, and what the user made stays', () => {
    const made = { language: 'en', keymap: { 'wm.save': 'F9' }, keymaps: { Mine: {} }, addons: { enabled: ['a'], user: [{ id: 'a' }] }, themes: [{ id: 'own' }], studioLights: [{ id: 'l' }], tutorialDone: true };
    const settings = { ...made, theme: 'nord', undoSteps: 8, gizmoSize: 200, startBg: 'sea', ai: { provider: 'x', providers: { x: { url: 'u' } }, autoRun: false } };
    assert.equal(applyInstallReset(settings, '123', defaults(), memory()), true);
    assert.deepEqual(settings, { ...made, theme: 'studio', undoSteps: 64, ai: { provider: 'x', providers: { x: { url: 'u' } } } });
  });

  test('without an installation nothing changes, and a page reload does not reset again', () => {
    const settings = { ...defaults(), theme: 'nord' };
    assert.equal(applyInstallReset(settings, undefined, defaults(), memory()), false);
    assert.equal(settings.theme, 'nord');
    const session = memory();
    applyInstallReset(settings, '1', defaults(), session);
    settings.theme = 'nord';
    assert.equal(applyInstallReset(settings, '1', defaults(), session), false);
    assert.equal(settings.theme, 'nord');
  });

  test('an unattended install asks nothing, so it leaves no reset', () => {
    const post = /!macro NSIS_HOOK_POSTINSTALL[\s\S]*?!macroend/.exec(read('src-tauri/windows/hooks.nsh'))[0];
    assert.match(post, /\$\{ElseIfNot\} \$\{Silent\}\n\s*\$\{AndIf\} \$PassiveMode <> 1\n[\s\S]*install-reset/);
    assert.equal(post.split('install-reset').length, 2);
  });
});

describe('language of the installation', () => {
  test('the installer language replaces the kept one, and the other settings stay', () => {
    for (const [from, to] of [['ko', 'en'], ['en', 'ko']]) {
      const settings = { language: from, theme: 'nord' };
      assert.equal(applyInstallLanguage(settings, to, memory()), true);
      assert.deepEqual(settings, { language: to, theme: 'nord' });
    }
  });

  test('a page reload does not undo a later choice, and anything else is ignored', () => {
    const session = memory();
    const settings = { language: 'ko' };
    applyInstallLanguage(settings, 'en', session);
    settings.language = 'ko';
    assert.equal(applyInstallLanguage(settings, 'en', session), false);
    assert.equal(settings.language, 'ko');
    for (const other of [undefined, 'fr', '']) assert.equal(applyInstallLanguage(settings, other, memory()), false);
    assert.equal(settings.language, 'ko');
  });

  test('the installer always asks for Korean or English and hands the choice to the program', () => {
    const { nsis } = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.windows;
    assert.deepEqual([...nsis.languages].sort(), ['English', 'Korean']);
    assert.equal(nsis.displayLanguageSelector, true);
    const hooks = read('src-tauri/windows/hooks.nsh');
    assert.match(hooks, /^!define MUI_LANGDLL_ALWAYSSHOW$/m);
    assert.match(hooks, /^!define MUI_LANGDLL_ALLLANGUAGES$/m);
    // Written after a data wipe, and never by an unattended install (an update keeps the user's language).
    const post = /!macro NSIS_HOOK_POSTINSTALL[\s\S]*?!macroend/.exec(hooks)[0];
    assert.ok(post.indexOf('Call MumWipeData') < post.indexOf('Call MumWriteLanguage'));
    assert.match(post, /\$\{IfNot\} \$\{Silent\}\s*\$\{AndIf\} \$PassiveMode <> 1\s*Call MumWriteLanguage/);
    assert.match(hooks, /\$LANGUAGE == 1042\s*FileWrite \$0 "ko"\s*\$\{Else\}\s*FileWrite \$0 "en"/);
    // Every text of the installer exists in both languages.
    const names = (id) => [...hooks.matchAll(new RegExp(`^LangString (\\w+) ${id} `, 'gm'))].map((m) => m[1]).sort();
    assert.deepEqual(names(1042), names(1033));
  });
});
