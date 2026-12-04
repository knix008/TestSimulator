// Structure tab, DOCX container, print settings and the column ruler setting (pure parts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { markdownStructure, structureCounts } from '../src/domain/structure.js';
import { crc32, zipStored } from '../src/domain/docx.js';
import { normalizeSettings, DEFAULTS } from '../src/domain/settings.js';

test('structure: headings nest, blocks sit under their heading with the right line numbers', () => {
  const md = ['---', 'title: x', '---', 'intro', '', '# One', '', 'text', '', '- a', '- b', '', '## Two', '', '| A | B |', '|---|---|', '| 1 | 2 |', '', '```js', 'x', 'y', '```', '', '# Three', '- [x] done', '- [ ] todo'].join('\n');
  const s = markdownStructure(md);
  assert.deepEqual(s.map((n) => [n.type, n.line]), [['frontMatter', 1], ['paragraph', 4], ['heading', 6], ['heading', 24]]);
  const one = s[2];
  assert.deepEqual(one.children.map((n) => [n.type, n.line]), [['paragraph', 8], ['bullets', 10], ['heading', 13]]);
  assert.equal(one.children[1].count, 2);
  const two = one.children[2];
  assert.deepEqual(two.children.map((n) => [n.type, n.line, n.columns ?? n.lines]), [['table', 15, 2], ['code', 19, 2]]);
  assert.deepEqual(s[3].children[0], { type: 'tasks', label: 'done', line: 25, count: 2, done: 1 });
  assert.equal(structureCounts(s).heading, 3);
  assert.deepEqual(markdownStructure(''), []);
  assert.equal(markdownStructure('a\r\n\r\n# B\r\n').at(-1).line, 3, 'CRLF lines count once');
});

test('docx container: a valid stored ZIP (signatures, CRC, central directory)', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const zip = zipStored([['a.txt', 'hello'], ['dir/b.bin', new Uint8Array([1, 2, 3])]]);
  const view = new DataView(zip.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const end = zip.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  assert.equal(view.getUint16(end + 10, true), 2);
  const central = view.getUint32(end + 16, true);
  assert.equal(view.getUint32(central, true), 0x02014b50);
  assert.equal(new TextDecoder().decode(zip.slice(30 + 5, 30 + 10)), 'hello');
});

test('column ruler settings: on by default at 80, column kept in range', () => {
  assert.equal(DEFAULTS.columnRuler, true);
  assert.equal(DEFAULTS.rulerColumn, 80);
  assert.equal(normalizeSettings({ rulerColumn: 5 }).rulerColumn, 20);
  assert.equal(normalizeSettings({ rulerColumn: '120' }).rulerColumn, 120);
  assert.equal(normalizeSettings({ columnRuler: false }).columnRuler, false);
  assert.equal(normalizeSettings({ rightTab: 'structure' }).rightTab, 'structure');
});
