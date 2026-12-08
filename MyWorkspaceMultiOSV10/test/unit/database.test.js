import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { exampleWorkspace } from '../../src/domain/examples.js';
import { upgradeWorkspace } from '../../src/domain/store.js';
import { addPage, addSpace, copyPage } from '../../src/domain/wiki.js';
import { parseFormula, runFormula } from '../../src/domain/formula.js';
import {
  addProp, addRecord, addView, displayValue, duplicateRecord, ensureDatabase, moveToGroup, removeProp, removeRecord, removeView,
  updateProp, updateRecord, updateView, valueOf, viewGroups, viewRecords,
} from '../../src/domain/database.js';

const NOW = Date.parse('2026-12-08T09:00:00Z');

function setup() {
  const ws = upgradeWorkspace(exampleWorkspace('shop', NOW, 'en'));
  const space = addSpace(ws, { name: 'Data' }, 'u1');
  const page = addPage(ws, { spaceId: space.id, title: 'Tasks', kind: 'table' }, 'u1');
  return { ws, space, page };
}
const prop = (page, name) => page.db.props.find((item) => item.name === name);

describe('Formulas', () => {
  const read = (values) => (name) => { if (!(name in values)) throw new Error(`formula: no property "${name}"`); return values[name]; };
  test('arithmetic, text joining, comparison, logic and precedence', () => {
    assert.equal(runFormula('1 + 2 * 3', read({})).value, 7);
    assert.equal(runFormula('(1 + 2) * 3', read({})).value, 9);
    assert.equal(runFormula('2 ^ 3 ^ 2', read({})).value, 512, '^ is right-associative');
    assert.equal(runFormula('-prop("A") + 10', read({ A: 4 })).value, 6);
    assert.equal(runFormula('"Due " + prop("D")', read({ D: '2026-12-09' })).value, 'Due 2026-12-09');
    assert.equal(runFormula('prop("A") > 3 and not (prop("B") == "x")', read({ A: 5, B: 'y' })).value, true);
    assert.equal(runFormula('prop("A") / 0', read({ A: 5 })).value, '', 'division by zero is empty, not Infinity');
  });
  test('functions: if, text, numbers, dates, lists', () => {
    assert.equal(runFormula('if(prop("Done"), "✓", "…")', read({ Done: true })).value, '✓');
    assert.equal(runFormula('round(10 / 3, 2)', read({})).value, 3.33);
    assert.equal(runFormula('dateBetween("2026-12-10", "2026-12-01", "days")', read({})).value, 9);
    assert.equal(runFormula('dateAdd("2026-01-31", 1, "months")', read({})).value, '2026-03-03');
    assert.equal(runFormula('contains(prop("Tags"), "red")', read({ Tags: ['blue', 'red'] })).value, true);
    assert.equal(runFormula('sum(prop("N"), 1)', read({ N: [1, 2, 3] })).value, 7);
    assert.equal(runFormula('length("abc") + length(prop("L"))', read({ L: [1, 2] })).value, 5);
  });
  test('a formula that does not read gives an error message, never runs code', () => {
    assert.match(runFormula('1 +', read({})).error, /unexpected end/);
    assert.match(runFormula('alert(1)', read({})).error, /unknown function/);
    assert.match(runFormula('constructor', read({})).error, /unknown name/);
    assert.match(runFormula('prop("Nope")', read({})).error, /no property/);
    assert.throws(() => parseFormula('1 ; 2'), /formula: unexpected/);
  });
});

describe('Database pages', () => {
  test('a new table page starts with a title property and a table view; older columns and rows are carried over', () => {
    const { page } = setup();
    assert.equal(page.db.props[0].type, 'title');
    assert.equal(page.db.views[0].type, 'table');
    const old = { id: 'x', kind: 'table', columns: ['Who', 'City'], rows: [{ Who: 'Ada', City: 'Seoul' }] };
    ensureDatabase(old);
    assert.deepEqual(old.db.props.map((item) => [item.name, item.type]), [['Who', 'title'], ['City', 'text']]);
    assert.equal(old.db.records[0].values[old.db.props[1].id], 'Seoul');
    assert.equal(old.columns, undefined);
    const again = old.db.records[0];
    ensureDatabase(old);
    assert.equal(old.db.records[0], again, 'reading again keeps the same objects');
  });

  test('typed values: numbers, checkboxes, dates, select options made from names, people', () => {
    const { ws, page } = setup();
    addProp(ws, page.id, { name: 'Points', type: 'number' }, 'u1');
    addProp(ws, page.id, { name: 'Done', type: 'checkbox' }, 'u1');
    addProp(ws, page.id, { name: 'Due', type: 'date' }, 'u1');
    addProp(ws, page.id, { name: 'Tags', type: 'multi' }, 'u1');
    addProp(ws, page.id, { name: 'State', type: 'status' }, 'u1');
    addProp(ws, page.id, { name: 'Owner', type: 'person' }, 'u1');
    assert.throws(() => addProp(ws, page.id, { name: 'Points', type: 'text' }, 'u1'), /duplicate-key/);
    page.editors = ['u1'];
    assert.throws(() => addProp(ws, page.id, { name: 'X', type: 'text' }, 'u5'), /permission/, 'only its editors change a page with editors');
    const record = addRecord(ws, page.id, { Name: 'Write', Points: '5', Done: 'true', Due: '2026-12-10', Tags: 'red, blue', State: 'In progress', Owner: ['u2'] }, 'u1');
    assert.equal(valueOf(ws, page, record, prop(page, 'Points')), 5);
    assert.equal(valueOf(ws, page, record, prop(page, 'Done')), true);
    assert.equal(prop(page, 'Tags').options.length, 2, 'options are made from the names');
    assert.equal(displayValue(ws, page, record, prop(page, 'Tags'), true), 'red, blue');
    assert.equal(displayValue(ws, page, record, prop(page, 'State'), false), '진행 중');
    assert.equal(displayValue(ws, page, record, prop(page, 'Owner'), true), ws.users.find((u) => u.id === 'u2').name);
    updateRecord(ws, page.id, record.id, { values: { Due: 'not a date', Points: 'x' } }, 'u1');
    assert.equal(valueOf(ws, page, record, prop(page, 'Due')), '');
    assert.equal(valueOf(ws, page, record, prop(page, 'Points')), '');
  });

  test('formula properties read other properties by name and follow renames; a bad formula is refused', () => {
    const { ws, page } = setup();
    addProp(ws, page.id, { name: 'Price', type: 'number' }, 'u1');
    addProp(ws, page.id, { name: 'Count', type: 'number' }, 'u1');
    const total = addProp(ws, page.id, { name: 'Total', type: 'formula', formula: 'prop("Price") * prop("Count")' }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'Pens', Price: 3, Count: 4 }, 'u1');
    assert.equal(valueOf(ws, page, record, total), 12);
    updateProp(ws, page.id, prop(page, 'Price').id, { name: 'Unit price' }, 'u1');
    assert.equal(total.formula, 'prop("Unit price") * prop("Count")');
    assert.equal(valueOf(ws, page, record, total), 12);
    assert.throws(() => updateProp(ws, page.id, total.id, { formula: '1 +' }, 'u1'), /formula/);
    const loop = addProp(ws, page.id, { name: 'Loop', type: 'formula', formula: 'prop("Loop") + 1' }, 'u1');
    assert.doesNotThrow(() => valueOf(ws, page, record, loop), 'a formula reading itself does not loop forever');
  });

  test('changing a property type keeps what it can', () => {
    const { ws, page } = setup();
    const kind = addProp(ws, page.id, { name: 'Kind', type: 'text' }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'A', Kind: 'Bug' }, 'u1');
    updateProp(ws, page.id, kind.id, { type: 'select' }, 'u1');
    assert.equal(displayValue(ws, page, record, kind, true), 'Bug');
    updateProp(ws, page.id, kind.id, { type: 'text' }, 'u1');
    assert.equal(valueOf(ws, page, record, kind), 'Bug');
    assert.throws(() => updateProp(ws, page.id, page.db.props[0].id, { type: 'number' }, 'u1'), /permission/, 'the title stays a title');
    assert.throws(() => removeProp(ws, page.id, page.db.props[0].id, 'u1'), /permission/);
  });

  test('relations (two-way) and rollups across two databases', () => {
    const { ws, space, page: tasks } = setup();
    const projects = addPage(ws, { spaceId: space.id, title: 'Projects', kind: 'table' }, 'u1');
    addProp(ws, tasks.id, { name: 'Points', type: 'number' }, 'u1');
    addProp(ws, tasks.id, { name: 'Done', type: 'checkbox' }, 'u1');
    const rel = addProp(ws, projects.id, { name: 'Tasks', type: 'relation', relation: { pageId: tasks.id }, twoWay: true }, 'u1');
    const back = prop(tasks, 'Projects');
    assert.ok(back && back.type === 'relation', 'the other database gets the matching property');
    const a = addRecord(ws, tasks.id, { Name: 'A', Points: 3, Done: true }, 'u1');
    const b = addRecord(ws, tasks.id, { Name: 'B', Points: 5 }, 'u1');
    const shop = addRecord(ws, projects.id, { Name: 'Shop', Tasks: [a.id, b.id] }, 'u1');
    assert.deepEqual(valueOf(ws, tasks, a, back), [shop.id], 'the related record points back');
    const sum = addProp(ws, projects.id, { name: 'Points', type: 'rollup', rollup: { relation: rel.id, target: prop(tasks, 'Points').id, fn: 'sum' } }, 'u1');
    const done = addProp(ws, projects.id, { name: 'Done %', type: 'rollup', rollup: { relation: rel.id, target: prop(tasks, 'Done').id, fn: 'percentChecked' } }, 'u1');
    const names = addProp(ws, projects.id, { name: 'Names', type: 'rollup', rollup: { relation: rel.id, target: tasks.db.props[0].id, fn: 'show' } }, 'u1');
    assert.equal(valueOf(ws, projects, shop, sum), 8);
    assert.equal(valueOf(ws, projects, shop, done), 50);
    assert.equal(displayValue(ws, projects, shop, names, true), 'A, B');
    assert.equal(displayValue(ws, projects, shop, rel, true), 'A, B');
    updateRecord(ws, projects.id, shop.id, { values: { Tasks: [a.id] } }, 'u1');
    assert.deepEqual(valueOf(ws, tasks, b, back), [], 'unlinking clears the other side too');
    removeRecord(ws, tasks.id, a.id, 'u1');
    assert.deepEqual(valueOf(ws, projects, shop, rel), [], 'a deleted record leaves the relations');
  });

  test('views filter, sort, group and move cards between groups', () => {
    const { ws, page } = setup();
    addProp(ws, page.id, { name: 'Points', type: 'number' }, 'u1');
    const state = addProp(ws, page.id, { name: 'State', type: 'status' }, 'u1');
    addProp(ws, page.id, { name: 'Due', type: 'date' }, 'u1');
    const r1 = addRecord(ws, page.id, { Name: 'Alpha', Points: 5, State: 'Done', Due: '2026-12-01' }, 'u1');
    const r2 = addRecord(ws, page.id, { Name: 'Beta', Points: 2, State: 'In progress', Due: '2026-12-12' }, 'u1');
    const r3 = addRecord(ws, page.id, { Name: 'Gamma', Points: 8 }, 'u1');
    const table = page.db.views[0];
    updateView(ws, page.id, table.id, { sorts: [{ prop: prop(page, 'Points').id, dir: 'desc' }] }, 'u1');
    assert.deepEqual(viewRecords(ws, page, table, { now: NOW }).map((r) => r.id), [r3.id, r1.id, r2.id]);
    updateView(ws, page.id, table.id, { filters: [{ prop: prop(page, 'Points').id, op: 'gt', value: '3' }] }, 'u1');
    assert.deepEqual(viewRecords(ws, page, table, { now: NOW }).map((r) => r.id), [r3.id, r1.id]);
    updateView(ws, page.id, table.id, { filters: [{ prop: prop(page, 'Due').id, op: 'nextWeek' }], sorts: [] }, 'u1');
    assert.deepEqual(viewRecords(ws, page, table, { now: NOW }).map((r) => r.id), [r2.id]);
    assert.deepEqual(viewRecords(ws, page, { filters: [] }, { search: 'gam' }).map((r) => r.id), [r3.id]);

    const board = addView(ws, page.id, { name: 'Board', type: 'board' }, 'u1');
    assert.equal(board.groupBy, state.id, 'a board groups by the status property');
    const groups = viewGroups(ws, page, board, viewRecords(ws, page, board), true);
    assert.deepEqual(groups.map((g) => [g.name, g.records.length]), [['Not started', 0], ['In progress', 1], ['Done', 1], ['No value', 1]]);
    moveToGroup(ws, page.id, r3.id, board.id, '', state.options[0].id, 'u1');
    assert.equal(valueOf(ws, page, r3, state), state.options[0].id);
    const calendar = addView(ws, page.id, { name: 'Calendar', type: 'calendar' }, 'u1');
    assert.equal(calendar.dateProp, prop(page, 'Due').id);
    removeView(ws, page.id, calendar.id, 'u1');
    removeView(ws, page.id, board.id, 'u1');
    assert.throws(() => removeView(ws, page.id, table.id, 'u1'), /permission/, 'the last view stays');
  });

  test('records duplicate and copy with the page; computed properties show who and when', () => {
    const { ws, space, page } = setup();
    const created = addProp(ws, page.id, { name: 'Made', type: 'created' }, 'u1');
    const creator = addProp(ws, page.id, { name: 'By', type: 'creator' }, 'u1');
    const record = addRecord(ws, page.id, { Name: 'One' }, 'u1');
    assert.match(String(valueOf(ws, page, record, created)), /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(valueOf(ws, page, record, creator), ['u1']);
    const copy = duplicateRecord(ws, page.id, record.id, 'u1');
    assert.notEqual(copy.id, record.id);
    assert.equal(page.db.records.length, 2);
    const parent = addPage(ws, { spaceId: space.id, title: 'Top' }, 'u1');
    page.parentId = parent.id;
    const copied = copyPage(ws, parent.id, 'u1', { children: true });
    const tableCopy = ws.articles.find((item) => item.parentId === copied.id && item.kind === 'table');
    assert.equal(tableCopy.db.records.length, 2);
    assert.notEqual(tableCopy.db.records[0], page.db.records[0]);
  });
});

describe('Database page screen', () => {
  test('every view renders its records; readers get no editors; the dialogs draw', async () => {
    const { setLanguage } = await import('../../src/i18n.js');
    const { renderView } = await import('../../src/ui/pages.js');
    const { renderModal } = await import('../../src/ui/chrome.js');
    const { startDatabase } = await import('../../src/domain/database.js');
    setLanguage('en');
    const { ws, page } = setup();
    startDatabase(ws, page.id, true, 'u1');
    const [, status, tags, date] = page.db.props;
    const a = addRecord(ws, page.id, { Name: 'Plan the launch', Status: 'In progress', Tags: 'web, urgent', Date: '2026-12-10' }, 'u1');
    addRecord(ws, page.id, { Name: 'Write notes', Status: 'Done', Date: '2026-12-15' }, 'u1');
    addView(ws, page.id, { name: 'Gallery', type: 'gallery' }, 'u1');
    addView(ws, page.id, { name: 'List', type: 'list' }, 'u1');
    const timeline = addView(ws, page.id, { name: 'Timeline', type: 'timeline' }, 'u1');
    assert.equal(timeline.dateProp, date.id);
    const user = (id) => ws.users.find((item) => item.id === id);
    const screen = (viewId, who = 'u1', extra = {}) => renderView({ ws, project: ws.projects[0], user: user(who), ui: { view: 'knowledge', spaceId: page.spaceId, articleId: page.id, dbView: { [page.id]: viewId }, dbMonth: { [page.id]: '2026-12' }, screenFind: {}, ...extra }, settings: { language: 'en' }, now: NOW });
    for (const view of page.db.views) {
      const html = screen(view.id);
      assert.match(html, new RegExp(`data-db="${page.id}"`), view.type);
      assert.match(html, /Plan the launch/, `${view.type} shows the record`);
    }
    const table = screen(page.db.views[0].id);
    assert.match(table, /class="db-in title"/);
    assert.match(table, /data-action="db-add-prop"/);
    assert.match(screen(page.db.views.find((v) => v.type === 'board').id), /data-db-group="[^"]*"[\s\S]*draggable="true"/);
    assert.match(screen(page.db.views.find((v) => v.type === 'calendar').id), /class="db-event"/);
    page.editors = ['u1'];
    const reader = screen(page.db.views[0].id, 'u5');
    assert.doesNotMatch(reader, /class="db-in/, 'a reader sees values, not editors');
    assert.doesNotMatch(reader, /data-action="db-new-record"/);
    assert.match(screen(page.db.views[0].id, 'u1', { dbSearch: { [page.id]: 'notes' } }), /1 of 2 records/);
    // Panels and dialogs.
    assert.match(screen(page.db.views[0].id, 'u1', { dbPanel: { page: page.id, kind: 'filter' } }), /data-action="db-filter-add"/);
    const ctx = (modal) => ({ ws, project: ws.projects[0], user: user('u1'), ui: { modal }, settings: { language: 'en' }, now: NOW });
    assert.match(renderModal(ctx({ kind: 'db-record', pageId: page.id, recordId: a.id, canEdit: true })), /name="body"[\s\S]*|data-db-prop/);
    assert.match(renderModal(ctx({ kind: 'db-record', pageId: page.id, recordId: a.id, canEdit: true })), /value="Plan the launch"/);
    assert.match(renderModal(ctx({ kind: 'db-prop', pageId: page.id, propId: '', type: 'formula', canEdit: true })), /name="formula"/);
    assert.match(renderModal(ctx({ kind: 'db-prop', pageId: page.id, propId: status.id, canEdit: true })), /name="options"/);
    assert.match(renderModal(ctx({ kind: 'db-option', pageId: page.id, recordId: a.id, propId: tags.id, canEdit: true })), /name="color"/);
  });
});
