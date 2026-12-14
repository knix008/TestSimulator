// Reference operators of formulas (A1:INDEX(…), unions, intersections, @, 3-D and trimmed ranges, R1C1 text in
// INDIRECT, INDEX with 0) and tables (Insert › Table): table references, the total row, rows and columns taken in
// as they are typed, calculated columns, rename, resize, convert to range and the xlsx round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, setWorkbook } from '../../src/domain/data/formula.js';
import { insertCells, deleteCells, recalcSheet, setInput } from '../../src/domain/data/sheet.js';
import {
  afterTableEntry, convertToRange, createTable, formulaTables, renameTable, resizeTable, setTableOptions, setTotalFunction, setTotals, tableAt, tableFormulaForFile, tableFromXml, tableXml,
} from '../../src/domain/data/sheet-tables.js';
import { toXlsx } from '../../src/domain/data/exporters.js';
import { importData } from '../../src/domain/data/importers.js';
import { readZip, zipText } from '../../src/domain/data/zip.js';
import { tableFromCells, sheetCells } from '../../src/domain/data/sheet.js';

const S1 = [['Item', 'Qty', 'Price'], ['a', 2, 10], ['b', 3, 20], ['c', 4, 30], ['Total', null, null], [null, null, null]];
const BOOK = { SHEET1: S1, SHEET2: [[1, 2], [3, 4]], SHEET3: [[10, 20], [30, 40]] };
const withBook = (fn, tables = []) => {
  setWorkbook((n) => BOOK[String(n).toUpperCase()] ?? null, () => ({ names: ['Sheet1', 'Sheet2', 'Sheet3'], current: 0, tables }));
  try { return fn(); } finally { setWorkbook(null, null); }
};
const run = (f, at = { r: 2, c: 4 }) => {
  const v = evaluate(f, { get: (r, c) => S1[r]?.[c] ?? null, bounds: () => ({ rows: 6, cols: 3 }), at, array: true });
  return v?.values ?? v?.error ?? v;
};

test('reference operators: range of a function, union, intersection, @, 3-D, trimmed', () => withBook(() => {
  assert.equal(run('=SUM(INDEX(B2:C4,0,2))'), 60, 'INDEX row 0: the whole column');
  assert.deepEqual(run('=INDEX(B2:C4,2,0)'), [[3, 20]]);
  assert.equal(run('=SUM(B2:INDEX(B2:B4,2))'), 5);
  assert.equal(run('=ROW(INDEX(B2:B4,3))'), 4);
  assert.equal(run('=SUM((B2:B3,C2:C3))'), 35);
  assert.equal(run('=AREAS((B2,C3,A1:A2))'), 3);
  assert.equal(run('=INDEX((B2:B4,C2:C4),2,1,2)'), 20);
  assert.equal(run('=B2:B4 A3:C3'), 3);
  assert.equal(run('=B2 C3'), '#NULL!');
  assert.equal(run('=@B2:B4'), 3, 'the cell in the formula row');
  assert.equal(run('=SUM(Sheet2:Sheet3!A1)'), 11);
  assert.equal(run('=SUM(Sheet2:Sheet3!A1:B2)'), 110);
  assert.equal(run("=SUM('Sheet2:Sheet3'!B2)"), 44);
  assert.equal(run('=ROWS(A1:.C9)'), 5, 'blank rows at the end left out');
  assert.equal(run('=SUM(B:.B)'), 9);
  assert.equal(run('=INDIRECT("Sheet2!B2")'), 4);
  assert.equal(run('=INDIRECT("R2C2",FALSE)'), 2);
  assert.equal(run('=SUM(OFFSET(Sheet2!A1,0,0,2,2))'), 10);
  assert.equal(run('=SUM([Other.xlsx]Sheet1!A1)'), '#REF!');
}));

test('table references: columns, specials, this row, a table name alone', () => withBook(() => {
  assert.equal(run('=SUM(Sales[Qty])'), 9);
  assert.equal(run('=SUM(Sales[[Qty]:[Price]])'), 69);
  assert.equal(run('=Sales[@Price]*2'), 40);
  assert.equal(run('=[@Qty]*[@Price]', { r: 2, c: 2 }), 60);
  assert.equal(run('=Sales[[#Headers],[Price]]'), 'Price');
  assert.equal(run('=ROWS(Sales[#All])'), 5);
  assert.equal(run('=ROWS(Sales)'), 3);
  assert.deepEqual(run('=Sales[#Totals]'), [['Total', null, null]]);
  assert.equal(run('=SUM(Sales[Nope])'), '#REF!');
  assert.equal(run('=Sales[[#This Row],[Qty]]', { r: 3, c: 4 }), 4);
}, [{ name: 'Sales', r0: 0, c0: 0, r1: 4, c1: 2, totals: true }]));

test('tables: created, columns and rows taken in, calculated columns, total row, rename, convert', () => {
  let sheetNow = null;
  setWorkbook(() => null, () => ({ names: ['Sheet1'], current: 0, tables: formulaTables(sheetNow) }));
  try {
    const cells = [['Item', 'Qty', 'Price'], ['a', 2, 10], ['b', 3, 20], ['c', 4, 30]];
    const made = createTable(cells, null, { r0: 0, c0: 0, r1: 3, c1: 2 });
    assert.equal(made.table.name, 'Table1');
    assert.equal(made.sheet.formats['0,0'].b, true, 'header row styled');
    assert.equal(createTable(made.cells, made.sheet, { r0: 2, c0: 1, r1: 5, c1: 4 }).error, 'overlap');
    sheetNow = made.sheet;
    let y = afterTableEntry(setInput(made.cells, made.sheet, 0, 3, 'Amount'), 0, 3, 'Amount');
    assert.equal(y.sheet.tables[0].c1, 3, 'a column typed beside the table joins it');
    sheetNow = y.sheet;
    y = afterTableEntry(setInput(y.cells, y.sheet, 1, 3, '=[@Qty]*[@Price]'), 1, 3, '=[@Qty]*[@Price]');
    sheetNow = y.sheet;
    y = { cells: recalcSheet(y.cells, y.sheet), sheet: y.sheet };
    assert.deepEqual(y.cells.map((r) => r[3]), ['Amount', 20, 60, 120], 'calculated column fills');
    y = afterTableEntry(setInput(y.cells, y.sheet, 4, 0, 'd'), 4, 0, 'd');
    y = setInput(y.cells, y.sheet, 4, 1, '5');
    y = setInput(y.cells, y.sheet, 4, 2, '40');
    sheetNow = y.sheet;
    y = { cells: recalcSheet(y.cells, y.sheet), sheet: y.sheet };
    assert.equal(y.sheet.tables[0].r1, 4, 'a row typed under the table joins it');
    assert.equal(y.cells[4][3], 200, 'the new row gets the calculated column');
    let z = setTotals(y.cells, y.sheet, 'Table1', true);
    sheetNow = z.sheet;
    z = { ...z, cells: recalcSheet(z.cells, z.sheet) };
    assert.equal(z.cells[5][0], 'Total');
    assert.equal(z.cells[5][3], 400);
    let w = setTotalFunction(z.cells, z.sheet, 'Table1', 'Qty', 'average');
    sheetNow = w.sheet;
    assert.equal(recalcSheet(w.cells, w.sheet)[5][1], 3.5);
    const opts = setTableOptions(w.cells, w.sheet, 'Table1', { bandedCols: true, banded: false, style: 'green' });
    assert.equal(opts.sheet.formats['1,1'].fill, '#e2efda', 'banded columns, green');
    const rn = renameTable(w.cells, w.sheet, 'Table1', 'Sales');
    assert.equal(rn.sheet.formulas['5,3'], '=SUBTOTAL(109,Sales[Amount])');
    assert.equal(renameTable(w.cells, w.sheet, 'Table1', 'A1').error, 'name');
    assert.equal(tableFormulaForFile('=[@Qty]*2+SUM(Sales[Qty])', rn.sheet, 2, 3), '=Sales[[#This Row],[Qty]]*2+SUM(Sales[Qty])');
    const cv = convertToRange(rn.cells, rn.sheet, 'Sales');
    assert.equal(cv.sheet.formulas['2,3'], '=$B3*$C3');
    assert.equal(cv.sheet.formulas['5,3'], '=SUBTOTAL(109,$D$2:$D$5)');
    assert.equal(cv.sheet.tables, undefined);
    const ins = insertCells(rn.cells, rn.sheet, 'row', 2, 2);
    assert.equal(ins.sheet.tables[0].r1, 7, 'rows inserted inside widen it');
    assert.equal(deleteCells(rn.cells, rn.sheet, 'row', 0, 1).sheet.tables, undefined, 'header row gone: the table goes');
    const rs = resizeTable(rn.cells, rn.sheet, 'Sales', { r0: 0, c0: 0, r1: 5, c1: 4 });
    assert.equal(rs.cells[0][4], 'Column5');
    assert.equal(resizeTable(rn.cells, rn.sheet, 'Sales', { r0: 1, c0: 0, r1: 5, c1: 3 }).error, 'header');
    assert.equal(tableAt(rn.sheet, 3, 2).name, 'Sales');
  } finally { setWorkbook(null, null); }
});

test('tables go into xlsx (table parts, file-form references) and come back', async () => {
  const cells = [['Item', 'Qty', 'Price', 'Amount'], ['a', 2, 10, null], ['b', 3, 20, null]];
  const made = createTable(cells, null, { r0: 0, c0: 0, r1: 2, c1: 3 }, { name: 'Sales', style: 'orange' });
  const s = made.sheet;
  s.formulas['1,3'] = '=[@Qty]*[@Price]';
  s.formulas['2,3'] = '=[@Qty]*[@Price]';
  const tot = setTotals(made.cells, s, 'Sales', true);
  const table = tableFromCells(tot.cells, tot.sheet);
  const bytes = await toXlsx(table, { sheet: tot.sheet });
  const files = await readZip(bytes);
  const part = zipText(files, 'xl/tables/table1.xml');
  assert.match(part, /name="Sales"[^>]*ref="A1:D4"[^>]*totalsRowCount="1"/);
  assert.match(part, /TableStyleMedium3/);
  assert.match(part, /<calculatedColumnFormula>Sales\[\[#This Row\],\[Qty\]\]\*Sales\[\[#This Row\],\[Price\]\]<\/calculatedColumnFormula>/);
  assert.match(zipText(files, 'xl/worksheets/sheet1.xml'), /<tableParts count="1">/);
  assert.match(zipText(files, '[Content_Types].xml'), /\/xl\/tables\/table1\.xml/);
  const back = await importData(bytes, 'x.xlsx');
  const t = back.extras.tables[0];
  assert.deepEqual({ name: t.name, r0: t.r0, c0: t.c0, r1: t.r1, c1: t.c1, style: t.style, totals: t.totals }, { name: 'Sales', r0: 0, c0: 0, r1: 3, c1: 3, style: 'orange', totals: true });
  assert.equal(back.extras.formulas['1,3'], '=Sales[[#This Row],[Qty]]*Sales[[#This Row],[Price]]');
  const xml = tableXml(t, sheetCells(back.table), 1);
  assert.deepEqual(tableFromXml(xml).totalFns, t.totalFns);
});

test('more cell formats and iterative calculation go into xlsx and come back', async () => {
  const cells = [['A', 'B'], ['x', 1], [null, null]];
  const sheet = { formulas: { '2,1': '=B3*0.5+10' }, formats: { '1,0': { u2: true, sup: true, align: 'distributed', shrink: true }, '1,1': { sub: true, align: 'justify', fhidden: true } }, widths: {}, calc: { iterate: true, max: 50, change: 0.01 } };
  const calc = recalcSheet(cells, sheet);
  assert.ok(Math.abs(calc[2][1] - 20) < 0.05, `loop worked out: ${calc[2][1]}`);
  const bytes = await toXlsx(tableFromCells(calc, sheet), { sheet });
  const files = await readZip(bytes);
  assert.match(zipText(files, 'xl/workbook.xml'), /<calcPr [^>]*iterate="1" iterateCount="50" iterateDelta="0.01"/);
  const styles = zipText(files, 'xl/styles.xml');
  assert.match(styles, /<u val="double"\/>/);
  assert.match(styles, /<vertAlign val="superscript"\/>/);
  assert.match(styles, /horizontal="distributed"[^>]*shrinkToFit="1"/);
  assert.match(styles, /<protection hidden="1"\/>/);
  const back = (await importData(bytes, 'x.xlsx')).extras;
  const a = back.formats['1,0'];
  const b = back.formats['1,1'];
  assert.deepEqual({ u2: a.u2, sup: a.sup, align: a.align, shrink: a.shrink }, { u2: true, sup: true, align: 'distributed', shrink: true });
  assert.deepEqual({ sub: b.sub, align: b.align, fhidden: b.fhidden }, { sub: true, align: 'justify', fhidden: true });
  assert.deepEqual(back.calc, { iterate: true, max: 50, change: 0.01 });
});
