// Database engine and formula language (src/domain/database.js, formula.js): values, filters, sorts,
// groups, calculations, relations, rollups and formulas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Workspace, emptyWorkspaceData } from '../../src/domain/workspace.js';
import {
  aggregate, calculate, chartData, convertValues, createDatabase, createProperty, createView, defaultsFromFilter, formatNumber, getValue, groupRows,
  matchRule, option, orderedProps, parseValue, queryRows, removeProperty, rowSpan, setRelation, setValue, sortRows, valueForGroup, valueText, viewProps,
} from '../../src/domain/database.js';
import { evaluate, parseFormula, propNames, renameProp, runFormula, toText } from '../../src/domain/formula.js';
import { isoDate, addDays } from '../../src/domain/dates.js';

const day = (n) => isoDate(addDays(new Date(), n));

/** A workspace with one database of every common property type and four rows. */
function fixture() {
  const ws = new Workspace(emptyWorkspaceData());
  const props = {
    text: createProperty('text', 'Notes'),
    num: createProperty('number', 'Price', { format: 'comma' }),
    sel: createProperty('select', 'Kind'),
    multi: createProperty('multi_select', 'Tags'),
    status: createProperty('status', 'Status', { language: 'en' }),
    date: createProperty('date', 'Due'),
    check: createProperty('checkbox', 'Done'),
    person: createProperty('person', 'Owner'),
    url: createProperty('url', 'Link'),
  };
  props.sel.options = [option('A', 'red'), option('B', 'blue')];
  props.multi.options = [option('x', 'green'), option('y', 'gray')];
  const database = createDatabase({ language: 'en', properties: Object.values(props) });
  const db = ws.createPage({ title: 'DB', database });
  const [a, b] = props.sel.options;
  const [x, y] = props.multi.options;
  const [notStarted, inProgress, done] = props.status.options;
  const rows = [
    { title: 'Alpha', p: { [props.text.id]: 'hello <b>world</b>', [props.num.id]: 1200, [props.sel.id]: a.id, [props.multi.id]: [x.id, y.id], [props.status.id]: done.id, [props.date.id]: { start: day(0) }, [props.check.id]: true, [props.person.id]: [ws.me] } },
    { title: 'Beta', p: { [props.num.id]: 5, [props.sel.id]: b.id, [props.multi.id]: [y.id], [props.status.id]: inProgress.id, [props.date.id]: { start: day(10), end: day(12) } } },
    { title: 'Gamma', p: { [props.num.id]: 30, [props.sel.id]: a.id, [props.status.id]: notStarted.id, [props.date.id]: { start: day(-20) }, [props.url.id]: 'https://example.com' } },
    { title: '', p: {} },
  ].map(({ title, p }) => ws.createPage({ parent: { type: 'database', id: db.id }, title, props: p }));
  return { ws, db: ws.page(db.id), props, rows, opts: { a, b, x, y, notStarted, inProgress, done } };
}

const titles = (rows) => rows.map((r) => r.title);
const filtered = (f, rules, op = 'and') => queryRows(f.ws, f.db, { filter: { op, rules }, sorts: [] }).map((r) => r.title);

test('createDatabase has a title property, the given ones, and one view', () => {
  const db = createDatabase({ language: 'ko', viewType: 'board', properties: [createProperty('status', '상태', { language: 'ko' })] });
  assert.equal(db.properties.title.type, 'title');
  assert.equal(db.propertyOrder[0], 'title');
  assert.equal(db.views.length, 1);
  assert.equal(db.views[0].type, 'board');
  assert.equal(db.views[0].group.prop, db.propertyOrder[1]);
  assert.equal(db.properties[db.propertyOrder[1]].options.length, 3);
});

test('createView picks a date for calendars and a category for charts', () => {
  const f = fixture();
  assert.equal(createView('calendar', f.db).dateProp, f.props.date.id);
  assert.equal(createView('timeline', f.db).dateProp, f.props.date.id);
  assert.ok(['select', 'status', 'multi_select', 'checkbox', 'person'].includes(f.db.database.properties[createView('chart', f.db).chart.x].type));
  assert.equal(createView('table', f.db).openIn, null);
});

test('text filters: contains, is, starts/ends with, empty', () => {
  const f = fixture();
  assert.deepEqual(filtered(f, [{ prop: 'title', cond: 'contains', value: 'a' }]), ['Alpha', 'Beta', 'Gamma']);
  assert.deepEqual(filtered(f, [{ prop: 'title', cond: 'is', value: 'beta' }]), ['Beta']);
  assert.deepEqual(filtered(f, [{ prop: 'title', cond: 'starts_with', value: 'g' }]), ['Gamma']);
  assert.deepEqual(filtered(f, [{ prop: 'title', cond: 'ends_with', value: 'ta' }]), ['Beta']);
  assert.deepEqual(filtered(f, [{ prop: f.props.text.id, cond: 'contains', value: 'world' }]), ['Alpha']);
  assert.deepEqual(filtered(f, [{ prop: f.props.text.id, cond: 'is_empty' }]), ['Beta', 'Gamma', '']);
  assert.deepEqual(filtered(f, [{ prop: f.props.url.id, cond: 'is_not_empty' }]), ['Gamma']);
  // A rule without a value yet does not hide anything.
  assert.equal(filtered(f, [{ prop: 'title', cond: 'contains', value: '' }]).length, 4);
});

test('number filters', () => {
  const f = fixture();
  const n = f.props.num.id;
  assert.deepEqual(filtered(f, [{ prop: n, cond: 'gt', value: 10 }]), ['Alpha', 'Gamma']);
  assert.deepEqual(filtered(f, [{ prop: n, cond: 'lte', value: 30 }]), ['Beta', 'Gamma']);
  assert.deepEqual(filtered(f, [{ prop: n, cond: 'eq', value: '5' }]), ['Beta']);
  assert.deepEqual(filtered(f, [{ prop: n, cond: 'is_empty' }]), ['']);
});

test('select, multi-select, status, person and checkbox filters', () => {
  const f = fixture();
  assert.deepEqual(filtered(f, [{ prop: f.props.sel.id, cond: 'is', value: f.opts.a.id }]), ['Alpha', 'Gamma']);
  assert.deepEqual(filtered(f, [{ prop: f.props.sel.id, cond: 'is_not', value: f.opts.a.id }]), ['Beta', '']);
  assert.deepEqual(filtered(f, [{ prop: f.props.multi.id, cond: 'contains', value: f.opts.y.id }]), ['Alpha', 'Beta']);
  assert.deepEqual(filtered(f, [{ prop: f.props.multi.id, cond: 'not_contains', value: f.opts.x.id }]), ['Beta', 'Gamma', '']);
  assert.deepEqual(filtered(f, [{ prop: f.props.status.id, cond: 'is', value: f.opts.done.id }]), ['Alpha']);
  assert.deepEqual(filtered(f, [{ prop: f.props.person.id, cond: 'contains', value: f.ws.me }]), ['Alpha']);
  assert.deepEqual(filtered(f, [{ prop: f.props.check.id, cond: 'checked' }]), ['Alpha']);
  assert.deepEqual(filtered(f, [{ prop: f.props.check.id, cond: 'unchecked' }]), ['Beta', 'Gamma', '']);
});

test('date filters: relative days, before/after and within', () => {
  const f = fixture();
  const d = f.props.date.id;
  assert.deepEqual(filtered(f, [{ prop: d, cond: 'is', value: 'today' }]), ['Alpha']);
  assert.deepEqual(filtered(f, [{ prop: d, cond: 'before', value: 'today' }]), ['Gamma']);
  assert.deepEqual(filtered(f, [{ prop: d, cond: 'on_or_after', value: 'today' }]), ['Alpha', 'Beta']);
  assert.deepEqual(filtered(f, [{ prop: d, cond: 'within', value: 'next_month' }]), ['Alpha', 'Beta']);
  assert.deepEqual(filtered(f, [{ prop: d, cond: 'within', value: 'past_month' }]), ['Alpha', 'Gamma']);
  assert.deepEqual(filtered(f, [{ prop: d, cond: 'after', value: day(5) }]), ['Beta']);
  assert.deepEqual(filtered(f, [{ prop: 'title', cond: 'is_not_empty' }, { prop: d, cond: 'is_empty' }]), []);
});

test('AND / OR groups and nested groups', () => {
  const f = fixture();
  const n = f.props.num.id;
  assert.deepEqual(filtered(f, [{ prop: n, cond: 'gt', value: 100 }, { prop: 'title', cond: 'is', value: 'beta' }], 'or'), ['Alpha', 'Beta']);
  assert.deepEqual(filtered(f, [{ prop: n, cond: 'gt', value: 1 }, { op: 'or', rules: [{ prop: 'title', cond: 'is', value: 'beta' }, { prop: 'title', cond: 'is', value: 'gamma' }] }]), ['Beta', 'Gamma']);
  // Rules about a deleted property are ignored.
  assert.equal(matchRule(f.ws, f.rows[0], f.db, { prop: 'gone', cond: 'is', value: 'x' }), true);
});

test('search looks at every property', () => {
  const f = fixture();
  assert.deepEqual(titles(queryRows(f.ws, f.db, {}, { search: 'example.com' })), ['Gamma']);
  assert.deepEqual(titles(queryRows(f.ws, f.db, {}, { search: '1,200' })), ['Alpha']);
});

test('sorts: numbers, options by their order, text, empty values last in both directions', () => {
  const f = fixture();
  const sort = (sorts) => titles(sortRows(f.ws, f.db, f.ws.rows(f.db.id), sorts));
  assert.deepEqual(sort([{ prop: f.props.num.id, dir: 'asc' }]), ['Beta', 'Gamma', 'Alpha', '']);
  assert.deepEqual(sort([{ prop: f.props.num.id, dir: 'desc' }]), ['Alpha', 'Gamma', 'Beta', '']);
  assert.deepEqual(sort([{ prop: f.props.status.id, dir: 'asc' }]), ['Gamma', 'Beta', 'Alpha', '']);
  assert.deepEqual(sort([{ prop: 'title', dir: 'desc' }]), ['Gamma', 'Beta', 'Alpha', '']);
  assert.deepEqual(sort([{ prop: f.props.sel.id, dir: 'asc' }, { prop: f.props.num.id, dir: 'desc' }]), ['Alpha', 'Gamma', 'Beta', '']);
  assert.deepEqual(sort([{ prop: f.props.date.id, dir: 'asc' }]), ['Gamma', 'Alpha', 'Beta', '']);
});

test('groups: options in order, multi-select in each of its groups, a "none" group first', () => {
  const f = fixture();
  const rows = f.ws.rows(f.db.id);
  const bySel = groupRows(f.ws, f.db, { group: { prop: f.props.sel.id } }, rows, { language: 'en' });
  assert.deepEqual(bySel.map((g) => [g.key === '__none' ? 'none' : g.label || f.props.sel.options.find((o) => o.id === g.key).name, titles(g.rows)]), [['none', ['']], ['A', ['Alpha', 'Gamma']], ['B', ['Beta']]]);
  const byMulti = groupRows(f.ws, f.db, { group: { prop: f.props.multi.id } }, rows);
  assert.deepEqual(byMulti.map((g) => titles(g.rows)), [['Gamma', ''], ['Alpha'], ['Alpha', 'Beta']]);
  const byCheck = groupRows(f.ws, f.db, { group: { prop: f.props.check.id } }, rows);
  assert.deepEqual(byCheck.map((g) => g.key), ['__none', 'true', 'false']);
  const hidden = groupRows(f.ws, f.db, { group: { prop: f.props.sel.id, hideEmpty: true, order: [f.opts.b.id] } }, rows);
  assert.deepEqual(hidden.map((g) => g.key), ['__none', f.opts.b.id, f.opts.a.id]);
  const byMonth = groupRows(f.ws, f.db, { group: { prop: f.props.date.id, by: 'month' } }, rows, { language: 'en' });
  assert.ok(byMonth.every((g) => g.key === '__none' || /^\d{4}-\d{2}$/.test(g.key)));
});

test('valueForGroup and defaultsFromFilter give new rows the right values', () => {
  const f = fixture();
  assert.equal(valueForGroup(f.props.sel, f.opts.b.id), f.opts.b.id);
  assert.deepEqual(valueForGroup(f.props.multi, f.opts.x.id, [f.opts.y.id]), [f.opts.y.id, f.opts.x.id]);
  assert.equal(valueForGroup(f.props.check, 'true'), true);
  assert.equal(valueForGroup(f.props.sel, '__none'), null);
  assert.deepEqual(valueForGroup(f.props.multi, '__none'), []);
  const defaults = defaultsFromFilter(f.db, { filter: { op: 'and', rules: [{ prop: f.props.sel.id, cond: 'is', value: f.opts.a.id }, { prop: f.props.check.id, cond: 'checked' }] } });
  assert.deepEqual(defaults, { [f.props.sel.id]: f.opts.a.id, [f.props.check.id]: true });
  assert.deepEqual(defaultsFromFilter(f.db, { filter: { op: 'or', rules: [{ prop: f.props.sel.id, cond: 'is', value: f.opts.a.id }] } }), {});
});

test('calculations over a column', () => {
  const f = fixture();
  const rows = f.ws.rows(f.db.id);
  assert.equal(calculate(f.ws, f.props.num, rows, 'sum', 'en'), '1,235');
  assert.equal(calculate(f.ws, f.props.num, rows, 'count_values', 'en'), '3');
  assert.equal(calculate(f.ws, f.props.num, rows, 'count_empty', 'en'), '1');
  assert.equal(calculate(f.ws, f.props.num, rows, 'median', 'en'), '30');
  assert.equal(calculate(f.ws, f.props.num, rows, 'range', 'en'), '1,195');
  assert.equal(calculate(f.ws, f.props.check, rows, 'percent_checked', 'en'), '25%');
  assert.equal(calculate(f.ws, f.props.multi, rows, 'count_unique', 'en'), '2');
  assert.equal(calculate(f.ws, f.props.date, rows, 'date_range', 'en'), '30 days');
  assert.equal(calculate(f.ws, f.props.num, rows, 'none', 'en'), '');
  assert.equal(aggregate('average', [1, 2, null]), 1.5);
});

test('number formats', () => {
  assert.equal(formatNumber(1234.5, { format: 'comma' }), '1,234.5');
  assert.equal(formatNumber(0.256, { format: 'percent' }), '25.6%');
  assert.equal(formatNumber(1500, { format: 'won' }), '₩1,500');
  assert.equal(formatNumber(3, { format: 'dollar' }), '$3.00');
  assert.equal(formatNumber(2.345, { format: 'number', precision: 1 }), '2.3');
  assert.equal(formatNumber(null, {}), '');
});

test('parseValue and valueText round trip for each editable type', () => {
  const f = fixture();
  const row = f.rows[3];
  const check = (prop, text, expected = text) => {
    const { value } = parseValue(f.ws, prop, text, { language: 'en' });
    f.ws.change('t', () => { f.ws.touch(row.id); setValue(f.ws, row, prop, value); });
    assert.equal(valueText(f.ws, f.ws.page(row.id), prop, { language: 'en' }), expected, prop.type);
  };
  check(f.props.text, 'a < b');
  check(f.props.num, '1,234', '1,234');
  check(f.props.sel, 'B');
  check(f.props.multi, 'x, y');
  check(f.props.check, 'yes', '✓');
  check(f.props.url, 'https://a.b');
  // A new option is created for an unknown name.
  const before = f.props.sel.options.length;
  const { value, newOptions } = parseValue(f.ws, f.props.sel, 'New one');
  assert.equal(newOptions.length, 1);
  assert.equal(f.props.sel.options.length, before + 1);
  assert.equal(value, newOptions[0].id);
  const range = parseValue(f.ws, f.props.date, '2026-03-01 → 2026-03-04').value;
  assert.deepEqual(range, { start: '2026-03-01', end: '2026-03-04' });
  assert.equal(parseValue(f.ws, f.props.num, 'abc').value, null);
  assert.equal(parseValue(f.ws, f.props.num, '50%').value, 0.5);
});

test('computed properties: created/edited time and by, unique id', () => {
  const f = fixture();
  const created = createProperty('created_time', 'Created');
  const by = createProperty('created_by', 'By');
  assert.equal(typeof getValue(f.ws, f.rows[0], created), 'number');
  assert.deepEqual(getValue(f.ws, f.rows[0], by), [f.ws.me]);
  const ws = new Workspace(emptyWorkspaceData());
  const id = createProperty('unique_id', 'ID', { prefix: 'T' });
  const database = createDatabase({ properties: [id] });
  const db = ws.createPage({ database });
  const r1 = ws.createPage({ parent: { type: 'database', id: db.id } });
  const r2 = ws.createPage({ parent: { type: 'database', id: db.id } });
  const prop = ws.page(db.id).database.properties[id.id];
  assert.equal(valueText(ws, r1, prop), 'T-1');
  assert.equal(valueText(ws, r2, prop), 'T-2');
});

test('two-way relation with setRelation, and a rollup over it', () => {
  const ws = new Workspace(emptyWorkspaceData());
  const projects = ws.createPage({ title: 'Projects', database: createDatabase({ properties: [] }) });
  const tasks = ws.createPage({ title: 'Tasks', database: createDatabase({ properties: [createProperty('checkbox', 'Done'), createProperty('number', 'Hours')] }) });
  const rel = createProperty('relation', 'Tasks', { databaseId: tasks.id, twoWay: true });
  const back = createProperty('relation', 'Project', { databaseId: projects.id, twoWay: true, relatedPropId: rel.id });
  rel.relatedPropId = back.id;
  ws.change('setup', () => {
    const p = ws.touch(projects.id);
    p.database.properties[rel.id] = rel;
    p.database.propertyOrder.push(rel.id);
    const t = ws.touch(tasks.id);
    t.database.properties[back.id] = back;
    t.database.propertyOrder.push(back.id);
  });
  const done = orderedProps(ws.page(tasks.id)).find((p) => p.name === 'Done');
  const hours = orderedProps(ws.page(tasks.id)).find((p) => p.name === 'Hours');
  const p1 = ws.createPage({ parent: { type: 'database', id: projects.id }, title: 'P1' });
  const t1 = ws.createPage({ parent: { type: 'database', id: tasks.id }, title: 'T1', props: { [done.id]: true, [hours.id]: 3 } });
  const t2 = ws.createPage({ parent: { type: 'database', id: tasks.id }, title: 'T2', props: { [hours.id]: 5 } });
  ws.change('link', () => setRelation(ws, ws.touch(p1.id), rel, [t1.id, t2.id]));
  assert.deepEqual(ws.page(t1.id).props[back.id], [p1.id]);
  assert.deepEqual(ws.page(t2.id).props[back.id], [p1.id]);
  assert.equal(valueText(ws, ws.page(p1.id), rel), 'T1, T2');
  ws.change('unlink', () => setRelation(ws, ws.touch(p1.id), rel, [t1.id]));
  assert.deepEqual(ws.page(t2.id).props[back.id], []);
  ws.undo();
  assert.deepEqual(ws.page(t2.id).props[back.id], [p1.id]);
  const page = ws.page(projects.id);
  const pct = createProperty('rollup', 'Progress', { relationProp: rel.id, targetProp: done.id, fn: 'percent_checked' });
  const sum = createProperty('rollup', 'Hours', { relationProp: rel.id, targetProp: hours.id, fn: 'sum' });
  const count = createProperty('rollup', 'Count', { relationProp: rel.id, targetProp: 'title', fn: 'count_all' });
  const names = createProperty('rollup', 'Names', { relationProp: rel.id, targetProp: 'title', fn: 'show_original' });
  Object.assign(page.database.properties, { [pct.id]: pct, [sum.id]: sum, [count.id]: count, [names.id]: names });
  const row = ws.page(p1.id);
  assert.equal(getValue(ws, row, pct), '50%');
  assert.equal(getValue(ws, row, sum), 8);
  assert.equal(valueText(ws, row, sum), '8');
  assert.equal(getValue(ws, row, count), 2);
  assert.deepEqual(getValue(ws, row, names), ['T1', 'T2']);
  // Deleted related pages drop out of rollups.
  ws.deletePage(t2.id);
  assert.equal(getValue(ws, ws.page(p1.id), count), 1);
});

test('formula properties read other properties by name', () => {
  const f = fixture();
  const formula = createProperty('formula', 'Total', { expression: 'prop("Price") * 2 + if(prop("Done"), 1, 0)' });
  f.db.database.properties[formula.id] = formula;
  assert.equal(getValue(f.ws, f.rows[0], formula), 2401);
  assert.equal(getValue(f.ws, f.rows[1], formula), 10);
  const tags = createProperty('formula', 'T', { expression: 'prop("Tags").length() + " tags, kind " + prop("Kind")' });
  f.db.database.properties[tags.id] = tags;
  assert.equal(getValue(f.ws, f.rows[0], tags), '2 tags, kind A');
  const days = createProperty('formula', 'D', { expression: 'dateBetween(prop("Due"), today(), "days")' });
  f.db.database.properties[days.id] = days;
  assert.equal(getValue(f.ws, f.rows[1], days), 10);
  const bad = createProperty('formula', 'Bad', { expression: 'prop("Price" +' });
  f.db.database.properties[bad.id] = bad;
  assert.ok(getValue(f.ws, f.rows[0], bad).error);
  assert.equal(valueText(f.ws, f.rows[0], bad), '⚠');
  // Formulas filter and sort by their result.
  assert.deepEqual(filtered(f, [{ prop: formula.id, cond: 'gt', value: 50 }]), ['Alpha', 'Gamma']);
  assert.deepEqual(titles(sortRows(f.ws, f.db, f.ws.rows(f.db.id), [{ prop: formula.id, dir: 'desc' }])), ['Alpha', 'Gamma', 'Beta', '']);
});

test('formula language: operators, precedence, functions, lists, let, errors', () => {
  const run = (expression, prop = () => null) => runFormula(expression, { prop });
  assert.equal(run('1 + 2 * 3').value, 7);
  assert.equal(run('(1 + 2) * 3').value, 9);
  assert.equal(run('2 ^ 3 ^ 2').value, 512);
  assert.equal(run('-2 + 5 % 3').value, 0);
  assert.equal(run('10 / 0').value, null);
  assert.equal(run('"a" + 1').value, 'a1');
  assert.equal(run('1 == 1 and not false').value, true);
  assert.equal(run('3 > 2 ? "yes" : "no"').value, 'yes');
  assert.equal(run('ifs(false, 1, true, 2, 3)').value, 2);
  assert.equal(run('round(2.456, 2)').value, 2.46);
  assert.equal(run('max(1, [5, 3], 4)').value, 5);
  assert.equal(run('upper("abc").slice(1)').value, 'BC');
  assert.equal(run('replaceAll("a-b-c", "-", "+")').value, 'a+b+c');
  assert.equal(run('[3, 1, 2].sort().join(",")').value, '1,2,3');
  assert.equal(run('[1, 2, 3].map(current * 2).sum()').value, 12);
  assert.equal(run('[1, 2, 3, 4].filter(current % 2 == 0).length()').value, 2);
  assert.equal(run('let(x, 4, x * x)').value, 16);
  assert.equal(run('lets(a, 2, b, 3, a + b)').value, 5);
  assert.equal(run('formatDate(parseDate("2026-01-05"), "YYYY/MM/DD dddd")').value, '2026/01/05 Monday');
  assert.equal(run('dateBetween(parseDate("2026-03-01"), parseDate("2026-01-01"), "months")').value, 2);
  assert.equal(toText(run('dateAdd(parseDate("2026-01-31"), 1, "days")').value), '2026-02-01');
  assert.equal(run('empty("")').value, true);
  assert.equal(run('contains(prop("T"), "b")', () => ['a', 'b']).value, true);
  assert.equal(run('').value, null);
  assert.equal(run('"abc').error, 'formula.unclosedString');
  assert.equal(run('1 +').error, 'formula.incomplete');
  assert.equal(run('foo(1)').error, 'formula.unknownFunction');
  assert.equal(run('zzz + 1').error, 'formula.unknownName');
  assert.equal(run('1 # 2').error, 'formula.unexpected');
  assert.equal(run('round(1').error, 'formula.expected');
  assert.ok(parseFormula('prop("A") + prop("B")'));
  assert.equal(evaluate(parseFormula('id()'), { id: 'row1' }), 'row1');
});

test('renaming a property follows in formulas', () => {
  assert.deepEqual(propNames('prop("A") + prop(“B”)'), ['A', 'B']);
  assert.equal(renameProp('prop("Price") * prop("Qty")', 'Price', 'Cost'), 'prop("Cost") * prop("Qty")');
});

test('viewProps follows the view order and hidden list; removeProperty cleans every view', () => {
  const f = fixture();
  const view = { order: [f.props.num.id, 'title'], hidden: [f.props.text.id] };
  const ids = viewProps(f.db, view).map((p) => p.id);
  assert.equal(ids[0], f.props.num.id);
  assert.equal(ids[1], 'title');
  assert.ok(!ids.includes(f.props.text.id));
  const v = f.db.database.views[0];
  v.sorts = [{ prop: f.props.num.id, dir: 'asc' }];
  v.filter = { op: 'and', rules: [{ prop: f.props.num.id, cond: 'gt', value: 1 }, { op: 'or', rules: [{ prop: f.props.num.id, cond: 'lt', value: 9 }] }] };
  v.calc = { [f.props.num.id]: 'sum' };
  assert.equal(removeProperty(f.db, f.props.num.id), true);
  assert.equal(removeProperty(f.db, 'title'), false);
  assert.deepEqual(v.sorts, []);
  assert.equal(v.filter.rules.length, 1);
  assert.equal(v.filter.rules[0].rules.length, 0);
  assert.deepEqual(v.calc, {});
});

test('convertValues changes a property type keeping what it can', () => {
  const f = fixture();
  f.ws.change('convert', () => { const db = f.ws.touch(f.db.id); convertValues(f.ws, db, f.props.num, 'text', 'en'); });
  const prop = f.ws.page(f.db.id).database.properties[f.props.num.id];
  assert.equal(prop.type, 'text');
  assert.equal(valueText(f.ws, f.ws.page(f.rows[0].id), prop), '1,200');
  f.ws.change('convert', () => { const db = f.ws.touch(f.db.id); convertValues(f.ws, db, db.database.properties[f.props.sel.id], 'multi_select', 'en'); });
  const multi = f.ws.page(f.db.id).database.properties[f.props.sel.id];
  assert.equal(valueText(f.ws, f.ws.page(f.rows[1].id), multi), 'B');
});

test('rowSpan and chartData for calendar, timeline and chart views', () => {
  const f = fixture();
  assert.deepEqual(rowSpan(f.ws, f.rows[1], f.db, { dateProp: f.props.date.id }), { start: day(10), end: day(12) });
  assert.equal(rowSpan(f.ws, f.rows[3], f.db, { dateProp: f.props.date.id }), null);
  const data = chartData(f.ws, f.db, { chart: { x: f.props.sel.id, y: 'count' } }, f.ws.rows(f.db.id), 'en');
  assert.deepEqual(data.map((d) => [d.label, d.value]), [['None', 1], ['A', 2], ['B', 1]]);
  const sums = chartData(f.ws, f.db, { chart: { x: f.props.sel.id, y: 'sum', yProp: f.props.num.id, sort: 'value' } }, f.ws.rows(f.db.id), 'en');
  assert.deepEqual(sums.map((d) => d.value), [1230, 5, 0]);
});
