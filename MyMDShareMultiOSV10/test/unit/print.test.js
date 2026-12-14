// The print window's page options: validation, paper and margins, and the @page rule with headers,
// footers and page numbers that the printer sees.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPageRange, contentValue, marginsOf, normalizePrint, pageCss, paperSize, PRINT_DEFAULTS } from '../../src/popup-notes.js';

test('print options: bad values fall back to the defaults', () => {
  const o = normalizePrint({ paper: 'Z9', orientation: 'up', margin: 'huge', scale: 9999, copies: -3, fontSize: 'x', perSheet: 3, duplex: 'both', pageNumbers: 'middle', pageRange: '5-2' });
  assert.equal(o.paper, 'A4');
  assert.equal(o.orientation, 'portrait');
  assert.equal(o.margin, 'normal');
  assert.equal(o.scale, 400);
  assert.equal(o.copies, 1);
  assert.equal(o.fontSize, PRINT_DEFAULTS.fontSize);
  assert.equal(o.perSheet, 1);
  assert.equal(o.duplex, 'none');
  assert.equal(o.pageNumbers, 'bottomCenter');
  assert.equal(o.pageRange, '');
});

test('print options: page ranges are cleaned', () => {
  assert.equal(cleanPageRange('1-3, 5'), '1-3,5');
  assert.equal(cleanPageRange(' 2 ; 4-4 '), '2,4-4');
  assert.equal(cleanPageRange('0-2'), '');
  assert.equal(cleanPageRange('1-'), '');
});

test('print options: paper turns for landscape; custom sizes and margins', () => {
  assert.deepEqual(paperSize(normalizePrint({ paper: 'A4', orientation: 'landscape' })), { width: 297, height: 210 });
  assert.deepEqual(paperSize(normalizePrint({ paper: 'custom', customWidth: 100, customHeight: 150 })), { width: 100, height: 150 });
  assert.deepEqual(marginsOf(normalizePrint({ margin: 'wide' })), [25, 25, 25, 25]);
  assert.deepEqual(marginsOf(normalizePrint({ margin: 'custom', marginTop: 10, marginRight: 12, marginBottom: 14, marginLeft: 200 })), [10, 12, 14, 80]);
});

test('print options: header, footer and page numbers become @page margin boxes', () => {
  assert.equal(contentValue('{title} - {page}/{pages}', { title: 'Note' }), '"Note" " - " counter(page) "/" counter(pages)');
  const css = pageCss(normalizePrint({ header: '{title}', footer: '{date}', pageNumbers: 'bottomRight', pageFormat: 'n', margin: 'custom', marginTop: 20 }), { title: 'A "quoted" note', date: '2026-12-13' });
  assert.match(css, /@page \{ size: 210mm 297mm; margin: 20mm 16mm 16mm 16mm;/);
  assert.match(css, /@top-center \{ content: "A \\"quoted\\" note";/);
  assert.match(css, /@bottom-left \{ content: "2026-12-13";/);
  assert.match(css, /@bottom-right \{ content: counter\(page\);/);
  assert.doesNotMatch(css, /@bottom-center/);
  const none = pageCss(normalizePrint({ pageNumbers: 'none', color: 'gray', linkUrls: true }));
  assert.doesNotMatch(none, /counter\(page\)/);
  assert.match(none, /grayscale\(1\)/);
  assert.match(none, /attr\(href\)/);
});
