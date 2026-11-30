// Right-click everywhere (web build in headless Edge): the system menu never shows (the event's default is
// always prevented) and every surface gets its own menu whose items all carry an icon.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { createBlock } from '../../src/domain/blocks.js';
import { createDatabase } from '../../src/domain/database.js';
import { markdownInline } from '../../src/domain/richtext.js';

const E = (app, expression) => app.main.eval(expression);
const J = (value) => JSON.stringify(value);
const A = 'window.__myconcept';
const waitFor = (app, expression, timeout = 8000) => app.main.waitFor(expression, { timeout, interval: 60 });

function workspace() {
  const ws = new Workspace(emptyWorkspaceData({ name: 'Context', userName: 'Tester', language: 'en' }));
  const doc = ws.createPage({ title: 'Doc', blocks: [createBlock('h1', markdownInline('Heading')), createBlock('text', markdownInline('Some **text** here'))] });
  const other = ws.createPage({ title: 'Other' });
  const db = ws.createPage({ title: 'Tasks', database: createDatabase({ language: 'en' }) });
  ws.createPage({ parent: { type: 'database', id: db.id }, title: 'Row one' });
  ws.data.notifications = [{ id: 'n1', kind: 'mention', text: 'Look at this', pageId: doc.id, at: Date.now(), read: false }];
  ws.undoStack = [];
  return { content: ws.serialize(), ids: { doc: doc.id, other: other.id, db: db.id } };
}

async function fresh(app) {
  const { content, ids } = workspace();
  await E(app, `(async () => {
    ${A}.popups.closeAll(); ${A}.actions.closePeek();
    document.querySelectorAll('.popover, .ctx-menu').forEach((p) => p.remove());
    ${A}.actions.updateSettings({ language: 'en', theme: 'light', zoom: 100, showLeftPanel: true, showRightPanel: true, showBottomPanel: true, bottomTab: 'activity', rightTab: 'outline', showStatusBar: true, confirmDelete: false });
    await ${A}.actions.switchWorkspace({ content: ${J(content)} });
    await ${A}.actions.openPage(${J(ids.doc)});
    return 1;
  })()`);
  await waitFor(app, `Boolean(document.querySelector('.editor-root .page-title'))`);
  await sleep(150);
  return ids;
}

/** Right-clicks the element (in `doc`, default the main document) and returns whether the default was prevented. */
function rightClick(app, selector, doc = 'document') {
  return E(app, `(() => {
    const d = ${doc};
    const el = d.querySelector(${J(selector)});
    if (!el) return 'missing: ' + ${J(selector)};
    el.scrollIntoView?.({ block: 'nearest' });
    const r = el.getBoundingClientRect();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2, clientX: r.left + Math.min(8, r.width / 2), clientY: r.top + Math.min(8, r.height / 2), view: d.defaultView });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  })()`);
}

/** The open menu popup: its labels; fails when any item has no icon. Closes it. */
async function menuLabels(app, what) {
  await app.waitFrame('menu', `document.querySelectorAll('.menu-item').length >= 1`, 8000).catch(() => { throw new Error(`no menu for ${what}`); });
  const info = await app.frame('menu', `({ labels: [...document.querySelectorAll('.menu-item')].map((i) => i.textContent.trim()), bare: [...document.querySelectorAll('.menu-item')].filter((i) => !i.querySelector('svg, img, .flag')).map((i) => i.textContent.trim()) })`);
  assert.deepEqual(info.bare, [], `${what}: items without an icon`);
  await E(app, `${A}.popups.hideMenu(); 1`);
  await sleep(120);
  return info.labels;
}

async function check(app, selector, what, expect = []) {
  assert.equal(await rightClick(app, selector), true, `${what}: system menu not prevented`);
  const labels = await menuLabels(app, what);
  for (const label of expect) assert.ok(labels.some((l) => l.includes(label)), `${what}: "${label}" in ${J(labels)}`);
  return labels;
}

/** Clicks an item of the open menu popup by its label. */
async function menuPick(app, label) {
  await app.waitFrame('menu', `[...document.querySelectorAll('.menu-item')].some((i) => i.textContent.includes(${J(label)}))`);
  const pos = await E(app, `(() => { const f = document.querySelector('.web-popup-menu iframe'); const r0 = f.getBoundingClientRect(); const item = [...f.contentDocument.querySelectorAll('.menu-item')].find((i) => i.textContent.includes(${J(label)})); const r = item.getBoundingClientRect(); return { x: r0.left + r.left + r.width / 2, y: r0.top + r.top + r.height / 2 }; })()`);
  await app.main.realClick(pos.x, pos.y);
  await sleep(200);
}

export const cases = [
  { group: 'Context menus', name: 'shell surfaces: panels, tabs, toolbar, menu bar, top bar, status bar each show their own menu, every item with an icon', run: async (app) => {
    await fresh(app);
    await check(app, '#sidebar .sb-page', 'sidebar page', ['Open in new tab']);
    await check(app, '#sidebar .sb-section-head', 'sidebar section', ['section']);
    await check(app, '#sidebar .sb-scroll', 'sidebar area', ['New page']);
    await check(app, '#sidebar .pane-head', 'left panel header');
    await check(app, '#right-panel .pane-head', 'right panel header', ['Outline']);
    await check(app, '#right-panel .outline-row', 'outline row', ['Go to block']);
    await check(app, '#bottom-panel .pane-head', 'bottom panel header', ['Recent activity', 'Notifications', 'Edit history']);
    await check(app, '#bottom-panel .bottom-row', 'activity row', ['Open in new tab']);
    await check(app, '#tabs [data-tab]', 'tab', ['Close tab', 'Close other tabs', 'Copy link']);
    await check(app, '#toolbar [data-command="bold"]', 'toolbar button', ['Bold']);
    await check(app, '#toolbar', 'toolbar area');
    await check(app, '#menubar .app-brand', 'menu bar');
    await check(app, '#topbar .crumb', 'breadcrumb', ['Copy link']);
    await check(app, '#statusbar', 'status bar', ['Zoom']);
    // The peek panel's bar.
    const peekId = await E(app, `Object.values(${A}.app.ws.pages).find((p) => p.title === 'Other').id`);
    await E(app, `${A}.app.peek(${J(peekId)}); 1`);
    await waitFor(app, `Boolean(document.querySelector('.peek-bar'))`);
    await check(app, '.peek-bar .peek-path', 'peek bar', ['Close']);
    await E(app, `${A}.actions.closePeek(); 1`);
    // Folded panels: the strips have menus too.
    await E(app, `${A}.actions.updateSettings({ showLeftPanel: false, showRightPanel: false }); 1`);
    await waitFor(app, `Boolean(document.querySelector('#sidebar .pane-rail') && document.querySelector('#right-panel .pane-rail'))`);
    await check(app, '#sidebar .pane-rail', 'folded left strip');
    await check(app, '#right-panel .pane-rail', 'folded right strip');
  } },
  { group: 'Context menus', name: 'page: text fields get cut / copy / paste / select all (+ format, comment, block menu), header, cover area and empty space get page menus', run: async (app) => {
    await fresh(app);
    const text = await check(app, '.editor-root [data-field="text"][contenteditable="true"]', 'block text', ['Cut', 'Copy', 'Paste', 'Select all']);
    assert.ok(text.some((l) => l.includes('Format')) && text.some((l) => l.includes('Block menu')), J(text));
    await check(app, '.editor-root .page-title', 'page title', ['Cut', 'Paste']);
    await check(app, '.editor-root .page-header', 'page header');
    await check(app, '.editor-root', 'page area');
    // Select all from the menu selects the field's text.
    await rightClick(app, '.editor-root [data-field="text"][contenteditable="true"]');
    await menuPick(app, 'Select all');
    await waitFor(app, `getSelection().toString().length > 3 && getSelection().toString() === document.activeElement.textContent`);
  } },
  { group: 'Context menus', name: 'tab menu closes the other tabs; inbox row menu marks read; history row menu undoes', run: async (app) => {
    const ids = await fresh(app);
    await E(app, `${A}.actions.openPage(${J(ids.other)}, { newTab: true }); 1`);
    await waitFor(app, `document.querySelectorAll('#tabs [data-tab]').length === 2`);
    await rightClick(app, '#tabs [data-tab]');
    await menuPick(app, 'Close other tabs');
    await waitFor(app, `document.querySelectorAll('#tabs [data-tab]').length === 1`);
    // Inbox
    await E(app, `${A}.actions.updateSettings({ bottomTab: 'inbox', showBottomPanel: true }); 1`);
    await waitFor(app, `Boolean(document.querySelector('#bottom-panel [data-note]'))`);
    await rightClick(app, '#bottom-panel [data-note]');
    await menuPick(app, 'Mark as read');
    await waitFor(app, `${A}.app.ws.data.notifications.find((n) => n.id === 'n1').read === true`);
    // History
    await E(app, `${A}.app.ws.updatePage(${J(ids.doc)}, { title: 'Renamed' }, { label: 'op.rename' }); ${A}.actions.updateSettings({ bottomTab: 'history' }); 1`);
    await waitFor(app, `Boolean(document.querySelector('#bottom-panel [data-undo-to]'))`);
    await rightClick(app, '#bottom-panel [data-undo-to]');
    await menuPick(app, 'Undo back to this step');
    await waitFor(app, `${A}.app.ws.page(${J(ids.doc)}).title === 'Doc'`);
  } },
  { group: 'Context menus', name: 'database: view tab, row, header (property editor) and empty area; start page tiles and cards', run: async (app) => {
    const ids = await fresh(app);
    await E(app, `${A}.actions.openPage(${J(ids.db)}); 1`);
    await waitFor(app, `Boolean(document.querySelector('.db-th[data-prop]') && document.querySelector('.db-td[data-row]'))`);
    await check(app, '[data-view-tab]', 'view tab', ['Duplicate']);
    await check(app, '.db-td[data-row]', 'database row', ['Open in new tab']);
    await check(app, '.db-tabs', 'database area', ['New']);
    assert.equal(await rightClick(app, '.db-th[data-prop]'), true);
    await waitFor(app, `Boolean(document.querySelector('.popover'))`);
    await E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); 1`);
    // Start page
    await E(app, `${A}.actions.showStartPage(true); 1`);
    await waitFor(app, `document.querySelector('#app').classList.contains('on-start') && Boolean(document.querySelector('[data-start="template"]'))`);
    await check(app, '[data-start="template"]', 'template tile', ['New page from this template', 'Preview template']);
    await check(app, '[data-start="new-page"]', 'start action tile', ['New page']);
    await check(app, '[data-start="animation"]', 'background chip', ['Use this background']);
    await check(app, '.start-card-recent', 'start card');
  } },
  { group: 'Context menus', name: 'popup windows: text fields get their own cut / copy / paste / select all menu, elsewhere no system menu', run: async (app) => {
    await fresh(app);
    E(app, `${A}.run('settings'); 1`);
    await app.waitFrame('settings', `Boolean(document.querySelector('input[type="text"], input:not([type]), input[type="number"], input[type="search"]'))`);
    const doc = `document.querySelector('.web-popup-settings iframe').contentDocument`;
    assert.equal(await rightClick(app, 'input[type="text"], input:not([type]), input[type="number"], input[type="search"]', doc), true);
    const items = await E(app, `[...${doc}.querySelectorAll('.ctx-menu .ctx-item')].map((b) => ({ label: b.textContent.trim(), icon: Boolean(b.querySelector('svg')) }))`);
    assert.ok(items.length >= 4 && items.every((i) => i.icon), J(items));
    assert.ok(['Cut', 'Copy', 'Paste', 'Select all'].every((l) => items.some((i) => i.label.includes(l))), J(items));
    await E(app, `${doc}.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); 1`);
    await waitFor(app, `!${doc}.querySelector('.ctx-menu')`);
    // A label in the popup: prevented, no menu.
    assert.equal(await rightClick(app, '.popup-title, h1, h2, .popup-head, .tab', doc), true);
    // The main window's own text field (the search box of the sidebar or any input) uses the window menu.
    await E(app, `${A}.popups.closeAll(); 1`);
  } },
];
