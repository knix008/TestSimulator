// More spreadsheet tools in the data editor (domain/data/sheet-tools.js): borders, conditional formatting, table styles,
// remove duplicates, text tools, text to columns, transposed paste — and borders through .xlsx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  borderBox, borderShadow, clearCond, condBox, condStats, condStyle, hasCond, removeDuplicates, tableStyleBox, textToColumns, transformText, transposeBlock,
} from '../../src/domain/data/sheet-tools.js';
import { copyBlock, normalizeSheet, pasteBlock, shiftSheet } from '../../src/domain/data/sheet.js';
import { createTable } from '../../src/domain/data/table.js';
import { toXlsx } from '../../src/domain/data/exporters.js';
import { readZip, zipText } from '../../src/domain/data/zip.js';

const box = (r0, c0, r1, c1) => ({ r0, c0, r1, c1 });

test('borders: all, outline, one edge, thick bottom and none', () => {
  const all = borderBox(null, box(1, 0, 2, 1), 'all');
  assert.deepEqual(Object.values(all.formats).map((f) => f.bd), ['tblr', 'tblr', 'tblr', 'tblr']);
  const outline = borderBox(null, box(1, 0, 2, 1), 'outline');
  assert.deepEqual(outline.formats, { '1,0': { bd: 'tl' }, '1,1': { bd: 'tr' }, '2,0': { bd: 'bl' }, '2,1': { bd: 'br' } });
  const top = borderBox(outline, box(2, 0, 2, 1), 'top');
  assert.equal(top.formats['2,0'].bd, 'tbl', 'a side is added to what is there');
  const thick = borderBox(null, box(1, 0, 1, 0), 'thickBottom');
  assert.deepEqual(thick.formats['1,0'], { bd: 'b', bw: 2 });
  assert.match(borderShadow(thick.formats['1,0'], '#000'), /inset 0 -2px 0 #000/);
  const none = borderBox(all, box(1, 0, 2, 1), 'none');
  assert.deepEqual(none.formats, {});
  // Borders are formats: they move with inserted rows like any format.
  assert.equal(shiftSheet(all, { axis: 'row', at: 1, count: 1 }).formats['3,0'].bd, 'tblr');
});

test('conditional formats: data bars, colour scales, highlight rules, clearing', () => {
  const cells = [['n', 'v'], ['a', 10], ['b', 20], ['c', 30], ['d', 20], ['e', -5]];
  const sheet = condBox(null, box(0, 1, 5, 1), 'bar', { id: 'g1' });
  assert.equal(sheet.formats['0,1'], undefined, 'the header row gets no rule');
  assert.ok(hasCond(sheet));
  const stats = condStats(cells, sheet).g1;
  assert.equal(stats.min, -5);
  assert.equal(stats.max, 30);
  assert.equal(stats.avg, 15);
  assert.equal(condStyle({ k: 'bar' }, 30, stats).bar, 1);
  assert.ok(condStyle({ k: 'bar' }, 10, stats).bar < condStyle({ k: 'bar' }, 20, stats).bar);
  assert.equal(condStyle({ k: 'scale' }, 30, stats).fill, '#63be7b', 'the largest value is green');
  assert.equal(condStyle({ k: 'scale' }, -5, stats).fill, '#f8696b', 'the smallest value is red');
  assert.ok(condStyle({ k: 'above' }, 20, stats));
  assert.equal(condStyle({ k: 'above' }, 10, stats), null);
  assert.ok(condStyle({ k: 'below' }, 10, stats));
  assert.ok(condStyle({ k: 'dup' }, 20, stats));
  assert.equal(condStyle({ k: 'dup' }, 10, stats), null);
  assert.ok(condStyle({ k: 'unique' }, 10, stats));
  assert.equal(condStyle({ k: 'neg' }, -5, stats).color, '#c00000');
  assert.ok(condStyle({ k: 'top' }, -5, stats), 'with fewer than 10 values every value is in the top 10');
  assert.equal(condStyle({ k: 'bar' }, 'text', stats), null);
  const partly = clearCond(sheet, box(1, 1, 2, 1));
  assert.equal(partly.formats['1,1'], undefined);
  assert.ok(partly.formats['3,1'].cf);
  assert.equal(hasCond(clearCond(sheet)), false);
  // Kept through .mychart (normalizeSheet) like other formats.
  assert.deepEqual(normalizeSheet(sheet).formats['2,1'].cf, { k: 'bar', g: 'g1' });
});

test('format as table: header, banded rows and borders', () => {
  const s = tableStyleBox(null, box(0, 0, 3, 1), 'green');
  assert.deepEqual(s.formats['0,0'], { fill: '#548235', color: '#ffffff', b: true, bd: 'tblr' });
  assert.deepEqual(s.formats['1,0'], { bd: 'tblr' });
  assert.deepEqual(s.formats['2,0'], { fill: '#e2efda', bd: 'tblr' });
});

test('remove duplicates: later repeats go, case and spaces ignored, the header row stays', () => {
  const cells = [['name', 'n'], ['x', 1], ['X ', 1], ['y', 2], ['x', 1], ['x', 3]];
  const out = removeDuplicates(cells, null, box(0, 0, 5, 1));
  assert.equal(out.removed, 2);
  assert.deepEqual(out.cells.slice(0, 4), [['name', 'n'], ['x', 1], ['y', 2], ['x', 3]]);
  assert.deepEqual(out.cells.slice(4), [[null, null], [null, null]]);
  const byName = removeDuplicates(cells, null, box(1, 0, 5, 1), [0]);
  assert.equal(byName.removed, 3);
});

test('text tools: trim, case, numbers read again', () => {
  const cells = [['  head  '], ['  a  b '], [' 12 '], ['hello WORLD'], [5]];
  const trimmed = transformText(cells, null, box(0, 0, 4, 0), 'trim');
  assert.deepEqual(trimmed.cells.map((r) => r[0]), ['head', 'a b', 12, 'hello WORLD', 5]);
  assert.equal(transformText(cells, null, box(3, 0, 3, 0), 'upper').cells[3][0], 'HELLO WORLD');
  assert.equal(transformText(cells, null, box(3, 0, 3, 0), 'lower').cells[3][0], 'hello world');
  assert.equal(transformText(cells, null, box(3, 0, 3, 0), 'proper').cells[3][0], 'Hello World');
  assert.equal(transformText(cells, { formulas: { '1,0': '=1' }, formats: {}, widths: {} }, box(1, 0, 1, 0), 'trim').changed, 0, 'formula cells stay');
});

test('text to columns: split into the cells to the right', () => {
  const out = textToColumns([['full'], ['Kim,Seoul,30'], ['Lee,Busan'], [7]], null, box(1, 0, 3, 0), ',');
  assert.equal(out.cols, 3);
  assert.deepEqual(out.cells, [['full'], ['Kim', 'Seoul', 30], ['Lee', 'Busan'], [7]]);
  const spaces = textToColumns([['h'], ['a  b   c']], null, box(1, 0, 1, 0), ' ');
  assert.deepEqual(spaces.cells[1], ['a', 'b', 'c']);
});

test('transposed paste: rows become columns, formats follow', () => {
  const cells = [['h1', 'h2', 'h3'], [1, 2, 3], [4, 5, 6]];
  const block = copyBlock(cells, { formulas: {}, formats: { '1,2': { b: true } }, widths: {} }, box(1, 0, 2, 2));
  const turned = transposeBlock(block);
  assert.equal(turned.rows, 3);
  assert.equal(turned.cols, 2);
  assert.deepEqual(turned.values, [[1, 4], [2, 5], [3, 6]]);
  assert.deepEqual(turned.formats, { '2,0': { b: true } });
  const out = pasteBlock([['a', 'b'], [], [], []], null, turned, { r0: 1, c0: 0 });
  assert.deepEqual(out.cells.slice(1, 4), [[1, 4], [2, 5], [3, 6]]);
});

test('xlsx: borders are written as cell styles; conditional formats are not', async () => {
  const t = createTable(['A', 'B'], [['x', 1], ['y', 2]]);
  const sheet = condBox(borderBox(null, box(1, 0, 2, 1), 'outline'), box(1, 1, 2, 1), 'bar');
  const files = await readZip(await toXlsx(t, { sheet }));
  const styles = zipText(files, 'xl/styles.xml');
  assert.match(styles, /<borders count="[2-9]">/);
  assert.match(styles, /<left style="thin">/);
  assert.match(styles, /applyBorder="1"/);
  assert.doesNotMatch(styles, /cf/);
});
