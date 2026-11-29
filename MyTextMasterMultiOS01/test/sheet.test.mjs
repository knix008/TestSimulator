// The CSV grid's pure parts: reading and writing CSV / TSV, Excel-style formulas, moving references,
// filters and fill series.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTable, parseRows, tableText, detectDelimiter, columnName, columnIndex, cellName, clipboardRows, rowsToClipboard, isTableName } from '../src/domain/csv.js';
import { createEvaluator, shiftFormula, moveReferences, literalValue, formatNumber, displayValue, FUNCTION_NAMES } from '../src/domain/formula.js';

const sheet = (rows) => createEvaluator((r, c) => rows[r]?.[c] ?? '', () => ({ rows: rows.length, cols: Math.max(...rows.map((x) => x.length)) }));
const show = (rows, ref) => { const m = /^([A-Z]+)(\d+)$/.exec(ref); return sheet(rows).display(Number(m[2]) - 1, columnIndex(m[1])); };

test('CSV: quotes, doubled quotes, line breaks in a field, CRLF and a missing final newline', () => {
  assert.deepEqual(parseRows('a,"b,c",d\r\n1,"say ""hi""","two\nlines"'), [['a', 'b,c', 'd'], ['1', 'say "hi"', 'two\nlines']]);
  assert.deepEqual(parseRows('x,,\n'), [['x', '', '']]);
  assert.deepEqual(parseRows(''), []);
  const t = parseTable('a,b\n1,2', 'x.csv');
  assert.equal(t.finalNewline, false);
  assert.equal(t.width, 2);
});

test('CSV: the delimiter is found (comma, tab, semicolon, pipe; .tsv is always tab)', () => {
  assert.equal(detectDelimiter('a,b,c\n1,2,3'), ',');
  assert.equal(detectDelimiter('a;b;c\n1;2,5;3'), ';');
  assert.equal(detectDelimiter('a\tb\n1\t2'), '\t');
  assert.equal(detectDelimiter('a|b|c\n1|2|3'), '|');
  assert.equal(detectDelimiter('one column', 'x.tsv'), '\t');
  assert.ok(isTableName('C:\\data\\Sales.CSV') && isTableName('a.tsv') && !isTableName('a.txt'));
});

test('CSV: unchanged rows are written back byte for byte; changed rows are quoted only where needed', () => {
  const source = '"id","name"\n1,"Kim, J"\n2,Lee\n';
  const t = parseTable(source, 'a.csv');
  const raw = new Map(t.rows.map((row, i) => [row, { key: row.join('\u0000'), text: t.raws[i] }]));
  const rawOf = (row) => { const r = raw.get(row); return r && r.key === row.join('\u0000') ? r.text : null; };
  assert.equal(tableText(t.rows, t.delimiter, t.finalNewline, rawOf), source);
  t.rows[2][1] = 'Lee "Jr"';
  assert.equal(tableText(t.rows, t.delimiter, t.finalNewline, rawOf), '"id","name"\n1,"Kim, J"\n2,"Lee ""Jr"""\n');
  // Empty rows added at the end in the grid are not written.
  t.rows.push(['', ''], []);
  assert.equal(tableText(t.rows, t.delimiter, true, rawOf).split('\n').length, 4);
});

test('cell names and the clipboard (Excel copies tab-separated rows)', () => {
  assert.equal(columnName(0), 'A');
  assert.equal(columnName(25), 'Z');
  assert.equal(columnName(26), 'AA');
  assert.equal(columnName(701), 'ZZ');
  assert.equal(columnIndex('AB'), 27);
  assert.equal(cellName(9, 2), 'C10');
  assert.deepEqual(clipboardRows('1\t2\r\n3\t"a\tb"\r\n'), [['1', '2'], ['3', 'a\tb']]);
  assert.equal(rowsToClipboard([['x', 'y\tz'], ['1', '']]), 'x\t"y\tz"\r\n1\t');
});

test('values: numbers (also 1,234 and 12%), TRUE / FALSE, text, blanks; numbers shown without float noise', () => {
  assert.equal(literalValue('42'), 42);
  assert.equal(literalValue(' -3.5e2 '), -350);
  assert.equal(literalValue('1,234.5'), 1234.5);
  assert.equal(literalValue('12%'), 0.12);
  assert.equal(literalValue('TRUE'), true);
  assert.equal(literalValue('2024-01-02'), '2024-01-02');
  assert.equal(literalValue(''), null);
  assert.equal(formatNumber(0.1 + 0.2), '0.3');
  assert.equal(formatNumber(1 / 3), '0.333333333333333');
});

test('formulas: arithmetic, precedence, references, ranges and errors like Excel', () => {
  const rows = [['2', '3', '=A1*B1'], ['=A1+B1*2', '=(A1+B1)*2', '=2^3^2'], ['=-2^2', '=10%*50', '="a"&A1&TRUE'], ['=1/0', '=A1+"x"', '=NOPE(1)'], ['=C5', '=A5', '=B5']];
  assert.equal(show(rows, 'C1'), '6');
  assert.equal(show(rows, 'A2'), '8');
  assert.equal(show(rows, 'B2'), '10');
  assert.equal(show(rows, 'C2'), '64'); // Excel: ^ is left to right
  assert.equal(show(rows, 'A3'), '4'); // Excel: unary minus before ^
  assert.equal(show(rows, 'B3'), '5');
  assert.equal(show(rows, 'C3'), 'a2TRUE');
  assert.equal(show(rows, 'A4'), '#DIV/0!');
  assert.equal(show(rows, 'B4'), '#VALUE!');
  assert.equal(show(rows, 'C4'), '#NAME?');
  assert.equal(show(rows, 'A5'), '#CIRC!');
});

test('functions: totals, conditions, text, lookups and rounding', () => {
  const rows = [
    ['item', 'qty', 'price'],
    ['apple', '3', '1.5'],
    ['pear', '', '2'],
    ['plum', '7', 'x'],
    ['=SUM(B2:B4)', '=AVERAGE(B2:B4)', '=COUNT(B1:B4)'],
    ['=COUNTA(A2:A4)', '=COUNTIF(B2:B4,">2")', '=SUMIF(A2:A4,"p*",B2:B4)'],
    ['=IF(B2>2,"many","few")', '=IFERROR(C4*2,"bad")', '=VLOOKUP("pear",A2:C4,3,FALSE)'],
    ['=ROUND(2.345,2)', '=ROUNDUP(2.341,1)', '=ROUNDDOWN(-2.39,1)'],
    ['=UPPER(LEFT(A2,3))', '=LEN(A3)&"/"&MID(A4,2,2)', '=TEXT(1234.5,"#,##0.00")'],
    ['=MAX(B2:B4)-MIN(B2:B4)', '=MEDIAN(1,3,2,4)', '=INDEX(A2:C4,3,1)'],
    ['=MATCH("plum",A2:A4,0)', '=AND(B2>0,C2<2)', '=CONCAT(A2:A3)'],
    ['=TEXTJOIN("-",TRUE,A2:A4,"")', '=SUBSTITUTE("a-b-c","-","+")', '=AVERAGEIF(B2:B4,">0")'],
  ];
  const expect = {
    A5: '10', B5: '5', C5: '2', A6: '3', B6: '2', C6: '7', A7: 'many', B7: 'bad', C7: '2', A8: '2.35', B8: '2.4', C8: '-2.3',
    A9: 'APP', B9: '4/lu', C9: '1,234.50', A10: '4', B10: '2.5', C10: 'plum', A11: '3', B11: 'TRUE', C11: 'applepear',
    A12: 'apple-pear-plum', B12: 'a+b+c', C12: '5',
  };
  for (const [ref, value] of Object.entries(expect)) assert.equal(show(rows, ref), value, ref);
  for (const name of ['SUM', 'AVERAGE', 'COUNTIF', 'SUMIF', 'VLOOKUP', 'IF', 'IFERROR', 'ROUND', 'TEXT', 'INDEX', 'MATCH', 'TODAY']) assert.ok(FUNCTION_NAMES.includes(name) || name === 'IF' || name === 'IFERROR', name);
  assert.equal(displayValue(sheet([['=TODAY()']]).value(0, 0)) > 45000, true);
});

test('references move like Excel: fill / copy shifts relative ones, $ keeps them, inserting and deleting rows or columns follows', () => {
  assert.equal(shiftFormula('=A1+$B$2+B$3+$C4+SUM(A1:B2)+"A1"', 2, 1), '=B3+$B$2+C$3+$C6+SUM(B3:C4)+"A1"');
  assert.equal(shiftFormula('=SUM(B:B)*A1', 1, 1), '=SUM(C:C)*B2');
  assert.equal(shiftFormula('=A1', -1, 0), '=#REF!');
  assert.equal(moveReferences('=SUM(A2:A5)+B7+C1', 'row', 3, 2), '=SUM(A2:A7)+B9+C1');
  assert.equal(moveReferences('=A3+B5', 'row', 2, -1), '=#REF!+B4');
  assert.equal(moveReferences('=SUM(C:C)+D1+A1', 'col', 1, 1), '=SUM(D:D)+E1+A1');
  assert.equal(moveReferences('=B1+C1', 'col', 1, -1), '=#REF!+B1');
});
