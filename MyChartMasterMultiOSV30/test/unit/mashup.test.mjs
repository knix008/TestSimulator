// Queries in the form other spreadsheet programs keep them (the data mashup package): this program's queries written
// as formulas of the query language and read back, formulas such a program writes read into runnable queries, the
// binary package and its custom XML part, and the xlsx round trip — against a workbook the installed spreadsheet
// program saved (fixtures/query-book-saved.xlsx: a range read through a name, types, a custom column, a filter, a
// sort, and a grouping query on top of it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sectionText, queriesFromSection, queryToM, parseSection, buildMashup, readMashup, mashupPart, mashupFromPart, mName, MASHUP_NS } from '../../src/domain/data/mashup.js';
import { runQuery, rangeBox } from '../../src/domain/data/query.js';
import { toXlsxBook } from '../../src/domain/data/exporters.js';
import { importData } from '../../src/domain/data/importers.js';
import { readZip, writeZip, zipText } from '../../src/domain/data/zip.js';
import { createTable } from '../../src/domain/data/table.js';

const CSV = 'Region,Kind,Qty,Price,Name\nEast,A,2,10, pen \nWest,B,5,3,lamp\nEast,B,1,30,desk\nNorth,A,,7,cup\nEast,A,2,10, pen ';
const QUERIES = [
  { id: 'a', name: 'Sales', source: { kind: 'csv', text: CSV }, steps: [
    { op: 'changeType', column: 'Qty', type: 'number' }, { op: 'filterRows', column: 'Qty', test: 'gt', value: '1' },
    { op: 'addColumn', name: 'Amount', formula: '[Qty]*[Price]' }, { op: 'sortRows', keys: [{ column: 'Amount', desc: true }] },
    { op: 'removeDuplicates', columns: [] }, { op: 'trim', column: 'Name' }, { op: 'upper', column: null }, { op: 'renameColumn', column: 'Kind', name: 'Type' },
    { op: 'addIndex', name: 'No', from: 1, step: 1 }, { op: 'keepTop', count: 10 },
  ] },
  { id: 'b', name: 'By Region', source: { kind: 'query', query: 'Sales' }, steps: [{ op: 'groupBy', keys: ['Region'], aggs: [{ name: 'Total', agg: 'sum', column: 'Amount' }, { name: 'N', agg: 'count', column: null }, { name: 'D', agg: 'countDistinct', column: 'Type' }] }] },
  { id: 'c', name: 'Prices', source: { kind: 'csv', text: 'Kind,Label\nA,Alpha\nB,Beta' }, steps: [] },
  { id: 'd', name: 'Joined', source: { kind: 'csv', text: CSV }, steps: [{ op: 'mergeQueries', query: 'Prices', left: 'Kind', right: 'Kind', kind: 'left' }, { op: 'removeColumns', columns: ['Price'] }, { op: 'filterRows', column: 'Name', test: 'contains', value: 'a' }, { op: 'replaceValues', column: 'Region', from: 'East', to: 'E', whole: false }] },
  { id: 'e', name: 'Long', source: { kind: 'csv', text: 'Id,Jan,Feb\n1,5,6\n2,7,8' }, steps: [{ op: 'unpivot', columns: ['Jan', 'Feb'], attribute: 'Month', value: 'V' }, { op: 'pivot', column: 'Month', values: 'V', agg: 'sum' }, { op: 'appendQueries', queries: ['Prices'] }, { op: 'fillDown', columns: ['Id'] }, { op: 'mergeColumns', columns: ['Kind', 'Label'], separator: '-', name: 'KL' }, { op: 'splitColumn', column: 'KL', delimiter: '-' }, { op: 'transpose' }, { op: 'removeTop', count: 0 }] },
  { id: 'f', name: 'Others', source: { kind: 'csv', text: 'Id,Jan,Feb\n1,5,\n,7,8' }, steps: [{ op: 'removeBlankRows' }, { op: 'filterRows', column: 'Id', test: 'notBlank', value: '' }, { op: 'unpivot', others: true, columns: ['Id'], attribute: 'M', value: 'V' }, { op: 'lower', column: 'M' }, { op: 'keepBottom', count: 5 }] },
];

test('Every step this program has is written as the query language and read back to the same result', () => {
  const text = sectionText(QUERIES);
  assert.match(text, /^section Section1;/);
  assert.equal(parseSection(text).length, QUERIES.length);
  const back = queriesFromSection(text);
  for (let i = 0; i < QUERIES.length; i++) {
    assert.equal(back[i].name, QUERIES[i].name);
    assert.equal(back[i].unsupported, undefined, `${QUERIES[i].name}: ${back[i].unsupported}`);
    assert.deepEqual(runQuery(back[i], { queries: back }), runQuery(QUERIES[i], { queries: QUERIES }), QUERIES[i].name);
  }
  // Names that are not plain identifiers are quoted.
  assert.equal(mName('By Region'), '#"By Region"');
  assert.equal(mName('Sales'), 'Sales');
  assert.equal(mName('each'), '#"each"');
});

test('Formulas another program wrote: quoted names, other scripts, comments, several types at once', () => {
  const text = `section Section1;

// a comment
shared #"매출 표" = let
    Source = Table.FromRows({{"서울", 3, "a"}, {"부산", 5, "b"}}, {"도시", "매출", "코드"}),
    /* types */
    #"Changed Type" = Table.TransformColumnTypes(Source,{{"도시", type text}, {"매출", Int64.Type}}),
    #"Filtered" = Table.SelectRows(#"Changed Type", each ([매출] > 3 and Text.StartsWith([코드], "b"))),
    #"Added" = Table.AddColumn(#"Filtered", "두 배", each [매출] * 2, type number),
    #"Renamed" = Table.RenameColumns(#"Added",{{"코드", "Code"}, {"도시", "City"}})
in
    #"Renamed";

shared Kept = let
    Source = #"매출 표",
    Expanded = Table.ExpandRecordColumn(Source, "Rec", {"a"}),
    Sorted = Table.Sort(Expanded, {"City"})
in
    Sorted;
`;
  const [sales, kept] = queriesFromSection(text);
  assert.equal(sales.name, '매출 표');
  assert.equal(sales.unsupported, undefined);
  assert.deepEqual(sales.steps.map((s) => s.op), ['changeType', 'changeType', 'filterRows', 'filterRows', 'addColumn', 'renameColumn', 'renameColumn']);
  const out = runQuery(sales, { queries: [sales] });
  assert.deepEqual(out, { names: ['City', '매출', 'Code', '두 배'], rows: [['부산', 5, 'b', 10]] });
  // A step with no counterpart: the steps before it run, the formula is kept and written back as it was.
  assert.equal(kept.source.query, '매출 표');
  assert.match(kept.unsupported, /Table\.ExpandRecordColumn/);
  assert.deepEqual(kept.steps, []);
  assert.equal(queryToM(kept), kept.m);
  assert.match(sectionText([kept]), /Table\.ExpandRecordColumn\(Source, "Rec", \{"a"\}\)/);
});

test('The package: parts, permissions and metadata, in a UTF-16 custom XML part', async () => {
  const section = sectionText(QUERIES.slice(0, 2));
  const pkg = await buildMashup(section, QUERIES.slice(0, 2));
  const dv = new DataView(pkg.buffer);
  assert.equal(dv.getUint32(0, true), 0, 'version 0');
  assert.equal(await readMashup(pkg), section);
  const part = mashupPart(pkg);
  assert.deepEqual([part[0], part[1]], [0xff, 0xfe], 'UTF-16 with its byte order mark');
  assert.match(new TextDecoder('utf-16le').decode(part.subarray(2, 200)), new RegExp(`<DataMashup xmlns="${MASHUP_NS}">`));
  assert.deepEqual(mashupFromPart(part), pkg);
  assert.equal(mashupFromPart(new TextEncoder().encode('<other/>')), null);
  // Each query is listed in the metadata as a connection-only table query.
  const metaAt = 8 + dv.getUint32(4, true);
  const permLen = dv.getUint32(metaAt, true);
  const meta = pkg.subarray(metaAt + 4 + permLen + 4);
  const xml = new TextDecoder().decode(meta.subarray(8, 8 + new DataView(meta.buffer, meta.byteOffset).getUint32(4, true)));
  assert.match(xml, /<ItemPath>Section1\/Sales<\/ItemPath>/);
  assert.match(xml, /<ItemPath>Section1\/By%20Region<\/ItemPath>/);
  assert.match(xml, /FillObjectType" Value="sConnectionOnly"/);
});

test('xlsx: queries go in the package (a sheet range through a workbook name) and come back without this program\'s own part', async () => {
  const table = createTable(['Region', 'Qty', 'Price'], [['East', 2, 10], ['West', 5, 3], ['East', 1, 30]]);
  const queries = [
    { id: 'q1', name: 'Sales', source: { kind: 'sheet', sheet: 'Data', range: 'A1:C4' }, steps: [{ op: 'addColumn', name: 'Amount', formula: '[Qty]*[Price]' }, { op: 'filterRows', column: 'Qty', test: 'gt', value: '1' }], load: null },
    { id: 'q2', name: 'By Region', source: { kind: 'query', query: 'Sales' }, steps: [{ op: 'groupBy', keys: ['Region'], aggs: [{ name: 'Total', agg: 'sum', column: 'Amount' }] }], load: null },
  ];
  const bytes = await toXlsxBook([{ name: 'Data', table, sheet: null }], { book: { queries } });
  const files = await readZip(bytes);
  assert.ok(files.has('customXml/item1.xml') && files.has('customXml/itemProps1.xml') && files.has('xl/connections.xml'));
  assert.match(zipText(files, 'xl/workbook.xml'), /<definedName name="QuerySource1">'Data'!\$A\$1:\$C\$4<\/definedName>/);
  assert.match(zipText(files, 'xl/connections.xml'), /name="Query - By Region"/);
  assert.match(zipText(files, 'customXml/itemProps1.xml'), /schemaRef ds:uri="http:\/\/schemas\.microsoft\.com\/DataMashup"/);
  assert.match(zipText(files, '[Content_Types].xml'), /customXmlProperties\+xml/);
  const section = await readMashup(mashupFromPart(files.get('customXml/item1.xml')));
  assert.match(section, /Excel\.CurrentWorkbook\(\)\{\[Name="QuerySource1"\]\}\[Content\]/);
  // Read as another program's file: only the package.
  files.delete('customXml/mychartmaster.xml');
  const stripped = await writeZip([...files].map(([name, data]) => ({ name, data })));
  const back = await importData(stripped, 'b.xlsx', {});
  const got = back.book.queries;
  assert.deepEqual(got.map((q) => q.name), ['Sales', 'By Region']);
  assert.deepEqual(got[0].source, { kind: 'sheet', sheet: 'Data', range: 'A1:C4' });
  assert.deepEqual(got.map((q) => q.steps), queries.map((q) => q.steps));
});

test('A workbook the installed spreadsheet program saved: its queries read and run here', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('./fixtures/query-book-saved.xlsx', import.meta.url)));
  const out = await importData(bytes, 'query-book-saved.xlsx', {});
  const qs = out.book.queries;
  assert.deepEqual(qs.map((q) => q.name), ['Sales', 'Totals']);
  assert.ok(qs.every((q) => !q.unsupported), JSON.stringify(qs.map((q) => q.unsupported)));
  assert.deepEqual(qs[0].source, { kind: 'sheet', sheet: 'Sheet1', range: 'A1:C4' });
  assert.deepEqual(qs[0].steps.map((s) => s.op), ['changeType', 'changeType', 'changeType', 'addColumn', 'filterRows', 'sortRows']);
  const cells = [out.table.columns.map((c) => c.name), ...out.table.rows];
  const sheet = (name, range) => { const b = rangeBox(range); return cells.slice(b.r0, b.r1 + 1).map((r) => r.slice(b.c0, b.c1 + 1)); };
  assert.deepEqual(runQuery(qs[0], { sheet, queries: qs }), { names: ['Region', 'Qty', 'Price', 'Amount'], rows: [['East', 2, 10, 20], ['West', 5, 3, 15]] });
  assert.deepEqual(runQuery(qs[1], { sheet, queries: qs }), { names: ['Region', 'Total', 'Count'], rows: [['East', 20, 1], ['West', 15, 1]] });
});
