import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { KINDS } from '../src/domain/doctypes.js';
import { FILE_TYPES, docIcon, fileIcon, fileType, fileTypeSvg } from '../src/domain/filetypes.js';

test('every extension the program opens has one type with a picture of its own', () => {
  const exts = FILE_TYPES.flatMap((entry) => entry.ext.map(([ext]) => ext));
  assert.equal(new Set(exts).size, exts.length, 'an extension is in two types');
  // (Archives, programs and fonts open in the hex editor: one picture, and not registered in Windows.)
  for (const [kind, { ext }] of Object.entries(KINDS)) for (const e of ext) {
    if (kind === 'hex') assert.equal(fileType(`a.${e}`).id, 'binary', e);
    else if (!['dockerfile', 'makefile'].includes(e)) assert.ok(exts.includes(e), `${e} has no type`);
  }
  for (const small of [true, false]) assert.equal(new Set(FILE_TYPES.map((entry) => fileTypeSvg(entry.id, { small }))).size, FILE_TYPES.length);
});

test('icons of names and documents', () => {
  for (const [name, id] of [['C:\\a\\b.PY', 'python'], ['x.md', 'markdown'], ['.gitignore', 'config'], ['Dockerfile', 'shell'], ['noext', 'text'], ['a.unknown', 'text'], ['work.mtsession', 'session']]) assert.equal(fileIcon(name), `type-${id}`, name);
  assert.equal(docIcon({ kind: 'hex', name: 'a.txt [HEX]' }), 'type-binary');
  assert.equal(docIcon({ kind: 'text', name: 'a.json' }), 'type-json');
  assert.equal(docIcon({ kind: 'large', name: 'a.log' }), 'type-log');
  assert.equal(docIcon({ kind: 'compare', name: 'a ↔ b' }), 'compare');
});

test('what Windows gets (npm run build:icons) is made from the same table', () => {
  const made = JSON.parse(fs.readFileSync(new URL('../src-tauri/icons/filetypes.json', import.meta.url), 'utf8'));
  assert.deepEqual(made, FILE_TYPES.map(({ id, name, ext }) => ({ id, ko: name.ko, en: name.en, ext })));
  const claim = Object.fromEntries(FILE_TYPES.flatMap((entry) => entry.ext));
  for (const ext of ['bat', 'cmd', 'ps1', 'png', 'mp4', 'pdf']) assert.equal(claim[ext], 'never', `${ext} must keep its program`);
});
