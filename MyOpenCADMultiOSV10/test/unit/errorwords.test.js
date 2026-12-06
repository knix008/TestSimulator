// Object errors and sketch names are shown in words, not as ids: every codeError code used in src has a
// Korean and an English sentence, and kernel exceptions read as a sentence too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ERROR_CODES, errorText } from '../../src/i18n/error-words.js';
import { SKETCH_WORDS, constraintName } from '../../src/i18n/sketch-words.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sources = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));

test('every error code thrown in src has a Korean and an English sentence', () => {
  const codes = new Set();
  for (const file of sources(path.join(root, 'src'))) for (const m of fs.readFileSync(file, 'utf8').matchAll(/codeError\('([A-Za-z]+)'/g)) codes.add(m[1]);
  assert.ok(codes.size >= 20, `found ${codes.size} codes`);
  const missing = [...codes].filter((c) => !ERROR_CODES[c]?.[0] || !ERROR_CODES[c]?.[1]);
  assert.deepEqual(missing, []);
});

test('error text keeps the detail and reads kernel exceptions as a sentence', () => {
  assert.equal(errorText('missingInput: Box', 'en'), 'An input object is not set: Box');
  assert.match(errorText('[object WebAssembly.Exception]', 'ko'), /커널/);
  assert.match(errorText('kernel exception 12345', 'en'), /kernel/);
  assert.equal(errorText('something else', 'en'), 'something else');
});

test('every sketch constraint type of the solver has a name in both languages', () => {
  const src = fs.readFileSync(path.join(root, 'src', 'cad', 'sketch.js'), 'utf8');
  const types = new Set([...src.matchAll(/case '([A-Za-z]+)':/g)].map((m) => m[1]));
  const missing = [...types].filter((t) => !SKETCH_WORDS.CONSTRAINTS[t]);
  assert.deepEqual(missing, []);
  assert.equal(constraintName('horizontal', 'ko'), '수평');
});
