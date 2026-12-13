// Bases (domain/bases.js): .base files read and written, rows found, sorted and grouped, cell values
// typed back into properties; the footnotes of a note (the footnotes pane).
import assert from 'node:assert/strict';
import test from 'node:test';
import { baseRows, columnValue, coverOf, formulaError, parseBase, parseCellValue, stringifyBase, summaryText, valueText } from '../../src/domain/bases.js';
import { evalFormula, parseFormula, summarize } from '../../src/domain/formula.js';
import { parseNote } from '../../src/domain/metadata.js';
import { footnotesOf } from '../../src/notes/panes.js';

const note = (path, text) => ({ path, text, meta: parseNote(text), mtime: 1, ctime: 1, size: text.length });
const files = [
  note('Recipes/Stew.md', '---\ntags: [cooking]\ntime: 30\nstatus: done\n---\n# Stew\n![[stew.png]]\n'),
  note('Recipes/Omelette.md', '---\ntags: [cooking]\ntime: 10\nstatus: todo\n---\n# Omelette\n'),
  note('Recipes/Pasta.md', '---\ntags: [cooking, western]\ntime: 25\n---\n# Pasta\n'),
  note('Diary.md', '# Diary\n'),
];

test('a .base file: read with defaults, written back the same', () => {
  const base = parseBase('filter: "tag:#cooking"\nviews:\n  - name: "T"\n    type: "cards"\n    columns: ["file.name", "time"]\n    sort: "-time"\n    group: "status"\n    widths:\n      "time": 90\n');
  assert.equal(base.filter, 'tag:#cooking');
  assert.deepEqual(base.views[0], { name: 'T', type: 'cards', filter: '', columns: ['file.name', 'time'], sort: '-time', group: 'status', limit: 0, widths: { time: 90 }, summaries: {} });
  assert.deepEqual(parseBase(stringifyBase(base)), base);
  const empty = parseBase('');
  assert.equal(empty.views.length, 1);
  assert.equal(empty.views[0].type, 'table');
  assert.equal(parseBase('views:\n  - type: "nonsense"\n').views[0].type, 'table');
});

test('rows: filtered with the search syntax, sorted, limited and grouped', () => {
  const base = parseBase('filter: "tag:#cooking"\nviews:\n  - name: "A"\n    columns: ["file.name", "time"]\n    sort: "time"\n');
  let r = baseRows(base, base.views[0], files);
  assert.equal(r.total, 3);
  assert.deepEqual(r.groups[0].rows.map((x) => x.path), ['Recipes/Omelette.md', 'Recipes/Pasta.md', 'Recipes/Stew.md']);
  r = baseRows(base, { ...base.views[0], sort: '-time', limit: 2 }, files);
  assert.deepEqual(r.groups[0].rows.map((x) => x.path), ['Recipes/Stew.md', 'Recipes/Pasta.md']);
  assert.equal(r.total, 3);
  r = baseRows(base, { ...base.views[0], group: 'status' }, files);
  assert.deepEqual(r.groups.map((g) => [g.key, g.rows.length]), [['done', 1], ['todo', 1], ['', 1]]);
  r = baseRows(base, { ...base.views[0], filter: 'tag:#western' }, files);
  assert.deepEqual(r.groups[0].rows.map((x) => x.path), ['Recipes/Pasta.md']);
  assert.equal(baseRows(parseBase(''), parseBase('').views[0], files).total, 4, 'no filter: every note');
  assert.equal(baseRows(base, base.views[0], files, 'Omelette').total, 1);
});

test('columns and cell values', () => {
  const stew = files[0];
  assert.equal(columnValue(stew, 'file.name'), 'Stew');
  assert.equal(columnValue(stew, 'file.folder'), 'Recipes');
  assert.deepEqual(columnValue(stew, 'file.tags'), ['cooking']);
  assert.equal(columnValue(stew, 'time'), 30);
  assert.equal(columnValue(stew, 'missing'), null);
  assert.equal(valueText(['a', 'b']), 'a, b');
  assert.equal(valueText(true), '✓');
  assert.equal(parseCellValue('42', 30), 42);
  assert.deepEqual(parseCellValue('a, b', ['x']), ['a', 'b']);
  assert.equal(parseCellValue('yes', false), true);
  assert.equal(parseCellValue('  ', 'x'), null);
  assert.equal(parseCellValue('hello', null), 'hello');
  assert.equal(coverOf(stew, (p) => `pics/${p}`), 'pics/stew.png');
  assert.equal(coverOf(files[1], (p) => p), null);
});

test('formulas: a column worked out from the properties, saved with the base, sorted by', () => {
  const base = parseBase('filter: "tag:#cooking"\nformulas:\n  hours: "round(time / 60, 2)"\n  long: "if(formula.hours >= 0.5, \\"long\\", \\"short\\")"\n  loop: "formula.loop + 1"\nviews:\n  - name: "A"\n    columns: ["file.name", "formula.hours", "formula.long"]\n    sort: "-formula.hours"\n    summaries:\n      time: "sum"\n      "formula.hours": "max"\n      status: "nonsense"\n');
  assert.deepEqual(Object.keys(base.formulas), ['hours', 'long', 'loop']);
  assert.deepEqual(base.views[0].summaries, { time: 'sum', 'formula.hours': 'max' });
  assert.deepEqual(parseBase(stringifyBase(base)), base);
  const stew = files[0];
  assert.equal(columnValue(stew, 'formula.hours', base.formulas), 0.5);
  assert.equal(columnValue(stew, 'formula.long', base.formulas), 'long');
  assert.equal(columnValue(files[1], 'formula.long', base.formulas), 'short');
  assert.equal(columnValue(stew, 'formula.loop', base.formulas), null, 'a formula that uses itself gives nothing');
  assert.equal(columnValue(stew, 'formula.none', base.formulas), null);
  const r = baseRows(base, base.views[0], files);
  assert.deepEqual(r.groups[0].rows.map((x) => x.path), ['Recipes/Stew.md', 'Recipes/Pasta.md', 'Recipes/Omelette.md']);
  assert.equal(summaryText(base, base.views[0], r.groups[0].rows, 'time'), '65');
  assert.equal(summaryText(base, base.views[0], r.groups[0].rows, 'formula.hours'), '0.5');
  assert.equal(summaryText(base, base.views[0], r.groups[0].rows, 'file.name'), '');
  assert.equal(formulaError('1 +'), 'unexpected end');
  assert.equal(formulaError('price * 2'), '');
});

test('formula expressions: arithmetic, text, logic, dates and lists', () => {
  const props = { price: 2.5, qty: 4, name: 'Tea', due: '2026-12-20', tags: ['a', 'b'], done: true, 'cook time': 12 };
  const ev = (src) => { const r = evalFormula(src, { lookup: (k) => props[k] ?? null, now: new Date('2026-12-13T09:00:00') }); return r.error ? `!${r.error}` : r.value; };
  assert.equal(ev('price * qty + 1'), 11);
  assert.equal(ev('(1 + 2) * 3 - 4 / 2'), 7);
  assert.equal(ev('name + " x" + qty'), 'Tea x4');
  assert.equal(ev('upper(name) == "TEA" && !empty(tags)'), true);
  assert.equal(ev('if(qty > 5, "many", "few")'), 'few');
  assert.equal(ev('dateDiff(due, today(), "days")'), 7);
  assert.equal(ev('format(dateAdd(due, 1, "month"), "YYYY/MM/DD")'), '2027/01/20');
  assert.equal(ev('year(due) * 100 + month(due)'), 202612);
  assert.equal(ev('contains(tags, "B") || false'), true);
  assert.equal(ev('join(list(tags, "c"), "-")'), 'a-b-c');
  assert.equal(ev('prop("cook time") * 2'), 24);
  assert.equal(ev('round(10 / 3, 2)'), 3.33);
  assert.equal(ev('max(1, 9, 4) + min(3, 2) + sum(tags)'), 11);
  assert.equal(ev('qty / 0'), null);
  assert.equal(ev('missing'), null);
  assert.equal(ev('nosuch(1)'), '!unknown function nosuch');
  assert.equal(ev('"open'), '!unclosed text');
  assert.equal(ev('1 2'), '!unexpected "2"');
  assert.throws(() => parseFormula('a +* b'));
  assert.equal(summarize('average', [1, 2, '3', null]), 2);
  assert.equal(summarize('median', [5, 1, 3, 2]), 2.5);
  assert.equal(summarize('unique', ['a', 'A', 'b', '']), 2);
  assert.equal(summarize('empty', ['a', '', null, []]), 3);
  assert.equal(summarize('earliest', ['2026-03-01', '2025-12-31']), '2025-12-31');
  assert.equal(summarize('checked', [true, false, 'true']), 2);
  assert.equal(summarize('sum', ['x']), 0);
  assert.equal(summarize('sum', ['30분', '25 min', '1,200원']), 1255, 'numbers with a unit');
  assert.equal(ev('number("12.5 kg") * 2'), 25);
  assert.equal(ev('number("2026-12-20")'), null, 'a date is not a number');
});

test('footnotes of a note: definitions, references, missing ones and inline notes', () => {
  const list = footnotesOf('Text[^1] and[^b] again[^1].\n```\n[^x]\n```\n\n[^1]: First note\n[^c]: Unused\nInline^[short one] here');
  assert.deepEqual(list.map((n) => [n.id, n.text, n.line, n.refs.length]), [
    ['[^1]', 'First note', 5, 2], ['[^b]', '', -1, 1], ['^[short one]', 'short one', 7, 1], ['[^c]', 'Unused', 6, 0],
  ]);
});
