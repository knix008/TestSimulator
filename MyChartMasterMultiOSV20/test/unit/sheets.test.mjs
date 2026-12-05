// Several sheets in one file (a workbook): each sheet keeps its own table, chart, cell extras and undo history; the
// file keeps them all (.mychart { sheets, activeSheet }).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChartDoc, cleanSheetName } from '../../src/domain/chart/doc.js';
import { createTable, setCell } from '../../src/domain/data/table.js';

const table = (n) => createTable(['Month', 'Sales'], Array.from({ length: n }, (_, i) => [`M${i + 1}`, (i + 1) * 10]));

test('a new chart has one sheet, saved without a sheets list', () => {
  const doc = new ChartDoc({ table: table(3) });
  assert.deepEqual(doc.sheetNames(), ['Sheet1']);
  assert.equal(doc.toJSON().sheets, undefined);
});

test('sheets: add, select, each its own table, chart and undo', () => {
  const doc = new ChartDoc({ table: table(3), chart: { type: 'column', title: 'One' } });
  doc.setTable(setCell(doc.table, 0, 1, 99));
  const i = doc.addPage({ name: 'Second', table: table(5), chart: { type: 'line', title: 'Two' } });
  assert.equal(i, 1);
  assert.equal(doc.activePage, 1);
  assert.equal(doc.table.rows.length, 5);
  assert.equal(doc.chart.type, 'line');
  assert.equal(doc.canUndo(), false, 'the new sheet has its own (empty) history');
  doc.setChart({ title: 'Two!' });
  assert.ok(doc.selectPage(0));
  assert.equal(doc.chart.title, 'One');
  assert.equal(doc.table.rows[0][1], 99);
  assert.ok(doc.undo());
  assert.equal(doc.table.rows[0][1], 10, 'undo works on the sheet shown');
  doc.selectPage(1);
  assert.equal(doc.chart.title, 'Two!', 'the other sheet kept its change');
  assert.ok(doc.undo());
  assert.equal(doc.chart.title, 'Two');
});

test('sheets: unique names, rename, move, duplicate, remove (never the last)', () => {
  const doc = new ChartDoc({ table: table(2) });
  doc.addPage({ name: 'Sheet1' });
  assert.deepEqual(doc.sheetNames(), ['Sheet1', 'Sheet2']);
  assert.equal(doc.renamePage(1, 'sheet1'), false, 'names differ (case aside)');
  assert.ok(doc.renamePage(1, 'Data: 2024/Q1'));
  assert.equal(doc.sheetNames()[1], 'Data 2024 Q1');
  assert.equal(cleanSheetName('a'.repeat(40)).length, 31);
  doc.selectPage(0);
  assert.ok(doc.movePage(0, 1));
  assert.deepEqual(doc.sheetNames(), ['Data 2024 Q1', 'Sheet1']);
  assert.equal(doc.activePage, 1, 'the active sheet moved with its tab');
  const copy = doc.duplicatePage(1);
  assert.equal(doc.sheetNames()[copy], 'Sheet1 (2)');
  assert.equal(doc.table.rows.length, 2);
  assert.ok(doc.removePage(copy));
  assert.ok(doc.removePage(0));
  assert.deepEqual(doc.sheetNames(), ['Sheet1']);
  assert.equal(doc.removePage(0), false);
});

test('sheets are saved and opened again with the sheet that was shown', () => {
  const doc = new ChartDoc({ table: table(2), chart: { type: 'pie' } });
  doc.addPage({ name: 'B', table: table(4), chart: { type: 'bar' }, sheet: { formulas: { '1,1': '=1+1' } } });
  doc.addPage({ name: 'C', table: table(6) });
  doc.selectPage(1);
  const json = JSON.parse(doc.serialize());
  assert.equal(json.sheets.length, 3);
  assert.equal(json.activeSheet, 1);
  assert.equal(json.data.rows.length, 4, 'the top data is the active sheet (older versions open it)');
  const back = ChartDoc.fromJSON(json, { name: 'x.mychart' });
  assert.deepEqual(back.sheetNames(), ['Sheet1', 'B', 'C']);
  assert.equal(back.activePage, 1);
  assert.equal(back.chart.type, 'bar');
  assert.equal(back.sheet.formulas['1,1'], '=1+1');
  assert.equal(back.dirty, false);
  back.selectPage(0);
  assert.equal(back.chart.type, 'pie');
  assert.equal(back.table.rows.length, 2);
});
