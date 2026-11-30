// GUI cases for the web build in headless Edge (test/e2e/web.harness.mjs). Each case starts from its own
// fresh workspace (switchWorkspace with a workspace made here in Node), so cases never depend on each other.
// Real input where it matters: key events through CDP, pointer drags, typed text.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { createBlock } from '../../src/domain/blocks.js';
import { createDatabase, createProperty, createView, option } from '../../src/domain/database.js';
import { markdownInline } from '../../src/domain/richtext.js';

// ───────────────────────── helpers

const E = (app, expression) => app.main.eval(expression);
const J = (value) => JSON.stringify(value);
const A = 'window.__myconcept';

/** A workspace: pages = [{ title, blocks?: [[type, text, props]], db?: true, parent?: index }] → content and ids. */
function workspace(pages = [{ title: 'Doc' }]) {
  const ws = new Workspace(emptyWorkspaceData({ name: 'E2E', userName: 'Tester', language: 'ko' }));
  const ids = [];
  for (const spec of pages) {
    const blocks = (spec.blocks ?? []).map(([type, text = '', props = {}]) => createBlock(type, markdownInline(text), props));
    const parent = spec.parent != null ? { type: 'page', id: ids[spec.parent] } : { type: 'workspace', section: spec.section ?? 'private' };
    const page = ws.createPage({ title: spec.title, blocks, parent, database: spec.db ? spec.db(ws) : null });
    ids.push(page.id);
    for (const row of spec.rows ?? []) ws.createPage({ parent: { type: 'database', id: page.id }, title: row.title, props: row.props ?? {} });
  }
  ws.undoStack = [];
  return { content: ws.serialize(), ids };
}

/** Loads a fresh workspace and puts the app in a known state (Korean, light theme, panels, no popups). */
async function fresh(app, pages) {
  const { content, ids } = workspace(pages);
  await E(app, `(async () => {
    ${A}.popups.closeAll(); ${A}.actions.closePeek();
    document.querySelectorAll('.popover').forEach((p) => p.remove());
    ${A}.actions.updateSettings({ language: 'ko', theme: 'light', zoom: 100, showLeftPanel: true, showRightPanel: false, confirmDelete: false, markdownShortcuts: true, smartPairs: true, peekMode: 'side' });
    await ${A}.actions.switchWorkspace({ content: ${J(content)} });
    return 1;
  })()`);
  await waitFor(app, `Boolean(document.querySelector('.editor-root .page-title'))`);
  await sleep(150);
  return ids;
}

const waitFor = (app, expression, timeout = 8000) => app.main.waitFor(expression, { timeout, interval: 60 });
const pageId = (app) => E(app, `${A}.state.tabs.find((t) => t.id === ${A}.state.active)?.pageId`);
const blocksOf = (app, id = null) => E(app, `(() => { const ws = ${A}.app.ws; const id = ${J(id)} ?? ${A}.state.tabs.find((t) => t.id === ${A}.state.active).pageId; const map = (list) => list.map((b) => ({ type: b.type, text: b.text, props: b.props, children: map(b.children ?? []) })); return map(ws.page(id).blocks); })()`);

const VK = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, ' ': 32, Home: 36, End: 35 };
/** A real key press (keyDown with text for printable keys). modifiers: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
async function press(app, key, modifiers = 0) {
  const code = key === ' ' ? 'Space' : key.length === 1 && /[a-z0-9]/i.test(key) ? (/[0-9]/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : key;
  const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
  const text = key === 'Enter' ? '\r' : key.length === 1 && !(modifiers & 2) ? key : undefined;
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await app.main.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}) });
  await app.main.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(40);
}
const type = async (app, text) => { await app.main.type(text); await sleep(40); };

/** Puts the caret in a block's text (nth text field of the page, or the last), at the end or at an offset. */
async function caret(app, index = -1, offset = 'end') {
  const ok = await E(app, `(() => {
    const fields = [...document.querySelectorAll('.editor-root .page-blocks [data-field="text"]')];
    const f = fields.at(${index});
    if (!f) return false;
    f.focus();
    const r = document.createRange();
    if (${J(offset)} === 'end') { r.selectNodeContents(f); r.collapse(false); }
    else { const t = f.firstChild ?? f; r.setStart(t, ${Number(offset) || 0}); r.collapse(true); }
    getSelection().removeAllRanges(); getSelection().addRange(r);
    return true;
  })()`);
  assert.ok(ok, 'no text field to put the caret in');
}

/** Starts a new empty text line at the end of the page and puts the caret in it. */
async function newLine(app) {
  await E(app, `document.querySelector('.editor-root [data-act="tail"]')?.click(); 1`);
  await waitFor(app, `document.activeElement?.dataset?.field === 'text'`);
}

const center = (app, selector) => app.main.center(selector);
const closePopups = (app) => E(app, `${A}.popups.closeAll(); 1`);
const frameEval = (app, kind, expression) => app.frame(kind, expression);

// ───────────────────────── cases

export const cases = [
  // Start, shell
  { group: 'Shell', name: 'start page shows its cards and the templates', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.showStartPage(true); 1`);
    await waitFor(app, `document.querySelectorAll('#start-page .start-card').length >= 5`);
    const info = await E(app, `({ cards: [...document.querySelectorAll('#start-page .start-card')].map((c) => c.dataset.card), templates: document.querySelectorAll('#start-page .template-tile').length })`);
    // The program card is fixed (not a board card); there is no theme card.
    assert.ok(['actions', 'recent', 'templates', 'background'].every((id) => info.cards.includes(id)) && !info.cards.includes('theme'), info.cards.join());
    assert.ok(await E(app, `Boolean(document.querySelector('#start-page .start-hero-fixed'))`));
    assert.ok(info.templates >= 18);
    await E(app, `document.querySelector('#start-page [data-start="new-page"]').click(); 1`);
    await waitFor(app, `!document.querySelector('#start-page:not([hidden])') && Boolean(document.querySelector('.editor-root .page-title'))`);
  } },
  { group: 'Shell', name: 'every menubar menu opens with its items', run: async (app) => {
    await fresh(app);
    for (const name of ['file', 'edit', 'insert', 'format', 'page', 'view', 'help']) {
      await E(app, `${A}.actions.openMenubarMenu(${J(name)}); 1`);
      await app.waitFrame('menu', `document.querySelectorAll('.menu-item').length >= 3`);
      await E(app, `${A}.popups.hideMenu(); 1`);
      await sleep(80);
    }
  } },
  { group: 'Shell', name: 'every Insert menu block inserts without a page error', run: async (app) => {
    await fresh(app, [{ title: 'Insert all', blocks: [['text', 'start']] }]);
    const types = await E(app, `Object.keys(${A}.commands).filter((id) => id.startsWith('insert:')).map((id) => id.slice(7)).filter((t) => !['page', 'fullDb', 'link', 'linkedDb', 'mentionPage', 'mentionDate', 'mentionUser', 'emoji', 'inlineEquation'].includes(t))`);
    for (const t of types) {
      await caret(app, 0);
      await E(app, `${A}.run(${J(`insert:${t}`)}); 1`);
      await sleep(120);
      await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
    }
    const blocks = await blocksOf(app);
    assert.ok(blocks.length >= types.length - 2, `${blocks.length} blocks for ${types.length} types`);
    for (const kind of ['h1', 'todo', 'code', 'table', 'callout', 'divider', 'toc', 'columns', 'equation', 'database', 'image', 'bookmark']) assert.ok(blocks.some((b) => b.type === kind), kind);
  } },
  { group: 'Shell', name: 'toolbar fits the window at the minimum width (no button clipped)', run: async (app) => {
    await fresh(app);
    const min = await E(app, `parseInt(getComputedStyle(document.documentElement).getPropertyValue('--min-width'))`);
    assert.ok(min > 600 && min < 1400, `minimum width ${min}`);
    const { windowId } = (await app.main.send('Browser.getWindowForTarget')).result;
    await app.main.send('Browser.setWindowBounds', { windowId, bounds: { width: min + 20, height: 900 } });
    await sleep(400);
    const m = await E(app, `(() => { const t = document.querySelector('#toolbar'); const buttons = [...t.querySelectorAll('.tool-button')]; const right = t.getBoundingClientRect().right; return { overflow: t.scrollWidth - t.clientWidth, clipped: buttons.filter((b) => b.getBoundingClientRect().right > right + 1).length, page: document.documentElement.scrollWidth - document.documentElement.clientWidth, width: innerWidth }; })()`);
    await app.main.send('Browser.setWindowBounds', { windowId, bounds: { width: 1500, height: 950 } });
    await sleep(300);
    assert.equal(m.clipped, 0, `clipped toolbar buttons at ${m.width}px`);
    assert.ok(m.overflow <= 1, `toolbar overflow ${m.overflow}`);
  } },
  { group: 'Shell', name: 'dark theme changes the colours, light restores them', run: async (app) => {
    await fresh(app);
    const light = await E(app, `getComputedStyle(document.querySelector('.page-frame')).color + '|' + getComputedStyle(document.querySelector('#page-host')).backgroundColor`);
    await E(app, `${A}.actions.updateSettings({ theme: 'dark' }); 1`);
    await sleep(200);
    const dark = await E(app, `getComputedStyle(document.querySelector('.page-frame')).color + '|' + getComputedStyle(document.querySelector('#page-host')).backgroundColor + '|' + document.documentElement.dataset.mode`);
    assert.notEqual(dark.split('|').slice(0, 2).join('|'), light);
    assert.ok(dark.endsWith('dark'));
    await E(app, `${A}.actions.updateSettings({ theme: 'light' }); 1`);
  } },
  { group: 'Shell', name: 'language switch to English re-renders menus and the page', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.run('language'); 1`);
    await waitFor(app, `document.querySelector('[data-menu="file"]').textContent.includes('File')`);
    assert.equal(await E(app, `document.documentElement.lang`), 'en');
    await E(app, `${A}.actions.updateSettings({ language: 'ko' }); 1`);
    await waitFor(app, `document.querySelector('[data-menu="file"]').textContent.includes('파일')`);
  } },
  { group: 'Shell', name: 'zoom in, out and reset', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.run('zoomIn'); 1`);
    assert.equal(await E(app, `document.querySelector('#app').style.zoom`), '1.1');
    await E(app, `${A}.run('zoomOut'); ${A}.run('zoomOut'); 1`);
    assert.equal(await E(app, `${A}.state.settings.zoom`), 90);
    await E(app, `${A}.run('zoomReset'); 1`);
    assert.equal(await E(app, `${A}.state.settings.zoom`), 100);
  } },
  { group: 'Shell', name: 'right panel tabs: outline, comments, backlinks, info', run: async (app) => {
    await fresh(app, [{ title: 'Panels', blocks: [['h1', 'First'], ['h2', 'Second'], ['text', 'body']] }]);
    await E(app, `${A}.run('outline'); 1`);
    await waitFor(app, `document.querySelectorAll('#right-panel .outline-row').length === 2`);
    for (const tab of ['comments', 'backlinks', 'info']) {
      await E(app, `document.querySelector('[data-right-tab="${tab}"]').click(); 1`);
      await waitFor(app, `document.querySelector('[data-right-tab="${tab}"]').classList.contains('active')`);
    }
    assert.ok(await E(app, `document.querySelectorAll('#right-panel .info-row').length >= 8`));
    await E(app, `${A}.run('rightPanel'); 1`);
    assert.ok(await E(app, `document.querySelector('#app').classList.contains('no-right')`));
  } },
  { group: 'Shell', name: 'left and right panels: icon + title headers, bottom panel: tabs only, fold buttons, folded strips with icon and vertical title, menu-bar toggles left of the window buttons', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true }); 1`);
    await waitFor(app, `Boolean(document.querySelector('#bottom-panel .pane-head'))`);
    for (const side of ['left', 'right']) {
      const host = { left: '#sidebar', right: '#right-panel' }[side];
      assert.ok(await E(app, `(() => { const h = document.querySelector('${host} .pane-head'); return Boolean(h && h.querySelector('svg.icon') && h.querySelector('.pane-title').textContent.trim() && h.querySelector('.pane-fold svg[data-icon^="pane"]')); })()`), `${side} header`);
    }
    // The bottom panel has no icon or title: only its tabs, then the fold button.
    assert.ok(await E(app, `(() => { const h = document.querySelector('#bottom-panel .pane-head'); return !h.querySelector('.pane-title') && !h.querySelector(':scope > svg.icon') && h.firstElementChild.matches('.bottom-tabs') && h.querySelectorAll('[data-bottom-tab]').length === 3 && Boolean(h.querySelector('.pane-fold svg[data-icon^="pane"]')); })()`));
    // The bottom panel's fold button is the last thing on the right of its header.
    assert.ok(await E(app, `(() => { const h = document.querySelector('#bottom-panel .pane-head'); const b = h.querySelector('.pane-fold'); return h.lastElementChild === b && b.getBoundingClientRect().right > h.getBoundingClientRect().right - 40; })()`));
    // Fold all three from their own buttons.
    for (const host of ['#sidebar', '#right-panel', '#bottom-panel']) await E(app, `document.querySelector('${host} .pane-head .pane-fold').click(); 1`);
    await waitFor(app, `['no-left', 'no-right', 'no-bottom'].every((c) => document.querySelector('#app').classList.contains(c))`);
    // Folded: strips with the icon and the title, vertical at the sides.
    for (const host of ['#sidebar', '#right-panel']) {
      await waitFor(app, `Boolean(document.querySelector('${host} .pane-rail .pane-rail-title')?.textContent.trim() && document.querySelector('${host} .pane-rail .pane-rail-icon svg'))`);
    }
    assert.equal(await E(app, `getComputedStyle(document.querySelector('#sidebar .pane-rail-title')).writingMode`), 'vertical-rl');
    assert.equal(await E(app, `getComputedStyle(document.querySelector('#right-panel .pane-rail-title')).writingMode`), 'vertical-rl');
    // The folded bottom strip still shows only the tabs; a tab unfolds the panel on that tab.
    assert.ok(await E(app, `(() => { const h = document.querySelector('#bottom-panel .pane-head'); return h.querySelectorAll('[data-bottom-tab]').length === 3 && !h.querySelector('.pane-title, .pane-rail-title') && !document.querySelector('#bottom-panel .bottom-body'); })()`));
    await E(app, `document.querySelector('#bottom-panel [data-bottom-tab="history"]').click(); 1`);
    await waitFor(app, `!document.querySelector('#app').classList.contains('no-bottom') && document.querySelector('#bottom-panel [data-bottom-tab="history"]').classList.contains('active')`);
    await E(app, `document.querySelector('#bottom-panel .pane-fold').click(); 1`);
    await waitFor(app, `document.querySelector('#app').classList.contains('no-bottom')`);
    // The page keeps the space between the strips.
    assert.ok(await E(app, `document.querySelector('#center').getBoundingClientRect().width > innerWidth - 120`));
    // The menu-bar toggles (left of the window buttons on the desktop; at the right end here) unfold them again.
    for (const id of ['leftPanel', 'bottomPanel', 'rightPanel']) await E(app, `document.querySelector('#menubar .pane-toggles [data-command="${id}"]').click(); 1`);
    await waitFor(app, `!['no-left', 'no-right', 'no-bottom'].some((c) => document.querySelector('#app').classList.contains(c))`);
    // Home sits right after the version.
    assert.ok(await E(app, `document.querySelector('.app-brand-version').nextElementSibling?.matches('.menubar-home')`));
    // File … Help follow Home directly; the workspace name comes after them on the same centre line.
    assert.ok(await E(app, `(() => { const home = document.querySelector('.menubar-home').getBoundingClientRect(); const menus = [...document.querySelectorAll('#menubar [data-menu]')]; const first = menus[0].getBoundingClientRect(); return first.left >= home.right - 1 && first.left - home.right < 30 && document.querySelector('.app-brand').nextElementSibling === menus[0]; })()`));
    const centres = await E(app, `[...document.querySelectorAll('#menubar [data-menu], #menubar .menubar-home, #menubar .app-brand-project')].map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); })`);
    assert.ok(centres.every((y) => Math.abs(y - centres[0]) <= 1), JSON.stringify(centres));
  } },
  { group: 'Shell', name: 'start page has no side or bottom panels, no theme card, a fixed program card and full rows of tiles', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.showStartPage(true); 1`);
    await waitFor(app, `document.querySelector('#app').classList.contains('on-start')`);
    for (const host of ['#sidebar', '#right-panel', '#bottom-panel']) assert.equal(await E(app, `getComputedStyle(document.querySelector('${host}')).display`), 'none', host);
    assert.ok(await E(app, `!document.querySelector('.start-card-theme') && Boolean(document.querySelector('.start-hero-fixed')) && !document.querySelector('.start-hero-fixed [data-card-handle], .start-hero-fixed [data-card-resize]')`));
    // Every template category has the same number of tiles and every grid row is full.
    const counts = await E(app, `[...document.querySelectorAll('[data-template-group]')].map((g) => g.querySelectorAll('.start-tile').length)`);
    assert.ok(counts.length >= 2 && counts.every((n) => n === counts[0]), JSON.stringify(counts));
    assert.ok(await E(app, `[...document.querySelectorAll('.fill-grid')].every((grid) => { const rows = new Map(); for (const el of grid.children) { const r = el.getBoundingClientRect(); const top = Math.round(r.top); rows.set(top, (rows.get(top) ?? 0) + r.width); } const w = grid.getBoundingClientRect().width; return [...rows.values()].every((sum) => sum > w - 40); })`));
    // The top buttons share one top and one height.
    assert.ok(await E(app, `(() => { const els = [...document.querySelectorAll('.start-tools > *')]; return els.length >= 3 && els.every((e) => Math.abs(e.getBoundingClientRect().top - els[0].getBoundingClientRect().top) < 1 && Math.abs(e.offsetHeight - els[0].offsetHeight) < 1); })()`));
  } },
  { group: 'Shell', name: 'theme dropdown opens in the window (not a popup window) and applies a theme', run: async (app) => {
    await fresh(app);
    await E(app, `document.querySelector('[data-command="themeMenu"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.popover.theme-dropdown'))`);
    assert.ok(await E(app, `!document.querySelector('.web-popup-theme')`));
    // Inside the window, no scrollbar anywhere, nothing cut off; Light and Dark side by side, one column each.
    const layout = await E(app, `(() => {
      const pop = document.querySelector('.popover.theme-dropdown'); const r = pop.getBoundingClientRect();
      const cols = [...pop.querySelectorAll('.theme-column')].map((c) => ({ rect: c.getBoundingClientRect(), items: [...c.querySelectorAll('.theme-item')].map((i) => i.getBoundingClientRect()) }));
      const scrolls = [pop, ...pop.querySelectorAll('*')].filter((el) => el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)).length;
      const cut = [...pop.querySelectorAll('.theme-item .pop-label')].filter((l) => l.scrollWidth > l.clientWidth + 1 || l.getBoundingClientRect().right > l.closest('.theme-item').getBoundingClientRect().right + 1).length;
      const oneColumn = cols.every((c) => c.items.every((i) => Math.abs(i.left - c.items[0].left) < 1) && c.items.every((i, n) => n === 0 || i.top >= c.items[n - 1].bottom - 1));
      return { inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, scrolls, cut, count: cols.map((c) => c.items.length), sideBySide: cols.length === 2 && cols[1].rect.left >= cols[0].rect.right - 1 && Math.abs(cols[0].rect.top - cols[1].rect.top) < 1, oneColumn, below: pop.querySelector('.theme-foot').getBoundingClientRect().bottom <= r.bottom + 1 };
    })()`);
    assert.deepEqual(layout, { inside: true, scrolls: 0, cut: 0, count: [20, 20], sideBySide: true, oneColumn: true, below: true });
    await E(app, `document.querySelector('.theme-dropdown [data-theme-pick="dark"]').click(); 1`);
    await waitFor(app, `document.documentElement.dataset.mode === 'dark'`);
    await E(app, `${A}.actions.updateSettings({ theme: 'light' }); 1`);
  } },

  // Editor: typing
  { group: 'Editor', name: 'new page: title typing, Enter goes to the first block', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.run('newPage'); 1`);
    await waitFor(app, `document.activeElement?.classList.contains('page-title')`);
    await type(app, '새 문서');
    await press(app, 'Enter');
    await waitFor(app, `document.activeElement?.dataset?.field === 'text'`);
    await type(app, '본문');
    await sleep(100);
    const id = await pageId(app);
    assert.equal(await E(app, `${A}.app.ws.page(${J(id)}).title`), '새 문서');
    assert.equal((await blocksOf(app))[0].text, '본문');
    await waitFor(app, `document.querySelector('#sidebar .sb-page.active .sb-title').textContent === '새 문서'`);
  } },
  { group: 'Editor', name: 'Enter splits a line, Backspace at the start joins it again', run: async (app) => {
    await fresh(app, [{ title: 'Split', blocks: [['text', 'helloworld']] }]);
    await caret(app, 0, 5);
    await press(app, 'Enter');
    let blocks = await blocksOf(app);
    assert.deepEqual(blocks.map((b) => b.text), ['hello', 'world']);
    await waitFor(app, `document.activeElement?.textContent === 'world'`);
    await press(app, 'Backspace');
    blocks = await blocksOf(app);
    assert.deepEqual(blocks.map((b) => b.text), ['helloworld']);
  } },
  { group: 'Editor', name: 'Markdown shortcuts at the start of a line turn the block into headings, lists, to-dos, toggles, quotes', run: async (app) => {
    await fresh(app, [{ title: 'MD', blocks: [['text', '']] }]);
    const cases = [['#', 'h1'], ['##', 'h2'], ['###', 'h3'], ['-', 'bulleted'], ['1.', 'numbered'], ['[]', 'todo'], ['>', 'toggle'], ['"', 'quote']];
    for (const [mark, expected] of cases) {
      await newLine(app);
      await type(app, mark);
      await press(app, ' ');
      await type(app, `x${expected}`);
      await sleep(60);
      const last = (await blocksOf(app)).at(-1);
      assert.equal(last.type, expected, mark);
      assert.equal(last.text, `x${expected}`, `${mark} text`);
      await E(app, `document.activeElement.blur(); 1`);
    }
  } },
  { group: 'Editor', name: '``` makes a code block and --- a divider', run: async (app) => {
    await fresh(app, [{ title: 'Code', blocks: [['text', '']] }]);
    await caret(app, 0);
    await type(app, '```');
    await waitFor(app, `document.activeElement?.classList.contains('code-input')`);
    await type(app, 'let a = 1;');
    await sleep(80);
    let blocks = await blocksOf(app);
    assert.equal(blocks[0].type, 'code');
    assert.equal(blocks[0].text, 'let a = 1;');
    await newLine(app);
    await type(app, '---');
    await sleep(100);
    blocks = await blocksOf(app);
    assert.ok(blocks.some((b) => b.type === 'divider'));
  } },
  { group: 'Editor', name: 'inline **bold**, `code` and ~~strike~~ format as they are typed', run: async (app) => {
    await fresh(app, [{ title: 'Inline', blocks: [['text', '']] }]);
    await caret(app, 0);
    await type(app, 'a **b**');
    await type(app, ' c `d`');
    await type(app, ' ~~e~~');
    await sleep(80);
    const text = (await blocksOf(app))[0].text;
    assert.ok(text.includes('<b>b</b>'), text);
    assert.ok(text.includes('<code>d</code>'), text);
    assert.ok(text.includes('<s>e</s>'), text);
  } },
  { group: 'Editor', name: 'smart replacement: -> becomes an arrow', run: async (app) => {
    await fresh(app, [{ title: 'Arrows', blocks: [['text', '']] }]);
    await caret(app, 0);
    await type(app, 'a ->');
    await sleep(60);
    assert.ok((await blocksOf(app))[0].text.includes('→'));
  } },
  { group: 'Editor', name: 'slash menu filters and inserts blocks (heading, to-do, callout, table, toc, columns, equation, database)', run: async (app) => {
    await fresh(app, [{ title: 'Slash', blocks: [['text', '']] }]);
    const picks = [['제목1', 'h1'], ['할 일', 'todo'], ['콜아웃', 'callout'], ['표', 'table'], ['목차', 'toc'], ['2개의 열', 'columns'], ['블록 수학', 'equation'], ['표 보기', 'database']];
    for (const [query, expected] of picks) {
      await newLine(app);
      await type(app, '/');
      await waitFor(app, `Boolean(document.querySelector('.trigger-slash'))`);
      await type(app, query);
      await waitFor(app, `document.querySelector('.trigger-slash .pop-item.active')?.dataset.type !== undefined`);
      await press(app, 'Enter');
      await sleep(250);
      await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); document.activeElement?.blur?.(); 1`);
      const blocks = await blocksOf(app);
      assert.ok(blocks.some((b) => b.type === expected), `${query} → ${expected}: ${blocks.map((b) => b.type).join(',')}`);
    }
    assert.ok(await E(app, `Boolean(document.querySelector('.editor-root .db-host .db-view, .editor-root .db-host .db-table, .editor-root .db-host'))`));
  } },
  { group: 'Editor', name: 'Escape in the slash menu closes it and keeps the text', run: async (app) => {
    await fresh(app, [{ title: 'Esc', blocks: [['text', '']] }]);
    await caret(app, 0);
    await type(app, '/');
    await waitFor(app, `Boolean(document.querySelector('.trigger-slash'))`);
    await type(app, 'abc');
    await press(app, 'Escape');
    await waitFor(app, `!document.querySelector('.trigger-slash')`);
    assert.equal((await blocksOf(app))[0].text, '/abc');
  } },
  { group: 'Editor', name: 'Tab indents under the line above, Shift+Tab moves it out', run: async (app) => {
    await fresh(app, [{ title: 'Indent', blocks: [['bulleted', 'one'], ['bulleted', 'two']] }]);
    await caret(app, 1);
    await press(app, 'Tab');
    let blocks = await blocksOf(app);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].children[0].text, 'two');
    await waitFor(app, `document.activeElement?.textContent === 'two'`);
    await press(app, 'Tab', 8);
    blocks = await blocksOf(app);
    assert.deepEqual(blocks.map((b) => b.text), ['one', 'two']);
  } },
  { group: 'Editor', name: 'Ctrl+Z undoes and Ctrl+Y redoes', run: async (app) => {
    await fresh(app, [{ title: 'Undo', blocks: [['text', 'keep']] }]);
    await caret(app, 0);
    await press(app, 'Enter');
    await type(app, 'new line');
    await sleep(1700);
    assert.equal((await blocksOf(app)).length, 2);
    await E(app, `document.activeElement.blur(); 1`);
    await press(app, 'z', 2);
    await press(app, 'z', 2);
    await waitFor(app, `${A}.app.ws.page(${A}.state.tabs[0].pageId).blocks.length === 1`);
    await press(app, 'y', 2);
    await press(app, 'y', 2);
    await waitFor(app, `${A}.app.ws.page(${A}.state.tabs[0].pageId).blocks.length === 2`);
  } },
  { group: 'Editor', name: 'selection toolbar makes text bold and adds a link', run: async (app) => {
    await fresh(app, [{ title: 'Toolbar', blocks: [['text', 'select me']] }]);
    await E(app, `(() => { const f = document.querySelector('.page-blocks [data-field="text"]'); f.focus(); const r = document.createRange(); r.selectNodeContents(f); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await waitFor(app, `Boolean(document.querySelector('.selection-toolbar [data-pop="bold"]'))`);
    await E(app, `document.querySelector('.selection-toolbar [data-pop="bold"]').click(); 1`);
    await sleep(100);
    assert.equal((await blocksOf(app))[0].text, '<b>select me</b>');
    await E(app, `(() => { const f = document.querySelector('.page-blocks [data-field="text"]'); f.focus(); const r = document.createRange(); r.selectNodeContents(f); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await waitFor(app, `Boolean(document.querySelector('.selection-toolbar [data-pop="link"]'))`);
    await E(app, `document.querySelector('.selection-toolbar [data-pop="link"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.link-editor input'))`);
    await E(app, `(() => { const i = document.querySelector('.link-editor input'); i.value = 'https://example.com'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await waitFor(app, `Boolean(document.querySelector('.link-editor [data-url]'))`);
    await E(app, `document.querySelector('.link-editor [data-url]').click(); 1`);
    await sleep(100);
    assert.ok((await blocksOf(app))[0].text.includes('href="https://example.com"'));
  } },
  { group: 'Editor', name: 'block menu (⋮⋮): duplicate, turn into, delete', run: async (app) => {
    await fresh(app, [{ title: 'Menu', blocks: [['text', 'alpha'], ['text', 'beta']] }]);
    const openMenu = () => E(app, `document.querySelector('.page-blocks .block [data-act="handle"]').click(); 1`);
    await openMenu();
    await waitFor(app, `Boolean(document.querySelector('.block-menu [data-menu="duplicate"]'))`);
    await E(app, `document.querySelector('.block-menu [data-menu="duplicate"]').click(); 1`);
    await sleep(150);
    assert.deepEqual((await blocksOf(app)).map((b) => b.text), ['alpha', 'alpha', 'beta']);
    await openMenu();
    await E(app, `document.querySelector('.block-menu [data-menu="turn"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.turn-menu [data-type="h2"]'))`);
    await E(app, `document.querySelector('.turn-menu [data-type="h2"]').click(); 1`);
    await sleep(150);
    assert.equal((await blocksOf(app))[0].type, 'h2');
    await openMenu();
    await E(app, `document.querySelector('.block-menu [data-menu="delete"]').click(); 1`);
    await sleep(150);
    assert.deepEqual((await blocksOf(app)).map((b) => b.text), ['alpha', 'beta']);
  } },
  { group: 'Editor', name: 'dragging a block by its handle moves it below another', run: async (app) => {
    await fresh(app, [{ title: 'Drag', blocks: [['text', 'first'], ['text', 'second'], ['text', 'third']] }]);
    const from = await E(app, `(() => { const b = document.querySelectorAll('.page-blocks > .block')[0]; b.classList.add('hover'); const r = b.querySelector('[data-act="handle"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const to = await E(app, `(() => { const r = document.querySelectorAll('.page-blocks > .block')[2].querySelector('.block-row').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 3 }; })()`);
    await app.main.drag(from, to, 16);
    await sleep(200);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
    assert.deepEqual((await blocksOf(app)).map((b) => b.text), ['second', 'third', 'first']);
  } },
  { group: 'Editor', name: 'to-do checkbox and toggle open/close', run: async (app) => {
    await fresh(app, [{ title: 'Todo', blocks: [['todo', 'task'], ['toggle', 'more', { open: true }]] }]);
    await E(app, `document.querySelector('[data-act="check"]').click(); 1`);
    await sleep(100);
    assert.equal((await blocksOf(app))[0].props.checked, true);
    await E(app, `document.querySelector('[data-act="toggle"]').click(); 1`);
    await sleep(100);
    assert.equal((await blocksOf(app))[1].props.open, false);
  } },
  { group: 'Editor', name: '@ mention of a page renders its title and opens it', run: async (app) => {
    const [, other] = await fresh(app, [{ title: 'Here', blocks: [['text', '']] }, { title: 'Mentioned page' }]);
    await caret(app, 0);
    await type(app, '@');
    await waitFor(app, `Boolean(document.querySelector('.trigger-mention'))`);
    await type(app, 'Mentioned');
    await waitFor(app, `Boolean(document.querySelector('.trigger-mention [data-page]'))`);
    await press(app, 'Enter');
    await waitFor(app, `Boolean(document.querySelector('.page-blocks .mention-page'))`);
    assert.ok((await blocksOf(app))[0].text.includes(`data-page="${other}"`));
    await E(app, `document.activeElement.blur(); document.querySelector('.page-blocks .mention-page').click(); 1`);
    await waitFor(app, `${A}.state.tabs.find((t) => t.id === ${A}.state.active).pageId === ${J(other)}`);
    assert.equal(await E(app, `${A}.app.ws.backlinks(${J(other)}).length`), 1);
  } },
  { group: 'Editor', name: 'comment on a block, then resolve it', run: async (app) => {
    await fresh(app, [{ title: 'Comments', blocks: [['text', 'discuss this']] }]);
    await caret(app, 0);
    await press(app, 'm', 2 | 8);
    await waitFor(app, `Boolean(document.querySelector('.comment-popover [data-comment-input]'))`);
    await E(app, `document.querySelector('.comment-popover [data-comment-input]').focus(); 1`);
    await type(app, 'looks good');
    await press(app, 'Enter');
    const id = await pageId(app);
    await waitFor(app, `${A}.app.ws.page(${J(id)}).comments.length === 1`);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
    await waitFor(app, `Boolean(document.querySelector('.block-comment-badge'))`);
    const cid = await E(app, `${A}.app.ws.page(${J(id)}).comments[0].id`);
    await E(app, `${A}.app.ws.resolveComment(${J(id)}, ${J(cid)}); 1`);
    await waitFor(app, `!document.querySelector('.block-comment-badge')`);
  } },
  { group: 'Editor', name: 'locked page cannot be edited until unlocked', run: async (app) => {
    await fresh(app, [{ title: 'Lock', blocks: [['text', 'fixed']] }]);
    await E(app, `${A}.run('lockPage'); 1`);
    await waitFor(app, `Boolean(document.querySelector('.page-banner.lock'))`);
    assert.equal(await E(app, `document.querySelector('.page-blocks [data-field="text"]').getAttribute('contenteditable')`), 'false');
    await E(app, `document.querySelector('[data-act="unlock"]').click(); 1`);
    await waitFor(app, `document.querySelector('.page-blocks [data-field="text"]').getAttribute('contenteditable') === 'true'`);
  } },
  { group: 'Editor', name: 'full width, small text and fonts', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.run('fullWidth'); ${A}.run('smallText'); ${A}.run('font:serif'); 1`);
    await waitFor(app, `(() => { const f = document.querySelector('.page-frame'); return f.classList.contains('full-width') && f.classList.contains('small-text') && f.classList.contains('font-serif'); })()`);
    await E(app, `${A}.run('font:mono'); 1`);
    await waitFor(app, `document.querySelector('.page-frame').classList.contains('font-mono')`);
  } },
  { group: 'Editor', name: 'find in page highlights matches', run: async (app) => {
    await fresh(app, [{ title: 'Find', blocks: [['text', 'apple banana apple'], ['text', 'apple pie']] }]);
    await E(app, `${A}.run('findInPage'); 1`);
    await waitFor(app, `Boolean(document.querySelector('.find-bar input'))`);
    await E(app, `(() => { const i = document.querySelector('.find-bar input'); i.value = 'apple'; i.dispatchEvent(new Event('input')); return 1; })()`);
    await waitFor(app, `document.querySelectorAll('mark.find-hit').length === 3`);
    await E(app, `document.querySelector('.find-bar [data-find="close"]').click(); 1`);
    await waitFor(app, `!document.querySelector('mark.find-hit')`);
  } },

  // Pages and sidebar
  { group: 'Pages', name: 'sidebar: add a sub-page with + and expand the tree', run: async (app) => {
    const [top] = await fresh(app, [{ title: 'Parent' }]);
    await E(app, `(() => { const row = document.querySelector('#sidebar .sb-page[data-page="${top}"]'); row.querySelector('[data-act="add-child"]').click(); return 1; })()`);
    await waitFor(app, `${A}.app.ws.childPages(${J(top)}).length === 1`);
    await waitFor(app, `document.querySelectorAll('#sidebar .sb-page').length >= 2`);
    assert.ok(await E(app, `document.querySelector('#sidebar .sb-page[data-page="${top}"] .sb-caret').classList.contains('open')`));
  } },
  { group: 'Pages', name: 'sidebar: drag a page onto another nests it', run: async (app) => {
    const [a, b] = await fresh(app, [{ title: 'Page A' }, { title: 'Page B' }]);
    const from = await center(app, `#sidebar .sb-page[data-page="${b}"] .sb-title`);
    const to = await center(app, `#sidebar .sb-page[data-page="${a}"]`);
    await app.main.drag(from, to, 14);
    await waitFor(app, `${A}.app.ws.page(${J(b)}).parent.id === ${J(a)}`);
  } },
  { group: 'Pages', name: 'favorites: star from the top bar shows the Favorites section', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'Fav' }]);
    await E(app, `document.querySelector('#topbar [data-command="favorite"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('#sidebar [data-section="favorites"] .sb-page[data-page="${a}"]'))`);
    assert.ok(await E(app, `${A}.app.ws.isFavorite(${J(a)})`));
  } },
  { group: 'Pages', name: 'delete → trash → restore → delete forever', run: async (app) => {
    const [a, b] = await fresh(app, [{ title: 'Keep' }, { title: 'Trash me' }]);
    await E(app, `${A}.actions.openPage(${J(b)}); 1`);
    await E(app, `${A}.run('deletePage'); 1`);
    await waitFor(app, `!document.querySelector('#sidebar .sb-page[data-page="${b}"]')`);
    assert.equal(await E(app, `${A}.app.ws.trash().length`), 1);
    E(app, `${A}.run('trash'); 1`);
    await app.waitFrame('trash', `document.querySelectorAll('[data-value="${b}"]').length > 0`);
    await frameEval(app, 'trash', `document.querySelector('[data-action="trash-restore"][data-value="${b}"]').click()`);
    await waitFor(app, `Boolean(document.querySelector('#sidebar .sb-page[data-page="${b}"]'))`);
    await closePopups(app);
    await E(app, `${A}.app.ws.deletePage(${J(b)}); ${A}.app.ws.destroyPage(${J(b)}); 1`);
    assert.equal(await E(app, `${A}.app.ws.page(${J(b)})`), null);
    assert.ok(await E(app, `Boolean(${A}.app.ws.page(${J(a)}))`));
  } },
  { group: 'Pages', name: 'duplicate a page from the page menu action', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'Original', blocks: [['text', 'content']] }]);
    await E(app, `${A}.actions.duplicatePage(${J(a)}); 1`);
    await waitFor(app, `${A}.app.ws.rootPages().length === 2`);
    const copy = await E(app, `${A}.app.ws.rootPages()[1]`);
    assert.ok(copy.title.includes('Original'));
    assert.equal(copy.blocks[0].text, 'content');
  } },
  { group: 'Pages', name: 'tabs: open in a new tab, switch, close; back and forward', run: async (app) => {
    const [a, b] = await fresh(app, [{ title: 'One' }, { title: 'Two' }]);
    await E(app, `${A}.actions.openPage(${J(b)}, { newTab: true }); 1`);
    await waitFor(app, `document.querySelectorAll('#tabs .tab').length === 2`);
    await E(app, `${A}.actions.openPage(${J(a)}); 1`);
    await E(app, `${A}.run('back'); 1`);
    await waitFor(app, `${A}.state.tabs.find((t) => t.id === ${A}.state.active).pageId === ${J(b)}`);
    await E(app, `${A}.run('forward'); 1`);
    await waitFor(app, `${A}.state.tabs.find((t) => t.id === ${A}.state.active).pageId === ${J(a)}`);
    await E(app, `${A}.run('closeTab'); 1`);
    await waitFor(app, `document.querySelectorAll('#tabs .tab').length === 1`);
  } },
  { group: 'Pages', name: 'cover and icon are set and shown', run: async (app) => {
    const [a] = await fresh(app);
    await E(app, `${A}.app.ws.updatePage(${J(a)}, { icon: '🚀', cover: { type: 'color', value: '#e16259' } }); 1`);
    await waitFor(app, `document.querySelector('.page-icon-big')?.textContent === '🚀' && Boolean(document.querySelector('.page-cover'))`);
    // The sidebar redraws a frame later.
    await waitFor(app, `Boolean(document.querySelector('#sidebar .sb-page.active .sb-icon')?.textContent.includes('🚀'))`);
  } },
  { group: 'Pages', name: 'hover tools stay reachable with the real pointer: "change cover" under a page icon, table row and column handles', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'Hover', blocks: [['text', 'first'], ['table', '']] }]);
    await E(app, `${A}.app.ws.updatePage(${J(a)}, { icon: '🚀', cover: { type: 'color', value: '#e16259' } }); 1`);
    await waitFor(app, `Boolean(document.querySelector('.page-cover [data-act="cover-change"]') && document.querySelector('.simple-table'))`);
    // Moves the pointer in small steps from one element's centre to another's and reports what is under it at the end.
    const reach = async (fromSel, toSel) => {
      await E(app, `document.querySelector(${J(fromSel)}).scrollIntoView({ block: 'center' }); 1`);
      await sleep(120);
      const from = await E(app, `(() => { const r = document.querySelector(${J(fromSel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await app.main.mouse('mouseMoved', from[0], from[1], { button: 'none' });
      await sleep(220);
      const to = await E(app, `(() => { const r = document.querySelector(${J(toSel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; })()`);
      assert.ok(to[2] > 0, `${toSel} is laid out once ${fromSel} is hovered`);
      for (let i = 1; i <= 12; i++) { await app.main.mouse('mouseMoved', from[0] + (to[0] - from[0]) * i / 12, from[1] + (to[1] - from[1]) * i / 12, { button: 'none' }); await sleep(20); }
      await sleep(260);
      return E(app, `(() => { const el = document.querySelector(${J(toSel)}); const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return { onTop: Boolean(hit && el.contains(hit)), hit: hit?.className?.baseVal ?? hit?.className ?? null, opacity: o, display: getComputedStyle(el).display }; })()`);
    };
    // The page icon reaches into the cover: the header box must not cover the cover's buttons.
    const cover = await reach('.page-cover', '[data-act="cover-change"]');
    assert.ok(cover.onTop && cover.opacity > 0.9, JSON.stringify(cover));
    const row = await reach('.simple-table tr:nth-child(2) td:nth-child(1) .cell-text', '.simple-table tr:nth-child(2) td:nth-child(1) .table-row-handle');
    assert.ok(row.onTop && row.display !== 'none', `row handle ${JSON.stringify(row)}`);
    const col = await reach('.simple-table tr:nth-child(1) td:nth-child(2) .cell-text', '.simple-table tr:nth-child(1) td:nth-child(2) .table-col-handle');
    assert.ok(col.onTop && col.display !== 'none', `column handle ${JSON.stringify(col)}`);
    await app.main.mouse('mouseMoved', 5, 5, { button: 'none' });
  } },
  { group: 'Shell', name: 'every close × turns red under the pointer: popup window, find bar, peek panel (light and dark)', run: async (app) => {
    const [a, b] = await fresh(app, [{ title: 'Red', blocks: [['text', 'apple']] }, { title: 'Peeked' }]);
    const RED = 'rgb(232, 17, 35)';
    const hoverAt = async (x, y) => { await app.main.mouse('mouseMoved', 5, 5, { button: 'none' }); await sleep(60); await app.main.mouse('mouseMoved', x, y, { button: 'none' }); await sleep(180); };
    const mainButton = async (sel) => {
      const c = await E(app, `(() => { const r = document.querySelector(${J(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await hoverAt(c[0], c[1]);
      return E(app, `getComputedStyle(document.querySelector(${J(sel)})).backgroundColor`);
    };
    // A popup (a frame in the web build, the same page as the desktop's OS window).
    await E(app, `${A}.run('settings'); 1`);
    await waitFor(app, `Boolean(document.querySelector('.web-popup-settings iframe')?.contentDocument?.querySelector('.popup-close'))`, 15000);
    await sleep(300);
    const frameClose = `document.querySelector('.web-popup-settings iframe').contentDocument.querySelector('.popup-close')`;
    const pc = await E(app, `(() => { const f = document.querySelector('.web-popup-settings iframe').getBoundingClientRect(); const r = ${frameClose}.getBoundingClientRect(); return [f.left + r.left + r.width / 2, f.top + r.top + r.height / 2]; })()`);
    await hoverAt(pc[0], pc[1]);
    assert.equal(await E(app, `getComputedStyle(${frameClose}).backgroundColor`), RED, 'popup window close');
    await E(app, `${A}.popups.closeAll(); 1`);
    await waitFor(app, `!document.querySelector('.web-popup-settings iframe')`);
    for (const theme of ['light', 'dark']) {
      await E(app, `${A}.actions.updateSettings({ theme: '${theme}' }); 1`);
      await E(app, `${A}.run('findInPage'); 1`);
      await waitFor(app, `Boolean(document.querySelector('.find-bar [data-find="close"]'))`);
      assert.equal(await mainButton('.find-bar [data-find="close"]'), RED, `find bar close (${theme})`);
      await E(app, `document.querySelector('.find-bar [data-find="close"]').click(); 1`);
      await E(app, `${A}.app.peek(${J(b)}); 1`);
      await waitFor(app, `Boolean(document.querySelector('.peek-panel [data-peek="close"]'))`);
      await sleep(400); // the panel slides in
      assert.equal(await mainButton('.peek-panel [data-peek="close"]'), RED, `peek close (${theme})`);
      await E(app, `${A}.actions.closePeek(); 1`);
    }
    assert.ok(a);
    await app.main.mouse('mouseMoved', 5, 5, { button: 'none' });
    await E(app, `${A}.actions.updateSettings({ theme: 'light' }); 1`);
  } },
  { group: 'Pages', name: 'page history lists a version after edits and restores it', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'v1', blocks: [['text', 'first']] }]);
    await E(app, `${A}.app.ws.historyMinutes = 0.000001; ${A}.app.ws.updatePage(${J(a)}, { title: 'v2' }); 1`);
    E(app, `${A}.run('history'); 1`);
    await app.waitFrame('history', `document.querySelectorAll('[data-action="history-pick"]').length >= 1`);
    await frameEval(app, 'history', `document.querySelector('[data-action="history-restore"]').click()`);
    await waitFor(app, `${A}.app.ws.page(${J(a)}).title === 'v1'`);
  } },

  // Popups
  { group: 'Popups', name: 'quick find (search popup) finds a page by its text and opens it', run: async (app) => {
    const [, b] = await fresh(app, [{ title: 'Start' }, { title: 'Hidden gem', blocks: [['text', 'unique zebra word']] }]);
    E(app, `${A}.run('search'); 1`);
    await app.waitFrame('search', `Boolean(document.querySelector('[data-search-input]'))`);
    await frameEval(app, 'search', `(() => { const i = document.querySelector('[data-search-input]'); i.value = 'zebra'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await app.waitFrame('search', `Boolean(document.querySelector('[data-action="search-open"][data-value="${b}"]'))`);
    await frameEval(app, 'search', `document.querySelector('[data-action="search-open"][data-value="${b}"]').click()`);
    await waitFor(app, `${A}.state.tabs.find((t) => t.id === ${A}.state.active).pageId === ${J(b)}`);
  } },
  { group: 'Popups', name: 'templates popup: pick a template, use it, the page opens', run: async (app) => {
    await fresh(app);
    E(app, `${A}.run('templates'); 1`);
    await app.waitFrame('templates', `Boolean(document.querySelector('[data-action="template-pick"][data-value="todo"]'))`);
    await frameEval(app, 'templates', `document.querySelector('[data-action="template-pick"][data-value="todo"]').click()`);
    await app.waitFrame('templates', `!document.querySelector('[data-action="template-use"]').disabled`);
    await frameEval(app, 'templates', `document.querySelector('[data-action="template-use"]').click()`);
    await waitFor(app, `${A}.app.ws.page(${A}.state.tabs.find((t) => t.id === ${A}.state.active).pageId).database != null`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-card').length >= 4`);
  } },
  { group: 'Popups', name: 'settings, about, shortcuts, import and export popups open', run: async (app) => {
    await fresh(app);
    for (const [command, kind] of [['settings', 'settings'], ['about', 'about'], ['shortcuts', 'shortcuts'], ['import', 'import'], ['export', 'export']]) {
      E(app, `${A}.run(${J(command)}); 1`);
      await app.waitFrame(kind);
      await closePopups(app);
      await sleep(100);
    }
  } },
  { group: 'Shell', name: 'Home toggles the start page; with no page open the main view centres the icon, a description and buttons', run: async (app) => {
    await fresh(app);
    await waitFor(app, `!document.querySelector('#app').classList.contains('on-start') && Boolean(document.querySelector('.editor-root'))`);
    await E(app, `document.querySelector('.menubar-home').click(); 1`);
    await waitFor(app, `document.querySelector('#app').classList.contains('on-start') && document.querySelector('.menubar-home').classList.contains('current')`);
    await E(app, `document.querySelector('.menubar-home').click(); 1`);
    await waitFor(app, `!document.querySelector('#app').classList.contains('on-start') && Boolean(document.querySelector('.editor-root'))`);
    // Close every tab: the main view stays (panels and all) and shows the empty state.
    await E(app, `[...${A}.state.tabs].forEach((tab) => ${A}.actions.closeTab(tab.id)); 1`);
    await waitFor(app, `Boolean(document.querySelector('#page-host .empty-main')) && !document.querySelector('#app').classList.contains('on-start')`);
    assert.ok(await E(app, `(() => { const m = document.querySelector('.empty-main'); const host = document.querySelector('#page-host').getBoundingClientRect(); const r = m.getBoundingClientRect(); return Boolean(m.querySelector('img.empty-main-icon') && m.querySelector('.empty-main-desc').textContent.trim()) && Math.abs((r.left + r.right) / 2 - (host.left + host.right) / 2) < 4 && m.querySelectorAll('.empty-main-buttons .button svg').length >= 5; })()`));
    // The buttons line up in a grid: equal heights, rows sharing a top.
    assert.ok(await E(app, `(() => { const bs = [...document.querySelectorAll('.empty-main-buttons .button')]; const h = bs[0].offsetHeight; return bs.every((b) => b.offsetHeight === h); })()`));
    // Home toggles to the start page and back to this view.
    await E(app, `document.querySelector('.menubar-home').click(); 1`);
    await waitFor(app, `document.querySelector('#app').classList.contains('on-start')`);
    await E(app, `document.querySelector('.menubar-home').click(); 1`);
    await waitFor(app, `!document.querySelector('#app').classList.contains('on-start') && Boolean(document.querySelector('#page-host .empty-main'))`);
    // New page from the empty view opens the editor.
    await E(app, `document.querySelector('.empty-main [data-start="new-page"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root')) && !document.querySelector('.empty-main')`);
  } },
  { group: 'Shell', name: 'tab bar: < > buttons at its right end scroll through tabs that do not fit', run: async (app) => {
    await fresh(app, Array.from({ length: 14 }, (_, i) => ({ title: `A fairly long page title number ${i + 1}` })));
    await E(app, `${A}.app.ws.rootPages('private').forEach((p) => ${A}.actions.openPage(p.id, { newTab: true })); 1`);
    await waitFor(app, `document.querySelectorAll('#tabs .tab').length >= 14 && document.querySelector('#tabs').classList.contains('overflow')`);
    // The buttons sit at the right end of the bar, with icons.
    assert.ok(await E(app, `(() => { const bar = document.querySelector('#tabs').getBoundingClientRect(); const nav = document.querySelector('#tabs .tab-nav'); const r = nav.getBoundingClientRect(); return nav.querySelectorAll('[data-tab-scroll] svg').length === 2 && r.right > bar.right - 16; })()`));
    await E(app, `(() => { const s = document.querySelector('#tabs .tab-strip'); s.scrollLeft = 0; s.dispatchEvent(new Event('scroll')); return 1; })()`);
    await waitFor(app, `document.querySelector('[data-tab-scroll="-1"]').disabled && !document.querySelector('[data-tab-scroll="1"]').disabled`);
    await E(app, `document.querySelector('[data-tab-scroll="1"]').click(); 1`);
    await waitFor(app, `document.querySelector('#tabs .tab-strip').scrollLeft > 0 && !document.querySelector('[data-tab-scroll="-1"]').disabled`);
    for (let i = 0; i < 20; i++) await E(app, `document.querySelector('[data-tab-scroll="1"]').click(); 1`);
    await waitFor(app, `document.querySelector('[data-tab-scroll="1"]').disabled`);
    await E(app, `document.querySelector('[data-tab-scroll="-1"]').click(); 1`);
    await waitFor(app, `!document.querySelector('[data-tab-scroll="1"]').disabled`);
  } },
  { group: 'Popups', name: 'the tutorial offer (welcome) shows on the start page only and closes when leaving it', run: async (app) => {
    await fresh(app);
    await waitFor(app, `!document.querySelector('#app').classList.contains('on-start')`);
    E(app, `${A}.run('welcome'); 1`);
    await app.waitFrame('welcome');
    assert.ok(await E(app, `document.querySelector('#app').classList.contains('on-start')`), 'the start page comes first');
    await E(app, `document.querySelector('.menubar-home').click(); 1`);
    await waitFor(app, `!document.querySelector('#app').classList.contains('on-start') && !document.querySelector('.web-popup-welcome')`);
  } },
  { group: 'Popups', name: 'menu-bar menus open below their own item (never over it)', run: async (app) => {
    await fresh(app);
    for (const name of ['file', 'edit', 'help']) {
      await E(app, `document.querySelector('#menubar [data-menu="${name}"]').click(); 1`);
      await app.waitFrame('menu', `Boolean(document.querySelector('.menu-stack > *'))`);
      const place = await E(app, `(() => { const b = document.querySelector('#menubar [data-menu="${name}"]').getBoundingClientRect(); const f = document.querySelector('.web-popup-menu').getBoundingClientRect(); const panel = document.querySelector('.web-popup-menu iframe').contentDocument.querySelector('.menu-stack > *').getBoundingClientRect(); const m = { top: f.top + panel.top, left: f.left + panel.left }; return { top: m.top, left: m.left, bottom: b.bottom, bleft: b.left }; })()`);
      assert.ok(place.top >= place.bottom - 1 && place.top < place.bottom + 12, `${name}: ${JSON.stringify(place)}`);
      assert.ok(Math.abs(place.left - place.bleft) < 12, `${name}: ${JSON.stringify(place)}`);
      await closePopups(app);
      await sleep(350);
    }
  } },
  { group: 'Popups', name: 'settings › AI: local Ollama by default, provider switch, model list from the server, test result', run: async (app) => {
    await fresh(app);
    await E(app, `localStorage.removeItem('myconcept.ai.v1'); 1`);
    // A fake Ollama answers in the page (the web build talks to it with fetch).
    E(app, `${A}.run('aiSettings'); 1`);
    await app.waitFrame('settings', `Boolean(document.querySelector('.ai-page'))`);
    assert.equal(await frameEval(app, 'settings', `document.querySelector('.tab.active').dataset.value`), 'ai');
    assert.equal(await frameEval(app, 'settings', `document.querySelector('[data-ai-provider].active').dataset.value`), 'ollama');
    assert.equal(await frameEval(app, 'settings', `document.querySelector('[data-ai-text="ollamaUrl"]').value`), 'http://localhost:11434');
    // Every row: an icon and a label; the buttons line up.
    assert.ok(await frameEval(app, 'settings', `[...document.querySelectorAll('.ai-page .row-label')].every((l) => l.querySelector('svg') && l.textContent.trim())`));
    await frameEval(app, 'settings', `(() => { window.fetch = async (url) => { const u = String(url); if (u.endsWith('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }, { name: 'gemma3' }] })); if (u.endsWith('/api/chat')) return new Response(JSON.stringify({ message: { content: 'OK' } }) + String.fromCharCode(10) + JSON.stringify({ done: true }) + String.fromCharCode(10)); return new Response('nope', { status: 404 }); }; return 1; })()`);
    await frameEval(app, 'settings', `(document.querySelector('[data-action="ai-models"]').click(), 1)`);
    await app.waitFrame('settings', `[...document.querySelectorAll('[data-ai-select="ollamaModel"] option')].map((o) => o.value).join(',') === ',gemma3,llama3.2'`);
    await frameEval(app, 'settings', `(() => { const s = document.querySelector('[data-ai-select="ollamaModel"]'); s.value = 'llama3.2'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await waitFor(app, `JSON.parse(localStorage.getItem('myconcept.ai.v1')).ollamaModel === 'llama3.2'`);
    await frameEval(app, 'settings', `(document.querySelector('[data-action="ai-test"]').click(), 1)`);
    await app.waitFrame('settings', `document.querySelector('.ai-result.ok')?.textContent.includes('OK')`);
    // Other connections show their own fields.
    await frameEval(app, 'settings', `(document.querySelector('[data-ai-provider][data-value="openai"]').click(), 1)`);
    await app.waitFrame('settings', `Boolean(document.querySelector('[data-ai-text="openaiUrl"]') && document.querySelector('[data-ai-text="openaiKey"]'))`);
    await frameEval(app, 'settings', `(document.querySelector('[data-ai-provider][data-value="anthropic"]').click(), 1)`);
    await app.waitFrame('settings', `Boolean(document.querySelector('[data-ai-text="apiKey"]') && document.querySelector('[data-ai-select="model"]'))`);
    await frameEval(app, 'settings', `(document.querySelector('[data-action="ai-reset"]').click(), 1)`);
    await app.waitFrame('settings', `document.querySelector('[data-ai-provider].active')?.dataset.value === 'ollama'`);
    assert.equal(await E(app, `JSON.parse(localStorage.getItem('myconcept.ai.v1')).provider`), 'ollama');
    await closePopups(app);
  } },
  { group: 'Popups', name: 'print popup builds pages (printing itself replaced by the test hook)', run: async (app) => {
    await fresh(app, [{ title: 'Print me', blocks: [['h1', 'Title'], ['text', 'body text']] }]);
    E(app, `${A}.run('print'); 1`);
    await app.waitFrame('print', `document.querySelectorAll('.sheet, .print-sheet, [class*="sheet"]').length >= 1`, 20000);
    await closePopups(app);
  } },

  // Databases
  { group: 'Database', name: 'table: + New adds a row; typing in the title cell names it', run: async (app) => {
    await fresh(app, [{ title: 'Tasks', db: () => createDatabase({ language: 'ko' }), rows: [{ title: 'one' }] }]);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length === 1`);
    await E(app, `document.querySelector('.editor-root [data-act="new-row"]').click(); 1`);
    const id = await pageId(app);
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).length === 2`);
    await sleep(200);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
    const row = await E(app, `${A}.app.ws.rows(${J(id)})[1].id`);
    await E(app, `${A}.app.ws.updatePage(${J(row)}, { title: 'two' }); 1`);
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-tr[data-row]')].some((r) => r.textContent.includes('two'))`);
  } },
  { group: 'Database', name: 'select property, filter, sort and group change the rows shown', run: async (app) => {
    await fresh(app, [{ title: 'Fruit', db: () => {
      const db = createDatabase({ language: 'en', properties: [] });
      const kind = createProperty('select', 'Kind');
      kind.options = [option('Red', 'red'), option('Green', 'green')];
      kind.id = 'kind';
      db.properties.kind = kind;
      db.propertyOrder.push('kind');
      return db;
    }, rows: [] }]);
    const id = await pageId(app);
    await E(app, `(() => { const ws = ${A}.app.ws; const db = ws.page(${J(id)}); const [red, green] = db.database.properties.kind.options; for (const [t, o] of [['cherry', red], ['apple', red], ['lime', green]]) ws.createPage({ parent: { type: 'database', id: ${J(id)} }, title: t, props: { kind: o.id } }); return 1; })()`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length === 3`);
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('t', () => { const db = ws.touch(${J(id)}); const red = db.database.properties.kind.options[0].id; db.database.views[0].filter = { op: 'and', rules: [{ prop: 'kind', cond: 'is', value: red }] }; db.database.views[0].sorts = [{ prop: 'title', dir: 'asc' }]; }); return 1; })()`);
    const titles = `[...document.querySelectorAll('.editor-root .db-tr[data-row]')].map((r) => ${A}.app.ws.page(r.dataset.row).title).join()`;
    try { await waitFor(app, `${titles} === 'apple,cherry'`); } catch { throw new Error(`rows shown: ${await E(app, titles)}`); }
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('t', () => { const db = ws.touch(${J(id)}); db.database.views[0].filter = { op: 'and', rules: [] }; db.database.views[0].group = { prop: 'kind', hidden: [], collapsed: [] }; }); return 1; })()`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-group').length >= 2`);
    await E(app, `document.querySelector('.editor-root [data-act="filter"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.popover'))`);
  } },
  { group: 'Database', name: 'board: dragging a card to another column changes its status', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.useTemplate('todo'); 1`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-col').length >= 3 && document.querySelectorAll('.editor-root .db-card[data-card]').length >= 4`);
    const id = await pageId(app);
    const info = await E(app, `(() => { const cols = [...document.querySelectorAll('.editor-root .db-col[data-col]')].filter((c) => c.querySelector('[data-card]')); const card = cols[0].querySelector('[data-card]'); const target = [...document.querySelectorAll('.editor-root .db-col[data-col]')].find((c) => c !== cols[0] && c.dataset.col !== '__none'); const a = card.getBoundingClientRect(); const b = target.querySelector('.db-col-cards').getBoundingClientRect(); return { row: card.dataset.card, col: target.dataset.col, from: { x: a.left + a.width / 2, y: a.top + 12 }, to: { x: b.left + b.width / 2, y: b.bottom - 6 } }; })()`);
    await app.main.drag(info.from, info.to, 18);
    await sleep(300);
    const status = await E(app, `(() => { const ws = ${A}.app.ws; const db = ws.page(${J(id)}); const prop = Object.values(db.database.properties).find((p) => p.type === 'status'); return ws.page(${J(info.row)}).props[prop.id]; })()`);
    assert.equal(status, info.col);
  } },
  { group: 'Database', name: 'calendar, timeline, gallery, list and chart views render the rows', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.useTemplate('todo'); 1`);
    const id = await pageId(app);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-card[data-card]').length >= 4`);
    for (const type of ['calendar', 'timeline', 'gallery', 'list', 'chart', 'table']) {
      await E(app, `(() => { const ws = ${A}.app.ws; ws.change('t', () => { const db = ws.touch(${J(id)}); const view = db.database.views[0]; view.type = ${J(type)}; if (${J(type)} === 'timeline' || ${J(type)} === 'calendar') view.dateProp = Object.values(db.database.properties).find((p) => p.type === 'date').id; if (${J(type)} === 'chart') view.chart = { kind: 'bar', x: Object.values(db.database.properties).find((p) => p.type === 'status').id, y: 'count' }; }); return 1; })()`);
      const selector = { calendar: '.db-cal-item', timeline: '.db-tl-bar', gallery: '.db-gallery .db-card[data-card]', list: '.db-list-row', chart: '.db-chart svg', table: '.db-tr[data-row]' }[type];
      await waitFor(app, `document.querySelectorAll('.editor-root ${selector}').length >= 1`);
    }
  } },
  { group: 'Database', name: 'peek opens a row beside the page; its title edits the row', run: async (app) => {
    await fresh(app, [{ title: 'Peek', db: () => createDatabase({ language: 'ko' }), rows: [{ title: 'row' }] }]);
    const id = await pageId(app);
    const row = await E(app, `${A}.app.ws.rows(${J(id)})[0].id`);
    await E(app, `${A}.app.peek(${J(row)}); 1`);
    await waitFor(app, `Boolean(document.querySelector('#peek .page-title'))`);
    await E(app, `(() => { const t = document.querySelector('#peek .page-title'); t.focus(); const r = document.createRange(); r.selectNodeContents(t); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await type(app, ' edited');
    await waitFor(app, `${A}.app.ws.page(${J(row)}).title === 'row edited'`);
    assert.ok(await E(app, `Boolean(document.querySelector('#peek .row-props'))`));
    await E(app, `document.querySelector('#peek [data-peek="close"]').click(); 1`);
    await waitFor(app, `document.querySelector('#peek').hidden`);
  } },
  { group: 'Database', name: 'formula property computes from other properties', run: async (app) => {
    await fresh(app, [{ title: 'Calc', db: () => {
      const db = createDatabase({ language: 'en', properties: [] });
      const price = Object.assign(createProperty('number', 'Price'), { id: 'price' });
      const qty = Object.assign(createProperty('number', 'Qty'), { id: 'qty' });
      const total = Object.assign(createProperty('formula', 'Total', { expression: 'prop("Price") * prop("Qty")' }), { id: 'total' });
      for (const p of [price, qty, total]) { db.properties[p.id] = p; db.propertyOrder.push(p.id); }
      return db;
    }, rows: [{ title: 'a', props: { price: 3, qty: 4 } }] }]);
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-td[data-prop="total"]')].some((c) => c.textContent.trim() === '12')`);
  } },
  { group: 'Database', name: 'relation and rollup across two databases (projects template)', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.useTemplate('projects'); 1`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-host').length === 2`);
    await waitFor(app, `document.body.textContent.includes('66.7%')`);
    // Ticking the last task of the first project raises its progress to 100 %.
    await E(app, `(() => { const ws = ${A}.app.ws; const tasks = ws.databases().find((d) => ws.rows(d.id).some((r) => r.title === '개발' || r.title === 'Build')); const done = Object.values(tasks.database.properties).find((p) => p.type === 'checkbox'); const build = ws.rows(tasks.id).find((r) => r.title === '개발' || r.title === 'Build'); ws.change('t', () => { ws.touch(build.id).props[done.id] = true; }); return 1; })()`);
    await waitFor(app, `document.body.textContent.includes('100%')`);
  } },
  { group: 'Database', name: 'CSV export of a database and CSV import into a new database', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.actions.useTemplate('budget'); 1`);
    const id = await pageId(app);
    const csv = await E(app, `(() => { const files = ${A}.actions.exportTree(${J(id)}, 'markdown', false); return files.find((f) => f.name.endsWith('.csv')).data; })()`);
    assert.ok(csv.split('\n').length >= 6, csv.slice(0, 200));
    const created = await E(app, `(() => { let page; ${A}.app.ws.change('import', () => { page = ${A}.actions.importFile('csv', { name: 'imported.csv', text: ${J('Name,Price,Done\nApple,3,yes\nPear,5,no\n')} }); }); return { id: page.id, rows: ${A}.app.ws.rows(page.id).length, types: Object.values(page.database.properties).map((p) => p.type) }; })()`);
    assert.equal(created.rows, 2);
    assert.deepEqual(created.types, ['title', 'number', 'checkbox']);
    await E(app, `${A}.actions.openPage(${J(created.id)}); 1`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length === 2`);
  } },
  { group: 'Database', name: 'a database view tab is added and switched', run: async (app) => {
    await fresh(app, [{ title: 'Views', db: () => createDatabase({ language: 'ko' }), rows: [{ title: 'x' }] }]);
    const id = await pageId(app);
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('t', () => { const db = ws.touch(${J(id)}); db.database.views.push({ ...db.database.views[0], id: 'v2', name: 'Board', type: 'board', group: null }); }); return 1; })()`);
    await waitFor(app, `document.querySelectorAll('.editor-root [data-view-tab]').length === 2`);
    await E(app, `document.querySelector('.editor-root [data-view-tab="v2"]').click(); 1`);
    await waitFor(app, `document.querySelector('.editor-root [data-view-tab="v2"]').classList.contains('active')`);
  } },

  // Import / export
  { group: 'Files', name: 'Markdown export of a page and import of it give the same blocks', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'Round trip', blocks: [['h1', 'Head'], ['bulleted', 'item'], ['todo', 'task'], ['quote', 'said'], ['code', 'x = 1', { language: 'python' }]] }]);
    const md = await E(app, `(() => ${A}.actions.exportTree(${J(a)}, 'markdown', false)[0].data)()`);
    assert.ok(md.startsWith('# Round trip'));
    const back = await E(app, `(() => { let page; ${A}.app.ws.change('import', () => { page = ${A}.actions.importFile('markdown', { name: 'x.md', text: ${J('PLACEHOLDER')}.replace('PLACEHOLDER', ${J(md)}) }); }); return { title: page.title, types: page.blocks.map((b) => b.type) }; })()`);
    assert.equal(back.title, 'Round trip');
    assert.deepEqual(back.types, ['h1', 'bulleted', 'todo', 'quote', 'code']);
  } },
  { group: 'Files', name: 'HTML and ZIP export (with sub-pages) produce the expected files', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'Parent', blocks: [['text', 'p']] }, { title: 'Child', parent: 0, blocks: [['text', 'c']] }]);
    const names = await E(app, `${A}.actions.exportTree(${J(a)}, 'html', true).map((f) => f.name)`);
    assert.deepEqual(names, ['Parent.html', 'Parent/Child.html']);
  } },
  { group: 'Files', name: 'the workspace is saved to IndexedDB and survives a reload', run: async (app) => {
    const [a] = await fresh(app, [{ title: 'Persist' }]);
    await E(app, `${A}.app.ws.updatePage(${J(a)}, { title: 'Persisted title' }); 1`);
    await E(app, `${A}.actions.saveNow()`);
    await app.reload();
    await waitFor(app, `Object.values(${A}.app.ws.pages).some((p) => p.title === 'Persisted title')`);
  } },

  // Tutorial
  { group: 'Tutorial', name: 'the tutorial walks through every step without errors', run: async (app) => {
    await fresh(app);
    await E(app, `${A}.run('tutorial'); 1`);
    await waitFor(app, `Boolean(document.querySelector('#tutorial-layer .tour-bubble'))`);
    const total = await E(app, `Number(document.querySelector('.tour-count').textContent.split('/')[1])`);
    for (let i = 1; i < total; i++) {
      await E(app, `document.querySelector('[data-tour="next"]').click(); 1`);
      await waitFor(app, `document.querySelector('.tour-count')?.textContent.startsWith('${i + 1} /')`);
    }
    await E(app, `document.querySelector('[data-tour="next"]').click(); 1`);
    await waitFor(app, `!document.querySelector('#tutorial-layer.active')`);
    await closePopups(app);
  } },
];
