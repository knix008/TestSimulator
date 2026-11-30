// Database features beyond views (src/domain/dbactions.js and the newer parts of database.js /
// formula.js / dbchart.js / dbautomation.js): forms, sub-items, dependencies, buttons and automation
// actions, triggers and schedules, repeating templates, relation cleanup, formula 2.0 functions,
// search in page content, group sorting, chart series.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import { chartData, createDatabase, createForm, createProperty, createView, groupRows, option, queryRows, rowSpan } from '../../src/domain/database.js';
import {
  addDependency, addSubItem, dependencyEdges, dependencyProps, enableDependencies, enableSubItems, formHtml, importFormAnswers, isDue, lastScheduled, nestRows,
  pruneRelations, removeDependency, resolveActionValue, runActions, shiftDependents, submitForm, subItemProps, triggerFires, dueRepeats,
} from '../../src/domain/dbactions.js';
import { runFormula, toText } from '../../src/domain/formula.js';
import { createBlock } from '../../src/domain/blocks.js';
import { isoDate, addDays } from '../../src/domain/dates.js';
import { chartSvg } from '../../src/ui/dbchart.js';
import { tick } from '../../src/ui/dbautomation.js';

const day = (n) => isoDate(addDays(new Date(), n));

function fixture() {
  const ws = new Workspace(emptyWorkspaceData({ language: 'en' }));
  const status = createProperty('status', 'Status', { language: 'en' });
  const due = createProperty('date', 'Due');
  const points = createProperty('number', 'Points');
  const kind = createProperty('select', 'Kind');
  kind.options = [option('Bug', 'red'), option('Task', 'blue')];
  const done = createProperty('checkbox', 'Done');
  const db = ws.createPage({ title: 'Tasks', database: createDatabase({ language: 'en', properties: [status, due, points, kind, done] }) });
  const rows = ['A', 'B', 'C', 'D'].map((title, i) => ws.createPage({ parent: { type: 'database', id: db.id }, title, props: { [due.id]: { start: day(i * 3), end: day(i * 3 + 2) }, [points.id]: i + 1, [kind.id]: kind.options[i % 2].id } }));
  ws.undoStack = [];
  return { ws, db, rows, props: { status, due, points, kind, done } };
}

// ───────────────────────── forms

test('form view: createView makes a form with the editable properties (title required)', () => {
  const { db } = fixture();
  const view = createView('form', db, { language: 'en' });
  assert.equal(view.type, 'form');
  assert.equal(view.form.fields[0].prop, 'title');
  assert.equal(view.form.fields[0].required, true);
  assert.ok(view.form.fields.every((f) => db.database.properties[f.prop]));
  assert.deepEqual(createForm(null, 'ko').fields, []);
});

test('submitForm checks required answers and creates a row from typed and text answers', () => {
  const { ws, db, props } = fixture();
  const view = createView('form', db, { language: 'en' });
  ws.change('t', () => ws.touch(db.id).database.views.push(view));
  const before = ws.rows(db.id).length;
  const missing = submitForm(ws, db.id, view.id, { [props.points.id]: '3' });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missing, ['title']);
  const ok = submitForm(ws, db.id, view.id, { title: 'From form', [props.points.id]: '7', [props.kind.id]: 'Bug', [props.done.id]: true, [props.due.id]: '2026-12-01' });
  assert.equal(ok.ok, true);
  assert.equal(ws.rows(db.id).length, before + 1);
  const row = ws.page(ok.row.id);
  assert.equal(row.title, 'From form');
  assert.equal(row.props[props.points.id], 7);
  assert.equal(row.props[props.kind.id], props.kind.options[0].id);
  assert.equal(row.props[props.done.id], true);
  assert.equal(row.props[props.due.id].start, '2026-12-01');
  // One undo step takes the answer back.
  ws.undo();
  assert.equal(ws.rows(db.id).length, before);
  // A form object works too (linked views keep their own).
  assert.equal(submitForm(ws, db.id, view.form, { title: 'x' }).ok, true);
});

test('formHtml is a standalone page that posts to the local API and imports back', () => {
  const { ws, db, props } = fixture();
  const view = createView('form', db, { language: 'en' });
  view.form.title = 'Bug <report>';
  const html = formHtml(ws, db, view, { endpoint: 'http://127.0.0.1:17650', language: 'en' });
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes('Bug &lt;report&gt;'));
  assert.ok(html.includes('/v1/forms/'));
  assert.ok(html.includes(`name="f_${props.kind.id}"`));
  assert.ok(html.includes('<option value="Bug">Bug</option>'));
  assert.ok(!/<script>[^]*<\/script>[^]*<script>/.test(html.replace(/<\/script><\/body>/, '')), 'one script');
  const answer = JSON.stringify({ format: 'myconcept-form-answer', db: db.id, view: view.id, answers: { title: 'Imported', [props.kind.id]: 'Task' } });
  const before = ws.rows(db.id).length;
  assert.equal(importFormAnswers(ws, db.id, [answer, 'not json', JSON.stringify({ format: 'other' })], { form: view.form }), 1);
  const rows = ws.rows(db.id);
  assert.equal(rows.length, before + 1);
  assert.equal(rows.at(-1).props[props.kind.id], props.kind.options[1].id);
});

// ───────────────────────── sub-items

test('sub-items: a self relation pair, nested / flattened / hidden rows', () => {
  const { ws, db, rows } = fixture();
  const { parent, children } = enableSubItems(ws, db.id, 'en');
  assert.equal(parent.limit, 1);
  assert.equal(subItemProps(ws.page(db.id)).children.id, children.id);
  assert.equal(enableSubItems(ws, db.id, 'en').parent.id, parent.id, 'turning on twice keeps the pair');
  const kid = addSubItem(ws, db.id, rows[0].id, { title: 'A.1' });
  const grand = addSubItem(ws, db.id, kid.id, { title: 'A.1.a' });
  assert.deepEqual(ws.page(rows[0].id).props[children.id], [kid.id], 'two-way: the parent lists its sub-item');
  const page = ws.page(db.id);
  const all = ws.rows(db.id);
  const closed = nestRows(ws, page, all, 'nested', new Set());
  assert.equal(closed.length, 4);
  assert.equal(closed[0].hasChildren, true);
  const open = nestRows(ws, page, all, 'nested', new Set([rows[0].id, kid.id]));
  assert.deepEqual(open.slice(0, 3).map((e) => [e.row.title, e.depth]), [['A', 0], ['A.1', 1], ['A.1.a', 2]]);
  assert.equal(nestRows(ws, page, all, 'flattened').length, 6);
  assert.equal(nestRows(ws, page, all, 'hidden').length, 4);
  // A sub-item whose parent is filtered out shows at the top.
  assert.equal(nestRows(ws, page, all.filter((r) => r.id !== rows[0].id), 'nested').some((e) => e.row.id === kid.id && e.depth === 0), true);
  void grand;
});

// ───────────────────────── dependencies

test('dependencies: edges, adding and removing, dependents shift later', () => {
  const { ws, db, rows, props } = fixture();
  const dp = enableDependencies(ws, db.id, 'en');
  assert.ok(dependencyProps(ws.page(db.id)));
  const view = { dateProp: props.due.id };
  // B (days 3-5) blocks C (days 6-8): fine. Make A (0-2) block B, then move A late.
  assert.equal(addDependency(ws, db.id, rows[0].id, rows[1].id), true);
  assert.equal(addDependency(ws, db.id, rows[1].id, rows[2].id), true);
  assert.equal(addDependency(ws, db.id, rows[1].id, rows[1].id), false, 'not on itself');
  assert.deepEqual(dependencyEdges(ws, ws.page(db.id)).map((e) => [ws.page(e.from).title, ws.page(e.to).title]), [['A', 'B'], ['B', 'C']]);
  assert.deepEqual(ws.page(rows[0].id).props[dp.blocking.id], [rows[1].id], 'two-way: A lists what it blocks');
  ws.change('move A', () => {
    ws.touch(rows[0].id).props[props.due.id] = { start: day(4), end: day(6) };
    const moved = shiftDependents(ws, ws.page(db.id), view, rows[0].id);
    assert.deepEqual(moved.map((id) => ws.page(id).title), ['B', 'C']);
  });
  const b = rowSpan(ws, ws.page(rows[1].id), ws.page(db.id), view);
  const c = rowSpan(ws, ws.page(rows[2].id), ws.page(db.id), view);
  assert.equal(b.start, day(7));
  assert.equal(b.end, day(9), 'length kept');
  assert.equal(c.start, day(10));
  removeDependency(ws, db.id, rows[0].id, rows[1].id);
  assert.equal(dependencyEdges(ws, ws.page(db.id)).length, 1);
});

// ───────────────────────── actions and automations

test('actions: set values (special values), add pages, edit related pages, notify', () => {
  const { ws, db, rows, props } = fixture();
  const other = ws.createPage({ title: 'Log', database: createDatabase({ language: 'en' }) });
  const rel = createProperty('relation', 'Logs');
  ws.change('t', () => { const d = ws.touch(db.id); rel.databaseId = other.id; d.database.properties[rel.id] = rel; d.database.propertyOrder.push(rel.id); });
  const logA = ws.createPage({ parent: { type: 'database', id: other.id }, title: 'L1' });
  ws.change('t', () => { ws.touch(rows[0].id).props[rel.id] = [logA.id]; });
  const otherText = Object.values(ws.page(other.id).database.properties).find((p) => p.type === 'title');
  void otherText;
  const result = ws.change('db.op.button', () => runActions(ws, ws.page(db.id), ws.page(rows[0].id), [
    { type: 'set', prop: props.done.id, value: 'toggle' },
    { type: 'set', prop: props.points.id, value: { add: 10 } },
    { type: 'set', prop: props.due.id, value: 'today' },
    { type: 'set', prop: props.kind.id, value: props.kind.options[1].id },
    { type: 'add', dbId: other.id, title: 'Follow up {title}' },
    { type: 'editRelated', relationProp: rel.id, prop: 'title', value: 'renamed' },
    { type: 'notify', text: 'Done: {title}' },
    { type: 'open', which: 'created' },
  ]));
  const row = ws.page(rows[0].id);
  assert.equal(row.props[props.done.id], true);
  assert.equal(row.props[props.points.id], 11);
  assert.equal(row.props[props.due.id].start, day(0));
  assert.equal(row.props[props.kind.id], props.kind.options[1].id);
  assert.equal(ws.page(result.created[0]).title, 'Follow up A');
  assert.equal(ws.page(logA.id).title, 'renamed');
  assert.equal(ws.data.notifications[0].text, 'Done: A');
  assert.equal(ws.data.notifications[0].kind, 'automation');
  assert.equal(ws.data.notifications[0].read, false);
  assert.deepEqual(result.ui.map((a) => a.type), ['open']);
  // Undo takes back the whole button press (the inbox keeps its notification, as Notion's does).
  ws.undo();
  assert.equal(ws.page(rows[0].id).props[props.points.id], 1);
  assert.equal(ws.page(result.created[0]), null);
  assert.equal(resolveActionValue(ws, { type: 'person' }, 'me', null)[0], ws.me);
  assert.equal(resolveActionValue(ws, { type: 'date' }, '+7', null).start, day(7));
});

test('triggers: page added, property edited (any / to a value)', () => {
  const auto = (trigger) => ({ enabled: true, trigger });
  assert.equal(triggerFires(auto({ type: 'added' }), { before: null, after: {}, isNew: true }), true);
  assert.equal(triggerFires(auto({ type: 'added' }), { before: {}, after: {}, isNew: false }), false);
  const edited = auto({ type: 'edited', prop: 's', cond: 'to', value: 'done' });
  assert.equal(triggerFires(edited, { before: { s: 'todo' }, after: { s: 'done' }, isNew: false }), true);
  assert.equal(triggerFires(edited, { before: { s: 'todo' }, after: { s: 'doing' }, isNew: false }), false);
  assert.equal(triggerFires(edited, { before: { s: 'done' }, after: { s: 'done' }, isNew: false }), false);
  const multi = auto({ type: 'edited', prop: 'm', cond: 'to', value: 'x' });
  assert.equal(triggerFires(multi, { before: { m: ['y'] }, after: { m: ['y', 'x'] }, isNew: false }), true);
  assert.equal(triggerFires(auto({ type: 'edited', prop: 'title', cond: 'any' }), { before: { title: 'a' }, after: { title: 'b' }, isNew: false }), true);
  assert.equal(triggerFires({ enabled: false, trigger: { type: 'added' } }, { before: null, after: {}, isNew: true }), false);
});

test('schedules: last scheduled time, due once per period', () => {
  const now = new Date(2026, 10, 30, 10, 0); // Monday 30 Nov 2026, 10:00
  assert.equal(lastScheduled({ every: 'day', time: '09:00' }, now).getHours(), 9);
  assert.equal(lastScheduled({ every: 'day', time: '11:00' }, now).getDate(), 29);
  assert.equal(lastScheduled({ every: 'week', weekday: 3, time: '09:00' }, now).getDate(), 25);
  assert.equal(lastScheduled({ every: 'month', day: 5, time: '09:00' }, now).getDate(), 5);
  const created = new Date(2026, 10, 29).getTime();
  assert.equal(isDue({ every: 'day', time: '09:00', created }, null, now), true);
  assert.equal(isDue({ every: 'day', time: '09:00', created }, new Date(2026, 10, 30, 9, 1).getTime(), now), false);
  assert.equal(isDue({ every: 'day', time: '09:00', created: now.getTime() }, null, now), false, 'not for a time before it was set up');
});

test('the clock tick runs scheduled automations and repeating templates once', () => {
  const { ws, db } = fixture();
  const tpl = ws.createPage({ parent: { type: 'database', id: db.id }, title: 'Daily standup', isTemplate: true, blocks: [createBlock('text', 'notes')] });
  const created = new Date(2026, 10, 29).getTime();
  ws.change('t', () => {
    const d = ws.touch(db.id).database;
    d.automations = [{ id: 'a1', name: 'Weekly', enabled: true, trigger: { type: 'schedule', every: 'day', time: '08:00', created }, actions: [{ type: 'add', dbId: db.id, title: 'Report {date}' }, { type: 'notify', text: 'made a report' }, { type: 'set', prop: 'title', value: 'ignored' }] }];
    d.repeats = { [tpl.id]: { every: 'day', time: '09:00', created, lastRun: null } };
  });
  assert.deepEqual(dueRepeats(ws.page(db.id), new Date(2026, 10, 30, 10)), [tpl.id]);
  const before = ws.rows(db.id).length;
  const now = new Date(2026, 10, 30, 10, 0);
  assert.equal(tick(ws, now), 2);
  const rows = ws.rows(db.id);
  assert.equal(rows.length, before + 2);
  assert.ok(rows.some((r) => r.title.startsWith('Report ')));
  const copy = rows.find((r) => r.title === 'Daily standup');
  assert.ok(copy && !copy.isTemplate && copy.blocks.length === 1);
  assert.equal(ws.data.notifications[0].text, 'made a report');
  assert.equal(tick(ws, new Date(2026, 10, 30, 10, 5)), 0, 'not again in the same period');
});

test('relations drop pages that were deleted for good', () => {
  const { ws, db, rows } = fixture();
  const rel = createProperty('relation', 'Links');
  rel.databaseId = db.id;
  ws.change('t', () => { const d = ws.touch(db.id); d.database.properties[rel.id] = rel; d.database.propertyOrder.push(rel.id); ws.touch(rows[0].id).props[rel.id] = [rows[1].id, rows[2].id]; });
  ws.deletePage(rows[1].id);
  ws.destroyPage(rows[1].id);
  ws.change('clean', () => assert.equal(pruneRelations(ws), 1));
  assert.deepEqual(ws.page(rows[0].id).props[rel.id], [rows[2].id]);
});

// ───────────────────────── views and formulas

test('formula 2.0: dateRange, flat, findIndex, padStart, formatNumber', () => {
  const v = (expr) => runFormula(expr, { prop: () => null, id: 'x' }).value;
  assert.equal(v('[1, [2, [3]]].flat().length()'), 3);
  assert.equal(v('[5, 6, 7].findIndex(current == 7)'), 2);
  assert.equal(v('padStart("7", 3, "0")'), '007');
  assert.equal(v('padEnd("ab", 4, ".")'), 'ab..');
  assert.equal(v('formatNumber(1234.5, 2)'), '1,234.50');
  const range = v('dateRange(parseDate("2026-01-01"), parseDate("2026-01-05"))');
  assert.equal(range.range, true);
  assert.match(toText(range), /→/);
  assert.equal(isoDate(v('dateEnd(dateRange(parseDate("2026-01-01"), parseDate("2026-01-05")))')), '2026-01-05');
});

test('search finds text inside row pages; groups sort by name', () => {
  const { ws, db, rows, props } = fixture();
  ws.change('t', () => { ws.touch(rows[2].id).blocks = [createBlock('text', 'a hidden needle here')]; });
  assert.deepEqual(queryRows(ws, ws.page(db.id), { filter: null, sorts: [] }, { search: 'needle' }).map((r) => r.title), ['C']);
  const view = { group: { prop: props.kind.id, sort: 'desc' } };
  const groups = groupRows(ws, ws.page(db.id), view, ws.rows(db.id), { language: 'en' }).filter((g) => g.key !== '__none');
  assert.deepEqual(groups.map((g) => g.label), ['Task', 'Bug']);
});

test('chart series split bars; the SVG stacks, groups, draws areas and labels', () => {
  const { ws, db, props } = fixture();
  const view = createView('chart', ws.page(db.id), { language: 'en' });
  view.chart = { ...view.chart, kind: 'bar', x: props.kind.id, y: 'count', series: props.points.id };
  const data = chartData(ws, ws.page(db.id), view, ws.rows(db.id), 'en');
  assert.ok(data.seriesKeys.length >= 2);
  assert.equal(data[0].series.reduce((s, x) => s + x.value, 0), data[0].value);
  const stacked = chartSvg(data, { kind: 'bar', stacked: true, labels: true });
  assert.ok(stacked.includes('data-chart-series'));
  const grouped = chartSvg(data, { kind: 'bar', stacked: false, labels: false });
  assert.ok(!grouped.includes('class="value"'));
  assert.ok(chartSvg(data, { kind: 'area' }).includes('class="area"'));
  assert.ok(chartSvg(data, { kind: 'hbar', stacked: true }).includes('data-chart-series'));
  assert.ok(chartSvg(data.map((d) => ({ ...d })), { kind: 'donut', labels: true }).includes('%</text>'));
});
