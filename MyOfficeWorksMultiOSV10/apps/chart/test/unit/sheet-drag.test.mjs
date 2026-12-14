// Cells dragged by the edge of the selection (src/domain/data/sheet-drag.js): moved with the formulas that read
// them following, written over cells gone (#REF!), copied like a paste, put in between with the cells there making
// room and the place they left closing — down and to the right; notes and formats go with their cells. Also the
// formula rewrite it rests on and the dropped files' picture types.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropBlock, dropOverwrites, moveCells } from '../../src/domain/data/sheet-drag.js';
import { remapFormula } from '../../src/domain/data/formula.js';
import { emptySheet, recalcSheet } from '../../src/domain/data/sheet.js';
import { dropPoint, imageType } from '../../src/ui/dropfiles.js';

const CELLS = [['A', 'B', 'C'], [1, 2, null], [3, 4, null], [5, 6, null]];
const SHEET = { ...emptySheet(), formulas: { '1,2': '=A2+B2', '3,2': '=SUM(A2:A3)' }, formats: { '1,0': { b: true } }, notes: { '1,0': 'first' } };
const start = () => recalcSheet(CELLS, SHEET);
const col = (cells, c, rows) => rows.map((r) => cells[r]?.[c] ?? null);

test('a block moved: its cells and parts go, formulas that read it follow', () => {
  const out = dropBlock(start(), SHEET, { r0: 1, r1: 2, c0: 0, c1: 0 }, { r: 5, c: 0 });
  assert.deepEqual(col(out.cells, 0, [1, 2, 5, 6]), [null, null, 1, 3]);
  assert.deepEqual(out.sheet.formulas, { '1,2': '=A6+B2', '3,2': '=SUM(A6:A7)' });
  assert.equal(out.cells[1][2], 3, 'C2 = A6 + B2 = 1 + 2');
  assert.equal(out.cells[3][2], 4, 'SUM(A6:A7) = 1 + 3');
  assert.deepEqual(out.sheet.notes, { '5,0': 'first' });
  assert.deepEqual(out.sheet.formats, { '5,0': { b: true } });
  assert.deepEqual(out.box, { r0: 5, c0: 0, r1: 6, c1: 0 });
  // A block reading itself keeps doing so.
  const self = moveCells(start(), SHEET, { r0: 1, r1: 1, c0: 0, c1: 2 }, { r: 8, c: 3 });
  assert.equal(self.sheet.formulas['8,5'], '=D9+E9');
  assert.equal(self.cells[8][5], 3);
});

test('a block moved onto cells: those are gone, a reference to one becomes #REF!', () => {
  const sheet = { ...SHEET, formulas: { ...SHEET.formulas, '5,0': '=A3*10' } };
  const out = dropBlock(recalcSheet(CELLS, sheet), sheet, { r0: 1, r1: 1, c0: 0, c1: 0 }, { r: 2, c: 0 });
  assert.equal(out.cells[2][0], 1);
  assert.equal(out.sheet.formulas['5,0'], '=#REF!*10');
  assert.equal(dropOverwrites(start(), SHEET, { r0: 1, r1: 1, c0: 0, c1: 0 }, { r: 2, c: 0 }), true, 'asked first');
  assert.equal(dropOverwrites(start(), SHEET, { r0: 2, r1: 3, c0: 0, c1: 0 }, { r: 3, c: 0 }), false, 'its own cells do not count when moved');
  assert.equal(dropOverwrites(start(), SHEET, { r0: 2, r1: 3, c0: 0, c1: 0 }, { r: 3, c: 0 }, { copy: true }), true, 'they do when copied');
  assert.equal(dropOverwrites(start(), SHEET, { r0: 1, r1: 1, c0: 0, c1: 0 }, { r: 9, c: 0 }), false);
});

test('Ctrl: a copy, formulas copied like a paste, the block stays', () => {
  const out = dropBlock(start(), SHEET, { r0: 1, r1: 1, c0: 0, c1: 2 }, { r: 5, c: 0 }, { copy: true });
  assert.deepEqual(out.cells[1], [1, 2, 3]);
  assert.deepEqual(out.cells[5], [1, 2, 3]);
  assert.equal(out.sheet.formulas['5,2'], '=A6+B6');
  assert.equal(out.sheet.formulas['1,2'], '=A2+B2');
});

test('Shift: put in between, down and up and to the right, references follow', () => {
  const down = dropBlock(start(), SHEET, { r0: 1, r1: 1, c0: 0, c1: 2 }, { r: 4, c: 0 }, { insert: 'down' });
  assert.deepEqual(col(down.cells, 0, [1, 2, 3]), [3, 5, 1]);
  assert.equal(down.sheet.formulas['3,2'], '=A4+B4', 'the moved row reads itself');
  assert.equal(down.cells[3][2], 3);
  assert.equal(down.cells[2][2], 9, 'SUM over the cells it read: 1 + 3 (+ 5 now between them)');
  assert.deepEqual(down.box, { r0: 3, c0: 0, r1: 3, c1: 2 });
  const up = dropBlock(start(), SHEET, { r0: 3, r1: 3, c0: 0, c1: 2 }, { r: 1, c: 0 }, { insert: 'down' });
  assert.deepEqual(col(up.cells, 0, [1, 2, 3]), [5, 1, 3]);
  assert.equal(up.sheet.formulas['1,2'], '=SUM(A3:A4)');
  assert.equal(up.cells[1][2], 4);
  const right = dropBlock(start(), SHEET, { r0: 0, r1: 3, c0: 0, c1: 0 }, { r: 0, c: 2 }, { insert: 'right' });
  assert.deepEqual(right.cells[0], ['B', 'A', 'C']);
  assert.equal(right.sheet.formulas['1,2'], '=B2+A2');
  assert.deepEqual(right.sheet.notes, { '1,1': 'first' });
  const copy = dropBlock(start(), SHEET, { r0: 1, r1: 1, c0: 0, c1: 2 }, { r: 3, c: 0 }, { insert: 'down', copy: true });
  assert.deepEqual(col(copy.cells, 0, [1, 2, 3, 4]), [1, 3, 1, 5]);
  assert.equal(copy.sheet.formulas['4,2'], '=SUM(A2:A3)', 'the row made room for the copy');
});

test('the formula rewrite of moved cells, and the dropped files', () => {
  const place = (r, c) => (r === 1 && c === 0 ? { r: 4, c: 2 } : r === 2 && c === 0 ? null : { r, c });
  assert.equal(remapFormula('=A2+A3+B2', place), '=C5+#REF!+B2');
  assert.equal(remapFormula('=SUM(A2:A3)', place), '=SUM(C5:A3)', 'a gone end of a range stays');
  assert.equal(remapFormula('=Other!A2+$A$2', place), '=Other!A2+$C$5', 'other sheets stay; $ follows too');
  assert.equal(imageType('C:\\pics\\a.PNG'), 'image/png');
  assert.equal(imageType('/x/b.svg'), 'image/svg+xml');
  assert.equal(imageType('table.csv'), null);
  globalThis.devicePixelRatio = 1.5;
  assert.deepEqual(dropPoint({ x: 300, y: 150 }), { x: 200, y: 100 });
  assert.equal(dropPoint(null), null);
  delete globalThis.devicePixelRatio;
});
