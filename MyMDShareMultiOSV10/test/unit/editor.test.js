// The Markdown editor (in a real page): text and selection, undo, smart lists, formatting commands,
// moving lines, folding, live preview (syntax hidden on lines without the caret, shown on the
// caret's line only while the editor has focus), check boxes and the [[ / # / slash suggestions.
import assert from 'node:assert/strict';
import test from 'node:test';

const browser = typeof document !== 'undefined';
const { MarkdownEditor } = browser ? await import('../../src/editor/editor.js') : {};

function make(text = '', host = {}, options = {}) {
  const parent = document.createElement('div');
  parent.style.cssText = 'position:absolute;left:0;top:0;width:800px;height:600px';
  document.body.append(parent);
  const editor = new MarkdownEditor(parent, { renderRegion: () => '<div>region</div>', ...host }, options);
  editor.setValue(text);
  return { editor, done: () => { editor.destroy?.(); parent.remove(); } };
}
const at = (line, ch) => ({ line, ch });
const skip = browser ? false : 'needs a page (runs under cargo xtask test)';

test('text in, text out; line endings become \\n', { skip }, () => {
  const { editor, done } = make('a\r\nb\rc');
  assert.equal(editor.value, 'a\nb\nc');
  assert.equal(editor.lines.length, 3);
  done();
});

test('replace a range, the caret ends after it, undo and redo', { skip }, () => {
  const { editor, done } = make('hello world');
  editor.replaceRange('there', at(0, 6), at(0, 11));
  assert.equal(editor.value, 'hello there');
  assert.deepEqual(editor.getSelection().head, at(0, 11));
  editor.undo();
  assert.equal(editor.value, 'hello world');
  editor.redo();
  assert.equal(editor.value, 'hello there');
  done();
});

test('Enter continues bullets, numbers and tasks; an empty item ends the list', { skip }, () => {
  const { editor, done } = make('- one');
  editor.setSelection(at(0, 5));
  editor.newline();
  assert.equal(editor.value, '- one\n- ');
  editor.newline();
  assert.equal(editor.value, '- one\n');
  editor.setValue('1. a');
  editor.setSelection(at(0, 4));
  editor.newline();
  assert.equal(editor.value, '1. a\n2. ');
  editor.setValue('- [x] done');
  editor.setSelection(at(0, 10));
  editor.newline();
  assert.equal(editor.value, '- [x] done\n- [ ] ');
  done();
});

test('formatting commands: wrap, headings, lists, tasks, quotes', { skip }, () => {
  const { editor, done } = make('word');
  editor.setSelection(at(0, 0), at(0, 4));
  editor.toggleWrap('**');
  assert.equal(editor.value, '**word**');
  editor.setSelection(at(0, 2), at(0, 6));
  editor.toggleWrap('**');
  assert.equal(editor.value, 'word', 'the same command takes the marks off again');
  editor.setLinePrefix('h2');
  assert.equal(editor.value, '## word');
  editor.setLinePrefix('h2');
  assert.equal(editor.value, 'word');
  editor.setValue('a\nb');
  editor.setSelection(at(0, 0), at(1, 1));
  editor.setLinePrefix('number');
  assert.equal(editor.value, '1. a\n2. b');
  editor.setLinePrefix('task');
  assert.equal(editor.value, '- [ ] a\n- [ ] b');
  editor.setLinePrefix('quote');
  assert.equal(editor.value, '> - [ ] a\n> - [ ] b');
  done();
});

test('check boxes toggle; indent and outdent; move, copy and delete lines', { skip }, () => {
  const { editor, done } = make('- [ ] a\n- b\nc');
  editor.toggleTask(0);
  assert.equal(editor.lines[0], '- [x] a');
  editor.setSelection(at(1, 3));
  editor.indent(1);
  assert.equal(editor.lines[1], '\t- b');
  editor.indent(-1);
  assert.equal(editor.lines[1], '- b');
  editor.setSelection(at(2, 0));
  editor.moveLines(-1);
  assert.equal(editor.value, '- [x] a\nc\n- b');
  editor.duplicateLines();
  assert.equal(editor.value, '- [x] a\nc\nc\n- b');
  editor.deleteLines();
  assert.equal(editor.value, '- [x] a\nc\n- b');
  done();
});

test('folding a heading hides its section until unfolded', { skip }, () => {
  const { editor, done } = make('# A\na1\na2\n# B\nb1');
  editor.toggleFold(0);
  const hidden = (line) => editor.lineEls[line]?.offsetParent === null || editor.lineEls[line]?.classList.contains('folded-away') || editor.hiddenByFold(line);
  assert.ok(hidden(1) && hidden(2));
  assert.ok(!hidden(3));
  editor.toggleFold(0);
  assert.ok(!hidden(1));
  editor.foldAll(true);
  assert.ok(hidden(1) && hidden(4));
  editor.foldAll(false);
  done();
});

test('live preview: syntax hidden away from the caret, shown on its line only with focus', { skip }, () => {
  const { editor, done } = make('# Title\n\n**bold** text', {}, { livePreview: true });
  const line = (i) => editor.lineEls[i];
  assert.ok(!line(0).classList.contains('act'), 'without focus no line is active');
  editor.focus();
  editor.setSelection(at(0, 3));
  assert.ok(line(0).classList.contains('act'));
  assert.ok(!line(2).classList.contains('act'));
  editor.el.blur();
  assert.ok(!line(0).classList.contains('act'), 'leaving the editor renders every line');
  done();
});

test('suggestions: [[ asks for notes, # for tags, / for commands; Enter takes the first', { skip }, () => {
  const asked = [];
  const host = {
    suggest(kind, query) {
      asked.push([kind, query]);
      if (kind === 'link') return [{ label: 'Start here', insert: 'Start here' }];
      if (kind === 'tag') return [{ label: 'project', insert: 'project' }];
      return [{ label: 'Heading', run: (e) => e.setLinePrefix('h1') }];
    },
  };
  const { editor, done } = make('', host);
  editor.focus();
  editor.replaceSelection('see [[Sta');
  editor.suggestCheck();
  assert.deepEqual(asked.at(-1), ['link', 'Sta']);
  editor.newline();
  assert.equal(editor.value, 'see [[Start here]]');
  editor.setValue('x #pro');
  editor.setSelection(at(0, 6));
  editor.suggestCheck();
  editor.newline();
  assert.equal(editor.value, 'x #project ');
  editor.setValue('title /');
  editor.setSelection(at(0, 7));
  editor.suggestCheck();
  assert.deepEqual(asked.at(-1), ['command', '']);
  editor.newline();
  assert.equal(editor.value, '# title ');
  editor.setValue('a/b');
  editor.setSelection(at(0, 2));
  editor.suggestCheck();
  assert.ok(!editor.suggestion, 'a slash inside a word is not a command');
  done();
});

test('pictures: a new width is written into the embed, a picture moves to another line (one undo step each)', { skip }, () => {
  const { editor, done } = make('# Title\n![[pic.png|200]]\ntext\n![alt|90](b.png) after');
  editor.resizeEmbed(1, 0, 320.4);
  assert.equal(editor.lines[1], '![[pic.png|320]]');
  editor.resizeEmbed(3, 0, 150);
  assert.equal(editor.lines[3], '![alt|150](b.png) after');
  editor.undo();
  assert.equal(editor.lines[3], '![alt|90](b.png) after');
  editor.moveEmbed(1, 0, 2, true);
  assert.deepEqual(editor.lines, ['# Title', 'text', '![[pic.png|320]]', '![alt|90](b.png) after']);
  editor.moveEmbed(3, 0, 0, false);
  assert.deepEqual(editor.lines, ['![alt|90](b.png)', '# Title', 'text', '![[pic.png|320]]', 'after']);
  editor.undo();
  assert.deepEqual(editor.lines, ['# Title', 'text', '![[pic.png|320]]', '![alt|90](b.png) after']);
  done();
});

test('tables: the size line above a table belongs to it and is written in place', { skip }, () => {
  const { editor, done } = make('intro\n| a | b |\n| --- | --- |\n| 1 | 2 |');
  let region = editor.blocks.regions.find((r) => r.kind === 'table');
  assert.equal(region.from, 1);
  editor.setTableSize(region, '<!-- table: cols=30,70 -->');
  region = editor.blocks.regions.find((r) => r.kind === 'table');
  assert.deepEqual([region.from, region.to, region.sized], [1, 4, true]);
  editor.setTableSize(region, '<!-- table: width=50% cols=40,60 -->');
  assert.equal(editor.lines[1], '<!-- table: width=50% cols=40,60 -->');
  assert.equal(editor.lines.length, 5);
  done();
});
