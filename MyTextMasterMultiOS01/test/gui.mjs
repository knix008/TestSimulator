// GUI checks on the web build (dist/) in a headless Edge / Chrome: the start page, documents,
// formatting, preview and scroll sync, tools, dialogs, settings, themes, language, the toolbar
// width rule and the tutorial. Each check runs on a fresh page state where it matters.
//   node test/gui.mjs            (after npm run build:web)
//   node test/gui.mjs --shots    (also saves screenshots to test-results/gui/)
import fs from 'node:fs';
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
  await page.eval(`localStorage.clear(); localStorage.setItem('mytextmaster.settings', ${JSON.stringify(JSON.stringify(settings))}); return true;`);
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
  await page.click('#toolbar [data-command="rightPanel"]');
  await wait(100);
  expect((await page.eval(`return Math.round(document.querySelector('#right-panel').getBoundingClientRect().width);`)) < 50, 'right panel did not collapse');
  await page.click('#toolbar [data-command="bottomPanel"]');
  await wait(100);
  expect(await page.eval(`return getComputedStyle(document.querySelector('#bottom-panel')).display === 'none';`), 'bottom panel still shown');
  await page.click('#toolbar [data-command="bottomPanel"]');
  await page.click('#toolbar [data-command="rightPanel"]');
  await wait(100);
  expect(await page.eval(`const tabs = [...document.querySelectorAll('[data-panel-head="bottom"] .panel-tab.labeled .panel-tab-label')].map((e) => e.textContent.trim()); return tabs.length === 2 && tabs.every(Boolean) && Boolean(document.querySelector('[data-panel-collapse="bottom"]')) && !document.querySelector('[data-panel-head="bottom"] .panel-name');`), 'bottom panel title bar is not a row of named tabs');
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
  expect(tabs.length === 8 && tabs.includes('custom'), `tabs ${tabs}`);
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
  expect(layout.rows >= 6 && layout.labelColumns === 1 && layout.controlColumns === 1 && layout.vertical, `setup layout ${JSON.stringify(layout)}`);
  // The paper is on screen (a leftover rule once hid it) and shows the document.
  const shown = await page.eval(`const s = document.querySelector('.pw-sheet').getBoundingClientRect(); const p = document.querySelector('.pw-preview').getBoundingClientRect(); const text = document.querySelector('.pw-page').contentDocument?.body?.innerText ?? '';
    return { w: Math.round(s.width), h: Math.round(s.height), inside: s.left >= p.left - 1 && s.right <= p.right + 1, text: text.trim().length };`);
  expect(shown.w > 400 && shown.h > 400 && shown.inside && shown.text > 50, `preview paper not shown ${JSON.stringify(shown)}`);
  const before = await page.eval(`return document.querySelector('.pw-sheet').style.width;`);
  await page.click('[data-print-orientation="landscape"]');
  await wait(150);
  const after = await page.eval(`return document.querySelector('.pw-sheet').style.width;`);
  expect(parseFloat(after) > parseFloat(before), `landscape did not widen the paper (${before} → ${after})`);
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A5'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await wait(150);
  expect(parseFloat(await page.eval(`return document.querySelector('.pw-sheet').style.width;`)) < parseFloat(after), 'A5 did not shrink the paper');
  // The page count follows the content, not the last count: back to portrait A4 and it is what it was.
  const firstPages = layout.pages;
  await page.click('[data-print-orientation="portrait"]');
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A4'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await wait(150);
  const againPages = await page.eval(`return document.querySelector('.print-pages').textContent;`);
  expect(againPages === firstPages, `page count drifted: ${firstPages} → ${againPages}`);
  await page.click('[data-print-orientation="landscape"]');
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A5'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await wait(150);
  await shot('14-print');
  await page.click('[data-print-orientation="portrait"]');
  await page.eval(`const s = document.querySelector('[data-print="paper"]'); s.value = 'A4'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await page.click('[data-dialog="print"] [data-dialog-button="cancel"]');
  await wait(100);
  expect(!(await page.eval(`return Boolean(document.querySelector('[data-dialog="print"]'));`)), 'print window still open');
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
  expect(tabs.length === 2 && tabs[0].id === 'bottom:problems' && tabs[1].id === 'bottom:log', `tabs ${JSON.stringify(tabs)}`);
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

check('minimap: shown at the editor right edge, toggled from the toolbar and the View menu, click scrolls', async () => {
  const lines = Array.from({ length: 400 }, (_, i) => (i % 40 === 0 ? `# Heading ${i}` : `line ${i} some text here`)).join('\n');
  await app(`await app.newDocument('markdown', ''); app.updateSettings({ minimap: true, viewMode: 'editor' }); return true;`);
  await setText(lines);
  await wait(200);
  const box = () => page.eval(`const m = document.querySelector('#editor-host .cm-minimap'); if (!m) return null; const r = m.getBoundingClientRect(); const e = document.querySelector('#editor-host .cm-editor').getBoundingClientRect(); const s = document.querySelector('#editor-host .cm-scroller').getBoundingClientRect(); return { right: Math.round(e.right - r.right), width: r.width, height: r.height, scrollerRight: s.right, left: r.left, top: r.top, slider: document.querySelector('.cm-minimap-slider').getBoundingClientRect().height };`);
  const m = await box();
  expect(m && m.right === 0 && m.width > 60 && m.height > 200, `minimap missing or misplaced: ${JSON.stringify(m)}`);
  expect(m.scrollerRight <= m.left + 1, 'the text runs under the minimap');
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
