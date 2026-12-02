// The properties panel's symbol analysis (src/lib/symbols.js) across languages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/lang-go';
import { rust } from '@codemirror/lang-rust';
import { php } from '@codemirror/lang-php';
import { symbolAt, selectionInfo } from '../src/lib/symbols.js';

// The symbol at the n-th (default: last) occurrence of `at` in `code`.
function sym(lang, code, at, nth = -1) {
  const st = EditorState.create({ doc: code, extensions: [lang] });
  let i = -1;
  if (nth < 0) i = code.lastIndexOf(at);
  else for (let k = 0; k <= nth; k++) i = code.indexOf(at, i + 1);
  return symbolAt(st, i + 1);
}

const JS = 'const TAX: number = 0.1;\nfunction total(orders, discount = 0) {\n  let sum = 0;\n  return sum * (1 + TAX) - discount;\n}\nclass Cart { items = []; add(item) { this.items.push(item); return this; } }\nconst twice = (q) => q * 2;\ntotal([], 1);\nlet n = 1;\nn = 2;\n';

test('JavaScript / TypeScript: variables, functions, methods, classes, parameters', () => {
  const tax = sym(javascript({ typescript: true }), JS, 'TAX');
  assert.equal(tax.kind, 'variable');
  assert.equal(tax.definition.line, 1);
  assert.equal(tax.keyword, 'const');
  assert.equal(tax.type, 'number');
  assert.equal(tax.value, '0.1');
  assert.equal(tax.occurrences.length, 2);
  const fn = sym(javascript({ typescript: true }), JS, 'total(');
  assert.equal(fn.kind, 'function');
  assert.deepEqual(fn.params, ['orders', 'discount']);
  assert.equal(fn.returns, 1);
  assert.deepEqual(fn.range, { from: 2, to: 5 });
  assert.equal(fn.signature, 'function total(orders, discount = 0)');
  assert.equal(sym(javascript(), JS, 'Cart').kind, 'class');
  const add = sym(javascript(), JS, 'add(');
  assert.equal(add.kind, 'method');
  assert.equal(add.scope.kind, 'class');
  assert.equal(add.scope.name, 'Cart');
  assert.equal(sym(javascript(), JS, 'twice').kind, 'function');
  const param = sym(javascript(), JS, 'discount;');
  assert.equal(param.kind, 'parameter');
  assert.equal(param.scope.name, 'total');
  const n = sym(javascript(), JS, 'n = 2');
  assert.equal(n.definition.line, 9, 'a reassignment is a write, not the definition');
  assert.equal(n.writes, 2);
});

test('Python, Java, C++, Go, Rust and PHP definitions are found', () => {
  const py = sym(python(), 'total = 5\ndef add(a, b=2):\n    return a + b\nprint(total)\n', 'total)');
  assert.equal(py.kind, 'variable');
  assert.equal(py.definition.line, 1);
  assert.deepEqual(sym(python(), 'def add(a, b=2):\n    return a + b\nadd(1)\n', 'add(1').params, ['a', 'b']);
  const jv = sym(java(), 'class Box {\n  int size = 1;\n  int add(int a, int b) { return a + b; }\n}\n', 'add');
  assert.equal(jv.kind, 'method');
  assert.deepEqual(jv.params, ['a', 'b']);
  const c = sym(cpp(), 'int total = 5;\nint add(int a, int b) {\n  return a + b + total;\n}\n', 'total;');
  assert.equal(c.definition.line, 1);
  assert.equal(sym(cpp(), 'int add(int a) { return a; }\n', 'add').kind, 'function');
  assert.equal(sym(go(), 'package m\nfunc add(a int) int {\n  return a\n}\n', 'add').kind, 'function');
  const rs = sym(rust(), 'fn add(a: i32) -> i32 {\n  a\n}\nstruct Pt { x: i32 }\n', 'Pt');
  assert.equal(rs.kind, 'class');
  assert.equal(rs.keyword, 'struct');
  const ph = sym(php(), '<?php\n$total = 5;\necho $total;\n', '$total;');
  assert.equal(ph.definition.line, 2);
});

test('not on a name: no symbol; plain text falls back to the word; selections are counted', () => {
  assert.equal(sym(javascript(), 'let a = 1 + 2;\n', '+'), null);
  const word = symbolAt(EditorState.create({ doc: 'apple pie and apple tart' }), 2);
  assert.equal(word.kind, 'word');
  assert.equal(word.occurrences.length, 2);
  const st = EditorState.create({ doc: 'one two\nthree', selection: { anchor: 0, head: 13 } });
  assert.deepEqual([selectionInfo(st).chars, selectionInfo(st).words, selectionInfo(st).lines], [13, 3, 2]);
  assert.equal(selectionInfo(EditorState.create({ doc: 'x' })), null);
});

test('the properties panel is the right panel: title bar, View menu, fold rail and settings', async () => {
  const fs = await import('node:fs');
  const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const app = read('src/App.jsx');
  assert.match(app, /id === 'panel:right'\) \{ const s = settingsRef\.current; changeSettings\(s\.propsVisible \?/);
  assert.match(app, /\{ id: 'toggle:propsVisible', icon: 'properties'/);
  assert.match(app, /<PanelRail side="right" icon="properties"/);
  assert.match(read('core/session.js'), /propsVisible: true,/);
  assert.match(read('src/components/PanelRail.jsx'), /side === 'left' \? 'panelLeft' : side === 'right' \? 'panelRight' : 'panelBottom'/);
});
