import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { addPage, addSpace } from '../../src/domain/wiki.js';
import {
  addProp, addRecord, addView, dependencyClashes, disablePair, enableDependencies, enableSubItems, findView, formAdditionOnly, linkedView, nestRecords,
  parentOf, recordTitle, removeTemplate, saveTemplate, startDatabase, submitForm, updateRecord, updateTemplate, updateView,
} from '../../src/domain/database.js';
import { chartData, databaseCsv, importCsv, parseCsv, toCsv } from '../../src/domain/dbtools.js';
import { guardSave, viewFor } from '../../server/guard.mjs';
import { databaseView, embedDatabases } from '../../src/ui/database.js';

const NOW = Date.parse('2026-12-08T09:00:00Z');

function setup() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const space = ws.spaces.find((item) => item.scope === 'company') || addSpace(ws, { name: 'Data' }, 'u1');
  const page = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
  startDatabase(ws, page.id, true, 'u1');
  // Only u1 edits it (others only read).
  page.editors = ['u1'];
  return { ws, space, page };
}
const prop = (page, name) => page.db.props.find((item) => item.name === name);
const byTitle = (page, title) => page.db.records.find((record) => recordTitle(page, record) === title);

describe('Database templates', () => {
  test('a record kept as a template starts new records with its values, icon and body', () => {
    const { ws, page } = setup();
    const model = addRecord(ws, page.id, { Name: 'Weekly review', Status: 'In progress', Tags: 'team, weekly' }, 'u1');
    updateRecord(ws, page.id, model.id, { body: '## Agenda\n- Wins', icon: '📅' }, 'u1');
    const template = saveTemplate(ws, page.id, model.id, {}, 'u1');
    assert.equal(template.name, 'Weekly review');
    assert.equal(template.values[prop(page, 'Name').id], undefined, 'the title stays out');
    const made = addRecord(ws, page.id, { Name: 'Review 2' }, 'u1', { template: template.id });
    assert.equal(made.body, '## Agenda\n- Wins');
    assert.equal(made.icon, '📅');
    assert.equal(made.values[prop(page, 'Status').id], model.values[prop(page, 'Status').id]);
    assert.deepEqual(made.values[prop(page, 'Tags').id], model.values[prop(page, 'Tags').id]);
    made.values[prop(page, 'Tags').id].push('x');
    assert.equal(template.values[prop(page, 'Tags').id].length, 2, 'records get a copy');
  });

  test('templates are renamed, made the default, replaced and deleted', () => {
    const { ws, page } = setup();
    const a = addRecord(ws, page.id, { Name: 'A', Status: 'Done' }, 'u1');
    const template = saveTemplate(ws, page.id, a.id, { name: 'Done item' }, 'u1');
    updateTemplate(ws, page.id, template.id, { name: 'Finished', isDefault: true }, 'u1');
    assert.equal(page.db.defaultTemplate, template.id);
    assert.equal(template.name, 'Finished');
    const b = addRecord(ws, page.id, { Name: 'B', Status: 'Not started' }, 'u1');
    saveTemplate(ws, page.id, b.id, { templateId: template.id }, 'u1');
    assert.equal(page.db.templates.length, 1);
    assert.equal(page.db.templates[0].values[prop(page, 'Status').id], b.values[prop(page, 'Status').id]);
    assert.throws(() => updateTemplate(ws, page.id, template.id, { name: ' ' }, 'u1'), /name-required/);
    assert.throws(() => saveTemplate(ws, page.id, a.id, {}, 'u5'), /permission/);
    removeTemplate(ws, page.id, template.id, 'u1');
    assert.equal(page.db.templates.length, 0);
    assert.equal(page.db.defaultTemplate, '');
  });
});

describe('Database sub-items and dependencies', () => {
  test('sub-items nest under one parent each; setting either side keeps both matched', () => {
    const { ws, page } = setup();
    const pair = enableSubItems(ws, page.id, true, 'u1');
    assert.deepEqual(Object.keys(pair), ['parent', 'children']);
    const a = addRecord(ws, page.id, { Name: 'Launch' }, 'u1');
    const b = addRecord(ws, page.id, { Name: 'Design' }, 'u1');
    const c = addRecord(ws, page.id, { Name: 'Build' }, 'u1');
    const d = addRecord(ws, page.id, { Name: 'Other' }, 'u1');
    updateRecord(ws, page.id, a.id, { values: { [pair.children]: [b.id, c.id] } }, 'u1');
    assert.equal(parentOf(page, b), a.id);
    assert.equal(parentOf(page, c), a.id);
    // Moving Build under Other: Launch lets go of it.
    updateRecord(ws, page.id, c.id, { values: { [pair.parent]: [d.id] } }, 'u1');
    assert.deepEqual(a.values[pair.children], [b.id]);
    assert.deepEqual(d.values[pair.children], [c.id]);
    // From the other side too: Design moves under Other through Other's sub-items.
    updateRecord(ws, page.id, d.id, { values: { [pair.children]: [c.id, b.id] } }, 'u1');
    assert.equal(parentOf(page, b), d.id);
    assert.deepEqual(a.values[pair.children], []);
    const lines = nestRecords(page, page.db.records);
    assert.deepEqual(lines.map((line) => `${recordTitle(page, line.record)}:${line.depth}`), ['Launch:0', 'Other:0', 'Design:1', 'Build:1']);
    assert.equal(nestRecords(page, page.db.records, new Set([d.id])).length, 2, 'a folded parent hides its sub-items');
    // A sub-item whose parent is filtered out stands at the top.
    assert.deepEqual(nestRecords(page, [b, c]).map((line) => line.depth), [0, 0]);
  });

  test('a loop of parents still shows every record', () => {
    const { ws, page } = setup();
    const pair = enableSubItems(ws, page.id, false, 'u1');
    assert.ok(page.db.props.some((item) => item.name === '상위 항목'));
    const a = addRecord(ws, page.id, { 이름: 'A' }, 'u1');
    const b = addRecord(ws, page.id, { 이름: 'B', [pair.parent]: [a.id] }, 'u1');
    updateRecord(ws, page.id, a.id, { values: { [pair.parent]: [b.id] } }, 'u1');
    assert.equal(nestRecords(page, page.db.records).length, 2);
  });

  test('dependencies mark records that start before what they wait on ends; turning off removes the pair', () => {
    const { ws, page } = setup();
    const deps = enableDependencies(ws, page.id, true, 'u1');
    const end = addProp(ws, page.id, { name: 'End', type: 'date' }, 'u1');
    const view = addView(ws, page.id, { type: 'timeline', name: 'Plan' }, 'u1');
    updateView(ws, page.id, view.id, { endProp: end.id }, 'u1');
    const design = addRecord(ws, page.id, { Name: 'Design', Date: '2026-12-01', End: '2026-12-10' }, 'u1');
    const build = addRecord(ws, page.id, { Name: 'Build', Date: '2026-12-08', [deps.blockedBy]: [design.id] }, 'u1');
    const test2 = addRecord(ws, page.id, { Name: 'Test', Date: '2026-12-20', [deps.blockedBy]: [design.id] }, 'u1');
    assert.deepEqual(design.values[deps.blocking].sort(), [build.id, test2.id].sort());
    const clashes = dependencyClashes(ws, page, findView(ws, page, view.id));
    assert.deepEqual([...clashes.keys()], [build.id]);
    disablePair(ws, page.id, 'deps', 'u1');
    assert.equal(page.db.deps, null);
    assert.ok(!page.db.props.some((item) => item.name === 'Blocked by'));
  });
});

describe('Database CSV', () => {
  test('quotes, commas, line breaks and a BOM read and write back the same', () => {
    const rows = [['Name', 'Note'], ['A, b', 'say "hi"'], ['Two\nlines', ' x ']];
    const text = toCsv(rows);
    assert.deepEqual(parseCsv(`﻿${text}`), rows);
    assert.deepEqual(parseCsv('a,b\r\n\r\nc,d\n'), [['a', 'b'], ['c', 'd']]);
  });

  test('export: the view shown properties and records, numbers and checkboxes plain', () => {
    const { ws, page } = setup();
    addRecord(ws, page.id, { Name: 'One', Status: 'Done', Tags: 'a, b', Date: '2026-12-01' }, 'u1');
    addRecord(ws, page.id, { Name: 'Two' }, 'u1');
    const view = page.db.views[0];
    updateView(ws, page.id, view.id, { hidden: [prop(page, 'Tags').id] }, 'u1');
    assert.equal(databaseCsv(ws, page, view, true), 'Name,Status,Date\r\nOne,Done,2026-12-01\r\nTwo,,');
    assert.match(databaseCsv(ws, page, null, true), /^Name,Status,Tags,Date\r\nOne,Done,"a, b",2026-12-01/);
  });

  test('import: columns match properties by name, new columns become text, values take their types', () => {
    const { ws, page } = setup();
    const csv = 'name,Status,Tags,Date,Owner email,Notes\r\n"Plan, then ship",In progress,"x, y",2026/12/3,,first\nSecond,Blocked,,,,';
    const result = importCsv(ws, page.id, csv, 'u1');
    assert.deepEqual(result, { added: 2, made: ['Owner email', 'Notes'] });
    const first = byTitle(page, 'Plan, then ship');
    assert.equal(first.values[prop(page, 'Date').id], '2026-12-03');
    assert.equal(first.values[prop(page, 'Tags').id].length, 2);
    assert.ok(prop(page, 'Status').options.some((option) => option.name === 'Blocked'), 'an unknown choice becomes an option');
    assert.throws(() => importCsv(ws, page.id, 'only a header', 'u1'), /csv-empty/);
    assert.throws(() => importCsv(ws, page.id, csv, 'u5'), /permission/);
  });
});

describe('Database charts', () => {
  test('count by a choice keeps every option in order; sums and averages read a number', () => {
    const { ws, page } = setup();
    importCsv(ws, page.id, 'Name,Status,Points\r\nA,Done,3\r\nB,Done,5\r\nC,In progress,2\r\nD,,', 'u1');
    const points = prop(page, 'Points');
    points.type = 'number';
    for (const record of page.db.records) record.values[points.id] = record.values[points.id] === '' ? '' : Number(record.values[points.id]);
    const view = addView(ws, page.id, { type: 'chart', name: 'Chart' }, 'u1');
    updateView(ws, page.id, view.id, { chart: { x: prop(page, 'Status').id } }, 'u1');
    let data = chartData(ws, page, view, page.db.records, true);
    assert.deepEqual(data.groups.map((group) => [group.label, group.value]), [['Not started', 0], ['In progress', 1], ['Done', 2], ['No value', 1]]);
    updateView(ws, page.id, view.id, { chart: { ...view.chart, measure: 'sum', y: points.id, sort: 'value' } }, 'u1');
    data = chartData(ws, page, view, page.db.records, true);
    assert.deepEqual(data.groups.slice(0, 2).map((group) => [group.label, group.value]), [['Done', 8], ['In progress', 2]]);
    updateView(ws, page.id, view.id, { chart: { ...view.chart, measure: 'average' } }, 'u1');
    assert.equal(chartData(ws, page, view, page.db.records, true).groups[0].value, 4);
  });

  test('dates group by month, in order', () => {
    const { ws, page } = setup();
    for (const [name, date] of [['a', '2026-11-03'], ['b', '2026-10-30'], ['c', '2026-11-20']]) addRecord(ws, page.id, { Name: name, Date: date }, 'u1');
    const view = addView(ws, page.id, { type: 'chart', name: 'By month' }, 'u1');
    updateView(ws, page.id, view.id, { chart: { x: prop(page, 'Date').id, kind: 'line' } }, 'u1');
    assert.deepEqual(chartData(ws, page, view, page.db.records, true).groups.map((group) => `${group.label}=${group.value}`), ['2026-10=1', '2026-11=2']);
  });
});

describe('Database forms', () => {
  test('editors send any form; readers only an open one, and only its questions', () => {
    const { ws, page } = setup();
    const view = addView(ws, page.id, { type: 'form', name: 'Requests' }, 'u1');
    updateView(ws, page.id, view.id, { hidden: [prop(page, 'Date').id] }, 'u1');
    assert.throws(() => submitForm(ws, page.id, view.id, { [prop(page, 'Name').id]: 'From a reader' }, 'u5'), /permission/);
    updateView(ws, page.id, view.id, { form: { open: true, intro: 'Ask us' } }, 'u1');
    const made = submitForm(ws, page.id, view.id, { [prop(page, 'Name').id]: 'From a reader', [prop(page, 'Date').id]: '2026-01-01' }, 'u5');
    assert.equal(recordTitle(page, made), 'From a reader');
    assert.equal(made.values[prop(page, 'Date').id], undefined, 'a hidden question is not asked');
    assert.equal(made.createdBy, 'u5');
    assert.throws(() => submitForm(ws, page.id, view.id, {}, 'u5'), /name-required/);
    assert.throws(() => submitForm(ws, page.id, page.db.views[0].id, { Name: 'x' }, 'u1'), /not-found/);
  });

  test('the data service lets a reader save a form record, and nothing more', () => {
    const { ws, page } = setup();
    page.editors = ['u1'];
    const view = addView(ws, page.id, { type: 'form', name: 'Requests' }, 'u1');
    updateView(ws, page.id, view.id, { form: { open: true } }, 'u1');
    const titleId = prop(page, 'Name').id;
    let w = viewFor(ws, 'u5');
    submitForm(w, page.id, view.id, { [titleId]: 'Please add dark mode' }, 'u5');
    assert.doesNotThrow(() => guardSave(ws, w, 'u5'));
    w = viewFor(ws, 'u5');
    const mine = w.articles.find((item) => item.id === page.id);
    submitForm(w, page.id, view.id, { [titleId]: 'Another' }, 'u5');
    mine.db.records.at(-1).body = 'sneaky';
    assert.throws(() => guardSave(ws, w, 'u5'), /permission/);
    w = viewFor(ws, 'u5');
    w.articles.find((item) => item.id === page.id).db.views[0].name = 'Renamed';
    assert.throws(() => guardSave(ws, w, 'u5'), /permission/);
    assert.equal(formAdditionOnly(page, page, 'u5'), false, 'no new record is no form sending');
  });
});

describe('Linked database views', () => {
  test('a page keeps its own filters for a database it shows; the database keeps its own', () => {
    const { ws, space, page } = setup();
    addRecord(ws, page.id, { Name: 'Open', Status: 'In progress' }, 'u1');
    addRecord(ws, page.id, { Name: 'Closed', Status: 'Done' }, 'u1');
    const host = addPage(ws, { spaceId: space.id, title: 'Team home', body: `Our work\n\n[[database:${page.id}#lv1]]` }, 'u2');
    const before = linkedView(ws, page, 'lv1');
    assert.equal(before.type, 'table');
    assert.equal(before.linked, true);
    const status = prop(page, 'Status');
    const done = status.options.find((option) => option.name === 'Done').id;
    updateView(ws, page.id, 'lv1', { filters: [{ prop: status.id, op: 'isNot', value: done }], type: 'list' }, 'u2');
    assert.equal(host.linkedViews.length, 1);
    assert.equal(page.db.views[0].filters.length, 0, "the database's own view is untouched");
    const ctx = { ws, user: { id: 'u2' }, ui: {}, now: NOW };
    const html = embedDatabases(ctx, `<p>[[database:${page.id}#lv1]]</p>`, host);
    assert.match(html, /db-body-list/);
    assert.match(html, />Open</);
    assert.doesNotMatch(html, />Closed</);
    assert.match(html, /이 페이지만의 보기/);
    // Only someone who may edit the page that shows it changes it.
    host.editors = ['u2'];
    assert.throws(() => updateView(ws, page.id, 'lv1', { type: 'table' }, 'u3'), /permission/);
    assert.throws(() => updateView(ws, page.id, 'nowhere', { type: 'table' }, 'u1'), /not-found/);
  });

  test('chart and form views render', () => {
    const { ws, page } = setup();
    addRecord(ws, page.id, { Name: 'One', Status: 'Done' }, 'u1');
    const ctx = { ws, user: { id: 'u1' }, ui: {}, now: NOW };
    for (const kind of ['column', 'bar', 'line', 'pie', 'donut']) {
      const view = addView(ws, page.id, { type: 'chart', name: kind }, 'u1');
      updateView(ws, page.id, view.id, { chart: { kind, x: prop(page, 'Status').id } }, 'u1');
      const html = databaseView(ctx, page, true, { view });
      assert.match(html, /<svg[^>]*role="img"/, kind);
    }
    const form = addView(ws, page.id, { type: 'form', name: 'Ask' }, 'u1');
    assert.match(databaseView(ctx, page, true, { view: form }), /data-action="db-form-submit"/);
    assert.match(databaseView({ ...ctx, user: { id: 'u5' } }, page, false, { view: form }), /이 양식은 닫혀 있습니다/);
  });
});
