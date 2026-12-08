import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { addPage, addSpace } from '../../src/domain/wiki.js';
import { addProp, addRecord, duplicateRecord, ensureDatabase, recordTitle, startDatabase, submitForm, addView, updateRecord, updateView } from '../../src/domain/database.js';
import { addAutomation, removeAutomation, takeWebhooks, updateAutomation } from '../../src/domain/dbauto.js';

const NOW = Date.parse('2026-12-08T09:00:00Z');

function setup() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const space = ws.spaces.find((item) => item.scope === 'company') || addSpace(ws, { name: 'Data' }, 'u1');
  const page = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
  startDatabase(ws, page.id, true, 'u1');
  page.editors = ['u1'];
  return { ws, space, page };
}
const prop = (page, name) => page.db.props.find((item) => item.name === name);
const option = (page, name, label) => prop(page, name).options.find((item) => item.name === label);
const inboxFor = (ws, userId) => ws.inbox.filter((item) => item.userId === userId && item.kind === 'automation');

describe('Database automations', () => {
  test('a new record gets values set when it is added (tokens worked out)', () => {
    const { ws, page } = setup();
    const owner = addProp(ws, page.id, { name: 'Owner', type: 'person' }, 'u1');
    addAutomation(ws, page.id, {
      name: 'Start new tasks',
      trigger: { type: 'added' },
      actions: [
        { type: 'set', prop: prop(page, 'Status').id, value: 'In progress' },
        { type: 'set', prop: owner.id, value: '@me' },
        { type: 'set', prop: prop(page, 'Date').id, value: '@today' },
      ],
    }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'Write report' }, 'u1');
    assert.equal(record.values[prop(page, 'Status').id], option(page, 'Status', 'In progress').id);
    assert.deepEqual(record.values[owner.id], ['u1']);
    assert.match(record.values[prop(page, 'Date').id], /^\d{4}-\d{2}-\d{2}$/);
    const auto = page.db.automations[0];
    assert.equal(auto.runs, 1);
    assert.equal(auto.log[0].title, 'Write report');
  });

  test('a property trigger waits for its value, and conditions must hold too', () => {
    const { ws, page } = setup();
    const done = addProp(ws, page.id, { name: 'Done', type: 'checkbox' }, 'u1');
    addAutomation(ws, page.id, {
      trigger: { type: 'edited', prop: prop(page, 'Status').id, to: option(page, 'Status', 'Done').id },
      when: [{ prop: prop(page, 'Tags').id, op: 'has', value: '' }],
      actions: [{ type: 'set', prop: done.id, value: true }],
    }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'A' }, 'u1');
    updateRecord(ws, page.id, record.id, { values: { Status: 'In progress' } }, 'u1');
    assert.equal(record.values[done.id], undefined, 'not the awaited value');
    updateRecord(ws, page.id, record.id, { values: { Name: 'A2' } }, 'u1');
    assert.equal(record.values[done.id], undefined, 'another property changed');
    updateRecord(ws, page.id, record.id, { values: { Status: 'Done' } }, 'u1');
    assert.equal(record.values[done.id], true);
  });

  test('conditions use view filters: a record that fails them is left alone', () => {
    const { ws, page } = setup();
    const note = addProp(ws, page.id, { name: 'Note', type: 'text' }, 'u1');
    addAutomation(ws, page.id, {
      trigger: { type: 'added' },
      when: [{ prop: prop(page, 'Name').id, op: 'contains', value: 'bug' }],
      actions: [{ type: 'set', prop: note.id, value: 'Triage {title}' }],
    }, 'u1');
    const plain = addRecord(ws, page.id, { Name: 'Feature' }, 'u1');
    const bug = addRecord(ws, page.id, { Name: 'Login bug' }, 'u1');
    assert.equal(plain.values[note.id], undefined);
    assert.equal(bug.values[note.id], 'Triage Login bug');
  });

  test('an automation that is off, or removed, does nothing', () => {
    const { ws, page } = setup();
    const note = addProp(ws, page.id, { name: 'Note', type: 'text' }, 'u1');
    const auto = addAutomation(ws, page.id, { trigger: { type: 'added' }, actions: [{ type: 'set', prop: note.id, value: 'x' }] }, 'u1');
    updateAutomation(ws, page.id, auto.id, { on: false }, 'u1');
    assert.equal(addRecord(ws, page.id, { Name: 'One' }, 'u1').values[note.id], undefined);
    updateAutomation(ws, page.id, auto.id, { on: true }, 'u1');
    assert.equal(addRecord(ws, page.id, { Name: 'Two' }, 'u1').values[note.id], 'x');
    removeAutomation(ws, page.id, auto.id, 'u1');
    assert.equal(page.db.automations.length, 0);
    assert.equal(addRecord(ws, page.id, { Name: 'Three' }, 'u1').values[note.id], undefined);
  });

  test('notify sends inbox notices to named people, a person property and the creator', () => {
    const { ws, page } = setup();
    const owner = addProp(ws, page.id, { name: 'Owner', type: 'person' }, 'u1');
    addAutomation(ws, page.id, {
      trigger: { type: 'edited', prop: owner.id },
      actions: [{ type: 'notify', people: ['u3'], personProp: owner.id, creator: true, text: '{title} has a new owner' }],
    }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'Plan' }, 'u1');
    updateRecord(ws, page.id, record.id, { values: { [owner.id]: ['u2'] } }, 'u1');
    for (const userId of ['u1', 'u2', 'u3']) {
      const [notice] = inboxFor(ws, userId);
      assert.ok(notice, `${userId} heard of it`);
      assert.equal(notice.text, 'Plan has a new owner');
      assert.equal(notice.by, 'u1');
      assert.equal(notice.pageId, page.id);
    }
  });

  test('add makes a record in another database and links to it', () => {
    const { ws, space, page } = setup();
    const log = addPage(ws, { spaceId: space.id, title: 'Log', kind: 'table' }, 'u1');
    ensureDatabase(log);
    log.editors = ['u1'];
    const link = addProp(ws, page.id, { name: 'Entries', type: 'relation', relation: { pageId: log.id }, twoWay: true }, 'u1');
    addAutomation(ws, page.id, { trigger: { type: 'added' }, actions: [{ type: 'add', pageId: log.id, title: 'Started: {title}', link: link.id }] }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'Launch' }, 'u1');
    assert.equal(log.db.records.length, 1);
    assert.equal(recordTitle(log, log.db.records[0]), 'Started: Launch');
    assert.deepEqual(record.values[link.id], [log.db.records[0].id]);
    assert.equal(page.db.records.length, 1, 'the automation started no other automation');
  });

  test('edit changes the records this one links to', () => {
    const { ws, space, page } = setup();
    const goals = addPage(ws, { spaceId: space.id, title: 'Goals', kind: 'table' }, 'u1');
    startDatabase(ws, goals.id, true, 'u1');
    goals.editors = ['u1'];
    const goal = addRecord(ws, goals.id, { Name: 'Q1' }, 'u1');
    const link = addProp(ws, page.id, { name: 'Goal', type: 'relation', relation: { pageId: goals.id } }, 'u1');
    addAutomation(ws, page.id, {
      trigger: { type: 'edited', prop: prop(page, 'Status').id, to: 'Done' },
      actions: [{ type: 'edit', relation: link.id, prop: prop(goals, 'Status').id, value: 'In progress' }],
    }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'Task', [link.id]: [goal.id] }, 'u1');
    updateRecord(ws, page.id, record.id, { values: { Status: 'Done' } }, 'u1');
    assert.equal(goal.values[prop(goals, 'Status').id], option(goals, 'Status', 'In progress').id);
  });

  test('webhooks wait for the service with the record as JSON', () => {
    const { ws, page } = setup();
    takeWebhooks();
    addAutomation(ws, page.id, { trigger: { type: 'added' }, actions: [{ type: 'webhook', url: 'https://example.com/hook' }, { type: 'webhook', url: 'ftp://x' }] }, 'u1');
    addRecord(ws, page.id, { Name: 'Hooked' }, 'u1');
    const hooks = takeWebhooks();
    assert.equal(hooks.length, 1, 'only http(s) addresses are kept');
    assert.equal(hooks[0].url, 'https://example.com/hook');
    assert.equal(hooks[0].payload.title, 'Hooked');
    assert.equal(hooks[0].payload.values.Name, 'Hooked');
    assert.deepEqual(takeWebhooks(), [], 'taken once');
  });

  test('a duplicate counts as added; a reader sending an open form runs nothing', () => {
    const { ws, page } = setup();
    const note = addProp(ws, page.id, { name: 'Note', type: 'text' }, 'u1');
    addAutomation(ws, page.id, { trigger: { type: 'added' }, actions: [{ type: 'set', prop: note.id, value: 'auto' }] }, 'u1');
    const first = addRecord(ws, page.id, { Name: 'One' }, 'u1');
    first.values[note.id] = '';
    const copy = duplicateRecord(ws, page.id, first.id, 'u1');
    assert.equal(copy.values[note.id], 'auto');
    const form = addView(ws, page.id, { name: 'Ask', type: 'form' }, 'u1');
    updateView(ws, page.id, form.id, { form: { open: true } }, 'u1');
    const sent = submitForm(ws, page.id, form.id, { [prop(page, 'Name').id]: 'From a reader' }, 'u2');
    assert.equal(sent.values[note.id], undefined);
  });

  test('only editors may change automations, and broken references are dropped', () => {
    const { ws, page } = setup();
    assert.throws(() => addAutomation(ws, page.id, { trigger: { type: 'added' } }, 'u2'), /permission/);
    const auto = addAutomation(ws, page.id, { trigger: { type: 'nope', prop: 'missing' }, actions: [{ type: 'set', prop: 'missing' }, { type: 'explode' }] }, 'u1');
    assert.equal(auto.trigger.type, 'added');
    assert.equal(auto.trigger.prop, '');
    assert.equal(auto.actions.length, 1);
    assert.equal(auto.actions[0].prop, '');
    assert.match(auto.name, /Automation 1/);
    page.locked = { by: 'u1', at: '' };
    assert.throws(() => updateAutomation(ws, page.id, auto.id, { name: 'x' }, 'u1'), /page-locked/);
  });
});
