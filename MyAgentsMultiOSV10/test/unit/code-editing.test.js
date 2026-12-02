// The code window's text edits (src/ui/code/editing.js): colouring, Tab / Shift+Tab, Enter, Ctrl+/, tidy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { highlight, position, indent, newline, toggleComment, tidy, insert } from '../../src/ui/code/editing.js';

test('colouring: comments, strings, numbers, keywords, literals and the code window\'s names; HTML is escaped', () => {
  const html = highlight('// note <b>\nconst a = "x<y" + 42; return builtin(input) ?? null;');
  assert.match(html, /<span class="c-com">\/\/ note &lt;b&gt;<\/span>/);
  assert.match(html, /<span class="c-key">const<\/span>/);
  assert.match(html, /<span class="c-str">"x&lt;y"<\/span>/);
  assert.match(html, /<span class="c-num">42<\/span>/);
  assert.match(html, /<span class="c-name">builtin<\/span>\(<span class="c-name">input<\/span>\)/);
  assert.match(html, /<span class="c-lit">null<\/span>/);
  assert.ok(!/c-key">Const/.test(highlight('Const')), 'case-sensitive keywords');
  assert.ok(highlight('a\n').endsWith('\n '), 'a trailing newline keeps its line');
  const plain = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const code = 'const s = `a ${b}`; /* c */ x = \'q\' & 1;';
  assert.equal(plain(highlight(code)), code, 'the text is unchanged');
});

test('line and column of the caret', () => {
  assert.deepEqual(position('ab\ncd\nef', 4), { line: 2, col: 2, lines: 3 });
  assert.deepEqual(position('', 0), { line: 1, col: 1, lines: 1 });
});

test('Tab inserts two spaces; with a selection it indents lines; Shift+Tab takes them off', () => {
  assert.deepEqual(indent('ab', 1, 1), { text: 'a  b', start: 3, end: 3 });
  const t = 'one\ntwo\nthree';
  const r = indent(t, 0, 7);
  assert.equal(r.text, '  one\n  two\nthree');
  assert.deepEqual([r.start, r.end], [2, 11]);
  const back = indent(r.text, r.start, r.end, true);
  assert.equal(back.text, t);
  assert.equal(indent('x', 0, 0, true).text, 'x');
});

test('Enter keeps the indentation, adds a level after { and splits {}', () => {
  assert.deepEqual(newline('  a', 3, 3), { text: '  a\n  ', start: 6, end: 6 });
  assert.equal(newline('if (x) {', 8, 8).text, 'if (x) {\n  ');
  const r = newline('f({})', 3, 3);
  assert.equal(r.text, 'f({\n  \n})');
  assert.equal(r.start, 6);
});

test('Ctrl+/ comments and uncomments the touched lines at their common indentation', () => {
  const r = toggleComment('  a\n    b\n\n  c', 0, 12);
  assert.equal(r.text, '  // a\n  //   b\n\n  // c');
  assert.equal(toggleComment(r.text, 0, r.text.length).text, '  a\n    b\n\n  c');
});

test('tidy re-indents by brackets, leaving strings, comments and template text alone', () => {
  assert.equal(tidy('if (a) {\nreturn [\n1,\n"}",\n];\n}\n// {\nx'), 'if (a) {\n  return [\n    1,\n    "}",\n  ];\n}\n// {\nx');
  assert.equal(tidy('const s = `\n  keep {\n`;\ny'), 'const s = `\n  keep {\n`;\ny');
});

test('insert puts text at the selection', () => {
  assert.deepEqual(insert('a-b', 1, 2, 'XY'), { text: 'aXYb', start: 3, end: 3 });
});
