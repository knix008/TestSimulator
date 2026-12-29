// Files people bring: CSV and Excel plans, measured times, DXF floor plans.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { parseCsv, readTable, toNumber } from '../../src/data/table.js';
import { clockSeconds, fitTimes, measuredTimes, planFromTable } from '../../src/data/plan.js';
import { cdf, fitBest } from '../../src/data/fit.js';
import { parseDxf } from '../../src/data/dxf.js';
import { DISTRIBUTIONS, sampleMany } from '../../src/sim/random.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

/** A small zip archive (deflated), to build workbooks without a library. */
export function zip(files) {
  const parts = []; const central = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text); const data = deflateRawSync(raw); const n = Buffer.from(name);
    const head = Buffer.alloc(30); head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(head, n, data); central.push(dir, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
}

test('CSV: quotes, separators, line ends and the Korean code page', async () => {
  assert.deepEqual(parseCsv('a,"b, ""c""",d\r\n1,,3\n\n'), [['a', 'b, "c"', 'd'], ['1', '', '3']]);
  assert.deepEqual(parseCsv('a;b\n"x\ny";2'), [['a', 'b'], ['x\ny', '2']]);
  // "제품,수량\nA,3" in code page 949.
  assert.deepEqual(await readTable(new Uint8Array([0xc1, 0xa6, 0xc7, 0xb0, 0x2c, 0xbc, 0xf6, 0xb7, 0xae, 0x0a, 0x41, 0x2c, 0x33])), [['제품', '수량'], ['A', '3']]);
  close(toNumber('1,234.5'), 1234.5); close(toNumber('12 min'), 12); assert.ok(Number.isNaN(toNumber('08:30'))); assert.ok(Number.isNaN(toNumber('2026-03-02'))); assert.ok(Number.isNaN(toNumber('')));
});

test('Excel: shared text, numbers, dates by cell style, empty cells and a first sheet without cells', async () => {
  const bytes = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Empty" sheetId="1" r:id="rId1"/><sheet name="Plan" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>투입 시각</t></si><si><t>제품</t></si><si><r><t>수</t></r><r><t>량</t></r></si><si><t>납기</t></si><si><t>A &amp; B</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd hh:mm"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>',
    'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2" s="1"><v>46083.354166666664</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>12</v></c><c r="D2" s="1"><v>46083.5</v></c></row><row r="3"><c r="A3" s="1"><v>46083.375</v></c><c r="B3" t="inlineStr"><is><t>C</t></is></c><c r="C3"><v>5</v></c></row></sheetData></worksheet>',
  });
  const table = await readTable(bytes);
  assert.deepEqual(table[0], ['투입 시각', '제품', '수량', '납기']);
  assert.deepEqual(table[1], ['2026-03-02 08:30:00', 'A & B', 12, '2026-03-02 12:00:00']);
  assert.deepEqual(planFromTable(table, 'min').rows, [{ time: 0, type: 'A & B', qty: 12, due: 210 }, { time: 30, type: 'C', qty: 5, due: 0 }]);
  await assert.rejects(readTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /xls/);
});

test('production plan: headings in both languages, any column order, bad rows left out', () => {
  assert.deepEqual(planFromTable(parseCsv('Due,Qty,Product,Release\n90,3,A,10\n,x,B,20\n,2,B,5'), 'min'), { rows: [{ time: 5, type: 'B', qty: 2, due: 0 }, { time: 10, type: 'A', qty: 3, due: 90 }], skipped: 1, clock: false });
  assert.deepEqual(planFromTable(parseCsv('0,A,4,30\n5,B,1,0'), 'min').rows.map((r) => r.qty), [4, 1]);
  assert.deepEqual(planFromTable(parseCsv('시각,품목,수량\n오후 1:30,A,1\n오전 8:00,B,1'), 'h').rows.map((r) => r.time), [0, 5.5]);
  assert.equal(planFromTable(parseCsv('foo,bar\n1,2'), 'min').rows.length, 0);
  close(clockSeconds('1:02:30'), 3750); assert.ok(Number.isNaN(clockSeconds('hello'))); assert.ok(Number.isNaN(clockSeconds('')));
});

test('measured times: a column per station, or station and time in two columns', () => {
  assert.deepEqual(measuredTimes(parseCsv('No,CNC1,Wash1\n1,5,2\n2,6,\n3,7,3'), ['CNC1', 'Wash1']), [{ name: 'CNC1', values: [5, 6, 7] }, { name: 'Wash1', values: [2, 3] }]);
  assert.deepEqual(measuredTimes(parseCsv('날짜,설비,작업 시간\n2026-03-02,cnc1,0:30\n2026-03-02,CNC1,1:00'), ['CNC1'], 'h'), [{ name: 'CNC1', values: [0.5, 1] }]);
  assert.deepEqual(measuredTimes(parseCsv('4\n5\n6'), ['X'], 'min', 'X'), [{ name: 'X', values: [4, 5, 6] }]);
  assert.equal(fitTimes([{ name: 'X', values: [3] }]).length, 0);
});

test('fitting: the distribution functions agree with the samples of the engine, and the fit finds them again', () => {
  const kinds = [{ type: 'exponential', mean: 8 }, { type: 'normal', mean: 20, sd: 2 }, { type: 'lognormal', mean: 10, sd: 6 }, { type: 'uniform', min: 4, max: 9 }, { type: 'triangular', min: 2, mode: 3, max: 9 }, { type: 'gamma', shape: 3, scale: 2 }, { type: 'weibull', shape: 1.6, scale: 7 }];
  for (const d of kinds) {
    assert.ok(DISTRIBUTIONS[d.type]);
    const data = [...sampleMany(d, 3000, 5)].sort((a, b) => a - b);
    for (const q of [0.1, 0.5, 0.9]) close(cdf(d, data[Math.floor(q * 3000)]), q, 0.03);
    const fit = fitBest(data);
    assert.ok(fit.ks < 0.03 && fit.p > 0.05, `${d.type}: ${JSON.stringify(fit.dist)} ${fit.ks}`);
    if (['exponential', 'normal', 'uniform'].includes(d.type)) assert.equal(fit.dist.type, d.type);
  }
  assert.deepEqual(fitBest([5, 5, 5]).dist, { type: 'constant', value: 5 });
});

test('DXF: lines, arcs, bulges, placed blocks, text and units', () => {
  const dxf = (body, units = 4, blocks = '') => [0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, units, 0, 'ENDSEC', ...(blocks ? [0, 'SECTION', 2, 'BLOCKS', ...blocks, 0, 'ENDSEC'] : []), 0, 'SECTION', 2, 'ENTITIES', ...body, 0, 'ENDSEC', 0, 'EOF'].join('\n');
  const wall = [0, 'LINE', 10, 1000, 20, 2000, 11, 11000, 21, 2000, 0, 'LINE', 10, 1000, 20, 2000, 11, 1000, 21, 7000];
  const d = parseDxf(dxf(wall));
  assert.deepEqual(d.lines, [[0, 5, 10, 5], [0, 5, 0, 0]]); assert.equal(d.width, 10); assert.equal(d.height, 5);
  assert.equal(parseDxf(dxf(wall, 0)).width, 10); assert.equal(parseDxf(dxf(wall, 6)).width, 10000); assert.equal(parseDxf(dxf(wall), 1).width, 10000);
  // A half circle from (0,0) to (2,0) drawn as a bulge, closed by a straight line: it reaches 1 below.
  const half = parseDxf(dxf([0, 'LWPOLYLINE', 90, 2, 70, 1, 10, 0, 20, 0, 42, 1, 10, 2, 20, 0], 6));
  close(half.height, 1, 0.01); close(half.width, 2, 0.01);
  const placed = parseDxf(dxf([0, 'INSERT', 2, 'M', 10, 5, 20, 5, 41, 2, 42, 2, 50, 90, 0, 'TEXT', 10, 5, 20, 5, 40, 0.5, 1, 'CNC'], 6, [0, 'BLOCK', 2, 'M', 10, 0, 20, 0, 0, 'LINE', 10, 0, 20, 0, 11, 3, 21, 0, 0, 'LINE', 10, 0, 20, 0, 11, 0, 21, 1, 0, 'ENDBLK']));
  close(placed.width, 2); close(placed.height, 6); assert.equal(placed.texts[0].text, 'CNC');
  close(parseDxf(dxf([0, 'CIRCLE', 10, 0, 20, 0, 40, 3], 6)).width, 6, 0.01);
  close(parseDxf(dxf([0, 'POLYLINE', 70, 0, 0, 'VERTEX', 10, 0, 20, 0, 0, 'VERTEX', 10, 4, 20, 1, 0, 'SEQEND'], 6)).width, 4);
  assert.throws(() => parseDxf('hello\nworld'), /DXF/); assert.throws(() => parseDxf(dxf([])), /no lines/);
});

test('a due date without a time of day lasts until the end of that day', () => {
  const rows = (due) => planFromTable([['투입 시각', '제품', '수량', '납기'], ['2026-03-02 08:00', 'A', '1', due]]).rows[0].due;
  close(rows('2026-03-02'), 16 * 60); close(rows('2026-03-03'), 40 * 60); close(rows('2026-03-02 00:00:00'), 16 * 60); close(rows('2026-03-02 12:00'), 240);
});

test('an old Excel workbook (.xls): text, dates, numbers, and files that cannot be read', async () => {
  const bytes = new Uint8Array(readFileSync(new URL('../fixtures/plan.xls', import.meta.url))); const rows = await readTable(bytes);
  assert.deepEqual(rows[0], ['주문번호', '투입일시', '품목명', '계획수량', '납기일', '비율']);
  assert.deepEqual(rows[2], ['O-1', '2026-03-02 09:30:00', 'B형', 11, '2026-03-03 08:00:00', -1.245]); assert.equal(rows.length, 5);
  const plan = planFromTable(rows, 'min'); assert.equal(plan.rows.length, 4); assert.equal(plan.rows.reduce((n, x) => n + x.qty, 0), 46);
  // Cut or damaged: an error, never an endless loop.
  for (let n = 8; n < bytes.length; n += 397) { const cut = bytes.slice(0, n); await readTable(cut).catch(() => {}); const bad = bytes.slice(); for (let i = n; i < bytes.length; i += 131) bad[i] ^= 255; await readTable(bad).catch(() => {}); }
  await assert.rejects(readTable(bytes.slice(0, 700)), /xls/);
});
