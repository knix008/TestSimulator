// The inspector: the element at the caret and the Markdown its fields write back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyInspect, formatTable, inspectAt } from '../../src/domain/inspect.js';

const NOTE = [
  '---', 'tags: [a]', '---',
  '## Title ^h1',
  'See [[Other note#Part|there]] and [site](https://example.com "Home") #idea $x^2$ [^1]',
  '- [ ] buy milk',
  '    1. step',
  '> [!tip]- Hint',
  '> line one',
  '',
  '| Name | Qty |',
  '| --- | ---: |',
  '| 사과 | 3 |',
  '',
  '```js',
  'let a = 1;',
  '```',
  '$$',
  'e = mc^2',
  '$$',
  '[^1]: The note.',
  '***',
  'Plain text.',
];
const at = (line, ch) => inspectAt(NOTE, { line, ch });
const write = (line, ch, values, action, index = 0) => { const el = at(line, ch)[index]; return applyInspect(NOTE, el, values, action).text; };

test('inspector: block kinds', () => {
  assert.deepEqual([0, 3, 5, 6, 7, 8, 10, 12, 14, 15, 17, 18, 20, 21, 22].map((l) => at(l, 0).at(-1)?.kind),
    ['frontmatter', 'heading', 'task', 'listItem', 'callout', 'callout', 'table', 'table', 'code', 'code', 'mathBlock', 'mathBlock', 'footnote', 'hr', 'paragraph']);
  assert.deepEqual(at(9, 0), []);
});

test('inspector: inline elements come before their block', () => {
  const line = NOTE[4];
  const kinds = ['[[Other', '[site', '#idea', '$x', '[^1'].map((s) => at(4, line.indexOf(s) + 1)[0].kind);
  assert.deepEqual(kinds, ['wikilink', 'link', 'tag', 'mathInline', 'footnoteRef']);
  assert.equal(at(4, line.indexOf('[[Other') + 2).length, 2);
  assert.equal(write(4, line.indexOf('[[Other') + 2, { alias: '', section: 'Intro' }), '[[Other note#Intro]]');
  assert.equal(write(4, line.indexOf('[site') + 1, { title: '' }), '[site](https://example.com)');
  assert.equal(write(4, line.indexOf('#idea') + 1, { name: 'big idea' }), '#big-idea');
});

test('inspector: blocks write back', () => {
  assert.equal(write(3, 0, { level: '3' }), '### Title ^h1');
  assert.equal(write(5, 0, { done: true, indent: 1 }), '    - [x] buy milk');
  assert.equal(write(6, 0, { style: 'bullet' }), '    - step');
  assert.equal(write(7, 0, { type: 'warning', fold: 'none', body: 'a\n\nb' }), '> [!warning] Hint\n> a\n>\n> b');
  assert.equal(write(14, 0, { lang: 'python', code: 'a = 1' }), '```python\na = 1\n```');
  assert.equal(write(17, 0, { tex: 'a+b' }), '$$\na+b\n$$');
  assert.equal(write(21, 0, { style: '---' }), '---');
});

test('inspector: table cell, alignment and rows / columns', () => {
  const el = at(12, NOTE[12].indexOf('3'))[0];
  assert.equal(el.kind, 'table');
  assert.deepEqual([el.fields[0].value, el.fields[1].value, el.info.row, el.info.col], ['3', 'right', 1, 2]);
  assert.equal(write(12, NOTE[12].indexOf('3'), { cell: '5', align: 'center' }), '| Name | Qty |\n| ---- | :-: |\n| 사과 | 5   |');
  assert.equal(write(12, 2, {}, 'rowBelow').split('\n').length, 4);
  assert.equal(write(12, 2, {}, 'colRight').split('\n')[0], '| Name |     | Qty |');
  assert.equal(write(12, 2, {}, 'deleteCol'), '| Qty |\n| --: |\n| 3   |');
  assert.equal(formatTable({ header: ['a'], rows: [], aligns: ['left'] }), '| a   |\n| :-- |');
});
