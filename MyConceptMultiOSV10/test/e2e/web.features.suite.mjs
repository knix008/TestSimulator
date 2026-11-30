// GUI cases for working together, AI, calendar, publishing, import and the mobile layout (web build in
// headless Edge, test/e2e/web.harness.mjs). Each case loads its own workspace made here in Node.
// No case talks to the AI service (no request leaves the machine): the AI panels are checked without
// sending, and AI answers are covered by the unit tests with a fake client.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { createBlock } from '../../src/domain/blocks.js';
import { createDatabase, createProperty } from '../../src/domain/database.js';
import { markdownInline } from '../../src/domain/richtext.js';
import { zip, bytesToBase64 } from '../../src/export/files.js';

const E = (app, expression) => app.main.eval(expression);
const J = (value) => JSON.stringify(value);
const A = 'window.__myconcept';
const F = `${A}.features`;
const waitFor = (app, expression, timeout = 8000) => app.main.waitFor(expression, { timeout, interval: 60 });

/** A workspace made by `build(ws)` (which returns ids); a second member "Bob" exists. */
function workspace(build) {
  const ws = new Workspace(emptyWorkspaceData({ name: 'Features', userName: 'Tester', language: 'en' }));
  const bob = ws.addMember('Bob');
  const ids = build(ws, bob) ?? {};
  ws.undoStack = [];
  return { content: ws.serialize(), ids: { ...ids, bob: bob.id, me: ws.data.me } };
}

async function fresh(app, build, open = 'page') {
  const { content, ids } = workspace(build);
  await E(app, `(async () => {
    ${A}.popups.closeAll(); ${A}.actions.closePeek(); ${F}.closeCalendar();
    document.querySelectorAll('.popover, .site-preview').forEach((p) => p.remove());
    ${A}.actions.updateSettings({ language: 'en', theme: 'light', zoom: 100, showLeftPanel: true, showRightPanel: false, confirmDelete: false });
    await ${A}.actions.switchWorkspace({ content: ${J(content)} });
    return 1;
  })()`);
  if (ids[open]) await E(app, `${A}.actions.openPage(${J(ids[open])}); 1`);
  await waitFor(app, `Boolean(document.querySelector('.editor-root .page-title'))`);
  await sleep(120);
  return ids;
}

const text = (s) => createBlock('text', markdownInline(s));
const calendarDb = (ws, title = 'Events') => {
  const database = createDatabase({ language: 'en' });
  let date = Object.values(database.properties).find((p) => p.type === 'date');
  if (!date) { date = createProperty('date', 'Date'); database.properties[date.id] = date; database.propertyOrder.push(date.id); }
  const db = ws.createPage({ title, database });
  return { db, date };
};
const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const cases = [
  { group: 'Together', name: 'sidebar: inbox, calendar and AI links, teamspace sections, a new teamspace', run: async (app) => {
    await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Home', parent: { type: 'workspace', section: 'teamspace' } }).id }));
    const links = await E(app, `[...document.querySelectorAll('#sidebar .sb-link')].map((b) => b.dataset.act)`);
    for (const act of ['inbox', 'calendar', 'ask-ai', 'new-teamspace']) assert.ok(links.includes(act), act);
    await E(app, `${F}.Collab.createTeamspace(${A}.app.ws, { name: 'Design', icon: '🎨' }); 1`);
    await waitFor(app, `[...document.querySelectorAll('#sidebar .sb-section.teamspace .sb-section-head')].some((h) => h.textContent.includes('Design'))`);
    // Teamspace settings panel: rename, and the menu shows its members.
    await E(app, `[...document.querySelectorAll('#sidebar .sb-section.teamspace')].find((s) => s.textContent.includes('Design')).querySelector('[data-act="teamspace-menu"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.ts-popover .ts-head input'))`);
    await E(app, `(() => { const i = document.querySelector('.ts-popover .ts-head input'); i.value = 'Design team'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await waitFor(app, `${A}.app.ws.data.teamspaces.some((t) => t.name === 'Design team')`);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
  } },
  { group: 'Together', name: 'a mention notifies; the inbox shows it unread, opens the page, marks it read', run: async (app) => {
    const ids = await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Plan', blocks: [text('hello')] }).id }));
    await E(app, `(() => { const ws = ${A}.app.ws; ws.editBlocks(${J(ids.page)}, 'op.edit', (p) => { p.blocks.push({ id: 'mx1', type: 'text', text: '<span class="mention" data-user="${ids.bob}" contenteditable="false">@</span> please look', props: {}, children: [] }); }); return 1; })()`);
    assert.equal(await E(app, `${F}.Collab.unreadCount(${A}.app.ws, ${J(ids.bob)})`), 1);
    // As Bob: the inbox has it.
    await E(app, `${F}.viewAs(${J(ids.bob)}); 1`);
    await waitFor(app, `document.querySelector('#sidebar [data-act="inbox"] .sb-count')?.textContent === '1'`);
    await E(app, `document.querySelector('#sidebar [data-act="inbox"]').click(); 1`);
    await waitFor(app, `document.querySelectorAll('.inbox-pop .inbox-row.unread').length === 1`);
    await E(app, `document.querySelector('.inbox-pop [data-open-note]').click(); 1`);
    await waitFor(app, `${F}.Collab.unreadCount(${A}.app.ws) === 0`);
    await E(app, `${F}.viewAs(null); 1`);
  } },
  { group: 'Together', name: 'share: invite a guest who can comment; as the guest the page is read-only and edits become suggestions', run: async (app) => {
    const ids = await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Spec', parent: { type: 'workspace', section: 'teamspace' }, blocks: [text('original text')] }).id }));
    await E(app, `${A}.run('share'); 1`);
    await waitFor(app, `Boolean(document.querySelector('.share-popover [name="invite"]'))`);
    await E(app, `(() => { const p = document.querySelector('.share-popover'); p.querySelector('[name="invite"]').value = 'Gina'; p.querySelector('[name="inviteRole"]').value = 'guest'; p.querySelector('[name="inviteLevel"]').value = 'comment'; p.querySelector('[data-pop="invite"]').click(); return 1; })()`);
    await waitFor(app, `[...document.querySelectorAll('.share-popover .share-row')].some((r) => r.textContent.includes('Gina'))`);
    const gina = await E(app, `${A}.app.ws.data.members.find((m) => m.name === 'Gina').id`);
    assert.equal(await E(app, `${F}.Collab.accessOf(${A}.app.ws, ${J(ids.page)}, ${J(gina)})`), 'comment');
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); ${F}.viewAs(${J(gina)}); 1`);
    await waitFor(app, `Boolean(document.querySelector('#topbar .topbar-badge.suggesting'))`);
    assert.equal(await E(app, `document.querySelector('.editor-root .page-title').getAttribute('contenteditable')`), 'false', 'title stays read-only');
    // Typing as the guest is recorded as a suggestion.
    await E(app, `(() => { const f = document.querySelector('.editor-root .page-blocks [data-field="text"]'); f.focus(); const r = document.createRange(); r.selectNodeContents(f); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await app.main.send('Input.insertText', { text: ' plus' });
    await waitFor(app, `(${A}.app.ws.page(${J(ids.page)}).suggestions ?? []).length === 1`);
    await E(app, `${F}.viewAs(null); 1`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .suggest-badge [data-act="suggest-reject"]'))`);
    await E(app, `document.querySelector('.editor-root .suggest-badge [data-act="suggest-reject"]').click(); 1`);
    await waitFor(app, `${A}.app.ws.page(${J(ids.page)}).blocks[0].text === 'original text' && !${A}.app.ws.page(${J(ids.page)}).suggestions.length`);
  } },
  { group: 'Together', name: 'view-only access refuses edits (the change is not made)', run: async (app) => {
    const ids = await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Locked down', parent: { type: 'workspace', section: 'teamspace' }, blocks: [text('keep')] }).id }));
    await E(app, `${F}.Collab.sharePage(${A}.app.ws, ${J(ids.page)}, ${J(ids.bob)}, 'view'); ${F}.viewAs(${J(ids.bob)}); 1`);
    const result = await E(app, `(() => { const r = ${A}.app.ws.updatePage(${J(ids.page)}, { title: 'Changed' }); return [r === undefined, ${A}.app.ws.page(${J(ids.page)}).title, ${A}.app.canEdit(${J(ids.page)})]; })()`);
    assert.deepEqual(result, [true, 'Locked down', false]);
    await E(app, `${F}.viewAs(null); 1`);
  } },
  { group: 'Together', name: 'publish to web: settings are kept and the preview shows the site with its pages', run: async (app) => {
    const ids = await fresh(app, (ws) => {
      const page = ws.createPage({ title: 'Handbook', icon: '📘', blocks: [text('Welcome')] });
      ws.createPage({ parent: { type: 'page', id: page.id }, title: 'Onboarding', blocks: [text('Day one')] });
      return { page: page.id };
    });
    await E(app, `${A}.run('publish'); 1`);
    await waitFor(app, `Boolean(document.querySelector('.share-popover [name="slug"]'))`);
    await E(app, `(() => { const p = document.querySelector('.share-popover'); const on = p.querySelector('[name="on"]'); on.checked = true; on.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await waitFor(app, `${A}.app.ws.page(${J(ids.page)}).publish?.on === true`);
    await E(app, `document.querySelector('.share-popover [data-pop="preview"]').click(); 1`);
    await waitFor(app, `(() => { const d = document.querySelector('.site-preview iframe')?.contentDocument; return Boolean(d?.querySelector('.site-nav') && d.body.textContent.includes('Welcome')); })()`);
    const nav = await E(app, `[...document.querySelector('.site-preview iframe').contentDocument.querySelectorAll('.site-nav a')].map((a) => a.textContent.trim())`);
    assert.ok(nav.some((n) => n.includes('Onboarding')), nav.join());
    // A link to the sub-page opens it inside the preview.
    await E(app, `[...document.querySelector('.site-preview iframe').contentDocument.querySelectorAll('.site-nav a')].find((a) => a.textContent.includes('Onboarding')).click(); 1`);
    await waitFor(app, `document.querySelector('.site-preview iframe')?.contentDocument?.body?.textContent.includes('Day one')`);
    await E(app, `document.querySelector('.site-preview [data-sp="close"]').click(); 1`);
    assert.equal(await E(app, `document.querySelectorAll('.site-preview').length`), 0);
  } },
  { group: 'Calendar', name: 'calendar shows date properties and mentions, drags an event to another day, creates one', run: async (app) => {
    const today = new Date();
    const day = isoDay(today);
    const other = isoDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() === 1 ? 2 : 1));
    const ids = await fresh(app, (ws) => {
      const { db, date } = calendarDb(ws);
      const row = ws.createPage({ parent: { type: 'database', id: db.id }, title: 'Launch', props: { [date.id]: { start: day } } });
      const page = ws.createPage({ title: 'Diary', blocks: [createBlock('text', `call <span class="mention" data-date="${day}" contenteditable="false">@</span>`)] });
      return { page: page.id, row: row.id, date: date.id, db: db.id };
    });
    await E(app, `${A}.run('calendar'); 1`);
    await waitFor(app, `document.querySelectorAll('#calendar-view .cal-event').length >= 2`);
    const chip = await app.main.center(`#calendar-view .cal-day[data-day="${day}"] .cal-event`);
    const target = await app.main.center(`#calendar-view .cal-day[data-day="${other}"]`);
    await app.main.drag(chip, target);
    await waitFor(app, `${A}.app.ws.page(${J(ids.row)}).props[${J(ids.date)}].start === ${J(other)} || ${A}.app.ws.page(${J(ids.page)}).blocks[0].text.includes(${J(other)})`);
    for (const mode of ['week', 'day', 'month']) {
      await E(app, `document.querySelector('#calendar-view [data-mode="${mode}"]').click(); 1`);
      await waitFor(app, `Boolean(document.querySelector('#calendar-view .cal-body.cal-${mode}'))`);
    }
    await E(app, `document.querySelector('#calendar-view [data-add]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.cal-new [name="title"]'))`);
    await E(app, `(() => { const p = document.querySelector('.cal-new'); p.querySelector('[name="title"]').value = 'Review'; p.querySelector('[name="db"]').value = ${J(ids.db)}; p.querySelector('[data-pop="ok"]').click(); return 1; })()`);
    await waitFor(app, `${A}.app.ws.rows(${J(ids.db)}).some((r) => r.title === 'Review')`);
    await E(app, `document.querySelector('#calendar-view [data-act="close"]').click(); 1`);
    await waitFor(app, `document.querySelector('#calendar-view').hidden`);
  } },
  { group: 'Calendar', name: 'a due reminder lands in the inbox once; live "today" mentions show the current date', run: async (app) => {
    const soon = new Date(Date.now() - 60_000);
    const when = `${isoDay(soon)}T${pad(soon.getHours())}:${pad(soon.getMinutes())}`;
    const ids = await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Todo', blocks: [createBlock('text', `pay <span class="mention" data-date="${when}" data-remind="0" contenteditable="false">@</span> by <span class="mention" data-date="today" contenteditable="false">@</span>`)] }).id }));
    await E(app, `${F}.checkReminders(); ${F}.checkReminders(); 1`);
    assert.equal(await E(app, `${F}.Collab.inbox(${A}.app.ws).filter((n) => n.kind === 'reminder' && n.pageId === ${J(ids.page)}).length`), 1);
    const shown = await E(app, `({ bell: Boolean(document.querySelector('.editor-root .mention-date.has-remind .icon')), live: document.querySelector('.editor-root .mention-date.live')?.textContent ?? '' })`);
    assert.ok(shown.bell, 'reminder bell');
    const now = new Date();
    assert.ok(shown.live.includes(String(now.getFullYear())) && shown.live.includes(String(now.getDate())), shown.live);
  } },
  { group: 'Editor', name: 'synced copy is editable and the edit changes the original; unsync makes ordinary blocks', run: async (app) => {
    const ids = await fresh(app, (ws) => {
      const original = createBlock('synced');
      original.children = [text('shared line')];
      const a = ws.createPage({ title: 'Source', blocks: [original] });
      const b = ws.createPage({ title: 'Copy', blocks: [{ ...createBlock('synced'), props: { sourceId: original.id } }] });
      return { page: b.id, a: a.id, child: original.children[0].id };
    });
    await waitFor(app, `Boolean(document.querySelector('.editor-root .synced-body [data-field="text"][contenteditable="true"]'))`);
    await E(app, `(() => { const f = document.querySelector('.editor-root .synced-body [data-field="text"]'); f.focus(); const r = document.createRange(); r.selectNodeContents(f); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await app.main.send('Input.insertText', { text: ' edited' });
    await waitFor(app, `${A}.app.ws.page(${J(ids.a)}).blocks[0].children[0].text === 'shared line edited'`);
    assert.ok(!(await E(app, `JSON.stringify(${A}.app.ws.page(${J(ids.page)}).blocks).includes('edited')`)), 'the copy holds no text of its own');
    assert.equal(await E(app, `document.querySelector('.editor-root .synced-tag [data-act="synced-places"]').textContent.trim()`), '2 places');
    await E(app, `document.querySelector('.editor-root [data-act="synced-unsync"]').click(); 1`);
    await waitFor(app, `${A}.app.ws.page(${J(ids.page)}).blocks[0].type === 'text' && ${A}.app.ws.page(${J(ids.page)}).blocks[0].text === 'shared line edited'`);
  } },
  { group: 'Editor', name: 'AI: panel opens on a selection and on an empty line (local Ollama by default), AI block from the slash menu', run: async (app) => {
    await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Notes', blocks: [text('Some words to work on'), createBlock('text')] }).id }));
    await E(app, `localStorage.removeItem('myconcept.ai.v1'); ${F}.askAi(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.ai-pop [data-pop="settings"]')) && document.querySelector('.ai-pop .ai-panel-head').textContent.includes('Ollama')`);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); localStorage.setItem('myconcept.ai.v1', JSON.stringify({ provider: 'anthropic', apiKey: 'sk-test-not-sent', model: 'claude-opus-5-5' })); 1`);
    // A selection: the panel lists the writing actions.
    await E(app, `(() => { const f = document.querySelector('.editor-root .page-blocks [data-field="text"]'); f.focus(); const r = document.createRange(); r.selectNodeContents(f); getSelection().removeAllRanges(); getSelection().addRange(r); return 1; })()`);
    await E(app, `${F}.askAi(); 1`);
    await waitFor(app, `document.querySelectorAll('.ai-pop .ai-action').length >= 8`);
    const actions = await E(app, `[...document.querySelectorAll('.ai-pop .ai-action')].map((b) => b.dataset.action)`);
    for (const a of ['summarize', 'translate', 'fix', 'shorter', 'longer', 'tone']) assert.ok(actions.includes(a), a);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
    // Space on an empty line opens it too.
    await E(app, `(() => { const f = [...document.querySelectorAll('.editor-root .page-blocks [data-field="text"]')].at(-1); f.focus(); return 1; })()`);
    await app.main.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await app.main.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await waitFor(app, `document.querySelectorAll('.ai-pop .ai-action').length >= 3`);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); ${A}.run('insert:ai'); 1`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .blk-ai .ai-run'))`);
    await E(app, `localStorage.removeItem('myconcept.ai.v1'); document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
  } },
  { group: 'Editor', name: 'code block: line numbers and automatic language; a sub-page turns into a toggle', run: async (app) => {
    const ids = await fresh(app, (ws) => {
      const page = ws.createPage({ title: 'Code', blocks: [createBlock('code', 'def f(x):\n    return x * 2', { language: 'auto', lineNumbers: true })] });
      ws.createPage({ parent: { type: 'page', id: page.id }, title: 'Inner', blocks: [text('inside the page')] });
      return { page: page.id };
    });
    const code = await E(app, `({ lines: document.querySelector('.editor-root .code-lines')?.textContent, lang: document.querySelector('.editor-root .code-lang')?.textContent })`);
    assert.equal(code.lines, '1\n2');
    assert.match(code.lang, /Python/);
    const pageBlock = await E(app, `${A}.app.ws.page(${J(ids.page)}).blocks.find((b) => b.type === 'page').id`);
    await E(app, `${A}.editor().selectBlocks([${J(pageBlock)}]); 1`);
    await E(app, `document.querySelector('.editor-root .block[data-id="${pageBlock}"] [data-act="handle"]').click(); 1`);
    await waitFor(app, `Boolean(document.querySelector('.block-menu [data-menu="pageToToggle"]'))`);
    await E(app, `document.querySelector('.block-menu [data-menu="pageToToggle"]').click(); 1`);
    await waitFor(app, `${A}.app.ws.page(${J(ids.page)}).blocks.some((b) => b.type === 'toggle' && b.text === 'Inner' && b.children[0]?.text === 'inside the page')`);
  } },
  { group: 'Pages', name: 'verify, customize (sticky outline, backlinks in the page) and analytics in the info panel', run: async (app) => {
    const ids = await fresh(app, (ws) => {
      const page = ws.createPage({ title: 'Wiki', blocks: [createBlock('h1', 'Intro'), text('a'), createBlock('h2', 'Details')] });
      ws.createPage({ title: 'Linker', blocks: [createBlock('text', `<a href="page:${page.id}">wiki</a>`)] });
      return { page: page.id };
    });
    await E(app, `${F}.Collab.verifyPage(${A}.app.ws, ${J(ids.page)}, { days: 30 }); 1`);
    await waitFor(app, `Boolean(document.querySelector('#topbar .topbar-badge.verified.verified'))`);
    await E(app, `${A}.app.ws.updatePage(${J(ids.page)}, { customize: { toc: 'sticky', backlinks: 'show' } }); 1`);
    await waitFor(app, `document.querySelectorAll('.editor-root .sticky-toc .toc-item').length === 2 && Boolean(document.querySelector('.editor-root .page-backlinks-list .page-backlink'))`);
    await E(app, `${A}.actions.updateSettings({ showRightPanel: true, rightTab: 'info' }); 1`);
    await waitFor(app, `Boolean(document.querySelector('#right-panel .analytics .analytics-chart'))`);
    const views = await E(app, `Number(document.querySelector('#right-panel .analytics-totals b').textContent)`);
    assert.ok(views >= 1, `views ${views}`);
    await E(app, `${A}.actions.updateSettings({ showRightPanel: false }); 1`);
  } },
  { group: 'Files', name: 'a Notion export ZIP comes in with its database, row pages and links', run: async (app) => {
    await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Start' }).id }));
    const H = (n) => String(n).repeat(32);
    const enc = new TextEncoder();
    const bytes = zip([
      { name: `Wiki ${H(1)}.md`, data: enc.encode(`# Wiki\n\nSee [Tasks](Wiki%20${H(1)}/Tasks%20${H(2)}.csv).\n\n<aside>\n💡 Tip\n</aside>\n`) },
      { name: `Wiki ${H(1)}/Tasks ${H(2)}.csv`, data: enc.encode('Name,Done\nWrite,Yes\nShip,No\n') },
      { name: `Wiki ${H(1)}/Tasks ${H(2)}/Write ${H(3)}.md`, data: enc.encode('# Write\n\nDone: Yes\n\nDraft the text\n') },
    ]);
    const result = await E(app, `(() => {
      const bytes = Uint8Array.from(atob(${J(bytesToBase64(bytes))}), (c) => c.charCodeAt(0));
      let holder = null;
      ${A}.app.ws.change('op.import', () => { holder = ${A}.actions.importFile('zip', { name: 'Notion.zip', bytes }); });
      const ws = ${A}.app.ws;
      const wiki = ws.childPages(holder.id)[0];
      const tasks = ws.childPages(wiki.id).find((p) => p.database);
      return { wiki: wiki.title, tasks: tasks?.title, rows: ws.rows(tasks.id).map((r) => r.title), body: ws.rows(tasks.id).find((r) => r.title === 'Write').blocks.map((b) => b.text), callout: wiki.blocks.some((b) => b.type === 'callout'), link: wiki.blocks[0].text.includes('page:' + tasks.id) };
    })()`);
    assert.deepEqual(result, { wiki: 'Wiki', tasks: 'Tasks', rows: ['Write', 'Ship'], body: ['Draft the text'], callout: true, link: true });
  } },
  { group: 'Mobile', name: 'narrow window: one column, the sidebar is a drawer, every toolbar button stays visible', run: async (app) => {
    await fresh(app, (ws) => ({ page: ws.createPage({ title: 'Phone' }).id }));
    const { windowId } = (await app.main.send('Browser.getWindowForTarget')).result;
    await app.main.send('Browser.setWindowBounds', { windowId, bounds: { width: 420, height: 860 } });
    try {
      await waitFor(app, `innerWidth < 900 && getComputedStyle(document.querySelector('.drawer-button')).display !== 'none' && document.querySelector('#sidebar').getBoundingClientRect().right <= 1`);
      const m = await E(app, `(() => { const s = document.querySelector('#sidebar').getBoundingClientRect(); const t = document.querySelector('#toolbar'); const right = t.getBoundingClientRect().right; return { sidebarHidden: s.right <= 1, clipped: [...t.querySelectorAll('.tool-button')].filter((b) => b.getBoundingClientRect().right > right + 1).length, page: document.documentElement.scrollWidth - innerWidth }; })()`);
      assert.ok(m.sidebarHidden, 'sidebar off screen');
      assert.equal(m.clipped, 0, 'clipped toolbar buttons');
      assert.ok(m.page <= 1, `page scrolls sideways by ${m.page}px`);
      await E(app, `document.querySelector('.drawer-button').click(); 1`);
      await waitFor(app, `document.documentElement.classList.contains('drawer-open') && document.querySelector('#sidebar').getBoundingClientRect().left >= -1`);
      await sleep(260);
      await E(app, `document.querySelector('.drawer-shade').click(); 1`);
      await waitFor(app, `!document.documentElement.classList.contains('drawer-open')`);
      assert.ok(await E(app, `Boolean(document.querySelector('link[rel="manifest"]'))`), 'web app manifest');
    } finally {
      await app.main.send('Browser.setWindowBounds', { windowId, bounds: { width: 1500, height: 950 } });
      await sleep(300);
    }
  } },
];
