// The data window's Solver, Analysis ToolPak, forecast sheet, slicers and timelines, macros, queries, page layout,
// review (comments, track changes, compare, accessibility, workbook protection), insert (equations, checkboxes,
// form controls), linked data types, web data, the 3D map's geography, the workbook part of a document and the
// file round trip of page setup, page breaks and comments. Values are checked against hand-worked results.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve, runTool, forecastSheet, addSlicer, updateSlicer, removeSlicer, slicerItems, slicerHiddenRows, timelinePeriods } from '../../src/domain/data/sheet-analysis.js';
import { emptySheet, recalcSheet, cellKey } from '../../src/domain/data/sheet.js';
import { runMacro, macroNames, recordedSub, upsertSub, removeSub, userFunctions, MacroError } from '../../src/domain/data/macro.js';
import { runQuery, parseDelimited, parseJsonRows, parseXmlRows } from '../../src/domain/data/query.js';
import { pageSetupOf, setPageSetup, pageBreaks, pageList, insertPageBreak, removePageBreak, resetPageBreaks, headerText, saveView, deleteView, showView } from '../../src/domain/data/sheet-page.js';
import { addComment, editComment, deleteComment, resolveThread, threadList, notesToComments, mentionsOf, diffCells, logChanges, pendingChanges, resolveChanges, compareSheets, mergeSheets, checkAccessibility, contrast, checkKorean, protectBook, unprotectBook, bookLocked } from '../../src/domain/data/sheet-review.js';
import { equationToMathML, EQUATIONS, setCheckboxes, toggleCheckbox, controlItems, controlValue, operateControl, chartObjectTable, checkState } from '../../src/domain/data/sheet-insert.js';
import { TYPE_PREFIX, isTypedValue, typedOf, makeTyped, fieldOf, typeRequest, typeFromResponse, guessKind } from '../../src/domain/data/datatypes.js';
import { requestFor, parseAnswer } from '../../src/domain/data/webdata.js';
import { countries, findCountry, mapPoints, globeScene, project, projectFlat, heatColor, pointsAt, timeSteps, tweenView } from '../../src/domain/data/geo.js';
import { evaluate, setExternal, addUserFunctions } from '../../src/domain/data/formula.js';
import { ChartDoc, cleanBook } from '../../src/domain/chart/doc.js';
import { toXlsx, toXlsxBook } from '../../src/domain/data/exporters.js';
import { importData } from '../../src/domain/data/importers.js';
import { readZip, zipText } from '../../src/domain/data/zip.js';
import { createTable } from '../../src/domain/data/table.js';
import { SAMPLES } from '../../src/domain/chart/samples.js';
import { hfCode, hfParts } from '../../src/domain/data/xlsx-more.js';

const B = (r0, c0, r1 = r0, c1 = c0) => ({ r0, c0, r1, c1 });
const near = (a, b, tol = 1e-6) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
/** A sheet with formulas and its calculated cells. */
const withFormulas = (cells, formulas) => { const s = emptySheet(); Object.assign(s.formulas, formulas); return { s, cells: recalcSheet(cells, s, { force: true }) }; };

// ───────────────────────── Solver

test('Solver maximises a linear model by every method and honours integer constraints', () => {
  // max 3x + 2y, x + y ≤ 4, x + 3y ≤ 6, x, y ≥ 0 → x = 4, y = 0, 12.
  const { s, cells } = withFormulas([['x', 'y', 'obj', 'c1', 'c2'], [1, 1, null, null, null]], { '1,2': '=3*A2+2*B2', '1,3': '=A2+B2', '1,4': '=A2+3*B2' });
  for (const method of ['simplex', 'grg', 'evolutionary']) {
    const out = solve(cells, s, { objective: { r: 1, c: 2 }, goal: 'max', vars: B(1, 0, 1, 1), constraints: [{ ref: B(1, 3), op: '<=', value: 4 }, { ref: B(1, 4), op: '<=', value: 6 }], method });
    assert.equal(out.ok, true, method);
    near(out.objective, 12, 1e-4);
    near(out.cells[1][0], 4, 1e-4); near(out.cells[1][1], 0, 1e-4);
  }
  const z = withFormulas([['a', 'b', 'o', 'c'], [0, 0, null, null]], { '1,2': '=A2*2+B2*3', '1,3': '=A2+B2' });
  const int = solve(z.cells, z.s, { objective: { r: 1, c: 2 }, goal: 'max', vars: B(1, 0, 1, 1), constraints: [{ ref: B(1, 3), op: '<=', value: 2.5 }, { ref: B(1, 0, 1, 1), op: 'int' }], method: 'simplex' });
  assert.equal(int.objective, 6, 'integers: a + b ≤ 2.5 → b = 2');
  assert.deepEqual(int.cells[1].slice(0, 2), [0, 2]);
  assert.equal(solve(z.cells, z.s, { objective: { r: 1, c: 2 }, vars: B(1, 0, 1, 1), constraints: [{ ref: B(1, 3), op: '>=', value: 3 }, { ref: B(1, 3), op: '<=', value: 2 }], method: 'simplex' }).status, 'infeasible');
  assert.equal(solve(z.cells, z.s, { objective: { r: 1, c: 2 }, vars: B(1, 0, 1, 1), method: 'simplex' }).status, 'unbounded');
  assert.equal(solve([[1]], null, { objective: { r: 0, c: 0 }, vars: B(0, 0) }).status, 'notFormula');
});

test('Solver finds a minimum and a target value of a nonlinear formula', () => {
  const { s, cells } = withFormulas([['v'], [0], [null]], { '2,0': '=(A2-3)^2+1' });
  const min = solve(cells, s, { objective: { r: 2, c: 0 }, goal: 'min', vars: B(1, 0) });
  near(min.objective, 1, 1e-4); near(min.cells[1][0], 3, 1e-3);
  const val = solve(cells, s, { objective: { r: 2, c: 0 }, goal: 'value', value: 5, vars: B(1, 0) });
  near(val.objective, 5, 1e-4);
  near((val.cells[1][0] - 3) ** 2 + 1, 5, 1e-4);
});

// ───────────────────────── Analysis ToolPak

const DATA = [['a', 'b'], [1, 2], [2, 4], [3, 5], [4, 4], [5, 5]];
const rowOf = (rows, label) => rows.find((r) => r[0] === label);

test('Analysis ToolPak: descriptive statistics, regression, correlation', () => {
  const d = runTool('descriptive', DATA, B(0, 0, 5, 0), { labels: true }).rows;
  near(rowOf(d, 'Mean')[1], 3); near(rowOf(d, 'Standard Error')[1], Math.sqrt(2.5 / 5)); near(rowOf(d, 'Sample Variance')[1], 2.5);
  near(rowOf(d, 'Kurtosis')[1], -1.2); near(rowOf(d, 'Skewness')[1], 0); assert.equal(rowOf(d, 'Count')[1], 5); assert.equal(rowOf(d, 'Mode')[1], '#N/A');
  // y = 2.2 + 0.6 x: Sxy = 6, Sxx = 10, R² = 3.6 / 6.
  const g = runTool('regression', DATA, B(0, 1, 5, 1), { labels: true, x: B(0, 0, 5, 0), y: B(0, 1, 5, 1) }).rows;
  near(rowOf(g, 'Intercept')[1], 2.2); near(rowOf(g, 'a')[1], 0.6); near(rowOf(g, 'R Square')[1], 0.6);
  assert.deepEqual(rowOf(g, 'Regression').slice(1, 5).map((x) => Math.round(x * 1e6) / 1e6), [1, 3.6, 3.6, 4.5]);
  const c = runTool('correlation', DATA, B(0, 0, 5, 1), { labels: true }).rows;
  near(c[2][1], 0.6 * Math.sqrt(10 / 6));
});

test('Analysis ToolPak: paired t-test, single-factor ANOVA, histogram, moving average, Fourier, random numbers', () => {
  const t = runTool('ttestPaired', DATA, B(0, 0, 5, 0), { labels: true, box1: B(0, 0, 5, 0), box2: B(0, 1, 5, 1), alpha: 0.05, hypo: 0 }).rows;
  near(rowOf(t, 't Stat')[1], -Math.sqrt(5)); assert.equal(rowOf(t, 'df')[1], 4); near(rowOf(t, 't Critical two-tail')[1], 2.7764451052, 1e-8);
  const a = runTool('anova1', DATA, B(0, 0, 5, 1), { labels: true, alpha: 0.05 }).rows;
  assert.deepEqual(rowOf(a, 'Between Groups').slice(1, 5), [2.5, 1, 2.5, 1.25]);
  assert.deepEqual(rowOf(a, 'Total').slice(1, 3), [18.5, 9]);
  // Values 1, 2, 2, 3, 7 into bins ≤ 2, ≤ 5, more.
  const h = runTool('histogram', [[1], [2], [2], [3], [7], [2], [5]], B(0, 0, 4, 0), { bins: B(5, 0, 6, 0) }).rows;
  assert.deepEqual(h, [['Bin', 'Frequency'], [2, 3], [5, 1], ['More', 1]]);
  assert.deepEqual(runTool('movingAverage', [[1], [2], [3], [4], [5]], B(0, 0, 4, 0), { interval: 2 }).rows.slice(1).map(String), ['#N/A', '1.5', '2.5', '3.5', '4.5']);
  assert.deepEqual(runTool('fourier', [[1], [0], [0], [0]], B(0, 0, 3, 0), {}).rows.slice(1).map((r) => r[0]), ['1', '1', '1', '1']);
  assert.equal(runTool('fourier', [[1], [0], [0]], B(0, 0, 2, 0), {}).error, 'powerOfTwo');
  const r1 = runTool('random', [], B(0, 0), { variables: 2, count: 50, dist: 'uniform', params: { from: 0, to: 1 }, seed: 7 }).rows;
  const r2 = runTool('random', [], B(0, 0), { variables: 2, count: 50, dist: 'uniform', params: { from: 0, to: 1 }, seed: 7 }).rows;
  assert.deepEqual(r1, r2, 'a seed repeats');
  assert.ok(r1.length === 50 && r1.every((row) => row.length === 2 && row.every((x) => x >= 0 && x < 1)));
});

test('Forecast sheet writes FORECAST.ETS formulas with confidence bounds after the timeline', () => {
  const rows = [['d', 'v'], ...Array.from({ length: 12 }, (_, i) => [45000 + i * 30, 10 + i * 2])];
  const out = forecastSheet(rows, B(0, 0, 12, 1), { periods: 3, seasonality: 0 });
  assert.deepEqual(out.names.slice(0, 3), ['d', 'v', 'Forecast']);
  assert.equal(out.rows.length, 15);
  assert.equal(out.rows[11][2], 32, 'the forecast starts at the last actual value');
  assert.equal(out.rows[12][0], 45360, 'the timeline goes on in its own step');
  assert.equal(out.formulas['13,2'], '=FORECAST.ETS(A14,$B$2:$B$13,$A$2:$A$13,0)');
  assert.match(out.formulas['13,3'], /^=C14-FORECAST\.ETS\.CONFINT\(A14,/);
});

test('Slicers filter rows by the values chosen; timelines by a period', () => {
  const cells = [['k', 'v'], ['a', 1], ['b', 2], ['a', 3], ['c', 4]];
  const add = addSlicer(null, { col: 0, box: B(0, 0, 4, 1) });
  assert.deepEqual(slicerItems(cells, B(0, 0, 4, 1), 0), ['a', 'b', 'c']);
  assert.deepEqual([...slicerHiddenRows(cells, add.sheet)], [], 'nothing chosen hides nothing');
  const chosen = updateSlicer(add.sheet, add.id, { selected: ['a'] });
  assert.deepEqual([...slicerHiddenRows(cells, chosen)].sort(), [2, 4]);
  assert.equal(removeSlicer(chosen, add.id).slicers, undefined);
  const dates = [['d', 'v'], [45292, 1], [45323, 2], [45658, 3]]; // 2024-01-01, 2024-02-01, 2025-01-01
  const tl = addSlicer(null, { kind: 'timeline', col: 0, box: B(0, 0, 3, 1) });
  const years = timelinePeriods(dates, { ...tl.sheet.slicers[0], level: 'year' });
  assert.deepEqual(years.map((p) => p.label), ['2024', '2025']);
  assert.equal(timelinePeriods(dates, { ...tl.sheet.slicers[0], level: 'month' }).length, 13);
  const only2025 = updateSlicer(tl.sheet, tl.id, { from: years[1].from, to: years[1].to });
  assert.deepEqual([...slicerHiddenRows(dates, only2025)].sort(), [1, 2]);
});

// ───────────────────────── macros

/** A workbook of one sheet "S" (cells as given; row 0 is the header) for a macro run. */
function bookOf(cells, log = []) {
  return { pages: [{ name: 'S', cells, sheet: null }], active: 0, ui: { message: (text) => { log.push(['msg', text]); return 1; }, input: () => '', command: (id) => log.push(['cmd', id]), log: (text) => log.push(['log', text]) } };
}
const run1 = (src, name, cells, log) => { const env = bookOf(cells, log); runMacro(src, name, env); return env.pages[0]; };

test('Macros run loops, conditions and functions against the sheet', () => {
  const src = `Sub Fill()
  Dim i
  For i = 1 To 5
    Cells(i + 1, 1).Value = i * i
  Next
  If Range("A6").Value > 20 Then Range("B2").Value = "big" Else Range("B2").Value = "small"
  Range("C2").Value = Twice(21)
  MsgBox "done " & WorksheetFunction.Sum(Range("A2:A6"))
End Sub
Function Twice(x)
  Twice = x * 2
End Function`;
  assert.deepEqual(macroNames(src), ['Fill']);
  const log = [];
  const p = run1(src, 'Fill', [['h']], log);
  assert.deepEqual(p.cells.slice(1).map((r) => r[0]), [1, 4, 9, 16, 25]);
  assert.equal(p.cells[1][1], 'big'); assert.equal(p.cells[1][2], 42);
  assert.ok(p.changed);
  assert.deepEqual(log.find((x) => x[0] === 'msg'), ['msg', 'done 55']);
  assert.throws(() => runMacro('Sub X()\n  Do While True\n  Loop\nEnd Sub', 'X', bookOf([]), { maxSteps: 1000 }), (e) => e instanceof MacroError && e.message === 'tooLong');
  assert.throws(() => runMacro(src, 'Nope', bookOf([])), /noMacro/);
  const fns = userFunctions(src, () => bookOf([]));
  assert.equal(fns.TWICE([4]), 8);
});

test('The recorder writes a Sub, which the module keeps, replaces and removes', () => {
  const code = recordedSub('Totals', [{ kind: 'select', box: B(1, 0) }, { kind: 'value', box: B(1, 0), value: 5 }, { kind: 'formula', box: B(2, 0), formula: '=A2*2' }, { kind: 'sheet', name: 'S' }, { kind: 'command', id: 'bold' }]);
  assert.equal(code, 'Sub Totals()\n    Range("A2").Select\n    Range("A2").Value = 5\n    Range("A3").Formula = "=A2*2"\n    Sheets("S").Activate\n    RunCommand "bold"\nEnd Sub\n');
  let mod = upsertSub('', code);
  mod = upsertSub(mod, 'Sub Other()\nEnd Sub');
  mod = upsertSub(mod, 'Sub Totals()\n    Range("A2").Value = 6\nEnd Sub');
  assert.deepEqual(macroNames(mod), ['Totals', 'Other']);
  assert.match(mod, /Value = 6/);
  assert.deepEqual(macroNames(removeSub(mod, 'Totals')), ['Other']);
  const log = [];
  const p = run1(code, 'Totals', [['h']], log);
  assert.equal(p.cells[1][0], 5);
  assert.equal(p.cells[2][0], 10, 'the formula is worked out');
  assert.equal(p.sheet.formulas[cellKey(2, 0)], '=A2*2');
  assert.deepEqual(log.filter((x) => x[0] === 'cmd'), [['cmd', 'bold']]);
});

test('Functions of the macro module work in cells', () => {
  addUserFunctions({ TRIPLE: (args) => Number(args[0]) * 3 });
  assert.equal(evaluate('=TRIPLE(7)+1', { get: () => null }), 22);
  addUserFunctions({});
  assert.equal(evaluate('=TRIPLE(7)', { get: () => null })?.error, '#NAME?');
});

// ───────────────────────── queries

test('Queries shape CSV, JSON and XML sources step by step', () => {
  assert.deepEqual(parseDelimited('a;b\n1;"x;y"'), [['a', 'b'], ['1', 'x;y']]);
  assert.deepEqual(parseJsonRows('[{"a":1,"b":"x"},{"a":2}]')[0], ['a', 'b']);
  assert.equal(parseXmlRows('<r><i><a>1</a></i><i><a>2</a></i></r>').length, 3);
  // The source's first row is its header and numbers are typed, as the source step does on its own.
  const q = { name: 'Q', source: { kind: 'csv', text: 'city,sales,year\nSeoul, 10 ,2024\nBusan,5,2024\nSeoul,7,2025\n,,\nSeoul,7,2025' }, steps: [
    { op: 'removeBlankRows' }, { op: 'removeDuplicates', columns: [] }, { op: 'trim', column: 'sales' }, { op: 'changeType', column: 'sales', type: 'number' },
    { op: 'groupBy', keys: ['city'], aggs: [{ agg: 'sum', column: 'sales', name: 'total' }] }, { op: 'sortRows', column: 'total', desc: true },
  ] };
  const out = runQuery(q);
  assert.equal(out.error, undefined);
  assert.deepEqual(out.names, ['city', 'total']);
  assert.deepEqual(out.rows, [['Seoul', 17], ['Busan', 5]]);
  const add = runQuery({ name: 'R', source: { kind: 'json', text: '[{"p":2,"q":3},{"p":4,"q":5}]' }, steps: [{ op: 'addColumn', name: 'pq', formula: '=[p]*[q]' }, { op: 'filterRows', column: 'pq', test: 'gt', value: '10' }] });
  assert.deepEqual(add.rows, [[4, 5, 20]]);
  const merged = runQuery({ name: 'M', source: { kind: 'query', query: 'Q' }, steps: [{ op: 'mergeQueries', query: 'Names', left: 'city', right: 'city', kind: 'inner' }] }, { queries: [q, { name: 'Names', source: { kind: 'csv', text: 'city,ko\nSeoul,서울' }, steps: [] }] });
  assert.deepEqual(merged.rows.map((r) => r[0]), ['Seoul']);
  assert.equal(runQuery({ name: 'C', source: { kind: 'query', query: 'C' }, steps: [] }, { queries: [] }).error != null, true, 'a query cannot read itself');
});

// ───────────────────────── page layout

test('Page setup, manual and automatic page breaks, header codes and custom views', () => {
  assert.deepEqual(pageSetupOf(null).margins, { top: 19.1, bottom: 19.1, left: 17.8, right: 17.8, header: 7.6, footer: 7.6 });
  const s = setPageSetup(null, { orientation: 'landscape', paper: 'A3', scale: 5000 });
  assert.equal(pageSetupOf(s).orientation, 'landscape'); assert.equal(pageSetupOf(s).scale, 100, 'out of range falls back');
  const area = B(0, 0, 199, 9);
  const size = { widths: () => 64, heights: () => 20 };
  const auto = pageBreaks(null, area, size);
  assert.ok(auto.rows.length > 3 && auto.rows[0] === 0, 'tall areas break into pages');
  const withBreak = insertPageBreak(null, { r: 10, c: 0 }, 'row');
  assert.deepEqual(withBreak.pageBreaks.rows, [10]);
  assert.equal(pageBreaks(withBreak, area, size).rows[1], 10, 'a manual break starts a page');
  assert.equal(removePageBreak(withBreak, { r: 10, c: 0 }).pageBreaks?.rows?.length ?? 0, 0);
  assert.equal(resetPageBreaks(withBreak).pageBreaks, undefined);
  const fit = pageBreaks(setPageSetup(null, { fitW: 1, fitH: 1 }), area, size);
  assert.deepEqual([fit.rows, fit.cols], [[0], [0]], 'fit to one page');
  const pages = pageList(area, { rows: [0, 50], cols: [0, 5] }, 'over');
  assert.deepEqual(pages.map((p) => [p.r0, p.c0]), [[0, 0], [0, 5], [50, 0], [50, 5]]);
  assert.equal(headerText('&A — &P / &N && &F', { page: 2, pages: 7, sheet: 'Sales', file: 'q.xlsx' }), 'Sales — 2 / 7 & q.xlsx');
  let v = saveView({ ...emptySheet(), hiddenRows: { 3: true } }, { name: 'Wide', hiddenRows: {}, zoom: 1.5 });
  v = saveView(v, { name: 'Narrow', hiddenRows: { 3: true, 4: true } });
  assert.deepEqual(v.views.map((x) => x.name), ['Wide', 'Narrow']);
  assert.deepEqual(showView(v, 'Narrow').sheet.hiddenRows, { 3: true, 4: true });
  assert.deepEqual(deleteView(v, 'Wide').views.map((x) => x.name), ['Narrow']);
});

test('Header and footer codes go to the file form and back', () => {
  assert.equal(hfCode({ left: '&D', center: 'Report', right: '&P / &N' }), '&L&D&CReport&R&P / &N');
  assert.deepEqual(hfParts('&L&D&CReport&R&P / &N'), { left: '&D', center: 'Report', right: '&P / &N' });
  assert.deepEqual(hfParts('Plain'), { left: '', center: 'Plain', right: '' });
});

// ───────────────────────── review

test('Comment threads: add, reply, edit, resolve, delete, notes to comments, mentions', () => {
  let s = addComment(null, 1, 2, { author: 'Kim', text: 'Check @Lee' });
  s = addComment(s, 1, 2, { author: 'Lee', text: 'Done' });
  const [first, second] = s.threads['1,2'];
  assert.deepEqual(mentionsOf(first.text), ['Lee']);
  s = editComment(s, 1, 2, second.id, 'Fixed');
  s = resolveThread(s, 1, 2);
  assert.deepEqual(threadList(s).map((x) => [x.r, x.c, x.resolved, x.messages.map((m) => m.text)]), [[1, 2, true, ['Check @Lee', 'Fixed']]]);
  s = deleteComment(s, 1, 2, second.id);
  assert.equal(s.threads['1,2'].length, 1);
  assert.equal(addComment(s, 0, 0, { text: '  ' }), null);
  const n = notesToComments({ ...emptySheet(), notes: { '0,0': 'old note' } }, 'Me');
  assert.equal(n.notes, undefined); assert.equal(n.threads['0,0'][0].text, 'old note');
});

test('Track changes: records, the pending list, accepting and rejecting', () => {
  const before = [['a', 1], ['b', 2]];
  const after = [['a', 5], ['b', 2], ['c']];
  const recs = diffCells(before, after, null, null, { sheetName: 'S', user: 'Kim' });
  assert.deepEqual(recs.map((x) => [x.r, x.c, x.before, x.after, x.user, x.sheet]), [[0, 1, 1, 5, 'Kim', 'S'], [2, 0, null, 'c', 'Kim', 'S']]);
  let book = logChanges({ changes: { on: true, log: [] } }, recs);
  assert.equal(pendingChanges(book, 'S').length, 2);
  const rejected = resolveChanges(book, after, emptySheet(), 'S', { accept: false, ids: [recs[0].id] });
  assert.equal(rejected.cells[0][1], 1, 'rejecting puts the old value back');
  book = rejected.book;
  assert.equal(pendingChanges(book, 'S').length, 1);
  book = resolveChanges(book, rejected.cells, rejected.sheet, 'S', { accept: true }).book;
  assert.equal(pendingChanges(book, 'S').length, 0);
});

test('Compare and merge two copies of a sheet', () => {
  const mine = [['x', 1], ['y', null]];
  const theirs = [['x', 2], ['y', 9], ['z', 3]];
  assert.deepEqual(compareSheets(mine, theirs).map((d) => [d.r, d.c, d.kind]), [[0, 1, 'changed'], [1, 1, 'added'], [2, 0, 'added'], [2, 1, 'added']]);
  const fill = mergeSheets(mine, theirs, null, null, 'fill');
  assert.deepEqual([fill.cells[0][1], fill.cells[1][1], fill.cells[2]], [1, 9, ['z', 3]]);
  assert.equal(fill.conflicts.length, 1);
  assert.equal(mergeSheets(mine, theirs, null, null, 'theirs').cells[0][1], 2);
});

test('Accessibility checker, contrast and Korean spelling', () => {
  near(contrast('#000000', '#ffffff'), 21, 1e-9);
  near(contrast('#777777', '#ffffff'), 4.48, 1e-2);
  const s = { ...emptySheet(), merges: [B(0, 0, 0, 1)], objects: [{ id: 'p', kind: 'image', r: 0, c: 0, alt: '' }], formats: { '2,0': { color: '#dddddd', fill: '#ffffff' } } };
  const issues = checkAccessibility([['T', null], [null, null], ['faint']], s, { sheetName: 'Sheet1', sheetNames: ['Sheet1', 'Hidden'], hidden: [1] });
  const kinds = new Set(issues.map((x) => x.kind));
  for (const k of ['merged', 'altText', 'contrast', 'sheetName', 'hiddenSheet']) assert.ok(kinds.has(k), `${k} found`);
  const ko = checkKorean('안되요 할수 있다  그리고 ,');
  assert.ok(ko.some((x) => x.suggestion === '안 돼요'), JSON.stringify(ko));
  assert.ok(ko.some((x) => x.kind === 'space'));
});

test('Workbook structure protection with a password', () => {
  const p = protectBook({ macros: '' }, 'pw');
  assert.equal(bookLocked(p), true);
  assert.equal(unprotectBook(p, 'wrong'), null);
  assert.equal(bookLocked(unprotectBook(p, 'pw')), false);
  assert.equal(bookLocked(unprotectBook(protectBook(null), '')), false);
});

// ───────────────────────── insert

test('Equations turn into MathML', () => {
  assert.match(equationToMathML('(a+b)/(c)'), /<mfrac><mrow><mi>a<\/mi><mo>\+<\/mo><mi>b<\/mi><\/mrow><mrow><mi>c<\/mi><\/mrow><\/mfrac>/, 'grouping brackets of a fraction are dropped');
  assert.match(equationToMathML('\\frac{1}{2}'), /<mfrac><mrow><mn>1<\/mn><\/mrow><mrow><mn>2<\/mn><\/mrow><\/mfrac>/);
  assert.match(equationToMathML('(x)^2'), /<msup><mrow><mrow><mo>\(<\/mo>/, 'brackets with a power stay');
  assert.match(equationToMathML('x^2+y_1'), /<msup><mrow><mi>x<\/mi><\/mrow><mrow><mn>2<\/mn><\/mrow><\/msup><mo>\+<\/mo><msub><mrow><mi>y<\/mi><\/mrow><mrow><mn>1<\/mn><\/mrow><\/msub>/);
  assert.match(equationToMathML('sqrt(x)'), /<msqrt><mrow><mi>x<\/mi><\/mrow><\/msqrt>/, 'the linear form without a backslash');
  assert.match(equationToMathML('sum_(i=1)^n i'), /<munderover><mo largeop="true"[^>]*>∑<\/mo><mrow><mi>i<\/mi><mo>=<\/mo><mn>1<\/mn><\/mrow><mrow><mi>n<\/mi><\/mrow><\/munderover>/);
  assert.match(equationToMathML('\\alpha'), /α/);
  for (const [k, src] of Object.entries(EQUATIONS)) assert.match(equationToMathML(src), /^<math[^>]*>[\s\S]*<\/math>$/, k);
});

test('Cell checkboxes and form controls', () => {
  const box = setCheckboxes([['no'], [null], [1]], emptySheet(), B(0, 0, 2, 0), true);
  assert.deepEqual(box.cells.map((r) => r[0]), ['FALSE', 'FALSE', 'TRUE'], 'cells become TRUE / FALSE');
  assert.ok(box.sheet.formats['0,0'].check);
  assert.equal(toggleCheckbox(box.cells, 1, 0)[1][0], 'TRUE');
  const cells = [['Seoul'], ['Busan'], ['Daegu'], [null]];
  const combo = { kind: 'combo', range: 'A1:A3', link: 'A4' };
  assert.deepEqual(controlItems(cells, combo), ['Seoul', 'Busan', 'Daegu']);
  const picked = operateControl(cells, [combo], combo, { pick: 2 }).cells;
  assert.equal(picked[3][0], 2);
  assert.equal(controlValue(picked, combo), 2);
  const spin = { kind: 'spin', link: 'A1', min: 0, max: 3, step: 2 };
  let c = [[2]];
  c = operateControl(c, [spin], spin, { delta: 1 }).cells; assert.equal(c[0][0], 3, 'stops at the maximum');
  c = operateControl(c, [spin], spin, { delta: -1 }).cells; assert.equal(c[0][0], 1);
  const opts = [{ id: 'o1', kind: 'option', link: 'B1', r: 0, c: 0 }, { id: 'o2', kind: 'option', link: 'B1', r: 1, c: 0 }];
  assert.equal(operateControl([[null, null]], opts, opts[1], {}).cells[0][1], 2, 'option buttons write their number');
  const tbl = chartObjectTable([['m', 'v'], ['Jan', 3], ['Feb', 5]], 'A1:B3');
  assert.deepEqual(tbl.rows.map((r) => r[1]), [3, 5]);
});

// ───────────────────────── linked data types, web data, geography

test('Linked data types: values, fields in formulas, requests and answers', () => {
  const v = makeTyped('stock', 'MSFT', 'Microsoft', { Price: 400, '52 week high': 450, Currency: 'USD' });
  assert.ok(isTypedValue(v) && v.startsWith(TYPE_PREFIX));
  assert.equal(typedOf(v).label, 'Microsoft');
  assert.equal(fieldOf(v, 'price'), 400);
  const get = (r, c) => (r === 1 && c === 0 ? v : null);
  assert.equal(evaluate('=A2.Price*2', { get, at: { r: 5, c: 5 } }), 800);
  assert.equal(evaluate('=A2.[52 week high]', { get, at: { r: 5, c: 5 } }), 450);
  assert.equal(evaluate('=FIELDVALUE(A2,"currency")', { get, at: { r: 5, c: 5 } }), 'USD');
  assert.equal(evaluate('=A2.Nope', { get, at: { r: 5, c: 5 } })?.error, '#FIELD!');
  assert.match(typeRequest('stock', 'msft').url, /^https:\/\/query1\.finance\.yahoo\.com\/v8\/finance\/chart\/MSFT/);
  assert.match(typeRequest('currency', 'USD/KRW').url, /open\.er-api\.com\/v6\/latest\/USD/);
  const fx = typeFromResponse('currency', 'USD/KRW', { result: 'success', rates: { KRW: 1350.5 } }, 0);
  assert.equal(fieldOf(fx, 'Rate'), 1350.5);
  near(fieldOf(fx, 'Inverse rate'), 1 / 1350.5);
  const geo = typeFromResponse('geography', '대한민국', null, 0);
  assert.equal(typedOf(geo)?.label != null, true, 'geography falls back to the built-in map offline');
  assert.deepEqual(['MSFT', 'USD/KRW', 'France'].map(guessKind), ['stock', 'currency', 'geography']);
});

test('Web data: requests and answers for web, quote, stock history and translation', () => {
  assert.equal(requestFor('web', 'https://example.com/a').url, 'https://example.com/a');
  assert.match(requestFor('translate', JSON.stringify({ text: 'hello', from: 'en', to: 'ko' })).url, /translate\.googleapis\.com/);
  const tr = parseAnswer('translate', '', JSON.stringify([[['안녕', 'hello']]]));
  assert.equal(tr.text ?? tr, '안녕');
  const chart = { chart: { result: [{ meta: { shortName: 'X Corp' }, timestamp: [1704153600, 1704240000], indicators: { quote: [{ close: [10, 11], open: [9, 10], high: [11, 12], low: [8, 9], volume: [100, 200] }] } }] } };
  const st = parseAnswer('stock', 'X', JSON.stringify(chart));
  assert.equal(st.rows.length, 2);
  assert.deepEqual(st.rows[0].slice(1), [10, 9, 11, 8, 100]);
  assert.equal(Math.floor(st.rows[0][0]), 45293, '2024-01-02 as a date serial');
});

test('Geography for the 3D map: countries, names, points and the globe', () => {
  const list = countries();
  assert.ok(list.length >= 170);
  assert.equal(findCountry('대한민국')?.name, 'South Korea');
  assert.equal(findCountry('france')?.name, 'France');
  const { points, missing } = mapPoints([['Country', 'Sales'], ['France', 5], ['Japan', 9], ['Atlantis', 1]], B(0, 0, 3, 1), { loc: 0, value: 1 });
  assert.deepEqual(points.map((p) => p.name ?? p.label), ['France', 'Japan']);
  assert.deepEqual(missing, ['Atlantis']);
  const front = project(0, 0, 0, 0); const back = project(180, 0, 0, 0);
  assert.ok(front[2] > 0 && back[2] < 0, 'the far side faces away');
  near(project(90, 0, 0, 0)[0], 1, 1e-12);
  const scene = globeScene(points, { lon0: 2, lat0: 46, layer: 'region' });
  assert.ok(scene.R > 0 && scene.land.some((l) => l.name === 'France' && l.fill));
});

test('3D map: flat map, stacked and clustered columns, heat map, time steps and the tour between scenes', () => {
  const rows = [['Country', 'Kind', 'Year', 'Sales'], ['France', 'A', 2020, 4], ['France', 'B', 2020, 6], ['Japan', 'A', 2021, 5], ['Japan', 'B', 2021, 5], ['Brazil', 'A', 2022, 2]];
  const { points } = mapPoints(rows, B(0, 0, 5, 3), { loc: 0, value: 3, category: 1, time: 2 });
  assert.equal(points.length, 5);
  // Flat: x from the longitude (wrapped round lon0), y from the latitude; the far side is at the edges.
  assert.deepEqual(projectFlat(90, 45, 0, 0), [0.5, 0.25]);
  assert.deepEqual(projectFlat(-170, 0, 170, 0), [20 / 180, 0]);
  const flat = globeScene(points, { lon0: 0, lat0: 0, size: 400, layer: 'column', projection: 'flat' });
  assert.ok(flat.flat && flat.rect.w === 2 * flat.R && flat.rect.h === flat.R);
  assert.equal(flat.marks.length, 5, 'on a flat map every place shows');
  // Flat columns stand straight up.
  for (const m of flat.marks) { near(m.x, m.x2, 1e-9); assert.ok(m.y2 < m.y); }
  // Stacked: one column per place, a segment per category, the segments end to end; the tallest place reaches the top.
  const stacked = globeScene(points, { lon0: 0, lat0: 0, size: 400, layer: 'stacked', projection: 'flat' });
  const france = stacked.marks.filter((m) => m.label === 'France');
  assert.equal(france.length, 2);
  near(france[0].y2, france[1].y, 1e-9);
  assert.deepEqual(france.map((m) => m.category), ['A', 'B']);
  const heights = (list) => list.reduce((h, m) => h + (m.y - m.y2), 0);
  near(heights(france), heights(stacked.marks.filter((m) => m.label === 'Japan')), 1e-9, 'France and Japan both total 10');
  // Clustered: side by side at the same place.
  const clustered = globeScene(points, { lon0: 0, lat0: 0, size: 400, layer: 'clustered', projection: 'flat' });
  const cf = clustered.marks.filter((m) => m.label === 'France');
  assert.ok(cf.length === 2 && cf[0].x < cf[1].x && cf[0].y === cf[1].y);
  // Heat: one weighted spot per place; the ramp is clear at nothing and red at the most.
  const heat = globeScene(points, { lon0: 0, lat0: 0, size: 400, layer: 'heat', projection: 'flat' });
  assert.ok(heat.marks.every((m) => m.kind === 'heat' && m.r > 0) && Math.max(...heat.marks.map((m) => m.weight)) === 1);
  assert.equal(heatColor(0)[3], 0);
  assert.deepEqual(heatColor(1).slice(0, 3), [215, 25, 28]);
  // Region on the globe sums a country's values.
  const reg = globeScene(points, { lon0: 2, lat0: 46, layer: 'region' });
  assert.ok(reg.land.some((l) => l.name === 'France' && l.fill));
  // Time: one step, or every step up to it.
  const steps = timeSteps(points);
  assert.deepEqual(steps, [2020, 2021, 2022]);
  assert.equal(pointsAt(points, steps, 1).length, 2);
  assert.equal(pointsAt(points, steps, 1, true).length, 4);
  assert.equal(pointsAt(points, steps, null).length, 5);
  // The tour flies the short way round.
  assert.deepEqual(tweenView({ lon0: 170, lat0: 0, zoom: 1 }, { lon0: -170, lat0: 20, zoom: 2 }, 0.5), { lon0: -180, lat0: 10, zoom: 1.5 });
});

// ───────────────────────── the workbook part of a document

test('A document keeps workbook parts through undo, redo and saving', () => {
  const sample = SAMPLES[0].build('en');
  const doc = new ChartDoc({ name: 'a.mychart', table: sample.table, chart: sample.chart });
  assert.equal(doc.book, null);
  doc.setBook({ macros: 'Sub A()\nEnd Sub', protect: { structure: true }, junk: 1 });
  assert.equal(doc.structureLocked(), true);
  doc.undo(); assert.equal(doc.book, null, 'undo takes the workbook part back');
  doc.redo(); assert.equal(doc.structureLocked(), true);
  const back = ChartDoc.fromJSON(JSON.stringify(doc.toJSON()));
  assert.equal(back.book.macros, 'Sub A()\nEnd Sub');
  assert.equal(back.book.junk, undefined, 'only known parts are kept');
  assert.deepEqual(cleanBook({ queries: 'bad', model: { tables: [] } }), { model: { tables: [] } });
});

// ───────────────────────── the file round trip

test('Page setup, page breaks, notes and comment threads survive a workbook file', async () => {
  const sheet = {
    ...emptySheet(),
    pageSetup: { paper: 'A3', orientation: 'landscape', margins: { top: 25.4, bottom: 25.4, left: 12.7, right: 12.7, header: 10, footer: 10 }, fitW: 1, fitH: 0, centerH: true, gridlines: true, order: 'over', header: { left: '&D', center: 'Report' }, footer: { right: '&P / &N' } },
    pageBreaks: { rows: [10, 20], cols: [3] },
    notes: { '1,1': 'a note\non two  lines' },
    threads: { '2,0': [{ id: 'a', author: 'Kim', text: 'first', at: '2024-01-01T00:00:00Z', resolved: true }, { id: 'b', author: 'Lee', text: 'reply', at: '2024-01-01T00:00:00Z' }] },
  };
  const table = createTable(['A', 'B', 'C', 'D'], Array.from({ length: 25 }, (_, i) => [i, i * 2, 'x', 1]));
  const bytes = await toXlsx(table, { sheet });
  const files = await readZip(bytes);
  const text = (n) => zipText(files, n) ?? '';
  const ws = text('xl/worksheets/sheet1.xml');
  assert.match(ws, /<pageSetUpPr fitToPage="1"\/>/);
  assert.match(ws, /<pageSetup paperSize="8" fitToWidth="1" fitToHeight="0" pageOrder="overThenDown" orientation="landscape"\/>/);
  assert.match(ws, /<rowBreaks count="2" manualBreakCount="2"><brk id="10" max="16383" man="1"\/><brk id="20"/);
  assert.match(ws, /<legacyDrawing r:id="rId\d+"\/>/);
  assert.match(text('xl/comments1.xml'), /<author>#thread<\/author>/);
  assert.match(text('[Content_Types].xml'), /spreadsheetml\.comments\+xml/);
  const x = (await importData(bytes, 'x.xlsx')).extras;
  assert.deepEqual({ paper: x.pageSetup.paper, orientation: x.pageSetup.orientation, fitW: x.pageSetup.fitW, fitH: x.pageSetup.fitH, centerH: x.pageSetup.centerH, gridlines: x.pageSetup.gridlines, order: x.pageSetup.order },
    { paper: 'A3', orientation: 'landscape', fitW: 1, fitH: 0, centerH: true, gridlines: true, order: 'over' });
  assert.deepEqual(x.pageSetup.margins, sheet.pageSetup.margins);
  assert.deepEqual(x.pageSetup.header, { left: '&D', center: 'Report', right: '' });
  assert.deepEqual(x.pageBreaks, sheet.pageBreaks);
  assert.deepEqual(x.notes, sheet.notes);
  assert.deepEqual(x.threads['2,0'].map((m) => [m.author, m.text, Boolean(m.resolved)]), [['Kim', 'first', true], ['Lee', 'reply', false]]);
});

test('External values reach formulas through the host (WEBSERVICE without a network)', () => {
  setExternal((kind, key) => (kind === 'web' && key === 'https://example.com/v' ? '42' : undefined));
  try {
    const v = evaluate('=WEBSERVICE("https://example.com/v")', { get: () => null });
    assert.equal(v, '42');
    assert.equal(evaluate('=WEBSERVICE("https://example.com/other")', { get: () => null })?.error, '#BUSY!', 'still on its way');
  } finally { setExternal(null); }
});

// ───────────────────────── every new command: an icon of its own, a label in both languages

test('Every view, page layout, review, developer and data command has its own icon and Korean and English text', async () => {
  const { createSheetExt } = await import('../../src/sheet-ext.js');
  const { createSheetData } = await import('../../src/sheet-data.js');
  const { DICTIONARIES } = await import('../../src/i18n.js');
  const { hasIcon, icon } = await import('../../src/icons.js');
  const A = { S: {}, el: () => null };
  const ext = createSheetExt(A); const data = createSheetData(A);
  const commands = { ...ext.commands, ...data.commands };
  assert.ok(Object.keys(commands).length >= 75);
  for (const [id, c] of Object.entries(commands)) {
    assert.ok(hasIcon(c.icon), `${id}: icon ${c.icon}`);
    for (const lang of ['ko', 'en']) assert.ok(DICTIONARIES[lang][`sheet.cmd.${id}`], `${id}: ${lang} label`);
  }
  // Commands with a picture of their own (the margin presets share one, the From Query item reuses the editor's).
  const own = Object.entries(commands).filter(([id]) => !/^margins[A-Z]/.test(id) && id !== 'getDataQuery');
  const bodies = new Map();
  for (const [id, c] of own) { const b = icon(c.icon); assert.ok(!bodies.has(b) || bodies.get(b) === c.icon, `${id} draws the same icon as ${bodies.get(b)}`); bodies.set(b, c.icon); }
  for (const lang of ['ko', 'en']) for (const m of ['pageLayout', 'developer']) assert.ok(DICTIONARIES[lang][`sheet.menu.${m}`]);
  // Every menu item is a command (a new one, or one of the window's own with its label).
  for (const list of [...Object.values(ext.menus), ...Object.values(data.menus), ...Object.values(ext.drops), ...Object.values(data.drops)]) for (const id of list) assert.ok(id === '-' || commands[id] || (DICTIONARIES.ko[`sheet.cmd.${id}`] && DICTIONARIES.en[`sheet.cmd.${id}`]), `menu item ${id}`);
  // The string families the dialogs build from data.
  const { SYMBOL_SETS, SPECIAL_CHARS, EQUATIONS: EQ, CONTROL_KINDS } = await import('../../src/domain/data/sheet-insert.js');
  const { TOOLPAK, TOOLPAK_LABELS, SOLVER_METHODS, SOLVER_OPS } = await import('../../src/domain/data/sheet-analysis.js');
  const { STEP_OPS, TYPES, FILTER_OPS, AGGS } = await import('../../src/domain/data/query.js');
  const families = {
    'sheet.x.set.': Object.keys(SYMBOL_SETS), 'sheet.x.sc.': SPECIAL_CHARS.map((x) => x[1]), 'sheet.x.eq.': Object.keys(EQ), 'sheet.cmd.control:': CONTROL_KINDS,
    'sheet.x.tool.': TOOLPAK, 'sheet.x.tl.': [...Object.keys(TOOLPAK_LABELS), 'year', 'quarter', 'month', 'day'], 'sheet.x.method.': SOLVER_METHODS, 'sheet.x.op.': SOLVER_OPS,
    'sheet.x.step.': STEP_OPS, 'sheet.x.qtype.': TYPES, 'sheet.x.qtest.': FILTER_OPS, 'sheet.x.qagg.': AGGS, 'sheet.x.qjoin.': ['left', 'inner', 'full', 'right', 'leftAnti'],
    'sheet.x.qsrc.': ['web', 'csv', 'json', 'xml', 'sheet', 'query'], 'sheet.x.layer.': ['column', 'bubble', 'region', 'dot'], 'sheet.x.diff.': ['added', 'removed', 'changed'],
    'sheet.x.acc.': ['altText', 'blankRow', 'contrast', 'header', 'hiddenSheet', 'linkText', 'merged', 'sheetName', 'space'], 'sheet.x.ps.': ['page', 'margins', 'header', 'sheet'],
    'sheet.x.m.': ['top', 'bottom', 'left', 'right', 'header', 'footer'], 'sheet.x.hist.': ['when', 'who', 'sheet', 'cell', 'before', 'after', 'state'],
    'sheet.x.solver.': ['optimal', 'infeasible', 'unbounded', 'notFormula', 'noVars', 'varsFormula'],
  };
  for (const [prefix, keys] of Object.entries(families)) for (const k of keys) for (const lang of ['ko', 'en']) assert.ok(DICTIONARIES[lang][prefix + k], `${lang}: ${prefix}${k}`);
  // The same keys in both languages, and no product names in the new text.
  const ko = (await import('../../src/i18n/sheet-x-ko.js')).default; const en = (await import('../../src/i18n/sheet-x-en.js')).default;
  assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort());
  for (const text of [...Object.values(ko), ...Object.values(en)]) assert.doesNotMatch(text, /Excel|Microsoft|Office|VBA|Power Query|Power Pivot|Google/);
});

test('check boxes keep TRUE / FALSE as the sheet keeps logical values, read 1 / 0 too, and toggle both ways', () => {
  for (const [v, want] of [[true, true], [1, true], ['TRUE', true], [' true ', true], [false, false], [0, false], ['FALSE', false], [null, null], ['', null], [2, null], ['yes', null]]) assert.equal(checkState(v), want, String(v));
  assert.equal(toggleCheckbox([['TRUE']], 0, 0)[0][0], 'FALSE');
  assert.equal(toggleCheckbox([['FALSE']], 0, 0)[0][0], 'TRUE');
  assert.equal(toggleCheckbox([[1]], 0, 0)[0][0], 'FALSE');
  assert.equal(toggleCheckbox([[null]], 0, 0)[0][0], 'TRUE');
  // Formulas read them as logical values.
  assert.equal(evaluate('=IF(A1,"on","off")', { get: () => 'TRUE' }), 'on');
  assert.equal(evaluate('=COUNTIF(A1:A2,TRUE)', { get: (r) => (r === 0 ? 'TRUE' : 'FALSE') }), 1);
  // A linked check box control the same.
  const box = { id: 'a', kind: 'checkbox', link: 'A1', r: 0, c: 1, dx: 0, dy: 0 };
  assert.equal(controlValue([[1]], box), true);
  assert.equal(operateControl([['TRUE']], [box], box, {}).value, 'FALSE');
  assert.equal(operateControl([['FALSE']], [box], box, {}).value, 'TRUE');
  assert.equal(operateControl([[null]], [box], box, {}).cells[0][0], 'TRUE');
});

test('the workbook parts (macros, queries, data model, changes, protection) go into xlsx and come back', async () => {
  const book = {
    macros: 'Sub Fill()\n    Range("A1").Value = "a  <b> & c"\nEnd Sub\n',
    queries: [{ id: 'q1', name: 'Web', source: { kind: 'web', url: 'https://example.com/?a=1&b=2' }, steps: [{ op: 'keepTop', count: 3 }], load: { sheet: 'Web' } }],
    model: { relationships: [], measures: [{ name: 'Total', table: 'Data', column: 'B', agg: 'sum' }], kpis: [] },
    changes: { on: true, log: [{ id: 'c1', r: 1, c: 1, before: TYPE_PREFIX + '{"kind":"stock"}', after: 5, user: '나' }] },
    protect: { structure: true, hash: 'abc' },
  };
  const table = createTable(['A', 'B'], [['x', 1], ['y', 2]]);
  for (const bytes of [await toXlsx(table, { sheetName: 'Data', book }), await toXlsxBook([{ name: 'Data', table }, { name: 'More', table }], { book })]) {
    const files = await readZip(bytes);
    assert.match(zipText(files, 'xl/_rels/workbook.xml.rels'), /relationships\/customXml" Target="\.\.\/customXml\/mychartmaster\.xml"/);
    const out = await importData(bytes, 'book.xlsx');
    assert.deepEqual(out.book, book);
    assert.deepEqual(cleanBook(out.book).macros, book.macros);
  }
  // A file without them: none.
  assert.equal((await importData(await toXlsx(table), 'plain.xlsx')).book, null);
});
