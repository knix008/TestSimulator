// Paste special, outlines, Flash Fill, Go To Special, F4, text orientation (src/domain/data/sheet-more.js) and the
// newer conditional formats (icon sets, value and formula rules) of sheet-tools.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyBlock, insertCells, deleteCells, normalizeSheet, emptySheet, textBlock } from '../../src/domain/data/sheet.js';
import { clearOutline, cycleReference, flashFill, groupLines, orientBox, orientationStyle, outlineGroups, pasteSpecial, specialCells, toggleDetail, ungroupLines } from '../../src/domain/data/sheet-more.js';
import { condBox, condStats, condStyle } from '../../src/domain/data/sheet-tools.js';

const split = (text, d) => text.split(/\r?\n/).map((l) => l.split(d));

test('paste special: operations, skip blanks, transpose, formats only', () => {
  const cells = [['a', 'b'], [10, 20], [5, null], ['x', 1]];
  const sheet = { formulas: { '3,1': '=B2+1' }, formats: { '1,0': { b: true, bd: 'tblr' } }, widths: {} };
  const block = textBlock('2\t3\n\t4', split);
  const add = pasteSpecial(cells, sheet, block, { r0: 1, c0: 0 }, { what: 'values', op: 'add' });
  assert.deepEqual([add.cells[1][0], add.cells[1][1], add.cells[2][0], add.cells[2][1]], [12, 23, 5, 4]);
  assert.equal(add.sheet.formats['1,0'].b, true, 'values keep the formats underneath');
  const mul = pasteSpecial(cells, sheet, textBlock('2\t2', split), { r0: 3, c0: 0 }, { what: 'values', op: 'multiply' });
  assert.equal(mul.cells[3][0], 'x', 'text underneath stays');
  assert.equal(mul.sheet.formulas['3,1'], '=(B2+1)*2');
  assert.equal(mul.cells[3][1], 42);
  const skip = pasteSpecial(cells, sheet, textBlock('7\t\n\t8', split), { r0: 1, c0: 0 }, { skipBlanks: true });
  assert.deepEqual([skip.cells[1][0], skip.cells[1][1], skip.cells[2][0], skip.cells[2][1]], [7, 20, 5, 8]);
  const tr = pasteSpecial(cells, sheet, textBlock('1\t2\t3', split), { r0: 1, c0: 3 }, { transpose: true });
  assert.deepEqual([tr.cells[1][3], tr.cells[2][3], tr.cells[3][3]], [1, 2, 3]);
  const fmts = pasteSpecial(cells, sheet, copyBlock(cells, sheet, { r0: 1, c0: 0, r1: 1, c1: 0 }), { r0: 2, c0: 1 }, { what: 'formats' });
  assert.equal(fmts.sheet.formats['2,1'].b, true);
  assert.equal(fmts.cells[2][1], null);
  const noBorders = pasteSpecial(cells, sheet, copyBlock(cells, sheet, { r0: 1, c0: 0, r1: 1, c1: 0 }), { r0: 2, c0: 1 }, { what: 'allExceptBorders' });
  assert.equal(noBorders.sheet.formats['2,1'].b, true);
  assert.equal(noBorders.sheet.formats['2,1'].bd, undefined);
  const div = pasteSpecial(cells, sheet, textBlock('0', split), { r0: 1, c0: 0 }, { what: 'values', op: 'divide' });
  assert.equal(String(div.cells[1][0]?.error ?? div.cells[1][0]), '#DIV/0!');
});

test('outline: group, nest, hide and show detail, shift with inserted rows, save', () => {
  let s = groupLines(emptySheet(), 'row', 2, 6);
  s = groupLines(s, 'row', 3, 4);
  assert.deepEqual(outlineGroups(s, 'row').map((g) => [g.a, g.b, g.level]), [[2, 6, 1], [3, 4, 2]]);
  s = toggleDetail(s, 'row', 3, true).sheet;
  assert.deepEqual(Object.keys(s.hiddenRows), ['3', '4']);
  s = toggleDetail(s, 'row', 0, true, { a: 2, b: 6 }).sheet;
  assert.equal(Object.keys(s.hiddenRows).length, 5);
  s = toggleDetail(s, 'row', 0, false, { a: 2, b: 6 }).sheet;
  assert.deepEqual(Object.keys(s.hiddenRows), ['3', '4'], 'the inner group stays collapsed');
  const kept = normalizeSheet(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(kept.outline.rows, [[2, 6], [3, 4]]);
  const cells = Array.from({ length: 10 }, (_, r) => [r]);
  const ins = insertCells(cells, s, 'row', 1, 2);
  assert.deepEqual(ins.sheet.outline.rows, [[4, 8], [5, 6]]);
  const del = deleteCells(cells, s, 'row', 3, 2);
  assert.deepEqual(del.sheet.outline.rows, [[2, 4]]);
  s = ungroupLines(s, 'row', 3, 4);
  assert.deepEqual(s.outline.rows, [[2, 6]]);
  assert.equal(s.hiddenRows, undefined);
  for (let i = 0; i < 7; i++) s = groupLines(s, 'col', 1, 9 - i);
  assert.equal(groupLines(s, 'col', 1, 2), null, 'eight levels');
  assert.equal(clearOutline(s).outline, undefined);
});

test('flash fill: names, initials, e-mails, case', () => {
  const people = [['Name', 'Out'], ['John Smith', 'J. Smith'], ['Mary Jones', null], ['Ann Lee', null]];
  const out = flashFill(people, 1, 1, 3);
  assert.deepEqual([out.cells[2][1], out.cells[3][1]], ['M. Jones', 'A. Lee']);
  const mail = [['First', 'Last', 'Mail'], ['John', 'Smith', 'john.smith@corp.com'], ['Mary', 'Jones', null]];
  assert.equal(flashFill(mail, 2, 1, 2).cells[2][2], 'mary.jones@corp.com');
  const upper = [['Code', 'Out'], ['ab-12', 'AB'], ['cd-34', null]];
  assert.equal(flashFill(upper, 1, 1, 2).cells[2][1], 'CD');
  const two = [['Full', 'Last'], ['Kim Min Su', 'Su'], ['Lee Ji', null]];
  assert.equal(flashFill(two, 1, 1, 2).cells[2][1], 'Ji', 'the last word, counted from the end');
  assert.equal(flashFill([['a', 'b'], ['x', null]], 1, 1, 1), null, 'no example');
});

test('go to special, F4 and text orientation', () => {
  const cells = [['a', 'b'], [1, null], ['t', 3]];
  const sheet = { formulas: { '2,1': '=A2+2' }, formats: {}, widths: {}, notes: { '1,0': 'hi' } };
  const box = { r0: 1, r1: 2, c0: 0, c1: 1 };
  assert.deepEqual(specialCells(cells, sheet, box, 'blanks'), [{ r: 1, c: 1 }]);
  assert.deepEqual(specialCells(cells, sheet, box, 'formulas'), [{ r: 2, c: 1 }]);
  assert.deepEqual(specialCells(cells, sheet, box, 'numbers'), [{ r: 1, c: 0 }]);
  assert.deepEqual(specialCells(cells, sheet, box, 'text'), [{ r: 2, c: 0 }]);
  assert.deepEqual(specialCells(cells, sheet, box, 'notes'), [{ r: 1, c: 0 }]);
  let f = { text: '=SUM(A1:B2)+C3', caret: 7 };
  const seen = [];
  for (let i = 0; i < 4; i++) { f = cycleReference(f.text, f.caret); seen.push(f.text); }
  assert.deepEqual(seen, ['=SUM($A$1:$B$2)+C3', '=SUM(A$1:B$2)+C3', '=SUM($A1:$B2)+C3', '=SUM(A1:B2)+C3']);
  assert.deepEqual(cycleReference('=A1+C3', 6), { text: '=A1+$C$3', caret: 8 });
  assert.equal(cycleReference('=Sheet2!B2', 10).text, '=Sheet2!$B$2');
  assert.equal(cycleReference('hello', 2).text, 'hello');
  const o = orientBox(emptySheet(), { r0: 1, r1: 1, c0: 0, c1: 1 }, 90);
  assert.equal(o.formats['1,1'].rot, 90);
  assert.match(orientationStyle(90), /rotate\(-90deg\)/);
  assert.match(orientationStyle('v'), /vertical/);
  assert.equal(orientBox(o, { r0: 1, r1: 1, c0: 0, c1: 1 }, null).formats['1,1'], undefined);
});

test('conditional formats: icon sets, value rules, formula rules', () => {
  const cells = [['v'], [1], [5], [9], ['apple']];
  let s = condBox(emptySheet(), { r0: 1, r1: 3, c0: 0, c1: 0 }, 'arrows');
  let st = condStats(cells, s);
  const g = s.formats['1,0'].cf.g;
  assert.equal(condStyle(s.formats['3,0'].cf, 9, st[g]).icon, '▲');
  assert.equal(condStyle(s.formats['1,0'].cf, 1, st[g]).icon, '▼');
  s = condBox(emptySheet(), { r0: 1, r1: 4, c0: 0, c1: 0 }, 'rule', { extra: { op: 'between', a: '4', b: '6', style: 'good' } });
  st = condStats(cells, s);
  const rule = s.formats['2,0'].cf;
  assert.equal(condStyle(rule, 5, st[rule.g]).fill, '#c6efce');
  assert.equal(condStyle(rule, 9, st[rule.g]), null);
  const text = { k: 'rule', op: 'contains', a: 'PP', style: 'redText' };
  assert.equal(condStyle(text, 'apple', {}).color, '#c00000');
  s = condBox(emptySheet(), { r0: 1, r1: 3, c0: 0, c1: 0 }, 'rule', { extra: { op: 'formula', a: '=A2>4', style: 'bad' } });
  st = condStats(cells, s);
  const fr = s.formats['1,0'].cf;
  assert.equal(condStyle(fr, 1, st[fr.g], { r: 1, c: 0 }), null);
  assert.ok(condStyle(fr, 5, st[fr.g], { r: 2, c: 0 }));
  assert.ok(condStyle(fr, 9, st[fr.g], { r: 3, c: 0 }));
});
