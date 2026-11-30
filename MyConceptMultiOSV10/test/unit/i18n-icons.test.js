// UI texts and icons: both languages have the same keys, every literal key and icon used in src exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ko from '../../src/i18n/ko.js';
import en from '../../src/i18n/en.js';
import db from '../../src/i18n/db.js';
import popups from '../../src/i18n/popups.js';
import { DICTIONARIES } from '../../src/i18n.js';
import { ICON_NAMES, hasIcon } from '../../src/icons.js';
import { BLOCK_TYPES } from '../../src/domain/blocks.js';
import { PROPERTY_TYPES, VIEW_TYPES } from '../../src/domain/database.js';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
const files = [];
const visit = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, entry.name); if (entry.isDirectory()) { if (entry.name !== 'i18n') visit(p); } else if (/\.js$/.test(entry.name)) files.push(p); } };
visit(src);
const sources = files.map((file) => ({ file: path.relative(src, file), text: fs.readFileSync(file, 'utf8') }));

const parity = (name, a, b) => test(`${name}: Korean and English have the same keys`, () => {
  assert.deepEqual(Object.keys(a).filter((k) => !(k in b)), [], 'only in Korean');
  assert.deepEqual(Object.keys(b).filter((k) => !(k in a)), [], 'only in English');
  for (const [k, v] of Object.entries(a)) assert.ok(String(v).trim() && String(b[k]).trim(), `empty text ${k}`);
});
parity('shell (ko.js / en.js)', ko, en);
parity('databases (db.js)', db.ko, db.en);
parity('popups (popups.js)', popups.ko, popups.en);

test('placeholders match between the languages', () => {
  for (const [k, v] of Object.entries(DICTIONARIES.ko)) {
    const names = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    assert.equal(names(v), names(DICTIONARIES.en[k] ?? ''), k);
  }
});

test('every t(\'literal\') key used in src exists', () => {
  const missing = new Set();
  for (const { file, text } of sources) {
    for (const m of text.matchAll(/\bt\(\s*'([a-zA-Z][\w.-]*\.[\w.-]+)'/g)) if (!(m[1] in DICTIONARIES.ko) && !(m[1] in DICTIONARIES.en)) missing.add(`${m[1]} (${file})`);
  }
  assert.deepEqual([...missing], []);
});

test('generated key families exist (blocks, colours, menus, undo labels used by commands)', () => {
  const need = [];
  // Types a block can really have (the database / column / inline entries of BLOCK_TYPES only insert other blocks).
  for (const [type, def] of Object.entries(BLOCK_TYPES)) if (!def.db && !def.cols && !def.inline && type !== 'fullDb') need.push(`block.${type}`);
  for (const c of ['default', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']) need.push(`color.${c}`);
  for (const m of ['file', 'edit', 'insert', 'format', 'page', 'view', 'help']) need.push(`menu.${m}`);
  for (const s of ['saved', 'dirty', 'saving', 'error']) need.push(`status.save.${s}`);
  for (const r of ['outline', 'comments', 'backlinks', 'info']) need.push(`right.${r}`);
  for (const k of ['page', 'forever', 'property', 'row', 'template', 'database']) need.push(`confirm.delete.${k}`, `confirm.delete.${k}Title`);
  const missing = need.filter((k) => !(k in DICTIONARIES.ko) || !(k in DICTIONARIES.en));
  assert.deepEqual(missing, []);
});

test('every undo label used in src (op.* and db.op.*) has a text', () => {
  const missing = new Set();
  for (const { text } of sources) for (const m of text.matchAll(/'((?:db\.)?op\.[a-zA-Z]+)'/g)) if (!(m[1] in DICTIONARIES.ko)) missing.add(m[1]);
  assert.deepEqual([...missing], []);
});

test('every icon(\'literal\') used in src exists', () => {
  const missing = new Set();
  for (const { file, text } of sources) for (const m of text.matchAll(/\bicon\(\s*'([\w]+)'/g)) if (!hasIcon(m[1])) missing.add(`${m[1]} (${file})`);
  assert.deepEqual([...missing], []);
});

test('block, property and view types have icons', () => {
  for (const [type, def] of Object.entries(BLOCK_TYPES)) assert.ok(hasIcon(def.icon), `block ${type}: ${def.icon}`);
  for (const [type, def] of Object.entries(PROPERTY_TYPES)) assert.ok(hasIcon(def.icon), `property ${type}: ${def.icon}`);
  for (const [type, def] of Object.entries(VIEW_TYPES)) assert.ok(hasIcon(def.icon), `view ${type}: ${def.icon}`);
  assert.ok(ICON_NAMES.length > 400);
});
