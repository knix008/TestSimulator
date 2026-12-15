// The print window's page setup and page breaks (src/print/printwin.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chooseBreaks, DEFAULT_PRINT, headerFooter, normalizePrint, pageCss, parseRanges, rangesText, sheetOf, titleOf,
} from '../../src/print/printwin.js';

test('the page setup is repaired and margin presets fill the four margins', () => {
  const p = normalizePrint({ paper: 'nope', orientation: 'sideways', copies: 500, scale: 7, margins: 'narrow', header: 'x', range: 'some' });
  assert.equal(p.paper, 'A4');
  assert.equal(p.orientation, 'portrait');
  assert.equal(p.copies, 99);
  assert.equal(p.scale, 25);
  assert.deepEqual([p.marginTop, p.marginBottom, p.marginLeft, p.marginRight], [10, 10, 10, 10]);
  assert.equal(p.header, DEFAULT_PRINT.header);
  assert.equal(p.range, 'all');
  const custom = normalizePrint({ margins: 'custom', marginTop: 99, marginLeft: -3 });
  assert.equal(custom.marginTop, 60);
  assert.equal(custom.marginLeft, 0);
});

test('the sheet turns with the orientation; a custom paper keeps its size', () => {
  assert.deepEqual(sheetOf(normalizePrint({ paper: 'A4' })), [210, 297]);
  assert.deepEqual(sheetOf(normalizePrint({ paper: 'A4', orientation: 'landscape' })), [297, 210]);
  assert.deepEqual(sheetOf(normalizePrint({ paper: 'custom', customWidth: 100, customHeight: 150 })), [100, 150]);
  assert.match(pageCss(normalizePrint({ paper: 'Letter', orientation: 'landscape' })), /size: 279.4mm 215.9mm; margin: 0/);
  assert.match(pageCss(normalizePrint({ color: 'gray' })), /grayscale/);
});

test('page ranges are read and written as the printer takes them', () => {
  assert.deepEqual(parseRanges('1-3, 5', 10), [1, 2, 3, 5]);
  assert.deepEqual(parseRanges('8-', 10), [8, 9, 10]);
  assert.deepEqual(parseRanges('2-40', 4), [2, 3, 4]);
  assert.equal(parseRanges('3-1', 10), null);
  assert.equal(parseRanges('a', 10), null);
  assert.equal(parseRanges('', 10), null);
  assert.equal(rangesText([1, 2, 3, 5, 7, 8]), '1-3,5,7-8');
});

test('header and footer text, and a plain first page', () => {
  const p = normalizePrint({ header: 'titleDate', footer: 'pageTotal' });
  assert.deepEqual(headerFooter(p, { title: 'Guide', date: 'Today' }, 2, 9), { head: 'Guide  ·  Today', foot: '2 / 9' });
  assert.deepEqual(headerFooter({ ...p, firstPagePlain: true }, { title: 'Guide' }, 1, 9), { head: '', foot: '' });
  assert.equal(headerFooter(normalizePrint({ footer: 'page', header: 'none' }), {}, 3, 4).foot, '3');
  assert.equal(titleOf('<title>A &amp; B</title>'), 'A & B');
});

test('pages end between lines, never through a picture, and fill at least a third', () => {
  // Lines of 20 px from 0 to 1000; a picture from 290 to 400; pages hold 300 px.
  const lines = Array.from({ length: 50 }, (_, i) => [i * 20, i * 20 + 18]).filter(([a, b]) => b <= 290 || a >= 400);
  const atoms = [...lines, [290, 400]];
  const candidates = [...lines.map(([a]) => a), 290, 400];
  const ends = chooseBreaks(1000, 300, candidates, atoms);
  assert.equal(ends.at(-1), 1000);
  assert.equal(ends[0], 290, 'the picture goes to the next page');
  for (let i = 0; i < ends.length; i += 1) {
    const start = i ? ends[i - 1] : 0;
    assert.ok(ends[i] - start <= 300, `page ${i + 1} fits`);
    assert.ok(!atoms.some(([a, b]) => a < ends[i] - 0.5 && b > ends[i] + 0.5) || i === ends.length - 1, `page ${i + 1} cuts nothing`);
  }
  // Nothing to end at: full pages.
  assert.deepEqual(chooseBreaks(700, 300, [], []), [300, 600, 700]);
  // A picture taller than a page cannot stay whole.
  assert.deepEqual(chooseBreaks(500, 300, [], [[0, 500]]), [300, 500]);
  assert.deepEqual(chooseBreaks(200, 300, [100], []), [200]);
});
