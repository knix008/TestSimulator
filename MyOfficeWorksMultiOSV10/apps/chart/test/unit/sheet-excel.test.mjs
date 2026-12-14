// The workbook features of the data editor (domain/data/sheet-excel.js) and the formula functions added with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boxLocked, dependents, fillSeries, filterStats, goalSeek, invalidCells, linkTarget, listItems, lockedAt, mergeAt, mergeCells, passesFilter,
  passesRule, pivotTable, precedents, setCellText, setHidden, setSizes, setValidation, shiftCells, sortByKeys, subtotals, unmergeCells, validationAt,
  CELL_STYLES, FILTER_OPS,
} from '../../src/domain/data/sheet-excel.js';
import { cloneSheet, emptySheet, normalizeSheet, setInput, shiftSheet } from '../../src/domain/data/sheet.js';
import { evaluate, FUNCTION_CATEGORIES, FUNCTION_NAMES, isValidName, recalc } from '../../src/domain/data/formula.js';

/** A sheet from rows of inputs (strings starting with = are formulas). */
function build(rows) {
  let state = { cells: [], sheet: emptySheet() };
  rows.forEach((row, r) => row.forEach((text, c) => { if (text !== null && text !== undefined) state = setInput(state.cells, state.sheet, r, c, String(text)); }));
  return state;
}
const calc = (formula, cells = [[]]) => evaluate(formula, { get: (r, c) => cells[r]?.[c] ?? null, bounds: () => ({ rows: cells.length, cols: Math.max(0, ...cells.map((r) => r.length)) }) });
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('formulas: math, statistics, finance, dates, text and lookup functions', () => {
  near(calc('=PMT(0.05/12, 60, 10000)'), -188.7123364);
  near(calc('=FV(0.06/12, 10, -200, -500, 1)'), 2581.4033740);
  near(calc('=PV(0.08/12, 240, 500)'), -59777.1458512, 1e-4);
  near(calc('=NPER(0.01, -100, 1000)'), 10.5886444);
  near(calc('=RATE(60, -188.7123364, 10000)') * 12, 0.05, 1e-6);
  near(calc('=IPMT(0.1/12, 1, 36, 8000)'), -66.6666667);
  near(calc('=NPV(0.1, -10000, 3000, 4200, 6800)'), 1188.4434123);
  assert.equal(calc('=FACT(5)'), 120);
  assert.equal(calc('=COMBIN(8, 2)'), 28);
  assert.equal(calc('=GCD(24, 36)'), 12);
  assert.equal(calc('=LCM(4, 6)'), 12);
  near(calc('=NORM.S.DIST(1.96, TRUE)'), 0.9750021, 1e-6);
  near(calc('=NORM.S.INV(0.975)'), 1.959964, 1e-5);
  assert.equal(calc('=TEXTBEFORE("a-b-c", "-")'), 'a');
  assert.equal(calc('=TEXTAFTER("a-b-c", "-")'), 'b-c');
  assert.equal(calc('=ADDRESS(2, 3)'), '$C$2');
  assert.equal(calc('=DATEDIF(DATE(2020,1,15), DATE(2021,3,14), "M")'), 13);
  assert.equal(calc('=LET(x, 2, y, 3, x*y+1)'), 7);
  const cells = [['k', 'v'], ['a', 1], ['b', 2], ['c', 3]];
  assert.equal(calc('=SUM(OFFSET(B2, 1, 0, 2, 1))', cells), 5);
  assert.equal(calc('=INDIRECT("B3")', cells), 2);
  assert.equal(calc('=LOOKUP("b", A2:A4, B2:B4)', cells), 2);
  assert.equal(calc('=XMATCH("c", A2:A4)', cells), 3);
  // Every function has a category (the panel's function library).
  const listed = new Set(Object.values(FUNCTION_CATEGORIES).flat());
  assert.deepEqual(FUNCTION_NAMES.filter((n) => !listed.has(n)), []);
});

test('defined names: ranges and values in formulas, kept through a recalculation', () => {
  const { cells, sheet } = build([['x', 'y'], [1, '=Rate*A2'], [2, '=SUM(Data)']]);
  sheet.names = { Rate: '0.5', Data: '$A$2:$A$3' };
  const out = recalc(cells, sheet.formulas, sheet.names);
  assert.equal(out[1][1], 0.5);
  assert.equal(out[2][1], 3);
  assert.ok(isValidName('Sales_2024') && isValidName('매출'));
  assert.ok(!isValidName('A1') && !isValidName('1abc') && !isValidName(''));
  // Names survive the file round trip and move with inserted rows.
  const kept = normalizeSheet(JSON.parse(JSON.stringify(sheet)));
  assert.equal(kept.names.Data, '$A$2:$A$3');
  assert.equal(shiftSheet(kept, { axis: 'row', at: 1, count: 1 }).names.Data, '$A$3:$A$4');
});

test('merge and unmerge: the upper-left value stays, the area answers as one cell', () => {
  const { cells, sheet } = build([['a', 'b', 'c'], ['1', '2', '3']]);
  const out = mergeCells(cells, sheet, { r0: 0, c0: 0, r1: 1, c1: 1 }, { center: true });
  assert.equal(out.lost, 3);
  assert.deepEqual(mergeAt(out.sheet, 1, 1), { r0: 0, c0: 0, r1: 1, c1: 1 });
  assert.equal(out.sheet.formats['0,0'].align, 'center');
  assert.equal(out.cells[0][0], 'a');
  assert.equal(out.cells[1][1] ?? null, null);
  const across = mergeCells(cells, sheet, { r0: 0, c0: 0, r1: 1, c1: 2 }, { across: true });
  assert.equal(across.sheet.merges.length, 2);
  assert.equal(unmergeCells(out.sheet, { r0: 1, c0: 1, r1: 1, c1: 1 }).merges, undefined);
  // Rows inserted inside a merge grow it.
  assert.deepEqual(shiftSheet(out.sheet, { axis: 'row', at: 1, count: 2 }).merges[0], { r0: 0, c0: 0, r1: 3, c1: 1 });
});

test('hidden rows and columns, sizes, notes and links', () => {
  let sheet = setHidden(emptySheet(), 'hiddenRows', [2, 3], true);
  assert.deepEqual(Object.keys(sheet.hiddenRows), ['2', '3']);
  sheet = setHidden(sheet, 'hiddenRows', [2], false);
  assert.deepEqual(Object.keys(sheet.hiddenRows), ['3']);
  sheet = setSizes(sheet, 'heights', [1, 2], 40);
  assert.equal(sheet.heights[2], 40);
  sheet = setCellText(sheet, 'notes', { r0: 1, c0: 1, r1: 1, c1: 1 }, 'check');
  sheet = setCellText(sheet, 'links', { r0: 1, c0: 0, r1: 1, c1: 0 }, 'https://example.com');
  assert.equal(sheet.notes['1,1'], 'check');
  assert.deepEqual(linkTarget('https://example.com'), { kind: 'url', url: 'https://example.com' });
  assert.equal(linkTarget('B12').kind, 'cell');
  assert.equal(linkTarget('javascript:alert(1)'), null);
  const kept = normalizeSheet(JSON.parse(JSON.stringify(sheet)));
  assert.equal(kept.links['1,0'], 'https://example.com');
  assert.equal(kept.heights[1], 40);
  assert.ok(cloneSheet(kept).notes !== kept.notes);
});

test('data validation: lists, numbers, dates, text length, custom formulas; circles on the bad ones', () => {
  const { cells } = build([['Item', 'Qty'], ['a', 5], ['b', 50], ['c', 'x']]);
  let sheet = setValidation(emptySheet(), { r0: 1, c0: 1, r1: 3, c1: 1 }, { type: 'whole', op: 'between', a: '1', b: '10', strict: true });
  assert.equal(validationAt(sheet, 2, 1).type, 'whole');
  assert.ok(passesRule(validationAt(sheet, 1, 1), 5));
  assert.ok(!passesRule(validationAt(sheet, 1, 1), 50));
  assert.ok(!passesRule(validationAt(sheet, 1, 1), 2.5));
  assert.deepEqual(invalidCells(cells, sheet).map((x) => `${x.r},${x.c}`), ['2,1', '3,1']);
  sheet = setValidation(sheet, { r0: 1, c0: 0, r1: 3, c1: 0 }, { type: 'list', list: 'a,b,c' });
  assert.deepEqual(listItems(validationAt(sheet, 1, 0), cells, sheet), ['a', 'b', 'c']);
  const fromRange = { type: 'list', list: '=$A$2:$A$4' };
  assert.deepEqual(listItems(fromRange, cells, sheet), ['a', 'b', 'c']);
  assert.ok(passesRule({ type: 'textLength', op: 'le', a: '3' }, 'abc'));
  assert.ok(!passesRule({ type: 'textLength', op: 'le', a: '3' }, 'abcd'));
  assert.ok(passesRule({ type: 'custom', formula: '=B2>0' }, 5, { cells, at: { r: 1, c: 1 } }));
  assert.equal(setValidation(sheet, { r0: 0, c0: 0, r1: 9, c1: 9 }, null).valid, undefined);
});

test('sort by several keys, fill series, shifted cells', () => {
  const { cells, sheet } = build([['Team', 'Score'], ['b', 2], ['a', 2], ['a', 9], ['b', 1]]);
  const sorted = sortByKeys(cells, sheet, { r0: 0, c0: 0, r1: 4, c1: 1 }, [{ c: 0, dir: 1 }, { c: 1, dir: -1 }]);
  assert.deepEqual(sorted.cells.slice(1).map((r) => r.join('')), ['a9', 'a2', 'b2', 'b1']);
  const s1 = build([['n'], [1]]);
  const filled = fillSeries(s1.cells, s1.sheet, { r0: 1, c0: 0, r1: 5, c1: 0 }, { type: 'growth', step: 2 });
  assert.deepEqual(filled.cells.slice(1).map((r) => r[0]), [1, 2, 4, 8, 16]);
  const s2 = build([['d'], ['2024-01-31']]);
  const months = fillSeries(s2.cells, s2.sheet, { r0: 1, c0: 0, r1: 3, c1: 0 }, { type: 'date', unit: 'month' });
  assert.equal(months.cells.length, 4);
  const shifted = shiftCells(cells, sheet, { r0: 1, c0: 1, r1: 1, c1: 1 }, 'down');
  assert.equal(shifted.cells[1][1] ?? null, null);
  assert.equal(shifted.cells[2][1], 2);
  const up = shiftCells(cells, sheet, { r0: 1, c0: 1, r1: 1, c1: 1 }, 'up');
  assert.equal(up.cells[1][1], 2);
});

test('subtotals, pivot table and goal seek', () => {
  const { cells, sheet } = build([['Team', 'Sales'], ['a', 10], ['a', 20], ['b', 5], ['=1+1', null]].slice(0, 4));
  const sub = subtotals(cells, sheet, { r0: 0, c0: 0, r1: 3, c1: 1 }, { by: 0, fn: 'sum', cols: [1], label: 'Total', grand: 'Grand Total' });
  assert.equal(sub.groups, 2);
  const out = recalc(sub.cells, sub.sheet.formulas);
  const labels = out.map((r) => r[0]);
  assert.ok(labels.includes('a Total') && labels.includes('b Total') && labels.includes('Grand Total'));
  assert.equal(out[labels.indexOf('a Total')][1], 30);
  assert.equal(out[labels.indexOf('Grand Total')][1], 35);
  const pivot = pivotTable([['Team', 'Month', 'Sales'], ['a', 'Jan', 1], ['a', 'Feb', 2], ['b', 'Jan', 3]], { r0: 0, c0: 0, r1: 3, c1: 2 }, { rows: 0, cols: 1, value: 2, agg: 'sum', total: 'Total', locale: 'en' });
  assert.deepEqual(pivot.names[0], 'Team');
  assert.ok(pivot.names.includes('Jan') && pivot.names.includes('Total'));
  const total = pivot.rows.find((r) => r[0] === 'Total');
  assert.equal(total[total.length - 1], 6);
  const g = build([['x', 'y'], [1, '=A2*A2+3']]);
  const seek = goalSeek(g.cells, g.sheet, { r: 1, c: 1 }, 19, { r: 1, c: 0 });
  assert.ok(seek.ok);
  near(seek.value, 4, 1e-4);
  assert.equal(goalSeek(g.cells, g.sheet, { r: 1, c: 0 }, 5, { r: 1, c: 1 }).reason, 'notFormula');
});

test('formula auditing, filters by condition, protection, cell styles', () => {
  const { sheet } = build([['a', 'b', 'c'], [1, 2, '=A2+B2'], ['=C2*2']]);
  assert.deepEqual(precedents(sheet, 1, 2), [{ r0: 1, c0: 0, r1: 1, c1: 0 }, { r0: 1, c0: 1, r1: 1, c1: 1 }]);
  assert.deepEqual(dependents(sheet, 1, 2), [{ r: 2, c: 0 }]);
  const values = [5, 1, 9, 3, 7];
  const stats = filterStats(values);
  assert.ok(passesFilter({ op: 'top', a: '2' }, 9, '9', stats));
  assert.ok(!passesFilter({ op: 'top', a: '2' }, 5, '5', stats));
  assert.ok(passesFilter({ op: 'aboveAverage' }, 7, '7', stats));
  assert.ok(passesFilter({ op: 'between', a: '2', b: '6' }, 5, '5', stats));
  assert.ok(passesFilter({ op: 'contains', a: 'ap' }, 'Apple', 'Apple', stats));
  assert.equal(FILTER_OPS.length, 17);
  const locked = { ...emptySheet(), protect: { on: true }, formats: { '1,1': { unlocked: true } } };
  assert.ok(lockedAt(locked, 0, 0));
  assert.ok(!lockedAt(locked, 1, 1));
  assert.ok(boxLocked(locked, { r0: 0, c0: 0, r1: 1, c1: 1 }));
  assert.ok(!boxLocked(locked, { r0: 1, c0: 1, r1: 1, c1: 1 }));
  assert.ok(!lockedAt(emptySheet(), 0, 0));
  assert.equal(Object.keys(CELL_STYLES).length, 20);
});

test('xlsx keeps the workbook parts: merges, hidden rows and columns, heights, freeze, names, validation, links, protection, cell styles', async () => {
  const { toXlsx, legacyPasswordHash } = await import('../../src/domain/data/exporters.js');
  const { importData } = await import('../../src/domain/data/importers.js');
  const { createTable } = await import('../../src/domain/data/table.js');
  const { readZip, zipText } = await import('../../src/domain/data/zip.js');
  const table = createTable(['Item', 'Qty', 'Price'], [['a', 2, 10], ['b', 3, 5], ['c', 4, 7], ['d', 1, 1]]);
  const sheet = {
    formulas: {}, widths: {},
    formats: {
      '1,0': { i: true, fs: 14, ff: 'Georgia', color: '#c00000', va: 'top', wrap: true, unlocked: true },
      '2,0': { ind: 2, fill: '#ffee00', bd: 'tblr', bw: 2 },
      '3,2': { align: 'center', va: 'middle', s: true, u: true },
    },
    merges: [{ r0: 1, c0: 1, r1: 2, c1: 2 }],
    hiddenRows: { 3: true }, hiddenCols: { 2: true }, heights: { 1: 40 },
    freeze: { rows: 2, cols: 1 },
    names: { Qty: 'B2:B5', Rate: '0.1' },
    valid: [{ type: 'list', list: 'a,b,c', strict: true, box: { r0: 1, c0: 0, r1: 4, c1: 0 } }, { type: 'whole', op: 'between', a: '1', b: '9', strict: false, msg: 'one to nine', box: { r0: 1, c0: 1, r1: 4, c1: 1 } }],
    links: { '4,0': 'https://example.com', '4,1': 'A1' },
    protect: { on: true, password: 'abc' },
  };
  const bytes = await toXlsx(table, { sheet });
  const files = await readZip(bytes);
  const ws = zipText(files, 'xl/worksheets/sheet1.xml');
  assert.ok(ws.includes('<mergeCell ref="B2:C3"/>') && ws.includes('xSplit="1" ySplit="2"') && ws.includes(`password="${legacyPasswordHash('abc')}"`), 'sheet parts written');
  assert.ok(zipText(files, 'xl/workbook.xml').includes(`<definedName name="Qty" localSheetId="0">'Data'!$B$2:$B$5</definedName>`), 'names written');
  assert.ok(zipText(files, 'xl/worksheets/_rels/sheet1.xml.rels').includes('https://example.com'), 'external link relationship');
  assert.equal(legacyPasswordHash(''), 'CE4B');
  const x = (await importData(bytes, 'x.xlsx')).extras;
  assert.deepEqual(x.merges, sheet.merges);
  assert.deepEqual(x.hiddenRows, { 3: true });
  assert.deepEqual(x.hiddenCols, { 2: true });
  assert.deepEqual(x.heights, { 1: 40 });
  assert.deepEqual(x.freeze, { rows: 2, cols: 1 });
  assert.deepEqual(x.names, { Qty: 'B2:B5', Rate: '0.1' });
  assert.deepEqual(x.links, { '4,0': 'https://example.com', '4,1': 'A1' });
  assert.deepEqual(x.protect, { on: true });
  assert.equal(x.valid.length, 2);
  assert.deepEqual({ type: x.valid[0].type, list: x.valid[0].list, strict: x.valid[0].strict, box: x.valid[0].box }, { type: 'list', list: 'a,b,c', strict: true, box: sheet.valid[0].box });
  assert.deepEqual({ op: x.valid[1].op, a: x.valid[1].a, b: x.valid[1].b, strict: x.valid[1].strict, msg: x.valid[1].msg }, { op: 'between', a: '1', b: '9', strict: false, msg: 'one to nine' });
  assert.deepEqual(x.formats['1,0'], sheet.formats['1,0']);
  assert.deepEqual(x.formats['2,0'], sheet.formats['2,0']);
  assert.deepEqual(x.formats['3,2'], sheet.formats['3,2']);
  assert.equal(normalizeSheet(x).merges.length, 1, 'the program takes the parts as they are');
});
