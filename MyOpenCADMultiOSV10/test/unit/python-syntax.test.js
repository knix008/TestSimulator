// The Python console and macro editor without the DOM: colouring, when a statement needs more lines,
// indentation, completion words, macro languages, and the scripting settings.
import assert from 'node:assert/strict';
import test from 'node:test';
import { pyTokens, highlightHtml, needsMore, nextIndent, wordAtEnd, commonPrefix, scriptLanguage } from '../../src/py/syntax.js';
import { normalizeSettings } from '../../src/domain/settings.js';

test('tokens: keywords, modules, strings, numbers, comments and definitions', () => {
  const code = "import Part\ndef make(r=2.5):  # a box\n    return Part.makeBox(r, 1e3, 0x1F) + '''x'''\n";
  const kinds = (word) => pyTokens(code).filter((t) => code.slice(t.from, t.to) === word).map((t) => t.kind);
  assert.deepEqual(kinds('import'), ['keyword']);
  assert.deepEqual(kinds('Part'), ['module', 'module']);
  assert.deepEqual(kinds('make'), ['def']);
  assert.deepEqual(kinds('2.5'), ['number']);
  assert.deepEqual(kinds('1e3'), ['number']);
  assert.deepEqual(kinds('0x1F'), ['number']);
  assert.deepEqual(kinds('# a box'), ['comment']);
  assert.deepEqual(kinds("'''x'''"), ['string']);
  assert.deepEqual(kinds('makeBox'), ['ident'], 'an attribute is not a module or builtin');
});

test('highlighted HTML escapes the text and keeps every character', () => {
  const code = "if a < b and s == '<tag>':\n    print(\"&\")";
  const html = highlightHtml(code);
  assert.match(html, /<span class="py-keyword">if<\/span>/);
  assert.match(html, /&lt;tag&gt;/);
  assert.equal(html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), `${code}\n`);
});

test('the console asks for more lines the way the interactive interpreter does', () => {
  assert.equal(needsMore('x = 1'), false);
  assert.equal(needsMore('for i in range(3):'), true);
  assert.equal(needsMore('for i in range(3):\n    print(i)'), true, 'a block ends with an empty line');
  assert.equal(needsMore('for i in range(3):\n    print(i)\n'), false);
  assert.equal(needsMore('box = Part.makeBox(1,\n'), true, 'an open bracket');
  assert.equal(needsMore('s = """abc'), true, 'an open triple-quoted string');
  assert.equal(needsMore('s = """abc"""'), false);
  assert.equal(needsMore('x = 1 + \\'), true, 'a backslash continues the line');
  assert.equal(needsMore("d = {'a': 1}"), false, 'a colon inside brackets is not a block');
  assert.equal(needsMore('# just a comment:'), false);
  assert.equal(needsMore(''), false);
});

test('indentation: one level more after a colon, one less after return', () => {
  assert.equal(nextIndent('def f(x):'), '    ');
  assert.equal(nextIndent('    if x:  # note'), '        ');
  assert.equal(nextIndent('        return x'), '    ');
  assert.equal(nextIndent('    y = 2'), '    ');
});

test('completion words and their shared start', () => {
  assert.equal(wordAtEnd('box = Part.ma'), 'Part.ma');
  assert.equal(wordAtEnd('App.ActiveDocument.'), 'App.ActiveDocument.');
  assert.equal(wordAtEnd('x = ('), '');
  assert.equal(commonPrefix(['Part.makeBox', 'Part.makeBoxes', 'Part.makeBo']), 'Part.makeBo');
  assert.equal(commonPrefix([]), '');
});

test('macro files: JavaScript by .js / .mjs / .txt, Python otherwise', () => {
  assert.equal(scriptLanguage('a.py'), 'python');
  assert.equal(scriptLanguage('a.js'), 'js');
  assert.equal(scriptLanguage('C:/m/b.mjs'), 'js');
  assert.equal(scriptLanguage('macro.PY'), 'python');
});

test('scripting settings: defaults and repair', () => {
  const d = normalizeSettings({}, 'en');
  assert.equal(d.consoleLanguage, 'js');
  assert.deepEqual([d.macroFolder, d.initFolder, d.macroButtons, d.trustedScriptFolders], ['', '', [], []]);
  const s = normalizeSettings({ consoleLanguage: 'python', macroFolder: 'C:/macros', macroButtons: [{ path: 'C:/macros/a.py' }, { label: 'no path' }, 3], trustedScriptFolders: ['C:/macros', 7] }, 'en');
  assert.equal(s.consoleLanguage, 'python');
  assert.equal(s.macroFolder, 'C:/macros');
  assert.deepEqual(s.macroButtons, [{ path: 'C:/macros/a.py', label: 'a.py' }]);
  assert.deepEqual(s.trustedScriptFolders, ['C:/macros']);
  assert.equal(normalizeSettings({ consoleLanguage: 'ruby' }, 'en').consoleLanguage, 'js');
});
