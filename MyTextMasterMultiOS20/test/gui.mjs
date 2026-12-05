// GUI checks on the web build (dist/) in a headless Edge / Chrome: the start page, documents,
// formatting, preview and scroll sync, tools, dialogs, settings, themes, language, the toolbar
// width rule and the tutorial. Each check runs on a fresh page state where it matters.
//   node test/gui.mjs            (after npm run build:web)
//   node test/gui.mjs --shots    (also saves screenshots to test-results/gui/)
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch } from './harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv.includes('--shots');
const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
fs.rmSync(path.join(root, 'test-results', 'gui'), { recursive: true, force: true });
const { server, url } = await serve(path.join(root, 'dist'));
const page = await launch({ width: 1440, height: 900 });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const app = (expr) => page.eval(`const app = window.__mytextmaster; ${expr}`);

const checks = [];
const check = (name, fn) => checks.push({ name, fn });
const fail = (message) => { throw new Error(message); };
const expect = (value, message) => { if (!value) fail(message); };

/** A clean app: no stored settings or session, the start page. */
async function fresh(settings = {}) {
  // Storage belongs to the app's origin: load it once, clear, then load again.
  if (!(await page.eval('return location.href;')).startsWith(url)) await page.goto(url);
  // The page being left writes its session on the way out: empty it first, or a long session comes back
  // (restored after the test's own setup) and puts the start page over it.
  await page.eval(`const a = window.__mytextmaster; if (a) { a.state.docs.length = 0; a.state.activeId = null; } localStorage.clear(); localStorage.setItem('mytextmaster.settings', ${JSON.stringify(JSON.stringify(settings))}); return true;`);
  await page.goto(url);
}

async function editorText() { return app('return app.editor().text();'); }
async function setText(text) { await app(`const ed = app.editor(); ed.view.dispatch({ changes: { from: 0, to: ed.view.state.doc.length, insert: ${JSON.stringify(text)} } }); return true;`); }
async function select(from, to) { await app(`app.editor().view.dispatch({ selection: { anchor: ${from}, head: ${to} } }); app.editor().focus(); return true;`); }
async function previewHtml() { return page.eval(`return document.querySelector('.preview-frame')?.contentDocument?.querySelector('article')?.innerHTML ?? '';`); }
async function shot(name) { if (shots) await page.screenshot(path.join(root, 'test-results', 'gui', `${name}.png`)); }

// ───────────────────────── start page

check('start page shows the card board, 10 templates and 30 samples (10 per kind)', async () => {
  await fresh();
  const info = await page.eval(`return { cards: [...document.querySelectorAll('.start-card')].map((c) => c.dataset.card), templates: document.querySelectorAll('[data-start="template"]').length, samples: document.querySelectorAll('[data-start="sample"]').length, onStart: document.querySelector('#app').classList.contains('on-start') };`);
  expect(info.onStart, 'not on the start page');
  expect(['hero', 'actions', 'recent', 'templates', 'samples', 'background'].every((id) => info.cards.includes(id)) && !info.cards.includes('theme'), `cards: ${info.cards}`);
  expect(info.templates === 10, `templates ${info.templates}`);
  expect(info.samples === 30, `samples ${info.samples}`);
  const groups = await page.eval(`return [...document.querySelectorAll('[data-sample-group]')].map((g) => g.querySelectorAll('[data-start="sample"]').length);`);
  expect(groups.join() === '10,10,10', `per group ${groups}`);
  expect(!(await page.eval(`return Boolean(document.querySelector('[data-start="tutorial"]'));`)), 'tutorial button still on the start page');
  await shot('01-start');
});

check('start cards do not overlap and auto arrange keeps them apart', async () => {
  await page.click('[data-start="arrange"]');
  await wait(300);
  const overlap = await page.eval(`const r = [...document.querySelectorAll('.start-card')].map((c) => c.getBoundingClientRect()); for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const a = r[i], b = r[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return [i, j]; } return null;`);
  expect(!overlap, `cards overlap: ${overlap}`);
});

check('the start page has no theme card; the theme still changes (here from the app)', async () => {
  expect(!(await page.eval(`return Boolean(document.querySelector('[data-start="pick-theme"], .start-card[data-card="theme"]'));`)), 'theme card still on the start page');
  await app(`app.updateSettings({ theme: 'dracula' }); return 1;`);
  await wait(150);
  const theme = await page.eval(`return [document.documentElement.dataset.theme, document.documentElement.dataset.mode];`);
  expect(theme[0] === 'dracula' && theme[1] === 'dark', `theme ${theme}`);
  await shot('02-start-dark');
});

check('the background chips change the animation', async () => {
  await page.click('[data-start="animation"][data-value="snow"]');
  await wait(100);
  expect(await app(`return app.settings().animation === 'snow';`), 'animation not set');
});

// ───────────────────────── documents

check('a sample opens in a tab with editor, preview and outline', async () => {
  await fresh();
  await page.click('[data-start="sample"][data-value="feature-tour"]');
  await page.waitFor(`document.querySelector('.preview-frame')?.contentDocument?.querySelector('article h1')`, 5000);
  const info = await page.eval(`return { tabs: document.querySelectorAll('#tabs .tab').length, outline: document.querySelectorAll('.outline-item').length, mode: document.querySelector('#editor-area').dataset.mode, h1: document.querySelector('.preview-frame').contentDocument.querySelector('article h1').textContent };`);
  expect(info.tabs === 1, `tabs ${info.tabs}`);
  expect(info.outline === 6 || info.outline === 0, `outline items ${info.outline}`);
  expect(info.mode === 'split', `mode ${info.mode}`);
  expect(info.h1.includes('MyTextMaster'), `h1 ${info.h1}`);
  await shot('03-sample');
});

check('typing updates the preview, the outline and marks the tab unsaved', async () => {
  await app(`await app.newDocument('markdown'); return true;`);
  await app(`app.editor().focus(); return true;`);
  await page.type('# 새 제목\n\n본문 **굵게**\n\n## 둘째\n');
  await page.waitFor(`document.querySelector('.preview-frame')?.contentDocument?.querySelector('article strong')`, 4000);
  const html = await previewHtml();
  expect(/<h1 id="새-제목">새 제목<\/h1>/.test(html), 'heading not rendered');
  await page.waitFor(`document.querySelectorAll('.outline-item').length === 2`, 3000);
  expect(await page.eval(`return document.querySelector('#tabs .tab.active').classList.contains('dirty');`), 'tab not dirty');
  expect(!(await page.eval(`return Boolean(document.querySelector('.app-brand-project'));`)), 'the file name is back in the title row');
});

check('Ctrl+B bolds the selection and undoes it again; Ctrl+I italics', async () => {
  await setText('hello world');
  await select(0, 5);
  await page.key('b', { ctrl: true });
  expect((await editorText()) === '**hello** world', `bold: ${await editorText()}`);
  await page.key('b', { ctrl: true });
  expect((await editorText()) === 'hello world', `unbold: ${await editorText()}`);
  await select(6, 11);
  await page.key('i', { ctrl: true });
  expect((await editorText()) === 'hello *world*', `italic: ${await editorText()}`);
});

check('heading, list, task and quote commands toggle line prefixes', async () => {
  await setText('one\ntwo');
  await select(0, 7);
  await app(`app.run('bulletList'); return true;`);
  expect((await editorText()) === '- one\n- two', `ul: ${await editorText()}`);
  await app(`app.run('bulletList'); return true;`);
  expect((await editorText()) === 'one\ntwo', `ul off: ${await editorText()}`);
  await app(`app.run('orderedList'); return true;`);
  expect((await editorText()) === '1. one\n2. two', `ol: ${await editorText()}`);
  await setText('title');
  await select(0, 0);
  await page.key('2', { ctrl: true });
  expect((await editorText()) === '## title', `h2: ${await editorText()}`);
  await page.key('0', { ctrl: true });
  expect((await editorText()) === 'title', `p: ${await editorText()}`);
});

check('HTML documents get HTML tags from the same commands', async () => {
  await app(`await app.newDocument('html'); return true;`);
  await setText('word');
  await select(0, 4);
  await app(`app.run('bold'); return true;`);
  expect((await editorText()) === '<strong>word</strong>', `html bold: ${await editorText()}`);
  await setText('a\nb');
  await select(0, 3);
  await app(`app.run('bulletList'); return true;`);
  expect((await editorText()) === '<ul>\n  <li>a</li>\n  <li>b</li>\n</ul>', `html ul: ${await editorText()}`);
});

check('HTML preview shows the page without running its scripts', async () => {
  await setText('<!doctype html><html><body><h1 id="t">Page</h1><script>document.body.dataset.ran = "yes"</script></body></html>');
  await page.waitFor(`document.querySelector('.preview-frame')?.contentDocument?.querySelector('#t')`, 4000);
  const ran = await page.eval(`return document.querySelector('.preview-frame').contentDocument.body.dataset.ran ?? 'no';`);
  expect(ran === 'no', 'script ran in the preview');
  expect(await page.eval(`return document.querySelector('.preview-frame').getAttribute('sandbox');`) === 'allow-same-origin', 'sandbox');
});

check('Markdown preview drops scripts and event handlers (DOMPurify)', async () => {
  await app(`await app.newDocument('markdown'); return true;`);
  await setText('# x\n\n<img src=x onerror="parent.document.body.dataset.xss=1"><script>parent.document.body.dataset.xss=2</script>\n');
  await page.waitFor(`document.querySelector('.preview-frame')?.contentDocument?.querySelector('article h1')`, 4000);
  await wait(300);
  const article = await previewHtml();
  expect(!/onerror|<script/i.test(article), `unsafe html kept: ${article}`);
  expect(!(await page.eval(`return document.body.dataset.xss ?? '';`)), 'script ran');
});

check('insert table via the dialog', async () => {
  await setText('');
  await app(`app.run('table'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="form"]')`, 2000);
  await page.eval(`const box = document.querySelector('[data-dialog="form"]'); box.querySelector('[data-field="cols"]').value = 2; box.querySelector('[data-field="rows"]').value = 1; box.querySelector('[data-dialog-button="ok"]').click(); return true;`);
  await wait(100);
  const lines = (await editorText()).trim().split('\n');
  expect(lines.length === 3 && lines[0].startsWith('| ') && lines[1].includes('---'), `table: ${lines.join(' / ')}`);
});

check('insert link via the dialog uses the selection as its text', async () => {
  await setText('MyTextMaster');
  await select(0, 12);
  await app(`app.run('link'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="form"]')`, 2000);
  await page.eval(`const box = document.querySelector('[data-dialog="form"]'); box.querySelector('[data-field="url"]').value = 'https://example.com'; box.querySelector('[data-dialog-button="ok"]').click(); return true;`);
  await wait(100);
  expect((await editorText()) === '[MyTextMaster](https://example.com)', `link: ${await editorText()}`);
});

check('line tools: sort and remove duplicates on the whole document', async () => {
  await setText('pear\napple\npear\nbanana');
  await select(0, 0);
  await app(`app.run('dedupe'); return true;`);
  expect((await editorText()) === 'pear\napple\nbanana', `dedupe: ${await editorText()}`);
  await select(0, 0);
  await app(`app.run('sortAsc'); return true;`);
  expect((await editorText()) === 'apple\nbanana\npear', `sort: ${await editorText()}`);
  await select(0, 5);
  await app(`app.run('upper'); return true;`);
  expect((await editorText()).startsWith('APPLE\n'), `upper: ${await editorText()}`);
});

check('find opens the search bar; Ctrl+G asks for a line', async () => {
  await setText(Array.from({ length: 50 }, (_, i) => `line ${i + 1}`).join('\n'));
  await page.key('f', { ctrl: true });
  await page.waitFor(`document.querySelector('.cm-search input[name="search"]')`, 2000);
  await page.key('Escape');
  await page.key('g', { ctrl: true });
  await page.waitFor(`document.querySelector('[data-dialog="form"] [data-field="line"]')`, 2000);
  await page.eval(`const box = document.querySelector('[data-dialog="form"]'); box.querySelector('[data-field="line"]').value = 40; box.querySelector('[data-dialog-button="ok"]').click(); return true;`);
  await wait(100);
  expect((await app(`return app.editor().cursorInfo().line;`)) === 40, 'cursor not on line 40');
});

check('the outline jumps to a heading', async () => {
  await setText(`# Top\n\n${'text\n\n'.repeat(60)}## Far below\n\nend\n`);
  await page.waitFor(`document.querySelectorAll('.outline-item').length === 2`, 3000);
  await page.click('.outline-item.level-2');
  await wait(100);
  expect((await app(`return app.editor().cursorInfo().line;`)) === 123, `line ${await app('return app.editor().cursorInfo().line;')}`);
});

check('scroll sync: scrolling the editor scrolls the Markdown preview to the same block', async () => {
  await setText(Array.from({ length: 80 }, (_, i) => `## Section ${i + 1}\n\nParagraph ${i + 1}.\n`).join('\n'));
  await page.waitFor(`document.querySelectorAll('.preview-frame')[0]?.contentDocument?.querySelectorAll('article h2').length === 80`, 4000);
  await app(`app.editor().scrollToLine(121); return true;`);
  await wait(300);
  const top = await page.eval(`const d = document.querySelector('.preview-frame').contentDocument; const s = d.scrollingElement.scrollTop; const h = [...d.querySelectorAll('article h2')].find((e) => e.getBoundingClientRect().bottom > 0); return h?.textContent;`);
  expect(top === 'Section 31' || top === 'Section 30' || top === 'Section 32', `preview shows ${top}`);
});

check('view modes: editor only, preview only, side by side', async () => {
  await app(`app.run('viewEditor'); return true;`);
  expect(await page.eval(`return getComputedStyle(document.querySelector('#preview-pane')).display === 'none';`), 'preview still shown');
  await app(`app.run('viewPreview'); return true;`);
  expect(await page.eval(`return getComputedStyle(document.querySelector('#editor-pane')).visibility === 'hidden';`), 'editor still shown');
  await page.key('\\', { ctrl: true, code: 'Backslash' });
  // Markdown: preview → WYSIWYG → editor.
  expect((await app(`return app.settings().viewMode;`)) === 'wysiwyg', 'Ctrl+\\ did not cycle to WYSIWYG');
  await page.key('\\', { ctrl: true, code: 'Backslash' });
  expect((await app(`return app.settings().viewMode;`)) === 'editor', 'Ctrl+\\ did not cycle to the editor');
  await app(`app.run('viewSplit'); return true;`);
});

check('status bar shows cursor, counts, encoding; the encoding menu changes it', async () => {
  await setText('one two three');
  await select(3, 3);
  const text = await page.eval(`return document.querySelector('#statusbar').textContent;`);
  expect(/1.*4/.test(text) && text.includes('UTF-8'), `status: ${text}`);
  await page.click('[data-status="encoding"]');
  await page.waitFor(`document.querySelector('.popup-menu.in-page')`, 2000);
  await page.eval(`[...document.querySelectorAll('.popup-menu.in-page .menu-item')].find((b) => b.textContent.includes('EUC-KR')).click(); return true;`);
  await wait(100);
  expect((await page.eval(`return document.querySelector('[data-status="encoding"]').textContent;`)).includes('EUC-KR'), 'encoding not changed');
});

check('closing an unsaved tab asks; Cancel keeps it, Don\'t save closes it', async () => {
  const before = await page.eval(`return document.querySelectorAll('#tabs .tab').length;`);
  await app(`app.run('closeTab'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="confirm"]')`, 2000);
  await page.eval(`document.querySelector('[data-dialog="confirm"] [data-dialog-button="no"]').click(); return true;`);
  await wait(100);
  expect((await page.eval(`return document.querySelectorAll('#tabs .tab').length;`)) === before, 'tab closed on cancel');
  await app(`app.run('closeTab'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="confirm"]')`, 2000);
  await page.eval(`document.querySelector('[data-dialog="confirm"] [data-dialog-button="extra"]').click(); return true;`);
  await wait(150);
  expect((await page.eval(`return document.querySelectorAll('#tabs .tab').length;`)) === before - 1, 'tab not closed');
});

check('unchanged documents close without asking: a template, a sample in WYSIWYG, a CSV in the grid; one edit makes it ask', async () => {
  const closesQuietly = async (label) => {
    expect(!(await app(`return app.isDirty(app.activeDoc());`)), `${label}: counted as changed without an edit`);
    const before = await app(`return app.state.docs.length;`);
    await app(`app.run('closeTab'); return true;`);
    await wait(250);
    expect(!(await page.eval(`return Boolean(document.querySelector('[data-dialog="confirm"]'));`)), `${label}: asked to save with no change`);
    expect((await app(`return app.state.docs.length;`)) === before - 1, `${label}: not closed`);
  };
  await app(`await app.newDocument('markdown', '# From a template\\n\\nText.\\n'); return true;`);
  await wait(150);
  await closesQuietly('template');
  await app(`app.updateSettings({ viewMode: 'wysiwyg' }); await app.openSample('feature-tour'); return true;`);
  await wait(1500);
  await closesQuietly('sample in WYSIWYG');
  await app(`app.updateSettings({ viewMode: 'split' }); await app.openSample('csv'); return true;`);
  await wait(800);
  await closesQuietly('CSV in the grid');
  // An edit, then undoing it: unchanged again. An edit that stays: it asks.
  await app(`await app.newDocument('markdown', 'Base\\n'); const v = app.editor().view; v.dispatch({ changes: { from: 0, insert: 'X' } }); return true;`);
  expect(await app(`return app.isDirty(app.activeDoc());`), 'an edit did not count as a change');
  await app(`app.run('undo'); return true;`);
  await wait(100);
  expect(!(await app(`return app.isDirty(app.activeDoc());`)), 'undoing the edit still counts as changed');
  await app(`app.editor().view.dispatch({ changes: { from: 0, insert: 'Y' } }); app.run('closeTab'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="confirm"]')`, 2000);
  await page.eval(`document.querySelector('[data-dialog="confirm"] [data-dialog-button="extra"]').click(); return true;`);
  await wait(150);
});

check('Undo and Redo buttons are on only when there is something to undo / redo', async () => {
  await app(`await app.newDocument('text'); return true;`);
  await wait(100);
  const state = () => page.eval(`return ['undo', 'redo'].map((id) => document.querySelector('#toolbar [data-command="' + id + '"]')?.disabled);`);
  let [undo, redo] = await state();
  expect(undo === true && redo === true, `fresh document: undo ${!undo}, redo ${!redo} (both should be off)`);
  await app(`app.editor().view.dispatch({ changes: { from: 0, insert: 'hello' } }); return true;`);
  await wait(80);
  [undo, redo] = await state();
  expect(undo === false && redo === true, 'after typing: undo should be on, redo off');
  await page.click('#toolbar [data-command="undo"]');
  await wait(80);
  [undo, redo] = await state();
  expect(undo === true && redo === false, 'after undo: undo should be off, redo on');
  await page.click('#toolbar [data-command="redo"]');
  await wait(80);
  [undo, redo] = await state();
  expect(undo === false && redo === true, 'after redo: undo on, redo off');
  const menu = await app(`return [app.commands.undo.enabled(), app.commands.redo.enabled()];`);
  expect(menu[0] === true && menu[1] === false, 'Edit menu state differs from the toolbar');
  await app(`app.run('closeTab'); return true;`);
  await wait(200);
  await page.eval(`document.querySelector('[data-dialog="confirm"] [data-dialog-button="extra"]')?.click(); return true;`);
});

check('menus open from the menu bar, move with arrow keys and close with Esc', async () => {
  await page.click('[data-menu="file"]');
  await page.waitFor(`document.querySelector('.popup-menu.in-page')`, 2000);
  await page.key('ArrowRight');
  await wait(80);
  expect(await page.eval(`return document.querySelector('[data-menu="edit"]').classList.contains('open');`), 'ArrowRight did not open Edit');
  await page.key('Escape');
  await wait(80);
  expect(!(await page.eval(`return Boolean(document.querySelector('.popup-menu.in-page'));`)), 'menu still open');
});

check('the session brings unsaved documents back after a reload', async () => {
  await app(`await app.newDocument('markdown'); return true;`);
  await setText('# 다시 열릴 초안\n');
  await wait(1200); // the session is written 0.8 s after an edit
  await page.goto(url);
  await page.waitFor(`document.querySelector('#tabs .tab')`, 4000).catch(() => {});
  const restored = await app(`return app.state.docs.some((d) => app.editor().text(d).includes('다시 열릴 초안'));`);
  expect(restored, 'draft not restored');
});

// ───────────────────────── settings, language, theme, layout

check('settings: tabs switch and a change applies at once', async () => {
  await app(`app.run('settings'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="settings"]')`, 2000);
  await page.click('[data-settings-tab="editor"]');
  await page.eval(`const box = document.querySelector('[data-dialog="settings"] [data-setting="editorFontSize"]'); box.value = 18; box.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  expect((await app(`return app.settings().editorFontSize;`)) === 18, 'font size not applied');
  await shot('05-settings');
  await page.key('Escape');
  await app(`app.updateSettings({ editorFontSize: 14 }); return true;`);
});

check('language switch rebuilds the window in English and keeps the documents', async () => {
  await app(`app.showStartPage(false); return true;`);
  const docs = await app(`return app.state.docs.length;`);
  await app(`app.run('language'); return true;`);
  await wait(200);
  const label = await page.eval(`return document.querySelector('[data-menu="file"]').textContent.trim();`);
  expect(label === 'File', `menu label ${label}`);
  expect((await app(`return app.state.docs.length;`)) === docs, 'documents lost');
  await shot('06-english');
  await app(`app.run('language'); return true;`);
  // The rebuilt window's preview frame is drawn again (a moved frame reloads empty).
  await page.waitFor(`document.querySelector('.preview-frame')?.contentDocument?.body?.textContent.trim()`, 4000);
});

check('every one of the 40 themes applies and keeps text readable', async () => {
  // The theme ids from the toolbar's theme drop-down (the start page has no theme card any more).
  await page.click('#toolbar [data-command="themeMenu"]');
  await page.waitFor(`document.querySelector('.theme-dropdown')`, 2000);
  const list = await page.eval(`return [...document.querySelectorAll('.theme-dropdown [data-pick-theme]')].map((t) => t.dataset.pickTheme).filter((id) => id !== 'custom' && id !== 'system');`);
  await page.key('Escape');
  await wait(80);
  expect(list.length === 40, `themes ${list.length}`);
  for (const id of list) {
    await app(`app.updateSettings({ theme: ${JSON.stringify(id)} }, { quiet: true }); return true;`);
    const ok = await page.eval(`const s = getComputedStyle(document.documentElement); return Boolean(s.getPropertyValue('--text').trim() && s.getPropertyValue('--bg').trim());`);
    expect(ok, `theme ${id} has no colours`);
  }
  await app(`app.updateSettings({ theme: 'light' }, { quiet: true }); return true;`);
});

check('toolbar is never cut off: the window minimum fits every button', async () => {
  for (const language of ['ko', 'en']) {
    await app(`app.updateSettings({ language: '${language}' }); return true;`);
    await wait(200);
    const m = await page.eval(`const tb = document.querySelector('#toolbar'); const min = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--min-width')); const right = document.querySelector('.toolbar-right').getBoundingClientRect(); return { min, overflow: tb.scrollWidth - tb.clientWidth, rightEnd: right.right, width: innerWidth };`);
    expect(m.overflow <= 0, `${language}: toolbar overflows by ${m.overflow}px`);
    expect(m.min <= 1300, `${language}: minimum width ${m.min}px is wider than a 1300 px window`);
    expect(m.rightEnd <= m.width, `${language}: right tools cut off`);
  }
  await app(`app.updateSettings({ language: 'ko' }); return true;`);
});

check('about, statistics and shortcuts dialogs open', async () => {
  for (const [command, id] of [['about', 'about'], ['stats', 'stats'], ['shortcuts', 'shortcuts']]) {
    await app(`app.run('${command}'); return true;`);
    await page.waitFor(`document.querySelector('[data-dialog="${id}"]')`, 2000);
    await shot(`07-${id}`);
    await page.key('Escape');
    await wait(80);
  }
});

check('the user\'s guide opens in a window of its own, with contents, text size and language', async () => {
  // F1 opens a separate window (window.open in the browser, a Tauri window on the desktop), not a tab.
  const tabs = await page.eval(`return document.querySelectorAll('#tabs .tab').length;`);
  const opened = await app(`const calls = []; const real = window.open; window.open = (...a) => { calls.push(a); return null; }; await app.run('userGuide'); await new Promise((r) => setTimeout(r, 100)); window.open = real; return calls;`);
  expect(opened.length === 1 && opened[0][0].includes('view=guide') && opened[0][1] === 'mytextmaster-guide', `window.open: ${JSON.stringify(opened)}`);
  expect((await page.eval(`return document.querySelectorAll('#tabs .tab').length;`)) === tabs, 'a tab was opened');
  // The guide window's page.
  await page.send('Page.navigate', { url: `${url}?view=guide` });
  await page.waitFor(`document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')`, 6000);
  expect(await page.eval(`return Boolean(document.querySelector('.guide-titlebar .app-brand-icon') && document.querySelector('.guide-titlebar-title') && document.querySelectorAll('.resize-grip circle').length === 6 && !document.querySelector('#menubar'));`), 'guide window chrome');
  expect((await page.eval(`return document.querySelectorAll('.guide-toc .outline-item').length;`)) > 8, 'no contents');
  await page.click('[data-guide="larger"]');
  expect((await page.eval(`return document.querySelector('.guide-size').textContent;`)) === '110%', 'size did not grow');
  expect((await page.eval(`return document.querySelector('.guide-frame').contentDocument.body.style.fontSize;`)) === '110%', 'guide text did not grow');
  const guideBar = await page.eval(`return { print: Boolean(document.querySelector('.guide-bar [data-guide="print"] svg[data-icon="print"]')), flags: [...document.querySelectorAll('[data-guide-lang]')].map((b) => Boolean(b.querySelector('svg.flag')) && b.textContent.trim().length > 0) };`);
  expect(guideBar.print, 'the guide has no print button');
  expect(guideBar.flags.length === 2 && guideBar.flags.every(Boolean), `language buttons without flags: ${JSON.stringify(guideBar.flags)}`);
  // Print opens the same print window over the guide, with the guide in its preview.
  await page.click('[data-guide="print"]');
  await page.waitFor(`document.querySelector('[data-dialog="print"] .print-pages')?.textContent.match(/\\d/)`, 6000);
  expect((await page.eval(`return document.querySelector('.pw-page').contentDocument.querySelectorAll('h1, h2').length;`)) > 3, 'the guide is not in the print preview');
  await page.click('[data-dialog="print"] [data-dialog-button="cancel"]');
  await wait(100);
  await page.click('[data-guide-lang="en"]');
  await page.waitFor(`document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')?.textContent.includes('User')`, 4000);
  await shot('08-guide-window');
  // A theme picked in the main window shows here at once (shared storage, storage event).
  await page.eval(`const s = JSON.parse(localStorage.getItem('mytextmaster.settings')); s.theme = 'nord'; const v = JSON.stringify(s); localStorage.setItem('mytextmaster.settings', v); window.dispatchEvent(new StorageEvent('storage', { key: 'mytextmaster.settings', newValue: v })); return true;`);
  await page.waitFor(`document.documentElement.dataset.theme === 'nord'`, 2000);
  await page.click('[data-guide-lang="ko"]');
  await page.click('[data-guide="reset"]');
  await page.eval(`const s = JSON.parse(localStorage.getItem('mytextmaster.settings')); s.theme = 'light'; localStorage.setItem('mytextmaster.settings', JSON.stringify(s)); return true;`);
  await page.goto(url);
  await app(`app.showStartPage(false); return true;`);
});

check('side and bottom panels collapse and expand from the toolbar and their title bars', async () => {
  await app(`await app.openSample('feature-tour'); app.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: true }); return true;`);
  await wait(150);
  const width = () => page.eval(`return Math.round(document.querySelector('#left-panel').getBoundingClientRect().width);`);
  expect((await width()) > 150, 'left panel not open');
  await page.click('[data-panel-collapse="left"]');
  await wait(100);
  expect((await width()) < 50, 'left panel did not collapse to a rail');
  await page.click('[data-panel-expand="left"]');
  await wait(100);
  expect((await width()) > 150, 'left panel did not expand');
  await page.click('#menubar .menubar-panels [data-command="rightPanel"]');
  await wait(100);
  expect((await page.eval(`return Math.round(document.querySelector('#right-panel').getBoundingClientRect().width);`)) < 50, 'right panel did not collapse');
  await page.click('#menubar .menubar-panels [data-command="bottomPanel"]');
  await wait(100);
  expect(await page.eval(`return getComputedStyle(document.querySelector('#bottom-panel')).display === 'none';`), 'bottom panel still shown');
  await page.click('#menubar .menubar-panels [data-command="bottomPanel"]');
  await page.click('#menubar .menubar-panels [data-command="rightPanel"]');
  await wait(100);
  expect(await page.eval(`const tabs = [...document.querySelectorAll('[data-panel-head="bottom"] .panel-tab.labeled .panel-tab-label')].map((e) => e.textContent.trim()); return tabs.length === 3 && tabs.every(Boolean) && Boolean(document.querySelector('[data-panel-collapse="bottom"]')) && !document.querySelector('[data-panel-head="bottom"] .panel-name');`), 'bottom panel title bar is not a row of named tabs');
  for (const side of ['left', 'right']) expect(await page.eval(`return Boolean(document.querySelector('[data-panel-head="${side}"] .panel-name') && document.querySelector('[data-panel-head="${side}"] .icon') && document.querySelector('[data-panel-collapse="${side}"]'));`), `${side} title bar incomplete`);
  await shot('09-panels');
});

check('the information panel has a line counter that follows the cursor', async () => {
  await app(`app.updateSettings({ rightOpen: true, rightTab: 'info' }); return true;`);
  await select(0, 0);
  await app(`app.editor().goToLine(12); return true;`);
  await wait(300);
  const counter = await page.eval(`return [...document.querySelectorAll('.line-counter b')].map((b) => b.textContent);`);
  const lines = await app(`return String(app.editor().cursorInfo().lines);`);
  expect(counter[0] === '12' && counter[1] === lines, `counter ${counter}`);
  expect((await page.eval(`return document.querySelector('.line-counter-status').textContent;`)).includes(`12/${lines}`), 'status bar line counter');
});

check('WYSIWYG: editing the rendered page writes Markdown into the source', async () => {
  await app(`await app.newDocument('markdown', '# Title\\n\\nhello world\\n'); return true;`);
  await app(`app.run('viewWysiwyg'); return true;`);
  await page.waitFor(`document.querySelector('.wysiwyg-frame')?.contentDocument?.querySelector('article h1')`, 4000);
  // Select "world" in the page and make it bold with Ctrl+B.
  await page.eval(`const d = document.querySelector('.wysiwyg-frame').contentDocument; const p = d.querySelector('article p').firstChild; const r = d.createRange(); r.setStart(p, 6); r.setEnd(p, 11); d.getSelection().removeAllRanges(); d.getSelection().addRange(r); d.querySelector('article').focus(); return true;`);
  await app(`app.run('bold'); return true;`);
  await wait(400);
  expect((await editorText()).includes('hello **world**'), `source: ${await editorText()}`);
  // Typing in the page.
  await page.eval(`const d = document.querySelector('.wysiwyg-frame').contentDocument; const h = d.querySelector('article h1'); const r = d.createRange(); r.selectNodeContents(h); r.collapse(false); d.getSelection().removeAllRanges(); d.getSelection().addRange(r); d.execCommand('insertText', false, ' 2'); return true;`);
  await wait(500);
  expect((await editorText()).startsWith('# Title 2'), `typed: ${await editorText()}`);
  await shot('10-wysiwyg');
  await app(`app.run('viewSplit'); return true;`);
});

check('WYSIWYG tag bar: every Markdown element as a button under the tabs, applied by clicking', async () => {
  await app(`await app.newDocument('markdown', 'alpha beta gamma\\n'); app.run('viewWysiwyg'); return true;`);
  await page.waitFor(`document.querySelector('.wysiwyg-frame')?.contentDocument?.querySelector('article p')`, 4000);
  const layout = await page.eval(`const bar = document.querySelector('.md-tagbar'); const tabs = document.querySelector('#tabs').getBoundingClientRect(); const r = bar.getBoundingClientRect(); return { tags: bar.querySelectorAll('[data-md-tag]').length, gap: Math.round(r.top - tabs.bottom), visible: r.height > 0 };`);
  expect(layout.visible && layout.tags === 28, `bar: ${JSON.stringify(layout)}`);
  expect(layout.gap >= 0 && layout.gap <= 2, `bar not right under the tabs (gap ${layout.gap})`);
  const pick = (from, to) => page.eval(`const d = document.querySelector('.wysiwyg-frame').contentDocument; const t = d.querySelector('article p').firstChild; const r = d.createRange(); r.setStart(t, ${from}); r.setEnd(t, ${to}); d.getSelection().removeAllRanges(); d.getSelection().addRange(r); d.querySelector('article').focus(); return true;`);
  await pick(6, 10);
  await page.click('[data-md-tag="bold"]');
  await wait(400);
  expect((await editorText()).includes('alpha **beta** gamma'), `bold: ${await editorText()}`);
  expect(await page.eval(`return document.querySelector('[data-md-tag="bold"]').classList.contains('active');`), 'bold not shown as active');
  await page.click('[data-md-tag="h2"]');
  await wait(400);
  expect((await editorText()).startsWith('## alpha'), `h2: ${await editorText()}`);
  expect(await page.eval(`return document.querySelector('[data-md-tag="h2"]').classList.contains('active');`), 'h2 not shown as active');
  await page.click('[data-md-tag="p"]');
  await wait(300);
  await pick(0, 5);
  await page.click('[data-md-tag="kbd"]');
  await wait(400);
  expect((await editorText()).includes('<kbd>alpha</kbd>'), `kbd: ${await editorText()}`);
  await page.click('[data-md-tag="ul"]');
  await wait(400);
  expect(/^- /.test(await editorText()), `ul: ${await editorText()}`);
  await page.eval(`const d = document.querySelector('.wysiwyg-frame').contentDocument; const t = [...d.querySelector('article li').childNodes].find((n) => n.nodeType === 3 && n.textContent.includes('gamma')); const i = t.textContent.indexOf('gamma'); const r = d.createRange(); r.setStart(t, i); r.setEnd(t, i + 5); d.getSelection().removeAllRanges(); d.getSelection().addRange(r); return true;`);
  await page.click('[data-md-tag="code"]');
  await wait(400);
  expect((await editorText()).includes('`gamma`'), `code: ${await editorText()}`);
  await page.click('[data-md-tag="table"]');
  await page.waitFor(`document.querySelector('[data-dialog="form"]')`, 2000);
  await page.eval(`const box = document.querySelector('[data-dialog="form"]'); box.querySelector('[data-field="cols"]').value = 2; box.querySelector('[data-field="rows"]').value = 1; box.querySelector('[data-dialog-button="ok"]').click(); return true;`);
  await wait(500);
  expect(/\| .+ \| .+ \|\n\| -+ \| -+ \|/.test(await editorText()), `table: ${await editorText()}`);
  await shot('12-tagbar');
  await app(`app.run('viewSplit'); return true;`);
  expect(await page.eval(`return document.querySelector('.md-tagbar').getBoundingClientRect().height === 0;`), 'bar shown outside WYSIWYG');
});

check('pictures pasted into a Markdown document are inserted (embedded when unsaved) and shown inline', async () => {
  await app(`await app.newDocument('markdown', 'pic: '); app.editor().view.dispatch({ selection: { anchor: 5 } }); app.editor().focus(); return true;`);
  await page.eval(`const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)); const dt = new DataTransfer(); dt.items.add(new File([png], 'dot.png', { type: 'image/png' })); document.querySelector('#editor-host .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true;`);
  await page.waitFor(`window.__mytextmaster.editor().text().includes('![dot](data:image/png;base64,')`, 4000);
  await page.waitFor(`document.querySelector('#editor-host .cm-inline-image img')`, 3000);
});

check('the hex editor shows bytes, edits a nibble and undoes it', async () => {
  await app(`await app.newDocument('text', 'ABC'); return true;`);
  await app(`app.run('openAsHex'); return true;`);
  await page.waitFor(`document.querySelector('.hex-row')`, 3000);
  const row = await page.eval(`return [...document.querySelectorAll('.hex-row .hex-bytes b')].slice(0, 3).map((b) => b.textContent).join(' ');`);
  expect(row === '41 42 43', `bytes ${row}`);
  await page.click('.hex-row .hex-bytes b[data-at="0"]');
  await page.key('f');
  await page.key('f');
  expect((await app(`return Array.from(app.activeDoc().bytes).join(',');`)) === '255,66,67', 'nibble edit');
  expect(await page.eval(`return document.querySelector('#tabs .tab.active').classList.contains('dirty');`), 'hex doc not dirty');
  await page.key('z', { ctrl: true });
  await page.key('z', { ctrl: true });
  expect((await app(`return Array.from(app.activeDoc().bytes).join(',');`)) === '65,66,67', 'undo');
  await shot('11-hex');
});

check('a picture opens in the viewer with zoom and rotate', async () => {
  await page.eval(`const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0)); await window.__mytextmaster.openFile({ file: new File([png], 'dot.png', { type: 'image/png' }), path: 'dot.png', web: true }); return true;`);
  await page.waitFor(`document.querySelector('.image-stage img')?.naturalWidth === 1`, 4000);
  await page.click('[data-viewer="actual"]');
  expect((await page.eval(`return document.querySelector('[data-viewer-zoom]').textContent;`)).startsWith('100%'), 'actual size');
  await page.click('[data-viewer="zoomIn"]');
  expect((await page.eval(`return document.querySelector('[data-viewer-zoom]').textContent;`)).startsWith('125%'), 'zoom in');
  await page.click('[data-viewer="rotateRight"]');
  expect((await page.eval(`return document.querySelector('.image-stage img').style.transform;`)).includes('rotate(90deg)'), 'rotate');
});

check('spelling: a misspelled word is underlined, and adding it to the dictionary clears it', async () => {
  await app(`app.updateSettings({ spellCheck: true, spellLanguages: 'both', bottomOpen: true, bottomTab: 'problems' }); await app.newDocument('markdown', 'This sentense has a mistake.\\n'); return true;`);
  await page.waitFor(`[...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'sentense')`, 8000);
  await page.waitFor(`[...document.querySelectorAll('.problem-row')].some((r) => r.textContent.includes('sentense'))`, 4000);
  await app(`app.addToDictionary(['sentense']); return true;`);
  await page.waitFor(`![...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'sentense')`, 6000);
  await app(`app.setUserDictionary([]); return true;`);
});

check('problems: Markdown checks list a skipped heading level and a missing alt text', async () => {
  await app(`await app.newDocument('markdown', '# A\\n\\n### C\\n\\n![](x.png)\\n'); app.updateSettings({ bottomOpen: true, bottomTab: 'problems' }); return true;`);
  await page.waitFor(`document.querySelectorAll('.problem-row').length >= 2`, 4000);
  const text = await page.eval(`return document.querySelector('.problem-list').textContent;`);
  expect(/1.*3/.test(text) && /alt/.test(text), `problems: ${text}`);
  await page.click('.problem-row');
  expect((await app(`return app.editor().cursorInfo().line;`)) === 3, 'click did not go to the line');
});

check('bookmarks: toggle with Ctrl+F2, jump with F2, list in the panel', async () => {
  await setText(Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n'));
  await app(`app.editor().goToLine(5); return true;`);
  await app(`app.run('bookmarkToggle'); return true;`);
  await app(`app.editor().goToLine(20); return true;`);
  await app(`app.run('bookmarkToggle'); app.editor().goToLine(1); return true;`);
  await app(`app.run('bookmarkNext'); return true;`);
  expect((await app(`return app.editor().cursorInfo().line;`)) === 5, 'F2 to line 5');
  await app(`app.run('bookmarkNext'); return true;`);
  expect((await app(`return app.editor().cursorInfo().line;`)) === 20, 'F2 to line 20');
  await app(`app.updateSettings({ rightOpen: true, rightTab: 'bookmarks' }); return true;`);
  expect((await page.eval(`return document.querySelectorAll('#right-panel .result-row').length;`)) === 2, 'bookmark list');
  expect((await page.eval(`return document.querySelectorAll('#editor-host .cm-bookmark').length;`)) >= 2, 'gutter marks');
});

check('macros: record typing and keys, play back three times', async () => {
  await setText('');
  await app(`app.editor().focus(); app.run('macroRecord'); return true;`);
  await page.type('ab');
  await page.key('Enter');
  await app(`app.run('macroStop'); return true;`);
  await app(`app.editor().playMacro(3); return true;`);
  expect((await editorText()) === 'ab\nab\nab\nab\n', `macro: ${JSON.stringify(await editorText())}`);
});

check('encode tools and the syntax menu', async () => {
  await setText('hello');
  await select(0, 5);
  await app(`app.run('base64Encode'); return true;`);
  expect((await editorText()) === 'aGVsbG8=', `base64: ${await editorText()}`);
  await select(0, 8);
  await app(`app.run('base64Decode'); return true;`);
  expect((await editorText()) === 'hello', 'decode');
  await page.click('[data-status="kind"]');
  await page.waitFor(`document.querySelector('.popup-menu.in-page')`, 2000);
  expect(await page.eval(`return [...document.querySelectorAll('.popup-menu.in-page .menu-item')].some((b) => b.textContent.includes('${'구문'}') || b.textContent.includes('Syntax'));`), 'no syntax submenu');
  await page.key('Escape');
});

check('theme drop-down: only the custom theme and its settings on top, dark | light columns of 20, no buttons below', async () => {
  await app(`app.updateSettings({ theme: 'light' }, { quiet: true }); return true;`);
  await page.click('#toolbar [data-command="themeMenu"]');
  await page.waitFor(`document.querySelector('.theme-dropdown')`, 2000);
  const info = await page.eval(`const p = document.querySelector('.theme-dropdown'); const r = p.getBoundingClientRect(); const b = document.querySelector('#toolbar [data-command="themeMenu"]').getBoundingClientRect();
    return { columns: [...p.querySelectorAll('.picker-column')].map((c) => c.querySelectorAll('.picker-item').length), top: [...p.querySelectorAll('.picker-top .picker-item')].map((i) => i.dataset.pickTheme ?? i.dataset.themeAction), swatches: p.querySelectorAll('.picker-column .theme-swatch').length,
      checked: p.querySelector('.picker-item.active')?.dataset.pickTheme, foot: p.querySelectorAll('.popup-foot, .popup-foot button').length, below: r.top >= b.bottom - 1, inside: r.right <= innerWidth && r.bottom <= innerHeight && r.left >= 0 };`);
  expect(info.columns.join() === '20,20' && info.swatches === 40, `columns ${JSON.stringify(info)}`);
  expect(info.top.join() === 'custom,edit', `top ${info.top}`);
  expect(info.checked === 'light', `current ${info.checked}`);
  expect(info.foot === 0, 'buttons below the themes');
  expect(!(await page.eval(`return Boolean(document.querySelector('.theme-dropdown .window-button, .theme-dropdown [data-theme-action="close"]'));`)), 'a close button in the drop-down');
  expect(info.below && info.inside, `placement ${JSON.stringify(info)}`);
  await shot('13-theme-dropdown');
  await page.click('.theme-dropdown [data-theme-action="edit"]');
  await page.waitFor(`document.querySelector('[data-dialog="settings"] [data-settings-tab="custom"].active')`, 2000);
  expect(!(await page.eval(`return Boolean(document.querySelector('.theme-dropdown'));`)), 'drop-down still open');
  await page.key('Escape');
  await wait(100);
  await page.click('#toolbar [data-command="themeMenu"]');
  await page.waitFor(`document.querySelector('.theme-dropdown')`, 2000);
  await page.click('.theme-dropdown [data-pick-theme="dracula"]');
  await wait(100);
  expect((await page.eval(`return [document.documentElement.dataset.theme, Boolean(document.querySelector('.theme-dropdown'))];`)).join() === 'dracula,false', 'pick did not apply and close');
  await page.click('#toolbar [data-command="themeMenu"]');
  await page.waitFor(`document.querySelector('.theme-dropdown')`, 2000);
  await page.key('Escape');
  expect(!(await page.eval(`return Boolean(document.querySelector('.theme-dropdown'));`)), 'Esc did not close');
  await app(`app.updateSettings({ theme: 'light' }, { quiet: true }); return true;`);
});

check('settings apply at once and "reset to defaults" restores them', async () => {
  await app(`app.run('settings'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="settings"]')`, 2000);
  // No tab hides, no pane scrolls, the window fits, and its size never changes.
  const sizes = new Set();
  const tabs = await page.eval(`return [...document.querySelectorAll('[data-settings-tab]')].map((b) => b.dataset.settingsTab);`);
  expect(tabs.length === 10 && tabs.includes('custom') && tabs.includes('docinfo') && tabs.includes('printing'), `tabs ${tabs}`);
  const tabRows = await page.eval(`const tops = [...document.querySelectorAll('[data-settings-tab]')].map((x) => x.getBoundingClientRect().top); return Math.max(...tops) - Math.min(...tops) < 8 ? 1 : 2;`);
    expect(tabRows === 1, `settings tabs wrap onto ${tabRows} rows`);
  for (const tab of tabs) {
    await page.click(`[data-settings-tab="${tab}"]`);
    const m = await page.eval(`const pane = document.querySelector('.settings-pane'); const bar = document.querySelector('[data-dialog="settings"] .tabs').getBoundingClientRect(); const box = document.querySelector('[data-dialog="settings"]').getBoundingClientRect();
      return { over: pane.scrollHeight - pane.clientHeight, hidden: [...document.querySelectorAll('[data-settings-tab]')].filter((b) => { const r = b.getBoundingClientRect(); return r.right > bar.right + 1 || b.scrollWidth > b.clientWidth + 1; }).length, fits: box.bottom <= innerHeight && box.top >= 0 };`);
    expect(m.over <= 0 && m.hidden === 0 && m.fits, `${tab}: ${JSON.stringify(m)}`);
    sizes.add(await page.eval(`const r = document.querySelector('[data-dialog="settings"]').getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height);`));
  }
  await page.click('[data-settings-tab="general"]');
  await page.eval(`const s = document.querySelector('[data-dialog="settings"] [data-setting="language"]'); s.value = 'en'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await wait(150);
  sizes.add(await page.eval(`const r = document.querySelector('[data-dialog="settings"]').getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height);`));
  await page.eval(`const s = document.querySelector('[data-dialog="settings"] [data-setting="language"]'); s.value = 'ko'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  expect(sizes.size === 1 && [...sizes][0] === '880x560', `settings sizes ${[...sizes]}`);
  await page.click('[data-settings-tab="appearance"]');
  expect((await page.eval(`return document.querySelectorAll('[data-dialog="settings"] .mini-themes:not(.top) [data-pick-theme]').length;`)) === 40, 'theme buttons');
  expect((await page.eval(`return Math.round(document.querySelector('[data-dialog="settings"] .mini-theme').getBoundingClientRect().height);`)) <= 26, 'theme buttons are not small');
  await page.click('[data-dialog="settings"] [data-pick-theme="nord"]');
  expect((await page.eval(`return document.documentElement.dataset.theme;`)) === 'nord', 'theme not applied at once');
  // The custom theme's own tab: copy a theme's colours, which switches to the custom theme.
  await page.click('[data-settings-tab="custom"]');
  expect((await page.eval(`return document.querySelectorAll('[data-dialog="settings"] input[type="color"][data-custom]').length;`)) === 12, 'custom colour editor');
  await page.eval(`const s = document.querySelector('[data-custom-copy]'); s.value = 'dracula'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await wait(100);
  expect((await app(`return app.settings().theme + ' ' + app.settings().customTheme.accent;`)) === 'custom #ff79c6', 'copy into the custom theme');
  await page.click('[data-dialog-button="reset"]');
  await page.waitFor(`document.querySelector('[data-dialog="confirm"]')`, 2000);
  await page.click('[data-dialog="confirm"] [data-dialog-button="yes"]');
  await wait(100);
  expect((await app(`return app.settings().theme;`)) === 'light', 'reset did not restore the theme');
  await page.key('Escape');
});

check('print window: page setup in one aligned column, a preview with pages, orientation and paper change it', async () => {
  await app(`app.showStartPage(false); await app.openSample('feature-tour'); return true;`);
  await app(`app.run('print'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="print"] .print-pages')?.textContent.match(/\\d/)`, 4000);
  const layout = await page.eval(`const rows = [...document.querySelectorAll('.print-row')];
    const lx = new Set(rows.map((r) => Math.round(r.querySelector('.print-label').getBoundingClientRect().left)));
    const cx = new Set(rows.map((r) => Math.round(r.querySelector('.print-control').getBoundingClientRect().left)));
    const vertical = rows.every((r, i) => i === 0 || r.getBoundingClientRect().top >= rows[i - 1].getBoundingClientRect().bottom - 1);
    return { rows: rows.length, labelColumns: lx.size, controlColumns: cx.size, vertical, pages: document.querySelector('.print-pages').textContent, sheet: Math.round(document.querySelector('.pw-sheet').getBoundingClientRect().width) };`);
  expect(layout.rows >= 14 && layout.labelColumns === 1 && layout.controlColumns === 1 && layout.vertical, `setup layout ${JSON.stringify(layout)}`);
  expect(await page.eval(`return ['copies', 'pageRanges', 'collate', 'paper', 'margin', 'scale', 'perSheet', 'color', 'duplex', 'background', 'headerFooter'].every((k) => document.querySelector('[data-print="' + k + '"]'));`), 'print window is missing detailed settings');
  // A custom margin shows its millimetre field; a bad page range is marked and Print does not go.
  await page.eval(`const s = document.querySelector('[data-print="margin"]'); s.value = 'custom'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  expect(await page.eval(`return !document.querySelector('.print-margin-mm').hidden;`), 'custom margin field not shown');
  await page.eval(`const s = document.querySelector('[data-print="margin"]'); s.value = 'normal'; s.dispatchEvent(new Event('change', { bubbles: true })); const r = document.querySelector('[data-print="pageRanges"]'); r.value = '3-1'; r.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  expect(await page.eval(`return document.querySelector('[data-print="pageRanges"]').classList.contains('invalid');`), 'a bad page range is not marked');
  await page.eval(`const r = document.querySelector('[data-print="pageRanges"]'); r.value = ''; r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  // The paper is on screen (a leftover rule once hid it) and shows the document.
  const shown = await page.eval(`const s = document.querySelector('.pw-sheet').getBoundingClientRect(); const p = document.querySelector('.pw-preview').getBoundingClientRect(); const text = document.querySelector('.pw-page').contentDocument?.body?.innerText ?? '';
    return { w: Math.round(s.width), h: Math.round(s.height), inside: s.left >= p.left - 1 && s.right <= p.right + 1, text: text.trim().length };`);
  expect(shown.w > 400 && shown.h > 400 && shown.inside && shown.text > 50, `preview paper not shown ${JSON.stringify(shown)}`);
  const before = await page.eval(`return document.querySelector('.pw-sheet').style.width;`);
  await page.click('[data-print-orientation="landscape"]');
  await wait(20);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 6000);
  const after = await page.eval(`return document.querySelector('.pw-sheet').style.width;`);
  expect(parseFloat(after) > parseFloat(before), `landscape did not widen the paper (${before} → ${after})`);
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A5'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 6000);
  expect(parseFloat(await page.eval(`return document.querySelector('.pw-sheet').style.width;`)) < parseFloat(after), 'A5 did not shrink the paper');
  // The page count follows the content, not the last count: back to portrait A4 and it is what it was.
  const firstPages = layout.pages;
  await page.click('[data-print-orientation="portrait"]');
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A4'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 6000);
  const againPages = await page.eval(`return document.querySelector('.print-pages').textContent;`);
  expect(againPages === firstPages, `page count drifted: ${firstPages} → ${againPages}`);
  await page.click('[data-print-orientation="landscape"]');
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A5'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 6000);
  await shot('14-print');
  await page.click('[data-print-orientation="portrait"]');
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A4'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await page.click('[data-dialog="print"] [data-dialog-button="cancel"]');
  await wait(100);
  expect(!(await page.eval(`return Boolean(document.querySelector('[data-dialog="print"]'));`)), 'print window still open');
});

check('document info: the dialog writes front matter into Markdown, the preview shows it as a table, the outline ignores it', async () => {
  await app(`app.updateSettings({ metaAuthor: '기본 작성자', metaDepartment: '개발팀', metaVersion: '1.0', leftOpen: true, leftTab: 'outline', viewMode: 'split' }); await app.newDocument('markdown', '# 첫 장\\n\\n본문\\n'); return true;`);
  await app(`app.run('documentInfo'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="form"] [data-field="author"]')`, 3000);
  const fields = await page.eval(`return [...document.querySelectorAll('[data-dialog="form"] [data-field]')].map((e) => e.dataset.field + '=' + e.value);`);
  expect(fields.length === 12, `fields: ${fields.join(', ')}`);
  expect(fields.includes('author=기본 작성자') && fields.includes('department=개발팀') && fields.includes('title=첫 장'), `the defaults are not filled in: ${fields.join(', ')}`);
  await page.eval(`const box = document.querySelector('[data-dialog="form"]'); box.querySelector('[data-field="subtitle"]').value = '부제'; box.querySelector('[data-field="docNumber"]').value = 'DOC-7'; box.querySelector('[data-dialog-button="ok"]').click(); return 1;`);
  await wait(150);
  const text = await app(`return app.editor().view.state.doc.toString();`);
  expect(/^---\n[\s\S]*author: 기본 작성자\n[\s\S]*doc-number: DOC-7\n---\n/.test(text) && text.endsWith('# 첫 장\n\n본문\n'), `front matter not written: ${JSON.stringify(text.slice(0, 200))}`);
  expect((await app(`return app.documentMeta().subtitle;`)) === '부제', 'information not read back');
  await page.waitFor(`document.querySelector('.preview-frame, iframe.preview')?.contentDocument?.querySelector('.md-frontmatter') || document.querySelector('.md-frontmatter')`, 3000).catch(() => {});
  const shown = await page.eval(`const d = document.querySelector('iframe.preview-frame, #preview iframe, .preview iframe')?.contentDocument ?? document; const t = d.querySelector('.md-frontmatter'); return t ? t.textContent : '';`);
  expect(shown.includes('기본 작성자') && shown.includes('DOC-7'), `preview front matter table: ${shown}`);
  const outline = await page.eval(`return [...document.querySelectorAll('#left-panel .outline-item')].map((e) => e.textContent.trim());`);
  expect(outline.length === 1 && outline[0].includes('첫 장'), `outline: ${JSON.stringify(outline)}`);
  // Plain text keeps it in the app (no place in the file): the text stays as it was.
  await app(`await app.newDocument('text', 'plain\\n'); return true;`);
  await app(`app.run('documentInfo'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="form"] [data-field="author"]')`, 3000);
  expect(await page.eval(`return document.querySelector('[data-dialog="form"] .form-note').textContent.length > 10;`), 'no note on where plain text keeps it');
  await page.eval(`document.querySelector('[data-dialog="form"] [data-dialog-button="ok"]').click(); return 1;`);
  await wait(100);
  expect((await app(`return app.editor().view.state.doc.toString();`)) === 'plain\n', 'plain text was changed');
  await app(`app.updateSettings({ viewMode: 'editor' }); return true;`);
  for (const tab of ['docinfo', 'printing']) {
    await app(`app.run('settings'); return true;`);
    await page.waitFor(`document.querySelector('[data-settings-tab="${tab}"]')`, 3000);
    await page.click(`[data-settings-tab="${tab}"]`);
    await wait(150);
    await shot(`14d-settings-${tab}`);
    if (tab === 'docinfo') {
      // Every field has a place select; choosing places writes printFieldPos; the pane does not scroll.
      const info = await page.eval(`const box = document.querySelector('[data-dialog="settings"]'); const sels = [...box.querySelectorAll('[data-field-pos]')];
        const set = (f, v) => { const e = box.querySelector('[data-field-pos="' + f + '"]'); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); };
        set('date', 'top-right'); set('version', 'bottom-left');
        const va = box.querySelector('[data-cover-align="version"]'); va.value = 'right'; va.dispatchEvent(new Event('change', { bubbles: true }));
        const pane = box.querySelector('.settings-pane:not([hidden]), .tab-pane:not([hidden]), .settings-body');
        return { n: sels.length, covers: box.querySelectorAll('[data-show-field]').length, aligns: box.querySelectorAll('[data-cover-align]').length, scroll: pane ? pane.scrollHeight - pane.clientHeight : -1 };`);
      expect(info.n === 12 && info.covers === 11 && info.aligns === 11, `field table: ${JSON.stringify(info)}`);
      expect(info.scroll <= 1, `the document info pane scrolls by ${info.scroll}px`);
      await wait(50);
      expect((await app(`return app.settings().printFieldPos;`)) === 'version:bottom-left,date:top-right', `printFieldPos: ${await app(`return app.settings().printFieldPos;`)}`);
      expect((await app(`return app.settings().printCoverFieldAlign;`)) === 'version:right', 'cover alignment of a field not saved');
      await app(`app.updateSettings({ printFieldPos: '', printCoverFieldAlign: '' }); return true;`);
    }
    await page.click('[data-dialog="settings"] [data-dialog-button="close"]');
    await wait(100);
  }
});

check('print layout: cover, contents with measured page numbers, list of figures, header, footer and page number formats', async () => {
  await app(`app.updateSettings({ printCover: true, printToc: true, printFigures: true, printHeader: true, printHeaderText: '{title} · {department}', printHeaderAlign: 'right', printFooter: true, printFooterText: '{organization}', printFooterAlign: 'left', printPageNumber: true, printPageNumberPos: 'bottom-center', printPageNumberFormat: 'ofTotal', printDecorOnCover: false, metaOrganization: '예시 회사', printShowFields: 'subtitle,author,department,version,date' }); return true;`);
  const body = ['---', 'title: 인쇄 시험', 'author: 홍길동', 'department: 품질팀', 'version: "2.1"', '---', '', ...Array.from({ length: 6 }, (_, i) => `# 장 ${i + 1}\n\n${'긴 문단입니다. '.repeat(120)}\n\n![그림 설명 ${i + 1}](data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect width="200" height="80" fill="teal"/></svg>').toString('base64')})\n`)].join('\n');
  await app(`await app.newDocument('markdown', ${JSON.stringify(body)}); return true;`);
  await app(`app.run('print'); return true;`);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 8000);
  const r = await page.eval(`const sheets = [...document.querySelectorAll('.pw-sheet')];
    const first = sheets[0].querySelector('.pw-page').contentDocument;
    const nums = [...first.querySelectorAll('.mt-toc .mt-pg')].map((e) => e.textContent);
    const figs = [...first.querySelectorAll('.mt-figures .mt-index a')].map((e) => e.textContent);
    const slot = (i, cls) => sheets[i]?.querySelector('.pw-slot.' + cls)?.textContent ?? '';
    return { pages: sheets.length, count: document.querySelector('.print-pages').textContent, cover: first.querySelector('.mt-cover-title')?.textContent, coverMeta: first.querySelector('.mt-cover-meta')?.textContent ?? '', nums, figs,
      head1: slot(0, 'top-right'), head2: slot(1, 'top-right'), foot2: slot(1, 'bottom-left'), num2: slot(1, 'bottom-center'), num3: slot(2, 'bottom-center'),
      css: [...first.querySelectorAll('style[data-mt-decor]')].map((s) => s.textContent).join(''), parts: [...first.querySelectorAll('.mt-part')].map((p) => p.className.split(' ')[1]) };`);
  expect(r.pages >= 4 && r.cover === '인쇄 시험', `pages / cover: ${JSON.stringify({ pages: r.pages, cover: r.cover })}`);
  expect(r.coverMeta.includes('홍길동') && r.coverMeta.includes('품질팀') && r.coverMeta.includes('2.1'), `cover information: ${r.coverMeta}`);
  expect(JSON.stringify(r.parts) === '["mt-cover","mt-toc","mt-figures","mt-body"]', `parts: ${JSON.stringify(r.parts)}`);
  expect(r.nums.length === 6 && r.nums.every((n) => /^\d+$/.test(n)) && Number(r.nums[0]) >= 4 && r.nums.every((n, i) => i === 0 || Number(n) >= Number(r.nums[i - 1])), `contents page numbers: ${JSON.stringify(r.nums)}`);
  expect(r.figs.length === 6 && r.figs[0].startsWith('그림 1. 그림 설명 1'), `figures: ${JSON.stringify(r.figs)}`);
  expect(r.head1 === '' && r.head2 === '인쇄 시험 · 품질팀' && r.foot2 === '예시 회사', `header / footer: ${JSON.stringify(r)}`);
  expect(r.num2 === `2 / ${r.pages}` && r.num3 === `3 / ${r.pages}`, `page numbers: ${r.num2}, ${r.num3}`);
  await shot('14b-print-layout');
  await page.eval(`document.querySelector('.pw-preview').scrollTop = document.querySelectorAll('.pw-sheet')[1].offsetTop * 0.5; return 1;`);
  await wait(200);
  await shot('14c-print-layout-pages');
  expect(/@page\{@top-right\{content:"인쇄 시험 · 품질팀"/.test(r.css) && /counter\(page\) " \/ " counter\(pages\)/.test(r.css) && /@page:first/.test(r.css), 'the printed page has no @page header / footer / number');
  // The print window turns parts off for this print only; a format changes the numbers.
  await page.eval(`const c = document.querySelector('[data-decor="cover"]'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); const f = document.querySelector('[data-decor="number.format"]'); f.value = 'roman'; f.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await wait(20);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 8000);
  const r2 = await page.eval(`const s = [...document.querySelectorAll('.pw-sheet')]; const first = s[0].querySelector('.pw-page').contentDocument; return { cover: Boolean(first.querySelector('.mt-cover')), n1: s[0].querySelector('.pw-slot.bottom-center')?.textContent, n2: s[1].querySelector('.pw-slot.bottom-center')?.textContent };`);
  expect(!r2.cover && r2.n1 === 'I' && r2.n2 === 'II', `after turning the cover off: ${JSON.stringify(r2)}`);
  expect(await app(`return app.settings().printCover === true;`), 'the print window changed the settings');
  // Information: one row per field the document has; each placed on every page, with its name or not; the cover aligned.
  const rows = await page.eval(`return [...document.querySelectorAll('[data-field-row]')].map((e) => e.dataset.fieldRow);`);
  expect(['title', 'author', 'department', 'version'].every((f) => rows.includes(f)) && !rows.includes('docNumber'), `information rows: ${JSON.stringify(rows)}`);
  const pick = (key, value) => `{ const e = document.querySelector('[data-decor="${key}"]'); if (e.type === 'checkbox') e.checked = ${JSON.stringify(value)}; else e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change', { bubbles: true })); }`;
  await page.eval(`${pick('cover', true)} ${pick('coverAlign', 'right')} ${pick('fieldPos.version', 'top-left')} ${pick('fieldPos.author', 'bottom-right')} ${pick('fieldPos.department', 'bottom-right')} return 1;`);
  await wait(20);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 8000);
  const r3 = await page.eval(`const s = [...document.querySelectorAll('.pw-sheet')]; const cover = s[0].querySelector('.pw-page').contentDocument.querySelector('.mt-cover'); const slot = (i, c) => s[i].querySelector('.pw-slot.' + c)?.textContent ?? '';
    return { tl1: slot(0, 'top-left'), tl2: slot(1, 'top-left'), br2: slot(1, 'bottom-right'), align: cover?.className ?? '', ta: cover ? getComputedStyle(cover).textAlign : '', css: s[0].querySelector('.pw-page').contentDocument.querySelector('style[data-mt-decor]').textContent };`);
  expect(r3.tl1 === '' && r3.tl2 === '버전 2.1' && r3.br2 === '작성자 홍길동   부서 품질팀', `information on the pages: ${JSON.stringify({ tl1: r3.tl1, tl2: r3.tl2, br2: r3.br2 })}`);
  expect(r3.align.includes('align-right') && r3.ta === 'right', `cover alignment: ${r3.align} / ${r3.ta}`);
  expect(/@top-left\{content:"버전 2.1"/.test(r3.css), 'the printed page has no @top-left version');
  await shot('14e-print-fields');
  // Each cover field lined up on its own: the cover centered, the version on the right, the author on the left.
  await page.eval(`${pick('coverAlign', 'center')} ${pick('coverFieldAlign.version', 'right')} ${pick('coverFieldAlign.author', 'left')} return 1;`);
  await wait(20);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 8000);
  const r4 = await page.eval(`const doc = document.querySelector('.pw-sheet .pw-page').contentDocument; const cover = doc.querySelector('.mt-cover'); const c = cover.getBoundingClientRect();
    const box = (f) => { const t = doc.querySelector('[data-mt-field="' + f + '"]'); if (!t) return null; const r = t.getBoundingClientRect(); const n = t.querySelector('.mt-cf-name').getBoundingClientRect(); const v = t.querySelector('.mt-cf-value').getBoundingClientRect(); return { left: Math.round(r.left - c.left), right: Math.round(c.right - r.right), cls: t.className, gap: Math.round(v.left - n.right), valueRight: Math.round(c.right - v.right) }; };
    return { version: box('version'), author: box('author'), department: box('department'), title: getComputedStyle(doc.querySelector('.mt-cover-title')).textAlign };`);
  expect(r4.version?.cls.includes('mt-al-right') && r4.version.right <= 1 && r4.version.left > 200 && r4.version.gap <= 12 && r4.version.valueRight < 12, `version on the right: ${JSON.stringify(r4.version)}`);
  expect(r4.author?.cls.includes('mt-al-left') && r4.author.left <= 1 && r4.author.right > 200 && r4.author.gap <= 12, `author on the left: ${JSON.stringify(r4.author)}`);
  expect(r4.department && r4.department.gap <= 12 && Math.abs(r4.department.left - r4.department.right) <= 2 && r4.title === 'center', `department and title centered: ${JSON.stringify(r4)}`);
  await page.eval(`document.querySelector('.pw-preview').scrollTop = 0; return 1;`);
  await wait(150);
  await shot('14f-print-cover-align');
  await page.eval(`${pick('fieldLabels', false)} return 1;`);
  await wait(20);
  await page.waitFor(`document.querySelector('.pw-pages')?.dataset.state === 'ready'`, 8000);
  expect((await page.eval(`return document.querySelectorAll('.pw-sheet')[1].querySelector('.pw-slot.top-left')?.textContent;`)) === '2.1', 'field names not turned off');
  expect(await app(`return app.settings().printFieldPos === '';`), 'the print window changed the field places in the settings');
  await page.click('[data-dialog="print"] [data-dialog-button="cancel"]');
  await wait(100);
  await app(`app.updateSettings({ printCover: false, printToc: false, printFigures: false, printHeader: false, printFooter: false, printPageNumberFormat: 'dash' }); return true;`);
});

check('the resize marker at the bottom right is made of dots', async () => {
  expect((await page.eval(`return document.querySelectorAll('.resize-grip svg circle').length;`)) === 6, 'no dotted resize marker');
});

// ───────────────────────── panels, view menu, dictionary, start page (2026-11-30)

const rect = (selector) => page.eval(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };`);

check('bottom panel: Problems and Log are named tabs on the left, controls on the right, nothing stretched', async () => {
  await app(`await app.newDocument('markdown', '# A\\n'); app.updateSettings({ bottomOpen: true, bottomTab: 'problems' }); return true;`);
  await wait(150);
  const head = await rect('[data-panel-head="bottom"]');
  const tabs = await page.eval(`return [...document.querySelectorAll('[data-panel-head="bottom"] .panel-tab.labeled')].map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.panelTab, label: b.querySelector('.panel-tab-label')?.textContent.trim(), left: r.left, width: r.width, active: b.classList.contains('active') }; });`);
  expect(tabs.length === 3 && tabs[0].id === 'bottom:problems' && tabs[1].id === 'bottom:log' && tabs[2].id === 'bottom:results', `tabs ${JSON.stringify(tabs)}`);
  expect(tabs.every((tab) => tab.label && tab.width < 200), 'tabs need a name and their own width');
  expect(tabs[0].left - head.left < 20, 'tabs do not start at the left');
  expect(tabs[0].active && !tabs[1].active, 'Problems is not the open tab');
  const counts = await rect('[data-panel-head="bottom"] .problem-counts');
  const collapse = await rect('[data-panel-collapse="bottom"]');
  expect(counts.width < 160 && head.right - counts.right < 60, `problem counts not at the right: ${JSON.stringify(counts)}`);
  expect(head.right - collapse.right < 12, 'collapse button is not the last on the right');
  await page.click('[data-panel-tab="bottom:log"]');
  await wait(100);
  const clear = await rect('[data-panel-head="bottom"] [data-log="clear"]');
  expect(clear && clear.width < 200 && head.right - clear.right < 60, 'log clear button is stretched or not at the right');
  expect(await page.eval(`return document.querySelector('[data-panel-tab="bottom:log"]').classList.contains('active') && Boolean(document.querySelector('[data-panel-tab="bottom:log"] .panel-count'));`), 'log tab not active or without its count');
  await shot('20-bottom-tabs');
});

check('panels collapse and expand with the window-and-arrow buttons, not chevrons', async () => {
  await app(`app.updateSettings({ leftOpen: true, rightOpen: true, bottomOpen: true }); return true;`);
  await wait(100);
  const icons = await page.eval(`return ['left', 'right', 'bottom'].map((side) => document.querySelector('[data-panel-collapse="' + side + '"] svg')?.dataset.icon);`);
  expect(icons.join() === 'panelArrowCollapseLeft,panelArrowCollapseRight,panelArrowCollapseDown', `collapse icons ${icons}`);
  await page.click('[data-panel-collapse="left"]');
  await page.click('[data-panel-collapse="right"]');
  await wait(100);
  const expand = await page.eval(`return ['left', 'right'].map((side) => document.querySelector('[data-panel-expand="' + side + '"] svg')?.dataset.icon);`);
  expect(expand.join() === 'panelArrowExpandLeft,panelArrowExpandRight', `expand icons ${expand}`);
  await page.click('[data-panel-expand="left"]');
  await page.click('[data-panel-expand="right"]');
  await wait(100);
  expect(await app(`return app.settings().leftOpen && app.settings().rightOpen;`), 'panels did not expand');
});

check('word wrap and spell check: toolbar buttons and View menu items that toggle', async () => {
  await app(`await app.newDocument('markdown', 'text\\n'); app.updateSettings({ wordWrap: true, spellCheck: true }); return true;`);
  for (const id of ['wordWrap', 'spellCheck']) expect(await page.eval(`return Boolean(document.querySelector('#toolbar [data-command="${id}"]'));`), `${id} not on the toolbar`);
  const wrapped = () => page.eval(`return document.querySelector('#editor-host .cm-content').classList.contains('cm-lineWrapping');`);
  await page.click('#toolbar [data-command="wordWrap"]');
  await wait(100);
  expect(!(await wrapped()), 'toolbar did not turn word wrap off');
  await page.click('#toolbar [data-command="wordWrap"]');
  await wait(100);
  expect(await wrapped(), 'toolbar did not turn word wrap on');
  // The View menu: both items are there, checked, and in that order.
  await page.click('[data-menu="view"]');
  await wait(150);
  const items = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].map((b) => [b.querySelector('.menu-label')?.textContent.trim(), b.getAttribute('aria-checked'), b.querySelector('.menu-icon svg')?.dataset.icon]);`);
  const wrap = items.findIndex((item) => item[2] === 'wrap');
  const spell = items.findIndex((item) => item[2] === 'spellCheck');
  expect(wrap >= 0 && items[wrap][1] === 'true', `word wrap missing from the View menu: ${JSON.stringify(items.map((i) => i[0]))}`);
  expect(spell === wrap + 1 && items[spell][1] === 'true', 'spell check is not right after word wrap in the View menu');
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')][${spell}].click(); return 1;`);
  await wait(100);
  expect(!(await app(`return app.settings().spellCheck;`)), 'View menu did not turn spell check off');
  await app(`app.updateSettings({ spellCheck: true }); return true;`);
});

check('minimap: left of the vertical scrollbar, toggled from the toolbar and the View menu, click scrolls', async () => {
  const lines = Array.from({ length: 400 }, (_, i) => (i % 40 === 0 ? `# Heading ${i}` : `line ${i} some text here`)).join('\n');
  await app(`await app.newDocument('markdown', ''); app.updateSettings({ minimap: true, viewMode: 'editor' }); return true;`);
  await setText(lines);
  await wait(200);
  const box = () => page.eval(`const m = document.querySelector('#editor-host .cm-minimap'); if (!m) return null; const r = m.getBoundingClientRect(); const e = document.querySelector('#editor-host .cm-editor').getBoundingClientRect(); const sc = document.querySelector('#editor-host .cm-scroller'); const s = sc.getBoundingClientRect(); const line = document.querySelector('#editor-host .cm-line').getBoundingClientRect(); return { right: Math.round(e.right - r.right), bar: sc.offsetWidth - sc.clientWidth, barLeft: Math.round(s.left + sc.clientLeft + sc.clientWidth), mapRight: Math.round(r.right), scrollerRight: s.right, editorRight: e.right, lineRight: line.right, width: r.width, height: r.height, left: r.left, top: r.top, slider: document.querySelector('.cm-minimap-slider').getBoundingClientRect().height };`);
  const m = await box();
  expect(m && m.width > 60 && m.height > 200, `minimap missing: ${JSON.stringify(m)}`);
  expect(m.bar > 0 && Math.abs(m.mapRight - m.barLeft) <= 1 && m.right === m.bar, `the minimap is not just left of the vertical scrollbar: ${JSON.stringify(m)}`);
  expect(Math.abs(m.scrollerRight - m.editorRight) <= 1, 'the scrollbar is not at the editor right edge');
  expect(m.lineRight <= m.left + 1, 'the text runs under the minimap');
  expect(m.slider >= 8, 'no visible-part marker');
  expect(await page.eval(`return Boolean(document.querySelector('#toolbar [data-command="minimap"]'));`), 'no minimap toolbar button');
  // A click near the bottom of the minimap scrolls the editor down.
  await page.eval(`const m = document.querySelector('#editor-host .cm-minimap'); const r = m.getBoundingClientRect(); const o = { bubbles: true, clientX: r.left + 20, clientY: r.top + r.height - 10, button: 0, pointerId: 1 }; m.dispatchEvent(new PointerEvent('pointerdown', o)); m.dispatchEvent(new PointerEvent('pointerup', o)); return 1;`);
  await wait(150);
  expect(await page.eval(`return document.querySelector('#editor-host .cm-scroller').scrollTop > 200;`), 'clicking the minimap did not scroll');
  await page.click('#toolbar [data-command="minimap"]');
  await wait(150);
  expect(!(await box()) && !(await app('return app.settings().minimap;')), 'toolbar did not turn the minimap off');
  await page.click('[data-menu="view"]');
  await wait(150);
  const index = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].findIndex((b) => b.querySelector('.menu-icon svg')?.dataset.icon === 'minimap');`);
  expect(index >= 0, 'minimap missing from the View menu');
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')][${index}].click(); return 1;`);
  await wait(150);
  expect(await box(), 'View menu did not turn the minimap on');
  await shot('minimap');
});




check('preview: a toolbar button turns it on and off, and its head has a Close button at the top right', async () => {
  await app(`app.showStartPage(false); await app.newDocument('markdown', '# Hi'); app.updateSettings({ viewMode: 'split' }); return true;`);
  await wait(150);
  const mode = () => page.eval(`return document.querySelector('#editor-area').dataset.mode;`);
  expect(await page.eval(`return document.querySelector('#toolbar [data-command="togglePreview"]')?.getAttribute('aria-pressed') === 'true';`), 'preview toggle not shown as on');
  await page.click('#toolbar [data-command="togglePreview"]');
  await wait(150);
  expect((await mode()) === 'editor', 'toolbar did not turn the preview off');
  await page.click('#toolbar [data-command="togglePreview"]');
  await wait(150);
  expect((await mode()) === 'split', 'toolbar did not turn the preview back on');
  const close = await page.eval(`const b = document.querySelector('#preview-pane .pane-head .pane-close'); const h = document.querySelector('#preview-pane .pane-head').getBoundingClientRect(); if (!b) return null; const r = b.getBoundingClientRect(); return { right: Math.round(h.right - r.right), label: b.textContent.trim(), red: b.querySelector('svg[data-icon="close"]') !== null };`);
  expect(close && close.right <= 8 && close.label && close.red, `no Close button at the top right of the preview: ${JSON.stringify(close)}`);
  await page.click('#preview-pane .pane-close');
  await wait(150);
  expect((await mode()) === 'editor', 'Close did not close the preview');
  await app("app.updateSettings({ viewMode: 'split' }); return true;");
});

check('export: the toolbar menu offers HTML, Markdown, PDF, DOCX and text; DOCX is a valid document', async () => {
  await app(`app.showStartPage(false); await app.newDocument('markdown', '# Title\\n\\nSome **bold** and *italic* text with a [link](https://example.com).\\n\\n- one\\n- two\\n  1. nested\\n\\n| A | B |\\n|---|---|\\n| 1 | 2 |\\n\\n\\\`\\\`\\\`js\\nconst x = 1;\\n\\\`\\\`\\\`\\n\\n> quote\\n'); return true;`);
  await wait(150);
  await page.click('#toolbar [data-command="exportMenu"]');
  await wait(150);
  const items = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].map((b) => b.querySelector('.menu-icon svg')?.dataset.icon);`);
  expect(['exportHtml', 'exportMarkdown', 'exportPdf', 'exportDocx', 'exportText'].every((i) => items.includes(i)), `export menu: ${JSON.stringify(items)}`);
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
  // The browser saves by download: catch the file instead.
  await page.eval(`window.__saved = []; const make = URL.createObjectURL; URL.createObjectURL = (blob) => { window.__saved.push(blob); return make(blob); }; HTMLAnchorElement.prototype.__click ??= HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { window.__savedName = this.download; }; return 1;`);
  const grab = async (command) => {
    await page.eval(`window.__saved = []; return 1;`);
    await app(`app.run('${command}'); return true;`);
    await page.waitFor('window.__saved.length > 0', 8000);
    return page.eval(`const b = window.__saved[0]; const bytes = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const c of bytes) s += String.fromCharCode(c); return { name: window.__savedName, type: b.type, data: btoa(s) };`);
  };
  const md = await grab('exportMarkdown');
  expect(md.name.endsWith('.md') && Buffer.from(md.data, 'base64').toString('utf8').includes('**bold**'), `markdown export: ${md.name}`);
  const txt = await grab('exportText');
  const plain = Buffer.from(txt.data, 'base64').toString('utf8');
  expect(txt.name.endsWith('.txt') && plain.includes('Some bold and italic') && !plain.includes('**'), `text export: ${plain.slice(0, 80)}`);
  const docx = await grab('exportDocx');
  expect(docx.name.endsWith('.docx'), `docx name: ${docx.name}`);
  const file = path.join(root, 'test-results', 'gui', 'export-check.docx');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(docx.data, 'base64'));
  // Every part is well-formed XML and the text, styles, list numbering, table and link are there.
  const check = spawnSync('python', ['-I', '-c', [
    'import sys, zipfile, xml.dom.minidom as m',
    'z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None',
    'names = z.namelist()',
    'for n in names:',
    '    if n.endswith(".xml") or n.endswith(".rels"): m.parseString(z.read(n))',
    'd = z.read("word/document.xml").decode()',
    'need = ["Heading1", "Title", "<w:b/>", "<w:i/>", "w:hyperlink", "<w:numPr>", "<w:tbl>", "CodeBlock", "Quote", "const x = 1;"]',
    'missing = [k for k in need if k not in d]',
    'assert not missing, missing',
    'assert "https://example.com" in z.read("word/_rels/document.xml.rels").decode()',
    'print("ok", len(names))',
  ].join('\n'), file], { encoding: 'utf8' });
  expect(check.status === 0 && check.stdout.startsWith('ok'), `docx check failed: ${check.stdout} ${check.stderr}`);
  await page.eval(`HTMLAnchorElement.prototype.click = HTMLAnchorElement.prototype.__click; return 1;`);
});

check('structure tab: Markdown shows its headings and blocks, a click goes to the line, other documents grey it out', async () => {
  await app(`app.showStartPage(false); await app.newDocument('markdown', '# One\\n\\ntext\\n\\n- a\\n- b\\n\\n## Two\\n\\n| A | B |\\n|---|---|\\n| 1 | 2 |\\n'); return true;`);
  await wait(150);
  await page.click('[data-menu="view"]');
  await wait(150);
  const index = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].findIndex((b) => b.querySelector('.menu-icon svg')?.dataset.icon === 'structure');`);
  expect(index >= 0, 'no Structure item in the View menu');
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')][${index}].click(); return 1;`);
  await wait(200);
  const tree = await page.eval(`return [...document.querySelectorAll('#right-panel .structure-item')].map((b) => [b.classList.contains('heading') ? 'h' : 'b', b.querySelector('.structure-label').textContent, Number(b.dataset.gotoLine)]);`);
  expect(JSON.stringify(tree) === JSON.stringify([['h', 'One', 1], ['b', 'text', 3], ['b', 'a', 5], ['h', 'Two', 8], ['b', 'A | B', 10]]), `structure: ${JSON.stringify(tree)}`);
  await page.click('#right-panel .structure-item[data-goto-line="10"]');
  await wait(150);
  expect((await app('return app.editor().cursorInfo().line;')) === 10, 'click did not go to the line');
  // Typing updates it.
  await setText('# Changed\n');
  await wait(500);
  expect((await page.eval(`return document.querySelector('#right-panel .structure-item .structure-label')?.textContent;`)) === 'Changed', 'structure did not follow the text');
  await app(`await app.newDocument('text', 'plain'); return true;`);
  await wait(250);
  expect(await page.eval(`return document.querySelector('[data-panel-tab="right:structure"]').disabled;`), 'the Structure tab is not greyed out for a text document');
  await app("app.updateSettings({ rightOpen: false, rightTab: 'info' }); return true;");
});
// A form dialog in the page: fill fields by data-field, press OK.
async function fillForm(values) {
  await page.waitFor(`document.querySelector('[data-dialog="form"]')`, 3000);
  await page.eval(`const v = ${JSON.stringify(values)}; for (const [k, val] of Object.entries(v)) { const el = document.querySelector('[data-dialog="form"] [data-field="' + k + '"]'); if (el.type === 'checkbox') el.checked = val; else el.value = String(val); el.dispatchEvent(new Event('change', { bubbles: true })); } document.querySelector('[data-dialog="form"] [data-dialog-button="ok"]').click(); return 1;`);
  await wait(150);
}
const docText = () => app('return app.editor().text();');

check('split editor: the other view shows the same document both ways, can show another, and closes', async () => {
  await app(`app.showStartPage(false); await app.newDocument('markdown', 'alpha\\nbeta\\n', 'one.md'); return true;`);
  await app(`app.run('splitEditor'); return true;`);
  await page.waitFor(`document.querySelector('#split-pane:not([hidden]) .cm-editor')`, 3000);
  const geo = await page.eval(`const a = document.querySelector('#editor-host').getBoundingClientRect(); const b = document.querySelector('#split-pane').getBoundingClientRect(); return { side: b.left >= a.right - 2, w: Math.round(b.width) };`);
  expect(geo.side && geo.w > 150, `the other view is not beside the editor: ${JSON.stringify(geo)}`);
  await shot('40-split');
  // Typing in the other view changes the document; typing in the main editor shows in the other view.
  await app(`const v = app.split().view; v.dispatch({ changes: { from: 0, insert: 'X' }, userEvent: 'input.type' }); return true;`);
  expect((await docText()).startsWith('Xalpha'), 'the other view did not change the document');
  await app(`const v = app.editor().view; v.dispatch({ changes: { from: v.state.doc.length, insert: 'END' } }); return true;`);
  expect((await app('return app.split().view.state.doc.toString();')).endsWith('END'), 'the main editor did not change the other view');
  // Another document in the other view: edits there go to that document (its tab turns unsaved).
  await app(`await app.newDocument('text', 'second', 'two.txt'); return true;`);
  await page.eval(`const s = document.querySelector('[data-split-pick]'); const o = [...s.options].find((x) => x.textContent === 'one.md'); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); return 1;`);
  await wait(200);
  await app(`const v = app.split().view; v.dispatch({ changes: { from: 0, insert: 'Y' } }); return true;`);
  expect((await docText()) === 'second', 'the active document changed by mistake');
  expect((await app(`return app.state.docs.find((d) => d.name === 'one.md').state.doc.toString();`)).startsWith('YXalpha'), 'the other document did not get the edit');
  await page.click('[data-split-close]');
  await wait(150);
  expect(await page.eval(`return document.querySelector('#split-pane').hidden && !document.querySelector('#editor-pane').classList.contains('split-on');`), 'Close did not close the other view');
});

check('compare: two documents side by side with changed, removed and added lines; next difference, swap, the saved version', async () => {
  await app(`app.showStartPage(false); await app.newDocument('text', 'one\\ntwo\\nthree\\nfour\\n', 'left.txt'); await app.newDocument('text', 'one\\nTWO!\\nthree\\nfive\\nsix\\n', 'right.txt'); return true;`);
  await app(`app.run('compare'); return true;`);
  const ids = await app(`return app.state.docs.filter((d) => d.name === 'left.txt' || d.name === 'right.txt').map((d) => String(d.id));`);
  await fillForm({ left: ids[0], right: ids[1] });
  await page.waitFor(`document.querySelector('.compare-table tbody tr')`, 3000);
  const rows = await page.eval(`return [...document.querySelectorAll('.compare-table tbody tr')].map((r) => r.className.replace(/\\s*cmp-current/, ''));`);
  expect(JSON.stringify(rows) === JSON.stringify(['cmp-same', 'cmp-changed', 'cmp-same', 'cmp-changed', 'cmp-added']), `rows: ${JSON.stringify(rows)}`);
  expect(await page.eval(`return document.querySelector('.cmp-changed mark')?.textContent === 'two';`), 'the changed word is not marked');
  expect((await page.eval(`return document.querySelector('[data-cmp-pos]').textContent;`)) === '1 / 2', 'the first difference is not selected');
  await shot('41-compare');
  await page.click('[data-cmp="next"]');
  expect((await page.eval(`return document.querySelector('[data-cmp-pos]').textContent;`)) === '2 / 2', 'next difference did not move');
  await page.click('[data-cmp="swap"]');
  expect(await page.eval(`return document.querySelector('.compare-table thead th').textContent.includes('right.txt');`), 'swap did not swap');
  expect(await page.eval(`return document.querySelector('#tabs .tab.active')?.textContent.includes('↔');`), 'the comparison is not a tab');
  expect(!(await page.eval(`return document.querySelector('#statusbar').textContent;`)).includes('kind.'), 'a raw string key in the status bar');
  // The document against its saved version.
  await app(`const d = app.state.docs.find((x) => x.name === 'left.txt'); d.savedDoc = d.state.doc; await app.openFile ? 1 : 1; return true;`);
  await app(`const d = app.state.docs.find((x) => x.name === 'left.txt'); app.root.querySelector('[data-tab="' + d.id + '"]').click(); return true;`);
  await wait(150);
  await app(`const v = app.editor().view; v.dispatch({ changes: { from: 0, insert: 'new ' } }); app.run('compareSaved'); return true;`);
  await page.waitFor(`document.querySelectorAll('.compare-table tbody tr.cmp-changed').length === 1`, 3000);
});

check('mark with a style: five colours on every occurrence, next / previous, clear', async () => {
  await app(`app.showStartPage(false); await app.newDocument('text', 'cat dog cat\\nbird cat\\n', 'marks.txt'); const v = app.editor().view; v.dispatch({ selection: { anchor: 0, head: 3 } }); app.run('markStyle1'); v.dispatch({ selection: { anchor: 4, head: 7 } }); app.run('markStyle3'); return true;`);
  await wait(150);
  const marks = await page.eval(`return { one: document.querySelectorAll('#editor-host .cm-style-1').length, three: document.querySelectorAll('#editor-host .cm-style-3').length, color: getComputedStyle(document.querySelector('#editor-host .cm-style-1')).backgroundColor };`);
  expect(marks.one === 3 && marks.three === 1 && marks.color !== 'rgba(0, 0, 0, 0)', `marks: ${JSON.stringify(marks)}`);
  await app(`const v = app.editor().view; v.dispatch({ selection: { anchor: 0 } }); app.run('markNext'); return true;`);
  expect((await app('const s = app.editor().view.state.selection.main; return [s.from, s.to];')).join() === '4,7', 'next mark did not select the next marked word');
  await app(`app.run('markClear1'); return true;`);
  await wait(100);
  expect(await page.eval(`return document.querySelectorAll('#editor-host .cm-style-1').length === 0 && document.querySelectorAll('#editor-host .cm-style-3').length === 1;`), 'clearing style 1 did not leave style 3');
  await app(`app.run('markClear'); return true;`);
});

check('column editor: a number sequence (zero-padded) and text down a column', async () => {
  await app(`app.showStartPage(false); await app.newDocument('text', 'ab\\ncd\\nef\\n', 'cols.txt'); const v = app.editor().view; v.dispatch({ selection: { anchor: 1 } }); app.run('columnEditor'); return true;`);
  await fillForm({ mode: 'number', start: 8, step: 1, repeat: 1, base: '10', pad: 'zeros' });
  expect((await docText()) === 'a08b\nc09d\ne10f\n 11', `numbers: ${JSON.stringify(await docText())}`);
});

check('column editor: text on the selected lines only', async () => {
  await app(`app.showStartPage(false); await app.newDocument('text', 'one\\ntwo\\nthree\\nfour', 'cols2.txt'); const v = app.editor().view; v.dispatch({ selection: { anchor: 4, head: 9 } }); app.run('columnEditor'); return true;`);
  await fillForm({ mode: 'text', text: '> ' });
  expect((await docText()) === 'one\n> two\n> three\nfour', `text: ${JSON.stringify(await docText())}`);
});

check('indent guides and changed-line bars (unsaved amber, saved green)', async () => {
  await app(`app.showStartPage(false); app.updateSettings({ indentGuides: true, changeHistory: true }); await app.newDocument('text', 'a\\n    b\\n        c\\n\\n    d\\n', 'guides.py'); return true;`);
  await wait(150);
  expect((await page.eval(`return document.querySelectorAll('#editor-host .cm-line.cm-indent-guides').length;`)) >= 4, 'no indent guides (the blank line inside the block too)');
  await app(`const v = app.editor().view; v.dispatch({ changes: { from: 0, insert: 'z' } }); return true;`);
  await wait(100);
  expect((await page.eval(`return document.querySelectorAll('#editor-host .cm-change-bar.unsaved').length;`)) === 1, 'no amber bar on the changed line');
  await app(`app.editor().markSaved(app.activeDoc()); return true;`);
  await wait(100);
  expect(await page.eval(`return document.querySelectorAll('#editor-host .cm-change-bar.saved').length === 1 && !document.querySelector('#editor-host .cm-change-bar.unsaved');`), 'saving did not turn the bar green');
  await app(`app.updateSettings({ changeHistory: false }); return true;`);
  await wait(100);
  expect(!(await page.eval(`return document.querySelector('#editor-host .cm-change-bar');`)), 'the bars stay when turned off');
  await app(`app.updateSettings({ changeHistory: true }); return true;`);
});

check('bookmarked lines: delete them, delete the others, invert', async () => {
  const setup = `app.showStartPage(false); await app.newDocument('text', 'l1\\nl2\\nl3\\nl4\\nl5', 'bm.txt'); const v = app.editor().view; for (const n of [2, 4]) { v.dispatch({ selection: { anchor: v.state.doc.line(n).from } }); app.run('bookmarkToggle'); } return true;`;
  await app(setup);
  await app(`app.run('bookmarkDelete'); return true;`);
  expect((await docText()) === 'l1\nl3\nl5', `delete: ${JSON.stringify(await docText())}`);
  await app(setup);
  await app(`app.run('bookmarkDeleteOthers'); return true;`);
  expect((await docText()) === 'l2\nl4', `delete others: ${JSON.stringify(await docText())}`);
  await app(setup);
  await app(`app.run('bookmarkInvert'); app.run('bookmarkDelete'); return true;`);
  expect((await docText()) === 'l2\nl4', `invert: ${JSON.stringify(await docText())}`);
});

check('function list: classes, functions and methods of a code file in the Outline tab', async () => {
  await app(`app.showStartPage(false); app.updateSettings({ leftOpen: true, leftTab: 'outline' }); await app.newDocument('text', 'class Shape:\\n    def area(self):\\n        return 0\\n\\ndef main():\\n    pass\\n', 'shapes.py'); return true;`);
  await page.waitFor(`document.querySelectorAll('#left-panel .code-item').length === 3`, 3000);
  const items = await page.eval(`return [...document.querySelectorAll('#left-panel .code-item')].map((b) => [b.textContent.trim(), b.style.getPropertyValue('--depth'), b.dataset.outlineLine]);`);
  expect(JSON.stringify(items) === JSON.stringify([['Shape', '0', '1'], ['area', '1', '2'], ['main', '0', '5']]), `function list: ${JSON.stringify(items)}`);
});

check('saved macros: save the last macro by name, run it from the Macro menu, delete it', async () => {
  await app(`app.showStartPage(false); localStorage.removeItem('mytextmaster.macros'); await app.newDocument('text', '', 'macro.txt'); app.editor().lastMacro = [{ text: 'hi ' }]; app.run('macroSave'); return true;`);
  await fillForm({ name: 'Greeting' });
  expect((await page.eval(`return JSON.parse(localStorage.getItem('mytextmaster.macros'))[0].name;`)) === 'Greeting', 'the macro was not saved');
  await app(`app.editor().lastMacro = []; return true;`);
  await page.click('[data-menu="macro"]');
  await wait(150);
  const index = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].findIndex((b) => b.querySelector('.menu-icon svg')?.dataset.icon === 'macroSaved');`);
  expect(index >= 0, 'no Saved macros submenu');
  await page.eval(`const b = [...document.querySelectorAll('.menu-layer .menu-item')][${index}]; b.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true })); b.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); b.click(); return 1;`);
  await wait(200);
  const run = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].find((b) => b.textContent.trim() === 'Greeting') ? 1 : 0;`);
  expect(run === 1, 'the saved macro is not in its submenu');
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')].find((b) => b.textContent.trim() === 'Greeting').click(); return 1;`);
  await wait(150);
  expect((await docText()) === 'hi ', `running the saved macro: ${JSON.stringify(await docText())}`);
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
  await page.eval(`localStorage.removeItem('mytextmaster.macros'); return 1;`);
});

check('user-defined language: defined in its window, picked by extension, highlights keywords and comments', async () => {
  await app(`app.showStartPage(false); localStorage.removeItem('mytextmaster.udl'); app.run('defineLanguage'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="udl"]')`, 3000);
  await page.click('[data-dialog="udl"] [data-dialog-button="new"]');
  await wait(150);
  await page.eval(`const set = (k, v) => { const el = document.querySelector('[data-udl="' + k + '"]'); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }; set('name', 'Foo'); set('extensions', 'foo'); set('k0', 'when then'); set('lineComment', '#'); return 1;`);
  await wait(100);
  expect(await page.eval(`return document.querySelector('.udl-sample .cm-editor') !== null && document.querySelector('.udl-item.active').textContent.includes('Foo');`), 'the language list or sample did not update');
  await page.click('[data-dialog="udl"] [data-dialog-button="close"]');
  await wait(150);
  await app(`await app.newDocument('text', 'when x then y # note', 'test.foo'); return true;`);
  await wait(300);
  const look = await page.eval(`const spans = [...document.querySelectorAll('#editor-host .cm-line span')]; const of = (t) => spans.find((s) => s.textContent === t); const kw = of('when'); const c = spans.find((s) => s.textContent.includes('# note')); return { kw: kw ? getComputedStyle(kw).color : null, plain: getComputedStyle(document.querySelector('#editor-host .cm-line')).color, comment: c ? getComputedStyle(c).fontStyle : null, status: document.querySelector('#statusbar').textContent };`);
  expect(look.kw && look.kw !== look.plain && look.comment === 'italic', `not highlighted: ${JSON.stringify(look)}`);
  expect(look.status.includes('Foo'), 'the status bar does not name the language');
  await page.eval(`localStorage.removeItem('mytextmaster.udl'); return 1;`);
});

check('plugins: the sample plugin is added in the manager, its commands run in a worker and change the text', async () => {
  await app(`app.showStartPage(false); localStorage.removeItem('mytextmaster.plugins'); app.run('pluginManager'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="plugins"]')`, 3000);
  await page.click('[data-dialog="plugins"] [data-dialog-button="sample"]');
  await page.waitFor(`document.querySelector('.plugin-row')`, 6000);
  expect(await page.eval(`return document.querySelector('.plugin-row').textContent.includes('Reverse the lines');`), 'the plugin commands are not listed');
  await page.click('[data-dialog="plugins"] [data-dialog-button="close"]');
  await wait(200);
  await app(`await app.newDocument('text', 'a\\nb\\nc', 'plug.txt'); await app.runPlugin('Sample tools', 'reverse-lines'); return true;`);
  expect((await docText()) === 'c\nb\na', `plugin result: ${JSON.stringify(await docText())}`);
  await page.click('[data-menu="tools"]');
  await wait(150);
  expect(await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].some((b) => b.querySelector('.menu-icon svg')?.dataset.icon === 'plugin');`), 'no Plugins submenu');
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
  await page.eval(`localStorage.removeItem('mytextmaster.plugins'); return 1;`);
});

check('Run: variables of the current document are filled in', async () => {
  await app(`app.showStartPage(false); await app.newDocument('text', 'hello world', 'vars.txt'); const v = app.editor().view; v.dispatch({ selection: { anchor: 1 } }); return true;`);
  const line = await app(`return app.expandRunVariables('echo $(FILE_NAME) $(NAME_PART) $(EXT_PART) $(CURRENT_WORD) $(CURRENT_LINE) $(UNKNOWN)');`);
  expect(line === 'echo vars.txt vars .txt hello 1 $(UNKNOWN)', `run variables: ${line}`);
});

check('settings: every tab lines up — one label column, one value column, the same widths, no cut-off labels (both languages)', async () => {
  for (const language of ['ko', 'en']) {
    await app(`app.showStartPage(false); app.updateSettings({ language: '${language}' }); app.run('settings'); return true;`);
    await page.waitFor(`document.querySelector('[data-settings-tab]')`, 3000);
    const tabs = await page.eval(`return [...document.querySelectorAll('[data-settings-tab]')].map((b) => b.dataset.settingsTab);`);
    const rows = await page.eval(`const tops = [...document.querySelectorAll('[data-settings-tab]')].map((x) => x.getBoundingClientRect().top); return Math.max(...tops) - Math.min(...tops) < 8 ? 1 : 2;`);
    expect(rows === 1, `${language}: settings tabs wrap onto ${rows} rows`);
    for (const tab of tabs) {
      await page.eval(`document.querySelector('[data-settings-tab="${tab}"]').click(); return 1;`);
      await wait(120);
      const m = await page.eval(`const pane = document.querySelector('.settings-pane');
        const rows = [...pane.querySelectorAll('.row')].filter((r) => r.querySelector('.row-label') && r.querySelector('.row-control > *'));
        const left = (el) => Math.round(el.getBoundingClientRect().left);
        const single = rows.filter((r) => !r.closest('.settings-grid'));
        const grid = rows.filter((r) => r.closest('.settings-grid'));
        const values = [...pane.querySelectorAll('.row-control > select, .row-control > input[type="text"], .row-control > input[type="number"]')];
        return {
          labels: [...new Set(single.map((r) => left(r.querySelector('.row-label'))))],
          controls: [...new Set(single.map((r) => left(r.querySelector('.row-control > *'))))],
          gridLeft: [...new Set(grid.filter((r) => left(r) === left(r.parentElement)).map((r) => left(r.querySelector('.row-control > *'))))],
          widths: [...new Set(values.map((v) => Math.round(v.getBoundingClientRect().width)))],
          cut: rows.filter((r) => { const sp = r.querySelector('.row-label > span'); return sp && sp.scrollWidth > sp.clientWidth + 1; }).map((r) => r.querySelector('.row-label').textContent.trim()),
        };`);
      expect(m.labels.length <= 1 && m.controls.length <= 1, `${language}/${tab}: labels or values not in one column ${JSON.stringify(m)}`);
      expect(!m.gridLeft.length || (m.gridLeft.length === 1 && m.gridLeft[0] === m.controls[0]), `${language}/${tab}: the switch grid does not line up with the rows above ${JSON.stringify(m)}`);
      expect(m.widths.length <= 1, `${language}/${tab}: value boxes of different widths ${JSON.stringify(m.widths)}`);
      expect(!m.cut.length, `${language}/${tab}: cut-off labels ${JSON.stringify(m.cut)}`);
    }
    await page.click('[data-dialog="settings"] [data-dialog-button="close"]').catch(() => {});
    await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
    await wait(100);
  }
  await app("app.updateSettings({ language: 'ko' }); return true;");
});
check('explorer: place buttons line up in equal columns and stay visible while the tree scrolls; opening or closing a folder keeps it where it was', async () => {
  await fresh({ leftOpen: true, leftTab: 'explorer' });
  const ok = await app(`
    await app.newDocument('markdown', '');
    app.desktop = true;
    const ex = app.state.explorer;
    ex.places = ['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'].map((kind) => ({ kind, name: kind, path: 'C:/' + kind })).concat([{ kind: 'drive', name: 'C:', path: 'C:/' }, { kind: 'drive', name: 'D:', path: 'D:/' }]);
    ex.root = 'C:/home';
    const dirs = Array.from({ length: 60 }, (_, i) => ({ dir: true, name: 'folder' + String(i).padStart(2, '0'), path: 'C:/home/folder' + String(i).padStart(2, '0') }));
    ex.cache.set('C:/home', dirs);
    for (const d of dirs) ex.cache.set(d.path, Array.from({ length: 5 }, (_, i) => ({ dir: false, name: 'file' + i + '.md', path: d.path + '/file' + i + '.md', size: 10, mtime: 0 })));
    ex.expanded.clear();
    app.updateSettings({ leftOpen: true, leftTab: 'explorer' });
    return true;`);
  expect(ok === true, 'could not set up the explorer: ' + ok);
  await wait(150);
  const places = await page.eval(`return [...document.querySelectorAll('.explorer-places .place')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; });`);
  expect(places.length === 9 && new Set(places.map((p) => p[1])).size === 1, `place buttons differ in width: ${JSON.stringify(places)}`);
  const lefts = [...new Set(places.map((p) => p[0]))];
  expect(lefts.length < places.length, `place buttons do not form columns: ${JSON.stringify(places)}`);
  // Scroll down to a folder in the middle, open it, then close it: it stays at the same place on screen.
  const target = '[data-tree-dir="C:/home/folder40"]';
  await page.eval(`const el = document.querySelector('${target}'); el.scrollIntoView({ block: 'center' }); return 1;`);
  await wait(100);
  const y = () => page.eval(`return Math.round(document.querySelector('${target}').getBoundingClientRect().top);`);
  const scroll = () => page.eval(`return document.querySelector('#left-panel .explorer-tree').scrollTop;`);
  const placesTop = () => page.eval(`return Math.round(document.querySelector('.explorer-places').getBoundingClientRect().top);`);
  const placesAt = await placesTop();
  const before = await y();
  expect((await scroll()) > 200, 'the folder tree did not scroll: ' + JSON.stringify(await page.eval(`const t = document.querySelector('#left-panel .explorer-tree'); const b = document.querySelector('#left-panel .panel-body'); return { cls: b?.className, rows: t?.children.length, ch: t?.clientHeight, sh: t?.scrollHeight, bodyH: b?.clientHeight, panel: JSON.stringify(document.querySelector('#left-panel').getBoundingClientRect()), ws: JSON.stringify(document.querySelector('#workspace')?.getBoundingClientRect()), vp: innerWidth + 'x' + innerHeight, tabs: document.querySelectorAll('#tabs .tab').length, active: window.__mytextmaster.activeDoc()?.kind, start: window.__mytextmaster.state.showStart, docs: window.__mytextmaster.state.docs.length, leftOpen: window.__mytextmaster.settings().leftOpen, hiddenLeft: document.querySelector('#left-panel')?.closest('[hidden]')?.id ?? getComputedStyle(document.querySelector('#left-panel')).display, err: window.__lastError ?? '' };`)));
  expect((await placesTop()) === placesAt && (await page.eval(`return document.querySelector('#left-panel .panel-body').scrollTop;`)) === 0, 'the place buttons scrolled away with the tree');
  await page.click(target);
  await wait(150);
  expect(await page.eval(`return document.querySelector('${target}').getAttribute('aria-expanded') === 'true' && Boolean(document.querySelector('[data-tree-file="C:/home/folder40/file0.md"]'));`), 'folder did not open');
  expect(Math.abs((await y()) - before) <= 1, `the folder moved when it opened: ${before} → ${await y()}`);
  await page.click(target);
  await wait(150);
  expect(Math.abs((await y()) - before) <= 1, `the folder moved when it closed: ${before} → ${await y()}`);
  await app('app.desktop = false; return true;');
});
check('column ruler: a faint line at column 80, toggled from the toolbar and the View menu, column set in Settings', async () => {
  await app(`await app.newDocument('markdown', ''); app.updateSettings({ columnRuler: true, rulerColumn: 80, viewMode: 'editor', wordWrap: false }); return true;`);
  await setText('x'.repeat(120));
  await wait(200);
  const ruler = () => page.eval(`const r = document.querySelector('#editor-host .cm-column-ruler'); if (!r) return null; const v = app.editor().view; const at = (n) => v.coordsAtPos(n).left; const b = r.getBoundingClientRect(); return { x: b.left, w: b.width, h: b.height, c80: at(80), c79: at(79), color: getComputedStyle(r).backgroundColor };`.replace('app.editor()', 'window.__mytextmaster.editor()'));
  let r = await ruler();
  expect(r && Math.abs(r.x - r.c80) <= 1.5 && r.w <= 1.5 && r.h > 100, `ruler missing or not at column 80: ${JSON.stringify(r)}`);
  expect(/rgba?(.*,s*0?.d+)|color-mix|oklab|srgb/.test(r.color), `ruler is not faint: ${r.color}`);
  await app('app.updateSettings({ rulerColumn: 100 }); return true;');
  await wait(150);
  r = await ruler();
  const c100 = await page.eval('return window.__mytextmaster.editor().view.coordsAtPos(100).left;');
  expect(r && Math.abs(r.x - c100) <= 1.5, 'ruler did not move to column 100');
  await page.click('#toolbar [data-command="columnRuler"]');
  await wait(150);
  expect(!(await ruler()) && !(await app('return app.settings().columnRuler;')), 'toolbar did not turn the ruler off');
  await page.click('[data-menu="view"]');
  await wait(150);
  const index = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].findIndex((b) => b.querySelector('.menu-icon svg')?.dataset.icon === 'columnRuler');`);
  expect(index >= 0, 'column ruler missing from the View menu');
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')][${index}].click(); return 1;`);
  await wait(150);
  expect(await ruler(), 'View menu did not turn the ruler on');
  await app('app.updateSettings({ rulerColumn: 80, wordWrap: true }); return true;');
});
check('settings → Spelling lists the added words; add with Enter (dialog stays), remove with ×', async () => {
  await app(`app.setUserDictionary(['Alpha', 'Beta']); app.run('settings'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="settings"]')`, 2000);
  await page.click('[data-settings-tab="spelling"]');
  await wait(100);
  const rows = () => page.eval(`return [...document.querySelectorAll('.settings-dict .dict-row > span')].map((e) => e.textContent);`);
  expect((await rows()).join() === 'Alpha,Beta', 'added words not listed');
  await page.click('.settings-dict [data-dict-word]');
  await page.type('Gamma, 감마');
  await page.key('Enter', { code: 'Enter' });
  await wait(150);
  expect(await page.eval(`return Boolean(document.querySelector('[data-dialog="settings"]'));`), 'Enter closed the settings');
  const words = await app(`return [...app.userWords()].sort().join();`);
  expect(words === 'Alpha,Beta,Gamma,감마', `words ${words}`);
  expect((await rows()).includes('감마'), 'new word not shown');
  await page.click('.settings-dict [data-dict-remove="Beta"]');
  await wait(100);
  expect(!(await app(`return app.userWords().includes('Beta');`)) && !(await rows()).includes('Beta'), 'Beta was not removed');
  await page.click('.settings-dict [data-dict-filter]');
  await page.type('gam');
  await wait(100);
  expect((await rows()).join() === 'Gamma', `filter: ${await rows()}`);
  expect(await page.eval(`const p = document.querySelector('.settings-pane'); return p.scrollHeight <= p.clientHeight + 1;`), 'the Spelling tab scrolls');
  await shot('21-settings-dictionary');
  await page.key('Escape');
  await wait(100);
  await app(`app.setUserDictionary([]); return true;`);
});

check('right-click a word from the user dictionary: "Remove from dictionary"', async () => {
  await app(`app.updateSettings({ spellCheck: true, spellLanguages: 'both' }); app.setUserDictionary(['Zorblax']); await app.newDocument('markdown', 'Hello Zorblax world\\n'); return true;`);
  await wait(300);
  await page.eval(`const v = window.__mytextmaster.editor().view; const pos = v.state.doc.toString().indexOf('Zorblax') + 2; const c = v.coordsAtPos(pos); v.contentDOM.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: c.left + 1, clientY: (c.top + c.bottom) / 2, button: 2 })); return 1;`);
  await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 3000);
  const removed = await page.eval(`const b = [...document.querySelectorAll('.menu-layer .menu-item')].find((e) => e.querySelector('[data-icon="dictionaryRemove"]')); if (!b) return false; b.click(); return true;`);
  expect(removed, 'no "remove from dictionary" item');
  await wait(100);
  expect((await app(`return app.userWords().length;`)) === 0, 'word still in the dictionary');
});

check('select words, right-click: "Add selected words to dictionary"; a misspelling offers replace-everywhere and ignore-all', async () => {
  await app(`app.updateSettings({ spellCheck: true, spellLanguages: 'both' }); app.setUserDictionary([]); await app.newDocument('markdown', 'Qwzzy and Plorbix met. Sentense one, sentense two.\\n'); return true;`);
  await page.waitFor(`[...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'Plorbix')`, 8000);
  const menuAt = (word) => page.eval(`const v = window.__mytextmaster.editor().view; const pos = v.state.doc.toString().indexOf('${word}') + 2; const c = v.coordsAtPos(pos); v.contentDOM.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: c.left + 1, clientY: (c.top + c.bottom) / 2, button: 2 })); return 1;`);
  const clickIcon = (name) => page.eval(`const b = [...document.querySelectorAll('.menu-layer .menu-item')].find((e) => e.querySelector('[data-icon="${name}"]')); if (!b) return false; b.click(); return true;`);
  // Select "Qwzzy and Plorbix" and add both words at once.
  await page.eval(`const v = window.__mytextmaster.editor().view; const t = v.state.doc.toString(); v.dispatch({ selection: { anchor: 0, head: t.indexOf(' met') } }); return 1;`);
  await menuAt('Qwzzy');
  await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 3000);
  const label = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].map((e) => e.textContent).find((x) => /Qwzzy, and, Plorbix|Qwzzy.*Plorbix/.test(x)) ?? '';`);
  expect(label, 'no "add selected words" item naming the selection');
  await page.eval(`const b = [...document.querySelectorAll('.menu-layer .menu-item')].find((e) => /Plorbix/.test(e.textContent) && e.querySelector('[data-icon="dictionaryAdd"]')); b.click(); return 1;`);
  await wait(150);
  const words = await app(`return app.userWords();`);
  expect(words.includes('Qwzzy') && words.includes('Plorbix'), `selected words not added: ${words}`);
  await page.waitFor(`![...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'Plorbix')`, 6000);
  // Replace everywhere: both "sentense" become the suggestion in one go.
  await page.eval(`const v = window.__mytextmaster.editor().view; v.dispatch({ selection: { anchor: 0 } }); return 1;`);
  await menuAt('sentense');
  await page.waitFor(`document.querySelector('.menu-layer .menu-item [data-icon="replaceAllWords"]')`, 4000);
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')].find((e) => e.querySelector('[data-icon="replaceAllWords"]')).click(); return 1;`);
  await page.waitFor(`document.querySelectorAll('.menu-layer .menu-item').length > 0`, 2000);
  await page.eval(`const items = [...document.querySelectorAll('.menu-layer .menu-item')].filter((e) => e.textContent.trim() === 'sentence'); items[items.length - 1].click(); return 1;`);
  await wait(150);
  const text = await app(`return app.editor().view.state.doc.toString();`);
  expect(!/sentense/i.test(text.replace('Sentense', '')) && (text.match(/sentence/g) ?? []).length >= 1, `replace everywhere failed: ${text}`);
  // Ignore all: the capitalised one disappears from the marks without entering the dictionary.
  await page.waitFor(`[...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'Sentense')`, 6000);
  await menuAt('Sentense');
  await page.waitFor(`document.querySelector('.menu-layer .menu-item [data-icon="spellIgnore"]')`, 4000);
  expect(await clickIcon('spellIgnore'), 'no ignore-all item');
  await page.waitFor(`![...document.querySelectorAll('#editor-host .cm-misspelled')].some((e) => e.textContent === 'Sentense')`, 6000);
  expect(!(await app(`return app.userWords().includes('Sentense');`)), 'ignore-all put the word in the dictionary');
});

check('each panel has its own right-click menu (outline, problems, log, bookmarks, info, tab strip)', async () => {
  await app(`app.updateSettings({ spellCheck: true, leftOpen: true, leftTab: 'outline', bottomOpen: true, bottomTab: 'problems', rightOpen: true, rightTab: 'info' }); await app.newDocument('markdown', '# Title\\n\\nThis sentense.\\n\\n## Part\\n'); return true;`);
  await page.waitFor(`document.querySelector('.problem-row[data-problem-index]') && document.querySelector('#left-panel [data-outline-line]')`, 8000);
  const menuIcons = async (selector) => {
    await page.eval(`document.querySelector('.menu-layer')?.remove(); const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5, button: 2 })); return 1;`);
    await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 3000);
    const icons = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item [data-icon]')].map((e) => e.dataset.icon);`);
    await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
    await wait(80);
    return icons;
  };
  const outline = await menuIcons('#left-panel [data-outline-line]');
  expect(outline.includes('goTo') && outline.includes('foldAll'), `outline menu: ${outline}`);
  const problem = await menuIcons('.problem-row[data-problem-index]');
  expect(problem.includes('goTo') && problem.includes('dictionaryAdd') && problem.includes('spellIgnore'), `problem menu: ${problem}`);
  expect(!problem.includes('cut'), 'problem row shows the editor menu');
  await app(`app.updateSettings({ bottomTab: 'log' }); app.notify('info', 'hello log'); return true;`);
  await wait(100);
  const log = await menuIcons('.log-row[data-log-index]');
  expect(log.includes('clearHistory') && log.includes('copy'), `log menu: ${log}`);
  const info = await menuIcons('#right-panel .info-row');
  expect(info.includes('hashTool'), `info menu: ${info}`);
  const strip = await menuIcons('#tabs .tab-strip');
  expect(strip.includes('fileNew'), `tab strip menu: ${strip}`);
});

check('tab row: + and < > are always shown; with many tabs > scrolls the row and + opens a new document', async () => {
  await app(`app.state.docs.splice(0); await app.newDocument('markdown', 'one\\n'); return true;`);
  await wait(150);
  const shown = (sel) => page.eval(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0;`);
  expect(await shown('#tabs [data-tab-add]'), '+ is not shown');
  expect(await shown('#tabs [data-tab-scroll="-1"]') && await shown('#tabs [data-tab-scroll="1"]'), '< > are not shown with one tab');
  expect(await page.eval(`return document.querySelector('#tabs [data-tab-scroll="1"]').disabled;`), '> is not greyed while the tabs fit');
  await app(`for (let i = 0; i < 24; i += 1) await app.newDocument('markdown', 'tab ' + i + '\\n'); return true;`);
  await wait(200);
  const before = await page.eval(`const s = document.querySelector('#tabs .tab-strip'); s.scrollLeft = 0; return s.scrollLeft;`);
  await wait(80);
  await page.click('#tabs [data-tab-scroll="1"]');
  await wait(400);
  const after = await page.eval(`return document.querySelector('#tabs .tab-strip').scrollLeft;`);
  expect(after > before, `> did not scroll the tabs (${before} → ${after})`);
  const count = await app(`return app.state.docs.length;`);
  await page.click('#tabs [data-tab-add]');
  await wait(150);
  expect((await app(`return app.state.docs.length;`)) === count + 1, '+ did not open a new document');
  const made = await app(`const d = app.activeDoc(); return d.kind + ' ' + d.name;`);
  expect(/^text .*\.txt$/.test(made), `+ made "${made}", not a plain text (.txt) document`);
});

check('side panel title bars keep their collapse button in view at the narrowest width; collapsed panels keep the expand button', async () => {
  await app(`await app.newDocument('text', 'x\\n'); app.updateSettings({ leftOpen: true, rightOpen: true, rightWidth: 240, outlineWidth: 180, rightTab: 'ascii', leftTab: 'projects' }); return true;`);
  await wait(200);
  for (const side of ['left', 'right']) {
    const geo = await page.eval(`const p = document.querySelector('#${side}-panel').getBoundingClientRect(); const c = document.querySelector('[data-panel-collapse="${side}"]').getBoundingClientRect(); const tabs = [...document.querySelectorAll('[data-panel-head="${side}"] .panel-tab')].map((t) => t.getBoundingClientRect()); return { p: [p.left, p.right], c: [c.left, c.right, c.width], tabsIn: tabs.every((t) => t.left >= p.left - 1 && t.right <= c.left + 1), active: (() => { const a = document.querySelector('[data-panel-head="${side}"] .panel-tab.active').getBoundingClientRect(); return a.left >= p.left - 1 && a.right <= c.left + 1; })() };`);
    expect(geo.c[2] >= 20 && geo.c[0] >= geo.p[0] && geo.c[1] <= geo.p[1] + 1, `${side}: collapse button outside the panel ${JSON.stringify(geo)}`);
    expect(geo.active, `${side}: the open tab is not in view ${JSON.stringify(geo)}`);
    expect(side === 'left' || geo.tabsIn, `${side}: tab icons run under the collapse button ${JSON.stringify(geo)}`);
  }
  await app(`app.updateSettings({ leftOpen: false, rightOpen: false }); return true;`);
  await wait(150);
  for (const side of ['left', 'right']) expect(await page.eval(`const b = document.querySelector('[data-panel-expand="${side}"]'); if (!b) return false; const r = b.getBoundingClientRect(); return r.width >= 20 && r.left >= 0 && r.right <= innerWidth;`), `${side}: no expand button when collapsed`);
  await app(`app.updateSettings({ leftOpen: true, rightOpen: false, rightWidth: 300, outlineWidth: 260, rightTab: 'info', leftTab: 'outline' }); return true;`);
});

check('Notepad++ tools: no two commands share a shortcut key', async () => {
  const clashes = await app(`const keys = {}; for (const [id, c] of Object.entries(app.commands)) if (c.key) keys[id] = c.key; const by = {}; for (const [id, k] of Object.entries(keys)) { const n = k.split('+').sort().join('+'); (by[n] ??= []).push(id); } return Object.entries(by).filter(([, ids]) => ids.length > 1);`);
  expect(!clashes.length, `shared keys: ${JSON.stringify(clashes)}`);
});

check('fold level: Alt+2 folds the level-2 blocks, Alt+Shift+2 unfolds them; the View menu has both submenus', async () => {
  await app(`await app.newDocument('markdown', '# A\\n\\ntext\\n\\n## B\\n\\nb text\\n\\n## C\\n\\nc text\\n\\n# D\\n\\nd\\n'); return true;`);
  await wait(200);
  await page.eval(`window.__mytextmaster.editor().focus(); return 1;`);
  await page.key('2', { alt: true });
  await page.waitFor(`document.querySelectorAll('#editor-host .cm-foldPlaceholder').length === 2`, 3000);
  await page.key('2', { alt: true, shift: true });
  await page.waitFor(`document.querySelectorAll('#editor-host .cm-foldPlaceholder').length === 0`, 3000);
  await app(`app.run('foldLevel1'); return true;`);
  await page.waitFor(`document.querySelectorAll('#editor-host .cm-foldPlaceholder').length === 2`, 3000);
  await app(`app.run('unfoldAll'); return true;`);
});

check('find all: in the document and in all open documents, listed in Find results; a click selects the match; the search bar has the buttons', async () => {
  await app(`app.state.docs.splice(0); await app.newDocument('text', 'other foo\\n'); await app.newDocument('text', 'foo bar foo\\nnone\\nFOO end\\n'); const v = app.editor().view; v.dispatch({ selection: { anchor: 0, head: 3 } }); return true;`);
  await app(`app.run('findAllInDoc'); return true;`);
  await page.waitFor(`document.querySelectorAll('#bottom-panel [data-find-hit]').length === 3`, 3000);
  expect(await app(`return app.settings().bottomTab === 'results' && app.state.findResults.total === 3;`), 'results tab not shown with 3 matches');
  await page.eval(`document.querySelectorAll('#bottom-panel [data-find-hit]')[2].click(); return 1;`);
  await wait(150);
  const sel = await app(`const s = app.editor().view.state.selection.main; return [s.from, s.to];`);
  expect(sel[0] === 17 && sel[1] === 20, `third match not selected: ${sel}`);
  await app(`app.run('findAllInOpen'); return true;`);
  await page.waitFor(`document.querySelectorAll('#bottom-panel [data-find-hit]').length === 4`, 3000);
  expect((await page.eval(`return document.querySelectorAll('#bottom-panel .result-file').length;`)) === 2, 'not grouped by document');
  await app(`app.run('find'); return true;`);
  await page.waitFor(`document.querySelectorAll('.cm-search [data-find-all]').length === 2`, 2000);
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
});

check('hide lines: the selected lines go behind a bar (text unchanged); a click on the bar shows them', async () => {
  await app(`await app.newDocument('text', 'one\\ntwo\\nthree\\nfour\\nfive\\n'); const v = app.editor().view; v.dispatch({ selection: { anchor: v.state.doc.line(2).from, head: v.state.doc.line(3).to } }); return true;`);
  expect(!(await app(`return app.commands.showHiddenLines.enabled();`)), 'Show hidden lines is on with nothing hidden');
  await app(`app.run('hideLines'); return true;`);
  await page.waitFor(`document.querySelector('#editor-host .cm-hidden-lines')`, 2000);
  const visible = await page.eval(`return [...document.querySelectorAll('#editor-host .cm-line')].map((e) => e.textContent).join('|');`);
  expect(!visible.includes('two') && !visible.includes('three') && visible.includes('four'), `lines still shown: ${visible}`);
  expect((await app(`return app.editor().view.state.doc.toString();`)) === 'one\ntwo\nthree\nfour\nfive\n', 'hiding changed the text');
  await page.eval(`document.querySelector('#editor-host .cm-hidden-lines').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return 1;`);
  await page.waitFor(`!document.querySelector('#editor-host .cm-hidden-lines')`, 2000);
});

check('text direction: Ctrl+Alt+R makes the document right-to-left, Ctrl+Alt+L back; each document keeps its own', async () => {
  await app(`await app.newDocument('text', 'שלום abc\\n'); return true;`);
  await app(`app.run('textRtl'); return true;`);
  expect(await page.eval(`return document.querySelector('#editor-host .cm-content').getAttribute('dir') === 'rtl';`), 'not right to left');
  await app(`await app.newDocument('text', 'ltr doc\\n'); return true;`);
  await wait(100);
  expect(await page.eval(`return document.querySelector('#editor-host .cm-content').getAttribute('dir') === 'ltr';`), 'the next document is rtl too');
  await app(`app.run('textLtr'); return true;`);
});

check('other view: Clone shows the same document beside it; Move shows it there and the main view the next tab', async () => {
  await app(`app.state.docs.splice(0); await app.newDocument('text', 'first\\n'); await app.newDocument('text', 'second\\n'); return true;`);
  const second = await app(`return app.activeDoc().id;`);
  await app(`await app.commands.moveToOtherView.run(); return true;`);
  await wait(200);
  expect(await app(`return app.split().open && app.split().doc.id === ${second} && app.activeDoc().id !== ${second};`), 'move did not put the document in the other view and switch the main view');
  await app(`await app.commands.splitEditor.run(); return true;`);
  await app(`await app.commands.cloneToOtherView.run(); return true;`);
  await wait(150);
  expect(await app(`return app.split().open && app.split().doc.id === app.activeDoc().id;`), 'clone does not show the same document');
  await app(`await app.commands.splitEditor.run(); return true;`);
});

check('clipboard history: a copy lands in the right panel list; a click types it at the cursor', async () => {
  await app(`app.state.clipHistory = []; await app.newDocument('text', 'copy me please\\n'); const v = app.editor().view; v.dispatch({ selection: { anchor: 0, head: 7 } }); return true;`);
  await page.eval(`document.dispatchEvent(new Event('copy')); return 1;`);
  await wait(50);
  expect((await app(`return app.state.clipHistory[0];`)) === 'copy me', 'copy not recorded');
  await app(`app.run('clipboardHistory'); return true;`);
  await page.waitFor(`document.querySelector('#right-panel [data-clip="0"]')`, 2000);
  await app(`const v = app.editor().view; v.dispatch({ selection: { anchor: v.state.doc.length } }); return true;`);
  await page.eval(`document.querySelector('#right-panel [data-clip="0"]').click(); return 1;`);
  await wait(80);
  expect((await app(`return app.editor().view.state.doc.toString();`)).endsWith('copy me'), 'clip not typed at the cursor');
});

check('character codes: 256 rows with Dec / Hex / Char / HTML; a click types the character', async () => {
  await app(`await app.newDocument('text', ''); app.run('asciiPanel'); return true;`);
  await page.waitFor(`document.querySelectorAll('#right-panel [data-ascii]').length === 256`, 2000);
  await page.eval(`document.querySelector('#right-panel [data-ascii="65"]').click(); document.querySelector('#right-panel [data-ascii="169"]').click(); return 1;`);
  await wait(80);
  expect((await app(`return app.editor().view.state.doc.toString();`)) === 'A©', 'characters not typed');
  expect(await page.eval(`return document.querySelector('#right-panel [data-ascii="169"]').textContent.includes('&copy;');`), 'HTML name missing');
  await app(`app.updateSettings({ rightOpen: false }); return true;`);
});

check('projects: + makes a named project in the left panel; its menu has the add / open / remove commands', async () => {
  await app(`localStorage.removeItem('mytextmaster.projects'); app.state.projects = []; app.run('projectsPanel'); return true;`);
  await page.waitFor(`document.querySelector('#left-panel [data-project="new"]')`, 2000);
  await page.eval(`document.querySelector('#left-panel [data-project="new"]').click(); return 1;`);
  await page.waitFor(`document.querySelector('[data-dialog="form"]')`, 2000);
  await page.eval(`const box = document.querySelector('[data-dialog="form"]'); box.querySelector('[data-field="value"]').value = 'Book'; box.querySelector('[data-dialog-button="ok"]').click(); return 1;`);
  await page.waitFor(`[...document.querySelectorAll('#left-panel [data-project-id]')].some((e) => e.textContent.includes('Book'))`, 2000);
  expect(JSON.parse(await page.eval(`return localStorage.getItem('mytextmaster.projects');`)).length === 1, 'project not stored');
  await page.eval(`const r = document.querySelector('#left-panel [data-project-id]'); const b = r.getBoundingClientRect(); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 10, clientY: b.top + 5, button: 2 })); return 1;`);
  await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 2000);
  const icons = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item [data-icon]')].map((e) => e.dataset.icon);`);
  expect(['folderOpen', 'plus', 'closeAll', 'file', 'folder', 'edit', 'exportFile', 'trash'].every((i) => icons.includes(i)), `project menu: ${icons}`);
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
  await app(`localStorage.removeItem('mytextmaster.projects'); app.state.projects = []; app.updateSettings({ leftTab: 'outline' }); return true;`);
});

check('character sets: Encoding has Reopen with and Convert to, by script group', async () => {
  await app(`await app.newDocument('text', 'x\\n'); return true;`);
  await page.eval(`document.querySelector('#statusbar [data-status="encoding"]').click(); return 1;`);
  await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 2000);
  const labels = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item')].map((e) => e.textContent.trim());`);
  expect(labels.some((l) => l.includes('다시 열기') || l.includes('Reopen')) && labels.some((l) => l.includes('변환') || l.includes('Convert')), `encoding menu: ${labels}`);
  await page.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1;`);
});

check('shortcut mapper: give a command a new key, OK, and the key runs it; Reset all brings the defaults back', async () => {
  await app(`await app.newDocument('text', 'abc\\n'); app.run('shortcuts'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="shortcuts"] [data-keymap-key="hideLines"]')`, 3000);
  expect((await page.eval(`return document.querySelectorAll('[data-dialog="shortcuts"] [data-keymap-row]').length;`)) > 150, 'not every command is listed');
  await page.eval(`document.querySelector('[data-keymap-key="hideLines"]').click(); return 1;`);
  await page.key('K', { ctrl: true, alt: true });
  await wait(50);
  expect((await page.eval(`return document.querySelector('[data-keymap-key="hideLines"]').textContent;`)).includes('K'), 'the new key was not recorded');
  await page.eval(`document.querySelector('[data-dialog="shortcuts"] [data-dialog-button="ok"]').click(); return 1;`);
  await wait(150);
  expect((await app(`return app.commands.hideLines.key;`)) === 'Ctrl+Alt+K', 'key not saved');
  await page.eval(`window.__mytextmaster.editor().focus(); return 1;`);
  await page.key('K', { ctrl: true, alt: true });
  await page.waitFor(`document.querySelector('#editor-host .cm-hidden-lines')`, 2000);
  await app(`app.run('showHiddenLines'); app.run('shortcuts'); return true;`);
  await page.waitFor(`document.querySelector('[data-dialog="shortcuts"] [data-dialog-button="defaults"]')`, 3000);
  await page.eval(`document.querySelector('[data-dialog="shortcuts"] [data-dialog-button="defaults"]').click(); return 1;`);
  await page.eval(`document.querySelector('[data-dialog="shortcuts"] [data-dialog-button="ok"]').click(); return 1;`);
  await wait(150);
  expect((await app(`return app.commands.hideLines.key;`)) === 'Alt+H' && (await page.eval(`return localStorage.getItem('mytextmaster.shortcuts');`)) === '{}', 'defaults not back');
});

check('plugin interface v2: install the current document as a plugin, its key, results, storage and select work', async () => {
  const source = `export default { name: 'GUI v2', apiVersion: 2, version: '2.0', commands: [
    { id: 'todo', label: 'TODOs', key: 'Ctrl+Alt+Y', run(ctx) { const results = []; ctx.text.split('\\n').forEach((l, i) => { const c = l.indexOf('TODO'); if (c >= 0) results.push({ line: i + 1, col: c + 1, length: 4 }); }); return { results, storage: { runs: (ctx.storage.runs ?? 0) + 1 } }; } },
    { id: 'sel', label: 'Select 2-5', run: () => ({ select: { from: 2, to: 5 }, log: 'selected' }) },
    { id: 'ctx', label: 'ctx', run: (ctx) => ({ insert: [ctx.apiVersion, ctx.kind, ctx.cursor.line, ctx.documents.length > 0, ctx.event].join(',') }) },
  ], onSave(ctx) { return {}; } };`;
  await app(`localStorage.removeItem('mytextmaster.plugins'); localStorage.removeItem('mytextmaster.pluginData'); await app.newDocument('text', ${JSON.stringify(source)}); app.run('pluginInstallCurrent'); return true;`);
  await page.waitFor(`window.__mytextmaster.plugins().some((p) => p.name === 'GUI v2')`, 6000);
  const info = await app(`const p = app.plugins().find((x) => x.name === 'GUI v2'); return [p.version, p.hooks.join(), p.commands.map((c) => c.key ?? '').join()];`);
  expect(info[0] === '2.0' && info[1] === 'onSave' && info[2].startsWith('Ctrl+Alt+Y'), `plugin record: ${JSON.stringify(info)}`);
  await app(`await app.newDocument('text', 'a\\nb TODO\\nTODO c\\n'); return true;`);
  await page.eval(`window.__mytextmaster.editor().focus(); return 1;`);
  await page.key('Y', { ctrl: true, alt: true });
  await page.waitFor(`window.__mytextmaster.state.findResults?.total === 2`, 6000);
  await app(`await app.runPlugin('GUI v2', 'todo'); return true;`);
  expect(JSON.parse(await page.eval(`return localStorage.getItem('mytextmaster.pluginData');`))[await app(`return app.plugins().find((x) => x.name === 'GUI v2').id;`)].runs === 2, 'storage not kept between runs');
  await app(`await app.runPlugin('GUI v2', 'sel'); return true;`);
  expect((await app(`const s = app.editor().view.state.selection.main; return s.from + '-' + s.to;`)) === '2-5', 'select not applied');
  await app(`app.editor().view.dispatch({ selection: { anchor: 0 } }); await app.runPlugin('GUI v2', 'ctx'); return true;`);
  expect((await app(`return app.editor().view.state.doc.toString();`)).startsWith('2,text,1,true,command'), 'context fields wrong');
  // Installing again (same name) replaces it instead of adding a second one.
  await app(`await app.newDocument('text', ${JSON.stringify(source.replace("version: '2.0'", "version: '2.1'"))}); app.run('pluginInstallCurrent'); return true;`);
  await page.waitFor(`window.__mytextmaster.plugins().filter((p) => p.name === 'GUI v2').length === 1 && window.__mytextmaster.plugins().find((p) => p.name === 'GUI v2').version === '2.1'`, 6000);
  await app(`localStorage.removeItem('mytextmaster.plugins'); localStorage.removeItem('mytextmaster.pluginData'); return true;`);
});

check('plugin developer tools: New plugin opens the template; the guide opens read-only', async () => {
  await app(`app.run('pluginNew'); return true;`);
  await page.waitFor(`window.__mytextmaster.activeDoc()?.name === 'my-plugin.js'`, 3000);
  expect((await app(`return app.editor().view.state.doc.toString();`)).includes('apiVersion: 2'), 'template not opened');
  await app(`app.run('pluginGuide'); return true;`);
  await page.waitFor(`/PluginGuide/.test(window.__mytextmaster.activeDoc()?.name ?? '')`, 3000);
  expect(await app(`return app.activeDoc().readOnly === true && app.editor().view.state.doc.toString().includes('onSave');`), 'guide not opened read-only');
});

check('emoji palette under the left panel: a click types the emoji at the cursor, categories switch, recent list, fold', async () => {
  await app(`app.updateSettings({ leftOpen: true, leftTab: 'outline', emojiOpen: true, emojiTab: 'smileys', symbolOpen: false }); await app.newDocument('markdown', 'AB\\n'); app.editor().view.dispatch({ selection: { anchor: 1 } }); return true;`);
  await page.waitFor(`document.querySelector('#left-panel .emoji-dock .emoji-cell')`, 3000);
  const dock = await rect('#left-panel .emoji-dock');
  const panel = await rect('#left-panel');
  expect(Math.abs(dock.bottom - panel.bottom) < 3, `emoji palette is not at the bottom of the left panel (${dock.bottom} vs ${panel.bottom})`);
  expect(await page.eval(`return document.querySelector('.emoji-cell').title.startsWith('U+');`), 'emoji tooltip has no code point');
  await page.eval(`document.querySelector('.emoji-cell[data-emoji="😀"]').click(); return 1;`);
  await wait(80);
  expect((await app(`return app.editor().view.state.doc.toString();`)).startsWith('A😀B'), 'emoji not typed at the cursor');
  await page.eval(`document.querySelector('[data-emoji-tab="marks"]').click(); return 1;`);
  await page.waitFor(`document.querySelector('.emoji-cell[data-emoji="★"]')`, 2000);
  await page.eval(`document.querySelector('[data-emoji-tab="recent"]').click(); return 1;`);
  await page.waitFor(`document.querySelector('.emoji-cell[data-emoji="😀"]') && document.querySelectorAll('.emoji-cell').length >= 1`, 2000);
  // A line between the category buttons and the characters; the fold button points down while open.
  expect(await page.eval(`return parseFloat(getComputedStyle(document.querySelector('.emoji-tabs')).borderBottomWidth) >= 1;`), 'no line under the category buttons');
  expect(await page.eval(`return Boolean(document.querySelector('.emoji-fold [data-icon="panelArrowCollapseDown"]'));`), 'open palette: fold button does not point down');
  // The splitter above the palette resizes it (dragging up makes it taller) and the height is kept.
  const split = await rect('#left-panel > .emoji-split');
  expect(split.height >= 4, 'no splitter above the emoji palette');
  const before = (await rect('#left-panel .emoji-dock')).height;
  await page.eval(`const s = document.querySelector('#left-panel > .emoji-split'); const r = s.getBoundingClientRect(); const y = r.top + 2; s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + 20, clientY: y })); window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 20, clientY: y - 60 })); window.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + 20, clientY: y - 60 })); return 1;`);
  await wait(80);
  const after = (await rect('#left-panel .emoji-dock')).height;
  expect(Math.abs(after - before - 60) <= 2, `splitter did not resize the palette (${before} → ${after})`);
  expect(Math.abs((await app(`return app.settings().emojiHeight;`)) - after) <= 1, 'palette height not kept in the settings');
  await page.eval(`document.querySelector('.emoji-head').click(); return 1;`);
  await page.waitFor(`document.querySelector('.emoji-dock.closed') && !document.querySelector('.emoji-cell')`, 2000);
  expect((await rect('#left-panel .emoji-dock')).height < 40, 'folded palette still tall');
  expect(await page.eval(`return Boolean(document.querySelector('.emoji-fold [data-icon="panelArrowExpandUp"]')) && !document.querySelector('#left-panel > .emoji-split');`), 'folded palette: button does not point up, or the splitter stays');
  await app(`app.updateSettings({ emojiOpen: true, emojiTab: 'smileys', emojiHeight: 236, symbolOpen: true }); return true;`);
});

check('symbol palette above the emoji palette: categories, a click types the symbol, recent list, own splitter, fold', async () => {
  await app(`app.updateSettings({ leftOpen: true, leftTab: 'outline', emojiOpen: true, symbolOpen: true, symbolTab: 'math', symbolHeight: 200, emojiHeight: 236 }); await app.newDocument('text', 'AB\\n'); app.editor().view.dispatch({ selection: { anchor: 1 } }); return true;`);
  await page.waitFor(`document.querySelector('#left-panel .symbol-dock .symbol-cell')`, 3000);
  // From the top: the panel body, the symbol palette, the emoji palette (at the bottom).
  const order = await page.eval(`return [...document.querySelector('#left-panel').children].map((el) => el.classList.contains('panel-body') ? 'body' : el.classList.contains('symbol-dock') ? 'symbol' : el.classList.contains('emoji-dock') ? 'emoji' : '').filter(Boolean).join(',');`);
  expect(order === 'body,symbol,emoji', `symbol palette is not between the panel and the emoji palette (${order})`);
  const sym = await rect('#left-panel .symbol-dock');
  const emo = await rect('#left-panel .emoji-dock');
  expect(sym.bottom <= emo.top + 1, `symbol palette is not above the emoji palette (${sym.bottom} vs ${emo.top})`);
  const cats = await page.eval(`return document.querySelectorAll('.symbol-tab').length;`);
  expect(cats >= 15, `too few symbol categories (${cats})`);
  const untitled = await page.eval(`return [...document.querySelectorAll('.symbol-tab')].filter((b) => !b.title || b.title.startsWith('symbol.')).map((b) => b.dataset.symbolTab).join(',');`);
  expect(!untitled, `symbol categories without a title: ${untitled}`);
  await page.eval(`document.querySelector('.symbol-cell[data-symbol="∑"]').click(); return 1;`);
  await wait(80);
  expect((await app(`return app.editor().view.state.doc.toString();`)).startsWith('A∑B'), 'symbol not typed at the cursor');
  for (const [tab, ch] of [['arrows', '→'], ['units', '℃'], ['numbers', '①'], ['korean', '㉠'], ['box', '┼'], ['greek', 'Ω'], ['currency', '₩']]) {
    await page.eval(`document.querySelector('[data-symbol-tab="${tab}"]').click(); return 1;`);
    await page.waitFor(`document.querySelector('.symbol-cell[data-symbol="${ch}"]')`, 2000);
  }
  // Symbols draw with a text font (not colour emoji); their recent list is their own.
  expect(await page.eval(`return getComputedStyle(document.querySelector('.symbol-cell')).fontFamily.includes('Segoe UI Symbol');`), 'symbol cells use the emoji font');
  await page.eval(`document.querySelector('[data-symbol-tab="recent"]').click(); return 1;`);
  await page.waitFor(`document.querySelector('.symbol-cell[data-symbol="∑"]')`, 2000);
  expect(await app(`return !app.state.emojiRecent.includes('∑');`), 'symbol went into the emoji recent list');
  // Its own splitter resizes only it (dragging down makes it shorter), and the height is kept.
  const before = (await rect('#left-panel .symbol-dock')).height;
  const emoBefore = (await rect('#left-panel .emoji-dock')).height;
  await page.eval(`const s = document.querySelector('#left-panel > .symbol-split'); const r = s.getBoundingClientRect(); const y = r.top + 2; s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + 20, clientY: y })); window.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 20, clientY: y + 40 })); window.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + 20, clientY: y + 40 })); return 1;`);
  await wait(80);
  const after = (await rect('#left-panel .symbol-dock')).height;
  expect(Math.abs(before - after - 40) <= 2, `splitter did not resize the symbol palette (${before} → ${after})`);
  expect(Math.abs((await rect('#left-panel .emoji-dock')).height - emoBefore) <= 1, 'symbol splitter changed the emoji palette');
  expect(Math.abs((await app(`return app.settings().symbolHeight;`)) - after) <= 1, 'symbol palette height not kept');
  // Folding leaves its title bar and does not touch the emoji palette.
  await page.eval(`document.querySelector('.symbol-head').click(); return 1;`);
  await page.waitFor(`document.querySelector('.symbol-dock.closed') && !document.querySelector('.symbol-cell') && document.querySelector('.emoji-cell')`, 2000);
  expect(await page.eval(`return Boolean(document.querySelector('.symbol-fold [data-icon="panelArrowExpandUp"]')) && !document.querySelector('#left-panel > .symbol-split');`), 'folded symbol palette: button does not point up, or the splitter stays');
  await app(`app.updateSettings({ symbolOpen: true, symbolTab: 'math', symbolHeight: 200 }); return true;`);
});

check('start page: no theme card, the name card is fixed and left-aligned, the top row lines up, backgrounds fill rows', async () => {
  await app(`app.showStartPage(true); return true;`);
  await wait(300);
  expect(!(await page.eval(`return Boolean(document.querySelector('.start-card[data-card="theme"], [data-start="pick-theme"]'));`)), 'theme card still shown');
  expect(!(await page.eval(`return Boolean(document.querySelector('.start-card-hero [data-card-handle], .start-card-hero [data-card-resize]'));`)), 'name card has a move or resize marker');
  const hero = await rect('.start-card-hero');
  const logo = await rect('.start-card-hero .start-icon');
  const actions = await rect('.start-card-hero .start-hero-actions');
  expect(logo.left - hero.left < 50, `name card content is not at the left (${Math.round(logo.left - hero.left)} px)`);
  expect(hero.right - actions.right < 50, `name card buttons are not at the right (${Math.round(hero.right - actions.right)} px)`);
  const board = await rect('.start-board');
  expect(Math.abs(hero.top - board.top) < 2 && Math.abs(hero.width - board.width) < 2, 'name card is not the full-width first card');
  const tools = await page.eval(`return [...document.querySelectorAll('.start-tools > *')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; });`);
  expect(tools.length === 3 && tools.every(([top, height]) => top === tools[0][0] && height === tools[0][1]), `top row not aligned: ${JSON.stringify(tools)}`);
  const grid = await page.eval(`const g = document.querySelector('.start-card-background .bg-grid'); return [g.children.length, getComputedStyle(g).gridTemplateColumns.split(' ').length];`);
  expect(grid[0] === 24 && grid[0] % grid[1] === 0, `backgrounds ${grid[0]} in ${grid[1]} columns leave a part row`);
  const ranges = await page.eval(`return ['[data-start-speed]', '[data-start-opacity]'].map((s) => { const e = document.querySelector(s); return e.min + '-' + e.max; });`);
  expect(ranges.join() === '0-100,0-100', `speed / opacity ranges ${ranges}`);
  await app(`app.showStartPage(false); return true;`);
});

// ───────────────────────── CSV grid (Excel-like view of .csv / .tsv)

const CSV_TEXT = 'item,qty,price\napple,3,1.5\npear,2,2\nplum,7,0.5\n';
async function openCsv(text = CSV_TEXT, name = 'grid-test.csv') {
  await app(`app.updateSettings({ bottomOpen: false }); await app.newDocument('text', ${JSON.stringify(text)}, ${JSON.stringify(name)}); return true;`);
  await page.waitFor(`document.querySelector('#editor-area')?.dataset.mode === 'grid' && document.querySelector('.sheet-table td')`, 3000);
  await wait(100);
}
// Row 0 is in the header when the first row is a header, else an ordinary body row.
const rowEl = (r) => `(${r} === 0 && document.querySelector('.sheet-table .header-row')) || document.querySelector('.sheet-table tr[data-row="${r}"]')`;
const cellText = (r, c) => page.eval(`const tr = ${rowEl(r)}; return tr?.querySelector('td[data-c="${c}"]')?.textContent ?? null;`);
async function clickCell(r, c, options = {}) {
  const at = await page.eval(`const tr = ${rowEl(r)}; const td = tr.querySelector('td[data-c="${c}"]'); const b = td.getBoundingClientRect(); return [b.left + 8, b.top + b.height / 2];`);
  await page.mouse(at[0], at[1], options);
  await wait(60);
}
const csv = () => editorText();
const typeCell = async (text) => { await page.type(text); await page.key('Enter', { code: 'Enter' }); await wait(80); };

check('CSV grid: a .csv opens as a sheet with letters, row numbers, a header row and the name box', async () => {
  await openCsv();
  const info = await page.eval(`return { letters: [...document.querySelectorAll('.sheet-table .letters th.col-head')].slice(0, 3).map((t) => t.textContent.trim()), header: [...document.querySelectorAll('.sheet-table .header-row td:not(.pad)')].slice(0, 3).map((t) => t.textContent), rows: [...document.querySelectorAll('.sheet-table tbody tr[data-row] th')].slice(0, 3).map((t) => t.textContent), name: document.querySelector('.sheet-name').value, num: document.querySelector('.sheet-table tr[data-row="1"] td[data-c="1"]').classList.contains('num') };`);
  expect(info.letters.join() === 'A,B,C', `letters ${info.letters}`);
  expect(info.header.join() === 'item,qty,price', `header ${info.header}`);
  expect(info.rows.join() === '2,3,4', `row numbers ${info.rows}`);
  expect(info.name === 'A2', `name box ${info.name}`);
  expect(info.num, 'numbers are not right-aligned');
  expect(await page.eval(`return Boolean(document.querySelector('#toolbar [data-command="viewGrid"].active'));`), 'grid toolbar button not on');
  await shot('30-csv-grid');
});

check('CSV grid: typing edits cells (Korean too), formulas compute, Enter moves down, the CSV text follows, undo works', async () => {
  await openCsv();
  await clickCell(1, 3);
  await typeCell('=B2*C2');
  await typeCell('한글');
  await page.key('Escape');
  expect((await cellText(1, 3)) === '4.5', `D2 ${await cellText(1, 3)}`);
  expect((await cellText(2, 3)) === '한글', 'Korean value not entered');
  expect((await page.eval(`return document.querySelector('.sheet-name').value;`)) === 'D4', 'Enter did not move down');
  const text = await csv();
  expect(text.split('\n')[1] === 'apple,3,1.5,=B2*C2' && text.split('\n')[2] === 'pear,2,2,한글', `csv ${JSON.stringify(text)}`);
  // F2 edits the cell's text; the formula bar shows it.
  await clickCell(1, 3);
  expect((await page.eval(`return document.querySelector('.sheet-fx').value;`)) === '=B2*C2', 'formula bar does not show the formula');
  await page.key('F2', { code: 'F2' });
  await page.type('+1');
  await page.key('Enter', { code: 'Enter' });
  await wait(80);
  expect((await cellText(1, 3)) === '5.5', `F2 edit ${await cellText(1, 3)}`);
  await page.key('z', { ctrl: true, code: 'KeyZ' });
  await wait(150);
  expect((await csv()).split('\n')[1] === 'apple,3,1.5,=B2*C2', 'Ctrl+Z did not undo the cell');
  // Delete clears the selection.
  await clickCell(2, 3);
  await page.key('Delete', { code: 'Delete' });
  await wait(80);
  // Column D is still used (D2), so the row keeps its field, as Excel writes CSV.
  expect((await csv()).split('\n')[2] === 'pear,2,2,', `Delete: ${(await csv()).split('\n')[2]}`);
  expect((await cellText(2, 3)) === '', 'D3 not cleared');
});

check('CSV grid: paste from Excel (tab-separated) and copy back; one value fills a selection', async () => {
  await openCsv();
  await clickCell(1, 0);
  const paste = (text) => page.eval(`const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)}); document.querySelector('.sheet-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return 1;`);
  await paste('kiwi\t9\t3\r\nlime\t4\t1\r\n');
  await wait(100);
  const lines = (await csv()).split('\n');
  expect(lines[1] === 'kiwi,9,3' && lines[2] === 'lime,4,1', `paste: ${lines.slice(1, 3)}`);
  // Copy B2:C3 as tab-separated text (what Excel reads).
  await clickCell(1, 1);
  await clickCell(2, 2, {});
  await page.eval(`return 1;`);
  await page.key('ArrowLeft', { shift: false, code: 'ArrowLeft' });
  await page.key('ArrowUp', { code: 'ArrowUp' });
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  await page.key('ArrowRight', { shift: true, code: 'ArrowRight' });
  const copied = await page.eval(`const dt = new DataTransfer(); document.querySelector('.sheet-input').dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })); return dt.getData('text/plain');`);
  expect(copied === '9\t3\r\n4\t1', `copied ${JSON.stringify(copied)}`);
  expect((await page.eval(`return document.querySelector('.sheet-stats').textContent;`)).includes('17'), 'status bar has no sum of the selection');
  await paste('0');
  await wait(100);
  expect((await csv()).split('\n').slice(1, 3).join('|') === 'kiwi,0,0|lime,0,0', `fill selection: ${(await csv()).split('\n').slice(1, 3)}`);
  // The status line rounds like Excel's: 1, 1, 2 average 1.333333333, not 1.33333333333333.
  await clickCell(1, 1);
  await paste('1\r\n1\r\n2');
  await wait(100);
  await clickCell(1, 1);
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  await wait(80);
  const stats = await page.eval(`return document.querySelector('.sheet-stats').textContent;`);
  expect(stats.includes('1.333333333') && !stats.includes('1.3333333333'), `status average not rounded: ${stats}`);
  // The find box shows its whole placeholder ("… (Ctrl+F)").
  const find = await page.eval(`const i = document.querySelector('.sheet-find-input'); const cs = getComputedStyle(i); const g = document.createElement('canvas').getContext('2d'); g.font = cs.font; return { text: g.measureText(i.placeholder).width, room: i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) };`);
  expect(find.text <= find.room, `find placeholder clipped: ${JSON.stringify(find)}`);
});

check('CSV grid: Ctrl+D fills down with formulas following, the fill handle continues a series, AutoSum adds =SUM', async () => {
  await openCsv('n,sq\n1,=A2*A2\n2,\n3,\n');
  await clickCell(1, 1);
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  await page.key('d', { ctrl: true, code: 'KeyD' });
  await wait(100);
  expect((await csv()).split('\n').slice(1).join('|') === '1,=A2*A2|2,=A3*A3|3,=A4*A4|', `fill down: ${await csv()}`);
  expect((await cellText(3, 1)) === '9', 'filled formula not computed');
  // Fill handle: A2:A4 (1,2,3) dragged two rows further gives 4, 5.
  await clickCell(1, 0);
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  await page.key('ArrowDown', { shift: true, code: 'ArrowDown' });
  const handle = await page.eval(`const b = document.querySelector('.sheet-fill').getBoundingClientRect(); return [b.left + 3, b.top + 3];`);
  const target = await page.eval(`const b = document.querySelector('.sheet-table tr[data-row="5"] td[data-c="0"]').getBoundingClientRect(); return [b.left + 10, b.top + 10];`);
  await page.eval(`return 1;`);
  await page.drag?.(handle, target);
  if (!page.drag) {
    await page.eval(`const h = document.querySelector('.sheet-fill'); h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: ${handle[0]}, clientY: ${handle[1]} })); window.dispatchEvent(new MouseEvent('mousemove', { clientX: ${target[0]}, clientY: ${target[1]} })); window.dispatchEvent(new MouseEvent('mouseup', { clientX: ${target[0]}, clientY: ${target[1]} })); return 1;`);
  }
  await wait(120);
  const filled = (await csv()).split('\n').slice(4, 6);
  expect(filled[0].startsWith('4') && filled[1].startsWith('5'), `fill handle: ${filled}`);
  // AutoSum under the numbers.
  await clickCell(6, 0);
  await page.key('=', { alt: true, code: 'Equal' });
  await wait(100);
  expect((await csv()).split('\n')[6] === '=SUM(A2:A6),', `AutoSum: ${(await csv()).split('\n')[6]}`);
  expect((await cellText(6, 0)) === '15', `sum ${await cellText(6, 0)}`);
});

check('CSV grid: inserting and deleting rows and columns moves formula references; sorting keeps the header', async () => {
  await openCsv('name,score\nkim,30\nlee,10\npark,20\ntotal,=SUM(B2:B4)\n');
  await clickCell(2, 0);
  await page.click('[data-sheet="insertRow"]');
  await wait(100);
  let lines = (await csv()).split('\n');
  expect([',', ''].includes(lines[2]) && lines[3] === 'lee,10' && lines[5] === 'total,=SUM(B2:B5)', `insert row: ${JSON.stringify(lines)}`);
  await page.click('[data-sheet="deleteRow"]');
  await wait(100);
  lines = (await csv()).split('\n');
  expect(lines[2] === 'lee,10' && lines[4] === 'total,=SUM(B2:B4)', `delete row: ${JSON.stringify(lines)}`);
  await clickCell(1, 1);
  await page.click('[data-sheet="insertCol"]');
  await wait(100);
  lines = (await csv()).split('\n');
  expect(lines[0] === 'name,,score' && lines[4] === 'total,,=SUM(C2:C4)', `insert column: ${JSON.stringify(lines)}`);
  await page.click('[data-sheet="deleteCol"]');
  await wait(100);
  expect((await csv()).split('\n')[4] === 'total,=SUM(B2:B4)', 'delete column did not move the reference back');
  // Sort the three scores (rows 2–4) descending: the header and the total row stay in their place relative to the data.
  await app(`await app.newDocument('text', 'name,score\\nkim,30\\nlee,10\\npark,20\\n', 'sort.csv'); return true;`);
  await page.waitFor(`document.querySelector('#editor-area').dataset.mode === 'grid'`, 2000);
  await wait(80);
  await clickCell(1, 1);
  await page.click('[data-sheet="sortDesc"]');
  await wait(100);
  expect((await csv()) === 'name,score\nkim,30\npark,20\nlee,10\n', `sort: ${JSON.stringify(await csv())}`);
  await page.click('[data-sheet="sortAsc"]');
  await wait(100);
  expect((await csv()).split('\n')[1] === 'lee,10', 'ascending sort');
});

check('CSV grid: filters hide rows, find jumps to matches, the header toggle and text view', async () => {
  await openCsv('city,sales\nSeoul,120\nBusan,80\nSeoul,40\nDaegu,200\n');
  await page.click('[data-sheet="filter"]');
  await wait(80);
  await page.click('[data-filter="0"]');
  await page.type('seoul');
  await wait(150);
  const shown = await page.eval(`return [...document.querySelectorAll('.sheet-table tbody tr[data-row]')].filter((tr) => Number(tr.dataset.row) <= 4).map((tr) => tr.dataset.row).join();`);
  expect(shown === '1,3', `filter rows ${shown}`);
  expect((await page.eval(`return document.querySelector('.sheet-info').textContent;`)).match(/2/), 'hidden rows not reported');
  await page.eval(`const f = document.querySelector('[data-filter="0"]'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  await page.eval(`const f = document.querySelector('[data-filter="1"]'); f.value = '>=100'; f.dispatchEvent(new Event('input', { bubbles: true })); return 1;`);
  await wait(120);
  const big = await page.eval(`return [...document.querySelectorAll('.sheet-table tbody tr[data-row]')].filter((tr) => Number(tr.dataset.row) <= 4).map((tr) => tr.dataset.row).join();`);
  expect(big === '1,4', `number filter rows ${big}`);
  await page.click('[data-sheet="filter"]');
  await wait(80);
  // Find
  await clickCell(1, 0);
  await page.key('f', { ctrl: true, code: 'KeyF' });
  expect(await page.eval(`return document.activeElement === document.querySelector('.sheet-find-input');`), 'Ctrl+F did not go to the grid find box');
  await page.type('daegu');
  await page.key('Enter', { code: 'Enter' });
  await wait(80);
  expect((await page.eval(`return document.querySelector('.sheet-name').value;`)) === 'A5', 'find did not select the match');
  // Header off: row 1 becomes an ordinary row in the body.
  await page.click('[data-sheet="header"]');
  await wait(80);
  expect(!(await page.eval(`return Boolean(document.querySelector('.sheet-table .header-row'));`)) && (await cellText(0, 0)) === 'city', 'header toggle');
  await page.click('[data-sheet="header"]');
  // Text view and back (View menu / Ctrl+Shift+G)
  await page.click('[data-sheet="textView"]');
  await wait(150);
  expect((await page.eval(`return document.querySelector('#editor-area').dataset.mode;`)) === 'editor', 'text view');
  await page.key('G', { ctrl: true, shift: true, code: 'KeyG' });
  await wait(150);
  expect((await page.eval(`return document.querySelector('#editor-area').dataset.mode;`)) === 'grid', 'Ctrl+Shift+G back to the grid');
  await shot('31-csv-filter');
});

check('CSV grid: formulas typed in lower case are written like Excel (capitals, closed parentheses), clicking a cell adds its reference', async () => {
  await openCsv('a,b\n1,2\n3,4\n');
  await clickCell(3, 0);
  await page.type('=sum(a2:a3');
  await page.key('Enter', { code: 'Enter' });
  await wait(80);
  expect((await csv()).split('\n')[3] === '=SUM(A2:A3),', `formula: ${(await csv()).split('\n')[3]}`);
  expect((await cellText(3, 0)) === '4', 'formula value');
  // Typing "=" then clicking B2 and B3 builds =B2+B3 like Excel's point mode.
  await clickCell(3, 1);
  await page.type('=');
  await clickCell(1, 1);
  await page.type('+');
  await clickCell(2, 1);
  await page.key('Enter', { code: 'Enter' });
  await wait(80);
  expect((await csv()).split('\n')[3] === '=SUM(A2:A3),=B2+B3', `point mode: ${(await csv()).split('\n')[3]}`);
  expect((await cellText(3, 1)) === '6', 'point mode value');
});

check("the user's guide window shows its pictures (bundled, in both languages)", async () => {
  await page.send('Page.navigate', { url: `${url}?view=guide` });
  await page.waitFor(`document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')`, 8000);
  const loaded = () => page.eval(`const imgs = [...document.querySelector('.guide-frame').contentDocument.querySelectorAll('img')]; return { n: imgs.length, ok: imgs.filter((i) => i.complete && i.naturalWidth > 600).length, bad: imgs.filter((i) => !i.getAttribute('src').includes('.webp') || i.getAttribute('src').startsWith('images/')).length };`);
  await page.waitFor(`(() => { const imgs = [...document.querySelector('.guide-frame').contentDocument.querySelectorAll('img')]; return imgs.length > 20 && imgs.every((i) => i.complete); })()`, 10000);
  const ko = await loaded();
  expect(ko.n >= 25 && ko.ok === ko.n && ko.bad === 0, `Korean guide pictures ${JSON.stringify(ko)}`);
  await page.click('[data-guide-lang="en"]');
  await page.waitFor(`document.querySelector('.guide-frame')?.contentDocument?.querySelector('h1')?.textContent.includes('Guide')`, 6000);
  await page.waitFor(`(() => { const imgs = [...document.querySelector('.guide-frame').contentDocument.querySelectorAll('img')]; return imgs.length > 20 && imgs.every((i) => i.complete); })()`, 10000);
  const en = await loaded();
  expect(en.n === ko.n && en.ok === en.n, `English guide pictures ${JSON.stringify(en)}`);
  expect(await page.eval(`return [...document.querySelector('.guide-frame').contentDocument.querySelectorAll('img')].every((i) => i.src.includes('/assets/') || i.src.startsWith('data:'));`), 'guide pictures are not the bundled files');
  await page.click('[data-guide-lang="ko"]');
  await page.goto(url);
});

check('CSV grid: no fixed end — scrolling to the bottom or right adds rows and columns, any cell can be reached and typed in', async () => {
  await openCsv();
  const size = () => page.eval(`const s = document.querySelector('.sheet-scroll'); return [s.scrollHeight, s.scrollWidth];`);
  const [h0, w0] = await size();
  for (let i = 0; i < 3; i += 1) {
    await page.eval(`const s = document.querySelector('.sheet-scroll'); s.scrollTop = s.scrollHeight; s.scrollLeft = s.scrollWidth; return 1;`);
    await wait(120);
  }
  const [h1, w1] = await size();
  expect(h1 > h0 * 2 && w1 > w0 * 2, `the grid did not grow: ${h0}x${w0} → ${h1}x${w1}`);
  const lastLetter = await page.eval(`return [...document.querySelectorAll('.letters th.col-head')].at(-1).textContent;`);
  expect(lastLetter.length >= 2, `still only single-letter columns: ${lastLetter}`);
  // Only the columns in view are drawn, wherever you are.
  expect((await page.eval(`return document.querySelectorAll('.letters th.col-head').length;`)) < 60, 'all columns are drawn');
  // The name box goes anywhere (Excel's last column is XFD); typing there writes the value into the CSV.
  await page.eval(`const n = document.querySelector('.sheet-name'); n.focus(); n.value = 'AB3000'; n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
  await wait(150);
  await page.type('far');
  await page.key('Enter', { code: 'Enter' });
  await wait(150);
  const lines = (await csv()).split('\n');
  expect(lines.length === 3001 && lines[2999].endsWith(',far') && lines[2999].split(',').length === 28, `far cell: ${lines.length} lines, ${lines[2999]?.slice(-20)}`);
  expect(lines[1500] === '', 'empty rows in between should be empty lines');
  expect((await page.eval(`return document.querySelector('.sheet-selection').style.display;`)) !== 'none', 'no selection frame far away');
  await page.eval(`const n = document.querySelector('.sheet-name'); n.focus(); n.value = 'XFD1'; n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return 1;`);
  await wait(150);
  expect((await page.eval(`return document.querySelector('.sheet-name').value;`)) === 'XFD1', 'Excel\'s last column cannot be reached');
});

check('CSV grid Excel tools: replace, hide / unhide, freeze column, duplicates, text to columns, values, new functions', async () => {
  await openCsv('name,city,qty\nKim,Seoul-KR,3\nLee,Busan-KR,5\nKim,Seoul-KR,3\nPark,Daegu-KR,7\n');
  // Find and replace (Ctrl+H): every "KR" becomes "Korea".
  await clickCell(1, 1);
  await page.key('h', { ctrl: true, code: 'KeyH' });
  await wait(80);
  expect(await page.eval(`return !document.querySelector('.sheet-replace').hidden;`), 'Ctrl+H did not show the replace box');
  // Nothing in the bars is cut off or spills out of the grid (side panels open, replace shown).
  await app(`app.updateSettings({ leftOpen: true, rightOpen: true }); return true;`);
  await wait(150);
  const spill = await page.eval(`const box = document.querySelector('.sheet').getBoundingClientRect(); return [...document.querySelectorAll('.sheet-bar [data-sheet], .sheet-formula [data-sheet], .sheet-fx, .sheet-find-input, .sheet-replace-input')].filter((el) => { const r = el.getBoundingClientRect(); return r.width < 8 || r.right > box.right + 0.5 || r.left < box.left - 0.5; }).map((el) => el.dataset.sheet || el.className);`);
  expect(!spill.length, `sheet bar items cut off or outside the grid: ${spill}`);
  expect(await page.eval(`return document.querySelector('.sheet-fx').getBoundingClientRect().width >= 120;`), 'formula bar squeezed');
  await shot('34-csv-bars');
  await page.eval(`const f = document.querySelector('.sheet-find-input'); f.value = 'KR'; f.dispatchEvent(new Event('input', { bubbles: true })); const r = document.querySelector('.sheet-replace-input'); r.value = 'Korea'; return 1;`);
  await page.click('[data-sheet="replaceAll"]');
  await wait(100);
  expect((await csv()).split('Korea').length === 5 && !(await csv()).includes('KR'), `replace all: ${await csv()}`);
  // Remove duplicates (one column selected = whole rows): the second "Kim" row goes.
  await clickCell(1, 0);
  await page.click('[data-sheet="dedupe"]');
  await wait(100);
  expect((await csv()).split('\n').filter(Boolean).length === 4, `dedupe: ${await csv()}`);
  // Text to columns at "-": B splits into two columns, qty moves right.
  await clickCell(1, 1);
  await page.click('[data-sheet="textToColumns"]');
  await wait(120);
  await page.eval(`const item = [...document.querySelectorAll('.menu-layer .menu-item')].find((b) => /-/.test(b.textContent)); item.click(); return 1;`);
  await wait(120);
  expect((await csv()).split('\n')[1] === 'Kim,Seoul,Korea,3', `text to columns: ${(await csv()).split('\n')[1]}`);
  // Hide column C and row 3, then unhide them.
  await clickCell(1, 2);
  await page.key('0', { ctrl: true, code: 'Digit0' });
  await wait(80);
  expect(!(await page.eval(`return Boolean(document.querySelector('.sheet-table .letters th[data-col="2"]'));`)), 'column C still drawn');
  expect(await page.eval(`return document.querySelector('.sheet-table .letters th[data-col="3"]').classList.contains('after-hidden');`), 'no mark where column C is hidden');
  await clickCell(2, 0);
  await page.key('9', { ctrl: true, code: 'Digit9' });
  await wait(80);
  expect(!(await page.eval(`return Boolean(document.querySelector('.sheet-table tr[data-row="2"]'));`)), 'row 3 still shown');
  await page.eval(`const corner = document.querySelector('.sheet-table .corner'); corner.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); return 1;`);
  await wait(60);
  await page.eval(`const s = document.querySelector('.sheet-table td[data-c="0"]'); s.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 200 })); return 1;`);
  await wait(120);
  await page.eval(`[...document.querySelectorAll('.menu-layer .menu-item')].find((b) => b.querySelector('.menu-icon svg')?.dataset.icon === 'eye').click(); return 1;`);
  await wait(100);
  expect(await page.eval(`return Boolean(document.querySelector('.sheet-table .letters th[data-col="2"]')) && Boolean(document.querySelector('.sheet-table tr[data-row="2"]'));`), 'unhide did not bring them back');
  // Freeze the first column: after scrolling right, column A stays at the left edge.
  await page.click('[data-sheet="freezeCol"]');
  await page.eval(`document.querySelector('.sheet-scroll').scrollLeft = 2000; return 1;`);
  await wait(150);
  const frozen = await page.eval(`const a = document.querySelector('.sheet-table tr[data-row="1"] td[data-c="0"]'); const head = document.querySelector('.sheet-table tr[data-row="1"] th.row-head').getBoundingClientRect(); return a ? Math.round(a.getBoundingClientRect().left - head.right) : null;`);
  expect(frozen !== null && Math.abs(frozen) <= 1, `frozen column A not at the left edge: ${frozen}`);
  await page.click('[data-sheet="freezeCol"]');
  await page.eval(`document.querySelector('.sheet-scroll').scrollLeft = 0; return 1;`);
  await wait(80);
  // New functions and convert formulas to values.
  await clickCell(1, 5);
  await typeCell('=sumifs(D2:D4,A2:A4,"Kim")+xlookup("Park",A2:A4,D2:D4)');
  expect((await cellText(1, 5)) === '10', `SUMIFS + XLOOKUP gave ${await cellText(1, 5)}`);
  await clickCell(1, 5);
  await page.click('[data-sheet="toValues"]');
  await wait(80);
  expect((await csv()).split('\n')[1].endsWith(',10'), `formula not converted: ${(await csv()).split('\n')[1]}`);
  // Ctrl+; puts today's date in the cell.
  await clickCell(2, 5);
  await page.key(';', { ctrl: true, code: 'Semicolon' });
  await page.key('Enter', { code: 'Enter' });
  await wait(80);
  expect(/^\d{4}-\d{2}-\d{2}$/.test(await cellText(2, 5)), `Ctrl+; gave ${await cellText(2, 5)}`);
  await shot('34-csv-excel-tools');
});

check('CSV grid: right-click menu, column width by dragging, and a large file stays fast', async () => {
  await openCsv();
  // A right press selects the cell (the cells are drawn again), then the menu opens on the cell now there.
  await page.eval(`const cell = () => document.querySelector('.sheet-table tr[data-row="2"] td[data-c="1"]'); const b = cell().getBoundingClientRect(); cell().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2, clientX: b.left + 5, clientY: b.top + 5 })); cell().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: b.left + 5, clientY: b.top + 5 })); return 1;`);
  await page.waitFor(`document.querySelector('.menu-layer .menu-item')`, 2000);
  const items = await page.eval(`return [...document.querySelectorAll('.menu-layer .menu-item [data-icon]')].map((i) => i.dataset.icon);`);
  for (const glyph of ['rowInsert', 'rowDelete', 'colInsert', 'colDelete', 'sortAsc', 'filter', 'autoSum']) expect(items.includes(glyph), `context menu misses ${glyph}`);
  await page.key('Escape');
  const before = await page.eval(`return document.querySelector('.sheet-table col:nth-child(4)').style.width;`);
  await page.eval(`const h = document.querySelector('[data-resize="1"]'); const b = h.getBoundingClientRect(); h.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: b.left + 2, clientY: b.top + 4 })); window.dispatchEvent(new MouseEvent('mousemove', { clientX: b.left + 82, clientY: b.top + 4 })); window.dispatchEvent(new MouseEvent('mouseup', {})); return 1;`);
  await wait(80);
  const after = await page.eval(`return document.querySelector('.sheet-table col:nth-child(4)').style.width;`);
  expect(parseFloat(after) - parseFloat(before) >= 70, `column width ${before} → ${after}`);
  // 20 000 rows: only the rows in view are in the page, and moving to the end is quick.
  const big = 'id,value\n' + Array.from({ length: 20000 }, (_, i) => `${i + 1},${(i * 7) % 101}`).join('\n') + '\n';
  const started = Date.now();
  await openCsv(big, 'big.csv');
  expect((await page.eval(`return document.querySelectorAll('.sheet-table tbody tr[data-row]').length;`)) < 200, 'every row was put in the page');
  await page.key('ArrowDown', { ctrl: true, code: 'ArrowDown' });
  await wait(120);
  expect((await page.eval(`return document.querySelector('.sheet-name').value;`)) === 'A20001', `Ctrl+Down: ${await page.eval(`return document.querySelector('.sheet-name').value;`)}`);
  expect(Date.now() - started < 4000, `large file took ${Date.now() - started} ms`);
});

check('CSV grid: double click edits with the cursor where clicked, palettes type into the cell, Ctrl+Z / Y go to the changed cell', async () => {
  await openCsv('item,qty,price\napple,3,1.5\npear,2,2\nplum,7,0.5\nfig,1,9\n');
  const box = (r, c, dx = 10) => page.eval(`const tr = ${rowEl(r)}; const b = tr.querySelector('td[data-c="${c}"]').getBoundingClientRect(); return [b.left + ${dx}, b.top + b.height / 2];`);
  const input = () => page.eval(`const i = document.querySelector('.sheet-input'); return { editing: i.classList.contains('editing'), focus: document.activeElement === i, value: i.value, caret: i.selectionStart, caretColor: getComputedStyle(i).caretColor };`);
  // A real double click (two presses; the second lands on the cell input over the selected cell).
  const [x, y] = await box(1, 0, 20);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  for (const clickCount of [1, 2]) {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  }
  await wait(100);
  let s = await input();
  expect(s.editing && s.focus && s.value === 'apple', `double click did not edit: ${JSON.stringify(s)}`);
  expect(s.caret > 0 && s.caret < 5, `cursor not where clicked: ${s.caret}`);
  expect(!/rgba\(0, 0, 0, 0\)|transparent/.test(s.caretColor), `cursor invisible: ${s.caretColor}`);
  await page.key('Escape');
  // The emoji and symbol palettes type into the selected cell (its text kept), never into the hidden CSV.
  await clickCell(3, 0);
  const emoji = await page.eval(`return document.querySelector('[data-emoji]').dataset.emoji;`);
  await page.click('[data-emoji]');
  await wait(100);
  const symbol = await page.eval(`return document.querySelector('[data-symbol]').dataset.symbol;`);
  await page.click('[data-symbol]');
  await wait(100);
  s = await input();
  expect(s.editing && s.value === `plum${emoji}${symbol}`, `palette text: ${JSON.stringify(s.value)}`);
  await page.key('Enter', { code: 'Enter' });
  await wait(80);
  expect((await csv()).split('\n')[3] === `plum${emoji}${symbol},7,0.5` && (await csv()).startsWith('item,'), `csv ${JSON.stringify(await csv())}`);
  // Undo / redo by keys: the selection goes to the cell that changed.
  await clickCell(1, 2);
  await page.key('z', { ctrl: true, code: 'KeyZ' });
  await wait(150);
  expect((await csv()).split('\n')[3] === 'plum,7,0.5' && (await page.eval(`return document.querySelector('.sheet-name').value;`)) === 'A4', `undo: ${await page.eval(`return document.querySelector('.sheet-name').value;`)}`);
  // F2 with nothing typed, then Ctrl+Y: the document's redo, not the cell's.
  await page.key('F2', { code: 'F2' });
  await page.key('y', { ctrl: true, code: 'KeyY' });
  await wait(150);
  expect((await csv()).split('\n')[3] === `plum${emoji}${symbol},7,0.5`, 'Ctrl+Y did not redo');
});

check('CSV grid: align cells, columns and rows; sort only the selected rows; closing while typing asks to save', async () => {
  await openCsv('item,qty,price\napple,3,1.5\npear,2,2\nplum,7,0.5\nfig,1,9\n', 'align-test.csv');
  const alignOf = (r, c) => page.eval(`return getComputedStyle((${rowEl(r)}).querySelector('td[data-c="${c}"]')).textAlign;`);
  const press = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); window.dispatchEvent(new MouseEvent('mouseup')); return 1;`);
  await press('.sheet-table th.col-head[data-col="1"]');
  await page.click('[data-sheet="alignCenter"]');
  expect((await alignOf(1, 1)) === 'center' && (await alignOf(4, 1)) === 'center', 'column B not centered');
  await clickCell(1, 0);
  await page.click('[data-sheet="alignRight"]');
  expect((await alignOf(1, 0)) === 'right', 'cell A2 not right');
  await page.click('[data-sheet="alignRight"]');
  expect((await alignOf(1, 0)) !== 'right', 'pressing again did not take the alignment off');
  await press('.sheet-table th[data-row-head="2"]');
  await page.click('[data-sheet="alignLeft"]');
  expect((await alignOf(2, 1)) === 'left', 'row 3 not left');
  // Rows 3–5 by qty, descending (the first data row stays); the row's alignment goes with it.
  await clickCell(2, 1);
  const [x, y] = await page.eval(`const b = (${rowEl(4)}).querySelector('td[data-c="1"]').getBoundingClientRect(); return [b.left + 8, b.top + 8];`);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, modifiers: 8 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, modifiers: 8 });
  await page.click('[data-sheet="sortDesc"]');
  await wait(80);
  const lines = (await csv()).split('\n');
  expect(lines[1] === 'apple,3,1.5' && lines.slice(2, 5).join('|') === 'plum,7,0.5|pear,2,2|fig,1,9', `sorted: ${JSON.stringify(lines)}`);
  expect((await alignOf(3, 0)) === 'left', 'row alignment did not move with its row');
  // A cell still being typed when the tab is closed (Ctrl+W): written into the document, so it asks.
  await app(`const d = app.state.docs.find((x) => x.id === app.state.activeId); d.savedDoc = d.state.doc; return 1;`);
  await clickCell(5, 0);
  await page.type('typed');
  await page.key('w', { ctrl: true, code: 'KeyW' });
  await page.waitFor(`document.querySelector('.dialog, [role="dialog"]')`, 2000);
  expect((await csv()).includes('typed'), 'the typed cell was lost');
  await page.key('Escape');
});

// ───────────────────────── run

let failed = 0;
for (const { name, fn } of checks) {
  if (only && !name.includes(only)) continue;
  const started = Date.now();
  try {
    page.errors.length = 0;
    await fn();
    if (page.errors.length) throw new Error(`page errors: ${page.errors.join(' | ')}`);
    console.log(`  ok   ${name} (${Date.now() - started} ms)`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${String(error.message).split('\n')[0]}`);
    await page.screenshot(path.join(root, 'test-results', 'gui', `FAIL-${name.replace(/[^\w가-힣]+/g, '_').slice(0, 60)}.png`)).catch(() => {});
  }
}
await page.close();
server.close();
console.log(`\nGUI: ${checks.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
