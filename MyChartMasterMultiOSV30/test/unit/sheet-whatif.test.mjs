// What-If Analysis (data tables, scenarios), Consolidate, the advanced filter, sparklines, pictures and shapes
// (src/domain/data/sheet-whatif.js); manual calculation, the new sheet keys through save / copy / insert; sheet
// tab colours and hidden sheets (src/domain/chart/doc.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloneSheet, deleteCells, emptySheet, insertCells, normalizeSheet, recalcSheet } from '../../src/domain/data/sheet.js';
import {
  addObject, addSparklines, advancedFilter, clearSparklines, consolidate, copyFiltered, dataTable, deleteScenario,
  orderObject, removeObject, saveScenario, scenarioSummary, shapeSvg, showScenario, sparkSvg, updateObject,
} from '../../src/domain/data/sheet-whatif.js';
import { ChartDoc } from '../../src/domain/chart/doc.js';
import { createTable } from '../../src/domain/data/table.js';

const withFormulas = (cells, formulas) => { const s = { ...emptySheet(), formulas }; return { cells: recalcSheet(cells, s), sheet: s }; };

test('data table: one variable down a column, one along a row, two variables', () => {
  // A1 header row; B2 = rate, B3 = amount, B4 = B2*B3.
  const base = [['h', 'h', 'h', 'h'], ['rate', 0.1], ['amount', 100], ['interest', null]];
  const { cells, sheet } = withFormulas(base, { '3,1': '=B2*B3' });
  assert.equal(cells[3][1], 10);
  // Column input: rates in D7:D9, formula in E6 (=B4), input cell B2.
  const grid = cells.map((r) => [...r]);
  while (grid.length < 10) grid.push([]);
  grid[7][3] = 0.05; grid[8][3] = 0.2; grid[9][3] = 0.5;
  const s1 = cloneSheet(sheet); s1.formulas['6,4'] = '=B4';
  const one = dataTable(recalcSheet(grid, s1), s1, { r0: 6, c0: 3, r1: 9, c1: 4 }, { colInput: { r: 1, c: 1 } });
  assert.deepEqual([one.cells[7][4], one.cells[8][4], one.cells[9][4]], [5, 20, 50]);
  assert.equal(one.filled, 3);
  assert.equal(one.cells[1][1], 0.1, 'the input cell keeps its value');
  // Row input: amounts along row 7 (E7:F7), formula in D8.
  const g2 = cells.map((r) => [...r]);
  while (g2.length < 10) g2.push([]);
  g2[6][4] = 200; g2[6][5] = 300;
  const s2 = cloneSheet(sheet); s2.formulas['7,3'] = '=B4';
  const row = dataTable(recalcSheet(g2, s2), s2, { r0: 6, c0: 3, r1: 7, c1: 5 }, { rowInput: { r: 2, c: 1 } });
  assert.deepEqual([row.cells[7][4], row.cells[7][5]], [20, 30]);
  // Two variables: corner D7 = B4, amounts across, rates down.
  const g3 = cells.map((r) => [...r]);
  while (g3.length < 10) g3.push([]);
  g3[6][4] = 200; g3[6][5] = 400; g3[7][3] = 0.1; g3[8][3] = 0.5;
  const s3 = cloneSheet(sheet); s3.formulas['6,3'] = '=B4';
  const two = dataTable(recalcSheet(g3, s3), s3, { r0: 6, c0: 3, r1: 8, c1: 5 }, { rowInput: { r: 2, c: 1 }, colInput: { r: 1, c: 1 } });
  assert.deepEqual([two.cells[7][4], two.cells[7][5], two.cells[8][4], two.cells[8][5]], [20, 40, 100, 200]);
  assert.deepEqual(dataTable(cells, sheet, { r0: 6, c0: 3, r1: 8, c1: 5 }, {}), { error: 'noInput' });
  assert.deepEqual(dataTable(cells, sheet, { r0: 6, c0: 3, r1: 8, c1: 5 }, { colInput: { r: 1, c: 1 } }), { error: 'noFormula' });
  assert.deepEqual(dataTable(cells, sheet, { r0: 6, c0: 3, r1: 6, c1: 3 }, { colInput: { r: 1, c: 1 } }), { error: 'tooSmall' });
});

test('scenarios: save, replace by name, show, summary, delete, kept through normalize and row insertion', () => {
  const { cells, sheet } = withFormulas([['h', 'h'], ['price', 10], ['qty', 3], ['total', null]], { '3,1': '=B2*B3' });
  let s = saveScenario(sheet, { name: 'Best', box: { r0: 1, c0: 1, r1: 2, c1: 1 }, values: [[20], [5]] });
  s = saveScenario(s, { name: 'Worst', box: { r0: 1, c0: 1, r1: 2, c1: 1 }, values: [[5], [1]], comment: 'low' });
  s = saveScenario(s, { name: 'best', box: { r0: 1, c0: 1, r1: 2, c1: 1 }, values: [[30], [5]] });
  assert.deepEqual(s.scenarios.map((x) => x.name), ['Worst', 'best'], 'the same name (any case) replaces');
  assert.equal(saveScenario(s, { name: '  ', box: { r0: 1, c0: 1, r1: 1, c1: 1 }, values: [[1]] }), null);
  const shown = showScenario(cells, s, 'best');
  assert.deepEqual([shown.cells[1][1], shown.cells[2][1], shown.cells[3][1]], [30, 5, 150]);
  const sum = scenarioSummary(cells, s, [{ r: 3, c: 1 }]);
  assert.deepEqual(sum[0], ['Cell', 'Current values', 'Worst', 'best']);
  assert.deepEqual(sum[2], ['B2', 10, 5, 30]);
  assert.deepEqual(sum[3], ['B3', 3, 1, 5]);
  assert.deepEqual(sum.at(-1), ['B4', 30, 5, 150]);
  const kept = normalizeSheet(JSON.parse(JSON.stringify(s)));
  assert.equal(kept.scenarios.length, 2);
  assert.equal(kept.scenarios[0].comment, 'low');
  const moved = insertCells(cells, s, 'row', 1, 2).sheet;
  assert.deepEqual(moved.scenarios[0].box, { r0: 3, c0: 1, r1: 4, c1: 1 }, 'rows inserted above move the changing cells');
  const gone = deleteScenario(deleteScenario(s, 'Worst'), 'best');
  assert.equal(gone.scenarios, undefined);
});

test('consolidate: by position, by labels, functions', () => {
  const a = [[1, 2], [3, 4]];
  const b = [[10, 20], [30, 40]];
  assert.deepEqual(consolidate([a, b], 'sum'), [[11, 22], [33, 44]]);
  assert.deepEqual(consolidate([a, b], 'max'), [[10, 20], [30, 40]]);
  assert.deepEqual(consolidate([a, b], 'average'), [[5.5, 11], [16.5, 22]]);
  assert.deepEqual(consolidate([a, b], 'count'), [[2, 2], [2, 2]]);
  const east = [['', 'Q1', 'Q2'], ['Apples', 5, 6], ['Pears', 1, 2]];
  const west = [['', 'Q2', 'Q3'], ['Pears', 10, 20], ['Plums', 7, 8]];
  assert.deepEqual(consolidate([east, west], 'sum', { topRow: true, leftCol: true }), [
    ['', 'Q1', 'Q2', 'Q3'],
    ['Apples', 5, 6, null],
    ['Pears', 1, 12, 20],
    ['Plums', null, 7, 8],
  ]);
  assert.equal(consolidate([[[2]], [[4]]], 'product')[0][0], 8);
  assert.equal(consolidate([[[2]], [[4]]], 'varp')[0][0], 1);
  assert.equal(consolidate([[[2]], [[4]]], 'stdev')[0][0], Math.SQRT2);
});

test('advanced filter: AND across, OR down, comparisons, unique, copy to another place', () => {
  const cells = [
    ['Name', 'Region', 'Sales'],
    ['Kim', 'East', 100],
    ['Lee', 'West', 300],
    ['Park', 'East', 250],
    ['Kim', 'East', 100],
    [],
    ['Region', 'Sales'],
    ['East', '>150'],
    ['West', ''],
  ];
  const list = { r0: 0, c0: 0, r1: 4, c1: 2 };
  assert.deepEqual(advancedFilter(cells, list, { r0: 6, c0: 0, r1: 7, c1: 1 }), [3]);
  assert.deepEqual(advancedFilter(cells, list, { r0: 6, c0: 0, r1: 8, c1: 1 }), [2, 3], 'a second row is OR');
  assert.deepEqual(advancedFilter(cells, list, { r0: 6, c0: 0, r1: 6, c1: 1 }), [1, 2, 3, 4], 'no criteria: every row');
  assert.deepEqual(advancedFilter(cells, list, { r0: 6, c0: 0, r1: 6, c1: 1 }, { unique: true }), [1, 2, 3]);
  const out = copyFiltered(cells, emptySheet(), list, [2, 3], { r: 10, c: 4 });
  assert.deepEqual(out.cells[10].slice(4), ['Name', 'Region', 'Sales']);
  assert.deepEqual(out.cells[12].slice(4), ['Park', 'East', 250]);
  assert.deepEqual(out.box, { r0: 10, c0: 4, r1: 12, c1: 6 });
});

test('sparklines: one per row of the source, types, clear, svg, kept and moved', () => {
  let s = addSparklines(emptySheet(), { r0: 1, c0: 5, r1: 2, c1: 5 }, 'B2:E3', 'line');
  assert.deepEqual(s.sparks, { '1,5': { src: 'B2:E2', type: 'line' }, '2,5': { src: 'B3:E3', type: 'line' } });
  s = addSparklines(s, { r0: 4, c0: 1, r1: 4, c1: 1 }, 'B2:B3', 'column', '#ff0000');
  assert.deepEqual(s.sparks['4,1'], { src: 'B2:B3', type: 'column', color: '#ff0000' });
  assert.equal(addSparklines(s, { r0: 0, c0: 0, r1: 0, c1: 0 }, 'nonsense!', 'line'), null);
  assert.equal(addSparklines(s, { r0: 0, c0: 0, r1: 0, c1: 0 }, 'A1:A3', 'pie'), null);
  const moved = insertCells([[]], s, 'col', 0, 1).sheet;
  assert.ok(moved.sparks['1,6'], 'a column inserted on the left moves the sparkline');
  const kept = normalizeSheet(JSON.parse(JSON.stringify(s)));
  assert.equal(kept.sparks['4,1'].type, 'column');
  const cleared = clearSparklines(s, { r0: 0, c0: 0, r1: 3, c1: 9 });
  assert.deepEqual(Object.keys(cleared.sparks), ['4,1']);
  assert.equal(clearSparklines(cleared, { r0: 4, c0: 1, r1: 4, c1: 1 }).sparks, undefined);
  const line = sparkSvg([1, 3, 2, 5], 'line');
  assert.match(line, /data-spark="line"/);
  assert.match(line, /<polyline/);
  const col = sparkSvg([1, -2, 3], 'column');
  assert.equal((col.match(/<rect/g) ?? []).length, 3);
  assert.match(col, /#d23b3b/, 'negative bars are red');
  assert.equal((sparkSvg([1, 0, -1], 'winloss').match(/<rect/g) ?? []).length, 2, 'zero has no bar');
  assert.equal(sparkSvg(['a', null], 'line'), '');
});

test('pictures and shapes: add, move, size, order, remove, svg, kept and moved with rows', () => {
  const a = addObject(emptySheet(), { kind: 'rect', r: 2, c: 1, w: 100, h: 50 });
  const b = addObject(a.sheet, { kind: 'image', r: 0, c: 0, src: 'data:image/png;base64,AAAA', alt: 'logo' });
  assert.equal(addObject(emptySheet(), { kind: 'star', r: 0, c: 0 }), null);
  let s = b.sheet;
  assert.deepEqual(s.objects.map((o) => o.kind), ['rect', 'image']);
  s = updateObject(s, a.id, { r: 5, dx: 10, w: 2 });
  const rect = s.objects.find((o) => o.id === a.id);
  assert.deepEqual([rect.r, rect.dx, rect.w, rect.h], [5, 10, 8, 50], 'a size never goes under 8 px');
  assert.equal(updateObject(s, 'nope', { r: 1 }), null);
  s = orderObject(s, a.id, true);
  assert.equal(s.objects.at(-1).id, a.id, 'brought to the front');
  s = orderObject(s, a.id, false);
  assert.equal(s.objects[0].id, a.id, 'sent to the back');
  const kept = normalizeSheet(JSON.parse(JSON.stringify(s)));
  assert.equal(kept.objects.length, 2);
  assert.equal(kept.objects.find((o) => o.kind === 'image').alt, 'logo');
  const moved = insertCells([[]], s, 'row', 0, 3).sheet;
  assert.equal(moved.objects.find((o) => o.id === a.id).r, 8, 'rows inserted above move the shape down');
  for (const kind of ['rect', 'roundRect', 'ellipse', 'arrow', 'line', 'text']) assert.match(shapeSvg({ id: 'x', kind, w: 40, h: 20 }), /<svg[^>]*>.*<(rect|ellipse|line)/, kind);
  s = removeObject(removeObject(s, a.id), b.id);
  assert.equal(s.objects, undefined);
});

test('manual calculation: formulas keep their values until a forced recalc; new formulas work out at once', () => {
  const sheet = { ...emptySheet(), formulas: { '1,1': '=A2*2' }, calc: { manual: true } };
  const first = recalcSheet([['h', 'h'], [3, null]], sheet);
  assert.equal(first[1][1], 6, 'a formula with nothing shown yet is worked out');
  const edited = first.map((r) => [...r]);
  edited[1][0] = 10;
  assert.equal(recalcSheet(edited, sheet)[1][1], 6, 'manual: the old value stays');
  assert.equal(recalcSheet(edited, sheet, { force: true })[1][1], 20, 'F9 calculates');
  assert.equal(recalcSheet(edited, { ...sheet, calc: undefined })[1][1], 20, 'automatic');
  assert.deepEqual(normalizeSheet({ calc: { manual: true } }).calc, { manual: true });
});

test('print area and print titles are kept and follow inserted and deleted rows', () => {
  const s = normalizeSheet({ printArea: { r0: 2, c0: 0, r1: 9, c1: 3 }, printTitles: { rows: [0, 1], cols: null } });
  assert.deepEqual(s.printArea, { r0: 2, c0: 0, r1: 9, c1: 3 });
  const ins = insertCells([[]], s, 'row', 0, 1).sheet;
  assert.deepEqual(ins.printArea, { r0: 3, c0: 0, r1: 10, c1: 3 });
  const del = deleteCells([[]], s, 'row', 5, 2).sheet;
  assert.deepEqual(del.printArea, { r0: 2, c0: 0, r1: 7, c1: 3 });
  const copy = cloneSheet(s);
  copy.printArea.r0 = 99;
  assert.equal(s.printArea.r0, 2, 'a copy does not share the box');
});

test('sheet tabs: colour, hide (never the last visible), unhide, saved and restored', () => {
  const doc = new ChartDoc({ table: createTable(['A', 'B'], [['x', 1]]) });
  doc.addPage({ name: 'Two', table: createTable(['A'], []) });
  doc.addPage({ name: 'Three', table: createTable(['A'], []), color: '#ff0000' });
  assert.equal(doc.activePage, 2);
  assert.ok(doc.setPageColor(0, '#00b050'));
  assert.ok(doc.setPageColor(1, 'not a colour'));
  assert.deepEqual(doc.sheetTabs().colors, ['#00b050', null, '#ff0000']);
  assert.ok(doc.setPageHidden(2, true), 'the shown sheet can be hidden');
  assert.notEqual(doc.activePage, 2, 'and another one is shown');
  assert.ok(doc.setPageHidden(0, true));
  assert.equal(doc.setPageHidden(1, true), false, 'the last visible sheet stays');
  assert.deepEqual(doc.hiddenPages(), [0, 2]);
  assert.deepEqual(doc.sheetTabs().hidden, [true, false, true]);
  const back = ChartDoc.fromJSON(JSON.parse(JSON.stringify(doc.toJSON())));
  assert.deepEqual(back.hiddenPages(), [0, 2]);
  assert.deepEqual(back.sheetTabs().colors, ['#00b050', null, '#ff0000']);
  assert.equal(back.activePage, 1, 'a hidden sheet is never shown first');
  assert.ok(back.setPageHidden(0, false));
  assert.equal(back.setPageHidden(0, false), false);
  assert.deepEqual(back.hiddenPages(), [2]);
});

test('references to other sheets: a formula reads Sheet2!B2 and works again when its sheet is shown', async () => {
  const { setWorkbook } = await import('../../src/domain/data/formula.js');
  const doc = new ChartDoc({ table: createTable(['Item', 'Value'], [['a', 5], ['b', 7]]) });
  doc.addPage({ name: 'Calc', table: createTable(['Total'], []) });
  setWorkbook((name) => doc.bookRows(name));
  try {
    const sheet = { ...emptySheet(), formulas: { '1,0': '=SUM(Sheet1!B2:B3)*2', '2,0': "='Sheet1'!A3" } };
    const cells = recalcSheet([['Total'], [null], [null]], sheet);
    assert.equal(cells[1][0], 24);
    assert.equal(cells[2][0], 'b');
    assert.equal(recalcSheet([['T'], [null]], { ...emptySheet(), formulas: { '1,0': '=Nope!A1' } })[1][0], '#REF!');
    doc.setTable(createTable(['Total'], [[24]]), { sheet });
    doc.selectPage(0);
    doc.setTable(createTable(['Item', 'Value'], [['a', 50], ['b', 7]]));
    doc.selectPage(1);
    assert.equal(doc.table.rows[0][0], 114, 'the formula sees the changed sheet once its own sheet is shown');
    assert.deepEqual(Object.keys(doc.otherSheets()), ['SHEET1']);
    assert.equal(doc.bookRows('sheet1')[1][1], 50, 'names in any case');
  } finally { setWorkbook(null); }
});

test('spelling: English words checked with the bundled word list, codes and other scripts skipped', async () => {
  const { readFileSync } = await import('node:fs');
  const { makeChecker, wordsOf } = await import('../../src/domain/data/spell.js');
  const nspell = (await import('nspell')).default;
  const dict = nspell({ aff: readFileSync(new URL('../../assets/dict/en.aff', import.meta.url)), dic: readFileSync(new URL('../../assets/dict/en.dic', import.meta.url)) });
  const check = makeChecker(dict);
  assert.deepEqual(wordsOf('Sales in Seoul 2024, user@mail.com, file.txt, ID SKU12 camelCase 매출').map((w) => w.word), ['Sales', 'in', 'Seoul']);
  assert.deepEqual(check('The quick brown fox'), []);
  const bad = check('Recieve the pakage');
  assert.deepEqual(bad.map((x) => x.word), ['Recieve', 'pakage']);
  assert.ok(bad[0].suggest.includes('Receive'), bad[0].suggest.join());
  assert.ok(bad[1].suggest.includes('package'), bad[1].suggest.join());
  assert.deepEqual(check('월별 매출 합계'), [], 'Korean is left alone');
});

test('print titles: rows and columns kept, moved by inserted rows and columns, dropped when deleted', () => {
  const s = normalizeSheet({ printTitles: { rows: [0, 1], cols: [0, 0] } });
  assert.deepEqual(s.printTitles, { rows: [0, 1], cols: [0, 0] });
  assert.equal(normalizeSheet({ printTitles: { rows: [2, 1] } }), null, 'a backwards span is dropped');
  assert.deepEqual(insertCells([[]], s, 'row', 0, 2).sheet.printTitles, { rows: [2, 3], cols: [0, 0] });
  assert.deepEqual(insertCells([[]], s, 'col', 0, 1).sheet.printTitles, { rows: [0, 1], cols: [1, 1] });
  assert.deepEqual(deleteCells([[]], s, 'col', 0, 1).sheet.printTitles, { rows: [0, 1], cols: null });
});

test('xlsx: outline, tab colour, hidden sheet, manual calculation, print area and titles, sparklines, pictures and shapes go out and come back', async () => {
  const { toXlsxBook } = await import('../../src/domain/data/exporters.js');
  const { importSheets, importData } = await import('../../src/domain/data/importers.js');
  const { readZip, zipText } = await import('../../src/domain/data/zip.js');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4wcAARwzIHABXmgZBuV9YqwAAAABJRU5ErkJggg==';
  const table = createTable(['Month', 'A', 'B', 'C'], Array.from({ length: 6 }, (_, i) => [`M${i + 1}`, i + 1, -i, i * 2]));
  const sheet = {
    ...emptySheet(), formulas: { '1,4': '=B2*2' },
    outline: { rows: [[2, 5], [3, 4]], cols: [[1, 2]] }, calc: { manual: true },
    printArea: { r0: 0, c0: 0, r1: 6, c1: 3 }, printTitles: { rows: [0, 0], cols: [0, 0] },
    sparks: { '1,5': { src: 'B2:D2', type: 'line' }, '2,5': { src: 'B3:D3', type: 'column', color: '#ff0000' }, '3,5': { src: 'B4:D4', type: 'winloss' } },
    objects: [
      { id: 'a', kind: 'image', r: 1, c: 6, dx: 3, dy: 2, w: 40, h: 20, src: png, alt: 'logo' },
      { id: 'b', kind: 'ellipse', r: 4, c: 6, dx: 0, dy: 0, w: 100, h: 50, fill: '#ffcc00', text: 'Hi' },
      { id: 'c', kind: 'arrow', r: 6, c: 6, dx: 0, dy: 0, w: 120, h: 24 },
      { id: 'd', kind: 'text', r: 8, c: 6, dx: 0, dy: 0, w: 150, h: 40, text: 'Box' },
    ],
  };
  const bytes = await toXlsxBook([
    { name: 'Data', table, sheet, color: '#c00000' },
    { name: 'Other', table: createTable(['X'], [[1]]), sheet: null, hidden: true },
  ]);
  const files = await readZip(bytes);
  assert.match(zipText(files, 'xl/workbook.xml'), /state="hidden"/);
  assert.match(zipText(files, 'xl/workbook.xml'), /calcMode="manual"/);
  assert.match(zipText(files, 'xl/workbook.xml'), /_xlnm\.Print_Area[^>]*>Data!\$A\$1:\$D\$7</);
  assert.ok(files.has('xl/drawings/drawing1.xml') && files.has('xl/media/image1.png'));
  const first = await importData(bytes, 'book.xlsx');
  const sheets = await importSheets(bytes, 'book.xlsx', {}, first);
  assert.deepEqual(sheets.map((s) => [s.name, s.color, s.hidden]), [['Data', '#c00000', false], ['Other', null, true]]);
  const back = normalizeSheet(sheets[0].extras);
  assert.deepEqual(back.outline, { rows: [[2, 5], [3, 4]], cols: [[1, 2]] });
  assert.deepEqual(back.calc, { manual: true });
  assert.deepEqual(back.printArea, sheet.printArea);
  assert.deepEqual(back.printTitles, sheet.printTitles);
  assert.deepEqual(back.sparks, sheet.sparks);
  assert.deepEqual(back.objects.map((o) => [o.kind, o.r, o.c, o.w, o.h, o.text ?? null]), [['image', 1, 6, 40, 20, null], ['ellipse', 4, 6, 100, 50, 'Hi'], ['arrow', 6, 6, 120, 24, null], ['text', 8, 6, 150, 40, 'Box']]);
  assert.equal(back.objects[0].src, png);
  assert.equal(back.objects[0].alt, 'logo');
  assert.deepEqual([back.objects[0].dx, back.objects[0].dy], [3, 2]);
  assert.equal(back.objects[1].fill, '#ffcc00');
});
