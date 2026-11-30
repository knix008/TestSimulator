// GUI cases for databases (forms, automations, buttons, sub-items, dependencies, swimlanes, filter
// groups, long tables, calendar weeks, charts, status groups, linked views, lock, search) in the web
// build. Real input where it matters: pointer clicks and drags through CDP, typed text, key presses.
// Each case starts from a fresh workspace made here in Node.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { createBlock } from '../../src/domain/blocks.js';
import { createDatabase, createProperty, createView, option } from '../../src/domain/database.js';
import { isoDate, addDays } from '../../src/domain/dates.js';

const E = (app, expression) => app.main.eval(expression);
const J = (value) => JSON.stringify(value);
const A = 'window.__myconcept';
const day = (n) => isoDate(addDays(new Date(), n));
const waitFor = (app, expression, timeout = 8000) => app.main.waitFor(expression, { timeout, interval: 60 });

/** A database with fixed property ids: title, kind (Red/Green select), score (number), status, due (date), done (checkbox), team (select). */
function taskDb({ views = null } = {}) {
  const kind = createProperty('select', 'Kind');
  kind.id = 'kind';
  kind.options = [option('Red', 'red'), option('Green', 'green')];
  kind.options[0].id = 'red';
  kind.options[1].id = 'green';
  const score = createProperty('number', 'Score');
  score.id = 'score';
  const status = createProperty('status', 'Status', { language: 'ko' });
  status.id = 'status';
  const due = createProperty('date', 'Due');
  due.id = 'due';
  const done = createProperty('checkbox', 'Done');
  done.id = 'done';
  const team = createProperty('select', 'Team');
  team.id = 'team';
  team.options = [option('Alpha', 'blue'), option('Beta', 'purple')];
  team.options[0].id = 'alpha';
  team.options[1].id = 'beta';
  const db = createDatabase({ language: 'ko', properties: [kind, score, status, due, done, team] });
  if (views) db.views = views(db);
  return db;
}

/** pages: [{ title, db?: () => database, rows?: [{ title, props, blocks }], blocks? }] */
function workspace(pages) {
  const ws = new Workspace(emptyWorkspaceData({ name: 'E2E', userName: 'Tester', language: 'ko' }));
  const ids = [];
  for (const spec of pages) {
    const database = spec.db ? spec.db(ids) : null;
    const page = ws.createPage({ title: spec.title, parent: { type: 'workspace', section: 'private' }, database, blocks: (spec.blocks ?? []).map((b) => (typeof b === 'function' ? b(ids, ws) : b)) });
    ids.push(page.id);
    for (const row of spec.rows ?? []) ws.createPage({ parent: { type: 'database', id: page.id }, title: row.title, props: row.props ?? {}, blocks: (row.blocks ?? []).map(([type, text]) => createBlock(type, text)) });
  }
  ws.undoStack = [];
  return { content: ws.serialize(), ids };
}

async function fresh(app, pages, open = 0) {
  const { content, ids } = workspace(pages);
  await E(app, `(async () => {
    ${A}.popups.closeAll(); ${A}.actions.closePeek();
    document.querySelectorAll('.popover').forEach((p) => p.remove());
    ${A}.actions.updateSettings({ language: 'ko', theme: 'light', zoom: 100, showLeftPanel: true, showRightPanel: false, confirmDelete: false, peekMode: 'side' });
    await ${A}.actions.switchWorkspace({ content: ${J(content)} });
    return 1;
  })()`);
  await waitFor(app, `Boolean(document.querySelector('.editor-root .page-title'))`);
  await E(app, `${A}.actions.openPage(${J(ids[open])}); 1`);
  await waitFor(app, `Boolean(document.querySelector('.editor-root .db-view'))`);
  await sleep(150);
  return ids;
}

/** Real pointer click at the centre of the nth element matching `selector` (scrolled into view first). */
async function click(app, selector, { index = 0, button = 'left', modifiers = 0 } = {}) {
  const box = await E(app, `(() => { const el = document.querySelectorAll(${J(selector)})[${index}]; if (!el) return null; el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, covered: hit && !el.contains(hit) ? hit.outerHTML.slice(0, 160) : null }; })()`);
  assert.ok(box, `nothing to click: ${selector}`);
  assert.equal(box.covered, null, `${selector} is covered by another element`);
  await app.main.realClick(box.x, box.y, { button, modifiers });
  await sleep(80);
  return box;
}
const center = (app, selector, index = 0) => E(app, `(() => { const el = document.querySelectorAll(${J(selector)})[${index}]; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);

/** A <select> has no pointer path in headless Edge: set it and fire change as a choice would. */
const choose = (app, selector, value) => E(app, `(() => { const el = document.querySelector(${J(selector)}); if (!el) throw new Error('no select ${selector.replace(/'/g, '')}'); el.value = ${J(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return el.value; })()`);

const VK = { Enter: 13, Backspace: 8, Tab: 9, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 };
async function press(app, key, modifiers = 0) {
  const code = key.length === 1 ? (/[0-9]/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : key;
  const vk = VK[key] ?? key.toUpperCase().charCodeAt(0);
  const text = key === 'Enter' ? '\r' : key.length === 1 && !(modifiers & 2) ? key : undefined;
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await app.main.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text, unmodifiedText: text } : {}) });
  await app.main.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await sleep(30);
}
const type = async (app, text) => { await app.main.type(text); await sleep(60); };

/** Clicks an item of the open menu popup (a frame) by its label. */
async function menuPick(app, label) {
  await app.waitFrame('menu', `[...document.querySelectorAll('.menu-item')].some((i) => i.textContent.includes(${J(label)}))`);
  const pos = await E(app, `(() => { const f = document.querySelector('.web-popup-menu iframe'); const r0 = f.getBoundingClientRect(); const item = [...f.contentDocument.querySelectorAll('.menu-item')].find((i) => i.textContent.includes(${J(label)})); const r = item.getBoundingClientRect(); return { x: r0.left + r.left + r.width / 2, y: r0.top + r.top + r.height / 2 }; })()`);
  await app.main.realClick(pos.x, pos.y);
  await sleep(150);
}

const dbOf = (app, id) => E(app, `JSON.parse(JSON.stringify(${A}.app.ws.page(${J(id)}).database))`);
const rowsOf = (app, id) => E(app, `${A}.app.ws.rows(${J(id)}).map((r) => ({ id: r.id, title: r.title, props: r.props }))`);
const closePops = (app) => E(app, `document.querySelectorAll('.popover').forEach((p) => p.remove()); ${A}.popups.closeAll(); 1`);

// ───────────────────────── cases

export const cases = [
  { group: 'Database+', name: 'form view: build questions, required, fill in and submit, share as HTML, import answers', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Survey', db: () => taskDb(), rows: [] }]);
    await click(app, '.editor-root .db-tab.add');
    await waitFor(app, `Boolean(document.querySelector('.popover .pop-item[data-type="form"]'))`);
    await click(app, '.popover .pop-item[data-type="form"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-form-view .db-form-question'))`);
    // Rename the first question with real typing; Tab commits it.
    await click(app, '.editor-root .db-form-question[data-i="0"]');
    await press(app, 'a', 2);
    await type(app, 'Your name');
    await press(app, 'Tab');
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.views.find((v) => v.type === 'form').form.fields[0].question === 'Your name'`);
    const fields = await E(app, `${A}.app.ws.page(${J(id)}).database.views.find((v) => v.type === 'form').form.fields.map((f) => f.prop)`);
    const scoreAt = fields.indexOf('score');
    await click(app, `.editor-root [data-form-field="required"][data-i="${scoreAt}"]`);
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.views.find((v) => v.type === 'form').form.fields.find((f) => f.prop === 'score').required === true`);
    // Fill in: submitting with missing answers marks them.
    await click(app, '.editor-root [data-act="form-mode"][data-mode="fill"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root [data-act="form-submit"]'))`);
    await click(app, '.editor-root [data-act="form-submit"]');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-form-q.missing').length === 2`);
    await click(app, '.editor-root [data-form-answer="title"]');
    await type(app, 'Ann');
    await choose(app, '.editor-root select[data-form-answer="kind"]', 'Red');
    await click(app, '.editor-root [data-form-answer="score"]');
    await type(app, '42');
    await click(app, '.editor-root [data-act="form-submit"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-form-done'))`);
    const rows = await rowsOf(app, id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].title, 'Ann');
    assert.equal(rows[0].props.kind, 'red');
    assert.equal(rows[0].props.score, 42);
    // Share: the standalone page (saving is stubbed: no file dialog in tests).
    await E(app, `${A}.app.__saveText = ${A}.app.saveText; ${A}.app.saveText = async (name, text) => { window.__shared = { name, text }; return true; }; 1`);
    try {
      await click(app, '.editor-root [data-act="form-share"]');
      await waitFor(app, `Boolean(window.__shared)`);
      const shared = await E(app, 'window.__shared');
      assert.match(shared.name, /\.html$/);
      assert.ok(shared.text.includes('Your name') && shared.text.includes('/v1/forms/'), 'form page');
    } finally { await E(app, `${A}.app.saveText = ${A}.app.__saveText; delete window.__shared; 1`); }
    // Import the answers a shared form saved.
    const view = await E(app, `${A}.app.ws.page(${J(id)}).database.views.find((v) => v.type === 'form').id`);
    const answer = Buffer.from(JSON.stringify({ format: 'myconcept-form-answer', db: id, view, answers: { title: 'Bob', kind: 'Green', score: '7' } })).toString('base64');
    await E(app, `${A}.app.__choose = ${A}.app.chooseFiles; ${A}.app.chooseFiles = async () => [{ name: 'a.json', type: 'application/json', size: 10, data: 'data:application/json;base64,${answer}' }]; 1`);
    try {
      await click(app, '.editor-root [data-act="form-import"]');
      await waitFor(app, `${A}.app.ws.rows(${J(id)}).some((r) => r.title === 'Bob' && r.props.kind === 'green' && r.props.score === 7)`);
    } finally { await E(app, `${A}.app.chooseFiles = ${A}.app.__choose; 1`); }
  } },

  { group: 'Database+', name: 'automations: page added sends a notification; status set to Done checks a box', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Tasks', db: () => taskDb(), rows: [{ title: 'first' }] }]);
    await click(app, '.editor-root [data-act="db-menu"]');
    await menuPick(app, '자동화');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover [data-pop="auto-new"]'))`);
    await click(app, '.db-auto-popover [data-pop="auto-new"]');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover [data-trig="type"]'))`);
    await press(app, 'Escape');
    const before = await E(app, `(${A}.app.ws.data.notifications ?? []).length`);
    await click(app, '.editor-root .db-new-main');
    await waitFor(app, `(${A}.app.ws.data.notifications ?? []).length === ${before + 1} && ${A}.app.ws.data.notifications[0].kind === 'automation'`);
    await press(app, 'Escape');
    await closePops(app);
    // Edit it: when Status becomes Done, check Done.
    await click(app, '.editor-root [data-act="db-menu"]');
    await menuPick(app, '자동화');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover [data-pop="auto-open"]'))`);
    await click(app, '.db-auto-popover [data-pop="auto-open"]');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover [data-trig="type"]'))`);
    const doneId = await E(app, `${A}.app.ws.page(${J(id)}).database.properties.status.options.find((o) => o.group === 'complete').id`);
    await choose(app, '.db-auto-popover [data-trig="type"]', 'edited');
    await choose(app, '.db-auto-popover [data-trig="prop"]', 'status');
    await choose(app, '.db-auto-popover [data-trig="cond"]', 'to');
    await choose(app, '.db-auto-popover [data-trig="value"]', doneId);
    await choose(app, '.db-auto-popover [data-act-field="type"][data-act-i="0"]', 'set');
    await choose(app, '.db-auto-popover [data-act-field="prop"][data-act-i="0"]', 'done');
    await choose(app, '.db-auto-popover [data-act-field="value"][data-act-i="0"]', 'true');
    const auto = (await dbOf(app, id)).automations[0];
    assert.equal(auto.trigger.type, 'edited');
    assert.deepEqual(auto.actions[0], { type: 'set', prop: 'done', value: 'true' });
    await press(app, 'Escape');
    const row = (await rowsOf(app, id))[0].id;
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('db.op.editCell', () => { ws.touch(${J(row)}).props.status = ${J(doneId)}; }); return 1; })()`);
    await waitFor(app, `${A}.app.ws.page(${J(row)}).props.done === true`);
  } },

  { group: 'Database+', name: 'button property: add it, give it an action, press it on a row, undo', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Counter', db: () => taskDb(), rows: [{ title: 'one', props: { score: 0 } }] }]);
    await click(app, '.editor-root [data-act="add-prop"]');
    await waitFor(app, `Boolean(document.querySelector('.popover .pop-item[data-type="button"]'))`);
    await click(app, '.popover .pop-item[data-type="button"]');
    await waitFor(app, `Boolean(document.querySelector('.popover [data-pop="btn-actions"]'))`);
    await click(app, '.popover [data-pop="btn-actions"]');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover [data-pop="act-add"]'))`);
    await click(app, '.db-auto-popover [data-pop="act-add"]');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover [data-act-field="prop"][data-act-i="0"]'))`);
    await choose(app, '.db-auto-popover [data-act-field="prop"][data-act-i="0"]', 'score');
    await waitFor(app, `Boolean(document.querySelector('.db-auto-popover input[data-act-field="value"]'))`);
    await click(app, '.db-auto-popover input[data-act-field="value"]');
    await type(app, '+1');
    await press(app, 'Tab');
    const prop = await E(app, `Object.values(${A}.app.ws.page(${J(id)}).database.properties).find((p) => p.type === 'button')`);
    assert.deepEqual(prop.actions, [{ type: 'set', prop: 'score', value: { add: 1 } }]);
    await closePops(app);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-run-button'))`);
    const row = (await rowsOf(app, id))[0].id;
    await click(app, '.editor-root .db-run-button');
    await waitFor(app, `${A}.app.ws.page(${J(row)}).props.score === 1`);
    await click(app, '.editor-root .db-run-button');
    await waitFor(app, `${A}.app.ws.page(${J(row)}).props.score === 2`);
    await E(app, `document.activeElement?.blur(); 1`);
    await press(app, 'z', 2);
    await waitFor(app, `${A}.app.ws.page(${J(row)}).props.score === 1`);
  } },

  { group: 'Database+', name: 'sub-items: turn on, open a row\'s caret, add a sub-item, it nests', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Work', db: () => taskDb(), rows: [{ title: 'Parent' }, { title: 'Other' }] }]);
    await click(app, '.editor-root [data-act="db-menu"]');
    await menuPick(app, '하위 항목 켜기');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-sub-caret').length === 2`);
    const parent = (await rowsOf(app, id)).find((r) => r.title === 'Parent').id;
    await click(app, `.editor-root [data-sub-toggle="${parent}"]`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-sub-new [data-act="sub-add"]'))`);
    await click(app, '.editor-root .db-sub-new [data-act="sub-add"]');
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).length === 3`);
    await sleep(250);
    await type(app, 'Child');
    await press(app, 'Enter');
    const sub = await E(app, `(() => { const ws = ${A}.app.ws; const db = ws.page(${J(id)}); const conf = db.database.subItems; const child = ws.rows(${J(id)}).find((r) => (r.props[conf.parent] ?? []).includes(${J(parent)})); return child ? { title: child.title, kids: ws.page(${J(parent)}).props[conf.children] } : null; })()`);
    assert.ok(sub, 'a sub-item under Parent');
    assert.equal(sub.title, 'Child');
    assert.equal(sub.kids.length, 1);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr.db-sub-row').length === 1`);
    // Flattened mode: no carets, every row at the top.
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('t', () => { ws.touch(${J(id)}).database.views[0].subItems = 'hidden'; }); return 1; })()`);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length === 2`);
  } },

  { group: 'Database+', name: 'timeline dependencies: drag from a bar\'s dot to another bar, moving the first shifts the second', run: async (app) => {
    const views = (db) => { const v = createView('timeline', db, { language: 'ko' }); v.dateProp = 'due'; v.scale = 'day'; return [v]; };
    const [id] = await fresh(app, [{ title: 'Plan', db: () => taskDb({ views }), rows: [{ title: 'Design', props: { due: { start: day(0), end: day(2) } } }, { title: 'Build', props: { due: { start: day(4), end: day(6) } } }] }]);
    await click(app, '.editor-root [data-act="db-menu"]');
    await menuPick(app, '종속성 켜기');
    await waitFor(app, `document.querySelectorAll('.editor-root [data-bar-link]').length === 2`);
    const rows = await rowsOf(app, id);
    const design = rows.find((r) => r.title === 'Design').id;
    const build = rows.find((r) => r.title === 'Build').id;
    // Bring the bars into sight (the timeline scrolls sideways).
    await E(app, `(() => { const sc = document.querySelector('.editor-root .db-tl-scroll'); const bar = document.querySelector('.editor-root [data-bar="${design}"]'); sc.scrollLeft = Math.max(0, bar.offsetLeft - 60); return sc.scrollLeft; })()`);
    await sleep(100);
    const from = await center(app, `.editor-root [data-bar-link="${design}"]`);
    const to = await center(app, `.editor-root [data-bar="${build}"]`);
    await app.main.drag({ x: from.x, y: from.y }, { x: to.x, y: to.y }, 14);
    await waitFor(app, `(() => { const ws = ${A}.app.ws; const conf = ws.page(${J(id)}).database.dependencies; return (ws.page(${J(build)}).props[conf.blockedBy] ?? []).includes(${J(design)}); })()`);
    await waitFor(app, `document.querySelectorAll('.editor-root path.db-dep').length === 1`);
    // Move Design 4 days later (day scale: 40 px a day): Build must start after it ends.
    const bar = await center(app, `.editor-root [data-bar="${design}"]`);
    await app.main.drag({ x: bar.x, y: bar.y }, { x: bar.x + 160, y: bar.y }, 16);
    await waitFor(app, `${A}.app.ws.page(${J(design)}).props.due.start === ${J(day(4))}`);
    const buildDue = await E(app, `${A}.app.ws.page(${J(build)}).props.due`);
    assert.equal(buildDue.start, day(7));
    assert.equal(buildDue.end, day(9));
    // Click the arrow: the dependency goes.
    // Click the arrow (a point on its line): the dependency goes.
    await sleep(300);
    const point = await E(app, `(() => { const p = document.querySelector('.editor-root path.db-dep'); const len = p.getTotalLength(); const pt = p.getPointAtLength(len * 0.3); const m = p.getScreenCTM(); return { x: pt.x * m.a + pt.y * m.c + m.e, y: pt.x * m.b + pt.y * m.d + m.f }; })()`);
    await app.main.realClick(point.x, point.y);
    await waitFor(app, `document.querySelectorAll('.editor-root path.db-dep').length === 0 && (${A}.app.ws.page(${J(build)}).props[${A}.app.ws.page(${J(id)}).database.dependencies.blockedBy] ?? []).length === 0`);
  } },

  { group: 'Database+', name: 'board sub-groups: swimlanes per team, dragging a card changes status and team', run: async (app) => {
    const views = (db) => { const v = createView('board', db, { language: 'ko' }); v.group = { prop: 'status', hidden: [], collapsed: [] }; v.subGroup = { prop: 'team' }; return [v]; };
    const [id] = await fresh(app, [{ title: 'Board', db: () => taskDb({ views }), rows: [{ title: 'card', props: { team: 'alpha' } }, { title: 'other', props: { team: 'beta' } }] }]);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-lane').length === 2`);
    const db = await dbOf(app, id);
    const doneOpt = db.properties.status.options.find((o) => o.group === 'complete').id;
    const card = (await rowsOf(app, id)).find((r) => r.title === 'card').id;
    const from = await center(app, `.editor-root [data-card="${card}"]`);
    const to = await center(app, `.editor-root .db-lane[data-lane="beta"] .db-lane-col[data-col="${doneOpt}"]`);
    await app.main.drag({ x: from.x, y: from.y }, { x: to.x, y: to.top + 20 }, 18);
    await waitFor(app, `${A}.app.ws.page(${J(card)}).props.team === 'beta' && ${A}.app.ws.page(${J(card)}).props.status === ${J(doneOpt)}`);
  } },

  { group: 'Database+', name: 'filter groups: AND/OR groups two levels deep from the filter popover', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Filter', db: () => taskDb(), rows: [{ title: 'a', props: { kind: 'red', score: 1 } }, { title: 'b', props: { kind: 'red', score: 5 } }, { title: 'c', props: { kind: 'green', score: 5 } }] }]);
    await click(app, '.editor-root .db-tool[data-act="filter"]');
    await waitFor(app, `Boolean(document.querySelector('.db-filter-popover [data-pop="group-add"]'))`);
    await click(app, '.db-filter-popover [data-pop="group-add"][data-path=""]');
    await waitFor(app, `Boolean(document.querySelector('.db-filter-popover [data-rule-prop="0.0"]'))`);
    await choose(app, '.db-filter-popover [data-rule-prop="0.0"]', 'score');
    await choose(app, '.db-filter-popover [data-rule-cond="0.0"]', 'gt');
    await click(app, '.db-filter-popover input[data-rule-value="0.0"]');
    await type(app, '3');
    await click(app, '.db-filter-popover [data-pop="rule-add"][data-path="0"]');
    await waitFor(app, `Boolean(document.querySelector('.db-filter-popover [data-rule-prop="0.1"]'))`);
    await choose(app, '.db-filter-popover [data-rule-prop="0.1"]', 'kind');
    await choose(app, '.db-filter-popover [data-rule-value="0.1"]', 'red');
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-tr[data-row]')].map((r) => r.textContent.trim().slice(0, 1)).join() === 'b'`);
    // A group inside the group (level 2) has no further "add group".
    await click(app, '.db-filter-popover [data-pop="group-add"][data-path="0"]');
    await waitFor(app, `Boolean(document.querySelector('.db-filter-popover .db-filter-group.depth-2'))`);
    assert.equal(await E(app, `document.querySelector('.db-filter-popover [data-pop="group-add"][data-path="0.2"]') == null`), true);
    await choose(app, '.db-filter-popover [data-filter-op="0"]', 'or');
    const filter = (await dbOf(app, id)).views[0].filter;
    assert.equal(filter.rules[0].op, 'or');
    assert.equal(filter.rules[0].rules.length, 3);
    assert.ok(filter.rules[0].rules[2].rules);
  } },

  { group: 'Database+', name: '10,000 rows: only the rows in sight are drawn, arrow keys and Ctrl+End walk the table', timeout: 120000, run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Big', db: () => taskDb(), rows: [] }]);
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('db.op.paste', () => { for (let i = 0; i < 10000; i++) ws.createPage({ parent: { type: 'database', id: ${J(id)} }, title: 'row ' + i, props: { score: i } }); }); return 1; })()`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-table.virtual'))`, 30000);
    const drawn = await E(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length`);
    assert.ok(drawn > 10 && drawn < 200, `rows in the page: ${drawn}`);
    await click(app, '.editor-root .db-td[data-prop="title"]');
    for (let i = 0; i < 40; i++) await press(app, 'ArrowDown');
    await waitFor(app, `document.querySelector('.editor-root .db-td.selected')?.closest('.db-tr')?.textContent.includes('row 40')`);
    await press(app, 'End', 2);
    await waitFor(app, `document.querySelector('.editor-root .db-td.selected')?.closest('.db-tr')?.textContent.includes('row 9999')`);
    const after = await E(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length`);
    assert.ok(after < 200, `rows after the jump: ${after}`);
    await press(app, 'ArrowUp');
    await waitFor(app, `document.querySelector('.editor-root .db-td.selected')?.closest('.db-tr')?.textContent.includes('row 9998')`);
    // Typing on a selected cell edits that row.
    await press(app, 'Enter');
    await sleep(200);
    await press(app, 'a', 2);
    await type(app, 'edited');
    await press(app, 'Enter');
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).at(-2).title === 'edited'`);
  } },

  { group: 'Database+', name: 'calendar: week view, hide weekends, previous / next week', run: async (app) => {
    const views = (db) => { const v = createView('calendar', db, { language: 'ko' }); v.dateProp = 'due'; return [v]; };
    const [id] = await fresh(app, [{ title: 'Cal', db: () => taskDb({ views }), rows: [{ title: 'today', props: { due: { start: day(0) } } }] }]);
    await click(app, '.editor-root [data-act="cal-mode"][data-mode="week"]');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-cal-cell').length === 7`);
    assert.ok(await E(app, `Boolean(document.querySelector('.editor-root .db-cal-cell [data-card]'))`), 'this week shows today\'s item');
    await click(app, '.editor-root [data-act="cal-weekends"]');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-cal-cell').length === 5`);
    const title = await E(app, `document.querySelector('.editor-root .db-cal-title').textContent`);
    await click(app, '.editor-root [data-act="cal-next"]');
    await waitFor(app, `document.querySelector('.editor-root .db-cal-title').textContent !== ${J(title)}`);
    await click(app, '.editor-root [data-act="cal-today"]');
    await waitFor(app, `document.querySelector('.editor-root .db-cal-title').textContent === ${J(title)}`);
    const view = (await dbOf(app, id)).views[0];
    assert.equal(view.calendarMode, 'week');
    assert.equal(view.showWeekends, false);
  } },

  { group: 'Database+', name: 'chart: area kind, series stacked and side by side, labels, PNG export', run: async (app) => {
    const views = (db) => { const v = createView('chart', db, { language: 'ko' }); v.chart = { ...v.chart, x: 'kind', y: 'count', series: 'team', kind: 'bar', labels: true }; return [v]; };
    const [id] = await fresh(app, [{ title: 'Chart', db: () => taskDb({ views }), rows: [{ title: '1', props: { kind: 'red', team: 'alpha' } }, { title: '2', props: { kind: 'red', team: 'beta' } }, { title: '3', props: { kind: 'green', team: 'beta' } }] }]);
    await waitFor(app, `document.querySelectorAll('.editor-root .db-chart-svg [data-chart-series]').length >= 3`);
    await click(app, '.editor-root [data-act="chart-stack"]');
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.views[0].chart.stacked === false`);
    await click(app, '.editor-root [data-act="chart-labels"]');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-chart-svg text.value').length === 0`);
    await click(app, '.editor-root [data-act="chart-kind"][data-kind="area"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-chart-svg path.area'))`);
    await E(app, `${A}.app.__saveDataUrl = ${A}.app.saveDataUrl; ${A}.app.saveDataUrl = async (name, url) => { window.__png = { name, url }; }; 1`);
    try {
      await click(app, '.editor-root [data-act="chart-png"]');
      await waitFor(app, `Boolean(window.__png)`);
      const png = await E(app, 'window.__png');
      assert.match(png.name, /\.png$/);
      assert.match(png.url, /^data:image\/png;base64,/);
      assert.ok(png.url.length > 2000, 'an image with content');
    } finally { await E(app, `${A}.app.saveDataUrl = ${A}.app.__saveDataUrl; delete window.__png; 1`); }
  } },

  { group: 'Database+', name: 'status property: drag an option into another group', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Status', db: () => taskDb(), rows: [{ title: 'x' }] }]);
    await click(app, '.editor-root .db-th[data-prop="status"]');
    await waitFor(app, `document.querySelectorAll('.db-prop-popover .db-status-group').length === 3`);
    const opt = await E(app, `${A}.app.ws.page(${J(id)}).database.properties.status.options.find((o) => o.group === 'todo').id`);
    const from = await center(app, `.db-prop-popover [data-opt-drag="${opt}"]`);
    const to = await center(app, '.db-prop-popover .db-status-group[data-status-group="complete"]');
    await app.main.drag({ x: from.x, y: from.y }, { x: to.x, y: to.y }, 12);
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.properties.status.options.find((o) => o.id === ${J(opt)}).group === 'complete'`);
    await waitFor(app, `Boolean(document.querySelector('.db-prop-popover .db-status-opts[data-status-group="complete"] [data-opt="${opt}"]'))`);
  } },

  { group: 'Database+', name: 'linked view: switch its source database; copy a link to a view', run: async (app) => {
    const linked = (ids, ws) => { const v = createView('table', ws.page(ids[0]), { language: 'ko' }); return createBlock('linkedDb', '', { pageId: ids[0], views: [v], viewId: v.id }); };
    const ids = await fresh(app, [
      { title: 'First DB', db: () => taskDb(), rows: [{ title: 'from first' }] },
      { title: 'Second DB', db: () => taskDb(), rows: [{ title: 'from second' }] },
      { title: 'Notes', blocks: [linked] },
    ], 2);
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-tr[data-row]')].some((r) => r.textContent.includes('from first'))`);
    await click(app, '.editor-root [data-act="source-switch"]');
    await menuPick(app, 'Second DB');
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-tr[data-row]')].some((r) => r.textContent.includes('from second'))`);
    const block = await E(app, `${A}.app.ws.page(${J(ids[2])}).blocks.find((b) => b.type === 'linkedDb').props.pageId`);
    assert.equal(block, ids[1]);
    await E(app, `${A}.app.__copy = ${A}.app.copyText; ${A}.app.copyText = async (text) => { window.__copied = text; }; 1`);
    try {
      await click(app, '.editor-root .db-tab', { button: 'right' });
      await menuPick(app, '보기 링크 복사');
      await waitFor(app, `typeof window.__copied === 'string'`);
      const link = await E(app, 'window.__copied');
      assert.match(link, new RegExp(`^myconcept://page/${ids[2]}#.+&view=`));
    } finally { await E(app, `${A}.app.copyText = ${A}.app.__copy; delete window.__copied; 1`); }
  } },

  { group: 'Database+', name: 'locked database: views cannot be changed, rows still can', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Locked', db: () => taskDb(), rows: [{ title: 'row' }] }]);
    await click(app, '.editor-root [data-act="db-menu"]');
    await menuPick(app, '데이터베이스 잠그기');
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.locked === true`);
    await waitFor(app, `!document.querySelector('.editor-root .db-tab.add') && !document.querySelector('.editor-root [data-act="add-prop"]')`);
    const before = J((await dbOf(app, id)).views);
    await click(app, '.editor-root .db-tool[data-act="sort"]');
    await waitFor(app, `Boolean(document.querySelector('.popover [data-pop="sort-add"]'))`);
    await click(app, '.popover [data-pop="sort-add"]');
    await sleep(200);
    assert.equal(J((await dbOf(app, id)).views), before, 'views unchanged');
    await closePops(app);
    await click(app, '.editor-root .db-new-main');
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).length === 2`);
  } },

  { group: 'Database+', name: 'search finds words inside row pages; a view\'s own default template', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Search', db: () => taskDb(), rows: [{ title: 'plain' }, { title: 'body', blocks: [['text', 'the secret needle']] }] }]);
    await click(app, '.editor-root .db-tool[data-act="search"]');
    await waitFor(app, `document.activeElement?.classList.contains('db-search-input')`);
    await type(app, 'needle');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length === 1 && document.querySelector('.editor-root .db-tr[data-row]').textContent.includes('body')`);
    await press(app, 'Escape');
    await waitFor(app, `document.querySelectorAll('.editor-root .db-tr[data-row]').length === 2`);
    await E(app, `(() => { const ws = ${A}.app.ws; const tpl = ws.createPage({ parent: { type: 'database', id: ${J(id)} }, title: 'From template', isTemplate: true }); ws.change('t', () => { ws.touch(${J(id)}).database.views[0].defaultTemplate = tpl.id; }); return 1; })()`);
    await click(app, '.editor-root .db-new-main');
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).some((r) => r.title === 'From template')`);
  } },

  { group: 'Database+', name: 'New ▾ menu: a template repeats daily; a view gets its own default template', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Meetings', db: () => taskDb(), rows: [] }]);
    const tpl = await E(app, `${A}.app.ws.createPage({ parent: { type: 'database', id: ${J(id)} }, title: 'Standup', isTemplate: true }).id`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-new-count'))`);
    await click(app, '.editor-root .db-new-arrow');
    await menuPick(app, 'Standup');
    await menuPick(app, '반복');
    await menuPick(app, '매일');
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.repeats?.[${J(tpl)}]?.every === 'day'`);
    await click(app, '.editor-root .db-new-arrow');
    await menuPick(app, 'Standup');
    await menuPick(app, '보기의 기본값으로 설정');
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.views[0].defaultTemplate === ${J(tpl)}`);
    await click(app, '.editor-root .db-new-main');
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).some((r) => r.title === 'Standup')`);
  } },

  { group: 'Database+', name: 'table groups: sorted Z→A, a sub-group inside each, a hidden group listed under the table', run: async (app) => {
    const [id] = await fresh(app, [{ title: 'Groups', db: () => taskDb(), rows: [{ title: 'r1', props: { kind: 'red', team: 'alpha' } }, { title: 'r2', props: { kind: 'red', team: 'beta' } }, { title: 'g1', props: { kind: 'green', team: 'alpha' } }] }]);
    await click(app, '.editor-root .db-tool[data-act="group"]');
    await waitFor(app, `Boolean(document.querySelector('.popover select[data-group-prop]'))`);
    await choose(app, '.popover select[data-group-prop]', 'kind');
    await waitFor(app, `Boolean(document.querySelector('.popover select[data-group-sort]'))`);
    await choose(app, '.popover select[data-group-sort]', 'desc');
    await choose(app, '.popover select[data-subgroup-prop]', 'team');
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-group:not(.db-subgroup)')].map((g) => g.dataset.group).join() === 'red,green'`);
    assert.equal(await E(app, `document.querySelectorAll('.editor-root .db-group[data-group="red"] .db-subgroup').length`), 2);
    await click(app, '.popover [data-pop="grp-vis"][data-key="green"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-hidden-groups [data-key="green"]')) && !document.querySelector('.editor-root .db-group:not(.db-subgroup)[data-group="green"]')`);
    await closePops(app);
    await click(app, '.editor-root .db-hidden-groups [data-key="green"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-group:not(.db-subgroup)[data-group="green"]'))`);
    // + New inside a sub-group gets both values.
    await click(app, '.editor-root .db-subgroup[data-group="red"][data-sub-group="beta"] [data-act="new-row"]');
    await waitFor(app, `${A}.app.ws.rows(${J(id)}).length === 4`);
    const row = (await rowsOf(app, id)).at(-1);
    assert.equal(row.props.kind, 'red');
    assert.equal(row.props.team, 'beta');
  } },

  { group: 'Database+', name: 'timeline: hide the table, zoom to quarter and year', run: async (app) => {
    const views = (db) => { const v = createView('timeline', db, { language: 'ko' }); v.dateProp = 'due'; return [v]; };
    const [id] = await fresh(app, [{ title: 'Road', db: () => taskDb({ views }), rows: [{ title: 'Q', props: { due: { start: day(0), end: day(40) } } }] }]);
    await click(app, '.editor-root [data-act="tl-table"]');
    await waitFor(app, `!document.querySelector('.editor-root .db-tl-list')`);
    await click(app, '.editor-root [data-act="tl-scale"][data-scale="quarter"]');
    await waitFor(app, `${A}.app.ws.page(${J(id)}).database.views[0].scale === 'quarter' && document.querySelectorAll('.editor-root .db-tl-day').length >= 6`);
    const w1 = await E(app, `document.querySelector('.editor-root .db-tl-bar').offsetWidth`);
    await click(app, '.editor-root [data-act="tl-scale"][data-scale="year"]');
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-tl-day')].some((d) => /^Q[1-4]$/.test(d.textContent))`);
    const w2 = await E(app, `document.querySelector('.editor-root .db-tl-bar').offsetWidth`);
    assert.ok(w2 < w1, `year bars are narrower (${w2} < ${w1})`);
    await click(app, '.editor-root [data-act="tl-table"]');
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-tl-list'))`);
  } },

  { group: 'Database+', name: 'rollup shows related pages as chips; a formula number as a ring; a relation to its own database, two-way', run: async (app) => {
    const db = () => {
      const d = taskDb();
      const rel = createProperty('relation', 'Links');
      rel.id = 'links';
      d.properties.links = rel;
      d.propertyOrder.push('links');
      const roll = createProperty('rollup', 'Linked', { relationProp: 'links', targetProp: 'title', fn: 'show_original' });
      roll.id = 'roll';
      d.properties.roll = roll;
      d.propertyOrder.push('roll');
      const f = createProperty('formula', 'Ten', { expression: 'prop("Score") * 10' });
      f.id = 'ten';
      f.display = 'ring';
      f.max = 100;
      d.properties.ten = f;
      d.propertyOrder.push('ten');
      return d;
    };
    const [id] = await fresh(app, [{ title: 'Self', db, rows: [{ title: 'one', props: { score: 4 } }, { title: 'two' }] }]);
    await E(app, `(() => { const ws = ${A}.app.ws; ws.change('t', () => { ws.touch(${J(id)}).database.properties.links.databaseId = ${J(id)}; }); return 1; })()`);
    await waitFor(app, `Boolean(document.querySelector('.editor-root .db-td[data-prop="ten"] .db-num-ring'))`);
    // Two-way on a relation to its own database: a paired property appears.
    await click(app, '.editor-root .db-th[data-prop="links"]');
    await waitFor(app, `Boolean(document.querySelector('.db-prop-popover input[data-prop-toggle="twoWay"]'))`);
    await click(app, '.db-prop-popover input[data-prop-toggle="twoWay"]');
    await waitFor(app, `Boolean(${A}.app.ws.page(${J(id)}).database.properties.links.relatedPropId)`);
    await closePops(app);
    const rows = await rowsOf(app, id);
    const [one, two] = [rows.find((r) => r.title === 'one').id, rows.find((r) => r.title === 'two').id];
    await click(app, `.editor-root .db-td[data-row="${one}"][data-prop="links"]`);
    await click(app, `.editor-root .db-td[data-row="${one}"][data-prop="links"]`);
    await waitFor(app, `Boolean(document.querySelector('.popover [data-rel="${two}"]'))`);
    await click(app, `.popover [data-rel="${two}"]`);
    await closePops(app);
    const back = await E(app, `(() => { const db = ${A}.app.ws.page(${J(id)}).database; return ${A}.app.ws.page(${J(two)}).props[db.properties.links.relatedPropId]; })()`);
    assert.deepEqual(back, [one]);
    await waitFor(app, `[...document.querySelectorAll('.editor-root .db-td[data-row="${one}"][data-prop="roll"] .db-rel')].map((c) => c.textContent).join() === 'two'`);
  } },

  { group: 'Database+', name: 'dark theme: the form and the automation editor use the dark colours', run: async (app) => {
    const views = (db) => [createView('form', db, { language: 'ko' }), createView('table', db, { language: 'ko' })];
    await fresh(app, [{ title: 'Dark', db: () => taskDb({ views }), rows: [] }]);
    const light = await E(app, `getComputedStyle(document.querySelector('.editor-root .db-form-card')).backgroundColor`);
    await E(app, `${A}.actions.updateSettings({ theme: 'dark' }); 1`);
    try {
      await waitFor(app, `getComputedStyle(document.querySelector('.editor-root .db-form-card')).backgroundColor !== ${J(light)}`);
      await click(app, '.editor-root [data-act="db-menu"]');
      await menuPick(app, '자동화');
      await waitFor(app, `Boolean(document.querySelector('.db-auto-popover'))`);
      const bg = await E(app, `getComputedStyle(document.querySelector('.db-auto-popover')).backgroundColor`);
      const [r, g, b] = bg.match(/\d+/g).map(Number);
      assert.ok(r + g + b < 3 * 128, `dark popover (${bg})`);
      await press(app, 'Escape');
    } finally { await E(app, `${A}.actions.updateSettings({ theme: 'light' }); 1`); }
  } },
];
