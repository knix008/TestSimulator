// The sources and documents name no other program. Only what the collection file format itself needs may contain the
// other program's name: its keys (_…_id, _…_variable_scope, _…_previewlanguage, _…_exported_*), the schema address,
// and the legacy script API object of that name (scripts call it; the sandbox defines it and the editor completes it).
// The word is built from parts here, so this file does not spell it either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const W = ['post', 'man'].join('');
const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', 'release', 'test-results', 'gen', '.git', 'video', 'images']);
const TEXT = /\.(js|mjs|cjs|ts|rs|json|md|txt|css|html|toml|yaml|yml|proto|nsh|ps1|sh)$/i;
// the format's own strings
const FORMAT = [
  new RegExp(`_${W}_(id|variable_scope|previewlanguage|exported_at|exported_using)`, 'g'),
  new RegExp(`schema\\.get${W}\\.com`, 'gi'),
  new RegExp(`\\b${W}\\.(set|get|clear)[A-Za-z]*`, 'g'),
];
// the legacy script object by name: where it is defined, completed in the editor, and allowed in screen-text checks
const LEGACY_FILES = new Set(['src/runtime/sandbox/core.js', 'src/views/snippets.js', 'test/e2e/page-helpers.mjs', 'test/unit/runtime-sandbox.test.js']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !rel.startsWith('public/doc')) walk(rel, out); } else if (TEXT.test(e.name) && e.name !== 'package-lock.json') out.push(rel);
  }
  return out;
}

test('no source or document names the other program (only the file format keys and the legacy script object remain)', () => {
  const files = ['src', 'src-tauri/src', 'test', 'scripts', 'dev', 'doc'].filter((d) => fs.existsSync(path.join(root, d))).flatMap((d) => walk(d));
  files.push(...['README.md', 'ARCHITECTURE.md', 'package.json', 'index.html', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml'].filter((f) => fs.existsSync(path.join(root, f))));
  assert.ok(files.length > 150, `${files.length} files`);
  const found = [];
  for (const f of files) {
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      let rest = line;
      for (const re of FORMAT) rest = rest.replace(re, '');
      if (LEGACY_FILES.has(f)) rest = rest.replace(new RegExp(`\\b${W}\\b`, 'g'), '');
      if (new RegExp(W, 'i').test(rest)) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, []);
});
