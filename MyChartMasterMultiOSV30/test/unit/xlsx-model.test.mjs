// The data model of a workbook another spreadsheet program made, against a file the installed spreadsheet program
// saved (fixtures/model-book-saved.xlsx: tables SalesT on "Sales" and ProductsT on "Products", a relationship
// between them, the measures Total Amount = SUM(SalesT[Amount]) and Twice = [Total Amount] * 2, and CUBE cells on
// "Report"). Read: its relationships, its tables' names on their sheets, its measures by name with the values it
// saved. Written back: the model part byte for byte with its connections, names and workbook tables (their ranges
// as the sheets are now). A model made here: CUBE cells go out as values, their formulas kept for this program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importData, importSheets } from '../../src/domain/data/importers.js';
import { toXlsxBook } from '../../src/domain/data/exporters.js';
import { readZip, zipText } from '../../src/domain/data/zip.js';
import { evaluate, setWorkbook, setWorkbookInfo } from '../../src/domain/data/formula.js';
import { cubeReadsFileModel, fromBase64, memberKey, toBase64 } from '../../src/domain/data/xlsx-model.js';
import { createTable } from '../../src/domain/data/table.js';

const FIXTURE = new URL('./fixtures/model-book-saved.xlsx', import.meta.url);
const C = 'ThisWorkbookDataModel';
const open = async (bytes) => { const r = await importData(bytes, 'model.xlsx'); return { r, sheets: await importSheets(bytes, 'model.xlsx', {}, r) }; };
const cellsOf = (s) => [s.table.columns.map((c) => c.name), ...s.table.rows];
const write = (sheets, book) => toXlsxBook(sheets.map((s) => ({ name: s.name, table: s.table, sheet: s.extras })), { book });

test('the other program\'s model: relationships, tables on their sheets, measures by name and saved values', async () => {
  const { r, sheets } = await open(new Uint8Array(readFileSync(FIXTURE)));
  const model = r.book.model;
  assert.deepEqual(model.relationships, [{ from: { table: 'SalesT', column: 'Product' }, to: { table: 'ProductsT', column: 'Product' } }]);
  assert.deepEqual(model.tables, [{ name: 'SalesT', sheet: 'Sales' }, { name: 'ProductsT', sheet: 'Products' }]);
  assert.deepEqual(model.fileMeasures.sort(), ['Total Amount', 'Twice']);
  assert.deepEqual(model.fileValues.map((x) => x.v).sort(), [22, 6]);
  assert.equal(memberKey('[ProductsT].[Category].&[Fruit]'), memberKey(' [productst] . [category].[fruit]'));
  const fm = r.book.fileModel;
  assert.ok(fm.data.length > 1000 && /x15:dataModel/.test(fm.ext));
  assert.deepEqual(fm.tables, [{ name: 'SalesT', sheet: 'Sales' }, { name: 'ProductsT', sheet: 'Products' }]);
  assert.deepEqual(fm.names.map((n) => n.text).sort(), ['ProductsT[]', 'SalesT[]']);
  assert.ok(fm.connections.some((x) => /name="ThisWorkbookDataModel"/.test(x)) && fm.connections.length === 3);
  assert.deepEqual(fromBase64(toBase64(new Uint8Array([0, 1, 254, 255]))), new Uint8Array([0, 1, 254, 255]));
  // The CUBE cells: the file's measures show the values it saved; the tables are read through their names here.
  const book = Object.fromEntries(sheets.map((s) => [s.name.toUpperCase(), cellsOf(s)]));
  const ownModel = { ...model, measures: [{ name: 'Here', expression: 'SUM(SalesT[Amount])' }, { name: 'Count', table: 'SalesT', column: 'Amount', agg: 'count' }] };
  setWorkbookInfo(() => ({ names: sheets.map((s) => s.name), current: 'Report', model: ownModel }));
  setWorkbook((name) => book[String(name).toUpperCase()] ?? null);
  try {
    const calc = (f) => evaluate(f, { get: () => null, bounds: () => ({ rows: 0, cols: 0 }), at: { r: 9, c: 9 } });
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Total Amount]","[ProductsT].[Category].&[Fruit]")`), 22);
    assert.equal(calc(`=CUBEVALUE("${C}","[ProductsT].[Category].&[Veg]","[Measures].[Twice]")`), 6, 'members in any order');
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Twice]","[ProductsT].[Category].&[Fruit]")`)?.error, '#N/A', 'a value the file did not save');
    assert.equal(calc(`=CUBEMEMBER("${C}","[Measures].[Twice]")`), 'Twice');
    assert.equal(calc(`=CUBEMEMBER("${C}","[ProductsT].[Category].&[Veg]")`), 'Veg');
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Here]","[ProductsT].[Category].&[Fruit]")`), 22, 'a measure made here, through the relationship');
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Count]","[ProductsT].[Category].&[Veg]")`), 1);
    assert.equal(calc(`=CUBEVALUE("${C}","[Measures].[Sum of Amount]","[ProductsT].[Category].&[Veg]")`), 3, 'an implicit measure of a named table');
  } finally { setWorkbookInfo(null); setWorkbook(null); }
});

test('the other program\'s model goes back into the workbook unchanged, its tables as the sheets are now', async () => {
  const bytes = new Uint8Array(readFileSync(FIXTURE));
  const source = await readZip(bytes);
  const { r, sheets } = await open(bytes);
  sheets[0].table = createTable(sheets[0].table.columns.map((c) => ({ name: c.name, type: c.type })), [...sheets[0].table.rows, ['Pear', 1]]);
  const files = await readZip(await write(sheets, r.book));
  assert.deepEqual(files.get('xl/model/item.data'), source.get('xl/model/item.data'), 'the model part byte for byte');
  const wb = zipText(files, 'xl/workbook.xml');
  assert.match(wb, /<extLst><ext uri="\{FCE2AD5D-F65C-4FA6-A056-5C36A1767C68\}"[\s\S]*<x15:modelRelationship fromTable="SalesT"/);
  assert.match(wb, /<definedName name="_xlcn\.WorksheetConnection_SalesT" hidden="1">SalesT\[\]<\/definedName>/);
  assert.match(zipText(files, 'xl/_rels/workbook.xml.rels'), /relationships\/powerPivotData" Target="model\/item.data"/);
  assert.match(zipText(files, '[Content_Types].xml'), /<Default Extension="data" ContentType="application\/vnd.openxmlformats-officedocument.model\+data"\/>/);
  const conns = zipText(files, 'xl/connections.xml');
  assert.deepEqual([...conns.matchAll(/<connection id="(\d+)"[^>]*name="([^"]*)"/g)].map((m) => `${m[1]} ${m[2]}`), ['1 ThisWorkbookDataModel', '2 WorksheetConnection_ProductsT', '3 WorksheetConnection_SalesT']);
  const t1 = zipText(files, 'xl/tables/table1.xml');
  assert.match(t1, /name="SalesT" displayName="SalesT" ref="A1:B6"/, 'the range takes the new row');
  assert.match(t1, /<tableColumn id="1" name="Product"\/><tableColumn id="2" name="Amount"\/>/);
  assert.match(zipText(files, 'xl/worksheets/sheet1.xml'), /<tableParts count="1"><tablePart r:id="rId1"\/><\/tableParts>/);
  assert.match(zipText(files, 'xl/worksheets/_rels/sheet1.xml.rels'), /relationships\/table" Target="..\/tables\/table1.xml"/);
  // CUBE cells that read that model stay formulas (the other program works them out).
  assert.match(zipText(files, 'xl/worksheets/sheet3.xml'), /<f>CUBEVALUE\(&quot;ThisWorkbookDataModel&quot;,&quot;\[Measures\]\.\[Total Amount\]&quot;,A2\)<\/f><v>22<\/v>/);
  // Opened again: the same model, not read twice; the kept part still there.
  const again = await open(await write(sheets, r.book));
  assert.equal(again.r.book.model.relationships.length, 1);
  assert.equal(again.r.book.fileModel.data, r.book.fileModel.data);
  // A sheet the model reads is gone (or a column name is empty): the model is not written (no damaged file).
  const without = await readZip(await write(sheets.filter((s) => s.name !== 'Products'), r.book));
  assert.equal(without.has('xl/model/item.data'), false);
  assert.doesNotMatch(zipText(without, 'xl/workbook.xml'), /dataModel/);
});

test('a model made here: CUBE cells go out as values, their formulas come back here', async () => {
  const sales = createTable([{ name: 'Product', type: 'text' }, { name: 'Amount', type: 'number' }], [['A', 10], ['B', 5], ['A', 7]]);
  const report = createTable([{ name: 'Item', type: 'text' }, { name: 'Total', type: 'number' }], [['A', 17], ['', 3]]);
  const formulas = { '1,1': '=CUBEVALUE("ThisWorkbookDataModel","[Measures].[Total]","[Sales].[Product].[A]")', '2,1': '=SUM(1,2)' };
  const book = { model: { relationships: [], measures: [{ name: 'Total', table: 'Sales', column: 'Amount', agg: 'sum' }] } };
  const z = await toXlsxBook([{ name: 'Sales', table: sales }, { name: 'Report', table: report, sheet: { formulas } }], { book });
  const files = await readZip(z);
  const sheet2 = zipText(files, 'xl/worksheets/sheet2.xml');
  assert.doesNotMatch(sheet2, /CUBEVALUE/, 'no CUBE formula for other programs');
  assert.match(sheet2, /<c r="B2"><v>17<\/v><\/c>/, 'its value instead');
  assert.match(sheet2, /<f>SUM\(1,2\)<\/f>/, 'other formulas stay');
  const back = await importData(z, 'own.xlsx', { sheet: 1 });
  assert.equal(back.extras.formulas['1,1'], formulas['1,1'], 'the formula again in this program');
  assert.equal(back.book.cubeCells, undefined);
  assert.equal(cubeReadsFileModel('=CUBEVALUE("x","[Measures].[Total]")', { modelTables: ['Sales'], measures: ['Other'] }), false);
  assert.equal(cubeReadsFileModel('=CUBEVALUE("x","[Measures].[Other]","[Sales].[P].&[A]")', { modelTables: ['Sales'], measures: ['Other'] }), true);
});
