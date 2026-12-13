// Multiple cursors (editor/cursors.js) and Vim key bindings (editor/vim.js), in a real page: typing and
// deleting at every cursor as one undo step, adding cursors above and below, the next and every
// occurrence of a word, copy and paste one line per cursor; Vim motions, operators with counts and text
// objects, visual mode, the "." repeat, undo and :s.
import assert from 'node:assert/strict';
import test from 'node:test';

const browser = typeof document !== 'undefined';
const { MarkdownEditor } = browser ? await import('../../src/editor/editor.js') : {};
const { posCmp, wordLeft, wordRight } = await import('../../src/editor/cursors.js');
const { wordForward, wordEnd, wordBack } = await import('../../src/editor/vim.js');

function make(text = '', options = {}) {
  const parent = document.createElement('div');
  parent.style.cssText = 'position:absolute;left:0;top:0;width:800px;height:600px';
  document.body.append(parent);
  const editor = new MarkdownEditor(parent, { renderRegion: () => '<div>region</div>' }, options);
  editor.setValue(text);
  return { editor, done: () => { editor.destroy?.(); parent.remove(); } };
}
const at = (line, ch) => ({ line, ch });
const skip = browser ? false : 'needs a page (runs under cargo xtask test)';
const input = (inputType, data = null) => ({ inputType, data, preventDefault() {} });
const heads = (editor) => editor.selections().map((s) => [s.head.line, s.head.ch]);

test('positions: compare, words left and right', () => {
  assert.equal(posCmp(at(1, 2), at(1, 3)) < 0, true);
  assert.equal(posCmp(at(2, 0), at(1, 9)) > 0, true);
  assert.equal(posCmp(at(1, 1), at(1, 1)), 0);
  assert.equal(wordRight('hello big world', 0), 5);
  assert.equal(wordRight('hello big world', 5), 9, 'spaces first, then the word');
  assert.equal(wordLeft('hello big world', 9), 6);
  assert.equal(wordLeft('a.b', 3), 2, 'punctuation is a word of its own');
});

test('vim word motions: w, e, b over words and punctuation', () => {
  const text = 'foo.bar baz\n  next';
  assert.equal(wordForward(text, 0, false), 3);
  assert.equal(wordForward(text, 0, true), 8);
  assert.equal(wordForward(text, 8, false), 14, 'over the line end to the next word');
  assert.equal(wordEnd(text, 0, false), 2);
  assert.equal(wordBack(text, 8, false), 4);
  assert.equal(wordBack(text, 14, true), 8);
});

test('multiple cursors: add below, type and delete everywhere, one undo step', { skip }, () => {
  const { editor, done } = make('abc\nabc\nabc');
  editor.setSelection(at(0, 1));
  editor.addCursor(1);
  editor.addCursor(1);
  assert.deepEqual(heads(editor).sort(), [[0, 1], [1, 1], [2, 1]]);
  editor.multiInput(input('insertText', 'X'));
  assert.equal(editor.value, 'aXbc\naXbc\naXbc');
  editor.multiInput(input('deleteContentBackward'));
  editor.multiInput(input('deleteContentBackward'));
  assert.equal(editor.value, 'bc\nbc\nbc');
  editor.undo();
  assert.equal(editor.value, 'aXbc\naXbc\naXbc', 'the deletions are one step');
  editor.undo();
  assert.equal(editor.value, 'abc\nabc\nabc', 'the typing is one step');
  done();
});

test('multiple cursors: Enter and Tab at every cursor; Esc leaves one', { skip }, () => {
  const { editor, done } = make('ab\ncd');
  editor.setSelections([{ anchor: at(0, 1), head: at(0, 1) }, { anchor: at(1, 1), head: at(1, 1) }]);
  editor.multiInput(input('insertParagraph'));
  assert.equal(editor.value, 'a\nb\nc\nd');
  assert.deepEqual(heads(editor).sort(), [[1, 0], [3, 0]]);
  editor.multiKey({ key: 'Tab', preventDefault() {} });
  const unit = editor.options.useTab ? '\t' : ' '.repeat(editor.options.tabSize);
  assert.equal(editor.value, `a\n${unit}b\nc\n${unit}d`);
  editor.multiKey({ key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(editor.value, 'a\nb\nc\nd');
  editor.multiKey({ key: 'Escape', preventDefault() {} });
  assert.equal(editor.hasCursors(), false);
  done();
});

test('multiple cursors: overlapping selections merge; arrows move every cursor', { skip }, () => {
  const { editor, done } = make('one two three');
  editor.setSelections([{ anchor: at(0, 0), head: at(0, 5) }, { anchor: at(0, 3), head: at(0, 7) }, { anchor: at(0, 10), head: at(0, 10) }]);
  assert.equal(editor.selections().length, 2);
  editor.setSelections([{ anchor: at(0, 1), head: at(0, 1) }, { anchor: at(0, 5), head: at(0, 5) }]);
  editor.moveCursors('ArrowRight', false, false);
  assert.deepEqual(heads(editor).sort(), [[0, 2], [0, 6]]);
  editor.moveCursors('End', false, false);
  assert.equal(editor.selections().length, 1, 'two cursors at the same place become one');
  done();
});

test('select next and all occurrences of a word, then type over them', { skip }, () => {
  const { editor, done } = make('cat dog cat\ncatalog cat');
  editor.setSelection(at(0, 1));
  editor.selectNextOccurrence();
  assert.equal(editor.textBetween(editor.sel.anchor, editor.sel.head), 'cat', 'the word under the cursor first');
  editor.selectNextOccurrence();
  assert.equal(editor.selections().length, 2);
  editor.selectAllOccurrences();
  assert.equal(editor.selections().length, 3, 'whole words only: not "catalog"');
  editor.multiInput(input('insertText', 'fox'));
  assert.equal(editor.value, 'fox dog fox\ncatalog fox');
  done();
});

test('copy and paste with several cursors: one line each', { skip }, () => {
  const { editor, done } = make('a1\nb2\nc3');
  editor.setSelections([0, 1, 2].map((l) => ({ anchor: at(l, 0), head: at(l, 1) })));
  let copied = '';
  editor.multiCopy({ preventDefault() {}, clipboardData: { setData: (_, text) => { copied = text; } } }, false);
  assert.equal(copied, 'a\nb\nc');
  editor.setSelections([0, 1, 2].map((l) => ({ anchor: at(l, 2), head: at(l, 2) })));
  editor.multiPaste(copied);
  assert.equal(editor.value, 'a1a\nb2b\nc3c');
  done();
});

// ───────────────────────── Vim

const keys = (editor, seq) => { for (const ch of seq) editor.vim.feed(ch); };
const esc = (editor) => { if (editor.vim.mode === 'insert') editor.vim.leaveInsert(); else if (editor.vim.mode !== 'normal') editor.vim.leaveVisual(); };

test('vim: normal mode on, motions with counts', { skip }, () => {
  const { editor, done } = make('one two three\nfour five\n\nsix', { vim: true });
  const v = editor.vim;
  assert.equal(v.mode, 'normal');
  editor.setSelection(at(0, 0));
  keys(editor, 'w');
  assert.deepEqual(editor.sel.head, at(0, 4));
  keys(editor, '2w');
  assert.deepEqual(editor.sel.head, at(1, 0));
  keys(editor, '$');
  assert.deepEqual(editor.sel.head, at(1, 8), 'on the last character, not after it');
  keys(editor, 'gg');
  assert.deepEqual(editor.sel.head, at(0, 0));
  keys(editor, 'G');
  assert.deepEqual(editor.sel.head, at(3, 0));
  keys(editor, '2G');
  assert.equal(editor.sel.head.line, 1);
  keys(editor, '}');
  assert.equal(editor.sel.head.line, 2, 'to the empty line');
  keys(editor, 'gg0fe');
  assert.deepEqual(editor.sel.head, at(0, 2));
  keys(editor, ';');
  assert.deepEqual(editor.sel.head, at(0, 11));
  done();
});

test('vim: dd, counts, p and P, u and redo', { skip }, () => {
  const { editor, done } = make('a\nb\nc\nd', { vim: true });
  editor.setSelection(at(0, 0));
  keys(editor, 'dd');
  assert.equal(editor.value, 'b\nc\nd');
  keys(editor, 'p');
  assert.equal(editor.value, 'b\na\nc\nd', 'a deleted line is put below');
  keys(editor, '2dd');
  assert.equal(editor.value, 'b\nd');
  keys(editor, 'u');
  assert.equal(editor.value, 'b\na\nc\nd');
  editor.vim.redo();
  assert.equal(editor.value, 'b\nd');
  editor.setSelection(at(0, 0));
  keys(editor, 'yyP');
  assert.equal(editor.value, 'b\nb\nd');
  done();
});

test('vim: operators with motions and text objects', { skip }, () => {
  const { editor, done } = make('alpha beta gamma', { vim: true });
  editor.setSelection(at(0, 6));
  keys(editor, 'dw');
  assert.equal(editor.value, 'alpha gamma');
  keys(editor, '0d$');
  assert.equal(editor.value, '');
  editor.setValue('say "hello there" now (a, b)');
  editor.setSelection(at(0, 8));
  keys(editor, 'di"');
  assert.equal(editor.value, 'say "" now (a, b)');
  editor.setSelection(at(0, 13));
  keys(editor, 'da(');
  assert.equal(editor.value, 'say "" now ');
  editor.setValue('Mixed Case');
  editor.setSelection(at(0, 0));
  keys(editor, 'gUiw');
  assert.equal(editor.value, 'MIXED Case');
  keys(editor, 'w~');
  assert.equal(editor.value, 'MIXED case');
  editor.setValue('    x');
  editor.setSelection(at(0, 4));
  keys(editor, '<<');
  assert.equal(editor.value.trimStart(), 'x');
  assert.ok(editor.value.length < 5);
  done();
});

test('vim: cw types a word, "." repeats the change', { skip }, () => {
  const { editor, done } = make('red red red', { vim: true });
  editor.setSelection(at(0, 0));
  keys(editor, 'cw');
  assert.equal(editor.vim.mode, 'insert');
  editor.replaceSelection('blue');
  esc(editor);
  assert.equal(editor.value, 'blue red red');
  assert.equal(editor.vim.mode, 'normal');
  keys(editor, 'w.');
  assert.equal(editor.value, 'blue blue red');
  keys(editor, 'w.');
  assert.equal(editor.value, 'blue blue blue');
  editor.setValue('x1x2x3');
  editor.setSelection(at(0, 0));
  keys(editor, 'x..');
  assert.equal(editor.value, '2x3');
  done();
});

test('vim: i a o O A I enter insert mode at the right place', { skip }, () => {
  const { editor, done } = make('  ab', { vim: true });
  editor.setSelection(at(0, 2));
  keys(editor, 'a');
  assert.deepEqual(editor.sel.head, at(0, 3));
  esc(editor);
  keys(editor, 'A');
  assert.deepEqual(editor.sel.head, at(0, 4));
  esc(editor);
  keys(editor, 'I');
  assert.deepEqual(editor.sel.head, at(0, 2));
  esc(editor);
  keys(editor, 'o');
  assert.equal(editor.value, '  ab\n  ', 'o keeps the indent');
  assert.deepEqual(editor.sel.head, at(1, 2));
  esc(editor);
  keys(editor, 'ggO');
  assert.equal(editor.value.split('\n').length, 3);
  assert.equal(editor.sel.head.line, 0);
  done();
});

test('vim: visual and visual line mode', { skip }, () => {
  const { editor, done } = make('one two\nthree\nfour', { vim: true });
  editor.setSelection(at(0, 0));
  keys(editor, 'vel');
  assert.equal(editor.vim.mode, 'visual');
  assert.equal(editor.textBetween(editor.sel.anchor, editor.sel.head), 'one ');
  keys(editor, 'd');
  assert.equal(editor.value, 'two\nthree\nfour');
  assert.equal(editor.vim.mode, 'normal');
  keys(editor, 'Vjd');
  assert.equal(editor.value, 'four');
  editor.setValue('abc');
  editor.setSelection(at(0, 0));
  keys(editor, 'vlU');
  assert.equal(editor.value, 'ABc');
  done();
});

test('vim: J joins, r replaces, x deletes, Ctrl+A adds', { skip }, () => {
  const { editor, done } = make('a\n  b\nc 9', { vim: true });
  editor.setSelection(at(0, 0));
  keys(editor, 'J');
  assert.equal(editor.value, 'a b\nc 9');
  assert.deepEqual(editor.sel.head, at(0, 1), 'on the space that joins them');
  keys(editor, '0rz');
  assert.equal(editor.value, 'z b\nc 9');
  keys(editor, 'x');
  assert.equal(editor.value, ' b\nc 9');
  editor.setSelection(at(1, 0));
  editor.vim.increment(1);
  assert.equal(editor.value, ' b\nc 10');
  done();
});

test('vim: search with / and n, :s and :%s, :<line>', { skip }, () => {
  const { editor, done } = make('foo bar\nbar foo\nfoo', { vim: true });
  editor.setSelection(at(0, 0));
  editor.vim.search = { text: 'bar', back: false };
  editor.vim.searchFor('bar', false);
  assert.deepEqual(editor.sel.head, at(0, 4));
  keys(editor, 'n');
  assert.deepEqual(editor.sel.head, at(1, 0));
  editor.vim.ex('s/foo/baz/');
  assert.equal(editor.value, 'foo bar\nbar baz\nfoo');
  editor.vim.ex('%s/foo/qux/g');
  assert.equal(editor.value, 'qux bar\nbar baz\nqux');
  editor.vim.ex('3');
  assert.equal(editor.sel.head.line, 2);
  const calls = [];
  editor.host.vimCommand = (name) => calls.push(name);
  editor.vim.ex('wq');
  assert.deepEqual(calls, ['save', 'close']);
  done();
});

test('vim off: keys type text again; a mouse selection in normal mode starts visual mode', { skip }, () => {
  const { editor, done } = make('hello world', { vim: true });
  editor.sel = { anchor: at(0, 0), head: at(0, 5) };
  editor.vim.selectionChanged();
  assert.equal(editor.vim.mode, 'visual');
  assert.deepEqual(editor.vim.vHead, at(0, 4));
  esc(editor);
  editor.setOptions({ vim: false });
  editor.applyVim();
  assert.equal(editor.vim, null);
  assert.equal(editor.el.classList.contains('vim-normal'), false);
  done();
});
