// The CSG script editor's text helpers (colouring, brackets, comments, indent, find, lines, gutter marks) and the
// view state / export of script objects behind F5, F6 and the animation panel.
import assert from 'node:assert/strict';
import test from 'node:test';
import { scadTokens, highlightLines, matchBracket, toggleComment, newlineIndent, dedentForClose, findAll, lineOffset, lineCol, messageLines, CHEAT_SHEET } from '../../src/ui/scad-syntax.js';

const kindsOf = (text) => scadTokens(text).map((t) => `${t.kind}:${text.slice(t.from, t.to)}`);

test('tokens: keywords, modules, functions, numbers, strings, comments, specials and include paths', () => {
  const k = kindsOf('include <lib/a.scad>\nmodule m(r = 2.5e1) { cylinder(r = sin(30), h = $t, $fn = 8); } // done\n/* c */ s = "a\\"b"; x = true;');
  for (const want of ['keyword:include', 'path:<lib/a.scad>', 'keyword:module', 'number:2.5e1', 'module:cylinder', 'function:sin', 'special:$t', 'special:$fn', 'comment:// done', 'comment:/* c */', 'string:"a\\"b"', 'constant:true']) assert.ok(k.includes(want), `${want} in ${k.join(' ')}`);
});

test('colouring keeps one HTML line per text line and escapes markup', () => {
  const text = 'a = 1 < 2;\n\n// <b>\ncube(1);';
  const lines = highlightLines(text);
  assert.equal(lines.length, 4);
  assert.equal(lines[1], '');
  assert.ok(lines[0].includes('&lt;') && !lines[2].includes('<b>'));
  assert.ok(lines[3].includes('class="tok-module"'));
  const marked = highlightLines('f(x)', { brackets: [1, 3], hits: [[0, 1]] });
  assert.equal((marked[0].match(/tok-match/g) ?? []).length, 2);
  assert.ok(marked[0].includes('tok-hit'));
});

test('bracket matching skips brackets in strings and comments, and reports an unmatched one', () => {
  const t = 'a([1, "]", 2] /* ) */ );';
  assert.deepEqual(matchBracket(t, 1), [1, t.lastIndexOf(')')]);
  assert.deepEqual(matchBracket(t, 3), [2, t.indexOf('2]') + 1]);
  assert.deepEqual(matchBracket(t, t.length - 1), [1, t.lastIndexOf(')')]);
  assert.deepEqual(matchBracket('{ (', 1), [0, -1]);
  assert.equal(matchBracket('abc', 1), null);
});

test('Ctrl+/ comments the selected lines at their common indent and uncomments them again', () => {
  const t = '  cube(1);\n    sphere(2);\nx = 1;';
  const on = toggleComment(t, 0, t.indexOf('sphere') + 3);
  assert.equal(on.text, '  // cube(1);\n  //   sphere(2);\nx = 1;');
  const off = toggleComment(on.text, 0, on.text.indexOf('sphere'));
  assert.equal(off.text, t);
  const mixed = toggleComment('// a\nb', 0, 6);
  assert.equal(mixed.text, '// // a\n// b');
});

test('auto-indent: Enter keeps the indent and adds a step after an opening bracket; } steps back', () => {
  assert.equal(newlineIndent('  cube(1);', 10), '\n  ');
  assert.equal(newlineIndent('module m() {', 12), '\n  ');
  assert.equal(newlineIndent('  for (i = [0:3]) {', 19), '\n    ');
  assert.equal(dedentForClose('{\n    ', 6), '  ');
  assert.equal(dedentForClose('{\n  x', 5), null);
});

test('find, lines and columns', () => {
  const t = 'Cube(1);\ncube(2);\ncube(3);';
  assert.deepEqual(findAll(t, 'cube'), [[0, 4], [9, 13], [18, 22]]);
  assert.deepEqual(findAll(t, 'cube', { caseSensitive: true }), [[9, 13], [18, 22]]);
  assert.deepEqual(findAll('aaaa', 'aa'), [[0, 2], [2, 4]]);
  assert.deepEqual(findAll(t, ''), []);
  assert.equal(lineOffset(t, 2), 9);
  assert.equal(lineOffset(t, 99), 18);
  assert.deepEqual(lineCol(t, 11), { line: 2, col: 3 });
});

test('gutter marks come from the run: warnings and the error of the script itself, not of included files', () => {
  const run = {
    warnings: ['WARNING: Ignoring unknown variable "q" in file model.scad, line 3', 'WARNING: x in file lib.scad, line 9', 'no line here'],
    error: 'Assertion \'false\' failed in file model.scad, line 5', errorLine: 5,
  };
  assert.deepEqual(messageLines(run, 'model.scad').map((m) => [m.kind, m.line]), [['warning', 3], ['error', 5]]);
  assert.deepEqual(messageLines({ warnings: [], error: 'Parser error: syntax error (line 2, column 4)', errorLine: null }).map((m) => m.line), [2]);
  assert.deepEqual(messageLines(null), []);
});

test('the cheat sheet has every section in Korean and English with code examples', () => {
  assert.ok(CHEAT_SHEET.length >= 8);
  for (const s of CHEAT_SHEET) {
    assert.ok(s.ko && s.en && s.items.length, s.en);
    for (const i of s.items) assert.ok(i.code && i.ko && i.en, `${s.en}: ${i.code}`);
  }
  const all = CHEAT_SHEET.flatMap((s) => s.items.map((i) => i.code)).join('\n');
  for (const word of ['linear_extrude', 'rotate_extrude', 'difference', 'hull', 'for', '$t', '$fn', 'import', 'echo']) assert.ok(all.includes(word), word);
});

test('preview, render and animation time key the script run: $t and $preview reach the script', async () => {
  const { runCode } = await import('../../src/wb/scad.js');
  const code = 'echo(t = $t, p = $preview); translate([$t * 10, 0, 0]) cube(1);';
  const a = await runCode(code, { specials: { $t: 0, $preview: false } });
  const b = await runCode(code, { specials: { $t: 0.5, $preview: true } });
  assert.deepEqual(a.echoes, ['ECHO: t = 0, p = false']);
  assert.deepEqual(b.echoes, ['ECHO: t = 0.5, p = true']);
  const minX = (r) => Math.min(...Array.from(r.mesh.vertices).filter((_, i) => i % 3 === 0));
  assert.ok(Math.abs(minX(b) - minX(a) - 5) < 1e-6);
});

test('a preview run carries the # and % marks, and errors carry their line', async () => {
  const { runCode, setScadView, scadView } = await import('../../src/wb/scad.js');
  const r = await runCode('cube(2);\n#translate([5, 0, 0]) cube(1);\n%sphere(1);', { specials: { $preview: true } });
  assert.deepEqual(r.marks.map((m) => m.kind).sort(), ['background', 'highlight']);
  const e = await runCode('cube(1);\n\nfoo(;');
  assert.ok(e.error && e.errorLine === 3, `${e.error} @ ${e.errorLine}`);
  setScadView('S1', { t: 0.25 });
  assert.deepEqual(scadView('S1'), { t: 0.25, preview: false, playing: false });
});
