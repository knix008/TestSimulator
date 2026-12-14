// Package tables: merge / split / insert / delete math, border application on selections, formulas
// and number formats, table style derivation from theme colours (the 74 standard styles + Showcase),
// conditional highlighting, sort, paste parsers (TSV, spreadsheet HTML), worksheet values, PPTX baking.
import assert from 'node:assert/strict';
import * as G from '../../src/js/tables/grid.js';
import * as F from '../../src/js/tables/formula.js';
import { TABLE_STYLES, styleById, tableLook, specColor, schemeOf, ruleMatches, galleryGroups, styleThumbSvg } from '../../src/js/tables/styles.js';
import { bakeTable } from '../../src/js/tables/tableExport.js';
import { normalizeWorksheet, sheetDisplay, sampleSheet, sheetForExport, worksheetSvg } from '../../src/js/tables/worksheet.js';
import { makeElement, makeTable, normalizeDoc } from '../../src/js/core/model.js';
import { STRINGS } from '../../src/js/core/strings.js';
import { TABLE_ICONS } from '../../src/js/tables/tableIcons.js';

const theme = { colors: { bg: '#ffffff', text: '#000000', title: '#1f2937', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', link: '#0563c1' }, fonts: { heading: 'Arial', body: 'Arial' } };
const tbl = (r = 4, c = 4) => G.normalizeTable(makeElement('table', { ...makeTable(r, c, c * 100, r * 40), w: c * 100, h: r * 40 }));
const shape = (el) => el.rows.map((r) => r.cells.map((c) => (c.merged ? 'm' : `${c.rowSpan}x${c.colSpan}`)).join(' ')).join(' | ');
const pen = { color: '#ff0000', width: 2, dash: 'dash' };

export const tests = [
  { name: '[F:TBL-023] merge: any rectangle (also across row spans) — text appended, covered cells merged', run: () => {
    const el = tbl();
    G.setCellText(el.rows[1].cells[1], 'a'); G.setCellText(el.rows[2].cells[2], 'b');
    const x = G.mergeCells(el, { r0: 1, c0: 1, r1: 2, c1: 2 });
    assert.deepEqual(x, { r0: 1, c0: 1, r1: 2, c1: 2 });
    assert.equal(shape(el), '1x1 1x1 1x1 1x1 | 1x1 2x2 m 1x1 | 1x1 m m 1x1 | 1x1 1x1 1x1 1x1');
    assert.equal(G.cellText(el.rows[1].cells[1]), 'a\nb');
    // a selection touching the merged area grows to contain it
    assert.deepEqual(G.expandRect(el, { r0: 0, c0: 2, r1: 1, c1: 2 }), { r0: 0, c0: 1, r1: 2, c1: 2 });
    G.mergeCells(el, { r0: 0, c0: 0, r1: 3, c1: 1 });
    assert.equal(el.rows[0].cells[0].rowSpan, 4);
    assert.equal(el.rows[0].cells[0].colSpan, 3, 'the merged 2×2 inside makes the rectangle wider');
    assert.equal(G.canMerge(el, { r0: 0, c0: 0, r1: 0, c1: 0 }), false);
  } },
  { name: '[F:TBL-024] split: rows × columns, divisible spans reuse the grid, otherwise the grid is subdivided', run: () => {
    let el = tbl(3, 3);
    G.mergeCells(el, { r0: 0, c0: 0, r1: 1, c1: 1 });
    G.splitCells(el, { r0: 0, c0: 0, r1: 0, c1: 0 }, 2, 2);
    assert.equal(el.cols.length, 3);
    assert.equal(shape(el), '1x1 1x1 1x1 | 1x1 1x1 1x1 | 1x1 1x1 1x1');
    el = tbl(2, 2);
    const w0 = el.cols[0];
    G.splitCells(el, { r0: 0, c0: 0, r1: 0, c1: 0 }, 1, 3);
    assert.equal(el.cols.length, 4);
    assert.ok(Math.abs(el.cols[0] + el.cols[1] + el.cols[2] - w0) < 1e-6, 'widths divided');
    assert.equal(shape(el), '1x1 1x1 1x1 1x1 | 1x3 m m 1x1');
    G.splitCells(el, { r0: 1, c0: 3, r1: 1, c1: 3 }, 2, 1);
    assert.equal(el.rows.length, 3);
    assert.equal(el.rows[0].cells[0].rowSpan, 1);
    assert.equal(el.rows[1].cells[0].rowSpan, 2, 'neighbours span the new row');
  } },
  { name: '[F:TBL-016][F:TBL-017][F:TBL-018][F:TBL-019][F:TBL-020][F:TBL-021] insert / delete rows and columns keep merges consistent', run: () => {
    const el = tbl(3, 3);
    G.mergeCells(el, { r0: 0, c0: 0, r1: 1, c1: 1 });
    G.insertRows(el, 1, 1);   // inside the vertical merge
    assert.equal(el.rows.length, 4);
    assert.equal(el.rows[0].cells[0].rowSpan, 3, 'merge grows');
    assert.equal(el.rows[1].cells[0].merged && el.rows[1].cells[1].merged, true);
    G.insertCols(el, 1, 2);
    assert.equal(el.cols.length, 5);
    assert.equal(el.rows[0].cells[0].colSpan, 4);
    G.deleteRows(el, 0, 0);
    assert.equal(el.rows[0].cells[0].rowSpan, 2, 'the area moves to the next row');
    assert.equal(el.rows[0].cells[0].colSpan, 4);
    G.deleteCols(el, 1, 2);
    assert.equal(el.rows[0].cells[0].colSpan, 2);
    assert.ok(el.rows.every((r) => r.cells.length === el.cols.length));
    assert.equal(G.deleteRows(el, 0, el.rows.length - 1), false, 'not every row');
  } },
  { name: '[F:TBL-003][F:TBL-004][F:TBL-005][F:TBL-006][F:TBL-007][F:TBL-008][F:TBL-009][F:TBL-010][F:TBL-011][F:TBL-012][F:TBL-013][F:TBL-028] borders on selections: all / outside / inside / sides / none / diagonals, neighbours get the touching side', run: () => {
    const el = tbl(3, 3);
    const R = { r0: 0, c0: 0, r1: 1, c1: 1 };
    G.applyBorders(el, R, 'outside', pen);
    const b = (r, c, s) => el.rows[r].cells[c].borders?.[s]?.width ?? null;
    assert.deepEqual([b(0, 0, 't'), b(0, 0, 'l'), b(0, 0, 'b'), b(0, 0, 'r'), b(1, 1, 'b'), b(1, 1, 'r')], [2, 2, null, null, 2, 2]);
    assert.equal(b(2, 0, 't'), 2, 'the cell below gets the touching side');
    assert.equal(b(0, 2, 'l'), 2, 'the cell right of it too');
    G.applyBorders(el, R, 'inside', { ...pen, width: 1 });
    assert.deepEqual([b(0, 0, 'b'), b(0, 0, 'r'), b(1, 1, 't'), b(1, 1, 'l')], [1, 1, 1, 1]);
    G.applyBorders(el, R, 'insideH', { ...pen, width: 3 });
    assert.equal(b(0, 1, 'b'), 3);
    assert.equal(b(0, 0, 'r'), 1, 'insideH leaves the vertical lines');
    G.applyBorders(el, { r0: 2, c0: 2, r1: 2, c1: 2 }, 'diagDown', pen);
    G.applyBorders(el, { r0: 2, c0: 2, r1: 2, c1: 2 }, 'diagUp', pen);
    assert.deepEqual([b(2, 2, 'd1'), b(2, 2, 'd2')], [2, 2]);
    for (const k of ['top', 'bottom', 'left', 'right']) G.applyBorders(el, { r0: 2, c0: 0, r1: 2, c1: 1 }, k, { ...pen, width: 5 });
    assert.deepEqual([b(2, 0, 't'), b(2, 0, 'b'), b(2, 0, 'l'), b(2, 1, 'r'), b(2, 0, 'r')], [5, 5, 5, 5, null]);
    G.applyBorders(el, G.fullRect(el), 'none', pen);
    assert.ok(el.rows.every((r) => r.cells.every((c) => Object.values(c.borders || {}).every((x) => x.width === 0))));
    G.applyBorders(el, G.fullRect(el), 'all', pen);
    assert.ok(el.rows.every((r) => r.cells.every((c) => ['t', 'b', 'l', 'r'].every((s) => c.borders[s].width === 2 && c.borders[s].dash === 'dash'))));
    // a merged cell: its whole side
    const m = tbl(2, 3);
    G.mergeCells(m, { r0: 0, c0: 0, r1: 0, c1: 1 });
    G.applyBorders(m, { r0: 0, c0: 0, r1: 0, c1: 0 }, 'bottom', pen);
    assert.equal(m.rows[1].cells[0].borders.t.width, 2);
    assert.equal(m.rows[1].cells[1].borders.t.width, 2, 'both cells under the merged one');
  } },
  { name: '[F:TBL-029][F:TBL-030][F:TBL-049][F:TBL-050] distribute rows / columns, column boundary moves keep the total width', run: () => {
    const el = tbl(3, 3);
    el.cols = [50, 100, 150];
    G.distributeCols(el);
    assert.deepEqual(el.cols, [100, 100, 100]);
    el.rows[0].h = 10; el.rows[1].h = 20; el.rows[2].h = 90;
    G.distributeRows(el, 0, 1);
    assert.deepEqual(el.rows.map((r) => r.h), [15, 15, 90]);
    G.moveColBoundary(el, 1, 30);
    assert.deepEqual(el.cols, [130, 70, 100]);
    G.moveColBoundary(el, 1, 500);
    assert.equal(el.cols[1], 8, 'minimum width');
    assert.equal(el.cols[0] + el.cols[1], 200);
    G.moveColBoundary(el, 3, 20);
    assert.equal(el.cols[2], 120, 'right edge widens the last column');
    G.moveRowBoundary(el, 1, -100);
    assert.equal(el.rows[0].h, 8);
    G.syncSize(el);
    assert.equal(el.w, 320);
  } },
  { name: '[F:TBL-053] formulas: functions, arithmetic, references, ranges, precedence, errors, cycles', run: () => {
    const grid = [['1', '2', '3'], ['=SUM(A1:C1)', '=AVERAGE(A1:C1)', '=A2*B2-C1'], ['=MAX(A1:C2)', '=MIN(A1:C1)', '=COUNT(A1:C2)'], ['=(A1+B1)^2', '=10%', '=IF(A2>5,"big","small")'], ['=A1/0', '=X1+1', '=C5'], ['=ROUND(2/3,2)', '=$A$1+A1', '=COUNTA(A1:C1)&"x"']];
    const v = F.evaluateGrid((r, c) => grid[r][c], grid.length, 3);
    assert.deepEqual(v[1], [6, 2, 9]);
    assert.deepEqual(v[2], [9, 1, 6]);
    assert.equal(F.evaluateGrid((r, c) => [['=SUM(A1:B1)', '1']][r][c], 1, 2)[0][0], '#CYCLE!', 'a range over itself');
    assert.deepEqual(v[3], [9, 0.1, 'big']);
    assert.equal(v[4][0], '#DIV/0!');
    assert.equal(v[4][1], '#REF!');
    assert.equal(v[4][2], '#CYCLE!');
    assert.deepEqual(v[5], [0.67, 2, '3x']);
    assert.equal(F.evaluate('=1+2*3'), 7);
    assert.equal(F.evaluate('=-2^2'), 4);
    assert.equal(F.evaluate('=NOPE(1)'), '#NAME?');
    assert.equal(F.evaluate('="a"&"b"'), 'ab');
    assert.equal(F.evaluate('=MEDIAN(1,5,3,2)'), 2.5);
    assert.deepEqual(F.parseRange('B3:A1'), { r0: 0, c0: 0, r1: 2, c1: 1 });
    assert.equal(F.colName(27), 'AB');
  } },
  { name: '[F:TBL-054] number formats and typed values (number, currency, percent, date)', run: () => {
    assert.equal(F.parseNumber('1,234.5'), 1234.5);
    assert.equal(F.parseNumber('$12'), 12);
    assert.equal(F.parseNumber('₩1,000'), 1000);
    assert.equal(F.parseNumber('45%'), 0.45);
    assert.equal(F.parseNumber('(3.5)'), -3.5);
    assert.equal(F.parseNumber('abc'), null);
    assert.equal(F.formatValue(1234.5, { kind: 'number', decimals: 1 }), '1,234.5');
    assert.equal(F.formatValue(1234.5, { kind: 'number', decimals: 0, sep: false }), '1235');
    assert.equal(F.formatValue(-5, { kind: 'currency', symbol: '$' }), '-$5.00');
    assert.equal(F.formatValue(1500, { kind: 'currency', symbol: '₩' }), '₩1,500');
    assert.equal(F.formatValue(0.256, { kind: 'percent', decimals: 1 }), '25.6%');
    const d = F.parseDate('2026-12-02');
    assert.equal(d, 46358);
    assert.equal(F.formatValue(d, { kind: 'date' }), '2026-12-02');
    assert.equal(F.formatValue(d, { kind: 'date', date: 'short' }), '12/2/2026');
    assert.equal(F.formatValue(d, { kind: 'date', date: 'short' }, 'ko'), '2026. 12. 2.');
    assert.equal(F.parseDate('12/2/2026'), d);
    assert.equal(F.formatValue('#DIV/0!', { kind: 'number' }), '#DIV/0!');
    assert.equal(F.formatValue(0.1 + 0.2, null), '0.3');
  } },
  { name: '[F:TBL-040][F:TBL-060] the style catalogue: the 74 standard built-in styles (GUIDs) + Showcase styles, every family, both languages', run: () => {
    const pp = TABLE_STYLES.filter((s) => s.family !== 'showcase');
    assert.equal(pp.length, 74);
    assert.ok(TABLE_STYLES.filter((s) => s.family === 'showcase').length >= 6);
    assert.equal(new Set(TABLE_STYLES.map((s) => s.id)).size, TABLE_STYLES.length);
    for (const s of TABLE_STYLES) { assert.match(s.id, /^\{[0-9A-F-]{36}\}$/); assert.ok(s.en && s.ko && s.parts.wholeTbl, s.id); }
    assert.equal(styleById('{5c22544a-7ee6-4342-b048-85bdc9fd1c3a}').en, 'Medium Style 2 - Accent 1');
    assert.equal(styleById('{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}').ko, '보통 스타일 2 - 강조 2');
    const fams = galleryGroups().map((g) => `${g.id}:${g.items.length}`);
    assert.deepEqual(fams, ['none:2', 'themed:12', 'light:21', 'medium:28', 'dark:11', `showcase:${TABLE_STYLES.length - 74}`]);
    assert.ok(styleThumbSvg(TABLE_STYLES[10].id, theme).startsWith('<svg'));
  } },
  { name: '[F:TBL-040][F:TBL-041] style derivation: theme colours, tint / shade / alpha, parts by option (header, total, banded, first / last column, banded columns)', run: () => {
    const sc = schemeOf(theme);
    assert.equal(specColor('accent1', sc), '#4472c4');
    assert.equal(specColor('accent1/tint:20000', sc), '#dae3f3');
    assert.equal(specColor('accent1/shade:50000', sc), '#223962');
    assert.equal(specColor('accent1/alpha:40000', sc), 'rgba(68,114,196,0.4)');
    // dark theme: dk1 / lt1 stay dark / light
    assert.equal(schemeOf({ colors: { ...theme.colors, bg: '#111111', text: '#eeeeee' } }).dk1, '#111111');
    const el = tbl(5, 4);
    el.style = { ...el.style, styleId: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', header: true, banded: true, totalRow: true, firstCol: true, lastCol: true, bandedCols: false };
    const { looks } = tableLook(el, theme);
    assert.equal(looks[0][1].fill, '#4472c4', 'header row: accent fill');
    assert.equal(looks[0][1].color, '#ffffff');
    assert.equal(looks[0][1].b, true);
    assert.equal(looks[0][1].borders.b.w > 3, true, 'thick line under the header');
    assert.equal(looks[1][1].fill, '#b4c7e7', 'first band (tint 40 %)');
    assert.equal(looks[2][1].fill, '#dae3f3', 'second band = whole table (tint 20 %)');
    assert.equal(looks[4][1].fill, '#4472c4', 'total row');
    assert.equal(looks[4][1].borders.t.w > 3, true);
    assert.equal(looks[2][0].fill, '#4472c4', 'first column');
    assert.equal(looks[2][3].fill, '#4472c4', 'last column');
    el.style.banded = false;
    assert.equal(tableLook(el, theme).looks[1][1].fill, '#dae3f3', 'no bands');
    el.style.bandedCols = true; el.style.firstCol = false; el.style.lastCol = false;
    const lk = tableLook(el, theme).looks;
    assert.notEqual(lk[2][0].fill, lk[2][1].fill, 'banded columns');
    // explicit cell fill / borders win; shared edges agree
    el.rows[2].cells[1].fill = { type: 'solid', color: '#ff0000' };
    G.applyBorders(el, { r0: 2, c0: 1, r1: 2, c1: 1 }, 'bottom', pen);
    const l2 = tableLook(el, theme).looks;
    assert.deepEqual(l2[2][1].fill, { explicit: { type: 'solid', color: '#ff0000' } });
    assert.equal(l2[2][1].borders.b.dash, 'dash');
    assert.deepEqual(l2[3][1].borders.t, l2[2][1].borders.b);
    // legacy tables (no styleId) keep their look
    const old = tbl(3, 3);
    old.style = { ...old.style, styleId: null, header: true, banded: true, accent: '#ff0000', borderColor: '#00ff00', borderWidth: 2 };
    const ll = tableLook(old, theme).looks;
    assert.equal(ll[0][0].fill, '#ff0000');
    assert.equal(ll[1][0].borders.l.color, '#00ff00');
    // Showcase style + header rows / columns / footer rows counts and alternating row colour
    const k = tbl(6, 3);
    k.style = { ...k.style, styleId: '{7A1F3C10-4B2E-4C51-9E10-4B4559000003}', header: true, headerRows: 2, totalRow: true, footerRows: 2, banded: true, bandColor: '#ffe4e6' };
    const kl = tableLook(k, theme).looks;
    assert.equal(kl[1][0].fill, '#4472c4', 'second header row');
    assert.equal(kl[2][0].fill, '#ffe4e6', 'alternating row colour');
    assert.equal(kl[4][0].b, true, 'first footer row');
  } },
  { name: '[F:TBL-036] conditional highlighting rules and [F:TBL-034][F:TBL-035] sort keeps header / footer rows', run: () => {
    assert.equal(ruleMatches({ op: 'gt', value: '80' }, '95'), true);
    assert.equal(ruleMatches({ op: 'gt', value: '80' }, 'abc'), false);
    assert.equal(ruleMatches({ op: 'between', value: '1', value2: '5' }, '$3'), true);
    assert.equal(ruleMatches({ op: 'contains', value: 'ok' }, 'Is OK'), true);
    assert.equal(ruleMatches({ op: 'blank' }, ' '), true);
    assert.equal(ruleMatches({ op: 'eq', value: 'Kim' }, 'kim'), true);
    const el = tbl(5, 2);
    [['N', 'S'], ['b', '10'], ['a', '3'], ['c', '25'], ['Sum', '38']].forEach((row, r) => row.forEach((v, c) => G.setCellText(el.rows[r].cells[c], v)));
    el.style.totalRow = true;
    el.style.rules = [{ range: 'B2:B4', op: 'gte', value: '10', fill: '#00ff00', color: '#ff0000', bold: true }];
    const lk = tableLook(el, theme).looks;
    assert.equal(lk[1][1].fill, '#00ff00');
    assert.equal(lk[1][1].forceColor, true);
    assert.equal(lk[2][1].ruled, undefined);
    assert.equal(lk[4][1].ruled, undefined, 'outside the range');
    assert.equal(G.sortRows(el, 1, false), true);
    assert.deepEqual(el.rows.map((r) => G.cellText(r.cells[0])), ['N', 'c', 'b', 'a', 'Sum']);
    G.sortRows(el, 0, true);
    assert.deepEqual(el.rows.map((r) => G.cellText(r.cells[0])), ['N', 'a', 'b', 'c', 'Sum']);
    G.mergeCells(el, { r0: 1, c0: 0, r1: 2, c1: 0 });
    assert.equal(G.sortRows(el, 1, true), false, 'vertical merges are not sorted');
  } },
  { name: '[F:TBL-057][F:TBL-058] paste parsers: TSV (quotes), spreadsheet HTML (classes, spans, colours, alignment); fill grows the table; copy TSV / HTML', run: () => {
    const tsv = G.parseTSV('a\t"b\tc"\n"x ""y"""\t2\r\n');
    assert.deepEqual(tsv.map((r) => r.map((c) => c.text)), [['a', 'b\tc'], ['x "y"', '2']]);
    const html = '<style>.xl65{color:#FF0000;font-weight:700}</style><table><tr><td class="xl65">H&amp;1</td><td style="background:#FFFF00;text-align:right">2</td></tr><tr><td rowspan=2>r</td><td><i>it</i></td></tr><tr><td>z</td></tr></table>';
    const m = G.parseHtmlTable(html);
    assert.equal(m.length, 3);
    assert.deepEqual(m[0][0], { text: 'H&1', b: true, color: '#ff0000' });
    assert.deepEqual(m[0][1], { text: '2', fill: '#ffff00', align: 'right' });
    assert.equal(m[1][0].rowSpan, 2);
    assert.equal(m[2][0].merged, true);
    assert.equal(m[2][1].text, 'z');
    assert.equal(m[1][1].i, true);
    assert.equal(G.parseHtmlTable('<p>no table</p>'), null);
    const el = tbl(2, 2);
    const out = G.fillCells(el, 1, 1, m);
    assert.deepEqual(out, { r0: 1, c0: 1, r1: 3, c1: 2 });
    assert.equal(el.rows.length, 4); assert.equal(el.cols.length, 3);
    assert.equal(el.rows[2].cells[1].rowSpan, 2);
    assert.equal(el.rows[1].cells[2].fill.color, '#ffff00');
    assert.equal(G.toTSV(el, { r0: 1, c0: 1, r1: 1, c1: 2 }), 'H&1\t2');
    assert.match(G.toHtml(el, { r0: 1, c0: 1, r1: 3, c1: 2 }), /<td rowspan="2">r<\/td>/);
    const nt = G.tableFromMatrix(G.parseTSV('a\tb\n1\t2'), { w: 400 });
    assert.equal(nt.w, 400); assert.equal(nt.rows.length, 2); assert.equal(nt.style.styleId, G.DEFAULT_STYLE_ID);
  } },
  { name: '[F:TBL-037][F:TBL-038][F:TBL-061] worksheet: formulas, number formats, picture, cached values for the embedded workbook', run: () => {
    const ws = sampleSheet();
    const disp = sheetDisplay(ws);
    assert.deepEqual(disp[1], ['North', '120', '135', '150', '405']);
    assert.equal(disp[3][4], '700');
    ws.fmt.E2 = { kind: 'currency', symbol: '$', decimals: 0 };
    assert.equal(sheetDisplay(ws)[1][4], '$405');
    const ex = sheetForExport(ws);
    assert.deepEqual(ex[1][4], { v: 405, f: 'SUM(B2:D2)' });
    assert.deepEqual(ex[1][1], { v: 120, f: null });
    const svg = worksheetSvg(ws, theme);
    assert.ok(svg.startsWith('<svg') && svg.includes('$405') && svg.includes('North'));
    const e = normalizeWorksheet({ cells: [['1', '2'], ['=A1+B1']] });
    assert.deepEqual(e.cells[1], ['=A1+B1', '']);
    assert.equal(e.colW.length, 2);
  } },
  { name: '[F:TBL-059] PPTX baking: calculated-table extras become explicit cell looks, plain styles need none', run: () => {
    const el = tbl(4, 2);
    el.style = { ...el.style, styleId: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}' };
    assert.equal(bakeTable(el, theme), null);
    el.style.headerRows = 2;
    const b = bakeTable(el, theme);
    assert.equal(b[1][0].fill, '#4472c4');
    assert.equal(b[1][0].color, '#ffffff');
    assert.equal(b[0][0], null, 'the first header row is the PPTX format\'s own');
    el.style.headerRows = 1;
    el.style.rules = [{ range: '', op: 'eq', value: 'x', fill: '#00ff00' }];
    G.setCellText(el.rows[2].cells[1], 'x');
    assert.deepEqual(bakeTable(el, theme)[2][1], { fill: '#00ff00' });
  } },
  { name: 'model: new tables use Medium Style 2 - Accent 1; old documents keep the legacy look; worksheet defaults', run: () => {
    const t = makeElement('table', makeTable(2, 2, 200, 80));
    assert.equal(t.style.styleId, '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}');
    const doc = normalizeDoc({ slides: [{ elements: [{ type: 'table', id: 'a', cols: [100], rows: [{ h: 20, cells: [{ text: null }] }], style: { header: true } }] }] });
    const st = doc.slides[0].elements[0].style;
    assert.equal(st.styleId, null);
    assert.equal(st.headerRows, 1);
    assert.deepEqual(st.rules, []);
    const w = makeElement('worksheet', {});
    assert.equal(w.showGrid, true);
    assert.deepEqual(w.cells, [['']]);
  } },
  { name: 'strings and icons of the tables package exist in both languages', run: () => {
    for (const k of Object.keys(STRINGS).filter((x) => x.startsWith('tbl.') || x.startsWith('cmd.tbl'))) assert.ok(STRINGS[k][0] && STRINGS[k][1], k);
    for (const k of ['all', 'outside', 'inside', 'top', 'bottom', 'left', 'right', 'insideH', 'insideV', 'none', 'diagDown', 'diagUp']) { assert.ok(STRINGS[`cmd.tblBorder_${k}`], k); assert.ok(TABLE_ICONS[`tblBorder_${k}`], k); }
    for (const [k, v] of Object.entries(TABLE_ICONS)) assert.ok(v.startsWith('<svg') && /#[0-9a-f]{6}/i.test(v) && !/undefined|NaN/.test(v), k);
  } },
];
