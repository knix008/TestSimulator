// Table sizes set with the mouse (domain/tablesize.js) and how the reading view draws them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCols, parseTableSize, tableSizeHtml, tableSizeLine } from '../../src/domain/tablesize.js';
import { renderMarkdown } from '../../src/domain/markdown.js';
import { embedAt, sizedEmbed } from '../../src/editor/resize.js';

test('size lines: read, written and rounded to 100 %', () => {
  assert.deepEqual(parseTableSize('<!-- table: width=80% cols=25,40,35 -->'), { width: 80, cols: [25, 40, 35] });
  assert.deepEqual(parseTableSize('<!--table:cols=1,1-->'), { width: null, cols: [1, 1] });
  assert.equal(parseTableSize('<!-- a comment -->'), null);
  assert.equal(parseTableSize('| a |'), null);
  assert.deepEqual(normalizeCols([1, 1, 1]), [34, 33, 33]);
  assert.equal(normalizeCols([10, 20, 70.4]).reduce((a, b) => a + b, 0), 100);
  assert.equal(tableSizeLine({ width: 72.6, cols: [100, 300] }), '<!-- table: width=73% cols=25,75 -->');
  assert.equal(tableSizeLine({ cols: [1, 3] }), '<!-- table: cols=25,75 -->');
});

test('a sized table: fixed layout with a column group; a size of another column count is left out', () => {
  const html = tableSizeHtml({ width: 60, cols: [30, 70] }, 2);
  assert.match(html.style, /width:60%/);
  assert.match(html.style, /table-layout:fixed/);
  assert.equal(html.colgroup, '<colgroup><col style="width:30%"><col style="width:70%"></colgroup>');
  assert.equal(tableSizeHtml({ width: null, cols: [30, 70] }, 3).colgroup, '');
  const out = renderMarkdown('<!-- table: width=50% cols=20,80 -->\n| a | b |\n| --- | --- |\n| 1 | 2 |\n').html;
  assert.match(out, /<table style="width:50%;table-layout:fixed"><colgroup><col style="width:20%"><col style="width:80%"><\/colgroup>/);
  assert.doesNotMatch(out, /table:/, 'the size line is not shown');
  assert.doesNotMatch(renderMarkdown('| a |\n| --- |\n| 1 |\n').html, /colgroup/);
});

test('picture embeds: found at a position and written with a width', () => {
  const wiki = embedAt('see ![[pic.png|200]] here', 4);
  assert.deepEqual(wiki, { from: 4, to: 20, kind: 'wiki', target: 'pic.png', label: '200' });
  assert.equal(sizedEmbed(wiki, 333.3), '![[pic.png|333]]');
  const md = embedAt('![a cat|50x40](img/cat.png)', 0);
  assert.equal(md.kind, 'md');
  assert.equal(sizedEmbed(md, 120), '![a cat|120](img/cat.png)');
  assert.equal(embedAt('plain text', 0), null);
});
