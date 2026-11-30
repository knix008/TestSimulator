// The Rust core through WebAssembly (what the browser build runs): languages, the symbol parser on every sample,
// the project index (definitions, references, callers, callees, class tree, completion, rename), search and
// replace, text operations, encodings, formatting, compare and checksums.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCore, b64, unb64 } from './helpers/core.mjs';
import { SAMPLES, samplePath } from '../../src/domain/samples.js';
import { LOADERS } from '../../src/editor/languages.js';

const core = createCore();
core('indexFiles', { files: SAMPLES.map((s) => ({ path: samplePath(s), text: s.text })) });

test('every language of the core has a highlighter in the editor (the same ids)', () => {
  const langs = core('languages');
  assert.ok(langs.length >= 50, `${langs.length} languages`);
  for (const l of langs) assert.ok(LOADERS[l.id], `editor has no highlighter for ${l.id}`);
  assert.equal(core('detectLanguage', { path: 'x/main.cpp' }).id, 'cpp');
  assert.equal(core('detectLanguage', { path: 'Makefile' }).id, 'makefile');
  assert.equal(core('detectLanguage', { path: 'run', text: '#!/usr/bin/env python3\n' }).id, 'python');
});

test('every sample parses into symbols', () => {
  const expect = { c: ['main', 'fill'], clist: ['list_push', 'node_new'], cheader: ['Node', 'List', 'LIST_MAX'], cpp: ['Shape', 'Circle', 'Rect', 'Square'], java: ['Inventory', 'Item', 'Priced', 'Category'],
    python: ['Summary', 'Reader', 'summarize', 'main'], javascript: ['TodoList', 'load', 'save', 'STORAGE_KEY'], go: ['Counter', 'NewCounter', 'ServeHTTP'], rust: ['Stack', 'Container', 'CAPACITY'],
    html: ['greet'], sql: ['customers', 'orders', 'big_orders'], markdown: ['Sample project', 'Try'], json: ['name', 'scripts'], make: ['all', 'clean', 'CC'] };
  for (const s of SAMPLES) {
    const r = core('parse', { text: s.text, path: s.file });
    for (const name of expect[s.id] ?? []) assert.ok(r.symbols.some((x) => x.name === name), `${s.file}: ${name}`);
  }
});

test('definitions, references and the call graph across files', () => {
  const defs = core('definitions', { name: 'list_push' });
  assert.equal(defs[0].path, 'samples/list.c');
  assert.equal(defs[0].kind, 'function');
  assert.ok(defs.some((d) => d.kind === 'prototype' && d.path === 'samples/list.h'));
  const refs = core('references', { name: 'list_sum' });
  assert.ok(refs.total >= 4);
  assert.ok(refs.items.every((x) => !/^\s*\/[*/]/.test(x.text)), 'no comment lines');
  const callers = core('callers', { name: 'list_sum' }).map((c) => c.name).sort();
  assert.deepEqual(callers, ['list_print', 'main']);
  const callees = core('callees', { name: 'main', path: 'samples/main.c' }).map((c) => c.name);
  for (const n of ['list_new', 'fill', 'list_print', 'list_sum', 'list_free']) assert.ok(callees.includes(n), n);
  const tree = core('callTree', { name: 'node_new', up: true, depth: 3 });
  assert.equal(tree.children[0].name, 'list_push');
  assert.equal(tree.children[0].children[0].name, 'fill');
});

test('class hierarchy, members, project symbol search and completion', () => {
  const h = core('hierarchy', { name: 'Rect' });
  assert.equal(h.bases[0].name, 'Shape');
  assert.equal(h.derived[0].name, 'Square');
  assert.ok(h.members.some((m) => m.name === 'area'));
  const found = core('symbolSearch', { query: 'tl', kinds: ['class'] });
  assert.equal(found.items[0].name, 'TodoList');
  const c = core('complete', { prefix: 'list_' });
  assert.ok(c.some((x) => x.label === 'list_push' && x.kind === 'function'));
  const names = core('symbolNames');
  assert.equal(names.Shape, 'class');
  assert.equal(names.list_push, 'function');
});

test('smart rename changes code only, search in the index honours filters', () => {
  const r = core('renameText', { path: 'samples/list.c', name: 'list_sum', newName: 'list_total' });
  assert.equal(r.count, 2);
  assert.ok(r.text.includes('int list_total(const List *list)'));
  const s = core('searchIndex', { pattern: { value: 'list_\\w+', regex: true }, include: '*.h' });
  assert.equal(s.files.length, 1);
  assert.equal(s.files[0].path, 'samples/list.h');
  const all = core('searchIndex', { pattern: { value: 'TODO', caseSensitive: true } });
  assert.equal(all.count, 0);
});

test('search and replace in a text, with UTF-16 positions', () => {
  const r = core('searchText', { text: '가a\nfoo foo', pattern: { value: 'foo', wholeWord: true } });
  assert.equal(r.count, 2);
  assert.deepEqual([r.matches[0].line, r.matches[0].col, r.matches[0].from], [2, 0, 3]);
  assert.equal(core('replaceText', { text: 'x=1 y=2', pattern: { value: '(\\w)=(\\d)', regex: true }, replacement: '$2=$1' }).text, '1=x 2=y');
});

test('text operations: sort, unique, case, columns, encode/decode', () => {
  const op = (o, text, options) => core('textOp', { op: o, text, options }).text;
  assert.equal(op('sortNatural', 'f10\nf2\nf1'), 'f1\nf2\nf10');
  assert.equal(op('uniqueLines', 'a\nb\na\n'), 'a\nb\n');
  assert.equal(op('snake', 'userName'), 'user_name');
  assert.equal(op('numberColumn', 'x\ny', { column: 0, start: 10, step: 10 }), '10x\n20y');
  assert.equal(op('base64Decode', op('base64Encode', '코드')), '코드');
  assert.equal(op('trimTrailing', 'a  \r\nb\t'), 'a\r\nb');
  const st = core('textStats', { text: 'one two\n\nthree' });
  assert.deepEqual([st.words, st.lines, st.blankLines, st.paragraphs], [3, 3, 1, 2]);
});

test('encodings round-trip; auto detection finds BOMs, UTF-16 and the fallback', () => {
  for (const { id } of core('encodings')) {
    const text = id.startsWith('utf') || id === 'gb18030' ? 'abc 가 😀' : 'abc';
    const e = core('encode', { text, encoding: id });
    assert.equal(core('decode', { data: e.data, encoding: id }).text, text, id);
  }
  const k = core('encode', { text: '한글', encoding: 'euc-kr' });
  const d = core('decode', { data: k.data, encoding: 'auto', fallback: 'euc-kr' });
  assert.deepEqual([d.text, d.encoding], ['한글', 'euc-kr']);
  const u = core('encode', { text: 'a\r\nb', encoding: 'utf-16le', bom: true });
  const du = core('decode', { data: u.data });
  assert.deepEqual([du.encoding, du.bom, du.lineEnding], ['utf-16le', true, 'crlf']);
  assert.equal(core('decode', { data: b64(Uint8Array.of(0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0)) }).binary, true);
  assert.deepEqual(core('unmappable', { text: 'a가', encoding: 'windows-1252' }), ['가']);
  assert.equal(unb64(core('encode', { text: 'x', encoding: 'utf-8', bom: true }).data).length, 4);
});

test('formatting, compare and checksums', () => {
  assert.equal(core('formatJson', { text: '{"a":[1]}', indent: 2 }).text, '{\n  "a": [\n    1\n  ]\n}');
  assert.equal(core('formatXml', { text: '<a><b/></a>', indent: 2 }).text, '<a>\n  <b/>\n</a>\n');
  assert.equal(core('reindent', { text: 'f() {\nx;\n}', lang: 'c', indent: 2 }).text, 'f() {\n  x;\n}');
  const d = core('diff', { a: 'a\nb\n', b: 'a\nc\nd\n' });
  assert.equal(d.equal, false);
  assert.ok(d.unified.includes('+c'));
  assert.equal(core('hash', { text: 'abc', algorithms: ['md5'] }).md5, '900150983cd24fb0d6963f7d28e17f72');
});
