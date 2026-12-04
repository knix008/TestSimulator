// Compare (diff), the function list, the column editor and user-defined languages (pure parts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { compareTexts, diffChars, diffSequences } from '../src/domain/diff.js';
import { codeFamily, codeOutline } from '../src/domain/codeoutline.js';
import { columnValues, offsetAtColumn, visualColumn } from '../src/domain/columnedit.js';
import { normalizeLanguage, tokenizer } from '../src/editor/udl.js';

test('diff: a shortest edit script that rebuilds both sides (random texts)', () => {
  const rebuild = (a, b) => {
    const ops = diffSequences(a, b);
    assert.deepEqual(ops.filter((o) => o[0] !== '+').map((o) => a[o[1]]), a);
    assert.deepEqual(ops.filter((o) => o[0] !== '-').map((o) => b[o[2]]), b);
    return ops.filter((o) => o[0] !== '=').length;
  };
  assert.equal(rebuild([...'ABCABBA'], [...'CBABAC']), 5, 'the classic example needs 5 edits');
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 400; i += 1) {
    const make = () => Array.from({ length: Math.floor(rand() * 15) }, () => 'abc'[Math.floor(rand() * 3)]);
    rebuild(make(), make());
  }
});

test('compare: rows, blocks, changed words and the options', () => {
  const c = compareTexts('one\ntwo\nthree\nfour\n', 'one\nTWO!\nthree\nfive\nsix\n');
  assert.deepEqual(c.rows.map((r) => r.kind), ['same', 'changed', 'same', 'changed', 'added']);
  assert.deepEqual(c.blocks, [1, 3]);
  assert.deepEqual(c.stats, { changed: 2, deleted: 0, added: 1, same: 2 });
  assert.equal(c.rows[4].rightNo, 5);
  assert.equal(c.rows[4].left, null);
  assert.equal(compareTexts('A b', 'a  B', { ignoreCase: true, ignoreSpace: true }).blocks.length, 0);
  assert.equal(compareTexts('x\r\ny', 'x\ny').blocks.length, 0, 'line endings do not count');
  const parts = diffChars('let total = 1;', 'let sum = 1;');
  assert.deepEqual(parts.left.filter((p) => p.changed).map((p) => p.text), ['total']);
  assert.deepEqual(parts.right.filter((p) => p.changed).map((p) => p.text), ['sum']);
});

test('function list: classes, functions and methods with nesting, per language', () => {
  const js = 'export class Foo {\n  constructor() {\n    if (x) {\n    }\n  }\n  async bar(a) {\n  }\n}\nfunction baz() {}\nconst qux = (a) => a;\nfoo();\n';
  assert.deepEqual(codeOutline(js, 'a.js').map((i) => [i.text, i.level]), [['Foo', 1], ['constructor', 2], ['bar', 2], ['baz', 1], ['qux', 1]]);
  assert.deepEqual(codeOutline('int main(void) {\n  if (x) {\n  }\n  while (y) {\n  }\n}\nstruct P {\n};\n', 'a.c').map((i) => i.text), ['main', 'P']);
  assert.deepEqual(codeOutline('impl Foo for Bar {\n    pub fn go(&self) {}\n}\nfn main() {}\n', 'a.rs').map((i) => [i.text, i.level]), [['Bar', 1], ['go', 2], ['main', 1]]);
  assert.deepEqual(codeOutline('[server]\nport=1\n[client]\n', 'a.ini').map((i) => i.text), ['server', 'client']);
  assert.deepEqual(codeOutline('func (s *S) Run() {}\ntype S struct {}\n', 'a.go').map((i) => i.text), ['Run', 'S']);
  assert.equal(codeFamily('notes.txt'), null);
  assert.deepEqual(codeOutline('def x(): pass', 'notes.txt'), []);
});

test('column editor: numbers with step, repeat, base and padding; columns with tabs', () => {
  assert.deepEqual(columnValues(4, { mode: 'number', start: 8, step: 1, pad: 'zeros' }), ['08', '09', '10', '11']);
  assert.deepEqual(columnValues(6, { mode: 'number', start: 1, step: 5, repeat: 2, pad: 'spaces' }), [' 1', ' 1', ' 6', ' 6', '11', '11']);
  assert.deepEqual(columnValues(3, { mode: 'number', start: 254, step: 1, base: 16, pad: 'zeros' }), ['0FE', '0FF', '100']);
  assert.deepEqual(columnValues(3, { mode: 'number', start: -1, step: 1, pad: 'zeros' }), ['-1', '00', '01']);
  assert.deepEqual(columnValues(2, { mode: 'text', text: '> ' }), ['> ', '> ']);
  assert.equal(visualColumn('\tab', 2, 4), 5);
  assert.deepEqual(offsetAtColumn('\tab', 5, 4), { offset: 2, pad: 0 });
  assert.deepEqual(offsetAtColumn('ab', 5, 4), { offset: 2, pad: 3 });
});

test('user-defined language: definitions are normalized and tokenized', () => {
  const def = normalizeLanguage({ name: ' Foo ', extensions: '*.foo, .BAR', keywords: ['When then', 'int'], lineComment: '#', blockComment: ['{-', '-}'], ignoreCase: true });
  assert.equal(def.name, 'Foo');
  assert.deepEqual(def.extensions, ['foo', 'bar']);
  assert.deepEqual(def.keywords.slice(0, 2), [['When', 'then'], ['int']]);
  const tok = tokenizer(def);
  // A tiny string stream like CodeMirror's for one line.
  const run = (line, state = tok.startState()) => {
    const out = [];
    let pos = 0;
    const stream = {
      pos: 0, start: 0, string: line,
      eol() { return this.pos >= line.length; }, peek() { return line[this.pos]; }, next() { return line[this.pos++]; },
      eatSpace() { const s = this.pos; while (/\s/.test(line[this.pos] ?? '')) this.pos += 1; return this.pos > s; },
      skipToEnd() { this.pos = line.length; },
      skipTo(s) { const i = line.indexOf(s, this.pos); if (i < 0) return false; this.pos = i; return true; },
      match(p) { if (typeof p === 'string') { if (line.startsWith(p, this.pos)) { this.pos += p.length; return true; } return false; } const m = p.exec(line.slice(this.pos)); if (m && m.index === 0) { this.pos += m[0].length; return m; } return null; },
      current() { return line.slice(this.start, this.pos); },
    };
    while (stream.pos < line.length) {
      stream.start = stream.pos;
      const style = tok.token(stream, state);
      if (stream.pos === stream.start) stream.pos += 1;
      if (style) out.push([line.slice(stream.start, stream.pos).trim(), style]);
      pos = stream.pos;
    }
    return { out, state };
  };
  const { out } = run('WHEN x then 42 "s" # c');
  assert.deepEqual(out, [['WHEN', 'keyword'], ['x', 'variableName'], ['then', 'keyword'], ['42', 'number'], ['"s"', 'string'], ['# c', 'comment']]);
  const first = run('a {- open');
  assert.equal(first.out.at(-1)[1], 'comment');
  assert.equal(run('still -} int', first.state).out.at(-1)[1], 'typeName', 'the block comment ends on the next line');
});

test('compare: rows from an outside line diff (the desktop Rust diff) match the page diff', async () => {
  const { compareTextsWith } = await import('../src/domain/diff.js');
  const left = 'one\ntwo\nthree\nfour\n';
  const right = 'one\nTWO!\nthree\nfive\nsix\n';
  // The flat form the Rust command returns: [op, i, j]*, op 0 '=', 1 '-', 2 '+'.
  const fake = async (l, r) => diffSequences(l.replace(/\n$/, '').split('\n'), r.replace(/\n$/, '').split('\n')).flatMap(([op, i, j]) => [['=', '-', '+'].indexOf(op), i, j]);
  const viaRust = await compareTextsWith(fake, left, right);
  assert.deepEqual(viaRust, compareTexts(left, right));
});
