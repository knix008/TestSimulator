import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/part.js';
import {
  SHEET_TYPE, setCell, setCells, setAlias, setStyle, insertRows, removeRows, insertColumns, removeColumns,
  cellsToCsv, csvToCells, parseDelimited, cellDisplay, sheetValue, asCell, cellsInRange,
} from '../../src/wb/spreadsheet.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';

before(async () => { await loadKernel(); });

const newDoc = () => { const d = new CadDocument({ name: 'Test' }); d.kernel = rep; d.language = 'en'; return d; };
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} != ${b}`);
const values = (doc, name) => doc.results.get(name).values;
const errors = (doc, name) => doc.results.get(name).errors;

test('cell addresses and ranges', () => {
  assert.equal(asCell('$b$12'), 'B12');
  assert.equal(asCell('width'), null);
  assert.deepEqual(cellsInRange('B2', 'A1'), ['A1', 'B1', 'A2', 'B2']);
});

test('formulas, ranges, functions, units and text', async () => {
  const doc = newDoc();
  const s = doc.addObject(SHEET_TYPE);
  setCells(doc, s.name, {
    A1: '1', A2: '2', A3: '3', A4: 'note', B1: '=A1 + A2 * A3', B2: '=sum(A1:A4)', B3: '=average($A$1:A3)',
    B4: '=max(A1:B2)', C1: '10 mm', C2: '2 cm', C3: '=C1 + C2', C4: '="total " + B2', D1: '=1/0', D2: '=D1 + 1', D3: '=Z99 + 1',
  });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const v = values(doc, s.name);
  near(v.B1, 7); near(v.B2, 6); near(v.B3, 2); near(v.B4, 7);
  assert.equal(v.A4, 'note');
  near(v.C1, 10); near(v.C2, 20); near(v.C3, 30);
  assert.equal(v.C4, 'total 6');
  assert.match(errors(doc, s.name).D1, /division by zero/);
  assert.ok(errors(doc, s.name).D2, 'an error propagates to the cells that read it');
  near(v.D3, 1); // an empty cell reads as 0
  assert.equal(cellDisplay(25.4, { unit: 'in' }), '1 in');
  assert.equal(cellDisplay(1 / 3), '0.333333');
  // A bare number in a cell shown in a unit is read in that unit.
  setStyle(doc, s.name, ['E1'], { unit: 'cm', bold: true });
  setCell(doc, s.name, 'E1', '3');
  await doc.recompute();
  near(values(doc, s.name).E1, 30);
  assert.equal(doc.get(s.name).props.Cells.E1.style.bold, true);
});

test('aliases, other sheets and properties of other objects in both directions', async () => {
  const doc = newDoc();
  const box = doc.addObject('part.box', { props: { Length: 10, Width: 10, Height: 4 } });
  const sheet = doc.addObject(SHEET_TYPE);
  const other = doc.addObject(SHEET_TYPE);
  setCells(doc, sheet.name, { A1: '25', B1: `=${box.name}.Height * 2`, C1: `=${other.name}.B3 + width` });
  setAlias(doc, sheet.name, 'A1', 'width');
  setCells(doc, other.name, { B3: '100', B4: `=${sheet.name}.width / 5` });
  doc.setExpression(box.name, 'Length', `${sheet.name}.width`);
  doc.setExpression(box.name, 'Width', `${sheet.name}.A1 / 5`);
  let r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(box.props.Length, 25); near(box.props.Width, 5);
  near(values(doc, sheet.name).B1, 8);
  near(values(doc, sheet.name).C1, 125);
  near(values(doc, other.name).B4, 5);
  near(doc.shapeInfo(box.name).Volume, 25 * 5 * 4, 1e-6);
  assert.equal(sheetValue(doc, sheet.name, 'width'), 25);
  // Changing the box's height updates the cell that reads it; changing the cell updates the box.
  doc.setProp(box.name, 'Height', 6);
  setCell(doc, sheet.name, 'A1', '30');
  r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  near(values(doc, sheet.name).B1, 12);
  near(box.props.Length, 30);
  near(doc.shapeInfo(box.name).Volume, 30 * 6 * 6, 1e-6);
  // A label reference and the alias rules.
  doc.setLabel(sheet.name, 'Params');
  doc.setExpression(box.name, 'Height', '<<Params>>.width / 10');
  await doc.recompute();
  near(box.props.Height, 3);
  assert.throws(() => setAlias(doc, sheet.name, 'B2', 'width'), /used by A1/);
  assert.throws(() => setAlias(doc, sheet.name, 'B2', 'C7'), /not a valid alias/);
});

test('circular references are reported per cell', async () => {
  const doc = newDoc();
  const s = doc.addObject(SHEET_TYPE);
  setCells(doc, s.name, { A1: '=B1 + 1', B1: '=C1 * 2', C1: '=A1', D1: '=A1 + 1', E1: '5', F1: '=F1' });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, [], 'the sheet itself builds');
  const e = errors(doc, s.name);
  for (const c of ['A1', 'B1', 'C1', 'D1', 'F1']) assert.match(e[c], /circular/, `${c}: ${e[c]}`);
  assert.equal(values(doc, s.name).E1, 5);
  // Through another object: a cell read by a box property that the cell itself reads back.
  const box = doc.addObject('part.box');
  setCells(doc, s.name, { G1: `=${box.name}.Length + 1` });
  doc.setExpression(box.name, 'Length', `${s.name}.G1`);
  await doc.recompute();
  assert.match(errors(doc, s.name).G1, /circular/);
  // Between two sheets.
  const t = doc.addObject(SHEET_TYPE);
  setCells(doc, t.name, { A1: `=${s.name}.H1` });
  setCells(doc, s.name, { H1: `=${t.name}.A1` });
  await doc.recompute();
  assert.match(errors(doc, s.name).H1, /circular/);
  assert.match(errors(doc, t.name).A1, /circular/);
});

test('inserting and removing rows and columns moves cells and references', async () => {
  const doc = newDoc();
  const s = doc.addObject(SHEET_TYPE);
  const box = doc.addObject('part.box');
  setCells(doc, s.name, { A1: '1', A2: '2', A3: '3', A4: '=sum(A1:A3)', B1: '=A3 * 10', C1: '=$A$2', D1: '="A3"' });
  doc.setExpression(box.name, 'Height', `${s.name}.A3`);
  setAlias(doc, s.name, 'A3', 'third');
  insertRows(doc, s.name, 2, 2);
  let cells = doc.get(s.name).props.Cells;
  assert.equal(cells.A4.content, '2');
  assert.equal(cells.A5.alias, 'third');
  assert.equal(cells.A6.content, '=sum(A1:A5)');
  assert.equal(cells.B1.content, '=A5 * 10');
  assert.equal(cells.C1.content, '=$A$4');
  assert.equal(cells.D1.content, '="A3"', 'text in quotes is left alone');
  assert.equal(doc.get(box.name).expr.Height, `${s.name}.A5`);
  await doc.recompute();
  near(values(doc, s.name).A6, 6); near(box.props.Height, 3);
  removeRows(doc, s.name, 2, 2);
  cells = doc.get(s.name).props.Cells;
  assert.equal(cells.A4.content, '=sum(A1:A3)');
  setCell(doc, s.name, 'E5', '=A1 + 1');
  removeRows(doc, s.name, 1, 1);
  cells = doc.get(s.name).props.Cells;
  assert.equal(cells.A3.content, '=sum(A1:A2)', 'a range shrinks when its first row goes');
  assert.equal(cells.E4.content, '=#REF + 1', 'a reference to a removed cell becomes an error');
  assert.equal(doc.get(box.name).expr.Height, `${s.name}.A2`);
  await doc.recompute();
  near(values(doc, s.name).A3, 5);
  assert.ok(errors(doc, s.name).E4);
  // Columns.
  insertColumns(doc, s.name, 'A', 1);
  cells = doc.get(s.name).props.Cells;
  assert.equal(cells.B3.content, '=sum(B1:B2)');
  assert.equal(doc.get(box.name).expr.Height, `${s.name}.B2`);
  removeColumns(doc, s.name, 0, 1);
  assert.equal(doc.get(s.name).props.Cells.A3.content, '=sum(A1:A2)');
});

test('CSV round trip', async () => {
  const doc = newDoc();
  const s = doc.addObject(SHEET_TYPE);
  const csv = 'name,value,comment\r\nwidth,12.5,"a, quoted ""text"""\r\nheight,4,\r\narea,=B2*B3,multi\nline';
  const cells = csvToCells(csv);
  assert.equal(cells.C2.content, 'a, quoted "text"');
  assert.equal(cells.B4.content, '=B2*B3');
  doc.setProp(s.name, 'Cells', cells);
  await doc.recompute();
  near(values(doc, s.name).B4, 50);
  const back = cellsToCsv(doc.get(s.name).props.Cells);
  assert.deepEqual(parseDelimited(back), parseDelimited(cellsToCsv(csvToCells(back))));
  assert.deepEqual(csvToCells(back), cells);
  const out = cellsToCsv(doc.get(s.name).props.Cells, { values: values(doc, s.name) });
  assert.equal(parseDelimited(out)[3][1], '50');
  assert.deepEqual(parseDelimited('a;b;c\n1;2;3'), [['a', 'b', 'c'], ['1', '2', '3']]);
  assert.deepEqual(parseDelimited('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
});

test('undo of a cell edit, save and load', async () => {
  const doc = newDoc();
  const s = doc.addObject(SHEET_TYPE);
  doc.transact('edit', () => setCell(doc, s.name, 'A1', '=6*7'));
  await doc.recompute();
  assert.equal(values(doc, s.name).A1, 42);
  const copy = CadDocument.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())));
  copy.kernel = rep;
  await copy.recompute();
  assert.equal(copy.results.get(s.name).values.A1, 42);
  doc.undo();
  await doc.recompute();
  assert.equal(values(doc, s.name).A1, undefined);
});

test('the workbench and its commands have both languages', () => {
  const wb = WORKBENCHES.get('spreadsheet');
  assert.ok(wb && wb.ko && wb.en);
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('sheet.'));
  assert.ok(ids.length >= 14);
  for (const id of ids) { const c = COMMANDS.get(id); assert.ok(c.ko && c.en && c.icon, id); }
});
