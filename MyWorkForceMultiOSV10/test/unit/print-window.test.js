import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { defaultSetup, geometryOf, pagesInRange, PAPERS } = await import('../../src/ui/printwin.js');

describe('Print window', () => {
  test('paper, orientation and margins give the page and its content box in millimetres', () => {
    const a4 = geometryOf(defaultSetup());
    assert.equal(a4.width, 210);
    assert.equal(a4.height, 297);
    assert.deepEqual(a4.margins, { top: 15, right: 15, bottom: 15, left: 15 });
    assert.equal(a4.inner.width, 180);
    assert.equal(a4.inner.height, 297 - 30 - 9 - 8, 'header and footer take their room');
    const wide = geometryOf({ ...defaultSetup(), paper: 'A3', orientation: 'landscape', margin: 'narrow', header: false, footer: false });
    assert.deepEqual([wide.width, wide.height], [420, 297]);
    assert.equal(wide.inner.height, 297 - 16);
    const custom = geometryOf({ ...defaultSetup(), margin: 'custom', custom: { top: 30, right: 10, bottom: 99, left: -5 } });
    assert.deepEqual(custom.margins, { top: 30, right: 10, bottom: 60, left: 0 }, 'custom margins stay within 0-60 mm');
  });

  test('every common paper is offered', () => {
    for (const name of ['A3', 'A4', 'A5', 'B4', 'B5', 'Letter', 'Legal']) assert.ok(PAPERS[name], name);
  });

  test('a page range picks pages inside the document, or all when it makes no sense', () => {
    assert.deepEqual(pagesInRange('1-3, 5', 8), [1, 2, 3, 5]);
    assert.deepEqual(pagesInRange('6-4', 8), [4, 5, 6]);
    assert.deepEqual(pagesInRange('7-12', 8), [7, 8]);
    assert.deepEqual(pagesInRange('', 3), [1, 2, 3]);
    assert.deepEqual(pagesInRange('abc', 2), [1, 2]);
  });
});

describe('Print window page setup', async () => {
  const { normalizeSetup, fillTokens, fontSizeOf, lineHeightOf } = await import('../../src/ui/printwin.js');

  test('a custom paper size is kept within 50-1200 mm and turns with the orientation', () => {
    const page = geometryOf({ ...defaultSetup(), paper: 'custom', paperWidth: 100, paperHeight: 2000, orientation: 'landscape' });
    assert.deepEqual([page.width, page.height], [1200, 100]);
  });

  test('header and footer words take the page values', () => {
    const text = fillTokens('{title} - {page} / {pages} ({date}) {nothing}', { title: 'Plan', page: 3, pages: 9, date: '2026-12-07' });
    assert.equal(text, 'Plan - 3 / 9 (2026-12-07) {nothing}');
  });

  test('an older setup without the date in the footer keeps it off; text size and spacing stay in range', () => {
    assert.equal(normalizeSetup({ date: false }).footerCenter, '');
    assert.equal(normalizeSetup({ date: true }).footerCenter, '{date}');
    assert.equal('date' in normalizeSetup({ date: true }), false);
    assert.equal(fontSizeOf({ fontSize: 40 }), 18);
    assert.equal(fontSizeOf({ fontSize: 'x' }), 10);
    assert.equal(lineHeightOf({ lineHeight: 0.2 }), 1);
  });
});
