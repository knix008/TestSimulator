// The remaining spreadsheet tools (src/domain/data/office.js, src/sheet-office.js): diagram graphics, art text,
// signature lines, ink, embedded files, 3D models, arranging objects, themes, the R1C1 style, edit ranges,
// document properties and inspection, links to other workbooks, tables without a header row, PY and COPILOT,
// and their xlsx round trips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIAGRAM_LAYOUTS, diagramSvg, diagramItems, ARTTEXT_NAMES, artTextSvg, signatureSvg, inkFromStrokes, inkSvg, strokeAt, fileSvg, dataUrlBytes, parseModel, modelSvg, arrangeObjects, objectTransform, turn,
  toR1C1, fromR1C1, THEMES, themeOf, themeXml, themeFromXml, synonymsOf, synonymUrl, synonymsFromAnswer, corePropsXml, readCoreProps, inspectDocument, linkedBooks, linkRows, relinkFormula,
  linkFormulaForFile, linkFormulaFromFile, externalLinkXml, externalLinkFromXml,
} from '../../src/domain/data/office.js';
import { evaluate, setWorkbook, setExternal } from '../../src/domain/data/formula.js';
import { lockedAt, unlockEditRange, editRangeAt } from '../../src/domain/data/sheet-excel.js';
import { normalizeSheet, tableFromCells, sheetCells, recalcSheet } from '../../src/domain/data/sheet.js';
import { createTable, setHeaderRow, columnNames, tableRefBox, tableXml, tableFromXml } from '../../src/domain/data/sheet-tables.js';
import { toXlsx } from '../../src/domain/data/exporters.js';
import { importData } from '../../src/domain/data/importers.js';
import { readZip, zipText } from '../../src/domain/data/zip.js';

test('diagram graphics: every layout draws its items; art text, signature lines, files', () => {
  for (const layout of DIAGRAM_LAYOUTS) {
    const svg = diagramSvg({ layout, items: ['Plan', 'Build', '  Unit', 'Ship'] }, 360, 220);
    assert.match(svg, /^<svg class="sx-diagram"/, layout);
    for (const word of ['Plan', 'Build', 'Ship']) assert.ok(svg.includes(word), `${layout}: ${word}`);
  }
  assert.deepEqual(diagramItems({ items: ['A', '  B', '    C', ''] }).map((x) => x.level), [0, 1, 2]);
  for (const style of ARTTEXT_NAMES) assert.match(artTextSvg({ id: 'w', style, text: 'Hello\nWorld' }, 300, 100), /<tspan[^>]*>Hello<\/tspan><tspan[^>]*>World</, style);
  assert.match(artTextSvg({ style: 'gradient', text: 'x' }, 50, 30), /linearGradient/);
  const unsigned = signatureSvg({ signer: 'Kim', signTitle: 'Manager' }, 260, 110);
  assert.ok(unsigned.includes('Kim') && unsigned.includes('Manager') && unsigned.includes('✕'));
  assert.ok(signatureSvg({ signer: 'Kim', signed: 'Kim Lee', signedAt: '2026-12-13' }, 260, 110).includes('2026-12-13'));
  assert.match(fileSvg({ fileName: 'report.pdf' }, 120, 90), />PDF</);
  assert.match(fileSvg({ fileName: 'budget.xlsx' }, 120, 90), />X</);
  const got = dataUrlBytes('data:text/plain;base64,aGk=');
  assert.equal(got.mime, 'text/plain');
  assert.equal(new TextDecoder().decode(got.bytes), 'hi');
});

test('ink: strokes become an object box, drawn and erased one at a time', () => {
  const ink = inkFromStrokes([{ color: '#000', width: 2, pts: [100, 50, 140, 80, 160, 60] }, { color: '#f00', width: 4, pts: [120, 100, 150, 110] }]);
  assert.ok(ink.x < 100 && ink.y < 50 && ink.w > 60 && ink.h > 60);
  const o = { w: ink.w, h: ink.h, strokes: ink.strokes };
  assert.equal((inkSvg(o, o.w, o.h).match(/<path/g) ?? []).length, 2);
  const [x, y] = ink.strokes[1].pts;
  assert.equal(strokeAt(o, x, y), 1, 'the second stroke is under its first point');
  assert.equal(strokeAt(o, -50, -50), -1);
});

test('3D models: OBJ, STL text and STL binary read; the model drawn from a view', () => {
  const obj = 'v 0 0 0\nv 2 0 0\nv 0 2 0\nv 0 0 2\nf 1 2 3\nf 1 2 4\nf 1/1 3/1 4/1\nf 2 3 4\n';
  const m = parseModel(new TextEncoder().encode(obj), 'tetra.obj');
  assert.equal(m.f.length, 12);
  assert.equal(m.v.length, 12);
  assert.ok(m.v.every((x) => x >= -1 && x <= 1), 'fitted into −1…1');
  const stl = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n';
  assert.equal(parseModel(new TextEncoder().encode(stl), 'tri.stl').f.length, 3);
  const bin = new Uint8Array(84 + 50);
  const dv = new DataView(bin.buffer);
  dv.setUint32(80, 1, true);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((v, i) => dv.setFloat32(84 + 12 + i * 4, v, true));
  assert.equal(parseModel(bin, 'tri.stl').f.length, 3);
  assert.equal(parseModel(new TextEncoder().encode('hello'), 'x.obj'), null);
  const svg = modelSvg({ mesh: m, yaw: 30, pitch: 20, color: '#4472c4' }, 200, 160);
  assert.ok((svg.match(/<polygon/g) ?? []).length >= 3);
  assert.notEqual(svg, modelSvg({ mesh: m, yaw: 120, pitch: -20 }, 200, 160), 'another view, another picture');
});

test('arranging objects: align, distribute, rotate and flip', () => {
  const pos = { a: { x: 10, y: 100 }, b: { x: 80, y: 10 }, c: { x: 300, y: 50 } };
  const objects = [{ id: 'a', w: 50, h: 20 }, { id: 'b', w: 30, h: 40 }, { id: 'c', w: 20, h: 20 }].map((o) => ({ ...o, r: 0, c: 0, dx: pos[o.id].x, dy: pos[o.id].y }));
  const at = (o) => pos[o.id];
  const place = (x, y) => ({ r: 0, c: 0, dx: Math.round(x), dy: Math.round(y) });
  const left = arrangeObjects(objects, ['a', 'b', 'c'], 'left', at, place);
  assert.equal(left.b.dx, 10); assert.equal(left.c.dx, 10); assert.equal(left.a, undefined, 'already there');
  const bottom = arrangeObjects(objects, ['a', 'b'], 'bottom', at, place);
  assert.equal(bottom.b.dy, 80, 'b ends where a ends (120)');
  const spread = arrangeObjects(objects, ['a', 'b', 'c'], 'distributeH', at, place);
  // 10…320 holds 100 px of objects: two gaps of 105.
  assert.equal(spread.b.dx, 165);
  assert.equal(turn(270, 90), 0); assert.equal(turn(0, -90), 270);
  assert.equal(objectTransform({ rot: 90, flipH: true }), 'rotate(90deg) scaleX(-1)');
  assert.equal(objectTransform({}), '');
});

test('R1C1 reference style: formulas shown and typed', () => {
  assert.equal(toR1C1('=A1+$B$2', 2, 2), '=R[-2]C[-2]+R2C2');
  assert.equal(toR1C1('=SUM(B2:B5)', 5, 1), '=SUM(R[-4]C:R[-1]C)');
  assert.equal(toR1C1('=SUM(A:A)+SUM(3:3)', 0, 0), '=SUM(C:C)+SUM(R[2]:R[2])');
  assert.equal(toR1C1('=Sheet2!A1', 0, 0), '=Sheet2!RC');
  assert.equal(fromR1C1('=R[-2]C[-2]+R2C2', 2, 2), '=A1+$B$2');
  assert.equal(fromR1C1('=SUM(R[-4]C:R[-1]C)', 5, 1), '=SUM(B2:B5)');
  assert.equal(fromR1C1('=ROUND(RC[-1],2)&"R1C1"', 1, 1), '=ROUND(A2,2)&"R1C1"', 'function names and text left alone');
  for (const f of ['=A1*2', '=$C$3-B$4', '=AVERAGE(A2:C9)']) assert.equal(fromR1C1(toR1C1(f, 4, 4), 4, 4), f, f);
  assert.equal(toR1C1('hello', 0, 0), 'hello');
});

test('themes, document properties, thesaurus words, Inspect Document', () => {
  for (const name of Object.keys(THEMES)) {
    const back = themeFromXml(themeXml(themeOf({ theme: { name } })));
    assert.equal(back.name, name);
    assert.equal(back.major, THEMES[name].major);
  }
  assert.equal(themeOf(null).name, 'office');
  const props = readCoreProps(corePropsXml({ title: 'Q4 <plan>', creator: 'Kim', keywords: 'sales, 2026', created: '2026-01-02T03:04:05Z' }));
  assert.equal(props.title, 'Q4 <plan>'); assert.equal(props.creator, 'Kim'); assert.equal(props.keywords, 'sales, 2026'); assert.equal(props.created, '2026-01-02T03:04:05Z');
  assert.ok(synonymsOf('increase').includes('rise'));
  assert.ok(synonymsOf('매출').includes('판매액'));
  assert.deepEqual(synonymsOf('zzz'), []);
  assert.match(synonymUrl('happy'), /^https:\/\/.+rel_syn=happy/);
  assert.equal(synonymUrl('행복'), null);
  assert.deepEqual(synonymsFromAnswer('[{"word":"glad"},{"word":"cheerful"}]'), ['glad', 'cheerful']);
  const found = inspectDocument({ props: { title: 'x' }, macros: 'Sub A()\nEnd Sub' }, [{ sheet: { notes: { '1,1': 'n' }, hiddenRows: [3], objects: [{ hidden: true }], formulas: { '1,0': '=[Budget.xlsx]Sheet1!A1' } } }, { hidden: true }]);
  const kinds = Object.fromEntries(found.map((f) => [f.kind, f.count]));
  assert.deepEqual(kinds, { comments: 1, properties: 1, hiddenSheets: 1, hiddenRowsCols: 1, hiddenObjects: 1, links: 1, macros: 1 });
  assert.deepEqual(inspectDocument(null, [{ sheet: {} }]), []);
});

test('Allow Edit Ranges: a protected sheet lets their cells change, with a password when they have one', () => {
  const sheet = normalizeSheet({ protect: { on: true }, editRanges: [{ title: 'Open', box: { r0: 1, c0: 0, r1: 3, c1: 0 } }, { title: 'Secret', box: { r0: 1, c0: 2, r1: 3, c1: 2 }, password: 'pw' }] });
  assert.equal(sheet.editRanges.length, 2);
  assert.equal(lockedAt(sheet, 2, 0), false, 'a range without a password');
  assert.equal(lockedAt(sheet, 2, 1), true, 'outside the ranges');
  assert.equal(lockedAt(sheet, 2, 2), true, 'a range with a password, not given yet');
  assert.equal(editRangeAt(sheet, 2, 2).title, 'Secret');
  assert.equal(unlockEditRange(sheet, 'Secret', 'no'), false);
  assert.equal(unlockEditRange(sheet, 'Secret', 'pw'), true);
  assert.equal(lockedAt(sheet, 2, 2), false);
});

test('links to other workbooks: formulas read the kept values; the file form and back', () => {
  const formulas = { '1,1': '=[Budget.xlsx]Sheet1!B2*2', '2,1': "='[My Plan.xlsx]Q 1'!A1", '3,1': '=A1' };
  const used = linkedBooks(formulas);
  assert.deepEqual([...used.keys()], ['Budget.xlsx', 'My Plan.xlsx']);
  assert.deepEqual([...used.get('My Plan.xlsx')], ['Q 1']);
  const links = [{ file: 'Budget.xlsx', sheets: { Sheet1: [['a', 'b'], [1, 21]] } }];
  setWorkbook(() => null, () => ({ names: ['Sheet1'], current: 0, links: linkRows(links) }));
  try {
    assert.equal(evaluate('=[Budget.xlsx]Sheet1!B2*2', { get: () => null }), 42);
    assert.equal(evaluate('=[Other.xlsx]Sheet1!B2', { get: () => null })?.error, '#REF!');
  } finally { setWorkbook(null, null); }
  assert.equal(relinkFormula('=[Budget.xlsx]Sheet1!A1+1', 'budget.xlsx', 'Budget2.xlsx'), '=[Budget2.xlsx]Sheet1!A1+1');
  const file = linkFormulaForFile('=[Budget.xlsx]Sheet1!B2*2', ['Budget.xlsx']);
  assert.equal(file, '=[1]Sheet1!B2*2');
  assert.equal(linkFormulaFromFile(file, ['Budget.xlsx']), '=[Budget.xlsx]Sheet1!B2*2');
  const back = externalLinkFromXml(externalLinkXml(links[0]), 'C:/data/Budget.xlsx');
  assert.equal(back.file, 'Budget.xlsx');
  assert.deepEqual(back.sheets.Sheet1, [['a', 'b'], [1, 21]]);
});

test('tables without a header row: names kept, references and the file part', () => {
  const cells = [['Item', 'Qty'], ['a', 2], ['b', 3], ['c', 4]];
  const made = createTable(cells, null, { r0: 0, c0: 0, r1: 3, c1: 1 }, { name: 'T' });
  const off = setHeaderRow(made.cells, made.sheet, 'T', false);
  const t = off.sheet.tables[0];
  assert.equal(t.header, false); assert.equal(t.r0, 1);
  assert.deepEqual(columnNames(off.cells, t), ['Item', 'Qty']);
  assert.equal(off.cells[0][0], null, 'the header row emptied');
  assert.deepEqual(tableRefBox(off.cells, off.sheet, { t: 'table', table: 'T', inner: '[Qty]' }, { r: 0, c: 5 }), { r0: 1, r1: 3, c0: 1, c1: 1, row: false });
  assert.equal(tableRefBox(off.cells, off.sheet, { t: 'table', table: 'T', inner: '[#Headers]' }, { r: 0, c: 5 }), null);
  const xml = tableXml(t, off.cells, 1);
  assert.match(xml, /headerRowCount="0"/);
  assert.doesNotMatch(xml, /<autoFilter/);
  const read = tableFromXml(xml);
  assert.equal(read.header, false); assert.deepEqual(read.columns, ['Item', 'Qty']);
  assert.equal(normalizeSheet({ tables: [{ ...t }] }).tables[0].header, false);
  const on = setHeaderRow(off.cells, off.sheet, 'T', true);
  assert.equal(on.sheet.tables[0].r0, 0); assert.equal(on.sheet.tables[0].header, undefined);
  assert.deepEqual(on.cells[0].slice(0, 2), ['Item', 'Qty']);
  // At the top of a sheet that is used above: a row goes in for the names.
  const top = setHeaderRow([['x', 'y'], ...off.cells.slice(1)], off.sheet, 'T', true);
  assert.equal(top.cells[1][0], 'Item'); assert.equal(top.cells[0][0], 'x');
});

test('PY and COPILOT: the host runs them; cells go with the code; answers spill', () => {
  const seen = [];
  setExternal((kind, key) => {
    seen.push([kind, key]);
    if (kind === 'py') { const q = JSON.parse(key); return q.code.includes('xl(') ? q.data['A1:B2'].flat().reduce((a, b) => a + b, 0) : [[1, 2], [3, 4]]; }
    if (kind === 'ai') return key.includes('fail') ? undefined : '- apple\n- pear\n- plum';
    return undefined;
  });
  try {
    const cells = [[1, 2], [3, 4]];
    const get = (r, c) => cells[r]?.[c] ?? null;
    assert.equal(evaluate('=PY("sum(xl(\'A1:B2\'))")', { get, bounds: () => ({ rows: 2, cols: 2 }), at: { r: 5, c: 5 } }), 10);
    assert.deepEqual(JSON.parse(seen[0][1]).data, { 'A1:B2': [[1, 2], [3, 4]] });
    assert.deepEqual(evaluate('=PY("[[1,2],[3,4]]")', { get, array: true })?.values, [[1, 2], [3, 4]]);
    assert.equal(evaluate('=PY("")', { get })?.error, '#VALUE!');
    assert.deepEqual(evaluate('=COPILOT("List fruit like", A1:B1)', { get, array: true })?.values, [['apple'], ['pear'], ['plum']]);
    assert.match(seen.at(-1)[1], /List fruit like\n1\t2/);
    assert.equal(evaluate('=COPILOT("fail")', { get })?.error, '#BUSY!', 'still on its way');
  } finally { setExternal(null); }
});

test('xlsx: the newer objects, edit ranges, background, theme, properties and links come back', async () => {
  const cells = [['Name', 'Value'], ['a', 1], ['b', null]];
  const sheet = normalizeSheet({
    formulas: { '2,1': '=[Budget.xlsx]Sheet1!B2*2' },
    objects: [
      { id: 'd1', kind: 'diagram', r: 1, c: 3, dx: 0, dy: 0, w: 300, h: 200, layout: 'cycle', items: ['A', 'B', 'C'] },
      { id: 'i1', kind: 'ink', r: 2, c: 3, dx: 4, dy: 4, w: 40, h: 30, vb: [40, 30], strokes: [{ color: '#000', width: 2, alpha: 1, pts: [1, 1, 30, 20] }], rot: 90, name: 'Scribble' },
      { id: 'r1', kind: 'rect', r: 4, c: 0, dx: 0, dy: 0, w: 60, h: 30, grp: 'g1', hidden: true },
    ],
    editRanges: [{ title: 'Inputs', box: { r0: 1, c0: 1, r1: 2, c1: 1 } }],
    background: 'data:image/png;base64,iVBORw0KGgo=',
  });
  const book = { theme: { name: 'ocean', ...THEMES.ocean }, props: { title: 'Plan', creator: 'Kim' }, links: [{ file: 'Budget.xlsx', sheets: { Sheet1: [['x', 'y'], [0, 21]] } }] };
  const bytes = await toXlsx(tableFromCells(cells, sheet), { sheet, book });
  const files = await readZip(bytes);
  assert.match(zipText(files, 'xl/worksheets/sheet1.xml'), /<f>\[1\]Sheet1!B2\*2<\/f>/, 'the link in the file form');
  assert.ok(zipText(files, 'xl/externalLinks/externalLink1.xml'));
  assert.match(zipText(files, 'xl/workbook.xml'), /<externalReferences>/);
  assert.match(zipText(files, 'xl/theme/theme1.xml'), /0F6FC6/);
  assert.match(zipText(files, 'docProps/core.xml'), /<dc:title>Plan<\/dc:title>/);
  const back = await importData(bytes, 'x.xlsx');
  const ex = back.extras;
  assert.deepEqual(ex.objects.map((o) => o.kind), ['diagram', 'ink', 'rect']);
  assert.deepEqual(ex.objects[0].items, ['A', 'B', 'C']);
  assert.equal(ex.objects[1].rot, 90); assert.equal(ex.objects[1].name, 'Scribble'); assert.equal(ex.objects[2].grp, 'g1'); assert.equal(ex.objects[2].hidden, true);
  assert.equal(ex.editRanges[0].title, 'Inputs');
  assert.equal(ex.background, sheet.background);
  assert.equal(ex.formulas['2,1'], '=[Budget.xlsx]Sheet1!B2*2');
  assert.equal(back.book.theme.name, 'ocean');
  assert.equal(back.book.props.title, 'Plan');
  assert.equal(back.book.links[0].file, 'Budget.xlsx');
  assert.equal(back.book.sheetMore, undefined, 'the carrier part is not kept as such');
  // A file of another program: its links, theme and properties read from the file's own parts.
  const ownless = new Map(files);
  ownless.delete('customXml/mychartmaster.xml');
  const { writeZip } = await import('../../src/domain/data/zip.js');
  const plain = await importData(await writeZip([...ownless].map(([name, data]) => ({ name, data }))), 'y.xlsx');
  assert.equal(plain.book.links[0].file, 'Budget.xlsx');
  assert.deepEqual(plain.book.links[0].sheets.Sheet1[1], [0, 21]);
  assert.equal(plain.book.theme.name, 'ocean');
  assert.equal(plain.book.props.creator, 'Kim');
  assert.equal(plain.extras.formulas['2,1'], '=[Budget.xlsx]Sheet1!B2*2');
  void sheetCells; void recalcSheet;
});

test('the remaining tools: each command has its own icon and text in both languages', async () => {
  const { createSheetOffice } = await import('../../src/sheet-office.js');
  const { DICTIONARIES } = await import('../../src/i18n.js');
  const { hasIcon, icon } = await import('../../src/icons.js');
  const office = createSheetOffice({ S: {}, el: () => null, t: (k) => k, icon: () => '', escapeHtml: (s) => s });
  const commands = office.commands;
  assert.ok(Object.keys(commands).length >= 70);
  for (const [id, c] of Object.entries(commands)) {
    assert.ok(hasIcon(c.icon), `${id}: icon ${c.icon}`);
    for (const lang of ['ko', 'en']) assert.ok(DICTIONARIES[lang][`sheet.cmd.${id}`], `${id}: ${lang} label`);
  }
  const bodies = new Map();
  for (const [id, c] of Object.entries(commands)) { if (/^(inkColor|inkWidth|theme):/.test(id)) continue; const b = icon(c.icon); assert.ok(!bodies.has(b) || bodies.get(b) === c.icon, `${id} draws the same icon as ${bodies.get(b)}`); bodies.set(b, c.icon); }
  for (const list of [...Object.values(office.menus), ...Object.values(office.drops), office.objectItems]) for (const id of list) assert.ok(id === '-' || commands[id], id);
  for (const lang of ['ko', 'en']) assert.ok(DICTIONARIES[lang]['sheet.menu.draw']);
});
